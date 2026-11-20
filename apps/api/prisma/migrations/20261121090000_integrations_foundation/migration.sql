-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'PAYMENT_REMINDER';

-- AlterTable
ALTER TABLE "domain_events" ADD COLUMN     "correlation_id" UUID,
ADD COLUMN     "schema_version" SMALLINT NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "correlation_id" UUID,
ADD COLUMN     "failure_kind" VARCHAR(30),
ADD COLUMN     "locked_at" TIMESTAMPTZ,
ADD COLUMN     "next_attempt_at" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "user_notifications" ADD COLUMN     "correlation_id" UUID,
ADD COLUMN     "failure_kind" VARCHAR(30);

-- CreateTable
CREATE TABLE "delivery_attempts" (
    "id" UUID NOT NULL,
    "target_type" VARCHAR(30) NOT NULL,
    "target_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "provider" VARCHAR(50) NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "outcome" VARCHAR(20) NOT NULL,
    "error_kind" VARCHAR(30),
    "error_code" VARCHAR(100),
    "provider_message_id" VARCHAR(100),
    "duration_ms" INTEGER,
    "correlation_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "UserNotificationType" NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_telegram_links" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "chat_id" BIGINT,
    "telegram_user_id" BIGINT,
    "token_hash" VARCHAR(64),
    "token_expires_at" TIMESTAMPTZ,
    "linked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "staff_telegram_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbound_webhook_events" (
    "id" UUID NOT NULL,
    "provider" VARCHAR(30) NOT NULL,
    "external_id" VARCHAR(100) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(500),
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ,
    "processed_at" TIMESTAMPTZ,

    CONSTRAINT "inbound_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_delivery_attempts_target" ON "delivery_attempts"("target_type", "target_id", "attempt_no");

-- CreateIndex
CREATE INDEX "idx_delivery_attempts_created" ON "delivery_attempts"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_notification_preferences" ON "notification_preferences"("user_id", "type", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "staff_telegram_links_user_id_key" ON "staff_telegram_links"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_telegram_links_chat_id_key" ON "staff_telegram_links"("chat_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_telegram_links_telegram_user_id_key" ON "staff_telegram_links"("telegram_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_telegram_links_token_hash_key" ON "staff_telegram_links"("token_hash");

-- CreateIndex
CREATE INDEX "idx_inbound_webhook_events_status" ON "inbound_webhook_events"("status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_inbound_webhook_events" ON "inbound_webhook_events"("provider", "external_id");

-- CreateIndex
CREATE INDEX "idx_notifications_delivery" ON "notifications"("status", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_telegram_links" ADD CONSTRAINT "staff_telegram_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Integrity rules Prisma cannot express.
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_outcome_valid" CHECK ("outcome" IN ('SENT', 'RETRY', 'FAILED', 'SKIPPED'));
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_attempt_no_positive" CHECK ("attempt_no" >= 1);
-- In-app is always on: only external channels can be opted into.
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_external_only" CHECK ("channel" <> 'IN_APP');
ALTER TABLE "inbound_webhook_events" ADD CONSTRAINT "inbound_webhook_events_status_valid" CHECK ("status" IN ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED'));
