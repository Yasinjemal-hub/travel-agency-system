import { describe, expect, it } from 'vitest';
import { changePasswordSchema } from './passwordSchema';

const first = (r: ReturnType<typeof changePasswordSchema.safeParse>, field: string) =>
  r.success ? undefined : r.error.issues.find((i) => i.path[0] === field)?.message;

describe('changePasswordSchema (same rule as the API: 8+ characters, letters and numbers)', () => {
  const ok = { currentPassword: 'Temp#Pass123', newPassword: 'Newpass2026', confirm: 'Newpass2026' };

  it('accepts a valid change', () => {
    expect(changePasswordSchema.safeParse(ok).success).toBe(true);
  });

  it('rejects a short password or one without numbers or letters', () => {
    for (const newPassword of ['short1', 'onlyletters', '1234567890']) {
      expect(first(changePasswordSchema.safeParse({ ...ok, newPassword, confirm: newPassword }), 'newPassword')).toBe('Use at least 8 characters with letters and numbers');
    }
  });

  it('requires the confirmation to match, and the new password to differ from the current one', () => {
    expect(first(changePasswordSchema.safeParse({ ...ok, confirm: 'Different2026' }), 'confirm')).toBe('Passwords do not match');
    expect(first(changePasswordSchema.safeParse({ ...ok, newPassword: ok.currentPassword, confirm: ok.currentPassword }), 'newPassword')).toBe('Choose a password different from the current one');
  });

  it('requires the current password', () => {
    expect(first(changePasswordSchema.safeParse({ ...ok, currentPassword: '' }), 'currentPassword')).toBe('Enter your current password');
  });
});
