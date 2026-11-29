import { NotificationChannel, UserRole } from '@prisma/client';
import { CustomersService } from './customers.service';
import { CustomerEmailService } from './customer-email.service';

/**
 * Role rules for the customer account agent and for staff e-mails to customers:
 *  - assign: ADMIN/MANAGER assign anyone (agent roles only) or unassign; SALES/SUPPORT agents claim an unassigned
 *    customer or release their own; FINANCE cannot.
 *  - e-mail: ADMIN/MANAGER any customer; SALES/SUPPORT agents only their own customers; FINANCE never.
 */
const ADMIN = { id: 'admin', role: UserRole.ADMIN };
const MANAGER = { id: 'manager', role: UserRole.MANAGER };
const HANA = { id: 'hana', role: UserRole.SALES_AGENT };
const KEBEDE = { id: 'kebede', role: UserRole.SALES_AGENT };
const SUPPORT = { id: 'support', role: UserRole.SUPPORT_AGENT };
const FINANCE = { id: 'finance', role: UserRole.FINANCE_OFFICER };

const USERS: Record<string, { isActive: boolean; role: UserRole }> = {
  hana: { isActive: true, role: UserRole.SALES_AGENT },
  kebede: { isActive: true, role: UserRole.SALES_AGENT },
  support: { isActive: true, role: UserRole.SUPPORT_AGENT },
  manager: { isActive: true, role: UserRole.MANAGER },
  finance: { isActive: true, role: UserRole.FINANCE_OFFICER },
  gone: { isActive: false, role: UserRole.SALES_AGENT },
};

function makeAssign(assignedAgentId: string | null) {
  const row = { id: 'c1', assignedAgentId };
  const tx: any = {
    customer: {
      findUnique: jest.fn(async (args: any) => (args.select?.assignedAgent ? { id: 'c1', assignedAgent: row.assignedAgentId ? { id: row.assignedAgentId } : null } : { ...row })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if ('assignedAgentId' in where && where.assignedAgentId !== row.assignedAgentId) return { count: 0 };
        row.assignedAgentId = data.assignedAgentId;
        return { count: 1 };
      }),
    },
    user: { findUnique: jest.fn(async ({ where }: any) => USERS[where.id] ?? null) },
    auditLog: { create: jest.fn() },
  };
  const prisma: any = { $transaction: (fn: any) => fn(tx) };
  return { svc: new CustomersService(prisma, {} as any), tx, row };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e: any) {
    return e.getResponse?.().code ?? e.message;
  }
};

describe('Customer account agent (assignAgent)', () => {
  it('a sales agent claims an unassigned customer (and it is audited)', async () => {
    const { svc, row, tx } = makeAssign(null);
    expect(await codeOf(svc.assignAgent('c1', {}, HANA))).toBe('OK');
    expect(row.assignedAgentId).toBe('hana');
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'ASSIGN_AGENT' }) }));
  });

  it("an agent cannot take another agent's customer, assign someone else, or release a customer that is not theirs", async () => {
    expect(await codeOf(makeAssign('hana').svc.assignAgent('c1', {}, KEBEDE))).toBe('ALREADY_ASSIGNED');
    expect(await codeOf(makeAssign(null).svc.assignAgent('c1', { assignedAgentId: 'kebede' }, HANA))).toBe('ASSIGN_FORBIDDEN');
    expect(await codeOf(makeAssign('hana').svc.assignAgent('c1', { assignedAgentId: null }, KEBEDE))).toBe('ASSIGN_FORBIDDEN');
  });

  it('an agent releases their own customer', async () => {
    const { svc, row } = makeAssign('support');
    expect(await codeOf(svc.assignAgent('c1', { assignedAgentId: null }, SUPPORT))).toBe('OK');
    expect(row.assignedAgentId).toBeNull();
  });

  it('a finance officer cannot assign', async () => {
    expect(await codeOf(makeAssign(null).svc.assignAgent('c1', {}, FINANCE))).toBe('ASSIGN_FORBIDDEN');
  });

  it('admins and managers reassign anyone, but only to an active agent role', async () => {
    const { svc, row, tx } = makeAssign('hana');
    expect(await codeOf(svc.assignAgent('c1', { assignedAgentId: 'support' }, MANAGER))).toBe('OK');
    expect(row.assignedAgentId).toBe('support');
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'REASSIGN_AGENT' }) }));
    expect(await codeOf(svc.assignAgent('c1', { assignedAgentId: 'finance' }, ADMIN))).toBe('INVALID_AGENT');
    expect(await codeOf(svc.assignAgent('c1', { assignedAgentId: 'gone' }, ADMIN))).toBe('INVALID_AGENT');
    expect(await codeOf(svc.assignAgent('c1', { assignedAgentId: null }, ADMIN))).toBe('OK');
    expect(row.assignedAgentId).toBeNull();
  });

  it('a claim that loses a race to another agent is refused, not overwritten', async () => {
    const { svc, row, tx } = makeAssign(null);
    tx.customer.updateMany.mockImplementationOnce(async () => ({ count: 0 })); // someone claimed it between read and write
    expect(await codeOf(svc.assignAgent('c1', {}, HANA))).toBe('ALREADY_ASSIGNED');
    expect(row.assignedAgentId).toBeNull();
  });
});

describe('E-mailing a customer (CustomerEmailService)', () => {
  it.each([
    [ADMIN, null, true],
    [MANAGER, 'hana', true],
    [HANA, 'hana', true],
    [SUPPORT, 'support', true],
    [HANA, 'kebede', false],
    [HANA, null, false],
    [FINANCE, 'finance', false],
  ])('%o on a customer assigned to %s -> %s', (actor, assigned, allowed) => {
    expect(CustomerEmailService.canEmail(actor, assigned)).toBe(allowed);
  });

  function makeEmail(customer: Record<string, unknown> | null, opts: { configured?: boolean; allowed?: boolean } = {}) {
    const provider = { allowsRecipient: () => opts.allowed ?? true };
    const registry: any = { enabled: (ch: NotificationChannel) => (ch === NotificationChannel.EMAIL && opts.configured !== false ? provider : undefined) };
    const messages: any = { enqueueEmail: jest.fn(async () => 'QUEUED') };
    const tx: any = { auditLog: { create: jest.fn() } };
    const prisma: any = {
      customer: { findUnique: jest.fn(async () => customer) },
      notification: { findUnique: jest.fn(async () => ({ id: 'n1', status: 'QUEUED' })) },
      $transaction: (fn: any) => fn(tx),
    };
    return { svc: new CustomerEmailService(prisma, registry, messages), messages, tx };
  }
  const good = { id: 'c1', email: 'traveller@example.com', isActive: true, emailOptOut: false, assignedAgentId: 'hana' };
  const msg = { subject: 'Your trip', message: 'Your ticket is ready.' };

  it('the assigned agent queues a STAFF_EMAIL with the notice template, and it is audited without the body', async () => {
    const { svc, messages, tx } = makeEmail(good);
    const r = await svc.send('c1', msg, HANA);
    expect(r.status).toBe('QUEUED');
    expect(messages.enqueueEmail).toHaveBeenCalledWith(tx, expect.objectContaining({ type: 'STAFF_EMAIL', template: 'notice', data: { title: 'Your trip', message: 'Your ticket is ready.' }, createdBy: 'hana', customerId: 'c1' }));
    const audit = tx.auditLog.create.mock.calls[0][0].data;
    expect(audit.action).toBe('EMAIL_SENT');
    expect(audit.after).toContain('Your trip');
    expect(audit.after).not.toContain('ticket is ready');
  });

  it('refuses agents on customers that are not theirs, and finance officers', async () => {
    expect(await codeOf(makeEmail(good).svc.send('c1', msg, KEBEDE))).toBe('EMAIL_FORBIDDEN');
    expect(await codeOf(makeEmail(good).svc.send('c1', msg, FINANCE))).toBe('EMAIL_FORBIDDEN');
  });

  it.each([
    ['EMAIL_OPT_OUT', { ...good, emailOptOut: true }, {}],
    ['NO_EMAIL', { ...good, email: null }, {}],
    ['NO_EMAIL', { ...good, email: 'not-an-address' }, {}],
    ['CUSTOMER_INACTIVE', { ...good, isActive: false }, {}],
    ['EMAIL_NOT_CONFIGURED', good, { configured: false }],
    ['TEST_MODE_RECIPIENT_BLOCKED', good, { allowed: false }],
  ])('refuses with %s and queues nothing', async (expected, customer, opts) => {
    const { svc, messages } = makeEmail(customer, opts);
    expect(await codeOf(svc.send('c1', msg, ADMIN))).toBe(expected);
    expect(messages.enqueueEmail).not.toHaveBeenCalled();
  });

  it('404 for an unknown customer', async () => {
    expect(await codeOf(makeEmail(null).svc.send('c1', msg, ADMIN))).toMatch(/not found/);
  });
});
