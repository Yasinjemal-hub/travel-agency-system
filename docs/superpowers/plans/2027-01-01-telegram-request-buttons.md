# Telegram request buttons: implementation plan

**Goal:** every question of the bot's flight request can be answered with a button; destinations come from `airports`.

**Architecture:** `flight-request.ts` stays pure (steps, keyboards, parsing, texts). `request-places.ts` reads airports.
`telegram-update.handler.ts` joins them. Paging and months edit the buttons of the same message.

**Spec:** `docs/superpowers/specs/2027-01-01-telegram-request-buttons-design.md`

## Global constraints

- No database migration. Button data at most 64 bytes, at most 100 buttons in a message.
- Tests use a disposable database and a fake Telegram; never the real bot.
- Nothing is committed until the user asks.

## Decisions

- Answers are stored with their label (`From: Dubai (DXB)`), so staff text is the joined answers, and answers from before
  this change (no `From: ` at the start) are recognised and sent on with their old labels.
- Every button names request and question, e.g. `req:<id>:to:DXB`, `req:<id>:depart:20270315`; people stay `req:<id>:2`.
- Typed text that is exactly one airport's code or city is taken at once; other matches become buttons plus "Keep what I wrote".

## Review focus (each has a test)

1. A button of an answered question is tapped again: nothing changes, a short note is shown.
2. An airport is switched off after its button was sent: not accepted, the question is asked again.
3. The departure city is typed as the destination: refused.
4. A date that became past, or a typed past date / return before departure: refused.
5. A request begun before the update: reaches staff with the right labels.

## Tasks

- [ ] 1. `flight-request.ts` with `flight-request.spec.ts`: steps, calendar, parsing, texts, limits.
- [ ] 2. `request-places.ts` and the handler, with the bot tests in `srs-compliance.e2e.spec.ts`.
- [ ] 3. Type check, lint, all Telegram tests and the whole API suite on the disposable database.
