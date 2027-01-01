# PulseLine MIS – Missed Call Recovery & Agent Performance Dashboard

Built for **MaxPetZ Hospitals Pvt. Ltd.** to monitor MyOperator calling performance, missed-call recovery, callback ageing, SLA compliance, repeat callers, and agent efficiency across 21 approved agents.

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide React (Vite).
- **Backend**: Node.js + Express REST API with Zod validation, Helmet security headers, rate limiting, and CSV/XLSX formula-injection protection.
- **Database**: **Neon Serverless PostgreSQL** (via `pg` connection pool and parameterized SQL). When `DATABASE_URL` is not configured in local preview environments, the repository automatically falls back to an atomic local file store (`./data/pulseline-store.json`) so all features work out of the box.
- **Timezone**: All reporting periods, daily/weekly/monthly rollups, and timestamps are calculated in **Asia/Kolkata (IST, UTC+05:30)**.

## Application Modules (10 Sidebar Views)

1. **Overview Dashboard** — Primary KPIs, reporting vs. observation window notice, cumulative recovery cards (5–60m, >60m, Never Connected, Avg & Median), and exclusive 10-slot distribution with reconciliation checks.
2. **Agent Wise Performance** — Fixed 21-agent matrix with exclusive buckets, `TEAM TOTAL`, isolated `Unmapped / Unassigned` row, cross-agent recovery attribution, and configurable weighted scoring.
3. **Missed Call Details** — Sortable/searchable case ledger with SLA Status, recovery duration, repeat counts, and chronological timeline drawer.
4. **Lead Tracking** — Audited follow-up management separate from immutable raw call logs.
5. **Callback Management** — Actionable queues (Awaiting Callback, Attempted Not Connected, SLA Breached, Recovered, Lost, Repeat Customer) and 7 operational ageing bands.
6. **Recovery Analytics** — 9 interactive graphs, SLA monitoring, repeat-caller segmentation, and Daily/Weekly/Monthly historical rollups.
7. **Call Records** — Complete call log including `Billable` and `Pulse` columns.
8. **Data Quality & Reconciliation** — Balance check, exclusive-bucket sum check, unmatched callbacks, invalid phones, and unmapped agent alias mapping.
9. **Import History** — Idempotent CSV/XLSX import wizard (auto-detect + manual column mapping) and historical record reprocessing.
10. **Settings** — Database health check, SLA threshold, observation window, ranking sample minimum, default date range, retention policy, configurable weighted score weights, departments, and sample data controls.

## Environment Variables

Copy `.env.example` to `.env` on the backend host (never expose `DATABASE_URL` to frontend code):

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require"
CORS_ORIGIN="https://your-frontend-domain.vercel.app"
PORT=3000
```

## Database Setup (Neon Serverless PostgreSQL)

Apply the relational schema migration (`agents`, `agent_aliases`, `import_batches`, `call_records`, `missed_call_cases`, `missed_call_events`, `callback_attempts`, `lead_notes`, `audit_logs`, and `settings`):

```bash
psql "$DATABASE_URL" -f server/migrations/001_initial_schema.sql
```

On server startup, when `DATABASE_URL` is provided, the Express server also ensures the migration schema exists and runs parameterized queries through a `pg.Pool`.

## Local Commands

```bash
# Install dependencies
npm install

# Run automated calculation-engine tests
npm test

# Type-check codebase
npm run lint

# Build frontend + bundled Express server
npm run build

# Start production server
npm start
```

## Deployment Guide

- **Database**: Create a **Neon Serverless PostgreSQL** project and copy the pooled SSL connection string into `DATABASE_URL`.
- **Backend (Render / Railway / Fly.io)**:
  - Build command: `npm install && npm run build`
  - Start command: `npm start`
  - Set `DATABASE_URL`, `PORT`, and `CORS_ORIGIN`.
- **Frontend (Vercel or equivalent)**:
  - Either serve the unified Express build (recommended for same-origin `/api/*`), or deploy `dist/` to Vercel and proxy `/api/*` rewrites to your backend host.

## Access & Security Notice

Per operational requirements, this MIS opens directly to the dashboard with **no login/registration UI**. When deploying outside a trusted environment, place the service behind a **private network, VPN, or authenticated reverse proxy** (e.g., Cloudflare Access, IAP, or corporate SSO) so write operations and call records remain protected.
