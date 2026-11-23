# Production e-mail: migration plan (Gmail development setup → Resend)

**Status: plan only. Nothing here is active.** Development keeps using Gmail SMTP in test mode
(`EMAIL_ALLOWED_RECIPIENTS`). Production e-mail is switched on only when every step below is done and checked.

No code change is needed: the application speaks SMTP, and Resend offers an SMTP relay. The move is DNS, a Resend
account and environment variables.

## 1. Why move, and why Resend

| | Gmail (today, development) | Resend (production) |
|---|---|---|
| Sender | the developer's personal address | `no-reply@<your-domain>` on the agency's own domain |
| Volume | about 500 messages a day | free tier about 3,000 a month (100 a day), paid plans beyond |
| Deliverability | personal-address mail is filtered as spam more often | authenticated domain (SPF, DKIM, DMARC), managed reputation |
| Suitable for customers | no | yes |

Amazon SES is the cheaper alternative at high volume but needs more setup (sandbox exit, IAM). Resend fits the
agency's volume and is the recommendation in `docs/email-integration.md`.

## 2. Before you start

- Access to the DNS settings of the agency's domain (registrar or DNS host).
- A decision on the sending address, for example `no-reply@<your-domain>`. Replies from customers should go to a
  mailbox someone reads: set it as the reply-to later if needed (not supported by the code yet, see section 9).
- A password manager or secret store for the API key. **The key never goes into git, `.env.example`, tickets or chat.**

## 3. Create the Resend account and add the domain

1. Create the account at resend.com with an agency-owned address (not a personal one).
2. **Domains → Add domain**, enter `<your-domain>` and choose the region closest to the customers.
3. Resend now shows the exact DNS records to create. **Copy them from the dashboard; do not type them from this
   document or from memory.** They are, by type:

| Purpose | Type | Name (host) | Value |
|---|---|---|---|
| DKIM (signs every message) | TXT | as shown by Resend (a `..._domainkey` name) | the public key shown by Resend |
| SPF (allows Resend to send) | TXT | as shown by Resend (often a sending subdomain) | the `v=spf1 ...` value shown by Resend |
| Bounce / return path | MX | as shown by Resend | as shown by Resend, with the priority shown |
| DMARC (policy, you write it) | TXT | `_dmarc.<your-domain>` | see step 4 |

If the domain already has an SPF record at the same name, **merge** the include into it: a name may have only one
`v=spf1` record.

## 4. DMARC: start gentle, then tighten

Create `_dmarc.<your-domain>` (TXT) in three stages, a few weeks apart, watching the reports in between:

| Stage | Value | Effect |
|---|---|---|
| 1. Monitor (at go-live) | `v=DMARC1; p=none; rua=mailto:<reports-address>` | nothing is blocked; you receive reports |
| 2. Quarantine | `v=DMARC1; p=quarantine; pct=100; rua=mailto:<reports-address>` | failing mail goes to spam |
| 3. Reject | `v=DMARC1; p=reject; rua=mailto:<reports-address>` | failing mail is refused |

Move to the next stage only when the reports show that all legitimate mail (this application and any other service
sending as the domain, such as the office mailboxes) passes SPF or DKIM aligned with the domain.

## 5. Verify the DNS

DNS changes can take from minutes to 48 hours. Check each record from the command line, then press **Verify** in
Resend; continue only when Resend shows the domain as verified.

```
nslookup -type=TXT <dkim-name-from-resend>
nslookup -type=TXT <spf-name-from-resend>
nslookup -type=MX  <mx-name-from-resend>
nslookup -type=TXT _dmarc.<your-domain>
```

## 6. API key

**API Keys → Create**, permission *Sending access*, restricted to `<your-domain>`. Store it in the secret store of the
production server. Rotate it if it is ever exposed, and at least yearly.

## 7. Production configuration

Set on the production server only (never in a committed file):

```
NODE_ENV=production
EMAIL_PROVIDER=smtp
EMAIL_HOST=smtp.resend.com
EMAIL_PORT=465
EMAIL_SECURE=true
EMAIL_USERNAME=resend
EMAIL_PASSWORD=<the Resend API key from the secret store>
EMAIL_FROM=no-reply@<your-domain>
EMAIL_FROM_NAME=Sky Link Travel Agency
EMAIL_ALLOWED_RECIPIENTS=          (empty: normal delivery; production is the only place this is allowed)
PORTAL_BASE_URL=https://<portal-domain>
```

What the application already enforces:

- In production a half-configured e-mail setup **stops the API from booting** (it never silently drops mail).
- **Outside production** (`NODE_ENV` anything but `production`) e-mail is sent only to `EMAIL_ALLOWED_RECIPIENTS`;
  without an allowlist e-mail is disabled. A **staging** server therefore needs its own allowlist (team addresses
  only) even when it uses Resend.
- On port 465 TLS is used from the first byte; on a plain port the production transport requires STARTTLS before any
  credentials are sent.

## 8. Cut-over

1. **Staging first:** same Resend settings, `NODE_ENV` not `production`, `EMAIL_ALLOWED_RECIPIENTS=<team addresses>`.
   Trigger each customer e-mail (welcome, inquiry confirmation, sale confirmation, payment confirmation and reminder,
   support confirmation and update, inquiry follow-up) and check in the received message headers that
   `spf=pass`, `dkim=pass` and `dmarc=pass`. Optionally score one message with a tool such as mail-tester.
2. Check that nothing old is waiting: `notifications` rows with `channel = 'EMAIL'` and `status = 'QUEUED'` should be
   none, or only ones you intend to send.
3. Deploy the production configuration, restart, and check the startup log: `E-mail enabled: normal delivery to every
   recipient` (production) and no e-mail configuration problems.
4. Send one real welcome e-mail to an agency-owned customer record and confirm delivery and headers.
5. Watch for the first days: Resend dashboard (deliveries, bounces, complaints), and in the application
   `delivery_attempts` with outcome `FAILED`/`RETRY` and staff `CUSTOMER_MESSAGE_FAILED` notifications.

## 9. Rollback

- **Stop sending immediately:** `EMAIL_PROVIDER=off` and restart. While off, new customer e-mails are recorded as
  `SKIPPED` (`EMAIL_NOT_CONFIGURED`) and are **not** sent later, so messages created during the rollback window are
  not delivered by e-mail (Telegram and in-app are unaffected). Rows already queued wait and go out when e-mail is on
  again.
- **Back to the previous provider:** restore the previous `EMAIL_*` values and restart; DNS records can stay.
- Keep DMARC at `p=none` until the rollback window has passed.

## 10. Known gaps before or soon after go-live

- **Bounces and complaints are not processed.** Resend reports them (dashboard, webhooks), but the application does
  not yet consume them, so an address that hard-bounces is retried on the next message. Recommended: a webhook
  endpoint that sets the customer's `emailOptOut` (or a new `emailBouncedAt`) on hard bounce or complaint.
- **No reply-to address.** Customer replies to `no-reply@` are lost; add a configurable `EMAIL_REPLY_TO` if replies
  should reach the agency.
- **Transactional only.** All current templates are transactional. Before any marketing or broadcast e-mail, add an
  unsubscribe link and the `List-Unsubscribe` header.
- **Rate limit.** The free tier allows about 100 e-mails a day; check the expected daily volume (reminders,
  follow-ups) against the plan before go-live.
- **Secrets:** the Gmail App Password used in development should be revoked in the Google account once it is no
  longer needed.
