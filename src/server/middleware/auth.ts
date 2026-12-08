import type { Request, Response, NextFunction } from 'express';
import { classifyMongoError, DatabaseConnectionError, store } from '../db/store.ts';
import { verifySessionToken } from '../services/security.ts';
import { buildAuthContextUser, type AuthContextUser } from '../services/rbac.ts';
import { ensureDefaults } from '../services/bootstrap.ts';
import type { UserRecord } from '../../shared/types.ts';

export interface AuthenticatedRequest extends Request {
  authUser?: AuthContextUser;
  userRecord?: UserRecord;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    await ensureDefaults();
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const token = header.slice('Bearer '.length).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    }

    const user = await store.findById('users', payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'Account not found.' });
    }
    if (user.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'Your account has been deactivated. Contact a Super Admin.' });
    }

    const memberships = await store.findAll(
      'project_memberships',
      (m) => m.userId === user.id,
    );

    req.userRecord = user;
    req.authUser = buildAuthContextUser(user, memberships);
    return next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    const dbErr = err instanceof DatabaseConnectionError ? err : classifyMongoError(err);
    if (dbErr) {
      return res.status(503).json({ error: dbErr.userMessage });
    }
    return res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

export function requireSuperAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  if (!req.authUser || req.authUser.role !== 'SUPER_ADMIN') {
    return res.status(403).json({ error: 'Super Admin privileges are required for this action.' });
  }
  return next();
}

export function requireAdminOrAbove(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  if (!req.authUser || (req.authUser.role !== 'SUPER_ADMIN' && req.authUser.role !== 'ADMIN')) {
    return res.status(403).json({ error: 'Admin or Super Admin privileges are required.' });
  }
  return next();
}
