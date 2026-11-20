import { Logger } from '@nestjs/common';
import { currentCorrelationId } from '../correlation/correlation';
import { redactContext } from './redact';

type Level = 'log' | 'warn' | 'error';

/**
 * One JSON line per event, always carrying the correlation ID. Fields are redacted; free text and bodies are
 * never logged. `fields` is expected to hold ids, channel, provider, attempt, outcome, durationMs.
 */
export function structuredLog(logger: Logger, level: Level, msg: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ msg, correlationId: currentCorrelationId(), ...redactContext(fields) });
  logger[level](line);
}
