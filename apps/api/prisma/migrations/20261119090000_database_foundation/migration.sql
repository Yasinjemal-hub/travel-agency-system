-- Task 3.1: database foundation for Phase 3 (inquiries, sales, payments, notifications, support).
-- Hand-written because Prisma cannot express functions or CHECK constraints.
-- Safe on the current data: the affected tables are empty or already satisfy every rule.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Reference numbers (INQ/SAL/SUP-YYYY-nnnnn). Replaces `count() + 1`, which
--    duplicates under concurrency, never restarts each year and collides after deletes.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE "reference_counters" (
    "prefix"     VARCHAR(3) NOT NULL,
    "year"       INTEGER    NOT NULL,
    "last_value" INTEGER    NOT NULL DEFAULT 0,
    CONSTRAINT "reference_counters_pkey" PRIMARY KEY ("prefix", "year"),
    CONSTRAINT "chk_reference_counters_value" CHECK ("last_value" >= 0)
);

-- Atomic: the upsert takes a row lock, so concurrent callers are serialised and each gets a
-- distinct number. The increment is part of the caller's transaction, so a rolled-back insert
-- gives its number back (no gaps). The year is the East Africa Time year unless given (tests).
CREATE FUNCTION next_reference(p_prefix TEXT, p_year INTEGER DEFAULT NULL) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_year INTEGER := COALESCE(p_year, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Africa/Addis_Ababa'))::INTEGER);
    v_next INTEGER;
BEGIN
    IF p_prefix NOT IN ('INQ', 'SAL', 'SUP') THEN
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
-- 2. Missing foreign keys (the four empty columns, plus customers.created_by).
-- ─────────────────────────────────────────────────────────────────────────────
-- customers.created_by must reference a real user (verified: every existing creator is valid).
ALTER TABLE "customers"
    ADD CONSTRAINT "customers_created_by_fkey" FOREIGN KEY ("created_by")
    REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "incoming_messages"
    ADD CONSTRAINT "incoming_messages_customer_id_fkey" FOREIGN KEY ("customer_id")
    REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "passengers"
    ADD CONSTRAINT "passengers_customer_id_fkey" FOREIGN KEY ("customer_id")
    REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "support_cases"
    ADD CONSTRAINT "support_cases_sale_id_fkey" FOREIGN KEY ("sale_id")
    REFERENCES "sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "notifications"
    ADD CONSTRAINT "notifications_template_id_fkey" FOREIGN KEY ("template_id")
    REFERENCES "message_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Financial rows must never disappear because a sale was deleted: CASCADE -> RESTRICT.
ALTER TABLE "payments" DROP CONSTRAINT "payments_sale_id_fkey";
ALTER TABLE "payments"
    ADD CONSTRAINT "payments_sale_id_fkey" FOREIGN KEY ("sale_id")
    REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Indexes for foreign keys and the queries the Phase 3 screens will run.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE INDEX "idx_refresh_tokens_user"              ON "refresh_tokens"("user_id");
CREATE INDEX "idx_incoming_messages_customer_received" ON "incoming_messages"("customer_id", "received_at");
CREATE INDEX "idx_airports_city_trgm"               ON "airports" USING GIN ("city" gin_trgm_ops);
CREATE INDEX "idx_airports_name_trgm"               ON "airports" USING GIN ("airport_name" gin_trgm_ops);
CREATE INDEX "idx_inquiries_assigned_status"        ON "inquiries"("assigned_to", "status");
CREATE INDEX "idx_inquiries_customer_created"       ON "inquiries"("customer_id", "created_at");
CREATE INDEX "idx_inquiry_options_inquiry"          ON "inquiry_options"("inquiry_id");
CREATE INDEX "idx_sales_agent_created"              ON "sales"("sales_agent_id", "created_at");
CREATE INDEX "idx_passengers_sale"                  ON "passengers"("sale_id");
CREATE INDEX "idx_payments_sale_paid"               ON "payments"("sale_id", "paid_at");
CREATE INDEX "idx_attachments_sale"                 ON "attachments"("sale_id");
CREATE INDEX "idx_attachments_owner"                ON "attachments"("owner_type", "owner_id");
CREATE INDEX "idx_support_cases_customer_created"   ON "support_cases"("customer_id", "created_at");
CREATE INDEX "idx_support_cases_assigned_status"    ON "support_cases"("assigned_to", "status");
CREATE INDEX "idx_support_cases_escalated"          ON "support_cases"("escalated_to");
CREATE INDEX "idx_support_cases_category"           ON "support_cases"("category_id");
CREATE INDEX "idx_support_cases_sale"               ON "support_cases"("sale_id");
CREATE INDEX "idx_case_comments_case_created"       ON "case_comments"("case_id", "created_at");
CREATE INDEX "idx_notifications_customer_created"   ON "notifications"("customer_id", "created_at");
CREATE INDEX "idx_notifications_template"           ON "notifications"("template_id");

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. CHECK constraints: the database refuses data the business rules forbid, whatever the app does.
--    (Customer phone E.164 is deliberately NOT added yet: an existing sample row violates it.)
-- ─────────────────────────────────────────────────────────────────────────────
-- Inquiries (INQ-01)
ALTER TABLE "inquiries"
    ADD CONSTRAINT "chk_inquiries_party" CHECK ("adults" >= 1 AND "children" >= 0 AND "infants" >= 0),
    ADD CONSTRAINT "chk_inquiries_iata" CHECK ("origin" ~ '^[A-Z]{3}$' AND "destination" ~ '^[A-Z]{3}$'),
    ADD CONSTRAINT "chk_inquiries_return_required" CHECK ("trip_type"::TEXT <> 'RETURN' OR "return_date" IS NOT NULL),
    ADD CONSTRAINT "chk_inquiries_return_after_travel" CHECK ("return_date" IS NULL OR "return_date" >= "travel_date");

-- Options (INQ-04)
ALTER TABLE "inquiry_options"
    ADD CONSTRAINT "chk_inquiry_options_money" CHECK (
        "fare_adult" >= 0 AND "fare_child" >= 0 AND "fare_infant" >= 0 AND "total_price" >= 0 AND "stops" >= 0),
    ADD CONSTRAINT "chk_inquiry_options_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
    ADD CONSTRAINT "chk_inquiry_options_times" CHECK ("arrive_at" >= "depart_at");

-- Sales (SAL-01, SAL-10)
ALTER TABLE "sales"
    ADD CONSTRAINT "chk_sales_money" CHECK ("amount_due" >= 0 AND "service_fee" >= 0),
    ADD CONSTRAINT "chk_sales_currency" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "sale_segments"
    ADD CONSTRAINT "chk_sale_segments_iata" CHECK ("origin" ~ '^[A-Z]{3}$' AND "destination" ~ '^[A-Z]{3}$'),
    ADD CONSTRAINT "chk_sale_segments_times" CHECK ("arrive_at" >= "depart_at"),
    ADD CONSTRAINT "chk_sale_segments_sequence" CHECK ("sequence" >= 1);

-- Passengers (SAL-02): ticket numbers are exactly 13 digits
ALTER TABLE "passengers"
    ADD CONSTRAINT "chk_passengers_type" CHECK ("passenger_type" IN ('adult', 'child', 'infant')),
    ADD CONSTRAINT "chk_passengers_ticket_number" CHECK ("ticket_number" IS NULL OR "ticket_number" ~ '^[0-9]{13}$');

-- Payments (SAL-03, SAL-04): a refund is exactly a negative amount; zero is meaningless
ALTER TABLE "payments"
    ADD CONSTRAINT "chk_payments_currency" CHECK ("currency" ~ '^[A-Z]{3}$'),
    ADD CONSTRAINT "chk_payments_method" CHECK ("method" IN ('cash', 'bank_transfer', 'mobile_money', 'other')),
    ADD CONSTRAINT "chk_payments_refund_sign" CHECK ("amount" <> 0 AND ("amount" < 0) = "is_refund");

-- Notifications (TG-08)
ALTER TABLE "notifications"
    ADD CONSTRAINT "chk_notifications_attempts" CHECK ("attempts" >= 0);

-- Telegram chats: 'pending' = link code issued, customer has not pressed Start yet
ALTER TABLE "telegram_chats"
    ADD CONSTRAINT "chk_telegram_chats_status" CHECK ("status" IN ('active', 'pending', 'blocked', 'opted_out'));
