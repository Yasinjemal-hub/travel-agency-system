-- Buttons shown under a Telegram message (label + callback data). Internal: no endpoint returns it.
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "buttons" JSONB;
