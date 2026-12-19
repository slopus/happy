import { describe, expect, it } from 'vitest';
import {
    MachineHealthInspectResponseSchema,
    MachineHealthSnapshotSchema,
    ServerHealthSnapshotSchema,
    combineHealthLevels,
    evaluateClientPerf,
    evaluateMachineHealth,
    evaluateServerHealth,
    getDiskFreePercent,
    getMemoryUsedPercent,
    type ClientPerfSnapshot,
    type MachineHealthSnapshot,
    type ServerHealthSnapshot,
} from './systemHealth';

const GIB = 1024 ** 3;

function makeHealthyMachine(overrides: Partial<MachineHealthSnapshot> = {}): MachineHealthSnapshot {
    return {
        sampledAt: 1_760_000_000_000,
        platform: 'darwin',
        cpuCount: 10,
        loadAvg1m: 2.1,
        loadAvg5m: 1.9,
        memTotalBytes: 24 * GIB,
        memAvailableBytes: 10 * GIB,
        swapTotalBytes: 4 * GIB,
        swapUsedBytes: 0.5 * GIB,
        diskTotalBytes: 500 * GIB,
        diskAvailableBytes: 180 * GIB,
        daemonRssBytes: 0.4 * GIB,
        daemonHeapUsedBytes: 0.15 * GIB,
        daemonUptimeSec: 3600,
        eventLoopLagMs: 12,
        trackedSessions: 12,
        workerProcessCount: 14,
        providerProcessCount: 12,
        ...overrides,
    };
}

function makeHealthyServer(overrides: Partial<ServerHealthSnapshot> = {}): ServerHealthSnapshot {
    return {
        sampledAt: 1_760_000_000_000,
        uptimeSec: 7200,
        dbOk: true,
        dbPingMs: 6,
        rssBytes: 0.45 * GIB,
        heapUsedBytes: 0.18 * GIB,
        eventLoopLagMs: 8,
        windowSec: 60,
        requestsPerMin: 90,
        error5xxCount: 0,
        error4xxCount: 2,
        latencyP50Ms: 12,
        latencyP95Ms: 45,
        latencyMaxMs: 120,
        topRoutes: [{ route: '/v3/sessions/:id/messages', count: 30, p95Ms: 42, error5xx: 0 }],
        sockets: { total: 5, userScoped: 2, machineScoped: 3, sessionScoped: 0 },
        machines: {},
        ...overrides,
    };
}

function makeHealthyClient(overrides: Partial<ClientPerfSnapshot> = {}): ClientPerfSnapshot {
    return {
        sampledAt: 1_760_000_000_000,
        socketStatus: 'connected',
        rpcCount60s: 12,
        rpcErrorCount60s: 0,
        rpcP50Ms: 85,
        rpcP95Ms: 240,
        rpcMaxMs: 390,
        slowestRpc: { method: 'machine-health-inspect', durationMs: 390 },
        longTaskCount60s: 0,
        longTaskMaxMs: 0,
        jsHeapUsedBytes: 120 * 1024 * 1024,
        jsHeapLimitBytes: 2 * GIB,
        loadedSessions: 42,
        ...overrides,
    };
}

describe('systemHealth wire schemas and evaluators', () => {
    it('validates machine, inspect, and server health snapshots', () => {
        const machine = makeHealthyMachine();
        expect(MachineHealthSnapshotSchema.parse(machine)).toEqual(machine);

        const inspect = {
            ok: true as const,
            health: machine,
            processBreakdown: [{ agent: 'codex', count: 10, totalRssBytes: 2 * GIB }],
            topProcesses: [{ pid: 1234, role: 'codex-provider', rssBytes: 0.5 * GIB, elapsedSec: 1200, tracked: false }],
            untrackedWorkerCount: 2,
        };
        expect(MachineHealthInspectResponseSchema.parse(inspect)).toEqual(inspect);

        const server = makeHealthyServer({ machines: { 'machine-1': machine } });
        expect(ServerHealthSnapshotSchema.parse(server)).toEqual(server);
    });

    it('computes memory used and disk free percentages safely', () => {
        expect(getMemoryUsedPercent({ memTotalBytes: 24 * GIB, memAvailableBytes: 6 * GIB })).toBe(75);
        expect(getMemoryUsedPercent({ memTotalBytes: 0, memAvailableBytes: 0 })).toBe(0);
        expect(getDiskFreePercent({ diskTotalBytes: 500 * GIB, diskAvailableBytes: 100 * GIB })).toBe(20);
        expect(getDiskFreePercent({ diskTotalBytes: null, diskAvailableBytes: null })).toBeNull();
    });

    it('flags swap spiral, high daemon RSS, and lingering worker count before crash', () => {
        expect(evaluateMachineHealth(makeHealthyMachine())).toEqual({ level: 'healthy', alerts: [] });

        const warningRes = evaluateMachineHealth(
            makeHealthyMachine({ swapUsedBytes: 5 * GIB, daemonRssBytes: 2.4 * GIB }),
            { id: 'mac-mini', name: 'Mac mini' },
        );
        expect(warningRes.level).toBe('warning');
        expect(warningRes.alerts.map((a) => a.code)).toEqual(['machine-swap-high', 'machine-daemon-rss-high']);
        expect(warningRes.alerts[0].targetName).toBe('Mac mini');

        const criticalRes = evaluateMachineHealth(
            makeHealthyMachine({
                swapUsedBytes: 23.3 * GIB,
                memAvailableBytes: 1 * GIB,
                workerProcessCount: 150,
                diskAvailableBytes: 3 * GIB,
            }),
        );
        expect(criticalRes.level).toBe('critical');
        expect(criticalRes.alerts.map((a) => a.code)).toEqual([
            'machine-swap-high',
            'machine-memory-high',
            'machine-workers-high',
            'machine-disk-low',
        ]);
    });

    it('evaluates server and client degradation accurately', () => {
        expect(evaluateServerHealth(makeHealthyServer())).toEqual({ level: 'healthy', alerts: [] });

        const serverBad = evaluateServerHealth(makeHealthyServer({
            dbOk: false,
            error5xxCount: 6,
            latencyP95Ms: 2500,
        }));
        expect(serverBad.level).toBe('critical');
        expect(serverBad.alerts.map((a) => a.code)).toEqual([
            'server-db-down',
            'server-5xx',
            'server-latency-high',
        ]);

        expect(evaluateClientPerf(makeHealthyClient())).toEqual({ level: 'healthy', alerts: [] });
        const clientSlow = evaluateClientPerf(makeHealthyClient({
            rpcP95Ms: 1800,
            longTaskCount60s: 6,
            longTaskMaxMs: 320,
        }));
        expect(clientSlow.level).toBe('warning');
        expect(clientSlow.alerts.map((a) => a.code)).toEqual(['client-rpc-slow', 'client-long-tasks']);
        expect(clientSlow.alerts[1]).toMatchObject({ level: 'warning', value: 320, unit: 'ms' });

        // Count-triggered critical when max duration is below the critical duration threshold reports count, not misleading ms
        const clientManyMediumTasks = evaluateClientPerf(makeHealthyClient({
            longTaskCount60s: 18,
            longTaskMaxMs: 233,
        }));
        expect(clientManyMediumTasks.level).toBe('critical');
        expect(clientManyMediumTasks.alerts).toEqual([
            expect.objectContaining({ code: 'client-long-tasks', level: 'critical', value: 18, unit: 'count' }),
        ]);

        // Duration-triggered critical reports max duration in ms
        const clientSingleFreeze = evaluateClientPerf(makeHealthyClient({
            longTaskCount60s: 2,
            longTaskMaxMs: 920,
        }));
        expect(clientSingleFreeze.level).toBe('critical');
        expect(clientSingleFreeze.alerts).toEqual([
            expect.objectContaining({ code: 'client-long-tasks', level: 'critical', value: 920, unit: 'ms' }),
        ]);

        // Count-triggered warning when max duration is below warning duration threshold reports count
        const clientWarningCountOnly = evaluateClientPerf(makeHealthyClient({
            longTaskCount60s: 6,
            longTaskMaxMs: 140,
        }));
        expect(clientWarningCountOnly.level).toBe('warning');
        expect(clientWarningCountOnly.alerts).toEqual([
            expect.objectContaining({ code: 'client-long-tasks', level: 'warning', value: 6, unit: 'count' }),
        ]);

        expect(combineHealthLevels(['healthy', 'warning', 'critical'])).toBe('critical');
        expect(combineHealthLevels(['healthy', 'warning'])).toBe('warning');
        expect(combineHealthLevels([])).toBe('healthy');
    });
});
