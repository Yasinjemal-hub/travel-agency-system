import { UserRole } from '@prisma/client';
import { ConversationEvent, ConversationEventsService } from './conversation-events.service';

/** Live events carry message text, so they follow the same rule as the inbox list (SRS table 3.8a). */
describe('ConversationEventsService: who receives a live event', () => {
  const agent = { id: 'a1', role: UserRole.SALES_AGENT };
  const other = { id: 'a2', role: UserRole.SUPPORT_AGENT };
  const manager = { id: 'm1', role: UserRole.MANAGER };
  const event = (over: Partial<ConversationEvent> = {}): ConversationEvent => ({ type: 'message.created', conversationId: 'c1', customerId: 'k1', assignedTo: 'a1', data: { message: { body: 'secret' } }, timestamp: '', ...over });
  const receives = (who: { id: string; role: UserRole }, e: ConversationEvent) => {
    const service = new ConversationEventsService();
    const inbox: string[] = [];
    const open: string[] = [];
    service.streamForStaff(who).subscribe((m) => inbox.push(m.data as string));
    service.streamForConversation('c1', who).subscribe((m) => open.push(m.data as string));
    service.publish(e);
    expect(inbox).toEqual(open);
    return inbox.length === 1;
  };

  it('an assigned chat: its owner and managers, not another agent', () => {
    expect([receives(agent, event()), receives(manager, event()), receives(other, event())]).toEqual([true, true, false]);
  });
  it('an unassigned chat: every agent', () => expect([receives(agent, event({ assignedTo: null })), receives(other, event({ assignedTo: null }))]).toEqual([true, true]));
  it('a reassignment also reaches whoever could see it until now, so their screen lets go of it', () => {
    const moved = event({ type: 'conversation.updated', assignedTo: 'a1', previousAssignedTo: 'a2', data: {} });
    expect(receives(other, moved)).toBe(true);
    expect(receives({ id: 'a3', role: UserRole.SALES_AGENT }, moved)).toBe(false);
  });
  it('customers still get their own events, without staff ids added by the filter', () => {
    const service = new ConversationEventsService();
    const got: string[] = [];
    service.streamForCustomer('k1').subscribe((m) => got.push(m.data as string));
    service.publish(event());
    expect(got).toHaveLength(1);
    expect(got[0]).not.toContain('a1');
  });
});

describe('a message that came from Telegram', () => {
  it('reaches an open inbox: its Telegram id is a bigint, which used to end the stream', () => {
    const events = new ConversationEventsService();
    const got: any[] = [];
    const failed = jest.fn();
    events.streamForConversation('c1').subscribe({ next: (m) => got.push(JSON.parse(m.data as string)), error: failed });
    for (const id of [5n, 6n]) events.publish({ type: 'message.created', conversationId: 'c1', customerId: 'x', assignedTo: null, data: { message: { telegramMessageId: id } }, timestamp: '' } as any);
    expect(got.map((e) => e.data.message.telegramMessageId)).toEqual(['5', '6']);
    expect(failed).not.toHaveBeenCalled();
  });
});
