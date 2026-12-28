import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
    SESSION_AUTO_RESUME_BACKOFF_MS,
    SESSION_AUTO_RESUME_CONTINUE_PROMPT,
    SessionAutoResumeConfigSchema,
    SessionAutoResumeConfigWriteRequestSchema,
    type SessionAutoResumeConfig,
    type SessionAutoResumeConfigWriteRequest,
    type SessionAutoResumeStatus,
    type SessionTurnCompletedNotification,
    type SessionTurnFailedNotification,
    classifyAutoResumeError,
    canResumeAntigravity,
} from '@slopus/happy-wire';
import type { AgentState, Metadata } from '@/api/types';
import type { SpawnSessionResult } from '@/modules/common/registerCommonHandlers';
import { logger } from '@/ui/logger';
import type { TrackedSession } from './types';

const CONTROL_AUTH_PREFIX = 'PawsAutoResume ';
const CONTROL_PROOF_DOMAIN = 'paws-session-auto-resume:v1';
const HOUR_MS = 60 * 60 * 1000;
const EXPLICIT_STOP_TTL_MS = 120_000;
const FAILURE_HINT_TTL_MS = 120_000;
const MAX_HANDLED_TURN_KEYS = 20;
const MAX_TRACKED_SESSIONS = 200;
const MAX_ACTIVE_STATUS_ENTRIES = 20;
const LIVE_STATUS_TTL_MS = 6 * HOUR_MS;

export function sessionAutoResumeControlProof(token: string): string {
    return createHmac('sha256', token).update(CONTROL_PROOF_DOMAIN).digest('base64url');
}

export function verifySessionAutoResumeControlProof(token: string, authorization: string | undefined): boolean {
    if (!authorization || !authorization.startsWith(CONTROL_AUTH_PREFIX)) return false;
    const provided = authorization.slice(CONTROL_AUTH_PREFIX.length).trim();
    if (!provided) return false;
    const expected = sessionAutoResumeControlProof(token);
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
}

interface PersistedSessionResumeRecord {
    consecutiveAttempts: number;
    hourlyAttempts: number[];
    handledTurnKeys: string[];
    lastErrorCode?: string;
    updatedAt: number;
}

interface PersistedAutoResumeState {
    version: 1;
    config: SessionAutoResumeConfig;
    sessions: Record<string, PersistedSessionResumeRecord>;
}

interface PendingAutoResume {
    sessionId: string;
    turnKey: string;
    turnId?: string;
    turnUpdatedAt: number;
    snapshotSeq: number;
    exitedPid?: number;
    attempt: number;
    maxAttempts: number;
    errorCode?: string;
    reason?: string;
    timer: ReturnType<typeof setTimeout>;
}

interface FailureHint {
    turnKey: string;
    turnId?: string;
    turnUpdatedAt: number;
    workerPid: number;
    retryable: boolean;
    errorCode?: string;
    reason?: string;
    at: number;
}

export interface AutoResumeServerSnapshot {
    metadata: Metadata;
    seq: number;
    metadataVersion: number;
    active: boolean;
    agentState: AgentState | null;
    agentStateVersion?: number;
}

export interface SessionAutoResumeCoordinatorOptions {
    stateFilePath: string;
    machineId: string;
    backoffMs?: readonly number[];
    now?: () => number;
    findSession: (sessionId: string) => TrackedSession | undefined;
    isLinkedChild?: (sessionId: string) => boolean;
    isWorkerAlive: (sessionId: string) => boolean;
    fetchSnapshot: (sessionId: string, tracked: TrackedSession) => Promise<AutoResumeServerSnapshot | null>;
    hasNewHumanMessageAfterSeq?: (sessionId: string, tracked: TrackedSession, afterSeq: number) => Promise<boolean>;
    resumeSession: (
        sessionId: string,
        options: { expectedFailedTurn: { turnId?: string; updatedAt: number }; expectedWorkerPid?: number },
    ) => Promise<SpawnSessionResult & { superseded?: boolean }>;
    deliverContinueMessage: (input: {
        sessionId: string;
        localId: string;
        text: string;
        displayText: string;
    }) => Promise<void>;
    onStatusMapChange?: (statuses: Record<string, SessionAutoResumeStatus>) => void | Promise<void>;
    onAlertPush?: (input: {
        sessionId: string;
        metadata: Metadata;
        state: 'exhausted' | 'skipped';
        attempt: number;
        maxAttempts: number;
        errorCode?: string;
        reason?: string;
    }) => void | Promise<void>;
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeSessionKey(sessionId: string): boolean {
    return typeof sessionId === 'string' && sessionId.length > 0 && !UNSAFE_OBJECT_KEYS.has(sessionId);
}

function makeTurnKey(turn: { turnId?: string; updatedAt: number }): string {
    return `${turn.turnId ?? ''}:${turn.updatedAt}`;
}

function canResumeDeadWorker(metadata: Metadata): boolean {
    if (metadata.flavor === 'antigravity') return canResumeAntigravity(metadata);
    if (metadata.flavor === 'codex' || Boolean(metadata.codexThreadId)) return true;
    if ((metadata.flavor === 'claude' || Boolean(metadata.claudeSessionId)) && Boolean(metadata.claudeSessionId)) return true;
    return false;
}

function isEligibleSessionMetadata(
    metadata: Metadata | null | undefined,
    machineId: string,
    isLinkedChild: boolean,
): metadata is Metadata {
    if (!metadata) return false;
    if (isLinkedChild) return false;
    if (metadata.machineId && metadata.machineId !== machineId) return false;
    if (metadata.delegatedTask || metadata.linkedChildSession) return false;
    if (metadata.application || metadata.sandbox?.enabled) return false;
    if (metadata.lifecycleState === 'archived' || metadata.lifecycleState === 'archiveRequested') return false;
    if (metadata.conversationSwitch || metadata.conversationDeletePlan) return false;
    return true;
}

export function createSessionAutoResumeCoordinator(options: SessionAutoResumeCoordinatorOptions) {
    const now = options.now ?? Date.now;
    const backoffMs = options.backoffMs && options.backoffMs.length > 0
        ? options.backoffMs
        : SESSION_AUTO_RESUME_BACKOFF_MS;

    let state: PersistedAutoResumeState = {
        version: 1,
        config: SessionAutoResumeConfigSchema.parse({}),
        sessions: Object.create(null) as Record<string, PersistedSessionResumeRecord>,
    };
    let persistChain: Promise<void> = Promise.resolve();
    let persistSeq = 0;
    let disposed = false;

    const pendingBySession = new Map<string, PendingAutoResume>();
    const activeStatuses = new Map<string, SessionAutoResumeStatus>();
    const failureHints = new Map<string, FailureHint>();
    const suppressedPids = new Map<number, number>();
    const suppressedSessions = new Map<string, number>();
    const sessionChains = new Map<string, Promise<void>>();

    function enqueueForSession(sessionId: string, fn: () => Promise<void>): Promise<void> {
        const prev = sessionChains.get(sessionId) ?? Promise.resolve();
        const next = prev
            .catch(() => {})
            .then(fn)
            .finally(() => {
                if (sessionChains.get(sessionId) === next) {
                    sessionChains.delete(sessionId);
                }
            });
        sessionChains.set(sessionId, next);
        return next;
    }

    function isAuthorizedWorkerForSession(sessionId: string, workerPid: number): boolean {
        const tracked = options.findSession(sessionId);
        if (!tracked) return false;
        if (tracked.pid > 0 && tracked.pid === workerPid) return true;
        if (tracked.happySessionMetadataFromLocalWebhook?.hostPid === workerPid) return true;
        return false;
    }

    function pruneTemporaryMaps(ts: number): void {
        for (const [pid, at] of suppressedPids) {
            if (ts - at > EXPLICIT_STOP_TTL_MS) suppressedPids.delete(pid);
        }
        for (const [sid, at] of suppressedSessions) {
            if (ts - at > EXPLICIT_STOP_TTL_MS) suppressedSessions.delete(sid);
        }
        for (const [sid, hint] of failureHints) {
            if (ts - hint.at > FAILURE_HINT_TTL_MS) failureHints.delete(sid);
        }
        for (const [sid, status] of activeStatuses) {
            if (ts - status.updatedAt > LIVE_STATUS_TTL_MS && !pendingBySession.has(sid)) {
                activeStatuses.delete(sid);
            }
        }
    }

    function pruneStateRecords(ts: number): void {
        const entries = Object.entries(state.sessions);
        for (const [sid, rec] of entries) {
            rec.hourlyAttempts = rec.hourlyAttempts.filter(t => ts - t < HOUR_MS);
            if (rec.handledTurnKeys.length > MAX_HANDLED_TURN_KEYS) {
                rec.handledTurnKeys = rec.handledTurnKeys.slice(-MAX_HANDLED_TURN_KEYS);
            }
            if (rec.consecutiveAttempts === 0 && rec.hourlyAttempts.length === 0 && rec.handledTurnKeys.length === 0) {
                delete state.sessions[sid];
            }
        }
        const remaining = Object.entries(state.sessions);
        if (remaining.length > MAX_TRACKED_SESSIONS) {
            remaining.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
            const nextSessions: Record<string, PersistedSessionResumeRecord> = Object.create(null);
            for (const [sid, rec] of remaining.slice(0, MAX_TRACKED_SESSIONS)) {
                if (isSafeSessionKey(sid)) nextSessions[sid] = rec;
            }
            state.sessions = nextSessions;
        }
    }

    function getRecord(sessionId: string): PersistedSessionResumeRecord | undefined {
        if (!isSafeSessionKey(sessionId)) return undefined;
        return Object.prototype.hasOwnProperty.call(state.sessions, sessionId)
            ? state.sessions[sessionId]
            : undefined;
    }

    function getOrCreateRecord(sessionId: string, ts: number): PersistedSessionResumeRecord {
        let rec = getRecord(sessionId);
        if (!rec) {
            rec = {
                consecutiveAttempts: 0,
                hourlyAttempts: [],
                handledTurnKeys: [],
                updatedAt: ts,
            };
            if (isSafeSessionKey(sessionId)) {
                state.sessions[sessionId] = rec;
            }
        }
        rec.hourlyAttempts = rec.hourlyAttempts.filter(t => ts - t < HOUR_MS);
        return rec;
    }

    function persistState(): Promise<void> {
        const snapshot = JSON.stringify(state, null, 2) + '\n';
        persistChain = persistChain
            .catch(() => {})
            .then(async () => {
                await mkdir(dirname(options.stateFilePath), { recursive: true, mode: 0o700 });
                const tmp = `${options.stateFilePath}.${process.pid}.${++persistSeq}.tmp`;
                await writeFile(tmp, snapshot, { encoding: 'utf8', mode: 0o600 });
                await rename(tmp, options.stateFilePath);
            })
            .catch(error => {
                logger.debug('[AUTO RESUME] Failed to persist state:', error);
            });
        return persistChain;
    }

    function getActiveStatuses(): Record<string, SessionAutoResumeStatus> {
        const sorted = Array.from(activeStatuses.entries())
            .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
            .slice(0, MAX_ACTIVE_STATUS_ENTRIES);
        return Object.fromEntries(sorted);
    }

    async function publishStatus(sessionId: string, status: SessionAutoResumeStatus | null): Promise<void> {
        if (status) {
            activeStatuses.set(sessionId, status);
        } else {
            activeStatuses.delete(sessionId);
        }
        pruneTemporaryMaps(now());
        if (options.onStatusMapChange) {
            try {
                await options.onStatusMapChange(getActiveStatuses());
            } catch (error) {
                logger.debug('[AUTO RESUME] Failed to publish status map:', error);
            }
        }
    }

    function cancelPending(sessionId: string): boolean {
        const pending = pendingBySession.get(sessionId);
        if (!pending) return false;
        clearTimeout(pending.timer);
        pendingBySession.delete(sessionId);
        return true;
    }

    function markHandled(rec: PersistedSessionResumeRecord, turnKey: string): void {
        if (!rec.handledTurnKeys.includes(turnKey)) {
            rec.handledTurnKeys.push(turnKey);
            if (rec.handledTurnKeys.length > MAX_HANDLED_TURN_KEYS) {
                rec.handledTurnKeys = rec.handledTurnKeys.slice(-MAX_HANDLED_TURN_KEYS);
            }
        }
    }

    async function load(): Promise<void> {
        try {
            const raw = await readFile(options.stateFilePath, 'utf8');
            const parsed = JSON.parse(raw) as Partial<PersistedAutoResumeState>;
            const cfg = SessionAutoResumeConfigSchema.safeParse(parsed.config ?? {});
            const sessions: Record<string, PersistedSessionResumeRecord> = Object.create(null);
            if (parsed.sessions && typeof parsed.sessions === 'object') {
                for (const [sid, val] of Object.entries(parsed.sessions)) {
                    if (!isSafeSessionKey(sid) || !val || typeof val !== 'object') continue;
                    sessions[sid] = {
                        consecutiveAttempts: Number.isInteger(val.consecutiveAttempts) && val.consecutiveAttempts >= 0
                            ? val.consecutiveAttempts
                            : 0,
                        hourlyAttempts: Array.isArray(val.hourlyAttempts)
                            ? val.hourlyAttempts.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
                            : [],
                        handledTurnKeys: Array.isArray(val.handledTurnKeys)
                            ? val.handledTurnKeys.filter((s): s is string => typeof s === 'string' && s.length > 0).slice(-MAX_HANDLED_TURN_KEYS)
                            : [],
                        ...(typeof val.lastErrorCode === 'string' ? { lastErrorCode: val.lastErrorCode } : {}),
                        updatedAt: typeof val.updatedAt === 'number' && Number.isFinite(val.updatedAt) ? val.updatedAt : now(),
                    };
                }
            }
            state = {
                version: 1,
                config: cfg.success ? cfg.data : SessionAutoResumeConfigSchema.parse({}),
                sessions,
            };
            pruneStateRecords(now());
        } catch (error) {
            const code = (error as NodeJS.ErrnoException)?.code;
            if (code !== 'ENOENT') {
                logger.debug('[AUTO RESUME] Failed to load persisted state, using defaults:', code);
            }
        }
    }

    function getConfig(): SessionAutoResumeConfig {
        return { ...state.config };
    }

    async function updateConfig(rawPatch: SessionAutoResumeConfigWriteRequest): Promise<SessionAutoResumeConfig> {
        const patch = SessionAutoResumeConfigWriteRequestSchema.parse(rawPatch);
        state.config = SessionAutoResumeConfigSchema.parse({
            ...state.config,
            ...patch,
        });
        if (!state.config.enabled) {
            for (const sid of Array.from(pendingBySession.keys())) {
                cancelPending(sid);
                await publishStatus(sid, null);
            }
        }
        await persistState();
        return getConfig();
    }

    function markExplicitStop(input: { sessionId?: string; pid?: number }): void {
        const ts = now();
        pruneTemporaryMaps(ts);
        if (typeof input.pid === 'number' && input.pid > 0) {
            suppressedPids.set(input.pid, ts);
        }
        if (input.sessionId) {
            suppressedSessions.set(input.sessionId, ts);
            if (cancelPending(input.sessionId)) {
                void publishStatus(input.sessionId, null);
            }
        }
    }

    function recordFailureHint(input: SessionTurnFailedNotification): FailureHint | null {
        if (disposed || !isSafeSessionKey(input.sessionId)) return null;
        if (!isAuthorizedWorkerForSession(input.sessionId, input.workerPid)) return null;
        const ts = now();
        const turnKey = makeTurnKey({ turnId: input.turnId, updatedAt: input.updatedAt });
        const hint: FailureHint = {
            turnKey,
            ...(input.turnId ? { turnId: input.turnId } : {}),
            turnUpdatedAt: input.updatedAt,
            workerPid: input.workerPid,
            retryable: input.retryable,
            errorCode: input.errorCode,
            reason: input.reason,
            at: ts,
        };
        failureHints.set(input.sessionId, hint);
        return hint;
    }

    function onTurnCompleted(input: SessionTurnCompletedNotification): Promise<void> {
        return enqueueForSession(input.sessionId, async () => {
            if (disposed || !isSafeSessionKey(input.sessionId)) return;
            if (!isAuthorizedWorkerForSession(input.sessionId, input.workerPid)) return;
            const ts = now();
            cancelPending(input.sessionId);
            failureHints.delete(input.sessionId);
            const rec = getRecord(input.sessionId);
            if (rec) {
                rec.consecutiveAttempts = 0;
                rec.updatedAt = ts;
                pruneStateRecords(ts);
                await persistState();
            }
            if (activeStatuses.has(input.sessionId)) {
                await publishStatus(input.sessionId, null);
            }
        });
    }

    async function hasHumanIntervention(
        sessionId: string,
        tracked: TrackedSession,
        snapshotSeq: number,
        freshSeq: number,
    ): Promise<boolean> {
        if (freshSeq <= snapshotSeq) return false;
        if (!options.hasNewHumanMessageAfterSeq) return true;
        try {
            return await options.hasNewHumanMessageAfterSeq(sessionId, tracked, snapshotSeq);
        } catch {
            // Fail closed when human intervention cannot be verified.
            return true;
        }
    }

    async function executeScheduledAutoResume(pending: PendingAutoResume): Promise<void> {
        if (disposed) return;
        if (pendingBySession.get(pending.sessionId) !== pending) return;
        pendingBySession.delete(pending.sessionId);

        const ts = now();
        pruneTemporaryMaps(ts);
        if (!state.config.enabled) {
            await publishStatus(pending.sessionId, null);
            return;
        }
        if (suppressedSessions.has(pending.sessionId)) {
            await publishStatus(pending.sessionId, null);
            return;
        }

        const tracked = options.findSession(pending.sessionId);
        if (!tracked?.encryption || tracked.suppressAutoResume) {
            await publishStatus(pending.sessionId, null);
            return;
        }
        const linkedChild = Boolean(options.isLinkedChild?.(pending.sessionId));
        const fresh = await options.fetchSnapshot(pending.sessionId, tracked).catch(() => null);
        if (!fresh || !isEligibleSessionMetadata(fresh.metadata, options.machineId, linkedChild)) {
            await publishStatus(pending.sessionId, null);
            return;
        }

        // Human intervention (a newer role:'user' message) cancels immediately and resets attempts.
        // Trailing worker events (turn-end / ready / status) also increment seq and must NOT false-cancel.
        if (await hasHumanIntervention(pending.sessionId, tracked, pending.snapshotSeq, fresh.seq)) {
            const rec = getRecord(pending.sessionId);
            if (rec) {
                rec.consecutiveAttempts = 0;
                rec.updatedAt = ts;
                await persistState();
            }
            await publishStatus(pending.sessionId, null);
            return;
        }

        const freshTurn = fresh.agentState?.turnStatus;
        if (!freshTurn || freshTurn.status !== 'failed' || makeTurnKey(freshTurn) !== pending.turnKey) {
            await publishStatus(pending.sessionId, null);
            return;
        }

        if (!options.isWorkerAlive(pending.sessionId) && !canResumeDeadWorker(fresh.metadata)) {
            const rec = getOrCreateRecord(pending.sessionId, ts);
            markHandled(rec, pending.turnKey);
            rec.lastErrorCode = 'worker-resume-unsupported';
            rec.updatedAt = ts;
            await persistState();
            const skipped: SessionAutoResumeStatus = {
                state: 'skipped',
                turnKey: pending.turnKey,
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                updatedAt: ts,
                errorCode: 'worker-resume-unsupported',
                reason: 'This worker process exited and cannot be restarted in place. Switch engines or start a fresh continuation.',
                retryable: false,
            };
            await publishStatus(pending.sessionId, skipped);
            await options.onAlertPush?.({
                sessionId: pending.sessionId,
                metadata: fresh.metadata,
                state: 'skipped',
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                errorCode: skipped.errorCode,
                reason: skipped.reason,
            });
            return;
        }

        const rec = getOrCreateRecord(pending.sessionId, ts);
        if (rec.handledTurnKeys.includes(pending.turnKey)) {
            await publishStatus(pending.sessionId, null);
            return;
        }
        if (rec.consecutiveAttempts >= state.config.maxConsecutiveAttempts
            || rec.hourlyAttempts.length >= state.config.maxHourlyAttempts) {
            markHandled(rec, pending.turnKey);
            rec.updatedAt = ts;
            await persistState();
            const exhausted: SessionAutoResumeStatus = {
                state: 'exhausted',
                turnKey: pending.turnKey,
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                updatedAt: ts,
                ...(pending.errorCode ? { errorCode: pending.errorCode } : {}),
                ...(pending.reason ? { reason: pending.reason } : {}),
                retryable: true,
            };
            await publishStatus(pending.sessionId, exhausted);
            await options.onAlertPush?.({
                sessionId: pending.sessionId,
                metadata: fresh.metadata,
                state: 'exhausted',
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                errorCode: pending.errorCode,
                reason: pending.reason,
            });
            return;
        }

        // Commit attempt BEFORE external side effects so a daemon crash mid-resume never double-retries.
        markHandled(rec, pending.turnKey);
        rec.consecutiveAttempts += 1;
        rec.hourlyAttempts.push(ts);
        if (pending.errorCode) rec.lastErrorCode = pending.errorCode;
        rec.updatedAt = ts;
        pruneStateRecords(ts);
        await persistState();

        const attempt = rec.consecutiveAttempts;
        const maxAttempts = state.config.maxConsecutiveAttempts;
        await publishStatus(pending.sessionId, {
            state: 'resuming',
            turnKey: pending.turnKey,
            attempt,
            maxAttempts,
            updatedAt: ts,
            ...(pending.errorCode ? { errorCode: pending.errorCode } : {}),
            ...(pending.reason ? { reason: pending.reason } : {}),
            retryable: true,
        });

        try {
            if (!options.isWorkerAlive(pending.sessionId)) {
                const resumed = await options.resumeSession(pending.sessionId, {
                    expectedFailedTurn: { turnId: pending.turnId, updatedAt: pending.turnUpdatedAt },
                    ...(pending.exitedPid ? { expectedWorkerPid: pending.exitedPid } : {}),
                });
                if (resumed.type !== 'success') {
                    throw new Error(resumed.type === 'error' ? resumed.errorMessage : 'Session resume failed');
                }
                if (resumed.superseded) {
                    await publishStatus(pending.sessionId, null);
                    return;
                }
            }

            if (disposed || !state.config.enabled || suppressedSessions.has(pending.sessionId)) {
                await publishStatus(pending.sessionId, null);
                return;
            }

            // Re-verify the failed turn is still current and no user message arrived during
            // persistState / publishStatus / resumeSession before injecting the continue prompt.
            const latestTracked = options.findSession(pending.sessionId);
            const postCheck = latestTracked?.encryption
                ? await options.fetchSnapshot(pending.sessionId, latestTracked).catch(() => null)
                : null;
            const postTurn = postCheck?.agentState?.turnStatus;
            if (
                !postCheck
                || !latestTracked
                || !isEligibleSessionMetadata(postCheck.metadata, options.machineId, Boolean(options.isLinkedChild?.(pending.sessionId)))
                || !postTurn
                || postTurn.status !== 'failed'
                || makeTurnKey(postTurn) !== pending.turnKey
                || await hasHumanIntervention(pending.sessionId, latestTracked, pending.snapshotSeq, postCheck.seq)
            ) {
                await publishStatus(pending.sessionId, null);
                return;
            }

            const localId = `auto-resume:${pending.turnKey}`;
            const displayText = `【自动续跑 ${attempt}/${maxAttempts}】${SESSION_AUTO_RESUME_CONTINUE_PROMPT}`;
            await options.deliverContinueMessage({
                sessionId: pending.sessionId,
                localId,
                text: SESSION_AUTO_RESUME_CONTINUE_PROMPT,
                displayText,
            });
            await publishStatus(pending.sessionId, null);
        } catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            logger.debug(`[AUTO RESUME] Failed to auto-resume session ${pending.sessionId}: ${errMsg}`);
            const exhausted: SessionAutoResumeStatus = {
                state: 'exhausted',
                turnKey: pending.turnKey,
                attempt,
                maxAttempts,
                updatedAt: now(),
                errorCode: pending.errorCode ?? 'resume-failed',
                reason: errMsg.slice(0, 320),
                retryable: false,
            };
            await publishStatus(pending.sessionId, exhausted);
            await options.onAlertPush?.({
                sessionId: pending.sessionId,
                metadata: fresh.metadata,
                state: 'exhausted',
                attempt,
                maxAttempts,
                errorCode: exhausted.errorCode,
                reason: exhausted.reason,
            });
        }
    }

    async function evaluateAndSchedule(input: {
        sessionId: string;
        exitedPid?: number;
        hint?: FailureHint;
    }): Promise<void> {
        if (disposed || !state.config.enabled) return;
        const ts = now();
        pruneTemporaryMaps(ts);

        if (input.exitedPid && suppressedPids.has(input.exitedPid)) return;
        if (suppressedSessions.has(input.sessionId)) return;

        const tracked = options.findSession(input.sessionId);
        if (!tracked?.encryption || tracked.suppressAutoResume) return;

        // If a worker exited but another replacement worker is already live, do nothing.
        if (input.exitedPid && options.isWorkerAlive(input.sessionId)) return;

        let snapshot = await options.fetchSnapshot(input.sessionId, tracked).catch(() => null);
        // A worker's local /session-turn-failed IPC can arrive a few milliseconds before
        // its Socket.IO `update-state` ACK commits on the server. Allow one brief settle wait.
        if (input.hint && snapshot?.agentState?.turnStatus?.status !== 'failed') {
            await new Promise<void>(resolve => {
                const settle = setTimeout(resolve, 350);
                settle.unref?.();
            });
            if (disposed || !state.config.enabled || suppressedSessions.has(input.sessionId)) return;
            snapshot = await options.fetchSnapshot(input.sessionId, tracked).catch(() => null);
        }
        const linkedChild = Boolean(options.isLinkedChild?.(input.sessionId));
        if (!snapshot || !isEligibleSessionMetadata(snapshot.metadata, options.machineId, linkedChild)) return;

        const failedTurn = snapshot.agentState?.turnStatus;
        if (!failedTurn || failedTurn.status !== 'failed') return;

        const turnKey = makeTurnKey(failedTurn);

        // Deduplicate if onTurnFailed already scheduled recovery for this exact failed turn.
        const existingPending = pendingBySession.get(input.sessionId);
        if (existingPending && existingPending.turnKey === turnKey) {
            if (input.exitedPid && !existingPending.exitedPid) {
                existingPending.exitedPid = input.exitedPid;
            }
            return;
        }
        if (existingPending) {
            cancelPending(input.sessionId);
        }

        const rec = getOrCreateRecord(input.sessionId, ts);
        if (rec.handledTurnKeys.includes(turnKey)) return;

        const storedHint = input.hint ?? failureHints.get(input.sessionId);
        const hintMatchesTurn = Boolean(
            storedHint && (
                storedHint.turnKey === turnKey
                || (storedHint.turnId && failedTurn.turnId && storedHint.turnId === failedTurn.turnId)
                || Math.abs(storedHint.turnUpdatedAt - failedTurn.updatedAt) <= 10_000
            ),
        );
        const matchingHint = hintMatchesTurn ? storedHint : undefined;
        const classified = matchingHint
            ? {
                retryable: matchingHint.retryable,
                errorCode: matchingHint.errorCode ?? 'transient-failure',
                reason: matchingHint.reason ?? 'Turn failed unexpectedly.',
            }
            : classifyAutoResumeError(undefined);

        if (!options.isWorkerAlive(input.sessionId) && !canResumeDeadWorker(snapshot.metadata)) {
            markHandled(rec, turnKey);
            rec.lastErrorCode = 'worker-resume-unsupported';
            rec.updatedAt = ts;
            await persistState();
            const skipped: SessionAutoResumeStatus = {
                state: 'skipped',
                turnKey,
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                updatedAt: ts,
                errorCode: 'worker-resume-unsupported',
                reason: 'This worker process exited and cannot be restarted in place. Switch engines or start a fresh continuation.',
                retryable: false,
            };
            await publishStatus(input.sessionId, skipped);
            await options.onAlertPush?.({
                sessionId: input.sessionId,
                metadata: snapshot.metadata,
                state: 'skipped',
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                errorCode: skipped.errorCode,
                reason: skipped.reason,
            });
            return;
        }

        if (!classified.retryable) {
            markHandled(rec, turnKey);
            rec.lastErrorCode = classified.errorCode;
            rec.updatedAt = ts;
            await persistState();
            const skipped: SessionAutoResumeStatus = {
                state: 'skipped',
                turnKey,
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                updatedAt: ts,
                errorCode: classified.errorCode,
                reason: classified.reason,
                retryable: false,
            };
            await publishStatus(input.sessionId, skipped);
            await options.onAlertPush?.({
                sessionId: input.sessionId,
                metadata: snapshot.metadata,
                state: 'skipped',
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                errorCode: classified.errorCode,
                reason: classified.reason,
            });
            return;
        }

        if (rec.consecutiveAttempts >= state.config.maxConsecutiveAttempts
            || rec.hourlyAttempts.length >= state.config.maxHourlyAttempts) {
            markHandled(rec, turnKey);
            rec.lastErrorCode = classified.errorCode;
            rec.updatedAt = ts;
            await persistState();
            const exhausted: SessionAutoResumeStatus = {
                state: 'exhausted',
                turnKey,
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                updatedAt: ts,
                errorCode: classified.errorCode,
                reason: classified.reason,
                retryable: true,
            };
            await publishStatus(input.sessionId, exhausted);
            await options.onAlertPush?.({
                sessionId: input.sessionId,
                metadata: snapshot.metadata,
                state: 'exhausted',
                attempt: rec.consecutiveAttempts,
                maxAttempts: state.config.maxConsecutiveAttempts,
                errorCode: classified.errorCode,
                reason: classified.reason,
            });
            return;
        }

        const nextAttempt = rec.consecutiveAttempts + 1;
        const delayMs = backoffMs[Math.min(rec.consecutiveAttempts, backoffMs.length - 1)] ?? 45_000;
        const nextAttemptAt = ts + delayMs;

        const pending: PendingAutoResume = {
            sessionId: input.sessionId,
            turnKey,
            turnId: failedTurn.turnId,
            turnUpdatedAt: failedTurn.updatedAt,
            snapshotSeq: snapshot.seq,
            ...(input.exitedPid ? { exitedPid: input.exitedPid } : {}),
            attempt: nextAttempt,
            maxAttempts: state.config.maxConsecutiveAttempts,
            errorCode: classified.errorCode,
            reason: classified.reason,
            timer: setTimeout(() => {
                void enqueueForSession(pending.sessionId, () => executeScheduledAutoResume(pending));
            }, delayMs),
        };
        pending.timer.unref?.();
        pendingBySession.set(input.sessionId, pending);

        await publishStatus(input.sessionId, {
            state: 'scheduled',
            turnKey,
            attempt: nextAttempt,
            maxAttempts: state.config.maxConsecutiveAttempts,
            updatedAt: ts,
            nextAttemptAt,
            errorCode: classified.errorCode,
            reason: classified.reason,
            retryable: true,
        });
    }

    function onTurnFailed(input: SessionTurnFailedNotification): Promise<void> {
        const hint = recordFailureHint(input);
        if (!hint) return Promise.resolve();
        return enqueueForSession(input.sessionId, async () => {
            if (disposed) return;
            await evaluateAndSchedule({
                sessionId: input.sessionId,
                hint,
            });
        });
    }

    function onWorkerExited(input: { sessionId: string; pid: number }): Promise<void> {
        return enqueueForSession(input.sessionId, async () => {
            if (disposed || !isSafeSessionKey(input.sessionId)) return;
            await evaluateAndSchedule({
                sessionId: input.sessionId,
                exitedPid: input.pid,
            });
        });
    }

    async function flush(): Promise<void> {
        while (sessionChains.size > 0) {
            await Promise.allSettled(Array.from(sessionChains.values()));
        }
        await persistChain;
    }

    function dispose(): void {
        disposed = true;
        for (const pending of pendingBySession.values()) {
            clearTimeout(pending.timer);
        }
        pendingBySession.clear();
    }

    return {
        load,
        getConfig,
        updateConfig,
        getActiveStatuses,
        markExplicitStop,
        recordFailureHint,
        onTurnCompleted,
        onTurnFailed,
        onWorkerExited,
        flush,
        dispose,
    };
}

export type SessionAutoResumeCoordinator = ReturnType<typeof createSessionAutoResumeCoordinator>;
