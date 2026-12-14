import express from 'express';
import { classifyMongoError, DatabaseConnectionError, store } from './db/store.js';
import { authAndUsersRouter } from './routes/authAndUsers.js';
import { projectsAndAccountsRouter } from './routes/projectsAndAccounts.js';
import { transactionsAndDonationsRouter } from './routes/transactionsAndDonations.js';
import { reportsAndDashboardRouter } from './routes/reportsAndDashboard.js';
import { createRateLimiter } from './services/security.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  // Security headers (never set X-Frame-Options to preserve AI Studio iframe preview)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Strict origin-checked CORS (never wildcard '*' on authenticated endpoints)
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.includes(origin) || origin === process.env.APP_URL)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Idempotency-Key, X-Requested-With',
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  app.use(express.json({ limit: '8mb' }));

  const apiLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 240 });
  app.use('/api', apiLimiter);

  // Health-check endpoint (for Vercel, Cloud Run, and monitoring)
  app.get('/api/health', async (_req, res) => {
    try {
      const db = await store.ping();
      return res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        storageDriver: db.driver,
      });
    } catch (err) {
      console.error('Health check failed:', err);
      const dbErr = err instanceof DatabaseConnectionError ? err : classifyMongoError(err);
      return res.status(503).json({
        status: 'degraded',
        error: dbErr ? dbErr.userMessage : 'Database connection unavailable.',
      });
    }
  });

  app.use('/api', authAndUsersRouter);
  app.use('/api', projectsAndAccountsRouter);
  app.use('/api', transactionsAndDonationsRouter);
  app.use('/api', reportsAndDashboardRouter);

  // Return JSON 404 for unknown API paths
  app.use('/api', (_req, res) => {
    return res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

export const app = createApp();
