-- The agency is called "Yasin Travel". Replaces the old seeded name where it is still used for new messages and reports.
-- Messages already sent and the audit log keep the name they were written with. Safe to run again.
UPDATE "settings"
SET "value" = regexp_replace("value", 'Sky Link( Travel( Agency)?)?', 'Yasin Travel', 'g')
WHERE "key" = 'agency_name' AND "value" LIKE '%Sky Link%';

UPDATE "message_templates"
SET "body" = regexp_replace("body", 'Sky Link( Travel( Agency)?)?', 'Yasin Travel', 'g'), "updated_at" = now()
WHERE "body" LIKE '%Sky Link%';

-- Waiting to be sent (departure reminders are written when the ticket is issued, possibly months ahead).
UPDATE "notifications"
SET "body" = regexp_replace("body", 'Sky Link( Travel( Agency)?)?', 'Yasin Travel', 'g'),
    "subject" = regexp_replace("subject", 'Sky Link( Travel( Agency)?)?', 'Yasin Travel', 'g')
WHERE "status" = 'QUEUED' AND ("body" LIKE '%Sky Link%' OR "subject" LIKE '%Sky Link%');
