import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, rmdir, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
    STEWARD_BOT_MAX_MEMORY_BYTES,
    STEWARD_BOT_MAX_SOUL_BYTES,
    STEWARD_BOT_UNINITIALIZED_REVISION,
    StewardBotProfileSchema,
    buildDefaultStewardBotName,
    buildDefaultStewardMemory,
    buildDefaultStewardSoul,
    normalizeStewardBotSkillScope,
    type GoalAuthorAgent,
    type GoalProjectStewardConfigData,
    type GoalProjectStewardConfigResponse,
    type GoalProjectStewardConfigWriteRequest,
    type ProjectStewardTemplateId,
    type StewardBotAvatar,
    type StewardBotMascot,
    type StewardBotOnboardingConfig,
    type StewardBotProfile,
    type StewardBotSkillScope,
} from '@slopus/happy-wire';

export const STEWARD_BOT_DIR_NAME = '.steward';
export const STEWARD_BOT_PROFILE_FILE = 'profile.json';
export const STEWARD_BOT_SOUL_FILE = 'SOUL.md';
export const STEWARD_BOT_MEMORY_FILE = 'MEMORY.md';
export const STEWARD_BOT_WRITE_LOCK_DIR = '.write.lock';
export const STEWARD_BOT_COMMIT_JOURNAL_FILE = '.write-commit.json';
export const STEWARD_BOT_LOCK_OWNER_PATTERN = /^owner-[a-f0-9-]+\.json$/i;

const ALLOWED_STEWARD_FILENAMES = new Set<string>([
    STEWARD_BOT_PROFILE_FILE,
    STEWARD_BOT_SOUL_FILE,
    STEWARD_BOT_MEMORY_FILE,
]);
const SAFE_STAGED_TMP_PATTERN = /^\.[A-Za-z0-9._-]+\.tmp$/;

const MAX_PROFILE_BYTES = 16 * 1024;
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;
const CONSISTENT_READ_ATTEMPTS = 20;
const CROSS_PROCESS_LOCK_WAIT_MS = 25;
const CROSS_PROCESS_LOCK_TIMEOUT_MS = 5_000;

class StewardPathChangedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'StewardPathChangedError';
    }
}

export class StewardBotAlreadyExistsError extends Error {
    readonly current: GoalProjectStewardConfigData;
    constructor(current: GoalProjectStewardConfigData) {
        super('Steward Bot configuration already exists on disk.');
        this.name = 'StewardBotAlreadyExistsError';
        this.current = current;
    }
}

export interface StewardBotFallbackMeta {
    projectTitle: string;
    featureTitle?: string;
    templateId?: ProjectStewardTemplateId;
    defaultAgent?: GoalAuthorAgent;
    model?: string;
    effort?: string;
    memoryEnabled?: boolean;
    allowDelegation?: boolean;
    skillScope?: StewardBotSkillScope;
    onboarding?: StewardBotOnboardingConfig;
    avatar?: StewardBotAvatar;
    mascot?: StewardBotMascot;
    engineeringPath?: string;
    botName?: string;
    defaultSoul?: string;
    defaultMemory?: string;
    /** Fail closed inside cross-process write lock if profile/config is already initialized on disk. */
    createOnly?: boolean;
    /** Only overwrite existing profile fields on relaunch when explicitly set by caller. */
    explicitBotName?: boolean;
    explicitTemplateId?: boolean;
    explicitDefaultAgent?: boolean;
    explicitEngineeringPath?: boolean;
    language?: string;
}

interface VerifiedScope {
    scopePath: string;
    realScope: string;
    scopeDev: number;
    scopeIno: number;
}

interface VerifiedStewardDir extends VerifiedScope {
    dir: string;
    dev: number;
    ino: number;
}

interface FileStatFingerprint {
    exists: boolean;
    dev: number;
    ino: number;
    size: number;
    mtimeMs: number;
}

interface LockOwnerRecord {
    token: string;
    pid: number;
    startedAt: number;
}

const writeLocks = new Map<string, Promise<unknown>>();

async function withScopeLock<T>(scopePath: string, fn: () => Promise<T>): Promise<T> {
    const prev = writeLocks.get(scopePath) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const chain = prev.then(() => gate);
    writeLocks.set(scopePath, chain);
    await prev;
    try {
        return await fn();
    } finally {
        release();
        if (writeLocks.get(scopePath) === chain) {
            writeLocks.delete(scopePath);
        }
    }
}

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

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Compute revision strictly from on-disk raw file contents (absent files hash as null).
 * This keeps revisions deterministic across UI languages even when optional files are absent.
 */
export function computeStewardRawRevision(input: {
    rawProfile: string | null;
    rawSoul: string | null;
    rawMemory: string | null;
}): string {
    return sha256Hex(JSON.stringify([
        input.rawProfile,
        input.rawSoul,
        input.rawMemory,
    ]));
}

async function verifyScopeDirectory(scopePath: string): Promise<VerifiedScope> {
    const scopeInfo = await lstat(scopePath);
    if (scopeInfo.isSymbolicLink() || !scopeInfo.isDirectory()) {
        throw new StewardPathChangedError('Steward scope path must be a regular directory (symlinks are not allowed).');
    }
    const realScope = await realpath(scopePath);
    return {
        scopePath,
        realScope,
        scopeDev: scopeInfo.dev,
        scopeIno: scopeInfo.ino,
    };
}

async function assertScopeUnchanged(scope: VerifiedScope): Promise<void> {
    const scopeInfo = await lstat(scope.scopePath);
    if (
        scopeInfo.isSymbolicLink()
        || !scopeInfo.isDirectory()
        || scopeInfo.dev !== scope.scopeDev
        || scopeInfo.ino !== scope.scopeIno
    ) {
        throw new StewardPathChangedError('Steward scope directory changed concurrently (refusing unsafe path resolution).');
    }
    const resolvedScope = await realpath(scope.scopePath);
    if (resolvedScope !== scope.realScope) {
        throw new StewardPathChangedError('Steward scope directory resolved outside original location (symlinks are not allowed).');
    }
}

async function verifyStewardDirectory(scope: VerifiedScope, mustExist: boolean): Promise<VerifiedStewardDir | null> {
    await assertScopeUnchanged(scope);
    const dir = join(scope.realScope, STEWARD_BOT_DIR_NAME);
    try {
        const info = await lstat(dir);
        if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new StewardPathChangedError('Steward config directory must be a regular directory (symlinks are not allowed).');
        }
        const resolvedDir = await realpath(dir);
        if (resolvedDir !== dir) {
            throw new StewardPathChangedError('Steward config directory resolved outside scope (symlinks are not allowed).');
        }
        return { ...scope, dir, dev: info.dev, ino: info.ino };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            if (mustExist) throw error;
            return null;
        }
        throw error;
    }
}

async function assertDirUnchanged(verified: VerifiedStewardDir): Promise<void> {
    await assertScopeUnchanged(verified);
    const info = await lstat(verified.dir);
    if (info.isSymbolicLink() || !info.isDirectory() || info.dev !== verified.dev || info.ino !== verified.ino) {
        throw new StewardPathChangedError('Steward config directory changed concurrently (refusing unsafe path resolution).');
    }
    const resolvedDir = await realpath(verified.dir);
    if (resolvedDir !== verified.dir) {
        throw new StewardPathChangedError('Steward config directory resolved outside scope (symlinks are not allowed).');
    }
}

async function readLockOwnerFile(filePath: string): Promise<LockOwnerRecord | null> {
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
        const parsed = JSON.parse(buf.subarray(0, offset).toString('utf8')) as Partial<LockOwnerRecord>;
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

async function hasCommitJournal(verified: VerifiedStewardDir): Promise<boolean> {
    try {
        await lstat(join(verified.dir, STEWARD_BOT_COMMIT_JOURNAL_FILE));
        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        return true;
    }
}

async function isLockDirOwnedByLiveOrUnknown(verified: VerifiedStewardDir): Promise<boolean> {
    const lockDir = join(verified.dir, STEWARD_BOT_WRITE_LOCK_DIR);
    try {
        const lockStat = await lstat(lockDir);
        if (lockStat.isSymbolicLink() || !lockStat.isDirectory()) return true;
        const entries = await readdir(lockDir);
        if (entries.length === 0) return false;
        for (const entry of entries) {
            if (!STEWARD_BOT_LOCK_OWNER_PATTERN.test(entry)) return true;
            const owner = await readLockOwnerFile(join(lockDir, entry));
            if (!owner || isPidAlive(owner.pid)) return true;
        }
        return false;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        return true;
    }
}

async function isActiveWriteLockPresent(verified: VerifiedStewardDir): Promise<boolean> {
    // An unrecovered commit journal proves a writer crashed mid-commit; NEVER serve a mixed snapshot.
    if (await hasCommitJournal(verified)) return true;
    return isLockDirOwnedByLiveOrUnknown(verified);
}

interface CommitJournalEntry {
    filename: string;
    tmpName: string;
    sha256: string;
    previousSha256: string | null;
}

interface CommitJournalRecord {
    version: 1;
    entries: CommitJournalEntry[];
}

async function readFileSha256NoFollow(
    verified: VerifiedStewardDir,
    filename: string,
    maxBytes: number,
): Promise<{ exists: boolean; sha256: string | null; stat: FileStatFingerprint | null }> {
    const filePath = join(verified.dir, filename);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
        await assertDirUnchanged(verified);
        handle = await open(filePath, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const info = await handle.stat();
        if (!info.isFile() || info.size > maxBytes) {
            throw new Error(`Steward file is invalid or oversized during recovery: ${basename(filePath)}`);
        }
        await assertDirUnchanged(verified);
        if ((await realpath(filePath)) !== filePath) {
            throw new Error(`Symlinks are not allowed for steward file: ${basename(filePath)}`);
        }
        const buf = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
            const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset);
            if (bytesRead <= 0) break;
            offset += bytesRead;
        }
        return {
            exists: true,
            sha256: createHash('sha256').update(buf.subarray(0, offset)).digest('hex'),
            stat: { exists: true, dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs },
        };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return { exists: false, sha256: null, stat: null };
        }
        throw error;
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

async function writeExclusiveFileWithStat(
    verified: VerifiedStewardDir,
    filePath: string,
    content: string,
): Promise<FileStatFingerprint> {
    await assertDirUnchanged(verified);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
        handle = await open(
            filePath,
            constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | O_NOFOLLOW,
            0o600,
        );
        await handle.writeFile(content, 'utf8');
        await handle.sync();
        const info = await handle.stat();
        return { exists: true, dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs };
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

/**
 * Caller MUST hold `withCrossProcessDirLock(verified)`.
 * Crash recovery for `.write-commit.json` is strictly two-phase:
 * - Phase 1 audits EVERY entry without mutating disk: each live target must be EITHER already at `sha256`
 *   OR still at exact `previousSha256` with an intact staged temp file matching `sha256`.
 *   Any external modification or missing/corrupted staged temp halts immediately, keeping the journal & staged
 *   files intact so readers NEVER observe a mixed state and external edits are NEVER overwritten.
 * - Phase 2 replays remaining renames only after Phase 1 succeeds 100%, verifies every target now matches `sha256`,
 *   and ONLY THEN unlinks `.write-commit.json`.
 */
async function recoverPendingCommitLocked(verified: VerifiedStewardDir): Promise<void> {
    const journalPath = join(verified.dir, STEWARD_BOT_COMMIT_JOURNAL_FILE);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    let journalStat: FileStatFingerprint;
    let rawJson: string;
    try {
        await assertDirUnchanged(verified);
        handle = await open(journalPath, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const info = await handle.stat();
        if (!info.isFile() || info.size > MAX_PROFILE_BYTES) {
            throw new Error('Steward commit journal is invalid or oversized.');
        }
        const buf = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
            const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset);
            if (bytesRead <= 0) break;
            offset += bytesRead;
        }
        rawJson = buf.subarray(0, offset).toString('utf8');
        journalStat = { exists: true, dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
    } finally {
        await handle?.close().catch(() => undefined);
    }

    const parsed = JSON.parse(rawJson) as Partial<CommitJournalRecord>;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.entries) || parsed.entries.length === 0) {
        throw new Error('Steward commit journal format is invalid.');
    }

    type RecoveryStep =
        | { item: CommitJournalEntry; action: 'already-committed'; cleanupTmpStat: FileStatFingerprint | null }
        | { item: CommitJournalEntry; action: 'replay' };
    const plan: RecoveryStep[] = [];

    // Phase 1: zero-mutation preflight audit across ALL journal entries.
    for (const item of parsed.entries) {
        if (
            !item
            || !ALLOWED_STEWARD_FILENAMES.has(item.filename)
            || typeof item.tmpName !== 'string'
            || !SAFE_STAGED_TMP_PATTERN.test(item.tmpName)
            || typeof item.sha256 !== 'string'
            || !/^[a-f0-9]{64}$/.test(item.sha256)
            || !(item.previousSha256 === null || (typeof item.previousSha256 === 'string' && /^[a-f0-9]{64}$/.test(item.previousSha256)))
        ) {
            throw new Error('Steward commit journal contains an invalid entry.');
        }
        const live = await readFileSha256NoFollow(verified, item.filename, STEWARD_BOT_MAX_MEMORY_BYTES);
        if (live.sha256 === item.sha256) {
            const leftoverTmp = await readFileSha256NoFollow(verified, item.tmpName, STEWARD_BOT_MAX_MEMORY_BYTES);
            plan.push({
                item,
                action: 'already-committed',
                cleanupTmpStat: leftoverTmp.exists && leftoverTmp.sha256 === item.sha256 ? leftoverTmp.stat : null,
            });
            continue;
        }
        if (live.sha256 === item.previousSha256) {
            const staged = await readFileSha256NoFollow(verified, item.tmpName, STEWARD_BOT_MAX_MEMORY_BYTES);
            if (!staged.exists || staged.sha256 !== item.sha256) {
                throw new Error(`Steward configuration recovery halted: staged file missing or corrupted for ${item.filename}.`);
            }
            plan.push({ item, action: 'replay' });
            continue;
        }
        throw new Error(`Steward configuration recovery halted: ${item.filename} was modified externally during an interrupted save.`);
    }

    // Phase 2: replay pending renames (re-checking target sha256 right before each rename).
    for (const step of plan) {
        if (step.action !== 'replay') continue;
        const currentLive = await readFileSha256NoFollow(verified, step.item.filename, STEWARD_BOT_MAX_MEMORY_BYTES);
        if (currentLive.sha256 !== step.item.previousSha256) {
            throw new Error(`Steward configuration recovery halted: ${step.item.filename} changed concurrently before replay.`);
        }
        const tmpPath = join(verified.dir, step.item.tmpName);
        const targetPath = join(verified.dir, step.item.filename);
        await assertTargetNotSymlink(verified, targetPath);
        await rename(tmpPath, targetPath);
    }

    // Phase 3: verify every entry in the committed set now matches its expected sha256 BEFORE removing the journal.
    for (const step of plan) {
        const finalLive = await readFileSha256NoFollow(verified, step.item.filename, STEWARD_BOT_MAX_MEMORY_BYTES);
        if (finalLive.sha256 !== step.item.sha256) {
            throw new Error(`Steward configuration recovery verification failed for ${step.item.filename}.`);
        }
    }
    for (const step of plan) {
        if (step.action === 'already-committed' && step.cleanupTmpStat) {
            await safeUnlinkMatchedFile(verified, join(verified.dir, step.item.tmpName), step.cleanupTmpStat).catch(() => undefined);
        }
    }
    await safeUnlinkMatchedFile(verified, journalPath, journalStat);
}

/**
 * Race-free cross-process directory lock:
 * - Stages a private dir ALREADY containing `owner-<token>.json` and acquires atomically via `rename(tmpDir, lockDir)`.
 * - Stale dead-PID reclamation unlinks ONLY the dead owner's specific `owner-<deadToken>.json` file and calls
 *   non-recursive `rmdir(lockDir)` so dual reclaimers can never delete a racing winner's lock.
 * - Immediately replays any pending `.write-commit.json` crash journal under the lock before running `fn`.
 */
async function withCrossProcessDirLock<T>(verified: VerifiedStewardDir, fn: () => Promise<T>): Promise<T> {
    const lockDir = join(verified.dir, STEWARD_BOT_WRITE_LOCK_DIR);
    const token = randomUUID();
    const ownerFileName = `owner-${token}.json`;
    const tmpDir = join(verified.dir, `.${STEWARD_BOT_WRITE_LOCK_DIR}.tmp.${process.pid}.${token}`);
    const deadline = Date.now() + CROSS_PROCESS_LOCK_TIMEOUT_MS;
    let acquired = false;
    let stagedCreated = false;
    try {
        await assertDirUnchanged(verified);
        await mkdir(tmpDir, { recursive: false, mode: 0o700 });
        stagedCreated = true;
        await writeExclusiveFileWithStat(
            verified,
            join(tmpDir, ownerFileName),
            JSON.stringify({ token, pid: process.pid, startedAt: Date.now() }),
        );

        while (!acquired) {
            await assertDirUnchanged(verified);
            try {
                await rename(tmpDir, lockDir);
                acquired = true;
                stagedCreated = false;
            } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code !== 'ENOTEMPTY' && code !== 'EEXIST') throw error;
                await assertDirUnchanged(verified);
                const lockInfo = await lstat(lockDir).catch(() => null);
                if (lockInfo && !lockInfo.isSymbolicLink() && lockInfo.isDirectory()) {
                    const entries = await readdir(lockDir).catch(() => [] as string[]);
                    let removedDeadOwner = false;
                    for (const entry of entries) {
                        if (!STEWARD_BOT_LOCK_OWNER_PATTERN.test(entry)) continue;
                        const owner = await readLockOwnerFile(join(lockDir, entry));
                        if (owner && !isPidAlive(owner.pid)) {
                            await assertDirUnchanged(verified);
                            await unlink(join(lockDir, entry)).catch(() => undefined);
                            removedDeadOwner = true;
                        }
                    }
                    if (removedDeadOwner || entries.length === 0) {
                        await assertDirUnchanged(verified);
                        // Non-recursive rmdir fails safely with ENOTEMPTY if another acquirer won `rename`.
                        await rmdir(lockDir).catch(() => undefined);
                        if (Date.now() < deadline) {
                            continue;
                        }
                    }
                }
                if (Date.now() >= deadline) {
                    throw new Error('Steward configuration is currently being updated by another process; please retry.');
                }
                await sleep(CROSS_PROCESS_LOCK_WAIT_MS);
            }
        }
        await recoverPendingCommitLocked(verified);
        return await fn();
    } finally {
        try {
            await assertDirUnchanged(verified);
            if (acquired) {
                await unlink(join(lockDir, ownerFileName)).catch(() => undefined);
                await rmdir(lockDir).catch(() => undefined);
            } else if (stagedCreated) {
                await unlink(join(tmpDir, ownerFileName)).catch(() => undefined);
                await rmdir(tmpDir).catch(() => undefined);
            }
        } catch {
            // Never remove another holder's lock or touch a replaced directory.
        }
    }
}

async function statRegularOrMissing(verified: VerifiedStewardDir, filename: string): Promise<FileStatFingerprint> {
    const filePath = join(verified.dir, filename);
    try {
        const info = await lstat(filePath);
        if (info.isSymbolicLink()) {
            throw new Error(`Symlinks are not allowed for steward file: ${basename(filePath)}`);
        }
        if (!info.isFile()) {
            throw new Error(`Steward file is not a regular file: ${basename(filePath)}`);
        }
        return { exists: true, dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return { exists: false, dev: 0, ino: 0, size: 0, mtimeMs: 0 };
        }
        throw error;
    }
}

function fingerprintEqual(a: FileStatFingerprint, b: FileStatFingerprint): boolean {
    return a.exists === b.exists && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

async function readRegularUtf8NoFollow(
    verified: VerifiedStewardDir,
    filename: string,
    maxBytes: number,
): Promise<{ content: string | null; stat: FileStatFingerprint }> {
    const filePath = join(verified.dir, filename);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
        await assertDirUnchanged(verified);
        // O_NONBLOCK prevents blocking indefinitely if an attacker replaced the file with a FIFO.
        handle = await open(filePath, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const info = await handle.stat();
        if (!info.isFile()) {
            throw new Error(`Steward file is not a regular file: ${basename(filePath)}`);
        }
        if (info.size > maxBytes) {
            throw new Error(`Steward file exceeds ${maxBytes} byte limit: ${basename(filePath)}`);
        }
        await assertDirUnchanged(verified);
        const resolvedFile = await realpath(filePath);
        if (resolvedFile !== filePath) {
            throw new Error(`Symlinks are not allowed for steward file: ${basename(filePath)}`);
        }
        const buffer = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
            const { bytesRead } = await handle.read(buffer, offset, info.size - offset, offset);
            if (bytesRead <= 0) break;
            offset += bytesRead;
        }
        return {
            content: buffer.subarray(0, offset).toString('utf8'),
            stat: { exists: true, dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs },
        };
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
            return { content: null, stat: { exists: false, dev: 0, ino: 0, size: 0, mtimeMs: 0 } };
        }
        if (code === 'ELOOP') {
            throw new Error(`Symlinks are not allowed for steward file: ${basename(filePath)}`);
        }
        throw error;
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

/**
 * Cross-process consistent read of profile.json, SOUL.md, and MEMORY.md:
 * - When `holdingWriteLock` is false, refuses snapshots while an active `.write.lock` exists.
 * - Compares opened handle `fstat()` `(dev, ino, size, mtimeMs)` against BOTH before and after path snapshots
 *   so brief swap-and-restore races around `open()` fail closed.
 */
async function readStewardTripleConsistent(
    verified: VerifiedStewardDir,
    holdingWriteLock = false,
): Promise<[string | null, string | null, string | null]> {
    for (let attempt = 0; attempt < CONSISTENT_READ_ATTEMPTS; attempt++) {
        await assertDirUnchanged(verified);
        if (!holdingWriteLock && await isActiveWriteLockPresent(verified)) {
            await sleep(CROSS_PROCESS_LOCK_WAIT_MS);
            continue;
        }
        const before = await Promise.all([
            statRegularOrMissing(verified, STEWARD_BOT_PROFILE_FILE),
            statRegularOrMissing(verified, STEWARD_BOT_SOUL_FILE),
            statRegularOrMissing(verified, STEWARD_BOT_MEMORY_FILE),
        ]);
        const opened = await Promise.all([
            readRegularUtf8NoFollow(verified, STEWARD_BOT_PROFILE_FILE, MAX_PROFILE_BYTES),
            readRegularUtf8NoFollow(verified, STEWARD_BOT_SOUL_FILE, STEWARD_BOT_MAX_SOUL_BYTES),
            readRegularUtf8NoFollow(verified, STEWARD_BOT_MEMORY_FILE, STEWARD_BOT_MAX_MEMORY_BYTES),
        ]);
        await assertDirUnchanged(verified);
        if (!holdingWriteLock && await isActiveWriteLockPresent(verified)) {
            await sleep(CROSS_PROCESS_LOCK_WAIT_MS);
            continue;
        }
        const after = await Promise.all([
            statRegularOrMissing(verified, STEWARD_BOT_PROFILE_FILE),
            statRegularOrMissing(verified, STEWARD_BOT_SOUL_FILE),
            statRegularOrMissing(verified, STEWARD_BOT_MEMORY_FILE),
        ]);
        const allMatched = [0, 1, 2].every(index => (
            fingerprintEqual(before[index], opened[index].stat)
            && fingerprintEqual(opened[index].stat, after[index])
        ));
        if (allMatched) {
            return [opened[0].content, opened[1].content, opened[2].content];
        }
    }
    throw new Error('Steward configuration files changed concurrently during read; please retry.');
}

async function assertTargetNotSymlink(verified: VerifiedStewardDir, filePath: string): Promise<void> {
    await assertDirUnchanged(verified);
    try {
        const info = await lstat(filePath);
        if (info.isSymbolicLink() || !info.isFile()) {
            throw new Error(`Refusing to overwrite non-regular steward file: ${basename(filePath)}`);
        }
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
    }
}

async function safeUnlinkMatchedFile(verified: VerifiedStewardDir, filePath: string, expected: FileStatFingerprint): Promise<boolean> {
    await assertDirUnchanged(verified);
    const info = await lstat(filePath);
    if (
        info.isSymbolicLink()
        || !info.isFile()
        || info.dev !== expected.dev
        || info.ino !== expected.ino
        || info.size !== expected.size
        || info.mtimeMs !== expected.mtimeMs
    ) {
        return false;
    }
    await assertDirUnchanged(verified);
    await unlink(filePath);
    return true;
}

/**
 * Caller MUST hold `withCrossProcessDirLock(verified)`.
 * 1. Stages all temp files first, capturing each temp file's pre-rename `(dev, ino, size, mtimeMs)` directly from its open handle.
 * 2. Publishes `.write-commit.json` (with BOTH expected new `sha256` and original `previousSha256`) atomically so a mid-rename
 *    crash or incomplete rollback NEVER leaves readers observing a mixed version and NEVER overwrites external edits.
 * 3. Renames sequentially; in-process rollback compares live targets against the PRE-RENAME staged fingerprint and ONLY removes
 *    un-committed staged temps + `.write-commit.json` when ALL committed files are proven rolled back cleanly.
 */
async function atomicWriteStewardTripleLocked(
    verified: VerifiedStewardDir,
    files: Array<{ filename: string; content: string; previous: string | null }>,
): Promise<void> {
    const staged: Array<{
        filename: string;
        previous: string | null;
        previousSha256: string | null;
        tmpName: string;
        tmpPath: string;
        sha256: string;
        stat: FileStatFingerprint;
    }> = [];
    try {
        for (const item of files) {
            const targetPath = join(verified.dir, item.filename);
            await assertTargetNotSymlink(verified, targetPath);
            const tmpName = `.${item.filename}.${process.pid}.${randomUUID()}.tmp`;
            const tmpPath = join(verified.dir, tmpName);
            const stat = await writeExclusiveFileWithStat(verified, tmpPath, item.content);
            const sha256 = createHash('sha256').update(item.content, 'utf8').digest('hex');
            const previousSha256 = item.previous === null
                ? null
                : createHash('sha256').update(item.previous, 'utf8').digest('hex');
            staged.push({
                filename: item.filename,
                previous: item.previous,
                previousSha256,
                tmpName,
                tmpPath,
                sha256,
                stat,
            });
        }
    } catch (error) {
        if (!(error instanceof StewardPathChangedError)) {
            for (const entry of staged) {
                await safeUnlinkMatchedFile(verified, entry.tmpPath, entry.stat).catch(() => undefined);
            }
        }
        throw error;
    }

    const journalPath = join(verified.dir, STEWARD_BOT_COMMIT_JOURNAL_FILE);
    const journalTmpPath = join(verified.dir, `.write-commit.${process.pid}.${randomUUID()}.tmp`);
    const journalPayload: CommitJournalRecord = {
        version: 1,
        entries: staged.map(entry => ({
            filename: entry.filename,
            tmpName: entry.tmpName,
            sha256: entry.sha256,
            previousSha256: entry.previousSha256,
        })),
    };
    let journalStat: FileStatFingerprint | null = null;
    try {
        journalStat = await writeExclusiveFileWithStat(verified, journalTmpPath, JSON.stringify(journalPayload));
        await assertTargetNotSymlink(verified, journalPath);
        await rename(journalTmpPath, journalPath);
    } catch (error) {
        if (!(error instanceof StewardPathChangedError)) {
            if (journalStat) {
                await safeUnlinkMatchedFile(verified, journalTmpPath, journalStat).catch(() => undefined);
            }
            for (const entry of staged) {
                await safeUnlinkMatchedFile(verified, entry.tmpPath, entry.stat).catch(() => undefined);
            }
        }
        throw error;
    }

    const committed: Array<{ filename: string; previous: string | null; stat: FileStatFingerprint }> = [];
    let commitIndex = 0;
    try {
        for (; commitIndex < staged.length; commitIndex++) {
            const entry = staged[commitIndex];
            const targetPath = join(verified.dir, entry.filename);
            await assertTargetNotSymlink(verified, targetPath);
            await rename(entry.tmpPath, targetPath);
            // Record the PRE-RENAME staged handle fingerprint so concurrent post-rename external edits are never misidentified as ours.
            committed.push({
                filename: entry.filename,
                previous: entry.previous,
                stat: entry.stat,
            });
        }
        await safeUnlinkMatchedFile(verified, journalPath, journalStat);
    } catch (error) {
        if (!(error instanceof StewardPathChangedError)) {
            // Attempt full rollback of committed files BEFORE touching remaining staged temps or commit journal.
            // If ANY rollback cannot be verified, preserve journal + remaining staged temps so mixed state is NEVER unmasked.
            let allRolledBackCleanly = true;
            for (const entry of committed.reverse()) {
                try {
                    const targetPath = join(verified.dir, entry.filename);
                    if (entry.previous === null) {
                        const removed = await safeUnlinkMatchedFile(verified, targetPath, entry.stat);
                        if (!removed) allRolledBackCleanly = false;
                    } else {
                        await assertDirUnchanged(verified);
                        const tmpRollback = join(verified.dir, `.${entry.filename}.rb.${process.pid}.${randomUUID()}.tmp`);
                        let tmpRbStat: FileStatFingerprint | null = null;
                        try {
                            tmpRbStat = await writeExclusiveFileWithStat(verified, tmpRollback, entry.previous);
                            await assertDirUnchanged(verified);
                            const liveInfo = await lstat(targetPath);
                            const liveMatches = !liveInfo.isSymbolicLink()
                                && liveInfo.isFile()
                                && liveInfo.dev === entry.stat.dev
                                && liveInfo.ino === entry.stat.ino
                                && liveInfo.size === entry.stat.size
                                && liveInfo.mtimeMs === entry.stat.mtimeMs;
                            if (liveMatches) {
                                await rename(tmpRollback, targetPath);
                            } else {
                                allRolledBackCleanly = false;
                                await safeUnlinkMatchedFile(verified, tmpRollback, tmpRbStat).catch(() => undefined);
                            }
                        } catch (rbError) {
                            allRolledBackCleanly = false;
                            if (tmpRbStat && !(rbError instanceof StewardPathChangedError)) {
                                await safeUnlinkMatchedFile(verified, tmpRollback, tmpRbStat).catch(() => undefined);
                            }
                        }
                    }
                } catch {
                    allRolledBackCleanly = false;
                }
            }
            if (allRolledBackCleanly) {
                for (let i = commitIndex; i < staged.length; i++) {
                    await safeUnlinkMatchedFile(verified, staged[i].tmpPath, staged[i].stat).catch(() => undefined);
                }
                await safeUnlinkMatchedFile(verified, journalPath, journalStat).catch(() => undefined);
            }
        }
        throw error;
    }
}

function buildFallbackData(scopePath: string, meta: StewardBotFallbackMeta): GoalProjectStewardConfigData {
    const dir = join(scopePath, STEWARD_BOT_DIR_NAME);
    const templateId = meta.templateId ?? 'multi-model-dev';
    const defaultAgent = meta.defaultAgent ?? 'codex';
    const name = (meta.botName?.trim() || buildDefaultStewardBotName({
        projectTitle: meta.projectTitle,
        featureTitle: meta.featureTitle,
        language: meta.language,
    })).slice(0, 120);
    const normalizedSkillScope = meta.skillScope ? normalizeStewardBotSkillScope(meta.skillScope) : undefined;
    const profile: StewardBotProfile = {
        version: 1,
        name,
        templateId,
        defaultAgent,
        ...(meta.model?.trim() ? { model: meta.model.trim() } : {}),
        ...(meta.effort?.trim() ? { effort: meta.effort.trim() } : {}),
        ...(meta.avatar ? { avatar: meta.avatar } : {}),
        ...(meta.mascot ? { mascot: meta.mascot } : {}),
        ...(meta.engineeringPath ? { engineeringPath: meta.engineeringPath } : {}),
        proactivePush: true,
        ...(meta.memoryEnabled !== undefined ? { memoryEnabled: meta.memoryEnabled } : {}),
        ...(meta.allowDelegation !== undefined ? { allowDelegation: meta.allowDelegation } : {}),
        ...(normalizedSkillScope ? { skillScope: normalizedSkillScope } : {}),
        ...(meta.onboarding ? { onboarding: meta.onboarding } : {}),
        updatedAt: 0,
    };
    const soul = meta.defaultSoul ?? buildDefaultStewardSoul({
        templateId,
        botName: name,
        projectTitle: meta.projectTitle,
        featureTitle: meta.featureTitle,
        scopePath,
        engineeringPath: meta.engineeringPath,
        language: meta.language,
    });
    const memory = meta.defaultMemory ?? buildDefaultStewardMemory({
        projectTitle: meta.projectTitle,
        featureTitle: meta.featureTitle,
        language: meta.language,
    });
    return {
        initialized: false,
        scopePath,
        soulPath: join(dir, STEWARD_BOT_SOUL_FILE),
        memoryPath: join(dir, STEWARD_BOT_MEMORY_FILE),
        profilePath: join(dir, STEWARD_BOT_PROFILE_FILE),
        profile,
        soul,
        memory,
        revision: STEWARD_BOT_UNINITIALIZED_REVISION,
    };
}

async function readStewardBotConfigUnlocked(
    scope: VerifiedScope,
    meta: StewardBotFallbackMeta,
    holdingWriteLock = false,
): Promise<{
    data: GoalProjectStewardConfigData;
    verified: VerifiedStewardDir | null;
    raw: { profile: string | null; soul: string | null; memory: string | null };
}> {
    const fallback = buildFallbackData(scope.realScope, meta);
    const verified = await verifyStewardDirectory(scope, false);
    if (!verified) {
        return { data: fallback, verified: null, raw: { profile: null, soul: null, memory: null } };
    }

    const [rawProfile, rawSoul, rawMemory] = await readStewardTripleConsistent(verified, holdingWriteLock);
    if (rawProfile === null && rawSoul === null && rawMemory === null) {
        return { data: fallback, verified, raw: { profile: null, soul: null, memory: null } };
    }

    let profile: StewardBotProfile = fallback.profile;
    if (rawProfile !== null) {
        try {
            const parsed = StewardBotProfileSchema.safeParse(JSON.parse(rawProfile));
            if (parsed.success) profile = parsed.data;
        } catch {
            // Fall back to synthesized profile when profile.json was hand-edited with invalid JSON.
        }
    }

    const soul = rawSoul ?? fallback.soul;
    const memory = rawMemory ?? fallback.memory;
    return {
        data: {
            initialized: true,
            scopePath: verified.realScope,
            soulPath: join(verified.dir, STEWARD_BOT_SOUL_FILE),
            memoryPath: join(verified.dir, STEWARD_BOT_MEMORY_FILE),
            profilePath: join(verified.dir, STEWARD_BOT_PROFILE_FILE),
            profile,
            soul,
            memory,
            revision: computeStewardRawRevision({ rawProfile, rawSoul, rawMemory }),
        },
        verified,
        raw: { profile: rawProfile, soul: rawSoul, memory: rawMemory },
    };
}

async function ensureVerifiedStewardDir(scope: VerifiedScope): Promise<VerifiedStewardDir> {
    let verified = await verifyStewardDirectory(scope, false);
    if (!verified) {
        await assertScopeUnchanged(scope);
        const dir = join(scope.realScope, STEWARD_BOT_DIR_NAME);
        await mkdir(dir, { recursive: false, mode: 0o700 }).catch(async (error: NodeJS.ErrnoException) => {
            if (error.code !== 'EEXIST') throw error;
        });
        verified = await verifyStewardDirectory(scope, true);
    }
    if (!verified) throw new Error('Steward config directory unavailable');
    return verified;
}

/**
 * Reads `<scopePath>/.steward/` or returns an uninitialized preview without creating `.steward/`.
 * If a previous writer crashed mid-commit (leaving `.write-commit.json` with no live lock owner),
 * finishes replaying the interrupted commit under the cross-process lock before reading.
 */
export async function readStewardBotConfig(
    scopePath: string,
    meta: StewardBotFallbackMeta,
): Promise<GoalProjectStewardConfigData> {
    return withScopeLock(scopePath, async () => {
        const scope = await verifyScopeDirectory(scopePath);
        const existingDir = await verifyStewardDirectory(scope, false);
        if (existingDir && await hasCommitJournal(existingDir) && !(await isLockDirOwnedByLiveOrUnknown(existingDir))) {
            await withCrossProcessDirLock(existingDir, async () => undefined);
        }
        const { data } = await readStewardBotConfigUnlocked(scope, meta, false);
        return data;
    });
}

/**
 * Ensures `<scopePath>/.steward/` has `profile.json`, `SOUL.md`, and `MEMORY.md`.
 * Acquires the cross-process `.write.lock` BEFORE reading & checking existing files so concurrent initializations serialize cleanly.
 */
export async function ensureStewardBotInitialized(
    scopePath: string,
    meta: StewardBotFallbackMeta,
): Promise<GoalProjectStewardConfigData> {
    return withScopeLock(scopePath, async () => {
        const scope = await verifyScopeDirectory(scopePath);
        const verified = await ensureVerifiedStewardDir(scope);
        return withCrossProcessDirLock(verified, async () => {
            const { data: current, raw } = await readStewardBotConfigUnlocked(scope, meta, true);
            if (meta.createOnly && (current.initialized || raw.profile !== null)) {
                throw new StewardBotAlreadyExistsError(current);
            }
            const now = Date.now();
            let nextProfile: StewardBotProfile;
            const shouldApplyBotName = meta.explicitBotName !== false && Boolean(meta.botName?.trim());
            if (raw.profile !== null) {
                nextProfile = {
                    ...current.profile,
                    ...(shouldApplyBotName && meta.botName?.trim() ? { name: meta.botName.trim().slice(0, 120) } : {}),
                    ...(meta.explicitTemplateId && meta.templateId ? { templateId: meta.templateId } : {}),
                    ...(meta.explicitDefaultAgent && meta.defaultAgent ? { defaultAgent: meta.defaultAgent } : {}),
                    updatedAt: now,
                };
                if (meta.explicitEngineeringPath) {
                    if (meta.engineeringPath?.trim()) {
                        nextProfile.engineeringPath = meta.engineeringPath.trim();
                    } else {
                        delete nextProfile.engineeringPath;
                    }
                }
            } else {
                nextProfile = {
                    ...current.profile,
                    updatedAt: now,
                };
            }

            const profileChanged = raw.profile === null
                || Boolean(shouldApplyBotName && nextProfile.name !== current.profile.name)
                || Boolean(meta.explicitTemplateId && nextProfile.templateId !== current.profile.templateId)
                || Boolean(meta.explicitDefaultAgent && nextProfile.defaultAgent !== current.profile.defaultAgent)
                || Boolean(meta.explicitEngineeringPath && (nextProfile.engineeringPath ?? '') !== (current.profile.engineeringPath ?? ''));

            const nextProfileText = `${JSON.stringify(nextProfile, null, 2)}\n`;
            const pendingWrites: Array<{ filename: string; content: string; previous: string | null }> = [];
            if (raw.soul === null) {
                pendingWrites.push({ filename: STEWARD_BOT_SOUL_FILE, content: current.soul, previous: null });
            }
            if (raw.memory === null) {
                pendingWrites.push({ filename: STEWARD_BOT_MEMORY_FILE, content: current.memory, previous: null });
            }
            if (profileChanged) {
                pendingWrites.push({
                    filename: STEWARD_BOT_PROFILE_FILE,
                    content: nextProfileText,
                    previous: raw.profile,
                });
            }
            if (pendingWrites.length > 0) {
                await atomicWriteStewardTripleLocked(verified, pendingWrites);
            }

            const finalProfileText = profileChanged ? nextProfileText : raw.profile;
            const finalSoul = raw.soul ?? current.soul;
            const finalMemory = raw.memory ?? current.memory;
            return {
                initialized: true,
                scopePath: verified.realScope,
                soulPath: join(verified.dir, STEWARD_BOT_SOUL_FILE),
                memoryPath: join(verified.dir, STEWARD_BOT_MEMORY_FILE),
                profilePath: join(verified.dir, STEWARD_BOT_PROFILE_FILE),
                profile: profileChanged ? nextProfile : current.profile,
                soul: finalSoul,
                memory: finalMemory,
                revision: computeStewardRawRevision({
                    rawProfile: finalProfileText,
                    rawSoul: finalSoul,
                    rawMemory: finalMemory,
                }),
            };
        });
    });
}

export async function writeStewardBotConfig(
    scopePath: string,
    input: GoalProjectStewardConfigWriteRequest,
    meta: StewardBotFallbackMeta,
    validateEngineeringDir?: (engineeringPath: string) => Promise<string>,
): Promise<GoalProjectStewardConfigResponse> {
    if (Buffer.byteLength(input.soul, 'utf8') > STEWARD_BOT_MAX_SOUL_BYTES) {
        return { success: false, code: 'INVALID', error: `SOUL.md exceeds ${STEWARD_BOT_MAX_SOUL_BYTES} UTF-8 bytes.` };
    }
    if (Buffer.byteLength(input.memory, 'utf8') > STEWARD_BOT_MAX_MEMORY_BYTES) {
        return { success: false, code: 'INVALID', error: `MEMORY.md exceeds ${STEWARD_BOT_MAX_MEMORY_BYTES} UTF-8 bytes.` };
    }

    let resolvedEngineeringPath: string | undefined;
    const rawEngineering = input.profile.engineeringPath?.trim();
    if (rawEngineering) {
        try {
            resolvedEngineeringPath = validateEngineeringDir
                ? await validateEngineeringDir(rawEngineering)
                : rawEngineering;
        } catch (error) {
            return {
                success: false,
                code: 'INVALID',
                error: error instanceof Error ? error.message : 'Invalid engineering repository path.',
            };
        }
    }

    return withScopeLock(scopePath, async () => {
        const scope = await verifyScopeDirectory(scopePath);
        // Acquire cross-process `.write.lock` BEFORE reading and validating expectedRevision so two processes cannot both pass check and drop an update.
        const verified = await ensureVerifiedStewardDir(scope);
        return withCrossProcessDirLock(verified, async () => {
            const { data: current, raw } = await readStewardBotConfigUnlocked(scope, meta, true);
            const expected = typeof input.expectedRevision === 'string' ? input.expectedRevision.trim() : '';
            if (!expected) {
                return {
                    success: false,
                    code: 'CONFLICT',
                    error: 'expectedRevision is required to save Steward Bot configuration.',
                    current,
                };
            }
            if (expected === STEWARD_BOT_UNINITIALIZED_REVISION) {
                if (current.initialized) {
                    return {
                        success: false,
                        code: 'CONFLICT',
                        error: 'Steward Bot configuration was already initialized on disk. Reload the latest version before saving.',
                        current,
                    };
                }
            } else if (!current.initialized || expected !== current.revision) {
                return {
                    success: false,
                    code: 'CONFLICT',
                    error: 'Steward Bot configuration changed on disk. Reload the latest version before saving.',
                    current,
                };
            }

            const resolvedModel = input.profile.model === null
                ? undefined
                : input.profile.model !== undefined
                    ? input.profile.model.trim() || undefined
                    : current.profile.model;
            const resolvedEffort = input.profile.effort === null
                ? undefined
                : input.profile.effort !== undefined
                    ? input.profile.effort.trim() || undefined
                    : current.profile.effort;
            const resolvedMemoryEnabled = input.profile.memoryEnabled !== undefined
                ? input.profile.memoryEnabled
                : current.profile.memoryEnabled;
            const resolvedAllowDelegation = input.profile.allowDelegation !== undefined
                ? input.profile.allowDelegation
                : current.profile.allowDelegation;
            const resolvedSkillScope = input.profile.skillScope !== undefined
                ? normalizeStewardBotSkillScope(input.profile.skillScope)
                : current.profile.skillScope;
            const resolvedOnboarding = input.profile.onboarding === null
                ? undefined
                : input.profile.onboarding !== undefined
                    ? input.profile.onboarding
                    : current.profile.onboarding;

            const nextProfile: StewardBotProfile = {
                version: 1,
                name: input.profile.name.trim().slice(0, 120),
                templateId: input.profile.templateId,
                defaultAgent: input.profile.defaultAgent,
                ...(resolvedModel ? { model: resolvedModel } : {}),
                ...(resolvedEffort ? { effort: resolvedEffort } : {}),
                ...(input.profile.avatar ?? current.profile.avatar ? { avatar: input.profile.avatar ?? current.profile.avatar } : {}),
                ...(input.profile.mascot ?? current.profile.mascot ? { mascot: input.profile.mascot ?? current.profile.mascot } : {}),
                ...(resolvedEngineeringPath ? { engineeringPath: resolvedEngineeringPath } : {}),
                proactivePush: input.profile.proactivePush,
                ...(resolvedMemoryEnabled !== undefined ? { memoryEnabled: resolvedMemoryEnabled } : {}),
                ...(resolvedAllowDelegation !== undefined ? { allowDelegation: resolvedAllowDelegation } : {}),
                ...(resolvedSkillScope ? { skillScope: resolvedSkillScope } : {}),
                ...(resolvedOnboarding ? { onboarding: resolvedOnboarding } : {}),
                updatedAt: Date.now(),
            };
            const nextProfileText = `${JSON.stringify(nextProfile, null, 2)}\n`;

            await atomicWriteStewardTripleLocked(verified, [
                { filename: STEWARD_BOT_SOUL_FILE, content: input.soul, previous: raw.soul },
                { filename: STEWARD_BOT_MEMORY_FILE, content: input.memory, previous: raw.memory },
                { filename: STEWARD_BOT_PROFILE_FILE, content: nextProfileText, previous: raw.profile },
            ]);

            return {
                success: true,
                initialized: true,
                scopePath: verified.realScope,
                soulPath: join(verified.dir, STEWARD_BOT_SOUL_FILE),
                memoryPath: join(verified.dir, STEWARD_BOT_MEMORY_FILE),
                profilePath: join(verified.dir, STEWARD_BOT_PROFILE_FILE),
                profile: nextProfile,
                soul: input.soul,
                memory: input.memory,
                revision: computeStewardRawRevision({
                    rawProfile: nextProfileText,
                    rawSoul: input.soul,
                    rawMemory: input.memory,
                }),
            };
        });
    });
}
