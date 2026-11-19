-- Step 3: customer search indexes (pg_trgm already enabled by init migration).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Partial phone search (ILIKE '%...%').
CREATE INDEX "idx_customers_phone_trgm" ON "customers" USING GIN ("phone" gin_trgm_ops);

-- Telegram username search + hasTelegram filter (customer_id, status).
CREATE INDEX "idx_telegram_chats_username_trgm" ON "telegram_chats" USING GIN ("username" gin_trgm_ops);
CREATE INDEX "idx_telegram_chats_customer_status" ON "telegram_chats"("customer_id", "status");

-- hasUpcomingTravel: sales by customer, then segments by sale + departure.
CREATE INDEX "idx_sales_customer_id" ON "sales"("customer_id");
CREATE INDEX "idx_sale_segments_sale_depart" ON "sale_segments"("sale_id", "depart_at");
