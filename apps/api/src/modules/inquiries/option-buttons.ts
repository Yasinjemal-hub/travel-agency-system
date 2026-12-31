import { createHash } from 'crypto';
import { MessageButton } from '../integrations/common/delivery-provider';
import { formatDate, formatMoney } from '../integrations/telegram/telegram-templates';

/** INQ-05: the price options of an inquiry as Telegram buttons, and the reading of the button that was tapped. Pure functions. */

/** What the customer may see of the stored conditions: the reason for a price override is for staff only. */
export const customerConditions = (c: string | null) => (c ?? '').replace(/\n?\[Price override: [^\n]*\]$/, '').trim();

export interface OfferedOption {
  id: string;
  airline: string;
  flightNumbers: string;
  departAt: Date;
  arriveAt: Date;
  totalPrice: { toString(): string };
  currency: string;
  baggage: string | null;
  conditions: string | null;
  expiresAt: Date | null;
}

/** A fingerprint of everything the options message says about an option: a button never accepts terms the customer has not seen. */
const termsOf = (o: OfferedOption) =>
  createHash('sha256')
    .update(JSON.stringify([o.airline, o.flightNumbers, o.departAt, o.arriveAt, Number(o.totalPrice), o.currency, o.baggage || null, customerConditions(o.conditions), o.expiresAt]))
    .digest('hex')
    .slice(0, 10);

const money = (o: OfferedOption) => formatMoney(o.totalPrice.toString(), o.currency).replace(/\.00(?= |$)/, '');

/** One button per option, numbered as in the message. The number and the price come first: a phone cuts long labels at the end. */
export const optionButtons = (options: OfferedOption[]): MessageButton[] =>
  options.map((o, i) => ({ text: `Option ${i + 1}: ${money(o)}, ${o.airline}`, data: `opt:${i + 1}:${o.id}:${termsOf(o)}` }));

const DATA_RE = /^opt:(\d{1,3}):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):([0-9a-f]{10})$/;

export function parseOptionButton(data: unknown): { number: number; optionId: string; terms: string } | null {
  const m = typeof data === 'string' ? DATA_RE.exec(data) : null;
  return m && { number: Number(m[1]), optionId: m[2], terms: m[3] };
}

/** Under the options: for the customer who wants to ask something first, or likes none of them. */
export const requestButtons = (inquiryId: string): MessageButton[] => [
  { text: '❓ Ask about these options', data: `ask:${inquiryId}` },
  { text: 'None of these suit me', data: `none:${inquiryId}` },
];

export function parseRequestButton(data: unknown): { kind: 'ask' | 'none'; inquiryId: string } | null {
  const m = typeof data === 'string' ? /^(ask|none):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(data) : null;
  return m && { kind: m[1] as 'ask' | 'none', inquiryId: m[2] };
}

/** True while the option still says what the customer read and its price has not run out. */
export const stillOffered = (o: OfferedOption, terms: string, now = new Date()) => termsOf(o) === terms && !(o.expiresAt && o.expiresAt <= now);

/** The start shared by every recorded choice, used to find the latest one for an inquiry. */
export const CHOICE_PREFIX = (reference: string) => `[${reference}] `;

/** "None" takes the place of an earlier choice, so it starts like one; a question leaves the choice standing. */
export const noneText = (reference: string) => `${CHOICE_PREFIX(reference)}None of these options suit me. Please send me others.`;
export const askText = (reference: string) => `I have a question about the options for ${reference}.`;

/** What staff read in the inbox. */
export const choiceText = (reference: string, number: number, o: OfferedOption, valid: boolean) =>
  CHOICE_PREFIX(reference) +
  (valid
    ? `I choose option ${number}: ${o.airline} (${o.flightNumbers}), departs ${formatDate(o.departAt, true)}, ${money(o)}.`
    : `I would like option ${number}, but that offer has changed or expired. Please send me a new one.`);
