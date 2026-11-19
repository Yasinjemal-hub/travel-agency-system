-- Notification Management: staff notifications (in-app + external delivery tracking).

CREATE TYPE "UserNotificationType" AS ENUM (
  'NEW_CUSTOMER', 'NEW_INQUIRY', 'INQUIRY_ASSIGNED', 'INQUIRY_FOLLOW_UP', 'INQUIRY_CONVERTED',
  'NEW_SALE', 'PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'REFUND_ISSUED',
  'SUPPORT_CASE_CREATED', 'SUPPORT_CASE_ASSIGNED', 'SUPPORT_CASE_RESOLVED'
);
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'TELEGRAM', 'EMAIL');
CREATE TYPE "UserNotificationStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED');

CREATE TABLE "user_notifications" (
    "id"              UUID NOT NULL,
    "user_id"         UUID NOT NULL,
    "customer_id"     UUID,
    "type"            "UserNotificationType" NOT NULL,
    "title"           VARCHAR(200) NOT NULL,
    "message"         VARCHAR(1000) NOT NULL,
    "channel"         "NotificationChannel" NOT NULL DEFAULT 'IN_APP',
    "status"          "UserNotificationStatus" NOT NULL DEFAULT 'PENDING',
    "read_at"         TIMESTAMPTZ,
    "archived_at"     TIMESTAMPTZ,
    "event_key"       VARCHAR(200) NOT NULL,
    "related_type"    VARCHAR(50),
    "related_id"      VARCHAR(64),
    "attempts"        INTEGER NOT NULL DEFAULT 0,
    "last_error"      VARCHAR(500),
    "next_attempt_at" TIMESTAMPTZ,
    "sent_at"         TIMESTAMPTZ,
    "created_at"      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"      TIMESTAMPTZ NOT NULL,
    CONSTRAINT "user_notifications_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "user_notifications"
  ADD CONSTRAINT "user_notifications_user_id_fkey"     FOREIGN KEY ("user_id")     REFERENCES "users"("id")     ON DELETE CASCADE  ON UPDATE CASCADE,
  ADD CONSTRAINT "user_notifications_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "chk_user_notifications_attempts"     CHECK ("attempts" >= 0),
  -- in-app rows are never "delivered" by a worker: they are SENT from creation
  ADD CONSTRAINT "chk_user_notifications_in_app_sent"  CHECK ("channel" <> 'IN_APP' OR "status" = 'SENT');

-- Reprocessing the same business event can never notify the same user on the same channel twice.
CREATE UNIQUE INDEX "uq_user_notifications_event" ON "user_notifications"("event_key", "user_id", "channel");
CREATE INDEX "idx_user_notifications_inbox"    ON "user_notifications"("user_id", "archived_at", "created_at" DESC);
CREATE INDEX "idx_user_notifications_unread"   ON "user_notifications"("user_id", "read_at");
CREATE INDEX "idx_user_notifications_type"     ON "user_notifications"("type", "created_at");
CREATE INDEX "idx_user_notifications_delivery" ON "user_notifications"("status", "next_attempt_at");
