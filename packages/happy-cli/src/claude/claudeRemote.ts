import type { SessionTurnEndStatus } from '@slopus/happy-wire';
import { nativeLaunchPolicy, nativeClaudeExecutable } from '@/daemon/appDelegation/nativeLaunchPolicy';
import { verifyClaudeIdentity } from '@/daemon/appDelegation/serviceCapabilities';
import { verifyRestrictedClaude } from '@/daemon/appDelegation/restrictedClaude';
import { EnhancedMode } from "./loop";
import { query, type QueryOptions, type SDKMessage, type SDKSystemMessage, AbortError, SDKUserMessage } from '@/claude/sdk'
import type { MessageParam } from '@anthropic-ai/sdk/resources'
import { mapToClaudeMode } from "./utils/permissionMode";
import { claudeCheckSession } from "./utils/claudeCheckSession";
import { join } from 'node:path';
import { parseSpecialCommand } from "@/parsers/specialCommands";
import { logger } from "@/lib";
import { PushableAsyncIterable } from "@/utils/PushableAsyncIterable";
import { getProjectPath } from "./utils/path";
import { awaitFileExist } from "@/modules/watcher/awaitFileExist";
import { systemPrompt } from "./utils/systemPrompt";
import { browserCaptureSessionInstruction } from '@/browser/browserStepReportingPrompt';
import { PermissionResult } from "./sdk/types";
import type { JsRuntime } from "./runClaude";
import { normalizeClaudeModels } from './modelCatalog';
import type { ClaudeModelCatalog } from '@slopus/happy-wire';
import { readClaudeModelConnection } from './modelCatalogContext';
import { getClaudeQueryExecutable } from './sdk/queryExecutable';
import { buildClaudeProcessEnv } from './sdk/claudeProcessEnv';

export async function claudeRemote(opts: {
    happySessionId?: string,

    // Fixed parameters
    sessionId: string | null,
    path: string,
    mcpServers?: Record<string, any>,
    claudeEnvVars?: Record<string, string>,
    claudeArgs?: string[],
    allowedTools: string[],
    signal?: AbortSignal,
    canCallTool: (toolName: string, input: unknown, mode: EnhancedMode, options: { signal: AbortSignal; toolUseID: string }) => Promise<PermissionResult>,
    /** Called when the Query object is ready — allows permission handler to call setPermissionMode */
    onQueryReady?: (query: { setPermissionMode: (mode: string) => Promise<void> }) => void,
    /** Backend control handshake completed; independent of model output. */
    onProcessorReady?: () => void,
    onModelCatalog?: (catalog: ClaudeModelCatalog, connectionKey?: string) => void,
    onModelConnection?: (connectionKey?: string, initialized?: boolean) => void,
    /** Path to temporary settings file with SessionStart hook (required for session tracking) */
    hookSettingsPath: string,
    /** JavaScript runtime to use for spawning Claude Code (default: 'node') */
    jsRuntime?: JsRuntime,

    // Dynamic parameters
    nextMessage: () => Promise<{ message: MessageParam['content'], mode: EnhancedMode, localIds?: readonly string[] } | null>,
    onReady: (status?: SessionTurnEndStatus, errorReason?: string) => void,
    isAborted: (toolCallId: string) => boolean,

    // Callbacks
    onSessionFound: (id: string) => void,
    onThinkingChange?: (thinking: boolean) => void,
    onMessage: (message: SDKMessage) => void,
    onCompletionEvent?: (message: string) => void,
    onSessionReset?: (localIds?: readonly string[]) => void | Promise<void>,
    onSDKMetadata?: (metadata: { tools?: string[]; slashCommands?: string[]; mcpServers?: { name: string; status: string }[]; skills?: string[] }) => void
}) {

    const applicationPolicy = nativeLaunchPolicy();
    if (applicationPolicy) {
        if (!await verifyRestrictedClaude(nativeClaudeExecutable())) throw new Error('unsupported-claude-runtime');
        await verifyClaudeIdentity(applicationPolicy.binding, nativeClaudeExecutable(), process.env, opts.path, opts.signal ?? new AbortController().signal);
    }
    // Check if session is valid
    let startFrom = opts.sessionId;
    if (opts.sessionId && !claudeCheckSession(opts.sessionId, opts.path)) {
        if (applicationPolicy) throw new Error('Native Claude session history is unavailable');
        startFrom = null;
    }
    
    // Extract --resume from claudeArgs if present (for first spawn)
    if (!startFrom && opts.claudeArgs) {
        for (let i = 0; i < opts.claudeArgs.length; i++) {
            if (opts.claudeArgs[i] === '--resume') {
                // Check if next arg exists and looks like a session ID
                if (i + 1 < opts.claudeArgs.length) {
                    const nextArg = opts.claudeArgs[i + 1];
                    // If next arg doesn't start with dash and contains dashes, it's likely a UUID
                    if (!nextArg.startsWith('-') && nextArg.includes('-')) {
                        startFrom = nextArg;
                        logger.debug(`[claudeRemote] Found --resume with session ID: ${startFrom}`);
                        break;
                    } else {
                        // Just --resume without UUID - SDK doesn't support this
                        logger.debug('[claudeRemote] Found --resume without session ID - not supported in remote mode');
                        break;
                    }
                } else {
                    // --resume at end of args - SDK doesn't support this
                    logger.debug('[claudeRemote] Found --resume without session ID - not supported in remote mode');
                    break;
                }
            }
        }
    }

    // Set environment variables for Claude Code SDK
    if (!applicationPolicy && opts.claudeEnvVars) {
        Object.entries(opts.claudeEnvVars).forEach(([key, value]) => {
            process.env[key] = value;
        });
    }

    // Get initial message
    // Application sessions must initialize the processor before accepting their first durable input.
    const initial = applicationPolicy ? { message: '', mode: { permissionMode: applicationPolicy.binding.permissionMode === 'yolo' ? 'yolo' : 'plan', model: applicationPolicy.binding.requestedModel ?? undefined } as EnhancedMode, localIds: undefined } : await opts.nextMessage();
    if (!initial) { // No initial message - exit
        return;
    }

    // Handle special commands (extract text for parsing when content is a block array)
    const initialText = typeof initial.message === 'string'
        ? initial.message
        : (initial.message.find((b) => b.type === 'text') as { type: 'text'; text: string } | undefined)?.text ?? '';
    const specialCommand = parseSpecialCommand(applicationPolicy ? '' : initialText);

    // Complete the durable reset before acknowledging it or accepting another prompt.
    if (specialCommand.type === 'clear' || specialCommand.type === 'new') {
        await opts.onSessionReset?.(initial.localIds);
        if (opts.onCompletionEvent) {
            opts.onCompletionEvent('Context was reset');
        }
        opts.onReady();
        return;
    }

    // Handle /compact command
    let isCompactCommand = false;
    if (specialCommand.type === 'compact') {
        logger.debug('[claudeRemote] /compact command detected - will process as normal but with compaction behavior');
        isCompactCommand = true;
        if (opts.onCompletionEvent) {
            opts.onCompletionEvent('Compaction started');
        }
    }

    // Prepare SDK options
    let mode = initial.mode;
    const sessionSystemPrompt = systemPrompt + (opts.happySessionId ? '\n' + browserCaptureSessionInstruction(opts.happySessionId) : '');
    const sdkOptions: QueryOptions = {
        cwd: opts.path,
        resume: startFrom ?? undefined,
        mcpServers: opts.mcpServers,
        permissionMode: mapToClaudeMode(initial.mode.permissionMode),
        model: initial.mode.model,
        fallbackModel: initial.mode.fallbackModel,
        customSystemPrompt: initial.mode.customSystemPrompt ? initial.mode.customSystemPrompt + '\n\n' + sessionSystemPrompt : undefined,
        appendSystemPrompt: initial.mode.appendSystemPrompt ? initial.mode.appendSystemPrompt + '\n\n' + sessionSystemPrompt : sessionSystemPrompt,
        allowedTools: (() => {
            const merged = initial.mode.allowedTools ? initial.mode.allowedTools.concat(opts.allowedTools) : opts.allowedTools;
            if (!initial.mode.isScheduledRun) return merged;
            const blocked = new Set([
                'mcp__happy__schedule_task',
                'mcp__happy__delete_scheduled_task',
                'mcp__happy__run_scheduled_task_now',
                'mcp__happy__watch_pr',
                'mcp__happy__workflow_run',
                'mcp__happy__start_session',
                'mcp__happy__delegate_task',
                'mcp__happy__agent_roles',
            ]);
            return merged.filter(tool => !blocked.has(tool));
        })(),
        disallowedTools: initial.mode.disallowedTools,
        effort: initial.mode.effort,
        canCallTool: (toolName: string, input: unknown, options: { signal: AbortSignal; toolUseID: string }) => opts.canCallTool(toolName, input, mode, options),
        abort: opts.signal,
        settingsPath: opts.hookSettingsPath,
    }

    // Track thinking state
    let thinking = false;
    const updateThinking = (newThinking: boolean) => {
        if (thinking !== newThinking) {
            thinking = newThinking;
            logger.debug(`[claudeRemote] Thinking state changed to: ${thinking}`);
            if (opts.onThinkingChange) {
                opts.onThinkingChange(thinking);
            }
        }
    };

    // Push initial message
    let messages = new PushableAsyncIterable<SDKUserMessage>();
    if (!applicationPolicy) messages.push({
        type: 'user',
        parent_tool_use_id: null,
        message: {
            role: 'user',
            content: initial.message,
        },
    });

    // Start the loop
    const catalogObservedAt = Date.now();
    opts.onModelConnection?.();
    const response = query({
        prompt: messages,
        options: sdkOptions,
    });

    // Expose query control methods to permission handler
    if (opts.onQueryReady) {
        opts.onQueryReady({
            setPermissionMode: (mode: string) => response.setPermissionMode(applicationPolicy ? (applicationPolicy.binding.permissionMode === 'yolo' ? 'bypassPermissions' : 'dontAsk') : mode as any),
        });
    }

    updateThinking(!applicationPolicy);
    try {
        // query() constructs the SDK client synchronously. Only its initialize
        // response proves that the real child/backend has started and accepts
        // the already-installed streaming input/permission handlers.
        const initialization = await response.initializationResult();
        let models: ClaudeModelCatalog['models'] | undefined;
        if (!applicationPolicy) {
            try { models = normalizeClaudeModels(initialization.models); } catch { /* Older runtimes remain usable. */ }
        }
        const connectionKey = models && opts.onModelConnection
            ? await readClaudeModelConnection(response, buildClaudeProcessEnv(), getClaudeQueryExecutable(response), initialization.account) : undefined;
        if (!applicationPolicy) opts.onModelConnection?.(connectionKey, true);
        if (models) {
            try {
                opts.onModelCatalog?.({ source: 'claude-native', observedAt: catalogObservedAt, models },
                    connectionKey);
            } catch {
                logger.debug('[claudeRemote] Native model catalog is unavailable');
            }
        }
        opts.onProcessorReady?.();
        if (applicationPolicy) {
            void opts.nextMessage().then(next => {
                if (!next) messages.end();
                else { mode = next.mode; updateThinking(true); messages.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: next.message } }); }
            }).catch(() => messages.end());
        }
        logger.debug(`[claudeRemote] Starting to iterate over response`);

        for await (const message of response) {
            logger.debugLargeJson(`[claudeRemote] Message ${message.type}`, message);

            // Handle messages. During /compact, Claude emits the generated
            // summary as a normal assistant text message before the result.
            // Mark it so downstream UI/protocol mapping can treat it as
            // housekeeping instead of a real assistant response.
            const outboundMessage = isCompactCommand && message.type === 'assistant'
                ? { ...message, isCompactSummary: true } as SDKMessage
                : message;
            opts.onMessage(outboundMessage);

            // Handle special system messages
            if (message.type === 'system' && message.subtype === 'init') {
                // Start thinking when session initializes
                updateThinking(true);

                const systemInit = message as SDKSystemMessage;
                if (applicationPolicy && ((applicationPolicy.binding.permissionMode !== 'yolo' && systemInit.tools?.length) || systemInit.mcp_servers?.length)) throw new Error('tool-surface-not-empty');

                // Session id is still in memory, wait until session file is written to disk
                // Start a watcher for to detect the session id
                // Emit SDK metadata (tools, slash commands) from init message
                if (opts.onSDKMetadata) {
                    opts.onSDKMetadata({
                        tools: systemInit.tools,
                        slashCommands: systemInit.slash_commands,
                        mcpServers: systemInit.mcp_servers?.map(s => ({ name: s.name, status: s.status })),
                        skills: systemInit.skills,
                    });
                }

                // Session id is still in memory, wait until session file is written to disk
                // Start a watcher for to detect the session id
                if (systemInit.session_id) {
                    logger.debug(`[claudeRemote] Waiting for session file to be written to disk: ${systemInit.session_id}`);
                    const projectDir = getProjectPath(opts.path);
                    const found = await awaitFileExist(join(projectDir, `${systemInit.session_id}.jsonl`), 30000);
                    logger.debug(`[claudeRemote] Session file found: ${systemInit.session_id} ${found}`);
                    if (!found) {
                        // The transcript never landed on disk within the grace
                        // window. We still register the id so the (now
                        // bounded) scanner watcher can pick it up if it shows
                        // up late and otherwise drops it cleanly instead of
                        // wedging — but surface the anomaly so a stuck remote
                        // launch is visible in the app rather than a silent
                        // "dead instance".
                        logger.debug(`[claudeRemote] WARNING: session transcript ${systemInit.session_id} never appeared after 30s`);
                        opts.onCompletionEvent?.('⚠️ Claude session did not produce a transcript — the agent may be unresponsive. Try sending your message again.');
                    }
                    opts.onSessionFound(systemInit.session_id);
                }
            }

            // Handle result messages
            if (message.type === 'result') {
                updateThinking(false);
                logger.debug('[claudeRemote] Result received');

                // Send completion messages
                if (isCompactCommand) {
                    logger.debug('[claudeRemote] Compaction completed');
                    if (opts.onCompletionEvent) {
                        opts.onCompletionEvent('Compaction completed');
                    }
                    isCompactCommand = false;
                }

                // A provider result is terminal even when there was no assistant output.
                const isFailedResult = Boolean(message.is_error || message.subtype !== 'success');
                const resultRecord = message as { errors?: unknown; result?: unknown; subtype?: unknown };
                const errorReason = isFailedResult
                    ? (Array.isArray(resultRecord.errors) && resultRecord.errors.length > 0
                        ? resultRecord.errors.map(e => String(e)).join('; ')
                        : typeof resultRecord.result === 'string' && resultRecord.result.trim()
                            ? resultRecord.result.trim()
                            : typeof resultRecord.subtype === 'string'
                                ? `Claude result ${resultRecord.subtype}`
                                : 'Claude turn ended with error')
                    : undefined;
                opts.onReady(isFailedResult ? 'failed' : 'completed', errorReason);

                // Wait for next user message without blocking the message loop.
                // Background task messages (task_started, task_progress, task_notification)
                // continue flowing through while we wait for user input.
                opts.nextMessage().then((next) => {
                    if (!next) {
                        messages.end();
                    } else {
                        mode = next.mode;
                        updateThinking(true);
                        messages.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: next.message } });
                    }
                }).catch(() => {
                    messages.end();
                });
            }

            // Handle tool result
            if (message.type === 'user') {
                const msg = message as SDKUserMessage;
                if (msg.message.role === 'user' && Array.isArray(msg.message.content)) {
                    for (let c of msg.message.content) {
                        if (c.type === 'tool_result' && c.tool_use_id && opts.isAborted(c.tool_use_id)) {
                            logger.debug('[claudeRemote] Tool aborted, exiting claudeRemote');
                            return;
                        }
                    }
                }
            }
        }
    } catch (e) {
        if (e instanceof AbortError) {
            logger.debug(`[claudeRemote] Aborted`);
            // Ignore
        } else {
            throw e;
        }
    } finally {
        updateThinking(false);
    }
}
