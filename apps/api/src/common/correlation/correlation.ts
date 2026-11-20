import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * A correlation ID follows one piece of work end to end: the HTTP request, the domain events it records, the
 * notifications and delivery attempts derived from them, and every log line. Jobs and webhooks start their own.
 */
const storage = new AsyncLocalStorage<{ correlationId: string }>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isCorrelationId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** The ID of the work in progress, or undefined outside any (scripts, tests). */
export const currentCorrelationId = (): string | undefined => storage.getStore()?.correlationId;

/** Runs `fn` with a correlation ID (a fresh one unless a valid ID is given). */
export function withCorrelation<T>(fn: () => T, id?: string): T {
  return storage.run({ correlationId: isCorrelationId(id) ? id : randomUUID() }, fn);
}

/** Express middleware: honours a well-formed incoming `x-request-id` (a UUID), otherwise makes one; echoes it back. */
export function correlationMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id'];
  const id = isCorrelationId(incoming) ? incoming : randomUUID();
  res.setHeader('x-request-id', id);
  storage.run({ correlationId: id }, next);
}
