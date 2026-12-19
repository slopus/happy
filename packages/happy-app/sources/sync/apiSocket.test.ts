import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Encryption } from './encryption/encryption';

const mocks = vi.hoisted(() => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const rpcEmitWithAck = vi.fn();
    const socket = {
        connected: false,
        disconnect: vi.fn(),
        emit: vi.fn(),
        emitWithAck: vi.fn(),
        on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
            handlers.set(event, handler);
            return socket;
        }),
        onAny: vi.fn(),
        recovered: false,
        timeout: vi.fn(() => ({ emitWithAck: rpcEmitWithAck })),
    };

    return { handlers, rpcEmitWithAck, socket };
});

vi.mock('socket.io-client', () => ({
    io: vi.fn(() => mocks.socket),
}));

vi.mock('react-native', () => ({
    AppState: { currentState: 'active' },
    Platform: { OS: 'android' },
}));

vi.mock('expo-constants', () => ({
    default: { expoConfig: { version: '1.0.0' } },
}));

vi.mock('@/auth/tokenStorage', () => ({
    TokenStorage: { getCredentials: vi.fn() },
}));

vi.mock('./storage', () => ({
    storage: {
        getState: () => ({ localSettings: { verboseLogging: false } }),
    },
}));

import { ApiSocket, DEFAULT_RPC_ACK_TIMEOUT_MS } from './apiSocket';
import { encodeBinaryRpcFrame } from './binaryRpcFrame';
import { clientPerfMonitor } from './clientPerfMonitor';

function createEncryption() {
    const sessionEncryption = {
        encryptRaw: vi.fn().mockResolvedValue('encrypted-session-params'),
        decryptRaw: vi.fn().mockResolvedValue({ stopped: true }),
        decryptBinaryRaw: vi.fn(),
    };
    const machineEncryption = {
        encryptRaw: vi.fn().mockResolvedValue('encrypted-machine-params'),
        decryptRaw: vi.fn().mockResolvedValue({ restarted: true }),
        decryptBinaryRaw: vi.fn(),
    };
    const encryption = {
        getSessionEncryption: vi.fn(() => sessionEncryption),
        getMachineEncryption: vi.fn(() => machineEncryption),
    } as unknown as Encryption;

    return { encryption, machineEncryption, sessionEncryption };
}

function createApiSocket(encryption: Encryption): ApiSocket {
    const socket = new ApiSocket();
    socket.initialize({ endpoint: 'https://example.test', token: 'token' }, encryption);
    return socket;
}

describe('ApiSocket RPC', () => {
    it('does not emit a control RPC if its caller is invalidated during encryption', async () => {
        let current = true;
        const { encryption, machineEncryption } = createEncryption();
        machineEncryption.encryptRaw.mockImplementation(async () => { current = false; return 'encrypted'; });
        const socket = createApiSocket(encryption); mocks.socket.connected = true;
        await expect(socket.machineRPC('machine', 'resume-happy-session', {}, { isCurrent: () => current } as any)).rejects.toThrow('RPC caller invalidated');
        expect(mocks.rpcEmitWithAck).not.toHaveBeenCalled();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.socket.connected = false;
        mocks.socket.timeout.mockReturnValue({ emitWithAck: mocks.rpcEmitWithAck });
    });

    it('rejects immediately while disconnected without encrypting or emitting', async () => {
        const { encryption, sessionEncryption } = createEncryption();
        const socket = createApiSocket(encryption);

        await expect(socket.sessionRPC('session-1', 'abort', {}))
            .rejects.toThrow('Socket not connected');

        expect(sessionEncryption.encryptRaw).not.toHaveBeenCalled();
        expect(mocks.socket.timeout).not.toHaveBeenCalled();
        expect(mocks.rpcEmitWithAck).not.toHaveBeenCalled();
    });

    it('uses the default acknowledgement timeout and decrypts a successful session RPC', async () => {
        mocks.socket.connected = true;
        mocks.rpcEmitWithAck.mockResolvedValue({ ok: true, result: 'encrypted-result' });
        const { encryption, sessionEncryption } = createEncryption();
        const socket = createApiSocket(encryption);

        await expect(socket.sessionRPC('session-1', 'abort', { reason: 'user' }))
            .resolves.toEqual({ stopped: true });

        expect(mocks.socket.timeout).toHaveBeenCalledWith(DEFAULT_RPC_ACK_TIMEOUT_MS);
        expect(mocks.rpcEmitWithAck).toHaveBeenCalledWith('rpc-call', {
            method: 'session-1:abort',
            params: 'encrypted-session-params',
        });
        expect(sessionEncryption.decryptRaw).toHaveBeenCalledWith('encrypted-result');
    });

    it('uses a caller-supplied acknowledgement timeout for machine RPCs', async () => {
        mocks.socket.connected = true;
        mocks.rpcEmitWithAck.mockResolvedValue({ ok: true, result: 'encrypted-result' });
        const { encryption, machineEncryption } = createEncryption();
        const socket = createApiSocket(encryption);

        await expect(socket.machineRPC('machine-1', 'restart', { force: true }, { timeoutMs: 120_000 }))
            .resolves.toEqual({ restarted: true });

        expect(mocks.socket.timeout).toHaveBeenCalledWith(120_000);
        expect(mocks.rpcEmitWithAck).toHaveBeenCalledWith('rpc-call', {
            method: 'machine-1:restart',
            params: 'encrypted-machine-params',
        });
        expect(machineEncryption.decryptRaw).toHaveBeenCalledWith('encrypted-result');
    });

    it('mirrors only a valid encrypted-parameter traceId onto the RPC routing envelope', async () => {
        mocks.socket.connected = true;
        mocks.rpcEmitWithAck.mockResolvedValue({ ok: true, result: 'encrypted-result' });
        const { encryption, machineEncryption } = createEncryption();
        const socket = createApiSocket(encryption);

        await socket.machineRPC('machine-1', 'spawn-happy-session', {
            traceId: '00000000-0000-4000-8000-000000000001',
            directory: '/private/project',
            token: 'token-canary',
        });

        expect(machineEncryption.encryptRaw).toHaveBeenCalledWith({
            traceId: '00000000-0000-4000-8000-000000000001',
            directory: '/private/project',
            token: 'token-canary',
        });
        expect(mocks.rpcEmitWithAck).toHaveBeenCalledWith('rpc-call', {
            method: 'machine-1:spawn-happy-session',
            params: 'encrypted-machine-params',
            traceId: '00000000-0000-4000-8000-000000000001',
        });
    });

    it('does not emit when the socket disconnects while parameters are being encrypted', async () => {
        mocks.socket.connected = true;
        let finishEncryption!: (value: string) => void;
        const encryptionPending = new Promise<string>((resolve) => {
            finishEncryption = resolve;
        });
        const { encryption, sessionEncryption } = createEncryption();
        sessionEncryption.encryptRaw.mockReturnValueOnce(encryptionPending);
        const socket = createApiSocket(encryption);

        const request = socket.sessionRPC('session-1', 'abort', {});
        socket.disconnect();
        finishEncryption('encrypted-session-params');

        await expect(request).rejects.toThrow('Socket not connected');
        expect(mocks.rpcEmitWithAck).not.toHaveBeenCalled();
    });

    it('bounds the whole encrypted RPC and never emits after encryption misses its wall-clock deadline', async () => {
        vi.useFakeTimers();
        try {
            mocks.socket.connected = true;
            let finishEncryption!: (value: string) => void;
            const encryptionPending = new Promise<string>((resolve) => {
                finishEncryption = resolve;
            });
            const { encryption, sessionEncryption } = createEncryption();
            sessionEncryption.encryptRaw.mockReturnValueOnce(encryptionPending);
            const socket = createApiSocket(encryption);
            let rejection: unknown;
            const request = socket.sessionRPC(
                'session-1', 'mcpAppOperationCancel', {}, { overallTimeoutMs: 5_000 },
            );
            void request.catch((error) => { rejection = error; });

            await vi.advanceTimersByTimeAsync(4_999);
            expect(rejection).toBeUndefined();
            await vi.advanceTimersByTimeAsync(1);
            expect(rejection).toMatchObject({ name: 'TimeoutError' });

            finishEncryption('encrypted-session-params');
            await Promise.resolve();
            expect(mocks.rpcEmitWithAck).not.toHaveBeenCalled();
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not emit when encryption resolves exactly at the overall deadline', async () => {
        vi.useFakeTimers();
        try {
            mocks.socket.connected = true;
            const { encryption, sessionEncryption } = createEncryption();
            sessionEncryption.encryptRaw.mockImplementationOnce(() => new Promise<string>((resolve) => {
                setTimeout(() => resolve('encrypted-session-params'), 5_000);
            }));
            const socket = createApiSocket(encryption);
            const request = socket.sessionRPC(
                'session-1', 'mcpAppOperationCancel', {}, { overallTimeoutMs: 5_000 },
            );
            const rejected = expect(request).rejects.toMatchObject({ name: 'TimeoutError' });

            await vi.advanceTimersByTimeAsync(5_000);

            await rejected;
            expect(mocks.rpcEmitWithAck).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('propagates a server RPC error without attempting to decrypt it', async () => {
        mocks.socket.connected = true;
        mocks.rpcEmitWithAck.mockResolvedValue({ ok: false, error: 'RPC method not available' });
        const { encryption, sessionEncryption } = createEncryption();
        const socket = createApiSocket(encryption);

        await expect(socket.sessionRPC('session-1', 'abort', {}))
            .rejects.toThrow('RPC method not available');

        expect(sessionEncryption.decryptRaw).not.toHaveBeenCalled();
    });

    it('rejects malformed successful acknowledgements without decrypting them', async () => {
        mocks.socket.connected = true;
        mocks.rpcEmitWithAck.mockResolvedValue({ ok: true });
        const { encryption, sessionEncryption } = createEncryption();
        const socket = createApiSocket(encryption);

        await expect(socket.sessionRPC('session-1', 'abort', {}))
            .rejects.toThrow('RPC call failed');

        expect(sessionEncryption.decryptRaw).not.toHaveBeenCalled();
    });

    it('settles when Socket.IO rejects after the acknowledgement timeout', async () => {
        mocks.socket.connected = true;
        mocks.rpcEmitWithAck.mockRejectedValue(new Error('operation has timed out'));
        const { encryption } = createEncryption();
        const socket = createApiSocket(encryption);

        await expect(socket.sessionRPC('session-1', 'abort', {}))
            .rejects.toThrow('operation has timed out');
    });
});

describe('ApiSocket connection events', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.handlers.clear();
        mocks.socket.connected = false;
        mocks.socket.recovered = false;
    });

    it('does not report the first connection as a reconnect', () => {
        const { encryption } = createEncryption();
        const api = createApiSocket(encryption);
        const listener = vi.fn();
        api.onReconnected(listener);

        mocks.handlers.get('connect')?.();

        expect(listener).not.toHaveBeenCalled();
    });

    it('reports a later unrecovered connection once', () => {
        const { encryption } = createEncryption();
        const api = createApiSocket(encryption);
        const listener = vi.fn();
        api.onReconnected(listener);

        mocks.handlers.get('connect')?.();
        mocks.socket.recovered = false;
        mocks.handlers.get('connect')?.();

        expect(listener).toHaveBeenCalledTimes(1);
    });

    it('does not compensate a recovered reconnect', () => {
        const { encryption } = createEncryption();
        const api = createApiSocket(encryption);
        const listener = vi.fn();
        api.onReconnected(listener);

        mocks.handlers.get('connect')?.();
        mocks.socket.recovered = true;
        mocks.handlers.get('connect')?.();

        expect(listener).not.toHaveBeenCalled();
    });

    it('treats a connection after explicit disconnect as initial', () => {
        const { encryption } = createEncryption();
        const api = createApiSocket(encryption);
        const listener = vi.fn();
        api.onReconnected(listener);

        mocks.handlers.get('connect')?.();
        api.disconnect();
        api.connect();
        mocks.handlers.get('connect')?.();

        expect(listener).not.toHaveBeenCalled();
    });

    it('forwards reconnectGraceMs on rpc-call and exposes encryption availability checks', async () => {
        mocks.socket.connected = true;
        mocks.rpcEmitWithAck.mockResolvedValue({ ok: true, result: 'encrypted-result' });
        const { encryption } = createEncryption();
        const socket = createApiSocket(encryption);

        expect(socket.hasSessionEncryption('session-1')).toBe(true);
        expect(socket.hasMachineEncryption('machine-1')).toBe(true);
        vi.mocked(encryption.getSessionEncryption).mockReturnValueOnce(null as any);
        expect(socket.hasSessionEncryption('missing')).toBe(false);

        await socket.sessionRPC('session-1', 'readFile', { path: '/a.md' }, { reconnectGraceMs: 0 });
        expect(mocks.rpcEmitWithAck).toHaveBeenLastCalledWith('rpc-call', {
            method: 'session-1:readFile',
            params: 'encrypted-session-params',
            reconnectGraceMs: 0,
        });
    });

    it('decrypts zero-Base64 binary RPC responses via decryptBinaryRaw and HPB1 frame decoding', async () => {
        mocks.socket.connected = true;
        const rawChunk = Uint8Array.from([10, 20, 30, 40]);
        const plainFrame = encodeBinaryRpcFrame({ success: true, offset: 0, totalSize: 4, revision: 'r1' }, rawChunk);
        const wireBytes = Uint8Array.from([9, 8, 7, 6]);
        mocks.rpcEmitWithAck.mockResolvedValueOnce({ ok: true, result: wireBytes.buffer });

        const { encryption, sessionEncryption } = createEncryption();
        sessionEncryption.decryptBinaryRaw.mockResolvedValueOnce(plainFrame);
        const socket = createApiSocket(encryption);

        const decoded = await socket.sessionRPC<{ success: boolean; bytes: Uint8Array; totalSize: number }, Record<string, unknown>>(
            'session-1',
            'readFileChunk',
            { path: 'a.txt', offset: 0, length: 4, binary: true },
        );
        expect(sessionEncryption.decryptRaw).not.toHaveBeenCalled();
        expect(sessionEncryption.decryptBinaryRaw).toHaveBeenCalledWith(wireBytes);
        expect(decoded).toMatchObject({ success: true, offset: 0, totalSize: 4, revision: 'r1' });
        expect(decoded.bytes).toEqual(rawChunk);

        // Corrupted/undecryptable binary response rejects cleanly
        mocks.rpcEmitWithAck.mockResolvedValueOnce({ ok: true, result: wireBytes });
        sessionEncryption.decryptBinaryRaw.mockResolvedValueOnce(null);
        await expect(socket.sessionRPC('session-1', 'readFileChunk', { path: 'a.txt' }))
            .rejects.toThrow('Failed to decrypt binary RPC response');
    });

    it('classifies steward advise RPCs as long-running while keeping steward get_state in interactive latency metrics', async () => {
        clientPerfMonitor.resetForTest();
        mocks.socket.connected = true;
        mocks.rpcEmitWithAck.mockResolvedValue({ ok: true, result: 'encrypted-result' });
        const { encryption } = createEncryption();
        const socket = createApiSocket(encryption);

        await socket.machineRPC('machine-1', 'steward', { action: 'get_state' });
        await socket.machineRPC('machine-1', 'steward', { action: 'advise', allowDeferred: true });

        const snap = clientPerfMonitor.getSnapshot('connected', 1);
        expect(snap.rpcCount60s).toBe(1);
        expect(snap.slowestRpc?.method).toBe('steward:get_state');
        expect(snap.longRpcCount60s).toBe(1);
        expect(snap.slowestLongRpc?.method).toBe('steward:advise');
        clientPerfMonitor.resetForTest();
    });
});
