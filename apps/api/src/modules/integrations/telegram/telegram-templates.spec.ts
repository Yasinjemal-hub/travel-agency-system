import { UserNotificationType } from '@prisma/client';
import { escapeHtml, formatDate, formatMoney, renderStaffNotification, renderTemplate, TEMPLATES, val } from './telegram-templates';

describe('telegram templates', () => {
  it('escapes HTML so a value can never inject markup or links', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
    const m = renderTemplate('SUPPORT_CASE_CREATED', { caseNumber: 'CS-1', priority: 'HIGH', subject: '<script>alert(1)</script> & <b>bold</b>' });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html.match(/<b>/g)).toHaveLength(1); // only the template's own headline tag
  });

  it('formats currency and dates consistently (agency time zone)', () => {
    expect(formatMoney('15000.5', 'etb')).toBe('15,000.50 ETB');
    expect(formatMoney(99, 'USD')).toBe('99.00 USD');
    expect(formatDate('2026-11-21T09:30:00Z', true)).toBe('21 Nov 2026, 12:30'); // UTC+3
    expect(formatDate('not a date')).toBe('-');
    expect(formatDate(null)).toBe('-');
  });

  it('removes contact data and passport-like numbers, but keeps references and amounts', () => {
    expect(val('call +251 911 223 344 or a@b.com, passport EP1234567')).not.toMatch(/251|a@b\.com|EP1234567/);
    expect(val('SAL-2026-00012')).toBe('SAL-2026-00012');
    expect(val('15000.50')).toBe('15000.50');
    expect(val(null)).toBe('-');
  });

  it('every event in the spec has a template that renders with its dynamic values', () => {
    const route = { reference: 'INQ-1', origin: 'ADD', destination: 'DXB' };
    const out = [
      renderTemplate('CUSTOMER_REGISTERED', { customerCode: 'CUS-9' }),
      renderTemplate('INQUIRY_RECEIVED', { ...route, travelDate: '2026-12-01' }),
      renderTemplate('INQUIRY_ASSIGNED', route),
      renderTemplate('INQUIRY_FOLLOW_UP', { ...route, dueAt: '2026-11-22T06:00:00Z' }),
      renderTemplate('SALE_CREATED', { saleReference: 'SAL-1', amount: 1000, currency: 'ETB' }),
      renderTemplate('SALE_CONFIRMED', { saleReference: 'SAL-1', amount: 1000, currency: 'ETB' }),
      renderTemplate('PAYMENT_RECORDED', { paymentReference: 'PAY-1', saleReference: 'SAL-1', amount: 500, currency: 'ETB', method: 'CASH' }),
      renderTemplate('PAYMENT_CONFIRMED', { paymentReference: 'PAY-1', saleReference: 'SAL-1', amount: 500, currency: 'ETB' }),
      renderTemplate('PAYMENT_REMINDER', { saleReference: 'SAL-1', outstanding: 500, currency: 'ETB', dueDate: '2026-11-20' }),
      renderTemplate('SUPPORT_CASE_CREATED', { caseNumber: 'CS-1', subject: 's' }),
      renderTemplate('SUPPORT_CASE_ASSIGNED', { caseNumber: 'CS-1', subject: 's' }),
      renderTemplate('SUPPORT_CASE_RESOLVED', { caseNumber: 'CS-1', subject: 's' }),
      renderTemplate('SYSTEM_ACTIVITY', { action: 'ROLE_CHANGED', summary: 'A user role was changed' }),
    ];
    expect(out).toHaveLength(Object.keys(TEMPLATES).length);
    out.forEach((m) => {
      expect(m.html).toMatch(/^\S+ <b>.+<\/b>/); // icon + bold headline
      expect(m.html).not.toMatch(/undefined|NaN|\[object/);
    });
    expect(out[4].html).toContain('1,000.00 ETB');
    expect(out[8].html).toContain('20 Nov 2026');
  });

  it('a staff notification copy is escaped, laid out consistently and fits Telegram limits', () => {
    const m = renderStaffNotification({ type: UserNotificationType.PAYMENT_OVERDUE, title: 'Payment overdue: SAL-1 <x>', message: 'x'.repeat(5000) });
    expect(m.html.startsWith('⚠️ <b>Payment overdue: SAL-1 &lt;x&gt;</b>')).toBe(true);
    expect(m.html.length).toBeLessThan(4096);
    expect(m.headline).toBe('Payment overdue: SAL-1 &lt;x&gt;');
  });
});
