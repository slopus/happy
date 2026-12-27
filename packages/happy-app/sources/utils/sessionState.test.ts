import type { DelegatedTaskSummary } from '@slopus/happy-wire';
import { describe, expect, it, vi } from 'vitest';
import { AgentStateSchema } from '@/sync/storageTypes';
import { resolveSessionState, useSessionStatus } from './sessionUtils';

vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: { colors: { accent: '#007aff', permission: { bypass: 'orange' } } } }),
}));
vi.mock('@/text', () => ({
    t: (key: string, values?: { count?: number }) => key === 'status.queued'
        ? `${values?.count} queued`
        : key,
}));

describe('resolveSessionState', () => {
    it.each(['archiveRequested', 'archived'])('does not treat stale presence as a connected %s worker', lifecycleState => {
        expect(resolveSessionState({
            metadata: { lifecycleState } as any,
            presence: 'online', thinking: false,
            agentState: { turnStatus: { status: 'completed', updatedAt: 1 } },
        })).toEqual({ state: 'completed', isConnected: false });
    });
    it.each([
        {
            name: 'old schema without outcome',
            session: { presence: 'online' as const, thinking: false, agentState: {} },
            expected: { state: 'idle', isConnected: true },
        },
        {
            name: 'ephemeral activity',
            session: { presence: 'online' as const, thinking: true, agentState: {} },
            expected: { state: 'running', isConnected: true },
        },
        {
            name: 'persisted activity after reconnect',
            session: {
                presence: 'online' as const,
                thinking: false,
                agentState: { turnStatus: { status: 'running' as const, updatedAt: 1 } },
            },
            expected: { state: 'running', isConnected: true },
        },
        {
            name: 'queued follow-up after a stale completed outcome',
            session: {
                presence: 'online' as const,
                thinking: false,
                agentState: {
                    queuedMessages: 1,
                    turnStatus: { status: 'completed' as const, updatedAt: 1 },
                },
            },
            expected: { state: 'running', isConnected: true },
        },
        {
            name: 'stale running while disconnected',
            session: {
                presence: 123,
                thinking: false,
                agentState: { turnStatus: { status: 'running' as const, updatedAt: 1 } },
            },
            expected: { state: 'idle', isConnected: false },
        },
        {
            name: 'failed outcome',
            session: {
                presence: 'online' as const,
                thinking: false,
                agentState: { turnStatus: { status: 'failed' as const, updatedAt: 1 } },
            },
            expected: { state: 'failed', isConnected: true },
        },
        {
            name: 'completed outcome',
            session: {
                presence: 123,
                thinking: false,
                agentState: { turnStatus: { status: 'completed' as const, updatedAt: 1 } },
            },
            expected: { state: 'completed', isConnected: false },
        },
        {
            name: 'cancelled outcome',
            session: {
                presence: 'online' as const,
                thinking: false,
                agentState: { turnStatus: { status: 'cancelled' as const, updatedAt: 1 } },
            },
            expected: { state: 'idle', isConnected: true },
        },
    ])('$name', ({ session, expected }) => {
        expect(resolveSessionState(session)).toEqual(expected);
    });

    it('keeps a pending permission prominent while disconnected', () => {
        expect(resolveSessionState({
            presence: 123,
            thinking: false,
            agentState: {
                requests: { permission: { tool: 'Bash', arguments: {}, createdAt: 1 } },
                turnStatus: { status: 'running', updatedAt: 1 },
            },
        })).toEqual({ state: 'permission_required', isConnected: false });
    });
});

describe('AgentStateSchema turnStatus compatibility', () => {
    it('accepts old agent state and preserves the optional encrypted outcome beside permissions', () => {
        expect(AgentStateSchema.parse({ controlledByUser: false })).toEqual({ controlledByUser: false });
        expect(AgentStateSchema.parse({
            requests: { permission: { tool: 'Bash', arguments: {}, createdAt: 1 } },
            queuedMessages: 2,
            turnStatus: { status: 'failed', updatedAt: 2, turnId: 'turn-1' },
        })).toEqual({
            requests: { permission: { tool: 'Bash', arguments: {}, createdAt: 1 } },
            queuedMessages: 2,
            turnStatus: { status: 'failed', updatedAt: 2, turnId: 'turn-1' },
        });
    });
});

describe('useSessionStatus queue label priority', () => {
    const session = {
        activeAt: 1,
        presence: 'online',
        thinking: false,
        agentState: {
            queuedMessages: 1,
            turnStatus: { status: 'completed', updatedAt: 1 },
        },
    } as Parameters<typeof useSessionStatus>[0];

    it('shows the queue label over a stale completed outcome', () => {
        expect(useSessionStatus(session)).toMatchObject({
            state: 'running',
            statusText: '1 queued',
        });
    });

    it('keeps a permission request more prominent than the queue label', () => {
        expect(useSessionStatus({
            ...session,
            agentState: {
                ...session.agentState,
                requests: { permission: { tool: 'Bash', arguments: {}, createdAt: 1 } },
            },
        })).toMatchObject({
            state: 'permission_required',
            statusText: 'status.permissionRequired',
        });
    });
});

it('shows that a failed turn still has a connected worker', () => {
    const session = {
        activeAt: 1,
        presence: 'online',
        thinking: false,
        agentState: { turnStatus: { status: 'failed', updatedAt: 1 } },
    } as Parameters<typeof useSessionStatus>[0];
    expect(useSessionStatus(session)).toMatchObject({
        state: 'failed',
        isConnected: true,
        statusText: 'status.failed · status.online',
    });
});

describe('useSessionStatus result synchronization', () => {
    const session = {
        activeAt: 1,
        presence: 'online',
        thinking: false,
        agentState: { turnStatus: { status: 'completed', updatedAt: 1 } },
    } as Parameters<typeof useSessionStatus>[0];

    it('shows pending results without changing the completed execution state', () => {
        expect(useSessionStatus(session, true)).toMatchObject({
            state: 'completed',
            isConnected: true,
            statusText: 'status.syncingResults',
            statusColor: '#007aff',
            statusDotColor: '#007aff',
            isPulsing: true,
        });
        expect(useSessionStatus(session, false)).toMatchObject({
            state: 'completed',
            statusText: 'status.completed',
            isPulsing: false,
        });
    });

    it('keeps offline information while waiting for completed results', () => {
        expect(useSessionStatus({ ...session, presence: 123 }, true)).toMatchObject({
            state: 'completed',
            isConnected: false,
            statusText: 'status.syncingResults · status.lastSeen',
        });
    });

    it.each([
        { state: 'running', thinking: true, agentState: session.agentState, label: 'status.running' },
        { state: 'failed', thinking: false, agentState: { turnStatus: { status: 'failed', updatedAt: 2 } }, label: 'status.failed · status.online' },
        { state: 'permission_required', thinking: false, agentState: { ...session.agentState, requests: { permission: { tool: 'Bash', arguments: {}, createdAt: 1 } } }, label: 'status.permissionRequired' },
        { state: 'idle', thinking: false, agentState: null, label: 'status.idle' },
    ] as const)('preserves $state priority over result synchronization', ({ state, thinking, agentState, label }) => {
        expect(useSessionStatus({ ...session, thinking, agentState }, true)).toMatchObject({
            state,
            statusText: label,
        });
    });
});

describe('delegated work and main-agent availability', () => {
    const review = { id: 'r', version: 2, parentSessionId: 's', title: 'Code Review Round 2', roleName: 'Codex',
        status: 'running', startedAt: 1, updatedAt: 3, resultAvailable: false, agent: 'codex' } as const;
    const session: Parameters<typeof useSessionStatus>[0] = {
        id: 's', presence: 'online', thinking: false, activeAt: 1, active: true, seq: 1, createdAt: 1,
        updatedAt: 5, thinkingAt: 5, metadataVersion: 1, agentStateVersion: 1,
        metadata: { path: '/', host: 'mac', delegationV2: { version: 2, tasks: [review], roles: [] } },
        agentState: { turnStatus: { status: 'completed', updatedAt: 5 } },
    };
    const withTasks = (...tasks: DelegatedTaskSummary[]) => ({
        ...session, metadata: { ...session.metadata!, delegationV2: { version: 2 as const, tasks, roles: [] } },
    });

    it('uses the waiting label during transcript sync and normal sending, even after a human follow-up', () => {
        expect(useSessionStatus(session, true)).toMatchObject({
            state: 'waiting_review', isConnected: true, statusText: 'status.waitingReview', isPulsing: true,
        });
        expect(resolveSessionState({ ...session, thinking: true }).state).toBe('running');
        expect(resolveSessionState({ ...session, agentState: { queuedMessages: 1 } }).state).toBe('running');
        expect(resolveSessionState({ ...session, agentState: { requests: { a: { tool: 'A', arguments: {} } } } }).state).toBe('permission_required');
        expect(resolveSessionState({ ...session, agentState: { turnStatus: { status: 'failed', updatedAt: 6 } } }).state).toBe('failed');
        expect(resolveSessionState({ ...session, presence: 10 })).toEqual({ state: 'waiting_review', isConnected: false });
        expect(resolveSessionState({ ...session, metadata: { ...session.metadata!, lifecycleState: 'archived' } }).state).toBe('completed');
    });

    it('uses the current parent and authoritative snapshot, with a legacy fallback', () => {
        const legacy = { ...review, roleId: 'critic', model: 'model', title: '第二轮复核', status: 'starting' as const };
        const metadata = { ...session.metadata!, delegatedTasks: [legacy], delegationV2: undefined };
        expect(resolveSessionState({ ...session, metadata }).state).toBe('waiting_review');
        expect(resolveSessionState({ ...session, metadata: { ...metadata, delegationV2: { version: 2, roles: [], tasks: [] } } }).state).toBe('completed');
        expect(resolveSessionState(withTasks({ ...review, parentSessionId: 'elsewhere' })).state).toBe('completed');
        expect(resolveSessionState(withTasks({ ...review, status: 'cancelled' })).state).toBe('completed');
        expect(resolveSessionState(withTasks({ ...review, status: 'waiting-for-input' })).state).toBe('delegation_input');
        const other = { ...review, id: 'other', title: 'Research' };
        expect(resolveSessionState(withTasks(review, other)).state).toBe('waiting_delegation');
        expect(resolveSessionState(withTasks(other, review)).state).toBe('waiting_delegation');
    });

    it('keeps the handoff open until the parent processes this revision, including after reload', () => {
        const finished = withTasks({ ...review, status: 'completed', finishedAt: 7, updatedAt: 7, resultAvailable: true });
        expect(resolveSessionState(finished).state).toBe('waiting_review');
        const turnStatus = { status: 'completed', updatedAt: 10 };
        const after = (version: number, received: boolean) => resolveSessionState({ ...finished,
            agentState: AgentStateSchema.parse({ turnStatus, delegationHandoffs: [{ taskId: 'r', version, received }] }),
        }).state;
        expect(after(2, false)).toBe('waiting_review');
        expect(after(2, true)).toBe('completed');
        expect(after(1, false)).toBe('completed');
        expect(resolveSessionState({ ...finished, agentState: AgentStateSchema.parse({ turnStatus }) }).state).toBe('completed');
        expect(resolveSessionState({ ...finished, agentState: AgentStateSchema.parse({ ...session.agentState,
            delegationHandoffs: [{ taskId: 'r', version: 2, received: true }] }) }).state).toBe('completed');
    });

    it('resolves delegation batches by batch lifecycle, self-heals legacy stale member handoffs, and ignores late arrivals', () => {
        const memberA: DelegatedTaskSummary = {
            id: 'ba', version: 1, parentSessionId: 's', title: 'Reviewer A', roleName: 'Reviewer A',
            status: 'completed', startedAt: 1, updatedAt: 7, finishedAt: 7, resultAvailable: true, agent: 'codex',
        };
        const memberB: DelegatedTaskSummary = {
            id: 'bb', version: 1, parentSessionId: 's', title: 'Reviewer B', roleName: 'Reviewer B',
            status: 'completed', startedAt: 1, updatedAt: 8, finishedAt: 8, resultAvailable: true, agent: 'antigravity',
        };
        const judgeTask: DelegatedTaskSummary = {
            id: 'bj', version: 1, parentSessionId: 's', title: 'Synthesis', roleName: 'Synthesizer',
            status: 'completed', startedAt: 8, updatedAt: 9, finishedAt: 9, resultAvailable: true, agent: 'codex',
        };
        const baseBatch = {
            id: 'batch-1',
            parentSessionId: 's',
            title: 'Parallel proposal discussion',
            mode: 'blind-review' as const,
            status: 'running' as const,
            round: 1,
            artifact: { kind: 'document' as const, bundleId: '11111111-1111-4111-8111-111111111111', sha256: 'a'.repeat(64) },
            deadlineAt: 600,
            minCompleted: 2,
            sealedRevision: 0,
            createdAt: 1,
            updatedAt: 8,
            members: [
                { slotId: 'reviewer-A', anonymousLabel: 'Reviewer A', taskId: 'ba', version: 1, roleName: 'Reviewer A', agent: 'codex' as const, status: 'running' as const, startedAt: 1, updatedAt: 2, includedInSeal: false },
                { slotId: 'reviewer-B', anonymousLabel: 'Reviewer B', taskId: 'bb', version: 1, roleName: 'Reviewer B', agent: 'antigravity' as const, status: 'running' as const, startedAt: 1, updatedAt: 2, includedInSeal: false },
            ],
        };
        const withBatch = (
            batches: unknown,
            tasks: DelegatedTaskSummary[] = [memberA, memberB],
            agentState = AgentStateSchema.parse({ turnStatus: { status: 'completed', updatedAt: 10 } }),
        ) => ({
            ...session,
            metadata: { ...session.metadata!, delegationV2: { version: 2 as const, roles: [], tasks }, delegationBatchesV1: batches },
            agentState,
        });

        // Running blind-review batch waits even when delegationV2.tasks is empty.
        expect(resolveSessionState(withBatch({ version: 1, batches: [baseBatch] }, [])).state).toBe('waiting_review');
        // Parallel proposals without review keywords map to waiting_delegation; review title maps to waiting_review.
        expect(resolveSessionState(withBatch({ version: 1, batches: [{ ...baseBatch, mode: 'parallel-proposals', title: 'Architecture options' }] }, [])).state).toBe('waiting_delegation');
        expect(resolveSessionState(withBatch({ version: 1, batches: [{ ...baseBatch, mode: 'parallel-proposals', title: '三模型评审讨论' }] }, [])).state).toBe('waiting_review');
        // Active member waiting for input takes priority.
        expect(resolveSessionState(withBatch({
            version: 1,
            batches: [{ ...baseBatch, members: [{ ...baseBatch.members[0], status: 'waiting-for-input' }, baseBatch.members[1]] }],
        })).state).toBe('delegation_input');
        // Sealed / judging batches remain waiting until final + consumed.
        expect(resolveSessionState(withBatch({ version: 1, batches: [{ ...baseBatch, status: 'sealed', sealedRevision: 1 }] })).state).toBe('waiting_review');
        expect(resolveSessionState(withBatch({
            version: 1,
            batches: [{
                ...baseBatch,
                status: 'judging',
                sealedRevision: 1,
                judge: { taskId: 'bj', version: 1, roleName: 'Synthesizer', agent: 'codex', status: 'running', sealedRevision: 1, startedAt: 8, updatedAt: 9, resultAvailable: false },
            }],
        }, [memberA, memberB, { ...judgeTask, status: 'running', finishedAt: undefined }])).state).toBe('waiting_review');

        // Sealed-no-judge with explicit new CLI handoff: false keeps waiting after unrelated turn, true clears.
        const sealedBatch = {
            ...baseBatch,
            status: 'sealed-no-judge' as const,
            sealedRevision: 1,
            sealedAt: 8,
            finishedAt: 8,
            members: baseBatch.members.map(m => ({ ...m, status: 'completed' as const, finishedAt: 8, updatedAt: 8, includedInSeal: true })),
        };
        expect(resolveSessionState(withBatch(
            { version: 1, batches: [sealedBatch] },
            [memberA, memberB],
            AgentStateSchema.parse({
                turnStatus: { status: 'completed', updatedAt: 10 },
                delegationBatchHandoffs: [{ batchId: 'batch-1', revision: 1, received: false }],
            }),
        )).state).toBe('waiting_review');
        expect(resolveSessionState(withBatch(
            { version: 1, batches: [sealedBatch] },
            [
                memberA,
                { ...memberB, status: 'running', finishedAt: undefined }, // late arrival still running
            ],
            AgentStateSchema.parse({
                turnStatus: { status: 'completed', updatedAt: 10 },
                delegationHandoffs: [{ taskId: 'ba', version: 1, received: false }],
                delegationBatchHandoffs: [{ batchId: 'batch-1', revision: 1, received: true }],
            }),
        )).state).toBe('completed');

        // Pre-upgrade legacy CLI self-heal: stale per-member received: false is ignored once parent turn completed after batch.finishedAt.
        expect(resolveSessionState(withBatch(
            { version: 1, batches: [sealedBatch] },
            [memberA, memberB],
            AgentStateSchema.parse({
                turnStatus: { status: 'completed', updatedAt: 10 },
                delegationHandoffs: [
                    { taskId: 'ba', version: 1, received: false },
                    { taskId: 'bb', version: 1, received: false },
                ],
            }),
        )).state).toBe('completed');
        // Legacy CLI still waits if batch finished AFTER the parent's last completed turn.
        expect(resolveSessionState(withBatch(
            { version: 1, batches: [{ ...sealedBatch, finishedAt: 12, sealedAt: 12 }] },
            [memberA, memberB],
            AgentStateSchema.parse({
                turnStatus: { status: 'completed', updatedAt: 10 },
                delegationHandoffs: [{ taskId: 'ba', version: 1, received: false }],
            }),
        )).state).toBe('waiting_review');

        // Cancelled and failed batches clear immediately even with stale member entries or judge tasks.
        for (const terminalStatus of ['cancelled', 'failed'] as const) {
            expect(resolveSessionState(withBatch(
                {
                    version: 1,
                    batches: [{
                        ...sealedBatch,
                        status: terminalStatus,
                        judge: { taskId: 'bj', version: 1, roleName: 'Synthesizer', agent: 'codex', status: 'failed', sealedRevision: 1, startedAt: 8, updatedAt: 9, finishedAt: 9, resultAvailable: false },
                    }],
                },
                [memberA, memberB, { ...judgeTask, status: 'failed' }],
                AgentStateSchema.parse({
                    turnStatus: { status: 'completed', updatedAt: 5 },
                    delegationHandoffs: [
                        { taskId: 'ba', version: 1, received: false },
                        { taskId: 'bj', version: 1, received: false },
                    ],
                }),
            )).state).toBe('completed');
        }

        // Standalone tasks remain unaffected alongside a resolved batch.
        const standalone: DelegatedTaskSummary = { ...review, id: 'solo-review', version: 1, status: 'completed', finishedAt: 8, updatedAt: 8, resultAvailable: true };
        expect(resolveSessionState(withBatch(
            { version: 1, batches: [sealedBatch] },
            [memberA, memberB, standalone],
            AgentStateSchema.parse({
                turnStatus: { status: 'completed', updatedAt: 10 },
                delegationHandoffs: [{ taskId: 'solo-review', version: 1, received: false }],
                delegationBatchHandoffs: [{ batchId: 'batch-1', revision: 1, received: true }],
            }),
        )).state).toBe('waiting_review');

        // Malformed delegationBatchesV1 safely falls back without throwing.
        expect(resolveSessionState(withBatch({ version: 99, bad: true }, [standalone], AgentStateSchema.parse({
            turnStatus: { status: 'completed', updatedAt: 10 },
            delegationHandoffs: [{ taskId: 'solo-review', version: 1, received: false }],
        }))).state).toBe('waiting_review');
    });
});
