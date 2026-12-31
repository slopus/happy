import { register, Counter, Gauge, Histogram } from 'prom-client';
import { monitorEventLoopDelay, performance, PerformanceObserver } from 'node:perf_hooks';
import { db } from '@/storage/db';
import { forever } from '@/utils/forever';
import { delay } from '@/utils/delay';
import { shutdownSignal } from '@/utils/shutdown';
import { Socket } from 'socket.io';

// Global default labels — applied to ALL metrics at scrape time
register.setDefaultLabels({ app: 'happy-server' });

// Expected client_type values (trust whatever the client sends):
// cli-coding-session, cli-daemon, cli-control-plane, ios, android, web, desktop

interface ClientLabels {
    client: string;
    client_type: string;
}

function parseClientLabels(raw: string | undefined | null): ClientLabels {
    if (!raw) return { client: 'unknown', client_type: 'unknown' };
    const type = raw.split('/')[0].toLowerCase();
    return { client: raw, client_type: type };
}

/**
 * Extract standard metric labels from a Socket.IO socket.
 * Spread into any metric .inc() / .observe() call.
 */
export function getMetricsLabelsFromSocket(socket: Socket): ClientLabels {
    return parseClientLabels(socket.data.happyClient as string);
}

/**
 * Extract standard metric labels from a Fastify request.
 * Spread into any metric .inc() / .observe() call.
 */
export function getMetricsLabelsFromRequest(request: { headers: Record<string, string | string[] | undefined> }): ClientLabels {
    return parseClientLabels(request.headers['x-happy-client'] as string);
}

// Application metrics
const eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });
eventLoopDelay.enable();
let previousUtilization = performance.eventLoopUtilization();
let maximumGcDurationMs = 0;
const gcObserver = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
        if (Number.isFinite(entry.duration)) {
            maximumGcDurationMs = Math.max(maximumGcDurationMs, entry.duration);
        }
    }
});
gcObserver.observe({ entryTypes: ['gc'] });

export const eventLoopLagSecondsGauge = new Gauge({
    name: 'event_loop_lag_seconds',
    help: 'Event loop delay p99 in seconds since the previous metrics scrape',
    registers: [register],
    collect() {
        const p99Nanoseconds = eventLoopDelay.percentile(99);
        const maxNanoseconds = eventLoopDelay.max;
        this.set(Number.isFinite(p99Nanoseconds) ? p99Nanoseconds / 1e9 : 0);
        eventLoopLagMaxSecondsGauge.set(Number.isFinite(maxNanoseconds) ? maxNanoseconds / 1e9 : 0);
        const currentUtilization = performance.eventLoopUtilization();
        const intervalUtilization = performance.eventLoopUtilization(currentUtilization, previousUtilization);
        previousUtilization = currentUtilization;
        eventLoopUtilizationRatioGauge.set(Number.isFinite(intervalUtilization.utilization) ? intervalUtilization.utilization : 0);
        gcPauseMaxSecondsGauge.set(maximumGcDurationMs / 1000);
        maximumGcDurationMs = 0;
        eventLoopDelay.reset();
    }
});

// Register after the p99 collector, which samples both values before one reset.
export const eventLoopLagMaxSecondsGauge = new Gauge({
    name: 'event_loop_lag_max_seconds',
    help: 'Maximum event loop delay in seconds since the previous metrics scrape',
    registers: [register]
});

export const eventLoopUtilizationRatioGauge = new Gauge({
    name: 'event_loop_utilization_ratio',
    help: 'Event loop utilization since the previous metrics scrape; not CPU utilization',
    registers: [register]
});

export const gcPauseMaxSecondsGauge = new Gauge({
    name: 'gc_pause_max_seconds',
    help: 'Maximum GC duration reported by the asynchronous observer since the previous metrics scrape',
    registers: [register]
});

export const websocketConnectionsGauge = new Gauge({
    name: 'websocket_connections_total',
    help: 'Number of active WebSocket connections',
    labelNames: ['type', 'client', 'client_type'] as const,
    registers: [register]
});

export const sessionAliveEventsCounter = new Counter({
    name: 'session_alive_events_total',
    help: 'Total number of session-alive events',
    registers: [register]
});

export const machineAliveEventsCounter = new Counter({
    name: 'machine_alive_events_total',
    help: 'Total number of machine-alive events',
    registers: [register]
});

export const sessionCacheCounter = new Counter({
    name: 'session_cache_operations_total',
    help: 'Total session cache operations',
    labelNames: ['operation', 'result'] as const,
    registers: [register]
});

export const databaseUpdatesSkippedCounter = new Counter({
    name: 'database_updates_skipped_total',
    help: 'Number of database updates skipped due to debouncing',
    labelNames: ['type'] as const,
    registers: [register]
});

export const websocketEventsCounter = new Counter({
    name: 'websocket_events_total',
    help: 'Total WebSocket events received by type',
    labelNames: ['event_type', 'client', 'client_type'] as const,
    registers: [register]
});

// aplus-dev-studio specs/platform-speed-optimization V0-4(b) — what the relay sends, not only what it receives.
// One count per emit (a room broadcast), not per recipient socket.
export const relayOutboundEmitsCounter = new Counter({
    name: 'relay_outbound_emits_total',
    help: 'Socket emits requested by the event router, by event, payload kind and recipient filter',
    labelNames: ['event', 'kind', 'filter'] as const,
    registers: [register]
});

export const relayOutboundPayloadBytesCounter = new Counter({
    name: 'relay_outbound_payload_bytes_total',
    help: 'JSON size of event router emit payloads, once per emit; only with HAPPY_RELAY_OUTBOUND_BYTES=1 (serializes again)',
    labelNames: ['event', 'kind'] as const,
    registers: [register]
});

export const workMachinePacketGuardDuration = new Histogram({
    name: 'work_machine_packet_guard_duration_seconds',
    help: 'Work machine authorization lookup time per socket packet; excludes time queued behind earlier packets',
    labelNames: ['result'] as const,
    buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5],
    registers: [register]
});

export function recordRelayOutboundEmit(event: 'update' | 'ephemeral', kind: string | undefined, filter: string, payload: unknown): void {
    try {
        const kindLabel = kind ?? 'unknown';
        relayOutboundEmitsCounter.inc({ event, kind: kindLabel, filter });
        // Socket.IO already serializes the emit; doing it again costs event-loop time, so the size is opt-in.
        if (process.env.HAPPY_RELAY_OUTBOUND_BYTES !== '1') return;
        relayOutboundPayloadBytesCounter.inc({ event, kind: kindLabel }, Buffer.byteLength(JSON.stringify(payload) ?? ''));
    } catch { /* Measurement never blocks delivery. */ }
}

export const httpRequestsCounter = new Counter({
    name: 'http_requests_total',
    help: 'Total number of HTTP requests',
    labelNames: ['method', 'route', 'status', 'client', 'client_type'] as const,
    registers: [register]
});

export const automationReadRequestsCounter = new Counter({
    name: 'automation_read_requests_total',
    help: 'Automation GET requests by bounded refresh source',
    labelNames: ['route', 'status', 'source'] as const,
    registers: [register]
});

// A sustained rise in failed/partial is a push outage the CLI never sees.
export const pushOutcomesCounter = new Counter({
    name: 'push_outcomes_total',
    help: 'Session-event push dispatches by outcome',
    labelNames: ['status'] as const,
    registers: [register]
});

export const httpRequestDurationHistogram = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status', 'client', 'client_type'] as const,
    buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 10],
    registers: [register]
});

/**
 * 요청 한 건을 네 구간으로 나눠 센다 (specs/platform-architecture-roadmap S4-1).
 *
 * - prehandler: onRequest ~ 전역 preHandler — 바디 파싱·검증·전역 훅
 * - handler: 전역 preHandler ~ preSerialization — 라우트 preHandler(인증) + 핸들러
 * - serialize / send: enableMonitoring 의 기존 정의와 같다
 *
 * 라벨은 route·phase 만 둔다(404 는 'not_found' 하나). method·status·client 까지 곱하면
 * 시리즈가 네 배로 불어나는데, 이 지표의 용도는 대조군(/ready, DB·인증 없음)의 구간이
 * 0 을 벗어나는 순간 — 즉 GC·CPU 스로틀 같은 **프로세스 정지** — 을 event_loop_lag·
 * cgroup 스로틀 지표와 같은 시간축에 놓는 것이라 그 분해가 필요 없다. 이벤트 루프
 * 굶주림은 onRequest 앞에서 소모되어 어느 구간에도 잡히지 않는다(enableMonitoring 참고).
 */
export const httpRequestPhaseDurationHistogram = new Histogram({
    name: 'http_request_phase_duration_seconds',
    help: 'HTTP request time per phase (prehandler, handler, serialize, send) in seconds; /ready phases above zero mean a process stall, not loop starvation',
    labelNames: ['route', 'phase'] as const,
    buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 10],
    registers: [register]
});

/** 마지막 스크레이프 이후 관측된 최대 이벤트 루프 지연(ms). 느린 요청 로그의 맥락용. */
export function eventLoopLagMaxMsSinceScrape(): number {
    const maxNanoseconds = eventLoopDelay.max;
    return Number.isFinite(maxNanoseconds) ? Math.round(maxNanoseconds / 1e6) : 0;
}

// Database count metrics
export const databaseRecordCountGauge = new Gauge({
    name: 'database_records_total',
    help: 'Total number of records in database tables',
    labelNames: ['table'] as const,
    registers: [register]
});

type EstimatedCountRow = {
    estimated_count: bigint | number | null;
};

async function getEstimatedRecordCount(tableName: string): Promise<number> {
    const rows = await db.$queryRaw<EstimatedCountRow[]>`
        SELECT GREATEST(reltuples, 0)::bigint AS estimated_count
        FROM pg_class
        WHERE oid = to_regclass(${tableName})
    `;
    const estimatedCount = rows[0]?.estimated_count ?? 0;
    return Number(estimatedCount);
}

// Database metrics updater
export async function updateDatabaseMetrics(): Promise<void> {
    // Use catalog estimates instead of exact COUNT(*). Exact counts are full
    // scans in Postgres and this updater runs once a minute.
    const [accountCount, sessionCount, messageCount, machineCount] = await Promise.all([
        getEstimatedRecordCount('"Account"'),
        getEstimatedRecordCount('"Session"'),
        getEstimatedRecordCount('"SessionMessage"'),
        getEstimatedRecordCount('"Machine"')
    ]);

    // Update metrics
    databaseRecordCountGauge.set({ table: 'accounts' }, accountCount);
    databaseRecordCountGauge.set({ table: 'sessions' }, sessionCount);
    databaseRecordCountGauge.set({ table: 'messages' }, messageCount);
    databaseRecordCountGauge.set({ table: 'machines' }, machineCount);
}

export function startDatabaseMetricsUpdater(): void {
    forever('database-metrics-updater', async () => {
        await updateDatabaseMetrics();
        
        // Wait 60 seconds before next update
        await delay(60 * 1000, shutdownSignal);
    });
}

// Redis stream lag — how far behind this pod's reader is from the stream head
export const redisStreamLagMsGauge = new Gauge({
    name: 'redis_stream_lag_ms',
    help: 'Milliseconds between this pod read cursor and stream HEAD',
    registers: [register]
});

// Cluster-bus health. See app/monitoring/redisHealth.ts for why these exist:
// the bus can die completely while liveness/readiness/CPU/DB all stay green.

// Peers this replica sees on the Socket.IO cluster bus (serverCount - self);
// -1 means "could not determine". With replicas >= 2 a sustained 0 means
// cross-replica lookups are silently answering local-only.
export const socketioClusterPeersGauge = new Gauge({
    name: 'socketio_cluster_peers',
    help: 'Peer replicas visible on the Socket.IO cluster bus (-1 = unknown)',
    registers: [register]
});

export const redisStreamWriteFailuresCounter = new Counter({
    name: 'redis_stream_write_failures_total',
    help: 'Failed XADD writes to the Socket.IO cluster stream, by error code',
    labelNames: ['code'] as const,
    registers: [register]
});

export const redisStreamWriteDuration = new Histogram({
    name: 'redis_stream_write_duration_seconds',
    help: 'Account bus XADD elapsed time including connection queue, network and event-loop delay; excludes adapter serialization',
    labelNames: ['result'] as const,
    buckets: [0.01, 0.1, 0.25, 0.5, 1, 2, 5, 10],
    registers: [register]
});

export const redisStreamReaderFencesCounter = new Counter({
    name: 'redis_stream_reader_fences_total',
    help: 'Times this replica left the Socket.IO cluster bus because its stream reader stalled while writes stayed fast',
    labelNames: ['bus'] as const,
    registers: [register]
});

export const redisStreamReadFailuresCounter = new Counter({
    name: 'redis_stream_read_failures_total',
    help: 'Failed XREAD commands on the Socket.IO cluster bus',
    labelNames: ['bus', 'code'] as const,
    registers: [register]
});

export const redisStreamReadDuration = new Histogram({
    name: 'redis_stream_read_duration_seconds',
    help: 'XREAD elapsed time including BLOCK wait, network and event-loop delay',
    labelNames: ['bus', 'result'] as const,
    buckets: [0.01, 0.1, 0.25, 0.5, 1, 2, 5, 10],
    registers: [register]
});

export const redisStreamInfoFailuresCounter = new Counter({
    name: 'redis_stream_info_failures_total',
    help: 'Failed XINFO reads of the Socket.IO cluster stream (lag gauge goes stale while this climbs)',
    registers: [register]
});

export const redisClientErrorsCounter = new Counter({
    name: 'redis_client_errors_total',
    help: 'Connection-level ioredis client errors, by error code',
    labelNames: ['code'] as const,
    registers: [register]
});

// Export the register for combining metrics
export { register };

new Gauge({
    name: 'happy_process_memory_bytes',
    help: 'Node process memory by kind. Array buffers are included in external.',
    labelNames: ['kind'],
    collect() {
        for (const [kind, bytes] of Object.entries(process.memoryUsage())) this.set({ kind }, bytes);
    },
});
export const recoveryActive = new Gauge({ name: 'socket_recovery_active', help: 'In-flight restores including timed-out reads' });
export const recoveryBytes = new Counter({ name: 'socket_recovery_bytes_total', help: 'XRANGE field and ID bytes before filtering' });
export const recoveryResults = new Counter({ name: 'socket_recovery_total', help: 'Session recovery outcomes', labelNames: ['result'] });
export const queuedBytes = new Gauge({ name: 'socket_send_pending_bytes', help: 'Engine.IO payload bytes awaiting flush' });
export const sentSize = new Histogram({
    name: 'socket_send_payload_bytes', help: 'Engine.IO outgoing packet payload size',
    buckets: [1024, 65536, 1048576, 8388608, 33554432, 104857600],
});

// Engine.IO flush transfers ownership to the transport. This gauge excludes
// bytes already handed to ws or the kernel.
export function monitorSocketMemory(engine: import('socket.io').Server['engine']) {
    engine.on('connection', socket => {
        let pending = 0;
        socket.on('packetCreate', ({ data }: { data?: unknown }) => {
            const bytes = typeof data === 'string' ? Buffer.byteLength(data)
                : ArrayBuffer.isView(data) || data instanceof ArrayBuffer ? data.byteLength : 0;
            if (!bytes) return;
            pending += bytes;
            queuedBytes.inc(bytes);
            sentSize.observe(bytes);
        });
        const release = () => {
            if (pending) queuedBytes.dec(pending);
            pending = 0;
        };
        socket.on('flush', release);
        socket.once('close', release);
    });
}
