-- CR-002: people who wrote to the bot before staff linked them to a customer. Additive: no existing table changes.
-- Kept apart from telegram_chats, where a row means "this account belongs to a customer (or has a link waiting)".
CREATE TABLE "telegram_contacts" (
    "id" UUID NOT NULL,
    "telegram_user_id" BIGINT NOT NULL,
    "chat_id" BIGINT NOT NULL,
    "username" VARCHAR(255),
    "first_name" VARCHAR(255),
    "last_name" VARCHAR(255),
    "phone" VARCHAR(20),
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "telegram_contacts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "telegram_contacts_telegram_user_id_key" ON "telegram_contacts"("telegram_user_id");
CREATE UNIQUE INDEX "telegram_contacts_chat_id_key" ON "telegram_contacts"("chat_id");
CREATE INDEX "idx_telegram_contacts_last_seen" ON "telegram_contacts"("last_seen_at");

-- The messages of one chat, before and after it is linked.
CREATE INDEX "idx_incoming_messages_chat_received" ON "incoming_messages"("chat_id", "received_at");
