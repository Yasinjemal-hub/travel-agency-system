# Travel Agency Customer Management System

An internal staff portal + Telegram bot for managing customers, flight inquiries,
ticket sales, payments, support cases, and automated notifications.

## Tech Stack (per SRS §7.1)

| Layer      | Technology                                           |
|------------|------------------------------------------------------|
| Frontend   | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, TanStack Query |
| Backend    | Node.js 20 LTS, TypeScript, NestJS                  |
| Database   | PostgreSQL 16, Prisma ORM                            |
| Job Queue  | pg-boss (PostgreSQL-backed); optional BullMQ + Redis for staff copies |
| Telegram   | grammY (webhook or long polling)                                |
| Exports    | ExcelJS (.xlsx), PDFKit (.pdf)                       |
| Deployment | Docker Compose, Nginx, Let's Encrypt                 |

## Project Structure

```
travel-agency-cms/
├── apps/
│   ├── api/          # NestJS backend API + worker
│   └── web/          # React frontend (Vite)
├── packages/
│   └── shared/       # Shared TypeScript types & constants
├── docker-compose.yml
├── .env.example
└── README.md
```

## Prerequisites

- Node.js >= 20.0.0
- PostgreSQL 16
- A Telegram bot token (from BotFather)

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy environment file
cp .env.example .env
# Edit .env with your database URL and bot token
# Local http only: set COOKIE_INSECURE=true so the browser keeps the session cookie

# 3. Run database migrations
npm run db:migrate

# 4. Seed initial data
npm run db:seed

# 5. Start development
npm run dev:api   # Backend on http://localhost:3000
npm run dev:web   # Frontend on http://localhost:5173
```

The seed prints a one-time administrator password unless `SEED_ADMIN_PASSWORD` is set; it must be changed at first login.

## Tests and Checks

```bash
npm run lint                              # bugs and formatting, API and web
npm run test --workspace=apps/api         # without a database the end-to-end suites are skipped
npm run test --workspace=apps/web
npm run build
```

The end-to-end suites need a **disposable** PostgreSQL database whose name contains `bench` or `tmp`. They delete data and
refuse any other name. Never point them at development or production.

```bash
createdb travel_agency_bench
# audit_logs is append-only; only the test database may clean it up
psql -d travel_agency_bench -c "ALTER DATABASE travel_agency_bench SET app.allow_audit_maintenance = 'on'"
export DATABASE_URL=postgresql://postgres:<DB_PASSWORD>@localhost:5432/travel_agency_bench
export BENCH_DATABASE_URL=$DATABASE_URL
npm run db:deploy --workspace=apps/api
npm run test --workspace=apps/api -- --runInBand
PERF=1 npm run test --workspace=apps/api -- srs-performance   # 50,000 customers; use a database of its own
```

Deployment, monitoring, backup and restore: `docs/deployment.md`. Requirement status: `docs/audit/`.

## User Roles

| Role               | Description                                    |
|--------------------|------------------------------------------------|
| System Administrator | Users, roles, settings, templates, broadcasts |
| Manager            | Dashboards, reports, oversight                  |
| Sales Agent        | Customers, inquiries, sales                     |
| Customer Support   | Support cases, customer communication           |
| Finance Officer    | Payments, refunds, financial reports            |

## API Documentation

Swagger UI available at `/api/docs` in non-production environments.

## Environment Variables

See `.env.example` for all required configuration.

