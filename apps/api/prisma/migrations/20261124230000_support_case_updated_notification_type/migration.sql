-- Phase 4.8: support-case follow-ups (customer reply, status change, SLA breach, unassigned alert) get their own
-- notification type instead of reusing SUPPORT_CASE_CREATED. Additive only: existing rows are not changed.
ALTER TYPE "UserNotificationType" ADD VALUE IF NOT EXISTS 'SUPPORT_CASE_UPDATED';
