import type { ScopeClaudeSandbox } from '@/daemon/sessionWriteScopeClaude';
import { filterClaudeProcessEnv, prepareClaudeProcessSandbox, type ClaudeProcessSandbox } from '@/sandbox/claudeProcessSandbox';
import type { SandboxConfig } from '@/persistence';
import type { SandboxPolicyMode } from '@/sandbox/sandboxPolicy';
import type { ClaudeLessonReviewLifecycle } from './session';
import type { LessonProposalTurn } from '@/utils/lessonProposalTurn';
import type { TurnCardSwitch } from './utils/turnCardTools';
import { isPromptCommand, turnReference, clientTurnPromptChange, isSaycodePromptBlockEnabled, splitTurnOnlyPromptBlocks, standingPromptUpdate, STANDING_PROMPT_RESTORED, STANDING_PROMPT_SUPERSEDED } from '@/prompt/promptProvenance';
import { createCarryOverPromptBlocks, type CarryOverTurn } from '@/prompt/carryOverPromptBlocks';
import { EnhancedMode } from "./loop";
import { endManagedTurnInput } from '@/managed/managedGracefulStop';

/**
 * How long a managed provider gets to leave on its own once its turn's input
 * has ended, before anything forces it.
 */
const MANAGED_TURN_END_INPUT_BUDGET_MS = 30_000;
/**
 * How long an automation's one turn may keep its provider alive for the
 * background work it launched. Work that has not reported back by then is cut
 * off with the run, as all of it was before the run waited at all — a run
 * that never ends also keeps its automation from ever running again.
 */
const RUN_ONCE_BACKGROUND_WAIT_BUDGET_MS = 60 * 60_000;
import { spawn, type ChildProcess } from 'node:child_process';
import { probeProcessGroup } from '@/daemon/managedProcessGroup';
import type { NativeAutomationContextExitEvidence } from '@/utils/automationContextExit';
import { bindManagedQueryOptions } from '@/launcher/managedClaudeOptions'
import type { ClaudeTitleBridge } from './claudeOffTurnTitle'
import { sideQuestionRequestOf, type ClaudeSideQuestionChannel } from './claudeSideQuestion'
import { query, type QueryOptions, type SDKMessage, type SDKSystemMessage, AbortError, SDKUserMessage } from '@/claude/sdk'
import { notifyWindowsSessionInit } from './utils/generateHookSettings'
import type { MessageParam } from '@anthropic-ai/sdk/resources'
import { mapToClaudeMode } from "./utils/permissionMode";
import { currentRootClaudeContext, resolveRootClaudeLaunch } from "./utils/rootClaudeMode";
import { CLAUDE_ROOT_MODE_REQUIRED } from "./utils/launchFailureMessage";
import { claudeCheckSession } from "./utils/claudeCheckSession";
import { pluginsFromArgs } from "./utils/pluginsFromArgs";
import { createUsageLimitsCollector, usageReaderOf } from "./utils/usageLimitsCollector";
import type { UsageLimitsPatch } from "./utils/usageLimits";
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseSpecialCommand } from "@/parsers/specialCommands";
import { logger } from "@/lib";
import { PushableAsyncIterable } from "@/utils/PushableAsyncIterable";
import { getProjectPath } from "./utils/path";
import { awaitFileExist } from "@/modules/watcher/awaitFileExist";
import { CHAT_TITLE_SYSTEM_PROMPT, saycodeOwnedSystemPrompt } from "./utils/systemPrompt";
import { PermissionResult } from "./sdk/types";
import type { JsRuntime } from "./runClaude";
import { ORCHESTRATOR_SYSTEM_PROMPT } from "@/orchestrator/workerMcp";
import { McpRuntimeRecovery } from './mcpRuntimeRecovery';
import { McpConfigSynchronizer, type McpConfigSource } from './mcpConfigSynchronizer';
import type { McpRuntimeServerStatus } from '@slopus/happy-wire';
import { isAutomationExecutionSessionId, wrapClientTurnPrompt } from '@slopus/happy-wire';
import { buildWorkerAgents, readWorkerConfigFromEnv } from "@/orchestrator/workerAgents";
import { buildSkillGovernanceOptions, readSkillGovernanceConfigFromEnv } from "@/orchestrator/skillGovernance";
import { isConnectorPlatformConfigured, readExpectedConnectors, readExpectedMcpServices } from '@/aplus/fetchAplusMcpServers';
import { buildConnectorToolGuidance, integrationPolicyChangeGuidance, listExpectedMcpServices } from '@/aplus/connectorToolGuidance';
import { buildAgentEnvKeyGuidance } from '@/aplus/agentEnvKeyGuidance';
import { readEnvKeyReport } from '@/aplus/envKeyReport';
import { withDevelopmentGuidance } from '@/aplus/mergeAplusMcpServers';
import { sanitizeChildEnv } from '@/utils/childEnv';
import { buildClaudeSystemPromptOptions } from './claudePrompt';
import { AGENT_ORCHESTRATION_SYSTEM_PROMPT } from '@/prompt/agentOrchestrationPrompt';
import { NEXT_STEPS_PROMPT } from '@/prompt/nextStepsPrompt';
import { AUTOMATION_DELIVERY_PROMPT } from '@/prompt/automationDeliveryPrompt';
import { readAdditionalDirectoriesEnvironment } from '@/utils/additionalDirectoriesEnv';
import type { CheckpointSessionComposition, CheckpointTurnPreparation } from '@/checkpoint/checkpointSessionComposition';
import { CheckpointWriterProcessTree } from '@/checkpoint/checkpointWriterProcessTree';
import { randomUUID } from 'node:crypto';
import type { ContentBlockParam } from '@anthropic-ai/sdk/resources';
import { managedSettingSources } from '@/managed/managedStartup';
import { observeClaudeQueryAuth, type ClaudeAuthObservation } from './aiAuthObservation';
import { claudeRateLimits } from '@/usage/aiRateLimits';
import { observeClaudeQueryPlanTier } from './aiPlanTierObservation';
import type { AiPlanTierSource } from '@/usage/aiPlanTier';
import type { LessonReviewWorker } from '@/memory/lessonReviewWorker';
import type { LessonTurnKind } from '@/memory/lessonTurnEvidence';
import {
    createLessonTurnObservations,
    type LessonTurnObservations,
} from '@/memory/lessonTurnObservations';
import type { LessonDeliveryTicket, LessonTurnHost } from '@/memory/lessonTurnHost';
import { CLAUDE_TRANSIENT_CONTINUE_PROMPT } from './claudeTransientRetry';
import type { ClaudeOutputFormat } from './structuredOutput';
import { applyAppProfile, type ClaudeAppProfile } from './appProfile';
import { filterClaudeIntegrations, readClaudeIntegrations } from '@/integrationPolicy/claudeFilter';
import { blockedLaunchMcpServers, cuaShadowBlocked, launchMcpServerLabel } from '@/integrationPolicy/identity';
import { CUA_DRIVER_SERVER } from '@/toolPolicy/cuaShadow';
import { integrationReportRequested, reportIntegrations } from '@/integrationPolicy/report';
import { currentIntegrationRule, defaultIntegrationPolicyDir, notedLaunchMcpServers } from '@/integrationPolicy/rule';
import { AppWarmTurnError, type ClaudeAppWarmStart } from './appWarm';
import { createTurnLanguageReminder } from './turnLanguageReminder';

export type ClaudeActiveInputSender = (text: string) => Promise<boolean>;

export type ClaudeTurnLatencyInput = {
    attribution: 'exclusive' | 'coalesced';
    inputCount: number;
    traces: Array<{ id: string; receivedAt: number; queueMs: number }>;
};

type PreparationSpan = {
    stage: 'mcp-grant' | 'mcp-fetch' | 'mcp-compare' | 'mcp-apply' | 'mcp-sync' | 'before-turn' | 'mcp-recovery' | 'lesson-recall' | 'lesson-proposal';
    durationMs: number | null;
    outcome: 'resolved' | 'rejected';
};

export type ClaudeTurnLatencyDiagnostic = {
    version: 1;
    type: 'turn-latency';
    id: string;
    attribution: ClaudeTurnLatencyInput['attribution'];
    inputCount: number;
    queueMs: number;
    sdkSubmitMs: number;
    firstSdkTextMs: number | null;
    outcome: 'text' | 'no-text';
    preparation?: PreparationSpan[];
};

/**
 * The provider's messages, except that when `release()` settles before the
 * provider's next message, its value is yielded in that message's place.
 *
 * A provider waiting on background work that never reports back stays
 * silent, so a wait on it cannot be bounded by a loop that only wakes on the
 * provider's messages.
 */
async function* releasableMessages(
    source: AsyncIterable<SDKMessage>,
    release: () => Promise<SDKMessage> | null,
): AsyncGenerator<SDKMessage, void, undefined> {
    const iterator = source[Symbol.asyncIterator]();
    let pending: Promise<IteratorResult<SDKMessage>> | null = null;
    try {
        while (true) {
            pending ??= iterator.next();
            const released = release();
            const next = await (released
                ? Promise.race([pending, released.then((value) => ({ released: value }))])
                : pending);
            if ('released' in next) {
                yield next.released;
                continue;
            }
            pending = null;
            if (next.done) return;
            yield next.value;
        }
    } finally {
        if (pending) {
            // Ending the provider must not wait behind a read it may never answer.
            pending.catch(() => undefined);
            void Promise.resolve(iterator.return?.()).catch(() => undefined);
        } else {
            await iterator.return?.();
        }
    }
}

export async function claudeRemote(opts: {

    // Fixed parameters
    sessionId: string | null,
    path: string,
    mcpServers?: Record<string, any>,
    claudeEnvVars?: Record<string, string>,
    managedSettingsLockdown?: boolean,
    personalClaudeAuth?: QueryOptions['personalClaudeAuth'],
    /** 관리 실행인가. 마지막 경계에서 계획을 덮을지 정한다. */
    managedRun?: boolean,
    /**
     * Watches the process the SDK spawns, for a managed run's EOF proof.
     *
     * Separate from `completeTurn`'s writer tree: that one is about tool
     * writes, this one is about whether the provider's own process finished on
     * its own. Optional, and its absence means the runtime cannot prove that —
     * which the quiescence gate turns into a refusal, never into a pass.
     */
    /** Called when this turn's input ended by exhaustion rather than a kill. */
    onInputExhausted?: () => void,
    onAutomationContextExit?: (evidence: NativeAutomationContextExitEvidence) => void,
    /** Observe a manual workspace without changing its memory, hooks, or resume policy. */
    workspaceExitObservation?: boolean,
    onWorkspaceReadinessReady?: (reader: (() => boolean) | null) => void,
    /** How long the provider gets to leave on its own after its input ends. */
    turnEndInputBudgetMs?: number,
    providerExitObserver?: {
        watch: (child: { once: (event: 'exit', handler: (code: number | null, signal: string | null) => void) => unknown }) => void,
        /** Called at every kill or cancellation boundary, before any signal. */
        markForced: () => void,
        /** Code 0, no signal, nothing having asked it to die. */
        exitedCleanly: () => boolean,
    },
    claudeArgs?: string[],
    allowedTools: string[],
    signal?: AbortSignal,
    canCallTool: (toolName: string, input: unknown, mode: EnhancedMode, options: { signal: AbortSignal; toolUseID: string }) => Promise<PermissionResult>,
    /** Called when the Query object is ready — allows permission handler to call setPermissionMode */
    onQueryReady?: (query: { setPermissionMode: (mode: string) => Promise<void>; interrupt: () => Promise<unknown>; stopTask: (taskId: string) => Promise<void> }) => void,
    /** Path to temporary settings file with SessionStart hook (required for session tracking) */
    hookSettingsPath: string,
    /**
     * Project lesson recall and foreground candidate review for this session.
     *
     * Built by the runner from the daemon's trusted spawn context. Absent for
     * a managed run and for any installation without a lesson host, and when
     * it is absent this function behaves exactly as it did before.
     */
    lessonProposalTurn?: LessonProposalTurn,
    /** specs/desktop-next-steps-card — set from the prompt blocks this process starts with. */
    turnCards?: TurnCardSwitch,
    lessonReviewLifecycle?: ClaudeLessonReviewLifecycle,
    lessons?: {
        turn: LessonTurnHost | null,
        review: LessonReviewWorker | null,
        sessionKind: LessonTurnKind,
        observations: LessonTurnObservations,
        /** The authoritative Happy session id; absent disables lesson work. */
        sessionId: string | null,
    },
    /** JavaScript runtime to use for spawning Claude Code (default: 'node') */
    jsRuntime?: JsRuntime,
    /** Orchestrator mode: inject worker MCP tools and system prompt */
    orchestratorMode?: boolean,
    /** MCP servers to add for orchestrator worker management */
    orchestratorMcpServers?: Record<string, unknown>,
    mcpConfig?: McpConfigSource,
    sandbox?: QueryOptions['sandbox'],
    scopeProcessSandbox?: ScopeClaudeSandbox,
    sandboxConfig?: SandboxConfig,
    sandboxPolicyMode?: SandboxPolicyMode,
    permissionsDeny?: string[],

    // Dynamic parameters
    /**
     * `channelRequestId` marks a batch that carries an external messenger request
     * (Saycode specs/desktop-messenger-channels). Its presence is what stops the slash-command
     * parsing below from treating relayed user text as session control. Auto-routing ids are a
     * different thing that ordinary input carries too, so they are deliberately not read here.
     */
    nextMessage: () => Promise<{
        message: MessageParam['content'],
        mode: EnhancedMode,
        channelRequestId?: string,
        latency?: ClaudeTurnLatencyInput,
        commitInput?: () => boolean,
    } | null>,
    checkpointGuidance?: () => Promise<string>,
    beforeTurn?: () => Promise<CheckpointTurnPreparation | void>,
    /** specs/checkpoint-local-history — records the folder a finished turn left behind. */
    afterTurn?: () => Promise<void>,
    prepareChannelExecution?: (requestId: string) => Promise<boolean>,
    beginChannelExecution?: (requestId: string) => boolean,
    completeTurn?: CheckpointSessionComposition['completeTurn'],
    onReady: () => void,
    isAborted: (toolCallId: string) => boolean,

    // Callbacks
    onSessionFound: (id: string) => void,
    onThinkingChange?: (thinking: boolean) => void,
    onMessage: (message: SDKMessage) => void,
    /** Actual provider transcript location, including the config root of an isolated run. */
    onUsageTranscriptLocation?: (projectDir: string, sessionId: string) => void,
    /** Token-level partials. Never persisted — see streamDeltaRelay. */
    onStreamEvent?: (message: Extract<SDKMessage, { type: 'stream_event' }>) => void,
    onTurnLatency?: (diagnostic: ClaudeTurnLatencyDiagnostic) => void,
    onPromptSuggestionChange?: (suggestion: string | null) => void,
    onCompletionEvent?: (message: string) => void,
    /** aplus-dev-studio-desktop specs/org-integration-control R15 — what this launch turned off, for the conversation. */
    onIntegrationsBlocked?: (names: string[]) => void,
    onSessionReset?: () => void,
    onMcpStatus?: (status: McpRuntimeServerStatus) => void,
    onMcpStatusReaderReady?: (reader: Pick<McpRuntimeRecovery, 'readStatuses'> | null) => void,
    onMcpControllerReady?: (controller: Pick<McpRuntimeRecovery, 'reconnectServer'> | null) => void,
    onActiveInputReady?: (sender: ClaudeActiveInputSender | null) => void,
    onSDKMetadata?: (metadata: { tools?: string[]; slashCommands?: string[]; mcpServers?: { name: string; status: string }[]; skills?: string[]; plugins?: { name: string; path: string }[] }) => void,
    /**
     * This run's observation of its Claude login (src/claude/aiAuthObservation.ts),
     * then `null` once the run is over. Not started for a managed run, whose
     * source the envelope already decided.
     */
    onAiAuthObservationReady?: (observation: ClaudeAuthObservation | null) => void,
    /**
     * This run's login plan tier (src/claude/aiPlanTierObservation.ts), then `null` once the
     * run is over. Not started for a managed run, like the auth observation.
     */
    onAiPlanTierSourceReady?: (source: AiPlanTierSource | null) => void,
    exitAfterFirstTurn?: boolean,
    /** Session-scoped structured output (specs/claude-cli-benchmark-followups R2); every query of the session carries it. */
    outputFormat?: ClaudeOutputFormat,
    /** aplus-dev-studio specs/agent-app-api T5 — fixed at spawn; applied last, over every option and the message mode. */
    appProfile?: ClaudeAppProfile,
    /**
     * aplus-dev-studio specs/agent-app-session-prewarm P1-3 — a warm app session's provider (claude/appWarm.ts). It
     * starts before any message, on `mode`, and the first message brings its content; of its mode only model and
     * effort are switched in place, as between turns. Everything else stays what the profile fixed. Only with `appProfile`.
     */
    appWarm?: ClaudeAppWarmStart,
    /**
     * Receives this query's launch options so an off-turn title runs with the same payer and sandbox. Passed only
     * where the off-turn job titles the chat; a launch that hands it its options starts without the title instruction.
     */
    offTurnTitle?: ClaudeTitleBridge,
    /** The live query's `/btw` side-question channel, then `null` once the query ends. */
    onSideQuestionChannelReady?: (channel: ClaudeSideQuestionChannel | null) => void,
    /** specs/cli-usage-limits-snapshot R8 — at most one plan rate-limit change per turn, for the session's agent state. */
    onUsageLimits?: (patch: UsageLimitsPatch) => void,
    /** How long a run-once result may wait on background work before ending anyway. */
    backgroundWaitBudgetMs?: number,
}) {
    let processSandbox: ClaudeProcessSandbox | undefined;
    try {
        return await runClaudeRemote(opts, async input => {
            processSandbox = await prepareClaudeProcessSandbox(input);
            return processSandbox;
        });
    } finally {
        opts.offTurnTitle?.clear();
        await processSandbox?.close();
    }
}

async function runClaudeRemote(
    opts: Parameters<typeof claudeRemote>[0],
    prepareSandbox: typeof prepareClaudeProcessSandbox,
) {
    // Check if session is valid
    const canCheckTranscript = opts.sandboxPolicyMode !== 'mandatory' && !opts.completeTurn;
    // Claude reads transcripts from the config dir it is started with, including one set by --claude-env.
    const transcriptConfigDirectory = opts.claudeEnvVars?.CLAUDE_CONFIG_DIR;
    let startFrom = opts.sessionId;
    if (canCheckTranscript && opts.sessionId && !claudeCheckSession(opts.sessionId, opts.path, transcriptConfigDirectory)) {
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
                        // Claude refuses to resume a transcript it no longer has (e.g. removed by cleanupPeriodDays).
                        if (canCheckTranscript && !claudeCheckSession(nextArg, opts.path, transcriptConfigDirectory)) {
                            logger.debug(`[claudeRemote] --resume ${nextArg} has no transcript on this machine - starting a new Claude session`);
                            break;
                        }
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
    if (opts.claudeEnvVars) {
        Object.entries(opts.claudeEnvVars).forEach(([key, value]) => {
            process.env[key] = value;
        });
    }

    // Retained by Session across checkpoint/mode generations; each accepted input replaces its controller.
    const reviewLifecycle = opts.lessonReviewLifecycle ?? {
        controller: new AbortController(), completedAssistantTurns: 0,
    };
    let reviewAbort = reviewLifecycle.controller;
    const preemptReview = () => {
        opts.lessonProposalTurn?.cancel();
        reviewLifecycle.controller.abort();
        reviewAbort = new AbortController();
        reviewLifecycle.controller = reviewAbort;
        if (opts.signal?.aborted) reviewAbort.abort();
    };

    const readLatencyClock = () => {
        try { const value = performance.now(); return Number.isFinite(value) ? value : null; }
        catch { return null; }
    };
    const preparationFor = (input?: ClaudeTurnLatencyInput): PreparationSpan[] | undefined =>
        input?.traces.length && opts.onTurnLatency ? [] : undefined;
    const measurePreparation = async <T>(spans: PreparationSpan[] | undefined, stage: PreparationSpan['stage'], action: () => T | Promise<T>): Promise<T> => {
        if (!spans) return action();
        const start = readLatencyClock();
        let outcome: PreparationSpan['outcome'] = 'rejected';
        try { const result = await action(); outcome = 'resolved'; return result; }
        finally {
            const end = readLatencyClock();
            spans.push({ stage, durationMs: start === null || end === null || end < start ? null : end - start, outcome });
        }
    };
    let activeTurnLatency: { input: ClaudeTurnLatencyInput; sdkSubmitMs: number; preparation?: PreparationSpan[] } | null = null;
    const activateTurnLatency = (input: ClaudeTurnLatencyInput | undefined, preparation?: PreparationSpan[]) => {
        if (!input || input.traces.length === 0) {
            activeTurnLatency = null;
            return;
        }
        const sdkSubmitMs = readLatencyClock();
        activeTurnLatency = sdkSubmitMs === null ? null : { input, sdkSubmitMs, preparation };
    };
    const finishTurnLatency = (outcome: ClaudeTurnLatencyDiagnostic['outcome']) => {
        const active = activeTurnLatency;
        activeTurnLatency = null;
        if (!active) return;
        const now = readLatencyClock();
        if (now === null) return;
        for (const trace of active.input.traces) {
            try {
                opts.onTurnLatency?.({
                    version: 1,
                    type: 'turn-latency',
                    id: trace.id,
                    attribution: active.input.attribution,
                    inputCount: active.input.inputCount,
                    queueMs: trace.queueMs,
                    sdkSubmitMs: Math.max(0, active.sdkSubmitMs - trace.receivedAt),
                    firstSdkTextMs: outcome === 'text' ? Math.max(0, now - trace.receivedAt) : null,
                    outcome,
                    ...(active.preparation ? { preparation: active.preparation.map(span => ({ ...span })) } : {}),
                });
            } catch {
                logger.debug('[claudeRemote] Turn latency diagnostic delivery failed');
            }
        }
    };
    const isTopLevelTextDelta = (message: Extract<SDKMessage, { type: 'stream_event' }>) => {
        if (message.parent_tool_use_id !== null) return false;
        const event = message.event as { type?: unknown; delta?: { type?: unknown; text?: unknown } };
        return event.type === 'content_block_delta'
            && event.delta?.type === 'text_delta'
            && typeof event.delta.text === 'string'
            && event.delta.text.length > 0;
    };

    // Get initial message. A warm app session starts its provider first and takes its message below.
    const initial: Awaited<ReturnType<typeof opts.nextMessage>> = opts.appWarm
        ? { message: '', mode: opts.appWarm.mode }
        : await opts.nextMessage();
    if (!initial) { // No initial message - exit
        return 'not-started' as const;
    }
    preemptReview();
    opts.onPromptSuggestionChange?.(null);

    // Handle special commands (extract text for parsing when content is a block array)
    const initialText = typeof initial.message === 'string'
        ? initial.message
        : (initial.message.find((b) => b.type === 'text') as { type: 'text'; text: string } | undefined)?.text ?? '';
    /*
     * Relayed channel text is never read as session control.
     *
     * This is a *second* parser, distinct from the one in `runClaude.onUserMessage`: a channel
     * turn reaches the queue through the session's own RPC and so never passes through that
     * handler, but it does arrive here — where `/clear` calls `onSessionReset` and returns before
     * the provider ever sees the message. Gating only the first parser would leave an external
     * sender able to wipe a session's context with seven characters.
     */
    const fromChannel = initial.channelRequestId !== undefined;
    const specialCommand = fromChannel ? { type: null } as const : parseSpecialCommand(initialText);

    // Handle /clear command
    if (specialCommand.type === 'clear') {
        if (opts.signal?.aborted || initial.commitInput?.() === false) return 'not-started' as const;
        reviewLifecycle.completedAssistantTurns = 0;
        if (opts.onCompletionEvent) {
            opts.onCompletionEvent('Context was reset');
        }
        if (opts.onSessionReset) {
            opts.onSessionReset();
        }
        opts.onReady();
        return;
    }

    // After the first message, before any turn preparation: a malformed `--plugin-dir` fails this one
    // turn and the launcher waits for the next message. Parsed earlier, it relaunched without waiting.
    const plugins = pluginsFromArgs(opts.claudeArgs, opts.path);

    const preparation = preparationFor(initial.latency);
    const initialTurn = opts.beforeTurn ? await measurePreparation(preparation, 'before-turn', opts.beforeTurn) : undefined;
    const providerPath = initialTurn?.providerPath ?? opts.path;
    const providerSandbox = initialTurn?.claudeSandbox ?? opts.sandbox;

    const processSandbox = opts.scopeProcessSandbox
        ? { claudeConfigDir: process.env.CLAUDE_CONFIG_DIR, spawn: opts.scopeProcessSandbox.spawn }
        : opts.sandboxPolicyMode === 'mandatory'
        ? await prepareSandbox({
            sandboxConfig: opts.sandboxConfig,
            sessionPath: providerPath,
            additionalDenyRead: providerSandbox?.filesystem?.denyRead,
            additionalDenyWrite: providerSandbox?.filesystem?.denyWrite,
            mcpSocketPath: (opts.mcpServers?.happy as { env?: Record<string, string> } | undefined)?.env?.SAYCODE_MCP_SOCKET,
        }) : undefined;
    // Claude owns its separate-UID session state; the Happy UID cannot pre-read it.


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
    const orchestratorPrompt = opts.orchestratorMode ? ORCHESTRATOR_SYSTEM_PROMPT : undefined;

    // Per-session orchestrator/worker delegation: when a cheaper worker model is
    // declared (via HAPPY_WORKER_MODEL, applied to process.env above), register a
    // `worker` subagent bound to it and tell the main model to delegate mechanical
    // work to it. No-op when unset, so single-model sessions are unchanged.
    const workerAgents = buildWorkerAgents(readWorkerConfigFromEnv(process.env));

    // Per-machine/session skill governance: when HAPPY_SETTING_SOURCES and/or
    // HAPPY_SKILL_ALLOWLIST are set (e.g. on a Saycode-managed machine), scope
    // down which filesystem settings and skills this session loads so that
    // user-installed workflow skills (which redefine planning/TDD/review the
    // same way Saycode's own orchestration does) don't leak into managed
    // sessions. No-op when unset, so existing sessions are unchanged.
    const skillGovernance = buildSkillGovernanceOptions(readSkillGovernanceConfigFromEnv(process.env));
    // A managed run loads no filesystem settings at all. A settings file's
    // `env` block is applied to the agent and takes precedence over the
    // environment this startup produced, so a `~/.claude/settings.json` left on
    // the runtime image could point the agent at a different gateway or a
    // different key after the approval was made. The empty list is explicit —
    // the SDK's default is to load every source Claude Code would.
    const settingSources = managedSettingSources(opts.managedSettingsLockdown, skillGovernance.settingSources);
    const developmentGuidance = isSaycodePromptBlockEnabled('developmentGuidance', initial.mode.saycodePromptBlocks, initial.mode.saycodeSystemPromptEnabled);
    const mergedMcpServers = {
        ...withDevelopmentGuidance(opts.mcpServers ?? {}, developmentGuidance),
        ...(opts.orchestratorMode ? opts.orchestratorMcpServers : {}),
    };
    const integrationRule = currentIntegrationRule();
    const connectorGuidance = buildConnectorToolGuidance(listExpectedMcpServices({
        expectedConnectors: readExpectedConnectors(),
        expectedMcpServices: readExpectedMcpServices(),
        configuredServerNames: Object.keys(mergedMcpServers),
        integrationRule,
    }), { connectorPlatformConfigured: isConnectorPlatformConfigured(), integrationRule });
    // query() hands the agent exactly this (sdk/query.ts). Only the mandatory launcher (encodeLauncherInput) then keeps
    // a fixed set; the write-scope launcher (sessionWriteScopeClaude.ts) passes the environment through.
    const inSessionEnv = sanitizeChildEnv(process.env, { boundary: 'in-session' });
    const envNarrowedBySandbox = !opts.scopeProcessSandbox && opts.sandboxPolicyMode === 'mandatory';
    const envKeyGuidance = buildAgentEnvKeyGuidance({
        report: readEnvKeyReport(process.env),
        agentEnv: envNarrowedBySandbox ? filterClaudeProcessEnv(inSessionEnv) : inSessionEnv,
        sandboxed: envNarrowedBySandbox,
    });
    // Set again for every turn: a provider kept for its background work also answers another client's
    // message, and the tools refuse what that client does not do whatever the launched prompt says.
    // No switch means no next_steps tool (mandatory sandbox), so no guidance for it either.
    const switchTurnCards = (turnMode: EnhancedMode) => {
        const drawn = Boolean(opts.turnCards)
            && isSaycodePromptBlockEnabled('nextSteps', turnMode.saycodePromptBlocks, turnMode.saycodeSystemPromptEnabled);
        opts.turnCards?.set(drawn);
        // A capability of this turn's client, not under the Saycode instructions switch.
        opts.turnCards?.setArchives(turnMode.saycodePromptBlocks?.archiveRequest === true);
        return drawn;
    };
    const turnCardsDrawn = switchTurnCards(initial.mode);
    // A block marked for one turn goes with that turn's input, never into the prompt this provider keeps.
    const launchedPrompt = splitTurnOnlyPromptBlocks(initial.mode.appendSystemPrompt, initial.mode.turnOnlyPromptTokens);
    /*
     * Blocks the client marked as carrying over (its personal memory in a private project) that a completed turn of this
     * provider already put in its context: left out of later inputs until they change, a turn goes without them, or the
     * context resets (Saycode specs/personal-memory-next-stages R16–R19). This provider's own: a new one starts empty.
     */
    const carryOver = createCarryOverPromptBlocks();
    // Assigned by `withTurnPrompt`, which control-flow narrowing does not follow.
    let carryOverTurn = null as CarryOverTurn | null;
    /** The replacement the last turn that could carry instructions sent, if it replaced the launched ones. */
    let sentStandingPromptUpdate: string | undefined;
    // A scoped process sandbox and a managed run keep the in-turn title: their
    // boundary is the outer process wrapper or the approved plan, which a
    // second query would not share.
    // An app session has no chat to title; the side query would also run outside its profile.
    const titleBridge = !processSandbox && opts.managedRun !== true && !opts.appProfile ? opts.offTurnTitle : undefined;
    const promptOptions = buildClaudeSystemPromptOptions({
        customSystemPrompt: initial.mode.customSystemPrompt,
        appendSystemPrompt: launchedPrompt.provider,
        /*
         * The off-turn job titles this chat, so the standing prompt does not ask the model to as well: with both,
         * the model spent a round trip on a title that was already set (Saycode specs/chat-response-wait R8).
         * Decided by what this launch is, never by how the job went: a prompt that changes during a conversation
         * is written to the cache again in full. A failed job leaves the next turn its own title instruction.
         */
        chatTitlePrompt: titleBridge ? undefined : CHAT_TITLE_SYSTEM_PROMPT,
        saycodeSystemPrompt: saycodeOwnedSystemPrompt,
        agentOrchestrationPrompt: AGENT_ORCHESTRATION_SYSTEM_PROMPT,
        orchestratorPrompt,
        workerDelegationPrompt: workerAgents.delegationPrompt,
        connectorGuidance,
        envKeyGuidance,
        checkpointGuidance: await opts.checkpointGuidance?.(),
        nextStepsPrompt: turnCardsDrawn ? NEXT_STEPS_PROMPT : undefined,
        saycodeSystemPromptEnabled: initial.mode.saycodeSystemPromptEnabled,
        saycodePromptBlocks: initial.mode.saycodePromptBlocks,
    });

    const hasMcpServers = Object.keys(mergedMcpServers).length > 0;
    const isolatedAutomation = isAutomationExecutionSessionId(opts.lessons?.sessionId);
    const observeWorkspaceExit = isolatedAutomation || opts.workspaceExitObservation === true;
    // The SDK response iterator starts only after the warm turn is admitted.
    // Observe an earlier process exit independently so we never spend a grant on a dead provider.
    let providerExited = false;
    let resolveExit: (() => void) | undefined;
    const warmExit = opts.appWarm ? new Promise<void>(resolve => { resolveExit = resolve; }) : null;
    const automationProcesses: ChildProcess[] = [];
    let automationBackgroundTasks: Set<string> | null = null;
    let automationBackgroundLevelSeen = false;
    let automationResultReceived = false, automationInputExhausted = false;
    let automationExitDeadline: number | null = null;
    const awaitAutomationGroups = async () => {
        if (!automationExitDeadline || !automationProcesses.length || !opts.providerExitObserver) return false;
        while (true) {
            if (automationProcesses.some(child => child.exitCode !== null && child.exitCode !== 0 || child.signalCode !== null || child.killed)) return false;
            const allExited = automationProcesses.every(child => child.exitCode === 0);
            if (allExited && !opts.providerExitObserver.exitedCleanly()) return false;
            if (allExited && automationProcesses.every(child => child.pid && probeProcessGroup(child.pid).kind === 'no-local-trace')) return true;
            if (performance.now() >= automationExitDeadline || opts.signal?.aborted) return false;
            await new Promise(resolve => setTimeout(resolve, 20));
        }
    };
    const writerProcessTree = opts.completeTurn ? new CheckpointWriterProcessTree() : null;
    // aplus-dev-studio-desktop specs/org-integration-control R12·R12a — judged at every launch, restarts included.
    // A process sandbox loads no user plugins or servers (`settingSources: []`), so there is nothing to turn off.
    // R14·R29: the same read feeds the organization's report, sent in the background when Studio asked for it.
    const claudeConfigDir = opts.claudeEnvVars?.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR;
    const reportRequested = integrationReportRequested();
    const integrations = processSandbox || (!integrationRule && !reportRequested) ? [] : await readClaudeIntegrations({
        configDir: claudeConfigDir || join(homedir(), '.claude'),
        stateDir: claudeConfigDir || homedir(),
        cwd: providerPath,
    });
    if (reportRequested && !processSandbox) void reportIntegrations('claude', integrations, { dir: defaultIntegrationPolicyDir() });
    const integrationFilter = integrationRule ? filterClaudeIntegrations(integrationRule, integrations) : null;
    // R13: a server a Desktop extension added is judged by its extension, and left out of this launch's map.
    const launchBlocked = blockedLaunchMcpServers(integrationRule, notedLaunchMcpServers(), mergedMcpServers);
    for (const name of launchBlocked) delete mergedMcpServers[name];
    // The person's own cua-driver is already in `blocked`; the shadow that would run it leaves with it.
    if (cuaShadowBlocked(integrationRule, mergedMcpServers)) delete mergedMcpServers[CUA_DRIVER_SERVER];
    const blocked = [
        ...(integrationFilter?.blocked ?? []).map(item => ({ key: item.key, label: item.kind === 'plugin' ? `${item.name} 플러그인` : `${item.name} MCP` })),
        ...launchBlocked.map(name => ({ key: `launch:${name}`, label: `${launchMcpServerLabel(name, notedLaunchMcpServers()[name])} MCP` })),
    ];
    if (blocked.length) {
        logger.debug(`[integration-policy] turned off ${blocked.map(item => item.key).join(', ')}`);
        opts.onIntegrationsBlocked?.(blocked.map(item => item.label));
    }
    // One line after a long tool result in another script, so a long turn stays in its person's language.
    const languageReminder = createTurnLanguageReminder();
    const assembledOptions: QueryOptions = {
        isolatedAutomationContext: isolatedAutomation || undefined,
        postToolUseContext: languageReminder.afterTool,
        personalClaudeAuth: opts.personalClaudeAuth,
        cwd: providerPath,
        additionalDirectories: readAdditionalDirectoriesEnvironment(process.env),
        resume: startFrom ?? undefined,
        mcpServers: hasMcpServers ? mergedMcpServers : undefined,
        plugins,
        permissionMode: mapToClaudeMode(initial.mode.permissionMode),
        model: initial.mode.model,
        fallbackModel: initial.mode.fallbackModel,
        outputFormat: opts.outputFormat,
        customSystemPrompt: promptOptions.customSystemPrompt,
        appendSystemPrompt: promptOptions.appendSystemPrompt,
        allowedTools: initial.mode.allowedTools ? initial.mode.allowedTools.concat(opts.allowedTools) : opts.allowedTools,
        disallowedTools: initial.mode.disallowedTools,
        effort: initial.mode.effort,
        agents: workerAgents.agents,
        settingSources: processSandbox ? [] : settingSources,
        ...(integrationFilter?.disabledPlugins.length ? { disabledPlugins: integrationFilter.disabledPlugins } : {}),
        ...(integrationFilter?.deniedMcpServers.length ? { deniedMcpServers: integrationFilter.deniedMcpServers } : {}),
        skills: skillGovernance.skills,
        canCallTool: (toolName: string, input: unknown, options: { signal: AbortSignal; toolUseID: string }) => opts.canCallTool(toolName, input, mode, options),
        abort: opts.signal,
        settingsPath: processSandbox ? undefined : opts.hookSettingsPath,
        promptSuggestions: true,
        emitSessionStateEvents: opts.exitAfterFirstTurn || observeWorkspaceExit || undefined,
        // The outer UID and OS boundary already covers Bash and every other tool.
        sandbox: processSandbox ? { enabled: false } : providerSandbox,
        permissionsDeny: opts.permissionsDeny,
        /*
         * Installed for a managed run as well as for checkpoint protection.
         *
         * A managed run needs the SDK's **own** process exit, observed from
         * the child object: the installed SDK's `waitForExit()` returns early
         * once `process.killed` is set, and Node sets that when a signal is
         * delivered rather than when the process dies. This seam is the only
         * place that holds the object the kernel reports to.
         */
        spawnClaudeCodeProcess: (processSandbox || writerProcessTree || opts.providerExitObserver || warmExit)
            ? (spawnOptions) => {
                const child = processSandbox ? processSandbox.spawn(spawnOptions) : spawn(spawnOptions.command, spawnOptions.args, {
                    cwd: spawnOptions.cwd,
                    env: spawnOptions.env,
                    signal: spawnOptions.signal,
                    detached: process.platform !== 'win32',
                    windowsHide: true,
                    stdio: ['pipe', 'pipe', 'inherit'],
                });
                if (warmExit) {
                    const ended = () => { providerExited = true; resolveExit?.(); };
                    child.once('exit', ended);
                    child.once('error', ended);
                }
                writerProcessTree?.track(child);
                if (observeWorkspaceExit) {
                    automationProcesses.push(child);
                    // SDKBackgroundTasksChangedMessage is per-process: a new process starts empty, including resume.
                    // Existing writers from another root remain protected by that root's workspace ownership.
                    automationBackgroundTasks ??= new Set();
                }
                // Per process, not per session: a restart is a different
                // process, and the exit that matters is the one this run's
                // provider actually had.
                opts.providerExitObserver?.watch(child);
                return child as NonNullable<QueryOptions['spawnClaudeCodeProcess']> extends (...args: any[]) => infer Result
                    ? Result
                    : never;
            }
            : undefined,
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

    /*
     * Lesson state for this session's turns.
     *
     * `pendingLessonTicket` is what makes "selected" and "delivered" two
     * different things here: recall fills it before a message is pushed, and
     * it is only acknowledged once the SDK reports the assistant actually
     * beginning that turn. A push onto the queue is not acceptance.
     *
     * It is turn-local by construction — cleared on acknowledgement and
     * overwritten by the next recall — so a late result cannot be attached to
     * a turn it did not belong to.
     */
    // An app session answers a public service's end user: no project lesson reaches its input or is reviewed from it (T5).
    const lessonTurn = opts.lessons?.sessionId && !opts.appProfile ? (opts.lessons.turn ?? null) : null;
    const lessonReview = opts.lessons?.sessionId && !opts.appProfile ? (opts.lessons.review ?? null) : null;
    // Unknown means automation: a session this host cannot classify must not
    // be allowed to teach the project.
    const cancelProposal = () => opts.lessonProposalTurn?.cancel();
    opts.signal?.addEventListener('abort', cancelProposal, { once: true });
    const lessonSessionKind: LessonTurnKind = opts.lessons?.sessionKind ?? 'automation';
    const claudeTurnObservations = opts.lessons?.observations ?? createLessonTurnObservations();
    /*
     * The authoritative Happy session id, never a placeholder.
     *
     * A constructed one would attribute this session's traces and candidates
     * to an identity nobody can resolve, so without it there is no lesson work
     * at all.
     */
    const sessionIdForLessons = opts.lessons?.sessionId ?? null;
    /*
     * Stops recall and any running review the moment this run is torn down.
     * `opts.signal` is the caller's own cancellation, so it drives this too.
     */
    let pendingLessonTicket: LessonDeliveryTicket | null = null;
    const proposalToolCallIds = new Set<string>();
    /** Text of the user message each turn carried, for the review evidence. */
    let currentTurnMessages = [readTurnText(initial.message)];
    languageReminder.startTurn(currentTurnMessages[0]);
    /**
     * One id per accepted user input, created once and shared by recall, the
     * acknowledgement and the evidence.
     *
     * Not `sessionId:counter`: a counter restarts at zero on resume, so a
     * resumed session reuses ids CML has already persisted — the same request
     * id with a different query is a conflict, and with the same query it
     * returns a stale cached answer.
     */
    let currentTurnId = `${sessionIdForLessons}:${randomUUID()}`;
    /**
     * Recalls lessons and returns the text to send.
     *
     * Bounded and never fatal: a slow or unreachable store yields the message
     * unchanged and the turn proceeds.
     */
/** The plain-text parts of a user message, for a recall query or evidence. */
function readTurnText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content
        .filter((block) => (block as { type?: unknown })?.type === 'text'
            && typeof (block as { text?: unknown }).text === 'string')
        .map((block) => (block as { text: string }).text)
        .join('\n');
}

    /**
     * Recalls lessons for a turn and returns the content to send.
     *
     * The original content is preserved exactly when nothing is added.
     * Structured content carries attachments — images, documents — and an
     * earlier version flattened it to `''` to get a query string, which sent
     * an empty turn and dropped every attachment. The query is read from the
     * text blocks; the blocks themselves are never rewritten.
     *
     * When a block is added it is prepended as one more text block, so an
     * array stays an array and nothing already in it moves.
     */
    const recallWithLessons = async (
        content: string | ContentBlockParam[],
        turnId: string,
        signal: AbortSignal,
        spans?: PreparationSpan[],
    ): Promise<{ content: string | ContentBlockParam[]; ticket: LessonDeliveryTicket | null; reference?: string }> => {
        if (!lessonTurn) return { content, ticket: null };
        const query = typeof content === 'string'
            ? content
            : content
                .filter((block): block is ContentBlockParam & { type: 'text'; text: string } =>
                    (block as { type?: unknown }).type === 'text'
                    && typeof (block as { text?: unknown }).text === 'string')
                .map((block) => block.text)
                .join('\n');
        if (!query.trim()) {
            return { content, ticket: null };
        }
        const outcome = await measurePreparation(spans, 'lesson-recall', () => lessonTurn.recall({
            turnId,
            query,
            signal: opts.signal ? AbortSignal.any([signal, opts.signal]) : signal,
        })).catch(() => null);
        if (!outcome || outcome.outcome !== 'selected') {
            return { content, ticket: null };
        }
        if (mode.sessionPromptHash) return { content, ticket: outcome.ticket, reference: outcome.block };
        // Prepended, and clearly labelled as reference material — the same
        // shape the Codex path uses.
        return {
            content: typeof content === 'string'
                ? `${outcome.block}\n\n${content}`
                : [{ type: 'text', text: outcome.block } as ContentBlockParam, ...content],
            ticket: outcome.ticket,
        };
    };

    const isCommandInput = (content: unknown) => isPromptCommand(readTurnText(content));
    let queryClosed = false;
    let stopIdleMcpRetries = () => {};
    const withLessons = async (content: string | ContentBlockParam[], spans?: PreparationSpan[]) => {
        if (opts.appProfile) return { content };
        // Native slash commands must remain the first provider input token. The transient retry note
        // joins the failed request, which already carries its lessons (specs/claude-transient-retry D2).
        if (isCommandInput(content) || content === CLAUDE_TRANSIENT_CONTINUE_PROMPT) {
            pendingLessonTicket = null;
            opts.lessonProposalTurn?.cancel();
            return { content };
        }
        const owningTurnId = currentTurnId;
        const owningSignal = reviewAbort.signal;
        const current = () => !queryClosed && currentTurnId === owningTurnId && !owningSignal.aborted && !opts.signal?.aborted;
        const recalled = await recallWithLessons(content, owningTurnId, owningSignal, spans);
        if (!current()) return { content };
        pendingLessonTicket = recalled.ticket;
        opts.lessonProposalTurn?.cancel();
        const instruction = lessonSessionKind === 'foreground' && !opts.signal?.aborted && lessonReview?.prepareReviewTurn && opts.lessonProposalTurn
            ? await measurePreparation(spans, 'lesson-proposal', () => opts.lessonProposalTurn!.prepare(owningTurnId, () => lessonReview.prepareReviewTurn!(), !!mode.sessionPromptHash)) : '';
        if (!current()) return { content };
        if (!instruction) return recalled;
        return { content: typeof recalled.content === 'string' ? `${instruction}\n\n${recalled.content}`
            : [{ type: 'text' as const, text: instruction }, ...recalled.content], reference: recalled.reference };
    };

    // Push initial message
    let messages = new PushableAsyncIterable<SDKUserMessage>();
    /*
     * The client-turn blocks of a turn that this provider's system prompt does not hold, in front of
     * that turn: the ones marked for one turn, and the ones it was not started with — the launcher no
     * longer restarts for those. In front of the lessons, which are reference for the request rather
     * than instructions for the turn. A slash command stays the first input token (the launcher
     * restarts rather than keep a provider for a block such a turn adds), and the transient retry note
     * joins a request that already carried its blocks.
     */
    const withTurnPrompt = (raw: string | ContentBlockParam[], { content, reference }: { content: string | ContentBlockParam[]; reference?: string }, turnMode: EnhancedMode) => {
        if (isCommandInput(raw) || raw === CLAUDE_TRANSIENT_CONTINUE_PROMPT) return content;
        // A scheduled turn whose result the app sends (Saycode specs/automation-result-channel-delivery R9) carries
        // its guidance the same way: a provider kept for background work never reads a new system prompt.
        carryOverTurn = carryOver.prepare(clientTurnPromptChange(launchedPrompt.provider, turnMode.appendSystemPrompt).added, turnMode.carryOverPromptTokens);
        // Every turn while it differs: a compaction may drop an earlier one, and a restart puts it in the prompt.
        const policyChange = integrationPolicyChangeGuidance(integrationRule, currentIntegrationRule());
        // The same for a session profile the launcher could not restart for (specs/claude-background-refusal).
        // Between two messages without one, the change waits for the restart as before.
        const changedPrompt = initial.mode.sessionPromptHash === turnMode.sessionPromptHash ? undefined
            : standingPromptUpdate(launchedPrompt.provider, turnMode.appendSystemPrompt);
        const promptUpdate = changedPrompt === undefined ? (sentStandingPromptUpdate !== undefined ? STANDING_PROMPT_RESTORED : undefined)
            : sentStandingPromptUpdate !== undefined && sentStandingPromptUpdate !== changedPrompt ? `${STANDING_PROMPT_SUPERSEDED}\n\n${changedPrompt}`
            : changedPrompt;
        sentStandingPromptUpdate = changedPrompt;
        const turnPrompt = [
            policyChange && wrapClientTurnPrompt(policyChange),
            promptUpdate && wrapClientTurnPrompt(promptUpdate),
            turnMode.saycodePromptBlocks?.automationDelivery === true ? AUTOMATION_DELIVERY_PROMPT : undefined,
            carryOverTurn.send,
            reference,
        ].filter(Boolean).join('\n\n');
        if (!turnPrompt) return content;
        if (turnMode.sessionPromptHash) {
            const blocks = typeof content === 'string' ? [{ type: 'text' as const, text: content }] : content;
            return [...blocks, { type: 'text' as const, text: turnReference(turnPrompt) }];
        }
        return typeof content === 'string' ? `${turnPrompt}\n\n${content}` : [{ type: 'text' as const, text: turnPrompt }, ...content];
    };
    if (!opts.appWarm) {
        const initialContent = withTurnPrompt(initial.message, await withLessons(initial.message, preparation), initial.mode);
        activateTurnLatency(initial.latency, preparation);
        messages.push({
            type: 'user',
            parent_tool_use_id: null,
            message: {
                role: 'user',
                content: initialContent,
            },
        });
    }

    /*
     * 마지막 소비 경계.
     *
     * 관리 실행이면 여기서 계획이 옵션을 덮는다 — 내장 도구 없음, broker 하나,
     * 승인 프롬프트로 경계를 대신하지 않음, 파일시스템 설정 안 읽음, run 이
     * 확정한 모델·effort. 중간 계층에 뿌리면 그 계층이 mode 값으로 다시 덮거나
     * 필드를 몰라서 조용히 사라진다(실제로 `tools`·`effort` 가 그랬다).
     * 검증된 계획이 없으면 기존 동작으로 돌아가지 않고 여기서 멈춘다.
     */
    const boundOptions = bindManagedQueryOptions(assembledOptions, {
        managed: opts.managedRun === true,
        env: process.env,
    });
    const launchOptions = opts.appProfile ? applyAppProfile(boundOptions, opts.appProfile) : boundOptions;
    // The mode Claude Code is launched in, read last: a root process may not skip prompts unless the person chose how
    // (aplus-dev-studio specs/root-daemon-claude-mode R4). The saved choice is read now, so a change needs no restart.
    const rootLaunch = resolveRootClaudeLaunch({ ...currentRootClaudeContext(), requestedMode: launchOptions.permissionMode });
    if (rootLaunch.kind !== 'as-requested') logger.debug(`[claudeRemote] root process: ${launchOptions.permissionMode} launch -> ${rootLaunch.kind}`);
    const sdkOptions: typeof launchOptions = rootLaunch.kind === 'ask' ? { ...launchOptions, permissionMode: rootLaunch.permissionMode }
        : rootLaunch.kind === 'sandbox' ? { ...launchOptions, claudeCodeEnv: rootLaunch.env }
        : launchOptions;

    // A channel batch can already be outside MessageQueue2 while checkpoint preparation awaits.
    // Only this last synchronous boundary may claim it started; absent authority fails closed.
    if (initial.channelRequestId !== undefined
        && (await opts.prepareChannelExecution?.(initial.channelRequestId) !== true
        || opts.beginChannelExecution?.(initial.channelRequestId) !== true)) {
        return 'not-started' as const;
    }
    if (opts.signal?.aborted || initial.commitInput?.() === false) return 'not-started' as const;
    // Where Claude Code's own root refusal would have come from, without starting it.
    if (rootLaunch.kind === 'refuse') throw new Error(CLAUDE_ROOT_MODE_REQUIRED);
    // Start the loop
    const queryStartedAt = Date.now();
    let firstSystemInit = true;
    const response = query({
        prompt: messages,
        options: sdkOptions,
    });
    // Avoid two simultaneous Claude cold starts on Windows. The title keeps the
    // original launch options and never holds up delivery of the main output.
    titleBridge?.provide(sdkOptions, process.platform === 'win32');
    // A managed run answers only the prompt its envelope admitted; a side question would be a second one.
    const sideQuestionRequest = opts.managedRun === true ? null : sideQuestionRequestOf(response);
    if (sideQuestionRequest) opts.onSideQuestionChannelReady?.({ request: sideQuestionRequest, isTurnInProgress: () => thinking });
    const usageLimits = opts.onUsageLimits ? createUsageLimitsCollector({ readUsage: usageReaderOf(response), publish: opts.onUsageLimits }) : null;
    const mcpRecovery = new McpRuntimeRecovery(response, { onStatus: opts.onMcpStatus });
    opts.onMcpStatusReaderReady?.(mcpRecovery);
    const mcpConfigSynchronizer = opts.mcpConfig
        ? new McpConfigSynchronizer(response, {
            ...opts.mcpConfig,
            // As the launch was given them: otherwise the first refresh would read as a change and undo the request.
            initialAplusServers: withDevelopmentGuidance(opts.mcpConfig.initialAplusServers, developmentGuidance),
            fetchAplusServers: async (measure) => {
                const result = await opts.mcpConfig!.fetchAplusServers(measure);
                return result.ok ? { ...result, servers: withDevelopmentGuidance(result.servers, developmentGuidance) } : result;
            },
            onStatus: opts.onMcpStatus,
            onApplied: (servers, aplusServers) => {
                mcpRecovery.forgetFailures();
                opts.mcpConfig?.onApplied?.(servers, aplusServers);
            },
            ...(opts.appProfile ? { profileServers: opts.appProfile.mcpServers } : {}),
        })
        : null;

    // Expose query control methods to permission handler
    if (opts.onQueryReady) {
        opts.onQueryReady({
            setPermissionMode: async (mode: string) => {
                const confirmed = await response.setPermissionMode(mode as Parameters<typeof response.setPermissionMode>[0]);
                if (confirmed?.mode !== undefined && confirmed.mode !== mode) {
                    throw new Error('Claude applied a different permission mode');
                }
            },
            // Ends the running turn through the SDK without killing its process.
            interrupt: () => response.interrupt(),
            // One background task (specs/agent-background-work-panel R2); its end arrives as a new task list.
            stopTask: (taskId: string) => response.stopTask(taskId),
        });
    }

    // A warm provider waits for its message: nothing is running and nothing may be steered into it yet.
    if (!opts.appWarm) updateThinking(true);
    let acceptsActiveInput = !opts.appWarm;
    /** The next primary prompt is being prepared; a steer must not overtake it. */
    let preparingInput = false;
    const sendActiveInput: ClaudeActiveInputSender = async (text) => {
        if (!acceptsActiveInput || messages.done || !text.trim()) {
            return false;
        }
        // A steer joins the provider turn already in flight. Its recall trace
        // is distinct, but its arrival cannot replace the turn whose result is
        // still pending.
        const owningTurnId = currentTurnId;
        preemptReview();
        const steerAbort = reviewAbort;
        const commandInput = isCommandInput(text);
        const recalled = commandInput ? { content: text, ticket: null } : await recallWithLessons(
            text,
            `${sessionIdForLessons}:${randomUUID()}`,
            steerAbort.signal,
        );
        // A steer joins this same provider turn, but invalidates its previous
        // draft. Re-authorize and send a fresh token for the corrected work.
        const current = () => acceptsActiveInput && !messages.done && !opts.signal?.aborted
            && !steerAbort.signal.aborted && currentTurnId === owningTurnId && reviewAbort === steerAbort;
        if (!current()) return false;
        const instruction = !commandInput && lessonSessionKind === 'foreground' && lessonReview?.prepareReviewTurn && opts.lessonProposalTurn
            ? await opts.lessonProposalTurn.prepare(owningTurnId, async () => {
                const prepared = await lessonReview.prepareReviewTurn!();
                return current() ? prepared : null;
            }, !!mode.sessionPromptHash) : '';
        if (!current()) return false;
        /*
         * The SDK exposes no event that proves this in-band steer was acted
         * upon. Keep its selected trace unacknowledged rather than treating an
         * assistant event for the already-running input as proof of delivery.
         */
        currentTurnMessages.push(readTurnText(text));
        messages.push({
            type: 'user',
            parent_tool_use_id: null,
            message: { role: 'user', content: recalled.reference
                ? [{ type: 'text', text }, { type: 'text', text: turnReference(recalled.reference) }]
                : instruction ? `${instruction}\n\n${recalled.content}` : recalled.content },
        });
        // Where a steer lands in the provider's input is not observable: the next turn resends what carries over.
        carryOver.reset();
        return true;
    };
    opts.onActiveInputReady?.(sendActiveInput);
    let acceptsPromptSuggestion = false;
    /*
     * Background work an automation's one turn must outlive. Ending the input
     * at the first result used to kill these with the provider, and the run
     * reported success while the agents it launched were cut off mid-task.
     * Background shells are excluded: they are often servers that never end,
     * and tearing them down with the run is what they have always relied on.
     *
     * Held as ids rather than a count: a task's own notification removes it,
     * so the result of the turn it triggers is not held back by a level
     * message that has not caught up yet — the SDK leaves that order open.
     * A task that reported an end is never awaited again.
     */
    const awaitedBackgroundTaskIds = new Set<string>();
    const reportedBackgroundTaskIds = new Set<string>();
    /*
     * The latest held result, handled after all once the wait's budget runs
     * out, and the budget's expiry, armed at the first held result.
     */
    let heldResult: SDKMessage | null = null;
    let backgroundWaitExpiry: Promise<SDKMessage> | null = null;
    /*
     * The CLI's own turn-over signal, when it sends one. The task ids above
     * cannot tell whether a report that lands mid-turn was answered in that
     * turn or is still owed one of its own — both happen, and the stream is
     * identical up to the result — so an idle CLI is what ends the run.
     * `null` until the CLI reports a state: older CLIs never do, and the
     * fixed sandbox launcher's env allowlist drops the flag that asks for it.
     */
    let providerIdle: boolean | null = null;
    let backgroundWaitTimer: ReturnType<typeof setTimeout> | undefined;
    opts.onWorkspaceReadinessReady?.(observeWorkspaceExit ? () => !queryClosed && automationProcesses.length > 0
        && automationResultReceived && !thinking && !acceptsActiveInput && providerIdle === true
        && automationBackgroundTasks?.size === 0 : null);
    const aiAuthObservation = opts.onAiAuthObservationReady && opts.managedRun !== true
        ? observeClaudeQueryAuth(response)
        : null;
    if (aiAuthObservation) opts.onAiAuthObservationReady?.(aiAuthObservation);
    const aiPlanTierSource = opts.onAiPlanTierSourceReady && opts.managedRun !== true
        ? observeClaudeQueryPlanTier(response, undefined, () => claudeRateLimits(usageLimits?.current()))
        : null;
    if (aiPlanTierSource) opts.onAiPlanTierSourceReady?.(aiPlanTierSource);
    /*
     * The warm session's one turn, into the provider already running. Its content as the end user sent it: no
     * client-turn block or lesson is put in front of it.
     *
     * Before it goes in, the session's caller grant becomes the turn's (the end user's, through the daemon) and the
     * MCP config fetched with it replaces the spawn's, profile servers only (spec D7). Without either the turn does
     * not run: its tools would answer the end user without knowing who they are.
     */
    const takeWarmTurn = async (warm: ClaudeAppWarmStart) => {
        const first = warmExit ? await Promise.race([opts.nextMessage(), warmExit]) : await opts.nextMessage();
        if (providerExited && !opts.signal?.aborted) {
            messages.end();
            throw new AppWarmTurnError('provider exited before the first turn');
        }
        if (!first || queryClosed || opts.signal?.aborted) {
            messages.end();
            return;
        }
        const refusal = !await warm.takeTurnGrant() ? 'no turn grant'
            : !await mcpConfigSynchronizer?.applyTurnIdentity() ? 'MCP config not applied' : null;
        if (refusal) {
            messages.end();
            throw new AppWarmTurnError(refusal);
        }
        if (queryClosed || opts.signal?.aborted || first.commitInput?.() === false) {
            messages.end();
            return;
        }
        // As between turns: model and effort switch in place (a routed or clamped model), everything else the
        // profile fixed when the provider started.
        let { model, effort } = mode;
        try {
            if (first.mode.model !== model) { await response.setModel(first.mode.model); model = first.mode.model; }
            if (first.mode.effort !== effort) { await response.applyFlagSettings({ effortLevel: first.mode.effort ?? null }); effort = first.mode.effort; }
        } catch (error) {
            logger.debug('[claudeRemote] In-place model/effort switch failed', error);
        }
        mode = { ...first.mode, model, effort };
        currentTurnMessages = [readTurnText(first.message)];
        languageReminder.startTurn(currentTurnMessages[0]);
        activateTurnLatency(first.latency, preparationFor(first.latency));
        messages.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: first.message } });
        updateThinking(true);
        acceptsActiveInput = true;
    };
    try {
        if (opts.appWarm) await takeWarmTurn(opts.appWarm);
        logger.debug(`[claudeRemote] Starting to iterate over response`);

        for await (const message of releasableMessages(response, () => backgroundWaitExpiry)) {
            if (observeWorkspaceExit && message.type === 'system') {
                if (message.subtype === 'background_tasks_changed') {
                    automationBackgroundLevelSeen = true;
                    automationBackgroundTasks = new Set(message.tasks.map(task => task.task_id));
                } else if (!automationBackgroundLevelSeen && message.subtype === 'task_started') {
                    automationBackgroundTasks?.add(message.task_id);
                } else if (!automationBackgroundLevelSeen && message.subtype === 'task_notification') {
                    automationBackgroundTasks?.delete(message.task_id);
                }
            }
            // The held result again, its wait over: already forwarded once.
            const released = message === heldResult;
            if (released) backgroundWaitExpiry = null;
            logger.debugLargeJson(`[claudeRemote] Message ${message.type}`, message);

            /*
             * The first provider event of this turn — the assistant starting
             * to answer — is the earliest point at which the input is known to
             * have been accepted. Acknowledging when the message was queued
             * would record a delivery that a failure before this point could
             * still have prevented.
             *
             * Its own catch: a memory failure must not enter the turn's error
             * handling, which would close the turn and write a failure into
             * the transcript.
             */
            /*
             * Tool calls the assistant is starting. Paired with their results
             * by `tool_use_id`, so parallel calls never cross — the same rule
             * the Codex path follows with `call_id`.
             */
            if (message.type === 'assistant' && Array.isArray((message as { message?: { content?: unknown } }).message?.content)) {
                for (const block of (message as { message: { content: unknown[] } }).message.content) {
                    const call = block as { type?: unknown; id?: unknown; name?: unknown; input?: unknown };
                    if (call.type !== 'tool_use' || typeof call.id !== 'string') continue;
                    if (call.name === 'mcp__happy__propose_lesson') { proposalToolCallIds.add(call.id); continue; }
                    const input = call.input as { command?: unknown; cwd?: unknown } | undefined;
                    claudeTurnObservations.commandStarted({
                        callId: call.id,
                        // A tool's command when it has one, its name otherwise:
                        // "the same check ran twice" has to mean something for
                        // tools that are not shell commands too.
                        command: input?.command ?? call.name,
                        cwd: input?.cwd,
                    });
                }
            }

            if (pendingLessonTicket && lessonTurn && message.type === 'assistant') {
                const ticket = pendingLessonTicket;
                pendingLessonTicket = null;
                await lessonTurn.acknowledge(ticket).catch(() => false);
            }

            if (message.type === 'prompt_suggestion') {
                if (acceptsPromptSuggestion) {
                    acceptsPromptSuggestion = false;
                    const suggestion = message.suggestion.trim();
                    if (suggestion) {
                        opts.onPromptSuggestionChange?.(suggestion);
                    }
                }
                continue;
            }

            // Partial assistant output is a preview, not transcript: keep it
            // out of the persisted onMessage path.
            if (message.type === 'stream_event') {
                const text = isTopLevelTextDelta(message);
                if (text) finishTurnLatency('text');
                opts.onStreamEvent?.(message);
                if (text) titleBridge?.firstOutput();
                continue;
            }

            // `/btw` progress belongs to the side question's RPC reply, not to the transcript.
            if (message.type === 'system' && (message as { subtype?: unknown }).subtype === 'control_request_progress') {
                continue;
            }

            // A compaction summarizes earlier inputs, carried-over blocks with them: the next turn sends them again.
            if (message.type === 'system' && (message as { subtype?: unknown }).subtype === 'compact_boundary') {
                carryOver.reset();
            }

            if (message.type === 'system' && message.subtype === 'session_state_changed') {
                providerIdle = message.state === 'idle';
                if (providerIdle && heldResult && backgroundWaitExpiry) {
                    backgroundWaitExpiry = Promise.resolve(heldResult);
                }
                continue;
            }

            // Handle messages. During /compact, Claude emits the generated
            // summary as a normal assistant text message before the result.
            // Mark it so downstream UI/protocol mapping can treat it as
            // housekeeping instead of a real assistant response.
            const outboundMessage = isCompactCommand && message.type === 'assistant'
                ? { ...message, isCompactSummary: true } as SDKMessage
                : message;
            usageLimits?.observe(message);
            if (!released) opts.onMessage(outboundMessage);
            // Thinking, a tool call and a subagent reply can all arrive before
            // the user sees text. Do not start a second CLI for those blocks.
            if ((message.type === 'assistant' && message.parent_tool_use_id == null
                && readTurnText(message.message?.content).trim().length > 0)
                || (message.type === 'result' && message.subtype === 'success')) {
                titleBridge?.firstOutput();
            }

            if (message.type === 'system' && message.subtype === 'background_tasks_changed') {
                awaitedBackgroundTaskIds.clear();
                for (const task of message.tasks) {
                    if (task.ambient || task.task_type === 'local_bash' || reportedBackgroundTaskIds.has(task.task_id)) continue;
                    awaitedBackgroundTaskIds.add(task.task_id);
                }
            }
            if (message.type === 'system' && message.subtype === 'task_notification') {
                reportedBackgroundTaskIds.add(message.task_id);
                awaitedBackgroundTaskIds.delete(message.task_id);
            }

            // Handle special system messages
            if (message.type === 'system' && message.subtype === 'init') {
                // Start thinking when session initializes
                updateThinking(true);
                // A turn the provider opened itself, its background work having reported, takes
                // steering as a prompted one does; the turn's result closes it again.
                if (!acceptsActiveInput && !preparingInput && !messages.done && !opts.signal?.aborted) {
                    acceptsActiveInput = true;
                    opts.onActiveInputReady?.(sendActiveInput);
                }

                const systemInit = message as SDKSystemMessage;
                if (process.platform === 'win32' && systemInit.session_id) notifyWindowsSessionInit(sdkOptions, systemInit.session_id);
                opts.onUsageTranscriptLocation?.(
                    getProjectPath(providerPath, processSandbox?.claudeConfigDir ?? transcriptConfigDirectory),
                    systemInit.session_id,
                );
                aiAuthObservation?.noteTurnApiKeySource(systemInit.apiKeySource);
                // Provider executable start until it is ready to work (first run pays any endpoint scan).
                // The SDK repeats system/init on later turns of this same query.
                // Reporting the query's age there looks like another slow launch.
                const initialProviderTurn = firstSystemInit;
                firstSystemInit = false;
                if (initialProviderTurn) logger.debug(`[timing] claude system-init ${Date.now() - queryStartedAt}ms`);
                else logger.debug('[timing] claude query reused');

                // Session id is still in memory, wait until session file is written to disk
                // Start a watcher for to detect the session id
                // Emit SDK metadata (tools, slash commands) from init message
                if (opts.onSDKMetadata) {
                    opts.onSDKMetadata({
                        tools: systemInit.tools,
                        slashCommands: systemInit.slash_commands,
                        mcpServers: systemInit.mcp_servers?.map(s => ({ name: s.name, status: s.status })),
                        skills: systemInit.skills,
                        plugins: systemInit.plugins?.map(p => ({ name: p.name, path: p.path })),
                    });
                }

                // Session id is still in memory, wait until session file is written to disk
                // Start a watcher for to detect the session id
                if (systemInit.session_id && processSandbox) {
                    opts.onSessionFound(systemInit.session_id);
                } else if (systemInit.session_id) {
                    logger.debug(`[claudeRemote] Waiting for session file to be written to disk: ${systemInit.session_id}`);
                    const projectDir = getProjectPath(providerPath, processSandbox?.claudeConfigDir);
                    const found = await awaitFileExist(join(projectDir, `${systemInit.session_id}.jsonl`), 30000);
                    logger.debug(`[claudeRemote] Session file found: ${systemInit.session_id} ${found}`);
                    if (initialProviderTurn) logger.debug(`[timing] claude transcript-file ${Date.now() - queryStartedAt}ms`);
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
                automationResultReceived = true;
                // Only a turn that ended normally put its carried-over blocks in the context.
                if (message.subtype === 'success' && !(message as { is_error?: boolean }).is_error) carryOverTurn?.settle();
                else carryOver.reset();
                carryOverTurn = null;
                finishTurnLatency('no-text');
                const awaitsProvider = providerIdle === null
                    ? awaitedBackgroundTaskIds.size > 0
                    : !providerIdle;
                if (opts.exitAfterFirstTurn && awaitsProvider && !released) {
                    // The provider starts the next turn itself when that work
                    // reports back; the run ends at the result after it.
                    logger.debug(`[claudeRemote] Run-once result deferred: ${awaitedBackgroundTaskIds.size} background task(s) still running, provider idle=${providerIdle}`);
                    heldResult = message;
                    backgroundWaitExpiry ??= new Promise((resolve) => {
                        backgroundWaitTimer = setTimeout(
                            () => resolve(heldResult!),
                            opts.backgroundWaitBudgetMs ?? RUN_ONCE_BACKGROUND_WAIT_BUDGET_MS,
                        );
                    });
                    continue;
                }
                if (released && !providerIdle) {
                    logger.debug(`[claudeRemote] Run-once background wait ran out with ${awaitedBackgroundTaskIds.size} task(s) still running`);
                }
                acceptsPromptSuggestion = true;
                acceptsActiveInput = false;
                opts.onActiveInputReady?.(null);
                updateThinking(false);
                logger.debug('[claudeRemote] Result received');
                // Not awaited: the first result's usage seed must not hold up the turn.
                void usageLimits?.turnEnded();

                /*
                 * A turn that reached a result ended normally. The worker
                 * validates a proposal produced by this same provider turn
                 * against its observed evidence, permissions and settings.
                 * Not awaited: candidate persistence never blocks the chat.
                 */
                /*
                 * Always taken, so nothing carries into the next turn — and
                 * discarded when the turn errored, because a turn that failed
                 * has no verified procedure in it.
                 */
                const observed = claudeTurnObservations.take();
                const proposal = opts.lessonProposalTurn?.take(currentTurnId) ?? {};
                const hadPriorAssistantTurn = reviewLifecycle.completedAssistantTurns > 0;
                const finishLessonReview = () => {
                    if (!(message as { is_error?: boolean }).is_error) reviewLifecycle.completedAssistantTurns += 1;
                    if (lessonReview && !(message as { is_error?: boolean }).is_error) {
                        void lessonReview.reviewFinishedTurn({
                            ...proposal,
                            record: {
                                sessionId: sessionIdForLessons!,
                                turnId: currentTurnId,
                                kind: lessonSessionKind,
                                endedNormally: true,
                                hadPriorAssistantTurn,
                                userMessages: currentTurnMessages,
                                agentSummary: observed.summary,
                                recoveredFailures: observed.recoveredFailures,
                            },
                            signal: opts.signal ? AbortSignal.any([reviewAbort.signal, opts.signal]) : reviewAbort.signal,
                        }).catch(() => undefined);
                    }
                };
                opts.onMcpControllerReady?.(mcpRecovery);

                // Send completion messages
                if (isCompactCommand) {
                    logger.debug('[claudeRemote] Compaction completed');
                    if (opts.onCompletionEvent) {
                        opts.onCompletionEvent('Compaction completed');
                    }
                    isCompactCommand = false;
                }

                if (opts.completeTurn) {
                    const applyResult = await opts.completeTurn(async () => {
                        if (!writerProcessTree) {
                            throw new Error('checkpoint writer process tree is unavailable');
                        }
                        /*
                         * The input ends here, and the provider is given the
                         * chance to leave on its own before anything kills it.
                         *
                         * This used to be `messages.end()` followed
                         * immediately by `response.close()`. The end was real,
                         * but the kill right behind it meant the exit could
                         * never be a flush — and `response.close()` schedules
                         * a kill whose signal a handled exit does not report,
                         * so the exit alone reads exactly like a graceful end.
                         */
                        const observer = opts.providerExitObserver;
                        if (!observer) {
                            if (observeWorkspaceExit) throw new Error('AUTOMATION_WORKSPACE_EXIT_UNCONFIRMED');
                            /*
                             * Ordinary checkpoint protection, unchanged: end
                             * the input and close. Waiting for an exit here
                             * would be waiting on an observation nothing is
                             * making, so it would always run out the budget.
                             */
                            messages.end();
                            await writerProcessTree.quiesce(() => response.close());
                            return;
                        }
                        if (observeWorkspaceExit) automationExitDeadline = performance.now() + (opts.turnEndInputBudgetMs ?? MANAGED_TURN_END_INPUT_BUDGET_MS);
                        const ended = await endManagedTurnInput({
                            endInput: () => { messages.end(); },
                            exitedCleanly: () => observer.exitedCleanly(),
                            forceClose: async () => {
                                if (observeWorkspaceExit) throw new Error('AUTOMATION_WORKSPACE_EXIT_UNCONFIRMED');
                                // Recorded before the kill, not after.
                                observer.markForced();
                                await writerProcessTree.quiesce(() => response.close());
                            },
                            budgetMs: opts.turnEndInputBudgetMs ?? MANAGED_TURN_END_INPUT_BUDGET_MS,
                        });
                        if (ended.exhausted) opts.onInputExhausted?.();
                        automationInputExhausted = ended.exhausted;
                        if (ended.forced) return;
                        if (observeWorkspaceExit) {
                            if (!await awaitAutomationGroups() || automationBackgroundTasks?.size !== 0) throw new Error('AUTOMATION_WORKSPACE_EXIT_UNCONFIRMED');
                            return;
                        }
                        /*
                         * The provider left on its own, but its descendants
                         * may not have. The writers still have to be
                         * quiesced — that is the checkpoint's gate, not the
                         * provider's — and `quiesce` escalates to SIGTERM and
                         * then SIGKILL.
                         *
                         * So ask first, read-only. A writer killed by that
                         * escalation leaves the parent cgroup empty and the
                         * SDK root's exit still reading as clean: a
                         * manufactured proof one layer below the cgroup. The
                         * cleanup still happens, because leaving writers
                         * behind is worse — but the exit is no longer
                         * evidence, and the gate refuses on it.
                         */
                        if (writerProcessTree.hasRemainingWriters()) observer.markForced();
                        await writerProcessTree.quiesce(async () => undefined);
                    });
                    if (applyResult.status !== 'completed') {
                        throw new Error('checkpoint turn apply did not complete');
                    }
                    finishLessonReview();
                    opts.onReady();
                    return opts.exitAfterFirstTurn
                        ? 'turn-complete' as const
                        : 'protected-turn-complete' as const;
                }

                // Without checkpoint protection, the provider result is the
                // completion boundary. Protected turns must apply first.
                if (opts.afterTurn) {
                    // A missing record only makes a later restore more cautious; never fail the turn.
                    await opts.afterTurn().catch((error) => {
                        logger.debug('[claudeRemote] local history record after turn failed', error);
                    });
                }
                finishLessonReview();
                // Send ready event
                opts.onReady();

                if (opts.exitAfterFirstTurn) {
                    /*
                     * Automation's one turn. This used to return with the
                     * iterator still open, so the provider was torn down with
                     * its input never ended — an exhaustion that never
                     * happened, and a managed checkpoint that could never be
                     * proven.
                     */
                    if (opts.providerExitObserver) {
                        if (observeWorkspaceExit) automationExitDeadline = performance.now() + (opts.turnEndInputBudgetMs ?? MANAGED_TURN_END_INPUT_BUDGET_MS);
                        const ended = await endManagedTurnInput({
                            endInput: () => { messages.end(); },
                            exitedCleanly: () => opts.providerExitObserver?.exitedCleanly() ?? false,
                            // Nothing to force here: `claudeRemote` returning
                            // is what ends this run, and inventing a kill
                            // would make a clean exit unprovable.
                            forceClose: async () => undefined,
                            budgetMs: opts.turnEndInputBudgetMs ?? MANAGED_TURN_END_INPUT_BUDGET_MS,
                        });
                        if (ended.exhausted) opts.onInputExhausted?.();
                        automationInputExhausted = ended.exhausted;
                    }
                    return 'turn-complete' as const;
                }

                // Wait for next user message without blocking the message loop.
                // Background task messages (task_started, task_progress, task_notification)
                // continue flowing through while we wait for user input.
                // An ended input asks for nothing, and its end was handled when it came: this
                // provider can take no message, and the one held back for the next provider would
                // be taken and dropped here. Turns the provider opens itself still flow through this
                // loop until it exits.
                if (messages.done) continue;
                // aplus-dev-studio specs/platform-speed-optimization V1-4(b) — reconnects run while the provider waits for
                // input, so they no longer hold the turn's completion; the next turn's check waits for any still running.
                // A turn the provider opened itself ends here too while input is still awaited: stop the earlier loop first.
                stopIdleMcpRetries();
                stopIdleMcpRetries = mcpRecovery.retryWhileIdle((error) => {
                    logger.debug('[claudeRemote] MCP recovery between turns failed', error);
                });
                opts.nextMessage().then(async (next) => {
                    stopIdleMcpRetries();
                    if (queryClosed) return;
                    if (!next) {
                        if (observeWorkspaceExit) {
                            automationInputExhausted = true;
                            automationExitDeadline = performance.now() + (opts.turnEndInputBudgetMs ?? MANAGED_TURN_END_INPUT_BUDGET_MS);
                            opts.onInputExhausted?.();
                        }
                        messages.end();
                    } else {
                        // Left set on the exits below: each one ends the input or the query.
                        preparingInput = true;
                        // A turn the provider opened itself may have opened steering: the prompt goes first.
                        if (acceptsActiveInput) {
                            acceptsActiveInput = false;
                            opts.onActiveInputReady?.(null);
                        }
                        preemptReview();
                        const preparation = preparationFor(next.latency);
                        if (mcpConfigSynchronizer) await measurePreparation(preparation, 'mcp-sync', () => mcpConfigSynchronizer.sync(preparation ? (stage, action) => measurePreparation(preparation, stage, action) : undefined));
                        try {
                            const nextTurn = opts.beforeTurn ? await measurePreparation(preparation, 'before-turn', opts.beforeTurn) : undefined;
                            if (nextTurn?.providerPath && nextTurn.providerPath !== providerPath) {
                                throw new Error('checkpoint protection requires a provider restart for the next turn');
                            }
                        } catch (error) {
                            messages.setError(error instanceof Error ? error : new Error(String(error)));
                            return;
                        }
                        acceptsPromptSuggestion = false;
                        opts.onPromptSuggestionChange?.(null);
                        opts.onMcpControllerReady?.(null);
                        // 결과 직후 복구 뒤에도 다음 입력을 기다리는 동안 서버가
                        // 죽을 수 있다. 턴 dispatch 직전(= SDK 가 idle 인 경계)에
                        // 한 번 더 살린다. 턴이 끝난 뒤 복구하면 그 턴 전체를
                        // 도구 없이 돈다. Codex 의 recoverBeforeTurn 과 같은 취지다.
                        //
                        // 이 await 는 acceptsPromptSuggestion 플립 뒤에 와야 한다.
                        // 앞에 두면 직전 턴의 늦은 prompt_suggestion 이 새 턴으로
                        // 새어든다.
                        //
                        // 계속 실패하는 서버는 턴 사이에서만 다시 시도하므로 여기서는
                        // 기다리지 않는다. 턴 사이 재연결이 아직 돌고 있으면 끝까지 기다린다.
                        await measurePreparation(preparation, 'mcp-recovery', () => mcpRecovery.recoverBeforeTurn());
                        // The launcher keeps a provider with live background work rather
                        // than restart it for new settings; model and effort switch here.
                        // A failed switch still answers, on the old engine, and is
                        // remembered as not applied so the next turn tries again.
                        let { model, effort } = mode;
                        try {
                            if (next.mode.model !== model) { await response.setModel(next.mode.model); model = next.mode.model; }
                            if (next.mode.effort !== effort) { await response.applyFlagSettings({ effortLevel: next.mode.effort ?? null }); effort = next.mode.effort; }
                        } catch (error) {
                            logger.debug('[claudeRemote] In-place model/effort switch failed', error);
                        }
                        mode = { ...next.mode, model, effort };
                        switchTurnCards(mode);
                        // Content can be structured blocks; only plain text is
                        // usable as a recall query or as review evidence — but
                        // the blocks themselves are what gets sent, so recall
                        // runs on the whole message rather than on a flattened
                        // copy that would drop every attachment.
                        currentTurnMessages = [readTurnText(next.message)];
                        languageReminder.startTurn(currentTurnMessages[0]);
                        currentTurnId = `${sessionIdForLessons}:${randomUUID()}`;
                        /*
                         * After the `acceptsPromptSuggestion` flip and the MCP
                         * recovery, for the reason the comment above gives: a
                         * result that arrives from the previous turn must not
                         * be attached to this one.
                         */
                        const withBlock = withTurnPrompt(next.message, await withLessons(next.message, preparation), next.mode);
                        if (queryClosed || messages.done || opts.signal?.aborted) return;
                        if (next.commitInput?.() === false) { messages.end(); return; }
                        activateTurnLatency(next.latency, preparation);
                        messages.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: withBlock } });
                        preparingInput = false;
                        // Steering may only follow the primary input, never overtake its recall.
                        acceptsActiveInput = true;
                        opts.onActiveInputReady?.(sendActiveInput);
                    }
                }).catch(() => {
                    stopIdleMcpRetries();
                    messages.end();
                });
            }

            // Handle tool result
            if (message.type === 'user') {
                const msg = message as SDKUserMessage;
                if (msg.message.role === 'user' && Array.isArray(msg.message.content)) {
                    for (let c of msg.message.content) {
                        /*
                         * The provider's own verdict on a tool call. `is_error`
                         * is what Claude reports; reading the result text and
                         * guessing would invent successes the agent never had.
                         * An aborted call verifies nothing either way.
                         */
                        if (c.type === 'tool_result' && c.tool_use_id && !proposalToolCallIds.delete(c.tool_use_id)) {
                            claudeTurnObservations.commandEnded({
                                callId: c.tool_use_id,
                                status: opts.isAborted(c.tool_use_id) ? 'cancelled' : 'completed',
                                exitCode: c.is_error === true ? 1 : 0,
                                output: typeof c.content === 'string' ? c.content : undefined,
                            });
                        }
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
        clearTimeout(backgroundWaitTimer);
        if (aiAuthObservation) {
            aiAuthObservation.dispose();
            opts.onAiAuthObservationReady?.(null);
        }
        if (aiPlanTierSource) opts.onAiPlanTierSourceReady?.(null);
        opts.lessonProposalTurn?.cancel();
        opts.signal?.removeEventListener('abort', cancelProposal);
        queryClosed = true;
        stopIdleMcpRetries();
        opts.onWorkspaceReadinessReady?.(null);
        acceptsActiveInput = false;
        opts.onActiveInputReady?.(null);
        opts.onSideQuestionChannelReady?.(null);
        opts.onMcpControllerReady?.(null);
        opts.onMcpStatusReaderReady?.(null);
        updateThinking(false);
        claudeTurnObservations.take();
        proposalToolCallIds.clear();
        if (observeWorkspaceExit && (automationProcesses.length || automationResultReceived)) {
            opts.onAutomationContextExit?.({ foregroundDrained: automationProcesses.length > 0 && automationResultReceived && automationInputExhausted,
                backgroundDrained: automationProcesses.length > 0 && automationBackgroundTasks?.size === 0,
                providerExitedCleanly: await awaitAutomationGroups() });
        }
    }
    return undefined;
}
