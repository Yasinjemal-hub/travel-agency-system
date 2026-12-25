-- INQ-01: the planned flights of a multi-city inquiry, in order: [{"origin","destination","date"}].
-- Additive and nullable: existing inquiries keep NULL ("flights not recorded").
ALTER TABLE "inquiries" ADD COLUMN "legs" JSONB;

ALTER TABLE "inquiries" ADD CONSTRAINT "chk_inquiries_legs"
    CHECK ("legs" IS NULL OR ("trip_type"::TEXT = 'MULTI_CITY' AND jsonb_typeof("legs") = 'array'));
