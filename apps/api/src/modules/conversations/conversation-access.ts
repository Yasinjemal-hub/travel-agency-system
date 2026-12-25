import { Prisma, UserRole } from '@prisma/client';
import { hasPermission } from '../../common/constants/permissions.matrix';

export interface StaffActor {
  id: string;
  role: UserRole;
}

/**
 * Who may open a chat (SRS table 3.8a, SEC-03): the same rule as inquiries and support cases. Agents see their own chats and
 * the unassigned ones they can pick up; managers and administrators oversee all; finance reads all, as it does support cases.
 */
const OWN_AND_UNASSIGNED: readonly UserRole[] = [UserRole.SALES_AGENT, UserRole.SUPPORT_AGENT];
const OVERSEERS: readonly UserRole[] = [UserRole.ADMIN, UserRole.MANAGER];

export const canSeeConversation = (actor: StaffActor, assignedTo: string | null) => !OWN_AND_UNASSIGNED.includes(actor.role) || assignedTo === null || assignedTo === actor.id;

export const conversationScope = (actor: StaffActor): Prisma.ConversationWhereInput =>
  OWN_AND_UNASSIGNED.includes(actor.role) ? { OR: [{ assignedTo: actor.id }, { assignedTo: null }] } : {};

/** Managers and administrators give a chat to anyone; an agent takes one, or releases their own. */
export const mayAssignConversation = (actor: StaffActor, to: string | null | undefined) => OVERSEERS.includes(actor.role) || !to || to === actor.id;

/** Roles that may answer customers, and so may own a chat. */
export const canAnswer = (role: UserRole) => hasPermission(role, 'CONVERSATIONS', 'UPDATE');

/** Reading clears the unread badge only for whoever has to answer: the owner, or anyone who may pick up an unassigned chat. */
export const readingCounts = (actor: StaffActor, assignedTo: string | null) => canAnswer(actor.role) && (assignedTo === null || assignedTo === actor.id);
