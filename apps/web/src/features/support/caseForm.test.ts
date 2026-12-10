import { describe, expect, it } from 'vitest';
import { EMPTY_CASE, caseSchema, readCaseQuery, toCasePayload, writeCaseQuery, type CaseFormValues } from './caseForm';

const v: CaseFormValues = { ...EMPTY_CASE, customerId: 'c1', subject: ' Change return date ', description: 'Customer wants to return later.' };
const errors = (x: Partial<CaseFormValues>) => {
  const r = caseSchema.safeParse({ ...v, ...x });
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
};

describe('new case rules', () => {
  it('accepts a complete case', () => expect(errors({})).toEqual({}));
  it('needs the customer, a subject and what happened', () => {
    expect(errors({ customerId: undefined })).toHaveProperty('customerId', 'Choose the customer');
    expect(errors({ subject: '  ' })).toHaveProperty('subject', 'Required');
    expect(errors({ description: '' })).toHaveProperty('description', 'Required');
  });
});

describe('case payload', () => {
  it('trims text; an assignee is only sent by someone who may pick staff', () => {
    expect(toCasePayload({ ...v, assignedTo: 'u1', saleId: 's1' }, false)).toEqual({ customerId: 'c1', subject: 'Change return date', description: 'Customer wants to return later.', priority: 'MEDIUM', channel: 'phone', saleId: 's1' });
    expect(toCasePayload({ ...v, assignedTo: 'u1' }, true).assignedTo).toBe('u1');
  });
});

describe('list view: open (default) / finished / all', () => {
  it('reads the view into the API filter', () => {
    expect(readCaseQuery(new URLSearchParams('')).params.open).toBe('true');
    expect(readCaseQuery(new URLSearchParams('open=false')).params.open).toBe('false');
    expect(readCaseQuery(new URLSearchParams('open=all')).params.open).toBeUndefined();
    expect(readCaseQuery(new URLSearchParams('open=all')).view).toBe('all');
  });
  it('writes the default view as no parameter, others explicitly', () => {
    expect(writeCaseQuery({ q: 'x' }, 'true').toString()).toBe('q=x');
    expect(writeCaseQuery({}, 'false').toString()).toBe('open=false');
    expect(writeCaseQuery({ page: 2 }, 'all').toString()).toBe('page=2&open=all');
  });
});
