/** Claude startup, reconnect, run-once context and lifecycle regression contracts. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { openSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { REFRESH_CHECK_INTERVAL_MS } from '@/aplus/refreshMcpCallerGrant';
import { STUDIO_KEEP_ALIVE_INTERVAL_MS } from '@/aplus/studioKeepAlive';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TITLE_INSTRUCTION } from '@/utils/titlePrompt';
import * as axIntegration from '@/orchestrator/prompts/integrate';
import * as offTurnTitleModule from '@/utils/offTurnTitle';
import { recordInputControlPolicy, resetInputControlPolicyForTest } from '@/inputControl/rule';
import { stageDeferredContinuationContext } from '@/utils/deferredContinuationContext';

const {
    mockApiClientCreate,
    mockCreateSessionScanner,
    mockLoop,
    mockNotifyDaemonSessionStarted,
    mockReadSettings,
    mockStartHappyServer,
    mockStartHookServer,
    mockRegisterKillSessionHandler,
    mockCreateCheckpointSessionComposition,
    mockCreateCheckpointEventPublisher,
    mockScopeBootstrap,
    mockPrepareScopeClaude,
    mockReportAutomationContextExit,
} = vi.hoisted(() => ({
    mockApiClientCreate: vi.fn(),
    mockCreateSessionScanner: vi.fn(),
    mockLoop: vi.fn(),
    mockNotifyDaemonSessionStarted: vi.fn(),
    mockReadSettings: vi.fn(),
    mockStartHappyServer: vi.fn(),
    mockStartHookServer: vi.fn(),
    mockRegisterKillSessionHandler: vi.fn(),
    mockCreateCheckpointSessionComposition: vi.fn(),
    mockCreateCheckpointEventPublisher: vi.fn(),
    mockScopeBootstrap: vi.fn(),
    mockPrepareScopeClaude: vi.fn(),
    mockReportAutomationContextExit: vi.fn(async () => true),
}));

vi.mock('@/utils/automationContextExit', () => ({
    reportAutomationContextExit: mockReportAutomationContextExit,
}));

vi.mock('@/daemon/sessionWriteScopeReports', () => ({ initializeScopeReportSigner: vi.fn(async () => null), takeScopeLaunchBootstrap: mockScopeBootstrap }));
vi.mock('@/daemon/sessionWriteScopeClaude', () => ({ prepareSessionWriteScopeClaude: mockPrepareScopeClaude }));

vi.mock('@/api/api', () => ({
    ApiClient: {
        create: mockApiClientCreate,
    },
}));

vi.mock('@/persistence', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/persistence')>(),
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
}));

vi.mock('@/daemon/run', () => ({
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

vi.mock('@/checkpoint/checkpointSessionComposition', () => ({
    createCheckpointSessionComposition: mockCreateCheckpointSessionComposition,
}));

vi.mock('@/checkpoint/checkpointEventPublisher', () => ({
    createCheckpointEventPublisher: mockCreateCheckpointEventPublisher,
}));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: vi.fn(),
        debugLargeJson: vi.fn(),
        warn: vi.fn(),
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
import { logger } from '@/ui/logger';
import { formatSetupTokenBinding } from '@/daemon/sessionEnv';

function createDeferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

async function expectPromptRejectsFast(promise: Promise<unknown>, pattern: RegExp) {
    await expect(Promise.race([
        promise,
        new Promise((_resolve, reject) => {
            setTimeout(() => reject(new Error('goal action did not reject')), 10);
        }),
    ])).rejects.toThrow(pattern);
}

async function startRemoteRunClaudeHarness(opts: {
    sessionId?: string;
    metadata?: Record<string, unknown>;
    updateAgentState?: ReturnType<typeof vi.fn>;
    registerHandler?: ReturnType<typeof vi.fn>;
    runOptions?: Partial<Parameters<typeof runClaude>[1]>;
    /**
     * Test-only: how long to wait for the run to reach the loop.
     *
     * Exists so the start-failure path can be exercised **faithfully** - the
     * run behaves exactly as it always does, and only the window shortens,
     * which is what CPU pressure does to the default wait.
     */
    waitForTimeoutMs?: number;
} = {}) {
    let metadata = opts.metadata ?? {
        claudeSessionId: 'claude-session-1',
        slashCommands: ['goal'],
    };
    const updateAgentState = opts.updateAgentState ?? vi.fn();
    const registerHandler = opts.registerHandler ?? vi.fn();
    const sessionClient = {
        configureInputQueue: vi.fn(),
        queueInput: vi.fn(() => ({ ref: { kind: 'unidentified', runtimeInputId: 'test-input' } })),
        sessionId: opts.sessionId ?? 'happy-session-1',
        tracksShutdownStorage: true,
        canFreezeInboundMessagesForShutdown: () => true,
        freezeInboundMessagesForShutdown: vi.fn(() => true),
        flushForShutdown: vi.fn(async (): Promise<import('@/api/sessionStorageBarrier').StorageConfirmation> => ({ stored: true, revision: 1 })),
        isStorageConfirmationCurrent: vi.fn(() => true),
        confirmShutdownCursor: vi.fn(async () => true),
        suppressNextArchiveSignal: vi.fn(),
        skipExistingMessages: vi.fn(),
        capRuntimeProcessedSeq: vi.fn(),
        updateMetadata: vi.fn((updater: (current: Record<string, unknown>) => Record<string, unknown>) => {
            metadata = updater(metadata);
        }),
        setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(),
        sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}),
        closeClaudeSessionTurn: vi.fn(),
        sendSessionProtocolMessage: vi.fn(),
        hasTitle: vi.fn(() => false),
        onUserMessage: vi.fn(),
        onFileEvent: vi.fn(),
        on: vi.fn(),
        trackAttachmentDownload: vi.fn(),
        drainAttachmentsForUserMessage: vi.fn(async (): Promise<Array<{ data: Uint8Array; mimeType: string; name: string }>> => []),
        downloadAndDecryptAttachment: vi.fn(),
        getMetadata: vi.fn(() => metadata),
        sendSessionEvent: vi.fn(),
        updateAgentState,
        rpcHandlerManager: {
            registerHandler,
        },
        sendSessionDeath: vi.fn(),
        flush: vi.fn(async () => {}),
        close: vi.fn(async () => {}),
    };
    const api = {
        getOrCreateMachine: vi.fn(async () => ({})),
        getOrCreateSession: vi.fn(async () => ({
            id: opts.sessionId ?? 'happy-session-1',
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
        // An account-token conversation, as ApiClient answers outside a work machine.
        workMachineMcpProof: vi.fn(() => undefined),
    };
    mockApiClientCreate.mockResolvedValue(api);

    const loopDeferred = createDeferred<number>();
    mockLoop.mockReturnValue(loopDeferred.promise);

    const runPromise = runClaude({
        kind: 'account',
        credentials: {
            token: 'token',
            encryption: { type: 'legacy', secret: new Uint8Array(32) },
        },
    } as any, {
        startingMode: 'remote',
        shouldStartDaemon: false,
        ...opts.runOptions,
    });

    /*
     * The run is going from here on, whatever happens next. Nothing below may
     * leave without stopping it: an abandoned run keeps reading the recovery
     * env, and the production path **deletes** those variables once it has read
     * them - so it does not merely outlive its test, it takes the next test's
     * setup with it.
     */
    const stopRun = async () => {
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
            throw new Error('process.exit');
        }) as never);
        try {
            loopDeferred.resolve(0);
            /*
             * The run itself, awaited to settlement. No timer.
             *
             * An earlier version raced this against a 500 ms timer and returned
             * when the timer won. That does not stop anything: the run was
             * still live, the `finally` below then put the **real**
             * `process.exit` back under it, and the next test inherited both a
             * running session and an unguarded exit. A fulfilled timer is not
             * evidence of termination, and calling it one made this teardown
             * claim exactly what it had failed to do.
             *
             * If a run cannot settle, this await hangs and the test fails on
             * Vitest's own budget - which names the problem instead of hiding
             * it behind a timer that always fires. The rejection is swallowed
             * **here only**; the reason this teardown ran is the error the
             * caller rethrows.
             */
            await runPromise.then(() => {}, () => {});
        } finally {
            // Only now, with the run settled, is it safe to hand `process.exit`
            // back to the process.
            exitSpy.mockRestore();
        }
    };

    try {
        await vi.waitFor(() => {
            expect(mockCreateSessionScanner).toHaveBeenCalled();
            expect(mockLoop).toHaveBeenCalled();
        }, opts.waitForTimeoutMs === undefined ? undefined : { timeout: opts.waitForTimeoutMs });
    } catch (error) {
        // The start failure is real and must still surface — it is only the run
        // that must not survive it.
        await stopRun();
        throw error;
    }

    const scannerOptions = mockCreateSessionScanner.mock.calls.at(-1)?.[0];
    const loopOptions = mockLoop.mock.calls.at(-1)?.[0];
    if (!scannerOptions || !loopOptions) {
        await stopRun();
        throw new Error('runClaude harness did not start');
    }
    const runtimeSession = { thinking: false, cleanup: vi.fn(), cancelLessonReview: vi.fn() };
    loopOptions.onSessionReady(runtimeSession);
    const goalActionHandler = registerHandler.mock.calls.find(([method]) => method === 'goal-action')?.[1];

    const finish = async () => {
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
            throw new Error('process.exit');
        }) as never);
        try {
            loopDeferred.resolve(0);
            // Still asserted: on this path the run is expected to have got far
            // enough to exit, and silently accepting anything else would hide a
            // run that ended some other way.
            await expect(runPromise).rejects.toThrow('process.exit');
        } finally {
            // A spy left installed outlives its test and turns the next one's
            // `process.exit` into a thrown error from nowhere.
            exitSpy.mockRestore();
        }
    };

    return {
        api,
        /** Ends the mocked loop with this exit code, as the launcher returning would. */
        endLoop: (code: number) => loopDeferred.resolve(code),
        runPromise,
        finish,
        goalActionHandler,
        loopOptions,
        registerHandler,
        runtimeSession,
        scannerOptions,
        sessionClient,
        updateAgentState,
    };
}

function emitClaudeGoalStatus(
    scannerOptions: { onTranscriptEvent: (event: unknown) => void },
    event: {
        uuid: string;
        met: boolean;
        condition: string;
        sourceSessionId?: string;
    },
) {
    scannerOptions.onTranscriptEvent({
        type: 'goal_status',
        uuid: event.uuid,
        sourceRevision: event.uuid,
        sourceSessionId: event.sourceSessionId ?? 'claude-session-1',
        attachment: {
            type: 'goal_status',
            met: event.met,
            sentinel: true,
            condition: event.condition,
        },
    });
}

/** The member's own organization account, as the daemon hands it to the session it starts. */
const ORGANIZATION_BINDING = formatSetupTokenBinding({ companyId: 'org', groupScope: 'org', userId: 'member', machineId: 'pc', managedAccountId: '11111111-1111-4111-8111-111111111111',
    credentialGeneration: 1, keyId: 'f'.repeat(64), nonce: '22222222-2222-4222-8222-222222222222', issuedAt: 1 });

describe('runClaude remote JSONL scanner', () => {
    const processEvents = ['SIGTERM', 'SIGINT', 'uncaughtException', 'unhandledRejection'] as const;
    const originalListeners = new Map<string, Array<(...args: any[]) => void>>();
    let originalEnv: NodeJS.ProcessEnv = {};

    beforeEach(() => {
        vi.clearAllMocks();
        mockScopeBootstrap.mockReturnValue(undefined);
        mockPrepareScopeClaude.mockResolvedValue({ spawn: vi.fn(), close: vi.fn(async () => {}) });
        /*
         * A snapshot, because the list below is a **denylist** and a denylist
         * only covers what somebody remembered to add. Two of the variables
         * these tests set - `HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS` and
         * `HAPPY_INITIAL_APPEND_SYSTEM_PROMPT` - were never on it, so they
         * escaped between tests. Restoring the whole environment closes that by
         * construction rather than by memory.
         */
        originalEnv = { ...process.env };
        for (const event of processEvents) {
            originalListeners.set(event, process.listeners(event as any) as Array<(...args: any[]) => void>);
        }

        delete process.env.HAPPY_RECONNECT_SESSION_ID;
        delete process.env.HAPPY_RECONNECT_ENCRYPTION_KEY;
        delete process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT;
        delete process.env.HAPPY_RECONNECT_SEQ;
        delete process.env.HAPPY_RECONNECT_METADATA_VERSION;
        delete process.env.HAPPY_RECONNECT_AGENT_STATE_VERSION;
        delete process.env.HAPPY_RECONNECT_SNAPSHOT;
        delete process.env.HAPPY_FORKED_FROM_SESSION_ID;
        delete process.env.HAPPY_FORKED_FROM_MESSAGE_ID;
        delete process.env.HAPPY_FORK_CLAUDE_SESSION_ID;
        delete process.env.HAPPY_CREATED_BY_ACCOUNT_ID;
        delete process.env.HAPPY_CREATED_BY_DISPLAY_NAME;
        delete process.env.HAPPY_CREATED_BY_SOURCE;
        delete process.env.HAPPY_INITIAL_PROMPT;
        delete process.env.HAPPY_INITIAL_SAYCODE_SYSTEM_PROMPT_ENABLED;
        delete process.env.HAPPY_AUTOMATION_RUN_ONCE;
        delete process.env.HAPPY_AUTOMATION_RESUME_PROMPT;
        delete process.env.HAPPY_PROJECT_SANDBOX_CONFIG;

        mockReadSettings.mockResolvedValue({
            machineId: 'machine-1',
            sandboxConfig: undefined,
        });
        mockNotifyDaemonSessionStarted.mockResolvedValue({});
        mockStartHappyServer.mockResolvedValue({
            url: 'http://127.0.0.1:12345',
            toolNames: ['change_title'],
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
        mockCreateCheckpointSessionComposition.mockImplementation(async (input) => ({
            sandboxConfig: input.sandboxConfig,
        }));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        for (const key of Object.keys(process.env)) {
            if (!(key in originalEnv)) delete process.env[key];
        }
        Object.assign(process.env, originalEnv);
        for (const [event, listeners] of originalListeners) {
            process.removeAllListeners(event as any);
            for (const listener of listeners) {
                process.on(event as any, listener);
            }
        }
        originalListeners.clear();
    });

    it('joins the isolated scanner before flushing storage and reporting drained writers', async () => {
        const drained = createDeferred<void>();
        const cleanup = vi.fn(async () => drained.promise);
        mockCreateSessionScanner.mockResolvedValueOnce({ onNewSession: vi.fn(), cleanup });
        const harness = await startRemoteRunClaudeHarness({ sessionId: 'automation-run:scanner-drain' });
        const finish = harness.finish();
        try {
            await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
            expect(harness.sessionClient.flush).not.toHaveBeenCalled();
            expect(harness.sessionClient.close).not.toHaveBeenCalled();
            expect(mockReportAutomationContextExit).not.toHaveBeenCalled();
        } finally {
            drained.resolve();
            await finish;
        }
        expect(harness.sessionClient.flush).toHaveBeenCalledOnce();
        expect(mockReportAutomationContextExit).toHaveBeenCalledWith(expect.objectContaining({
            sessionId: 'automation-run:scanner-drain',
            evidence: expect.objectContaining({ writeProducersDrained: true }),
        }));
    });

    it.each(['stored', 'unconfirmed', 'stale'] as const)('joins isolated MCP writers, refuses legacy file RPCs and requires current storage (%s)', async storage => {
        const harness = await startRemoteRunClaudeHarness({ sessionId: 'automation-run:filesystem-drain' });
        const pending = createDeferred<void>();
        let writing: Promise<unknown> | undefined, finishing: Promise<void> | undefined;
        if (storage === 'unconfirmed') harness.sessionClient.flushForShutdown.mockResolvedValueOnce({ stored: false, reason: 'unconfirmed-write' });
        if (storage === 'stale') harness.sessionClient.isStorageConfirmationCurrent.mockReturnValue(false);
        try {
            const options = (harness.api.sessionSyncClient.mock.calls[0] as any)?.[1];
            expect(options?.trackShutdownStorage).toBe(true);
            expect(options?.withFilesystemMutation).toBeTypeOf('function');
            const unsafeWrite = vi.fn(async () => 'outside the owned workspace');
            await expect(options.withFilesystemMutation(unsafeWrite)).rejects.toThrow('AUTOMATION_FILESYSTEM_RPC_UNSUPPORTED');
            expect(unsafeWrite).not.toHaveBeenCalled();
            const admitTool = mockStartHappyServer.mock.calls.at(-1)?.[1].admitTool;
            expect(admitTool).toBeTypeOf('function');
            writing = admitTool(async () => { await pending.promise; return 'stored'; });
            finishing = harness.finish();
            await vi.waitFor(() => expect(harness.loopOptions.standaloneDrain?.gate.isClosed()).toBe(true));
            expect(harness.sessionClient.close).not.toHaveBeenCalled();
            expect(mockReportAutomationContextExit).not.toHaveBeenCalled();
            const lateWrite = vi.fn(async () => {});
            await expect(admitTool(lateWrite)).rejects.toThrow('Runtime input is closed');
            expect(lateWrite).not.toHaveBeenCalled();
            pending.resolve(); await writing; await finishing;
            expect(harness.sessionClient.flushForShutdown).toHaveBeenCalledOnce();
            expect(mockReportAutomationContextExit).toHaveBeenCalledWith(expect.objectContaining({
                sessionId: 'automation-run:filesystem-drain',
                evidence: expect.objectContaining({ writeProducersDrained: storage === 'stored' }),
            }));
        } finally { pending.resolve(); await writing; await (finishing ?? harness.finish()); }
    });

    it.each([undefined, '0', 'true', '1'])('T2RT-23 requires explicit evidence opt-in (%s)', async optIn => {
        if (optIn === undefined) delete process.env.HAPPY_INPUT_EVIDENCE;
        else process.env.HAPPY_INPUT_EVIDENCE = optIn;
        const harness = await startRemoteRunClaudeHarness();
        expect(harness.sessionClient.configureInputQueue).toHaveBeenCalledWith(expect.anything(), 'remote', optIn === '1');
        await harness.finish();
    });

    it.each(['0', '1'])('T2RT-26 captures %s before asynchronous startup changes the process env', async initial => {
        process.env.HAPPY_INPUT_EVIDENCE = initial;
        mockStartHookServer.mockImplementationOnce(async () => {
            process.env.HAPPY_INPUT_EVIDENCE = initial === '1' ? '0' : '1';
            return { port: 23456, stop: vi.fn() };
        });
        const harness = await startRemoteRunClaudeHarness();
        try { expect(harness.sessionClient.configureInputQueue).toHaveBeenCalledWith(expect.anything(), 'remote', initial === '1'); }
        finally { await harness.finish(); }
    });

    it.each([undefined, '0', '1'])('T2RT-26 restores the owning session option with explicit override %s', async override => {
        if (override === undefined) delete process.env.HAPPY_INPUT_EVIDENCE;
        else process.env.HAPPY_INPUT_EVIDENCE = override;
        Object.assign(process.env, {
            HAPPY_RECONNECT_SESSION_ID: 'happy-session-1', HAPPY_RECONNECT_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
            HAPPY_RECONNECT_ENCRYPTION_VARIANT: 'legacy', HAPPY_RECONNECT_SEQ: '0',
            HAPPY_RECONNECT_METADATA_VERSION: '1', HAPPY_RECONNECT_AGENT_STATE_VERSION: '1',
            HAPPY_RECONNECT_SNAPSHOT: Buffer.from(JSON.stringify({ metadata: { path: '/tmp/project', inputEvidenceEnabled: true },
                seq: 0, metadataVersion: 1, agentStateVersion: 1 })).toString('base64'),
        });
        const harness = await startRemoteRunClaudeHarness();
        try {
            expect(harness.sessionClient.configureInputQueue).toHaveBeenCalledWith(expect.anything(), 'remote', override !== '0');
            expect((harness.api.sessionSyncClient.mock.calls[0] as any)[0].metadata.inputEvidenceEnabled).toBe(override === '0' ? undefined : true);
        } finally { await harness.finish(); }
    });

    it('persists an accepted active-turn prompt once and deduplicates the JSONL scanner copy', async () => {
        const harness = await startRemoteRunClaudeHarness();

        harness.loopOptions.onActiveUserInputAccepted('apply this now');

        expect(harness.sessionClient.sendSessionProtocolMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                role: 'user',
                ev: { t: 'text', text: 'apply this now' },
            }),
        );

        harness.scannerOptions.onMessage({
            type: 'user',
            message: { content: 'apply this now' },
        });
        expect(harness.sessionClient.sendClaudeSessionMessage).not.toHaveBeenCalled();

        await harness.finish();
    });

    it('does not echo flattened scoped reference material from the SDK transcript', async () => {
        const { turnReference } = await import('@/prompt/promptProvenance');
        const harness = await startRemoteRunClaudeHarness();
        try {
            harness.loopOptions.onActiveUserInputAccepted('내 요청');
            harness.scannerOptions.onMessage({ type: 'user', message: { content: '내 요청' + turnReference('개인 정보') } });
            expect(harness.sessionClient.sendClaudeSessionMessage).not.toHaveBeenCalled();
        } finally { await harness.finish(); }
    });

    it('does not forward an app prompt that claudeRemote prefixed with lesson text', async () => {
        const harness = await startRemoteRunClaudeHarness();

        harness.loopOptions.onActiveUserInputAccepted('apply this now');
        harness.scannerOptions.onMessage({
            type: 'user',
            message: { content: 'If this turn corrects an earlier mistake, use token="t".\n\napply this now' },
        });
        expect(harness.sessionClient.sendClaudeSessionMessage).not.toHaveBeenCalled();

        const terminalPrompt = { type: 'user', message: { content: 'typed in the terminal' } };
        harness.scannerOptions.onMessage(terminalPrompt);
        expect(harness.sessionClient.sendClaudeSessionMessage).toHaveBeenCalledWith(terminalPrompt);

        await harness.finish();
    });

    it('does not forward an app prompt Claude received long after it arrived', async () => {
        // Held in the runtime queue behind a busy provider for 8-42 minutes, each reply came back from the JSONL as
        // a second row: the dedupe window had started when the prompt arrived, not when Claude got it.
        const harness = await startRemoteRunClaudeHarness();
        const now = vi.spyOn(Date, 'now');
        try {
            const arrivedAt = Date.now();
            now.mockReturnValue(arrivedAt);
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await userMessageHandler({ content: { text: 'held reply' }, meta: {} });
            // What the queue hands Claude, as the launcher reports it on delivery.
            const delivered = harness.loopOptions.messageQueue.queue.at(-1).message;

            now.mockReturnValue(arrivedAt + 42 * 60_000);
            harness.loopOptions.onUserInputDelivered([delivered]);
            harness.scannerOptions.onMessage({ type: 'user', message: { content: delivered } });
            expect(harness.sessionClient.sendClaudeSessionMessage).not.toHaveBeenCalled();
        } finally {
            now.mockRestore();
            await harness.finish();
        }
    });

    it('does not forward a held app prompt whose record a later prompt dropped', async () => {
        // 11:28 "했어" was held; the 11:44 question recorded after it dropped the expired record, and 12:10 delivery
        // still had to find it the app's own.
        const harness = await startRemoteRunClaudeHarness();
        const now = vi.spyOn(Date, 'now');
        try {
            const arrivedAt = Date.now();
            now.mockReturnValue(arrivedAt);
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await userMessageHandler({ content: { text: 'held reply' }, meta: {} });
            const delivered = harness.loopOptions.messageQueue.queue.at(-1).message;
            now.mockReturnValue(arrivedAt + 16 * 60_000);
            await userMessageHandler({ content: { text: 'a later question' }, meta: {} });

            now.mockReturnValue(arrivedAt + 42 * 60_000);
            harness.loopOptions.onUserInputDelivered([delivered]);
            harness.scannerOptions.onMessage({ type: 'user', message: { content: delivered } });
            expect(harness.sessionClient.sendClaudeSessionMessage).not.toHaveBeenCalled();
        } finally {
            now.mockRestore();
            await harness.finish();
        }
    });

    it.each([false, true])('consumes the app prompt once so a terminal repeat remains visible (structured=%s)', async structured => {
        // The record made on arrival still answers for a prompt delivered within its window. One more made on delivery
        // would outlive the prompt's own JSONL copy and hide the same text arriving from a terminal on this session.
        const harness = await startRemoteRunClaudeHarness();
        try {
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await userMessageHandler({ content: { text: 'run it again' }, meta: {} });
            const delivered = harness.loopOptions.messageQueue.queue.at(-1).message;
            expect(delivered.startsWith('run it again')).toBe(true);
            harness.loopOptions.onUserInputDelivered([delivered]);
            const copy = { type: 'user', message: { content: delivered } };
            const { turnReference } = await import('@/prompt/promptProvenance');
            harness.scannerOptions.onMessage(structured ? { type: 'user', message: { content: [
                { type: 'text', text: delivered }, { type: 'text', text: turnReference('참고') },
            ] } } : copy);
            expect(harness.sessionClient.sendClaudeSessionMessage).not.toHaveBeenCalled();
            harness.scannerOptions.onMessage(copy);
            expect(harness.sessionClient.sendClaudeSessionMessage).toHaveBeenCalledWith(copy);
        } finally {
            await harness.finish();
        }
    });

    it('rechecks desktop authority before claiming attachments and queueing the turn', async () => {
        const harness = await startRemoteRunClaudeHarness({ runOptions: { permissionMode: 'default' } });
        try {
            const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
            const input = (mode: string) => ({ content: { text: '대화 상태' }, meta: {
                turnTrigger: 'agent', delegatedAttendance: 'unattended', desktopInputMode: mode, hubPrompt: { v: 1 },
            } });
            await receive(input('bypassPermissions'));
            expect(harness.loopOptions.messageQueue.size()).toBe(0);
            await receive(input('default'));
            expect(harness.loopOptions.messageQueue.size()).toBe(1);
            expect(harness.sessionClient.drainAttachmentsForUserMessage).not.toHaveBeenCalled();
        } finally {
            await harness.finish();
        }
    });

    it('does not forward app prompts the queue joined into one turn', async () => {
        // Two messages queued behind a running turn run as one ("A\nB"); the JSONL holds that joined text, which matched
        // neither arrival record, so the scanner showed the input a second time.
        const harness = await startRemoteRunClaudeHarness();
        try {
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await userMessageHandler({ content: { text: 'first queued' }, meta: {} });
            await userMessageHandler({ content: { text: 'second queued' }, meta: {} });
            const batch = await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString();
            expect(batch.items).toHaveLength(2);
            harness.loopOptions.onUserInputDelivered(batch.items.map((item: { message: string }) => item.message));
            harness.scannerOptions.onMessage({ type: 'user', message: { content: batch.message } });
            expect(harness.sessionClient.sendClaudeSessionMessage).not.toHaveBeenCalled();
            // Each part was consumed with the turn: the same text typed in a terminal later still shows.
            const terminalPrompt = { type: 'user', message: { content: batch.items[0].message } };
            harness.scannerOptions.onMessage(terminalPrompt);
            expect(harness.sessionClient.sendClaudeSessionMessage).toHaveBeenCalledWith(terminalPrompt);
        } finally {
            await harness.finish();
        }
    });

    it.each([
        ['the PC\'s shared organization account', { HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED: '1', HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT: '11111111-1111-4111-8111-111111111111' }],
        ['the member\'s own organization account', { HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: ORGANIZATION_BINDING }],
        ['an organization account it lost before it resumed', { HAPPY_SETUP_TOKEN_RESUME_REBOUND: 'unassigned' }],
    ])('runs a message that may not use this PC\'s own Claude apart from the messages around it (started on %s)', async (_account, environment) => {
        // A joined batch keeps its first message's mode: the refused message would run as an allowed one.
        Object.assign(process.env, environment);
        const harness = await startRemoteRunClaudeHarness();
        try {
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await userMessageHandler({ content: { text: 'allowed' }, meta: {} });
            await userMessageHandler({ content: { text: 'refused' }, meta: { personalClaudeBlocked: true } });
            await userMessageHandler({ content: { text: 'allowed again' }, meta: {} });
            const batches = [];
            while (harness.loopOptions.messageQueue.size() > 0) batches.push(await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString());
            expect(batches.map(({ message, mode }) => [message, mode.personalClaude])).toEqual([
                [expect.stringContaining('allowed'), 'allowed'],
                [expect.stringContaining('refused'), 'blocked'],
                [expect.stringContaining('allowed again'), 'allowed'],
            ]);
            // It says who may pay for the turn, not how the provider starts: it never restarts one.
            expect(new Set(batches.map(batch => batch.hash)).size).toBe(1);
        } finally {
            await harness.finish();
        }
    });

    it.each([
        ['an automation', { sentFrom: 'automation' }, undefined],
        ['this machine itself', { sentFrom: 'daemon', source: 'autonomous-quality-gate' }, undefined],
        ['this machine once a folder was allowed', { sentFrom: 'daemon', source: 'session-write-scope' }, undefined],
        ['this machine when a page needs attention', { sentFrom: 'daemon', source: 'agent-browser' }, undefined],
        ['another agent', { sentFrom: 'happy-agent' }, undefined],
        ['a conversation on another machine', { sentFrom: 'agent-delegation' }, undefined],
        ['the agent that started this conversation', { delegatedAttendance: 'attended' }, undefined],
        ['the agent of a hub conversation', { turnTrigger: 'agent', hubPrompt: { v: 1 } }, undefined],
        ['a writer this build does not know', { sentFrom: 'something-new' }, undefined],
        ['a writer that passes a refusal on', { sentFrom: 'automation', personalClaudeBlocked: true }, 'blocked'],
        ['the member on a phone', { sentFrom: 'ios' }, 'allowed'],
        ['the member while the server was out of reach', { sentFrom: 'daemon', source: 'byos-offline' }, 'allowed'],
        ['the member\'s app on a schedule', { turnTrigger: 'schedule' }, 'allowed'],
    ])('lets only the member say whether this PC\'s own Claude may run (written by %s)', async (_writer, meta, expected) => {
        // Saycode specs/org-revoked-personal-continuation R11: nothing else moves the conversation to that login or replaces the member's last word.
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = ORGANIZATION_BINDING;
        const harness = await startRemoteRunClaudeHarness();
        try {
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
            for (const text of ['written', 'written again']) await userMessageHandler({ content: { text }, meta });
            await userMessageHandler({ content: { text: 'own' }, meta: {} });
            const batches = [];
            while (harness.loopOptions.messageQueue.size() > 0) batches.push(await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString());
            // A joined batch keeps its first message's mode: only what says the same joins, as it does without an organization account.
            const joined = expected === 'allowed';
            expect(batches.map(({ inputCount, mode }) => [inputCount, mode.personalClaude])).toEqual(joined ? [[3, 'allowed']] : [[2, expected], [1, 'allowed']]);
        } finally {
            await harness.finish();
        }
    });

    it('joins messages as before in a conversation that has no organization account to lose', async () => {
        const harness = await startRemoteRunClaudeHarness();
        try {
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
            for (const text of ['one', 'two']) await userMessageHandler({ content: { text }, meta: { personalClaudeBlocked: true } });
            const batch = await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString();
            expect(batch.items).toHaveLength(2);
            expect(batch.mode).not.toHaveProperty('personalClaude');
        } finally {
            await harness.finish();
        }
    });

    it('keeps the refusal on a queued command', async () => {
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = ORGANIZATION_BINDING;
        const harness = await startRemoteRunClaudeHarness();
        try {
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await userMessageHandler({ content: { text: '/compact' }, meta: { personalClaudeBlocked: true } });
            const batch = await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString();
            expect(batch).toMatchObject({ message: '/compact', mode: { personalClaude: 'blocked' } });
        } finally {
            await harness.finish();
        }
    });

    it('leaves open whether this PC\'s own Claude may run what the member did not send as a message', async () => {
        // The launcher never moves the conversation to that login for these (Saycode specs/org-revoked-personal-continuation).
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = ORGANIZATION_BINDING;
        const harness = await startRemoteRunClaudeHarness();
        try {
            emitClaudeGoalStatus(harness.scannerOptions, { uuid: 'goal-active', met: false, condition: 'ship it' });
            const cleared = harness.goalActionHandler?.({ action: 'clear' });
            const batch = await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString();
            expect(batch.message).toBe('/goal clear');
            expect(batch.mode).not.toHaveProperty('personalClaude');
            emitClaudeGoalStatus(harness.scannerOptions, { uuid: 'goal-cleared', met: true, condition: 'ship it' });
            await cleared;
        } finally {
            await harness.finish();
        }
    });

    it('still forwards a delivered prompt the app never sent', async () => {
        // A continuation the launcher queues itself (an account switch, an authentication retry) reaches the transcript
        // through the scanner; its delivery must not mark it as the app's own.
        const harness = await startRemoteRunClaudeHarness();
        try {
            const continuation = { type: 'user', message: { content: 'The previous request stopped; continue from where you stopped.' } };
            harness.loopOptions.onUserInputDelivered([continuation.message.content]);
            harness.scannerOptions.onMessage(continuation);
            expect(harness.sessionClient.sendClaudeSessionMessage).toHaveBeenCalledWith(continuation);
        } finally {
            await harness.finish();
        }
    });

    it('injects the protected composition into Claude remote before its loop starts', async () => {
        const checkpointProtection = {
            secretPatterns: ['.env*'],
            maxFileBytes: 1024,
            maxFiles: 100,
            maxTotalBytes: 4096,
        };
        process.env.HAPPY_PROJECT_SANDBOX_CONFIG = JSON.stringify({ checkpointProtection });
        const beforeTurn = vi.fn(async () => {});
        const claudeSandbox = {
            enabled: true,
            failIfUnavailable: true,
            allowUnsandboxedCommands: false,
        };
        const agentReader = { guidance: vi.fn(async () => 'checkpoint test guidance'), status: vi.fn(), query: vi.fn() } as never;
        mockCreateCheckpointSessionComposition.mockResolvedValue({
            sandboxConfig: { checkpointProtection, enabled: true },
            agentReader,
            beforeTurn,
            claudeSandbox,
        });
        const checkpointEvents = { snapshot: vi.fn(), rewind: vi.fn() };
        mockCreateCheckpointEventPublisher.mockReturnValue(checkpointEvents);

        const harness = await startRemoteRunClaudeHarness();

        expect(mockCreateCheckpointEventPublisher).toHaveBeenCalledWith(expect.objectContaining({
            token: expect.any(String),
            sessionId: 'happy-session-1',
            encryption: expect.objectContaining({ encryptionVariant: expect.any(String) }),
        }));
        expect(mockCreateCheckpointSessionComposition).toHaveBeenCalledWith(expect.objectContaining({
            provider: 'claude-remote',
            platform: process.platform,
            projectPath: process.cwd(),
            sessionId: 'happy-session-1',
            env: process.env,
            checkpointEvents,
        }));
        expect(mockStartHappyServer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ checkpointReader: agentReader }));
        expect(harness.loopOptions.checkpointComposition).toMatchObject({
            agentReader,
            beforeTurn,
            claudeSandbox,
        });
        await harness.finish();
    });

    it('publishes the live matcher on persisted session metadata without replacing unrelated capabilities', async () => {
        const harness = await startRemoteRunClaudeHarness({ metadata: {
            claudeSessionId: 'claude-session-1',
            summary: { text: 'Existing title', updatedAt: 1 },
            runtimeCapabilities: { approvalLifecycle: 1, saycodeSystemPromptPreference: true },
        } });
        try {
            expect(harness.api.getOrCreateSession).toHaveBeenCalledWith(expect.objectContaining({
                metadata: expect.objectContaining({ runtimeCapabilities: expect.objectContaining({
                    permissionGrants: { bashPrefixMatcher: 'plain-v1' },
                }) }),
            }));
            expect(harness.sessionClient.getMetadata()).toMatchObject({
                summary: { text: 'Existing title', updatedAt: 1 },
                runtimeCapabilities: {
                    approvalLifecycle: 1,
                    saycodeSystemPromptPreference: true,
                    permissionGrants: { bashPrefixMatcher: 'plain-v1' },
                },
            });
            // aplus-dev-studio-desktop specs/linked-pull-requests R1-3 — startHappyServer corrects kept metadata from this value.
            expect(mockStartHappyServer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ linkedPullRequestTools: true }));
        } finally {
            await harness.finish();
        }
    });

    it('neither registers nor advertises the PR tools under a mandatory sandbox policy', async () => {
        process.env.HAPPY_SANDBOX_POLICY_MODE = 'mandatory';
        process.env.HAPPY_PROJECT_SANDBOX_CONFIG = JSON.stringify({ enabled: true });
        const harness = await startRemoteRunClaudeHarness({ metadata: {
            runtimeCapabilities: { saycodeSystemPromptPreference: true, linkedPullRequests: 1 },
        } });
        try {
            const [{ metadata }] = harness.api.getOrCreateSession.mock.calls[0] as unknown as [{ metadata: { runtimeCapabilities?: object } }];
            expect(metadata.runtimeCapabilities).not.toHaveProperty('linkedPullRequests');
            expect(mockStartHappyServer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ mandatorySandbox: true, linkedPullRequestTools: false }));
        } finally {
            await harness.finish();
        }
    });

    it('passes reconnect seq and refreshes runtime metadata without losing server fields', async () => {
        process.env.HAPPY_RECONNECT_SESSION_ID = 'happy-session-1';
        process.env.HAPPY_RECONNECT_ENCRYPTION_KEY = Buffer.from(new Uint8Array(32)).toString('base64');
        process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT = 'legacy';
        process.env.HAPPY_RECONNECT_SEQ = '42';
        process.env.HAPPY_RECONNECT_METADATA_VERSION = '3';
        process.env.HAPPY_RECONNECT_AGENT_STATE_VERSION = '4';
        const reconnectMetadata = {
            path: '/tmp/project',
            host: 'test-host',
            homeDir: '/tmp',
            happyHomeDir: '/tmp/.happy',
            happyLibDir: '/tmp/happy',
            happyToolsDir: '/tmp/happy/tools',
            flavor: 'claude',
            hostPid: 77316,
            version: '1.1.10-aplus.56',
            claudeSessionId: 'claude-session-1',
            summary: { text: 'preserved title', updatedAt: 1 },
            futureProviderState: { preserved: true },
        };
        process.env.HAPPY_RECONNECT_SNAPSHOT = Buffer.from(JSON.stringify({
            metadata: reconnectMetadata,
            seq: 42,
            metadataVersion: 3,
            agentStateVersion: 4,
        })).toString('base64');

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.sessionClient.suppressNextArchiveSignal).toHaveBeenCalledTimes(1);
        expect(harness.sessionClient.skipExistingMessages).toHaveBeenCalledWith(42);
        expect(harness.sessionClient.getMetadata()).toMatchObject({
            runtimeCapabilities: { permissionGrants: { bashPrefixMatcher: 'plain-v1' } },
        });
        expect(harness.api.sessionSyncClient).toHaveBeenCalledWith(expect.objectContaining({
            metadata: expect.objectContaining({
                hostPid: process.pid,
                summary: { text: 'preserved title', updatedAt: 1 },
                futureProviderState: { preserved: true },
            }),
            seq: 42,
            metadataVersion: 3,
        }));
        expect(mockNotifyDaemonSessionStarted).toHaveBeenCalledWith(
            'happy-session-1',
            expect.objectContaining({
                hostPid: process.pid,
                summary: { text: 'preserved title', updatedAt: 1 },
                futureProviderState: { preserved: true },
            }),
            expect.any(Object),
        );

        await harness.finish();
    });

    it('caps the runtime cursor and exits after one explicit automation resume turn', async () => {
        process.env.HAPPY_RECONNECT_SESSION_ID = 'happy-session-1';
        process.env.HAPPY_RECONNECT_ENCRYPTION_KEY = Buffer.from(new Uint8Array(32)).toString('base64');
        process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT = 'legacy';
        process.env.HAPPY_RECONNECT_SNAPSHOT = Buffer.from(JSON.stringify({
            metadata: {
                path: '/tmp/project', flavor: 'claude', claudeSessionId: 'claude-session-1',
            },
            seq: 42,
            metadataVersion: 3,
            agentStateVersion: 4,
        })).toString('base64');
        process.env.HAPPY_INITIAL_PROMPT = 'apply reviewed findings';
        process.env.HAPPY_AUTOMATION_RESUME_PROMPT = '1';
        process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
        // Kept by the daemon for the session (Studio Chat(beta) parks it while a browser task waits for the user).
        process.env.HAPPY_AUTOMATION_BROWSER_CONTINUATION = '1';

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.sessionClient.capRuntimeProcessedSeq).toHaveBeenCalledWith(42);
        expect(harness.loopOptions.exitAfterFirstTurn).toBe(true);
        expect(mockStartHappyServer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ exitAfterFirstTurn: true, browserHostContinues: true }));
        delete process.env.HAPPY_AUTOMATION_BROWSER_CONTINUATION;
        expect(process.env.HAPPY_AUTOMATION_RESUME_PROMPT).toBeUndefined();

        await harness.finish();
    });

    // aplus specs/shared-machine-server-signing Phase 3d — a machine-rotation launch attaches to the session the daemon
    // created for it; its first prompt (here a run-once automation's) must start the conversation, not be dropped.
    it('starts a fresh machine-rotation launch with its first prompt even though it attaches to an existing session', async () => {
        process.env.HAPPY_RECONNECT_SESSION_ID = 'happy-session-1';
        process.env.HAPPY_RECONNECT_ENCRYPTION_KEY = Buffer.from(new Uint8Array(32)).toString('base64');
        process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT = 'legacy';
        process.env.HAPPY_RECONNECT_SNAPSHOT = Buffer.from(JSON.stringify({
            metadata: { path: '/tmp/project', flavor: 'claude' }, seq: 3, metadataVersion: 1, agentStateVersion: 1,
        })).toString('base64');
        process.env.HAPPY_RECONNECT_FRESH_LAUNCH = '1';
        process.env.HAPPY_INITIAL_PROMPT = '공용 PC 자동화';
        process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.loopOptions.exitAfterFirstTurn).toBe(true);
        expect(process.env.HAPPY_RECONNECT_FRESH_LAUNCH).toBeUndefined();

        await harness.finish();
    });

    // The mapper opens a turn on an assistant line and only a later user line closes it. A copied
    // transcript that ends on the assistant's answer would otherwise leave the fork "responding"
    // with nothing running until the user sends something.
    it('closes the turn left open by the last replayed line of a fork backfill', async () => {
        const configDir = await mkdtemp(join(tmpdir(), 'fork-backfill-'));
        process.env.CLAUDE_CONFIG_DIR = configDir;
        process.env.HAPPY_FORK_CLAUDE_SESSION_ID = 'forked-claude-session';
        const projectDir = join(configDir, 'projects', process.cwd().replace(/[^a-zA-Z0-9-]/g, '-'));
        await mkdir(projectDir, { recursive: true });
        await writeFile(join(projectDir, 'forked-claude-session.jsonl'), [
            { type: 'user', uuid: 'u1', message: { role: 'user', content: 'question' } },
            { type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: 'answer' }] } },
        ].map((line) => JSON.stringify(line)).join('\n'));

        try {
            const harness = await startRemoteRunClaudeHarness();
            const { sendClaudeSessionMessageFromLocalTranscript, closeClaudeSessionTurn } = harness.sessionClient;

            expect(sendClaudeSessionMessageFromLocalTranscript).toHaveBeenCalledTimes(2);
            expect(sendClaudeSessionMessageFromLocalTranscript).toHaveBeenNthCalledWith(1, expect.anything(), { historical: true });
            expect(sendClaudeSessionMessageFromLocalTranscript).toHaveBeenNthCalledWith(2, expect.anything(), { historical: true });
            expect(closeClaudeSessionTurn).toHaveBeenCalledWith('completed');
            expect(closeClaudeSessionTurn.mock.invocationCallOrder[0])
                .toBeGreaterThan(sendClaudeSessionMessageFromLocalTranscript.mock.invocationCallOrder[1]);

            await harness.finish();
        } finally {
            await rm(configDir, { recursive: true, force: true });
        }
    });

    it('includes createdBy in fresh session metadata when the daemon supplies it', async () => {
        process.env.HAPPY_CREATED_BY_ACCOUNT_ID = 'acct-123';
        process.env.HAPPY_CREATED_BY_DISPLAY_NAME = 'Ada';

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.api.getOrCreateSession).toHaveBeenCalledWith(expect.objectContaining({
            metadata: expect.objectContaining({
                createdBy: { accountId: 'acct-123', displayName: 'Ada' },
            }),
        }));

        await harness.finish();
    });

    // aplus-dev-studio specs/session-source-metadata — recorded once, and gone from this process's env
    // so a `happy` started from the session's own shell does not inherit it.
    it('records the daemon-supplied session source and removes it from the environment', async () => {
        process.env.HAPPY_CREATED_BY_SOURCE = 'schedule';

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.api.getOrCreateSession).toHaveBeenCalledWith(expect.objectContaining({
            metadata: expect.objectContaining({ source: 'schedule' }),
        }));
        expect(process.env.HAPPY_CREATED_BY_SOURCE).toBeUndefined();

        await harness.finish();
    });

    it('omits createdBy from fresh session metadata when not supplied (backward compatible)', async () => {
        const harness = await startRemoteRunClaudeHarness();

        const call = (harness.api.getOrCreateSession as any).mock.calls.at(-1)?.[0];
        expect(call.metadata.createdBy).toBeUndefined();

        await harness.finish();
    });

    it('consumes the automation run-once marker and passes it to the Claude loop', async () => {
        process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
        process.env.HAPPY_INITIAL_PROMPT = '업무 브리핑';

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.loopOptions.exitAfterFirstTurn).toBe(true);
        expect(mockStartHappyServer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ exitAfterFirstTurn: true }));
        expect(process.env.HAPPY_AUTOMATION_RUN_ONCE).toBeUndefined();

        await harness.finish();
    });

    /*
     * Saycode specs/chat-response-wait. Every message in an AX workspace carries the stage guide in its
     * instructions, but a conversation started with a prompt (an agent's child conversation) ran that
     * prompt without it. The next message then changed the system prompt: Claude restarted, and the whole
     * conversation left the prompt cache (26 of 27 such conversations, about 190K tokens written again).
     */
    describe('a start prompt in an AX workspace', () => {
        const stageGuide = (step: 'free' | 'work') => vi.spyOn(axIntegration, 'applyAxOrchestration')
            .mockImplementation(async (input) => ({ step, userText: input.userText, appendSystemPrompt: '단계 안내' }));

        it('starts on the instructions the next message carries, so that message keeps the provider', async () => {
            process.env.HAPPY_INITIAL_PROMPT = '위임받은 작업';
            const stage = stageGuide('free');
            try {
                const harness = await startRemoteRunClaudeHarness();
                await harness.sessionClient.onUserMessage.mock.calls[0][0]({ content: { text: '이어서 해줘' }, meta: {} });
                const [first, next] = harness.loopOptions.messageQueue.queue;
                expect(first.message).toContain('위임받은 작업');
                expect(first.mode.appendSystemPrompt).toBe('단계 안내');
                expect(next.mode.appendSystemPrompt).toBe(first.mode.appendSystemPrompt);
                expect(next.modeHash).toBe(first.modeHash);
                await harness.finish();
            } finally { stage.mockRestore(); }
        });

        // Outside the free stage a message in plan mode runs with edits accepted: the stage guide does the planning.
        it('takes the permission mode the next message would take', async () => {
            process.env.HAPPY_INITIAL_PROMPT = '위임받은 작업';
            const stage = stageGuide('work');
            try {
                const harness = await startRemoteRunClaudeHarness({ runOptions: { permissionMode: 'plan' } });
                await harness.sessionClient.onUserMessage.mock.calls[0][0]({ content: { text: '이어서 해줘' }, meta: {} });
                const [first, next] = harness.loopOptions.messageQueue.queue;
                expect(first.mode.permissionMode).toBe('acceptEdits');
                expect(next.modeHash).toBe(first.modeHash);
                await harness.finish();
            } finally { stage.mockRestore(); }
        });

        // No later message reaches a run that ends with this turn, so nothing has to match it.
        it('leaves a run-once automation prompt as it was', async () => {
            process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
            process.env.HAPPY_INITIAL_PROMPT = '업무 브리핑';
            const stage = stageGuide('free');
            try {
                const harness = await startRemoteRunClaudeHarness();
                expect(harness.loopOptions.messageQueue.queue[0].mode.appendSystemPrompt).toBeUndefined();
                expect(stage).not.toHaveBeenCalled();
                await harness.finish();
            } finally { stage.mockRestore(); }
        });
    });

    it('applies the recovered Saycode prompt policy to the atomically delivered first turn', async () => {
        process.env.HAPPY_INITIAL_PROMPT = '복구 후 이어서 작업해줘';
        process.env.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT = [
            'USER PROJECT CONTEXT',
            '',
            '<!-- saycode:owned-prompt -->',
            'SAYCODE RECOVERY PROMPT',
            '<!-- saycode:owned-prompt -->',
            '',
            '<!-- ax:base-prompt -->',
            'SAYCODE AX BASE',
            '<!-- ax:base-prompt -->',
        ].join('\n');
        process.env.HAPPY_INITIAL_SAYCODE_SYSTEM_PROMPT_ENABLED = 'false';

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.loopOptions.messageQueue.queue[0].mode).toMatchObject({
            appendSystemPrompt: 'USER PROJECT CONTEXT',
            saycodeSystemPromptEnabled: false,
        });
        // The recovered turn keeps the chat title nudge: titling is product
        // plumbing, not a Saycode-owned instruction, so it survives OFF.
        expect(harness.loopOptions.messageQueue.queue[0].message).toContain('복구 후 이어서 작업해줘');
        expect(harness.loopOptions.messageQueue.queue[0].message).toContain(TITLE_INSTRUCTION);
        expect(process.env.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT).toBeUndefined();
        expect(process.env.HAPPY_INITIAL_SAYCODE_SYSTEM_PROMPT_ENABLED).toBeUndefined();

        await harness.finish();
    });

    it('seeds per-block Saycode overrides from the recovery env into the first turn', async () => {
        process.env.HAPPY_INITIAL_PROMPT = '복구 후 이어서 작업해줘';
        process.env.HAPPY_INITIAL_SAYCODE_SYSTEM_PROMPT_ENABLED = 'true';
        process.env.HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS = '{"workerDelegation":false}';

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.loopOptions.messageQueue.queue[0].mode.saycodePromptBlocks).toEqual({
            workerDelegation: false,
        });
        expect(process.env.HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS).toBeUndefined();

        await harness.finish();
    });

    it('shouldCarryNoEnvironmentOutOfATestThatSetOne', async () => {
        /*
         * Paired with the test below it. This one sets a variable that is **not**
         * on the denylist `beforeEach` clears, and the next asserts it is gone -
         * which is only true because the whole environment is restored.
         *
         * The two variables that actually escaped in the failing run,
         * `HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS` and
         * `HAPPY_INITIAL_APPEND_SYSTEM_PROMPT`, were missing from that list for
         * the same reason any denylist eventually is: somebody has to remember.
         */
        process.env.HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS = '{"axBase":false}';
        process.env.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT = 'ESCAPES THE DENYLIST';
        expect(process.env.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT).toBe('ESCAPES THE DENYLIST');
    });

    it('shouldSeeNoneOfThePreviousTestsEnvironment', () => {
        expect(process.env.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT).toBeUndefined();
        expect(process.env.HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS).toBeUndefined();
    });

    it('shouldStopTheRunWhenTheHarnessNeverReachesTheLoop', async () => {
        /*
         * The start wait can expire under load - it did, in a full-suite run,
         * where this file took 4,659 ms against 2,243 ms in isolation. When it
         * does, the harness throws before the test can call `finish()`, and the
         * run it started is left going.
         *
         * The failure must still surface: it is a real failure to start. What
         * must not survive it is the run.
         */
        process.env.HAPPY_INITIAL_PROMPT = '복구 후 이어서 작업해줘';
        process.env.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT = 'LEFT BEHIND';
        await expect(startRemoteRunClaudeHarness({ waitForTimeoutMs: 1 })).rejects.toThrow();
    });

    it('shouldWaitForAHeldStartupInsteadOfReturningFromCleanup', async () => {
        /*
         * A timer is not a termination.
         *
         * An earlier teardown raced the run against a 500 ms timer and returned
         * when the timer won: it reported a stop that had not happened, and the
         * `finally` then handed the **real** `process.exit` back while the run
         * was still starting. Astra's independent repro held startup at
         * `readSettings` and showed exactly that - cleanup returning first, the
         * resumed run consuming the next test's env and calling `process.exit`.
         *
         * This is that scenario with the assertion inverted to what must now be
         * true. Deterministic and no stress loop: the run is held at a gate this
         * test owns. The single wait exists only to outlast the old 500 ms
         * release, and the assertion is on the gate, not on the clock.
         */
        const startGate = createDeferred<any>();
        mockReadSettings.mockImplementationOnce(() => startGate.promise);

        let settled = false;
        const attempt = startRemoteRunClaudeHarness({ waitForTimeoutMs: 1 })
            .then(() => { settled = true; }, () => { settled = true; });

        await new Promise((resolve) => setTimeout(resolve, 600));
        // Held before the loop is ever reached, so nothing has started and
        // nothing has stopped. The old implementation had already returned.
        expect(settled).toBe(false);
        expect(mockLoop).not.toHaveBeenCalled();
        /*
         * And the guard is still in place while the run is still going. The
         * rejected teardown restored the real `process.exit` in its `finally`
         * as soon as its timer released it, so a run that exited afterwards
         * would have taken the worker with it. Ordering asserted, not assumed.
         */
        expect(vi.isMockFunction(process.exit)).toBe(true);

        /*
         * The env a following test would have supplied. It is still consumed by
         * the resumed run - that is the production path reading and deleting it
         * - but it is consumed *here*, inside the test that owns the run,
         * because cleanup has not returned. Containment is the ordering, not a
         * claim that the run stops reading.
         */
        process.env.HAPPY_INITIAL_PROMPT = 'NEXT TEST SENTINEL';
        startGate.resolve({ machineId: 'machine-1', sandboxConfig: undefined });

        await attempt;
        expect(settled).toBe(true);
        // The run reached its exit under this harness's own guard, before the
        // real `process.exit` was restored.
        expect(mockLoop).toHaveBeenCalled();
    });

    it('shouldLeaveTheNextTestUntouchedAfterAStartFailure', async () => {
        /*
         * The regression. This is the AX-base case verbatim, and it runs
         * **immediately after** a harness that failed to start.
         *
         * Before the fix it failed here with `expected undefined to be 'USER
         * PROJECT CONTEXT'` - the abandoned run consumed this test's recovery
         * env, because the production path deletes those variables once it has
         * read them, and `beforeEach` clears a denylist that never included
         * them.
         */
        process.env.HAPPY_INITIAL_PROMPT = '복구 후 이어서 작업해줘';
        process.env.HAPPY_INITIAL_SAYCODE_SYSTEM_PROMPT_ENABLED = 'true';
        process.env.HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS = '{"axBase":false}';
        process.env.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT = [
            '<!-- ax:base-prompt -->',
            'SAYCODE AX BASE',
            '<!-- ax:base-prompt -->',
            '',
            'USER PROJECT CONTEXT',
        ].join('\n');

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.loopOptions.messageQueue.queue[0].mode.appendSystemPrompt).toBe('USER PROJECT CONTEXT');

        await harness.finish();
    });

    it('strips a recovered AX base when only its block is seeded off', async () => {
        // The per-turn path already honors the block gate; the recovery seed path
        // must apply the same rule or a master-on/axBase-off account's recovered
        // first turn re-injects the base the user turned off.
        process.env.HAPPY_INITIAL_PROMPT = '복구 후 이어서 작업해줘';
        process.env.HAPPY_INITIAL_SAYCODE_SYSTEM_PROMPT_ENABLED = 'true';
        process.env.HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS = '{"axBase":false}';
        process.env.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT = [
            '<!-- ax:base-prompt -->',
            'SAYCODE AX BASE',
            '<!-- ax:base-prompt -->',
            '',
            'USER PROJECT CONTEXT',
        ].join('\n');

        const harness = await startRemoteRunClaudeHarness();

        expect(harness.loopOptions.messageQueue.queue[0].mode.appendSystemPrompt).toBe('USER PROJECT CONTEXT');

        await harness.finish();
    });

    it('keeps read-only tool restrictions when a remote message resets disallowed tools', async () => {
        process.env.HAPPY_PROJECT_SANDBOX_CONFIG = JSON.stringify({
            enabled: true,
            sessionIsolation: 'custom',
            customWritePaths: [],
            allowLocalBinding: false,
        });
        const harness = await startRemoteRunClaudeHarness({
            runOptions: { permissionMode: 'read-only' },
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'review the change' },
            meta: { disallowedTools: null },
        });

        expect(harness.loopOptions.messageQueue.queue[0].mode).toMatchObject({
            permissionMode: 'bypassPermissions',
            disallowedTools: [
                'Edit',
                'MultiEdit',
                'Write',
                'NotebookEdit',
                'mcp__happy__bash_stream',
            ],
        });
        await harness.finish();
    });

    it('fails closed instead of starting an offline interactive Claude for automation', async () => {
        process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
        process.env.HAPPY_INITIAL_PROMPT = '업무 브리핑';
        const api = {
            getOrCreateMachine: vi.fn(async () => ({})),
            getOrCreateSession: vi.fn(async () => null),
        };
        mockApiClientCreate.mockResolvedValue(api);

        await expect(runClaude({
            token: 'token',
            encryption: { type: 'legacy', secret: new Uint8Array(32) },
        } as any, {
            startingMode: 'remote',
            shouldStartDaemon: false,
        })).rejects.toThrow('Claude automation cannot start while the Happy server is unavailable');

        expect(mockLoop).not.toHaveBeenCalled();
        expect(mockNotifyDaemonSessionStarted).not.toHaveBeenCalled();
    });

    it('does not forward terminal JSONL messages while local mode owns the transcript', async () => {
        const sentMessages: unknown[] = [];
        const sessionClient = {
        configureInputQueue: vi.fn(),
        queueInput: vi.fn(() => ({ ref: { kind: 'unidentified', runtimeInputId: 'test-input' } })),
            sessionId: 'happy-session-1',
            suppressNextArchiveSignal: vi.fn(),
            skipExistingMessages: vi.fn(),
            capRuntimeProcessedSeq: vi.fn(),
            updateMetadata: vi.fn(),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn((message: unknown) => {
                sentMessages.push(message);
            }),
            hasTitle: vi.fn(() => false),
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

    it('observes goal_status side-channel events as agent goal state', async () => {
        const sentMessages: unknown[] = [];
        let metadata = {
            claudeSessionId: 'claude-session-1',
            slashCommands: ['goal'],
        };
        const sessionClient = {
        configureInputQueue: vi.fn(),
        queueInput: vi.fn(() => ({ ref: { kind: 'unidentified', runtimeInputId: 'test-input' } })),
            sessionId: 'happy-session-1',
            suppressNextArchiveSignal: vi.fn(),
            skipExistingMessages: vi.fn(),
            capRuntimeProcessedSeq: vi.fn(),
            updateMetadata: vi.fn((updater: (current: typeof metadata) => typeof metadata) => {
                metadata = updater(metadata);
            }),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn((message: unknown) => {
                sentMessages.push(message);
            }),
            hasTitle: vi.fn(() => false),
            onUserMessage: vi.fn(),
            onFileEvent: vi.fn(),
            on: vi.fn(),
            trackAttachmentDownload: vi.fn(),
            drainAttachmentsForUserMessage: vi.fn(async () => []),
            downloadAndDecryptAttachment: vi.fn(),
            getMetadata: vi.fn(() => metadata),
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
            expect(mockCreateSessionScanner).toHaveBeenCalled();
        });

        const scannerOptions = mockCreateSessionScanner.mock.calls[0][0];
        expect(scannerOptions.onTranscriptEvent).toEqual(expect.any(Function));

        scannerOptions.onMessage({
            type: 'attachment',
            uuid: 'goal-event-as-message',
            sessionId: 'claude-session-1',
            timestamp: new Date().toISOString(),
            attachment: {
                type: 'goal_status',
                met: false,
                condition: 'Ship goal observation',
            },
        });
        expect(sentMessages).toHaveLength(0);

        scannerOptions.onTranscriptEvent({
            type: 'goal_status',
            uuid: 'goal-event-ignored',
            sourceSessionId: 'other-claude-session',
            sourceRevision: 'rev-ignored',
            timestamp: new Date().toISOString(),
            attachment: {
                type: 'goal_status',
                met: false,
                condition: 'Wrong session goal',
            },
        });
        expect(sessionClient.updateAgentState).toHaveBeenCalledTimes(1);

        const userMessageHandler = sessionClient.onUserMessage.mock.calls[0][0];
        await userMessageHandler({
            content: { text: '/goal Ship goal observation' },
            meta: {},
        });
        expect(sessionClient.updateAgentState).toHaveBeenCalledTimes(1);

        scannerOptions.onTranscriptEvent({
            type: 'goal_status',
            uuid: 'goal-event-1',
            sourceSessionId: 'claude-session-1',
            sourceRevision: 'rev-1',
            timestamp: new Date().toISOString(),
            attachment: {
                type: 'goal_status',
                met: false,
                condition: 'Ship goal observation',
            },
        });

        expect(sessionClient.updateAgentState).toHaveBeenCalledTimes(2);
        const goalUpdater = sessionClient.updateAgentState.mock.calls[1][0];
        const nextState = goalUpdater({ controlledByUser: false });
        expect(nextState).toMatchObject({
            controlledByUser: false,
            agentGoalStatus: {
                source: 'claude',
                status: 'active',
                sourceSessionId: 'claude-session-1',
                sourceRevision: 'rev-1',
                text: 'Ship goal observation',
                capabilities: { clear: true, edit: true },
            },
        });

        expect(sentMessages).toHaveLength(0);

        loopDeferred.resolve(0);
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
            throw new Error('process.exit');
        }) as never);
        await expect(runPromise).rejects.toThrow('process.exit');
        exitSpy.mockRestore();
    });

    it('registers Claude goal-action and queues clear as an isolated command without optimistic state changes', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active',
            met: false,
            condition: 'finish rpc test',
        });
        const stateWritesBeforeGoalAction = harness.updateAgentState.mock.calls.length;

        const promise = handler({ action: 'clear' });
        expect(harness.loopOptions.messageQueue.queue).toEqual([
            expect.objectContaining({ message: '/goal clear', isolate: true }),
        ]);
        expect(harness.updateAgentState).toHaveBeenCalledTimes(stateWritesBeforeGoalAction);

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-cleared',
            met: true,
            condition: 'finish rpc test',
        });

        await expect(promise).resolves.toEqual({ ok: true });
        await harness.finish();
    });

    it('rejects a second Claude goal action while one is pending', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active',
            met: false,
            condition: 'old rpc goal',
        });

        const first = handler({ action: 'edit', objective: 'new rpc goal' });
        expect(harness.loopOptions.messageQueue.queue).toEqual([
            expect.objectContaining({ message: '/goal new rpc goal', isolate: true }),
        ]);

        await expect(handler({ action: 'clear' })).rejects.toThrow(/already in progress|busy/i);
        expect(harness.loopOptions.messageQueue.queue).toEqual([
            expect.objectContaining({ message: '/goal new rpc goal', isolate: true }),
        ]);

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-edited',
            met: false,
            condition: 'new rpc goal',
        });

        await expect(first).resolves.toEqual({ ok: true });
        await harness.finish();
    });

    it('times out a pending Claude goal action, resets pending, and allows a subsequent action', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active-timeout',
            met: false,
            condition: 'timeout rpc goal',
        });

        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const first = handler({ action: 'clear' });
            expect(harness.loopOptions.messageQueue.queue).toEqual([
                expect.objectContaining({ message: '/goal clear', isolate: true }),
            ]);

            vi.advanceTimersByTime(30000);
            await expect(first).rejects.toThrow(/Timed out waiting for Claude goal confirmation/);

            await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString();
            const second = handler({ action: 'edit', objective: 'goal after timeout' });
            expect(harness.loopOptions.messageQueue.queue).toEqual([
                expect.objectContaining({ message: '/goal goal after timeout', isolate: true }),
            ]);

            emitClaudeGoalStatus(harness.scannerOptions, {
                uuid: 'goal-att-after-timeout',
                met: false,
                condition: 'goal after timeout',
            });
            await expect(second).resolves.toEqual({ ok: true });
        } finally {
            vi.useRealTimers();
            await harness.finish();
        }
    });

    it('resets pending and clears timeout when pushIsolated throwing rejects Claude goal-action', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active-push-failure',
            met: false,
            condition: 'push failure rpc goal',
        });

        const originalPushIsolated = harness.loopOptions.messageQueue.pushIsolated.bind(harness.loopOptions.messageQueue);
        const pushError = new Error('pushIsolated failed');
        const pushIsolatedSpy = vi.spyOn(harness.loopOptions.messageQueue, 'pushIsolated')
            .mockImplementationOnce(() => {
                throw pushError;
            })
            .mockImplementation((...args: unknown[]) => {
                const [message, mode, attachments] = args as [string, any, any];
                originalPushIsolated(message, mode, attachments);
            });
        const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout');

        try {
            await expect(handler({ action: 'clear' })).rejects.toThrow(/pushIsolated failed/);
            expect(clearTimeoutSpy).toHaveBeenCalled();

            const second = handler({ action: 'edit', objective: 'goal after push failure' });
            expect(pushIsolatedSpy).toHaveBeenCalledTimes(2);
            expect(harness.loopOptions.messageQueue.queue).toEqual([
                expect.objectContaining({ message: '/goal goal after push failure', isolate: true }),
            ]);

            emitClaudeGoalStatus(harness.scannerOptions, {
                uuid: 'goal-att-after-push-failure',
                met: false,
                condition: 'goal after push failure',
            });
            await expect(second).resolves.toEqual({ ok: true });
        } finally {
            pushIsolatedSpy.mockRestore();
            clearTimeoutSpy.mockRestore();
            await harness.finish();
        }
    });

    it('queues edit Claude goal as isolated command and resolves only after a matching active side-channel status', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active',
            met: false,
            condition: 'old rpc goal',
        });

        let settled = false;
        const stateWritesBeforeGoalAction = harness.updateAgentState.mock.calls.length;
        const promise = handler({ action: 'edit', objective: '  revised rpc goal  ' });
        promise.then(() => { settled = true; });

        expect(harness.loopOptions.messageQueue.queue).toEqual([
            expect.objectContaining({ message: '/goal revised rpc goal', isolate: true }),
        ]);
        expect(harness.updateAgentState).toHaveBeenCalledTimes(stateWritesBeforeGoalAction);

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-not-matching',
            met: false,
            condition: 'not yet revised',
        });
        await Promise.resolve();
        expect(settled).toBe(false);

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-matching',
            met: false,
            condition: '  revised rpc goal  ',
        });

        await expect(promise).resolves.toEqual({ ok: true });
        expect(settled).toBe(true);
        await harness.finish();
    });

    it('rejects invalid and unsupported Claude goal-action params', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        await expect(handler(null)).rejects.toThrow(/Unsupported Claude goal action/);
        await expect(handler(undefined)).rejects.toThrow(/Unsupported Claude goal action/);
        await expect(handler({ action: 'stop' })).rejects.toThrow(/Unsupported Claude goal action/);
        await expect(handler({ action: 'edit', objective: '   ' })).rejects.toThrow(/Unsupported Claude goal action/);
        await harness.finish();
    });

    it('rejects Claude goal-action when no active Claude goal is known', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        await expect(handler({ action: 'clear' })).rejects.toThrow(/No active Claude goal/);
        await harness.finish();
    });

    it('rejects Claude goal-action when the relevant capability is missing', async () => {
        const harness = await startRemoteRunClaudeHarness({
            metadata: {
                claudeSessionId: 'claude-session-1',
                slashCommands: [],
            },
        });
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active-no-capabilities',
            met: false,
            condition: 'goal without actions',
        });

        await expect(handler({ action: 'clear' })).rejects.toThrow(/clear goal action is not supported/);
        await expect(handler({ action: 'edit', objective: 'new goal' })).rejects.toThrow(/edit goal action is not supported/);
        await harness.finish();
    });

    it('rejects Claude goal-action when the message queue is busy', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active-busy-queue',
            met: false,
            condition: 'busy queue goal',
        });
        harness.loopOptions.messageQueue.push('already queued', { permissionMode: 'default' });

        await expect(handler({ action: 'clear' })).rejects.toThrow(/queue is busy|busy/i);
        expect(harness.loopOptions.messageQueue.queue).toEqual([
            expect.objectContaining({ message: 'already queued' }),
        ]);
        await harness.finish();
    });

    it('rejects Claude goal-action while local mode owns the transcript', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active-local-mode',
            met: false,
            condition: 'local mode goal',
        });
        harness.loopOptions.onModeChange('local');

        await expectPromptRejectsFast(handler({ action: 'clear' }), /not ready|remote/i);
        expect(harness.loopOptions.messageQueue.queue).toEqual([]);
        await harness.finish();
    });

    it('rejects Claude goal-action while Claude is still thinking', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.registerHandler).toHaveBeenCalledWith('goal-action', expect.any(Function));
        });
        const handler = harness.goalActionHandler;
        if (!handler) throw new Error('goal-action handler not registered');

        emitClaudeGoalStatus(harness.scannerOptions, {
            uuid: 'goal-att-active-thinking',
            met: false,
            condition: 'thinking goal',
        });
        harness.runtimeSession.thinking = true;

        await expectPromptRejectsFast(handler({ action: 'clear' }), /not ready|thinking/i);
        expect(harness.loopOptions.messageQueue.queue).toEqual([]);
        await harness.finish();
    });

    it('leaves the change_title instruction out and hands the off-turn title bridge to the loop for an untitled chat', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(false);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({ content: { text: '로그인 버튼이 안 눌려' }, meta: {} });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(1);
        expect(queued[0].message).toBe('로그인 버튼이 안 눌려');
        expect(harness.loopOptions.offTurnTitle).toEqual(expect.objectContaining({ provide: expect.any(Function), run: expect.any(Function) }));
        await harness.finish();
    });

    it('keeps a message the input control refuses away from the title job and the pending continuation (org-input-control R9)', async () => {
        const home = await mkdtemp(join(tmpdir(), 'runclaude-input-control-'));
        const titled = vi.spyOn(offTurnTitleModule, 'titleCoveredForTurn');
        try {
            const staged = await stageDeferredContinuationContext('previous answer: write to support@example.com', home);
            process.env.HAPPY_DEFERRED_CONTINUATION_CONTEXT_FILE = staged.file;
            const harness = await startRemoteRunClaudeHarness();
            // After startup: its own config lookup records the harness account's (empty) answer.
            recordInputControlPolicy('token-a', { kind: 'response', body: { inputControl: { version: 1, categories: ['rrn', 'email'], keywords: [] } } }, join(home, 'policy'));
            harness.sessionClient.hasTitle.mockReturnValue(false);
            const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

            await userMessageHandler({ content: { text: '고객 주민번호는 900101-1234567' }, meta: {} });
            await userMessageHandler({ content: { text: '이어서 정리해 줘' }, meta: {} });

            const [refused, accepted] = harness.loopOptions.messageQueue.queue;
            // Queued as the person wrote it, for the launcher to refuse; nothing else took it.
            expect(refused.message).toBe('고객 주민번호는 900101-1234567');
            expect(refused.inputText).toBe('고객 주민번호는 900101-1234567');
            expect(titled.mock.calls.map(([input]) => input.message)).toEqual(['이어서 정리해 줘']);
            // The continuation waited for the next message, which is judged by its own text.
            expect(accepted.message).toContain('support@example.com');
            expect(accepted.message).toContain('이어서 정리해 줘');
            expect(accepted.inputText).toBe('이어서 정리해 줘');
            // The refused message is judged alone: the accepted one, which carries the continuation it just
            // committed, never shares its batch and is refused along with it.
            const first = await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString();
            expect(first).toMatchObject({ message: '고객 주민번호는 900101-1234567', inputText: '고객 주민번호는 900101-1234567', inputCount: 1 });
            const second = await harness.loopOptions.messageQueue.waitForMessagesAndGetAsString();
            expect(second).toMatchObject({ inputText: '이어서 정리해 줘', inputCount: 1 });
            expect(second?.message).toContain('support@example.com');
            await harness.finish();
        } finally {
            titled.mockRestore();
            resetInputControlPolicyForTest();
            await rm(home, { recursive: true, force: true });
        }
    });

    it('keeps the change_title instruction for an untitled chat under a mandatory sandbox policy', async () => {
        process.env.HAPPY_SANDBOX_POLICY_MODE = 'mandatory';
        process.env.HAPPY_PROJECT_SANDBOX_CONFIG = JSON.stringify({ enabled: true });
        const harness = await startRemoteRunClaudeHarness();
        expect(harness.loopOptions.sandboxPolicyMode).toBe('mandatory');
        harness.sessionClient.hasTitle.mockReturnValue(false);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({ content: { text: '로그인 버튼이 안 눌려' }, meta: {} });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(1);
        expect(queued[0].message).toContain('로그인 버튼이 안 눌려');
        expect(queued[0].message).toContain(TITLE_INSTRUCTION);
        // No job titles this chat, so the loop gets no bridge and Claude starts with the title instruction.
        expect(harness.loopOptions.offTurnTitle).toBeUndefined();
        await harness.finish();
    });

    it.each([
        // The same-UID write-scope launch keeps the provider env, and its trust floor denies access.key (#898).
        [true, true],
        // The agent-sbx launcher drops every SAYCODE_AGENT_* key, so a broker there would serve no one.
        [false, false],
    ])('starts the session agent broker under a mandatory sandbox policy when scoped=%s: %s', async (scoped, agentControl) => {
        const { StandaloneLaunchControl } = await import('@/daemon/standaloneLaunchControl');
        const parent = await StandaloneLaunchControl.open('claude-broker-instance');
        try {
            if (scoped) {
                mockScopeBootstrap.mockReturnValueOnce(parent.reserve('claude-broker-launch'));
                process.env.HAPPY_WRITE_SCOPE_SESSION = '1';
            }
            process.env.HAPPY_SANDBOX_POLICY_MODE = 'mandatory';
            process.env.HAPPY_PROJECT_SANDBOX_CONFIG = JSON.stringify({ enabled: true });
            const harness = await startRemoteRunClaudeHarness({ runOptions: { startedBy: 'daemon' } });

            expect(mockStartHappyServer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ agentControl, mandatorySandbox: true, sameUidSandbox: scoped }));
            await harness.finish();
        } finally { await parent.close(); }
    });

    it.each(['auto', 'user'])('preserves durable message identity for %s routing receipts', async (modelSource) => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
        const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
        for (const serverMessageId of ['durable-1', 'durable-1', 'durable-2']) {
            await receive({ serverMessageId, content: { text: 'same content' },
                meta: { modelSource, model: 'claude-opus-5', effort: 'high' } });
        }
        expect(harness.loopOptions.messageQueue.queue.map((entry: any) => entry.requestIds))
            .toEqual([['message:durable-1'], ['message:durable-1'], ['message:durable-2']]);
        await harness.finish();
    });

    it('keeps legacy no-intent modelSource auto messages persistent', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'first turn' },
            meta: {
                modelSource: 'auto',
                model: 'claude-opus-5',
                effort: 'high',
            },
        });
        await userMessageHandler({ content: { text: 'second turn' }, meta: {} });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(2);
        expect(queued[0].mode).toMatchObject({ model: 'claude-opus-5', effort: 'high' });
        expect(queued[1].mode).toMatchObject({ model: 'claude-opus-5', effort: 'high' });
        await harness.finish();
    });

    it('uses the client fallback model for a delegated turn when routing authorization validation fails', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => {
            throw new Error('network down');
        }));
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'first turn' },
            meta: {
                modelSource: 'auto',
                model: 'claude-sonnet-5',
                effort: 'high',
                difficultyRoutingAuthorization: 'authorization',
                difficultyRoutingIntent: {
                    version: 1,
                    mode: 'auto',
                    policy: 'org-shared-difficulty-routing.v1',
                    clientRequestId: 'request-1',
                    clientRouteSource: 'default-auto',
                },
            },
        });
        await userMessageHandler({ content: { text: 'second turn' }, meta: {} });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(2);
        expect(queued[0].mode).toMatchObject({ model: 'claude-sonnet-5', effort: 'high' });
        expect(queued[1].mode.model).not.toBe('claude-sonnet-5');
        await harness.finish();
    });

    it('claims attachments at message arrival before queued routing work can delay later turns', async () => {
        const grantDeferred = createDeferred<Response>();
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        const claimedAttachments: Array<Array<{ name: string; mimeType: string; data: Uint8Array }>> = [
            [{ name: 'turn-1.png', mimeType: 'image/png', data: new Uint8Array([1]) }],
            [{ name: 'turn-2.png', mimeType: 'image/png', data: new Uint8Array([2]) }],
            [{ name: 'turn-3.png', mimeType: 'image/png', data: new Uint8Array([3]) }],
        ];
        harness.sessionClient.drainAttachmentsForUserMessage.mockImplementation(async () => (
            claimedAttachments.shift() ?? []
        ));
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (String(url).endsWith('/api/me/difficulty-routing/grant')) return grantDeferred.promise;
            return Response.json({});
        }));

        const first = userMessageHandler({
            content: { text: 'first routed turn' },
            meta: {
                modelSource: 'auto',
                model: 'claude-sonnet-5',
                effort: 'high',
                difficultyRoutingAuthorization: 'authorization',
                difficultyRoutingIntent: {
                    version: 1,
                    mode: 'auto',
                    policy: 'org-shared-difficulty-routing.v1',
                    clientRequestId: 'request-1',
                    clientRouteSource: 'default-auto',
                },
            },
        });
        const second = userMessageHandler({
            content: { text: 'second legacy turn' },
            meta: {},
        });

        expect(harness.runtimeSession.cancelLessonReview).toHaveBeenCalledTimes(2);
        expect(harness.runtimeSession.cancelLessonReview.mock.invocationCallOrder[1]).toBeLessThan(harness.sessionClient.drainAttachmentsForUserMessage.mock.invocationCallOrder[1]);
        expect(harness.sessionClient.drainAttachmentsForUserMessage).toHaveBeenCalledTimes(2);
        grantDeferred.resolve(Response.json({
            ok: false,
            reason: 'host-unavailable',
            aiModelPolicy: {
                source: 'unrestricted',
                allowedSelectionKeys: null,
                defaultSelectionKey: null,
            },
        }));
        await vi.waitFor(() => {
            expect(harness.loopOptions.messageQueue.queue).toHaveLength(2);
        });
        await Promise.all([first, second]);

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued[0].attachments?.map((attachment: any) => attachment.name)).toEqual(['turn-1.png']);
        expect(queued[1].attachments?.map((attachment: any) => attachment.name)).toEqual(['turn-2.png']);
        expect(claimedAttachments.map((bucket) => bucket[0].name)).toEqual(['turn-3.png']);
        expect(claimedAttachments).toHaveLength(1);
        await harness.finish();
    });

    it('keeps difficulty routing sticky state locally when metadata persistence is delayed', async () => {
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => Response.json({
            ok: true,
            grant: {
                version: 1,
                grantId: 'grant-1',
                policyRevision: 7,
                // The client negotiates timing v2, so the server answers with durations and
                // echoes the turn id back, exactly as the real grant endpoint does.
                timingVersion: 2,
                requestId: JSON.parse(init.body).clientRequestId,
                issuedAt: Date.now(),
                ttlMs: 10_000,
                relayTtlMs: 1000,
                expiresAt: Date.now() + 10_000,
                sourceMachineId: 'machine-1',
                hostMachineId: 'host-1',
                hostProcessKeyId: 'key-1',
                hostProcessPublicKey: Buffer.from(new Uint8Array(32).fill(1)).toString('base64'),
                maxInputChars: 8000,
                modelMaxInputTokens: 512,
                relayDeadlineAt: Date.now() + 1000,
            },
            signedGrant: 'signed-grant',
            aiModelPolicy: {
                source: 'unrestricted',
                allowedSelectionKeys: null,
                defaultSelectionKey: null,
            },
        })));
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        harness.sessionClient.updateMetadata.mockImplementation(vi.fn());
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
        const routedMeta = (clientRequestId: string) => ({
            modelSource: 'auto',
            model: 'claude-sonnet-5',
            effort: 'high',
            difficultyRoutingAuthorization: 'authorization',
            difficultyRoutingIntent: {
                version: 1,
                mode: 'auto',
                policy: 'org-shared-difficulty-routing.v1',
                clientRequestId,
                clientRouteSource: 'default-auto',
            },
        });

        await userMessageHandler({
            content: { text: 'debug this deadlock in the distributed transaction' },
            meta: routedMeta('request-1'),
        });
        await userMessageHandler({
            content: { text: 'debug this deadlock in the scheduler too' },
            meta: routedMeta('request-2'),
        });

        const readState = () => {
            const updaters = harness.sessionClient.updateMetadata.mock.calls
                .map(([updater]) => updater)
                .filter((updater) => typeof updater === 'function');
            return updaters.at(-1)?.({})?.difficultyRoutingState as {
                base?: { difficulty?: string; provenance?: string };
                escalation?: { hardTurns?: number };
                pending?: Record<string, unknown>;
            } | undefined;
        };

        /*
         * Accepting two turns records two pending decisions and nothing else.
         * The previous version of this test asserted `hardTurns: 2` here, which
         * pinned the defect: the counters advanced once per accepted message,
         * before either turn had reached the engine, so a cancelled or merged
         * turn still escalated the conversation.
         */
        const accepted = readState();
        expect(Object.keys(accepted?.pending ?? {})).toEqual(['request-1', 'request-2']);
        expect(accepted?.base).toBeUndefined();
        expect(accepted?.escalation).toBeUndefined();

        // The engine applies both as one batch: the floor and the counters move once.
        harness.loopOptions.onModeApplied(['request-1', 'request-2'], 'exec-1');

        const applied = readState();
        expect(applied?.base).toMatchObject({ difficulty: 'hard', provenance: 'engine-applied' });
        expect(applied?.escalation?.hardTurns).toBe(1);
        expect(applied?.pending).toBeUndefined();

        await userMessageHandler({ content: { text: '/clear' }, meta: {} });
        expect(readState()?.base).toEqual(applied?.base);
        await userMessageHandler({
            content: { text: 'debug another deadlock after the reset' },
            meta: routedMeta('request-after-clear'),
        });
        expect(Object.keys(readState()?.pending ?? {})).toEqual(['request-after-clear']);
        harness.loopOptions.onSessionReset();
        expect(readState()?.base).toBeUndefined();
        expect(readState()?.escalation).toBeUndefined();
        expect(Object.keys(readState()?.pending ?? {})).toEqual(['request-after-clear']);
        harness.loopOptions.onModeApplied(['request-after-clear'], 'exec-after-clear');
        expect(readState()?.base).toMatchObject({ difficulty: 'hard', provenance: 'engine-applied' });
        expect(readState()?.escalation?.hardTurns).toBe(1);
        await harness.finish();
    });

    it('tells the user when auto-routing declined instead of silently accepting the turn', async () => {
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => Response.json({
            ok: true,
            grant: {
                version: 1,
                grantId: 'grant-1',
                policyRevision: 7,
                timingVersion: 2,
                requestId: JSON.parse(init.body).clientRequestId,
                issuedAt: Date.now(),
                ttlMs: 10_000,
                relayTtlMs: 1000,
                expiresAt: Date.now() + 10_000,
                sourceMachineId: 'machine-1',
                hostMachineId: 'host-1',
                hostProcessKeyId: 'key-1',
                hostProcessPublicKey: Buffer.from(new Uint8Array(32).fill(1)).toString('base64'),
                maxInputChars: 8000,
                modelMaxInputTokens: 512,
                relayDeadlineAt: Date.now() + 1000,
            },
            signedGrant: 'signed-grant',
            aiModelPolicy: { source: 'unrestricted', allowedSelectionKeys: null, defaultSelectionKey: null },
        })));
        // A record written by a newer CLI: a floor exists and cannot be read.
        // Seeded through the harness because the committer reads the metadata
        // once, when the runner starts.
        const harness = await startRemoteRunClaudeHarness({
            metadata: { path: '/tmp', difficultyRoutingState: { stateVersion: 99, revision: 3 } } as never,
        });
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'rename this variable' },
            meta: {
                modelSource: 'auto',
                model: 'claude-haiku-4-5',
                effort: 'low',
                difficultyRoutingAuthorization: 'authorization',
                difficultyRoutingIntent: {
                    version: 1,
                    mode: 'auto',
                    policy: 'org-shared-difficulty-routing.v1',
                    clientRequestId: 'request-protect',
                    clientRouteSource: 'default-auto',
                },
            },
        });

        // The turn is accepted and will run — but the decline is reported, not
        // buried in a debug log where nobody sees it.
        const routingEvents = harness.sessionClient.sendSessionProtocolMessage.mock.calls
            .map((call) => (call[0] as { ev: { t: string; result?: Record<string, unknown> } }).ev)
            .filter((ev) => ev.t === 'difficulty-routing');
        expect(routingEvents).toHaveLength(1);
        expect(routingEvents[0].result).toMatchObject({
            stage: 'unknown',
            evidence: 'unknown',
            clientRequestId: 'request-protect',
        });
        expect(harness.loopOptions.messageQueue.queue).toHaveLength(1);
        await harness.finish();
    });

    it('does not move the routing floor for a turn that never reached the engine', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => {
            throw new Error('network down');
        }));
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        harness.sessionClient.updateMetadata.mockImplementation(vi.fn());
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });

        // An execution that names a request nothing ever queued must not invent a floor.
        harness.loopOptions.onModeApplied(['never-queued'], 'exec-1');

        const updaters = harness.sessionClient.updateMetadata.mock.calls
            .map(([updater]) => updater)
            .filter((updater) => typeof updater === 'function');
        const state = updaters.at(-1)?.({})?.difficultyRoutingState as { base?: unknown } | undefined;
        expect(state?.base).toBeUndefined();
        await harness.finish();
    });

    it('redacts routing authorization and raw prompts from user message debug logs', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => {
            throw new Error('network down');
        }));
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'secret visible user text' },
            meta: {
                modelSource: 'auto',
                model: 'claude-sonnet-5',
                effort: 'high',
                difficultyRoutingAuthorization: 'secret-authorization-token',
                difficultyRoutingPrompt: 'original raw mobile prompt',
                difficultyRoutingIntent: {
                    version: 1,
                    mode: 'auto',
                    policy: 'org-shared-difficulty-routing.v1',
                    clientRequestId: 'request-1',
                    clientRouteSource: 'default-auto',
                },
            },
        });

        const userMessageLog = vi.mocked(logger.debugLargeJson).mock.calls.find(([label]) => (
            label === 'User message pushed to queue:'
        ));
        expect(userMessageLog).toBeTruthy();
        const serialized = JSON.stringify(userMessageLog?.[1]);
        expect(serialized).not.toContain('secret-authorization-token');
        expect(serialized).not.toContain('original raw mobile prompt');
        expect(serialized).not.toContain('secret visible user text');
        expect(serialized).toContain('hasDifficultyRoutingAuthorization');
        await harness.finish();
    });

    it('redacts routing metadata from debug logs even when the intent is not executable', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'legacy message with malformed routing meta' },
            meta: {
                modelSource: 'user',
                difficultyRoutingAuthorization: 'malformed-secret-token',
                difficultyRoutingIntent: { version: 2, future: true },
                difficultyRoutingPrompt: 'malformed raw prompt',
            },
        });

        const userMessageLog = vi.mocked(logger.debugLargeJson).mock.calls.find(([label]) => (
            label === 'User message pushed to queue:'
        ));
        expect(userMessageLog).toBeTruthy();
        const serialized = JSON.stringify(userMessageLog?.[1]);
        expect(serialized).not.toContain('malformed-secret-token');
        expect(serialized).not.toContain('malformed raw prompt');
        expect(serialized).not.toContain('legacy message with malformed routing meta');
        expect(serialized).toContain('hasDifficultyRoutingIntent');
        await harness.finish();
    });

    // Saycode specs/chat-response-wait R3 — the payload line below it is left out in production, so nothing
    // said which client a message came from when it later restarted Claude.
    it('logs which client sent a queued message, with the number the restart reason names it by', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];
        vi.mocked(logger.debug).mockClear();

        await userMessageHandler({ content: { text: '이어서 해 줘' }, serverMessageId: 'm-7', serverSeq: 7, meta: { sentFrom: 'web', turnTrigger: 'user' } });
        await userMessageHandler({ content: { text: '하나 더' }, meta: {} });

        const lines = vi.mocked(logger.debug).mock.calls.map(([line]) => String(line)).filter((line) => line.includes('user message queued'));
        expect(lines).toEqual([
            '[remote]: user message queued (seq 7, from web/user)',
            '[remote]: user message queued (seq ?, from unknown)',
        ]);
        expect(lines.join('\n')).not.toContain('이어서');
        await harness.finish();
    });

    it('does not append the change_title instruction once the chat already has a title', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({ content: { text: 'fix the parser' }, meta: {} });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(1);
        expect(queued[0].message).toBe('fix the parser');
        expect(queued[0].message).not.toContain(TITLE_INSTRUCTION);
        await harness.finish();
    });

    it('still appends the change_title instruction on a run-once host, even with Saycode prompts disabled', async () => {
        process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
        process.env.HAPPY_INITIAL_PROMPT = '업무 브리핑';
        const harness = await startRemoteRunClaudeHarness();
        expect(harness.loopOptions.exitAfterFirstTurn).toBe(true);
        harness.sessionClient.hasTitle.mockReturnValue(false);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'use my own harness' },
            meta: { saycodeSystemPromptEnabled: false },
        });

        const queued = harness.loopOptions.messageQueue.queue;
        const userTurn = queued.find((entry: any) => entry.message.includes('use my own harness'));
        expect(userTurn.message).toContain(TITLE_INSTRUCTION);
        expect(userTurn.mode.saycodeSystemPromptEnabled).toBe(false);
        expect(harness.loopOptions.offTurnTitle).toBeUndefined();
        await harness.finish();
    });

    // aplus-dev-studio specs/agent-app-api T5 — an app session answers a public end user and has no chat to title;
    // the nudge is user-turn text, so the profile's system prompt does not cover it.
    it('appends no change_title instruction to an app-profile session and hands the profile to the loop', async () => {
        process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
        process.env.HAPPY_INITIAL_PROMPT = '운동화 추천해줘';
        process.env.HAPPY_INITIAL_APP_PROFILE = JSON.stringify({ version: 1, mcpServers: ['shopping'], systemPrompt: '너는 쇼핑 도우미다.' });
        const harness = await startRemoteRunClaudeHarness();
        expect(harness.loopOptions.appProfile).toEqual({ version: 1, mcpServers: ['shopping'], systemPrompt: '너는 쇼핑 도우미다.' });
        harness.sessionClient.hasTitle.mockReturnValue(false);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({ content: { text: '러닝화 추천해줘' }, meta: {} });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued.length).toBeGreaterThan(0);
        for (const entry of queued) expect(entry.message).not.toContain(TITLE_INSTRUCTION);
        await harness.finish();
    });

    // aplus-dev-studio specs/agent-app-session-prewarm P1-2 — started ahead of its turn: no prompt, still one turn.
    it('starts a warm app session without a prompt and ends it after its first turn', async () => {
        process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
        process.env.HAPPY_INITIAL_APP_PROFILE = JSON.stringify({ version: 1, mcpServers: ['shopping'], systemPrompt: '너는 쇼핑 도우미다.' });
        process.env.HAPPY_INITIAL_APP_WARM = JSON.stringify({ version: 1 });
        // The daemon's private pipe, as a descriptor this process inherited (review 2026-11-30 #1).
        const pipeFile = join(await mkdtemp(join(tmpdir(), 'app-warm-launch-')), 'pipe');
        await writeFile(pipeFile, 'L'.repeat(43));
        process.env.HAPPY_APP_WARM_LAUNCH_FD = String(openSync(pipeFile, 'r'));
        const harness = await startRemoteRunClaudeHarness();

        expect(harness.loopOptions.exitAfterFirstTurn).toBe(true);
        expect(harness.loopOptions.messageQueue.queue).toEqual([]);
        // The mode its provider starts on, before any message: the session's own at spawn.
        expect(harness.loopOptions.appWarm.mode).toEqual(expect.objectContaining({ model: 'opus', effort: 'medium' }));
        expect(process.env.HAPPY_INITIAL_APP_WARM).toBeUndefined();
        expect(process.env.HAPPY_APP_WARM_LAUNCH_FD).toBeUndefined();
        await harness.finish();
    });

    /*
     * aplus-dev-studio specs/agent-app-session-prewarm P3 — an app session runs one turn on a grant the platform
     * minted for that turn. Its 15-minute grant always looks "expiring" to the 2-hour renewal threshold, and the
     * session-bound exchange it would take (lesson-host refresh) has no project session behind it: on dev it was a
     * failed round trip (permanent 401) in front of the turn's MCP config fetch.
     */
    describe('caller grant renewal around the turn MCP config fetch', () => {
        const appProfile = JSON.stringify({ version: 1, mcpServers: ['shopping'], systemPrompt: '너는 쇼핑 도우미다.' });
        const studio = async () => {
            const requests: string[] = [];
            const ports: number[] = [];
            const server = createServer((req, res) => {
                requests.push(`${req.method} ${req.url?.split('?')[0]}`);
                ports.push(req.socket.remotePort!);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(req.url?.includes('refresh') ? JSON.stringify({ grant: 'renewed-grant' }) : JSON.stringify({ mcpServers: {} }));
            });
            await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
            const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
            process.env.HAPPY_APLUS_MCP_CONFIG_URL = `${origin}/api/me/mcp-config?project_id=P-1`;
            const exp = Date.now() + 15 * 60 * 1000;
            process.env.HAPPY_APLUS_MCP_CALLER_GRANT = `${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.signature`;
            return { requests, ports, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
        };

        // B2: a warm session keeps the global fetch's own Studio connection open while it waits (a GET /healthz every
        // 3s, inside its ~4s keep-alive), so the turn's config fetch — the plain global fetch — reuses it.
        const warmSession = async () => {
            process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
            process.env.HAPPY_INITIAL_APP_PROFILE = appProfile;
            process.env.HAPPY_INITIAL_APP_WARM = JSON.stringify({ version: 1 });
            const pipeFile = join(await mkdtemp(join(tmpdir(), 'app-warm-launch-')), 'pipe');
            await writeFile(pipeFile, 'L'.repeat(43));
            process.env.HAPPY_APP_WARM_LAUNCH_FD = String(openSync(pipeFile, 'r'));
        };
        const keepAliveTimers = (intervals: { mock: { calls: unknown[][]; results: Array<{ value: unknown }> } }) => intervals.mock.results
            .filter((_result, index) => intervals.mock.calls[index][1] === STUDIO_KEEP_ALIVE_INTERVAL_MS)
            .map(({ value }) => value);

        it('keeps a warm app session connection to Studio open while it waits, and its turn config fetch reuses it', async () => {
            const platform = await studio();
            const intervals = vi.spyOn(globalThis, 'setInterval');
            await warmSession();
            try {
                const harness = await startRemoteRunClaudeHarness();
                await vi.waitFor(() => expect(platform.requests).toContain('GET /healthz'));
                expect(keepAliveTimers(intervals)).toHaveLength(1);
                const pingPort = platform.ports[platform.requests.indexOf('GET /healthz')];
                await new Promise((resolve) => setTimeout(resolve, 250));

                await harness.loopOptions.mcpConfig.fetchAplusServers();

                expect(platform.requests.at(-1)).toBe('GET /api/me/mcp-config');
                // A connection the session already had open — the pings kept it — not a new one.
                expect(platform.ports.slice(0, -1)).toContain(platform.ports.at(-1));
                expect(platform.ports).toContain(pingPort);
                await harness.finish();
            } finally { intervals.mockRestore(); await platform.close(); }
        });

        it('stops the pings at the first message', async () => {
            const platform = await studio();
            const intervals = vi.spyOn(globalThis, 'setInterval');
            const cleared = vi.spyOn(globalThis, 'clearInterval');
            try {
                await warmSession();
                const harness = await startRemoteRunClaudeHarness();
                const [timer] = keepAliveTimers(intervals);
                expect(timer).toBeDefined();
                expect(cleared).not.toHaveBeenCalledWith(timer);

                await harness.loopOptions.appWarm.takeTurnGrant().catch(() => undefined);

                expect(cleared).toHaveBeenCalledWith(timer);
                await harness.finish();
            } finally { intervals.mockRestore(); cleared.mockRestore(); await platform.close(); }
        });

        it('stops the pings when a session that never got its message ends', async () => {
            const platform = await studio();
            const intervals = vi.spyOn(globalThis, 'setInterval');
            const cleared = vi.spyOn(globalThis, 'clearInterval');
            try {
                await warmSession();
                const harness = await startRemoteRunClaudeHarness();
                const [timer] = keepAliveTimers(intervals);
                expect(timer).toBeDefined();
                expect(cleared).not.toHaveBeenCalledWith(timer);

                await harness.finish();

                expect(cleared).toHaveBeenCalledWith(timer);
            } finally { intervals.mockRestore(); cleared.mockRestore(); await platform.close(); }
        });

        it('keeps no such connection for an app session that is not warm', async () => {
            const platform = await studio();
            const intervals = vi.spyOn(globalThis, 'setInterval');
            process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
            process.env.HAPPY_INITIAL_PROMPT = '운동화 추천해줘';
            process.env.HAPPY_INITIAL_APP_PROFILE = appProfile;
            try {
                const harness = await startRemoteRunClaudeHarness();
                await harness.loopOptions.mcpConfig.fetchAplusServers();
                await new Promise((resolve) => setTimeout(resolve, 50));

                expect(platform.requests).not.toContain('GET /healthz');
                expect(keepAliveTimers(intervals)).toEqual([]);
                await harness.finish();
            } finally { intervals.mockRestore(); await platform.close(); }
        });

        it('fetches an app session turn config directly, with no renewal exchange before it or on a timer', async () => {
            const intervals = vi.spyOn(globalThis, 'setInterval');
            const platform = await studio();
            process.env.HAPPY_AUTOMATION_RUN_ONCE = '1';
            process.env.HAPPY_INITIAL_PROMPT = '운동화 추천해줘';
            process.env.HAPPY_INITIAL_APP_PROFILE = appProfile;
            try {
                const harness = await startRemoteRunClaudeHarness();
                platform.requests.length = 0;

                await harness.loopOptions.mcpConfig.fetchAplusServers();

                expect(platform.requests).toEqual(['GET /api/me/mcp-config']);
                expect(intervals.mock.calls.some(([, delay]) => delay === REFRESH_CHECK_INTERVAL_MS)).toBe(false);
                await harness.finish();
            } finally { intervals.mockRestore(); await platform.close(); }
        });

        it('still renews an expiring grant before the turn config fetch of any other session', async () => {
            const intervals = vi.spyOn(globalThis, 'setInterval');
            const platform = await studio();
            try {
                const harness = await startRemoteRunClaudeHarness();
                platform.requests.length = 0;

                await harness.loopOptions.mcpConfig.fetchAplusServers();

                expect(platform.requests).toHaveLength(2);
                expect(platform.requests[0]).toMatch(/^POST .*refresh$/);
                expect(platform.requests[1]).toBe('GET /api/me/mcp-config');
                expect(intervals.mock.calls.some(([, delay]) => delay === REFRESH_CHECK_INTERVAL_MS)).toBe(true);
                await harness.finish();
            } finally { intervals.mockRestore(); await platform.close(); }
        });
    });

    it('exposes the latest Saycode prompt policy to local mode transitions', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'switch to my local harness' },
            meta: { saycodeSystemPromptEnabled: false },
        });

        expect(harness.loopOptions.getSaycodeSystemPromptEnabled()).toBe(false);
        await harness.finish();
    });

    it('keeps the latest Saycode prompt policy when abort resets turn-scoped options', async () => {
        const harness = await startRemoteRunClaudeHarness();
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'disable the product prompt' },
            meta: { saycodeSystemPromptEnabled: false },
        });
        harness.loopOptions.onAbort();

        expect(harness.loopOptions.getSaycodeSystemPromptEnabled()).toBe(false);
        await harness.finish();
    });

    it('does not enqueue after Stop during AX preparation', async () => {
        const harness = await startRemoteRunClaudeHarness();
        let finish!: (v: null) => void;
        const pending = new Promise<null>(resolve => { finish = resolve; });
        const prepare = vi.spyOn(axIntegration, 'applyAxOrchestration').mockReturnValue(pending);
        try {
            await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
            const stale = harness.sessionClient.onUserMessage.mock.calls[0][0]({ content: { text: '중지할 요청' }, meta: {} });
            await vi.waitFor(() => expect(prepare).toHaveBeenCalled());
            harness.loopOptions.onAbort();
            finish(null);
            await stale;
            expect(harness.loopOptions.messageQueue.queue).toHaveLength(0);
        } finally { prepare.mockRestore(); finish(null); await harness.finish(); }
    });

    it('detects a changed AX stage even with an identical profile and role guidance switched off', async () => {
        const harness = await startRemoteRunClaudeHarness();
        const prepare = vi.spyOn(axIntegration, 'applyAxOrchestration').mockResolvedValueOnce({
            step: 'plan', userText: '기획', appendSystemPrompt: 'PLAN',
        }).mockResolvedValueOnce({ step: 'work', userText: '구현', appendSystemPrompt: 'WORK' });
        try {
            Object.assign(harness.sessionClient, { resolveSessionPrompt: async () => '고정' });
            await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
            const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
            for (const text of ['기획', '구현']) await receive({ content: { text }, meta: { sessionPrompt: { v: 1 }, saycodeSystemPromptEnabled: false } });
            const [first, next] = harness.loopOptions.messageQueue.queue;
            expect(next.mode.appendSystemPrompt).toContain('WORK');
            expect(next.mode.sessionPromptHash).not.toBe(first.mode.sessionPromptHash);
        } finally { prepare.mockRestore(); await harness.finish(); }
    });

    it('compares the launched instructions without the request-only memory of a verified seed', async () => {
        const harness = await startRemoteRunClaudeHarness();
        try {
            const { wrapClientTurnPrompt } = await import('@slopus/happy-wire');
            const memory = wrapClientTurnPrompt('사용자 참고')!;
            const token = memory.split(':')[2];
            const resolveSessionPrompt = vi.fn().mockResolvedValueOnce('고정\n\n' + memory).mockResolvedValue('고정');
            Object.assign(harness.sessionClient, { resolveSessionPrompt });
            await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
            const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await receive({ content: { text: '개발 서버' }, meta: { sessionPrompt: { v: 1, sha256: 'first' }, turnOnlyPromptTokens: [token] } });
            await receive({ content: { text: '다음 요청' }, meta: { sessionPrompt: { v: 1, sha256: 'second' } } });
            const [first, next] = harness.loopOptions.messageQueue.queue;
            expect(first.mode.sessionPromptHash).toBeTruthy();
            expect(first.mode.sessionPromptHash).toEqual(next.mode.sessionPromptHash);
            expect(next.mode.appendSystemPrompt).toBe('고정');
            await receive({ content: { text: '/compact' }, meta: { sessionPrompt: { v: 1, sha256: 'second' } } });
            expect(harness.loopOptions.messageQueue.queue.at(-1).mode.sessionPromptHash).toBe(next.mode.sessionPromptHash);
        } finally { await harness.finish(); }
    });

    it('does not run a profile that finished restoring after stop', async () => {
        const harness = await startRemoteRunClaudeHarness();
        try {
            let restore!: (value: string) => void;
            const pending = new Promise<string>(resolve => { restore = resolve; });
            const resolveSessionPrompt = vi.fn(() => pending);
            Object.assign(harness.sessionClient, { resolveSessionPrompt });
            await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
            const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
            const stale = receive({ content: { text: '실행 취소' }, meta: { sessionPrompt: { v: 1 } } });
            await vi.waitFor(() => expect(resolveSessionPrompt).toHaveBeenCalled());
            harness.loopOptions.onAbort();
            restore('지침');
            await stale;
            expect(harness.loopOptions.messageQueue.queue).toHaveLength(0);
        } finally { await harness.finish(); }
    });

    it('queues an unrestorable profile as its own refusal behind active work with the original evidence', async () => {
        const harness = await startRemoteRunClaudeHarness();
        try {
            Object.assign(harness.sessionClient, { resolveSessionPrompt: async () => null });
            await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
            const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await receive({ content: { text: '처리 중' }, meta: {} });
            await receive({ content: { text: '/clear' }, meta: { sessionPrompt: null } });
            const queue = harness.loopOptions.messageQueue.queue;
            expect(queue).toHaveLength(2);
            expect(queue[1]).toMatchObject({ isolate: true, mode: { promptError: expect.stringContaining('resend') },
                evidence: { ref: { runtimeInputId: 'test-input' } } });
        } finally { await harness.finish(); }
    });

    it('does not hide a Desktop profile behind an earlier client custom system prompt', async () => {
        const harness = await startRemoteRunClaudeHarness();
        try {
            Object.assign(harness.sessionClient, { resolveSessionPrompt: async () => '현재 프로젝트' });
            await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
            const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await receive({ content: { text: '다른 앱' }, meta: { customSystemPrompt: '이전 지시' } });
            await receive({ content: { text: '일반 질문' }, meta: { sessionPrompt: { v: 1 } } });
            const [other, current] = harness.loopOptions.messageQueue.queue;
            expect(other.mode.customSystemPrompt).toBe('이전 지시');
            expect(current.mode.customSystemPrompt).toBeUndefined();
            expect(current.mode.appendSystemPrompt).toContain('현재 프로젝트');
        } finally { await harness.finish(); }
    });

    it('keeps a profile out of the first Claude user message and out of other clients', async () => {
        const harness = await startRemoteRunClaudeHarness();
        try {
            harness.sessionClient.hasTitle.mockReturnValue(false);
            Object.assign(harness.sessionClient, { resolveSessionPrompt: async () => '시스템 지침' });
            await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
            const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await receive({ content: { text: '원문 그대로' }, meta: { sessionPrompt: { v: 1 }, appendSystemPrompt: '이 요청만', saycodeSystemPromptEnabled: true } });
            harness.sessionClient.hasTitle.mockReturnValue(true);
            await receive({ content: { text: '다른 클라이언트' }, meta: {} });
            const [first, other] = harness.loopOptions.messageQueue.queue;
            expect(first.message).toBe('원문 그대로');
            expect(first.mode.appendSystemPrompt).toContain('시스템 지침');
            expect(first.mode.appendSystemPrompt).toContain('이 요청만');
            expect(other.mode.appendSystemPrompt).toBeUndefined();
        } finally { await harness.finish(); }
    });

    // The bridge leaves the title instruction out of Claude's system prompt, so a failed job must not leave a profile
    // chat with no title instruction at all.
    it('gives a profile turn the title instruction once the off-turn title job has failed', async () => {
        const harness = await startRemoteRunClaudeHarness();
        const covered = vi.spyOn(offTurnTitleModule, 'titleCoveredForTurn').mockReturnValueOnce(true).mockReturnValueOnce(false);
        try {
            harness.sessionClient.hasTitle.mockReturnValue(false);
            Object.assign(harness.sessionClient, { resolveSessionPrompt: async () => '시스템 지침' });
            await vi.waitFor(() => expect(harness.sessionClient.onUserMessage).toHaveBeenCalled());
            const receive = harness.sessionClient.onUserMessage.mock.calls[0][0];
            await receive({ content: { text: '첫 요청' }, meta: { sessionPrompt: { v: 1 } } });
            await receive({ content: { text: '다음 요청' }, meta: { sessionPrompt: { v: 1 } } });
            const [running, failed] = harness.loopOptions.messageQueue.queue;
            expect(harness.loopOptions.offTurnTitle).toBeDefined();
            expect(running.message).toBe('첫 요청');
            expect(failed.message).toContain('다음 요청');
            expect(failed.message).toContain(TITLE_INSTRUCTION);
        } finally { covered.mockRestore(); await harness.finish(); }
    });

    it('keeps the latest append prompt when abort resets turn-scoped options', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'first turn' },
            meta: {
                appendSystemPrompt: 'USER PROJECT CONTEXT',
                saycodeSystemPromptEnabled: false,
            },
        });
        harness.loopOptions.onAbort();
        await userMessageHandler({
            content: { text: 'second turn' },
            meta: { saycodeSystemPromptEnabled: false },
        });

        expect(harness.loopOptions.messageQueue.queue[1].mode.appendSystemPrompt).toBe(
            'USER PROJECT CONTEXT',
        );
        await harness.finish();
    });

    it('passes per-block Saycode prompt overrides through to the queued mode', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'only turn off worker delegation' },
            meta: {
                saycodeSystemPromptEnabled: true,
                saycodePromptBlocks: { workerDelegation: false },
            },
        });

        expect(harness.loopOptions.messageQueue.queue[0].mode.saycodePromptBlocks).toEqual({
            workerDelegation: false,
        });
        await harness.finish();
    });

    it('keeps the latest per-block overrides when abort resets turn-scoped options', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'first turn' },
            meta: { saycodePromptBlocks: { axBase: false } },
        });
        harness.loopOptions.onAbort();
        await userMessageHandler({
            content: { text: 'second turn' },
            meta: {},
        });

        expect(harness.loopOptions.messageQueue.queue[1].mode.saycodePromptBlocks).toEqual({
            axBase: false,
        });
        await harness.finish();
    });

    it('does not batch turns that differ only in per-block Saycode overrides', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'first turn' },
            meta: { saycodePromptBlocks: { workerDelegation: false } },
        });
        await userMessageHandler({
            content: { text: 'second turn' },
            meta: { saycodePromptBlocks: { workerDelegation: true } },
        });

        // collectBatch() merges adjacent queue entries sharing a modeHash and applies the
        // FIRST entry's mode to the whole batch — so a hash that ignores the overrides
        // would silently run 'second turn' under the previous turn's block policy.
        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(2);
        expect(queued[0].modeHash).not.toBe(queued[1].modeHash);
        await harness.finish();
    });

    it('passes the resolved Saycode policy to AX orchestration', async () => {
        const orchestration = vi.spyOn(axIntegration, 'applyAxOrchestration').mockResolvedValue(null);
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'keep selected AX context only' },
            meta: { saycodeSystemPromptEnabled: false },
        });

        expect(orchestration).toHaveBeenCalledWith(expect.objectContaining({
            saycodeSystemPromptEnabled: false,
        }));
        orchestration.mockRestore();
        await harness.finish();
    });

    it('removes a stale AX Saycode base when only the axBase block is turned off', async () => {
        // applyAxOrchestration's own merge strips the stale base, but it returns null on a
        // non-AX / unavailable workspace — then this path is the only cleanup. Gating it on
        // the master boolean alone leaves the base injected forever for a user who turned
        // just this block off.
        const orchestration = vi.spyOn(axIntegration, 'applyAxOrchestration').mockResolvedValue(null);
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'continue without the AX base' },
            meta: {
                saycodeSystemPromptEnabled: true,
                saycodePromptBlocks: { axBase: false },
                appendSystemPrompt: [
                    '<!-- ax:base-prompt -->',
                    'You are the Saycode AI assistant.',
                    '<!-- ax:base-prompt -->',
                    '',
                    'CUSTOM USER PROMPT',
                ].join('\n'),
            },
        });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(1);
        expect(queued[0].mode.appendSystemPrompt).toBe('CUSTOM USER PROMPT');
        orchestration.mockRestore();
        await harness.finish();
    });

    it('removes a stale AX Saycode base when AX state is no longer available', async () => {
        const orchestration = vi.spyOn(axIntegration, 'applyAxOrchestration').mockResolvedValue(null);
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({
            content: { text: 'continue without product instructions' },
            meta: {
                saycodeSystemPromptEnabled: false,
                appendSystemPrompt: [
                    '<!-- ax:base-prompt -->',
                    'You are the Saycode AI assistant.',
                    '<!-- ax:base-prompt -->',
                    '',
                    'CUSTOM USER PROMPT',
                ].join('\n'),
            },
        });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(1);
        expect(queued[0].mode.appendSystemPrompt).toBe('CUSTOM USER PROMPT');
        orchestration.mockRestore();
        await harness.finish();
    });

    it('separates queued turns when the Saycode prompt policy changes', async () => {
        const harness = await startRemoteRunClaudeHarness();
        harness.sessionClient.hasTitle.mockReturnValue(true);
        await vi.waitFor(() => {
            expect(harness.sessionClient.onUserMessage).toHaveBeenCalled();
        });
        const userMessageHandler = harness.sessionClient.onUserMessage.mock.calls[0][0];

        await userMessageHandler({ content: { text: 'first' }, meta: { saycodeSystemPromptEnabled: true } });
        await userMessageHandler({ content: { text: 'second' }, meta: { saycodeSystemPromptEnabled: false } });

        const queued = harness.loopOptions.messageQueue.queue;
        expect(queued).toHaveLength(2);
        expect(queued.map((item: any) => item.mode.saycodeSystemPromptEnabled)).toEqual([true, false]);
        await harness.finish();
    });

    describe('runClaude under a Windows standalone drain (W0-5c)', () => {
        it('refuses a standalone launch the daemon did not start, before creating an API client', async () => {
            const { StandaloneLaunchControl } = await import('@/daemon/standaloneLaunchControl');
            const parent = await StandaloneLaunchControl.open('claude-terminal-instance');
            try {
                mockApiClientCreate.mockClear();
                await expect(runClaude({ kind: 'account', credentials: { token: 'token', encryption: { type: 'legacy', secret: new Uint8Array(32) } } } as any,
                    { startingMode: 'remote', shouldStartDaemon: false, startedBy: 'terminal', standaloneLaunch: parent.reserve('claude-terminal-launch') }))
                    .rejects.toThrow(/daemon-started/);
                expect(mockApiClientCreate).not.toHaveBeenCalled();
            } finally { await parent.close(); }
        });

        it.each([false, true])('drains through the real launch channel and confirms the frozen cursor for scoped=%s', async (scoped) => {
            const { StandaloneLaunchControl } = await import('@/daemon/standaloneLaunchControl');
            const parent = await StandaloneLaunchControl.open('claude-drain-instance');
            const bootstrap = parent.reserve('claude-drain-launch');
            const order: string[] = [];
            if (scoped) {
                mockScopeBootstrap.mockReturnValueOnce(bootstrap);
                process.env.HAPPY_WRITE_SCOPE_SESSION = '1';
                process.env.HAPPY_PROJECT_SANDBOX_CONFIG = JSON.stringify({ enabled: true });
            }
            const harness = await startRemoteRunClaudeHarness({ runOptions: { startedBy: 'daemon', ...(scoped ? {} : { standaloneLaunch: bootstrap }) } });
            const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => { throw new Error('process.exit'); }) as never);
            try {
                const client = harness.sessionClient as Record<string, unknown>;
                Object.assign(client, {
                    tracksShutdownStorage: true,
                    canFreezeInboundMessagesForShutdown: () => true,
                    freezeInboundMessagesForShutdown: vi.fn(() => { order.push('inbound-frozen'); return true; }),
                    flushForShutdown: vi.fn(async () => { order.push('storage-flushed'); return { stored: true as const, revision: 1 }; }),
                    isStorageConfirmationCurrent: () => true,
                });
                harness.sessionClient.confirmShutdownCursor.mockImplementation(async () => { order.push('cursor-confirmed'); return true; });
                harness.sessionClient.close.mockImplementation(async () => { order.push('session-closed'); });
                if (scoped) {
                    expect(mockPrepareScopeClaude).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({ enabled: true }) }));
                    expect(harness.loopOptions.scopeProcessSandbox).toBeDefined();
                    expect(harness.loopOptions.managedSettingsLockdown).toBe(true);
                }
                expect(harness.api.sessionSyncClient).toHaveBeenCalledWith(expect.anything(), { trackShutdownStorage: true });
                const drain = harness.loopOptions.standaloneDrain;
                expect(drain).toBeDefined();
                drain.attachLauncher({
                    // The launcher ends the SDK input once (the graceful stop is idempotent); its loop then returns.
                    requestEndInput: () => {
                        if (order.includes('input-ended')) return;
                        order.push('input-ended'); drain.markLoopFinished(); harness.endLoop(0);
                    },
                    cancelPendingPermissions: () => { order.push('permissions-cancelled'); },
                    generation: () => null,
                    hasHeldBackInput: () => false,
                });
                const proof = await parent.drain(bootstrap.launchId, new AbortController().signal, { remainingMs: () => 30_000 });
                expect(proof).toEqual({ stored: true, releaseAcknowledged: true });
                await expect(harness.runPromise).rejects.toThrow('process.exit');
                expect(order).toEqual(['permissions-cancelled', 'inbound-frozen', 'input-ended', 'storage-flushed', ...(scoped ? ['cursor-confirmed'] : []), 'session-closed']);
            } finally {
                exitSpy.mockRestore();
                await parent.close();
            }
        });
    });
});
