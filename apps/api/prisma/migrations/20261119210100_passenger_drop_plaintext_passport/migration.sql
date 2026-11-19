-- Passenger Management step 2 of 2: remove the plaintext passport column.
-- Refuses to run while any plaintext value remains, so a passport number can never be lost or left behind.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "passengers" WHERE "passport_no" IS NOT NULL) THEN
        RAISE EXCEPTION 'passengers.passport_no still holds plaintext passport numbers. Run `npm run db:encrypt-passports` (needs PASSPORT_ENCRYPTION_KEY and PASSPORT_INDEX_KEY) and deploy again.'
            USING ERRCODE = '23514';
    END IF;
END $$;

ALTER TABLE "passengers" DROP COLUMN "passport_no";
