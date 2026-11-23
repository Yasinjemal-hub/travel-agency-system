-- Customer e-mail sent 24 h after an inquiry that is still unanswered and not converted to a sale
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'INQUIRY_FOLLOW_UP';
