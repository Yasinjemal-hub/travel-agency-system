# SRS compliance: implementation result, 2026-12-08

Basis: SRS and Appendix A of 8 Dec 2026. Code: branch `feat/ui-shadcn`. "Previous" is the status in
`SRS-Highlighting-Instructions-2026-12-08.md`, which also holds the original gap per requirement.

GREEN = acceptance criteria implemented and automated tests (or a scripted browser check) pass. BLUE = implemented, verification pending.
YELLOW = part missing. RED = absent. GREY = needs something outside the code.

| | GREEN | BLUE | YELLOW | RED | GREY | Total |
|---|---|---|---|---|---|---|
| Functional | 57 | 3 | 1 | 0 | 1 | 62 |
| Non-functional | 12 | 3 | 3 | 0 | 1 | 19 |
| All | 69 | 6 | 4 | 0 | 2 | 81 |
| All, previous | 5 | 32 | 34 | 8 | 2 | 81 |

Must requirements: 67; 61 GREEN, 3 BLUE, 2 YELLOW, 0 RED, 1 GREY.

## Checklist

| ID | Priority | Previous | New | Result | Evidence |
|---|---|---|---|---|---|
| CUS-01 | Must | BLUE | GREEN | No change needed | workflow.e2e, browser walkthrough |
| CUS-02 | Must | BLUE | GREEN | No change needed | workflow.e2e, database-foundation, walkthrough |
| CUS-03 | Must | YELLOW | YELLOW | Under 1 s at 50,000 customers (measured). Passport search matches the full number only, because passports are stored encrypted; the SRS asks for partial matches. Agency decision needed | customers.search.perf 27/27 |
| CUS-04 | Must | BLUE | GREEN | No change needed | walkthrough (all tabs), customers.history |
| CUS-05 | Must | YELLOW | GREEN | One link-code endpoint; create / cancel / unlink panel on the profile | customers.telegram-link, browser check |
| CUS-06 | Should | BLUE | GREEN | No change needed | customers.lifecycle, walkthrough |
| CUS-07 | Could | YELLOW | GREEN | Merge moves all records, managers only, audited with before/after; merge dialog | srs-compliance.e2e |
| INQ-01 | Must | BLUE | GREEN | No change needed | inquiries.e2e |
| INQ-02 | Must | BLUE | GREEN | No change needed | airports.e2e |
| INQ-03 | Must | BLUE | GREEN | No change needed | inquiries.e2e |
| INQ-04 | Must | YELLOW | GREEN | Options can be edited and removed | srs-compliance.e2e, browser check |
| INQ-05 | Must | YELLOW | GREEN | Template-based; staff choose which options to send; blocked chats refused | srs-compliance.e2e, phase4.e2e |
| INQ-06 | Must | GREEN | GREEN | Unchanged | inquiry-status-machine |
| INQ-07 | Must | BLUE | GREEN | No change needed | workflow.e2e, sales.e2e |
| INQ-08 | Should | YELLOW | GREEN | Overdue card on the dashboard, opens the filtered list | srs-compliance.e2e (RPT-01), overdue-inquiries |
| INQ-09 | Should | YELLOW | BLUE | Copy button for the rendered text; the click itself has no automated check | browser check (dialog and text only) |
| SAL-01 | Must | BLUE | GREEN | No change needed | sales.e2e 82/82 |
| SAL-02 | Must | BLUE | GREEN | No change needed | passengers.e2e, sales.e2e |
| SAL-03 | Must | YELLOW | GREEN | Receipt upload per payment | payments.e2e, srs-compliance.e2e |
| SAL-04 | Must | BLUE | GREEN | Refunds also in the cancelled/refunded report | payments.e2e, srs-compliance.e2e |
| SAL-05 | Must | RED | GREEN | Attachments module and Files tabs | srs-compliance.e2e, browser check |
| SAL-06 | Must | GREEN | GREEN | Unchanged | sale-status-machine |
| SAL-07 | Must | YELLOW | GREEN | Reminders are saved with their send time when tickets are issued | sales.e2e, phase4.e2e, srs-compliance.e2e |
| SAL-08 | Must | YELLOW | GREEN | Change-flights action moves reminders; reminder list on the sale | srs-compliance.e2e, browser check |
| SAL-09 | Should | BLUE | GREEN | Nightly job, now tested on a database | srs-compliance.e2e |
| SAL-10 | Should | BLUE | GREEN | No change needed | reports, currency-totals, srs-compliance.e2e |
| TG-01 | Must | GREY | GREY | Needs the agency bot on a staging server to time the /start reply | phase4.e2e with a fake Telegram API |
| TG-02 | Must | YELLOW | GREEN | One-time 7-day link and QR code; bare /start answers "contact the agency" (portal self-registration is now a setting, off by default) | telegram-chat-rules, telegram-update.handler, browser check |
| TG-03 | Should | BLUE | BLUE | Replies go through the queue; live inbox works. The 10 s target is not timed with a real bot | conversations.service, walkthrough (live inbox) |
| TG-04 | Must | YELLOW | GREEN | Template-based, with option expiry | srs-compliance.e2e |
| TG-05 | Must | BLUE | GREEN | Thank-you on Ticket Issued, once per sale | srs-compliance.e2e, phase4.e2e |
| TG-06 | Must | BLUE | GREEN | Due reminders are picked up every minute | departure-reminder-rules, phase4.e2e, srs-compliance.e2e |
| TG-07 | Must | RED | GREEN | Broadcasts with preview, unreachable count and confirmation | srs-compliance.e2e, browser check (form) |
| TG-08 | Must | YELLOW | GREEN | Message history screen with filters; inbox replies included | srs-compliance.e2e |
| TG-09 | Must | YELLOW | GREEN | 3 attempts, manual retry button, "Bot blocked" label | srs-compliance.e2e, phase4.e2e |
| TG-10 | Must | YELLOW | GREEN | 500 recipients with 429 answers: each got it exactly once (fake Telegram API) | srs-compliance.e2e |
| SUP-01 | Must | YELLOW | GREEN | Attachments; "Normal" label | srs-compliance.e2e, support-cases.e2e |
| SUP-02 | Must | YELLOW | GREEN | Category management in Settings | srs-compliance.e2e, browser check |
| SUP-03 | Must | YELLOW | GREEN | New and Assigned statuses; managers close, or automatically after 7 days | support-status-machine, support-cases.e2e, srs-compliance.e2e |
| SUP-04 | Must | BLUE | GREEN | No change needed | workflow.e2e, support-workflow |
| SUP-05 | Should | RED | GREEN | Manual and automatic escalation; flag, filter, notification | srs-compliance.e2e, browser check |
| SUP-06 | Must | YELLOW | GREEN | Times feed the support report | srs-compliance.e2e (RPT-09) |
| TPL-01 | Must | BLUE | GREEN | All five SRS types are template-based | srs-compliance.e2e |
| TPL-02 | Must | YELLOW | GREEN | Placeholder list per type | srs-compliance.e2e, template-render |
| TPL-03 | Must | BLUE | GREEN | Same render function as sending | srs-compliance.e2e, customer-messages.render |
| TPL-04 | Must | YELLOW | GREEN | A switch for each automatic type | customer-messages.render, browser check |
| TPL-05 | Should | BLUE | BLUE | Markup is validated; rendering in a real Telegram client not seen | template-render |
| RPT-01 | Must | YELLOW | GREEN | 12 cards; each number equals the list it opens | srs-compliance.e2e |
| RPT-02 | Must | YELLOW | GREEN | By status, agent and channel | srs-compliance.e2e |
| RPT-03 | Must | BLUE | GREEN | No change needed | reports, export |
| RPT-04 | Must | YELLOW | GREEN | Day / week / month and airline | srs-compliance.e2e |
| RPT-05 | Must | RED | GREEN | New report | srs-compliance.e2e |
| RPT-06 | Must | YELLOW | GREEN | New customer purchase history report | srs-compliance.e2e |
| RPT-07 | Must | RED | GREEN | New report with reminder status per passenger | srs-compliance.e2e |
| RPT-08 | Must | YELLOW | GREEN | Two new reports | srs-compliance.e2e |
| RPT-09 | Must | RED | GREEN | New report | srs-compliance.e2e |
| RPT-10 | Must | YELLOW | GREEN | Excel and PDF (and CSV) with agency header, filters and Addis Ababa time; exports audited | srs-compliance.e2e |
| USR-01 | Must | BLUE | GREEN | No change needed | workflow.e2e, walkthrough |
| USR-02 | Must | GREEN | GREEN | Unchanged | workflow.e2e |
| USR-03 | Must | BLUE | GREEN | No change needed | workflow.e2e, walkthrough |
| USR-04 | Must | BLUE | GREEN | Real HTTP 403 / 401 checks added; report roles tightened to table 3.8a | srs-compliance.e2e, route-protection |
| USR-05 | Must | BLUE | GREEN | Admin only, changes audited | srs-compliance.e2e |
| SEC-01 | Must | GREEN | GREEN | Unchanged | auth.service |
| SEC-02 | Must | BLUE | GREEN | No change needed | workflow.e2e, auth specs |
| SEC-03 | Must | BLUE | GREEN | Customer portal leak closed (staff notes, budgets, bank references, unsent prices) | srs-compliance.e2e, portal-records.e2e, customer-portal.e2e |
| SEC-04 | Must | BLUE | BLUE | Configuration written; needs a deployed server and certificate | NOT VERIFIED |
| SEC-05 | Must | YELLOW | GREEN | Updates carry before/after values; the database refuses to change or delete entries | srs-compliance.e2e, audit rows inspected |
| SEC-06 | Must | BLUE | GREEN | No change needed | DTO specs, e2e 400 cases |
| SEC-07 | Must | YELLOW | YELLOW | Files are clean; the leaked admin password and localhost key were replaced, and the leaked database password was already out of use. Still open: JWT_SECRET in the root .env is a value found in git history, and the old secrets remain in that history | NOT VERIFIED |
| SEC-08 | Must | RED | GREEN | Type checked by content, 10 MB limit, outside the web root, permission-checked download | srs-compliance.e2e |
| SEC-09 | Should | YELLOW | YELLOW | Passports protected and exports logged. Phone numbers are not restricted by role, and the agency has not given its 1321/2024 advice | workflow.e2e (passports) |
| PER-01 | Must | BLUE | GREEN | Lists and searches p95 20-626 ms; one-year reports up to 3.2 s (development PC) | srs-performance.e2e (PERF=1) |
| PER-02 | Must | RED | GREEN | 20 users: 300 requests, no errors, p95 726 ms; 5,000-recipient broadcast delivered once each (fake Telegram API) | srs-performance.e2e, srs-compliance.e2e |
| AVL-01 | Must | YELLOW | BLUE | Auto-restart and database-held jobs configured; uptime can only be measured in production | NOT VERIFIED |
| BAK-01 | Must | BLUE | BLUE | Backup and restore scripts run once on a test database, drill documented; repeat on the production server before go-live | restore drill (test machine) |
| USE-01 | Should | GREY | GREY | Needs a timed session with a trained agent | - |
| USE-02 | Should | BLUE | GREEN | Full staff and portal walkthrough at both widths | walkthrough 154/154 at 1440 px and at 768 px |
| LOC-01 | Should | YELLOW | YELLOW | Amharic data works; interface text is not in a translation file | - |
| MNT-01 | Must | YELLOW | GREEN | Formatting rules enforced by lint in CI; README refreshed | lint 0 errors, tsc clean |
| MNT-02 | Should | GREEN | GREEN | 87.8% backend line coverage (target 60%) | full API run |
| LOG-01 | Must | YELLOW | GREEN | Failed messages and jobs visible on the Messages screen | phase4.e2e, workflow.e2e (request ids) |

## Test runs

- Migrations: 30 applied to an empty PostgreSQL 16 database; no difference from `schema.prisma`.
- API: the last complete run had 87 of 89 active suites passing. The two failures (`workflow.e2e`, `srs-compliance.e2e`) were timeouts and a
  lost database connection on an overloaded PC; both pass when run alone (28 and 28 tests; 5 of them added after that run).
  A repeat of the full run was stopped when the PC ran out of memory. Its five failed suites also pass alone.
- Two suites are skipped by design: `email-sandbox.e2e` (needs an external mail sandbox) and `srs-performance.e2e` (opt-in, `PERF=1`).
- Web: 144 of 144 unit tests; 154 of 154 walkthrough steps at 1440 px and 768 px; 22 of 22 checks of the new screens (script since kept as `apps/web/e2e/srs-screens.mjs`; that copy was only syntax-checked).
- Nothing was run on a deployed server or with a real Telegram bot.
