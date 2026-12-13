import type { DelegatedTaskSummary } from '@slopus/happy-wire';
import type { AgentState } from '@/sync/storageTypes';

export type DelegationWait = 'waiting_review' | 'waiting_delegation' | 'delegation_input';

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
        lifecycleState?: string;
    } | null;
    agentState?: {
        turnStatus?: { status: string; updatedAt?: number };
        delegationHandoffs?: AgentState['delegationHandoffs'];
    } | null;
};

// A task's title/role only refines the label. Neither status nor message delivery
// depends on assistant prose or on loading the conversation's transcript.
const reviewLabel = /评审|审查|审核|复核|审计|評審|審查|審核|複核|審計|\b(?:review(?:er|ing)?|audit(?:or|ing)?)\b/i;

export function getDelegationWait(session: DelegationSession): DelegationWait | undefined {
    const { metadata, agentState } = session;
    const tasks = metadata?.delegationV2?.tasks ?? metadata?.delegatedTasks;
    const owner = session.executionSessionId ?? session.id;
    if (!owner || !tasks?.length || metadata?.lifecycleState === 'archived' || metadata?.lifecycleState === 'archiveRequested') return;
    const turn = agentState?.turnStatus;
    const handoffs = agentState?.delegationHandoffs?.length
        ? new Map(agentState.delegationHandoffs.map(item => [item.taskId, item])) : undefined;
    let wait: DelegationWait | undefined;
    for (const task of tasks) {
        if (task.parentSessionId !== owner) continue;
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
        wait = wait !== 'waiting_delegation' && reviewLabel.test(task.title + ' ' + task.roleName)
            ? 'waiting_review' : 'waiting_delegation';
    }
    return wait;
}
