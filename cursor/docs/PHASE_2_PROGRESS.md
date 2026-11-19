
# Phase 2: Customer Management

## Project status
Phase 1: COMPLETED
Phase 2: IN PROGRESS

## Architecture
Follow the existing repository architecture.
Do not change the technology stack.

## Customer requirements

- [x] CUS-01: Customer CRUD (backend API)
- [x] CUS-02: E.164 phone normalization and deduplication (409 with existing customer)
- [ ] CUS-03: Search, filters and pagination
- [ ] CUS-04: Customer profile and timeline
- [ ] CUS-05: Telegram linking status
- [x] CUS-06: Soft delete and deactivation (backend)
- [ ] CUS-07: Customer merging (optional)

## Current task
Step 6 (CUS-06 deactivation + final QA of CUS-01..06) complete. CUS-07 (merge) NOT started: awaiting approval. See cursor/docs/STEP6_COMPLETION_REPORT.md.

## Completed tasks
- Step 1: Customer database schema
- Step 2: Customer Backend API (POST/GET/GET:id/PATCH/DELETE), transactional audit logging, 61 tests passing

- Step 3: search (name/phone/email/passport/telegram, trigram indexes), filters, sort allowlist, pagination cap, raw parameterized SQL id page; 50k benchmark all queries <1s (max ~0.5s)
- Step 4: apps/web (React+Vite+antd+TanStack Query): login, customer list/search/filter/sort/paginate, create, edit, details; duplicate-phone link; role-based actions; 18 web tests
- Step 5: profile tabs (Overview, Inquiries, Sales, Travel History, Support, Telegram Messages, Activity Timeline); new GET /customers/:id/{timeline (cursor, role-aware audit summary), telegram-messages, travel-history}; 14 backend + 6 web tests
- SRS audit fixes: telegram_chats.chat_id nullable (link-code endpoint crashed on 2nd code); forced password change screen (USR-02); DD/MM/YYYY + 24h EAT display and EAT day boundaries for date filters (SRS 5.1); left navigation
- Step 6: PATCH isActive deactivate/reactivate (audited as DEACTIVATE/REACTIVATE); admin-only DELETE, 409 CUSTOMER_HAS_SALES when sales exist; isActive list filter + CustomerPicker; audit logs no longer store tokens/link codes; JWT secret fallback removed

## Important decisions
- Customer deactivation uses PATCH {isActive} (SRS has no explicit call, per architecture open item)
Record approved architecture and database decisions here.

## Known issues
- Perf test (`customers.search.perf.spec.ts`) is opt-in: set BENCH_DATABASE_URL to a disposable DB whose name contains "bench" (migrations applied). Needs VACUUM after bulk loads for GIN trigram indexes.
- ESLint has no config file in the repo.

- Web UI not yet checked in a real browser (only API flow via Vite proxy + tests/build).
- Telegram deep-link button / QR / revoke UI is Phase 5 (TG-02); backend endpoints exist.
- Inquiries/Sales/Support tabs show the latest 10 records (profile endpoint limit).
- Existing sample customer 'yasin' has a non-E.164 phone (0936317286); not changed.
- SEC-09 (restrict passport/phone visibility by role) not implemented.
- Edit form cannot clear dates (backend ignores empty dates on PATCH).

## Next task
Awaiting approval for CUS-07 (merge) or the next module.
