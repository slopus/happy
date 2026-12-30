import { ARTIFACT_PROTOCOL, createEnvelope, getAsyncQuestions, type AsyncQuestionAction, type AsyncQuestionResponse } from '@slopus/happy-wire';
import { prepareCodexArtifactScope } from '@/modules/artifacts/turn';
import { nativeLaunchPolicy, nativeCodexMode } from '@/daemon/appDelegation/nativeLaunchPolicy';
import { immediateCodexCommandEnvelopes } from './codexImmediateCommand';
import { createCodexSteerHandler, type CodexSteerRequest, type CodexSteerResponse } from './codexSteerRpc';
import { createComposerPredictionHandlers } from './composerPrediction';
import { ApiClient } from '@/api/api';
import { createSessionArchivedBinder } from '@/api/sessionArchivedHandler';
import {
    CodexAppServerClient,
    isAppServerAvailable,
    resolveCodexAppServerConnection,
    resolveCodexExecutablePath,
} from './codexAppServerClient';
import type {
    GetAccountTokenUsageResponse,
    ListMcpServerStatusResponse,
    Model,
    ReasoningEffort,
    ThreadGoal,
} from './codexAppServerTypes';
import { setCodexServiceTier } from './codexServiceTier';
import { isReasoningEffort } from './reasoningEffort';
import { CodexPermissionHandler } from './utils/permissionHandler';
import { ReasoningProcessor } from './utils/reasoningProcessor';
import { DiffProcessor } from './utils/diffProcessor';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { homedir, hostname } from 'node:os';
import { logger } from '@/ui/logger';
import { Credentials, readSettings } from '@/persistence';
import { initialMachineMetadata } from '@/daemon/machineMetadata';
import { configuration } from '@/configuration';
import packageJson from '../../package.json';
import { createSerializedTaskRunner, MessageQueue2 } from '@/utils/MessageQueue2';
import { isMediaAttachment, type PendingAttachment } from '@/utils/MessageQueue2';
import { isPlaintextMediaEvent, resolveMediaKind, stagedMediaPath, isMediaFileEvent, buildMediaAttachmentFromBytes, cleanupAllStagedMediaAttachments, cleanupMediaAttachments, secureAndRegisterStagedMediaPath } from '@/api/mediaAttachment';
import { buildCodexTurnPayload } from './codexImageInput';
import { projectPath } from '@/projectPath';
import { basename, join } from 'node:path';
import { createSessionMetadata } from '@/utils/createSessionMetadata';
import { startHappyServer } from '@/claude/utils/startHappyServer';
import { selectCodexConfiguration, confirmCodexConfiguration, selectionError, takeIndependentSelection, type SelectionReceipt } from '@/daemon/independentSelection';
import { delegationLaunchContext } from '@/daemon/delegationLaunchContext';
import { createDelegationRetireHandler, finishDelegationRetirement } from '@/daemon/delegation/journal';
import { MessageBuffer } from "@/ui/ink/messageBuffer";
import { trimIdent } from "@/utils/trimIdent";
import { getWorkerInstanceId, notifyDaemonSessionStarted } from "@/daemon/controlClient";
import { scheduledTaskControlProof } from '@/daemon/scheduledTasks/mcpControlHandler';
import { encodeBase64, decodeBase64 } from '@/api/encryption';
import type { Metadata, Session as ApiSession } from '@/api/types';
import { registerKillSessionHandler } from "@/claude/registerKillSessionHandler";
import { connectionState } from '@/utils/serverConnectionErrors';
import { setupOfflineReconnection } from '@/utils/setupOfflineReconnection';
import type { PermissionMode } from '@/api/types';
import type { ApiSessionClient } from '@/api/apiSession';
import { isRemoteCodexPermissionMode, normalizeCodexPermissionMode, resolveCodexExecutionPolicy } from './executionPolicy';
import { scheduledLaunchPermission, assertScheduledRuntimeSupported, consumeScheduledInitialTitle } from '@/daemon/scheduledTasks/permissions';
import {
    isTerminalCodexTurn,
    mapCodexMcpMessageToSessionEnvelopes,
    mapCodexProcessorMessageToSessionEnvelopes,
    rebuildCodexMcpAppBindings,
} from './utils/sessionProtocolMapper';
import { McpAppBindingRegistry } from './mcpApps/McpAppBindingRegistry';
import { registerMcpAppRpcHandlers } from './mcpApps/registerMcpAppRpcHandlers';
import { rebindMcpAppRpcHandlersOnSessionSwap } from './mcpApps/mcpAppRpcSessionLifecycle';
import { formatCodexEventForLog } from './codexEventLog';
import { resumeExistingThread } from './resumeExistingThread';
import { mapCodexHistoryWithImages } from './codexHistoryImages';
import { emitReadyIfIdle } from './emitReadyIfIdle';
import { enqueueCodexUserText } from './codexClearCommand';
import {
    buildCodexTurnPrompt,
    createCodexSkillPathResolutionPromptLifecycle,
    hashCodexEnhancedMode,
    markPawsTurnOrigin,
    type CodexEnhancedMode,
} from './codexPrompt';
import { mergeCodexSessionConfigIntoMetadata, type CodexSessionConfigSnapshot } from './sessionConfigMetadata';
import { EXPECT_MAGPIE_CONNECTION_ENV, isMagpieModelConnection } from './magpieModelCatalog';
import { parseSpecialCommand } from '@/parsers/specialCommands';
import type { GoalCommand, UsageCommand } from '@/parsers/specialCommands';
import { discoverCodexSkillNames } from './codexSkillDiscovery';
import { registerSessionTitleWorker } from '@/title/sessionTitleWorker';
import { updateQueuedMessageCount } from '@/api/sessionTurnStatus';
import { mergeReconnectMetadata, applyCodexReconnectUpdate } from './reconnectMetadata';
import type { WorkerSessionStartupLifecycle } from '@/api/sessionStartupTrace';
import { startCodexAccountWorkerObserver, codexAccountSessionMetadata } from './codexAccountWorker';
import { CodexSessionCredentialRecovery } from './codexSessionCredentialRecovery';
import { CodexAuthTurnRecovery, runTurnWithCredentialRecovery } from './codexAuthTurnRecovery';
import { createCodexMessageQueueStatus } from './codexMessageQueueStatus';
import { createCodexAsyncQuestionHandler, deliverCodexAsyncQuestionAnswer, recoverAsyncQuestionResponses } from './codexAsyncQuestionRpc';
import { CODEX_ACCOUNT_CONFIG_ERROR } from './codexAccountConfig';
import { createCodexDelegationAbortHandler, createCodexDelegationPreparation } from './codexDelegationRpc';
import { prepareCodexConversationConfiguration } from './codexConversationPreparation';
import { createConversationPreparation } from '@/continuation/conversationPreparation';
import { createDelegationPromptLifecycle } from '@/delegation/delegationPrompt';
import { consumeStewardBotLaunchBinding, consumeStewardBotLaunchScope, createStewardBotPromptLifecycle } from '@/daemon/stewardBotContext';
import { cleanupBotSkillIsolationDir, consumeBotSkillIsolationConfig } from '@/daemon/steward/botSkillIsolation';
import { createGlobalPlaybookPromptLifecycle } from '@/daemon/globalPlaybook';
import { notifyDaemonSessionTurnCompleted, notifyDaemonSessionTurnFailed } from '@/daemon/controlClient';
import { classifyAutoResumeError } from '@slopus/happy-wire';
import { isRecordedStewardBotIdentity, recordStewardBotIdentity } from '@/daemon/stewardBotRegistry';

/**
 * Extracts a human-readable error from a codex task_complete/turn_aborted event.
 * Returns null if the event represents a successful/clean completion.
 */
function describeCodexFailure(msg: any): string | null {
    const hasFailure = msg?.status === 'failed' || (msg?.error !== undefined && msg?.error !== null);
    if (!hasFailure) return null;
    const err = msg.error;
    if (typeof err === 'string' && err.length > 0) return err;
    if (err && typeof err === 'object' && typeof err.message === 'string' && err.message.length > 0) {
        return err.message;
    }
    return 'Unknown error';
}

const DEFAULT_CODEX_PERMISSION_MODE: PermissionMode = 'yolo';

/** Ordinary RPC acceptance controls subsequent input; it is not a mid-turn native policy acknowledgement. */
export function applyCodexRpcPermissionMode(mode: unknown, sandboxManagedByHappy: boolean,
    apply: (mode: PermissionMode) => void): boolean {
    if (typeof mode !== 'string' || !isRemoteCodexPermissionMode(mode)) return false;
    const normalizedMode = normalizeCodexPermissionMode(mode as PermissionMode)!;
    // Validation must precede both in-memory policy and metadata mutation.
    resolveCodexExecutionPolicy(normalizedMode, sandboxManagedByHappy);
    apply(normalizedMode);
    return true;
}

export async function completeCodexProcessorStartup(
    session: Pick<ApiSessionClient, 'processorReady' | 'sendSessionEvent' | 'updateMetadataAndAwait' | 'getMetadata'> & Partial<Pick<ApiSessionClient, 'updateMetadataAndVerify'>>,
    ensureThreadAvailable: () => Promise<CodexSessionConfigSnapshot>,
    reportReady?: () => Promise<void>,
    options?: { metadataDeadlineAt?: number },
): Promise<void> {
    const configuration = await ensureThreadAvailable();
    // Thread startup alone is not readiness: default-model delegation reads
    // acknowledged metadata, while the normal settings notifications are async.
    let expected: Metadata | undefined;
    const updater = (metadata: Metadata) => {
        expected = mergeCodexSessionConfigIntoMetadata(metadata, configuration);
        return expected;
    };
    let synced = true;
    if (options?.metadataDeadlineAt !== undefined && session.updateMetadataAndVerify) {
        const remaining = options.metadataDeadlineAt - Date.now();
        if (remaining <= 0) {
            synced = false;
        } else {
            synced = await session.updateMetadataAndVerify(updater, { timeoutMs: remaining }).catch(() => false);
        }
    } else {
        await session.updateMetadataAndAwait(updater);
    }
    const acknowledged = session.getMetadata();
    if (!synced || !expected || !acknowledged || acknowledged.currentModelCode !== expected.currentModelCode
        || acknowledged.currentThoughtLevelCode !== expected.currentThoughtLevelCode) {
        throw new Error('The native Codex startup configuration was not acknowledged');
    }
    session.processorReady();
    session.sendSessionEvent({ type: 'ready' });
    await reportReady?.();
}

export async function archiveFailedCodexProcessorStartup(
    session: Pick<ApiSessionClient, 'updateMetadataAndAwait' | 'failScheduledProcessorStartup' | 'sendSessionEvent'> & Partial<Pick<ApiSessionClient, 'updateMetadataAndVerify'>>,
    error?: unknown,
): Promise<void> {
    if (error !== undefined) session.sendSessionEvent({ type: 'message', message: error instanceof Error && error.message === CODEX_ACCOUNT_CONFIG_ERROR
        ? 'Codex 启动失败：账号连接配置不兼容。请在“设置 → 设备环境”检查此设备绑定的 Codex 账号和连接配置后重试。任务尚未开始。'
        : 'Codex 启动失败，任务尚未开始。请检查执行设备上的 Codex 安装、账号登录及配置后重试。' });
    try {
        const archiveUpdater = (metadata: Metadata) => metadata.lifecycleState === 'archived' ? metadata : ({
            ...metadata,
            lifecycleState: 'archived',
            lifecycleStateSince: Date.now(),
            archivedBy: 'cli',
            archiveReason: 'Codex processor failed before ready',
        });
        if (session.updateMetadataAndVerify) {
            await session.updateMetadataAndVerify(archiveUpdater, { timeoutMs: 5_000 });
        } else {
            await session.updateMetadataAndAwait(archiveUpdater);
        }
    } finally {
        // Startup has unwound and its queue is closed. Preserve its receipt even
        // if the same network failure prevented the lifecycle write (bounded so shutdown never hangs).
        let receiptTimer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
            session.failScheduledProcessorStartup().catch(() => {}),
            new Promise<void>(resolve => { receiptTimer = setTimeout(resolve, 2_000); }),
        ]).finally(() => { if (receiptTimer) clearTimeout(receiptTimer); });
    }
}

function formatCodexGoal(goal: ThreadGoal): string {
    const budget = goal.tokenBudget === null
        ? `${goal.tokensUsed} tokens used`
        : `${goal.tokensUsed} / ${goal.tokenBudget} tokens used`;

    return [
        '**Goal**',
        '',
        `Status: ${goal.status}`,
        `Progress: ${budget}`,
        '',
        goal.objective,
    ].join('\n');
}

function goalErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) {
        return error.message;
    }
    return 'Unknown goal error';
}

function formatNumber(value: number | null | undefined): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return 'unknown';
    }
    return new Intl.NumberFormat('en-US').format(value);
}

function formatDuration(seconds: number | null | undefined): string {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
        return 'unknown';
    }

    const rounded = Math.max(0, Math.round(seconds));
    const hours = Math.floor(rounded / 3600);
    const minutes = Math.floor((rounded % 3600) / 60);
    const secs = rounded % 60;
    const parts: string[] = [];
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
    return parts.join(' ');
}

function formatDailyUsageBuckets(usage: GetAccountTokenUsageResponse, limit: number = 14): string[] {
    const buckets = [...(usage.dailyUsageBuckets ?? [])]
        .filter((bucket) => typeof bucket.startDate === 'string' && typeof bucket.tokens === 'number')
        .sort((a, b) => a.startDate.localeCompare(b.startDate))
        .slice(-limit);

    if (buckets.length === 0) {
        return ['No daily usage buckets were returned.'];
    }

    return buckets.map((bucket) => `- ${bucket.startDate}: ${formatNumber(bucket.tokens)} tokens`);
}

function weekStartUtc(dateString: string): string {
    const date = new Date(`${dateString}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) {
        return dateString;
    }
    const daysSinceMonday = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - daysSinceMonday);
    return date.toISOString().slice(0, 10);
}

function formatWeeklyUsageBuckets(usage: GetAccountTokenUsageResponse): string[] {
    const weekly = new Map<string, number>();
    for (const bucket of usage.dailyUsageBuckets ?? []) {
        if (typeof bucket.startDate !== 'string' || typeof bucket.tokens !== 'number') {
            continue;
        }
        const key = weekStartUtc(bucket.startDate);
        weekly.set(key, (weekly.get(key) ?? 0) + bucket.tokens);
    }

    const entries = [...weekly.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12);
    if (entries.length === 0) {
        return ['No weekly usage buckets were returned.'];
    }

    return entries.map(([week, tokens]) => `- Week of ${week}: ${formatNumber(tokens)} tokens`);
}

function formatCodexUsage(usage: GetAccountTokenUsageResponse, range: UsageCommand['range']): string {
    const summary = usage.summary ?? {};
    const header = range === 'summary'
        ? '**Codex Usage**'
        : `**Codex Usage: ${range[0].toUpperCase()}${range.slice(1)}**`;
    const lines = [
        header,
        '',
        `Lifetime tokens: ${formatNumber(summary.lifetimeTokens)}`,
        `Peak daily tokens: ${formatNumber(summary.peakDailyTokens)}`,
        `Current streak: ${formatNumber(summary.currentStreakDays)} days`,
        `Longest streak: ${formatNumber(summary.longestStreakDays)} days`,
        `Longest turn: ${formatDuration(summary.longestRunningTurnSec)}`,
    ];

    if (range === 'daily') {
        return [...lines, '', 'Daily buckets:', ...formatDailyUsageBuckets(usage, 30)].join('\n');
    }

    if (range === 'weekly') {
        return [...lines, '', 'Weekly buckets:', ...formatWeeklyUsageBuckets(usage)].join('\n');
    }

    if (range === 'cumulative') {
        const returnedBucketTokens = (usage.dailyUsageBuckets ?? []).reduce((total, bucket) => (
            total + (typeof bucket.tokens === 'number' ? bucket.tokens : 0)
        ), 0);
        return [
            ...lines,
            '',
            `Returned bucket total: ${formatNumber(returnedBucketTokens)} tokens`,
        ].join('\n');
    }

    return [...lines, '', 'Recent daily buckets:', ...formatDailyUsageBuckets(usage, 7)].join('\n');
}

function formatMcpStatus(status: ListMcpServerStatusResponse, verbose: boolean): string {
    const servers = status.data ?? [];
    if (servers.length === 0) {
        return '**MCP Servers**\n\nNo MCP servers are connected.';
    }

    const lines = ['**MCP Servers**', ''];
    for (const server of servers) {
        const tools = Object.values(server.tools ?? {});
        lines.push(
            `- ${server.name}: ${tools.length} tools, ${server.resources?.length ?? 0} resources, ${server.resourceTemplates?.length ?? 0} templates, auth=${server.authStatus}`,
        );

        if (verbose && server.serverInfo) {
            const details = [
                server.serverInfo.title,
                server.serverInfo.version ? `v${server.serverInfo.version}` : null,
                server.serverInfo.websiteUrl,
            ].filter((value): value is string => typeof value === 'string' && value.length > 0);
            if (details.length > 0) {
                lines.push(`  ${details.join(' | ')}`);
            }
        }

        if (verbose && tools.length > 0) {
            for (const tool of tools) {
                const title = tool.title && tool.title !== tool.name ? ` - ${tool.title}` : '';
                lines.push(`  - ${tool.name}${title}`);
            }
        }
    }

    if (status.nextCursor) {
        lines.push('', 'More MCP servers are available; rerun from a terminal for pagination.');
    }

    return lines.join('\n');
}

function runGit(args: string[]): string | null {
    try {
        return execFileSync('git', args, {
            cwd: process.cwd(),
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            maxBuffer: 1024 * 1024,
        }).trim();
    } catch {
        return null;
    }
}

function formatGitDiffSummary(): string {
    if (runGit(['rev-parse', '--is-inside-work-tree']) !== 'true') {
        return 'Not inside a Git worktree.';
    }

    const status = runGit(['status', '--short']) ?? '';
    const staged = runGit(['diff', '--cached', '--stat']) ?? '';
    const unstaged = runGit(['diff', '--stat']) ?? '';
    const lines = ['**Git Diff**', ''];

    if (!status && !staged && !unstaged) {
        return [...lines, 'Working tree is clean.'].join('\n');
    }

    if (status) {
        lines.push('Status:', '```text', status, '```');
    }
    if (staged) {
        lines.push('Staged:', '```text', staged, '```');
    }
    if (unstaged) {
        lines.push('Unstaged:', '```text', unstaged, '```');
    }

    return lines.join('\n');
}

/**
 * Main entry point for the codex command with ink UI
 */
export async function runCodex(opts: {
    credentials: Credentials;
    startedBy?: 'daemon' | 'terminal';
    noSandbox?: boolean;
    resumeThreadId?: string;
    permissionMode?: PermissionMode;
    model?: string;
    effort?: ReasoningEffort;
    startupLifecycle?: WorkerSessionStartupLifecycle;
}): Promise<void> {
    const expectMagpieConnection = process.env[EXPECT_MAGPIE_CONNECTION_ENV] === '1';
    delete process.env[EXPECT_MAGPIE_CONNECTION_ENV];
    // Consume and remove daemon-trusted Steward Bot scope & scheduled initial title before ANY child subprocess (including codex --version) spawns.
    const stewardBotLaunchScope = consumeStewardBotLaunchScope();
    const stewardBotLaunchBinding = consumeStewardBotLaunchBinding();
    const botSkillIsolation = consumeBotSkillIsolationConfig();
    const scheduledInitialTitle = consumeScheduledInitialTitle();
    const isCodexBotSkillIsolated = botSkillIsolation?.agent === 'codex' && Boolean(botSkillIsolation.codexHome);
    // Share ONE overall 30s deadline from the VERY START of Magpie worker entry (covering machine/session
    // creation, reconnect sync, MCP init, client.connect(), model catalog, config read, thread/start, and metadata sync).
    const magpieStartupDeadline = expectMagpieConnection ? Date.now() + 30_000 : undefined;
    const raceMagpieDeadline = async <T>(promise: Promise<T>, label: string): Promise<T> => {
        if (magpieStartupDeadline === undefined) return promise;
        const remaining = magpieStartupDeadline - Date.now();
        if (remaining <= 0) {
            promise.catch(() => {});
            throw new Error(`Magpie startup deadline exceeded (${label})`);
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        promise.catch(() => {});
        return Promise.race([
            promise,
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(`Magpie startup timed out (${label})`)), remaining);
            }),
        ]).finally(() => { if (timer) clearTimeout(timer); });
    };
    const reportEarlyMagpieStartupFailure = async (error: unknown, fallbackSessionId?: string) => {
        if (!expectMagpieConnection) return;
        const failureReason = error instanceof Error ? error.message : 'Magpie startup failed';
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
            notifyDaemonSessionStarted(
                fallbackSessionId || process.env.HAPPY_RECONNECT_SESSION_ID || 'magpie-startup-failed',
                { path: process.cwd(), host: hostname(), homeDir: homedir(), happyHomeDir: configuration.happyHomeDir, happyLibDir: projectPath(), happyToolsDir: join(projectPath(), 'tools', 'unpacked'), hostPid: process.pid, flavor: 'codex' } as Metadata,
                undefined,
                {
                    perTurnPermissions: 1,
                    sandboxEnabled: false,
                    metadataSynced: false,
                    startupError: failureReason,
                    controlProof: opts.credentials.token ? scheduledTaskControlProof(opts.credentials.token) : undefined,
                },
            ).catch(() => {}),
            new Promise<void>(resolve => { timer = setTimeout(resolve, 3_000); }),
        ]).finally(() => { if (timer) clearTimeout(timer); });
    };
    // Early check: ensure Codex CLI is installed before proceeding
    try {
        if (!isAppServerAvailable(resolveCodexExecutablePath())) {
            throw new Error('Codex app-server is unavailable or unsupported');
        }
    } catch (error) {
        await reportEarlyMagpieStartupFailure(error);
        const details = error instanceof Error ? error.message : String(error);
        console.error('\n\x1b[1m\x1b[33mCodex CLI is unavailable\x1b[0m\n');
        console.error(`Reason: ${details}\n`);
        console.error('Please install Codex CLI using one of these methods:\n');
        console.error('\x1b[1mOption 1 - npm (recommended):\x1b[0m');
        console.error('  \x1b[36mnpm install -g @openai/codex\x1b[0m\n');
        console.error('\x1b[1mOption 2 - Homebrew (macOS):\x1b[0m');
        console.error('  \x1b[36mbrew install --cask codex\x1b[0m\n');
        console.error('Alternatively, use Claude Code:');
        console.error('  \x1b[36mhappy claude\x1b[0m\n');
        process.exit(1);
    }

    type EnhancedMode = CodexEnhancedMode;

    //
    // Define session
    //

    const applicationPolicy = nativeLaunchPolicy();
    delete process.env.HAPPY_BOT_INITIAL_MODEL;
    delete process.env.HAPPY_BOT_INITIAL_EFFORT;
    const boundMode = applicationPolicy ? nativeCodexMode(applicationPolicy) : undefined;
    const sessionTag = applicationPolicy ? `app-service:${applicationPolicy.binding.id}` : randomUUID();

    // Set backend for offline warnings (before any API calls)
    connectionState.setBackend('Codex');

    const api = await ApiClient.create(opts.credentials, opts.startupLifecycle);
    const accountObserver = startCodexAccountWorkerObserver(api);
    let credentialWaitAbort: AbortController | undefined;
    let activeCredentialTurn: CodexAuthTurnRecovery | undefined;
    let turnAbortGeneration = 0;

    // Log startup options
    logger.debug(`[codex] Starting with options: startedBy=${opts.startedBy || 'terminal'}`);

    //
    // Machine
    //

    const settings = await readSettings();
    let machineId = settings?.machineId;
    const sandboxConfig = opts.noSandbox ? undefined : settings?.sandboxConfig;
    const scheduledPermission = scheduledLaunchPermission('codex');
    if (scheduledPermission) assertScheduledRuntimeSupported(Boolean(sandboxConfig?.enabled), process.env.HAPPY_SCHEDULED_PERMISSION_MODE);
    if (!machineId) {
        console.error(`[START] No machine ID found in settings, which is unexpected since authAndSetupMachineIfNeeded should have created it. Please report this issue on https://github.com/slopus/happy-cli/issues`);
        process.exit(1);
    }
    logger.debug(`Using machineId: ${machineId}`);
    try {
        await raceMagpieDeadline(api.getOrCreateMachine({
            machineId,
            metadata: initialMachineMetadata
        }), 'getOrCreateMachine');
    } catch (error) {
        await reportEarlyMagpieStartupFailure(error);
        throw error;
    }

    //
    // Create session
    //

    const independent = takeIndependentSelection();
    let independentReceipt: SelectionReceipt | undefined;
    const delegatedLaunch = delegationLaunchContext();
    const readOnlyLocked = delegatedLaunch?.readOnly === true;
    const initialPermissionMode: PermissionMode = readOnlyLocked
        ? 'read-only'
        : (normalizeCodexPermissionMode(scheduledPermission ?? boundMode?.permissionMode ?? opts.permissionMode)
            ?? DEFAULT_CODEX_PERMISSION_MODE);
    let discoveredSkills: string[] = [];
    try {
        discoveredSkills = applicationPolicy
            ? []
            : isCodexBotSkillIsolated
                ? [...botSkillIsolation!.effectiveSkills]
                : await discoverCodexSkillNames({ cwd: process.cwd() });
    } catch (error) {
        logger.debug('[codex] Failed to discover local skills', error);
    }
    // Lineage from the daemon's spawn RPC (set by app-side fork / duplicate).
    const forkedFromSessionId = process.env.HAPPY_FORKED_FROM_SESSION_ID;
    const forkedFromMessageId = process.env.HAPPY_FORKED_FROM_MESSAGE_ID;
    const crossAgentRequestId = process.env.HAPPY_CROSS_AGENT_REQUEST_ID;
    const crossAgentSourceAgent = process.env.HAPPY_CROSS_AGENT_SOURCE_AGENT;
    delete process.env.HAPPY_CROSS_AGENT_REQUEST_ID;
    delete process.env.HAPPY_CROSS_AGENT_SOURCE_AGENT;
    const isReconnectingSession = Boolean(
        process.env.HAPPY_RECONNECT_SESSION_ID
        && process.env.HAPPY_RECONNECT_ENCRYPTION_KEY
        && process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT,
    );

    // Shared/attached native clients can execute autonomously; their lifetime is not this worker's.
    const artifactLeaseSupported = await prepareCodexArtifactScope({ connection: applicationPolicy ? 'spawn' : resolveCodexAppServerConnection().type, attached: Boolean(opts.resumeThreadId) }, async () => {
        if (api.assertUnmanagedArtifactRunner) await api.assertUnmanagedArtifactRunner(machineId, process.cwd());
    });

    const { state, metadata: localMetadata } = createSessionMetadata({
        flavor: 'codex',
        machineId,
        startedBy: opts.startedBy,
        sandbox: sandboxConfig,
        dangerouslySkipPermissions: initialPermissionMode === 'yolo' || initialPermissionMode === 'bypassPermissions',
        skills: discoveredSkills,
        ...(forkedFromSessionId ? { parentSessionId: forkedFromSessionId } : {}),
        ...(crossAgentRequestId ? { crossAgentRequestId } : {}),
        ...(crossAgentSourceAgent === 'claude' || crossAgentSourceAgent === 'codex' ? { crossAgentSourceAgent } : {}),
        ...(forkedFromMessageId ? { forkedFromMessageId } : {}),
        ...(scheduledInitialTitle && !isReconnectingSession ? { initialSummary: scheduledInitialTitle } : {}),
    });

    // Check for session reconnection env vars (set by daemon for resume-in-place)
    const reconnectSessionId = process.env.HAPPY_RECONNECT_SESSION_ID;
    const reconnectKeyBase64 = process.env.HAPPY_RECONNECT_ENCRYPTION_KEY;
    const reconnectVariant = process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT as 'legacy' | 'dataKey' | undefined;
    const reconnectSeq = process.env.HAPPY_RECONNECT_SEQ;
    const reconnectMetadataVersion = process.env.HAPPY_RECONNECT_METADATA_VERSION;
    const reconnectAgentStateVersion = process.env.HAPPY_RECONNECT_AGENT_STATE_VERSION;
    const reconnectServerMetadata = process.env.HAPPY_RECONNECT_METADATA_JSON;
    // Reconnect credentials and decrypted metadata belong only to this wrapper.
    // Do not leak them to app-server or commands spawned later in the session.
    for (const key of Object.keys(process.env)) {
        if (key.startsWith('HAPPY_RECONNECT_')) {
            delete process.env[key];
        }
    }
    const hydratedMetadata = mergeReconnectMetadata(localMetadata, reconnectServerMetadata);
    const isDelegatedBotChild = Boolean(
        delegatedLaunch
        && stewardBotLaunchScope
        && stewardBotLaunchBinding?.delegatedBot === true,
    );
    if (delegatedLaunch) {
        hydratedMetadata.parentSessionId = delegatedLaunch.parentSessionId;
        hydratedMetadata.delegatedTask = { taskId: delegatedLaunch.taskId, parentSessionId: delegatedLaunch.parentSessionId };
        if (isDelegatedBotChild && stewardBotLaunchBinding && stewardBotLaunchScope) {
            hydratedMetadata.stewardBot = {
                ...stewardBotLaunchBinding,
                scopePath: stewardBotLaunchScope,
            };
        }
        if (readOnlyLocked) {
            hydratedMetadata.currentOperatingModeCode = 'read-only';
            hydratedMetadata.delegatedReadOnly = true;
        }
    } else if (process.env.HAPPY_LINKED_CHILD_SESSION === '1') {
        hydratedMetadata.linkedChildSession = true;
    } else if (stewardBotLaunchScope && !hydratedMetadata.parentSessionId) {
        if (stewardBotLaunchBinding) {
            hydratedMetadata.stewardBot = {
                ...stewardBotLaunchBinding,
                scopePath: stewardBotLaunchScope,
            };
        } else {
            hydratedMetadata.goalBoard = {
                ...hydratedMetadata.goalBoard,
                featurePath: stewardBotLaunchScope,
                stewardBot: true,
            };
        }
    }
    let codexPawsOriginToken = hydratedMetadata.codexPawsOriginToken ?? randomUUID();
    const metadata = {
        ...hydratedMetadata,
        ...(applicationPolicy ? { application: { appId: applicationPolicy.binding.appId, bindingId: applicationPolicy.binding.id } } : {}),
        ...codexAccountSessionMetadata(),
        capabilities: { ...hydratedMetadata.capabilities, artifactLeases: artifactLeaseSupported ? ARTIFACT_PROTOCOL : undefined, codexSteer: true, codexAsyncQuestions: !applicationPolicy, composerPrediction: !applicationPolicy, codexCredentialRecovery: Boolean(process.env.HAPPY_CODEX_ACCOUNT_PROFILE_ID && process.env.CODEX_HOME
            && basename(process.env.CODEX_HOME).startsWith('happy-codex-home-')) },
        codexPawsOriginToken,
    };

    let response: ApiSession | null;
    if (reconnectSessionId && reconnectKeyBase64 && reconnectVariant) {
        logger.debug(`[START] Reconnecting to existing session ${reconnectSessionId}`);
        response = {
            id: reconnectSessionId,
            seq: parseInt(reconnectSeq || '0', 10),
            encryptionKey: decodeBase64(reconnectKeyBase64),
            encryptionVariant: reconnectVariant,
            metadata,
            metadataVersion: parseInt(reconnectMetadataVersion || '0', 10),
            agentState: state,
            agentStateVersion: parseInt(reconnectAgentStateVersion || '0', 10),
        };
    } else {
        try {
            response = await raceMagpieDeadline(api.getOrCreateSession({ tag: sessionTag, metadata, state }), 'getOrCreateSession');
        } catch (error) {
            await reportEarlyMagpieStartupFailure(error);
            throw error;
        }
    }

    if (!response && applicationPolicy) throw new Error('Native application session requires server connectivity');
    if (!response && expectMagpieConnection) {
        const err = new Error('Magpie session creation failed (server unavailable)');
        await reportEarlyMagpieStartupFailure(err);
        throw err;
    }

    // Handle server unreachable case - create offline stub with hot reconnection
    let session: ApiSessionClient;
    // Permission handler declared here so it can be updated in onSessionSwap callback
    // (assigned later at line ~385 after client setup)
    let permissionHandler: CodexPermissionHandler;
    let client!: CodexAppServerClient;
    let happyServer: Awaited<ReturnType<typeof startHappyServer>> | null = null;
    let reasoningProcessor!: ReasoningProcessor;
    let abortInProgress: Promise<boolean> | null = null;
    let asyncQuestionHandler: ReturnType<typeof createCodexAsyncQuestionHandler> | null = null;
    let refreshModelsHandler: (() => Promise<{ success: true }>) | null = null;
    let predictionHandlers: ReturnType<typeof createComposerPredictionHandlers> | null = null;
    let delegationPreparation: ReturnType<typeof createCodexDelegationPreparation> | null = null;
    let conversationPreparation: ReturnType<typeof createConversationPreparation> | null = null;
    let delegationAbortHandler: ReturnType<typeof createCodexDelegationAbortHandler> | null = null;
    let delegationContextHandler: (() => Promise<Record<string, unknown>>) | null = null;
    let delegationRetireHandler: ((input: unknown) => Promise<{ retiring: true }>) | null = null;
    let delegationRetiring = false;
    const mcpAppBindingRegistry = new McpAppBindingRegistry();
    let mcpAppRpcHandlers: ReturnType<typeof registerMcpAppRpcHandlers> | null = null;
    const messageQueue = new MessageQueue2<EnhancedMode>(hashCodexEnhancedMode);
    const queuedMessageStatus = createCodexMessageQueueStatus(() => messageQueue.size(), () => session);
    let archivedBinder: ReturnType<typeof createSessionArchivedBinder> | undefined;
    const { session: initialSession, reconnectionHandle } = setupOfflineReconnection({
        api,
        sessionTag,
        metadata,
        state,
        response,
        onSessionSwap: (newSession) => {
            session = newSession;
            void queuedMessageStatus.sync();
            // Update permission handler with new session to avoid stale reference
            if (permissionHandler) {
                permissionHandler.updateSession(newSession);
            }
            rebindMcpAppRpcHandlersOnSessionSwap(mcpAppRpcHandlers, newSession);
            if (client) newSession.rpcHandlerManager.registerHandler<CodexSteerRequest, CodexSteerResponse>('steer', steerHandler);
            if (asyncQuestionHandler) newSession.rpcHandlerManager.registerHandler('codex-async-question', asyncQuestionHandler);
            if (refreshModelsHandler) newSession.rpcHandlerManager.registerHandler('refreshModels', refreshModelsHandler);
            if (delegationPreparation) newSession.rpcHandlerManager.registerHandler('delegation-prepare', delegationPreparation.prepare);
            if (conversationPreparation) newSession.rpcHandlerManager.registerHandler('conversation-prepare', conversationPreparation);
            if (delegationAbortHandler) newSession.rpcHandlerManager.registerHandler('delegation-abort', delegationAbortHandler);
            if (delegationContextHandler) newSession.rpcHandlerManager.registerHandler('delegation-context', delegationContextHandler);
            if (delegationRetireHandler) newSession.rpcHandlerManager.registerHandler('delegation-retire', async input => {
                if (session !== newSession) throw new Error('Delegated worker session changed before retirement');
                return delegationRetireHandler!(input);
            });
            if (delegationPreparation && delegationAbortHandler && delegationContextHandler) newSession.declareDelegationSupport('codex');
            if (predictionHandlers) {
                newSession.rpcHandlerManager.registerHandler('composerPrediction', predictionHandlers.request);
                newSession.rpcHandlerManager.registerHandler('composerPredictionCancel', predictionHandlers.cancel);
            }
            archivedBinder?.bind();
        }
    });
    session = initialSession;
    messageQueue.setOnDiscard(localIds => session.discardUserInputs(localIds));
    let codexCursorSync: Promise<void> = Promise.resolve();
    void queuedMessageStatus.sync();

    // On reconnect, un-archive the session and skip replaying old messages.
    // Keep the metadata write awaitable: a version mismatch hydrates the
    // server's current metadata (including codexSyncCursor) before replay.
    let reconnectMetadataReady: Promise<boolean> = Promise.resolve(true);
    if (reconnectSessionId) {
        session.suppressNextArchiveSignal();
        session.skipExistingMessages();
        const reconnectTimeoutMs = magpieStartupDeadline !== undefined
            ? Math.max(1, Math.min(15_000, magpieStartupDeadline - Date.now()))
            : 15_000;
        reconnectMetadataReady = session.updateMetadataAndVerify(
            (meta) => applyCodexReconnectUpdate(meta, metadata),
            { timeoutMs: reconnectTimeoutMs },
        ).then((synced) => {
            codexPawsOriginToken = session.getMetadata()?.codexPawsOriginToken ?? codexPawsOriginToken;
            return synced;
        });
    }

    // Fork callers navigate as soon as the daemon receives this report. Keep
    // them on the source session until inherited history is durable.
    const deferForkReport = Boolean(forkedFromSessionId && !reconnectSessionId);
    let sessionStartReported = false;
    const reportSessionStarted = async (startupError?: string) => {
        if (response && !sessionStartReported) {
            sessionStartReported = true;
            try {
                let metadataSynced = !startupError;
                if (!startupError && (reconnectSessionId || expectMagpieConnection)) {
                    metadataSynced = await reconnectMetadataReady.catch(() => false);
                }
                logger.debug(`[START] Reporting session ${response.id} to daemon`);
                const result = await notifyDaemonSessionStarted(response.id, { ...(session.getMetadata() ?? metadata), hostPid: process.pid }, {
                    encryptionKey: encodeBase64(response.encryptionKey),
                    encryptionVariant: response.encryptionVariant,
                    seq: response.seq,
                    metadataVersion: response.metadataVersion,
                    agentStateVersion: response.agentStateVersion,
                }, {
                    perTurnPermissions: 1,
                    sandboxEnabled: Boolean(localMetadata.sandbox),
                    metadataSynced,
                    ...(startupError ? { startupError } : {}),
                    controlProof: opts.credentials.token ? scheduledTaskControlProof(opts.credentials.token) : undefined,
                }, independentReceipt);
                if (result.error) {
                    logger.debug(`[START] Failed to report to daemon (may not be running):`, result.error);
                } else {
                    logger.debug(`[START] Reported session ${response.id} to daemon`);
                }
            } catch (error) {
                logger.debug('[START] Failed to report to daemon (may not be running):', error);
            }
        }
    };
    if (!deferForkReport && !expectMagpieConnection && !delegatedLaunch && !independent) await reportSessionStarted();

    // Track current overrides to apply per message
    // Use shared PermissionMode type from api/types for cross-agent compatibility
    let baselineModel: string | undefined = boundMode?.model ?? opts.model;
    let baselineEffort: ReasoningEffort | undefined = boundMode?.effort ?? opts.effort;
    let currentPermissionMode: PermissionMode | undefined = initialPermissionMode;
    let currentModel: string | undefined = baselineModel;
    let currentEffort: ReasoningEffort | undefined = baselineEffort;
    let currentFastMode = boundMode?.fast ?? false;
    let currentAppendSystemPrompt: string | undefined = undefined;
    let codexModelCatalog: Model[] | null = null;
    let modelsUpdatedAt: number | undefined;

    const syncCodexSessionConfigMetadata = (model: string | undefined, effort: ReasoningEffort | undefined) => {
        if (!model) {
            return;
        }
        session.updateMetadata((currentMetadata) => mergeCodexSessionConfigIntoMetadata(currentMetadata, {
            models: codexModelCatalog,
            modelsUpdatedAt,
            currentModel: model,
            currentEffort: effort ?? null,
        }));
    };

    // Valid Codex permission modes from remote messages. Matches the modes
    // the mobile UI exposes for Codex sessions (see modelModeOptions.ts:
    // getCodexPermissionModes) and mirrors the Gemini validation pattern at
    // runGemini.ts:222. Anything outside this set is silently ignored — the
    // previous code blindly cast `message.meta.permissionMode as PermissionMode`
    // at runtime, meaning a crafted value like `'totally_unsafe'` would be
    // accepted and then fall through to the `default` branch in
    // resolveCodexExecutionPolicy() — or worse, an attacker-chosen valid value
    // could escalate sandbox scope (issue #1092).
    const applyPermissionMode = (mode: PermissionMode, source: string) => {
        const effectiveMode: PermissionMode = readOnlyLocked ? 'read-only' : mode;
        if (readOnlyLocked && mode !== 'read-only') {
            logger.debug(`[Codex] Blocked permission mode change to ${mode} from ${source} on locked read-only worker`);
        }
        currentPermissionMode = effectiveMode;
        permissionHandler?.setPermissionMode(effectiveMode);
        session.updateMetadata((currentMetadata) => {
            if (currentMetadata.currentOperatingModeCode === effectiveMode && (!readOnlyLocked || currentMetadata.delegatedReadOnly === true)) {
                return currentMetadata;
            }
            return {
                ...currentMetadata,
                currentOperatingModeCode: effectiveMode,
                ...(readOnlyLocked ? { delegatedReadOnly: true } : {}),
            };
        });
        logger.debug(`[Codex] Permission mode updated from ${source} to: ${effectiveMode}`);
    };

    const resetCurrentModeDefaults = () => {
        applyPermissionMode(initialPermissionMode, 'abort reset');
        currentModel = baselineModel;
        currentEffort = baselineEffort;
        currentAppendSystemPrompt = undefined;
        logger.debug('[Codex] Reset current mode defaults after abort');
    };

    // Handle file events — each download promise resolves to its own decoded
    // attachment (or null). drainAttachmentsForUserMessage on the next text
    // claims the in-flight set atomically; mirrors the Claude path so images
    // sent from the app travel with the next user message.
    session.onFileEvent((fileEvent) => {
        if (delegationRetiring) return;
        const ev = fileEvent.content.data.ev;
        logger.debug(`[Codex] File event received: ${ev.name} (${ev.size} bytes, ref: ${ev.ref})`);
        const downloadPromise = (async (): Promise<PendingAttachment | null> => {
            try {
                // Plaintext audio/video lane: stream to disk, hand off the path.
                if (isPlaintextMediaEvent(ev)) {
                    const kind = resolveMediaKind(ev);
                    const destPath = stagedMediaPath(ev, new Date().toISOString(), 0);
                    await session.streamAttachmentToDisk(ev.ref, destPath);
                    await secureAndRegisterStagedMediaPath(destPath);
                    logger.debug(`[Codex] Streamed ${kind} attachment to ${destPath} (${ev.size} bytes)`);
                    return { kind, localPath: destPath, size: ev.size, mimeType: ev.mimeType ?? 'application/octet-stream', name: ev.name };
                }
                const decrypted = await session.downloadAndDecryptAttachment(ev.ref);
                if (!decrypted) {
                    logger.debug(`[Codex] Failed to decrypt attachment: ${ev.name}`);
                    return null;
                }
                logger.debug(`[Codex] Attachment decrypted: ${ev.name} (${decrypted.length} bytes)`);
                // Encrypted media lane: write decrypted audio/video to disk and
                // hand the model the local path (see runClaude for rationale).
                if (isMediaFileEvent(ev)) {
                    const media = await buildMediaAttachmentFromBytes(ev, decrypted, new Date().toISOString(), 0);
                    logger.debug(`[Codex] Staged ${media.kind} attachment to ${media.localPath} (${media.size} bytes)`);
                    return media;
                }
                return { data: decrypted, mimeType: ev.mimeType ?? 'image/jpeg', name: ev.name };
            } catch (error) {
                logger.debug(`[Codex] Failed to download attachment: ${ev.name}`, { error });
                return null;
            }
        })();
        session.trackAttachmentDownload(downloadPromise);
    });

    const runUserMessageTask = createSerializedTaskRunner((error) => {
        logger.debug('[Codex] Failed to process remote user message:', error);
    });
    session.onUserMessage((message) => {
        if (delegationRetiring) return;
        if (readOnlyLocked && !message.meta?.delegation) {
            if (message.localId) session.discardUserInputs([message.localId]);
            return;
        }
        const scheduledWorkerId = message.meta?.scheduledRun?.workerInstanceId;
        if (scheduledWorkerId && scheduledWorkerId !== getWorkerInstanceId()) {
            // Delivered scheduled prompt was bound to a different attested worker instance; reject without running.
            if (message.localId) session.discardUserInputs([message.localId]);
            return;
        }
        if (applicationPolicy) {
            // Application-bound sessions ignore message.meta and enforce a locked native policy;
            // never execute scheduled prompts under an application policy that cannot enforce the task ceiling.
            if (message.meta?.scheduledRun) {
                if (message.localId) session.discardUserInputs([message.localId]);
                return;
            }
            message.meta = undefined; // Trusted binding fixes configuration for every surface.
        }
        // Claim every file attachment that arrived strictly before this text.
        // New file events from this point on belong to the next user message.
        const attachmentsForThisMessagePromise = session.drainAttachmentsForUserMessage();

        return runUserMessageTask(async () => {
            const attachmentsForThisMessage = await attachmentsForThisMessagePromise;
            if (delegationRetiring) return;

            const isScheduledMessage = Boolean(message.meta?.scheduledRun);
            // Resolve permission mode (validate against Codex-native modes).
            // Scheduled turns enforce their task permission ceiling per-turn without mutating the user's interactive mode.
            let messagePermissionMode = readOnlyLocked ? ('read-only' as PermissionMode) : currentPermissionMode;
            if (readOnlyLocked) {
                if (message.meta?.permissionMode && message.meta.permissionMode !== 'read-only') {
                    logger.debug(`[Codex] Ignored permission mode override ${String(message.meta.permissionMode)} on locked read-only worker`);
                }
            } else if (message.meta?.permissionMode) {
                const incoming = message.meta.permissionMode as PermissionMode;
                if (isRemoteCodexPermissionMode(incoming)) {
                    messagePermissionMode = normalizeCodexPermissionMode(incoming)!;
                    if (!isScheduledMessage) {
                        applyPermissionMode(messagePermissionMode, 'user message');
                    }
                } else {
                    logger.debug(`[Codex] Ignoring invalid permission mode from user message: ${String(message.meta.permissionMode)}`);
                }
            } else {
                logger.debug(`[Codex] User message received with no permission mode override, using current: ${currentPermissionMode ?? 'default (effective)'}`);
            }

            // Resolve model; explicit null resets to default (undefined)
            let messageModel = currentModel;
            if (message.meta?.hasOwnProperty('model')) {
                messageModel = message.meta.model || undefined;
                if (!isScheduledMessage) {
                    currentModel = messageModel;
                }
                logger.debug(`[Codex] Model ${isScheduledMessage ? 'scoped for scheduled turn' : 'updated from user message'}: ${messageModel || 'reset to default'}`);
            } else {
                logger.debug(`[Codex] User message received with no model override, using current: ${currentModel || 'default'}`);
            }

            // Resolve effort — passed straight to sendTurnAndWait. Validate the
            // incoming value against ReasoningEffort so a stale/garbage entry on
            // the wire doesn't poison the per-turn options.
            let messageEffort = currentEffort;
            if (message.meta?.hasOwnProperty('effort')) {
                const incoming = (message.meta as Record<string, unknown>).effort;
                if (incoming === null || incoming === undefined) {
                    messageEffort = undefined;
                    if (!isScheduledMessage) currentEffort = undefined;
                    logger.debug(`[Codex] Effort reset to default`);
                } else if (isReasoningEffort(incoming)) {
                    messageEffort = incoming;
                    if (!isScheduledMessage) currentEffort = messageEffort;
                    logger.debug(`[Codex] Effort ${isScheduledMessage ? 'scoped for scheduled turn' : 'updated from user message'}: ${messageEffort}`);
                } else {
                    logger.debug(`[Codex] Ignoring invalid effort from user message: ${String(incoming)}`);
                }
            } else {
                logger.debug(`[Codex] User message received with no effort override, using current: ${currentEffort ?? 'default'}`);
            }

            let messageAppendSystemPrompt = currentAppendSystemPrompt;
            if (message.meta?.hasOwnProperty('appendSystemPrompt')) {
                messageAppendSystemPrompt = message.meta.appendSystemPrompt || undefined;
                currentAppendSystemPrompt = messageAppendSystemPrompt;
                logger.debug(`[Codex] Append system prompt updated from user message: ${messageAppendSystemPrompt ? 'set' : 'reset to none'}`);
            } else {
                logger.debug(`[Codex] User message received with no append system prompt override, using current: ${currentAppendSystemPrompt ? 'set' : 'none'}`);
            }

            let messageFastMode = currentFastMode;
            if (message.meta?.hasOwnProperty('fast')) {
                messageFastMode = message.meta.fast === true;
                currentFastMode = messageFastMode;
                logger.debug(`[Codex] Fast mode updated from user message: ${messageFastMode ? 'on' : 'off'}`);
            }

            const enhancedMode: EnhancedMode = {
                permissionMode: messagePermissionMode || 'default',
                model: messageModel,
                appendSystemPrompt: messageAppendSystemPrompt,
                effort: messageEffort,
                fast: messageFastMode,
                isScheduledRun: isScheduledMessage,
            };
            if (applicationPolicy) {
                messageQueue.push(message.content.text, enhancedMode, attachmentsForThisMessage, message.localId, !!message.meta?.scheduledRun);
                void queuedMessageStatus.sync();
                return;
            }
            const enqueueResult = enqueueCodexUserText({
                text: message.content.text,
                localId: message.localId,
                isolate: !!(message.meta?.scheduledRun || message.meta?.delegation || message.meta?.sessionMail),
                mode: enhancedMode,
                attachments: attachmentsForThisMessage,
                queue: messageQueue,
            });
            void queuedMessageStatus.sync();
            await cleanupMediaAttachments(enqueueResult.displacedAttachments.filter(isMediaAttachment));
            if (enqueueResult.status !== 'queued') {
                logger.debug(`[Codex] /${enqueueResult.status} command pushed to isolated queue`);
            }
        });
    });
    let thinking = false;
    let lastCodexTurnFailed = false;
    let lastCodexTurnAborted = false;
    let pending: { message: string; mode: EnhancedMode; isolate: boolean; hash: string; attachments?: PendingAttachment[]; localIds?: string[] } | null = null;
    let acceptedLocalIds: string[] | undefined;
    let currentTurnId: string | null = null;
    let codexStartedSubagents = new Set<string>();
    let codexActiveSubagents = new Set<string>();
    let codexProviderSubagentToSessionSubagent = new Map<string, string>();
    let codexTextEnvelopeOccurrences = new Map<string, number>();
    session.keepAlive(thinking, 'remote');
    // Periodic keep-alive; store handle so we can clear on exit
    const keepAliveInterval = setInterval(() => {
        session.keepAlive(thinking, 'remote');
    }, 2000);

    const sendReady = () => {
        session.sendSessionEvent({ type: 'ready' });
    };
    const notifyDone = () => {
        try {
            api.push().sendSessionNotification({
                kind: 'done',
                metadata: session.getMetadata(),
                data: {
                    sessionId: session.sessionId,
                    type: 'ready',
                    provider: 'codex',
                }
            });
        } catch (pushError) {
            logger.debug('[Codex] Failed to send ready push', pushError);
        }
    };

    // Debug helper: log active handles/requests if DEBUG is enabled
    function logActiveHandles(tag: string) {
        if (!process.env.DEBUG) return;
        const anyProc: any = process as any;
        const handles = typeof anyProc._getActiveHandles === 'function' ? anyProc._getActiveHandles() : [];
        const requests = typeof anyProc._getActiveRequests === 'function' ? anyProc._getActiveRequests() : [];
        logger.debug(`[codex][handles] ${tag}: handles=${handles.length} requests=${requests.length}`);
        try {
            const kinds = handles.map((h: any) => (h && h.constructor ? h.constructor.name : typeof h));
            logger.debug(`[codex][handles] kinds=${JSON.stringify(kinds)}`);
        } catch { }
    }

    //
    // Abort handling
    // IMPORTANT: There are two different operations:
    // 1. Abort (handleAbort): Stops the current inference/task but keeps the session alive
    //    - Used by the 'abort' RPC from mobile app
    //    - Similar to Claude Code's abort behavior
    //    - Allows continuing with new prompts after aborting
    // 2. Kill (handleKillSession): Terminates the entire process
    //    - Used by the 'killSession' RPC
    //    - Completely exits the CLI process
    //

    // AbortController is used ONLY to wake messageQueue.waitForMessages when idle.
    // Turn cancellation uses client.interruptTurn() — no AbortController hack needed.
    let abortController = new AbortController();
    let shouldExit = false;

    /**
     * Handles aborting the current task/inference without exiting the process.
     * This is the equivalent of Claude Code's abort - it stops what's currently
     * happening but keeps the session alive for new prompts.
     */
    async function handleAbort(strict = false) {
        turnAbortGeneration++;
        credentialWaitAbort?.abort();
        if (!abortInProgress) {
            logger.debug('[Codex] Abort requested - stopping current task');
            abortInProgress = (async () => {
                let nativeAbortConfirmed = false;
                try {
                    // Resolve any pending permission requests as 'abort' first.
                    if (permissionHandler) {
                        permissionHandler.abortAll();
                    }

                    // Request interruption, then force-restart Codex app-server if
                    // it doesn't settle quickly (long-running shell commands).
                    if (client) {
                        const abortResult = await client.abortTurnWithFallback({
                            gracePeriodMs: 3000,
                            forceRestartOnTimeout: true,
                        });
                        nativeAbortConfirmed = abortResult.aborted;
                        if (abortResult.forcedRestart) {
                            logger.warn('[Codex] Forced app-server restart after interrupt timeout');
                            session.sendSessionEvent({
                                type: 'message',
                                message: abortResult.resumedThread
                                    ? 'Force-stopped active task after interrupt timeout. Codex backend was restarted and the previous thread was resumed.'
                                    : 'Force-stopped active task after interrupt timeout. Codex backend was restarted, but the previous thread could not be resumed.',
                            });
                        }
                    }

                    if (reasoningProcessor) {
                        reasoningProcessor.abort();
                    }
                    logger.debug('[Codex] Abort completed - session remains active');
                    return nativeAbortConfirmed;
                } finally {
                    resetCurrentModeDefaults();
                    // Wake up message queue wait if idle
                    abortController.abort();
                    abortController = new AbortController();
                }
            })();
        }
        const currentAbort = abortInProgress;
        try {
            const confirmed = await currentAbort;
            if (strict && !confirmed) throw new Error('Native Codex did not confirm interruption of the delegated turn');
        }
        catch (error) {
            logger.debug('[Codex] Error during abort:', error);
            if (strict) throw error;
        } finally {
            if (abortInProgress === currentAbort) abortInProgress = null;
        }
    }

    /**
     * Handles session termination and process exit.
     * This is called when the session needs to be completely killed (not just aborted).
     * Abort stops the current inference but keeps the session alive.
     * Kill terminates the entire process.
     */
    let killSessionPromise: Promise<void> | null = null;
    const handleKillSession = async (archiveReason = 'User terminated', settledDelegation = false) => {
        if (!settledDelegation && delegationRetiring) return;
        if (killSessionPromise) return killSessionPromise;
        killSessionPromise = (async () => {
            logger.debug('[Codex] Kill session requested - terminating process');
            shouldExit = true;
            archivedBinder?.unbind();
            messageQueue.close();
            if (settledDelegation) {
                const succeeded = await finishDelegationRetirement([
                    { name: 'bindings', run: () => { mcpAppRpcHandlers?.dispose(); mcpAppBindingRegistry.clear(); } },
                    { name: 'archive', run: async () => {
                        await codexCursorSync;
                        await session.updateMetadataAndAwait(meta => ({ ...meta, lifecycleState: 'archived',
                            lifecycleStateSince: Date.now(), archivedBy: 'cli', archiveReason }));
                        if (session.getMetadata()?.lifecycleState !== 'archived') throw new Error('Delegated worker archive was not acknowledged');
                    } },
                    { name: 'session-death', run: () => session.sendSessionDeath() },
                    { name: 'backend', run: () => client ? client.disconnect({ waitForExit: true }) : Promise.resolve() },
                    { name: 'skill-isolation', run: () => cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir) },
                    { name: 'bridge', run: () => happyServer?.stop() },
                    { name: 'outbox', run: () => session.flush() },
                    { name: 'session', run: () => session.close() },
                    { name: 'attachments', run: () => cleanupAllStagedMediaAttachments() },
                    { name: 'account', run: () => accountObserver.finish() },
                ], (step, error) => logger.debug(`[Codex] Delegation retirement ${step} failed`, error));
                return process.exit(succeeded ? 0 : 1);
            }
            await handleAbort();
            logger.debug('[Codex] Abort completed, proceeding with termination');
            mcpAppRpcHandlers?.dispose();
            mcpAppBindingRegistry.clear();

            try {
                // Update lifecycle state to archived before closing
                if (session) {
                    await codexCursorSync;
                    session.updateMetadata((currentMetadata) => ({
                        ...currentMetadata,
                        lifecycleState: 'archived',
                        lifecycleStateSince: Date.now(),
                        archivedBy: 'cli',
                        archiveReason
                    }));
                    
                    // Send session death message
                    session.sendSessionDeath();
                    await session.flush();
                    await session.close();
                }

                // Force close Codex transport (best-effort) so we don't leave stray processes
                try {
                    if (client) {
                        await client.disconnect({ waitForExit: true });
                    }
                } catch (e) {
                    logger.debug('[Codex] Error disconnecting Codex during termination', e);
                }

                // Stop Happy MCP server
                happyServer?.stop();
                await cleanupAllStagedMediaAttachments();
                await cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir).catch(() => undefined);
                await accountObserver.finish();

                logger.debug('[Codex] Session termination complete, exiting');
                process.exit(0);
            } catch (error) {
                logger.debug('[Codex] Error during session termination:', error);
                await cleanupAllStagedMediaAttachments();
                await cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir).catch(() => undefined);
                await accountObserver.finish();
                process.exit(1);
            }
        })();
        return killSessionPromise;
    };

    // Register abort handler
    session.rpcHandlerManager.registerHandler('abort', async () => handleAbort());
    delegationAbortHandler = createCodexDelegationAbortHandler({
        binding: () => session.getMetadata()?.delegatedTask,
        removeQueued: localId => messageQueue.removeByLocalId(localId),
        acknowledgeQueued: localId => session.acknowledgeCancelledUserInput(localId),
        currentRootTurnId: () => session.getCurrentRootTurnId() ?? null,
        isCurrentRootTurnInput: (turnId, localId) => session.isCurrentRootTurnInput(turnId, localId),
        abortStrict: () => handleAbort(true),
    });
    session.rpcHandlerManager.registerHandler('delegation-abort', delegationAbortHandler);

    registerSessionTitleWorker(session, 'codex');
    registerKillSessionHandler(session.rpcHandlerManager, handleKillSession);
    archivedBinder = createSessionArchivedBinder({
        getCurrentSession: () => session,
        isSuppressed: () => delegationRetiring,
        onArchived: () => {
            logger.debug('[Codex] Session archived from web/mobile, terminating...');
            void handleKillSession('Archived from app');
        },
    });
    archivedBinder.bind();
    const retireDelegatedWorker = createDelegationRetireHandler({
        launch: delegatedLaunch,
        state: () => ({ metadata: session.getMetadata() ?? null, queueSize: messageQueue.size(),
            pendingInputs: pending !== null || session.hasPendingUserInputs(),
            activeRootTurnId: session.getCurrentRootTurnId() ?? null, thinking }),
        canRetire: request => session.canRetireDelegation(request),
        retire: () => {
            delegationRetiring = true;
            session.beginDelegationRetirement();
            void handleKillSession('Delegated task finished', true);
        },
    });
    delegationRetireHandler = async input => retireDelegatedWorker(input);
    const retirementOwner = session;
    session.rpcHandlerManager.registerHandler('delegation-retire', async input => {
        if (session !== retirementOwner) throw new Error('Delegated worker session changed before retirement');
        return delegationRetireHandler!(input);
    });

    //
    // Initialize Ink UI
    //

    const messageBuffer = new MessageBuffer();
    const hasTTY = process.stdout.isTTY && process.stdin.isTTY;
    let inkInstance: any = null;

    if (hasTTY) {
        const [{ render }, { default: React }, { CodexDisplay }] = await Promise.all([
            import('ink'), import('react'), import('@/ui/ink/CodexDisplay'),
        ]);
        console.clear();
        inkInstance = render(React.createElement(CodexDisplay, {
            messageBuffer,
            logPath: process.env.DEBUG ? logger.getLogPath() : undefined,
            onExit: async () => {
                // Exit the agent
                logger.debug('[codex]: Exiting agent via Ctrl-C');
                shouldExit = true;
                await handleAbort();
            }
        }), {
            exitOnCtrlC: false,
            patchConsole: false
        });
    }

    if (hasTTY) {
        process.stdin.resume();
        if (process.stdin.isTTY) {
            process.stdin.setRawMode(true);
        }
        process.stdin.setEncoding("utf8");
    }

    //
    // Start Context 
    //

    session.processorStarting?.();
    const codexClientEnv = isCodexBotSkillIsolated
        ? {
            ...process.env,
            // When ownsCodexHome === false, process.env.CODEX_HOME is already the bound CodexAccountLaunch home.
            ...(botSkillIsolation!.ownsCodexHome !== false ? { CODEX_HOME: botSkillIsolation!.codexHome! } : {}),
            HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY: '1',
        }
        : process.env;
    client = new CodexAppServerClient(
        applicationPolicy ? undefined : sandboxConfig,
        applicationPolicy || isCodexBotSkillIsolated ? { type: 'spawn' } : resolveCodexAppServerConnection(),
        codexClientEnv,
        applicationPolicy,
    );
    refreshModelsHandler = async () => {
        const models = await client.refreshModelCatalog();
        codexModelCatalog = models;
        const observedAt = modelsUpdatedAt = Date.now();
        await session.updateMetadataAndAwait(meta => mergeCodexSessionConfigIntoMetadata(meta, {
            models,
            modelsUpdatedAt: observedAt,
            currentModel: meta.currentModelCode ?? currentModel ?? models.find(model => model.isDefault)?.model ?? models[0].model,
            currentEffort: (meta.currentThoughtLevelCode as ReasoningEffort | undefined) ?? currentEffort,
        }));
        return { success: true };
    };
    session.rpcHandlerManager.registerHandler('refreshModels', refreshModelsHandler);
    const steerHandler = createCodexSteerHandler({
        client: {
            steerTurn: (text, expectedTurnId, images, clientUserMessageId) => client.steerTurn(
                markPawsTurnOrigin(text, codexPawsOriginToken), expectedTurnId, images, clientUserMessageId,
            ),
        },
        sendMessage: (envelope) => session.sendSessionProtocolMessage(envelope),
        uploadImageAttachment: (path) => session.uploadImageAttachment(path),
    });
    session.rpcHandlerManager.registerHandler<CodexSteerRequest, CodexSteerResponse>('steer', steerHandler);

    if (!applicationPolicy) {
        asyncQuestionHandler = createCodexAsyncQuestionHandler({
            async readQuestions(itemId) {
                const threadId = client.threadId;
                if (!threadId) return undefined;
                const { thread } = await client.readThread({ threadId, includeTurns: true });
                for (const turn of thread.turns ?? []) {
                    const item = turn.items.find(item => item.id === itemId && item.type === 'agentMessage');
                    if (item?.type === 'agentMessage') return getAsyncQuestions(item.delivery, item.questions);
                }
                return undefined;
            },
            readResponse: itemId => session.getMetadata()?.codexAsyncQuestionResponses?.[itemId],
            updateResponse: (itemId, update) => session.updateMetadataAndAwait(meta => ({
                ...meta, codexAsyncQuestionResponses: {
                    ...meta.codexAsyncQuestionResponses,
                    [itemId]: update(meta.codexAsyncQuestionResponses?.[itemId]),
                },
            })),
            deliver: (text, clientMessageId) => deliverCodexAsyncQuestionAnswer({
                activeTurnId: () => client.turnId,
                steer: (text, turnId, clientMessageId) => steerHandler({ text, expectedTurnId: turnId, clientMessageId }),
                async enqueue(text, clientMessageId) {
                    session.sendSessionProtocolMessage(createEnvelope('user', { t: 'text', text }, { id: clientMessageId }));
                    await session.flushOutboxAndAwait();
                    messageQueue.push(text, {
                        permissionMode: currentPermissionMode || 'default', model: currentModel,
                        effort: currentEffort, fast: currentFastMode, appendSystemPrompt: currentAppendSystemPrompt,
                    }, [], clientMessageId);
                    void queuedMessageStatus.sync();
                },
            }, text, clientMessageId),
        });
        session.rpcHandlerManager.registerHandler<AsyncQuestionAction, AsyncQuestionResponse>('codex-async-question', asyncQuestionHandler);
    }

    if (!applicationPolicy) {
        predictionHandlers = createComposerPredictionHandlers({
            client,
            isBusy: () => thinking || messageQueue.size() > 0 || shouldExit,
            onUnsupported: () => session.updateMetadata(metadata => ({
                ...metadata, capabilities: { ...metadata.capabilities, composerPrediction: false },
            })),
        });
        session.rpcHandlerManager.registerHandler('composerPrediction', predictionHandlers.request);
        session.rpcHandlerManager.registerHandler('composerPredictionCancel', predictionHandlers.cancel);
    }

    permissionHandler = new CodexPermissionHandler(session, (notification) => {
        api.push().sendSessionNotification(notification);
    });
    applyPermissionMode(currentPermissionMode ?? 'default', 'session init');
    // Drop any permission requests left in agent state from a previous CLI
    // process that died while a tool prompt was open — see the matching
    // call in claudeRemoteLauncher for the full rationale.
    permissionHandler.reset('Previous CLI process exited before responding');
    session.rpcHandlerManager.registerHandler<{ mode: string }, boolean>('setPermissionMode', async (request) => {
        if (delegationRetiring) throw new Error('Delegated worker is retiring');
        const incoming = request?.mode;
        if (readOnlyLocked && incoming !== 'read-only') {
            throw new Error('Read-only delegated worker permission mode is locked');
        }
        return applyCodexRpcPermissionMode(incoming, client.sandboxEnabled,
            mode => applyPermissionMode(mode, 'session rpc'));
    });
    reasoningProcessor = new ReasoningProcessor((message) => {
        const envelopes = mapCodexProcessorMessageToSessionEnvelopes(message, {
            currentTurnId,
            textEnvelopeOccurrences: codexTextEnvelopeOccurrences,
        });
        for (const envelope of envelopes) {
            session.sendSessionProtocolMessage(envelope);
        }
    });
    const diffProcessor = new DiffProcessor((message) => {
        const envelopes = mapCodexProcessorMessageToSessionEnvelopes(message, {
            currentTurnId,
            textEnvelopeOccurrences: codexTextEnvelopeOccurrences,
        });
        for (const envelope of envelopes) {
            session.sendSessionProtocolMessage(envelope);
        }
    });

    // Approval handler: routes server → client approval requests to our permission handler
    client.setApprovalHandler(async (params) => {
        const toolName = params.type === 'exec'
            ? 'CodexBash'
            : params.type === 'patch'
                ? 'CodexPatch'
                : (params.toolName ?? 'McpTool');
        const input = params.type === 'exec'
            ? { command: params.command, cwd: params.cwd }
            : params.type === 'patch'
                ? { changes: params.fileChanges }
                : (params.input ?? {});

        try {
            const result = await permissionHandler.handleToolCall(params.callId, toolName, input);
            logger.debug('[Codex] Permission result:', result.decision);
            return result.decision;
        } catch (error) {
            logger.debug('[Codex] Error handling permission:', error);
            return 'denied';
        }
    });

    // Hoisted before handleCodexEvent so event callbacks never hit a TDZ ReferenceError.
    const isDelegatedCodexChild = Boolean(delegatedLaunch || session.getMetadata()?.delegatedTask || process.env.HAPPY_LINKED_CHILD_SESSION === '1');

    // A resumed app-server can emit continuation/completion notifications while
    // thread/read is still hydrating currentTurnId. Buffer that narrow window;
    // otherwise those events would be mapped without a Turn and lose stable IDs.
    let bufferCodexEvents = Boolean(opts.resumeThreadId);
    const bufferedCodexEvents: any[] = [];
    const handleCodexEvent = (msg: any) => {
        activeCredentialTurn?.observe(msg);
        logger.debug(formatCodexEventForLog(msg));

        // Add messages to the ink UI buffer based on message type
        if (msg.type === 'agent_message') {
            messageBuffer.addMessage((msg as any).message, 'assistant');
        } else if (msg.type === 'agent_reasoning_delta') {
            // Skip reasoning deltas in the UI to reduce noise
        } else if (msg.type === 'agent_reasoning') {
            messageBuffer.addMessage(`[Thinking] ${(msg as any).text.substring(0, 100)}...`, 'system');
        } else if (msg.type === 'exec_command_begin') {
            messageBuffer.addMessage(`Executing: ${(msg as any).command}`, 'tool');
        } else if (msg.type === 'exec_command_end') {
            const output = (msg as any).output || (msg as any).error || 'Command completed';
            const truncatedOutput = output.substring(0, 200);
            messageBuffer.addMessage(
                `Result: ${truncatedOutput}${output.length > 200 ? '...' : ''}`,
                'result'
            );
        } else if (msg.type === 'task_started') {
            messageBuffer.addMessage('Starting task...', 'status');
        } else if (msg.type === 'thread_settings_updated') {
            const threadSettings = (msg as any).thread_settings;
            if (threadSettings && typeof threadSettings.model === 'string') {
                baselineModel = threadSettings.model;
                currentModel = threadSettings.model;
                baselineEffort = threadSettings.effort ?? undefined;
                currentEffort = threadSettings.effort ?? undefined;
                syncCodexSessionConfigMetadata(currentModel, currentEffort);
            }
        } else if (msg.type === 'task_complete') {
            // Ready is emitted from the main loop's idle check so pushes only fire once
            // after the queue is actually drained.
            const failure = describeCodexFailure(msg);
            if (failure) {
                if (!(activeCredentialTurn?.needsCredential && credentialRecovery)) {
                    messageBuffer.addMessage(`Task failed: ${failure}`, 'status');
                    session.sendSessionEvent({ type: 'message', message: `Codex error: ${failure}` });
                }
            } else {
                messageBuffer.addMessage('Task completed', 'status');
            }
        } else if (msg.type === 'turn_aborted') {
            const failure = describeCodexFailure(msg);
            if (failure) {
                if (!(activeCredentialTurn?.needsCredential && credentialRecovery)) {
                    messageBuffer.addMessage(`Turn aborted: ${failure}`, 'status');
                    session.sendSessionEvent({ type: 'message', message: `Codex error: ${failure}` });
                }
            } else {
                messageBuffer.addMessage('Turn aborted', 'status');
            }
        }

        if (msg.type === 'task_started') {
            lastCodexTurnFailed = false;
            if (!thinking) {
                logger.debug('thinking started');
                thinking = true;
                session.keepAlive(thinking, 'remote');
            }
        }
        if (msg.type === 'task_complete' || msg.type === 'turn_aborted') {
            const failureDesc = describeCodexFailure(msg);
            lastCodexTurnFailed = failureDesc !== null;
            if (thinking) {
                logger.debug('thinking completed');
                thinking = false;
                session.keepAlive(thinking, 'remote');
            }
            // Reset diff processor on task end or abort
            diffProcessor.reset();
        }
        if (msg.type === 'agent_reasoning_section_break') {
            reasoningProcessor.handleSectionBreak();
        }
        if (msg.type === 'agent_reasoning_delta') {
            reasoningProcessor.processDelta((msg as any).delta);
        }
        if (msg.type === 'agent_reasoning') {
            reasoningProcessor.complete((msg as any).text);
        }
        if (msg.type === 'patch_apply_begin') {
            const { changes } = msg as any;
            const changeCount = Object.keys(changes).length;
            const filesMsg = changeCount === 1 ? '1 file' : `${changeCount} files`;
            messageBuffer.addMessage(`Modifying ${filesMsg}...`, 'tool');
        }
        if (msg.type === 'patch_apply_end') {
            const { stdout, stderr, success } = msg as any;
            if (success) {
                const message = stdout || 'Files modified successfully';
                messageBuffer.addMessage(message.substring(0, 200), 'result');
            } else {
                const errorMsg = stderr || 'Failed to modify files';
                messageBuffer.addMessage(`Error: ${errorMsg.substring(0, 200)}`, 'result');
            }
        }
        if (msg.type === 'turn_diff') {
            if ((msg as any).unified_diff) {
                diffProcessor.processDiff((msg as any).unified_diff);
            }
        }

        // Convert events into the unified session-protocol envelope stream.
        // Reasoning deltas are handled by ReasoningProcessor to avoid duplicate text output.
        if (msg.type !== 'agent_reasoning_delta' && msg.type !== 'agent_reasoning' && msg.type !== 'agent_reasoning_section_break' && msg.type !== 'turn_diff') {
            const mapped = mapCodexMcpMessageToSessionEnvelopes(msg, {
                currentTurnId,
                localIds: acceptedLocalIds,
                ...(client.threadId ? { threadId: client.threadId } : {}),
                mcpAppBindingRegistry,
                startedSubagents: codexStartedSubagents,
                activeSubagents: codexActiveSubagents,
                providerSubagentToSessionSubagent: codexProviderSubagentToSessionSubagent,
                textEnvelopeOccurrences: codexTextEnvelopeOccurrences,
            });
            currentTurnId = mapped.currentTurnId;
            codexStartedSubagents = mapped.startedSubagents;
            codexActiveSubagents = mapped.activeSubagents;
            codexProviderSubagentToSessionSubagent = mapped.providerSubagentToSessionSubagent;
            let emittedTurnEnd: { turn?: string; time: number; status?: string } | undefined;
            for (const envelope of mapped.envelopes) {
                session.sendSessionProtocolMessage(envelope);
                if (!envelope.subagent && envelope.ev.t === 'turn-start') {
                    acceptedLocalIds = undefined;
                    void queuedMessageStatus.release();
                } else if (!envelope.subagent && envelope.ev.t === 'turn-end') {
                    emittedTurnEnd = {
                        turn: envelope.turn,
                        time: envelope.time,
                        status: envelope.ev.status,
                    };
                }
            }
            if (!isDelegatedCodexChild && (msg.type === 'task_complete' || msg.type === 'turn_aborted')) {
                const failureDesc = describeCodexFailure(msg);
                const turnId = emittedTurnEnd?.turn ?? (typeof (msg as any).turn_id === 'string' ? (msg as any).turn_id : undefined);
                const turnTime = emittedTurnEnd?.time ?? Date.now();
                if (failureDesc !== null) {
                    if (!(activeCredentialTurn?.needsCredential && credentialRecovery)) {
                        const classified = classifyAutoResumeError(failureDesc);
                        void notifyDaemonSessionTurnFailed({
                            sessionId: session.sessionId,
                            workerPid: process.pid,
                            ...(turnId ? { turnId } : {}),
                            updatedAt: turnTime,
                            retryable: classified.retryable,
                            errorCode: classified.errorCode,
                            reason: classified.reason,
                        });
                    }
                } else if (msg.type === 'task_complete') {
                    void notifyDaemonSessionTurnCompleted({
                        sessionId: session.sessionId,
                        workerPid: process.pid,
                        ...(turnId ? { turnId } : {}),
                        updatedAt: turnTime,
                    });
                }
            }
        }
        if (msg.type === 'task_complete') {
            const completedTurnId = (msg as any).turn_id;
            if (typeof completedTurnId === 'string' && client?.threadId) {
                const completedThreadId = client.threadId;
                const completedSession = session;
                codexCursorSync = codexCursorSync
                    .then(async () => {
                        // Advance only after the server acknowledges the Turn's
                        // stable envelope IDs. If the process dies first, the old
                        // cursor causes an idempotent replay on reconnect.
                        await completedSession.flushOutboxAndAwait();
                        await completedSession.updateMetadataAndAwait((currentMetadata) => ({
                            ...currentMetadata,
                            codexSyncCursor: {
                                threadId: completedThreadId,
                                turnId: completedTurnId,
                            },
                        }));
                    })
                    .catch((error) => {
                        logger.debug(`[Codex] Failed to persist sync cursor for turn ${completedTurnId}`, error);
                    });
            }
        }
    };
    client.setTextStreamHandler((event) => {
        activeCredentialTurn?.observeText();
        session.sendSessionTextDelta(event);
    });
    client.setEventHandler((msg) => {
        if (bufferCodexEvents) {
            bufferedCodexEvents.push(msg);
            return;
        }
        handleCodexEvent(msg);
    });

    // Start Happy MCP server (HTTP) and prepare STDIO bridge config for Codex
    let startedHappyServer: Awaited<ReturnType<typeof startHappyServer>>;
    try {
        startedHappyServer = await raceMagpieDeadline(startHappyServer(session, {
            currentDelegationSessionId: () => session.sessionId,
            currentDelegationClient: () => session,
            delegationContext: () => ({ permissionMode: currentPermissionMode ?? 'read-only', appendSystemPrompt: currentAppendSystemPrompt }),
            independentSettings: () => ({ currentModel, currentEffort: currentEffort ?? null }),
            archiveSession: async (reason?: string) => {
                setTimeout(() => {
                    void handleKillSession(reason || 'Requested by user');
                }, 100);
                return { success: true };
            },
        }), 'startHappyServer');
    } catch (error) {
        await reportEarlyMagpieStartupFailure(error, response?.id);
        throw error;
    }
    happyServer = startedHappyServer;
    delegationContextHandler = async () => ({ agent: 'codex',
        permissionMode: currentPermissionMode ?? 'read-only', appendSystemPrompt: currentAppendSystemPrompt, hostPid: process.pid,
        lifecycleState: session.getMetadata()?.lifecycleState });
    session.rpcHandlerManager.registerHandler('delegation-context', delegationContextHandler);
    delegationPreparation = createCodexDelegationPreparation({
        lockedReadOnly: readOnlyLocked,
        state: () => ({ metadata: session.getMetadata() ?? null, applicationBound: !!applicationPolicy,
            thinking, pending: pending !== null, queueSize: messageQueue.size(), pendingUserInputs: session.hasPendingUserInputs(),
            activeRootTurnId: session.getCurrentRootTurnId() ?? null, shouldExit: shouldExit || delegationRetiring }),
        catalog: () => codexModelCatalog,
        async apply(configuration, assertIdle) {
            const targetSession = session;
            let invalidated = false;
            await prepareCodexConversationConfiguration(configuration, { client, assertCurrent: () => {
                if (session !== targetSession) throw new Error('Codex worker changed while preparing its model');
                assertIdle();
            }, acknowledge: async prepared => {
                await targetSession.updateMetadataAndAwait(meta => {
                    // Metadata CAS retries must never turn a newly busy worker into
                    // a delayed configuration request after this RPC has timed out.
                    if (invalidated || session !== targetSession) { invalidated = true; return meta; }
                    try { assertIdle(); } catch { invalidated = true; return meta; }
                    return { ...mergeCodexSessionConfigIntoMetadata(meta, { models: codexModelCatalog, modelsUpdatedAt,
                        currentModel: prepared.model, currentEffort: prepared.reasoningEffort }),
                        codexThreadId: prepared.threadId, currentOperatingModeCode: configuration.permissionMode,
                        ...(configuration.readOnly ? { delegatedReadOnly: true } : {}) };
                });
                if (invalidated || session !== targetSession) throw new Error('Delegated worker changed or became busy while preparing its model');
                assertIdle();
                const acknowledged = targetSession.getMetadata();
                if (acknowledged?.codexThreadId !== prepared.threadId || acknowledged.currentModelCode !== prepared.model
                    || acknowledged.currentThoughtLevelCode !== prepared.reasoningEffort || acknowledged.currentOperatingModeCode !== configuration.permissionMode
                    || (configuration.readOnly && acknowledged.delegatedReadOnly !== true)) {
                    throw new Error('Delegated model configuration was not acknowledged');
                }
            } });
            baselineModel = currentModel = configuration.model;
            baselineEffort = currentEffort = configuration.effort;
            currentPermissionMode = configuration.permissionMode;
            permissionHandler.setPermissionMode(configuration.permissionMode);
        },
    });
    session.rpcHandlerManager.registerHandler('delegation-prepare', delegationPreparation.prepare);
    conversationPreparation = createConversationPreparation({ agent: 'codex', sessionId: () => session.sessionId,
        metadata: () => session.getMetadata() ?? null,
        prepare: async (request, assertCurrent) => ({ ...await delegationPreparation!.prepareConversation(request, assertCurrent), permissionMode: request.permissionMode }),
    });
    session.rpcHandlerManager.registerHandler('conversation-prepare', conversationPreparation);
    session.declareDelegationSupport('codex');
    // A delegated caller prepares its model immediately after this webhook.
    // Advertise the worker only after all three delegation RPCs are callable.
    if (delegatedLaunch && !deferForkReport && !expectMagpieConnection) await reportSessionStarted();
    // Launch the bridge via `node <path>` (rather than relying on the .mjs shebang)
    // so it works on Windows, where Windows can't execute shebang scripts directly.
    // codex would otherwise fail to start the MCP server, the change_title tool would
    // not be visible to the model, and the model would improvise with shell echoes.
    const bridgeEntrypoint = join(projectPath(), 'bin', 'happy-mcp.mjs');
    const mcpServers = applicationPolicy ? {} : {
        happy: {
            command: process.execPath,
            args: ['--no-warnings', '--no-deprecation', bridgeEntrypoint, '--url', startedHappyServer.url],
            // These first-party control-plane operations must remain callable
            // when the native filesystem sandbox is read-only / approval=never.
            // Keep approval scoped to these exact tools; do not relax sandbox policy.
            tools: { start_session: { approval_mode: 'approve' }, change_title: { approval_mode: 'approve' },
                thread_read: { approval_mode: 'approve' }, thread_attachment: { approval_mode: 'approve' },
                agent_roles: { approval_mode: 'approve' }, delegate_task: { approval_mode: 'approve' },
                read_delegated_task: { approval_mode: 'approve' }, cancel_delegated_task: { approval_mode: 'approve' },
                list_linked_sessions: { approval_mode: 'approve' }, report_task_done: { approval_mode: 'approve' },
                report_bot_milestone: { approval_mode: 'approve' }, send_session_message: { approval_mode: 'approve' } },
            tool_timeout_sec: 720
        }
    } as const;
    let first = true;
    const accountHome = process.env.CODEX_HOME;
    const credentialRecovery = accountHome && basename(accountHome).startsWith('happy-codex-home-')
        && process.env.HAPPY_CODEX_ACCOUNT_PROFILE_ID
        ? new CodexSessionCredentialRecovery(api, accountHome, machineId, session.sessionId)
        : undefined;
    let appendSystemPromptInjected = false;
    let browserStepPromptInjected = false;
    const skillPathResolutionInstruction = createCodexSkillPathResolutionPromptLifecycle();
    const delegationInstruction = createDelegationPromptLifecycle({
        delegatedChild: isDelegatedCodexChild,
    });
    const isAuthorizedCodexSteward = Boolean(
        stewardBotLaunchScope
        && !applicationPolicy
        && ((!isDelegatedCodexChild && !hydratedMetadata.parentSessionId) || isDelegatedBotChild),
    );
    const stewardBotPrompt = createStewardBotPromptLifecycle({
        delegatedChild: isDelegatedCodexChild,
        delegatedBot: isDelegatedBotChild,
        launchScopePath: stewardBotLaunchScope,
        sessionId: session.sessionId,
        getMetadata: () => session.getMetadata(),
    });
    const globalPlaybookPrompt = createGlobalPlaybookPromptLifecycle({
        delegatedChild: isDelegatedCodexChild,
        readOnlyBlind: Boolean(delegatedLaunch?.readOnly),
        application: Boolean(applicationPolicy),
        getMetadata: () => session.getMetadata(),
    });

    let processorStartupComplete = false;
    let processorStartupError: unknown;
    try {
        const resumeCandidateThreadId = opts.resumeThreadId ?? hydratedMetadata.codexThreadId;
        if (isAuthorizedCodexSteward) {
            await recordStewardBotIdentity({
                sessionId: session.sessionId,
                codexThreadId: resumeCandidateThreadId,
            });
        } else if (await isRecordedStewardBotIdentity({
            sessionId: session.sessionId,
            codexThreadId: resumeCandidateThreadId,
        })) {
            throw new Error('Cannot resume a Steward Bot session or Codex thread without its authorized Project Small Steward context.');
        }
        const syncedReconnect = await raceMagpieDeadline(reconnectMetadataReady, 'reconnect-metadata');
        if (expectMagpieConnection && reconnectSessionId && !syncedReconnect) {
            throw new Error('Magpie reconnect metadata sync failed or timed out');
        }
        if (!applicationPolicy && Object.values(session.getMetadata()?.codexAsyncQuestionResponses ?? {}).some(response => response.status === 'sending')) {
            const asyncRecoveryUpdater = (meta: Metadata) => {
                const responses = recoverAsyncQuestionResponses(meta.codexAsyncQuestionResponses);
                return responses === meta.codexAsyncQuestionResponses ? meta : { ...meta, codexAsyncQuestionResponses: responses };
            };
            if (magpieStartupDeadline !== undefined) {
                const rem = magpieStartupDeadline - Date.now();
                if (rem <= 0 || !(await session.updateMetadataAndVerify(asyncRecoveryUpdater, { timeoutMs: rem }).catch(() => false))) {
                    throw new Error('Magpie async question recovery timed out');
                }
            } else {
                await session.updateMetadataAndAwait(asyncRecoveryUpdater);
            }
        }
        logger.debug('[codex]: client.connect begin');
        await raceMagpieDeadline(client.connect(), 'client.connect');
        logger.debug('[codex]: client.connect done');
        // Application bindings already pin a server-validated model and effort.
        // Ordinary Paws sessions still load the editable model picker catalog.
        if (!applicationPolicy) try {
            const models: Model[] = [];
            let cursor: string | null = null;
            do {
                const page: Awaited<ReturnType<typeof client.listModels>> = await raceMagpieDeadline(client.listModels({
                    cursor,
                    includeHidden: true,
                    limit: 100,
                }), 'listModels');
                models.push(...page.data);
                cursor = page.nextCursor ?? null;
            } while (cursor);
            codexModelCatalog = models;
            modelsUpdatedAt = Date.now();
            logger.debug(`[Codex] Loaded ${models.length} models from app-server catalog`);
        } catch (error) {
            if (expectMagpieConnection && magpieStartupDeadline !== undefined && Date.now() >= magpieStartupDeadline) {
                throw error;
            }
            logger.debug('[Codex] Failed to load model catalog from app-server; using fallback metadata', error);
        }

        if (independent) {
            const configured = independent.model ? undefined : (await client.readEffectiveModelConfiguration()).model;
            const selected = selectCodexConfiguration(independent, codexModelCatalog, typeof configured === 'string' ? configured : undefined);
            baselineModel = currentModel = selected.model;
            baselineEffort = currentEffort = selected.effort;
        }
        let codexMagpieConnection = false;
        try {
            const config = await raceMagpieDeadline(client.prepareModelCatalogRefresh(), 'prepareModelCatalogRefresh');
            codexMagpieConnection = !!config && !process.env.HAPPY_CODEX_ACCOUNT_PROFILE_ID && isMagpieModelConnection(config);
        } catch (error) {
            if (expectMagpieConnection && magpieStartupDeadline !== undefined && Date.now() >= magpieStartupDeadline) {
                throw error;
            }
            logger.debug('[Codex] Model catalog refresh unavailable', error);
        }
        if (expectMagpieConnection && (!codexMagpieConnection
            || (opts.model && !codexModelCatalog?.some(model => model.model === opts.model && !model.hidden)))) {
            throw new Error('The selected Magpie connection or model is no longer available.');
        }
        const publishModelConnection = (meta: Metadata): Metadata => ({
            ...meta, codexMagpieConnection,
            capabilities: { ...meta.capabilities, codexModelCatalogRefresh: client.supportsModelCatalogRefresh },
        });
        if (!expectMagpieConnection) session.updateMetadata(publishModelConnection);

        if (opts.resumeThreadId) {
            const resumedThread = await raceMagpieDeadline(resumeExistingThread({
                client,
                session,
                messageBuffer,
                threadId: opts.resumeThreadId,
                cwd: process.cwd(),
                mcpServers,
                historyMode: reconnectSessionId || process.env.HAPPY_CONVERSATION_NATIVE_RESUME === '1' ? 'after-cursor' : 'full',
                mcpAppBindingRegistry,
            }), 'resumeExistingThread');
            if (isAuthorizedCodexSteward) {
                await recordStewardBotIdentity({
                    sessionId: session.sessionId,
                    codexThreadId: resumedThread.threadId,
                });
            }
            if (resumedThread.activeTurnId) {
                currentTurnId = resumedThread.activeTurnId;
            }
            bufferCodexEvents = false;
            const pendingBufferedEvents = bufferedCodexEvents.splice(0);
            for (const pendingEvent of pendingBufferedEvents) {
                handleCodexEvent(pendingEvent);
            }
            if (!opts.model) {
                baselineModel = resumedThread.model;
                currentModel = resumedThread.model;
            }
            if (opts.effort === undefined) {
                baselineEffort = resumedThread.reasoningEffort ?? undefined;
                currentEffort = resumedThread.reasoningEffort ?? undefined;
            }
            syncCodexSessionConfigMetadata(
                opts.model ?? resumedThread.model,
                opts.effort ?? resumedThread.reasoningEffort ?? undefined,
            );
            first = false;
            appendSystemPromptInjected = true;
        }

        // A resumed thread reconstructs immutable App bindings above; do not
        // advertise resource RPCs until that authority state is available.
        mcpAppRpcHandlers = registerMcpAppRpcHandlers({
            rpcHandlerManager: session.rpcHandlerManager,
            client,
            bindingRegistry: mcpAppBindingRegistry,
            permissionHandler,
        });

        const forkCodexThreadId = process.env.HAPPY_FORK_CODEX_THREAD_ID;
        if (!reconnectSessionId && forkCodexThreadId && !opts.resumeThreadId) {
            try {
                const { thread } = await client.readThread({
                    threadId: forkCodexThreadId,
                    includeTurns: true,
                });
                rebuildCodexMcpAppBindings(thread, {
                    threadId: forkCodexThreadId,
                    mcpAppBindingRegistry,
                });
                await session.updateMetadataAndAwait((currentMetadata) => ({
                    ...currentMetadata,
                    codexThreadId: forkCodexThreadId,
                    codexHistoryReplay: currentMetadata?.codexHistoryReplay?.threadId === forkCodexThreadId
                        ? currentMetadata.codexHistoryReplay
                        : { threadId: forkCodexThreadId, startedAt: Date.now() },
                }));
                const envelopes = await mapCodexHistoryWithImages(thread, session, {
                    omitPawsUserMessagesFromOriginToken: codexPawsOriginToken,
                    activeTurnsUserOnly: true,
                });
                await session.sendSessionProtocolHistoryAndAwait(envelopes);
                const lastReplayedTurn = (thread.turns ?? []).filter(isTerminalCodexTurn).at(-1);
                await session.updateMetadataAndAwait((currentMetadata) => {
                    const nextMetadata = {
                        ...currentMetadata,
                        codexThreadId: forkCodexThreadId,
                        ...(lastReplayedTurn ? {
                            codexSyncCursor: {
                                threadId: forkCodexThreadId,
                                turnId: lastReplayedTurn.id,
                            },
                        } : {}),
                    };
                    if (nextMetadata.codexHistoryReplay?.threadId === forkCodexThreadId) {
                        delete nextMetadata.codexHistoryReplay;
                    }
                    return nextMetadata;
                });
                logger.debug(`[CODEX FORK BACKFILL] Replayed ${envelopes.length} historical envelopes from thread ${forkCodexThreadId}`);
            } catch (error) {
                logger.debug(`[CODEX FORK BACKFILL] Failed to read thread ${forkCodexThreadId}:`, error);
                throw error;
            }
        }

        if (deferForkReport && !expectMagpieConnection && !independent) await reportSessionStarted();

        const resolveExecutionPolicyForMode = (mode: EnhancedMode) => {
            const sandboxManagedByHappy = client.sandboxEnabled;
            return resolveCodexExecutionPolicy(
                mode.permissionMode,
                sandboxManagedByHappy,
            );
        };

        const ensureCodexThread = async (mode: EnhancedMode) => {
            if (boundMode) mode = boundMode;
            await setCodexServiceTier(client, session, mode.fast ?? false);
            const executionPolicy = resolveExecutionPolicyForMode(mode);
            if (!client.hasActiveThread()) {
                const startedThread = await client.startThread({
                    model: mode.model,
                    effort: mode.effort,
                    cwd: process.cwd(),
                    approvalPolicy: executionPolicy.approvalPolicy,
                    sandbox: executionPolicy.sandbox,
                    mcpServers,
                });
                if (independent && !independentReceipt) {
                    independentReceipt = confirmCodexConfiguration({ model: mode.model ?? undefined, effort: mode.effort ?? undefined }, startedThread);
                }
                if (!mode.model) {
                    baselineModel = startedThread.model;
                    currentModel = startedThread.model;
                }
                if (mode.effort === undefined) {
                    baselineEffort = startedThread.reasoningEffort ?? baselineEffort;
                    currentEffort = startedThread.reasoningEffort ?? currentEffort;
                }
                session.updateMetadata((currentMetadata) => ({
                    ...currentMetadata,
                    codexThreadId: startedThread.threadId,
                }));
                if (isAuthorizedCodexSteward) {
                    await recordStewardBotIdentity({
                        sessionId: session.sessionId,
                        codexThreadId: startedThread.threadId,
                    });
                }
                syncCodexSessionConfigMetadata(
                    mode.model ?? startedThread.model,
                    mode.effort ?? startedThread.reasoningEffort ?? undefined,
                );
                skillPathResolutionInstruction.onThreadStarted();
            }

            const threadId = client.threadId ?? session.getMetadata()?.codexThreadId;
            if (!threadId) {
                throw new Error('No Codex thread is available.');
            }

            return { threadId, executionPolicy };
        };

        const ensureExistingCodexThread = async (mode: EnhancedMode) => {
            if (boundMode) mode = boundMode;
            await setCodexServiceTier(client, session, mode.fast ?? false);
            const existingThreadId = client.threadId ?? session.getMetadata()?.codexThreadId;
            if (!existingThreadId) {
                return null;
            }

            const executionPolicy = resolveExecutionPolicyForMode(mode);
            if (!client.hasActiveThread()) {
                const resumedThread = await client.resumeThread({
                    threadId: existingThreadId,
                    model: mode.model,
                    cwd: process.cwd(),
                    approvalPolicy: executionPolicy.approvalPolicy,
                    sandbox: executionPolicy.sandbox,
                    mcpServers,
                });
                session.updateMetadata((currentMetadata) => ({
                    ...currentMetadata,
                    codexThreadId: resumedThread.threadId,
                }));
                syncCodexSessionConfigMetadata(
                    mode.model ?? resumedThread.model,
                    mode.effort ?? resumedThread.reasoningEffort ?? undefined,
                );
            }

            const threadId = client.threadId ?? existingThreadId;
            return { threadId, executionPolicy };
        };

        const respondToGoalCommand = async (goal: GoalCommand, mode: EnhancedMode): Promise<string> => {
            if (goal.action === 'edit') {
                return 'Goal editing through an external editor is not available from Happy. Send `/goal <new objective>` to replace the current goal.';
            }

            let threadId = client.threadId ?? session.getMetadata()?.codexThreadId;
            if (!threadId && goal.action === 'set') {
                threadId = (await ensureCodexThread(mode)).threadId;
            }

            if (!threadId) {
                return 'No goal is currently set. Send `/goal <objective>` to create one.';
            }

            if (goal.action === 'show') {
                const { goal: currentGoal } = await client.getThreadGoal({ threadId });
                return currentGoal
                    ? formatCodexGoal(currentGoal)
                    : 'No goal is currently set. Send `/goal <objective>` to create one.';
            }

            if (goal.action === 'clear') {
                const { cleared } = await client.clearThreadGoal({ threadId });
                return cleared ? 'Goal cleared.' : 'No goal was set.';
            }

            if (goal.action === 'pause') {
                const { goal: pausedGoal } = await client.setThreadGoal({ threadId, status: 'paused' });
                return ['Goal paused.', '', formatCodexGoal(pausedGoal)].join('\n');
            }

            if (goal.action === 'resume') {
                const { goal: activeGoal } = await client.setThreadGoal({ threadId, status: 'active' });
                return ['Goal resumed.', '', formatCodexGoal(activeGoal)].join('\n');
            }

            const { goal: updatedGoal } = await client.setThreadGoal({
                threadId,
                objective: goal.objective,
            });
            return ['Goal set.', '', formatCodexGoal(updatedGoal)].join('\n');
        };

        const formatCodexStatus = (mode: EnhancedMode): string => {
            const executionPolicy = resolveExecutionPolicyForMode(mode);
            const threadId = client.threadId ?? session.getMetadata()?.codexThreadId ?? 'none';
            return [
                '**Codex Status**',
                '',
                `Thread: ${threadId}`,
                `Model: ${currentModel ?? baselineModel ?? 'default'}`,
                `Effort: ${currentEffort ?? baselineEffort ?? 'default'}`,
                `Permission mode: ${mode.permissionMode}`,
                `Approval policy: ${executionPolicy.approvalPolicy ?? 'default'}`,
                `Sandbox: ${executionPolicy.sandbox ?? 'default'}`,
                `Cwd: ${process.cwd()}`,
                'App server: connected',
            ].join('\n');
        };

        const respondToUsageCommand = async (range: UsageCommand['range']): Promise<string> => {
            const usage = await client.readAccountUsage();
            return formatCodexUsage(usage, range);
        };

        const respondToMcpCommand = async (verbose: boolean, mode: EnhancedMode): Promise<string> => {
            const existing = await ensureExistingCodexThread(mode);
            const status = await client.listMcpServerStatus({
                threadId: existing?.threadId ?? null,
                detail: verbose ? 'full' : 'toolsAndAuthOnly',
                limit: 50,
            });
            return formatMcpStatus(status, verbose);
        };

        const resetCodexThreadState = async (opts?: { resetFirst?: boolean; localIds?: readonly string[] }) => {
            await session.resetPortableContextBoundary(opts?.localIds);
            client.clearThreadState();
            currentTurnId = null;
            codexStartedSubagents = new Set<string>();
            codexActiveSubagents = new Set<string>();
            codexProviderSubagentToSessionSubagent = new Map<string, string>();
            codexTextEnvelopeOccurrences = new Map<string, number>();
            permissionHandler.reset();
            reasoningProcessor.abort();
            diffProcessor.reset();
            appendSystemPromptInjected = false;
            browserStepPromptInjected = false;
            skillPathResolutionInstruction.onThreadReset();
            stewardBotPrompt.reset();
            globalPlaybookPrompt.reset();
            if (opts?.resetFirst) {
                first = true;
            }
            thinking = false;
            session.keepAlive(thinking, 'remote');
        };

        const respondToForkCommand = async (mode: EnhancedMode): Promise<string> => {
            if (isAuthorizedCodexSteward) {
                return 'Steward Bot sessions do not support /fork because their rollout contains private Bot instructions. Use /new to start a fresh thread while keeping your SOUL.md and MEMORY.md.';
            }
            const existing = await ensureExistingCodexThread(mode);
            if (!existing) {
                return 'No active Codex thread is available to fork. Send a normal message first.';
            }
            if (await isRecordedStewardBotIdentity({
                sessionId: session.sessionId,
                codexThreadId: existing.threadId,
            })) {
                return 'Steward Bot sessions do not support /fork because their rollout contains private Bot instructions. Use /new to start a fresh thread while keeping your SOUL.md and MEMORY.md.';
            }

            const sourceThreadId = existing.threadId;
            const forkedThread = await client.forkThread({
                threadId: sourceThreadId,
                model: mode.model,
                cwd: process.cwd(),
                approvalPolicy: existing.executionPolicy.approvalPolicy,
                sandbox: existing.executionPolicy.sandbox,
                mcpServers,
            });
            session.updateMetadata((currentMetadata) => ({
                ...currentMetadata,
                codexThreadId: forkedThread.threadId,
            }));
            if (isAuthorizedCodexSteward) {
                await recordStewardBotIdentity({
                    sessionId: session.sessionId,
                    codexThreadId: forkedThread.threadId,
                });
            }
            if (!mode.model) {
                baselineModel = forkedThread.model;
                currentModel = forkedThread.model;
            }
            syncCodexSessionConfigMetadata(mode.model ?? forkedThread.model, mode.effort ?? currentEffort);
            return [
                'Forked Codex thread.',
                '',
                `From: ${sourceThreadId}`,
                `To: ${forkedThread.threadId}`,
            ].join('\n');
        };

        const sendImmediateCommandResponse = (responseText: string) => {
            // Local slash commands have their own Paws lifecycle, independent of
            // the native client's active turn. Complete it so staging can advance.
            lastCodexTurnFailed = false;
            messageBuffer.addMessage(responseText, 'assistant');
            for (const envelope of immediateCodexCommandEnvelopes(responseText, acceptedLocalIds)) {
                session.sendSessionProtocolMessage(envelope);
            }
            emitReadyIfIdle({
                pending,
                queueSize: () => messageQueue.size(),
                shouldExit,
                sendReady,
                notify: notifyDone,
                failed: lastCodexTurnFailed,
            });
        };

        const sendStatusMessage = (statusMessage: string) => {
            messageBuffer.addMessage(statusMessage, 'status');
            session.sendSessionEvent({ type: 'message', message: statusMessage });
        };

        const closeFailedCodexTurnIfOpen = (error: unknown) => {
            const errText = error instanceof Error ? error.message : 'Process exited unexpectedly';
            if (currentTurnId && !lastCodexTurnAborted) {
                const failedTurnId = currentTurnId;
                currentTurnId = null;
                const turnEnd = createEnvelope('agent', { t: 'turn-end', status: 'failed' }, { turn: failedTurnId });
                session.sendSessionProtocolMessage(turnEnd);
                if (!isDelegatedCodexChild && !(activeCredentialTurn?.needsCredential && credentialRecovery)) {
                    const classified = classifyAutoResumeError(errText);
                    void notifyDaemonSessionTurnFailed({
                        sessionId: session.sessionId,
                        workerPid: process.pid,
                        turnId: failedTurnId,
                        updatedAt: turnEnd.time,
                        retryable: classified.retryable,
                        errorCode: classified.errorCode,
                        reason: classified.reason,
                    });
                }
            }
        };

        const finalizeCodexTurn = () => {
            permissionHandler.reset();
            reasoningProcessor.abort();
            diffProcessor.reset();
            thinking = false;
            session.keepAlive(thinking, 'remote');
            emitReadyIfIdle({
                pending,
                queueSize: () => messageQueue.size(),
                shouldExit,
                sendReady,
                notify: notifyDone,
                failed: lastCodexTurnFailed || lastCodexTurnAborted,
            });
            logActiveHandles('after-turn');
        };

        const runCodexPromptTurn = async (opts: {
            prompt: string;
            mode: EnhancedMode;
            attachments?: PendingAttachment[];
        }) => {
            let submitted = false;
            lastCodexTurnAborted = false;
            const restoreMode = currentPermissionMode ?? 'default';
            const endScheduledDispatch = opts.mode.isScheduledRun ? session.beginScheduledTurnDispatch?.() : undefined;
            try {
                // Capture abort generation BEFORE any async Steward Bot read / thread setup so clicking Stop mid-preflight cancels cleanly.
                const initialAbortGeneration = turnAbortGeneration;
                if (boundMode) opts.mode = boundMode;
                // Enforce the dequeued turn's explicit permission ceiling on permissionHandler too
                // (e.g. a read-only scheduled run inside a yolo interactive conversation).
                permissionHandler?.setPermissionMode(opts.mode.permissionMode);
                const stewardBotUpdate = applicationPolicy ? undefined : await stewardBotPrompt.getUpdate();
                const globalPlaybookUpdate = applicationPolicy ? undefined : await globalPlaybookPrompt.getUpdate();
                if (shouldExit || turnAbortGeneration !== initialAbortGeneration) {
                    lastCodexTurnAborted = true;
                    if (!submitted) session.discardUserInputs(acceptedLocalIds ?? []);
                    logger.debug('[Codex] Turn aborted during preflight');
                    return;
                }
                const { threadId, executionPolicy } = await ensureCodexThread(opts.mode);
                if (shouldExit || turnAbortGeneration !== initialAbortGeneration) {
                    lastCodexTurnAborted = true;
                    if (!submitted) session.discardUserInputs(acceptedLocalIds ?? []);
                    logger.debug('[Codex] Turn aborted after thread setup');
                    return;
                }
                if (isAuthorizedCodexSteward) {
                    // Authoritatively persist threadId BEFORE writing any hidden Steward Bot block into the rollout.
                    await recordStewardBotIdentity({ sessionId: session.sessionId, codexThreadId: threadId });
                }
                if (shouldExit || turnAbortGeneration !== initialAbortGeneration) {
                    lastCodexTurnAborted = true;
                    if (!submitted) session.discardUserInputs(acceptedLocalIds ?? []);
                    logger.debug('[Codex] Turn aborted after steward identity registration');
                    return;
                }
                const includeSkillPathResolutionInstruction = skillPathResolutionInstruction.shouldIncludeInPrompt();

                const includeAppendSystemPrompt = Boolean(
                    opts.mode.appendSystemPrompt && !appendSystemPromptInjected,
                );
                const parentDelegationPrompt = applicationPolicy ? undefined : delegationInstruction.getPrompt();
                const basePrompt = applicationPolicy ? opts.prompt : buildCodexTurnPrompt({
                    message: opts.prompt,
                    mode: opts.mode,
                    includeAppendSystemPrompt,
                    includeBrowserStepInstruction: !browserStepPromptInjected,
                    browserSessionId: session.sessionId,
                    includeSkillPathResolutionInstruction,
                    includeTitleInstruction: first,
                });
                // Inject Steward Bot context inside the hidden per-turn system-prompt envelope so both Turn 1
                // (even on pre-started/resumed threads) and Turn 2+ hot updates to SOUL.md/MEMORY.md take effect reliably.
                // Native fork and raw `--resume` bypasses are blocked authoritatively via stewardBotRegistry.
                const hiddenBlocks = [parentDelegationPrompt, globalPlaybookUpdate?.prompt, stewardBotUpdate?.prompt].filter(Boolean);
                const turnPrompt = hiddenBlocks.length > 0
                    ? `${basePrompt}\n\n<!-- happy:system-prompt:start -->\n${hiddenBlocks.join('\n\n')}\n<!-- happy:system-prompt:end -->`
                    : basePrompt;

                const turnPayload = buildCodexTurnPayload(
                    markPawsTurnOrigin(turnPrompt, codexPawsOriginToken),
                    opts.attachments,
                );
                if (turnPayload.images.length > 0) {
                    logger.debug(`[Codex] Attaching ${turnPayload.images.length} image(s) to turn`);
                }

                const executeArtifactTurn = () => runTurnWithCredentialRecovery({
                    prompt: turnPayload.prompt,
                    sendTurn: async (prompt, attempt, continuing) => {
                        if (shouldExit || turnAbortGeneration !== initialAbortGeneration) {
                            return { aborted: true };
                        }
                        if (session.trackArtifactWriter) await session.trackArtifactWriter(client.artifactWriterPid);
                        if (shouldExit || turnAbortGeneration !== initialAbortGeneration) {
                            return { aborted: true };
                        }
                        activeCredentialTurn = attempt;
                        try {
                            return await client.sendTurnAndWait(
                                continuing ? markPawsTurnOrigin(prompt, codexPawsOriginToken) : prompt,
                                {
                                    model: opts.mode.model,
                                    approvalPolicy: executionPolicy.approvalPolicy,
                                    sandbox: executionPolicy.sandbox,
                                    effort: opts.mode.effort,
                                    images: continuing ? [] : turnPayload.images,
                                    shouldAbort: () => shouldExit || turnAbortGeneration !== initialAbortGeneration,
                                    onBeforeDispatch: () => { submitted = true; },
                                },
                            );
                        } finally { activeCredentialTurn = undefined; }
                    },
                    recovery: credentialRecovery,
                    reconnect: () => client.reconnectAndResumeThread(),
                    onWaiting: () => sendStatusMessage('Codex 登录已失效。请登录此会话原账号并运行 paws codex account upload；凭证更新后会自动继续本条消息。'),
                    onResumed: () => sendStatusMessage('Codex 登录已恢复，正在继续原会话。'),
                    onWaitController: controller => { credentialWaitAbort = controller; },
                    shouldExit: () => shouldExit || turnAbortGeneration !== initialAbortGeneration,
                });
                const result = artifactLeaseSupported && session.withArtifactTurn
                    ? await session.withArtifactTurn(opts.prompt, executeArtifactTurn, client.artifactWriterPid ? [client.artifactWriterPid] : [])
                    : await executeArtifactTurn();
                if (result.aborted) {
                    lastCodexTurnAborted = true;
                    if (!submitted) session.discardUserInputs(acceptedLocalIds ?? []);
                    logger.debug('[Codex] Turn aborted');
                    return;
                }
                if (includeSkillPathResolutionInstruction) {
                    skillPathResolutionInstruction.markPromptSent();
                }
                if (parentDelegationPrompt) delegationInstruction.markPromptSent();
                if (globalPlaybookUpdate) globalPlaybookPrompt.markSent(globalPlaybookUpdate.hash);
                if (stewardBotUpdate) stewardBotPrompt.markSent(stewardBotUpdate.hash);
                first = false;
                browserStepPromptInjected = true;
                if (includeAppendSystemPrompt) {
                    appendSystemPromptInjected = true;
                }
            } catch (error) {
                // A failed preflight never dispatched these inputs. After the
                // native call starts, its outcome may be unknown and the
                // scheduled receipt must remain blocked until reconciled.
                if (!submitted) session.discardUserInputs(acceptedLocalIds ?? []);
                throw error;
            } finally {
                endScheduledDispatch?.();
                permissionHandler?.setPermissionMode(restoreMode);
                await cleanupMediaAttachments((opts.attachments ?? []).filter(isMediaAttachment));
            }
        };

        const runServerStartedTurn = async (
            statusMessage: string,
            start: () => Promise<{ aborted: boolean }>,
        ) => {
            lastCodexTurnAborted = false;
            sendStatusMessage(statusMessage);
            try {
                const result = artifactLeaseSupported && session.withArtifactTurn ? await session.withArtifactTurn(statusMessage, start, client.artifactWriterPid ? [client.artifactWriterPid] : []) : await start();
                if (result.aborted) {
                    lastCodexTurnAborted = true;
                    logger.debug('[Codex] Server-started turn aborted');
                }
            } catch (error) {
                lastCodexTurnFailed = true;
                logger.warn('Error in codex session:', error);
                sendStatusMessage(error instanceof Error ? error.message : 'Process exited unexpectedly');
            } finally {
                finalizeCodexTurn();
            }
        };

        // Share the single Magpie startup deadline (created at startup entry) across thread/start,
        // publishModelConnection, and startup config sync. On any failure or timeout, abort before emitting
        // ready and notify daemon directly with `startupError` in finally (works for both regular & tmux workers).
        await completeCodexProcessorStartup(session, async () => {
            await raceMagpieDeadline(ensureCodexThread({
                permissionMode: currentPermissionMode ?? 'default',
                model: currentModel,
                appendSystemPrompt: currentAppendSystemPrompt,
                effort: currentEffort,
                fast: currentFastMode,
            }), 'ensureCodexThread');
            if (expectMagpieConnection) {
                const remainingPublishMs = (magpieStartupDeadline ?? Date.now()) - Date.now();
                const magpieSynced = remainingPublishMs > 0
                    ? await session.updateMetadataAndVerify(publishModelConnection, { timeoutMs: remainingPublishMs }).catch(() => false)
                    : false;
                if (!magpieSynced) {
                    throw new Error('Magpie model connection metadata update failed or timed out');
                }
            }
            if (!currentModel) throw new Error('The native Codex thread did not report its startup model');
            return { models: codexModelCatalog, modelsUpdatedAt, currentModel, currentEffort: currentEffort ?? null };
        }, expectMagpieConnection || independent ? () => reportSessionStarted() : undefined, magpieStartupDeadline !== undefined ? { metadataDeadlineAt: magpieStartupDeadline } : undefined);
        processorStartupComplete = true;
        delegationPreparation.ready();
        session.reportDelegationReady();

        while (!shouldExit) {
            logActiveHandles('loop-top');
            let message: { message: string; mode: EnhancedMode; isolate: boolean; hash: string; attachments?: PendingAttachment[]; localIds?: string[] } | null = pending;
            pending = null;
            if (!message) {
                // Capture the current signal to distinguish idle-abort from queue close
                const waitSignal = abortController.signal;
                const batch = await messageQueue.waitForMessagesAndGetAsString(waitSignal);
                if (!batch) {
                    // If wait was aborted (e.g., remote abort with no active inference), ignore and continue
                    if (waitSignal.aborted && !shouldExit) {
                        logger.debug('[codex]: Wait aborted while idle; ignoring and continuing');
                        continue;
                    }
                    logger.debug(`[codex]: batch=${!!batch}, shouldExit=${shouldExit}`);
                    break;
                }
                message = batch;
            }

            // Defensive check for TS narrowing
            if (!message) {
                break;
            }

            void queuedMessageStatus.begin();
            try {
                acceptedLocalIds = message.localIds;
                const specialCommand = parseSpecialCommand(applicationPolicy ? '' : message.message);
                if (specialCommand.type && specialCommand.type !== 'plan') {
                    await cleanupMediaAttachments((message.attachments ?? []).filter(isMediaAttachment));
                }

                if (specialCommand.type === 'skills') {
                    const skills = session.getMetadata()?.skills ?? [];
                    const responseText = skills.length > 0
                        ? '**Available Skills**\n\n' + skills.map((skill) => `- /${skill}`).join('\n')
                        : 'No skills available. Try again after the session finishes initializing.';

                    sendImmediateCommandResponse(responseText);
                    continue;
                }

                if (specialCommand.type === 'usage' && specialCommand.usage) {
                    let responseText: string;
                    try {
                        responseText = await respondToUsageCommand(specialCommand.usage.range);
                    } catch (error) {
                        logger.debug('[Codex] Failed to handle /usage command', error);
                        responseText = `Failed to read usage: ${goalErrorMessage(error)}`;
                    }

                    sendImmediateCommandResponse(responseText);
                    continue;
                }

                if (specialCommand.type === 'mcp' && specialCommand.mcp) {
                    let responseText: string;
                    try {
                        responseText = await respondToMcpCommand(specialCommand.mcp.verbose, message.mode);
                    } catch (error) {
                        logger.debug('[Codex] Failed to handle /mcp command', error);
                        responseText = `Failed to read MCP server status: ${goalErrorMessage(error)}`;
                    }

                    sendImmediateCommandResponse(responseText);
                    continue;
                }

                if (specialCommand.type === 'status') {
                    sendImmediateCommandResponse(formatCodexStatus(message.mode));
                    continue;
                }

                if (specialCommand.type === 'diff') {
                    sendImmediateCommandResponse(formatGitDiffSummary());
                    continue;
                }

                if (specialCommand.type === 'fork') {
                    let responseText: string;
                    try {
                        responseText = await respondToForkCommand(message.mode);
                    } catch (error) {
                        logger.debug('[Codex] Failed to handle /fork command', error);
                        responseText = `Failed to fork Codex thread: ${goalErrorMessage(error)}`;
                    }

                    sendImmediateCommandResponse(responseText);
                    continue;
                }

                if (specialCommand.type === 'goal' && specialCommand.goal) {
                    let responseText: string;
                    try {
                        responseText = await respondToGoalCommand(specialCommand.goal, message.mode);
                    } catch (error) {
                        logger.debug('[Codex] Failed to handle /goal command', error);
                        responseText = `Failed to update goal: ${goalErrorMessage(error)}`;
                    }

                    sendImmediateCommandResponse(responseText);
                    continue;
                }

                if (specialCommand.type === 'new') {
                    logger.debug('[Codex] Handling /new command - starting a fresh Codex thread on next prompt');
                    await resetCodexThreadState({ resetFirst: true, localIds: message.localIds });
                    sendImmediateCommandResponse('Started a fresh Codex thread. Send your next message to begin.');
                    continue;
                }

                if (specialCommand.type === 'clear') {
                    logger.debug('[Codex] Handling /clear command - resetting Codex thread state');
                    await resetCodexThreadState({ localIds: message.localIds });
                    sendImmediateCommandResponse('Context was reset');
                    continue;
                }

                if (specialCommand.type === 'compact') {
                    try {
                        const existing = await ensureExistingCodexThread(message.mode);
                        if (!existing) {
                            sendImmediateCommandResponse('No active Codex thread is available to compact.');
                            continue;
                        }

                        await runServerStartedTurn('Compacting Codex context...', () => client.startCompactAndWait({
                            threadId: existing.threadId,
                        }));
                        if (!lastCodexTurnFailed && !lastCodexTurnAborted) {
                            globalPlaybookPrompt.reset();
                            if (isAuthorizedCodexSteward) {
                                stewardBotPrompt.reset();
                            }
                        }
                    } catch (error) {
                        logger.debug('[Codex] Failed to handle /compact command', error);
                        sendImmediateCommandResponse(`Failed to compact Codex context: ${goalErrorMessage(error)}`);
                    }
                    continue;
                }

                if (specialCommand.type === 'review' && specialCommand.review) {
                    try {
                        const { threadId } = await ensureCodexThread(message.mode);
                        if (isAuthorizedCodexSteward) {
                            await recordStewardBotIdentity({
                                sessionId: session.sessionId,
                                codexThreadId: threadId,
                            });
                            const pendingStewardUpdate = applicationPolicy ? undefined : await stewardBotPrompt.getUpdate();
                            if (pendingStewardUpdate) {
                                sendImmediateCommandResponse('Steward Bot SOUL/MEMORY context is not yet synced to this Codex thread (or was recently updated). Send a normal message first so the latest Bot context is loaded, then run /review.');
                                continue;
                            }
                        }
                        const target = specialCommand.review.instructions
                            ? { type: 'custom' as const, instructions: specialCommand.review.instructions }
                            : { type: 'uncommittedChanges' as const };

                        await runServerStartedTurn('Reviewing current changes...', () => client.startReviewAndWait({
                            threadId,
                            target,
                            delivery: 'inline',
                        }));
                    } catch (error) {
                        logger.debug('[Codex] Failed to handle /review command', error);
                        sendImmediateCommandResponse(`Failed to start Codex review: ${goalErrorMessage(error)}`);
                    }
                    continue;
                }

                if (specialCommand.type === 'plan' && specialCommand.plan) {
                    messageBuffer.addMessage(message.message, 'user');
                    const prompt = specialCommand.plan.prompt
                        ?? 'Propose a concise implementation plan for the current task. Do not modify files, run write operations, publish, deploy, or make commits.';
                    const planMode: EnhancedMode = {
                        ...message.mode,
                        permissionMode: 'plan',
                    };

                    try {
                        await runCodexPromptTurn({
                            prompt,
                            mode: planMode,
                            attachments: message.attachments,
                        });
                    } catch (error) {
                        lastCodexTurnFailed = true;
                        logger.warn('Error in codex session:', error);
                        closeFailedCodexTurnIfOpen(error);
                        sendStatusMessage(error instanceof Error ? error.message : 'Process exited unexpectedly');
                    } finally {
                        finalizeCodexTurn();
                    }
                    continue;
                }

                // Display user messages in the UI
                messageBuffer.addMessage(message.message, 'user');

                try {
                    await runCodexPromptTurn({
                        prompt: message.message,
                        mode: message.mode,
                        attachments: message.attachments,
                    });
                } catch (error) {
                    // Only actual errors reach here (process crash, connection failure, etc.)
                    lastCodexTurnFailed = true;
                    logger.warn('Error in codex session:', error);
                    closeFailedCodexTurnIfOpen(error);
                    sendStatusMessage(error instanceof Error ? error.message : 'Process exited unexpectedly');
                } finally {
                    // Reset permission handler, reasoning processor, and diff processor
                    finalizeCodexTurn();
                }
            } finally {
                void queuedMessageStatus.release();
            }
        }

    } catch (error) {
        if (!processorStartupComplete) {
            processorStartupError = error;
            if (independent && !sessionStartReported) {
                independentReceipt = selectionError(error);
                await reportSessionStarted();
            }
            delegationPreparation.fail(error);
        }
        throw error;
    } finally {
        // Notify daemon FIRST on Magpie startup failure (before any cleanup waits!) so both regular and tmux
        // callers immediately receive the explicit startup error rather than waiting for cleanup, heartbeat, or 90s timeout.
        if (!processorStartupComplete && expectMagpieConnection && !sessionStartReported) {
            const failureReason = processorStartupError instanceof Error
                ? processorStartupError.message
                : 'Magpie startup failed';
            let failReportTimer: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([
                reportSessionStarted(failureReason),
                new Promise<void>(resolve => { failReportTimer = setTimeout(resolve, 3_000); }),
            ]).finally(() => { if (failReportTimer) clearTimeout(failReportTimer); });
        }
        // Clean up resources when main loop exits
        logger.debug('[codex]: Final cleanup start');
        archivedBinder?.unbind();
        messageQueue.close();
        if (abortInProgress) {
            await abortInProgress.catch(error => logger.debug('[Codex] Abort failed during shutdown:', error));
            abortInProgress = null;
        }
        permissionHandler.abortAll();
        mcpAppRpcHandlers?.dispose();
        mcpAppBindingRegistry.clear();
        let queueClearTimeout: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                updateQueuedMessageCount(session, 0),
                new Promise<void>((resolve) => {
                    queueClearTimeout = setTimeout(() => {
                        logger.debug('[Codex] Timed out waiting for queued message state to clear during shutdown');
                        resolve();
                    }, 2_000);
                }),
            ]);
        } finally {
            if (queueClearTimeout) clearTimeout(queueClearTimeout);
        }
        await cleanupAllStagedMediaAttachments();
        logActiveHandles('cleanup-start');

        // Cancel offline reconnection if still running
        if (reconnectionHandle) {
            logger.debug('[codex]: Cancelling offline reconnection');
            reconnectionHandle.cancel();
        }

        try {
            logger.debug('[codex]: sendSessionDeath');
            await codexCursorSync;
            // A failed thread/start otherwise leaves an inactive but resumable
            // session with no durable stop proof for its caller to reconcile.
            if (!processorStartupComplete) {
                try {
                    await archiveFailedCodexProcessorStartup(session, processorStartupError);
                } catch (error) {
                    logger.warn('[Codex] Could not persist startup failure lifecycle', error);
                }
            }
            session.sendSessionDeath();
            logger.debug('[codex]: flush begin');
            await session.flush();
            logger.debug('[codex]: flush done');
            logger.debug('[codex]: session.close begin');
            await session.close();
            logger.debug('[codex]: session.close done');
        } catch (e) {
            logger.debug('[codex]: Error while closing session', e);
        }
        logger.debug('[codex]: client.disconnect begin');
        await client.disconnect({ waitForExit: true });
        await accountObserver.finish();
        await cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir).catch(() => undefined);
        logger.debug('[codex]: client.disconnect done');
        // Stop Happy MCP server
        logger.debug('[codex]: happyServer.stop');
        happyServer?.stop();

        // Clean up ink UI
        if (process.stdin.isTTY) {
            logger.debug('[codex]: setRawMode(false)');
            try { process.stdin.setRawMode(false); } catch { }
        }
        // Stop reading from stdin so the process can exit
        if (hasTTY) {
            logger.debug('[codex]: stdin.pause()');
            try { process.stdin.pause(); } catch { }
        }
        // Clear periodic keep-alive to avoid keeping event loop alive
        logger.debug('[codex]: clearInterval(keepAlive)');
        clearInterval(keepAliveInterval);
        if (inkInstance) {
            logger.debug('[codex]: inkInstance.unmount()');
            inkInstance.unmount();
        }
        messageBuffer.clear();

        logActiveHandles('cleanup-end');
        logger.debug('[codex]: Final cleanup completed');
    }
}
