import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { configuration } from '@/configuration';

const REGISTRY_FILE = 'steward-bot-sessions.json';
const REGISTRY_LOCK_DIR = '.steward-bot-sessions.lock';
const LOCK_OWNER_PATTERN = /^owner-[a-f0-9-]+\.json$/i;
const MAX_REGISTRY_BYTES = 16 * 1024 * 1024;
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;
const LOCK_RETRY_MS = 20;
const LOCK_TIMEOUT_MS = 5_000;

interface StewardBotRegistryData {
    version: 1;
    sessionIds: string[];
    codexThreadIds: string[];
    claudeSessionIds: string[];
    sessionScopes?: Record<string, string>;
}

interface LockOwner {
    token: string;
    pid: number;
    startedAt: number;
}

let inProcessChain: Promise<unknown> = Promise.resolve();

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isPidAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
}

async function readLockOwnerFile(filePath: string): Promise<LockOwner | null> {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
        handle = await open(filePath, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const info = await handle.stat();
        if (!info.isFile() || info.size > 4096) return null;
        const buf = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
            const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset);
            if (bytesRead <= 0) break;
            offset += bytesRead;
        }
        const parsed = JSON.parse(buf.subarray(0, offset).toString('utf8')) as Partial<LockOwner>;
        if (typeof parsed.token === 'string' && typeof parsed.pid === 'number' && typeof parsed.startedAt === 'number') {
            return { token: parsed.token, pid: parsed.pid, startedAt: parsed.startedAt };
        }
        return null;
    } catch {
        return null;
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

/**
 * Race-free cross-process directory lock:
 * - Stages a private dir ALREADY containing `owner-<token>.json` and acquires atomically via `rename(tmpDir, lockDir)`.
 *   On POSIX, `rename` into a non-empty dir fails atomically with ENOTEMPTY/EEXIST and succeeds into missing or empty dirs.
 * - Stale-owner reclamation ONLY unlinks the dead owner's specific `owner-<deadToken>.json` file and calls non-recursive
 *   `rmdir(lockDir)` (which fails safely with ENOTEMPTY if another reclaimer already won `rename`).
 * - Never evicts a live or unreadable lock on a timer.
 */
async function withRegistryCrossProcessLock<T>(homeDir: string, fn: () => Promise<T>): Promise<T> {
    const prev = inProcessChain;
    let releaseInProcess!: () => void;
    const gate = new Promise<void>(resolve => { releaseInProcess = resolve; });
    inProcessChain = prev.then(() => gate);
    await prev;

    const lockDir = join(homeDir, REGISTRY_LOCK_DIR);
    const token = randomUUID();
    const ownerFileName = `owner-${token}.json`;
    const tmpDir = join(homeDir, `.${REGISTRY_LOCK_DIR}.tmp.${process.pid}.${token}`);
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    let acquired = false;
    let stagedCreated = false;
    try {
        await mkdir(homeDir, { recursive: true, mode: 0o700 });
        await mkdir(tmpDir, { recursive: false, mode: 0o700 });
        stagedCreated = true;
        await writeFile(
            join(tmpDir, ownerFileName),
            JSON.stringify({ token, pid: process.pid, startedAt: Date.now() }),
            { encoding: 'utf8', mode: 0o600, flag: 'wx' },
        );

        while (!acquired) {
            try {
                await rename(tmpDir, lockDir);
                acquired = true;
                stagedCreated = false;
            } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code !== 'ENOTEMPTY' && code !== 'EEXIST') throw error;
                const lockStat = await lstat(lockDir).catch(() => null);
                if (lockStat && !lockStat.isSymbolicLink() && lockStat.isDirectory()) {
                    const entries = await readdir(lockDir).catch(() => [] as string[]);
                    let removedDeadOwner = false;
                    for (const entry of entries) {
                        if (!LOCK_OWNER_PATTERN.test(entry)) continue;
                        const owner = await readLockOwnerFile(join(lockDir, entry));
                        if (owner && !isPidAlive(owner.pid)) {
                            await unlink(join(lockDir, entry)).catch(() => undefined);
                            removedDeadOwner = true;
                        }
                    }
                    if (removedDeadOwner || entries.length === 0) {
                        // Non-recursive rmdir ONLY succeeds if lockDir is truly empty; never deletes a racing winner's lock.
                        await rmdir(lockDir).catch(() => undefined);
                        if (Date.now() < deadline) {
                            continue;
                        }
                    }
                }
                if (Date.now() >= deadline) {
                    throw new Error('Steward Bot session registry lock timed out.');
                }
                await sleep(LOCK_RETRY_MS);
            }
        }
        return await fn();
    } finally {
        if (acquired) {
            await unlink(join(lockDir, ownerFileName)).catch(() => undefined);
            await rmdir(lockDir).catch(() => undefined);
        } else if (stagedCreated) {
            await unlink(join(tmpDir, ownerFileName)).catch(() => undefined);
            await rmdir(tmpDir).catch(() => undefined);
        }
        releaseInProcess();
    }
}

function registryPath(happyHomeDir?: string): string {
    return join(happyHomeDir ?? configuration.happyHomeDir, REGISTRY_FILE);
}

async function readRegistryStrict(filePath: string): Promise<StewardBotRegistryData | null> {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
        handle = await open(filePath, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const info = await handle.stat();
        if (!info.isFile() || info.size > MAX_REGISTRY_BYTES) {
            throw new Error('Steward Bot session registry is invalid or oversized.');
        }
        const buffer = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
            const { bytesRead } = await handle.read(buffer, offset, info.size - offset, offset);
            if (bytesRead <= 0) break;
            offset += bytesRead;
        }
        const parsed = JSON.parse(buffer.subarray(0, offset).toString('utf8')) as Partial<StewardBotRegistryData>;
        const claudeIds = parsed.claudeSessionIds === undefined ? [] : parsed.claudeSessionIds;
        const rawScopes = parsed.sessionScopes === undefined ? {} : parsed.sessionScopes;
        if (
            !parsed
            || parsed.version !== 1
            || !Array.isArray(parsed.sessionIds)
            || !Array.isArray(parsed.codexThreadIds)
            || !Array.isArray(claudeIds)
            || !rawScopes
            || typeof rawScopes !== 'object'
            || Array.isArray(rawScopes)
            || !parsed.sessionIds.every(item => typeof item === 'string' && item.trim().length > 0)
            || !parsed.codexThreadIds.every(item => typeof item === 'string' && item.trim().length > 0)
            || !claudeIds.every(item => typeof item === 'string' && item.trim().length > 0)
            || !Object.entries(rawScopes).every(([k, v]) => k.trim().length > 0 && typeof v === 'string' && v.trim().length > 0)
        ) {
            throw new Error('Steward Bot session registry format is invalid.');
        }
        return {
            version: 1,
            sessionIds: [...parsed.sessionIds],
            codexThreadIds: [...parsed.codexThreadIds],
            claudeSessionIds: [...claudeIds],
            ...(Object.keys(rawScopes).length > 0 ? { sessionScopes: { ...rawScopes } } : {}),
        };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

function appendUnique(list: string[], value: string | undefined): string[] {
    const trimmed = value?.trim();
    if (!trimmed) return list;
    if (list.includes(trimmed)) return list;
    return [...list, trimmed];
}

/**
 * Authoritatively record a daemon-launched Steward Bot session ID and/or its Codex thread ID
 * under a cross-process lock. Never overwrites a corrupted registry and never evicts historical IDs.
 */
export async function recordStewardBotIdentity(input: {
    sessionId?: string;
    codexThreadId?: string;
    claudeSessionId?: string;
    scopePath?: string;
    happyHomeDir?: string;
}): Promise<void> {
    if (!input.sessionId?.trim() && !input.codexThreadId?.trim() && !input.claudeSessionId?.trim()) return;
    const homeDir = input.happyHomeDir ?? configuration.happyHomeDir;
    const filePath = registryPath(homeDir);
    await withRegistryCrossProcessLock(homeDir, async () => {
        // Fail CLOSED if the existing registry is corrupted — never wipe existing Steward Bot records!
        const existing = await readRegistryStrict(filePath);
        const current: StewardBotRegistryData = existing ?? { version: 1, sessionIds: [], codexThreadIds: [], claudeSessionIds: [] };
        const trimmedSessionId = input.sessionId?.trim();
        const trimmedScopePath = input.scopePath?.trim();
        const currentScopes = current.sessionScopes ?? {};
        const scopeChanged = Boolean(trimmedSessionId && trimmedScopePath && currentScopes[trimmedSessionId] !== trimmedScopePath);
        const nextScopes = scopeChanged && trimmedSessionId && trimmedScopePath
            ? { ...currentScopes, [trimmedSessionId]: trimmedScopePath }
            : currentScopes;
        const next: StewardBotRegistryData = {
            version: 1,
            sessionIds: appendUnique(current.sessionIds, input.sessionId),
            codexThreadIds: appendUnique(current.codexThreadIds, input.codexThreadId),
            claudeSessionIds: appendUnique(current.claudeSessionIds, input.claudeSessionId),
            ...(Object.keys(nextScopes).length > 0 ? { sessionScopes: nextScopes } : {}),
        };
        if (
            existing
            && !scopeChanged
            && next.sessionIds.length === current.sessionIds.length
            && next.codexThreadIds.length === current.codexThreadIds.length
            && next.claudeSessionIds.length === current.claudeSessionIds.length
        ) {
            return;
        }
        const targetInfo = await lstat(filePath).catch(() => null);
        if (targetInfo && (targetInfo.isSymbolicLink() || !targetInfo.isFile())) {
            throw new Error('Refusing to write non-regular Steward Bot registry file.');
        }
        const tmpPath = join(homeDir, `.${REGISTRY_FILE}.${process.pid}.${randomUUID()}.tmp`);
        try {
            await writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
            await rename(tmpPath, filePath);
        } catch (error) {
            await unlink(tmpPath).catch(() => undefined);
            throw error;
        }
    });
}

/**
 * Look up the daemon-recorded canonical scopePath for a Steward Bot sessionId.
 * Fails CLOSED (throws) if the registry exists on disk but cannot be read/parsed.
 */
export async function getRecordedStewardBotScope(
    sessionId: string,
    happyHomeDir?: string,
): Promise<string | null> {
    const sid = sessionId.trim();
    if (!sid) return null;
    const data = await readRegistryStrict(registryPath(happyHomeDir));
    if (!data?.sessionScopes) return null;
    return data.sessionScopes[sid] ?? null;
}

/**
 * Check whether a sessionId or codexThreadId belongs to an authoritative Steward Bot.
 * Fails CLOSED (throws) if the registry exists on disk but cannot be read/parsed.
 */
export async function isRecordedStewardBotIdentity(input: {
    sessionId?: string;
    codexThreadId?: string;
    claudeSessionId?: string;
    happyHomeDir?: string;
}): Promise<boolean> {
    const sid = input.sessionId?.trim();
    const tid = input.codexThreadId?.trim();
    const cid = input.claudeSessionId?.trim();
    if (!sid && !tid && !cid) return false;
    const data = await readRegistryStrict(registryPath(input.happyHomeDir));
    if (!data) return false;
    if (sid && data.sessionIds.includes(sid)) return true;
    if (tid && data.codexThreadIds.includes(tid)) return true;
    if (cid && data.claudeSessionIds.includes(cid)) return true;
    return false;
}

/**
 * Returns true if any Steward Bot session is recorded (fails closed if registry is corrupted).
 * Used to block interactive bare `--resume` pickers that could select a Steward Bot rollout downstream.
 */
export async function hasRecordedStewardBotSessions(happyHomeDir?: string): Promise<boolean> {
    const data = await readRegistryStrict(registryPath(happyHomeDir));
    if (!data) return false;
    return data.sessionIds.length > 0 || data.codexThreadIds.length > 0 || data.claudeSessionIds.length > 0;
}
