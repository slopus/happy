import { getSideChatMetadata, isUnpromotedSideChat, type PrWatchSnapshot, type SessionAutoResumeStatus, type StewardAutoAdvanceStatus } from '@slopus/happy-wire';
import type { Machine, Session } from '@/sync/storageTypes';
import { projectConversationSessions, type ConversationSessionProjection } from '@/sync/conversationSession';
import { readSessionPrWatch } from '@/sync/prWatchStatus';
import { isRetiredSession } from '@/sync/retiredSessions';
import { readSessionAutoResumeStatus } from '@/sync/sessionAutoResumeStatus';
import { isStewardAutoAdvanceAttentionStatus, readSessionStewardAutoAdvance } from '@/sync/stewardAutoAdvanceStatus';
import { readSessionSnooze, sessionWakeTime, type SessionSnooze } from '@/sync/sessionSnooze';
import { isActivityDismissedAt, readSessionActivityDismissed } from '@/sync/sessionActivityDismiss';
import { isMachineOnline } from '@/utils/machineUtils';
import { isDelegationWait } from '@/utils/sessionDelegation';
import { isArchivedLifecycleState } from '@/utils/sessionLifecycle';
import { resolveSessionState } from '@/utils/sessionUtils';

export type ActivityCategory = 'attention' | 'running' | 'unread' | 'unknown';
export type ActivityScope = { machineId: string; path: string; title: string; taskId?: string; directory?: string };

export type SessionAttentionReason =
    | 'permission_approval'
    | 'permission_question'
    | 'pr_ready_to_merge'
    | 'decision_gate'
    | 'auto_advance_needs_human'
    | 'auto_advance_safety_block'
    | 'auto_advance_step_limit'
    | 'auto_advance_error'
    | 'pr_conflict'
    | 'pr_exhausted'
    | 'auto_resume_exhausted'
    | 'auto_resume_skipped'
    | 'failed'
    | 'snooze_due';

export type SessionRunningReason =
    | 'auto_resuming'
    | 'auto_advancing'
    | 'pr_fixing'
    | 'pr_watching'
    | 'delegation_wait'
    | 'turn_running';

export interface SessionActivity {
    session: ConversationSessionProjection;
    executionSessionId: string;
    category: ActivityCategory;
    state: ReturnType<typeof resolveSessionState>['state'];
    connected: boolean;
    attentionReason?: SessionAttentionReason;
    attentionPriority?: number;
    permissionTool?: string;
    runningReason?: SessionRunningReason;
    prWatch?: PrWatchSnapshot;
    autoResume?: SessionAutoResumeStatus;
    autoAdvance?: StewardAutoAdvanceStatus;
    snooze?: SessionSnooze;
    snoozeWakeAt?: number | null;
    activityTimestamp: number;
    hasUnread: boolean;
}

export interface SessionSnoozedEntry {
    session: ConversationSessionProjection;
    executionSessionId: string;
    snooze: SessionSnooze;
    wakeAt: number | null;
    prWatch?: PrWatchSnapshot;
}

export interface SessionActivitySnapshot {
    rows: SessionActivity[];
    snoozed: SessionSnoozedEntry[];
    nextWakeAtMs: number | null;
}

export interface BuildSessionActivityOptions {
    machines?: Readonly<Record<string, Machine>>;
    nowMs?: number;
    excludeDelegatedTasks?: boolean;
}

export const activityCategories: ActivityCategory[] = ['attention', 'running', 'unread', 'unknown'];

export function isPrWatchAttentionSnapshot(watch: PrWatchSnapshot | null | undefined): boolean {
    if (!watch) return false;
    return watch.state === 'ready_to_merge' || watch.state === 'conflict' || watch.state === 'exhausted';
}

export function isPrWatchRunningSnapshot(watch: PrWatchSnapshot | null | undefined): boolean {
    if (!watch) return false;
    return watch.state === 'watching' || watch.state === 'ci_failing_coalescing' || watch.state === 'fixing';
}

export function isAutoResumeActiveStatus(status: SessionAutoResumeStatus | null | undefined): boolean {
    if (!status) return false;
    return status.state === 'scheduled' || status.state === 'resuming';
}

function toSessionMap(input: readonly Session[] | Readonly<Record<string, Session>>): Record<string, Session> {
    if (Array.isArray(input)) {
        const map: Record<string, Session> = {};
        for (const session of input) {
            if (session && typeof session.id === 'string') {
                map[session.id] = session;
            }
        }
        return map;
    }
    return input as Record<string, Session>;
}

function resolveNonPermissionState(session: Session) {
    if (!session.agentState?.requests) return resolveSessionState(session);
    return resolveSessionState({
        ...session,
        agentState: { ...session.agentState, requests: undefined },
    });
}

function readProjectedPrWatch(
    machine: Machine | undefined,
    executionSessionId: string,
): PrWatchSnapshot | null {
    // Only the active execution worker can own a live PR Watch (matches SessionView / SessionPrWatchSection).
    if (!machine) return null;
    return readSessionPrWatch(machine, executionSessionId);
}

function readProjectedAutoResume(
    machine: Machine | undefined,
    executionSessionId: string,
    turnStatus: NonNullable<Session['agentState']>['turnStatus'],
): SessionAutoResumeStatus | null {
    if (!machine) return null;
    return readSessionAutoResumeStatus(machine, executionSessionId, turnStatus);
}

function pickTimestamp(...candidates: Array<number | null | undefined>): number {
    for (const value of candidates) {
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
            return value;
        }
    }
    return 0;
}

/**
 * Account-scoped unified cross-session activity engine:
 * pure O(N) projection over session headers + machine daemonState (P0 auto-resume & P1 PR watch) + snooze.
 * Zero transcript loading, zero side effects, zero polling timers.
 */
export function evaluateSessionActivity(
    sessionsInput: readonly Session[] | Readonly<Record<string, Session>>,
    unread: ReadonlySet<string>,
    transportConnected: boolean,
    options?: BuildSessionActivityOptions,
): SessionActivitySnapshot {
    const sessionMap = toSessionMap(sessionsInput);
    const projected = projectConversationSessions(sessionMap);
    const nowMs = options?.nowMs ?? Date.now();
    const excludeDelegatedTasks = options?.excludeDelegatedTasks ?? true;
    const machines = options?.machines;

    const rows: SessionActivity[] = [];
    const snoozed: SessionSnoozedEntry[] = [];
    let nextWakeAtMs: number | null = null;

    const noteNextWake = (dueAt: number | null | undefined) => {
        if (typeof dueAt !== 'number' || !Number.isFinite(dueAt) || dueAt <= nowMs) return;
        if (nextWakeAtMs === null || dueAt < nextWakeAtMs) {
            nextWakeAtMs = dueAt;
        }
    };

    for (const session of projected) {
        const rawRoot = sessionMap[session.id] ?? session;
        if (isRetiredSession(session) || isRetiredSession(rawRoot)) continue;
        if (
            isArchivedLifecycleState(session.metadata?.lifecycleState)
            || isArchivedLifecycleState(rawRoot.metadata?.lifecycleState)
        ) {
            continue;
        }
        if (session.metadata?.conversationDeletePlan || rawRoot.metadata?.conversationDeletePlan) continue;
        if (excludeDelegatedTasks && (session.metadata?.delegatedTask || rawRoot.metadata?.delegatedTask)) continue;
        if (isUnpromotedSideChat(session) && getSideChatMetadata(session)?.preparing === true) continue;

        const executionSessionId = session.executionSessionId ?? session.id;
        const rawExec = sessionMap[executionSessionId] ?? session;

        // Preserve logical root ownership (goalBoard binding & custom title) across cross-agent switches.
        const projectedSession: ConversationSessionProjection = (
            executionSessionId !== session.id
            && session.metadata
            && ((rawRoot.metadata?.goalBoard && !session.metadata.goalBoard) || (rawRoot.metadata?.name && !session.metadata.name))
        )
            ? {
                ...session,
                metadata: {
                    ...session.metadata,
                    ...(rawRoot.metadata?.goalBoard && !session.metadata.goalBoard ? { goalBoard: rawRoot.metadata.goalBoard } : {}),
                    ...(rawRoot.metadata?.name && !session.metadata.name ? { name: rawRoot.metadata.name } : {}),
                },
            }
            : session;

        // Snooze & dismiss watermarks live on the logical root session metadata; execution state lives on the active worker.
        const snooze = readSessionSnooze(rawRoot.metadata);
        const dismissed = readSessionActivityDismissed(rawRoot.metadata);
        const snoozeWakeAt = snooze ? sessionWakeTime(snooze, rawExec) : undefined;
        const isActivelySnoozed = Boolean(snooze && (snoozeWakeAt === null || (snoozeWakeAt !== undefined && snoozeWakeAt > nowMs)));
        const isSnoozeDue = Boolean(snooze && snoozeWakeAt !== null && snoozeWakeAt !== undefined && snoozeWakeAt <= nowMs);
        if (isActivelySnoozed) {
            noteNextWake(snoozeWakeAt);
        }

        const machineId = projectedSession.metadata?.machineId ?? rawRoot.metadata?.machineId;
        const machine = machineId && machines && Object.prototype.hasOwnProperty.call(machines, machineId)
            ? machines[machineId]
            : undefined;
        const machineOnline = Boolean(machine && isMachineOnline(machine));
        const prWatch = readProjectedPrWatch(machine, executionSessionId);
        const autoResume = readProjectedAutoResume(machine, executionSessionId, projectedSession.agentState?.turnStatus);
        const autoAdvance = machine ? readSessionStewardAutoAdvance(machine, executionSessionId) : null;
        const hasUnread = (projectedSession.conversationSessionIds ?? [projectedSession.id]).some(id => unread.has(id));

        const resolved = resolveSessionState(projectedSession);
        const nonPerm = resolveNonPermissionState(projectedSession);
        const sessionConnected = transportConnected && resolved.isConnected;
        const daemonConnected = transportConnected && machineOnline;

        const sharedMeta = {
            session: projectedSession,
            executionSessionId,
            ...(prWatch ? { prWatch } : {}),
            ...(autoResume ? { autoResume } : {}),
            ...(autoAdvance ? { autoAdvance } : {}),
            ...(snooze ? { snooze, snoozeWakeAt } : {}),
            hasUnread,
        };

        // 1. Un-snoozed permission / AskUserQuestion requests (highest priority: 0).
        const rawRequests = session.agentState?.requests;
        const activeRequests = rawRequests && typeof rawRequests === 'object'
            ? Object.entries(rawRequests).filter(([reqId]) => !(isActivelySnoozed && snooze?.questions?.includes(reqId)))
            : [];
        if (activeRequests.length > 0) {
            const firstApproval = activeRequests.find(([, req]) => req?.tool !== 'AskUserQuestion');
            const latestReqAt = activeRequests.reduce((max, [, req]) => {
                const ts = typeof req?.createdAt === 'number' && Number.isFinite(req.createdAt) ? req.createdAt : 0;
                return ts > max ? ts : max;
            }, 0);
            rows.push({
                ...sharedMeta,
                category: 'attention',
                state: 'permission_required',
                connected: sessionConnected,
                attentionReason: firstApproval ? 'permission_approval' : 'permission_question',
                attentionPriority: 0,
                ...(firstApproval?.[1]?.tool ? { permissionTool: firstApproval[1].tool } : {}),
                activityTimestamp: pickTimestamp(latestReqAt, session.updatedAt, session.activeAt),
            });
            continue;
        }

        // 2. P1 PR Watch ready_to_merge (priority: 1).
        const prBreaksSnooze = Boolean(prWatch && (!isActivelySnoozed || (snooze && prWatch.updatedAt > snooze.at)));
        if (prWatch?.state === 'ready_to_merge' && prBreaksSnooze) {
            rows.push({
                ...sharedMeta,
                category: 'attention',
                state: nonPerm.state,
                connected: daemonConnected || sessionConnected,
                attentionReason: 'pr_ready_to_merge',
                attentionPriority: 1,
                activityTimestamp: pickTimestamp(prWatch.updatedAt, session.updatedAt, session.activeAt),
            });
            continue;
        }

        // 3. Delegation input or governance Decision Gate (priority: 2).
        const awaitingGovTasks = session.metadata?.delegationGovernanceV1?.tasks?.filter(task => task.awaitingDecision) ?? [];
        if (nonPerm.state === 'delegation_input' || awaitingGovTasks.length > 0) {
            const latestGateAt = awaitingGovTasks.reduce((max, task) => (
                typeof task.updatedAt === 'number' && Number.isFinite(task.updatedAt) && task.updatedAt > max ? task.updatedAt : max
            ), 0);
            rows.push({
                ...sharedMeta,
                category: 'attention',
                state: nonPerm.state,
                connected: sessionConnected,
                attentionReason: 'decision_gate',
                attentionPriority: 2,
                activityTimestamp: pickTimestamp(latestGateAt, projectedSession.updatedAt, projectedSession.activeAt),
            });
            continue;
        }

        // 3.5. Per-session Auto-Advance paused on human decision / safety block / step limit (priority: 2.5).
        if (isStewardAutoAdvanceAttentionStatus(autoAdvance)) {
            const aaAt = autoAdvance!.updatedAt;
            if (!isActivityDismissedAt(dismissed, aaAt) && (!isActivelySnoozed || (snooze && aaAt > snooze.at))) {
                const attentionReason: SessionAttentionReason = autoAdvance!.stopReason === 'safety_block'
                    ? 'auto_advance_safety_block'
                    : autoAdvance!.stopReason === 'step_limit'
                        ? 'auto_advance_step_limit'
                        : (autoAdvance!.stopReason === 'error' || autoAdvance!.stopReason === 'session_offline')
                            ? 'auto_advance_error'
                            : 'auto_advance_needs_human';
                rows.push({
                    ...sharedMeta,
                    category: 'attention',
                    state: nonPerm.state,
                    connected: daemonConnected || sessionConnected,
                    attentionReason,
                    attentionPriority: 2,
                    activityTimestamp: pickTimestamp(aaAt, session.updatedAt, session.activeAt),
                });
                continue;
            }
        }

        // 4. P1 PR Watch blocked (conflict or CI auto-fix exhausted) (priority: 3).
        if ((prWatch?.state === 'conflict' || prWatch?.state === 'exhausted') && prBreaksSnooze) {
            rows.push({
                ...sharedMeta,
                category: 'attention',
                state: nonPerm.state,
                connected: daemonConnected || sessionConnected,
                attentionReason: prWatch.state === 'conflict' ? 'pr_conflict' : 'pr_exhausted',
                attentionPriority: 3,
                activityTimestamp: pickTimestamp(prWatch.updatedAt, session.updatedAt, session.activeAt),
            });
            continue;
        }

        // 5. Failed turn: if P0 auto-resume is actively handling it, show as running (zero false alarm);
        //    otherwise surface in attention with exact exhausted/skipped/failed cause (priority: 4).
        if (nonPerm.state === 'failed') {
            if (isAutoResumeActiveStatus(autoResume)) {
                rows.push({
                    ...sharedMeta,
                    category: daemonConnected ? 'running' : 'unknown',
                    state: 'failed',
                    connected: daemonConnected,
                    runningReason: 'auto_resuming',
                    activityTimestamp: pickTimestamp(autoResume?.updatedAt, session.agentState?.turnStatus?.updatedAt, session.updatedAt),
                });
                continue;
            }
            const failAt = Math.max(
                pickTimestamp(projectedSession.agentState?.turnStatus?.updatedAt, projectedSession.activeAt, projectedSession.updatedAt),
                autoResume?.updatedAt ?? 0,
            );
            if (!isActivityDismissedAt(dismissed, failAt) && (!isActivelySnoozed || (snooze && failAt > snooze.at))) {
                const attentionReason: SessionAttentionReason = autoResume?.state === 'exhausted'
                    ? 'auto_resume_exhausted'
                    : autoResume?.state === 'skipped'
                        ? 'auto_resume_skipped'
                        : 'failed';
                rows.push({
                    ...sharedMeta,
                    category: 'attention',
                    state: 'failed',
                    connected: sessionConnected,
                    attentionReason,
                    attentionPriority: 4,
                    activityTimestamp: failAt,
                });
                continue;
            }
        }

        // 6. Active running turn, delegation wait, or queued messages.
        const turnUnfinished = isDelegationWait(nonPerm.state)
            || session.thinking
            || session.agentState?.turnStatus?.status === 'running'
            || (session.agentState?.queuedMessages ?? 0) > 0;
        if (turnUnfinished) {
            // Exclude session.updatedAt when execution timestamps exist so metadata edits
            // (such as writing sessionActivityDismissed itself) never un-dismiss a stale session.
            const execRunningAt = Math.max(
                session.agentState?.turnStatus?.updatedAt ?? 0,
                session.lastMessageAt ?? 0,
                session.thinkingAt ?? 0,
                session.activeAt ?? 0,
            );
            const runningAt = execRunningAt > 0 ? execRunningAt : pickTimestamp(session.updatedAt);
            const isDismissedDisconnectedTurn = transportConnected
                && !resolved.isConnected
                && isActivityDismissedAt(dismissed, runningAt);
            if (!isDismissedDisconnectedTurn) {
                rows.push({
                    ...sharedMeta,
                    category: sessionConnected ? 'running' : 'unknown',
                    state: nonPerm.state,
                    connected: sessionConnected,
                    runningReason: isDelegationWait(nonPerm.state) ? 'delegation_wait' : 'turn_running',
                    activityTimestamp: runningAt,
                });
                continue;
            }
        }

        // 7. Active daemon-side P1 PR watch (watching / coalescing / auto-fixing CI).
        if (isPrWatchRunningSnapshot(prWatch)) {
            rows.push({
                ...sharedMeta,
                category: daemonConnected ? 'running' : 'unknown',
                state: nonPerm.state,
                connected: daemonConnected,
                runningReason: prWatch!.state === 'fixing' ? 'pr_fixing' : 'pr_watching',
                activityTimestamp: pickTimestamp(prWatch!.updatedAt, session.updatedAt),
            });
            continue;
        }

        // 7.5. Active daemon-side Auto-Advance judging/countdown/delivering.
        if (autoAdvance?.enabled && (autoAdvance.phase === 'judging' || autoAdvance.phase === 'countdown' || autoAdvance.phase === 'delivering')) {
            rows.push({
                ...sharedMeta,
                category: daemonConnected ? 'running' : 'unknown',
                state: nonPerm.state,
                connected: daemonConnected,
                runningReason: 'auto_advancing',
                activityTimestamp: pickTimestamp(autoAdvance.updatedAt, session.updatedAt),
            });
            continue;
        }

        // 8. Due snooze reminder surfaces cleanly into attention (priority: 5).
        if (isSnoozeDue) {
            rows.push({
                ...sharedMeta,
                category: 'attention',
                state: nonPerm.state,
                connected: sessionConnected,
                attentionReason: 'snooze_due',
                attentionPriority: 5,
                activityTimestamp: pickTimestamp(snoozeWakeAt ?? undefined, session.updatedAt),
            });
            continue;
        }

        // 9. Actively snoozed sessions stay tucked in snoozed disclosure until wakeAt.
        if (isActivelySnoozed && snooze) {
            snoozed.push({
                session: projectedSession,
                executionSessionId,
                snooze,
                wakeAt: snoozeWakeAt ?? null,
                ...(prWatch ? { prWatch } : {}),
            });
            continue;
        }

        // 10. Passive completed/unread results (never inflate the urgent attention badge).
        if (hasUnread) {
            rows.push({
                ...sharedMeta,
                category: 'unread',
                state: nonPerm.state,
                connected: sessionConnected,
                activityTimestamp: pickTimestamp(session.agentState?.turnStatus?.updatedAt, session.lastMessageAt, session.updatedAt),
            });
        }
    }

    rows.sort((a, b) => {
        if (a.category === 'attention' && b.category === 'attention') {
            const pa = a.attentionPriority ?? 99;
            const pb = b.attentionPriority ?? 99;
            if (pa !== pb) return pa - pb;
        }
        if (b.activityTimestamp !== a.activityTimestamp) {
            return b.activityTimestamp - a.activityTimestamp;
        }
        return b.session.updatedAt - a.session.updatedAt || a.session.id.localeCompare(b.session.id);
    });

    snoozed.sort((a, b) => (a.wakeAt ?? Infinity) - (b.wakeAt ?? Infinity) || a.session.id.localeCompare(b.session.id));

    return { rows, snoozed, nextWakeAtMs };
}

/** Backward-compatible helper returning only the classified active rows. */
export function buildSessionActivity(
    sessions: readonly Session[] | Readonly<Record<string, Session>>,
    unread: ReadonlySet<string>,
    transportConnected: boolean,
    options?: BuildSessionActivityOptions,
): SessionActivity[] {
    return evaluateSessionActivity(sessions, unread, transportConnected, options).rows;
}

export function countSessionActivity(rows: readonly SessionActivity[]): Record<ActivityCategory, number> {
    const counts = { attention: 0, running: 0, unread: 0, unknown: 0 };
    for (const row of rows) counts[row.category]++;
    return counts;
}

const normalize = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');

export function matchesActivityScope({ session }: Pick<SessionActivity, 'session'>, scope: ActivityScope): boolean {
    const metadata = session.metadata;
    if (!metadata || metadata.machineId !== scope.machineId) return false;
    const owner = metadata.goalBoard;
    if (scope.taskId) {
        if (owner) return normalize(owner.featurePath) === normalize(scope.path) && owner.taskId === scope.taskId;
        return !!scope.directory && normalize(metadata.path) === normalize(scope.directory);
    }
    const path = normalize(owner?.featurePath ?? metadata.path), root = normalize(scope.path);
    return path === root || path.startsWith(`${root}/`);
}
