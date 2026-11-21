# Telegram bot: setup and test report (Phase 4.4)

## 1. What exists

| Area | Where | Notes |
|---|---|---|
| Config + startup validation | `integrations/common/integrations.config.ts` | Zod-validated at boot; production refuses a half-configured integration; messages never contain the token or secret |
| Bot API client | `integrations/telegram/telegram-api.ts` | Timeout on every call; every failure becomes a classified `ProviderError`; the token-bearing URL never reaches a log or error |
| Provider | `integrations/telegram/telegram.provider.ts` | Registers itself in `ProviderRegistry`; returns the provider message id; business services never call Telegram |
| Templates (new) | `integrations/telegram/telegram-templates.ts` | 13 templates, HTML escaping, money and date formatting, personal-data and passport-number filter |
| Linking | `common/staff-telegram-link.service.ts`, `telegram-chats/` | One-time hashed tokens with expiry; the bot proves ownership from the chat itself; a Telegram username is never trusted |
| Webhook | `telegram/telegram-webhook.controller.ts` | `X-Telegram-Bot-Api-Secret-Token` checked in constant time; fails closed |
| Update de-duplication | `telegram/inbound-webhook.service.ts` | Update ids stored under a unique key; processed after the HTTP reply |
| Delivery | `notifications/` | Event -> notification row (outbox) -> queue -> Telegram provider -> result and attempt history on the row |

Staff Telegram copies now use the templates (`StaffChannelAdapter`): bold headline, icon, escaped body, `parse_mode=HTML`.
Customer messages stay plain text on purpose (the approved set in `events/customer-messages.rules.ts`).

## 2. Setup

1. In Telegram, open **@BotFather**, send `/newbot`, and copy the token. **Use a dedicated test bot for development.**
2. Put the settings in `.env` (never commit it; `.env.example` has placeholders only):
   ```
   TELEGRAM_BOT_TOKEN=<from BotFather>
   TELEGRAM_BOT_USERNAME=<bot username without @>
   TELEGRAM_MODE=polling            # local development; production: webhook
   # production only:
   TELEGRAM_WEBHOOK_SECRET=<16-256 chars, A-Z a-z 0-9 _ ->     # e.g. openssl rand -hex 32
   TELEGRAM_WEBHOOK_URL=https://<your-domain>/api/v1/integrations/telegram/webhook   # https is required
   ```
   `TELEGRAM_MODE` is never implied by the token: the default is `off`.
3. Start the API. Startup fails with the name of the bad setting if anything is invalid. `GET /integrations/status` (permission area `INTEGRATIONS`) shows whether Telegram is connected.
4. **Link a staff account:** in the app open notification settings, start "Link Telegram", and open the deep link on your own test Telegram account. Press Start.
5. **Link a customer:** staff issue the customer's one-time link; the customer opens it and presses Start. Use a test account only.
6. Turn on Telegram for the notification types you want (`PATCH /notifications/preferences`).
7. Optional queue: set `REDIS_URL` to deliver through BullMQ (see the Phase 4.3 row in `architecture/phase-4-integrations.md`).

Production: the webhook needs a public HTTPS URL. The API registers it with `setWebhook` including the secret token and only the `message` and `my_chat_member` update types.

## 3. Test report

Run on 2026-11-21 (Windows, Node 24, unit tests; no database, no Telegram network access).

| Suite | Result |
|---|---|
| `telegram-templates.spec.ts` (new) | pass, 5 |
| `telegram-api.spec.ts` | pass |
| `telegram-update.handler.spec.ts` | pass |
| All three Telegram suites together | **53 passed, 0 failed** |
| `notifications.engine.spec.ts` | 21 passed (Phase 4.3) |
| `tsc --noEmit` and `nest build` | clean / succeeded |

Coverage against the spec:

| Required test | Covered by |
|---|---|
| Successful message, provider id returned | `telegram-api.spec` ("sends the title and body; the provider message id comes back as a string") |
| Invalid chat ID | provider refuses a bad id without calling Telegram; Telegram "chat not found" maps to `RECIPIENT_UNREACHABLE` |
| Invalid token | 401/404 map to `PERMANENT`; config rejects a malformed token; the token never appears in errors |
| Blocked bot | 403 maps to `RECIPIENT_UNREACHABLE`: failed at once, no retry, chat marked blocked, staff told (`phase4.e2e.spec`) |
| Rate limits, timeouts, 5xx | 429 gives `RATE_LIMITED` with `retry_after`; timeout, network failure and 5xx give `TRANSIENT` (retried with backoff) |
| Webhook secret verification | `phase4.e2e.spec` "refuses a missing / wrong secret with 403 and stores nothing" and "fails closed" |
| Duplicate updates | `phase4.e2e.spec` "inbound updates are stored first, de-duplicated, then processed" |
| Retry behavior | delivery policy and engine specs: transient errors retry with backoff, permanent ones do not, a failed row can be retried by an administrator |
| Message formatting | `telegram-templates.spec` (escaping, currency, dates, sensitive data, length) |
| Account linking | handler spec and `phase4.e2e.spec` (hashed one-time token, expiry, single use, duplicate association refused) |
| Unauthorized access | webhook 403, preferences only for the signed-in user, retry endpoint administrators only |

## 4. What has NOT been run

- The full `jest` suite was not run in one go (it is memory-heavy here); only the notification, queue and Telegram suites were run.
- **No message was sent to a real Telegram bot.** Sending needs your explicit approval and a test-bot token, so the "test bot receives notifications" criterion is not yet demonstrated end to end.
- The DB-backed e2e suites (`phase4.e2e.spec.ts`, `notifications.e2e.spec.ts`) were not run in this session (no database was available); their results above are from reading the tests, not from a run.
- The BullMQ path was tested with a fake queue, not a live Redis.

Manual live checklist (test bot and your own Telegram account only):
1. `TELEGRAM_MODE=polling`, valid test token; `GET /integrations/status` shows connected.
2. Link your staff account; the bot answers "Done. This chat is now linked...".
3. Enable Telegram for `NEW_SALE`; create a sale; the bot sends the formatted message; the row is `SENT` with a provider message id.
4. Block the bot in Telegram, create another sale; the row goes `FAILED` (`RECIPIENT_UNREACHABLE`) with no retry.
5. Set a wrong token; startup validation or `/integrations/status` reports it without printing the token.
6. Webhook mode: `curl -X POST <url>` without the secret header returns 403; with it, 200; sending the same `update_id` twice stores one row.
