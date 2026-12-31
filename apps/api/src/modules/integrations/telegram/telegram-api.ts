import { FetchLike, fetchWithTimeout } from '../common/http';
import { ProviderError } from '../common/provider-error';

export interface TelegramApiConfig {
  token: string;
  apiBase: string;
}

interface TelegramResponse<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

/** The update types we handle; `callback_query` is a tapped button. */
const ALLOWED_UPDATES = ['message', 'my_chat_member', 'callback_query'];

/** Descriptions Telegram uses when the RECIPIENT is gone (as opposed to our request being wrong). */
const UNREACHABLE = /(bot was blocked|user is deactivated|chat not found|bot was kicked|have no rights to send|PEER_ID_INVALID|chat_write_forbidden)/i;

/** Maps a Telegram failure to the error kind the delivery layer understands. Never includes the URL or the token. */
export function classifyTelegramError(method: string, status: number, body: TelegramResponse<unknown> | null): ProviderError {
  const code = body?.error_code ?? status;
  const description = body?.description ?? '';
  const tag = `telegram ${method} failed (${code})`;
  if (code === 429) return new ProviderError('RATE_LIMITED', tag, { code: '429', retryAfterMs: (body?.parameters?.retry_after ?? 1) * 1000 });
  if (code === 403 || (code === 400 && UNREACHABLE.test(description))) return new ProviderError('RECIPIENT_UNREACHABLE', tag, { code: String(code) });
  // TPL-05: our HTML did not parse. Not retried as-is; the delivery layer resends once as plain text.
  if (code === 400 && /can't parse entities/i.test(description)) return new ProviderError('PERMANENT', tag, { code: 'PARSE_ENTITIES' });
  if (code === 401 || code === 404) return new ProviderError('PERMANENT', tag, { code: String(code) }); // bad / revoked token
  if (code === 409) return new ProviderError('PERMANENT', tag, { code: '409' }); // webhook/polling conflict: an operator decision
  if (code >= 500) return new ProviderError('TRANSIENT', tag, { code: String(code) });
  return new ProviderError('PERMANENT', tag, { code: String(code) }); // other 4xx: our request is wrong, retrying cannot help
}

/**
 * A thin Telegram Bot API client over fetch: bounded by a timeout, with every failure translated to a ProviderError.
 * It is the only place that knows the token-bearing URL, and that URL never reaches a log or an error message.
 */
export class TelegramApi {
  constructor(
    private readonly cfg: TelegramApiConfig,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
  ) {}

  async call<T>(method: string, params: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<T> {
    const res = await fetchWithTimeout(
      this.fetchImpl,
      `${this.cfg.apiBase}/bot${this.cfg.token}/${method}`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params) },
      timeoutMs,
    );
    let body: TelegramResponse<T> | null = null;
    try {
      body = JSON.parse(await res.text()) as TelegramResponse<T>;
    } catch {
      body = null; // a proxy error page, a truncated body...
    }
    if (!res.ok || !body?.ok) {
      if (!body) throw new ProviderError(res.status >= 500 || res.status === 0 ? 'TRANSIENT' : 'PERMANENT', `telegram ${method} failed (${res.status}, unreadable response)`, { code: String(res.status) });
      throw classifyTelegramError(method, res.status, body);
    }
    return body.result as T;
  }

  sendMessage(chatId: string, text: string, html = false, replyMarkup?: Record<string, unknown>) {
    return this.call<{ message_id: number }>('sendMessage', {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(html ? { parse_mode: 'HTML' } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  }

  /** Ends the waiting sign on a tapped button; `text` shows for a moment on the customer's screen. */
  answerCallbackQuery(id: string, text?: string) {
    return this.call<boolean>('answerCallbackQuery', { callback_query_id: id, ...(text ? { text } : {}) });
  }

  editButtons(chatId: string, messageId: number, inlineKeyboard: unknown[][]) {
    return this.call<unknown>('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: inlineKeyboard } });
  }

  /** The content of a file somebody sent to the bot (Telegram hands out up to 20 MB). Its address contains the token, so it never leaves this class. */
  async downloadFile(fileId: string, timeoutMs = 45_000): Promise<Buffer> {
    const { file_path: path } = await this.call<{ file_path?: string }>('getFile', { file_id: fileId });
    if (!path) throw new ProviderError('PERMANENT', 'telegram getFile gave no path', { code: 'NO_FILE' });
    // The signal covers the body too, not only the wait for the first byte.
    const res = await fetchWithTimeout(this.fetchImpl, `${this.cfg.apiBase}/file/bot${this.cfg.token}/${path}`, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) }, timeoutMs);
    if (!res.ok) throw classifyTelegramError('file download', res.status, null);
    try {
      return Buffer.from(await res.arrayBuffer!());
    } catch {
      throw new ProviderError('TRANSIENT', 'telegram file download was interrupted', { code: 'NETWORK' });
    }
  }

  getMe() {
    return this.call<{ id: number; username?: string }>('getMe', {}, 8_000);
  }

  setWebhook(url: string, secretToken: string) {
    return this.call<boolean>('setWebhook', { url, secret_token: secretToken, allowed_updates: ALLOWED_UPDATES, drop_pending_updates: false });
  }

  deleteWebhook() {
    return this.call<boolean>('deleteWebhook', { drop_pending_updates: false });
  }

  /** Long polling: Telegram holds the request open for `timeoutSeconds`; our own timeout must be longer. */
  getUpdates(offset: number | undefined, timeoutSeconds: number) {
    return this.call<Array<Record<string, any>>>('getUpdates', { offset, timeout: timeoutSeconds, allowed_updates: ALLOWED_UPDATES }, (timeoutSeconds + 10) * 1000);
  }
}
