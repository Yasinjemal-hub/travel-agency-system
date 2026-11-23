import { ApiError } from '../lib/api';

/**
 * Fetch wrapper for the CUSTOMER portal API. Deliberately separate from the staff client (lib/api.ts): its own in-memory
 * access token and its own refresh cookie (path /api/v1/portal/auth), so staff and customer sessions never mix.
 */
const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

let accessToken: string | null = null;
let onUnauthorized: (() => void) | null = null;
let refreshing: Promise<string | null> | null = null;

export const setPortalToken = (t: string | null) => {
  accessToken = t;
};
export const getPortalToken = () => accessToken;
export const setPortalUnauthorizedHandler = (fn: (() => void) | null) => {
  onUnauthorized = fn;
};

/**
 * Authenticated streamed fetch for customer portal real-time SSE updates.
 */
export function streamPortalEvents(
  path: string,
  onEvent: (event: any) => void,
  onError?: (err: any) => void,
): () => void {
  const controller = new AbortController();
  let reconnectTimer: any = null;
  let isAborted = false;

  const connect = async () => {
    if (isAborted) return;
    try {
      const token = accessToken;
      const res = await fetch(`${BASE}${path}`, {
        headers: {
          Accept: 'text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        if (!isAborted) reconnectTimer = setTimeout(connect, 3000);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          for (const line of block.split('\n')) {
            if (line.startsWith('data:')) {
              const jsonStr = line.slice(5).trim();
              if (jsonStr) {
                try {
                  onEvent(JSON.parse(jsonStr));
                } catch {
                  /* ignore parse error */
                }
              }
            }
          }
        }
      }
      if (!isAborted) reconnectTimer = setTimeout(connect, 3000);
    } catch (e: any) {
      if (e.name !== 'AbortError' && !isAborted) {
        onError?.(e);
        reconnectTimer = setTimeout(connect, 3000);
      }
    }
  };

  connect();

  return () => {
    isAborted = true;
    clearTimeout(reconnectTimer);
    controller.abort();
  };
}

async function parseError(res: Response): Promise<ApiError> {
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON body */
  }
  const e = body?.error;
  return new ApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? `Request failed (${res.status})`, e?.fields);
}

export function refreshPortalSession(): Promise<string | null> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch(`${BASE}/portal/auth/refresh`, { method: 'POST', credentials: 'include' });
        if (!res.ok) return null;
        accessToken = (await res.json()).accessToken ?? null;
        return accessToken;
      } catch {
        return null;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

export async function portalFetch<T>(path: string, opts: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown; auth?: boolean } = {}, retried = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: opts.method ?? 'GET',
      credentials: 'include',
      headers: {
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken && opts.auth !== false ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.status === 401 && !retried && opts.auth !== false && !path.startsWith('/portal/auth/')) {
    if (await refreshPortalSession()) return portalFetch<T>(path, opts, true);
    onUnauthorized?.();
  }
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as T;
}
