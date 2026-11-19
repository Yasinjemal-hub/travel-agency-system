-- Airport Management: ICAO code, ISO country code, timezone, active flag, timestamps, code-format guards.

-- Normalise legacy codes before the format CHECK is added.
UPDATE "airports" SET "iata_code" = upper(btrim("iata_code"));

ALTER TABLE "airports"
  ADD COLUMN "icao_code"     VARCHAR(4),
  ADD COLUMN "country_code"  VARCHAR(2),
  ADD COLUMN "timezone"      VARCHAR(64),
  ADD COLUMN "is_active"     BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "created_at"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updated_at"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "airports"
  ADD CONSTRAINT "airports_iata_format_chk"         CHECK ("iata_code" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "airports_icao_format_chk"         CHECK ("icao_code" IS NULL OR "icao_code" ~ '^[A-Z0-9]{4}$'),
  ADD CONSTRAINT "airports_country_code_format_chk" CHECK ("country_code" IS NULL OR "country_code" ~ '^[A-Z]{2}$');

-- Unique where supplied (PostgreSQL treats NULLs as distinct).
CREATE UNIQUE INDEX "airports_icao_code_key" ON "airports"("icao_code");

CREATE INDEX "idx_airports_country_trgm" ON "airports" USING GIN ("country" gin_trgm_ops);
CREATE INDEX "idx_airports_country_code" ON "airports"("country_code");
CREATE INDEX "idx_airports_active_name"  ON "airports"("is_active", "airport_name");
