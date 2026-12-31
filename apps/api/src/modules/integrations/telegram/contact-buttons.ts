/** The buttons a customer uses to reach an agent. Each one becomes a message in the agents' inbox and changes nothing else. Pure functions. */

export const MENU = { agent: '💬 Talk to an agent', call: '📞 Call me back' } as const;

/** Stays under the chat. Telegram shows it once a reply carries it; a tap arrives as ordinary text with the label. */
export const MENU_KEYBOARD = { keyboard: [[{ text: MENU.agent }, { text: MENU.call }]], resize_keyboard: true, is_persistent: true };

/** What staff read in the inbox. */
export const AGENT_REQUEST = 'I would like to talk to an agent.';
export const CALL_PREFIX = 'Please call me back';

const TIMES = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' } as const;
type CallTime = keyof typeof TIMES;

export const CALL_KEYBOARD = { inline_keyboard: [(Object.keys(TIMES) as CallTime[]).map((t) => ({ text: TIMES[t], callback_data: `call:${t}` }))] };

export function parseCallButton(data: unknown): CallTime | null {
  const m = typeof data === 'string' ? /^call:(morning|afternoon|evening)$/.exec(data) : null;
  return m && (m[1] as CallTime);
}

export const callRequest = (time: CallTime, phone: string) => `${CALL_PREFIX} in the ${time} on ${phone}.`;

/** The customer sees only the end of the number: enough to notice an old one. */
export const phoneEnding = (phone: string) => phone.slice(-4);

/** Files the bot cannot take. Stickers, locations and Telegram's own service messages are not files somebody expects us to read. */
const FILES = { photo: 'photo', video: 'video', video_note: 'video message', voice: 'voice message', audio: 'audio file', document: 'file' } as const;

/** What kind of file a message carries, or null. An animation (GIF) also carries a `document`, but is only a decoration. */
export function sentFile(m: Record<string, any>): string | null {
  if (m.animation) return null;
  const kind = (Object.keys(FILES) as Array<keyof typeof FILES>).find((k) => m[k]);
  return kind ? FILES[kind] : null;
}

export const FILE_PREFIX = '[The bot cannot receive files. The customer sent a ';
export const fileNote = (kind: string, caption?: string) => `${FILE_PREFIX}${kind}]${caption ? ` ${caption}` : ''}`;
