# PostgreSQL 16 & Prisma 5.22 — Database Performance, Reliability & Backup Guide

## 1. Schema & Architecture Review
- **Engine & ORM:** PostgreSQL 16 + Prisma ORM `5.22.0` (`26` migrations in `apps/api/prisma/migrations`).
- **Primary Keys & Timestamps:** UUID primary keys (`@db.Uuid`), UTC timestamps (`@db.Timestamptz`), and exact financial precision (`@db.Decimal(12, 2)`).
- **Security at Rest:** Customer and passenger passport numbers are encrypted with AES-256-GCM (`passportNoEnc`) and indexed via keyed HMAC (`passportHash`).
- **Concurrency & Transactions:** Financial mutations (`PaymentsService.record`, `refund`) use `LOCKING_TX` with `SELECT ... FOR UPDATE` row-level locking on `sales` to prevent race conditions and duplicate/over-payments.

## 2. Query & Index Observations
1. **Customer Search:** `20261118090000_customer_search_indexes` provides search indexing. Ensure `emailNormalized` and `phone` remain uniquely indexed (`@unique`).
2. **Inquiry Filtering & Sales Reports:** Filter queries on `inquiries(status, assigned_agent_id, created_at)` and `sales(ticket_status, sales_agent_id, created_at)` benefit from composite indexes when table volume grows beyond 50k+ rows.
3. **Audit Log Queries:** `audit_logs` grows monotonically; index `(entity_type, entity_id, created_at DESC)` for fast entity history lookups and `(created_at)` for time-range pruning/archival.
4. **Connection Pooling:** In production, configure `connection_limit` in `DATABASE_URL` (e.g., `?connection_limit=20&pool_timeout=10`) or front PostgreSQL with PgBouncer in transaction mode.

## 3. Backup & Retention Procedure
- **Daily Automated Backup (Logical Custom Format):**
  ```powershell
  $date = Get-Date -Format "yyyy-MM-dd_HHmm"
  pg_dump -U postgres -h localhost -F c -b -v -f "backups\travel_agency_$date.dump" travel-agency
  ```
- **Retention Policy:**
  - Daily backups: retain **30 days** (BAK-01)
  - Weekly backups (Sunday): retain **8 weeks**
  - Monthly backups (1st of month): retain **12 months**

## 4. Recovery & Restore Testing Procedure
1. **Create an isolated restore-test database (never overwrite production):**
   ```sql
   CREATE DATABASE travel_agency_restore_test;
   ```
2. **Restore the dump:**
   ```powershell
   pg_restore -U postgres -h localhost -d travel_agency_restore_test -v "backups\travel_agency_<timestamp>.dump"
   ```
3. **Verify row counts & migration state:**
   ```powershell
   $env:DATABASE_URL="postgresql://postgres:<DB_PASSWORD>@localhost:5432/travel_agency_restore_test?schema=public"
   npx prisma migrate status --schema=apps/api/prisma/schema.prisma
   ```

## 5. Migration Safety Procedure
1. Always take a pre-migration `pg_dump` snapshot.
2. Test `npx prisma migrate deploy` against a staging/bench database (`travel_agency_bench`) first.
3. Never run `prisma migrate reset` or `prisma db push --force-reset` against production.
