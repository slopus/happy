import { nativeLaunchPolicy } from '@/daemon/appDelegation/nativeLaunchPolicy';
import { createClaudeModelCatalogReader, isClaudeEffortSupported, readClaudeModelCatalog } from './modelCatalog';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

import { ApiClient } from '@/api/api';
import { logger } from '@/ui/logger';
import { loop } from '@/claude/loop';
import { AgentState, Metadata } from '@/api/types';
import packageJson from '../../package.json';
import { Credentials, readSettings } from '@/persistence';
import { EnhancedMode, PermissionMode } from './loop';
import { isMediaAttachment, MessageQueue2, type PendingAttachment } from '@/utils/MessageQueue2';
import { isPlaintextMediaEvent, resolveMediaKind, stagedMediaPath, isMediaFileEvent, buildMediaAttachmentFromBytes, cleanupAllStagedMediaAttachments, cleanupMediaAttachments, secureAndRegisterStagedMediaPath } from '@/api/mediaAttachment';
import { hashObject } from '@/utils/deterministicJson';
import { parseSpecialCommand } from '@/parsers/specialCommands';
import { getEnvironmentInfo } from '@/ui/doctor';
import { configuration } from '@/configuration';
import { selectClaudeConfiguration, selectionError, takeIndependentSelection, type SelectionReceipt } from '@/daemon/independentSelection';
import { getWorkerInstanceId, notifyDaemonSessionStarted } from '@/daemon/controlClient';
import { scheduledTaskControlProof } from '@/daemon/scheduledTasks/mcpControlHandler';
import { initialMachineMetadata } from '@/daemon/machineMetadata';
import { startHappyServer } from '@/claude/utils/startHappyServer';
import { startHookServer } from '@/claude/utils/startHookServer';
import { generateHookSettingsFile, cleanupHookSettingsFile } from '@/claude/utils/generateHookSettings';
import { registerKillSessionHandler } from './registerKillSessionHandler';
import { projectPath } from '../projectPath';
import { resolve } from 'node:path';
import { startOfflineReconnection, connectionState } from '@/utils/serverConnectionErrors';
import { claudeLocal } from '@/claude/claudeLocal';
import { createSessionScanner } from '@/claude/utils/sessionScanner';
import { Session } from './session';
import { applySandboxPermissionPolicy, resolveInitialClaudePermissionMode, resolveRemoteClaudePermissionMode } from './utils/permissionMode';
import {
    SCHEDULED_PERMISSION_ENV,
    assertScheduledRuntimeSupported,
    consumeScheduledInitialTitle,
    scheduledLaunchPermission,
} from '@/daemon/scheduledTasks/permissions';
import { SCHEDULED_TASK_MCP_WRITE_TOOL_NAMES } from '@/daemon/scheduledTasks/mcpTools';
import { decodeBase64, encodeBase64 } from '@/api/encryption';
import type { Session as ApiSession } from '@/api/types';
import { getProjectPath } from './utils/path';
import { claudeFindLastSession } from './utils/claudeFindLastSession';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RawJSONLinesSchema, type RawJSONLines } from './types';
import { registerSessionTitleWorker } from '@/title/sessionTitleWorker';
import type { WorkerSessionStartupLifecycle } from '@/api/sessionStartupTrace';
import { consumeStewardBotLaunchBinding, consumeStewardBotLaunchScope, loadStewardBotTurnContext, pinStewardScope } from '@/daemon/stewardBotContext';
import { cleanupBotSkillIsolationDir, consumeBotSkillIsolationConfig } from '@/daemon/steward/botSkillIsolation';
import { readGlobalPlaybook } from '@/daemon/globalPlaybook';
import { hasRecordedStewardBotSessions, isRecordedStewardBotIdentity, recordStewardBotIdentity } from '@/daemon/stewardBotRegistry';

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
}

const DEFAULT_CLAUDE_PERMISSION_MODE: PermissionMode = 'yolo';
const DEFAULT_CLAUDE_MODEL = 'opus';
const DEFAULT_CLAUDE_EFFORT: 'low' | 'medium' | 'high' | 'xhigh' | 'max' = 'medium';
const PAWS_SLASH_COMMAND_RE = /<command-name>\s*\/?paws\s*<\/command-name>/i;

function isPawsSlashCommandContent(content: string): boolean {
    return PAWS_SLASH_COMMAND_RE.test(content) || content.trim() === '/paws';
}

function isPawsSlashCommandMessage(message: RawJSONLines): boolean {
    if (message.type !== 'user') return false;
    const content = (message as any).message?.content;
    return typeof content === 'string' && isPawsSlashCommandContent(content);
}

function withoutAttachTriggerTurn(messages: RawJSONLines[]): RawJSONLines[] {
    let attachTriggerIndex = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (isPawsSlashCommandMessage(messages[i])) {
            attachTriggerIndex = i;
            break;
        }
    }
    return attachTriggerIndex === -1 ? messages : messages.slice(0, attachTriggerIndex);
}

function resolveAndPinClaudeResumeArgs(
    args: string[] | undefined,
    workingDirectory: string,
): { resumeId?: string; hasBareResumePicker: boolean; normalizedArgs: string[] | undefined } {
    if (!args || args.length === 0) {
        return { hasBareResumePicker: false, normalizedArgs: args };
    }
    let explicitResumeId: string | undefined;
    let hasContinueOrBareResume = false;
    let hasBareResume = false;
    const stripped: string[] = [];

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--resume' || arg === '-r') {
            const next = i + 1 < args.length ? args[i + 1]?.trim() : '';
            if (next && !next.startsWith('-')) {
                explicitResumeId = next;
                i++;
            } else {
                hasContinueOrBareResume = true;
                hasBareResume = true;
            }
            continue;
        }
        if (arg.startsWith('--resume=')) {
            const val = arg.slice('--resume='.length).trim();
            if (val) {
                explicitResumeId = val;
            } else {
                hasContinueOrBareResume = true;
                hasBareResume = true;
            }
            continue;
        }
        if (arg === '--continue' || arg === '-c') {
            hasContinueOrBareResume = true;
            continue;
        }
        stripped.push(arg);
    }

    if (explicitResumeId) {
        return {
            resumeId: explicitResumeId,
            hasBareResumePicker: false,
            normalizedArgs: [...stripped, '--resume', explicitResumeId],
        };
    }
    if (hasContinueOrBareResume) {
        const lastSession = claudeFindLastSession(workingDirectory) ?? undefined;
        if (lastSession) {
            // Pin the verified session ID explicitly so downstream claudeLocal / Claude CLI cannot re-select a different session.
            return {
                resumeId: lastSession,
                hasBareResumePicker: false,
                normalizedArgs: [...stripped, '--resume', lastSession],
            };
        }
        return {
            resumeId: undefined,
            hasBareResumePicker: hasBareResume,
            normalizedArgs: stripped,
        };
    }
    return { hasBareResumePicker: false, normalizedArgs: args };
}

export async function runClaude(
    credentials: Credentials,
    options: StartOptions = {},
    startupLifecycle?: WorkerSessionStartupLifecycle,
): Promise<void> {
    logger.debug(`[CLAUDE] ===== CLAUDE MODE STARTING =====`);
    logger.debug(`[CLAUDE] This is the Claude agent, NOT Gemini`);
    
    const independent = takeIndependentSelection();
    const stewardBotLaunchScope = consumeStewardBotLaunchScope();
    const stewardBotLaunchBinding = consumeStewardBotLaunchBinding();
    const botSkillIsolation = consumeBotSkillIsolationConfig();
    const botInitialModel = process.env.HAPPY_BOT_INITIAL_MODEL?.trim() || undefined;
    const botInitialEffort = process.env.HAPPY_BOT_INITIAL_EFFORT?.trim() || undefined;
    delete process.env.HAPPY_BOT_INITIAL_MODEL;
    delete process.env.HAPPY_BOT_INITIAL_EFFORT;
    const scheduledInitialTitle = consumeScheduledInitialTitle();
    if (!options.model && botInitialModel) {
        options.model = botInitialModel;
    }
    const workingDirectory = process.cwd();
    const resolvedResume = resolveAndPinClaudeResumeArgs(options.claudeArgs, workingDirectory);
    const cliResumeClaudeSessionId = resolvedResume.resumeId;
    const effectiveClaudeArgs = resolvedResume.normalizedArgs;
    const reconnectHappySessionId = process.env.HAPPY_RECONNECT_SESSION_ID?.trim() || undefined;
    if (resolvedResume.hasBareResumePicker && await hasRecordedStewardBotSessions()) {
        throw new Error('Cannot open interactive Claude --resume picker while Steward Bot sessions exist; pass an explicit session ID.');
    }
    if (!stewardBotLaunchScope && (cliResumeClaudeSessionId || reconnectHappySessionId)) {
        // Block un-scoped CLI/daemon resumes (including local `paws resume`, `--resume`, and `--continue`/`-c`) of recorded Steward Bot sessions BEFORE creating any session or entering loop().
        if (await isRecordedStewardBotIdentity({
            sessionId: reconnectHappySessionId,
            claudeSessionId: cliResumeClaudeSessionId,
        })) {
            throw new Error('Cannot resume a Steward Bot Claude session without its authorized Project Small Steward context.');
        }
    }
    const pinnedStewardScopePromise = stewardBotLaunchScope ? pinStewardScope(stewardBotLaunchScope) : Promise.resolve(null);
    const applicationPolicy = nativeLaunchPolicy();
    const sessionTag = applicationPolicy ? `app-service:${applicationPolicy.binding.id}` : randomUUID();
    if (applicationPolicy) {
        options.startingMode = 'remote';
        options.model = applicationPolicy.binding.requestedModel ?? undefined;
        options.permissionMode = applicationPolicy.binding.permissionMode === 'yolo' ? 'yolo' : 'plan';
    }

    // Log environment info at startup
    logger.debugLargeJson('[START] Happy process started', getEnvironmentInfo());
    logger.debug(`[START] Options: startedBy=${options.startedBy}, startingMode=${options.startingMode}`);

    // Validate daemon spawn requirements - fail fast on invalid config
    if (options.startedBy === 'daemon' && options.startingMode === 'local') {
        throw new Error('Daemon-spawned sessions cannot use local/interactive mode. Use --happy-starting-mode remote or spawn sessions directly from terminal.');
    }

    // Set backend for offline warnings (before any API calls)
    connectionState.setBackend('Claude');

    // Create session service
    const api = await ApiClient.create(credentials, startupLifecycle);

    // Create a new session
    let state: AgentState = {};

    // Get machine ID from settings (should already be set up)
    const settings = await readSettings();
    let machineId = settings?.machineId
    if (machineId && api.assertUnmanagedArtifactRunner) await api.assertUnmanagedArtifactRunner(machineId, workingDirectory);
    const sandboxConfig = options.noSandbox ? undefined : settings?.sandboxConfig;
    const sandboxEnabled = Boolean(sandboxConfig?.enabled);
    const scheduledPermission = scheduledLaunchPermission('claude');
    if (scheduledPermission) assertScheduledRuntimeSupported(sandboxEnabled, process.env.HAPPY_SCHEDULED_PERMISSION_MODE);
    const initialPermissionMode = scheduledPermission ?? applySandboxPermissionPolicy(
        resolveInitialClaudePermissionMode(options.permissionMode ?? DEFAULT_CLAUDE_PERMISSION_MODE, options.claudeArgs),
        sandboxEnabled,
    );
    const dangerouslySkipPermissions =
        initialPermissionMode === 'bypassPermissions' ||
        initialPermissionMode === 'yolo' ||
        sandboxEnabled ||
        Boolean(options.claudeArgs?.includes('--dangerously-skip-permissions'));
    if (!machineId) {
        console.error(`[START] No machine ID found in settings, which is unexpected since authAndSetupMachineIfNeeded should have created it. Please report this issue on https://github.com/slopus/happy-cli/issues`);
        process.exit(1);
    }
    logger.debug(`Using machineId: ${machineId}`);

    // Create machine if it doesn't exist
    await api.getOrCreateMachine({
        machineId,
        metadata: initialMachineMetadata
    });

    // Lineage from the daemon's spawn RPC (set by app-side fork / duplicate).
    const forkedFromSessionId = process.env.HAPPY_FORKED_FROM_SESSION_ID;
    const forkedFromMessageId = process.env.HAPPY_FORKED_FROM_MESSAGE_ID;
    const crossAgentRequestId = process.env.HAPPY_CROSS_AGENT_REQUEST_ID;
    const crossAgentSourceAgent = process.env.HAPPY_CROSS_AGENT_SOURCE_AGENT;
    const isLinkedClaudeChild = process.env.HAPPY_LINKED_CHILD_SESSION === '1';
    delete process.env.HAPPY_CROSS_AGENT_REQUEST_ID;
    delete process.env.HAPPY_CROSS_AGENT_SOURCE_AGENT;
    const isReconnectingSession = Boolean(
        process.env.HAPPY_RECONNECT_SESSION_ID
        && process.env.HAPPY_RECONNECT_ENCRYPTION_KEY
        && process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT,
    );

    let metadata: Metadata = {
        path: workingDirectory,
        host: os.hostname(),
        version: packageJson.version,
        os: os.platform(),
        machineId: machineId,
        homeDir: os.homedir(),
        happyHomeDir: configuration.happyHomeDir,
        happyLibDir: projectPath(),
        happyToolsDir: resolve(projectPath(), 'tools', 'unpacked'),
        startedFromDaemon: options.startedBy === 'daemon',
        hostPid: process.pid,
        startedBy: options.startedBy || 'terminal',
        // Initialize lifecycle state
        lifecycleState: 'running',
        lifecycleStateSince: Date.now(),
        flavor: 'claude',
        capabilities: { conversationNativeResume: 1 },
        ...(applicationPolicy ? { application: { appId: applicationPolicy.binding.appId, bindingId: applicationPolicy.binding.id } } : {}),
        ...(stewardBotLaunchScope && !isLinkedClaudeChild && !forkedFromSessionId && !applicationPolicy
            ? (stewardBotLaunchBinding
                ? { stewardBot: { ...stewardBotLaunchBinding, scopePath: stewardBotLaunchScope } }
                : { goalBoard: { featurePath: stewardBotLaunchScope, stewardBot: true } })
            : {}),
        sandbox: sandboxConfig?.enabled ? sandboxConfig : null,
        dangerouslySkipPermissions,
        ...(forkedFromSessionId ? { parentSessionId: forkedFromSessionId } : {}),
        ...(isLinkedClaudeChild ? { linkedChildSession: true } : {}),
        ...(crossAgentRequestId ? { crossAgentRequestId } : {}),
        ...(crossAgentSourceAgent === 'claude' || crossAgentSourceAgent === 'codex' ? { crossAgentSourceAgent } : {}),
        ...(forkedFromMessageId ? { forkedFromMessageId } : {}),
        ...(scheduledInitialTitle && !isReconnectingSession ? { summary: { text: scheduledInitialTitle, updatedAt: Date.now() } } : {}),
    };

    // Check for session reconnection env vars (set by daemon for resume-in-place)
    const reconnectSessionId = process.env.HAPPY_RECONNECT_SESSION_ID;
    const reconnectKeyBase64 = process.env.HAPPY_RECONNECT_ENCRYPTION_KEY;
    const reconnectVariant = process.env.HAPPY_RECONNECT_ENCRYPTION_VARIANT as 'legacy' | 'dataKey' | undefined;
    const reconnectSeq = process.env.HAPPY_RECONNECT_SEQ;
    const reconnectMetadataVersion = process.env.HAPPY_RECONNECT_METADATA_VERSION;
    const reconnectAgentStateVersion = process.env.HAPPY_RECONNECT_AGENT_STATE_VERSION;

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
        response = await api.getOrCreateSession({ tag: sessionTag, metadata, state });
    }

    // Handle server unreachable case - run Claude locally with hot reconnection
    // Note: connectionState.notifyOffline() was already called by api.ts with error details
    if (!response && applicationPolicy) throw new Error('Native application session requires server connectivity');
    if (!response && stewardBotLaunchScope) throw new Error('Steward Bot session requires server connectivity');
    if (!response) {
        let offlineSessionId: string | null = null;

        const reconnection = startOfflineReconnection({
            serverUrl: configuration.serverUrl,
            onReconnected: async () => {
                const resp = await api.getOrCreateSession({ tag: randomUUID(), metadata, state });
                if (!resp) throw new Error('Server unavailable');
                const session = api.sessionSyncClient(resp);
                const scanner = await createSessionScanner({
                    sessionId: null,
                    workingDirectory,
                    onMessage: (msg) => session.sendClaudeSessionMessage(msg)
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
                claudeArgs: effectiveClaudeArgs,
                mcpServers: {},
                allowedTools: [],
                sandboxConfig,
            });
        } finally {
            reconnection.cancel();
        }
        process.exit(0);
    }

    logger.debug(`Session created: ${response.id}`);

    // Always report to daemon if it exists (on reconnect, report after server metadata syncs hostPid/sandbox)
    const reportClaudeSessionStarted = async (reportedMetadata: Metadata, metadataSynced = true, receipt?: SelectionReceipt) => {
        try {
            logger.debug(`[START] Reporting session ${response.id} to daemon`);
            const result = await notifyDaemonSessionStarted(response.id, reportedMetadata, {
                encryptionKey: encodeBase64(response.encryptionKey),
                encryptionVariant: response.encryptionVariant,
                seq: response.seq,
                metadataVersion: response.metadataVersion,
                agentStateVersion: response.agentStateVersion,
            }, {
                perTurnPermissions: 1,
                sandboxEnabled: Boolean(sandboxConfig?.enabled),
                metadataSynced,
                controlProof: credentials.token ? scheduledTaskControlProof(credentials.token) : undefined,
            }, receipt);
            if (result.error) {
                logger.debug(`[START] Failed to report to daemon (may not be running):`, result.error);
            } else {
                logger.debug(`[START] Reported session ${response.id} to daemon`);
            }
        } catch (error) {
            logger.debug('[START] Failed to report to daemon (may not be running):', error);
        }
    };
    if (!reconnectSessionId && !independent) {
        await reportClaudeSessionStarted(metadata, true);
    }

    // SDK metadata (tools, slash commands) is now extracted from the
    // system.init message in claudeRemote.ts via onSDKMetadata callback

    // Create realtime session
    const session = api.sessionSyncClient(response);
    let currentSession: Session | null = null;
    let currentRunMode: 'local' | 'remote' = options.startingMode ?? 'local';
    let discoverModels: (() => Promise<import('./modelCatalog').NativeClaudeModelCatalog>) | null = null;
    if (!applicationPolicy) {
        const readModels = createClaudeModelCatalogReader(directory => readClaudeModelCatalog({
            directory, env: { ...process.env, ...options.claudeEnvVars },
        }));
        discoverModels = async () => {
            const inLocalMode = () => currentRunMode === 'local';
            if (options.claudeArgs?.some(arg => /^--(settings|setting-sources|profile)(=|$)/.test(arg)) || inLocalMode()) {
                throw new Error('Model discovery is unavailable for this local launch context');
            }
            const expected = currentSession?.modelCatalogConnection;
            if (expected === null) throw new Error('The active Claude connection cannot be verified. Reconnect this session.');
            const catalog = await readModels(workingDirectory);
            const actual = currentSession?.modelCatalogConnection;
            if (inLocalMode() || actual === null || (expected && expected !== actual) || (actual && actual !== catalog.connectionKey)) {
                throw new Error('Claude connection changed. Reconnect this session before refreshing models.');
            }
            await session.updateMetadataAndAwait(current => (current.modelsUpdatedAt ?? 0) > catalog.observedAt ? current : ({
                ...current, models: catalog.models, modelsUpdatedAt: catalog.observedAt,
            }));
            return catalog;
        };
        session.rpcHandlerManager.registerHandler('refreshModels', async () => {
            await discoverModels!();
            return { success: true };
        });
        if (!reconnectSessionId) {
            session.updateMetadata(current => ({ ...current, capabilities: { ...current.capabilities, claudeModelCatalogRefresh: true } }));
        }
    }

    if (independent) {
        try {
            if (!discoverModels) throw new Error('No Claude model catalog');
            const catalog = await discoverModels();
            const receipt = selectClaudeConfiguration(independent, catalog.models, options.model ?? DEFAULT_CLAUDE_MODEL);
            await reportClaudeSessionStarted(metadata, true, receipt);
        } catch (error) {
            await reportClaudeSessionStarted(metadata, false, selectionError(error));
            throw error;
        }
    }

    // On reconnect, un-archive the session, sync current hostPid/sandbox to server, and skip replaying old messages.
    if (reconnectSessionId) {
        session.suppressNextArchiveSignal();
        session.skipExistingMessages();
        const reconnectMetadataSynced = await session.updateMetadataAndVerify((meta) => ({
            ...meta,
            hostPid: process.pid,
            sandbox: metadata.sandbox,
            capabilities: {
                ...meta.capabilities,
                conversationNativeResume: 1,
                ...(!applicationPolicy ? { claudeModelCatalogRefresh: true } : {}),
            },
            lifecycleState: 'running',
            archivedBy: undefined,
        }), { timeoutMs: 15_000 }).catch(() => false);
        await reportClaudeSessionStarted({ ...(session.getMetadata() ?? metadata), hostPid: process.pid }, reconnectMetadataSynced);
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
            const parsedMessages: RawJSONLines[] = [];
            let skippedInvalidLines = 0;
            let backfilled = 0;
            for (const line of lines) {
                if (line.trim().length === 0) continue;
                let parsed: unknown;
                try { parsed = JSON.parse(line); } catch { continue; }
                const result = RawJSONLinesSchema.safeParse(parsed);
                if (!result.success) {
                    skippedInvalidLines += 1;
                    continue;
                }
                parsedMessages.push(result.data as RawJSONLines);
            }
            const messagesToBackfill = withoutAttachTriggerTurn(parsedMessages);
            for (const message of messagesToBackfill) {
                session.sendClaudeSessionMessage(message);
                backfilled += 1;
            }
            // Imported messages describe closed history, not a new live turn.
            // Without its terminal event the UI queues the first real prompt.
            if (crossAgentSourceAgent && backfilled > 0) {
                session.closeClaudeSessionTurn('completed');
            }
            const skippedAttachMessages = parsedMessages.length - messagesToBackfill.length;
            logger.debug(`[FORK BACKFILL] Replayed ${backfilled} historical messages from ${jsonlPath}; skippedAttachMessages=${skippedAttachMessages}; skippedInvalidLines=${skippedInvalidLines}`);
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
            if (entry.text === text) {
                recentAppPrompts.splice(i, 1);
                return true;
            }
        }
        return false;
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
            if ((raw as any).isSidechain) return;
            const content = (raw as any).message?.content;
            if (typeof content !== 'string') return;
            if (isPawsSlashCommandContent(content)) return;
            // Drop empty / whitespace-only lines.
            if (content.trim().length === 0) return;
            // App-sent prompts will show up here because the SDK
            // writes them to the JSONL — dedupe by content.
            if (consumeAppPrompt(content)) return;
            session.sendClaudeSessionMessage(raw);
        },
    });

    let archiveCurrentSession: ((reason?: string) => void) | null = null;

    // Start Happy MCP server
    const happyServer = await startHappyServer(session, {
        delegationContext: () => ({ permissionMode: currentPermissionMode ?? 'read-only', appendSystemPrompt: currentAppendSystemPrompt }),
        independentSettings: () => ({
            // A cleared Claude model selects the SDK's literal default, not Paws' initial opus override.
            currentModel: currentModel ?? 'default',
            currentEffort: currentEffort && isClaudeEffortSupported(currentEffort, currentModel, session.getMetadata()?.models)
                ? currentEffort : null,
        }),
        archiveSession: async (reason?: string) => {
            if (!archiveCurrentSession) {
                return { success: false, error: 'Archive handler is not ready' };
            }
            archiveCurrentSession(reason);
            return { success: true };
        },
    });
    logger.debug(`[START] Happy MCP server started on port ${new URL(happyServer.url).port}`);

    // Variable to track current session instance (updated via onSessionReady callback)
    // Used by hook server to notify Session when Claude changes session ID

    let claudeStewardIdentityChain: Promise<void> = Promise.resolve();
    const failedClaudeStewardIds = new Set<string>();
    let claudeStewardIdentityError: Error | null = null;
    const persistClaudeStewardNativeId = (nativeId: string) => {
        if (!stewardBotLaunchScope || applicationPolicy || isLinkedClaudeChild || session.getMetadata()?.parentSessionId) {
            return;
        }
        claudeStewardIdentityChain = claudeStewardIdentityChain
            .then(() => recordStewardBotIdentity({
                sessionId: session.sessionId,
                claudeSessionId: nativeId,
            }))
            .then(() => {
                failedClaudeStewardIds.delete(nativeId);
                if (failedClaudeStewardIds.size === 0) {
                    claudeStewardIdentityError = null;
                }
            })
            .catch((error) => {
                failedClaudeStewardIds.add(nativeId);
                claudeStewardIdentityError = error instanceof Error ? error : new Error(String(error));
                logger.warn('[START] Failed to record Claude Steward Bot native session ID:', error);
            });
    };

    // Start Hook server for receiving Claude session notifications
    const hookServer = await startHookServer({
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
            persistClaudeStewardNativeId(sessionId);
        }
    });
    logger.debug(`[START] Hook server started on port ${hookServer.port}`);

    // Generate hook settings file for Claude
    const hookSettingsPath = generateHookSettingsFile(hookServer.port);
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

    // Import MessageQueue2 and create message queue
    const messageQueue = new MessageQueue2<EnhancedMode>(mode => hashObject({
        isPlan: mode.permissionMode === 'plan',
        model: mode.model,
        fallbackModel: mode.fallbackModel,
        customSystemPrompt: mode.customSystemPrompt,
        appendSystemPrompt: mode.appendSystemPrompt,
        allowedTools: mode.allowedTools,
        disallowedTools: mode.disallowedTools,
        effort: mode.effort,
    }));
    messageQueue.setOnDiscard(localIds => session.discardUserInputs(localIds));

    // Forward messages to the queue
    // Permission modes: Use the unified 7-mode type, mapping happens at SDK boundary in claudeRemote.ts
    let currentPermissionMode: PermissionMode | undefined = initialPermissionMode;
    let currentModel: string | undefined = options.model ?? DEFAULT_CLAUDE_MODEL; // Track current model state
    let currentFallbackModel: string | undefined = undefined; // Track current fallback model
    let currentCustomSystemPrompt: string | undefined = undefined; // Track current custom system prompt
    let currentAppendSystemPrompt: string | undefined = undefined; // Track current append system prompt
    let currentAllowedTools: string[] | undefined = undefined; // Track current allowed tools
    let currentDisallowedTools: string[] | undefined = undefined; // Track current disallowed tools
    // A model-only selection must use that model's native default, not Claude's usual Paws override.
    let currentEffort: string | undefined = independent ? independent.effort : (botInitialEffort ?? DEFAULT_CLAUDE_EFFORT);

    const resetCurrentModeDefaults = () => {
        currentPermissionMode = initialPermissionMode;
        currentModel = options.model ?? DEFAULT_CLAUDE_MODEL;
        currentFallbackModel = undefined;
        currentCustomSystemPrompt = undefined;
        currentAppendSystemPrompt = undefined;
        currentAllowedTools = undefined;
        currentDisallowedTools = undefined;
        currentEffort = botInitialEffort ?? DEFAULT_CLAUDE_EFFORT;
        logger.debug('[loop] Reset current mode defaults after abort');
    };

    // Exit when session is archived from web/mobile
    session.on('archived', () => {
        logger.debug('[loop] Session archived from web/mobile, cleaning up...');
        cleanup();
    });

    // Handle file events — each download promise resolves to its own decoded
    // attachment (or null). drainAttachmentsForUserMessage on the next text
    // claims the in-flight set atomically; later file events go into a fresh
    // bucket bound to the next message — no shared push-array between batches.
    session.onFileEvent((fileEvent) => {
        const ev = fileEvent.content.data.ev;
        logger.debug(`[loop] File event received: ${ev.name} (${ev.size} bytes, ref: ${ev.ref})`);
        const downloadPromise = (async (): Promise<PendingAttachment | null> => {
            try {
                // Plaintext audio/video lane: stream to disk, never into memory,
                // and carry only the local path to the prompt.
                if (isPlaintextMediaEvent(ev)) {
                    const kind = resolveMediaKind(ev);
                    const destPath = stagedMediaPath(ev, new Date().toISOString(), 0);
                    await session.streamAttachmentToDisk(ev.ref, destPath);
                    await secureAndRegisterStagedMediaPath(destPath);
                    logger.debug(`[loop] Streamed ${kind} attachment to ${destPath} (${ev.size} bytes)`);
                    return { kind, localPath: destPath, size: ev.size, mimeType: ev.mimeType ?? 'application/octet-stream', name: ev.name };
                }
                const decrypted = await session.downloadAndDecryptAttachment(ev.ref);
                if (!decrypted) {
                    logger.debug(`[loop] Failed to decrypt attachment: ${ev.name}`);
                    return null;
                }
                logger.debug(`[loop] Attachment decrypted: ${ev.name} (${decrypted.length} bytes)`);
                // Encrypted media lane: audio/video that travelled the E2E path
                // (like images) — write the decrypted bytes to disk and hand the
                // model the local path instead of feeding it as an image.
                if (isMediaFileEvent(ev)) {
                    const media = await buildMediaAttachmentFromBytes(ev, decrypted, new Date().toISOString(), 0);
                    logger.debug(`[loop] Staged ${media.kind} attachment to ${media.localPath} (${media.size} bytes)`);
                    return media;
                }
                return { data: decrypted, mimeType: ev.mimeType ?? 'image/jpeg', name: ev.name };
            } catch (error) {
                logger.debug(`[loop] Failed to download attachment: ${ev.name}`, { error });
                return null;
            }
        })();
        session.trackAttachmentDownload(downloadPromise);
    });

    // Claim each message's attachment bucket immediately, then process user
    // messages in arrival order. ApiSession intentionally invokes callbacks
    // without awaiting them; serializing here prevents an earlier attachment
    // download from enqueueing behind a later /clear or /compact command.
    let userMessageProcessing: Promise<void> = Promise.resolve();
    session.onUserMessage((message) => {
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
            message.meta = undefined;
        }

        // Stamp the prompt so the remote-mode JSONL scanner can dedupe
        // it later — the SDK is about to write this same text to disk
        // with a real Claude uuid, and we don't want to re-forward it.
        if (message?.content?.text) {
            recordAppPrompt(message.content.text);
        }

        // Claim every file attachment that arrived strictly before this text.
        // New file events from this point on belong to the next user message.
        const attachmentsForThisMessagePromise = session.drainAttachmentsForUserMessage();

        let enqueued = false;
        const processing = userMessageProcessing.then(async () => {
            const attachmentsForThisMessage = await attachmentsForThisMessagePromise;

            const isScheduledMessage = Boolean(message.meta?.scheduledRun);
            // Resolve permission mode from meta - pass through as-is, mapping happens at SDK boundary.
            // Scheduled turns enforce their own task permission ceiling without mutating the user's interactive mode.
            let messagePermissionMode: PermissionMode | undefined = currentPermissionMode;
            if (message.meta?.permissionMode) {
                const previousPermissionMode = currentPermissionMode;
                messagePermissionMode = resolveRemoteClaudePermissionMode(
                    currentPermissionMode,
                    message.meta.permissionMode,
                    sandboxEnabled,
                    message.meta.permissionModeExplicit === true || isScheduledMessage,
                );
                if (!isScheduledMessage) {
                    currentPermissionMode = messagePermissionMode;
                }
                const ignoredDefaultDowngrade =
                    !isScheduledMessage
                    && (previousPermissionMode === 'bypassPermissions' || previousPermissionMode === 'yolo')
                    && message.meta.permissionMode === 'default'
                    && message.meta.permissionModeExplicit !== true
                    && currentPermissionMode === previousPermissionMode;
                if (ignoredDefaultDowngrade) {
                    logger.debug(`[loop] Ignoring permission mode downgrade from ${previousPermissionMode} to default`);
                } else {
                    logger.debug(`[loop] Permission mode ${isScheduledMessage ? 'scoped for scheduled turn' : 'updated from user message'} to: ${messagePermissionMode}`);
                }
            } else {
                logger.debug(`[loop] User message received with no permission mode override, using current: ${currentPermissionMode}`);
            }

            // Resolve model - use message.meta.model if provided, otherwise use current model
            let messageModel = currentModel;
            if (message.meta?.hasOwnProperty('model')) {
                messageModel = message.meta.model || undefined; // null becomes undefined
                if (!isScheduledMessage) {
                    currentModel = messageModel;
                }
                logger.debug(`[loop] Model ${isScheduledMessage ? 'scoped for scheduled turn' : 'updated from user message'}: ${messageModel || 'reset to default'}`);
            } else {
                logger.debug(`[loop] User message received with no model override, using current: ${currentModel || 'default'}`);
            }

            // Resolve custom system prompt - use message.meta.customSystemPrompt if provided, otherwise use current
            let messageCustomSystemPrompt = currentCustomSystemPrompt;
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
                messageFallbackModel = message.meta.fallbackModel || undefined; // null becomes undefined
                currentFallbackModel = messageFallbackModel;
                logger.debug(`[loop] Fallback model updated from user message: ${messageFallbackModel || 'reset to none'}`);
            } else {
                logger.debug(`[loop] User message received with no fallback model override, using current: ${currentFallbackModel || 'none'}`);
            }

            // Resolve append system prompt - use message.meta.appendSystemPrompt if provided, otherwise use current
            let messageAppendSystemPrompt = currentAppendSystemPrompt;
            if (message.meta?.hasOwnProperty('appendSystemPrompt')) {
                messageAppendSystemPrompt = message.meta.appendSystemPrompt || undefined; // null becomes undefined
                currentAppendSystemPrompt = messageAppendSystemPrompt;
                logger.debug(`[loop] Append system prompt updated from user message: ${messageAppendSystemPrompt ? 'set' : 'reset to none'}`);
            } else {
                logger.debug(`[loop] User message received with no append system prompt override, using current: ${currentAppendSystemPrompt ? 'set' : 'none'}`);
            }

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
                messageDisallowedTools = message.meta.disallowedTools || undefined; // null becomes undefined
                currentDisallowedTools = messageDisallowedTools;
                logger.debug(`[loop] Disallowed tools updated from user message: ${messageDisallowedTools ? messageDisallowedTools.join(', ') : 'reset to none'}`);
            } else {
                logger.debug(`[loop] User message received with no disallowed tools override, using current: ${currentDisallowedTools ? currentDisallowedTools.join(', ') : 'none'}`);
            }

            // Resolve effort — pass through to Claude SDK as the `effort` option.
            // The installed runtime, rather than this package's release date, defines supported levels.
            let effortModels = session.getMetadata()?.models;
            const requestedEffort = message.meta?.effort;
            let effortDiscoveryFailed = false;
            if (typeof requestedEffort === 'string' && !effortModels?.find(model => model.code === (messageModel ?? 'default'))
                && !isClaudeEffortSupported(requestedEffort, messageModel) && discoverModels) {
                try { effortModels = (await discoverModels()).models; }
                catch {
                    effortDiscoveryFailed = true;
                    currentEffort = undefined;
                    session.sendSessionEvent({ type: 'message', message: 'Could not verify model reasoning levels; using the CLI default for this message.' });
                }
            }
            let messageEffort = currentEffort && isClaudeEffortSupported(currentEffort, messageModel, effortModels) ? currentEffort : undefined;
            if (message.meta?.hasOwnProperty('effort')) {
                const incoming = (message.meta as Record<string, unknown>).effort;
                if (incoming === null || incoming === undefined) {
                    messageEffort = undefined;
                    currentEffort = undefined;
                    logger.debug(`[loop] Effort reset to default`);
                } else if (!effortDiscoveryFailed && typeof incoming === 'string' && isClaudeEffortSupported(incoming, messageModel, effortModels)) {
                    messageEffort = incoming;
                    if (!isScheduledMessage) currentEffort = messageEffort;
                    logger.debug(`[loop] Effort ${isScheduledMessage ? 'scoped for scheduled turn' : 'updated from user message'}: ${messageEffort}`);
                } else {
                    logger.debug(`[loop] Ignoring invalid effort from user message: ${String(incoming)}`);
                }
            } else {
                logger.debug(`[loop] User message received with no effort override, using current: ${currentEffort ?? 'default'}`);
            }

            // Check for special commands before processing
            const specialCommand = parseSpecialCommand(applicationPolicy || message.meta?.sessionMail ? '' : message.content.text);

            const liveMetaForPlaybook = session.getMetadata();
            let playbookCustomSystemPrompt = messageCustomSystemPrompt;
            let playbookAppendSystemPrompt = messageAppendSystemPrompt;
            if (
                !applicationPolicy
                && !isLinkedClaudeChild
                && !liveMetaForPlaybook?.delegatedTask
                && !liveMetaForPlaybook?.linkedChildSession
                && !liveMetaForPlaybook?.application
                && !liveMetaForPlaybook?.sandbox?.enabled
            ) {
                const playbook = await readGlobalPlaybook();
                if (playbook?.prompt) {
                    if (playbookCustomSystemPrompt) {
                        playbookCustomSystemPrompt = `${playbookCustomSystemPrompt}\n\n${playbook.prompt}`;
                    } else {
                        playbookAppendSystemPrompt = playbookAppendSystemPrompt
                            ? `${playbookAppendSystemPrompt}\n\n${playbook.prompt}`
                            : playbook.prompt;
                    }
                }
            }

            if (specialCommand.type === 'compact') {
                logger.debug('[start] Detected /compact command');
                const enhancedMode: EnhancedMode = {
                    permissionMode: messagePermissionMode || 'default',
                    model: messageModel,
                    fallbackModel: messageFallbackModel,
                    customSystemPrompt: playbookCustomSystemPrompt,
                    appendSystemPrompt: playbookAppendSystemPrompt,
                    allowedTools: messageAllowedTools,
                    disallowedTools: messageDisallowedTools,
                    effort: messageEffort,
                };
                const discarded = [
                    ...messageQueue.pushIsolateAndClear(specialCommand.originalMessage || message.content.text, enhancedMode, undefined, message.localId),
                    ...attachmentsForThisMessage,
                ].filter(isMediaAttachment);
                await cleanupMediaAttachments(discarded);
                logger.debugLargeJson('[start] /compact command pushed to queue:', message);
                return;
            }

            if (specialCommand.type === 'clear' || specialCommand.type === 'new') {
                logger.debug(`[start] Detected /${specialCommand.type} command`);
                const enhancedMode: EnhancedMode = {
                    permissionMode: messagePermissionMode || 'default',
                    model: messageModel,
                    fallbackModel: messageFallbackModel,
                    customSystemPrompt: messageCustomSystemPrompt,
                    appendSystemPrompt: messageAppendSystemPrompt,
                    allowedTools: messageAllowedTools,
                    disallowedTools: messageDisallowedTools,
                    effort: messageEffort,
                };
                const discarded = [
                    ...messageQueue.pushIsolateAndClear(specialCommand.originalMessage || message.content.text, enhancedMode, undefined, message.localId),
                    ...attachmentsForThisMessage,
                ].filter(isMediaAttachment);
                await cleanupMediaAttachments(discarded);
                logger.debugLargeJson('[start] /clear command pushed to queue:', message);
                return;
            }

            if (specialCommand.type === 'mcp' || specialCommand.type === 'skills') {
                // In local mode, let Claude Code handle these commands natively
                if (currentRunMode === 'local') {
                    logger.debug(`[start] /${specialCommand.type} in local mode — passing through to Claude Code`);
                } else {
                    logger.debug(`[start] Detected /${specialCommand.type} command in remote mode`);
                    await cleanupMediaAttachments(attachmentsForThisMessage.filter(isMediaAttachment));
                    const metadata = session.getMetadata();
                    let responseText: string;

                    if (specialCommand.type === 'mcp') {
                        const servers = metadata?.mcpServers;
                        if (servers && servers.length > 0) {
                            responseText = '**MCP Servers**\n\n' + servers.map(s => `- **${s.name}** — ${s.status}`).join('\n');
                        } else {
                            responseText = 'No MCP servers configured. Session may still be initializing — try again after sending a message.';
                        }
                    } else {
                        const skills = metadata?.skills ?? metadata?.slashCommands;
                        if (skills && skills.length > 0) {
                            responseText = '**Available Skills**\n\n' + skills.map(s => `- /${s}`).join('\n');
                        } else {
                            responseText = 'No skills available. Session may still be initializing — try again after sending a message.';
                        }
                    }

                    // Informational commands must not open an unfinished Claude
                    // root turn or disturb an inference already in progress.
                    session.sendSessionEvent({ type: 'message', message: responseText });
                    if (message.localId) session.discardUserInputs([message.localId]);
                    return;
                }
            }

            let effectiveCustomSystemPrompt = playbookCustomSystemPrompt;
            let effectiveAppendSystemPrompt = playbookAppendSystemPrompt;
            const liveMeta = liveMetaForPlaybook;
            // Trust ONLY the daemon-supplied launch scope (never remote metadata.goalBoard).
            const activeStewardScope = !applicationPolicy && !isLinkedClaudeChild && !liveMeta?.delegatedTask && !liveMeta?.parentSessionId
                ? stewardBotLaunchScope
                : null;
            if (activeStewardScope) {
                try {
                    await claudeStewardIdentityChain;
                    if (failedClaudeStewardIds.size > 0) {
                        throw claudeStewardIdentityError ?? new Error('Failed to persist Claude Steward Bot native session ID.');
                    }
                    await recordStewardBotIdentity({
                        sessionId: session.sessionId,
                        claudeSessionId: currentSession?.sessionId ?? liveMeta?.claudeSessionId ?? cliResumeClaudeSessionId,
                    });
                    const pinnedScope = await pinnedStewardScopePromise;
                    if (!pinnedScope) {
                        throw new Error('Steward Bot archive directory could not be verified on startup.');
                    }
                    const botCtx = await loadStewardBotTurnContext({
                        scopePath: activeStewardScope,
                        pinnedScope,
                        sessionId: session.sessionId,
                        metadata: liveMeta,
                    });
                    if (botCtx?.prompt) {
                        // When customSystemPrompt is set, Claude SDK uses --system-prompt and ignores appendSystemPrompt.
                        if (effectiveCustomSystemPrompt) {
                            effectiveCustomSystemPrompt = `${effectiveCustomSystemPrompt}\n\n${botCtx.prompt}`;
                        } else {
                            effectiveAppendSystemPrompt = effectiveAppendSystemPrompt
                                ? `${effectiveAppendSystemPrompt}\n\n${botCtx.prompt}`
                                : botCtx.prompt;
                        }
                    }
                } catch (error) {
                    await cleanupMediaAttachments(attachmentsForThisMessage.filter(isMediaAttachment));
                    session.sendSessionEvent({
                        type: 'message',
                        message: error instanceof Error ? error.message : 'Failed to load Steward Bot configuration.',
                    });
                    if (message.localId) session.discardUserInputs([message.localId]);
                    return;
                }
            } else {
                try {
                    if (await isRecordedStewardBotIdentity({ sessionId: session.sessionId })) {
                        await cleanupMediaAttachments(attachmentsForThisMessage.filter(isMediaAttachment));
                        session.sendSessionEvent({
                            type: 'message',
                            message: 'Cannot continue a Steward Bot session without its authorized archive scope.',
                        });
                        if (message.localId) session.discardUserInputs([message.localId]);
                        return;
                    }
                } catch (error) {
                    await cleanupMediaAttachments(attachmentsForThisMessage.filter(isMediaAttachment));
                    session.sendSessionEvent({
                        type: 'message',
                        message: error instanceof Error ? error.message : 'Failed to verify Steward Bot registry.',
                    });
                    if (message.localId) session.discardUserInputs([message.localId]);
                    return;
                }
            }

            const enhancedMode: EnhancedMode = {
                permissionMode: messagePermissionMode || 'default',
                model: messageModel,
                fallbackModel: messageFallbackModel,
                customSystemPrompt: effectiveCustomSystemPrompt,
                appendSystemPrompt: effectiveAppendSystemPrompt,
                allowedTools: messageAllowedTools,
                disallowedTools: messageDisallowedTools,
                effort: messageEffort,
                isScheduledRun: isScheduledMessage,
            };
            messageQueue.push(message.content.text, enhancedMode, attachmentsForThisMessage, message.localId, !!(message.meta?.scheduledRun || message.meta?.sessionMail));
            enqueued = true;
            logger.debugLargeJson('User message pushed to queue:', message)
        });

        // Keep later messages moving after a failed callback while attaching a
        // rejection handler immediately so the fire-and-forget API dispatch
        // cannot create an unhandled rejection.
        userMessageProcessing = processing.catch((error) => {
            logger.debug('[loop] Failed to process remote user message:', error);
            if (!enqueued && message.localId) session.discardUserInputs([message.localId]);
        });
        return processing;
    });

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
    const cleanup = async (opts: { archive?: boolean; archiveReason?: string } = { archive: true }) => {
        logger.debug(`[START] Received termination signal, cleaning up (archive=${opts.archive ?? true})...`);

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
                        archiveReason: opts.archiveReason ?? 'User terminated'
                    }));
                }

                // Flush any pending Steward Bot native Claude session registration before exiting.
                await claudeStewardIdentityChain.catch(() => undefined);
                // Cleanup session resources (intervals, callbacks)
                currentSession?.cleanup();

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
                await session.close();
            }

            // Stop Happy MCP server
            happyServer.stop();

            // Stop Hook server and cleanup settings file
            hookServer.stop();
            cleanupHookSettingsFile(hookSettingsPath);

            // Stop the remote JSONL scanner (file watchers + intervals).
            await remoteScanner.cleanup();
            await cleanupAllStagedMediaAttachments();
            await cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir).catch(() => undefined);

            logger.debug('[START] Cleanup complete, exiting');
            process.exit(0);
        } catch (error) {
            logger.debug('[START] Error during cleanup:', error);
            await cleanupAllStagedMediaAttachments();
            await cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir).catch(() => undefined);
            process.exit(1);
        }
    };

    archiveCurrentSession = (reason?: string) => {
        setTimeout(() => {
            void cleanup({ archive: true, archiveReason: reason || 'Requested by user' });
        }, 100);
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
    registerSessionTitleWorker(session, 'claude');
    registerKillSessionHandler(session.rpcHandlerManager, () => cleanup({ archive: true }));

    // The remote message handler above is installed; the backend itself starts in loop().
    session.processorStarting?.();
    let processorReadySent = false;

    // Authoritatively register a Claude Steward Bot before entering loop().
    if (stewardBotLaunchScope && !applicationPolicy && !isLinkedClaudeChild && !session.getMetadata()?.parentSessionId) {
        await recordStewardBotIdentity({
            sessionId: session.sessionId,
            claudeSessionId: cliResumeClaudeSessionId ?? session.getMetadata()?.claudeSessionId,
        });
    }

    // Create claude loop
    const exitCode = await loop({
        path: workingDirectory,
        model: options.model,
        permissionMode: initialPermissionMode,
        startingMode: options.startingMode,
        messageQueue,
        api,
        allowedTools: happyServer.toolNames
            // Never auto-approve scheduled-task write tools (prevents both untrusted scheduled turns and unprompted interactive mutations).
            .filter(toolName => !(SCHEDULED_TASK_MCP_WRITE_TOOL_NAMES as readonly string[]).includes(toolName))
            .map(toolName => `mcp__happy__${toolName}`),
        onModeChange: (newMode) => {
            currentRunMode = newMode;
            session.sendSessionEvent({ type: 'switch', mode: newMode });
            session.updateAgentState((currentState) => ({
                ...currentState,
                controlledByUser: newMode === 'local'
            }));
        },
        onSessionReady: (sessionInstance) => {
            // Store reference for hook server callback
            currentSession = sessionInstance;
            sessionInstance.addSessionFoundCallback((claudeSessionId) => {
                persistClaudeStewardNativeId(claudeSessionId);
            });
        },
        onProcessorReady: () => {
            if (processorReadySent) return;
            processorReadySent = true;
            session.processorReady?.();
            session.sendSessionEvent({ type: 'ready' });
        },
        onAbort: resetCurrentModeDefaults,
        mcpServers: {
            'happy': {
                type: 'http' as const,
                url: happyServer.url,
            }
        },
        session,
        claudeEnvVars: options.claudeEnvVars,
        claudeArgs: effectiveClaudeArgs,
        sandboxConfig,
        hookSettingsPath,
        jsRuntime: options.jsRuntime
    });

    // Flush any pending Steward Bot native Claude session registration before normal process exit.
    await claudeStewardIdentityChain.catch(() => undefined);
    await cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir).catch(() => undefined);

    // Cleanup session resources (intervals, callbacks) - prevents memory leak
    // Note: currentSession is set by onSessionReady callback during loop()
    (currentSession as Session | null)?.cleanup();

    // Send session death message
    session.sendSessionDeath();

    // Wait for socket to flush
    logger.debug('Waiting for socket to flush...');
    await session.flush();

    // Close session
    logger.debug('Closing session...');
    await session.close();

    // Stop Happy MCP server
    happyServer.stop();
    logger.debug('Stopped Happy MCP server');

    // Stop Hook server and cleanup settings file
    hookServer.stop();
    cleanupHookSettingsFile(hookSettingsPath);
    logger.debug('Stopped Hook server and cleaned up settings file');

    // Exit with the code from Claude
    await cleanupAllStagedMediaAttachments();
    process.exit(exitCode);
}
