import * as React from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer types not installed
import TestRenderer from 'react-test-renderer';
import { appThemes } from '@/themePacks';

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    View: 'View',
    Text: 'Text',
    Platform: { OS: 'web', select: (v: any) => v.web ?? v.default },
}));
vi.mock('@expo/vector-icons', () => ({
    Ionicons: 'Ionicons',
}));
vi.mock('expo-localization', () => ({
    getLocales: () => [{ languageCode: 'en', languageTag: 'en-US' }],
}));
vi.mock('@/constants/Typography', () => ({
    Typography: { default: () => ({}), mono: () => ({}) },
}));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        hairlineWidth: 1,
        create: (fn: any) => fn(appThemes.ginghamDark),
    },
    useUnistyles: () => ({ theme: appThemes.ginghamDark }),
}));
vi.mock('@/components/StyledText', () => ({
    Text: 'Text',
}));

import { SystemHealthPanel } from './SystemHealthPanel';
import type { SystemHealthController } from '@/hooks/useSystemHealth';

const GIB = 1024 ** 3;

function makeController(overrides: Partial<SystemHealthController> = {}): SystemHealthController {
    return {
        overallLevel: 'warning',
        alerts: [
            {
                code: 'machine-swap-high',
                level: 'warning',
                scope: 'machine',
                targetId: 'mac-mini',
                targetName: 'Mac mini',
                value: 6.5 * GIB,
            },
        ],
        clientPerf: {
            sampledAt: 1_760_000_000_000,
            socketStatus: 'connected',
            rpcCount60s: 14,
            rpcErrorCount60s: 0,
            rpcP50Ms: 90,
            rpcP95Ms: 320,
            rpcMaxMs: 410,
            slowestRpc: { method: 'machine-health-inspect', durationMs: 410 },
            longRpcCount60s: 2,
            longRpcErrorCount60s: 0,
            longRpcP95Ms: 3020,
            slowestLongRpc: { method: 'steward:advise', durationMs: 3020 },
            longTaskCount60s: 1,
            longTaskMaxMs: 85,
            jsHeapUsedBytes: 180 * 1024 ** 2,
            jsHeapLimitBytes: 2 * GIB,
            loadedSessions: 45,
        },
        clientLevel: 'healthy',
        serverHealth: {
            sampledAt: 1_760_000_000_000,
            uptimeSec: 7200,
            dbOk: true,
            dbPingMs: 5,
            rssBytes: 420 * 1024 ** 2,
            heapUsedBytes: 150 * 1024 ** 2,
            eventLoopLagMs: 11,
            windowSec: 60,
            requestsPerMin: 90,
            error5xxCount: 0,
            error4xxCount: 1,
            latencyP50Ms: 12,
            latencyP95Ms: 48,
            latencyMaxMs: 115,
            topRoutes: [{ route: '/v3/sessions/:id/messages', count: 22, p95Ms: 44, error5xx: 0 }],
            sockets: { total: 4, userScoped: 1, machineScoped: 3, sessionScoped: 0 },
            machines: {},
        },
        serverLevel: 'healthy',
        serverError: null,
        machineRows: [
            {
                machine: {
                    id: 'mac-mini',
                    seq: 1,
                    createdAt: 1,
                    updatedAt: 1,
                    active: true,
                    activeAt: Date.now(),
                    metadata: { host: 'Mac-mini', displayName: 'Mac mini', platform: 'darwin', happyCliVersion: '1.3.20', happyHomeDir: '/Users/jacky/.happy', homeDir: '/Users/jacky' },
                    metadataVersion: 1,
                    daemonState: null,
                    daemonStateVersion: 1,
                },
                name: 'Mac mini',
                online: true,
                health: {
                    sampledAt: 1_760_000_000_000,
                    platform: 'darwin',
                    cpuCount: 10,
                    loadAvg1m: 2.8,
                    loadAvg5m: 2.4,
                    memTotalBytes: 24 * GIB,
                    memAvailableBytes: 7 * GIB,
                    swapTotalBytes: 12 * GIB,
                    swapUsedBytes: 6.5 * GIB,
                    diskTotalBytes: 500 * GIB,
                    diskAvailableBytes: 120 * GIB,
                    daemonRssBytes: 2.4 * GIB,
                    daemonHeapUsedBytes: 0.4 * GIB,
                    daemonUptimeSec: 1800,
                    eventLoopLagMs: 15,
                    trackedSessions: 40,
                    workerProcessCount: 44,
                    providerProcessCount: 40,
                },
                level: 'warning',
                alerts: [
                    {
                        code: 'machine-swap-high',
                        level: 'warning',
                        scope: 'machine',
                        targetId: 'mac-mini',
                        targetName: 'Mac mini',
                        value: 6.5 * GIB,
                    },
                ],
            },
            {
                machine: {
                    id: 'mac-air',
                    seq: 2,
                    createdAt: 2,
                    updatedAt: 2,
                    active: true,
                    activeAt: Date.now(),
                    metadata: { host: 'MacBook-Air', displayName: 'MacBook Air', platform: 'darwin', happyCliVersion: '1.3.20', happyHomeDir: '/Users/jacky/.happy', homeDir: '/Users/jacky' },
                    metadataVersion: 1,
                    daemonState: null,
                    daemonStateVersion: 1,
                },
                name: 'MacBook Air',
                online: true,
                health: {
                    sampledAt: 1_760_000_000_000,
                    platform: 'darwin',
                    cpuCount: 8,
                    loadAvg1m: 1.2,
                    loadAvg5m: 1.0,
                    memTotalBytes: 16 * GIB,
                    memAvailableBytes: 8 * GIB,
                    swapTotalBytes: 4 * GIB,
                    swapUsedBytes: 0.2 * GIB,
                    diskTotalBytes: 512 * GIB,
                    diskAvailableBytes: 200 * GIB,
                    daemonRssBytes: 0.2 * GIB,
                    daemonHeapUsedBytes: 0.08 * GIB,
                    daemonUptimeSec: 900,
                    eventLoopLagMs: 5,
                    trackedSessions: 3,
                    workerProcessCount: 4,
                    providerProcessCount: 3,
                },
                level: 'healthy',
                alerts: [],
            },
        ],
        isRefreshing: false,
        lastRefreshedAt: 1_760_000_000_000,
        refresh: vi.fn(async () => {}),
        inspectMachine: vi.fn(async () => {}),
        inspectionsByMachineId: {
            'mac-mini': {
                ok: true,
                health: {
                    sampledAt: 1_760_000_000_000,
                    platform: 'darwin',
                    cpuCount: 10,
                    loadAvg1m: 2.8,
                    loadAvg5m: 2.4,
                    memTotalBytes: 24 * GIB,
                    memAvailableBytes: 7 * GIB,
                    swapTotalBytes: 12 * GIB,
                    swapUsedBytes: 6.5 * GIB,
                    diskTotalBytes: 500 * GIB,
                    diskAvailableBytes: 120 * GIB,
                    daemonRssBytes: 2.4 * GIB,
                    daemonHeapUsedBytes: 0.4 * GIB,
                    daemonUptimeSec: 1800,
                    eventLoopLagMs: 15,
                    trackedSessions: 40,
                    workerProcessCount: 44,
                    providerProcessCount: 40,
                },
                processBreakdown: [{ agent: 'codex', count: 20, totalRssBytes: 4 * GIB }],
                topProcesses: [{ pid: 9999, role: 'codex-worker', rssBytes: 0.5 * GIB, elapsedSec: 7200, tracked: false }],
                untrackedWorkerCount: 4,
            },
        },
        inspectingMachineIds: {},
        inspectErrorsByMachineId: {},
        ...overrides,
    };
}

describe('SystemHealthPanel (ginghamDark theme)', () => {
    it('renders alerts, machine swap/workers, untracked inspection breakdown, and triggers refresh/inspect callbacks', () => {
        const controller = makeController();
        const onClose = vi.fn();
        const onOpenMachine = vi.fn();

        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <SystemHealthPanel controller={controller} onClose={onClose} onOpenMachine={onOpenMachine} />,
            );
        });

        const flattenText = (node: any): string => {
            if (node === null || node === undefined || typeof node === 'boolean') return '';
            if (typeof node === 'string' || typeof node === 'number') return String(node);
            if (Array.isArray(node)) return node.map(flattenText).join('');
            return node.children ? node.children.map(flattenText).join('') : '';
        };
        const textOutput = flattenText(tree.toJSON());
        expect(textOutput).toContain('Mac mini');
        expect(textOutput).toContain('6.5 GB');
        expect(textOutput).toContain('/v3/sessions/:id/messages');
        expect(textOutput).toContain('Long-running RPCs (60s)');
        expect(textOutput).toContain('steward:advise');
        expect(textOutput).toContain('#9999 codex-worker [Untracked]');
        expect(textOutput).toContain('4 untracked workers detected');

        // Manual machine switcher shows both pills and renders only the selected machine card
        expect(tree.root.findAllByProps({ testID: 'system-health-machine-switcher' })).toHaveLength(1);
        expect(tree.root.findAllByProps({ testID: 'system-health-machine-mac-mini' })).toHaveLength(1);
        expect(tree.root.findAllByProps({ testID: 'system-health-machine-mac-air' })).toHaveLength(0);

        const macAirPill = tree.root.findByProps({ testID: 'system-health-machine-pill-mac-air' });
        act(() => { macAirPill.props.onPress(); });
        expect(tree.root.findAllByProps({ testID: 'system-health-machine-mac-mini' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'system-health-machine-mac-air' })).toHaveLength(1);

        const macMiniPill = tree.root.findByProps({ testID: 'system-health-machine-pill-mac-mini' });
        act(() => { macMiniPill.props.onPress(); });
        expect(tree.root.findAllByProps({ testID: 'system-health-machine-mac-mini' })).toHaveLength(1);

        // Trigger manual refresh
        const refreshBtn = tree.root.findByProps({ testID: 'system-health-refresh-button' });
        act(() => { refreshBtn.props.onPress(); });
        expect(controller.refresh).toHaveBeenCalledTimes(1);

        // Trigger deep inspect on Mac mini
        const inspectBtn = tree.root.findByProps({ testID: 'system-health-inspect-mac-mini' });
        act(() => { inspectBtn.props.onPress(); });
        expect(controller.inspectMachine).toHaveBeenCalledWith('mac-mini');

        // Switch to runtime tab -> machine card hidden, server/client still visible
        const runtimeTab = tree.root.findByProps({ testID: 'system-health-tab-runtime' });
        act(() => { runtimeTab.props.onPress(); });
        expect(tree.root.findAllByProps({ testID: 'system-health-machine-mac-mini' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'system-health-server-card' })).toHaveLength(1);
        expect(tree.root.findAllByProps({ testID: 'system-health-client-card' })).toHaveLength(1);

        // Close button works
        const closeBtn = tree.root.findByProps({ testID: 'system-health-close-button' });
        act(() => { closeBtn.props.onPress(); });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('renders the direct Ops Bot button only on online Steward-Bot-capable machines and invokes onOpenOpsBot', () => {
        const controller = makeController();
        controller.machineRows[0].machine.metadata = {
            ...controller.machineRows[0].machine.metadata!,
            stewardBots: 1,
        };
        const onOpenOpsBot = vi.fn();
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <SystemHealthPanel
                    controller={controller}
                    onOpenOpsBot={onOpenOpsBot}
                    openingOpsBotMachineId={null}
                    opsBotError={null}
                />,
            );
        });

        const opsBtn = tree.root.findByProps({ testID: 'system-health-ops-bot-mac-mini' });
        act(() => { opsBtn.props.onPress(); });
        expect(onOpenOpsBot).toHaveBeenCalledTimes(1);
        expect(onOpenOpsBot).toHaveBeenCalledWith(
            controller.machineRows[0],
            controller.inspectionsByMachineId['mac-mini'],
        );

        // Switching to a machine without stewardBots hides the Ops Bot button
        const macAirPill = tree.root.findByProps({ testID: 'system-health-machine-pill-mac-air' });
        act(() => { macAirPill.props.onPress(); });
        expect(tree.root.findAllByProps({ testID: 'system-health-ops-bot-mac-air' })).toHaveLength(0);

        // Switch back to Mac mini to test offline hide and busy disable
        const macMiniPill = tree.root.findByProps({ testID: 'system-health-machine-pill-mac-mini' });
        act(() => { macMiniPill.props.onPress(); });

        // Offline machine with stewardBots also hides the Ops Bot button
        const offlineController = makeController();
        offlineController.machineRows[0].online = false;
        offlineController.machineRows[0].machine.metadata = {
            ...offlineController.machineRows[0].machine.metadata!,
            stewardBots: 1,
        };
        act(() => {
            tree.update(<SystemHealthPanel controller={offlineController} onOpenOpsBot={onOpenOpsBot} />);
        });
        expect(tree.root.findAllByProps({ testID: 'system-health-ops-bot-mac-mini' })).toHaveLength(0);

        // Busy launch on another machine disables the active machine's Ops Bot button
        const busyController = makeController();
        busyController.machineRows[0].machine.metadata = {
            ...busyController.machineRows[0].machine.metadata!,
            stewardBots: 1,
        };
        act(() => {
            tree.update(
                <SystemHealthPanel
                    controller={busyController}
                    onOpenOpsBot={onOpenOpsBot}
                    openingOpsBotMachineId="mac-air"
                />,
            );
        });
        const disabledOpsBtn = tree.root.findByProps({ testID: 'system-health-ops-bot-mac-mini' });
        expect(disabledOpsBtn.props.disabled).toBe(true);
    });

    it('hides Ops Bot button when machine does not advertise stewardBots capability', () => {
        const controller = makeController();
        const onOpenOpsBot = vi.fn();
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <SystemHealthPanel controller={controller} onOpenOpsBot={onOpenOpsBot} />,
            );
        });
        expect(tree.root.findAllByProps({ testID: 'system-health-ops-bot-mac-mini' })).toHaveLength(0);
    });
});
