import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ execFile: vi.fn() }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  mocks.execFile.mockImplementation(actual.execFile as never);
  return { ...actual, execFile: mocks.execFile };
});

import { execFileWithin } from './execFileWithin';

describe('execFileWithin', () => {
  it('returns what the program printed', async () => {
    await expect(execFileWithin(process.execPath, ['-e', 'process.stdout.write("ok")'], { timeoutMs: 10_000 })).resolves.toBe('ok');
  });

  it('rejects when the program fails', async () => {
    await expect(execFileWithin(process.execPath, ['-e', 'process.exit(3)'], { timeoutMs: 10_000 })).rejects.toMatchObject({ code: 3 });
  });

  describe('a child that never exits, not even when killed', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    // Node's own `timeout` only signals the child and keeps waiting for its exit, so a child stuck in
    // the kernel (2026-12-29: macOS syspolicyd) would leave the caller waiting forever.
    it('is given up on at the deadline', async () => {
      const child = Object.assign(new EventEmitter(), {
        kill: vi.fn(() => true), unref: vi.fn(), stdout: { destroy: vi.fn() }, stderr: { destroy: vi.fn() },
      });
      mocks.execFile.mockImplementationOnce(() => child);

      const settled = vi.fn();
      const result = execFileWithin('ps', [], { timeoutMs: 2_000 });
      result.catch(settled);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      await expect(result).rejects.toThrow('ps did not finish within 2000ms');
      expect(child.kill).toHaveBeenCalledWith('SIGKILL');
      expect(child.unref).toHaveBeenCalled();
    });
  });
});
