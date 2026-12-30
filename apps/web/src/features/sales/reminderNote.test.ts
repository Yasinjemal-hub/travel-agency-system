import { describe, expect, it } from 'vitest';
import { formatDateTime } from '@/lib/format';
import { reminderNote } from './reminderNote';

const now = new Date('2027-01-10T09:00:00Z');
const row = (status: string, scheduledFor: string | null) => ({ status, scheduledFor });

describe('reminderNote', () => {
  it('names the nearest time a reminder goes out', () => {
    const rows = [row('QUEUED', '2027-01-20T09:00:00Z'), row('QUEUED', '2027-01-18T09:00:00Z'), row('CANCELLED', '2027-01-11T09:00:00Z')];
    expect(reminderNote(rows, now)).toBe(`The departure reminder will be sent ${formatDateTime('2027-01-18T09:00:00Z')}.`);
  });
  it('says when it goes out at once, or already has', () => {
    expect(reminderNote([row('QUEUED', '2027-01-10T08:00:00Z')], now)).toContain('being sent now');
    expect(reminderNote([row('SENT', '2027-01-10T08:00:00Z')], now)).toContain('has been sent');
  });
  it('says when there is none', () => {
    expect(reminderNote([], now)).toContain('No departure reminder is set');
  });
});
