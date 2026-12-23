import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiMachineClient } from './apiMachine';
import type { Machine, Metadata } from './types';
import type { ComponentObservation } from '@slopus/happy-wire';
import { decodeBase64, decrypt, encodeBase64, encrypt } from './encryption';
import { createProcessRunner } from '@/environment/processRunner';
import { createGitHubCliAdapter } from '@/environment/githubCliAdapter';
import { createPawsCliAdapter } from '@/environment/pawsCliAdapter';
import { createEgoBrowserAdapter } from '@/environment/egoBrowserAdapter';
import { createWranglerAdapter } from '@/environment/wranglerAdapter';
import { createCloudflaredAdapter } from '@/environment/cloudflaredAdapter';
import { createEnvironmentService } from '@/environment/environmentService';
import { registerEnvironmentHandlers } from '@/environment/registerEnvironmentHandlers';

const {
    mockIo,
    mockShouldReconnect,
    rpcHandlers,
    mockLoggerDebug,
} = vi.hoisted(() => ({
    mockIo: vi.fn(),
    mockShouldReconnect: vi.fn(() => true),
    rpcHandlers: new Map<string, (params: any) => any>(),
    mockLoggerDebug: vi.fn(),
}));

const motionHost = vi.hoisted(() => ({ handle: vi.fn(), dispose: vi.fn(), options: null as any }));
vi.mock('@/modules/motionWorkbench/machineHost', () => ({ createMotionMachineHost: (options: any) => {
    motionHost.options = options;
    return { handle: motionHost.handle, dispose: motionHost.dispose };
} }));

vi.mock('socket.io-client', () => ({
    io: mockIo
}));

vi.mock('@/configuration', () => ({
    configuration: {
        serverUrl: 'http://127.0.0.1:3005',
        currentCliVersion: 'test',
        happyHomeDir: '/tmp/happy-api-machine-test'
    }
}));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: mockLoggerDebug,
        debugLargeJson: vi.fn()
    }
}));

vi.mock('@/modules/common/registerCommonHandlers', () => ({
    registerCommonHandlers: vi.fn()
}));

vi.mock('@/environment/processRunner', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/environment/processRunner')>(),
    createProcessRunner: vi.fn(() => ({ run: vi.fn(async () => { throw new Error('No processes in machine RPC tests'); }) })),
}));

vi.mock('@/api/rpc/RpcHandlerManager', () => ({
    RpcHandlerManager: class {
        private readonly handlers = new Map<string, (params: any) => any>();
        private socket: any;

        constructor(private readonly config: { scopePrefix: string, encryptionKey: Uint8Array, encryptionVariant: Machine['encryptionVariant'] }) {}

        onSocketConnect = vi.fn((socket: any) => {
            this.socket = socket;
            for (const method of this.handlers.keys()) {
                socket.emit('rpc-register', { method });
            }
        });
        onSocketDisconnect = vi.fn(() => {
            this.socket = undefined;
        });
        handleRequest = vi.fn(async (request: { method: string, params: string }) => {
            const handler = this.handlers.get(request.method);
            if (!handler) throw new Error(`No handler for ${request.method}`);
            const params = decrypt(this.config.encryptionKey, this.config.encryptionVariant, decodeBase64(request.params));
            const result = await handler(params);
            return encodeBase64(encrypt(this.config.encryptionKey, this.config.encryptionVariant, result));
        });
        hasHandler = vi.fn((method: string) => this.handlers.has(`${this.config.scopePrefix}:${method}`));
        registerHandler = vi.fn((method: string, handler: (params: any) => any) => {
            const prefixedMethod = `${this.config.scopePrefix}:${method}`;
            this.handlers.set(prefixedMethod, handler);
            rpcHandlers.set(method, handler);
            this.socket?.emit('rpc-register', { method: prefixedMethod });
        });
        unregisterHandler = vi.fn((method: string) => {
            const prefixedMethod = `${this.config.scopePrefix}:${method}`;
            this.handlers.delete(prefixedMethod);
            rpcHandlers.delete(method);
            this.socket?.emit('rpc-unregister', { method: prefixedMethod });
        });
    }
}));

vi.mock('@/environment/githubCliAdapter', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/environment/githubCliAdapter')>();
    return {
        ...actual,
        createGitHubCliAdapter: vi.fn((deps: Parameters<typeof actual.createGitHubCliAdapter>[0]) => {
            let state: ComponentObservation = {
                componentId: 'github-cli', platform: 'darwin', architecture: 'arm64', support: 'supported',
                installed: true, installedVersion: '2.79.0', resolvedExecutable: '/opt/homebrew/bin/gh',
                source: { kind: 'homebrew', available: true, latestVersion: '2.80.0', ownership: 'verified' },
                capability: 'alignable', details: { kind: 'github-cli' },
                authentication: { provider: 'github.com', status: 'authenticated' }, inspectedAt: Date.now(),
            };
            return {
                id: 'github-cli',
                alignment: 'supported',
                inspect: async () => structuredClone(state),
                plan: actual.createGitHubCliAdapter(deps).plan,
                apply: async () => {
                    state = { ...state, installedVersion: '2.80.0' };
                    return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
                },
            };
        }),
    };
});

vi.mock('@/environment/pawsCliAdapter', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/environment/pawsCliAdapter')>();
    return { ...actual, createPawsCliAdapter: vi.fn(actual.createPawsCliAdapter) };
});

vi.mock('@/environment/egoBrowserAdapter', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/environment/egoBrowserAdapter')>();
    return { ...actual, createEgoBrowserAdapter: vi.fn(actual.createEgoBrowserAdapter) };
});

vi.mock('@/environment/wranglerAdapter', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/environment/wranglerAdapter')>();
    return { ...actual, createWranglerAdapter: vi.fn(actual.createWranglerAdapter) };
});

vi.mock('@/environment/cloudflaredAdapter', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/environment/cloudflaredAdapter')>();
    return { ...actual, createCloudflaredAdapter: vi.fn(actual.createCloudflaredAdapter) };
});

vi.mock('@/environment/environmentService', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/environment/environmentService')>();
    return { ...actual, createEnvironmentService: vi.fn(actual.createEnvironmentService) };
});

vi.mock('@/environment/registerEnvironmentHandlers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/environment/registerEnvironmentHandlers')>();
    return { ...actual, registerEnvironmentHandlers: vi.fn(actual.registerEnvironmentHandlers) };
});

vi.mock('@/utils/detectCLI', () => ({
    detectCLIAvailability: vi.fn(() => ({
        ask: true,
        claude: false,
        codex: false,
        gemini: false,
        opencode: false,
        openclaw: false
    }))
}));

vi.mock('@/resume/localHappyAgentAuth', () => ({
    detectResumeSupport: vi.fn(() => ({
        rpcAvailable: false,
        requiresSameMachine: false,
        requiresHappyAgentAuth: false,
        happyAgentAuthenticated: false
    }))
}));

vi.mock('@/utils/lidState', () => ({
    shouldReconnect: mockShouldReconnect
}));

type SocketHandler = (...args: any[]) => void;
type SocketHandlers = Record<string, SocketHandler[]>;

function makeMachine(): Machine {
    return {
        id: 'test-machine-id',
        metadata: {
            host: 'localhost',
            platform: 'darwin',
            happyCliVersion: 'test',
            homeDir: '/home/user',
            happyHomeDir: '/home/user/.happy',
            happyLibDir: '/home/user/.happy/lib',
            antigravityModelCatalog: 1,
            machineWorkspaceFiles: 1
        },
        metadataVersion: 0,
        daemonState: null,
        daemonStateVersion: 0,
        encryptionKey: new Uint8Array(32),
        encryptionVariant: 'legacy'
    };
}

describe('ApiMachineClient socket reconnection', () => {
    let socketHandlers: SocketHandlers;
    let managerHandlers: SocketHandlers;
    let mockSocket: any;

    const emitSocketEvent = (event: string, ...args: any[]) => {
        const handlers = socketHandlers[event] || [];
        handlers.forEach((handler) => handler(...args));
    };

    beforeEach(() => {
        vi.clearAllMocks();
        rpcHandlers.clear();
        mockShouldReconnect.mockReturnValue(true);
        socketHandlers = {};
        managerHandlers = {};
        mockSocket = {
            connected: false,
            connect: vi.fn(),
            on: vi.fn((event: string, handler: SocketHandler) => {
                if (!socketHandlers[event]) {
                    socketHandlers[event] = [];
                }
                socketHandlers[event].push(handler);
            }),
            off: vi.fn((event: string, handler: SocketHandler) => {socketHandlers[event]=(socketHandlers[event]||[]).filter(value=>value!==handler);}),
            emit: vi.fn(),
            emitWithAck: vi.fn(),
            timeout: vi.fn((ms: number) => ({
                emitWithAck: (...args: any[]) => new Promise((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error(`operation has timed out after ${ms}ms`)), ms);
                    Promise.resolve(mockSocket.emitWithAck(...args)).then(
                        (value) => { clearTimeout(timer); resolve(value); },
                        (err) => { clearTimeout(timer); reject(err); },
                    );
                }),
            })),
            close: vi.fn(),
            io: {
                on: vi.fn((event: string, handler: SocketHandler) => {
                    if (!managerHandlers[event]) managerHandlers[event] = [];
                    managerHandlers[event].push(handler);
                })
            }
        };

        mockIo.mockReturnValue(mockSocket);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('registers the machine motion transport before advertising its current connection epoch', async () => {
        const machine = makeMachine(), client = new ApiMachineClient('fake-token', machine);
        const spawn = vi.fn(), stop = vi.fn();
        const update = vi.spyOn(client, 'updateMachineMetadata').mockImplementation(async handler => { machine.metadata = handler(machine.metadata); });
        vi.spyOn(client, 'updateDaemonState').mockImplementation(async handler => { machine.daemonState = handler(machine.daemonState); });
        client.setRPCHandlers({ spawnSession: spawn, stopSession: stop, requestShutdown: vi.fn(),
            resolveMotionSession: vi.fn(), getMotionSessionAuthority: () => 'owned' });
        expect(machine.metadata.motionWorkbench).toBeUndefined();
        const input = { sessionId: 'old-running-worker', method: 'motionWorkbenchRegister', input: { projectPath: '/other/film', allowExternal: true } };
        motionHost.handle.mockResolvedValueOnce({ ok: true, value: { projectPath: '/other/film' } });
        expect(await rpcHandlers.get('motion-workbench')!(input)).toMatchObject({ ok: true });
        expect(motionHost.handle).toHaveBeenCalledWith(input);
        client.connect(); mockSocket.connected = true; emitSocketEvent('connect');
        try {
            await vi.waitFor(() => expect(machine.metadata.motionWorkbench).toEqual({ version: 1, daemonStartedAt: machine.daemonState?.startedAt }));
            const registration = mockSocket.emit.mock.calls.findIndex(([event, body]: any[]) => event === 'rpc-register' && body.method.endsWith(':motion-workbench'));
            expect(registration).toBeGreaterThanOrEqual(0);
            expect(mockSocket.emit.mock.invocationCallOrder[registration]).toBeLessThan(update.mock.invocationCallOrder[0]);
            expect(spawn).not.toHaveBeenCalled(); expect(stop).not.toHaveBeenCalled();
        } finally { client.shutdown(); }
        expect(motionHost.dispose).toHaveBeenCalledOnce();
    });

    it('keeps motion notices bounded and stops publishing after its host is disposed', async () => {
        const machine = makeMachine(), client = new ApiMachineClient('fake-token', machine);
        machine.daemonState = { status: 'running', startedAt: 1, goalProjectRevision: 'preserve' };
        vi.spyOn(client, 'updateMachineMetadata').mockImplementation(async handler => { machine.metadata = handler(machine.metadata); });
        const updates = vi.spyOn(client, 'updateDaemonState').mockImplementation(async handler => { machine.daemonState = handler(machine.daemonState); });
        client.connect(); mockSocket.connected = true;
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            resolveMotionSession: vi.fn(), getMotionSessionAuthority: () => 'owned' });
        const change = motionHost.options.onChange;
        for (let index = 0; index < 35; index++) await change({ sessionId: 'old-running-worker',
            bindingId: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), sequence: 1 });
        expect(machine.daemonState.motionWorkbenchChanges).toHaveLength(32);
        expect(machine.daemonState.goalProjectRevision).toBe('preserve');
        const last = machine.daemonState.motionWorkbenchChanges!.at(-1)!;
        await change({ ...last, sequence: 2 });
        expect(machine.daemonState.motionWorkbenchChanges).toHaveLength(32);
        expect(machine.daemonState.motionWorkbenchChanges!.at(-1)?.sequence).toBe(2);
        const count = updates.mock.calls.length;
        client.shutdown(); await change({ ...last, sequence: 3 });
        expect(updates).toHaveBeenCalledTimes(count);
    });

    it('does not retain a persisted motion capability without installed handlers', async () => {
        const machine = makeMachine(), client = new ApiMachineClient('fake-token', machine);
        machine.metadata.motionWorkbench = { version: 1, daemonStartedAt: 1 };
        vi.spyOn(client, 'updateMachineMetadata').mockImplementation(async handler => { machine.metadata = handler(machine.metadata); });
        vi.spyOn(client, 'updateDaemonState').mockImplementation(async handler => { machine.daemonState = handler(machine.daemonState); });
        client.connect(); mockSocket.connected = true; emitSocketEvent('connect');
        try { await vi.waitFor(() => expect(machine.metadata.motionWorkbench).toBeUndefined()); }
        finally { client.shutdown(); }
        expect(rpcHandlers.has('motion-workbench')).toBe(false);
    });

    it('publishes an installed Antigravity catalog on connect and preserves concurrent machine edits', async () => {
        vi.useFakeTimers();
        const machine = makeMachine();
        delete machine.metadata.antigravityModelCatalog;
        const saved = { ...machine.metadata, displayName: 'My Mac', tailscaleDirect: 1 as const };
        machine.metadata = saved;
        machine.metadataVersion = 7;
        const concurrent = { ...saved, displayName: 'Renamed in App', homeDir: '/updated/home' };
        const sent: Array<{ expectedVersion: number; metadata: unknown }> = [];
        mockSocket.emitWithAck.mockImplementation(
            async (event: string, payload: { expectedVersion: number; metadata: string }) => {
                expect(event).toBe('machine-update-metadata');
                expect(
                    mockSocket.emit.mock.calls.some(
                        ([name, value]: [string, { method?: string }]) =>
                            name === 'rpc-register' && value.method === 'test-machine-id:antigravity-model-catalog',
                    ),
                ).toBe(true);
                sent.push({
                    expectedVersion: payload.expectedVersion,
                    metadata: decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(payload.metadata)),
                });
                return sent.length === 1
                    ? {
                          result: 'version-mismatch',
                          version: 8,
                          metadata: encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, concurrent)),
                      }
                    : { result: 'success', version: 9, metadata: payload.metadata };
            },
        );
        const client = new ApiMachineClient('fake-token', machine);
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            emitSocketEvent('connect');
            expect(sent).toEqual([{ expectedVersion: 7, metadata: { ...saved, antigravityModelCatalog: 1 } }]);
            await vi.advanceTimersByTimeAsync(1000);
            expect(sent).toEqual([
                { expectedVersion: 7, metadata: { ...saved, antigravityModelCatalog: 1 } },
                { expectedVersion: 8, metadata: { ...concurrent, antigravityModelCatalog: 1 } },
            ]);
            expect(machine.metadata).toEqual({ ...concurrent, antigravityModelCatalog: 1 });
            expect(machine.metadataVersion).toBe(9);
            emitSocketEvent('connect');
            expect(sent).toHaveLength(2);
        } finally {
            client.shutdown();
        }
    });

    it('does not advertise the Antigravity catalog without its installed machine handler', () => {
        const machine = makeMachine();
        delete machine.metadata.antigravityModelCatalog;
        const client = new ApiMachineClient('fake-token', machine);
        (client as any).rpcHandlerManager.unregisterHandler('antigravity-model-catalog');
        const update = vi.spyOn(client, 'updateMachineMetadata');
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            emitSocketEvent('connect');
            expect(update).not.toHaveBeenCalled();
            expect(machine.metadata.antigravityModelCatalog).toBeUndefined();
        } finally {
            client.shutdown();
        }
    });

    it('advertises machineWorkspaceFiles on connect for existing machines after registering workspace RPCs', () => {
        const machine = makeMachine();
        delete machine.metadata.machineWorkspaceFiles;
        const saved = { ...machine.metadata, displayName: 'Existing Mac' };
        machine.metadata = saved;
        machine.metadataVersion = 4;
        const sent: Array<{ expectedVersion: number; metadata: unknown }> = [];
        mockSocket.emitWithAck.mockImplementation(
            async (event: string, payload: { expectedVersion: number; metadata: string }) => {
                expect(event).toBe('machine-update-metadata');
                for (const method of [
                    'machineWorkspaceReadFile',
                    'machineWorkspaceListDirectory',
                    'machineWorkspaceWriteFile',
                    'machineRipgrep',
                ]) {
                    expect(
                        mockSocket.emit.mock.calls.some(
                            ([name, value]: [string, { method?: string }]) =>
                                name === 'rpc-register' && value.method === `test-machine-id:${method}`,
                        ),
                    ).toBe(true);
                }
                sent.push({
                    expectedVersion: payload.expectedVersion,
                    metadata: decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(payload.metadata)),
                });
                return { result: 'success', version: 5, metadata: payload.metadata };
            },
        );
        const client = new ApiMachineClient('fake-token', machine);
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            emitSocketEvent('connect');
            expect(sent).toEqual([{ expectedVersion: 4, metadata: { ...saved, machineWorkspaceFiles: 1 } }]);
        } finally {
            client.shutdown();
        }
    });

    it('does not advertise machineWorkspaceFiles without all workspace handlers installed', () => {
        const machine = makeMachine();
        delete machine.metadata.machineWorkspaceFiles;
        const client = new ApiMachineClient('fake-token', machine);
        (client as any).rpcHandlerManager.unregisterHandler('machineRipgrep');
        const update = vi.spyOn(client, 'updateMachineMetadata');
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            emitSocketEvent('connect');
            expect(update).not.toHaveBeenCalled();
            expect(machine.metadata.machineWorkspaceFiles).toBeUndefined();
        } finally {
            client.shutdown();
        }
    });

    it('advertises delegation only after its handler is installed on an existing machine', async () => {
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        const update = vi.spyOn(client, 'updateMachineMetadata').mockImplementation(async handler => {
            machine.metadata = handler(machine.metadata);
        });
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            emitSocketEvent('connect');
            expect(update).not.toHaveBeenCalled();
            mockSocket.connected = true;
            const delegation = vi.fn(async () => ({ success: true, roles: [] }));
            const delegationConnected = vi.fn();
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), delegation, delegationConnected });
            expect(machine.metadata?.delegation).toBe(1);
            expect(delegationConnected).toHaveBeenCalledTimes(1);
            expect(machine.metadata?.host).toBe('localhost');
            expect(await rpcHandlers.get('delegation')?.({ action: 'roles-list', parentSessionId: 'parent' })).toEqual({ success: true, roles: [] });
            expect(delegation).toHaveBeenCalledExactlyOnceWith({ action: 'roles-list', parentSessionId: 'parent' });
            expect(() => rpcHandlers.get('delegation')?.({ action: 'read', parentSessionId: 'parent' })).toThrow();
            const writes = update.mock.calls.length;
            emitSocketEvent('connect');
            expect(update).toHaveBeenCalledTimes(writes);
        } finally { client.shutdown(); }
    });

    it('installs machine role CRUD independently of a live parent and advertises its separate capability', async () => {
        const machine = makeMachine(), client = new ApiMachineClient('fake-token', machine);
        const update = vi.spyOn(client, 'updateMachineMetadata').mockImplementation(async handler => { machine.metadata = handler(machine.metadata); });
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            emitSocketEvent('connect'); expect(machine.metadata?.delegationRoles).toBeUndefined();
            mockSocket.connected = true;
            const delegationRoles = vi.fn(async () => ({ success: true, roles: [] }));
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), delegationRoles });
            expect(machine.metadata?.delegationRoles).toBe(1); expect(machine.metadata?.delegation).toBeUndefined();
            expect(await rpcHandlers.get('delegation-roles')!({ action: 'list' })).toEqual({ success: true, roles: [] });
            expect(delegationRoles).toHaveBeenCalledExactlyOnceWith({ action: 'list' });
            expect(() => rpcHandlers.get('delegation-roles')!({ action: 'list', parentSessionId: 'spoof' })).toThrow();
            const writes = update.mock.calls.length; emitSocketEvent('connect'); expect(update).toHaveBeenCalledTimes(writes);
        } finally { client.shutdown(); }
    });

    it('advertises steward capability and validates steward machine RPC payloads', async () => {
        const machine = makeMachine(), client = new ApiMachineClient('fake-token', machine);
        vi.spyOn(client, 'updateMachineMetadata').mockImplementation(async handler => { machine.metadata = handler(machine.metadata); });
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            mockSocket.connected = true;
            const steward = vi.fn(async () => ({ success: true as const, cancelled: true }));
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), steward });
            expect(machine.metadata?.steward).toBe(1);
            expect(await rpcHandlers.get('steward')!({ action: 'cancel', sessionId: 'sess-1' })).toEqual({ success: true, cancelled: true });
            expect(steward).toHaveBeenCalledExactlyOnceWith({ action: 'cancel', sessionId: 'sess-1' });
            expect(await rpcHandlers.get('steward')!({ action: 'unknown-action' })).toEqual({
                success: false,
                error: 'Invalid steward request',
                errorCode: 'invalid-request',
            });
            // Withdrawing steward handler clears capability advertisement symmetrically (P2-13)
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn() });
            expect(machine.metadata?.steward).toBeUndefined();
        } finally { client.shutdown(); }
    });

    it.each(['legacy', 'dataKey'] as const)('uses the existing relay with %s encryption and rejects unconfirmed worker replies', async variant => {
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        const encryption = { encryptionKey: new Uint8Array(32).fill(7), encryptionVariant: variant };
        client.connect();
        mockSocket.connected = true;
        mockSocket.timeout = vi.fn(() => mockSocket);
        mockSocket.emitWithAck.mockResolvedValue({ ok: true, result: encodeBase64(encrypt(encryption.encryptionKey, variant, { model: 'observed' })) });
        try {
            expect(await client.callSessionRpc('child', encryption, 'delegation-prepare', { model: 'observed' }, 90_000)).toEqual({ model: 'observed' });
            const [event, payload] = mockSocket.emitWithAck.mock.calls[0];
            expect(event).toBe('rpc-call');
            expect(payload.method).toBe('child:delegation-prepare');
            expect(decrypt(encryption.encryptionKey, variant, decodeBase64(payload.params))).toEqual({ model: 'observed' });
            expect(mockSocket.timeout).toHaveBeenCalledWith(90_000);
            mockSocket.emitWithAck.mockResolvedValue({ ok: false, error: 'worker disconnected' });
            await expect(client.callSessionRpc('child', encryption, 'delegation-prepare', {})).rejects.toThrow('worker disconnected');
            mockSocket.emitWithAck.mockResolvedValue({ ok: true, result: encodeBase64(encrypt(encryption.encryptionKey, variant, { error: 'invalid native model' })) });
            await expect(client.callSessionRpc('child', encryption, 'delegation-prepare', {})).rejects.toThrow('invalid native model');
        } finally { client.shutdown(); }
    });

    it.each(['legacy', 'dataKey'] as const)('CAS-writes session metadata once with %s session encryption and a matching next-version receipt', async variant => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect(); mockSocket.connected = true; mockSocket.timeout = vi.fn(() => mockSocket);
        const encryption = { encryptionKey: new Uint8Array(32).fill(11), encryptionVariant: variant };
        const metadata = { path: '/scope', host: 'test-host', lifecycleState: 'archived', delegatedTask: { taskId: 'task', parentSessionId: 'parent' } } as Metadata;
        mockSocket.emitWithAck.mockImplementation(async (event: string, request: any) => {
            expect(event).toBe('update-metadata');
            expect(request.sid).toBe('owned-child'); expect(request.expectedVersion).toBe(7);
            expect(typeof request.metadata).toBe('string');
            expect(decrypt(encryption.encryptionKey, variant, decodeBase64(request.metadata))).toEqual(metadata);
            return { result: 'success', version: 8, metadata: request.metadata };
        });
        try {
            expect(typeof (client as any).compareAndSetSessionMetadata).toBe('function');
            await (client as any).compareAndSetSessionMetadata('owned-child', encryption, 7, metadata);
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
            expect(mockSocket.timeout).toHaveBeenCalledExactlyOnceWith(10_000);
        } finally { client.shutdown(); }
    });

    it.each(['error', 'version-mismatch', 'stale-version', 'future-version', 'wrong-ciphertext', 'missing-ciphertext', 'missing-reply', 'timeout'])(
        'rejects a %s session metadata CAS receipt without retrying', async condition => {
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.connect(); mockSocket.connected = true; mockSocket.timeout = vi.fn(() => mockSocket);
            const encryption = { encryptionKey: new Uint8Array(32).fill(11), encryptionVariant: 'legacy' as const };
            mockSocket.emitWithAck.mockImplementation(async (_event: string, request: any) => {
                if (condition === 'timeout') throw new Error('operation timed out');
                if (condition === 'missing-reply') return null;
                return { result: condition === 'error' || condition === 'version-mismatch' ? condition : 'success',
                    version: condition === 'stale-version' ? 7 : condition === 'future-version' ? 9 : 8,
                    metadata: condition === 'wrong-ciphertext' ? encodeBase64(encrypt(encryption.encryptionKey, 'legacy', { lifecycleState: 'running' }))
                        : condition === 'missing-ciphertext' ? undefined : request.metadata };
            });
            try {
                expect(typeof (client as any).compareAndSetSessionMetadata).toBe('function');
                await expect((client as any).compareAndSetSessionMetadata('owned-child', encryption, 7, { path: '/scope', host: 'test-host', lifecycleState: 'archived' })).rejects.toThrow();
                expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
            } finally { client.shutdown(); }
        });

    it('refuses session metadata CAS while disconnected without emitting a mutation', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine()); client.connect();
        try {
            expect(typeof (client as any).compareAndSetSessionMetadata).toBe('function');
            await expect((client as any).compareAndSetSessionMetadata('child', { encryptionKey: new Uint8Array(32), encryptionVariant: 'legacy' }, 1,
                { path: '/scope', host: 'test-host', lifecycleState: 'archived' })).rejects.toThrow('disconnected');
            expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
        } finally { client.shutdown(); }
    });

    it('advertises scheduling on an existing machine immediately and preserves concurrent metadata edits', async () => {
        vi.useFakeTimers();
        const machine = makeMachine();
        const saved = { ...machine.metadata, displayName: 'My Mac', tailscaleDirect: 1 as const };
        machine.metadata = saved;
        machine.metadataVersion = 7;
        const concurrent = { ...saved, displayName: 'Renamed in App', homeDir: '/updated/home' };
        const sent: Array<{ expectedVersion: number; metadata: unknown }> = [];
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: { expectedVersion: number; metadata: string }) => {
            expect(event).toBe('machine-update-metadata');
            sent.push({ expectedVersion: payload.expectedVersion, metadata: decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(payload.metadata)) });
            return sent.length === 1
                ? { result: 'version-mismatch', version: 8, metadata: encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, concurrent)) }
                : { result: 'success', version: 9, metadata: payload.metadata };
        });
        const client = new ApiMachineClient('fake-token', machine);
        const runner = { wake: vi.fn().mockResolvedValue(undefined), stop: vi.fn() };
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.setScheduledTaskRunner(runner);
        client.connect();
        try {
            emitSocketEvent('connect');
            expect(sent).toEqual([{ expectedVersion: 7, metadata: { ...saved, scheduledTasks: 1, scheduledTasksGenericWebhook: 1, scheduledTasksAntigravity: 1 } }]);
            await vi.advanceTimersByTimeAsync(1000);
            expect(sent).toEqual([
                { expectedVersion: 7, metadata: { ...saved, scheduledTasks: 1, scheduledTasksGenericWebhook: 1, scheduledTasksAntigravity: 1 } },
                { expectedVersion: 8, metadata: { ...concurrent, scheduledTasks: 1, scheduledTasksGenericWebhook: 1, scheduledTasksAntigravity: 1 } },
            ]);
            expect(machine.metadata).toEqual({ ...concurrent, scheduledTasks: 1, scheduledTasksGenericWebhook: 1, scheduledTasksAntigravity: 1 });
            expect(machine.metadataVersion).toBe(9);
            emitSocketEvent('connect');
            expect(sent).toHaveLength(2);
        } finally {
            client.shutdown();
        }
    });

    it('does not advertise scheduling without an installed runner', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const update = vi.spyOn(client, 'updateMachineMetadata');
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            emitSocketEvent('connect');
            expect(update).not.toHaveBeenCalled();
        } finally {
            client.shutdown();
        }
    });

    it('advertises the canvas for the connection after confirming its daemon state', async () => {
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        const update = vi.spyOn(client, 'updateMachineMetadata').mockImplementation(async handler => {
            machine.metadata = handler(machine.metadata);
        });
        let confirmDaemonState: (() => void) | undefined;
        vi.spyOn(client, 'updateDaemonState').mockImplementation(handler => new Promise(resolve => {
            confirmDaemonState = () => {
                machine.daemonState = handler(machine.daemonState);
                resolve();
            };
        }));
        client.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            projectGoals: { history: vi.fn(), send: vi.fn() },
        });
        client.connect();
        mockSocket.connected = true;
        try {
            emitSocketEvent('connect');
            expect(rpcHandlers.has('goalProjectCanvasGet')).toBe(true);
            expect(rpcHandlers.has('goalProjectCanvasPutPreviewReceipt')).toBe(true);
            expect(update).not.toHaveBeenCalled();
            confirmDaemonState!();
            await vi.waitFor(() => expect(machine.metadata.projectCanvas).toEqual({
                version: 1, daemonStartedAt: machine.daemonState?.startedAt, previewReceipts: true,
            }));
            expect(machine.metadata.host).toBe('localhost');
        } finally {
            client.shutdown();
        }
    });

    it('removes work-wake subscriptions on reconnect, disconnect and shutdown', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        emitSocketEvent('connect');
        expect(socketHandlers.ephemeral).toHaveLength(1);
        emitSocketEvent('connect');
        expect(socketHandlers.ephemeral).toHaveLength(1);
        emitSocketEvent('disconnect', 'test');
        expect(socketHandlers.ephemeral).toHaveLength(0);
        emitSocketEvent('connect');
        expect(socketHandlers.ephemeral).toHaveLength(1);
        client.shutdown();
        expect(socketHandlers.ephemeral).toHaveLength(0);
    });

    it('retries after initial socket connection error', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();

        expect(mockIo).toHaveBeenCalledWith('ws://127.0.0.1:3005', expect.objectContaining({
            reconnection: false
        }));
        expect(mockSocket.connect).not.toHaveBeenCalled();

        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));

        await vi.advanceTimersByTimeAsync(1000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(3000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(2);

        client.shutdown();
    });

    it('retains daemon-issued environment previews across socket reconnects', async () => {
        vi.useFakeTimers();
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();

        const callRpc = (method: string, raw: unknown): Promise<any> => new Promise((resolve) => {
            emitSocketEvent('rpc-request', {
                method: `${machine.id}:${method}`,
                params: encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, raw)),
            }, (response: string) => resolve(decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(response))));
        });

        try {
            mockSocket.connected = true;
            emitSocketEvent('connect');
            expect(mockSocket.emit.mock.calls.filter(([event, payload]: [string, { method?: string }]) => event === 'rpc-register' && payload.method?.startsWith('test-machine-id:environment-'))).toEqual([
                ['rpc-register', { method: 'test-machine-id:environment-inspect' }],
                ['rpc-register', { method: 'test-machine-id:environment-inspect-v2' }],
                ['rpc-register', { method: 'test-machine-id:environment-apply' }],
            ]);
            const desired = { componentId: 'github-cli', targetVersion: '2.80.0' };
            const preview = await callRpc('environment-inspect', { componentIds: ['github-cli'], desired });
            expect(preview.plans[0].action).toBe('upgrade');
            const approvedAt = Date.now();

            mockSocket.connected = false;
            emitSocketEvent('disconnect', 'transport close');
            await vi.advanceTimersByTimeAsync(1000);
            expect(mockSocket.connect).toHaveBeenCalledOnce();
            mockSocket.connected = true;
            emitSocketEvent('connect');

            const response = await callRpc('environment-apply', { desired, plan: preview.plans[0], approvedAt });
            expect(response.result).toMatchObject({
                status: 'succeeded', changed: true, after: { installedVersion: '2.80.0' },
            });
            expect(mockSocket.emit.mock.calls.filter(([event, payload]: [string, { method?: string }]) => event === 'rpc-register' && payload.method?.startsWith('test-machine-id:environment-'))).toHaveLength(6);
            expect(registerEnvironmentHandlers).toHaveBeenCalledOnce();
            const registration = vi.mocked(registerEnvironmentHandlers).mock.calls[0]!;
            expect(typeof registration[0].registerHandler).toBe('function');
            // Chai treats an object's inspect() as a formatter; compare identity without formatting the service.
            expect(registration[1] === vi.mocked(createEnvironmentService).mock.results[0]?.value).toBe(true);
            expect(createEnvironmentService).toHaveBeenCalledOnce();
            expect(createProcessRunner).toHaveBeenCalledOnce();
            expect(createGitHubCliAdapter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                runner: vi.mocked(createProcessRunner).mock.results[0]?.value,
                env: process.env, platform: process.platform, architecture: process.arch,
                resolveExecutable: expect.any(Function), resolveRealpath: expect.any(Function), now: expect.any(Function),
            }));
            expect(vi.mocked(createEnvironmentService).mock.calls[0]?.[0].map((adapter) => adapter.id)).toEqual([
                'github-cli', 'paws-cli', 'ego-browser', 'cloudflare-wrangler', 'cloudflared',
            ]);
            expect(createPawsCliAdapter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                runner: vi.mocked(createProcessRunner).mock.results[0]?.value,
                env: process.env, platform: process.platform, architecture: process.arch,
                resolveExecutable: expect.any(Function), resolveRealpath: expect.any(Function), now: expect.any(Function),
            }));
            expect(createEgoBrowserAdapter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                runner: vi.mocked(createProcessRunner).mock.results[0]?.value,
                env: process.env, homeDirectory: expect.any(String), platform: process.platform,
                architecture: process.arch, resolveExecutable: expect.any(Function),
                readPlistValue: expect.any(Function), now: expect.any(Function),
            }));
            expect(createWranglerAdapter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                runner: vi.mocked(createProcessRunner).mock.results[0]?.value,
                env: process.env, platform: process.platform, architecture: process.arch,
                resolveExecutable: expect.any(Function), now: expect.any(Function),
            }));
            expect(createCloudflaredAdapter).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                runner: vi.mocked(createProcessRunner).mock.results[0]?.value,
                env: process.env, homeDirectory: expect.any(String), platform: process.platform,
                architecture: process.arch, resolveExecutable: expect.any(Function),
                pathExists: expect.any(Function), now: expect.any(Function),
            }));
        } finally {
            client.shutdown();
        }
    });

    it.each(['low', 'persistent'])('propagates a startup trace into the daemon spawn without logging sensitive params (effort=%s)', async (effort) => {
        const spawnSession = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'session-1' });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers({
            spawnSession,
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
        });

        const handler = rpcHandlers.get('spawn-happy-session');
        expect(handler).toBeDefined();
        await handler?.({
            directory: '/private/project',
            agent: 'codex',
            traceId: '00000000-0000-4000-8000-000000000001',
            token: 'token-canary',
            codexSessionGrant: 'grant-canary',
            model: 'gpt-5.6-luna',
            effort,
            prompt: 'prompt-canary',
        });

        expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            directory: '/private/project',
            agent: 'codex',
            traceId: '00000000-0000-4000-8000-000000000001',
            machineId: 'test-machine-id',
            codexSessionGrant: 'grant-canary',
            model: 'gpt-5.6-luna',
            effort,
        }));
        expect(JSON.stringify(mockLoggerDebug.mock.calls)).not.toContain('canary');
    });

    it('exposes a machine RPC that refreshes Codex usage on demand', async () => {
        const refreshCodexUsage = vi.fn().mockResolvedValue(undefined);
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
            refreshCodexUsage,
        });

        const handler = rpcHandlers.get('refresh-codex-usage');
        expect(handler).toBeDefined();
        await expect(handler?.({})).resolves.toEqual({ type: 'success' });
        expect(refreshCodexUsage).toHaveBeenCalledTimes(1);
    });

    it('accepts only an opaque grant for an explicitly requested account quota probe', async () => {
        const refreshCodexAccountQuota = vi.fn().mockResolvedValue({ type: 'success', accepted: true });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), refreshCodexAccountQuota });
        const handler = rpcHandlers.get('refresh-codex-account-quota');
        await expect(handler?.({ grant: 'a'.repeat(43) })).resolves.toEqual({ type: 'success', accepted: true });
        await expect(handler?.({ grant: 'not-a-grant' })).rejects.toThrow(/valid Codex quota probe grant/i);
        expect(refreshCodexAccountQuota).toHaveBeenCalledWith('a'.repeat(43));
    });

    it('registers codex-model-catalog RPC handler when provided', async () => {
        const readCodexModelCatalog = vi.fn().mockResolvedValue({
            source: 'codex-native',
            observedAt: 1,
            models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3-Astra' }],
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), readCodexModelCatalog });
        const handler = rpcHandlers.get('codex-model-catalog');
        expect(handler).toBeDefined();
        await expect(handler?.({ directory: '/repo' })).resolves.toMatchObject({ source: 'codex-native' });
        expect(readCodexModelCatalog).toHaveBeenCalledWith({ directory: '/repo' });
    });

    it('uses the ordinary startup RPC for a fresh explicit Magpie launch', async () => {
        const spawnSession = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'magpie-session' });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers({ spawnSession, stopSession: vi.fn(), requestShutdown: vi.fn() });
        const handler = rpcHandlers.get('spawn-happy-session')!;
        const params = { directory: '/repo', agent: 'codex', model: { connection: 'magpie', id: 'openrouter/google/gemini' } };

        await expect(handler({ ...params, codexSessionGrant: 'bound-grant' })).rejects.toThrow(/fresh native Codex/);
        await expect(handler({ ...params, model: { connection: 'magpie' } })).rejects.toThrow(/fresh native Codex/);
        expect(spawnSession).not.toHaveBeenCalled();
        await expect(handler(params)).resolves.toEqual({ type: 'success', sessionId: 'magpie-session' });
        expect(spawnSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            magpieModel: 'openrouter/google/gemini', model: undefined, codexSessionGrant: undefined,
        }));
    });

    it('deduplicates retried spawn-happy-session calls by launchRequestId across daemon restarts and rejects mismatched config (R2-P1-1, R3-P1-2)', async () => {
        const { rm } = await import('node:fs/promises');
        await rm('/tmp/happy-api-machine-test/daemon-spawn-launch-dedupe', { recursive: true, force: true });
        try {
            const spawnSession = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'side-dedup-1' });
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.setRPCHandlers({ spawnSession, stopSession: vi.fn(), requestShutdown: vi.fn() });
            const handler = rpcHandlers.get('spawn-happy-session')!;
            const baseParams = { directory: '/repo', agent: 'codex', launchRequestId: 'launch-req-1' };

            await expect(handler(baseParams)).resolves.toEqual({ type: 'success', sessionId: 'side-dedup-1' });
            // Retry after lost response returns the exact same sessionId without spawning again
            await expect(handler(baseParams)).resolves.toEqual({ type: 'success', sessionId: 'side-dedup-1' });
            expect(spawnSession).toHaveBeenCalledTimes(1);

            // Retrying the same launchRequestId with a different agent must fail closed
            await expect(handler({ ...baseParams, agent: 'claude' })).resolves.toEqual({
                type: 'error',
                errorMessage: 'Launch request configuration mismatch',
            });
            expect(spawnSession).toHaveBeenCalledTimes(1);

            // Simulate a full daemon restart: fresh ApiMachineClient MUST recover dedupe from disk (R3-P1-2)
            client.shutdown();
            const restartedSpawn = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'must-not-spawn' });
            const restarted = new ApiMachineClient('fake-token', makeMachine());
            restarted.setRPCHandlers({ spawnSession: restartedSpawn, stopSession: vi.fn(), requestShutdown: vi.fn() });
            const restartedHandler = rpcHandlers.get('spawn-happy-session')!;
            await expect(restartedHandler(baseParams)).resolves.toEqual({ type: 'success', sessionId: 'side-dedup-1' });
            expect(restartedSpawn).not.toHaveBeenCalled();
            await expect(restartedHandler({ ...baseParams, agent: 'claude' })).resolves.toEqual({
                type: 'error',
                errorMessage: 'Launch request configuration mismatch',
            });
            restarted.shutdown();
        } finally {
            await rm('/tmp/happy-api-machine-test/daemon-spawn-launch-dedupe', { recursive: true, force: true });
        }
    });

    it('does not log an absolute directory when approval is required', async () => {
        const spawnSession = vi.fn().mockResolvedValue({
            type: 'requestToApproveDirectoryCreation',
            directory: '/private/approval-directory-canary',
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers({ spawnSession, stopSession: vi.fn(), requestShutdown: vi.fn() });

        await rpcHandlers.get('spawn-happy-session')?.({
            directory: '/private/approval-directory-canary',
            agent: 'codex',
        });

        expect(JSON.stringify(mockLoggerDebug.mock.calls)).not.toContain('approval-directory-canary');
    });

    it('does not include raw socket error values in logs', () => {
        vi.useFakeTimers();
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();

        emitSocketEvent('connect_error', new Error('connect-secret-canary'));
        managerHandlers.error?.forEach((handler) => handler(new Error('socket-secret-canary')));

        expect(JSON.stringify(mockLoggerDebug.mock.calls)).not.toContain('secret-canary');
        client.shutdown();
    });

    it('terminates updateDaemonState cleanly on timeout without leaking background retries', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        mockSocket.connected = true;
        // Simulate a lost ACK that never settles.
        mockSocket.emitWithAck.mockImplementation(() => new Promise(() => {}));

        const updater = vi.fn((state) => ({
            status: 'running' as const,
            ...(state ?? {}),
            startedAt: 1,
        }));

        await expect(client.updateDaemonState(updater, { timeoutMs: 60 })).rejects.toThrow(/timed out/i);
        const callsAtTimeout = updater.mock.calls.length;
        expect(callsAtTimeout).toBeGreaterThanOrEqual(1);

        // Wait longer than the retry delay to prove no background backoff loop keeps firing.
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(updater.mock.calls.length).toBe(callsAtTimeout);
        client.shutdown();
    });

    it('rejects updateDaemonState immediately on explicit server { result: "error" } instead of treating it as ACK', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        mockSocket.connected = true;
        mockSocket.emitWithAck.mockResolvedValueOnce({ result: 'error', error: 'quota write rejected' });

        const updater = vi.fn((state) => ({
            status: 'running' as const,
            ...(state ?? {}),
            startedAt: 1,
        }));

        await expect(client.updateDaemonState(updater, { timeoutMs: 2_000 })).rejects.toThrow(/rejected/i);
        expect(updater).toHaveBeenCalledTimes(1);

        // Unbounded default path (e.g. daemon shutdown) must NOT loop forever on `{ result: 'error' }`.
        mockSocket.emitWithAck.mockResolvedValueOnce({ result: 'error', error: 'shutting down rejected' });
        await expect(client.updateDaemonState(updater)).resolves.toBeUndefined();
        expect(updater).toHaveBeenCalledTimes(2);
        client.shutdown();
    });

    it('clears stale persisted crossAgentContinuation capability on connect', async () => {
        const machine = makeMachine();
        const saved = { ...machine.metadata, displayName: 'My Mac', crossAgentContinuation: 1 as const };
        machine.metadata = saved;
        machine.metadataVersion = 4;
        const sent: Array<{ expectedVersion: number; metadata: unknown }> = [];
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: { expectedVersion: number; metadata: string }) => {
            expect(event).toBe('machine-update-metadata');
            sent.push({
                expectedVersion: payload.expectedVersion,
                metadata: decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(payload.metadata)),
            });
            return { result: 'success', version: 5, metadata: payload.metadata };
        });
        const client = new ApiMachineClient('fake-token', machine);
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.connect();
        try {
            emitSocketEvent('connect');
            await vi.waitFor(() => expect(sent).toHaveLength(1));
            expect(sent[0].expectedVersion).toBe(4);
            expect(sent[0].metadata).toMatchObject({ displayName: 'My Mac' });
            expect(sent[0].metadata).not.toHaveProperty('crossAgentContinuation');
            expect(machine.metadata).not.toHaveProperty('crossAgentContinuation');
        } finally {
            client.shutdown();
        }
    });

    it('registers stewardBotSkillCatalog RPC and advertises stewardBotSkillIsolation capability when stewardBots are wired', async () => {
        const machine = makeMachine();
        machine.metadataVersion = 2;
        const sent: Array<{ metadata: Record<string, unknown> }> = [];
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: { expectedVersion: number; metadata: string }) => {
            if (event === 'machine-update-metadata') {
                sent.push({
                    metadata: decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(payload.metadata)) as Record<string, unknown>,
                });
                return { result: 'success', version: 3, metadata: payload.metadata };
            }
            return { result: 'success' };
        });
        const skillCatalog = vi.fn(async () => ({ success: true as const, skills: [], totalSkills: 0 }));
        const client = new ApiMachineClient('fake-token', machine);
        vi.spyOn(client, 'updateDaemonState').mockResolvedValue(undefined);
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
            stewardBots: {
                botsRoot: '/tmp/bots',
                list: vi.fn(),
                create: vi.fn(),
                delete: vi.fn(),
                configRead: vi.fn(),
                configWrite: vi.fn(),
                launch: vi.fn(),
                skillCatalog,
                threadContextRead: vi.fn(),
                threadContextWrite: vi.fn(),
                authorizeBotScope: vi.fn(),
                resolveDelegatableBot: vi.fn(),
                listDelegatableBots: vi.fn(),
            },
        });
        client.connect();
        try {
            emitSocketEvent('connect');
            await vi.waitFor(() => expect(sent).toHaveLength(1));
            expect(sent[0].metadata).toMatchObject({
                stewardBots: 1,
                stewardBotSkillIsolation: 1,
            });
            const handler = rpcHandlers.get('stewardBotSkillCatalog');
            expect(handler).toBeTypeOf('function');
            await expect(handler!({})).resolves.toEqual({ success: true, skills: [], totalSkills: 0 });
            expect(skillCatalog).toHaveBeenCalledTimes(1);
        } finally {
            client.shutdown();
        }
    });
});
