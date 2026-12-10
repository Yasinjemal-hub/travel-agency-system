-- SRS compliance: SUP-03 / SUP-05 (case states, escalation), TG-07 (broadcasts), and the report indexes that schema.prisma
-- declared but no migration ever created. Additive: no data is removed.

-- AlterEnum
ALTER TYPE "CaseStatus" ADD VALUE IF NOT EXISTS 'ASSIGNED' AFTER 'OPEN';

-- AlterTable
ALTER TABLE "conversation_assignments" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "conversations" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "customer_refresh_tokens" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messages" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "support_cases" ADD COLUMN     "escalated_at" TIMESTAMPTZ,
ADD COLUMN     "escalated_by" UUID,
ADD COLUMN     "escalation_reason" VARCHAR(1000);

-- AlterTable
ALTER TABLE "telegram_chats" ADD COLUMN     "broadcast_opt_out" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "telegram_registration_tokens" ALTER COLUMN "id" DROP DEFAULT;

-- CreateTable
CREATE TABLE "broadcasts" (
    "id" UUID NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "body" TEXT NOT NULL,
    "parse_mode" VARCHAR(10) NOT NULL DEFAULT 'HTML',
    "audience" JSONB NOT NULL,
    "recipient_count" INTEGER NOT NULL,
    "queued_count" INTEGER NOT NULL,
    "no_chat_count" INTEGER NOT NULL,
    "opted_out_count" INTEGER NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "broadcasts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_broadcasts_created" ON "broadcasts"("created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_audit_logs_action_created" ON "audit_logs"("action", "at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_inquiries_created_at" ON "inquiries"("created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_inquiries_status_created" ON "inquiries"("status", "created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_notifications_broadcast" ON "notifications"("broadcast_id", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_notifications_created" ON "notifications"("created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_notifications_related" ON "notifications"("related_type", "related_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_payments_paid_at" ON "payments"("paid_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_payments_currency_status" ON "payments"("currency", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_sales_sale_date" ON "sales"("sale_date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_sales_agent_sale_date" ON "sales"("sales_agent_id", "sale_date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_sales_status_sale_date" ON "sales"("ticket_status", "sale_date");

-- RenameForeignKey
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'telegram_registration_tokens_customer_fkey') THEN
    ALTER TABLE "telegram_registration_tokens" RENAME CONSTRAINT "telegram_registration_tokens_customer_fkey" TO "telegram_registration_tokens_consumed_by_customer_id_fkey";
  END IF;
END $$;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_broadcast_id_fkey" FOREIGN KEY ("broadcast_id") REFERENCES "broadcasts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

