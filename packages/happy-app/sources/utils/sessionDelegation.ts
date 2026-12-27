import { DelegationBatchesSnapshotV1Schema, type DelegatedTaskSummary, type DelegationBatchSummary } from '@slopus/happy-wire';
import type { AgentState } from '@/sync/storageTypes';

export type DelegationWait = 'waiting_review' | 'waiting_delegation' | 'delegation_input';

export interface DelegatedTaskSessionMetadata {
    taskId?: string;
    parentSessionId?: string;
}

export interface ParentDelegatedChildSummary {
    childSessionIds?: readonly string[];
    inputChildSessionIds?: readonly string[];
    interruptedChildSessionIds?: readonly string[];
}

export interface DelegatedChildAttentionRow {
    state?: string;
    isConnected?: boolean;
    executionPriority?: number;
    hasDecisionGate?: boolean;
    failedDismissed?: boolean;
    disconnectedDismissed?: boolean;
}

function nonEmptyString(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Extracts normalized `delegatedTask` ownership metadata from a Session,
 * SessionRowData, or raw Metadata object. Returns null for ordinary sessions,
 * user forks (which only carry `parentSessionId`), and explicit `start_session`
 * linked children (`linkedChildSession: true`).
 */
export function getDelegatedTaskMetadata(value: unknown): DelegatedTaskSessionMetadata | null {
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    const container = 'delegatedTask' in record
        ? record
        : (record.metadata && typeof record.metadata === 'object'
            ? record.metadata as Record<string, unknown>
            : null);
    if (!container) return null;
    const raw = container.delegatedTask;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const taskRecord = raw as Record<string, unknown>;
    const taskId = nonEmptyString(taskRecord.taskId);
    const parentSessionId = nonEmptyString(taskRecord.parentSessionId) ?? nonEmptyString(container.parentSessionId);
    if (!taskId && !parentSessionId) return null;
    return {
        ...(taskId ? { taskId } : {}),
        ...(parentSessionId ? { parentSessionId } : {}),
    };
}

export function isDelegatedTaskSession(value: unknown): boolean {
    return getDelegatedTaskMetadata(value) !== null;
}

/**
 * Delegated child sessions that need human intervention or are in an abnormal
 * state must never be silently hidden in the sidebar.
 */
export function delegatedTaskNeedsSidebarAttention(row: DelegatedChildAttentionRow): boolean {
    if (row.state === 'permission_required' || row.state === 'delegation_input' || row.hasDecisionGate === true) {
        return true;
    }
    if (row.state === 'failed' && row.failedDismissed !== true) {
        return true;
    }
    return row.isConnected === false
        && row.disconnectedDismissed !== true
        && (isSessionInProgress(row.state) || row.executionPriority === 0);
}

export function isDelegationWait(state?: string): state is DelegationWait {
    return state === 'waiting_review' || state === 'waiting_delegation' || state === 'delegation_input';
}

export function isSessionInProgress(state?: string): state is 'running' | DelegationWait {
    return state === 'running' || isDelegationWait(state);
}

type DelegationSession = {
    id?: string;
    executionSessionId?: string;
    metadata?: {
        delegationV2?: { tasks: DelegatedTaskSummary[] };
        delegatedTasks?: DelegatedTaskSummary[];
        delegationBatchesV1?: unknown;
        lifecycleState?: string;
    } | null;
    agentState?: {
        turnStatus?: { status: string; updatedAt?: number };
        delegationHandoffs?: AgentState['delegationHandoffs'];
        delegationBatchHandoffs?: AgentState['delegationBatchHandoffs'];
    } | null;
};

// A task's title/role only refines the label. Neither status nor message delivery
// depends on assistant prose or on loading the conversation's transcript.
const reviewLabel = /评审|审查|审核|复核|审计|評審|審查|審核|複核|審計|\b(?:review(?:er|ing)?|audit(?:or|ing)?)\b/i;

function parseDelegationBatches(raw: unknown): DelegationBatchSummary[] {
    if (!raw || typeof raw !== 'object') return [];
    const parsed = DelegationBatchesSnapshotV1Schema.safeParse(raw);
    return parsed.success ? parsed.data.batches : [];
}

function mergeDelegationWait(current: DelegationWait | undefined, isReview: boolean): DelegationWait {
    return current !== 'waiting_delegation' && isReview ? 'waiting_review' : 'waiting_delegation';
}

function taskVersionKey(taskId: string, version: number): string {
    return `${taskId}:${version}`;
}

export function getDelegationWait(session: DelegationSession): DelegationWait | undefined {
    const { metadata, agentState } = session;
    const owner = session.executionSessionId ?? session.id;
    if (!owner || metadata?.lifecycleState === 'archived' || metadata?.lifecycleState === 'archiveRequested') return;
    const tasks = metadata?.delegationV2?.tasks ?? metadata?.delegatedTasks ?? [];
    const batches = parseDelegationBatches(metadata?.delegationBatchesV1)
        .filter(batch => batch.parentSessionId === owner);
    if (!tasks.length && !batches.length) return;

    const turn = agentState?.turnStatus;
    const handoffs = agentState?.delegationHandoffs?.length
        ? new Map(agentState.delegationHandoffs.map(item => [item.taskId, item])) : undefined;
    const batchHandoffs = agentState?.delegationBatchHandoffs?.length
        ? new Map(agentState.delegationBatchHandoffs.map(item => [item.batchId, item])) : undefined;

    const liveOwnerTasksByKey = new Map<string, DelegatedTaskSummary>();
    for (const task of tasks) {
        if (task.parentSessionId !== owner) continue;
        liveOwnerTasksByKey.set(taskVersionKey(task.id, task.version), task);
    }

    const batchTaskKeys = new Set<string>();
    for (const batch of batches) {
        for (const member of batch.members) {
            batchTaskKeys.add(taskVersionKey(member.taskId, member.version));
        }
        if (batch.judge) {
            batchTaskKeys.add(taskVersionKey(batch.judge.taskId, batch.judge.version));
        }
    }

    let wait: DelegationWait | undefined;
    for (const batch of batches) {
        if (batch.status === 'cancelled' || batch.status === 'failed') continue;
        const revision = Math.max(1, batch.sealedRevision);
        const rawBatchHandoff = batchHandoffs?.get(batch.id);
        const batchHandoff = rawBatchHandoff && rawBatchHandoff.revision === revision ? rawBatchHandoff : undefined;
        const isReview = batch.mode === 'blind-review' || reviewLabel.test(batch.title);

        if (batch.status === 'running' || batch.status === 'sealed' || batch.status === 'judging') {
            if (batchHandoff?.received === true) continue;
            if (batch.status === 'running') {
                const needsInput = batch.members.some(member => {
                    if (member.status === 'waiting-for-input') return true;
                    if (member.status !== 'starting' && member.status !== 'running') return false;
                    return liveOwnerTasksByKey.get(taskVersionKey(member.taskId, member.version))?.status === 'waiting-for-input';
                });
                if (needsInput) return 'delegation_input';
            } else if (batch.status === 'judging' && batch.judge) {
                const judgeNeedsInput = batch.judge.status === 'waiting-for-input'
                    || ((batch.judge.status === 'starting' || batch.judge.status === 'running')
                        && liveOwnerTasksByKey.get(taskVersionKey(batch.judge.taskId, batch.judge.version))?.status === 'waiting-for-input');
                if (judgeNeedsInput) return 'delegation_input';
            }
            wait = mergeDelegationWait(wait, isReview);
            continue;
        }

        if (batch.status === 'completed' || batch.status === 'sealed-no-judge') {
            const batchFinishedAt = batch.finishedAt ?? batch.sealedAt;
            // New CLI publishes explicit batch handoffs. For older CLI sessions
            // that only persisted stale per-member handoffs, fall back to the
            // batch completion timestamp vs the parent's completed turn.
            const awaitingParent = batchHandoff
                ? !batchHandoff.received
                : turn?.status === 'completed' && batchFinishedAt !== undefined
                    && turn.updatedAt !== undefined && batchFinishedAt > turn.updatedAt;
            if (!awaitingParent) continue;
            wait = mergeDelegationWait(wait, isReview);
        }
    }

    for (const task of tasks) {
        if (task.parentSessionId !== owner) continue;
        if (batchTaskKeys.has(taskVersionKey(task.id, task.version))) continue;
        if (task.status === 'waiting-for-input') return 'delegation_input';
        if (task.status === 'completed' || task.status === 'failed' || task.status === 'interrupted') {
            // A finished child can precede the wake-up of its parent. Older
            // workers only publish timestamps; use the actual finish, never
            // later metadata edits, as the fallback completion boundary.
            const handoff = handoffs?.get(task.id);
            const awaitingParent = handoff && handoff.version === task.version
                ? !handoff.received
                : task.status === 'completed' && turn?.status === 'completed' && task.finishedAt !== undefined
                    && turn.updatedAt !== undefined && task.finishedAt > turn.updatedAt;
            if (!awaitingParent) continue;
        } else if (task.status !== 'starting' && task.status !== 'running') {
            continue;
        }
        wait = mergeDelegationWait(wait, reviewLabel.test(task.title + ' ' + task.roleName));
    }
    return wait;
}

export function getParentDelegatedChildSummary(
    session: DelegationSession & { conversationSessionIds?: readonly string[] },
): ParentDelegatedChildSummary {
    const tasks = session.metadata?.delegationV2?.tasks ?? session.metadata?.delegatedTasks;
    if (!tasks?.length) return {};
    const memberIds = new Set<string>();
    if (session.id) memberIds.add(session.id);
    if (session.executionSessionId) memberIds.add(session.executionSessionId);
    for (const memberId of session.conversationSessionIds ?? []) {
        if (memberId) memberIds.add(memberId);
    }
    const childIds = new Set<string>();
    const inputChildIds = new Set<string>();
    const interruptedChildIds = new Set<string>();
    for (const task of tasks) {
        if (!task) continue;
        if (task.parentSessionId && memberIds.size > 0 && !memberIds.has(task.parentSessionId)) continue;
        const childId = nonEmptyString(task.childSessionId);
        if (!childId || memberIds.has(childId)) continue;
        childIds.add(childId);
        if (task.status === 'waiting-for-input') {
            inputChildIds.add(childId);
        } else if (task.status === 'interrupted') {
            interruptedChildIds.add(childId);
        }
    }
    return {
        ...(childIds.size > 0 ? { childSessionIds: [...childIds] } : {}),
        ...(inputChildIds.size > 0 ? { inputChildSessionIds: [...inputChildIds] } : {}),
        ...(interruptedChildIds.size > 0 ? { interruptedChildSessionIds: [...interruptedChildIds] } : {}),
    };
}
