import { SetMetadata } from '@nestjs/common';

export const ALLOW_WHILE_PASSWORD_CHANGE_REQUIRED = 'allow_while_password_change_required';

/**
 * A user holding a TEMPORARY password (mustChangePassword) may call only the routes marked with this: change the
 * password, see who they are, log out. Every other route answers 403 PASSWORD_CHANGE_REQUIRED.
 */
export const AllowWhilePasswordChangeRequired = () => SetMetadata(ALLOW_WHILE_PASSWORD_CHANGE_REQUIRED, true);
