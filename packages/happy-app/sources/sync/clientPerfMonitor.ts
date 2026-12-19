import type { ClientPerfSnapshot } from '@slopus/happy-wire';

export type RpcPerfCategory = 'standard' | 'long-running';

interface RpcObservation {
    at: number;
    method: string;
    durationMs: number;
    ok: boolean;
}

interface LongTaskObservation {
    at: number;
    durationMs: number;
}

const WINDOW_MS = 60_000;
const MAX_RPC_OBSERVATIONS = 500;
const MAX_LONG_TASK_OBSERVATIONS = 200;

/**
 * RPC methods whose runtime inherently spans external CLI probes, session spawns,
 * environment installs, or LLM inference (seconds to minutes). They are tracked
 * separately so they never pollute interactive transport/API P95 latency alerts.
 */
const LONG_RUNNING_RPC_METHODS = new Set<string>([
    'steward:advise',
    'antigravity-model-catalog',
    'claude-model-catalog',
    'codex-model-catalog',
    'list-codex-magpie-models',
    'refreshModels',
    'refresh-codex-account-quota',
    'refresh-agent-usage',
    'spawn-happy-session',
    'spawn-conversation-session',
    'resume-happy-session',
    'cancel-conversation-launch',
    'environment-apply',
    'goalProjectStewardAuthor',
]);

export function classifyRpcPerfCategory(sanitizedLabel: string): RpcPerfCategory {
    return LONG_RUNNING_RPC_METHODS.has(sanitizedLabel) ? 'long-running' : 'standard';
}

function percentile(sorted: readonly number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
    return Math.round(sorted[idx] * 10) / 10;
}

/**
 * Strips leading UUID/machineId/sessionId prefix (`<id>:method` -> `method`) and query strings
 * so latency telemetry never stores raw IDs or tokens.
 */
export function sanitizePerfLabel(raw: string): string {
    const noQuery = raw.split('?', 1)[0].trim();
    if (!noQuery) return 'unknown';
    const colonIdx = noQuery.indexOf(':');
    if (colonIdx > 0 && !noQuery.startsWith('/')) {
        return noQuery.slice(colonIdx + 1) || noQuery;
    }
    return noQuery
        .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
        .replace(/\/c[a-z0-9]{20,32}/g, '/:id')
        .slice(0, 128);
}

export class ClientPerfMonitor {
    private rpcObservations: RpcObservation[] = [];
    private longRpcObservations: RpcObservation[] = [];
    private longTasks: LongTaskObservation[] = [];
    private observerInstalled = false;
    private hasLoadedBufferedLongTasks = false;
    private lastObservedLongTaskStartMs = -1;
    private performanceObserver: PerformanceObserver | null = null;
    private listeners = new Set<() => void>();

    ensureBrowserObservers(): void {
        if (this.observerInstalled) return;
        if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return;
        this.observerInstalled = true;
        try {
            const supported = PerformanceObserver.supportedEntryTypes;
            if (Array.isArray(supported) && !supported.includes('longtask')) {
                return;
            }
            const observer = new PerformanceObserver((list) => {
                const now = Date.now();
                const hasPerf = typeof performance !== 'undefined';
                const timeOrigin = hasPerf && Number.isFinite(performance.timeOrigin) && performance.timeOrigin > 0
                    ? performance.timeOrigin
                    : (hasPerf && typeof performance.now === 'function' ? now - performance.now() : null);
                const cutoff = now - WINDOW_MS;
                let changed = false;
                for (const entry of list.getEntries()) {
                    if (!Number.isFinite(entry.duration) || entry.duration <= 0) continue;
                    const startTime = Number.isFinite(entry.startTime) ? entry.startTime : null;
                    if (startTime !== null && startTime <= this.lastObservedLongTaskStartMs) {
                        continue;
                    }
                    const observedAt = (timeOrigin !== null && startTime !== null)
                        ? Math.min(now, Math.round(timeOrigin + startTime))
                        : now;
                    if (startTime !== null && startTime > this.lastObservedLongTaskStartMs) {
                        this.lastObservedLongTaskStartMs = startTime;
                    }
                    if (observedAt < cutoff) {
                        continue;
                    }
                    this.recordLongTask(entry.duration, observedAt);
                    changed = true;
                }
                if (changed) this.notify();
            });
            const useBuffered = !this.hasLoadedBufferedLongTasks;
            this.hasLoadedBufferedLongTasks = true;
            observer.observe({ type: 'longtask', buffered: useBuffered } as PerformanceObserverInit);
            this.performanceObserver = observer;
        } catch {
            // Browser does not support longtask observer — silently degrade.
        }
    }

    dispose(): void {
        try {
            this.performanceObserver?.disconnect();
        } catch {
            // ignore
        }
        this.performanceObserver = null;
        this.observerInstalled = false;
    }

    private pruneRpcBuffer(buffer: RpcObservation[], cutoff: number): void {
        let drop = 0;
        while (drop < buffer.length && buffer[drop].at < cutoff) {
            drop += 1;
        }
        if (drop > 0) buffer.splice(0, drop);
        if (buffer.length > MAX_RPC_OBSERVATIONS) {
            buffer.splice(0, buffer.length - MAX_RPC_OBSERVATIONS);
        }
    }

    private prune(now: number): void {
        const cutoff = now - WINDOW_MS;
        this.pruneRpcBuffer(this.rpcObservations, cutoff);
        this.pruneRpcBuffer(this.longRpcObservations, cutoff);

        if (this.longTasks.some((item) => item.at < cutoff)) {
            this.longTasks = this.longTasks.filter((item) => item.at >= cutoff);
        }
        if (this.longTasks.length > MAX_LONG_TASK_OBSERVATIONS) {
            this.longTasks.splice(0, this.longTasks.length - MAX_LONG_TASK_OBSERVATIONS);
        }
    }

    recordRpcLatency(
        method: string,
        durationMs: number,
        ok: boolean,
        now: number = Date.now(),
        category?: RpcPerfCategory,
    ): void {
        if (!Number.isFinite(durationMs) || durationMs < 0) return;
        const label = sanitizePerfLabel(method);
        const resolvedCategory = category ?? classifyRpcPerfCategory(label);
        const target = resolvedCategory === 'long-running' ? this.longRpcObservations : this.rpcObservations;
        target.push({
            at: now,
            method: label,
            durationMs,
            ok,
        });
        if (target.length > MAX_RPC_OBSERVATIONS) {
            this.prune(now);
        }
        this.notify();
    }

    recordLongTask(durationMs: number, now: number = Date.now()): void {
        if (!Number.isFinite(durationMs) || durationMs < 0) return;
        this.longTasks.push({ at: now, durationMs });
        if (this.longTasks.length > MAX_LONG_TASK_OBSERVATIONS) {
            this.prune(now);
        }
    }

    subscribe(listener: () => void): () => void {
        this.ensureBrowserObservers();
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
            if (this.listeners.size === 0) {
                this.dispose();
            }
        };
    }

    private notify(): void {
        for (const listener of this.listeners) {
            try {
                listener();
            } catch {
                // ignore subscriber errors
            }
        }
    }

    getSnapshot(
        socketStatus: ClientPerfSnapshot['socketStatus'],
        loadedSessions: number,
        now: number = Date.now(),
    ): ClientPerfSnapshot {
        this.prune(now);

        const durations: number[] = [];
        let rpcErrorCount60s = 0;
        let slowestRpc: { method: string; durationMs: number } | null = null;

        for (const obs of this.rpcObservations) {
            durations.push(obs.durationMs);
            if (!obs.ok) rpcErrorCount60s += 1;
            if (!slowestRpc || obs.durationMs > slowestRpc.durationMs) {
                slowestRpc = {
                    method: obs.method,
                    durationMs: Math.round(obs.durationMs * 10) / 10,
                };
            }
        }
        durations.sort((a, b) => a - b);

        const longDurations: number[] = [];
        let longRpcErrorCount60s = 0;
        let slowestLongRpc: { method: string; durationMs: number } | null = null;

        for (const obs of this.longRpcObservations) {
            longDurations.push(obs.durationMs);
            if (!obs.ok) longRpcErrorCount60s += 1;
            if (!slowestLongRpc || obs.durationMs > slowestLongRpc.durationMs) {
                slowestLongRpc = {
                    method: obs.method,
                    durationMs: Math.round(obs.durationMs * 10) / 10,
                };
            }
        }
        longDurations.sort((a, b) => a - b);

        let longTaskMaxMs = 0;
        for (const lt of this.longTasks) {
            if (lt.durationMs > longTaskMaxMs) {
                longTaskMaxMs = Math.round(lt.durationMs * 10) / 10;
            }
        }

        let jsHeapUsedBytes: number | null = null;
        let jsHeapLimitBytes: number | null = null;
        const perfMem = typeof performance !== 'undefined'
            ? (performance as unknown as { memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number } }).memory
            : undefined;
        if (perfMem && typeof perfMem.usedJSHeapSize === 'number' && Number.isFinite(perfMem.usedJSHeapSize)) {
            jsHeapUsedBytes = perfMem.usedJSHeapSize;
        }
        if (perfMem && typeof perfMem.jsHeapSizeLimit === 'number' && Number.isFinite(perfMem.jsHeapSizeLimit)) {
            jsHeapLimitBytes = perfMem.jsHeapSizeLimit;
        }

        return {
            sampledAt: now,
            socketStatus,
            rpcCount60s: this.rpcObservations.length,
            rpcErrorCount60s,
            rpcP50Ms: percentile(durations, 0.5),
            rpcP95Ms: percentile(durations, 0.95),
            rpcMaxMs: durations.length > 0 ? Math.round(durations[durations.length - 1] * 10) / 10 : 0,
            slowestRpc,
            longRpcCount60s: this.longRpcObservations.length,
            longRpcErrorCount60s,
            longRpcP95Ms: percentile(longDurations, 0.95),
            slowestLongRpc,
            longTaskCount60s: this.longTasks.length,
            longTaskMaxMs,
            jsHeapUsedBytes,
            jsHeapLimitBytes,
            loadedSessions: Math.max(0, loadedSessions),
        };
    }

    resetForTest(): void {
        this.rpcObservations = [];
        this.longRpcObservations = [];
        this.longTasks = [];
        this.hasLoadedBufferedLongTasks = false;
        this.lastObservedLongTaskStartMs = -1;
        this.listeners.clear();
        this.dispose();
    }
}

export const clientPerfMonitor = new ClientPerfMonitor();
