import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_STEWARD_CONFIG, createEmptyStewardUsageBucket } from '@slopus/happy-wire';

const mockState = vi.hoisted(() => ({
    listeners: new Set<(state: any, prev: any) => void>(),
    machines: {} as Record<string, any>,
    machineRPC: vi.fn(),
}));

vi.mock('@/auth/accountRuntime', () => ({
    assertAccountRuntime: () => undefined,
    getRuntimeAccountSelection: () => ({ key: 'acct-1', generation: 1, serverUrl: 'https://test' }),
}));
vi.mock('./storage', () => ({
    storage: {
        getState: () => ({ machines: mockState.machines }),
        subscribe: (fn: (state: any, prev: any) => void) => {
            mockState.listeners.add(fn);
            return () => mockState.listeners.delete(fn);
        },
    },
}));
vi.mock('./apiSocket', () => ({
    apiSocket: {
        machineRPC: (...args: any[]) => mockState.machineRPC(...args),
    },
}));

import {
    StewardUnsupportedError,
    adviseSteward,
    fetchStewardState,
    isMachineStewardSupported,
    resetStewardCapabilityCache,
} from './apiSteward';

describe('apiSteward capability epoch downgrade (P2-13)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetStewardCapabilityCache();
        mockState.machines = {
            'm-1': {
                id: 'm-1',
                active: true,
                metadata: { steward: 1, happyCliVersion: '1.3.10' },
                metadataVersion: 3,
                daemonState: { pid: 1001, httpPort: 50001, startedAt: 1000 },
                daemonStateVersion: 5,
            },
        };
    });

    it('degrades on decrypted { error: "Method not found" }, stays degraded across same-process reconnect startedAt refresh, and recovers on new daemon process', async () => {
        expect(isMachineStewardSupported('m-1')).toBe(true);
        // RpcHandlerManager returns decrypted `{ error: 'Method not found' }` as a resolved object!
        mockState.machineRPC.mockResolvedValueOnce({ error: 'Method not found' });

        await expect(fetchStewardState('m-1')).rejects.toBeInstanceOf(StewardUnsupportedError);
        expect(isMachineStewardSupported('m-1')).toBe(false);

        // Same-process WebSocket reconnect refreshes startedAt + daemonStateVersion/metadataVersion -> MUST STAY degraded (P2-13)!
        mockState.machines['m-1'] = {
            ...mockState.machines['m-1'],
            metadataVersion: 4,
            daemonState: { pid: 1001, httpPort: 50001, startedAt: 9999 },
            daemonStateVersion: 6,
        };
        expect(isMachineStewardSupported('m-1')).toBe(false);

        // Once a newer daemon process starts (new pid / httpPort / happyCliVersion), capability recovers cleanly!
        mockState.machines['m-1'] = {
            ...mockState.machines['m-1'],
            metadata: { steward: 1, happyCliVersion: '1.3.20' },
            daemonState: { pid: 2002, httpPort: 50002, startedAt: 20000 },
            daemonStateVersion: 7,
        };
        expect(isMachineStewardSupported('m-1')).toBe(true);
    });

    it('does NOT permanently downgrade on transient relay "RPC method not available" (R4 P2-4)', async () => {
        expect(isMachineStewardSupported('m-1')).toBe(true);
        mockState.machineRPC.mockRejectedValueOnce(new Error('RPC method not available'));

        await expect(fetchStewardState('m-1')).rejects.toThrow('RPC method not available');
        // Machine must stay eligible so reconnect / cross-replica recovery immediately works!
        expect(isMachineStewardSupported('m-1')).toBe(true);
    });
});

describe('deferred steward replies', () => {
    const ticket = '3b933897-38fb-479c-ba2e-e1a4be4310f1';
    const input = {
        sessionId: 's', requestId: 'r', turnId: 'new', currentAgent: 'codex', availableAgents: [],
        canOpenSideChat: true, turnCount: 2, lastAssistantChars: 240,
        recentMessages: [{ role: 'assistant' as const, text: 'text' }],
    };
    function update(tickets: string[], pid = 123) {
        const previous = { machines: mockState.machines };
        mockState.machines = { m: {
            id: 'm', active: true, metadata: { steward: 1 }, daemonState: { pid, stewardCompletions: tickets },
        } };
        mockState.listeners.forEach(fn => fn({ machines: mockState.machines }, previous));
    }
    beforeEach(() => {
        vi.useFakeTimers();
        mockState.machineRPC.mockReset();
        resetStewardCapabilityCache();
        update([]);
        const record = {
            id: 'log', sessionId: 's', turnId: 'new', createdAt: 100, durationMs: 48_000,
            engine: 'antigravity', model: 'gemini-4-neon', outcome: 'silent', summary: 'done',
            usage: { inputTokens: null, cachedInputTokens: null, outputTokens: null, reported: false },
        };
        const bucket = createEmptyStewardUsageBucket();
        mockState.machineRPC.mockResolvedValueOnce({ success: true, deferredTicket: ticket })
            .mockResolvedValueOnce({ success: true, state: {
                protocolVersion: 1, revision: 10, config: DEFAULT_STEWARD_CONFIG, sessionMuted: false,
                recentLogs: [{ ...record, id: 'other', sessionId: 'other' }, { ...record, id: 'old', turnId: 'old' }, record],
                stats: { today: bucket, last7d: bucket, all: bucket }, memories: [],
            } });
    });
    afterEach(() => {
        vi.useRealTimers();
        expect(mockState.listeners.size).toBe(0);
    });
    it.each(['early', 'late', 'lost'])('reads only the original turn after a %s notification and never reissues advise', async when => {
        if (when === 'early') update([ticket]);
        const job = adviseSteward('m', { ...input, signal: new AbortController().signal });
        await vi.advanceTimersByTimeAsync(0);
        if (when !== 'early') {
            update(['unrelated']);
            await vi.advanceTimersByTimeAsync(48_000);
            expect(mockState.machineRPC).toHaveBeenCalledTimes(1);
            if (when === 'late') update([ticket]);
            else await vi.advanceTimersByTimeAsync(52_000);
        }
        expect((await job).record?.id).toBe('log');
        expect(mockState.machineRPC.mock.calls.map(call => call[2])).toEqual([
            { action: 'advise', ...input, allowDeferred: true }, { action: 'get_state', stewardV2: true, sessionId: 's' },
        ]);
        expect(vi.getTimerCount()).toBe(0);
    });
    it.each(['cancel', 'restart'])('releases listeners on %s without reading another result', async action => {
        const controller = new AbortController();
        const job = adviseSteward('m', { ...input, signal: controller.signal });
        await vi.advanceTimersByTimeAsync(0);
        expect(mockState.listeners.size).toBe(1);
        if (action === 'cancel') controller.abort();
        else update([ticket], 456);
        await expect(job).rejects.toThrow('cancelled');
        expect(mockState.machineRPC).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
    });
});
