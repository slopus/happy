import { describe, expect, it } from 'vitest';
import {
    AgentRolesInputSchema, DelegateTaskInputSchema, DelegationRequestSchema,
    DelegationRoleInputSchema, DelegatedTaskSchema, DelegatedTaskSummarySchema, isDelegatedTaskSettled,
    MachineDelegationRolesRequestSchema, DelegationRoleCreateInputSchema, DelegateTaskToolInputSchema,
    DelegationGovernanceSnapshotV1Schema, DelegatedDecisionGateSchema, ReviewVerdictSchema,
    effectiveDelegatedTaskMaxVersions, DELEGATION_ABSOLUTE_MAX_VERSIONS,
} from './delegation';

const role = { id: 'writer', name: 'Writer', description: 'Write grounded drafts', agent: 'antigravity', model: 'gemini-4-neon', autoDelegate: true };

describe('delegation contracts', () => {
    it('keeps execution selection separate from role prose and forbids credentials or arbitrary shell configuration', () => {
        expect(DelegationRoleInputSchema.parse(role)).toEqual(role);
        for (const extra of [{ command: 'agy' }, { apiKey: 'never-store' }, { environmentVariables: {} }, { createdAt: 1 }]) {
            expect(DelegationRoleInputSchema.safeParse({ ...role, ...extra }).success).toBe(false);
        }
        expect(AgentRolesInputSchema.safeParse({ action: 'save', role, parentSessionId: 'other' }).success).toBe(false);
    });

    it('requires exactly one saved role, temporary route, or same task identity', () => {
        const start = { requestId: 'stable-request', prompt: 'Write the README' };
        expect(DelegateTaskInputSchema.safeParse(start).success).toBe(false);
        expect(DelegateTaskInputSchema.safeParse({ ...start, roleId: 'writer' }).success).toBe(true);
        expect(DelegateTaskInputSchema.safeParse({ ...start, taskId: 'same-task' }).success).toBe(true);
        expect(DelegateTaskInputSchema.safeParse({ ...start, taskId: 'same-task', roleId: 'writer' }).success).toBe(false);
        expect(DelegateTaskInputSchema.safeParse({ ...start, roleId: 'writer', parentSessionId: 'other' }).success).toBe(false);
        expect(DelegateTaskInputSchema.safeParse({ ...start, roleId: '../escape' }).success).toBe(false);
        expect(DelegationRequestSchema.safeParse({ action: 'start', parentSessionId: 'parent', ...start, roleId: 'writer', wait: true }).success).toBe(true);
        expect(DelegationRequestSchema.safeParse({ action: 'start', parentSessionId: 'parent', ...start, roleId: 'writer', protocolVersion: 3, wait: false }).success).toBe(true);
        expect(DelegationRequestSchema.safeParse({ action: 'start', parentSessionId: 'parent', ...start, roleId: 'writer', protocolVersion: 3, wait: true }).success).toBe(true);
        expect(DelegationRequestSchema.safeParse({ action: 'roles-list', parentSessionId: 'parent', protocolVersion: 2 }).success).toBe(true);
        expect(DelegationRequestSchema.safeParse({ action: 'read', parentSessionId: 'parent', taskId: 'same-task', protocolVersion: 3 }).success).toBe(true);
        expect(DelegationRequestSchema.safeParse({ action: 'read', parentSessionId: 'parent', taskId: 'same-task', protocolVersion: 4 }).success).toBe(true);
        expect(DelegationRequestSchema.safeParse({ action: 'read', parentSessionId: 'parent', taskId: 'same-task', protocolVersion: 5 }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'explicit', maxRevisions: 2, severityGate: 'p0-p1-block' }).success).toBe(true);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'explicit', maxRevisions: 6 }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, taskId: 'same-task', intent: 'explicit', maxRevisions: 5 }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, taskId: 'same-task', intent: 'explicit', severityGate: 'advisory-only' }).success).toBe(false);
        expect(DelegationRequestSchema.safeParse({
            action: 'resolve-gate', parentSessionId: 'parent', protocolVersion: 4,
            taskId: 'same-task', gateId: 'gate-1', decision: 'grant-revision', note: 'Fix only P1-1',
        }).success).toBe(true);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'explicit', protocolVersion: 2 }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'explicit', protocolVersion: 3 }).success).toBe(false);
        expect(DelegationRequestSchema.safeParse({ action: 'start', parentSessionId: 'parent', ...start, wait: true }).success).toBe(false);
        expect(DelegateTaskInputSchema.safeParse({ ...start, route: { agent: 'antigravity' }, intent: 'explicit' }).success).toBe(true);
        expect(DelegateTaskInputSchema.safeParse({ ...start, route: { agent: 'antigravity' }, roleId: 'writer' }).success).toBe(false);
        expect(DelegateTaskInputSchema.safeParse({ ...start, route: { agent: 'antigravity', command: 'agy' } }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer' }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'automatic' }).success).toBe(true);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'human-approved' }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'explicit', attachParentHistory: true, pinnedItemIds: ['root/2/0'], workspaceIsolation: 'auto' }).success).toBe(true);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'automatic', attachParentHistory: true }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'automatic', workspaceIsolation: 'worktree' }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, roleId: 'writer', intent: 'explicit', pinnedItemIds: ['root/2/0'] }).success).toBe(false);
        expect(DelegateTaskToolInputSchema.safeParse({ ...start, taskId: 'same-task', intent: 'explicit', workspaceIsolation: 'worktree' }).success).toBe(false);
    });

    it('separates create from stable-ID patch and defaults new roles to manual without requiring a parent', () => {
        const { id: _id, model: _model, autoDelegate: _auto, ...draft } = role;
        expect(DelegationRoleCreateInputSchema.parse(draft)).toEqual({ ...draft, autoDelegate: false });
        expect(MachineDelegationRolesRequestSchema.parse({ action: 'create', role: draft })).toMatchObject({ role: { autoDelegate: false } });
        expect(MachineDelegationRolesRequestSchema.safeParse({ action: 'update', roleId: 'writer', patch: { model: null, effort: null } }).success).toBe(true);
        expect(MachineDelegationRolesRequestSchema.safeParse({ action: 'update', roleId: 'writer', patch: { id: 'another-id' } }).success).toBe(false);
        expect(MachineDelegationRolesRequestSchema.safeParse({ action: 'update', roleId: 'writer', patch: {} }).success).toBe(false);
        expect(MachineDelegationRolesRequestSchema.safeParse({ action: 'list', parentSessionId: 'spoof' }).success).toBe(false);
        expect(MachineDelegationRolesRequestSchema.safeParse({ action: 'start', roleId: 'writer', prompt: 'Run' }).success).toBe(false);
    });

    it('keeps actual version numbers, opaque native turn ids, and cancel requests distinct from termination', () => {
        const detail = DelegatedTaskSchema.parse({
            id: 'task', parentSessionId: 'parent', childSessionId: 'child', title: 'README', roleId: 'writer', roleName: 'Writer',
            agent: 'antigravity', model: 'gemini-4-neon', version: 3, status: 'running', startedAt: 1, updatedAt: 5,
            resultAvailable: false, cancelRequested: true, prompt: 'Revise the draft',
            history: [{ version: 1, prompt: 'Original draft', status: 'completed', startedAt: 1, updatedAt: 2, finishedAt: 2, result: { text: 'v1', turnId: 'native:turn/one' } }],
        });
        expect(detail.history[0].version).toBe(1);
        expect(detail.version).toBe(3);
        expect(isDelegatedTaskSettled(detail.status)).toBe(false);
        expect(isDelegatedTaskSettled('waiting-for-input')).toBe(true);
        expect(isDelegatedTaskSettled('interrupted')).toBe(true);
        // DelegatedTaskSummarySchema (published inside strict delegationV2) must stay V2-compatible.
        const { prompt: _p, history: _h, ...summary } = detail;
        expect(DelegatedTaskSummarySchema.safeParse(summary).success).toBe(true);
        expect(DelegatedTaskSummarySchema.safeParse({
            ...summary,
            workspace: { mode: 'shared', directory: '/repo', sourceDirectory: '/repo' },
        }).success).toBe(false);
    });

    it('validates task governance budgets, verdicts, decision gates, and enforces the absolute version ceiling', () => {
        expect(effectiveDelegatedTaskMaxVersions()).toBe(3);
        expect(effectiveDelegatedTaskMaxVersions({ maxRevisions: 0, approvedExtraRevisions: 0 })).toBe(1);
        expect(effectiveDelegatedTaskMaxVersions({ maxRevisions: 2, approvedExtraRevisions: 1 })).toBe(4);
        expect(effectiveDelegatedTaskMaxVersions({ maxRevisions: 5, approvedExtraRevisions: 7 })).toBe(DELEGATION_ABSOLUTE_MAX_VERSIONS);

        const verdict = ReviewVerdictSchema.parse({
            decision: 'request-changes',
            summary: 'One edge case remaining',
            checks: { build: 'pass', typecheck: 'pass', tests: 'pass', testSummary: '42/42 passed' },
            findings: [{ id: 'P1-1', severity: 'P1', title: 'Reconnect dedupe window', impact: 'Brief duplicate card on flaky reconnect' }],
        });
        expect(verdict.findings).toHaveLength(1);

        const gate = DelegatedDecisionGateSchema.parse({
            gateId: 'gate-1',
            reason: 'revision-limit-reached',
            headline: 'Revision budget reached (2/2) with 1 P1 finding.',
            checks: verdict.checks,
            blockingFindings: verdict.findings,
            recommendedAction: 'accept',
            createdAt: 100,
        });
        expect(gate.recommendedAction).toBe('accept');

        const snapshot = DelegationGovernanceSnapshotV1Schema.parse({
            version: 1,
            tasks: [{
                taskId: 'task-1',
                parentSessionId: 'parent-1',
                version: 3,
                maxVersions: 3,
                maxRevisions: 2,
                approvedExtraRevisions: 0,
                severityGate: 'p0-p1-block',
                awaitingDecision: true,
                gateId: 'gate-1',
                gateReason: 'revision-limit-reached',
                gateHeadline: gate.headline,
                recommendedAction: 'accept',
                verdictCounts: { p0: 0, p1: 1, p2: 0 },
                updatedAt: 100,
            }],
        });
        expect(snapshot.tasks[0].awaitingDecision).toBe(true);
    });
});
