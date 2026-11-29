-- Customer account agent + staff-written customer e-mails. Additive only: existing rows are not changed.

-- 1. The staff member who looks after a customer. Deleting / removing that user leaves the customer unassigned.
ALTER TABLE "customers" ADD COLUMN "assigned_agent_id" UUID;
ALTER TABLE "customers"
    ADD CONSTRAINT "customers_assigned_agent_id_fkey" FOREIGN KEY ("assigned_agent_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "idx_customers_assigned_agent" ON "customers"("assigned_agent_id");

-- 2. An e-mail a staff member wrote to a customer from the customer profile.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'STAFF_EMAIL';
