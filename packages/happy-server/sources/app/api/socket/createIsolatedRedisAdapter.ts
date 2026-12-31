import { boundRecoveryReads, boundedRecovery } from './recoveryBudget';
import { installRpcPeerDiagnostics } from './rpcPeerDiagnostics';
import { log } from '@/utils/log';
import { createLogThrottle, instrumentStreamReads, redisErrorCode } from '@/app/monitoring/redisHealth';
import { recoveryResults, redisStreamReadDuration, redisStreamReadFailuresCounter } from '@/app/monitoring/metrics2';
import { createAdapter } from '@socket.io/redis-streams-adapter';
import type { Redis } from 'ioredis';

/*
 * socket.io awaits `restoreSession` before auth middleware for every client
 * that reconnects with a pid, and a Redis command on a half-open connection
 * never settles. On 2026-09-23 that held every reconnect in prod until the
 * client's 20s connect timeout, for ~17 minutes. Past this deadline the client
 * connects without recovery (missed events are re-fetched over REST) instead
 * of not connecting at all.
 */
export const RESTORE_SESSION_TIMEOUT_MS = 3_000;

/*
 * Entries per XREAD. The 0.2.x adapter re-requests the same offset after a
 * failed read, so a reply that cannot arrive inside the 5s commandTimeout is a
 * permanent stall. On 2026-10-21 COUNT 2000 replies were 6-10MB and a degraded
 * node read them at ~0.6MB/s (10-16s). 200 keeps a typical reply near 1MB.
 * BLOCK 100 only waits when nothing is pending, so a backlog still drains one
 * round trip per 200 entries, far above prod's ~100 writes/s. A single
 * multi-MB entry can still exceed the timeout; the bus reader fence covers it.
 */
export const CLUSTER_BUS_READ_COUNT = 200;

/*
 * Entries the stream keeps. The cap counts entries, not bytes, and the stream
 * lives in a Redis shared with other services and has no TTL, so it is never
 * evicted. On 2026-11-30 200000 entries held ~25 min of traffic at ~130
 * writes/s, averaged ~7KB (RPC payloads up to 5.6MB), and used ~1.4GB; a burst
 * of large entries added ~3.6GB and coincided with 1.5s XADDs and search
 * timeouts on that Redis. The stream only has to outlast reader lag and the
 * 2-minute connection recovery window: 30000 is ~4 min at that rate.
 */
export const CLUSTER_BUS_MAX_LEN = 30000;

export function createIsolatedRedisAdapter(
    writer: Redis,
    reader: Redis,
    options: Parameters<typeof createAdapter>[1],
    hooks: { onRead?: (result: 'success' | 'failure', seconds: number) => void } = {},
): ReturnType<typeof createAdapter> {
    const active = new Set<ReturnType<ReturnType<typeof createAdapter>>>();
    const bus = options?.streamName === 'socket.io.managed' ? 'managed' : 'account';
    const shouldLogReadFailure = createLogThrottle(60_000);
    const shouldLogSlowRead = createLogThrottle(60_000);
    instrumentStreamReads(reader, (result, seconds, error) => {
        // Closing the last namespace intentionally disconnects its pending read.
        if (active.size === 0) return;
        redisStreamReadDuration.observe({ bus, result }, seconds);
        try { hooks.onRead?.(result, seconds); } catch { /* A hook must not stop the stream reader. */ }
        if (result === 'failure') {
            const code = redisErrorCode(error);
            redisStreamReadFailuresCounter.inc({ bus, code });
            if (shouldLogReadFailure(code)) {
                log({ module: 'websocket', level: 'warn' },
                    `cluster stream read failed (${bus}, ${code}, throttled to 1/min) — cross-replica routing is degraded`);
            }
        } else if (seconds > 1 && shouldLogSlowRead('slow')) {
            log({ module: 'websocket', level: 'warn' },
                `cluster stream read slow (${bus}, ${Math.round(seconds * 1000)}ms, throttled to 1/min)`);
        }
    });
    // The 0.2.x adapter runs ioredis XREAD BLOCK 100 on its publishing client.
    // Redis queues XADD behind that read, on both the requesting and replying
    // replicas. These dedicated clients share configuration, not a connection.
    // Leave all writes/recovery operations (including instrumented xadd) intact.
    writer.xread = reader.xread.bind(reader);
    /*
     * The adapter's persistSession() is declared `: void` and drops the
     * promise of its SET (0.2.3 dist/adapter.js:147-152), and socket.io calls
     * persistSession un-awaited for every recoverable disconnect
     * (dist/socket.js:544). That write used to stay pending forever on a
     * stalled connection; with `commandTimeout` it rejects, with nothing
     * holding it — and main.ts turns an unhandled rejection into
     * process.exit(1), so one client disconnecting during a Redis stall would
     * take the replica down. Attach a handler where the promise is still
     * reachable. The promise itself is returned untouched, so a caller that
     * does await this write still sees the failure.
     */
    const shouldLogPersistFailure = createLogThrottle(60_000);
    const set = writer.set.bind(writer) as (...args: unknown[]) => Promise<unknown>;
    writer.set = ((...args: unknown[]) => {
        const written = set(...args);
        written.catch((error: unknown) => {
            if (shouldLogPersistFailure('persist')) {
                log({ module: 'websocket', level: 'warn' },
                    `session state write failed (throttled to 1/min) — that client reconnects without recovery: ${error}`);
            }
        });
        return written;
    }) as unknown as Redis['set'];
    boundRecoveryReads(writer);
    const create = createAdapter(writer, options);
    const shouldLogRestoreTimeout = createLogThrottle(60_000);
    return function (namespace) {
        const adapter = create(namespace);
        const restoreSession = adapter.restoreSession.bind(adapter);
        adapter.restoreSession = (pid, offset) => {
            /*
             * The upstream adapter XRANGEs from the client's offset to the end of the
             * stream with no COUNT, and a client whose rooms stayed quiet keeps
             * an old offset. On 2026-11-25 one 21-minute-old offset pulled
             * 1.45GB in a single reply and the replica was OOMKilled. The
             * session lives at most maxDisconnectionDuration, so an offset older
             * than that is not a brief disconnect: reconnect without recovery.
             */
            const maxDisconnectionDuration = namespace.server.opts.connectionStateRecovery?.maxDisconnectionDuration;
            if (maxDisconnectionDuration !== undefined
                && Number(offset.split('-')[0]) < Date.now() - maxDisconnectionDuration) {
                recoveryResults.inc({ result: 'stale' });
                return Promise.reject('offset older than maxDisconnectionDuration');
            }
            const key = (options?.sessionKeyPrefix ?? 'sio:session:') + pid;
            return boundedRecovery(() => writer.exists(key), () => restoreSession(pid, offset), RESTORE_SESSION_TIMEOUT_MS, () => {
                if (shouldLogRestoreTimeout('restore')) {
                    log({ module: 'websocket', level: 'warn' },
                        `restoreSession exceeded ${RESTORE_SESSION_TIMEOUT_MS}ms (throttled to 1/min) — connecting without recovery; Redis may be stalled`);
                }
            });
        };
        installRpcPeerDiagnostics(adapter, row => log({ module: 'rpc-peer-diagnostics' }, JSON.stringify(row)));
        active.add(adapter);
        const close = adapter.close.bind(adapter);
        adapter.close = () => {
            if (!active.delete(adapter)) return;
            // Stop the upstream poll loop before disconnecting its reader.
            close();
            if (active.size === 0) reader.disconnect();
        };
        return adapter;
    };
}
