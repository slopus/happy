import { describe, expect, it } from 'vitest';
import { SystemHealthTracker, adjustEventLoopLagMs } from './systemHealthTracker';
import type { MachineHealthSnapshot } from '@slopus/happy-wire';

const sampleMachine: MachineHealthSnapshot = {
    sampledAt: 1_760_000_000_000,
    platform: 'darwin',
    cpuCount: 10,
    loadAvg1m: 2.5,
    loadAvg5m: 2.0,
    memTotalBytes: 24 * 1024 ** 3,
    memAvailableBytes: 8 * 1024 ** 3,
    swapTotalBytes: 8 * 1024 ** 3,
    swapUsedBytes: 2 * 1024 ** 3,
    diskTotalBytes: 500 * 1024 ** 3,
    diskAvailableBytes: 120 * 1024 ** 3,
    daemonRssBytes: 400 * 1024 ** 2,
    daemonHeapUsedBytes: 120 * 1024 ** 2,
    daemonUptimeSec: 600,
    eventLoopLagMs: 14,
    trackedSessions: 5,
    workerProcessCount: 7,
    providerProcessCount: 5,
};

describe('SystemHealthTracker', () => {
    it('aggregates rolling 60s HTTP metrics strictly scoped per userId, collapses unmatched routes, and prunes expired samples', () => {
        const tracker = new SystemHealthTracker();
        try {
            const t0 = 1_760_000_000_000;
            // Expired (> 60s old)
            tracker.recordHttpObservation('/v1/old', 500, 9999, 'user-a', t0 - 70_000);
            // Unauthenticated (no userId) — must be ignored
            tracker.recordHttpObservation('/share/ps_secret_token', 200, 10, undefined, t0 - 5_000);
            // Other user's traffic — must not leak to user-a
            tracker.recordHttpObservation('/v1/secret-other-user', 500, 1234, 'user-b', t0 - 5_000);
            // Active within 60s for user-a
            tracker.recordHttpObservation('/v3/sessions/:id/messages', 200, 20, 'user-a', t0 - 30_000);
            tracker.recordHttpObservation('/v3/sessions/:id/messages', 200, 40, 'user-a', t0 - 20_000);
            tracker.recordHttpObservation('/v3/sessions/:id/messages', 502, 420, 'user-a', t0 - 10_000);
            tracker.recordHttpObservation(undefined, 404, 15, 'user-a', t0 - 5_000);

            const snapA = tracker.buildSnapshot({
                userId: 'user-a',
                dbOk: true,
                dbPingMs: 4.2,
                sockets: { total: 3, userScoped: 1, machineScoped: 2, sessionScoped: 0 },
                now: t0,
            });

            expect(snapA.requestsPerMin).toBe(4);
            expect(snapA.error5xxCount).toBe(1);
            expect(snapA.error4xxCount).toBe(1);
            expect(snapA.latencyP50Ms).toBe(20);
            expect(snapA.latencyP95Ms).toBe(420);
            expect(snapA.latencyMaxMs).toBe(420);
            expect(snapA.topRoutes[0]).toEqual({
                route: '/v3/sessions/:id/messages',
                count: 3,
                p95Ms: 420,
                error5xx: 1,
            });
            expect(snapA.topRoutes[1].route).toBe('(unmatched)');
            expect(JSON.stringify(snapA)).not.toContain('ps_secret_token');
            expect(JSON.stringify(snapA)).not.toContain('secret-other-user');

            // User B sees only their own 1 observation
            const snapB = tracker.buildSnapshot({
                userId: 'user-b',
                dbOk: true,
                dbPingMs: 4.2,
                sockets: { total: 1, userScoped: 1, machineScoped: 0, sessionScoped: 0 },
                now: t0,
            });
            expect(snapB.requestsPerMin).toBe(1);
            expect(snapB.topRoutes.map((r) => r.route)).toEqual(['/v1/secret-other-user']);
        } finally {
            tracker.dispose();
        }
    });

    it('isolates cached machine health per user and evicts stale entries after 10 minutes', () => {
        const tracker = new SystemHealthTracker();
        try {
            const t0 = 1_760_000_000_000;
            tracker.recordMachineHealth('user-a', 'mac-mini', sampleMachine, t0);
            tracker.recordMachineHealth('user-b', 'other-mac', { ...sampleMachine, cpuCount: 4 }, t0);

            const userAMachines = tracker.getMachineHealthForUser('user-a', t0 + 30_000);
            expect(Object.keys(userAMachines)).toEqual(['mac-mini']);
            expect(userAMachines['mac-mini'].cpuCount).toBe(10);

            const userBMachines = tracker.getMachineHealthForUser('user-b', t0 + 30_000);
            expect(Object.keys(userBMachines)).toEqual(['other-mac']);

            // Evicted after > 10 min without heartbeat
            expect(tracker.getMachineHealthForUser('user-a', t0 + 11 * 60_000)).toEqual({});
        } finally {
            tracker.dispose();
        }
    });

    it('does not zero out event-loop lag on back-to-back reads', () => {
        const tracker = new SystemHealthTracker();
        try {
            const t0 = 1_760_000_000_000;
            const first = tracker.sampleEventLoopLagMs(t0);
            const second = tracker.sampleEventLoopLagMs(t0 + 100);
            expect(first).toBeGreaterThanOrEqual(0);
            expect(second).toBeGreaterThanOrEqual(0);
            expect(second).toBe(first);
        } finally {
            tracker.dispose();
        }
    });

    it('subtracts histogram resolution baseline deterministically and clamps bounds', () => {
        expect(adjustEventLoopLagMs(22.1 * 1e6, 20)).toBe(2.1);
        expect(adjustEventLoopLagMs(18.5 * 1e6, 20)).toBe(0);
        expect(adjustEventLoopLagMs(170 * 1e6, 20)).toBe(150);
        expect(adjustEventLoopLagMs(900_000 * 1e6, 20)).toBe(600_000);
        expect(adjustEventLoopLagMs(-5)).toBeNull();
        expect(adjustEventLoopLagMs(Number.NaN)).toBeNull();
    });
});
