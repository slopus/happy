import * as React from 'react';
import { apiSocket } from '@/sync/apiSocket';
import { storage, useAllMachines, useLocalSettingMutable } from '@/sync/storage';
import { useCodexAccounts } from '@/hooks/useCodexAccounts';
import {
    buildUnifiedProviders,
    collectAllCodexAccountWindows,
    LOCAL_CODEX_PROFILE_ID,
    mergeAgentUsageSnapshots,
    parseAgentUsageSnapshot,
    type AgentUsageProviderId,
    type AgentUsageSnapshot,
    type CodexAccountWindowSnapshot,
    type UnifiedProviderUsage,
    type UsagePercentageDisplay,
    type UsageRefreshErrorKind,
    type UsageRosterMode,
} from '@/components/usage/agentUsageModel';

const AGENT_USAGE_REFRESH_RPC_TIMEOUT_MS = 40_000;
const REFRESH_FAILURE_ERROR_CODES = new Set([
    'probe-failed',
    'rate-limited',
    'timeout',
    'network',
    'forbidden',
    'unsafe-turn',
]);

export function classifyRpcFailure(error: unknown): UsageRefreshErrorKind {
    const message = error instanceof Error ? error.message.toLowerCase() : String(error ?? '').toLowerCase();
    if (
        message.includes('rpc method not available')
        || message.includes('method not available')
        || message.includes('not found')
        || message.includes('unknown method')
        || message.includes('not registered')
        || message.includes('unsupported')
        || message.includes('no handler')
    ) {
        return 'unsupported-daemon';
    }
    if (message.includes('offline') || message.includes('disconnected')) {
        return 'offline';
    }
    return 'failed';
}

export interface AgentUsageController {
    machines: ReturnType<typeof useAllMachines>;
    selectedMachine: ReturnType<typeof useAllMachines>[number] | undefined;
    selectedMachineId: string | null;
    setSelectedMachineId: (machineId: string) => void;
    providers: UnifiedProviderUsage[];
    codexAccounts: ReturnType<typeof useCodexAccounts>;
    activeCodexProfileId: string | null;
    setSelectedCodexProfileId: (profileId: string | null) => void;
    percentageDisplay: UsagePercentageDisplay;
    togglePercentageDisplay: () => void;
    rosterMode: UsageRosterMode;
    setRosterMode: (mode: UsageRosterMode) => void;
    isRefreshingAll: boolean;
    isProviderRefreshing: (provider: AgentUsageProviderId) => boolean;
    isCodexProfileRefreshing: (profileId: string) => boolean;
    canRefreshProvider: (provider: AgentUsageProviderId) => boolean;
    getProviderRefreshError: (provider: AgentUsageProviderId) => UsageRefreshErrorKind | null;
    lastRefreshAllError: UsageRefreshErrorKind | null;
    refreshErrorNonce: number;
    refreshAll: () => Promise<void>;
    refreshProvider: (provider: AgentUsageProviderId) => Promise<void>;
    refreshCodexProfile: (profileId: string, preferredMachineId?: string | null) => Promise<void>;
    now: number;
}

function readDaemonSessionObservedAt(entry?: CodexAccountWindowSnapshot): number {
    if (!entry) return 0;
    if (typeof entry.sessionObservedAt === 'number' && Number.isFinite(entry.sessionObservedAt)) {
        return entry.sessionObservedAt;
    }
    const fiveHourWin = entry.windows.find((w) => w.id === '5h' || w.windowMinutes === 300);
    if (typeof fiveHourWin?.observedAt === 'number' && Number.isFinite(fiveHourWin.observedAt)) {
        return fiveHourWin.observedAt;
    }
    return fiveHourWin ? entry.updatedAt : 0;
}

function readDaemonWeeklyObservedAt(entry?: CodexAccountWindowSnapshot): number {
    if (!entry) return 0;
    if (typeof entry.weeklyObservedAt === 'number' && Number.isFinite(entry.weeklyObservedAt)) {
        return entry.weeklyObservedAt;
    }
    const weeklyWin = entry.windows.find((w) => w.id === 'weekly' || w.windowMinutes === 10080);
    if (typeof weeklyWin?.observedAt === 'number' && Number.isFinite(weeklyWin.observedAt)) {
        return weeklyWin.observedAt;
    }
    return weeklyWin ? entry.updatedAt : 0;
}

export function useAgentUsage(options?: { sessionId?: string }): AgentUsageController {
    const machines = useAllMachines({ includeOffline: true });
    const codexAccounts = useCodexAccounts();
    const [percentageDisplay, setPercentageDisplay] = useLocalSettingMutable('usagePercentageDisplay');
    const [rosterMode, setRosterMode] = useLocalSettingMutable('usageRosterMode');
    const [manualMachineId, setManualMachineId] = React.useState<string | null>(null);
    // Scope any manual Codex account pin (including LOCAL_CODEX_PROFILE_ID) strictly to the
    // machine it was picked on so switching sessions across machines NEVER leaks `__local__`
    // onto a bound machine for even a single render.
    const [selectedCodexPin, setSelectedCodexPin] = React.useState<{ machineId: string | null; profileId: string } | null>(null);
    const [liveSnapshotsByMachine, setLiveSnapshotsByMachine] = React.useState<Record<string, AgentUsageSnapshot>>({});
    const [refreshingKeys, setRefreshingKeys] = React.useState<Record<string, boolean>>({});
    const [refreshErrors, setRefreshErrors] = React.useState<Record<string, UsageRefreshErrorKind | null>>({});
    // Track per-source observation baselines separately (server weekly, daemon 5h session, daemon weekly)
    // so a newer weekly timestamp on either side can never mask a fresh daemon 5h push.
    const [refreshErrorUpdatedAt, setRefreshErrorUpdatedAt] = React.useState<Record<string, { primary: number; secondary?: number; tertiary?: number }>>({});
    const [refreshErrorNoncesByMachine, setRefreshErrorNoncesByMachine] = React.useState<Record<string, number>>({});
    // Record the exact provider subset included in each machine's in-flight Refresh All batch so
    // providers skipped (e.g. Codex while bindings were loading) never spin if bindings arrive mid-batch.
    const [refreshingAllProvidersByMachine, setRefreshingAllProvidersByMachine] = React.useState<Record<string, readonly AgentUsageProviderId[]>>({});
    const inFlightRef = React.useRef<Map<string, Promise<unknown>>>(new Map());
    const [now, setNow] = React.useState(() => Date.now());

    // Keep relative countdowns & "Updated Xm ago" captions fresh every 60s.
    React.useEffect(() => {
        const interval = setInterval(() => setNow(Date.now()), 60_000);
        return () => clearInterval(interval);
    }, []);

    const currentSessionMachineId = storage((state) => {
        const currentSessionId = options?.sessionId || state.currentViewingSessionId;
        return currentSessionId ? state.sessions[currentSessionId]?.metadata?.machineId || null : null;
    });
    const currentSessionCodexProfileId = storage((state) => {
        const currentSessionId = options?.sessionId || state.currentViewingSessionId;
        return currentSessionId ? state.sessions[currentSessionId]?.metadata?.codexAccountProfileId || null : null;
    });

    const selectedMachine = React.useMemo(() => {
        if (manualMachineId) {
            const manual = machines.find((machine) => machine.id === manualMachineId);
            if (manual) return manual;
        }
        if (currentSessionMachineId) {
            const fromSession = machines.find((machine) => machine.id === currentSessionMachineId);
            if (fromSession) return fromSession;
        }
        const online = machines.filter((machine) => machine.active);
        if (online.length > 0) return online[0];
        return machines[0];
    }, [manualMachineId, currentSessionMachineId, machines]);

    const selectedMachineId = selectedMachine?.id ?? null;

    const boundProfileOnSelectedMachine = codexAccounts.bindings.find(
        (binding) => binding.machineId === selectedMachineId,
    )?.profileId ?? null;
    const codexBindingsUnknown = codexAccounts.loading
        || (Boolean(codexAccounts.error) && codexAccounts.bindings.length === 0);

    // Ignore any pinned LOCAL_CODEX_PROFILE_ID synchronously once the same machine becomes bound
    // (or bindings become unknown) so detail cards & refresh targets immediately follow the binding.
    const selectedCodexProfileId = selectedCodexPin
        && selectedCodexPin.machineId === selectedMachineId
        && !(selectedCodexPin.profileId === LOCAL_CODEX_PROFILE_ID && (boundProfileOnSelectedMachine || codexBindingsUnknown))
        ? selectedCodexPin.profileId
        : null;
    const setSelectedCodexProfileId = React.useCallback((profileId: string | null) => {
        setSelectedCodexPin(profileId ? { machineId: selectedMachineId, profileId } : null);
    }, [selectedMachineId]);

    // Switching machines clears any manually pinned Codex account so the new machine's binding leads.
    const handleSelectMachine = React.useCallback((machineId: string) => {
        setManualMachineId(machineId);
        setSelectedCodexPin(null);
    }, []);

    // Validate selected Codex profile still exists and clear stale local pin after same-machine rebind.
    React.useEffect(() => {
        if (!selectedCodexPin || selectedCodexPin.machineId !== selectedMachineId) return;
        if (selectedCodexPin.profileId === LOCAL_CODEX_PROFILE_ID) {
            if (boundProfileOnSelectedMachine) {
                setSelectedCodexPin(null);
            }
            return;
        }
        if (!codexAccounts.profiles.some((profile) => profile.id === selectedCodexPin.profileId)) {
            setSelectedCodexPin(null);
        }
    }, [boundProfileOnSelectedMachine, codexAccounts.profiles, selectedCodexPin, selectedMachineId]);

    const effectiveSnapshot = React.useMemo(() => mergeAgentUsageSnapshots(
        parseAgentUsageSnapshot(selectedMachine?.daemonState),
        selectedMachineId ? liveSnapshotsByMachine[selectedMachineId] : null,
    ), [selectedMachine?.daemonState, selectedMachineId, liveSnapshotsByMachine]);

    // P0 #1: Only inherit the current session's Codex profile when viewing that session's machine.
    // On an unbound machine with verified local Codex login, default to local instead of another device's profile.
    const sessionMatchesSelectedMachine = selectedMachineId !== null && selectedMachineId === currentSessionMachineId;
    const localCodexSnap = effectiveSnapshot?.providers.codex;
    // Only consider local Codex as default after managed bindings are known so Refresh All /
    // single refresh never fire a speculative local Codex probe while bindings are loading or errored.
    const hasActiveLocalCodex = !codexBindingsUnknown
        && localCodexSnap?.source === 'local'
        && localCodexSnap.status !== 'unauthenticated'
        && localCodexSnap.errorCode !== 'not-installed'
        && localCodexSnap.errorCode !== 'not-signed-in';
    const preferredCodexProfileId = sessionMatchesSelectedMachine
        ? (currentSessionCodexProfileId || boundProfileOnSelectedMachine || (hasActiveLocalCodex ? LOCAL_CODEX_PROFILE_ID : null))
        : (boundProfileOnSelectedMachine || (hasActiveLocalCodex ? LOCAL_CODEX_PROFILE_ID : codexAccounts.profiles[0]?.id || null));
    const suggestedCodexProfileId = preferredCodexProfileId === LOCAL_CODEX_PROFILE_ID
        ? LOCAL_CODEX_PROFILE_ID
        : (codexAccounts.profiles.some((profile) => profile.id === preferredCodexProfileId)
            ? preferredCodexProfileId
            : codexAccounts.profiles[0]?.id ?? null);
    const activeCodexProfileId = selectedCodexProfileId || suggestedCodexProfileId;

    // Aggregate managed Codex 5h/weekly observations across all machines.
    const allCodexAccountWindows = React.useMemo(
        () => collectAllCodexAccountWindows(machines, liveSnapshotsByMachine),
        [machines, liveSnapshotsByMachine],
    );

    const providers = React.useMemo(
        () => buildUnifiedProviders({
            machine: selectedMachine,
            machines,
            snapshot: effectiveSnapshot,
            allCodexAccountWindows,
            codexProfiles: codexAccounts.profiles,
            codexBindings: codexAccounts.bindings,
            codexAccountsLoading: codexAccounts.loading,
            codexAccountsError: Boolean(codexAccounts.error),
            activeCodexProfileId,
            now,
        }),
        [
            selectedMachine,
            machines,
            effectiveSnapshot,
            allCodexAccountWindows,
            codexAccounts.profiles,
            codexAccounts.bindings,
            codexAccounts.loading,
            codexAccounts.error,
            activeCodexProfileId,
            now,
        ],
    );

    const togglePercentageDisplay = React.useCallback(() => {
        setPercentageDisplay(percentageDisplay === 'used' ? 'remaining' : 'used');
    }, [percentageDisplay, setPercentageDisplay]);

    const applyRpcSnapshot = React.useCallback((machineId: string, raw: unknown): boolean => {
        if (!raw || typeof raw !== 'object') return false;
        const parsed = parseAgentUsageSnapshot({ agentUsage: (raw as { agentUsage?: unknown }).agentUsage });
        if (!parsed) return false;
        setLiveSnapshotsByMachine((previous) => {
            const merged = mergeAgentUsageSnapshots(previous[machineId], parsed);
            return merged ? { ...previous, [machineId]: merged } : previous;
        });
        setNow(Date.now());
        return true;
    }, []);

    const runDeduplicated = React.useCallback(<T,>(key: string, fn: () => Promise<T>): Promise<T> => {
        const existing = inFlightRef.current.get(key) as Promise<T> | undefined;
        if (existing) return existing;
        setRefreshingKeys((prev) => ({ ...prev, [key]: true }));
        setRefreshErrors((prev) => ({ ...prev, [key]: null }));
        const promise = fn().finally(() => {
            inFlightRef.current.delete(key);
            setRefreshingKeys((prev) => ({ ...prev, [key]: false }));
        });
        inFlightRef.current.set(key, promise);
        return promise;
    }, []);

    const getProviderKey = React.useCallback((provider: AgentUsageProviderId): string => {
        const row = providers.find((item) => item.provider === provider);
        if (row?.refreshTarget.kind === 'managed-codex') {
            return `profile:${row.refreshTarget.profileId}:${row.refreshTarget.machineId ?? 'unbound'}`;
        }
        return `${row?.refreshTarget.machineId ?? selectedMachineId ?? 'none'}:${provider}`;
    }, [providers, selectedMachineId]);

    const getProviderErrorKey = React.useCallback((provider: AgentUsageProviderId): string => {
        const originMachineKey = selectedMachineId ?? '__none__';
        const row = providers.find((item) => item.provider === provider);
        if (row?.refreshTarget.kind === 'managed-codex') {
            // Omit transient target machine ID so a bound device going offline mid-refresh
            // does not hide the failure banner on the selected machine view.
            return `${originMachineKey}:profile:${row.refreshTarget.profileId}`;
        }
        return `${row?.refreshTarget.machineId ?? originMachineKey}:${provider}`;
    }, [providers, selectedMachineId]);

    const refreshCodexProfile = React.useCallback(async (profileId: string, preferredMachineId?: string | null) => {
        const originMachineKey = selectedMachineId ?? '__none__';
        // When an explicit machine target is supplied by the model (`refreshTarget.machineId`),
        // use that exact machine without falling back to a different device.
        const targetMachine = preferredMachineId !== undefined
            ? (preferredMachineId
                ? machines.find((machine) => machine.id === preferredMachineId && machine.active !== false)
                : undefined)
            : (machines.find((machine) => (
                machine.id === selectedMachineId
                && machine.active !== false
                && codexAccounts.bindings.some((binding) => binding.machineId === machine.id && binding.profileId === profileId)
            )) ?? machines.find((machine) => (
                machine.active !== false
                && codexAccounts.bindings.some((binding) => binding.machineId === machine.id && binding.profileId === profileId)
            )));
        const dedupKey = `profile:${profileId}:${targetMachine?.id ?? (preferredMachineId ?? 'unbound')}`;
        const errorKey = `${originMachineKey}:profile:${profileId}`;
        const stampProfileErrorBaseline = () => {
            const profile = codexAccounts.profiles.find((p) => p.id === profileId);
            const rawServerObsMs = profile?.quota.observedAt ? Date.parse(profile.quota.observedAt) : 0;
            const serverObsMs = Number.isFinite(rawServerObsMs) ? rawServerObsMs : 0;
            const daemonEntry = allCodexAccountWindows[profileId];
            const daemonSessionObsMs = readDaemonSessionObservedAt(daemonEntry);
            const daemonWeeklyObsMs = readDaemonWeeklyObservedAt(daemonEntry);
            setRefreshErrorUpdatedAt((prev) => ({
                ...prev,
                [errorKey]: { primary: serverObsMs, secondary: daemonSessionObsMs, tertiary: daemonWeeklyObsMs },
            }));
        };
        if (!targetMachine) {
            setRefreshErrors((prev) => ({ ...prev, [errorKey]: 'offline' }));
            stampProfileErrorBaseline();
            setRefreshErrorNoncesByMachine((prev) => ({ ...prev, [originMachineKey]: (prev[originMachineKey] ?? 0) + 1 }));
            return;
        }
        setRefreshErrors((prev) => ({ ...prev, [errorKey]: null }));
        const ok = await runDeduplicated(dedupKey, () => codexAccounts.refresh(profileId, targetMachine.id));
        if (!ok) {
            setRefreshErrors((prev) => ({ ...prev, [errorKey]: 'failed' }));
            stampProfileErrorBaseline();
            setRefreshErrorNoncesByMachine((prev) => ({ ...prev, [originMachineKey]: (prev[originMachineKey] ?? 0) + 1 }));
        } else {
            setNow(Date.now());
        }
    }, [allCodexAccountWindows, codexAccounts, machines, runDeduplicated, selectedMachineId]);

    // Automatically clear a provider's or managed Codex profile's refresh error once a later
    // healthy update arrives with a strictly newer observation timestamp (comparing server weekly
    // and daemon 5h baselines independently so a newer weekly timestamp never masks a fresh 5h push).
    React.useEffect(() => {
        if (!selectedMachineId) return;
        const keysToClear: string[] = [];
        if (effectiveSnapshot) {
            for (const providerId of ['codex', 'antigravity', 'claude'] as const) {
                const key = `${selectedMachineId}:${providerId}`;
                if (!refreshErrors[key]) continue;
                const snap = effectiveSnapshot.providers[providerId];
                const errorBaseline = refreshErrorUpdatedAt[key]?.primary ?? 0;
                if (snap && snap.status === 'ok' && !snap.stale && !snap.errorCode && snap.updatedAt > errorBaseline) {
                    keysToClear.push(key);
                }
            }
        }
        for (const profile of codexAccounts.profiles) {
            const key = `${selectedMachineId}:profile:${profile.id}`;
            if (!refreshErrors[key]) continue;
            const rawServerObsMs = profile.quota.observedAt ? Date.parse(profile.quota.observedAt) : 0;
            const serverObsMs = Number.isFinite(rawServerObsMs) ? rawServerObsMs : 0;
            const daemonEntry = allCodexAccountWindows[profile.id];
            const daemonSessionObsMs = readDaemonSessionObservedAt(daemonEntry);
            const daemonWeeklyObsMs = readDaemonWeeklyObservedAt(daemonEntry);
            const baseline = refreshErrorUpdatedAt[key];
            const serverImproved = serverObsMs > (baseline?.primary ?? 0);
            const daemonSessionImproved = daemonSessionObsMs > (baseline?.secondary ?? 0);
            const daemonWeeklyImproved = daemonWeeklyObsMs > (baseline?.tertiary ?? 0);
            if (profile.status === 'available' && (serverImproved || daemonSessionImproved || daemonWeeklyImproved)) {
                keysToClear.push(key);
            }
        }
        if (keysToClear.length > 0) {
            setRefreshErrors((prev) => {
                const next = { ...prev };
                for (const key of keysToClear) {
                    next[key] = null;
                }
                return next;
            });
        }
    }, [allCodexAccountWindows, codexAccounts.profiles, effectiveSnapshot, refreshErrorUpdatedAt, refreshErrors, selectedMachineId]);

    const refreshMachineProviders = React.useCallback(async (
        machineId: string,
        targetProviders: AgentUsageProviderId[],
    ) => {
        const machine = machines.find((item) => item.id === machineId);
        const baselineSnap = mergeAgentUsageSnapshots(
            parseAgentUsageSnapshot(machine?.daemonState),
            liveSnapshotsByMachine[machineId] ?? null,
        );
        const stampErrorBaseline = (keys: AgentUsageProviderId[], snapshot?: AgentUsageSnapshot | null) => {
            setRefreshErrorUpdatedAt((prev) => {
                const next = { ...prev };
                for (const provider of keys) {
                    const currentObs = Math.max(
                        baselineSnap?.providers[provider]?.updatedAt ?? 0,
                        snapshot?.providers[provider]?.updatedAt ?? 0,
                    );
                    next[`${machineId}:${provider}`] = { primary: currentObs };
                }
                return next;
            });
        };
        const recordError = (kind: UsageRefreshErrorKind) => {
            setRefreshErrors((prev) => {
                const next = { ...prev };
                for (const provider of targetProviders) {
                    next[`${machineId}:${provider}`] = kind;
                }
                return next;
            });
            stampErrorBaseline(targetProviders);
            setRefreshErrorNoncesByMachine((prev) => ({
                ...prev,
                [machineId]: (prev[machineId] ?? 0) + 1,
            }));
        };

        if (!machine || machine.active === false) {
            recordError('offline');
            return;
        }
        try {
            const response = await apiSocket.machineRPC<
                { type?: string; agentUsage?: unknown; error?: unknown },
                { providers: AgentUsageProviderId[]; force: boolean }
            >(
                machineId,
                'refresh-agent-usage',
                { providers: targetProviders, force: true },
                { timeoutMs: AGENT_USAGE_REFRESH_RPC_TIMEOUT_MS },
            );
            // Validate decrypted RPC payload: require explicit success + valid agentUsage snapshot.
            if (!response || typeof response !== 'object') {
                recordError('failed');
                return;
            }
            if (response.type === 'error' || response.error) {
                recordError(classifyRpcFailure(new Error(String(response.error ?? 'RPC error'))));
                return;
            }
            if (response.type !== 'success' || response.agentUsage === undefined) {
                recordError('failed');
                return;
            }
            const parsed = parseAgentUsageSnapshot({ agentUsage: response.agentUsage });
            if (!parsed) {
                recordError('failed');
                return;
            }
            applyRpcSnapshot(machineId, response);
            // Require every requested provider to be present with matching provider ID and non-failed status.
            // Both stale probe failures (`ok + stale + errorCode`) and `unavailable + probe-failed`
            // (e.g. local Codex account switch mid-probe) must report refresh failure.
            const failedProviders = new Set(
                targetProviders.filter((provider) => {
                    const snap = parsed.providers[provider];
                    return !snap
                        || snap.provider !== provider
                        || snap.status === 'error'
                        || Boolean(snap.stale && snap.errorCode)
                        || Boolean(snap.errorCode && REFRESH_FAILURE_ERROR_CODES.has(snap.errorCode));
                }),
            );
            setRefreshErrors((prev) => {
                const next = { ...prev };
                for (const provider of targetProviders) {
                    next[`${machineId}:${provider}`] = failedProviders.has(provider) ? 'failed' : null;
                }
                return next;
            });
            if (failedProviders.size > 0) {
                stampErrorBaseline([...failedProviders], parsed);
                setRefreshErrorNoncesByMachine((prev) => ({
                    ...prev,
                    [machineId]: (prev[machineId] ?? 0) + 1,
                }));
            }
        } catch (error) {
            recordError(classifyRpcFailure(error));
        }
    }, [applyRpcSnapshot, liveSnapshotsByMachine, machines]);

    const canReloadCodexCatalog = Boolean(codexBindingsUnknown && !codexAccounts.loading && !codexAccounts.busy && codexAccounts.reload);

    const reloadCodexCatalogWithFeedback = React.useCallback(async () => {
        if (!codexAccounts.reload) return;
        const originMachineKey = selectedMachineId ?? '__none__';
        const reloadKey = `${originMachineKey}:codex:reload`;
        const errorKey = getProviderErrorKey('codex');
        setRefreshErrors((prev) => ({ ...prev, [errorKey]: null }));
        const ok = await runDeduplicated(reloadKey, () => codexAccounts.reload!());
        if (ok === false) {
            setRefreshErrors((prev) => ({ ...prev, [errorKey]: 'failed' }));
            const codexRow = providers.find((item) => item.provider === 'codex');
            if (codexRow?.refreshTarget.kind === 'managed-codex') {
                const profileId = codexRow.refreshTarget.profileId;
                const profile = codexAccounts.profiles.find((p) => p.id === profileId);
                const rawServerObsMs = profile?.quota.observedAt ? Date.parse(profile.quota.observedAt) : 0;
                const serverObsMs = Number.isFinite(rawServerObsMs) ? rawServerObsMs : 0;
                const daemonEntry = allCodexAccountWindows[profileId];
                setRefreshErrorUpdatedAt((prev) => ({
                    ...prev,
                    [errorKey]: {
                        primary: serverObsMs,
                        secondary: readDaemonSessionObservedAt(daemonEntry),
                        tertiary: readDaemonWeeklyObservedAt(daemonEntry),
                    },
                }));
            } else {
                const currentObs = effectiveSnapshot?.providers.codex?.updatedAt ?? 0;
                setRefreshErrorUpdatedAt((prev) => ({ ...prev, [errorKey]: { primary: currentObs } }));
            }
            setRefreshErrorNoncesByMachine((prev) => ({ ...prev, [originMachineKey]: (prev[originMachineKey] ?? 0) + 1 }));
        } else {
            setNow(Date.now());
        }
    }, [allCodexAccountWindows, codexAccounts, effectiveSnapshot, getProviderErrorKey, providers, runDeduplicated, selectedMachineId]);

    const refreshProvider = React.useCallback(async (provider: AgentUsageProviderId) => {
        if (provider === 'codex' && canReloadCodexCatalog) {
            await reloadCodexCatalogWithFeedback();
            return;
        }
        const row = providers.find((item) => item.provider === provider);
        if (!row) return;
        // P0 #1: Refresh the EXACT target & machine computed by the unified model.
        if (row.refreshTarget.kind === 'managed-codex') {
            if (codexAccounts.loading || codexAccounts.busy) return;
            await refreshCodexProfile(row.refreshTarget.profileId, row.refreshTarget.machineId);
            return;
        }
        const targetMachineId = row.refreshTarget.machineId;
        if (!targetMachineId) return;
        const key = `${targetMachineId}:${provider}`;
        await runDeduplicated(key, () => refreshMachineProviders(targetMachineId, [provider]));
    }, [canReloadCodexCatalog, codexAccounts.busy, codexAccounts.loading, providers, refreshCodexProfile, refreshMachineProviders, reloadCodexCatalogWithFeedback, runDeduplicated]);

    const refreshAll = React.useCallback(async () => {
        if (!selectedMachineId) return;
        const allKey = `all:${selectedMachineId}`;
        if (inFlightRef.current.has(allKey)) {
            await inFlightRef.current.get(allKey);
            return;
        }
        const codexRow = providers.find((item) => item.provider === 'codex');
        const includedProviders: AgentUsageProviderId[] = ['antigravity', 'claude'];
        let mode: 'reload-catalog' | 'skip-codex' | 'managed-codex' | 'local-all';
        if (codexBindingsUnknown) {
            if (canReloadCodexCatalog) {
                mode = 'reload-catalog';
                includedProviders.push('codex');
            } else {
                mode = 'skip-codex';
            }
        } else if (codexRow?.refreshTarget.kind === 'managed-codex') {
            mode = 'managed-codex';
            if (codexRow.refreshTarget.machineId && !codexAccounts.loading && !codexAccounts.busy) {
                includedProviders.push('codex');
            }
        } else if (codexRow?.refreshTarget.kind === 'machine-provider' && !codexRow.refreshTarget.machineId) {
            mode = 'skip-codex';
        } else {
            mode = 'local-all';
            includedProviders.push('codex');
        }

        setRefreshingAllProvidersByMachine((prev) => ({ ...prev, [selectedMachineId]: includedProviders }));
        const task = (async () => {
            const tasks: Promise<unknown>[] = [];

            if (mode === 'managed-codex' && codexRow?.refreshTarget.kind === 'managed-codex') {
                // Only probe antigravity + claude via refresh-agent-usage; managed Codex uses its exact model target.
                tasks.push(
                    runDeduplicated(
                        `${selectedMachineId}:antigravity,claude`,
                        () => refreshMachineProviders(selectedMachineId, ['antigravity', 'claude']),
                    ),
                );
                if (codexRow.refreshTarget.machineId && !codexAccounts.loading && !codexAccounts.busy) {
                    tasks.push(refreshCodexProfile(codexRow.refreshTarget.profileId, codexRow.refreshTarget.machineId));
                }
            } else if (mode === 'reload-catalog') {
                tasks.push(
                    runDeduplicated(
                        `${selectedMachineId}:antigravity,claude`,
                        () => refreshMachineProviders(selectedMachineId, ['antigravity', 'claude']),
                    ),
                );
                tasks.push(reloadCodexCatalogWithFeedback());
            } else if (mode === 'skip-codex') {
                // Managed accounts are still loading so Codex's target is undetermined — refresh only
                // antigravity + claude without triggering a speculative local Codex probe.
                tasks.push(
                    runDeduplicated(
                        `${selectedMachineId}:antigravity,claude`,
                        () => refreshMachineProviders(selectedMachineId, ['antigravity', 'claude']),
                    ),
                );
            } else {
                tasks.push(
                    runDeduplicated(
                        `${selectedMachineId}:codex,antigravity,claude`,
                        () => refreshMachineProviders(selectedMachineId, ['codex', 'antigravity', 'claude']),
                    ),
                );
            }
            await Promise.allSettled(tasks);
            setNow(Date.now());
        })().finally(() => {
            inFlightRef.current.delete(allKey);
            setRefreshingAllProvidersByMachine((prev) => ({ ...prev, [selectedMachineId]: [] }));
        });
        inFlightRef.current.set(allKey, task);
        await task;
    }, [canReloadCodexCatalog, codexAccounts.busy, codexAccounts.loading, codexBindingsUnknown, providers, refreshCodexProfile, refreshMachineProviders, reloadCodexCatalogWithFeedback, runDeduplicated, selectedMachineId]);

    const canRefreshProvider = React.useCallback((provider: AgentUsageProviderId): boolean => {
        if (provider === 'codex') {
            if (codexAccounts.loading || codexAccounts.busy) return false;
            if (canReloadCodexCatalog) return true;
        }
        const row = providers.find((item) => item.provider === provider);
        if (!row) return false;
        const target = row.refreshTarget;
        if (target.kind === 'managed-codex') {
            const entry = row.codexAccounts?.find((item) => item.profile.id === target.profileId);
            return Boolean(target.machineId && entry?.profile.status === 'available');
        }
        if (!target.machineId) return false;
        const targetMachine = machines.find((machine) => machine.id === target.machineId);
        return Boolean(targetMachine && targetMachine.active !== false);
    }, [canReloadCodexCatalog, codexAccounts.busy, codexAccounts.loading, machines, providers]);

    const isRefreshingAll = Boolean(selectedMachineId && (refreshingAllProvidersByMachine[selectedMachineId]?.length ?? 0) > 0);
    const lastRefreshAllError = React.useMemo<UsageRefreshErrorKind | null>(() => {
        for (const provider of providers) {
            const err = refreshErrors[getProviderErrorKey(provider.provider)];
            if (err) return err;
        }
        return null;
    }, [getProviderErrorKey, providers, refreshErrors]);

    // Scope refreshErrorNonce strictly to the active selected machine context so a late failure on
    // another machine (even for a shared managed Codex target) never perturbs the current view.
    const refreshErrorNonce = refreshErrorNoncesByMachine[selectedMachineId ?? '__none__'] ?? 0;

    return {
        machines,
        selectedMachine,
        selectedMachineId,
        setSelectedMachineId: handleSelectMachine,
        providers,
        codexAccounts,
        activeCodexProfileId,
        setSelectedCodexProfileId,
        percentageDisplay,
        togglePercentageDisplay,
        rosterMode,
        setRosterMode,
        isRefreshingAll,
        isProviderRefreshing: (provider) => {
            const key = getProviderKey(provider);
            if (refreshingKeys[key]) return true;
            if (provider === 'codex' && refreshingKeys[`${selectedMachineId ?? '__none__'}:codex:reload`]) return true;
            if (selectedMachineId && refreshingAllProvidersByMachine[selectedMachineId]?.includes(provider)) {
                return true;
            }
            return false;
        },
        isCodexProfileRefreshing: (profileId) => Object.entries(refreshingKeys).some(
            ([key, busy]) => busy && key.startsWith(`profile:${profileId}:`),
        ),
        canRefreshProvider,
        getProviderRefreshError: (provider) => refreshErrors[getProviderErrorKey(provider)] ?? null,
        lastRefreshAllError,
        refreshErrorNonce,
        refreshAll,
        refreshProvider,
        refreshCodexProfile,
        now,
    };
}
