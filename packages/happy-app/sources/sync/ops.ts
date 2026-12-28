import { AntigravityModelCatalogSchema, type AntigravityModelCatalog } from '@slopus/happy-wire';
import { z } from 'zod';
import { asyncQuestionResponseSchema, type AsyncQuestionAction, type AsyncQuestionResponse } from '@slopus/happy-wire';
import { PortableContextHeadSchema, type PortableContextHead, ConversationPrepareRequestSchema, ConversationPrepareResponseSchema, type SideChatMetadata } from '@slopus/happy-wire';
import {
    CodexMagpieCatalogSchema,
    type CodexMagpieCatalog,
    CodexModelCatalogSchema,
    type CodexModelCatalog,
    ClaudeModelCatalogSchema,
    type ClaudeModelCatalog,
} from '@slopus/happy-wire';
/**
 * Session operations for remote procedure calls
 * Provides strictly typed functions for all session-related RPC operations
 */

import { apiSocket } from './apiSocket';
import { callSessionFileRPC, resolveSessionRelativePath, sessionReadFileChunk, type SessionReadFileChunkRequest, type SessionReadFileChunkResponse } from './sessionFileRpc';
import { ComposerPredictionResponseSchema, type ComposerPredictionRequest, type ComposerPredictionResponse } from '@slopus/happy-wire';
import { sync } from './sync';
import { isRetiredAgentFlavor } from './retiredSessions';
import { ensureSessionHydratedWithRetry } from './ensureSessionHydratedWithRetry';
import type { MachineMetadata, Metadata, Session } from './storageTypes';
import { markSessionArchiveRequested, markSessionRestored } from '@/utils/sessionLifecycle';
import { updateEncryptedSessionMetadata } from './sessionMetadata';
import { CodexAccountError, createCodexSessionGrant, type CodexAccountErrorCode } from './apiCodexAccounts';

export const SESSION_START_RPC_TIMEOUT_MS = 140_000;
export const WORKSPACE_READ_TIMEOUT_MS = 10_000;

/** One auxiliary request over the existing encrypted connection; no retries or history writes. */
export async function sessionComposerPrediction(sessionId: string, request: ComposerPredictionRequest): Promise<ComposerPredictionResponse> {
    return ComposerPredictionResponseSchema.parse(await apiSocket.sessionRPC(sessionId, 'composerPrediction', request, {
        timeoutMs: 25_000, overallTimeoutMs: 25_000,
    }));
}

export async function sessionCancelComposerPrediction(sessionId: string, requestId: string): Promise<void> {
    await apiSocket.sessionRPC(sessionId, 'composerPredictionCancel', { requestId }, { timeoutMs: 2_000, overallTimeoutMs: 2_000 });
}

// Strict type definitions for all operations

// Permission operation types
interface SessionPermissionRequest {
    id: string;
    approved: boolean;
    reason?: string;
    mode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan';
    allowTools?: string[];
    updatedInput?: Record<string, unknown>;
    decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort';
    optionId?: string;
}

// Mode change operation types
interface SessionModeChangeRequest {
    to: 'remote' | 'local';
}

interface SessionPermissionModeUpdateRequest {
    mode: string;
}

// Bash operation types
interface SessionBashRequest {
    command: string;
    cwd?: string;
    timeout?: number;
}

interface SessionBashResponse {
    success: boolean;
    stdout: string;
    stderr: string;
    exitCode: number;
    error?: string;
}

// Read file operation types
interface SessionReadFileRequest {
    path: string;
}

interface SessionReadFileResponse {
    success: boolean;
    content?: string; // base64 encoded
    error?: string;
}

// Write file operation types
interface SessionWriteFileRequest {
    path: string;
    content: string; // base64 encoded
    expectedHash?: string | null;
}

interface SessionWriteFileResponse {
    success: boolean;
    hash?: string;
    error?: string;
}

// List directory operation types
interface SessionListDirectoryRequest {
    path: string;
}

interface DirectoryEntry {
    name: string;
    type: 'file' | 'directory' | 'other';
    size?: number;
    modified?: number;
}

interface SessionListDirectoryResponse {
    success: boolean;
    entries?: DirectoryEntry[];
    error?: string;
}

// Browse directory operation types (new-session path picker)
interface MachineBrowseDirectoryRequest {
    path: string;
}

interface BrowseDirectoryEntry {
    name: string;
    path: string;
    isProjectRoot: boolean;
}

interface BrowseDirectoryRoot {
    name: string;
    path: string;
    kind: 'home' | 'volume';
}

interface MachineBrowseDirectoryResponse {
    success: boolean;
    path?: string;
    parent?: string | null;
    home?: string;
    root?: string;
    roots?: BrowseDirectoryRoot[];
    directories?: BrowseDirectoryEntry[];
    error?: string;
}

// Directory tree operation types
interface SessionGetDirectoryTreeRequest {
    path: string;
    maxDepth: number;
}

interface TreeNode {
    name: string;
    path: string;
    type: 'file' | 'directory';
    size?: number;
    modified?: number;
    children?: TreeNode[];
}

interface SessionGetDirectoryTreeResponse {
    success: boolean;
    tree?: TreeNode;
    error?: string;
}

// Ripgrep operation types
interface SessionRipgrepRequest {
    args: string[];
    cwd?: string;
}

interface SessionRipgrepResponse {
    success: boolean;
    exitCode?: number;
    stdout?: string;
    stderr?: string;
    error?: string;
}

// Kill session operation types
interface SessionKillRequest {
    // No parameters needed
}

interface SessionKillResponse {
    success: boolean;
    message: string;
}

interface SessionRegenerateTitleRequest {
    transcript: string;
    currentTitle?: string | null;
    projectPath?: string | null;
    model?: string | null;
    effort?: string | null;
}

export type SessionRegenerateTitleResponse =
    | { success: true; title: string }
    | { success: false; message: string };

// Response types for spawn session
export type SpawnSessionHydrationError = {
    type: 'error';
    errorCode: 'session-hydration-failed';
    errorMessage: 'session-hydration-failed';
    sessionId: string;
};

export type SpawnSessionResult =
    | { type: 'success'; sessionId: string; nativeResume?: { sourceSessionId: string; coverage: PortableContextHead[];
        contextEpoch?: { sessionId: string; boundaryId: string } | null; contextSources?: Array<{ sessionId: string; identity: string }> } }
    | { type: 'requestToApproveDirectoryCreation'; directory: string }
    | { type: 'error'; errorMessage: string; codexAccountErrorCode?: CodexAccountErrorCode; outcomeUnknown?: boolean; notDispatched?: boolean; conversationCancelled?: true }
    | SpawnSessionHydrationError;

function normalizeSpawnSessionResult(result: unknown): SpawnSessionResult {
    if (!result || typeof result !== 'object') {
        return { type: 'error', errorMessage: 'Invalid response while spawning session' };
    }

    const response = result as Record<string, unknown>;
    if (response.type === 'success' && typeof response.sessionId === 'string') {
        const resume = z.object({ sourceSessionId: z.string().min(1), coverage: z.array(PortableContextHeadSchema).max(1000),
            contextEpoch: z.object({ sessionId: z.string().min(1), boundaryId: z.string().min(1) }).nullable().optional(),
            contextSources: z.array(z.object({ sessionId: z.string().min(1), identity: z.string().min(1) })).max(1000).optional() }).safeParse(response.nativeResume);
        if (response.nativeResume !== undefined && !resume.success) return { type: 'error', errorMessage: 'Invalid native restore receipt', outcomeUnknown: true };
        return { type: 'success', sessionId: response.sessionId, ...(resume.success ? { nativeResume: resume.data } : {}) };
    }
    if (response.type === 'requestToApproveDirectoryCreation' && typeof response.directory === 'string') {
        return { type: 'requestToApproveDirectoryCreation', directory: response.directory };
    }
    if (response.type === 'error' && typeof response.errorMessage === 'string') {
        return { type: 'error', errorMessage: response.errorMessage,
            ...(response.notDispatched === true ? { notDispatched: true } : {}),
            ...(response.outcomeUnknown === true ? { outcomeUnknown: true } : {}),
            ...(response.conversationCancelled === true ? { conversationCancelled: true } : {}),
        };
    }

    // Older daemon RPC handlers encrypt thrown errors as { error: string }.
    if (typeof response.error === 'string') {
        return {
            type: 'error',
            errorMessage: response.error,
            ...(response.notDispatched === true ? { notDispatched: true } : {}),
            ...(response.outcomeUnknown === true ? { outcomeUnknown: true } : {}),
            ...(response.conversationCancelled === true ? { conversationCancelled: true } : {}),
        };
    }

    return { type: 'error', errorMessage: 'Invalid response while spawning session' };
}

// Options for spawning a session
export interface SpawnSessionOptions {
    machineId: string;
    directory: string;
    traceId?: string;
    approvedNewDirectoryCreation?: boolean;
    token?: string;
    agent?: 'codex' | 'claude' | 'gemini' | 'opencode' | 'antigravity' | 'openclaw';
    /** Connection used for the selected model catalog; null means native Codex. */
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string;
    environmentVariables?: Record<string, string>;
    /**
     * If set, the daemon spawns the agent with `--resume <id>` so the new
     * Happy session attaches to a pre-existing on-disk Claude conversation
     * file. Used by the session fork / duplicate flow.
     */
    resumeClaudeSessionId?: string;
    /**
     * If set, the daemon spawns Codex with `--resume <id>` so the new Happy
     * session attaches to an app-server thread created by fork / duplicate.
     */
    resumeCodexThreadId?: string;
    /** Happy session id this fork was branched from (lineage). */
    parentSessionId?: string;
    /** Happy message id used as the rewind point (only set for "duplicate"). */
    forkedFromMessageId?: string;
    /** Idempotent client launch token used by daemon spawn-happy-session to dedupe lost-response retries. */
    launchRequestId?: string;
}

// Options for forking a Claude session on a machine
export interface ClaudeForkSessionOptions {
    machineId: string;
    /** Working directory of the source session — used to derive the Claude project dir. */
    directory: string;
    /** Optional working directory where the forked transcript should continue. */
    targetDirectory?: string;
    /** Source Happy session ID for authoritative daemon isolation checks. */
    sourceSessionId?: string;
    /** Source Claude session UUID (Session.metadata.claudeSessionId on the parent). */
    claudeSessionId: string;
}

export type ClaudeForkSessionResult =
    | { type: 'success'; newClaudeSessionId: string }
    | { type: 'error'; errorMessage: string };

export interface ClaudeRewindPoint {
    uuid: string;
    text: string;
    timestamp: number;
}

export type ClaudeListRewindPointsResult =
    | { type: 'success'; points: ClaudeRewindPoint[] }
    | { type: 'error'; errorMessage: string };

export interface CodexForkThreadOptions {
    machineId: string;
    /** Paws session whose daemon audit owns the source native history. */
    sourceSessionId: string;
    /** Working directory of the source session, passed to Codex thread/fork. */
    directory: string;
    /** Source Codex app-server thread id (Session.metadata.codexThreadId). */
    codexThreadId: string;
}

export type CodexForkThreadResult =
    | { type: 'success'; newCodexThreadId: string }
    | { type: 'error'; errorMessage: string };

export interface CodexRewindPoint {
    itemId: string;
    text: string;
    timestamp: number;
}

export type CodexListRewindPointsResult =
    | { type: 'success'; points: CodexRewindPoint[] }
    | { type: 'error'; errorMessage: string };

export interface ResumeSessionOptions {
    /** Route-independent caller lifetime, checked through credential preparation and RPC emission. */
    isCurrent?: () => boolean;
    machineId: string;
    sessionId: string;
    /** Source session flavor; required so Codex never silently skips authorization. */
    agent: string;
    codexMagpieConnection?: boolean;
    expectedFailedTurn?: { turnId?: string; updatedAt: number };
    expectedWorkerPid?: number;
    restoreMetadataVersion?: number;
}

// Exported session operation functions

/**
 * Spawn a new remote session on a specific machine
 */
export async function machineSpawnNewSession(options: SpawnSessionOptions): Promise<SpawnSessionResult> {
    if (isRetiredAgentFlavor(options.agent)) return { type: 'error', errorMessage: 'personal-agent-retired' };
    const { machineId, directory, traceId, approvedNewDirectoryCreation = false, token, agent, environmentVariables, resumeClaudeSessionId, resumeCodexThreadId, parentSessionId, forkedFromMessageId, launchRequestId } = options;
    const { magpieModel } = options;
    if (magpieModel && (agent !== 'codex' || resumeClaudeSessionId || resumeCodexThreadId || parentSessionId
        || options.expectedCodexAccountProfileId != null)) {
        return { type: 'error', errorMessage: 'Magpie selection requires a fresh native Codex session' };
    }
    return machineStartSession(machineId, 'spawn-happy-session', agent === 'codex' && !magpieModel, {
        // Older daemons reject a non-string model. The existing method keeps
        // the relay's longer startup budget while the worker checks Magpie.
        ...(magpieModel ? { model: { connection: 'magpie', id: magpieModel } } : {}),
        type: 'spawn-in-directory', directory, traceId, approvedNewDirectoryCreation,
        ...(agent === 'codex' ? {} : { token }), agent, environmentVariables,
        resumeClaudeSessionId, resumeCodexThreadId, parentSessionId, forkedFromMessageId,
        ...(launchRequestId ? { launchRequestId } : {}),
    }, options.expectedCodexAccountProfileId);
}

/** The daemon chooses native identity from the reserved, verified conversation. */
export async function machineSpawnConversationSession(options: {
    machineId: string; rootSessionId: string; sourceSessionId: string; requestId: string;
    targetAgent: NonNullable<SpawnSessionOptions['agent']>; traceId?: string;
    expectedCodexAccountProfileId?: string | null; magpieModel?: string;
    codexModel?: string; codexEffort?: string; codexPermissionMode?: string;
}): Promise<SpawnSessionResult> {
    const { machineId, ...request } = options;
    return machineStartSession(machineId, 'spawn-conversation-session', options.targetAgent === 'codex' && !options.magpieModel,
        request, options.expectedCodexAccountProfileId);
}

/** A machine-owned durable command. Its ACK is independent of native readiness. */
export async function machineQueueConversationInput(machineId: string, input: import('@slopus/happy-wire').ConversationSubmissionRequest, isCurrent?: () => boolean) {
    const { ConversationSubmissionRequestSchema, ConversationSubmissionResponseSchema } = await import('@slopus/happy-wire');
    const response = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').ConversationSubmissionRequest>(machineId,
        'queue-conversation-input', ConversationSubmissionRequestSchema.parse(input), isCurrent ? { isCurrent } : undefined);
    return ConversationSubmissionResponseSchema.parse(response);
}

/** One explicit target-native acknowledgement before business delivery; no status-query loop. */
export async function sessionPrepareConversation(record: { rootId: string; sourceId: string; targetId: string; requestId: string },
    configuration: { agent: 'codex' | 'antigravity'; modelMode?: string | null; effortLevel?: string | null; permissionMode?: string | null }): Promise<() => void> {
    const { storage } = await import('./storage');
    const { assertAccountRuntime } = await import('@/auth/accountRuntime');
    const { resolveAgentDefaultConfig } = await import('./agentDefaults');
    const { isTaskPermissionModeSelectable, normalizeTaskPermissionMode } = await import('@/utils/taskPermissionModes');
    assertAccountRuntime();
    if (!await sync.refreshConversationSession(record.rootId) || !await sync.refreshConversationSession(record.targetId)) {
        throw new Error('Conversation preparation target is unavailable');
    }
    assertAccountRuntime();
    const target = storage.getState().sessions[record.targetId]?.metadata;
    const permissionMode = normalizeTaskPermissionMode(configuration.agent, configuration.permissionMode
        ?? resolveAgentDefaultConfig(storage.getState().settings.agentDefaultOverrides, configuration.agent).permissionMode);
    if (!isTaskPermissionModeSelectable(configuration.agent, permissionMode)) {
        const { t } = await import('@/text');
        throw new Error(t('agentInput.taskPermission.chooseSupported'));
    }
    const request = ConversationPrepareRequestSchema.parse({ rootSessionId: record.rootId, sourceSessionId: record.sourceId,
        requestId: record.requestId, expectedWorkerPid: target?.hostPid, contextId: target?.portableContext?.id,
        contextSha256: target?.portableContext?.sha256, permissionMode,
        ...(configuration.modelMode && configuration.modelMode !== 'default' ? { model: configuration.modelMode } : {}),
        ...(configuration.effortLevel && configuration.effortLevel !== 'default' ? { effort: configuration.effortLevel } : {}) });
    let acknowledged: { model: string; effort?: string; permissionMode: string } | undefined;
    const assertCurrent = () => {
        assertAccountRuntime();
        const sessions = storage.getState().sessions;
        const root = sessions[record.rootId]?.metadata;
        const candidate = sessions[record.targetId]?.metadata;
        const reservation = root?.conversationSwitch;
        if (!root || root.conversationDeletePlan || ['archived', 'archiveRequested'].includes(root.lifecycleState ?? '')
            || candidate?.conversationDeletePlan || candidate?.application || candidate?.delegatedTask || candidate?.sandbox?.enabled
            || ['archived', 'archiveRequested'].includes(candidate?.lifecycleState ?? '')
            || (root.conversationActiveSessionId ?? record.rootId) !== record.sourceId || reservation?.id !== record.requestId
            || reservation.sourceSessionId !== record.sourceId || reservation.targetSessionId !== record.targetId
            || candidate?.hostPid !== request.expectedWorkerPid || candidate?.flavor !== configuration.agent
            || candidate?.parentSessionId !== record.sourceId || candidate?.crossAgentRequestId !== record.requestId
            || candidate?.conversationRootSessionId !== record.rootId || candidate?.continuationOfSessionId !== record.sourceId
            || candidate?.portableContext?.id !== request.contextId || candidate?.portableContext?.sha256 !== request.contextSha256) {
            throw new Error('Conversation preparation worker or reservation changed');
        }
        if (acknowledged && (candidate.currentModelCode !== acknowledged.model
            || candidate.currentThoughtLevelCode !== acknowledged.effort
            || (configuration.agent === 'antigravity' ? candidate.acpPermissionMode : candidate.currentOperatingModeCode) !== acknowledged.permissionMode)) {
            throw new Error('Conversation native configuration changed');
        }
    };
    assertCurrent();
    const response = await apiSocket.sessionRPC(record.targetId, 'conversation-prepare', request,
        { timeoutMs: 75_000, overallTimeoutMs: 75_000, isCurrent: () => { try { assertCurrent(); return true; } catch { return false; } } });
    // Worker handler failures use an error envelope even when transport succeeds.
    // Preserve the actual failure instead of masking it as a malformed ready ACK.
    if (response && typeof response === 'object' && 'error' in response && typeof response.error === 'string') {
        throw new Error(response.error || 'Conversation runtime preparation failed');
    }
    const acknowledgement = ConversationPrepareResponseSchema.safeParse(response);
    if (!acknowledgement.success) {
        throw new Error('Target runtime did not provide a valid readiness acknowledgement.');
    }
    const result = acknowledgement.data;
    assertCurrent();
    if (result.sessionId !== record.targetId || result.hostPid !== request.expectedWorkerPid || result.agent !== configuration.agent
        || result.rootSessionId !== record.rootId || result.sourceSessionId !== record.sourceId || result.requestId !== record.requestId
        || result.contextId !== request.contextId || result.contextSha256 !== request.contextSha256
        || result.permissionMode !== request.permissionMode || (request.model && result.model !== request.model)
        || (request.effort && result.effort !== request.effort)) throw new Error('Conversation native configuration acknowledgement mismatch');
    // The send path keeps native ACK metadata authoritative. Read it once now
    // so a delayed push cannot supply the previous permission/model settings.
    acknowledged = result;
    if (!await sync.refreshConversationSession(record.targetId)) throw new Error('Conversation preparation target is unavailable');
    assertCurrent();
    storage.getState().updateSessionPermissionMode(record.targetId, result.permissionMode);
    storage.getState().updateSessionModelMode(record.targetId, result.model);
    storage.getState().updateSessionEffortLevel(record.targetId, result.effort ?? null);
    return assertCurrent;
}

/** Project tasks use the same ephemeral Codex-account grants as ordinary session creation. */
export async function machineStartGoalTask(machineId: string, input: {
    featurePath: string; taskId: string; requestId: string; action: 'chat' | 'execute'; agent: 'codex' | 'claude' | 'antigravity';
}) {
    return machineStartSession(machineId, 'goalTaskLaunch', input.agent === 'codex', input);
}
/** Preview archives remain read-only; this separate endpoint can only create an empty chat. */
export async function machineStartGoalPreviewChat(machineId: string, input: {
    featurePath: string; taskId: string; requestId: string; agent: 'codex' | 'claude' | 'antigravity';
}) {
    return machineStartSession(machineId, 'previewGoalTaskLaunch', input.agent === 'codex', { ...input, action: 'chat' });
}
export async function machineStartGoalAuthor(machineId: string, input: {
    scopePath?: string;
    requestId: string;
    agent: 'codex' | 'claude' | 'antigravity';
    stewardTemplate?: 'multi-model-dev' | 'staged-creation' | 'blank';
    botName?: string;
    engineeringPath?: string;
    language?: string;
}): Promise<SpawnSessionResult> {
    const isSteward = Boolean(input.stewardTemplate || input.engineeringPath || input.botName);
    const method = isSteward ? 'goalProjectStewardAuthor' : 'goalProjectAuthor';
    return machineStartSession(machineId, method, input.agent === 'codex', input);
}

export async function machineReadGoalStewardConfig(
    machineId: string,
    input: { scopePath: string; language?: string },
): Promise<import('@slopus/happy-wire').GoalProjectStewardConfigResponse> {
    const { GoalProjectStewardConfigResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, { scopePath: string; language?: string }>(
            machineId,
            'goalProjectStewardConfigRead',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = GoalProjectStewardConfigResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward configuration response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to read steward configuration',
        };
    }
}

export async function machineWriteGoalStewardConfig(
    machineId: string,
    input: import('@slopus/happy-wire').GoalProjectStewardConfigWriteRequest,
): Promise<import('@slopus/happy-wire').GoalProjectStewardConfigResponse> {
    const { GoalProjectStewardConfigResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').GoalProjectStewardConfigWriteRequest>(
            machineId,
            'goalProjectStewardConfigWrite',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = GoalProjectStewardConfigResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward configuration write response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to save steward configuration',
        };
    }
}

export async function machineListStewardBots(
    machineId: string,
    input: { language?: string } = {},
): Promise<import('@slopus/happy-wire').StewardBotListResponse> {
    const { StewardBotListResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, { language?: string }>(
            machineId,
            'stewardBotList',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = StewardBotListResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward bots response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to load Steward Bots',
        };
    }
}

export async function machineCreateStewardBot(
    machineId: string,
    input: import('@slopus/happy-wire').StewardBotCreateRequest,
): Promise<import('@slopus/happy-wire').StewardBotCreateResponse> {
    const { StewardBotCreateResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').StewardBotCreateRequest>(
            machineId,
            'stewardBotCreate',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = StewardBotCreateResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward bot create response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to create Steward Bot',
        };
    }
}

export async function machineDeleteStewardBot(
    machineId: string,
    input: import('@slopus/happy-wire').StewardBotDeleteRequest,
): Promise<import('@slopus/happy-wire').StewardBotDeleteResponse> {
    const { StewardBotDeleteResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').StewardBotDeleteRequest>(
            machineId,
            'stewardBotDelete',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = StewardBotDeleteResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward bot delete response';
        return { success: false, error: errText };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Failed to delete Steward Bot' };
    }
}

export async function machineReadStewardBotConfig(
    machineId: string,
    input: import('@slopus/happy-wire').StewardBotConfigReadRequest,
): Promise<import('@slopus/happy-wire').StewardBotConfigResponse> {
    const { StewardBotConfigResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').StewardBotConfigReadRequest>(
            machineId,
            'stewardBotConfigRead',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = StewardBotConfigResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward bot config response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to read Steward Bot config',
        };
    }
}

export async function machineWriteStewardBotConfig(
    machineId: string,
    input: import('@slopus/happy-wire').StewardBotConfigWriteRequest,
): Promise<import('@slopus/happy-wire').StewardBotConfigResponse> {
    const { StewardBotConfigResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').StewardBotConfigWriteRequest>(
            machineId,
            'stewardBotConfigWrite',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = StewardBotConfigResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward bot config write response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to save Steward Bot config',
        };
    }
}

export async function machineStewardBotSkillCatalog(
    machineId: string,
    input: import('@slopus/happy-wire').StewardBotSkillCatalogRequest = {},
): Promise<import('@slopus/happy-wire').StewardBotSkillCatalogResponse> {
    const { StewardBotSkillCatalogResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').StewardBotSkillCatalogRequest>(
            machineId,
            'stewardBotSkillCatalog',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = StewardBotSkillCatalogResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward bot skill catalog response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to load Steward Bot skill catalog',
        };
    }
}

export async function machineReadSessionAutoResumeConfig(
    machineId: string,
): Promise<import('@slopus/happy-wire').SessionAutoResumeConfigReadResponse> {
    const { SessionAutoResumeConfigReadResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, Record<string, never>>(
            machineId,
            'sessionAutoResumeConfigRead',
            {},
            { timeoutMs: 15_000 },
        );
        const parsed = SessionAutoResumeConfigReadResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid session auto-resume config response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to read session auto-resume config',
        };
    }
}

export async function machineWriteSessionAutoResumeConfig(
    machineId: string,
    input: import('@slopus/happy-wire').SessionAutoResumeConfigWriteRequest,
): Promise<import('@slopus/happy-wire').SessionAutoResumeConfigReadResponse> {
    const { SessionAutoResumeConfigReadResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').SessionAutoResumeConfigWriteRequest>(
            machineId,
            'sessionAutoResumeConfigWrite',
            input,
            { timeoutMs: 15_000 },
        );
        const parsed = SessionAutoResumeConfigReadResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid session auto-resume config write response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to save session auto-resume config',
        };
    }
}

async function callMachinePrWatchRpc<TRequest>(
    machineId: string,
    method: 'prWatchBind' | 'prWatchUnbind' | 'prWatchRefresh' | 'prWatchMerge',
    request: TRequest,
    timeoutMs: number,
    fallbackError: string,
): Promise<import('@slopus/happy-wire').PrWatchActionResponse> {
    const { PrWatchActionResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, TRequest>(
            machineId,
            method,
            request,
            { timeoutMs },
        );
        const parsed = PrWatchActionResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : fallbackError;
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : fallbackError,
        };
    }
}

export function machinePrWatchBind(
    machineId: string,
    request: import('@slopus/happy-wire').PrWatchBindRequest,
): Promise<import('@slopus/happy-wire').PrWatchActionResponse> {
    return callMachinePrWatchRpc(machineId, 'prWatchBind', request, 35_000, 'Failed to bind PR watch');
}

export function machinePrWatchUnbind(
    machineId: string,
    request: import('@slopus/happy-wire').PrWatchUnbindRequest,
): Promise<import('@slopus/happy-wire').PrWatchActionResponse> {
    return callMachinePrWatchRpc(machineId, 'prWatchUnbind', request, 15_000, 'Failed to unbind PR watch');
}

export function machinePrWatchRefresh(
    machineId: string,
    request: import('@slopus/happy-wire').PrWatchRefreshRequest,
): Promise<import('@slopus/happy-wire').PrWatchActionResponse> {
    return callMachinePrWatchRpc(machineId, 'prWatchRefresh', request, 35_000, 'Failed to refresh PR watch');
}

export function machinePrWatchMerge(
    machineId: string,
    request: import('@slopus/happy-wire').PrWatchMergeRequest,
): Promise<import('@slopus/happy-wire').PrWatchActionResponse> {
    return callMachinePrWatchRpc(machineId, 'prWatchMerge', request, 45_000, 'Failed to merge PR');
}

export async function machineWorkflowResolveGate(
    machineId: string,
    request: import('@slopus/happy-wire').WorkflowResolveGateRpcRequest,
): Promise<import('@slopus/happy-wire').WorkflowResolveGateRpcResponse> {
    const { WorkflowResolveGateRpcRequestSchema, WorkflowResolveGateRpcResponseSchema } = await import('@slopus/happy-wire');
    try {
        const validated = WorkflowResolveGateRpcRequestSchema.parse(request);
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').WorkflowResolveGateRpcRequest>(
            machineId,
            'workflowResolveGate',
            validated,
            { timeoutMs: 25_000 },
        );
        const parsed = WorkflowResolveGateRpcResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Failed to resolve workflow decision gate';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to resolve workflow decision gate',
        };
    }
}

export async function machineWorkflowInsertNode(
    machineId: string,
    request: import('@slopus/happy-wire').WorkflowInsertNodeRpcRequest,
): Promise<import('@slopus/happy-wire').WorkflowInsertNodeRpcResponse> {
    const { WorkflowInsertNodeRpcRequestSchema, WorkflowInsertNodeRpcResponseSchema } = await import('@slopus/happy-wire');
    try {
        const validated = WorkflowInsertNodeRpcRequestSchema.parse(request);
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').WorkflowInsertNodeRpcRequest>(
            machineId,
            'workflowInsertNode',
            validated,
            { timeoutMs: 25_000 },
        );
        const parsed = WorkflowInsertNodeRpcResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Failed to insert workflow review step';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to insert workflow review step',
        };
    }
}

export async function machineLaunchStewardBot(
    machineId: string,
    input: import('@slopus/happy-wire').StewardBotLaunchRequest,
): Promise<import('@slopus/happy-wire').StewardBotLaunchResponse> {
    const { StewardBotLaunchResponseSchema } = await import('@slopus/happy-wire');
    let grant = input.codexSessionGrant;
    const redact = (msg: string) => (grant ? msg.replaceAll(grant, '[redacted]') : msg);
    try {
        let effectiveAgent = input.agent;
        if (!effectiveAgent && !grant) {
            const config = await machineReadStewardBotConfig(machineId, {
                botId: input.botId,
                ...(input.language ? { language: input.language } : {}),
            });
            if (!config.success) {
                return {
                    success: false,
                    error: redact(config.error || 'Failed to read Steward Bot config'),
                };
            }
            effectiveAgent = config.profile.defaultAgent;
        }
        if (effectiveAgent === 'codex' && !grant) {
            const { TokenStorage } = await import('@/auth/tokenStorage');
            const credentials = await TokenStorage.getCredentials().catch(() => null);
            if (credentials) {
                try {
                    const authorization = await createCodexSessionGrant(credentials, machineId);
                    grant = authorization.grant;
                } catch (error) {
                    if (!(error instanceof CodexAccountError) || error.code !== 'codex-account-unbound') {
                        throw error;
                    }
                }
            }
        }
        const payload: import('@slopus/happy-wire').StewardBotLaunchRequest = {
            ...input,
            ...(effectiveAgent ? { agent: effectiveAgent } : {}),
            ...(grant ? { codexSessionGrant: grant } : {}),
        };
        const timeoutMs = input.handoffSourceSessionId
            ? Math.max(SESSION_START_RPC_TIMEOUT_MS, 150_000)
            : Math.max(SESSION_START_RPC_TIMEOUT_MS, 120_000);
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').StewardBotLaunchRequest>(
            machineId,
            'stewardBotLaunch',
            payload,
            { timeoutMs },
        );
        const parsed = StewardBotLaunchResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? redact((raw as { error: string }).error)
            : 'Invalid steward bot launch response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: redact(error instanceof Error ? error.message : 'Failed to launch Steward Bot'),
        };
    }
}

export async function machineReadStewardBotThreadContext(
    machineId: string,
    input: import('@slopus/happy-wire').StewardBotThreadContextReadRequest,
): Promise<import('@slopus/happy-wire').StewardBotThreadContextResponse> {
    const { StewardBotThreadContextResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').StewardBotThreadContextReadRequest>(
            machineId,
            'stewardBotThreadContextRead',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = StewardBotThreadContextResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward bot thread context response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to read Steward Bot thread context',
        };
    }
}

export async function machineWriteStewardBotThreadContext(
    machineId: string,
    input: import('@slopus/happy-wire').StewardBotThreadContextWriteRequest,
): Promise<import('@slopus/happy-wire').StewardBotThreadContextResponse> {
    const { StewardBotThreadContextResponseSchema } = await import('@slopus/happy-wire');
    try {
        const raw = await apiSocket.machineRPC<unknown, import('@slopus/happy-wire').StewardBotThreadContextWriteRequest>(
            machineId,
            'stewardBotThreadContextWrite',
            input,
            { timeoutMs: 20_000 },
        );
        const parsed = StewardBotThreadContextResponseSchema.safeParse(raw);
        if (parsed.success) return parsed.data;
        const errText = raw && typeof raw === 'object' && 'error' in raw && typeof (raw as { error?: unknown }).error === 'string'
            ? (raw as { error: string }).error
            : 'Invalid steward bot thread context write response';
        return { success: false, error: errText };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to update Steward Bot thread context',
        };
    }
}

/** Every final process launch goes through here; grants never enter persisted App state. */
async function machineStartSession(
    machineId: string,
    method: 'spawn-conversation-session' | 'spawn-happy-session' | 'resume-happy-session' | 'goalTaskLaunch' | 'previewGoalTaskLaunch' | 'goalProjectAuthor' | 'goalProjectStewardAuthor',
    isCodex: boolean,
    parameters: Record<string, unknown>,
    expectedCodexAccountProfileId?: string | null,
    isCurrent?: () => boolean,
): Promise<SpawnSessionResult> {
    let grant: string | undefined;
    const redact = (message: string) => grant ? message.replaceAll(grant, '[redacted]') : message;
    let dispatching = false;
    const assertCurrent = () => {
        if (isCurrent?.() === false) throw new Error('Session caller invalidated');
    };
    try {
        assertCurrent();
        if (isCodex) {
            let actualProfileId: string | null = null;
            const { TokenStorage } = await import('@/auth/tokenStorage');
            const credentials = await TokenStorage.getCredentials().catch(() => null);
            assertCurrent();
            // A bound account deliberately overrides the machine-local login.
            // An unbound machine falls through to its own Codex auth.json, so
            // normal Paws use does not require duplicating an existing login.
            if (credentials) {
                try {
                    const authorization = await createCodexSessionGrant(credentials, machineId);
                    assertCurrent();
                    grant = authorization.grant;
                    actualProfileId = authorization.profile.id;
                } catch (error) {
                    if (!(error instanceof CodexAccountError) || error.code !== 'codex-account-unbound') throw error;
                }
            }
            if (expectedCodexAccountProfileId !== undefined && actualProfileId !== expectedCodexAccountProfileId) {
                throw new CodexAccountError('binding-version-conflict');
            }
        }
        assertCurrent();
        dispatching = true;
        const rawResult = await apiSocket.machineRPC<SpawnSessionResult, Record<string, unknown>>(
            machineId, method,
            { ...parameters, ...(grant ? { codexSessionGrant: grant } : {}) },
            { timeoutMs: SESSION_START_RPC_TIMEOUT_MS, ...(isCurrent ? { isCurrent } : {}) },
        );
        // Only exact single-key RpcHandlerManager missing-method envelopes (`{ error: 'Method not found' }`
        // with zero extra keys like `type`, `success`, or `outcomeUnknown`) prove zero handler execution.
        const rawEnvelope = rawResult as unknown as Record<string, unknown>;
        if (
            method === 'goalProjectStewardAuthor'
            && rawResult
            && typeof rawResult === 'object'
            && !Array.isArray(rawResult)
            && Object.keys(rawEnvelope).length === 1
            && typeof rawEnvelope.error === 'string'
            && /^(?:method not found|unknown method|method is not registered)(?::\s*goalProjectStewardAuthor)?$/i.test(
                rawEnvelope.error.trim(),
            )
        ) {
            const { t } = await import('@/text');
            return {
                type: 'error',
                notDispatched: true,
                errorMessage: t('projectGoals.stewardUnsupportedCli'),
            };
        }
        const result = normalizeSpawnSessionResult(rawResult);
        return result.type === 'error' ? { ...result, errorMessage: redact(result.errorMessage) } as SpawnSessionResult : result;
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to start session';
        // When the server relay reports `RPC method not available`, zero daemon sockets received the call.
        const relayUnavailable = method === 'goalProjectStewardAuthor' && message === 'RPC method not available';
        if (relayUnavailable) {
            const { t } = await import('@/text');
            return {
                type: 'error',
                notDispatched: true,
                errorMessage: t('projectGoals.stewardMethodUnavailable'),
            };
        }
        return {
            type: 'error',
            ...(dispatching ? { outcomeUnknown: true } : {}),
            ...(!dispatching && (method === 'spawn-conversation-session' || method === 'goalTaskLaunch' || method === 'previewGoalTaskLaunch' || method === 'goalProjectStewardAuthor') ? { notDispatched: true } : {}),
            ...(error instanceof CodexAccountError ? { codexAccountErrorCode: error.code } : {}),
            errorMessage: error instanceof CodexAccountError
                ? `${message} (machine: ${machineId}; RPC: ${method}; ${error.code}${error.status ? `; HTTP ${error.status}` : ''})`
                : redact(message),
        };
    }
}

function normalizeSessionHistoryResult<T extends { type: string }>(result: T): T | { type: 'error'; errorMessage: string } {
    // RpcHandlerManager returns { error } inside a successful encrypted RPC
    // envelope when the daemon handler throws. Preserve that diagnostic.
    const envelope = result as unknown as { error?: unknown; type?: unknown; errorMessage?: unknown } | null;
    if (envelope && typeof envelope.error === 'string' && envelope.error.trim()) {
        return { type: 'error', errorMessage: envelope.error };
    }
    if (envelope?.type === 'success') return result;
    return {
        type: 'error',
        errorMessage: typeof envelope?.errorMessage === 'string' && envelope.errorMessage.trim()
            ? envelope.errorMessage : 'Invalid session history response from the machine',
    };
}

/**
 * Copy the source session's Claude JSONL on the daemon machine and return
 * the new Claude session UUID. Caller then spawns a fresh Happy session
 * with `resumeClaudeSessionId` set to that UUID to attach a new Happy
 * session row to the copied conversation.
 */
export async function claudeForkSession(options: ClaudeForkSessionOptions): Promise<ClaudeForkSessionResult> {
    const { machineId, directory, targetDirectory, sourceSessionId, claudeSessionId } = options;
    try {
        const result = await apiSocket.machineRPC<ClaudeForkSessionResult, {
            directory: string;
            targetDirectory?: string;
            sourceSessionId?: string;
            claudeSessionId: string;
        }>(
            machineId,
            'claude-fork-session',
            { directory, targetDirectory, ...(sourceSessionId ? { sourceSessionId } : {}), claudeSessionId },
        );
        return normalizeSessionHistoryResult(result);
    } catch (error) {
        return {
            type: 'error',
            errorMessage: error instanceof Error ? error.message : 'Failed to fork session',
        };
    }
}

/**
 * Read the on-disk Claude JSONL on the daemon machine and return user-text
 * messages with their underlying claudeUuid + timestamp. Disk is the
 * source of truth for the rewind picker — server-side envelopes miss
 * claudeUuid for any user message that travelled via the legacy
 * `sentFrom: 'web'` path.
 */
export async function claudeListRewindPoints(
    options: ClaudeForkSessionOptions,
): Promise<ClaudeListRewindPointsResult> {
    const { machineId, directory, sourceSessionId, claudeSessionId } = options;
    try {
        const result = await apiSocket.machineRPC<ClaudeListRewindPointsResult, {
            directory: string;
            sourceSessionId?: string;
            claudeSessionId: string;
        }>(
            machineId,
            'claude-list-rewind-points',
            { directory, ...(sourceSessionId ? { sourceSessionId } : {}), claudeSessionId },
        );
        return normalizeSessionHistoryResult(result);
    } catch (error) {
        return {
            type: 'error',
            errorMessage: error instanceof Error ? error.message : 'Failed to list rewind points',
        };
    }
}

/**
 * Same as claudeForkSession, but truncates the copied JSONL before the next
 * user prompt after `cutAfterUuid`. The selected user prompt, its agent
 * response, and any tool cycle in that turn remain in the fork. Daemon
 * hard-fails if the UUID isn't present in the source.
 */
export async function claudeDuplicateSession(
    options: ClaudeForkSessionOptions & { cutAfterUuid: string },
): Promise<ClaudeForkSessionResult> {
    const { machineId, directory, sourceSessionId, claudeSessionId, cutAfterUuid } = options;
    try {
        const result = await apiSocket.machineRPC<ClaudeForkSessionResult, {
            directory: string;
            sourceSessionId?: string;
            claudeSessionId: string;
            cutAfterUuid: string;
        }>(
            machineId,
            'claude-duplicate-session',
            { directory, ...(sourceSessionId ? { sourceSessionId } : {}), claudeSessionId, cutAfterUuid },
        );
        return normalizeSessionHistoryResult(result);
    } catch (error) {
        return {
            type: 'error',
            errorMessage: error instanceof Error ? error.message : 'Failed to duplicate session',
        };
    }
}

export async function codexForkThread(options: CodexForkThreadOptions): Promise<CodexForkThreadResult> {
    const { machineId, directory, sourceSessionId, codexThreadId } = options;
    try {
        const result = await apiSocket.machineRPC<CodexForkThreadResult, {
            directory: string;
            sourceSessionId: string;
            codexThreadId: string;
        }>(
            machineId,
            'codex-fork-thread',
            { directory, sourceSessionId, codexThreadId },
        );
        return normalizeSessionHistoryResult(result);
    } catch (error) {
        return {
            type: 'error',
            errorMessage: error instanceof Error ? error.message : 'Failed to fork Codex thread',
        };
    }
}

export async function codexDuplicateThread(
    options: CodexForkThreadOptions & { retainSelectedTurn?: boolean } & (
        { cutAfterItemId: string; cutBeforeItemId?: never } | { cutBeforeItemId: string; cutAfterItemId?: never }
    ),
): Promise<CodexForkThreadResult> {
    const { machineId, directory, sourceSessionId, codexThreadId, cutAfterItemId, cutBeforeItemId, retainSelectedTurn } = options;
    try {
        const result = await apiSocket.machineRPC<CodexForkThreadResult, {
            directory: string;
            sourceSessionId: string;
            codexThreadId: string;
            cutAfterItemId?: string;
            cutBeforeItemId?: string;
            retainSelectedTurn?: boolean;
        }>(
            machineId,
            'codex-duplicate-thread',
            {
                directory,
                sourceSessionId,
                codexThreadId,
                ...(cutBeforeItemId ? { cutBeforeItemId } : { cutAfterItemId }),
                ...(retainSelectedTurn ? { retainSelectedTurn: true } : {}),
            },
        );
        return normalizeSessionHistoryResult(result);
    } catch (error) {
        return {
            type: 'error',
            errorMessage: error instanceof Error ? error.message : 'Failed to duplicate Codex thread',
        };
    }
}

export async function codexListRewindPoints(
    options: CodexForkThreadOptions,
): Promise<CodexListRewindPointsResult> {
    const { machineId, directory, sourceSessionId, codexThreadId } = options;
    try {
        const result = await apiSocket.machineRPC<CodexListRewindPointsResult, {
            directory: string;
            sourceSessionId: string;
            codexThreadId: string;
        }>(
            machineId,
            'codex-list-rewind-points',
            { directory, sourceSessionId, codexThreadId },
        );
        return normalizeSessionHistoryResult(result);
    } catch (error) {
        return {
            type: 'error',
            errorMessage: error instanceof Error ? error.message : 'Failed to list Codex rewind points',
        };
    }
}

export async function machineResumeSession(
    options: ResumeSessionOptions & { model?: string; permissionMode?: string; effort?: string | null },
): Promise<SpawnSessionResult> {
    if (isRetiredAgentFlavor(options.agent)) {
        return { type: 'error', errorMessage: 'personal-agent-retired' };
    }
    const { machineId, sessionId, agent, model, permissionMode, effort, expectedFailedTurn, expectedWorkerPid } = options;
    return machineStartSession(machineId, 'resume-happy-session', agent === 'codex' && !options.codexMagpieConnection, { sessionId, model, permissionMode, effort, ...(expectedFailedTurn ? { expectedFailedTurn } : {}), ...(expectedWorkerPid ? { expectedWorkerPid } : {}), ...(options.restoreMetadataVersion !== undefined ? { restoreMetadataVersion: options.restoreMetadataVersion } : {}) }, undefined, options.isCurrent);
}

/**
 * Permanently remove a machine from the server. Sessions spawned by the
 * machine are preserved; only the Machine row and its AccessKeys are deleted.
 */
export async function machineDelete(machineId: string): Promise<{ success: boolean; message?: string }> {
    try {
        const response = await apiSocket.request(`/v1/machines/${machineId}`, {
            method: 'DELETE'
        });
        if (response.ok) {
            return { success: true };
        }
        const error = await response.text();
        return { success: false, message: error || 'Failed to delete machine' };
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Stop the daemon on a specific machine
 */
export async function machineStopDaemon(machineId: string): Promise<{ message: string }> {
    const result = await apiSocket.machineRPC<{ message: string }, {}>(
        machineId,
        'stop-daemon',
        {}
    );
    return result;
}

/**
 * Execute a bash command on a specific machine (machine-level handler, no active session needed).
 * Accepts a SessionBashRequest so callers can optionally pass cwd / timeout.
 */
export async function machineBash(machineId: string, request: SessionBashRequest): Promise<SessionBashResponse> {
    try {
        return await apiSocket.machineRPC<SessionBashResponse, SessionBashRequest>(machineId, 'bash', request);
    } catch (error) {
        return {
            success: false,
            stdout: '',
            stderr: error instanceof Error ? error.message : 'Unknown error',
            exitCode: -1,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Update machine metadata with optimistic concurrency control and automatic retry
 */
export async function machineUpdateMetadata(
    machineId: string,
    metadata: MachineMetadata,
    expectedVersion: number,
    maxRetries: number = 3
): Promise<{ version: number; metadata: string }> {
    let currentVersion = expectedVersion;
    let currentMetadata = { ...metadata };
    let retryCount = 0;

    const machineEncryption = sync.encryption.getMachineEncryption(machineId);
    if (!machineEncryption) {
        throw new Error(`Machine encryption not found for ${machineId}`);
    }

    while (retryCount < maxRetries) {
        const encryptedMetadata = await machineEncryption.encryptRaw(currentMetadata);

        const result = await apiSocket.emitWithAck<{
            result: 'success' | 'version-mismatch' | 'error';
            version?: number;
            metadata?: string;
            message?: string;
        }>('machine-update-metadata', {
            machineId,
            metadata: encryptedMetadata,
            expectedVersion: currentVersion
        });

        if (result.result === 'success') {
            return {
                version: result.version!,
                metadata: result.metadata!
            };
        } else if (result.result === 'version-mismatch') {
            // Get the latest version and metadata from the response
            currentVersion = result.version!;
            const latestMetadata = await machineEncryption.decryptRaw(result.metadata!) as MachineMetadata;

            // Merge our changes with the latest metadata
            // Preserve the displayName we're trying to set, but use latest values for other fields
            currentMetadata = {
                ...latestMetadata,
                displayName: metadata.displayName // Keep our intended displayName change
            };

            retryCount++;

            // If we've exhausted retries, throw error
            if (retryCount >= maxRetries) {
                throw new Error(`Failed to update after ${maxRetries} retries due to version conflicts`);
            }

            // Otherwise, loop will retry with updated version and merged metadata
        } else {
            throw new Error(result.message || 'Failed to update machine metadata');
        }
    }

    throw new Error('Unexpected error in machineUpdateMetadata');
}

export async function sessionUpdateMetadata(
    sessionId: string,
    metadata: Metadata,
    expectedVersion: number,
    update: (metadata: Metadata) => Metadata,
    maxRetries: number = 3,
    assertCurrent: () => void = () => {},
    conversationSource?: import('@slopus/happy-wire').ConversationSourceGuard,
    requiredDependencySourceIds?: readonly string[],
): Promise<{ version: number; metadata: Metadata }> {
    const sessionEncryption = sync.encryption.getSessionEncryption(sessionId);
    if (!sessionEncryption) {
        throw new Error(`Session encryption not found for ${sessionId}`);
    }
    return updateEncryptedSessionMetadata(
        sessionId,
        metadata,
        expectedVersion,
        sessionEncryption,
        update,
        maxRetries,
        assertCurrent,
        conversationSource,
        requiredDependencySourceIds,
    );
}

export async function sessionRequestArchiveMetadata(
    session: Pick<Session, 'id' | 'metadata' | 'metadataVersion'>,
): Promise<{ version: number; metadata: Metadata }> {
    if (!session.metadata) {
        throw new Error('Session metadata is unavailable');
    }
    return sessionUpdateMetadata(
        session.id,
        session.metadata,
        session.metadataVersion,
        metadata => markSessionArchiveRequested(metadata, Date.now()),
    );
}

export async function sessionRestoreMetadata(
    session: Pick<Session, 'id' | 'metadata' | 'metadataVersion'> & Partial<Pick<Session, 'agentState'>>,
): Promise<{ version: number; metadata: Metadata }> {
    if (!session.metadata) {
        throw new Error('Session metadata is unavailable');
    }
    return sessionUpdateMetadata(
        session.id,
        session.metadata,
        session.metadataVersion,
        metadata => markSessionRestored(metadata, Date.now(), session.agentState?.turnStatus),
    );
}

/**
 * Abort the current session operation
 */
/** A user action refreshes the catalog on its own execution connection. */
const agyConfigResponse = z.object({ configOptions: z.array(z.object({
    id: z.string(), category: z.string().optional(), type: z.string(), currentValue: z.string(),
    options: z.unknown().optional(),
})) });

export async function sessionSetAgyConfig(sessionId: string, request: { model?: string; effort?: string }): Promise<{ model: string; effort: string | null }> {
    const response = await apiSocket.sessionRPC<unknown, typeof request>(sessionId, 'setAcpConfig', request, {
        timeoutMs: 30_000, overallTimeoutMs: 30_000,
    });
    const { t } = await import('@/text');
    // Worker failures are encrypted business responses even when the RPC transport succeeded.
    if (response && typeof response === 'object' && 'error' in response) {
        const message = typeof response.error === 'string' ? response.error.trim() : '';
        throw new Error(message === 'Session must be idle to change configuration'
            ? t('agentInput.configuration.idleRequired')
            : message || t('agentInput.configuration.notConfirmed'));
    }
    const parsed = agyConfigResponse.safeParse(response);
    if (!parsed.success) throw new Error(t('agentInput.configuration.notConfirmed'));
    const result = parsed.data;
    const model = result.configOptions.find(option => option.type === 'select' && option.category === 'model');
    const effort = result.configOptions.find(option => option.type === 'select' && option.category === 'thought_level');
    if (!model || (request.model && model.currentValue !== request.model)
        || (request.effort && effort?.currentValue !== request.effort)) throw new Error(t('agentInput.configuration.notConfirmed'));
    return { model: model.currentValue, effort: effort?.currentValue ?? null };
}

export async function sessionRefreshModels(sessionId: string): Promise<void> {
    const result = await apiSocket.sessionRPC<{ success: boolean }, {}>(sessionId, 'refreshModels', {}, {
        timeoutMs: 30_000, overallTimeoutMs: 30_000,
    });
    if (!result?.success) throw new Error('Model catalog refresh failed');
}

export async function machineGetMagpieModelCatalog(machineId: string, directory: string): Promise<CodexMagpieCatalog | null> {
    const result = await apiSocket.machineRPC<unknown, { directory: string }>(machineId, 'list-codex-magpie-models', { directory }, {
        timeoutMs: 25_000, overallTimeoutMs: 30_000,
    });
    return CodexMagpieCatalogSchema.parse(result);
}

export async function machineGetAntigravityModelCatalog(machineId: string, directory: string, options?: { refresh?: boolean; expectedObservedAt?: number }): Promise<AntigravityModelCatalog> {
    const result = await apiSocket.machineRPC<unknown, { directory: string; refresh?: boolean; expectedObservedAt?: number }>(machineId, 'antigravity-model-catalog', { directory, ...options }, {
        timeoutMs: 25_000, overallTimeoutMs: 25_000,
    });
    return AntigravityModelCatalogSchema.parse(result);
}

export async function machineGetClaudeModelCatalog(machineId: string, directory: string): Promise<ClaudeModelCatalog> {
    const result = await apiSocket.machineRPC<unknown, { directory: string }>(machineId, 'claude-model-catalog', { directory }, {
        timeoutMs: 25_000, overallTimeoutMs: 25_000,
    });
    return ClaudeModelCatalogSchema.parse(result);
}

export async function machineGetCodexModelCatalog(
    machineId: string,
    directory: string,
    options?: { expectedCodexAccountProfileId?: string | null },
): Promise<CodexModelCatalog> {
    let grant: string | undefined;
    let actualProfileId: string | null = null;
    const { TokenStorage } = await import('@/auth/tokenStorage');
    const credentials = await TokenStorage.getCredentials().catch(() => null);
    if (credentials) {
        try {
            const authorization = await createCodexSessionGrant(credentials, machineId);
            grant = authorization.grant;
            actualProfileId = authorization.profile.id;
        } catch (error) {
            if (!(error instanceof CodexAccountError) || error.code !== 'codex-account-unbound') throw error;
        }
    }
    if (options?.expectedCodexAccountProfileId !== undefined && actualProfileId !== options.expectedCodexAccountProfileId) {
        throw new CodexAccountError('binding-version-conflict');
    }
    const result = await apiSocket.machineRPC<unknown, { directory: string; codexSessionGrant?: string }>(
        machineId,
        'codex-model-catalog',
        { directory, ...(grant ? { codexSessionGrant: grant } : {}) },
        { timeoutMs: 30_000, overallTimeoutMs: 35_000 },
    );
    return CodexModelCatalogSchema.parse(result);
}

export async function sessionAbort(sessionId: string): Promise<void> {
    await apiSocket.sessionRPC(sessionId, 'abort', {
        reason: `The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.`
    });
}

/** Append guidance to the active turn, retaining its turn identity. */
export async function sessionSteer(sessionId: string, request: {
    text: string; expectedTurnId: string; clientMessageId: string;
    images?: Array<{ data: string; mimeType?: string; name?: string }>;
}): Promise<{ accepted: true; turnId: string; clientMessageId: string }> {
    const result = await apiSocket.sessionRPC<{ accepted: true; turnId: string; clientMessageId: string }, typeof request>(sessionId, 'steer', request);
    if (result?.accepted !== true || result.turnId !== request.expectedTurnId || result.clientMessageId !== request.clientMessageId) {
        throw new Error('Steering was not acknowledged');
    }
    return result;
}

/**
 * Allow a permission request
 */
export async function sessionAllow(sessionId: string, id: string, mode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan', allowedTools?: string[], decision?: 'approved' | 'approved_for_session', updatedInput?: Record<string, unknown>, optionId?: string): Promise<void> {
    const request: SessionPermissionRequest = { id, approved: true, mode, allowTools: allowedTools, decision, updatedInput, ...(optionId !== undefined ? { optionId } : {}) };
    await apiSocket.sessionRPC(sessionId, 'permission', request);
}

/**
 * Deny a permission request
 */
export async function sessionDeny(sessionId: string, id: string, mode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan', allowedTools?: string[], decision?: 'denied' | 'abort', optionId?: string): Promise<void> {
    const request: SessionPermissionRequest = { id, approved: false, mode, allowTools: allowedTools, decision, ...(optionId !== undefined ? { optionId } : {}) };
    await apiSocket.sessionRPC(sessionId, 'permission', request);
}

/**
 * Request mode change for a session
 */
export async function sessionSwitch(sessionId: string, to: 'remote' | 'local'): Promise<boolean> {
    const request: SessionModeChangeRequest = { to };
    const response = await apiSocket.sessionRPC<boolean, SessionModeChangeRequest>(
        sessionId,
        'switch',
        request,
    );
    return response;
}

/**
 * Push a permission-mode change to the running session immediately.
 * Future turns still carry the same mode via normal message meta.
 */
export async function sessionSetPermissionMode(sessionId: string, mode: string): Promise<boolean> {
    const request: SessionPermissionModeUpdateRequest = { mode };
    const response = await apiSocket.sessionRPC<unknown, SessionPermissionModeUpdateRequest>(
        sessionId,
        'setPermissionMode',
        request,
    );
    if (response && typeof response === 'object' && 'error' in response
        && typeof response.error === 'string' && response.error.trim()) {
        throw new Error(response.error);
    }
    return response === true;
}

/**
 * Execute a bash command in the session
 */
export async function sessionBash(sessionId: string, request: SessionBashRequest): Promise<SessionBashResponse> {
    try {
        const response = await apiSocket.sessionRPC<SessionBashResponse, SessionBashRequest>(
            sessionId,
            'bash',
            request
        );
        return response;
    } catch (error) {
        return {
            success: false,
            stdout: '',
            stderr: error instanceof Error ? error.message : 'Unknown error',
            exitCode: -1,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Read a file from the session (falls back to resident machine daemon when session is offline)
 */
export async function sessionReadFile(sessionId: string, path: string): Promise<SessionReadFileResponse> {
    try {
        const request: SessionReadFileRequest = { path };
        return await callSessionFileRPC<SessionReadFileResponse>({
            sessionId,
            sessionMethod: 'readFile',
            sessionParams: request,
            idempotentRead: true,
            buildMachineCall: ({ sessionRoot, homeDir }) => {
                const resolvedPath = resolveSessionRelativePath(path, sessionRoot, homeDir);
                return resolvedPath ? { method: 'readFile', params: { path: resolvedPath } } : null;
            },
        });
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Write a file to the session (falls back to workspace-scoped daemon RPC when session is offline and expectedHash is present)
 */
export async function sessionWriteFile(
    sessionId: string,
    path: string,
    content: string,
    expectedHash?: string | null
): Promise<SessionWriteFileResponse> {
    try {
        const request: SessionWriteFileRequest = { path, content, expectedHash };
        return await callSessionFileRPC<SessionWriteFileResponse>({
            sessionId,
            sessionMethod: 'writeFile',
            sessionParams: request,
            idempotentRead: false,
            requireWorkspaceCapability: true,
            buildMachineCall: ({ sessionRoot }) => {
                if (!sessionRoot || typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedHash)) {
                    return null;
                }
                return {
                    method: 'machineWorkspaceWriteFile',
                    params: { workspaceRoot: sessionRoot, path, content, expectedHash },
                };
            },
        });
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * List directory contents in the session (falls back to resident machine daemon when session is offline)
 */
export async function sessionListDirectory(sessionId: string, path: string): Promise<SessionListDirectoryResponse> {
    try {
        const request: SessionListDirectoryRequest = { path };
        return await callSessionFileRPC<SessionListDirectoryResponse>({
            sessionId,
            sessionMethod: 'listDirectory',
            sessionParams: request,
            idempotentRead: true,
            buildMachineCall: ({ sessionRoot, homeDir }) => {
                const resolvedPath = resolveSessionRelativePath(path, sessionRoot, homeDir);
                return resolvedPath ? { method: 'listDirectory', params: { path: resolvedPath } } : null;
            },
        });
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Browse directories on a machine for the new-session path picker.
 *
 * Routes the daemon `browseDirectory` RPC at the machine level (no session
 * exists yet when picking a working directory). The daemon discovers home and
 * mounted-volume roots and returns sub-directories plus navigation context
 * (resolved path / parent / root / roots / home), so the UI can render a point-and-
 * click breadcrumb browser without any local path math.
 *
 * Passing an empty path lands on the home directory.
 */
export async function machineBrowseDirectory(machineId: string, path: string): Promise<MachineBrowseDirectoryResponse> {
    try {
        const response = await apiSocket.machineRPC<MachineBrowseDirectoryResponse, MachineBrowseDirectoryRequest>(
            machineId,
            'browseDirectory',
            { path }
        );
        return response;
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Get directory tree from the session (falls back to resident machine daemon when session is offline)
 */
export async function sessionGetDirectoryTree(
    sessionId: string,
    path: string,
    maxDepth: number
): Promise<SessionGetDirectoryTreeResponse> {
    try {
        const request: SessionGetDirectoryTreeRequest = { path, maxDepth };
        return await callSessionFileRPC<SessionGetDirectoryTreeResponse>({
            sessionId,
            sessionMethod: 'getDirectoryTree',
            sessionParams: request,
            idempotentRead: true,
            buildMachineCall: ({ sessionRoot, homeDir }) => {
                const resolvedPath = resolveSessionRelativePath(path, sessionRoot, homeDir);
                return resolvedPath ? { method: 'getDirectoryTree', params: { path: resolvedPath, maxDepth } } : null;
            },
        });
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Run ripgrep in the session (falls back to workspace-scoped daemon RPC when session is offline)
 */
export async function sessionRipgrep(
    sessionId: string,
    args: string[],
    cwd?: string
): Promise<SessionRipgrepResponse> {
    try {
        const request: SessionRipgrepRequest = { args, cwd };
        return await callSessionFileRPC<SessionRipgrepResponse>({
            sessionId,
            sessionMethod: 'ripgrep',
            sessionParams: request,
            idempotentRead: true,
            requireWorkspaceCapability: true,
            buildMachineCall: ({ sessionRoot }) => sessionRoot
                ? { method: 'machineRipgrep', params: { workspaceRoot: sessionRoot, args, ...(cwd ? { cwd } : {}) } }
                : null,
        });
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Kill the session process immediately
 */
export async function sessionKill(sessionId: string): Promise<SessionKillResponse> {
    try {
        const response = await apiSocket.sessionRPC<SessionKillResponse, {}>(
            sessionId,
            'killSession',
            {}
        );
        return response;
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

export async function sessionRegenerateTitle(
    sessionId: string,
    request: SessionRegenerateTitleRequest,
): Promise<SessionRegenerateTitleResponse> {
    try {
        return await apiSocket.sessionRPC<SessionRegenerateTitleResponse, SessionRegenerateTitleRequest>(
            sessionId,
            'regenerateTitle',
            request,
        );
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Unknown error',
        };
    }
}

/**
 * Deactivate transport presence after encrypted lifecycle metadata has marked
 * the session archived. Use when the CLI is already dead and cannot report its
 * own shutdown; this endpoint never owns archive-list membership.
 */
export async function sessionArchive(sessionId: string): Promise<{ success: boolean; message?: string }> {
    try {
        const response = await apiSocket.request(`/v1/sessions/${sessionId}/archive`, {
            method: 'POST'
        });
        if (!response.ok) {
            return { success: false, message: `Server error: ${response.status}` };
        }
        return { success: true };
    } catch (error) {
        return { success: false, message: error instanceof Error ? error.message : 'Unknown error' };
    }
}

/**
 * Permanently delete a session from the server
 * This will remove the session and all its associated data (messages, usage reports, access keys)
 * The session should be inactive/archived before deletion
 */
export async function sessionDelete(sessionId: string): Promise<{
    success: boolean;
    message?: string;
    status?: number;
    errorCode?: string;
    dependentSessionIds?: string[];
}> {
    try {
        const response = await apiSocket.request(`/v1/sessions/${sessionId}`, {
            method: 'DELETE'
        });
        
        if (response.ok) {
            await response.json();
            return { success: true };
        } else if (response.status === 404) {
            return { success: true };
        } else {
            const errorText = await response.text();
            let parsed: { error?: unknown; dependentSessionIds?: unknown } | null = null;
            try { parsed = errorText ? JSON.parse(errorText) : null; } catch { parsed = null; }
            const errorCode = typeof parsed?.error === 'string' ? parsed.error : undefined;
            const dependentSessionIds = Array.isArray(parsed?.dependentSessionIds)
                ? parsed.dependentSessionIds.filter((value): value is string => typeof value === 'string')
                : undefined;
            return {
                success: false,
                status: response.status,
                ...(errorCode ? { errorCode } : {}),
                ...(dependentSessionIds?.length ? { dependentSessionIds } : {}),
                message: errorCode || errorText || 'Failed to delete session'
            };
        }
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

type ClaudeForkSource = {
    kind?: 'claude';
    sessionId: string;
    machineId: string;
    directory: string;
    claudeSessionId: string;
};

type CodexForkSource = {
    kind: 'codex';
    sessionId: string;
    machineId: string;
    directory: string;
    codexThreadId: string;
};

// Forking source description used by forkAndSpawn.
type PortableForkSource = ({ kind: 'gemini' } | { kind: 'antigravity' }) & {
    sessionId: string; machineId: string; directory: string;
};
export type ForkSource = ClaudeForkSource | CodexForkSource | PortableForkSource;

export type ForkOptions = {
    /** Rendered message provenance, or a detached picker sequence (seq:N). */
    cutAfterMessageId?: string;
    cutAfterUuid?: string;
    cutAfterItemId?: string;
    cutBeforeItemId?: string;
    forkedFromMessageId?: string;
    retainSelectedTurn?: boolean;
    /** Continue the fork in a different validated working directory. */
    targetDirectory?: string;
    /** Optional target agent override for cross-agent portable forks (e.g., AGY -> Codex). */
    targetAgent?: 'claude' | 'codex' | 'gemini' | 'antigravity' | 'opencode';
    /** Explicit target model/effort/permission overrides when spawning on a different agent. */
    targetModelMode?: string | null;
    targetEffortLevel?: string | null;
    targetFastMode?: boolean;
    targetPermissionMode?: string | null;
    /** Codex account binding & Magpie connection pins to prevent silent profile drift. */
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string | null;
    /** Resume hydration/attachment against an already-spawned target session instead of spawning a duplicate worker. */
    existingTargetSessionId?: string;
    /** Optional side-chat linkage metadata written onto the forked session. */
    sideChat?: SideChatMetadata;
    /** Override whether to seed the one-shot UI handoff archive (side chats default to clean UI). */
    seedUiHandoff?: boolean;
    /** Navigate as soon as the target session hydrates and attach portable history in the background. */
    instant?: boolean;
};

async function hydrateSpawnedSession(sessionId: string): Promise<SpawnSessionHydrationError | null> {
    if (await ensureSessionHydratedWithRetry(sessionId)) {
        return null;
    }
    return {
        type: 'error',
        errorCode: 'session-hydration-failed',
        errorMessage: 'session-hydration-failed',
        sessionId,
    };
}

/**
 * Two-step orchestrator for the session fork / duplicate flow:
 *   1. Ask the daemon to copy (and optionally truncate) the source Claude
 *      JSONL — returns a fresh Claude session UUID.
 *   2. Spawn a new Happy session on the same machine with
 *      `resumeClaudeSessionId` set to that UUID so `claude --resume` picks
 *      up the copied conversation.
 *
 * Lineage (parentSessionId, forkedFromMessageId) rides through the spawn
 * RPC into env vars, then into the new Happy session's metadata at start
 * — so the parent link survives without any server-side schema change.
 */
export async function forkAndSpawn(
    source: ForkSource,
    opts: ForkOptions = {},
): Promise<SpawnSessionResult> {
    if (source.kind === 'gemini' || source.kind === 'antigravity') {
        const { forkPortableSession } = await import('./portableSessionFork');
        return forkPortableSession(source, opts);
    }
    const spawnDirectory = opts.targetDirectory ?? source.directory;
    if (source.kind === 'codex') {
        const forkResult = opts.cutAfterItemId || opts.cutBeforeItemId
            ? await codexDuplicateThread({
                machineId: source.machineId,
                sourceSessionId: source.sessionId,
                directory: spawnDirectory,
                codexThreadId: source.codexThreadId,
                ...(opts.cutBeforeItemId ? { cutBeforeItemId: opts.cutBeforeItemId } : { cutAfterItemId: opts.cutAfterItemId! }),
                retainSelectedTurn: opts.retainSelectedTurn,
            })
            : await codexForkThread({
                machineId: source.machineId,
                sourceSessionId: source.sessionId,
                directory: spawnDirectory,
                codexThreadId: source.codexThreadId,
            });

        if (forkResult.type !== 'success') {
            return { type: 'error', errorMessage: forkResult.errorMessage };
        }

        const spawnResult = await machineSpawnNewSession({
            machineId: source.machineId,
            directory: spawnDirectory,
            agent: 'codex',
            approvedNewDirectoryCreation: false,
            resumeCodexThreadId: forkResult.newCodexThreadId,
            parentSessionId: source.sessionId,
            forkedFromMessageId: opts.forkedFromMessageId,
        });

        if (spawnResult.type === 'success') {
            const hydrationError = await hydrateSpawnedSession(spawnResult.sessionId);
            if (hydrationError) return hydrationError;
        }

        return spawnResult;
    }

    const forkResult = opts.cutAfterUuid
        ? await claudeDuplicateSession({
            machineId: source.machineId,
            directory: source.directory,
            sourceSessionId: source.sessionId,
            claudeSessionId: source.claudeSessionId,
            cutAfterUuid: opts.cutAfterUuid,
        })
        : await claudeForkSession({
            machineId: source.machineId,
            directory: source.directory,
            targetDirectory: spawnDirectory,
            sourceSessionId: source.sessionId,
            claudeSessionId: source.claudeSessionId,
        });

    if (forkResult.type !== 'success') {
        return { type: 'error', errorMessage: forkResult.errorMessage };
    }

    const spawnResult = await machineSpawnNewSession({
        machineId: source.machineId,
        directory: spawnDirectory,
        agent: 'claude',
        approvedNewDirectoryCreation: false,
        resumeClaudeSessionId: forkResult.newClaudeSessionId,
        parentSessionId: source.sessionId,
        forkedFromMessageId: opts.forkedFromMessageId,
    });

    // Pull only the newly-created session row into local sync state before we
    // hand control back to the caller. Success means callers may safely apply
    // local configuration and navigate to the hydrated row.
    if (spawnResult.type === 'success') {
        const hydrationError = await hydrateSpawnedSession(spawnResult.sessionId);
        if (hydrationError) return hydrationError;
    }

    return spawnResult;
}

// Export types for external use
export type {
    SessionBashRequest,
    SessionBashResponse,
    SessionReadFileResponse,
    SessionWriteFileResponse,
    SessionListDirectoryResponse,
    DirectoryEntry,
    MachineBrowseDirectoryResponse,
    BrowseDirectoryEntry,
    BrowseDirectoryRoot,
    SessionGetDirectoryTreeResponse,
    TreeNode,
    SessionRipgrepResponse,
    SessionKillResponse
};


export { sessionReadFileChunk };
export type { SessionReadFileChunkRequest, SessionReadFileChunkResponse };

/** Workspace methods require a CLI with canonical-path containment and bounded reads. */
export async function sessionWorkspaceReadFile(sessionId: string, path: string): Promise<SessionReadFileResponse> {
    const readOptions = {
        timeoutMs: WORKSPACE_READ_TIMEOUT_MS,
        overallTimeoutMs: WORKSPACE_READ_TIMEOUT_MS,
    };
    return callSessionFileRPC<SessionReadFileResponse>({
        sessionId,
        sessionMethod: 'workspaceReadFile',
        sessionParams: { path },
        sessionOptions: readOptions,
        idempotentRead: true,
        requireWorkspaceCapability: true,
        buildMachineCall: ({ sessionRoot }) => sessionRoot
            ? {
                method: 'machineWorkspaceReadFile',
                params: { workspaceRoot: sessionRoot, path },
                options: readOptions,
            }
            : null,
    });
}
export async function sessionWorkspaceWriteFile(sessionId: string, path: string, content: string, expectedHash: string): Promise<SessionWriteFileResponse> {
    return callSessionFileRPC<SessionWriteFileResponse>({
        sessionId,
        sessionMethod: 'workspaceWriteFile',
        sessionParams: { path, content, expectedHash },
        idempotentRead: false,
        requireWorkspaceCapability: true,
        buildMachineCall: ({ sessionRoot }) => sessionRoot
            ? {
                method: 'machineWorkspaceWriteFile',
                params: { workspaceRoot: sessionRoot, path, content, expectedHash },
            }
            : null,
    });
}
export async function sessionWorkspaceListDirectory(sessionId: string, path: string): Promise<SessionListDirectoryResponse> {
    try {
        return await callSessionFileRPC<SessionListDirectoryResponse>({
            sessionId,
            sessionMethod: 'workspaceListDirectory',
            sessionParams: { path },
            idempotentRead: true,
            requireWorkspaceCapability: true,
            buildMachineCall: ({ sessionRoot }) => sessionRoot
                ? {
                    method: 'machineWorkspaceListDirectory',
                    params: { workspaceRoot: sessionRoot, path },
                }
                : null,
        });
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
}

/** Answers use the execution authority so multiple devices share one receipt. */
export async function sessionRespondAsyncQuestion(sessionId: string, request: AsyncQuestionAction): Promise<AsyncQuestionResponse> {
    const result = await apiSocket.sessionRPC<AsyncQuestionResponse, AsyncQuestionAction>(sessionId, 'codex-async-question', request);
    return asyncQuestionResponseSchema.parse(result);
}

/** Reconcile only an abandoned launch; never dispatch a replacement worker or prompt. */
export async function machineCancelConversationLaunch(options: {
    machineId: string; rootSessionId: string; sourceSessionId: string; requestId: string;
}): Promise<{ success: true; cancelled: true; targetSessionId?: string } | { success: false; error: string }> {
    const { machineId, ...request } = options;
    return apiSocket.machineRPC(machineId, 'cancel-conversation-launch', request, {
        timeoutMs: SESSION_START_RPC_TIMEOUT_MS, overallTimeoutMs: SESSION_START_RPC_TIMEOUT_MS,
    });
}

export async function machineTailscaleStatus(
    machineId: string,
    request?: import('@slopus/happy-wire').TailscaleStatusRequest,
): Promise<import('@slopus/happy-wire').TailscaleStatusResponse> {
    const { TAILSCALE_DIRECT_RPC_METHODS, TailscaleStatusResponseSchema } = await import('@slopus/happy-wire');
    const result = await apiSocket.machineRPC(machineId, TAILSCALE_DIRECT_RPC_METHODS.status, request ?? {});
    return TailscaleStatusResponseSchema.parse(result);
}

export async function machineTailscaleConfigure(
    machineId: string,
    request: import('@slopus/happy-wire').TailscaleConfigureRequest,
): Promise<import('@slopus/happy-wire').TailscaleConfigureResponse> {
    const { TAILSCALE_DIRECT_RPC_METHODS, TailscaleConfigureResponseSchema } = await import('@slopus/happy-wire');
    const result = await apiSocket.machineRPC(machineId, TAILSCALE_DIRECT_RPC_METHODS.configure, request, {
        timeoutMs: 20_000,
        overallTimeoutMs: 20_000,
    });
    return TailscaleConfigureResponseSchema.parse(result);
}

export async function machineTailscaleIssueFileGrant(
    machineId: string,
    request: import('@slopus/happy-wire').TailscaleIssueFileGrantRequest,
): Promise<import('@slopus/happy-wire').TailscaleIssueFileGrantResponse> {
    const { TAILSCALE_DIRECT_RPC_METHODS, TailscaleIssueFileGrantResponseSchema } = await import('@slopus/happy-wire');
    const result = await apiSocket.machineRPC(machineId, TAILSCALE_DIRECT_RPC_METHODS.issueFileGrant, request);
    return TailscaleIssueFileGrantResponseSchema.parse(result);
}

export async function machineTailscaleListLocalPreviews(
    machineId: string,
): Promise<import('@slopus/happy-wire').TailscaleLocalPreviewListResponse> {
    const { TAILSCALE_DIRECT_RPC_METHODS, TailscaleLocalPreviewListResponseSchema } = await import('@slopus/happy-wire');
    const result = await apiSocket.machineRPC(machineId, TAILSCALE_DIRECT_RPC_METHODS.listLocalPreviews, {});
    return TailscaleLocalPreviewListResponseSchema.parse(result);
}

export async function machineTailscaleOpenLocalPreview(
    machineId: string,
    request: import('@slopus/happy-wire').TailscaleLocalPreviewOpenRequest,
): Promise<import('@slopus/happy-wire').TailscaleLocalPreviewOpenResponse> {
    const { TAILSCALE_DIRECT_RPC_METHODS, TailscaleLocalPreviewOpenResponseSchema } = await import('@slopus/happy-wire');
    const result = await apiSocket.machineRPC(machineId, TAILSCALE_DIRECT_RPC_METHODS.openLocalPreview, request, {
        timeoutMs: 20_000,
        overallTimeoutMs: 20_000,
    });
    return TailscaleLocalPreviewOpenResponseSchema.parse(result);
}

export async function machineTailscaleCloseLocalPreview(
    machineId: string,
    request: import('@slopus/happy-wire').TailscaleLocalPreviewCloseRequest,
): Promise<import('@slopus/happy-wire').TailscaleLocalPreviewCloseResponse> {
    const { TAILSCALE_DIRECT_RPC_METHODS, TailscaleLocalPreviewCloseResponseSchema } = await import('@slopus/happy-wire');
    const result = await apiSocket.machineRPC(machineId, TAILSCALE_DIRECT_RPC_METHODS.closeLocalPreview, request, {
        timeoutMs: 15_000,
        overallTimeoutMs: 15_000,
    });
    return TailscaleLocalPreviewCloseResponseSchema.parse(result);
}

export async function fetchSystemHealth(signal?: AbortSignal): Promise<import('@slopus/happy-wire').ServerHealthSnapshot> {
    const { ServerHealthSnapshotSchema } = await import('@slopus/happy-wire');
    const response = await apiSocket.request('/v1/system/health', {
        method: 'GET',
        signal,
    });
    if (!response.ok) {
        throw new Error(`System health request failed (${response.status})`);
    }
    return ServerHealthSnapshotSchema.parse(await response.json());
}

export async function machineInspectHealth(
    machineId: string,
): Promise<import('@slopus/happy-wire').MachineHealthInspectResponse> {
    const { MachineHealthInspectResponseSchema } = await import('@slopus/happy-wire');
    const result = await apiSocket.machineRPC(machineId, 'machine-health-inspect', {}, {
        timeoutMs: 15_000,
        overallTimeoutMs: 15_000,
    });
    return MachineHealthInspectResponseSchema.parse(result);
}
