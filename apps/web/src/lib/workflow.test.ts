import { describe, expect, it } from 'vitest';
import { ALLOWED_TRANSITIONS as API_INQUIRY } from '../../../api/src/modules/inquiries/inquiry-status-machine';
import { ALLOWED_TICKET_TRANSITIONS as API_TICKET, EVIDENCE_REQUIRED } from '../../../api/src/modules/sales/sale-status-machine';
import { ALLOWED_PAYMENT_TRANSITIONS as API_PAYMENT, ALL_PAYMENT_METHODS } from '../../../api/src/modules/payments/payment-rules';
import { ALLOWED_TRANSITIONS as API_CASE, OWNER_REQUIRED_STATUSES } from '../../../api/src/modules/support/support-status-machine';
import {
  CASE_OWNER_REQUIRED,
  CASE_TRANSITIONS,
  INQUIRY_TRANSITIONS,
  PAYMENT_METHODS,
  PAYMENT_TRANSITIONS,
  TICKET_EVIDENCE_REQUIRED,
  TICKET_TRANSITIONS,
  caseStatusTargets,
  inquiryTargetLabel,
  manualInquiryTargets,
  saleStatusChoices,
} from './workflow';

const same = (ui: Record<string, readonly string[]>, api: Record<string, readonly string[]>) => {
  expect(Object.keys(ui).sort()).toEqual(Object.keys(api).sort());
  for (const k of Object.keys(api)) expect([k, [...ui[k]].sort()]).toEqual([k, [...api[k]].sort()]);
};

it('closing after the options were sent is offered as the customer declining', () => {
  expect(inquiryTargetLabel('RESPONSE_SENT', 'CLOSED')).toBe('Customer declined (close)');
  expect(inquiryTargetLabel('RESPONSE_SENT', 'CANCELLED')).toBe('Cancelled');
});

describe('status tables match the API state machines', () => {
  it('inquiries', () => same(INQUIRY_TRANSITIONS, API_INQUIRY));
  it('sales', () => same(TICKET_TRANSITIONS, API_TICKET));
  it('payments', () => same(PAYMENT_TRANSITIONS, API_PAYMENT));
  it('support cases', () => same(CASE_TRANSITIONS, API_CASE));
  it('support statuses that need an owner', () => expect([...CASE_OWNER_REQUIRED].sort()).toEqual([...OWNER_REQUIRED_STATUSES].sort()));
  it('payment methods', () => expect([...PAYMENT_METHODS]).toEqual([...ALL_PAYMENT_METHODS]));
  it('every sale status the API refuses by hand is explained in the UI', () => {
    for (const s of Object.keys(EVIDENCE_REQUIRED)) expect(TICKET_EVIDENCE_REQUIRED).toHaveProperty(s);
  });
});

describe('choices offered to staff', () => {
  it('inquiry: assigning, pricing and converting have their own buttons, so they are not offered as plain status changes', () => {
    expect(manualInquiryTargets('NEW', 'SALES_AGENT')).toEqual(['CANCELLED']);
    expect(manualInquiryTargets('IN_PROGRESS', 'SALES_AGENT')).toEqual(['CANCELLED']);
    expect(manualInquiryTargets('PRICE_CONFIRMED', 'SALES_AGENT')).toEqual(['RESPONSE_SENT', 'IN_PROGRESS', 'CANCELLED']);
    expect(manualInquiryTargets('RESPONSE_SENT', 'SALES_AGENT')).toEqual(['IN_PROGRESS', 'CLOSED', 'CANCELLED']);
  });

  it('inquiry: only managers reopen closed or cancelled inquiries', () => {
    for (const role of ['SALES_AGENT', 'ADMIN'] as const) {
      expect(manualInquiryTargets('CLOSED', role)).toEqual([]);
      expect(manualInquiryTargets('CANCELLED', role)).toEqual([]);
    }
    expect(manualInquiryTargets('CLOSED', 'MANAGER')).toEqual(['IN_PROGRESS']);
    expect(manualInquiryTargets('CANCELLED', 'MANAGER')).toEqual(['IN_PROGRESS']);
    expect(manualInquiryTargets('CONVERTED_TO_SALE', 'ADMIN')).toEqual([]);
  });

  it('sale: automatic statuses are shown but disabled with the reason', () => {
    const c = saleStatusChoices('RESERVED');
    expect(c.find((x) => x.status === 'PAID')?.disabledReason).toMatch(/automatically/);
    expect(c.find((x) => x.status === 'CANCELLED')?.disabledReason).toBeUndefined();
    expect(saleStatusChoices('PAID').find((x) => x.status === 'TICKET_ISSUED')?.disabledReason).toMatch(/ticket number/);
  });

  it('support: only managers and administrators reopen a closed case', () => {
    expect(caseStatusTargets('CLOSED', 'SUPPORT_AGENT')).toEqual([]);
    expect(caseStatusTargets('CLOSED', 'ADMIN')).toEqual(['IN_PROGRESS']);
    expect(caseStatusTargets('RESOLVED', 'SUPPORT_AGENT')).toEqual(['IN_PROGRESS']); // SUP-03: closing is for managers
    expect(caseStatusTargets('RESOLVED', 'MANAGER')).toEqual(['IN_PROGRESS', 'CLOSED']);
  });
});
