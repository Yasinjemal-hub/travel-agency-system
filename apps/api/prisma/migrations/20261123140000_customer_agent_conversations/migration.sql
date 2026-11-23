-- Customer-Agent Communication System (Unified Conversation Inbox)

-- 1. Extend prefix column and next_reference() to support CONV (CONV-YYYY-nnnnn)
ALTER TABLE "reference_counters" ALTER COLUMN "prefix" TYPE VARCHAR(10);

CREATE OR REPLACE FUNCTION next_reference(p_prefix TEXT, p_year INTEGER DEFAULT NULL) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_year INTEGER := COALESCE(p_year, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Africa/Addis_Ababa'))::INTEGER);
    v_next INTEGER;
BEGIN
    IF p_prefix NOT IN ('INQ', 'SAL', 'SUP', 'PAY', 'CONV') THEN
        RAISE EXCEPTION 'Unknown reference prefix: %', p_prefix USING ERRCODE = '22023';
    END IF;

    INSERT INTO reference_counters (prefix, year, last_value)
    VALUES (p_prefix, v_year, 1)
    ON CONFLICT (prefix, year) DO UPDATE SET last_value = reference_counters.last_value + 1
    RETURNING last_value INTO v_next;

    RETURN p_prefix || '-' || v_year || '-' || lpad(v_next::TEXT, 5, '0');
END;
$$;

-- 2. Add notification types for conversation events
ALTER TYPE "UserNotificationType" ADD VALUE IF NOT EXISTS 'NEW_CUSTOMER_MESSAGE';
ALTER TYPE "UserNotificationType" ADD VALUE IF NOT EXISTS 'CONVERSATION_ASSIGNED';

-- 3. Create Enums
CREATE TYPE "ConversationTopic" AS ENUM ('GENERAL_INQUIRY', 'BOOKING', 'PAYMENT', 'VISA', 'FLIGHT', 'HOTEL', 'SUPPORT');
CREATE TYPE "ConversationStatus" AS ENUM ('OPEN', 'PENDING', 'RESOLVED', 'CLOSED');
CREATE TYPE "MessageSenderType" AS ENUM ('CUSTOMER', 'AGENT', 'SYSTEM');
CREATE TYPE "MessageChannel" AS ENUM ('PORTAL', 'TELEGRAM', 'SYSTEM');
CREATE TYPE "TelegramDeliveryStatus" AS ENUM ('NOT_APPLICABLE', 'QUEUED', 'SENT', 'FAILED');

-- 4. Create Tables
CREATE TABLE "conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reference" VARCHAR(20) NOT NULL,
    "customer_id" UUID NOT NULL,
    "topic" "ConversationTopic" NOT NULL DEFAULT 'GENERAL_INQUIRY',
    "status" "ConversationStatus" NOT NULL DEFAULT 'OPEN',
    "subject" VARCHAR(255),
    "assigned_to" UUID,
    "sale_id" UUID,
    "inquiry_id" UUID,
    "support_case_id" UUID,
    "customer_unread_count" INTEGER NOT NULL DEFAULT 0,
    "agent_unread_count" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_message_preview" VARCHAR(255),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "conversations_reference_key" UNIQUE ("reference"),
    CONSTRAINT "conversations_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "conversations_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "conversations_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "conversations_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "conversations_support_case_id_fkey" FOREIGN KEY ("support_case_id") REFERENCES "support_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "conversation_id" UUID NOT NULL,
    "sender_type" "MessageSenderType" NOT NULL,
    "sender_customer_id" UUID,
    "sender_user_id" UUID,
    "channel" "MessageChannel" NOT NULL DEFAULT 'PORTAL',
    "body" TEXT NOT NULL,
    "telegram_message_id" BIGINT,
    "telegram_delivery_status" "TelegramDeliveryStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "client_temp_id" VARCHAR(100),
    "read_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "messages_sender_customer_id_fkey" FOREIGN KEY ("sender_customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "messages_sender_user_id_fkey" FOREIGN KEY ("sender_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "conversation_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "conversation_id" UUID NOT NULL,
    "assigned_by" UUID,
    "assigned_to" UUID,
    "note" VARCHAR(255),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "conversation_assignments_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 5. Indexes
CREATE INDEX "idx_conversations_customer_last_message" ON "conversations"("customer_id", "last_message_at" DESC);
CREATE INDEX "idx_conversations_assigned_status" ON "conversations"("assigned_to", "status");
CREATE INDEX "idx_conversations_status_last_message" ON "conversations"("status", "last_message_at" DESC);

CREATE INDEX "idx_messages_conversation_created" ON "messages"("conversation_id", "created_at" ASC);
CREATE INDEX "idx_messages_client_temp_id" ON "messages"("client_temp_id");

CREATE INDEX "idx_conv_assignments_conv_created" ON "conversation_assignments"("conversation_id", "created_at");
