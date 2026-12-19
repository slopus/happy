import { io, Socket } from 'socket.io-client';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import { TokenStorage } from '@/auth/tokenStorage';
import { assertAccountRuntime, accountRuntimeCurrent } from '@/auth/accountRuntime';
import { Encryption } from './encryption/encryption';
import { decodeBinaryRpcFrame, normalizeBinaryPayload } from './binaryRpcFrame';
import { clientPerfMonitor } from './clientPerfMonitor';
import { storage } from './storage';

export function getHappyClientId(): string {
    let platform: string = Platform.OS; // 'ios' | 'android' | 'web'
    if (platform === 'web' && typeof window !== 'undefined' && '__TAURI__' in window) {
        platform = 'desktop';
    }
    const version = Constants.expoConfig?.version || '0.0.0';
    return `${platform}/${version}`;
}

/**
 * Compute the current "active" or "background" state for the current platform.
 * Mobile uses AppState. Web/desktop uses document.visibilityState + window focus —
 * "active" means the tab is visible AND has focus, so a backgrounded tab or an
 * unfocused window correctly counts as background and won't suppress mobile pushes.
 */
export function getCurrentAppState(): 'active' | 'background' {
    if (Platform.OS === 'web') {
        if (typeof document === 'undefined') {
            return 'active';
        }
        const visible = document.visibilityState === 'visible';
        const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
        return visible && focused ? 'active' : 'background';
    }
    return AppState.currentState === 'active' ? 'active' : 'background';
}

//
// Types
//

export interface SyncSocketConfig {
    endpoint: string;
    token: string;
}

export interface SyncSocketState {
    isConnected: boolean;
    connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
    lastError: Error | null;
}

export type SyncSocketListener = (state: SyncSocketState) => void;

export const DEFAULT_RPC_ACK_TIMEOUT_MS = 60_000;

export interface RpcCallOptions {
    /** Caller ownership/lifetime fence; rechecked immediately before emission. */
    isCurrent?: () => boolean;
    timeoutMs?: number;
    overallTimeoutMs?: number;
    /** Optional server-side room lookup wait cap in ms (0 = fail fast if target is absent). */
    reconnectGraceMs?: number;
}

interface RawEncryption {
    encryptRaw(data: unknown): Promise<string>;
    decryptRaw(encrypted: string): Promise<unknown>;
    decryptBinaryRaw?(encrypted: Uint8Array): Promise<Uint8Array | null>;
}

const STARTUP_TRACE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_ACTION_TOKEN_RE = /^[a-z0-9_-]{1,48}$/i;

function startupTraceIdFromParams(params: unknown): string | undefined {
    if (!params || typeof params !== 'object' || Array.isArray(params)) return undefined;
    const traceId = (params as { traceId?: unknown }).traceId;
    return typeof traceId === 'string' && STARTUP_TRACE_ID_RE.test(traceId) ? traceId : undefined;
}

/**
 * Enrich multiplexed RPC methods (such as `steward`) with their safe action sub-label
 * so fast control reads (`steward:get_state`) and long-running LLM calls (`steward:advise`)
 * are classified accurately in client performance telemetry.
 */
function perfLabelForRpc(method: string, params: unknown): string {
    const colonIdx = method.indexOf(':');
    const baseMethod = colonIdx > 0 ? method.slice(colonIdx + 1) : method;
    if (baseMethod === 'steward' && params && typeof params === 'object' && !Array.isArray(params)) {
        const action = (params as { action?: unknown }).action;
        if (typeof action === 'string' && SAFE_ACTION_TOKEN_RE.test(action)) {
            return `${method}:${action}`;
        }
    }
    return method;
}

//
// Main Class
//

export class ApiSocket {

    // State
    private socket: Socket | null = null;
    private config: SyncSocketConfig | null = null;
    private encryption: Encryption | null = null;
    private messageHandlers: Map<string, (data: any) => void> = new Map();
    private reconnectedListeners: Set<() => void> = new Set();
    private statusListeners: Set<(status: 'disconnected' | 'connecting' | 'connected' | 'error') => void> = new Set();
    private currentStatus: 'disconnected' | 'connecting' | 'connected' | 'error' = 'disconnected';
    private hasConnectedOnce = false;

    //
    // Initialization
    //

    initialize(config: SyncSocketConfig, encryption: Encryption) {
        this.config = config;
        this.encryption = encryption;
        this.connect();
    }

    //
    // Connection Management
    //

    connect() {
        if (!accountRuntimeCurrent()) return;
        if (!this.config || this.socket) {
            return;
        }

        this.updateStatus('connecting');

        this.socket = io(this.config.endpoint, {
            path: '/v1/updates',
            auth: {
                token: this.config.token,
                clientType: 'user-scoped' as const,
                happyClient: getHappyClientId(),
                appState: getCurrentAppState(),
            },
            transports: ['websocket'],
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            reconnectionAttempts: Infinity
        });

        this.setupEventHandlers();
    }

    disconnect() {
        if (this.socket) {
            this.socket.disconnect();
            this.socket = null;
        }
        this.hasConnectedOnce = false;
        this.updateStatus('disconnected');
    }

    //
    // Listener Management
    //

    onReconnected = (listener: () => void) => {
        this.reconnectedListeners.add(listener);
        return () => this.reconnectedListeners.delete(listener);
    };

    onStatusChange = (listener: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => void) => {
        this.statusListeners.add(listener);
        // Immediately notify with current status
        listener(this.currentStatus);
        return () => this.statusListeners.delete(listener);
    };

    //
    // Message Handling
    //

    onMessage(event: string, handler: (data: any) => void) {
        this.messageHandlers.set(event, handler);
        return () => this.messageHandlers.delete(event);
    }

    offMessage(event: string, handler: (data: any) => void) {
        this.messageHandlers.delete(event);
    }

    hasSessionEncryption(sessionId: string): boolean {
        return Boolean(this.encryption?.getSessionEncryption(sessionId));
    }

    hasMachineEncryption(machineId: string): boolean {
        return Boolean(this.encryption?.getMachineEncryption(machineId));
    }

    /**
     * RPC call for sessions - uses session-specific encryption
     */
    async sessionRPC<R, A>(sessionId: string, method: string, params: A, options?: RpcCallOptions): Promise<R> {
        assertAccountRuntime();
        return this.encryptedRPC<R, A>(
            `${sessionId}:${method}`,
            params,
            () => {
                const encryption = this.encryption?.getSessionEncryption(sessionId);
                if (!encryption) {
                    throw new Error(`Session encryption not found for ${sessionId}`);
                }
                return encryption;
            },
            options,
        );
    }

    /**
     * RPC call for machines - uses legacy/global encryption (for now)
     */
    async machineRPC<R, A>(machineId: string, method: string, params: A, options?: RpcCallOptions): Promise<R> {
        assertAccountRuntime();
        return this.encryptedRPC<R, A>(
            `${machineId}:${method}`,
            params,
            () => {
                const encryption = this.encryption?.getMachineEncryption(machineId);
                if (!encryption) {
                    throw new Error(`Machine encryption not found for ${machineId}`);
                }
                return encryption;
            },
            options,
        );
    }

    /**
     * Sends app focus state to server for push notification routing.
     * Server uses this to suppress pushes when the mobile app is in foreground.
     */
    sendAppState(state: string) {
        this.socket?.emit('app-state', { state });
    }

    send(event: string, data: any) {
        assertAccountRuntime();
        this.socket!.emit(event, data);
        return true;
    }

    async emitWithAck<T = any>(event: string, data: any): Promise<T> {
        assertAccountRuntime();
        if (!this.socket) {
            throw new Error('Socket not connected');
        }
        return await this.socket.emitWithAck(event, data);
    }

    //
    // HTTP Requests
    //

    async request(path: string, options?: RequestInit): Promise<Response> {
        if (!this.config) {
            throw new Error('SyncSocket not initialized');
        }

        const credentials = await TokenStorage.getCredentials();
        if (!credentials) {
            throw new Error('No authentication credentials');
        }

        const url = `${this.config.endpoint}${path}`;
        const headers = {
            'Authorization': `Bearer ${credentials.token}`,
            'X-Happy-Client': getHappyClientId(),
            ...options?.headers
        };

        const startedAt = Date.now();
        let ok = false;
        try {
            const response = await fetch(url, {
                ...options,
                headers
            });
            ok = response.ok;
            return response;
        } finally {
            clientPerfMonitor.recordRpcLatency(path, Math.max(0, Date.now() - startedAt), ok);
        }
    }

    //
    // Token Management
    //

    updateToken(newToken: string) {
        if (this.config && this.config.token !== newToken) {
            this.config.token = newToken;

            if (this.socket) {
                this.disconnect();
                this.connect();
            }
        }
    }

    //
    // Private Methods
    //

    private async encryptedRPC<R, A>(
        method: string,
        params: A,
        getEncryption: () => RawEncryption,
        options?: RpcCallOptions,
    ): Promise<R> {
        const assertCaller = () => {
            if (options?.isCurrent?.() === false) throw new Error('RPC caller invalidated');
        };
        assertCaller();
        const rpcSocket = this.socket;
        if (!rpcSocket?.connected) {
            throw new Error('Socket not connected');
        }

        const overallTimeoutMs = options?.overallTimeoutMs;
        const deadlineAt = overallTimeoutMs === undefined
            ? undefined
            : Date.now() + Math.max(0, overallTimeoutMs);
        const timeoutError = () => {
            const error = new Error('RPC call timed out');
            error.name = 'TimeoutError';
            return error;
        };
        const withinOverallDeadline = <T>(promise: Promise<T>): Promise<T> => {
            if (deadlineAt === undefined) return promise;
            const remainingMs = deadlineAt - Date.now();
            if (remainingMs <= 0) return Promise.reject(timeoutError());
            return new Promise<T>((resolve, reject) => {
                let settled = false;
                const timer = setTimeout(() => {
                    if (settled) return;
                    settled = true;
                    reject(timeoutError());
                }, remainingMs);
                promise.then(
                    (value) => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        resolve(value);
                    },
                    (error) => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        reject(error);
                    },
                );
            });
        };

        const encryption = getEncryption();
        const traceId = startupTraceIdFromParams(params);
        const encryptedParams = await withinOverallDeadline(encryption.encryptRaw(params));

        assertCaller();
        if (this.socket !== rpcSocket || !rpcSocket.connected) {
            throw new Error('Socket not connected');
        }

        const timeoutMs = options?.timeoutMs ?? DEFAULT_RPC_ACK_TIMEOUT_MS;
        let remainingOverallMs = timeoutMs;
        if (deadlineAt !== undefined) {
            const remaining = deadlineAt - Date.now();
            if (remaining <= 0) throw timeoutError();
            remainingOverallMs = Math.min(timeoutMs, remaining);
        }
        const reconnectGraceMs =
            typeof options?.reconnectGraceMs === 'number' && Number.isFinite(options.reconnectGraceMs)
                ? Math.max(0, Math.floor(options.reconnectGraceMs))
                : undefined;
        const rpcStartedAt = Date.now();
        let rpcOk = false;
        try {
        const result: unknown = await withinOverallDeadline(
            rpcSocket.timeout(remainingOverallMs).emitWithAck('rpc-call', {
                method,
                params: encryptedParams,
                ...(traceId ? { traceId } : {}),
                ...(reconnectGraceMs !== undefined ? { reconnectGraceMs } : {}),
            }),
        );

        if (
            result !== null
            && typeof result === 'object'
            && (result as { ok?: unknown }).ok === true
        ) {
            const payload = (result as { result?: unknown }).result;
            if (typeof payload === 'string') {
                const decrypted = await withinOverallDeadline(
                    encryption.decryptRaw(payload),
                ) as R;
                rpcOk = true;
                return decrypted;
            }
            const binaryPayload = normalizeBinaryPayload(payload);
            if (binaryPayload !== null) {
                if (!encryption.decryptBinaryRaw) {
                    throw new Error('Binary RPC decryption not supported');
                }
                const plaintext = await withinOverallDeadline(
                    encryption.decryptBinaryRaw(binaryPayload),
                );
                if (!plaintext) {
                    throw new Error('Failed to decrypt binary RPC response');
                }
                const decoded = decodeBinaryRpcFrame(plaintext);
                if (!decoded) {
                    throw new Error('Invalid binary RPC frame');
                }
                rpcOk = true;
                return decoded as R;
            }
        }

        if (result !== null && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
            const error = (result as { error?: unknown }).error;
            throw new Error(typeof error === 'string' ? error : 'RPC call failed');
        }

        throw new Error('RPC call failed');
        } finally {
            clientPerfMonitor.recordRpcLatency(perfLabelForRpc(method, params), Math.max(0, Date.now() - rpcStartedAt), rpcOk);
        }
    }

    private isVerboseLogging(): boolean {
        try {
            return storage.getState().localSettings.verboseLogging;
        } catch {
            return false;
        }
    }

    private updateStatus(status: 'disconnected' | 'connecting' | 'connected' | 'error') {
        if (this.currentStatus !== status) {
            this.currentStatus = status;
            this.statusListeners.forEach(listener => listener(status));
        }
    }

    private setupEventHandlers() {
        if (!this.socket) return;

        // Connection events
        this.socket.on('connect', () => {
            const isReconnect = this.hasConnectedOnce;
            this.hasConnectedOnce = true;
            if (this.isVerboseLogging()) {
                console.log('🔌 SyncSocket: Connected, recovered: ' + this.socket?.recovered);
                console.log('🔌 SyncSocket: Socket ID:', this.socket?.id);
            }
            this.updateStatus('connected');
            if (isReconnect && !this.socket?.recovered) {
                this.reconnectedListeners.forEach(listener => listener());
            }
        });

        this.socket.on('disconnect', (reason) => {
            if (this.isVerboseLogging()) {
                console.log('🔌 SyncSocket: Disconnected', reason);
            }
            this.updateStatus('disconnected');
        });

        // Error events
        this.socket.on('connect_error', (error) => {
            if (this.isVerboseLogging()) {
                console.error('🔌 SyncSocket: Connection error', error);
            }
            this.updateStatus('error');
        });

        this.socket.on('error', (error) => {
            if (this.isVerboseLogging()) {
                console.error('🔌 SyncSocket: Error', error);
            }
            this.updateStatus('error');
        });

        // Message handling
        this.socket.onAny((event, data) => {
            if (this.isVerboseLogging()) {
                console.log(`📥 SyncSocket: Received event '${event}':`, JSON.stringify(data).substring(0, 200));
            }
            const handler = this.messageHandlers.get(event);
            if (handler) {
                handler(data);
            }
        });
    }
}

//
// Singleton Export
//

export const apiSocket = new ApiSocket();
