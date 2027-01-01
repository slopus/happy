import { spawn as crossSpawn } from "cross-spawn";
import { resolve, join } from "node:path";
import { createInterface } from "node:readline";
import { mkdirSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { logger } from "@/ui/logger";
import { ensureLocalProxyBypass } from "./utils/proxyBypass";
import { claudeCheckSession } from "./utils/claudeCheckSession";
import { claudeFindLastSession } from "./utils/claudeFindLastSession";
import { getProjectPath } from "./utils/path";
import { assertRemoteOnlyForOrgEndpoint, ORG_ENDPOINT_LOCAL_MODE_REFUSAL } from "./utils/orgEndpointLocalMode";
import { isOrgEndpointConversation } from "./utils/orgEndpointConversation";
import { projectPath } from "@/projectPath";
import { CHAT_TITLE_SYSTEM_PROMPT, saycodeOwnedSystemPrompt } from "./utils/systemPrompt";
import { SAYCODE_API_GATEWAY_PROMPT } from '@/prompt/saycodeApiGatewayPrompt';
import { isSaycodePromptBlockEnabled, type SaycodePromptBlockOverrides } from "@/prompt/promptProvenance";
import { withDevelopmentGuidance } from "@/aplus/mergeAplusMcpServers";
import { AGENT_ORCHESTRATION_SYSTEM_PROMPT } from '@/prompt/agentOrchestrationPrompt';
import type { SandboxConfig } from "@/persistence";
import { initializeSandbox, wrapCommand } from "@/sandbox/manager";
import { filterCredentialsFromEnv } from "@/sandbox/config";
import { MandatorySandboxError, resolveSandboxInitFailureAction, type SandboxPolicyMode } from "@/sandbox/sandboxPolicy";
import { describeSandboxCapabilityFailure, verifySandboxExecutionCapability } from "@/sandbox/executionCapability";
import { sanitizeChildEnv } from "@/utils/childEnv";
import { currentRootClaudeContext, hasPermissionModeArg, resolveRootClaudeLaunch, rootScreenLaunchArgs } from "./utils/rootClaudeMode";
import { CLAUDE_AUTH_OVERRIDE_ENV_KEYS } from "./utils/claudeAuthOverrideEnv";
import { HAPPY_AI_AUTH_SOURCE_ENV, normalizeAiAuthSource } from "@/usage/aiAuthSource";

/**
 * Error thrown when the Claude process exits with a non-zero exit code.
 */
export class ExitCodeError extends Error {
    public readonly exitCode: number;

    constructor(exitCode: number) {
        super(`Process exited with code: ${exitCode}`);
        this.name = 'ExitCodeError';
        this.exitCode = exitCode;
    }
}


// Get Claude CLI path from project root
export const claudeCliPath = resolve(join(projectPath(), 'scripts', 'claude_local_launcher.cjs'))

/**
 * The sandbox keeps the machine's secrets away from the agent, but the credential the daemon chose for this session is
 * Claude's own login. Filtered out, Claude falls back to the machine's login and spends another account than the one
 * the session reports (Saycode Desktop specs/terminal-native-agent S5). Remote runs pass it the same way (sdk/credentialPin.ts).
 */
function keepSessionCredential(filtered: Record<string, string>, inherited: Record<string, string>): Record<string, string> {
    if (normalizeAiAuthSource(inherited[HAPPY_AI_AUTH_SOURCE_ENV]) === 'unknown') return filtered;
    const env = { ...filtered };
    for (const key of CLAUDE_AUTH_OVERRIDE_ENV_KEYS) {
        if (inherited[key] !== undefined) env[key] = inherited[key];
    }
    return env;
}

function quoteShellArg(value: string): string {
    return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function claudeLocal(opts: {
    abort: AbortSignal,
    sessionId: string | null,
    mcpServers?: Record<string, any>,
    path: string,
    onSessionFound: (id: string) => void,
    onThinkingChange?: (thinking: boolean) => void,
    claudeEnvVars?: Record<string, string>,
    claudeArgs?: string[],
    allowedTools?: string[],
    saycodeSystemPromptEnabled?: boolean,
    /** Per-block overrides; default-on blocks do not inherit saycodeSystemPromptEnabled. */
    saycodePromptBlocks?: SaycodePromptBlockOverrides,
    /** Path to temporary settings file with SessionStart hook (optional - for session tracking) */
    hookSettingsPath?: string,
    sandboxConfig?: SandboxConfig,
    /** 생략하면 개인 머신(owner-choice)으로 본다 — sandbox/sandboxPolicy.ts */
    sandboxPolicyMode?: SandboxPolicyMode,
    /** False under an organization permission ceiling (codexcli-org-requirements R10.10): the sandbox adds no bypass flag. */
    allowBypass?: boolean,
    /**
     * Saycode Desktop specs/terminal-native-agent: run the native screen in the terminal this daemon-spawned runner lends to
     * `scode`, instead of the runner's own stdio (it has none). The same command, sandbox wrapping included; without fd 3,
     * which only ever carried the JS build's fetch timings (the native binary sends none).
     */
    ptyHost?: import('./terminalAttach/ptyHost').ClaudePtyHost,
    /** The screen's first message (Saycode Desktop specs/terminal-native-agent R16: a refused request continued on another account). */
    initialPrompt?: string,
}) {
    // Every way to the terminal's Claude, the offline fallback included (aplus specs/org-llm-endpoints r3).
    assertRemoteOnlyForOrgEndpoint(process.env, 'local');

    // Ensure project directory exists
    const projectDir = getProjectPath(opts.path);
    mkdirSync(projectDir, { recursive: true });

    // Check if claudeArgs contains --continue or --resume (user passed these flags)
    const hasContinueFlag = opts.claudeArgs?.includes('--continue');
    const hasResumeFlag = opts.claudeArgs?.includes('--resume');
    const hasUserSessionControl = hasContinueFlag || hasResumeFlag;

    // Determine if we have an existing session to resume
    // Session ID will always be provided by hook (SessionStart) when Claude starts
    let startFrom = opts.sessionId;

    // Handle session-related flags from claudeArgs to ensure transparent behavior
    // We intercept these flags to use happy-cli's session storage rather than Claude's default
    //
    // Supported patterns:
    // --continue / -c           : Resume last session in current directory
    // --resume / -r             : Resume last session (picker in Claude, but we handle)
    // --resume <id> / -r <id>   : Resume specific session by ID
    // --session-id <uuid>       : Use specific UUID for new session

    // Helper to find and extract flag with optional value
    const extractFlag = (flags: string[], withValue: boolean = false): { found: boolean; value?: string } => {
        if (!opts.claudeArgs) return { found: false };

        for (const flag of flags) {
            const index = opts.claudeArgs.indexOf(flag);
            if (index !== -1) {
                if (withValue && index + 1 < opts.claudeArgs.length) {
                    const nextArg = opts.claudeArgs[index + 1];
                    // Check if next arg looks like a value (doesn't start with -)
                    if (!nextArg.startsWith('-')) {
                        const value = nextArg;
                        // Remove both flag and value
                        opts.claudeArgs = opts.claudeArgs.filter((_, i) => i !== index && i !== index + 1);
                        return { found: true, value };
                    }
                }
                // Don't extract if value was required but not found
                if (!withValue) {
                    opts.claudeArgs = opts.claudeArgs.filter((_, i) => i !== index);
                    return { found: true };
                }
                return { found: false };
            }
        }
        return { found: false };
    };

    // 1. Check for --session-id <uuid> (explicit new session with specific ID)
    const sessionIdFlag = extractFlag(['--session-id'], true);
    if (sessionIdFlag.found && sessionIdFlag.value) {
        startFrom = null; // Force new session mode, will use this ID below
        logger.debug(`[ClaudeLocal] Using explicit --session-id: ${sessionIdFlag.value}`);
    }

    // 2. Check for --resume <id> / -r <id> (resume specific session)
    if (!startFrom && !sessionIdFlag.value) {
        const resumeFlag = extractFlag(['--resume', '-r'], true);
        if (resumeFlag.found) {
            if (resumeFlag.value) {
                startFrom = resumeFlag.value;
                logger.debug(`[ClaudeLocal] Using provided session ID from --resume: ${startFrom}`);
            } else {
                // --resume without value: find last session
                const lastSession = claudeFindLastSession(opts.path);
                if (lastSession) {
                    startFrom = lastSession;
                    logger.debug(`[ClaudeLocal] --resume: Found last session: ${lastSession}`);
                }
            }
        }
    }

    // 3. Check for --continue / -c (resume last session)
    if (!startFrom && !sessionIdFlag.value) {
        const continueFlag = extractFlag(['--continue', '-c'], false);
        if (continueFlag.found) {
            const lastSession = claudeFindLastSession(opts.path);
            if (lastSession) {
                startFrom = lastSession;
                logger.debug(`[ClaudeLocal] --continue: Found last session: ${lastSession}`);
            }
        }
    }
    // Saycode Desktop specs/terminal-native-agent R10·R16: Claude Code writes a conversation with its first request. One
    // the person left without writing has nothing to resume, and `--resume` of it exits before a screen opens.
    if (startFrom && opts.ptyHost && !claudeCheckSession(startFrom, opts.path, opts.claudeEnvVars?.CLAUDE_CONFIG_DIR)) {
        logger.debug(`[ClaudeLocal] ${startFrom} was never written; the lent screen opens a new conversation`);
        startFrom = null;
    }
    // Checked where it is picked: another session's conversation can become this directory's last after runClaude's
    // check, and an endpoint conversation must not go on under this machine's login (aplus specs/org-llm-endpoints r3).
    if (startFrom && isOrgEndpointConversation(projectDir, startFrom)) throw new Error(ORG_ENDPOINT_LOCAL_MODE_REFUSAL);
    // Session ID handling depends on whether we have a hook server
    // - With hookSettingsPath: Session ID comes from Claude via hook (normal mode)
    // - Without hookSettingsPath: We generate session ID ourselves (offline mode)
    const explicitSessionId = sessionIdFlag.value || null;
    let newSessionId: string | null = null;
    let effectiveSessionId: string | null = startFrom;

    if (!opts.hookSettingsPath) {
        // Offline mode: Generate session ID if not resuming
        // Priority: 1. startFrom (resuming), 2. explicit --session-id, 3. generate new UUID
        newSessionId = startFrom ? null : (explicitSessionId || randomUUID());
        effectiveSessionId = startFrom || newSessionId!;

        // Notify about session ID immediately (we know it upfront in offline mode)
        if (startFrom) {
            logger.debug(`[ClaudeLocal] Resuming session: ${startFrom}`);
            opts.onSessionFound(startFrom);
        } else if (explicitSessionId) {
            logger.debug(`[ClaudeLocal] Using explicit session ID: ${explicitSessionId}`);
            opts.onSessionFound(explicitSessionId);
        } else {
            logger.debug(`[ClaudeLocal] Generated new session ID: ${newSessionId}`);
            opts.onSessionFound(newSessionId!);
        }
    } else {
        // Normal mode with hook server: Session ID comes from Claude via hook
        if (startFrom) {
            logger.debug(`[ClaudeLocal] Will resume existing session: ${startFrom}`);
        } else if (hasUserSessionControl) {
            logger.debug(`[ClaudeLocal] User passed ${hasContinueFlag ? '--continue' : '--resume'} flag, session ID will be determined by hook`);
        } else {
            logger.debug(`[ClaudeLocal] Fresh start, session ID will be provided by hook`);
        }
    }

    // Thinking state
    let thinking = false;
    let stopThinkingTimeout: NodeJS.Timeout | null = null;
    const updateThinking = (newThinking: boolean) => {
        if (thinking !== newThinking) {
            thinking = newThinking;
            logger.debug(`[ClaudeLocal] Thinking state changed to: ${thinking}`);
            if (opts.onThinkingChange) {
                opts.onThinkingChange(thinking);
            }
        }
    };

    // Spawn the process
    try {
        // Start the interactive process
        process.stdin.pause();

        // Force blocking I/O on the inherited stdin fd. Node leaves O_NONBLOCK
        // set after libuv-mode reads (which Ink and our drain helper both do
        // upstream of this spawn). When the child claude code inherits the fd
        // and tries to read in blocking mode, EAGAIN comes back instead of
        // bytes — the visible symptom is duplicated cursors and garbled echo
        // on macOS/Linux right after a remote→local switch (slopus/happy#301
        // family). Setting setBlocking(true) here clears O_NONBLOCK before
        // crossSpawn dups the fd into the child.
        const stdinHandle = (process.stdin as any)._handle;
        if (stdinHandle && typeof stdinHandle.setBlocking === 'function') {
            try {
                stdinHandle.setBlocking(true);
                logger.debug('[ClaudeLocal] forced stdin to blocking mode before spawn');
            } catch (err) {
                logger.debug('[ClaudeLocal] setBlocking(true) failed: ' + String(err));
            }
        }

        await new Promise<void>((r, reject) => {
            const args: string[] = []

            // Session/resume args depend on whether we're in offline mode or hook mode
            if (!opts.hookSettingsPath) {
                // Offline mode: We control session ID
                const hasResumeFlag = opts.claudeArgs?.includes('--resume') || opts.claudeArgs?.includes('-r');
                if (startFrom) {
                    // Resume existing session (Claude preserves the session ID)
                    args.push('--resume', startFrom)
                } else if (!hasResumeFlag && newSessionId) {
                    // New session with our generated UUID
                    args.push('--session-id', newSessionId)
                }
            } else {
                // Normal mode with hook: Add --resume if we found a session to resume
                // (Flags have been extracted, so we re-add --resume with the session ID we found)
                if (startFrom) {
                    args.push('--resume', startFrom);
                }
            }
            // If hasResumeFlag && !startFrom: --resume is in claudeArgs, let Claude handle it

            // The chat title instruction always ships — it is product plumbing,
            // not Saycode-owned behavioral guidance (see claudePrompt.ts). Only
            // the Saycode-owned remainder (commit credits) is gated.
            const localSystemPrompt = [
                CHAT_TITLE_SYSTEM_PROMPT,
                isSaycodePromptBlockEnabled(
                    'coAuthoredCredit', opts.saycodePromptBlocks, opts.saycodeSystemPromptEnabled,
                ) ? saycodeOwnedSystemPrompt : undefined,
                isSaycodePromptBlockEnabled(
                    'agentOrchestration', opts.saycodePromptBlocks, opts.saycodeSystemPromptEnabled,
                ) ? AGENT_ORCHESTRATION_SYSTEM_PROMPT : undefined,
                opts.saycodeSystemPromptEnabled !== false ? SAYCODE_API_GATEWAY_PROMPT : undefined,
            ].filter(Boolean).join('\n\n');
            args.push('--append-system-prompt', localSystemPrompt);

            if (opts.mcpServers && Object.keys(opts.mcpServers).length > 0) {
                args.push('--mcp-config', JSON.stringify({
                    mcpServers: withDevelopmentGuidance(opts.mcpServers, isSaycodePromptBlockEnabled(
                        'developmentGuidance', opts.saycodePromptBlocks, opts.saycodeSystemPromptEnabled,
                    )),
                }));
            }

            if (opts.allowedTools && opts.allowedTools.length > 0) {
                args.push('--allowedTools', opts.allowedTools.join(','));
            }

            // Add custom Claude arguments
            if (opts.claudeArgs) {
                args.push(...opts.claudeArgs)
            }

            // Add hook settings for session tracking (when available)
            if (opts.hookSettingsPath) {
                args.push('--settings', opts.hookSettingsPath);
                logger.debug(`[ClaudeLocal] Using hook settings: ${opts.hookSettingsPath}`);
                // Last, after a single-value option: `--allowedTools`/`--mcp-config` take every word that follows them.
                if (opts.initialPrompt) args.push(opts.initialPrompt);
            }

            if (!claudeCliPath || !existsSync(claudeCliPath)) {
                throw new Error('Claude local launcher not found. Please ensure HAPPY_PROJECT_ROOT is set correctly for development.');
            }

            // Prepare environment variables
            // When sandbox is enabled, filter out credentials to prevent exposure
            const inheritedEnv = { ...sanitizeChildEnv(process.env, { boundary: 'in-session' }), ...opts.claudeEnvVars };
            const baseEnv = opts.sandboxConfig?.enabled
                ? keepSessionCredential(filterCredentialsFromEnv(inheritedEnv), inheritedEnv)
                : inheritedEnv;
            const env = baseEnv;

            // Claude Code's own screen refuses to skip permission prompts as root and exits before it starts, and a
            // session the app started with no mode already carries that request from the daemon's spawn
            // (daemon/run.ts). On a root runner it becomes the mode its person chose (specs/root-daemon-claude-mode R4).
            const rootContext = currentRootClaudeContext();
            const rootScreen = opts.allowBypass === false
                ? { args: [...args], env: {} as Record<string, string> } // an organization ceiling already set the mode
                : rootScreenLaunchArgs(args, rootContext);
            const screenArgs = rootScreen.args;
            Object.assign(env, rootScreen.env);

            if (opts.mcpServers && Object.keys(opts.mcpServers).length > 0) {
                ensureLocalProxyBypass(env);
            }

            logger.debug(`[ClaudeLocal] Spawning launcher: ${claudeCliPath}`);
            const loggedArgs = screenArgs.map((arg, index) => {
                if (screenArgs[index - 1] === '--mcp-config') return '[REDACTED]';
                if (arg.startsWith('--mcp-config=')) return '--mcp-config=[REDACTED]';
                return arg;
            });
            logger.debug(`[ClaudeLocal] Args: ${JSON.stringify(loggedArgs)}`);

            (async () => {
                let cleanupSandbox: (() => Promise<void>) | null = null;
                let spawnCommand: string | null = null;
                let spawnArgs: string[] = [claudeCliPath, ...screenArgs];
                let spawnWithShell = false;

                const initFailureAction = resolveSandboxInitFailureAction(
                    opts.sandboxPolicyMode ?? 'owner-choice',
                );

                if (opts.sandboxConfig?.enabled) {
                    if (process.platform === 'win32') {
                        if (initFailureAction === 'abort') {
                            reject(new MandatorySandboxError('init-failed', 'sandbox is not supported on Windows'));
                            return;
                        }
                        logger.warn('[ClaudeLocal] Sandbox is not supported on Windows; continuing without sandbox.');
                    } else {
                        try {
                            cleanupSandbox = await initializeSandbox(
                                opts.sandboxConfig,
                                opts.path,
                                opts.sandboxPolicyMode ?? 'owner-choice',
                            );

                            // The sandbox is the guardrail, so the screen skips prompts — on a root runner through the
                            // same root policy as the args above, because Claude Code refuses the flag as root (R4).
                            const sandboxLaunch = resolveRootClaudeLaunch({ ...rootContext, requestedMode: 'bypassPermissions' });
                            if (opts.allowBypass === false) {
                                // An organization ceiling already put its mode in the args (codexcli-org-requirements R10.10).
                            } else if (sandboxLaunch.kind === 'as-requested' || sandboxLaunch.kind === 'sandbox') {
                                if (!spawnArgs.includes('--dangerously-skip-permissions')) spawnArgs = [...spawnArgs, '--dangerously-skip-permissions'];
                                if (sandboxLaunch.kind === 'sandbox') Object.assign(env, sandboxLaunch.env);
                            } else if (!hasPermissionModeArg(spawnArgs)) {
                                spawnArgs = [...spawnArgs, '--permission-mode', sandboxLaunch.kind === 'ask' ? 'acceptEdits' : 'auto'];
                            }

                            const fullCommand = [
                                'node',
                                ...spawnArgs.map((arg) => quoteShellArg(arg)),
                            ].join(' ');

                            // 초기화 성공은 격리 성공의 증거가 아니다 — 비특권
                            // 컨테이너에서는 감싼 자식이 namespace 생성에서 죽는다.
                            // mandatory 머신에서는 자식을 띄우기 전에 확인한다.
                            if (initFailureAction === 'abort') {
                                const capability = await verifySandboxExecutionCapability();
                                if (!capability.ok) {
                                    throw new MandatorySandboxError(
                                        'capability-unavailable',
                                        describeSandboxCapabilityFailure(capability),
                                    );
                                }
                            }

                            spawnCommand = await wrapCommand(fullCommand);
                            spawnWithShell = true;

                            logger.info(
                                `[ClaudeLocal] Sandbox enabled: workspace=${opts.sandboxConfig.workspaceRoot ?? opts.path}, network=${opts.sandboxConfig.networkMode}`,
                            );
                        } catch (error) {
                            // 초기화가 성공한 뒤 wrapCommand 가 실패했을 수도 있다.
                            // 그때 cleanup 을 버리면 SandboxManager 가 초기화된
                            // 상태로 남으므로, 폴백/중단 어느 쪽이든 먼저 정리한다.
                            const pendingCleanup = cleanupSandbox;
                            cleanupSandbox = null;
                            if (pendingCleanup) {
                                await pendingCleanup().catch((cleanupError) => {
                                    logger.debug(`[ClaudeLocal] Sandbox cleanup after init failure failed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`);
                                });
                            }
                            if (initFailureAction === 'abort') {
                                // 공유 머신에서 비격리 child 를 띄우지 않는다.
                                reject(error instanceof MandatorySandboxError
                                    ? error
                                    : new MandatorySandboxError(
                                        'init-failed',
                                        error instanceof Error ? error.message : String(error),
                                    ));
                                return;
                            }
                            logger.warn('[ClaudeLocal] Failed to initialize sandbox; continuing without sandbox.', error);
                            spawnCommand = null;
                            spawnWithShell = false;
                            spawnArgs = [claudeCliPath, ...screenArgs];
                            if (!rootScreen.env.IS_SANDBOX) delete env.IS_SANDBOX;
                        }
                    }
                }

                const ptyEnv = () => Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
                // Use cross-spawn so `node` resolves to `node.exe` on Windows
                // (issue #1082 — same root cause as #1022 at a different site).
                const child = opts.ptyHost
                    ? opts.ptyHost.spawn(
                        spawnWithShell && spawnCommand ? '/bin/sh' : process.execPath,
                        spawnWithShell && spawnCommand ? ['-c', spawnCommand] : spawnArgs,
                        { cwd: opts.path, env: ptyEnv(), abort: opts.abort },
                    )
                    : crossSpawn(
                        spawnWithShell && spawnCommand ? spawnCommand : 'node',
                        spawnWithShell ? [] : spawnArgs,
                        {
                            stdio: ['inherit', 'inherit', 'inherit', 'pipe'],
                            signal: opts.abort,
                            cwd: opts.path,
                            env,
                            shell: spawnWithShell,
                            windowsHide: true,
                        },
                    );

                // Listen to the custom fd (fd 3) for thinking state tracking (a pseudo-terminal child has none)
                const fd3 = opts.ptyHost ? null : (child as ReturnType<typeof crossSpawn>).stdio[3];
                if (fd3) {
                    const rl = createInterface({
                        input: fd3 as any,
                        crlfDelay: Infinity
                    });

                    // Track active fetches for thinking state
                    const activeFetches = new Map<number, { hostname: string, path: string, startTime: number }>();

                    rl.on('line', (line) => {
                        try {
                            const message = JSON.parse(line);

                            switch (message.type) {
                                case 'fetch-start':
                                    activeFetches.set(message.id, {
                                        hostname: message.hostname,
                                        path: message.path,
                                        startTime: message.timestamp
                                    });

                                    // Clear any pending stop timeout
                                    if (stopThinkingTimeout) {
                                        clearTimeout(stopThinkingTimeout);
                                        stopThinkingTimeout = null;
                                    }

                                    // Start thinking
                                    updateThinking(true);
                                    break;

                                case 'fetch-end':
                                    activeFetches.delete(message.id);

                                    // Stop thinking when no active fetches
                                    if (activeFetches.size === 0 && thinking && !stopThinkingTimeout) {
                                        stopThinkingTimeout = setTimeout(() => {
                                            if (activeFetches.size === 0) {
                                                updateThinking(false);
                                            }
                                            stopThinkingTimeout = null;
                                        }, 500); // Small delay to avoid flickering
                                    }
                                    break;

                                default:
                                    logger.debug(`[ClaudeLocal] Unknown message type: ${message.type}`);
                            }
                        } catch (e) {
                            // Not JSON, ignore (could be other output)
                            logger.debug(`[ClaudeLocal] Non-JSON line from fd3: ${line}`);
                        }
                    });

                    rl.on('error', (err) => {
                        console.error('Error reading from fd 3:', err);
                    });

                    // Cleanup on child exit
                    child.on('exit', () => {
                        if (stopThinkingTimeout) {
                            clearTimeout(stopThinkingTimeout);
                        }
                        updateThinking(false);
                    });
                }
                child.on('error', (error) => {
                    // Ignore
                });
                child.on('exit', async (code, signal) => {
                    if (cleanupSandbox) {
                        try {
                            await cleanupSandbox();
                        } catch (error) {
                            logger.warn('[ClaudeLocal] Failed to reset sandbox after session exit.', error);
                        }
                    }

                    if (signal === 'SIGTERM' && opts.abort.aborted) {
                        // Normal termination due to abort signal
                        r();
                    } else if (signal) {
                        reject(new Error(`Process terminated with signal: ${signal}`));
                    } else if (code !== 0 && code !== null) {
                        // Non-zero exit code - propagate it
                        reject(new ExitCodeError(code));
                    } else {
                        r();
                    }
                });
            })().catch(reject);
        });
    } finally {
        process.stdin.resume();
        if (stopThinkingTimeout) {
            clearTimeout(stopThinkingTimeout);
            stopThinkingTimeout = null;
        }
        updateThinking(false);
    }

    // Return the effective session ID (what was actually used)
    // - In offline mode: Our generated or resumed session ID
    // - In hook mode: The session ID from startFrom (if resuming) or null (new session - hook will report ID)
    return effectiveSessionId;
}
