-- "New flight request" in the bot: the answers given so far, one open request per chat. Removed when it is sent or cancelled.
CREATE TABLE "telegram_requests" (
  "id" UUID NOT NULL,
  "chat_id" BIGINT NOT NULL,
  "answers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "last_message_id" BIGINT NOT NULL,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "telegram_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "telegram_requests_chat_id_key" ON "telegram_requests"("chat_id");
