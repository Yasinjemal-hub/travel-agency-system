-- Payment Management (Task 5, SAL-03 / SAL-04).
-- Extends the existing `payments` table; hand-written because Prisma cannot express the trigger,
-- the CHECK constraints or the partial unique index.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. PAY-YYYY-nnnnn payment references (same gap-free counter as INQ / SAL / SUP).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION next_reference(p_prefix TEXT, p_year INTEGER DEFAULT NULL) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_year INTEGER := COALESCE(p_year, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Africa/Addis_Ababa'))::INTEGER);
    v_next INTEGER;
BEGIN
    IF p_prefix NOT IN ('INQ', 'SAL', 'SUP', 'PAY') THEN
        RAISE EXCEPTION 'Unknown reference prefix: %', p_prefix USING ERRCODE = '22023';
    END IF;

    INSERT INTO reference_counters (prefix, year, last_value)
    VALUES (p_prefix, v_year, 1)
    ON CONFLICT (prefix, year) DO UPDATE SET last_value = reference_counters.last_value + 1
    RETURNING last_value INTO v_next;

    RETURN p_prefix || '-' || v_year || '-' || lpad(v_next::TEXT, 5, '0');
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Columns. Rows that already exist were recorded payments: they become CONFIRMED.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED', 'CANCELLED', 'REFUNDED');

ALTER TABLE "payments"
    ADD COLUMN "payment_reference" VARCHAR(20),
    ADD COLUMN "status"            "PaymentStatus" NOT NULL DEFAULT 'CONFIRMED',
    ADD COLUMN "confirmed_at"      TIMESTAMPTZ,
    ADD COLUMN "confirmed_by"      UUID,
    ADD COLUMN "status_reason"     VARCHAR(500),
    ADD COLUMN "refund_of_id"      UUID;

-- the guard trigger does not exist yet, so legacy rows can be completed freely
UPDATE "payments" SET "reference_no" = upper(btrim("reference_no")) WHERE "reference_no" IS NOT NULL;
UPDATE "payments" SET "reference_no" = NULL WHERE "reference_no" = '';
UPDATE "payments" SET "method" = upper("method");
UPDATE "payments" SET "confirmed_at" = "paid_at", "confirmed_by" = "received_by";
UPDATE "payments" SET "status_reason" = 'Legacy refund entry' WHERE "is_refund" AND "status_reason" IS NULL;

DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT "id" FROM "payments" ORDER BY "created_at", "id" LOOP
        UPDATE "payments" SET "payment_reference" = next_reference('PAY') WHERE "id" = r."id";
    END LOOP;
END;
$$;

ALTER TABLE "payments" ALTER COLUMN "payment_reference" SET NOT NULL;
ALTER TABLE "payments" ALTER COLUMN "status" SET DEFAULT 'PENDING';

CREATE UNIQUE INDEX "payments_payment_reference_key" ON "payments"("payment_reference");
CREATE INDEX "idx_payments_status_paid" ON "payments"("status", "paid_at");
CREATE INDEX "idx_payments_refund_of"   ON "payments"("refund_of_id");

ALTER TABLE "payments"
    ADD CONSTRAINT "payments_confirmed_by_fkey" FOREIGN KEY ("confirmed_by")
    REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "payments_refund_of_id_fkey" FOREIGN KEY ("refund_of_id")
    REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Rules the database itself enforces, whatever the application does.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE "payments" DROP CONSTRAINT "chk_payments_method";
ALTER TABLE "payments"
    ADD CONSTRAINT "chk_payments_method" CHECK ("method" IN ('CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CARD', 'OTHER')),
    -- a refund row points at the payment it reverses, and only refund rows do
    ADD CONSTRAINT "chk_payments_refund_link" CHECK (("refund_of_id" IS NOT NULL) = "is_refund"),
    -- a refund is a completed, explained, one-way entry
    ADD CONSTRAINT "chk_payments_refund_state" CHECK (NOT "is_refund" OR ("status" = 'CONFIRMED' AND "status_reason" IS NOT NULL)),
    -- confirmed (and later refunded) payments say when; payments that never completed do not
    ADD CONSTRAINT "chk_payments_confirmed" CHECK (("status" IN ('CONFIRMED', 'REFUNDED')) = ("confirmed_at" IS NOT NULL)),
    ADD CONSTRAINT "chk_payments_status_reason" CHECK ("status" NOT IN ('FAILED', 'CANCELLED') OR "status_reason" IS NOT NULL),
    ADD CONSTRAINT "chk_payments_txn_ref" CHECK ("reference_no" IS NULL OR ("reference_no" <> '' AND "reference_no" = upper(btrim("reference_no"))));

-- A transaction reference identifies one real-world transaction: it cannot be recorded twice.
-- (A FAILED or CANCELLED attempt does not hold its reference.) This index, not application code,
-- is what stops two concurrent requests from recording the same transaction.
CREATE UNIQUE INDEX "uq_payments_transaction_ref" ON "payments"("reference_no")
    WHERE "reference_no" IS NOT NULL AND "status" NOT IN ('FAILED', 'CANCELLED');

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Append-only ledger. Money columns never change, rows are never deleted, and a status only
--    moves along PENDING -> CONFIRMED | FAILED | CANCELLED and CONFIRMED -> REFUNDED.
--    Corrections are new rows (refunds), never edits.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION payments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        -- escape hatch for disposable test databases only: SET LOCAL app.allow_payment_delete = 'on'
        IF current_setting('app.allow_payment_delete', true) = 'on' THEN
            RETURN OLD;
        END IF;
        RAISE EXCEPTION 'Payments cannot be deleted; record a refund instead' USING ERRCODE = '23000';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference
       OR NEW.sale_id IS DISTINCT FROM OLD.sale_id
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.method IS DISTINCT FROM OLD.method
       OR NEW.channel IS DISTINCT FROM OLD.channel
       OR NEW.reference_no IS DISTINCT FROM OLD.reference_no
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
       OR NEW.received_by IS DISTINCT FROM OLD.received_by
       OR NEW.note IS DISTINCT FROM OLD.note
       OR NEW.is_refund IS DISTINCT FROM OLD.is_refund
       OR NEW.refund_of_id IS DISTINCT FROM OLD.refund_of_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'Payment % is immutable; record a refund or adjustment instead', OLD.payment_reference
            USING ERRCODE = '23000';
    END IF;

    IF OLD.confirmed_at IS NOT NULL AND (NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at OR NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by) THEN
        RAISE EXCEPTION 'The confirmation of payment % cannot change', OLD.payment_reference USING ERRCODE = '23000';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
           (OLD.status = 'PENDING'   AND NEW.status IN ('CONFIRMED', 'FAILED', 'CANCELLED'))
        OR (OLD.status = 'CONFIRMED' AND NEW.status = 'REFUNDED' AND NOT OLD.is_refund)
    ) THEN
        RAISE EXCEPTION 'Invalid payment status change % -> % for %', OLD.status, NEW.status, OLD.payment_reference
            USING ERRCODE = '23000';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "trg_payments_guard" BEFORE UPDATE OR DELETE ON "payments"
    FOR EACH ROW EXECUTE FUNCTION payments_guard();
