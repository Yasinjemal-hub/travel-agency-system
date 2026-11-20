-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserNotificationType" ADD VALUE 'PAYMENT_OVERDUE';
ALTER TYPE "UserNotificationType" ADD VALUE 'CUSTOMER_MESSAGE_FAILED';

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "payment_due_date" DATE;

-- CreateTable
CREATE TABLE "payment_reminders" (
    "id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "sequence" SMALLINT NOT NULL,
    "due_date" DATE NOT NULL,
    "remind_on" DATE NOT NULL,
    "outstanding" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED',
    "skip_reason" VARCHAR(50),
    "notification_key" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_payment_reminders_sale" ON "payment_reminders"("sale_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_payment_reminders_sale_sequence" ON "payment_reminders"("sale_id", "sequence");

-- CreateIndex
CREATE INDEX "idx_sales_payment_due" ON "sales"("payment_due_date");

-- AddForeignKey
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Integrity rules Prisma cannot express.
ALTER TABLE "sales" ADD CONSTRAINT "sales_payment_due_not_before_sale" CHECK ("payment_due_date" IS NULL OR "payment_due_date" >= "sale_date");
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_sequence_range" CHECK ("sequence" BETWEEN 1 AND 3);
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_status_valid" CHECK ("status" IN ('SCHEDULED', 'SKIPPED'));
