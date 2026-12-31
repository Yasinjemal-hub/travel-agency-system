-- Messages to the customer when a booking is cancelled, its flights change, or money is refunded.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'BOOKING_UPDATE';
