import { describe, expect, it } from 'vitest';
import {
    DelegateBatchToolInputSchema,
    DelegationBatchRequestSchema,
    DelegationBatchesSnapshotV1Schema,
    ManageDelegationBatchToolInputSchema,
    isDelegationBatchFinal,
    isDelegationBatchMemberTerminal,
} from './delegationBatch';

describe('delegationBatch wire schemas', () => {
    it('validates explicit blind-review batch launch for all three artifact kinds', () => {
        const gitCommit = DelegateBatchToolInputSchema.parse({
            requestId: 'batch-req-1',
            intent: 'explicit',
            title: 'Blind review PR 2A',
            artifact: { kind: 'git-commit', baseCommit: 'origin/main', targetCommit: 'HEAD', rubric: 'Check P0/P1/P2' },
            reviewers: [
                { route: { agent: 'codex', model: 'gpt-6.3' }, label: 'Codex review' },
                { route: { agent: 'antigravity', model: 'gemini-4-neon' } },
            ],
        });
        expect(gitCommit.mode).toBe('blind-review');
        expect(gitCommit.reviewers).toHaveLength(2);

        const gitPatch = DelegateBatchToolInputSchema.parse({
            requestId: 'batch-req-2',
            intent: 'explicit',
            title: 'Blind review local diff',
            artifact: { kind: 'git-patch', includeUntracked: true },
            reviewers: [
                { roleId: 'reviewer-codex' },
                { roleId: 'reviewer-agy' },
            ],
            judge: 'none',
        });
        expect(gitPatch.judge).toBe('none');

        const doc = DelegateBatchToolInputSchema.parse({
            requestId: 'batch-req-3',
            intent: 'explicit',
            title: 'Compare 3 architecture options',
            mode: 'parallel-proposals',
            artifact: { kind: 'document', subject: 'Design Phase 2 convergence', referenceFiles: ['docs/spec.md'] },
            reviewers: [
                { route: { agent: 'codex' } },
                { route: { agent: 'antigravity' } },
                { route: { agent: 'antigravity', model: 'claude-opus' } },
            ],
            judge: { route: { agent: 'codex' }, instructions: 'Compare trade-offs strictly by evidence' },
            minCompleted: 2,
            deadlineMs: 300_000,
        });
        expect(doc.minCompleted).toBe(2);
    });

    it('rejects automatic intent, single reviewer, invalid git rev flags, and minCompleted > reviewers', () => {
        expect(DelegateBatchToolInputSchema.safeParse({
            requestId: 'r1',
            intent: 'automatic',
            title: 'Auto',
            artifact: { kind: 'document', subject: 'x' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        }).success).toBe(false);

        expect(DelegateBatchToolInputSchema.safeParse({
            requestId: 'r2',
            intent: 'explicit',
            title: 'Too few',
            artifact: { kind: 'document', subject: 'x' },
            reviewers: [{ route: { agent: 'codex' } }],
        }).success).toBe(false);

        expect(DelegateBatchToolInputSchema.safeParse({
            requestId: 'r3',
            intent: 'explicit',
            title: 'Bad rev',
            artifact: { kind: 'git-commit', targetCommit: '--upload-pack=evil' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        }).success).toBe(false);

        expect(DelegateBatchToolInputSchema.safeParse({
            requestId: 'r4',
            intent: 'explicit',
            title: 'Bad quorum',
            artifact: { kind: 'document', subject: 'x' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            minCompleted: 3,
        }).success).toBe(false);
    });

    it('validates manage_delegation_batch actions and explicit member/batch terminal helpers', () => {
        expect(ManageDelegationBatchToolInputSchema.parse({ action: 'read', batchId: 'b1' })).toEqual({ action: 'read', batchId: 'b1' });
        expect(ManageDelegationBatchToolInputSchema.parse({ action: 'seal', batchId: 'b1' })).toEqual({ action: 'seal', batchId: 'b1' });
        expect(ManageDelegationBatchToolInputSchema.parse({ action: 'cancel', batchId: 'b1', slotId: 'reviewer-B' })).toEqual({
            action: 'cancel', batchId: 'b1', slotId: 'reviewer-B',
        });
        expect(ManageDelegationBatchToolInputSchema.safeParse({ action: 'cancel', batchId: 'b1', slotId: 'bad-slot' }).success).toBe(false);

        expect(isDelegationBatchMemberTerminal('waiting-for-input')).toBe(false);
        expect(isDelegationBatchMemberTerminal('running')).toBe(false);
        expect(isDelegationBatchMemberTerminal('completed')).toBe(true);
        expect(isDelegationBatchMemberTerminal('timed-out')).toBe(true);

        expect(isDelegationBatchFinal('sealed')).toBe(false);
        expect(isDelegationBatchFinal('judging')).toBe(false);
        expect(isDelegationBatchFinal('completed')).toBe(true);
        expect(isDelegationBatchFinal('sealed-no-judge')).toBe(true);
    });

    it('validates additive metadata snapshot and daemon batch requests', () => {
        const req = DelegationBatchRequestSchema.parse({
            action: 'list',
            parentSessionId: 'parent-1',
        });
        expect(req.action).toBe('list');

        const snap = DelegationBatchesSnapshotV1Schema.parse({
            version: 1,
            batches: [{
                id: 'batch-1',
                parentSessionId: 'parent-1',
                title: 'Review',
                mode: 'blind-review',
                status: 'running',
                round: 1,
                artifact: { kind: 'document', bundleId: '11111111-1111-4111-8111-111111111111', sha256: 'a'.repeat(64) },
                deadlineAt: 1700000600000,
                minCompleted: 2,
                sealedRevision: 0,
                createdAt: 1700000000000,
                updatedAt: 1700000000000,
                members: [
                    {
                        slotId: 'reviewer-A', anonymousLabel: 'Reviewer A', taskId: 't1', version: 1,
                        roleName: 'Reviewer A', agent: 'codex', status: 'running',
                        startedAt: 1700000000000, updatedAt: 1700000000000, includedInSeal: false,
                    },
                    {
                        slotId: 'reviewer-B', anonymousLabel: 'Reviewer B', taskId: 't2', version: 1,
                        roleName: 'Reviewer B', agent: 'antigravity', status: 'waiting-for-input',
                        startedAt: 1700000000000, updatedAt: 1700000000000, includedInSeal: false,
                    },
                ],
            }],
        });
        expect(snap.batches[0].members[1].status).toBe('waiting-for-input');
    });
});
