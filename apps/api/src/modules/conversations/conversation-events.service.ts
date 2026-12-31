import { Injectable } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import { filter, map } from 'rxjs/operators';
import { canSeeConversation, StaffActor } from './conversation-access';

export interface ConversationEvent {
  type: 'message.created' | 'conversation.updated' | 'message.read';
  conversationId: string;
  customerId: string;
  /** Who owns the chat now (null = unassigned): decides which staff receive the event. Never sent out. */
  assignedTo: string | null;
  /** Set when the owner changed: whoever could see the chat until now is told as well, so their screen lets go of it. */
  previousAssignedTo?: string | null;
  data: any;
  timestamp: string;
}

const toMessage = ({ assignedTo: _to, previousAssignedTo: _from, ...e }: ConversationEvent) => ({ data: JSON.stringify(e, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) }) as MessageEvent; // Telegram message ids are bigint

const reaches = (e: ConversationEvent, staff: StaffActor) =>
  canSeeConversation(staff, e.assignedTo) || (e.previousAssignedTo !== undefined && canSeeConversation(staff, e.previousAssignedTo));

@Injectable()
export class ConversationEventsService {
  private readonly event$ = new Subject<ConversationEvent>();

  publish(event: ConversationEvent) {
    this.event$.next(event);
  }

  /**
   * Stream for one conversation. For staff, pass who is listening: access is checked per event, because the chat may be
   * given to somebody else while the stream is open.
   */
  streamForConversation(conversationId: string, staff?: StaffActor): Observable<MessageEvent> {
    return this.event$.asObservable().pipe(
      filter((e) => e.conversationId === conversationId && (!staff || reaches(e, staff))),
      map(toMessage),
    );
  }

  /**
   * Stream for customer portal: gets events for any conversation belonging to this customer.
   */
  streamForCustomer(customerId: string): Observable<MessageEvent> {
    return this.event$.asObservable().pipe(
      filter((e) => e.customerId === customerId),
      map(toMessage),
    );
  }

  /**
   * Stream for staff: events of the conversations this person may open.
   */
  streamForStaff(staff: StaffActor): Observable<MessageEvent> {
    return this.event$.asObservable().pipe(
      filter((e) => reaches(e, staff)),
      map(toMessage),
    );
  }
}
