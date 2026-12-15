import * as React from 'react';
import {
    DEFAULT_STEWARD_CONFIG, stewardBlocked, stewardRoute,
    type StewardConfig,
    type StewardDigestMessage,
    type StewardFeedback,
    type StewardJudgmentRecord,
    type StewardMemoryRule,
    type StewardOptionGroup,
    type StewardSuggestion,
    type StewardTargetAgent,
} from '@slopus/happy-wire';
import { parseImageStyleOptions } from '@/components/agents/imageStyleOptions';
import { parseMarkdown } from '@/components/markdown/parseMarkdown';
import type {
    ActiveStewardOptionRecommendation,
    StewardOptionAnsweredPayload,
} from '@/components/steward/StewardOptionContext';
import {
    adviseSteward,
    cancelStewardAdvise,
    fetchStewardState,
    isMachineStewardSupported,
    recordStewardFeedback,
    recordStewardOutcome,
    setStewardSessionMute,
    useStewardCapabilityVersion,
} from '@/sync/apiSteward';
import { messageOptionKey } from '@/sync/messageOptionResponses';
import {
    applyStewardRecordUpdate,
    applyStewardSnapshot,
    useStewardMachineCache,
} from '@/sync/stewardStore';
import { useMachine, useSocketStatus } from '@/sync/storage';
import { sync } from '@/sync/sync';
import type { Message } from '@/sync/typesMessage';
import { getCurrentLanguage } from '@/text';

const MAX_DIGEST_MESSAGES = 6;
const MAX_DIGEST_CHARS = 1200;

export interface StewardTurnStatus {
    status: 'running' | 'completed' | 'failed' | 'cancelled';
    updatedAt: number;
    turnId?: string;
}

export interface UseSessionStewardParams {
    sessionId: string;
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
    isTurnCompleted: boolean;
    turnStatus?: StewardTurnStatus | null;
    contextUsagePercent?: number | null;
    hasDraft: () => boolean;
    onPrefillPrompt: (text: string, targetAgent?: StewardTargetAgent) => boolean;
    onOpenSideChat: () => boolean;
}

export interface SessionStewardController {
    supported: boolean;
    machineId: string | null;
    config: StewardConfig;
    sessionMuted: boolean;
    checking: boolean;
    recentLogs: StewardJudgmentRecord[];
    activeSuggestion: StewardSuggestion | null;
    activeSuggestionLogId: string | null;
    optionRecommendationForMessage: ActiveStewardOptionRecommendation | null;
    acceptSuggestion: (dispatchedLogId?: string) => void;
    dismissSuggestion: () => void;
    toggleSessionMute: () => Promise<void>;
    rateLog: (logId: string, feedback: StewardFeedback, note?: string | null) => Promise<void>;
    refreshState: () => Promise<void>;
    notifyUserSent: () => void;
    notifyOptionAnswered: (payload: StewardOptionAnsweredPayload) => void;
}

export interface ConversationStewardSummary {
    latestAssistantId: string | null;
    latestStableTurnId: string | null;
    latestAssistantStreamTurnId: string | null;
    latestAssistantText: string;
    latestAssistantRawText: string;
    latestOptionGroups: StewardOptionGroup[];
    latestOptions: string[];
    turnCount: number;
    recentMessages: StewardDigestMessage[];
}

/**
 * Mirrors MarkdownView.tsx's exact recursive block walk so every `<options>`
 * group gets the identical `responseKey` (`${optionKey}:${keyPrefix}${index}`).
 */
export function extractOptionGroupsFromMarkdown(text: string, optionKey: string): StewardOptionGroup[] {
    if (!text.includes('<options>')) return [];
    const groups: StewardOptionGroup[] = [];
    const walk = (blocks: ReturnType<typeof parseMarkdown>, keyPrefix: string) => {
        for (let index = 0; index < blocks.length; index++) {
            const block = blocks[index];
            if (block.type === 'blockquote' && Array.isArray(block.blocks)) {
                walk(block.blocks, `${keyPrefix}q${index}:`);
            } else if (block.type === 'options' && Array.isArray(block.items)) {
                // Check the FULL unfiltered group against parseImageStyleOptions BEFORE slicing to 12
                // so a 13th+ image-style item matches MarkdownView's picker detection (R4 P2-5).
                const rawItems = block.items.map(item => item.trim()).filter(Boolean);
                const groupKey = `${optionKey}:${keyPrefix}${index}`;
                const cappedItems = rawItems.slice(0, 12);
                // Skip groups whose key exceeds 256 chars or any option exceeds 400 chars (wire schema cap),
                // so long option text never fails advise validation and drops normal suggestions (R6 P2-7).
                const fitsWireLimit = groupKey.length <= 256 && cappedItems.every(item => item.length <= 400);
                if (rawItems.length > 0 && fitsWireLimit && parseImageStyleOptions(rawItems).length === 0) {
                    groups.push({ key: groupKey, items: cappedItems });
                }
            }
        }
    };
    walk(parseMarkdown(text), '');
    return groups.slice(0, 6);
}

function stripOptionsXml(text: string): string {
    return text.replace(/<options>[\s\S]*?<\/options>/g, '').trim();
}

/**
 * `storage.ts` stores `sessionMessages.messages` in NEWEST-FIRST order (index 0
 * is the newest message). Scan from index 0 forward for the latest visible
 * conversational message and reverse the newest slice into chronological order (P1-1).
 */
export function buildConversationSummary(
    messages: readonly Message[],
    resolveIdentity?: (msg: Extract<Message, { kind: 'agent-text' }>) => { stableTurnId: string; optionKey: string },
): ConversationStewardSummary {
    const newestFirst: Array<{
        msg: Message;
        role: 'user' | 'assistant';
        text: string;
        rawText: string;
    }> = [];
    let turnCount = 0;

    for (let i = 0; i < messages.length; i++) {
        const msg = messages[i];
        if (msg.kind === 'user-text') {
            const raw = (msg.displayText ?? msg.text).trim();
            if (!raw) continue;
            turnCount += 1;
            if (newestFirst.length < MAX_DIGEST_MESSAGES) {
                newestFirst.push({ msg, role: 'user', text: raw, rawText: raw });
            }
        } else if (msg.kind === 'agent-text' && !msg.isThinking) {
            const raw = msg.text.trim();
            if (!raw) continue;
            if (newestFirst.length < MAX_DIGEST_MESSAGES) {
                newestFirst.push({ msg, role: 'assistant', text: stripOptionsXml(raw), rawText: raw });
            }
        }
    }

    const latest = newestFirst[0];
    if (!latest || latest.role !== 'assistant' || latest.msg.kind !== 'agent-text') {
        return {
            latestAssistantId: null,
            latestStableTurnId: null,
            latestAssistantStreamTurnId: null,
            latestAssistantText: '',
            latestAssistantRawText: '',
            latestOptionGroups: [],
            latestOptions: [],
            turnCount,
            recentMessages: [],
        };
    }

    const identity = resolveIdentity
        ? resolveIdentity(latest.msg)
        : (() => {
            const fallback = messageOptionKey(latest.msg, null, null);
            return { stableTurnId: fallback, optionKey: fallback };
        })();

    const latestOptionGroups = extractOptionGroupsFromMarkdown(latest.rawText, identity.optionKey);
    const latestOptions = latestOptionGroups.flatMap(g => g.items).slice(0, 12);

    const recentMessages: StewardDigestMessage[] = [...newestFirst]
        .reverse()
        .map(item => ({
            role: item.role,
            text: item.text.length > MAX_DIGEST_CHARS ? `${item.text.slice(0, MAX_DIGEST_CHARS)}…` : item.text,
        }));

    return {
        latestAssistantId: latest.msg.id,
        latestStableTurnId: identity.stableTurnId,
        latestAssistantStreamTurnId: latest.msg.streamKey?.turnId ?? null,
        latestAssistantText: latest.text,
        latestAssistantRawText: latest.rawText,
        latestOptionGroups,
        latestOptions,
        turnCount,
        recentMessages,
    };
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
        isTurnCompleted,
        turnStatus,
        contextUsagePercent,
        hasDraft,
        onPrefillPrompt,
        onOpenSideChat,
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
    const recentLogs = cache?.sessionLogsById[sessionId] ?? cache?.snapshot.recentLogs.filter(l => l.sessionId === sessionId) ?? [];

    const [checking, setChecking] = React.useState(false);
    // Key active suggestion/recommendation by stableTurnId so message reprojection never drops it (P2-2).
    const [activeRecord, setActiveRecord] = React.useState<{
        stableTurnId: string;
        record: StewardJudgmentRecord;
        revision: number;
    } | null>(null);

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
    const inFlightRef = React.useRef<{
        requestId: string;
        machineId: string;
        sessionId: string;
        epoch: number;
    } | null>(null);
    const hydratedKeyRef = React.useRef<string | null>(null);
    const mountedRef = React.useRef(true);

    const cancelInFlight = React.useCallback(() => {
        const pending = inFlightRef.current;
        if (!pending) return;
        inFlightRef.current = null;
        if (mountedRef.current) setChecking(false);
        void cancelStewardAdvise(pending.machineId, { requestId: pending.requestId }).catch(() => undefined);
    }, []);

    React.useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            cancelInFlight();
        };
    }, [cancelInFlight]);

    // Reset session-scoped ephemeral state and baseline when switching sessions
    React.useEffect(() => {
        cancelInFlight();
        setActiveRecord(null);
        setChecking(false);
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
    }, [sessionId, cancelInFlight]);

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

    // Hydrate steward state once per (machineId, sessionId) when connected
    React.useEffect(() => {
        if (!supported || !machineId || !connectionReady || !isFocused) return;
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

    // Keep volatile arrays/callbacks in a ref so object-identity churn never aborts in-flight checks (P2-1).
    const volatileInputRef = React.useRef({
        summary,
        availableAgents,
        canOpenSideChat,
        projectPath,
        currentAgent,
        preferredModels: params.preferredModels,
        contextUsagePercent,
        hasDraft,
    });
    volatileInputRef.current = {
        summary,
        availableAgents,
        canOpenSideChat,
        projectPath,
        currentAgent,
        preferredModels: params.preferredModels,
        contextUsagePercent,
        hasDraft,
    };

    const latestStableTurnId = summary.latestStableTurnId;
    const latestAssistantRawText = summary.latestAssistantRawText;
    const latestAssistantStreamTurnId = summary.latestAssistantStreamTurnId;
    const rawTurnStatus = turnStatus?.status ?? null;
    const runningTurnId = rawTurnStatus === 'running' ? (turnStatus?.turnId ?? null) : null;
    const completedTurnId = rawTurnStatus === 'completed' ? (turnStatus?.turnId ?? null) : null;
    const completedTurnKey = rawTurnStatus === 'completed'
        ? `${turnStatus?.turnId ?? ''}:${turnStatus?.updatedAt ?? ''}`
        : null;

    // Trigger lightweight background judgment ONLY on genuinely NEW completed replies
    // within the SAME verified route owner epoch (prevents cached-reopen, refocus backfill,
    // busy-refocus false triggers, failed/cancelled B followed by empty C completion even across
    // transient isSyncingResults gaps on streamKey-less Claude messages, and conflicting turnIds, R7 P1).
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

        // Advance baseline once this new completed reply is observed so later toggles never replay old history.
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

        if (!supported || !machineId || !connectionReady || !isFocused || isDisconnected) return;
        if (!config.enabled || sessionMuted) return;

        const currentInput = volatileInputRef.current;
        if (!currentInput.summary.latestStableTurnId || !currentInput.summary.recentMessages.length) return;

        cancelInFlight();
        const requestId = `stw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        inFlightRef.current = { requestId, machineId, sessionId, epoch: verifiedTailEpoch };
        setChecking(true);

        const targetStableTurnId = latestStableTurnId;
        const clampedContextUsage = typeof currentInput.contextUsagePercent === 'number' && Number.isFinite(currentInput.contextUsagePercent)
            ? Math.max(0, Math.min(100, currentInput.contextUsagePercent))
            : null;
        void adviseSteward(machineId, {
            ...(cache?.snapshot.modelRouting ? { modelRouting: true as const } : {}),
            requestId,
            sessionId,
            turnId: targetStableTurnId.slice(0, 160),
            currentAgent: (currentInput.currentAgent || 'antigravity').slice(0, 64),
            availableAgents: currentInput.availableAgents,
            preferredModels: currentInput.preferredModels,
            canOpenSideChat: currentInput.canOpenSideChat,
            projectPath: currentInput.projectPath ? currentInput.projectPath.slice(0, 512) : null,
            language: getCurrentLanguage().slice(0, 32),
            turnCount: Math.max(0, Math.min(10000, currentInput.summary.turnCount)),
            lastAssistantChars: Math.max(0, Math.min(500000, currentInput.summary.latestAssistantText.length)),
            hasDraft: currentInput.hasDraft(),
            contextUsagePercent: clampedContextUsage,
            recentMessages: currentInput.summary.recentMessages,
            ...(currentInput.summary.latestOptions.length ? { options: currentInput.summary.latestOptions } : {}),
            ...(currentInput.summary.latestOptionGroups.length ? { optionGroups: currentInput.summary.latestOptionGroups } : {}),
        }).then(result => {
            if (!mountedRef.current || inFlightRef.current?.requestId !== requestId) return;
            inFlightRef.current = null;
            setChecking(false);
            if (result.record) {
                const applied = applyStewardRecordUpdate(machineId, result.record, result.stats, undefined, result.revision);
                // Do not display a stale response superseded by a newer snapshot (e.g. r6 arriving after r7, R4 P2-1).
                if (applied && (result.record.outcome === 'suggested' || result.record.outcome === 'option_recommended')) {
                    setActiveRecord({
                        stableTurnId: targetStableTurnId,
                        record: result.record,
                        revision: result.revision ?? 0,
                    });
                } else {
                    setActiveRecord(null);
                }
            }
        }).catch(() => {
            if (!mountedRef.current || inFlightRef.current?.requestId !== requestId) return;
            inFlightRef.current = null;
            setChecking(false);
        });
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
        cancelInFlight,
    ]);

    // Cancel an in-flight background judgment ONLY on genuine invalidation (focus/disconnect/mute/disable/
    // new turn starting/failed/cancelled/leaving latest/switching session or machine), NEVER when harmless
    // trailing completion packets (agentState metadata updates, turn-end/ready seqs, or single-frame
    // isSyncingResults flickers) arrive for the same completed turn.
    const shouldCancelInFlight = !supported
        || !machineId
        || !connectionReady
        || !config.enabled
        || sessionMuted
        || !isFocused
        || isDisconnected
        || isTaskRunning
        || !isAtLatest
        || hasMoreNewer
        || rawTurnStatus === 'failed'
        || rawTurnStatus === 'cancelled';

    React.useEffect(() => {
        const pending = inFlightRef.current;
        if (!pending) return;
        if (
            shouldCancelInFlight
            || pending.sessionId !== sessionId
            || pending.machineId !== machineId
            || (verifiedTailEpoch !== null && pending.epoch !== verifiedTailEpoch)
        ) {
            cancelInFlight();
        }
    }, [shouldCancelInFlight, sessionId, machineId, verifiedTailEpoch, cancelInFlight]);

    const notifyUserSent = React.useCallback(() => {
        setActiveRecord(null);
        cancelInFlight();
    }, [cancelInFlight]);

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
            succeeded = onOpenSideChat();
        } else if (suggestion.prefillText?.trim()) {
            succeeded = onPrefillPrompt(
                suggestion.prefillText.trim(),
                suggestion.kind === 'handoff' ? suggestion.targetAgent : undefined,
            );
        }

        setActiveRecord(null);
        if (!succeeded || !machineId || !supported) return;

        void recordStewardOutcome(machineId, logId, 'accepted', getCurrentLanguage())
            .then(res => {
                if (res.record) applyStewardRecordUpdate(machineId, res.record, res.stats, res.memory, res.revision);
            })
            .catch(() => undefined);
    }, [activeRecord, machineId, supported, onOpenSideChat, onPrefillPrompt]);

    const dismissSuggestion = React.useCallback(() => {
        const current = activeRecord;
        setActiveRecord(null);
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
        setActiveRecord(null);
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
            setActiveRecord(null);
            setChecking(false);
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
    }, [machineId, supported, sessionMuted, sessionId, refreshState]);

    const rateLog = React.useCallback(async (logId: string, feedback: StewardFeedback, note?: string | null) => {
        if (!machineId || !supported) return;
        try {
            const res = await recordStewardFeedback(machineId, logId, feedback, note, {
                sessionId,
                language: getCurrentLanguage(),
            });
            if (res.state) {
                const applied = applyStewardSnapshot(machineId, res.state, sessionId);
                if (applied.needsRefresh || applied.needsSessionRefresh) {
                    void refreshState();
                }
            } else if (res.record) {
                applyStewardRecordUpdate(machineId, res.record, undefined, res.memory);
            }
        } catch {
            // Keep UI quiet on transient failure.
        }
    }, [machineId, supported, sessionId, refreshState]);

    const liveMemories = cache?.snapshot.memories ?? [];
    const liveFullSnapshotRevision = cache?.fullSnapshotRevision ?? 0;
    const hasNewerSnapshotThanActive = Boolean(
        cache?.hasSnapshot
        && activeRecord
        && liveFullSnapshotRevision > activeRecord.revision,
    );

    const activeSuggestion = React.useMemo(() => {
        if (!supported || !config.enabled || sessionMuted) return null;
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
        if (hasNewerSnapshotThanActive) {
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
    }, [supported, config.enabled, sessionMuted, activeRecord, summary.latestStableTurnId, hasNewerSnapshotThanActive, liveMemories, sessionId, projectPath, cache?.snapshot.modelRouting, config.routing, isTaskRunning, isFocused, connectionReady]);

    const optionRecommendationForMessage = React.useMemo<ActiveStewardOptionRecommendation | null>(() => {
        if (!supported || !config.enabled || sessionMuted) return null;
        if (!activeRecord?.record.optionRecommendation) return null;
        if (activeRecord.stableTurnId !== summary.latestStableTurnId) return null;
        const rec = activeRecord.record.optionRecommendation;
        if (hasNewerSnapshotThanActive) {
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
    }, [supported, config.enabled, sessionMuted, activeRecord, summary.latestStableTurnId, notifyOptionAnswered, hasNewerSnapshotThanActive, liveMemories, sessionId, projectPath]);

    return {
        supported,
        machineId: machineId ?? null,
        config,
        sessionMuted,
        checking,
        recentLogs,
        activeSuggestion,
        activeSuggestionLogId: activeSuggestion ? activeRecord?.record.id ?? null : null,
        optionRecommendationForMessage,
        acceptSuggestion,
        dismissSuggestion,
        toggleSessionMute,
        rateLog,
        refreshState,
        notifyUserSent,
        notifyOptionAnswered,
    };
}
