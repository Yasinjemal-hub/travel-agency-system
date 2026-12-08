import { z } from 'zod';
import { readListQuery, writeListQuery } from '@/lib/listQuery';
import type { CasePriority } from '@/lib/workflow';
import type { CaseListParams, CasePayload } from './api';

export interface CaseFormValues {
  customerId?: string;
  saleId?: string;
  subject: string;
  description: string;
  priority: CasePriority;
  channel: string;
  categoryId?: string;
  assignedTo?: string;
}

export const EMPTY_CASE: CaseFormValues = { subject: '', description: '', priority: 'MEDIUM', channel: 'phone' };

export const caseSchema = z.object({
  customerId: z.string({ required_error: 'Choose the customer' }).min(1, 'Choose the customer'),
  saleId: z.string().optional(),
  subject: z.string().trim().min(1, 'Required').max(500),
  description: z.string().trim().min(1, 'Required').max(10000),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
  channel: z.string().min(1),
  categoryId: z.string().optional(),
  assignedTo: z.string().optional(),
});

export function toCasePayload(v: CaseFormValues, canPickStaff: boolean): CasePayload {
  const body: CasePayload = {
    customerId: v.customerId,
    subject: v.subject.trim(),
    description: v.description.trim(),
    priority: v.priority,
    channel: v.channel,
    categoryId: v.categoryId || undefined,
    saleId: v.saleId || undefined,
    assignedTo: canPickStaff ? v.assignedTo || undefined : undefined,
  };
  for (const k of Object.keys(body) as (keyof CasePayload)[]) if (body[k] === undefined) delete body[k];
  return body;
}

/** "true" = open cases (the default view), "false" = resolved & closed, "all" = every case. */
export type CaseView = 'true' | 'false' | 'all';
const KEYS = ['q', 'status', 'priority', 'categoryId', 'assignedTo', 'escalated', 'sort', 'page', 'pageSize'] as const;

export function readCaseQuery(sp: URLSearchParams): { params: CaseListParams; view: CaseView } {
  const raw = sp.get('open');
  const view: CaseView = raw === 'all' ? 'all' : raw === 'false' ? 'false' : 'true';
  const params = readListQuery<CaseListParams>(sp, KEYS, ['page', 'pageSize']);
  return { params: { ...params, open: view === 'all' ? undefined : view }, view };
}

export function writeCaseQuery(p: Omit<CaseListParams, 'open'>, view: CaseView): URLSearchParams {
  const sp = writeListQuery({ ...p, open: undefined });
  if (view !== 'true') sp.set('open', view);
  return sp;
}
