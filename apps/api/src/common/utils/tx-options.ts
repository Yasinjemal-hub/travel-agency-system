/**
 * Options for interactive transactions that take a row lock (SELECT ... FOR UPDATE).
 *
 * Prisma's default budget is 2 s to get a connection and 5 s for the whole transaction, and time spent
 * WAITING for another request's lock counts against it. Under load, queued requests then fail with
 * "Transaction already closed" (a 500) although nothing is wrong. A queued request should wait its turn.
 */
export const LOCKING_TX = { maxWait: 10_000, timeout: 30_000 } as const;
