-- Additive only. A staff notification can be CANCELLED (withdrawn before sending) and keeps the provider's message id.
ALTER TYPE "UserNotificationStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
ALTER TABLE "user_notifications" ADD COLUMN IF NOT EXISTS "provider_message_id" VARCHAR(255);
