/** "New flight request": a few questions, each answered with a button or in words, and the answers sent to staff as one message. Pure functions. */

export type Step = 'from' | 'to' | 'trip' | 'depart' | 'back' | 'people';
export type PlaceStep = 'from' | 'to';
export type DayStep = 'depart' | 'back';
export interface Place {
  iataCode: string;
  city: string;
}

const QUESTIONS: Record<Step, { label: string; ask: string }> = {
  from: { label: 'From', ask: 'Where do you fly from?\n\nTap a city, or write it if you do not see it.' },
  to: { label: 'To', ask: 'Where do you want to fly to?\n\nTap a city, or write it if you do not see it.' },
  trip: { label: 'Trip', ask: 'Do you need a one way or a return flight?' },
  depart: { label: 'Departure', ask: 'When do you want to leave? Tap a day.\n\nIf you are not sure yet, write it, for example: middle of March' },
  back: { label: 'Return', ask: 'When do you want to fly back? Tap a day.\n\nIf you are not sure yet, write it, for example: after two weeks' },
  people: { label: 'Passengers', ask: 'How many people are travelling? Tap a number, or write it if there are children.\n\nFor example: 2 adults and 1 child (5 years)' },
};

export const MAX_ANSWER = 500;
/** After this long without an answer, the next message is an ordinary message again. */
export const REQUEST_MS = 60 * 60_000;

// ── The answers ── each is kept with its label, in the order asked: "From: Dubai (DXB)"

export const labelled = (step: Step, value: string) => `${QUESTIONS[step].label}: ${value.replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER)}`;

const RETURN = 'Return';
const ONE_WAY = 'One way';
const ONE_WAY_STEPS: Step[] = ['from', 'to', 'trip', 'depart', 'people'];
const RETURN_STEPS: Step[] = ['from', 'to', 'trip', 'depart', 'back', 'people'];

/** The question to ask now; null when all are answered. */
export const nextStep = (answers: string[]): Step | null => (answers[2] === labelled('trip', RETURN) ? RETURN_STEPS : ONE_WAY_STEPS)[answers.length] ?? null;

/** Requests begun before the buttons existed hold up to three answers without a label. */
const OLD_LABELS = ['Route', 'Dates', 'Passengers'];
export const isOldRequest = (answers: string[]) => answers.length > 0 && !answers[0].startsWith(`${QUESTIONS.from.label}: `);

export const answersText = (answers: string[]) => (isOldRequest(answers) ? answers.map((a, i) => `${OLD_LABELS[i]}: ${a}`) : answers).join('\n');

/** What staff read. An unfinished one is still somebody who wants to fly. */
export const requestText = (answers: string[]) => `${isOldRequest(answers) || nextStep(answers) ? 'New flight request (not finished)' : 'New flight request'}\n${answersText(answers)}`;

export const placeName = (p: Place) => `${p.city} (${p.iataCode})`;

/** The departure airport, when it is one of ours. */
export const fromCode = (answers: string[]): string | null => /\(([A-Z]{3})\)$/.exec(answers[0] ?? '')?.[1] ?? null;

export function typedTrip(text: string): string | null {
  if (/\b(one|single|no return)\b|^oneway/i.test(text)) return ONE_WAY;
  return /return|round|two|both/i.test(text) ? RETURN : null;
}

// ── Days ── "YYYY-MM-DD", which also compare in order; people read and write DD/MM/YYYY

const isDay = (d: string) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
};
export const shownDay = (day: string) => day.split('-').reverse().join('/');

export function typedDay(text: string): string | null {
  const m = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/.exec(text);
  const day = m && `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return day && isDay(day) ? day : null;
}

/** The first day that can be chosen: today, and for the way back the departure. */
export function earliestDay(step: DayStep, answers: string[], today: string): string {
  const departure = step === 'back' ? typedDay((answers[3] ?? '').replace(/^\w+: /, '')) : null;
  return departure && departure > today ? departure : today;
}

const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

// ── The questions and their buttons ──

/** How a place that is not on the list is kept: the button is too small to hold it, so it is read back from this line. */
const WROTE = 'You wrote: ';
export const placeChoiceText = (written: string) => `${WROTE}${written.replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER)}\n\nDid you mean one of these?`;
export const writtenPlace = (message: unknown): string | null => (typeof message === 'string' && message.startsWith(WROTE) ? message.slice(WROTE.length).split('\n')[0] || null : null);

export const questionText = (answers: string[]) => `Question ${answers.length + 1}\n\n${QUESTIONS[nextStep(answers)!].ask}`;

interface Button {
  text: string;
  callback_data: string;
}
/** Every button names its request and its question, so one left in the chat cannot answer a later one. At most 64 bytes. */
const button = (requestId: string, text: string, what: string): Button => ({ text, callback_data: `req:${requestId}:${what}` });
const withCancel = (requestId: string, rows: Button[][]) => ({ inline_keyboard: [...rows.filter((r) => r.length), [button(requestId, 'Cancel this request', 'x')]] });
const inRows = <T>(items: T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

export const PLACES_PER_PAGE = 8;

export function placeKeyboard(requestId: string, step: PlaceStep, places: Place[], page: number, canKeep = false) {
  const last = Math.max(0, Math.ceil(places.length / PLACES_PER_PAGE) - 1);
  const at = Math.min(page, last);
  const shown = places.slice(at * PLACES_PER_PAGE, (at + 1) * PLACES_PER_PAGE);
  return withCancel(requestId, [
    ...inRows(shown.map((p) => button(requestId, `${p.city.slice(0, 40)} (${p.iataCode})`, `${step}:${p.iataCode}`)), 2),
    [...(at > 0 ? [button(requestId, '◂ Back', `${step}:p${at - 1}`)] : []), ...(at < last ? [button(requestId, 'More ▸', `${step}:p${at + 1}`)] : [])],
    canKeep ? [button(requestId, 'Keep what I wrote', `${step}:keep`)] : [],
  ]);
}

export const tripKeyboard = (requestId: string) => withCancel(requestId, [[button(requestId, ONE_WAY, 'trip:one'), button(requestId, RETURN, 'trip:return')]]);

export const peopleKeyboard = (requestId: string) => withCancel(requestId, [[1, 2, 3, 4, 5, 6].map((n) => button(requestId, String(n), String(n)))]);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
/** Airlines sell seats about a year ahead. */
const MONTHS_AHEAD = 11;

/** One month. Days before `earliest` are a dot that does nothing; other months are reached with the arrows. */
export function calendarKeyboard(requestId: string, step: DayStep, month: string, earliest: string) {
  const first = earliest.slice(0, 7);
  const last = addMonths(first, MONTHS_AHEAD);
  const at = month < first ? first : month > last ? last : month;
  const [y, m] = at.split('-').map(Number);
  const nothing = (text: string) => button(requestId, text, '_');
  const blanks = (n: number) => Array.from({ length: n }, () => nothing('·'));
  const days = Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${at}-${String(i + 1).padStart(2, '0')}`);
  const before = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // weeks start on Monday
  const cells = [...blanks(before), ...days.map((d) => (d < earliest ? nothing('·') : button(requestId, String(Number(d.slice(8))), `${step}:${d.replace(/-/g, '')}`)))];
  const to = (text: string, target: string) => button(requestId, text, `${step}:m${target.replace('-', '')}`);
  return withCancel(requestId, [
    [...(at > first ? [to('◂', addMonths(at, -1))] : []), nothing(`${MONTHS[m - 1]} ${y}`), ...(at < last ? [to('▸', addMonths(at, 1))] : [])],
    WEEKDAYS.map(nothing),
    ...inRows([...cells, ...blanks((7 - (cells.length % 7)) % 7)], 7),
  ]);
}

// ── What a tapped button says ──

export type RequestTap = { requestId: string } & (
  | { kind: 'cancel' }
  | { kind: 'nothing' }
  | { kind: 'place'; step: PlaceStep; code: string }
  | { kind: 'keep'; step: PlaceStep }
  | { kind: 'page'; step: PlaceStep; page: number }
  | { kind: 'trip'; step: 'trip'; trip: string }
  | { kind: 'day'; step: DayStep; day: string }
  | { kind: 'month'; step: DayStep; month: string }
  | { kind: 'people'; step: 'people'; people: number }
);

export function parseRequestTap(data: unknown): RequestTap | null {
  const m = typeof data === 'string' ? /^req:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):(.+)$/.exec(data) : null;
  if (!m) return null;
  const [, requestId, what] = m;
  if (what === 'x') return { requestId, kind: 'cancel' };
  if (what === '_') return { requestId, kind: 'nothing' };
  if (/^[1-6]$/.test(what)) return { requestId, kind: 'people', step: 'people', people: Number(what) };
  if (what === 'trip:one' || what === 'trip:return') return { requestId, kind: 'trip', step: 'trip', trip: what === 'trip:one' ? ONE_WAY : RETURN };
  const place = /^(from|to):(?:([A-Z]{3})|p(\d{1,3})|keep)$/.exec(what);
  if (place) {
    const step = place[1] as PlaceStep;
    if (place[2]) return { requestId, kind: 'place', step, code: place[2] };
    return place[3] ? { requestId, kind: 'page', step, page: Number(place[3]) } : { requestId, kind: 'keep', step };
  }
  const date = /^(depart|back):(m?)(\d{4})(\d{2})(\d{2})?$/.exec(what);
  if (!date || !!date[2] === !!date[5]) return null; // a month has no day, a day has one
  const step = date[1] as DayStep;
  const month = `${date[3]}-${date[4]}`;
  if (!isDay(`${month}-${date[5] ?? '01'}`)) return null;
  return date[5] ? { requestId, kind: 'day', step, day: `${month}-${date[5]}` } : { requestId, kind: 'month', step, month };
}
