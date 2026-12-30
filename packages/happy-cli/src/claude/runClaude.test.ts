import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
vi.mock('./installedClaude', () => ({ installedClaudeExecutable: () => '/fixture/claude' }));

const {
    mockApiClientCreate,
    mockCreateSessionScanner,
    mockLoop,
    mockNotifyDaemonSessionStarted,
    mockReadSettings,
    mockStartHappyServer,
    mockStartHookServer,
    mockRegisterKillSessionHandler,
    mockSDKQuery,
} = vi.hoisted(() => ({
    mockApiClientCreate: vi.fn(),
    mockCreateSessionScanner: vi.fn(),
    mockLoop: vi.fn(),
    mockNotifyDaemonSessionStarted: vi.fn(),
    mockReadSettings: vi.fn(),
    mockStartHappyServer: vi.fn(),
    mockStartHookServer: vi.fn(),
    mockRegisterKillSessionHandler: vi.fn(),
    mockSDKQuery: vi.fn(),
}));

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
    ...await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>(),
    query: mockSDKQuery,
}));

vi.mock('@/api/api', () => ({
    ApiClient: {
        create: mockApiClientCreate,
    },
}));

vi.mock('@/persistence', () => ({
    readSettings: mockReadSettings,
}));

vi.mock('@/claude/utils/sessionScanner', () => ({
    createSessionScanner: mockCreateSessionScanner,
}));

vi.mock('@/claude/loop', () => ({
    loop: mockLoop,
}));

vi.mock('@/daemon/controlClient', () => ({
    notifyDaemonSessionStarted: mockNotifyDaemonSessionStarted,
    notifyDaemonSessionTurnCompleted: vi.fn(async () => {}),
    notifyDaemonSessionTurnFailed: vi.fn(async () => {}),
}));

vi.mock('@/daemon/machineMetadata', () => ({
    initialMachineMetadata: {},
}));

vi.mock('@/claude/utils/startHappyServer', () => ({
    startHappyServer: mockStartHappyServer,
}));

vi.mock('@/claude/utils/startHookServer', () => ({
    startHookServer: mockStartHookServer,
}));

vi.mock('@/claude/utils/generateHookSettings', () => ({
    generateHookSettingsFile: vi.fn(() => '/tmp/happy-hook-settings.json'),
    cleanupHookSettingsFile: vi.fn(),
}));

vi.mock('./registerKillSessionHandler', () => ({
    registerKillSessionHandler: mockRegisterKillSessionHandler,
}));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: vi.fn(),
        debugLargeJson: vi.fn(),
        infoDeveloper: vi.fn(),
    },
}));

vi.mock('@/ui/doctor', () => ({
    getEnvironmentInfo: vi.fn(() => ({})),
}));

vi.mock('@/utils/serverConnectionErrors', () => ({
    connectionState: {
        setBackend: vi.fn(),
        notifyOffline: vi.fn(),
        fail: vi.fn(),
    },
    startOfflineReconnection: vi.fn(),
}));

vi.mock('@/claude/claudeLocal', () => ({
    claudeLocal: vi.fn(),
}));

import { runClaude } from './runClaude';
import { getProjectPath } from './utils/path';

function createDeferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('runClaude remote JSONL scanner', () => {
    const processEvents = ['SIGTERM', 'SIGINT', 'uncaughtException', 'unhandledRejection'] as const;
    const originalListeners = new Map<string, Array<(...args: any[]) => void>>();

    beforeEach(() => {
        vi.clearAllMocks();
        for (const event of processEvents) {
            originalListeners.set(event, process.listeners(event as any) as Array<(...args: any[]) => void>);
        }

        delete process.env.HAPPY_RECONNECT_SESSION_ID;
        delete process.env.HAPPY_RECONNECT_ENCRYPTION_KEY;
        delete process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT;
        delete process.env.HAPPY_RECONNECT_SEQ;
        delete process.env.HAPPY_RECONNECT_METADATA_VERSION;
        delete process.env.HAPPY_RECONNECT_AGENT_STATE_VERSION;
        delete process.env.HAPPY_FORKED_FROM_SESSION_ID;
        delete process.env.HAPPY_FORKED_FROM_MESSAGE_ID;
        delete process.env.HAPPY_FORK_CLAUDE_SESSION_ID;
        delete process.env.HAPPY_CROSS_AGENT_SOURCE_AGENT;
        delete process.env.CLAUDE_CONFIG_DIR;

        mockReadSettings.mockResolvedValue({
            machineId: 'machine-1',
            sandboxConfig: undefined,
        });
        mockNotifyDaemonSessionStarted.mockResolvedValue({});
        mockStartHappyServer.mockResolvedValue({
            url: 'http://127.0.0.1:12345',
            toolNames: ['change_title', 'send_image'],
            stop: vi.fn(),
        });
        mockStartHookServer.mockResolvedValue({
            port: 23456,
            stop: vi.fn(),
        });
        mockCreateSessionScanner.mockResolvedValue({
            onNewSession: vi.fn(),
            cleanup: vi.fn(),
        });
    });

    it.each(['resolved', 'rejected', 'future-effort', 'future-effort-unavailable', 'future-effort-default', 'remote-refresh', 'independent', 'independent-model-only'] as const)('waits for real Claude backend initialization (%s), independently of model response', async (initialization) => {
        const order: string[] = [];
        const backend = createDeferred<any>();
        const model = createDeferred<void>();
        const handlers = new Map<string, (...args: any[]) => any>();
        const startupLifecycle = {} as any;
        let registeredUserHandler: ((message: any) => void) | undefined;
        let nativeMetadata: any = {};
        const sessionClient = {
            sessionId: 'happy-session-1',
            suppressNextArchiveSignal: vi.fn(), skipExistingMessages: vi.fn(),
            discardUserInputs: vi.fn(), updateMetadata: vi.fn(),
            sendClaudeSessionMessage: vi.fn(), onFileEvent: vi.fn(), on: vi.fn(), trackAttachmentDownload: vi.fn(),
            drainAttachmentsForUserMessage: vi.fn(async () => []), downloadAndDecryptAttachment: vi.fn(),
            getMetadata: vi.fn(() => nativeMetadata), updateMetadataAndAwait: vi.fn(async (update: (metadata: any) => any) => { nativeMetadata = update(nativeMetadata); }), updateAgentState: vi.fn(async () => {}), sendSessionDeath: vi.fn(),
            keepAlive: vi.fn(), acceptClaudeInput: vi.fn(), closeClaudeSessionTurn: vi.fn(),
            flush: vi.fn(async () => {}), close: vi.fn(async () => {}),
            rpcHandlerManager: { registerHandler: vi.fn((name, handler) => handlers.set(name, handler)) },
            onUserMessage: vi.fn((handler: (message: any) => void) => { registeredUserHandler = handler; order.push('handler'); }),
            processorStarting: vi.fn(() => { order.push('starting'); return true; }),
            processorReady: vi.fn(() => { order.push('ready-span'); return true; }),
            sendSessionEvent: vi.fn((event: unknown) => { order.push(`event:${JSON.stringify(event)}`); }),
        };
        const api = {
            getOrCreateMachine: vi.fn(async () => ({})),
            getOrCreateSession: vi.fn(async () => ({ id: 'happy-session-1', seq: 0, metadata: {}, metadataVersion: 0, agentState: {}, agentStateVersion: 0, encryptionKey: new Uint8Array(32), encryptionVariant: 'legacy' as const })),
            sessionSyncClient: vi.fn(() => sessionClient), deactivateSession: vi.fn(async () => {}),
        };
        mockApiClientCreate.mockResolvedValue(api);
        mockLoop.mockImplementation(async (options: any) => {
            const { loop } = await vi.importActual<typeof import('./loop')>('./loop');
            return loop(options);
        });
        mockSDKQuery.mockImplementation(({ prompt, options }: any) => {
            if (options.persistSession === false) return {
                initializationResult: async () => {
                    if (initialization === 'future-effort-unavailable') throw new Error('Unavailable catalog');
                    return { models: [{ value: initialization === 'future-effort-default' ? 'default' : 'opus', displayName: 'Future Opus', supportedEffortLevels: ['future-effort'] }] };
                }, getSettings: async () => ({ effective: { env: { ANTHROPIC_BASE_URL: 'http://fixture', ANTHROPIC_AUTH_TOKEN: 'fixture-key' } } }), close: vi.fn(),
            };
            order.push('backend-started');
            return {
                initializationResult: () => backend.promise,
                getSettings: async () => ({ effective: { env: { ANTHROPIC_BASE_URL: 'http://fixture', ANTHROPIC_AUTH_TOKEN: 'fixture-key' } } }),
                setPermissionMode: async () => {},
                async *[Symbol.asyncIterator]() {
                    await backend.promise;
                    const first = await prompt[Symbol.asyncIterator]().next();
                    expect(first.value.message.content).toBe('first accepted message');
                    order.push('consumed');
                    await model.promise;
                },
            };
        });
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => { throw new Error('process.exit'); }) as never);

        const credentials = { token: 'token', encryption: { type: 'legacy', secret: new Uint8Array(32) } } as any;
        const independent = initialization.startsWith('independent');
        const selected = { model: 'opus', ...(initialization === 'independent' ? { effort: 'future-effort' } : {}) };
        if (independent) {
            vi.stubEnv('HAPPY_LINKED_CHILD_SESSION', '1');
            vi.stubEnv('HAPPY_INDEPENDENT_SELECTION', Buffer.from(JSON.stringify(selected)).toString('base64url'));
        }
        const running = runClaude(credentials, {
            startingMode: 'remote', shouldStartDaemon: false,
        }, startupLifecycle);
        const exited = running.catch(error => error);
        await vi.waitFor(() => expect(registeredUserHandler).toBeTypeOf('function'));
        if (initialization === 'resolved') {
            for (const command of ['/skills', '/mcp']) {
                const localId = 'local-' + command.slice(1);
                registeredUserHandler!({ content: { text: command }, localId });
                await vi.waitFor(() => expect(sessionClient.discardUserInputs).toHaveBeenCalledWith([localId]));
            }
            expect(sessionClient.sendClaudeSessionMessage).not.toHaveBeenCalled();
            expect(sessionClient.sendSessionEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'message', message: expect.any(String) }));
        }
        if (independent) {
            expect(mockNotifyDaemonSessionStarted).toHaveBeenCalledTimes(1);
            expect(mockNotifyDaemonSessionStarted.mock.calls[0][4]).toEqual(selected);
            expect(mockSDKQuery).toHaveBeenCalledTimes(1); // discovery only
        }
        const meta = independent ? selected : initialization.startsWith('future-effort')
            ? { model: initialization === 'future-effort-default' ? null : 'opus', effort: 'future-effort' } : {};
        registeredUserHandler!({ content: { text: 'first accepted message' }, meta });
        await vi.waitFor(() => expect(mockSDKQuery).toHaveBeenCalledTimes(independent || initialization.startsWith('future-effort') ? 2 : 1), { timeout: 10000 });
        if (independent) {
            const options = mockSDKQuery.mock.calls.at(-1)?.[0].options;
            expect(options.model).toBe(selected.model);
            expect(options.effort).toBe(selected.effort);
        }
        if (initialization === 'future-effort' || initialization === 'future-effort-default') expect(mockSDKQuery.mock.calls.at(-1)?.[0].options.effort).toBe('future-effort');
        if (initialization === 'future-effort-default') {
            expect(mockStartHappyServer.mock.calls[0][1].independentSettings()).toEqual({ currentModel: 'default', currentEffort: 'future-effort' });
        }
        if (initialization === 'future-effort-unavailable') {
            expect(mockSDKQuery.mock.calls.at(-1)?.[0].options.effort).toBeUndefined();
            expect(order.some(value => value.includes('using the CLI default'))).toBe(true);
        }
        const beforeInitialization = [...order];
        if (initialization !== 'rejected') {
            backend.resolve({ models: [{ value: 'opus', displayName: 'Opus', supportedEffortLevels: ['high'] }], account: {} });
            await vi.waitFor(() => expect(order).toContain('ready-span'));
            expect(order.filter(value => value === 'event:{"type":"ready"}')).toHaveLength(1);
            expect(order.indexOf('handler')).toBeLessThan(order.indexOf('backend-started'));
            expect(order.indexOf('backend-started')).toBeLessThan(order.indexOf('ready-span'));
            await vi.waitFor(() => expect(order).toContain('consumed'));
            if (initialization === 'remote-refresh') {
                await expect(handlers.get('refreshModels')!()).resolves.toEqual({ success: true });
                expect(nativeMetadata.models[0].code).toBe('opus');
                expect(sessionClient.updateMetadataAndAwait).toHaveBeenCalledOnce();
            }
        } else {
            backend.reject(new Error('synthetic initialization failure'));
            await vi.waitFor(() => expect(sessionClient.closeClaudeSessionTurn).toHaveBeenCalledWith('failed'));
        }
        model.resolve();
        await handlers.get('switch')!();
        expect(await exited).toMatchObject({ message: 'process.exit' });
        expect(beforeInitialization).not.toContain('ready-span');
        expect(beforeInitialization).not.toContain('event:{"type":"ready"}');
        if (initialization === 'rejected') expect(order).not.toContain('ready-span');

        expect(mockApiClientCreate).toHaveBeenCalledWith(credentials, startupLifecycle);
        expect(registeredUserHandler).toBeTypeOf('function');
        exitSpy.mockRestore();
    }, 20_000);

    afterEach(() => {
        vi.unstubAllEnvs();
        for (const [event, listeners] of originalListeners) {
            process.removeAllListeners(event as any);
            for (const listener of listeners) {
                process.on(event as any, listener);
            }
        }
        originalListeners.clear();
    });

    it.each([false, true])('backfills native history without leaving a cross-agent replay running (%s)', async (crossAgent) => {
        const claudeConfigDir = await mkdtemp(join(tmpdir(), 'happy-claude-config-'));
        process.env.CLAUDE_CONFIG_DIR = claudeConfigDir;
        process.env.HAPPY_FORK_CLAUDE_SESSION_ID = 'source-claude-session';
        if (crossAgent) process.env.HAPPY_CROSS_AGENT_SOURCE_AGENT = 'codex';

        const sourceProjectPath = getProjectPath(process.cwd());
        await mkdir(sourceProjectPath, { recursive: true });
        await writeFile(join(sourceProjectPath, 'source-claude-session.jsonl'), [
            JSON.stringify({
                type: 'user',
                uuid: 'u-before',
                timestamp: '2026-07-12T06:30:00.000Z',
                message: { role: 'user', content: '你是什么模型？' },
            }),
            JSON.stringify({
                type: 'assistant',
                uuid: 'a-before',
                timestamp: '2026-07-12T06:30:01.000Z',
                message: { role: 'assistant', content: [{ type: 'text', text: '我是 Claude。' }] },
            }),
            JSON.stringify({
                type: 'user',
                uuid: 'u-paws',
                timestamp: '2026-07-12T06:30:02.000Z',
                message: {
                    role: 'user',
                    content: '<command-message>paws</command-message>\n<command-name>/paws</command-name>',
                },
            }),
            JSON.stringify({
                type: 'assistant',
                uuid: 'a-paws-tool',
                timestamp: '2026-07-12T06:30:03.000Z',
                attributionSkill: 'paws',
                message: {
                    role: 'assistant',
                    content: [{
                        type: 'tool_use',
                        id: 'toolu_paws',
                        name: 'Bash',
                        input: { command: 'happy attach --json' },
                    }],
                },
            }),
        ].join('\n'));

        const sentMessages: unknown[] = [];
        const sessionClient = {
            sessionId: 'happy-session-1',
            suppressNextArchiveSignal: vi.fn(),
            closeClaudeSessionTurn: vi.fn(),
            skipExistingMessages: vi.fn(),
            discardUserInputs: vi.fn(),
            updateMetadata: vi.fn(),
            sendClaudeSessionMessage: vi.fn((message: unknown) => {
                sentMessages.push(message);
            }),
            onUserMessage: vi.fn(),
            onFileEvent: vi.fn(),
            on: vi.fn(),
            trackAttachmentDownload: vi.fn(),
            drainAttachmentsForUserMessage: vi.fn(async () => []),
            downloadAndDecryptAttachment: vi.fn(),
            getMetadata: vi.fn(() => ({})),
            sendSessionEvent: vi.fn(),
            updateAgentState: vi.fn(),
            rpcHandlerManager: {
                registerHandler: vi.fn(),
            },
            sendSessionDeath: vi.fn(),
            flush: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
        };
        const api = {
            getOrCreateMachine: vi.fn(async () => ({})),
            getOrCreateSession: vi.fn(async () => ({
                id: 'happy-session-1',
                seq: 0,
                metadata: {},
                metadataVersion: 0,
                agentState: {},
                agentStateVersion: 0,
                encryptionKey: new Uint8Array(32),
                encryptionVariant: 'legacy' as const,
            })),
            sessionSyncClient: vi.fn(() => sessionClient),
            deactivateSession: vi.fn(async () => {}),
        };
        mockApiClientCreate.mockResolvedValue(api);

        const loopDeferred = createDeferred<number>();
        mockLoop.mockReturnValue(loopDeferred.promise);

        const runPromise = runClaude({
            token: 'token',
            encryption: { type: 'legacy', secret: new Uint8Array(32) },
        } as any, {
            startingMode: 'remote',
            shouldStartDaemon: false,
        });

        await vi.waitFor(() => {
            expect(mockLoop).toHaveBeenCalled();
        });

        expect(sessionClient.closeClaudeSessionTurn.mock.calls).toEqual(crossAgent ? [['completed']] : []);
        expect(sentMessages).toHaveLength(2);
        expect(sentMessages).toEqual([
            expect.objectContaining({ uuid: 'u-before' }),
            expect.objectContaining({ uuid: 'a-before' }),
        ]);

        loopDeferred.resolve(0);
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
            throw new Error('process.exit');
        }) as never);
        await expect(runPromise).rejects.toThrow('process.exit');
        exitSpy.mockRestore();
        await rm(claudeConfigDir, { recursive: true, force: true });
    });

    it('does not forward terminal JSONL messages while local mode owns the transcript', async () => {
        const sentMessages: unknown[] = [];
        const sessionClient = {
            sessionId: 'happy-session-1',
            suppressNextArchiveSignal: vi.fn(),
            skipExistingMessages: vi.fn(),
            discardUserInputs: vi.fn(),
            updateMetadata: vi.fn(),
            sendClaudeSessionMessage: vi.fn((message: unknown) => {
                sentMessages.push(message);
            }),
            onUserMessage: vi.fn(),
            onFileEvent: vi.fn(),
            on: vi.fn(),
            trackAttachmentDownload: vi.fn(),
            drainAttachmentsForUserMessage: vi.fn(async () => []),
            downloadAndDecryptAttachment: vi.fn(),
            getMetadata: vi.fn(() => ({})),
            sendSessionEvent: vi.fn(),
            updateAgentState: vi.fn(),
            rpcHandlerManager: {
                registerHandler: vi.fn(),
            },
            sendSessionDeath: vi.fn(),
            flush: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
        };
        const api = {
            getOrCreateMachine: vi.fn(async () => ({})),
            getOrCreateSession: vi.fn(async () => ({
                id: 'happy-session-1',
                seq: 0,
                metadata: {},
                metadataVersion: 0,
                agentState: {},
                agentStateVersion: 0,
                encryptionKey: new Uint8Array(32),
                encryptionVariant: 'legacy' as const,
            })),
            sessionSyncClient: vi.fn(() => sessionClient),
            deactivateSession: vi.fn(async () => {}),
        };
        mockApiClientCreate.mockResolvedValue(api);

        const loopDeferred = createDeferred<number>();
        mockLoop.mockReturnValue(loopDeferred.promise);

        const runPromise = runClaude({
            token: 'token',
            encryption: { type: 'legacy', secret: new Uint8Array(32) },
        } as any, {
            startingMode: 'local',
            shouldStartDaemon: false,
        });

        await vi.waitFor(() => {
            expect(mockLoop).toHaveBeenCalled();
            expect(mockCreateSessionScanner).toHaveBeenCalled();
        });

        const scannerOptions = mockCreateSessionScanner.mock.calls[0][0];
        scannerOptions.onMessage({
            type: 'user',
            uuid: 'local-owned-user',
            parentUuid: null,
            isSidechain: false,
            sessionId: 'claude-session-1',
            timestamp: new Date().toISOString(),
            message: {
                role: 'user',
                content: 'typed in local terminal',
            },
        });

        expect(sentMessages).toHaveLength(0);

        const loopOptions = mockLoop.mock.calls[0][0];
        loopOptions.onModeChange('remote');
        scannerOptions.onMessage({
            type: 'user',
            uuid: 'remote-terminal-user',
            parentUuid: null,
            isSidechain: false,
            sessionId: 'claude-session-1',
            timestamp: new Date().toISOString(),
            message: {
                role: 'user',
                content: 'typed in parallel remote terminal',
            },
        });

        expect(sentMessages).toHaveLength(1);
        expect(sessionClient.sendClaudeSessionMessage).toHaveBeenCalledWith(
            expect.objectContaining({ uuid: 'remote-terminal-user' }),
        );

        loopDeferred.resolve(0);
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
            throw new Error('process.exit');
        }) as never);
        await expect(runPromise).rejects.toThrow('process.exit');
        exitSpy.mockRestore();
    });

    it('serializes remote messages so /clear atomically discards an earlier in-flight PDF', async () => {
        const attachmentDir = await mkdtemp(join(tmpdir(), 'happy-clear-attachment-'));
        const attachmentPath = join(attachmentDir, 'queued.pdf');
        await writeFile(attachmentPath, '%PDF-1.7');

        const firstAttachments = createDeferred<any[]>();
        const sessionClient = {
            sessionId: 'happy-session-1',
            suppressNextArchiveSignal: vi.fn(),
            skipExistingMessages: vi.fn(),
            discardUserInputs: vi.fn(),
            updateMetadata: vi.fn(),
            sendClaudeSessionMessage: vi.fn(),
            onUserMessage: vi.fn(),
            onFileEvent: vi.fn(),
            on: vi.fn(),
            trackAttachmentDownload: vi.fn(),
            drainAttachmentsForUserMessage: vi.fn()
                .mockImplementationOnce(() => firstAttachments.promise)
                .mockResolvedValueOnce([]),
            downloadAndDecryptAttachment: vi.fn(),
            getMetadata: vi.fn(() => ({})),
            sendSessionEvent: vi.fn(),
            updateAgentState: vi.fn(),
            rpcHandlerManager: {
                registerHandler: vi.fn(),
            },
            sendSessionDeath: vi.fn(),
            flush: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
        };
        const api = {
            getOrCreateMachine: vi.fn(async () => ({})),
            getOrCreateSession: vi.fn(async () => ({
                id: 'happy-session-1',
                seq: 0,
                metadata: {},
                metadataVersion: 0,
                agentState: {},
                agentStateVersion: 0,
                encryptionKey: new Uint8Array(32),
                encryptionVariant: 'legacy' as const,
            })),
            sessionSyncClient: vi.fn(() => sessionClient),
            deactivateSession: vi.fn(async () => {}),
        };
        mockApiClientCreate.mockResolvedValue(api);

        const loopDeferred = createDeferred<number>();
        mockLoop.mockReturnValue(loopDeferred.promise);
        const runPromise = runClaude({
            token: 'token',
            encryption: { type: 'legacy', secret: new Uint8Array(32) },
        } as any, {
            startingMode: 'remote',
            shouldStartDaemon: false,
        });

        await vi.waitFor(() => {
            expect(mockLoop).toHaveBeenCalled();
            expect(sessionClient.onUserMessage).toHaveBeenCalled();
        });

        const onUserMessage = sessionClient.onUserMessage.mock.calls[0][0];
        const firstMessage = onUserMessage({ content: { text: 'read the PDF' } });
        const clearMessage = onUserMessage({ content: { text: '/clear' } });
        firstAttachments.resolve([{
            kind: 'file',
            localPath: attachmentPath,
            size: 8,
            mimeType: 'application/pdf',
            name: 'queued.pdf',
        }]);
        await Promise.all([firstMessage, clearMessage]);

        const messageQueue = mockLoop.mock.calls[0][0].messageQueue;
        expect(messageQueue.queue.map((item: { message: string }) => item.message)).toEqual(['/clear']);
        await expect(stat(attachmentPath)).rejects.toMatchObject({ code: 'ENOENT' });

        loopDeferred.resolve(0);
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
            throw new Error('process.exit');
        }) as never);
        await expect(runPromise).rejects.toThrow('process.exit');
        exitSpy.mockRestore();
        await rm(attachmentDir, { recursive: true, force: true });
    });

    it('applies and consumes HAPPY_SCHEDULED_INITIAL_TITLE on fresh Claude launches and ignores it on reconnect', async () => {
        const makeMocks = () => {
            const sessionClient = {
                sessionId: 'happy-session-sched',
                suppressNextArchiveSignal: vi.fn(),
                skipExistingMessages: vi.fn(),
                discardUserInputs: vi.fn(),
                updateMetadata: vi.fn(),
                updateMetadataAndVerify: vi.fn(async (updater: (m: any) => any) => {
                    updater({ hostPid: 1, lifecycleState: 'archived', summary: { text: 'Original User Title', updatedAt: 100 } });
                    return true;
                }),
                sendClaudeSessionMessage: vi.fn(),
                onUserMessage: vi.fn(),
                onFileEvent: vi.fn(),
                on: vi.fn(),
                trackAttachmentDownload: vi.fn(),
                drainAttachmentsForUserMessage: vi.fn(async () => []),
                downloadAndDecryptAttachment: vi.fn(),
                getMetadata: vi.fn(() => ({ summary: { text: 'Original User Title', updatedAt: 100 } })),
                sendSessionEvent: vi.fn(),
                updateAgentState: vi.fn(),
                rpcHandlerManager: { registerHandler: vi.fn() },
                sendSessionDeath: vi.fn(),
                flush: vi.fn(async () => {}),
                close: vi.fn(async () => {}),
            };
            const api = {
                getOrCreateMachine: vi.fn(async () => ({})),
                getOrCreateSession: vi.fn(async () => ({
                    id: 'happy-session-sched',
                    seq: 0,
                    metadata: {},
                    metadataVersion: 0,
                    agentState: {},
                    agentStateVersion: 0,
                    encryptionKey: new Uint8Array(32),
                    encryptionVariant: 'legacy' as const,
                })),
                sessionSyncClient: vi.fn(() => sessionClient),
                deactivateSession: vi.fn(async () => {}),
            };
            return { sessionClient, api };
        };

        // 1. Fresh scheduled launch sets metadata.summary.text and deletes the env var early.
        vi.stubEnv('HAPPY_SCHEDULED_INITIAL_TITLE', '每日 07:30 Claude 巡检');
        const fresh = makeMocks();
        mockApiClientCreate.mockResolvedValueOnce(fresh.api);
        const freshLoop = createDeferred<number>();
        mockLoop.mockReturnValueOnce(freshLoop.promise);
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
            throw new Error('process.exit');
        }) as never);
        try {
            const freshRun = runClaude({
                token: 'token',
                encryption: { type: 'legacy', secret: new Uint8Array(32) },
            } as any, { startingMode: 'remote', shouldStartDaemon: false });

            await vi.waitFor(() => expect(fresh.api.getOrCreateSession).toHaveBeenCalledOnce());
            expect(process.env.HAPPY_SCHEDULED_INITIAL_TITLE).toBeUndefined();
            expect(fresh.api.getOrCreateSession).toHaveBeenCalledWith(expect.objectContaining({
                metadata: expect.objectContaining({
                    summary: expect.objectContaining({ text: '每日 07:30 Claude 巡检' }),
                }),
            }));
            freshLoop.resolve(0);
            await expect(freshRun).rejects.toThrow('process.exit');

            // 2. Reconnect consumes the env var without overwriting the existing session title.
            vi.stubEnv('HAPPY_SCHEDULED_INITIAL_TITLE', 'Should Not Overwrite Reconnect');
            vi.stubEnv('HAPPY_RECONNECT_SESSION_ID', 'happy-session-sched');
            vi.stubEnv('HAPPY_RECONNECT_ENCRYPTION_KEY', Buffer.alloc(32).toString('base64'));
            vi.stubEnv('HAPPY_RECONNECT_ENCRYPTION_VARIANT', 'legacy');
            const reconnect = makeMocks();
            mockApiClientCreate.mockResolvedValueOnce(reconnect.api);
            const reconnectLoop = createDeferred<number>();
            mockLoop.mockReturnValueOnce(reconnectLoop.promise);
            const reconnectRun = runClaude({
                token: 'token',
                encryption: { type: 'legacy', secret: new Uint8Array(32) },
            } as any, { startingMode: 'remote', shouldStartDaemon: false });

            await vi.waitFor(() => expect(reconnect.sessionClient.updateMetadataAndVerify).toHaveBeenCalledOnce());
            expect(process.env.HAPPY_SCHEDULED_INITIAL_TITLE).toBeUndefined();
            expect(reconnect.api.getOrCreateSession).not.toHaveBeenCalled();
            const updatedMeta = reconnect.sessionClient.updateMetadataAndVerify.mock.calls[0][0]({
                hostPid: 1,
                lifecycleState: 'archived',
                summary: { text: 'Original User Title', updatedAt: 100 },
            });
            expect(updatedMeta.summary).toEqual({ text: 'Original User Title', updatedAt: 100 });
            reconnectLoop.resolve(0);
            await expect(reconnectRun).rejects.toThrow('process.exit');
        } finally {
            exitSpy.mockRestore();
            vi.unstubAllEnvs();
        }
    });
});
