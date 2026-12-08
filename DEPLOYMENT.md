# Deployment & Operations Guide — Community Finance Manager

This application is structured as a unified TypeScript full-stack app (React + Vite frontend and Express API backend) designed for **Vercel** deployment with **MongoDB** (such as MongoDB Atlas) as the persistent database.

---

## 1. Prerequisites

- **MongoDB** database (MongoDB Atlas free or dedicated cluster, or self-hosted MongoDB 6+)
- **Vercel** account (connected to your Git repository, or using `vercel` CLI)
- **Node.js 20+** for local development and automated test execution

---

## 2. Environment Variables

Configure the following environment variables in **Vercel Project Settings → Environment Variables** (and in `.env` for local development — never commit `.env` to Git):

| Variable | Required | Description |
| --- | --- | --- |
| `MONGODB_URI` | **Yes (Production)** | MongoDB connection string, e.g. `mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority` |
| `MONGODB_DB_NAME` | Recommended | Database name inside your cluster (defaults to `community_finance_manager`) |
| `SESSION_SECRET` | **Yes (Production)** | Long cryptographically random string (`openssl rand -hex 32`) used to sign authentication tokens |
| `APP_URL` | Recommended | Public URL of your deployed Vercel app (e.g. `https://your-org-finance.vercel.app`) |
| `ALLOWED_ORIGINS` | Recommended | Comma-separated list of trusted frontend origins allowed to call `/api/*` |
| `ORGANIZATION_NAME` | Optional | Initial display name for your organization |
| `BOOTSTRAP_ADMIN_EMAIL` | Optional | Automatically creates the first Super Admin on startup if the database has zero users |
| `BOOTSTRAP_ADMIN_PASSWORD` | Optional | Password for `BOOTSTRAP_ADMIN_EMAIL` (min 8 chars) |
| `BOOTSTRAP_ADMIN_NAME` | Optional | Full name for `BOOTSTRAP_ADMIN_EMAIL` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional | SMTP settings if you connect an outbound mail relay for password reset notifications |

> **Local Preview Fallback**: When `MONGODB_URI` is not set in local development, the app automatically stores data in `.data/cfm-store.json` so you can test locally before connecting MongoDB. In production on Vercel, always set `MONGODB_URI` and `SESSION_SECRET` because serverless filesystems are ephemeral.

---

## 3. Deploying to Vercel with MongoDB Atlas

1. **Create a MongoDB Atlas Cluster**:
   - Create a database user with `readWrite` permissions on `community_finance_manager`.
   - Under **Network Access**, allow access from Vercel serverless IPs (or configure Atlas Private Endpoint / `0.0.0.0/0` with strong database credentials and TLS enabled).
   - Copy the Node.js connection string (`mongodb+srv://...`).

2. **Connect & Deploy on Vercel**:
   - Push this repository to GitHub / GitLab / Bitbucket and import it in Vercel (or run `npx vercel`).
   - Vercel automatically reads `vercel.json`:
     - Builds the Vite frontend into `dist/`
     - Routes `/api/*` requests to the serverless Express handler in `api/index.ts`
     - Routes all non-API paths to `index.html` for React Router SPA navigation
   - Add `MONGODB_URI`, `MONGODB_DB_NAME`, `SESSION_SECRET`, `APP_URL`, and `ALLOWED_ORIGINS` under **Settings → Environment Variables**.
   - Trigger a deployment.

3. **Verify Deployment Health**:
   - Visit `https://<your-domain>/api/health`
   - Expected response: `{"status":"ok","timestamp":"...","storageDriver":"mongodb"}`

4. **First-Run Super Admin Setup**:
   - Open your deployed URL in a browser.
   - Because public self-registration is disabled and the database starts with zero users, the **First-Run Super Admin Setup** screen appears automatically.
   - Enter your organization name, Super Admin full name, email, and strong password (optionally check the starter Sri Lankan sample projects box to explore immediately).
   - Once the first Super Admin account is created, the setup flow is permanently closed. All subsequent Admins and Users must be created by a Super Admin in **Users & Access**.

---

## 4. Database Indexing & Integrity

On first connection to MongoDB, `src/server/db/store.ts` automatically ensures indexes across collections, including:
- Unique email index on `users`
- Unique `(userId, projectId)` index on `user_project_assignments`
- Unique `referenceNumber` and `idempotencyKey` indexes on `transactions`
- Compound `(projectId, entryDate)` and `(financialAccountId, entryDate)` indexes on `ledger_entries`
- Compound `(projectId, createdAt)` index on `audit_logs`

All monetary values are stored as exact integer cents (`LKR 1 = 100 cents`) to eliminate floating-point rounding drift.

---

## 5. Backups & Recovery

- **MongoDB Atlas Continuous Backups / Snapshots**: Enable scheduled snapshots in Atlas for point-in-time recovery.
- **Manual Backup (`mongodump`)**:
  ```bash
  mongodump --uri="$MONGODB_URI" --db="community_finance_manager" --archive=cfm-backup-$(date +%F).gz --gzip
  ```
- **Manual Restore (`mongorestore`)**:
  ```bash
  mongorestore --uri="$MONGODB_URI" --db="community_finance_manager" --archive=cfm-backup-YYYY-MM-DD.gz --gzip --drop
  ```

---

## 6. Local Development & Automated Testing

```bash
# Install dependencies
npm install

# Run unit tests (accounting engine, balances, budgets, reports, and 3-role RBAC rules)
npm test

# Type-check & production build
npm run build

# Start local full-stack development server on http://localhost:3000
npm run dev
```

---

## 7. Security Checklist Before Go-Live

- [ ] `SESSION_SECRET` is set to a unique 32+ byte random secret in Vercel Environment Variables
- [ ] `MONGODB_URI` uses TLS (`mongodb+srv://`) with a dedicated least-privilege database user
- [ ] `ALLOWED_ORIGINS` is restricted to your production domain(s)
- [ ] Only trusted officers are granted `SUPER_ADMIN` role; operational members use `ADMIN` or `USER` with explicit project assignments
- [ ] Remove any optional `BOOTSTRAP_ADMIN_*` environment variables after initial Super Admin setup
