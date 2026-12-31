-- A photo or file somebody sent to the bot. Only Telegram's reference is kept; the content is fetched when staff open it.
CREATE TABLE "telegram_files" (
  "id" UUID NOT NULL,
  "incoming_message_id" UUID NOT NULL,
  "message_id" UUID,
  "file_id" VARCHAR(255) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "file_name" VARCHAR(255) NOT NULL,
  "size_bytes" INTEGER,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "telegram_files_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "telegram_files_incoming_message_id_key" ON "telegram_files"("incoming_message_id");
CREATE UNIQUE INDEX "telegram_files_message_id_key" ON "telegram_files"("message_id");
ALTER TABLE "telegram_files" ADD CONSTRAINT "telegram_files_incoming_message_id_fkey" FOREIGN KEY ("incoming_message_id") REFERENCES "incoming_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "telegram_files" ADD CONSTRAINT "telegram_files_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
