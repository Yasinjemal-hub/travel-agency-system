-- Customer passport numbers: stop storing them in clear.
-- Phase 1 (this migration): add the encrypted columns. The plaintext column stays until the data has been converted.
-- Then run, once per database:   npm run db:encrypt-customer-passports   (needs PASSPORT_ENCRYPTION_KEY / PASSPORT_INDEX_KEY)
-- Phase 2 (next migration) drops customers.passport_no and refuses to run while any plaintext remains.
ALTER TABLE "customers" ADD COLUMN "passport_no_enc" TEXT,
ADD COLUMN "passport_hash" VARCHAR(64);

CREATE INDEX "idx_customers_passport_hash" ON "customers"("passport_hash");
