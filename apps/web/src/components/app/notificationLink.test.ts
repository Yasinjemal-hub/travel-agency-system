import { describe, expect, it } from 'vitest';
import { notificationHref } from './notificationLink';

describe('notificationHref', () => {
  it('opens the record the notification is about', () => {
    expect(notificationHref({ relatedType: 'inquiries', relatedId: 'i1', customerId: 'c1' })).toBe('/inquiries/i1');
    expect(notificationHref({ relatedType: 'sales', relatedId: 's1', customerId: null })).toBe('/sales/s1');
    expect(notificationHref({ relatedType: 'support_cases', relatedId: 'k1', customerId: null })).toBe('/support/k1');
    expect(notificationHref({ relatedType: 'customers', relatedId: 'c1', customerId: 'c1' })).toBe('/customers/c1');
    expect(notificationHref({ relatedType: 'conversations', relatedId: 'v1', customerId: 'c1' })).toBe('/inbox/v1');
  });

  it('opens the list for a new Telegram contact', () => {
    expect(notificationHref({ relatedType: 'telegram_contacts', relatedId: 't1', customerId: null })).toBe('/telegram-contacts');
  });

  it('falls back to the customer when the record has no page of its own (e.g. a payment)', () => {
    expect(notificationHref({ relatedType: 'payments', relatedId: 'p1', customerId: 'c1' })).toBe('/customers/c1');
  });

  it('has no link when nothing can be opened', () => {
    expect(notificationHref({ relatedType: 'payments', relatedId: 'p1', customerId: null })).toBeUndefined();
    expect(notificationHref({ relatedType: null, relatedId: null, customerId: null })).toBeUndefined();
  });
});
