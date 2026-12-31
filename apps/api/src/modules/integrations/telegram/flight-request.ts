/** "New flight request": three questions, and the answers sent to staff as one message. Pure functions. */

export const QUESTIONS = [
  { label: 'Route', ask: 'Where do you want to fly from, and where to?\n\nFor example: Addis Ababa to Dubai' },
  { label: 'Dates', ask: 'When do you want to travel? If you also need a return flight, write both dates.\n\nFor example: 12 March, return 20 March' },
  { label: 'Passengers', ask: 'How many people are travelling? Tap a number, or write it if there are children.\n\nFor example: 2 adults and 1 child (5 years)' },
] as const;

export const MAX_ANSWER = 500;
/** After this long without an answer, the next message is an ordinary message again. */
export const REQUEST_MS = 60 * 60_000;

const PEOPLE = [1, 2, 3, 4, 5, 6];

/** Every button names its request, so one left in the chat from an earlier request cannot answer a new one. */
export function questionKeyboard(requestId: string, step: number) {
  const b = (text: string, what: string) => ({ text, callback_data: `req:${requestId}:${what}` });
  return { inline_keyboard: [...(step === QUESTIONS.length - 1 ? [PEOPLE.map((n) => b(String(n), String(n)))] : []), [b('Cancel this request', 'x')]] };
}

export function parseRequestTap(data: unknown): { requestId: string; people: number | null } | null {
  const m = typeof data === 'string' ? /^req:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):([1-6]|x)$/.exec(data) : null;
  return m && { requestId: m[1], people: m[2] === 'x' ? null : Number(m[2]) };
}

export const questionText = (step: number) => `Question ${step + 1} of ${QUESTIONS.length}\n\n${QUESTIONS[step].ask}`;

export const answersText = (answers: string[]) => answers.map((a, i) => `${QUESTIONS[i].label}: ${a}`).join('\n');

/** What staff read. An unfinished one is still somebody who wants to fly. */
export const requestText = (answers: string[]) => `${answers.length < QUESTIONS.length ? 'New flight request (not finished)' : 'New flight request'}\n${answersText(answers)}`;
