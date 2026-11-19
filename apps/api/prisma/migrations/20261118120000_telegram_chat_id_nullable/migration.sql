-- A staff-issued link code exists before the customer has a chat, so chat_id must be nullable.
-- The unique index on chat_id stays (PostgreSQL allows many NULLs).
ALTER TABLE "telegram_chats" ALTER COLUMN "chat_id" DROP NOT NULL;
