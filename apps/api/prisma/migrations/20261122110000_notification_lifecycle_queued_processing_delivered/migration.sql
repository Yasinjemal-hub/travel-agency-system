-- Lifecycle: PENDING -> QUEUED -> PROCESSING -> SENT (accepted by provider) -> DELIVERED (only on provider evidence).
-- SENDING is renamed (existing rows keep their meaning); QUEUED and DELIVERED are new.
ALTER TYPE "UserNotificationStatus" RENAME VALUE 'SENDING' TO 'PROCESSING';
ALTER TYPE "UserNotificationStatus" ADD VALUE IF NOT EXISTS 'QUEUED' BEFORE 'PROCESSING';
ALTER TYPE "UserNotificationStatus" ADD VALUE IF NOT EXISTS 'DELIVERED' AFTER 'SENT';
ALTER TABLE "user_notifications" ADD COLUMN IF NOT EXISTS "delivered_at" TIMESTAMPTZ;
