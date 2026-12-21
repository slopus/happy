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

/** Verify an OS PID is still alive and belongs to a Paws/Happy CLI worker (never a daemon or recycled unrelated process). */
export function isLiveHappyWorkerProcess(
    pid: number | undefined,
    opts?: {
        platform?: NodeJS.Platform;
        probeAlive?: (pid: number) => unknown;
        readCommand?: (pid: number) => string | null;
    },
): boolean {
    if (!pid || !Number.isSafeInteger(pid) || pid <= 0) return false;
    const probeAlive = opts?.probeAlive ?? ((targetPid: number) => process.kill(targetPid, 0));
    try {
        probeAlive(pid);
    } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'EPERM') {
            return false;
        }
    }
    const platform = opts?.platform ?? process.platform;
    if (platform === 'win32') return true;
    const readCommand = opts?.readCommand ?? ((targetPid: number) => {
        try {
            const output = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(targetPid)], {
                encoding: 'utf8',
                timeout: 1000,
                stdio: ['ignore', 'pipe', 'ignore'],
            }).trim();
            return output || null;
        } catch {
            return null;
        }
    });
    const cmd = readCommand(pid);
    if (!cmd) return false;
    if (/\bdaemon\s+(?:start|start-sync)\b/i.test(cmd)) return false;
    return /(?:happy|paws)-cli/i.test(cmd)
        || /\b(?:index|codexWorkerEntry|claudeWorkerEntry|acpWorkerEntry|happy|paws)\.mjs\b/i.test(cmd);
}
