import * as React from 'react';
import {
    DEFAULT_STEWARD_CONFIG,
    STEWARD_PROTOCOL_VERSION,
    createEmptyStewardUsageBucket,
    type StewardAutoAdvanceStatus,
    type StewardJudgmentRecord,
    type StewardMemoryRule,
    type StewardStateSnapshot,
    type StewardUsageStats,
} from '@slopus/happy-wire';
import { getRuntimeAccountSelection } from '@/auth/accountRuntime';

export interface StewardMachineCache {
    snapshot: StewardStateSnapshot;
    configRevision: number;
    fullSnapshotRevision: number;
    incrementalMemoriesById: Record<string, { revision: number; memory: StewardMemoryRule }>;
    sessionMutedById: Record<string, boolean>;
    sessionAutoAdvanceById: Record<string, StewardAutoAdvanceStatus | null>;
    sessionLogsById: Record<string, StewardJudgmentRecord[]>;
    sessionMuteRevisionById: Record<string, number>;
    sessionLogsRevisionById: Record<string, number>;
    hasSnapshot: boolean;
    updatedAt: number;
}

export interface ApplyStewardSnapshotResult {
    machineApplied: boolean;
    sessionApplied: boolean;
    needsRefresh: boolean;
    needsSessionRefresh: boolean;
}

const emptyStats = (): StewardUsageStats => ({
    today: createEmptyStewardUsageBucket(),
    last7d: createEmptyStewardUsageBucket(),
    all: createEmptyStewardUsageBucket(),
});

export function createDefaultStewardSnapshot(): StewardStateSnapshot {
    return {
        protocolVersion: STEWARD_PROTOCOL_VERSION,
        revision: 0,
        config: { ...DEFAULT_STEWARD_CONFIG, thresholds: { ...DEFAULT_STEWARD_CONFIG.thresholds } },
        sessionMuted: false,
        recentLogs: [],
        memories: [],
        stats: emptyStats(),
    };
}

function cacheKey(machineId: string): string {
    try {
        const account = getRuntimeAccountSelection();
        return `${account?.key ?? 'default'}::${machineId}`;
    } catch {
        return `default::${machineId}`;
    }
}

let cacheByMachine: Record<string, StewardMachineCache> = {};
const listeners = new Set<() => void>();

function emit(): void {
    listeners.forEach(listener => listener());
}

export function subscribeStewardStore(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function getStewardMachineCache(machineId?: string | null): StewardMachineCache | null {
    if (!machineId) return null;
    return cacheByMachine[cacheKey(machineId)] ?? null;
}

export function applyStewardSnapshot(
    machineId: string,
    snapshot: StewardStateSnapshot,
    sessionId?: string,
): ApplyStewardSnapshotResult {
    const key = cacheKey(machineId);
    const prev = cacheByMachine[key];
    // Track full-snapshot (config/memories) revisions independently from partial incremental log revisions
    // so an unrelated r7 log update never drops an r6 config/memory mutation snapshot, while still signaling
    // callers to run one bounded reconciliation refresh when snapshot.revision < prev.snapshot.revision (R5 P2-3).
    const machineNewest = !prev || snapshot.revision >= prev.snapshot.revision;
    const fullApplied = !prev || !prev.hasSnapshot || snapshot.revision >= prev.fullSnapshotRevision;
    const machineApplied = machineNewest || fullApplied;

    const prevMuteRev = sessionId ? prev?.sessionMuteRevisionById[sessionId] : undefined;
    const prevLogsRev = sessionId ? prev?.sessionLogsRevisionById[sessionId] : undefined;
    const prevAa = sessionId ? prev?.sessionAutoAdvanceById?.[sessionId] : undefined;
    const incomingAa = sessionId ? snapshot.sessionAutoAdvance : undefined;
    const muteApplied = Boolean(sessionId && (prevMuteRev === undefined || snapshot.revision >= prevMuteRev));
    const logsApplied = Boolean(sessionId && (prevLogsRev === undefined || snapshot.revision >= prevLogsRev));
    // Reconcile per-session Auto-Advance strictly by daemon-issued `updatedAt` (independent of StewardStore revision).
    // Never let a stale pre-enable `null` snapshot clobber an active entry; disables always arrive as a newer `user_stopped` tombstone.
    const autoAdvanceApplied = Boolean(
        sessionId
        && incomingAa !== undefined
        && (
            incomingAa !== null
                ? (!prevAa || incomingAa.updatedAt >= prevAa.updatedAt)
                : (!prevAa || !prevAa.enabled)
        ),
    );
    const sessionApplied = muteApplied || logsApplied || autoAdvanceApplied;
    const needsRefresh = Boolean(prev && snapshot.revision < prev.snapshot.revision);
    const needsSessionRefresh = Boolean(sessionId && needsRefresh);

    if (!machineApplied && !sessionApplied) {
        return { machineApplied: false, sessionApplied: false, needsRefresh, needsSessionRefresh };
    }

    // Retain any newer incremental memories (e.g. r7 record_outcome) above this snapshot's revision (r6)
    // so an r6 full snapshot never drops an r7 memory even if catch-up refresh fails (R6 P2-3).
    const survivingIncremental: Record<string, { revision: number; memory: StewardMemoryRule }> = {};
    for (const [memId, entry] of Object.entries(prev?.incrementalMemoriesById ?? {})) {
        if (entry.revision > snapshot.revision) {
            survivingIncremental[memId] = entry;
        }
    }
    const mergeNewerMemories = (base: StewardMemoryRule[]): StewardMemoryRule[] => {
        const overlays = Object.values(survivingIncremental).sort((a, b) => a.revision - b.revision);
        let merged = base;
        for (const entry of overlays) {
            merged = [entry.memory, ...merged.filter(item => item.id !== entry.memory.id)];
        }
        return merged;
    };

    const nextSnapshot: StewardStateSnapshot = machineNewest
        ? { ...snapshot, memories: mergeNewerMemories(snapshot.memories) }
        : fullApplied && prev
            ? {
                ...prev.snapshot,
                dynamicModels: snapshot.dynamicModels,
                modelRouting: snapshot.modelRouting,
                stewardV2: snapshot.stewardV2,
                autoAdvanceSupported: snapshot.autoAdvanceSupported ?? prev.snapshot.autoAdvanceSupported,
                config: snapshot.config,
                memories: mergeNewerMemories(snapshot.memories),
            }
            : prev!.snapshot;
    const nextConfigRev = machineNewest || fullApplied
        ? Math.max(prev?.configRevision ?? 0, snapshot.revision)
        : (prev?.configRevision ?? 0);
    const nextFullRev = machineNewest || fullApplied
        ? Math.max(prev?.fullSnapshotRevision ?? 0, snapshot.revision)
        : (prev?.fullSnapshotRevision ?? 0);

    const nextMuted = { ...(prev?.sessionMutedById ?? {}) };
    const nextAutoAdvance = { ...(prev?.sessionAutoAdvanceById ?? {}) };
    const nextSessionLogs = { ...(prev?.sessionLogsById ?? {}) };
    const nextMuteRev = { ...(prev?.sessionMuteRevisionById ?? {}) };
    const nextLogsRev = { ...(prev?.sessionLogsRevisionById ?? {}) };
    if (sessionId && muteApplied) {
        nextMuted[sessionId] = snapshot.sessionMuted;
        nextMuteRev[sessionId] = snapshot.revision;
    }
    if (sessionId && autoAdvanceApplied) {
        nextAutoAdvance[sessionId] = incomingAa ?? null;
    }
    if (sessionId && logsApplied) {
        nextSessionLogs[sessionId] = snapshot.recentLogs;
        nextLogsRev[sessionId] = snapshot.revision;
    }
    cacheByMachine = {
        ...cacheByMachine,
        [key]: {
            snapshot: nextSnapshot,
            configRevision: nextConfigRev,
            fullSnapshotRevision: nextFullRev,
            incrementalMemoriesById: survivingIncremental,
            sessionMutedById: nextMuted,
            sessionAutoAdvanceById: nextAutoAdvance,
            sessionLogsById: nextSessionLogs,
            sessionMuteRevisionById: nextMuteRev,
            sessionLogsRevisionById: nextLogsRev,
            hasSnapshot: machineApplied ? true : (prev?.hasSnapshot ?? false),
            updatedAt: Date.now(),
        },
    };
    emit();
    return { machineApplied, sessionApplied, needsRefresh, needsSessionRefresh };
}

export function applyStewardRecordUpdate(
    machineId: string,
    record: StewardJudgmentRecord,
    stats?: StewardUsageStats,
    memory?: StewardMemoryRule,
    revision?: number,
): boolean {
    const key = cacheKey(machineId);
    const prev = cacheByMachine[key];
    // Reject stale incremental updates ONLY when superseded by a newer/equal FULL snapshot
    // (e.g. r7 revoke/feedback) OR a newer/equal update for THIS SAME session.
    // Unrelated session B's r7 incremental log MUST NOT drop session A's r6 recommendation/log (R6 P2-6).
    if (prev && typeof revision === 'number') {
        const sameSessionRev = prev.sessionLogsRevisionById[record.sessionId] ?? 0;
        if (prev.fullSnapshotRevision >= revision || sameSessionRev >= revision) {
            return false;
        }
    }
    const baseSnapshot = prev?.snapshot ?? createDefaultStewardSnapshot();
    const isNewerThanMachine = !prev || typeof revision !== 'number' || revision > prev.snapshot.revision;
    const upsertLog = (list: StewardJudgmentRecord[]) => {
        const idx = list.findIndex(item => item.id === record.id);
        if (idx >= 0) {
            const copy = [...list];
            copy[idx] = record;
            return copy;
        }
        return [record, ...list].slice(0, 30);
    };
    const nextIncrementalMemories = { ...(prev?.incrementalMemoriesById ?? {}) };
    let nextMemories = baseSnapshot.memories;
    if (memory) {
        const existingInc = nextIncrementalMemories[memory.id];
        const memoryIsFresh = typeof revision !== 'number' || !existingInc || revision > existingInc.revision;
        if (memoryIsFresh) {
            nextMemories = [memory, ...baseSnapshot.memories.filter(item => item.id !== memory.id)];
            if (typeof revision === 'number') {
                nextIncrementalMemories[memory.id] = { revision, memory };
            }
        }
    }
    // Advance cached revision so an older in-flight get_state snapshot cannot clobber live updates (P2-4).
    const nextRevision = typeof revision === 'number'
        ? Math.max(baseSnapshot.revision, revision)
        : baseSnapshot.revision;
    const nextSnapshot: StewardStateSnapshot = {
        ...baseSnapshot,
        revision: nextRevision,
        recentLogs: upsertLog(baseSnapshot.recentLogs),
        memories: nextMemories,
        ...(stats && isNewerThanMachine ? { stats } : {}),
    };
    const prevSessionLogs = prev?.sessionLogsById[record.sessionId] ?? [];
    const nextLogsRev = { ...(prev?.sessionLogsRevisionById ?? {}) };
    if (typeof revision === 'number') {
        nextLogsRev[record.sessionId] = Math.max(nextLogsRev[record.sessionId] ?? 0, revision);
    }
    cacheByMachine = {
        ...cacheByMachine,
        [key]: {
            snapshot: nextSnapshot,
            // Incremental log updates do NOT carry full config/memories snapshots; keep full-snapshot revisions untouched (R5 P2-3).
            configRevision: prev?.configRevision ?? 0,
            fullSnapshotRevision: prev?.fullSnapshotRevision ?? 0,
            incrementalMemoriesById: nextIncrementalMemories,
            sessionMutedById: { ...(prev?.sessionMutedById ?? {}) },
            sessionAutoAdvanceById: { ...(prev?.sessionAutoAdvanceById ?? {}) },
            sessionLogsById: {
                ...(prev?.sessionLogsById ?? {}),
                [record.sessionId]: upsertLog(prevSessionLogs),
            },
            sessionMuteRevisionById: { ...(prev?.sessionMuteRevisionById ?? {}) },
            sessionLogsRevisionById: nextLogsRev,
            hasSnapshot: prev?.hasSnapshot ?? false,
            updatedAt: Date.now(),
        },
    };
    emit();
    return true;
}

export function resetStewardStore(): void {
    cacheByMachine = {};
    emit();
}

export function useStewardMachineCache(machineId?: string | null): StewardMachineCache | null {
    return React.useSyncExternalStore(
        subscribeStewardStore,
        () => getStewardMachineCache(machineId),
        () => null,
    );
}
