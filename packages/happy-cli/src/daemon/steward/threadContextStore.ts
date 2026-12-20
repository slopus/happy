import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
    STEWARD_BOT_MAX_ATTACHED_SESSIONS,
    StewardBotSessionIdSchema,
    StewardBotThreadContextSchema,
    type StewardBotAttachedSession,
    type StewardBotGoalProjectRef,
    type StewardBotHandoffSnapshot,
    type StewardBotThreadContext,
} from '@slopus/happy-wire';
import { STEWARD_BOT_DIR_NAME } from '@/modules/goalBoard/stewardBotStore';

export const STEWARD_BOT_THREADS_DIR_NAME = 'threads';

const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;
const MAX_THREAD_CONTEXT_BYTES = 32 * 1024;

const threadWriteLocks = new Map<string, Promise<unknown>>();

async function withThreadLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = threadWriteLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const chain = prev.then(() => gate);
    threadWriteLocks.set(key, chain);
    await prev;
    try {
        return await fn();
    } finally {
        release();
        if (threadWriteLocks.get(key) === chain) {
            threadWriteLocks.delete(key);
        }
    }
}

export function sanitizeAttachedSessions(
    selfSessionId: string,
    items: readonly StewardBotAttachedSession[] | undefined,
): StewardBotAttachedSession[] {
    if (!items || items.length === 0) return [];
    const seen = new Set<string>();
    const result: StewardBotAttachedSession[] = [];
    for (const item of items) {
        const parsedId = StewardBotSessionIdSchema.safeParse(item.sessionId);
        if (!parsedId.success) continue;
        if (parsedId.data === selfSessionId || seen.has(parsedId.data)) continue;
        seen.add(parsedId.data);
        const title = item.title?.trim();
        result.push({
            sessionId: parsedId.data,
            ...(title ? { title: title.slice(0, 256) } : {}),
        });
        if (result.length >= STEWARD_BOT_MAX_ATTACHED_SESSIONS) break;
    }
    return result;
}

async function resolveVerifiedThreadsDir(
    stewardDir: string,
    createIfMissing: boolean,
): Promise<string | null> {
    const stewardStat = await lstat(stewardDir);
    if (stewardStat.isSymbolicLink() || !stewardStat.isDirectory()) {
        throw new Error('Steward directory must be a real directory.');
    }
    const realStewardDir = await realpath(stewardDir);
    if (realStewardDir !== stewardDir) {
        throw new Error('Steward directory path mismatch.');
    }

    const threadsDir = join(realStewardDir, STEWARD_BOT_THREADS_DIR_NAME);
    if (createIfMissing) {
        await mkdir(threadsDir, { recursive: false, mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'EEXIST') throw error;
        });
    }

    try {
        const info = await lstat(threadsDir);
        if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new Error('Steward threads directory must not be a symlink.');
        }
        const realThreadsDir = await realpath(threadsDir);
        if (realThreadsDir !== threadsDir) {
            throw new Error('Steward threads directory escaped expected path.');
        }
        return realThreadsDir;
    } catch (error) {
        if (!createIfMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') {
            return null;
        }
        throw error;
    }
}

export async function readStewardBotThreadContextFromStewardDir(
    stewardDir: string,
    sessionId: string,
): Promise<{ context: StewardBotThreadContext; raw: string } | null> {
    const parsedId = StewardBotSessionIdSchema.safeParse(sessionId);
    if (!parsedId.success) return null;

    const threadsDir = await resolveVerifiedThreadsDir(stewardDir, false);
    if (!threadsDir) return null;

    const filePath = join(threadsDir, `${parsedId.data}.json`);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
        const preStat = await lstat(filePath);
        if (preStat.isSymbolicLink() || !preStat.isFile()) {
            throw new Error('Steward thread context file must be a regular file.');
        }
        handle = await open(filePath, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const info = await handle.stat();
        if (!info.isFile()) {
            throw new Error('Steward thread context file is not a regular file.');
        }
        if (info.size > MAX_THREAD_CONTEXT_BYTES) {
            throw new Error('Steward thread context file exceeds size limit.');
        }
        if ((await realpath(filePath)) !== filePath) {
            throw new Error('Steward thread context path escaped expected directory.');
        }
        const buffer = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
            const { bytesRead } = await handle.read(buffer, offset, info.size - offset, offset);
            if (bytesRead <= 0) break;
            offset += bytesRead;
        }
        const raw = buffer.subarray(0, offset).toString('utf8');
        const parsed = StewardBotThreadContextSchema.safeParse(JSON.parse(raw));
        if (!parsed.success || parsed.data.sessionId !== parsedId.data) {
            return null;
        }
        return { context: parsed.data, raw };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return null;
        }
        throw error;
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

export async function readStewardBotThreadContext(
    scopePath: string,
    sessionId: string,
    fallbackGoalProject: StewardBotGoalProjectRef | null = null,
): Promise<StewardBotThreadContext> {
    const parsedId = StewardBotSessionIdSchema.parse(sessionId);
    const realScope = await realpath(scopePath);
    const stewardDir = join(realScope, STEWARD_BOT_DIR_NAME);
    let existing: { context: StewardBotThreadContext; raw: string } | null = null;
    try {
        existing = await readStewardBotThreadContextFromStewardDir(stewardDir, parsedId);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw error;
        }
    }
    if (existing) {
        return existing.context;
    }
    return {
        sessionId: parsedId,
        goalProject: fallbackGoalProject,
        attachedSessions: [],
        updatedAt: 0,
    };
}

export interface StewardBotThreadContextPatch {
    goalProject?: StewardBotGoalProjectRef | null;
    attachedSessions?: StewardBotAttachedSession[];
    threadTitle?: string | null;
    handoffSnapshot?: StewardBotHandoffSnapshot | null;
}

export async function writeStewardBotThreadContext(
    scopePath: string,
    sessionId: string,
    patch: StewardBotThreadContextPatch,
    fallbackGoalProject: StewardBotGoalProjectRef | null = null,
): Promise<StewardBotThreadContext> {
    const parsedId = StewardBotSessionIdSchema.parse(sessionId);
    const realScope = await realpath(scopePath);
    const lockKey = `${realScope}::${parsedId}`;

    return withThreadLock(lockKey, async () => {
        const stewardDir = join(realScope, STEWARD_BOT_DIR_NAME);
        await mkdir(stewardDir, { recursive: false, mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'EEXIST') throw error;
        });
        const threadsDir = await resolveVerifiedThreadsDir(stewardDir, true);
        if (!threadsDir) {
            throw new Error('Failed to create Steward threads directory.');
        }

        const existing = await readStewardBotThreadContextFromStewardDir(stewardDir, parsedId).catch(error => {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw error;
        });

        const base = existing?.context ?? {
            sessionId: parsedId,
            goalProject: fallbackGoalProject,
            attachedSessions: [],
            updatedAt: 0,
        };

        const nextGoalProject = patch.goalProject !== undefined ? patch.goalProject : base.goalProject;
        const nextAttachedSessions = patch.attachedSessions !== undefined
            ? sanitizeAttachedSessions(parsedId, patch.attachedSessions)
            : base.attachedSessions;
        const nextThreadTitle = patch.threadTitle !== undefined
            ? (patch.threadTitle?.trim() || undefined)
            : base.threadTitle;
        const nextHandoffSnapshot = patch.handoffSnapshot !== undefined
            ? (patch.handoffSnapshot ?? undefined)
            : base.handoffSnapshot;

        const next: StewardBotThreadContext = StewardBotThreadContextSchema.parse({
            sessionId: parsedId,
            goalProject: nextGoalProject,
            attachedSessions: nextAttachedSessions,
            ...(nextThreadTitle ? { threadTitle: nextThreadTitle } : {}),
            ...(nextHandoffSnapshot ? { handoffSnapshot: nextHandoffSnapshot } : {}),
            updatedAt: Date.now(),
        });

        const serialized = `${JSON.stringify(next, null, 2)}\n`;
        if (Buffer.byteLength(serialized, 'utf8') > MAX_THREAD_CONTEXT_BYTES) {
            throw new Error('Steward thread context exceeds maximum size.');
        }

        const targetPath = join(threadsDir, `${parsedId}.json`);
        const tmpPath = join(threadsDir, `.tmp-${randomUUID()}.json`);
        let handle: Awaited<ReturnType<typeof open>> | undefined;
        try {
            handle = await open(tmpPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | O_NOFOLLOW, 0o600);
            await handle.writeFile(serialized, 'utf8');
            await handle.sync();
            await handle.close();
            handle = undefined;

            // Re-verify target directory and target file (if existing) are not symlinks before rename.
            await resolveVerifiedThreadsDir(stewardDir, false);
            try {
                const targetStat = await lstat(targetPath);
                if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
                    throw new Error('Refusing to overwrite non-regular thread context file.');
                }
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            }
            await rename(tmpPath, targetPath);
            return next;
        } catch (error) {
            await handle?.close().catch(() => undefined);
            await unlink(tmpPath).catch(() => undefined);
            throw error;
        }
    });
}
