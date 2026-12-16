import { humanize, type StatusMeta } from '@/lib/workflow';

export type DeliveryStatus = 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'CANCELLED';

export const DELIVERY_STATUS: Record<DeliveryStatus, StatusMeta> = {
  QUEUED: { label: 'Waiting', color: 'gold' },
  SENDING: { label: 'Sending', color: 'blue' },
  SENT: { label: 'Sent', color: 'green' },
  FAILED: { label: 'Failed', color: 'red' },
  SKIPPED: { label: 'Not sent', color: 'default' },
  CANCELLED: { label: 'Cancelled', color: 'default' },
};

const FAILURE: Record<string, string> = {
  RECIPIENT_UNREACHABLE: 'Bot blocked',
  CHAT_NOT_ACTIVE: 'Telegram blocked or unlinked',
  PERMANENT: 'Refused by the provider',
  TRANSIENT: 'Could not be reached after several tries',
  NO_LINKED_CHAT: 'No linked Telegram',
  BROADCAST_OPT_OUT: 'Opted out of broadcasts',
  DISABLED_IN_SETTINGS: 'Switched off in Settings',
  EMAIL_OPT_OUT: 'Opted out of e-mail',
  OPT_OUT: 'Opted out of e-mail',
  NO_EMAIL: 'No e-mail address',
};

/** Why a message was not delivered, in staff words (TG-08: "Bot blocked"). */
export const failureText = (kind: string | null | undefined) => (kind ? (FAILURE[kind] ?? humanize(kind)) : '');

export type AudienceKind = 'travel' | 'selected' | 'everyone';
export interface AudienceForm {
  kind: AudienceKind;
  departFrom?: string;
  departTo?: string;
  destination: string;
  airline: string;
  upcomingOnly: boolean;
  customers: { id: string; name: string }[];
}

/** Only the criteria of the chosen kind are sent: a hidden field never narrows or widens the audience. */
export function toAudience(f: AudienceForm): Record<string, unknown> | null {
  if (f.kind === 'everyone') return { everyone: true };
  if (f.kind === 'selected') return f.customers.length ? { customerIds: f.customers.map((c) => c.id) } : null;
  const travel = {
    ...(f.departFrom ? { departFrom: f.departFrom } : {}),
    ...(f.departTo ? { departTo: f.departTo } : {}),
    ...(f.destination.trim() ? { destination: f.destination.trim().toUpperCase() } : {}),
    ...(f.airline.trim() ? { airline: f.airline.trim() } : {}),
    ...(f.upcomingOnly ? { hasUpcomingTravel: true } : {}),
  };
  return Object.keys(travel).length ? travel : null;
}

/** A broadcast template with the announcement in its {message} place ({options} is the older name). */
export const fillBroadcast = (template: string, message: string) => template.split(/\{(?:message|options)\}/).join(message);
