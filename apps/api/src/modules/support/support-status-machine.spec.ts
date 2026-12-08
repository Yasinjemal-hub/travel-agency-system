import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CaseStatus, UserRole } from '@prisma/client';
import { ALLOWED_TRANSITIONS, isClosed, isFinished, minutesBetween, validateCaseTransition } from './support-status-machine';

const ALL = Object.values(CaseStatus);

describe('support case status machine', () => {
  it('has exactly the six SRS statuses (OPEN is shown as New)', () => {
    expect([...ALL].sort()).toEqual(['ASSIGNED', 'CLOSED', 'IN_PROGRESS', 'OPEN', 'RESOLVED', 'WAITING_FOR_CUSTOMER']);
    expect(Object.keys(ALLOWED_TRANSITIONS).sort()).toEqual([...ALL].sort());
  });

  const legal: Array<[CaseStatus, CaseStatus]> = [
    ['OPEN', 'IN_PROGRESS'],
    ['OPEN', 'WAITING_FOR_CUSTOMER'],
    ['OPEN', 'RESOLVED'],
    ['OPEN', 'CLOSED'],
    ['ASSIGNED', 'IN_PROGRESS'],
    ['ASSIGNED', 'WAITING_FOR_CUSTOMER'],
    ['ASSIGNED', 'RESOLVED'],
    ['ASSIGNED', 'CLOSED'],
    ['IN_PROGRESS', 'WAITING_FOR_CUSTOMER'],
    ['IN_PROGRESS', 'RESOLVED'],
    ['IN_PROGRESS', 'CLOSED'],
    ['WAITING_FOR_CUSTOMER', 'IN_PROGRESS'],
    ['WAITING_FOR_CUSTOMER', 'RESOLVED'],
    ['WAITING_FOR_CUSTOMER', 'CLOSED'],
    ['RESOLVED', 'IN_PROGRESS'],
    ['RESOLVED', 'CLOSED'],
  ] as Array<[CaseStatus, CaseStatus]>;

  it.each(legal.filter(([, to]) => to !== 'CLOSED'))('%s -> %s is allowed for a support agent', (from, to) => {
    expect(() => validateCaseTransition(from, to, UserRole.SUPPORT_AGENT)).not.toThrow();
  });

  it.each(legal.filter(([, to]) => to === 'CLOSED'))('SUP-03: %s -> %s is for a manager or admin only', (from, to) => {
    for (const role of [UserRole.MANAGER, UserRole.ADMIN]) expect(() => validateCaseTransition(from, to, role)).not.toThrow();
    for (const role of [UserRole.SUPPORT_AGENT, UserRole.SALES_AGENT, UserRole.FINANCE_OFFICER]) {
      expect(() => validateCaseTransition(from, to, role)).toThrow(ForbiddenException);
    }
  });

  it('every pair not in the legal list is rejected with INVALID_STATUS_TRANSITION', () => {
    const legalKeys = new Set(legal.map(([a, b]) => `${a}>${b}`));
    // CLOSED -> IN_PROGRESS is legal for managers only (checked below), so it is excluded here.
    legalKeys.add('CLOSED>IN_PROGRESS');
    let checked = 0;
    for (const from of ALL) {
      for (const to of ALL) {
        if (from === to || legalKeys.has(`${from}>${to}`)) continue;
        checked++;
        try {
          validateCaseTransition(from, to, UserRole.ADMIN);
          throw new Error(`${from} -> ${to} should be rejected`);
        } catch (e: any) {
          expect(e).toBeInstanceOf(BadRequestException);
          expect(e.getResponse().code).toBe('INVALID_STATUS_TRANSITION');
        }
      }
    }
    expect(checked).toBe(6 * 5 - legalKeys.size);
  });

  it('staying in the same status is a no-op for everybody', () => {
    for (const s of ALL) expect(() => validateCaseTransition(s, s, UserRole.SUPPORT_AGENT)).not.toThrow();
  });

  it('only Manager and Admin can reopen a CLOSED case', () => {
    for (const role of [UserRole.SUPPORT_AGENT, UserRole.SALES_AGENT, UserRole.FINANCE_OFFICER]) {
      try {
        validateCaseTransition('CLOSED', 'IN_PROGRESS', role);
        throw new Error('should be forbidden');
      } catch (e: any) {
        expect(e).toBeInstanceOf(ForbiddenException);
        expect(e.getResponse().code).toBe('REOPEN_FORBIDDEN');
      }
    }
    for (const role of [UserRole.MANAGER, UserRole.ADMIN]) expect(() => validateCaseTransition('CLOSED', 'IN_PROGRESS', role)).not.toThrow();
  });

  it('a CLOSED case cannot jump straight to RESOLVED / OPEN / ASSIGNED / WAITING even for an admin', () => {
    for (const to of ['OPEN', 'ASSIGNED', 'RESOLVED', 'WAITING_FOR_CUSTOMER'] as CaseStatus[]) {
      expect(() => validateCaseTransition('CLOSED', to, UserRole.ADMIN)).toThrow(BadRequestException);
    }
  });

  it('nothing goes back to OPEN', () => {
    for (const from of ALL) if (from !== 'OPEN') expect(ALLOWED_TRANSITIONS[from]).not.toContain('OPEN');
  });

  it('finished / closed helpers', () => {
    expect(ALL.filter(isFinished).sort()).toEqual(['CLOSED', 'RESOLVED']);
    expect(ALL.filter(isClosed)).toEqual(['CLOSED']);
  });
});

describe('minutesBetween', () => {
  const t = (s: string) => new Date(s);
  it('counts whole minutes', () => {
    expect(minutesBetween(t('2026-01-01T10:00:00Z'), t('2026-01-01T11:30:59Z'))).toBe(90);
  });
  it('is null while either end is missing', () => {
    expect(minutesBetween(t('2026-01-01T10:00:00Z'), null)).toBeNull();
    expect(minutesBetween(undefined, t('2026-01-01T10:00:00Z'))).toBeNull();
  });
  it('never goes negative (clock skew)', () => {
    expect(minutesBetween(t('2026-01-01T10:00:10Z'), t('2026-01-01T10:00:00Z'))).toBe(0);
  });
});
