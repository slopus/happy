import {
    parseTailscaleDirectDaemonSnapshot,
    type TailscaleDirectDaemonSnapshot,
    type TailscaleIssueFileGrantResponse,
} from '@slopus/happy-wire';
import type { Machine } from './storageTypes';

const DIRECT_CACHE_TTL_MS = 5 * 60 * 1000;
const FALLBACK_COOLDOWN_MS = 60 * 1000;
const DEFAULT_PROBE_TIMEOUT_MS = 1_800;
const DEVICE_PREF_KEY = 'paws.tailscaleDirect.deviceEnabled';

let memoryDevicePref: boolean | undefined;

function isWebRuntime(): boolean {
    return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function isReactNativeRuntime(): boolean {
    return !isWebRuntime()
        && typeof navigator !== 'undefined'
        && navigator.product === 'ReactNative';
}

let nativePrefStore: { getString(key: string): string | undefined; set(key: string, value: string): void } | null | undefined;

function getNativePrefStore() {
    if (nativePrefStore !== undefined) return nativePrefStore;
    if (!isReactNativeRuntime()) {
        nativePrefStore = null;
        return null;
    }
    try {
        // Lazy require avoids importing react-native-mmkv in pure Node unit tests.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { MMKV } = require('@/persistence/deviceStorage') as { MMKV: new (opts?: { id?: string }) => { getString(key: string): string | undefined; set(key: string, value: string): void } };
        nativePrefStore = new MMKV({ id: 'paws-tailscale-direct' });
    } catch {
        nativePrefStore = null;
    }
    return nativePrefStore;
}

function buildDirectFetchInit(signal?: AbortSignal): RequestInit {
    const init: RequestInit = {
        method: 'GET',
        credentials: 'omit',
        ...(signal ? { signal } : {}),
    };
    if (isWebRuntime()) {
        init.mode = 'cors';
        init.cache = 'no-store';
    }
    return init;
}

async function readDirectResponseBytes(response: Response): Promise<Uint8Array> {
    if (typeof response.arrayBuffer === 'function') {
        return new Uint8Array(await response.arrayBuffer());
    }
    return new TextEncoder().encode(await response.text());
}

export type TailscaleClientReachabilityState = 'idle' | 'probing' | 'direct' | 'fallback';

export interface TailscaleClientReachability {
    state: TailscaleClientReachabilityState;
    gatewayOrigin?: string;
    rttMs?: number;
    checkedAt?: number;
    cooldownUntil?: number;
    error?: string;
}

const IDLE_REACHABILITY: TailscaleClientReachability = { state: 'idle' };

const reachabilityByMachine = new Map<string, TailscaleClientReachability>();
const inFlightProbes = new Map<string, Promise<TailscaleClientReachability>>();
const listeners = new Set<() => void>();

function notify(): void {
    listeners.forEach((listener) => listener());
}

export function subscribeTailscaleReachability(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function getTailscaleDevicePreference(): boolean {
    if (memoryDevicePref !== undefined) return memoryDevicePref;
    try {
        const stored = globalThis.localStorage?.getItem(DEVICE_PREF_KEY)
            ?? getNativePrefStore()?.getString(DEVICE_PREF_KEY);
        if (stored === 'false') {
            memoryDevicePref = false;
            return false;
        }
        if (stored === 'true') {
            memoryDevicePref = true;
            return true;
        }
    } catch {
        // Ignore restricted storage contexts.
    }
    return true;
}

export function setTailscaleDevicePreference(enabled: boolean): void {
    memoryDevicePref = enabled;
    try {
        globalThis.localStorage?.setItem(DEVICE_PREF_KEY, enabled ? 'true' : 'false');
        getNativePrefStore()?.set(DEVICE_PREF_KEY, enabled ? 'true' : 'false');
    } catch {
        // Ignore restricted storage contexts.
    }
    if (!enabled) {
        reachabilityByMachine.clear();
    }
    notify();
}

export function getMachineTailscaleSnapshot(machine: Machine | null | undefined): TailscaleDirectDaemonSnapshot | null {
    return parseTailscaleDirectDaemonSnapshot(machine?.daemonState?.tailscaleDirect);
}

export function getMachineTailscaleReachability(machineId: string | undefined): TailscaleClientReachability {
    if (!machineId) return IDLE_REACHABILITY;
    return reachabilityByMachine.get(machineId) ?? IDLE_REACHABILITY;
}

export function resetTailscaleReachabilityCache(machineId?: string): void {
    if (machineId) {
        reachabilityByMachine.delete(machineId);
        inFlightProbes.delete(machineId);
    } else {
        reachabilityByMachine.clear();
        inFlightProbes.clear();
    }
    notify();
}

export function markMachineTailscaleFallback(
    machineId: string,
    gatewayOrigin?: string,
    error?: string,
    now: number = Date.now(),
): void {
    reachabilityByMachine.set(machineId, {
        state: 'fallback',
        gatewayOrigin: gatewayOrigin ?? reachabilityByMachine.get(machineId)?.gatewayOrigin,
        checkedAt: now,
        cooldownUntil: now + FALLBACK_COOLDOWN_MS,
        error,
    });
    notify();
}

export async function probeMachineTailscaleDirect(
    machineId: string,
    gatewayOrigin: string,
    options?: {
        force?: boolean;
        timeoutMs?: number;
        fetchImpl?: typeof fetch;
        now?: () => number;
    },
): Promise<TailscaleClientReachability> {
    const nowFn = options?.now ?? (() => Date.now());
    const now = nowFn();
    const force = options?.force ?? false;
    const cached = reachabilityByMachine.get(machineId);

    if (!force && cached && cached.gatewayOrigin === gatewayOrigin) {
        if (cached.state === 'direct' && cached.checkedAt && now - cached.checkedAt < DIRECT_CACHE_TTL_MS) {
            return cached;
        }
        if (cached.state === 'fallback' && cached.cooldownUntil && now < cached.cooldownUntil) {
            return cached;
        }
    }

    const probeKey = `${machineId}:${gatewayOrigin}`;
    const existing = inFlightProbes.get(probeKey);
    if (existing && !force) {
        return existing;
    }

    reachabilityByMachine.set(machineId, {
        ...(cached?.gatewayOrigin === gatewayOrigin ? cached : {}),
        state: 'probing',
        gatewayOrigin,
    });
    notify();

    let run!: Promise<TailscaleClientReachability>;
    run = (async (): Promise<TailscaleClientReachability> => {
        const controller = new AbortController();
        const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const startedAt = nowFn();
        const doFetch = options?.fetchImpl ?? globalThis.fetch;

        try {
            if (typeof doFetch !== 'function') {
                throw new Error('Fetch API is unavailable');
            }
            const response = await doFetch(
                `${gatewayOrigin.replace(/\/$/, '')}/v1/health`,
                buildDirectFetchInit(controller.signal),
            );
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const body = (await response.json()) as { ok?: boolean; machineId?: string };
            if (!body?.ok || body.machineId !== machineId) {
                throw new Error('Machine identity mismatch on Tailscale direct gateway');
            }
            const completedAt = nowFn();
            const next: TailscaleClientReachability = {
                state: 'direct',
                gatewayOrigin,
                rttMs: Math.max(1, completedAt - startedAt),
                checkedAt: completedAt,
            };
            reachabilityByMachine.set(machineId, next);
            notify();
            return next;
        } catch (error) {
            const completedAt = nowFn();
            const next: TailscaleClientReachability = {
                state: 'fallback',
                gatewayOrigin,
                checkedAt: completedAt,
                cooldownUntil: completedAt + FALLBACK_COOLDOWN_MS,
                error: error instanceof Error ? error.message : 'Unable to reach Tailscale direct gateway',
            };
            reachabilityByMachine.set(machineId, next);
            notify();
            return next;
        } finally {
            clearTimeout(timer);
            if (inFlightProbes.get(probeKey) === run) {
                inFlightProbes.delete(probeKey);
            }
        }
    })();

    inFlightProbes.set(probeKey, run);
    return run;
}

export type DirectFileGrantSuccess = Extract<TailscaleIssueFileGrantResponse, { success: true }>;

export interface ResolveDirectFileGrantOptions {
    machineId?: string;
    sessionId?: string;
    path: string;
    workingDirectory?: string;
    scopeRoot?: string;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    isWeb?: boolean;
}

export type DirectFileFetchResult =
    | { kind: 'bytes'; bytes: Uint8Array; revision: string; size: number; mime: string }
    | { kind: 'too-large'; size: number }
    | { kind: 'not-file' }
    | { kind: 'fallback' };

type ResolvedGrantOutcome =
    | { kind: 'grant'; grant: DirectFileGrantSuccess }
    | { kind: 'not-file' }
    | { kind: 'unavailable' };

async function resolveDirectFileGrantOutcome(
    options: ResolveDirectFileGrantOptions,
): Promise<ResolvedGrantOutcome> {
    if (options.isWeb === false) return { kind: 'unavailable' };
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    if (typeof doFetch !== 'function') return { kind: 'unavailable' };
    if (!options.machineId || !getTailscaleDevicePreference()) return { kind: 'unavailable' };
    if (options.signal?.aborted) return { kind: 'unavailable' };

    const { storage } = await import('./storage');
    const machine = storage.getState().machines[options.machineId];
    const snapshot = getMachineTailscaleSnapshot(machine);
    if (!snapshot || !snapshot.enabled || snapshot.status !== 'ready' || !snapshot.gatewayOrigin) {
        return { kind: 'unavailable' };
    }

    const reachability = await probeMachineTailscaleDirect(options.machineId, snapshot.gatewayOrigin, {
        fetchImpl: options.fetchImpl,
    });
    if (reachability.state !== 'direct' || options.signal?.aborted) {
        return { kind: 'unavailable' };
    }

    try {
        const { machineTailscaleIssueFileGrant } = await import('./ops');
        const grant = await machineTailscaleIssueFileGrant(options.machineId, {
            sessionId: options.sessionId,
            path: options.path,
            workingDirectory: options.workingDirectory,
            scopeRoot: options.scopeRoot,
        });
        if (!grant.success) {
            return grant.reasonCode === 'not-file'
                ? { kind: 'not-file' }
                : { kind: 'unavailable' };
        }
        return { kind: 'grant', grant };
    } catch {
        return { kind: 'unavailable' };
    }
}

/**
 * On-demand Tailscale file grant resolver.
 * Never probes unless a machine explicitly reports `tailscaleDirect.status === 'ready'`
 * AND the current browser requests a file/media read. Returns `null` on any unavailability
 * so callers fall back seamlessly to the cloud relay.
 */
export async function tryResolveDirectFileGrant(
    options: ResolveDirectFileGrantOptions,
): Promise<DirectFileGrantSuccess | null> {
    const outcome = await resolveDirectFileGrantOutcome(options);
    return outcome.kind === 'grant' ? outcome.grant : null;
}

/**
 * Fetch bounded file bytes directly over Tailscale HTTPS while preserving directory
 * (`not-file`) and size-limit (`too-large`) distinction before transferring bytes.
 */
export async function tryFetchDirectFileResult(
    options: ResolveDirectFileGrantOptions & { maxBytes?: number },
): Promise<DirectFileFetchResult> {
    const outcome = await resolveDirectFileGrantOutcome(options);
    if (outcome.kind === 'not-file') return { kind: 'not-file' };
    if (outcome.kind !== 'grant' || options.signal?.aborted) return { kind: 'fallback' };
    const { grant } = outcome;
    if (options.maxBytes !== undefined && grant.size > options.maxBytes) {
        return { kind: 'too-large', size: grant.size };
    }
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    if (typeof doFetch !== 'function') return { kind: 'fallback' };
    try {
        const response = await doFetch(grant.url, buildDirectFetchInit(options.signal));
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const bytes = await readDirectResponseBytes(response);
        if (options.maxBytes !== undefined && bytes.byteLength > options.maxBytes) {
            return { kind: 'too-large', size: bytes.byteLength };
        }
        return {
            kind: 'bytes',
            bytes,
            revision: grant.revision,
            size: bytes.byteLength,
            mime: grant.mime,
        };
    } catch (error) {
        if (options.signal?.aborted) throw error;
        if (options.machineId) {
            const { storage } = await import('./storage');
            const machine = storage.getState().machines[options.machineId];
            const snapshot = getMachineTailscaleSnapshot(machine);
            markMachineTailscaleFallback(
                options.machineId,
                snapshot?.gatewayOrigin,
                error instanceof Error ? error.message : 'Direct file fetch failed',
            );
        }
        return { kind: 'fallback' };
    }
}

export async function tryFetchDirectFileBytes(
    options: ResolveDirectFileGrantOptions,
): Promise<Uint8Array | null> {
    const result = await tryFetchDirectFileResult(options);
    return result.kind === 'bytes' ? result.bytes : null;
}
