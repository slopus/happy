import nacl from 'tweetnacl';
import { applySimulatorLaunch, simulatorLaunch } from '@/sandbox/iosSimulator';
import { buildSpawnRequestEnvironment } from '@/daemon/sessionEnv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOMATION_PROTOCOL_VERSION, RPC_BINDING_CAPABILITY, SEALED_SPAWN_ENV_CAPABILITY, TERMINAL_BINDING_CAPABILITY, VIEWER_CHANNEL_CAPABILITY, WORKSPACE_SYNC_CAPABILITY, WORKTREE_OPS_CAPABILITY, bindRpcRequest, terminalFrameKeyInfo } from '@slopus/happy-wire';
import { configuration } from '@/configuration';
import { detectCLIAvailability } from '@/utils/detectCLI';
import {
    ApiMachineClient,
    PREVIEW_BOUND_PROXY_EVENT,
} from './apiMachine';
import { addDaemonTerminalSession, getDaemonTerminalSession, markDaemonTerminalSessionExited, removeDaemonTerminalSession } from '@/daemon/daemonTerminalSessions';
import { deriveServerRpcKey, decodeBase64, decrypt, decryptWithDataKey, encodeBase64, encrypt, encryptWithDataKey } from './encryption';
import { RECONNECT_DIAL_TIMEOUT_MS, RECONNECT_MAX_DELAY_MS, RECONNECT_NOT_READY_POLL_MS } from './reconnectCadence';
import { logger } from '@/ui/logger';
import { MachineMetadataSchema, type Machine } from './types';
import type { RpcHandlerConfig } from './rpc/types';
import { CHANNEL_SUPPORT_CAPABILITY } from '@/channel/channelSupportCapability';
import { AI_AUTH_SELECTION_CAPABILITY } from '@/daemon/sessionEnv';
import { createAiCredentialRuntime } from '@/daemon/aiCredentialRuntime';
import { TRUSTED_MACHINE_RUN_PROFILE_REGISTRY } from '@/modules/common/machineRunProfile';
import { MOAI_MANAGED_TOOL } from '@/modules/common/moaiMachineRunProfiles';
import { WRITE_FILE_ATTEMPT_CAPABILITY } from '@/modules/common/writeFileAttempts';
import { LIST_FILES_PAGE_CAPABILITY } from '@/modules/common/listFilesPageCapability';
import { FIXED_READ_RPCS_CAPABILITY } from '@/daemon/fixedReadRpcsCapability';
import { BASH_PREFIX_MATCHER_CAPABILITY } from '@/claude/utils/bashPrefixMatcher';
import { ApiSessionClient } from './apiSession';
import { McpCallerGrantEnvelopeConsumer } from '@/daemon/mcpCallerGrantEnvelope';
import { join } from 'node:path';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createFilesystemWriteAdmission, createWorkspaceTurnAdmission, createUnfencedSubprocessAdmission,
    createLegacyDispatchAdmission, createSubprocessWriteAdmission } from '@/utils/workspaceTurnAdmission';
import { sealSpawnEnv } from '@/modules/common/sealedSpawnEnv';
import { ApiClient } from './api';
import { hkdfSync, randomBytes } from 'node:crypto';

const {
    mockIo,
    mockShouldReconnect,
    rpcManagerConfigs,
    registeredCommonHandlers,
} = vi.hoisted(() => ({
    mockIo: vi.fn(),
    mockShouldReconnect: vi.fn((): boolean | Promise<boolean> => true),
    rpcManagerConfigs: [] as RpcHandlerConfig[],
    registeredCommonHandlers: vi.fn(),
}));

vi.mock('socket.io-client', () => ({
    io: mockIo
}));

vi.mock('@/configuration', () => ({
    configuration: {
        serverUrl: 'http://127.0.0.1:3005',
        currentCliVersion: 'test',
        happyHomeDir: '/tmp/happy-api-machine-test',
    }
}));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: vi.fn(),
        debugLargeJson: vi.fn()
    }
}));

vi.mock('@/modules/common/registerCommonHandlers', () => ({
    registerCommonHandlers: registeredCommonHandlers,
}));

vi.mock('@/api/rpc/RpcHandlerManager', () => ({
    RpcHandlerManager: class {
        constructor(config: RpcHandlerConfig) {
            rpcManagerConfigs.push(config);
        }
        onSocketConnect = vi.fn();
        onSocketDisconnect = vi.fn();
        handleRequest = vi.fn(async () => '');
        registerHandler = vi.fn();
        unregisterHandler = vi.fn();
        hasHandler = vi.fn(() => false);
        setMethodPolicy = vi.fn();
    }
}));

vi.mock('@/utils/detectCLI', () => ({
    detectCLIAvailability: vi.fn(() => ({
        claude: false,
        codex: false,
        gemini: false,
        openclaw: false,
        detectedAt: 1,
    }))
}));

vi.mock('@/resume/localHappyAgentAuth', () => ({
    detectResumeSupport: vi.fn(() => ({
        rpcAvailable: false,
        requiresSameMachine: false,
        requiresHappyAgentAuth: false,
        happyAgentAuthenticated: false,
        detectedAt: 1,
    }))
}));

vi.mock('@/utils/lidState', () => ({
    shouldReconnect: mockShouldReconnect
}));

/** node-pty's unix build; the banner test below actually spawns a shell. */
const describeUnix = process.platform === 'win32' ? describe.skip : describe;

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
            happyLibDir: '/home/user/.happy/lib'
        },
        metadataVersion: 0,
        daemonState: null,
        daemonStateVersion: 0,
        encryptionKey: new Uint8Array(32),
        encryptionVariant: 'legacy'
    };
}

/*
 * aplus-dev-studio specs/e2ee-machine-control-boundary R2/R3 — the machine scope
 * also answers the server's own key, for the server lane methods only.
 */
describe('ApiMachineClient machine RPC server lane', () => {
    beforeEach(() => {
        rpcManagerConfigs.length = 0;
    });

    it('keys a dataKey machine server lane with the key derived from its machine key', () => {
        const machine: Machine = { ...makeMachine(), encryptionKey: new Uint8Array(32).fill(7), encryptionVariant: 'dataKey' };
        new ApiMachineClient('fake-token', machine);

        const lane = rpcManagerConfigs.at(-1)?.serverLane;
        expect(lane?.encryptionKey).toEqual(deriveServerRpcKey(machine.encryptionKey));
        expect(lane?.allows('daemon-session-state')).toBe(true);
        expect(lane?.allows('bash')).toBe(false);
    });

    it('gives a legacy machine no server lane', () => {
        new ApiMachineClient('fake-token', makeMachine());

        expect(rpcManagerConfigs.at(-1)).toBeDefined();
        expect(rpcManagerConfigs.at(-1)?.serverLane).toBeUndefined();
    });

    it.skipIf(process.platform === 'win32')('uses host-owned filesystem admission before machine RPC effects without changing default registration', async () => {
        const home = await mkdtemp(join(tmpdir(), 'machine-filesystem-admission-'));
        const root = join(home, 'project'); await mkdir(root);
        const file = join(root, 'file.txt');
        const auto = createWorkspaceTurnAdmission({ home, sessionId: 'automation-run:machine-test', kind: 'automation', roots: [root] });
        await auto.tryAcquire();
        try {
            registeredCommonHandlers.mockClear();
            Reflect.construct(ApiMachineClient, ['fake-token', makeMachine(), undefined, undefined, null, createFilesystemWriteAdmission({ home })]);
            const options = registeredCommonHandlers.mock.calls.at(-1)![2];
            const write = () => writeFile(file, 'saved');
            await expect(Promise.resolve().then(() => options.withFilesystemMutation(write))).rejects.toMatchObject({ code: 'WORKSPACE_BUSY' });
            await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
            await auto.release(true);
            await options.withFilesystemMutation(write);
            expect(await readFile(file, 'utf8')).toBe('saved');
        } finally { await auto.release(true); await rm(home, { recursive: true, force: true }); }
    });

    it.skipIf(process.platform === 'win32')('passes host process admission through the machine constructor before legacy effects', async () => {
        const home = await mkdtemp(join(tmpdir(), 'machine-process-admission-'));
        const root = join(home, 'project'); await mkdir(root);
        const auto = createWorkspaceTurnAdmission({ home, sessionId: 'automation-run:machine-process', kind: 'automation', roots: [root] });
        const execute = createUnfencedSubprocessAdmission({ home });
        const admitSubprocess = (roots: readonly string[]) => execute(roots, async () => undefined);
        try {
            await auto.tryAcquire();
            Reflect.construct(ApiMachineClient, ['fake-token', makeMachine(), undefined, undefined, null, undefined, admitSubprocess]);
            const options = registeredCommonHandlers.mock.calls.at(-1)![2];
            expect(options.admitSubprocess).toBe(admitSubprocess);
            await expect(options.admitSubprocess([root])).rejects.toMatchObject({ code: 'WORKSPACE_BUSY' });
            await auto.release(true);
            await options.admitSubprocess([root]);
            expect(await auto.tryAcquire()).toHaveProperty('reason', 'workspace-owner-unconfirmed');
        } finally { await auto.release(true); await rm(home, { recursive: true, force: true }); }
    });

    it('passes host process admission from the account API factory without adding it to default registration', async () => {
        const api = await ApiClient.create({ token: 'fake-token', encryption: { type: 'legacy', secret: new Uint8Array(32) } });
        const admitSubprocess = vi.fn(async (_roots: readonly string[]) => undefined);
        Reflect.apply(api.machineSyncClient, api, [makeMachine(), undefined, undefined, null, undefined, admitSubprocess]);
        expect(registeredCommonHandlers.mock.calls.at(-1)![2].admitSubprocess).toBe(admitSubprocess);
        api.machineSyncClient(makeMachine());
        expect(registeredCommonHandlers.mock.calls.at(-1)![2].admitSubprocess).toBeUndefined();
    });

    it('applies host admission to a machine start-server RPC before detached spawn', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'machine-server-admission-'));
        const admitSubprocess = vi.fn(async () => { throw new Error('WORKSPACE_BUSY'); });
        try {
            const client = Reflect.construct(ApiMachineClient, ['fake-token', makeMachine(), undefined, undefined, null, undefined, admitSubprocess]);
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(() => ({ stopped: true as const })),
                requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: {} as any });
            const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls.find(([name]: [string]) => name === 'start-server')[1];
            const result = await handler({ command: 'node -v', cwd: directory });
            expect(admitSubprocess).toHaveBeenCalledWith([directory]);
            expect(result).toEqual({ type: 'error', code: 'WORKSPACE_UNAVAILABLE', message: 'WORKSPACE_BUSY' });
        } finally { await rm(directory, { recursive: true, force: true }); }
    });

    it.skipIf(process.platform === 'win32')('reserves a machine worktree ticket before consuming it and retains its actual writer', async () => {
        const home = await mkdtemp(join(tmpdir(), 'machine-worktree-admission-'));
        const directory = join(home, 'project'); await mkdir(directory);
        vi.stubEnv('HAPPY_WORKSPACE_ROOT', directory);
        const automatic = createWorkspaceTurnAdmission({ home, roots: [directory], kind: 'automation', sessionId: 'automation-run:worktree-api' });
        try {
            expect(await automatic.tryAcquire()).toEqual({ acquired: true });
            const machine: Machine = { ...makeMachine(), encryptionVariant: 'dataKey' };
            const client = new ApiMachineClient('fake-token', machine, undefined, undefined, null, undefined,
                createSubprocessWriteAdmission({ home }), createLegacyDispatchAdmission({ home }));
            const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls.find(([name]: [string]) => name === 'worktree:prepare')[1];
            const at = Date.now();
            const request = { ticket: { v: 1, opId: randomBytes(16).toString('base64'), op: 'prepare', projectId: 'project', machineId: machine.id,
                issuedAt: at, expiresAt: at + 60_000, params: { workspaceDir: directory } } };
            expect(await handler(request)).toMatchObject({ success: false, errorCode: 'WORKSPACE_BUSY' });
            await expect(readFile(join(directory, '.git', 'HEAD'))).rejects.toMatchObject({ code: 'ENOENT' });
            expect(await automatic.release(true)).toBe(true);
            expect(await handler(request)).toMatchObject({ success: true });
            expect(await automatic.tryAcquire()).toMatchObject({ acquired: false, reason: 'workspace-owner-unconfirmed' });
        } finally {
            await automatic.release(true);
            await rm(home, { recursive: true, force: true });
            vi.unstubAllEnvs();
        }
    });

    it.skipIf(process.platform === 'win32')('keeps a sealed machine request unspent behind automatic ownership and retains its later writer', async () => {
        const home = await mkdtemp(join(tmpdir(), 'machine-sealed-admission-'));
        const directory = join(home, 'project'); await mkdir(directory);
        vi.stubEnv('HAPPY_WORKSPACE_ROOT', directory);
        const automatic = createWorkspaceTurnAdmission({ home, sessionId: 'automation-run:sealed-api', kind: 'automation', roots: [directory] });
        try {
            expect(await automatic.tryAcquire()).toEqual({ acquired: true });
            const api = await ApiClient.create({ token: 'fake-token', encryption: { type: 'legacy', secret: new Uint8Array(32) } });
            const machine: Machine = { ...makeMachine(), encryptionVariant: 'dataKey', encryptionKey: new Uint8Array(32).fill(7) };
            const client = Reflect.apply(api.machineSyncClient, api, [machine, undefined, undefined, null, undefined,
                createSubprocessWriteAdmission({ home }), createLegacyDispatchAdmission({ home })]);
            const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls.find(([name]: [string]) => name === 'spawn-with-sealed-env')[1];
            const request = { command: 'printf ran', cwd: directory, envDelivery: 'process', sealedEnv: sealSpawnEnv(deriveServerRpcKey(machine.encryptionKey), {
                v: 1, purpose: 'spawn-env', machineId: machine.id, projectId: 'project', issuedAt: Date.now(),
                nonce: randomBytes(16).toString('base64'), env: {},
            }) };
            expect(await handler(request)).toMatchObject({ success: false, errorCode: 'WORKSPACE_UNAVAILABLE' });
            expect(await automatic.release(true)).toBe(true);
            expect(await handler(request)).toMatchObject({ success: true, stdout: 'ran' });
            expect(await automatic.tryAcquire()).toMatchObject({ acquired: false, reason: 'workspace-owner-unconfirmed' });
        } finally {
            await automatic.release(true);
            await rm(home, { recursive: true, force: true });
            vi.unstubAllEnvs();
        }
    });

    it('registers machine.run with the daemon-owned trusted profile registry and write policy', () => {
        registeredCommonHandlers.mockClear();
        new ApiMachineClient('fake-token', makeMachine());

        expect(registeredCommonHandlers).toHaveBeenCalledWith(
            expect.anything(),
            expect.any(String),
            {
                // aplus-dev-studio specs/approved-folder-roots — folders the machine owner approved beside home.
                approvedRoots: expect.any(Function),
                machineRun: {
                    profileRegistry: TRUSTED_MACHINE_RUN_PROFILE_REGISTRY,
                    writeScopePolicy: { acquire: expect.any(Function) },
                    managedTools: { root: expect.stringMatching(/managed-tools$/), tools: [MOAI_MANAGED_TOOL] },
                    allowToolInstall: true,
                },
            },
        );
    });

    // aplus-dev-studio specs/e2ee-machine-control-boundary R19
    it('requires bound customer-lane requests under strict machine control only', () => {
        const mode = configuration as { machineControl?: 'compat' | 'strict' };
        try {
            mode.machineControl = 'strict';
            new ApiMachineClient('fake-token', makeMachine());
            expect(rpcManagerConfigs.at(-1)?.requireBoundRequests).toBe(true);

            mode.machineControl = 'compat';
            new ApiMachineClient('fake-token', makeMachine());
            expect(rpcManagerConfigs.at(-1)?.requireBoundRequests).toBe(false);
        } finally {
            delete mode.machineControl;
        }
    });
});

describe('ApiMachineClient socket reconnection', () => {
    let socketHandlers: SocketHandlers;
    let mockSocket: any;

    const emitSocketEvent = (event: string, ...args: any[]) => {
        const handlers = socketHandlers[event] || [];
        handlers.forEach((handler) => handler(...args));
    };

    /** Supervisor lines saying a reconnect should have been running and was not. */
    const repairLogs = () => vi.mocked(logger.debug).mock.calls
        .filter(([message]) => typeof message === 'string' && message.includes('nothing retrying'));

    beforeEach(() => {
        vi.clearAllMocks();
        mockShouldReconnect.mockReturnValue(true);
        // specs/machine-socket-duplicate-registration/ — the dial cadence is
        // jittered. Pinning the source to its top of range makes each delay
        // exactly its nominal value, so these tests can assert on the clock.
        vi.spyOn(Math, 'random').mockReturnValue(1);
        socketHandlers = {};
        mockSocket = {
            connected: false,
            connect: vi.fn(),
            on: vi.fn((event: string, handler: SocketHandler) => {
                if (!socketHandlers[event]) {
                    socketHandlers[event] = [];
                }
                socketHandlers[event].push(handler);
            }),
            emit: vi.fn(),
            emitWithAck: vi.fn(),
            timeout: vi.fn(() => mockSocket),
            close: vi.fn(),
            io: {
                on: vi.fn()
            }
        };

        mockIo.mockReturnValue(mockSocket);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('keeps process identity across external updates and reconnect publication', async () => {
        const machine = makeMachine();
        const own = { pid: process.pid, httpPort: 2222, startedAt: 2000, mcpCallerGrantPublicKey: 'current-key' };
        const old = { pid: 111, httpPort: 1111, startedAt: 1000, mcpCallerGrantPublicKey: 'old-key', status: 'shutting-down' };
        machine.daemonState = { ...own, status: 'running' };
        const client = new ApiMachineClient('fake-token', machine);
        mockSocket.emitWithAck.mockImplementation(async (_event: string, request: any) => ({ result: 'success', version: request.expectedVersion + 1, daemonState: request.daemonState }));
        client.connect();
        try {
            emitSocketEvent('update', { body: { t: 'update-machine', machineId: machine.id,
                daemonState: { value: encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, old)), version: 10 } } });
            expect(machine.daemonState).toMatchObject(own);
            emitSocketEvent('update', { body: { t: 'update-machine', machineId: machine.id,
                daemonState: { value: encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, { ...old, status: 'stale' })), version: 9 } } });
            expect(machine.daemonStateVersion).toBe(10);
            expect(machine.daemonState?.status).toBe('shutting-down');
            emitSocketEvent('connect');
            await vi.waitFor(() => expect(machine.daemonStateVersion).toBe(11));
            const request = mockSocket.emitWithAck.mock.calls.find(([event]: [string]) => event === 'machine-update-state')[1];
            expect(decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(request.daemonState))).toMatchObject({ ...own, status: 'running' });
        } finally { client.shutdown(); }
    });

    // aplus-dev-studio strict-followup-plan F0-b (daemon 6): an update the machine key cannot open
    // came from someone without that key. It must not blank what the daemon holds.
    it('keeps its metadata and daemon state when an update cannot be decrypted', () => {
        const machine = makeMachine();
        machine.daemonState = { status: 'running' } as any;
        machine.daemonStateVersion = 3;
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();
        emitSocketEvent('update', {
            body: {
                t: 'update-machine',
                machineId: 'test-machine-id',
                metadata: { value: Buffer.alloc(64, 7).toString('base64'), version: 7 },
                daemonState: { value: Buffer.from('short').toString('base64'), version: 8 },
            },
        });
        expect(machine.metadata).toMatchObject({ host: 'localhost' });
        expect(machine.metadataVersion).toBe(0);
        expect(machine.daemonState).toEqual({ status: 'running' });
        expect(machine.daemonStateVersion).toBe(3);
    });

    it('refuses terminal-open-fwd with TERMINAL_DISABLED under the trial lockdown policy', async () => {
        const previous = process.env.HAPPY_REMOTE_TERMINAL_POLICY;
        process.env.HAPPY_REMOTE_TERMINAL_POLICY = 'disabled';
        try {
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.connect();
            const ack = vi.fn();
            emitSocketEvent('terminal-open-fwd', { sessionId: 'term-1', params: null }, ack);
            await vi.waitFor(() => expect(ack).toHaveBeenCalled());
            expect(ack).toHaveBeenCalledWith({ ok: false, error: 'TERMINAL_DISABLED' });
        } finally {
            if (previous === undefined) delete process.env.HAPPY_REMOTE_TERMINAL_POLICY;
            else process.env.HAPPY_REMOTE_TERMINAL_POLICY = previous;
        }
    });

    /*
     * aplus-dev-studio specs/e2ee-machine-control-boundary R6 — the open params
     * are the only thing that proves the caller holds the machine key. Without
     * them, or with params sealed to another key, decrypt() used to yield null
     * and the daemon opened a login shell with defaults for whoever routed the
     * event. These run on Unix only because a regression spawns a real shell.
     */
    describeUnix('terminal-open-fwd without params the machine key opens', () => {
        const sessionId = 'term-unauthenticated-1';

        afterEach(() => {
            const entry = getDaemonTerminalSession(sessionId);
            if (entry) void entry.session.terminate();
            removeDaemonTerminalSession(sessionId);
        });

        it.each([
            ['legacy', 'missing'],
            ['legacy', 'null'],
            ['legacy', 'sealed with another key'],
            ['dataKey', 'missing'],
            ['dataKey', 'sealed with another key'],
        ] as const)('refuses %s machines %s params without opening a shell', async (variant, kind) => {
            const machine = { ...makeMachine(), encryptionVariant: variant } as Machine;
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const params = kind === 'missing' ? undefined
                : kind === 'null' ? null
                    : encodeBase64(encrypt(new Uint8Array(32).fill(7), variant, { shell: '/bin/sh' }));

            const ack = await new Promise<any>((resolve) => {
                emitSocketEvent('terminal-open-fwd', { sessionId, params }, resolve);
            });

            expect(ack.ok).toBe(false);
            expect(getDaemonTerminalSession(sessionId)).toBeNull();
        });
    });

    // Desktop specs/windows-build-support W0-5h: the standalone runtime roots every shell in its
    // verified pty host and closes terminals on drain, so the relay opens; the preview relay stays off.
    it('attaches the terminal relay but not the preview relay under the Windows standalone trial', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setWindowsStandaloneTrial();
        client.connect();
        for (const event of ['terminal-open-fwd', 'terminal-frame-fwd', 'terminal-resume-fwd']) {
            expect(socketHandlers[event], event).toHaveLength(1);
        }
        expect(socketHandlers['proxy-ws-open']).toBeUndefined();
    });

    /*
     * An acked event can arrive without its ack (seen in the burst delivered right
     * after a reconnect). Calling the missing ack inside an async listener
     * is an unhandled rejection, which shuts the whole daemon down (2026-11-01:
     * a buffered terminal-open-fwd took the machine offline for 26 minutes).
     */
    describeUnix('acked events that arrive without an ack', () => {
        const sessionId = 'term-no-ack-1';

        afterEach(() => {
            const entry = getDaemonTerminalSession(sessionId);
            if (entry) void entry.session.terminate();
            removeDaemonTerminalSession(sessionId);
        });

        it('settles terminal-open-fwd without opening a shell', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const params = encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, { userId: 'u1', shell: '/bin/sh' }));

            await expect(socketHandlers['terminal-open-fwd']![0]!({ sessionId, params })).resolves.toBeUndefined();

            expect(getDaemonTerminalSession(sessionId)).toBeNull();
        });

        // Every listener that takes an ack, not a copied list: one added later without the
        // guard is caught here (the first version of this fix missed three).
        it('settles every acked listener it registers', async () => {
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.connect();
            const acked = Object.entries(socketHandlers)
                .flatMap(([event, handlers]) => handlers.filter((handler) => handler.length >= 2).map((handler) => [event, handler] as const));

            expect(acked.map(([event]) => event)).toEqual(expect.arrayContaining([
                'proxy-http-request', PREVIEW_BOUND_PROXY_EVENT, 'preview-runtime-lease', 'proxy-ws-open', 'terminal-open-fwd',
            ]));
            for (const [event, handler] of acked) {
                await expect(Promise.resolve(handler({ port: 3000 })), event).resolves.toBeUndefined();
            }
        });

        it('logs a listener that fails instead of rejecting', async () => {
            vi.spyOn(ApiMachineClient.prototype as any, 'relayPreviewHttp').mockRejectedValue(new Error('relay broke'));
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.connect();
            const ack = vi.fn();

            await expect(socketHandlers['proxy-http-request']![0]!({ port: 3000 }, ack)).resolves.toBeUndefined();

            expect(ack).not.toHaveBeenCalled();
            expect(vi.mocked(logger.debug)).toHaveBeenCalledWith('[API MACHINE] proxy-http-request listener failed: relay broke');
        });
    });

    /*
     * specs/desktop-terminal-reliability/ Phase 3 — the daemon side of resume.
     *
     * The buffer's own decisions are covered in terminalOutputBuffer.test.ts;
     * what these check is the wiring: that a resume reaches the buffer, that
     * each of its three answers leaves on the right event, and that a resume
     * counts as the client still being there.
     *
     * A session is registered directly rather than opened through
     * terminal-open-fwd, which would spawn a real shell (node-pty is not mocked
     * here).
     */
    describe('terminal resume', () => {
        const fakePty = () => ({
            id: 'pty', userId: 'u1', pid: 1, cols: 80, rows: 24,
            write: vi.fn(), resize: vi.fn(), kill: vi.fn(),
            isAlive: () => true, terminate: vi.fn(async () => 'exited' as const),
            onData: vi.fn(() => () => {}), onExit: vi.fn(() => () => {}),
        });

        const emitsOf = (event: string): any[] => mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === event)
            .map(([, payload]: [string, any]) => payload);

        afterEach(() => {
            removeDaemonTerminalSession('resume-1');
        });

        function openRegisteredSession(chunks: string[], idleTimeoutMs = 0) {
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.connect();
            const entry = addDaemonTerminalSession('resume-1', fakePty() as any, {
                userId: 'u1', machineId: 'test-machine-id', idleTimeoutMs,
            });
            for (const chunk of chunks) entry.output.push(chunk);
            mockSocket.emit.mockClear();
            return { client, entry };
        }

        it('replays the frames a client missed', () => {
            openRegisteredSession(['one', 'two', 'three']);
            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 1 });

            expect(emitsOf('terminal-frame').map((p: any) => p.seq)).toEqual([2, 3]);
        });

        it('says nothing to a client that is already current', () => {
            openRegisteredSession(['one']);
            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 1 });

            expect(mockSocket.emit).not.toHaveBeenCalled();
        });

        it('sends a snapshot when the client fell past the buffer', () => {
            const { entry } = openRegisteredSession([]);
            // A tiny buffer is easier to overflow than 1,000,000 chars.
            const small = addDaemonTerminalSession('resume-1', fakePty() as any, {
                userId: 'u1', machineId: 'test-machine-id', idleTimeoutMs: 0, outputBufferChars: 6,
            });
            expect(small).not.toBe(entry);
            small.output.push('aaa');
            small.output.push('bbb');
            small.output.push('ccc');
            mockSocket.emit.mockClear();

            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 0 });

            expect(emitsOf('terminal-snapshot')).toHaveLength(1);
            expect(emitsOf('terminal-snapshot')[0].seq).toBe(3);
            expect(emitsOf('terminal-frame')).toHaveLength(0);
        });

        it('reports a gap rather than pretending, when nothing useful is buffered', () => {
            const session = addDaemonTerminalSession('resume-1', fakePty() as any, {
                userId: 'u1', machineId: 'test-machine-id', idleTimeoutMs: 0, outputBufferChars: 1,
            });
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.connect();
            session.output.push('aaaa');
            session.output.push('bbbb');
            mockSocket.emit.mockClear();

            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 0 });

            expect(emitsOf('terminal-frame-gap')).toEqual([{ sessionId: 'resume-1', fromSeq: 1 }]);
        });

        /*
         * Codex CLI benchmark D4 B-R2 — silence here left a client that came
         * back after its terminal was gone waiting forever. The existing
         * closed event is the answer, so even an old client shows "ended".
         */
        it('answers a resume for a session this daemon does not have with unknown-session', () => {
            openRegisteredSession(['one']);
            emitSocketEvent('terminal-resume-fwd', { sessionId: 'no-such-session', afterSeq: 0 });

            expect(mockSocket.emit.mock.calls).toEqual([
                ['terminal-closed', { sessionId: 'no-such-session', reason: 'unknown-session' }],
            ]);
        });

        it('replays what is left and then re-sends the exit of a terminal that ended while detached', () => {
            const { entry } = openRegisteredSession(['one', 'two']);
            markDaemonTerminalSessionExited('resume-1', { code: 3, signal: null });

            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 1 });

            expect(mockSocket.emit.mock.calls.map(([name, payload]: [string, any]) => [name, payload.seq ?? payload.code]))
                .toEqual([['terminal-frame', 2], ['terminal-closed', 3]]);
            expect(emitsOf('terminal-closed')).toEqual([{ sessionId: 'resume-1', code: 3, signal: null }]);
            expect(entry.output.lastSeq()).toBe(2);
        });

        it('re-sends the exit even to a client that already has every frame', () => {
            openRegisteredSession(['one']);
            markDaemonTerminalSessionExited('resume-1', { code: 0, signal: 15 });

            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 1 });

            expect(mockSocket.emit.mock.calls).toEqual([
                ['terminal-closed', { sessionId: 'resume-1', code: 0, signal: 15 }],
            ]);
        });

        it('does not write input or resize into a terminal that already ended', () => {
            const { entry } = openRegisteredSession(['one']);
            markDaemonTerminalSessionExited('resume-1', { code: 0, signal: null });
            const machine = makeMachine();

            emitSocketEvent('terminal-frame-fwd', {
                sessionId: 'resume-1',
                data: encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, 'ls\n')),
            });
            emitSocketEvent('terminal-resize-fwd', { sessionId: 'resume-1', cols: 100, rows: 30 });

            expect(entry.session.write).not.toHaveBeenCalled();
            expect(entry.session.resize).not.toHaveBeenCalled();
        });

        it('treats a missing or nonsense afterSeq as "I have seen nothing"', () => {
            openRegisteredSession(['one', 'two']);
            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1' });

            expect(emitsOf('terminal-frame').map((p: any) => p.seq)).toEqual([1, 2]);
        });

        // specs/codexcli-daemon-stream-durability B3 — a resume naming maxChars
        // is answered one page at a time; the client pulls the next page.
        it('pages a resume that names maxChars and merges an overlapping one', () => {
            const big = Array.from({ length: 250 }, (_, i) => String(i % 10).repeat(4_000));
            openRegisteredSession(big);
            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 0, maxChars: 262_144 });
            const firstPage = emitsOf('terminal-frame');
            expect(firstPage.length).toBeLessThan(250);
            const last = firstPage[firstPage.length - 1];
            expect(last).toMatchObject({ more: true, nextSeq: last.seq });

            // A second ask for the same hole while the page is in flight is merged.
            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 0, maxChars: 262_144 });
            expect(emitsOf('terminal-frame')).toHaveLength(firstPage.length);

            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: last.seq, maxChars: 262_144 });
            expect(emitsOf('terminal-frame')[firstPage.length].seq).toBe(last.seq + 1);
        });

        // A client that drops mid-replay comes back on a new relay socket; the
        // relay names it, and the replay starts over for it rather than merging.
        it('replays an ended terminal in full to a client that reconnected mid-replay, then the exit', () => {
            const big = Array.from({ length: 250 }, (_, i) => String(i % 10).repeat(4_000));
            openRegisteredSession(big);
            markDaemonTerminalSessionExited('resume-1', { code: 0, signal: null });
            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 0, maxChars: 262_144, clientSocketId: 'client-a' });
            mockSocket.emit.mockClear(); // that page went down with the old socket

            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 0, maxChars: 262_144, clientSocketId: 'client-b' });
            for (let guard = 0; guard < 10; guard++) {
                const frames = emitsOf('terminal-frame');
                const last = frames[frames.length - 1];
                if (!last.more) break;
                expect(emitsOf('terminal-closed')).toHaveLength(0);
                emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: last.nextSeq, maxChars: 262_144, clientSocketId: 'client-b' });
            }

            expect(emitsOf('terminal-frame').map((p: any) => p.seq)).toEqual(Array.from({ length: 250 }, (_, i) => i + 1));
            expect(mockSocket.emit.mock.calls[mockSocket.emit.mock.calls.length - 1][0]).toBe('terminal-closed');
            expect(emitsOf('terminal-closed')).toEqual([{ sessionId: 'resume-1', code: 0, signal: null }]);
        });

        /*
         * Why this matters: the client's input and the daemon's output are both
         * silent during a disconnect, so the idle watchdog keeps counting. A
         * terminal recovered at minute 14 would otherwise be torn down at 15 —
         * the 900-second teardowns seen in the incident logs.
         */
        it('counts a resume as activity so the idle watchdog restarts', () => {
            vi.useFakeTimers();
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.connect();
            const pty = fakePty();
            addDaemonTerminalSession('resume-1', pty as any, {
                userId: 'u1', machineId: 'test-machine-id', idleTimeoutMs: 1000,
            });

            vi.advanceTimersByTime(900);
            emitSocketEvent('terminal-resume-fwd', { sessionId: 'resume-1', afterSeq: 0 });
            vi.advanceTimersByTime(900);
            expect(pty.terminate).not.toHaveBeenCalled();

            vi.advanceTimersByTime(200);
            expect(pty.terminate).toHaveBeenCalled();
        });
    });

    /*
     * specs/remote-terminal-cwd-fallback/ meets specs/terminal-resume/ — the
     * fallback banner is an output frame, and the ack that goes out with it
     * advertises caps.resume. A banner emitted without a seq would break that
     * promise in the same breath it is made: the client reads a missing seq as
     * "the next one after what I had", so the banner would silently consume
     * seq 1 and the shell's first real chunk would arrive looking like a
     * duplicate. It would also vanish from every replay, never having entered
     * the buffer.
     *
     * Unlike the resume tests above, this one has to go through
     * terminal-open-fwd, because that is the only place the banner is written —
     * so it spawns a real shell, and is skipped where node-pty cannot.
     */
    describeUnix('terminal-open-fwd cwd fallback banner', () => {
        const sessionId = 'banner-seq-1';

        const emitsOf = (event: string): any[] => mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === event)
            .map(([, payload]: [string, any]) => payload);

        afterEach(() => {
            removeDaemonTerminalSession(sessionId);
        });

        it('carries a seq and enters the replay buffer like any other frame', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const params = encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, {
                userId: 'u1',
                // Does not exist and is not under allowedRoot, so decideTerminalCwd
                // falls back to homedir and the banner is written.
                cwd: '/definitely/not/a/real/path/for/the/banner/test',
                shell: '/bin/sh',
            }));
            mockSocket.emit.mockClear();

            const ack = await new Promise<any>((resolve) => {
                emitSocketEvent('terminal-open-fwd', { sessionId, params }, resolve);
            });

            expect(ack.ok).toBe(true);
            expect(ack.caps).toEqual({ resume: true, snapshot: true, pagedResume: true });
            const banner = emitsOf('terminal-frame')[0];
            expect(banner.sessionId).toBe(sessionId);
            expect(banner.seq).toBe(1);
            // Buffered, so a client resuming from 0 gets the notice back.
            const entry = getDaemonTerminalSession(sessionId)!;
            expect(entry.output.lastSeq()).toBe(1);
            expect(entry.output.bufferedChars()).toBeGreaterThan(0);
        });
    });

    /*
     * aplus-dev-studio specs/approved-folder-roots — a project imported from a folder the machine owner approved
     * outside home opens its terminal there; once revoked, the same request falls back to home with the banner.
     */
    describeUnix('terminal-open-fwd in an approved folder outside home', () => {
        const sessionIds = ['approved-cwd-1', 'approved-cwd-2'];
        let outside: string;

        beforeEach(async () => {
            const { mkdtemp } = await import('node:fs/promises');
            const { tmpdir } = await import('node:os');
            outside = await mkdtemp(join(tmpdir(), 'happy-approved-terminal-'));
        });
        afterEach(async () => {
            const { rm } = await import('node:fs/promises');
            for (const id of sessionIds) removeDaemonTerminalSession(id);
            await rm(join(configuration.happyHomeDir, 'approved-folders.json'), { force: true });
            await rm(outside, { recursive: true, force: true });
        });

        const openAndRead = async (machine: Machine, sessionId: string) => {
            const params = encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, {
                userId: 'u1', cwd: outside, shell: '/bin/sh', args: ['-c', 'printf "pwd=%s" "$PWD"'],
            }));
            mockSocket.emit.mockClear();
            const ack = await new Promise<any>((resolve) => emitSocketEvent('terminal-open-fwd', { sessionId, params }, resolve));
            expect(ack.ok).toBe(true);
            await vi.waitFor(() => expect(getDaemonTerminalSession(sessionId)?.exit).toBeTruthy(), { timeout: 5000 });
            mockSocket.emit.mockClear();
            emitSocketEvent('terminal-resume-fwd', { sessionId, afterSeq: 0 });
            return mockSocket.emit.mock.calls
                .filter(([name]: [string]) => name === 'terminal-frame')
                .map(([, frame]: [string, any]) => decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(frame.data)))
                .join('');
        };

        it('starts in the approved folder and falls back to home after revocation', async () => {
            const { mkdir, writeFile } = await import('node:fs/promises');
            const { basename } = await import('node:path');
            await mkdir(configuration.happyHomeDir, { recursive: true });
            await writeFile(join(configuration.happyHomeDir, 'approved-folders.json'), JSON.stringify({ version: 1, folders: [outside] }));
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();

            const approved = await openAndRead(machine, sessionIds[0]);
            expect(approved).toContain(`pwd=`);
            expect(approved).toContain(basename(outside));
            expect(approved).not.toContain('[info]');

            await writeFile(join(configuration.happyHomeDir, 'approved-folders.json'), JSON.stringify({ version: 1, folders: [] }));
            const revoked = await openAndRead(machine, sessionIds[1]);
            expect(revoked).toContain('[info]');
            expect(revoked).not.toContain(`pwd=${outside}`);
        });
    });

    /*
     * Codex CLI benchmark D4 B-R2 through the real exit path: a shell that ends
     * while nobody is attached keeps its entry for the retain window, so the
     * client that comes back still learns how it ended.
     */
    describeUnix('terminal that exits before the client resumes', () => {
        const sessionId = 'exit-retain-1';

        const emitsOf = (event: string): any[] => mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === event)
            .map(([, payload]: [string, any]) => payload);

        afterEach(() => {
            removeDaemonTerminalSession(sessionId);
        });

        it('keeps the ended terminal so a later resume gets its output and exit code', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const params = encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, {
                userId: 'u1', shell: '/bin/sh', args: ['-c', 'printf ended-here; exit 7'],
            }));
            const ack = await new Promise<any>((resolve) => {
                emitSocketEvent('terminal-open-fwd', { sessionId, params }, resolve);
            });
            expect(ack.ok).toBe(true);
            await vi.waitFor(() => expect(emitsOf('terminal-closed')).toHaveLength(1), { timeout: 5000 });

            expect(getDaemonTerminalSession(sessionId)?.exit?.code).toBe(7);
            mockSocket.emit.mockClear();
            emitSocketEvent('terminal-resume-fwd', { sessionId, afterSeq: 0 });

            const replayed = emitsOf('terminal-frame')
                .map((frame: any) => decrypt(machine.encryptionKey, machine.encryptionVariant, decodeBase64(frame.data)))
                .join('');
            expect(replayed).toContain('ended-here');
            expect(emitsOf('terminal-closed')).toEqual([expect.objectContaining({ sessionId, code: 7 })]);
            expect(mockSocket.emit.mock.calls.at(-1)?.[0]).toBe('terminal-closed');
        });
    });

    /*
     * aplus-dev-studio specs/e2ee-machine-control-boundary terminal-binding-strict-design.md —
     * a v2 relay terminal: bound open, proof, frames sealed with keys from the terminal key and
     * the daemon's nonce, in order. Real shells, so Unix only.
     */
    describeUnix('terminal contract v2 on the relay path', () => {
        const sessionIds: string[] = [];
        const mode = configuration as { machineControl?: 'compat' | 'strict' };
        const b64 = (n: number) => randomBytes(n).toString('base64');

        const emitsOf = (event: string): any[] => mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === event)
            .map(([, payload]: [string, any]) => payload);

        afterEach(() => {
            for (const id of sessionIds.splice(0)) {
                const entry = getDaemonTerminalSession(id);
                if (entry && !entry.exit) void entry.session.terminate();
                removeDaemonTerminalSession(id);
            }
            delete mode.machineControl;
        });

        /** What a v2 client does: a terminal key and id, a bound open sealed with the machine key. */
        function boundOpen(machine: Machine, overrides: { nonce?: string; params?: Record<string, unknown> } = {}) {
            const terminalKey = b64(32);
            const terminalId = b64(16);
            const nonce = overrides.nonce ?? b64(16);
            const request = bindRpcRequest({
                method: 'terminal-open', scope: machine.id, issuedAt: Date.now(), nonce,
                params: { terminalBinding: 1, terminalKey, terminalId, shell: '/bin/sh', userId: 'u1', ...overrides.params },
            });
            return { terminalKey, terminalId, nonce, params: encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, request)) };
        }

        async function open(machine: Machine, sessionId: string, params: string) {
            sessionIds.push(sessionId);
            return new Promise<any>((resolve) => emitSocketEvent('terminal-open-fwd', { sessionId, params }, resolve));
        }

        function clientOf(sessionId: string, terminalKey: string, terminalId: string, proof: string) {
            const opened = decryptWithDataKey(decodeBase64(proof), decodeBase64(terminalKey));
            const key = (dir: 'in' | 'out') => new Uint8Array(hkdfSync('sha256', decodeBase64(terminalKey), decodeBase64(opened.daemonNonce),
                Buffer.from(terminalFrameKeyInfo(dir, sessionId, terminalId), 'utf8'), 32));
            let seq = 0;
            return {
                proof: opened,
                send: (frame: Record<string, unknown>, at = seq + 1) => {
                    seq = at;
                    emitSocketEvent('terminal-frame-fwd', { sessionId, data: encodeBase64(encryptWithDataKey({ v: 1, t: terminalId, dir: 'in', seq: at, ...frame }, key('in'))) });
                },
                received: () => emitsOf('terminal-frame')
                    .filter((frame) => frame.sessionId === sessionId)
                    .map((frame) => decryptWithDataKey(decodeBase64(frame.data), key('out'))),
            };
        }

        it('holds an automatic workspace before opening a relay PTY and permits the original request after release', async () => {
            const home = await mkdtemp(join(tmpdir(), 'relay-terminal-admission-'));
            const directory = join(home, 'project'); await mkdir(directory);
            vi.stubEnv('HAPPY_WORKSPACE_ROOT', directory);
            const owner = createWorkspaceTurnAdmission({ home, roots: [directory], kind: 'automation', sessionId: 'automation-run:relay' });
            const sessionId = 'v2-host-relay';
            try {
                expect(await owner.tryAcquire()).toEqual({ acquired: true });
                const machine = makeMachine();
                let retention: Promise<void> | undefined;
                const client = Reflect.construct(ApiMachineClient, ['fake-token', machine, undefined, undefined, null, undefined,
                    (roots: readonly string[]) => retention = createSubprocessWriteAdmission({ home })(roots), createLegacyDispatchAdmission({ home })]);
                client.connect();
                const opener = boundOpen(machine, { params: { cwd: directory } });
                expect(await open(machine, sessionId, opener.params)).toMatchObject({ ok: false, code: 'WORKSPACE_UNAVAILABLE' });
                expect(getDaemonTerminalSession(sessionId)).toBeNull();
                expect(await owner.release(true)).toBe(true);
                expect(await open(machine, sessionId, opener.params)).toMatchObject({ ok: true });
                expect(retention).toBeDefined(); await retention;
                await vi.waitFor(async () => expect(await owner.tryAcquire()).toMatchObject({ acquired: false, reason: 'workspace-owner-unconfirmed' }));
            } finally {
                await getDaemonTerminalSession(sessionId)?.session.terminate(); removeDaemonTerminalSession(sessionId);
                await owner.release(true); await rm(home, { recursive: true, force: true }); vi.unstubAllEnvs();
            }
        });

        it('does not open a relay PTY after the pending request was closed', async () => {
            const home = await mkdtemp(join(tmpdir(), 'relay-terminal-cancel-'));
            const directory = join(home, 'project'); await mkdir(directory);
            vi.stubEnv('HAPPY_WORKSPACE_ROOT', directory);
            let release!: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            const reserve = vi.fn(async (roots: readonly string[]) => { await gate; return createLegacyDispatchAdmission({ home })(roots); });
            const machine = makeMachine();
            const client = Reflect.construct(ApiMachineClient, ['fake-token', machine, undefined, undefined, null, undefined,
                createSubprocessWriteAdmission({ home }), reserve]);
            client.connect();
            const sessionId = 'v2-pending-closed', opener = boundOpen(machine, { params: { cwd: directory } });
            const pending = open(machine, sessionId, opener.params);
            try {
                await vi.waitFor(() => expect(reserve).toHaveBeenCalledOnce());
                emitSocketEvent('terminal-close-fwd', { sessionId });
                release();
                expect(await pending).toMatchObject({ ok: false, code: 'TERMINAL_OPEN_CANCELLED' });
                expect(getDaemonTerminalSession(sessionId)).toBeNull();
                const owner = createWorkspaceTurnAdmission({ home, roots: [directory], kind: 'automation', sessionId: 'automation-run:after-terminal-cancel' });
                expect(await owner.tryAcquire()).toEqual({ acquired: true });
                await owner.release(true);
            } finally {
                release(); await pending; await rm(home, { recursive: true, force: true }); vi.unstubAllEnvs();
            }
        });

        it('refuses a duplicate relay open while the same session admission is pending', async () => {
            let release!: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            const reserve = vi.fn(async () => { await gate; return { acquired: true as const, finish: async () => undefined }; });
            const machine = makeMachine();
            const client = Reflect.construct(ApiMachineClient, ['fake-token', machine, undefined, undefined, null, undefined,
                vi.fn(async () => { throw new Error('WORKSPACE_BUSY'); }), reserve]);
            client.connect();
            const sessionId = 'v2-pending-duplicate';
            const pending = open(machine, sessionId, boundOpen(machine).params);
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
                await vi.waitFor(() => expect(reserve).toHaveBeenCalledOnce());
                const duplicate = await Promise.race([open(machine, sessionId, boundOpen(machine).params),
                    new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1000); })]);
                expect(duplicate).toMatchObject({ ok: false, code: 'TERMINAL_OPEN_PENDING' });
                expect(reserve).toHaveBeenCalledOnce();
            } finally { if (timer) clearTimeout(timer); release(); await pending; }
        });

        it('closes an already submitted relay PTY while durable retention is pending without releasing its writer', async () => {
            const home = await mkdtemp(join(tmpdir(), 'relay-terminal-submitted-close-'));
            const directory = join(home, 'project'); await mkdir(directory);
            vi.stubEnv('HAPPY_WORKSPACE_ROOT', directory);
            let release!: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            let retention: Promise<void> | undefined;
            const handoffs: Promise<void>[] = [];
            const reserve = createLegacyDispatchAdmission({ home });
            const reserveTracked = async (roots: readonly string[]) => {
                const reservation = await reserve(roots);
                if (!reservation.acquired) return reservation;
                return { acquired: true as const, finish: () => {
                    const pending = reservation.finish(); handoffs.push(pending); return pending;
                } };
            };
            const machine = makeMachine(), sessionId = 'v2-submitted-close';
            const client = Reflect.construct(ApiMachineClient, ['fake-token', machine, undefined, undefined, null, undefined,
                (roots: readonly string[]) => retention = (async () => { await gate; await createSubprocessWriteAdmission({ home })(roots); })(),
                reserveTracked]);
            client.connect();
            try {
                expect(await open(machine, sessionId, boundOpen(machine, { params: { cwd: directory } }).params)).toMatchObject({ ok: true });
                const entry = getDaemonTerminalSession(sessionId);
                expect(entry).not.toBeNull(); expect(retention).toBeDefined();
                const owner = createWorkspaceTurnAdmission({ home, roots: [directory], kind: 'automation', sessionId: 'automation-run:submitted-terminal' });
                expect(await owner.tryAcquire()).toMatchObject({ acquired: false });
                emitSocketEvent('terminal-close-fwd', { sessionId });
                await entry?.session.terminate();
                expect(getDaemonTerminalSession(sessionId)).toBeNull();
                release(); await retention;
                await vi.waitFor(async () => expect(await owner.tryAcquire()).toMatchObject({ acquired: false, reason: 'workspace-owner-unconfirmed' }));
            } finally {
                release(); await retention; await getDaemonTerminalSession(sessionId)?.session.terminate(); removeDaemonTerminalSession(sessionId);
                // The relay ACK precedes asynchronous reservation handoff. Drain both releases before removing their registry.
                if (retention) await vi.waitFor(() => expect(handoffs).toHaveLength(2));
                await Promise.all(handoffs);
                await rm(home, { recursive: true, force: true }); vi.unstubAllEnvs();
            }
        });

        it('opens a bound terminal, proves it, and runs sealed input in order', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const sessionId = 'v2-relay-1';
            const opener = boundOpen(machine);
            mockSocket.emit.mockClear();

            const ack = await open(machine, sessionId, opener.params);

            expect(ack).toMatchObject({ ok: true, caps: { resume: true, snapshot: true, pagedResume: true, terminalBinding: { version: 1 } } });
            const terminal = clientOf(sessionId, opener.terminalKey, opener.terminalId, ack.caps.terminalBinding.proof);
            expect(terminal.proof).toMatchObject({ nonce: opener.nonce, sessionId, terminalId: opener.terminalId, caps: { resume: true } });
            terminal.send({ kind: 'input', data: 'echo F9-$((40+2))\n' });
            await vi.waitFor(() => expect(terminal.received().map((f: any) => f?.data ?? '').join('')).toContain('F9-42'), { timeout: 5000 });
            // The relay sees no seq: it travels sealed.
            expect(emitsOf('terminal-frame').every((frame) => frame.seq === undefined)).toBe(true);
            expect(terminal.received().every((frame: any) => frame?.dir === 'out' && frame.t === opener.terminalId)).toBe(true);
        });

        it('refuses a replay of the same open', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const opener = boundOpen(machine);
            expect((await open(machine, 'v2-replay-1', opener.params)).ok).toBe(true);

            const replay = await open(machine, 'v2-replay-2', opener.params);

            expect(replay).toMatchObject({ ok: false, code: 'RPC_REQUEST_REPLAYED' });
            expect(getDaemonTerminalSession('v2-replay-2')).toBeNull();
        });

        it('refuses the v1 open under strict machine control without opening a shell', async () => {
            mode.machineControl = 'strict';
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const params = encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, { userId: 'u1', shell: '/bin/sh' }));

            const ack = await open(machine, 'v1-strict-1', params);

            expect(ack).toMatchObject({ ok: false, code: 'TERMINAL_BINDING_REQUIRED' });
            expect(getDaemonTerminalSession('v1-strict-1')).toBeNull();
        });

        it('ends the terminal on a hole in the input and says why, sealed', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const sessionId = 'v2-gap-1';
            const opener = boundOpen(machine);
            const ack = await open(machine, sessionId, opener.params);
            const terminal = clientOf(sessionId, opener.terminalKey, opener.terminalId, ack.caps.terminalBinding.proof);

            terminal.send({ kind: 'input', data: 'true\n' }, 2);

            await vi.waitFor(() => expect(terminal.received().find((f: any) => f?.kind === 'closed')).toMatchObject({ reason: 'input-gap' }), { timeout: 5000 });
            expect(emitsOf('terminal-closed')).toEqual([expect.objectContaining({ sessionId })]);
        });

        it('closes on a sealed close, and ignores plaintext resize and resume for a v2 terminal', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const sessionId = 'v2-close-1';
            const opener = boundOpen(machine);
            const ack = await open(machine, sessionId, opener.params);
            const terminal = clientOf(sessionId, opener.terminalKey, opener.terminalId, ack.caps.terminalBinding.proof);
            const entry = getDaemonTerminalSession(sessionId)!;
            const resize = vi.spyOn(entry.session, 'resize');
            mockSocket.emit.mockClear();

            emitSocketEvent('terminal-resize-fwd', { sessionId, cols: 10, rows: 10 });
            emitSocketEvent('terminal-resume-fwd', { sessionId, afterSeq: 0 });
            expect(resize).not.toHaveBeenCalled();
            expect(mockSocket.emit).not.toHaveBeenCalled();

            terminal.send({ kind: 'resize', cols: 100, rows: 30 });
            expect(resize).toHaveBeenCalledWith(100, 30);
            terminal.send({ kind: 'close' });

            await vi.waitFor(() => expect(terminal.received().find((f: any) => f?.kind === 'closed')).toMatchObject({ reason: 'client-closed' }), { timeout: 5000 });
        });

        it('answers a sealed resume with sealed frames naming the request', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const sessionId = 'v2-resume-1';
            const opener = boundOpen(machine, { params: { args: ['-c', 'printf resumed-here; sleep 5'] } });
            const ack = await open(machine, sessionId, opener.params);
            const terminal = clientOf(sessionId, opener.terminalKey, opener.terminalId, ack.caps.terminalBinding.proof);
            await vi.waitFor(() => expect(getDaemonTerminalSession(sessionId)!.output.lastSeq()).toBeGreaterThan(0), { timeout: 5000 });
            mockSocket.emit.mockClear();
            const rid = b64(16);

            terminal.send({ kind: 'resume', rid, afterSeq: 0 });

            const replay = terminal.received();
            expect(replay.length).toBeGreaterThan(0);
            expect(replay.every((frame: any) => frame.kind === 'output' && frame.rid === rid)).toBe(true);
            expect(replay.map((frame: any) => frame.data).join('')).toContain('resumed-here');
        });

        // Codex CLI benchmark D4 B-R2 on v2: the daemon holds no keys for a terminal it forgot, so the plaintext unknown-session is the answer.
        it('answers a sealed resume for a terminal this daemon no longer has with unknown-session', async () => {
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            const sessionId = 'v2-gone-1';
            const opener = boundOpen(machine);
            const ack = await open(machine, sessionId, opener.params);
            const terminal = clientOf(sessionId, opener.terminalKey, opener.terminalId, ack.caps.terminalBinding.proof);
            await getDaemonTerminalSession(sessionId)!.session.terminate();
            removeDaemonTerminalSession(sessionId);
            mockSocket.emit.mockClear();

            terminal.send({ kind: 'resume', rid: b64(16), afterSeq: 3 });

            expect(mockSocket.emit.mock.calls).toEqual([
                ['terminal-closed', { sessionId, reason: 'unknown-session' }],
            ]);
        });
    });

    // aplus-dev-studio specs/e2ee-machine-control-boundary 4b-3 preview stage 2.
    it('registers the sealed env spawn as a customer-bound machine method', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        expect((client as any).rpcHandlerManager.registerHandler).toHaveBeenCalledWith(
            'spawn-with-sealed-env', expect.any(Function), { customerBound: true },
        );
    });

    // aplus-dev-studio specs/e2ee-machine-control-boundary 4b-3 worktree.
    it('registers each worktree operation as a customer-bound machine method', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        for (const method of [
            'worktree:capability', 'worktree:prepare', 'worktree:create', 'worktree:status', 'worktree:remove', 'worktree:apply',
            'worktree:update', 'worktree:recover', 'worktree:adopt-check', 'worktree:publish', 'worktree:reconcile',
            'worktree:create-branch', 'worktree:prepare-conversation',
        ]) {
            expect((client as any).rpcHandlerManager.registerHandler).toHaveBeenCalledWith(
                method, expect.any(Function), { customerBound: true },
            );
        }
    });

    // aplus-dev-studio-desktop specs/terminal-remote-work-pc: the person's Desktop claims and answers `happy scode` requests.
    it('registersTheScodeRelayOnTheCustomerLaneOnlyWhenTheDaemonServesIt', () => {
        const base = { spawnSession: vi.fn(), stopSession: vi.fn(() => ({ stopped: true as const })), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: {} as any };
        const without = new ApiMachineClient('fake-token', makeMachine());
        without.setRPCHandlers(base);
        expect((without as any).rpcHandlerManager.registerHandler.mock.calls.map(([name]: [string]) => name)).not.toContain('scode-relay');
        const scodeRelay = vi.fn(async () => ({ ok: true }));
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers({ ...base, scodeRelay });
        expect((client as any).rpcHandlerManager.registerHandler).toHaveBeenCalledWith('scode-relay', scodeRelay, { customerBound: true });
        // specs/approved-folder-roots R15: the person's Desktop manages this PC's folders on the same lane.
        expect((without as any).rpcHandlerManager.registerHandler.mock.calls.map(([name]: [string]) => name)).not.toContain('approved-folders:remote-v1');
        const remoteFolders = vi.fn(async () => ({ ok: true }));
        const managing = new ApiMachineClient('fake-token', makeMachine());
        managing.setRPCHandlers({ ...base, remoteFolders });
        expect((managing as any).rpcHandlerManager.registerHandler).toHaveBeenCalledWith('approved-folders:remote-v1', remoteFolders, { customerBound: true });
    });

    // aplus-dev-studio-desktop ADR-085: a strict machine's AI browser console rides the customer-key lane only.
    it('registers the sealed AI browser console as a customer-bound machine method', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        expect((client as any).rpcHandlerManager.registerHandler).toHaveBeenCalledWith(
            'agent-browser:console-http-v1', expect.any(Function), { customerBound: true, ownNonceBudget: true },
        );
    });

    it('registers dependency reclaim on the authenticated machine RPC surface', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        expect((client as any).rpcHandlerManager.registerHandler).toHaveBeenCalledWith(
            'worktree-dependencies:reclaim', expect.any(Function),
        );
    });

    it('registers the machine-scoped Claude session transfer RPC', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const manager = (client as any).rpcHandlerManager;

        expect(manager.registerHandler).toHaveBeenCalledWith(
            'claude-session-transfer',
            expect.any(Function),
        );
    });

    it('registers the machine-scoped Codex thread transfer RPC', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const manager = (client as any).rpcHandlerManager;

        expect(manager.registerHandler).toHaveBeenCalledWith(
            'codex-thread-transfer',
            expect.any(Function),
        );
    });

    it('registers the daemon session state reader on the machine RPC surface', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const daemonSessionState = vi.fn();
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(() => ({ stopped: true as const })),
            requestShutdown: vi.fn(),
            portRegistry: {} as any,
            aiCredentialRuntime: {} as any,
            daemonSessionState,
        });
        expect((client as any).rpcHandlerManager.registerHandler).toHaveBeenCalledWith(
            'daemon-session-state', daemonSessionState,
        );
    });

    // aplus-dev-studio specs/agent-app-session-prewarm D7 — the platform hands a warm app session its turn grant here.
    it('registers the warm app turn grant RPC only when the daemon serves it', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const appWarmTurn = vi.fn();
        client.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(() => ({ stopped: true as const })), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: {} as any, appWarmTurn,
        });
        expect((client as any).rpcHandlerManager.registerHandler).toHaveBeenCalledWith('app-warm-turn', appWarmTurn);

        const plain = new ApiMachineClient('fake-token', makeMachine());
        plain.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(() => ({ stopped: true as const })), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: {} as any,
        });
        expect((plain as any).rpcHandlerManager.registerHandler.mock.calls.some(([name]: [string]) => name === 'app-warm-turn')).toBe(false);
    });

    it('answers whether a browser task of a session waits for the user, only on a machine with the browser runtime', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const manager = (client as any).rpcHandlerManager;
        const browserSessionWaiting = vi.fn(async (sessionId: string) => sessionId === 'session-1');
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(() => ({ stopped: true as const })),
            requestShutdown: vi.fn(),
            portRegistry: {} as any,
            aiCredentialRuntime: {} as any,
            browserSessionWaiting,
        });
        const handler = manager.registerHandler.mock.calls.find(([name]: [string]) => name === 'browser-session-waiting')?.[1];
        expect(await handler({ sessionId: 'session-1' })).toEqual({ waiting: true });
        expect(await handler({ sessionId: 'session-2' })).toEqual({ waiting: false });
        await expect(handler({ sessionId: '' })).rejects.toThrow(/sessionId/);
        await expect(handler(null)).rejects.toThrow(/sessionId/);

        const plain = new ApiMachineClient('fake-token', makeMachine());
        plain.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(() => ({ stopped: true as const })),
            requestShutdown: vi.fn(),
            portRegistry: {} as any,
            aiCredentialRuntime: {} as any,
        });
        expect((plain as any).rpcHandlerManager.registerHandler.mock.calls.some(([name]: [string]) => name === 'browser-session-waiting')).toBe(false);
    });

    it('registers the checkpoint daemon RPC surface', () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const manager = (client as any).rpcHandlerManager;
        const checkpoint = {
            status: vi.fn(),
            list: vi.fn(),
            preview: vi.fn(),
            diff: vi.fn(),
            retireWorktree: vi.fn(),
            execute: vi.fn(),
            cancel: vi.fn(),
            retry: vi.fn(),
            decision: vi.fn(),
            restart: vi.fn(),
            refresh: vi.fn(),
        };

        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(() => ({ stopped: true as const })),
            requestShutdown: vi.fn(),
            portRegistry: {} as any,
            aiCredentialRuntime: {} as any,
            checkpoint,
        });

        for (const method of Object.keys(checkpoint) as Array<keyof typeof checkpoint>) {
            expect(manager.registerHandler).toHaveBeenCalledWith(
                `checkpoint:${method === 'retireWorktree' ? 'retire-worktree' : method}`,
                checkpoint[method],
            );
        }
    });

    it.each(['vm', 'mac', 'shared'])('requires the %s binding and forwards it only on the internal launch symbol', async kind => {
        const machine = makeMachine();
        const guest = kind + ':["org","me","p"]';
        const client = new ApiMachineClient('fake-token', machine, undefined, undefined, { status: 'running', iosSimulatorAccess: guest });
        const dispatched = vi.fn();
        client.setRPCHandlers({
            spawnSession: async options => {
                dispatched(options[simulatorLaunch]);
                return { type: 'success', sessionId: 'session-1' };
            },
            stopSession: vi.fn(() => ({ stopped: true as const })), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: {} as any,
        });
        const spawn = (client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'spawn-happy-session')[1];
        const root = { directory: '/work', agent: 'codex', sessionSource: 'user', mcpConfigProjectId: 'p',
            environmentVariables: { SAYCODE_AGENT_DEPTH: '0', HAPPY_PROJECT_SANDBOX_CONFIG: '{"enabled":true}' } };
        const target = { machineId: machine.id, projectId: 'p' };
        await expect(spawn({ ...root, iosSimulatorAccess: target })).rejects.toThrow('IOS_SIMULATOR_UNAVAILABLE');
        await spawn({ ...root, iosSimulatorAccess: { ...target, guest } });
        expect(dispatched).toHaveBeenCalledExactlyOnceWith(guest);
    });

    it('admits only the bound simulator request through the machine RPC and daemon environment', async () => {
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine, undefined, undefined, { status: 'running', iosSimulatorAccess: 1 });
        const received: NodeJS.ProcessEnv[] = [];
        const dispatched = vi.fn();
        client.setRPCHandlers({
            spawnSession: async options => {
                dispatched();
                const env = buildSpawnRequestEnvironment({}, options.environmentVariables);
                applySimulatorLaunch(env, { requested: options[simulatorLaunch] === true,
                    managed: false, writeScope: false, staged: false, automation: false });
                received.push(env);
                return { type: 'success', sessionId: 'session-1' };
            },
            stopSession: vi.fn(() => ({ stopped: true as const })), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: {} as any,
        });
        const spawn = (client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'spawn-happy-session')[1];
        const root = { directory: '/work', agent: 'codex', sessionSource: 'user', mcpConfigProjectId: 'p', environmentVariables: {
            SAYCODE_AGENT_DEPTH: '0', SAYCODE_AGENT_ROOT: '/work', SAYCODE_AGENT_ENV: '1',
            HAPPY_PROJECT_SANDBOX_CONFIG: '{"enabled":true}', HAPPY_INITIAL_IOS_SIMULATOR: '1',
        } };
        const grant = { machineId: machine.id, projectId: 'p' };
        await spawn(root);
        await spawn({ ...root, iosSimulatorAccess: grant });
        expect(received[0]).not.toHaveProperty('HAPPY_INITIAL_IOS_SIMULATOR');
        expect(received[1]).toHaveProperty('HAPPY_INITIAL_IOS_SIMULATOR', '1');
        await expect(spawn({ ...root, iosSimulatorAccess: grant, parentSessionId: 'p' })).rejects.toThrow('IOS_SIMULATOR_UNAVAILABLE');
        await expect(spawn({ ...root, iosSimulatorAccess: grant, environmentVariables: { SAYCODE_AGENT_DEPTH: '0' } }))
            .rejects.toThrow('IOS_SIMULATOR_UNAVAILABLE');
        expect(dispatched).toHaveBeenCalledTimes(2);
        expect(received).toHaveLength(2);
    });

    it('validates and forwards additional directories through the spawn RPC result', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const manager = (client as any).rpcHandlerManager;
        const spawnSession = vi.fn(async () => ({
            type: 'success' as const,
            sessionId: 'session-1',
            additionalDirectories: {
                version: 1 as const,
                accepted: ['/home/user/frontend'],
                skipped: { missing: 1 },
            },
        }));
        client.setRPCHandlers({
            spawnSession,
            stopSession: vi.fn(() => ({ stopped: true as const })),
            requestShutdown: vi.fn(),
            portRegistry: {} as any,
            aiCredentialRuntime: {
                capture: vi.fn(), apply: vi.fn(), status: vi.fn(), rotation: vi.fn(),
            } as any,
        });
        const spawnHandler = manager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'spawn-happy-session')?.[1];

        await expect(spawnHandler({
            directory: '/home/user/primary',
            agent: 'claude',
            additionalDirectories: ['/home/user/frontend'],
        })).resolves.toEqual({
            type: 'success',
            sessionId: 'session-1',
            additionalDirectories: {
                version: 1,
                accepted: ['/home/user/frontend'],
                skipped: { missing: 1 },
            },
        });
        expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            additionalDirectories: ['/home/user/frontend'],
        }));
    });

    it('exports a Codex account pool through the credential RPC when optional settings are absent', async () => {
        const accounts = { version: 3, activeIndex: 0, accounts: [
            { accountId: 'account-1', refreshToken: 'fixture-refresh', addedAt: 1, lastUsed: 1 },
        ] };
        const poolPath = join('/fixed/codex', 'multi-auth', 'openai-codex-accounts.json');
        const readFile = vi.fn(async (filePath: string) => {
            if (filePath === join('/global/node_modules', 'codex-multi-auth', 'package.json')) {
                return JSON.stringify({ version: '2.16.0' });
            }
            if (filePath === poolPath) return JSON.stringify(accounts);
            throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        });
        const writeFile = vi.fn(async () => undefined);
        const runtime = createAiCredentialRuntime({
            homeDir: '/home/operator', now: () => 0, env: { CODEX_HOME: '/fixed/codex' },
            execFile: vi.fn(async (command: string) => ({
                stdout: command === 'npm' ? '/global/node_modules\n' : '2.16.0\n', stderr: '',
            })),
            readFile, writeFile, readdir: vi.fn(async () => []),
            mkdir: vi.fn(async () => undefined), rename: vi.fn(async () => undefined),
            chmod: vi.fn(async () => undefined), rm: vi.fn(async () => undefined),
            makeTempDir: vi.fn(async () => '/unused'),
            lockCredentialFile: (_path, work) => work(),
            supervisor: {
                enable: vi.fn(async () => undefined), stop: vi.fn(async () => undefined),
                status: vi.fn(() => ({ state: 'stopped' as const, lastErrorKind: null })),
            },
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: runtime,
        });
        const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'ai-credential:export')?.[1];

        expect(handler).toBeTypeOf('function');
        const captured = await handler({ provider: 'codex' });

        expect(captured.provider).toBe('codex');
        expect(JSON.parse(captured.payload)).toEqual({
            version: 1, kind: 'codex-multi-auth', packageVersion: '2.16.0', accounts,
            settings: { version: 1, pluginConfig: {} },
        });
        // Optional live-login freshness is checked; a missing auth file leaves the pool unchanged.
        expect(readFile).toHaveBeenCalledWith(join('/fixed/codex', 'auth.json'));
        expect(writeFile).not.toHaveBeenCalled();
    });

    it('keeps legacy group-sync compatible and routes managed setup-token assignments to the bound lane',async()=>{
        const client=new ApiMachineClient('fake-token',makeMachine());
        const runtime={groupSync:vi.fn(async value=>value),setupTokenGroupSync:vi.fn(async value=>value),groupReceipt:vi.fn(async()=>({reconciled:true})),status:vi.fn(async()=>({installed:false}))};
        client.setRPCHandlers({spawnSession:vi.fn(),stopSession:vi.fn(),requestShutdown:vi.fn(),portRegistry:{} as any,aiCredentialRuntime:runtime as any});
        const handler=(method:string)=>(client as any).rpcHandlerManager.registerHandler.mock.calls.find(([name]:[string])=>name===method)[1];
        const input={version:1,scope:'company',provider:'claude',payload:JSON.stringify({accounts:[{credentialType:'oauth',email:'oauth@example.com'}]})};
        await handler('ai-credential:group-sync')(input);expect(runtime.groupSync).toHaveBeenCalledWith(input);
        const groupRegistration=(client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]:[string])=>method==='ai-credential:group-sync');
        expect(groupRegistration?.[2]).toBeUndefined();
        await expect(Promise.resolve().then(() => handler('ai-credential:group-sync')({ ...input, provider:'claude', payload:JSON.stringify({accounts:[{credentialType:'setup_token',managedAccountId:'managed-1'}]}) })))
            .rejects.toThrow('AI_GROUP_SETUP_TOKEN_REQUIRES_SEALED_RPC');
        const setupRegistration=(client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]:[string])=>method==='ai-credential:setup-token-group-sync');
        expect(setupRegistration?.[2]).toEqual({customerBound:true});
        await handler('ai-credential:setup-token-group-sync')({ version:1 });
        expect(runtime.setupTokenGroupSync).toHaveBeenCalledWith({ version:1 }, expect.any(String), expect.objectContaining({ keyId: expect.any(String) }));
        await handler('ai-credential:status')({provider:'claude'});expect(runtime.status).toHaveBeenCalledWith({provider:'claude'});
        expect(await handler('ai-credential:status')({provider:'claude',groupScope:'company'})).toEqual({reconciled:true});
        expect(runtime.groupReceipt).toHaveBeenCalledWith('company','claude');
    });

    it('routes the organization LLM endpoint sync to the runtime on the unbound lane the server cannot reach with its own key', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const runtime = { orgLlmEndpointSync: vi.fn(async () => ({ ok: true, generation: 4 })) };
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: runtime as any });
        const registration = (client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'ai-credential:org-llm-endpoint-sync');
        expect(registration).toBeDefined();
        // Not customer-bound (same as group-sync) and absent from SERVER_LANE_METHODS: the server key never reaches a token.
        expect(registration[2]).toBeUndefined();
        const params = { version: 1, companyId: 'c', userId: 'u', endpoint: {} };
        expect(await registration[1](params)).toEqual({ ok: true, generation: 4 });
        // The recipient opens an envelope relayed to a strict PC; it is the key the capability below advertises.
        expect(runtime.orgLlmEndpointSync).toHaveBeenCalledWith(params, expect.objectContaining({ keyId: expect.any(String), secretKey: expect.any(Uint8Array) }));
    });

    it('routes machine-scoped group receipts without changing the legacy status request', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const groupReceipt = vi.fn(async () => ({ reconciled: true }));
        const runtime = { groupReceipt, status: vi.fn(async () => ({ installed: false })) };
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: runtime as any });
        const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls.find(([method]: [string]) => method === 'ai-credential:status')?.[1];

        await handler({ provider: 'claude', groupScope: 'company', principalType: 'machine', machineId: 'machine-1' });

        expect(groupReceipt).toHaveBeenCalledWith('company', 'claude', { principalType: 'machine', machineId: 'machine-1' });
        expect(runtime.status).not.toHaveBeenCalled();
    });

    it('routes Codex recovery through the credential runtime without logging its payload', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const repairCodex = vi.fn(async () => ({ provider: 'codex', configured: true }));
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: { repairCodex } as any });
        const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'ai-credential:repair-codex')?.[1];
        expect(handler).toBeTypeOf('function');
        const input = { provider: 'codex', payload: 'encrypted-transport-only-secret' };
        await expect(handler(input)).resolves.toEqual({ provider: 'codex', configured: true });
        expect(repairCodex).toHaveBeenCalledExactlyOnceWith(input);
        expect(JSON.stringify([vi.mocked(logger.debug).mock.calls, vi.mocked(logger.debugLargeJson).mock.calls])).not.toContain(input.payload);
    });

    it('routes the Codex owner refresh through the credential runtime without logging its payload', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const result = { provider: 'codex', refreshedAccountIds: ['account-a'], failedAccounts: [], payload: 'access-only-bundle-secret' };
        const refreshCodexOwner = vi.fn(async () => result);
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: { refreshCodexOwner } as any });
        const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'ai-credential:refresh-codex-owner')?.[1];
        expect(handler).toBeTypeOf('function');
        const input = { provider: 'codex', thresholdMs: 1000 };
        await expect(handler(input)).resolves.toEqual(result);
        expect(refreshCodexOwner).toHaveBeenCalledExactlyOnceWith(input);
        expect(JSON.stringify([vi.mocked(logger.debug).mock.calls, vi.mocked(logger.debugLargeJson).mock.calls])).not.toContain(result.payload);
    });

    it('routes the Claude owner refresh through the credential runtime without logging its payload', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const result = { provider: 'claude', payload: 'access-only-bundle-secret' };
        const refreshClaudeOwner = vi.fn(async () => result);
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: { refreshClaudeOwner } as any });
        const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'ai-credential:refresh-claude-owner')?.[1];
        expect(handler).toBeTypeOf('function');
        const input = { provider: 'claude', thresholdMs: 1000 };
        await expect(handler(input)).resolves.toEqual(result);
        expect(refreshClaudeOwner).toHaveBeenCalledExactlyOnceWith(input);
        expect(JSON.stringify([vi.mocked(logger.debug).mock.calls, vi.mocked(logger.debugLargeJson).mock.calls])).not.toContain(result.payload);
    });

    it('exposes additive credential capability without receiving credentials', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const capabilities = vi.fn(() => ({ version: 1, applyModes: ['merge', 'replace'] }));
        client.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            portRegistry: {} as any,
            aiCredentialRuntime: { capabilities } as any,
        });
        const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'ai-credential:capabilities')?.[1];
        await expect(handler({})).resolves.toEqual({ version: 1, applyModes: ['merge', 'replace'], orgEndpointSubagentReason: 'ORG_LLM_ENDPOINT_MACHINE_KEY_REQUIRED',
            orgLlmEndpointSealedSync: { version: 1, keyId: expect.any(String), publicKey: expect.any(String) } });
        // The handler passes this machine's id so collector capability can be machine-scoped.
        expect(capabilities).toHaveBeenCalledWith(expect.any(String));
    });

    it('registers the org coordinator and advertises its separate version without invoking ordinary spawn', async () => {
        const machine = makeMachine(); machine.encryptionVariant = 'dataKey';
        const client = new ApiMachineClient('fake-token', machine), spawnSession = vi.fn();
        const result = { ok: true, operationId: 'operation', sessionId: 'child', endpointId: 'endpoint' };
        const spawn = vi.fn(async () => result);
        client.setRPCHandlers({ spawnSession, stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any,
            aiCredentialRuntime: { capabilities: async () => ({ version: 1, orgLlmEndpointVersion: 1 }) } as any,
            orgSubagent: { spawn, capabilities: async () => ({ orgEndpointSubagentVersion: 1 }) } as any });
        const handlers = new Map((client as any).rpcHandlerManager.registerHandler.mock.calls);
        expect(await (handlers.get('spawn-org-endpoint-subagent') as any)({ operationId: 'operation' })).toEqual(result);
        expect(spawn).toHaveBeenCalledWith({ operationId: 'operation' }); expect(spawnSession).not.toHaveBeenCalled();
        expect(await (handlers.get('ai-credential:capabilities') as any)({})).toMatchObject({ orgEndpointSubagentVersion: 1 });
    });

    it('advertises a sealed assignment recipient only for supported runtimes and rotates it per client incarnation', async () => {
        const runtime = {
            capabilities: vi.fn(async () => ({ version: 1, setupTokenVersion: 1, setupTokenStatusVersion: 1 })),
            setupTokenGroupSync: vi.fn(), groupSync: vi.fn(), status: vi.fn(), groupReceipt: vi.fn(),
        } as any;
        const makeClient = () => {
            const client = new ApiMachineClient('fake-token', makeMachine());
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: runtime });
            return (client as any).rpcHandlerManager.registerHandler.mock.calls
                .find(([method]: [string]) => method === 'ai-credential:capabilities')[1] as () => Promise<Record<string, unknown>>;
        };
        const first = await makeClient()();
        const second = await makeClient()();
        expect(first).toMatchObject({ setupTokenAssignmentVersion: 1, setupTokenSealedPayloadVersion: 1, sharedMachineSetupTokenVersion: 1, setupTokenRecipient: { keyId: expect.any(String), publicKey: expect.any(String) } });
        expect(second).toMatchObject({ setupTokenRecipient: { keyId: expect.any(String), publicKey: expect.any(String) } });
        expect((first.setupTokenRecipient as { keyId: string }).keyId).not.toBe((second.setupTokenRecipient as { keyId: string }).keyId);
    });

    it('offers its key for a sealed organization endpoint even where setup-tokens are unsupported', async () => {
        const deviceKeys = { signing: nacl.sign.keyPair(), recipient: nacl.box.keyPair() };
        const client = new ApiMachineClient('fake-token', makeMachine(), deviceKeys);
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any,
            aiCredentialRuntime: { capabilities: vi.fn(async () => ({ version: 1, orgLlmEndpointVersion: 1 })) } as any });
        const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls.find(([method]: [string]) => method === 'ai-credential:capabilities')[1];
        const answer = await handler();
        expect(answer.orgLlmEndpointSealedSync).toEqual({ version: 1, keyId: expect.stringMatching(/^[a-f0-9]{64}$/), publicKey: Buffer.from(deviceKeys.recipient.publicKey).toString('base64') });
        expect(answer).not.toHaveProperty('setupTokenRecipient');
    });

    it('keeps the persistent recipient and publishes only public device keys across client restarts', async () => {
        const deviceKeys = { signing: nacl.sign.keyPair(), recipient: nacl.box.keyPair() };
        const runtime = { capabilities: vi.fn(async () => ({ setupTokenVersion: 1, setupTokenStatusVersion: 1 })) } as any;
        const capabilities = async () => {
            const client = new ApiMachineClient('fake-token', makeMachine(), deviceKeys);
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: runtime });
            const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls.find(([method]: [string]) => method === 'ai-credential:capabilities')[1];
            return handler();
        };
        const first = await capabilities(), second = await capabilities();
        expect(first.setupTokenRecipient).toEqual(second.setupTokenRecipient);
        expect(first.setupTokenRecipient.publicKey).toBe(Buffer.from(deviceKeys.recipient.publicKey).toString('base64'));
        expect(first.deviceKeyVersion).toBe(1);
        expect(first.recipientPublicKey).toBe(Buffer.from(deviceKeys.recipient.publicKey).toString('base64url'));
        expect(first.deviceSigningPublicKey).toBe(Buffer.from(deviceKeys.signing.publicKey).toString('base64url'));
        expect(JSON.stringify(first)).not.toContain(Buffer.from(deviceKeys.signing.secretKey).toString('base64url'));
        expect(JSON.stringify(first)).not.toContain(Buffer.from(deviceKeys.recipient.secretKey).toString('base64'));
    });

    it('rejects malformed additional directories before spawning', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const manager = (client as any).rpcHandlerManager;
        const spawnSession = vi.fn();
        client.setRPCHandlers({
            spawnSession,
            stopSession: vi.fn(() => ({ stopped: true as const })),
            requestShutdown: vi.fn(),
            portRegistry: {} as any,
            aiCredentialRuntime: {
                capture: vi.fn(), apply: vi.fn(), status: vi.fn(), rotation: vi.fn(),
            } as any,
        });
        const spawnHandler = manager.registerHandler.mock.calls
            .find(([method]: [string]) => method === 'spawn-happy-session')?.[1];

        await expect(spawnHandler({
            directory: '/home/user/primary',
            agent: 'claude',
            additionalDirectories: ['relative/path'],
        })).rejects.toThrow('Additional directories')
        expect(spawnSession).not.toHaveBeenCalled();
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

        /*
         * specs/machine-socket-duplicate-registration/ AC1 — that dial has not
         * come back yet, and the next tick must not stack a second one on top
         * of it. Overlapping dials are what left the server holding several
         * live sockets for one daemon.
         */
        await vi.advanceTimersByTimeAsync(2000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);

        // Once the dial resolves, the cadence carries on at its next tick.
        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
        await vi.advanceTimersByTimeAsync(2000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(2);

        client.shutdown();
    });

    /*
     * The guard must not become a new way to never reconnect: socket.io
     * normally resolves a dial with `connect` or `connect_error`, but a
     * handshake that hangs fires neither. AC2.
     */
    it('dials again when a dial goes unanswered past its budget', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();

        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
        await vi.advanceTimersByTimeAsync(1000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);

        // No connect, no connect_error — nothing at all comes back.
        await vi.advanceTimersByTimeAsync(RECONNECT_DIAL_TIMEOUT_MS + RECONNECT_MAX_DELAY_MS);
        expect(mockSocket.connect.mock.calls.length).toBeGreaterThan(1);

        client.shutdown();
    });

    /*
     * A machine that says it is not ready to dial — a closed lid, a laptop that
     * has not finished waking — is not a failed dial, so `reconnectAttempts`
     * never moves and the backoff cannot pace that branch. Rescheduling from
     * the backoff there re-asks `shouldReconnect()` every base delay for as
     * long as the machine stays shut, and the predicate is not free: on macOS
     * it starts `ioreg` and `system_profiler`.
     */
    it('polls the not-ready check on its own clock rather than at the base delay', async () => {
        vi.useFakeTimers();
        mockShouldReconnect.mockReturnValue(false);

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();

        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
        mockShouldReconnect.mockClear();

        const window = 60_000;
        await vi.advanceTimersByTimeAsync(window);

        // Jitter is pinned to its top of range in beforeEach, so every delay is
        // its nominal value: one window at RECONNECT_NOT_READY_POLL_MS is ~20
        // looks, against ~60 if this branch reused reconnectDelayMs(0).
        const looks = mockShouldReconnect.mock.calls.length;
        const expected = window / RECONNECT_NOT_READY_POLL_MS;
        expect(looks).toBeLessThanOrEqual(expected + 1);
        // Not-ready must not end the cadence either — it still has to notice
        // the moment the machine becomes ready.
        expect(looks).toBeGreaterThanOrEqual(expected - 1);
        // And nothing was dialled while the machine said it was not ready.
        expect(mockSocket.connect).not.toHaveBeenCalled();

        client.shutdown();
    });

    /*
     * The readiness check runs `ioreg` on macOS and can take seconds, so the
     * socket may connect, drop or be shut down while it is still pending.
     */
    it('does not stack a second cadence while the readiness check is pending', async () => {
        vi.useFakeTimers();
        const answers: Array<(ready: boolean) => void> = [];
        mockShouldReconnect.mockImplementation(() => new Promise<boolean>(resolve => { answers.push(resolve); }));

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
        await vi.advanceTimersByTimeAsync(1_000);
        expect(answers).toHaveLength(1);

        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(answers).toHaveLength(1);

        answers[0](true);
        await vi.advanceTimersByTimeAsync(0);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);

        client.shutdown();
    });

    it('does not dial after a shutdown that arrives during the readiness check', async () => {
        vi.useFakeTimers();
        let answer!: (ready: boolean) => void;
        mockShouldReconnect.mockImplementation(() => new Promise<boolean>(resolve => { answer = resolve; }));

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
        await vi.advanceTimersByTimeAsync(1_000);

        client.shutdown();
        answer(true);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    /*
     * The reconnect paths above are edge-triggered: they only run because
     * `connect_error` or `disconnect` fired. A missed edge therefore leaves a
     * daemon that is alive, heartbeating to its local state file, and holding
     * no socket at all — with nothing anywhere that ever notices. That is the
     * shape of the incident these tests exist for, so they drive the socket
     * down without emitting any edge event and assert recovery anyway.
     */
    it('reconnects a socket that never came up, with no edge event to trigger it', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();

        // Deliberately no connect_error and no disconnect: nothing is
        // retrying, and before the supervisor's first look nothing can be.
        await vi.advanceTimersByTimeAsync(29_000);
        expect(mockSocket.connect).not.toHaveBeenCalled();

        // The tick lands and starts the ordinary cadence with its 1s first dial.
        await vi.advanceTimersByTimeAsync(2_000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);

        // Still single-flight: the recovered cadence is the same cadence.
        await vi.advanceTimersByTimeAsync(3_000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);

        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
        await vi.advanceTimersByTimeAsync(2_000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(2);

        client.shutdown();
    });

    /*
     * shutdown() 은 socket.close() 를 부르고, 그것이 disconnect 를 발생시킨다.
     * 그 핸들러가 재연결 cadence 를 다시 켜면 종료 절차가 이벤트 루프를 놓지
     * 못하고 run.ts 의 1초 fallback 에 걸려 `forcing exit with code 1` 로 끝난다.
     * 강제 종료는 정리를 건너뛰므로 서버는 소켓이 죽은 줄 ping 예산이 다 될
     * 때까지 모르고, 재시작 한 번이 필요 이상으로 긴 오프라인이 된다.
     */
    it('does not restart the reconnect cadence while shutting down', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        client.shutdown();

        // socket.close() 가 실제로 부르는 그 이벤트.
        emitSocketEvent('disconnect', 'io client disconnect');

        await vi.advanceTimersByTimeAsync(60_000);
        expect(mockSocket.connect).not.toHaveBeenCalled();
        expect(client.getConnectionHealth().reconnecting).toBe(false);
    });

    it('stays shut down even if a later connect_error arrives', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        client.shutdown();
        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));

        await vi.advanceTimersByTimeAsync(60_000);
        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    it('reports how long the machine socket has been down', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();

        await vi.advanceTimersByTimeAsync(90_000);

        expect(client.getConnectionHealth()).toEqual({
            connected: false,
            reconnecting: true,
            disconnectedForMs: 90_000
        });

        client.shutdown();
    });

    it('leaves a healthy socket alone', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        mockSocket.connected = true;

        await vi.advanceTimersByTimeAsync(5 * 60_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
        expect(client.getConnectionHealth()).toEqual({
            connected: true,
            reconnecting: false,
            disconnectedForMs: null
        });

        client.shutdown();
    });

    /*
     * The supervisor's log line is the only evidence that an edge was missed,
     * so it has to stay rare enough to read as a defect. A server that is
     * simply down produces a retry cadence and no such line.
     */
    it('stays quiet while a retry is already in flight', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));

        await vi.advanceTimersByTimeAsync(5 * 60_000);

        expect(repairLogs()).toHaveLength(0);

        client.shutdown();
    });

    it('reports the missed edge once, not on every tick', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();

        await vi.advanceTimersByTimeAsync(5 * 60_000);

        // Repaired on the first tick; every tick after it finds a live
        // retry cadence and says nothing.
        expect(repairLogs()).toHaveLength(1);

        client.shutdown();
    });

    it('stops supervising once the managed credential is gone', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        client.stopForExpiredCredential();

        await vi.advanceTimersByTimeAsync(5 * 60_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
        // And it stops calling itself broken. A client that is deliberately
        // finished must go quiet, or its log drowns the machines that are
        // genuinely stuck.
        expect(repairLogs()).toHaveLength(0);
    });

    it('stops supervising after shutdown', async () => {
        vi.useFakeTimers();

        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        client.shutdown();

        await vi.advanceTimersByTimeAsync(5 * 60_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    it('publishes the current process caller-grant key after a daemon-state CAS conflict', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const currentKey = nacl.box.keyPair();
        const previousKey = nacl.box.keyPair();
        const machine = makeMachine();
        machine.daemonState = { status: 'offline', mcpCallerGrantPublicKey: encodeBase64(currentKey.publicKey) };
        let stateUpdates = 0;
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-state') {
                if (++stateUpdates === 1) return {
                    result: 'version-mismatch', version: 1,
                    daemonState: encodeBase64(encrypt(machine.encryptionKey, machine.encryptionVariant, {
                        status: 'running', mcpCallerGrantPublicKey: encodeBase64(previousKey.publicKey),
                    })),
                };
                return { result: 'success', version: 2, daemonState: data.daemonState };
            }
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            return { result: 'success' };
        });
        const client = new ApiMachineClient('fake-token', machine);
        try {
            client.connect();
            emitSocketEvent('connect');
            await vi.advanceTimersByTimeAsync(1_000);
            expect(stateUpdates).toBe(2);
            // Desktop seals a fresh project grant to the advertised key; the running daemon must open it.
            const grant = Buffer.from(JSON.stringify({ version: 1, userId: 'fixture-user', machineId: machine.id,
                projectId: 'fixture-project', iat: 0, exp: 60_000, nonce: 'fixture-nonce' })).toString('base64url') + '.fixture-signature';
            const ephemeral = nacl.box.keyPair();
            const nonce = nacl.randomBytes(nacl.box.nonceLength);
            const advertisedKey = new Uint8Array(Buffer.from(machine.daemonState!.mcpCallerGrantPublicKey!, 'base64'));
            const cipher = nacl.box(new TextEncoder().encode(grant), nonce, advertisedKey, ephemeral.secretKey);
            const envelope = Buffer.concat([Buffer.from(ephemeral.publicKey), Buffer.from(nonce), Buffer.from(cipher)]).toString('base64');
            const consumer = new McpCallerGrantEnvelopeConsumer({ machineId: machine.id, secretKey: currentKey.secretKey, now: () => 0 });
            expect(consumer.consume(envelope, { projectId: 'fixture-project' })).toEqual({ ok: true, grant });
            expect(machine.daemonState!.mcpCallerGrantPublicKey).toBe(encodeBase64(currentKey.publicKey));
        } finally { client.shutdown(); }
    });

    it('publishes runtime activity on the encrypted daemon heartbeat', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        client.setRuntimeActivityProvider(() => ({
            activeSessionCount: 2,
            activeAutomationCount: 1,
        }));
        client.connect();

        socketHandlers.connect![0]!();
        await vi.advanceTimersByTimeAsync(20_000);

        // Written on the connect tick; the unchanged activity at 20 s is not rewritten (V6-5, see 'keep-alive writes').
        expect(machine.daemonState?.activity).toEqual({
            activeSessionCount: 2,
            activeAutomationCount: 1,
            reportedAt: 0,
        });
        client.shutdown();
    });

    describe('keep-alive writes (specs/platform-speed-optimization V6-5)', () => {
        const startKeepAlive = (activity: () => { activeSessionCount: number; activeAutomationCount: number }) => {
            vi.useFakeTimers();
            vi.setSystemTime(0);
            mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
                if (event === 'machine-update-state') return { result: 'success', version: 1, daemonState: data.daemonState };
                if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
                return { result: 'success' };
            });
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.setRuntimeActivityProvider(activity);
            client.connect();
            socketHandlers.connect![0]!();
            return { machine, client };
        };
        const stateWrites = () => mockSocket.emitWithAck.mock.calls.filter(([event]: [string]) => event === 'machine-update-state').length;
        const aliveBeats = () => mockSocket.emit.mock.calls.filter(([event]: [string]) => event === 'machine-alive').length;

        it('skips an unchanged daemon state but rewrites it once a minute so its report time stays fresh', async () => {
            const { machine, client } = startKeepAlive(() => ({ activeSessionCount: 1, activeAutomationCount: 0 }));
            try {
                await vi.advanceTimersByTimeAsync(1);
                const writes = stateWrites();
                await vi.advanceTimersByTimeAsync(120_000);
                // Ticks at 20 … 120 s after the connect tick: written at 60 and 120 s only. The liveness beat still goes every tick.
                expect(stateWrites() - writes).toBe(2);
                expect(aliveBeats()).toBe(7);
                expect(machine.daemonState?.activity?.reportedAt).toBe(120_000);
            } finally { client.shutdown(); }
        });

        it('writes on the next tick when the activity changes', async () => {
            let sessions = 1;
            const { machine, client } = startKeepAlive(() => ({ activeSessionCount: sessions, activeAutomationCount: 0 }));
            try {
                await vi.advanceTimersByTimeAsync(1);
                const writes = stateWrites();
                await vi.advanceTimersByTimeAsync(20_000);
                expect(stateWrites()).toBe(writes);
                sessions = 2;
                await vi.advanceTimersByTimeAsync(20_000);
                expect(stateWrites()).toBe(writes + 1);
                expect(machine.daemonState?.activity).toEqual({ activeSessionCount: 2, activeAutomationCount: 0, reportedAt: 40_000 });
            } finally { client.shutdown(); }
        });

        it('checks the installed CLIs once a minute, not on every tick', async () => {
            const { client } = startKeepAlive(() => ({ activeSessionCount: 0, activeAutomationCount: 0 }));
            try {
                await vi.advanceTimersByTimeAsync(1);
                vi.mocked(detectCLIAvailability).mockClear();
                await vi.advanceTimersByTimeAsync(120_000);
                // Ticks at 20 … 120 s after the connect tick: detected at 60 and 120 s.
                expect(vi.mocked(detectCLIAvailability)).toHaveBeenCalledTimes(2);
            } finally { client.shutdown(); }
        });

        it('writes and detects on every tick when HAPPY_DISABLE_MACHINE_STATE_DIET is set', async () => {
            (configuration as { disableMachineStateDiet?: boolean }).disableMachineStateDiet = true;
            const { client } = startKeepAlive(() => ({ activeSessionCount: 1, activeAutomationCount: 0 }));
            try {
                await vi.advanceTimersByTimeAsync(1);
                const writes = stateWrites();
                vi.mocked(detectCLIAvailability).mockClear();
                await vi.advanceTimersByTimeAsync(120_000);
                expect(stateWrites() - writes).toBe(6);
                expect(vi.mocked(detectCLIAvailability)).toHaveBeenCalledTimes(6);
            } finally {
                client.shutdown();
                delete (configuration as { disableMachineStateDiet?: boolean }).disableMachineStateDiet;
            }
        });
    });

    it.each(['available', 'absent', 'managed'])('publishes daemon session state capability only with a usable reader: %s', async (mode) => {
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        // Stale metadata must be cleared when this process cannot serve the RPC.
        if (mode !== 'available') machine.metadata!.daemonSessionState = { version: 1 };
        const client = new ApiMachineClient('fake-token', machine);
        client.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: {} as any,
            ...(mode !== 'absent' ? { daemonSessionState: vi.fn() } : {}),
        });
        // The dispatch allowlist is exercised with the real manager in daemonSessionState.test.ts.
        if (mode === 'managed') client.setManagedRuntime({} as any);
        client.connect();
        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.daemonSessionState).toEqual(
            mode === 'available' ? { version: 1 } : undefined,
        ));
        client.shutdown();
    });

    it('publishes autonomous quality-gate capability on the first connection', async () => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
            portRegistry: {} as any,
            aiCredentialRuntime: {} as any,
            autonomousQualityGate: {
                start: vi.fn(), status: vi.fn(), control: vi.fn(),
            },
        });
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.autonomousQualityGateSupport).toEqual({
            apiVersion: 1,
            rpcAvailable: true,
        }));

        client.shutdown();
    });

    it('advertises channel support on a machine registered before the advertisement existed', async () => {
        // POST /v1/machines keeps an existing machine's metadata, so the startup metadata that
        // carries `channelSupport` never reaches a machine first registered by an older daemon.
        // Desktop refuses every messenger turn on such a machine as DAEMON_TOO_OLD.
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        expect(machine.metadata?.channelSupport).toBeUndefined();
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.channelSupport).toEqual(CHANNEL_SUPPORT_CAPABILITY));

        client.shutdown();
    });

    it('advertises AI auth selection on a machine registered before the advertisement existed', async () => {
        // Same registration gap as channel support: without the capability the web UI hides the
        // credential picker and refuses a spawn that carries a selection.
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        expect(machine.metadata?.aiAuthSelection).toBeUndefined();
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.aiAuthSelection).toEqual(AI_AUTH_SELECTION_CAPABILITY));

        client.shutdown();
    });

    // aplus-dev-studio specs/e2ee-machine-control-boundary R18 — clients bind requests only for
    // a daemon that says it reads them, in metadata only the machine key opens.
    it('advertises bound requests on a machine registered before the advertisement existed', async () => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        expect(machine.metadata?.rpcBinding).toBeUndefined();
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.rpcBinding).toEqual(RPC_BINDING_CAPABILITY));

        client.shutdown();
    });

    // aplus-dev-studio specs/claude-cli-benchmark-followups R5 — Desktop sends `attemptId` only to a
    // daemon that says it answers resends; an existing machine keeps its first metadata.
    it('advertises write attempts on a machine registered before the advertisement existed', async () => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        expect(machine.metadata?.writeFileAttempt).toBeUndefined();
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.writeFileAttempt).toEqual(WRITE_FILE_ATTEMPT_CAPABILITY));

        client.shutdown();
    });

    // aplus-dev-studio specs/agent-app-api — the server asks for a session key only from a daemon that says it
    // returns one; a strict machine never does, its contract being that the server cannot read session content.
    it.each([
        { mode: undefined, advertised: { version: 1 } },
        { mode: 'strict' as const, advertised: undefined },
    ])('advertises spawnSessionKey only off strict machine control ($mode)', async ({ mode, advertised }) => {
        const control = configuration as { machineControl?: 'compat' | 'strict' };
        if (mode) control.machineControl = mode;
        try {
            vi.useFakeTimers();
            const published: any[] = [];
            mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
                if (event === 'machine-update-metadata') {
                    published.push(data.metadata);
                    return { result: 'success', version: 1, metadata: data.metadata };
                }
                if (event === 'machine-update-state') {
                    return { result: 'success', version: 1, daemonState: data.daemonState };
                }
                return { result: 'success' };
            });
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();

            socketHandlers.connect![0]!();
            await vi.waitFor(() => expect(published.length).toBeGreaterThan(0));
            expect(machine.metadata?.spawnSessionKey).toEqual(advertised);

            client.shutdown();
        } finally {
            delete control.machineControl;
        }
    });

    // aplus-dev-studio specs/agent-app-api T5 — the server starts an app session only on a daemon that applies the
    // profile; an older one would drop the field and run the session with every tool of the machine.
    it('advertises the app profile', async () => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            if (event === 'machine-update-state') return { result: 'success', version: 1, daemonState: data.daemonState };
            return { result: 'success' };
        });
        const machine = makeMachine();
        expect(machine.metadata?.appProfile).toBeUndefined();
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.appProfile).toEqual({ version: 1 }));

        client.shutdown();
    });

    // aplus-dev-studio specs/agent-app-session-prewarm — only a daemon that serves the turn grant RPC starts warm sessions.
    it.each([[true, { version: 1 }], [false, undefined]])('advertises a warm app session when the turn grant RPC is served (%s)', async (served, advertised) => {
        vi.useFakeTimers();
        const published: any[] = [];
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') { published.push(data.metadata); return { result: 'success', version: 1, metadata: data.metadata }; }
            if (event === 'machine-update-state') return { result: 'success', version: 1, daemonState: data.daemonState };
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        client.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(() => ({ stopped: true as const })), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: {} as any, ...(served ? { appWarmTurn: vi.fn() } : {}),
        });
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(published.length).toBeGreaterThan(0));
        expect(machine.metadata?.appWarm).toEqual(advertised);

        client.shutdown();
    });

    // aplus-dev-studio specs/remote-file-list-pages — the web picks listFilesPage only on a
    // daemon that says it serves it; an older daemon answers only after the reconnect grace.
    it('advertises listFilesPage on a machine registered before the advertisement existed', async () => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        expect(machine.metadata?.listFilesPage).toBeUndefined();
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.listFilesPage).toEqual(LIST_FILES_PAGE_CAPABILITY));

        client.shutdown();
    });

    // aplus-dev-studio specs/work-machine-migration — Studio reads git status and AI usage with these
    // fixed reads instead of `bash` only on a daemon that says it serves them.
    it('serves and advertises the fixed git status and AI usage reads', async () => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        expect(machine.metadata?.fixedReadRpcs).toBeUndefined();
        const client = new ApiMachineClient('fake-token', machine);
        client.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: {} as any,
        });
        const registered = (client as any).rpcHandlerManager.registerHandler.mock.calls.map(([name]: [string]) => name);
        expect(registered).toEqual(expect.arrayContaining(['workspace-git-status', 'workspace-current-pr', 'machine-ai-usage', 'personal-ai-policy', 'agent-login-status', 'codex-cli-status']));
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.fixedReadRpcs).toEqual(FIXED_READ_RPCS_CAPABILITY));

        client.shutdown();
    });

    // The upgraded daemon is only an availability hint: a surviving session still needs its own marker.
    it('advertises machine availability without upgrading a surviving old session capability', async () => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        expect(machine.metadata?.permissionGrants).toBeUndefined();
        const oldSession = new ApiSessionClient('fake-token', {
            id: 'old-live-session', seq: 0, metadataVersion: 0, agentState: null, agentStateVersion: 0,
            encryptionKey: new Uint8Array(32), encryptionVariant: 'legacy',
            metadata: {
                path: '/tmp', host: 'localhost', machineId: machine.id, flavor: 'claude',
                homeDir: '/home/user', happyHomeDir: '/home/user/.happy',
                happyLibDir: '/home/user/.happy/lib', happyToolsDir: '/home/user/.happy/tools',
                runtimeCapabilities: { approvalLifecycle: 1 },
            },
        });
        const client = new ApiMachineClient('fake-token', machine);
        try {
            client.connect();
            socketHandlers.connect!.at(-1)!();
            await vi.waitFor(() => expect(machine.metadata?.permissionGrants).toEqual(BASH_PREFIX_MATCHER_CAPABILITY));
            expect(machine.metadata?.permissionGrants).toEqual({ bashPrefixMatcher: 'plain-v1' });
            expect(oldSession.getMetadata()?.machineId).toBe(machine.id);
            expect(oldSession.getMetadata()?.runtimeCapabilities).toEqual({ approvalLifecycle: 1 });
            expect(mockSocket.emitWithAck.mock.calls.some(([event]: [string]) => event === 'update-metadata')).toBe(false);
        } finally {
            client.shutdown();
            await oldSession.close();
        }
    });

    // aplus-dev-studio specs/e2ee-machine-control-boundary 4b-3 — the web starts a strict machine's
    // preview with a sealed env only on a daemon that says it opens one. An existing machine keeps
    // its first metadata, so the advertisement has to be republished; only a machine key opens it.
    it.each([
        { variant: 'dataKey' as const, expected: SEALED_SPAWN_ENV_CAPABILITY },
        { variant: 'legacy' as const, expected: undefined },
    ])('advertises sealed env spawns on a registered $variant machine only when it has a machine key', async ({ variant, expected }) => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = { ...makeMachine(), encryptionVariant: variant };
        machine.metadata = { ...machine.metadata!, sealedSpawnEnv: variant === 'legacy' ? SEALED_SPAWN_ENV_CAPABILITY : undefined };
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.rpcBinding).toEqual(RPC_BINDING_CAPABILITY));
        expect(machine.metadata?.sealedSpawnEnv).toEqual(expected);

        client.shutdown();
    });

    // aplus-dev-studio specs/e2ee-machine-control-boundary 4b-3 worktree — the result signature is keyed
    // from the machine key, so only a dataKey machine advertises worktree operations (and `workspace:*`, F6).
    it.each([
        { variant: 'dataKey' as const, expected: WORKTREE_OPS_CAPABILITY },
        { variant: 'legacy' as const, expected: undefined },
    ])('advertises worktree operations on a registered $variant machine only when it has a machine key', async ({ variant, expected }) => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = { ...makeMachine(), encryptionVariant: variant };
        machine.metadata = {
            ...machine.metadata!,
            worktreeOps: variant === 'legacy' ? WORKTREE_OPS_CAPABILITY : undefined,
            workspaceSync: variant === 'legacy' ? WORKSPACE_SYNC_CAPABILITY : undefined,
        };
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.rpcBinding).toEqual(RPC_BINDING_CAPABILITY));
        expect(machine.metadata?.worktreeOps).toEqual(expected);
        expect(machine.metadata?.workspaceSync).toEqual(expected ? WORKSPACE_SYNC_CAPABILITY : undefined);

        client.shutdown();
    });

    // aplus-dev-studio terminal-binding-strict-design §4-7 — the switch that turns clients to the
    // terminal contract v2: a dataKey machine that is not a managed runtime advertises it.
    it.each([
        { variant: 'dataKey' as const, managed: false, expected: TERMINAL_BINDING_CAPABILITY },
        { variant: 'legacy' as const, managed: false, expected: undefined },
        { variant: 'dataKey' as const, managed: true, expected: undefined },
    ])('advertises the terminal contract v2 on a $variant machine (managed: $managed)', async ({ variant, managed, expected }) => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            if (event === 'machine-update-state') return { result: 'success', version: 1, daemonState: data.daemonState };
            return { result: 'success' };
        });
        const machine = { ...makeMachine(), encryptionVariant: variant };
        machine.metadata = { ...machine.metadata!, terminalBinding: expected ? undefined : TERMINAL_BINDING_CAPABILITY };
        const client = new ApiMachineClient('fake-token', machine);
        if (managed) (client as any).managedHandlers = {};
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.terminalBinding).toEqual(expected));

        client.shutdown();
    });

    // aplus-dev-studio viewer-channel-strict-design §4-6 — the switch that turns clients to the sealed
    // remote-screen channel: only where viewer tunnels can end at it (a strict machine with a native viewer
    // stack the preview tunnel reaches) and a machine key exists to bind the open. Under compat the tunnel
    // still ends at websockify.
    it.each([
        { mode: 'strict' as const, variant: 'dataKey' as const, setup: {}, expected: VIEWER_CHANNEL_CAPABILITY },
        { mode: 'compat' as const, variant: 'dataKey' as const, setup: {}, expected: undefined },
        { mode: 'strict' as const, variant: 'legacy' as const, setup: {}, expected: undefined },
        { mode: 'strict' as const, variant: 'dataKey' as const, setup: { managedHandlers: {} }, expected: undefined },
        { mode: 'strict' as const, variant: 'dataKey' as const, setup: { browserSessionBroker: {} }, expected: undefined },
        { mode: 'strict' as const, variant: 'dataKey' as const, setup: { windowsStandaloneTrial: true }, expected: undefined },
    ])('advertises the sealed viewer channel on a $mode $variant machine ($setup)', async ({ mode, variant, setup, expected }) => {
        const control = configuration as { machineControl?: 'compat' | 'strict' };
        control.machineControl = mode;
        try {
            vi.useFakeTimers();
            mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
                if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
                if (event === 'machine-update-state') return { result: 'success', version: 1, daemonState: data.daemonState };
                return { result: 'success' };
            });
            const machine = { ...makeMachine(), encryptionVariant: variant };
            machine.metadata = { ...machine.metadata!, browserViewerChannel: expected ? undefined : VIEWER_CHANNEL_CAPABILITY };
            const client = new ApiMachineClient('fake-token', machine);
            Object.assign(client as any, setup);
            client.connect();

            socketHandlers.connect![0]!();
            await vi.waitFor(() => expect(machine.metadata?.browserViewerChannel).toEqual(expected));

            client.shutdown();
        } finally {
            delete control.machineControl;
        }
    });

    // aplus-dev-studio specs/cross-machine-agent-delegation R11 — only a daemon that wired the links advertises them.
    it.each([
        { available: true, managed: false, expected: { version: 1 } },
        { available: false, managed: false, expected: undefined },
        { available: true, managed: true, expected: undefined },
    ])('advertises agent delegation when wired (available: $available, managed: $managed)', async ({ available, managed, expected }) => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            if (event === 'machine-update-state') return { result: 'success', version: 1, daemonState: data.daemonState };
            return { result: 'success' };
        });
        const machine = { ...makeMachine(), encryptionVariant: 'dataKey' as const };
        machine.metadata = { ...machine.metadata!, agentDelegation: expected ? undefined : { version: 1 } };
        const client = new ApiMachineClient('fake-token', machine);
        (client as any).agentDelegationAvailable = available;
        if (managed) (client as any).managedHandlers = {};
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.agentDelegation).toEqual(expected));

        client.shutdown();
    });

    describe('channel host', () => {
        const advertisement = {
            protocolVersion: 1 as const,
            custody: 'available' as const,
            isolation: 'available' as const,
            providers: ['telegram'],
            hostKey: 'host-public-key',
            fingerprint: 'ab:cd',
        };
        const acknowledgeUpdates = () => mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            if (event === 'machine-update-state') return { result: 'success', version: 1, daemonState: data.daemonState };
            return { result: 'success' };
        });

        it('publishes the host advertisement on the keep-alive and withdraws it when the host goes away', async () => {
            // Startup-only publishing would go stale: the child becomes ready after the machine
            // registered, and it can die at any time after that.
            vi.useFakeTimers();
            acknowledgeUpdates();
            const machine = makeMachine();
            const client = new ApiMachineClient('fake-token', machine);
            client.connect();
            socketHandlers.connect![0]!();
            await vi.waitFor(() => expect(machine.metadata?.channelSupport).toBeDefined());
            expect(machine.metadata?.channelHost).toBeUndefined();

            client.setChannelHostAdvertisement(advertisement);
            await vi.advanceTimersByTimeAsync(20_000);
            await vi.waitFor(() => expect(machine.metadata?.channelHost).toEqual(advertisement));

            client.setChannelHostAdvertisement(undefined);
            await vi.advanceTimersByTimeAsync(20_000);
            await vi.waitFor(() => expect(machine.metadata?.channelHost).toBeUndefined());

            client.shutdown();
        });

        it('clears a stored host advertisement a managed runtime never serves', async () => {
            acknowledgeUpdates();
            const machine = makeMachine();
            machine.metadata = { ...machine.metadata!, channelHost: advertisement };
            const client = new ApiMachineClient('fake-token', machine);
            client.setChannelHostAdvertisement(advertisement);
            client.setRPCHandlers({
                spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
                portRegistry: {} as any, aiCredentialRuntime: {} as any,
            });
            client.setManagedRuntime({} as any);
            client.connect();
            socketHandlers.connect![0]!();

            await vi.waitFor(() => expect(machine.metadata?.channelHost).toBeUndefined());
            client.shutdown();
        });

        it('registers channel-host:call only when the daemon runs a host, and hands the params through', async () => {
            const call = vi.fn(async () => ({ wire: { sealed: 'reply' } }));
            const withHost = new ApiMachineClient('fake-token', makeMachine());
            withHost.setRPCHandlers({
                spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
                portRegistry: {} as any, aiCredentialRuntime: {} as any,
                channelHostCall: call,
            });
            const registered = vi.mocked((withHost as any).rpcHandlerManager.registerHandler).mock.calls
                .find(([method]: any[]) => method === 'channel-host:call');
            expect(registered).toBeDefined();
            await expect(registered![1]({ wire: { sealed: 'call' } })).resolves.toEqual({ wire: { sealed: 'reply' } });
            expect(call).toHaveBeenCalledWith({ wire: { sealed: 'call' } });

            const withoutHost = new ApiMachineClient('fake-token', makeMachine());
            withoutHost.setRPCHandlers({
                spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
                portRegistry: {} as any, aiCredentialRuntime: {} as any,
            });
            expect(vi.mocked((withoutHost as any).rpcHandlerManager.registerHandler).mock.calls
                .some(([method]: any[]) => method === 'channel-host:call')).toBe(false);
        });
    });

    it('does not advertise channel support or AI auth selection from a managed runtime', async () => {
        // A managed runtime serves only `managed:*` RPCs, so the ordinary spawn path those two
        // advertisements promise is refused there; a stored copy is cleared rather than kept.
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        machine.metadata = {
            ...machine.metadata!,
            channelSupport: CHANNEL_SUPPORT_CAPABILITY,
            aiAuthSelection: AI_AUTH_SELECTION_CAPABILITY,
            writeFileAttempt: WRITE_FILE_ATTEMPT_CAPABILITY,
            listFilesPage: LIST_FILES_PAGE_CAPABILITY,
            fixedReadRpcs: FIXED_READ_RPCS_CAPABILITY,
        };
        const client = new ApiMachineClient('fake-token', machine);
        client.setRPCHandlers({
            spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(),
            portRegistry: {} as any, aiCredentialRuntime: {} as any,
        });
        client.setManagedRuntime({} as any);
        client.connect();
        socketHandlers.connect![0]!();

        await vi.waitFor(() => {
            expect(machine.metadata?.channelSupport).toBeUndefined();
            expect(machine.metadata?.aiAuthSelection).toBeUndefined();
            // Managed runtimes do not serve `writeFile`, so nothing there answers an attempt.
            expect(machine.metadata?.writeFileAttempt).toBeUndefined();
            expect(machine.metadata?.listFilesPage).toBeUndefined();
            expect(machine.metadata?.fixedReadRpcs).toBeUndefined();
        });
        client.shutdown();
    });

    it('starts no second advertisement update while one is still waiting for the server', async () => {
        // The server copy only changes on acknowledgement, so a slow one used to read as stale on
        // every keep-alive and pile up updates, each with its own retry loop.
        vi.useFakeTimers();
        let metadataUpdates = 0;
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                metadataUpdates += 1;
                return new Promise(() => undefined);
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        socketHandlers.connect![0]!();
        await vi.advanceTimersByTimeAsync(0);
        const first = metadataUpdates;
        await vi.advanceTimersByTimeAsync(60_000);

        expect(first).toBeGreaterThan(0);
        expect(metadataUpdates).toBe(first);
        client.shutdown();
    });

    it('starts another advertisement update once the unanswered one has waited past its bound', async () => {
        // A single-flight guard that only an acknowledgement clears would block every capability
        // change forever if that acknowledgement never came.
        vi.useFakeTimers();
        let metadataUpdates = 0;
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                metadataUpdates += 1;
                return new Promise(() => undefined);
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        socketHandlers.connect![0]!();
        await vi.advanceTimersByTimeAsync(0);
        const first = metadataUpdates;
        await vi.advanceTimersByTimeAsync(5 * 60_000);

        expect(metadataUpdates).toBeGreaterThan(first);
        client.shutdown();
    });

    it('clears stale autonomous quality-gate capability when RPC handlers are unavailable', async () => {
        vi.useFakeTimers();
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            if (event === 'machine-update-state') {
                return { result: 'success', version: 1, daemonState: data.daemonState };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        machine.metadata = {
            ...machine.metadata,
            autonomousQualityGateSupport: { apiVersion: 1, rpcAvailable: true },
        };
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.autonomousQualityGateSupport).toEqual({
            apiVersion: 1,
            rpcAvailable: false,
        }));

        client.shutdown();
    });

    it.each([undefined, 5])('registers the persistent automation key with the verified protocol %s', async (protocolVersion) => {
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 4 } };
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            return { result: 'success' };
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        expect(client.shouldRunLegacyAutomationScheduler()).toBe(false);
        const persistVersion = vi.fn();
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 3,
        }, persistVersion, protocolVersion);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(persistVersion).toHaveBeenCalledWith(4));
        expect(client.shouldRunLegacyAutomationScheduler()).toBe(false);
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-key-register', {
            expectedKeyVersion: 3,
            publicKey: Buffer.from(new Uint8Array(32).fill(7)).toString('base64'),
            protocolVersion: protocolVersion ?? AUTOMATION_PROTOCOL_VERSION,
            contextIsolationVersion: 0,
        });
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('machine-update-metadata', expect.any(Object));
        client.shutdown();
    });

    it.each([{ ready: false, server: true }, { ready: true, server: false }, { ready: true, server: true }])('negotiates the context host and resets sync only after server confirmation ($ready/$server)', async ({ ready, server }) => {
        const supported = ready && server;
        let cursor = 5n;
        const cache = { read: vi.fn(() => ({ cursor })), resetCursor: vi.fn(() => { cursor = 0n }),
            applySync: vi.fn(() => ({ nextSeq: cursor, acknowledgements: [] })), markAcknowledged: vi.fn() };
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 1, ...(supported ? { contextIsolationVersion: 1, syncFromStart: true } : {}) } };
            if (event === 'automation-sync') return { ok: true, value: { serverTime: 10, nextSeq: cursor.toString(), changes: [] } };
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            return { result: 'success' };
        });
        const machine = makeMachine(), client = new ApiMachineClient('fake-token', machine);
        client.setAutomationKey({ version: 1, publicKey: new Uint8Array(32).fill(7), secretKey: new Uint8Array(32).fill(8), registeredKeyVersion: 1 }, vi.fn(), 99);
        (client as any).setAutomationContextIsolationReady(ready);
        client.setServerAutomationCache(cache as any);
        client.connect(); socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(cache.applySync).toHaveBeenCalled());
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-key-register', expect.objectContaining({ protocolVersion: 99, contextIsolationVersion: ready ? 1 : 0 }));
        expect(cache.resetCursor).toHaveBeenCalledTimes(supported ? 1 : 0);
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-sync', { afterSeq: supported ? '0' : '5', limit: 500, payloadVersions: supported ? [1, 4, 6] : [1, 4] });
        if (supported) expect(cache.resetCursor.mock.invocationCallOrder[0]).toBeLessThan(cache.applySync.mock.invocationCallOrder[0]);
        await vi.waitFor(() => expect(machine.metadata?.automationSupport).toHaveProperty('contextIsolationVersion', supported ? 1 : 0));
        client.shutdown();
    });

    it('serializes readiness registration behind an unacknowledged previous key registration', async () => {
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve });
        let registrations = 0;
        const cache = { read: () => ({ cursor: 0n }), resetCursor: vi.fn(), applySync: () => ({ nextSeq: 0n, acknowledgements: [] }), markAcknowledged: vi.fn() };
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') {
                registrations++;
                if (registrations === 1) await gate;
                return { ok: true, value: { keyVersion: 1, ...(data.contextIsolationVersion === 1 ? { contextIsolationVersion: 1, syncFromStart: true } : {}) } };
            }
            if (event === 'automation-sync') return { ok: true, value: { serverTime: 10, nextSeq: '0', changes: [] } };
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            return { result: 'success' };
        });
        const machine = makeMachine(), client = new ApiMachineClient('fake-token', machine);
        client.setAutomationKey({ version: 1, publicKey: new Uint8Array(32).fill(7), secretKey: new Uint8Array(32).fill(8), registeredKeyVersion: 1 }, vi.fn());
        client.setServerAutomationCache(cache as any); client.connect(); socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(registrations).toBe(1));
        mockSocket.connected = true;
        client.setAutomationContextIsolationReady(true);
        try {
            await Promise.resolve(); await Promise.resolve();
            expect(registrations).toBe(1);
        } finally { release() }
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.contextIsolationVersion).toBe(1));
        expect(cache.resetCursor).toHaveBeenCalledOnce();
        expect(registrations).toBe(2); client.shutdown();
    });

    it('drains an older unsupported sync page before persisting the ready cursor reset', async () => {
        let release!: (value: unknown) => void, syncs = 0, cursor = 5n;
        const firstPage = new Promise(resolve => { release = resolve });
        const cache = { read: () => ({ cursor }), resetCursor: vi.fn(() => { cursor = 0n }),
            applySync: vi.fn((value: any) => { cursor = BigInt(value.nextSeq); return { nextSeq: cursor, acknowledgements: [] } }), markAcknowledged: vi.fn() };
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 1,
                ...(data.contextIsolationVersion === 1 ? { contextIsolationVersion: 1, syncFromStart: true } : {}) } };
            if (event === 'automation-sync') return ++syncs === 1 ? firstPage : { ok: true, value: { serverTime: 10, nextSeq: '0', changes: [] } };
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            return { result: 'success' };
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setAutomationKey({ version: 1, publicKey: new Uint8Array(32).fill(7), secretKey: new Uint8Array(32).fill(8), registeredKeyVersion: 1 }, vi.fn());
        client.setServerAutomationCache(cache as any); client.connect(); socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(syncs).toBe(1)); mockSocket.connected = true;
        client.setAutomationContextIsolationReady(true);
        await Promise.resolve(); await Promise.resolve();
        expect(cache.resetCursor).not.toHaveBeenCalled();
        release({ ok: true, value: { serverTime: 10, nextSeq: '5', changes: [] } });
        await vi.waitFor(() => expect(syncs).toBe(2));
        expect(cache.applySync.mock.invocationCallOrder[0]).toBeLessThan(cache.resetCursor.mock.invocationCallOrder[0]);
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-sync', { afterSeq: '0', limit: 500, payloadVersions: [1, 4, 6] });
        client.shutdown();
    });

    it('does not restore withdrawn readiness after its registration waits on an older sync page', async () => {
        let release!: (value: unknown) => void, syncs = 0;
        const firstPage = new Promise(resolve => { release = resolve });
        const cache = { read: () => ({ cursor: 5n }), resetCursor: vi.fn(),
            applySync: vi.fn(() => ({ nextSeq: 5n, acknowledgements: [] })), markAcknowledged: vi.fn() };
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 1,
                ...(data.contextIsolationVersion === 1 ? { contextIsolationVersion: 1, syncFromStart: true } : {}) } };
            if (event === 'automation-sync') return ++syncs === 1 ? firstPage : { ok: true, value: { serverTime: 10, nextSeq: '5', changes: [] } };
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            return { result: 'success' };
        });
        const machine = makeMachine(), client = new ApiMachineClient('fake-token', machine);
        client.setAutomationKey({ version: 1, publicKey: new Uint8Array(32).fill(7), secretKey: new Uint8Array(32).fill(8), registeredKeyVersion: 1 }, vi.fn());
        client.setServerAutomationCache(cache as any); client.connect(); socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(syncs).toBe(1)); mockSocket.connected = true;
        client.setAutomationContextIsolationReady(true);
        await vi.waitFor(() => expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-key-register', expect.objectContaining({ contextIsolationVersion: 1 })));
        client.setAutomationContextIsolationReady(false);
        release({ ok: true, value: { serverTime: 10, nextSeq: '5', changes: [] } });
        await vi.waitFor(() => expect(syncs).toBeGreaterThan(1));
        expect(cache.resetCursor).not.toHaveBeenCalled();
        expect(mockSocket.emitWithAck).not.toHaveBeenCalledWith('automation-sync', expect.objectContaining({ payloadVersions: [1, 4, 6] }));
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.contextIsolationVersion).toBe(0));
        client.shutdown();
    });

    it.each(['automation-sync-ack', 'machine-update-metadata'])('keeps readiness withdrawal deliverable when an earlier %s ACK is lost', async blockedEvent => {
        let blocked = false, synced = false;
        const registrations: number[] = [];
        const cache = { read: () => ({ cursor: 0n }), resetCursor: vi.fn(),
            applySync: () => ({ nextSeq: 1n, acknowledgements: [{ automationId: 'a1', revision: 1 }] }), markAcknowledged: vi.fn() };
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') {
                registrations.push(data.contextIsolationVersion);
                return { ok: true, value: { keyVersion: 1, ...(data.contextIsolationVersion === 1 ? { contextIsolationVersion: 1, syncFromStart: true } : {}) } };
            }
            if (event === blockedEvent) { blocked = true; return new Promise(() => {}) }
            if (event === 'automation-sync') { synced = true; return { ok: true, value: { serverTime: 10, nextSeq: '1', changes: [] } } }
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            return { ok: true, value: { acknowledged: 1 } };
        });
        const bounded = vi.fn(async (event: string, data: unknown) => {
            if (event === 'automation-sync-ack' && blockedEvent === event) { blocked = true; throw new Error('operation has timed out') }
            return mockSocket.emitWithAck(event, data);
        });
        mockSocket.timeout.mockReturnValue({ emitWithAck: bounded });
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setAutomationKey({ version: 1, publicKey: new Uint8Array(32).fill(7), secretKey: new Uint8Array(32).fill(8), registeredKeyVersion: 1 }, vi.fn());
        client.setServerAutomationCache(cache as any); client.setAutomationContextIsolationReady(true);
        client.connect(); socketHandlers.connect![0]!(); mockSocket.connected = true;
        await vi.waitFor(() => expect(blocked && synced).toBe(true));
        client.setAutomationContextIsolationReady(false);
        await vi.waitFor(() => expect(registrations.at(-1)).toBe(0));
        if (blockedEvent === 'automation-sync-ack') expect(bounded).toHaveBeenCalledWith(blockedEvent, { items: [{ automationId: 'a1', revision: 1 }] });
        client.shutdown();
    });

    // 새 일정 종류는 서버 자동화 실행기만 계산한다 — 레거시 RPC 저장소는 받지 않으므로 서버 자동화가 없으면 광고하지 않는다.
    it('does not advertise the new schedule kinds without server-backed automations', async () => {
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.serverBacked).toBe(false));
        expect(machine.metadata?.automationSupport?.scheduleKinds).toBeUndefined();
        expect(machine.metadata?.automationSupport?.delivery).toBeUndefined();
        client.shutdown();
    });

    // Windows 정식 빌드는 세션만 Job 런처로 묶는다. Desktop 이 스크립트·GitHub 트리거를
    // 막을 수 있도록 서버 자동화 광고에 hostCommands:false 를 싣는다.
    it.each([
        { trial: true, expected: false },
        { trial: false, expected: undefined },
    ])('advertises hostCommands=$expected with server-backed automations (trial=$trial)', async ({ trial, expected }) => {
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 4 } };
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        if (trial) client.setWindowsStandaloneTrial();
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 3,
        }, vi.fn());
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.serverBacked).toBe(true));
        expect(machine.metadata?.automationSupport?.hostCommands).toBe(expected);
        expect(machine.metadata?.automationSupport?.conversation).toBe(true);
        expect(MachineMetadataSchema.parse(machine.metadata).automationSupport?.conversation).toBe(true);
        // Desktop은 이 목록에 없는 일정 종류(once/weekly/*-zoned)를 저장하지 않는다 — 스키마가 걸러내면 기능이 조용히 꺼진다.
        expect(MachineMetadataSchema.parse(machine.metadata).automationSupport?.scheduleKinds)
            .toEqual(['interval', 'daily', 'once', 'weekly', 'daily-zoned', 'once-zoned', 'weekly-zoned']);
        // Saycode specs/_archive/automation-result-delivery R3 — Desktop offers messenger delivery only on this.
        expect(MachineMetadataSchema.parse(machine.metadata).automationSupport?.delivery).toBe(1);
        client.shutdown();
    });

    // aplus-dev-studio specs/scheduled-missed-run-policy R14 — Desktop shows the per-schedule missed-run choice only on
    // this; an old server ignores late catch-up claims, so the daemon advertises it only after the server said it can.
    it.each([
        { catchUpClaim: true, expected: 1 },
        { catchUpClaim: false, expected: undefined },
    ])('advertises missedRunPolicy=$expected when the server accepts catch-up claims=$catchUpClaim', async ({ catchUpClaim, expected }) => {
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 4 } };
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 3,
        }, vi.fn());
        client.setServerAutomationCache({ read: () => ({ catchUpClaim }) } as any);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.serverBacked).toBe(true));
        expect(MachineMetadataSchema.parse(machine.metadata).automationSupport?.missedRunPolicy).toBe(expected);
        client.shutdown();
    });

    // Desktop explains why script automations are unavailable from this field; without it a
    // machine that stayed on protocol 4 only shows up as SCRIPT_RUNNER_UNSUPPORTED.
    it.each([
        { readiness: { state: 'unavailable' as const, code: 'DOCKER_UNAVAILABLE' as const, checkedAt: 1_700_000_000_000 } },
        { readiness: { state: 'ready' as const, checkedAt: 1_700_000_000_000, imageSource: 'release' as const, imageFingerprint: 'd32cdf619f63' } },
        { readiness: undefined },
    ])('publishes script runtime readiness with server-backed automations (%#)', async ({ readiness }) => {
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 4 } };
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        if (readiness) client.updateScriptRuntime(readiness, 4);
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 3,
        }, vi.fn());
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.serverBacked).toBe(true));
        expect(machine.metadata?.automationSupport?.scriptRuntime).toEqual(readiness);
        client.shutdown();
    });

    // Docker can come up after the daemon (or go away): the protocol follows the runtime, and the server
    // learns it by re-registering the same key with the new protocol (targetChanged, no key bump).
    it('re-registers the same key with the new protocol when the script runtime changes after connect', async () => {
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 4 } };
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        client.updateScriptRuntime({ state: 'unavailable', code: 'DOCKER_UNAVAILABLE', checkedAt: 1 }, 4);
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 3,
        }, vi.fn());
        client.connect();
        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.scriptRuntime?.code).toBe('DOCKER_UNAVAILABLE'));
        expect(machine.metadata?.automationSupport?.protocolVersion).toBe(4);

        mockSocket.emitWithAck.mockClear();
        mockSocket.connected = true;
        client.updateScriptRuntime({ state: 'ready', checkedAt: 2 }, 5);
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.protocolVersion).toBe(5));
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-key-register', expect.objectContaining({ protocolVersion: 5 }));
        expect(machine.metadata?.automationSupport?.scriptRuntime).toEqual({ state: 'ready', checkedAt: 2 });
        client.shutdown();
    });

    // aplus-dev-studio specs/e2ee-machine-control-boundary R12/R15 — a client seals for this
    // daemon with a sender only when it says so, and only to the automation key it publishes.
    it.each([
        { sender: true, required: false },
        { sender: true, required: true },
        { sender: false, required: false },
    ])('publishes the authenticated-envelope capability only with a trusted sender (sender=$sender, required=$required)', async ({ sender, required }) => {
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 4 } };
            if (event === 'machine-update-metadata') {
                return { result: 'success', version: 1, metadata: data.metadata };
            }
            return { result: 'success' };
        });
        const machine = makeMachine();
        const client = new ApiMachineClient('fake-token', machine);
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 3,
        }, vi.fn());
        if (sender) client.setAuthenticatedEnvelopeSender(new Uint8Array(32).fill(9), { required });
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(machine.metadata?.automationSupport?.serverBacked).toBe(true));
        expect(machine.metadata?.automationSupport?.authenticatedEnvelopes).toEqual(sender ? {
            version: 1,
            automationPublicKey: Buffer.from(new Uint8Array(32).fill(7)).toString('base64'),
            trustedSenderPublicKey: Buffer.from(new Uint8Array(32).fill(9)).toString('base64'),
            required,
        } : undefined);
        client.shutdown();
    });

    it('opens the legacy scheduler only after an explicit feature-disabled response', async () => {
        mockSocket.emitWithAck.mockImplementation(async (event: string) => {
            if (event === 'automation-key-register') return { ok: false, error: 'feature-disabled' };
            return { result: 'success' };
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 0,
        }, vi.fn());
        expect(client.shouldRunLegacyAutomationScheduler()).toBe(false);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(client.shouldRunLegacyAutomationScheduler()).toBe(true));
        client.shutdown();
    });

    it('keeps legacy automation fail-closed for transient registration failures', async () => {
        mockSocket.emitWithAck.mockImplementation(async (event: string) => {
            if (event === 'automation-key-register') return { ok: false, error: 'temporary-unavailable' };
            return { result: 'success' };
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 0,
        }, vi.fn());
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-key-register', expect.any(Object)));
        expect(client.shouldRunLegacyAutomationScheduler()).toBe(false);
        client.shutdown();
    });

    it('syncs encrypted automation deltas after key registration and acknowledges only after cache apply', async () => {
        let cursor = 0n;
        const cache = {
            read: vi.fn(() => ({ cursor, serverTime: 0, automations: [], pendingAcknowledgements: [] })),
            applySync: vi.fn(() => {
                cursor = 1n;
                return { nextSeq: 1n, acknowledgements: [{ automationId: 'automation-1', revision: 1 }] };
            }),
            markAcknowledged: vi.fn(),
        };
        mockSocket.emitWithAck.mockImplementation(async (event: string, data: any) => {
            if (event === 'automation-key-register') return { ok: true, value: { keyVersion: 1 } };
            if (event === 'automation-sync') return { ok: true, value: {
                serverTime: 10, nextSeq: '1', changes: [{ seq: '1' }],
            } };
            if (event === 'automation-sync-ack') return { ok: true, value: { acknowledged: 1 } };
            if (event === 'automation-claim') return { ok: true, value: { runId: 'run-1', claimToken: 'token' } };
            if (event === 'machine-update-metadata') return { result: 'success', version: 1, metadata: data.metadata };
            return { result: 'success' };
        });
        const client = new ApiMachineClient('fake-token', makeMachine());
        (client as any).setAutomationKey({
            version: 1,
            publicKey: new Uint8Array(32).fill(7),
            secretKey: new Uint8Array(32).fill(8),
            registeredKeyVersion: 1,
        }, vi.fn());
        (client as any).setServerAutomationCache(cache);
        client.connect();

        socketHandlers.connect![0]!();
        await vi.waitFor(() => expect(cache.markAcknowledged).toHaveBeenCalled());
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-sync', { afterSeq: '0', limit: 500, payloadVersions: [1, 4] });
        expect(cache.applySync.mock.invocationCallOrder[0]).toBeLessThan(cache.markAcknowledged.mock.invocationCallOrder[0]!);
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-sync-ack', {
            items: [{ automationId: 'automation-1', revision: 1 }],
        });
        await expect((client as any).serverAutomationTransport().claim({
            automationId: 'automation-1', generation: 2, scheduledFor: 10,
        })).resolves.toEqual({ ok: true, value: { runId: 'run-1', claimToken: 'token' } });
        expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-claim', {
            automationId: 'automation-1', generation: 2, scheduledFor: 10,
        });
        const transport = client.serverAutomationTransport();
        for (const holdCode of ['WORKSPACE_BUSY', null] as const) {
            const heartbeat = { runId: 'run-1', claimToken: 'token', holdCode };
            await transport.heartbeat(heartbeat);
            expect(mockSocket.emitWithAck).toHaveBeenCalledWith('automation-run-heartbeat', heartbeat);
        }
        client.shutdown();
    });

    it('turns an unanswered automation ack into a transport failure instead of waiting forever', async () => {
        // 2026-10-24: 서버가 automation ack 하나를 돌려주지 않아 tick 이 영원히 걸렸고
        // 데몬 재시작 전까지 GitHub 트리거·예약이 모두 멈췄다. 소켓 자체는 멀쩡했다.
        const timedOut = vi.fn(async () => {
            throw new Error('operation has timed out');
        });
        mockSocket.timeout = vi.fn(() => ({ emitWithAck: timedOut }));
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.connect();
        const transport = (client as any).serverAutomationTransport();

        await expect(transport.claim({ automationId: 'automation-1', generation: 2, scheduledFor: 10 }))
            .resolves.toEqual({ ok: false, error: 'ack-timeout' });
        await expect(transport.report({ runId: 'run-1', claimToken: 'token', reportId: 'report-1' }))
            .resolves.toEqual({ ok: false, error: 'ack-timeout' });
        // An old server has no handler for the missed-run record and never acks it; the executor reads
        // this as "not confirmed" and keeps the schedule (scheduled-missed-run-policy R5).
        const gap = { automationId: 'automation-1', generation: 2, firstMissedAt: 10, missedCount: 3, failureCode: 'MISSED_OFFLINE' };
        await expect(transport.recordMissed(gap)).resolves.toEqual({ ok: false, error: 'ack-timeout' });
        expect(timedOut).toHaveBeenCalledWith('automation-missed-record', gap);
        // Likewise a refused result delivery: an old server has no column for it, and nothing waits on the answer.
        await expect(transport.recordDelivery({ runId: 'run-1', code: 'NOT_OWNER' })).resolves.toEqual({ ok: false, error: 'ack-timeout' });
        expect(timedOut).toHaveBeenCalledWith('automation-run-delivery', { runId: 'run-1', code: 'NOT_OWNER' });

        expect(mockSocket.timeout).toHaveBeenCalledWith(30_000);
        expect(timedOut).toHaveBeenCalledWith('automation-claim', { automationId: 'automation-1', generation: 2, scheduledFor: 10 });
        expect(timedOut).toHaveBeenCalledWith('automation-run-report', { runId: 'run-1', claimToken: 'token', reportId: 'report-1' });
        expect(mockSocket.emitWithAck).not.toHaveBeenCalledWith('automation-claim', expect.anything());
        expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('automation-claim ack timed out'));
        client.shutdown();
    });
});

describe('stop-session verifyExit contract', () => {
    const handlers = (overrides: Record<string, unknown> = {}) => ({
        spawnSession: vi.fn(),
        stopSession: vi.fn(() => ({ stopped: true as const })),
        requestShutdown: vi.fn(),
        portRegistry: {} as any,
        aiCredentialRuntime: {} as any,
        ...overrides,
    });

    const stopHandler = (client: ApiMachineClient) => (client as any).rpcHandlerManager
        .registerHandler.mock.calls.find(([method]: [string]) => method === 'stop-session')?.[1];

    it('validates the reconnect request and leaves it outside the server RPC lane', async () => {
        const client = new ApiMachineClient('fake-token', { ...makeMachine(), encryptionVariant: 'dataKey' })
        const browserSessionPrepare = vi.fn(async () => ({ supported: true, reconnect: false }))
        client.setRPCHandlers(handlers({ browserSessionPrepare }) as any)
        const manager = (client as any).rpcHandlerManager
        const handle = manager.registerHandler.mock.calls.find(([method]: [string]) => method === 'browser-session-prepare')[1]
        for (const raw of [null, {}, { sessionId: '' }, { sessionId: 's', token: 'untrusted' }]) await expect(handle(raw)).rejects.toThrow('Invalid browser session')
        expect(browserSessionPrepare).not.toHaveBeenCalled()
        await expect(handle({ sessionId: 's' })).resolves.toMatchObject({ supported: true })
        expect(rpcManagerConfigs.at(-1)?.serverLane?.allows('daemon-session-state')).toBe(true)
        expect(rpcManagerConfigs.at(-1)?.serverLane?.allows('browser-session-prepare')).toBe(false)
    })

    it.each(['standalone-unowned', 'standalone-blocked'])('returns an actionable refusal for %s without claiming a stop request', async reason => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers(handlers({ stopSession: vi.fn(() => ({ stopped: false, reason, detail: 'unavailable' })) }) as any);
        const result = await stopHandler(client)({ sessionId: 'session-1' });
        expect(result).toMatchObject({ stopped: false, reason, detail: 'unavailable', error: expect.stringContaining('no') });
        expect(result.message).toBeUndefined();
    });

    // Dropped here, the mode was inferred from the source: a stop that asked to spare a working session forced it.
    it.each(['if-not-busy', 'if-idle', 'force'])('hands the daemon the %s mode the caller asked for', async (mode) => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const stopSession = vi.fn(() => ({ stopped: false, reason: 'active', guard: 'thinking', activity: { thinking: true, hasOpenToolCall: false, pendingUserInput: false } }));
        client.setRPCHandlers(handlers({ stopSession }) as any);

        await expect(stopHandler(client)({ sessionId: 'session-1', source: 'desktop-terminal-resume', mode })).resolves.toMatchObject({ stopped: false, reason: 'active' });
        expect(stopSession).toHaveBeenCalledWith('session-1', { source: 'desktop-terminal-resume', mode });
    });

    it('answers a legacy request exactly as before, with no verification field', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const stopSessionWithExitVerification = vi.fn();
        client.setRPCHandlers(handlers({ stopSessionWithExitVerification }) as any);

        await expect(stopHandler(client)({ sessionId: 'session-1', source: 'project-delete' }))
            .resolves.toEqual({ message: 'Session stopped', stopped: true });
        expect(stopSessionWithExitVerification).not.toHaveBeenCalled();
    });

    it('returns the verified exit alongside the legacy fields for verifyExit: true', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const stopSession = vi.fn(() => ({ stopped: true as const }));
        const stopSessionWithExitVerification = vi.fn(async () => ({
            result: { stopped: true as const },
            exitVerification: {
                status: 'exited' as const,
                scope: 'session-process-tree-snapshot' as const,
                observedProcessCount: 3,
            },
        }));
        client.setRPCHandlers(handlers({ stopSession, stopSessionWithExitVerification }) as any);

        await expect(stopHandler(client)({
            sessionId: 'session-1',
            source: 'project-delete',
            reason: 'deletion',
            mode: 'force',
            verifyExit: true,
        })).resolves.toEqual({
            message: 'Session stopped',
            stopped: true,
            exitVerification: {
                status: 'exited',
                scope: 'session-process-tree-snapshot',
                observedProcessCount: 3,
            },
        });
        expect(stopSessionWithExitVerification).toHaveBeenCalledWith('session-1', {
            source: 'project-delete',
            reason: 'deletion',
            mode: 'force',
        });
        // The verifier owns the stop; the legacy path must not fire a second one.
        expect(stopSession).not.toHaveBeenCalled();
    });

    it('returns an untracked acknowledgement, never an exited claim', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        client.setRPCHandlers(handlers({
            stopSessionWithExitVerification: vi.fn(async () => ({
                result: { stopped: false as const, reason: 'not-found' as const },
                exitVerification: {
                    status: 'not-tracked' as const,
                    scope: 'session-process-tree-snapshot' as const,
                    detail: 'session-not-tracked' as const,
                },
            })),
        }) as any);

        await expect(stopHandler(client)({ sessionId: 'session-1', verifyExit: true })).resolves.toEqual({
            message: 'Session not tracked',
            stopped: false,
            reason: 'not-found',
            exitVerification: {
                status: 'not-tracked',
                scope: 'session-process-tree-snapshot',
                detail: 'session-not-tracked',
            },
        });
    });

    it('falls back to the legacy stop marked unavailable when the daemon cannot verify', async () => {
        const client = new ApiMachineClient('fake-token', makeMachine());
        const stopSession = vi.fn(() => ({ stopped: true as const }));
        client.setRPCHandlers(handlers({ stopSession }) as any);

        await expect(stopHandler(client)({ sessionId: 'session-1', verifyExit: true })).resolves.toEqual({
            message: 'Session stopped',
            stopped: true,
            exitVerification: {
                status: 'unavailable',
                scope: 'session-process-tree-snapshot',
                detail: 'verification-unsupported',
            },
        });
        expect(stopSession).toHaveBeenCalledTimes(1);
    });
});

describe('device registration RPC boundary', () => {
    it('relays enrollment and signed approval, exposes status but never remote confirmation', async () => {
        const enrollment = { begin: vi.fn(async () => ({ digest: 'digest' })), approve: vi.fn(async () => {}), getStatus: vi.fn(async () => ({ pin: null })) };
        const client = new ApiMachineClient('token', makeMachine(), undefined, enrollment as never);
        const manager = (client as unknown as { rpcHandlerManager: { registerHandler: ReturnType<typeof vi.fn> } }).rpcHandlerManager;
        const handler = (name: string) => manager.registerHandler.mock.calls.find(([method]) => method === name)?.[1];
        expect(handler('device:confirm')).toBeUndefined();
        await expect(handler('device:enroll')({ companyId: 'company' })).resolves.toEqual({ digest: 'digest' });
        await expect(handler('device:approve')({ document: 'signed' })).resolves.toEqual({ accepted: true });
        expect(enrollment.approve).toHaveBeenCalledWith('signed');
        await expect(handler('device:approve')({ document: 'signed', confirm: true })).rejects.toThrow();
        await expect(handler('device:status')({ companyId: 'company' })).resolves.toEqual({ pin: null });
    });
    it('registers signed setup-token delivery on the server lane and refuses it before installing when nothing is pinned', async () => {
        const deviceKeys = { signing: nacl.sign.keyPair(), recipient: nacl.box.keyPair() };
        const enrollment = { begin: vi.fn(), approve: vi.fn(), getStatus: vi.fn(), orgPin: vi.fn(async () => null) };
        const runtime = { capabilities: vi.fn(async () => ({ setupTokenVersion: 1, setupTokenStatusVersion: 1 })), setupTokenGroupSync: vi.fn(), groupSync: vi.fn(), status: vi.fn(), groupReceipt: vi.fn() } as any;
        const client = new ApiMachineClient('token', makeMachine(), deviceKeys, enrollment as never);
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: runtime });
        const manager = (client as unknown as { rpcHandlerManager: { registerHandler: ReturnType<typeof vi.fn> } }).rpcHandlerManager;
        const registration = manager.registerHandler.mock.calls.find(([method]) => method === 'ai-credential:signed-setup-token-group-sync');
        expect(registration).toBeDefined();
        expect(registration?.[2]).toBeUndefined();
        await expect(registration![1]({ approval: '{}', assignments: ['{}'], scope: 'company', sealedPayload: {} })).rejects.toThrow('DEVICE_APPROVAL_REQUIRED');
        expect(enrollment.orgPin).toHaveBeenCalledWith('company');
        expect(runtime.setupTokenGroupSync).not.toHaveBeenCalled();
        const capabilities = manager.registerHandler.mock.calls.find(([method]) => method === 'ai-credential:capabilities')![1];
        expect(await capabilities()).toMatchObject({ signedSetupTokenAssignmentVersion: 1, deviceKeyVersion: 1 });
    });
    // aplus specs/shared-machine-server-signing S6c — the customer-key request that marks this PC shared.
    it('answers an administrator\'s use-as-shared request only where the server lane is kept apart', async () => {
        const handlers = (client: ApiMachineClient) => (client as unknown as { rpcHandlerManager: { registerHandler: ReturnType<typeof vi.fn> } }).rpcHandlerManager.registerHandler.mock.calls;
        const enrollment = { begin: vi.fn(), approve: vi.fn(), getStatus: vi.fn(), orgPin: vi.fn(), autoConfirms: true, useAsShared: vi.fn(async () => ({ accepted: true, confirmed: false })) };
        const keys = { signing: nacl.sign.keyPair(), recipient: nacl.box.keyPair() };
        const dataKey = new ApiMachineClient('token', { ...makeMachine(), encryptionVariant: 'dataKey' }, keys, enrollment as never);
        const registration = handlers(dataKey).find(([method]) => method === 'device:use-as-shared');
        expect(registration).toBeDefined();
        await expect(registration![1]({ companyId: 'company', machineId: 'test-machine-id' })).resolves.toEqual({ accepted: true, confirmed: false });
        expect(enrollment.useAsShared).toHaveBeenCalledWith({ companyId: 'company', machineId: 'test-machine-id' }, 'remote');
        // A legacy machine's secret is the account secret the server holds: there, the request could come from the server.
        const legacy = new ApiMachineClient('token', makeMachine(), keys, enrollment as never);
        expect(handlers(legacy).map(([method]) => method)).not.toContain('device:use-as-shared');
    });
    // aplus specs/shared-machine-server-signing S6 — Studio approves a shared PC without an administrator only for this.
    it('advertises automatic organization pinning only when the enrollment can confirm a shared PC by itself', async () => {
        const runtime = { capabilities: vi.fn(async () => ({ setupTokenVersion: 1, setupTokenStatusVersion: 1 })), setupTokenGroupSync: vi.fn(), groupSync: vi.fn(), status: vi.fn(), groupReceipt: vi.fn() } as any;
        for (const autoConfirms of [true, false]) {
            const enrollment = { begin: vi.fn(), approve: vi.fn(), getStatus: vi.fn(), orgPin: vi.fn(async () => null), autoConfirms };
            const client = new ApiMachineClient('token', makeMachine(), { signing: nacl.sign.keyPair(), recipient: nacl.box.keyPair() }, enrollment as never);
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: runtime });
            const manager = (client as unknown as { rpcHandlerManager: { registerHandler: ReturnType<typeof vi.fn> } }).rpcHandlerManager;
            const capabilities = manager.registerHandler.mock.calls.find(([method]) => method === 'ai-credential:capabilities')![1];
            if (autoConfirms) expect(await capabilities()).toMatchObject({ autoOrgPinVersion: 1, deviceKeyVersion: 1 });
            else expect(await capabilities()).not.toHaveProperty('autoOrgPinVersion');
        }
    });
    // aplus#5876 — Studio registers a PC again over a pin for another kind of PC only where the enrollment replaces it.
    it('advertises re-pinning for another kind of PC wherever it has device keys and an enrollment controller', async () => {
        const runtime = { capabilities: vi.fn(async () => ({ setupTokenVersion: 1, setupTokenStatusVersion: 1 })), setupTokenGroupSync: vi.fn(), groupSync: vi.fn(), status: vi.fn(), groupReceipt: vi.fn() } as any;
        const keys = { signing: nacl.sign.keyPair(), recipient: nacl.box.keyPair() };
        const enrollment = { begin: vi.fn(), approve: vi.fn(), getStatus: vi.fn(), orgPin: vi.fn(async () => null), autoConfirms: false };
        for (const [client, offered] of [[new ApiMachineClient('token', makeMachine(), keys, enrollment as never), true], [new ApiMachineClient('token', makeMachine(), keys), false]] as const) {
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: runtime });
            const manager = (client as unknown as { rpcHandlerManager: { registerHandler: ReturnType<typeof vi.fn> } }).rpcHandlerManager;
            const capabilities = manager.registerHandler.mock.calls.find(([method]) => method === 'ai-credential:capabilities')![1];
            if (offered) expect(await capabilities()).toMatchObject({ orgRepinVersion: 1 });
            else expect(await capabilities()).not.toHaveProperty('orgRepinVersion');
        }
    });
    it('does not offer signed delivery without both device keys and a local enrollment controller', async () => {
        const runtime = { capabilities: vi.fn(async () => ({ setupTokenVersion: 1, setupTokenStatusVersion: 1 })), setupTokenGroupSync: vi.fn(), groupSync: vi.fn(), status: vi.fn(), groupReceipt: vi.fn() } as any;
        for (const client of [new ApiMachineClient('token', makeMachine(), { signing: nacl.sign.keyPair(), recipient: nacl.box.keyPair() }), new ApiMachineClient('token', makeMachine())]) {
            client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn(), portRegistry: {} as any, aiCredentialRuntime: runtime });
            const manager = (client as unknown as { rpcHandlerManager: { registerHandler: ReturnType<typeof vi.fn> } }).rpcHandlerManager;
            expect(manager.registerHandler.mock.calls.map(([method]) => method)).not.toContain('ai-credential:signed-setup-token-group-sync');
            const capabilities = manager.registerHandler.mock.calls.find(([method]) => method === 'ai-credential:capabilities')![1];
            expect(await capabilities()).not.toHaveProperty('signedSetupTokenAssignmentVersion');
        }
    });
    it('does not expose enrollment for runtimes without a local enrollment controller', () => {
        const client = new ApiMachineClient('token', makeMachine());
        const manager = (client as unknown as { rpcHandlerManager: { registerHandler: ReturnType<typeof vi.fn> } }).rpcHandlerManager;
        expect(manager.registerHandler.mock.calls.map(([method]) => method)).not.toContain('device:enroll');
    });
});
