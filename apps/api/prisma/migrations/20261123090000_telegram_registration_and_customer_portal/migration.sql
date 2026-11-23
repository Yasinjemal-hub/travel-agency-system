-- Customer portal credentials (nullable: agent-created profiles have no portal access)
ALTER TABLE "customers"
  ADD COLUMN "password_hash" TEXT,
  ADD COLUMN "email_normalized" VARCHAR(255),
  ADD COLUMN "registered_via" VARCHAR(20),
  ADD COLUMN "registered_at" TIMESTAMPTZ,
  ADD COLUMN "last_login_at" TIMESTAMPTZ,
  ADD COLUMN "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "locked_until" TIMESTAMPTZ;
CREATE UNIQUE INDEX "customers_email_normalized_key" ON "customers"("email_normalized");

CREATE TABLE "customer_refresh_tokens" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "token" TEXT NOT NULL,
  "customer_id" UUID NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_refresh_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_refresh_tokens_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "customer_refresh_tokens_token_key" ON "customer_refresh_tokens"("token");
CREATE INDEX "idx_customer_refresh_tokens_customer" ON "customer_refresh_tokens"("customer_id");

CREATE TABLE "telegram_registration_tokens" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "token_hash" VARCHAR(64) NOT NULL,
  "telegram_user_id" BIGINT NOT NULL,
  "chat_id" BIGINT NOT NULL,
  "username" VARCHAR(255),
  "first_name" VARCHAR(255),
  "last_name" VARCHAR(255),
  "language_code" VARCHAR(20),
  "expires_at" TIMESTAMPTZ NOT NULL,
  "consumed_at" TIMESTAMPTZ,
  "revoked_at" TIMESTAMPTZ,
  "consumed_by_customer_id" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "telegram_registration_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "telegram_registration_tokens_customer_fkey" FOREIGN KEY ("consumed_by_customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "telegram_registration_tokens_token_hash_key" ON "telegram_registration_tokens"("token_hash");
CREATE INDEX "idx_tg_reg_tokens_user_created" ON "telegram_registration_tokens"("telegram_user_id", "created_at");
-- At most one active registration token per Telegram account (Prisma cannot express partial indexes).
CREATE UNIQUE INDEX "uq_tg_reg_tokens_one_active" ON "telegram_registration_tokens"("telegram_user_id") WHERE "consumed_at" IS NULL AND "revoked_at" IS NULL;
