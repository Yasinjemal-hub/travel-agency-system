/**
 * PHASE 4.6 — Automated Reminders and Scheduling Constants
 */

export const BUSINESS_TIMEZONE = process.env.TIMEZONE || 'Africa/Addis_Ababa';

// Working hours in the business time zone (08:00 - 18:00 EAT)
export const WORKING_HOURS_START = 8;
export const WORKING_HOURS_END = 18;

// Payment reminder cadence (offsets in days relative to due date)
// Upcoming: 2 days before due date (-2)
export const UPCOMING_PAYMENT_OFFSET_DAYS = -2;
// Overdue: 1, 4, and 7 days after due date (+1, +4, +7)
export const OVERDUE_PAYMENT_OFFSETS_DAYS = [1, 4, 7] as const;
export const MAX_PAYMENT_REMINDERS = 3;

// Inquiry SLA & Overdue thresholds
export const INQUIRY_OVERDUE_HOURS = 24;
export const INQUIRY_LOOKBACK_DAYS = 14;

// Retention policies for periodic cleanup (in days)
export const TOKEN_EXPIRY_GRACE_DAYS = 1;
export const DOMAIN_EVENT_RETENTION_DAYS = 30;
/** SRS §4: notifications and audit logs are kept at least 3 years; v1 never purges them. */
export const NOTIFICATION_LOG_RETENTION_DAYS = null;

// Background Job Names
export const JOB_PAYMENT_REMINDERS = 'scheduler.payment_reminders';
export const JOB_UPCOMING_PAYMENT_REMINDERS = 'scheduler.upcoming_payment_reminders';
export const JOB_FOLLOW_UPS = 'scheduler.follow_ups';
export const JOB_OVERDUE_INQUIRIES = 'scheduler.overdue_inquiries';
export const JOB_CUSTOMER_FOLLOW_UPS = 'scheduler.customer_follow_ups';
export const JOB_DEPARTURE_REMINDERS = 'scheduler.departure_reminders';
export const JOB_SCHEDULED_NOTIFICATIONS = 'scheduler.scheduled_notifications';
export const JOB_ADMIN_DIGEST = 'scheduler.admin_digest';
export const JOB_PERIODIC_CLEANUP = 'scheduler.periodic_cleanup';
export const JOB_SUPPORT_SLA = 'scheduler.support_sla';
