# Step 6 Completion Report: Customer Deactivation and Final QA (CUS-01 to CUS-06)

Date: 2026-11-18. Scope: CUS-01 to CUS-06. **CUS-07 (merge) is not started; it is awaiting approval.**

## 1. Completed requirements

| ID | Requirement | Status | Evidence |
|----|-------------|--------|----------|
| CUS-01 | Create, view, edit profiles | Done | API + UI; field errors; 35-check live QA |
| CUS-02 | No duplicate phones; E.164 | Done | Five spellings of one number all return 409 with a link to the existing customer. 8 concurrent creates give exactly one 201. DB unique index. |
| CUS-03 | Search + filters, <1 s at 50,000 customers | Done | 27 benchmark checks pass; slowest 462 ms (benchmark DB, this machine) |
| CUS-04 | Profile tabs, newest first, own records only | Done | Overview, Inquiries, Sales, Travel History, Support, Telegram Messages, Timeline; cross-customer leak checks passed |
| CUS-05 | Telegram link status + username | Done (view). Deep-link/QR UI is Phase 5 (TG-02). | Pending (unused) code never shows as "linked" |
| CUS-06 | Deactivate, reactivate, admin-only hard delete, blocked when sales exist | Done | see below |

Step 6 specifics:
- **Soft delete:** `PATCH /customers/:id {isActive:false}`. History kept (inquiries, sales, messages still on the profile).
- **Reactivation:** `PATCH {isActive:true}`; UI: More → Reactivate customer. Consistent with the architecture's open item (deactivate via PATCH).
- **Hidden from pickers:** list API filter `isActive=true|false`; reusable `CustomerPicker` always requests active customers only. A "Status" filter in the list lets staff find deactivated customers.
- **Hard delete:** `DELETE /customers/:id`, administrators only (403 for everyone else, enforced in the permission guard and again in the service). **409 `CUSTOMER_HAS_SALES`** when any sale exists (nothing changes, no audit entry). Concurrent sale creation is also caught (foreign key, mapped to the same 409). Related inquiries, cases, notifications, Telegram chats and incoming messages are deleted in the same transaction.
- **Audit:** every create, update, deactivate (`DEACTIVATE`), reactivate (`REACTIVATE`), delete (`DELETE`) writes a before/after entry with the user, in the same transaction as the change.

## 2. Failed tests

Final state: **no failing tests.**
- Backend: 121 passed, 27 skipped (the 50k benchmark, which is opt-in via `BENCH_DATABASE_URL`; it was run separately: 27/27 passed).
- Web: 35 passed. Type-check clean. Production build succeeds.
- Live QA script against the real API and database: 35/35 checks.

Failures found during QA and fixed before this report:
1. Telegram link code appeared in `audit_logs` via the `deepLink` URL (caught by the live QA script; redaction rule extended; unit test strengthened).
2. Two 50k benchmark queries exceeded 1 s once. Cause was my own new benchmark test rewriting all 50,000 rows. The test was corrected and the full run then passed. This was not a defect in the search.
3. Earlier in the step: audit interceptor stored login/refresh tokens in plaintext; hardcoded JWT fallback secret; link-code endpoint failed on the second code (see section 4 and the Step 5 audit).

## 3. Outstanding issues (not fixed; need your decision)

| # | Severity | Issue |
|---|----------|-------|
| 1 | **High: needs action** | `audit_logs` in the **dev database still contains one old row with a plaintext access + refresh token** (created before the fix by my test refresh calls). I did not edit audit data without your approval. Recommended: delete the token text from that row (`UPDATE audit_logs SET after='[REDACTED]' WHERE after LIKE '%accessToken%' OR after LIKE '%refreshToken%'`) and `DELETE FROM refresh_tokens` once. Check production for the same rows if the interceptor ever ran there. |
| 2 | **High** | Dependency vulnerabilities (`npm audit --omit=dev`): 19 (1 critical, 9 high). Critical is `tar` via bcrypt's install tooling (build-time, not request path). High: `@nestjs/core`/`platform-express`/`swagger`/`config` (lodash), multer, body-parser, js-yaml, zod: mostly denial-of-service; fixes need upgrades, some breaking. `react-router-dom` has an open-redirect advisory (fixable within v6). I changed no dependencies. |
| 3 | Medium | Existing sample customer `yasin` has phone `0936317286` (not E.164). It could be duplicated by `+251936317286`. No DB-level format check exists because that row would violate it. Normalise the row, then add a CHECK constraint. |
| 4 | Medium | SEC-09 (passport/phone visibility by role) is not implemented; Finance Officer can read passport numbers. |
| 5 | Medium | The audit interceptor's own entries for non-customer routes store response bodies (now redacted for secrets). Consider an allow-list instead. |
| 6 | Low | Inquiries/Sales/Support tabs show the latest 10 records. No "load more". |
| 7 | Low | Web UI has not been viewed in a real browser (browser tooling failed to connect). All checks were API-level, unit tests, type-check and build. |
| 8 | Low | "Inactive customers cannot receive new records" is not enforced yet because inquiry/sales/support creation does not exist in the running API. When those modules ship they must reject inactive customers and use `CustomerPicker`. |
| 9 | Info | Default seeded admin password `Admin1234!` with `mustChangePassword=false`. Change it immediately on any shared environment. |

## 4. CUS-07 status (merge): not started

You asked me not to start it until approved. In the previous turn I had built a merge screen and a small merge fix before this instruction. **I have removed all of it.** What remains is only what existed from Step 2: the backend endpoint `POST /customers/merge`, unchanged and untested. Known gaps to fix when you approve CUS-07: it does not move `incoming_messages`; no UI; no tests.

## 5. Files changed (Step 6 + QA + the Step 1-5 audit fixes)

Backend (`apps/api`):
- `prisma/schema.prisma` (indexes; `TelegramChat.chatId` nullable)
- `src/modules/customers/customers.service.ts`, `customers.controller.ts`, `dto/customer.dto.ts`
- `src/common/interceptors/audit.interceptor.ts` (secret redaction)
- `src/modules/auth/jwt.strategy.ts` (no fallback secret), `auth.controller.ts` (refresh no longer crashes)
- `src/modules/inquiries/inquiries.service.ts`, `sales/sales.service.ts` (one non-null assertion each, because of the nullable chat id; no behaviour change)
- `tsconfig.json`
- Tests (new): `customers.search.spec.ts`, `customers.search.perf.spec.ts`, `customers.history.spec.ts`, `customers.lifecycle.spec.ts`, `customers.telegram-link.spec.ts`, `audit.interceptor.spec.ts`; updated `customers.service.spec.ts`, `customers.integration.spec.ts`

Frontend (`apps/web`, entirely new): Vite/React/Ant Design/TanStack Query app. Key files: `src/lib/{api,format,permissions}.ts`, `src/auth/*` (login, change password), `src/layout/*`, `src/features/customers/*` (list, form, detail, profile tabs, `CustomerActions`, `CustomerPicker`, timeline, list params), 7 test files.

Docs: `cursor/docs/PHASE_2_PROGRESS.md`, this report. `package-lock.json` changed from installing web dependencies.

## 6. Database migrations (apply in order)

1. `20261116071831_init` (existing)
2. `20261118090000_customer_search_indexes`: trigram indexes on `customers.phone` and `telegram_chats.username`; `telegram_chats(customer_id,status)`, `sales(customer_id)`, `sale_segments(sale_id,depart_at)`.
3. `20261118120000_telegram_chat_id_nullable`: `telegram_chats.chat_id` DROP NOT NULL (a pending link code has no chat yet).

Both new migrations are additive and were applied to the dev and benchmark databases. Rollback of #3: set NULL chat ids to unique placeholders, then `SET NOT NULL`.

## 7. Deployment instructions

Prerequisites: Node >= 20, PostgreSQL 16 with the `pg_trgm` extension (the init migration creates it), HTTPS in front (the refresh cookie is `Secure` in production).

1. `npm install` at the repository root.
2. Environment (`apps/api/.env`, never committed): `DATABASE_URL`, **`JWT_SECRET` (now mandatory: the API refuses to start without it; use a random 64+ character value)**, `NODE_ENV=production`, `FRONTEND_URL=https://<portal domain>` (CORS), `API_PREFIX=api/v1`, `PORT`, `TELEGRAM_BOT_USERNAME`.
3. `npm run db:generate --workspace=apps/api` then `npm run db:deploy --workspace=apps/api` (runs `prisma migrate deploy`).
4. First install only: `npm run db:seed --workspace=apps/api` (admin user `admin@travelagency.et`, airports, categories, templates, settings). Change the admin password at once.
5. Build: `npm run build --workspace=apps/api` and `npm run build --workspace=apps/web`.
6. Run the API: `node apps/api/dist/src/main` (under a process manager). Serve `apps/web/dist` from Nginx and proxy `/api/` to the API so browser and API share one origin (the refresh cookie is `SameSite=Strict`).
7. After any large bulk import into `customers`, run `VACUUM (ANALYZE) customers, telegram_chats, sales, sale_segments;` so the search indexes are fully merged.
8. Verify: `GET /api/v1/health`, log in, open a customer, run `npm test --workspace=apps/api`.
