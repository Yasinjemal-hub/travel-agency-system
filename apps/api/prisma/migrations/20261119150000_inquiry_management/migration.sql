-- Inquiry Management (INQ-01..INQ-08): budget, follow-up scheduling and internal notes.
-- Additive only: new nullable/defaulted columns and a new table. Safe on existing data.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Inquiry columns
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE "inquiries" ADD COLUMN     "budget" DECIMAL(12,2),
ADD COLUMN     "budget_currency" VARCHAR(3) NOT NULL DEFAULT 'ETB',
ADD COLUMN     "next_follow_up_at" TIMESTAMPTZ;

-- "Follow-ups due" list filter
CREATE INDEX "idx_inquiries_next_follow_up" ON "inquiries"("next_follow_up_at");

ALTER TABLE "inquiries"
    ADD CONSTRAINT "chk_inquiries_budget" CHECK ("budget" IS NULL OR "budget" >= 0),
    ADD CONSTRAINT "chk_inquiries_budget_currency" CHECK ("budget_currency" ~ '^[A-Z]{3}$');

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Internal notes (staff only; never sent to the customer)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE "inquiry_notes" (
    "id" UUID NOT NULL,
    "inquiry_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inquiry_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_inquiry_notes_body" CHECK (length(btrim("body")) > 0)
);

CREATE INDEX "idx_inquiry_notes_inquiry_created" ON "inquiry_notes"("inquiry_id", "created_at");

ALTER TABLE "inquiry_notes" ADD CONSTRAINT "inquiry_notes_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inquiry_notes" ADD CONSTRAINT "inquiry_notes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. INQ-07: a converted inquiry must reference its resulting sale.
--    Deferred to COMMIT so the conversion transaction can insert the sale and flip the status in
--    either order. Duplicate conversion is already impossible: sales.inquiry_id is UNIQUE.
--    (Prisma cannot express triggers; `prisma migrate diff` ignores them, like next_reference().)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION check_inquiry_converted_has_sale() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = 'CONVERTED_TO_SALE'
       AND NOT EXISTS (SELECT 1 FROM sales WHERE inquiry_id = NEW.id) THEN
        RAISE EXCEPTION 'Inquiry % is CONVERTED_TO_SALE but no sale references it', NEW.reference
            USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "trg_inquiries_converted_has_sale"
    AFTER INSERT OR UPDATE OF "status" ON "inquiries"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION check_inquiry_converted_has_sale();
