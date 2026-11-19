-- Passenger Management (SAL-02): structured name, identity details, encrypted passport number.
-- Step 1 of 2. This migration only ADDS columns, so it can never lose data. The next migration drops
-- the old plaintext `passport_no` column, and refuses to run while any plaintext value remains.
-- If it does, encrypt them first:  npm run db:encrypt-passports  (needs the PASSPORT_* keys).

-- 1. Columns (name parts start nullable so existing rows can be backfilled)
ALTER TABLE "passengers"
    ADD COLUMN "first_name" VARCHAR(100),
    ADD COLUMN "middle_name" VARCHAR(100),
    ADD COLUMN "last_name" VARCHAR(100),
    ADD COLUMN "date_of_birth" DATE,
    ADD COLUMN "gender" VARCHAR(1),
    ADD COLUMN "nationality" VARCHAR(3),
    ADD COLUMN "passport_number_enc" TEXT,
    ADD COLUMN "passport_hash" VARCHAR(64),
    ADD COLUMN "passport_expiry_date" DATE,
    ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- 2. Backfill the name parts from full_name: first word / last word / whatever is between.
--    A single word is both first and last name (the schema requires both).
UPDATE "passengers" SET
    "first_name"  = left(split_part(btrim("full_name"), ' ', 1), 100),
    "last_name"   = left(CASE WHEN position(' ' IN btrim("full_name")) = 0 THEN btrim("full_name")
                              ELSE substring(btrim("full_name") FROM '[^ ]+$') END, 100),
    "middle_name" = left(NULLIF(btrim(regexp_replace(regexp_replace(btrim("full_name"), '^[^ ]+', ''), '[^ ]+$', '')), ''), 100)
WHERE "first_name" IS NULL;

ALTER TABLE "passengers" ALTER COLUMN "first_name" SET NOT NULL, ALTER COLUMN "last_name" SET NOT NULL;

-- 3. One passport per sale. NULLs are distinct, so passengers without a passport never collide.
CREATE UNIQUE INDEX "uq_passengers_sale_passport" ON "passengers"("sale_id", "passport_hash");

-- 4. The database refuses malformed identity data, whatever the application does
ALTER TABLE "passengers"
    ADD CONSTRAINT "chk_passengers_names" CHECK (
        length(btrim("first_name")) > 0 AND length(btrim("last_name")) > 0
        AND ("middle_name" IS NULL OR length(btrim("middle_name")) > 0)),
    ADD CONSTRAINT "chk_passengers_gender" CHECK ("gender" IS NULL OR "gender" IN ('M', 'F', 'X')),
    ADD CONSTRAINT "chk_passengers_nationality" CHECK ("nationality" IS NULL OR "nationality" ~ '^[A-Z]{3}$'),
    -- number and its duplicate-check hash always travel together; expiry is enforced by the service
    ADD CONSTRAINT "chk_passengers_passport_pair" CHECK (("passport_number_enc" IS NULL) = ("passport_hash" IS NULL)),
    ADD CONSTRAINT "chk_passengers_passport_cipher" CHECK ("passport_number_enc" IS NULL OR "passport_number_enc" ~ '^v1:[A-Za-z0-9_-]+:'),
    ADD CONSTRAINT "chk_passengers_version" CHECK ("version" >= 1);
