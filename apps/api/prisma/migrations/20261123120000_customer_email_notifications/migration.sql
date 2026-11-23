-- New customer-facing message types (e-mail templates for events that had no Telegram message)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WELCOME';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'INQUIRY_CONFIRMATION';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SALE_CONFIRMATION';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SUPPORT_CONFIRMATION';

-- The customer outbound queue now carries e-mail as well as Telegram
ALTER TABLE "notifications"
  ADD COLUMN "channel" "NotificationChannel" NOT NULL DEFAULT 'TELEGRAM',
  ADD COLUMN "subject" VARCHAR(200),
  ADD COLUMN "email_template" VARCHAR(50),
  ADD COLUMN "email_data" JSONB;

-- Customer e-mail preference
ALTER TABLE "customers" ADD COLUMN "email_opt_out" BOOLEAN NOT NULL DEFAULT false;
