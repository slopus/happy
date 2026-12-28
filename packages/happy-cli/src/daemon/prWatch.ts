import { execFile, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import {
    PR_WATCH_COALESCE_MS,
    canResumeAntigravity,
    PR_WATCH_DEBOUNCE_MS,
    PR_WATCH_DEFAULT_MAX_FIX_ROUNDS,
    PR_WATCH_MAX_CONCURRENT_WATCHES,
    PrWatchBindRequestSchema,
    PrWatchMcpRequestSchema,
    PrWatchMergeRequestSchema,
    PrWatchRefreshRequestSchema,
    PrWatchSnapshotSchema,
    PrWatchUnbindRequestSchema,
    frameUntrustedPrCiLog,
    normalizePrCiLogForFingerprint,
    parseGithubPrUrl,
    summarizeStatusCheckRollup,
    type PrWatchActionResponse,
    type PrWatchCheckSummary,
    type PrWatchFailedCheck,
    type PrWatchMcpRequest,
    type PrWatchMergeable,
    type PrWatchMode,
    type PrWatchSnapshot,
    type PrWatchStateValue,
} from '@slopus/happy-wire';
import type { AgentState, Metadata } from '@/api/types';
import type { SpawnSessionResult } from '@/modules/common/registerCommonHandlers';
import { logger } from '@/ui/logger';
import type { TrackedSession } from './types';

const execFileAsync = promisify(execFile);

const CONTROL_AUTH_PREFIX = 'PawsPrWatch ';
const HEX_SHA256_RE = /^[a-f0-9]{64}$/;
const SAFE_GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const PR_EVENT_TYPES = [
    'com.github.pull_request.check_suite.status.changed.v1',
    'com.github.pull_request.head.changed.v1',
    'com.github.pull_request.merge_conflict.v1',
    'com.github.pull_request.state.changed.v1',
].join(',');
const RECONNECT_BACKOFF_MS = [15_000, 45_000, 120_000] as const;
const STREAM_STABLE_RESET_MS = 10_000;
const TURN_COMPLETE_SETTLE_MS = 350;
const MAX_HANDLED_SHAS = 20;
const MAX_PERSISTED_RECORDS = 50;
const EXPLICIT_STOP_TTL_MS = 120_000;
const MAX_LOG_RUNS_PER_FIX = 2;
const GH_EXEC_TIMEOUT_MS = 30_000;
const GH_MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface PrWatchSessionAuth {
    encryptionKey: Uint8Array;
    encryptionVariant: 'legacy' | 'dataKey';
    /** Daemon-RAM-only per-session 32-byte hex secret; REQUIRED for legacy sessions. */
    controlSecret?: string;
    /** Delegated child, steward bot, or non-live sessions are rejected. */
    ineligible?: boolean;
    /** Active automated/scheduled turn inside the session cannot bind/unbind via MCP. */
    scheduledTurnActive?: boolean;
}

/**
 * Per-session HMAC control proof (mirrors delegationBatchControlProof).
 * Prevents any sibling, delegated child, sandboxed, or scheduled session from
 * impersonating a victim primary session on 127.0.0.1 `/pr-watch`.
 */
export function prWatchSessionControlProof(input: {
    token: string;
    sessionId: string;
    encryptionVariant: 'legacy' | 'dataKey';
    sessionEncryptionKey?: Uint8Array;
    controlSecret?: string;
}): string | undefined {
    let principalMaterial: Buffer;
    if (input.encryptionVariant === 'legacy') {
        if (!input.controlSecret || !HEX_SHA256_RE.test(input.controlSecret)) {
            return undefined;
        }
        principalMaterial = Buffer.from(input.controlSecret, 'hex');
    } else {
        if (!input.sessionEncryptionKey || input.sessionEncryptionKey.length === 0) {
            return undefined;
        }
        principalMaterial = Buffer.from(input.sessionEncryptionKey);
    }

    return createHmac(
        'sha256',
        Buffer.concat([
            Buffer.from(input.token, 'utf8'),
            Buffer.from([0]),
            Buffer.from(input.encryptionVariant, 'utf8'),
            Buffer.from([0]),
            principalMaterial,
        ]),
    )
        .update(`paws-pr-watch-v2:${input.sessionId}`)
        .digest('hex');
}

export function createPrWatchControlHandler(options: {
    token: string;
    resolveSessionAuth: (sessionId: string) => PrWatchSessionAuth | null;
    handle: (request: PrWatchMcpRequest) => Promise<PrWatchActionResponse>;
}) {
    return async (
        authorization: string | undefined,
        body: unknown,
    ): Promise<{ status: number; result: PrWatchActionResponse }> => {
        if (!authorization || !authorization.startsWith(CONTROL_AUTH_PREFIX)) {
            return { status: 401, result: { success: false, error: 'PR Watch authentication failed' } };
        }
        const providedHex = authorization.slice(CONTROL_AUTH_PREFIX.length);
        if (!HEX_SHA256_RE.test(providedHex)) {
            return { status: 401, result: { success: false, error: 'PR Watch authentication failed' } };
        }

        const parsed = PrWatchMcpRequestSchema.safeParse(body);
        if (!parsed.success) {
            return { status: 400, result: { success: false, error: 'Invalid PR Watch request payload' } };
        }

        const sessionAuth = options.resolveSessionAuth(parsed.data.sessionId);
        if (!sessionAuth || sessionAuth.ineligible) {
            return {
                status: 401,
                result: { success: false, error: 'PR Watch caller session is not authorized on this daemon' },
            };
        }
        if (sessionAuth.scheduledTurnActive && parsed.data.action !== 'status') {
            return {
                status: 403,
                result: { success: false, error: 'PR Watch bind/unbind actions are disabled during automated or webhook runs' },
            };
        }

        const expectedProof = prWatchSessionControlProof({
            token: options.token,
            sessionId: parsed.data.sessionId,
            encryptionVariant: sessionAuth.encryptionVariant,
            sessionEncryptionKey: sessionAuth.encryptionKey,
            controlSecret: sessionAuth.controlSecret,
        });
        if (!expectedProof) {
            return {
                status: 401,
                result: {
                    success: false,
                    error: sessionAuth.encryptionVariant === 'legacy'
                        ? 'Legacy session requires a daemon-spawned or reconnected session (or dataKey encryption) to authorize watch_pr'
                        : 'PR Watch session principal secret is unavailable',
                },
            };
        }

        const expected = Buffer.from(CONTROL_AUTH_PREFIX + expectedProof);
        const measured = Buffer.from(authorization);
        if (measured.length !== expected.length || !timingSafeEqual(measured, expected)) {
            return { status: 401, result: { success: false, error: 'PR Watch authentication failed' } };
        }

        return { status: 200, result: await options.handle(parsed.data) };
    };
}

export interface PrWatchGithubView {
    prState: 'OPEN' | 'MERGED' | 'CLOSED';
    isDraft: boolean;
    mergeable: PrWatchMergeable;
    headSha: string;
    baseRef: string;
    title: string;
    url: string;
    checks: PrWatchCheckSummary;
    failedChecks: PrWatchFailedCheck[];
    mergeCommitOid?: string;
}

export interface PrWatchEventStreamHandle {
    close: () => void;
}

export interface PrWatchEventStreamCallbacks {
    onAttached: () => void;
    onEvent: (eventType?: string) => void;
    onExit: (code: number | null, signal: NodeJS.Signals | null, stderr: string) => void;
}

export interface PrWatchGithubDriver {
    viewPr: (repo: string, prNumber: number) => Promise<PrWatchGithubView>;
    fetchFailedRunLog: (repo: string, runId: string) => Promise<string>;
    createSubscription: (prUrl: string) => Promise<{ supported: true; subscriptionId: string } | { supported: false; reason: string }>;
    deleteSubscription: (subscriptionId: string) => Promise<void>;
    openEventStream: (input: { prUrl: string; subscriptionId?: string }, callbacks: PrWatchEventStreamCallbacks) => PrWatchEventStreamHandle;
    mergePr: (input: {
        repo: string;
        prNumber: number;
        expectedHeadSha: string;
        commitSubject: string;
        commitBody?: string;
    }) => Promise<{ mergeCommitOid?: string }>;
}

export interface PrWatchServerSnapshot {
    metadata: Metadata;
    seq: number;
    metadataVersion: number;
    active: boolean;
    agentState: AgentState | null;
    agentStateVersion?: number;
}

export interface PrWatchAlertPush {
    sessionId: string;
    metadata: Metadata;
    snapshot: PrWatchSnapshot;
    kind: 'ready_to_merge' | 'conflict' | 'exhausted' | 'ci_failed_watch_only';
}

export interface PrWatchCoordinatorOptions {
    stateFilePath: string;
    machineId: string;
    driver?: PrWatchGithubDriver;
    now?: () => number;
    coalesceMs?: number;
    debounceMs?: number;
    reconnectBackoffMs?: readonly number[];
    stableResetMs?: number;
    turnCompleteSettleMs?: number;
    maxConcurrentWatches?: number;
    findSession: (sessionId: string) => TrackedSession | undefined;
    isLinkedChild?: (sessionId: string) => boolean;
    isWorkerAlive: (sessionId: string) => boolean;
    fetchSnapshot: (sessionId: string, tracked: TrackedSession) => Promise<PrWatchServerSnapshot | null>;
    hasNewHumanMessageAfterSeq?: (sessionId: string, tracked: TrackedSession, afterSeq: number) => Promise<boolean>;
    resumeSession: (sessionId: string) => Promise<SpawnSessionResult & { superseded?: boolean }>;
    deliverSessionMessage: (input: {
        sessionId: string;
        localId: string;
        text: string;
        displayText: string;
    }) => Promise<void>;
    onStatusMapChange?: (watches: Record<string, PrWatchSnapshot>) => void | Promise<void>;
    onAlertPush?: (input: PrWatchAlertPush) => void | Promise<void>;
}

interface PersistedPrWatchRecord {
    sessionId: string;
    repo: string;
    prNumber: number;
    prUrl: string;
    title: string;
    headSha: string;
    baseRef: string;
    isDraft: boolean;
    mergeable: PrWatchMergeable;
    state: PrWatchStateValue;
    watchMode: PrWatchMode;
    checks: PrWatchCheckSummary;
    failedChecks: PrWatchFailedCheck[];
    fixRound: number;
    maxFixRounds: number;
    autoFixCi: boolean;
    lastErrorFingerprint?: string;
    lastErrorSummary?: string;
    mergeCommitOid?: string;
    subscriptionId?: string;
    handledHeadShas: string[];
    handledConflictShas: string[];
    notifiedReadyHeadSha?: string;
    notifiedAlertKey?: string;
    pendingFixHeadSha?: string;
    pendingFixKind?: 'ci' | 'conflict';
    pendingFixFailedChecks?: PrWatchFailedCheck[];
    baselineSeq?: number;
    updatedAt: number;
}

interface PersistedPrWatchState {
    version: 1;
    watches: Record<string, PersistedPrWatchRecord>;
}

interface ActiveStreamRuntime {
    handle: PrWatchEventStreamHandle;
    prUrl: string;
    subscriptionId?: string;
    reconnectAttempts: number;
    closedIntentionally: boolean;
    stableTimer?: ReturnType<typeof setTimeout>;
}

interface PendingCoalesceRuntime {
    headSha: string;
    kind: 'ci' | 'conflict';
    timer: ReturnType<typeof setTimeout>;
}

function isSafeSessionKey(sessionId: string): boolean {
    return typeof sessionId === 'string' && sessionId.length > 0 && !UNSAFE_OBJECT_KEYS.has(sessionId);
}

function isTerminalState(state: PrWatchStateValue): boolean {
    return state === 'merged' || state === 'closed';
}

function sanitizeGitRefName(raw: string | undefined): string {
    const trimmed = (raw ?? '').trim();
    if (!trimmed || trimmed.includes('..') || !SAFE_GIT_REF_RE.test(trimmed)) {
        return 'main';
    }
    return trimmed;
}

function canResumeDeadWorker(metadata: Metadata): boolean {
    if (metadata.flavor === 'antigravity') return canResumeAntigravity(metadata);
    if (metadata.flavor === 'codex' || Boolean(metadata.codexThreadId)) return true;
    if ((metadata.flavor === 'claude' || Boolean(metadata.claudeSessionId)) && Boolean(metadata.claudeSessionId)) return true;
    return false;
}

function isEligibleSessionMetadata(
    sessionId: string,
    metadata: Metadata | null | undefined,
    machineId: string,
    isLinkedChild: boolean,
): metadata is Metadata {
    if (!metadata) return false;
    if (isLinkedChild) return false;
    if (metadata.machineId && metadata.machineId !== machineId) return false;
    if (metadata.delegatedTask || metadata.linkedChildSession) return false;
    if (metadata.stewardBot) return false;
    if (metadata.application || metadata.sandbox?.enabled) return false;
    if (metadata.lifecycleState === 'archived' || metadata.lifecycleState === 'archiveRequested') return false;
    if (metadata.conversationSwitch || metadata.conversationDeletePlan) return false;
    if (metadata.conversationActiveSessionId && metadata.conversationActiveSessionId !== sessionId) return false;
    return true;
}

function isSessionBusy(agentState: AgentState | null | undefined): boolean {
    if (!agentState) return false;
    if (agentState.turnStatus?.status === 'running') return true;
    if (agentState.claudeThinking === true) return true;
    if (agentState.requests && Object.keys(agentState.requests).length > 0) return true;
    if (typeof agentState.queuedMessages === 'number' && agentState.queuedMessages > 0) return true;
    return false;
}

function parseMergeable(value: unknown): PrWatchMergeable {
    if (value === 'MERGEABLE' || value === 'CONFLICTING' || value === 'UNKNOWN') return value;
    return 'UNKNOWN';
}

function parsePrState(value: unknown): 'OPEN' | 'MERGED' | 'CLOSED' {
    if (value === 'MERGED') return 'MERGED';
    if (value === 'CLOSED') return 'CLOSED';
    return 'OPEN';
}

function isAllChecksGreen(view: PrWatchGithubView): boolean {
    return view.prState === 'OPEN'
        && !view.isDraft
        && view.mergeable === 'MERGEABLE'
        && view.checks.total > 0
        && view.checks.passed > 0
        && view.checks.failed === 0
        && view.checks.pending === 0
        && view.checks.cancelled === 0;
}

function isUnsupportedEventError(message: string): boolean {
    const lower = message.toLowerCase();
    return lower.includes('unknown command')
        || lower.includes('not available')
        || lower.includes('not enabled')
        || lower.includes('preview')
        || lower.includes('github enterprise')
        || lower.includes('http 404')
        || lower.includes('http 403')
        || lower.includes('not found');
}

const STREAM_STDERR_ATTACH_RE = /\b(listening|attached|subscribed)\b/i;
const STREAM_STDERR_ERROR_RE = /\b(error|fail(?:ed|ure)?|refused|reset|unable|denied|unauthorized|forbidden|timeout|timed out|closed|disconnect(?:ed)?|unknown)\b/i;

export function isPositiveStreamAttachStderr(text: string): boolean {
    return STREAM_STDERR_ATTACH_RE.test(text) && !STREAM_STDERR_ERROR_RE.test(text);
}

export function createGhCliPrWatchDriver(): PrWatchGithubDriver {
    return {
        async viewPr(repo: string, prNumber: number): Promise<PrWatchGithubView> {
            const { stdout } = await execFileAsync('gh', [
                'pr',
                'view',
                String(prNumber),
                `--repo=${repo}`,
                '--json',
                'state,isDraft,mergeable,headRefOid,baseRefName,title,url,statusCheckRollup,mergeCommit',
            ], {
                timeout: GH_EXEC_TIMEOUT_MS,
                maxBuffer: GH_MAX_BUFFER_BYTES,
                env: process.env,
            });
            const data = JSON.parse(stdout) as Record<string, unknown>;
            const { checks, failedChecks } = summarizeStatusCheckRollup(data.statusCheckRollup);
            const mergeCommit = data.mergeCommit && typeof data.mergeCommit === 'object'
                ? (data.mergeCommit as { oid?: unknown }).oid
                : undefined;
            const parsedUrl = typeof data.url === 'string' ? parseGithubPrUrl(data.url) : null;
            return {
                prState: parsePrState(data.state),
                isDraft: Boolean(data.isDraft),
                mergeable: parseMergeable(data.mergeable),
                headSha: typeof data.headRefOid === 'string' ? data.headRefOid.trim() : '',
                baseRef: sanitizeGitRefName(typeof data.baseRefName === 'string' ? data.baseRefName : undefined),
                title: typeof data.title === 'string' ? data.title.trim().slice(0, 400) : '',
                url: parsedUrl ? parsedUrl.canonicalUrl : `https://github.com/${repo}/pull/${prNumber}`,
                checks,
                failedChecks,
                ...(typeof mergeCommit === 'string' && mergeCommit.trim() ? { mergeCommitOid: mergeCommit.trim() } : {}),
            };
        },

        async fetchFailedRunLog(repo: string, runId: string): Promise<string> {
            if (!/^\d{1,30}$/.test(runId)) return '';
            try {
                const { stdout, stderr } = await execFileAsync('gh', [
                    'run',
                    'view',
                    runId,
                    `--repo=${repo}`,
                    '--log-failed',
                ], {
                    timeout: GH_EXEC_TIMEOUT_MS,
                    maxBuffer: GH_MAX_BUFFER_BYTES,
                    env: process.env,
                });
                return (stdout || stderr || '').trim();
            } catch (error) {
                const err = error as { stdout?: string; stderr?: string; message?: string };
                return (err.stdout || err.stderr || err.message || '').trim();
            }
        },

        async createSubscription(prUrl: string) {
            try {
                const { stdout } = await execFileAsync('gh', [
                    'event',
                    'subscription',
                    'create',
                    `--resource=${prUrl}`,
                    `--event=${PR_EVENT_TYPES}`,
                    '--json',
                    'id',
                ], {
                    timeout: GH_EXEC_TIMEOUT_MS,
                    maxBuffer: 256 * 1024,
                    env: process.env,
                });
                const parsed = JSON.parse(stdout) as { id?: unknown };
                if (typeof parsed.id === 'string' && parsed.id.trim()) {
                    return { supported: true as const, subscriptionId: parsed.id.trim() };
                }
                return { supported: false as const, reason: 'Subscription response did not include an id' };
            } catch (error) {
                const err = error as { stderr?: string; message?: string };
                const msg = (err.stderr || err.message || 'gh event subscription failed').trim();
                return { supported: false as const, reason: msg.slice(0, 300) };
            }
        },

        async deleteSubscription(subscriptionId: string): Promise<void> {
            const cleanId = subscriptionId.trim();
            if (!cleanId || cleanId.startsWith('-')) return;
            try {
                await execFileAsync('gh', [
                    'event',
                    'subscription',
                    'delete',
                    cleanId,
                ], {
                    timeout: 15_000,
                    maxBuffer: 128 * 1024,
                    env: process.env,
                });
            } catch (error) {
                logger.debug(`[PR WATCH] Best-effort subscription delete failed (${cleanId}):`, error);
            }
        },

        openEventStream(input, callbacks): PrWatchEventStreamHandle {
            const args = input.subscriptionId
                ? ['event', 'listen', '--follow', `--subscription=${input.subscriptionId}`]
                : ['event', 'listen', '--follow', `--resource=${input.prUrl}`, `--event=${PR_EVENT_TYPES}`];
            const child = spawn('gh', args, {
                stdio: ['ignore', 'pipe', 'pipe'],
                env: process.env,
            });
            let stdoutBuf = '';
            let stderrTail = '';
            let exited = false;

            child.stdout.on('data', (chunk: Buffer) => {
                stdoutBuf += chunk.toString('utf8');
                let idx = stdoutBuf.indexOf('\n');
                while (idx >= 0) {
                    const line = stdoutBuf.slice(0, idx).trim();
                    stdoutBuf = stdoutBuf.slice(idx + 1);
                    if (line) {
                        let eventType: string | undefined;
                        try {
                            const parsed = JSON.parse(line) as { type?: unknown };
                            if (typeof parsed.type === 'string') eventType = parsed.type;
                        } catch { /* ignore non-JSON line */ }
                        callbacks.onEvent(eventType);
                    }
                    idx = stdoutBuf.indexOf('\n');
                }
            });

            child.stderr.on('data', (chunk: Buffer) => {
                const text = chunk.toString('utf8');
                stderrTail = (stderrTail + text).slice(-2000);
                // Only trigger onAttached for explicit positive attach/listening lines, never on network errors.
                if (isPositiveStreamAttachStderr(text)) {
                    callbacks.onAttached();
                }
            });

            const finish = (code: number | null, signal: NodeJS.Signals | null, errText?: string) => {
                if (exited) return;
                exited = true;
                callbacks.onExit(code, signal, (errText ? `${stderrTail}\n${errText}` : stderrTail).trim());
            };

            child.on('error', error => finish(null, null, error.message));
            child.on('close', (code, signal) => finish(code, signal));

            return {
                close: () => {
                    if (exited) return;
                    try {
                        child.kill('SIGTERM');
                    } catch { /* already dead */ }
                },
            };
        },

        async mergePr(input): Promise<{ mergeCommitOid?: string }> {
            const args = [
                'pr',
                'merge',
                String(input.prNumber),
                `--repo=${input.repo}`,
                '--squash',
                `--match-head-commit=${input.expectedHeadSha}`,
                `--subject=${input.commitSubject}`,
                `--body=${input.commitBody?.trim() ?? ''}`,
            ];
            await execFileAsync('gh', args, {
                timeout: GH_EXEC_TIMEOUT_MS,
                maxBuffer: GH_MAX_BUFFER_BYTES,
                env: process.env,
            });
            try {
                const { stdout } = await execFileAsync('gh', [
                    'pr',
                    'view',
                    String(input.prNumber),
                    `--repo=${input.repo}`,
                    '--json',
                    'mergeCommit',
                ], {
                    timeout: 15_000,
                    maxBuffer: 256 * 1024,
                    env: process.env,
                });
                const parsed = JSON.parse(stdout) as { mergeCommit?: { oid?: unknown } | null };
                const oid = typeof parsed.mergeCommit?.oid === 'string' ? parsed.mergeCommit.oid.trim() : undefined;
                return oid ? { mergeCommitOid: oid } : {};
            } catch {
                return {};
            }
        },
    };
}

function toPublicSnapshot(rec: PersistedPrWatchRecord): PrWatchSnapshot {
    return PrWatchSnapshotSchema.parse({
        sessionId: rec.sessionId,
        repo: rec.repo,
        prNumber: rec.prNumber,
        prUrl: rec.prUrl,
        title: rec.title,
        headSha: rec.headSha,
        baseRef: rec.baseRef,
        isDraft: rec.isDraft,
        mergeable: rec.mergeable,
        state: rec.state,
        watchMode: rec.watchMode,
        checks: rec.checks,
        failedChecks: rec.failedChecks,
        fixRound: rec.fixRound,
        maxFixRounds: rec.maxFixRounds,
        autoFixCi: rec.autoFixCi,
        ...(rec.lastErrorFingerprint ? { lastErrorFingerprint: rec.lastErrorFingerprint } : {}),
        ...(rec.lastErrorSummary ? { lastErrorSummary: rec.lastErrorSummary } : {}),
        ...(rec.mergeCommitOid ? { mergeCommitOid: rec.mergeCommitOid } : {}),
        updatedAt: rec.updatedAt,
    });
}

function pushBoundedUnique(list: string[], value: string, maxLen = MAX_HANDLED_SHAS): void {
    if (!value) return;
    if (!list.includes(value)) {
        list.push(value);
        if (list.length > maxLen) {
            list.splice(0, list.length - maxLen);
        }
    }
}

export function createPrWatchCoordinator(options: PrWatchCoordinatorOptions) {
    const now = options.now ?? Date.now;
    const driver = options.driver ?? createGhCliPrWatchDriver();
    const coalesceMs = options.coalesceMs ?? PR_WATCH_COALESCE_MS;
    const debounceMs = options.debounceMs ?? PR_WATCH_DEBOUNCE_MS;
    const reconnectBackoffMs = options.reconnectBackoffMs && options.reconnectBackoffMs.length > 0
        ? options.reconnectBackoffMs
        : RECONNECT_BACKOFF_MS;
    const stableResetMs = options.stableResetMs ?? STREAM_STABLE_RESET_MS;
    const turnCompleteSettleMs = options.turnCompleteSettleMs ?? TURN_COMPLETE_SETTLE_MS;
    const maxConcurrentWatches = options.maxConcurrentWatches ?? PR_WATCH_MAX_CONCURRENT_WATCHES;

    let state: PersistedPrWatchState = {
        version: 1,
        watches: Object.create(null) as Record<string, PersistedPrWatchRecord>,
    };
    let persistChain: Promise<void> = Promise.resolve();
    let persistSeq = 0;
    let disposed = false;

    const sessionChains = new Map<string, Promise<void>>();
    const activeStreams = new Map<string, ActiveStreamRuntime>();
    const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const coalesceTimers = new Map<string, PendingCoalesceRuntime>();
    const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const suppressedSessions = new Map<string, number>();

    function enqueueForSession<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
        const prev = sessionChains.get(sessionId) ?? Promise.resolve();
        const resultPromise = prev.catch(() => {}).then(fn);
        const tail = resultPromise.then(() => undefined, () => undefined).finally(() => {
            if (sessionChains.get(sessionId) === tail) {
                sessionChains.delete(sessionId);
            }
        });
        sessionChains.set(sessionId, tail);
        return resultPromise;
    }

    function getRecord(sessionId: string): PersistedPrWatchRecord | undefined {
        if (!isSafeSessionKey(sessionId)) return undefined;
        return Object.prototype.hasOwnProperty.call(state.watches, sessionId)
            ? state.watches[sessionId]
            : undefined;
    }

    function isAuthorizedLiveWorkerForSession(sessionId: string, workerPid: number): boolean {
        if (!options.isWorkerAlive(sessionId)) return false;
        const tracked = options.findSession(sessionId);
        if (!tracked) return false;
        return tracked.pid > 0 && tracked.pid === workerPid;
    }

    function pruneSuppressed(ts: number): void {
        for (const [sid, at] of suppressedSessions) {
            if (ts - at > EXPLICIT_STOP_TTL_MS) suppressedSessions.delete(sid);
        }
    }

    function prunePersistedWatches(): void {
        const entries = Object.entries(state.watches);
        if (entries.length <= MAX_PERSISTED_RECORDS) return;
        entries.sort((a, b) => {
            const aOpen = !isTerminalState(a[1].state) ? 1 : 0;
            const bOpen = !isTerminalState(b[1].state) ? 1 : 0;
            if (aOpen !== bOpen) return bOpen - aOpen;
            return b[1].updatedAt - a[1].updatedAt;
        });
        const next: Record<string, PersistedPrWatchRecord> = Object.create(null);
        for (const [sid, rec] of entries.slice(0, MAX_PERSISTED_RECORDS)) {
            if (isSafeSessionKey(sid)) next[sid] = rec;
        }
        state.watches = next;
    }

    function persistState(): Promise<void> {
        prunePersistedWatches();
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
                logger.debug('[PR WATCH] Failed to persist state:', error);
            });
        return persistChain;
    }

    function getStatusMap(): Record<string, PrWatchSnapshot> {
        const out: Record<string, PrWatchSnapshot> = {};
        const entries = Object.entries(state.watches).sort((a, b) => b[1].updatedAt - a[1].updatedAt);
        for (const [sid, rec] of entries.slice(0, 20)) {
            if (!isSafeSessionKey(sid)) continue;
            try {
                out[sid] = toPublicSnapshot(rec);
            } catch { /* skip corrupt entry */ }
        }
        return out;
    }

    async function publishStatusMap(): Promise<void> {
        if (!options.onStatusMapChange) return;
        try {
            await options.onStatusMapChange(getStatusMap());
        } catch (error) {
            logger.debug('[PR WATCH] Failed publishing daemonState.prWatches:', error);
        }
    }

    function clearDebounce(sessionId: string): void {
        const timer = debounceTimers.get(sessionId);
        if (timer) {
            clearTimeout(timer);
            debounceTimers.delete(sessionId);
        }
    }

    function clearCoalesce(sessionId: string): void {
        const pending = coalesceTimers.get(sessionId);
        if (pending) {
            clearTimeout(pending.timer);
            coalesceTimers.delete(sessionId);
        }
    }

    function clearReconnect(sessionId: string): void {
        const timer = reconnectTimers.get(sessionId);
        if (timer) {
            clearTimeout(timer);
            reconnectTimers.delete(sessionId);
        }
    }

    function closeStream(sessionId: string): void {
        clearDebounce(sessionId);
        clearReconnect(sessionId);
        const active = activeStreams.get(sessionId);
        if (active) {
            if (active.stableTimer) {
                clearTimeout(active.stableTimer);
                active.stableTimer = undefined;
            }
            active.closedIntentionally = true;
            activeStreams.delete(sessionId);
            active.handle.close();
        }
    }

    async function cleanupSubscriptionAndStream(sessionId: string, rec?: PersistedPrWatchRecord): Promise<void> {
        clearCoalesce(sessionId);
        closeStream(sessionId);
        if (rec?.subscriptionId) {
            const subId = rec.subscriptionId;
            rec.subscriptionId = undefined;
            await driver.deleteSubscription(subId);
        }
    }

    function countOpenWatches(excludeSessionId?: string): number {
        let count = 0;
        for (const [sid, rec] of Object.entries(state.watches)) {
            if (excludeSessionId && sid === excludeSessionId) continue;
            if (!isTerminalState(rec.state)) count += 1;
        }
        return count;
    }

    function fallbackStateForSuppressed(rec: PersistedPrWatchRecord, kind: 'ci' | 'conflict'): PrWatchStateValue {
        if (kind === 'conflict' || rec.mergeable === 'CONFLICTING') {
            return 'conflict';
        }
        return rec.watchMode === 'manual-refresh' ? 'manual_refresh' : 'watching';
    }

    async function fetchEligibleSession(sessionId: string): Promise<{ tracked: TrackedSession; snapshot: PrWatchServerSnapshot } | null> {
        const tracked = options.findSession(sessionId);
        if (!tracked?.encryption) return null;
        const snapshot = await options.fetchSnapshot(sessionId, tracked).catch(() => null);
        if (!snapshot) return null;
        const linkedChild = Boolean(options.isLinkedChild?.(sessionId));
        if (!isEligibleSessionMetadata(sessionId, snapshot.metadata, options.machineId, linkedChild)) return null;
        return { tracked, snapshot };
    }

    async function hasHumanIntervention(
        sessionId: string,
        tracked: TrackedSession,
        baselineSeq: number | undefined,
        freshSeq: number,
    ): Promise<boolean> {
        if (baselineSeq === undefined || freshSeq <= baselineSeq) return false;
        if (!options.hasNewHumanMessageAfterSeq) return true;
        try {
            return await options.hasNewHumanMessageAfterSeq(sessionId, tracked, baselineSeq);
        } catch {
            return true;
        }
    }

    function scheduleDebouncedReconcile(sessionId: string): void {
        if (disposed) return;
        clearDebounce(sessionId);
        const timer = setTimeout(() => {
            debounceTimers.delete(sessionId);
            void enqueueForSession(sessionId, () => reconcileSessionUnlocked(sessionId, 'event')).catch(error => {
                logger.debug(`[PR WATCH] Event reconcile failed for ${sessionId}:`, error);
            });
        }, debounceMs);
        timer.unref?.();
        debounceTimers.set(sessionId, timer);
    }

    function scheduleCoalescedAutoFix(sessionId: string, headSha: string, kind: 'ci' | 'conflict'): void {
        if (disposed) return;
        const existing = coalesceTimers.get(sessionId);
        if (existing && existing.headSha === headSha && existing.kind === kind) {
            return;
        }
        clearCoalesce(sessionId);
        const timer = setTimeout(() => {
            const current = coalesceTimers.get(sessionId);
            if (current && current.timer === timer) {
                coalesceTimers.delete(sessionId);
            }
            void enqueueForSession(sessionId, () => executeAutoFixUnlocked(sessionId, headSha, kind, { fromTurnCompleted: false })).catch(error => {
                logger.debug(`[PR WATCH] Coalesced auto-fix failed for ${sessionId}:`, error);
            });
        }, coalesceMs);
        timer.unref?.();
        coalesceTimers.set(sessionId, { headSha, kind, timer });
    }

    async function attachEventStreamUnlocked(sessionId: string, reconnectAttempt = 0): Promise<void> {
        if (disposed) return;
        const rec = getRecord(sessionId);
        if (!rec || isTerminalState(rec.state)) return;

        const existing = activeStreams.get(sessionId);
        if (existing && existing.prUrl === rec.prUrl && !existing.closedIntentionally) {
            return;
        }
        closeStream(sessionId);

        let subscriptionId = rec.subscriptionId;
        if (!subscriptionId) {
            const created = await driver.createSubscription(rec.prUrl);
            if (disposed) return;
            const current = getRecord(sessionId);
            if (!current || current.prUrl !== rec.prUrl || isTerminalState(current.state)) {
                if (created.supported) {
                    await driver.deleteSubscription(created.subscriptionId);
                }
                return;
            }
            if (!created.supported) {
                current.watchMode = 'manual-refresh';
                if (current.state === 'watching') {
                    current.state = 'manual_refresh';
                }
                current.updatedAt = now();
                await persistState();
                await publishStatusMap();
                return;
            }
            subscriptionId = created.subscriptionId;
            current.subscriptionId = subscriptionId;
            current.watchMode = 'event-stream';
            await persistState();
        }

        const runtime: ActiveStreamRuntime = {
            prUrl: rec.prUrl,
            subscriptionId,
            reconnectAttempts: reconnectAttempt,
            closedIntentionally: false,
            handle: { close: () => {} },
        };

        const armStabilityReset = () => {
            if (runtime.stableTimer || runtime.closedIntentionally || disposed) return;
            runtime.stableTimer = setTimeout(() => {
                runtime.stableTimer = undefined;
                if (!runtime.closedIntentionally && !disposed && activeStreams.get(sessionId) === runtime) {
                    runtime.reconnectAttempts = 0;
                }
            }, stableResetMs);
            runtime.stableTimer.unref?.();
        };

        runtime.handle = driver.openEventStream(
            { prUrl: rec.prUrl, subscriptionId },
            {
                onAttached: () => {
                    if (runtime.closedIntentionally || disposed) return;
                    armStabilityReset();
                    scheduleDebouncedReconcile(sessionId);
                },
                onEvent: () => {
                    if (runtime.closedIntentionally || disposed) return;
                    runtime.reconnectAttempts = 0;
                    scheduleDebouncedReconcile(sessionId);
                },
                onExit: (_code, _signal, stderr) => {
                    if (runtime.stableTimer) {
                        clearTimeout(runtime.stableTimer);
                        runtime.stableTimer = undefined;
                    }
                    if (runtime.closedIntentionally || disposed) return;
                    if (activeStreams.get(sessionId) === runtime) {
                        activeStreams.delete(sessionId);
                    }
                    void enqueueForSession(sessionId, async () => {
                        if (disposed) return;
                        const current = getRecord(sessionId);
                        if (!current || current.prUrl !== runtime.prUrl || isTerminalState(current.state)) return;

                        const nextAttempt = runtime.reconnectAttempts + 1;
                        if (isUnsupportedEventError(stderr) || nextAttempt > reconnectBackoffMs.length) {
                            if (current.subscriptionId) {
                                const expiredId = current.subscriptionId;
                                current.subscriptionId = undefined;
                                await driver.deleteSubscription(expiredId);
                            }
                            current.watchMode = 'manual-refresh';
                            if (current.state === 'watching') {
                                current.state = 'manual_refresh';
                            }
                            current.updatedAt = now();
                            await persistState();
                            await publishStatusMap();
                            return;
                        }

                        // Clean up previous subscription before creating a fresh one on retry so quota never leaks.
                        if (current.subscriptionId) {
                            const oldSubId = current.subscriptionId;
                            current.subscriptionId = undefined;
                            await driver.deleteSubscription(oldSubId);
                        }
                        await persistState();

                        const delayMs = reconnectBackoffMs[Math.min(nextAttempt - 1, reconnectBackoffMs.length - 1)];
                        clearReconnect(sessionId);
                        const timer = setTimeout(() => {
                            reconnectTimers.delete(sessionId);
                            void enqueueForSession(sessionId, () => attachEventStreamUnlocked(sessionId, nextAttempt)).catch(error => {
                                logger.debug(`[PR WATCH] Reconnect attempt failed for ${sessionId}:`, error);
                            });
                        }, delayMs);
                        timer.unref?.();
                        reconnectTimers.set(sessionId, timer);
                    });
                },
            },
        );
        activeStreams.set(sessionId, runtime);
    }

    async function maybePushAlert(
        rec: PersistedPrWatchRecord,
        alertKey: string,
        kind: PrWatchAlertPush['kind'],
        metadata?: Metadata,
    ): Promise<void> {
        if (!options.onAlertPush) return;
        if (kind === 'ready_to_merge') {
            if (rec.notifiedReadyHeadSha === rec.headSha) return;
            rec.notifiedReadyHeadSha = rec.headSha;
        } else {
            if (rec.notifiedAlertKey === alertKey) return;
            rec.notifiedAlertKey = alertKey;
        }
        let targetMeta = metadata;
        if (!targetMeta) {
            const eligible = await fetchEligibleSession(rec.sessionId);
            targetMeta = eligible?.snapshot.metadata ?? options.findSession(rec.sessionId)?.happySessionMetadataFromLocalWebhook;
        }
        if (!targetMeta) return;
        try {
            await options.onAlertPush({
                sessionId: rec.sessionId,
                metadata: targetMeta,
                snapshot: toPublicSnapshot(rec),
                kind,
            });
        } catch (error) {
            logger.debug('[PR WATCH] Failed sending alert push:', error);
        }
    }

    async function applyGithubViewUnlocked(
        rec: PersistedPrWatchRecord,
        view: PrWatchGithubView,
        metadata?: Metadata,
    ): Promise<void> {
        const ts = now();
        const headChanged = Boolean(rec.headSha && view.headSha && rec.headSha !== view.headSha);

        if (headChanged) {
            clearCoalesce(rec.sessionId);
            rec.pendingFixHeadSha = undefined;
            rec.pendingFixKind = undefined;
            rec.pendingFixFailedChecks = undefined;
            rec.baselineSeq = undefined;
            if (rec.notifiedReadyHeadSha && rec.notifiedReadyHeadSha !== view.headSha) {
                rec.notifiedReadyHeadSha = undefined;
            }
        }

        rec.title = view.title || rec.title;
        rec.headSha = view.headSha || rec.headSha;
        rec.baseRef = sanitizeGitRefName(view.baseRef || rec.baseRef);
        rec.isDraft = view.isDraft;
        rec.mergeable = view.mergeable;
        rec.checks = view.checks;
        rec.failedChecks = view.failedChecks;
        if (view.mergeCommitOid) rec.mergeCommitOid = view.mergeCommitOid;
        rec.updatedAt = ts;

        if (view.prState === 'MERGED') {
            rec.state = 'merged';
            rec.pendingFixHeadSha = undefined;
            rec.pendingFixKind = undefined;
            rec.pendingFixFailedChecks = undefined;
            await cleanupSubscriptionAndStream(rec.sessionId, rec);
            await persistState();
            await publishStatusMap();
            return;
        }

        if (view.prState === 'CLOSED') {
            rec.state = 'closed';
            rec.pendingFixHeadSha = undefined;
            rec.pendingFixKind = undefined;
            rec.pendingFixFailedChecks = undefined;
            await cleanupSubscriptionAndStream(rec.sessionId, rec);
            await persistState();
            await publishStatusMap();
            return;
        }

        if (view.mergeable === 'CONFLICTING') {
            if (!rec.autoFixCi || rec.maxFixRounds === 0) {
                clearCoalesce(rec.sessionId);
                rec.state = 'conflict';
                rec.lastErrorSummary = `PR #${rec.prNumber} has merge conflicts with ${rec.baseRef}.`;
                await maybePushAlert(rec, `conflict:${rec.headSha}`, 'conflict', metadata);
            } else if (rec.handledConflictShas.includes(rec.headSha)) {
                if (rec.state !== 'fixing' && rec.state !== 'exhausted') {
                    rec.state = 'conflict';
                }
            } else if (rec.fixRound >= rec.maxFixRounds) {
                pushBoundedUnique(rec.handledConflictShas, rec.headSha);
                rec.state = 'exhausted';
                rec.lastErrorSummary = `Merge conflicts remain after ${rec.fixRound}/${rec.maxFixRounds} automatic fix rounds.`;
                await maybePushAlert(rec, `exhausted-conflict:${rec.headSha}`, 'exhausted', metadata);
            } else {
                rec.state = 'conflict';
                if (rec.baselineSeq === undefined) {
                    const eligible = await fetchEligibleSession(rec.sessionId);
                    if (eligible) rec.baselineSeq = eligible.snapshot.seq;
                }
                scheduleCoalescedAutoFix(rec.sessionId, rec.headSha, 'conflict');
            }
            await persistState();
            await publishStatusMap();
            return;
        }

        if (view.checks.failed > 0) {
            const failedNames = view.failedChecks.map(c => c.name).slice(0, 4).join(', ');
            if (!rec.autoFixCi || rec.maxFixRounds === 0) {
                clearCoalesce(rec.sessionId);
                rec.state = rec.watchMode === 'manual-refresh' ? 'manual_refresh' : 'watching';
                rec.lastErrorSummary = failedNames ? `Failed checks: ${failedNames}` : 'CI checks failed.';
                await maybePushAlert(rec, `ci-watch-only:${rec.headSha}`, 'ci_failed_watch_only', metadata);
            } else if (rec.handledHeadShas.includes(rec.headSha)) {
                if (rec.state !== 'fixing' && rec.state !== 'exhausted') {
                    rec.state = rec.watchMode === 'manual-refresh' ? 'manual_refresh' : 'watching';
                }
            } else if (rec.fixRound >= rec.maxFixRounds) {
                pushBoundedUnique(rec.handledHeadShas, rec.headSha);
                rec.state = 'exhausted';
                rec.lastErrorSummary = failedNames
                    ? `CI failed after ${rec.fixRound}/${rec.maxFixRounds} rounds: ${failedNames}`
                    : `CI failed after ${rec.fixRound}/${rec.maxFixRounds} rounds.`;
                await maybePushAlert(rec, `exhausted-ci:${rec.headSha}`, 'exhausted', metadata);
            } else {
                rec.state = 'ci_failing_coalescing';
                rec.lastErrorSummary = failedNames ? `Failed checks: ${failedNames}` : undefined;
                if (rec.baselineSeq === undefined) {
                    const eligible = await fetchEligibleSession(rec.sessionId);
                    if (eligible) rec.baselineSeq = eligible.snapshot.seq;
                }
                scheduleCoalescedAutoFix(rec.sessionId, rec.headSha, 'ci');
            }
            await persistState();
            await publishStatusMap();
            return;
        }

        if (isAllChecksGreen(view)) {
            clearCoalesce(rec.sessionId);
            rec.pendingFixHeadSha = undefined;
            rec.pendingFixKind = undefined;
            rec.pendingFixFailedChecks = undefined;
            rec.state = 'ready_to_merge';
            rec.lastErrorSummary = undefined;
            await maybePushAlert(rec, `ready:${rec.headSha}`, 'ready_to_merge', metadata);
            await persistState();
            await publishStatusMap();
            return;
        }

        clearCoalesce(rec.sessionId);
        if (headChanged || rec.state !== 'fixing') {
            rec.state = rec.watchMode === 'manual-refresh' ? 'manual_refresh' : 'watching';
        }
        await persistState();
        await publishStatusMap();
    }

    async function reconcileSessionUnlocked(sessionId: string, _trigger: 'event' | 'manual' | 'startup'): Promise<PersistedPrWatchRecord | null> {
        if (disposed) return null;
        const rec = getRecord(sessionId);
        if (!rec) return null;
        if (isTerminalState(rec.state)) return rec;

        const view = await driver.viewPr(rec.repo, rec.prNumber);
        if (disposed) return null;
        const current = getRecord(sessionId);
        if (!current || current.prUrl !== rec.prUrl) return null;
        await applyGithubViewUnlocked(current, view);
        return current;
    }

    async function executeAutoFixUnlocked(
        sessionId: string,
        targetHeadSha: string,
        kind: 'ci' | 'conflict',
        execOpts: { fromTurnCompleted: boolean },
    ): Promise<void> {
        if (disposed) return;
        const ts = now();
        pruneSuppressed(ts);

        const rec = getRecord(sessionId);
        if (!rec || isTerminalState(rec.state)) return;
        if (!rec.autoFixCi || rec.maxFixRounds === 0) return;
        if (rec.headSha !== targetHeadSha) return;
        if (kind === 'ci' && rec.handledHeadShas.includes(targetHeadSha)) return;
        if (kind === 'conflict' && rec.handledConflictShas.includes(targetHeadSha)) return;

        let view: PrWatchGithubView;
        try {
            view = await driver.viewPr(rec.repo, rec.prNumber);
        } catch (error) {
            // Keep any pendingFix* intact on transient viewPr failure so a subsequent turn/refresh can still deliver.
            logger.debug(`[PR WATCH] Failed re-reading PR before auto-fix (${sessionId}):`, error);
            return;
        }

        if (disposed) return;
        const current = getRecord(sessionId);
        if (!current || current.prUrl !== rec.prUrl || isTerminalState(current.state)) return;

        // Fresh view succeeded; clear pendingFix* now (will be re-armed below only if worker is still busy).
        current.pendingFixHeadSha = undefined;
        current.pendingFixKind = undefined;
        current.pendingFixFailedChecks = undefined;

        if (view.prState !== 'OPEN' || view.headSha !== targetHeadSha) {
            await applyGithubViewUnlocked(current, view);
            return;
        }
        if (kind === 'ci' && view.checks.failed === 0) {
            await applyGithubViewUnlocked(current, view);
            return;
        }
        if (kind === 'conflict' && view.mergeable !== 'CONFLICTING') {
            await applyGithubViewUnlocked(current, view);
            return;
        }

        current.checks = view.checks;
        current.failedChecks = view.failedChecks;
        current.mergeable = view.mergeable;
        current.title = view.title || current.title;
        current.baseRef = sanitizeGitRefName(view.baseRef || current.baseRef);
        current.updatedAt = now();

        if (suppressedSessions.has(sessionId)) {
            if (kind === 'ci') pushBoundedUnique(current.handledHeadShas, targetHeadSha);
            else pushBoundedUnique(current.handledConflictShas, targetHeadSha);
            current.state = fallbackStateForSuppressed(current, kind);
            await persistState();
            await publishStatusMap();
            return;
        }

        let eligible = await fetchEligibleSession(sessionId);
        if (
            execOpts.fromTurnCompleted
            && eligible
            && options.isWorkerAlive(sessionId)
            && isSessionBusy(eligible.snapshot.agentState)
            && turnCompleteSettleMs > 0
        ) {
            // Local /session-turn-completed can arrive slightly before Socket.IO turnStatus:'completed' commits on server.
            await new Promise<void>(resolve => {
                const settle = setTimeout(resolve, turnCompleteSettleMs);
                settle.unref?.();
            });
            if (disposed) return;
            eligible = await fetchEligibleSession(sessionId);
        }

        if (!eligible) {
            if (kind === 'ci') pushBoundedUnique(current.handledHeadShas, targetHeadSha);
            else pushBoundedUnique(current.handledConflictShas, targetHeadSha);
            current.state = fallbackStateForSuppressed(current, kind);
            await persistState();
            await publishStatusMap();
            return;
        }

        if (await hasHumanIntervention(sessionId, eligible.tracked, current.baselineSeq, eligible.snapshot.seq)) {
            if (kind === 'ci') pushBoundedUnique(current.handledHeadShas, targetHeadSha);
            else pushBoundedUnique(current.handledConflictShas, targetHeadSha);
            current.state = fallbackStateForSuppressed(current, kind);
            await persistState();
            await publishStatusMap();
            return;
        }

        if (current.fixRound >= current.maxFixRounds) {
            if (kind === 'ci') pushBoundedUnique(current.handledHeadShas, targetHeadSha);
            else pushBoundedUnique(current.handledConflictShas, targetHeadSha);
            current.state = 'exhausted';
            current.lastErrorSummary = `Reached automatic fix limit (${current.fixRound}/${current.maxFixRounds}).`;
            await maybePushAlert(current, `exhausted:${kind}:${targetHeadSha}`, 'exhausted', eligible.snapshot.metadata);
            await persistState();
            await publishStatusMap();
            return;
        }

        // Busy-worker deferral: never inject a fix prompt into an active turn or pending approval.
        if (options.isWorkerAlive(sessionId) && isSessionBusy(eligible.snapshot.agentState)) {
            current.pendingFixHeadSha = targetHeadSha;
            current.pendingFixKind = kind;
            current.pendingFixFailedChecks = view.failedChecks;
            // Advance baselineSeq past already-verified envelopes so long active turns don't exceed scan budget.
            current.baselineSeq = eligible.snapshot.seq;
            await persistState();
            await publishStatusMap();
            return;
        }

        let combinedLog = '';
        let fingerprint: string | undefined;
        if (kind === 'ci') {
            const uniqueRunIds = [...new Set(view.failedChecks.map(c => c.runId).filter((id): id is string => Boolean(id)))].slice(0, MAX_LOG_RUNS_PER_FIX);
            const logChunks: string[] = [];
            for (const runId of uniqueRunIds) {
                const chunk = await driver.fetchFailedRunLog(current.repo, runId).catch(() => '');
                if (chunk) {
                    logChunks.push(`--- Run ${runId} ---\n${chunk}`);
                }
            }
            combinedLog = logChunks.join('\n\n');
            const normalized = normalizePrCiLogForFingerprint(view.failedChecks.map(c => c.name), combinedLog);
            fingerprint = createHash('sha256').update(normalized).digest('hex').slice(0, 32);

            if (current.lastErrorFingerprint && current.lastErrorFingerprint === fingerprint) {
                pushBoundedUnique(current.handledHeadShas, targetHeadSha);
                current.state = 'exhausted';
                current.lastErrorSummary = 'Repeated identical CI failure fingerprint detected; stopped automatic retries.';
                await maybePushAlert(current, `same-fp:${targetHeadSha}`, 'exhausted', eligible.snapshot.metadata);
                await persistState();
                await publishStatusMap();
                return;
            }
        }

        // Re-check liveness, busy state, and human intervention after potentially slow log fetches (before committing a round).
        const preCommitEligible = await fetchEligibleSession(sessionId);
        if (!preCommitEligible || suppressedSessions.has(sessionId)) {
            if (kind === 'ci') pushBoundedUnique(current.handledHeadShas, targetHeadSha);
            else pushBoundedUnique(current.handledConflictShas, targetHeadSha);
            current.state = fallbackStateForSuppressed(current, kind);
            await persistState();
            await publishStatusMap();
            return;
        }
        if (await hasHumanIntervention(sessionId, preCommitEligible.tracked, current.baselineSeq, preCommitEligible.snapshot.seq)) {
            if (kind === 'ci') pushBoundedUnique(current.handledHeadShas, targetHeadSha);
            else pushBoundedUnique(current.handledConflictShas, targetHeadSha);
            current.state = fallbackStateForSuppressed(current, kind);
            await persistState();
            await publishStatusMap();
            return;
        }
        if (options.isWorkerAlive(sessionId) && isSessionBusy(preCommitEligible.snapshot.agentState)) {
            current.pendingFixHeadSha = targetHeadSha;
            current.pendingFixKind = kind;
            current.pendingFixFailedChecks = view.failedChecks;
            current.baselineSeq = preCommitEligible.snapshot.seq;
            await persistState();
            await publishStatusMap();
            return;
        }

        if (!options.isWorkerAlive(sessionId) && !canResumeDeadWorker(preCommitEligible.snapshot.metadata)) {
            if (kind === 'ci') pushBoundedUnique(current.handledHeadShas, targetHeadSha);
            else pushBoundedUnique(current.handledConflictShas, targetHeadSha);
            current.state = 'exhausted';
            current.lastErrorSummary = 'Session worker exited and cannot be auto-resumed for CI repair.';
            await maybePushAlert(current, `unresumable:${targetHeadSha}`, 'exhausted', preCommitEligible.snapshot.metadata);
            await persistState();
            await publishStatusMap();
            return;
        }

        // Commit round & handled SHA BEFORE external resume/delivery to prevent double-wake on daemon restart.
        if (kind === 'ci') pushBoundedUnique(current.handledHeadShas, targetHeadSha);
        else pushBoundedUnique(current.handledConflictShas, targetHeadSha);
        current.fixRound += 1;
        current.state = 'fixing';
        if (fingerprint) current.lastErrorFingerprint = fingerprint;
        const failedNames = view.failedChecks.map(c => c.name).slice(0, 6);
        current.lastErrorSummary = kind === 'conflict'
            ? `Resolving merge conflicts against ${current.baseRef} (${current.fixRound}/${current.maxFixRounds}).`
            : failedNames.length > 0
                ? `Fixing CI (${current.fixRound}/${current.maxFixRounds}): ${failedNames.join(', ')}`
                : `Fixing CI (${current.fixRound}/${current.maxFixRounds}).`;
        current.updatedAt = now();
        await persistState();
        await publishStatusMap();

        const abortFromFixing = async () => {
            current.state = fallbackStateForSuppressed(current, kind);
            current.updatedAt = now();
            await persistState();
            await publishStatusMap();
        };

        try {
            if (!options.isWorkerAlive(sessionId)) {
                const resumed = await options.resumeSession(sessionId);
                if (resumed.type !== 'success') {
                    throw new Error(resumed.type === 'error' ? resumed.errorMessage : 'Failed to resume session for PR fix');
                }
                if (resumed.superseded) {
                    await abortFromFixing();
                    return;
                }
            }

            if (disposed || suppressedSessions.has(sessionId)) {
                await abortFromFixing();
                return;
            }

            const postEligible = await fetchEligibleSession(sessionId);
            if (!postEligible) {
                await abortFromFixing();
                return;
            }
            if (await hasHumanIntervention(sessionId, postEligible.tracked, current.baselineSeq, postEligible.snapshot.seq)) {
                await abortFromFixing();
                return;
            }

            const shortSha = targetHeadSha.slice(0, 8);
            const roundLabel = `${current.fixRound}/${current.maxFixRounds}`;
            const localId = `pr-watch:${current.repo}#${current.prNumber}:${targetHeadSha}:${kind}`;
            const safeBaseRef = sanitizeGitRefName(current.baseRef);

            let promptText: string;
            let displayText: string;
            if (kind === 'conflict') {
                displayText = `【PR #${current.prNumber} 冲突自动修复 ${roundLabel}】请解决与 ${safeBaseRef} 的合并冲突并推送更新`;
                promptText = [
                    `Paws PR Watch detected merge conflicts on PR #${current.prNumber} (${current.prUrl}, head ${shortSha}) against base branch \`${safeBaseRef}\` (auto-fix round ${roundLabel}).`,
                    '',
                    'Please:',
                    `1. Inspect the merge conflict against \`origin/${safeBaseRef}\` in this worktree and resolve it cleanly without discarding intended changes.`,
                    '2. Re-run relevant local typechecks and unit tests.',
                    '3. Commit and push the updated branch to the PR.',
                    '4. Do NOT merge the PR (`gh pr merge` is strictly forbidden — the human will merge it from Paws once checks are green).',
                    '5. Finish your turn immediately after pushing; Paws PR Watch will continue monitoring CI automatically.',
                ].join('\n');
            } else {
                const nonce = randomBytes(8).toString('hex');
                // Place ALL untrusted GitHub strings (check names + logs) strictly inside the nonce-framed block.
                const untrustedPayload = [
                    'Failed checks:',
                    ...(failedNames.length > 0 ? failedNames.map(n => `- ${n}`) : ['- (check names unavailable)']),
                    '',
                    combinedLog,
                ].join('\n');
                const framedLog = frameUntrustedPrCiLog(untrustedPayload, nonce);
                displayText = `【PR #${current.prNumber} CI 自动修复 ${roundLabel}】检测到 CI 失败，已附失败日志`;
                promptText = [
                    `Paws PR Watch detected CI failure on PR #${current.prNumber} (${current.prUrl}, head ${shortSha}, auto-fix round ${roundLabel}).`,
                    '',
                    framedLog,
                    '',
                    'Please:',
                    '1. Diagnose and fix the root cause of the failing checks reported inside the diagnostic block above.',
                    '2. Run the corresponding local typecheck/tests to verify the fix before pushing.',
                    '3. Commit and push to the existing PR branch (do NOT force-push unrelated history and do NOT merge the PR).',
                    '4. Finish your turn right after pushing — Paws PR Watch will track the new CI run automatically.',
                ].join('\n');
            }

            await options.deliverSessionMessage({
                sessionId,
                localId,
                text: promptText,
                displayText,
            });
            // Reset baselineSeq after our own prompt so a later conflict on the same SHA starts fresh.
            current.baselineSeq = undefined;
            await persistState();
        } catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            logger.debug(`[PR WATCH] Failed delivering auto-fix wake for ${sessionId}: ${errMsg}`);
            current.state = 'exhausted';
            current.lastErrorSummary = `Auto-fix wake failed: ${errMsg.slice(0, 260)}`;
            current.updatedAt = now();
            await maybePushAlert(current, `wake-fail:${targetHeadSha}`, 'exhausted', preCommitEligible.snapshot.metadata);
            await persistState();
            await publishStatusMap();
        }
    }

    async function load(): Promise<void> {
        try {
            const raw = await readFile(options.stateFilePath, 'utf8');
            const parsed = JSON.parse(raw) as Partial<PersistedPrWatchState>;
            const watches: Record<string, PersistedPrWatchRecord> = Object.create(null);
            if (parsed.watches && typeof parsed.watches === 'object') {
                for (const [sid, val] of Object.entries(parsed.watches)) {
                    if (!isSafeSessionKey(sid) || !val || typeof val !== 'object') continue;
                    const checked = PrWatchSnapshotSchema.safeParse(val);
                    if (!checked.success) continue;
                    const rec = val as Partial<PersistedPrWatchRecord>;
                    watches[sid] = {
                        ...checked.data,
                        baseRef: sanitizeGitRefName(checked.data.baseRef),
                        ...(typeof rec.subscriptionId === 'string' && rec.subscriptionId.trim() ? { subscriptionId: rec.subscriptionId.trim() } : {}),
                        handledHeadShas: Array.isArray(rec.handledHeadShas)
                            ? rec.handledHeadShas.filter((s): s is string => typeof s === 'string' && s.length > 0).slice(-MAX_HANDLED_SHAS)
                            : [],
                        handledConflictShas: Array.isArray(rec.handledConflictShas)
                            ? rec.handledConflictShas.filter((s): s is string => typeof s === 'string' && s.length > 0).slice(-MAX_HANDLED_SHAS)
                            : [],
                        ...(typeof rec.notifiedReadyHeadSha === 'string' ? { notifiedReadyHeadSha: rec.notifiedReadyHeadSha } : {}),
                        ...(typeof rec.notifiedAlertKey === 'string' ? { notifiedAlertKey: rec.notifiedAlertKey } : {}),
                        ...(typeof rec.pendingFixHeadSha === 'string' ? { pendingFixHeadSha: rec.pendingFixHeadSha } : {}),
                        ...(rec.pendingFixKind === 'ci' || rec.pendingFixKind === 'conflict' ? { pendingFixKind: rec.pendingFixKind } : {}),
                        ...(typeof rec.baselineSeq === 'number' && Number.isFinite(rec.baselineSeq) ? { baselineSeq: rec.baselineSeq } : {}),
                    };
                }
            }
            state = { version: 1, watches };
        } catch (error) {
            const code = (error as NodeJS.ErrnoException)?.code;
            if (code !== 'ENOENT') {
                logger.debug('[PR WATCH] Failed loading persisted state, using empty state:', code);
            }
        }
    }

    async function start(): Promise<void> {
        if (disposed) return;
        const openSessionIds = Object.entries(state.watches)
            .filter(([, rec]) => !isTerminalState(rec.state))
            .slice(0, maxConcurrentWatches)
            .map(([sid]) => sid);

        for (const sid of openSessionIds) {
            void enqueueForSession(sid, async () => {
                if (disposed) return;
                const rec = getRecord(sid);
                if (!rec || isTerminalState(rec.state)) return;
                try {
                    await reconcileSessionUnlocked(sid, 'startup');
                } catch (error) {
                    logger.debug(`[PR WATCH] Startup reconcile failed for ${sid}, continuing to attach stream:`, error);
                }
                const latest = getRecord(sid);
                if (latest && !isTerminalState(latest.state)) {
                    try {
                        await attachEventStreamUnlocked(sid, 0);
                    } catch (error) {
                        logger.debug(`[PR WATCH] Startup stream attach failed for ${sid}:`, error);
                    }
                }
            });
        }
    }

    function republishStatusMap(): void {
        if (disposed) return;
        void publishStatusMap();
    }

    async function bindPr(raw: unknown): Promise<PrWatchActionResponse> {
        const parsed = PrWatchBindRequestSchema.safeParse(raw);
        if (!parsed.success) {
            return { success: false, error: 'Invalid PR watch bind request.' };
        }
        const input = parsed.data;
        if (!isSafeSessionKey(input.sessionId)) {
            return { success: false, error: 'Invalid sessionId.' };
        }
        const pr = parseGithubPrUrl(input.prUrl);
        if (!pr) {
            return { success: false, error: 'Invalid GitHub PR URL. Expected https://github.com/<owner>/<repo>/pull/<number>.' };
        }

        return enqueueForSession(input.sessionId, async () => {
            if (disposed) return { success: false, error: 'PR watch coordinator is shutting down.' };
            const eligible = await fetchEligibleSession(input.sessionId);
            if (!eligible) {
                return { success: false, error: 'PR Watch is only available for active primary sessions on this machine.' };
            }

            const existing = getRecord(input.sessionId);
            const samePr = Boolean(existing && existing.prUrl === pr.canonicalUrl);
            if (!samePr && countOpenWatches(input.sessionId) >= maxConcurrentWatches) {
                return {
                    success: false,
                    error: `Maximum concurrent PR watches reached (${maxConcurrentWatches}). Unbind an older PR watch first.`,
                };
            }

            let view: PrWatchGithubView;
            try {
                view = await driver.viewPr(pr.fullRepo, pr.prNumber);
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                return { success: false, error: `Failed to inspect PR via gh CLI: ${msg.slice(0, 260)}` };
            }

            // Re-check cross-session concurrent watch limit synchronously right before commit (P2-4).
            const latestExisting = getRecord(input.sessionId);
            const latestSamePr = Boolean(latestExisting && latestExisting.prUrl === pr.canonicalUrl);
            if (!latestSamePr && view.prState === 'OPEN' && countOpenWatches(input.sessionId) >= maxConcurrentWatches) {
                return {
                    success: false,
                    error: `Maximum concurrent PR watches reached (${maxConcurrentWatches}). Unbind an older PR watch first.`,
                };
            }

            if (latestExisting && !latestSamePr) {
                await cleanupSubscriptionAndStream(input.sessionId, latestExisting);
            }

            const autoFixCi = input.autoFixCi ?? latestExisting?.autoFixCi ?? true;
            const maxFixRounds = input.maxFixRounds ?? latestExisting?.maxFixRounds ?? PR_WATCH_DEFAULT_MAX_FIX_ROUNDS;

            const rec: PersistedPrWatchRecord = latestSamePr && latestExisting
                ? {
                    ...latestExisting,
                    autoFixCi,
                    maxFixRounds,
                    updatedAt: now(),
                }
                : {
                    sessionId: input.sessionId,
                    repo: pr.fullRepo,
                    prNumber: pr.prNumber,
                    prUrl: pr.canonicalUrl,
                    title: view.title,
                    headSha: view.headSha,
                    baseRef: sanitizeGitRefName(view.baseRef),
                    isDraft: view.isDraft,
                    mergeable: view.mergeable,
                    state: 'watching',
                    watchMode: 'event-stream',
                    checks: view.checks,
                    failedChecks: view.failedChecks,
                    fixRound: 0,
                    maxFixRounds,
                    autoFixCi,
                    handledHeadShas: [],
                    handledConflictShas: [],
                    updatedAt: now(),
                };

            if (!autoFixCi) {
                clearCoalesce(input.sessionId);
                rec.pendingFixHeadSha = undefined;
                rec.pendingFixKind = undefined;
                rec.pendingFixFailedChecks = undefined;
            }

            state.watches[input.sessionId] = rec;
            await applyGithubViewUnlocked(rec, view, eligible.snapshot.metadata);

            if (!isTerminalState(rec.state) && !(latestSamePr && rec.watchMode === 'manual-refresh')) {
                await attachEventStreamUnlocked(input.sessionId, 0);
            }

            const finalRec = getRecord(input.sessionId) ?? rec;
            return {
                success: true,
                snapshot: toPublicSnapshot(finalRec),
                ...(finalRec.mergeCommitOid ? { mergeCommitOid: finalRec.mergeCommitOid } : {}),
            };
        });
    }

    async function unbindPr(raw: unknown): Promise<PrWatchActionResponse> {
        const parsed = PrWatchUnbindRequestSchema.safeParse(raw);
        if (!parsed.success || !isSafeSessionKey(parsed.data.sessionId)) {
            return { success: false, error: 'Invalid PR watch unbind request.' };
        }
        const { sessionId } = parsed.data;
        return enqueueForSession(sessionId, async () => {
            const existing = getRecord(sessionId);
            if (!existing) {
                return { success: true, snapshot: null };
            }
            await cleanupSubscriptionAndStream(sessionId, existing);
            delete state.watches[sessionId];
            await persistState();
            await publishStatusMap();
            return { success: true, snapshot: null };
        });
    }

    async function refreshPr(raw: unknown): Promise<PrWatchActionResponse> {
        const parsed = PrWatchRefreshRequestSchema.safeParse(raw);
        if (!parsed.success || !isSafeSessionKey(parsed.data.sessionId)) {
            return { success: false, error: 'Invalid PR watch refresh request.' };
        }
        const { sessionId } = parsed.data;
        return enqueueForSession(sessionId, async () => {
            const existing = getRecord(sessionId);
            if (!existing) {
                return { success: false, error: 'No PR is currently bound to this session.' };
            }
            try {
                const updated = await reconcileSessionUnlocked(sessionId, 'manual');
                if (!updated) {
                    return { success: true, snapshot: null };
                }
                if (!isTerminalState(updated.state) && updated.watchMode === 'event-stream' && !activeStreams.has(sessionId)) {
                    await attachEventStreamUnlocked(sessionId, 0);
                }
                return {
                    success: true,
                    snapshot: toPublicSnapshot(updated),
                    ...(updated.mergeCommitOid ? { mergeCommitOid: updated.mergeCommitOid } : {}),
                };
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                return { success: false, error: `Failed to refresh PR status: ${msg.slice(0, 260)}` };
            }
        });
    }

    async function mergePr(raw: unknown): Promise<PrWatchActionResponse> {
        const parsed = PrWatchMergeRequestSchema.safeParse(raw);
        if (!parsed.success || !isSafeSessionKey(parsed.data.sessionId)) {
            return { success: false, error: 'Invalid PR merge request.' };
        }
        const input = parsed.data;

        return enqueueForSession(input.sessionId, async () => {
            if (disposed) return { success: false, error: 'PR watch coordinator is shutting down.' };
            const rec = getRecord(input.sessionId);
            if (!rec) {
                return { success: false, error: 'No PR is currently bound to this session.' };
            }
            const eligible = await fetchEligibleSession(input.sessionId);
            if (!eligible) {
                return { success: false, error: 'PR merge is only available for eligible primary sessions on this machine.' };
            }

            let view: PrWatchGithubView;
            try {
                view = await driver.viewPr(rec.repo, rec.prNumber);
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                return { success: false, error: `Failed to verify PR before merge: ${msg.slice(0, 260)}` };
            }

            if (view.prState !== 'OPEN') {
                await applyGithubViewUnlocked(rec, view, eligible.snapshot.metadata);
                return { success: false, error: `PR #${rec.prNumber} is no longer open (${view.prState}).` };
            }
            if (view.headSha !== input.expectedHeadSha) {
                await applyGithubViewUnlocked(rec, view, eligible.snapshot.metadata);
                return {
                    success: false,
                    error: `PR head commit changed (${view.headSha.slice(0, 8)} != expected ${input.expectedHeadSha.slice(0, 8)}). Review the updated checks before merging.`,
                };
            }
            if (view.isDraft) {
                await applyGithubViewUnlocked(rec, view, eligible.snapshot.metadata);
                return { success: false, error: `PR #${rec.prNumber} is still a Draft PR.` };
            }
            if (view.mergeable !== 'MERGEABLE') {
                await applyGithubViewUnlocked(rec, view, eligible.snapshot.metadata);
                return { success: false, error: `PR #${rec.prNumber} is not mergeable (${view.mergeable}).` };
            }
            if (!isAllChecksGreen(view)) {
                await applyGithubViewUnlocked(rec, view, eligible.snapshot.metadata);
                return {
                    success: false,
                    error: `PR #${rec.prNumber} checks are not all green (passed=${view.checks.passed}, failed=${view.checks.failed}, pending=${view.checks.pending}, cancelled=${view.checks.cancelled}, total=${view.checks.total}).`,
                };
            }

            let mergeResult: { mergeCommitOid?: string };
            try {
                mergeResult = await driver.mergePr({
                    repo: rec.repo,
                    prNumber: rec.prNumber,
                    expectedHeadSha: input.expectedHeadSha,
                    commitSubject: input.commitSubject,
                    commitBody: input.commitBody,
                });
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                return { success: false, error: `Squash merge failed: ${msg.slice(0, 320)}` };
            }

            rec.state = 'merged';
            rec.mergeCommitOid = mergeResult.mergeCommitOid ?? rec.mergeCommitOid;
            rec.pendingFixHeadSha = undefined;
            rec.pendingFixKind = undefined;
            rec.pendingFixFailedChecks = undefined;
            rec.lastErrorSummary = undefined;
            rec.updatedAt = now();
            await cleanupSubscriptionAndStream(input.sessionId, rec);
            await persistState();
            await publishStatusMap();

            if (input.followUpInSession) {
                try {
                    // The user can archive the conversation while GitHub is merging.
                    const current = await fetchEligibleSession(input.sessionId);
                    if (!current) throw new Error('Session no longer eligible for follow-up.');
                    if (!options.isWorkerAlive(input.sessionId)) {
                        if (canResumeDeadWorker(current.snapshot.metadata)) {
                            const resumed = await options.resumeSession(input.sessionId);
                            if (resumed.type !== 'success' || resumed.superseded) {
                                throw new Error(resumed.type === 'error' ? resumed.errorMessage : 'Unable to resume session');
                            }
                        } else {
                            throw new Error('Session worker exited and cannot be resumed automatically.');
                        }
                    }
                    if (!await fetchEligibleSession(input.sessionId)) throw new Error('Session changed before follow-up.');
                    const oidShort = rec.mergeCommitOid ? rec.mergeCommitOid.slice(0, 12) : undefined;
                    const safeBaseRef = sanitizeGitRefName(rec.baseRef);
                    const displayText = `【PR #${rec.prNumber} 已合并】请跟进后续发布/验证收尾${oidShort ? `（${oidShort}）` : ''}`;
                    const text = [
                        `PR #${rec.prNumber} (${rec.prUrl}) was squash-merged into \`${safeBaseRef}\`${oidShort ? ` as commit \`${oidShort}\`` : ''}.`,
                        'Please run any post-merge follow-up checks or release verification expected for this task (e.g., watching deploy/OTA workflows if applicable) and report back concisely.',
                    ].join('\n');
                    await options.deliverSessionMessage({
                        sessionId: input.sessionId,
                        localId: `pr-watch-merged:${rec.repo}#${rec.prNumber}:${rec.mergeCommitOid ?? input.expectedHeadSha}`,
                        text,
                        displayText,
                    });
                } catch (error) {
                    logger.debug(`[PR WATCH] Post-merge session follow-up skipped for ${input.sessionId}:`, error);
                }
            }

            return {
                success: true,
                snapshot: toPublicSnapshot(rec),
                ...(rec.mergeCommitOid ? { mergeCommitOid: rec.mergeCommitOid } : {}),
            };
        });
    }

    async function handleMcp(raw: unknown): Promise<PrWatchActionResponse> {
        const parsed = PrWatchMcpRequestSchema.safeParse(raw);
        if (!parsed.success) {
            return { success: false, error: 'Invalid watch_pr request.' };
        }
        const req: PrWatchMcpRequest = parsed.data;
        if (!isAuthorizedLiveWorkerForSession(req.sessionId, req.workerPid)) {
            return { success: false, error: 'Unauthorized watch_pr request for this session.' };
        }
        if (req.action === 'bind') {
            return bindPr({
                sessionId: req.sessionId,
                prUrl: req.prUrl,
                ...(req.autoFixCi !== undefined ? { autoFixCi: req.autoFixCi } : {}),
                ...(req.maxFixRounds !== undefined ? { maxFixRounds: req.maxFixRounds } : {}),
            });
        }
        const eligible = await fetchEligibleSession(req.sessionId);
        if (!eligible) {
            return { success: false, error: 'PR Watch is only available for active primary sessions on this machine.' };
        }
        if (req.action === 'unbind') {
            return unbindPr({ sessionId: req.sessionId });
        }
        const rec = getRecord(req.sessionId);
        return {
            success: true,
            snapshot: rec ? toPublicSnapshot(rec) : null,
            ...(rec?.mergeCommitOid ? { mergeCommitOid: rec.mergeCommitOid } : {}),
        };
    }

    function onSessionTurnCompleted(sessionId: string, workerPid?: number): Promise<void> {
        if (!isSafeSessionKey(sessionId) || disposed) return Promise.resolve();
        return enqueueForSession(sessionId, async () => {
            if (disposed) return;
            if (workerPid !== undefined && !isAuthorizedLiveWorkerForSession(sessionId, workerPid)) return;
            const rec = getRecord(sessionId);
            if (!rec || isTerminalState(rec.state)) return;
            if (!rec.pendingFixHeadSha || !rec.pendingFixKind) return;
            await executeAutoFixUnlocked(sessionId, rec.pendingFixHeadSha, rec.pendingFixKind, { fromTurnCompleted: true });
        });
    }

    function onWorkerExited(sessionId: string): Promise<void> {
        if (!isSafeSessionKey(sessionId) || disposed) return Promise.resolve();
        return enqueueForSession(sessionId, async () => {
            if (disposed) return;
            const rec = getRecord(sessionId);
            if (!rec || isTerminalState(rec.state)) return;
            if (!rec.pendingFixHeadSha || !rec.pendingFixKind) return;
            if (options.isWorkerAlive(sessionId)) return;
            await executeAutoFixUnlocked(sessionId, rec.pendingFixHeadSha, rec.pendingFixKind, { fromTurnCompleted: false });
        });
    }

    function onSessionUserStop(sessionId: string): void {
        if (!isSafeSessionKey(sessionId)) return;
        suppressedSessions.set(sessionId, now());
        clearCoalesce(sessionId);
        void enqueueForSession(sessionId, async () => {
            const rec = getRecord(sessionId);
            if (!rec || isTerminalState(rec.state)) return;
            rec.pendingFixHeadSha = undefined;
            rec.pendingFixKind = undefined;
            rec.pendingFixFailedChecks = undefined;
            if (rec.state === 'ci_failing_coalescing' || rec.state === 'fixing') {
                if (rec.mergeable === 'CONFLICTING') {
                    pushBoundedUnique(rec.handledConflictShas, rec.headSha);
                    rec.state = 'conflict';
                } else {
                    pushBoundedUnique(rec.handledHeadShas, rec.headSha);
                    rec.state = rec.watchMode === 'manual-refresh' ? 'manual_refresh' : 'watching';
                }
                rec.updatedAt = now();
                await persistState();
                await publishStatusMap();
            }
        });
    }

    function getSnapshot(sessionId: string): PrWatchSnapshot | null {
        const rec = getRecord(sessionId);
        return rec ? toPublicSnapshot(rec) : null;
    }

    async function flush(): Promise<void> {
        await Promise.allSettled([...sessionChains.values()]);
        await persistChain;
    }

    function dispose(): void {
        disposed = true;
        for (const sid of Array.from(activeStreams.keys())) {
            closeStream(sid);
        }
        for (const sid of Array.from(debounceTimers.keys())) {
            clearDebounce(sid);
        }
        for (const sid of Array.from(coalesceTimers.keys())) {
            clearCoalesce(sid);
        }
        for (const sid of Array.from(reconnectTimers.keys())) {
            clearReconnect(sid);
        }
    }

    return {
        load,
        start,
        republishStatusMap,
        bindPr,
        unbindPr,
        refreshPr,
        mergePr,
        handleMcp,
        onSessionTurnCompleted,
        onWorkerExited,
        onSessionUserStop,
        getSnapshot,
        getStatusMap,
        flush,
        dispose,
    };
}

export type PrWatchCoordinator = ReturnType<typeof createPrWatchCoordinator>;
