import { apiSocket, type RpcCallOptions } from './apiSocket';
import type { Machine, Session } from './storageTypes';

export interface SessionReadFileChunkRequest {
    path: string;
    offset: number;
    length: number;
    revision?: string;
    scopeRoot?: string;
    maxBytes?: number;
    binary?: boolean;
}

export interface SessionReadFileChunkResponse {
    success: boolean;
    content?: string;
    bytes?: Uint8Array;
    offset?: number;
    totalSize?: number;
    revision?: string;
    error?: string;
}

export interface SessionFileFallbackContext {
    sessionOffline: boolean;
    canUseDaemon: boolean;
    machineId?: string;
    sessionRoot?: string;
    homeDir?: string;
}

const WINDOWS_DRIVE_ABSOLUTE_RE = /^[A-Za-z]:[\\/]/;
const WINDOWS_UNC_ABSOLUTE_RE = /^\\\\[^\\]+\\[^\\]+/;
const WINDOWS_DRIVE_BACKSLASH_RE = /^[A-Za-z]:\\/;

function joinBaseAndRelative(base: string, relativePart: string): string {
    const usesBackslash = WINDOWS_DRIVE_BACKSLASH_RE.test(base) || WINDOWS_UNC_ABSOLUTE_RE.test(base);
    const sep = usesBackslash ? '\\' : '/';
    const cleanedRelative = relativePart.replace(/^(?:\.[\\/])+/, '');
    if (!cleanedRelative || cleanedRelative === '.') {
        return base;
    }
    const isRootOnly = base === '/' || /^[A-Za-z]:[\\/]$/.test(base);
    const trimmedBase = isRootOnly ? base : base.replace(/[\\/]+$/, '');
    const normalizedRelative = usesBackslash ? cleanedRelative.replace(/\//g, '\\') : cleanedRelative;
    return isRootOnly
        ? `${trimmedBase}${normalizedRelative}`
        : `${trimmedBase}${sep}${normalizedRelative}`;
}

/**
 * Resolve a session-scoped file/directory path into an absolute path for machine-level
 * daemon RPCs (`readFile`, `listDirectory`, `getDirectoryTree`, `readFileChunk`).
 * Returns null if the path is relative and no session working directory is known.
 */
export function resolveSessionRelativePath(
    path: string,
    sessionRoot?: string | null,
    homeDir?: string | null,
): string | null {
    if (typeof path !== 'string') return null;
    if (path.startsWith('/') || WINDOWS_DRIVE_ABSOLUTE_RE.test(path) || WINDOWS_UNC_ABSOLUTE_RE.test(path)) {
        return path;
    }
    if (path === '~') {
        return homeDir || null;
    }
    if (path.startsWith('~/') || path.startsWith('~\\')) {
        if (!homeDir) return null;
        return joinBaseAndRelative(homeDir, path.slice(2));
    }
    if (!sessionRoot) {
        return null;
    }
    if (path === '' || path === '.') {
        return sessionRoot;
    }
    return joinBaseAndRelative(sessionRoot, path);
}

export function isSessionKnownOffline(
    session: Pick<Session, 'active' | 'presence' | 'metadata'> | undefined,
    hasSessionEncryption: boolean,
): boolean {
    if (!hasSessionEncryption) return true;
    if (!session) return false;
    if (!session.active) return true;
    if (session.presence !== undefined && session.presence !== 'online') return true;
    const lifecycleState = session.metadata?.lifecycleState;
    if (lifecycleState === 'archived' || lifecycleState === 'archiveRequested') return true;
    return false;
}

export function isSessionRpcUnavailableError(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    const message = error.message;
    return message === 'RPC method not available'
        || message.startsWith('Session encryption not found');
}

export function isRpcTimeoutError(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    return error.name === 'TimeoutError'
        || error.message === 'RPC call timed out'
        || error.message === 'operation has timed out';
}

export function isRpcTargetDisconnectedError(error: unknown): boolean {
    return error instanceof Error && error.message === 'RPC target disconnected';
}

async function readStorageState(): Promise<{
    sessions?: Record<string, Session | undefined>;
    machines?: Record<string, Machine | undefined>;
} | null> {
    try {
        const mod = await import('./storage');
        return mod.storage?.getState?.() ?? null;
    } catch {
        return null;
    }
}

export async function resolveSessionFileFallbackContext(
    sessionId: string,
    options?: { requireWorkspaceCapability?: boolean },
): Promise<SessionFileFallbackContext> {
    const state = await readStorageState();
    const session = state?.sessions?.[sessionId];
    const hasSessionKey = typeof apiSocket.hasSessionEncryption === 'function'
        ? apiSocket.hasSessionEncryption(sessionId)
        : true;
    const sessionOffline = isSessionKnownOffline(session, hasSessionKey);
    const machineId = session?.metadata?.machineId;
    const machine = machineId ? state?.machines?.[machineId] : undefined;
    const sessionRoot = session?.metadata?.path || undefined;
    const homeDir = session?.metadata?.homeDir || machine?.metadata?.homeDir || undefined;
    const hasMachineKey = machineId
        ? (typeof apiSocket.hasMachineEncryption === 'function'
            ? apiSocket.hasMachineEncryption(machineId)
            : true)
        : false;
    const machineOnline = Boolean(machineId && machine?.active && hasMachineKey);
    const hasWorkspaceCapability = machine?.metadata?.machineWorkspaceFiles === 1;
    const canUseDaemon = machineOnline
        && (!options?.requireWorkspaceCapability || (hasWorkspaceCapability && Boolean(sessionRoot)));

    return {
        sessionOffline,
        canUseDaemon,
        machineId: canUseDaemon ? machineId : undefined,
        sessionRoot,
        homeDir,
    };
}

export interface SessionFileRpcFallbackPlan {
    method: string;
    params: unknown;
    options?: RpcCallOptions;
}

export async function callSessionFileRPC<R>(input: {
    sessionId: string;
    sessionMethod: string;
    sessionParams: unknown;
    sessionOptions?: RpcCallOptions;
    idempotentRead: boolean;
    requireWorkspaceCapability?: boolean;
    buildMachineCall: (ctx: {
        machineId: string;
        sessionRoot?: string;
        homeDir?: string;
    }) => SessionFileRpcFallbackPlan | null;
}): Promise<R> {
    const ctx = await resolveSessionFileFallbackContext(input.sessionId, {
        requireWorkspaceCapability: input.requireWorkspaceCapability,
    });
    const machineCall = ctx.canUseDaemon && ctx.machineId
        ? input.buildMachineCall({
            machineId: ctx.machineId,
            sessionRoot: ctx.sessionRoot,
            homeDir: ctx.homeDir,
        })
        : null;

    if (machineCall && ctx.machineId) {
        if (ctx.sessionOffline) {
            return machineCall.options
                ? apiSocket.machineRPC<R, unknown>(ctx.machineId, machineCall.method, machineCall.params, machineCall.options)
                : apiSocket.machineRPC<R, unknown>(ctx.machineId, machineCall.method, machineCall.params);
        }

        const fastFailOptions: RpcCallOptions = {
            ...input.sessionOptions,
            reconnectGraceMs: 0,
        };
        try {
            return await apiSocket.sessionRPC<R, unknown>(
                input.sessionId,
                input.sessionMethod,
                input.sessionParams,
                fastFailOptions,
            );
        } catch (error) {
            if (
                isSessionRpcUnavailableError(error)
                || (input.idempotentRead && (isRpcTimeoutError(error) || isRpcTargetDisconnectedError(error)))
            ) {
                return machineCall.options
                    ? apiSocket.machineRPC<R, unknown>(ctx.machineId, machineCall.method, machineCall.params, machineCall.options)
                    : apiSocket.machineRPC<R, unknown>(ctx.machineId, machineCall.method, machineCall.params);
            }
            throw error;
        }
    }

    if (ctx.sessionOffline) {
        return apiSocket.sessionRPC<R, unknown>(
            input.sessionId,
            input.sessionMethod,
            input.sessionParams,
            { ...input.sessionOptions, reconnectGraceMs: 0 },
        );
    }

    return input.sessionOptions
        ? apiSocket.sessionRPC<R, unknown>(input.sessionId, input.sessionMethod, input.sessionParams, input.sessionOptions)
        : apiSocket.sessionRPC<R, unknown>(input.sessionId, input.sessionMethod, input.sessionParams);
}

/**
 * Chunked read helper with automatic resident-daemon fallback when the session process
 * is offline or unreachable. Works with both new and existing daemons because
 * `readFileChunk` is registered in `registerCommonHandlers` and enforces `scopeRoot`.
 */
export async function sessionReadFileChunk(
    sessionId: string,
    request: SessionReadFileChunkRequest,
): Promise<SessionReadFileChunkResponse> {
    const chunkRequest: SessionReadFileChunkRequest = {
        ...request,
        binary: request.binary ?? true,
    };
    return callSessionFileRPC<SessionReadFileChunkResponse>({
        sessionId,
        sessionMethod: 'readFileChunk',
        sessionParams: chunkRequest,
        idempotentRead: true,
        buildMachineCall: ({ sessionRoot, homeDir }) => {
            const resolvedPath = resolveSessionRelativePath(chunkRequest.path, sessionRoot, homeDir);
            if (!resolvedPath) return null;
            let resolvedScopeRoot: string | undefined;
            if (chunkRequest.scopeRoot !== undefined) {
                const resolved = resolveSessionRelativePath(chunkRequest.scopeRoot, sessionRoot, homeDir);
                if (!resolved) return null;
                resolvedScopeRoot = resolved;
            }
            return {
                method: 'readFileChunk',
                params: {
                    ...chunkRequest,
                    path: resolvedPath,
                    ...(resolvedScopeRoot !== undefined ? { scopeRoot: resolvedScopeRoot } : {}),
                },
            };
        },
    });
}
