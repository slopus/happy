import { createHash } from 'node:crypto';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { createSessionScanner } from '@/claude/utils/sessionScanner';
import { getProjectPath } from '@/claude/utils/path';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { configuration } from '@/configuration';
import type { ClaudeSessionProtocolState } from '@/claude/utils/sessionProtocolMapper';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { inputEvidenceMetadata, resolveRecoveredInputEvidenceEnvironment } from '@/utils/inputEvidenceSettings';
import { mergeReconnectSessionMetadata } from '@/utils/reconnectSessionMetadata';
import { applyLinkedPullRequestChange, parsePullRequestUrl } from '@/claude/utils/linkedPullRequestTools';
import { updateClaudePromptSuggestion } from '@/claude/promptSuggestionMetadata';
import { applySessionModelPinPatch } from '@/utils/sessionModelPin';
import { mergeAcpSessionConfigIntoMetadata } from '@/agent/acp/sessionConfigMetadata';
import { SessionStateWrites } from './sessionStateWrites';
import { SessionStorageBarrier } from './sessionStorageBarrier';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiSessionClient, toolCallStartLaunchesBackgroundJob } from './apiSession';
import { createEnvelope, sessionEnvelopeSchema, type SessionEnvelope } from '@slopus/happy-wire';
import { buildInitialPromptUserRecord } from '@/utils/initialPrompt';
import { decodeBase64, decrypt, decryptBlob, encodeBase64, encrypt } from './encryption';
import type { Metadata, Update } from './types';
import { logger } from '@/ui/logger';
import { createClaudeUsageEvent, createCodexUsageEvent } from '@/usage/providerUsageAdapters';
import { RECONNECT_NOT_READY_POLL_MS } from './reconnectCadence';
import { TRUSTED_MACHINE_RUN_PROFILE_REGISTRY } from '@/modules/common/machineRunProfile';
import { RuntimeProducerGate } from '@/sessionDrain/runtimeProducerGate';
import { WorkMachineRenewalError } from '@/daemon/workMachineCredential';

const {
    mockIo,
    mockAxiosGet,
    mockAxiosPost,
    mockAxiosPut,
    mockBackoff,
    mockDelay,
    mockShouldReconnect,
    mockNotifyDaemonSessionRuntime,
    mockNotifyDaemonAutomationTurnResult,
    mockNotifyDaemonUsageLimit,
    sessionRpcConfigs,
    sessionRpcMethods,
    registeredCommonHandlers,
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
    mockShouldReconnect: vi.fn((): boolean | Promise<boolean> => true),
    mockNotifyDaemonSessionRuntime: vi.fn(async () => ({ status: 'ok' })),
    mockNotifyDaemonAutomationTurnResult: vi.fn(async () => ({ status: 'ok' })),
    mockNotifyDaemonUsageLimit: vi.fn(async () => ({ status: 'ok' })),
    sessionRpcConfigs: [] as Array<{ requireBoundRequests?: boolean }>,
    sessionRpcMethods: [] as string[],
    registeredCommonHandlers: vi.fn(),
}));

vi.mock('socket.io-client', () => ({
    io: mockIo
}));

vi.mock('axios', () => ({
    default: {
        get: mockAxiosGet,
        post: mockAxiosPost,
        put: mockAxiosPut
    }
}));

vi.mock('@/configuration', () => ({
    configuration: {
        serverUrl: 'https://server.test',
        happyHomeDir: '/tmp/happy-test-home',
    }
}));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: vi.fn(),
        debugLargeJson: vi.fn(),
        warn: vi.fn()
    }
}));

vi.mock('@/api/rpc/RpcHandlerManager', () => ({
    RpcHandlerManager: class {
        constructor(config: { requireBoundRequests?: boolean }) {
            sessionRpcConfigs.push(config);
        }
        onSocketConnect = vi.fn();
        onSocketDisconnect = vi.fn();
        handleRequest = vi.fn(async () => '');
        registerHandler = vi.fn((method: string) => { sessionRpcMethods.push(method); });
    }
}));

vi.mock('@/modules/common/registerCommonHandlers', () => ({
    registerCommonHandlers: registeredCommonHandlers,
}));

vi.mock('@/utils/time', () => ({
    backoff: mockBackoff,
    delay: mockDelay,
    isSessionGoneError: (e: unknown) => {
        const status = (e as { response?: { status?: number } })?.response?.status;
        return status === 404 || status === 410;
    }
}));

vi.mock('@/utils/lidState', () => ({
    shouldReconnect: mockShouldReconnect
}));

vi.mock('@/daemon/controlClient', () => ({
    notifyDaemonSessionRuntime: mockNotifyDaemonSessionRuntime,
    notifyDaemonAutomationTurnResult: mockNotifyDaemonAutomationTurnResult,
    notifyDaemonUsageLimit: mockNotifyDaemonUsageLimit,
}));

type SocketHandler = (...args: any[]) => void;
type SocketHandlers = Record<string, SocketHandler[]>;

function makeSession() {
    return {
        id: 'test-session-id',
        seq: 0,
        metadata: {
            path: '/tmp',
            host: 'localhost',
            homeDir: '/home/user',
            happyHomeDir: '/home/user/.happy',
            happyLibDir: '/home/user/.happy/lib',
            happyToolsDir: '/home/user/.happy/tools'
        } as Metadata,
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

// Execute the runners' real expressions with the actual CAS client below;
// keep production wiring in this regression, rather than copying its transform.
function runnerStartupTransforms(flavor: 'claude' | 'codex', inputEvidenceEnabled: boolean, original: Metadata, freshMetadata: Metadata) {
    const file = `../${flavor}/run${flavor === 'claude' ? 'Claude' : 'Codex'}.ts`;
    const source = ts.createSourceFile(file, readFileSync(new URL(file, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
    let initializer = '', refresh = '';
    const visit = (node: ts.Node) => {
        if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'metadata'
            && node.initializer?.getText(source).startsWith('inputEvidenceMetadata(')) initializer = node.initializer.getText(source);
        if (ts.isCallExpression(node) && node.expression.getText(source) === 'session.updateMetadata'
            && node.arguments[0]?.getText(source).includes('mergeReconnectSessionMetadata')) refresh = node.arguments[0].getText(source);
        ts.forEachChild(node, visit);
    };
    visit(source);
    if (!initializer || !refresh) throw new Error(`Startup metadata expressions missing in ${file}`);
    const dependencies = { inputEvidenceMetadata, mergeReconnectSessionMetadata,
        reconnectSession: { metadata: original }, freshMetadata, inputEvidenceEnabled };
    const evaluate = (expression: string) => {
        const compiled = ts.transpileModule(`const value = ${expression};`, {
            compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
        }).outputText;
        return Function(...Object.keys(dependencies), `${compiled}; return value;`)(...Object.values(dependencies));
    };
    return { metadata: evaluate(initializer) as Metadata, refresh: evaluate(refresh) as (metadata: Metadata) => Metadata };
}

describe('ApiSessionClient v3 messages API migration', () => {
    let socketHandlers: SocketHandlers;
    let mockSocket: any;
    let session: ReturnType<typeof makeSession>;

    const emitSocketEvent = (event: string, ...args: any[]) => {
        const handlers = socketHandlers[event] || [];
        handlers.forEach((handler) => handler(...args));
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockShouldReconnect.mockReturnValue(true);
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
            // A server that stores every usage event it is sent; a test that needs another answer replaces this.
            emit: vi.fn((event: string, _data: unknown, ack?: (error: Error | null, response?: unknown) => void) => {
                if (event === 'provider-usage-report') ack?.(null, { success: true, eventId: 'stored' });
            }),
            timeout: vi.fn(function (this: unknown) { return this; }),
            emitWithAck: vi.fn(async () => ({ result: 'error' })),
            volatile: {
                emit: vi.fn()
            },
            close: vi.fn()
        };

        mockIo.mockReturnValue(mockSocket);
    });

    it('restores a profile from one encrypted seed without routing the seed or ending an active turn', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const text = '프로젝트 설정';
        const sha256 = createHash('sha256').update(text).digest('hex');
        const message = { role: 'user' as const, content: { type: 'text' as const, text: '안녕' }, serverSeq: 9,
            meta: { sessionPrompt: { v: 1 as const, seq: 5, sha256 } } };
        const seed = { ...message, meta: { sessionPrompt: { v: 1, sha256, text } } };
        const metadata = vi.spyOn(client, 'updateMetadata').mockImplementation(() => {});
        const send = vi.spyOn(client, 'sendSessionProtocolMessage').mockImplementation(() => {});
        try {
            mockAxiosGet.mockResolvedValueOnce({ data: { messages: [{ seq: 5, content: { t: 'encrypted', c: encryptContent(session, seed) } }] } });
            expect(await client.resolveSessionPrompt(message)).toBe(text);
            expect(mockAxiosGet).toHaveBeenCalledWith(expect.stringContaining('/v3/sessions/test-session-id/messages'),
                expect.objectContaining({ params: { after_seq: 4, limit: 1 } }));
            expect(metadata.mock.calls.at(-1)![0](session.metadata)).toMatchObject({
                sessionPromptUsed: true, runtimeCapabilities: { sessionPrompt: 'v1:5:' + sha256 },
            });
            expect(send).not.toHaveBeenCalled();
            mockAxiosGet.mockResolvedValueOnce({ data: { messages: [] } });
            expect(await client.resolveSessionPrompt({ ...message, meta: { sessionPrompt: { ...message.meta.sessionPrompt, seq: 7 } } })).toBeNull();
            expect(metadata.mock.calls.at(-1)![0](session.metadata).runtimeCapabilities?.sessionPrompt).toBe('v1');
            expect(send).not.toHaveBeenCalled(); // The earlier turn may still have an open tool call.
        } finally { await client.close(); }
    });

    it('passes only the host process admission dependency into its RPC handlers', async () => {
        const admitSubprocess = vi.fn(async (_roots: readonly string[]) => { throw new Error('WORKSPACE_OWNER_UNCONFIRMED'); });
        const client = Reflect.construct(ApiSessionClient, ['fake-token', session, undefined, { admitSubprocess }]) as ApiSessionClient;
        try {
            const options = registeredCommonHandlers.mock.calls.at(-1)?.[2];
            expect(options.admitSubprocess).toBe(admitSubprocess);
            await expect(options.admitSubprocess([session.metadata.path])).rejects.toThrow('WORKSPACE_OWNER_UNCONFIRMED');
            expect(admitSubprocess).toHaveBeenCalledOnce();
        } finally { await client.close(); }
    });

    it('keeps an admitted filesystem writer alive through shutdown and refuses late writes', async () => {
        const gate = new RuntimeProducerGate({
            hasUndeliveredInput: () => false, canFreezeInbound: () => true,
            freezeInbound: () => true, stopLoop: () => {},
        });
        const withFilesystemMutation = <T,>(operation: () => Promise<T>) => gate.admit(operation, 'writer');
        const client = Reflect.construct(ApiSessionClient, ['fake-token', session, undefined, { withFilesystemMutation }]) as ApiSessionClient;
        let finish!: () => void;
        const waiting = new Promise<void>(resolve => { finish = resolve; });
        try {
            const admitted = registeredCommonHandlers.mock.calls.at(-1)?.[2].withFilesystemMutation;
            expect(admitted).toBeTypeOf('function');
            const writing = admitted(async () => { await waiting; return 'stored'; });
            let closed = false;
            const closing = gate.closeAdmissionAndWait().then(() => { closed = true; gate.loopExited(); });
            await Promise.resolve();
            expect(closed).toBe(false);
            const lateWrite = vi.fn(async () => 'must not write');
            await expect(admitted(lateWrite)).rejects.toThrow('Runtime input is closed');
            expect(lateWrite).not.toHaveBeenCalled();
            finish();
            await expect(writing).resolves.toBe('stored');
            await closing;
            expect(gate.hasLiveProducers()).toBe(false);
        } finally { finish(); await client.close(); }
    });

    it.each([false, true])('isolated run rejects external text and attachments before queue admission (buffered=%s)', async buffered => {
        session.id = 'automation-run:run-A';
        const client = new ApiSessionClient('fake-token', session);
        expect(registeredCommonHandlers.mock.calls.at(-1)?.[2].processExecution).toBe('disabled');
        const onUser = vi.fn(), onFile = vi.fn();
        const queueInput = vi.spyOn(client as any, 'queueInput');
        if (!buffered) { client.onUserMessage(onUser); client.onFileEvent(onFile); }
        try {
            (client as any).routeIncomingMessage({ role: 'user', content: { type: 'text', text: 'injected manual input' } });
            (client as any).routeIncomingMessage({ role: 'session', content: { type: 'session', data: { id: 'file-A', time: 1, role: 'user', ev: {
                t: 'file', ref: 'private-blob', size: 3, name: 'private.txt',
            } } } });
            if (buffered) { client.onUserMessage(onUser); client.onFileEvent(onFile); }
            expect(onUser).not.toHaveBeenCalled();
            expect(onFile).not.toHaveBeenCalled();
            expect(queueInput).not.toHaveBeenCalled();
            expect(logger.warn).toHaveBeenCalled();
        } finally { await client.close(); }
    });

    it.each([false, true])('persists full isolated final evidence without changing ordinary opt-in (isolated=%s)', async isolated => {
        if (isolated) session.id = 'automation-run:run-A';
        const client = new ApiSessionClient('fake-token', session);
        const enqueue = vi.spyOn(client as any, 'enqueueMessage').mockImplementation(() => undefined);
        const fullAnswer = 'answer '.repeat(500);
        try {
            client.sendClaudeSessionMessage({ type: 'assistant', uuid: 'assistant-A', message: { role: 'assistant',
                content: [{ type: 'text', text: 'checking' }] } } as any);
            client.sendFinalAnswerForChannelTurn(fullAnswer);
            client.closeClaudeSessionTurn('completed');
            const messages = enqueue.mock.calls.map(([message, , localId]) => ({ message: message as any, localId }));
            const final = messages.find(({ message }) => message.content?.ev.t === 'final-answer');
            if (!isolated) { expect(final).toBeUndefined(); return; }
            expect(final?.message.content.ev).toEqual({ t: 'final-answer', text: fullAnswer });
            const boundaries = messages.filter(({ message }) => ['turn-start', 'final-answer', 'turn-end'].includes(message.content?.ev.t));
            expect(boundaries.map(({ message }) => message.content.ev.t)).toEqual(['turn-start', 'final-answer', 'turn-end']);
            expect(new Set(boundaries.map(({ message }) => message.content.turn)).size).toBe(1);
            for (const { message, localId } of boundaries) {
                expect(localId).toBe(`automation-evidence:run-A:${message.content.id}`);
            }
        } finally { await client.close(); }
    });

    async function evidenceMetadataHost(enabled = true, flavor = 'claude') {
        session.metadata = inputEvidenceMetadata({ ...session.metadata, flavor }, enabled);
        let server: Metadata = session.metadata;
        let version = 0;
        const accept = (request: any) => {
            expect(request.expectedVersion).toBe(version);
            server = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(request.metadata)) as Metadata;
            return { result: 'success', version: ++version, metadata: request.metadata };
        };
        mockSocket.emitWithAck.mockImplementation(async (event: string, request: any) => {
            expect(event).toBe('update-metadata');
            return accept(request);
        });
        const client = new ApiSessionClient('fake-token', session);
        client.configureInputQueue(new MessageQueue2<string>(mode => mode), 'remote', enabled);
        if (enabled) await waitForCheck(() => expect(client.getMetadata()?.runtimeCapabilities?.agentContact?.runtimeId).toBe(client.runtimeId));
        mockSocket.emitWithAck.mockClear();
        const observe = (metadata: Metadata) => {
            server = metadata;
            emitSocketEvent('update', { body: { t: 'update-session', sid: client.sessionId,
                metadata: { version: ++version, value: encryptContent(session, metadata) } } });
        };
        return { client, observe, accept, server: () => server, version: () => version };
    }

    for (const flavor of ['claude', 'codex']) {
        it.each(['setting', 'contact', 'both'])(`T2RT-30 ${flavor} never repairs stripped %s on observation or a title write`, async stripped => {
            const host = await evidenceMetadataHost(true, flavor);
            const metadata = { ...host.server(), summary: { text: 'app title', updatedAt: 2 },
                runtimeCapabilities: { ...host.server().runtimeCapabilities, saycodeSystemPromptPreference: true } };
            if (stripped !== 'contact') delete metadata.inputEvidenceEnabled;
            if (stripped !== 'setting') delete metadata.runtimeCapabilities.agentContact;
            try {
                host.observe(metadata);
                await new Promise(resolve => setImmediate(resolve));
                expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
                expect(host.client.getMetadata()).toEqual(metadata);
                host.client.updateMetadata(meta => ({ ...meta, summary: { text: 'CLI title', updatedAt: 3 } }));
                await waitForCheck(() => expect(host.server().summary?.text).toBe('CLI title'));
                expect(host.server()).toEqual({ ...metadata, summary: { text: 'CLI title', updatedAt: 3 } });
                expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
            } finally { await host.client.close(); }
        });
    }

    it.each(['claude', 'codex'])('T2RT-30 stale ON host stays passive after production %s OFF startup', async flavor => {
        let server: Metadata = inputEvidenceMetadata(session.metadata, true);
        let version = 0;
        const sockets: Array<{ handlers: SocketHandlers; socket: any }> = [];
        let writes = 0;
        const observeAll = () => {
            const update = { body: { t: 'update-session', sid: session.id,
                metadata: { version, value: encryptContent(session, server) } } };
            for (const s of sockets) for (const cb of s.handlers.update ?? []) cb(update);
        };
        mockIo.mockImplementation(() => {
            const handlers: SocketHandlers = {};
            const socket: any = { connected: true, connect: vi.fn(), off: vi.fn(), emit: vi.fn(), close: vi.fn(), volatile: { emit: vi.fn() },
                on: (event: string, handler: SocketHandler) => { (handlers[event] ??= []).push(handler); },
                timeout() { return this; },
                emitWithAck: async (event: string, request: any) => {
                    expect(event).toBe('update-metadata');
                    if (request.expectedVersion !== version) return { result: 'version-mismatch', version, metadata: encryptContent(session, server) };
                    if (++writes > 20) throw Error('metadata write loop');
                    server = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(request.metadata)) as Metadata;
                    const ack = { result: 'success', version: ++version, metadata: request.metadata };
                    observeAll();
                    return ack;
                },
            };
            sockets.push({ handlers, socket }); return socket;
        });
        const old = new ApiSessionClient('fake-token', { ...session, metadata: server, metadataVersion: version });
        old.configureInputQueue(new MessageQueue2<string>(x => x), 'remote', true);
        await waitForCheck(() => expect(server.runtimeCapabilities?.agentContact?.runtimeId).toBe(old.runtimeId));
        const replacement = new ApiSessionClient('fake-token', { ...session, metadata: server, metadataVersion: version });
        replacement.configureInputQueue(new MessageQueue2<string>(x => x), 'remote', true);
        let off: ApiSessionClient | undefined;
        try {
            await waitForCheck(() => expect(server.runtimeCapabilities?.agentContact?.runtimeId).toBe(replacement.runtimeId));
            expect(old.getMetadata()?.runtimeCapabilities?.agentContact?.runtimeId).toBe(replacement.runtimeId);
            const beforeOff = writes;
            await replacement.close();
            // The next runner captures OFF at startup. Match runCodex's reconnect
            // metadata construction, refresh write and queue configuration order.
            const fresh: Metadata = { ...makeSession().metadata, flavor, hostPid: 99,
                runtimeCapabilities: { saycodeSystemPromptPreference: true } };
            const disabled = inputEvidenceMetadata(mergeReconnectSessionMetadata(server, fresh), false);
            off = new ApiSessionClient('fake-token', { ...session, metadata: disabled, metadataVersion: version });
            off.updateMetadata(meta => mergeReconnectSessionMetadata(meta, fresh));
            off.configureInputQueue(new MessageQueue2<string>(x => x), 'remote', false);
            await new Promise(resolve => setTimeout(resolve, 60));
            expect(writes).toBe(beforeOff + 1); // Only the new runner's startup refresh.
            expect(server.hostPid).toBe(99);
            expect(off.admitInput({ ref: { kind: 'rest', serverMessageId: 'guarded', serverSeq: 1 }, guard: {} as any })).toBe(false);
            expect(server).not.toHaveProperty('inputEvidenceEnabled');
            expect(server.runtimeCapabilities).not.toHaveProperty('agentContact');
        } finally { await old.close(); await replacement.close(); await off?.close(); }
    });
    it.each(['claude', 'codex'])('T2RT-31 %s OFF mode changes preserve incoming marker-only metadata without writes', async flavor => {
        const host = await evidenceMetadataHost(false, flavor);
        try {
            host.observe({ ...session.metadata, inputEvidenceEnabled: true });
            await new Promise(resolve => setImmediate(resolve));
            expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
            for (const mode of ['local', 'transitioning', 'remote', 'local', 'remote'] as const) {
                host.client.setInputMode(mode);
                await new Promise(resolve => setImmediate(resolve));
                expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
                expect(host.client.getMetadata()).toEqual(host.server());
                expect(host.server().inputEvidenceEnabled).toBe(true);
            }
        } finally { await host.client.close(); }
    });

    for (const flavor of ['claude', 'codex']) for (const contact of ['stale', 'foreign', 'own']) {
        it.each([false, true])(`T2RT-32 ${flavor} OFF preserves ${contact} contact with marker=%s`, async marker => {
            const host = await evidenceMetadataHost(false, flavor);
            const metadata: Metadata = { ...session.metadata, ...(marker ? { inputEvidenceEnabled: true } : {}),
                runtimeCapabilities: { saycodeSystemPromptPreference: true, agentContact: {
                    v: 1, runtimeId: contact === 'own' ? host.client.runtimeId : `${contact}-runtime`,
                    principal: 'account', prompt: true, steer: false, inputEvidence: 1, guardedPrompt: 1,
                    mode: 'remote', modeEpoch: 7,
                } } };
            try {
                host.observe(metadata);
                await new Promise(resolve => setImmediate(resolve));
                expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
                for (const mode of ['local', 'transitioning', 'remote', 'local', 'remote'] as const) {
                    host.client.setInputMode(mode);
                    await new Promise(resolve => setImmediate(resolve));
                    expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
                    expect(host.server()).toEqual(metadata);
                    expect(host.client.getMetadata()).toEqual(metadata);
                }
                host.client.setInputSteerAvailable(true);
                await new Promise(resolve => setImmediate(resolve));
                expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
            } finally { await host.client.close(); }
        });
    }

    it.each(['claude', 'codex'])('T2RT-32 overlapping %s OFF host never removes the current ON advertisement', async flavor => {
        let server: Metadata = { ...session.metadata, flavor };
        let version = 0;
        const sockets: Array<{ handlers: SocketHandlers; socket: any }> = [];
        let writes = 0;
        const observeAll = () => {
            const update = { body: { t: 'update-session', sid: session.id,
                metadata: { version, value: encryptContent(session, server) } } };
            for (const s of sockets) for (const cb of s.handlers.update ?? []) cb(update);
        };
        mockIo.mockImplementation(() => {
            const handlers: SocketHandlers = {};
            const socket: any = { connected: true, connect: vi.fn(), off: vi.fn(), emit: vi.fn(), close: vi.fn(), volatile: { emit: vi.fn() },
                on: (event: string, handler: SocketHandler) => { (handlers[event] ??= []).push(handler); },
                timeout() { return this; },
                emitWithAck: async (event: string, request: any) => {
                    expect(event).toBe('update-metadata');
                    if (request.expectedVersion !== version) return { result: 'version-mismatch', version, metadata: encryptContent(session, server) };
                    if (++writes > 20) throw Error('metadata write loop');
                    server = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(request.metadata)) as Metadata;
                    const ack = { result: 'success', version: ++version, metadata: request.metadata };
                    observeAll();
                    return ack;
                },
            };
            sockets.push({ handlers, socket }); return socket;
        });
        const oldOff = new ApiSessionClient('fake-token', { ...session, metadata: server, metadataVersion: version });
        oldOff.configureInputQueue(new MessageQueue2<string>(x => x), 'remote', false);
        const currentOn = new ApiSessionClient('fake-token', { ...session, metadata: server, metadataVersion: version });
        try {
            currentOn.configureInputQueue(new MessageQueue2<string>(x => x), 'remote', true);
            await waitForCheck(() => expect(server.runtimeCapabilities?.agentContact?.runtimeId).toBe(currentOn.runtimeId));
            expect(oldOff.getMetadata()?.runtimeCapabilities?.agentContact?.runtimeId).toBe(currentOn.runtimeId);
            const writesBefore = writes;
            const advertised = structuredClone(server);
            for (const mode of ['local', 'transitioning', 'remote', 'local', 'remote'] as const) {
                oldOff.setInputMode(mode);
                await new Promise(resolve => setImmediate(resolve));
                expect(writes).toBe(writesBefore);
                expect(server).toEqual(advertised);
                expect(oldOff.getMetadata()).toEqual(advertised);
            }
            expect(server.runtimeCapabilities?.agentContact).toMatchObject({ runtimeId: currentOn.runtimeId, guardedPrompt: 1, inputEvidence: 1 });
        } finally { await oldOff.close(); await currentOn.close(); }
    });
    for (const flavor of ['claude', 'codex'] as const) for (const enabled of [false, true])
    for (const conflicts of [0, 1, 2]) {
        it.each([false, true])(`T2RT-34 ${flavor} startup ON=${enabled}, conflicts=${conflicts}, tracked=%s preserves captured setting and latest metadata`, async tracked => {
            const original: Metadata = inputEvidenceMetadata({ ...session.metadata, flavor,
                summary: { text: 'original title', updatedAt: 0 },
                ...(flavor === 'claude' ? { claudeSessionId: 'original-native' } : { codexThreadId: 'original-native' }),
            }, !enabled);
            const fresh: Metadata = { ...makeSession().metadata, flavor, hostPid: 99,
                runtimeCapabilities: { saycodeSystemPromptPreference: true } };
            const startup = runnerStartupTransforms(flavor, enabled, original, fresh);
            let server = original, version = 1, successfulWrites = 0;
            const attempts: Metadata[] = [];
            mockSocket.emitWithAck.mockImplementation(async (event: string, request: any) => {
                expect(event).toBe('update-metadata');
                attempts.push(decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(request.metadata)) as Metadata);
                if (attempts.length <= conflicts) {
                    // An ordinary concurrent title writer retains the original setting.
                    server = { ...server, summary: { text: `concurrent title ${attempts.length}`, updatedAt: attempts.length },
                        futureProviderState: { revision: attempts.length } } as Metadata;
                    version++;
                }
                if (request.expectedVersion !== version) return { result: 'version-mismatch', version, metadata: encryptContent(session, server) };
                server = attempts.at(-1)!;
                successfulWrites++;
                return { result: 'success', version: ++version, metadata: request.metadata };
            });
            const client = new ApiSessionClient('fake-token', { ...session, metadata: startup.metadata, metadataVersion: 1 },
                undefined, { trackShutdownStorage: tracked });
            try {
                client.updateMetadata(startup.refresh); // The existing startup write, no repair/write added.
                await waitForCheck(() => expect(successfulWrites).toBe(1));
                expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(conflicts + 1);
                for (const attempt of attempts) {
                    if (enabled) expect(attempt.inputEvidenceEnabled).toBe(true);
                    else expect(attempt).not.toHaveProperty('inputEvidenceEnabled');
                }
                expect(server).toMatchObject({ ...fresh, summary: conflicts
                    ? { text: `concurrent title ${conflicts}`, updatedAt: conflicts } : original.summary,
                    ...(conflicts ? { futureProviderState: { revision: conflicts } } : {}),
                    ...(flavor === 'claude' ? { claudeSessionId: 'original-native' } : { codexThreadId: 'original-native' }),
                });
                expect(resolveRecoveredInputEvidenceEnvironment({ metadata: server }).HAPPY_INPUT_EVIDENCE).toBe(enabled ? '1' : '0');
                await new Promise(resolve => setImmediate(resolve));
                expect(successfulWrites).toBe(1);
            } finally { await client.close(); }
        });
    }

    it.each([false, true])('T2RT-16 preserves real scanner rearm across a textless final (evidence=%s)', async supported => {
        const client = new ApiSessionClient('fake-token', session);
        vi.spyOn(client, 'updateMetadata').mockImplementation(() => undefined);
        client.configureInputQueue(new MessageQueue2<string>(mode => mode), 'remote', supported);
        const published: SessionEnvelope[] = [];
        vi.spyOn(client as any, 'enqueueMessage').mockImplementation((value: unknown) => {
            const message = value as { role: string; content: SessionEnvelope };
            if (message.role === 'session') published.push(message.content);
        });
        const directory = await mkdtemp(join(tmpdir(), 't2rt-routing-'));
        const oldConfig = process.env.CLAUDE_CONFIG_DIR;
        process.env.CLAUDE_CONFIG_DIR = directory;
        let scanner: Awaited<ReturnType<typeof createSessionScanner>> | undefined;
        const state = (client as any).claudeSessionProtocolState as ClaudeSessionProtocolState;
        const routing = () => ({ current: state.currentTurnId, request: state.currentRequestId,
            pending: state.pendingRequestId, launches: [...(state.backgroundTaskRequestIds ?? [])] });
        try {
            client.setPendingTurnRequestId('channel-A');
            if (supported) client.startClaudeInputEvidence({ inputs: [{ kind: 'channel', channelRequestId: 'channel-A' }], inputCount: 1 });
            client.sendClaudeSessionMessage({ type: 'assistant', uuid: 'launch-A', message: { role: 'assistant', content: [
                { type: 'tool_use', id: 'launch', name: 'Bash', input: { command: 'sleep 10', run_in_background: true } },
            ] } } as any);
            client.sendClaudeSessionMessage({ type: 'user', uuid: 'result-A', message: { role: 'user', content: [
                { type: 'tool_result', tool_use_id: 'launch', content: 'Command running in background with ID: job.' },
            ] } } as any);
            client.closeClaudeSessionTurn('completed');
            const beforeFinal = routing();
            expect(beforeFinal).toMatchObject({ current: null, pending: null,
                launches: [['job', 'channel-A'], ['launch', 'channel-A']] });
            // The SDK delivered its final candidate; MCP recovery/afterTurn has not reached onReady.
            client.sendFinalAnswerForChannelTurn('textless background result');
            expect.soft(routing()).toEqual(beforeFinal);
            const candidate = published.find(event => event.ev.t === 'turn-input-evidence');
            if (supported) expect(candidate?.ev).toMatchObject({ inputEvidence: { coverage: 'incomplete' } });
            else expect(candidate).toBeUndefined();
            const project = getProjectPath(directory);
            await mkdir(project, { recursive: true });
            let scanned = 0;
            scanner = await createSessionScanner({ sessionId: null, workingDirectory: directory,
                onMessage: message => { client.sendClaudeSessionMessage(message); scanned++; } });
            const sessionId = '11111111-2222-4333-8444-999999999999';
            await writeFile(join(project, `${sessionId}.jsonl`), JSON.stringify({ type: 'attachment', uuid: 'late-attachment',
                attachment: { type: 'queued_command', commandMode: 'task-notification', runId: 'run-1',
                    prompt: '<task-notification><task-id>job</task-id><tool-use-id>launch</tool-use-id><status>completed</status></task-notification>' } }) + '\n');
            await scanner.onNewSession(sessionId);
            await vi.waitFor(() => expect(scanned).toBe(1));
            expect.soft(state.pendingRequestId).toBe('channel-A');
            expect(state.backgroundTaskRequestIds?.size).toBe(0); // Consumed by the scanner, not by evidence.
            client.closeClaudeSessionTurn('completed');
            expect.soft(published.filter(event => event.ev.t === 'turn-end').at(-1)?.ev).toMatchObject({ requestId: 'channel-A' });
            if (supported) {
                expect(candidate).not.toHaveProperty('turn');
                expect(candidate?.ev).toMatchObject({ inputEvidence: { terminal: true, coverage: 'incomplete', inputs: [],
                    incompleteReasons: expect.arrayContaining(['unmapped-final-answer']) } });
            }
            for (const event of published) expect(() => sessionEnvelopeSchema.parse(event)).not.toThrow();
        } finally {
            await scanner?.cleanup(); await client.close();
            if (oldConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = oldConfig;
            await rm(directory, { recursive: true, force: true });
        }
    }, 15_000);

    it.each([false, true])('keeps a textless REST witness independent of routing (evidence=%s)', async supported => {
        const client = new ApiSessionClient('fake-token', session);
        vi.spyOn(client, 'updateMetadata').mockImplementation(() => undefined);
        client.configureInputQueue(new MessageQueue2<string>(mode => mode), 'remote', supported);
        const events: SessionEnvelope[] = [];
        vi.spyOn(client as any, 'enqueueMessage').mockImplementation((value: unknown) => {
            const message = value as { role: string; content: SessionEnvelope };
            if (message.role === 'session') events.push(message.content);
        });
        const state = (client as any).claudeSessionProtocolState as ClaudeSessionProtocolState;
        const routing = { ...state };
        try {
            client.startClaudeInputEvidence({ inputs: [{ kind: 'rest', serverMessageId: 'textless', serverSeq: 1 }], inputCount: 1 });
            client.sendFinalAnswerForChannelTurn('authoritative final');
            client.sendFinalAnswerForChannelTurn('updated final');
            expect(state).toEqual(routing);
            client.closeClaudeSessionTurn('completed');
            expect(state).toEqual(routing);
            expect(events.map(event => event.ev.t)).toEqual(supported ? ['turn-input-evidence', 'turn-input-evidence'] : []);
            if (supported) {
                expect(events.every(event => !event.turn)).toBe(true);
                expect(events.at(-1)?.ev).toMatchObject({ inputEvidence: { terminal: true, coverage: 'incomplete', inputs: [], inputCount: 0,
                    incompleteReasons: expect.arrayContaining(['unmapped-final-answer']) } });
            }
            for (const event of events) expect(() => sessionEnvelopeSchema.parse(event)).not.toThrow();
        } finally { await client.close(); }
    });

    it.each([false, true])('T2RT-21 gates every evidence/admission publication path (evidence=%s)', async supported => {
        const client = new ApiSessionClient('fake-token', session);
        vi.spyOn(client, 'updateMetadata').mockImplementation(() => undefined);
        const queue = new MessageQueue2<string>(mode => mode);
        client.configureInputQueue(queue, 'remote', true);
        const events: SessionEnvelope[] = [];
        vi.spyOn(client as any, 'enqueueMessage').mockImplementation((value: any) => {
            if (value.role === 'session') events.push(value.content);
        });
        try {
            client.setPendingInputEvidence({ inputs: [{ kind: 'rest', serverMessageId: 'A', serverSeq: 1 }], inputCount: 1 });
            client.sendClaudeSessionMessage({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'A' }] } } as any);
            client.closeClaudeSessionTurn('completed');
            const nativeTurns = events.filter(event => event.ev.t === 'turn-start' || event.ev.t === 'turn-end');
            expect(nativeTurns.map(event => event.ev.t)).toEqual(['turn-start', 'turn-end']);
            // A late ACK/revision must obey the current capability even if its source was enabled.
            client.configureInputQueue(queue, 'remote', supported);
            events.length = 0;
            client.inputEvidence.incomplete('late-ack');
            client.sendSessionProtocolMessage(client.inputEvidence.unmappedFinalEvidence());
            client.sendFinalAnswerForChannelTurn('unmapped after completed A');
            const guard = { v: 1, targetSessionId: client.sessionId, expectedRuntimeId: client.runtimeId,
                expectedMode: 'remote', expectedModeEpoch: client.inputGate.modeEpoch };
            expect(client.admitInput({ ref: { kind: 'rest', serverMessageId: 'accepted', serverSeq: 2 }, guard }, true)).toBe(supported);
            expect(client.admitInput({ ref: { kind: 'rest', serverMessageId: 'rejected', serverSeq: 3 }, guard: { ...guard, v: 2 } })).toBe(false);
            expect(events.map(event => event.ev.t)).toEqual(supported
                ? ['turn-input-evidence', 'turn-input-evidence', 'turn-input-evidence', 'hub-input-admission', 'hub-input-admission'] : []);
            // The gate must never suppress or create a native lifecycle boundary.
            client.sendClaudeSessionMessage({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'B' }] } } as any);
            client.closeClaudeSessionTurn('completed');
            expect(events.filter(event => event.ev.t === 'turn-start' || event.ev.t === 'turn-end').map(event => event.ev.t))
                .toEqual(['turn-start', 'turn-end']);
            for (const event of events) sessionEnvelopeSchema.parse(event);
        } finally { await client.close(); }
    });

    it.each([false, true])('evidence preparation leaves a pending channel request unconsumed (evidence=%s)', async supported => {
        const client = new ApiSessionClient('fake-token', session);
        vi.spyOn(client, 'updateMetadata').mockImplementation(() => undefined);
        client.configureInputQueue(new MessageQueue2<string>(mode => mode), 'remote', supported);
        const state = (client as any).claudeSessionProtocolState as ClaudeSessionProtocolState;
        try {
            client.setPendingTurnRequestId('channel-waiting');
            const routing = { ...state };
            client.startClaudeInputEvidence({ inputs: [{ kind: 'rest', serverMessageId: 'refused', serverSeq: 1 }], inputCount: 1 });
            client.continueClaudeInputEvidence('claude-transient');
            expect(state).toEqual(routing);
            expect(client.inputEvidence.snapshot()).toBeNull();
            expect(client.inputEvidence.takeContinuation()).toBeUndefined();
            client.closeClaudeSessionTurn('failed');
        } finally { await client.close(); }
    });

    it('does not carry unmapped input into a later mapped turn', async () => {
        const client = new ApiSessionClient('fake-token', session);
        vi.spyOn(client, 'updateMetadata').mockImplementation(() => undefined);
        client.configureInputQueue(new MessageQueue2<string>(mode => mode), 'remote', true);
        try {
            client.startClaudeInputEvidence({ inputs: [{ kind: 'rest', serverMessageId: 'A', serverSeq: 1 }], inputCount: 1 });
            client.sendFinalAnswerForChannelTurn('unmapped A');
            expect(client.inputEvidence.currentTurn()).toBeNull();
            expect(client.inputEvidence.takeContinuation()).toBeUndefined();
            client.continueClaudeInputEvidence('claude-transient');
            client.sendClaudeSessionMessage({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'later turn' }] } } as any);
            client.closeClaudeSessionTurn('completed');
            expect(client.inputEvidence.snapshot()).toMatchObject({ terminal: true, coverage: 'incomplete', inputs: [], inputCount: 0,
                incompleteReasons: expect.arrayContaining(['unobserved-input']) });
        } finally { await client.close(); }
    });

    it.each([
        { supported: false, managed: false, mode: 'remote' as const, evidence: null, prompt: true },
        { supported: true, managed: false, mode: 'remote' as const, evidence: 1, prompt: true },
        { supported: true, managed: false, mode: 'local' as const, evidence: null, prompt: false },
        { supported: true, managed: true, mode: 'remote' as const, evidence: null, prompt: false },
    ])('advertises actual host capability $mode supported=$supported managed=$managed', async example => {
        const client = new ApiSessionClient('fake-token', session, example.managed ? { serverOrigin: configuration.serverUrl } : undefined);
        let metadata = session.metadata!;
        vi.spyOn(client, 'updateMetadata').mockImplementation(update => { metadata = update(metadata); });
        client.configureInputQueue(new MessageQueue2<string>(mode => mode), example.mode, example.supported);
        if (!example.supported) {
            expect(metadata).toEqual(session.metadata);
            expect(metadata.runtimeCapabilities?.agentContact).toBeUndefined();
            await client.close();
            return;
        }
        expect(metadata.runtimeCapabilities?.agentContact).toMatchObject({ v: 1, runtimeId: client.runtimeId,
            principal: example.managed ? 'managed' : 'account', prompt: example.prompt, inputEvidence: example.evidence,
            guardedPrompt: 1, mode: example.mode, modeEpoch: client.inputGate.modeEpoch });
        await client.close();
    });

    it.each([false, true])('T2RT-27 advertises guards only with admission receipts (evidence=%s)', async enabled => {
        const client = new ApiSessionClient('fake-token', session);
        let metadata = session.metadata!;
        vi.spyOn(client, 'updateMetadata').mockImplementation(update => { metadata = update(metadata); });
        const queue = new MessageQueue2<string>(mode => mode);
        client.configureInputQueue(queue, 'remote', enabled);
        const events: SessionEnvelope[] = [];
        vi.spyOn(client as any, 'enqueueMessage').mockImplementation((value: any) => { if (value.role === 'session') events.push(value.content); });
        const guard = { v: 1, targetSessionId: client.sessionId, expectedRuntimeId: client.runtimeId,
            expectedMode: 'remote', expectedModeEpoch: client.inputGate.modeEpoch };
        const input = (id: string, value: unknown) => ({ ref: { kind: 'rest' as const, serverMessageId: id, serverSeq: 1 }, guard: value });
        try {
            expect(metadata.runtimeCapabilities?.agentContact?.guardedPrompt).toBe(enabled ? 1 : undefined);
            expect(client.admitInput(input('accepted', guard), true)).toBe(enabled);
            expect(client.admitInput(input('malformed', null), true)).toBe(false);
            expect(client.admitInput(input('stale', { ...guard, expectedModeEpoch: -1 }), true)).toBe(false);
            queue.push('guarded waiting input', 'mode', undefined, undefined, undefined, undefined, input('queued', guard));
            client.setInputMode('local');
            expect(queue.size()).toBe(0);
            expect(client.admitInput(input('changed', guard), true)).toBe(false);
            if (enabled) expect(events.map(event => event.ev)).toEqual(expect.arrayContaining([
                expect.objectContaining({ t: 'hub-input-admission', state: 'accepted', serverMessageId: 'accepted' }),
                expect.objectContaining({ t: 'hub-input-admission', state: 'rejected', serverMessageId: 'malformed' }),
                expect.objectContaining({ t: 'hub-input-admission', state: 'rejected', serverMessageId: 'queued', reason: 'mode-changed' }),
            ]));
            else { expect(events).toEqual([]); expect(metadata).toEqual(session.metadata); }
        } finally { await client.close(); }
    });

    it('T2RT-32 OFF queue configuration publishes nothing even after this client advertised ON', async () => {
        const client = new ApiSessionClient('fake-token', session);
        let metadata = session.metadata!;
        const update = vi.spyOn(client, 'updateMetadata').mockImplementation(update => { metadata = update(metadata); });
        const queue = new MessageQueue2<string>(mode => mode);
        client.configureInputQueue(queue, 'remote', true);
        expect(metadata.runtimeCapabilities?.agentContact?.guardedPrompt).toBe(1);
        const advertised = structuredClone(metadata);
        update.mockClear();
        client.configureInputQueue(queue, 'remote', false);
        expect(update).not.toHaveBeenCalled();
        expect(metadata).toEqual(advertised);
        await client.close();
    });

    it('gates malformed and stale hub input before callback/automation, preserving the trusted row identity', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const queue = new MessageQueue2<string>(mode => mode);
        client.configureInputQueue(queue, 'remote', true);
        const publish = vi.spyOn(client, 'sendSessionProtocolMessage');
        const received: unknown[] = [];
        client.onUserMessage(message => { received.push(message); queue.push(message.content.text, 'mode', undefined,
            undefined, undefined, undefined, client.queueInput(message)); });
        const guard = { v: 1, targetSessionId: client.sessionId, expectedRuntimeId: client.runtimeId,
            expectedMode: 'remote', expectedModeEpoch: client.inputGate.modeEpoch };
        const send = (seq: number, hubPrompt: unknown) => emitSocketEvent('update', createNewMessageUpdate(seq, encryptContent(session, {
            role: 'user', content: { type: 'text', text: 'secret text' }, serverMessageId: 'spoof', serverSeq: 999,
            meta: { hubPrompt },
        })));
        send(1, { ...guard, v: 2 });
        expect(received).toHaveLength(0); expect(queue.size()).toBe(0);
        expect(publish.mock.calls.at(-1)?.[0].ev).toMatchObject({ t: 'hub-input-admission', serverMessageId: 'msg-1', reason: 'invalid-guard' });
        send(2, guard);
        expect(received).toHaveLength(1);
        expect(received[0]).toMatchObject({ serverMessageId: 'msg-2', serverSeq: 2 });
        client.setInputMode('transitioning');
        client.setInputMode('local');
        expect(queue.size()).toBe(0);
        client.setInputMode('remote');
        send(3, guard);
        expect(received).toHaveLength(1);
        expect(publish.mock.calls.at(-1)?.[0].ev).toMatchObject({ state: 'rejected', reason: 'mode-changed' });
        expect(JSON.stringify(publish.mock.calls.map(call => call[0].ev))).not.toContain('secret text');
        await client.close();
    });

    it('binds question and permission-text to their tool turn, excluding binary answers', async () => {
        const client = new ApiSessionClient('fake-token', session);
        client.configureInputQueue(new MessageQueue2<string>(mode => mode), 'remote', true);
        client.setPendingInputEvidence({ inputs: [{ kind: 'rest', serverMessageId: 'm', serverSeq: 1 }], inputCount: 1 });
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-start' }, { turn: 't1' }));
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'tool-call-start', call: 'q', name: 'AskUserQuestion', title: 'Question', description: 'Question', args: {} }, { turn: 't1' }));
        client.recordPermissionInput('q', 'AskUserQuestion', { id: 'q', approved: true, updatedInput: { answers: { a: 'private answer' } } })();
        client.recordPermissionInput('q', 'Bash', { id: 'q', approved: true })();
        client.recordPermissionInput('q', 'Bash', { id: 'q', approved: false, reason: 'private reason' })();
        expect(client.inputEvidence.snapshot('t1')?.additional).toMatchObject({ attempted: 2, accepted: 2, pending: 0 });
        expect(JSON.stringify(client.inputEvidence.snapshot('t1'))).not.toContain('private');
        client.recordPermissionInput('q', 'Bash', { id: 'q', approved: true, unexpected: 'instruction' })();
        expect(client.inputEvidence.snapshot('t1')?.coverage).toBe('incomplete');
        await client.close();
    });

    it('registers machine.run with the daemon-owned trusted profile registry', () => {
        registeredCommonHandlers.mockClear();
        new ApiSessionClient('fake-token', session);

        expect(registeredCommonHandlers).toHaveBeenCalledWith(
            expect.anything(),
            '/tmp',
            // The session's own bash RPC keeps the session scope (utils/childEnv in-session boundary).
            { childEnvBoundary: 'in-session', machineRun: {
                profileRegistry: TRUSTED_MACHINE_RUN_PROFILE_REGISTRY,
                // Session scope may run installed tools but never installs them or writes.
                managedTools: { root: '/tmp/happy-test-home/managed-tools', tools: [expect.objectContaining({ id: 'buzzni.moai' })] },
            } },
        );
    });

    // aplus-dev-studio-desktop#2111 — every session scope answers the interrupt clean-up.
    it('registers clean-background-processes on the session scope', () => {
        sessionRpcMethods.length = 0;
        new ApiSessionClient('fake-token', session);

        expect(sessionRpcMethods).toContain('clean-background-processes');
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    // 2026-09-05 프로덕션 — 리뷰 워커가 turn 을 끝내고 정리까지 마쳤는데
    // (sendSessionDeath → flush → close → client.disconnect → happyServer.stop)
    // 프로세스가 2시간 11분 살아남았다. close() 가 socket.close() 를 부르면 그
    // 'disconnect' 핸들러가 startSmartReconnect() 를 걸어, 1초 뒤 소켓이 다시
    // 붙는다. 살아있는 소켓이 이벤트 루프를 붙잡아 run-once 세션이 끝나지 못했고,
    // 그 프로세스가 worktree 를 점유해 그 저장소의 리뷰 큐가 통째로 멈췄다.
    // aplus-dev-studio specs/e2ee-machine-control-boundary R19 — the session scope answers
    // customer RPCs with its own key, so strict requires them bound there too.
    it('requires bound session RPCs under strict machine control only', async () => {
        const { configuration } = await import('@/configuration');
        const mode = configuration as { machineControl?: 'compat' | 'strict' };
        try {
            mode.machineControl = 'strict';
            await new ApiSessionClient('fake-token', session).close();
            expect(sessionRpcConfigs.at(-1)?.requireBoundRequests).toBe(true);

            mode.machineControl = 'compat';
            await new ApiSessionClient('fake-token', session).close();
            expect(sessionRpcConfigs.at(-1)?.requireBoundRequests).toBe(false);
        } finally {
            delete mode.machineControl;
        }
    });

    it('never reconnects after the session was deliberately closed', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connect.mockClear();

        await client.close();
        mockSocket.connected = false;
        // close() 가 유발하는 disconnect 는 재연결을 걸면 안 된다.
        emitSocketEvent('disconnect', 'io client disconnect');
        await vi.advanceTimersByTimeAsync(10_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    it('does not let a connect error revive a closed session either', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connect.mockClear();

        await client.close();
        mockSocket.connected = false;
        emitSocketEvent('connect_error', new Error('boom'));
        await vi.advanceTimersByTimeAsync(10_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    // close() 는 interval 은 지우지만 이미 예약된 1초 타이머는 지우지 못한다.
    // 프로덕션에서 소켓이 다시 붙은 것이 close() 1.1초 뒤였다.
    it('does not let a reconnect scheduled before close still fire', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connected = false;
        emitSocketEvent('disconnect', 'transport close');
        mockSocket.connect.mockClear();

        await client.close();
        await vi.advanceTimersByTimeAsync(10_000);

        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    // 닫지 않은 세션은 끊기면 당연히 다시 붙어야 한다 — 이 수정으로 그것까지
    // 막으면 네트워크 순단마다 세션을 잃는다.
    it('still reconnects a live session that dropped', async () => {
        vi.useFakeTimers();
        new ApiSessionClient('fake-token', session);
        mockSocket.connect.mockClear();
        mockSocket.connected = false;

        emitSocketEvent('disconnect', 'transport close');
        await vi.advanceTimersByTimeAsync(5_000);

        expect(mockSocket.connect).toHaveBeenCalled();
    });

    // 닫히지 않은 세션이 "아직 붙을 때가 아니다"라고 답하는 것은 실패한 dial 이
    // 아니다 — reconnectAttempts 가 움직이지 않으므로 백오프가 이 분기를 늦출 수
    // 없고, 백오프에서 다시 예약하면 기계가 닫혀 있는 내내 base delay 마다
    // shouldReconnect() 를 다시 묻게 된다. macOS 에서 이 술어는 매번 프로세스를 띄운다.
    it('polls the not-ready check on its own clock rather than at the base delay', async () => {
        vi.useFakeTimers();
        mockShouldReconnect.mockReturnValue(false);

        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connected = false;
        mockSocket.connect.mockClear();

        // 지터를 상한에 고정해 각 지연이 정확히 공칭값이 되게 한다.
        const random = vi.spyOn(Math, 'random').mockReturnValue(1);
        try {
            emitSocketEvent('disconnect', 'transport close');
            mockShouldReconnect.mockClear();

            const window = 60_000;
            await vi.advanceTimersByTimeAsync(window);

            const looks = mockShouldReconnect.mock.calls.length;
            const expected = window / RECONNECT_NOT_READY_POLL_MS;
            expect(looks).toBeLessThanOrEqual(expected + 1);
            // 그렇다고 멈추면 안 된다 — 기계가 준비되는 순간을 여전히 봐야 한다.
            expect(looks).toBeGreaterThanOrEqual(expected - 1);
            expect(mockSocket.connect).not.toHaveBeenCalled();
        } finally {
            random.mockRestore();
        }

        await client.close();
    });

    // 준비 확인은 macOS 에서 몇 초 걸릴 수 있다. 그 사이의 재연결 신호가 cadence 를
    // 하나 더 만들거나, 닫힌 세션이 뒤늦게 다시 붙으면 안 된다.
    it('keeps one cadence and stays closed when the readiness check is slow', async () => {
        vi.useFakeTimers();
        const answers: Array<(ready: boolean) => void> = [];
        mockShouldReconnect.mockImplementation(() => new Promise<boolean>(resolve => { answers.push(resolve); }));

        const client = new ApiSessionClient('fake-token', session);
        mockSocket.connected = false;
        mockSocket.connect.mockClear();
        emitSocketEvent('disconnect', 'transport close');
        await vi.advanceTimersByTimeAsync(1_000);
        emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
        await vi.advanceTimersByTimeAsync(30_000);
        expect(answers).toHaveLength(1);

        await client.close();
        answers[0](true);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(mockSocket.connect).not.toHaveBeenCalled();
    });

    it('registers core socket handlers and connects', () => {
        new ApiSessionClient('fake-token', session);

        expect(mockSocket.on).toHaveBeenCalledWith('connect', expect.any(Function));
        expect(mockSocket.on).toHaveBeenCalledWith('disconnect', expect.any(Function));
        expect(mockSocket.on).toHaveBeenCalledWith('update', expect.any(Function));
        expect(mockSocket.connect).toHaveBeenCalledTimes(1);
    });

    it('sends stream deltas as volatile, session-key encrypted session-stream frames', () => {
        const client = new ApiSessionClient('fake-token', session);

        client.sendStreamDelta({ messageId: 'msg_1', index: 0, offset: 3, delta: 'Hel', final: false });

        expect(mockSocket.emit).not.toHaveBeenCalledWith('session-stream', expect.anything());
        expect(mockSocket.volatile.emit).toHaveBeenCalledTimes(1);
        const [event, payload] = mockSocket.volatile.emit.mock.calls[0];
        expect(event).toBe('session-stream');
        expect(payload.sid).toBe('test-session-id');
        expect(typeof payload.time).toBe('number');
        expect(decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(payload.data)))
            .toEqual({ messageId: 'msg_1', index: 0, offset: 3, delta: 'Hel', final: false });
    });

    it('sends opt-in turn latency as an opaque volatile stream frame', () => {
        const client = new ApiSessionClient('fake-token', session);

        client.sendTurnLatency({
            version: 1, type: 'turn-latency', id: 'trace-1', attribution: 'exclusive', inputCount: 1,
            queueMs: 4, sdkSubmitMs: 9, firstSdkTextMs: 20, outcome: 'text',
        });

        const [event, payload] = mockSocket.volatile.emit.mock.calls[0];
        expect(event).toBe('session-stream');
        expect(payload.sid).toBe('test-session-id');
        expect(decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(payload.data))).toEqual({
            version: 1, type: 'turn-latency', id: 'trace-1', attribution: 'exclusive', inputCount: 1,
            queueMs: 4, sdkSubmitMs: 9, firstSdkTextMs: 20, outcome: 'text',
        });
        const progress = {
            version: 1 as const, type: 'turn-latency-progress' as const, id: 'trace-1',
            attribution: 'exclusive' as const, inputCount: 1, phase: 'preparing' as const,
            queueMs: 4, sdkSubmitMs: null, firstSdkTextMs: null, firstActivityMs: null,
            elapsedMs: 9, preparation: [], droppedSpans: 0, clockFailures: 0, sequence: 1,
        };
        client.sendTurnLatency(progress);
        const [progressEvent, progressPayload] = mockSocket.volatile.emit.mock.calls[1];
        expect(progressEvent).toBe('session-stream');
        expect(mockSocket.emit).not.toHaveBeenCalledWith('session-stream', expect.anything());
        expect(decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(progressPayload.data))).toEqual(progress);
    });

    it('reapplies a metadata patch to the newest server document after a version mismatch', async () => {
        session.metadata = {
            ...session.metadata,
            summary: { text: 'original title', updatedAt: 1 },
        };
        session.metadataVersion = 4;
        const concurrentMetadata = {
            ...session.metadata,
            summary: { text: 'newer title', updatedAt: 2 },
            promptSuggestion: { text: 'next step', provider: 'codex', updatedAt: 3 },
            futureProviderState: { preserved: true },
        };
        const encryptedConcurrentMetadata = encryptContent(session, concurrentMetadata);

        mockSocket.emitWithAck
            .mockResolvedValueOnce({
                result: 'version-mismatch',
                version: 5,
                metadata: encryptedConcurrentMetadata,
            })
            .mockImplementationOnce(async (_event: string, payload: { metadata: string }) => ({
                result: 'success',
                version: 6,
                metadata: payload.metadata,
            }));

        const client = new ApiSessionClient('fake-token', session);
        client.updateMetadata((metadata) => ({
            ...metadata,
            lifecycleState: 'running',
            archivedBy: undefined,
        }));

        await waitForCheck(() => {
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
        });
        expect(mockSocket.emitWithAck.mock.calls[0][1].expectedVersion).toBe(4);
        expect(mockSocket.emitWithAck.mock.calls[1][1].expectedVersion).toBe(5);
        expect(decrypt(
            session.encryptionKey,
            session.encryptionVariant,
            decodeBase64(mockSocket.emitWithAck.mock.calls[1][1].metadata),
        )).toEqual({
            ...concurrentMetadata,
            lifecycleState: 'running',
        });
        expect(client.getMetadata()).toEqual({
            ...concurrentMetadata,
            lifecycleState: 'running',
        });
    });

    // aplus-dev-studio-desktop specs/linked-pull-requests T4 — Desktop and this CLI share the array.
    describe('linkedPullRequests', () => {
        const happy = parsePullRequestUrl('https://github.com/buzzni/happy/pull/1125')!;
        const desktopEntry = {
            url: 'https://github.com/buzzni/aplus-dev-studio-desktop/pull/2275', repo: 'buzzni/aplus-dev-studio-desktop', number: 2275,
            linkedAt: 1, linkedBy: 'user', watch: { requested: true, requestedAt: 1, requestedBy: 'user',
                owner: { clientId: 'desktop-1', claimedAt: 2, heartbeatAt: 3 }, state: 'watching', updatedAt: 3 },
        };
        const linkHappy = (metadata: Metadata) => applyLinkedPullRequestChange(metadata, { kind: 'link', pr: happy, by: 'agent', at: 10 }).metadata;

        it('replays a link on the newest document after a version mismatch, keeping the Desktop owner', async () => {
            const newer = { ...session.metadata, linkedPullRequests: [desktopEntry], summary: { text: 'Desktop title', updatedAt: 2 } };
            mockSocket.emitWithAck
                .mockResolvedValueOnce({ result: 'version-mismatch', version: 1, metadata: encryptContent(session, newer) })
                .mockImplementationOnce(async (_event: string, payload: { metadata: string }) => ({ result: 'success', version: 2, metadata: payload.metadata }));
            const client = new ApiSessionClient('fake-token', session);
            client.updateMetadata(linkHappy);
            await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2));
            const written = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(mockSocket.emitWithAck.mock.calls[1][1].metadata)) as Metadata;
            expect(written).toEqual({ ...newer, linkedPullRequests: [desktopEntry,
                { url: happy.url, repo: 'buzzni/happy', number: 1125, linkedAt: 10, linkedBy: 'agent' }] });
            expect(linkHappy(written)).toBe(written);
            expect(client.getMetadata()).toEqual(written);
        });

        it('sends nothing when the replayed change is already there (skipUnchanged)', async () => {
            const newer = { ...session.metadata, linkedPullRequests: [linkHappy(session.metadata).linkedPullRequests as unknown[]].flat() };
            mockSocket.emitWithAck.mockResolvedValueOnce({ result: 'version-mismatch', version: 1, metadata: encryptContent(session, newer) });
            const client = new ApiSessionClient('fake-token', session);
            const stored = vi.fn();
            client.updateMetadata(linkHappy, { skipUnchanged: true, onStored: stored });
            await waitForCheck(() => expect(stored).toHaveBeenCalledTimes(1));
            await new Promise(resolve => setTimeout(resolve, 10));
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
            expect(client.getMetadata()).toEqual(newer);
            // Unchanged from the start: no write at all.
            client.updateMetadata(linkHappy, { skipUnchanged: true, onStored: stored });
            await waitForCheck(() => expect(stored).toHaveBeenCalledTimes(2));
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
        });

        it('calls onStored only after the server acknowledged the write', async () => {
            let ack!: () => void;
            mockSocket.emitWithAck.mockImplementationOnce((_event: string, payload: { metadata: string }) => new Promise(resolve => {
                ack = () => resolve({ result: 'success', version: 1, metadata: payload.metadata });
            }));
            const client = new ApiSessionClient('fake-token', session);
            const stored = vi.fn();
            client.updateMetadata(linkHappy, { skipUnchanged: true, onStored: stored });
            await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1));
            expect(stored).not.toHaveBeenCalled();
            ack();
            await waitForCheck(() => expect(stored).toHaveBeenCalledTimes(1));
        });

        it('survives the other metadata writes of a running session', async () => {
            const linked = { ...session.metadata, linkedPullRequests: [desktopEntry] };
            let server: Metadata = linked;
            let version = 0;
            mockSocket.emitWithAck.mockImplementation(async (_event: string, payload: { expectedVersion: number; metadata: string }) => {
                server = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(payload.metadata)) as Metadata;
                return { result: 'success', version: ++version, metadata: payload.metadata };
            });
            const client = new ApiSessionClient('fake-token', { ...session, metadata: linked });
            client.updateMetadata(metadata => ({ ...metadata, summary: { text: 'CLI title', updatedAt: 4 } }));
            client.updateMetadata(metadata => ({ ...metadata, permissionMode: 'plan', permissionModeUpdatedAt: 5 }));
            client.updateMetadata(metadata => updateClaudePromptSuggestion(metadata, 'next', 6));
            client.updateMetadata(metadata => applySessionModelPinPatch(metadata, { currentModelCode: 'opus', currentThoughtLevelCode: null }));
            client.updateMetadata(metadata => mergeAcpSessionConfigIntoMetadata(metadata, { currentModeId: 'plan' }));
            client.updateMetadata(metadata => inputEvidenceMetadata(metadata, false));
            client.updateMetadata(metadata => ({ ...metadata, lifecycleState: 'archived', lifecycleStateSince: 7, archivedBy: 'cli' }));
            await waitForCheck(() => expect(version).toBe(7));
            expect(server).toMatchObject({ summary: { text: 'CLI title' }, permissionMode: 'plan', currentModelCode: 'opus', lifecycleState: 'archived' });
            expect(server.linkedPullRequests).toEqual([desktopEntry]);
        });

        it.each(['claude', 'codex'] as const)('keeps the array when a %s runner resumes the session', (flavor) => {
            const original: Metadata = { ...session.metadata, linkedPullRequests: [desktopEntry],
                runtimeCapabilities: { saycodeSystemPromptPreference: true, linkedPullRequests: 1 } };
            const fresh: Metadata = { ...makeSession().metadata, hostPid: 99, runtimeCapabilities: { saycodeSystemPromptPreference: true } };
            const startup = runnerStartupTransforms(flavor, false, original, fresh);
            for (const resumed of [startup.metadata, startup.refresh(original)]) {
                expect(resumed.linkedPullRequests).toEqual([desktopEntry]);
                expect(resumed.hostPid).toBe(99);
                // The capability is this runtime's: a runner without the tools does not inherit it.
                expect(resumed.runtimeCapabilities).not.toHaveProperty('linkedPullRequests');
            }
        });
    });

    it('retries after initial socket connection error', async () => {
        vi.useFakeTimers();
        mockSocket.connected = false;

        const client = new ApiSessionClient('fake-token', session);

        expect(mockSocket.connect).toHaveBeenCalledTimes(1);

        // specs/machine-socket-duplicate-registration/ — the cadence is
        // jittered; pin the source so each delay is exactly its nominal value.
        const random = vi.spyOn(Math, 'random').mockReturnValue(1);
        try {
            emitSocketEvent('connect_error', new Error('ECONNREFUSED'));

            await vi.advanceTimersByTimeAsync(1000);
            expect(mockSocket.connect).toHaveBeenCalledTimes(2);

            // AC1 — the dial is still out; no second one is stacked on it.
            await vi.advanceTimersByTimeAsync(2000);
            expect(mockSocket.connect).toHaveBeenCalledTimes(2);

            // Resolved, so the cadence carries on at its next tick.
            emitSocketEvent('connect_error', new Error('ECONNREFUSED'));
            await vi.advanceTimersByTimeAsync(2000);
            expect(mockSocket.connect).toHaveBeenCalledTimes(3);
        } finally {
            random.mockRestore();
        }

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
        expect((client as any).lastSeq).toBe(1);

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
        expect((client as any).lastSeq).toBe(3);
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
        expect((client as any).lastSeq).toBe(1);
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

    it('uploads local Claude transcript image blocks and sends file before user text', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const pngBytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x01, 0x02, 0x03]);

        mockAxiosPost.mockImplementation(async (url: string, payload: any) => {
            if (url.endsWith('/attachments/request-upload')) {
                expect(payload).toMatchObject({
                    filename: 'claude-image-1.png',
                });
                expect(payload.size).toBeGreaterThan(pngBytes.length);
                return {
                    data: {
                        ref: 'sessions/test-session-id/attachments/image.enc',
                        uploadUrl: 'https://server.test/v1/sessions/test-session-id/attachments/image.enc',
                        method: 'PUT',
                    },
                };
            }

            return {
                data: {
                    messages: payload.messages.map((_message: unknown, index: number) => ({
                        id: `msg-${index + 1}`,
                        seq: index + 1,
                        localId: `local-${index + 1}`,
                        createdAt: 1,
                        updatedAt: 1,
                    })),
                },
            };
        });
        mockAxiosPut.mockResolvedValueOnce({ data: { ok: true } });

        await client.sendClaudeSessionMessageFromLocalTranscript({
            type: 'user',
            uuid: 'u-image-1',
            isSidechain: false,
            isMeta: false,
            message: {
                role: 'user',
                content: [
                    { type: 'text', text: 'please inspect this' },
                    {
                        type: 'image',
                        source: {
                            type: 'base64',
                            media_type: 'image/png',
                            data: Buffer.from(pngBytes).toString('base64'),
                        },
                    },
                ],
            },
        } as any);

        await waitForCheck(() => {
            expect(mockAxiosPut).toHaveBeenCalledTimes(1);
            expect(mockAxiosPost.mock.calls.some(([url]) => url === 'https://server.test/v3/sessions/test-session-id/messages')).toBe(true);
        });

        const uploadBody = mockAxiosPut.mock.calls[0][1];
        const blobKey = await client.getBlobKey();
        expect(decryptBlob(new Uint8Array(uploadBody), blobKey)).toEqual(pngBytes);

        const messagesPost = mockAxiosPost.mock.calls.find(([url]) => {
            return url === 'https://server.test/v3/sessions/test-session-id/messages';
        });
        expect(messagesPost).toBeDefined();
        const sentMessages = messagesPost![1].messages;
        expect(sentMessages).toHaveLength(2);

        const decrypted = sentMessages.map((message: { content: string }) => {
            return decrypt(
                session.encryptionKey,
                session.encryptionVariant,
                decodeBase64(message.content),
            );
        });

        expect(decrypted[0]).toMatchObject({
            role: 'session',
            content: {
                role: 'user',
                claudeUuid: 'u-image-1',
                ev: {
                    t: 'file',
                    ref: 'sessions/test-session-id/attachments/image.enc',
                    name: 'claude-image-1.png',
                    size: pngBytes.length,
                    mimeType: 'image/png',
                },
            },
            meta: {
                sentFrom: 'cli',
            },
        });
        expect(decrypted[1]).toMatchObject({
            role: 'session',
            content: {
                role: 'user',
                claudeUuid: 'u-image-1',
                ev: {
                    t: 'text',
                    text: 'please inspect this',
                },
            },
            meta: {
                sentFrom: 'cli',
            },
        });
    });

    it('emits idempotent provider usage events for duplicate Claude message sources', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockImplementation(async (_url: string, payload: { messages: Array<{ localId: string }> }) => ({
            data: {
                messages: payload.messages.map((message, index) => ({
                    id: `msg-${index + 1}`,
                    seq: index + 1,
                    localId: message.localId,
                    createdAt: 1,
                    updatedAt: 1,
                })),
            },
        }));
        const assistantMessage = {
            type: 'assistant',
            timestamp: 1_788_000_000_000,
            message: {
                id: 'msg-native-1',
                model: 'claude-sonnet-4-5',
                content: [],
                usage: {
                    input_tokens: 100,
                    output_tokens: 20,
                    cache_creation_input_tokens: 40,
                    cache_read_input_tokens: 300,
                },
            },
        } as any;

        client.sendClaudeSessionMessage({ ...assistantMessage, uuid: 'sdk-random-uuid' });
        client.sendClaudeSessionMessage({ ...assistantMessage, uuid: 'transcript-uuid' });

        const events = mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'provider-usage-report')
            .map(([, event]: [string, unknown]) => event);
        expect(events).toHaveLength(2);
        expect(events[0]).toEqual(events[1]);
        expect(events[0]).toMatchObject({
            sourceEventId: 'test-session-id:anthropic:msg-native-1',
            occurredAt: 1_788_000_000_000,
            model: 'claude-sonnet-4-5',
            tokens: {
                input: 100,
                output: 20,
                cacheRead: 300,
                cacheWrite: 40,
                reasoning: 0,
                total: 460,
            },
        });
        const legacyEvents = mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'usage-report')
            .map(([, event]: [string, unknown]) => event);
        expect(legacyEvents).toHaveLength(2);
        expect(legacyEvents[0]).toMatchObject({
            sourceEventId: 'test-session-id:anthropic:msg-native-1',
        });
        expect(legacyEvents[1]).toMatchObject({
            sourceEventId: 'test-session-id:anthropic:msg-native-1',
        });
        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({
            providerTokens: 460,
        }));

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalled();
        });
        await client.close();
    });

    it('emits one turn usage event from the result when assistant messages reported zero tokens', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockImplementation(async (_url: string, payload: { messages: Array<{ localId: string }> }) => ({
            data: { messages: payload.messages.map((message, index) => ({ id: `msg-${index + 1}`, seq: index + 1, localId: message.localId, createdAt: 1, updatedAt: 1 })) },
        }));
        // Z.AI 호환 경로: assistant usage 0, result 에만 토큰이 있다.
        client.sendClaudeSessionMessage({
            type: 'assistant',
            uuid: 'sdk-uuid-zai',
            timestamp: 1_788_000_000_000,
            message: { id: 'msg-zai-1', model: 'glm-5.3-flash', content: [], usage: { input_tokens: 0, output_tokens: 0 } },
        } as any);
        client.applyClaudeTurnResult({
            uuid: 'result-uuid-1',
            usage: { input_tokens: 962, output_tokens: 3, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
            modelUsage: { 'glm-4.7': { inputTokens: 962, outputTokens: 3 } },
        });
        // 같은 result 가 다시 와도(중복 전달) 보정은 한 번뿐이다.
        client.applyClaudeTurnResult({
            uuid: 'result-uuid-1',
            usage: { input_tokens: 962, output_tokens: 3 },
        });

        const events = mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'provider-usage-report')
            .map(([, event]: [string, unknown]) => event);
        expect(events.map((event: any) => event.sourceEventId)).toEqual([
            'test-session-id:anthropic:msg-zai-1',
            'test-session-id:anthropic:turn:result-uuid-1',
        ]);
        expect(events[1]).toMatchObject({ model: 'glm-4.7', tokens: { input: 962, output: 3, total: 965 } });
        const legacyEvents = mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'usage-report')
            .map(([, event]: [string, any]) => event);
        expect(legacyEvents.map((event: any) => event.sourceEventId)).toEqual([
            'test-session-id:anthropic:msg-zai-1',
            'test-session-id:anthropic:turn:result-uuid-1',
        ]);
        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({
            providerTokens: 965,
        }));
        await client.close();
    });

    it('meters a /btw side question as its own usage event with the quality it was measured at', async () => {
        const client = new ApiSessionClient('fake-token', session);
        client.reportSideQuestionUsage({
            requestId: 'btw-req-1',
            usage: { input_tokens: 30, output_tokens: 8, cache_creation_input_tokens: 2, cache_read_input_tokens: 400 },
            model: 'claude-opus-5-5',
            quality: 'estimated',
        });

        const events = mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'provider-usage-report')
            .map(([, event]: [string, unknown]) => event);
        expect(events).toEqual([expect.objectContaining({
            sourceEventId: 'test-session-id:anthropic:btw:btw-req-1',
            model: 'claude-opus-5-5',
            quality: 'estimated',
            tokens: expect.objectContaining({ input: 30, output: 8, cacheWrite: 2, cacheRead: 400, total: 440 }),
        })]);
        const legacyEvents = mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'usage-report')
            .map(([, event]: [string, any]) => event);
        expect(legacyEvents).toEqual([expect.objectContaining({
            sourceEventId: 'test-session-id:anthropic:btw:btw-req-1',
            tokens: expect.objectContaining({ total: 440 }),
        })]);
        await client.close();
    });

    it('does not emit a turn usage event when assistant messages already carried tokens', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockImplementation(async (_url: string, payload: { messages: Array<{ localId: string }> }) => ({
            data: { messages: payload.messages.map((message, index) => ({ id: `msg-${index + 1}`, seq: index + 1, localId: message.localId, createdAt: 1, updatedAt: 1 })) },
        }));
        client.sendClaudeSessionMessage({
            type: 'assistant',
            uuid: 'sdk-uuid-anthropic',
            timestamp: 1_788_000_000_000,
            message: { id: 'msg-a-1', model: 'claude-sonnet-4-5', content: [], usage: { input_tokens: 100, output_tokens: 20 } },
        } as any);
        client.applyClaudeTurnResult({ uuid: 'result-uuid-2', usage: { input_tokens: 100, output_tokens: 20 } });

        const events = mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'provider-usage-report')
            .map(([, event]: [string, unknown]) => event);
        expect(events).toHaveLength(1);
        await client.close();
    });

    it('restores history without charging it or suppressing the next result fallback', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const body = {
            type: 'assistant', uuid: 'history-row', timestamp: 1_788_000_000_000,
            message: { id: 'history-msg', model: 'claude-sonnet-4-5', content: [],
                usage: { input_tokens: 5, output_tokens: 3, cache_read_input_tokens: 100 } },
        } as any;
        await client.sendClaudeSessionMessageFromLocalTranscript(body, { historical: true });
        expect((client as any).providerTokens).toBe(0);
        expect((client as any).contextUsage.hasValue()).toBe(true);
        const reports = () => mockSocket.emit.mock.calls.filter(([name]: [string]) => name === 'provider-usage-report');
        expect(reports()).toHaveLength(0);
        expect(mockSocket.emit.mock.calls.filter(([name]: [string]) => name === 'usage-report')).toHaveLength(0);
        client.applyClaudeTurnResult({ uuid: 'new-result', usage: { input_tokens: 7, output_tokens: 2 } });
        expect(reports().map(([, event]: [string, any]) => event.tokens.total)).toEqual([9]);
        await client.sendClaudeSessionMessageFromLocalTranscript({ ...body, uuid: 'live-row', message: { ...body.message, id: 'live-msg' } });
        expect(reports().map(([, event]: [string, any]) => event.tokens.total)).toEqual([9, 108]);
        await client.close();
    });

    describe('usage of an assistant message handed over by the SDK stream', () => {
        const streamed = (usage: Record<string, number>) => ({
            type: 'assistant', uuid: 'stream-row', timestamp: 1_788_000_000_000,
            message: { id: 'msg-stream', model: 'claude-sonnet-4-5', content: [], usage },
        }) as any;
        const stream = (client: ApiSessionClient, event: Record<string, unknown>) =>
            client.noteClaudeStreamEvent({ parent_tool_use_id: null, event });
        const reports = (): Array<{ id: string; quality: string; tokens: Record<string, number> }> => mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'provider-usage-report')
            .map(([, event]: [string, any]) => ({ id: event.sourceEventId, quality: event.quality, tokens: event.tokens }));
        const legacy = () => mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'usage-report')
            .map(([, report]: [string, any]) => report.tokens.total);

        it('marks a streaming placeholder without a native message ID as estimated', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const body = streamed({ input_tokens: 10, output_tokens: 0 });
            delete body.message.id;
            client.sendClaudeSessionMessage(body, undefined, undefined, 'streaming');
            expect(reports()).toEqual([{ id: 'test-session-id:anthropic:stream-row', quality: 'estimated',
                tokens: { input: 10, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 10 } }]);
            await client.close();
        });

        it('is reported once the response ends, with the usage it ended on, and the turn result adds nothing', async () => {
            const client = new ApiSessionClient('fake-token', session);
            stream(client, { type: 'message_start', message: { id: 'msg-stream' } });
            client.sendClaudeSessionMessage(streamed({ input_tokens: 10, output_tokens: 0 }), undefined, undefined, 'streaming');
            expect(reports()).toEqual([]);
            expect(legacy()).toEqual([]);
            expect((client as any).providerTokens).toBe(0);

            stream(client, { type: 'message_delta', usage: { output_tokens: 5 } });
            const final = { id: 'test-session-id:anthropic:msg-stream', quality: 'exact',
                tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 15 } };
            expect(reports()).toEqual([final]);
            expect(legacy()).toEqual([15]);
            expect((client as any).providerTokens).toBe(15);

            client.applyClaudeTurnResult({ uuid: 'stream-result', usage: { input_tokens: 10, output_tokens: 5 } });
            expect(reports()).toEqual([final]);
            await client.close();
        });

        it.each([
            ['the turn result', (client: ApiSessionClient) => client.applyClaudeTurnResult({ uuid: 'cut-result', usage: { input_tokens: 10, output_tokens: 5 } })],
            ['the turn closing', (client: ApiSessionClient) => client.closeClaudeSessionTurn('cancelled')],
            ['the session closing', (client: ApiSessionClient) => client.close()],
        ])('is reported as an estimate, once, when %s finds its response never ended', async (_name, end) => {
            const client = new ApiSessionClient('fake-token', session);
            stream(client, { type: 'message_start', message: { id: 'msg-stream' } });
            client.sendClaudeSessionMessage(streamed({ input_tokens: 10, output_tokens: 2 }), undefined, undefined, 'streaming');

            await end(client);
            if (_name !== 'the session closing') {
                expect(reports()).toEqual([]);
                await client.finishClaudeUsageExecution();
            }
            expect(reports()).toEqual([{ id: 'test-session-id:anthropic:msg-stream', quality: 'estimated',
                tokens: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 12 } }]);
            await client.close();
        });

        it('collects a no-stream background child final across results without recharging history or duplicate blocks', async () => {
            const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
            const { tmpdir } = await import('node:os');
            const { join } = await import('node:path');
            const root = await mkdtemp(join(tmpdir(), 'api-claude-final-'));
            const client = new ApiSessionClient('fake-token', session);
            try {
                client.setClaudeUsageTranscript(root, 'native');
                const child = { ...streamed({ input_tokens: 10, output_tokens: 2 }), parent_tool_use_id: 'tool-agent' };
                client.sendClaudeSessionMessage(child, undefined, undefined, 'streaming');
                client.applyClaudeTurnResult({ uuid: 'first-turn', usage: { input_tokens: 100, output_tokens: 50 } });
                client.closeClaudeSessionTurn();
                expect(reports()).toEqual([]);
                await mkdir(join(root, 'native', 'subagents'), { recursive: true });
                // A damaged parent history must not prevent a later background child's final.
                await writeFile(join(root, 'native.jsonl'), '{interrupted historical row}\n');
                const row = { ...child, message: { ...child.message, usage: { input_tokens: 12, output_tokens: 7 } } };
                await writeFile(join(root, 'native', 'subagents', 'agent-child.jsonl'), [
                    JSON.stringify({ ...row, message: { ...row.message, id: 'historical' } }),
                    JSON.stringify(row), JSON.stringify(row),
                ].join('\n'));
                await client.reconcileClaudeTranscriptUsage();
                client.applyClaudeTurnResult({ uuid: 'next-turn', usage: { input_tokens: 100, output_tokens: 50 } });
                client.sendClaudeSessionMessage(child, undefined, undefined, 'streaming');
                await client.finishClaudeUsageExecution();
                expect(reports()).toEqual([{ id: 'test-session-id:anthropic:msg-stream', quality: 'exact',
                    tokens: { input: 12, output: 7, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 19 } }]);
                expect(legacy()).toEqual([19]);
            } finally { await client.close(); await rm(root, { recursive: true, force: true }); }
        });

        it('still falls back to the turn result when the stream reported no tokens at all', async () => {
            const client = new ApiSessionClient('fake-token', session);
            stream(client, { type: 'message_start', message: { id: 'msg-stream' } });
            client.sendClaudeSessionMessage(streamed({ input_tokens: 0, output_tokens: 0 }), undefined, undefined, 'streaming');
            stream(client, { type: 'message_delta', usage: { output_tokens: 0 } });

            client.applyClaudeTurnResult({ uuid: 'zero-result', usage: { input_tokens: 7, output_tokens: 2 } });
            expect(reports().map(({ id, tokens }) => [id, tokens.total])).toEqual([
                ['test-session-id:anthropic:msg-stream', 0],
                ['test-session-id:anthropic:turn:zero-result', 9],
            ]);
            await client.close();
        });
    });

    describe('plan tier stamping (aplus specs/org-member-ai-plan-usage P1)', () => {
        const usageEvent = () => createCodexUsageEvent({
            sessionId: 'test-session-id', responseId: 'plan-1', occurredAt: 1_788_000_000_000, model: 'gpt-test',
            usage: { totalTokens: 15, inputTokens: 10, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 5, reasoningOutputTokens: 0 },
        });
        const sentEvents = (): Record<string, unknown>[] => mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'provider-usage-report')
            .map(([, event]: [string, Record<string, unknown>]) => event);

        it('stamps the run plan tier for the event provider', async () => {
            const client = new ApiSessionClient('fake-token', session);
            client.setAiPlanTierSource({
                current: (provider) => (provider === 'openai' ? 'chatgpt:plus' : null),
            });
            client.sendProviderUsageEvent(usageEvent());
            expect(sentEvents()[0]).toMatchObject({ planTier: 'chatgpt:plus' });
            await client.close();
        });

        it('stamps a Claude event with the windows the session already holds (P10)', async () => {
            const client = new ApiSessionClient('fake-token', session);
            (client as unknown as { agentState: unknown }).agentState = {
                usageLimits: { capturedAt: 1, windows: [{ id: 'five_hour', utilization: 72, resetsAt: '2026-11-24T05:00:00.000Z' }] },
            };
            client.sendProviderUsageEvent(createClaudeUsageEvent({
                sessionId: 'test-session-id', occurredAt: 1_788_000_000_000, messageId: 'rl-1', transcriptUuid: 'rl-1',
                model: 'claude-test', usage: { input_tokens: 10, output_tokens: 5 }, env: {},
            }));
            expect(sentEvents()[0]).toMatchObject({
                rateLimits: { observedAt: 1, fiveHour: { usedPercent: 72, resetsAt: Date.parse('2026-11-24T05:00:00.000Z') } },
            });
            await client.close();
        });

        it('keeps the prior Claude login quota anonymous until the new query supplies its own windows', async () => {
            const client = new ApiSessionClient('fake-token', session);
            (client as unknown as { agentState: unknown }).agentState = {
                usageLimits: { capturedAt: 1, windows: [{ id: 'seven_day', utilization: 72, resetsAt: null }] },
            };
            const rateLimits = { fiveHour: { usedPercent: 23, resetsAt: null } };
            const accountQuota = vi.fn().mockReturnValueOnce(null).mockReturnValue({ accountEmail: 'new@example.com', rateLimits });
            client.setAiPlanTierSource({ current: () => 'claude:pro', accountQuota });
            for (const messageId of ['before-observation', 'after-observation']) {
                client.sendProviderUsageEvent(createClaudeUsageEvent({
                    sessionId: 'test-session-id', occurredAt: 1_788_000_000_000, messageId, transcriptUuid: messageId,
                    model: 'claude-test', usage: { input_tokens: 10, output_tokens: 5 }, env: {},
                }));
            }
            expect(sentEvents()[0]).not.toHaveProperty('accountEmail');
            expect(sentEvents()[0].rateLimits).toEqual({ observedAt: 1, weekly: { usedPercent: 72, resetsAt: null } });
            expect(sentEvents()[1]).toMatchObject({ accountEmail: 'new@example.com', rateLimits });
            expect(sentEvents()[1].rateLimits).toEqual(rateLimits);
            await client.close();
        });

        it('leaves the event exactly as an older CLI sends it when no plan is known', async () => {
            const client = new ApiSessionClient('fake-token', session);
            client.setAiPlanTierSource({ current: () => null });
            client.sendProviderUsageEvent(usageEvent());
            client.setAiPlanTierSource(null);
            client.sendProviderUsageEvent(createCodexUsageEvent({
                sessionId: 'test-session-id', responseId: 'plan-2', occurredAt: 1_788_000_000_000, model: 'gpt-test',
                usage: { totalTokens: 15, inputTokens: 10, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 5, reasoningOutputTokens: 0 },
            }));
            expect(sentEvents().map((event) => 'planTier' in event)).toEqual([false, false]);
            expect(sentEvents().map((event) => 'accountEmail' in event)).toEqual([false, false]);
            // A Codex event never takes Claude's session windows.
            expect(sentEvents().map((event) => 'rateLimits' in event)).toEqual([false, false]);
            await client.close();
        });
    });

    describe('a provider usage event the server has not confirmed', () => {
        type UsageAck = (error: Error | null, response?: unknown) => void;
        const usageEvent = (responseId: string) => createCodexUsageEvent({
            sessionId: 'test-session-id', responseId, occurredAt: 1_788_000_000_000, model: 'gpt-test',
            usage: { totalTokens: 15, inputTokens: 10, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 5, reasoningOutputTokens: 0 },
        });
        /** A server whose answers the test gives itself. */
        const answers = () => {
            const acks: UsageAck[] = [];
            mockSocket.emit.mockImplementation((event: string, _data: unknown, ack?: UsageAck) => {
                if (event === 'provider-usage-report' && ack) acks.push(ack);
            });
            return acks;
        };
        const sentIds = () => mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'provider-usage-report')
            .map(([, event]: [string, { sourceEventId: string }]) => event.sourceEventId);
        const closeWarnings = () => vi.mocked(logger.warn).mock.calls
            .filter(([message]) => String(message).includes('unconfirmed at close'));

        it('delivers usage through the API socket despite local disk failure', async () => {
            const event = usageEvent('disk-failed');
            const store = { load: () => [], put: vi.fn(() => { throw new Error('disk full'); }), remove: vi.fn() };
            const acks = answers();
            const client = new ApiSessionClient('fake-token', session, undefined, { providerUsageStore: store });
            client.sendProviderUsageEvent(event);
            expect(sentIds()).toEqual([event.sourceEventId]);
            acks[0](null, { success: true });
            await client.close();
            expect(closeWarnings()).toEqual([]);
        });

        it('recovers persisted usage on connect and removes it only after server acknowledgement', async () => {
            const event = usageEvent('recovered');
            const store = { load: vi.fn(() => [event]), put: vi.fn(), remove: vi.fn() };
            const acks = answers();
            const client = new ApiSessionClient('fake-token', session, undefined, { providerUsageStore: store });
            emitSocketEvent('connect');
            expect(sentIds()).toEqual([event.sourceEventId]);
            expect(store.put).not.toHaveBeenCalled();
            expect(store.remove).not.toHaveBeenCalled();
            acks[0](null, { success: true });
            expect(store.remove).toHaveBeenCalledWith(event.sourceEventId);
            await client.close();
        });

        it('is sent again on reconnect until it is confirmed, never while its answer is still owed', async () => {
            const acks = answers();
            const client = new ApiSessionClient('fake-token', session);
            client.sendProviderUsageEvent(usageEvent('resp-1'));
            expect(mockSocket.timeout).toHaveBeenCalledWith(10_000);
            expect(sentIds()).toEqual(['test-session-id:openai:resp-1']);

            emitSocketEvent('connect');
            expect(sentIds()).toHaveLength(1);

            acks[0](new Error('operation has timed out'));
            emitSocketEvent('connect');
            expect(sentIds()).toEqual(Array(2).fill('test-session-id:openai:resp-1'));

            acks[1](null, { success: true, eventId: 'stored' });
            emitSocketEvent('connect');
            expect(sentIds()).toHaveLength(2);
            await client.close();
            expect(closeWarnings()).toEqual([]);
        });

        it('waits with it while disconnected and sends it once the socket is back', async () => {
            answers();
            const client = new ApiSessionClient('fake-token', session);
            mockSocket.connected = false;
            client.sendProviderUsageEvent(usageEvent('resp-offline'));
            expect(sentIds()).toEqual([]);
            expect((client as any).providerTokens).toBe(15);

            mockSocket.connected = true;
            emitSocketEvent('connect');
            expect(sentIds()).toEqual(['test-session-id:openai:resp-offline']);
            mockSocket.connected = false;
            await client.close();
        });

        it('keeps the socket open at close for the answer it is owed', async () => {
            const acks = answers();
            const client = new ApiSessionClient('fake-token', session);
            client.sendProviderUsageEvent(usageEvent('resp-closing'));

            const closing = client.close();
            await Promise.resolve();
            expect(mockSocket.close).not.toHaveBeenCalled();

            acks[0](null, { success: true, eventId: 'stored' });
            await closing;
            expect(mockSocket.close).toHaveBeenCalledTimes(1);
            expect(closeWarnings()).toEqual([]);
        });

        it('closes after a bounded wait and reports the event it could not confirm', async () => {
            answers();
            const client = new ApiSessionClient('fake-token', session);
            client.sendProviderUsageEvent(usageEvent('resp-lost'));
            vi.useFakeTimers();
            try {
                const closing = client.close();
                await vi.advanceTimersByTimeAsync(1999);
                expect(mockSocket.close).not.toHaveBeenCalled();
                await vi.advanceTimersByTimeAsync(1);
                await closing;
            } finally {
                vi.useRealTimers();
            }
            expect(mockSocket.close).toHaveBeenCalledTimes(1);
            expect(closeWarnings()).toEqual([[expect.any(String),
                { count: 1, reasons: { unanswered: 1 }, sourceEventIds: ['test-session-id:openai:resp-lost'], neverPersistedCount: 1, neverPersistedSourceEventIds: ['test-session-id:openai:resp-lost'] }]]);
        });
    });

    it('reports an observed org deployment login only on the events it was handed with', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockImplementation(async (_url: string, payload: { messages: Array<{ localId: string }> }) => ({
            data: { messages: payload.messages.map((message, index) => ({ id: `msg-${index + 1}`, seq: index + 1, localId: message.localId, createdAt: 1, updatedAt: 1 })) },
        }));
        const assistant = (id: string) => ({
            type: 'assistant',
            uuid: `sdk-uuid-${id}`,
            timestamp: 1_788_000_000_000,
            message: { id, model: 'claude-sonnet-4-5', content: [], usage: { input_tokens: 0, output_tokens: 0 } },
        } as any);
        client.sendClaudeSessionMessage(assistant('msg-observed'), undefined, 'org-bundle-observed');
        client.applyClaudeTurnResult({ uuid: 'result-observed', usage: { input_tokens: 5, output_tokens: 1 } }, 'org-bundle-observed');
        // A local-mode transcript line has no observation to hand over.
        await client.sendClaudeSessionMessageFromLocalTranscript(assistant('msg-local'));

        const aiAuth = mockSocket.emit.mock.calls
            .filter(([name]: [string]) => name === 'provider-usage-report')
            .map(([, event]: [string, any]) => [event.sourceEventId, event.aiAuth]);
        expect(aiAuth).toEqual([
            ['test-session-id:anthropic:msg-observed', { appliedSource: 'org-bundle-observed', connectionVersion: null }],
            ['test-session-id:anthropic:turn:result-observed', { appliedSource: 'org-bundle-observed', connectionVersion: null }],
            ['test-session-id:anthropic:msg-local', undefined],
        ]);
        await client.close();
    });

    it('preserves the Studio optimistic id on a Claude initial prompt', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'studio-local-claude', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.sendClaudeSessionMessage({
            type: 'user',
            message: { content: 'recover Claude' },
            isSidechain: false,
            isMeta: false
        } as any, 'studio-local-claude');

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        expect(mockAxiosPost.mock.calls[0][1].messages[0].localId).toBe('studio-local-claude');
    });

    it('uploads local Codex image files with codex item ids', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const pngBytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

        mockAxiosPost.mockImplementation(async (url: string, payload: any) => {
            if (url.endsWith('/attachments/request-upload')) {
                expect(payload).toMatchObject({
                    filename: 'codex-image-1.png',
                });
                return {
                    data: {
                        ref: 'sessions/test-session-id/attachments/codex-image.enc',
                        uploadUrl: 'https://server.test/v1/sessions/test-session-id/attachments/codex-image.enc',
                        method: 'PUT',
                    },
                };
            }

            return {
                data: {
                    messages: payload.messages.map((_message: unknown, index: number) => ({
                        id: `msg-${index + 1}`,
                        seq: index + 1,
                        localId: `local-${index + 1}`,
                        createdAt: 1,
                        updatedAt: 1,
                    })),
                },
            };
        });
        mockAxiosPut.mockResolvedValueOnce({ data: { ok: true } });

        const envelope = await client.uploadLocalImageAttachmentEnvelope({
            data: pngBytes,
            mimeType: 'image/png',
            name: 'codex-image-1.png',
        }, {
            codexItemId: 'codex-user-item-1',
        });

        expect(envelope).toMatchObject({
            role: 'user',
            codexItemId: 'codex-user-item-1',
            ev: {
                t: 'file',
                ref: 'sessions/test-session-id/attachments/codex-image.enc',
                name: 'codex-image-1.png',
                size: pngBytes.length,
                mimeType: 'image/png',
            },
        });

        const uploadBody = mockAxiosPut.mock.calls[0][1];
        const blobKey = await client.getBlobKey();
        expect(decryptBlob(new Uint8Array(uploadBody), blobKey)).toEqual(pngBytes);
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

    it('preserves the Studio optimistic id on a Codex initial prompt', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'studio-local-codex', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.sendSessionProtocolMessage({
            id: 'env-user-recovery',
            time: 1002,
            role: 'user',
            ev: { t: 'text', text: 'recover Codex' }
        }, 'studio-local-codex');

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        expect(mockAxiosPost.mock.calls[0][1].messages[0].localId).toBe('studio-local-codex');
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

    // aplus-dev-studio-desktop#2111 — the turn a background process belongs to, and the abort's mark.
    it('numbers turns from the thinking state and marks only a running turn as aborted', async () => {
        const { sessionBackgroundProcesses } = await import('@/utils/sessionBackgroundProcesses');
        const mark = vi.spyOn(sessionBackgroundProcesses, 'markTurnAborted');
        const client = new ApiSessionClient('fake-token', session);

        expect(client.currentTurnId()).toBeNull();
        client.markCurrentTurnAborted();
        client.keepAlive(true, 'remote');
        client.keepAlive(true, 'remote');
        expect(client.currentTurnId()).toBe(1);
        client.markCurrentTurnAborted();
        client.keepAlive(false, 'remote');
        client.keepAlive(true, 'remote');
        expect(client.currentTurnId()).toBe(2);

        expect(mark.mock.calls).toEqual([['test-session-id', null], ['test-session-id', 1]]);
        mark.mockRestore();
    });

    it('reports keep-alive thinking state to the local daemon', () => {
        const client = new ApiSessionClient('fake-token', session);

        client.keepAlive(true, 'remote');

        expect(mockSocket.volatile.emit).toHaveBeenCalledWith('session-alive', expect.objectContaining({
            sid: 'test-session-id',
            thinking: true,
            mode: 'remote'
        }));
        expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalledWith('test-session-id', {
            reportSeq: expect.any(Number),
            thinking: true,
            hasOpenToolCall: false,
            pendingUserInput: false,
            lastUserInteractionAt: expect.any(Number),
            lastProcessedSeq: expect.any(Number),
            mode: 'remote'
        });
    });

    it('does not report a daemon repair continuation as user intervention', () => {
        const client = new ApiSessionClient('fake-token', session);
        client.keepAlive(false, 'remote');
        mockNotifyDaemonSessionRuntime.mockClear();

        (client as any).routeIncomingMessage({
            role: 'user',
            content: { type: 'text', text: '<quality-gate-evidence />' },
            meta: { sentFrom: 'daemon' },
        });
        client.keepAlive(true, 'remote');

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalled();
        for (const [, runtime] of mockNotifyDaemonSessionRuntime.mock.calls as unknown as Array<[string, Record<string, unknown>]>) {
            expect(runtime).not.toHaveProperty('lastUserInteractionAt');
        }
    });

    it('reports a routed human message as user intervention before the turn starts', () => {
        const client = new ApiSessionClient('fake-token', session);
        client.keepAlive(false, 'remote');
        mockNotifyDaemonSessionRuntime.mockClear();

        (client as any).routeIncomingMessage({
            role: 'user',
            content: { type: 'text', text: 'manual instruction' },
            meta: { sentFrom: 'app' },
        });

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({
            lastUserInteractionAt: expect.any(Number),
        }));
    });

    // aplus specs/work-machine-migration 5.4: a stopped work machine's export reads the provider
    // conversation from the daemon's record, which is written before the provider names it.
    it('reports the provider conversation identity so the daemon record can name it', () => {
        const client = new ApiSessionClient('fake-token', { ...session, metadata: { ...session.metadata,
            claudeSessionId: '11111111-2222-4333-8444-555555555555', codexThreadId: '019a0000-0000-7000-8000-000000000001' } });

        client.keepAlive(true, 'remote');

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalledWith('test-session-id', expect.objectContaining({
            claudeSessionId: '11111111-2222-4333-8444-555555555555',
            codexThreadId: '019a0000-0000-7000-8000-000000000001',
        }));
    });

    // The daemon uses this as the resume skip-baseline: report the seq actually
    // delivered to the agent loop, or dead-period messages get swallowed.
    it('reports the delivered message seq as the resume skip-baseline', () => {
        const client = new ApiSessionClient('fake-token', session);
        client.skipExistingMessages(621);

        client.keepAlive(true, 'remote');

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalledWith('test-session-id', expect.objectContaining({
            lastProcessedSeq: 621,
        }));
    });

    it('keeps an automation resume cursor at its reconnect baseline', () => {
        const client = new ApiSessionClient('fake-token', session);
        client.skipExistingMessages(41);
        client.capRuntimeProcessedSeq(41);
        (client as any).lastSeq = 52;

        client.keepAlive(true, 'remote');

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalledWith('test-session-id', expect.objectContaining({
            lastProcessedSeq: 41,
        }));
    });

    it('reports open tool-call state to the local daemon', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.keepAlive(true, 'remote');
        mockNotifyDaemonSessionRuntime.mockClear();

        client.sendSessionProtocolMessage({
            id: 'env-tool-start-1',
            time: 1003,
            role: 'agent',
            turn: 'turn-1',
            ev: {
                t: 'tool-call-start',
                call: 'tool-1',
                name: 'Bash',
                title: 'Bash',
                description: 'Run command',
                args: {}
            }
        });

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', {
            reportSeq: expect.any(Number),
            thinking: true,
            hasOpenToolCall: true,
            pendingUserInput: false,
            lastUserInteractionAt: expect.any(Number),
            lastProcessedSeq: expect.any(Number),
            mode: 'remote'
        });

        client.sendSessionProtocolMessage({
            id: 'env-tool-end-1',
            time: 1004,
            role: 'agent',
            turn: 'turn-1',
            ev: { t: 'tool-call-end', call: 'tool-1' }
        });

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', {
            reportSeq: expect.any(Number),
            thinking: true,
            hasOpenToolCall: false,
            pendingUserInput: false,
            lastUserInteractionAt: expect.any(Number),
            lastProcessedSeq: expect.any(Number),
            mode: 'remote'
        });
    });

    // A forked Claude session replays its whole copied transcript at start (runClaude
    // fork backfill). Every replayed tool call used to fire its own runtime report
    // without waiting, 1,391 at once in the 2026-11-01 fork of a 16 MB conversation:
    // the daemon's control server timed out on all of them, the session's
    // /session-started report with them, and the daemon gave up on the spawn.
    it('keeps at most a few runtime reports in flight and sends the latest state after a burst', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const release: Array<() => void> = [];
        mockNotifyDaemonSessionRuntime.mockImplementation(() => new Promise((resolve) => {
            release.push(() => resolve({ status: 'ok' }));
        }));
        try {
            client.keepAlive(true, 'remote');

            for (let i = 0; i < 1000; i++) {
                client.sendSessionProtocolMessage(createEnvelope('agent', {
                    t: 'tool-call-start', call: `tool-${i}`, name: 'Bash', title: 'Bash', description: 'Run command', args: {},
                }, { turn: 'turn-1' }));
                client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'tool-call-end', call: `tool-${i}` }, { turn: 'turn-1' }));
            }

            expect(mockNotifyDaemonSessionRuntime.mock.calls.length).toBeLessThanOrEqual(4);

            while (release.length > 0) {
                release.shift()!();
                await new Promise((resolve) => setImmediate(resolve));
            }

            expect(mockNotifyDaemonSessionRuntime.mock.calls.length).toBeLessThanOrEqual(5);
            expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({
                thinking: true, hasOpenToolCall: false,
            }));
        } finally {
            mockNotifyDaemonSessionRuntime.mockImplementation(async () => ({ status: 'ok' }));
        }
    });

    it('stamps and reports lastTurnEndAt when the agent finishes a turn (busy → idle)', () => {
        const client = new ApiSessionClient('fake-token', session);

        // A fresh idle report (no prior busy state) must NOT stamp a turn-end.
        client.keepAlive(false, 'remote');
        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', {
            reportSeq: expect.any(Number),
            thinking: false,
            hasOpenToolCall: false,
            pendingUserInput: false,
            lastProcessedSeq: expect.any(Number),
            mode: 'remote'
        });

        // Agent starts a turn (idle → busy)…
        client.keepAlive(true, 'remote');
        mockNotifyDaemonSessionRuntime.mockClear();

        // …then finishes it (busy → idle): this is a turn-end.
        client.keepAlive(false, 'remote');
        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', {
            reportSeq: expect.any(Number),
            thinking: false,
            hasOpenToolCall: false,
            pendingUserInput: false,
            lastUserInteractionAt: expect.any(Number),
            lastTurnEndAt: expect.any(Number),
            assistantTurns: 1,
            lastProcessedSeq: expect.any(Number),
            mode: 'remote'
        });
    });

    it('flags launchedBackgroundJob when a Bash tool call runs in the background', () => {
        const client = new ApiSessionClient('fake-token', session);
        client.keepAlive(true, 'remote');
        mockNotifyDaemonSessionRuntime.mockClear();

        client.sendSessionProtocolMessage({
            id: 'env-bg-start-1',
            time: 2001,
            role: 'agent',
            turn: 'turn-bg',
            ev: {
                t: 'tool-call-start',
                call: 'bg-1',
                name: 'Bash',
                title: 'Bash',
                description: 'Run training in background',
                args: { command: 'train.sh', run_in_background: true }
            }
        });

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({
            launchedBackgroundJob: true,
        }));
    });

    it('flags launchedBackgroundJob at turn end once a Codex sub-agent marks the conversation', () => {
        const client = new ApiSessionClient('fake-token', session);
        client.keepAlive(true, 'remote');
        client.markLaunchedBackgroundJob();
        mockNotifyDaemonSessionRuntime.mockClear();

        // The main turn ends while the sub-agent keeps running.
        client.keepAlive(false, 'remote');

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({
            lastTurnEndAt: expect.any(Number),
            launchedBackgroundJob: true,
        }));
    });

    it('sends a mark made after the turn-end report with the next periodic report', () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        client.keepAlive(true, 'remote');
        client.keepAlive(false, 'remote');
        // The sub-agent list can land just after the main turn ended (its first listing waits up to 1.5 s).
        client.markLaunchedBackgroundJob();
        mockNotifyDaemonSessionRuntime.mockClear();

        vi.setSystemTime(Date.now() + 30_000);
        client.keepAlive(false, 'remote');

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({
            launchedBackgroundJob: true,
        }));
    });

    // Saycode Desktop specs/terminal-native-agent: a native Codex screen attaches to a remote-mode session.
    it('reports whether a native screen is attached with the next periodic report', () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        client.keepAlive(false, 'remote');
        client.setTerminalScreenAttached(true);
        mockNotifyDaemonSessionRuntime.mockClear();

        vi.setSystemTime(Date.now() + 30_000);
        client.keepAlive(false, 'remote');
        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({ terminalScreen: true }));

        client.setTerminalScreenAttached(false);
        vi.setSystemTime(Date.now() + 30_000);
        client.keepAlive(false, 'remote');
        expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({ terminalScreen: false }));
    });

    it('reports AskUserQuestion wait state as idle to the local daemon', () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.keepAlive(true, 'remote');
        mockNotifyDaemonSessionRuntime.mockClear();

        client.sendSessionProtocolMessage({
            id: 'env-ask-start-1',
            time: 1005,
            role: 'agent',
            turn: 'turn-1',
            ev: {
                t: 'tool-call-start',
                call: 'ask-1',
                name: 'AskUserQuestion',
                title: 'AskUserQuestion',
                description: 'Ask the user',
                args: {
                    questions: [
                        {
                            header: '우선순위',
                            question: '무엇을 먼저 할까요?',
                            options: [{ label: '버그 수정' }],
                        },
                    ],
                }
            }
        });

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalledWith('test-session-id', {
            reportSeq: expect.any(Number),
            thinking: false,
            hasOpenToolCall: false,
            pendingUserInput: true,
            lastUserInteractionAt: expect.any(Number),
            lastProcessedSeq: expect.any(Number),
            mode: 'remote'
        });
    });

    it('reports a pending permission request as pending user input', () => {
        const client = new ApiSessionClient('fake-token', session);
        // Claude/Codex permission handlers mirror pending approvals into
        // agentState.requests — codex approvals never open a tool call, so
        // this is the only "waiting on user" signal for them.
        (client as unknown as { agentState: unknown }).agentState = {
            requests: {
                'perm-1': { tool: 'CodexBash', arguments: {}, createdAt: 1000 }
            }
        };

        client.keepAlive(true, 'remote');

        expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalledWith('test-session-id', {
            reportSeq: expect.any(Number),
            thinking: false,
            hasOpenToolCall: false,
            pendingUserInput: true,
            lastProcessedSeq: expect.any(Number),
            mode: 'remote'
        });
    });

    it('releases background completion turn ownership on manual question cancellation', async () => {
        const client = new ApiSessionClient('fake-token', session);
        client.sendClaudeSessionMessage({ type: 'system', subtype: 'task_notification', uuid: 'bg-notification',
            task_id: 'job', run_id: 'run-1', status: 'completed' });
        client.sendClaudeSessionMessage({ type: 'assistant', uuid: 'ask-after-completion', message: { content: [
            { type: 'tool_use', id: 'ask-completion', name: 'AskUserQuestion', input: { questions: [] } },
        ] } });
        const state = (client as unknown as { claudeSessionProtocolState: ClaudeSessionProtocolState }).claudeSessionProtocolState;
        expect([...state.backgroundCompletions!.entries.values()]).toEqual([
            expect.objectContaining({ phase: 'observed', turn: state.currentTurnId }),
        ]);
        client.closeOpenAskUserQuestionsAsCancelled();
        expect(state.currentTurnId).toBeNull();
        expect([...state.backgroundCompletions!.entries.values()]).toEqual([
            expect.objectContaining({ phase: 'settled' }),
        ]);
        expect([...state.backgroundCompletions!.entries.values()][0]).not.toHaveProperty('turn');
        await client.close();
    });

    it('persists pending AskUserQuestion as cancelled before shutdown', async () => {
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosPost.mockResolvedValue({
            data: {
                messages: [{ id: 'msg-1', seq: 1, localId: 'local-1', createdAt: 1, updatedAt: 1 }]
            }
        });

        client.sendSessionProtocolMessage({
            id: 'env-ask-start-1',
            time: 1005,
            role: 'agent',
            turn: 'turn-1',
            ev: {
                t: 'tool-call-start',
                call: 'ask-1',
                name: 'AskUserQuestion',
                title: 'AskUserQuestion',
                description: 'Ask the user',
                args: {
                    questions: [
                        {
                            header: '우선순위',
                            question: '무엇을 먼저 할까요?',
                            options: [{ label: '버그 수정' }],
                        },
                    ],
                }
            }
        });

        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });
        mockAxiosPost.mockClear();

        client.closeOpenAskUserQuestionsAsCancelled();
        await waitForCheck(() => {
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        });

        const payload = mockAxiosPost.mock.calls[0][1];
        const decryptedMessages = payload.messages.map((message: { content: string }) => (
            decrypt(
                session.encryptionKey,
                session.encryptionVariant,
                decodeBase64(message.content)
            )
        ));

        expect(decryptedMessages).toEqual([
            expect.objectContaining({
                role: 'session',
                content: expect.objectContaining({
                    role: 'agent',
                    turn: 'turn-1',
                    ev: { t: 'tool-call-end', call: 'ask-1' }
                })
            }),
            expect.objectContaining({
                role: 'session',
                content: expect.objectContaining({
                    role: 'agent',
                    turn: 'turn-1',
                    ev: { t: 'turn-end', status: 'cancelled' }
                })
            })
        ]);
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
        expect(onUserMessage).toHaveBeenCalledWith({
            ...userMessage,
            serverMessageId: 'msg-1',
            serverSeq: 1,
        });
        expect((client as any).lastSeq).toBe(1);
    });

    it.each([false, true])('adds scheduled-run context only to provider input, including buffered delivery (%s)', async buffered => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        if (!buffered) client.onUserMessage(onUserMessage);
        const original = { role: 'user', content: { type: 'text', text: '1시간마다 철학적인 문구 하나씩 해줘' }, localKey: 'happy-automation:run-1', meta: { sentFrom: 'automation' } };
        mockAxiosGet.mockResolvedValueOnce({ data: { messages: [{ id: 'scheduled-message', seq: 1, content: { t: 'encrypted', c: encryptContent(session, original) } }], hasMore: false } });
        await (client as any).fetchMessages();
        if (buffered) client.onUserMessage(onUserMessage);
        const delivered = onUserMessage.mock.calls[0][0];
        expect(delivered.content.text).toContain('already-registered scheduled task');
        expect(delivered.content.text).toContain('Do not create, register, or resume a schedule');
        expect(delivered.content.text).toContain('current occurrence');
        expect(delivered.content.text.endsWith(original.content.text)).toBe(true);
        // Saycode specs/scheduled-missed-run-policy R1·R2: the run time reaches the model, never the stored message.
        const machineZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        expect(delivered.content.text).toMatch(new RegExp(`\\n\\[CURRENT RUN TIME: \\w+day, \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} \\(${machineZone}, UTC[+-]\\d{2}:\\d{2}\\)\\]\\nOriginal task:\\n`));
        expect(original.content.text).toBe('1시간마다 철학적인 문구 하나씩 해줘');
        expect(mockAxiosPost).not.toHaveBeenCalled();
        expect(mockAxiosPut).not.toHaveBeenCalled();
        expect(delivered).toMatchObject({ serverMessageId: 'scheduled-message', localKey: original.localKey, meta: original.meta });
        (client as any).routeIncomingMessage({ ...original, localKey: 'manual-message', meta: { sentFrom: 'web' } });
        expect(onUserMessage.mock.calls[1][0].content.text).toBe(original.content.text);
        (client as any).routeIncomingMessage({ ...original, localKey: 'manual-message' });
        expect(onUserMessage.mock.calls[2][0].content.text).toBe(original.content.text);
    });

    // Saycode specs/_archive/automation-result-delivery D1
    it('reports the turn that answered a scheduled prompt to the daemon, with its final answer only', () => {
        const client = new ApiSessionClient('fake-token', session);
        client.onUserMessage(vi.fn());
        mockNotifyDaemonAutomationTurnResult.mockClear();
        (client as any).routeIncomingMessage({ role: 'user', content: { type: 'text', text: 'Report' }, localKey: 'happy-automation:run-7', meta: { sentFrom: 'automation' } });
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-start' }, { turn: 'turn-1' }));
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'text', text: 'Let me check the tracker…' }, { turn: 'turn-1' }));
        client.sendFinalAnswerForChannelTurn('Two new issues.');
        expect(mockNotifyDaemonAutomationTurnResult).not.toHaveBeenCalled();
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-end', status: 'completed' }, { turn: 'turn-1' }));
        expect(mockNotifyDaemonAutomationTurnResult).toHaveBeenCalledExactlyOnceWith('test-session-id', {
            runId: 'run-7', status: 'completed', finalAnswer: 'Two new issues.', silent: false,
        });

        // An ordinary turn reports nothing.
        (client as any).routeIncomingMessage({ role: 'user', content: { type: 'text', text: 'hi' }, localKey: 'happy-automation:run-8', meta: { sentFrom: 'web' } });
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-start' }, { turn: 'turn-2' }));
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-end', status: 'completed' }, { turn: 'turn-2' }));
        expect(mockNotifyDaemonAutomationTurnResult).toHaveBeenCalledTimes(1);
    });

    // Saycode specs/scheduled-usage-limit-hold R1
    it('tells the daemon when the machine login ran out and when it answers again, but not for a token of its own', () => {
        const end = (client: ApiSessionClient, turn: string, ev: Record<string, unknown>, subagent?: string) => client.sendSessionProtocolMessage(
            createEnvelope('agent', { t: 'turn-end', ...ev } as never, { turn, ...(subagent ? { subagent } : {}) }));
        const limit = { status: 'failed', failureReason: 'usage_limit', resetsAt: 1_800_000_000 };
        for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN']) vi.stubEnv(key, '');
        try {
            const client = new ApiSessionClient('fake-token', session);
            mockNotifyDaemonUsageLimit.mockClear();
            end(client, 'turn-1', limit);
            end(client, 'turn-2', { status: 'failed', failureReason: 'usage_limit' });
            end(client, 'turn-3', { status: 'failed' });
            end(client, 'turn-4', { status: 'completed' });
            end(client, 'turn-5', { status: 'completed' });
            expect(mockNotifyDaemonUsageLimit.mock.calls).toEqual([['test-session-id', 1_800_000_000], ['test-session-id', null]]);

            vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'organization-token');
            end(client, 'turn-6', limit);
            expect(mockNotifyDaemonUsageLimit).toHaveBeenCalledTimes(2);

            // Moved to an organization account after the limit: the conversation answers again, so nothing is held.
            vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', '');
            end(client, 'turn-7', limit);
            vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'organization-token');
            end(client, 'turn-8', { status: 'completed' });
            expect(mockNotifyDaemonUsageLimit).toHaveBeenLastCalledWith('test-session-id', null);

            // A later failure of another kind is not the limit's, so its alert must not name the limit.
            vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', '');
            end(client, 'turn-9', limit);
            end(client, 'turn-10', { status: 'failed', failureReason: 'provider_unavailable' });
            expect(mockNotifyDaemonUsageLimit).toHaveBeenLastCalledWith('test-session-id', null);
        } finally { vi.unstubAllEnvs(); }
    });

    it('waits for the automatic retry of a temporary API failure before reporting a scheduled turn', async () => {
        const client = new ApiSessionClient('fake-token', session);
        client.onUserMessage(vi.fn());
        mockNotifyDaemonAutomationTurnResult.mockClear();
        (client as any).routeIncomingMessage({ role: 'user', content: { type: 'text', text: 'Report' }, localKey: 'happy-automation:run-9', meta: { sentFrom: 'automation' } });
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-start' }, { turn: 'turn-1' }));
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-end', status: 'failed' }, { turn: 'turn-1' }));
        client.setTransientRetryPending(true);
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(mockNotifyDaemonAutomationTurnResult).not.toHaveBeenCalled();

        client.setTransientRetryPending(false);
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-start' }, { turn: 'turn-2' }));
        client.sendFinalAnswerForChannelTurn('Recovered.');
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-end', status: 'completed' }, { turn: 'turn-2' }));
        expect(mockNotifyDaemonAutomationTurnResult).toHaveBeenCalledExactlyOnceWith('test-session-id', {
            runId: 'run-9', status: 'completed', finalAnswer: 'Recovered.', silent: false,
        });

        // Without a retry the failure is reported once the launcher had its say.
        (client as any).routeIncomingMessage({ role: 'user', content: { type: 'text', text: 'Report' }, localKey: 'happy-automation:run-10', meta: { sentFrom: 'automation' } });
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-start' }, { turn: 'turn-3' }));
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-end', status: 'failed' }, { turn: 'turn-3' }));
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(mockNotifyDaemonAutomationTurnResult).toHaveBeenLastCalledWith('test-session-id', {
            runId: 'run-10', status: 'failed', finalAnswer: null, silent: false,
        });
    });

    it('settles a carried scheduled failure when its automatic retry is dropped without running', async () => {
        const client = new ApiSessionClient('fake-token', session);
        client.onUserMessage(vi.fn());
        mockNotifyDaemonAutomationTurnResult.mockClear();
        (client as any).routeIncomingMessage({ role: 'user', content: { type: 'text', text: 'Report' }, localKey: 'happy-automation:run-11', meta: { sentFrom: 'automation' } });
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-start' }, { turn: 'turn-1' }));
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-end', status: 'failed' }, { turn: 'turn-1' }));
        client.setTransientRetryPending(true);
        await new Promise((resolve) => setTimeout(resolve, 5));
        // The retry ran: the carried run waits for its turn.
        client.setTransientRetryPending(false);
        client.noteTransientRetryDispatched();
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(mockNotifyDaemonAutomationTurnResult).not.toHaveBeenCalled();
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-start' }, { turn: 'turn-2' }));
        client.sendSessionProtocolMessage(createEnvelope('agent', { t: 'turn-end', status: 'failed' }, { turn: 'turn-2' }));
        client.setTransientRetryPending(true);
        await new Promise((resolve) => setTimeout(resolve, 5));
        // Stopped or gave up: nothing runs, so the run is the failure it was.
        client.setTransientRetryPending(false);
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(mockNotifyDaemonAutomationTurnResult).toHaveBeenCalledExactlyOnceWith('test-session-id', {
            runId: 'run-11', status: 'failed', finalAnswer: null, silent: false,
        });
    });

    it('preserves effort in user message metadata after schema parsing', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);

        const userMessage = {
            role: 'user',
            content: {
                type: 'text',
                text: 'from fetch'
            },
            meta: {
                model: 'gpt-5.4',
                effort: 'low'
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

        expect(onUserMessage).toHaveBeenCalledWith({ ...userMessage, serverMessageId: 'msg-1', serverSeq: 1 });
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
        expect(onUserMessage).toHaveBeenCalledWith({ ...userMessage, serverMessageId: 'msg-1', serverSeq: 1 });
        expect(onMessage).toHaveBeenCalledTimes(1);
        expect(onMessage).toHaveBeenCalledWith(agentMessage);
    });

    it('routes file events without logging sensitive names or refs', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onFileEvent = vi.fn();
        const sensitiveName = 'https://upload.example.test/image.png?token=secret';
        const sensitiveRef = 'sessions/test-session-id/attachments/secret-ref.enc?signature=secret';
        client.onFileEvent(onFileEvent);

        const fileMessage = {
            role: 'session',
            content: {
                type: 'session',
                data: {
                    id: 'file-event-1',
                    time: 1000,
                    role: 'user',
                    ev: {
                        t: 'file',
                        ref: sensitiveRef,
                        name: sensitiveName,
                        size: 42,
                        mimeType: 'image/png',
                    }
                }
            }
        };

        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [
                    {
                        id: 'msg-1',
                        seq: 1,
                        content: { t: 'encrypted', c: encryptContent(session, fileMessage) },
                        localId: null,
                        createdAt: 1000,
                        updatedAt: 1000
                    }
                ],
                hasMore: false
            }
        });

        await (client as any).fetchMessages();

        expect(onFileEvent).toHaveBeenCalledWith(fileMessage);
        const debugOutput = JSON.stringify(vi.mocked(logger.debug).mock.calls);
        expect(debugOutput).not.toContain(sensitiveName);
        expect(debugOutput).not.toContain(sensitiveRef);
        expect(debugOutput).not.toContain('signature=secret');
    });

    it('applies file event socket updates directly without logging sensitive names or refs', () => {
        const client = new ApiSessionClient('fake-token', session);
        const onFileEvent = vi.fn();
        const sensitiveName = 'https://upload.example.test/image.png?token=socket-secret';
        const sensitiveRef = 'sessions/test-session-id/attachments/socket-secret-ref.enc?signature=socket-secret';
        client.onFileEvent(onFileEvent);

        (client as any).lastSeq = 1;
        const fileMessage = {
            role: 'session',
            content: {
                type: 'session',
                data: {
                    id: 'file-event-2',
                    time: 1000,
                    role: 'user',
                    ev: {
                        t: 'file',
                        ref: sensitiveRef,
                        name: sensitiveName,
                        size: 64,
                        mimeType: 'image/png',
                    }
                }
            }
        };

        emitSocketEvent('update', createNewMessageUpdate(2, encryptContent(session, fileMessage)));

        expect(onFileEvent).toHaveBeenCalledWith(fileMessage);
        expect((client as any).lastSeq).toBe(2);
        const debugOutput = JSON.stringify([
            ...vi.mocked(logger.debug).mock.calls,
            ...vi.mocked(logger.debugLargeJson).mock.calls,
        ]);
        expect(debugOutput).not.toContain(sensitiveName);
        expect(debugOutput).not.toContain(sensitiveRef);
        expect(debugOutput).not.toContain('socket-secret');
    });

    it('applies consecutive new-message updates directly (fast path)', () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);

        (client as any).lastSeq = 1;
        const userMessage = {
            role: 'user',
            content: { type: 'text', text: 'fast-path' },
            serverMessageId: 'forged-client-id',
        };

        emitSocketEvent('update', createNewMessageUpdate(2, encryptContent(session, userMessage)));

        expect(onUserMessage).toHaveBeenCalledTimes(1);
        expect(onUserMessage).toHaveBeenCalledWith({
            role: 'user',
            content: { type: 'text', text: 'fast-path' },
            serverMessageId: 'msg-2',
            serverSeq: 2,
        });
        expect((client as any).lastSeq).toBe(2);
        expect(mockAxiosGet).not.toHaveBeenCalled();
    });

    describe('on a work machine session credential', () => {
        // aplus specs/work-machine-migration plan 5.1: a frozen generation runs nothing. Its socket
        // can stay open after the freeze, so only the server's per-request read authorization decides.
        const bound = (permitTurn: () => Promise<void> = async () => {}) => {
            const credential = { token: 'wmx_session_for_tests', expiresAt: Date.now() + 300_000 };
            const client = new ApiSessionClient(credential.token, session);
            client.bindWorkMachineCredential({ sessionId: session.id, initial: credential, renew: async () => credential }, () => {}, permitTurn);
            const onUserMessage = vi.fn();
            client.onUserMessage(onUserMessage);
            (client as any).lastSeq = 1;
            return { client, onUserMessage };
        };
        const userMessage = { role: 'user', content: { type: 'text', text: 'sent while the generation is frozen' } };
        const sessionEvent = { role: 'agent', content: { type: 'event', id: 'event-2', data: { type: 'message', message: 'note' } } };
        const fileEvent = { role: 'session', content: { type: 'session', data: {
            id: 'file-event', time: 1000, role: 'user', ev: { t: 'file', ref: 'sessions/s/attachments/a.enc', name: 'a.png', size: 64, mimeType: 'image/png' },
        } } };
        /** The server's durable rows; each read returns those after the requested cursor. */
        const serveRows = (rows: Array<{ seq: number; body: unknown }>) => mockAxiosGet.mockImplementation(async (_url: string, config: { params: { after_seq: number } }) => ({
            data: { hasMore: false, messages: rows.filter(row => row.seq > config.params.after_seq).map(row => ({
                id: `msg-${row.seq}`, seq: row.seq, localId: null,
                content: { t: 'encrypted', c: encryptContent(session, row.body) }, createdAt: 1000, updatedAt: 1000,
            })) },
        }));

        // aplus specs/work-machine-migration plan 5.1: drain refuses new turns. A still-running
        // generation reads while draining, so a fetched user message must not start a turn here.
        it('leaves a fetched user message and its attachments on the server while the permit to start a turn is refused', async () => {
            const permitTurn = vi.fn<() => Promise<void>>()
                .mockRejectedValueOnce(new Error('Work machine session execution was not authorized'))
                .mockResolvedValue(undefined);
            const { client, onUserMessage } = bound(permitTurn);
            const onOtherMessage = vi.fn();
            const onFileEvent = vi.fn();
            client.on('message', onOtherMessage);
            client.onFileEvent(onFileEvent);
            serveRows([{ seq: 2, body: sessionEvent }, { seq: 3, body: fileEvent }, { seq: 4, body: userMessage }]);

            await (client as any).fetchMessages();

            expect(onOtherMessage).toHaveBeenCalledTimes(1);
            expect(onFileEvent).not.toHaveBeenCalled();
            expect(onUserMessage).not.toHaveBeenCalled();
            expect((client as any).lastSeq).toBe(2);

            await (client as any).fetchMessages();

            expect(permitTurn).toHaveBeenCalledTimes(2);
            expect(onFileEvent).toHaveBeenCalledTimes(1);
            expect(onUserMessage).toHaveBeenCalledTimes(1);
            expect(onUserMessage).toHaveBeenCalledWith(expect.objectContaining({ serverSeq: 4 }));
            expect(onOtherMessage).toHaveBeenCalledTimes(1);
            expect((client as any).lastSeq).toBe(4);
            await client.close();
        });

        it('keeps an attachment whose message has not arrived yet on the server, then delivers both', async () => {
            const permitTurn = vi.fn(async () => {});
            const { client, onUserMessage } = bound(permitTurn);
            const onFileEvent = vi.fn();
            client.onFileEvent(onFileEvent);
            serveRows([{ seq: 2, body: fileEvent }]);

            await (client as any).fetchMessages();

            expect(onFileEvent).not.toHaveBeenCalled();
            expect((client as any).lastSeq).toBe(1);

            serveRows([{ seq: 2, body: fileEvent }, { seq: 3, body: userMessage }]);
            await (client as any).fetchMessages();

            expect(onFileEvent).toHaveBeenCalledTimes(1);
            expect(onUserMessage).toHaveBeenCalledTimes(1);
            expect((client as any).lastSeq).toBe(3);
            await client.close();
        });

        it('asks for the permit for an attachment followed by other rows and keeps both on refusal', async () => {
            const permitTurn = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('Work machine session execution was not authorized'));
            const { client } = bound(permitTurn);
            const onOtherMessage = vi.fn();
            const onFileEvent = vi.fn();
            client.on('message', onOtherMessage);
            client.onFileEvent(onFileEvent);
            serveRows([{ seq: 2, body: fileEvent }, { seq: 3, body: sessionEvent }]);

            await (client as any).fetchMessages();

            expect(permitTurn).toHaveBeenCalledTimes(1);
            expect(onFileEvent).not.toHaveBeenCalled();
            expect(onOtherMessage).not.toHaveBeenCalled();
            expect((client as any).lastSeq).toBe(1);
            await client.close();
        });

        it('routes a fetched user message once the permit to start a turn is granted', async () => {
            const permitTurn = vi.fn(async () => {});
            const { client, onUserMessage } = bound(permitTurn);
            serveRows([{ seq: 2, body: userMessage }, { seq: 3, body: { ...userMessage, content: { type: 'text', text: 'second' } } }]);

            await (client as any).fetchMessages();

            expect(permitTurn).toHaveBeenCalledTimes(1);
            expect(onUserMessage).toHaveBeenCalledTimes(2);
            expect((client as any).lastSeq).toBe(3);
            await client.close();
        });

        it('does not ask for a turn permit for a fetched batch without user messages', async () => {
            const permitTurn = vi.fn(async () => {});
            const { client } = bound(permitTurn);
            const onOtherMessage = vi.fn();
            client.on('message', onOtherMessage);
            serveRows([{ seq: 2, body: sessionEvent }]);

            await (client as any).fetchMessages();

            expect(permitTurn).not.toHaveBeenCalled();
            expect(onOtherMessage).toHaveBeenCalledTimes(1);
            expect((client as any).lastSeq).toBe(2);
            await client.close();
        });

        it('routes a fetched user message on an unprotected session without a turn permit', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const onUserMessage = vi.fn();
            client.onUserMessage(onUserMessage);
            (client as any).lastSeq = 1;
            serveRows([{ seq: 2, body: userMessage }]);

            await (client as any).fetchMessages();

            expect(onUserMessage).toHaveBeenCalledTimes(1);
            expect((client as any).lastSeq).toBe(2);
            expect(mockAxiosPost).not.toHaveBeenCalledWith(expect.stringContaining('work-machine-permit'), expect.anything(), expect.anything());
            await client.close();
        });

        it('does not take input from a socket push the server would no longer let it read', async () => {
            const { client, onUserMessage } = bound();
            mockAxiosGet.mockRejectedValue(Object.assign(new Error('Request failed with status code 403'), { response: { status: 403 } }));

            emitSocketEvent('update', createNewMessageUpdate(2, encryptContent(session, userMessage)));
            await waitForCheck(() => expect(mockAxiosGet).toHaveBeenCalled());

            expect(onUserMessage).not.toHaveBeenCalled();
            expect((client as any).lastSeq).toBe(1);
            await client.close();
        });

        describe('stop record', () => {
            // aplus specs/work-machine-migration requirement 6: the export signs what the session
            // process itself recorded at exit, never the daemon's last (30 s throttled) cursor.
            let home: string;
            beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'wm-session-stop-')); });
            afterEach(async () => { await rm(home, { recursive: true, force: true }); });

            /** A protected client whose user messages go into a real loop queue. */
            let signalListeners: Function[];
            beforeEach(() => { signalListeners = process.listeners('SIGTERM'); });
            const protectedLoop = (stopRecord: string, expiresIn = 300_000, renew?: () => Promise<{ token: string; expiresAt: number }>) => {
                const credential = { token: 'wmx_session_for_tests', expiresAt: Date.now() + expiresIn };
                const client = new ApiSessionClient(credential.token, session);
                client.bindWorkMachineCredential({ sessionId: session.id, initial: credential, renew: renew ?? (async () => credential), stopRecord },
                    () => {}, async () => {});
                const queue = new MessageQueue2<string>(mode => mode);
                client.configureInputQueue(queue, 'remote', false);
                client.onUserMessage(message => queue.push(message.content.text, 'default', undefined, undefined, undefined, undefined, client.queueInput(message)));
                (client as any).lastSeq = 10;
                return { client, queue };
            };
            const text = (value: string) => ({ role: 'user', content: { type: 'text', text: value } });
            const readStop = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

            it('records the cursor of a message a finished turn ran after the last throttled daemon write', async () => {
                const stopRecord = join(home, 'work-machine-sessions', `${session.id}.json`);
                const { client, queue } = protectedLoop(stopRecord);
                serveRows([{ seq: 11, body: text('first') }, { seq: 12, body: text('second') }]);
                await (client as any).fetchMessages();
                await queue.waitForMessagesAndGetAsString();
                client.keepAlive(true, 'remote');
                client.keepAlive(false, 'remote');

                await client.close();

                expect(await readStop(stopRecord)).toEqual(expect.objectContaining({
                    sessionId: session.id, cleanStop: true, lastProcessedSeq: 12, turnInFlight: false, inputSkipped: false,
                }));
            });

            it('lowers the cursor below a message queued behind the running turn and records the turn in flight', async () => {
                const stopRecord = join(home, 'work-machine-sessions', `${session.id}.json`);
                const { client, queue } = protectedLoop(stopRecord);
                serveRows([{ seq: 11, body: text('running') }]);
                await (client as any).fetchMessages();
                await queue.waitForMessagesAndGetAsString();
                client.keepAlive(true, 'remote');
                serveRows([{ seq: 11, body: text('running') }, { seq: 12, body: text('waiting') }]);
                await (client as any).fetchMessages();

                await client.close();

                expect(await readStop(stopRecord)).toEqual(expect.objectContaining({ lastProcessedSeq: 11, turnInFlight: true }));
            });

            it('records a turn that was running when the process was told to stop, even if it ended before exit', async () => {
                const stopRecord = join(home, 'work-machine-sessions', `${session.id}.json`);
                const { client, queue } = protectedLoop(stopRecord);
                serveRows([{ seq: 11, body: text('running') }]);
                await (client as any).fetchMessages();
                await queue.waitForMessagesAndGetAsString();
                client.keepAlive(true, 'remote');
                // The runner's own handler (runClaude/runCodex) is there in production; it aborts the turn on the way out.
                const runnerHandler = () => client.keepAlive(false, 'remote');
                process.on('SIGTERM', runnerHandler);
                try {
                    for (const listener of process.listeners('SIGTERM').filter(listener => !signalListeners.includes(listener))) {
                        (listener as (signal: NodeJS.Signals) => void)('SIGTERM');
                    }
                } finally {
                    process.off('SIGTERM', runnerHandler);
                }
                await client.close();

                expect(await readStop(stopRecord)).toEqual(expect.objectContaining({ lastProcessedSeq: 11, turnInFlight: true }));
                expect(process.listeners('SIGTERM')).toEqual(signalListeners);
            });

            it('records the turn a revoked (frozen) credential stopped', async () => {
                const stopRecord = join(home, 'work-machine-sessions', `${session.id}.json`);
                let revoke: (() => void) | undefined;
                // Expiring within the refresh margin: the renewal starts at once and waits for the server.
                const { client, queue } = protectedLoop(stopRecord, 60_000,
                    () => new Promise((_, reject) => { revoke = () => reject(new WorkMachineRenewalError(true)); }));
                serveRows([{ seq: 11, body: text('running') }]);
                await (client as any).fetchMessages();
                await queue.waitForMessagesAndGetAsString();
                client.keepAlive(true, 'remote');
                await waitForCheck(() => expect(revoke).toBeDefined());
                revoke!();
                await waitForCheck(() => expect((client as any).shutdownReceiveSeq).toBe(11));
                client.keepAlive(false, 'remote');
                await client.close();

                expect(await readStop(stopRecord)).toEqual(expect.objectContaining({ lastProcessedSeq: 11, turnInFlight: true }));
            });

            it('removes the previous process record when it binds', async () => {
                const stopRecord = join(home, 'work-machine-sessions', `${session.id}.json`);
                await mkdir(join(home, 'work-machine-sessions'), { recursive: true });
                await writeFile(stopRecord, '{}');
                const { client } = protectedLoop(stopRecord);

                await expect(readFile(stopRecord)).rejects.toMatchObject({ code: 'ENOENT' });
                await client.close();
            });
        });

        it('delivers a pushed message once the authorized read returns it', async () => {
            const { client, onUserMessage } = bound();
            mockAxiosGet.mockResolvedValue({ data: { hasMore: false, messages: [{ id: 'msg-2', seq: 2, localId: null,
                content: { t: 'encrypted', c: encryptContent(session, userMessage) }, createdAt: 1000, updatedAt: 1000 }] } });

            emitSocketEvent('update', createNewMessageUpdate(2, encryptContent(session, userMessage)));
            await waitForCheck(() => expect(onUserMessage).toHaveBeenCalledTimes(1));

            expect((client as any).lastSeq).toBe(2);
            await client.close();
        });
    });

    it('routes a message once when polling and the socket deliver the same seq concurrently', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);

        const userMessage = {
            role: 'user',
            content: { type: 'text', text: 'one durable message' }
        };
        let resolveFetch!: (value: unknown) => void;
        mockAxiosGet.mockImplementationOnce(() => new Promise((resolve) => {
            resolveFetch = resolve;
        }));

        const fetchPromise = (client as any).fetchMessages();
        await waitForCheck(() => {
            expect(mockAxiosGet).toHaveBeenCalledTimes(1);
        });

        emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, userMessage)));
        expect(onUserMessage).toHaveBeenCalledTimes(1);

        resolveFetch({
            data: {
                messages: [
                    {
                        id: 'msg-1',
                        seq: 1,
                        content: { t: 'encrypted', c: encryptContent(session, userMessage) },
                        localId: null,
                        createdAt: 1000,
                        updatedAt: 1000
                    }
                ],
                hasMore: false
            }
        });
        await fetchPromise;

        expect(onUserMessage).toHaveBeenCalledTimes(1);
        expect(onUserMessage).toHaveBeenCalledWith({
            ...userMessage,
            serverMessageId: 'msg-1',
            serverSeq: 1,
        });
        expect((client as any).lastSeq).toBe(1);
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

    describe('shutdown inbound admission', () => {
        const user = { role: 'user', content: { type: 'text', text: 'durable next input' } };
        const tracked = () => new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });

        it('freezes live input before routing and stops catch-up without closing the transport', async () => {
            const client = tracked(); const received = vi.fn(); client.onUserMessage(received);
            try {
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
                emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, user)));
                await (client as any).fetchMessages();
                (client as any).startReceivePolling();
                expect(received).not.toHaveBeenCalled();
                expect((client as any).lastSeq).toBe(0);
                expect((client as any).receivePollInterval).toBeNull();
                expect(mockAxiosGet).not.toHaveBeenCalled();
                expect(mockSocket.close).not.toHaveBeenCalled();
            } finally { await client.close(); }
        });

        it('does not apply a catch-up response started before the freeze', async () => {
            const client = tracked(); const received = vi.fn(); client.onUserMessage(received);
            let release!: (value: unknown) => void;
            mockAxiosGet.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
            const pending = (client as any).fetchMessages();
            try {
                await waitForCheck(() => expect(release).toBeTypeOf('function'));
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
                release({ data: { messages: [{ seq: 1, content: { t: 'encrypted', c: encryptContent(session, user) } }], hasMore: true } });
                await pending;
                expect(received).not.toHaveBeenCalled();
                expect((client as any).lastSeq).toBe(0);
                expect(mockAxiosGet).toHaveBeenCalledOnce();
            } finally { await client.close(); }
        });

        it.each([undefined, 0])('preserves the frozen resume boundary and earlier cap %s while output ACKs continue', async cap => {
            const client = tracked(); client.onUserMessage(() => {});
            emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, user)));
            if (cap !== undefined) client.capRuntimeProcessedSeq(cap);
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'stored', seq: 90, localId: m.localId })) } }));
            try {
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
                client.sendClaudeSessionMessage(buildInitialPromptUserRecord('last output', 'sess-1'), 'output');
                await expect(client.flushForShutdown(1000)).resolves.toMatchObject({ stored: true });
                client.capRuntimeProcessedSeq(90);
                mockNotifyDaemonSessionRuntime.mockClear();
                client.keepAlive(true, 'remote');
                expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalledWith('test-session-id', expect.objectContaining({ lastProcessedSeq: cap ?? 1 }));
            } finally { await client.close(); }
        });

        it('refuses freeze with undelivered input and inside a delivery callback without losing that input', async () => {
            const client = tracked();
            try {
                emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, user)));
                expect(client.freezeInboundMessagesForShutdown()).toBe(false);
                const received = vi.fn(() => { expect(client.freezeInboundMessagesForShutdown()).toBe(false); });
                client.onUserMessage(received);
                expect(received).toHaveBeenCalledOnce();
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
            } finally { await client.close(); }
        });

        it('reports the pinned cursor immediately instead of waiting for a keepAlive', async () => {
            const client = tracked(); client.onUserMessage(() => {});
            try {
                emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, user)));
                mockNotifyDaemonSessionRuntime.mockClear();
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
                expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith('test-session-id', expect.objectContaining({ lastProcessedSeq: 1 }));
            } finally { await client.close(); }
        });

        it('does not treat echoed own user-text or file envelopes as incoming input', async () => {
            const client = tracked(); const received = vi.fn(), files = vi.fn();
            client.onUserMessage(received); client.onFileEvent(files); let nextSeq = 1;
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { content: string; localId: string }) => {
                const seq = nextSeq++;
                emitSocketEvent('update', createNewMessageUpdate(seq, m.content));
                return { id: 'own-' + seq, seq, localId: m.localId };
            }) } }));
            try {
                client.sendSessionProtocolMessage({ id: 'echo-text', time: 1, role: 'user', ev: { t: 'text', text: 'own steer echo' } });
                client.sendSessionProtocolMessage({ id: 'echo-file', time: 1, role: 'user', ev: { t: 'file', ref: 'own-file', name: 'own.png', size: 1 } });
                await expect(client.flushForShutdown(1000)).resolves.toMatchObject({ stored: true });
                expect(received).not.toHaveBeenCalled(); expect(files).not.toHaveBeenCalled();
                expect((client as any).lastSeq).toBe(2);
            } finally { await client.close(); }
        });

        it('does not let an outgoing ACK skip unseen input before the freeze', async () => {
            const client = tracked(); client.onUserMessage(() => {});
            emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, user)));
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'stored', seq: 9, localId: m.localId })) } }));
            try {
                client.sendClaudeSessionMessage(buildInitialPromptUserRecord('output', 'sess-1'), 'output');
                await client.waitForStorageCapacity();
                await waitForCheck(() => expect((client as any).pendingOutbox).toHaveLength(0));
                expect((client as any).lastSeq).toBe(1);
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
                mockNotifyDaemonSessionRuntime.mockClear(); client.keepAlive(true, 'remote');
                expect(mockNotifyDaemonSessionRuntime).toHaveBeenCalledWith('test-session-id', expect.objectContaining({ lastProcessedSeq: 1 }));
            } finally { await client.close(); }
        });

        it('advances only contiguous own ACKs before freeze, keeping the next input on the live path', async () => {
            const client = tracked(); const received = vi.fn(); client.onUserMessage(received); let seq = 1;
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'stored', seq, localId: m.localId })) } }));
            try {
                client.sendCodexMessage({ type: 'message', text: 'owned output' });
                await waitForCheck(() => expect((client as any).pendingOutbox).toHaveLength(0));
                expect((client as any).lastSeq).toBe(1);
                emitSocketEvent('update', createNewMessageUpdate(2, encryptContent(session, user)));
                expect(received).toHaveBeenCalledOnce(); expect(mockAxiosGet).not.toHaveBeenCalled();
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
                seq = 3; client.sendCodexMessage({ type: 'message', text: 'final output' });
                await expect(client.flushForShutdown(1000)).resolves.toMatchObject({ stored: true });
                expect((client as any).lastSeq).toBe(2);
            } finally { await client.close(); }
        });

        it('refuses unclaimed attachments and leaves their contents available to the admitted message', async () => {
            const client = tracked(); const attachment = { data: new Uint8Array([1]), mimeType: 'image/png', name: 'input.png' };
            try {
                client.trackAttachmentDownload(Promise.resolve(attachment));
                expect(client.canFreezeInboundMessagesForShutdown()).toBe(false);
                expect(client.freezeInboundMessagesForShutdown()).toBe(false);
                expect(await client.drainAttachmentsForUserMessage()).toEqual([attachment]);
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
            } finally { await client.close(); }
        });

        it('does not deliver files or generic messages after freeze and keeps metadata updates alive', async () => {
            const client = tracked(); const files = vi.fn(), messages = vi.fn();
            client.onFileEvent(files); client.on('message', messages);
            try {
                expect(client.freezeInboundMessagesForShutdown()).toBe(true);
                emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, {
                    role: 'session', content: { type: 'session', data: { id: 'file-1', time: 1, role: 'user',
                        ev: { t: 'file', ref: 'fixture', name: 'input.png', size: 1 } } },
                })));
                emitSocketEvent('update', createNewMessageUpdate(2, encryptContent(session, { role: 'agent', content: { type: 'text', text: 'event' } })));
                emitSocketEvent('update', { body: { t: 'update-session', metadata: { version: 1, value: encryptContent(session, { ...session.metadata, name: 'updated' }) } } });
                expect(files).not.toHaveBeenCalled(); expect(messages).not.toHaveBeenCalled();
                expect((client as any).pendingFileEvents).toHaveLength(0);
                expect(client.getMetadata()?.name).toBe('updated');
                expect((client as any).lastSeq).toBe(0);
            } finally { await client.close(); }
        });

        it('leaves ordinary sessions unchanged when tracking is not enabled', async () => {
            const client = new ApiSessionClient('fake-token', session); const received = vi.fn(); client.onUserMessage(received);
            try {
                expect(client.freezeInboundMessagesForShutdown()).toBe(false);
                emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, user)));
                expect(received).toHaveBeenCalledOnce();
            } finally { await client.close(); }
        });
    });

    it('applies first live new-message update directly when lastSeq is 0', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [],
                hasMore: false
            }
        });

        const firstMessage = {
            role: 'user',
            content: { type: 'text', text: 'first' }
        };

        try {
            emitSocketEvent('update', createNewMessageUpdate(1, encryptContent(session, firstMessage)));

            expect(onUserMessage).toHaveBeenCalledTimes(1);
            expect(onUserMessage).toHaveBeenCalledWith({ ...firstMessage, serverMessageId: 'msg-1', serverSeq: 1 });
            expect((client as any).lastSeq).toBe(1);
            expect(mockAxiosGet).not.toHaveBeenCalled();
        } finally {
            await client.close();
        }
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

    it('routes a live socket message whose seq was just skipped by reconnect catch-up', async () => {
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);
        (client as any).lastSeq = 1;

        const userMessage = {
            role: 'user',
            content: { type: 'text', text: 'race after reconnect' }
        };

        client.skipExistingMessages();
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [
                    {
                        id: 'msg-2',
                        seq: 2,
                        content: { t: 'encrypted', c: encryptContent(session, userMessage) },
                        localId: null,
                        createdAt: 1000,
                        updatedAt: 1000
                    }
                ],
                hasMore: false
            }
        });

        await (client as any).fetchMessages();

        expect(onUserMessage).not.toHaveBeenCalled();
        expect((client as any).lastSeq).toBe(2);

        emitSocketEvent('update', createNewMessageUpdate(2, encryptContent(session, userMessage)));

        expect(onUserMessage).toHaveBeenCalledTimes(1);
        expect(onUserMessage).toHaveBeenCalledWith({ ...userMessage, serverMessageId: 'msg-2', serverSeq: 2 });
        expect((client as any).lastSeq).toBe(2);
        expect(mockAxiosGet).toHaveBeenCalledTimes(1);
    });

    it('routes reconnect catch-up messages newer than the skip baseline', async () => {
        const client = new ApiSessionClient('fake-token', { ...session, seq: 1 });
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);

        const userMessage = {
            role: 'user',
            content: { type: 'text', text: 'resume-triggering message' }
        };

        client.skipExistingMessages(1);
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                messages: [
                    {
                        id: 'msg-2',
                        seq: 2,
                        content: { t: 'encrypted', c: encryptContent(session, userMessage) },
                        localId: null,
                        createdAt: 1000,
                        updatedAt: 1000
                    }
                ],
                hasMore: false
            }
        });

        await (client as any).fetchMessages();

        expect(mockAxiosGet.mock.calls[0][1].params.after_seq).toBe(1);
        expect(onUserMessage).toHaveBeenCalledTimes(1);
        expect(onUserMessage).toHaveBeenCalledWith({ ...userMessage, serverMessageId: 'msg-2', serverSeq: 2 });
        expect((client as any).lastSeq).toBe(2);
    });

    it('updates lastSeq after successful outbox flush and never moves it backward', async () => {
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
        expect((client as any).lastSeq).toBe(11);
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

    // Regression for the FORK BACKFILL corruption bug: enqueuing an entire
    // historical transcript (hundreds of messages) synchronously used to post
    // them newest-first once the backlog exceeded one batch, permanently
    // assigning the lowest server seq to the newest content. Every consumer
    // renders by seq, so that silently scrambled replayed history.
    it('flushes a backlog larger than one batch in enqueue (oldest-first) order', async () => {
        const client = new ApiSessionClient('fake-token', session);
        (client as any).lastSeq = 0;

        // The first enqueue synchronously kicks off flushOutbox, which awaits
        // this still-pending POST — mirroring a real axios call still in
        // flight while a synchronous loop keeps enqueueing behind it.
        let resolveFirstPost: (value: unknown) => void = () => {};
        const firstPostPromise = new Promise((resolve) => { resolveFirstPost = resolve; });
        mockAxiosPost.mockImplementationOnce(() => firstPostPromise);

        client.sendCodexMessage({ index: 0 });

        // Pile up a backlog bigger than MAX_OUTBOX_BATCH_SIZE (50) while the
        // first POST is still unresolved.
        for (let i = 1; i <= 60; i += 1) {
            client.sendCodexMessage({ index: i });
        }
        expect((client as any).pendingOutbox.length).toBe(61);

        resolveFirstPost({ data: { messages: [{ id: 'm0', seq: 1, localId: 'l0', createdAt: 0, updatedAt: 0 }] } });
        mockAxiosPost.mockResolvedValue({
            data: { messages: [{ id: 'batch', seq: 51, localId: 'lb', createdAt: 0, updatedAt: 0 }] }
        });

        await waitForCheck(() => {
            expect(mockAxiosPost.mock.calls.length).toBeGreaterThanOrEqual(2);
        });

        const secondBatch = mockAxiosPost.mock.calls[1][1].messages as Array<{ content: string }>;
        const decoded = decrypt(session.encryptionKey, session.encryptionVariant, decodeBase64(secondBatch[0].content)) as {
            content: { data: { index: number } }
        };
        expect(decoded.content.data.index).toBe(1);
    });

    it('triggers receive catch-up fetch on socket reconnect', async () => {
        new ApiSessionClient('fake-token', session);

        // The connect handler also captures the session-end event baseline,
        // so route the mock by URL instead of counting raw calls.
        mockAxiosGet.mockImplementation(async (url: unknown) => {
            if (String(url).includes('/events')) {
                return { data: { events: [], hasMore: false } };
            }
            return { data: { messages: [], hasMore: false } };
        });

        emitSocketEvent('connect');

        const messagesCalls = () => mockAxiosGet.mock.calls.filter((call) => String(call[0]).includes('/messages'));
        await waitForCheck(() => {
            expect(messagesCalls()).toHaveLength(1);
        });
        expect(messagesCalls()[0][1].params.after_seq).toBe(0);
    });

    describe('archived-while-disconnected recheck', () => {
        function mockEventsAndMessages(opts: {
            baselineSeq: number | null;
            recheckEvents: Array<{ seq: number }>;
        }) {
            mockAxiosGet.mockImplementation(async (url: unknown, config?: { params?: { order?: string } }) => {
                if (String(url).includes('/events')) {
                    if (config?.params?.order === 'desc') {
                        // Baseline capture on first connect
                        if (opts.baselineSeq === null) {
                            throw new Error('baseline fetch failed');
                        }
                        return {
                            data: {
                                events: opts.baselineSeq > 0
                                    ? [{ id: 'e-base', eventType: 'session-end', seq: opts.baselineSeq, content: '', createdAt: 1, updatedAt: 1 }]
                                    : [],
                                hasMore: false
                            }
                        };
                    }
                    // Recheck on reconnect (after_seq cursor)
                    return {
                        data: {
                            events: opts.recheckEvents.map((e, i) => ({
                                id: `e-${i}`, eventType: 'session-end', seq: e.seq, content: '', createdAt: 2, updatedAt: 2
                            })),
                            hasMore: false
                        }
                    };
                }
                return { data: { messages: [], hasMore: false } };
            });
        }

        function mockLookupActive(active: boolean) {
            mockAxiosPost.mockImplementation(async (url: unknown) => {
                if (String(url).includes('/lookup')) {
                    return { data: { sessions: [{ id: 'test-session-id', active }] } };
                }
                return { data: { messages: [] } };
            });
        }

        it('emits archived when a session-end appeared while disconnected and the session stayed inactive', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const onArchived = vi.fn();
            client.on('archived', onArchived);
            mockEventsAndMessages({ baselineSeq: 5, recheckEvents: [{ seq: 6 }] });
            mockLookupActive(false);

            emitSocketEvent('connect');
            await waitForCheck(() => {
                expect((client as any).sessionEndSeqBaseline).toBe(5);
            });

            emitSocketEvent('connect'); // reconnect
            await waitForCheck(() => {
                expect(onArchived).toHaveBeenCalledTimes(1);
            });
            await client.close();
        });

        it('does not emit when the session was revived (active again) and advances the baseline', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const onArchived = vi.fn();
            client.on('archived', onArchived);
            mockEventsAndMessages({ baselineSeq: 5, recheckEvents: [{ seq: 6 }] });
            mockLookupActive(true);

            emitSocketEvent('connect');
            await waitForCheck(() => {
                expect((client as any).sessionEndSeqBaseline).toBe(5);
            });

            emitSocketEvent('connect'); // reconnect
            await waitForCheck(() => {
                expect((client as any).sessionEndSeqBaseline).toBe(6);
            });
            expect(onArchived).not.toHaveBeenCalled();
            await client.close();
        });

        it('honors suppressNextArchiveSignal exactly once', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const onArchived = vi.fn();
            client.on('archived', onArchived);
            mockEventsAndMessages({ baselineSeq: 0, recheckEvents: [{ seq: 1 }] });
            mockLookupActive(false);
            client.suppressNextArchiveSignal();

            emitSocketEvent('connect');
            await waitForCheck(() => {
                expect((client as any).sessionEndSeqBaseline).toBe(0);
            });

            emitSocketEvent('connect'); // reconnect
            await waitForCheck(() => {
                expect((client as any).sessionEndSeqBaseline).toBe(1);
            });
            expect(onArchived).not.toHaveBeenCalled();
            expect((client as any).ignoreArchiveSignal).toBe(false);
            await client.close();
        });

        it('disables rechecks when the baseline fetch fails (fail-safe)', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const onArchived = vi.fn();
            client.on('archived', onArchived);
            mockEventsAndMessages({ baselineSeq: null, recheckEvents: [{ seq: 1 }] });
            mockLookupActive(false);

            emitSocketEvent('connect');
            emitSocketEvent('connect'); // reconnect — baseline is null, recheck skipped
            // Give the (skipped) recheck a tick to settle
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(onArchived).not.toHaveBeenCalled();
            expect((client as any).archiveRecheckPending).toBe(false);
            await client.close();
        });

        it('suppresses keepalives while a recheck is pending', async () => {
            const client = new ApiSessionClient('fake-token', session);
            (client as any).archiveRecheckPending = true;
            client.keepAlive(false, 'remote');
            expect(mockSocket.volatile.emit).not.toHaveBeenCalled();

            (client as any).archiveRecheckPending = false;
            client.keepAlive(false, 'remote');
            expect(mockSocket.volatile.emit).toHaveBeenCalledWith('session-alive', expect.objectContaining({ sid: 'test-session-id' }));
            await client.close();
        });
    });

    // 2026-07-23 운영 사고: 404 의 실제 원인이 세션 삭제가 아니라 계정/토큰
    // 불일치였음이 DB 로 확정됨. happy-server 는 두 경우를 같은 404 로
    // 반환하므로, sync 404 만으로는 archive 를 확정(stamp)할 수 없다.
    // archive 확정은 명시적 신호(archive ephemeral, durable session-end
    // recheck)에서만 이뤄져야 한다. 세션 종료 자체는 유지하되(죽은 sync 로
    // 프로세스를 살려두지 않음) 세션은 resumable 로 남긴다.
    describe('onSyncFatal', () => {
        function axios404(): Error {
            const err = new Error('Request failed with status code 404') as Error & {
                isAxiosError: boolean;
                response: { status: number };
            };
            err.isAxiosError = true;
            err.response = { status: 404 } as any;
            return err;
        }

        it('exits the session WITHOUT stamping archive on a sync 404 (could be account mismatch)', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const onArchived = vi.fn();
            client.on('archived', onArchived);
            (client as any).onSyncFatal('receive', axios404());
            expect(onArchived).toHaveBeenCalledTimes(1);
            expect(onArchived).toHaveBeenCalledWith({ stampArchive: false });
            await client.close();
        });

        it('exits without stamping archive on other non-retryable errors too (401 등 환경 문제)', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const onArchived = vi.fn();
            client.on('archived', onArchived);
            (client as any).onSyncFatal('send', new Error('Request failed with status code 401'));
            expect(onArchived).toHaveBeenCalledWith({ stampArchive: false });
            await client.close();
        });

        it('tears down only once when both sync directions fail', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const onArchived = vi.fn();
            client.on('archived', onArchived);
            (client as any).onSyncFatal('receive', axios404());
            (client as any).onSyncFatal('send', axios404());
            expect(onArchived).toHaveBeenCalledTimes(1);
            await client.close();
        });
    });

    it('caps steady idle gaps at thirty seconds and recovers a message saved just after a poll', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);
        const reads: number[] = [];
        let saved = false;
        const body = { role: 'user', content: { type: 'text', text: 'idle recovery' } };
        mockAxiosGet.mockImplementation(async (url: unknown) => {
            if (String(url).includes('/events')) return { data: { events: [], hasMore: false } };
            reads.push(Date.now());
            return { data: { messages: saved ? [{ id: 'idle-1', seq: 1,
                content: { t: 'encrypted', c: encryptContent(session, body) },
                localId: null, createdAt: 1000, updatedAt: 1000 }] : [], hasMore: false } };
        });
        emitSocketEvent('connect');
        await vi.advanceTimersByTimeAsync(305_000);
        expect(reads.slice(-4)).toEqual([215_000, 245_000, 275_000, 305_000]);
        saved = true;
        // Moving the wall clock backwards must not postpone the receive timer.
        vi.setSystemTime(-3_600_000);
        await vi.advanceTimersByTimeAsync(29_000);
        expect(onUserMessage).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(onUserMessage).toHaveBeenCalledExactlyOnceWith({ ...body, serverMessageId: 'idle-1', serverSeq: 1 });
        await client.close();
        const closedReads = reads.length;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(reads).toHaveLength(closedReads);
    });

    it('resets an idle receive cadence when a live socket message arrives', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        mockAxiosGet.mockImplementation(async (url: unknown) => String(url).includes('/events')
            ? { data: { events: [], hasMore: false } } : { data: { messages: [], hasMore: false } });
        const reads = () => mockAxiosGet.mock.calls.filter(call => String(call[0]).includes('/messages')).length;
        emitSocketEvent('connect');
        await vi.advanceTimersByTimeAsync(305_000);
        const before = reads();
        emitSocketEvent('update', { body: { t: 'new-message', message: {
            id: 'live-1', seq: 1, content: { t: 'encrypted', c: encryptContent(session, { role: 'user', content: { type: 'text', text: 'hello' } }) },
        } } });
        await vi.advanceTimersByTimeAsync(5_000);
        expect(reads()).toBe(before + 1);
        emitSocketEvent('disconnect', 'transport close');
        await vi.advanceTimersByTimeAsync(60_000);
        expect(reads()).toBe(before + 1);
        await client.close();
    });

    it('recovers a saved user message when the socket new-message update is missed', async () => {
        vi.useFakeTimers();
        const client = new ApiSessionClient('fake-token', session);
        const onUserMessage = vi.fn();
        client.onUserMessage(onUserMessage);

        const userMessage = {
            role: 'user',
            content: { type: 'text', text: 'missed socket update' }
        };

        // First messages fetch (connect catch-up) is empty; the poll then
        // recovers the saved message. Events calls (session-end baseline)
        // are routed separately so they don't consume messages responses.
        const messagesResponses = [
            { data: { messages: [], hasMore: false } },
            {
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
            }
        ];
        mockAxiosGet.mockImplementation(async (url: unknown) => {
            if (String(url).includes('/events')) {
                return { data: { events: [], hasMore: false } };
            }
            return messagesResponses.shift() ?? { data: { messages: [], hasMore: false } };
        });
        const messagesCalls = () => mockAxiosGet.mock.calls.filter((call) => String(call[0]).includes('/messages'));

        emitSocketEvent('connect');
        await waitForCheck(() => {
            expect(messagesCalls()).toHaveLength(1);
        });

        await vi.advanceTimersByTimeAsync(5000);

        await waitForCheck(() => {
            expect(messagesCalls()).toHaveLength(2);
            expect(onUserMessage).toHaveBeenCalledWith({ ...userMessage, serverMessageId: 'msg-1', serverSeq: 1 });
        });
        expect(messagesCalls()[1][1].params.after_seq).toBe(0);
        expect((client as any).lastSeq).toBe(1);
        await client.close();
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

    describe('shutdown storage acknowledgement', () => {
        const enqueue = (client: ApiSessionClient) => client.sendClaudeSessionMessage(buildInitialPromptUserRecord('final', 'sess-1'), 'output');
        it('keeps missing-ACK message bytes charged until explicit replay confirms storage', async () => {
            mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true, storageHighWaterBytes: 1 });
            enqueue(client);
            await waitForCheck(() => expect((client as any).pendingOutbox).toHaveLength(0));
            let admitted = false; const ready = client.waitForStorageCapacity().then(() => { admitted = true; });
            await Promise.resolve(); await Promise.resolve(); expect(admitted).toBe(false);
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'stored', seq: 1, localId: m.localId })) } }));
            await expect(client.flushForShutdown(1000)).resolves.toMatchObject({ stored: true });
            await ready; expect(admitted).toBe(true); await client.close();
        });
        it('retries missing ACKs automatically so capacity wait can recover', async () => {
            mockAxiosPost.mockResolvedValueOnce({ data: { messages: [] } });
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'stored', seq: 1, localId: m.localId })) } }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true, storageHighWaterBytes: 1 });
            try {
                enqueue(client);
                await waitForCheck(() => expect((client as any).unconfirmedOutbox).toHaveLength(1));
                await client.waitForStorageCapacity();
                expect(mockAxiosPost).toHaveBeenCalledTimes(2);
                expect(mockAxiosPost.mock.calls[1][1]).toEqual(mockAxiosPost.mock.calls[0][1]);
            } finally { await client.close(); }
        }, 4000);
        it('settles blocked output admission when the API closes', async () => {
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true, storageHighWaterWrites: 1 });
            mockAxiosPost.mockImplementation(() => new Promise(() => {})); enqueue(client);
            const ready = client.waitForStorageCapacity(); const rejected = expect(ready).rejects.toThrow(/closed/);
            await client.close(); await rejected;
        });
        it('holds storage capacity until the actual ACK and releases cancelled capacity waiters', async () => {
            const barrier = new SessionStorageBarrier();
            const confirmed = barrier.track(10);
            let admitted = false;
            const ready = barrier.waitForCapacity(10, 10).then(() => { admitted = true; });
            await Promise.resolve(); await Promise.resolve(); expect(admitted).toBe(false);
            const controller = new AbortController();
            const cancelled = barrier.waitForCapacity(10, 10, controller.signal);
            const rejected = expect(cancelled).rejects.toThrow(/abort/i);
            controller.abort(); await rejected;
            confirmed(true); await ready; expect(admitted).toBe(true);
        });
        it('keeps failed shutdown evidence without blocking capacity for later writes', async () => {
            const barrier = new SessionStorageBarrier();
            const confirmed = barrier.track();
            let admitted = false;
            const ready = barrier.waitForCapacity(100, 1).then(() => { admitted = true; });
            await Promise.resolve(); await Promise.resolve(); expect(admitted).toBe(false);
            confirmed(false); await ready;
            await expect(barrier.wait(100)).resolves.toEqual({ stored: false, reason: 'unconfirmed-write' });
        });
        it('does not overwrite a newer external state after an ambiguous lost ACK', async () => {
            mockSocket.emitWithAck.mockRejectedValueOnce(new Error('lost ACK'));
            mockSocket.emitWithAck.mockImplementation(async () => ({ result: 'version-mismatch', metadata: encryptContent(session, { ...session.metadata, codexThreadId: 'newer-external' }), version: session.metadataVersion + 2 }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            const update = vi.fn(metadata => ({ ...metadata, codexThreadId: 'older-intent' }));
            client.updateMetadata(update);
            await expect(client.flushForShutdown(1000)).resolves.toEqual({ stored: false, reason: 'unconfirmed-write' });
            expect(update).toHaveBeenCalledTimes(1);
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
            expect(client.getMetadata()?.codexThreadId).toBe('newer-external');
            await client.close();
        });
        it('records an invalid state transform permanently but lets later valid writes proceed', async () => {
            mockSocket.emitWithAck.mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => ({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            const invalid = vi.fn(() => { throw new Error('invalid local state'); });
            client.updateMetadata(invalid);
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'later-valid' }));
            await waitForCheck(() => expect(client.getMetadata()?.codexThreadId).toBe('later-valid'));
            expect(invalid).toHaveBeenCalledTimes(1);
            await expect(client.flushForShutdown(1000)).resolves.toEqual({ stored: false, reason: 'unconfirmed-write' });
            await client.close();
        });
        it('preserves the ordinary client hard-error attempt and warning behavior', async () => {
            const client = new ApiSessionClient('fake-token', session);
            client.updateMetadata(metadata => metadata);
            await new Promise(resolve => setTimeout(resolve, 10));
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(1);
            expect(logger.warn).not.toHaveBeenCalled();
            await client.close();
        });
        it('automatically retries normal state writes after a transient failure without requiring shutdown', async () => {
            vi.useFakeTimers();
            mockSocket.emitWithAck.mockRejectedValue(new Error('temporary transport outage'));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'live-recovered' }));
            await vi.advanceTimersByTimeAsync(1);
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(3);
            const sent = mockSocket.emitWithAck.mock.calls[0][1];
            expect(mockSocket.emitWithAck.mock.calls.every(([, data]: [string, { metadata: string; expectedVersion: number }]) => data.metadata === sent.metadata && data.expectedVersion === sent.expectedVersion)).toBe(true);
            mockSocket.emitWithAck.mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => ({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 }));
            await vi.advanceTimersByTimeAsync(1100);
            expect(client.getMetadata()?.codexThreadId).toBe('live-recovered');
            await client.close(); expect(vi.getTimerCount()).toBe(0);
        });
        it('recognizes a committed state write after its first ACK was lost without reapplying the handler', async () => {
            let committed: { metadata: string; expectedVersion: number };
            mockSocket.emitWithAck.mockImplementationOnce(async (_event: string, data: { metadata: string; expectedVersion: number }) => { committed = data; throw new Error('lost ACK'); });
            mockSocket.emitWithAck.mockImplementation(async () => ({ result: 'version-mismatch', metadata: committed.metadata, version: committed.expectedVersion + 1 }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            const update = vi.fn(metadata => ({ ...metadata, codexThreadId: 'stored-on-first-attempt' }));
            client.updateMetadata(update);
            await expect(client.flushForShutdown(1000)).resolves.toMatchObject({ stored: true });
            expect(update).toHaveBeenCalledTimes(1);
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);
            await client.close();
        });
        it('bounds repeated metadata version conflicts instead of entering legacy backoff', async () => {
            mockSocket.emitWithAck.mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => ({ result: 'version-mismatch', metadata: encryptContent(session, session.metadata), version: data.expectedVersion + 1 }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'bounded' }));
            await expect(client.flushForShutdown(1000)).resolves.toEqual({ stored: false, reason: 'unconfirmed-write' });
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(3);
            expect(mockSocket.timeout.mock.calls.every(([ms]: [number]) => ms > 0 && ms <= 1000)).toBe(true);
            mockSocket.emitWithAck.mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => ({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 }));
            await expect(client.flushForShutdown(1000)).resolves.toMatchObject({ stored: true });
            await client.close();
        });
        it('uses the remaining drain budget for state ACKs and stops attempts after timeout', async () => {
            vi.useFakeTimers();
            mockSocket.timeout.mockImplementation((ms: number) => ({ emitWithAck: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('ACK timeout')), ms)) }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateAgentState(state => ({ ...state, requests: {} }));
            const result = client.flushForShutdown(25);
            await vi.advanceTimersByTimeAsync(25);
            await expect(result).resolves.toEqual({ stored: false, reason: 'deadline' });
            await vi.advanceTimersByTimeAsync(1000);
            expect(mockSocket.timeout).toHaveBeenCalledTimes(1);
            expect(mockSocket.timeout.mock.calls[0][0]).toBeLessThanOrEqual(25);
            await client.close();
            expect(vi.getTimerCount()).toBe(0);
        });
        it('retains disconnected state writes for retry without buffering socket requests', async () => {
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            mockSocket.connected = false;
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'offline' }));
            await new Promise(resolve => setTimeout(resolve, 10));
            expect(mockSocket.emitWithAck).not.toHaveBeenCalled();
            mockSocket.connected = true;
            mockSocket.emitWithAck.mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => ({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 }));
            emitSocketEvent('connect');
            await waitForCheck(() => expect(client.getMetadata()?.codexThreadId).toBe('offline'));
            await client.close();
        });
        it('holds successor state changes behind a failed predecessor instead of applying them twice', async () => {
            const barrier = new SessionStorageBarrier();
            const writes = new SessionStateWrites(barrier, vi.fn());
            let available = false;
            const first = vi.fn(async () => available);
            const successor = vi.fn(async () => true);
            writes.enqueue(first);
            await waitForCheck(() => expect(first).toHaveBeenCalledTimes(3));
            writes.enqueue(successor);
            await new Promise(resolve => setTimeout(resolve, 20));
            expect(successor).not.toHaveBeenCalled();
            available = true; writes.retry(() => true);
            await expect(barrier.wait(1000)).resolves.toMatchObject({ stored: true });
            expect(successor).toHaveBeenCalledTimes(1);
        });
        it('does not apply a queued state write again after retry already processed it', async () => {
            const barrier = new SessionStorageBarrier();
            const writes = new SessionStateWrites(barrier, vi.fn());
            const apply = vi.fn(async () => true);
            writes.retry(() => true); writes.enqueue(apply);
            await expect(barrier.wait(1000)).resolves.toMatchObject({ stored: true });
            await new Promise(resolve => setTimeout(resolve, 20));
            expect(apply).toHaveBeenCalledTimes(1);
        });
        it('pauses newer messages after a missing ACK until explicit replay', async () => {
            mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            enqueue(client);
            await waitForCheck(() => expect((client as any).unconfirmedOutbox).toHaveLength(1));
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('newer', 'sess-1'), 'newer');
            await new Promise(resolve => setTimeout(resolve, 20));
            expect(mockAxiosPost).toHaveBeenCalledTimes(1);
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }, i: number) => ({ id: `stored-${i}`, seq: i + 1, localId: m.localId })) } }));
            await expect(client.flushForShutdown(1000)).resolves.toMatchObject({ stored: true });
            expect(mockAxiosPost.mock.calls[1][1].messages.map((m: { localId: string }) => m.localId)).toEqual(['output', 'newer']);
            await client.close();
        });
        it('waits for both final output and queued resume metadata ACK', async () => {
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }, i: number) => ({ id: `stored-${i}`, seq: i + 1, localId: m.localId })) } }));
            let acknowledge!: () => void;
            mockSocket.emitWithAck.mockImplementation((_event: string, data: { metadata: string; expectedVersion: number }) => new Promise(resolve => {
                acknowledge = () => resolve({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 });
            }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'resume-thread' }));enqueue(client);
            let settled = false;
            const result = client.flushForShutdown(1000).then(value => { settled = true; return value; });
            await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalled());
            expect(settled).toBe(false);acknowledge();
            await expect(result).resolves.toMatchObject({ stored: true });await client.close();
        });
        it('refuses a 2xx without all ACKs even after the outbox emptied', async () => {
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            mockAxiosPost.mockResolvedValue({ data: { messages: [] } });enqueue(client);
            await waitForCheck(() => expect((client as any).pendingOutbox).toHaveLength(0));
            await expect(client.flushForShutdown(100)).resolves.toEqual({ stored: false, reason: 'unconfirmed-write' });await client.close();
        });
        it.each(['error', 'wrong-content', 'stale-version'])('refuses metadata ACK %s', async outcome => {
            mockSocket.emitWithAck.mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => outcome === 'error'
                ? { result: 'error' } : { result: 'success', metadata: outcome === 'wrong-content' ? encryptContent(session, session.metadata) : data.metadata, version: outcome === 'stale-version' ? data.expectedVersion : data.expectedVersion + 1 });
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'must-persist' }));
            await expect(client.flushForShutdown(100)).resolves.toEqual({ stored: false, reason: 'unconfirmed-write' });await client.close();
        });
        it('preserves a timeout verdict after a late ACK and releases its timer', async () => {
            vi.useFakeTimers();let acknowledge!: () => void;
            mockSocket.emitWithAck.mockImplementation((_event: string, data: { metadata: string }) => new Promise(resolve => {
                acknowledge = () => resolve({ result: 'success', metadata: data.metadata, version: 1 });
            }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'late' }));
            const result = client.flushForShutdown(30);await vi.advanceTimersByTimeAsync(30);
            await expect(result).resolves.toEqual({ stored: false, reason: 'deadline' });
            acknowledge();await vi.advanceTimersByTimeAsync(0);
            await expect(result).resolves.toEqual({ stored: false, reason: 'deadline' });
            await expect(client.flushForShutdown(30)).resolves.toMatchObject({ stored: true });
            await client.close();expect(vi.getTimerCount()).toBe(0);
        });
        it.each(['disconnect', 'close', 'abort'])('settles an unfinished write on %s', async reason => {
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            mockAxiosPost.mockImplementation(() => new Promise(() => {}));enqueue(client);
            const cancellation = new AbortController();const result = client.flushForShutdown(10000, cancellation.signal);
            if (reason === 'disconnect') { mockSocket.connected = false; emitSocketEvent('disconnect', 'transport close'); }
            else if (reason === 'close') await client.close();else cancellation.abort();
            await expect(result).resolves.toEqual({ stored: false, reason: reason === 'disconnect' ? 'disconnected' : reason === 'close' ? 'closed' : 'aborted' });await client.close();
        });
        it('recovers from a transient metadata error without permanently poisoning shutdown', async () => {
            mockSocket.emitWithAck.mockResolvedValueOnce({ result: 'error' }).mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => ({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'recoverable' }));
            await expect(client.flushForShutdown(100)).resolves.toMatchObject({ stored: true });
            expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(2);await client.close();
        });
        it('preserves unconfirmed message bytes for an explicit shutdown retry', async () => {
            mockAxiosPost.mockResolvedValue({ data: { messages: [] } });
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });enqueue(client);
            await expect(client.flushForShutdown(100)).resolves.toEqual({ stored: false, reason: 'unconfirmed-write' });
            const first = mockAxiosPost.mock.calls[0][1].messages;
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }, i: number) => ({ id: `stored-${i}`, seq: i + 1, localId: m.localId })) } }));
            await expect(client.flushForShutdown(100)).resolves.toMatchObject({ stored: true });
            expect(mockAxiosPost.mock.calls.at(-1)![1].messages).toEqual(first);await client.close();
        });
        it('includes metadata calls still queued behind the metadata lock', async () => {
            vi.useFakeTimers();const acknowledgements: Array<() => void> = [];
            mockSocket.emitWithAck.mockImplementation((_event: string, data: { metadata: string; expectedVersion: number }) => new Promise(resolve => {
                acknowledgements.push(() => resolve({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 }));
            }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'first' }));
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'final' }));
            let settled = false;const result = client.flushForShutdown(1000).then(value => { settled = true;return value; });
            await vi.advanceTimersByTimeAsync(0);acknowledgements[0]();await vi.advanceTimersByTimeAsync(1);
            expect(settled).toBe(false);expect(acknowledgements).toHaveLength(2);
            acknowledgements[1]();await expect(result).resolves.toMatchObject({ stored: true });
            expect(client.getMetadata()?.codexThreadId).toBe('final');await client.close();
        });
        it('rejects an ACK after the monotonic deadline even before its timer runs', async () => {
            const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
            let acknowledge!: () => void;
            mockAxiosPost.mockImplementation(() => new Promise(resolve => { acknowledge = () => resolve({ data: { messages: [{ id: 'stored', seq: 1, localId: 'output' }] } }); }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            try {
                enqueue(client);const result = client.flushForShutdown(30);clock.mockReturnValue(31);acknowledge();
                await expect(result).resolves.toEqual({ stored: false, reason: 'deadline' });
            } finally { clock.mockRestore();await client.close(); }
        });
        it('preserves late output and metadata and requires a fresh confirmation', async () => {
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            const proof = await client.flushForShutdown(100);expect(proof.stored).toBe(true);
            expect(client.isStorageConfirmationCurrent(proof)).toBe(true);
            expect(client.isStorageConfirmationCurrent({ ...proof })).toBe(false);
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'late', seq: 1, localId: m.localId })) } }));
            mockSocket.emitWithAck.mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => ({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 }));
            expect(() => enqueue(client)).not.toThrow();
            expect(client.isStorageConfirmationCurrent(proof)).toBe(false);
            expect(() => client.updateMetadata(metadata => metadata)).not.toThrow();
            await expect(client.flushForShutdown(100)).resolves.toMatchObject({ stored: true });await client.close();
        });
        it('preserves an HTTP batch in flight when shutdown starts with newer queued output', async () => {
            let acknowledge!: () => void;
            mockAxiosPost.mockImplementationOnce((_url, body) => new Promise(resolve => { acknowledge = () => resolve({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'first', seq: 1, localId: m.localId })) } }); }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });enqueue(client);
            await waitForCheck(() => expect(mockAxiosPost).toHaveBeenCalledTimes(1));
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('second', 'sess-1'), 'second');
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'second', seq: 2, localId: m.localId })) } }));
            const result = client.flushForShutdown(100);acknowledge();
            await expect(result).resolves.toMatchObject({ stored: true });
            expect(mockAxiosPost.mock.calls.at(-1)![1].messages.map((m: { localId: string }) => m.localId)).toEqual(['second']);await client.close();
        });
        it('waits for permission state cleanup acknowledgement', async () => {
            let acknowledge!: () => void;
            mockSocket.emitWithAck.mockImplementation((_event: string, data: { agentState: string; expectedVersion: number }) => new Promise(resolve => {
                acknowledge = () => resolve({ result: 'success', agentState: data.agentState, version: data.expectedVersion + 1 });
            }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });client.updateAgentState(state => ({ ...state, requests: {} }));
            let settled = false;const result = client.flushForShutdown(100).then(value => { settled = true;return value; });
            await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalled());expect(settled).toBe(false);
            acknowledge();await expect(result).resolves.toMatchObject({ stored: true });await client.close();
        });
        it('aborts an in-flight HTTP request at the drain deadline and retries identical bytes', async () => {
            vi.useFakeTimers();let requestSignal!: AbortSignal;
            mockAxiosPost.mockImplementation((_url, _body, options) => new Promise((_resolve, reject) => {
                requestSignal = options.signal;
                requestSignal?.addEventListener('abort', () => reject(new Error('request aborted')), { once: true });
            }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });enqueue(client);
            const firstBody = mockAxiosPost.mock.calls[0][1];const result = client.flushForShutdown(30);
            await vi.advanceTimersByTimeAsync(30);
            await expect(result).resolves.toEqual({ stored: false, reason: 'deadline' });
            expect(requestSignal?.aborted).toBe(true);
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'stored', seq: 1, localId: m.localId })) } }));
            await expect(client.flushForShutdown(25)).resolves.toMatchObject({ stored: true });
            expect(mockAxiosPost.mock.calls.at(-1)![1]).toEqual(firstBody);
            expect(mockAxiosPost.mock.calls.at(-1)![2].timeout).toBeLessThanOrEqual(25);
            await client.close();expect(vi.getTimerCount()).toBe(0);
        });
        it('does not restart a shared drain budget when another caller joins', async () => {
            vi.useFakeTimers();mockAxiosPost.mockImplementation((_url, _body, options) => new Promise((_resolve, reject) => {
                options.signal?.addEventListener('abort', () => reject(new Error('request aborted')), { once: true });
            }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });enqueue(client);
            const first = client.flushForShutdown(30);await vi.advanceTimersByTimeAsync(20);
            const second = client.flushForShutdown(1000);await vi.advanceTimersByTimeAsync(10);
            await expect(first).resolves.toEqual({ stored: false, reason: 'deadline' });
            await expect(second).resolves.toEqual({ stored: false, reason: 'deadline' });await client.close();
        });
        it('bounds hard metadata errors and replays the failed write before later updates', async () => {
            mockSocket.emitWithAck.mockResolvedValue({ result: 'error' });
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'old', summary: { text: 'retained', updatedAt: 1 } }));
            await waitForCheck(() => expect(mockSocket.emitWithAck).toHaveBeenCalledTimes(3));
            mockSocket.emitWithAck.mockImplementation(async (_event: string, data: { metadata: string; expectedVersion: number }) => ({ result: 'success', metadata: data.metadata, version: data.expectedVersion + 1 }));
            client.updateMetadata(metadata => ({ ...metadata, codexThreadId: 'latest' }));
            await expect(client.flushForShutdown(1000)).resolves.toMatchObject({ stored: true });
            expect(client.getMetadata()).toMatchObject({ codexThreadId: 'latest', summary: { text: 'retained' } });await client.close();
        });
        it('lets legacy flush explicitly resume an outbox paused by a failed drain', async () => {
            vi.useFakeTimers();mockAxiosPost.mockImplementation((_url, _body, options) => new Promise((_resolve, reject) => {
                options.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
            }));
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });enqueue(client);
            const pending = client.flushForShutdown(30);await vi.advanceTimersByTimeAsync(30);await pending;
            mockAxiosPost.mockImplementation(async (_url, body) => ({ data: { messages: body.messages.map((m: { localId: string }) => ({ id: 'stored', seq: 1, localId: m.localId })) } }));
            mockSocket.emit.mockImplementation((event: string, callback: () => void) => { if(event==='ping')callback(); });
            await client.flush();expect(mockAxiosPost).toHaveBeenCalledTimes(2);await client.close();
        });
        it('releases flush deadlines after an ACK so the owned process can exit immediately', async () => {
            vi.useFakeTimers();
            mockSocket.emit.mockImplementation((event: string, callback: () => void) => { if (event === 'ping') callback(); });
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            await client.flush();
            await client.close();
            expect(vi.getTimerCount()).toBe(0);
        });
        it('still bounds a flush whose ping ACK never arrives', async () => {
            vi.useFakeTimers();
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            let settled = false;
            const flush = client.flush().then(() => { settled = true; });
            await vi.advanceTimersByTimeAsync(9999);
            expect(settled).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            await flush;
            await client.close();
            expect(vi.getTimerCount()).toBe(0);
        });
        it('releases the ping deadline when the transport throws', async () => {
            vi.useFakeTimers();
            mockSocket.emit.mockImplementation((event: string) => { if (event === 'ping') throw new Error('fixture transport failed'); });
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            await expect(client.flush()).rejects.toThrow('fixture transport failed');
            await client.close();
            expect(vi.getTimerCount()).toBe(0);
        });
        it('requires a frozen cursor and waits for daemon confirmation before releasing scope preservation', async () => {
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });
            expect(await client.confirmShutdownCursor()).toBe(false);
            client.skipExistingMessages(34);
            expect(client.freezeInboundMessagesForShutdown()).toBe(true);
            let acknowledge!: (value: { status: string }) => void;
            mockNotifyDaemonSessionRuntime.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve; }));
            let confirmed = false;
            const confirmation = client.confirmShutdownCursor().then(value => { confirmed = value; return value; });
            await Promise.resolve(); expect(confirmed).toBe(false);
            expect(mockNotifyDaemonSessionRuntime).toHaveBeenLastCalledWith(session.id, expect.objectContaining({ lastProcessedSeq: 34 }));
            acknowledge({ status: 'ok' }); expect(await confirmation).toBe(true);
            mockNotifyDaemonSessionRuntime.mockImplementationOnce(async () => ({ error: 'lost ACK' }) as any);
            expect(await client.confirmShutdownCursor()).toBe(false);
            await client.close();
        });
        it('does not advertise storage confirmation for an ordinary legacy client', async () => {
            const client = new ApiSessionClient('fake-token', session);
            await expect(client.flushForShutdown(100)).resolves.toEqual({ stored: false, reason: 'unsupported' });
            await client.close();
        });
        it('does not count an empty disconnected client as stored', async () => {
            const client = new ApiSessionClient('fake-token', session, undefined, { trackShutdownStorage: true });mockSocket.connected = false;
            await expect(client.flushForShutdown(100)).resolves.toEqual({ stored: false, reason: 'disconnected' });await client.close();
        });
    });

    describe('managed durable message acknowledgement', () => {
        /**
         * The confirmation rides the existing outbox: a caller registers a waiter,
         * enqueues through the normal path, and awaits. Nothing here bypasses
         * `pendingOutbox`, so ordering against fork backfill is untouched.
         */
        function ackRow(localId: string, over: Partial<{ id: string; seq: number }> = {}) {
            return { id: 'msg-1', seq: 1, localId, createdAt: 1, updatedAt: 1, ...over };
        }

        it('confirms once the server returns a matching acknowledgement', async () => {
            const client = new ApiSessionClient('fake-token', session);
            mockAxiosPost.mockResolvedValue({ data: { messages: [ackRow('local-initial')] } });

            const wait = client.awaitMessageAck('local-initial', 1_000);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('hi', 'sess-1'), 'local-initial');

            await expect(wait).resolves.toMatchObject({ ok: true, id: 'msg-1', seq: 1 });
        });

        it('accepts an acknowledgement for a row the server already had', async () => {
            const client = new ApiSessionClient('fake-token', session);
            // Server-side dedupe returns the pre-existing row; that is a real ack.
            mockAxiosPost.mockResolvedValue({
                data: { messages: [ackRow('local-initial', { id: 'existing-1', seq: 7 })] }
            });
            const wait = client.awaitMessageAck('local-initial', 1_000);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('hi', 'sess-1'), 'local-initial');
            await expect(wait).resolves.toMatchObject({ ok: true, id: 'existing-1', seq: 7 });
        });

        it('does not confirm on a 2xx that omits our acknowledgement', async () => {
            const client = new ApiSessionClient('fake-token', session);
            mockAxiosPost.mockResolvedValue({ data: { messages: [] } });

            const wait = client.awaitMessageAck('local-initial', 30);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('hi', 'sess-1'), 'local-initial');

            // Not proof the message was lost — durability is simply unknown.
            await expect(wait).resolves.toMatchObject({ ok: false, reason: 'deadline' });
        });

        it.each([
            ['a missing id', { id: '' }],
            ['a non-integer seq', { seq: 1.5 }],
            ['a zero seq', { seq: 0 }],
            ['a negative seq', { seq: -3 }],
            ['an unsafe seq', { seq: Number.MAX_SAFE_INTEGER + 2 }],
        ])('does not confirm on %s', async (_name, over) => {
            const client = new ApiSessionClient('fake-token', session);
            mockAxiosPost.mockResolvedValue({ data: { messages: [ackRow('local-initial', over)] } });
            const wait = client.awaitMessageAck('local-initial', 30);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('x', 'sess-1'), 'local-initial');
            await expect(wait).resolves.toMatchObject({ ok: false });
        });

        it('ignores an acknowledgement for a different localId', async () => {
            const client = new ApiSessionClient('fake-token', session);
            mockAxiosPost.mockResolvedValue({ data: { messages: [ackRow('someone-else')] } });
            const wait = client.awaitMessageAck('local-initial', 30);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('x', 'sess-1'), 'local-initial');
            await expect(wait).resolves.toMatchObject({ ok: false, reason: 'deadline' });
        });

        it('refuses contradictory duplicate acknowledgements for one localId', async () => {
            const client = new ApiSessionClient('fake-token', session);
            mockAxiosPost.mockResolvedValue({
                data: {
                    messages: [
                        ackRow('local-initial', { id: 'msg-a', seq: 1 }),
                        ackRow('local-initial', { id: 'msg-b', seq: 2 }),
                    ]
                }
            });
            const wait = client.awaitMessageAck('local-initial', 30);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('x', 'sess-1'), 'local-initial');
            await expect(wait).resolves.toMatchObject({ ok: false, reason: 'contradictory-ack' });
        });

        it('reports unknown when the post keeps failing', async () => {
            const client = new ApiSessionClient('fake-token', session);
            mockAxiosPost.mockRejectedValue(new Error('network down'));
            const wait = client.awaitMessageAck('local-initial', 30);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('x', 'sess-1'), 'local-initial');
            await expect(wait).resolves.toMatchObject({ ok: false });
        });

        it('resolves every pending waiter as unknown when the session closes', async () => {
            const client = new ApiSessionClient('fake-token', session);
            mockAxiosPost.mockImplementation(() => new Promise(() => {}));
            const wait = client.awaitMessageAck('local-initial', 10_000);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('x', 'sess-1'), 'local-initial');
            await client.close();
            await expect(wait).resolves.toMatchObject({ ok: false, reason: 'closed' });
        });

        it('refuses a second waiter for the same localId', () => {
            const client = new ApiSessionClient('fake-token', session);
            const first = client.awaitMessageAck('local-initial', 50);
            expect(() => client.awaitMessageAck('local-initial', 50)).toThrowError(/already/);
            return expect(first).resolves.toMatchObject({ ok: false });
        });

        it('keeps ordering: a backfilled queue is posted before the confirmed message', async () => {
            const client = new ApiSessionClient('fake-token', session);
            const posted: string[][] = [];
            mockAxiosPost.mockImplementation(async (_url: string, payload: { messages: Array<{ localId: string }> }) => {
                posted.push(payload.messages.map((m) => m.localId));
                return { data: { messages: payload.messages.map((m, i) => ackRow(m.localId, { id: `id-${i}`, seq: posted.length * 10 + i + 1 })) } };
            });

            // Stands in for FORK BACKFILL: a historical transcript enqueued before
            // the initial prompt ever runs.
            for (let i = 0; i < 3; i += 1) client.sendCodexMessage({ type: `backfill-${i}` });
            const wait = client.awaitMessageAck('local-initial', 1_000);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('x', 'sess-1'), 'local-initial');

            await expect(wait).resolves.toMatchObject({ ok: true });
            const flat = posted.flat();
            // The confirmed message must not have jumped the queue.
            expect(flat[flat.length - 1]).toBe('local-initial');
            expect(flat.length).toBe(4);
        });

            it('ignores an acknowledgement that names a localId this batch did not carry', async () => {
            const client = new ApiSessionClient('fake-token', session);
            // An earlier batch's response naming an unrelated localId must not
            // confirm a message that has not even been posted yet.
            mockAxiosPost.mockResolvedValueOnce({
                data: { messages: [ackRow('local-initial', { id: 'stray', seq: 99 })] }
            });
            client.sendCodexMessage({ type: 'backfill' });
            const wait = client.awaitMessageAck('local-initial', 40);
            await expect(wait).resolves.toMatchObject({ ok: false, reason: 'deadline' });
        });

    it('leaves no pending waiter state behind', async () => {
            const client = new ApiSessionClient('fake-token', session);
            mockAxiosPost.mockResolvedValue({ data: { messages: [ackRow('local-initial')] } });
            const wait = client.awaitMessageAck('local-initial', 1_000);
            client.sendClaudeSessionMessage(buildInitialPromptUserRecord('x', 'sess-1'), 'local-initial');
            await wait;
            // Re-registering proves the previous entry was cleaned up.
            expect(() => client.awaitMessageAck('local-initial', 10)).not.toThrow();
        });
    });
});

describe('ApiSessionClient generated title', () => {
    let socketHandlers: SocketHandlers;
    let mockSocket: any;
    let session: ReturnType<typeof makeSession>;

    const emitSocketEvent = (event: string, ...args: any[]) => {
        const handlers = socketHandlers[event] || [];
        handlers.forEach((handler) => handler(...args));
    };

    // Each update needs a fresh seq — the client drops ones it has already seen.
    let nextSeq = 1;
    const sendUserMessage = (client: ApiSessionClient, text: string) => {
        emitSocketEvent('update', createNewMessageUpdate(nextSeq++, encryptContent(session, {
            role: 'user',
            content: { type: 'text', text }
        })));
    };

    const summariesSentBy = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls
        .map(([body]) => body as any)
        .filter((body) => body?.type === 'summary')
        .map((body) => body.summary as string);

    beforeEach(() => {
        vi.clearAllMocks();
        mockShouldReconnect.mockReturnValue(true);
        socketHandlers = {};
        nextSeq = 1;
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
            volatile: { emit: vi.fn() },
            close: vi.fn()
        };
        mockIo.mockReturnValue(mockSocket);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('does not save the first user message as a fallback title', () => {
        const client = new ApiSessionClient('fake-token', session);
        const spy = vi.spyOn(client, 'sendClaudeSessionMessage');

        sendUserMessage(client, '음... 그러니까 로그인 버튼이 안 눌려');

        // A generated title must come only from the agent's change_title tool.
        expect(summariesSentBy(spy)).toEqual([]);
        expect(client.hasTitle()).toBe(false);
    });

    it('preserves a title written by the model after the user message arrives', () => {
        const client = new ApiSessionClient('fake-token', session);
        const spy = vi.spyOn(client, 'sendClaudeSessionMessage');

        sendUserMessage(client, '로그인 버튼이 안 눌려');
        client.sendClaudeSessionMessage({ type: 'summary', summary: '로그인 버튼 클릭 오류 수정', leafUuid: 'model-uuid' } as any);

        expect(summariesSentBy(spy)).toEqual(['로그인 버튼 클릭 오류 수정']);
    });
});

describe('toolCallStartLaunchesBackgroundJob', () => {
    it('detects a Bash tool call started in the background', () => {
        expect(toolCallStartLaunchesBackgroundJob({ name: 'Bash', args: { command: 'train.sh', run_in_background: true } })).toBe(true);
        expect(toolCallStartLaunchesBackgroundJob({ name: 'Bash', args: { command: 'train.sh', runInBackground: true } })).toBe(true);
    });

    it('does not flag foreground or non-background tool calls', () => {
        expect(toolCallStartLaunchesBackgroundJob({ name: 'Bash', args: { command: 'ls' } })).toBe(false);
        expect(toolCallStartLaunchesBackgroundJob({ name: 'Bash', args: { command: 'ls', run_in_background: false } })).toBe(false);
        expect(toolCallStartLaunchesBackgroundJob({ name: 'Read', args: {} })).toBe(false);
    });
});
