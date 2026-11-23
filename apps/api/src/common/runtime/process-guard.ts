import { Logger } from '@nestjs/common';
import { createServer } from 'net';
import { getHeapStatistics } from 'v8';

/**
 * True when nothing listens on `port`. Probes exactly the way the HTTP server will bind (all interfaces, no host),
 * so "free" here means listen() will succeed.
 */
export function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    // only "someone else has it" means taken; any other bind problem is left for listen() to report
    probe.once('error', (e: NodeJS.ErrnoException) => resolve(e.code !== 'EADDRINUSE'));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port);
  });
}

export interface MemorySnapshot {
  rssMb: number;
  heapUsedMb: number;
  heapLimitMb: number;
}

const mb = (n: number) => Math.round(n / 1_048_576);

export function memorySnapshot(): MemorySnapshot {
  const m = process.memoryUsage();
  return { rssMb: mb(m.rss), heapUsedMb: mb(m.heapUsed), heapLimitMb: mb(getHeapStatistics().heap_size_limit) };
}

/**
 * Logs a warning when the process uses more memory than MEMORY_WARN_MB (default 400 MB resident), at most once every
 * 10 minutes while it stays high. A cheap early signal on a small machine; the timer never keeps the process alive.
 * Returns a stop function.
 */
export function startMemoryWatch(env: NodeJS.ProcessEnv = process.env, intervalMs = 60_000): () => void {
  const log = new Logger('MemoryWatch');
  const limit = Number(env.MEMORY_WARN_MB) > 0 ? Number(env.MEMORY_WARN_MB) : 400;
  let lastWarn = 0;
  const timer = setInterval(() => {
    const s = memorySnapshot();
    if (s.rssMb >= limit && Date.now() - lastWarn > 10 * 60_000) {
      lastWarn = Date.now();
      log.warn(`High memory use: ${s.rssMb} MB resident (warning at ${limit} MB), heap ${s.heapUsedMb}/${s.heapLimitMb} MB`);
    }
  }, intervalMs);
  timer.unref();
  const stop = () => clearInterval(timer);
  process.once('beforeExit', stop);
  return stop;
}
