import type { PortableContextArchive, PortableContextDescriptor, PortableContextHead } from '@slopus/happy-wire';
import {
    getAgentPermissionModeForTaskLevel,
    getTaskPermissionLevelForAgentMode,
    isTaskPermissionModeSelectable,
    normalizeTaskPermissionMode,
} from '@/utils/taskPermissionModes';
import { resolveMessageModeMeta } from './messageMeta';
import type { LocalSettings } from './localSettings';
import type { Settings } from './settings';
import type { Session } from './storageTypes';
import type { PortableForkBoundary } from './portableContext';
import type { Message } from './typesMessage';

const MAX_HANDOFF_ARCHIVES = 4;
const MAX_HANDOFF_BYTES = 16 * 1024 * 1024;
const MAX_PREVIEW_MESSAGES = 200;

export type PortableForkAgent = 'claude' | 'codex' | 'gemini' | 'antigravity' | 'opencode';

const SUPPORTED_PORTABLE_FORK_AGENTS = new Set<PortableForkAgent>(['claude', 'codex', 'gemini', 'antigravity', 'opencode']);

export function resolvePortableForkAgent(flavor: string | null | undefined): PortableForkAgent | null {
    const normalized = (flavor ?? 'claude').trim().toLowerCase();
    return SUPPORTED_PORTABLE_FORK_AGENTS.has(normalized as PortableForkAgent) ? (normalized as PortableForkAgent) : null;
}

export function isRestrictivePermissionMode(mode: string | null | undefined): boolean {
    return mode === 'read-only' || mode === 'plan';
}

export function isSupportedTargetPermissionMode(agent: PortableForkAgent, mode: string): boolean {
    if (!isTaskPermissionModeSelectable(agent, mode)) return false;
    switch (agent) {
        case 'antigravity':
            return mode === 'bypassPermissions';
        case 'codex':
            return mode === 'read-only' || mode === 'acceptEdits' || mode === 'yolo';
        case 'claude':
            return mode === 'plan' || mode === 'default' || mode === 'acceptEdits' || mode === 'bypassPermissions';
        case 'gemini':
            return mode === 'default' || mode === 'yolo';
        case 'opencode':
            return mode === 'default';
    }
}

/**
 * Resolves the source session's effective permission policy, including metadata-backed
 * operating modes (`acpPermissionMode`, `currentOperatingModeCode`) and discussion mode
 * read-only overrides (R2-P0-5).
 */
export function resolveEffectiveSourcePermissionMode(
    session: Pick<Session, 'id' | 'permissionMode' | 'modelMode' | 'metadata' | 'effortLevel' | 'fastMode'> | null | undefined,
    settings?: Pick<Settings, 'agentDefaultOverrides'>,
    localSettings?: Pick<LocalSettings, 'sessionDiscussionModes'>,
): string | null {
    if (!session) return null;
    if (localSettings?.sessionDiscussionModes?.[session.id] === true) {
        return 'read-only';
    }
    return resolveMessageModeMeta(session, settings).permissionMode ?? session.permissionMode ?? null;
}

/**
 * Resolves the child session's permission mode when forking across coding agents.
 * - Never silently weakens a restrictive (`read-only` / `plan`) policy into a write-capable mode.
 * - Never silently upgrades a confirm-tier source into a target's `full-access` override.
 * - Only Codex (`read-only`) and Claude (`plan`) natively support read-only mode; Antigravity,
 *   OpenCode, and Gemini require an explicit user-confirmed target policy (R2-P0-5).
 */
export function resolveForkPermissionMode(args: {
    sourceAgent: PortableForkAgent;
    targetAgent: PortableForkAgent;
    sourcePermissionMode: string | null | undefined;
    explicitTargetPermissionMode?: string | null;
}): string | null {
    const { sourceAgent, targetAgent } = args;
    const sourceMode = normalizeTaskPermissionMode(sourceAgent, args.sourcePermissionMode);
    const explicitMode = normalizeTaskPermissionMode(targetAgent, args.explicitTargetPermissionMode);
    if (explicitMode !== undefined && explicitMode !== null) {
        if (!isSupportedTargetPermissionMode(targetAgent, explicitMode)) {
            throw new Error('portable-fork-permission-policy-required');
        }
        return explicitMode;
    }
    if (!sourceMode) {
        // When source has no known policy, keep target at safe confirm tier instead of allowing
        // an arbitrary full-access target default to sneak in unrequested.
        return targetAgent === 'antigravity'
            ? 'bypassPermissions'
            : getAgentPermissionModeForTaskLevel(targetAgent, 'confirm') ?? 'default';
    }

    if (isRestrictivePermissionMode(sourceMode)) {
        if (targetAgent === 'codex') return 'read-only';
        if (targetAgent === 'claude') return 'plan';
        // Antigravity (`runAcp.ts` only accepts default/bypassPermissions), OpenCode, and Gemini
        // do not natively enforce read-only; require an explicit user choice before spawn.
        throw new Error('portable-fork-permission-policy-required');
    }

    if (sourceAgent === targetAgent && isSupportedTargetPermissionMode(targetAgent, sourceMode)) {
        return sourceMode;
    }

    const level = getTaskPermissionLevelForAgentMode(sourceAgent, sourceMode);
    if (!level) {
        return getAgentPermissionModeForTaskLevel(targetAgent, 'confirm') ?? 'default';
    }
    if (level === 'automatic') {
        return getAgentPermissionModeForTaskLevel(targetAgent, 'automatic')
            ?? getAgentPermissionModeForTaskLevel(targetAgent, 'confirm')
            ?? 'default';
    }
    return getAgentPermissionModeForTaskLevel(targetAgent, level)
        ?? getAgentPermissionModeForTaskLevel(targetAgent, 'confirm')
        ?? 'default';
}

export type PendingPortableForkStatus = 'preparing' | 'failed';

export type PendingPortableForkSnapshot = {
    readonly targetSessionId: string;
    readonly sourceSessionId: string;
    readonly sourceLineageIds: readonly string[];
    readonly lineageIncomplete: boolean;
    readonly agent: PortableForkAgent;
    readonly status: PendingPortableForkStatus;
    readonly errorMessage: string | null;
    readonly previewMessages: readonly Message[];
    readonly retry: () => Promise<void>;
};

type PendingPortableForkRecord = {
    snapshot: PendingPortableForkSnapshot;
    isCurrent: () => boolean;
    attemptId: number;
    settled: Promise<void>;
};

type CommittedForkArchiveRecord = {
    descriptor: PortableContextDescriptor;
    archive: PortableContextArchive;
    owner: unknown;
    isCurrent: () => boolean;
    bytes: number;
};

const pendingForks = new Map<string, PendingPortableForkRecord>();
const listeners = new Set<() => void>();
const committedArchives = new Map<string, CommittedForkArchiveRecord>();
let committedArchiveBytes = 0;

function notify(): void {
    listeners.forEach(listener => listener());
}

function sameHistoryHeads(actual: readonly PortableContextHead[] | undefined, expected: readonly PortableContextHead[] | undefined): boolean {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    return actual.length === expected.length && actual.every((head, index) => {
        const other = expected[index];
        return Boolean(head && other)
            && head.sessionId === other.sessionId
            && head.afterSeq === other.afterSeq
            && head.throughSeq === other.throughSeq;
    });
}

function removeCommittedArchive(targetSessionId: string): void {
    const existing = committedArchives.get(targetSessionId);
    if (!existing) return;
    committedArchiveBytes = Math.max(0, committedArchiveBytes - existing.bytes);
    committedArchives.delete(targetSessionId);
}

export function subscribePendingPortableForks(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function getPendingPortableFork(targetSessionId: string): PendingPortableForkSnapshot | null {
    const record = pendingForks.get(targetSessionId);
    if (!record || !record.isCurrent()) return null;
    return record.snapshot;
}

export function registerPendingPortableFork(input: {
    targetSessionId: string;
    sourceSessionId: string;
    sourceLineageIds: readonly string[];
    lineageIncomplete?: boolean;
    agent: PortableForkAgent;
    previewMessages: readonly Message[];
    isCurrent: () => boolean;
    runAttempt: (isAttemptCurrent: () => boolean, attempt: number) => Promise<void>;
}): PendingPortableForkSnapshot {
    const { targetSessionId, sourceSessionId, agent, isCurrent, runAttempt } = input;
    const sourceLineageIds = Object.freeze([...new Set([sourceSessionId, ...input.sourceLineageIds])]);
    const lineageIncomplete = Boolean(input.lineageIncomplete);
    const previewMessages = Object.freeze([...input.previewMessages]);

    let record!: PendingPortableForkRecord;

    const launchAttempt = (): { attempt: number; settled: Promise<void> } => {
        const attempt = ++record.attemptId;
        const isAttemptCurrent = () => pendingForks.get(targetSessionId) === record && record.attemptId === attempt && record.isCurrent();
        if (record.snapshot.status !== 'preparing' || record.snapshot.errorMessage !== null) {
            record.snapshot = { ...record.snapshot, status: 'preparing', errorMessage: null };
            notify();
        }
        let execution: Promise<void>;
        try {
            execution = Promise.resolve(runAttempt(isAttemptCurrent, attempt));
        } catch (error) {
            execution = Promise.reject(error);
        }
        const settled = execution.then(() => {
            if (!isAttemptCurrent()) return;
            pendingForks.delete(targetSessionId);
            notify();
        }, (error: unknown) => {
            if (pendingForks.get(targetSessionId) !== record || record.attemptId !== attempt) return;
            if (!record.isCurrent()) {
                pendingForks.delete(targetSessionId);
                notify();
                return;
            }
            const errorMessage = error instanceof Error ? error.message : String(error);
            record.snapshot = { ...record.snapshot, status: 'failed', errorMessage };
            notify();
        });
        record.settled = settled;
        return { attempt, settled };
    };

    const retry = async (): Promise<void> => {
        if (pendingForks.get(targetSessionId) !== record || !record.isCurrent()) return;
        const active = record.snapshot.status === 'preparing'
            ? { attempt: record.attemptId, settled: record.settled }
            : launchAttempt();
        await active.settled;
        if (pendingForks.get(targetSessionId) === record
            && record.attemptId === active.attempt
            && record.isCurrent()
            && record.snapshot.status === 'failed') {
            throw new Error(record.snapshot.errorMessage || 'portable-fork-attach-failed');
        }
    };

    const initialSnapshot: PendingPortableForkSnapshot = {
        targetSessionId,
        sourceSessionId,
        sourceLineageIds,
        lineageIncomplete,
        agent,
        status: 'preparing',
        errorMessage: null,
        previewMessages,
        retry,
    };

    record = {
        snapshot: initialSnapshot,
        isCurrent,
        attemptId: 0,
        settled: Promise.resolve(),
    };
    pendingForks.set(targetSessionId, record);
    notify();
    void launchAttempt();
    return record.snapshot;
}

/**
 * Wait until an in-flight background portable fork finishes attaching its
 * verified archive and metadata to `targetSessionId`. Fails closed if the
 * background attach failed so a message is never sent without inherited history.
 */
export async function awaitPendingPortableFork(targetSessionId: string): Promise<void> {
    for (;;) {
        const record = pendingForks.get(targetSessionId);
        if (!record || !record.isCurrent()) return;
        if (record.snapshot.status === 'preparing') {
            await record.settled;
            continue;
        }
        throw new Error(record.snapshot.errorMessage || 'portable-fork-attach-failed');
    }
}

function recordDependsOnSources(record: PendingPortableForkRecord, deletingIds: ReadonlySet<string>): boolean {
    if (!record.isCurrent()) return false;
    if (deletingIds.has(record.snapshot.targetSessionId)) return false;
    if (record.snapshot.lineageIncomplete) return true;
    return deletingIds.has(record.snapshot.sourceSessionId)
        || record.snapshot.sourceLineageIds.some(id => deletingIds.has(id));
}

/**
 * Drain in-flight instant portable forks reading from any deleting source so
 * deletion preflight observes their committed metadata before deleting rows.
 */
export async function awaitPendingPortableForksForSources(deletingIds: ReadonlySet<string>): Promise<void> {
    const waiting: Promise<void>[] = [];
    for (const record of pendingForks.values()) {
        if (record.snapshot.status === 'preparing' && recordDependsOnSources(record, deletingIds)) {
            waiting.push(record.settled);
        }
    }
    if (waiting.length) await Promise.all(waiting);
}

export function hasActivePendingPortableForkForSources(deletingIds: ReadonlySet<string>): boolean {
    for (const record of pendingForks.values()) {
        if (record.snapshot.status === 'preparing' && recordDependsOnSources(record, deletingIds)) {
            return true;
        }
    }
    return false;
}

/**
 * UI-display-only one-shot handoff of a freshly committed, cryptographically
 * verified archive for a newly forked target session. Never read by export,
 * continuation preparation, or deletion preflight paths.
 */
export function seedCommittedForkArchive(input: {
    targetSessionId: string;
    descriptor: PortableContextDescriptor;
    archive: PortableContextArchive;
    owner: unknown;
    isCurrent: () => boolean;
    byteLength?: number;
}): void {
    if (!input.isCurrent()) return;
    const bytes = input.byteLength ?? JSON.stringify(input.archive).length;
    if (bytes > MAX_HANDOFF_BYTES) return;
    removeCommittedArchive(input.targetSessionId);
    while (committedArchives.size >= MAX_HANDOFF_ARCHIVES || committedArchiveBytes + bytes > MAX_HANDOFF_BYTES) {
        const oldestKey = committedArchives.keys().next().value;
        if (oldestKey === undefined) break;
        removeCommittedArchive(oldestKey);
    }
    committedArchives.set(input.targetSessionId, {
        descriptor: input.descriptor,
        archive: input.archive,
        owner: input.owner,
        isCurrent: input.isCurrent,
        bytes,
    });
    committedArchiveBytes += bytes;
}

export function clearCommittedForkArchive(targetSessionId: string, snapshotId?: string): void {
    const existing = committedArchives.get(targetSessionId);
    if (!existing) return;
    if (snapshotId !== undefined && existing.descriptor.id !== snapshotId) return;
    removeCommittedArchive(targetSessionId);
}

export function hasCommittedForkArchive(input: {
    targetSessionId: string;
    descriptor: PortableContextDescriptor;
    sourceSessionId: string;
    owner: unknown;
}): boolean {
    const entry = committedArchives.get(input.targetSessionId);
    if (!entry || !entry.isCurrent() || entry.owner !== input.owner) return false;
    return entry.descriptor.id === input.descriptor.id
        && entry.descriptor.sha256 === input.descriptor.sha256
        && entry.descriptor.sourceSessionId === input.sourceSessionId
        && entry.descriptor.sourceSessionId === input.descriptor.sourceSessionId
        && entry.descriptor.rootSessionId === input.descriptor.rootSessionId
        && sameHistoryHeads(entry.descriptor.heads, input.descriptor.heads)
        && entry.archive.snapshot.id === input.descriptor.id
        && entry.archive.snapshot.sourceSessionId === input.sourceSessionId;
}

export function consumeCommittedForkArchive(input: {
    targetSessionId: string;
    descriptor: PortableContextDescriptor;
    sourceSessionId: string;
    owner: unknown;
}): PortableContextArchive | null {
    const entry = committedArchives.get(input.targetSessionId);
    if (!entry) return null;
    removeCommittedArchive(input.targetSessionId);
    if (!entry.isCurrent() || entry.owner !== input.owner) return null;
    if (entry.descriptor.id !== input.descriptor.id
        || entry.descriptor.sha256 !== input.descriptor.sha256
        || entry.descriptor.sourceSessionId !== input.sourceSessionId
        || entry.descriptor.sourceSessionId !== input.descriptor.sourceSessionId
        || entry.descriptor.rootSessionId !== input.descriptor.rootSessionId
        || !sameHistoryHeads(entry.descriptor.heads, input.descriptor.heads)
        || entry.archive.snapshot.id !== input.descriptor.id
        || entry.archive.snapshot.sourceSessionId !== input.sourceSessionId) {
        return null;
    }
    return entry.archive;
}

export function clearPortableForkRuntime(sessionId: string): void {
    const removedPending = pendingForks.delete(sessionId);
    removeCommittedArchive(sessionId);
    if (removedPending) notify();
}

export function resetPortableForkRuntime(): void {
    const hadPending = pendingForks.size > 0;
    pendingForks.clear();
    committedArchives.clear();
    committedArchiveBytes = 0;
    if (hadPending) notify();
}

/**
 * Build a sanitized, read-only newest-first preview of the source session's
 * loaded text messages up to the optional fork boundary. Never includes cleared
 * history (<= minAfterSeq), unacknowledged local messages, live tool approvals,
 * pending questions, or messages beyond the selected boundary.
 */
export function buildInstantForkPreviewMessages(
    newestFirstMessages: readonly Message[],
    boundary: PortableForkBoundary | undefined,
    getWireSeq: (messageId: string) => number | null,
    getWireBlockKey: (messageId: string) => string | null,
    minAfterSeq = 0,
): Message[] {
    if (!newestFirstMessages.length) return [];
    if (boundary && boundary.seq <= minAfterSeq) return [];
    const chronological = [...newestFirstMessages].reverse();
    const isAdmitted = (msg: Message): boolean => {
        const seq = getWireSeq(msg.id);
        return seq !== null && seq > minAfterSeq;
    };
    let sliced: Message[];
    if (!boundary) {
        sliced = chronological.filter(isAdmitted);
    } else {
        let selectedIndex = -1;
        for (let index = 0; index < chronological.length; index++) {
            const msg = chronological[index];
            const seq = getWireSeq(msg.id);
            if (seq === null || seq <= minAfterSeq || seq !== boundary.seq) continue;
            if (boundary.blockKey != null) {
                if (getWireBlockKey(msg.id) === boundary.blockKey) {
                    selectedIndex = index;
                    break;
                }
            } else if (msg.kind === 'user-text') {
                selectedIndex = index;
                break;
            }
        }
        if (selectedIndex >= 0) {
            let end = selectedIndex + 1;
            if (chronological[selectedIndex].kind === 'user-text'
                && (boundary.blockKey == null || boundary.retainSelectedTurn !== false)) {
                while (end < chronological.length && chronological[end].kind !== 'user-text') {
                    if (!isAdmitted(chronological[end])) break;
                    end++;
                }
            }
            sliced = chronological.slice(0, end).filter(isAdmitted);
        } else {
            // Selected boundary is not in the loaded UI window: never leak
            // unacknowledged messages, cleared messages, or later blocks on the same row.
            sliced = chronological.filter(msg => {
                const seq = getWireSeq(msg.id);
                if (seq === null || seq <= minAfterSeq) return false;
                return boundary.blockKey != null ? seq < boundary.seq : seq <= boundary.seq;
            });
        }
    }

    const sanitized: Message[] = [];
    for (let index = 0; index < sliced.length; index++) {
        const msg = sliced[index];
        if (msg.kind === 'user-text') {
            const text = (msg.displayText ?? msg.text).trim();
            if (!text) continue;
            sanitized.push({
                kind: 'user-text',
                id: `pending-fork:${index}:${msg.id}`,
                localId: null,
                createdAt: msg.createdAt,
                text,
            });
        } else if (msg.kind === 'agent-text' && !msg.isThinking) {
            const text = msg.text.trim();
            if (!text) continue;
            sanitized.push({
                kind: 'agent-text',
                id: `pending-fork:${index}:${msg.id}`,
                localId: null,
                createdAt: msg.createdAt,
                text,
            });
        }
    }
    return sanitized.slice(-MAX_PREVIEW_MESSAGES).reverse();
}
