import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClientPerfMonitor, sanitizePerfLabel } from './clientPerfMonitor';

describe('clientPerfMonitor', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('sanitizes RPC prefixes and HTTP IDs without leaking raw identifiers', () => {
        expect(sanitizePerfLabel('434a7ba3-4141-4cef-85e4-23925d8c6f15:machine-health-inspect')).toBe('machine-health-inspect');
        expect(sanitizePerfLabel('/v3/sessions/cmxu0sfdr00r8mgucrnvxuumg/messages?after_seq=10')).toBe('/v3/sessions/:id/messages');
        expect(sanitizePerfLabel('/v1/machines/434a7ba3-4141-4cef-85e4-23925d8c6f15?foo=bar')).toBe('/v1/machines/:id');
    });

    it('tracks rolling 60s RPC latency, slowest method, and long tasks', () => {
        const monitor = new ClientPerfMonitor();
        const t0 = 1_760_000_000_000;

        // Expired observations (> 60s)
        monitor.recordRpcLatency('m1:old-rpc', 9999, false, t0 - 70_000);
        monitor.recordLongTask(999, t0 - 70_000);

        // Active observations (standard interactive RPC/HTTP)
        monitor.recordRpcLatency('m1:steward:get_state', 120, true, t0 - 30_000);
        monitor.recordRpcLatency('m1:goalAssociationRead', 450, true, t0 - 15_000);
        monitor.recordRpcLatency('/v3/sessions/cmxu0sfdr00r8mgucrnvxuumg/messages', 1800, false, t0 - 5_000);
        // Long-running RPCs must be tracked separately without polluting interactive P95
        monitor.recordRpcLatency('m1:steward:advise', 15_030, true, t0 - 10_000);
        monitor.recordRpcLatency('m1:antigravity-model-catalog', 4_800, false, t0 - 8_000);
        monitor.recordLongTask(82, t0 - 12_000);
        monitor.recordLongTask(310, t0 - 3_000);

        const snap = monitor.getSnapshot('connected', 48, t0);
        expect(snap.socketStatus).toBe('connected');
        expect(snap.loadedSessions).toBe(48);
        expect(snap.rpcCount60s).toBe(3);
        expect(snap.rpcErrorCount60s).toBe(1);
        expect(snap.rpcP50Ms).toBe(450);
        expect(snap.rpcP95Ms).toBe(1800);
        expect(snap.slowestRpc).toEqual({ method: '/v3/sessions/:id/messages', durationMs: 1800 });
        expect(snap.longRpcCount60s).toBe(2);
        expect(snap.longRpcErrorCount60s).toBe(1);
        expect(snap.longRpcP95Ms).toBe(15_030);
        expect(snap.slowestLongRpc).toEqual({ method: 'steward:advise', durationMs: 15_030 });
        expect(snap.longTaskCount60s).toBe(2);
        expect(snap.longTaskMaxMs).toBe(310);
    });

    it('timestamps buffered longtask entries from timeOrigin+startTime and never replays or duplicates on resubscribe', () => {
        const pageLoadOrigin = 1_760_000_000_000;
        const now = pageLoadOrigin + 120_000; // 2 minutes after page load
        vi.spyOn(Date, 'now').mockReturnValue(now);

        const observeCalls: Array<{ type?: string; buffered?: boolean }> = [];
        const callbacks: Array<(list: { getEntries: () => Array<{ startTime: number; duration: number }> }) => void> = [];

        class FakePerformanceObserver {
            static supportedEntryTypes = ['longtask'];
            private cb: (list: any) => void;
            constructor(cb: (list: any) => void) {
                this.cb = cb;
                callbacks.push(cb);
            }
            observe(opts: any) {
                observeCalls.push(opts);
                if (opts?.buffered) {
                    // One expired page-load task (t=5s, age=115s) and one recent task (t=110s, age=10s)
                    this.cb({
                        getEntries: () => [
                            { startTime: 5_000, duration: 420 },
                            { startTime: 110_000, duration: 150 },
                        ],
                    });
                }
            }
            disconnect() {}
        }

        vi.stubGlobal('window', {});
        vi.stubGlobal('performance', { timeOrigin: pageLoadOrigin, now: () => 120_000 });
        vi.stubGlobal('PerformanceObserver', FakePerformanceObserver);

        const monitor = new ClientPerfMonitor();
        const unsub1 = monitor.subscribe(() => {});
        expect(observeCalls).toEqual([{ type: 'longtask', buffered: true }]);

        // Expired page-load long task (age 115s) must be dropped; only recent (10s old) retained
        const snap1 = monitor.getSnapshot('connected', 1, now);
        expect(snap1.longTaskCount60s).toBe(1);
        expect(snap1.longTaskMaxMs).toBe(150);

        // Unsubscribe -> dispose -> re-subscribe must NOT pass buffered:true or duplicate prior entries
        unsub1();
        const unsub2 = monitor.subscribe(() => {});
        expect(observeCalls).toEqual([
            { type: 'longtask', buffered: true },
            { type: 'longtask', buffered: false },
        ]);

        // Even if an observer delivers a duplicate startTime <= watermark, it is ignored; a newer task is accepted
        callbacks[1]({
            getEntries: () => [
                { startTime: 110_000, duration: 150 },
                { startTime: 118_000, duration: 220 },
            ],
        });
        const snap2 = monitor.getSnapshot('connected', 1, now);
        expect(snap2.longTaskCount60s).toBe(2);
        expect(snap2.longTaskMaxMs).toBe(220);
        unsub2();
    });
});
