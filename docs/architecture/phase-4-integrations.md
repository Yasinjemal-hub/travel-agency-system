# Phase 4 — Integration Architecture

Status: **IMPLEMENTED (not deployed).** This began as the design approved for Phase 4; the box below lists where the
built system differs from it and what is still open. Sections after it are the original design text.

> ## Implementation status (updated after Phase 4 implementation)
>
> The design below was implemented incrementally. Differences from the plan, and what is still open:
>
> | Area | As built |
> |---|---|
> | Queue | One shared `QueueService` (pg-boss). Delivery uses **one** `delivery.process` job for both queues (customer Telegram + staff external copies), not one job per channel. Scheduler jobs: `scheduler.payment_reminders` (hourly), `scheduler.follow_ups` (every 5 min). Telegram inbound: `inbound.telegram`. |
> | Staff Telegram | Needed a new `staff_telegram_links` table: staff had no Telegram identity anywhere. Linked with the same one-time hashed token mechanism as customers (`staff_` payload prefix). |
> | Customer message templates | Code-defined plain-text templates (`customer-messages.rules.ts`), not the DB `message_templates` table (the Templates module is still unmounted). Plain text means nothing is ever interpolated into markup. |
> | `expires_at` / message TTL | Not built. Payment reminders are protected differently: they are re-checked immediately before sending and cancelled when the sale is settled or cancelled. |
> | Rate limiting | Outbound: per-chat (1/s) and global (~25/s) throttle and a circuit breaker are built. **Inbound API throttling is NOT built** (`@nestjs/throttler` was not approved). The webhook is protected by the secret header; login keeps its existing lockout. |
> | Dead-letter endpoints | `GET /integrations/status`, `GET /integrations/deliveries/failed`, `POST /integrations/deliveries/customer/:id/retry` (permission area `INTEGRATIONS`). Staff external retries keep the existing admin-only `POST /notifications/:id/retry`. |
> | Not done | Email bounce handling; per-message TTL; SLA-breach and pre-departure reminder jobs; inbound API rate limiting. |
> | Phase 4.2 (queue ops) | **Redis/BullMQ deliberately not added** (decision kept; see §8.1): pg-boss already runs every job and the SRS asks for a database-backed queue. Added on pg-boss: a shared job policy (5 min timeout, 2 retries, exponential backoff, `queue/queue-stats.ts`); `GET /integrations/queues` (health + waiting/active/completed/failed per job + recent failed runs, no payloads or errors); `POST /integrations/queues/:name/run` (safe "retry": one extra idempotent run; 60 s de-dup; audited). Both need the `INTEGRATIONS` permission (ADMIN / MANAGER). |
> | Phase 4.3 (notification engine) | **Staff Telegram / e-mail copies now go through BullMQ (Redis) when `REDIS_URL` is set** (reverses the Phase 4.2 "no Redis" decision for this queue only; pg-boss still runs scheduling, events and customer messages). The `user_notifications` rows are the transactional outbox: a relay in `DeliveryRunner` moves due rows to QUEUED and submits job `<id>_<attempt>` (duplicates collapse); the worker sends and records the result. BullMQ does not retry itself: retries and backoff stay in the database. Without `REDIS_URL` delivery is direct, as before. Lifecycle: PENDING, QUEUED, PROCESSING, SENT (provider accepted), DELIVERED (only from a provider receipt via `recordDeliveryReceipt`; no provider wires it yet), FAILED, CANCELLED. Preferences: per type or category, IN_APP can be switched off (not for `PAYMENT_OVERDUE`, `CUSTOMER_MESSAGE_FAILED`). Rename `SENDING` to `PROCESSING` in migration `20261122110000`. |
> | Telegram mode | Never implied by the token: `TELEGRAM_MODE=off|polling|webhook` must be chosen explicitly (default `off`). |
>

Audience: backend developers. Scope: events, notifications, Telegram, e-mail, queue, scheduler, workers.
Out of scope: changing any Phase 3 business module's behaviour. Business modules only ever call
`recordEvent(tx, …)`.

---

## 1. Principles

| Principle | What it means here |
|---|---|
| Business first | A business transaction never waits for, or fails because of, Telegram / e-mail. Its only integration side effect is one INSERT into the outbox, inside the same transaction. |
| At-least-once + idempotent | Every hop can run twice and produce the same result (unique keys at each hop, section 5). |
| Ports and adapters | Business code and the orchestrator know a *channel* (`TELEGRAM`), never a *vendor*. Vendors live behind `DeliveryProvider` (section 6). |
| One-way dependencies | Business → outbox table. Orchestrator → delivery engine → provider interface. Provider modules depend on the interface, never on notifications. No cycles. |
| Reuse before new | `NotificationsService`, the `Notification` (customer queue) and `UserNotification` (staff inbox) tables, `ReferenceService`, the audit pattern and `pg-boss` already exist and are kept. |
| No new infrastructure | PostgreSQL + the existing `pg-boss`. No Redis, no broker. SMTP and the Telegram Bot API are the only external endpoints. |
| Config is centralised and validated | One typed config, validated at boot with `zod` (already a dependency). Secrets come from the environment only. |
| Observable | Structured JSON logs and a correlation ID follow a request through event, notification, delivery attempt and provider call. |

---

## 2. Components

Existing modules are kept as they are. New modules are only created where no equivalent exists.

| Component | Status | Responsibility |
|---|---|---|
| Business modules (Customers, Inquiries, Sales, Payments, Support) | existing, **unchanged** apart from one added `recordEvent` call per event | Record a domain event in their own transaction. Nothing else. |
| `events/` — `recordEvent`, `DomainEventsDispatcher` | `[BUILT]` | Outbox write helper; claims events (`SKIP LOCKED`); hands each to the orchestrator. |
| `notifications/` (extended) | `[BUILT]` + extended | **Notification Orchestrator** (event → recipients → channels → delivery rows), staff inbox API, **Delivery Engine** (claim → send → record → retry / dead-letter). One module, because the staff `deliver/retry/processDue` loop already lives here. |
| `queue/` — `QueueModule` | **new** (small) | Owns the single `PgBoss` instance: start/stop, `work()`, `schedule()`. Today `EventsRunner` creates its own instance; three consumers (events, delivery, scheduler) need one shared owner. |
| `scheduler/` — `SchedulerModule` | **new** | Time-based facts that no user action causes (follow-up due, payment overdue, pre-departure reminder, support SLA). Jobs only `recordEvent`; they never send anything. |
| `integrations/common/` | **new** (library folder, not a Nest module with logic) | `DeliveryProvider` contract, `ProviderError` taxonomy, HTTP client with timeouts, config schema, secret redaction. |
| `integrations/telegram/` — `TelegramModule` | **new** | Telegram provider (send), webhook controller (receive), update handler. Uses `telegram-chats` for chat linking and status. |
| `integrations/email/` — `EmailModule` | **new** | SMTP provider (send). |
| In-app provider | existing logic | IN_APP rows are written `SENT` by the orchestrator; no network, no worker. It still implements the same interface so rules treat all channels alike. |
| `telegram-chats/`, `templates/` | existing | Chat linking / opt-out status; message templates (made channel-aware, section 5). |

Not created: a generic "IntegrationsModule" umbrella (it would hold nothing), a separate "BackgroundWorkers"
module (workers are registered by the module that owns the work: dispatcher in `events`, delivery in
`notifications`, jobs in `scheduler`), and any new queue technology.

---

## 3. Architecture diagram

```
 BUSINESS TRANSACTION (PostgreSQL)                        ASYNC, OUTSIDE ANY BUSINESS TRANSACTION
 ┌─────────────────────────────────────┐
 │ CustomersService.create()           │
 │   INSERT customers                  │
 │   INSERT audit_logs                 │            ┌────────────────────────────────────────┐
 │   recordEvent(tx, customer.created) │──commit──► │ domain_events  (outbox, PENDING)       │
 └─────────────────────────────────────┘            └───────────────────┬────────────────────┘
   (same for inquiry / sale / payment / support)                        │ pg-boss job `events.dispatch`
                                                                        ▼  claim FOR UPDATE SKIP LOCKED
                                                    ┌────────────────────────────────────────┐
                                                    │ DomainEventsDispatcher        [BUILT]  │
                                                    │  → NotificationOrchestrator            │
                                                    │     rules(event) → recipients+channels │
                                                    │     preferences / opt-out filter       │
                                                    │     ONE TX: insert delivery rows       │
                                                    │             + mark event DONE          │
                                                    └───────┬─────────────────────┬──────────┘
                                          staff (users)     │                     │  customers
                                                            ▼                     ▼
                                          user_notifications              notifications
                                          IN_APP  = SENT now              TELEGRAM = PENDING
                                          TELEGRAM/EMAIL = PENDING        (customer queue, exists)
                                                            │                     │
                                                            └────────┬────────────┘
                                                                     │ pg-boss jobs `delivery.telegram`, `delivery.email`
                                                                     ▼
                                                    ┌────────────────────────────────────────┐
                                                    │ DeliveryEngine                          │
                                                    │  claim (short tx, SKIP LOCKED)          │
                                                    │  rate-limit → provider.send()  ← NETWORK│
                                                    │  record delivery_attempts               │
                                                    │  SENT | retry+backoff | FAILED (DLQ)    │
                                                    └───────┬───────────────────┬────────────┘
                                                            ▼                   ▼
                                                    TelegramProvider       EmailProvider
                                                    (Bot API, timeout)     (SMTP, timeout)
                                                            │
   Telegram servers ──webhook──► TelegramModule ──► inbound_webhook_events ──► `inbound.telegram` job
   (secret_token verified, update_id deduped)        (200 OK immediately)       → incoming_messages, link/verify,
                                                                                  opt-out, support-case reply

   SchedulerModule (pg-boss cron) ──► recordEvent(inquiry.follow_up_due | payment.overdue | …) ──► same pipeline
```

---

## 4. Module dependency diagram

```
 Customers  Inquiries  Sales  Payments  Support        (Phase 3, unchanged)
     │          │        │       │         │
     └──────────┴────────┴───────┴─────────┘
                         │  import { recordEvent }  (a plain function: NO module import, NO injection)
                         ▼
                   [ domain_events table ]

 SchedulerModule ──► QueueModule          EventsModule ──► NotificationsModule ──► integrations/common
      │                  ▲                     │                  │  ▲                   ▲   ▲
      └─ recordEvent     │                     └──► QueueModule   │  │ registry          │   │
                         │                                        │  │ (self-registration)   │
                 NotificationsModule ─────────────────────────────┘  │                   │   │
                         └──► QueueModule                             │                   │   │
                                                       TelegramModule ┘───────────────────┘   │
                                                       (imports TelegramChatsModule, one-way) │
                                                       EmailModule ───────────────────────────┘
```

Rules that keep it acyclic:
1. Nothing imports a business module except to call its public service (Telegram → `TelegramChatsService` only).
2. Business modules import **nothing** from this architecture except the `recordEvent` function.
3. `TelegramModule` / `EmailModule` import `integrations/common` only. They **register** their provider into a
   `ProviderRegistry` (inversion of control) on module init; `NotificationsModule` reads the registry. Notifications never
   imports a vendor module, so adding a provider changes no existing module.
4. `QueueModule` imports nothing; everything else may import it.

---

## 5. Event model

### 5.1 Envelope (every event)

| Field | Notes |
|---|---|
| `id` | uuid |
| `type` | `entity.action`, lowercase, dot-separated — matches the existing audit actions and the built events |
| `schemaVersion` | integer, starts at 1. Payload changes that break handlers bump it. |
| `occurredAt` | when the business fact happened (the tx time), not when it was dispatched |
| `correlationId` | uuid. Born at the HTTP request (or the scheduler tick / webhook), copied to everything derived from it |
| `causationId` | the event / request that directly caused this one (nullable) |
| `actorId` | who did it (null for the system / scheduler) |
| `aggregateType` / `aggregateId` | the record the event is about |
| `dedupeKey` | once-only events: `type:aggregateId`; repeatable events: unique per occurrence (as built) |
| `payload` | **allow-listed** ids and display facts only (references, amounts, priority). Validated against a `zod` schema at `recordEvent` time. Never contact details, passport data, internal notes, free text of customer messages. |

### 5.2 Catalogue

`[B]` = already built in Phase 4.0. The staff channel is IN_APP unless stated; EMAIL/TELEGRAM for staff are opt-in per
user preference. "Customer" rows only ever go to the customer's **linked, active Telegram chat** (e-mail only if the
customer has an address and has not opted out).

| Event | Emitted by | Staff recipients | Customer message |
|---|---|---|---|
| `customer.created` | CustomersService.create | managers (info); none by default | none (no chat can be linked yet) |
| `customer.telegram_linked` | TelegramChatsService.verify | owning agent | optional welcome message |
| `inquiry.created` | InquiriesService.create | managers / unassigned pool | none |
| `inquiry.assigned` | InquiriesService.assign / create with assignee | the assignee | none |
| `inquiry.follow_up_scheduled` | InquiriesService.update (follow-up changed) | none (calendar only) | none |
| `inquiry.follow_up_due` | **Scheduler** (uses `idx_inquiries_next_follow_up`) | the assignee | none |
| `inquiry.options_sent` | InquiriesService.sendOptions | none | **price options message** (this is the queue row `sendOptions` already inserts, and must stop marking the inquiry sent before delivery — Phase 4.3) |
| `inquiry.converted` | SalesService.convertInquiry | managers (info) | none |
| `sale.created` `[B]` | SalesService.create / convertInquiry | the sale's agent (if not the actor) | optional booking confirmation |
| `payment.recorded` `[B]` | PaymentsService.record | finance officers | none |
| `payment.confirmed` `[B]` | PaymentsService.changeStatus | sale agent + recorder | **receipt / thank-you** |
| `payment.refunded` | PaymentsService.refund | finance + sale agent | refund notice |
| `payment.overdue` | **Scheduler** (needs `sales.payment_due_date`, decided: a due date on each sale) | sale agent + finance | **reminder** (rate-limited: at most one per sale per 3 days) |
| `support_case.created` `[B]` | SupportCasesService.create | owner, or support agents + managers | none |
| `support_case.assigned` `[B]` | SupportCasesService.assign | new owner | none |
| `support_case.resolved` `[B]` | SupportCasesService.changeStatus | the opener | **resolution message** (only if the staff member chose "notify customer") |
| `support_case.sla_breached` | **Scheduler** | owner + managers | none |
| `telegram.message_received` | Telegram inbound handler | assigned agent | none |

Customer-facing text uses **templates** (`message_templates`, made channel-aware), never free text copied from internal
notes. Internal notes and case descriptions are never part of any payload.

### 5.3 Correlation IDs

- A small HTTP middleware sets `req.id` (accepts a valid incoming `x-request-id`, otherwise generates a uuid) and stores it
  in `AsyncLocalStorage`. `recordEvent` reads it automatically, so business services still pass nothing extra.
- The scheduler, the webhook handler and every worker set their own correlation ID at job start.
- Copied to: `domain_events.correlation_id`, delivery rows, `delivery_attempts`, every log line, the `x-request-id`
  response header, and the audit log (a later, optional enhancement).

---

## 6. Provider architecture

### 6.1 Contract

```ts
export type Channel = 'IN_APP' | 'TELEGRAM' | 'EMAIL';

export interface OutboundMessage {
  deliveryId: string;            // idempotency handle; also used as the e-mail Message-ID
  correlationId: string;
  channel: Channel;
  recipient: { userId?: string; customerId?: string; address: string };  // address = chat id / e-mail, resolved by the engine
  title?: string;
  body: string;                  // already rendered + escaped for the channel
  format: 'text' | 'html';
  related?: { type: string; id: string };
}

export type DeliveryOutcome = { providerMessageId?: string };

export interface DeliveryProvider {
  readonly channel: Channel;
  readonly name: string;                       // 'telegram-bot-api', 'smtp'
  isEnabled(): boolean;                        // false => engine leaves rows PENDING, never fails them
  send(message: OutboundMessage, opts: { signal: AbortSignal }): Promise<DeliveryOutcome>;
  health(): Promise<{ ok: boolean; detail?: string }>;
}

/** Providers translate every vendor failure into one of these, so retry policy lives in ONE place. */
export class ProviderError extends Error {
  kind: 'TRANSIENT' | 'RATE_LIMITED' | 'PERMANENT' | 'RECIPIENT_UNREACHABLE';
  retryAfterMs?: number;   // honoured for RATE_LIMITED (Telegram 429 retry_after)
  code?: string;           // vendor code, safe to store
}
```

Error kinds drive the engine:

| Kind | Examples | Engine action |
|---|---|---|
| `TRANSIENT` | timeout, ECONNRESET, 5xx, SMTP 4xx | retry with exponential backoff |
| `RATE_LIMITED` | Telegram 429 | retry at `retryAfterMs` (no attempt penalty beyond the count) |
| `RECIPIENT_UNREACHABLE` | Telegram 403 (bot blocked), chat not found, SMTP 550 unknown mailbox | **no retry**; mark FAILED; ask the owning module to mark the chat `blocked` / address invalid |
| `PERMANENT` | 400 bad request, auth failure, template error | no retry; FAILED; raises an operator alert (config problem) |

### 6.2 Adding a provider
1. Implement `DeliveryProvider` in `integrations/<vendor>/`.
2. In its module's `onModuleInit`, call `registry.register(provider)`.
3. Import the module in `AppModule`. **No business service, rule or orchestrator changes.**
   (Example: swapping SMTP for a mail API, or adding SMS = a new folder + one import.)

### 6.3 Telegram provider notes
- Library: `grammy` (already installed) for sending; a bare HTTPS client behind the same interface is also acceptable.
- Modes via `TELEGRAM_MODE=webhook | polling | off`. **Polling is for local development** (a laptop cannot receive a
  webhook); production uses the webhook. Never both.
- Rendering: `parse_mode=HTML` with **every interpolated value HTML-escaped**.
- Throughput limits (Telegram): about 1 message/second per chat and about 30/second overall → the engine applies a token
  bucket per chat and a global one (section 8.2).

### 6.4 E-mail provider notes
- SMTP via `nodemailer` (the only new runtime dependency). Pooled transport, connection / greeting / socket timeouts,
  `requireTLS` in production.
- `Message-ID` = deterministic from `deliveryId`, so a duplicate send after a crash is recognisable and dedupable by
  mail clients.
- HTML bodies are produced from templates with escaping; plain-text alternative always included.

### 6.5 In-app provider
Existing behaviour: `IN_APP` rows are created `SENT` inside the orchestrator transaction. It is the only channel that
needs no worker. It implements the same interface for uniform rules and tests.

---

## 7. Reliability

### 7.1 Transaction boundaries

| Step | Transaction | Network? |
|---|---|---|
| Business change + audit + `recordEvent` | the business transaction | **never** |
| Orchestrate: create delivery rows + mark event `DONE` | one transaction per event | never |
| Claim a delivery | short transaction (`SKIP LOCKED`, set `SENDING`, `locked_at`, `attempts+1`) | never |
| Send | **none open** | yes, with timeout |
| Record result (`SENT` / retry / `FAILED`) + attempt row | short transaction | never |

If a provider is down, every business operation still succeeds; messages wait in the tables.

### 7.2 Idempotency (one layer per hop)

| Hop | Mechanism |
|---|---|
| Business → outbox | `domain_events.dedupe_key` UNIQUE (`createMany … skipDuplicates`) `[BUILT]` |
| Outbox → notification rows | UNIQUE `(event_key, user_id, channel)` on `user_notifications` `[BUILT]`; same idea added to `notifications` (customer) via `idempotency_key` (exists) |
| Notification → provider | row state machine + `locked_at` claim; deterministic `deliveryId` as Message-ID / attempt key |
| Inbound webhook | `inbound_webhook_events` UNIQUE `(provider, external_id)` (Telegram `update_id`) |
| Scheduler | jobs emit events with deterministic keys, e.g. `payment.overdue:<saleId>:<yyyy-mm-dd>` — running a tick twice emits once |

Honest limitation: a sender cannot be exactly-once. If the process dies **after** the provider accepted a message but
**before** the result is recorded, the stuck-claim sweep resends it. This is accepted (a rare duplicate beats a lost
payment notice); e-mail dedupes by Message-ID, Telegram does not.

### 7.3 Retry and backoff
- Delay for attempt *n*: `min(2^n minutes, 6 h)` plus up to 20 % random jitter (jitter prevents synchronized retries
  after an outage). Existing `backoffMs` is the base.
- `RATE_LIMITED`: use the provider's `retry_after`.
- Max attempts: 5 for staff channels, 8 for customer channels (a customer's payment receipt is worth retrying longer).
- A message older than its **time-to-live** (default 24 h; reminders 6 h) is `EXPIRED`, not sent late.
- A claim older than 10 minutes (crashed worker) is re-claimable (existing `STUCK_SENDING_MS`).

### 7.4 Dead letters
No separate store: a dead letter is a row in a terminal `FAILED` state with `attempts >= max` (events: `domain_events`;
deliveries: `user_notifications` / `notifications`). Reasons:
- one place to query, no data movement, no loss of context;
- the existing `retry` endpoint semantics (FAILED → PENDING) are the "replay".

Operations: list / inspect / retry / discard endpoints under a new `INTEGRATIONS` permission area (ADMIN full, MANAGER
read + retry). A health indicator exposes counts (`failed`, `oldest_pending_age`); an alert fires when `FAILED > 0` or the
oldest pending delivery is older than 15 minutes.

### 7.5 Duplicate prevention (summary)
Unique keys per hop (7.2), a per-recipient **suppression window** for reminders (do not send the same reminder type about
the same record twice in the window), and a customer-level opt-out honoured at orchestration time (`telegram_chats.status`
= `opted_out` / `blocked` ⇒ the delivery row is created as `SKIPPED` with a reason, so it is visible, not silently dropped).

### 7.6 Delivery tracking
- State on the row: `PENDING → SENDING → SENT | FAILED | SKIPPED | EXPIRED`, `attempts`, `next_attempt_at`, `last_error`,
  `provider_message_id`, `sent_at`.
- Full history in `delivery_attempts` (one row per attempt: outcome, error kind/code, duration, correlation ID). The row
  tells you *where it is*, the attempts table tells you *what happened*.
- "Delivered" means *accepted by the provider*. Telegram gives no read receipt; e-mail bounces arrive later and are out of
  scope for Phase 4 (noted as a future webhook).

---

## 8. Queue design (pg-boss on the existing PostgreSQL)

### 8.1 Why pg-boss, not BullMQ/Redis
Decided with you in Phase 4.0. Redis is not installed and not in `docker-compose.yml`; `pg-boss` is already installed;
volume is a travel agency's, not a social network's; the outbox is the source of truth, so the queue is only a *scheduler
of work*, not a store of messages. If Redis is ever introduced, only `QueueModule` changes.

### 8.2 Jobs

| Queue | Trigger | Work | Concurrency |
|---|---|---|---|
| `events.dispatch` `[BUILT]` | cron every minute; each run polls ~50 s | claim due events → orchestrate | 1 per instance |
| `delivery.telegram` | cron every minute; polls ~50 s (same pattern) | claim due Telegram deliveries (customer + staff) → send | 1 per instance; token bucket 1 msg/s/chat, 25/s global |
| `delivery.email` | same | claim due e-mail deliveries → send | 1 per instance; pooled SMTP, ≤ 5 parallel |
| `inbound.telegram` | enqueued by the webhook controller | process one stored update | 4 |
| `scheduler.follow_ups` | cron `*/5 * * * *` | emit `inquiry.follow_up_due` | singleton |
| `scheduler.payments` | cron `0 * * * *` (hourly) | emit `payment.overdue` | singleton |
| `scheduler.reminders` | cron daily 08:00 Africa/Addis_Ababa | pre-departure reminders | singleton |
| `scheduler.support_sla` | cron `*/10 * * * *` | emit `support_case.sla_breached` | singleton |
| `events.purge` `[BUILT]` | daily 03:15 | purge DONE events > 30 d; delivery attempts > 90 d | singleton |

### 8.3 Properties
- **Multi-instance safe:** pg-boss hands a scheduled job to one worker; every claim uses `FOR UPDATE SKIP LOCKED`.
- **Latency:** seconds (poll loop), not the one-minute cron period. The cron is a watchdog that restarts a dead loop.
- **Backpressure:** batch size cap (50) per claim; a long outage drains gradually in order of `created_at`.
- **Graceful shutdown:** stop claiming, finish the in-flight send (≤ timeout), release claims.
- **Failure of the queue itself:** the API keeps serving; events/deliveries wait in tables (already how `EventsRunner`
  behaves). A `/health` indicator reports queue state.

---

## 9. Database proposal (no migration is created by this document)

All additive. Nothing destructive; no existing column changes meaning.

| Table | Change | Why |
|---|---|---|
| `domain_events` | add `correlation_id uuid`, `causation_id uuid NULL`, `schema_version smallint NOT NULL DEFAULT 1`, `occurred_at timestamptz` | tracing, payload versioning |
| `notifications` (customer queue) | add `correlation_id`, `event_id`, `next_attempt_at`, `locked_at`, `provider_message_id` (reuses `telegram_message_id`), `failure_kind`, `expires_at`; status gains `EXPIRED` | it currently has only `scheduled_for`/`attempts`; the engine needs claim + backoff + TTL |
| `user_notifications` (staff) | add `correlation_id`, `event_id`, `expires_at`; status gains `SKIPPED`, `EXPIRED` | same engine, same states |
| `delivery_attempts` | **new**: `id`, `target_type` (`user_notification`/`notification`), `target_id`, `channel`, `provider`, `attempt_no`, `outcome`, `error_kind`, `error_code` (no free text from vendors), `provider_message_id`, `duration_ms`, `correlation_id`, `created_at`. Index `(target_type, target_id, attempt_no)` | full per-attempt history |
| `inbound_webhook_events` | **new**: `id`, `provider`, `external_id`, `status`, `received_at`, `processed_at`, `attempts`, `last_error`, minimal `payload jsonb`. UNIQUE `(provider, external_id)` | replay protection + durable inbound work |
| `notification_preferences` | **new**: `user_id`, `type`, `channel`, `enabled`. UNIQUE `(user_id, type, channel)` | staff opt in to Telegram / e-mail copies |
| `message_templates` | add `channel` (`TELEGRAM`/`EMAIL`) and `locale` | one template set, per channel |
| `sales` | add `payment_due_date date NULL` | decided: a due date on each sale; basis for `payment.overdue` |
| `user_notifications.channel` data | none | `TELEGRAM`/`EMAIL` already exist in the enum |
| partial indexes | `WHERE status IN ('PENDING','FAILED')` on the delivery tables, `WHERE status='FAILED'` on `domain_events` | cheap claims and a cheap dead-letter view |

Retention: DONE events 30 d (built), attempts 90 d, inbound events 30 d, SENT deliveries kept (they are the inbox).

---

## 10. Security design

### 10.1 Secrets
- Environment only; read through one typed `IntegrationsConfig` validated by `zod` at boot. If a channel is enabled and
  its secret is missing or weak, the app **refuses to start in production** (and the provider reports `isEnabled()=false`
  in development).
- Names are fixed and documented in one `.env.example` (today the code and `.env` disagree: `.env` has
  `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_WEBHOOK_URL` while the guard reads `TELEGRAM_BOT_SECRET`; the
  design adopts the `.env` names and keeps `TELEGRAM_BOT_SECRET` for the internal bot→API header, documented separately).
- Never in logs, errors, audit rows or API responses. A `redact()` utility is applied to every log object and every
  error message that leaves a provider (**Telegram puts the bot token in the request URL; URLs are redacted before
  logging**).
- Rotation: webhook secret supports a current + previous value during a rotation window.
- `docker-compose.yml` currently has literal dev secrets; production uses the platform's secret store.

### 10.2 Webhook verification (Telegram)
1. `POST` only, JSON only, small body limit (e.g. 100 kB).
2. Verify the `X-Telegram-Bot-Api-Secret-Token` header with the existing constant-time `safeEqual`; wrong or missing →
   `403` with no detail. Fail closed when no secret is configured.
3. Store the update in `inbound_webhook_events` (UNIQUE on `update_id` ⇒ replays are ignored) and answer `200` at once;
   processing happens in the `inbound.telegram` job. A slow handler can therefore never cause Telegram's retry storm.
4. Only `message` and `callback_query` updates are requested (`allowed_updates`).
5. A generic HMAC verifier over the raw body (needs `rawBody: true` in `main.ts`) is provided for future providers
   (payment gateways, mail bounce webhooks).
6. Telegram never authenticates users: a chat is linked **only** through the existing deep-link/verify flow.

### 10.3 Outbound safety
- Every provider call has a hard timeout (Telegram 10 s, SMTP connect 5 s / socket 15 s) via `AbortSignal`.
- Fixed destinations only (no URL taken from data) ⇒ no SSRF.
- Circuit breaker per provider: after N consecutive transient failures the engine pauses that channel for a cool-down
  instead of hammering a dead service; rows stay PENDING.

### 10.4 Rate limiting
- Inbound API: `@nestjs/throttler` (optional new dependency) — strict on `/auth/login` and the webhook route, relaxed
  elsewhere. Behind a proxy, `trust proxy` must be set correctly or all clients share one bucket.
- Outbound: per-chat and global token buckets (8.2); per-recipient reminder suppression (7.5).

### 10.5 Access control
- New permission area `INTEGRATIONS` in the permission matrix: ADMIN full; MANAGER read + retry; others none.
- Operational endpoints (dead letters, retry, provider health) require it. The staff inbox keeps its current rule:
  a user sees only their own notifications.
- The bot→API routes keep `TelegramBotGuard`.

### 10.6 Sensitive-data filtering
- **Allow-list payloads** per event type (zod); unknown keys are dropped at `recordEvent`.
- `scrubPersonalData` (exists) on all notification text; customer messages come from **templates**, never from free text.
- Templates escape every interpolated value for the target format (HTML for Telegram/e-mail) — customer names are
  attacker-controlled input.
- Passport data, internal notes, case descriptions and resolutions never enter events, notifications, logs or attempts.
- `delivery_attempts.error_code` stores vendor codes only, not vendor message bodies.

### 10.7 Secure logging
- JSON lines via the Nest `Logger` with a fixed shape: `{ts, level, ctx, msg, correlationId, eventId?, deliveryId?,
  channel?, provider?, attempt?, outcome?, durationMs?}`. No bodies, no addresses (a chat/e-mail is logged as a short
  hash).
- Log levels: attempt outcomes at `info`, retries at `warn`, dead letters and config errors at `error`.
- No new logging library is required; `nestjs-pino` stays an option.

---

## 11. Proposed folder structure

```
apps/api/src/
  common/
    correlation/            correlation.middleware.ts, correlation.context.ts (AsyncLocalStorage)
    logging/                redact.ts, structured-logger.ts
  modules/
    events/                 [BUILT] record-event.ts, domain-events.dispatcher.ts, event-types.ts (+ zod payload schemas, envelope fields)
    notifications/          [EXISTING] notifications.service.ts (inbox + publish)
      orchestrator/         notification-orchestrator.ts, rules/ (one file per event family), preferences.service.ts
      delivery/             delivery-engine.ts, delivery-store.ts (interface) + user-notification.store.ts + customer-notification.store.ts,
                            backoff.ts, rate-limiter.ts, circuit-breaker.ts, delivery-attempts.service.ts
      admin/                dead-letter controller (INTEGRATIONS permission)
    queue/                  queue.module.ts, queue.service.ts (the single PgBoss owner)
    scheduler/              scheduler.module.ts, jobs/ follow-up-due.job.ts, payment-overdue.job.ts, reminders.job.ts, support-sla.job.ts
    integrations/
      common/               delivery-provider.ts, provider-error.ts, provider-registry.ts, http-client.ts, integrations.config.ts, hmac.ts
      telegram/             telegram.module.ts, telegram.provider.ts, telegram-webhook.controller.ts, telegram-update.handler.ts
      email/                email.module.ts, smtp.provider.ts, templates/
    telegram-chats/         [EXISTING]
    templates/              [EXISTING, mounted and made channel-aware]
```

---

## 12. Failure recovery runbook (summary)

| Situation | Behaviour | Operator action |
|---|---|---|
| Telegram / SMTP down | deliveries back off; business unaffected | none; they drain on recovery |
| Wrong bot token / SMTP password | `PERMANENT` errors, channel circuit opens, error alert | fix secret, restart; retry dead letters |
| API crash mid-send | claim expires after 10 min, message re-sent (rare duplicate) | none |
| API crash mid-orchestration | transaction rolled back; event is re-claimed | none |
| Poison event (bad payload) | FAILED after max attempts, reason stored | fix rule, retry from the admin endpoint |
| pg-boss cannot start | API still serves; outbox grows | fix DB access; restart; backlog drains |
| Telegram webhook flood / replay | secret check, `update_id` dedupe, throttler | none |
| Customer blocks the bot | `RECIPIENT_UNREACHABLE`; chat marked `blocked`; later rows `SKIPPED` | none |

---

## 13. Implementation sequence

Each step ends with tests green, the migration applied to both databases, and the Phase 3 suites unchanged.

| Step | Deliverable | Depends on |
|---|---|---|
| **4.2 Platform** | `QueueModule` (single PgBoss), correlation middleware + `recordEvent` support, structured logger + redaction, `IntegrationsConfig` + `.env.example`, `domain_events` columns | built outbox |
| **4.3 Delivery engine** | `DeliveryProvider` contract, registry, engine, delivery stores, `delivery_attempts`, backoff/jitter/TTL, dead-letter endpoints, `INTEGRATIONS` permission | 4.2 |
| **4.4 Telegram outbound** | provider, customer-queue consumer, `inquiry.options_sent` made honest (inquiry becomes `RESPONSE_SENT` only after delivery is accepted), env-name fix, chat `blocked` handling | 4.3 |
| **4.5 Telegram inbound** | webhook controller, `inbound_webhook_events`, `inbound.telegram` job, `incoming_messages`, polling mode for dev | 4.4 |
| **4.6 E-mail** | SMTP provider, channel-aware templates, staff e-mail preferences | 4.3 |
| **4.7 Scheduler** | `sales.payment_due_date`, jobs (follow-up due, overdue, reminders, SLA), reminder suppression | 4.3 |
| **4.8 Hardening** | throttler, circuit breaker tuning, health indicators, runbook, load test of the delivery loop | all |

Business-event additions (`customer.created`, `inquiry.*`, `payment.refunded`, …) are small and are added alongside the
step that first needs them; each is one `recordEvent` call plus a rule and a test.

---

## 14. Decisions I need from you

1. **Preferences:** may staff opt in to Telegram/e-mail copies per notification type (adds `notification_preferences`), or
   is in-app only enough for Phase 4?
2. **Customer messages:** which events should message a *customer* automatically (proposal: options sent, payment
   confirmed, payment overdue, support resolved)? Anything the customer sees is a business decision.
3. **Reminder policy:** overdue reminder cadence (proposal: first at due date + 1 day, then every 3 days, max 3).
4. **Time zone:** schedules run in `Africa/Addis_Ababa` (already the configured `TIMEZONE`). Confirm.
5. **Telegram in dev:** polling mode locally and webhook in production — acceptable?
6. **New dependencies:** `nodemailer` (needed) and `@nestjs/throttler` (recommended) — approve?
