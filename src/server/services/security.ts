import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
export const SESSION_COOKIE_NAME = 'cfm_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

function isProductionRuntime(): boolean {
  return (
    process.env.NODE_ENV !== 'test' &&
    (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production')
  );
}

function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (isProductionRuntime()) {
    throw new Error(
      'SESSION_SECRET environment variable (at least 16 characters) is required in production.',
    );
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function setSessionCookie(res: Response, token: string, ttlSeconds = SESSION_TTL_SECONDS): void {
  const secure = isProductionRuntime() ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttlSeconds}${secure}`,
  );
}

export function clearSessionCookie(res: Response): void {
  const secure = isProductionRuntime() ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
  );
}

export function generateId(prefix = ''): string {
  const raw = crypto.randomUUID();
  return prefix ? `${prefix}_${raw}` : raw;
}

export function generateReferenceNumber(prefix: 'INC' | 'EXP' | 'CDN' | 'IDN' | 'TRF' | 'ADJ'): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

/**
 * Hashes a password using scrypt with a 16-byte random salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash using timing-safe comparison.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export interface SessionTokenPayload {
  sub: string;
  role: string;
  iat: number;
  exp: number;
}

/**
 * Issues an HMAC-SHA256 signed Bearer token (12h validity).
 */
export function signSessionToken(userId: string, role: string, ttlSeconds = 60 * 60 * 12): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      role,
      iat: now,
      exp: now + ttlSeconds,
    } satisfies SessionTokenPayload),
  ).toString('base64url');

  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${header}.${payload}`)
    .digest('base64url');

  return `${header}.${payload}.${signature}`;
}

/**
 * Verifies an HMAC-SHA256 signed Bearer token. Returns null if invalid or expired.
 */
export function verifySessionToken(token: string): SessionTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const decodedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as {
      alg?: string;
      typ?: string;
    };
    if (decodedHeader.alg !== 'HS256' || decodedHeader.typ !== 'JWT') {
      return null;
    }

    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(`${header}.${payload}`)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!decoded.sub || typeof decoded.exp !== 'number' || typeof decoded.iat !== 'number') return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

const ALLOWED_ATTACHMENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

/**
 * Validates receipt file MIME type, size limit, and magic bytes.
 */
export function validateAttachmentUpload(params: {
  originalFilename: string;
  contentType: string;
  dataBase64: string;
  maxBytes?: number;
}): { valid: boolean; error?: string; buffer?: Buffer; sanitizedFilename?: string } {
  const { originalFilename, contentType, dataBase64, maxBytes = 4 * 1024 * 1024 } = params;
  if (!ALLOWED_ATTACHMENT_TYPES.has(contentType)) {
    return { valid: false, error: 'Only JPEG, PNG, WebP images and PDF files are allowed.' };
  }

  const cleanBase64 = dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }
  if (buffer.length > maxBytes) {
    return {
      valid: false,
      error: `File exceeds the maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }

  // Verify magic bytes match claimed MIME type
  const matchesMagic =
    (contentType === 'image/jpeg' && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) ||
    (contentType === 'image/png' &&
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47) ||
    (contentType === 'image/webp' &&
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP') ||
    (contentType === 'application/pdf' &&
      buffer.length >= 4 &&
      buffer.subarray(0, 4).toString('ascii') === '%PDF');

  if (!matchesMagic) {
    return {
      valid: false,
      error: 'File content does not match the declared image/PDF format.',
    };
  }

  const sanitizedFilename = originalFilename
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120) || 'receipt';

  return { valid: true, buffer, sanitizedFilename };
}

/**
 * Simple in-memory sliding-window rate limiter per IP + bucket.
 */
export function createRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (hits.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= options.maxRequests) {
      return res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
    }
    recent.push(now);
    hits.set(ip, recent);
    if (hits.size > 2000) {
      for (const [k, v] of hits.entries()) {
        if (v.every((ts) => ts <= cutoff)) hits.delete(k);
      }
    }
    return next();
  };
}
