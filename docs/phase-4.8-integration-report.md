# Phase 4.8 — Integration testing and production readiness report

Date: 2026-11-24. Branch `master` at `33f185b`. Every number below was measured in this session; nothing is estimated.

## Verdict

**Phase 4 is NOT complete.** The core integration pipeline works end to end, but these critical criteria are not met:

1. ~~Failing tests~~: **all automated tests pass** (1700 tests: 1699 in a clean full run, plus the one night-time
   date fix re-run on its own). Down from 48 failures at the start of Phase 4.8. Details in 11.
2. ~~Security defect in `GET /portal/conversations/:id/stream`~~: **fixed and verified** in Phase 4.8 (section 7). The
   customer-portal suite (33 tests) runs again and passes.
3. **Redis/BullMQ is untested**: there is no test for it and no Redis was available. Docker Compose enables it by
   default, so the production delivery path is the untested one.
4. **The container images have never been built** (Docker was not available here).
5. **Workflow C gap:** no staff member is notified of a new sale when the agent creates it themselves (by design of the
   rule, but Phase 4.8 asks for "notify authorized staff").

## How it was tested

| Run | Where | Result |
|---|---|---|
| Unit tests, no database | `npx jest` | 908 passed, **3 failed**, 780 skipped (DB tests), 1011 s |
| Full suite, real PostgreSQL + Ethereal SMTP sandbox | `BENCH_DATABASE_URL=…/travel_agency_bench_p48 EMAIL_SANDBOX=1 npx jest --runInBand` | start: 1643 passed, 48 failed (412 s). After the fixes, clean run: **1699 passed, 1 failed, 0 skipped**; the 1 (sales date range) was a test-clock bug at 00:07 Addis Ababa time, fixed and re-run in that same window: sales 136/136, passengers + payments + workflow 241/241. |
| Live business workflows, security, performance | separate API instance on :3100 against the disposable DB, Telegram/e-mail off | **43 of 44 checks passed** |
| Restart recovery | :3100 killed, crash leftovers inserted, restarted | passed |
| Live providers (approved by the owner) | real Gmail SMTP (test mode) and real Telegram bot | passed, see 3 and 4 |

Safety: the development API (:3000), its database and its data were not touched. Test data went only into a new
disposable database, `travel_agency_bench_p48`. The existing `travel_agency_bench` (50,000-customer benchmark) was not
modified.

## Business workflows A–E (live run on :3100 + specs)

| Workflow | Passed live | Covered by spec only | Gap |
|---|---|---|---|
| A Customer: create → event → notification → delivery | create (201), event DONE, manager in-app SENT, actor not notified | external copies (`phase4.e2e`) | none |
| B Inquiry: create → assign → follow-up → reminder → update | all five steps; assignee got `INQUIRY_ASSIGNED` and `INQUIRY_FOLLOW_UP` | "exactly once however often it runs" | none |
| C Sales: create → event → notify staff | conversion 201, `sale.created` DONE | "sale.created … the right people (and the actor never)" | **0 recipients**: the rule notifies only the sale's agent, who was the actor |
| D Payment: record → confirm → notify → reminder schedule | recorded PENDING, finance got `PAYMENT_RECEIVED`, agent cannot confirm (403), finance confirms, agent got `PAYMENT_CONFIRMED`, outstanding 0 | reminders stop when paid and the customer thank-you: `phase4.e2e` ("STOPS immediately when a payment settles the sale", "payment confirmed -> a thank-you queued…") | the live reminder check could not fail (due date was 3 days ahead); no live customer thank-you check |
| E Support: create → assign → notify → resolve → notify customer | all steps; support agents, assignee and opener notified | Telegram delivery of the resolution notice | customer notice recorded as `SKIPPED NO_LINKED_CHAT` (test customer had no Telegram), not delivered |

## 1. Completed integrations

| Integration | Status | Evidence |
|---|---|---|
| Domain events (transactional outbox) | working | live workflows A–E; `events.e2e`; `phase4.e2e` |
| In-app notifications | working | live; `notifications.e2e` (creation, read, archive, paging) |
| Customer messages (Telegram queue) | working, live sends not done | `phase4.e2e` "customer delivery worker" (14 tests) |
| Staff Telegram / e-mail copies | working (direct-DB mode) | `phase4.e2e` "staff notification preferences" |
| SMTP e-mail | working | Ethereal sandbox suite (real SMTP) + 1 real e-mail via Gmail |
| Telegram bot | connected | live `getMe` / `getWebhookInfo` |
| Telegram webhook (inbound) | working | live 403s; `phase4.e2e` "the webhook endpoint" (4 tests) |
| Redis / BullMQ queue | **not tested** | no spec covers `bull-notification-queue.ts` or `bullmq-scheduler.service.ts` |

## 2. Completed background jobs

| Job | Verified by |
|---|---|
| `events.dispatch` (every minute, polls ~50 s) | live: every event created in the run reached DONE; restart test |
| `delivery.process` (customer + staff copies) | `phase4.e2e`, `notifications.e2e` |
| `scheduler.follow_ups` | live workflow B (triggered via `POST /integrations/queues/scheduler.follow_ups/run`) |
| `scheduler.payment_reminders` | `phase4.e2e` "payment reminders" (14 tests: +1/+4/+7 days, max 3, working hours, stop when paid) |
| `inbound.telegram` | `phase4.e2e` "inbound updates" (replay, retry, purge) |
| Cleanup / purge jobs | `phase4.e2e` purge test |

## 3. Telegram test results

| Check | Result |
|---|---|
| Bot connection | **PASS (live)**: `getMe` ok, `is_bot=true`, username matches config, 653 ms. Mode `polling`, no webhook set, 0 pending updates. |
| Message delivery | PASS (mocked provider) in `phase4.e2e`. **No real Telegram message was sent** (owner did not name a chat). |
| Webhook security | **PASS (live)**: no secret → 403, wrong secret → 403. Constant-time comparison; fails closed unless `TELEGRAM_MODE=webhook`. |
| Duplicate update protection | PASS: unique `(provider, external_id)`; "replays of the same update are dropped". |
| Rate-limit handling | PASS: "rate limiting waits as long as the provider asked"; circuit-breaker test passes. |
| Invalid chat handling | **PASS (live)**: chat id 1 → classified `RECIPIENT_UNREACHABLE` (no message sent). Blocked-bot test passes. |
| Failed delivery tracking | PASS: retries with backoff, gives up after max attempts, raises `customer_message.failed`, admin re-queue. |
| ~~Defect~~ **Fixed** | Inbound customer text: a new conversation is acknowledged once, an ongoing one gets no automatic reply, and if the conversation step fails or is unavailable the customer still gets the plain receipt (it was silently dropped). 4 tests in `telegram-update.handler.spec`. |

## 4. Email test results

| Check | Result |
|---|---|
| Provider connection | **PASS (live)**: Gmail `verify()` ok (4.6 s). Ethereal sandbox: connection ok. |
| Template rendering | PASS: all 10 templates (`email-templates.spec`, sandbox suite). |
| Delivery | **PASS (live)**: 1 message to the owner's allowlisted address, accepted by Gmail with a message id (2.4 s). "Accepted" is not "delivered": confirm it arrived in the inbox. |
| Invalid recipient | **PASS (live)**: bad address → `RECIPIENT_UNREACHABLE/BAD_ADDRESS`; non-allowlisted → `TEST_MODE_RECIPIENT_BLOCKED`, both before any network call. |
| Wrong credentials | PASS (sandbox): reported as a safe permanent error. |
| Failed-delivery recovery | PASS: rejected mailbox fails without retry, timeout retries with backoff. **Bounce handling is not built.** |

## 5. Notification test results

| Check | Result |
|---|---|
| In-app | **PASS (live)**: created SENT, visible in the inbox (24–76 ms). |
| Telegram / e-mail copies | PASS in `phase4.e2e`. `notifications.e2e` "external delivery" (10 tests) **fails**: its fixture never opts the user in, and since Phase 4.3 an un-opted copy is CANCELLED. Test drift, not a product bug, but these 10 checks (retry, crash recovery, concurrency) currently do not run. |
| Preferences | PASS (`phase4.e2e`). `workflow.e2e #17` fails: the response shape changed (`inApp.defaultEnabled`, `essentialTypes`). |
| Read / unread | **PASS (live)**: read sets `readAt`; another user gets 404. |
| Delivery status | PASS: PENDING → QUEUED → PROCESSING → SENT / FAILED / CANCELLED / SKIPPED recorded. `DELIVERED` is never set (no provider receipts). |
| History | PASS: customer messages recorded even when not sent (`SKIPPED NO_LINKED_CHAT`, `EMAIL_NOT_CONFIGURED`). |
| Duplicate prevention | **PASS (live)**: 0 duplicate (event, user, channel) rows in the whole DB. Job idempotency: `phase4.e2e` "announces a due follow-up to its owner exactly once, however often it runs" (live, a second manual run within 60 s was refused with 409 by the ops endpoint, so it did not exercise this). |
| ~~Defect~~ **Fixed** | Customer replies, status changes, SLA breaches and unassigned alerts were typed `SUPPORT_CASE_CREATED`. New type `SUPPORT_CASE_UPDATED` (additive migration `20261124230000`), in the Support preference category. Support confirmations to customers now carry the case number only, never the subject (Telegram and e-mail). |

## 6. Queue test results

| Check | Result |
|---|---|
| Job creation / execution | PASS (live): every event the live run created reached DONE (incl. 50/50 in the load test); follow-up job run on demand. |
| Retry behaviour | PASS: backoff tests in `phase4.e2e` and `notifications.e2e` (the latter currently blocked, see 5). |
| Failed job handling | PASS: FAILED after max attempts, visible in `/integrations/queues` and `/integrations/deliveries/failed`. |
| Worker recovery | **PASS (live)**: an event stuck in PROCESSING with a 15-minute-old lock was re-claimed and finished (attempts 2). |
| Application restart recovery | **PASS (live)**: API killed; an event committed while it was down reached DONE **31.5 s** after the process started (health 200 after 7.5 s). |
| Scheduling accuracy | PASS: reminder cadence day-by-day, working hours 08:00–19:00 Addis Ababa, no burst after downtime. |
| Redis disconnection | **NOT TESTED**: no Redis here and no test exists. |

## 7. Security audit results

| Item | Result |
|---|---|
| **IDOR in conversation stream** | **FIXED in Phase 4.8.** `GET /portal/conversations/:id/stream` checked only that the caller was *a* customer, so anyone who knew a conversation id received its live messages (full text and the customer's name). It now calls `assertCustomerOwnsConversation` (read-only: no read receipts) before the stream opens. Verified over real HTTP: the owner receives a new message live; another customer receives only `event: error` "Conversation not found", the server closes the stream, and the message text never reaches them. Unit test: `portal-conversations.controller.spec.ts`. Note: Nest 10 with global interceptors reports any error on an SSE route as a 200 stream with an `error` event, not as a 4xx status. This applies to every SSE route and is a framework behaviour, not a leak. |
| Route review gate | **FIXED.** `route-protection.spec` listed 10 new customer routes (conversations, support cases) that were never on the reviewed list; they are now listed, with the review notes. Reviewed by hand: support-case routes are scoped by `customerId` and internal notes are filtered out in the query; conversation list / get / send filter by `customerId` in `conversations.service.ts`, and the per-customer stream filters by `customerId`. The per-conversation stream above is the one that is not. |
| Telegram secrets | PASS: from environment only. `.env` files are not tracked by git, `.gitignore` covers them, and `.dockerignore` keeps them out of images. |
| E-mail credentials | PASS: same. Tests can never see real credentials (`test-credential-isolation.spec` passes). |
| Redis credentials | Redis has no password, but it is bound to 127.0.0.1 and the compose network. Acceptable on one host; see `docs/deployment.md` §3. |
| Webhook verification | PASS (live + tests). |
| Authentication / authorization | PASS (live): 401 without a token, 403 for agent → ops endpoints, 403 for agent → confirm payment. |
| Sensitive data in logs | PASS: 0 bearer tokens, JWTs, bot tokens or passwords in `api-dev.log` / `web-dev.log`. Errors are redacted (`redact.spec`). |
| Rate limiting | Login: **PASS (live)**, 429 with `Retry-After: 165` (limit 30 per 5 min per IP, per process, in memory). General API rate limiting is **not built**. |
| Input validation | PASS (live): unknown field → 400, bad UUID → 400, no stack traces in errors. |
| Duplicate event processing | PASS: unique dedupe keys at every hop, live and in tests. |
| Seeded admin | **Risk:** `prisma/seed.ts` creates `admin@travelagency.et` with a password that is in the source code, and nothing stops it running in production. Documented: change the password immediately. |
| `test-phase4-e2e.js` (committed in `33f185b`) | **Risk:** contains seeded passwords, writes to whatever `DATABASE_URL` points at (the dev DB), and calls `run-cleanup`. Do not run it against real data. Suggest deleting it or pointing it at a disposable DB. |

## 8. Performance measurements

Isolated API instance (dev build, single process) on this Windows laptop, PostgreSQL 16 local. The DB held 50,058
customers. Sequential requests, 5 warm-up requests, then 100 measured.

| Request | p50 | p95 | max |
|---|---|---|---|
| `GET /health` | 2.9 ms | 5.1 ms | 21 ms |
| `GET /notifications` | 9.3 ms | 12.9 ms | 19 ms |
| `GET /sales/:id` | 10.7 ms | 14.9 ms | 29 ms |
| `GET /integrations/queues` | 5.2 ms | 8.2 ms | 13 ms |
| `GET /customers?q=Abebe` (50k customers) | 65.5 ms | 87.7 ms | 129 ms |
| `GET /notifications`, 20 concurrent × 10 | 108 ms | 258 ms | 1,292 ms (77 req/s) |
| `POST /customers`, 10 concurrent × 5 | 98 ms | 200 ms | |

| Event pipeline | Measured |
|---|---|
| 50 `customer.created` events (400 notification rows) | all DONE 13.0 s after the last write. DB timestamps: average 12.3 s, p95 12.9 s from commit to dispatch. |
| Single event, steady state | 1.8–4.9 s from the API response to event DONE (4 runs: 1828, 3763, 3885, 4892 ms) |
| Single event right after start-up | 33 s (the first dispatch job starts on the next minute tick) |
| Assignment / payment notifications (live) | 4.8–5.1 s from the action to the in-app row |
| Inbox query plan | Index Scan on `idx_user_notifications_unread`, 0.24 ms execution |

Not measured: worker concurrency above one API instance, Redis connection usage (no Redis), real Telegram send rate.

**Notification delay is by design, and noticeable:** dispatch is a pg-boss job started every minute that polls for about
50 s. Measured: a few seconds in steady state, about 12–13 s under a 50-event burst, 33 s right after a restart. Inferred
from the design (not measured): up to about 60 s after a restart.

## 9. Known limitations

- Redis/BullMQ path untested; Docker images never built.
- No TLS anywhere in the compose stack, although `FRONTEND_URL` must be https and cookies are Secure: a TLS reverse proxy is required in front of `web`.
- Compose publishes the API on all interfaces (`3000:3000`). With `TRUST_PROXY` set, a client reaching :3000 directly can forge `X-Forwarded-For` and bypass the per-IP login limit. Port 3000 must not be publicly reachable (firewall, or `127.0.0.1:3000:3000`: a compose change, not made).
- No provider delivery receipts (`DELIVERED` never set); no e-mail bounce handling; no per-message TTL.
- No general API rate limiting; the login limiter is in process memory (each instance counts separately and a restart resets it).
- A new sale notifies only its agent (and nobody when the agent created it).
- No real Telegram message was sent in this phase.
- Web bundle is one 1.41 MB chunk (441 kB gzipped), loaded on first visit.
- `UPLOAD_DIR` was unused at the time of this report; since 2026-12-08 it holds attachments.

## 10. Deployment instructions

See `docs/deployment.md`: services, required secrets, Redis settings, first install, smoke test, monitoring, backup
and restore.

## 11. Remaining technical debt (ordered by priority)

1. ~~Conversation-stream ownership check + route review list~~: done in Phase 4.8.
2. ~~Make `customer-portal.e2e` start again~~: done (`ReferenceService` added to its test module; 33/33 pass).
3. ~~Update the drifted tests~~: done (commit `ebf1cd4`); 4 specs also used a UTC "today" that failed 00:00-03:00 Addis Ababa time, now anchored on `eatToday()`.
4. ~~Own notification type for support-case follow-ups~~: done (`SUPPORT_CASE_UPDATED`).
5. ~~Telegram inbound acknowledgement on failure~~: done.
6. Add BullMQ tests (Redis up/down/restart) and run them against a real Redis.
7. Build and smoke-test the Docker images; add `--maxmemory-policy noeviction` to Redis; add a TLS proxy and stop publishing port 3000 publicly (with approval: compose changes).
8. Decide who should hear about new sales (managers? finance?).
9. Refuse to run the seed when `NODE_ENV=production`, or force a password change on first login.
10. Remove or neutralise the committed `test-phase4-e2e.js`.
11. The production image keeps dev dependencies (needed for `prisma migrate deploy`); a separate migrate step would shrink it.
