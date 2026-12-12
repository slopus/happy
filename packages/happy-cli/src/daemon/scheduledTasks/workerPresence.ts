import { execFileSync } from 'node:child_process';

/** Relay presence can outlive a stopped worker; never use it alone to skip resume. */
export function scheduledWorkerPresence(pid: number | undefined, probe: (pid: number) => unknown = pid => process.kill(pid, 0)): 'running' | 'stopped' | 'unknown' {
    if (!pid || !Number.isSafeInteger(pid) || pid <= 0) return 'unknown';
    try { probe(pid); return 'running'; }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH' ? 'stopped' : 'unknown'; }
}

/** Read OS process start timestamp + command to detect PID reuse on externally-started workers; fails closed (null). */
export function readProcessStartTime(pid: number): string | null {
    if (!Number.isSafeInteger(pid) || pid <= 0) return null;
    try {
        const output = execFileSync('ps', ['-o', 'lstart=,comm=', '-p', String(pid)], {
            encoding: 'utf8',
            timeout: 1000,
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        return output || null;
    } catch {
        return null;
    }
}
