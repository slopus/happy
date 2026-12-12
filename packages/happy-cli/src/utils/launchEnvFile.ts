import { randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';

export const LAUNCH_ENV_FILE_ENV = 'HAPPY_LAUNCH_ENV_FILE';

const LAUNCH_ENV_BASENAME_RE = /^launch-[0-9a-f]{32}\.json$/;

/**
 * Write a single-use 0600 environment payload inside a 0700 directory so tmux workers
 * can start under `/usr/bin/env -i` without exposing secrets or attestation tokens in argv.
 * Always returns an absolute path resolved against the daemon's working directory so a
 * relative HAPPY_HOME_DIR never fails when the worker starts in a different project cwd.
 */
export function writeLaunchEnvFile(dir: string, env: Record<string, string>): string {
    const absDir = resolve(dir);
    mkdirSync(absDir, { recursive: true, mode: 0o700 });
    try {
        chmodSync(absDir, 0o700);
    } catch {
        // Best-effort on non-POSIX filesystems.
    }
    const filePath = resolve(join(absDir, `launch-${randomBytes(16).toString('hex')}.json`));
    writeFileSync(filePath, JSON.stringify(env), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return filePath;
}

/**
 * Load and immediately unlink the daemon-created single-use launch environment file before
 * any CLI module reads process.env. Refuses relative paths, symlinks, wrong basenames, or non-private files.
 */
export function consumeLaunchEnvFile(): void {
    const filePath = process.env[LAUNCH_ENV_FILE_ENV];
    delete process.env[LAUNCH_ENV_FILE_ENV];
    if (!filePath || !isAbsolute(filePath) || !LAUNCH_ENV_BASENAME_RE.test(basename(filePath))) {
        return;
    }

    let verifiedPrivateFile = false;
    try {
        const st = lstatSync(filePath);
        if (!st.isFile()) return;
        if (process.platform !== 'win32') {
            if ((st.mode & 0o077) !== 0) return;
            if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return;
        }
        verifiedPrivateFile = true;
        const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
                if (key === LAUNCH_ENV_FILE_ENV) continue;
                if (typeof value === 'string') {
                    process.env[key] = value;
                }
            }
        }
    } catch {
        // Ignore missing/unreadable file; worker startup will fail closed if attestation is absent.
    } finally {
        if (verifiedPrivateFile) {
            try {
                unlinkSync(filePath);
            } catch {
                // Already removed
            }
        }
    }
}
