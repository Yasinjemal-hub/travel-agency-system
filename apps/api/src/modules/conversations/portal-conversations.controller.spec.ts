import { NotFoundException } from '@nestjs/common';
import { firstValueFrom, take, toArray } from 'rxjs';
import { ConversationEventsService } from './conversation-events.service';
import { PortalConversationsController } from './portal-conversations.controller';

/**
 * A customer may only stream a conversation that is theirs. The ownership check must run BEFORE the stream opens, so a
 * foreign or unknown conversation is a plain 404 and no event (message text, names) is ever sent to the wrong customer.
 */
describe('PortalConversationsController: per-conversation stream', () => {
  const OWNER = 'cust-owner';
  const OTHER = 'cust-other';
  const CONV = '0b5f1b0e-7a3c-4d7e-9f61-1c2d3e4f5a6b';
  const req = (customerId: string) => ({ user: { customerId } }) as never;

  let events: ConversationEventsService;
  let service: { assertCustomerOwnsConversation: jest.Mock };
  let controller: PortalConversationsController;

  beforeEach(() => {
    events = new ConversationEventsService();
    service = {
      assertCustomerOwnsConversation: jest.fn(async (customerId: string, id: string) => {
        if (customerId !== OWNER || id !== CONV) throw new NotFoundException('Conversation not found');
        return undefined;
      }),
    };
    controller = new PortalConversationsController(service as never, events);
  });

  const publish = () =>
    events.publish({ type: 'message.created', conversationId: CONV, customerId: OWNER, assignedTo: null, data: { message: { body: 'secret' }, customerName: 'Abebe' }, timestamp: new Date().toISOString() });

  it("refuses another customer's conversation with 404 before any stream exists", async () => {
    await expect(Promise.resolve().then(() => controller.streamConversation(req(OTHER), CONV))).rejects.toBeInstanceOf(NotFoundException);
    expect(service.assertCustomerOwnsConversation).toHaveBeenCalledWith(OTHER, CONV);
  });

  it('the owner receives the events of their conversation', async () => {
    const stream = await controller.streamConversation(req(OWNER), CONV);
    const got = firstValueFrom(stream.pipe(take(1), toArray()));
    publish();
    const [ev] = await got;
    expect(JSON.parse(ev.data as string)).toMatchObject({ conversationId: CONV, customerId: OWNER });
  });
});
