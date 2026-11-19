-- Telegram Chat Management: verified ownership, Telegram user id, profile, active flag.

ALTER TABLE "telegram_chats"
  ADD COLUMN "telegram_user_id" BIGINT,
  ADD COLUMN "last_name"        VARCHAR(255),
  ADD COLUMN "is_verified"      BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "is_active"        BOOLEAN NOT NULL DEFAULT true;

-- Backfill from the legacy model: a row with a chat id and an active/blocked status was linked through the bot.
-- In a private chat the Telegram user id equals the chat id.
UPDATE "telegram_chats"
   SET "is_verified"      = ("chat_id" IS NOT NULL AND "linked_at" IS NOT NULL),
       "is_active"        = ("status" = 'active' OR "status" = 'pending'),
       "telegram_user_id" = CASE WHEN "chat_id" IS NOT NULL AND "chat_id" > 0 THEN "chat_id" END;

CREATE UNIQUE INDEX "telegram_chats_telegram_user_id_key" ON "telegram_chats"("telegram_user_id");

-- Business rule: a customer has at most ONE verified Telegram account (unlink it before linking another).
CREATE UNIQUE INDEX "uq_telegram_chats_one_verified_per_customer"
  ON "telegram_chats"("customer_id")
  WHERE "is_verified" AND "customer_id" IS NOT NULL;

-- A verified chat must have a chat id (legacy rows may lack a Telegram user id; new ones always have both).
ALTER TABLE "telegram_chats"
  ADD CONSTRAINT "chk_telegram_chats_verified_has_chat"
  CHECK (NOT "is_verified" OR "chat_id" IS NOT NULL);
