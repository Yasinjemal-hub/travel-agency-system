import { CasePriority, CaseStatus, UserNotificationType, UserRole } from '@prisma/client';
import { notificationsFor } from '../events/event-notifications';
import { customerMessagesFor } from '../events/customer-messages.rules';
import { customerEmailsFor } from '../events/customer-emails.rules';
import { EVENT, StoredEvent } from '../events/event-types';
import { SupportSlaService } from '../scheduler/support-sla.service';

describe('Support Workflow Automation & Privacy Rules (Phase 4.7)', () => {
  describe('Case Creation Workflow', () => {
    it('creates in-app staff notification for new support case and notifies support agents / managers', () => {
      const event: StoredEvent<'support_case.created'> = {
        id: 'ev-1',
        type: EVENT.SUPPORT_CASE_CREATED,
        aggregateType: 'support_cases',
        aggregateId: 'case-101',
        actorId: null, // customer created
        dedupeKey: 'support_case.created:case-101',
        payload: {
          caseId: 'case-101',
          caseNumber: 'SUP-2026-0001',
          customerId: 'cust-1',
          subject: 'Flight cancellation request',
          priority: CasePriority.MEDIUM,
          createdBy: null,
          assignedTo: null,
        },
      };

      const notifications = notificationsFor(event);
      expect(notifications.length).toBe(1);
      expect(notifications[0].title).toBe('New support case SUP-2026-0001');
      expect(notifications[0].roles).toEqual([UserRole.SUPPORT_AGENT, UserRole.MANAGER]);
    });

    it('creates high priority alert for URGENT or HIGH priority support cases', () => {
      const urgentEvent: StoredEvent<'support_case.created'> = {
        id: 'ev-2',
        type: EVENT.SUPPORT_CASE_CREATED,
        aggregateType: 'support_cases',
        aggregateId: 'case-urgent',
        actorId: null,
        dedupeKey: 'support_case.created:case-urgent',
        payload: {
          caseId: 'case-urgent',
          caseNumber: 'SUP-2026-0002',
          customerId: 'cust-1',
          subject: 'Stranded at airport',
          priority: CasePriority.URGENT,
          createdBy: null,
          assignedTo: null,
        },
      };

      const notifications = notificationsFor(urgentEvent);
      expect(notifications[0].title).toContain('[HIGH PRIORITY]');
    });

    it('generates customer confirmation messages across configured channels (Email & Telegram)', () => {
      const event: StoredEvent<'support_case.created'> = {
        id: 'ev-1',
        type: EVENT.SUPPORT_CASE_CREATED,
        aggregateType: 'support_cases',
        aggregateId: 'case-101',
        actorId: null,
        dedupeKey: 'support_case.created:case-101',
        payload: {
          caseId: 'case-101',
          caseNumber: 'SUP-2026-0001',
          customerId: 'cust-1',
          subject: 'Flight cancellation request',
          priority: CasePriority.MEDIUM,
          createdBy: null,
          assignedTo: null,
        },
      };

      // Email confirmation
      const emails = customerEmailsFor(event);
      expect(emails.length).toBe(1);
      expect(emails[0].template).toBe('support_confirmation');
      expect(emails[0].data.caseNumber).toBe('SUP-2026-0001');

      // Telegram confirmation
      const telegramMessages = customerMessagesFor(event);
      expect(telegramMessages.length).toBe(1);
      expect(telegramMessages[0].body).toContain('SUP-2026-0001');
    });
  });

  describe('Case Assignment Workflow', () => {
    it('notifies assigned agent on case assignment', () => {
      const event: StoredEvent<'support_case.assigned'> = {
        id: 'ev-assign',
        type: EVENT.SUPPORT_CASE_ASSIGNED,
        aggregateType: 'support_cases',
        aggregateId: 'case-101',
        actorId: 'admin-id',
        dedupeKey: 'support_case.assigned:case-101:1',
        payload: {
          caseId: 'case-101',
          caseNumber: 'SUP-2026-0001',
          customerId: 'cust-1',
          subject: 'Flight cancellation request',
          priority: CasePriority.MEDIUM,
          createdBy: null,
          assignedTo: 'support-agent-1',
        },
      };

      const notifications = notificationsFor(event);
      expect(notifications.length).toBe(1);
      expect(notifications[0].type).toBe(UserNotificationType.SUPPORT_CASE_ASSIGNED);
      expect(notifications[0].userIds).toEqual(['support-agent-1']);
    });
  });

  describe('Customer Response vs. Internal Note Privacy', () => {
    it('public responses are dispatched to the customer with response text', () => {
      const responseEvent: StoredEvent<'support_case.response_added'> = {
        id: 'ev-resp',
        type: EVENT.SUPPORT_CASE_RESPONSE_ADDED,
        aggregateType: 'support_cases',
        aggregateId: 'case-101',
        actorId: 'agent-1',
        dedupeKey: 'support_case.response:comment-1',
        payload: {
          caseId: 'case-101',
          caseNumber: 'SUP-2026-0001',
          customerId: 'cust-1',
          subject: 'Flight inquiry',
          priority: CasePriority.MEDIUM,
          createdBy: null,
          assignedTo: 'agent-1',
          commentId: 'comment-1',
          response: 'We have contacted the airline on your behalf and are awaiting their response.',
          authorId: 'agent-1',
          isCustomerReply: false,
        },
      };

      const emails = customerEmailsFor(responseEvent);
      expect(emails.length).toBe(1);
      expect(emails[0].template).toBe('support_update');
      expect(emails[0].data.update).toContain('We have contacted the airline');

      const tgMessages = customerMessagesFor(responseEvent);
      expect(tgMessages.length).toBe(1);
      expect(tgMessages[0].body).toContain('We have contacted the airline');
    });

    it('customer reply notifies the assigned support agent', () => {
      const customerReplyEvent: StoredEvent<'support_case.response_added'> = {
        id: 'ev-reply',
        type: EVENT.SUPPORT_CASE_RESPONSE_ADDED,
        aggregateType: 'support_cases',
        aggregateId: 'case-101',
        actorId: null,
        dedupeKey: 'support_case.response:cust-comm-1',
        payload: {
          caseId: 'case-101',
          caseNumber: 'SUP-2026-0001',
          customerId: 'cust-1',
          subject: 'Flight inquiry',
          priority: CasePriority.MEDIUM,
          createdBy: null,
          assignedTo: 'agent-1',
          commentId: 'cust-comm-1',
          response: 'Here is my ticket number: 071-1234567890',
          authorId: null,
          isCustomerReply: true,
        },
      };

      // Customer reply alerts staff
      const staffNotifications = notificationsFor(customerReplyEvent);
      expect(staffNotifications.length).toBe(1);
      expect(staffNotifications[0].title).toContain('Customer response');
      expect(staffNotifications[0].userIds).toEqual(['agent-1']);

      // Customer reply does NOT notify the customer themselves
      expect(customerEmailsFor(customerReplyEvent)).toEqual([]);
      expect(customerMessagesFor(customerReplyEvent)).toEqual([]);
    });
  });

  describe('Case Resolution Workflow', () => {
    it('notifies customer via Email and Telegram when case is resolved', () => {
      const event: StoredEvent<'support_case.resolved'> = {
        id: 'ev-res',
        type: EVENT.SUPPORT_CASE_RESOLVED,
        aggregateType: 'support_cases',
        aggregateId: 'case-101',
        actorId: 'agent-1',
        dedupeKey: 'support_case.resolved:case-101',
        payload: {
          caseId: 'case-101',
          caseNumber: 'SUP-2026-0001',
          customerId: 'cust-1',
          subject: 'Flight cancellation request',
          priority: CasePriority.MEDIUM,
          createdBy: 'agent-1',
          assignedTo: 'agent-1',
        },
      };

      const emails = customerEmailsFor(event);
      expect(emails.length).toBe(1);
      expect(emails[0].template).toBe('support_update');
      expect(emails[0].data.update).toContain('resolved');

      const tgMessages = customerMessagesFor(event);
      expect(tgMessages.length).toBe(1);
      expect(tgMessages[0].body).toContain('resolved');
    });
  });

  describe('Support SLA & Unassigned Monitor', () => {
    let mockPrisma: any;
    let slaService: SupportSlaService;

    beforeEach(() => {
      mockPrisma = {
        supportCase: {
          findMany: jest.fn(),
          count: jest.fn(),
        },
        domainEvent: {
          count: jest.fn().mockResolvedValue(0),
          createMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      slaService = new SupportSlaService(mockPrisma);
    });

    it('detects unassigned cases pending for > 30 minutes and emits alert event', async () => {
      const now = new Date('2026-11-24T12:00:00Z');
      const oldCreatedAt = new Date('2026-11-24T11:15:00Z'); // 45 min ago

      // 1st call: unassigned cases
      mockPrisma.supportCase.findMany
        .mockResolvedValueOnce([
          {
            id: 'unassigned-case-1',
            reference: 'SUP-2026-0099',
            customerId: 'cust-1',
            subject: 'Help needed',
            priority: CasePriority.HIGH,
            createdAt: oldCreatedAt,
            createdBy: null,
          },
        ])
        // 2nd call: open cases for SLA check
        .mockResolvedValueOnce([]);

      const result = await slaService.runSlaCheck(now);

      expect(result.unassignedAlerts).toBe(1);
      expect(mockPrisma.domainEvent.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.arrayContaining([
            expect.objectContaining({
              type: EVENT.SUPPORT_CASE_UNASSIGNED,
              aggregateId: 'unassigned-case-1',
            }),
          ]),
        }),
      );
    });

    it('detects overdue SLA when URGENT case has no first response after 2 hours', async () => {
      const now = new Date('2026-11-24T12:00:00Z');
      const urgentCreatedAt = new Date('2026-11-24T09:00:00Z'); // 3 hours ago (SLA is 2h)

      mockPrisma.supportCase.findMany
        .mockResolvedValueOnce([]) // unassigned
        .mockResolvedValueOnce([
          {
            id: 'urgent-breached',
            reference: 'SUP-2026-0077',
            customerId: 'cust-1',
            subject: 'Urgent emergency flight change',
            priority: CasePriority.URGENT,
            assignedTo: 'agent-1',
            createdBy: null,
            createdAt: urgentCreatedAt,
            firstResponseAt: null, // breached
          },
        ]);

      const result = await slaService.runSlaCheck(now);

      expect(result.slaBreachAlerts).toBe(1);
      expect(mockPrisma.domainEvent.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.arrayContaining([
            expect.objectContaining({
              type: EVENT.SUPPORT_CASE_SLA_BREACHED,
              aggregateId: 'urgent-breached',
            }),
          ]),
        }),
      );
    });
  });
});
