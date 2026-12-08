-- TG-05: THANK_YOU now means "tickets issued". Payment receipts recorded before this release were stored as THANK_YOU
-- with related_type 'payments'; give them their own type so history and reports stay accurate.
UPDATE "notifications" SET "type" = 'PAYMENT_RECEIPT' WHERE "type" = 'THANK_YOU' AND "related_type" = 'payments';
