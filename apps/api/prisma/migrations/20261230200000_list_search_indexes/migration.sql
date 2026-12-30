-- PER-01 / PER-02: the sales and inquiry lists search these columns with ILIKE '%term%'. Without an index each search read
-- every row (several times per request). pg_trgm is already installed for the customer search.
CREATE INDEX IF NOT EXISTS "idx_inquiries_reference_trgm" ON "inquiries" USING GIN ("reference" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "idx_inquiries_airline_trgm" ON "inquiries" USING GIN ("preferred_airline" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "idx_inquiries_notes_trgm" ON "inquiries" USING GIN ("notes" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "idx_sales_reference_trgm" ON "sales" USING GIN ("reference" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "idx_sales_pnr_trgm" ON "sales" USING GIN ("pnr" gin_trgm_ops);
-- The sales list opens on the newest first.
CREATE INDEX IF NOT EXISTS "idx_sales_created_at" ON "sales"("created_at");
