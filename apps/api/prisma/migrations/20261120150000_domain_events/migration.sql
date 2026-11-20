-- Transactional outbox for Phase 4 integrations.
CREATE TYPE "DomainEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED');

CREATE TABLE "domain_events" (
    "id" UUID NOT NULL,
    "type" VARCHAR(80) NOT NULL,
    "dedupe_key" VARCHAR(200) NOT NULL,
    "aggregate_type" VARCHAR(50) NOT NULL,
    "aggregate_id" VARCHAR(64) NOT NULL,
    "actor_id" UUID,
    "payload" JSONB NOT NULL,
    "status" "DomainEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(500),
    "next_attempt_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "locked_at" TIMESTAMPTZ,
    "processed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "domain_events_attempts_non_negative" CHECK ("attempts" >= 0),
    CONSTRAINT "domain_events_done_has_processed_at" CHECK (("status" = 'DONE') = ("processed_at" IS NOT NULL))
);

CREATE UNIQUE INDEX "domain_events_dedupe_key_key" ON "domain_events"("dedupe_key");
CREATE INDEX "idx_domain_events_dispatch" ON "domain_events"("status", "next_attempt_at");
CREATE INDEX "idx_domain_events_aggregate" ON "domain_events"("aggregate_type", "aggregate_id");
