import { describe, expect, it, vi } from 'vitest';
import type { DelegatedTaskSummary } from '@slopus/happy-wire';
vi.mock('@/text', () => ({ t: (key: string) => key }));
import { delegatedActivity } from './delegatedActivity';

const task: DelegatedTaskSummary = { id: 'linked-task', parentSessionId: 'parent', title: 'Write README', roleName: 'README', agent: 'antigravity',
    version: 1, status: 'starting', startedAt: 10, updatedAt: 11, resultAvailable: false, cancelRequested: false };
describe('linked subagent presentation', () => {
    it('shows the actual executor without inventing a saved role or resolved default model', () => {
        expect(delegatedActivity(task, 0)).toMatchObject({ id: task.id, provider: 'antigravity', status: 'running' });
        expect(delegatedActivity(task, 0).currentAction).toContain('delegation.starting');
        expect(delegatedActivity(task, 0).model).toBeUndefined();
    });
    it('preserves waiting and failure context and uses only the task snapshot route', () => {
        expect(delegatedActivity({ ...task, status: 'waiting-for-input', model: 'Neon', effort: 'High' }, 0).currentAction).toContain('delegation.waiting');
        expect(delegatedActivity({ ...task, status: 'interrupted', error: 'Worker exited', finishedAt: 15 }, 0)).toMatchObject({ status: 'failed', failureSummary: 'Worker exited', completedAt: 15 });
    });
    it('surfaces revision budget, verdict severity counts, and awaiting-decision status from governance snapshots', () => {
        const activity = delegatedActivity(
            { ...task, status: 'completed', version: 3 },
            0,
            {
                taskId: task.id,
                parentSessionId: task.parentSessionId,
                version: 3,
                maxVersions: 3,
                maxRevisions: 2,
                approvedExtraRevisions: 0,
                severityGate: 'p0-p1-block',
                awaitingDecision: true,
                gateId: 'gate-1',
                gateReason: 'revision-limit-reached',
                gateHeadline: 'Revision budget reached',
                recommendedAction: 'accept',
                verdictCounts: { p0: 0, p1: 1, p2: 2 },
                updatedAt: 20,
            },
        );
        expect(activity.currentAction).toContain('v3/3');
        expect(activity.currentAction).toContain('delegation.awaitingDecision');
        expect(activity.currentAction).toContain('0 P0 · 1 P1');
    });
    it('attaches botAvatar only when a Steward Bot avatar is provided', () => {
        expect(delegatedActivity(task, 0).botAvatar).toBeUndefined();
        expect(delegatedActivity(task, 0, undefined, 'creator')).toMatchObject({
            id: task.id,
            provider: 'antigravity',
            botAvatar: 'creator',
        });
    });
});
