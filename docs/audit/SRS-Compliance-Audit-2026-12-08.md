> **Note:** the scorecard below is the pre-remediation state. See Appendix B for what changed afterwards.

# SRS Compliance Audit — Travel Agency Customer Management System

| | |
|---|---|
| **Audit date** | 2026-12-08 |
| **SRS baseline** | *Software Requirements Specification – Travel Agency Customer Management System*, Nov 9 2026 (`cursor/Software Requirements Specification – Travel Agency Customer Management System (1).pdf`) |
| **Code baseline** | branch `feat/ui-shadcn`, HEAD `ddadc46` (275 files differ from `master`; this audit covers the branch, not `master`) |
| **Method** | Static trace of every requirement through Prisma schema → API controller/service → React page, plus test suites executed during this audit. Stale build output (`apps/api/dist/`), runtime logs (`*.log`) and earlier self-reported docs (`docs/phase-4.8-integration-report.md`, `docs/telegram-setup-and-test-report.md`) were **not** accepted as verification evidence. |
| **Source code modified** | None |

### Classification key

| Status | Meaning (as applied in this audit) |
|---|---|
| 🟢 **GREEN** | Fully implemented **and** a test executed during this audit passed that asserts the acceptance criterion. |
| 🟡 **YELLOW** | Partially implemented, or implemented but at least one acceptance criterion is not met. |
| 🔴 **RED** | Not implemented, or present only as unreachable/dead code. |
| 🔵 **BLUE** | Implemented end-to-end in code, but verification is pending (the relevant test is DB-backed and was skipped, or no test asserts the criterion). |
| ⚪ **GREY** | Cannot be verified without an external dependency (live Telegram bot, staging server, trained users). |

---

## 1. Executive Summary

The codebase is a substantial, well-engineered NestJS + React + PostgreSQL system. The core record-keeping workflows are largely implemented and defended in the API: customers, inquiries, sales, passengers, payments and refunds. Security fundamentals are good: bcrypt-12 hashing, account lockout, passport encryption at rest, a guard on every route and parameterised SQL. Status machines and payment calculations are covered by unit tests.

However, **the system is not ready for SRS acceptance.** Three whole capability areas the SRS marks *Must* are missing or not wired:

1. **Templates & settings (TPL-01..04, USR-05).** `TemplatesModule` exists but is **never imported into `AppModule`**, so `/api/v1/templates` is not served. No code path reads `message_templates` or `settings`, and no Templates or Settings screens exist. All customer messages are hard-coded strings.
2. **Broadcasts (TG-07)** and **file attachments (SAL-05, SEC-08)** are absent: no endpoints, no UI, no storage code (`multer` is a dependency but is never used).
3. **The ticket-issuance trigger (SAL-07 / TG-05)** does not exist. `issueTickets()` records no event, and the THANK_YOU message is sent on *payment confirmation* instead of *Ticket Issued*.

Several reports the SRS requires do not exist: sales by destination, upcoming departures and support performance. There is no backup automation, and there is no TLS in the deployment configuration. The branch also ships large **out-of-scope** features: a customer self-service portal with logins, e-mail notifications and a conversation inbox. These contradict SRS §2 ("Customers never log in") and §3.8 ("no email channel in scope"). They add attack surface and maintenance cost without satisfying any SRS ID.

### Scorecard

| | 🟢 GREEN | 🔵 BLUE | 🟡 YELLOW | 🔴 RED | ⚪ GREY | Total |
|---|---|---|---|---|---|---|
| Functional (CUS/INQ/SAL/TG/SUP/TPL/RPT/USR) | 3 | 17 | 28 | 13 | 1 | **62** |
| Non-functional (SEC/PER/AVL/BAK/USE/LOC/MNT/LOG) | 2 | 4 | 9 | 3 | 1 | **19** |

**Must-priority items RED:** SAL-05, TG-05, TG-07, TPL-01, TPL-02, TPL-03, TPL-04, RPT-05, RPT-07, RPT-09, USR-05, SEC-08, PER-02, BAK-01.

### Verification executed during this audit

| Check | Command | Result |
|---|---|---|
| API unit/integration tests + coverage | `npx jest --coverage` (apps/api) | **68 suites passed, 1,028 tests passed; 17 suites / 791 tests SKIPPED** (DB-backed e2e: no disposable `BENCH_DATABASE_URL`). 0 failures. |
| API coverage | same run | **Lines 63.67%**, Statements 62.47%, Functions 49.82%, Branches 42.12% |
| Web unit tests | `npx vitest run` (apps/web) | **20 files, 135 tests passed**, 0 failures |
| API type-check | `tsc --noEmit` | Pass (0 errors) |
| Web type-check | `tsc --noEmit` | Pass (0 errors) |
| API lint | `npm run lint` | 0 errors, 33 warnings |
| Web lint | — | **No lint script or ESLint config exists for apps/web** |
| DB e2e, performance benchmark, Web E2E walkthrough, live Telegram, Docker deployment | — | **NOT RUN / NOT VERIFIED** (need a disposable Postgres, a running stack and a test bot) |

### Acceptance verdict: **NOT READY**. About 4–5 weeks of focused work remain (S0 plus four one-week sprints, see §9).

---

## 2. Functional Requirements Compliance Matrix

> Paths are relative to the repository root. "API" = `apps/api/src`, "WEB" = `apps/web/src`.
> "Tests (run)" lists suites executed and passed this session. "Tests (skipped)" lists DB suites that exist but did not run.

### 3.1 Customer management (CUS)

| ID | SRS requirement (abridged) | Status | Backend evidence | Frontend evidence | DB evidence | Test evidence | Gaps vs. acceptance criteria | Next action |
|---|---|---|---|---|---|---|---|---|
| CUS-01 | Create/view/edit profile; name & phone required | 🔵 BLUE | `customers.controller.ts` `POST/GET/PATCH /customers`; `customers.service.ts` `create()`, `update()`; DTO `customers/dto/customer.dto.ts` | `features/customers/CustomerFormPage.tsx`, `CustomerListPage.tsx`, `CustomerDetailPage.tsx` | `customers` table, all SRS fields present (passport encrypted: `passport_no_enc`) | Run: `customer.dto.spec.ts`, `customers.service.spec.ts`, web `customerForm.test.ts`. Skipped: none specific | "Saved profile appears in list" is not verified against a real DB | Run DB e2e suite (P1) |
| CUS-02 | Prevent duplicate phone; warn + link; E.164 | 🔵 BLUE | `customers.service.ts` `duplicatePhone()` → 409 `DUPLICATE_PHONE` with existing id; `normalizePhone` | `customers/DuplicatePhoneAlert.tsx` links to the existing profile | `customers.phone` `@unique` | Run: `customers.service.spec.ts`, `customer.dto.spec.ts` | Unique-constraint race is not verified on a real DB | Run DB e2e |
| CUS-03 | Search name/phone/email/passport/Telegram username; filters; <1 s @ 50k | 🟡 YELLOW | `customers.service.ts` `findAll()` uses trigram ILIKE on name/phone/email/username; passport is **exact match only** via keyed HMAC (`passportHash`); filters `createdFrom/To`, `hasTelegram`, `hasUpcomingTravel` | `CustomerListPage.tsx`, `listParams.ts` | GIN trigram indexes `idx_customers_*_trgm` | Run: `customers.search.spec.ts`, web `listParams.test.ts`. **Skipped:** `customers.search.perf.spec.ts` (50k rows, <1000 ms) | Partial match on passport is impossible by design (encryption trade-off; needs agency sign-off). Performance **NOT VERIFIED** | Run the perf spec on a bench DB; record the deviation for passport partial match |
| CUS-04 | Profile tabs: inquiries, sales/travel, cases, Telegram, timeline; newest first | 🔵 BLUE | `GET /customers/:id`, `/:id/timeline` (alias of `/history`), `/:id/telegram-messages`, `/:id/travel-history` | `CustomerDetailPage.tsx` tabs: Overview, Inquiries, Bookings & sales, Payments, Flight history, Support, Telegram messages, Audit timeline | — | Run: `customers.history.spec.ts`, web `timeline.test.ts` | Per-tab "newest first" ordering is not asserted against a DB | Run DB e2e |
| CUS-05 | Link Telegram chat (TG-02); show link status | 🟡 YELLOW | `POST /customers/:id/telegram-link-code` (stores a **raw** code) **and** `POST /telegram-chats/link` (stores a SHA-256 hash): two inconsistent implementations | `profile/TelegramTab.tsx` shows "Linked"/"Not linked" + username. **No button to generate a link or QR code**: the web app never calls either link endpoint | `telegram_chats.link_code`, `link_code_expires_at` | Run: `customers.telegram-link.spec.ts`, `telegram-chat-rules.spec.ts` | Staff cannot create a link from the UI, which blocks the whole TG-02 flow. Label reads "Linked", not "Telegram linked" (cosmetic) | Add a link/QR/copy/revoke panel (SRS §5.1 "Telegram link codes"); remove the duplicate endpoint |
| CUS-06 | Soft delete; hard delete admin-only if no sales; hidden from pickers | 🔵 BLUE | `PATCH /customers/:id/status` → `setStatus()`; `DELETE /customers/:id` → `remove()` restricted to `UserRole.ADMIN` | `profile/CustomerActions.tsx`; `CustomerPicker.tsx` queries `isActive:'true'` | `customers.is_active` | Run: `customers.lifecycle.spec.ts`, web `CustomerPicker.test.ts` | — | Run DB e2e |
| CUS-07 *(Could)* | Merge duplicates; all records move | 🟡 YELLOW | `POST /customers/merge` → `merge()` moves inquiries, sales, cases, notifications, chats | **No UI** | — | **No test** | Does **not** move `incoming_messages`, `conversations` or `passengers.customer_id`. No service-level audit entry with before/after. Any role with CUSTOMERS:UPDATE (incl. Sales/Support agents) can merge | Restrict to Admin/Manager, move all relations, audit, add test + UI (P3) |

### 3.2 Ticket price and availability inquiries (INQ)

| ID | Requirement | Status | Backend | Frontend | DB | Tests | Gaps | Next action |
|---|---|---|---|---|---|---|---|---|
| INQ-01 | Register inquiry (trip type, cities, dates, pax, airline, class, channel, notes) | 🔵 BLUE | `inquiries.service.ts` trip validation (RETURN needs return date ≥ travel date; adults ≥ 1; infants ≤ adults) | `InquiryFormPage.tsx`, `inquiryForm.ts` | `inquiries` table complete; `reference` via DB `next_reference()` | Run: `inquiries.service.spec.ts`, web `inquiryForm.test.ts`. Skipped: `inquiries.e2e.spec.ts` | — | Run DB e2e |
| INQ-02 | Searchable airport list; "ADD"/"Addis" finds Bole | 🔵 BLUE | `GET /airports/search`, `airports.service.ts`; seed includes ADD | `components/app/AsyncCombobox.tsx`; `features/destinations/*` | `airports` + trigram indexes; `prisma/seed.ts` | Run: `airport-rules.spec.ts`. Skipped: `airports.e2e.spec.ts` | Search over a real DB not verified | Run DB e2e |
| INQ-03 | Assign/reassign; self-assign; "My inquiries"; reassignment logged | 🔵 BLUE | `PATCH /inquiries/:id/assign`; audit via `auditStatus`/`audit` | `InquiryListPage.tsx` filter "Assigned to me" | `idx_inquiries_assigned_status` | Run: `inquiries.service.spec.ts` | API path is `PATCH …/assign`; SRS §5.2 specifies `POST` (minor contract deviation) | Run DB e2e; document the deviation |
| INQ-04 | Record options; total calculated, overridable with reason | 🟡 YELLOW | `POST /inquiries/:id/options` → `addOption()` computes fares × pax; `overrideTotalPrice` | `InquiryDetailPage.tsx` options editor | `inquiry_options` complete | Run: `inquiries.service.spec.ts` | **No PATCH/DELETE option endpoints** (SRS §5.2), so a wrong option cannot be edited or removed. "Options edited → In Progress" trigger (table 3.2a) cannot happen | Add option edit/delete + UI (P1) |
| INQ-05 | Preview & send options via Telegram using the "Price response" template; blocked without chat | 🟡 YELLOW | `GET …/preview-options`, `POST …/send-options` in `inquiries.service.ts` (preview text === queued body; `NO_TELEGRAM_CHAT` 400) | `InquiryDetailPage.tsx` send dialog with disabled button and amber alert | `notifications` row type `PRICE_RESPONSE` | Run: `inquiries.service.spec.ts` | Text is **hard-coded**, not the PRICE_RESPONSE template. Sends **all** options, not "selected" ones. Eligibility check (`telegramChats.find(c => c.chatId)`) ignores verified/blocked status | Render from the DB template; honour `selected`; reuse `CustomerMessagesService` chat check (P1) |
| INQ-06 | Status transitions per table 3.2a; user & time recorded; API rejects invalid | 🟢 GREEN | `inquiries/inquiry-status-machine.ts` `ALLOWED_TRANSITIONS` matches table 3.2a exactly; reopen manager/admin-only; `PATCH /inquiries/:id/status` calls `validateInquiryTransition` | `lib/workflow.ts` | Audit log rows | Run & passed: `inquiry-status-machine.spec.ts`, `inquiries.service.spec.ts`, web `workflow.test.ts` | HTTP-level e2e skipped (rule verified at service/unit level) | — |
| INQ-07 | Convert to sale from chosen option; inquiry → Converted; linked | 🔵 BLUE | `POST /inquiries/:id/convert` → `SalesService.convertInquiry` (single transaction) | `InquiryDetailPage.tsx` convert dialog | `sales.inquiry_id @unique` | Run: `sales.service.spec.ts`. Skipped: `workflow.e2e.spec.ts`, `sales.e2e.spec.ts` | Not verified on a real DB | Run DB e2e |
| INQ-08 *(Should)* | Flag no-response > threshold (default 2 h, a **setting**) on dashboard, in red | 🟡 YELLOW | `inquiries.service.ts` `OVERDUE_AFTER_MS = 2h` (**hard-coded**); scheduler uses `INQUIRY_OVERDUE_HOURS = 24` (`scheduler.constants.ts`), which is **inconsistent** | Red "Overdue" badge + filter on `InquiryListPage.tsx`; **not on the dashboard** | Seeded `settings.inquiry_overdue_threshold_hours` is **never read** | Run: `overdue-inquiries.spec.ts` | Threshold is not a setting; not on the dashboard; 2 h vs 24 h mismatch | Read the threshold from settings; add a dashboard card (P2) |
| INQ-09 *(Should)* | One click copies rendered text | 🟡 YELLOW | Preview text returned | Text shown in a `<pre>`; "I sent them another way" button. **No clipboard/copy button** (no `clipboard` usage anywhere in WEB) | — | — | One-click copy is missing | Add a Copy button (P3) |

### 3.3 Ticket sales and payment recording (SAL)

| ID | Requirement | Status | Backend | Frontend | DB | Tests | Gaps | Next action |
|---|---|---|---|---|---|---|---|---|
| SAL-01 | Create sale from inquiry or directly; ≥1 segment, ≥1 passenger | 🔵 BLUE | `sales.service.ts` `create()`; `sale.dto.ts` `@ArrayMinSize(1)` on segments; passengers default to the customer | `SaleFormPage.tsx`, `saleForm.ts` | `sales`, `sale_segments`; CHECK on `amount_due` | Run: `sales.service.spec.ts`, web `saleForm.test.ts`. Skipped: `sales.e2e.spec.ts` | No dedicated segment CRUD endpoints (SRS §5.2); segments are replaced wholesale via PATCH | Run DB e2e; document the deviation |
| SAL-02 | Passengers; 13-digit tickets; issuing needs a ticket for every passenger | 🔵 BLUE | `passengers.service.ts`; `issueTickets()` enforces `TICKET_NUMBER_REQUIRED`, duplicates | `SaleDetailPage.tsx` | `passengers.ticket_number VarChar(13)`; passport encrypted | Run: `passenger-rules.spec.ts`, `passengers.service.spec.ts`. Skipped: `passengers.e2e.spec.ts` | No DELETE passenger endpoint | Run DB e2e |
| SAL-03 | Record payments incl. receipt attachment; derived Unpaid/Partially/Paid/Overpaid | 🟡 YELLOW | `POST /sales/:saleId/payments`; `sale-status-machine.ts` `DerivedPaymentStatus`; auto Reserved→Payment Pending→Paid in `payments.service.ts` L196-198 | `SaleDetailPage.tsx` record-payment dialog; `PAYMENT_STATE_LABEL` | `payments` append-only (trigger `payments_guard`) | Run: `payment-rules.spec.ts`, `payments.service.spec.ts`, `sale-status-machine.spec.ts`. Skipped: `payments.e2e.spec.ts` | **Receipt attachment impossible** (no file support). An extra PENDING→CONFIRMED step exists that the SRS does not ask for (acceptable but must be documented) | Implement attachments (see SAL-05) |
| SAL-04 | Refunds as negative entries with reason; shown on sale & refund report | 🔵 BLUE | `POST /payments/:id/refund` creates a negative `is_refund` row with `refund_of_id`; reason required | `SaleDetailPage.tsx` refund dialog (`useRefund`) | `payments.is_refund`, `refund_of_id` | Run: `payments.service.spec.ts`, web `saleForm.test.ts` ("refund cannot exceed … needs a reason") | No dedicated "refund report" (see RPT-08) | Run DB e2e |
| SAL-05 | Upload PDF/JPG/PNG ≤10 MB; download only for authorised users | 🔴 RED | **No upload or download endpoint** (no `FileInterceptor`, no `GET /files/:id`); `multer` is unused | **No UI** | `attachments` table exists, unused | None | Entire feature missing | Implement attachments module (P0) |
| SAL-06 | Ticket status transitions per table 3.3a; API rejects invalid | 🟢 GREEN | `sales/sale-status-machine.ts` `validateTicketTransition` (refund-entry and payment-exists rules); `PATCH /sales/:id/status` | `lib/workflow.ts` | — | Run & passed: `sale-status-machine.spec.ts`, `sales.service.spec.ts` | HTTP-level e2e skipped | — |
| SAL-07 | Ticket Issued needs tickets, PNR, issue date; **then** triggers thank-you (TG-05) & schedules reminder (TG-06) | 🟡 YELLOW | `POST /sales/:id/issue-tickets` → `issueTickets()` validates PNR, every ticket, issue date ✔. **Records no domain event and queues nothing** ✘ | Issue dialog in `SaleDetailPage.tsx` | — | Run: `sales.service.spec.ts` | "Thank-you queued within 1 minute" **not met**. "Reminder job exists with correct send time" **not met** (reminders are only created by a 5-minute poll once inside the window) | Emit `sale.ticket_issued` → THANK_YOU message; persist a scheduled reminder row (P0) |
| SAL-08 | Departure change reschedules reminder; cancel/refund cancels it; reminder list reflects | 🟡 YELLOW | Reschedule is implicit: the reminder key contains `departAt` (`departureReminderKey`). The cancel query in `sales.service.ts` L710-713 filters `relatedType: 'sale'`, but reminders are written with `relatedType: 'sales'` (`customer-messages.rules.ts`), **so it never matches (defect)**. The delivery worker re-checks sale status before sending | **No reminder list UI** for departure reminders | — | Run: `departure-reminder-rules.spec.ts` | Cancel query is dead code; no reminder schedule visible | Fix the `relatedType` mismatch; expose the reminder schedule on the sale (P1) |
| SAL-09 *(Should)* | Auto Travel Completed 1 day after last arrival (nightly job, logged) | 🔴 RED | **No job.** `TRAVEL_COMPLETED` appears only in the status machine; no scheduler references it | — | — | None | Missing | Add a nightly job + audit (P2) |
| SAL-10 *(Should)* | Multi-currency; reports never add different currencies | 🟡 YELLOW | Sales/payment/revenue reports group by currency (`reports.service.ts` L362-379, L472-483, L593-600) ✔. **Defect:** customer report (L176-184) and agent report (L742-751) `groupBy([id, currency])` but store results in a `Map` keyed by id only, so a customer or agent with ETB **and** USD sales has one currency's totals **silently overwritten** | Currency display in `lib/format.ts` | `currency VarChar(3)` everywhere | Run: `financial-summary.spec.ts`, `financial-calculation.service.spec.ts`, `reports.spec.ts` | Data-loss bug in two reports; no configurable currency list (setting) | Key maps by `(id,currency)` and return per-currency arrays (P1) |

### 3.4 Telegram integration and notifications (TG)

| ID | Requirement | Status | Backend | Frontend | DB | Tests | Gaps | Next action |
|---|---|---|---|---|---|---|---|---|
| TG-01 | Bot API via webhook (polling in dev); /start reply < 5 s | ⚪ GREY | `integrations/telegram/telegram-connection.service.ts` (webhook `setWebhook` with secret / polling modes); `telegram-webhook.controller.ts` checks `X-Telegram-Bot-Api-Secret-Token` in constant time, answers 200 and processes via `setImmediate` | — | `inbound_webhook_events` | Run: `telegram-api.spec.ts`, `telegram-update.handler.spec.ts` | Live latency requires the agency bot. Path `/integrations/telegram/webhook` differs from SRS `/telegram/webhook/:secret` (header secret is equivalent) | UAT on staging with the test bot |
| TG-02 | One-time staff-issued deep link (7 days) + QR; bare/expired/used /start → "contact agency"; never link by phone or by hand | 🟡 YELLOW | Code-based link, 7-day expiry, single use, bot confirms (`telegram-update.handler.ts` `onStart`, `REPLIES.customerLinked/expiredLink/invalidLink`) ✔. No manual or phone linking ✔. **Bare `/start` issues a customer-portal self-registration link** (`TelegramRegistrationService`), which contradicts the acceptance criterion | **No QR code** (no QR library or image); **no generate/copy/revoke UI** | `telegram_chats`, `telegram_registration_tokens` | Run: `telegram-update.handler.spec.ts`, `telegram-chat-rules.spec.ts`, `customers.telegram-link.spec.ts`. Skipped: `telegram-chats.e2e.spec.ts` | Bare /start behaviour; QR; staff UI | Make bare /start reply "contact the agency"; add the QR/link panel (P1) |
| TG-03 *(Should)* | Store incoming messages; unread badge; reply from history; ≤10 s | 🔵 BLUE | `telegram-update.handler.ts` stores `incoming_messages` + a `Conversation`; `conversations.service.ts` `sendAgentReply()` | `ConversationsInboxPage.tsx` (unread badge, reply, SSE stream); customer `TelegramTab.tsx` is read-only | `incoming_messages`, `conversations`, `messages` | Run: `conversations.service.spec.ts` | 10-second latency NOT VERIFIED; agent replies call `telegram.api.sendMessage` directly, **bypassing the outbound queue, retry policy and `notifications` history** (affects TG-08/TG-10) | Route replies through `CustomerMessagesService` |
| TG-04 | Options message shows route, dates, each option's airline, flights, price, conditions, **expiry** | 🟡 YELLOW | `inquiries.service.ts` `previewOptions()` | Preview dialog | — | Run: `inquiries.service.spec.ts` | **Option expiry not included**; stops/class omitted; not template-based | Use the PRICE_RESPONSE template with `{options}` including expiry |
| TG-05 | Automatic thank-you on Ticket Issued; once per sale; switchable in settings | 🔴 RED | `customer-messages.rules.ts` sends `NotificationType.THANK_YOU` on `PAYMENT_CONFIRMED` (a *payment receipt*), not on issuance. `issueTickets()` emits nothing. No settings switch | — | — | `customer-messages.rules.spec.ts` asserts the payment-receipt behaviour, not TG-05 | Missing | Implement with SAL-07 (P0) |
| TG-06 | Pre-departure reminder: default 24 h, multiple intervals, enable/disable, template-based; within 5 min; never for cancelled/refunded/past | 🟡 YELLOW | `scheduler/departure-reminders.service.ts` (every 5 min, `scheduler.runner.ts` L86); intervals from **env var** `DEPARTURE_REMINDER_HOURS` (default 24, "off" disables); only `TICKET_ISSUED`, only future departures ✔ | No settings UI | Seeded `settings.reminder_intervals_hours` is **never read** | Run: `departure-reminder-rules.spec.ts` | Not template-based (hard-coded text); configuration is an env var, not a setting; live timing NOT VERIFIED | Move to settings + template (P1) |
| TG-07 | Admin broadcasts (one, selected, date range, filtered list); preview count & unlinked; confirm step | 🔴 RED | **Not implemented.** Only a permission key `BROADCASTS` and an unused DTO in `modules/telegram/dto/telegram.dto.ts` | **No UI** | `notifications.broadcast_id` unused | None | Missing | Implement broadcasts module + composer (P0) |
| TG-08 | Store every outgoing message (recipient, template, text, status, msg id, error, attempts, time); history filterable | 🟡 YELLOW | `notifications` rows written by `CustomerMessagesService.enqueue()`; delivery updates status/attempts/error/`telegram_message_id`. Read access only via `GET /integrations/deliveries/failed` (failed only) | **No notification-history screen** ("Messages" screen in SRS §5.1 absent) | `notifications` has all fields; `template_id` is never set | Run: `notifications.engine.spec.ts`, `delivery-policy.spec.ts`. Skipped: `notifications.e2e.spec.ts` | No history API filterable by status/type/date; inbox replies not stored here; **sent rows are purged after 90 days** (`periodic-cleanup.service.ts` L91-98) | Add `GET /notifications` (customer outbound) + Messages page (P1) |
| TG-09 | Auto-retry 3× with backoff; manual retry; blocked → "Bot blocked", no retry | 🟡 YELLOW | `delivery-policy.ts` exponential backoff + jitter; `MAX_ATTEMPTS_CUSTOMER = 8` (**SRS says 3**); 403 → chat `status:'blocked'`, no retry (`customer-delivery.service.ts` L258-259); manual `POST /integrations/deliveries/customer/:id/retry` | **No retry UI**; no "Bot blocked" label in UI | — | Run: `delivery-policy.spec.ts`, `telegram-api.spec.ts` | Attempt count deviates; no UI | Set attempts=3 (or get sign-off); add UI |
| TG-10 | Rate-limited queue; 500-recipient broadcast without unhandled 429 | 🟡 YELLOW | `Throttle(1000, 40)` per-chat/global; BullMQ limiter 25/s; 429 honours `retry_after` (`decideRetry`) | — | — | Run: `delivery-policy.spec.ts`, `queue-stats.spec.ts` | Acceptance test impossible (no broadcasts). Inbox replies bypass the queue | Load test after TG-07 |

### 3.5 Customer support (SUP)

| ID | Requirement | Status | Backend | Frontend | DB | Tests | Gaps | Next action |
|---|---|---|---|---|---|---|---|---|
| SUP-01 | Register case: customer, optional sale, category, priority Low/**Normal**/High/Urgent, subject, description, channel, **attachments**; ref SUP-2026-00042 | 🟡 YELLOW | `POST /support-cases`; reference via DB `next_reference('SUP')` | `SupportFormPage.tsx`, `caseForm.ts` | `CasePriority` = LOW/**MEDIUM**/HIGH/URGENT | Run: `support-cases.service.spec.ts`, web `caseForm.test.ts`. Skipped: `support-cases.e2e.spec.ts` | No attachments; "Normal" named MEDIUM. API path `/support-cases` vs SRS `/cases` | Attachments (with SAL-05); align the label |
| SUP-02 | 8 seeded categories; admin can edit; new ones appear immediately | 🟡 YELLOW | `GET /support-cases/categories`; 8 categories seeded exactly (`prisma/seed.ts` L52-63) | Category select in the form | `support_categories` | — | **No create/edit endpoint or UI** for administrators | Add category CRUD (P1) |
| SUP-03 | Assign/reassign; statuses New, Assigned, In Progress, Waiting, Resolved, Closed; resolution note; Closed by manager or auto 7 days after Resolved | 🟡 YELLOW | `PATCH …/assign`, `PATCH …/status`; `support-status-machine.ts`; `RESOLUTION_REQUIRED` ✔ | `SupportDetailPage.tsx` | `CaseStatus` = OPEN, IN_PROGRESS, WAITING_FOR_CUSTOMER, RESOLVED, CLOSED, **missing NEW and ASSIGNED** | Run: `support-status-machine.spec.ts`, `support-workflow.spec.ts` | Status set deviates; any SUPPORT:UPDATE role can close (not manager-only); **no auto-close job after 7 days** | Align statuses; restrict Close; add auto-close job (P1) |
| SUP-04 | Public responses (to Telegram) and internal notes (never to Telegram) | 🔵 BLUE | `POST …/notes` (`isInternal` default true); public responses emit `SUPPORT_CASE_RESPONSE_ADDED` → `SUPPORT_RESPONSE` customer message; internal notes filtered for portal/non-privileged roles | `SupportDetailPage.tsx` | `case_comments.is_internal` | Run: `support-workflow.spec.ts`, `customer-messages.rules.spec.ts` | Live Telegram delivery NOT VERIFIED; `sent_via_telegram` is never set to true | Set the flag on delivery |
| SUP-05 *(Should)* | Escalate manually or automatically past a per-priority limit; flagged; target notified | 🔴 RED | No escalate endpoint; `escalatedTo` is never written and is **stripped from API output** (`support-cases.service.ts` L186). `support-sla.service.ts` only raises an SLA-breach staff notification | No escalate action | `support_cases.escalated_to` unused | — | Missing | Implement `POST …/escalate` + auto-escalation (P2) |
| SUP-06 | Record first-response & resolution time; feed RPT-09 | 🟡 YELLOW | `firstResponseAt` set on first public response/status; `resolvedAt`; per-case minutes in `present()` | Shown on case detail | Columns present | Run: `support-cases.service.spec.ts` | Not aggregated into any report (RPT-09 missing) | Build RPT-09 |

### 3.6 Templates and notification settings (TPL)

| ID | Requirement | Status | Backend | Frontend | DB | Tests | Gaps | Next action |
|---|---|---|---|---|---|---|---|---|
| TPL-01 | Create/edit templates per type; ≥1 active per type | 🔴 RED | `modules/templates/*` implements CRUD and the "≥1 active" rule, **but `TemplatesModule` is not imported in `app.module.ts`, so the routes are not served** | **No Templates screen** | `message_templates`; 3 seeded | **No test** for templates | Dead code; sending never reads templates | Import module, wire rendering into every send path, build UI (P0) |
| TPL-02 | Placeholder list per type; unknown placeholders rejected | 🔴 RED | `ALLOWED_PLACEHOLDERS` + `validatePlaceholders()` in unreachable module; not per-type | — | — | None | As above | As above |
| TPL-03 | Preview with sample/real record; preview == sent text | 🔴 RED | `POST /templates/:id/preview` unreachable; actual messages do not use templates | — | — | None | As above | As above |
| TPL-04 | Enable/disable each automatic type; set reminder intervals; changes apply to later messages | 🔴 RED | Only `DEPARTURE_REMINDER_HOURS` env var (needs restart); no per-type switch | — | `settings` never read | None | Missing | Settings service + UI (P0) |
| TPL-05 *(Should)* | Bold/italic/line breaks via Telegram HTML | 🟡 YELLOW | Staff templates use HTML (`telegram-templates.ts`); customer messages are deliberately **plain text**: `customer-delivery.service.ts` L243 sends `format: 'text'`, so no `parse_mode` (this also removes HTML-injection risk); seed templates contain `<b>` that would display literally | — | `parse_mode` column | Run: `telegram-templates.spec.ts` | Customer-facing formatting not supported | Resolve with TPL-01 |

### 3.7 Dashboard and reports (RPT)

| ID | Requirement | Status | Backend | Frontend | Tests | Gaps | Next action |
|---|---|---|---|---|---|---|---|
| RPT-01 | Cards: customers, inquiries, pending inquiries, confirmed sales, tickets issued, upcoming departures (7 d), pending payments, open cases, Telegram sent/failed; date range; each opens filtered list | 🟡 YELLOW | `GET /analytics/dashboard` → `analytics.service.ts` (`general`, `financials`, `pendingSupport`, conversions) | `features/analytics/AnalyticsOverviewPage.tsx` with date-range select | Run: `analytics.spec.ts` | Missing cards: tickets issued, upcoming departures, Telegram sent/failed, overdue inquiries, today's departures. Only one card links to a list (`/sales`). SRS endpoint `GET /dashboard` vs `/analytics/dashboard` | Add missing cards + links (P1) |
| RPT-02 | Inquiry report: count by status, agent, channel; conversion rate | 🟡 YELLOW | `GET /reports/inquiries` (`byStatus`); `/reports/agents` (per-agent conversion) | `InquiryReportsPage.tsx` | Run: `reports.spec.ts` | No by-channel aggregate; agent breakdown lives in a separate report | Add channel/agent groupings |
| RPT-03 | Sales list with totals per currency | 🔵 BLUE | `GET /reports/sales` `totalAmountDue` keyed by currency | `SalesReportsPage.tsx` | Run: `reports.spec.ts`, `export.spec.ts` | "Totals match sum of sales" not verified on real data | Run against bench DB |
| RPT-04 | Sales by date and airline, grouped day/week/month | 🟡 YELLOW | `GET /reports/revenue` `interval: day\|month` | `RevenueReportsPage.tsx` | Run: `reports.spec.ts` | **No airline grouping; no week interval** | Add airline + week (P1) |
| RPT-05 | Sales by destination | 🔴 RED | None | None | None | Missing | Implement (P1) |
| RPT-06 | Customer purchase history: all sales & payments per customer | 🟡 YELLOW | `GET /reports/customers` (summary only) + profile tabs | `CustomerReportsPage.tsx`; customer profile | Run: `reports.spec.ts` | No per-customer sales+payments report with export; multi-currency overwrite bug (SAL-10) | Implement as a report |
| RPT-07 | Upcoming departures with reminder status per passenger | 🔴 RED | None | None | None | Missing | Implement (P1) |
| RPT-08 | Pending payments (due, paid, balance); cancelled & refunded tickets report | 🟡 YELLOW | `GET /analytics/financials` (unpaid/partially paid, balances); `GET /reports/payments` (refund rows); sales report filterable by status | `FinancialAnalyticsPage.tsx`, `PaymentReportsPage.tsx` | Run: `financial-summary.spec.ts` | No dedicated pending-payment list with export; no cancelled/refunded tickets report | Implement as reports |
| RPT-09 | Support performance: opened, resolved, avg first response & resolution, by agent & category | 🔴 RED | `GET /analytics/support-cases` returns only pending counts by status/priority | None | None | Missing | Implement (P1) |
| RPT-10 | Every report: date-range filter; xlsx + PDF; export == screen | 🟡 YELLOW | 6 reports × `/export?format=xlsx\|pdf\|csv` (`export.service.ts`, `exporters/excel-exporter.ts`, `pdf-exporter.ts`); formula-injection sanitiser; `BaseReportQueryDto.startDate/endDate` | `reports/ExportDropdown.tsx`, `downloadExport.ts` | Run & passed: `export.spec.ts`, `reports.security.spec.ts` | Missing reports cannot export; header lacks **agency name, logo and applied filters** (SRS §5.4); time shown in UTC, not EAT | Add header fields; cover new reports |

### 3.8 Users and access (USR)

| ID | Requirement | Status | Backend | Frontend | Tests | Gaps | Next action |
|---|---|---|---|---|---|---|---|
| USR-01 | Admin creates/edits/deactivates users, one role; deactivated cannot log in; records keep name | 🔵 BLUE | `users.controller.ts` (`USERS_AUDIT` perms); `auth.service.ts` L42 and `jwt.strategy.ts` L40 reject inactive users per request | `features/staff/*` | Run: `auth.service.spec.ts`, web `staffForm.test.ts` | No users.service spec; not verified on DB | Add tests |
| USR-02 | Email/password login; admin reset; temporary password changed at first login | 🟢 GREEN | `POST /auth/login`; `POST /users/:id/reset-password` sets `mustChangePassword`; `jwt-auth.guard.ts` L31 blocks all but allow-listed routes | `LoginPage.tsx`, `ChangePasswordPage.tsx` | Run & passed: `jwt-auth.guard.spec.ts`, `auth.service.spec.ts` | ⚠ Seeded admin is created with a **known password and `mustChangePassword: false`** (`prisma/seed.ts` L14-22); see risk R-02 | Fix the seed (P0) |
| USR-03 | Change own password; view profile | 🔵 BLUE | `POST /auth/change-password`, `GET /auth/me` | `ChangePasswordPage.tsx`, `ProfilePage.tsx`, `passwordSchema.ts` | Run: `auth.service.spec.ts`, web `passwordSchema.test.ts` | — | — |
| USR-04 | Permissions per table 3.8a enforced in API; forbidden → 403 | 🔵 BLUE | `common/constants/permissions.matrix.ts` matches table 3.8a; `PermissionsGuard`; ownership in services (`assertCanAccess`, support `OR assignedTo/null`) | `lib/permissions.ts`, `nav.ts` | Run & passed: `permissions.matrix.spec.ts`, `route-protection.spec.ts` (every route guarded or on a reviewed list), `reports.security.spec.ts`, `customers.permissions.spec.ts`, web `permissions.test.ts` | **No test drives `PermissionsGuard` to an HTTP 403**: the passing specs check that every route *declares* a permission and that the matrix matches table 3.8a; `reports.security.spec.ts` checks service-level `ForbiddenException` for cross-agent queries | Add a guard test per role/area returning 403 (P1) |
| USR-05 | Admin-only settings screen (agency name, logo, phone, currency, TZ, masked bot token, reminder defaults, thresholds) | 🔴 RED | **No settings controller/service**; `GET/PATCH /settings` absent; `settings` rows only seeded | **No Settings screen** | None | Missing | Implement (P0) |

---

## 3. Non-Functional Requirements Compliance Matrix

| ID | Requirement | Status | Evidence | Gaps / NOT VERIFIED | Next action |
|---|---|---|---|---|---|
| SEC-01 | bcrypt 12 / argon2; ≥8 chars letters+digits; 15-min lockout after 5 failures | 🟢 GREEN | `auth.service.ts` (bcrypt 12, `attempts >= 5` → `lockedUntil +15 min`, constant-time dummy compare); `users.service.ts` bcrypt 12; DTO `@MinLength(8)` + letters/digits regex (`change-password.dto.ts`, `users.dto.ts`); per-IP login rate limit | Run & passed: `auth.service.spec.ts`, `auth.session-security.spec.ts`, `rate-limit.spec.ts` | — |
| SEC-02 | 15-min access token; refresh in httpOnly/Secure/SameSite cookie; logout invalidates; 8 h idle | 🟡 YELLOW | `JWT_ACCESS_EXPIRY 15m`; cookie `httpOnly`, `sameSite:'strict'`, path-scoped, rotated 8 h; logout deletes the token; web keeps tokens in memory only | **Refresh token is also returned in the JSON body and accepted from the body** (`auth.controller.ts` L52-56, L74, L101), which defeats the httpOnly protection. `secure` only when `NODE_ENV=production` | Stop returning/accepting the refresh token in the body (P0) |
| SEC-03 | Role + ownership checks on every endpoint | 🔵 BLUE | `route-protection.spec.ts` fails if any route lacks a guard; services enforce ownership | HTTP-level ownership tests are in skipped DB suites | Run DB e2e |
| SEC-04 | HTTPS only, HSTS, Helmet, CORS limited to portal | 🟡 YELLOW | `main.ts` `helmet()` (HSTS by default), `enableCors({origin: FRONTEND_URL})`; `secure-config.ts` refuses `http://` FRONTEND_URL in production | `apps/web/nginx.conf` listens on **:80 only, no TLS, no Let's Encrypt**; `docker-compose.yml` publishes the API on **0.0.0.0:3000**, bypassing the proxy; staging web on :8080 HTTP. Deployed HTTPS **NOT VERIFIED** | Add TLS termination; bind the API to localhost (P0) |
| SEC-05 | Audit logins, failures, all CUD, status changes, payments, broadcasts, settings with before/after | 🟡 YELLOW | `AuditInterceptor` (global) logs every POST/PATCH/PUT/DELETE; services log specific before/after; `LOGIN`/`LOGIN_FAILED`; `audit-logs` UI | Interceptor rows have `before: null`; merge not audited with before/after; broadcasts/settings do not exist; append-only not enforced at DB level | Add before-state for generic writes; DB trigger for append-only |
| SEC-06 | Validate every body; parameterised queries; escape Telegram HTML | 🔵 BLUE | Global `ValidationPipe({whitelist, forbidNonWhitelisted})` (class-validator, an acceptable Zod/Joi equivalent); `$queryRawUnsafe` used **only in test files**; `escapeHtml`/`val()` in `telegram-templates.ts` | No fuzz/negative test suite | — |
| SEC-07 | Secrets only in env vars, never in repo; bot token masked in UI | 🟡 YELLOW | All secrets read from env; `.env`/`.env.staging` git-ignored; `test/jest-env.setup.ts` isolates tests from real credentials | **Violations in git:** `certs/localhost-key.pem` (private key) tracked; `docs/database-operations.md` L37 contains a plaintext database password; `prisma/seed.ts` hard-codes the admin password. No UI exists to mask the bot token | Remove and rotate; purge from history (P0) |
| SEC-08 | File type by content, ≤10 MB, outside web root, permission-checked serving | 🔴 RED | No file handling exists | — | Implement with SAL-05 (P0) |
| SEC-09 *(Should)* | Passport & phone visible only to roles needing them; exports logged; PDPP 1321/2024 | 🟡 YELLOW | Passport AES-256-GCM encrypted, masked by default, reveal restricted to SALES:UPDATE roles and audited (`customers.service.ts` L404); keyed-hash search | **Phone numbers are not role-restricted** (Finance sees them). **Report exports are not logged** (GET requests skipped by `AuditInterceptor`). No PDPP assessment | Log exports; mask phone for Finance |
| PER-01 | p95 < 1 s list/search @ 50k customers / 200k notifications; 1-year reports < 5 s | 🔵 BLUE — **NOT VERIFIED** | Trigram/compound indexes; `customers.search.perf.spec.ts` (50k, <1000 ms) exists | Perf spec **skipped**; no 200k-notification or report benchmark exists | Run benchmarks on a bench DB (P1) |
| PER-02 | 20 concurrent users; 5,000-recipient broadcast via queue | 🔴 RED — **NOT VERIFIED** | Queue + throttle exist | No load test; broadcasts not implemented | Load test after TG-07 |
| AVL-01 | 99% business-hours uptime; auto-restart; jobs survive restarts | 🟡 YELLOW | `restart: unless-stopped`; pg-boss DB-backed schedules; Redis AOF; `enableShutdownHooks`; BullMQ falls back to DB scheduler without Redis | No uptime monitoring/alerting. Staging compose omits Redis (fallback path untested). **NOT VERIFIED** in a running deployment | Add monitoring + restart test |
| BAK-01 | Automated daily DB backup, 30-day retention, attachment backup, restore tested & documented | 🔴 RED | Manual `pg_dump` instructions in `docs/deployment.md` L99-116 and `docs/database-operations.md` | **Not automated**; retention stated as **14 days** (SRS: 30); no attachment backup; no evidence of a tested restore | Cron/compose backup job + restore drill record (P0) |
| USE-01 *(Should)* | Inquiry with 2 options sent in < 3 min; consistent layout; keyboard-friendly | ⚪ GREY | shadcn/Radix components (keyboard accessible); consistent `PageHeader`/`DataTable` | Requires a timed UAT session with a trained agent | Include in the UAT script |
| USE-02 *(Should)* | Usable at 1280 px+ and 768 px+ | 🔵 BLUE | `screenshots/*-1366x768.png`, `*-1440x900.png` (`scripts/capture-viewports.cjs`) | **No tablet (768 px) evidence** | Capture and test at 768 px |
| LOC-01 *(Should)* | English UI; Amharic data accepted; UI strings in a translation file | 🟡 YELLOW | UTF-8 throughout (Postgres text, JSON) | **No translation file / i18n library**: all UI strings are hard-coded in TSX | Extract strings to a resource file (P3) |
| MNT-01 | TypeScript FE+BE; lint & format enforced; README setup; versioned migrations | 🟡 YELLOW | TypeScript both sides (tsc clean); 24 Prisma migrations; ESLint in API + CI | **No Prettier**; **no web ESLint**; README is **stale** (claims Ant Design, pg-boss-only, omits Redis, scripts `dev:api`/`dev:web` not verified) | Update README; add Prettier + web lint |
| MNT-02 *(Should)* | Tests for transitions, payment calc, reminders, permissions, template rendering; ≥60% backend line coverage | 🟢 GREEN | Measured this session: **63.67% lines** (DB suites skipped); specs for inquiry/sale/support state machines, payment rules, reminder rules, permission matrix, Telegram template rendering | Branch coverage 42%; DB-template rendering untested (module unmounted) | Keep ≥60% while adding features |
| LOG-01 | Structured logs with request IDs; errors & failed jobs visible to admin; `/api/v1/health` | 🟡 YELLOW | `correlation.ts` (`x-request-id`); `structuredLog()` JSON lines; `GET /api/v1/health` with DB ping; admin APIs `GET /integrations/status`, `/deliveries/failed`, `/queues` | Default Nest logger elsewhere is not JSON; **no admin UI** for failed jobs/messages | Add an admin "System health / failed jobs" page |

---

## 4. Completed Work Summary

The following is implemented and verified at least at unit level by suites that passed in this audit.

| Area | Evidence |
|---|---|
| Inquiry lifecycle state machine (INQ-06) | `inquiries/inquiry-status-machine.ts` + `inquiry-status-machine.spec.ts` (passed) |
| Ticket status machine & derived payment status (SAL-06, SAL-03 calc) | `sales/sale-status-machine.ts` + `sale-status-machine.spec.ts`, `payment-rules.spec.ts` (passed) |
| Authentication & lockout (SEC-01, USR-02) | `auth/auth.service.ts`, `common/guards/jwt-auth.guard.ts`; `auth.service.spec.ts`, `auth.session-security.spec.ts`, `jwt-auth.guard.spec.ts` (passed) |
| RBAC matrix and route-guard coverage (USR-04; HTTP 403 path not directly tested) | `permissions.matrix.ts`, `permissions.guard.ts`; `permissions.matrix.spec.ts`, `route-protection.spec.ts` (passed) |
| Passport encryption at rest | `common/crypto/passport-crypto.service.ts` + spec (passed); migrations `…customer_passport_encrypted`, `…passenger_drop_plaintext_passport` |
| DB-generated references (INQ/SAL/SUP/PAY-YYYY-nnnnn) | migration `20261119090000_database_foundation` `next_reference()`; `reference.service.spec.ts` (passed) |
| Outbound delivery engine with idempotency, backoff, blocked-chat handling | `notifications/delivery/*`; `delivery-policy.spec.ts`, `notifications.engine.spec.ts` (passed) |
| Report exports (xlsx/pdf/csv) with formula-injection protection | `reports/exporters/*`; `export.spec.ts`, `reports.security.spec.ts` (passed) |
| Consistent error envelope `{ error: { code, message, fields } }` (§5.2) | `common/filters/http-exception.filter.ts` + spec (passed) |
| Pagination default 25, max 100 (§3 intro) | `common/dto/pagination-query.dto.ts` |
| Health endpoint `/api/v1/health` | `modules/health/health.controller.ts` |
| CI pipeline (lint, tsc, unit, DB e2e on isolated Postgres, build, audit) | `.github/workflows/ci.yml` (**execution history NOT VERIFIED**; also the production job targets branch `main` but the default branch is `master`, so it never runs) |

## 5. Partially Completed Work Summary

| ID(s) | What exists | What is missing |
|---|---|---|
| CUS-03 | Search + all filters + indexes | Passport partial match; perf proof |
| CUS-05 / TG-02 | Code-based linking, 7-day expiry, bot confirmations | Staff UI to generate link/QR; bare /start behaviour |
| CUS-07 | Merge API | UI, audit, full relation move, role restriction |
| INQ-04 | Option create with calculated/overridden total | Edit/delete options |
| INQ-05 / TG-04 | Preview == sent text; blocked without chat | Template-based, selected options, expiry |
| INQ-08 / INQ-09 | Overdue flag on list; preview text | Configurable threshold, dashboard; copy button |
| SAL-03 | Payments, derived status | Receipt attachment |
| SAL-07 / SAL-08 | Issuance validation; implicit reschedule | Thank-you + reminder trigger; cancel-query bug; reminder list |
| SAL-10 | Per-currency totals in 3 reports | Overwrite bug in customer & agent reports |
| TG-06, TG-08, TG-09, TG-10 | Scheduler, notification store, retry engine, throttle | Settings/template config, history UI/API, 3-attempt policy, inbox-reply queueing |
| SUP-01/02/03/06 | Case CRUD, categories seeded, status machine, timestamps | Attachments, category admin, New/Assigned statuses, auto-close, reporting |
| TPL-05 | HTML for staff messages | Customer formatting |
| RPT-01/02/04/06/08/10 | Dashboard, 6 reports, exports | Missing cards/groupings/reports; export header |
| SEC-02/04/05/07/09, AVL-01, LOC-01, MNT-01, LOG-01 | See §3 | See §3 |

## 6. Remaining Work / Gap Analysis

### 6.1 Critical missing features (Must)
1. **Templates & Settings subsystem** (TPL-01..04, USR-05, and dependencies in INQ-05, INQ-08, TG-04..06). Mount `TemplatesModule`, add a `SettingsModule`, render every customer message from the DB template, and build the Templates + Settings screens.
2. **Broadcasts** (TG-07, PER-02, TG-10 acceptance).
3. **Attachments/files** (SAL-05, SAL-03 receipt, SUP-01, SEC-08): upload with magic-byte checks, storage outside the web root, `GET /files/:id` with permission checks, UI.
4. **Issuance trigger** (SAL-07, TG-05): `sale.ticket_issued` event → thank-you, with a settings switch.
5. **Reports**: RPT-05, RPT-07, RPT-09; complete RPT-01/02/04/06/08; export header (RPT-10).
6. **Notification history & manual retry UI** (TG-08/09, "Messages" screen in §5.1).

### 6.2 Incomplete business workflows
- §2.1 step 4 (send options) cannot use the template; step 7 (thank-you on issuance) is absent; step 8 (pre-departure reminder) works only via env config; step 9 (escalation) is absent.
- Telegram onboarding (TG-02) has no staff UI, so no customer can be linked through the product as shipped.
- Inquiry option editing is impossible once saved.

### 6.3 Security vulnerabilities (see §7)
R-01a–c secrets in git · R-02 seeded admin with known password and no forced change · R-03 refresh token exposed in JSON body · R-04 no TLS, API port published · R-05 out-of-scope customer portal attack surface.

### 6.4 Database & data-integrity issues
- **SAL-08 defect:** `relatedType: 'sale'` vs `'sales'` (`sales.service.ts` L710 vs `customer-messages.rules.ts`).
- **SAL-10 defect:** per-customer/per-agent currency totals overwritten (`reports.service.ts` L176-184, L742-751).
- `CaseStatus` lacks NEW/ASSIGNED; `CasePriority` uses MEDIUM for "Normal".
- §4 says every table has `created_by`. It is missing on `sale_segments`, `passengers`, `settings` and `airports`; `payments` uses `received_by` instead. Soft delete for **sales and cases** (§4 Rules) has no `is_active`/`deleted_at` column.
- **Retention violation (confirmed):** `scheduler/periodic-cleanup.service.ts` L91-98 **deletes customer notifications with status SENT/SKIPPED/CANCELLED older than 90 days** (`NOTIFICATION_LOG_RETENTION_DAYS = 90`). SRS §4 requires notifications to be kept ≥ 3 years with no automatic purge in v1. `audit_logs` is not purged, but it is also not protected against UPDATE/DELETE at DB level (append-only rule).
- Two link-code implementations store codes differently (raw vs SHA-256).

### 6.5 Missing frontend functionality
Templates, Settings, Messages/notification history + broadcast composer, Telegram link/QR panel, Payments list (pending payments), attachments, merge, support category admin, escalate action, reminder schedule on the sale, copy-options button, system-health/failed-jobs page.

### 6.6 Missing API functionality (vs §5.2)
`/settings`, `/broadcasts/preview`, `/broadcasts`, `/notifications/send`, customer outbound `GET /notifications` with filters, `PATCH|DELETE /inquiries/:id/options/:optionId`, `/sales/:id/segments` CRUD, `POST /sales/:id/attachments`, `GET /files/:id`, `POST /cases/:id/escalate`, support-category CRUD, `GET /reports/:reportKey` for the missing reports. Path deviations (`/support-cases`, `/analytics/dashboard`, `/integrations/telegram/webhook`, PATCH vs POST for assign/status) should be documented or aligned.

### 6.7 Integration issues
- Bare `/start` → portal registration (conflicts with TG-02); `/help` and `/stop` commands (§5.3) **not implemented**.
- Agent inbox replies bypass the outbound queue (no retry, no rate limiting, not in history).
- Stack deviation: BullMQ + Redis **in addition** to pg-boss (§7.1 recommends pg-boss only, "no Redis to run"). The README must document this; it currently says pg-boss only.

### 6.8 Testing gaps
- 17 DB suites (791 tests) did not run in this audit; their pass status is **NOT VERIFIED**.
- No tests for templates, users.service, merge, escalation, attachments, broadcasts (the last three do not exist).
- No performance, load or tablet-viewport tests; no UAT script (§8.3).

### 6.9 Deployment & operational gaps
No TLS/Let's Encrypt config; production compose exposes the API port; staging compose lacks Redis; backups manual with 14-day retention; no monitoring; no OpenAPI export delivered (Swagger UI only, at `/api/docs` rather than under `/api/v1`); handover docs missing (DB diagram, admin guide, role user guides, UAT script, backup/restore runbook with a recorded drill).

### 6.10 Scope additions not in the SRS (governance item)
Customer self-service **portal with logins** (`modules/customer-portal`, `web/src/portal`), **e-mail notifications** (`integrations/email`), **conversations inbox**, **payment-reminder** e-mails. These contradict SRS §2 and USR-02 ("no email channel in scope"). They need an agency change-request decision: either formally accept them (with security review and test coverage) or disable them for v1.

### 6.11 Prioritised task list

| Pri | Task | Covers |
|---|---|---|
| **P0** | Remove `certs/localhost-key.pem`, the DB password in `docs/database-operations.md` and the hard-coded seed password; rotate; purge from history | SEC-07 |
| **P0** | Seed admin `mustChangePassword: true` + password from env | USR-02, SEC-01 |
| **P0** | Stop returning/accepting the refresh token in the JSON body | SEC-02 |
| **P0** | TLS termination (Nginx + Let's Encrypt), HSTS, bind API to localhost | SEC-04 |
| **P0** | Mount `TemplatesModule`; Settings module; render all messages from templates; Templates + Settings UI | TPL-01..04, USR-05, INQ-05, TG-04/05/06 |
| **P0** | Attachments module with content-type sniffing and permission-checked download | SAL-05, SEC-08, SAL-03, SUP-01 |
| **P0** | Ticket-issued event → thank-you + scheduled reminder rows | SAL-07, TG-05 |
| **P0** | Broadcasts (preview, confirm, queue) | TG-07, PER-02 |
| **P0** | Automated daily backup (30 days) + attachment backup + documented restore drill | BAK-01 |
| **P0** | Stop the 90-day purge of customer notifications | §4 retention, TG-08 |
| **P1** | Reports RPT-05, RPT-07, RPT-09; complete RPT-01/02/04/06/08; export header | RPT-* |
| **P1** | Notification history API/UI with filters + manual retry; attempts = 3 | TG-08, TG-09 |
| **P1** | Telegram link/QR panel; bare /start → "contact agency"; `/help`, `/stop` | TG-02, CUS-05, §5.3 |
| **P1** | Inquiry option edit/delete | INQ-04 |
| **P1** | Fix `relatedType` mismatch; reminder list on sale | SAL-08 |
| **P1** | Fix multi-currency map overwrite | SAL-10, RPT-06 |
| **P1** | Support statuses New/Assigned, manager-only close, 7-day auto-close, category admin | SUP-02, SUP-03 |
| **P1** | Run all DB e2e suites + perf benchmarks on a disposable DB; record results | all BLUE items, PER-01 |
| **P1** | Change-request decision on portal/e-mail scope | Governance |
| **P2** | Escalation (manual + automatic) | SUP-05 |
| **P2** | Travel Completed nightly job | SAL-09 |
| **P2** | Overdue threshold from settings + dashboard card | INQ-08 |
| **P2** | Export logging; phone masking for Finance | SEC-09 |
| **P2** | README rewrite, Prettier, web ESLint | MNT-01 |
| **P2** | Monitoring/alerting; admin failed-jobs page | AVL-01, LOG-01 |
| **P3** | Copy-options button; merge UI + hardening; i18n resource file; tablet QA | INQ-09, CUS-07, LOC-01, USE-02 |

## 7. Security and Technical Risk Assessment

| ID | Risk | Likelihood | Impact | Rating | Evidence | Mitigation |
|---|---|---|---|---|---|---|
| R-01a | Database password committed in documentation | High | High | **Critical** | `docs/database-operations.md` L37 | Rotate the password, remove it, rewrite history (`git filter-repo`), add secret scanning to CI |
| R-01b | Default admin password hard-coded in seed (see R-02) | High | High | **Critical** | `prisma/seed.ts` L14 | Read from env |
| R-01c | Localhost development TLS private key committed | Medium | Low | **Low** (dev-only cert; must never be reused) | `certs/localhost-key.pem` | Remove from repo; regenerate locally |
| R-02 | Default admin account with a published password and no forced change | High (if seed runs in prod) | Critical | **Critical** | `prisma/seed.ts` L14-22 (`mustChangePassword: false`; password printed to console) | Env-supplied password, `mustChangePassword: true`, refuse the default in production |
| R-03 | Refresh token readable by JavaScript (JSON body), so XSS leads to an 8-hour session takeover | Medium | High | **High** | `auth.controller.ts` L52-56, L118-121; body fallback L74, L101 | Cookie-only refresh |
| R-04 | No TLS in delivered config; API published on all interfaces | High | High | **High** | `nginx.conf` (listen 80); `docker-compose.yml` `'3000:3000'` | TLS reverse proxy; `127.0.0.1:3000:3000` |
| R-05 | Unplanned customer-facing surface (portal login, registration via bare /start, SSE streams, e-mail) | Medium | High | **High** | `modules/customer-portal/*`, `conversations/portal-conversations.controller.ts`, `registration.controller.ts` (public) | Scope decision; dedicated security test; disable if not accepted |
| R-06 | Unwired templates/settings give a false sense of completeness (code exists, feature absent) | High | Medium | **High** | `app.module.ts` imports list lacks `TemplatesModule` | Mount + integration test that hits `/api/v1/templates` |
| R-07 | Data integrity: silent currency overwrite in reports; dead reminder-cancel query | High | Medium | **High** | `reports.service.ts` L176-184, L742-751; `sales.service.ts` L710 | Fix + regression tests |
| R-08 | No automated backup; 14-day documented retention | Medium | Critical | **High** | `docs/deployment.md` L99-116 | Scheduled `pg_dump` + off-site copy + restore drill |
| R-09 | Customer notification history automatically deleted after 90 days, violating SRS §4 (≥3 years, no purge) and destroying TG-08 evidence | High (runs on schedule) | Medium | **High** | `scheduler/periodic-cleanup.service.ts` L91-98; `scheduler.constants.ts` `NOTIFICATION_LOG_RETENTION_DAYS = 90` | Remove the notification purge (P0) |
| R-10 | Two Redis/pg-boss job systems increase operational complexity; staging lacks Redis | Medium | Medium | **Medium** | `docker-compose.staging.yml`; `bullmq-scheduler.service.ts` fallback | Choose one, document it, test the fallback |
| R-11 | Exports and PII access partly unlogged (PDPP exposure) | Medium | Medium | **Medium** | `audit.interceptor.ts` skips GET | Explicit export audit events |
| R-12 | Single-instance guard (`portIsFree`) relies on one process; horizontal scaling unsafe | Low | Medium | **Low** | `main.ts` L83-88 | Document the single-instance constraint |

## 8. Testing and Verification Report

### 8.1 Executed during this audit

| Suite | Scope | Result |
|---|---|---|
| API Jest (`apps/api`, `npx jest --coverage`) | 85 suites discovered | **68 passed / 0 failed / 17 skipped**; **1,028 tests passed / 791 skipped**; duration 825 s |
| API coverage | `src/**/*.ts` | Lines **63.67%** (4609/7238), Statements 62.47%, Functions 49.82%, Branches 42.12% |
| Web Vitest (`apps/web`, `npx vitest run`) | 20 files | **135 passed / 0 failed** |
| `tsc --noEmit` API / Web | — | Pass / Pass |
| ESLint API | — | 0 errors, 33 warnings |

### 8.2 Skipped (exist, NOT VERIFIED)
`workflow.e2e`, `airports.e2e`, `customer-portal.e2e`, `portal-records.e2e`, `customers.search.perf`, `events.e2e`, `inquiries.e2e`, `phase4.e2e`, `email-sandbox.e2e`, `customer-email.e2e`, `notifications.e2e`, `passengers.e2e`, `payments.e2e`, `sales.e2e`, `support-cases.e2e`, `telegram-chats.e2e`, `database-foundation`. They need `BENCH_DATABASE_URL` pointing to a disposable Postgres (name containing "bench"/"tmp"). `test/jest-env.setup.ts` correctly prevents them from reaching the development database.

### 8.3 Not executed
Web E2E walkthrough (`apps/web/e2e/walkthrough.mjs`, needs a running stack); live Telegram bot tests; Docker build/up; performance and load tests; tablet viewport tests; UAT script (does not exist).

### 8.4 Evidence explicitly rejected
`e2e-api.log`, `e2e-web.log`, `api-dev.log`, `web-dev.log` are server runtime logs with no test results. Prior phase reports in `docs/` and `cursor/docs/` are self-assessments.

### 8.5 Requirement-to-test coverage gaps
Templates (none), Settings (n/a), Broadcasts (n/a), Attachments (n/a), Escalation (n/a), Merge (none), Users service (none), RPT-05/07/09 (n/a), TG-05 (the existing test asserts the *wrong* trigger).

## 9. Prioritised Implementation Roadmap

| Sprint (1 wk) | Goal | Items | Exit criteria |
|---|---|---|---|
| **S0: Stabilise & secure** (2–3 days) | Remove blockers that make any deployment unsafe | R-01..R-04 fixes; seed fix; run all DB e2e + perf specs on a bench DB and record results; README rewrite | Secrets purged/rotated; HTTPS on staging; DB suites green |
| **S1: Templates, Settings, Issuance** | Make notifications SRS-driven | TPL-01..05, USR-05, SAL-07/TG-05, TG-06 config, INQ-05/TG-04 via template, INQ-08 setting | Admin edits a template and the next message uses it; ticket issuance queues thank-you < 1 min and a reminder row with the correct time |
| **S2: Files, Broadcasts, Messages** | Close remaining Must gaps | SAL-05/SEC-08/SUP-01 attachments; TG-07 broadcasts; TG-08/09 history + retry UI; inbox replies via queue; TG-02 link/QR UI + /start, /help, /stop | 500-recipient broadcast on the test bot with no unhandled 429; attachment ACL tests pass |
| **S3: Reports & Support** | RPT and SUP completeness | RPT-01, 02, 04, 05, 06, 07, 08, 09, 10 header; SUP-02/03 statuses, auto-close, categories; SAL-08/10 bug fixes; INQ-04 edit/delete | Every report exports xlsx/pdf with identical totals (automated test) |
| **S4: Ops, UAT, Handover** | Acceptance | BAK-01 automation + restore drill; monitoring; PER-01/02 benchmarks; UAT script (§8.3); OpenAPI file; DB diagram; admin & role guides; Should items (SAL-09, SUP-05, SEC-09) as time allows | Agency runs UAT on staging: zero open critical/high defects |

## 10. Final Acceptance Readiness Assessment

| Gate (SRS §8) | Status |
|---|---|
| Phase 2: DB, backend, auth (USR-01..05, SEC-01..07, audit, CI) | **Not met.** USR-05 missing; SEC-02/04/07 deficient |
| Phase 3: Customers & inquiries (CUS-01..07, INQ-01..09) | **Mostly met.** INQ-04/05/08/09, CUS-05/07 open |
| Phase 4: Sales & payments (SAL-01..10): "Reserved → Ticket Issued with payments **and files**" | **Not met.** Files missing; SAL-07 trigger missing |
| Phase 5: Telegram (TG-01..10, TPL-01..05): "test bot links a chat, sends options, thank-you and reminder" | **Not met.** No link UI, no templates, no thank-you, no broadcasts |
| Phase 6: Support, dashboard, reports: "all reports export to Excel and PDF" | **Not met.** 3 reports absent, SUP-05 absent |
| Phase 7: Integration testing & UAT | **Not started.** No UAT script; DB e2e not verified in this audit |
| Phase 8: Deploy, train, hand over (BAK-01, AVL-01, LOG-01) | **Not met** |

**Verdict: NOT READY FOR ACCEPTANCE.** Of 62 functional requirements, **3 are verified GREEN** and **17 are implemented but awaiting verification (BLUE)**. **28 are partial and 13 are not implemented**, among them 11 *Must* items. Critical security findings R-01a, R-01b, R-02, R-03 and R-04 must be resolved before any staging or production exposure. With focused effort, the roadmap in §9 reaches a UAT-ready state in about 4–5 weeks (S0 plus four one-week sprints). The fastest gains are mounting the existing templates module, adding a settings service and running the already-written DB e2e suites, which would move many items from BLUE to GREEN.

---
*Prepared by automated audit. Every status above is traceable to the file/line references given; where evidence was unavailable, the item is marked NOT VERIFIED.*

---

## Appendix A. Original SRS requirement text (verbatim)

Extracted with `pdftotext -raw` from the official SRS PDF. Column order in the PDF is ID · Requirement · Priority · Acceptance criteria; each row below reads in that order. Tables 3.2a, 3.3a and 3.8a are included. No wording has been changed.

```text
3.1 Customer management (CUS)
ID Requirement Priority Acceptance criteria
CUS-01 Create, view and edit customer
profiles: full name, phone
(required), email, gender, date of
birth, nationality, passport number
and expiry, address, notes
Must Saving without name or
phone shows field errors;
saved profile appears in the
list
CUS-02 Prevent duplicate customers by
phone number
Must Entering an existing phone
warns and links to the
existing profile; phone
stored in E.164 form
(+2519...)
CUS-03 Search by name, phone, email,
passport number or Telegram
username; filter by created date,
has Telegram, has upcoming travel
Must Partial matches work;
results return in under 1
second for 50,000
customers
CUS-04 Customer profile tabs: inquiries,
sales and travel history, support
cases, Telegram message history,
timeline of all activity
Must Each tab lists only that
customer's records, newest
first
CUS-05 Link a Telegram chat to a
customer (see TG-02) and show
link status
Must Profile shows "Telegram
linked" with username, or
"Not linked"
CUS-06 Deactivate (soft delete) a
customer; hard delete only by
administrator when no sales exist
Should Deactivated customers are
hidden from pickers but
keep history
CUS-07 Merge two duplicate customer
records
Could All inquiries, sales, cases
and messages move to the
kept record
3.2 Ticket price and availability inquiries (INQ)
ID Requirement Priority Acceptance criteria
INQ-01 Register an inquiry for a new or existing
customer: trip type (one-way, return,
multi-city), departure city, destination,
travel date, return date,
adults/children/infants, preferred airline,
travel class, channel received, notes
Must Return date is required
for return trips and must
be on or after travel
date; at least 1 adult
INQ-02 Airport and city fields use a searchable
list (IATA code + city name), seeded
with common airports
Must Typing "ADD" or "Addis"
finds Addis Ababa Bole
(ADD)
INQ-03 Assign or reassign an inquiry to a sales
agent; agents can self-assign
unassigned inquiries
Must Assigned agent sees it
in "My inquiries";
reassignment is logged
INQ-04 Record one or more options per inquiry:
airline, flight numbers, departure and
arrival date/time, stops, class, fare per
passenger type, total price, currency,
baggage allowance, fare conditions
(refund/change rules), option expiry time
Must Total is calculated from
fares and passenger
counts and can be
overridden with a
reason
INQ-05 Preview and send selected options to
the customer through Telegram using
the "Price response" template (TG-04)
Must Preview shows the final
text; send is blocked
with a clear message if
the customer has no
linked chat
INQ-06 Inquiry statuses and transitions follow
table 3.2a; status changes record user
and time
Must Invalid transitions are
rejected by the API, not
only hidden in the UI
INQ-07 Convert an inquiry into a sale from a
chosen option (pre-fills SAL-01)
Must Inquiry moves to
Converted to Sale and
links to the new sale
INQ-08 Flag inquiries with no response within a
set time (default 2 hours) on the
dashboard
Should Threshold is a setting;
overdue inquiries show
in red
INQ-09 Copy text of the options for staff to paste
into other channels when the customer
has no Telegram
Should One click copies the
rendered template text
Table 3.2a ­ Inquiry status transitions
From Allowed next statuses Trigger
New Assigned, Cancelled Assignment or cancellation
Assigned In Progress, Cancelled Agent starts work
In Progress Price/Availability Confirmed,
Cancelled
First option saved
Price/Availability
Confirmed
Response Sent, In Progress,
Cancelled
Telegram send succeeds, or
options edited
Response Sent Converted to Sale, In Progress,
Closed, Cancelled
Customer confirms, asks for
new options, or declines
Converted to Sale (final) Set automatically by INQ-07
Closed, Cancelled In Progress (manager only) Reopen
3.3 Ticket sales and payment recording (SAL)
ID Requirement Priority Acceptance criteria
SAL-01 Create a sale from an inquiry or
directly: customer, airline, flight
number(s), route, departure and arrival
date/time per segment, class, PNR,
ticket price, currency, service fee
Must A sale needs at least
one segment and one
passenger
SAL-02 Record passengers on a sale: name as
on passport, type (adult/child/infant),
passport number, ticket number per
passenger
Must Ticket numbers are 13
digits; issuing requires a
ticket number for every
passenger
SAL-03 Record payments: amount, currency,
method (cash, bank transfer, mobile
money, other), bank or channel,
reference number, payment date,
received by, receipt attachment
Must Payment status is
derived: Unpaid,
Partially Paid, Paid,
Overpaid, from total
paid vs. amount due
SAL-04 Record refunds as negative payment
entries with reason
Must Refunded amount
shows on the sale and
in the refund report
SAL-05 Upload attachments to a sale (e-ticket,
itinerary, receipts): PDF, JPG, PNG, up
to 10 MB each
Must Files download only for
logged-in users with
access to the sale
SAL-06 Ticket statuses and transitions follow
table 3.3a
Must Invalid transitions are
rejected by the API
SAL-07 Marking a sale Ticket Issued requires
ticket numbers, PNR and issuance
date, then triggers the thank-you
message (TG-05) and schedules the
reminder (TG-06)
Must Thank-you is queued
within 1 minute;
reminder job exists with
the correct send time
SAL-08 Changing departure date/time
reschedules the pending reminder;
cancelling or refunding cancels it
Must Reminder list reflects
the change immediately
SAL-09 Mark Travel Completed automatically 1
day after the last segment's arrival
Should Nightly job updates
statuses and logs the
change
SAL-10 Multiple currencies (default ETB; USD
and others as configured) with totals
reported per currency
Should Reports never add
amounts in different
currencies together
Table 3.3a ­ Ticket status transitions
From Allowed next statuses Rule
Reserved Payment Pending, Paid,
Cancelled
Set on creation
Payment Pending Paid, Cancelled Moves to Paid automatically
when payments reach the
amount due
Paid Ticket Issued, Cancelled,
Refunded
Ticket Issued Travel Completed, Cancelled,
Refunded
SAL-07 applies
Travel Completed Refunded Final otherwise
Cancelled Refunded Only if a payment exists
Refunded (final) Requires a refund entry (SAL-04)
3.4 Telegram integration and automated notifications (TG)
ID Requirement Priority Acceptance criteria
TG-01 Connect to the Telegram Bot API
with the agency's bot token, using a
webhook (polling allowed in
development)
Must Bot replies to /start within 5
seconds
TG-02 Link a chat to a customer only
through a staff-issued code: staff
generate a one-time deep link
(t.me/bot?start=CODE, valid 7 days)
and QR code from the customer's
profile and give it to the customer;
opening it and pressing Start saves
the chat ID to that profile
Must A valid code links the chat
and the bot confirms; an
expired or used code, or
/start without a code, gets a
reply asking the customer
to contact the agency for a
new link. Chats are never
linked by phone number or
by hand
TG-03 Incoming customer messages are
stored and shown in the customer's
message history; staff see a badge
for unread messages
Should Messages appear within 10
seconds; staff can reply
from the history screen
TG-04 Send price and availability options
(from INQ-05) using a template
Must Message shows route,
dates, each option with
airline, flights, price,
conditions and expiry
TG-05 Automatic thank-you message when
a sale becomes Ticket Issued
Must Sent once per sale; can be
switched off in settings
TG-06 Pre-departure reminder: default 24
hours before the first departure;
interval configurable (e.g. 72, 24, 3
hours, more than one allowed);
enable/disable; template-based
Must Reminder sends within 5
minutes of its scheduled
time; never sent for
cancelled or refunded
sales; not sent if departure
has passed
TG-07 Administrator broadcasts to one
customer, selected customers,
customers departing in a date range,
or a filtered list (destination, airline,
travel date, has upcoming travel)
Must Preview shows recipient
count and how many lack a
linked chat; sending needs
a confirmation step
TG-08 Every outgoing message is stored
with recipient, template, final text,
status (Queued, Sent, Failed),
Telegram message ID, error,
attempts and time
Must Notification history is
filterable by status, type
and date
TG-09 Retry failed messages automatically
(3 attempts with backoff) and
manually from the history
Must Customers who blocked the
bot are marked "Bot
blocked" and not retried
TG-10 Respect Telegram rate limits by
sending through a queue
Must A 500-recipient broadcast
completes without 429
errors being left unhandled
3.5 Customer support (SUP)
ID Requirement Priority Acceptance criteria
SUP-01 Register a case: customer, optional
linked sale, category, priority (Low,
Normal, High, Urgent), subject,
description, channel, attachments
Must Case gets a reference
such as
SUP-2026-00042
SUP-02 Categories: ticket booking assistance,
flight schedule inquiry, ticket change,
cancellation and refund, payment issue,
baggage, travel documentation, general;
administrator can edit the list
Must New categories appear
in the form immediately
SUP-03 Assign and reassign cases; statuses
New, Assigned, In Progress, Waiting for
Customer, Resolved, Closed
Must Resolved needs a
resolution note; Closed
is set by manager or
automatically 7 days
after Resolved
SUP-04 Add public responses (can be sent to
the customer by Telegram) and internal
notes (staff only)
Must Internal notes never
reach Telegram
SUP-05 Escalate a case to a supervisor or
administrator, manually or automatically
when unresolved past a time limit per
priority
Should Escalated cases are
flagged and the
escalation target is
notified in the portal
SUP-06 Record first response time and
resolution time for reporting
Must Times feed the support
performance report
(RPT-09)
3.6 Templates and notification settings (TPL)
ID Requirement Priority Acceptance criteria
TPL-01 Create and edit templates per notification
type: price response, thank-you,
pre-departure reminder, support response,
broadcast
Must At least one active
template per type is
required
TPL-02 Placeholders such as {customer_name},
{route}, {departure_date},
{departure_time}, {airline}, {flight_no},
{pnr}, {options}, {agency_phone}; editor
lists the available ones per type
Must Unknown
placeholders are
rejected on save
TPL-03 Preview a template with a sample or real
record before saving or sending
Must Preview matches the
sent text exactly
TPL-04 Enable or disable each automatic
notification type and set reminder intervals
Must Changes apply to
messages scheduled
after the change
TPL-05 Basic formatting (bold, italic, line breaks)
using Telegram HTML mode
Should Formatting renders
correctly in Telegram
3.7 Dashboard and reports (RPT)
ID Requirement Priority Acceptance criteria
RPT-01 Dashboard cards: total customers,
inquiries (period), pending inquiries,
confirmed sales, tickets issued,
upcoming departures (next 7 days),
pending payments, open support cases,
Telegram sent/failed
Must Cards filter by date
range and each opens
the matching filtered
list
RPT-02 Ticket inquiry report: count by status,
agent and channel; conversion rate
Must Matches the inquiry list
for the same filter
RPT-03 Ticket sales report: sales list with totals
per currency
Must Totals match sum of
sales in the period
RPT-04 Sales by date and airline Must Grouped by day, week
or month
RPT-05 Sales by destination Must
RPT-06 Customer purchase history Must Per customer, all sales
and payments
RPT-07 Upcoming departures report Must Shows reminder status
per passenger
RPT-08 Pending payment report; cancelled and
refunded tickets report
Must Shows amount due,
paid and balance
RPT-09 Support performance: cases opened,
resolved, average first response and
resolution time, by agent and category
Must
RPT-10 Every report filters by date range and
exports to Excel (.xlsx) and PDF
Must Export contains the
same rows and totals
as the screen
3.8 Users and access (USR)
ID Requirement Priority Acceptance criteria
USR-01 Administrator creates, edits, deactivates
users and assigns one role each
Must Deactivated users
cannot log in; their
records keep their
name
USR-02 Login with email and password;
forgot-password by administrator reset
(no email channel in scope)
Must Temporary password
must be changed at
first login
USR-03 Users can change their own password
and see their profile
Must
USR-04 Role permissions follow table 3.8a,
enforced in the API
Must A forbidden API call
returns 403 regardless
of the UI
USR-05 Settings screen: agency name, logo,
contact phone, default currency, time
zone, bot token (masked), reminder
defaults, overdue thresholds
Must Only administrators
can open it
Table 3.8a ­ Permission matrix (C = create, R = read, U = update, D = delete or deactivate)
Area Admin Manager Sales Agent Support Agent Finance
Customers CRUD CRU CRU CRU R
Inquiries and
options
CRUD CRU CRU
(own/unassigne
d)
R R
Sales and
passengers
CRUD CRU CRU (own) R R
Payments and
refunds
CRUD R C, R R CRU
Support cases CRUD CRU C, R CRU
(assigned/unassign
ed)
R
Send Telegram
to one
customer
Yes Yes Yes Yes No
Broadcasts Yes Yes No No No
Templates and
settings
CRUD R No No No
Reports and
dashboard
All All Own activity Support reports Financial
reports
Users and
audit log
CRUD R (audit) No No No
```

### A.2 Non-functional requirements (SRS §6, verbatim)

```text
ID Area Requirement Priority
SEC-01 Authentication Passwords hashed with bcrypt (cost 12)
or argon2; minimum 8 characters with
letters and numbers; lockout for 15
minutes after 5 failed logins
Must
SEC-02 Sessions Short-lived access token (15 min) plus
refresh token in an httpOnly, Secure,
SameSite cookie; logout invalidates the
refresh token; idle timeout 8 hours
Must
SEC-03 Authorization Role and ownership checks in the API for
every endpoint (USR-04); UI hiding is not
enough
Must
SEC-04 Transport and
headers
HTTPS only (TLS certificate, e.g. Let's
Encrypt); HSTS, secure headers
(Helmet), CORS limited to the portal's
domain
Must
SEC-05 Audit log Log logins, failed logins, every
create/update/delete, status changes,
payment entries, broadcasts and settings
changes with before/after values
Must
SEC-06 Input validation Validate every request body on the server
(e.g. Zod or Joi); parameterised queries
only; escape user text in Telegram HTML
Must
SEC-07 Secrets Bot token, database credentials and JWT
secrets in environment variables, never in
the repository; bot token masked in the UI
Must
SEC-08 Files Check file type by content, limit size to 10
MB, store outside the web root, serve only
through permission-checked endpoints
Must
SEC-09 Personal data Passport numbers and phone numbers
visible only to roles that need them; data
exports logged; follows Ethiopia's
Personal Data Protection Proclamation
No. 1321/2024 as advised by the agency
Should
PER-01 Performance List and search pages respond in under 1
second (95th percentile) with 50,000
customers and 200,000 notifications;
reports for 1 year in under 5 seconds
Must
PER-02 Capacity 20 concurrent staff users; broadcasts of
up to 5,000 recipients through the queue
Must
AVL-01 Availability 99% monthly uptime during business
hours; the process manager restarts the
app after a crash; scheduled jobs survive
restarts
Must
BAK-01 Backup Automated daily database backup kept 30
days, plus attachment backup; restore
tested once before go-live and
documented
Must
USE-01 Usability A trained agent can register an inquiry
with 2 options and send it in under 3
minutes; consistent layout;
keyboard-friendly forms
Should
USE-02 Responsiveness Fully usable on desktop (1280 px+) and
tablet (768 px+)
Should
LOC-01 Localisation UI in English; templates and customer
data accept Amharic (UTF-8); interface
Should
text kept in a translation file so Amharic UI
can be added later
MNT-01 Maintainability TypeScript on backend and frontend;
linting and formatting enforced; README
with setup steps; database migrations
versioned
Must
MNT-02 Testing Automated tests for status transitions,
payment status calculation, reminder
scheduling, permissions and template
rendering; at least 60% backend line
coverage
Should
LOG-01 Logging and
monitoring
Structured application logs with request
IDs; errors and failed jobs visible to the
administrator; health check endpoint
/api/v1/health
Must
```

---

## Appendix B — Remediation log (2026-12-08, same day, after the audit)

Implementation started after the audit, as requested. "Implemented" means the code exists; "Verified" names the
evidence. Nothing below was verified against a live database or a deployed host (the 17 DB-backed e2e suites still
skip without `BENCH_DATABASE_URL`). The new migrations have **not been applied to any database**: NOT VERIFIED.

**Verification after the changes:** API `tsc` clean; API Jest **72 suites / 1,058 tests passed, 0 failed**
(17 suites / 791 tests skipped: DB); API lint 0 errors / 33 warnings (unchanged). Web `tsc` clean; web Vitest
**20 files / 135 tests passed**; web ESLint (new config) 0 problems.

| Item | Requirement | Change | Verified by |
|---|---|---|---|
| Refresh token only in httpOnly cookie | SEC-02 | `auth.controller.ts`: not in body; cookie `secure` in production, path `/api/v1/auth`; `COOKIE_INSECURE` dev switch | unit suites; `workflow.e2e` adapted (DB, skipped) |
| No password in repo / docs | SEC-07 | seed uses `SEED_ADMIN_PASSWORD` or a one-time random one, `mustChangePassword: true`; DB password in `docs/database-operations.md` replaced by `<DB_PASSWORD>`; `certs/localhost-key.pem` untracked, `.gitignore` covers keys | inspection. **Git history still contains both secrets; rotation and history rewrite need the owner's decision.** |
| Notifications no longer purged | SRS §4 retention | 90-day purge removed from `periodic-cleanup.service.ts` | `periodic-cleanup.spec.ts` |
| Departure reminders cancelled on sale cancel | SAL-08 | `relatedType 'sale'` → `'sales'`; also cancels FAILED rows | inspection (DB suite skipped) |
| Per-currency report totals | SAL-10 | customer and agent reports keep each currency apart (`totalsByCurrency`), headline is one currency; exports get an "All Currencies" column | `currency-totals.spec.ts`, `reports.spec.ts` |
| 3 automatic attempts | TG-09 | `MAX_ATTEMPTS_CUSTOMER = 3` | `delivery-policy.spec.ts` |
| API not exposed directly; HTTPS | SEC-04 | API bound to `127.0.0.1:3000`; `docker-compose.prod.yml` + `nginx.tls.conf.template` (TLS 1.2/1.3, HSTS, HTTP→HTTPS, certbot renewal) | **NOT VERIFIED** (no host) |
| Daily backups, 30 days, restore script | BAK-01 | `backup` service (`deploy/backup/backup.sh`, `restore.sh`) in base and staging compose; staging gets Redis | **NOT VERIFIED** (not run) |
| Web lint in CI; CI deploys `master` | MNT-01 | `apps/web/.eslintrc.cjs`, `lint` script, CI step, `.editorconfig` | web ESLint run (0 problems) |
| Templates module live | TPL-01..05 | `TemplatesModule` imported; placeholders extended; Telegram-markup validation on save; one shared renderer for preview and sending; audit entries carry the user | `template-render.spec.ts` (also checks the seeded templates) |
| Messages rendered from templates | TPL-03/04/05 | `enqueue()` renders the active template (values escaped, `parse_mode` HTML) or falls back to the plain text; delivery uses the row's parse mode and resends once as plain text if Telegram rejects the markup | `customer-messages.render.spec.ts` |
| Thank-you on Ticket Issued | TG-05, SAL-07 | new event `sale.tickets_issued` (once per sale); payment confirmation now a separate `PAYMENT_RECEIPT` type (migrations `20261208090000`, `…090100` backfill) | `customer-messages.rules.spec.ts` |
| Settings screen | USR-05 | `GET/PATCH /settings` (admin only, before/after audit, bot token masked); toggles for thank-you / receipts / reminders; reminder intervals, overdue threshold, auto-close, travel-completed delay | `route-protection.spec.ts`; typecheck. No dedicated controller spec yet |
| Overdue threshold configurable (default 2 h) | INQ-08 | inquiry flags, list filter and overdue scheduler read Settings | existing inquiry/scheduler specs |
| Travel Completed job | SAL-09 | nightly `LifecycleService.completeTravel` (conditional update + audit) | `lifecycle.service.spec.ts` |
| Resolved cases auto-closed after 7 days | SUP-03 (part) | nightly `LifecycleService.closeResolvedCases` | `lifecycle.service.spec.ts` |
| `/help`, `/stop` | TG (bot) | `/stop` sets the chat `opted_out`; `/start` resumes | `telegram-update.handler.spec.ts` |
| Web: Templates and Settings pages | TPL, USR-05 | `/admin/templates` (admin edit, manager read, server-side preview), `/admin/settings` (admin only) | web `tsc`, `nav.test.ts` |

**Still open (not started in this pass):** attachments (SAL-05, SUP, SEC-08); broadcasts (TG-07); customer
notification history with manual retry UI (TG-08/09 UI); inbox replies through the queue; reports RPT-05/07/09 and the
remaining report gaps; support NEW/ASSIGNED statuses, manager-only close, escalation endpoint and auto-escalation
(SUP-04/05), category CRUD; inquiry option edit/delete; merge hardening; export audit logging; README refresh;
running the DB e2e suites on a bench database; applying and testing the migrations; deploying and smoke-testing
the production compose.
