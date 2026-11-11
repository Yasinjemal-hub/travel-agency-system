# Travel Agency Customer Management System

An internal staff portal + Telegram bot for managing customers, flight inquiries,
ticket sales, payments, support cases, and automated notifications.

## Tech Stack (per SRS §7.1)

| Layer      | Technology                                           |
|------------|------------------------------------------------------|
| Frontend   | React 18, TypeScript, Vite, Ant Design, TanStack Query |
| Backend    | Node.js 20 LTS, TypeScript, NestJS                  |
| Database   | PostgreSQL 16, Prisma ORM                            |
| Job Queue  | pg-boss (PostgreSQL-backed)                          |
| Telegram   | grammY (webhook mode)                                |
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

# 3. Run database migrations
npm run db:migrate

# 4. Seed initial data
npm run db:seed

# 5. Start development
npm run dev:api   # Backend on http://localhost:3000
npm run dev:web   # Frontend on http://localhost:5173
```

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

