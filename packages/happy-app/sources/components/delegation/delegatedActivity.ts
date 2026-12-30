import type { DelegatedTaskSummary, DelegationTaskGovernanceSummary, StewardBotMascot } from '@slopus/happy-wire';
import type { SubagentConversationActivity } from '@/utils/conversationActivity';
import { t } from '@/text';

function formatGovernanceBits(governance?: DelegationTaskGovernanceSummary): string[] {
    if (!governance) return [];
    const bits: string[] = [`v${governance.version}/${governance.maxVersions}`];
    if (governance.awaitingDecision) {
        bits.push(t('delegation.awaitingDecision'));
    } else if (governance.p2OnlyAutoApproved) {
        bits.push(t('delegation.p2AutoApproved'));
    }
    if (governance.verdictCounts) {
        const { p0, p1, p2 } = governance.verdictCounts;
        if (p0 > 0 || p1 > 0) bits.push(`${p0} P0 · ${p1} P1`);
        else if (p2 > 0) bits.push(`${p2} P2`);
    }
    return bits;
}

/** Reuse native subagent presentation without inserting external sessions into its tool tree. */
export function delegatedActivity(
    task: DelegatedTaskSummary,
    order: number,
    governance?: DelegationTaskGovernanceSummary,
    botAvatar?: StewardBotMascot | null,
): SubagentConversationActivity {
    const status = task.status === 'completed' ? 'completed' : task.status === 'cancelled' ? 'cancelled'
        : task.status === 'failed' || task.status === 'interrupted' ? 'failed' : 'running';
    return {
        kind: 'subagent', id: task.id, title: task.title, status, depth: 0, order,
        updatedAt: task.updatedAt, startedAt: task.startedAt,
        completedAt: task.finishedAt, provider: task.agent,
        ...(botAvatar ? { botAvatar } : {}),
        model: task.model, effort: task.effort,
        currentAction: task.error || [
            task.status === 'waiting-for-input' ? t('delegation.waiting')
                : task.status === 'starting' ? t('delegation.starting') : null,
            ...formatGovernanceBits(governance),
            task.roleName, task.model, task.effort,
        ].filter(Boolean).join(' · ') || null,
        failureSummary: task.error,
    };
}
