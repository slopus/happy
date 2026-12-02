/** Encrypted motion RPC with a fixed transport for each live editor binding. */
import { z } from 'zod';
import { MotionMachineCapabilitySchema, MotionWorkbenchErrorCodeSchema, MotionWorkbenchRequests, MotionWorkbenchResponses, type MotionWorkbenchErrorCode } from '@slopus/happy-wire';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { apiSocket } from './apiSocket';
import { getServerUrl } from './serverConfig';
import { storage } from './storage';

export class MotionWorkbenchRpcError extends Error {
    constructor(readonly code: MotionWorkbenchErrorCode | 'UNAVAILABLE', message: string) { super(message); }
}

type Transport = { kind: 'session' } | { kind: 'machine'; machineId: string; daemonStartedAt: number };
type BindingRoute = { owner: string; cleanupOwner: string; transport: Transport };
const bindingRoutes = new Map<string, BindingRoute>();
const MAX_BINDING_ROUTES = 64;
const ROUTE_STORAGE_KEY = 'paws.motion.rpc.routes.v1';
const storedRoutesSchema = z.object({
    accountScope: z.string().max(8192),
    routes: z.array(z.object({ sessionId: z.string().min(1).max(256), bindingId: z.string().uuid(),
        owner: z.string().max(16384), cleanupOwner: z.string().max(8192),
        transport: z.discriminatedUnion('kind', [z.object({ kind: z.literal('session') }).strict(),
            z.object({ kind: z.literal('machine'), machineId: z.string().min(1).max(256), daemonStartedAt: z.number().int().positive() }).strict()]),
    }).strict()).max(MAX_BINDING_ROUTES),
}).strict();
let accountScope: string | undefined;
const unavailable = (message: string) => new MotionWorkbenchRpcError('UNAVAILABLE', message);
function currentAccountScope(): string {
    const account = getRuntimeAccountSelection();
    return JSON.stringify([getServerUrl(), account?.key, account?.scope, account?.generation]);
}
function ownerOf(sessionId: string): string | null {
    const state = storage.getState(), session = state.sessions[sessionId], metadata = session?.metadata;
    if (!accountRuntimeCurrent() || !session?.active || !metadata?.machineId || !metadata.path
        || metadata.conversationDeletePlan || ['archived', 'archiveRequested'].includes(metadata.lifecycleState ?? '')) return null;
    return JSON.stringify([currentAccountScope(), sessionId, metadata.machineId, metadata.path,
        session.active, state.machines[metadata.machineId]?.active]);
}
function cleanupOwnerOf(sessionId: string): string | null {
    const machineId = storage.getState().sessions[sessionId]?.metadata?.machineId;
    return accountRuntimeCurrent() && machineId ? JSON.stringify([currentAccountScope(), sessionId, machineId]) : null;
}
const bindingKey = (sessionId: string, bindingId: string) => JSON.stringify([sessionId, bindingId]);
function restoreRoutes(scope: string): void {
    if (accountScope === scope) return;
    bindingRoutes.clear(); accountScope = scope;
    try {
        const raw = sessionStorage.getItem(ROUTE_STORAGE_KEY);
        if (!raw || raw.length > 2 * 1024 * 1024) return;
        const saved = storedRoutesSchema.safeParse(JSON.parse(raw));
        if (!saved.success || saved.data.accountScope !== scope) return;
        for (const { sessionId, bindingId, ...route } of saved.data.routes) bindingRoutes.set(bindingKey(sessionId, bindingId), route);
    } catch { /* Memory routing remains available if session storage is unavailable. */ }
}
function persistRoutes(): void {
    try {
        if (!bindingRoutes.size) { sessionStorage.removeItem(ROUTE_STORAGE_KEY); return; }
        sessionStorage.setItem(ROUTE_STORAGE_KEY, JSON.stringify({ accountScope,
            routes: [...bindingRoutes].map(([key, route]) => { const [sessionId, bindingId] = JSON.parse(key); return { sessionId, bindingId, ...route }; }),
        }));
    } catch { /* The live tab still has the fixed route; no operation is replayed. */ }
}
function preferredTransport(sessionId: string): Transport {
    const state = storage.getState(), machineId = state.sessions[sessionId]?.metadata?.machineId;
    const machine = machineId ? state.machines[machineId] : undefined;
    const capability = MotionMachineCapabilitySchema.safeParse(machine?.metadata?.motionWorkbench);
    if (machineId && capability.success) {
        if (!machine?.active || machine.daemonState?.status !== 'running'
            || machine.daemonState?.startedAt !== capability.data.daemonStartedAt) {
            throw unavailable('The motion-project execution service is not ready. Reopen the project after it reconnects.');
        }
        return { kind: 'machine', machineId, daemonStartedAt: capability.data.daemonStartedAt };
    }
    return { kind: 'session' };
}
function assertTransportCurrent(transport: Transport, closing = false): void {
    if (transport.kind === 'session') return;
    const machine = storage.getState().machines[transport.machineId];
    const capability = MotionMachineCapabilitySchema.safeParse(machine?.metadata?.motionWorkbench);
    if (!machine?.active || (!closing && (!capability.success || capability.data.daemonStartedAt !== transport.daemonStartedAt
        || machine.daemonState?.status !== 'running' || machine.daemonState?.startedAt !== transport.daemonStartedAt))) {
        throw unavailable('The motion-project execution service changed. Reopen the project.');
    }
}
/** Notices from another daemon generation cannot refresh an older live binding. */
export function getMotionWorkbenchBindingMachine(sessionId: string, bindingId: string): { machineId: string; daemonStartedAt: number } | null {
    if (!accountRuntimeCurrent()) return null;
    restoreRoutes(currentAccountScope());
    const route = bindingRoutes.get(bindingKey(sessionId, bindingId));
    return route?.owner === ownerOf(sessionId) && route.transport.kind === 'machine'
        ? { machineId: route.transport.machineId, daemonStartedAt: route.transport.daemonStartedAt } : null;
}

export async function motionWorkbenchRequest<K extends keyof typeof MotionWorkbenchRequests>(
    sessionId: string, method: K, input: z.input<(typeof MotionWorkbenchRequests)[K]>,
): Promise<z.infer<(typeof MotionWorkbenchResponses)[K]>> {
    if (!accountRuntimeCurrent()) throw new MotionWorkbenchRpcError('UNAVAILABLE', 'Account changed; reopen the project.');
    const request = MotionWorkbenchRequests[method].safeParse(input);
    if (!request.success) throw new MotionWorkbenchRpcError('INVALID_REQUEST', 'Invalid motion-project request.');
    const scope = currentAccountScope();
    restoreRoutes(scope);
    const owner = ownerOf(sessionId), cleanupOwner = cleanupOwnerOf(sessionId), closing = method === 'motionWorkbenchClose';
    if (!cleanupOwner || (!closing && !owner)) throw unavailable('The motion-project conversation is unavailable.');
    const data = request.data as Record<string, unknown>;
    if (method === 'motionWorkbenchOpen' && !data.bindingId) data.bindingId = crypto.randomUUID();
    const bindingId = typeof data.bindingId === 'string' ? data.bindingId : undefined;
    const key = bindingId ? bindingKey(sessionId, bindingId) : undefined;
    let route = key ? bindingRoutes.get(key) : undefined;
    if (method === 'motionWorkbenchOpen' && key) {
        if (route) throw new MotionWorkbenchRpcError('BUSY', 'This editor binding was already opened. Close it before reopening.');
        if (bindingRoutes.size >= MAX_BINDING_ROUTES) throw new MotionWorkbenchRpcError('BUSY', 'Close an existing motion editor before opening another.');
        route = { owner: owner!, cleanupOwner, transport: preferredTransport(sessionId) };
        bindingRoutes.set(key, route);
        persistRoutes();
    } else if (bindingId && method !== 'motionWorkbenchClose' && !route) {
        throw new MotionWorkbenchRpcError('BINDING_NOT_FOUND', 'Reopen the motion project to restore its editor binding.');
    }
    if (route && (closing ? route.cleanupOwner !== cleanupOwner : route.owner !== owner)) throw unavailable('The motion-project owner changed. Reopen the project.');
    // Older clients persisted only UUIDs, which belonged to the worker transport.
    // Do not guess that those bindings moved when a daemon gains a new capability.
    const transport = route?.transport ?? (closing ? { kind: 'session' as const } : preferredTransport(sessionId));
    const assertCurrent = () => {
        if (currentAccountScope() !== scope || (closing ? cleanupOwnerOf(sessionId) !== cleanupOwner : ownerOf(sessionId) !== owner)) throw unavailable('The motion-project owner changed. Reopen the project.');
        assertTransportCurrent(transport, closing);
    };
    assertCurrent();
    let response: unknown;
    const options = { timeoutMs: method === 'motionWorkbenchOpen' || method === 'motionWorkbenchClose' ? 90_000 : 40_000 };
    try {
        response = transport.kind === 'machine'
            ? await apiSocket.machineRPC(transport.machineId, 'motion-workbench', { sessionId, method, input: request.data }, options)
            : await apiSocket.sessionRPC(sessionId, method, request.data, options);
    }
    catch { assertCurrent(); throw new MotionWorkbenchRpcError('UNAVAILABLE', 'The motion-project session is unavailable.'); }
    assertCurrent();
    const envelope = z.discriminatedUnion('ok', [
        z.object({ ok: z.literal(true), value: z.unknown() }),
        z.object({ ok: z.literal(false), error: z.object({ code: MotionWorkbenchErrorCodeSchema, message: z.string().max(2048) }) }),
    ]).safeParse(response);
    if (!envelope.success) throw new MotionWorkbenchRpcError('UNAVAILABLE', 'The editor returned an invalid response.');
    if (!envelope.data.ok) {
        if (method === 'motionWorkbenchOpen' && key && bindingRoutes.get(key) === route) { bindingRoutes.delete(key); persistRoutes(); }
        throw new MotionWorkbenchRpcError(envelope.data.error.code, envelope.data.error.message);
    }
    const result = MotionWorkbenchResponses[method].safeParse(envelope.data.value);
    if (!result.success) throw new MotionWorkbenchRpcError('UNAVAILABLE', 'The editor returned an invalid response.');
    if (method === 'motionWorkbenchClose' && key && bindingRoutes.get(key) === route) { bindingRoutes.delete(key); persistRoutes(); }
    return result.data as z.infer<(typeof MotionWorkbenchResponses)[K]>;
}
