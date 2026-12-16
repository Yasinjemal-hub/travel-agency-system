import { describe, expect, it } from 'vitest';
import { describeTimelineItem } from './timeline';
import type { TimelineItem } from './types';

const item = (type: TimelineItem['type'], data: Record<string, unknown>): TimelineItem => ({
  type,
  data,
  timestamp: '2026-01-01T00:00:00.000Z',
});

describe('describeTimelineItem', () => {
  it('describes records with their reference and status', () => {
    expect(describeTimelineItem(item('INQUIRY', { reference: 'INQ-1', origin: 'ADD', destination: 'DXB', status: 'IN_PROGRESS' }))).toMatchObject({
      title: 'Inquiry INQ-1 created',
      detail: 'ADD → DXB · in progress',
    });
    expect(describeTimelineItem(item('SALE', { reference: 'SAL-9', amountDue: '120.00', currency: 'ETB', ticketStatus: 'PAID' })).detail).toBe(
      '120.00 ETB · paid',
    );
  });

  it('shows Telegram username when linked', () => {
    expect(describeTimelineItem(item('TELEGRAM_LINKED', { username: 'abebe' })).detail).toBe('@abebe');
    expect(describeTimelineItem(item('TELEGRAM_LINKED', {})).detail).toBeUndefined();
  });

  it('truncates long message bodies', () => {
    const v = describeTimelineItem(item('TELEGRAM_INCOMING', { text: 'x'.repeat(500) }));
    expect(v.detail!.length).toBeLessThanOrEqual(140);
    expect(v.detail!.endsWith('…')).toBe(true);
  });

  it('marks audit entries as internal and lists changed field names only', () => {
    const v = describeTimelineItem(item('AUDIT', { action: 'UPDATE', actorName: 'Admin User', changedFields: ['fullName', 'passportNo'] }));
    expect(v).toMatchObject({ internal: true, title: 'Profile updated', detail: 'by Admin User · fields: full name, passport no' });
    expect(describeTimelineItem(item('INQUIRY', { reference: 'A' })).internal).toBeUndefined();
  });

  it('flags urgent support cases and failed notifications', () => {
    expect(describeTimelineItem(item('SUPPORT_CASE', { reference: 'S', priority: 'URGENT' })).color).toBe('red');
    expect(describeTimelineItem(item('NOTIFICATION', { type: 'THANK_YOU', status: 'FAILED', body: 'b' })).color).toBe('red');
  });

  it('says when a waiting reminder will be sent, and only while it is waiting', () => {
    const n = (status: string, scheduledFor: string) => describeTimelineItem(item('NOTIFICATION', { type: 'PRE_DEPARTURE_REMINDER', status, body: 'b', scheduledFor })).title;
    expect(n('QUEUED', '2099-01-03T06:00:00Z')).toBe('Notification pre departure reminder (will be sent 03/01/2099 09:00)');
    expect(n('SENT', '2099-01-03T06:00:00Z')).toBe('Notification pre departure reminder (sent)');
    expect(n('QUEUED', '2020-01-03T06:00:00Z')).toBe('Notification pre departure reminder (queued)');
  });

  it('titles deactivation and reactivation entries', () => {
    expect(describeTimelineItem(item('AUDIT', { action: 'DEACTIVATE', actorName: 'Ann', changedFields: ['isActive'] }))).toMatchObject({
      title: 'Customer deactivated',
      detail: 'by Ann · fields: is active',
    });
    expect(describeTimelineItem(item('AUDIT', { action: 'REACTIVATE' })).title).toBe('Customer reactivated');
  });

  it('titles Telegram link-code and unlink entries (never as "Profile created" / "Customer deleted")', () => {
    expect(describeTimelineItem(item('AUDIT', { action: 'LINK_CODE_ISSUED', actorName: 'Ann', changedFields: [] })).title).toBe('Telegram link code issued');
    expect(describeTimelineItem(item('AUDIT', { action: 'TELEGRAM_UNLINKED' })).title).toBe('Telegram unlinked');
  });

  it('does not throw on unknown types or empty data', () => {
    expect(describeTimelineItem({ type: 'SOMETHING_NEW' as any, data: {}, timestamp: '' }).title).toBe('something new');
    expect(describeTimelineItem(item('AUDIT', {})).title).toBe('Profile change (unknown)');
  });
});
