const PAGE: Record<string, string> = {
  inquiries: '/inquiries/',
  sales: '/sales/',
  support_cases: '/support/',
  customers: '/customers/',
  conversations: '/inbox/',
};

/** Where clicking a notification takes you: its record's page, else the customer's, else nowhere. */
export function notificationHref(n: { relatedType: string | null; relatedId: string | null; customerId: string | null }): string | undefined {
  if (n.relatedType === 'telegram_contacts') return '/telegram-contacts'; // a list, without a page per contact
  if (n.relatedType && n.relatedId && PAGE[n.relatedType]) return PAGE[n.relatedType] + n.relatedId;
  return n.customerId ? `/customers/${n.customerId}` : undefined;
}
