import * as React from 'react';
import { act } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
// @ts-expect-error react-test-renderer types not installed
import TestRenderer from 'react-test-renderer';
import { appThemes } from '@/themePacks';
import type { Machine } from '@/sync/storageTypes';

const mocks = vi.hoisted(() => ({
    health: null as any,
    openMachineOpsBot: vi.fn(),
    navigateToSession: vi.fn(),
    machineInspectHealth: vi.fn(),
}));

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'ios', select: (v: any) => v.ios ?? v.default },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: appThemes.ginghamDark }),
}));
vi.mock('@/components/Item', () => ({ Item: 'Item' }));
vi.mock('@/components/ItemGroup', () => ({ ItemGroup: 'ItemGroup' }));
vi.mock('@/sync/storage', () => ({
    storage: { getState: () => ({ applyMachineHealth: vi.fn() }) },
    useMachineHealth: () => mocks.health,
}));
vi.mock('@/sync/ops', () => ({
    machineInspectHealth: (...args: any[]) => mocks.machineInspectHealth(...args),
}));
vi.mock('@/utils/machineUtils', () => ({
    isMachineOnline: (m: Machine) => Boolean(m.active),
}));
vi.mock('@/hooks/useNavigateToSession', () => ({
    useNavigateToSession: () => mocks.navigateToSession,
}));
vi.mock('@/components/systemHealth/openMachineOpsBot', () => ({
    openMachineOpsBot: (...args: any[]) => mocks.openMachineOpsBot(...args),
}));
vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
}));

import { MachineHealthSection } from './MachineHealthSection';

const GIB = 1024 ** 3;

function makeMachine(id: string, displayName: string, active = true, stewardBots: 1 | undefined = 1): Machine {
    return {
        id,
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active,
        activeAt: Date.now(),
        metadata: {
            host: displayName,
            displayName,
            platform: 'darwin',
            happyCliVersion: '1.3.20',
            happyHomeDir: '/Users/dev/.happy',
            homeDir: '/Users/dev',
            stewardBots,
        },
        metadataVersion: 1,
        daemonState: null,
        daemonStateVersion: 1,
    };
}

describe('MachineHealthSection Ops Bot handoff', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.health = {
            sampledAt: 1_760_000_000_000,
            platform: 'darwin',
            cpuCount: 10,
            loadAvg1m: 2.0,
            loadAvg5m: 1.5,
            memTotalBytes: 32 * GIB,
            memAvailableBytes: 12 * GIB,
            swapTotalBytes: 12 * GIB,
            swapUsedBytes: 6.5 * GIB,
            diskTotalBytes: 500 * GIB,
            diskAvailableBytes: 120 * GIB,
            daemonRssBytes: 0.3 * GIB,
            daemonHeapUsedBytes: 0.1 * GIB,
            daemonUptimeSec: 1800,
            eventLoopLagMs: 10,
            trackedSessions: 10,
            workerProcessCount: 12,
            providerProcessCount: 10,
        };
    });

    it('passes machine displayName into evaluated alerts and prevents rapid double-taps', async () => {
        let resolveLaunch!: () => void;
        mocks.openMachineOpsBot.mockImplementationOnce(
            ({ navigateToSession }: any) => new Promise<void>((resolve) => {
                resolveLaunch = () => {
                    navigateToSession('sess-1');
                    resolve();
                };
            }),
        );

        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(<MachineHealthSection machine={makeMachine('m-uuid-1234', 'Mac mini')} />);
        });

        const item = tree.root.findByProps({ testID: 'machine-health-ops-bot-item' });
        act(() => {
            void item.props.onPress();
            void item.props.onPress();
        });
        expect(mocks.openMachineOpsBot).toHaveBeenCalledTimes(1);
        const callArg = mocks.openMachineOpsBot.mock.calls[0][0];
        expect(callArg.row.name).toBe('Mac mini');
        expect(callArg.row.alerts[0]?.targetName).toBe('Mac mini');

        await act(async () => {
            resolveLaunch();
        });
        expect(mocks.navigateToSession).toHaveBeenCalledWith('sess-1');
        act(() => { tree.unmount(); });
    });

    it('suppresses stale navigation when switching machines or unmounting mid-launch', async () => {
        let finishFirst!: () => void;
        mocks.openMachineOpsBot.mockImplementationOnce(
            ({ navigateToSession }: any) => new Promise<void>((resolve) => {
                finishFirst = () => {
                    navigateToSession('sess-stale-m1');
                    resolve();
                };
            }),
        );

        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(<MachineHealthSection machine={makeMachine('m-1', 'Mac mini')} />);
        });
        const item = tree.root.findByProps({ testID: 'machine-health-ops-bot-item' });
        act(() => { void item.props.onPress(); });

        // Switch to a different machine while m-1 launch is still in flight
        act(() => {
            tree.update(<MachineHealthSection machine={makeMachine('m-2', 'Mac Studio')} />);
        });

        await act(async () => {
            finishFirst();
        });
        expect(mocks.navigateToSession).not.toHaveBeenCalled();

        // Also test error state surfaces cleanly
        mocks.openMachineOpsBot.mockRejectedValueOnce(new Error('offline'));
        const item2 = tree.root.findByProps({ testID: 'machine-health-ops-bot-item' });
        await act(async () => {
            await item2.props.onPress();
        });
        expect(tree.root.findByProps({ testID: 'machine-health-ops-bot-item' }).props.subtitle).toBe('systemHealth.openOpsBotFailed');

        act(() => { tree.unmount(); });
    });
});
