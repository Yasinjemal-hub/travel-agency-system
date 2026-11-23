import { Injectable } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import { filter, map } from 'rxjs/operators';

export interface ConversationEvent {
  type: 'message.created' | 'conversation.updated' | 'message.read';
  conversationId: string;
  customerId: string;
  data: any;
  timestamp: string;
}

@Injectable()
export class ConversationEventsService {
  private readonly event$ = new Subject<ConversationEvent>();

  publish(event: ConversationEvent) {
    this.event$.next(event);
  }

  /**
   * Stream for a specific customer or conversation.
   * Matches either the conversationId or the customerId.
   */
  streamForConversation(conversationId: string): Observable<MessageEvent> {
    return this.event$.asObservable().pipe(
      filter((e) => e.conversationId === conversationId),
      map((e) => ({
        data: JSON.stringify(e),
      } as MessageEvent)),
    );
  }

  /**
   * Stream for customer portal: gets events for any conversation belonging to this customer.
   */
  streamForCustomer(customerId: string): Observable<MessageEvent> {
    return this.event$.asObservable().pipe(
      filter((e) => e.customerId === customerId),
      map((e) => ({
        data: JSON.stringify(e),
      } as MessageEvent)),
    );
  }

  /**
   * Stream for staff: receives inbox events across conversations.
   */
  streamForStaff(assignedToUserId?: string): Observable<MessageEvent> {
    return this.event$.asObservable().pipe(
      filter((e) => {
        if (!assignedToUserId) return true;
        return !e.data?.assignedTo || e.data.assignedTo === assignedToUserId || e.type === 'message.created';
      }),
      map((e) => ({
        data: JSON.stringify(e),
      } as MessageEvent)),
    );
  }
}
