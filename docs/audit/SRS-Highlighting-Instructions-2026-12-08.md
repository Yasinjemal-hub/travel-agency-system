# SRS Implementation Highlighting: Instructions for the Google Doc

**Document:** Software Requirements Specification – Travel Agency Customer Management System
**Prepared for:** management review (senior software engineering manager)
**Basis:** SRS-to-Codebase Compliance Audit of 2026-12-08 (`docs/audit/SRS-Compliance-Audit-2026-12-08.md`), updated with the
fixes made the same day (Appendix B of that audit). Status reflects the code on branch `feat/ui-shadcn`, uncommitted.
**Why a table:** no Google Docs connector was available, so the highlights could not be applied to the document directly.
Apply them by hand with the steps below. The SRS text, IDs, priorities and acceptance criteria are **not changed**;
only highlight colour and a short note are added.

---

## 1. How to apply

1. In Google Docs: **File → Make a copy**, name it `SRS – Implementation Status (2026-12-08)`. Work only in the copy.
2. For each row of the tables in §3 and §4, find the requirement (**Ctrl+F** the ID, e.g. `CUS-03`), select the
   requirement's row in the SRS table (or its description paragraph), and apply the colour:
   - Table row: right-click → **Table properties → Cell background colour**, then set the custom hex.
   - Paragraph: **Highlight colour** (marker icon) → **Custom** → hex.
3. For every row that is not GREEN, insert the **Note** text in the same row, after the acceptance criteria, as a new
   line starting with `Implementation note:` in *italic, 9 pt, dark grey*. If the table has no room, use
   **Insert → Comment** on the ID instead. Do not edit the original sentence.
4. Highlight each requirement **individually**. Never colour a section heading or a whole section.
5. Paste §5 (Implementation summary) as a new final section titled **"Appendix – Implementation Status (2026-12-08)"**.
6. Add the legend (§2) under that appendix title and at the top of the document, below the title block.

## 2. Legend

| Colour | Hex (cell background / highlight) | Meaning |
|---|---|---|
| GREEN | `#D9EAD3` | Fully implemented and verified against the acceptance criteria |
| YELLOW | `#FFF2CC` | Partially implemented; some acceptance criteria remain |
| RED | `#F4CCCC` | Not implemented |
| BLUE | `#CFE2F3` | Implemented; testing or verification pending |
| GREY | `#D9D9D9` | Blocked by an external dependency |

**What "verified" means here.** GREEN needs passing automated tests that exercise the acceptance criteria. The 17
database-backed end-to-end suites could not run (no test database), so most database-dependent behaviour is BLUE,
not GREEN. Nothing has been verified on a deployed server.

Paths: `API` = `apps/api/src`, `WEB` = `apps/web/src`. "Δ" marks a status changed since the original audit.

---

## 3. Functional requirements

### 3.1 Customer management (CUS)

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| CUS-01 | Must | BLUE | Create, view and edit work with required name and phone. Saving and listing are not yet verified on a real database. | API `modules/customers/customers.controller.ts`, `customers.service.ts`; WEB `features/customers/CustomerFormPage.tsx`; tests `customers.service.spec.ts`, `customerForm.test.ts` |
| CUS-02 | Must | BLUE | Duplicate phone is refused with a link to the existing profile; E.164 normalisation. Unique-constraint race not tested on a database. | `customers.service.ts` (`DUPLICATE_PHONE`); WEB `DuplicatePhoneAlert.tsx`; `customer.dto.spec.ts` |
| CUS-03 | Must | YELLOW | Search and filters work. Passport search is exact-match only (passports are encrypted), so it needs agency sign-off. The < 1 s at 50,000 customers target is not measured: the performance test exists but did not run. | `customers.service.ts` `findAll()`; `customers.search.spec.ts`; skipped `customers.search.perf.spec.ts` |
| CUS-04 | Must | BLUE | All profile tabs exist. Newest-first ordering is not checked against a database. | `GET /customers/:id/timeline`, `/travel-history`; WEB `CustomerDetailPage.tsx`; `customers.history.spec.ts` |
| CUS-05 | Must | YELLOW | Link status is shown. Staff cannot create a link or QR code from the UI, and two inconsistent link-code endpoints exist. | `POST /customers/:id/telegram-link-code`, `POST /telegram-chats/link`; WEB `profile/TelegramTab.tsx` |
| CUS-06 | Should | BLUE | Soft delete; hard delete is admin-only; inactive customers are hidden from pickers. Not run on a database. | `PATCH /customers/:id/status`, `DELETE /customers/:id`; `customers.lifecycle.spec.ts`, `CustomerPicker.test.ts` |
| CUS-07 | Could | YELLOW | Merge endpoint exists, but it does not move incoming messages, conversations or passengers. It writes no before/after audit entry, has no UI, no test, and is not restricted to managers. | `POST /customers/merge` (`customers.service.ts` `merge()`) |

### 3.2 Ticket price and availability inquiries (INQ)

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| INQ-01 | Must | BLUE | All fields and trip validations are implemented. The database e2e test did not run. | `inquiries.service.ts`; WEB `InquiryFormPage.tsx`; `inquiries.service.spec.ts`; skipped `inquiries.e2e.spec.ts` |
| INQ-02 | Must | BLUE | Searchable airport list; ADD (Bole) is seeded. Search over a real database not verified. | `GET /airports/search`; WEB `AsyncCombobox.tsx`; `airport-rules.spec.ts` |
| INQ-03 | Must | BLUE | Assign, reassign and "Assigned to me" work; changes are logged. Uses `PATCH …/assign` where the SRS says `POST`. | `PATCH /inquiries/:id/assign`; WEB `InquiryListPage.tsx` |
| INQ-04 | Must | YELLOW | Options are recorded and the total is calculated, with an override reason. An option cannot be edited or deleted (no endpoint). | `POST /inquiries/:id/options`; WEB `InquiryDetailPage.tsx` |
| INQ-05 | Must | YELLOW | Preview and send work, and sending is blocked without a chat. The text is hard-coded rather than the "Price response" template, all options are sent rather than the selected ones, and the chat check ignores blocked chats. | `GET …/preview-options`, `POST …/send-options` |
| INQ-06 | Must | GREEN | Transitions match table 3.2a; invalid ones are rejected. | `inquiries/inquiry-status-machine.ts`; `inquiry-status-machine.spec.ts`, WEB `workflow.test.ts` |
| INQ-07 | Must | BLUE | Conversion runs in one transaction and links the sale. Not run on a database. | `POST /inquiries/:id/convert`; `sales.service.spec.ts`; skipped `workflow.e2e.spec.ts` |
| INQ-08 | Should | YELLOW | Δ The threshold is now a setting (default 2 h) in the list flag, filter and scheduler. Still missing: a dashboard card. | `settings/settings.service.ts` (`inquiryOverdueHours`); `inquiries.service.ts`; `scheduler/overdue-inquiries.service.ts` |
| INQ-09 | Should | YELLOW | The rendered text is shown, but there is no one-click Copy button. | WEB `InquiryDetailPage.tsx` |

### 3.3 Ticket sales and payment recording (SAL)

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| SAL-01 | Must | BLUE | Sale from an inquiry or created directly; at least one segment and one passenger. Segments are replaced as a whole (no per-segment endpoints). | `sales.service.ts` `create()`; WEB `SaleFormPage.tsx`; `sales.service.spec.ts` |
| SAL-02 | Must | BLUE | Passengers and 13-digit ticket numbers; issuing needs a ticket for every passenger. There is no delete-passenger endpoint. | `passengers.service.ts`; `issueTickets()`; `passenger-rules.spec.ts` |
| SAL-03 | Must | YELLOW | Payments and the derived payment status work. A receipt attachment cannot be uploaded (see SAL-05). | `POST /sales/:saleId/payments`; `payments.service.ts`; `payment-rules.spec.ts` |
| SAL-04 | Must | BLUE | Refunds are negative entries with a reason and are shown on the sale. No dedicated refund report (see RPT-08). | `POST /payments/:id/refund`; WEB `SaleDetailPage.tsx` |
| SAL-05 | Must | RED | Not implemented: no upload or download endpoint and no UI. The `attachments` table exists but is unused. | — |
| SAL-06 | Must | GREEN | Transitions match table 3.3a; invalid ones are rejected. | `sales/sale-status-machine.ts`; `sale-status-machine.spec.ts` |
| SAL-07 | Must | YELLOW | Δ Issuing now requires tickets, PNR and issue date, and queues the thank-you (TG-05). The reminder is still created by a 5-minute scheduler once inside the window, not saved with its send time at issuance. | `sales.service.ts` `issueTickets()` → event `sale.tickets_issued`; `customer-messages.rules.spec.ts` |
| SAL-08 | Must | YELLOW | Δ Fixed: cancelling or refunding now cancels pending reminders (a `relatedType` mismatch had blocked it). A departure change creates a new reminder automatically. Still missing: a visible reminder list on the sale. | `sales.service.ts` (cancel query); `departure-reminders.service.ts` |
| SAL-09 | Should | BLUE | Δ A nightly job marks Travel Completed N days (setting, default 1) after the last arrival and writes an audit entry. Tested with mocks only. | `scheduler/lifecycle.service.ts`; `lifecycle.service.spec.ts` |
| SAL-10 | Should | BLUE | Δ Fixed: customer and agent reports no longer overwrite one currency's totals with another's. Currencies are always reported separately, and exports have an "All currencies" column. The currency list is a setting but is not yet enforced on the sale form. | `reports/reports.service.ts` (`addCurrencyTotal`); `currency-totals.spec.ts`, `reports.spec.ts` |

### 3.4 Telegram integration and notifications (TG)

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| TG-01 | Must | GREY | Webhook (with secret) and polling are implemented. The /start reply time needs the agency's live bot on staging. | `integrations/telegram/telegram-connection.service.ts`, `telegram-webhook.controller.ts`; `telegram-api.spec.ts` |
| TG-02 | Must | YELLOW | One-time 7-day link and single use work; no phone or manual linking. Still missing: QR code and the staff generate/copy/revoke UI. Bare `/start` starts portal self-registration instead of replying "contact the agency" (a product decision is needed). | `telegram-update.handler.ts`; `telegram-chat-rules.spec.ts` |
| TG-03 | Should | BLUE | Incoming messages are stored; the inbox has unread badges and replies. The 10 s target is not measured. Agent replies bypass the outbound queue. | `conversations.service.ts`; WEB `ConversationsInboxPage.tsx` |
| TG-04 | Must | YELLOW | The options message has route, dates, airline, flights and price, but no option expiry, and it is not template-based. | `inquiries.service.ts` `previewOptions()` |
| TG-05 | Must | BLUE | Δ Implemented: a thank-you on Ticket Issued, at most once per sale, rendered from the active template, and switchable in Settings. Payment confirmations are now a separate "payment receipt" message. Live delivery not verified; the migration is not yet applied. | `events/customer-messages.rules.ts`; `notifications/orchestrator/customer-messages.service.ts`; migrations `20261208090000`, `20261208090100`; `customer-messages.render.spec.ts` |
| TG-06 | Must | BLUE | Δ Default 24 h; several intervals and an on/off switch in Settings; template-based; never for cancelled, refunded or past trips. The "within 5 minutes" timing is not measured live. | `scheduler/departure-reminders.service.ts`; `departure-reminder-rules.spec.ts` |
| TG-07 | Must | RED | Not implemented: no broadcast module and no UI. | — |
| TG-08 | Must | YELLOW | Δ Every outgoing message is stored with status, attempts and error, and the 90-day deletion is removed. Still missing: a filterable message-history screen and API. Inbox replies are not stored in this history. | `notifications` table; `periodic-cleanup.service.ts`; `periodic-cleanup.spec.ts` |
| TG-09 | Must | YELLOW | Δ Now 3 automatic attempts with backoff; a blocked bot is never retried. Manual retry exists only as an API endpoint; there is no UI and no "Bot blocked" label. | `delivery/delivery-policy.ts`; `POST /integrations/deliveries/customer/:id/retry`; `delivery-policy.spec.ts` |
| TG-10 | Must | YELLOW | Rate limiting and 429 handling are implemented. The 500-recipient acceptance test is impossible until broadcasts (TG-07) exist. | `delivery-policy.ts` `Throttle`; `queue-stats.spec.ts` |

### 3.5 Customer support (SUP)

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| SUP-01 | Must | YELLOW | Cases are registered with SUP-YYYY-nnnnn references. No attachments; the "Normal" priority is stored as MEDIUM. | `POST /support-cases`; WEB `SupportFormPage.tsx` |
| SUP-02 | Must | YELLOW | The 8 categories are seeded. Administrators cannot add or edit them (no endpoint or UI). | `prisma/seed.ts`; `GET /support-cases/categories` |
| SUP-03 | Must | YELLOW | Δ Auto-close 7 days after Resolved is now implemented (nightly job). Still missing: the New and Assigned statuses, and closing restricted to managers. | `support-status-machine.ts`; `scheduler/lifecycle.service.ts`; `lifecycle.service.spec.ts` |
| SUP-04 | Must | BLUE | Public responses go to Telegram; internal notes never do. Live delivery not verified. | `POST /support-cases/:id/notes`; `support-workflow.spec.ts` |
| SUP-05 | Should | RED | Not implemented: no escalate endpoint and no automatic escalation. The per-priority hours setting exists but nothing uses it. | — |
| SUP-06 | Must | YELLOW | First-response and resolution times are recorded per case, but not yet fed into a report (RPT-09). | `support-cases.service.ts` |

### 3.6 Templates and notification settings (TPL)

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| TPL-01 | Must | BLUE | Δ The module is now enabled, with a Templates screen; the "at least one active per type" rule is enforced. Price options, payment reminders, the support confirmation and "case resolved" still send fixed text, not templates. No controller test. | `modules/templates/*`; `app.module.ts`; WEB `features/admin/TemplatesPage.tsx` |
| TPL-02 | Must | YELLOW | Δ The placeholder list is shown and unknown placeholders are refused on save. The list is shared by all types, not per type. | `templates/template-render.ts`; `template-render.spec.ts` |
| TPL-03 | Must | BLUE | Δ The preview uses the same render function as real sending, with sample data (no real-record picker). | `POST /templates/:id/preview`; `template-render.spec.ts` |
| TPL-04 | Must | YELLOW | Δ On/off switches exist for thank-you, payment receipts and departure reminders, and reminder intervals are configurable; changes apply to later messages. Other automatic types have no switch. | `settings/settings.service.ts`; `customer-messages.service.ts` `disabledBySettings`; WEB `features/admin/SettingsPage.tsx` |
| TPL-05 | Should | BLUE | Δ Telegram HTML formatting works in templates. Markup is checked on save and customer values are escaped; if Telegram refuses the markup, the message is resent as plain text. Not verified on the live bot. | `template-render.ts`; `customer-delivery.service.ts`; `template-render.spec.ts` |

### 3.7 Dashboard and reports (RPT)

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| RPT-01 | Must | YELLOW | The dashboard has a date range. Missing cards: tickets issued, upcoming departures, Telegram sent/failed and overdue inquiries; most cards do not open a filtered list. | `GET /analytics/dashboard`; WEB `AnalyticsOverviewPage.tsx` |
| RPT-02 | Must | YELLOW | Counts by status and per-agent conversion exist. No breakdown by channel. | `GET /reports/inquiries`, `/reports/agents` |
| RPT-03 | Must | BLUE | Sales list with totals per currency. Totals not checked against real data. | `GET /reports/sales`; `reports.spec.ts`, `export.spec.ts` |
| RPT-04 | Must | YELLOW | Grouped by day and month. No week grouping and no grouping by airline. | `GET /reports/revenue` |
| RPT-05 | Must | RED | Not implemented. No sales-by-destination report exists. | — |
| RPT-06 | Must | YELLOW | A summary per customer exists, plus the profile tabs. No exportable per-customer sales-and-payments report. | `GET /reports/customers`; WEB `CustomerReportsPage.tsx` |
| RPT-07 | Must | RED | Not implemented. No upcoming-departures report exists. | — |
| RPT-08 | Must | YELLOW | Balances and refunds are visible, but there is no exportable pending-payment list and no cancelled/refunded tickets report. | `GET /analytics/financials`, `/reports/payments` |
| RPT-09 | Must | RED | Not implemented (only counts of pending cases exist). | — |
| RPT-10 | Must | YELLOW | Date filter plus xlsx/PDF/CSV export for 6 reports. Export headers lack agency name, logo and the applied filters; times are shown in UTC, not Addis Ababa time. | `reports/export.service.ts`; `export.spec.ts`, `reports.security.spec.ts` |

### 3.8 Users and access (USR)

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| USR-01 | Must | BLUE | User management works; deactivated users are rejected on every request. No users-service test; not run on a database. | `users.controller.ts`; `jwt.strategy.ts`; WEB `features/staff/*` |
| USR-02 | Must | GREEN | Login, admin reset and forced change of temporary passwords work. Δ The seeded admin now also must change their password at first login. | `auth.service.ts`, `jwt-auth.guard.ts`, `prisma/seed.ts`; `jwt-auth.guard.spec.ts` |
| USR-03 | Must | BLUE | Own password change and profile page work. | `POST /auth/change-password`; WEB `ChangePasswordPage.tsx` |
| USR-04 | Must | BLUE | The permission matrix matches table 3.8a and every route is guarded. No test sends a forbidden request through the guard to check for HTTP 403. | `common/constants/permissions.matrix.ts`; `route-protection.spec.ts`, `permissions.test.ts` |
| USR-05 | Must | BLUE | Δ Implemented: an admin-only Settings screen (agency name, logo URL, phone, currencies, time zone, masked bot token, reminder defaults, thresholds). Changes are audited with before/after values. The logo is a URL, not an upload. No dedicated controller test. | `GET/PATCH /settings` (`settings/settings.controller.ts`); WEB `features/admin/SettingsPage.tsx`; `route-protection.spec.ts` |

---

## 4. Non-functional requirements

| ID | Priority | Colour | Implementation note | Evidence |
|---|---|---|---|---|
| SEC-01 | Must | GREEN | bcrypt cost 12, password rules, 15-minute lockout after 5 failures. | `auth.service.ts`; `auth.service.spec.ts`, `auth.session-security.spec.ts` |
| SEC-02 | Must | BLUE | Δ The refresh token now travels only in the httpOnly, SameSite=strict cookie (Secure in production) and is no longer in the response body. The end-to-end check runs only with a database. | `auth/auth.controller.ts`; `auth.*.spec.ts`; skipped `workflow.e2e.spec.ts` |
| SEC-03 | Must | BLUE | Every route is guarded; ownership checks are in services. The HTTP-level ownership tests are in skipped database suites. | `route-protection.spec.ts` |
| SEC-04 | Must | BLUE | Δ Production configuration written: HTTPS only (TLS 1.2/1.3), HSTS, HTTP→HTTPS redirect, Let's Encrypt renewal, and the API reachable only through the proxy. Not yet deployed or tested. | `docker-compose.prod.yml`, `apps/web/nginx.tls.conf.template`, `docker-compose.yml` |
| SEC-05 | Must | YELLOW | Δ Settings and template changes are now audited with before/after values. Still missing: before-state on generic writes, a before/after entry for merges, and a database-level append-only guard. Broadcasts do not exist yet. | `AuditInterceptor`; `settings.service.ts` |
| SEC-06 | Must | BLUE | Server-side validation of every request body, parameterised queries, Telegram HTML escaped. No fuzz or negative-input suite. | global `ValidationPipe`; `template-render.ts` |
| SEC-07 | Must | YELLOW | Δ Removed from the repository: the private key, the database password in the docs and the hard-coded admin password. The bot token is masked in Settings. **The old secrets remain in git history and have not been rotated** (owner decision pending). | `.gitignore`, `prisma/seed.ts`, `docs/database-operations.md`, `settings.service.ts` (`maskSecret`) |
| SEC-08 | Must | RED | Not implemented. No file handling exists yet; see SAL-05. | — |
| SEC-09 | Should | YELLOW | Passports are encrypted, masked by default, and reveals are audited. Phone numbers are not restricted by role; report exports are not logged; no PDPP 1321/2024 assessment. | `customers.service.ts` |
| PER-01 | Must | BLUE | Indexes and a 50,000-customer benchmark test exist, but the benchmark has not run. No 200,000-notification or report benchmark yet. | skipped `customers.search.perf.spec.ts` |
| PER-02 | Must | RED | No load test; the 5,000-recipient broadcast cannot be tested until broadcasts (TG-07) exist. | — |
| AVL-01 | Must | YELLOW | Δ Auto-restart and restart-safe jobs; staging now includes Redis. No uptime monitoring or alerting; not verified in a running deployment. | `docker-compose*.yml` |
| BAK-01 | Must | BLUE | Δ Automated daily database and attachment backup, kept 30 days, optional off-server copy, plus a restore script with row-count checks. Not yet run, and no restore drill recorded. | `deploy/backup/backup.sh`, `deploy/backup/restore.sh`, `backup` service in compose |
| USE-01 | Should | GREY | Needs a timed UAT session with a trained agent. | — |
| USE-02 | Should | BLUE | Desktop screenshots exist (1366 and 1440 px). No tablet (768 px) evidence. | `screenshots/` |
| LOC-01 | Should | YELLOW | English UI and UTF-8 (Amharic data accepted). UI strings are not in a translation file. | — |
| MNT-01 | Must | YELLOW | Δ TypeScript on both sides, versioned migrations, and lint for both apps in CI (web lint added). Still missing: Prettier and an up-to-date README. | `apps/web/.eslintrc.cjs`, `.github/workflows/ci.yml` |
| MNT-02 | Should | GREEN | The required test areas are covered; backend line coverage was 63.67% at the audit (target 60%). Δ 30 tests have been added since and all pass; coverage was not re-measured. | API Jest: 1,058 passed, 0 failed |
| LOG-01 | Must | YELLOW | Structured logs with request IDs and `/api/v1/health` exist. No admin screen for failed jobs or messages. | `common/correlation/`, `GET /api/v1/health` |

---

## 5. Implementation summary (paste as the final appendix)

**Status as of 2026-12-08, after same-day remediation.** Counts are by requirement ID: 62 functional and 19
non-functional.

| | Functional | Non-functional | Total |
|---|---|---|---|
| GREEN: fully implemented and verified | 3 | 2 | 5 |
| BLUE: implemented, verification pending | 25 | 7 | 32 |
| YELLOW: partially implemented | 27 | 7 | 34 |
| RED: not implemented | 6 | 2 | 8 |
| GREY: blocked by an external dependency | 1 | 1 | 2 |

*Original audit (before remediation), functional / NFR:* GREEN 3/2, BLUE 17/4, YELLOW 28/9, RED 13/3, GREY 1/1.

**Fully implemented (GREEN):** INQ-06, SAL-06, USR-02, SEC-01, MNT-02.

**Partially implemented (YELLOW):** CUS-03, CUS-05, CUS-07, INQ-04, INQ-05, INQ-08, INQ-09, SAL-03, SAL-07, SAL-08,
TG-02, TG-04, TG-08, TG-09, TG-10, SUP-01, SUP-02, SUP-03, SUP-06, TPL-02, TPL-04, RPT-01, RPT-02, RPT-04, RPT-06,
RPT-08, RPT-10, SEC-05, SEC-07, SEC-09, AVL-01, LOC-01, MNT-01, LOG-01.

**Not implemented (RED):** SAL-05, TG-07, SUP-05, RPT-05, RPT-07, RPT-09, SEC-08, PER-02.

**Pending verification (BLUE):** CUS-01, CUS-02, CUS-04, CUS-06, INQ-01, INQ-02, INQ-03, INQ-07, SAL-01, SAL-02,
SAL-04, SAL-09, SAL-10, TG-03, TG-05, TG-06, SUP-04, TPL-01, TPL-03, TPL-05, RPT-03, USR-01, USR-03, USR-04, USR-05,
SEC-02, SEC-03, SEC-04, SEC-06, PER-01, BAK-01, USE-02. Most of these move to GREEN once the 17 database
end-to-end suites run on a test database and the new migrations are applied. SEC-04 and BAK-01 also need a deployment
and a recorded restore drill.

**Blocked (GREY):** TG-01 (agency's live bot on staging), USE-01 (timed UAT with a trained agent).

**Critical remaining work (in order):**
1. **Security housekeeping (owner decision):** rotate the database password and the existing admin password, and
   decide whether to rewrite git history to remove the old secrets (SEC-07).
2. **Verification:** create a test database, apply the two new migrations, and run the 17 skipped end-to-end suites
   and the performance test. This is what moves most BLUE items to GREEN.
3. **File attachments** for sales, payments and support cases, with content-type checks, a 10 MB limit and
   permission-checked download (SAL-05, SAL-03, SUP-01, SEC-08).
4. **Broadcasts**, with preview, confirmation and queued sending, then the 500/5,000-recipient load tests (TG-07,
   TG-10, PER-02).
5. **Missing Must reports:** sales by destination, upcoming departures, support performance, pending payments, and
   cancelled/refunded tickets; week and airline grouping; export headers (RPT-04/05/07/08/09/10).
6. **Telegram linking UI:** QR code and generate/copy/revoke panel; decide the bare `/start` behaviour (TG-02, CUS-05).
7. **Message history screen** with filters and manual retry; inbox replies through the queue (TG-08, TG-09, TG-03).
8. **Templates for the remaining message types** (price options with expiry, payment reminders, support
   confirmation): INQ-05, TG-04, TPL-01, TPL-04.
9. **Support workflow:** New and Assigned statuses, manager-only close, category management, escalation (SUP-02,
   SUP-03, SUP-05).
10. **Production deployment and smoke test** of HTTPS, backups and monitoring (SEC-04, BAK-01, AVL-01).

**Acceptance verdict:** not ready for acceptance. 8 requirements are not implemented and 34 are partial, among them
several Must items (attachments, broadcasts, reports).
