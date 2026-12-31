import { ProviderError } from './provider-error';

export type FetchLike = (url: string, init: { method: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer?(): Promise<ArrayBuffer>;
}>;

/**
 * fetch with a hard timeout. A timeout or network failure is a TRANSIENT ProviderError. The URL is NEVER put in the
 * error message (Telegram's contains the bot token).
 */
export async function fetchWithTimeout(fetchImpl: FetchLike, url: string, init: Parameters<FetchLike>[1], timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: init.signal ?? controller.signal });
  } catch (e) {
    const aborted = (e as Error)?.name === 'AbortError';
    throw new ProviderError('TRANSIENT', aborted ? `request timed out after ${timeoutMs} ms` : 'network error', { code: aborted ? 'TIMEOUT' : 'NETWORK' });
  } finally {
    clearTimeout(timer);
  }
}
