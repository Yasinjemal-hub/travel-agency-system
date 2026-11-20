-- Customer Support Management: align case statuses / priorities with the SRS and add integrity rules.
-- No support data exists yet (verified); the CASE maps would still carry any rows forward safely.

-- 1. CaseStatus: NEW, ASSIGNED -> OPEN
ALTER TYPE "CaseStatus" RENAME TO "CaseStatus_old";
CREATE TYPE "CaseStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED');
ALTER TABLE "support_cases" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "support_cases" ALTER COLUMN "status" TYPE "CaseStatus"
  USING (CASE "status"::text WHEN 'NEW' THEN 'OPEN' WHEN 'ASSIGNED' THEN 'OPEN' ELSE "status"::text END)::"CaseStatus";
ALTER TABLE "support_cases" ALTER COLUMN "status" SET DEFAULT 'OPEN';
DROP TYPE "CaseStatus_old";

-- 2. CasePriority: NORMAL -> MEDIUM
ALTER TYPE "CasePriority" RENAME TO "CasePriority_old";
CREATE TYPE "CasePriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');
ALTER TABLE "support_cases" ALTER COLUMN "priority" DROP DEFAULT;
ALTER TABLE "support_cases" ALTER COLUMN "priority" TYPE "CasePriority"
  USING (CASE "priority"::text WHEN 'NORMAL' THEN 'MEDIUM' ELSE "priority"::text END)::"CasePriority";
ALTER TABLE "support_cases" ALTER COLUMN "priority" SET DEFAULT 'MEDIUM';
DROP TYPE "CasePriority_old";

-- 3. Resolution tracking: a case is RESOLVED / CLOSED exactly when it has a resolved_at.
UPDATE "support_cases" SET "resolved_at" = "updated_at" WHERE "status" IN ('RESOLVED', 'CLOSED') AND "resolved_at" IS NULL;
UPDATE "support_cases" SET "resolved_at" = NULL WHERE "status" NOT IN ('RESOLVED', 'CLOSED') AND "resolved_at" IS NOT NULL;
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_resolved_at_matches_status"
  CHECK (("status" IN ('RESOLVED', 'CLOSED')) = ("resolved_at" IS NOT NULL));
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_subject_not_blank" CHECK (length(btrim("subject")) > 0);
ALTER TABLE "case_comments" ADD CONSTRAINT "case_comments_body_not_blank" CHECK (length(btrim("body")) > 0);

-- 4. Indexes for list filtering and the user foreign keys.
CREATE INDEX "idx_support_cases_status_created" ON "support_cases"("status", "created_at");
CREATE INDEX "idx_support_cases_created_by" ON "support_cases"("created_by");
CREATE INDEX "idx_case_comments_created_by" ON "case_comments"("created_by");

-- 5. The default categories must exist wherever the schema is deployed (idempotent; seed.ts upserts the same names).
INSERT INTO "support_categories" ("id", "name", "is_active")
SELECT gen_random_uuid(), v.name, true
FROM (VALUES ('Ticket booking assistance'), ('Flight schedule inquiry'), ('Ticket change'), ('Cancellation and refund'),
             ('Payment issue'), ('Baggage'), ('Travel documentation'), ('General')) AS v(name)
ON CONFLICT ("name") DO NOTHING;
