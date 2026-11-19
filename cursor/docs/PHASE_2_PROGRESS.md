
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
- Phase 3 Task 3.1 (database foundation): migration 20261119090000_database_foundation applied to dev. reference_counters + next_reference(prefix) (atomic, per-year, gap-free on rollback); 20 FK/lookup indexes; 5 new FKs incl. customers.created_by -> users; payments->sales ON DELETE RESTRICT; 20 CHECK constraints (money, IATA, 13-digit tickets, refund sign, status values); ReferenceService. Verified from an empty DB, on the 50k bench DB and dev; schema == migrations (no drift). 32 DB-level tests (opt-in via BENCH_DATABASE_URL).
- Customer Management task: added PATCH /customers/:id/status and GET /customers/:id/history (alias of /timeline); string "false" no longer coerced to true for isActive; real-JWT auth tests (customers.auth.spec.ts).
- Independent review of Customer Management: fixed DTO crashes/gaps (array phone -> 500, blank/over-length names, impossible dates, future DOB), 409 no longer leaks the existing customer's PII, update/create/status share one response + audit-snapshot shape, no-op updates write nothing, link-code/unlink audited as their own actions (history no longer shows bogus 'Profile created'/'Customer deleted'), 128-bit link codes with one live code per customer, phone normalisation hardened. 228 tests + 59 real-DB tests pass.
- Inquiry Management (Task 2, INQ-01..INQ-09): migration 20261119150000_inquiry_management (inquiries.budget/budget_currency/next_follow_up_at, inquiry_notes table, CHECKs, deferred trigger: CONVERTED_TO_SALE requires a sale) applied to bench + dev, no drift. SRS Table 3.2a statuses kept (user decision; task's CONTACTED/FOLLOW_UP/QUOTED/LOST list not used). Endpoints POST/GET/GET:id/PATCH :id, PATCH :id/assign, PATCH :id/status, POST :id/options, POST :id/notes, GET :id/history, POST :id/convert (+ existing preview/send-options). Every change locks the row and writes its audit entry (= history) in the same transaction; reference numbers via ReferenceService. InquiriesModule registered in AppModule. 78 unit + 82 real-DB HTTP tests (inquiries.e2e.spec.ts, opt-in BENCH_DATABASE_URL).
- Sales Management (Task 3, SAL-01/SAL-06/SAL-10 + INQ-07): migration 20261119180000_sales_management (sales.subtotal/discount/discount_reason/tax_rate/tax_amount/sale_date/notes/cancelled_at/cancellation_reason/version; amount_due is now the TOTAL; CHECK amount_due = subtotal + service_fee - discount + tax_amount) applied to bench + dev, no drift. Routes POST/GET /sales, GET/PATCH /sales/:id, PATCH /sales/:id/status, GET /sales/:id/history; SalesModule registered. Totals are always server-computed (exact Decimal, tax half-up); client-sent totals are 400. Optimistic locking via `version` + row locks. Inquiry conversion lives only in SalesService.convertInquiry (POST /sales {inquiryId,optionId} and POST /inquiries/:id/convert share it). Old unrouted payment/issue/reschedule/nightly code removed (belongs to Payment/Passenger Management). 54 unit + 81 real-DB HTTP tests (sales.e2e.spec.ts, opt-in BENCH_DATABASE_URL).
- Passenger Management (Task 4, SAL-02): migrations 20261119210000_passenger_management (first/middle/last name, date_of_birth, gender M/F/X, nationality ISO alpha-3, passport_number_enc + passport_hash + passport_expiry_date, version, CHECKs, UNIQUE(sale_id, passport_hash)) and 20261119210100_passenger_drop_plaintext_passport (drops passport_no; refuses to run while plaintext remains; `npm run db:encrypt-passports` converts it). Passport numbers: AES-256-GCM, random IV per value, bound to the row id; keyed HMAC index scoped per sale for duplicate detection. Keys from env only (PASSPORT_ENCRYPTION_KEY[_ID|_OLD_KEYS], PASSPORT_INDEX_KEY), app refuses to start without them; docker-compose passes them through from the host. Routes: POST/GET /sales/:saleId/passengers, GET/PATCH /passengers/:id (+ ?revealPassport=true: audited, Admin/Manager/owning agent). Responses always masked; support/finance get no DOB/gender/passport data. Sales creation/conversion now use PassengersService (SalePassengerDto removed; POST /sales passengers use firstName/lastName). Customer profile GET /customers/:id now returns passengers as name+type only (it returned every passenger column). 34 rules + 31 crypto unit tests, 79 real-DB HTTP tests (passengers.e2e.spec.ts). Real-DB suites must run serially: `npm run test:db`.

## Important decisions
- Customer deactivation uses PATCH {isActive} (SRS has no explicit call, per architecture open item)
- Inquiries keep SRS Table 3.2a statuses; follow-ups are a next_follow_up_at field, not a status. Assignable roles: SALES_AGENT, MANAGER. Sales agents read own + unassigned, work only their own (self-assign first). Internal notes visible to INQUIRIES:UPDATE roles only; note text never enters audit_logs.
Record approved architecture and database decisions here.

## Known issues
- Customer phone E.164 CHECK not added: sample customer 'yasin' has phone 0936317286. Normalise that row first.
- Dev .env JWT_SECRET is a placeholder-looking value; replace before any shared/production deployment.
- Next (approval needed): Phase 3 cross-cutting hardening (ownership policy, transactional audit, error filter, server-side must-change-password, throttling), then Airports -> Inquiries.
- Perf test (`customers.search.perf.spec.ts`) is opt-in: set BENCH_DATABASE_URL to a disposable DB whose name contains "bench" (migrations applied). Needs VACUUM after bulk loads for GIN trigram indexes.
- ESLint has no config file in the repo.

- Web UI not yet checked in a real browser (only API flow via Vite proxy + tests/build).
- Telegram deep-link button / QR / revoke UI is Phase 5 (TG-02); backend endpoints exist.
- Inquiries/Sales/Support tabs show the latest 10 records (profile endpoint limit).
- Existing sample customer 'yasin' has a non-E.164 phone (0936317286); not changed.
- SEC-09 (restrict passport/phone visibility by role): passenger passport numbers are now encrypted/masked, but customers.passport_no is still plaintext and returned by the customer endpoints (Customer Management, not yet changed).
- Sales/inquiry transactions that lock a row still use Prisma's default 5 s transaction timeout (passenger writes use LOCKING_TX: 10 s wait, 30 s): under heavy load a queued request can get 500 'Transaction already closed'.
- Edit form cannot clear dates (backend ignores empty dates on PATCH).

## Next task
Awaiting approval for Payment Management (PAID / TICKET_ISSUED / REFUNDED are unreachable via the API until they exist). Inquiry conversion already creates a RESERVED sale (one segment, customer as lead passenger); SalesService still uses count()+1 references and is not registered in AppModule.
