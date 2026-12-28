import * as React from 'react';
import {
    DEFAULT_STEWARD_CONFIG, stewardBlocked, stewardRoute,
    type StewardAutoAdvanceStatus,
    type StewardConfig,
    type StewardFeedback,
    type StewardJudgmentRecord,
    type StewardMemoryRule,
    type StewardSuggestion,
    type StewardTargetAgent,
} from '@slopus/happy-wire';
import type {
    ActiveStewardOptionRecommendation,
    StewardOptionAnsweredPayload,
} from '@/components/steward/StewardOptionContext';
import {
    cancelStewardAutoAdvancePending,
    fetchStewardState,
    isMachineStewardSupported,
    recordStewardFeedback,
    recordStewardOutcome,
    sendStewardAutoAdvanceNow,
    setStewardSessionAutoAdvance,
    setStewardSessionMute,
    useStewardCapabilityVersion,
} from '@/sync/apiSteward';
import { readSessionStewardAutoAdvance } from '@/sync/stewardAutoAdvanceStatus';
import { messageOptionKey } from '@/sync/messageOptionResponses';
import {
    applyStewardRecordUpdate,
    applyStewardSnapshot,
    useStewardMachineCache,
} from '@/sync/stewardStore';
import { storage, useMachine, useSocketStatus } from '@/sync/storage';
import { sync } from '@/sync/sync';
import type { Message } from '@/sync/typesMessage';
import { getCurrentLanguage } from '@/text';
import { stewardExecution, subscribeStewardChecks } from '@/sync/stewardContinuity';
import { buildConversationSummary } from '@/sync/stewardTurn';
import { buildPeerSessionDigests } from './useStewardWindowWatch';

export { buildConversationSummary, extractOptionGroupsFromMarkdown, type ConversationStewardSummary } from '@/sync/stewardTurn';


export interface StewardTurnStatus {
    status: 'running' | 'completed' | 'failed' | 'cancelled';
    updatedAt: number;
    turnId?: string;
}

export interface UseSessionStewardParams {
    sessionId: string;
    conversationSessionIds?: readonly string[];
    machineId?: string | null;
    projectPath?: string | null;
    currentAgent?: string | null;
    preferredModels?: Partial<Record<StewardTargetAgent, string>>;
    availableAgents: StewardTargetAgent[];
    canOpenSideChat: boolean;
    messages: Message[];
    isFocused: boolean;
    isLoaded: boolean;
    verifiedTailEpoch: number | null;
    isAtLatest: boolean;
    hasMoreNewer: boolean;
    isDisconnected: boolean;
    isTaskRunning: boolean;
    isWaitingForDelegation?: boolean;
    isTurnCompleted: boolean;
    turnStatus?: StewardTurnStatus | null;
    contextUsagePercent?: number | null;
    hasDraft: () => boolean;
    onPrefillPrompt: (text: string, targetAgent?: StewardTargetAgent) => boolean;
    onOpenSideChat: (prefillText?: string) => boolean;
    onAutoAdvanceError?: (message: string) => void;
}

export interface SessionStewardController {
    supported: boolean;
    autoAdvanceSupported: boolean;
    machineId: string | null;
    config: StewardConfig;
    sessionMuted: boolean;
    autoAdvanceStatus: StewardAutoAdvanceStatus | null;
    autoAdvanceBusy: boolean;
    checking: boolean;
    recentLogs: StewardJudgmentRecord[];
    activeSuggestion: StewardSuggestion | null;
    activeSuggestionLogId: string | null;
    activeSuggestionFeedback: StewardFeedback | null;
    optionRecommendationForMessage: ActiveStewardOptionRecommendation | null;
    acceptSuggestion: (dispatchedLogId?: string) => void;
    dismissSuggestion: () => void;
    rateActiveSuggestion: (feedback: StewardFeedback) => void;
    toggleSessionMute: () => Promise<void>;
    setAutoAdvanceEnabled: (enabled: boolean) => Promise<boolean>;
    toggleAutoAdvance: () => Promise<void>;
    cancelAutoAdvancePending: (decisionId?: string) => Promise<boolean>;
    sendAutoAdvanceNow: (decisionId: string) => Promise<void>;
    editAutoAdvancePending: (decisionId: string, promptText: string) => Promise<void>;
    rateLog: (logId: string, feedback: StewardFeedback, note?: string | null) => Promise<void>;
    refreshState: () => Promise<void>;
    notifyUserSent: () => void;
    notifyOptionAnswered: (payload: StewardOptionAnsweredPayload) => void;
}

function normalizeProjectPath(path?: string | null): string {
    if (!path) return '';
    return path.trim().replace(/\\/g, '/').replace(/\/+$/, '');
}

/**
 * Matches CLI `prompt.ts:selectRelevantPreferences` project/session/global scoping identically,
 * including empty project target and subdirectory prefix matching (R5 P2-2).
 */
function isMemoryInScope(rule: StewardMemoryRule, sessionId: string, projectPath?: string | null): boolean {
    if (rule.kind !== 'preference') return false;
    if (rule.scope === 'global') return true;
    if (rule.scope === 'session') return rule.scopeTarget === sessionId;
    if (rule.scope === 'project') {
        const target = normalizeProjectPath(rule.scopeTarget);
        if (!target) return true;
        const current = normalizeProjectPath(projectPath);
        return Boolean(current && (current === target || current.startsWith(`${target}/`)));
    }
    return false;
}

function isSuppressedByLiveNegatives(
    memories: readonly StewardMemoryRule[],
    sessionId: string,
    projectPath: string | null | undefined,
    candidateKeys: readonly (string | null | undefined)[],
    kind?: StewardSuggestion['kind'],
    targetAgent?: StewardTargetAgent,
): boolean {
    const keySet = new Set(
        candidateKeys
            .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
            .map(k => k.trim().toLowerCase()),
    );
    return memories.some(rule => {
        if (rule.state !== 'active' || rule.polarity !== 'negative') return false;
        if (!isMemoryInScope(rule, sessionId, projectPath)) return false;
        const rKey = rule.key.toLowerCase();
        if (keySet.has(rKey)) return true;
        if (kind) {
            if (kind === 'commentary') {
                return rKey === 'suggest-commentary';
            }
            if (rKey === `suggest-${kind}` || rKey.startsWith(`${kind}-`)) {
                if (kind !== 'handoff') return true;
                if (!targetAgent || rKey === 'suggest-handoff' || rKey.includes(targetAgent)) return true;
            }
        }
        return false;
    });
}

export function useSessionSteward(params: UseSessionStewardParams): SessionStewardController {
    const {
        sessionId,
        machineId,
        projectPath,
        currentAgent,
        availableAgents,
        canOpenSideChat,
        messages,
        isFocused,
        isLoaded,
        verifiedTailEpoch,
        isAtLatest,
        hasMoreNewer,
        isDisconnected,
        isTaskRunning,
        isWaitingForDelegation = false,
        isTurnCompleted,
        turnStatus,
        contextUsagePercent,
        hasDraft,
        onPrefillPrompt,
        onOpenSideChat,
        onAutoAdvanceError,
    } = params;

    const connectionReady = useSocketStatus().status === 'connected';
    const capabilityVersion = useStewardCapabilityVersion();
    const machine = useMachine(machineId ?? '');
    const supported = React.useMemo(
        () => Boolean(machineId && machine?.active && isMachineStewardSupported(machineId)),
        [machineId, machine, capabilityVersion],
    );
    const cache = useStewardMachineCache(machineId);

    const config: StewardConfig = cache?.snapshot.config ?? DEFAULT_STEWARD_CONFIG;
    const sessionMuted = cache?.sessionMutedById[sessionId] ?? false;
    const daemonAutoAdvance = readSessionStewardAutoAdvance(machine, sessionId);
    const [autoAdvanceBusy, setAutoAdvanceBusy] = React.useState(false);

    React.useEffect(() => {
        setAutoAdvanceBusy(false);
    }, [sessionId, machineId]);

    // Compare ONLY daemon-issued `updatedAt` timestamps (never client Date.now()) across
    // live daemonState and per-session stewardStore snapshot so cross-device / header-pill disables
    // with user_stopped tombstones always win cleanly without clock-skew latching (P0-2, P1-6).
    const cachedSessionAutoAdvance = cache?.sessionAutoAdvanceById?.[sessionId] ?? null;
    const autoAdvanceStatus = React.useMemo<StewardAutoAdvanceStatus | null>(() => {
        const candidates: StewardAutoAdvanceStatus[] = [];
        if (daemonAutoAdvance) candidates.push(daemonAutoAdvance);
        if (cachedSessionAutoAdvance) candidates.push(cachedSessionAutoAdvance);
        if (candidates.length === 0) return null;
        candidates.sort((a, b) => b.updatedAt - a.updatedAt);
        const winner = candidates[0];
        if (!winner.enabled && winner.stopReason === 'user_stopped') return null;
        return winner;
    }, [daemonAutoAdvance, cachedSessionAutoAdvance]);
    const autoAdvanceEnabled = Boolean(autoAdvanceStatus?.enabled);
    const autoAdvanceSupported = Boolean(
        supported && (cache?.snapshot.autoAdvanceSupported === true || daemonAutoAdvance !== null),
    );
    // The execution remains the RPC and feedback owner. Only the history crosses
    // the validated conversation chain (never a project, fork or side chat).
    const chainKey = params.conversationSessionIds?.join('\0') ?? '';
    const chain = React.useMemo(() => [...new Set([sessionId, ...chainKey.split('\0').filter(Boolean)])], [sessionId, chainKey]);
    const recentLogs = React.useMemo(() => chain.flatMap(id => cache?.sessionLogsById[id]
        ?? cache?.snapshot.recentLogs.filter(l => l.sessionId === id) ?? [])
        .sort((a, b) => b.createdAt - a.createdAt).slice(0, 30), [cache, chain]);
    const execution = React.useMemo(() => stewardExecution(machineId ?? '', sessionId), [machineId, sessionId]);
    const checking = React.useSyncExternalStore(subscribeStewardChecks, execution.checking, () => false);
    const [hiddenLogId, hideLog] = React.useState<string | null>(null);

    const baselineRef = React.useRef<{
        sessionId: string;
        epoch: number | null;
        lastTurnId: string | null;
        lastAssistantRawText: string;
        lastCompletedTurnKey: string | null;
        capturedRunningTurnId: string | null;
        activeRunningTurnId: string | null;
        lastIdleTailTurnId: string | null;
        observedTailByTurn: { tailTurnId: string; rawText: string; ownerTurnId: string } | null;
    }>({
        sessionId,
        epoch: null,
        lastTurnId: null,
        lastAssistantRawText: '',
        lastCompletedTurnKey: null,
        capturedRunningTurnId: null,
        activeRunningTurnId: null,
        lastIdleTailTurnId: null,
        observedTailByTurn: null,
    });
    const hydratedKeyRef = React.useRef<string | null>(null);
    const mountedRef = React.useRef(true);

    React.useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    React.useEffect(() => {
        baselineRef.current = {
            sessionId,
            epoch: null,
            lastTurnId: null,
            lastAssistantRawText: '',
            lastCompletedTurnKey: null,
            capturedRunningTurnId: null,
            activeRunningTurnId: null,
            lastIdleTailTurnId: null,
            observedTailByTurn: null,
        };
    }, [sessionId, machineId]);

    const refreshState = React.useCallback(async () => {
        if (!supported || !machineId || !connectionReady) return;
        const key = `${machineId}:${sessionId}`;
        const fetchWithCatchup = async (depth: number): Promise<void> => {
            try {
                const snapshot = await fetchStewardState(machineId, sessionId);
                const applied = applyStewardSnapshot(machineId, snapshot, sessionId);
                // If another session already advanced the machine revision ahead of this snapshot,
                // run one bounded catch-up read so this session's mute/logs & full config/memories converge (R4 P2-2, R5 P2-3).
                if ((applied.needsRefresh || applied.needsSessionRefresh) && depth < 2 && mountedRef.current) {
                    await fetchWithCatchup(depth + 1);
                }
            } catch {
                // Allow retry on reconnect / refocus after transient relay errors (R4 P2-4).
                if (hydratedKeyRef.current === key) {
                    hydratedKeyRef.current = null;
                }
            }
        };
        await fetchWithCatchup(0);
    }, [supported, machineId, sessionId, connectionReady]);

    // Fetch the newest historical segments until the bounded menu is full.
    React.useEffect(() => {
        if (!supported || !machineId || !connectionReady || !isFocused || chain.length < 2) return;
        let stopped = false;
        void (async () => {
            let remaining = 30;
            for (const id of chain.slice(1)) {
                if (stopped || remaining <= 0) break;
                try {
                    const snapshot = await fetchStewardState(machineId, id);
                    if (stopped) return;
                    applyStewardSnapshot(machineId, snapshot, id);
                    remaining -= snapshot.recentLogs.length;
                } catch { /* A past execution must not block the current one. */ }
            }
        })();
        return () => { stopped = true; };
    }, [chain, machineId, supported, connectionReady, isFocused]);

    // Reconcile on return, including results completed by another client.
    React.useEffect(() => {
        if (!supported || !machineId || !connectionReady || !isFocused) {
            hydratedKeyRef.current = null;
            return;
        }
        const key = `${machineId}:${sessionId}`;
        if (hydratedKeyRef.current === key) return;
        hydratedKeyRef.current = key;
        void refreshState();
    }, [supported, machineId, sessionId, connectionReady, isFocused, refreshState]);

    const summary = React.useMemo(
        () => buildConversationSummary(messages, msg => {
            const wireId = sync.getMessageWireId?.(sessionId, msg.id) ?? null;
            const blockKey = sync.getMessageWireBlockKey?.(sessionId, msg.id) ?? null;
            const optionKey = messageOptionKey(msg, wireId, blockKey);
            const stableTurnId = wireId ? `${wireId}:${blockKey ?? 'text:0'}` : optionKey;
            return { stableTurnId, optionKey };
        }),
        [messages, sessionId],
    );

    const inputRef = React.useMemo(() => ({ current: { currentAgent, availableAgents, preferredModels: params.preferredModels,
        canOpenSideChat, projectPath, contextUsagePercent, hasDraft, conversationSessionIds: params.conversationSessionIds } }), [execution]);
    inputRef.current = { currentAgent, availableAgents, preferredModels: params.preferredModels,
        canOpenSideChat, projectPath, contextUsagePercent, hasDraft, conversationSessionIds: params.conversationSessionIds };
    const readInput = React.useCallback(() => {
        const input = inputRef.current;
        const percent = input.contextUsagePercent;
        const excludeIds = new Set<string>([sessionId, ...(input.conversationSessionIds ?? [])]);
        const storeState = storage.getState();
        const peerSessions = buildPeerSessionDigests({
            sessions: storeState.sessions ?? {},
            machines: storeState.machines ?? {},
            unreadSessionIds: storeState.unreadSessionIds ?? new Set<string>(),
            excludeSessionIds: excludeIds,
            currentProjectPath: input.projectPath,
        });
        return {
            currentAgent: (input.currentAgent || 'antigravity').slice(0, 64),
            availableAgents: input.availableAgents,
            preferredModels: input.preferredModels,
            canOpenSideChat: input.canOpenSideChat,
            projectPath: input.projectPath?.slice(0, 512) ?? null,
            contextUsagePercent: typeof percent === 'number' && Number.isFinite(percent)
                ? Math.max(0, Math.min(100, percent)) : null,
            hasDraft: input.hasDraft(),
            ...(peerSessions.length ? { peerSessions } : {}),
        };
    }, [inputRef, sessionId]);

    const latestStableTurnId = summary.latestStableTurnId;
    const latestAssistantRawText = summary.latestAssistantRawText;
    const latestAssistantStreamTurnId = summary.latestAssistantStreamTurnId;
    const rawTurnStatus = turnStatus?.status ?? null;
    const runningTurnId = rawTurnStatus === 'running' ? (turnStatus?.turnId ?? null) : null;
    const completedTurnId = rawTurnStatus === 'completed' ? (turnStatus?.turnId ?? null) : null;
    const completedTurnKey = rawTurnStatus === 'completed'
        ? `${turnStatus?.turnId ?? ''}:${turnStatus?.updatedAt ?? ''}`
        : null;

    React.useEffect(() => {
        if (!isFocused) return;
        execution.attach();
        return () => execution.detach(readInput());
    }, [execution, isFocused, readInput]);

    // Capture a running turn OR an active delegation/review wait before the user leaves.
    // A cold visit to an already completed idle transcript does not authorize replaying its history,
    // and passive delegation-wait arming must never clobber an active watch, missed-turn recovery, or reload marker.
    React.useEffect(() => {
        if (!isFocused) return;
        if (!config.enabled || sessionMuted || autoAdvanceEnabled || rawTurnStatus === 'failed' || rawTurnStatus === 'cancelled') {
            execution.clear();
        } else if (supported && (rawTurnStatus === 'running' || (!rawTurnStatus && isTaskRunning))) {
            execution.arm(turnStatus, latestStableTurnId);
        } else if (supported && isWaitingForDelegation && !checking && !isTaskRunning
            && isLoaded && verifiedTailEpoch !== null && isAtLatest && !hasMoreNewer) {
            execution.armDelegationWait(turnStatus, latestStableTurnId);
        } else if (!isWaitingForDelegation && !isTaskRunning && rawTurnStatus !== 'running') {
            execution.clearDelegationWait();
        }
    }, [execution, isFocused, config.enabled, sessionMuted, autoAdvanceEnabled, supported, isTaskRunning, isWaitingForDelegation, checking, isLoaded, verifiedTailEpoch, isAtLatest, hasMoreNewer, rawTurnStatus, runningTurnId, completedTurnKey, latestStableTurnId]);

    // A verified return can consume just the outstanding turn. Never use an
    // older window, a failed response, or the assistant of another turn.
    const ready = supported && connectionReady && isFocused && !isDisconnected && config.enabled && !sessionMuted && !autoAdvanceEnabled
        && isLoaded && verifiedTailEpoch !== null && isAtLatest && !hasMoreNewer && !isTaskRunning && isTurnCompleted;
    React.useEffect(() => {
        if (!connectionReady || isDisconnected || verifiedTailEpoch === null || !isAtLatest || hasMoreNewer) {
            execution.defer();
        } else if (ready && execution.missed(turnStatus, summary)) {
            execution.submit(readInput(), summary);
        }
    }, [execution, ready, connectionReady, isDisconnected, verifiedTailEpoch, isAtLatest, hasMoreNewer, completedTurnKey, latestStableTurnId, readInput]);

    React.useEffect(() => {
        // Even while verifiedTailEpoch is momentarily null (e.g. isSyncingResults gap between B fail
        // and C running), still observe terminal failure/cancellation on an already-captured session
        // so failed B is consumed instead of surviving into a later empty C completion (R7 P1).
        if (!isLoaded || verifiedTailEpoch === null || !isAtLatest || hasMoreNewer) {
            if (baselineRef.current.sessionId === sessionId && baselineRef.current.epoch !== null) {
                if ((rawTurnStatus === 'failed' || rawTurnStatus === 'cancelled') && !isTaskRunning && latestStableTurnId) {
                    baselineRef.current = {
                        ...baselineRef.current,
                        lastTurnId: latestStableTurnId,
                        lastAssistantRawText: latestAssistantRawText,
                        capturedRunningTurnId: null,
                        activeRunningTurnId: null,
                        lastIdleTailTurnId: latestStableTurnId,
                    };
                }
            }
            return;
        }

        // First observation of each verified route owner epoch ALWAYS preserves the real baseline
        // turn identity & text. Only bind capturedRunningTurnId when tail assistant's streamKey.turnId
        // proves it belongs to the exact currently running turn (R5 P1-1).
        if (baselineRef.current.sessionId !== sessionId || baselineRef.current.epoch !== verifiedTailEpoch) {
            const matchedRunningTurnId = Boolean(
                runningTurnId
                && latestStableTurnId
                && latestAssistantStreamTurnId
                && latestAssistantStreamTurnId === runningTurnId
            ) ? runningTurnId : null;
            baselineRef.current = {
                sessionId,
                epoch: verifiedTailEpoch,
                lastTurnId: latestStableTurnId,
                lastAssistantRawText: latestAssistantRawText,
                lastCompletedTurnKey: completedTurnKey,
                capturedRunningTurnId: matchedRunningTurnId,
                activeRunningTurnId: runningTurnId,
                lastIdleTailTurnId: isTaskRunning ? null : latestStableTurnId,
                observedTailByTurn: null,
            };
            return;
        }

        // 1. Terminal failed/cancelled turn consumes its tail assistant message so a later empty turn
        //    completing without new assistant text can NEVER trigger advise on the failed/cancelled reply (R6 P1-1).
        if ((rawTurnStatus === 'failed' || rawTurnStatus === 'cancelled') && !isTaskRunning) {
            baselineRef.current = {
                ...baselineRef.current,
                lastTurnId: latestStableTurnId,
                lastAssistantRawText: latestAssistantRawText,
                capturedRunningTurnId: null,
                activeRunningTurnId: null,
                lastIdleTailTurnId: latestStableTurnId,
            };
            return;
        }

        // 2. Track running-turn tail ownership:
        //    - Remember `(tailTurnId, rawText, ownerTurnId)` for tails first observed during a running turn
        //      so even streamKey-less Claude messages retain their owning turnId across isSyncingResults gaps (R7 P1).
        //    - Only consume an existing tail when switching turns if it is STILL the SAME tail observed from an
        //      earlier turn or idle state (never swallow a brand-new C text already present on C's first frame, R7 P2).
        if (isTaskRunning) {
            const prevActive = baselineRef.current.activeRunningTurnId;
            const prevObs = baselineRef.current.observedTailByTurn;
            const switchedRunningTurn = runningTurnId !== null && prevActive !== null && runningTurnId !== prevActive;
            const tailMatchesRunningTurn = Boolean(
                runningTurnId && latestAssistantStreamTurnId && latestAssistantStreamTurnId === runningTurnId,
            );
            const sameTailAsPriorOwner = Boolean(
                latestStableTurnId
                && prevObs
                && prevObs.tailTurnId === latestStableTurnId
                && prevObs.rawText === latestAssistantRawText
                && runningTurnId !== null
                && prevObs.ownerTurnId !== runningTurnId,
            );
            const preExistingIdleTail = latestStableTurnId !== null
                && latestStableTurnId === baselineRef.current.lastIdleTailTurnId;
            const staleOldTailOnSwitch = Boolean(
                switchedRunningTurn
                && latestStableTurnId !== null
                && (sameTailAsPriorOwner || preExistingIdleTail),
            );

            if ((staleOldTailOnSwitch || preExistingIdleTail) && latestStableTurnId !== null && !tailMatchesRunningTurn) {
                baselineRef.current = {
                    ...baselineRef.current,
                    lastTurnId: latestStableTurnId,
                    lastAssistantRawText: latestAssistantRawText,
                    capturedRunningTurnId: null,
                    activeRunningTurnId: runningTurnId,
                };
            } else {
                if (runningTurnId !== null) {
                    baselineRef.current.activeRunningTurnId = runningTurnId;
                    if (tailMatchesRunningTurn && baselineRef.current.lastTurnId === latestStableTurnId) {
                        baselineRef.current.capturedRunningTurnId = runningTurnId;
                    }
                    // Record tail-to-turn ownership for genuinely new running tails (including streamKey-less Claude messages).
                    if (
                        latestStableTurnId !== null
                        && latestStableTurnId !== baselineRef.current.lastTurnId
                        && !sameTailAsPriorOwner
                    ) {
                        baselineRef.current.observedTailByTurn = {
                            tailTurnId: latestStableTurnId,
                            rawText: latestAssistantRawText,
                            ownerTurnId: runningTurnId,
                        };
                    }
                }
            }
            return;
        }

        // Not running right now: record current tail if turn did not complete cleanly.
        if (!isTurnCompleted) {
            baselineRef.current.activeRunningTurnId = null;
            baselineRef.current.lastIdleTailTurnId = latestStableTurnId;
            return;
        }

        if (!latestStableTurnId) {
            baselineRef.current.activeRunningTurnId = null;
            baselineRef.current.lastIdleTailTurnId = null;
            return;
        }

        // 3. Reject conflicting turn identities: check explicit streamKey.turnId OR the running-turn
        //    owner observed for this exact unchanged (tailTurnId, rawText) pair (covers streamKey-less
        //    Claude messages even if failed/cancelled & C running occurred during an isSyncingResults gap, R7 P1).
        const observedOwnerTurnId = baselineRef.current.observedTailByTurn?.tailTurnId === latestStableTurnId
            && baselineRef.current.observedTailByTurn.rawText === latestAssistantRawText
            ? baselineRef.current.observedTailByTurn.ownerTurnId
            : null;
        const effectiveTailTurnId = latestAssistantStreamTurnId ?? observedOwnerTurnId;
        if (effectiveTailTurnId && completedTurnId && effectiveTailTurnId !== completedTurnId) {
            baselineRef.current = {
                ...baselineRef.current,
                lastTurnId: latestStableTurnId,
                lastAssistantRawText: latestAssistantRawText,
                lastCompletedTurnKey: completedTurnKey,
                capturedRunningTurnId: null,
                activeRunningTurnId: null,
                lastIdleTailTurnId: latestStableTurnId,
                observedTailByTurn: null,
            };
            return;
        }

        const sameTurnAsBaseline = baselineRef.current.lastTurnId === latestStableTurnId;
        const streamedDeltaOnCapturedTurn = sameTurnAsBaseline
            && latestAssistantRawText !== baselineRef.current.lastAssistantRawText;
        const capturedRunningTurnNowCompleted = sameTurnAsBaseline
            && baselineRef.current.capturedRunningTurnId !== null
            && completedTurnId !== null
            && completedTurnId === baselineRef.current.capturedRunningTurnId
            && completedTurnKey !== null
            && completedTurnKey !== baselineRef.current.lastCompletedTurnKey;
        if (sameTurnAsBaseline && !streamedDeltaOnCapturedTurn && !capturedRunningTurnNowCompleted) {
            baselineRef.current.activeRunningTurnId = null;
            baselineRef.current.lastIdleTailTurnId = latestStableTurnId;
            return;
        }

        // Advance the foreground baseline. Detached/reconnect recovery owns its separate pending turn.
        baselineRef.current = {
            sessionId,
            epoch: verifiedTailEpoch,
            lastTurnId: latestStableTurnId,
            lastAssistantRawText: latestAssistantRawText,
            lastCompletedTurnKey: completedTurnKey,
            capturedRunningTurnId: null,
            activeRunningTurnId: null,
            lastIdleTailTurnId: latestStableTurnId,
            observedTailByTurn: null,
        };

        if (ready) execution.submit(readInput(), summary);
    }, [
        supported,
        machineId,
        connectionReady,
        isFocused,
        isLoaded,
        verifiedTailEpoch,
        isAtLatest,
        hasMoreNewer,
        isDisconnected,
        config.enabled,
        sessionMuted,
        isTaskRunning,
        isTurnCompleted,
        rawTurnStatus,
        runningTurnId,
        completedTurnId,
        completedTurnKey,
        sessionId,
        latestStableTurnId,
        latestAssistantRawText,
        latestAssistantStreamTurnId,
        execution, ready, readInput,
    ]);

    // Restore only a still-actionable result for this exact execution and tail.
    // History from a previous engine is never a dispatch target.
    const candidate = cache?.sessionLogsById[sessionId]?.[0];
    const activeRecord = React.useMemo(() => ready && candidate && latestStableTurnId && candidate.id !== hiddenLogId
        && candidate.feedback !== 'down'
        && candidate.turnId === latestStableTurnId.slice(0, 160)
        && (candidate.outcome === 'suggested' || candidate.outcome === 'option_recommended')
        ? { stableTurnId: latestStableTurnId, record: candidate, revision: cache?.sessionLogsRevisionById[sessionId] ?? 0 }
        : null, [ready, candidate, latestStableTurnId, hiddenLogId, cache, sessionId]);

    const notifyUserSent = React.useCallback(() => {
        hideLog(candidate?.id ?? null);
        execution.clear();
        if (
            (autoAdvanceStatus?.phase === 'countdown' || autoAdvanceStatus?.phase === 'judging')
            && machineId
            && supported
        ) {
            void cancelStewardAutoAdvancePending(machineId, sessionId, autoAdvanceStatus.pending?.decisionId)
                .then(res => {
                    if (!mountedRef.current) return;
                    if (res.state) applyStewardSnapshot(machineId, res.state, sessionId);
                })
                .catch(() => undefined);
        }
        if (config.enabled && !sessionMuted && !autoAdvanceEnabled && supported && isFocused) execution.arm(turnStatus, latestStableTurnId);
    }, [execution, config.enabled, sessionMuted, autoAdvanceEnabled, autoAdvanceStatus, machineId, sessionId, supported, isFocused, turnStatus, latestStableTurnId, candidate?.id]);

    // Verify UI capability/action succeeds BEFORE recording 'accepted' (P2-11).
    const acceptSuggestion = React.useCallback((dispatchedLogId?: string) => {
        const current = activeRecord;
        if (!current?.record.suggestion) return;
        const suggestion = current.record.suggestion;
        const logId = current.record.id;

        let succeeded = false;
        if (suggestion.assignment) {
            if (dispatchedLogId !== logId) return;
            succeeded = true;
        } else if (suggestion.kind === 'sidechat') {
            succeeded = onOpenSideChat(suggestion.prefillText?.trim() || undefined);
        } else if (suggestion.prefillText?.trim()) {
            succeeded = onPrefillPrompt(
                suggestion.prefillText.trim(),
                suggestion.kind === 'handoff' ? suggestion.targetAgent : undefined,
            );
        }

        hideLog(current?.record.id ?? null);
        if (!succeeded || !machineId || !supported) return;

        void recordStewardOutcome(machineId, logId, 'accepted', getCurrentLanguage())
            .then(res => {
                if (res.record) applyStewardRecordUpdate(machineId, res.record, res.stats, res.memory, res.revision);
            })
            .catch(() => undefined);
    }, [activeRecord, machineId, supported, onOpenSideChat, onPrefillPrompt]);

    const dismissSuggestion = React.useCallback(() => {
        const current = activeRecord;
        hideLog(current?.record.id ?? null);
        if (!current || !machineId || !supported) return;
        void recordStewardOutcome(machineId, current.record.id, 'dismissed', getCurrentLanguage())
            .then(res => {
                if (res.record) applyStewardRecordUpdate(machineId, res.record, res.stats, res.memory, res.revision);
            })
            .catch(() => undefined);
    }, [activeRecord, machineId, supported]);

    const notifyOptionAnswered = React.useCallback((payload: StewardOptionAnsweredPayload) => {
        const current = activeRecord;
        const rec = current?.record.optionRecommendation;
        if (!current || !rec) return;
        // Require exact responseKey match when optionGroupKey is set so another card (or missing key) never misattributes (P2-12).
        if (rec.optionGroupKey && payload.responseKey !== rec.optionGroupKey) {
            return;
        }
        // When a specific option index was chosen, require BOTH index and text match so duplicate-label siblings never mis-accept (P2-12).
        const matched = payload.optionIndex !== undefined
            ? (payload.optionIndex === rec.optionIndex && rec.optionText.trim() === payload.answer.trim())
            : rec.optionText.trim() === payload.answer.trim();
        hideLog(current?.record.id ?? null);
        if (!machineId || !supported) return;
        void recordStewardOutcome(machineId, current.record.id, matched ? 'accepted' : 'dismissed', getCurrentLanguage())
            .then(res => {
                if (res.record) applyStewardRecordUpdate(machineId, res.record, res.stats, res.memory, res.revision);
            })
            .catch(() => undefined);
    }, [activeRecord, machineId, supported]);

    const toggleSessionMute = React.useCallback(async () => {
        if (!machineId || !supported) return;
        const nextMuted = !sessionMuted;
        if (nextMuted) {
            hideLog(candidate?.id ?? null);
            execution.clear();
        }
        try {
            const snapshot = await setStewardSessionMute(machineId, sessionId, nextMuted);
            const applied = applyStewardSnapshot(machineId, snapshot, sessionId);
            if (applied.needsRefresh || applied.needsSessionRefresh) {
                void refreshState();
            }
        } catch {
            // Leave existing state intact on network error.
        }
    }, [machineId, supported, sessionMuted, sessionId, refreshState, execution, candidate?.id]);

    const setAutoAdvanceEnabled = React.useCallback(async (enabled: boolean): Promise<boolean> => {
        if (!machineId || !supported || autoAdvanceBusy) return false;
        setAutoAdvanceBusy(true);
        if (enabled) {
            hideLog(candidate?.id ?? null);
            execution.clear();
        }
        try {
            const res = await setStewardSessionAutoAdvance(machineId, sessionId, enabled, getCurrentLanguage());
            if (!mountedRef.current) return true;
            if (res.state) {
                applyStewardSnapshot(machineId, res.state, sessionId);
            }
            return true;
        } catch (error) {
            if (mountedRef.current) {
                const msg = error instanceof Error && error.message.trim()
                    ? error.message.trim()
                    : 'Auto-Advance request failed';
                onAutoAdvanceError?.(msg);
            }
            return false;
        } finally {
            if (mountedRef.current) setAutoAdvanceBusy(false);
        }
    }, [machineId, supported, autoAdvanceBusy, sessionId, candidate?.id, execution, onAutoAdvanceError]);

    const toggleAutoAdvance = React.useCallback(async () => {
        await setAutoAdvanceEnabled(!autoAdvanceEnabled);
    }, [setAutoAdvanceEnabled, autoAdvanceEnabled]);

    const cancelAutoAdvancePending = React.useCallback(async (decisionId?: string): Promise<boolean> => {
        if (!machineId || !supported || autoAdvanceBusy) return false;
        setAutoAdvanceBusy(true);
        try {
            const res = await cancelStewardAutoAdvancePending(machineId, sessionId, decisionId);
            if (!mountedRef.current) return true;
            if (res.state) applyStewardSnapshot(machineId, res.state, sessionId);
            return true;
        } catch {
            return false;
        } finally {
            if (mountedRef.current) setAutoAdvanceBusy(false);
        }
    }, [machineId, supported, autoAdvanceBusy, sessionId]);

    const sendAutoAdvanceNow = React.useCallback(async (decisionId: string) => {
        if (!machineId || !supported || autoAdvanceBusy) return;
        setAutoAdvanceBusy(true);
        try {
            const res = await sendStewardAutoAdvanceNow(machineId, sessionId, decisionId);
            if (!mountedRef.current) return;
            if (res.state) applyStewardSnapshot(machineId, res.state, sessionId);
        } catch {
            // Keep UI quiet on transient failure.
        } finally {
            if (mountedRef.current) setAutoAdvanceBusy(false);
        }
    }, [machineId, supported, autoAdvanceBusy, sessionId]);

    const editAutoAdvancePending = React.useCallback(async (decisionId: string, promptText: string) => {
        const cancelled = await cancelAutoAdvancePending(decisionId);
        if (cancelled && promptText.trim()) {
            onPrefillPrompt(promptText.trim());
        }
    }, [cancelAutoAdvancePending, onPrefillPrompt]);

    const rateLog = React.useCallback(async (logId: string, feedback: StewardFeedback, note?: string | null) => {
        if (!machineId || !supported) return;
        const owner = recentLogs.find(log => log.id === logId)?.sessionId;
        if (!owner) return;
        try {
            const res = await recordStewardFeedback(machineId, logId, feedback, note, {
                sessionId: owner,
                language: getCurrentLanguage(),
            });
            if (res.state) {
                const applied = applyStewardSnapshot(machineId, res.state, owner);
                if (applied.needsRefresh || applied.needsSessionRefresh) {
                    void refreshState();
                }
            } else if (res.record) {
                applyStewardRecordUpdate(machineId, res.record, undefined, res.memory);
            }
        } catch {
            // Keep UI quiet on transient failure.
        }
    }, [machineId, supported, recentLogs, refreshState]);

    const rateActiveSuggestion = React.useCallback((feedback: StewardFeedback) => {
        const current = activeRecord;
        if (!current || !machineId || !supported) return;
        if (feedback === 'down') {
            hideLog(current.record.id);
        }
        void rateLog(current.record.id, feedback);
    }, [activeRecord, machineId, supported, rateLog]);

    const liveMemories = cache?.snapshot.memories ?? [];
    const liveFullSnapshotRevision = cache?.fullSnapshotRevision ?? 0;
    const shouldVerifyPreferences = Boolean(
        cache?.hasSnapshot
        && activeRecord
        && liveFullSnapshotRevision >= activeRecord.revision,
    );

    const activeSuggestion = React.useMemo(() => {
        if (!supported || !config.enabled || sessionMuted || autoAdvanceEnabled) return null;
        if (!activeRecord?.record.suggestion) return null;
        if (activeRecord.stableTurnId !== summary.latestStableTurnId) return null;
        const suggestion = activeRecord.record.suggestion;
        if (suggestion.assignment) {
            const { work, route } = suggestion.assignment;
            const live = stewardRoute(config.routing, projectPath ?? null, work);
            if (!cache?.snapshot.modelRouting || isTaskRunning || !isFocused || !connectionReady
                || projectPath !== activeRecord.record.projectPath || stewardBlocked(config.routing, route)
                || !live || live.connection !== route.connection || live.model !== route.model || live.effort !== route.effort) return null;
        }
        if (shouldVerifyPreferences) {
            if (isSuppressedByLiveNegatives(
                liveMemories,
                sessionId,
                projectPath,
                [activeRecord.record.memoryKey, suggestion.memoryKey],
                suggestion.kind,
                suggestion.targetAgent,
            )) {
                return null;
            }
            // If suggestion explicitly cited matchedPreferenceId, hide capsule once that rule is revoked/deleted (R6 P2-1).
            if (suggestion.matchedPreferenceId) {
                const stillActive = liveMemories.some(
                    rule => rule.id === suggestion.matchedPreferenceId
                        && rule.state === 'active'
                        && rule.polarity === 'positive'
                        && isMemoryInScope(rule, sessionId, projectPath),
                );
                if (!stillActive) return null;
            }
        }
        return suggestion;
    }, [supported, config.enabled, sessionMuted, autoAdvanceEnabled, activeRecord, summary.latestStableTurnId, shouldVerifyPreferences, liveMemories, sessionId, projectPath, cache?.snapshot.modelRouting, config.routing, isTaskRunning, isFocused, connectionReady]);

    const optionRecommendationForMessage = React.useMemo<ActiveStewardOptionRecommendation | null>(() => {
        if (!supported || !config.enabled || sessionMuted || autoAdvanceEnabled) return null;
        if (!activeRecord?.record.optionRecommendation) return null;
        if (activeRecord.stableTurnId !== summary.latestStableTurnId) return null;
        const rec = activeRecord.record.optionRecommendation;
        if (shouldVerifyPreferences) {
            if (isSuppressedByLiveNegatives(liveMemories, sessionId, projectPath, [activeRecord.record.memoryKey, rec.memoryKey])) {
                return null;
            }
            const activePositives = liveMemories.filter(
                rule => rule.state === 'active' && rule.polarity === 'positive' && isMemoryInScope(rule, sessionId, projectPath),
            );
            // Re-verify exact matchedPreferenceId when present (deleting/revoking A hides badge even if another
            // unrelated or same-key rule remains active, R5 P2-1).
            if (rec.matchedPreferenceId) {
                if (!activePositives.some(rule => rule.id === rec.matchedPreferenceId)) {
                    return null;
                }
            } else {
                const recKey = (rec.memoryKey || activeRecord.record.memoryKey || '').trim().toLowerCase();
                if (recKey) {
                    if (!activePositives.some(rule => rule.key.trim().toLowerCase() === recKey)) {
                        return null;
                    }
                } else if (activePositives.length === 0) {
                    return null;
                }
            }
        }
        return {
            stableTurnId: activeRecord.stableTurnId,
            recommendation: rec,
            onOptionAnswered: notifyOptionAnswered,
        };
    }, [supported, config.enabled, sessionMuted, autoAdvanceEnabled, activeRecord, summary.latestStableTurnId, notifyOptionAnswered, shouldVerifyPreferences, liveMemories, sessionId, projectPath]);

    return {
        supported,
        autoAdvanceSupported,
        machineId: machineId ?? null,
        config,
        sessionMuted,
        autoAdvanceStatus,
        autoAdvanceBusy,
        checking,
        recentLogs,
        activeSuggestion,
        activeSuggestionLogId: activeSuggestion ? activeRecord?.record.id ?? null : null,
        activeSuggestionFeedback: activeSuggestion ? activeRecord?.record.feedback ?? null : null,
        optionRecommendationForMessage,
        acceptSuggestion,
        dismissSuggestion,
        rateActiveSuggestion,
        toggleSessionMute,
        setAutoAdvanceEnabled,
        toggleAutoAdvance,
        cancelAutoAdvancePending,
        sendAutoAdvanceNow,
        editAutoAdvancePending,
        rateLog,
        refreshState,
        notifyUserSent,
        notifyOptionAnswered,
    };
}
