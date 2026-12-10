/** SEC-08: the type of an upload is decided by its first bytes, never by its name or the browser's Content-Type. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export type AllowedMime = 'application/pdf' | 'image/jpeg' | 'image/png';

export const EXTENSION: Record<AllowedMime, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

const SIGNATURES: Array<[AllowedMime, number[]]> = [
  ['application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]], // %PDF-
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
];

export function detectMime(buf: Buffer): AllowedMime | null {
  return SIGNATURES.find(([, sig]) => buf.length > sig.length && sig.every((b, i) => buf[i] === b))?.[0] ?? null;
}

/**
 * The name shown to staff. Multer hands over the UTF-8 file name decoded as latin1, so Amharic names are decoded again.
 * Path parts, control and reserved characters are dropped and the extension always matches the detected type.
 */
export function safeFileName(raw: string | undefined, mime: AllowedMime): string {
  const name = raw ?? '';
  // Only re-decode when every character is a byte and the bytes are valid UTF-8; otherwise it was decoded already.
  const bytes = Buffer.from(name, 'latin1');
  const utf8 = bytes.toString('utf8');
  const decoded = bytes.toString('latin1') === name && !utf8.includes('\uFFFD') ? utf8 : name;
  const base = (decoded.split(/[\\/]/).pop() ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\.[^.]*$/, '')
    .trim()
    .slice(0, 180);
  return `${base || 'file'}.${EXTENSION[mime]}`;
}

/** RFC 6266: an ASCII fallback plus the real (UTF-8) name. */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
