/**
 * Thin fetch wrapper around the backend (/api/v1).
 * - Access token lives in memory only; the refresh token is an httpOnly cookie.
 * - A 401 triggers one refresh attempt, then the request is retried.
 * - Errors are normalised from the backend shape { error: { code, message, fields } }.
 */
const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let accessToken: string | null = null;
let onUnauthorized: (() => void) | null = null;
let refreshing: Promise<string | null> | null = null;

export const setAccessToken = (t: string | null) => {
  accessToken = t;
};
export const getAccessToken = () => accessToken;
export const setUnauthorizedHandler = (fn: (() => void) | null) => {
  onUnauthorized = fn;
};

/**
 * Authenticated streamed fetch for real-time SSE updates without third-party dependencies.
 */
export function streamStaffEvents(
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

type Query = Record<string, string | number | boolean | undefined | null>;

export function buildQuery(query?: Query): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function parseError(res: Response): Promise<ApiError> {
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error body */
  }
  const e = body?.error;
  return new ApiError(
    res.status,
    e?.code ?? 'HTTP_ERROR',
    e?.message ?? `Request failed (${res.status})`,
    e?.fields,
  );
}

/** Exchanges the refresh cookie for a new access token. Concurrent calls share one request. */
export function refreshSession(): Promise<string | null> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch(`${BASE}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (!res.ok) return null;
        const data = await res.json();
        accessToken = data.accessToken ?? null;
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

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
}

/** One authenticated request, with a single token refresh. FormData bodies are sent as they are (file uploads). */
async function request(path: string, opts: RequestOptions, retried = false): Promise<Response> {
  const form = opts.body instanceof FormData ? opts.body : undefined;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}${buildQuery(opts.query)}`, {
      method: opts.method ?? 'GET',
      credentials: 'include',
      signal: opts.signal,
      headers: {
        ...(opts.body !== undefined && !form ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }

  if (res.status === 401 && !retried && !path.startsWith('/auth/')) {
    if (await refreshSession()) return request(path, opts, true);
    onUnauthorized?.();
  }
  if (!res.ok) throw await parseError(res);
  return res;
}

export async function apiFetch<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await request(path, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** A file from a permission-checked endpoint, with the name the server gave it. */
export async function apiBlob(path: string, opts: RequestOptions = {}): Promise<{ blob: Blob; fileName?: string }> {
  const res = await request(path, opts);
  return { blob: await res.blob(), fileName: res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] };
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
