/** Open only when the value is exactly "true"; anything else, or nothing, keeps it closed. */
export const portalFlag = (value: string | undefined) => value?.trim().toLowerCase() === 'true';

/**
 * SRS section 2: customers never log in; they talk to the agency through the Telegram bot. The portal pages stay in the
 * code but are closed. To open them, set VITE_CUSTOMER_PORTAL_ENABLED here and CUSTOMER_PORTAL_ENABLED on the API.
 */
export const PORTAL_ENABLED = portalFlag(import.meta.env.VITE_CUSTOMER_PORTAL_ENABLED as string | undefined);

/** Which sign-in the login page shows first. With the portal closed there is only the staff one. */
export function loginTab(pathname: string, search: string, enabled = PORTAL_ENABLED): 'customer' | 'staff' {
  if (!enabled) return 'staff';
  return new URLSearchParams(search).get('tab') === 'staff' || pathname.startsWith('/staff') ? 'staff' : 'customer';
}
