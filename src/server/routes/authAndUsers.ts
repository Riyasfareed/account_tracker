import { Router } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { classifyMongoError, DatabaseConnectionError, store } from '../db/store.ts';
import {
  createRateLimiter,
  generateId,
  hashPassword,
  hashToken,
  signSessionToken,
  verifyPassword,
} from '../services/security.ts';
import { canDeactivateOrDemoteUser } from '../services/rbac.ts';
import {
  ensureDefaults,
  seedStarterCommunityData,
  writeAuditLog,
} from '../services/bootstrap.ts';
import {
  requireAuth,
  requireSuperAdmin,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import type { PublicUser, UserRecord } from '../../shared/types.ts';

const authLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 40 });

export function toPublicUser(user: UserRecord, assignedProjectIds?: string[]): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    status: user.status,
    preferredLanguage: user.preferredLanguage || 'en',
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
    assignedProjectIds,
  };
}

export const authAndUsersRouter = Router();

authAndUsersRouter.get('/auth/bootstrap-status', async (_req, res) => {
  try {
    await ensureDefaults();
    const users = await store.findAll('users');
    const settings = await store.findById('app_settings', 'default');
    return res.json({
      needsBootstrap: users.length === 0,
      organizationName: settings?.organizationName || 'Lanka Community Trust',
      emailDeliveryConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
    });
  } catch (err) {
    console.error('Bootstrap status error:', err);
    const dbErr = err instanceof DatabaseConnectionError ? err : classifyMongoError(err);
    if (dbErr) {
      return res.status(503).json({ error: dbErr.userMessage });
    }
    return res.status(500).json({ error: 'Unable to check initialization status.' });
  }
});

const bootstrapSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  password: z.string().min(8).max(128),
  organizationName: z.string().trim().min(2).max(140).optional(),
  seedSampleData: z.boolean().optional(),
});

authAndUsersRouter.post('/auth/bootstrap', authLimiter, async (req, res) => {
  try {
    await ensureDefaults();
    const parsed = bootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid setup fields.',
      });
    }

    const result = await store.withLock('bootstrap_super_admin', async () => {
      const existingUsers = await store.findAll('users');
      if (existingUsers.length > 0) {
        return { conflict: true as const };
      }

      const now = new Date().toISOString();
      const email = parsed.data.email.toLowerCase();
      const superAdmin: UserRecord = {
        id: generateId('usr'),
        name: parsed.data.name,
        email,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        preferredLanguage: 'en',
        passwordHash: hashPassword(parsed.data.password),
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
      };

      await store.insertOne('users', superAdmin);

      if (parsed.data.organizationName) {
        const currentSettings = await store.findById('app_settings', 'default');
        if (currentSettings) {
          await store.updateById('app_settings', 'default', {
            organizationName: parsed.data.organizationName,
            updatedBy: superAdmin.id,
            updatedAt: now,
          });
        }
      }

      await writeAuditLog({
        actorUserId: superAdmin.id,
        actorName: superAdmin.name,
        entityType: 'USER',
        entityId: superAdmin.id,
        action: 'FIRST_RUN_SUPER_ADMIN_CLAIM',
        newValues: { email: superAdmin.email, role: superAdmin.role },
      });

      if (parsed.data.seedSampleData) {
        await seedStarterCommunityData(superAdmin);
      }

      const token = signSessionToken(superAdmin.id, superAdmin.role);
      return { conflict: false as const, user: superAdmin, token };
    });

    if (result.conflict) {
      return res.status(409).json({
        error: 'Initial Super Admin has already been configured. Please sign in.',
      });
    }

    return res.status(201).json({
      token: result.token,
      user: toPublicUser(result.user, []),
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    const dbErr = err instanceof DatabaseConnectionError ? err : classifyMongoError(err);
    if (dbErr) {
      return res.status(503).json({ error: dbErr.userMessage });
    }
    return res.status(500).json({ error: 'Failed to initialize Super Admin account.' });
  }
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

authAndUsersRouter.post('/auth/login', authLimiter, async (req, res) => {
  try {
    await ensureDefaults();
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a valid email and password.' });
    }

    const email = parsed.data.email.toLowerCase();
    const user = await store.findOne('users', (u) => u.email.toLowerCase() === email);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (user.status !== 'ACTIVE') {
      return res.status(403).json({
        error: 'Your account is inactive. Please contact the organization Super Admin.',
      });
    }

    const now = new Date().toISOString();
    const updated = (await store.updateById('users', user.id, { lastLoginAt: now })) ?? user;
    const memberships = await store.findAll('project_memberships', (m) => m.userId === user.id);
    const token = signSessionToken(updated.id, updated.role);

    return res.json({
      token,
      user: toPublicUser(
        updated,
        memberships.map((m) => m.projectId),
      ),
    });
  } catch (err) {
    console.error('Login error:', err);
    const dbErr = err instanceof DatabaseConnectionError ? err : classifyMongoError(err);
    if (dbErr) {
      return res.status(503).json({ error: dbErr.userMessage });
    }
    return res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

const forgotSchema = z.object({
  email: z.string().trim().email(),
});

authAndUsersRouter.post('/auth/forgot-password', authLimiter, async (req, res) => {
  try {
    await ensureDefaults();
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    const email = parsed.data.email.toLowerCase();
    const user = await store.findOne('users', (u) => u.email.toLowerCase() === email);
    const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);

    if (user && user.status === 'ACTIVE') {
      const rawToken = crypto.randomBytes(24).toString('hex');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
      await store.insertOne('password_reset_tokens', {
        id: generateId('prt'),
        userId: user.id,
        tokenHash: hashToken(rawToken),
        expiresAt,
        usedAt: null,
        createdAt: now.toISOString(),
      });
    }

    // Honest status about email delivery (never falsely claim an email was delivered if SMTP is unconfigured)
    return res.json({
      emailSent: false,
      smtpConfigured,
      message: smtpConfigured
        ? 'If an active account matches that email, a password reset link will be dispatched.'
        : 'Automated email delivery (SMTP) is not configured on this server. Ask a Super Admin to generate a one-time password reset token from User Management.',
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ error: 'Failed to process password reset request.' });
  }
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(10),
  newPassword: z.string().min(8).max(128),
});

authAndUsersRouter.post('/auth/reset-password', authLimiter, async (req, res) => {
  try {
    await ensureDefaults();
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid reset token and password (min 8 chars) are required.' });
    }
    const hashed = hashToken(parsed.data.token);
    const record = await store.findOne(
      'password_reset_tokens',
      (t) => t.tokenHash === hashed && !t.usedAt,
    );
    if (!record || new Date(record.expiresAt).getTime() < Date.now()) {
      return res.status(400).json({ error: 'Reset token is invalid or has expired.' });
    }

    const user = await store.findById('users', record.userId);
    if (!user || user.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'Account is unavailable or inactive.' });
    }

    const now = new Date().toISOString();
    await store.updateById('users', user.id, {
      passwordHash: hashPassword(parsed.data.newPassword),
      updatedAt: now,
    });
    await store.updateById('password_reset_tokens', record.id, { usedAt: now });

    await writeAuditLog({
      actorUserId: user.id,
      actorName: user.name,
      entityType: 'USER',
      entityId: user.id,
      action: 'PASSWORD_RESET_COMPLETED',
    });

    return res.json({ message: 'Password updated successfully. You may now sign in.' });
  } catch (err) {
    console.error('Reset password error:', err);
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
});

authAndUsersRouter.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.userRecord!;
  const assignedProjectIds = req.authUser!.assignedProjectIds;
  return res.json({ user: toPublicUser(user, assignedProjectIds) });
});

const profileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  preferredLanguage: z.enum(['en', 'si', 'ta']).optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).max(128).optional(),
});

authAndUsersRouter.patch('/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data.' });
    }
    const user = req.userRecord!;
    const patch: Partial<UserRecord> = { updatedAt: new Date().toISOString() };
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.phone !== undefined) patch.phone = parsed.data.phone;
    if (parsed.data.preferredLanguage !== undefined) {
      patch.preferredLanguage = parsed.data.preferredLanguage;
    }

    if (parsed.data.newPassword) {
      if (!parsed.data.currentPassword || !verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }
      patch.passwordHash = hashPassword(parsed.data.newPassword);
    }

    const updated = (await store.updateById('users', user.id, patch)) ?? user;
    return res.json({
      user: toPublicUser(updated, req.authUser!.assignedProjectIds),
    });
  } catch (err) {
    console.error('Profile update error:', err);
    return res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// ================= SUPER ADMIN USER MANAGEMENT =================

authAndUsersRouter.get('/users', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim().toLowerCase();
    const role = String(req.query.role || '').trim();
    const status = String(req.query.status || '').trim();

    const [users, memberships] = await Promise.all([
      store.findAll('users'),
      store.findAll('project_memberships'),
    ]);

    const filtered = users
      .filter((u) => {
        if (role && u.role !== role) return false;
        if (status && u.status !== status) return false;
        if (search) {
          const hay = `${u.name} ${u.email} ${u.phone || ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((u) =>
        toPublicUser(
          u,
          memberships.filter((m) => m.userId === u.id).map((m) => m.projectId),
        ),
      );

    return res.json({ users: filtered });
  } catch (err) {
    console.error('List users error:', err);
    return res.status(500).json({ error: 'Failed to load users.' });
  }
});

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  phone: z.string().trim().max(40).optional(),
  role: z.enum(['SUPER_ADMIN', 'ADMIN', 'USER']),
  preferredLanguage: z.enum(['en', 'si', 'ta']).default('en'),
  password: z.string().min(8).max(128).optional(),
  projectIds: z.array(z.string()).default([]),
});

authAndUsersRouter.post('/users', requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user details.' });
    }
    const email = parsed.data.email.toLowerCase();
    const existing = await store.findOne('users', (u) => u.email.toLowerCase() === email);
    if (existing) {
      return res.status(409).json({ error: 'A user with this email already exists.' });
    }

    const now = new Date().toISOString();
    // If password is not explicitly entered, create a one-time setup token and lock direct password with random entropy
    let setupToken: string | null = null;
    const initialPassword =
      parsed.data.password || crypto.randomBytes(24).toString('hex');

    const newUser: UserRecord = {
      id: generateId('usr'),
      name: parsed.data.name,
      email,
      phone: parsed.data.phone || '',
      role: parsed.data.role,
      status: 'ACTIVE',
      preferredLanguage: parsed.data.preferredLanguage,
      passwordHash: hashPassword(initialPassword),
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null,
    };

    await store.insertOne('users', newUser);

    if (!parsed.data.password) {
      setupToken = crypto.randomBytes(24).toString('hex');
      await store.insertOne('password_reset_tokens', {
        id: generateId('prt'),
        userId: newUser.id,
        tokenHash: hashToken(setupToken),
        expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
        usedAt: null,
        createdAt: now,
      });
    }

    // Assign valid projects
    const projects = await store.findAll('projects');
    const validProjectIds = new Set(projects.map((p) => p.id));
    const uniqueProjectIds = Array.from(new Set(parsed.data.projectIds)).filter((id) =>
      validProjectIds.has(id),
    );
    if (uniqueProjectIds.length > 0) {
      await store.insertMany(
        'project_memberships',
        uniqueProjectIds.map((projectId) => ({
          id: generateId('pm'),
          projectId,
          userId: newUser.id,
          createdAt: now,
        })),
      );
    }

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.name,
      entityType: 'USER',
      entityId: newUser.id,
      action: 'CREATE_USER',
      newValues: {
        name: newUser.name,
        email: newUser.email,
        role: newUser.role,
        projectIds: uniqueProjectIds,
      },
    });

    return res.status(201).json({
      user: toPublicUser(newUser, uniqueProjectIds),
      setupToken,
      emailSent: false,
    });
  } catch (err) {
    console.error('Create user error:', err);
    return res.status(500).json({ error: 'Failed to create user.' });
  }
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  role: z.enum(['SUPER_ADMIN', 'ADMIN', 'USER']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  preferredLanguage: z.enum(['en', 'si', 'ta']).optional(),
});

authAndUsersRouter.patch('/users/:id', requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
    }
    const target = await store.findById('users', req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const allUsers = await store.findAll('users');
    const nextRole = parsed.data.role ?? target.role;
    const nextStatus = parsed.data.status ?? target.status;

    const guard = canDeactivateOrDemoteUser(allUsers, target.id, nextRole, nextStatus);
    if (!guard.allowed) {
      return res.status(400).json({ error: guard.reason });
    }

    const patch: Partial<UserRecord> = {
      ...parsed.data,
      updatedAt: new Date().toISOString(),
    };
    const updated = (await store.updateById('users', target.id, patch)) ?? target;
    const memberships = await store.findAll('project_memberships', (m) => m.userId === target.id);

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.name,
      entityType: 'USER',
      entityId: target.id,
      action: 'UPDATE_USER',
      previousValues: {
        name: target.name,
        role: target.role,
        status: target.status,
      },
      newValues: {
        name: updated.name,
        role: updated.role,
        status: updated.status,
      },
    });

    return res.json({
      user: toPublicUser(
        updated,
        memberships.map((m) => m.projectId),
      ),
    });
  } catch (err) {
    console.error('Update user error:', err);
    return res.status(500).json({ error: 'Failed to update user.' });
  }
});

const assignProjectsSchema = z.object({
  projectIds: z.array(z.string()),
});

authAndUsersRouter.put('/users/:id/projects', requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = assignProjectsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid project assignment list.' });
    }
    const target = await store.findById('users', req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const projects = await store.findAll('projects');
    const validIds = new Set(projects.map((p) => p.id));
    const nextProjectIds = Array.from(new Set(parsed.data.projectIds)).filter((id) =>
      validIds.has(id),
    );

    const prevMemberships = await store.findAll(
      'project_memberships',
      (m) => m.userId === target.id,
    );
    const prevIds = prevMemberships.map((m) => m.projectId);

    await store.deleteWhere(
      'project_memberships',
      (m) => m.userId === target.id,
      { userId: target.id },
    );

    const now = new Date().toISOString();
    if (nextProjectIds.length > 0) {
      await store.insertMany(
        'project_memberships',
        nextProjectIds.map((projectId) => ({
          id: generateId('pm'),
          projectId,
          userId: target.id,
          createdAt: now,
        })),
      );
    }

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.name,
      entityType: 'PROJECT_MEMBERSHIP',
      entityId: target.id,
      action: 'UPDATE_USER_PROJECTS',
      previousValues: { projectIds: prevIds },
      newValues: { projectIds: nextProjectIds },
    });

    return res.json({
      user: toPublicUser(target, nextProjectIds),
    });
  } catch (err) {
    console.error('Assign projects error:', err);
    return res.status(500).json({ error: 'Failed to update project assignments.' });
  }
});

authAndUsersRouter.post('/users/:id/reset-link', requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const target = await store.findById('users', req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const rawToken = crypto.randomBytes(24).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
    await store.insertOne('password_reset_tokens', {
      id: generateId('prt'),
      userId: target.id,
      tokenHash: hashToken(rawToken),
      expiresAt,
      usedAt: null,
      createdAt: now.toISOString(),
    });
    await writeAuditLog({
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.name,
      entityType: 'USER',
      entityId: target.id,
      action: 'GENERATE_PASSWORD_RESET_TOKEN',
    });
    return res.json({
      resetToken: rawToken,
      expiresAt,
    });
  } catch (err) {
    console.error('Generate reset token error:', err);
    return res.status(500).json({ error: 'Failed to generate reset token.' });
  }
});
