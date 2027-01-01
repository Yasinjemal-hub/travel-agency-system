import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type { TelegramFileItem } from '../shared/TelegramFile';

/** Somebody who wrote to the Telegram bot and is not linked to a customer yet (CR-002). */
export interface TelegramContact {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  telegramUserId: string | null;
  createdAt: string;
  lastSeenAt: string;
  /** A customer who already has this phone number. */
  customer: { id: string; fullName: string } | null;
  /** Newest first. */
  messages: Array<{ id: string; text: string; receivedAt: string; file?: TelegramFileItem | null }>;
}

export const contactName = (c: Pick<TelegramContact, 'firstName' | 'lastName' | 'username'>) =>
  [c.firstName, c.lastName].filter(Boolean).join(' ') || (c.username ? `@${c.username}` : 'No name');

/** What the new-customer form starts with. Passed as router state: a phone number does not belong in an address. */
export const contactPrefill = (c: Pick<TelegramContact, 'firstName' | 'lastName' | 'phone'>) => ({
  fullName: [c.firstName, c.lastName].filter(Boolean).join(' '),
  phone: c.phone ?? '',
});

/** The customer's Telegram tab, where the link is created; `contact` is the person it is then sent to. */
export const telegramTabPath = (customerId: string, contactId: string) => `/customers/${customerId}?tab=telegram&contact=${contactId}`;

export const useTelegramContacts = (p: { page: number; pageSize: number; q?: string }) =>
  useQuery({
    queryKey: ['telegram-contacts', p],
    queryFn: ({ signal }) => apiFetch<{ data: TelegramContact[]; total: number; page: number; pageSize: number }>('/telegram-chats/contacts', { query: p, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
