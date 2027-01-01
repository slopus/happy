import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportSetupTokenUsage, requestSetupTokenRebind, requestSetupTokenStart } from '@/daemon/controlClient';
vi.mock('@/daemon/controlClient', async original => ({ ...await original<typeof import('@/daemon/controlClient')>(), requestSetupTokenStart: vi.fn(), requestSetupTokenRebind: vi.fn(), reportSetupTokenUsage: vi.fn(async () => ({ ok: true })) }));

const {
    mockClaudeLocal,
    mockCreateSessionScanner,
} = vi.hoisted(() => ({
    mockClaudeLocal: vi.fn(),
    mockCreateSessionScanner: vi.fn(),
}));

vi.mock('./claudeLocal', () => ({
    claudeLocal: mockClaudeLocal,
    ExitCodeError: class ExitCodeError extends Error {
        exitCode: number;

        constructor(exitCode: number) {
            super(`Process exited with code: ${exitCode}`);
            this.exitCode = exitCode;
        }
    },
}));

vi.mock('./utils/sessionScanner', () => ({
    createSessionScanner: mockCreateSessionScanner,
}));

const { mockTrustFolder } = vi.hoisted(() => ({ mockTrustFolder: vi.fn() }));
vi.mock('./terminalAttach/folderTrust', () => ({ trustFolderForNativeScreen: mockTrustFolder }));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: vi.fn(),
    },
}));

import { claudeLocalLauncher } from './claudeLocalLauncher';
import { TERMINAL_ACCOUNT_SWITCHED_NOTICE, TERMINAL_CONTINUE_PROMPT, terminalAccountLineFor } from './terminalAttach/terminalAccountSwitching';

type QueueHandler = (message: string, mode: { permissionMode: 'default' }) => void;
type ScannerOptions = {
    sessionId: string | null;
    workingDirectory: string;
    onMessage: (message: any) => void;
};

function createDeferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('claudeLocalLauncher', () => {
    afterEach(() => vi.unstubAllEnvs());
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv('HAPPY_AI_AUTH_SOURCE', '');
        vi.stubEnv('HAPPY_AI_AUTH_SETUP_TOKEN_BINDING', '');
        vi.stubEnv('HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED', '');
        mockCreateSessionScanner.mockResolvedValue({
            onNewSession: vi.fn(),
            cleanup: vi.fn(async () => {}),
        });
    });
    it('does not launch an unidentifiable local producer under the person-capacity policy', async () => {
        vi.stubEnv('HAPPY_AI_AUTH_SETUP_TOKEN_BINDING', '{}');
        vi.mocked(requestSetupTokenStart).mockRejectedValue(new Error('CAPACITY_ACTOR_REQUIRED'));
        const session = {
            sessionId: 'native', path: '/tmp/project', queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: () => 0 },
            client: { sessionId: 'happy-local', rpcHandlerManager: { registerHandler: vi.fn() }, sendSessionEvent: vi.fn(), closeClaudeSessionTurn: vi.fn() },
            addSessionFoundCallback: vi.fn(), removeSessionFoundCallback: vi.fn(), consumeOneTimeFlags: vi.fn(),
        };
        expect(await claudeLocalLauncher(session as any)).toEqual({ type: 'switch' });
        expect(mockClaudeLocal).not.toHaveBeenCalled();
        expect(session.client.sendSessionEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'message' }));
    });

    it('aborts local Claude Code when an app message requests remote control', async () => {
        const localRun = createDeferred<void>();
        const observed: {
            queueHandler?: QueueHandler;
            localAbortSignal?: AbortSignal;
        } = {};
        let queuedMessages = 0;

        mockClaudeLocal.mockImplementation(async (opts: { abort: AbortSignal }) => {
            observed.localAbortSignal = opts.abort;
            await localRun.promise;
        });

        const session = {
            sessionId: 'claude-session-1',
            path: '/tmp/project',
            client: {
                sendClaudeSessionMessage: vi.fn(),
                sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}),
                closeClaudeSessionTurn: vi.fn(),
                rpcHandlerManager: {
                    registerHandler: vi.fn(),
                },
            },
            queue: {
                reset: vi.fn(() => {
                    queuedMessages = 0;
                }),
                setOnMessage: vi.fn((handler: QueueHandler | null) => {
                    observed.queueHandler = handler ?? undefined;
                }),
                size: vi.fn(() => queuedMessages),
            },
            addSessionFoundCallback: vi.fn(),
            removeSessionFoundCallback: vi.fn(),
            onAbort: vi.fn(),
            onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(),
            consumeOneTimeFlags: vi.fn(),
            claudeEnvVars: undefined,
            claudeArgs: undefined,
            mcpServers: {},
            allowedTools: [],
            hookSettingsPath: '/tmp/hook-settings.json',
            sandboxConfig: undefined,
        };

        const launcher = claudeLocalLauncher(session as any, {
            saycodeSystemPromptEnabled: false,
        });

        await vi.waitFor(() => {
            expect(observed.localAbortSignal).toBeDefined();
            expect(observed.queueHandler).toBeDefined();
        });
        expect(mockClaudeLocal).toHaveBeenCalledWith(expect.objectContaining({
            saycodeSystemPromptEnabled: false,
        }));

        queuedMessages = 1;
        const handler = observed.queueHandler;
        const signal = observed.localAbortSignal;
        if (!handler || !signal) {
            throw new Error('local launcher did not start');
        }
        handler('from app', { permissionMode: 'default' });

        await vi.waitFor(() => {
            expect(signal.aborted).toBe(true);
        });
        expect(session.client.closeClaudeSessionTurn).not.toHaveBeenCalledWith('cancelled');

        localRun.resolve();

        await expect(launcher).resolves.toEqual({ type: 'switch' });
        expect(session.client.closeClaudeSessionTurn).toHaveBeenCalledWith('completed');
    });


    // 거절은 재시도 대상이 아니다. 이전 구조에서는 ExitCodeError 가 아닌 오류가
    // `continue` 로 떨어져 격리를 못 세우는 머신에서 무한 재기동이 됐다.
    it('stops instead of relaunching when the machine requires a sandbox it cannot provide', async () => {
        const { MandatorySandboxError } = await import('@/sandbox/sandboxPolicy');
        mockClaudeLocal.mockRejectedValue(
            new MandatorySandboxError('capability-unavailable', 'bwrap: Creating new namespace failed'),
        );

        const session = {
            sessionId: 'claude-session-3',
            path: '/tmp/project',
            client: {
                sendClaudeSessionMessage: vi.fn(),
                sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}),
                closeClaudeSessionTurn: vi.fn(),
                sendSessionEvent: vi.fn(),
                rpcHandlerManager: { registerHandler: vi.fn() },
            },
            queue: {
                reset: vi.fn(),
                setOnMessage: vi.fn(),
                size: vi.fn(() => 0),
            },
            addSessionFoundCallback: vi.fn(),
            removeSessionFoundCallback: vi.fn(),
            onAbort: vi.fn(),
            onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(),
            consumeOneTimeFlags: vi.fn(),
            claudeEnvVars: undefined,
            claudeArgs: undefined,
            mcpServers: {},
            allowedTools: [],
            hookSettingsPath: '/tmp/hook-settings.json',
            sandboxConfig: { enabled: true } as never,
            sandboxPolicyMode: 'mandatory' as const,
        };

        const result = await claudeLocalLauncher(session as any, {
            saycodeSystemPromptEnabled: false,
        });

        expect(result).toEqual({ type: 'exit', code: 1 });
        expect(mockClaudeLocal).toHaveBeenCalledTimes(1);
        // 왜 멈췄는지 사용자에게 남는다.
        expect(session.client.sendSessionEvent).toHaveBeenCalledWith(expect.objectContaining({
            message: expect.stringContaining('capability-unavailable'),
        }));
    });

    // 정책을 판정만 하고 이 경계까지 전달하지 않으면 local 모드는 계속 무경계다.
    it('passes the machine sandbox policy to the local run', async () => {
        const localRun = createDeferred<void>();
        mockClaudeLocal.mockImplementation(async () => { await localRun.promise; });

        const session = {
            sessionId: 'claude-session-4',
            path: '/tmp/project',
            client: {
                sendClaudeSessionMessage: vi.fn(),
                sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}),
                closeClaudeSessionTurn: vi.fn(),
                sendSessionEvent: vi.fn(),
                rpcHandlerManager: { registerHandler: vi.fn() },
            },
            queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: vi.fn(() => 0) },
            addSessionFoundCallback: vi.fn(),
            removeSessionFoundCallback: vi.fn(),
            onAbort: vi.fn(),
            onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(),
            consumeOneTimeFlags: vi.fn(),
            claudeEnvVars: undefined,
            claudeArgs: undefined,
            mcpServers: {},
            allowedTools: [],
            hookSettingsPath: '/tmp/hook-settings.json',
            sandboxConfig: { enabled: true } as never,
            sandboxPolicyMode: 'mandatory' as const,
        };

        const launcher = claudeLocalLauncher(session as any, { saycodeSystemPromptEnabled: false });
        await vi.waitFor(() => {
            expect(mockClaudeLocal).toHaveBeenCalledWith(expect.objectContaining({
                sandboxPolicyMode: 'mandatory',
            }));
        });
        localRun.resolve();
        await launcher;
    });

    // Saycode Desktop specs/terminal-native-agent R16: the native screen lent to `scode` moves accounts like the app conversation.
    it('reopens the lent native screen on another organization account when its request is refused for the limit', async () => {
        vi.stubEnv('HAPPY_AI_AUTH_SETUP_TOKEN_BINDING', 'binding-spent');
        vi.mocked(requestSetupTokenStart).mockResolvedValue({ state: 'allowed', validForMs: 15000 });
        vi.mocked(requestSetupTokenRebind).mockResolvedValue({ ok: true, environment: { HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: 'binding-next' } });
        let scannerOptions: ScannerOptions | undefined;
        mockCreateSessionScanner.mockImplementation(async (opts: ScannerOptions) => {
            scannerOptions = opts;
            return { onNewSession: vi.fn(), cleanup: vi.fn(async () => {}) };
        });
        const launches: Array<{ abort: AbortSignal; binding: string | undefined; initialPrompt?: string }> = [];
        const lastRun = createDeferred<void>();
        mockClaudeLocal.mockImplementation(async (opts: { abort: AbortSignal; initialPrompt?: string }) => {
            launches.push({ abort: opts.abort, binding: process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING, initialPrompt: opts.initialPrompt });
            if (launches.length === 2) return lastRun.promise;
            await new Promise<void>((resolve) => opts.abort.addEventListener('abort', () => resolve(), { once: true }));
        });
        const handlers = new Map<string, (params: any) => Promise<any>>();
        const terminalAttach = { notice: vi.fn(), say: vi.fn() };
        const session = {
            sessionId: 'claude-session-1', path: '/tmp/project', terminalAttach,
            client: {
                sessionId: 'happy-local',
                sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}),
                closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(), setClaudeRuntimeAccount: vi.fn(),
                rpcHandlerManager: { registerHandler: vi.fn((name: string, handler: (params: any) => Promise<any>) => { handlers.set(name, handler); }) },
            },
            queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: vi.fn(() => 0) },
            addSessionFoundCallback: vi.fn(), removeSessionFoundCallback: vi.fn(), onAbort: vi.fn(), onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(), consumeOneTimeFlags: vi.fn(), mcpServers: {}, allowedTools: [], hookSettingsPath: '/tmp/hook-settings.json',
        };

        const launcher = claudeLocalLauncher(session as any);
        await vi.waitFor(() => expect(launches).toHaveLength(1));
        // While the native screen has the conversation, the app's account requests are answered here.
        await expect(handlers.get('personal-claude-fallback')!({ action: 'status' })).resolves.toEqual({ version: 1, supported: false });
        scannerOptions!.onMessage({
            type: 'assistant', uuid: 'refused-1', isApiErrorMessage: true, error: 'rate_limit',
            apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 86_400, rateLimitType: 'seven_day' } },
            message: { content: [{ type: 'text', text: "You've hit your weekly limit" }] },
        });

        await vi.waitFor(() => expect(launches).toHaveLength(2));
        expect(launches[0].abort.aborted).toBe(true);
        // The reopened screen continues the refused request, as the app conversation does.
        expect(launches[0].initialPrompt).toBeUndefined();
        expect(launches[1]).toMatchObject({ binding: 'binding-next', initialPrompt: TERMINAL_CONTINUE_PROMPT });
        expect(terminalAttach.say).toHaveBeenCalledWith(terminalAccountLineFor('switching'));
        expect(launches[1].abort.aborted).toBe(false);
        // The refusal is the account's usage evidence, reported and handed to the switch like the app conversation's.
        expect(reportSetupTokenUsage).toHaveBeenCalledWith('happy-local', 'binding-spent', expect.objectContaining({ reason: 'rate-limited', windows: [expect.objectContaining({ kind: 'unified7d', pct: 100 })] }), expect.anything());
        expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-local', 'binding-spent', expect.objectContaining({ reason: 'rate-limited' }), expect.anything());
        expect(terminalAttach.notice).toHaveBeenCalledWith(TERMINAL_ACCOUNT_SWITCHED_NOTICE);
        expect(session.client.setClaudeRuntimeAccount).toHaveBeenCalledWith('binding-next');
        // A restart, not an end: no turn closes and the run keeps going on the same conversation.
        expect(session.client.closeClaudeSessionTurn).not.toHaveBeenCalled();
        expect(session.client.sendSessionEvent).toHaveBeenCalledWith(expect.objectContaining({ setupTokenRotation: { version: 1, state: 'switched' } }));

        lastRun.resolve();
        await expect(launcher).resolves.toEqual({ type: 'exit', code: 0 });
    });

    // Saycode Desktop specs/terminal-native-agent: a person holds the workspace while the terminal's Claude screen is up, and
    // its end is the evidence that frees the workspace for an automation (never a hold left behind).
    it('holds the workspace while the terminal Claude screen runs and records that it ended', async () => {
        const run = createDeferred<void>();
        mockClaudeLocal.mockImplementation(async () => { await run.promise; });
        const setNativeScreen = vi.fn();
        const session = {
            sessionId: 'claude-session-1', path: '/tmp/project',
            standaloneDrain: { workspaceExitObservation: true, setNativeScreen },
            automationContextExitEvidence: null as unknown,
            client: { sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}), closeClaudeSessionTurn: vi.fn(), rpcHandlerManager: { registerHandler: vi.fn() } },
            queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: vi.fn(() => 0) },
            addSessionFoundCallback: vi.fn(), removeSessionFoundCallback: vi.fn(), onAbort: vi.fn(), onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(), consumeOneTimeFlags: vi.fn(), mcpServers: {}, allowedTools: [], hookSettingsPath: '/tmp/hook-settings.json',
        };
        const launcher = claudeLocalLauncher(session as any);
        await vi.waitFor(() => expect(setNativeScreen).toHaveBeenLastCalledWith(true));
        expect(session.automationContextExitEvidence).toBeNull();
        run.resolve();
        await expect(launcher).resolves.toEqual({ type: 'exit', code: 0 });
        expect(setNativeScreen).toHaveBeenLastCalledWith(false);
        expect(session.automationContextExitEvidence).toEqual({ foregroundDrained: true, backgroundDrained: true, providerExitedCleanly: true });
    });

    it('does not call an unclean end of the terminal Claude screen clean', async () => {
        const { ExitCodeError } = await import('./claudeLocal');
        mockClaudeLocal.mockRejectedValue(new (ExitCodeError as any)(3));
        const session = {
            sessionId: 'claude-session-1', path: '/tmp/project',
            standaloneDrain: { workspaceExitObservation: true, setNativeScreen: vi.fn() },
            automationContextExitEvidence: null as unknown,
            client: { sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}), closeClaudeSessionTurn: vi.fn(), rpcHandlerManager: { registerHandler: vi.fn() } },
            queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: vi.fn(() => 0) },
            addSessionFoundCallback: vi.fn(), removeSessionFoundCallback: vi.fn(), onAbort: vi.fn(), onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(), consumeOneTimeFlags: vi.fn(), mcpServers: {}, allowedTools: [], hookSettingsPath: '/tmp/hook-settings.json',
        };
        await expect(claudeLocalLauncher(session as any)).resolves.toEqual({ type: 'exit', code: 3 });
        expect(session.automationContextExitEvidence).toMatchObject({ providerExitedCleanly: false });
    });

    // Saycode Desktop specs/terminal-native-agent: Claude Code's last record of a finished answer (`turn_duration`, written
    // after its Stop hooks) ends the app's turn — once it reached the app, so nothing reopens the turn after it.
    it('ends the app turn after the terminal Claude screen records a finished answer', async () => {
        let scannerOptions: ScannerOptions | undefined;
        mockCreateSessionScanner.mockImplementation(async (opts: ScannerOptions) => { scannerOptions = opts; return { onNewSession: vi.fn(), cleanup: vi.fn(async () => {}) }; });
        const run = createDeferred<void>();
        mockClaudeLocal.mockImplementation(async () => { await run.promise; });
        const sent = createDeferred<void>();
        const sends: string[] = [];
        const session = {
            sessionId: 'claude-session-1', path: '/tmp/project', terminalAttach: { notice: vi.fn(), say: vi.fn() },
            client: {
                sendClaudeSessionMessageFromLocalTranscript: vi.fn((message: { uuid: string }) => { sends.push(message.uuid); return message.uuid === 'a-1' ? sent.promise : Promise.resolve(); }),
                closeClaudeSessionTurn: vi.fn(), rpcHandlerManager: { registerHandler: vi.fn() },
            },
            queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: vi.fn(() => 0) },
            addSessionFoundCallback: vi.fn(), removeSessionFoundCallback: vi.fn(), onAbort: vi.fn(), onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(), consumeOneTimeFlags: vi.fn(), mcpServers: {}, allowedTools: [], hookSettingsPath: '/tmp/hook-settings.json',
        };
        const launcher = claudeLocalLauncher(session as any);
        await vi.waitFor(() => expect(scannerOptions).toBeDefined());
        scannerOptions!.onMessage({ type: 'assistant', uuid: 'a-1', message: { content: [{ type: 'text', text: '끝난 답' }] } });
        scannerOptions!.onMessage({ type: 'system', subtype: 'stop_hook_summary', uuid: 's-1' });
        scannerOptions!.onMessage({ type: 'system', subtype: 'turn_duration', uuid: 's-2', durationMs: 6958 });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(session.client.closeClaudeSessionTurn).not.toHaveBeenCalled();
        sent.resolve();
        await vi.waitFor(() => expect(session.client.closeClaudeSessionTurn).toHaveBeenCalledWith('completed'));
        expect(sends).toEqual(['a-1', 's-1', 's-2']);
        run.resolve();
        await launcher;
    });

    // Saycode Desktop specs/terminal-native-agent R10: Claude Code names the resumed conversation only through its start
    // hook, and a scanner that learns the id then would send its whole history to the app again.
    it('starts the scanner of a screen lent again on the conversation it resumes', async () => {
        mockClaudeLocal.mockImplementation(async () => {});
        const session = (terminalAttach?: object) => ({
            sessionId: null, path: '/tmp/project', terminalAttach,
            client: { getMetadata: () => ({ claudeSessionId: 'resumed-1' }), sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}), closeClaudeSessionTurn: vi.fn(), rpcHandlerManager: { registerHandler: vi.fn() } },
            queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: vi.fn(() => 0) },
            addSessionFoundCallback: vi.fn(), removeSessionFoundCallback: vi.fn(), onAbort: vi.fn(), onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(), consumeOneTimeFlags: vi.fn(), mcpServers: {}, allowedTools: [], hookSettingsPath: '/tmp/hook-settings.json',
        });
        await claudeLocalLauncher(session({ notice: vi.fn(), say: vi.fn() }) as any);
        expect(mockCreateSessionScanner).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 'resumed-1' }));
        await claudeLocalLauncher(session() as any);
        expect(mockCreateSessionScanner).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: null }));
    });

    // Saycode Desktop specs/terminal-native-agent: Claude Code writes the transcript only once the person sends the first
    // request, so a terminal screen left idle for a minute must still reach the app when they finally type.
    it('keeps waiting for the transcript of a terminal Claude screen the person has not typed into yet', async () => {
        const timeouts: Array<number | undefined> = [];
        mockCreateSessionScanner.mockImplementation(async (opts: { missingFileTimeoutMs?: number }) => { timeouts.push(opts.missingFileTimeoutMs); return { onNewSession: vi.fn(), cleanup: vi.fn(async () => {}) }; });
        mockClaudeLocal.mockImplementation(async () => {});
        const session = (terminalAttach?: object) => ({
            sessionId: 'claude-session-1', path: '/tmp/project', terminalAttach,
            client: { sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}), closeClaudeSessionTurn: vi.fn(), rpcHandlerManager: { registerHandler: vi.fn() } },
            queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: vi.fn(() => 0) },
            addSessionFoundCallback: vi.fn(), removeSessionFoundCallback: vi.fn(), onAbort: vi.fn(), onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(), consumeOneTimeFlags: vi.fn(), mcpServers: {}, allowedTools: [], hookSettingsPath: '/tmp/hook-settings.json',
        });
        await claudeLocalLauncher(session({ notice: vi.fn(), say: vi.fn() }) as any);
        await claudeLocalLauncher(session() as any);
        expect(timeouts).toEqual([Number.POSITIVE_INFINITY, undefined]);
    });

    // Saycode Desktop specs/terminal-native-agent: the folder was allowed in Saycode, so the terminal screen does not ask
    // Claude Code's "trust this folder?" again (a sandboxed screen could not record its own answer).
    it('records the folder as trusted before each terminal Claude screen, and only for that screen', async () => {
        mockCreateSessionScanner.mockImplementation(async () => ({ onNewSession: vi.fn(), cleanup: vi.fn(async () => {}) }));
        mockClaudeLocal.mockImplementation(async () => { expect(mockTrustFolder).toHaveBeenCalledTimes(1); });
        const session = (terminalAttach?: object) => ({
            sessionId: 'claude-session-1', path: '/tmp/검수 폴더', terminalAttach, claudeEnvVars: { CLAUDE_CONFIG_DIR: '/tmp/claude-config' },
            client: { sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}), closeClaudeSessionTurn: vi.fn(), rpcHandlerManager: { registerHandler: vi.fn() } },
            queue: { reset: vi.fn(), setOnMessage: vi.fn(), size: vi.fn(() => 0) },
            addSessionFoundCallback: vi.fn(), removeSessionFoundCallback: vi.fn(), onAbort: vi.fn(), onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(), consumeOneTimeFlags: vi.fn(), mcpServers: {}, allowedTools: [], hookSettingsPath: '/tmp/hook-settings.json',
        });
        await claudeLocalLauncher(session({ notice: vi.fn(), say: vi.fn() }) as any);
        expect(mockTrustFolder).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/tmp/검수 폴더', env: expect.objectContaining({ CLAUDE_CONFIG_DIR: '/tmp/claude-config' }) }));
        mockTrustFolder.mockClear();
        mockClaudeLocal.mockImplementation(async () => {});
        await claudeLocalLauncher(session() as any);
        expect(mockTrustFolder).not.toHaveBeenCalled();
    });

    it('routes scanner messages through local transcript replay so attachments can be uploaded', async () => {
        const localRun = createDeferred<void>();
        let scannerOptions: ScannerOptions | undefined;

        mockCreateSessionScanner.mockImplementation(async (opts: ScannerOptions) => {
            scannerOptions = opts;
            return {
                onNewSession: vi.fn(),
                cleanup: vi.fn(async () => {}),
            };
        });
        mockClaudeLocal.mockImplementation(async () => {
            await localRun.promise;
        });

        const session = {
            sessionId: 'claude-session-1',
            path: '/tmp/project',
            client: {
                sendClaudeSessionMessage: vi.fn(),
                sendClaudeSessionMessageFromLocalTranscript: vi.fn(async () => {}),
                closeClaudeSessionTurn: vi.fn(),
                rpcHandlerManager: {
                    registerHandler: vi.fn(),
                },
            },
            queue: {
                reset: vi.fn(),
                setOnMessage: vi.fn(),
                size: vi.fn(() => 0),
            },
            addSessionFoundCallback: vi.fn(),
            removeSessionFoundCallback: vi.fn(),
            onAbort: vi.fn(),
            onSessionFound: vi.fn(),
            onThinkingChange: vi.fn(),
            consumeOneTimeFlags: vi.fn(),
            claudeEnvVars: undefined,
            claudeArgs: undefined,
            mcpServers: {},
            allowedTools: [],
            hookSettingsPath: '/tmp/hook-settings.json',
            sandboxConfig: undefined,
        };

        const launcher = claudeLocalLauncher(session as any);

        await vi.waitFor(() => {
            expect(scannerOptions).toBeDefined();
        });

        scannerOptions!.onMessage({
            type: 'user',
            uuid: 'u-image-1',
            message: {
                content: [
                    { type: 'text', text: 'look' },
                    {
                        type: 'image',
                        source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
                    },
                ],
            },
        });

        await vi.waitFor(() => {
            expect(session.client.sendClaudeSessionMessageFromLocalTranscript).toHaveBeenCalledWith(
                expect.objectContaining({ uuid: 'u-image-1' }),
            );
        });
        expect(session.client.sendClaudeSessionMessage).not.toHaveBeenCalled();

        localRun.resolve();
        await launcher;
    });
});
