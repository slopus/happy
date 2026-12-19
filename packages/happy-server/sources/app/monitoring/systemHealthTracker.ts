import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import type {
    MachineHealthSnapshot,
    ServerHealthSnapshot,
    ServerRouteHealth,
} from '@slopus/happy-wire';

interface HttpObservation {
    at: number;
    userId: string;
    route: string;
    statusCode: number;
    durationMs: number;
}

interface MachineHealthEntry {
    health: MachineHealthSnapshot;
    receivedAt: number;
}

const WINDOW_MS = 60_000;
const MAX_OBSERVATIONS = 4_000;
const MACHINE_STALE_MS = 10 * 60_000;
const MAX_MACHINES_PER_USER = 128;
const MAX_TRACKED_USERS = 10_000;
const TOP_ROUTES_LIMIT = 5;
const EL_RESOLUTION_MS = 20;
const EL_RESET_INTERVAL_MS = 10_000;
const MAX_EVENT_LOOP_LAG_MS = 600_000;

export function adjustEventLoopLagMs(p95Ns: number, resolutionMs: number = EL_RESOLUTION_MS): number | null {
    if (!Number.isFinite(p95Ns) || p95Ns < 0) return null;
    const adjustedMs = Math.max(0, (p95Ns / 1e6) - resolutionMs);
    return Math.min(MAX_EVENT_LOOP_LAG_MS, Math.round(adjustedMs * 10) / 10);
}

function percentile(sorted: readonly number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return Math.round(sorted[idx] * 10) / 10;
}

export class SystemHealthTracker {
    private observations: HttpObservation[] = [];
    private machineHealthByUser = new Map<string, Map<string, MachineHealthEntry>>();
    private elDelay: IntervalHistogram | null = null;
    private lastElLagMs = 0;
    private lastElResetAt = 0;

    constructor() {
        try {
            this.elDelay = monitorEventLoopDelay({ resolution: EL_RESOLUTION_MS });
            this.elDelay.enable();
        } catch {
            this.elDelay = null;
        }
    }

    private pruneObservations(now: number): void {
        const cutoff = now - WINDOW_MS;
        let dropCount = 0;
        while (dropCount < this.observations.length && this.observations[dropCount].at < cutoff) {
            dropCount += 1;
        }
        if (dropCount > 0) {
            this.observations.splice(0, dropCount);
        }
        if (this.observations.length > MAX_OBSERVATIONS) {
            this.observations.splice(0, this.observations.length - MAX_OBSERVATIONS);
        }
    }

    /**
     * Records an authenticated HTTP observation using ONLY matched Fastify route templates.
     * Unmatched URLs are collapsed to `(unmatched)` so raw paths (e.g. `/share/<publicId>` or `/session/<id>`)
     * can never leak into health telemetry. Unauthenticated requests (no `userId`) are ignored to keep
     * snapshots strictly tenant-isolated.
     */
    recordHttpObservation(
        matchedRouteTemplate: string | undefined,
        statusCode: number,
        durationMs: number,
        userId?: string,
        now: number = Date.now(),
    ): void {
        if (!userId || !Number.isFinite(durationMs) || durationMs < 0) return;
        const normalizedRoute = matchedRouteTemplate && matchedRouteTemplate.trim().length > 0
            ? matchedRouteTemplate.trim().slice(0, 256)
            : '(unmatched)';
        this.observations.push({
            at: now,
            userId,
            route: normalizedRoute,
            statusCode,
            durationMs,
        });
        if (this.observations.length > MAX_OBSERVATIONS) {
            this.pruneObservations(now);
        }
    }

    recordMachineHealth(userId: string, machineId: string, health: MachineHealthSnapshot, now: number = Date.now()): void {
        if (!userId || !machineId) return;
        let userMap = this.machineHealthByUser.get(userId);
        if (!userMap) {
            if (this.machineHealthByUser.size >= MAX_TRACKED_USERS) {
                const oldestKey = this.machineHealthByUser.keys().next().value;
                if (oldestKey) this.machineHealthByUser.delete(oldestKey);
            }
            userMap = new Map<string, MachineHealthEntry>();
            this.machineHealthByUser.set(userId, userMap);
        }
        if (!userMap.has(machineId) && userMap.size >= MAX_MACHINES_PER_USER) {
            const oldestMachine = userMap.keys().next().value;
            if (oldestMachine) userMap.delete(oldestMachine);
        }
        userMap.set(machineId, { health, receivedAt: now });
    }

    getMachineHealthForUser(userId: string, now: number = Date.now()): Record<string, MachineHealthSnapshot> {
        const userMap = this.machineHealthByUser.get(userId);
        if (!userMap) return {};
        const result: Record<string, MachineHealthSnapshot> = {};
        const staleBefore = now - MACHINE_STALE_MS;
        for (const [machineId, entry] of userMap.entries()) {
            if (entry.receivedAt < staleBefore) {
                userMap.delete(machineId);
                continue;
            }
            result[machineId] = entry.health;
        }
        if (userMap.size === 0) {
            this.machineHealthByUser.delete(userId);
        }
        return result;
    }

    sampleEventLoopLagMs(now: number = Date.now()): number {
        if (!this.elDelay) return this.lastElLagMs;
        if (this.elDelay.count > 0) {
            const adjusted = adjustEventLoopLagMs(this.elDelay.percentile(95), EL_RESOLUTION_MS);
            if (adjusted !== null) {
                this.lastElLagMs = adjusted;
            }
            // Rate-limit histogram resets so concurrent callers do not zero out lag readings for each other.
            if (now - this.lastElResetAt >= EL_RESET_INTERVAL_MS) {
                this.elDelay.reset();
                this.lastElResetAt = now;
            }
        }
        return this.lastElLagMs;
    }

    buildSnapshot(params: {
        userId: string;
        dbOk: boolean;
        dbPingMs: number | null;
        sockets: ServerHealthSnapshot['sockets'];
        now?: number;
    }): ServerHealthSnapshot {
        const now = params.now ?? Date.now();
        this.pruneObservations(now);

        const durations: number[] = [];
        let error5xxCount = 0;
        let error4xxCount = 0;
        const routeStats = new Map<string, { durations: number[]; error5xx: number }>();

        for (const obs of this.observations) {
            if (obs.userId !== params.userId) continue;
            durations.push(obs.durationMs);
            if (obs.statusCode >= 500) error5xxCount += 1;
            else if (obs.statusCode >= 400) error4xxCount += 1;

            let stat = routeStats.get(obs.route);
            if (!stat) {
                stat = { durations: [], error5xx: 0 };
                routeStats.set(obs.route, stat);
            }
            stat.durations.push(obs.durationMs);
            if (obs.statusCode >= 500) stat.error5xx += 1;
        }

        durations.sort((a, b) => a - b);

        const topRoutes: ServerRouteHealth[] = Array.from(routeStats.entries())
            .map(([route, stat]) => {
                stat.durations.sort((a, b) => a - b);
                return {
                    route,
                    count: stat.durations.length,
                    p95Ms: percentile(stat.durations, 0.95),
                    error5xx: stat.error5xx,
                };
            })
            .sort((a, b) => b.count - a.count || b.p95Ms - a.p95Ms)
            .slice(0, TOP_ROUTES_LIMIT);

        const mem = process.memoryUsage();
        return {
            sampledAt: now,
            uptimeSec: Math.max(0, Math.floor(process.uptime())),
            dbOk: params.dbOk,
            dbPingMs: params.dbPingMs === null ? null : Math.round(params.dbPingMs * 10) / 10,
            rssBytes: mem.rss,
            heapUsedBytes: mem.heapUsed,
            eventLoopLagMs: this.sampleEventLoopLagMs(now),
            windowSec: Math.round(WINDOW_MS / 1000),
            requestsPerMin: durations.length,
            error5xxCount,
            error4xxCount,
            latencyP50Ms: percentile(durations, 0.5),
            latencyP95Ms: percentile(durations, 0.95),
            latencyMaxMs: durations.length > 0 ? Math.round(durations[durations.length - 1] * 10) / 10 : 0,
            topRoutes,
            sockets: params.sockets,
            machines: this.getMachineHealthForUser(params.userId, now),
        };
    }

    resetForTest(): void {
        this.observations = [];
        this.machineHealthByUser.clear();
        this.lastElLagMs = 0;
        this.lastElResetAt = 0;
    }

    dispose(): void {
        try {
            this.elDelay?.disable();
        } catch {
            // ignore
        }
    }
}

export const systemHealthTracker = new SystemHealthTracker();
