import type { Request, Response, NextFunction } from 'express';
import { classifyMongoError, DatabaseConnectionError, store } from '../db/store.js';
import {
  clearSessionCookie,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from '../services/security.js';
import { buildAuthContextUser, type AuthContextUser } from '../services/rbac.js';
import { ensureDefaults } from '../services/bootstrap.js';
import type { UserRecord } from '../../shared/types.js';

export interface AuthenticatedRequest extends Request {
  authUser?: AuthContextUser;
  userRecord?: UserRecord;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    await ensureDefaults();
    const header = req.headers.authorization;
    let token: string | undefined;
    let fromCookie = false;

    if (header && header.startsWith('Bearer ')) {
      token = header.slice('Bearer '.length).trim();
    } else {
      const cookies = parseCookieHeader(req.headers.cookie);
      if (cookies[SESSION_COOKIE_NAME]) {
        token = cookies[SESSION_COOKIE_NAME];
        fromCookie = true;
      }
    }

    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    // CSRF defense-in-depth for cookie-authenticated state-changing requests
    if (fromCookie && !SAFE_METHODS.has(req.method.toUpperCase())) {
      const xrw = req.headers['x-requested-with'];
      const ct = String(req.headers['content-type'] || '');
      if (!xrw && !ct.includes('application/json')) {
        return res.status(403).json({ error: 'Blocked potential cross-site request.' });
      }
    }

    const payload = verifySessionToken(token);
    if (!payload) {
      if (fromCookie) clearSessionCookie(res);
      return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    }

    const user = await store.findById('users', payload.sub);
    if (!user) {
      if (fromCookie) clearSessionCookie(res);
      return res.status(401).json({ error: 'Account not found.' });
    }
    if (user.status !== 'ACTIVE') {
      if (fromCookie) clearSessionCookie(res);
      return res.status(403).json({ error: 'Your account has been deactivated. Contact a Super Admin.' });
    }

    if (user.passwordChangedAt) {
      const pwdChangedEpoch = Math.floor(new Date(user.passwordChangedAt).getTime() / 1000);
      if (Number.isFinite(pwdChangedEpoch) && payload.iat < pwdChangedEpoch) {
        if (fromCookie) clearSessionCookie(res);
        return res.status(401).json({ error: 'Password was recently changed. Please sign in again.' });
      }
    }

    const memberships = await store.findWhere(
      'project_memberships',
      { userId: user.id },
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
