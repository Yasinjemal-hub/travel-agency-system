import { describe, expect, it } from 'vitest';
import { EMPTY_PUBLIC_INQUIRY, linkToken, privateLink, publicInquirySchema, toPublicPayload } from './publicInquiry';

const today = '2026-12-26';
const filled = { ...EMPTY_PUBLIC_INQUIRY, fullName: ' Hanna Tesfaye ', phone: '0911 234 567', origin: 'ADD', destination: 'DXB', travelDate: '2027-01-24', returnDate: '2027-02-03' };
const problems = (over: object) => {
  const r = publicInquirySchema(today).safeParse({ ...filled, ...over });
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('CR-001: the request form on the website', () => {
  it('needs a name, a phone number and a trip, but no customer record', () => {
    expect(problems({})).toEqual([]);
    expect(problems({ fullName: ' ' })).toEqual(['fullName']);
    expect(problems({ phone: 'abc' })).toEqual(['phone']);
    expect(problems({ travelDate: '2026-12-25', returnDate: '2027-01-01' })).toEqual(['travelDate']);
    expect(problems({ destination: 'ADD' })).toEqual(['destination']);
  });

  it('sends only what the public API accepts', () => {
    expect(toPublicPayload(filled)).toEqual({ fullName: 'Hanna Tesfaye', phone: '0911 234 567', tripType: 'RETURN', origin: 'ADD', destination: 'DXB', travelDate: '2027-01-24', returnDate: '2027-02-03', adults: 1, children: 0, infants: 0, travelClass: 'ECONOMY' });
    expect(toPublicPayload({ ...filled, website: 'x', notes: 'Window seat' })).toMatchObject({ website: 'x', notes: 'Window seat' });
  });

  it('keeps the code of the private link after the #, so that it is never sent to a web server', () => {
    const link = privateLink('https://example.com', 'abc_DEF-1');
    expect(link).toBe('https://example.com/request/status#abc_DEF-1');
    expect(new URL(link).pathname + new URL(link).search).not.toContain('abc_DEF-1');
    expect(linkToken(new URL(link).hash)).toBe('abc_DEF-1');
    expect(linkToken('')).toBe('');
  });
});
