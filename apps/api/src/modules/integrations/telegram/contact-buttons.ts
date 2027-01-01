/** The buttons a customer uses to reach an agent. Each one becomes a message in the agents' inbox and changes nothing else. Pure functions. */

export const MENU = { request: '✈️ New flight request', trips: '📄 My trips', pay: '🏦 How to pay', agent: '💬 Talk to an agent', call: '📞 Call me back' } as const;

/** The menu button a text is. Compared without the invisible character some emoji carry, which not every app sends back. */
export function menuButton(text: string): keyof typeof MENU | null {
  const plain = (s: string) => s.replace(/\ufe0f/g, '');
  return (Object.keys(MENU) as Array<keyof typeof MENU>).find((k) => plain(MENU[k]) === plain(text)) ?? null;
}

/** Stays under the chat. Telegram shows it once a reply carries it; a tap arrives as ordinary text with the label. */
export const MENU_KEYBOARD = { keyboard: [[{ text: MENU.request }], [{ text: MENU.trips }, { text: MENU.pay }], [{ text: MENU.agent }, { text: MENU.call }]], resize_keyboard: true, is_persistent: true };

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

/** Telegram hands bots files up to this size. */
export const MAX_TELEGRAM_FILE = 20 * 1024 * 1024;

export interface SentFile {
  kind: string;
  fileId: string;
  fileName: string;
  sizeBytes: number | null;
}

/** What staff see in the message, and the name for files that arrive without one. */
const FILES: Record<string, { label: string; fallback: string }> = {
  photo: { label: 'Photo', fallback: 'photo.jpg' },
  video: { label: 'Video', fallback: 'video.mp4' },
  video_note: { label: 'Video message', fallback: 'video-message.mp4' },
  voice: { label: 'Voice message', fallback: 'voice-message.ogg' },
  audio: { label: 'Audio', fallback: 'audio.mp3' },
  document: { label: 'File', fallback: 'file' },
};

const cleanName = (raw: unknown) =>
  typeof raw === 'string'
    ? (raw.split(/[\\/]/).pop() ?? '')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '')
        .trim()
        .slice(-200)
    : '';

/** The file a message carries, or null. An animation (GIF) also carries a `document`, but is only a decoration; so is a sticker. */
export function sentFile(m: Record<string, any>): SentFile | null {
  if (m.animation) return null;
  const kind = Object.keys(FILES).find((k) => m[k]);
  if (!kind) return null;
  const f = kind === 'photo' ? m.photo.at?.(-1) : m[kind]; // a photo comes in several sizes, the largest last
  if (typeof f?.file_id !== 'string' || f.file_id.length > 255) return null;
  return { kind, fileId: f.file_id, fileName: cleanName(f.file_name) || FILES[kind].fallback, sizeBytes: Number.isSafeInteger(f.file_size) && f.file_size <= 2_147_483_647 ? f.file_size : null };
}

export const tooBig = (f: SentFile) => (f.sizeBytes ?? 0) > MAX_TELEGRAM_FILE;

/** The message staff read next to the file: what it is, and the words sent with it. */
export const fileText = (f: SentFile, caption: string) =>
  `[${FILES[f.kind].label}${f.kind === 'document' ? `: ${f.fileName}` : ''}${tooBig(f) ? ', too large to receive' : ''}]${caption ? ` ${caption}` : ''}`;

/** The columns staff may see. Telegram's own id for the file is not one of them. */
export const FILE_FIELDS = { id: true, kind: true, fileName: true, sizeBytes: true } as const;
