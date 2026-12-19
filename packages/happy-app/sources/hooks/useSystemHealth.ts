import * as React from 'react';
import {
    combineHealthLevels,
    evaluateClientPerf,
    evaluateMachineHealth,
    evaluateServerHealth,
    type ClientPerfSnapshot,
    type HealthAlert,
    type HealthLevel,
    type MachineHealthInspectResponse,
    type MachineHealthSnapshot,
    type ServerHealthSnapshot,
} from '@slopus/happy-wire';
import { storage, useAllMachines, useMachineHealthMap } from '@/sync/storage';
import type { Machine } from '@/sync/storageTypes';
import { isMachineOnline } from '@/utils/machineUtils';
import { clientPerfMonitor } from '@/sync/clientPerfMonitor';
import { fetchSystemHealth, machineInspectHealth } from '@/sync/ops';

export interface MachineHealthRow {
    machine: Machine;
    name: string;
    online: boolean;
    health: MachineHealthSnapshot | null;
    level: HealthLevel;
    alerts: HealthAlert[];
}

export interface SystemHealthController {
    overallLevel: HealthLevel;
    alerts: HealthAlert[];
    clientPerf: ClientPerfSnapshot;
    clientLevel: HealthLevel;
    serverHealth: ServerHealthSnapshot | null;
    serverLevel: HealthLevel;
    serverError: string | null;
    machineRows: MachineHealthRow[];
    isRefreshing: boolean;
    lastRefreshedAt: number | null;
    refresh: () => Promise<void>;
    inspectMachine: (machineId: string) => Promise<void>;
    inspectionsByMachineId: Record<string, MachineHealthInspectResponse>;
    inspectingMachineIds: Record<string, boolean>;
    inspectErrorsByMachineId: Record<string, string>;
}

const OPEN_SERVER_REFRESH_MS = 15_000;
const OPEN_EVENT_THROTTLE_MS = 1_500;
const CLOSED_EVENT_THROTTLE_MS = 5_000;
const CLIENT_ALERT_DECAY_MS = 62_000;

const SEVERITY_ORDER: Record<HealthLevel, number> = {
    critical: 2,
    warning: 1,
    healthy: 0,
};

function isDocumentVisible(): boolean {
    if (typeof document === 'undefined') return true;
    return document.visibilityState !== 'hidden';
}

const sessionCountByMap = new WeakMap<object, number>();
function selectLoadedSessionCount(state: { sessions: Record<string, unknown> }): number {
    const map = state.sessions;
    const cached = sessionCountByMap.get(map);
    if (cached !== undefined) return cached;
    const count = Object.keys(map).length;
    sessionCountByMap.set(map, count);
    return count;
}

export function useSystemHealth(options: { enabled?: boolean; panelOpen?: boolean } = {}): SystemHealthController {
    const enabled = options.enabled ?? true;
    const panelOpen = options.panelOpen ?? false;

    const socketStatus = storage((s) => s.socketStatus);
    const loadedSessions = storage(selectLoadedSessionCount);
    const machines = useAllMachines({ includeOffline: true });
    const machineHealthById = useMachineHealthMap();

    const [serverHealth, setServerHealth] = React.useState<ServerHealthSnapshot | null>(null);
    const [serverError, setServerError] = React.useState<string | null>(null);
    const [isRefreshing, setIsRefreshing] = React.useState(false);
    const [lastRefreshedAt, setLastRefreshedAt] = React.useState<number | null>(null);
    const [perfTick, setPerfTick] = React.useState(0);
    const [inspectionsByMachineId, setInspectionsByMachineId] = React.useState<Record<string, MachineHealthInspectResponse>>({});
    const [inspectingMachineIds, setInspectingMachineIds] = React.useState<Record<string, boolean>>({});
    const [inspectErrorsByMachineId, setInspectErrorsByMachineId] = React.useState<Record<string, string>>({});

    const inFlightRef = React.useRef<Promise<void> | null>(null);
    const inspectingRef = React.useRef<Set<string>>(new Set());
    const mountedRef = React.useRef(true);
    React.useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const refresh = React.useCallback(async () => {
        if (!enabled) return;
        if (inFlightRef.current) return inFlightRef.current;
        const job = (async () => {
            setIsRefreshing(true);
            try {
                const snap = await fetchSystemHealth();
                if (Object.keys(snap.machines).length > 0) {
                    storage.getState().applyMachineHealth(snap.machines);
                }
                if (!mountedRef.current) return;
                setServerHealth(snap);
                setServerError(null);
                setLastRefreshedAt(Date.now());
            } catch (error) {
                if (!mountedRef.current) return;
                setServerError(error instanceof Error ? error.message : 'unavailable');
            } finally {
                if (mountedRef.current) {
                    setIsRefreshing(false);
                    setPerfTick((v) => v + 1);
                }
                inFlightRef.current = null;
            }
        })();
        inFlightRef.current = job;
        return job;
    }, [enabled]);

    // Fetch once when socket connects (and on reconnect), zero background server polling when closed.
    React.useEffect(() => {
        if (!enabled || socketStatus !== 'connected') return;
        void refresh();
    }, [enabled, socketStatus, refresh]);

    // Refresh server health every 15s ONLY while the panel is open and tab is visible.
    React.useEffect(() => {
        if (!enabled || !panelOpen) return;
        void refresh();
        const interval = setInterval(() => {
            if (isDocumentVisible()) {
                void refresh();
            }
        }, OPEN_SERVER_REFRESH_MS);
        return () => clearInterval(interval);
    }, [enabled, panelOpen, refresh]);

    const panelOpenRef = React.useRef(panelOpen);
    panelOpenRef.current = panelOpen;

    // Event-driven client perf subscription (zero polling timers when idle/closed).
    // Depends only on `enabled` so toggling `panelOpen` never disposes/re-subscribes PerformanceObserver.
    React.useEffect(() => {
        if (!enabled) return;
        let throttleTimer: ReturnType<typeof setTimeout> | null = null;
        const unsubscribe = clientPerfMonitor.subscribe(() => {
            if (throttleTimer !== null || !isDocumentVisible()) return;
            const throttleMs = panelOpenRef.current ? OPEN_EVENT_THROTTLE_MS : CLOSED_EVENT_THROTTLE_MS;
            throttleTimer = setTimeout(() => {
                throttleTimer = null;
                if (mountedRef.current) {
                    setPerfTick((v) => v + 1);
                }
            }, throttleMs);
        });
        return () => {
            unsubscribe();
            if (throttleTimer !== null) clearTimeout(throttleTimer);
        };
    }, [enabled]);

    React.useEffect(() => {
        if (enabled && panelOpen) {
            setPerfTick((v) => v + 1);
        }
    }, [enabled, panelOpen]);

    const inspectMachine = React.useCallback(async (machineId: string) => {
        if (inspectingRef.current.has(machineId)) return;
        inspectingRef.current.add(machineId);
        setInspectingMachineIds((prev) => ({ ...prev, [machineId]: true }));
        setInspectErrorsByMachineId((prev) => {
            if (!(machineId in prev)) return prev;
            const next = { ...prev };
            delete next[machineId];
            return next;
        });
        try {
            const res = await machineInspectHealth(machineId);
            storage.getState().applyMachineHealth({ [machineId]: res.health });
            if (!mountedRef.current) return;
            setInspectionsByMachineId((prev) => ({ ...prev, [machineId]: res }));
        } catch (error) {
            if (!mountedRef.current) return;
            setInspectErrorsByMachineId((prev) => ({
                ...prev,
                [machineId]: error instanceof Error ? error.message : 'inspect-failed',
            }));
        } finally {
            inspectingRef.current.delete(machineId);
            if (mountedRef.current) {
                setInspectingMachineIds((prev) => {
                    if (!prev[machineId]) return prev;
                    const next = { ...prev };
                    delete next[machineId];
                    return next;
                });
            }
        }
    }, []);

    const clientPerf = React.useMemo(
        () => clientPerfMonitor.getSnapshot(socketStatus, loadedSessions),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [socketStatus, loadedSessions, perfTick],
    );

    const clientEval = React.useMemo(() => evaluateClientPerf(clientPerf), [clientPerf]);

    // When a transient 60s client RPC/long-task alert is active, schedule a single one-shot decay re-check
    // so the badge clears naturally once the 60s rolling window expires without any recurring interval.
    const hasTransientClientAlert = clientEval.alerts.some((a) => a.code !== 'client-disconnected');
    React.useEffect(() => {
        if (!enabled || !hasTransientClientAlert) return;
        const timer = setTimeout(() => {
            if (mountedRef.current) {
                setPerfTick((v) => v + 1);
            }
        }, CLIENT_ALERT_DECAY_MS);
        return () => clearTimeout(timer);
    }, [enabled, hasTransientClientAlert, clientPerf.sampledAt]);

    const serverEval = React.useMemo(
        () => (serverHealth ? evaluateServerHealth(serverHealth) : { level: 'healthy' as HealthLevel, alerts: [] as HealthAlert[] }),
        [serverHealth],
    );

    const machineRows = React.useMemo<MachineHealthRow[]>(() => {
        return machines
            .map((machine) => {
                const online = isMachineOnline(machine);
                const name = machine.metadata?.displayName || machine.metadata?.host || machine.id.slice(0, 8);
                const health = machineHealthById[machine.id] ?? serverHealth?.machines[machine.id] ?? null;
                const evaluated = online && health
                    ? evaluateMachineHealth(health, { id: machine.id, name })
                    : { level: 'healthy' as HealthLevel, alerts: [] as HealthAlert[] };
                return {
                    machine,
                    name,
                    online,
                    health,
                    level: evaluated.level,
                    alerts: evaluated.alerts,
                };
            })
            .sort((a, b) => {
                if (a.online !== b.online) return a.online ? -1 : 1;
                if (SEVERITY_ORDER[b.level] !== SEVERITY_ORDER[a.level]) {
                    return SEVERITY_ORDER[b.level] - SEVERITY_ORDER[a.level];
                }
                return a.name.localeCompare(b.name);
            });
    }, [machines, machineHealthById, serverHealth]);

    const alerts = React.useMemo<HealthAlert[]>(() => {
        const combined = [
            ...clientEval.alerts,
            ...serverEval.alerts,
            ...machineRows.flatMap((row) => row.alerts),
        ];
        return combined.sort((a, b) => SEVERITY_ORDER[b.level] - SEVERITY_ORDER[a.level]);
    }, [clientEval.alerts, serverEval.alerts, machineRows]);

    const overallLevel = React.useMemo<HealthLevel>(
        () => combineHealthLevels([
            clientEval.level,
            serverEval.level,
            ...machineRows.map((row) => row.level),
        ]),
        [clientEval.level, serverEval.level, machineRows],
    );

    return React.useMemo<SystemHealthController>(() => ({
        overallLevel,
        alerts,
        clientPerf,
        clientLevel: clientEval.level,
        serverHealth,
        serverLevel: serverEval.level,
        serverError,
        machineRows,
        isRefreshing,
        lastRefreshedAt,
        refresh,
        inspectMachine,
        inspectionsByMachineId,
        inspectingMachineIds,
        inspectErrorsByMachineId,
    }), [
        overallLevel,
        alerts,
        clientPerf,
        clientEval.level,
        serverHealth,
        serverEval.level,
        serverError,
        machineRows,
        isRefreshing,
        lastRefreshedAt,
        refresh,
        inspectMachine,
        inspectionsByMachineId,
        inspectingMachineIds,
        inspectErrorsByMachineId,
    ]);
}
