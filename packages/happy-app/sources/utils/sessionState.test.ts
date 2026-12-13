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
});
