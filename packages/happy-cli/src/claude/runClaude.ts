import { claudeUserPrompt } from './utils/claudeSessionFork';
import { SESSION_PROMPT_ERROR } from '@/prompt/sessionPrompt';
import { consumeAgentPlanLaunch, startAgentPlanSession } from '@/launcher/agentPlanSession';
import { AgentPlanLaunchError, agentPlanAgent } from '@/launcher/agentPlanLaunch';
import { agentPlanThreadsDir, hasClaudeAgentPlanThread, readAgentPlanThread, recordAgentPlanThreadSync } from '@/launcher/agentPlanThreads';
import { configureClaudePlanEnvironment, claudePlanResumeThread } from './agentPlanClaude';
import { readClaudeHostServers } from '@/toolPolicy/hostToolCatalog';
import { readSetupTokenResumeSelection, isMachineSetupTokenBinding, sharedMachineSetupTokenAuthority, SETUP_TOKEN_BINDING_ENV, SETUP_TOKEN_RESUME_REBOUND_ENV } from '@/daemon/sessionEnv';
import { initializeScopeReportSigner, takeScopeLaunchBootstrap } from '@/daemon/sessionWriteScopeReports';
import { takeScopeConfirmation } from '@/daemon/sessionWriteScopeConfirmation';
import { prepareSessionWriteScopeClaude } from '@/daemon/sessionWriteScopeClaude';
/** Orchestrates Claude sessions, initial prompts, MCP tools and session lifecycle. */
import { createLessonProposalTurn } from '@/utils/lessonProposalTurn';
import { reportAutomationContextExit } from '@/utils/automationContextExit';
import { createFilesystemWriteAdmission, createSubprocessWriteAdmission } from '@/utils/workspaceTurnAdmission';
import { takeWorkspaceContextControl } from '@/utils/workspaceContextControl';
import { createTurnCardSwitch } from './utils/turnCardTools';
import { randomUUID } from 'node:crypto';
import { readSetupTokenCapacityActor } from './setupTokenUserCapacity';
import { describeClaudeLaunchFailure } from './utils/launchFailureMessage';

import { ApiClient } from '@/api/api';
import { openWorkMachineSessionCredentials } from '@/daemon/workMachineCredential';
import { startsNewWorkMachineConversation } from '@/daemon/workMachineNewSession';
import { consumeInputEvidenceOption, inputEvidenceMetadata, resolveInputEvidenceOption } from '@/utils/inputEvidenceSettings';
import { logger } from '@/ui/logger';
import { loop } from '@/claude/loop';
import { AgentGoalStatus, AgentState } from '@/api/types';
import { Credentials, readSettings } from '@/persistence';
import { resolveSessionSandboxConfig } from '@/sandbox/resolveSessionSandboxConfig';
import { resolveSessionSandboxPolicyMode } from '@/sandbox/sandboxPolicy';
import { EnhancedMode, PermissionMode } from './loop';
import { MessageQueue2, type PendingAttachment, type QueueLatencyTrace } from '@/utils/MessageQueue2';
import { consumeDelegatedAttendance, delegatedAttendanceFor, describeInputSender, initialPromptAttendance, inputAttendanceFromMeta, liftsToolRefusal, acceptsDesktopInput, TurnAttendanceState } from '@/api/turnAttendance';
import { hashObject } from '@/utils/deterministicJson';
import { specialCommandResponse } from '@/claude/specialCommandResponse';
import { getEnvironmentInfo } from '@/ui/doctor';
import { configuration } from '@/configuration';
import { notifyDaemonSessionStarted, takeDaemonAppWarmTurnGrant } from '@/daemon/controlClient';
import { initialMachineMetadata } from '@/daemon/run';
import { createChangeTitleHandler, startHappyServer } from '@/claude/utils/startHappyServer';
import { linkedPullRequestToolsAllowed } from '@/claude/utils/linkedPullRequestTools';
import { startHookServer, type HookServerOptions } from '@/claude/utils/startHookServer';
import { generateHookSettingsFile, cleanupHookSettingsFile } from '@/claude/utils/generateHookSettings';
import { handOffCuaToShadowProxy, isToolPolicyEnabled } from '@/toolPolicy/claudeHook';
import { CUA_UPSTREAM_ENV_VAR } from '@/toolPolicy/cuaProxy';
import { CUA_DRIVER_SERVER, claudeCuaShadowEntry, readClaudeCuaUpstream, withoutCuaDriver } from '@/toolPolicy/cuaShadow';
import { toolPolicyAdapterEnv } from '@/toolPolicy/policyClient';
import { createToolPolicyRuntime } from '@/toolPolicy/runtime';
import { buildSkillGovernanceOptions, readSkillGovernanceConfigFromEnv } from '@/orchestrator/skillGovernance';
import { REMOTE_GRANT_TTL_MS } from '@/toolPolicy/grants';
import { registerKillSessionHandler } from './registerKillSessionHandler';
import { startOfflineReconnection, connectionState } from '@/utils/serverConnectionErrors';
import { claudeLocal } from '@/claude/claudeLocal';
import { createSessionScanner } from '@/claude/utils/sessionScanner';
import {
    CLAUDE_GOAL_ACTION_CONFIRMATIONS,
    claudeGoalActionCapabilities,
    mapClaudeGoalStatusEventToAgentGoalStatus,
    parseClaudeGoalActionParams,
    type ClaudeGoalStatusTranscriptEvent,
} from '@/claude/claudeGoalStatus';
import { Session } from './session';
import { applySandboxPermissionPolicy, resolveInitialClaudeDisallowedTools, resolveInitialClaudePermissionMode, resolveRemoteClaudeDisallowedTools, resolveRemoteClaudePermissionMode } from './utils/permissionMode';
import { ChannelPromptAcceptance, CHANNEL_ACK_DEADLINE_MS } from '@/channel/channelPromptAcceptance';
import { enqueueChannelTurn } from '@/channel/channelTurnEnqueue';
import { parseSpecialCommand } from '@/parsers/specialCommands';
import { applyAxOrchestration, removeAxSaycodeBasePrompt } from '@/orchestrator/prompts/integrate';
import { isSaycodePromptBlockEnabled, resolveMessagePromptBlocks, withoutTurnScopedBlocks, type SaycodePromptBlockOverrides } from '@/prompt/promptProvenance';
import { persistExplicitStep } from '@/orchestrator/state/persistExplicitStep';
import { appendTitleInstruction } from '@/utils/titlePrompt';
import { createOffTurnTitleJob, titleCoveredForTurn } from '@/utils/offTurnTitle';
import { createClaudeTitleBridge } from './claudeOffTurnTitle';
import { registerAxRpcHandlers } from '@/orchestrator/registerAxRpcHandlers';
import {
    fetchAplusMcpConfigSnapshot,
    fetchAplusMcpServersResult,
    mcpConfigFailureStatuses,
    withoutRecoveredConfigFailure,
    readExpectedConnectors,
    resolveMcpFloorServerNames,
} from '@/aplus/fetchAplusMcpServers';
import {
    CALLER_GRANT_EXPIRED_NOTICE,
    onMcpCallerGrantExpired,
    refreshMcpCallerGrantIfExpiring,
    replaceMcpCallerGrant,
    startMcpCallerGrantRefreshTimer,
} from '@/aplus/refreshMcpCallerGrant';
import { mergeAplusMcpServers } from '@/aplus/mergeAplusMcpServers';
import { encodeBase64 } from '@/api/encryption';
import type { Session as ApiSession, UserMessage } from '@/api/types';
import { getProjectPath } from './utils/path';
import { claudeCheckSession } from './utils/claudeCheckSession';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { projectPath } from '@/projectPath';
import { RawJSONLinesSchema, type RawJSONLines } from './types';
import { installBroadKillShims } from '@/utils/broadKillShims';
import { installHappyCommandShim } from '@/utils/happyCommandShim';
import { consumeReconnectFreshLaunch, consumeReconnectSessionEnvironment } from '@/daemon/reconnectSessionEnv';
import {
    assertClaudeConfirmedDeliveryPossible,
    deliverPreparedClaudeSessionStart,
    prepareClaudeInitialPrompt,
} from './initialPrompt';
import { mergeReconnectSessionMetadata } from '@/utils/reconnectSessionMetadata';
import { createSessionMetadata } from '@/utils/createSessionMetadata';
import { BASH_PREFIX_MATCHER_CAPABILITY } from './utils/bashPrefixMatcher';
import { takeSessionSourceFromEnv } from '@/utils/sessionSource';
import { consumeAutomationRunOnce } from '@/utils/automationRunOnce';
import { createManagedFollowUpHandler } from '@/managed/managedFollowUp';
import { consumeOutputFormatSeed } from './structuredOutput';
import { APP_PROFILE_ENV, consumeAppProfileSeed } from './appProfile';
import { startStudioKeepAlive } from '@/aplus/studioKeepAlive';
import { consumeAppWarmSeed, installAppWarmTurnGrant, takeAppWarmLaunchCapability } from './appWarm';
import { claudeLaunchMcpServers, consumeLaunchMcpServersSeed, launchMcpServersBeside, readClaudeMcpServerNames } from '@/aplus/launchMcpServers';
import { consumePendingInitialAppendSystemPrompt, consumePendingInitialEffort, consumePendingInitialModel, consumePendingInitialSaycodePromptBlocks, consumePendingInitialSaycodeSystemPromptEnabled, defaultClaudeModelForRuntime, normalizeClaudeModelForRuntime, resolveClaudeModelForRuntime, resolveInitialPromptPermissionMode } from '@/utils/initialPrompt';
import {
    createSessionModelPinPublisher,
    publishedSessionModelPin,
    type SessionModelPin,
} from '@/utils/sessionModelPin';
import { createSessionPermissionModePublisher, publishedSessionPermissionMode } from '@/utils/sessionPermissionMode';
import { createEnvelope, isAutomationExecutionSessionId } from '@slopus/happy-wire';
import {
    rewindUserText,
    splitTurnOnlyPromptBlocks,
    resolveInitialSaycodeAppendSystemPrompt,
    resolveSaycodeAppendSystemPromptForMessage,
} from '@/prompt/promptProvenance';
import { createDeferredContinuationContextConsumer } from '@/utils/deferredContinuationContext';
import { createCheckpointSessionComposition } from '@/checkpoint/checkpointSessionComposition';
import { createCheckpointEventPublisher } from '@/checkpoint/checkpointEventPublisher';
import { requireAccountToken, type ManagedStartup } from '@/managed/managedStartup';
import { clearInheritedSessionLineage } from '@/utils/childEnv';
import { applyManagedGatewayEnvironment, applyManagedInitialPrompt, assertManagedWorkingDirectory, requireAccountMachineId, stripAgentModelArguments, stripProviderCredentialOverrides } from '@/managed/managedStartup';
import {
    buildLocalAutoBootstrapDecision,
    buildManualAppliedDecision,
    isRoutingProtect,
    createDifficultyRoutingUnknownEvent,
    reconcileDecisionWithAppliedSettings,
    resolveDifficultyRouting,
} from '@/difficultyRoutingRuntime';
import { DifficultyRoutingCommitter } from '@/difficultyRoutingCommit';
import { createSerialAsyncHandler } from '@/codex/utils/serialAsyncHandler';
import { isDelegatedDifficultyRoutingMessage } from '@/difficultyRouting';
import { createLazyLessonSessionHost, lessonStateRoot } from '@/memory/lessonSessionHost';
import { readLessonOwner } from '@/memory/lessonOwnerMarker';
import type { StandaloneLaunchBootstrap } from '@/daemon/standaloneLaunchProtocol';
import { SessionLaunchControl } from '@/sessionDrain/sessionLaunchControl';
import { RuntimeProducerGate } from '@/sessionDrain/runtimeProducerGate';
import { ClaudeStandaloneDrain } from './claudeStandaloneDrain';
import { createClaudeDrainProvider } from './claudeDrainProvider';
import { createSessionOrgRequirementsGate } from '@/orgRequirements/sessionGate';
import { createClaudeMcpCallCheck } from '@/integrationPolicy/claudeFilter';
import { hostMcpEntryAllowed } from '@/integrationPolicy/identity';
import { currentIntegrationRule, isSaycodeMcpServer, noteLaunchMcpServers } from '@/integrationPolicy/rule';
import { inputControlRefusal } from '@/inputControl/rule';
import { orgRequirementsDirectory } from '@/orgRequirements/store';
import { createClaudeOrgRequirements, orgTitleModel, stripModelSelectionEnv, type OrgModelRequest } from './claudeOrgRequirements';
import { messageModelOrigin } from '@/orgRequirements/resolve';
import { assertRemoteOnlyForOrgEndpoint, orgEndpointContinuationRefusal, orgEndpointLocalModeRefusal } from './utils/orgEndpointLocalMode';
import { CLAUDE_TERMINAL_REMOTE_NOTICE, nodePtySpawner, recordTerminalAttachRefused, startClaudePtyHost, terminalAttachRefusalFor } from './terminalAttach/ptyHost';
import { TERMINAL_ATTACH_ENV } from '@/daemon/terminalAttachSpawn';
import { claudeFindLastSession } from './utils/claudeFindLastSession';

/**
 * How long a confirmed initial prompt waits for its acknowledgement before the
 * launch is refused. Long enough to ride a slow flush, short enough that a run
 * does not hang on a server that will not answer.
 */
const INITIAL_PROMPT_ACK_TIMEOUT_MS = 30_000;

/** JavaScript runtime to use for spawning Claude Code */
export type JsRuntime = 'node' | 'bun'

export interface StartOptions {
    model?: string
    permissionMode?: PermissionMode
    startingMode?: 'local' | 'remote'
    shouldStartDaemon?: boolean
    claudeEnvVars?: Record<string, string>
    claudeArgs?: string[]
    startedBy?: 'daemon' | 'terminal'
    noSandbox?: boolean
    /** JavaScript runtime to use for spawning Claude Code (default: 'node') */
    jsRuntime?: JsRuntime
    /** A Windows standalone launch the daemon drains on app quit (W0-5c). */
    standaloneLaunch?: StandaloneLaunchBootstrap
}

const DEFAULT_CLAUDE_PERMISSION_MODE: PermissionMode = 'yolo';
const DEFAULT_CLAUDE_MODEL = 'opus';
const DEFAULT_CLAUDE_EFFORT: 'low' | 'medium' | 'high' | 'xhigh' | 'max' = 'medium';
const VALID_CLAUDE_EFFORTS: ReadonlySet<string> = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
type ClaudeGoalCommand = NonNullable<ReturnType<typeof parseClaudeGoalActionParams>>;
type PendingClaudeGoalAction = {
    command: ClaudeGoalCommand;
    resolve: (value: { ok: true }) => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
};
type ClaimedUserMessage = {
    inputEpoch: number;
    message: UserMessage;
    attachmentsPromise: Promise<PendingAttachment[]>;
};

function safeUserMessageDebugPayload(message: UserMessage): UserMessage | Record<string, unknown> {
    if (!hasDifficultyRoutingSensitiveMeta(message)) return message;
    return {
        role: 'user',
        localKey: message.localKey,
        content: {
            type: 'text',
            textLength: message.content.text.length,
        },
        meta: {
            sentFrom: message.meta?.sentFrom,
            permissionMode: message.meta?.permissionMode,
            modelSource: message.meta?.modelSource,
            hasModel: Object.prototype.hasOwnProperty.call(message.meta ?? {}, 'model'),
            hasEffort: Object.prototype.hasOwnProperty.call(message.meta ?? {}, 'effort'),
            hasDifficultyRoutingIntent: Boolean(message.meta?.difficultyRoutingIntent),
            hasDifficultyRoutingAuthorization: Boolean(message.meta?.difficultyRoutingAuthorization),
            hasDifficultyRoutingPrompt: Boolean(message.meta?.difficultyRoutingPrompt),
            difficultyRoutingPromptLength: typeof message.meta?.difficultyRoutingPrompt === 'string'
                ? message.meta.difficultyRoutingPrompt.length
                : undefined,
        },
    };
}

function hasDifficultyRoutingSensitiveMeta(message: Pick<UserMessage, 'meta'>): boolean {
    if (!message.meta) return false;
    return Object.prototype.hasOwnProperty.call(message.meta, 'difficultyRoutingAuthorization')
        || Object.prototype.hasOwnProperty.call(message.meta, 'difficultyRoutingIntent')
        || Object.prototype.hasOwnProperty.call(message.meta, 'difficultyRoutingPrompt');
}

/** What the member's own apps call themselves; Desktop and the web app name no sender. */
const MEMBER_APPS: ReadonlySet<string | undefined> = new Set([undefined, 'web', 'ios', 'android', 'mac']);

/**
 * What a message says about this PC's own Claude login (EnhancedMode.personalClaude). Only one the member's app sent can allow it,
 * which includes what the member typed while the server was out of reach and this daemon handed over. Whatever else writes into the
 * conversation (an automation, the daemon itself, another agent) leaves it open. An agent's prompt may name no sender either, but
 * carries the check of its target (hubPrompt) or whether anyone attends its parent.
 */
function personalClaudeUse(meta: UserMessage['meta']): EnhancedMode['personalClaude'] {
    if (meta?.personalClaudeBlocked) return 'blocked';
    if (meta?.hubPrompt !== undefined || meta?.delegatedAttendance) return undefined;
    const fromMember = meta?.sentFrom === 'daemon' ? meta.source === 'byos-offline' : MEMBER_APPS.has(meta?.sentFrom);
    return fromMember ? 'allowed' : undefined;
}

/**
 * Who this run acts for.
 *
 * A managed run has no account: it was handed a session and a bearer scoped to
 * it. Spelling that as a union rather than a `Credentials` with empty fields
 * keeps account-only work — MCP caller grants, the aplus config fetch — from
 * compiling against a principal that cannot serve it.
 */
export type RunnerPrincipal =
    | { kind: 'account'; credentials: Credentials }
    | { kind: 'managed'; startup: ManagedStartup };

export async function runClaude(principal: RunnerPrincipal, options: StartOptions = {}): Promise<void> {
    // Desktop extension MCP servers for this launch (aplus/launchMcpServers.ts): first, before anything copies
    // the environment or starts a subprocess; usually the CLI bootstrap already took them into memory.
    const launchMcpServers = consumeLaunchMcpServersSeed(process.env);
    noteLaunchMcpServers(launchMcpServers);
    const inputEvidenceOption = consumeInputEvidenceOption(process.env);
    await initializeScopeReportSigner();
    const scopeLaunch = takeScopeLaunchBootstrap();
    const scopeConfirmation = takeScopeConfirmation();
    const standaloneLaunch = options.standaloneLaunch ?? scopeLaunch;
    if (scopeLaunch && options.startingMode !== 'remote') throw new Error('Scope approval supports Claude remote mode only');
    const managedStartup = principal.kind === 'managed' ? principal.startup : null;
    const accountToken = principal.kind === 'account' ? principal.credentials.token : null;
    if (principal.kind === 'managed') {
        const envelope = principal.startup.envelope;
        // The real working directory, not the displayed one: the agent reads
        // and writes relative to this.
        assertManagedWorkingDirectory(process.cwd());
        // Before the reconnect environment is read, which happens within a few
        // lines and would otherwise resume a session this run has nothing to
        // do with — dropping its prompt on the way.
        clearInheritedSessionLineage(process.env);
        // The approved gateway is the only route to a provider, and the
        // capability the only credential this run may spend.
        applyManagedGatewayEnvironment(process.env, envelope);
        // The verified envelope is the authority for this run. Anything the
        // caller put on the command line describes a different run: the model
        // and effort were priced and approved upstream, and the prompt is the
        // one the run was created for. Overriding either here would bill one
        // model while running another, or answer a prompt nobody asked.
        options = {
            ...options,
            model: envelope.model,
            claudeArgs: stripAgentModelArguments(options.claudeArgs),
            // Written into `process.env` after this point, so they would
            // otherwise replace the gateway that was just set.
            claudeEnvVars: stripProviderCredentialOverrides(options.claudeEnvVars),
        };
        applyManagedInitialPrompt(process.env, envelope);
    }
    logger.debug(`[CLAUDE] ===== CLAUDE MODE STARTING =====`);
    logger.debug(`[CLAUDE] This is the Claude agent, NOT Gemini`);

    // Shield killall/pkill against broad kills before anything is spawned —
    // everything this session launches inherits the shimmed PATH.
    installBroadKillShims();
    // The prompt's `happy agent` must reach this CLI however the daemon was launched.
    installHappyCommandShim();
    // Authenticated before any API client or server session exists: a launch the
    // daemon did not reserve must not create one.
    if (standaloneLaunch && (managedStartup || options.startedBy !== 'daemon')) {
        throw new Error('Standalone launch requires a daemon-started account session');
    }
    const workspaceControl = takeWorkspaceContextControl();
    if (workspaceControl && (standaloneLaunch || managedStartup || options.startedBy !== 'daemon' || options.startingMode !== 'remote')) {
        workspaceControl.close(); throw new Error('WORKSPACE_CONTROL_UNAVAILABLE');
    }
    const launchControl = standaloneLaunch ? await SessionLaunchControl.connect(standaloneLaunch) : undefined;
    const automationRunOnceRequested = consumeAutomationRunOnce(process.env);
    const deferredContinuation = createDeferredContinuationContextConsumer(process.env);

    const planLaunch = consumeAgentPlanLaunch(process.env);
    if (planLaunch && agentPlanAgent(planLaunch.descriptor.model) !== 'claude') throw new AgentPlanLaunchError('agent_plan_managed_conflict');
    const planThreadsDir = planLaunch?.threadsDir ?? agentPlanThreadsDir(configuration.happyHomeDir);
    const planMarkerDirs = [...new Set([planThreadsDir, agentPlanThreadsDir(configuration.happyHomeDir)])];
    const readPlanMarker = (id: string) => {
        for (const dir of planMarkerDirs) {
            const marker = readAgentPlanThread(dir, id);
            if (marker) return marker;
        }
        return null;
    };
    const planResumeId = claudePlanResumeThread(options.claudeArgs, () => claudeFindLastSession(process.cwd()), () => !!planLaunch || planMarkerDirs.some(hasClaudeAgentPlanThread));
    let planParent = planResumeId ? readPlanMarker(planResumeId) : null;
    if (planParent && !planLaunch) throw new AgentPlanLaunchError('agent_plan_resume_requires_grant');
    if (planLaunch && (options.startingMode ?? 'local') !== 'remote') throw new AgentPlanLaunchError('agent_plan_managed_conflict', 'plan requires remote mode');
    // Saycode Desktop specs/terminal-native-agent: a session the Desktop started for `scode` runs the native screen in a
    // terminal it lends to `scode` — unless a policy keeps the conversation in remote mode, which `scode` is then told.
    const terminalAttachRefusal = process.env[TERMINAL_ATTACH_ENV] === '1' && options.startedBy === 'daemon'
        ? terminalAttachRefusalFor({
            orgEndpoint: !!orgEndpointLocalModeRefusal(process.env),
            agentPlan: !!planLaunch,
            // Workspace control (automation context isolation) is no reason to stay remote: the terminal's screen holds
            // the workspace for the person, so an automation's drain waits, and its end is the exit evidence (local launcher).
            remoteOnly: !!scopeLaunch || !!managedStartup || !!standaloneLaunch || automationRunOnceRequested,
        })
        : undefined;
    const terminalAttachLocal = terminalAttachRefusal === null;
    if (terminalAttachLocal) options = { ...options, startingMode: 'local' };
    const workingDirectory = process.cwd();
    const sessionTag = randomUUID();

    // Log environment info at startup
    logger.debugLargeJson('[START] Happy process started', getEnvironmentInfo());
    logger.debug(`[START] Options: startedBy=${options.startedBy}, startingMode=${options.startingMode}`);

    // Validate daemon spawn requirements - fail fast on invalid config
    if (options.startedBy === 'daemon' && options.startingMode === 'local' && !terminalAttachLocal) {
        throw new Error('Daemon-spawned sessions cannot use local/interactive mode. Use --happy-starting-mode remote or spawn sessions directly from terminal.');
    }

    // An organization LLM endpoint session cannot be handed to the terminal's Claude (aplus specs/org-llm-endpoints r3),
    // nor its conversation continued by a launch that is not that session.
    assertRemoteOnlyForOrgEndpoint(process.env, options.startingMode ?? 'local');
    const continuationRefusal = orgEndpointContinuationRefusal({
        env: process.env, claudeArgs: options.claudeArgs, projectDir: getProjectPath(workingDirectory),
        lastConversation: () => claudeFindLastSession(workingDirectory),
    });
    if (continuationRefusal) throw new Error(continuationRefusal);

    // Set backend for offline warnings (before any API calls)
    connectionState.setBackend('Claude');

    // Create session service
    // A managed client cannot create a session, register a machine, or reach
    // the account push endpoints — the refusals live in the client itself
    // rather than in every caller.
    const reconnectSession = consumeReconnectSessionEnvironment(process.env);
    const reconnectSessionId = reconnectSession?.id;
    const workMachine = principal.kind === 'account' && await openWorkMachineSessionCredentials(
        configuration.happyHomeDir, configuration.serverUrl, reconnectSessionId,
    );
    const api = workMachine ? ApiClient.workMachineSession(workMachine) : principal.kind === 'managed'
        ? ApiClient.managed(principal.startup.attachment)
        : await ApiClient.create(principal.credentials);

    // Create a new session
    let state: AgentState = {};

    // Get machine ID from settings (should already be set up)
    const settings = await readSettings();
    let machineId = settings?.machineId
    // 머신 정책(root 소유 파일)이 격리를 필수로 선언하면 아래 판정은 비격리로
    // 물러나지 않고 던진다. settings.json 은 세션별 staged 홈 상대라 정책 소스가
    // 될 수 없다 — sandboxPolicy.ts 의 주석 참조.
    const sandboxPolicyMode = resolveSessionSandboxPolicyMode(process.env);
    // Registration and advertisement follow the same decision (specs/linked-pull-requests R2-3).
    const linkedPullRequestTools = linkedPullRequestToolsAllowed(process.env);
    const sandboxConfig = resolveSessionSandboxConfig({
        noSandbox: Boolean(options.noSandbox),
        env: process.env,
        settings,
        policyMode: sandboxPolicyMode,
    });
    const sandboxEnabled = Boolean(sandboxConfig?.enabled);
    const requestedPermissionMode = resolveInitialClaudePermissionMode(
        options.permissionMode ?? DEFAULT_CLAUDE_PERMISSION_MODE,
        options.claudeArgs,
    );
    const initialPermissionMode = applySandboxPermissionPolicy(requestedPermissionMode, sandboxEnabled);
    const initialDisallowedTools = resolveInitialClaudeDisallowedTools(requestedPermissionMode);
    const dangerouslySkipPermissions =
        initialPermissionMode === 'bypassPermissions' ||
        initialPermissionMode === 'yolo' ||
        sandboxEnabled ||
        Boolean(options.claudeArgs?.includes('--dangerously-skip-permissions'));
    // A managed child has no local account home and therefore no machine id in
    // settings — it was never registered as a machine and does not need to be.
    // Requiring one would refuse to start the very runs this branch exists for.
    if (!machineId && !managedStartup) {
        console.error(`[START] No machine ID found in settings, which is unexpected since authAndSetupMachineIfNeeded should have created it. Please report this issue on https://github.com/slopus/happy-cli/issues`);
        process.exit(1);
    }
    logger.debug(`Using machineId: ${machineId}`);

    // Create machine if it doesn't exist. A managed child has no machine of
    // its own: the runtime it runs inside is the registered thing.
    if (!managedStartup && !workMachine) {
        await api.getOrCreateMachine({
            machineId: requireAccountMachineId(machineId),
            metadata: initialMachineMetadata
        });
    }
    logger.debug(`[timing] child machine-ready uptime=${Math.round(process.uptime() * 1000)}ms`);

    // Lineage from the daemon's spawn RPC (set by app-side fork / duplicate).
    const forkedFromSessionId = process.env.HAPPY_FORKED_FROM_SESSION_ID;
    const forkedFromMessageId = process.env.HAPPY_FORKED_FROM_MESSAGE_ID;
    // Requester identity from the daemon's spawn RPC (specs/session-created-by).
    const createdByAccountId = process.env.HAPPY_CREATED_BY_ACCOUNT_ID;
    const createdByDisplayName = process.env.HAPPY_CREATED_BY_DISPLAY_NAME;
    // Who asked for this session (aplus-dev-studio specs/session-source-metadata); read once and removed.
    const source = takeSessionSourceFromEnv();

    const { metadata: freshMetadata } = createSessionMetadata({
        flavor: 'claude',
        // A managed run has no machine of its own, and this locally built
        // document is discarded for it: the session metadata comes from the
        // server, opened with the key this process was handed.
        machineId: machineId ?? '',
        startedBy: options.startedBy,
        sandbox: sandboxConfig,
        dangerouslySkipPermissions,
        parentSessionId: forkedFromSessionId,
        forkedFromMessageId,
        createdBy: createdByAccountId ? { accountId: createdByAccountId, displayName: createdByDisplayName } : undefined,
        source,
        approvalLifecycle: true,
        sessionPrompt: true,
        permissionGrants: BASH_PREFIX_MATCHER_CAPABILITY,
        linkedPullRequestTools,
    });

    // Resume-in-place must use the latest server document as its metadata
    // base. A fresh local document paired with the latest server version can
    // otherwise pass CAS while deleting the existing summary/title.
    for (const id of [process.env.HAPPY_FORK_CLAUDE_SESSION_ID, reconnectSession?.metadata?.claudeSessionId]) {
        if (!id) continue;
        const marker = readPlanMarker(id);
        if (marker && !planLaunch) throw new AgentPlanLaunchError('agent_plan_resume_requires_grant');
        if (marker) {
            if (planParent && marker.grantId !== planParent.grantId) throw new AgentPlanLaunchError('agent_plan_managed_conflict');
            planParent = marker;
        }
    }
    const inputEvidenceEnabled = resolveInputEvidenceOption(inputEvidenceOption, reconnectSession?.metadata);
    const metadata = inputEvidenceMetadata(mergeReconnectSessionMetadata(reconnectSession?.metadata, freshMetadata), inputEvidenceEnabled);
    const allowAutomationReconnectPrompt = process.env.HAPPY_AUTOMATION_RESUME_PROMPT === '1';
    delete process.env.HAPPY_AUTOMATION_RESUME_PROMPT;
    const freshLaunch = consumeReconnectFreshLaunch(process.env);
    // aplus-dev-studio specs/agent-app-session-prewarm — before the prompt, which a warm session has none of.
    // The profile seed itself is parsed (and a malformed one refused) further down.
    const appWarm = consumeAppWarmSeed(process.env, process.env[APP_PROFILE_ENV]);
    const appWarmLaunchToken = await takeAppWarmLaunchCapability(process.env, appWarm !== null);
    const preparedInitialPrompt = prepareClaudeInitialPrompt({
        env: process.env,
        reconnectSessionId,
        automationRunOnceRequested,
        allowAutomationReconnectPrompt,
        freshLaunch,
        appWarm: appWarm !== null,
    });
    const exitAfterFirstTurn = preparedInitialPrompt.exitAfterFirstTurn;

    if (workMachine) {
        const nativeId = reconnectSession?.metadata?.claudeSessionId;
        // A conversation the daemon just created has no transcript yet; every other one resumes its own.
        if (!startsNewWorkMachineConversation(freshLaunch, nativeId) && (!nativeId || !/^[a-f0-9-]{36}$/i.test(nativeId)
            || !claudeCheckSession(nativeId, workingDirectory, options.claudeEnvVars?.CLAUDE_CONFIG_DIR))) {
            throw new Error('WORK_MACHINE_CLAUDE_TRANSCRIPT_UNAVAILABLE');
        }
        // Without a prompt to run now, the first turn asks for its own permit (ApiSessionClient).
        await api.permitWorkMachineSessionExecution(preparedInitialPrompt.prompt === null ? { start: true } : {});
    }

    let response: ApiSession | null;
    if (managedStartup) {
        // Already looked up, already proven to belong to the key this process
        // was given, and already placed on the runtime's own project root —
        // settled before anything can register handlers against the path.
        response = managedStartup.attachment.session;
    } else if (reconnectSession) {
        logger.debug(`[START] Reconnecting to existing session ${reconnectSessionId}`);
        response = {
            ...reconnectSession,
            metadata,
            agentState: state,
        };
    } else {
        response = await api.getOrCreateSession({
            tag: sessionTag, metadata, state,
            ...(preparedInitialPrompt.exitAfterFirstTurn ? { retryGatewayErrors: true } : {}),
        });
    }

    // A launch that requires confirmed delivery has nothing to confirm against
    // without a server session, and the offline branch below never reaches the
    // prepared-start helper that would otherwise catch it.
    assertClaudeConfirmedDeliveryPossible({
        prepared: preparedInitialPrompt,
        serverAvailable: response !== null,
    });

    // Handle server unreachable case - run Claude locally with hot reconnection
    // Note: connectionState.notifyOffline() was already called by api.ts with error details
    if (!response) {
        if (planLaunch) throw new AgentPlanLaunchError('agent_plan_session_unavailable');
        // The drain proves storage on the server; an offline local run cannot.
        if (launchControl) throw new Error('Standalone launch requires an online session');
        if (sandboxConfig?.checkpointProtection) {
            throw new Error('checkpoint protection requires an authoritative server session');
        }
        if (automationRunOnceRequested) {
            throw new Error('Claude automation cannot start while the Happy server is unavailable');
        }
        let offlineSessionId: string | null = null;

        const reconnection = startOfflineReconnection({
            serverUrl: configuration.serverUrl,
            onReconnected: async () => {
                const resp = await api.getOrCreateSession({ tag: randomUUID(), metadata, state });
                if (!resp) throw new Error('Server unavailable');
                const session = api.sessionSyncClient(resp);
                let latestClaudeGoalStatus: AgentGoalStatus | null = null;
                const observedClaudeGoalRevisions = new Set<string>();
                const goalCommandSupported = () => {
                    const slashCommands = session.getMetadata()?.slashCommands ?? [];
                    return slashCommands.includes('goal') || slashCommands.includes('/goal');
                };
                const currentClaudeSessionId = () => session.getMetadata()?.claudeSessionId ?? null;
                const updateClaudeGoalState = (event: ClaudeGoalStatusTranscriptEvent) => {
                    if (observedClaudeGoalRevisions.has(event.sourceRevision)) {
                        return;
                    }
                    const capabilities = claudeGoalActionCapabilities({
                        goalCommandSupported: goalCommandSupported(),
                        observedGoalStatus: true,
                        confirmedActions: CLAUDE_GOAL_ACTION_CONFIRMATIONS,
                    });
                    const goalStatus = mapClaudeGoalStatusEventToAgentGoalStatus(
                        event,
                        currentClaudeSessionId(),
                        capabilities ? { capabilities } : undefined,
                    );
                    if (!goalStatus) {
                        return;
                    }
                    observedClaudeGoalRevisions.add(event.sourceRevision);
                    latestClaudeGoalStatus = goalStatus;
                    session.updateAgentState((current) => ({
                        ...current,
                        agentGoalStatus: latestClaudeGoalStatus ?? goalStatus,
                    }));
                };
                const scanner = await createSessionScanner({
                    sessionId: null,
                    workingDirectory,
                    onMessage: (msg) => {
                        void session.sendClaudeSessionMessageFromLocalTranscript(msg);
                    },
                    onTranscriptEvent: updateClaudeGoalState,
                });
                if (offlineSessionId) scanner.onNewSession(offlineSessionId);
                return { session, scanner };
            },
            onNotify: console.log,
            onCleanup: () => {
                // Scanner cleanup handled automatically when process exits
            }
        });

        try {
            await claudeLocal({
                path: workingDirectory,
                sessionId: null,
                onSessionFound: (id) => { offlineSessionId = id; },
                onThinkingChange: () => {},
                abort: new AbortController().signal,
                claudeEnvVars: options.claudeEnvVars,
                claudeArgs: options.claudeArgs,
                mcpServers: {},
                allowedTools: [],
                sandboxConfig,
                sandboxPolicyMode,
            });
        } finally {
            reconnection.cancel();
        }
        process.exit(0);
    }

    logger.debug(`Session created: ${response.id}`);
    /*
     * Stage markers, for a managed run only.
     *
     * A managed provider is launched with its stdio ignored, so a throw
     * anywhere between here and the first server the session talks to leaves
     * **no trace at all** — the daemon reports a webhook timeout sixty seconds
     * later and the reason dies with the process.
     *
     * Closed codes, never the error. The point is to name which step was
     * reached, and an error's text on this path can carry a path or a token.
     */
    const stage = (code: string) => {
        if (managedStartup) logger.debug(`[managed] startup-stage ${code}`);
    };
    const planSession = planLaunch ? await startAgentPlanSession({ launch: planLaunch, sessionId: response.id, env: process.env, expectedParentGrantId: planParent?.grantId }) : null;
    if (planLaunch && planSession) {
        configureClaudePlanEnvironment(process.env, planLaunch.descriptor, planSession.proxyBaseUrl, planSession.clientKey);
        process.once('exit', () => { void planSession.close(); });
    }
    stage('session-created');
    if (sandboxConfig?.checkpointProtection && (options.startingMode ?? 'local') !== 'remote') {
        throw new Error('checkpoint protection supports Claude remote mode only');
    }
    const checkpointEvents = sandboxConfig?.checkpointProtection
        ? createCheckpointEventPublisher({
            // A protected conversation posts with its own session credential; the server refuses the account token there.
            token: api.workMachineMcpProof()?.token ?? requireAccountToken(accountToken),
            sessionId: response.id,
            encryption: {
                encryptionKey: response.encryptionKey,
                encryptionVariant: response.encryptionVariant,
            },
        })
        : undefined;
    stage('checkpoint-events');
    const checkpointComposition = await createCheckpointSessionComposition({
        provider: 'claude-remote',
        platform: process.platform,
        projectPath: workingDirectory,
        sessionId: response.id,
        sandboxConfig,
        sandboxPolicyMode,
        env: process.env,
        checkpointEvents,
    });

    // SDK metadata (tools, slash commands) is now extracted from the
    // system.init message in claudeRemote.ts via onSDKMetadata callback

    stage('checkpoint-composition');
    // Created with the message queue below; MCP tools admitted before then are refused by the gate itself.
    let runtimeGate: RuntimeProducerGate | undefined;
    const automationExecution = isAutomationExecutionSessionId(response.id);
    const filesystemAdmission = workspaceControl ? createFilesystemWriteAdmission({ home: configuration.happyHomeDir }) : undefined;
    const subprocessAdmission = workspaceControl ? createSubprocessWriteAdmission({ home: configuration.happyHomeDir }) : undefined;
    const admitSubprocess = subprocessAdmission ? (roots: readonly string[]) => runtimeGate
        ? runtimeGate.admit(() => subprocessAdmission(roots), 'writer')
        : Promise.reject(new Error('Runtime input is not open')) : undefined;
    // Internal executions have no interactive file editor. Legacy RPC paths follow symlinks and
    // cannot inherit the native actor's narrower workspace authority.
    const withFilesystemMutation = automationExecution ? <T,>(_operation: () => Promise<T>): Promise<T> =>
        Promise.reject(new Error('AUTOMATION_FILESYSTEM_RPC_UNSUPPORTED'))
        : workspaceControl ? <T,>(operation: () => Promise<T>): Promise<T> => runtimeGate
        ? runtimeGate.admit(() => filesystemAdmission ? filesystemAdmission(operation) : operation(), 'writer')
        : Promise.reject(new Error('Runtime input is not open')) : undefined;
    // Create realtime session
    const session = launchControl || workspaceControl || automationExecution ? api.sessionSyncClient(response, {
        trackShutdownStorage: true, ...(withFilesystemMutation ? { withFilesystemMutation } : {}),
        ...(admitSubprocess ? { admitSubprocess } : {}),
    }) : api.sessionSyncClient(response);
    // Persist the running process's matcher even when attaching to existing metadata.
    session.updateMetadata((meta) => ({ ...meta, runtimeCapabilities: {
        ...meta.runtimeCapabilities, permissionGrants: BASH_PREFIX_MATCHER_CAPABILITY,
    } }));
    stage('session-client');
    let standaloneDrain: ClaudeStandaloneDrain | undefined;
    /**
     * Owns the routing floor across accept → engine-apply. Accepting a turn only
     * records a pending decision; the floor and the failure counters move when
     * the remote launcher hands the batch's mode to the SDK.
     */
    const difficultyRoutingCommitter = new DifficultyRoutingCommitter(
        session.getMetadata()?.difficultyRoutingState,
        {
            agent: 'claude',
            persist: (state) => session.updateMetadata((current) => ({
                ...current,
                difficultyRoutingState: state,
            })),
            emit: (envelope) => session.sendSessionProtocolMessage(envelope),
        },
    );

    // On reconnect, un-archive the session and skip replaying old messages.
    if (reconnectSessionId) {
        session.suppressNextArchiveSignal();
        session.skipExistingMessages(response.seq);
        if (allowAutomationReconnectPrompt) {
            session.capRuntimeProcessedSeq(response.seq);
        }
        session.updateMetadata((meta) => inputEvidenceMetadata(mergeReconnectSessionMetadata(meta, freshMetadata), inputEvidenceEnabled));
    }

    // Fork backfill: when this Happy session was just spawned as a fork
    // of another (HAPPY_FORK_CLAUDE_SESSION_ID is set by the daemon at
    // spawn time), the fresh server-side message log is empty but the
    // copied Claude JSONL on disk has the full prior conversation. The
    // SDK with `resume:` reads that JSONL silently — it never re-emits
    // historical messages back to the Happy client — so without an
    // explicit backfill the user lands in an empty chat.
    //
    // Read the JSONL once before any SDK invocation and push every line
    // through sendClaudeSessionMessage so the protocol mapper produces
    // proper user/agent envelopes. SDK messages from later turns then
    // continue from the same mapper state.
    //
    // Skipped on reconnect (HAPPY_RECONNECT_*) — that path reattaches
    // to the existing Happy session, where the server already has every
    // message it needs.
    const forkClaudeSessionId = process.env.HAPPY_FORK_CLAUDE_SESSION_ID;
    if (!reconnectSessionId && forkClaudeSessionId) {
        const jsonlPath = join(getProjectPath(workingDirectory), `${forkClaudeSessionId}.jsonl`);
        try {
            const file = await readFile(jsonlPath, 'utf-8');
            const lines = file.split('\n');
            let backfilled = 0;
            for (const line of lines) {
                if (line.trim().length === 0) continue;
                let parsed: unknown;
                try { parsed = JSON.parse(line); } catch { continue; }
                const result = RawJSONLinesSchema.safeParse(parsed);
                if (!result.success) continue;
                await session.sendClaudeSessionMessageFromLocalTranscript(result.data as RawJSONLines, { historical: true });
                backfilled += 1;
            }
            // Only a later user line closes the mapper's turn, so a transcript that ends on the
            // assistant's answer would leave the fork showing "responding" with nothing running.
            session.closeClaudeSessionTurn('completed');
            logger.debug(`[FORK BACKFILL] Replayed ${backfilled} historical messages from ${jsonlPath}`);
            // Bind the new Happy session to the forked Claude UUID up
            // front so the metadata is consistent the moment the app
            // opens this session — even before the SDK's hook callback
            // fires.
            session.updateMetadata((meta) => ({ ...meta, claudeSessionId: forkClaudeSessionId }));
        } catch (error) {
            logger.debug(`[FORK BACKFILL] Failed to read ${jsonlPath}:`, error);
        }
    }

    // Ring buffer of user prompts that just arrived from the app via the
    // legacy `sentFrom: 'web'` channel. The remote-mode session scanner
    // (started below) walks the on-disk Claude JSONL looking for prompts
    // that landed in the file but never reached the server — i.e. the
    // ones the user typed in a `claude --resume <id>` terminal sitting
    // alongside this Happy session. App-sent prompts also land in the
    // JSONL once the SDK writes them, so we'd double-forward them
    // without this dedupe. Match by content within a short time window;
    // entries older than 5 minutes roll off so unrelated future prompts
    // with identical text still get through from the terminal side.
    const recentAppPromptsMaxAgeMs = 5 * 60 * 1000;
    const recentAppPrompts: Array<{ text: string; addedAt: number }> = [];
    const recordAppPrompt = (text: string) => {
        const now = Date.now();
        recentAppPrompts.push({ text, addedAt: now });
        const cutoff = now - recentAppPromptsMaxAgeMs;
        while (recentAppPrompts.length > 0 && recentAppPrompts[0].addedAt < cutoff) {
            recentAppPrompts.shift();
        }
    };
    const consumeAppPrompt = (text: string): boolean => {
        const cutoff = Date.now() - recentAppPromptsMaxAgeMs;
        for (let i = 0; i < recentAppPrompts.length; i++) {
            const entry = recentAppPrompts[i];
            if (entry.addedAt < cutoff) continue;
            // claudeRemote may prepend recalled lessons or the lesson-proposal
            // instruction to the prompt it hands the SDK, so the JSONL copy
            // can end with the recorded text rather than equal it.
            if (entry.text === text || text.endsWith(`\n\n${entry.text}`)) {
                recentAppPrompts.splice(i, 1);
                return true;
            }
        }
        return false;
    };

    /*
     * Follow-up turns already shown to the transcript (T07-L5-b). The scanner
     * meets them in the JSONL when Claude takes them from the queue and must
     * not show them a second time. Unlike `recentAppPrompts` these do not roll
     * off with time: a turn queued behind a long one is taken minutes later,
     * and an expired entry there means a duplicate row. Each is consumed once.
     */
    const shownFollowUps: string[] = [];
    const consumeShownFollowUp = (text: string): boolean => {
        const at = shownFollowUps.indexOf(text);
        if (at < 0) return false;
        shownFollowUps.splice(at, 1);
        return true;
    };

    /*
     * App prompts queued for Claude and not handed to it yet. `recentAppPrompts` times
     * a prompt from its arrival, so one held in the queue past that window came back
     * from the JSONL as a second row; delivery renews its record. Only these: a
     * continuation the launcher queues itself reaches the transcript through the
     * scanner, and a follow-up has its own record. Each is consumed once.
     */
    const queuedAppPrompts: string[] = [];

    let currentRunMode: 'local' | 'remote' = options.startingMode ?? 'local';
    let latestClaudeGoalStatus: AgentGoalStatus | null = null;
    const observedClaudeGoalRevisions = new Set<string>();
    let pendingClaudeGoalAction: PendingClaudeGoalAction | null = null;
    const goalCommandSupported = () => {
        const slashCommands = session.getMetadata()?.slashCommands ?? [];
        return slashCommands.includes('goal') || slashCommands.includes('/goal');
    };
    const currentClaudeSessionId = () => session.getMetadata()?.claudeSessionId ?? null;
    const settlePendingClaudeGoalAction = (goalStatus: AgentGoalStatus) => {
        if (!pendingClaudeGoalAction) {
            return;
        }

        const pending = pendingClaudeGoalAction;
        if (pending.command.type === 'clear' && goalStatus.status === 'inactive') {
            clearTimeout(pending.timeout);
            pendingClaudeGoalAction = null;
            pending.resolve({ ok: true });
            return;
        }

        if (
            pending.command.type === 'set'
            && goalStatus.status === 'active'
            && goalStatus.text.trim() === pending.command.objective.trim()
        ) {
            clearTimeout(pending.timeout);
            pendingClaudeGoalAction = null;
            pending.resolve({ ok: true });
        }
    };
    const updateClaudeGoalState = (event: ClaudeGoalStatusTranscriptEvent) => {
        if (observedClaudeGoalRevisions.has(event.sourceRevision)) {
            return;
        }
        const capabilities = claudeGoalActionCapabilities({
            goalCommandSupported: goalCommandSupported(),
            observedGoalStatus: true,
            confirmedActions: CLAUDE_GOAL_ACTION_CONFIRMATIONS,
        });
        const goalStatus = mapClaudeGoalStatusEventToAgentGoalStatus(
            event,
            currentClaudeSessionId(),
            capabilities ? { capabilities } : undefined,
        );
        if (!goalStatus) {
            return;
        }
        observedClaudeGoalRevisions.add(event.sourceRevision);
        latestClaudeGoalStatus = goalStatus;
        settlePendingClaudeGoalAction(goalStatus);
        session.updateAgentState((current) => ({
            ...current,
            agentGoalStatus: latestClaudeGoalStatus ?? goalStatus,
        }));
    };

    // Remote-mode session scanner: catches user-typed prompts that
    // appeared in the Claude JSONL while we weren't looking — typically
    // because the user opened `claude --resume <id>` in a terminal next
    // to the running Happy session. SDK-emitted assistant + tool_result
    // user messages keep flowing through the existing sdkToLogConverter
    // pipeline; the scanner here only forwards things that pipeline
    // can't see.
    const initialScannerSessionId = forkClaudeSessionId
        ?? (metadata.claudeSessionId ?? null);
    const remoteScanner = await createSessionScanner({
        sessionId: initialScannerSessionId,
        workingDirectory,
        onMessage: (raw) => {
            if (currentRunMode !== 'remote') return;
            // Only user-typed prompts. SDK pipeline owns assistant and
            // tool_result-bearing user messages.
            if (raw.type !== 'user') return;
            const content = claudeUserPrompt(raw);
            if (!content?.trim()) return;
            // App-sent prompts will show up here because the SDK
            // writes them to the JSONL — dedupe by content.
            const typed = rewindUserText(content);
            if (consumeAppPrompt(content) || (typed !== content && consumeAppPrompt(typed)) || consumeShownFollowUp(typed)) return;
            if (!typed.trim()) return;
            // The mapper filters the separate reference when replaying the SDK copy.
            session.sendClaudeSessionMessage(raw);
        },
        onTranscriptEvent: updateClaudeGoalState,
    });

    const lessonProposalTurn = createLessonProposalTurn();
    // Flipped by claudeRemote per turn from that turn's prompt blocks (specs/desktop-next-steps-card).
    const turnCards = createTurnCardSwitch('claude');
    // Variable to track the current session instance (updated via onSessionReady).
    // Used by the hook server and the browser connection approver.
    let currentSession: Session | null = null;
    // Whether anyone can answer this run's prompts, turn by turn (codexcli-approval-session-binding
    // R10a). One owner: the permission handler's unattended wait, the tool policy gate and the
    // children this session delegates to all read it. A spawned child learns its parent's from env.
    const delegatedAttendance = consumeDelegatedAttendance(process.env);
    const turnAttendance = new TurnAttendanceState(exitAfterFirstTurn);
    /*
     * Organization requirements (aplus-dev-studio-desktop specs/codexcli-org-requirements R10): read from the
     * mcp-config answers this session already gets, enforced at the turn boundary, the permission prompt,
     * the terminal launch and the tool policy gate. Account sessions only: a managed run fetches no config.
     * Kept under the state root the daemon names for every spawn (as lessons are), so a staged per-session
     * home does not lose the last known good; a runner started outside a daemon uses its own home.
     */
    const orgRequirementsHome = lessonStateRoot(process.env) ?? configuration.happyHomeDir;
    const workMachineExecution = workMachine ? api.workMachineMcpProof() : undefined;
    const orgGate = createSessionOrgRequirementsGate({
        agent: 'claude',
        planModel: planSession ? planLaunch?.descriptor.model : undefined,
        credentials: principal.kind === 'account' ? principal.credentials : null,
        workMachineExecution,
        machineId,
        session,
    })?.gate ?? null;
    // Start Happy MCP server
    const happyServer = await startHappyServer(session, {
        protectedToolAccess: () => toolPolicy?.protectedAccess,
        hostToolsAllowed: principal.kind === 'account',
        hostMcpServers: async () => principal.kind === 'account' ? { ...claudeLaunchMcpServers(launchMcpServers),
            ...await readClaudeHostServers(process.env.CLAUDE_CONFIG_DIR || homedir(), workingDirectory, buildSkillGovernanceOptions(readSkillGovernanceConfigFromEnv(process.env)).settingSources) } : {},
        // Desktop extension servers are judged by their extension (org-integration-control R13).
        hostIntegrationAllowed: (source, raw) => hostMcpEntryAllowed(currentIntegrationRule(), launchMcpServers, source, raw),
        browserClientApprover: () => currentSession?.policyApprover ?? null,
        // A mandatory scope launch needs the broker most: its trust floor denies access.key (#898). The
        // agent-sbx launcher drops SAYCODE_AGENT_* from the provider env, so it gets none.
        agentControl: principal.kind === 'account' && (sandboxPolicyMode !== 'mandatory' || Boolean(scopeLaunch)),
        exitAfterFirstTurn,
        delegatedAttendance: () => delegatedAttendanceFor(turnAttendance.current()),
        browserHostContinues: process.env.HAPPY_AUTOMATION_BROWSER_CONTINUATION === '1',
        mandatorySandbox: sandboxPolicyMode === 'mandatory',
        linkedPullRequestTools,
        sameUidSandbox: Boolean(scopeLaunch),
        // claudeLocal wraps Claude (and so the bridge) with sandbox-runtime; the session may switch to local mode.
        wrappedSandbox: checkpointComposition.sandboxConfig?.enabled === true && process.platform !== 'win32',
        ...(principal.kind === 'account' ? { proposeLesson: lessonProposalTurn.submit, lessonInstructions: lessonProposalTurn.instructions } : {}),
        turnCards,
        checkpointReader: checkpointComposition.agentReader,
        protectedBashCwd: checkpointComposition.protectedBashCwd,
        trackProtectedBashProcess: checkpointComposition.trackProtectedWriter,
        currentTurnId: () => session.currentTurnId?.() ?? null,
        // A tool call in flight finishes across a drain freeze; none starts after it.
        ...(launchControl || workspaceControl || automationExecution ? { admitTool: <T,>(work: () => Promise<T>) => (runtimeGate ? runtimeGate.admit(work, 'writer') : Promise.reject(new Error('Runtime input is not open'))) } : {}),
    });
    logger.debug(`[START] Happy MCP server started at ${happyServer.url}`);

    // Tool policy (aplus-dev-studio specs/agent-tool-policy I1a): every `mcp__*` call goes through
    // the PreToolUse hook to this gate. The daemon cannot yet tell whether a session was started on
    // this PC, so every conversation grant gets the remote-session TTL until Desktop reports it.
    const toolPolicy = (isToolPolicyEnabled(process.env) || sandboxPolicyMode === 'mandatory' || process.env.HAPPY_WRITE_SCOPE_SESSION === '1')
        ? createToolPolicyRuntime({
            happyHomeDir: configuration.happyHomeDir,
            sessionId: () => session.sessionId,
            publishRecent: (recent) => session.updateAgentState((state) => ({ ...state, toolPolicy: { recent } })),
            approver: () => currentSession?.policyApprover ?? null,
            unattended: () => turnAttendance.policyUnattended(),
            terminalPrompt: () => currentSession?.mode === 'local',
            ...(orgGate ? {
                orgRules: () => orgGate.toolRules(),
                orgAudit: (entry) => orgGate.auditToolRule(entry),
                chromeScope: orgGate.confirmedScope,
                recheckComputerPolicy: orgGate.recheckComputerPolicy,
            } : {}),
            integrationCheck: createClaudeMcpCallCheck({
                stateDir: process.env.CLAUDE_CONFIG_DIR || homedir(),
                cwd: workingDirectory,
                rule: currentIntegrationRule,
                isSaycodeServer: isSaycodeMcpServer,
                launchServers: () => launchMcpServers,
            }),
            grantTtlMs: REMOTE_GRANT_TTL_MS,
            rpc: session.rpcHandlerManager,
        })
        : null;
    // I1b: the user's own cua-driver runs behind the shadow proxy, which then decides its calls. Only
    // where Claude would load the user's MCP servers at all: a managed run, a scoped or mandatory
    // process sandbox loads none (settingSources [] — measured 2026-10-22), and must not gain one.
    const cuaUpstream = toolPolicy && managedStartup === null && !scopeLaunch && sandboxPolicyMode !== 'mandatory'
        ? readClaudeCuaUpstream({
            configDir: process.env.CLAUDE_CONFIG_DIR || homedir(),
            cwd: workingDirectory,
            settingSources: buildSkillGovernanceOptions(readSkillGovernanceConfigFromEnv(process.env)).settingSources,
        })
        : null;
    // The shadow entry is `--mcp-config` argv; the user's cua-driver env reaches it by reference.
    if (cuaUpstream && Object.keys(cuaUpstream.env).length > 0) process.env[CUA_UPSTREAM_ENV_VAR] = JSON.stringify(cuaUpstream.env);
    const cuaHandOff = toolPolicy && cuaUpstream
        ? handOffCuaToShadowProxy(toolPolicy.gate, { terminalPrompt: () => currentSession?.mode === 'local' })
        : null;
    const toolPolicyGate = cuaHandOff ?? toolPolicy?.gate;

    // Start Hook server for receiving Claude session notifications
    const hookOptions: HookServerOptions = {
        ...(toolPolicy && toolPolicyGate ? { preToolUse: { secret: toolPolicy.secret, decide: toolPolicyGate.decide, toolsListed: toolPolicyGate.toolsListed, unattended: () => turnAttendance.policyUnattended() } } : {}),
        onSessionHook: (sessionId, data) => {
            logger.debug(`[START] Session hook received: ${sessionId}`, data);

            // Tell the remote scanner about this sessionId so it knows
            // which JSONL to watch (and so it can fire onNewSession for
            // claude --resume hand-offs that mint a fresh session id).
            //
            // In remote mode every user prompt arrives via the SDK or the
            // app channel — both of which already deliver their messages
            // to the server before they hit disk. Anything the scanner
            // finds in the JSONL at the moment it learns the session id
            // is therefore already on the server; treating it as fresh
            // (the previous behavior) replayed the whole history back to
            // the chat on reconnect. The scanner's real job is forwarding
            // *future* JSONL writes from a parallel `claude --resume`
            // terminal, which the file watcher will pick up.
            remoteScanner.onNewSession(sessionId, { treatExistingAsProcessed: true });

            // Update session ID in the Session instance
            if (currentSession) {
                const previousSessionId = currentSession.sessionId;
                if (previousSessionId !== sessionId) {
                    logger.debug(`[START] Claude session ID changed: ${previousSessionId} -> ${sessionId}`);
                    currentSession.onSessionFound(sessionId);
                }
            }
        }
    };
    const hookServer = await startHookServer(hookOptions);
    logger.debug(`[START] Hook server started on port ${hookServer.port}`);

    // Generate hook settings file for Claude. Rewritten when the organization requirements in force change:
    // a ceiling below bypass locks bypass out, and the requirements cache joins the protected paths.
    const writeHookSettings = () => generateHookSettingsFile(
        hookServer.port,
        toolPolicy ? {
            secretFile: toolPolicy.secretFile,
            policyFile: toolPolicy.policyFile,
            ...(orgGate?.toolRules() ? { protectedDirs: [orgRequirementsDirectory(orgRequirementsHome)] } : {}),
        } : undefined,
        { onSessionHook: hookOptions.onSessionHook, disableBypassPermissions: Boolean(orgGate && !orgGate.bypassAllowed()) },
    );
    const hookSettingsPath = writeHookSettings();

    // Titles a new chat outside the user's turn with claudeRemote's own launch
    // options (see claudeOffTurnTitle). Managed runs, process sandboxes (scoped
    // or mandatory policy) and run-once hosts keep the in-turn instruction.
    const offTurnTitleBridge = createClaudeTitleBridge({ titleModel: (requested, launched) => orgTitleModel(orgGate, requested, launched) });
    let workspaceTitleObserved = false;
    const offTurnTitleEligible = process.env.HAPPY_AI_AUTH_SOURCE !== 'personal-endpoint' && managedStartup === null && !scopeLaunch && !exitAfterFirstTurn
        && sandboxPolicyMode !== 'mandatory';
    const offTurnTitle = createOffTurnTitleJob({
        run: offTurnTitleBridge.run,
        // Built per call, as runCodex does: nothing about titling runs at startup.
        changeTitle: (title, branchSlug) => createChangeTitleHandler(session)(title, branchSlug),
        hasTitle: () => session.hasTitle(),
        log: (message, detail) => logger.warn(message, detail),
    });
    logger.debug(`[START] Generated hook settings file: ${hookSettingsPath}`);

    // Print log file path
    const logPath = logger.logFilePath;
    logger.infoDeveloper(`Session: ${response.id}`);
    logger.infoDeveloper(`Logs: ${logPath}`);

    // Set initial agent state
    session.updateAgentState((currentState) => ({
        ...currentState,
        controlledByUser: options.startingMode !== 'remote'
    }));

    // Only a conversation that started on an organization account, or had just lost one, can fall to this PC's own login
    // (MessageMeta.personalClaudeBlocked). The app decides that for every other one, and marks their messages too.
    const mayLoseOrganizationAccount = Boolean(process.env[SETUP_TOKEN_BINDING_ENV] || sharedMachineSetupTokenAuthority(process.env))
        || process.env[SETUP_TOKEN_RESUME_REBOUND_ENV] === 'unassigned';

    // Import MessageQueue2 and create message queue
    const messageQueue = new MessageQueue2<EnhancedMode>(mode => hashObject({
        isPlan: mode.permissionMode === 'plan',
        model: mode.model,
        fallbackModel: mode.fallbackModel,
        customSystemPrompt: mode.customSystemPrompt,
        appendSystemPrompt: mode.appendSystemPrompt,
        sessionPromptHash: mode.sessionPromptHash,
        saycodeSystemPromptEnabled: mode.saycodeSystemPromptEnabled,
        saycodePromptBlocks: mode.saycodePromptBlocks,
        allowedTools: mode.allowedTools,
        disallowedTools: mode.disallowedTools,
        effort: mode.effort,
        // Two batches that run the same runtime model may still differ in what they asked for (Z.AI aliases).
        ...(orgGate?.restrictsModels() ? { orgModel: mode.orgModel } : {}),
    }), null, {
        // Keep per-message capacity proofs, and what messages say about this PC's own login, separate without hashing them into the
        // provider launch mode.
        canCoalesce: (mode, _message, batchMode) => !mode.setupTokenCapacityActor && mode.personalClaude === batchMode.personalClaude,
    });
    session.configureInputQueue(messageQueue, options.startingMode === 'remote' ? 'remote' : 'local', inputEvidenceEnabled);
    if (launchControl || workspaceControl || automationExecution) {
        // Only the launch-bound local channel can drain this runtime; never a session RPC.
        const gate = new RuntimeProducerGate({
            hasUndeliveredInput: () => messageQueue.size() > 0 || Boolean(standaloneDrain?.hasHeldBackInput()),
            canFreezeInbound: () => session.canFreezeInboundMessagesForShutdown(),
            freezeInbound: () => session.freezeInboundMessagesForShutdown(),
            stopLoop: () => { standaloneDrain?.providerDeps().requestEndInput(); },
        });
        runtimeGate = gate;
        standaloneDrain = new ClaudeStandaloneDrain(gate, workspaceControl !== undefined);
        const provider = createClaudeDrainProvider(standaloneDrain.providerDeps());
        const guardedProvider = scopeLaunch || workspaceControl ? { ...provider,
            freezeInputForShutdown: () => !currentSession?.thinking && messageQueue.size() === 0
                && !standaloneDrain!.hasHeldBackInput() && (!workspaceControl || standaloneDrain!.canDrainWorkspace()) && provider.freezeInputForShutdown(),
            endInputAndAwaitExit: async (budget: number, signal?: AbortSignal) => {
                const exited = await provider.endInputAndAwaitExit(budget, signal);
                if (!workspaceControl) return exited;
                await provider.waitForOutputDrain();
                const native = (currentSession as Session | null)?.automationContextExitEvidence;
                return native?.foregroundDrained && native.backgroundDrained && native.providerExitedCleanly
                    ? exited : { exited: false, code: null, signal: null };
            },
        } : provider;
        const storage = scopeLaunch || workspaceControl ? {
            tracksShutdownStorage: session.tracksShutdownStorage,
            flushForShutdown: async (budget: number, signal?: AbortSignal) => {
                const proof = await session.flushForShutdown(budget, signal);
                return proof.stored && !await session.confirmShutdownCursor()
                    ? { stored: false as const, reason: 'unconfirmed-write' as const } : proof;
            },
            isStorageConfirmationCurrent: (proof: Parameters<typeof session.isStorageConfirmationCurrent>[0]) => session.isStorageConfirmationCurrent(proof),
        } : session;
        if (workspaceControl) workspaceControl.bind({ provider: guardedProvider, storage, runtime: gate,
            prepareWorkspaceDrain: async signal => !signal.aborted && standaloneDrain!.canDrainWorkspace() });
        else if (launchControl) launchControl.bind(guardedProvider, storage, gate);
    }
    const admitRpc = <T,>(work: () => Promise<T>): Promise<T> => runtimeGate ? runtimeGate.admit(work) : work();

    // Forward messages to the queue
    // Permission modes: Use the unified 7-mode type, mapping happens at SDK boundary in claudeRemote.ts
    let currentPermissionMode: PermissionMode | undefined = initialPermissionMode;
    // Daemon-provided per-spawn model/effort seed (HAPPY_INITIAL_MODEL /
    // HAPPY_INITIAL_EFFORT, e.g. automations). Consumed exactly once — read
    // then deleted so children never inherit — and treated like a CLI option:
    // it also survives the post-abort reset. Invalid effort values are ignored.
    // Split out what the user actually asked for from the runtime fallback, so
    // callers can tell "no model was chosen" apart from "the default is opus".
    // The requested value is kept unnormalized for the published pin — see the
    // pin publish call below for why the runtime substitution must not leak out.
    const requestedInitialModel = consumePendingInitialModel(process.env) ?? options.model;
    const explicitInitialModel = normalizeClaudeModelForRuntime(requestedInitialModel, process.env);
    const initialModelSeed = explicitInitialModel ?? defaultClaudeModelForRuntime(process.env, DEFAULT_CLAUDE_MODEL);
    // What the organization gate judges (R10.2, R10.2a): the model asked for, not the runtime default, and a
    // model a resumed conversation brought along is not this turn's choice.
    const initialOrgModel: OrgModelRequest = requestedInitialModel
        ? { requested: requestedInitialModel, origin: reconnectSession ? 'resume' : 'explicit' }
        : { requested: null, origin: 'none' };
    let currentOrgModel: OrgModelRequest = initialOrgModel;
    const rawInitialEffortSeed = consumePendingInitialEffort(process.env);
    if (rawInitialEffortSeed && !VALID_CLAUDE_EFFORTS.has(rawInitialEffortSeed)) {
        logger.debug(`[START] Ignoring invalid initial effort seed: ${rawInitialEffortSeed}`);
    }
    const explicitInitialEffort = rawInitialEffortSeed && VALID_CLAUDE_EFFORTS.has(rawInitialEffortSeed)
        ? rawInitialEffortSeed as 'low' | 'medium' | 'high' | 'xhigh' | 'max'
        : undefined;
    const initialEffortSeed = planLaunch ? 'medium' : explicitInitialEffort ?? DEFAULT_CLAUDE_EFFORT;
    // Session-scoped structured output (specs/claude-cli-benchmark-followups R2). The daemon already
    // validated it; a seed that does not parse is dropped, and the session runs without a format.
    const outputFormat = consumeOutputFormatSeed(process.env) ?? undefined;
    if (outputFormat) logger.debug('[START] Structured output requested for this session');
    // aplus-dev-studio specs/agent-app-api T5 — throws on a malformed seed: running unrestricted is what it prevents.
    const appProfile = consumeAppProfileSeed(process.env) ?? undefined;
    if (appProfile) logger.debug(`[START] App profile: MCP servers ${appProfile.mcpServers.join(', ')}`);
    const initialSaycodeSystemPromptEnabled = consumePendingInitialSaycodeSystemPromptEnabled(
        process.env,
    );
    const initialSaycodePromptBlocks = consumePendingInitialSaycodePromptBlocks(process.env);
    const resolvedInitialAppendSystemPrompt = resolveInitialSaycodeAppendSystemPrompt({
        appendSystemPrompt: consumePendingInitialAppendSystemPrompt(process.env),
        saycodeSystemPromptEnabled: initialSaycodeSystemPromptEnabled,
    });
    // Same gate as the per-turn path: a master-on/axBase-off account's recovered
    // first turn must not re-inject the base the user turned off.
    const initialAppendSystemPrompt = !isSaycodePromptBlockEnabled(
        'axBase', initialSaycodePromptBlocks, initialSaycodeSystemPromptEnabled,
    )
        ? removeAxSaycodeBasePrompt(resolvedInitialAppendSystemPrompt)
        : resolvedInitialAppendSystemPrompt;
    let currentModel: string | undefined = initialModelSeed; // Track current model state
    let currentFallbackModel: string | undefined = undefined; // Track current fallback model
    let currentCustomSystemPrompt: string | undefined = undefined; // Track current custom system prompt
    let currentAppendSystemPrompt: string | undefined = initialAppendSystemPrompt; // Track current append system prompt
    let currentSaycodeSystemPromptEnabled: boolean | undefined = initialSaycodeSystemPromptEnabled;
    // Per-block overrides layered on top of currentSaycodeSystemPromptEnabled — default-on
    // delegation blocks stay enabled without one; the remaining blocks inherit the master.
    // Seeded once from HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS for daemon-spawned
    // recovery first turns; later user messages overwrite it via message meta.
    let currentSaycodePromptBlocks: SaycodePromptBlockOverrides | undefined = withoutTurnScopedBlocks(initialSaycodePromptBlocks);
    let currentAllowedTools: string[] | undefined = undefined; // Track current allowed tools
    let currentDisallowedTools: string[] | undefined = initialDisallowedTools; // Track current disallowed tools
    let currentEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | undefined = initialEffortSeed; // Track current Claude effort (thinking depth)

    // The model/effort the *user* pinned, advertised on the session so another
    // device can carry on with the same model. Kept apart from currentModel:
    // that one always holds a concrete model, so publishing it would advertise
    // the runtime default as a deliberate choice and stop other clients from
    // routing a Default session themselves.
    const initialModelPin: SessionModelPin = {
        ...(requestedInitialModel ? { model: requestedInitialModel } : {}),
        ...(explicitInitialEffort ? { effort: explicitInitialEffort } : {}),
    };
    const sessionModelPinPublisher = createSessionModelPinPublisher({
        initialPin: initialModelPin,
        publishedPin: publishedSessionModelPin(metadata),
        updateMetadata: (update) => session.updateMetadata(update),
        onPublish: (patch) => logger.debug(`[loop] Session model pin published: ${patch.currentModelCode ?? 'cleared'} / ${patch.currentThoughtLevelCode ?? 'cleared'}`),
    });
    // A session spawned with an explicit --model must advertise it before any
    // message arrives — otherwise the first turn sent from another device is
    // the one that loses the pin.
    sessionModelPinPublisher.publish({ specifiesModel: false, specifiesEffort: false });
    // The session's current permission mode, readable by every client (aplus-dev-studio-desktop #2187).
    const sessionPermissionModePublisher = createSessionPermissionModePublisher({
        published: publishedSessionPermissionMode(metadata),
        updateMetadata: (update) => session.updateMetadata(update),
    });
    // The mode a turn runs is clipped at the turn boundary; what the session advertises is the clipped one too.
    const permissionModePublisher = {
        publish: (mode: PermissionMode | undefined) => sessionPermissionModePublisher.publish(
            mode && orgGate ? orgGate.displayPermissionMode(mode) as PermissionMode : mode,
        ),
    };
    permissionModePublisher.publish(currentPermissionMode);

    const resetTurnScopedOptions = () => {
        currentPermissionMode = initialPermissionMode;
        permissionModePublisher.publish(currentPermissionMode);
        currentFallbackModel = undefined;
        currentCustomSystemPrompt = undefined;
        // Cached append prompt and account preference survive turn-scoped abort resets.
        currentAllowedTools = undefined;
        currentDisallowedTools = initialDisallowedTools;
        // The model, effort and the pin they advertise stay: stop is not the user
        // changing the model, and a turn that names none keeps running what the pin says.
        logger.debug('[loop] Reset turn-scoped options after abort');
    };
    const currentEnhancedMode = (): EnhancedMode => ({
        permissionMode: currentPermissionMode || 'default',
        model: currentModel,
        fallbackModel: currentFallbackModel,
        customSystemPrompt: currentCustomSystemPrompt,
        appendSystemPrompt: currentAppendSystemPrompt,
        saycodeSystemPromptEnabled: currentSaycodeSystemPromptEnabled,
        saycodePromptBlocks: currentSaycodePromptBlocks,
        allowedTools: currentAllowedTools,
        disallowedTools: currentDisallowedTools,
        effort: currentEffort,
        orgModel: currentOrgModel,
    });

    /**
     * The next turn of a managed session, relayed by the server on a
     * `message-send` bearer's behalf (T07-L5-b). A managed run answers the
     * prompt it was admitted for; this is how the person continues it without
     * a new admission: **text only**, queued with exactly the options the run
     * already has. Whatever else the sealed payload carries is not read.
     *
     * The answer says whether the turn was taken, not whether it ran — that is
     * in the receipt. A retry of one send (same client id) is one turn.
     */
    session.rpcHandlerManager.registerHandler('follow-up', createManagedFollowUpHandler({
        managed: () => Boolean(managedStartup),
        echo: ({ text, localId, queued }) => {
            // The visible user row, sent as an envelope and not through the
            // transcript mapper: that mapper closes the running turn on a plain
            // user record, and a turn queued behind one in progress must not
            // end it. The scanner will meet the *queued* text in the JSONL when
            // Claude takes it, and skips it then — once, however long the wait.
            shownFollowUps.push(queued);
            session.sendSessionProtocolMessage(createEnvelope('user', { t: 'text', text }), localId);
        },
        enqueue: (text) => {
            // Isolated: the queue joins consecutive same-mode inputs into one
            // prompt, and a joined prompt matches no row the scanner was told
            // about — it would show up again, as one row with two turns in it.
            messageQueue.pushIsolated(text, currentEnhancedMode(), []);
            logger.debug('[managed] Follow-up turn queued');
        },
    }));

    /*
     * Channel ingress acceptance (Saycode specs/desktop-messenger-channels — R10/R12).
     *
     * Deliberately an RPC rather than an ordinary persisted user message, and that is the whole
     * safety property. Probing a session's capability and then sending a normal message are two
     * separate operations: the proven process can exit and be replaced by an older one in
     * between, and that older one would consume the text while ignoring `meta.channelOrigin` —
     * reading a `/clear` as destructive control again. Here the check *is* the acceptance. A
     * runtime without this handler answers "unknown method", so the work is never admitted at
     * all, and Desktop has no ordinary-message fallback to take instead.
     *
     * The user's text is recorded as a `role: 'session'` protocol envelope, not a `role: 'user'`
     * message: `routeIncomingMessage` only queues things matching `UserMessageSchema`, so this
     * record is display-only and cannot be re-executed by any runtime, which is what keeps the
     * message visible in Desktop without enqueuing it twice.
     */
    /*
     * Proof, from the process that is actually running, that this session honours channel
     * deliveries (Saycode specs/desktop-messenger-channels).
     *
     * Registered here rather than in the remote launcher so it exists in **both** run modes. The
     * launcher only runs while the session is in remote mode, and a session sitting in local mode
     * would then fail the probe and be unreachable — even though the enqueue below wakes it
     * correctly (the queue's `onMessage` handler is what asks local Claude to hand back control).
     *
     * The machine-level advertisement cannot answer this: upgrading the daemon does not restart
     * sessions that are already running. Persisted metadata is no better — it outlives the process
     * that wrote it. Only a live call reaches the loop that will actually receive the message, and
     * a process without this handler answers with an RPC error, which the caller reads as "no".
     */
    session.rpcHandlerManager.registerHandler('channel-capability', async () => ({
        protocolVersion: 1,
        supportsChannelCancellation: true,
        supportsChannelExecutionApproval: true,
        engine: 'claude',
        // A managed run answers exactly the prompt it was admitted for, so it declines the
        // capability outright rather than advertising one it will then refuse to honour.
        honoursChannelOrigin: !managedStartup,
        // Named so the delivery that follows binds to *this* process; a restart in between is
        // then refused rather than handled by a runtime whose capability was never checked.
        runtimeId: session.runtimeId,
    }));

    const channelAcceptance = new ChannelPromptAcceptance({
        runtimeId: session.runtimeId,
        requestApproval: ({ requestId, runtimeId, nonce }) => session.sendSessionProtocolMessage(
            createEnvelope('agent', { t: 'channel-ready', requestId, runtimeId, nonce })),
        isManagedRun: () => Boolean(managedStartup),
        recordDurably: async ({ text, localId }) => {
            // Registered before the enqueue, because a flush can start immediately afterwards and
            // a waiter added later would miss its own acknowledgement.
            const ack = session.awaitMessageAck(localId, CHANNEL_ACK_DEADLINE_MS);
            recordAppPrompt(text);
            session.sendSessionProtocolMessage(createEnvelope('user', { t: 'text', text }), localId);
            const outcome = await ack;
            if (outcome.ok) return { ok: true as const };
            /*
             * Every negative outcome here is ambiguous, including `closed` and `sync-failed`.
             * Neither proves the write did not go out: `onSyncFatal` settles *all* waiters at
             * once regardless of what each one had already flushed, and a close can arrive after
             * the server has committed the row. Claiming `provenNotWritten` on either would let a
             * retry re-admit work that is already queued.
             *
             * `provenNotWritten` stays in the contract for a genuinely synchronous pre-enqueue
             * refusal, which this path does not have.
             */
            return { ok: false as const, provenNotWritten: false };
        },
        // Mirrors the ordinary input path's continuation handling: on the first accepted turn
        // of a resumed session the provider receives the prior transcript, and the visible
        // user row stays the text the person actually wrote.
        enqueue: (input) => enqueueChannelTurn(input, currentEnhancedMode, {
            queue: messageQueue,
            deferredContinuation,
            onDeferredText: recordAppPrompt,
        }),
        now: () => Date.now(),
    });
    // Accepting a channel prompt records a user row and queues a turn, so it is input work:
    // after a shutdown freeze it is refused before anything is recorded (a retry starts clean).
    session.rpcHandlerManager.registerHandler('channel-prompt', async (params: unknown) =>
        runtimeGate?.isClosed()
            ? { ok: false as const, error: 'this session is shutting down' }
            : admitRpc(() => channelAcceptance.accept(params)));
    session.rpcHandlerManager.registerHandler('channel-authorize', async (params: unknown) => channelAcceptance.authorize(params));
    session.rpcHandlerManager.registerHandler('channel-cancel', async (params: unknown) => {
        const result = channelAcceptance.cancel(params);
        if (result.ok && result.state === 'cancelled') {
            messageQueue.removeByRequestId((params as { requestId: string }).requestId);
        }
        return result;
    });

    session.rpcHandlerManager.registerHandler('goal-action', (params: unknown) => admitRpc(async () => {
        const actionParams = params && typeof params === 'object' && !Array.isArray(params)
            ? params as Record<string, unknown>
            : null;
        const command = actionParams ? parseClaudeGoalActionParams(actionParams) : null;
        if (!command) {
            throw new Error('Unsupported Claude goal action');
        }
        if (managedStartup && command.type === 'set') {
            // A managed run answers exactly the prompt its envelope was admitted
        // for. Steering and setting a goal are free-text instructions that
        // reach the provider outside that admission — steering is injected
        // into the turn already running, and a goal is carried into every turn
        // after it. Refused before the provider or the queue is touched;
        // clearing a goal removes an instruction rather than adding one, so it
        // stays. Permission answers are bound to a request this run is already
        // waiting on and are untouched.
            throw new Error('A managed run cannot be given a new objective');
        }
        if (pendingClaudeGoalAction) {
            throw new Error('Claude goal action already in progress');
        }
        if (!latestClaudeGoalStatus || latestClaudeGoalStatus.status !== 'active') {
            throw new Error('No active Claude goal');
        }

        const capabilities = latestClaudeGoalStatus.capabilities ?? {};
        if (command.type === 'clear' && !capabilities.clear) {
            throw new Error('Claude clear goal action is not supported');
        }
        if (command.type === 'set' && !capabilities.edit) {
            throw new Error('Claude edit goal action is not supported');
        }
        if (currentRunMode !== 'remote') {
            throw new Error('Claude goal action is not ready: remote mode is not active');
        }
        if (!currentSession || currentSession.thinking) {
            throw new Error('Claude goal action is not ready while Claude is thinking');
        }
        if (messageQueue.size() > 0) {
            throw new Error('Claude message queue is busy');
        }

        const slashCommand = command.type === 'clear'
            ? '/goal clear'
            : `/goal ${command.objective}`;
        const mode = currentEnhancedMode();

        return await new Promise<{ ok: true }>((resolve, reject) => {
            const timeout = setTimeout(() => {
                pendingClaudeGoalAction = null;
                reject(new Error('Timed out waiting for Claude goal confirmation'));
            }, 30000);

            pendingClaudeGoalAction = { command, resolve, reject, timeout };
            try {
                messageQueue.pushIsolated(slashCommand, mode);
            } catch (error) {
                clearTimeout(timeout);
                pendingClaudeGoalAction = null;
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }));

    // Exit when the session is archived from web/mobile, or when the message
    // sync dies on a non-retryable error (onSyncFatal). stampArchive=false
    // means the session itself may still be alive server-side (e.g. a 401/403
    // blip) — exit without marking it archived so it stays resumable.
    session.on('archived', (opts?: { stampArchive?: boolean }) => {
        logger.debug('[loop] Session archived, cleaning up...', opts);
        cleanup({ archive: opts?.stampArchive ?? true });
    });

    // Handle file events — each download promise resolves to its own decoded
    // attachment (or null). drainAttachmentsForUserMessage on the next text
    // claims the in-flight set atomically; later file events go into a fresh
    // bucket bound to the next message — no shared push-array between batches.
    session.onFileEvent((fileEvent) => {
        const ev = fileEvent.content.data.ev;
        logger.debug(`[loop] File event received: ${ev.name} (${ev.size} bytes, ref: ${ev.ref})`);
        const downloadPromise = (async (): Promise<{ data: Uint8Array; mimeType: string; name: string } | null> => {
            try {
                const decrypted = await session.downloadAndDecryptAttachment(ev.ref);
                if (!decrypted) {
                    logger.debug(`[loop] Failed to decrypt attachment: ${ev.name}`);
                    return null;
                }
                logger.debug(`[loop] Attachment decrypted: ${ev.name} (${decrypted.length} bytes)`);
                return { data: decrypted, mimeType: ev.mimeType ?? 'image/jpeg', name: ev.name };
            } catch (error) {
                logger.debug(`[loop] Failed to download attachment: ${ev.name}`, { error });
                return null;
            }
        })();
        session.trackAttachmentDownload(downloadPromise);
    });

    let inputEpoch = 0;
    const canReceiveDesktop = (meta: unknown) => {
        if (!meta || typeof meta !== 'object' || !Object.hasOwn(meta, 'desktopInputMode')) return true;
        const effective = currentPermissionMode && orgGate ? orgGate.displayPermissionMode(currentPermissionMode) : currentPermissionMode;
        const allowed = acceptsDesktopInput(meta, effective, !toolPolicy || toolPolicy.grants.list().length > 0 || !!currentAllowedTools?.length);
        if (!allowed) logger.warn('[desktop-action] input refused: permission scope changed or additional access active');
        return allowed;
    };
    const handleUserMessage = createSerialAsyncHandler<ClaimedUserMessage>(async ({ inputEpoch: admittedAt, message, attachmentsPromise }) => {
        const capacityActor = readSetupTokenCapacityActor(message.meta?.setupTokenCapacityActor, message.content.text);
        const accountUse: Pick<EnhancedMode, 'setupTokenCapacityActor' | 'personalClaude'> = {
            ...(capacityActor ? { setupTokenCapacityActor: capacityActor } : {}),
            ...(mayLoseOrganizationAccount ? { personalClaude: personalClaudeUse(message.meta) } : {}),
        };

        // Stamp the prompt so the remote-mode JSONL scanner can dedupe
        // it later — the SDK is about to write this same text to disk
        // with a real Claude uuid, and we don't want to re-forward it.
        if (message?.content?.text) {
            recordAppPrompt(message.content.text);
        }
        const delegatedDifficultyRoutingMessage = isDelegatedDifficultyRoutingMessage(message);

        // Claim every file attachment that arrived strictly before this text.
        // New file events from this point on belong to the next user message.
        const attachmentsForThisMessage = await attachmentsPromise;
        const profile = message.meta?.sessionPrompt !== undefined ? await session.resolveSessionPrompt(message) : undefined;
        if (admittedAt !== inputEpoch) return; // Stop while waiting for attachments or cold profile recovery.
        if (!canReceiveDesktop(message.meta)) return;
        if (profile === null) {
            messageQueue.pushIsolated(message.content.text, { permissionMode: currentPermissionMode || 'default', promptError: SESSION_PROMPT_ERROR },
                undefined, undefined, undefined, undefined, session.queueInput(message));
            return;
        }

        // Resolve permission mode from meta - pass through as-is, mapping happens at SDK boundary
        let messagePermissionMode: PermissionMode | undefined = currentPermissionMode;
        if (message.meta?.permissionMode) {
            const previousPermissionMode = currentPermissionMode;
            messagePermissionMode = resolveRemoteClaudePermissionMode(
                currentPermissionMode,
                message.meta.permissionMode,
                sandboxEnabled,
            );
            currentPermissionMode = messagePermissionMode;
            permissionModePublisher.publish(currentPermissionMode);
            const ignoredDefaultDowngrade =
                (previousPermissionMode === 'bypassPermissions' || previousPermissionMode === 'yolo')
                && message.meta.permissionMode === 'default'
                && currentPermissionMode === previousPermissionMode;
            if (ignoredDefaultDowngrade) {
                logger.debug(`[loop] Ignoring permission mode downgrade from ${previousPermissionMode} to default`);
            } else {
                logger.debug(`[loop] Permission mode updated from user message to: ${currentPermissionMode}`);
            }
        } else {
            logger.debug(`[loop] User message received with no permission mode override, using current: ${currentPermissionMode}`);
        }

        // Resolve model - use message.meta.model if provided, otherwise use current model
        let messageModel = currentModel;
        let messageOrgModel = currentOrgModel;
        if (message.meta?.hasOwnProperty('model')) {
            messageOrgModel = { requested: message.meta.model || null, origin: messageModelOrigin(message.meta.model, message.meta.modelSource) };
            if (!delegatedDifficultyRoutingMessage) currentOrgModel = messageOrgModel;
            // null and Z.AI-incompatible Fable become undefined, and a cleared model means "the default" — and on
            // Z.AI the default is the flash model, not the SDK's own sonnet tier (= glm-4.7 there). happy-app sends
            // exactly this for a Default selection, so without it the first mobile turn silently changes the
            // session's model. One call, so an endpoint's tier mapping is not replaced by its plain model.
            messageModel = resolveClaudeModelForRuntime(message.meta.model || undefined, process.env);
            if (!delegatedDifficultyRoutingMessage) {
                currentModel = messageModel;
                logger.debug(`[loop] Model updated from user message: ${messageModel || 'reset to default'}`);
            } else {
                logger.debug(`[loop] Auto-route fallback model received for this turn: ${messageModel || 'default'}`);
            }
        } else {
            logger.debug(`[loop] User message received with no model override, using current: ${currentModel || 'default'}`);
        }

        // A legacy custom prompt replaces the entire SDK preset, including the Desktop profile.
        let messageCustomSystemPrompt = profile === undefined ? currentCustomSystemPrompt : undefined;
        if (message.meta?.hasOwnProperty('customSystemPrompt')) {
            messageCustomSystemPrompt = message.meta.customSystemPrompt || undefined; // null becomes undefined
            currentCustomSystemPrompt = messageCustomSystemPrompt;
            logger.debug(`[loop] Custom system prompt updated from user message: ${messageCustomSystemPrompt ? 'set' : 'reset to none'}`);
        } else {
            logger.debug(`[loop] User message received with no custom system prompt override, using current: ${currentCustomSystemPrompt ? 'set' : 'none'}`);
        }

        // Resolve fallback model - use message.meta.fallbackModel if provided, otherwise use current fallback model
        let messageFallbackModel = currentFallbackModel;
        if (message.meta?.hasOwnProperty('fallbackModel')) {
            messageFallbackModel = normalizeClaudeModelForRuntime(
                message.meta.fallbackModel || undefined,
                process.env,
            ); // null and Z.AI-incompatible Fable become undefined
            currentFallbackModel = messageFallbackModel;
            logger.debug(`[loop] Fallback model updated from user message: ${messageFallbackModel || 'reset to none'}`);
        } else {
            logger.debug(`[loop] User message received with no fallback model override, using current: ${currentFallbackModel || 'none'}`);
        }

        // Resolve append system prompt - use message.meta.appendSystemPrompt if provided, otherwise use current
        let messageAppendSystemPrompt = currentAppendSystemPrompt;
        const hasAppendSystemPrompt = message.meta?.hasOwnProperty('appendSystemPrompt') ?? false;
        if (hasAppendSystemPrompt) {
            logger.debug(`[loop] Append system prompt updated from user message: ${message.meta?.appendSystemPrompt ? 'set' : 'reset to none'}`);
        } else {
            logger.debug(`[loop] User message received with no append system prompt override, using current: ${currentAppendSystemPrompt ? 'set' : 'none'}`);
        }

        if (profile !== undefined || message.meta?.hasOwnProperty('saycodeSystemPromptEnabled')) {
            currentSaycodeSystemPromptEnabled = message.meta?.saycodeSystemPromptEnabled ?? true;
            logger.debug(`[loop] Saycode system prompt ${currentSaycodeSystemPromptEnabled ? 'enabled' : 'disabled'} by user message`);
        }
        // `nextSteps` holds for this message only (specs/desktop-next-steps-card).
        const messagePromptBlocks = resolveMessagePromptBlocks(profile === undefined ? currentSaycodePromptBlocks : undefined, message.meta);
        if (profile !== undefined || message.meta?.hasOwnProperty('saycodePromptBlocks')) {
            currentSaycodePromptBlocks = messagePromptBlocks.standing;
            logger.debug(`[loop] Saycode per-block prompt overrides updated by user message: ${JSON.stringify(message.meta?.saycodePromptBlocks)}`);
        }
        messageAppendSystemPrompt = resolveSaycodeAppendSystemPromptForMessage({
            current: currentAppendSystemPrompt,
            incoming: message.meta?.appendSystemPrompt,
            hasIncoming: profile !== undefined || hasAppendSystemPrompt,
            saycodeSystemPromptEnabled: currentSaycodeSystemPromptEnabled,
        });
        // Cleanup for an already-injected AX base. applyAxOrchestration's own merge strips
        // it, but returns null on a non-AX / unavailable workspace — then this is the only
        // path that removes it, so it must honor the same per-block gate as the injection.
        if (!isSaycodePromptBlockEnabled('axBase', currentSaycodePromptBlocks, currentSaycodeSystemPromptEnabled)) {
            messageAppendSystemPrompt = removeAxSaycodeBasePrompt(messageAppendSystemPrompt);
        }
        currentAppendSystemPrompt = profile === undefined ? messageAppendSystemPrompt : undefined;

        // Resolve allowed tools - use message.meta.allowedTools if provided, otherwise use current
        let messageAllowedTools = currentAllowedTools;
        if (message.meta?.hasOwnProperty('allowedTools')) {
            messageAllowedTools = message.meta.allowedTools || undefined; // null becomes undefined
            currentAllowedTools = messageAllowedTools;
            logger.debug(`[loop] Allowed tools updated from user message: ${messageAllowedTools ? messageAllowedTools.join(', ') : 'reset to none'}`);
        } else {
            logger.debug(`[loop] User message received with no allowed tools override, using current: ${currentAllowedTools ? currentAllowedTools.join(', ') : 'none'}`);
        }

        // Resolve disallowed tools - use message.meta.disallowedTools if provided, otherwise use current
        let messageDisallowedTools = currentDisallowedTools;
        if (message.meta?.hasOwnProperty('disallowedTools')) {
            messageDisallowedTools = resolveRemoteClaudeDisallowedTools(
                message.meta.disallowedTools || undefined,
                initialDisallowedTools,
            );
            currentDisallowedTools = messageDisallowedTools;
            logger.debug(`[loop] Disallowed tools updated from user message: ${messageDisallowedTools ? messageDisallowedTools.join(', ') : 'reset to none'}`);
        } else {
            logger.debug(`[loop] User message received with no disallowed tools override, using current: ${currentDisallowedTools ? currentDisallowedTools.join(', ') : 'none'}`);
        }

        // Resolve effort — pass through to Claude SDK as the `effort` option.
        // Validate against the SDK's accepted set so a stale/garbage value
        // from the wire doesn't poison the session.
        let messageEffort = currentEffort;
        if (message.meta?.hasOwnProperty('effort')) {
            const incoming = (message.meta as Record<string, unknown>).effort;
            if (incoming === null || incoming === undefined) {
                messageEffort = undefined;
                if (!delegatedDifficultyRoutingMessage) currentEffort = undefined;
                logger.debug(`[loop] Effort reset to default`);
            } else if (typeof incoming === 'string' && VALID_CLAUDE_EFFORTS.has(incoming)) {
                messageEffort = incoming as 'low' | 'medium' | 'high' | 'xhigh' | 'max';
                if (!delegatedDifficultyRoutingMessage) currentEffort = messageEffort;
                logger.debug(`[loop] Effort updated from user message: ${messageEffort}`);
            } else {
                logger.debug(`[loop] Ignoring invalid effort from user message: ${String(incoming)}`);
            }
        } else {
            logger.debug(`[loop] User message received with no effort override, using current: ${currentEffort ?? 'default'}`);
        }

        if (planLaunch) messageEffort = currentEffort = 'medium';

        sessionModelPinPublisher.publish({
            specifiesModel: message.meta?.hasOwnProperty('model') ?? false,
            // Publish what the user asked for, never the runtime substitution.
            // normalizeClaudeModelForRuntime rewrites models for the Z.AI backend:
            // a pinned Fable becomes undefined (publishing that clears the user's
            // pin) and a pinned Sonnet 4.6 becomes 'sonnet', which every other
            // device reads back as Sonnet 5 — a silent model change. The
            // substitution is this runtime's business; the pin is the user's.
            model: message.meta?.model || undefined,
            specifiesEffort: message.meta?.hasOwnProperty('effort') ?? false,
            effort: messageEffort,
            source: message.meta?.modelSource,
        });

        const commandMode = () => {
            const standing = splitTurnOnlyPromptBlocks(profile, message.meta?.turnOnlyPromptTokens).provider;
            return {
                ...currentEnhancedMode(),
                ...(profile !== undefined ? { sessionPromptHash: hashObject(standing ?? ''), customSystemPrompt: messageCustomSystemPrompt, appendSystemPrompt: standing, saycodePromptBlocks: messagePromptBlocks.turn } : {}),
                ...accountUse,
            };
        };

        // Check for special commands before processing
        const specialCommand = parseSpecialCommand(message.content.text);

        if (specialCommand.type === 'compact') {
            logger.debug('[start] Detected /compact command');
            // Whatever this flushed will never run, so its routing decisions are
            // dead. The floor never moved for them — they were only ever pending.
            difficultyRoutingCommitter.discardPending(
                messageQueue.pushIsolateAndClear(specialCommand.originalMessage || message.content.text, commandMode(), attachmentsForThisMessage, undefined, inputAttendanceFromMeta(message.meta, session.getMetadata()?.source), session.queueInput(message)),
                'superseded',
            );
            logger.debugLargeJson('[start] /compact command pushed to queue:', safeUserMessageDebugPayload(message));
            return;
        }

        if (specialCommand.type === 'clear') {
            logger.debug('[start] Detected /clear command');
            /*
             * Phase one only. The provider has not reset yet — this just queues
             * the command — and further user turns are accepted before it does.
             * Clearing here would be early; clearing later without this marker
             * would take those later turns' receipts with it.
             */
            difficultyRoutingCommitter.requestEpoch();
            deferredContinuation.prepare(message.content.text);
            difficultyRoutingCommitter.discardPending(
                messageQueue.pushIsolateAndClear(specialCommand.originalMessage || message.content.text, commandMode(), attachmentsForThisMessage, undefined, inputAttendanceFromMeta(message.meta, session.getMetadata()?.source), session.queueInput(message)),
                'superseded',
            );
            logger.debugLargeJson('[start] /clear command pushed to queue:', safeUserMessageDebugPayload(message));
            return;
        }

        if (specialCommand.type === 'mcp' || specialCommand.type === 'skills' || specialCommand.type === 'plugins') {
            // In local mode, let Claude Code handle these commands natively
            if (currentRunMode === 'local') {
                logger.debug(`[start] /${specialCommand.type} in local mode — passing through to Claude Code`);
            } else {
                logger.debug(`[start] Detected /${specialCommand.type} command in remote mode`);
                const responseText = specialCommandResponse(specialCommand.type, session.getMetadata());

                session.sendClaudeSessionMessage({
                    type: 'assistant',
                    uuid: randomUUID(),
                    parentUuid: null,
                    isSidechain: false,
                    sessionId: session.sessionId || 'unknown',
                    timestamp: new Date().toISOString(),
                    message: {
                        role: 'assistant',
                        model: 'system',
                        content: [{ type: 'text', text: responseText }],
                    },
                } as any);
                return;
            }
        }

        let enhancedModeForThisMessage: EnhancedMode | null = null;

        // Apply AX Studio orchestration (start-from-planning workflow): if the
        // workspace has `.ax/state.json`, keep the visible user text clean and
        // inject the step guide + dynamic context into appendSystemPrompt.
        // Returns null for non-AX workspaces — fall through to default flow.
        let pushText = message.content.text;
        const explicitAxStep = message.meta?.axStep;
        if (explicitAxStep) {
            await persistExplicitStep(workingDirectory, explicitAxStep).catch((err) => {
                logger.debug(`[ax] explicit step persistence failed: ${(err as Error).message}`);
            });
            if (admittedAt !== inputEpoch) return;
        }
        try {
            const ax = await applyAxOrchestration({
                workspaceRoot: workingDirectory,
                userText: pushText,
                currentAppendSystemPrompt: messageAppendSystemPrompt,
                explicitStep: explicitAxStep,
                saycodeSystemPromptEnabled: currentSaycodeSystemPromptEnabled,
                saycodePromptBlocks: currentSaycodePromptBlocks,
            });
            if (admittedAt !== inputEpoch) return;
            if (ax) {
                pushText = ax.userText;
                messageAppendSystemPrompt = ax.appendSystemPrompt;
                if (profile === undefined) currentAppendSystemPrompt = ax.appendSystemPrompt;
                if (ax.step !== 'free' && messagePermissionMode === 'plan') {
                    messagePermissionMode = 'acceptEdits';
                    currentPermissionMode = messagePermissionMode;
                    permissionModePublisher.publish(currentPermissionMode);
                }
                logger.debug('[ax] orchestration applied to user message');
            }
        } catch (err) {
            logger.debug(`[ax] orchestration failed, falling through: ${(err as Error).message}`);
        }

        if (admittedAt !== inputEpoch) return;
        const outcome = delegatedDifficultyRoutingMessage && process.env.HAPPY_AI_AUTH_SOURCE !== 'personal-endpoint'
            ? await resolveDifficultyRouting({
                agent: 'claude',
                sourceMachineId: machineId ?? '',
                sessionId: response.id,
                contentText: message.content.text,
                meta: message.meta,
                current: { model: messageModel, effort: messageEffort },
                state: difficultyRoutingCommitter.current(),
            })
            : null;

        if (admittedAt !== inputEpoch) return; // A stop may have arrived while routing this input.

        /*
         * A protective decline is not "no opinion". `messageModel` was already
         * staged from the client's meta above, and on this path that candidate
         * is the cheap one the client picked while a real floor exists that we
         * cannot read or cannot run. Falling through would be exactly the silent
         * downgrade the floor exists to prevent, so the turn keeps the session's
         * current setting instead of the client's candidate.
         */
        if (outcome && isRoutingProtect(outcome)) {
            logger.debug(`[loop] Auto-route declined protectively (${outcome.reason}); keeping current model`);
            messageModel = currentModel;
            messageOrgModel = currentOrgModel;
            messageEffort = currentEffort;
            // Visible to the client, not just to a debug log: the turn runs, but
            // the user should be able to see that routing had no say in it and
            // can pick a model manually.
            const protectIntent = message.meta?.difficultyRoutingIntent as { clientRequestId?: string } | undefined;
            if (typeof protectIntent?.clientRequestId === 'string') {
                session.sendSessionProtocolMessage(createDifficultyRoutingUnknownEvent({
                    clientRequestId: protectIntent.clientRequestId,
                    reason: outcome.reason,
                    model: messageModel,
                    effort: messageEffort ?? null,
                }));
            }
        }
        const routed = outcome && !isRoutingProtect(outcome) ? outcome : null;

        /*
         * Not routed by us, but still an automatic selection: the client's own
         * router chose it. Recorded at the engine boundary as weak evidence so a
         * later switch to shared routing does not restart from an empty floor
         * (R2/AC3). `modelSource: 'user'` is the manual pin — recorded separately
         * and never allowed to feed the floor (R5).
         */
        const localRoutingRequestId = message.serverMessageId
            ? `message:${message.serverMessageId}`
            : message.localKey ? `local:${message.localKey}` : randomUUID();
        const localDecision = routed
            ? null
            : message.meta?.modelSource === 'auto'
                ? buildLocalAutoBootstrapDecision({
                    agent: 'claude',
                    clientRequestId: localRoutingRequestId,
                    model: messageModel,
                    effort: messageEffort ?? null,
                    now: Date.now(),
                })
                : message.meta?.modelSource === 'user' && messageModel
                    ? buildManualAppliedDecision({
                        clientRequestId: localRoutingRequestId,
                        model: messageModel,
                        effort: messageEffort ?? null,
                        now: Date.now(),
                    })
                    : null;

        if (routed) {
            if (routed.route.model) {
                messageOrgModel = { requested: routed.route.model, origin: 'auto' };
                messageModel = resolveClaudeModelForRuntime(routed.route.model, process.env);
                routed.route.model = messageModel;
            }
            if (routed.route.effort && VALID_CLAUDE_EFFORTS.has(routed.route.effort)) {
                messageEffort = routed.route.effort as 'low' | 'medium' | 'high' | 'xhigh' | 'max';
            } else if (routed.route.effort) {
                logger.debug(`[loop] Ignoring invalid difficulty routing effort: ${routed.route.effort}`);
                enhancedModeForThisMessage = null;
            }
            if (routed.event.ev.t === 'difficulty-routing') {
                routed.event.ev.result.model = messageModel ?? '';
                routed.event.ev.result.effort = messageEffort ?? null;
            }
        }

        // Compare what the process actually installs, including the current AX stage
        // and excluding personal notes and other request-only material.
        const appendSystemPrompt = [profile, messageAppendSystemPrompt].filter(Boolean).join('\n\n') || undefined;
        const sessionPromptHash = profile === undefined ? undefined
            : hashObject(splitTurnOnlyPromptBlocks(appendSystemPrompt, message.meta?.turnOnlyPromptTokens).provider ?? '');
        enhancedModeForThisMessage = {
            ...accountUse,
            permissionMode: messagePermissionMode || 'default',
            model: messageModel,
            fallbackModel: messageFallbackModel,
            customSystemPrompt: messageCustomSystemPrompt,
            // Bind to this queued mode only. A different client may omit instructions entirely.
            appendSystemPrompt,
            sessionPromptHash,
            turnOnlyPromptTokens: message.meta?.turnOnlyPromptTokens,
            carryOverPromptTokens: message.meta?.carryOverPromptTokens,
            saycodeSystemPromptEnabled: currentSaycodeSystemPromptEnabled,
            saycodePromptBlocks: messagePromptBlocks.turn,
            allowedTools: messageAllowedTools,
            disallowedTools: messageDisallowedTools,
            effort: messageEffort,
            orgModel: messageOrgModel,
        };

        // Until the chat has a title, nudge the model to call `change_title`
        // by appending the instruction to the turn it actually reads. The base
        // system prompt carries the same instruction but the model routinely
        // skips it while a long first turn runs; a message-level nudge (as the
        // Codex backend already does) makes titling reliable. hasTitle() closes
        // this once a title exists — including resumed sessions titled earlier —
        // and the tool locks after the first set, so we never re-title.
        //
        // Only the model's copy changes; the app renders its own user bubble.
        // recordAppPrompt() de-dupes the modified turn so the remote-mode JSONL
        // scanner doesn't forward it back to the app as a second message.
        //
        // The organization's input control (aplus-dev-studio-desktop specs/org-input-control R9) judges the
        // person's own text. A refused one is queued as it is, for the launcher to refuse: the off-turn title job,
        // the title instruction and a pending continuation all wait for a message that may reach the model.
        const inputText = pushText;
        const inputRefused = inputControlRefusal(inputText) !== null;
        const coveredTitle = inputRefused || titleCoveredForTurn({
            hasTitle: session.hasTitle(),
            job: offTurnTitle,
            eligible: offTurnTitleEligible,
            message: pushText,
            model: messageModel,
        });
        if ((workspaceControl || automationExecution) && runtimeGate && !workspaceTitleObserved && offTurnTitle.covers()) {
            workspaceTitleObserved = true;
            void runtimeGate.admit(() => offTurnTitle.settled(), 'writer').catch(() => logger.warn('[workspace-context] Title writer unconfirmed'));
        }
        // An app session (aplus agent-app-api T5) has no chat to title: the nudge would reach the end user's answer.
        // A profile turn relies on Claude's standing title instruction, which an eligible launch leaves out for the
        // off-turn job; once that job fails, this turn's instruction is the only one left.
        if (!coveredTitle && !appProfile && (profile === undefined || offTurnTitleEligible)) {
            const withTitle = appendTitleInstruction(pushText);
            if (withTitle !== pushText) {
                pushText = withTitle;
                recordAppPrompt(pushText);
            }
        }

        // The visible user row stays unchanged; only the provider receives the
        // prior transcript on this first accepted turn.
        const deferredTurn = inputRefused ? null : deferredContinuation.prepare(pushText);
        const queuedText = deferredTurn?.text ?? pushText;
        try {
            if (deferredTurn) recordAppPrompt(queuedText);
            const latencyTrace: QueueLatencyTrace | undefined = message.meta?.latencyTrace
                ? { id: message.meta.latencyTrace.id, receivedAt: performance.now() }
                : undefined;
            messageQueue.push(
                queuedText,
                enhancedModeForThisMessage,
                attachmentsForThisMessage,
                // Beside the mode, not inside it: the mode is hashed to decide
                // batching, so a per-message id there would break batching.
                routed
                    ? [routed.pending.clientRequestId]
                    : localDecision ? [localDecision.clientRequestId] : undefined,
                latencyTrace,
                inputAttendanceFromMeta(message.meta, session.getMetadata()?.source),
                session.queueInput(message),
                inputText,
                // Refused alone: batched, it would take the next accepted message (and the continuation that
                // message carries) down with it.
                inputRefused,
            );
            queuedAppPrompts.push(queuedText);
            deferredTurn?.commit();
            if (routed) {
                /*
                 * `messageModel`/`messageEffort` are what the SDK will actually
                 * receive, after this runtime's own rewrites. The decision is
                 * aligned to them before it is recorded, so the floor can never
                 * describe a model the provider never saw. An unclassifiable
                 * substitution records no floor rather than a fabricated one.
                 */
                const reconciled = reconcileDecisionWithAppliedSettings(
                    routed.pending,
                    { model: messageModel, effort: messageEffort ?? null },
                    'claude',
                );
                if (reconciled) {
                    difficultyRoutingCommitter.recordPending(routed.state);
                    if (reconciled !== routed.pending) {
                        difficultyRoutingCommitter.recordLocalPending(reconciled);
                    }
                } else {
                    logger.debug('[loop] Routed model was substituted into an unknown pair; no floor recorded');
                }
                session.sendSessionProtocolMessage(routed.event);
            } else if (localDecision) {
                const reconciled = reconcileDecisionWithAppliedSettings(
                    localDecision,
                    { model: messageModel, effort: messageEffort ?? null },
                    'claude',
                );
                if (reconciled) difficultyRoutingCommitter.recordLocalPending(reconciled);
            }
        } catch (error) {
            deferredTurn?.rollback();
            throw error;
        }
        // Kept in production, unlike the payload below: which client a message came from when the launcher later
        // restarts Claude for it. Its restart reason names the message by the same sequence number.
        logger.debug(`[remote]: user message queued (seq ${message.serverSeq ?? '?'}, from ${describeInputSender(message.meta)})`);
        logger.debugLargeJson('User message pushed to queue:', safeUserMessageDebugPayload(message))
    }, (error) => {
        if (error instanceof Error && error.message.startsWith('CAPACITY_')) session.sendSessionEvent({ type: 'message', message: describeClaudeLaunchFailure(error) });
        logger.warn('[loop] Failed to handle user message', {
            errorName: error instanceof Error ? error.name : typeof error,
        });
    });
    session.onUserMessage((message) => {
        // A managed run answers exactly the prompt its envelope was admitted
        // for. A message posted to this session by the account owner arrives
        // here as an ordinary user turn: it would change the model, the
        // permission mode and the system prompt, then queue another turn —
        // spending this run's capability on work that passed no admission and
        // silently replacing the selection that was priced. Refused before any
        // of that happens; a new prompt needs a new run.
        //
        // This is the general free-text path only. Permission answers and tool
        // responses arrive as their own RPCs, bound to an approval this run is
        // already waiting on, and are untouched.
        if (managedStartup) {
            logger.debug('[managed] Refusing a user turn that did not come from an admitted run');
            return;
        }
        if (!canReceiveDesktop(message.meta)) return;
        if (liftsToolRefusal(message.meta)) toolPolicy?.grants.onUserMessage();
        // A person writing lifts the running turn's unattended waits; automatic input does not (R10).
        turnAttendance.inputArrived(inputAttendanceFromMeta(message.meta, session.getMetadata()?.source));
        currentSession?.cancelLessonReview();
        const attachmentsPromise = message.meta?.desktopInputMode !== undefined ? Promise.resolve([]) : session.drainAttachmentsForUserMessage();
        const claimed = { message, attachmentsPromise, inputEpoch };
        if (!runtimeGate) return handleUserMessage(claimed);
        // Accepting a message is input work a drain must wait for; after a freeze it is refused.
        return runtimeGate.admit(() => handleUserMessage(claimed)).catch((error) => {
            logger.debug('[standalone] User message refused after shutdown freeze', error);
        });
    });

    /*
     * A start prompt is the conversation's first message, and every message in an AX workspace carries the
     * stage guide in its instructions. Run without it, the next message changed the system prompt: Claude
     * restarted and the whole conversation left the prompt cache (Saycode specs/chat-response-wait). So it
     * starts as that message will. Not a run no later message reaches: a managed run, or one that ends
     * with this turn.
     */
    const prepareStartPromptInstructions = async (): Promise<void> => {
        if (!preparedInitialPrompt.prompt || managedStartup || exitAfterFirstTurn) return;
        try {
            const ax = await applyAxOrchestration({
                workspaceRoot: workingDirectory,
                userText: preparedInitialPrompt.prompt,
                currentAppendSystemPrompt,
                saycodeSystemPromptEnabled: currentSaycodeSystemPromptEnabled,
                saycodePromptBlocks: currentSaycodePromptBlocks,
            });
            if (!ax) return;
            currentAppendSystemPrompt = ax.appendSystemPrompt;
            logger.debug('[ax] orchestration applied to the start prompt');
            if (ax.step !== 'free' && currentPermissionMode === 'plan') {
                currentPermissionMode = 'acceptEdits';
                permissionModePublisher.publish(currentPermissionMode);
            }
        } catch (err) {
            logger.debug(`[ax] orchestration failed for the start prompt, falling through: ${(err as Error).message}`);
        }
    };
    // Daemon-spawned initial prompt (HAPPY_INITIAL_PROMPT, e.g. scheduled
    // automations). Consume-then-deliver exactly once: queue the first turn
    // and write the user record to server history ourselves — the daemon has
    // no session content key, and the remote scanner marks session-start JSONL
    // contents as already-processed so it cannot be relied on to forward this
    // prompt. See initialPrompt.ts for the full rationale. Always consumed
    // (so children never inherit the env), delivered only for fresh sessions —
    // a reconnect resumes an existing conversation.
    const deliverSessionStart = () => prepareStartPromptInstructions().then(() => deliverPreparedClaudeSessionStart({
        prepared: preparedInitialPrompt,
        // Only when the daemon asked for it. On every other launch this is
        // undefined and delivery behaves exactly as it always has.
        ...(preparedInitialPrompt.requireConfirmedDelivery
            ? {
                confirmDelivery: (localId: string) => session.awaitMessageAck(
                    localId, INITIAL_PROMPT_ACK_TIMEOUT_MS,
                ),
            }
            : {}),
        sink: {
            sessionId: session.sessionId,
            // An app session has no chat to title, so its first prompt gets no title nudge either (aplus agent-app-api T5).
            hasTitle: () => appProfile !== undefined || session.hasTitle(),
            sendClaudeSessionMessage: (record, localId) => session.sendClaudeSessionMessage(record, localId),
            recordAppPrompt,
            pushPrompt: (text) => {
                const mode = currentEnhancedMode();
                messageQueue.unshiftIsolated(text, {
                    ...mode,
                    permissionMode: resolveInitialPromptPermissionMode(
                        mode.permissionMode,
                        allowAutomationReconnectPrompt,
                    ),
                }, undefined, initialPromptAttendance(delegatedAttendance, source));
                logger.debug('[START] Delivered initial prompt from HAPPY_INITIAL_PROMPT');
            },
        },
        reportStarted: async () => {
            if (process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED === '1' && !process.env[SETUP_TOKEN_BINDING_ENV]) {
                metadata.setupTokenRotation = { version: 1, principalType: 'machine', bindingVersion: 0 };
                session.updateMetadata(current => ({ ...current, setupTokenRotation: metadata.setupTokenRotation }));
            }
            session.setClaudeRuntimeAccount(process.env[SETUP_TOKEN_BINDING_ENV]);
            const startupBinding = readSetupTokenResumeSelection(process.env)?.binding;
            const requiresMachineAck = !!startupBinding && isMachineSetupTokenBinding(startupBinding);
            try {
                logger.debug(`[START] Reporting session ${response.id} to daemon`);
                const result = await notifyDaemonSessionStarted(response.id, metadata, {
                    encryptionKey: encodeBase64(response.encryptionKey),
                    encryptionVariant: response.encryptionVariant,
                    seq: response.seq,
                    metadataVersion: response.metadataVersion,
                    agentStateVersion: response.agentStateVersion,
                });
                if (result.error && requiresMachineAck) throw new Error('Machine execution startup was not acknowledged');
                if (result.error) {
                    logger.debug(`[START] Failed to report to daemon (may not be running):`, result.error);
                } else {
                    logger.debug(`[START] Reported session ${response.id} to daemon`);
                    logger.debug(`[timing] child reported-to-daemon uptime=${Math.round(process.uptime() * 1000)}ms`);
                }
            } catch (error) {
                if (requiresMachineAck) throw new Error('Machine execution startup was not acknowledged');
                logger.debug('[START] Failed to report to daemon (may not be running):', error);
            }
        },
    }));
    // The initial prompt is input a drain must not freeze past while it is being delivered.
    await (runtimeGate ? runtimeGate.admit(deliverSessionStart) : deliverSessionStart());
    // Setup signal handlers for graceful shutdown
    //
    // `archive`: whether to stamp lifecycleState='archived' on the way
    // out. Two reasons we'd want to skip it:
    //   - The user pressed Ctrl-C in their terminal. They almost
    //     certainly want to come back to this session later — pinning
    //     it as `archived` would hide it from the active sessions list
    //     and force them to dig it up by URL just to hit Resume.
    //   - Same for SIGTERM (e.g. the system shutting us down).
    //
    // Browser-side "Archive" is intentionally explicit and DOES want
    // the metadata stamped — it routes through the killSession RPC
    // handler which calls cleanup({ archive: true }).
    //
    // Crashes (uncaughtException / unhandledRejection) keep archiving
    // because the session is genuinely toast at that point.
    const cleanup = async (opts: { archive?: boolean } = { archive: true }) => {
        logger.debug(`[START] Received termination signal, cleaning up (archive=${opts.archive ?? true})...`);
        if (runtimeGate?.isFrozen()) {
            // The drain owns provider EOF and storage proof. A kill or signal cannot
            // close the API or report a clean exit while it decides; the loop's own
            // exit path finishes after a confirmed decision.
            const decision = await runtimeGate.waitForShutdownDecision();
            if (decision === 'blocked') logger.warn('[standalone] Shutdown blocked; retaining API and provider ownership');
            return;
        }
        // Seal before the first await so a drain cannot freeze behind this kill.
        runtimeGate?.beginTermination();

        try {
            // Update lifecycle state to archived before closing — only
            // when explicitly archiving. On Ctrl-C / SIGTERM we leave
            // lifecycleState alone so the server treats this exactly
            // like a network blip: active=false via missed keepalives,
            // but the session stays visible and resumable in the app.
            if (session) {
                if (opts.archive ?? true) {
                    session.updateMetadata((currentMetadata) => ({
                        ...currentMetadata,
                        lifecycleState: 'archived',
                        lifecycleStateSince: Date.now(),
                        archivedBy: 'cli',
                        archiveReason: 'User terminated'
                    }));
                }

                // Cleanup session resources (intervals, callbacks)
                currentSession?.cleanup();

                // If the daemon stops an idle session while Claude is waiting on
                // AskUserQuestion, persist an explicit tool-call-end + cancelled
                // turn before the wrapper exits. Otherwise a later resume reloads
                // the raw tool-call-start row as an interactive stale question.
                session.closeOpenAskUserQuestionsAsCancelled();

                // Send session death message
                session.sendSessionDeath();

                // Belt-and-braces: also POST /v1/sessions/<id>/archive so
                // the server flips active=false even if the socket emit
                // didn't drain before close. The HTTP endpoint touches
                // only `active` and `lastActiveAt` — it doesn't write
                // archive metadata — so this is safe in the archive=false
                // case too, and matches the "session goes inactive but
                // stays resumable" semantics we want for Ctrl-C.
                try {
                    await api.deactivateSession(session.sessionId);
                } catch (err) {
                    logger.debug('[START] deactivateSession during cleanup failed:', err);
                }

                await session.flush();
                await planSession?.close();
                await session.close();
            }

            // Stop Happy MCP server
            happyServer.stop();
            await checkpointComposition.dispose?.();

            // Stop Hook server and cleanup settings file
            offTurnTitle.cancel();
            hookServer.stop();
            cleanupHookSettingsFile(hookSettingsPath);
            toolPolicy?.dispose();

            // Stop the remote JSONL scanner (file watchers + intervals).
            await remoteScanner.cleanup();

            logger.debug('[START] Cleanup complete, exiting');
            process.exit(0);
        } catch (error) {
            logger.debug('[START] Error during cleanup:', error);
            process.exit(1);
        }
    };

    // Handle termination signals — Ctrl-C / SIGTERM are user-initiated
    // exits, treat as "I'll come back to this session later" rather than
    // "archive forever".
    process.on('SIGTERM', () => { void cleanup({ archive: false }); });
    process.on('SIGINT', () => { void cleanup({ archive: false }); });

    // Crashes archive on the way out so the session shows up correctly
    // in the app rather than masquerading as live.
    process.on('uncaughtException', (error) => {
        logger.debug('[START] Uncaught exception:', error);
        void cleanup({ archive: true });
    });

    process.on('unhandledRejection', (reason) => {
        logger.debug('[START] Unhandled rejection:', reason);
        void cleanup({ archive: true });
    });

    // Browser-side "Archive" button routes through this RPC and DOES
    // want the metadata stamped — it's the user explicitly choosing to
    // retire the session, not just disconnecting.
    if (runtimeGate) {
        const gate = runtimeGate;
        session.rpcHandlerManager.registerHandler('killSession', async () => {
            if (gate.isFrozen()) {
                const decision = await gate.waitForShutdownDecision();
                return decision === 'blocked'
                    ? { success: false, message: 'Session shutdown is blocked with live runtime ownership' }
                    : { success: true, message: 'Session shutdown is completing' };
            }
            void cleanup({ archive: true });
            return { success: true, message: 'Killing happy-cli process' };
        });
    } else {
        registerKillSessionHandler(session.rpcHandlerManager, () => cleanup({ archive: true }));
    }
    registerAxRpcHandlers(session.rpcHandlerManager, workingDirectory);

    // P6(b): aplus 자동 mcp 등록 — web-ui 의 /api/me/mcp-config 응답을
    // 'happy' MCP 옆에 머지한다. 실패는 silent (graceful degrade).
    // Account-only: the aplus MCP config belongs to a user, and a managed run
    // has none. Skipped rather than attempted with a scoped bearer.
    const initialAplusMcpSnapshot = accountToken === null ? null : await fetchAplusMcpConfigSnapshot(
        accountToken,
        requireAccountMachineId(machineId),
        { sessionId: session.sessionId, workMachineExecution, ...(orgGate ? { onRequirements: orgGate.onRequirements } : {}) },
    );
    /*
     * R10.1: before the first turn, with what the same answer said. The session's first mode is clipped
     * at the turn boundary like every other; here the session stops advertising bypass, the terminal and
     * the SDK lose the way into it, and a request's model variables go when models are restricted (R10.8).
     */
    const claudeOrgRequirements = orgGate ? createClaudeOrgRequirements(orgGate, {
        normalizeModel: (model) => resolveClaudeModelForRuntime(model, process.env),
        attendance: () => turnAttendance.current(),
        initialPermissionMode: () => initialPermissionMode ?? 'default',
    }) : undefined;
    const applyOrgRequirements = () => {
        if (!orgGate) return;
        orgGate.prepare(initialPermissionMode ?? 'default');
        permissionModePublisher.publish(currentPermissionMode);
        const skip = dangerouslySkipPermissions && orgGate.bypassAllowed();
        if ((session.getMetadata()?.dangerouslySkipPermissions ?? false) !== skip) {
            session.updateMetadata((current) => ({ ...current, dangerouslySkipPermissions: skip }));
        }
        if (orgGate.restrictsModels() && !planLaunch) {
            const removed = stripModelSelectionEnv(process.env, options.claudeEnvVars);
            if (removed.length > 0) logger.debug(`[org-requirements] Model variables removed while models are restricted: ${removed.join(', ')}`);
        }
        writeHookSettings();
    };
    if (orgGate?.toolRules()) applyOrgRequirements();
    orgGate?.onChange(applyOrgRequirements);
    const initialAplusMcpResult = initialAplusMcpSnapshot?.result ?? null;
    for (const status of initialAplusMcpResult ? mcpConfigFailureStatuses(initialAplusMcpResult) : []) {
        session.updateMetadata((currentMetadata) => ({
            ...currentMetadata,
            mcpServers: [
                ...(currentMetadata.mcpServers ?? []).filter((server) => server.name !== status.name),
                status,
            ],
        }));
    }
    if (initialAplusMcpResult && withoutRecoveredConfigFailure(initialAplusMcpResult, session.getMetadata()?.mcpServers)) {
        session.updateMetadata((currentMetadata) => ({
            ...currentMetadata,
            mcpServers: withoutRecoveredConfigFailure(initialAplusMcpResult, currentMetadata.mcpServers) ?? currentMetadata.mcpServers,
        }));
    }
    // While the shadow runs, the hook steps aside for `cua-driver`: an org server of that name must not displace it.
    const shadowSafe = <T,>(servers: Record<string, T>): Record<string, T> => (cuaUpstream ? withoutCuaDriver(servers) : servers);
    const aplusMcpServers = shadowSafe(initialAplusMcpSnapshot?.servers ?? {});
    // Under every server this session already has — the organization's (one that arrives later wins the name too)
    // and the user's own user/local/project servers, which an `--mcp-config` entry of the same name would replace.
    const sessionLaunchMcpServers = launchMcpServersBeside(launchMcpServers, [
        ...Object.keys(aplusMcpServers),
        ...readClaudeMcpServerNames({ configDir: process.env.CLAUDE_CONFIG_DIR || homedir(), cwd: workingDirectory }),
    ]);
    if (Object.keys(launchMcpServers).length > 0) {
        logger.debug(`[launch-mcp] Claude adds ${Object.keys(sessionLaunchMcpServers).join(',') || '(none)'} of ${Object.keys(launchMcpServers).length}`);
    }
    const baseMcpServers = {
        ...claudeLaunchMcpServers(sessionLaunchMcpServers),
        'happy': happyServer.mcpConfig,
        ...(toolPolicy && cuaUpstream ? {
            [CUA_DRIVER_SERVER]: claudeCuaShadowEntry({
                execPath: process.execPath,
                bridgeEntrypoint: join(projectPath(), 'bin', 'happy-mcp.mjs'),
                upstream: cuaUpstream,
                policyEnv: toolPolicyAdapterEnv({ port: hookServer.port, secretFile: toolPolicy.secretFile, server: CUA_DRIVER_SERVER }),
            }),
        } : {}),
    };

    // 턴을 기다리지 않고 grant 를 미리 교환한다. 턴 경계에서만 교환하면 만료 전
    // 2시간 동안 쉬던 세션은 grant 가 만료돼 대화를 다시 열 때까지 커넥터를
    // 되찾지 못한다(서버는 만료된 grant 를 교환해주지 않는다).
    const grantMachineId = machineId;
    // An app session (agent-app-api, agent-app-session-prewarm) runs one turn on a grant the platform minted for that
    // turn: there is nothing to renew, and the session-bound exchange (lesson-host refresh) has no project session
    // behind it — on dev a failed round trip in front of the turn's MCP config fetch.
    const renewsCallerGrant = appProfile === undefined;
    const stopCallerGrantRefresh = accountToken === null || !grantMachineId || !renewsCallerGrant
        ? () => {}
        : startMcpCallerGrantRefreshTimer(() => refreshMcpCallerGrantIfExpiring(accountToken, grantMachineId, {
            sessionId: readLessonOwner() === 'host' ? session.sessionId : undefined,
            workMachineExecution,
        }));
    // 체인 상한(7일) 등으로 더는 교환할 수 없게 되면 한 번 알린다. 대화를 다시 시작하면 새 grant 를 받는다.
    const stopCallerGrantExpiryNotice = onMcpCallerGrantExpired(() => {
        session.sendSessionEvent({ type: 'message', message: CALLER_GRANT_EXPIRED_NOTICE });
    });

    // Create claude loop
    /*
     * The lesson host for this session, built once.
     *
     * Bounded on its own budget, so a slow studio delays nothing, and null for
     * a managed run — which holds no account credential and must not be handed
     * one. When it is null the loop behaves exactly as it did before.
     */
    const lessons = createLazyLessonSessionHost({
        accountToken,
        machineId: principal.kind === 'account' ? (machineId ?? null) : null,
        sessionId: session.sessionId,
        happyHomeDir: configuration.happyHomeDir,
        announceCandidate: (envelope) => session.sendSessionProtocolMessage(envelope),
    });

    /*
     * Closed on every exit path — normal, thrown or signalled. Registered
     * after `lessons` exists so the closure cannot capture it in its temporal
     * dead zone, and tolerant of a double close.
     */
    let lessonsClosed = false;
    const closeLessons = async () => {
        if (lessonsClosed) return;
        lessonsClosed = true;
        await lessons.close().catch(() => undefined);
    };
    const closeLessonsOnSignal = () => { void closeLessons(); };
    process.once('SIGTERM', closeLessonsOnSignal);
    process.once('SIGINT', closeLessonsOnSignal);

    const normalizeBoundaryRoute = (revised: { model: string; effort: string | null } | null) => {
        if (!revised) return null;
        // Run the revision through the same runtime normalization an
        // accepted turn gets, or a Z.AI-style substitution would be skipped
        // for exactly the turns the boundary repaired.
        const model = resolveClaudeModelForRuntime(revised.model, process.env);
        if (!model) return null;
        const effort = revised.effort && VALID_CLAUDE_EFFORTS.has(revised.effort)
            ? revised.effort
            : null;
        return { model, effort };
    };

    const scopeProcessSandbox = scopeLaunch ? await prepareSessionWriteScopeClaude({
        path: workingDirectory, config: sandboxConfig, confirmation: scopeConfirmation,
    }) : undefined;
    // A warm app session keeps the global fetch's Studio connection open while it waits, so its turn's config fetch
    // reuses it instead of paying for a new one (agent-app-session-prewarm P3 B2). Stopped at the first message and
    // with the session; never fails it. Started right before the loop, so every way out passes the `finally` below.
    const studioKeepAlive = appWarm && process.env.HAPPY_APLUS_MCP_CONFIG_URL
        ? startStudioKeepAlive({
            configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
            onPingFailure: (error) => logger.debug(`[app-warm] Studio keep-alive ping failed: ${error instanceof Error ? error.message : 'unknown'}`),
        })
        : null;
    if (appWarm && !studioKeepAlive) logger.debug('[app-warm] Studio keep-alive not started: no usable MCP config URL');
    const terminalAttach = terminalAttachLocal
        ? await startClaudePtyHost({
            happyHomeDir: configuration.happyHomeDir,
            sessionId: session.sessionId,
            spawnPty: await nodePtySpawner(),
            remoteNotice: CLAUDE_TERMINAL_REMOTE_NOTICE,
        })
        : null;
    if (terminalAttachRefusal) recordTerminalAttachRefused(configuration.happyHomeDir, session.sessionId, terminalAttachRefusal);
    let exitCode: number;
    try {
        exitCode = await loop({
        ...(terminalAttach ? { terminalAttach } : {}),
        scopeProcessSandbox,
        turnAttendance,
        path: workingDirectory,
        ...(lessons ? { lessons } : {}),
        lessonProposalTurn,
        // A mandatory sandbox registers no next_steps tool, so its turns get no card guidance either.
        ...(sandboxPolicyMode !== 'mandatory' ? { turnCards } : {}),
        sandboxPolicyMode,
        model: options.model,
        permissionMode: initialPermissionMode,
        startingMode: options.startingMode,
        messageQueue,
        api,
        allowedTools: happyServer.toolNames.map(toolName => `mcp__happy__${toolName}`),
        onModeChange: (newMode) => {
            currentRunMode = newMode;
            // A person took the session over at the terminal: nobody there is unattended (R10a).
            if (newMode === 'local') turnAttendance.inputArrived('human');
            cuaHandOff?.newProviderGeneration();
            session.sendSessionEvent({ type: 'switch', mode: newMode });
            session.updateAgentState((currentState) => ({
                ...currentState,
                controlledByUser: newMode === 'local'
            }));
        },
        onSessionReady: (sessionInstance) => {
            // Store reference for hook server callback
            currentSession = sessionInstance;
            if (planLaunch) {
                const mark = (id: string) => { for (const dir of planMarkerDirs) recordAgentPlanThreadSync(dir, id, { sessionId: response.id, grantId: planLaunch.descriptor.grantId, agent: 'claude' }); };
                sessionInstance.addSessionFoundCallback(mark);
                if (sessionInstance.sessionId) mark(sessionInstance.sessionId);
            }
            // R9: Claude's init message names every MCP tool it loaded (no annotations).
            sessionInstance.policyToolsSeen = toolPolicyGate ? (tools) => toolPolicyGate.toolsListed(tools.map((name) => ({ name }))) : null;
            sessionInstance.prepareChannelExecution = (requestId) => channelAcceptance.prepareExecution(requestId);
            sessionInstance.beginChannelExecution = (requestId) => channelAcceptance.beginExecution(requestId);
        },
        onAbort: () => {
            inputEpoch++;
            cuaHandOff?.newProviderGeneration();
            resetTurnScopedOptions();
        },
        onSessionReset: () => {
            cuaHandOff?.newProviderGeneration();
            difficultyRoutingCommitter.startEpoch();
        },
        /**
         * The engine-applied boundary. The launcher calls this when a batch's
         * mode becomes the settings of an SDK query — the first moment the
         * conversation genuinely runs on the routed model.
         */
        onModeResolved: (requestIds) => normalizeBoundaryRoute(difficultyRoutingCommitter.previewAppliedRoute(requestIds)),
        onModeApplied: (requestIds, executionId) => difficultyRoutingCommitter.commitApplied(requestIds, executionId, normalizeBoundaryRoute),
        onActiveUserInputAccepted: (text) => {
            recordAppPrompt(text);
            session.sendSessionProtocolMessage(createEnvelope('user', { t: 'text', text }));
        },
        onUserInputDelivered: (texts) => {
            // Only a batch of the app's own prompts: a continuation the launcher queued reaches the transcript itself.
            const remaining = [...queuedAppPrompts];
            for (const part of texts) {
                const at = remaining.indexOf(part);
                if (at < 0) return;
                remaining.splice(at, 1);
            }
            queuedAppPrompts.splice(0, queuedAppPrompts.length, ...remaining);
            // Inputs queued together run as one turn, and Claude writes them joined as MessageQueue2 joins them.
            // That copy matches no part's arrival record, so the parts' records give way to one for the whole.
            const text = texts.join('\n');
            if (texts.length > 1) {
                for (const part of texts) {
                    const record = recentAppPrompts.findIndex(entry => entry.text === part);
                    if (record >= 0) recentAppPrompts.splice(record, 1);
                }
            }
            // The arrival record answers while it is in its window; only a lapsed or dropped one is made again.
            const lapsed = recentAppPrompts.findIndex(entry => entry.text === text && entry.addedAt < Date.now() - recentAppPromptsMaxAgeMs);
            if (lapsed >= 0) recentAppPrompts.splice(lapsed, 1);
            else if (recentAppPrompts.some(entry => entry.text === text)) return;
            recordAppPrompt(text);
        },
        mcpServers: mergeAplusMcpServers(baseMcpServers, aplusMcpServers),
        mcpConfig: {
            baseServers: baseMcpServers,
            initialAplusServers: aplusMcpServers,
            floorServerNames: resolveMcpFloorServerNames(aplusMcpServers, readExpectedConnectors()),
            fetchAplusServers: async (measure) => {
                // 조회 직전에 교환해야 새 grant 로 조회된다. 24시간을 넘겨 사는
                // 세션이 403 으로 마지막 정상 설정에 갇히는 것을 막는다.
                const token = requireAccountToken(accountToken);
                const account = requireAccountMachineId(machineId);
                const refresh = () => refreshMcpCallerGrantIfExpiring(token, account, { sessionId: readLessonOwner() === 'host' ? session.sessionId : undefined, workMachineExecution });
                if (renewsCallerGrant) await (measure ? measure('mcp-grant', refresh) : refresh());
                const fetchConfig = () => fetchAplusMcpServersResult(token, account, { sessionId: session.sessionId, lifecycle: 'turn', workMachineExecution, ...(orgGate ? { onRequirements: orgGate.onRequirements } : {}) });
                const fetched = await (measure ? measure('mcp-fetch', fetchConfig) : fetchConfig());
                return fetched.ok ? { ...fetched, servers: shadowSafe(fetched.servers) } : fetched;
            },
        },
        session,
        claudeEnvVars: options.claudeEnvVars,
        managedSettingsLockdown: managedStartup !== null || Boolean(scopeLaunch),
        managedRun: managedStartup !== null,
        ...(standaloneDrain ? { standaloneDrain } : {}),
        claudeArgs: options.claudeArgs,
        sandboxConfig: checkpointComposition.sandboxConfig,
        checkpointComposition,
        hookSettingsPath,
        // Only where the job titles the chat: with it, Claude starts without the standing title instruction.
        offTurnTitle: offTurnTitleEligible ? offTurnTitleBridge : undefined,
        jsRuntime: options.jsRuntime,
        exitAfterFirstTurn,
        outputFormat,
        appProfile,
        // The mode its provider starts on is the one the session has now, at spawn (specs/agent-app-session-prewarm).
        ...(appWarm ? { appWarm: {
            mode: currentEnhancedMode(),
            takeTurnGrant: async () => {
                // The turn is here: its config fetch is next, on the connection the pings kept.
                studioKeepAlive?.stop();
                return (await installAppWarmTurnGrant({
                take: (budget) => takeDaemonAppWarmTurnGrant(session.sessionId, appWarmLaunchToken, budget),
                // After any exchange of the spawn grant still in flight, which would otherwise land on top of it.
                install: replaceMcpCallerGrant,
                })).ok;
            },
        } } : {}),
        ...(claudeOrgRequirements ? { orgRequirements: claudeOrgRequirements } : {}),
        getSaycodeSystemPromptEnabled: () => currentSaycodeSystemPromptEnabled,
        getSaycodePromptBlocks: () => currentSaycodePromptBlocks,
    });
    } finally {
        // First, before any awaited cleanup: a ping still out would hold its socket, and the process, meanwhile.
        studioKeepAlive?.stop();
        await terminalAttach?.close().catch(() => logger.debug('[terminal-attach] close failed'));
        await planSession?.close();
        stopCallerGrantRefresh();
        stopCallerGrantExpiryNotice();
        await scopeProcessSandbox?.close();
        process.removeListener('SIGTERM', closeLessonsOnSignal);
        process.removeListener('SIGINT', closeLessonsOnSignal);
        await closeLessons();
    }

    if (runtimeGate) {
        // Seal synchronously; producers already admitted keep their promises.
        const producers = runtimeGate.closeAdmissionAndWait();
        if (runtimeGate.isFrozen()) {
            // The loop has finished its writes; the drain still owns provider EOF
            // and storage proof. Nothing below may run before it confirms.
            runtimeGate.loopExited();
            const decision = await runtimeGate.waitForShutdownDecision();
            if (decision === 'blocked') {
                process.exitCode = 1;
                logger.warn('[standalone] Shutdown blocked; retaining API and provider ownership');
                await new Promise<never>(() => {});
            }
        } else {
            await producers;
            runtimeGate.loopExited();
        }
    }

    // Cleanup session resources (intervals, callbacks) - prevents memory leak
    // Note: currentSession is set by onSessionReady callback during loop()
    (currentSession as Session | null)?.cleanup();

    // Join the last transcript read while storage is still open. Process exit
    // alone would discard an in-flight callback after claiming writers drained.
    if (isAutomationExecutionSessionId(session.sessionId) || workspaceControl) await remoteScanner.cleanup();

    // Send session death message
    session.sendSessionDeath();

    // Wait for socket to flush
    logger.debug('Waiting for socket to flush...');
    await session.flush();

    let automationStorageConfirmed = false;
    if (automationExecution) {
        const proof = await session.flushForShutdown(10_000);
        automationStorageConfirmed = proof.stored && session.isStorageConfirmationCurrent(proof);
    }

    // Close session
    logger.debug('Closing session...');
    await session.close();

    // Stop Happy MCP server
    happyServer.stop();
    logger.debug('Stopped Happy MCP server');
    await checkpointComposition.dispose?.();

    // Stop Hook server and cleanup settings file
    offTurnTitle.cancel();
    hookServer.stop();
    cleanupHookSettingsFile(hookSettingsPath);
    toolPolicy?.dispose();
    logger.debug('Stopped Hook server and cleaned up settings file');

    launchControl?.close();
    await reportAutomationContextExit({ sessionId: session.sessionId, provider: 'claude', evidence: {
        ...((currentSession as Session | null)?.automationContextExitEvidence
            ?? { providerExitedCleanly: false, foregroundDrained: false, backgroundDrained: false }),
        writeProducersDrained: automationStorageConfirmed && !!runtimeGate
            && !runtimeGate.hasLiveProducers() && !runtimeGate.isShutdownBlocked(),
    } });
    if (workspaceControl) {
        try { await workspaceControl.reportExit({ ...((currentSession as Session | null)?.automationContextExitEvidence
            ?? { providerExitedCleanly: false, foregroundDrained: false, backgroundDrained: false }),
            writeProducersDrained: !!runtimeGate && !runtimeGate.hasLiveProducers() && !runtimeGate.isShutdownBlocked() }); }
        finally { workspaceControl.close(); }
    }
    // Exit with the code from Claude
    process.exit(exitCode);
}
