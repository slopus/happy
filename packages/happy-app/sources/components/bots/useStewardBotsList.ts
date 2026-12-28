import * as React from 'react';
import { AppState, Platform } from 'react-native';
import type { StewardBotSummary } from '@slopus/happy-wire';
import { machineListStewardBots } from '@/sync/ops';
import { storage } from '@/sync/storage';
import { getCurrentLanguage } from '@/text';
import { subscribeStewardBotsChanged } from './stewardBotUtils';
import {
    EMPTY_STEWARD_BOTS_SNAPSHOT,
    clearEntryRetryTimer,
    clearStewardBotsListCache,
    getOrCreateStewardBotsEntry,
    getStewardBotsEntry,
    getStewardBotsStoreGeneration,
    invalidateEntryInFlightAndRetry,
    listActiveStewardBotsEntries,
    removeStewardBotFromCache,
    resetStewardBotsListCacheForTest,
    subscribeStewardBotsCacheReset,
    updateEntrySnapshot,
    type StewardBotsListSnapshot,
    type StewardBotsMachineEntry,
} from './stewardBotsListStore';

const RETRY_DELAYS_MS = [1_500, 3_000, 6_000] as const;
const FOCUS_REFRESH_COOLDOWN_MS = 3_000;

export { clearStewardBotsListCache, resetStewardBotsListCacheForTest };

interface FetchEntryOptions {
    isRetry?: boolean;
    silent?: boolean;
    force?: boolean;
}

function fetchEntryBots(entry: StewardBotsMachineEntry, options: FetchEntryOptions = {}): Promise<void> {
    if (!entry.socketReady || entry.subscribers.size === 0) {
        return Promise.resolve();
    }

    // Coalesce concurrent non-forced fetches (e.g., Sidebar + Hub mounted together or overlapping focus events).
    if (entry.inFlightPromise && !options.force) {
        return entry.inFlightPromise;
    }

    clearEntryRetryTimer(entry);
    if (!options.isRetry) {
        entry.retryAttempt = 0;
    }
    if (options.force) {
        // Reject any older pre-mutation in-flight response that resolves after this forced refresh begins.
        entry.latestCommittedSeq = Math.max(entry.latestCommittedSeq, entry.nextSeq);
    }

    const generation = getStewardBotsStoreGeneration();
    const seq = ++entry.nextSeq;
    entry.lastFetchStartedAt = Date.now();

    if (!options.silent) {
        updateEntrySnapshot(entry, { loading: true, error: null });
    }

    const isStillCurrent = (): boolean => (
        generation === getStewardBotsStoreGeneration()
        && getStewardBotsEntry(entry.accountScope, entry.machineId) === entry
        && seq > entry.latestCommittedSeq
        && entry.subscribers.size > 0
        && entry.socketReady
    );

    const scheduleRetryIfAllowed = (): void => {
        if (!isStillCurrent()) return;
        const attempt = entry.retryAttempt;
        if (attempt >= RETRY_DELAYS_MS.length) return;
        const delay = RETRY_DELAYS_MS[attempt];
        entry.retryAttempt = attempt + 1;
        clearEntryRetryTimer(entry);
        entry.retryTimer = setTimeout(() => {
            entry.retryTimer = null;
            if (!isStillCurrent()) return;
            void fetchEntryBots(entry, { isRetry: true, silent: true, force: true });
        }, delay);
    };

    let settled = false;
    let runPromise: Promise<void> | null = null;
    runPromise = (async () => {
        try {
            const res = await machineListStewardBots(entry.machineId, { language: getCurrentLanguage() });
            if (!isStillCurrent()) return;

            if (res.success) {
                entry.latestCommittedSeq = seq;
                entry.retryAttempt = 0;
                clearEntryRetryTimer(entry);
                updateEntrySnapshot(entry, {
                    bots: res.bots,
                    loading: false,
                    error: null,
                });
                return;
            }

            const shouldSurfaceError = !options.silent || entry.snapshot.bots.length === 0;
            updateEntrySnapshot(entry, {
                loading: false,
                ...(shouldSurfaceError ? { error: res.error } : {}),
            });
            scheduleRetryIfAllowed();
        } catch (err) {
            if (!isStillCurrent()) return;
            const errMsg = err instanceof Error ? err.message : 'Failed to load Steward Bots';
            const shouldSurfaceError = !options.silent || entry.snapshot.bots.length === 0;
            updateEntrySnapshot(entry, {
                loading: false,
                ...(shouldSurfaceError ? { error: errMsg } : {}),
            });
            scheduleRetryIfAllowed();
        } finally {
            settled = true;
            if (entry.inFlightPromise === runPromise) {
                entry.inFlightPromise = null;
            }
            if (
                generation === getStewardBotsStoreGeneration()
                && getStewardBotsEntry(entry.accountScope, entry.machineId) === entry
                && entry.inFlightPromise === null
                && entry.snapshot.loading
            ) {
                updateEntrySnapshot(entry, { loading: false });
            }
        }
    })();

    if (!settled) {
        entry.inFlightPromise = runPromise;
    }
    return runPromise;
}

// Single coordinator-level mutation listener so notifyStewardBotsChanged() coalesces into 1 forced RPC per active machine.
let mutationSubscriptionReady = false;
function ensureCoordinatorMutationSubscription(): void {
    if (mutationSubscriptionReady) return;
    mutationSubscriptionReady = true;
    subscribeStewardBotsChanged(() => {
        for (const entry of listActiveStewardBotsEntries()) {
            if (!entry.socketReady) continue;
            void fetchEntryBots(entry, { isRetry: false, silent: false, force: true });
        }
    });
}

export interface UseStewardBotsListOptions {
    machineId: string | null;
    supportsStewardBots: boolean;
}

export interface UseStewardBotsListResult {
    bots: StewardBotSummary[];
    loading: boolean;
    error: string | null;
    refresh: () => Promise<void>;
    setBots: (updater: StewardBotSummary[] | ((prev: StewardBotSummary[]) => StewardBotSummary[])) => void;
    removeBot: (targetMachineId: string, botId: string) => void;
}

/**
 * Shared resilient Steward Bots list loader for both SidebarBotsSection and StewardBotsHubScreen:
 * - Scopes in-memory cache by account + machineId and resets cleanly via AuthContext.freeze()/logout().
 * - Waits for WebSocket `connected`, invalidates abandoned pre-disconnect RPCs, and coalesces concurrent Sidebar+Hub fetches.
 * - Synchronizes state via useSyncExternalStore (0-frame stale render on machineId switch / route remount).
 * - Retries transient failures with bounded backoff and refreshes silently on reconnect or foreground/window focus.
 */
export function useStewardBotsList({
    machineId,
    supportsStewardBots,
}: UseStewardBotsListOptions): UseStewardBotsListResult {
    ensureCoordinatorMutationSubscription();

    const socketStatus = storage(state => state.socketStatus);
    const socketLastConnectedAt = storage(state => state.socketLastConnectedAt);
    const accountScope = storage(state => state.profile?.id ?? '');
    // Real runtime initializes socketStatus='disconnected'; treat undefined as ready for lightweight test harnesses.
    const isSocketReady = socketStatus === undefined || socketStatus === 'connected';
    const activeMachineId = machineId && supportsStewardBots ? machineId : null;

    const accountScopeRef = React.useRef(accountScope);
    const activeMachineIdRef = React.useRef(activeMachineId);
    const isSocketReadyRef = React.useRef(isSocketReady);
    accountScopeRef.current = accountScope;
    activeMachineIdRef.current = activeMachineId;
    isSocketReadyRef.current = isSocketReady;

    const subscribe = React.useCallback((onStoreChange: () => void) => {
        const unsubReset = subscribeStewardBotsCacheReset(onStoreChange);
        if (!activeMachineId) {
            return unsubReset;
        }
        const entry = getOrCreateStewardBotsEntry(accountScope, activeMachineId);
        entry.socketReady = isSocketReadyRef.current;
        entry.subscribers.add(onStoreChange);
        return () => {
            unsubReset();
            entry.subscribers.delete(onStoreChange);
            if (entry.subscribers.size === 0) {
                clearEntryRetryTimer(entry);
            }
        };
    }, [accountScope, activeMachineId]);

    const getSnapshot = React.useCallback((): StewardBotsListSnapshot => {
        if (!activeMachineId) return EMPTY_STEWARD_BOTS_SNAPSHOT;
        return getStewardBotsEntry(accountScope, activeMachineId)?.snapshot ?? EMPTY_STEWARD_BOTS_SNAPSHOT;
    }, [accountScope, activeMachineId]);

    const snapshot = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    // Coordinate fetch on mount, machine/account change, socket ready, or reconnect.
    React.useEffect(() => {
        if (!activeMachineId) return;
        const entry = getOrCreateStewardBotsEntry(accountScope, activeMachineId);
        entry.socketReady = isSocketReady;
        if (!isSocketReady) {
            invalidateEntryInFlightAndRetry(entry);
            return;
        }
        const hasCachedBots = entry.snapshot.bots.length > 0;
        void fetchEntryBots(entry, { isRetry: false, silent: hasCachedBots, force: false });
    }, [accountScope, activeMachineId, isSocketReady, socketLastConnectedAt]);

    // Throttled silent refresh on window focus / visibility change (Web) or AppState active (Native).
    React.useEffect(() => {
        if (!activeMachineId) return;

        const triggerForegroundRefresh = () => {
            const curMachineId = activeMachineIdRef.current;
            if (!curMachineId || !isSocketReadyRef.current) return;
            const entry = getOrCreateStewardBotsEntry(accountScopeRef.current, curMachineId);
            if (entry.subscribers.size === 0 || entry.inFlightPromise) return;
            const elapsed = Date.now() - entry.lastFetchStartedAt;
            if (elapsed >= 0 && elapsed < FOCUS_REFRESH_COOLDOWN_MS) return;
            void fetchEntryBots(entry, { isRetry: false, silent: true, force: false });
        };

        if (Platform.OS === 'web') {
            if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
            const win = window;
            const doc = typeof document !== 'undefined' ? document : null;
            const handleFocus = () => triggerForegroundRefresh();
            const handleVisibility = () => {
                if (doc && doc.visibilityState === 'visible') {
                    triggerForegroundRefresh();
                }
            };
            win.addEventListener('focus', handleFocus);
            if (doc && typeof doc.addEventListener === 'function') {
                doc.addEventListener('visibilitychange', handleVisibility);
            }
            return () => {
                if (typeof win.removeEventListener === 'function') {
                    win.removeEventListener('focus', handleFocus);
                }
                if (doc && typeof doc.removeEventListener === 'function') {
                    doc.removeEventListener('visibilitychange', handleVisibility);
                }
            };
        }

        if (typeof AppState?.addEventListener !== 'function') return;
        const sub = AppState.addEventListener('change', nextState => {
            if (nextState === 'active') {
                triggerForegroundRefresh();
            }
        });
        return () => {
            sub?.remove?.();
        };
    }, [activeMachineId]);

    const refresh = React.useCallback(async () => {
        const curMachineId = activeMachineIdRef.current;
        if (!curMachineId || !isSocketReadyRef.current) return;
        const entry = getOrCreateStewardBotsEntry(accountScopeRef.current, curMachineId);
        entry.socketReady = true;
        await fetchEntryBots(entry, { isRetry: false, silent: false, force: true });
    }, []);

    const setBots = React.useCallback(
        (updater: StewardBotSummary[] | ((prev: StewardBotSummary[]) => StewardBotSummary[])) => {
            const curMachineId = activeMachineIdRef.current;
            if (!curMachineId) return;
            const entry = getOrCreateStewardBotsEntry(accountScopeRef.current, curMachineId);
            const next = typeof updater === 'function' ? updater(entry.snapshot.bots) : updater;
            updateEntrySnapshot(entry, { bots: next });
        },
        [],
    );

    const removeBot = React.useCallback((targetMachineId: string, botId: string) => {
        removeStewardBotFromCache(accountScope, targetMachineId, botId);
    }, [accountScope]);

    return {
        bots: snapshot.bots,
        loading: snapshot.loading,
        error: snapshot.error,
        refresh,
        setBots,
        removeBot,
    };
}
