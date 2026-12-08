-- TPL-01..05 / TG-05 / SAL-07: messages rendered from editable templates, settings-driven notifications.

-- A payment receipt is its own message type: THANK_YOU is reserved for the ticket-issued thank-you (TG-05).
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PAYMENT_RECEIPT';

-- How Telegram must parse the stored body: TEXT (plain, legacy and hard-coded fallbacks) or HTML (rendered templates,
-- where every substituted value was HTML-escaped). TPL-05.
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "parse_mode" VARCHAR(10) NOT NULL DEFAULT 'TEXT';

-- Existing payment receipts are moved to PAYMENT_RECEIPT by the NEXT migration: PostgreSQL refuses to use an enum
-- value in the same transaction that added it.
