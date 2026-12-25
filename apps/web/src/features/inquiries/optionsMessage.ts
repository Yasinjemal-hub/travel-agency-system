import { failureText } from '../messages/delivery';
import type { InquiryDetail } from './api';

type Inq = Pick<InquiryDetail, 'status' | 'optionsMessage'>;

/** Queued for Telegram: the inquiry becomes "Response sent" by itself once Telegram has the message. */
export const optionsOnTheWay = (i: Inq) => i.status === 'PRICE_CONFIRMED' && ['QUEUED', 'SENDING'].includes(i.optionsMessage?.status ?? '');

/** What staff should know about the options message while the customer has no response yet; null = nothing to say. */
export function optionsNotice(i: Inq): { tone: 'waiting' | 'problem'; text: string } | null {
  if (optionsOnTheWay(i)) return { tone: 'waiting', text: 'The options are waiting to go out on Telegram. The status changes to “Response sent” when they are delivered.' };
  const m = i.optionsMessage;
  if (i.status !== 'PRICE_CONFIRMED' || !m || (m.status !== 'FAILED' && m.status !== 'SKIPPED')) return null;
  const why = failureText(m.failureKind);
  return { tone: 'problem', text: `The customer did not receive the options${why ? ` (${why})` : ''}. Send them again, or give them another way and choose “I sent them another way”.` };
}
