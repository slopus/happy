import { z } from 'zod';

export const HealthLevelSchema = z.enum(['healthy', 'warning', 'critical']);
export type HealthLevel = z.infer<typeof HealthLevelSchema>;

export const MachineHealthSnapshotSchema = z.object({
    sampledAt: z.number().finite().positive(),
    platform: z.string().min(1).max(32),
    cpuCount: z.number().int().min(1).max(1024),
    loadAvg1m: z.number().finite().min(0).max(100_000),
    loadAvg5m: z.number().finite().min(0).max(100_000),
    memTotalBytes: z.number().finite().min(0),
    memAvailableBytes: z.number().finite().min(0),
    swapTotalBytes: z.number().finite().min(0).nullable(),
    swapUsedBytes: z.number().finite().min(0).nullable(),
    diskTotalBytes: z.number().finite().min(0).nullable(),
    diskAvailableBytes: z.number().finite().min(0).nullable(),
    daemonRssBytes: z.number().finite().min(0),
    daemonHeapUsedBytes: z.number().finite().min(0),
    daemonUptimeSec: z.number().int().min(0),
    eventLoopLagMs: z.number().finite().min(0).max(600_000),
    trackedSessions: z.number().int().min(0).max(100_000),
    workerProcessCount: z.number().int().min(0).max(100_000).nullable(),
    providerProcessCount: z.number().int().min(0).max(100_000).nullable(),
});
export type MachineHealthSnapshot = z.infer<typeof MachineHealthSnapshotSchema>;

export const MachineProcessBreakdownItemSchema = z.object({
    agent: z.string().min(1).max(64),
    count: z.number().int().min(0).max(100_000),
    totalRssBytes: z.number().finite().min(0),
});
export type MachineProcessBreakdownItem = z.infer<typeof MachineProcessBreakdownItemSchema>;

export const MachineTopProcessSchema = z.object({
    pid: z.number().int().min(1),
    role: z.string().min(1).max(64),
    rssBytes: z.number().finite().min(0),
    elapsedSec: z.number().int().min(0).nullable(),
    tracked: z.boolean(),
});
export type MachineTopProcess = z.infer<typeof MachineTopProcessSchema>;

export const MachineHealthInspectRequestSchema = z.object({
    includeProcesses: z.boolean().optional(),
}).strict();
export type MachineHealthInspectRequest = z.infer<typeof MachineHealthInspectRequestSchema>;

export const MachineHealthInspectResponseSchema = z.object({
    ok: z.literal(true),
    health: MachineHealthSnapshotSchema,
    processBreakdown: z.array(MachineProcessBreakdownItemSchema).max(32),
    topProcesses: z.array(MachineTopProcessSchema).max(16),
    untrackedWorkerCount: z.number().int().min(0).max(100_000),
});
export type MachineHealthInspectResponse = z.infer<typeof MachineHealthInspectResponseSchema>;

export const ServerRouteHealthSchema = z.object({
    route: z.string().min(1).max(256),
    count: z.number().int().min(0),
    p95Ms: z.number().finite().min(0),
    error5xx: z.number().int().min(0),
});
export type ServerRouteHealth = z.infer<typeof ServerRouteHealthSchema>;

export const ServerHealthSnapshotSchema = z.object({
    sampledAt: z.number().finite().positive(),
    uptimeSec: z.number().int().min(0),
    dbOk: z.boolean(),
    dbPingMs: z.number().finite().min(0).nullable(),
    rssBytes: z.number().finite().min(0),
    heapUsedBytes: z.number().finite().min(0),
    eventLoopLagMs: z.number().finite().min(0),
    windowSec: z.number().int().min(1).max(3600),
    requestsPerMin: z.number().finite().min(0),
    error5xxCount: z.number().int().min(0),
    error4xxCount: z.number().int().min(0),
    latencyP50Ms: z.number().finite().min(0),
    latencyP95Ms: z.number().finite().min(0),
    latencyMaxMs: z.number().finite().min(0),
    topRoutes: z.array(ServerRouteHealthSchema).max(10),
    sockets: z.object({
        total: z.number().int().min(0),
        userScoped: z.number().int().min(0),
        machineScoped: z.number().int().min(0),
        sessionScoped: z.number().int().min(0),
    }),
    machines: z.record(z.string(), MachineHealthSnapshotSchema),
});
export type ServerHealthSnapshot = z.infer<typeof ServerHealthSnapshotSchema>;

export interface ClientPerfSnapshot {
    sampledAt: number;
    socketStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
    rpcCount60s: number;
    rpcErrorCount60s: number;
    rpcP50Ms: number;
    rpcP95Ms: number;
    rpcMaxMs: number;
    slowestRpc: { method: string; durationMs: number } | null;
    longRpcCount60s?: number;
    longRpcErrorCount60s?: number;
    longRpcP95Ms?: number;
    slowestLongRpc?: { method: string; durationMs: number } | null;
    longTaskCount60s: number;
    longTaskMaxMs: number;
    jsHeapUsedBytes: number | null;
    jsHeapLimitBytes: number | null;
    loadedSessions: number;
}

export type HealthAlertCode =
    | 'machine-swap-high'
    | 'machine-memory-high'
    | 'machine-cpu-high'
    | 'machine-daemon-rss-high'
    | 'machine-workers-high'
    | 'machine-disk-low'
    | 'machine-event-loop-lag'
    | 'server-db-down'
    | 'server-db-slow'
    | 'server-latency-high'
    | 'server-5xx'
    | 'server-event-loop-lag'
    | 'server-rss-high'
    | 'client-disconnected'
    | 'client-rpc-slow'
    | 'client-long-tasks';

export interface HealthAlert {
    code: HealthAlertCode;
    level: Exclude<HealthLevel, 'healthy'>;
    scope: 'machine' | 'server' | 'client';
    targetId?: string;
    targetName?: string;
    value: number;
    unit?: 'ms' | 'count';
}

export const HEALTH_THRESHOLDS = {
    gib: 1024 ** 3,
    swapWarningBytes: 4 * 1024 ** 3,
    swapCriticalBytes: 10 * 1024 ** 3,
    memUsedWarningPct: 82,
    memUsedCriticalPct: 92,
    cpuLoadRatioWarning: 1.2,
    cpuLoadRatioCritical: 2.0,
    daemonRssWarningBytes: 1.5 * 1024 ** 3,
    daemonRssCriticalBytes: 3.0 * 1024 ** 3,
    workersWarningCount: 60,
    workersCriticalCount: 120,
    diskAvailWarningBytes: 15 * 1024 ** 3,
    diskAvailCriticalBytes: 5 * 1024 ** 3,
    diskAvailWarningPct: 8,
    diskAvailCriticalPct: 3,
    eventLoopWarningMs: 150,
    eventLoopCriticalMs: 500,
    serverLatencyP95WarningMs: 800,
    serverLatencyP95CriticalMs: 2000,
    server5xxWarningCount: 1,
    server5xxCriticalCount: 5,
    serverDbPingWarningMs: 150,
    serverDbPingCriticalMs: 500,
    serverRssWarningBytes: 1.5 * 1024 ** 3,
    serverRssCriticalBytes: 3.0 * 1024 ** 3,
    clientRpcP95WarningMs: 1500,
    clientRpcP95CriticalMs: 4000,
    clientLongTaskCountWarning: 5,
    clientLongTaskCountCritical: 15,
    clientLongTaskMaxWarningMs: 250,
    clientLongTaskMaxCriticalMs: 800,
} as const;

const LEVEL_RANK: Record<HealthLevel, number> = {
    healthy: 0,
    warning: 1,
    critical: 2,
};

export function combineHealthLevels(levels: readonly HealthLevel[]): HealthLevel {
    let best: HealthLevel = 'healthy';
    for (const level of levels) {
        if (LEVEL_RANK[level] > LEVEL_RANK[best]) {
            best = level;
        }
    }
    return best;
}

export function getMemoryUsedPercent(snapshot: Pick<MachineHealthSnapshot, 'memTotalBytes' | 'memAvailableBytes'>): number {
    if (snapshot.memTotalBytes <= 0) return 0;
    const used = Math.max(0, snapshot.memTotalBytes - snapshot.memAvailableBytes);
    return Math.min(100, Math.round((used / snapshot.memTotalBytes) * 1000) / 10);
}

export function getDiskFreePercent(snapshot: Pick<MachineHealthSnapshot, 'diskTotalBytes' | 'diskAvailableBytes'>): number | null {
    if (!snapshot.diskTotalBytes || snapshot.diskTotalBytes <= 0 || snapshot.diskAvailableBytes === null) {
        return null;
    }
    return Math.min(100, Math.max(0, Math.round((snapshot.diskAvailableBytes / snapshot.diskTotalBytes) * 1000) / 10));
}

export function evaluateMachineHealth(
    snapshot: MachineHealthSnapshot,
    target?: { id?: string; name?: string },
): { level: HealthLevel; alerts: HealthAlert[] } {
    const alerts: HealthAlert[] = [];
    const push = (code: HealthAlertCode, level: Exclude<HealthLevel, 'healthy'>, value: number) => {
        alerts.push({
            code,
            level,
            scope: 'machine',
            targetId: target?.id,
            targetName: target?.name,
            value,
        });
    };

    if (snapshot.swapUsedBytes !== null) {
        if (snapshot.swapUsedBytes >= HEALTH_THRESHOLDS.swapCriticalBytes) {
            push('machine-swap-high', 'critical', snapshot.swapUsedBytes);
        } else if (snapshot.swapUsedBytes >= HEALTH_THRESHOLDS.swapWarningBytes) {
            push('machine-swap-high', 'warning', snapshot.swapUsedBytes);
        }
    }

    const memUsedPct = getMemoryUsedPercent(snapshot);
    if (memUsedPct >= HEALTH_THRESHOLDS.memUsedCriticalPct) {
        push('machine-memory-high', 'critical', memUsedPct);
    } else if (memUsedPct >= HEALTH_THRESHOLDS.memUsedWarningPct) {
        push('machine-memory-high', 'warning', memUsedPct);
    }

    const loadRatio = snapshot.cpuCount > 0 ? snapshot.loadAvg1m / snapshot.cpuCount : 0;
    if (loadRatio >= HEALTH_THRESHOLDS.cpuLoadRatioCritical) {
        push('machine-cpu-high', 'critical', Math.round(loadRatio * 100) / 100);
    } else if (loadRatio >= HEALTH_THRESHOLDS.cpuLoadRatioWarning) {
        push('machine-cpu-high', 'warning', Math.round(loadRatio * 100) / 100);
    }

    if (snapshot.daemonRssBytes >= HEALTH_THRESHOLDS.daemonRssCriticalBytes) {
        push('machine-daemon-rss-high', 'critical', snapshot.daemonRssBytes);
    } else if (snapshot.daemonRssBytes >= HEALTH_THRESHOLDS.daemonRssWarningBytes) {
        push('machine-daemon-rss-high', 'warning', snapshot.daemonRssBytes);
    }

    const workers = snapshot.workerProcessCount ?? snapshot.trackedSessions;
    if (workers >= HEALTH_THRESHOLDS.workersCriticalCount) {
        push('machine-workers-high', 'critical', workers);
    } else if (workers >= HEALTH_THRESHOLDS.workersWarningCount) {
        push('machine-workers-high', 'warning', workers);
    }

    const diskFreePct = getDiskFreePercent(snapshot);
    if (snapshot.diskAvailableBytes !== null) {
        const isCritical = snapshot.diskAvailableBytes < HEALTH_THRESHOLDS.diskAvailCriticalBytes
            || (diskFreePct !== null && diskFreePct < HEALTH_THRESHOLDS.diskAvailCriticalPct);
        const isWarning = snapshot.diskAvailableBytes < HEALTH_THRESHOLDS.diskAvailWarningBytes
            || (diskFreePct !== null && diskFreePct < HEALTH_THRESHOLDS.diskAvailWarningPct);
        if (isCritical) {
            push('machine-disk-low', 'critical', snapshot.diskAvailableBytes);
        } else if (isWarning) {
            push('machine-disk-low', 'warning', snapshot.diskAvailableBytes);
        }
    }

    if (snapshot.eventLoopLagMs >= HEALTH_THRESHOLDS.eventLoopCriticalMs) {
        push('machine-event-loop-lag', 'critical', snapshot.eventLoopLagMs);
    } else if (snapshot.eventLoopLagMs >= HEALTH_THRESHOLDS.eventLoopWarningMs) {
        push('machine-event-loop-lag', 'warning', snapshot.eventLoopLagMs);
    }

    return {
        level: combineHealthLevels(alerts.map((a) => a.level)),
        alerts,
    };
}

export function evaluateServerHealth(
    snapshot: ServerHealthSnapshot,
): { level: HealthLevel; alerts: HealthAlert[] } {
    const alerts: HealthAlert[] = [];
    const push = (code: HealthAlertCode, level: Exclude<HealthLevel, 'healthy'>, value: number) => {
        alerts.push({ code, level, scope: 'server', value });
    };

    if (!snapshot.dbOk) {
        push('server-db-down', 'critical', 0);
    } else if (snapshot.dbPingMs !== null) {
        if (snapshot.dbPingMs >= HEALTH_THRESHOLDS.serverDbPingCriticalMs) {
            push('server-db-slow', 'critical', snapshot.dbPingMs);
        } else if (snapshot.dbPingMs >= HEALTH_THRESHOLDS.serverDbPingWarningMs) {
            push('server-db-slow', 'warning', snapshot.dbPingMs);
        }
    }

    if (snapshot.error5xxCount >= HEALTH_THRESHOLDS.server5xxCriticalCount) {
        push('server-5xx', 'critical', snapshot.error5xxCount);
    } else if (snapshot.error5xxCount >= HEALTH_THRESHOLDS.server5xxWarningCount) {
        push('server-5xx', 'warning', snapshot.error5xxCount);
    }

    if (snapshot.latencyP95Ms >= HEALTH_THRESHOLDS.serverLatencyP95CriticalMs) {
        push('server-latency-high', 'critical', snapshot.latencyP95Ms);
    } else if (snapshot.latencyP95Ms >= HEALTH_THRESHOLDS.serverLatencyP95WarningMs) {
        push('server-latency-high', 'warning', snapshot.latencyP95Ms);
    }

    if (snapshot.eventLoopLagMs >= HEALTH_THRESHOLDS.eventLoopCriticalMs) {
        push('server-event-loop-lag', 'critical', snapshot.eventLoopLagMs);
    } else if (snapshot.eventLoopLagMs >= HEALTH_THRESHOLDS.eventLoopWarningMs) {
        push('server-event-loop-lag', 'warning', snapshot.eventLoopLagMs);
    }

    if (snapshot.rssBytes >= HEALTH_THRESHOLDS.serverRssCriticalBytes) {
        push('server-rss-high', 'critical', snapshot.rssBytes);
    } else if (snapshot.rssBytes >= HEALTH_THRESHOLDS.serverRssWarningBytes) {
        push('server-rss-high', 'warning', snapshot.rssBytes);
    }

    return {
        level: combineHealthLevels(alerts.map((a) => a.level)),
        alerts,
    };
}

export function evaluateClientPerf(
    snapshot: ClientPerfSnapshot,
): { level: HealthLevel; alerts: HealthAlert[] } {
    const alerts: HealthAlert[] = [];
    const push = (
        code: HealthAlertCode,
        level: Exclude<HealthLevel, 'healthy'>,
        value: number,
        unit?: 'ms' | 'count',
    ) => {
        alerts.push({ code, level, scope: 'client', value, ...(unit ? { unit } : {}) });
    };

    if (snapshot.socketStatus === 'disconnected' || snapshot.socketStatus === 'error') {
        push('client-disconnected', 'critical', 0);
    }

    if (snapshot.rpcCount60s > 0) {
        if (snapshot.rpcP95Ms >= HEALTH_THRESHOLDS.clientRpcP95CriticalMs) {
            push('client-rpc-slow', 'critical', snapshot.rpcP95Ms, 'ms');
        } else if (snapshot.rpcP95Ms >= HEALTH_THRESHOLDS.clientRpcP95WarningMs) {
            push('client-rpc-slow', 'warning', snapshot.rpcP95Ms, 'ms');
        }
    }

    if (
        snapshot.longTaskCount60s >= HEALTH_THRESHOLDS.clientLongTaskCountCritical
        || snapshot.longTaskMaxMs >= HEALTH_THRESHOLDS.clientLongTaskMaxCriticalMs
    ) {
        if (snapshot.longTaskMaxMs >= HEALTH_THRESHOLDS.clientLongTaskMaxCriticalMs) {
            push('client-long-tasks', 'critical', snapshot.longTaskMaxMs, 'ms');
        } else {
            push('client-long-tasks', 'critical', snapshot.longTaskCount60s, 'count');
        }
    } else if (
        snapshot.longTaskCount60s >= HEALTH_THRESHOLDS.clientLongTaskCountWarning
        || snapshot.longTaskMaxMs >= HEALTH_THRESHOLDS.clientLongTaskMaxWarningMs
    ) {
        if (snapshot.longTaskMaxMs >= HEALTH_THRESHOLDS.clientLongTaskMaxWarningMs) {
            push('client-long-tasks', 'warning', snapshot.longTaskMaxMs, 'ms');
        } else {
            push('client-long-tasks', 'warning', snapshot.longTaskCount60s, 'count');
        }
    }

    return {
        level: combineHealthLevels(alerts.map((a) => a.level)),
        alerts,
    };
}
