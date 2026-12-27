import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { batchDoneMailId, taskDoneMailId } from '@/delegation/taskDoneMail';
import { ApiSessionClient } from './apiSession';
import { applyCodexReconnectUpdate } from '@/codex/reconnectMetadata';
import { ApiClient } from './api';
import { createWorkerSessionStartupLifecycleFromEnvironment, WorkerSessionStartupLifecycle } from './sessionStartupTrace';
import { decodeBase64, decrypt, decryptBlob, encodeBase64, encrypt } from './encryption';
import type { AgentState, Metadata, Session, Update } from './types';
import { immediateCodexCommandEnvelopes } from '@/codex/codexImmediateCommand';
import { z } from 'zod';
import { DelegationRoleV1Schema, DelegatedTaskSummaryV1Schema, DelegationSnapshotV2Schema } from '@slopus/happy-wire';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { delegationLocalId, writeDelegationBinding } from '@/daemon/delegation/journal';
import { PortableContextStore } from '@/continuation/portableContextStore';

const {
    mockIo,
    mockAxiosGet,
    mockAxiosPost,
    mockAxiosPut,
    mockBackoff,
    mockDelay,
    mockShouldReconnect,
    mockLoggerDebug,
    mockDelegationLaunchContext,
    mockNotifyDaemonSessionMailActivity,
    mockNotifyDaemonMotionActivity,
} = vi.hoisted(() => ({
    mockIo: vi.fn(),
    mockAxiosGet: vi.fn(),
    mockAxiosPost: vi.fn(),
    mockAxiosPut: vi.fn(),
    mockBackoff: vi.fn(async <T>(callback: () => Promise<T>) => {
        let lastError: unknown;
        for (let i = 0; i < 20; i += 1) {
            try {
                return await callback();
            } catch (error) {
                lastError = error;
            }
        }
        throw lastError;
    }),
    mockDelay: vi.fn(async () => undefined),
    mockShouldReconnect: vi.fn(() => true),
    mockLoggerDebug: vi.fn(),
    mockDelegationLaunchContext: vi.fn(() => null as null | { directory: string; parentSessionId: string; taskId: string; nonce: string }),
    mockNotifyDaemonSessionMailActivity: vi.fn(async () => undefined),
    mockNotifyDaemonMotionActivity: vi.fn(async () => undefined),
}));

vi.mock('@/daemon/delegationLaunchContext', () => ({ delegationLaunchContext: mockDelegationLaunchContext }));
vi.mock('@/daemon/controlClient', () => ({
    notifyDaemonSessionMailActivity: mockNotifyDaemonSessionMailActivity,
    notifyDaemonMotionActivity: mockNotifyDaemonMotionActivity,
}));

vi.mock('socket.io-client', () => ({
    io: mockIo
}));

vi.mock('axios', () => ({
    default: {
        get: mockAxiosGet,
        post: mockAxiosPost,
        put: mockAxiosPut,
    }
}));

vi.mock('@/configuration', () => ({
    configuration: {
        serverUrl: 'https://server.test',
        happyHomeDir: '/tmp/paws-api-session-unit',
    }
}));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: mockLoggerDebug,
        debugLargeJson: vi.fn()
    }
}));

vi.mock('@/api/rpc/RpcHandlerManager', () => ({
    RpcHandlerManager: class {
        private handlers = new Set<string>();
        registerHandler = vi.fn((name: string) => { this.handlers.add(name); });
        unregisterHandler = vi.fn((name: string) => { this.handlers.delete(name); });
        hasHandler = (name: string) => this.handlers.has(name);
        onSocketConnect = vi.fn();
        onSocketDisconnect = vi.fn();
        handleRequest = vi.fn(async () => '');
    }
}));

vi.mock('@/modules/common/registerCommonHandlers', () => ({
    registerCommonHandlers: vi.fn()
}));

vi.mock('@/utils/time', () => ({
    backoff: mockBackoff,
    delay: mockDelay
}));

vi.mock('@/utils/lidState', () => ({
    shouldReconnect: mockShouldReconnect
}));

type SocketHandler = (...args: any[]) => void;
type SocketHandlers = Record<string, SocketHandler[]>;

function makeSession(): Session {
    return {
        id: 'test-session-id',
        seq: 0,
        metadata: {
            machineId: 'machine-1',
            path: '/tmp',
            host: 'localhost',
            homeDir: '/home/user',
            happyHomeDir: '/home/user/.happy',
            happyLibDir: '/home/user/.happy/lib',
            happyToolsDir: '/home/user/.happy/tools'
        },
        metadataVersion: 0,
        agentState: null,
        agentStateVersion: 0,
        encryptionKey: new Uint8Array(32),
        encryptionVariant: 'legacy' as const
    };
}

function encryptContent(session: ReturnType<typeof makeSession>, content: unknown): string {
    return encodeBase64(encrypt(session.encryptionKey, session.encryptionVariant, content));
}

function createNewMessageUpdate(seq: number, encryptedContent: string): Update {
    return {
        id: `upd-${seq}`,
        seq,
        createdAt: Date.now(),
        body: {
            t: 'new-message',
            sid: 'test-session-id',
            message: {
                id: `msg-${seq}`,
                seq,
                localId: null,
                content: {
                    t: 'encrypted',
                    c: encryptedContent
                },
                createdAt: Date.now(),
                updatedAt: Date.now(),
            }
        }
    };
}

function createBoundStartupLifecycle(session: ReturnType<typeof makeSession>) {
    const lifecycle = new WorkerSessionStartupLifecycle('00000000-0000-4000-8000-000000000001');
    lifecycle.bindCreatedSession(session.id, session.metadata.machineId);
    mockLoggerDebug.mockClear();
    return lifecycle;
}

describe('WorkerSessionStartupLifecycle startup spans', () => {
    it.each([undefined, '', '   ', 42])('rejects processor stages for unbound invalid session id %j', (sessionId) => {
        const events: Record<string, unknown>[] = [];
        const lifecycle = new WorkerSessionStartupLifecycle(
            '00000000-0000-4000-8000-000000000001',
            (_label, event) => events.push(event),
        );

        expect(lifecycle.processorStarting(sessionId)).toBe(false);
        expect(lifecycle.processorReady(sessionId)).toBe(false);
        expect(events).toEqual([]);
    });

    it('records ordered component-local spans with a fixed redacted schema', () => {
        const events: Record<string, unknown>[] = [];
        const ticks = [100, 110, 130, 160, 200, 250, 310];
        const wallTicks = [1010, 1030, 1060, 1100, 1150, 1210];
        const lifecycle = new WorkerSessionStartupLifecycle(
            '00000000-0000-4000-8000-000000000001',
            (_label, event) => events.push(event),
            () => ticks.shift()!,
            () => wallTicks.shift()!,
        );

        lifecycle.entryStarted();
        lifecycle.authReady();
        lifecycle.machineReady('machine-1');
        lifecycle.bindCreatedSession('session-1', 'machine-1');
        lifecycle.processorStarting('session-1', 'machine-1');
        expect(lifecycle.processorReady('wrong-session', 'machine-1')).toBe(false);
        expect(lifecycle.processorReady('session-1', 'machine-1')).toBe(true);
        expect(lifecycle.processorReady('session-1', 'machine-1')).toBe(false);

        expect(events).toEqual([
            { traceId: '00000000-0000-4000-8000-000000000001', stage: 'worker.entry.started', timestamp: 1010, duration: 10, spanDuration: 10, outcome: 'success' },
            { traceId: '00000000-0000-4000-8000-000000000001', stage: 'worker.auth.ready', timestamp: 1030, duration: 30, spanDuration: 20, outcome: 'success' },
            { traceId: '00000000-0000-4000-8000-000000000001', stage: 'worker.machine.ready', timestamp: 1060, duration: 60, spanDuration: 30, outcome: 'success', machineId: 'machine-1' },
            { traceId: '00000000-0000-4000-8000-000000000001', stage: 'worker.session.created', timestamp: 1100, duration: 100, spanDuration: 40, outcome: 'success', sessionId: 'session-1', machineId: 'machine-1' },
            { traceId: '00000000-0000-4000-8000-000000000001', stage: 'worker.processor.starting', timestamp: 1150, duration: 150, spanDuration: 50, outcome: 'success', sessionId: 'session-1', machineId: 'machine-1' },
            { traceId: '00000000-0000-4000-8000-000000000001', stage: 'worker.processor.ready', timestamp: 1210, duration: 210, spanDuration: 60, outcome: 'success', sessionId: 'session-1', machineId: 'machine-1' },
        ]);
        expect(JSON.stringify(events)).not.toMatch(/command|directory|environment|prompt|raw error|token|agent/i);
    });
});

async function waitForCheck(check: () => void, timeoutMs = 2000) {
    const startedAt = Date.now();
    let lastError: unknown;
    while (Date.now() - startedAt < timeoutMs) {
        try {
            check();
            return;
        } catch (error) {
            lastError = error;
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
    }
    throw lastError;
}

describe('ApiSessionClient v3 messages API migration', () => {
    let socketHandlers: SocketHandlers;
    let mockSocket: any;
    let session: ReturnType<typeof makeSession>;

    const emitSocketEvent = (event: string, ...args: any[]) => {
        const handlers = socketHandlers[event] || [];
        handlers.forEach((handler) => handler(...args));
    };

    const receiveMetadata = (metadata: Metadata, version: number) => emitSocketEvent('update', {
        id: `metadata-${version}`, seq: version, createdAt: 1,
        body: { t: 'update-session', sid: session.id, metadata: { version, value: encryptContent(session, metadata) } },
    });

    const declareDelegation = (client: ApiSessionClient, agent: 'codex' | 'antigravity' = 'codex') => {
        for (const method of ['delegation-context', 'delegation-prepare', 'delegation-abort']) client.rpcHandlerManager.registerHandler(method, async () => ({}));
        client.declareDelegationSupport(agent);
    };

    const createApiWithBoundStartupSession = async (traceId?: string) => {
        if (traceId) process.env.HAPPY_SESSION_STARTUP_TRACE_ID = traceId;
        else delete process.env.HAPPY_SESSION_STARTUP_TRACE_ID;
        const startupLifecycle = createWorkerSessionStartupLifecycleFromEnvironment();
        startupLifecycle?.authReady();
        startupLifecycle?.machineReady(session.metadata.machineId);
        const api = await ApiClient.create({
            token: 'fake-token',
            encryption: { type: 'legacy', secret: session.encryptionKey },
        }, startupLifecycle);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                session: {
                    id: session.id,
                    seq: session.seq,
                    metadata: encryptContent(session, session.metadata),
                    metadataVersion: session.metadataVersion,
                    agentState: null,
                    agentStateVersion: session.agentStateVersion,
                },
            },
        });
        const created = await api.getOrCreateSession({
            tag: 'startup-test',
            metadata: session.metadata,
            state: null,
        });
        if (!created) throw new Error('Expected startup test session');
        mockLoggerDebug.mockClear();
        return { api, created };
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockLoggerDebug.mockReset();
        mockShouldReconnect.mockReturnValue(true);
        mockDelegationLaunchContext.mockReturnValue(null);
        socketHandlers = {};
        session = makeSession();
        mockSocket = {
            connected: true,
            connect: vi.fn(),
            on: vi.fn((event: string, handler: SocketHandler) => {
                if (!socketHandlers[event]) {
                    socketHandlers[event] = [];
                }
                socketHandlers[event].push(handler);
            }),
            off: vi.fn(),
            emit: vi.fn(),
            emitWithAck: vi.fn(async () => ({ result: 'error' })),
            volatile: {
                emit: vi.fn()
            },
            close: vi.fn()
        };

        mockIo.mockReturnValue(mockSocket);
    });

    afterEach(() => {
        delete process.env.HAPPY_SESSION_STARTUP_TRACE_ID;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('keeps ordinary turns usable on hosts where artifact leases are unsupported', async () => {
        const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
        Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
        try {
            const client = new ApiSessionClient('fake-token', session);
            const result = await client.withArtifactTurn('ordinary conversation', async () => ({ aborted: false, answer: 'done' }));
            expect(result).toEqual({ aborted: false, answer: 'done' });
        } finally { Object.defineProperty(process, 'platform', platform); }
    });

    it('registers core socket handlers and connects', () => {
        new ApiSessionClient('fake-token', session);

        expect(mockSocket.on).toHaveBeenCalledWith('connect', expect.any(Function));
        expect(mockSocket.on).toHaveBeenCalledWith('disconnect', expect.any(Function));
        expect(mockSocket.on).toHaveBeenCalledWith('update', expect.any(Function));
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);
    });

    it('clears portable and native pointers atomically at the command sequence rather than a later queued input', async () => {
        session.metadata = { ...session.metadata, claudeSessionId: 'old-claude', codexThreadId: 'old-codex',
            continuationOfSessionId: 'logical-predecessor', continuationContext: 'old history', crossAgentSourceAgent: 'claude' };
        const client = new ApiSessionClient('fake-token', session);
        const internals = client as unknown as { lastSeq: number; receivedUserSequences: Map<string, number> };
        internals.lastSeq = 12;
        internals.receivedUserSequences.set('clear-command', 10);
        internals.receivedUserSequences.set('next-prompt', 12);
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: { metadata: string }) => ({ result: 'success', version: 1, metadata: payload.metadata }));
        await client.resetPortableContextBoundary(['clear-command']);
        expect(client.getMetadata()).toMatchObject({ continuationOfSessionId: 'logical-predecessor', portableContextBoundary: { afterSeq: 10 } });
        for (const field of ['portableContext', 'continuationContext', 'claudeSessionId', 'codexThreadId', 'crossAgentSourceAgent']) {
            expect(client.getMetadata()).not.toHaveProperty(field);
        }
        expect(internals.receivedUserSequences.get('next-prompt')).toBe(12);
        expect(mockSocket.emitWithAck).toHaveBeenCalledOnce();
        await client.close();
    });

    it('notifies metadata consumers only after accepting a newer decrypted session snapshot', () => {
        const client = new ApiSessionClient('fake-token', session);
        const observed = vi.fn((metadata) => expect(client.getMetadata()).toBe(metadata));
        client.on('metadata-updated', observed);
        const metadata = { ...session.metadata, name: 'renamed on another device' };
        const update = { id: 'metadata-change', seq: 1, createdAt: Date.now(), body: {
            t: 'update-session' as const, id: session.id,
            metadata: { value: encryptContent(session, metadata), version: 1 },
        } };
        for (const callback of socketHandlers.update) callback(update);
        expect(observed).toHaveBeenCalledOnce();
        expect(observed).toHaveBeenCalledWith(metadata);
        for (const callback of socketHandlers.update) callback(update);
        expect(observed).toHaveBeenCalledOnce();
    });

    it('does not roll metadata back when an older write acknowledgement arrives after a newer live snapshot', async () => {
        const client = new ApiSessionClient('fake-token', session);
        let acknowledge!: (value: unknown) => void;
        mockSocket.emitWithAck.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve; }));
        const pending = client.updateMetadataAndAwait(metadata => ({ ...metadata, name: 'earlier local write' }));
        await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledOnce());
        const newer = { ...session.metadata, name: 'newer remote title', lastUserMessageAt: 42 };
        const update = { id: 'newer-metadata', seq: 1, createdAt: Date.now(), body: {
            t: 'update-session' as const, id: session.id, metadata: { value: encryptContent(session, newer), version: 2 },
        } };
        for (const callback of socketHandlers.update) callback(update);
        acknowledge({ result: 'success', version: 1, metadata: mockSocket.emitWithAck.mock.calls[0][1].metadata });
        await pending;
        expect(client.getMetadata()).toEqual(newer);
    });

    it('notifies consumers when newer metadata first arrives through a CAS conflict or success ACK', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const observed = vi.fn();
        client.on('metadata-updated', observed);
        const remote = { ...session.metadata, lastUserMessageAt: 42 };
        mockSocket.emitWithAck.mockResolvedValueOnce({ result: 'version-mismatch', version: 2, metadata: encryptContent(session, remote) })
            .mockImplementationOnce(async (_event: string, payload: any) => ({ result: 'success', version: 3, metadata: payload.metadata }));
        await client.updateMetadataAndAwait(metadata => ({ ...metadata, name: 'updated title' }));
        expect(observed).toHaveBeenCalledTimes(2);
        expect(observed.mock.calls[0][0]).toEqual(remote);
        expect(observed.mock.calls[1][0]).toEqual({ ...remote, name: 'updated title' });
        const lateEvent = { id: 'late-conflict-copy', seq: 1, createdAt: Date.now(), body: {
            t: 'update-session' as const, id: session.id, metadata: { value: encryptContent(session, remote), version: 2 },
        } };
        for (const callback of socketHandlers.update) callback(lateEvent);
        expect(observed).toHaveBeenCalledTimes(2);
    });

    it.each(['codex', 'antigravity'] as const)('repairs an old-schema writeback for a declared %s worker once and preserves normal edits', async flavor => {
        const initial: Metadata = { ...session.metadata, hostPid: process.pid, flavor, capabilities: { delegation: 1, delegationRoutes: 1, delegationGovernance: 1, regenerateTitle: true } };
        session.metadata = initial;
        const client = new ApiSessionClient('fake-token', session);
        declareDelegation(client, flavor);
        expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
        const projected: Metadata & { lastUserMessageAt: number } = { ...initial, name: 'user rename', path: '/changed', lastUserMessageAt: 99,
            currentOperatingModeCode: 'read-only', currentModelCode: 'selected-model', capabilities: { regenerateTitle: true } };
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({ result: 'success', version: 2, metadata: payload.metadata }));
        receiveMetadata(projected, 1);
        receiveMetadata(projected, 1);
        await waitForCheck(() => expect(client.getMetadata()?.capabilities?.delegation).toBe(1));
        const restored = client.getMetadata()!;
        expect(restored).toEqual({ ...projected, capabilities: { regenerateTitle: true, delegation: 1, delegationRoutes: 1, delegationGovernance: 1 } });
        expect(mockSocket.emitWithAck).toHaveBeenCalledOnce();
        expect(mockSocket.emitWithAck.mock.calls[0][1].expectedVersion).toBe(1);
        receiveMetadata(restored, 2);
        receiveMetadata(projected, 1);
        await client.updateMetadataAndAwait(metadata => metadata);
        expect(mockSocket.emitWithAck).toHaveBeenCalledOnce();
    });

    it('declares support only after all real delegation handlers have been registered', async () => {
        session.metadata = { ...session.metadata, hostPid: process.pid, flavor: 'codex' } as Metadata;
        const client = new ApiSessionClient('fake-token', session);
        client.rpcHandlerManager.registerHandler('delegation-context', async () => ({}));
        client.rpcHandlerManager.registerHandler('delegation-prepare', async () => ({}));
        expect(() => client.declareDelegationSupport('codex')).toThrow('RPCs must be installed');
        expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
        client.rpcHandlerManager.registerHandler('delegation-abort', async () => ({}));
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({ result: 'success', version: 1, metadata: payload.metadata }));
        client.declareDelegationSupport('codex');
        await waitForCheck(() => expect(client.getMetadata()?.capabilities?.delegation).toBe(1));
        expect(client.getMetadata()?.capabilities?.delegationRoutes).toBe(1);
        expect(client.getMetadata()?.capabilities?.delegationGovernance).toBe(1);
        expect(mockSocket.emitWithAck).toHaveBeenCalledOnce();
    });

    it('coalesces old-client events while repairing and follows a newer write that overtakes its ACK', async () => {
        session.metadata = { ...session.metadata, hostPid: process.pid, flavor: 'codex', capabilities: { delegation: 1, delegationRoutes: 1, delegationGovernance: 1 } };
        const client = new ApiSessionClient('fake-token', session);
        declareDelegation(client);
        let acknowledge!: (response: unknown) => void;
        mockSocket.emitWithAck.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve; }))
            .mockImplementationOnce(async (_event: string, payload: any) => ({ result: 'success', version: 4, metadata: payload.metadata }));
        receiveMetadata({ ...session.metadata, capabilities: {}, name: 'first edit' }, 1);
        await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledOnce());
        receiveMetadata({ ...session.metadata, capabilities: {}, name: 'newer edit', currentModelCode: 'latest-model' }, 3);
        acknowledge({ result: 'success', version: 2, metadata: mockSocket.emitWithAck.mock.calls[0][1].metadata });
        await waitForCheck(() => expect(client.getMetadata()?.capabilities?.delegation).toBe(1));
        expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
        expect(mockSocket.emitWithAck.mock.calls[1][1].expectedVersion).toBe(3);
        expect(client.getMetadata()).toMatchObject({ name: 'newer edit', currentModelCode: 'latest-model' });
    });

    it('retains declared capabilities in an ordinary CAS retry after an old-client projection wins the race', async () => {
        const initial: Metadata = { ...session.metadata, hostPid: process.pid, flavor: 'codex', capabilities: { delegation: 1, delegationRoutes: 1, delegationGovernance: 1 } };
        session.metadata = initial;
        const client = new ApiSessionClient('fake-token', session);
        declareDelegation(client);
        const remote = { ...initial, currentModelCode: 'remote-selected', capabilities: { codexSteer: true }, lastUserMessageAt: 77 };
        mockSocket.emitWithAck.mockResolvedValueOnce({ result: 'version-mismatch', version: 2, metadata: encryptContent(session, remote) })
            .mockImplementationOnce(async (_event: string, payload: any) => ({ result: 'success', version: 3, metadata: payload.metadata }));
        await client.updateMetadataAndAwait(metadata => ({ ...metadata, name: 'local title' }));
        expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
        expect(client.getMetadata()).toEqual({ ...remote, name: 'local title', capabilities: { codexSteer: true, delegation: 1, delegationRoutes: 1, delegationGovernance: 1 } });
    });

    it.each(['codex', 'antigravity', 'claude', 'gemini'])('does not infer local delegation authority from remote %s metadata', async flavor => {
        session.metadata = { ...session.metadata, flavor, hostPid: process.pid, capabilities: { delegation: 1 },
            delegationProtocol: 1, delegationRoles: [], delegatedTasks: [], parentSessionId: 'remote-parent',
            delegatedTask: { taskId: 'remote-task', parentSessionId: 'remote-parent' } } as Metadata;
        const client = new ApiSessionClient('fake-token', session);
        const remote: Metadata = { ...makeSession().metadata, flavor, hostPid: process.pid, currentModelCode: 'user choice' };
        receiveMetadata(remote, 1);
        await client.updateMetadataAndAwait(metadata => metadata);
        expect(client.getMetadata()).toEqual(remote);
        expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
    });

    it.each([{ flavor: 'gemini', hostPid: process.pid }, { flavor: 'codex', hostPid: process.pid + 1 }])('does not repair another flavor or replacement worker: %j', async identity => {
        session.metadata = { ...session.metadata, ...identity } as Metadata;
        const client = new ApiSessionClient('fake-token', session);
        declareDelegation(client);
        receiveMetadata({ ...session.metadata, currentModelCode: 'replacement-model' }, 1);
        await client.updateMetadataAndAwait(metadata => metadata);
        expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
        expect(client.getMetadata()?.capabilities?.delegation).toBeUndefined();
    });

    it('advertises an explicitly registered resumed worker only when its own PID has been persisted', async () => {
        session.metadata = { ...session.metadata, flavor: 'codex', hostPid: process.pid + 1 };
        const client = new ApiSessionClient('fake-token', session);
        declareDelegation(client);
        expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({ result: 'success', version: 1, metadata: payload.metadata }));
        await client.updateMetadataAndAwait(metadata => ({ ...metadata, hostPid: process.pid, currentModelCode: 'resumed-model' }));
        expect(mockSocket.emitWithAck).toHaveBeenCalledOnce();
        expect(client.getMetadata()).toMatchObject({ hostPid: process.pid, currentModelCode: 'resumed-model', capabilities: { delegation: 1 } });
    });

    it('restores only acknowledged publication fields on omission and allows a subsequent explicit empty snapshot', async () => {
        session.metadata = { ...session.metadata, hostPid: process.pid, flavor: 'codex' } as Metadata;
        const client = new ApiSessionClient('fake-token', session);
        let version = 0;
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({ result: 'success', version: ++version, metadata: payload.metadata }));
        const publish = (client.rpcHandlerManager.registerHandler as any).mock.calls.find(([name]: [string]) => name === 'delegation-publish')[1];
        const roles = [{ id: 'writer', name: 'Writer', description: 'Write docs', agent: 'codex', model: 'observed-model', autoDelegate: false, createdAt: 1, updatedAt: 1 }];
        const task: NonNullable<Metadata['delegatedTasks']>[number] = { id: 'task', parentSessionId: session.id, title: 'Docs', roleId: 'writer', roleName: 'Writer',
            agent: 'codex', model: 'observed-model', version: 1, status: 'running', startedAt: 1, updatedAt: 1, resultAvailable: false };
        await publish({ roles, tasks: [task] });
        version = 2;
        receiveMetadata({ ...session.metadata, name: 'client edit' }, version);
        await waitForCheck(() => expect(client.getMetadata()?.delegationRoles).toEqual(roles));
        expect(client.getMetadata()).toMatchObject({ delegationProtocol: 1, delegationRoles: roles, delegatedTasks: [task], name: 'client edit' });
        expect(client.getMetadata()?.capabilities?.delegation).toBeUndefined();
        const completed = { ...task, status: 'completed' as const, updatedAt: 2, resultAvailable: true };
        receiveMetadata({ ...client.getMetadata()!, delegatedTasks: [completed] }, ++version);
        await client.updateMetadataAndAwait(metadata => metadata);
        expect(client.getMetadata()?.delegatedTasks).toEqual([completed]);
        expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
        await publish({ roles: [], tasks: [] });
        expect(client.getMetadata()?.delegationRoles).toEqual([]);
        version += 1;
        receiveMetadata({ ...session.metadata, name: 'next edit' }, version);
        await waitForCheck(() => expect(client.getMetadata()?.delegationProtocol).toBe(1));
        expect(client.getMetadata()?.delegationRoles).toEqual([]);
    });

    it('publishes complete V2 data with truthful V1 projections that old metadata parsers can still read', async () => {
        session.metadata = { ...session.metadata, hostPid: process.pid, flavor: 'codex' } as Metadata;
        const client = new ApiSessionClient('fake-token', session); let metadataVersion = 0;
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({ result: 'success', version: ++metadataVersion, metadata: payload.metadata }));
        const publish = (client.rpcHandlerManager.registerHandler as any).mock.calls.find(([name]: [string]) => name === 'delegation-publish')[1];
        const fullRole = { id: 'known', name: 'Known', description: 'Observed route', agent: 'codex', model: 'actual-code', autoDelegate: false, createdAt: 1, updatedAt: 1 };
        const defaultRole = { ...fullRole, id: 'defaults', model: undefined };
        const task = { id: 'known-task', parentSessionId: session.id, title: 'Known', roleId: 'known', roleName: 'Known', agent: 'codex', model: 'actual-code', version: 1, status: 'running', startedAt: 1, updatedAt: 1, resultAvailable: false };
        const temporary = { ...task, id: 'one-off', roleId: undefined, model: undefined };
        await publish({ roles: [fullRole, defaultRole], tasks: [task, temporary] });
        const metadata = client.getMetadata()!;
        const oldEnvelope = z.object({ delegationProtocol: z.literal(1), delegationRoles: z.array(DelegationRoleV1Schema), delegatedTasks: z.array(DelegatedTaskSummaryV1Schema) }).passthrough();
        expect(oldEnvelope.parse(metadata).delegationRoles).toHaveLength(1);
        expect(metadata.delegatedTasks).toHaveLength(1);
        const full = DelegationSnapshotV2Schema.parse(metadata.delegationV2);
        expect(full.roles).toHaveLength(2); expect(full.tasks).toHaveLength(2);
        expect(full.roles[1].model).toBeUndefined(); expect(full.tasks[1].roleId).toBeUndefined(); expect(full.tasks[1].model).toBeUndefined();
        receiveMetadata({ ...metadata, delegationV2: undefined, name: 'older client edit' }, ++metadataVersion);
        await waitForCheck(() => expect(client.getMetadata()?.delegationV2).toEqual(full));
        expect(oldEnvelope.safeParse(client.getMetadata()).success).toBe(true);
    });

    it('restores a child binding only from its local trusted delegated launch', async () => {
        mockDelegationLaunchContext.mockReturnValue({ directory: '/tmp/paws-delegation-unit', taskId: 'local-task', parentSessionId: 'local-parent', nonce: 'a'.repeat(64) });
        session.metadata = { ...session.metadata, flavor: 'codex', hostPid: process.pid,
            parentSessionId: 'local-parent', delegatedTask: { taskId: 'local-task', parentSessionId: 'local-parent' } } as Metadata;
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({ result: 'success', version: 2, metadata: payload.metadata }));
        receiveMetadata({ ...makeSession().metadata, flavor: 'codex', hostPid: process.pid, currentModelCode: 'selected-model' }, 1);
        await waitForCheck(() => expect(client.getMetadata()?.delegatedTask?.taskId).toBe('local-task'));
        expect(client.getMetadata()).toMatchObject({ parentSessionId: 'local-parent', delegatedTask: { taskId: 'local-task', parentSessionId: 'local-parent' }, currentModelCode: 'selected-model' });
        expect(client.getMetadata()?.capabilities?.delegation).toBeUndefined();
        receiveMetadata({ ...makeSession().metadata, flavor: 'codex', hostPid: process.pid + 1 }, 3);
        await client.updateMetadataAndAwait(metadata => metadata);
        expect(mockSocket.emitWithAck).toHaveBeenCalledOnce();
        expect(client.getMetadata()?.delegatedTask).toBeUndefined();
    });

    it('does not retry its own unsuccessful repair ACK as an event loop', async () => {
        session.metadata = { ...session.metadata, flavor: 'codex', hostPid: process.pid } as Metadata;
        const client = new ApiSessionClient('fake-token', session);
        declareDelegation(client);
        await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledOnce());
        await new Promise(resolve => setImmediate(resolve));
        expect(mockSocket.emitWithAck).toHaveBeenCalledOnce();
        expect(client.getMetadata()?.capabilities?.delegation).toBeUndefined();
    });

    it('encrypts volatile text previews without persisting them and drops disconnected or oversized sends', () => {
        const client = new ApiSessionClient('fake-token', session);
        const preview = { type: 'text-delta' as const, turnId: 'turn', itemId: 'item', delta: '\n ', text: 'Hello\n ' };
        client.sendSessionTextDelta(preview);
        const [event, envelope] = mockSocket.volatile.emit.mock.calls[0];
        expect(event).toBe('session-stream');
        expect(envelope.sid).toBe(session.id);
        expect(envelope.content.t).toBe('encrypted');
        expect(decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(envelope.content.c))).toEqual(preview);
        expect(mockAxiosPost).not.toHaveBeenCalled();
        mockSocket.connected = false;
        client.sendSessionTextDelta(preview);
        mockSocket.connected = true;
        client.sendSessionTextDelta({ ...preview, text: '\u0000'.repeat(1024 * 1024) });
        expect(mockSocket.volatile.emit).toHaveBeenCalledTimes(1);
        expect(mockSocket.emit).not.toHaveBeenCalledWith('session-stream', expect.anything());
    });

    it('records worker socket readiness only at the first real socket connect boundary', () => {
        mockAxiosGet.mockResolvedValue({ data: { messages: [], hasMore: false } });
        new ApiSessionClient('fake-token', session, createBoundStartupLifecycle(session));

        expect(mockLoggerDebug.mock.calls.some(([label]) => label === '[SESSION STARTUP]')).toBe(false);
        emitSocketEvent('connect');
        emitSocketEvent('connect');

        const stageEvents = mockLoggerDebug.mock.calls
            .filter(([label]) => label === '[SESSION STARTUP]')
            .map(([, event]) => event);
        expect(stageEvents).toEqual([
            expect.objectContaining({
                traceId: '00000000-0000-4000-8000-000000000001',
                stage: 'worker.socket.ready',
                sessionId: 'test-session-id',
                machineId: 'machine-1',
                outcome: 'success',
            }),
        ]);
    });

    it('delegates processor spans only for the client session and keeps readiness idempotent', () => {
        const events: Record<string, unknown>[] = [];
        const lifecycle = new WorkerSessionStartupLifecycle(
            '00000000-0000-4000-8000-000000000001',
            (_label, event) => events.push(event),
            (() => { let now = 0; return () => now += 10; })(),
        );
        lifecycle.bindCreatedSession(session.id, session.metadata.machineId);
        events.length = 0;
        const client = new ApiSessionClient('fake-token', session, lifecycle);

        expect(client.processorStarting()).toBe(true);
        expect(client.processorReady()).toBe(true);
        expect(client.processorReady()).toBe(false);
        expect(events.map((event) => event.stage)).toEqual([
            'worker.processor.starting',
            'worker.processor.ready',
        ]);
    });

    it('shares socket-ready idempotence across reconstructed clients for the bound session', async () => {
        mockAxiosGet.mockResolvedValue({ data: { messages: [], hasMore: false } });
        const { api, created } = await createApiWithBoundStartupSession('00000000-0000-4000-8000-000000000001');
        api.sessionSyncClient(created);
        api.sessionSyncClient(created);

        for (const connect of socketHandlers.connect ?? []) {
            connect();
            connect();
        }

        const readyEvents = mockLoggerDebug.mock.calls
            .filter(([, event]) => event?.stage === 'worker.socket.ready')
            .map(([, event]) => event);
        expect(readyEvents).toEqual([
            expect.objectContaining({ sessionId: 'test-session-id' }),
        ]);
    });

    it('does not let an unrelated session steal or repeat socket readiness before or after the bound session', async () => {
        mockAxiosGet.mockResolvedValue({ data: { messages: [], hasMore: false } });
        const { api, created } = await createApiWithBoundStartupSession('00000000-0000-4000-8000-000000000001');
        const unrelated = { ...created, id: 'unrelated-session-id' };

        api.sessionSyncClient(unrelated);
        socketHandlers.connect?.[0]?.();
        expect(mockLoggerDebug.mock.calls.some(([, event]) => event?.stage === 'worker.socket.ready')).toBe(false);

        api.sessionSyncClient(created);
        socketHandlers.connect?.[1]?.();
        api.sessionSyncClient(unrelated);
        socketHandlers.connect?.[2]?.();

        const readyEvents = mockLoggerDebug.mock.calls
            .filter(([, event]) => event?.stage === 'worker.socket.ready')
            .map(([, event]) => event);
        expect(readyEvents).toEqual([
            expect.objectContaining({ sessionId: 'test-session-id' }),
        ]);
    });

    it('keeps reconstructed session clients trace-free for legacy startup', async () => {
        mockAxiosGet.mockResolvedValue({ data: { messages: [], hasMore: false } });
        const { api, created } = await createApiWithBoundStartupSession();
        api.sessionSyncClient(created);
        api.sessionSyncClient(created);

        for (const connect of socketHandlers.connect ?? []) connect();

        expect(mockLoggerDebug.mock.calls.some(([, event]) => event?.stage === 'worker.socket.ready')).toBe(false);
    });

    it('continues socket setup when startup telemetry logging throws', () => {
        mockAxiosGet.mockResolvedValue({ data: { messages: [], hasMore: false } });
        mockLoggerDebug.mockImplementation((label) => {
            if (label === '[SESSION STARTUP]') throw new Error('logger-canary');
        });
        new ApiSessionClient('fake-token', session, createBoundStartupLifecycle(session));

        expect(() => emitSocketEvent('connect')).not.toThrow();
    });

    it('does not include raw socket error values in logs', () => {
        vi.useFakeTimers();
        mockSocket.connected = false;
        new ApiSessionClient('fake-token', session);

        emitSocketEvent('connect_error', new Error('connect-secret-canary'));
        emitSocketEvent('error', new Error('socket-secret-canary'));

        expect(JSON.stringify(mockLoggerDebug.mock.calls)).not.toContain('secret-canary');
    });

    it('retries after initial socket connection error', async () => {
        vi.useFakeTimers();
        mockSocket.connected = false;

        const client = new ApiSessionClient('fake-token', session);

        expect(mockSocket.connect).toHaveBeenCalledTimes(1);

        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));

        await vi.advanceTimersByTimeAsync(1000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(3000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(3);

        await client.close();
    });

    it('queues codex message to v3 outbox, sends once, and drains outbox', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [
                    {
                        id: 'msg-1',
                        seq: 1,
                        localId: 'local-1',
                        createdAt: 1,
                        updatedAt: 1
                    }
                ]
            }
        });

        client.sendCodexMessage({ type: 'delta', text: 'hello' });

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const payload = mockAxiosPost.mock.calls[0][1];
        expect(payload.messages).toHaveLength(1);
        expect(typeof payload.messages[0].localId).toBe('string');
        expect((client as any).pendingOutbox).toHaveLength(0);
        expect((client as any).lastSeq).toBe(0);

        const decrypted = decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(payload.messages[0].content)
        );
        expect(decrypted).toEqual({
            role: 'agent',
            content: {
                type: 'codex',
                data: { type: 'delta', text: 'hello' }
            },
            meta: {
                sentFrom: 'cli'
            }
        });
    });

    it.each(['legacy', 'dataKey'] as const)('uploads encrypted tool originals (%s) before publishing their refs and preserves following message order across retries', async variant => {
        session.encryptionVariant = variant;
        const client = new ApiSessionClient('fake-token', session);
        let releaseUpload!: () => void;
        const uploaded = new Promise<void>(resolve => { releaseUpload = resolve; });
        const original = { stdout: 'private output 🙂'.repeat(2000), stderr: '', exitCode: 0 };
        let messagePosts = 0;
        mockAxiosPost.mockImplementation(async (url: string) => {
            if (url.endsWith('/request-upload')) return { data: { ref: `sessions/${session.id}/attachments/tool.enc`, uploadUrl: 'https://server.test/upload', method: 'PUT' } };
            messagePosts++;
            if (messagePosts === 2) throw new Error('one failed acknowledgement');
            return { data: { messages: [] } };
        });
        mockAxiosPut.mockImplementation(async () => { await uploaded; return { status: 200 }; });
        client.sendSessionProtocolMessage({ id: 'tool-start', time: 1, role: 'agent', ev: { t: 'tool-call-start', call: 'large', name: 'Bash', title: 'run', description: 'run', args: { command: 'example' } } });
        await client.flushOutboxAndAwait();
        client.sendSessionProtocolMessage({ id: 'tool-end', time: 2, role: 'agent', ev: { t: 'tool-call-end', call: 'large', output: original } });
        await waitForCheck(() => expect(mockAxiosPut).toHaveBeenCalledTimes(1));
        client.sendSessionProtocolMessage({ id: 'following-text', time: 3, role: 'agent', ev: { t: 'text', text: 'done' } });
        expect(mockAxiosPost.mock.calls.filter(([url]) => String(url).includes('/messages'))).toHaveLength(1);
        const encrypted = mockAxiosPut.mock.calls[0][1] as Uint8Array;
        expect(Buffer.from(encrypted).toString()).not.toContain('private output');
        const decoded = decryptBlob(encrypted, await client.getBlobKey());
        expect(decoded).not.toBeNull();
        expect(JSON.parse(Buffer.from(decoded!).toString('utf8'))).toEqual(original);
        releaseUpload();
        await client.flushOutboxAndAwait();
        const posts = mockAxiosPost.mock.calls.filter(([url]) => String(url).includes('/messages'));
        expect(posts[2][1].messages[0]).toEqual(posts[1][1].messages[0]);
        const messages = [posts[0], ...posts.slice(2)].flatMap(([, payload]) => payload.messages.map((row: { content: string }) => decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(row.content))));
        expect(messages.map(message => message.content.id)).toEqual(['tool-start', 'tool-end', 'following-text']);
        expect(messages[1].content.ev.outputBlob.ref).toBe(`sessions/${session.id}/attachments/tool.enc`);
        expect(mockAxiosPut).toHaveBeenCalledTimes(1);
        await client.close();
    });

    it('snapshots mutable live tool arguments and envelope identity before async preparation', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        const envelope = { id: 'original-id', time: 1, role: 'agent' as const, turn: 'turn', ev: {
            t: 'tool-call-start' as const, call: 'call', name: 'Bash', title: 'run', description: 'run', args: { command: 'original command', nested: { path: '/original/path' } },
        } };
        client.sendSessionProtocolMessage(envelope);
        envelope.id = 'mutated-id';
        envelope.ev.args.command = 'mutated command';
        envelope.ev.args.nested.path = '/mutated/path';
        await client.flushOutboxAndAwait();
        const rows = mockAxiosPost.mock.calls.flatMap(([, payload]) => payload.messages ?? []);
        expect(rows).toHaveLength(1);
        const message = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(rows[0].content));
        expect(message.content.id).toBe('original-id');
        expect(message.content.ev.args).toEqual({ command: 'original command', nested: { path: '/original/path' } });
        await client.close();
    });

    it('snapshots reconstructed history array and nested arguments before waiting for its outbox lock', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        const envelope = { id: 'history-original', time: 1, role: 'agent' as const, turn: 'turn', ev: {
            t: 'tool-call-start' as const, call: 'call', name: 'Bash', title: 'run', description: 'run', args: { command: 'history original', nested: { path: '/history/original' } },
        } };
        const envelopes = [envelope];
        const delivered = client.sendSessionProtocolHistoryAndAwait(envelopes);
        envelope.id = 'history-mutated';
        envelope.ev.args.command = 'history mutated';
        envelope.ev.args.nested.path = '/history/mutated';
        envelopes.push({ ...envelope, id: 'injected-after-send' });
        await delivered;
        const rows = mockAxiosPost.mock.calls.flatMap(([, payload]) => payload.messages ?? []);
        expect(rows).toHaveLength(1);
        expect(rows[0].localId).toBe('session-envelope:history-original');
        const message = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(rows[0].content));
        expect(message.content.id).toBe('history-original');
        expect(message.content.ev.args).toEqual({ command: 'history original', nested: { path: '/history/original' } });
        await client.close();
    });

    it('does not leave shutdown deadlines alive after the outbox and ping are acknowledged', async () => {
        const client = new ApiSessionClient('fake-token', session);
        vi.useFakeTimers();
        mockSocket.emit.mockImplementation((event: string, ack: () => void) => { if (event === 'ping') ack(); });
        await client.flush();
        expect(mockSocket.emit).toHaveBeenCalledWith('ping', expect.any(Function));
        expect(vi.getTimerCount()).toBe(0);
        vi.useRealTimers();
        await client.close();
    });

    it('still bounds a missing ping acknowledgement during shutdown', async () => {
        const client = new ApiSessionClient('fake-token', session);
        vi.useFakeTimers();
        const done = vi.fn();
        const flushing = client.flush().then(done);
        await vi.advanceTimersByTimeAsync(9_999);
        expect(done).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await flushing;
        expect(done).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
        vi.useRealTimers();
        await client.close();
    });

    it('rejects strict outbox flush when delivery is not acknowledged', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockImplementationOnce(() => new Promise(() => {}));

        client.sendCodexMessage({ type: 'never-acknowledged' });
        const assertion = expect(client.flushOutboxAndAwait(10)).rejects.toThrow(
            'Timed out waiting for session outbox after 10ms',
        );

        await assertion;
        expect((client as any).pendingOutbox).toHaveLength(1);
        await client.close();
    });

    it('accumulates multiple pending outbox messages into one follow-up batch', async () => {
        const client = new ApiSessionClient('fake-token', session);

        type PostResponse = {
            data: {
                messages: Array<{ id: string; seq: number; localId: string; createdAt: number; updatedAt: number }>;
            };
        };
        let resolveFirstPost!: (value: PostResponse) => void;
        mockAxiosPost
            .mockImplementationOnce(() => new Promise<PostResponse>((resolve) => {
                resolveFirstPost = resolve;
            }))
            .mockResolvedValueOnce({
                data: {
                    messages: [
                        { id: 'msg-2', seq: 2, localId: 'local-2', createdAt: 2, updatedAt: 2 },
                        { id: 'msg-3', seq: 3, localId: 'local-3', createdAt: 3, updatedAt: 3 }
                    ]
                }
            });

        client.sendCodexMessage({ type: 'first' });
        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        client.sendCodexMessage({ type: 'second' });
        client.sendCodexMessage({ type: 'third' });

        resolveFirstPost({
            data: {
                messages: [
                    { id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }
                ]
            }
        });

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(2);
        });

        const secondPayload = mockAxiosPost.mock.calls[1][1];
        expect(secondPayload.messages).toHaveLength(2);
        expect((client as any).pendingOutbox).toHaveLength(0);
        expect((client as any).lastSeq).toBe(0);
    });

    it('persists a large live backlog in order so turn-end cannot overtake older text', async () => {
        const client = new ApiSessionClient('fake-token', session);
        let releaseFirst!: (value: unknown) => void;
        mockAxiosPost.mockImplementationOnce(() => new Promise(resolve => { releaseFirst = resolve; }))
            .mockResolvedValue({ data: { messages: [] } });
        client.sendSessionProtocolMessage({ id: 'start', time: 1, role: 'agent', turn: 'turn', ev: { t: 'turn-start' } });
        await waitForCheck(() => expect(mockAxiosPost).toHaveBeenCalledTimes(1));
        for (let index = 0; index < 105; index++) {
            client.sendSessionProtocolMessage({ id: `text-${index}`, time: index + 2, role: 'agent', turn: 'turn', ev: { t: 'text', text: `part ${index}` } });
        }
        client.sendSessionProtocolMessage({ id: 'end', time: 108, role: 'agent', turn: 'turn', ev: { t: 'turn-end', status: 'completed' } });
        releaseFirst({ data: { messages: [] } });
        await client.flushOutboxAndAwait();
        const ids = mockAxiosPost.mock.calls.flatMap(([, payload]) => payload.messages.map((message: { content: string }) => (
            decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(message.content)) as { content: { id: string } }
        ).content.id));
        expect(ids).toEqual(['start', ...Array.from({ length: 105 }, (_, index) => `text-${index}`), 'end']);
    });

    it('retries failed POST and succeeds without dropping queued messages', async () => {
        const client = new ApiSessionClient('fake-token', session);

        mockAxiosPost
            .mockRejectedValueOnce(new Error('network down'))
            .mockResolvedValueOnce({
                data: {
                    messages: [
                        { id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }
                    ]
                }
            });

        client.sendCodexMessage({ type: 'retry-me' });

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(2);
        });

        const firstPayload = mockAxiosPost.mock.calls[0][1];
        const secondPayload = mockAxiosPost.mock.calls[1][1];
        expect(secondPayload).toEqual(firstPayload);
        expect((client as any).pendingOutbox).toHaveLength(0);
        expect((client as any).lastSeq).toBe(0);
    });

    it('sends claude user text as modern session envelope', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.sendClaudeSessionMessage({
            type: 'user',
            message: { content: 'hi there' },
            isSidechain: false,
            isMeta: false
        } as any);

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const payload = mockAxiosPost.mock.calls[0][1];
        expect(payload.messages).toHaveLength(1);

        const sessionUser = decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(payload.messages[0].content)
        );
        expect(sessionUser).toMatchObject({
            role: 'session',
            content: {
                role: 'user',
                ev: {
                    t: 'text',
                    text: 'hi there'
                }
            },
            meta: {
                sentFrom: 'cli'
            }
        });
        expect(typeof (sessionUser as any).content.time).toBe('number');
    });

    it('sends session protocol messages through enqueueMessage with session envelope', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        const envelope = {
            id: 'env-1',
            time: 1000,
            role: 'agent' as const,
            turn: 'turn-1',
            ev: { t: 'text' as const, text: 'hello from session protocol' }
        };
        client.sendSessionProtocolMessage(envelope);

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const payload = mockAxiosPost.mock.calls[0][1];
        expect(payload.messages[0].localId).toBe('session-envelope:env-1');
        const decrypted = decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(payload.messages[0].content)
        );

        expect(decrypted).toEqual({
            role: 'session',
            content: envelope,
            meta: {
                sentFrom: 'cli'
            }
        });
    });

    it('uploads historical session envelopes oldest-first in server-sized batches', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockImplementation(async (_url: string, payload: { messages: Array<{ localId: string }> }) => ({
            data: {
                messages: payload.messages.map((message, index) => ({
                    id: `msg-${message.localId}`,
                    seq: index + 1,
                    localId: message.localId,
                    createdAt: index + 1,
                    updatedAt: index + 1,
                })),
            },
        }));

        const envelopes = Array.from({ length: 205 }, (_, index) => ({
            id: `history-${String(index + 1).padStart(3, '0')}`,
            time: index + 1,
            role: 'agent' as const,
            turn: `turn-${index + 1}`,
            ev: { t: 'text' as const, text: `historical message ${index + 1}` },
        }));

        await client.sendSessionProtocolHistoryAndAwait(envelopes);

        expect(mockAxiosPost).toHaveBeenCalledTimes(3);
        expect(mockAxiosPost.mock.calls.map(([, payload]) => payload.messages.length)).toEqual([100, 100, 5]);

        const uploadedEnvelopeIds = mockAxiosPost.mock.calls.flatMap(([, payload]) => (
            payload.messages.map((message: { content: string }) => {
                const decrypted = decrypt(
                    session.encryptionKey,
                    session.encryptionVariant,
                    decodeBase64(message.content),
                ) as { content: { id: string } };
                return decrypted.content.id;
            })
        ));
        expect(uploadedEnvelopeIds).toEqual(envelopes.map((envelope) => envelope.id));
    });

    it('persists only the final root lifecycle while replaying historical turns', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({
            result: 'success',
            version: 1,
            agentState: payload.agentState,
        }));

        await client.sendSessionProtocolHistoryAndAwait([
            { id: 'start-1', time: 100, role: 'agent', turn: 'turn-1', ev: { t: 'turn-start' } },
            { id: 'end-1', time: 101, role: 'agent', turn: 'turn-1', ev: { t: 'turn-end', status: 'completed' } },
            { id: 'start-2', time: 200, role: 'agent', turn: 'turn-2', ev: { t: 'turn-start' } },
            { id: 'end-2', time: 201, role: 'agent', turn: 'turn-2', ev: { t: 'turn-end', status: 'failed' } },
        ]);

        expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
        expect(mockAxiosPost.mock.invocationCallOrder.at(-1))
            .toBeLessThan(mockSocket.emitWithAck.mock.invocationCallOrder[0]);
        expect(decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(mockSocket.emitWithAck.mock.calls[0][1].agentState),
        )).toEqual({
            turnStatus: { status: 'failed', updatedAt: 201, turnId: 'turn-2' },
        });
    });

    it('sends only modern payload for user session envelopes', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.sendSessionProtocolMessage({
            id: 'env-user-1',
            time: 1001,
            role: 'user',
            ev: { t: 'text', text: 'shadow this' }
        });

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const payload = mockAxiosPost.mock.calls[0][1];
        expect(payload.messages).toHaveLength(1);

        const sessionUser = decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(payload.messages[0].content)
        );
        expect(sessionUser).toMatchObject({
            role: 'session',
            content: {
                id: 'env-user-1',
                time: 1001,
                role: 'user',
                ev: { t: 'text', text: 'shadow this' }
            }
        });
    });

    it('sends modern session envelope for user text', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.sendSessionProtocolMessage({
            id: 'env-user-flag-on-1',
            time: 1002,
            role: 'user',
            ev: { t: 'text', text: 'session only' }
        });

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const payload = mockAxiosPost.mock.calls[0][1];
        expect(payload.messages).toHaveLength(1);

        const sessionOnly = decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(payload.messages[0].content)
        );

        expect(sessionOnly).toMatchObject({
            role: 'session',
            content: {
                role: 'user',
                ev: { t: 'text', text: 'session only' }
            },
            meta: {
                sentFrom: 'cli'
            }
        });
        expect(typeof (sessionOnly as any).content.time).toBe('number');
    });

    it('sends ACP agent messages through enqueueMessage', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.sendAgentMessage('codex', {
            type: 'message',
            message: 'hi'
        });

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const payload = mockAxiosPost.mock.calls[0][1];
        const decrypted = decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(payload.messages[0].content)
        );

        expect(decrypted).toEqual({
            role: 'agent',
            content: {
                type: 'acp',
                provider: 'codex',
                data: {
                    type: 'message',
                    message: 'hi'
                }
            },
            meta: {
                sentFrom: 'cli'
            }
        });
    });

    it('sends session events through enqueueMessage', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.sendSessionEvent({ type: 'ready' }, 'event-1');

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const payload = mockAxiosPost.mock.calls[0][1];
        const decrypted = decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(payload.messages[0].content)
        );

        expect(decrypted).toEqual({
            role: 'agent',
            content: {
                id: 'event-1',
                type: 'event',
                data: {
                    type: 'ready'
                }
            }
        });
    });

    it.each(['legacy', 'dataKey'] as const)('bounds inherited approval history before syncing a completed turn (%s encryption)', async (variant) => {
        session.encryptionVariant = variant;
        const pending = { tool: 'execute', arguments: { command: 'requires explicit approval' }, createdAt: 1 };
        const completedRequests = Object.fromEntries(Array.from({ length: 400 }, (_, index) => [`approval-${index}`, {
            tool: 'edit', arguments: { content: '中文🧪'.repeat(400) }, createdAt: index,
            completedAt: index + 1, status: 'approved' as const,
        }]));
        session.agentState = { requests: { pending }, completedRequests,
            turnStatus: { status: 'running', updatedAt: 1, turnId: 'root' } };
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => {
            expect(Buffer.byteLength(JSON.stringify(['update-state', payload]), 'utf8')).toBeLessThan(1_000_000);
            return { result: 'success', version: payload.expectedVersion + 1, agentState: payload.agentState };
        });
        await client.updateAgentState(state => state);
        await client.updateAgentState(state => ({ ...state, turnStatus: { status: 'completed', updatedAt: 2, turnId: 'root' } }));
        const last = mockSocket.emitWithAck.mock.calls.at(-1)![1];
        const saved = decrypt(session.encryptionKey, variant, decodeBase64(last.agentState)) as AgentState;
        expect(saved.turnStatus).toEqual({ status: 'completed', updatedAt: 2, turnId: 'root' });
        expect(saved.requests).toEqual({ pending });
        expect(Buffer.byteLength(JSON.stringify(saved.completedRequests), 'utf8')).toBeLessThanOrEqual(16 * 1024);
        expect(Object.keys(saved.completedRequests!).length).toBeLessThanOrEqual(50);
        expect(saved.completedRequests!['approval-399']).toEqual({ ...completedRequests['approval-399'], arguments: {} });
        expect(Object.keys(completedRequests)).toHaveLength(400);
    });

    it('rejects an oversized active approval locally without truncating it or blocking the next terminal update', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const pending = { tool: 'execute', arguments: { command: 'dangerous-command '.repeat(100_000) }, createdAt: 1 };
        const original = JSON.stringify(pending);
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => {
            expect(Buffer.byteLength(JSON.stringify(['update-state', payload]), 'utf8')).toBeLessThan(1_000_000);
            return { result: 'success', version: payload.expectedVersion + 1, agentState: payload.agentState };
        });
        const oversized = client.updateAgentState(state => ({ ...state, requests: { pending } }));
        const rejected = expect(oversized).rejects.toThrow(/agent state.*too large/i);
        const terminal = client.updateAgentState(state => ({ ...state, requests: {},
            turnStatus: { status: 'completed', updatedAt: 2, turnId: 'root' } }));
        await rejected;
        await terminal;
        expect(JSON.stringify(pending)).toBe(original);
        expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
        const last = mockSocket.emitWithAck.mock.calls[0][1];
        expect(decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(last.agentState))).toMatchObject({
            requests: {}, turnStatus: { status: 'completed', turnId: 'root' },
        });
    });

    it('waits for the server acknowledgement before resolving an agent state update', async () => {
        const client = new ApiSessionClient('fake-token', session);
        let releaseAck!: () => void;
        const ackGate = new Promise<void>((resolve) => { releaseAck = resolve; });
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => {
            await ackGate;
            return {
                result: 'success',
                version: 1,
                agentState: payload.agentState,
            };
        });

        let settled = false;
        const update = client.updateAgentState((state) => ({ ...state, queuedMessages: 1 }))
            .then(() => { settled = true; });

        await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1));
        expect(settled).toBe(false);
        releaseAck();
        await update;
        expect(settled).toBe(true);
    });

    it('tracks the exact reviewed version across human turns, late reports and the real mailbox input', async () => {
        const task = { id: 'review', version: 2, parentSessionId: session.id, title: 'Review', roleName: 'Reviewer',
            status: 'running', startedAt: 1, updatedAt: 2, resultAvailable: false, agent: 'codex' } as const;
        session.metadata = { ...session.metadata, delegationV2: { version: 2, roles: [], tasks: [task] } };
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        let version = 0;
        let state: AgentState = {};
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: any) => {
            if (event !== 'update-state') return { result: 'error' };
            state = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(payload.agentState)) as AgentState;
            return { result: 'success', version: ++version, agentState: payload.agentState };
        });
        const turn = async (time: number, localId: string) => {
            const turn = 'root-' + time;
            client.sendSessionProtocolMessage({ id: 'start-' + time, role: 'agent', time, turn, ev: { t: 'turn-start', localIds: [localId] } });
            client.sendSessionProtocolMessage({ id: 'end-' + time, role: 'agent', time: time + 1, turn, ev: { t: 'turn-end', status: 'completed' } });
            await waitForCheck(() => expect(state.turnStatus).toMatchObject({ status: 'completed', turnId: turn }));
            return state.delegationHandoffs;
        };
        const pending = [{ taskId: task.id, version: 2, received: false }];
        expect(await turn(10, 'dispatch')).toEqual(pending);
        receiveMetadata({ ...session.metadata, delegationV2: { version: 2, roles: [], tasks: [
            { ...task, status: 'completed', finishedAt: 15, updatedAt: 15, resultAvailable: true },
        ] } }, 2);
        await waitForCheck(() => expect(client.getMetadata()?.delegationV2?.tasks[0].status).toBe('completed'));
        expect(await turn(20, 'question')).toEqual(pending);
        expect(await turn(30, 'session-mail:' + taskDoneMailId(task.id, 1))).toEqual(pending);
        expect(await turn(40, 'session-mail:' + taskDoneMailId(task.id, 2))).toBeUndefined();
    });

    it('clears delegation batch member handoffs when batch summary mail is consumed or batch cancels', async () => {
        const revA = { id: 'rev-a', version: 1, parentSessionId: session.id, title: 'Reviewer A', roleName: 'Reviewer A',
            status: 'running', startedAt: 1, updatedAt: 2, resultAvailable: false, agent: 'codex' } as const;
        const revB = { id: 'rev-b', version: 1, parentSessionId: session.id, title: 'Reviewer B', roleName: 'Reviewer B',
            status: 'running', startedAt: 1, updatedAt: 2, resultAvailable: false, agent: 'antigravity' } as const;
        const batch = {
            id: 'batch-e2e',
            parentSessionId: session.id,
            title: 'Blind PR review',
            mode: 'blind-review' as const,
            status: 'running' as const,
            round: 1,
            artifact: { kind: 'document' as const, bundleId: '11111111-1111-4111-8111-111111111111', sha256: 'a'.repeat(64) },
            deadlineAt: 600,
            minCompleted: 2,
            sealedRevision: 0,
            createdAt: 1,
            updatedAt: 2,
            members: [
                { slotId: 'reviewer-A', anonymousLabel: 'Reviewer A', taskId: 'rev-a', version: 1, roleName: 'Reviewer A', agent: 'codex' as const, status: 'running' as const, startedAt: 1, updatedAt: 2, includedInSeal: false },
                { slotId: 'reviewer-B', anonymousLabel: 'Reviewer B', taskId: 'rev-b', version: 1, roleName: 'Reviewer B', agent: 'antigravity' as const, status: 'running' as const, startedAt: 1, updatedAt: 2, includedInSeal: false },
            ],
        };
        session.metadata = {
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: [revA, revB] },
        };
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        let version = 0;
        let state: AgentState = {};
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: any) => {
            if (event !== 'update-state') return { result: 'error' };
            state = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(payload.agentState)) as AgentState;
            return { result: 'success', version: ++version, agentState: payload.agentState };
        });
        const turn = async (time: number, localId: string) => {
            const turnId = 'batch-root-' + time;
            client.sendSessionProtocolMessage({ id: 'b-start-' + time, role: 'agent', time, turn: turnId, ev: { t: 'turn-start', localIds: [localId] } });
            client.sendSessionProtocolMessage({ id: 'b-end-' + time, role: 'agent', time: time + 1, turn: turnId, ev: { t: 'turn-end', status: 'completed' } });
            await waitForCheck(() => expect(state.turnStatus).toMatchObject({ status: 'completed', turnId }));
            return state;
        };

        // Turn 1 ends before delegationBatchesV1 arrives (out-of-order publish race).
        await turn(10, 'dispatch-batch');
        expect(state.delegationHandoffs).toEqual([
            { taskId: 'rev-a', version: 1, received: false },
            { taskId: 'rev-b', version: 1, received: false },
        ]);

        // Batches + completed tasks arrive: reconcile promotes batch tracking without falsely marking received.
        const completedTasks = [
            { ...revA, status: 'completed' as const, finishedAt: 15, updatedAt: 15, resultAvailable: true },
            { ...revB, status: 'completed' as const, finishedAt: 16, updatedAt: 16, resultAvailable: true },
        ];
        const sealedBatch = {
            ...batch,
            status: 'sealed-no-judge' as const,
            sealedRevision: 1,
            sealedAt: 16,
            finishedAt: 16,
            updatedAt: 16,
            members: batch.members.map((m, idx) => ({ ...m, status: 'completed' as const, finishedAt: 15 + idx, updatedAt: 15 + idx, includedInSeal: true })),
        };
        receiveMetadata({
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: completedTasks },
            delegationBatchesV1: { version: 1, batches: [sealedBatch] },
        }, 2);
        await waitForCheck(() => expect(state.delegationBatchHandoffs).toEqual([{ batchId: 'batch-e2e', revision: 1, received: false }]));

        // Unrelated user question keeps waiting.
        await turn(20, 'unrelated-question');
        expect(state.delegationBatchHandoffs).toEqual([{ batchId: 'batch-e2e', revision: 1, received: false }]);

        // Consuming the exact batch summary mail clears all per-member handoffs and marks batch received.
        await turn(30, 'session-mail:' + batchDoneMailId('batch-e2e', 1));
        expect(state.delegationBatchHandoffs).toEqual([{ batchId: 'batch-e2e', revision: 1, received: true }]);
        expect(state.delegationHandoffs).toBeUndefined();
        expect(state.delegationConsumedMailIds).toBeUndefined();

        // A second cancelled batch clears via metadata reconcile without waiting for any summary mail.
        const cancelledBatch = {
            ...batch,
            id: 'batch-cancel',
            status: 'cancelled' as const,
            finishedAt: 35,
            updatedAt: 35,
            members: [
                { ...batch.members[0], taskId: 'rev-c1', status: 'completed' as const, finishedAt: 34, updatedAt: 34 },
                { ...batch.members[1], taskId: 'rev-c2', status: 'cancelled' as const, finishedAt: 35, updatedAt: 35 },
            ],
        };
        receiveMetadata({
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: [
                ...completedTasks,
                { ...revA, id: 'rev-c1', status: 'completed', finishedAt: 34, updatedAt: 34, resultAvailable: true },
            ] },
            delegationBatchesV1: { version: 1, batches: [sealedBatch, cancelledBatch] },
        }, 3);
        await waitForCheck(() => expect(state.delegationHandoffs).toEqual([{ taskId: 'rev-c1', version: 1, received: true }]));
        expect(state.delegationBatchHandoffs).toEqual([{ batchId: 'batch-e2e', revision: 1, received: true }]);
    });

    it('guards against malformed batch metadata, heals legacy dirty members during running first turn, preserves batch handoffs on legacy omission, and ignores ordinary session mails in consumed pool', async () => {
        const revA = { id: 'rev-a', version: 1, parentSessionId: session.id, title: 'Reviewer A', roleName: 'Reviewer A',
            status: 'completed', startedAt: 1, updatedAt: 10, finishedAt: 10, resultAvailable: true, agent: 'codex' } as const;
        const revB = { id: 'rev-b', version: 1, parentSessionId: session.id, title: 'Reviewer B', roleName: 'Reviewer B',
            status: 'completed', startedAt: 1, updatedAt: 11, finishedAt: 11, resultAvailable: true, agent: 'antigravity' } as const;
        const sealedLegacyBatch = {
            id: 'legacy-batch',
            parentSessionId: session.id,
            title: 'Legacy blind review',
            mode: 'blind-review' as const,
            status: 'sealed-no-judge' as const,
            round: 1,
            artifact: { kind: 'document' as const, bundleId: '11111111-1111-4111-8111-111111111111', sha256: 'a'.repeat(64) },
            deadlineAt: 600,
            minCompleted: 2,
            sealedRevision: 1,
            sealedAt: 11,
            createdAt: 1,
            updatedAt: 11,
            finishedAt: 11,
            members: [
                { slotId: 'reviewer-A', anonymousLabel: 'Reviewer A', taskId: 'rev-a', version: 1, roleName: 'Reviewer A', agent: 'codex' as const, status: 'completed' as const, startedAt: 1, updatedAt: 10, finishedAt: 10, includedInSeal: true },
                { slotId: 'reviewer-B', anonymousLabel: 'Reviewer B', taskId: 'rev-b', version: 1, roleName: 'Reviewer B', agent: 'antigravity' as const, status: 'completed' as const, startedAt: 1, updatedAt: 11, finishedAt: 11, includedInSeal: true },
            ],
        };

        // P1-2: Pre-upgrade dirty session starts its first turn (running @ 200), then receives metadata republish while running.
        session.metadata = {
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: [revA, revB] },
            delegationBatchesV1: { version: 1, batches: [sealedLegacyBatch] },
        };
        session.agentState = {
            turnStatus: { status: 'completed', updatedAt: 100 },
            delegationHandoffs: [
                { taskId: 'rev-a', version: 1, received: false },
                { taskId: 'rev-b', version: 1, received: false },
            ],
        };
        let state: AgentState = { ...session.agentState };
        let version = 1;
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: any) => {
            if (event !== 'update-state') return { result: 'success', version: 99, metadata: payload?.metadata };
            state = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(payload.agentState)) as AgentState;
            return { result: 'success', version: ++version, agentState: payload.agentState };
        });

        client.sendSessionProtocolMessage({ id: 'first-start', role: 'agent', time: 200, turn: 'first-turn', ev: { t: 'turn-start', localIds: ['user-first'] } });
        await waitForCheck(() => expect(state.turnStatus).toMatchObject({ status: 'running', turnId: 'first-turn' }));

        // Republish metadata while first turn is still running -> heals legacy dirty members instead of freezing batch received:false.
        receiveMetadata({
            ...session.metadata,
            delegationBatchesV1: { version: 1, batches: [{ ...sealedLegacyBatch, updatedAt: 12 }] },
        }, 2);
        await waitForCheck(() => expect(state.delegationHandoffs).toBeUndefined());
        expect(state.delegationBatchHandoffs).toBeUndefined();

        client.sendSessionProtocolMessage({ id: 'first-end', role: 'agent', time: 205, turn: 'first-turn', ev: { t: 'turn-end', status: 'completed' } });
        await waitForCheck(() => expect(state.turnStatus).toMatchObject({ status: 'completed', turnId: 'first-turn' }));
        expect(state.delegationHandoffs).toBeUndefined();
        expect(state.delegationBatchHandoffs).toBeUndefined();

        // P1-1: Malformed remote delegationBatchesV1 MUST NOT throw or block subsequent agentState writes.
        receiveMetadata({
            ...session.metadata,
            delegationBatchesV1: { version: 1, batches: 'corrupt-not-array' } as any,
        }, 3);
        await client.updateAgentState(current => ({ ...current, queuedMessages: 1 }));
        expect(state.queuedMessages).toBe(1);

        // P1-3: Delayed batch publish across an unrelated turn & temporary omission by older client.
        const freshA = { ...revA, id: 'fresh-a', status: 'running' as const, finishedAt: undefined, resultAvailable: false };
        const freshB = { ...revB, id: 'fresh-b', status: 'running' as const, finishedAt: undefined, resultAvailable: false };
        receiveMetadata({
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: [freshA, freshB] },
            delegationBatchesV1: undefined,
        }, 4);
        client.sendSessionProtocolMessage({ id: 'd-start', role: 'agent', time: 300, turn: 'd-turn', ev: { t: 'turn-start', localIds: ['dispatch'] } });
        client.sendSessionProtocolMessage({ id: 'd-end', role: 'agent', time: 301, turn: 'd-turn', ev: { t: 'turn-end', status: 'completed' } });
        await waitForCheck(() => expect(state.turnStatus).toMatchObject({ status: 'completed', turnId: 'd-turn' }));
        expect(state.delegationHandoffs).toEqual([
            { taskId: 'fresh-a', version: 1, received: false },
            { taskId: 'fresh-b', version: 1, received: false },
        ]);

        // Unrelated human turn runs at t=320 after fresh tasks completed at t=310, still before batch publish arrives.
        const freshCompleted = [
            { ...freshA, status: 'completed' as const, finishedAt: 310, updatedAt: 310, resultAvailable: true },
            { ...freshB, status: 'completed' as const, finishedAt: 310, updatedAt: 310, resultAvailable: true },
        ];
        receiveMetadata({
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: freshCompleted },
            delegationBatchesV1: undefined,
        }, 5);
        client.sendSessionProtocolMessage({ id: 'u-start', role: 'agent', time: 320, turn: 'u-turn', ev: { t: 'turn-start', localIds: ['unrelated'] } });
        client.sendSessionProtocolMessage({ id: 'u-end', role: 'agent', time: 321, turn: 'u-turn', ev: { t: 'turn-end', status: 'completed' } });
        await waitForCheck(() => expect(state.turnStatus).toMatchObject({ status: 'completed', turnId: 'u-turn' }));

        const freshBatch = {
            ...sealedLegacyBatch,
            id: 'fresh-batch',
            sealedAt: 310,
            finishedAt: 310,
            updatedAt: 310,
            members: [
                { ...sealedLegacyBatch.members[0], taskId: 'fresh-a', finishedAt: 310, updatedAt: 310 },
                { ...sealedLegacyBatch.members[1], taskId: 'fresh-b', finishedAt: 310, updatedAt: 310 },
            ],
        };
        receiveMetadata({
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: freshCompleted },
            delegationBatchesV1: { version: 1, batches: [freshBatch] },
        }, 6);
        await waitForCheck(() => expect(state.delegationBatchHandoffs).toEqual([{ batchId: 'fresh-batch', revision: 1, received: false }]));

        // Older client edits metadata and omits delegationBatchesV1 -> batch handoff is preserved, not wiped!
        receiveMetadata({
            ...session.metadata,
            name: 'Older client rename',
            delegationV2: { version: 2, roles: [], tasks: freshCompleted },
            delegationBatchesV1: undefined,
        }, 7);
        client.sendSessionProtocolMessage({ id: 'r-start', role: 'agent', time: 330, turn: 'r-turn', ev: { t: 'turn-start', localIds: ['after-rename'] } });
        client.sendSessionProtocolMessage({ id: 'r-end', role: 'agent', time: 331, turn: 'r-turn', ev: { t: 'turn-end', status: 'completed' } });
        await waitForCheck(() => expect(state.turnStatus).toMatchObject({ status: 'completed', turnId: 'r-turn' }));
        expect(state.delegationBatchHandoffs).toEqual([{ batchId: 'fresh-batch', revision: 1, received: false }]);

        // P2-2: Early batch summary mail followed by 250 queued ordinary sibling messages must NOT evict the pending batch receipt.
        const earlyMailId = batchDoneMailId('delayed-batch', 1);
        client.sendSessionProtocolMessage({ id: 'e-start', role: 'agent', time: 340, turn: 'e-turn', ev: { t: 'turn-start', localIds: [`session-mail:${earlyMailId}`] } });
        client.sendSessionProtocolMessage({ id: 'e-end', role: 'agent', time: 341, turn: 'e-turn', ev: { t: 'turn-end', status: 'completed' } });
        await waitForCheck(() => expect(state.delegationConsumedMailIds).toContain(earlyMailId));

        // Prime lastSeq via v3 fetchMessages with a burst of 250 ordinary messages (>200).
        const ordinaryMessages = Array.from({ length: 250 }, (_, i) => {
            const msgMailId = `mail_${String(i).padStart(24, '0')}`;
            const encryptedMsg = encodeBase64(encrypt(session.encryptionKey, session.encryptionVariant, {
                role: 'user',
                content: { type: 'text', text: `Ordinary mail ${i}` },
                meta: { sentFrom: 'paws-session-mail', sessionMail: { mailId: msgMailId, kind: 'message', fromSessionId: 'sib', toSessionId: session.id, subject: 'Chat', hopCount: 1 } },
            }));
            return { id: `m-${i}`, seq: i + 1, content: { t: 'encrypted', c: encryptedMsg }, localId: `session-mail:${msgMailId}`, createdAt: 350 + i, updatedAt: 350 + i };
        });
        mockAxiosGet.mockResolvedValueOnce({ data: { messages: ordinaryMessages, hasMore: false } });
        const connectHandler = mockSocket.on.mock.calls.find((call: any[]) => call[0] === 'connect')![1];
        connectHandler();
        await waitForCheck(() => expect(mockAxiosGet).toHaveBeenCalledTimes(1));

        for (let i = 0; i < 250; i += 1) {
            const msgMailId = `mail_${String(i).padStart(24, '0')}`;
            client.sendSessionProtocolMessage({ id: `chat-s-${i}`, role: 'agent', time: 700 + i * 2, turn: `chat-${i}`, ev: { t: 'turn-start', localIds: [`session-mail:${msgMailId}`] } });
            client.sendSessionProtocolMessage({ id: `chat-e-${i}`, role: 'agent', time: 701 + i * 2, turn: `chat-${i}`, ev: { t: 'turn-end', status: 'completed' } });
        }
        await waitForCheck(() => expect(state.turnStatus).toMatchObject({ status: 'completed', turnId: 'chat-249' }));
        expect(state.delegationConsumedMailIds).toEqual([earlyMailId]);
        await client.close();
    });

    it('captures pre-upgrade legacy boundary across reconnect CAS version-mismatch and preserves standalone handoffs when tasks metadata is omitted', async () => {
        const revA = { id: 'rev-a', version: 1, parentSessionId: session.id, title: 'Reviewer A', roleName: 'Reviewer A',
            status: 'completed', startedAt: 1, updatedAt: 10, finishedAt: 10, resultAvailable: true, agent: 'codex' } as const;
        const revB = { id: 'rev-b', version: 1, parentSessionId: session.id, title: 'Reviewer B', roleName: 'Reviewer B',
            status: 'completed', startedAt: 1, updatedAt: 11, finishedAt: 11, resultAvailable: true, agent: 'antigravity' } as const;
        const sealedLegacyBatch = {
            id: 'legacy-reconnect-batch',
            parentSessionId: session.id,
            title: 'Legacy blind review',
            mode: 'blind-review' as const,
            status: 'sealed-no-judge' as const,
            round: 1,
            artifact: { kind: 'document' as const, bundleId: '11111111-1111-4111-8111-111111111111', sha256: 'a'.repeat(64) },
            deadlineAt: 600,
            minCompleted: 2,
            sealedRevision: 1,
            sealedAt: 11,
            createdAt: 1,
            updatedAt: 11,
            finishedAt: 11,
            members: [
                { slotId: 'reviewer-A', anonymousLabel: 'Reviewer A', taskId: 'rev-a', version: 1, roleName: 'Reviewer A', agent: 'codex' as const, status: 'completed' as const, startedAt: 1, updatedAt: 10, finishedAt: 10, includedInSeal: true },
                { slotId: 'reviewer-B', anonymousLabel: 'Reviewer B', taskId: 'rev-b', version: 1, roleName: 'Reviewer B', agent: 'antigravity' as const, status: 'completed' as const, startedAt: 1, updatedAt: 11, finishedAt: 11, includedInSeal: true },
            ],
        };

        // Reconnect starts with fresh local agentState=null (version 0); server holds pre-upgrade dirty state at version 5.
        session.metadata = {
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: [revA, revB] },
            delegationBatchesV1: { version: 1, batches: [sealedLegacyBatch] },
        };
        session.agentState = null;
        session.agentStateVersion = 0;

        let serverVersion = 5;
        let serverState: AgentState = {
            turnStatus: { status: 'completed', updatedAt: 100 },
            delegationHandoffs: [
                { taskId: 'rev-a', version: 1, received: false },
                { taskId: 'rev-b', version: 1, received: false },
            ],
        };
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: any) => {
            if (event !== 'update-state') return { result: 'success', version: 99, metadata: payload?.metadata };
            if (payload.expectedVersion !== serverVersion) {
                return {
                    result: 'version-mismatch',
                    version: serverVersion,
                    agentState: encodeBase64(encrypt(session.encryptionKey, session.encryptionVariant, serverState)),
                };
            }
            serverState = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(payload.agentState)) as AgentState;
            return { result: 'success', version: ++serverVersion, agentState: payload.agentState };
        });

        // First turn starts -> hits version-mismatch -> captures legacyUpgradeBoundaryAt=100 from server state.
        client.sendSessionProtocolMessage({ id: 'rc-start', role: 'agent', time: 200, turn: 'rc-turn', ev: { t: 'turn-start', localIds: ['user-rc'] } });
        await waitForCheck(() => expect(serverState.turnStatus).toMatchObject({ status: 'running', turnId: 'rc-turn' }));

        // Metadata republish while first turn is running heals old dirty members instead of freezing received:false.
        receiveMetadata({
            ...session.metadata,
            delegationBatchesV1: { version: 1, batches: [{ ...sealedLegacyBatch, updatedAt: 12 }] },
        }, 2);
        await waitForCheck(() => expect(serverState.delegationHandoffs).toBeUndefined());
        expect(serverState.delegationBatchHandoffs).toBeUndefined();

        client.sendSessionProtocolMessage({ id: 'rc-end', role: 'agent', time: 205, turn: 'rc-turn', ev: { t: 'turn-end', status: 'completed' } });
        await waitForCheck(() => expect(serverState.turnStatus).toMatchObject({ status: 'completed', turnId: 'rc-turn' }));
        expect(serverState.delegationHandoffs).toBeUndefined();
        expect(serverState.delegationBatchHandoffs).toBeUndefined();

        // Standalone handoff is preserved when remote metadata omits delegationV2/delegatedTasks.
        const solo = { id: 'solo-1', version: 1, parentSessionId: session.id, title: 'Solo Review', roleName: 'Reviewer',
            status: 'running', startedAt: 210, updatedAt: 210, resultAvailable: false, agent: 'codex' } as const;
        receiveMetadata({
            ...session.metadata,
            delegationV2: { version: 2, roles: [], tasks: [solo] },
            delegationBatchesV1: undefined,
        }, 3);
        client.sendSessionProtocolMessage({ id: 's-start', role: 'agent', time: 220, turn: 's-turn', ev: { t: 'turn-start', localIds: ['dispatch-solo'] } });
        client.sendSessionProtocolMessage({ id: 's-end', role: 'agent', time: 221, turn: 's-turn', ev: { t: 'turn-end', status: 'completed' } });
        await waitForCheck(() => expect(serverState.delegationHandoffs).toEqual([{ taskId: 'solo-1', version: 1, received: false }]));

        receiveMetadata({
            ...session.metadata,
            name: 'Legacy rename omitting delegation fields',
            delegationV2: undefined,
            delegatedTasks: undefined,
            delegationBatchesV1: undefined,
        }, 4);
        client.sendSessionProtocolMessage({ id: 's2-start', role: 'agent', time: 230, turn: 's2-turn', ev: { t: 'turn-start', localIds: ['unrelated-after-omit'] } });
        client.sendSessionProtocolMessage({ id: 's2-end', role: 'agent', time: 231, turn: 's2-turn', ev: { t: 'turn-end', status: 'completed' } });
        await waitForCheck(() => expect(serverState.turnStatus).toMatchObject({ status: 'completed', turnId: 's2-turn' }));
        expect(serverState.delegationHandoffs).toEqual([{ taskId: 'solo-1', version: 1, received: false }]);
        await client.close();
    });

    it('persists root protocol lifecycle outcomes and keeps them after the normal ready event', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        let version = 0;
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: any) => {
            if (event !== 'update-state') return { result: 'error' };
            version += 1;
            return { result: 'success', version, agentState: payload.agentState };
        });

        client.sendSessionProtocolMessage({
            id: 'start-1', time: 100, role: 'agent', turn: 'turn-1', ev: { t: 'turn-start' },
        });
        client.sendSessionProtocolMessage({
            id: 'end-1', time: 101, role: 'agent', turn: 'turn-1', ev: { t: 'turn-end', status: 'completed' },
        });

        await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2));
        const terminalPayload = mockSocket.emitWithAck.mock.calls[1][1];
        expect(decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(terminalPayload.agentState))).toEqual({
            turnStatus: { status: 'completed', updatedAt: 101, turnId: 'turn-1' },
        });

        client.sendSessionEvent({ type: 'ready' });
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
    });

    it('ignores subagent lifecycle envelopes for the root persisted status', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });

        client.sendSessionProtocolMessage({
            id: 'child-start',
            time: 100,
            role: 'agent',
            turn: 'child-turn',
            subagent: 'child-1',
            ev: { t: 'turn-start' },
        });
        await new Promise(resolve => setTimeout(resolve, 10));

        expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
    });

    it('persists the current Codex worker identity and recovery capability after a metadata version conflict', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const latest = { ...session.metadata, hostPid: 12, capabilities: { regenerateTitle: true }, codexSyncCursor: { threadId: 'thread', turnId: 'latest-turn' } };
        const worker = { ...session.metadata, hostPid: 99, capabilities: { codexCredentialRecovery: true } };
        mockSocket.emitWithAck.mockResolvedValueOnce({ result: 'version-mismatch', version: 3, metadata: encryptContent(session, latest) })
            .mockImplementationOnce(async (_event: string, payload: any) => ({ result: 'success', version: 4, metadata: payload.metadata }));
        await client.updateMetadataAndAwait(meta => applyCodexReconnectUpdate(meta, worker));
        expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
        const saved = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(mockSocket.emitWithAck.mock.calls[1][1].metadata));
        expect(saved).toMatchObject({ hostPid: 99, capabilities: { regenerateTitle: true, codexCredentialRecovery: true }, codexSyncCursor: latest.codexSyncCursor });
    });

    it('fresh ready clears stale running while preserving permission state through a version retry', async () => {
        (session as any).agentState = { turnStatus: { status: 'running', updatedAt: 50, turnId: 'stale-turn' } };
        session.agentStateVersion = 2;
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        const latest = {
            requests: { permission: { tool: 'Bash', arguments: {}, createdAt: 1 } },
            turnStatus: { status: 'running', updatedAt: 50, turnId: 'stale-turn' },
        };
        mockSocket.emitWithAck
            .mockResolvedValueOnce({
                result: 'version-mismatch',
                version: 3,
                agentState: encryptContent(session, latest),
            })
            .mockImplementationOnce(async (_event: string, payload: any) => ({
                result: 'success',
                version: 4,
                agentState: payload.agentState,
            }));

        client.sendSessionEvent({ type: 'ready' });

        await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2));
        expect(mockSocket.emitWithAck.mock.calls[1][1].expectedVersion).toBe(3);
        expect(decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(mockSocket.emitWithAck.mock.calls[1][1].agentState),
        )).toEqual({ requests: latest.requests });
    });

    it('maps legacy Gemini aborts conservatively while preserving explicit failures', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
        mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({
            result: 'success',
            version: 1,
            agentState: payload.agentState,
        }));

        client.sendAgentMessage('gemini', { type: 'turn_aborted', id: 'legacy-abort' });
        await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1));
        expect(decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(mockSocket.emitWithAck.mock.calls[0][1].agentState),
        )).toEqual({
            turnStatus: expect.objectContaining({ status: 'cancelled', turnId: 'legacy-abort' }),
        });

        client.sendAgentMessage('gemini', { type: 'turn_aborted', id: 'error-abort', status: 'failed' });
        await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2));
        expect(decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(mockSocket.emitWithAck.mock.calls[1][1].agentState),
        )).toEqual({
            turnStatus: expect.objectContaining({ status: 'failed', turnId: 'error-abort' }),
        });
    });

    it('atomically replays buffered image and text events in their original order', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const body = (name: string, file: boolean) => file ? {
            role: 'session', content: { type: 'session', data: { id: name, time: 1, role: 'user',
                ev: { t: 'file', ref: name, name: name + '.png', size: 4 } } },
        } : { role: 'user', content: { type: 'text', text: name } };
        const sequence = [body('a', true), body('a', false), body('b', true), body('b', false)];
        mockAxiosGet.mockResolvedValueOnce({ data: { messages: sequence.map((item, index) => ({
            id: String(index), seq: index + 1, content: { t: 'encrypted', c: encryptContent(session, item) },
            localId: null, createdAt: 1, updatedAt: 1,
        })), hasMore: false } });
        await (client as any).fetchMessages();
        const seen: string[] = [];
        client.onUserMessage(message => seen.push('text:' + message.content.text),
            file => seen.push('file:' + file.content.data.ev.ref));
        expect(seen).toEqual(['file:a', 'text:a', 'file:b', 'text:b']);
    });

    it('binds cancellation to the exact isolated root input and clears it at turn end', () => {
        const client = new ApiSessionClient('fake-token', session);
        client.sendSessionProtocolMessage({ id: 'start-owned', time: 1, role: 'agent', turn: 'owned', ev: { t: 'turn-start', localIds: ['delegated-input'] } });
        expect(client.isCurrentRootTurnInput('owned', 'delegated-input')).toBe(true);
        expect(client.isCurrentRootTurnInput('owned', 'other-input')).toBe(false);
        client.sendSessionProtocolMessage({ id: 'subagent-start', time: 2, role: 'agent', subagent: 'native-child', turn: 'other', ev: { t: 'turn-start', localIds: ['other-input'] } });
        expect(client.isCurrentRootTurnInput('owned', 'delegated-input')).toBe(true);
        client.sendSessionProtocolMessage({ id: 'end-owned', time: 3, role: 'agent', turn: 'owned', ev: { t: 'turn-end', status: 'cancelled' } });
        expect(client.isCurrentRootTurnInput('owned', 'delegated-input')).toBe(false);
        client.sendSessionProtocolMessage({ id: 'start-batched', time: 4, role: 'agent', turn: 'batch', ev: { t: 'turn-start', localIds: ['delegated-input', 'user-input'] } });
        expect(client.isCurrentRootTurnInput('batch', 'delegated-input')).toBe(false);
    });

    it('acknowledges delegation publication only after its metadata is actually retained', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const handler = (client as any).rpcHandlerManager.registerHandler.mock.calls.find(([name]: [string]) => name === 'delegation-publish')[1];
        const write = vi.spyOn(client, 'updateMetadataAndAwait').mockResolvedValue(undefined);
        await expect(handler({ roles: [], tasks: [] })).rejects.toThrow('publication was not acknowledged');
        write.mockImplementation(async update => { (client as any).metadata = update(client.getMetadata()!); });
        await expect(handler({ roles: [], tasks: [] })).resolves.toEqual({ success: true });
        expect(client.getMetadata()?.delegationProtocol).toBe(1);
        await expect(handler({ roles: [], tasks: [{ id: 'task', parentSessionId: 'another-parent', title: 'Task', roleId: 'role', roleName: 'Writer',
            agent: 'antigravity', model: 'observed-model', version: 1, status: 'running', startedAt: 1, updatedAt: 1, resultAvailable: false }] })).rejects.toThrow('another parent');
        expect(client.getMetadata()?.delegatedTasks).toEqual([]);
    });

    it('enqueues a verified delegated input at most once across input handler rebinding', () => {
        const client = new ApiSessionClient('fake-token', session);
        const reporter = { acceptMessage: vi.fn(() => true), processorStartupFailed: vi.fn() };
        (client as any).delegationReporter = reporter;
        const first = vi.fn(); client.onUserMessage(first);
        const message = { role: 'user', content: { type: 'text', text: 'scoped task' }, localId: 'delegated-input', meta: { delegation: {} } };
        (client as any).pendingMessageCallback(message);
        (client as any).pendingMessageCallback(message);
        expect(first).toHaveBeenCalledTimes(1);
        const rebound = vi.fn(); client.onUserMessage(rebound);
        (client as any).pendingMessageCallback(message);
        expect(rebound).not.toHaveBeenCalled();
        expect(reporter.acceptMessage).toHaveBeenCalledTimes(1);
    });

    it('rejects delegated input without a bound reporter or with invalid provenance', () => {
        const client = new ApiSessionClient('fake-token', session);
        expect(client.canRetireDelegation({ localId: 'delegation:forged:1:input', expectedTurnId: 'forged-root' })).toBe(false);
        const callback = vi.fn(); client.onUserMessage(callback);
        const message = { role: 'user', content: { type: 'text', text: 'not a verified task' }, localId: 'bad-input', meta: { delegation: {} } };
        (client as any).pendingMessageCallback(message);
        (client as any).delegationReporter = { acceptMessage: vi.fn(() => false) };
        (client as any).pendingMessageCallback(message);
        expect(callback).not.toHaveBeenCalled();
        expect(client.hasPendingUserInputs()).toBe(false);
    });

    it('acknowledges only the removed queued input without reporting rejection', () => {
        const client = new ApiSessionClient('fake-token', session);
        const reject = vi.spyOn((client as any).scheduledRunTracker, 'rejectMessage').mockImplementation(() => {});
        client.onUserMessage(vi.fn());
        const receive = (client as any).pendingMessageCallback;
        receive({ role: 'user', content: { type: 'text', text: 'first' }, localId: 'cancelled' });
        receive({ role: 'user', content: { type: 'text', text: 'second' }, localId: 'preserved' });
        client.acknowledgeCancelledUserInput('cancelled');
        expect(client.hasPendingUserInputs()).toBe(true);
        client.acknowledgeCancelledUserInput('preserved');
        expect(client.hasPendingUserInputs()).toBe(false);
        expect(reject).not.toHaveBeenCalled();
    });

    it('permits bound idle retirement only after exact queue removal is acknowledged through the real reporter', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'paws-retire-queued-'));
        try {
            const descriptor = { directory, taskId: 'queued-task', parentSessionId: 'queued-parent', nonce: 'a'.repeat(64) };
            const binding = { taskId: descriptor.taskId, parentSessionId: descriptor.parentSessionId,
                nonce: descriptor.nonce, version: 1, requestId: 'queued-request' };
            const localId = delegationLocalId(binding);
            writeDelegationBinding(directory, { ...binding, childSessionId: session.id, localId });
            mockDelegationLaunchContext.mockReturnValue(descriptor);
            const client = new ApiSessionClient('fake-token', session);
            const queue = new MessageQueue2(() => 'one-mode');
            client.onUserMessage(message => { queue.push(message.content.text, {}, undefined, message.localId, true); });
            (client as any).pendingMessageCallback({ localId, content: { type: 'text', text: 'cancel before start' }, meta: { delegation: binding } });
            expect(queue.size()).toBe(1);
            expect(client.canRetireDelegation({ localId })).toBe(false);
            expect(queue.removeByLocalId('another-input')).toBe(false);
            expect(client.canRetireDelegation({ localId })).toBe(false);
            expect(queue.removeByLocalId(localId)).toBe(true);
            client.acknowledgeCancelledUserInput(localId);
            expect(queue.size()).toBe(0);
            expect(client.hasPendingUserInputs()).toBe(false);
            expect(client.canRetireDelegation({ localId })).toBe(true);
            expect(typeof (client as any).beginDelegationRetirement).toBe('function');
            (client as any).beginDelegationRetirement();
            (client as any).pendingMessageCallback({ localId: 'late-user-input', content: { type: 'text', text: 'must not enqueue' } });
            expect(queue.size()).toBe(0);
            expect(client.hasPendingUserInputs()).toBe(false);
        } finally { await rm(directory, { recursive: true, force: true }); }
    });

    it.each(['discarded input', 'local command', 'informational event'] as const)('admits a scheduled prompt after a %s has been consumed', async reason => {
        const client = new ApiSessionClient('fake-token', session);
        const tracker = (client as any).scheduledRunTracker;
        vi.spyOn(tracker, 'acceptMessage').mockImplementation(() => {});
        const reject = vi.spyOn(tracker, 'rejectMessage').mockImplementation(() => {});
        const seen = vi.fn(); client.onUserMessage(seen);
        const receive = (client as any).pendingMessageCallback;
        receive({ role: 'user', content: { type: 'text', text: '/status' }, localId: 'consumed' });
        if (reason === 'informational event') { client.sendSessionEvent({ type: 'message', message: 'Available skills' }); client.discardUserInputs(['consumed']); }
        else if (reason === 'discarded input') client.discardUserInputs(['consumed']);
        else for (const envelope of immediateCodexCommandEnvelopes('Status', ['consumed'])) client.sendSessionProtocolMessage(envelope);
        reject.mockClear();
        receive({ role: 'user', content: { type: 'text', text: 'scheduled' }, localId: 'scheduled:test', meta: { scheduledRun: {} } });
        expect(seen).toHaveBeenCalledTimes(2);
        expect(reject).not.toHaveBeenCalled();
    });

    it('fetchMessages uses after_seq=0 initially and routes user messages to callback', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);

        const userMessage = {
            role: 'user',
            content: {
                type: 'text',
                text: 'from fetch'
            }
        };

        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [
                    {
                        id: 'msg-1',
                        seq: 1,
                        content: {
                            t: 'encrypted',
                            c: encryptContent(session, userMessage)
                        },
                        localId: null,
                        createdAt: 1000,
                        updatedAt: 1000
                    }
                ],
                hasMore: false
            }
        });

        await (client as any).fetchMessages();

        expect(mockAxiosGet).toHaveBeenCalledTimes(1);
        expect(mockAxiosGet.mock.calls[0][0]).toBe('https://server.test/v3/sessions/test-session-id/messages');
        expect(mockAxiosGet.mock.calls[0][1].params).toEqual({
            after_seq: 0,
            limit: 100
        });
        expect(onUserMessage).toHaveBeenCalledWith(userMessage);
        expect((client as any).lastSeq).toBe(1);
    });

    it('fetchMessages uses incremental cursor and paginates while hasMore is true', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);

        (client as any).lastSeq = 2;

        const message3 = {
            role: 'user',
            content: { type: 'text', text: 'm3' }
        };
        const message4 = {
            role: 'user',
            content: { type: 'text', text: 'm4' }
        };

        mockAxiosGet
            .mockResolvedValueOnce({
                data: {
                    messages: [
                        {
                            id: 'msg-3',
                            seq: 3,
                            content: { t: 'encrypted', c: encryptContent(session, message3) },
                            localId: null,
                            createdAt: 3000,
                            updatedAt: 3000
                        }
                    ],
                    hasMore: true
                }
            })
            .mockResolvedValueOnce({
                data: {
                    messages: [
                        {
                            id: 'msg-4',
                            seq: 4,
                            content: { t: 'encrypted', c: encryptContent(session, message4) },
                            localId: null,
                            createdAt: 4000,
                            updatedAt: 4000
                        }
                    ],
                    hasMore: false
                }
            });

        await (client as any).fetchMessages();

        expect(mockAxiosGet).toHaveBeenCalledTimes(2);
        expect(mockAxiosGet.mock.calls[0][1].params.after_seq).toBe(2);
        expect(mockAxiosGet.mock.calls[1][1].params.after_seq).toBe(3);
        expect(onUserMessage).toHaveBeenCalledTimes(2);
        expect((client as any).lastSeq).toBe(4);
    });

    it('fetchMessages stops pagination when hasMore is true but seq cursor does not advance', async () => {
        const client = new ApiSessionClient('fake-token', session);
        (client as any).lastSeq = 2;

        mockAxiosGet
            .mockResolvedValueOnce({
                data: {
                    messages: [],
                    hasMore: true
                }
            })
            .mockRejectedValueOnce(new Error('should not request another page when cursor is stalled'));

        await expect((client as any).fetchMessages()).resolves.toBeUndefined();

        expect(mockAxiosGet).toHaveBeenCalledTimes(1);
        expect(mockAxiosGet.mock.calls[0][1].params.after_seq).toBe(2);
        expect((client as any).lastSeq).toBe(2);
    });

    it('routes non-user fetched messages through EventEmitter message event', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        const onMessage = vi.fn();
        client.onUserMessage(onUserMessage);
        client.on('message', onMessage);

        const userMessage = {
            role: 'user',
            content: { type: 'text', text: 'user text' }
        };
        const agentMessage = {
            role: 'agent',
            content: {
                type: 'output',
                data: { answer: 'agent response' }
            }
        };

        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [
                    {
                        id: 'msg-1',
                        seq: 1,
                        content: { t: 'encrypted', c: encryptContent(session, userMessage) },
                        localId: null,
                        createdAt: 1000,
                        updatedAt: 1000
                    },
                    {
                        id: 'msg-2',
                        seq: 2,
                        content: { t: 'encrypted', c: encryptContent(session, agentMessage) },
                        localId: null,
                        createdAt: 2000,
                        updatedAt: 2000
                    }
                ],
                hasMore: false
            }
        });

        await (client as any).fetchMessages();

        expect(onUserMessage).toHaveBeenCalledTimes(1);
        expect(onUserMessage).toHaveBeenCalledWith(userMessage);
        expect(onMessage).toHaveBeenCalledTimes(1);
        expect(onMessage).toHaveBeenCalledWith(agentMessage);
    });

    it('applies consecutive new-message updates directly (fast path)', () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);

        (client as any).lastSeq = 1;
        const userMessage = {
            role: 'user',
            content: { type: 'text', text: 'fast-path' }
        };

        emitSocketEvent('update', createNewMessageUpdate(2, encryptContent(session, userMessage)));

        expect(onUserMessage).toHaveBeenCalledTimes(1);
        expect(onUserMessage).toHaveBeenCalledWith(userMessage);
        expect((client as any).lastSeq).toBe(2);
        expect(mockAxiosGet).not.toHaveBeenCalled();
    });

    it('invalidates receive sync and fetches on seq gap', async () => {
        const client = new ApiSessionClient('fake-token', session);
        (client as any).lastSeq = 1;

        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [],
                hasMore: false
            }
        });

        emitSocketEvent('update', createNewMessageUpdate(3, encryptContent(session, {
            role: 'user',
            content: { type: 'text', text: 'gap' }
        })));

        await waitForCheck(() => {
            expect(mockAxiosGet).toHaveBeenCalledTimes(1);
        });
        expect(mockAxiosGet.mock.calls[0][1].params.after_seq).toBe(1);
    });

    it('invalidates receive sync on first message when lastSeq is 0', async () => {
        const client = new ApiSessionClient('fake-token', session);

        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [],
                hasMore: false
            }
        });

        emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, {
            role: 'user',
            content: { type: 'text', text: 'first' }
        })));

        await waitForCheck(() => {
            expect(mockAxiosGet).toHaveBeenCalledTimes(1);
        });
        expect(mockAxiosGet.mock.calls[0][1].params.after_seq).toBe(0);
    });

    it('invalidates receive sync for duplicate and stale seq values', async () => {
        const client = new ApiSessionClient('fake-token', session);
        (client as any).lastSeq = 5;

        mockAxiosGet.mockResolvedValue({
            data: {
                messages: [],
                hasMore: false
            }
        });

        emitSocketEvent('update', createNewMessageUpdate(5, encryptContent(session, {
            role: 'user',
            content: { type: 'text', text: 'duplicate' }
        })));
        emitSocketEvent('update', createNewMessageUpdate(4, encryptContent(session, {
            role: 'user',
            content: { type: 'text', text: 'stale' }
        })));

        await waitForCheck(() => {
            expect(mockAxiosGet).toHaveBeenCalledTimes(2);
        });
        expect(mockAxiosGet.mock.calls[0][1].params.after_seq).toBe(5);
        expect(mockAxiosGet.mock.calls[1][1].params.after_seq).toBe(5);
    });

    it('keeps the receive cursor unchanged after successful outbox flush', async () => {
        const client = new ApiSessionClient('fake-token', session);
        (client as any).lastSeq = 10;

        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-9', seq: 9, localId: 'l9', createdAt: 9, updatedAt: 9 }]
            }
        });

        client.sendCodexMessage({ type: 'older' });
        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });
        expect((client as any).lastSeq).toBe(10);

        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-11', seq: 11, localId: 'l11', createdAt: 11, updatedAt: 11 }]
            }
        });

        client.sendCodexMessage({ type: 'newer' });
        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(2);
        });
        expect((client as any).lastSeq).toBe(10);
    });

    it('does not skip an in-flight user message when outbound messages receive later seqs first', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);
        (client as any).lastSeq = 10;

        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-12', seq: 12, localId: 'agent-out', createdAt: 12, updatedAt: 12 }]
            }
        });

        client.sendCodexMessage({ type: 'agent-output-after-user-message' });
        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const queuedUserMessage = {
            role: 'user',
            content: { type: 'text', text: 'queued while codex was running' }
        };

        emitSocketEvent('update', createNewMessageUpdate(11, encryptContent(session, queuedUserMessage)));

        await waitForCheck(() => {
            expect(onUserMessage).toHaveBeenCalledTimes(1);
        });
        expect(onUserMessage).toHaveBeenCalledWith(queuedUserMessage);
    });

    it('flushOutbox tolerates missing response.data.messages and keeps lastSeq unchanged', async () => {
        const client = new ApiSessionClient('fake-token', session);
        (client as any).lastSeq = 7;

        mockAxiosPost.mockResolvedValueOnce({
            data: {}
        });

        client.sendCodexMessage({ type: 'no-messages-field' });
        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        expect((client as any).lastSeq).toBe(7);
        expect((client as any).pendingOutbox).toHaveLength(0);
    });

    it('triggers receive catch-up fetch on socket reconnect', async () => {
        new ApiSessionClient('fake-token', session);

        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [],
                hasMore: false
            }
        });

        emitSocketEvent('connect');

        await waitForCheck(() => {
            expect(mockAxiosGet).toHaveBeenCalledTimes(1);
        });
        expect(mockAxiosGet.mock.calls[0][1].params.after_seq).toBe(0);
    });

    it('downloads a presigned S3 attachment URL without bearer auth', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const presignedUrl = 'https://bucket.oss-cn-hangzhou.aliyuncs.com/sessions/test-session-id/attachments/a.enc?X-Amz-Signature=sig';
        const mockFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(new Uint8Array([1, 2, 3])),
        );

        mockAxiosPost.mockResolvedValueOnce({ data: { downloadUrl: presignedUrl } });

        const data = await client.downloadAttachment('sessions/test-session-id/attachments/a.enc');

        expect(mockAxiosPost).toHaveBeenCalledWith(
            'https://server.test/v1/sessions/test-session-id/attachments/request-download',
            { ref: 'sessions/test-session-id/attachments/a.enc' },
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: 'Bearer fake-token' }),
            }),
        );
        expect(data).toEqual(new Uint8Array([1, 2, 3]));
        expect(mockAxiosGet).not.toHaveBeenCalled();
        expect(mockFetch).toHaveBeenCalledWith(
            presignedUrl,
            expect.objectContaining({
                headers: {},
                signal: expect.any(AbortSignal),
            }),
        );
    });

    it('keeps bearer auth and normal proxy behavior for server-hosted attachment downloads', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const downloadUrl = 'https://server.test/v1/sessions/test-session-id/attachments/a.enc';
        const mockFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(new Uint8Array([1, 2, 3])),
        );

        mockAxiosPost.mockResolvedValueOnce({ data: { downloadUrl } });

        const data = await client.downloadAttachment('sessions/test-session-id/attachments/a.enc');

        expect(data).toEqual(new Uint8Array([1, 2, 3]));
        expect(mockAxiosGet).not.toHaveBeenCalled();
        expect(mockFetch).toHaveBeenCalledWith(
            downloadUrl,
            expect.objectContaining({
                headers: { Authorization: 'Bearer fake-token' },
                signal: expect.any(AbortSignal),
            }),
        );
    });

    it('flushes preview expiry notifications before closing the transport', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const order: string[] = [];
        client.once('before-close', () => order.push('expire previews'));
        vi.spyOn(client, 'flush').mockImplementation(async () => { order.push('flush'); });
        mockSocket.close.mockImplementation(() => order.push('close'));
        await client.close();
        expect(order).toEqual(['expire previews', 'flush', 'close']);
    });

    it('does not reconnect when intentional transport close emits disconnect', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connect.mockClear();
        mockSocket.close.mockImplementation(() => {
            mockSocket.connected = false;
            emitSocketEvent('disconnect', 'io client disconnect');
        });

        await client.close();
        await vi.advanceTimersByTimeAsync(10_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    it('cancels reconnects queued before intentional close', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connect.mockClear();
        mockSocket.connected = false;
        emitSocketEvent('disconnect', 'transport close');

        await client.close();
        await vi.advanceTimersByTimeAsync(10_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    it('ignores late connection events after intentional close', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        const connected = vi.fn();
        client.on('connected', connected);
        mockSocket.connect.mockClear();
        mockAxiosGet.mockResolvedValue({ data: { messages: [], hasMore: false } });
        await client.close();

        mockSocket.connected = false;
        emitSocketEvent('connect_error', new Error('late connection error'));
        mockSocket.connected = true;
        emitSocketEvent('connect');
        await vi.advanceTimersByTimeAsync(10_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
        expect(client.rpcHandlerManager.onSocketConnect).not.toHaveBeenCalled();
        expect(connected).not.toHaveBeenCalled();
        expect(mockAxiosGet).not.toHaveBeenCalled();
        expect(mockSocket.close).toHaveBeenCalledTimes(2);
    });

    it('prevents reconnection while asynchronous close cleanup is pending', async () => {
        vi.useFakeTimers();
        let finishDispose!: () => void;
        vi.spyOn(PortableContextStore.prototype, 'dispose').mockImplementationOnce(() => new Promise<void>(resolve => {
            finishDispose = resolve;
        }));
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connect.mockClear();
        const closing = client.close();

        try {
            mockSocket.connected = false;
            emitSocketEvent('disconnect', 'transport close');
            await vi.advanceTimersByTimeAsync(10_000);
            expect(mockSocket.connect).not.toHaveBeenCalled();
        } finally {
            finishDispose();
            await closing;
        }
    });

    it('still reconnects after an unexpected disconnect and stops retries after connecting', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connect.mockClear();
        mockSocket.connected = false;
        mockAxiosGet.mockResolvedValue({ data: { messages: [], hasMore: false } });
        emitSocketEvent('disconnect', 'transport close');

        await vi.advanceTimersByTimeAsync(1_000);
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);
        mockSocket.connected = true;
        emitSocketEvent('connect');
        await vi.advanceTimersByTimeAsync(10_000);

        expect(mockSocket.connect).toHaveBeenCalledTimes(1);
        expect(client.rpcHandlerManager.onSocketConnect).toHaveBeenCalledTimes(1);
        await client.close();
    });

    it.each(['pdf', 'html'])('publishes changed encrypted Goal snapshots and previews %s bytes through the encrypted attachment lane without chat', async (extension) => {
        const home = await mkdtemp(join(tmpdir(), 'goal-api-'));
        let client: ApiSessionClient | undefined;
        try {
            const feature = join(home, '.codex/skills/goal-first-ops/projects/demo/features/goal');
            const taskDirectory = join(feature, 'tasks/01-task');
            await mkdir(taskDirectory, { recursive: true });
            await writeFile(join(feature, 'index.md'), '# Goal');
            await writeFile(join(taskDirectory, 'index.md'), `---\nstatus: pending\n---\n# Task\n目标摘要：Actual goal\n## 当前产物\n[Original document](报告.${extension})`);
            const original = Buffer.from(extension === 'pdf' ? '%PDF-1.7\nOriginal document bytes' : '<!doctype html><h1>原文</h1>' + 'x'.repeat(4704647));
            await writeFile(join(taskDirectory, `报告.${extension}`), original);
            session.metadata.homeDir = home;
            session.metadata.path = home;
            mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: any) => ({ result: 'success', version: payload.expectedVersion + 1, metadata: payload.metadata }));
            client = new ApiSessionClient('fake-token', session);
            const manager = (client as any).rpcHandlerManager;
            const read = manager.registerHandler.mock.calls.find(([method]: string[]) => method === 'goalBoardRead')[1];
            const artifact = manager.registerHandler.mock.calls.find(([method]: string[]) => method === 'goalBoardArtifact')[1];
            const result = await read({ featurePath: await realpath(feature) });
            expect(result.success).toBe(true);
            await client.updateMetadataAndAwait(metadata => metadata);
            const metadataUpdates = mockSocket.emitWithAck.mock.calls.filter(([event]: string[]) => event === 'update-metadata');
            expect(metadataUpdates).toHaveLength(1);
            expect(decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(metadataUpdates[0][1].metadata))).toMatchObject({ goalBoardSnapshot: { tasks: [{ status: 'pending', goal: 'Actual goal' }] } });
            await read({ featurePath: await realpath(feature) });
            await client.updateMetadataAndAwait(metadata => metadata);
            expect(mockSocket.emitWithAck.mock.calls.filter(([event]: string[]) => event === 'update-metadata')).toHaveLength(1);
            expect(mockAxiosPost).not.toHaveBeenCalled();
            mockAxiosPost.mockResolvedValueOnce({ data: { ref: 'private-ref', uploadUrl: 'https://server.test/upload', method: 'PUT' } });
            mockAxiosPut.mockResolvedValueOnce({ status: 200 });
            const task = result.snapshot.tasks[0];
            const preview = await artifact({ featurePath: result.snapshot.featurePath, taskId: task.id, artifactId: task.artifacts[0].id });
            expect(preview).toMatchObject({ success: true, kind: 'attachment', attachment: { kind: 'file', mimeType: extension === 'pdf' ? 'application/pdf' : 'text/html', encrypted: true } });
            expect(Buffer.byteLength(JSON.stringify(preview))).toBeLessThan(16 * 1024);
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
            expect(mockAxiosPost.mock.calls[0][0]).toContain('/attachments/request-upload');
            const encrypted = mockAxiosPut.mock.calls[0][1];
            expect(Buffer.from(encrypted)).not.toEqual(original);
            expect(Buffer.from(decryptBlob(encrypted, await client.getBlobKey())!)).toEqual(original);
            expect(mockSocket.emit.mock.calls.some(([event]: string[]) => event === 'message')).toBe(false);
        } finally {
            await client?.close();
            await rm(home, { recursive: true, force: true });
        }
    }, 30_000); // Multi-MiB encryption/decryption can exceed the default 5s on shared CI runners.

    it('registers Goal Board RPCs and disposes its lifecycle-owned handlers on close', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const manager = (client as any).rpcHandlerManager;
        for (const method of ['goalBoardCatalog', 'goalBoardRead', 'goalBoardArtifact', 'goalBoardStartTask']) {
            expect(manager.registerHandler).toHaveBeenCalledWith(method, expect.any(Function));
        }
        await client.close();
        for (const method of ['goalBoardCatalog', 'goalBoardRead', 'goalBoardArtifact', 'goalBoardStartTask']) {
            expect(manager.unregisterHandler).toHaveBeenCalledWith(method);
        }
        expect(manager.unregisterHandler).toHaveBeenCalledTimes(4);
    });

    it('stops send and receive sync loops on close', async () => {
        const client = new ApiSessionClient('fake-token', session);
        await client.close();

        mockAxiosGet.mockResolvedValue({
            data: {
                messages: [],
                hasMore: false
            }
        });
        mockAxiosPost.mockResolvedValue({
            data: {
                messages: []
            }
        });

        emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, {
            role: 'user',
            content: { type: 'text', text: 'after-close' }
        })));
        client.sendCodexMessage({ type: 'after-close-send' });

        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(mockSocket.close).toHaveBeenCalledTimes(1);
        expect(mockAxiosGet).not.toHaveBeenCalled();
        expect(mockAxiosPost).not.toHaveBeenCalled();
    });

    it('suppresses session-mail human activity during historical replay and reports live human messages on reconnected parents', async () => {
        mockNotifyDaemonSessionMailActivity.mockClear();
        const reconnectedSession: Session = {
            ...session,
            seq: 5,
            metadata: {
                ...session.metadata,
                delegatedTasks: [{
                    id: 'task-1',
                    parentSessionId: session.id,
                    title: 'Audit',
                    roleId: 'role-1',
                    roleName: 'Codex',
                    agent: 'codex',
                    model: 'gpt-5.4',
                    version: 1,
                    status: 'completed',
                    startedAt: 1,
                    updatedAt: 2,
                    resultAvailable: true,
                }],
            },
        };
        const client = new ApiSessionClient('fake-token', reconnectedSession);
        const received: string[] = [];
        client.onUserMessage(msg => received.push(msg.content.text));

        // Historical catch-up fetch returns seq <= initialMessageSeq (5): MUST NOT fire human activity reset
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [
                    {
                        id: 'm1',
                        seq: 4,
                        localId: 'old-human-1',
                        content: { t: 'encrypted', c: encryptContent(reconnectedSession, { role: 'user', content: { type: 'text', text: 'old prompt' } }) },
                    },
                    {
                        id: 'm2',
                        seq: 5,
                        localId: 'old-human-2',
                        content: { t: 'encrypted', c: encryptContent(reconnectedSession, { role: 'user', content: { type: 'text', text: 'old prompt 2' } }) },
                    },
                ],
                hasMore: false,
            },
        });

        emitSocketEvent('connect');
        await waitForCheck(() => expect(received).toEqual(['old prompt', 'old prompt 2']));
        expect(mockNotifyDaemonSessionMailActivity).not.toHaveBeenCalled();

        // Live human message with seq 6 > initialMessageSeq (5): MUST fire human activity reset with occurredAt
        emitSocketEvent('update', createNewMessageUpdate(6, encryptContent(reconnectedSession, {
            role: 'user',
            content: { type: 'text', text: 'fresh human follow-up' },
        })));
        expect(received).toEqual(['old prompt', 'old prompt 2', 'fresh human follow-up']);
        expect(mockNotifyDaemonSessionMailActivity).toHaveBeenCalledTimes(1);
        expect(mockNotifyDaemonSessionMailActivity).toHaveBeenCalledWith({
            sessionId: reconnectedSession.id,
            source: 'human',
            occurredAt: expect.any(Number),
        });

        await client.close();
    });

    it('bounds updateMetadataAndVerify with timeoutMs across missing ACK, offline socket, endless version-mismatch, and held lock', async () => {
        const client = new ApiSessionClient('fake-token', session);

        // 0. Disconnected socket waits up to timeoutMs and never queues into Socket.IO sendBuffer
        mockSocket.connected = false;
        mockSocket.emitWithAck.mockClear();
        const resOffline = await client.updateMetadataAndVerify(m => ({ ...m, hostPid: 1000 }), { timeoutMs: 50 });
        expect(resOffline).toBe(false);
        expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
        mockSocket.connected = true;

        // 1. Missing ACK never hangs, splices unsent sendBuffer entry, and emits cancel-update-metadata
        const fakeSendBuffer: Array<{ data: unknown[] }> = [];
        mockSocket.sendBuffer = fakeSendBuffer;
        const volatileEmit = vi.fn();
        mockSocket.volatile = {
            emit: volatileEmit,
            emitWithAck: vi.fn((event: string, payload: unknown) => {
                fakeSendBuffer.push({ data: [event, payload] });
                return new Promise(() => {});
            }),
        };
        const started1 = Date.now();
        const res1 = await client.updateMetadataAndVerify(m => ({ ...m, hostPid: 1111 }), { timeoutMs: 60 });
        expect(res1).toBe(false);
        expect(Date.now() - started1).toBeLessThan(500);
        expect(fakeSendBuffer).toHaveLength(0);
        expect(volatileEmit).toHaveBeenCalledWith('cancel-update-metadata', expect.objectContaining({ sid: session.id }));
        delete mockSocket.volatile;
        delete mockSocket.sendBuffer;

        // 2. Endless version-mismatch retries stop at timeoutMs
        let version = 10;
        mockSocket.emitWithAck.mockImplementation(async () => {
            version++;
            return {
                result: 'version-mismatch',
                version,
                metadata: encryptContent(session, { ...session.metadata, hostPid: 2222 }),
            };
        });
        const started2 = Date.now();
        const res2 = await client.updateMetadataAndVerify(m => ({ ...m, hostPid: 3333 }), { timeoutMs: 80 });
        expect(res2).toBe(false);
        expect(Date.now() - started2).toBeLessThan(600);

        // 3. Earlier hung updateMetadata holding metadataLock does not block updateMetadataAndVerify past timeoutMs
        mockSocket.emitWithAck.mockImplementation(() => new Promise(() => {}));
        client.updateMetadata(m => ({ ...m, hostPid: 4444 }));
        const started3 = Date.now();
        const res3 = await client.updateMetadataAndVerify(m => ({ ...m, hostPid: 5555 }), { timeoutMs: 60 });
        expect(res3).toBe(false);
        expect(Date.now() - started3).toBeLessThan(500);

        await client.close();

        // 4. Bounded updateMetadataAndVerify rejects mismatched clientRequestId, accepts upgraded matching clientRequestId,
        //    and preserves rolling-upgrade compatibility with older servers that omit clientRequestId within the deadline
        const client2 = new ApiSessionClient('fake-token', session);
        mockSocket.connected = true;
        mockSocket.emitWithAck.mockResolvedValueOnce({
            result: 'success',
            version: 11,
            clientRequestId: 'wrong-request-id',
            metadata: encryptContent(session, { ...session.metadata, hostPid: 6666 }),
        });
        expect(await client2.updateMetadataAndVerify(m => ({ ...m, hostPid: 6666 }), { timeoutMs: 200 })).toBe(false);

        mockSocket.emitWithAck.mockResolvedValueOnce({
            result: 'success',
            version: 11,
            metadata: encryptContent(session, { ...session.metadata, hostPid: 6667 }),
        });
        expect(await client2.updateMetadataAndVerify(m => ({ ...m, hostPid: 6667 }), { timeoutMs: 200 })).toBe(true);

        mockSocket.emitWithAck.mockImplementationOnce(async (_event: string, payload: { clientRequestId?: string }) => ({
            result: 'success',
            version: 12,
            clientRequestId: payload.clientRequestId,
            metadata: encryptContent(session, { ...session.metadata, hostPid: 7777 }),
        }));
        expect(await client2.updateMetadataAndVerify(m => ({ ...m, hostPid: 7777 }), { timeoutMs: 200 })).toBe(true);
        await client2.close();
    });

    it('verifies uploaded portable context through real portable-context-verify RPC and publishes metadata.portableContext', async () => {
        const { createHash } = await import('node:crypto');
        const base = makeSession();
        const session = {
            ...base,
            id: `verify-session-${Date.now()}`,
            metadata: { ...base.metadata, hostPid: process.pid },
        };
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connected = true;
        let metaVersion = session.metadataVersion;
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: { metadata?: string; clientRequestId?: string }) => {
            if (event === 'update-metadata') {
                metaVersion += 1;
                return { result: 'success', version: metaVersion, metadata: payload.metadata, clientRequestId: payload.clientRequestId };
            }
            return { result: 'success' };
        });

        const invokeRpc = async (method: string, params: unknown) => {
            const calls = (client.rpcHandlerManager.registerHandler as unknown as ReturnType<typeof vi.fn>).mock.calls;
            const entry = [...calls].reverse().find((call: unknown[]) => call[0] === method);
            if (!entry || typeof entry[1] !== 'function') throw new Error(`RPC handler ${method} not registered`);
            return await entry[1](params);
        };

        const archive = {
            snapshot: {
                version: 1 as const,
                id: '66666666-6666-4666-8666-666666666666',
                rootSessionId: 'parent-x',
                sourceSessionId: 'parent-x',
                heads: [{ sessionId: 'parent-x', afterSeq: 0, throughSeq: 1 }],
                items: [{ id: 'parent-x/1/0', sourceSessionId: 'parent-x', seq: 1, role: 'user' as const, text: 'Frozen user intent' }],
            },
            blobKeys: {},
        };
        const raw = JSON.stringify(archive);
        const sha = createHash('sha256').update(raw).digest('hex');

        // Before enablePortableContext, verify must fail loudly.
        await expect(invokeRpc('portable-context-verify', { snapshotId: archive.snapshot.id, sha256: sha })).rejects.toThrow(/not ready/i);

        await client.enablePortableContext();
        await invokeRpc('portable-context-upload', { action: 'append', snapshotId: archive.snapshot.id, index: 0, chunk: raw });
        await invokeRpc('portable-context-upload', { action: 'commit', snapshotId: archive.snapshot.id, chunks: 1, sha256: sha });

        // Wrong digest must fail.
        await expect(invokeRpc('portable-context-verify', { snapshotId: archive.snapshot.id, sha256: '0'.repeat(64) })).rejects.toThrow(/does not match/);

        // Matching digest runs live thread_read probe and publishes metadata.portableContext + retained marker.
        const verified = await invokeRpc('portable-context-verify', { snapshotId: archive.snapshot.id, sha256: sha, attachmentsRetained: true });
        expect(verified).toEqual({ verified: true, snapshotId: archive.snapshot.id, sha256: sha, total: 1 });
        expect(client.getMetadata()?.portableContext).toMatchObject({ id: archive.snapshot.id, sha256: sha });
        expect(client.getMetadata()?.portableContextAttachmentsRetained).toEqual({ snapshotId: archive.snapshot.id, sha256: sha });

        // If a remote metadata CAS conflict reveals that metadata.portableContext was replaced by a different snapshot
        // on the same boundary, portable-context-verify must NOT overwrite that newer remote descriptor on retry.
        const remoteDescriptor = {
            version: 1 as const,
            id: '77777777-7777-4777-8777-777777777777',
            sha256: 'e'.repeat(64),
            rootSessionId: 'parent-x',
            sourceSessionId: 'parent-x',
            heads: [{ sessionId: 'parent-x', afterSeq: 0, throughSeq: 2 }],
        };
        mockSocket.emitWithAck.mockImplementationOnce(async () => {
            metaVersion += 1;
            const remoteMeta = { ...client.getMetadata()!, portableContext: remoteDescriptor };
            return { result: 'version-mismatch', version: metaVersion, metadata: encryptContent(session, remoteMeta) };
        });
        await expect(invokeRpc('portable-context-verify', { snapshotId: archive.snapshot.id, sha256: sha })).rejects.toThrow(/epoch changed/i);
        expect(client.getMetadata()?.portableContext).toEqual(remoteDescriptor);

        // Restore local descriptor match on metadata before testing mid-probe resetPortableContextBoundary race.
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: { metadata?: string; clientRequestId?: string }) => {
            if (event === 'update-metadata') {
                metaVersion += 1;
                return { result: 'success', version: metaVersion, metadata: payload.metadata, clientRequestId: payload.clientRequestId };
            }
            return { result: 'success' };
        });
        await client.updateMetadataAndAwait(metadata => ({ ...metadata, portableContext: undefined }));

        // If resetPortableContextBoundary races mid-verify (between live probe and metadata CAS),
        // portable-context-verify must NOT write stale portableContext back onto the cleared session.
        const internals = client as unknown as {
            portableContextStore: { read: (input: unknown) => Promise<{ content: Array<{ type: string; text: string }> }> };
        };
        const originalRead = internals.portableContextStore.read.bind(internals.portableContextStore);
        let clearedDuringProbe = false;
        vi.spyOn(internals.portableContextStore, 'read').mockImplementationOnce(async input => {
            const result = await originalRead(input);
            await client.resetPortableContextBoundary();
            clearedDuringProbe = true;
            return result;
        });
        await expect(invokeRpc('portable-context-verify', { snapshotId: archive.snapshot.id, sha256: sha })).rejects.toThrow(/epoch changed/i);
        expect(clearedDuringProbe).toBe(true);
        expect(client.getMetadata()?.portableContext).toBeUndefined();
        expect(client.getMetadata()?.portableContextAttachmentsRetained).toBeUndefined();
        expect(client.getMetadata()?.portableContextBoundary).toBeDefined();

        // Delegated message carrying expectedPortableContext must be rejected on delivery after clear!
        const received: unknown[] = [];
        const reporter = { acceptMessage: vi.fn(() => true), processorStartupFailed: vi.fn() };
        (client as unknown as { delegationReporter: typeof reporter }).delegationReporter = reporter;
        client.onUserMessage(msg => received.push(msg));
        const deliver = (client as unknown as { pendingMessageCallback?: (msg: unknown, isReplay: boolean) => void }).pendingMessageCallback!;
        deliver({
            role: 'user',
            content: { type: 'text', text: 'stale delegated turn' },
            localId: 'delegation:1',
            meta: {
                delegation: { taskId: 't1', parentSessionId: 'p1', requestId: 'r1', version: 1, nonce: 'n1' },
                expectedPortableContext: { snapshotId: archive.snapshot.id, sha256: sha },
            },
        }, false);
        expect(reporter.acceptMessage).not.toHaveBeenCalled();
        expect(received).toHaveLength(0);

        await client.close();
    });

    it('publishes delegationBatchesV1 via delegation-batch-publish RPC and preserves it across legacy metadata omissions', async () => {
        const base = makeSession();
        const session = { ...base, id: `batch-pub-${Date.now()}`, metadata: { ...base.metadata, hostPid: process.pid } };
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connected = true;
        let metaVersion = session.metadataVersion;
        mockSocket.emitWithAck.mockImplementation(async (event: string, payload: { metadata?: string; clientRequestId?: string }) => {
            if (event === 'update-metadata') {
                metaVersion += 1;
                return { result: 'success', version: metaVersion, metadata: payload.metadata, clientRequestId: payload.clientRequestId };
            }
            return { result: 'success' };
        });
        const calls = (client.rpcHandlerManager.registerHandler as unknown as ReturnType<typeof vi.fn>).mock.calls;
        const publishBatch = [...calls].reverse().find((call: unknown[]) => call[0] === 'delegation-batch-publish')![1];

        const batchSummary = {
            id: 'batch-1',
            parentSessionId: session.id,
            title: 'Blind PR review',
            mode: 'blind-review' as const,
            status: 'running' as const,
            round: 1,
            artifact: { kind: 'document' as const, bundleId: '11111111-1111-4111-8111-111111111111', sha256: 'a'.repeat(64) },
            deadlineAt: 1700000600000,
            minCompleted: 2,
            sealedRevision: 0,
            createdAt: 1700000000000,
            updatedAt: 1700000000000,
            members: [
                { slotId: 'reviewer-A', anonymousLabel: 'Reviewer A', taskId: 't1', version: 1, roleName: 'R1', agent: 'codex' as const, status: 'running' as const, startedAt: 1700000000000, updatedAt: 1700000000000, includedInSeal: false },
                { slotId: 'reviewer-B', anonymousLabel: 'Reviewer B', taskId: 't2', version: 1, roleName: 'R2', agent: 'antigravity' as const, status: 'running' as const, startedAt: 1700000000000, updatedAt: 1700000000000, includedInSeal: false },
            ],
        };
        await expect(publishBatch({ batches: [{ ...batchSummary, parentSessionId: 'other-parent' }] })).rejects.toThrow(/another parent/i);
        await expect(publishBatch({ batches: [batchSummary] })).resolves.toEqual({ success: true });
        expect(client.getMetadata()?.delegationBatchesV1).toEqual({ version: 1, batches: [batchSummary] });

        // Partial metadata edit omitting delegationBatchesV1 preserves the published snapshot.
        await client.updateMetadataAndAwait(m => {
            const { delegationBatchesV1: _dropped, ...rest } = m;
            return { ...rest, name: 'Renamed session' };
        });
        expect(client.getMetadata()?.name).toBe('Renamed session');
        expect(client.getMetadata()?.delegationBatchesV1).toEqual({ version: 1, batches: [batchSummary] });

        // Session-bound batch control proof: legacy requires daemon-issued controlSecret, never signs with bare shared master secret!
        if (session.encryptionVariant === 'legacy') {
            expect(client.getDelegationBatchControlProof()).toBeUndefined();
            client.setDaemonControlSecret('c'.repeat(64));
        }
        const proof1 = client.getDelegationBatchControlProof();
        const proofOther = client.getDelegationBatchControlProof('other-session');
        expect(proof1).toMatch(/^[a-f0-9]{64}$/);
        expect(proofOther).toMatch(/^[a-f0-9]{64}$/);
        expect(proof1).not.toBe(proofOther);

        await client.close();
    });
});
