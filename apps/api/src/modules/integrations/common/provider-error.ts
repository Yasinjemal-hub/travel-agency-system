export type ProviderErrorKind =
  /** Worth retrying: timeout, connection reset, 5xx, SMTP 4xx. */
  | 'TRANSIENT'
  /** Retry after the provider's own delay (Telegram 429 retry_after). */
  | 'RATE_LIMITED'
  /** This recipient cannot be reached (bot blocked, chat gone, mailbox unknown). Never retried. */
  | 'RECIPIENT_UNREACHABLE'
  /** Our request or credentials are wrong. Never retried; an operator must fix it. */
  | 'PERMANENT';

/** Providers translate EVERY vendor failure into this, so retry policy lives in one place (the delivery layer). */
export class ProviderError extends Error {
  constructor(
    public readonly kind: ProviderErrorKind,
    message: string,
    public readonly opts: { code?: string; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
  }
  get code() {
    return this.opts.code;
  }
  get retryAfterMs() {
    return this.opts.retryAfterMs;
  }
  /** Kinds that must not be retried. */
  get isFinal() {
    return this.kind === 'PERMANENT' || this.kind === 'RECIPIENT_UNREACHABLE';
  }
}

export const asProviderError = (e: unknown): ProviderError =>
  e instanceof ProviderError ? e : new ProviderError('TRANSIENT', e instanceof Error ? e.message : String(e));
