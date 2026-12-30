import * as React from 'react';
import type { StewardBotSummary } from '@slopus/happy-wire';

export interface StewardBotsListSnapshot {
    readonly bots: StewardBotSummary[];
    readonly loading: boolean;
    readonly error: string | null;
}

export const EMPTY_STEWARD_BOTS_SNAPSHOT: StewardBotsListSnapshot = Object.freeze({
    bots: [],
    loading: false,
    error: null,
});

export interface StewardBotsMachineEntry {
    readonly key: string;
    readonly accountScope: string;
    readonly machineId: string;
    snapshot: StewardBotsListSnapshot;
    inFlightPromise: Promise<void> | null;
    nextSeq: number;
    latestCommittedSeq: number;
    lastFetchStartedAt: number;
    retryAttempt: number;
    retryTimer: ReturnType<typeof setTimeout> | null;
    socketReady: boolean;
    readonly subscribers: Set<() => void>;
}

let storeGeneration = 0;
const entriesByKey = new Map<string, StewardBotsMachineEntry>();
const globalSubscribers = new Set<() => void>();

export function makeStewardBotsCacheKey(accountScope: string, machineId: string): string {
    return `${accountScope}::${machineId}`;
}

export function getStewardBotsStoreGeneration(): number {
    return storeGeneration;
}

export function clearEntryRetryTimer(entry: StewardBotsMachineEntry): void {
    if (entry.retryTimer !== null) {
        clearTimeout(entry.retryTimer);
        entry.retryTimer = null;
    }
}

export function notifyEntrySubscribers(entry: StewardBotsMachineEntry): void {
    for (const listener of entry.subscribers) {
        try {
            listener();
        } catch {
            // Isolate listener errors.
        }
    }
}

export function updateEntrySnapshot(
    entry: StewardBotsMachineEntry,
    patch: Partial<StewardBotsListSnapshot>,
): void {
    const nextBots = patch.bots !== undefined ? patch.bots : entry.snapshot.bots;
    const nextLoading = patch.loading !== undefined ? patch.loading : entry.snapshot.loading;
    const nextError = patch.error !== undefined ? patch.error : entry.snapshot.error;
    if (
        nextBots === entry.snapshot.bots
        && nextLoading === entry.snapshot.loading
        && nextError === entry.snapshot.error
    ) {
        return;
    }
    entry.snapshot = {
        bots: nextBots,
        loading: nextLoading,
        error: nextError,
    };
    notifyEntrySubscribers(entry);
}

export function getStewardBotsEntry(accountScope: string, machineId: string): StewardBotsMachineEntry | undefined {
    return entriesByKey.get(makeStewardBotsCacheKey(accountScope, machineId));
}

export function getOrCreateStewardBotsEntry(accountScope: string, machineId: string): StewardBotsMachineEntry {
    const key = makeStewardBotsCacheKey(accountScope, machineId);
    const existing = entriesByKey.get(key);
    if (existing) return existing;
    const created: StewardBotsMachineEntry = {
        key,
        accountScope,
        machineId,
        snapshot: EMPTY_STEWARD_BOTS_SNAPSHOT,
        inFlightPromise: null,
        nextSeq: 0,
        latestCommittedSeq: 0,
        lastFetchStartedAt: 0,
        retryAttempt: 0,
        retryTimer: null,
        socketReady: true,
        subscribers: new Set(),
    };
    entriesByKey.set(key, created);
    return created;
}

export function listActiveStewardBotsEntries(): StewardBotsMachineEntry[] {
    const out: StewardBotsMachineEntry[] = [];
    for (const entry of entriesByKey.values()) {
        if (entry.subscribers.size > 0) {
            out.push(entry);
        }
    }
    return out;
}

export function invalidateEntryInFlightAndRetry(entry: StewardBotsMachineEntry): void {
    clearEntryRetryTimer(entry);
    entry.retryAttempt = 0;
    entry.latestCommittedSeq = Math.max(entry.latestCommittedSeq, entry.nextSeq);
    entry.inFlightPromise = null;
    updateEntrySnapshot(entry, { loading: false });
}

export function removeStewardBotFromCache(accountScope: string, machineId: string, botId: string): void {
    const entry = getStewardBotsEntry(accountScope, machineId);
    if (!entry) return;
    const next = entry.snapshot.bots.filter(item => item.botId !== botId);
    if (next.length === entry.snapshot.bots.length) return;
    updateEntrySnapshot(entry, { bots: next });
}

export function subscribeStewardBotsCacheReset(listener: () => void): () => void {
    globalSubscribers.add(listener);
    return () => {
        globalSubscribers.delete(listener);
    };
}

/**
 * Production-safe cache reset for AuthContext.freeze() and logout():
 * cancels all retry timers, invalidates all in-flight fetches, clears cached entries
 * across accounts without detaching mounted component listeners, and notifies mounted hooks to re-read empty state.
 */
export function clearStewardBotsListCache(): void {
    storeGeneration += 1;
    const listenersToNotify = new Set<() => void>(globalSubscribers);
    for (const [key, entry] of entriesByKey.entries()) {
        clearEntryRetryTimer(entry);
        entry.retryAttempt = 0;
        entry.lastFetchStartedAt = 0;
        entry.latestCommittedSeq = Math.max(entry.latestCommittedSeq, entry.nextSeq);
        entry.inFlightPromise = null;
        entry.snapshot = EMPTY_STEWARD_BOTS_SNAPSHOT;
        if (entry.subscribers.size === 0) {
            entriesByKey.delete(key);
        } else {
            for (const listener of entry.subscribers) {
                listenersToNotify.add(listener);
            }
        }
    }
    for (const listener of listenersToNotify) {
        try {
            listener();
        } catch {
            // Isolate listener errors.
        }
    }
}

export function resetStewardBotsListCacheForTest(): void {
    clearStewardBotsListCache();
    entriesByKey.clear();
    globalSubscribers.clear();
}

/**
 * Read-only reactive subscription to the cached Steward Bots list for a machine.
 * Never triggers network RPCs and keeps zero RN/Expo module dependencies.
 */
export function useCachedStewardBots(
    accountScope: string,
    machineId: string | null | undefined,
    enabled = true,
): readonly StewardBotSummary[] {
    const activeMachineId = enabled && machineId ? machineId : null;

    const subscribe = React.useCallback((listener: () => void) => {
        if (!activeMachineId) return () => {};
        const entry = getOrCreateStewardBotsEntry(accountScope, activeMachineId);
        entry.subscribers.add(listener);
        const unsubscribeReset = subscribeStewardBotsCacheReset(listener);
        return () => {
            entry.subscribers.delete(listener);
            unsubscribeReset();
        };
    }, [accountScope, activeMachineId]);

    const getSnapshot = React.useCallback(() => {
        if (!activeMachineId) return EMPTY_STEWARD_BOTS_SNAPSHOT.bots;
        return getStewardBotsEntry(accountScope, activeMachineId)?.snapshot.bots ?? EMPTY_STEWARD_BOTS_SNAPSHOT.bots;
    }, [accountScope, activeMachineId]);

    return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
