import { describe, it, expect, vi, beforeEach } from 'vitest';
import { claudeLocal } from './claudeLocal';
import { claudeCheckSession } from './utils/claudeCheckSession';

// Use vi.hoisted to ensure mock functions are available when vi.mock factory runs
const {
    mockSpawn,
    mockClaudeFindLastSession,
    mockInitializeSandbox,
    mockVerifySandboxCapability,
    mockWrapCommand,
    mockSandboxCleanup,
    mockLoggerDebug,
    markedConversations,
} = vi.hoisted(() => ({
    markedConversations: new Set<string>(),
    mockSpawn: vi.fn(),
    mockClaudeFindLastSession: vi.fn(),
    mockInitializeSandbox: vi.fn(),
    mockVerifySandboxCapability: vi.fn(),
    mockWrapCommand: vi.fn(),
    mockSandboxCleanup: vi.fn(),
    mockLoggerDebug: vi.fn(),
}));

vi.mock('cross-spawn', () => ({
    spawn: mockSpawn
}));

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: mockLoggerDebug,
        info: vi.fn(),
        warn: vi.fn(),
    }
}));

vi.mock('./utils/claudeFindLastSession', () => ({
    claudeFindLastSession: mockClaudeFindLastSession
}));

vi.mock('./utils/path', () => ({
    getProjectPath: vi.fn((path: string) => path)
}));

vi.mock('./utils/systemPrompt', () => ({
    CHAT_TITLE_SYSTEM_PROMPT: 'test-title-prompt',
    saycodeOwnedSystemPrompt: 'test-saycode-owned-prompt',
}));

vi.mock('@/prompt/agentOrchestrationPrompt', () => ({
    AGENT_ORCHESTRATION_SYSTEM_PROMPT: 'test-agent-orchestration-prompt',
}));

vi.mock('node:fs', () => ({
    mkdirSync: vi.fn(),
    // Every transcript exists; an endpoint conversation's mark only where a test puts one.
    existsSync: vi.fn((path: string) => !path.endsWith('.org-endpoint') || markedConversations.has(path))
}));

vi.mock('./utils/claudeCheckSession', () => ({
    claudeCheckSession: vi.fn(() => true) // Always return true (session exists)
}));

const { mockReadRootClaudeMode } = vi.hoisted(() => ({ mockReadRootClaudeMode: vi.fn((): 'ask' | 'sandbox' | undefined => undefined) }));
vi.mock('./utils/rootClaudeMode', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./utils/rootClaudeMode')>()),
    readRootClaudeMode: () => mockReadRootClaudeMode(),
    // The module's own callers use the local binding, so the context this file reads is mocked here too.
    currentRootClaudeContext: () => ({ uid: process.getuid?.(), rootClaudeMode: process.getuid?.() === 0 ? mockReadRootClaudeMode() : undefined }),
}));

vi.mock('@/sandbox/manager', () => ({
    initializeSandbox: mockInitializeSandbox,
    wrapCommand: mockWrapCommand,
}));

vi.mock('@/sandbox/executionCapability', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/sandbox/executionCapability')>()),
    verifySandboxExecutionCapability: mockVerifySandboxCapability,
}));

describe('claudeLocal --continue handling', () => {
    let onSessionFound: any;

    beforeEach(() => {
        // Mock spawn to resolve immediately
        mockSpawn.mockReturnValue({
            stdio: [null, null, null, null],
            on: vi.fn((event, callback) => {
                // Immediately call the 'exit' callback
                if (event === 'exit') {
                    process.nextTick(() => callback(0));
                }
            }),
            addListener: vi.fn(),
            removeListener: vi.fn(),
            kill: vi.fn(),
            stdout: { on: vi.fn() },
            stderr: { on: vi.fn() },
            stdin: {
                on: vi.fn(),
                end: vi.fn()
            }
        });

        onSessionFound = vi.fn();

        // Reset mocks
        vi.clearAllMocks();
        mockInitializeSandbox.mockResolvedValue(mockSandboxCleanup);
        mockWrapCommand.mockResolvedValue('wrapped claude command');
        mockVerifySandboxCapability.mockResolvedValue({ ok: true });
        mockSandboxCleanup.mockResolvedValue(undefined);
    });

    it('gives the local Claude the session scope but not lineage or spawn seeds (utils/childEnv)', async () => {
        const injected = { HAPPY_RECONNECT_SESSION_ID: 'cmr-poisoned', HAPPY_INITIAL_PROMPT: 'seed', APLUS_SESSION_ID: 'self-session' }
        Object.assign(process.env, injected)
        try {
            await claudeLocal({ abort: new AbortController().signal, sessionId: null, path: '/tmp', onSessionFound, claudeArgs: [] });
            const env = mockSpawn.mock.calls[0][2].env as Record<string, string>;
            expect(env.HAPPY_RECONNECT_SESSION_ID).toBeUndefined();
            expect(env.HAPPY_INITIAL_PROMPT).toBeUndefined();
            expect(env.APLUS_SESSION_ID).toBe('self-session');
        } finally {
            for (const key of Object.keys(injected)) delete process.env[key]
        }
    });

    // Saycode Desktop specs/terminal-native-agent R10·R16 — Claude Code writes the transcript with the first request, and
    // `--resume` of one that was never written exits 1 ("No conversation found with session ID").
    describe('on a screen lent to scode', () => {
        const id = '123e4567-e89b-12d3-a456-426614174000';
        const open = async (over: object) => {
            const ptyHost = { spawn: vi.fn((_command: string, _args: string[]) => mockSpawn()) };
            await claudeLocal({ abort: new AbortController().signal, sessionId: null, path: '/tmp', onSessionFound, hookSettingsPath: '/tmp/hooks.json', ptyHost: ptyHost as never, ...over });
            return ptyHost.spawn.mock.calls[0][1];
        };

        it.each([
            ['the daemon asked to resume', { claudeArgs: ['--resume', id] }],
            ['an account change opens again', { sessionId: id }],
        ])('opens a new conversation when the one %s was never written', async (_label, over) => {
            vi.mocked(claudeCheckSession).mockReturnValueOnce(false);
            expect(await open({ claudeEnvVars: { CLAUDE_CONFIG_DIR: '/conf' }, ...over })).not.toContain('--resume');
            expect(claudeCheckSession).toHaveBeenCalledWith(id, '/tmp', '/conf');
        });

        it('resumes a written one', async () => {
            const args = await open({ claudeArgs: ['--resume', id] });
            expect(args[args.indexOf('--resume') + 1]).toBe(id);
        });
    });

    // aplus specs/org-llm-endpoints r3 — another session's conversation can become the last one after runClaude checked.
    it.each([
        ['--continue picks', ['--continue']],
        ['--resume names', ['--resume', '123e4567-e89b-12d3-a456-426614174000']],
    ])('refuses before spawning when %s an endpoint conversation', async (_label, claudeArgs) => {
        mockClaudeFindLastSession.mockReturnValue('123e4567-e89b-12d3-a456-426614174000');
        markedConversations.add('/tmp/123e4567-e89b-12d3-a456-426614174000.org-endpoint');
        try {
            await expect(claudeLocal({ abort: new AbortController().signal, sessionId: null, path: '/tmp', onSessionFound, claudeArgs }))
                .rejects.toThrow(/사내 LLM/);
            expect(mockSpawn).not.toHaveBeenCalled();
            expect(onSessionFound).not.toHaveBeenCalled();
        } finally {
            markedConversations.clear();
        }
    });

    it('should convert --continue to --resume with last session ID', async () => {
        // Mock claudeFindLastSession to return a session ID
        mockClaudeFindLastSession.mockReturnValue('123e4567-e89b-12d3-a456-426614174000');

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: ['--continue'] // User wants to continue last session
        });

        // Verify spawn was called
        expect(mockSpawn).toHaveBeenCalled();

        // Get the args passed to spawn (second argument is the array)
        const spawnArgs = mockSpawn.mock.calls[0][1];

        // Should NOT contain --continue (converted to --resume)
        expect(spawnArgs).not.toContain('--continue');

        // Should NOT contain --session-id (no conflict)
        expect(spawnArgs).not.toContain('--session-id');

        // Should contain --resume with the found session ID
        expect(spawnArgs).toContain('--resume');
        expect(spawnArgs).toContain('123e4567-e89b-12d3-a456-426614174000');

        // Should notify about the session
        expect(onSessionFound).toHaveBeenCalledWith('123e4567-e89b-12d3-a456-426614174000');
    });

    it('should create new session when --continue but no sessions exist', async () => {
        // Mock claudeFindLastSession to return null (no sessions)
        mockClaudeFindLastSession.mockReturnValue(null);

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: ['--continue']
        });

        const spawnArgs = mockSpawn.mock.calls[0][1];

        // Should contain --session-id for new session
        expect(spawnArgs).toContain('--session-id');

        // Should not contain --resume or --continue
        expect(spawnArgs).not.toContain('--resume');
        expect(spawnArgs).not.toContain('--continue');
    });

    it('should add --session-id for normal new sessions without --continue', async () => {
        mockClaudeFindLastSession.mockReturnValue(null);

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [] // No session flags - new session
        });

        const spawnArgs = mockSpawn.mock.calls[0][1];
        expect(spawnArgs).toContain('--session-id');
        expect(spawnArgs).not.toContain('--continue');
        expect(spawnArgs).not.toContain('--resume');
    });

    it('should not log MCP authorization values when spawning Claude', async () => {
        const secret = 'Bearer live-argos-secret';

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            mcpServers: {
                argos: {
                    type: 'http',
                    url: 'https://argos.test/mcp',
                    headers: { Authorization: secret },
                },
            },
        });

        const debugOutput = mockLoggerDebug.mock.calls.flat().join('\n');
        expect(debugOutput).not.toContain(secret);
        expect(debugOutput).toContain('--mcp-config');
        expect(debugOutput).toContain('[REDACTED]');
    });

    // Saycode Desktop specs/terminal-native-agent R16: a screen reopened on another account continues the refused request.
    it('sends a first message as the last argument, after the single-value --settings', async () => {
        mockClaudeFindLastSession.mockReturnValue(null);
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: 'existing-session-123',
            path: '/tmp',
            onSessionFound,
            allowedTools: ['Read'],
            hookSettingsPath: '/tmp/hook-settings.json',
            initialPrompt: 'continue from where you stopped.',
        });
        const spawnArgs = mockSpawn.mock.calls[0][1] as string[];
        expect(spawnArgs.slice(-3)).toEqual(['--settings', '/tmp/hook-settings.json', 'continue from where you stopped.']);
        expect(spawnArgs).toContain('--resume');
    });

    it('drops a first message it cannot place after a single-value option', async () => {
        mockClaudeFindLastSession.mockReturnValue(null);
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: 'existing-session-123',
            path: '/tmp',
            onSessionFound,
            allowedTools: ['Read'],
            initialPrompt: 'continue from where you stopped.',
        });
        // `--allowedTools <tools...>` would take it as another tool.
        expect(mockSpawn.mock.calls[0][1]).not.toContain('continue from where you stopped.');
    });

    it('should handle --resume with specific session ID without conflict', async () => {
        mockClaudeFindLastSession.mockReturnValue(null);

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: 'existing-session-123',
            path: '/tmp',
            onSessionFound,
            claudeArgs: [] // No --continue
        });

        const spawnArgs = mockSpawn.mock.calls[0][1];
        expect(spawnArgs).toContain('--resume');
        expect(spawnArgs).toContain('existing-session-123');
        expect(spawnArgs).not.toContain('--session-id');
    });

    it('should remove --continue from claudeArgs after conversion', async () => {
        mockClaudeFindLastSession.mockReturnValue('session-456');

        const claudeArgs = ['--continue', '--other-flag'];

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs
        });

        // Verify spawn was called without --continue (it gets converted to --resume)
        const spawnArgs = mockSpawn.mock.calls[0][1];
        expect(spawnArgs).not.toContain('--continue');
        expect(spawnArgs).toContain('--other-flag');
    });

    it('should pass --resume to Claude when no session ID provided', async () => {
        const claudeArgs = ['--resume'];

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs
        });

        // --resume should still be in spawn args (NOT extracted)
        const spawnArgs = mockSpawn.mock.calls[0][1];
        expect(spawnArgs).toContain('--resume');
        // Should NOT have auto-found session ID
        expect(spawnArgs).not.toContain('--session-id');
    });

    it('should extract and use --resume <id> when session ID is provided', async () => {
        mockClaudeFindLastSession.mockReturnValue(null);
        const claudeArgs = ['--resume', 'abc-123-def'];

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs
        });

        // Should use provided ID in spawn args
        const spawnArgs = mockSpawn.mock.calls[0][1];
        expect(spawnArgs).toContain('--resume');
        expect(spawnArgs).toContain('abc-123-def');
        // Should NOT add --session-id (resume takes precedence)
        expect(spawnArgs).not.toContain('--session-id');
        // Should notify about the session being resumed
        expect(onSessionFound).toHaveBeenCalledWith('abc-123-def');
    });

    it('should handle -r short flag same as --resume', async () => {
        const claudeArgs = ['-r'];

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs
        });

        const spawnArgs = mockSpawn.mock.calls[0][1];
        expect(spawnArgs).toContain('-r');
    });

    it('keeps default-on child-session routing when the current policy is disabled', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            saycodeSystemPromptEnabled: false,
        });

        const spawnArgs = mockSpawn.mock.calls[0][1];
        const promptArgs = spawnArgs.join('\n');
        expect(spawnArgs).toContain('--append-system-prompt');
        expect(promptArgs).toContain('test-title-prompt');
        expect(promptArgs).not.toContain('test-saycode-owned-prompt');
        expect(promptArgs).not.toContain('<saycode-api-gateway>');
        expect(promptArgs).toContain('test-agent-orchestration-prompt');
    });

    it('keeps appending the Saycode-owned prompt alongside the title instruction when no policy is provided', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
        });

        const spawnArgs = mockSpawn.mock.calls[0][1];
        const promptArgs = spawnArgs.join('\n');
        expect(spawnArgs).toContain('--append-system-prompt');
        expect(promptArgs).toContain('test-title-prompt\n\ntest-saycode-owned-prompt\n\ntest-agent-orchestration-prompt');
        expect(promptArgs).toContain('{NAME}_SAYCODE_API_URL');
        expect(promptArgs.match(/<saycode-api-gateway>/g)).toHaveLength(1);
    });

    it('honors a per-block override that turns the Saycode-owned prompt off while the master value is on', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            saycodeSystemPromptEnabled: true,
            saycodePromptBlocks: { coAuthoredCredit: false },
        });

        const spawnArgs = mockSpawn.mock.calls[0][1];
        const promptArgs = spawnArgs.join('\n');
        expect(promptArgs).toContain('test-title-prompt');
        expect(promptArgs).not.toContain('test-saycode-owned-prompt');
        expect(promptArgs).toContain('test-agent-orchestration-prompt');
    });

    it('honors a per-block override that turns the Saycode-owned prompt on while the master value is off', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            saycodeSystemPromptEnabled: false,
            saycodePromptBlocks: { coAuthoredCredit: true },
        });

        const spawnArgs = mockSpawn.mock.calls[0][1];
        const promptArgs = spawnArgs.join('\n');
        expect(promptArgs).toContain('test-title-prompt\n\ntest-saycode-owned-prompt');
        expect(promptArgs).toContain('test-agent-orchestration-prompt');
    });

    it('drops child-session routing only when its block is explicitly disabled', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            saycodeSystemPromptEnabled: true,
            saycodePromptBlocks: { agentOrchestration: false },
        });

        const promptArgs = mockSpawn.mock.calls[0][1].join('\n');
        expect(promptArgs).toContain('test-title-prompt');
        expect(promptArgs).not.toContain('test-agent-orchestration-prompt');
    });

    it('should initialize sandbox, wrap command, and cleanup on exit', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp/workspace',
            onSessionFound,
            claudeArgs: [],
            sandboxConfig: {
                enabled: true,
                workspaceRoot: '~/projects',
                sessionIsolation: 'workspace',
                customWritePaths: [],
                denyReadPaths: ['~/.ssh'],
                extraWritePaths: ['/tmp'],
                denyWritePaths: ['.env'],
                networkMode: 'allowed',
                allowedDomains: [],
                deniedDomains: [],
                allowLocalBinding: true,
            },
        });

        expect(mockInitializeSandbox).toHaveBeenCalledWith(
            expect.objectContaining({ enabled: true }),
            '/tmp/workspace',
            'owner-choice',
        );
        expect(mockWrapCommand).toHaveBeenCalledWith(expect.stringContaining('--dangerously-skip-permissions'));
        expect(mockSpawn).toHaveBeenCalledWith(
            'wrapped claude command',
            [],
            expect.objectContaining({ shell: true, cwd: '/tmp/workspace' }),
        );
        expect(mockSandboxCleanup).toHaveBeenCalledTimes(1);
    });

    // Saycode Desktop specs/terminal-native-agent S5: without the session's own login the sandboxed Claude fell back
    // to the machine's personal login while usage was reported against the organization account.
    it.each([
        ['keeps the credential the daemon chose for the session', 'org-bundle', 'sk-ant-oat01-org'],
        ['still filters a token the daemon did not choose', undefined, undefined],
    ])('%s through the sandbox credential filter', async (_label, source, expected) => {
        vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'sk-ant-oat01-org')
        vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'machine-secret')
        vi.stubEnv('HAPPY_AI_AUTH_SOURCE', source)
        try {
            await claudeLocal({
                abort: new AbortController().signal,
                sessionId: null,
                path: '/tmp/workspace',
                onSessionFound,
                claudeArgs: [],
                sandboxConfig: {
                    enabled: true,
                    workspaceRoot: '~/projects',
                    sessionIsolation: 'workspace',
                    customWritePaths: [],
                    denyReadPaths: ['~/.ssh'],
                    extraWritePaths: ['/tmp'],
                    denyWritePaths: ['.env'],
                    networkMode: 'allowed',
                    allowedDomains: [],
                    deniedDomains: [],
                    allowLocalBinding: true,
                },
            });
            const env = mockSpawn.mock.calls[0][2].env as Record<string, string>;
            expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(expected);
            expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
        } finally {
            vi.unstubAllEnvs()
        }
    });

    // codexcli-org-requirements R10.10: under an organization ceiling the sandbox no longer adds bypass.
    it('does not add the bypass flag for the sandbox when bypass is not allowed', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp/workspace',
            onSessionFound,
            claudeArgs: ['--permission-mode', 'default'],
            allowBypass: false,
            sandboxConfig: {
                enabled: true,
                workspaceRoot: '~/projects',
                sessionIsolation: 'workspace',
                customWritePaths: [],
                denyReadPaths: [],
                extraWritePaths: [],
                denyWritePaths: [],
                networkMode: 'allowed',
                allowedDomains: [],
                deniedDomains: [],
                allowLocalBinding: true,
            },
        });
        const command = mockWrapCommand.mock.calls.at(-1)?.[0] as string;
        expect(command).not.toContain('--dangerously-skip-permissions');
        expect(command).toContain("'--permission-mode' 'default'");
    });

    // Claude Code refuses --dangerously-skip-permissions as root, so a sandboxed `scode` screen on a root daemon never
    // started. Each root mode gets the screen mode it means instead (aplus specs/root-daemon-claude-mode).
    it.each([
        ['opens the sandboxed screen in auto when the root runner chose no mode', undefined, 'auto'],
        ['opens the sandboxed screen in accept-edits when the root runner chose ask', 'ask' as const, 'acceptEdits'],
    ])('%s', async (_label, rootMode, expectedMode) => {
        const getuid = vi.spyOn(process as { getuid: () => number }, 'getuid').mockReturnValue(0);
        mockReadRootClaudeMode.mockReturnValue(rootMode);
        try {
            await claudeLocal({
                abort: new AbortController().signal,
                sessionId: null,
                path: '/tmp/workspace',
                onSessionFound,
                claudeArgs: [],
                sandboxConfig: {
                    enabled: true,
                    workspaceRoot: '~/projects',
                    sessionIsolation: 'workspace',
                    customWritePaths: [],
                    denyReadPaths: [],
                    extraWritePaths: [],
                    denyWritePaths: [],
                    networkMode: 'allowed',
                    allowedDomains: [],
                    deniedDomains: [],
                    allowLocalBinding: true,
                },
            });
        } finally {
            getuid.mockRestore();
            mockReadRootClaudeMode.mockReturnValue(undefined);
        }
        const command = mockWrapCommand.mock.calls.at(-1)?.[0] as string;
        expect(command).not.toContain('--dangerously-skip-permissions');
        expect(command).toContain(`'--permission-mode' '${expectedMode}'`);
    });

    // An explicit mode in the launch args is the caller's; the root default never replaces it.
    it('keeps a permission mode already in the args for a root runner', async () => {
        const getuid = vi.spyOn(process as { getuid: () => number }, 'getuid').mockReturnValue(0);
        try {
            await claudeLocal({
                abort: new AbortController().signal,
                sessionId: null,
                path: '/tmp/workspace',
                onSessionFound,
                claudeArgs: ['--permission-mode', 'plan'],
                sandboxConfig: {
                    enabled: true,
                    workspaceRoot: '~/projects',
                    sessionIsolation: 'workspace',
                    customWritePaths: [],
                    denyReadPaths: [],
                    extraWritePaths: [],
                    denyWritePaths: [],
                    networkMode: 'allowed',
                    allowedDomains: [],
                    deniedDomains: [],
                    allowLocalBinding: true,
                },
            });
        } finally {
            getuid.mockRestore();
        }
        const command = mockWrapCommand.mock.calls.at(-1)?.[0] as string;
        expect(command).toContain("'--permission-mode' 'plan'");
        expect(command).not.toContain("'auto'");
    });

    // The daemon's spawn already carries the skip flag for a session the app started with no mode (daemon/run.ts),
    // so a root runner must have it taken out of the args, not merely left unadded.
    it.each([
        ['auto for a root runner with no chosen mode', undefined, 'auto'],
        ['accept-edits for a root runner that chose ask', 'ask' as const, 'acceptEdits'],
    ])('replaces the daemon bypass flag with %s', async (_label, rootMode, expectedMode) => {
        const getuid = vi.spyOn(process as { getuid: () => number }, 'getuid').mockReturnValue(0);
        mockReadRootClaudeMode.mockReturnValue(rootMode);
        try {
            await claudeLocal({
                abort: new AbortController().signal,
                sessionId: null,
                path: '/tmp/workspace',
                onSessionFound,
                claudeArgs: ['--happy-starting-mode', 'remote', '--started-by', 'daemon', '--dangerously-skip-permissions'],
                sandboxConfig: {
                    enabled: true,
                    workspaceRoot: '~/projects',
                    sessionIsolation: 'workspace',
                    customWritePaths: [],
                    denyReadPaths: [],
                    extraWritePaths: [],
                    denyWritePaths: [],
                    networkMode: 'allowed',
                    allowedDomains: [],
                    deniedDomains: [],
                    allowLocalBinding: true,
                },
            });
        } finally {
            getuid.mockRestore();
            mockReadRootClaudeMode.mockReturnValue(undefined);
        }
        const command = mockWrapCommand.mock.calls.at(-1)?.[0] as string;
        expect(command).not.toContain('--dangerously-skip-permissions');
        expect(command).toContain(`'--permission-mode' '${expectedMode}'`);
    });

    // The daemon flag reaches the screen whether or not the project is sandboxed.
    it('replaces the daemon bypass flag for a root runner without a sandbox', async () => {
        const getuid = vi.spyOn(process as { getuid: () => number }, 'getuid').mockReturnValue(0);
        try {
            await claudeLocal({
                abort: new AbortController().signal,
                sessionId: null,
                path: '/tmp/workspace',
                onSessionFound,
                claudeArgs: ['--started-by', 'daemon', '--dangerously-skip-permissions'],
            });
        } finally {
            getuid.mockRestore();
        }
        const spawnedArgs = mockSpawn.mock.calls.at(-1)?.[1] as string[];
        expect(spawnedArgs).not.toContain('--dangerously-skip-permissions');
        expect(spawnedArgs.join(' ')).toContain('--permission-mode auto');
    });

    // The person accepted root bypass, so the daemon's flag stays and Claude Code needs IS_SANDBOX to allow it.
    it('keeps the daemon bypass flag with IS_SANDBOX=1 when the root runner chose sandbox', async () => {
        const getuid = vi.spyOn(process as { getuid: () => number }, 'getuid').mockReturnValue(0);
        mockReadRootClaudeMode.mockReturnValue('sandbox');
        try {
            await claudeLocal({
                abort: new AbortController().signal,
                sessionId: null,
                path: '/tmp/workspace',
                onSessionFound,
                claudeArgs: ['--started-by', 'daemon', '--dangerously-skip-permissions'],
            });
        } finally {
            getuid.mockRestore();
            mockReadRootClaudeMode.mockReturnValue(undefined);
        }
        const spawnedArgs = mockSpawn.mock.calls.at(-1)?.[1] as string[];
        expect(spawnedArgs).toContain('--dangerously-skip-permissions');
        expect((mockSpawn.mock.calls.at(-1)?.[2].env as Record<string, string>).IS_SANDBOX).toBe('1');
    });

    // `happy root-mode sandbox` (aplus specs/root-daemon-claude-mode) is the person's choice to skip prompts as root.
    it('keeps the bypass flag with IS_SANDBOX=1 when the root runner chose sandbox', async () => {
        const getuid = vi.spyOn(process as { getuid: () => number }, 'getuid').mockReturnValue(0);
        mockReadRootClaudeMode.mockReturnValue('sandbox');
        try {
            await claudeLocal({
                abort: new AbortController().signal,
                sessionId: null,
                path: '/tmp/workspace',
                onSessionFound,
                claudeArgs: [],
                sandboxConfig: {
                    enabled: true,
                    workspaceRoot: '~/projects',
                    sessionIsolation: 'workspace',
                    customWritePaths: [],
                    denyReadPaths: [],
                    extraWritePaths: [],
                    denyWritePaths: [],
                    networkMode: 'allowed',
                    allowedDomains: [],
                    deniedDomains: [],
                    allowLocalBinding: true,
                },
            });
        } finally {
            getuid.mockRestore();
            mockReadRootClaudeMode.mockReturnValue(undefined);
        }
        const command = mockWrapCommand.mock.calls.at(-1)?.[0] as string;
        expect(command).toContain('--dangerously-skip-permissions');
        const env = mockSpawn.mock.calls.at(-1)?.[2].env as Record<string, string>;
        expect(env.IS_SANDBOX).toBe('1');
    });


    // root 프로브(2026-09-10): 기본 Docker 에서 initialize 는 성공하고 감싼 자식이
    // `bwrap: Creating new namespace failed` 로 죽는다. mandatory 머신에서는 그
    // 자식을 아예 띄우지 않는다 — 띄우고 실패시키면 비격리 재시도 여지가 남는다.
    it('refuses before spawning when the sandbox cannot actually execute', async () => {
        mockVerifySandboxCapability.mockResolvedValue({
            ok: false,
            reason: 'namespace-denied',
            detail: 'bwrap: Creating new namespace failed: Operation not permitted',
        });

        await expect(claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            sandboxPolicyMode: 'mandatory',
            sandboxConfig: {
                enabled: true,
                sessionIsolation: 'workspace',
                customWritePaths: [],
                denyReadPaths: ['~/.ssh'],
                extraWritePaths: ['/tmp'],
                denyWritePaths: ['.env'],
                networkMode: 'allowed',
                allowedDomains: [],
                deniedDomains: [],
                allowLocalBinding: true,
            },
        })).rejects.toThrow(/capability-unavailable/);

        expect(mockSpawn).not.toHaveBeenCalled();
        expect(mockSandboxCleanup).toHaveBeenCalledTimes(1);
    });

    it('spawns the wrapped child when the sandbox can execute', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            sandboxPolicyMode: 'mandatory',
            sandboxConfig: {
                enabled: true,
                sessionIsolation: 'workspace',
                customWritePaths: [],
                denyReadPaths: ['~/.ssh'],
                extraWritePaths: ['/tmp'],
                denyWritePaths: ['.env'],
                networkMode: 'allowed',
                allowedDomains: [],
                deniedDomains: [],
                allowLocalBinding: true,
            },
        });

        expect(mockVerifySandboxCapability).toHaveBeenCalledTimes(1);
        expect(mockSpawn).toHaveBeenCalledWith(
            'wrapped claude command',
            [],
            expect.objectContaining({ shell: true }),
        );
    });

    // 개인 머신에는 없던 비용·동작을 넣지 않는다.
    it('does not probe sandbox capability on an owner-choice machine', async () => {
        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            sandboxConfig: {
                enabled: true,
                sessionIsolation: 'workspace',
                customWritePaths: [],
                denyReadPaths: ['~/.ssh'],
                extraWritePaths: ['/tmp'],
                denyWritePaths: ['.env'],
                networkMode: 'allowed',
                allowedDomains: [],
                deniedDomains: [],
                allowLocalBinding: true,
            },
        });

        expect(mockVerifySandboxCapability).not.toHaveBeenCalled();
    });

    // 공유 머신(mandatory)에서는 위 폴백이 곧 격리 해제다. 개인 머신의 위 동작은
    // 그대로 두고, 정책이 필수일 때만 child 를 띄우지 않고 사유와 함께 실패한다.
    it('refuses to spawn an unsandboxed child when the machine policy is mandatory', async () => {
        mockInitializeSandbox.mockRejectedValue(new Error('bwrap unavailable'));

        await expect(claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            sandboxPolicyMode: 'mandatory',
            sandboxConfig: {
                enabled: true,
                sessionIsolation: 'workspace',
                customWritePaths: [],
                denyReadPaths: ['~/.ssh'],
                extraWritePaths: ['/tmp'],
                denyWritePaths: ['.env'],
                networkMode: 'allowed',
                allowedDomains: [],
                deniedDomains: [],
                allowLocalBinding: true,
            },
        })).rejects.toThrow(/init-failed/);

        expect(mockSpawn).not.toHaveBeenCalled();
    });

    it('should continue without sandbox when initialization fails', async () => {
        mockInitializeSandbox.mockRejectedValue(new Error('sandbox failed'));

        await claudeLocal({
            abort: new AbortController().signal,
            sessionId: null,
            path: '/tmp',
            onSessionFound,
            claudeArgs: [],
            sandboxConfig: {
                enabled: true,
                sessionIsolation: 'workspace',
                customWritePaths: [],
                denyReadPaths: ['~/.ssh'],
                extraWritePaths: ['/tmp'],
                denyWritePaths: ['.env'],
                networkMode: 'allowed',
                allowedDomains: [],
                deniedDomains: [],
                allowLocalBinding: true,
            },
        });

        expect(mockWrapCommand).not.toHaveBeenCalled();
        expect(mockSpawn).toHaveBeenCalledWith(
            'node',
            expect.any(Array),
            expect.objectContaining({ shell: false }),
        );
        const spawnedArgs = mockSpawn.mock.calls[0][1];
        expect(spawnedArgs).not.toContain('--dangerously-skip-permissions');
    });
});
