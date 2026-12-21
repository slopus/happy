import * as React from 'react';
import {
    StewardRpcRequestSchema,
    StewardRpcResponseSchema,
    type StewardAdviseRequest,
    type StewardAutoAdvanceStatus,
    type StewardConfigPatch,
    type StewardFeedback,
    type StewardJudgmentRecord,
    type StewardMemoryPolarity,
    type StewardMemoryRule,
    type StewardMemoryScope,
    type StewardMemoryState,
    type StewardRpcRequest,
    type StewardRpcResponse,
    type StewardStateSnapshot,
    type StewardUsageStats,
} from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { apiSocket } from './apiSocket';
import { storage } from './storage';
import type { Machine } from './storageTypes';

export class StewardUnsupportedError extends Error {
    readonly errorCode = 'unsupported' as const;

    constructor(message = 'Steward is not supported by this daemon') {
        super(message);
        this.name = 'StewardUnsupportedError';
    }
}

export class StewardRpcError extends Error {
    readonly errorCode?: string;

    constructor(message: string, errorCode?: string) {
        super(message);
        this.name = 'StewardRpcError';
        this.errorCode = errorCode;
    }
}

/**
 * Matches ONLY explicit daemon-originated missing-method responses.
 * Excludes transient relay "RPC method not available" (temporary disconnect or cross-replica
 * lookup miss in happy-server rpcHandler.ts) so reconnecting recovers automatically (R4 P2-4).
 */
export function isStewardUnsupportedError(error: unknown): boolean {
    if (error instanceof StewardUnsupportedError) return true;
    const msg = error instanceof Error ? error.message : String(error ?? '');
    return /method not found|handler not found|unknown rpc|not registered|not supported by this daemon/i.test(msg);
}

function safeOwnerKey(): string {
    try {
        const account = getRuntimeAccountSelection();
        return JSON.stringify([account?.key ?? null, account?.generation ?? null, account?.serverUrl ?? null]);
    } catch {
        return 'default';
    }
}

function owner(): string {
    assertAccountRuntime();
    return safeOwnerKey();
}

function machineDaemonEpoch(machine: Machine): string {
    const daemonState = machine.daemonState && typeof machine.daemonState === 'object'
        ? (machine.daemonState as Record<string, unknown>)
        : null;
    // Bind strictly to daemon process identity & CLI version — exclude startedAt because
    // apiMachine.ts refreshes startedAt on same-process WebSocket reconnects (P2-13).
    return JSON.stringify([
        daemonState?.pid ?? null,
        daemonState?.httpPort ?? null,
        machine.metadata?.happyCliVersion ?? null,
        machine.metadata?.steward ?? null,
    ]);
}

// Tracks downgraded daemons whose persisted metadata.steward===1 is stale for the current daemon epoch (P2-13).
const unsupportedEpochByMachine = new Map<string, string>();
let capabilityVersion = 0;
const capabilityListeners = new Set<() => void>();

function emitCapabilityChange(): void {
    capabilityVersion += 1;
    capabilityListeners.forEach(listener => listener());
}

export function subscribeStewardCapability(listener: () => void): () => void {
    capabilityListeners.add(listener);
    return () => { capabilityListeners.delete(listener); };
}

export function useStewardCapabilityVersion(): number {
    return React.useSyncExternalStore(
        subscribeStewardCapability,
        () => capabilityVersion,
        () => 0,
    );
}

export function resetStewardCapabilityCache(): void {
    unsupportedEpochByMachine.clear();
    emitCapabilityChange();
}

function isMachineCapable(machine: Machine | undefined, accountKey: string): boolean {
    if (!machine || machine.metadata?.steward !== 1) return false;
    const blockedEpoch = unsupportedEpochByMachine.get(`${accountKey}::${machine.id}`);
    if (blockedEpoch && blockedEpoch === machineDaemonEpoch(machine)) {
        return false;
    }
    return true;
}

function isMachineEligible(machine: Machine | undefined, accountKey: string): boolean {
    return Boolean(machine?.active && isMachineCapable(machine, accountKey));
}

/**
 * Checks whether a machine supports Steward regardless of transient offline status,
 * so Settings stays pinned to the selected machine across brief disconnects (R6 P2-4).
 */
export function isMachineStewardCapable(machineId?: string | null): boolean {
    if (!machineId) return false;
    const machine = storage.getState().machines?.[machineId];
    return isMachineCapable(machine, safeOwnerKey());
}

export function isMachineStewardSupported(machineId?: string | null): boolean {
    if (!machineId) return false;
    const machine = storage.getState().machines?.[machineId];
    return isMachineEligible(machine, safeOwnerKey());
}

export function findActiveStewardMachineId(preferredMachineId?: string | null): string | null {
    const machines = storage.getState().machines ?? {};
    const accountKey = safeOwnerKey();
    if (preferredMachineId && isMachineEligible(machines[preferredMachineId], accountKey)) {
        return preferredMachineId;
    }
    for (const machine of Object.values(machines)) {
        if (isMachineEligible(machine, accountKey)) {
            return machine.id;
        }
    }
    return null;
}

export async function stewardRpc(machineId: string, request: StewardRpcRequest): Promise<Extract<StewardRpcResponse, { success: true }>> {
    const account = owner();
    const machine = storage.getState().machines?.[machineId];
    if (!machine?.active) throw new Error('Machine is offline');
    const epoch = machineDaemonEpoch(machine);
    if (!isMachineEligible(machine, account)) {
        throw new StewardUnsupportedError();
    }
    const validated = StewardRpcRequestSchema.parse(request);
    if (owner() !== account) throw new Error('Account changed');
    let raw: unknown;
    try {
        raw = await apiSocket.machineRPC<unknown, StewardRpcRequest>(machineId, 'steward', validated);
    } catch (error) {
        if (isStewardUnsupportedError(error)) {
            unsupportedEpochByMachine.set(`${account}::${machineId}`, epoch);
            emitCapabilityChange();
            throw new StewardUnsupportedError();
        }
        throw error;
    }
    if (owner() !== account) throw new Error('Account changed');
    // RpcHandlerManager returns encrypted `{ error: 'Method not found' }` as a resolved object
    // rather than throwing at the socket layer; detect and downgrade here too (P2-13).
    if (raw && typeof raw === 'object' && !Array.isArray(raw)
        && !('success' in raw)
        && typeof (raw as { error?: unknown }).error === 'string'
        && isStewardUnsupportedError((raw as { error: string }).error)) {
        unsupportedEpochByMachine.set(`${account}::${machineId}`, epoch);
        emitCapabilityChange();
        throw new StewardUnsupportedError();
    }
    const parsed = StewardRpcResponseSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Invalid steward response');
    if (!parsed.data.success) {
        throw new StewardRpcError(parsed.data.error || 'Steward request failed', parsed.data.errorCode);
    }
    return parsed.data;
}

export async function fetchStewardState(machineId: string, sessionId?: string): Promise<StewardStateSnapshot> {
    const res = await stewardRpc(machineId, { action: 'get_state', stewardV2: true, ...(sessionId ? { sessionId } : {}) });
    if (!res.state) throw new Error('Missing steward state');
    return res.state;
}

export async function updateStewardConfig(machineId: string, patch: StewardConfigPatch): Promise<StewardStateSnapshot> {
    const res = await stewardRpc(machineId, { action: 'update_config', stewardV2: true, patch });
    if (!res.state) throw new Error('Missing steward state');
    return res.state;
}

export async function setStewardSessionMute(machineId: string, sessionId: string, muted: boolean): Promise<StewardStateSnapshot> {
    const res = await stewardRpc(machineId, { action: 'set_session_mute', stewardV2: true, sessionId, muted });
    if (!res.state) throw new Error('Missing steward state');
    return res.state;
}

export async function setStewardSessionAutoAdvance(
    machineId: string,
    sessionId: string,
    enabled: boolean,
    language?: string,
): Promise<{ autoAdvance: StewardAutoAdvanceStatus | null; state?: StewardStateSnapshot }> {
    const res = await stewardRpc(machineId, {
        action: 'set_session_auto_advance',
        stewardV2: true,
        sessionId,
        enabled,
        ...(language ? { language } : {}),
    });
    return { autoAdvance: res.autoAdvance ?? null, state: res.state };
}

export async function cancelStewardAutoAdvancePending(
    machineId: string,
    sessionId: string,
    decisionId?: string,
): Promise<{ autoAdvance: StewardAutoAdvanceStatus | null; state?: StewardStateSnapshot }> {
    const res = await stewardRpc(machineId, {
        action: 'cancel_auto_advance_pending',
        stewardV2: true,
        sessionId,
        ...(decisionId ? { decisionId } : {}),
    });
    return { autoAdvance: res.autoAdvance ?? null, state: res.state };
}

export async function sendStewardAutoAdvanceNow(
    machineId: string,
    sessionId: string,
    decisionId: string,
): Promise<{ autoAdvance: StewardAutoAdvanceStatus | null; state?: StewardStateSnapshot }> {
    const res = await stewardRpc(machineId, {
        action: 'send_auto_advance_now',
        stewardV2: true,
        sessionId,
        decisionId,
    });
    return { autoAdvance: res.autoAdvance ?? null, state: res.state };
}

// A completion can arrive before the inline ACK or while a chat is unmounted.
// Check the current encrypted machine state as well as later changes. A lost
// notification gets one final snapshot read, never a second inference.
function waitForStewardCompletion(machineId: string, ticket: string, account: string, epoch: string, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => {
            clearTimeout(deadline);
            unsubscribe();
            signal?.removeEventListener('abort', cancel);
            if (error) reject(error);
            else resolve();
        };
        const cancel = () => finish(new Error('Steward request cancelled'));
        const check = (expired: boolean) => {
            const machine = storage.getState().machines[machineId];
            if (signal?.aborted || safeOwnerKey() !== account || !machine || machineDaemonEpoch(machine) !== epoch) {
                cancel();
                return;
            }
            const tickets = machine.daemonState?.stewardCompletions;
            if (expired || (Array.isArray(tickets) && tickets.includes(ticket))) finish();
        };
        const deadline = setTimeout(() => check(true), 100_000);
        const unsubscribe = storage.subscribe((next, prev) => {
            if (next.machines[machineId] !== prev.machines[machineId]) check(false);
        });
        signal?.addEventListener('abort', cancel, { once: true });
        check(false);
    });
}

export async function adviseSteward(
    machineId: string,
    payload: Omit<StewardAdviseRequest, 'action' | 'allowDeferred'> & { signal?: AbortSignal },
): Promise<{ record: StewardJudgmentRecord | null; stats?: StewardUsageStats; cancelled?: boolean; revision?: number; state?: StewardStateSnapshot }> {
    const account = owner();
    const machine = storage.getState().machines[machineId];
    if (!machine) throw new Error('Machine is offline');
    const epoch = machineDaemonEpoch(machine);
    const { signal, ...request } = payload;
    const res = await stewardRpc(machineId, { action: 'advise', ...request, allowDeferred: true });
    if (res.deferredTicket) {
        await waitForStewardCompletion(machineId, res.deferredTicket, account, epoch, signal);
        if (signal?.aborted || owner() !== account) throw new Error('Steward request cancelled');
        const state = await fetchStewardState(machineId, request.sessionId);
        const record = state.recentLogs.find(log => log.sessionId === request.sessionId && log.turnId === request.turnId);
        return { record: record ?? null, stats: state.stats, revision: state.revision, state };
    }
    return { record: res.record ?? null, stats: res.stats, cancelled: res.cancelled, revision: res.revision };
}

export async function cancelStewardAdvise(
    machineId: string,
    filter: { requestId?: string; sessionId?: string },
): Promise<boolean> {
    const res = await stewardRpc(machineId, { action: 'cancel', ...filter });
    return Boolean(res.cancelled);
}

export async function recordStewardOutcome(
    machineId: string,
    logId: string,
    outcome: 'accepted' | 'dismissed',
    language?: string,
): Promise<{ record: StewardJudgmentRecord | null; stats?: StewardUsageStats; memory?: StewardMemoryRule; revision?: number }> {
    const res = await stewardRpc(machineId, {
        action: 'record_outcome',
        stewardV2: true,
        logId,
        outcome,
        ...(language ? { language } : {}),
    });
    return { record: res.record ?? null, stats: res.stats, memory: res.memory, revision: res.revision };
}

export async function recordStewardFeedback(
    machineId: string,
    logId: string,
    feedback: StewardFeedback,
    note?: string | null,
    opts?: { sessionId?: string; language?: string },
): Promise<{ record: StewardJudgmentRecord | null; memory?: StewardMemoryRule; state?: StewardStateSnapshot }> {
    const res = await stewardRpc(machineId, {
        action: 'record_feedback',
        stewardV2: true,
        logId,
        feedback,
        ...(note !== undefined ? { note } : {}),
        ...(opts?.sessionId ? { sessionId: opts.sessionId } : {}),
        ...(opts?.language ? { language: opts.language } : {}),
    });
    return { record: res.record ?? null, memory: res.memory, state: res.state };
}

export async function upsertStewardMemory(
    machineId: string,
    input: {
        id?: string;
        key?: string;
        polarity: StewardMemoryPolarity;
        scope: StewardMemoryScope;
        scopeTarget?: string | null;
        trigger: string;
        choice: string;
        note?: string | null;
        language?: string;
    },
): Promise<{ memory?: StewardMemoryRule; state?: StewardStateSnapshot }> {
    const res = await stewardRpc(machineId, { action: 'upsert_memory', stewardV2: true, ...input });
    return { memory: res.memory, state: res.state };
}

export async function toggleStewardMemoryState(
    machineId: string,
    id: string,
    state: StewardMemoryState,
): Promise<{ memory?: StewardMemoryRule; state?: StewardStateSnapshot }> {
    const res = await stewardRpc(machineId, { action: 'toggle_memory_state', stewardV2: true, id, state });
    return { memory: res.memory, state: res.state };
}

export async function deleteStewardMemory(
    machineId: string,
    id: string,
): Promise<StewardStateSnapshot | undefined> {
    const res = await stewardRpc(machineId, { action: 'delete_memory', stewardV2: true, id });
    return res.state;
}
