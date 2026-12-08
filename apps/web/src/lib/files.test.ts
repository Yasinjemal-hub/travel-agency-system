import { describe, expect, it } from 'vitest';
import { failureText, toAudience, type AudienceForm } from '@/features/messages/delivery';
import { fileProblem, fileSize, MAX_FILE_BYTES } from './files';

describe('files before upload', () => {
  it('accepts PDF, JPG and PNG up to 10 MB', () => {
    for (const name of ['a.pdf', 'b.JPG', 'c.jpeg', 'd.png']) expect(fileProblem({ name, size: MAX_FILE_BYTES })).toBeNull();
  });
  it('explains what is wrong', () => {
    expect(fileProblem({ name: 'a.exe', size: 10 })).toMatch(/only PDF/);
    expect(fileProblem({ name: 'a.pdf', size: MAX_FILE_BYTES + 1 })).toMatch(/10 MB/);
    expect(fileProblem({ name: 'a.pdf', size: 0 })).toMatch(/empty/);
  });
  it('shows sizes people can read', () => expect([fileSize(10), fileSize(2048), fileSize(1.5 * 1024 * 1024)]).toEqual(['1 KB', '2 KB', '1.5 MB']));
});

describe('broadcast audience', () => {
  const form: AudienceForm = { kind: 'travel', destination: '', airline: '', upcomingOnly: false, customers: [] };
  it('needs at least one criterion; "everyone" must be chosen on purpose', () => {
    expect(toAudience(form)).toBeNull();
    expect(toAudience({ ...form, kind: 'selected' })).toBeNull();
    expect(toAudience({ ...form, kind: 'everyone' })).toEqual({ everyone: true });
  });
  it('sends only the criteria of the chosen kind', () => {
    const full = { ...form, destination: ' dxb ', upcomingOnly: true, customers: [{ id: 'c1', name: 'A' }] };
    expect(toAudience(full)).toEqual({ destination: 'DXB', hasUpcomingTravel: true });
    expect(toAudience({ ...full, kind: 'selected' })).toEqual({ customerIds: ['c1'] });
  });
  it('TG-08: a blocked bot reads "Bot blocked"', () => expect(failureText('RECIPIENT_UNREACHABLE')).toBe('Bot blocked'));
});
