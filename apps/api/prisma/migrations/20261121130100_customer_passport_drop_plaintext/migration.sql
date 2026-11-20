-- Phase 2: remove the plaintext passport column. Refuses to run while any plaintext number has not been encrypted,
-- so applying it can never destroy data: run `npm run db:encrypt-customer-passports` first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "customers" WHERE "passport_no" IS NOT NULL AND btrim("passport_no") <> '' AND "passport_no_enc" IS NULL) THEN
    RAISE EXCEPTION 'customers.passport_no still holds plaintext passport numbers: run "npm run db:encrypt-customer-passports" before this migration';
  END IF;
END $$;

DROP INDEX "idx_customers_passport_trgm";
ALTER TABLE "customers" DROP COLUMN "passport_no";
