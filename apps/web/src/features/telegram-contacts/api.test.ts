import { describe, expect, it } from 'vitest';
import { contactName, contactPrefill, telegramTabPath } from './api';

describe('Telegram contacts', () => {
  it('shows the best name there is', () => {
    expect(contactName({ firstName: 'Selam', lastName: 'Tesfaye', username: 'selam' })).toBe('Selam Tesfaye');
    expect(contactName({ firstName: null, lastName: null, username: 'selam' })).toBe('@selam');
    expect(contactName({ firstName: null, lastName: null, username: null })).toBe('No name');
  });

  it('starts the customer form with what is known, and never with a username as the name', () => {
    expect(contactPrefill({ firstName: 'Selam', lastName: null, phone: '+251911000001' })).toEqual({ fullName: 'Selam', phone: '+251911000001' });
    expect(contactPrefill({ firstName: null, lastName: null, phone: null })).toEqual({ fullName: '', phone: '' });
  });

  it('opens the customer where the link is created, and remembers who it is for', () => {
    expect(telegramTabPath('c1', 'k1')).toBe('/customers/c1?tab=telegram&contact=k1');
  });
});
