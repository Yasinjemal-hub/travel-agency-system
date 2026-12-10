import { describe, expect, it } from 'vitest';
import { filterStaff, generateTempPassword, ROLE_LABEL, staffCreateSchema, staffEditSchema, tempPasswordSchema, type StaffUser } from './staffForm';

const u = (over: Partial<StaffUser>): StaffUser => ({
  id: 'x', name: 'Abebe Kebede', email: 'abebe@agency.et', role: 'SALES_AGENT', isActive: true,
  mustChangePassword: false, lastLoginAt: null, createdAt: '2026-11-01T08:00:00Z', ...over,
});

describe('staff create form', () => {
  const valid = { name: '  Sara Tadesse ', email: 'sara@agency.et', role: 'SUPPORT_AGENT', temporaryPassword: 'Welcome2026' };

  it('accepts a complete new staff member and trims the name', () => {
    const r = staffCreateSchema.safeParse(valid);
    expect(r.success && r.data.name).toBe('Sara Tadesse');
  });

  it('requires name, a valid email and a role', () => {
    const r = staffCreateSchema.safeParse({ ...valid, name: ' ', email: 'not-an-email', role: '' });
    expect(r.success).toBe(false);
    const fields = r.success ? [] : r.error.issues.map((i) => i.path[0]).sort();
    expect(fields).toEqual(['email', 'name', 'role']);
  });

  it('applies the API password rule: 8+ characters with letters and numbers', () => {
    for (const bad of ['short1', 'onlyletters', '12345678']) {
      expect([bad, staffCreateSchema.safeParse({ ...valid, temporaryPassword: bad }).success]).toEqual([bad, false]);
    }
    expect(tempPasswordSchema.safeParse({ temporaryPassword: 'abc12345' }).success).toBe(true);
  });

  it('edit form has no password field', () => {
    const r = staffEditSchema.safeParse({ name: 'A', email: 'a@b.et', role: 'MANAGER' });
    expect(r.success && Object.keys(r.data).sort()).toEqual(['email', 'name', 'role']);
  });
});

describe('generateTempPassword', () => {
  it('always satisfies the API password rule and differs between calls', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const p = generateTempPassword();
      expect(tempPasswordSchema.safeParse({ temporaryPassword: p }).success).toBe(true);
      seen.add(p);
    }
    expect(seen.size).toBeGreaterThan(45);
  });
});

describe('filterStaff (client-side over all pages)', () => {
  const list = [
    u({ id: '1', name: 'Abebe Kebede', role: 'SALES_AGENT', isActive: true }),
    u({ id: '2', name: 'Hana Girma', email: 'hana@agency.et', role: 'FINANCE_OFFICER', isActive: false }),
    u({ id: '3', name: 'Meron T', email: 'meron@agency.et', role: 'SALES_AGENT', isActive: false }),
  ];
  it('filters by role, status and text (name or email, any case)', () => {
    expect(filterStaff(list, { role: 'SALES_AGENT' }).map((x) => x.id)).toEqual(['1', '3']);
    expect(filterStaff(list, { status: 'inactive' }).map((x) => x.id)).toEqual(['2', '3']);
    expect(filterStaff(list, { status: 'active' }).map((x) => x.id)).toEqual(['1']);
    expect(filterStaff(list, { q: 'HANA@' }).map((x) => x.id)).toEqual(['2']);
    expect(filterStaff(list, { q: 'meron', role: 'SALES_AGENT', status: 'inactive' }).map((x) => x.id)).toEqual(['3']);
    expect(filterStaff(list, {}).length).toBe(3);
  });
});

it('every role has a readable label', () => {
  expect(ROLE_LABEL).toEqual({ ADMIN: 'Administrator', MANAGER: 'Manager', SALES_AGENT: 'Sales agent', SUPPORT_AGENT: 'Support agent', FINANCE_OFFICER: 'Finance officer' });
});
