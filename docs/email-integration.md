# E-mail integration

E-mail is one more channel of the existing notification engine. Nothing in the business modules knows about it: they record
domain events, the orchestrator turns events into messages, and the delivery worker sends them through whichever provider is
registered for the channel.

```
business change ──► domain event ──► orchestrator ──► customer outbound queue (notifications, channel = EMAIL)
                                                          │  claim (FOR UPDATE SKIP LOCKED) → render template → provider.send
                                                          ▼
                                       SENT / retry with backoff / FAILED  (+ one delivery_attempts row per attempt)
```

## Provider choice

**One provider type: SMTP** (nodemailer). Every service below speaks SMTP, so changing vendor later is an environment change,
not a code change, and the application carries a single code path to test.

| Service | Cost (typical) | Setup | Deliverability | Fit |
|---|---|---|---|---|
| **Resend** (recommended for production here) | Free tier about 3,000 mails/month (100/day); then from about $20/month | Add the domain, paste 3 DNS records, create an API key | Good; managed reputation | Simple, small to mid volume |
| **Amazon SES** | About $0.10 per 1,000 mails | Verify domain (DKIM), leave the sandbox (manual request), IAM SMTP credentials | Very good once warmed up | Cheapest at scale, more setup |
| SendGrid / Brevo | Free tiers exist, paid plans from about $15-20/month | Similar to Resend | Good | Fine alternatives |
| Gmail / Workspace SMTP | Free to low | App password | Limited sending caps, not for production | Quick personal tests only |
| **Ethereal** | Free | One call creates an account | Never delivers to anyone | **Development / test inbox** |

Whatever you pick, set up **SPF, DKIM and DMARC** for the sending domain (the provider shows the DNS records). Without them mail
lands in spam.

**Current setup:** development uses Gmail SMTP with an App Password, in test mode (`EMAIL_ALLOWED_RECIPIENTS`), so only the
developer's own address ever receives mail. **For production use a domain-based provider such as Resend** with a verified
sending domain (SPF, DKIM and DMARC records), a `no-reply@<your domain>` sender, and `EMAIL_ALLOWED_RECIPIENTS` left empty.
Gmail is not suitable for production: it caps sending at about 500 messages a day, sends only as the signed-in address, and
mail from a personal address is filtered as spam more often.

## Configuration

All settings are environment variables (see `.env.example`). Leave `EMAIL_HOST` empty to keep e-mail off.

| Variable | Meaning |
|---|---|
| `EMAIL_PROVIDER` | `smtp` (default), `resend` or `off`. Anything else is reported as a configuration problem. |
| `RESEND_API_KEY` | With `EMAIL_PROVIDER=resend`: mail goes through Resend's HTTPS API (no SMTP port needed) and `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USERNAME`, `EMAIL_PASSWORD` are ignored. `EMAIL_FROM` must be on a domain verified in Resend; `onboarding@resend.dev` works for tests, but only to the address that owns the Resend account. |
| `EMAIL_HOST`, `EMAIL_PORT` | SMTP server. Port 465 implies TLS. Default port 587 (STARTTLS). |
| `EMAIL_SECURE` | `true` for implicit TLS (port 465). |
| `EMAIL_USERNAME`, `EMAIL_PASSWORD` | Credentials; must be set together. Never logged or returned by an API. |
| `EMAIL_FROM` | Sender address (on a domain you verified). |
| `EMAIL_FROM_NAME` | Display name; combined into `"Name" <address>`. CR/LF, quotes and angle brackets are stripped. |
| `EMAIL_CONNECTION_TIMEOUT_MS` / `EMAIL_SOCKET_TIMEOUT_MS` | Optional timeouts (defaults 5 s / 15 s). |
| `PORTAL_BASE_URL` | Web app address used in e-mail links (defaults to `FRONTEND_URL`). |

The older `SMTP_HOST / SMTP_PORT / SMTP_SECURE / SMTP_USER / SMTP_PASSWORD / SMTP_FROM` names keep working; `EMAIL_*` wins when both
are set. In production a half-configured provider stops the API from booting; in development it only warns.

### Examples

```
# Resend
EMAIL_HOST=smtp.resend.com  EMAIL_PORT=465  EMAIL_SECURE=true  EMAIL_USERNAME=resend  EMAIL_PASSWORD=<API key>
# Amazon SES (region of your choice)
EMAIL_HOST=email-smtp.eu-west-1.amazonaws.com  EMAIL_PORT=587  EMAIL_USERNAME=<SMTP user>  EMAIL_PASSWORD=<SMTP password>
# Gmail (development / very low volume)
EMAIL_HOST=smtp.gmail.com  EMAIL_PORT=587  EMAIL_SECURE=false  EMAIL_USERNAME=<you>@gmail.com  EMAIL_PASSWORD=<App Password>  EMAIL_FROM=<you>@gmail.com
```

**Gmail:** the password must be a Gmail App Password (2-Step Verification on, then Google Account > Security > App passwords),
never the account password. Gmail sends only as the signed-in address or a verified alias, so `EMAIL_FROM` must match. It allows
about 500 messages a day, and mail from a personal address lands in spam more often, so use a domain with SPF/DKIM (for example
through Resend) for production. Keep the real values in the local `apps/api/.env`, which is gitignored, never in `.env.example`.

## What is sent

| Template | Triggered by | Recipient |
|---|---|---|
| `welcome` | customer created (agent, or self-registration) | customer |
| `inquiry_confirmation` | inquiry created | customer |
| `inquiry_follow_up` | 24 h after an inquiry was submitted, if it is still unanswered and not converted (see below) | customer |
| `sale_confirmation` | sale created | customer |
| `payment_confirmation` | payment confirmed | customer |
| `payment_reminder` | overdue-payment reminders (day +1, +4, +7) | customer |
| `support_confirmation` | support case opened | customer |
| `support_update` | support case resolved | customer |
| `notice` | pre-departure reminder, and the fallback for any message without a template | customer |
| `admin_alert` | staff notifications that a user opted to receive by e-mail | staff |

All templates share one responsive layout (600 px, fluid on phones, inline styles for Outlook/Gmail) and come with a plain-text
alternative. Templates are pure functions in `integrations/email/email-templates.ts`; add a template by adding a key, a data type and
a renderer, then a mapping in `events/customer-emails.rules.ts`.

### Inquiry follow-up (24 h)

A scheduler job (`scheduler.customer_follow_ups`, every 5 minutes, `scheduler/customer-follow-ups.service.ts`) picks inquiries that:

* were created between 24 and 72 hours ago (the 72 h cap covers scheduler downtime and stops the first run after deployment from
  e-mailing every old open inquiry),
* have no response recorded (`responded_at` is empty) and are still `NEW`, `ASSIGNED`, `IN_PROGRESS` or `PRICE_CONFIRMED`,
* have no sale linked to them.

Each one gets one `inquiry.customer_follow_up` event with the key `inquiry.customer_follow_up:<inquiry id>`. The key has no time in
it, so an inquiry is followed up at most once, however often the job runs or on how many servers. The e-mail itself has the key
`email:inquiry.customer_follow_up:<inquiry id>`. Right before sending, the delivery worker checks the inquiry again. If it has
been answered, converted, closed or cancelled in the meantime, the e-mail is `CANCELLED` (`ANSWERED` / `CONVERTED`) and not sent.
The message tells the customer that their enquiry is still being worked on. Set `CUSTOMER_FOLLOW_UP_EMAIL=off` to disable it.

## Reliability

* **Asynchronous:** events are written in the business transaction; the e-mail row is created by the orchestrator and sent by the
  delivery worker outside any transaction. A slow or failing mail server never slows or fails a business operation.
* **Retry:** temporary failures (timeouts, 4xx) retry with exponential backoff and jitter (2, 4, 8 ... minutes, up to 6 hours), 8
  attempts for customers. Wrong credentials and rejected recipients fail at once (no pointless retries).
* **Failure tracking:** the row ends `FAILED` with a safe error text and `failureKind`; every attempt is a `delivery_attempts` row;
  the staff member who caused the message is notified (`customer_message.failed`). An administrator can re-queue a failed message.
* **Circuit breaker:** repeated provider failures pause e-mail sending for a minute; Telegram is unaffected (separate breakers).
* **Duplicates:** each message has a unique idempotency key (`email:<event key>`), so a replayed event queues nothing new; each
  e-mail carries a deterministic `Message-ID`, so a resend after a crash is recognisable to mail clients. The delivery worker
  adds three guards against sending one row twice:
  * a row is claimed with `FOR UPDATE SKIP LOCKED`, and right before sending the worker checks that the claim is still its own
    (a batch slower than the 10-minute takeover time never sends a row another pass now owns);
  * only the provider call counts as a send failure: a database error after a successful send never re-queues the message,
    and the `SENT` write is retried;
  * the `SENT` delivery attempt is written first, so a worker that takes over an abandoned row records it as `SENT` instead of
    sending it again.

  What no SMTP client can rule out: the server accepted the message but its reply was lost (a timeout during the final step).
  The message is then retried with the same `Message-ID`; Gmail and most providers recognise it as the same message.
* **Not configured:** while `EMAIL_HOST` is empty, customer e-mails are recorded as `SKIPPED` (`EMAIL_NOT_CONFIGURED`) and never
  sent, so nothing piles up and floods out on the day e-mail is switched on. Rows that were already queued while e-mail worked
  wait if it is switched off, and go out once it is back.
* **Development is always test mode:** when `NODE_ENV` is anything but `production`, e-mail is only enabled together with
  `EMAIL_ALLOWED_RECIPIENTS`. Without an allowlist the API starts with e-mail **disabled** and logs
  `E-mail (SMTP): DISABLED - ... EMAIL_ALLOWED_RECIPIENTS is empty`. There is no override; unrestricted delivery exists only
  in production. The production move to Resend is planned in `docs/email-production-migration.md`.
* **Test mode (`EMAIL_ALLOWED_RECIPIENTS`):** a comma-separated list of addresses. When set, e-mail goes only to those
  addresses (whole address, case-insensitive). Any other customer gets a `SKIPPED` row (`TEST_MODE_RECIPIENT_BLOCKED`) when the
  message is queued, so turning test mode off later never releases a backlog. The address is checked again right before
  sending, and `SmtpProvider.send` refuses a non-listed recipient whatever path called it (staff copies included). At boot
  the API logs `E-mail TEST MODE: e-mail is sent ONLY to N allowed recipient(s)`. Use it whenever you test against a database
  that holds real customers; leave it empty in production.
* **Isolation:** a business operation never waits for e-mail: the event is recorded in its transaction and everything else
  happens later. An e-mail template that cannot be rendered is logged and recorded as `SKIPPED` (`RENDER_FAILED`); the staff
  notifications and Telegram message of the same event still go out. A database error retries the whole event, and the
  idempotency keys make that retry safe.

## Security

* Credentials only come from the environment; they are never logged, returned, or put in error messages.
* Recipient addresses are validated twice (queueing and provider); anything containing CR/LF, commas, angle brackets or spaces is refused.
  Subjects and the sender name are single-lined. Nothing user-controlled reaches a header.
* Templates escape every value, remove e-mail addresses, phone numbers and passport-like numbers from displayed text, and only
  accept display fields (references, amounts, dates). Passwords, passport numbers, a customer's card or bank details and internal notes have no
  field to travel in. Payment reminders show the agency's own bank accounts (CR-004). The recipient address is never stored on the queue row: the worker reads the customer's current address.
* **Preferences:** a customer can switch e-mail off in the portal (My Profile). It is checked when the message is queued and again when
  it is sent. Customers without an address, inactive customers and opted-out customers get a visible `SKIPPED` row, never a send.
* Production TLS: on a plain port the connection must upgrade to TLS before credentials or mail are sent.

## Testing

* Unit: `npx jest src/modules/integrations src/modules/events` (templates, configuration, provider with a fake transport).
* Queue, retry, failure, duplicates, preferences (real PostgreSQL, fake provider): set `BENCH_DATABASE_URL` to a disposable database
  whose name contains `tmp` or `bench`, run `npx prisma migrate deploy` against it, then
  `npx jest --runInBand src/modules/notifications/customer-email`.
* Sandbox inbox (real SMTP to Ethereal, needs internet; never reaches real people): `EMAIL_SANDBOX=1 npx jest src/modules/integrations/email/email-sandbox`.
  Each accepted message gets a preview URL in the Ethereal web inbox.

**Do not enable a real provider in development without approval:** with a real SMTP account configured, customer events send real
e-mail to the customers' stored addresses. Develop against Ethereal, or leave `EMAIL_HOST` empty.
