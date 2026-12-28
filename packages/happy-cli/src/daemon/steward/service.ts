import { randomUUID } from 'node:crypto';
import { logger } from '@/ui/logger';
import {
    STEWARD_PROTOCOL_VERSION, stewardBlocked, stewardRoute, StewardRouteSchema,
    type DelegationRequest, type DelegationResponse,
    type StewardAdviseRequest,
    type StewardConfig,
    type StewardJudgmentRecord,
    type StewardRpcRequest,
    type StewardRpcResponse,
    type StewardStateSnapshot,
} from '@slopus/happy-wire';
import type { StewardAutoAdvanceCoordinator } from './autoAdvance';
import {
    StewardJudgeError,
    createStewardJudgeRunner,
    readStewardCodexModels,
    emptyUsage,
    type StewardJudgeBinaryConfig,
    type StewardJudgeExecutor,
    type StewardJudgeRunResult,
} from './judgeRunner';
import {
    buildStewardJudgePrompt,
    parseStewardJudgeOutput,
    resolveStewardLocale,
    sanitizeSummary,
    selectRelevantPreferences,
    type StewardSessionReviewContext,
} from './prompt';
import { StewardStore, StewardStoreError } from './store';

type AssignmentRequest = Extract<DelegationRequest, { action: 'start' }>;

export interface StewardService {
    dispatchAssignment(request: AssignmentRequest, dispatch: () => Promise<DelegationResponse>): Promise<DelegationResponse>;
    handle(request: StewardRpcRequest): Promise<StewardRpcResponse>;
    getConfig(): Promise<StewardConfig>;
    getExecutor(): StewardJudgeExecutor;
    setAutoAdvance(coordinator: StewardAutoAdvanceCoordinator | undefined): void;
    dispose(): Promise<void>;
}

export interface CreateStewardServiceOptions {
    baseDir: string;
    executor?: StewardJudgeExecutor;
    binaries?: StewardJudgeBinaryConfig;
    autoAdvance?: StewardAutoAdvanceCoordinator;
    hasStewardAssignment?: (parentSessionId: string, requestId: string) => boolean;
    getSessionReviewContext?: (parentSessionId: string) => StewardSessionReviewContext | null;
    now?: () => number;
}

interface InFlightAdvise {
    requestId: string;
    sessionId: string;
    turnId: string;
    controller: AbortController;
}

const SAFE_JUDGE_ERROR_CODES = new Set([
    'invalid-model',
    'codex-unavailable',
    'codex-disconnected',
    'codex-rpc-error',
    'codex-thread-failed',
    'codex-turn-failed',
    'codex-failed',
    'agy-unavailable',
    'agy-login-unavailable',
    'agy-failed',
    'agy-disconnected',
    'claude-unavailable',
    'claude-disconnected',
    'claude-error',
    'claude-turn-failed',
    'empty-reply',
    'timeout',
    'output-limit',
    'tool-request-denied',
    'tool-surface-not-empty',
    'tool-surface-unverified',
    'permission-denied',
    'cancelled',
]);

/**
 * Closed allowlist of safe judge error codes so raw exception strings, host
 * paths, or token fragments can never leak into persisted summaries (P2-8).
 */
function safeJudgeErrorCode(error: unknown): string {
    if (error instanceof StewardJudgeError && SAFE_JUDGE_ERROR_CODES.has(error.code)) {
        return error.code;
    }
    return 'steward-judge-failed';
}

// A human can change a model once in the dialog, but cannot reuse a stale
// suggestion, move it to another session, or bypass a newly disabled rule.
export function isCurrentAssignment(state: StewardStateSnapshot, request: Extract<DelegationRequest, { action: 'start' }>) {
    if (!request.steward || !request.route || !state.config.enabled || state.sessionMuted) return false;
    const { project, work, connection } = request.steward;
    const log = state.recentLogs.find(entry => entry.sessionId === request.parentSessionId);
    const proposal = log?.suggestion?.assignment;
    if (!log || log.id !== request.requestId || log.outcome !== 'suggested' || log.projectPath !== project
        || !proposal || proposal.work !== work
        || (work !== 'review' && request.attachParentHistory !== true)) return false;
    const current = stewardRoute(state.config.routing, project, work);
    const selected = StewardRouteSchema.safeParse({ connection, model: request.route.model, effort: request.route.effort });
    return !!current && current.model === proposal.route.model && current.connection === proposal.route.connection
        && current.effort === proposal.route.effort && !stewardBlocked(state.config.routing, current)
        && selected.success && !stewardBlocked(state.config.routing, selected.data);
}

export function createStewardService(options: CreateStewardServiceOptions): StewardService {
    const store = new StewardStore(options.baseDir);
    const executor = options.executor ?? createStewardJudgeRunner(options.binaries);
    const now = options.now ?? (() => Date.now());
    let autoAdvance = options.autoAdvance;
    const inFlightBySession = new Map<string, InFlightAdvise>();
    const inFlightByRequest = new Map<string, InFlightAdvise>();
    let disposed = false;

    function sanitizeRecordForClient(record: StewardJudgmentRecord | null, allowV2: boolean): StewardJudgmentRecord | null {
        if (!record || allowV2) return record;
        if (record.suggestion?.kind !== 'commentary') return record;
        return {
            ...record,
            suggestion: null,
            outcome: record.outcome === 'suggested' ? 'silent' : record.outcome,
        };
    }

    async function buildStateSnapshot(sessionId?: string, allowV2 = true): Promise<StewardStateSnapshot> {
        const snap = await store.getSnapshotData(sessionId, now());
        const recentLogs = allowV2
            ? snap.recentLogs
            : snap.recentLogs.map(entry => sanitizeRecordForClient(entry, false)!);
        return {
            protocolVersion: STEWARD_PROTOCOL_VERSION,
            dynamicModels: true,
            modelRouting: true,
            stewardV2: true,
            blindReviewSupported: true as const,
            ...(autoAdvance ? { autoAdvanceSupported: true as const } : {}),
            revision: snap.revision,
            config: snap.config,
            sessionMuted: snap.sessionMuted,
            ...(autoAdvance ? { sessionAutoAdvance: autoAdvance.getStatus(sessionId) } : {}),
            recentLogs,
            memories: snap.memories,
            stats: snap.stats,
        };
    }

    function cancelMatching(filter: { requestId?: string; sessionId?: string }): boolean {
        let cancelled = false;
        if (filter.requestId) {
            const active = inFlightByRequest.get(filter.requestId);
            if (active) {
                active.controller.abort();
                inFlightByRequest.delete(active.requestId);
                if (inFlightBySession.get(active.sessionId) === active) {
                    inFlightBySession.delete(active.sessionId);
                }
                cancelled = true;
            }
        }
        if (filter.sessionId) {
            const active = inFlightBySession.get(filter.sessionId);
            if (active) {
                active.controller.abort();
                inFlightBySession.delete(filter.sessionId);
                inFlightByRequest.delete(active.requestId);
                cancelled = true;
            }
        }
        return cancelled;
    }

    function cancelAll(): void {
        for (const active of inFlightByRequest.values()) {
            active.controller.abort();
        }
        inFlightByRequest.clear();
        inFlightBySession.clear();
    }

    async function handleAdvise(request: StewardAdviseRequest): Promise<StewardRpcResponse> {
        // Register in-flight BEFORE any await so cold-start cancel/mute/disable/dispose never miss this run (P2-4).
        if (disposed) {
            return { success: true, record: null, cancelled: true };
        }
        // When per-session Auto-Advance is armed for this session, yield completely so light-hint
        // commentary never burns tokens or collides with the 5-second countdown slot.
        if (autoAdvance?.isSessionEnabled(request.sessionId)) {
            return { success: true, record: null, stats: await store.getUsageStats(now()) };
        }
        const existing = inFlightBySession.get(request.sessionId);
        if (existing) {
            if (existing.turnId === request.turnId) {
                return { success: true, record: null, stats: await store.getUsageStats(now()) };
            }
            cancelMatching({ sessionId: request.sessionId });
        }

        const controller = new AbortController();
        const entry: InFlightAdvise = {
            requestId: request.requestId,
            sessionId: request.sessionId,
            turnId: request.turnId,
            controller,
        };
        inFlightBySession.set(request.sessionId, entry);
        inFlightByRequest.set(request.requestId, entry);

        try {
            const pre = await store.prepareAdvise(request.sessionId, request.turnId, Boolean(request.hasDraft), now());
            if (disposed || controller.signal.aborted) {
                return { success: true, record: null, stats: pre.stats, cancelled: true };
            }

            const { config, muted, memories, alreadyEvaluated, turnSeq, lastSuggestedSeq } = pre;
            if (!config.enabled || muted || alreadyEvaluated) {
                return { success: true, record: null, stats: pre.stats };
            }
            if (request.hasDraft && !config.thresholds.allowWithDraft) {
                return { success: true, record: null, stats: pre.stats };
            }

            const hasOptions = Boolean(request.optionGroups?.length || request.options?.length);
            const relevantPrefs = selectRelevantPreferences(memories, request.sessionId, request.projectPath);
            const hasActivePositivePref = relevantPrefs.positives.length > 0;

            // Cooldown uses daemon's monotonic observed turn ordinal, never paginated window length (P2-15).
            const effectiveTurnCount = Math.max(request.turnCount, turnSeq);
            const cooldownBlocked = lastSuggestedSeq !== null
                && (turnSeq - lastSuggestedSeq) < config.thresholds.cooldownTurns;
            const normalEligible = effectiveTurnCount >= config.thresholds.minTurns
                && request.lastAssistantChars >= config.thresholds.minChars
                && !cooldownBlocked;
            const eligibleForOptionRec = hasOptions && hasActivePositivePref;

            if (!normalEligible && !eligibleForOptionRec) {
                return { success: true, record: null, stats: pre.stats };
            }

            // When a turn only bypassed normal gates because of <options>, forbid general capsule suggestions (P2-16).
            const optionsOnly = !normalEligible && eligibleForOptionRec;
            const startedAt = now();
            let reviewContext: StewardSessionReviewContext | null = null;
            if (options.getSessionReviewContext) {
                try {
                    reviewContext = options.getSessionReviewContext(request.sessionId) ?? null;
                } catch {
                    reviewContext = null;
                }
            }
            const prompt = buildStewardJudgePrompt(request, relevantPrefs, {
                optionsOnly,
                routing: config.routing,
                talkativeness: config.talkativeness,
                reviewContext,
            });

            let run: StewardJudgeRunResult | null = null;
            let judgeError: unknown = null;
            try {
                run = await executor({
                    engine: config.engine,
                    model: config.model,
                    effort: config.effort,
                    systemPrompt: prompt.systemPrompt,
                    userPrompt: prompt.userPrompt,
                    signal: controller.signal,
                });
            } catch (error) {
                judgeError = error;
            }

            const durationMs = Math.max(0, now() - startedAt);
            const locale = resolveStewardLocale(request.language);
            const cancelledSummary = locale === 'en'
                ? 'Cancelled before completion'
                : locale === 'zh-Hant'
                    ? '已取消本輪後台判斷'
                    : '已取消本轮后台判断';

            if (disposed) {
                return { success: true, record: null, cancelled: true };
            }

            if (judgeError !== null || !run) {
                const observedUsage = judgeError instanceof StewardJudgeError ? judgeError.usage : emptyUsage();
                const isCancelled = controller.signal.aborted
                    || (judgeError instanceof StewardJudgeError && judgeError.code === 'cancelled')
                    || (judgeError instanceof Error && (judgeError.message === 'cancelled' || judgeError.name === 'AbortError'));

                if (isCancelled) {
                    if (inFlightBySession.get(request.sessionId) === entry) inFlightBySession.delete(request.sessionId);
                    if (inFlightByRequest.get(request.requestId) === entry) inFlightByRequest.delete(request.requestId);
                    const record: StewardJudgmentRecord = {
                        id: randomUUID(),
                        sessionId: request.sessionId,
                        turnId: request.turnId,
                        projectPath: request.projectPath ?? null,
                        language: request.language,
                        createdAt: now(),
                        durationMs,
                        engine: config.engine,
                        model: config.model,
                        effort: config.effort === 'default' ? null : config.effort,
                        outcome: 'cancelled',
                        summary: cancelledSummary,
                        suggestion: null,
                        optionRecommendation: null,
                        feedback: null,
                        feedbackNote: null,
                        memoryKey: null,
                        usage: observedUsage,
                    };
                    const saved = await store.appendJudgment(record, { recordUsage: true, markEvaluated: false });
                    return { success: true, revision: saved.revision, record: saved.record, stats: saved.stats, cancelled: true };
                }

                if (inFlightBySession.get(request.sessionId) === entry) inFlightBySession.delete(request.sessionId);
                if (inFlightByRequest.get(request.requestId) === entry) inFlightByRequest.delete(request.requestId);
                const code = safeJudgeErrorCode(judgeError);
                const record: StewardJudgmentRecord = {
                    id: randomUUID(),
                    sessionId: request.sessionId,
                    turnId: request.turnId,
                    projectPath: request.projectPath ?? null,
                    language: request.language,
                    createdAt: now(),
                    durationMs,
                    engine: config.engine,
                    model: config.model,
                    effort: config.effort === 'default' ? null : config.effort,
                    outcome: 'error',
                    summary: code === 'agy-login-unavailable'
                        ? (locale === 'en' ? 'The isolated judge could not access your AGY sign-in'
                            : locale === 'zh-Hant' ? '隔離的輕判斷程序無法使用本機 AGY 登入狀態' : '隔离的轻判断进程无法使用本机 AGY 登录状态')
                        : sanitizeSummary(
                        locale === 'en'
                            ? `Judge unavailable (${code})`
                            : locale === 'zh-Hant'
                                ? `輕判斷暫不可用（${code}）`
                                : `轻判断暂不可用（${code}）`,
                        locale === 'en' ? 'Judge unavailable' : locale === 'zh-Hant' ? '輕判斷暫不可用' : '轻判断暂不可用',
                    ),
                    suggestion: null,
                    optionRecommendation: null,
                    feedback: null,
                    feedbackNote: null,
                    memoryKey: null,
                    usage: observedUsage,
                };
                const saved = await store.appendJudgment(record, { recordUsage: true, markEvaluated: true });
                return { success: true, revision: saved.revision, record: saved.record, stats: saved.stats };
            }

            // Atomically re-verify live enable/mute/cancel AND fresh preference memories inside the
            // exact same exclusive store mutation that commits the judgment (P2-3, P2-4, P2-5).
            const committed = await store.commitJudgment(request.sessionId, live => {
                if (disposed) {
                    if (inFlightBySession.get(request.sessionId) === entry) inFlightBySession.delete(request.sessionId);
                    if (inFlightByRequest.get(request.requestId) === entry) inFlightByRequest.delete(request.requestId);
                    return null;
                }
                // Detach in-flight entry synchronously inside the exclusive mutation BEFORE disk write
                // so any concurrent cancel RPC truthfully returns cancelled:false once committed (P2-5).
                if (inFlightBySession.get(request.sessionId) === entry) inFlightBySession.delete(request.sessionId);
                if (inFlightByRequest.get(request.requestId) === entry) inFlightByRequest.delete(request.requestId);

                if (controller.signal.aborted || !live.config.enabled || live.sessionMuted) {
                    return {
                        cancelled: true,
                        opts: { recordUsage: true, markEvaluated: false },
                        record: {
                            id: randomUUID(),
                            sessionId: request.sessionId,
                            turnId: request.turnId,
                            projectPath: request.projectPath ?? null,
                            language: request.language,
                            createdAt: now(),
                            durationMs,
                            engine: config.engine,
                            model: run.actualModel || config.model,
                            effort: config.effort === 'default' ? null : config.effort,
                            outcome: 'cancelled',
                            summary: cancelledSummary,
                            suggestion: null,
                            optionRecommendation: null,
                            feedback: null,
                            feedbackNote: null,
                            memoryKey: null,
                            usage: run.usage,
                        },
                    };
                }

                const liveRelevantPrefs = selectRelevantPreferences(live.memories, request.sessionId, request.projectPath);
                const parsed = parseStewardJudgeOutput(run.text, request, liveRelevantPrefs, {
                    optionsOnly,
                    routing: live.config.routing,
                    talkativeness: live.config.talkativeness,
                });
                return {
                    opts: {
                        recordUsage: true,
                        markEvaluated: true,
                        suggestedTurnSeq: parsed.outcome === 'suggested' ? turnSeq : undefined,
                    },
                    record: {
                        id: randomUUID(),
                        sessionId: request.sessionId,
                        turnId: request.turnId,
                        projectPath: request.projectPath ?? null,
                        language: request.language,
                        createdAt: now(),
                        durationMs,
                        engine: config.engine,
                        model: run.actualModel || config.model,
                        effort: config.effort === 'default' ? null : config.effort,
                        outcome: parsed.outcome,
                        summary: parsed.summary,
                        suggestion: parsed.outcome === 'suggested' ? parsed.suggestion : null,
                        optionRecommendation: parsed.outcome === 'option_recommended' ? parsed.optionRecommendation : null,
                        feedback: null,
                        feedbackNote: null,
                        memoryKey: parsed.memoryKey ?? null,
                        usage: run.usage,
                    },
                };
            });
            if (!committed) {
                return { success: true, record: null, cancelled: true };
            }
            return {
                success: true,
                revision: committed.revision,
                record: committed.record,
                stats: committed.stats,
                ...(committed.cancelled ? { cancelled: true } : {}),
            };
        } finally {
            if (inFlightBySession.get(request.sessionId) === entry) {
                inFlightBySession.delete(request.sessionId);
            }
            if (inFlightByRequest.get(request.requestId) === entry) {
                inFlightByRequest.delete(request.requestId);
            }
        }
    }

    return {
        async dispatchAssignment(request, dispatch) {
            const { parentSessionId, requestId } = request;
            const hasTask = options.hasStewardAssignment;
            // An existing request still goes through delegation's parent,
            // authority and input-hash checks, but never spawns a second task.
            if (!hasTask?.(parentSessionId, requestId)) {
                const state = await buildStateSnapshot(parentSessionId);
                if (!isCurrentAssignment(state, request)) {
                    return { success: false, error: 'The model assignment is unavailable or has changed. Refresh and try again.' };
                }
            }
            const result = await dispatch();
            if (result.success && result.taskId && hasTask?.(parentSessionId, requestId)) {
                // The task is committed. Never turn an accounting failure into
                // a failed dispatch. The next snapshot repairs a missed write.
                try {
                    await store.recordOutcome(requestId, 'accepted', now());
                } catch {
                    logger.warn('[STEWARD] Assignment accepted, outcome pending reconciliation');
                }
            }
            return result;
        },
        async handle(request: StewardRpcRequest): Promise<StewardRpcResponse> {
            const allowV2 = 'stewardV2' in request && request.stewardV2 === true;
            try {
                switch (request.action) {
                    case 'get_state': {
                        if (options.hasStewardAssignment) await store.reconcileAssignments(options.hasStewardAssignment, now());
                        const state = await buildStateSnapshot(request.sessionId, allowV2);
                        return { success: true, state };
                    }
                    case 'codex_catalog': {
                        try {
                            return { success: true, codexModels: await readStewardCodexModels(options.binaries) };
                        } catch {
                            return { success: false, errorCode: 'codex-unavailable', error: 'Codex catalog unavailable' };
                        }
                    }
                    case 'update_config': {
                        if (request.patch.enabled === false || request.patch.routingChange) {
                            cancelAll();
                        }
                        const updated = await store.updateConfig(request.patch);
                        if (!updated.enabled) {
                            cancelAll();
                        }
                        const state = await buildStateSnapshot(undefined, allowV2);
                        return { success: true, state };
                    }
                    case 'set_session_mute': {
                        if (request.muted) cancelMatching({ sessionId: request.sessionId });
                        await store.setSessionMuted(request.sessionId, request.muted);
                        if (request.muted) cancelMatching({ sessionId: request.sessionId });
                        const state = await buildStateSnapshot(request.sessionId, allowV2);
                        return { success: true, state };
                    }
                    case 'advise': {
                        const res = await handleAdvise(request);
                        if (res.success && res.record) {
                            return { ...res, record: sanitizeRecordForClient(res.record, allowV2) };
                        }
                        return res;
                    }
                    case 'cancel': {
                        const cancelled = cancelMatching({
                            requestId: request.requestId,
                            sessionId: request.sessionId,
                        });
                        return { success: true, cancelled };
                    }
                    case 'record_outcome': {
                        const result = await store.recordOutcome(request.logId, request.outcome, now(), request.language);
                        return {
                            success: true,
                            revision: result.revision,
                            record: sanitizeRecordForClient(result.record, allowV2),
                            stats: result.stats,
                            ...(result.memory ? { memory: result.memory } : {}),
                        };
                    }
                    case 'record_feedback': {
                        const result = await store.recordFeedback(request.logId, request.feedback, request.note, now(), request.language);
                        // Scope snapshot to the log's sessionId (or explicit request.sessionId); never return a
                        // machine-wide snapshot as if it were session-scoped when an evicted log wasn't found (Other P2-3).
                        const scopedSessionId = result.record?.sessionId ?? request.sessionId;
                        const state = scopedSessionId ? await buildStateSnapshot(scopedSessionId, allowV2) : undefined;
                        return {
                            success: true,
                            record: sanitizeRecordForClient(result.record, allowV2),
                            ...(result.memory ? { memory: result.memory } : {}),
                            ...(state ? { state } : {}),
                        };
                    }
                    case 'upsert_memory': {
                        const memory = await store.upsertMemory(request, now());
                        const state = await buildStateSnapshot(undefined, allowV2);
                        return { success: true, memory, state };
                    }
                    case 'toggle_memory_state': {
                        const memory = await store.toggleMemoryState(request.id, request.state, now());
                        const state = await buildStateSnapshot(undefined, allowV2);
                        return { success: true, ...(memory ? { memory } : {}), state };
                    }
                    case 'delete_memory': {
                        await store.deleteMemory(request.id);
                        const state = await buildStateSnapshot(undefined, allowV2);
                        return { success: true, state };
                    }
                    case 'set_session_auto_advance': {
                        if (!autoAdvance) {
                            return { success: false, errorCode: 'unsupported', error: 'Auto-advance is not enabled on this daemon' };
                        }
                        if (request.enabled) {
                            cancelMatching({ sessionId: request.sessionId });
                        }
                        const res = await autoAdvance.setSessionEnabled({
                            sessionId: request.sessionId,
                            enabled: request.enabled,
                            language: request.language,
                        });
                        if (!res.ok) {
                            return { success: false, error: res.error };
                        }
                        const state = await buildStateSnapshot(request.sessionId, allowV2);
                        return { success: true, autoAdvance: res.status, state };
                    }
                    case 'cancel_auto_advance_pending': {
                        if (!autoAdvance) {
                            return { success: false, errorCode: 'unsupported', error: 'Auto-advance is not enabled on this daemon' };
                        }
                        const status = await autoAdvance.cancelPending({
                            sessionId: request.sessionId,
                            decisionId: request.decisionId,
                        });
                        const state = await buildStateSnapshot(request.sessionId, allowV2);
                        return { success: true, autoAdvance: status, state };
                    }
                    case 'send_auto_advance_now': {
                        if (!autoAdvance) {
                            return { success: false, errorCode: 'unsupported', error: 'Auto-advance is not enabled on this daemon' };
                        }
                        const status = await autoAdvance.sendPendingNow({
                            sessionId: request.sessionId,
                            decisionId: request.decisionId,
                        });
                        const state = await buildStateSnapshot(request.sessionId, allowV2);
                        return { success: true, autoAdvance: status, state };
                    }
                }
            } catch (error) {
                if (error instanceof StewardStoreError) {
                    return {
                        success: false,
                        error: error.message,
                        errorCode: error.errorCode,
                    };
                }
                return {
                    success: false,
                    error: 'Steward persistence or internal error',
                    errorCode: 'persistence-failed',
                };
            }
        },
        getConfig(): Promise<StewardConfig> {
            return store.getConfig();
        },
        getExecutor(): StewardJudgeExecutor {
            return executor;
        },
        setAutoAdvance(coordinator: StewardAutoAdvanceCoordinator | undefined): void {
            autoAdvance = coordinator;
        },
        async dispose(): Promise<void> {
            disposed = true;
            cancelAll();
            await autoAdvance?.dispose();
            await executor.dispose?.();
        },
    };
}
