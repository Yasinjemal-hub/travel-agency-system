# Deployment Checklist — Travel Agency Management System

## 1. Environment Variables (Production / Render)
- [ ] `NODE_ENV=production`
- [ ] `TRUST_PROXY=1` (or exact proxy hop count; never `true`)
- [ ] `FRONTEND_URL=https://<your-production-domain>` (required for CORS and `Secure` cookies)
- [ ] `JWT_SECRET` (≥ 32 chars, ≥ 10 distinct chars, no placeholders)
- [ ] `JWT_ACCESS_EXPIRY=15m` (≤ 60m)
- [ ] `DATABASE_URL` (PostgreSQL connection string with ≥ 12-char non-default password)
- [ ] `PASSPORT_ENCRYPTION_KEY` (32 random bytes, base64-encoded)
- [ ] `PASSPORT_INDEX_KEY` (32 random bytes, base64-encoded)

## 2. Database & Migrations
- [ ] Verify migration status against target DB: `npx prisma migrate status --schema=apps/api/prisma/schema.prisma`
- [ ] Apply migrations safely: `npx prisma migrate deploy` (automatic on API container startup in `apps/api/Dockerfile`)
- [ ] Confirm no destructive commands (`migrate reset`, `db push --force-reset`) are used

## 3. Service & Health Checks
- [ ] API service built from `apps/api/Dockerfile`, health check path set to `/api/v1/health`
- [ ] Web service built from `apps/web/Dockerfile`, serving `dist/` via Nginx
- [ ] Verify `/api/v1/health` returns `200 OK` post-deploy

## 4. Post-Deploy Smoke Tests
- [ ] Staff login and `mustChangePassword` flow
- [ ] Customer portal login (`/portal`)
- [ ] CORS headers and `Secure` `httpOnly` refresh cookies over HTTPS
