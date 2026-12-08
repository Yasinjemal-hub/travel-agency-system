-- SUP-03: a new case that already has an owner is "Assigned". (Separate migration: a new enum value cannot be used in the
-- transaction that adds it.)
UPDATE "support_cases" SET "status" = 'ASSIGNED' WHERE "status" = 'OPEN' AND "assigned_to" IS NOT NULL;

-- /stop now only switches broadcasts off; chats paused by the earlier behaviour get their trip messages back.
UPDATE "telegram_chats" SET "broadcast_opt_out" = true, "status" = 'active', "is_active" = true
WHERE "status" = 'opted_out' AND "is_verified";

-- SEC-05: audit_logs is append-only for the application. Maintenance (the 3-year retention purge, test clean-up) must ask for
-- it explicitly in its own session: SET app.allow_audit_maintenance = 'on'.
CREATE FUNCTION audit_logs_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.allow_audit_maintenance', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  -- The only change the database makes itself: a removed user leaves the entry without its user (ON DELETE SET NULL).
  IF TG_OP = 'UPDATE' AND NEW."user_id" IS NULL AND to_jsonb(NEW) - 'user_id' = to_jsonb(OLD) - 'user_id' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER "trg_audit_logs_guard" BEFORE UPDATE OR DELETE ON "audit_logs"
    FOR EACH ROW EXECUTE FUNCTION audit_logs_guard();
