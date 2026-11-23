import { Logger } from '@nestjs/common';
import { createServer, Server } from 'net';
import { memorySnapshot, portIsFree, startMemoryWatch } from './process-guard';

describe('process guard (one API instance, memory watch)', () => {
  it('portIsFree: false while another server holds the port, true once it is released', async () => {
    const holder: Server = createServer();
    await new Promise<void>((r) => holder.listen(0, () => r()));
    const port = (holder.address() as { port: number }).port;
    expect(await portIsFree(port)).toBe(false);
    await new Promise<void>((r) => holder.close(() => r()));
    expect(await portIsFree(port)).toBe(true);
  });

  it('memorySnapshot reports resident, heap used and heap limit in MB', () => {
    const s = memorySnapshot();
    expect(s.rssMb).toBeGreaterThan(0);
    expect(s.heapUsedMb).toBeGreaterThan(0);
    expect(s.heapLimitMb).toBeGreaterThan(s.heapUsedMb);
  });

  it('warns once when resident memory is above MEMORY_WARN_MB, and the timer never keeps the process alive', () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const stop = startMemoryWatch({ MEMORY_WARN_MB: '1' } as NodeJS.ProcessEnv, 1000);
      jest.advanceTimersByTime(3500);
      expect(warn).toHaveBeenCalledTimes(1); // not every tick: at most once per 10 minutes
      expect(String(warn.mock.calls[0][0])).toMatch(/High memory use: \d+ MB resident \(warning at 1 MB\)/);
      stop();
      jest.advanceTimersByTime(5000);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });

  it('stays quiet below the threshold', () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const stop = startMemoryWatch({ MEMORY_WARN_MB: '1000000' } as NodeJS.ProcessEnv, 1000);
      jest.advanceTimersByTime(3500);
      expect(warn).not.toHaveBeenCalled();
      stop();
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });
});
