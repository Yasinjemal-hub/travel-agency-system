-- Sales Management (SAL-01, SAL-06, SAL-10): subtotal / discount / tax breakdown, sale date, notes,
-- cancellation details and an optimistic-concurrency version.
--
-- amount_due keeps its SRS name and becomes the TOTAL amount due:
--   amount_due = subtotal + service_fee - discount + tax_amount   (enforced below)
-- Until now the total was amount_due + service_fee, so existing rows are converted, not lost:
--   subtotal := old amount_due, amount_due := old amount_due + service_fee.

-- 1. Columns (subtotal starts nullable so existing rows can be backfilled)
ALTER TABLE "sales" ADD COLUMN     "cancellation_reason" VARCHAR(500),
ADD COLUMN     "cancelled_at" TIMESTAMPTZ,
ADD COLUMN     "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "discount_reason" VARCHAR(500),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "sale_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "subtotal" DECIMAL(12,2),
ADD COLUMN     "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- 2. Backfill existing rows
UPDATE "sales"
SET "subtotal"   = "amount_due",
    "amount_due" = "amount_due" + "service_fee",
    "sale_date"  = ("created_at" AT TIME ZONE 'Africa/Addis_Ababa')::DATE,
    "cancelled_at" = CASE WHEN "ticket_status" = 'CANCELLED' THEN "updated_at" END;

ALTER TABLE "sales" ALTER COLUMN "subtotal" SET NOT NULL;

-- 3. Index for the status filter
CREATE INDEX "idx_sales_status_created" ON "sales"("ticket_status", "created_at");

-- 4. The database refuses inconsistent money, whatever the application does
ALTER TABLE "sales"
    ADD CONSTRAINT "chk_sales_breakdown" CHECK (
        "subtotal" >= 0 AND "discount" >= 0 AND "tax_amount" >= 0
        AND "tax_rate" >= 0 AND "tax_rate" <= 100
        AND "discount" <= "subtotal" + "service_fee"),
    ADD CONSTRAINT "chk_sales_total" CHECK ("amount_due" = "subtotal" + "service_fee" - "discount" + "tax_amount"),
    ADD CONSTRAINT "chk_sales_discount_reason" CHECK ("discount" = 0 OR "discount_reason" IS NOT NULL),
    ADD CONSTRAINT "chk_sales_cancelled_at" CHECK ("ticket_status" <> 'CANCELLED' OR "cancelled_at" IS NOT NULL),
    ADD CONSTRAINT "chk_sales_version" CHECK ("version" >= 1);
