import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    machineRPC: vi.fn(),
}));

vi.mock('./apiSocket', () => ({
    apiSocket: {
        machineRPC: (...args: any[]) => state.machineRPC(...args),
    },
    getHappyClientId: () => 'web',
}));
vi.mock('./serverConfig', () => ({ getServerUrl: () => 'https://test' }));
vi.mock('./sync', () => ({ sync: { ensureSessionHydrated: vi.fn().mockResolvedValue(true) } }));
vi.mock('@/auth/tokenStorage', () => ({
    TokenStorage: { getCredentials: vi.fn().mockResolvedValue(null) },
}));
vi.mock('@/text', () => ({
    t: (key: string) => key,
}));
vi.mock('./storage', () => ({
    storage: { getState: () => ({ sessions: {}, machines: {} }) },
}));

import { machineStartGoalAuthor } from './ops';

describe('machineStartGoalAuthor capability routing', () => {
    beforeEach(() => {
        state.machineRPC.mockReset();
    });

    it('routes legacy blank author calls to goalProjectAuthor', async () => {
        state.machineRPC.mockResolvedValue({ type: 'success', sessionId: 'sess-1' });
        const result = await machineStartGoalAuthor('m1', {
            scopePath: '/goals/p1',
            requestId: 'req-legacy',
            agent: 'antigravity',
        });
        expect(result).toEqual({ type: 'success', sessionId: 'sess-1' });
        expect(state.machineRPC).toHaveBeenCalledWith(
            'm1',
            'goalProjectAuthor',
            expect.objectContaining({ scopePath: '/goals/p1', requestId: 'req-legacy', agent: 'antigravity' }),
            expect.any(Object),
        );
    });

    it('routes template launches to goalProjectStewardAuthor and surfaces CLI upgrade error on older daemons without downgrading', async () => {
        state.machineRPC.mockResolvedValue({ error: 'Method not found: goalProjectStewardAuthor' });
        const result = await machineStartGoalAuthor('m1', {
            scopePath: '/goals/p1',
            requestId: 'req-steward',
            agent: 'antigravity',
            stewardTemplate: 'multi-model-dev',
            engineeringPath: '/repos/p1',
        });
        expect(state.machineRPC).toHaveBeenCalledTimes(1);
        expect(state.machineRPC).toHaveBeenCalledWith(
            'm1',
            'goalProjectStewardAuthor',
            expect.objectContaining({ stewardTemplate: 'multi-model-dev', engineeringPath: '/repos/p1' }),
            expect.any(Object),
        );
        expect(result).toEqual({
            type: 'error',
            notDispatched: true,
            errorMessage: 'projectGoals.stewardUnsupportedCli',
        });
    });

    it('treats relay RPC method not available as notDispatched without falsely claiming CLI-only error, and never flips outcomeUnknown to notDispatched', async () => {
        state.machineRPC.mockRejectedValueOnce(new Error('RPC method not available'));
        const relayRes = await machineStartGoalAuthor('m1', {
            scopePath: '/goals/p1',
            requestId: 'req-relay',
            agent: 'antigravity',
            stewardTemplate: 'blank',
        });
        expect(relayRes).toEqual({
            type: 'error',
            notDispatched: true,
            errorMessage: 'projectGoals.stewardMethodUnavailable',
        });

        // A thrown runtime/transport error whose message mentions "method not found" must remain outcomeUnknown, never notDispatched.
        state.machineRPC.mockRejectedValueOnce(new Error('upstream proxy: method not found after dispatch'));
        const uncertainRes = await machineStartGoalAuthor('m1', {
            scopePath: '/goals/p1',
            requestId: 'req-uncertain',
            agent: 'antigravity',
            stewardTemplate: 'blank',
        });
        expect(uncertainRes).toMatchObject({
            type: 'error',
            outcomeUnknown: true,
        });
        expect('notDispatched' in uncertainRes && uncertainRes.notDispatched).toBe(false);

        // Non-exact messages, handler-returned structured errors, and any envelope with extra flags (including outcomeUnknown: false/true) must NOT be misclassified as notDispatched.
        for (const envelope of [
            { error: 'Method not found after dispatch' },
            { error: 'Unknown method: unrelated' },
            { error: 'Method not found', outcomeUnknown: true },
            { error: 'Method not found', outcomeUnknown: false },
            { type: 'error', errorMessage: 'Method not found' },
            { success: false, error: 'Method not found' },
        ]) {
            state.machineRPC.mockResolvedValueOnce(envelope);
            const res = await machineStartGoalAuthor('m1', {
                scopePath: '/goals/p1',
                requestId: 'req-strict',
                agent: 'antigravity',
                stewardTemplate: 'blank',
            });
            expect(res.type).toBe('error');
            expect('notDispatched' in res && res.notDispatched).toBe(false);
        }
    });
});
