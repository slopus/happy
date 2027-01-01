import { execFile } from 'node:child_process';

/**
 * Runs a program and returns its stdout, always settling within `timeoutMs`.
 *
 * Node's own `timeout` (sync and async alike) only signals the child and then waits for it to exit. A
 * child stuck in the kernel never does: on 2026-12-29 macOS stopped admitting new processes and the
 * daemon waited three hours for one. Here the deadline gives up on the child itself.
 */
export function execFileWithin(
  file: string,
  args: readonly string[],
  options: { timeoutMs: number; env?: NodeJS.ProcessEnv },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { encoding: 'utf-8', windowsHide: true, ...(options.env ? { env: options.env } : {}) },
      (error, stdout) => {
        clearTimeout(deadline);
        if (error) reject(error);
        else resolve(stdout);
      });
    const deadline = setTimeout(() => {
      reject(new Error(`${file} did not finish within ${options.timeoutMs}ms`));
      child.kill('SIGKILL');
      // An unkillable child must not keep this process alive either.
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    }, options.timeoutMs);
  });
}
