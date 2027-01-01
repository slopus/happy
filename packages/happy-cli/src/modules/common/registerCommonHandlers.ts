import { listWorkspaceDirectory, readWorkspaceFile, writeWorkspaceFile, createWorkspaceDownloadDirectoryReader, readWorkspaceFileChunk } from './workspaceFileBoundary';
import { fileDiscovery } from './fileDiscovery';
import type { SessionSource } from '@/utils/sessionSource';
import type { simulatorLaunch } from '@/sandbox/iosSimulator';
import { logger } from '@/ui/logger';
import { exec, ExecOptions } from 'child_process';
import { promisify } from 'util';
import { open, readFile, writeFile, readdir, stat, mkdir, rename, rm, cp } from 'fs/promises';
import { createHash } from 'crypto';
import { dirname, join, basename, extname, resolve } from 'path';
import { run as runRipgrep } from '@/modules/ripgrep/index';
import { run as runDifftastic } from '@/modules/difftastic/index';
import { RpcHandlerManager } from '../../api/rpc/RpcHandlerManager';
import type { AiAuthSelection } from '@/daemon/sessionEnv';
import type { ReconnectSessionEnvironment } from '@/daemon/reconnectSessionEnv';
import type { AiAuthSource } from '@/usage/aiAuthSource';
import type { AgentPlanSpawnParam } from '@/daemon/agentPlanGrantEnvelope';
import { approvedAnchor, isWithin, validatePath } from './pathSecurity';
import { isStrictlyGuardedPath } from './happyHomeGuard';
import { ensureDirectory } from './ensureDirectory';
import { createWriteFileAttemptStore, isValidWriteFileAttemptId } from './writeFileAttempts';
import { chatAttachmentUploads } from './chatAttachmentUploads';
import { createIgnoreMatcher } from './ignorePresets';
import {
    createGitignoreContext,
    enterDirectory,
    walkWorkspace,
    type GitignoreContext,
} from './gitignoreWalker';
import {
    BashRpcBusyError,
    createBashRpcScheduler,
    type BashRpcExecutionClass,
} from './bashRpcScheduler';
import type { PermissionMode } from '@/api/types';
import { createTypedMachineRunHandler, type TypedMachineRunHandlerOptions } from './typedMachineRun';
import {
    createProfileAwareMachineRunHandler,
    TRUSTED_MACHINE_RUN_PROFILE_REGISTRY,
    type MachineRunManagedTools,
    type MachineRunProfileHandlerOptions,
    type MachineRunWriteScopePolicy,
    type TrustedMachineRunProfileRegistry,
} from './machineRunProfile';
import { installManagedMachineTool, managedMachineToolPlatform, managedMachineToolStatus } from './managedMachineTool';
import { sanitizeChildEnv, type ChildEnvBoundary } from '@/utils/childEnv';
import type { ClaudeOutputFormat } from '@/claude/structuredOutput';
import type { ClaudeAppProfile } from '@/claude/appProfile';
import type { AppWarmSpawnParam } from '@/claude/appWarm';
import type { LaunchMcpDropped, LaunchMcpRequest } from '@/aplus/launchMcpServers';

const execAsync = promisify(exec);
const READ_FILE_CHUNK_MAX_BYTES = 3 * 1024 * 1024;
/**
 * A tree answer travels as one socket message, and happy-server closes the socket on
 * a message over its 100 MB maxHttpBufferSize. A node costs a few hundred bytes once
 * sealed and base64-encoded, so this keeps the answer well under that limit.
 */
const DIRECTORY_TREE_MAX_ENTRIES = 100_000;
// A file entry is a few hundred bytes once sealed and base64-encoded, so even the
// largest page stays far below happy-server's 100 MB socket message limit.
const LIST_FILES_PAGE_DEFAULT_LIMIT = 5_000;
const LIST_FILES_PAGE_MAX_LIMIT = 10_000;

// Preset matcher is immutable at runtime — one instance covers every
// getDirectoryTree call. Gitignore rules cascade per-request from this
// baseline context.
const directoryIgnoreMatcher = createIgnoreMatcher();
const baseDirectoryIgnoreContext = createGitignoreContext(directoryIgnoreMatcher);

interface BashRequest {
    command: string;
    cwd?: string;
    timeout?: number; // timeout in milliseconds
    executionClass?: BashRpcExecutionClass;
}

interface BashResponse {
    success: boolean;
    stdout?: string;
    stderr?: string;
    exitCode?: number;
    error?: string;
    errorCode?: 'DAEMON_BUSY';
    retryAfterMs?: number;
}

interface ReadFileRequest {
    path: string;
}

interface ReadFileResponse {
    success: boolean;
    content?: string; // base64 encoded
    error?: string;
}

interface ReadFileChunkRequest {
    path: string;
    offset: number;
    length: number;
}

interface ReadFileChunkResponse {
    success: boolean;
    content?: string; // base64 encoded
    offset?: number;
    bytesRead?: number;
    totalBytes?: number;
    modified?: number;
    eof?: boolean;
    error?: string;
}

interface WriteFileRequest {
    path: string;
    content: string; // base64 encoded
    expectedHash?: string | null; // null for new files, hash for existing files
    /** Names this write so a resend is answered, not repeated. Sent only to daemons advertising `writeFileAttempt`. */
    attemptId?: string;
    /** Record the stored bytes for local Word reading after a successful composer write. */
    attachmentWorkspaceRoot?: string;
}

type WriteFileErrorCode = 'HASH_MISMATCH' | 'FILE_MISSING' | 'FILE_EXISTS' | 'ATTEMPT_CONFLICT' | 'INVALID_ATTEMPT_ID';

interface WriteFileResponse {
    success: boolean;
    hash?: string; // hash of written file
    /** The answer was not a new write: the attempt was already done, or the file already held these bytes. */
    replayed?: true;
    error?: string;
    errorCode?: WriteFileErrorCode;
}

// One per process: `${machineId}:writeFile` and session-scoped registrations share retries' records.
const writeFileAttempts = createWriteFileAttemptStore<WriteFileResponse>();

// The hash gate reads, compares and writes; two writes to one path must not interleave, or both
// pass a check against the same opened version and the second overwrites the first.
const writeFileLocks = new Map<string, Promise<unknown>>();

function withPathLock<T>(path: string, task: () => Promise<T>): Promise<T> {
    const previous = writeFileLocks.get(path) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => undefined);
    writeFileLocks.set(path, tail);
    void tail.then(() => { if (writeFileLocks.get(path) === tail) writeFileLocks.delete(path); });
    return run;
}

function sha256Hex(buffer: Buffer): string {
    return createHash('sha256').update(buffer).digest('hex');
}

/**
 * The hash gate. With `acceptSameBytes` (an attempt whose record is gone, e.g. after a restart),
 * a file that already holds exactly the requested bytes counts as done instead of a conflict:
 * nothing would be overwritten, and the alternative reports a save that went through as failed.
 */
async function writeFileWithHashGate(path: string, buffer: Buffer, contentHash: string, expectedHash: string | null, acceptSameBytes: boolean): Promise<WriteFileResponse> {
    if (expectedHash !== null) {
        let existingHash: string;
        try {
            existingHash = sha256Hex(await readFile(path));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            return { success: false, errorCode: 'FILE_MISSING', error: 'File does not exist but hash was provided' };
        }
        if (existingHash !== expectedHash) {
            if (acceptSameBytes && existingHash === contentHash) return { success: true, hash: contentHash, replayed: true };
            return { success: false, errorCode: 'HASH_MISMATCH', error: `File hash mismatch. Expected: ${expectedHash}, Actual: ${existingHash}` };
        }
    } else {
        let existing: Awaited<ReturnType<typeof stat>>;
        try {
            existing = await stat(path);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            return writeAndHash(path, buffer, contentHash);
        }
        // Only a regular file of the same size can already hold these bytes; anything else is just taken.
        if (acceptSameBytes && existing.isFile() && existing.size === buffer.length && sha256Hex(await readFile(path)) === contentHash) {
            return { success: true, hash: contentHash, replayed: true };
        }
        return { success: false, errorCode: 'FILE_EXISTS', error: 'File already exists but was expected to be new' };
    }
    return writeAndHash(path, buffer, contentHash);
}

async function writeAndHash(path: string, buffer: Buffer, contentHash: string): Promise<WriteFileResponse> {
    // Auto-create the parent directory so the first writeFile to a freshly-bound project
    // doesn't fail with ENOENT (specs/project-workspace-auto-create/ Phase 2).
    // mkdir({ recursive: true }) is idempotent and stays inside the validated path,
    // so traversal defense is unaffected.
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, buffer);
    return { success: true, hash: contentHash };
}

interface ListDirectoryRequest {
    path: string;
}

interface DirectoryEntry {
    name: string;
    type: 'file' | 'directory' | 'other';
    size?: number;
    modified?: number; // timestamp
}

interface ListDirectoryResponse {
    success: boolean;
    entries?: DirectoryEntry[];
    error?: string;
}

interface EnsureDirectoryRequest {
    path: string;
}

interface EnsureDirectoryResponse {
    success: boolean;
    error?: string;
}

interface GetDirectoryTreeRequest {
    path: string;
    maxDepth: number;
}

interface ListFilesPageRequest {
    path: string;
    maxDepth: number;
    /** relPath of the last entry of the previous page; null or absent for the first page. */
    cursor?: string | null;
    limit?: number;
}

interface ListFilesPageEntry {
    relPath: string;
    absPath: string;
    size: number;
    modified: number;
}

interface ListFilesPageResponse {
    success: boolean;
    entries?: ListFilesPageEntry[];
    /** null on the last page. */
    nextCursor?: string | null;
    error?: string;
}

interface TreeNode {
    name: string;
    path: string;
    type: 'file' | 'directory';
    size?: number;
    modified?: number;
    children?: TreeNode[]; // Only present for directories
}

interface GetDirectoryTreeResponse {
    success: boolean;
    tree?: TreeNode;
    error?: string;
    errorCode?: 'DIRECTORY_TREE_TOO_LARGE';
}

interface RipgrepRequest {
    args: string[];
    cwd?: string;
}

interface RipgrepResponse {
    success: boolean;
    exitCode?: number;
    stdout?: string;
    stderr?: string;
    error?: string;
}

interface DifftasticRequest {
    args: string[];
    cwd?: string;
}

interface DifftasticResponse {
    success: boolean;
    exitCode?: number;
    stdout?: string;
    stderr?: string;
    error?: string;
}

interface RenameFileRequest {
    path: string;
    newName: string;
}

interface RenameFileResponse {
    success: boolean;
    path?: string;
    error?: string;
}

interface DeleteFileRequest {
    path: string;
}

interface DeleteFileResponse {
    success: boolean;
    error?: string;
}

interface CopyFileRequest {
    path: string;
    newName?: string;
}

interface CopyFileResponse {
    success: boolean;
    path?: string;
    name?: string;
    error?: string;
}

/*
 * Spawn Session Options and Result
 * This rpc type is used by the daemon, all other RPCs here are for sessions
*/

export interface SpawnSessionOptions {
    [simulatorLaunch]?: true | string;
    /** Saycode Desktop specs/terminal-native-agent: the runner lends its native screen to `scode` (Claude and Codex). */
    terminalAttach?: boolean;
    machineId?: string;
    directory: string;
    sessionId?: string;
    approvedNewDirectoryCreation?: boolean;
    agent?: 'claude' | 'codex' | 'gemini' | 'grok' | 'openclaw' | 'opencode';
    /**
     * Initial model/effort seed for the spawned agent, delivered via
     * HAPPY_INITIAL_MODEL / HAPPY_INITIAL_EFFORT (per-spawn lineage envs,
     * scrubbed like HAPPY_INITIAL_PROMPT) and consumed exactly once by the
     * agent startup path. Invalid effort values are ignored by the agent.
     */
    model?: string;
    effort?: string;
    environmentVariables?: Record<string, string>;
    /** Internal RPC adapter choice; seed and record a missing root grant at the daemon environment boundary. */
    seedDefaultAgentGrant?: boolean;
    /** Existing, daemon-canonicalized read-write roots mounted for this session. */
    additionalDirectories?: string[];
    /** OAuth token for the agent CLI (e.g. CLAUDE_CODE_OAUTH_TOKEN). */
    token?: string;
    /**
     * Happy server auth credentials of the requesting user. When present, the
     * daemon writes them to a per-spawn access.key so the child CLI attributes
     * its session to that user instead of the daemon.
     */
    happyToken?: string;
    happySecret?: string;
    /**
     * Opaque caller grant encrypted to this daemon process's ephemeral public
     * key. The shared RPC layer may expose the envelope to company members, so
     * plaintext grants and personal Happy credentials must never replace it.
     */
    mcpCallerGrantEnvelope?: string;
    /** Project scope appended only to the daemon-owned MCP config URL. */
    mcpConfigProjectId?: string;
    personalChatId?: string;
    /** Connected provider names expected in the child MCP topology. */
    expectedConnectors?: string[];
    /**
     * If set, the daemon spawns the agent with `--resume <id>` so the new
     * Happy session continues from an existing Claude conversation file.
     * Used by the session fork / duplicate flow: the fork RPC produces a
     * new Claude JSONL on disk, the spawn RPC then attaches a fresh Happy
     * session to it.
     */
    resumeClaudeSessionId?: string;
    /**
     * If set, the daemon spawns Codex with `--resume <id>` so a fresh Happy
     * session attaches to a forked Codex app-server thread.
     */
    resumeCodexThreadId?: string;
    /** Prior transcript context applied to the first explicit user turn only. */
    deferredContinuationContext?: string;
    /**
     * The managed Cloud spawn envelope (specs/managed-cloud-byos §5.33).
     *
     * Accepted only from a verified managed dispatch on a runtime whose own
     * identity is active; a caller cannot turn managed mode on by supplying
     * this, and supplying it does not relax any of the ordinary guards.
     */
    bootstrap?: unknown;
    gateway?: unknown;
    /** Happy session id this fork was branched from (lineage). */
    parentSessionId?: string;
    /** Happy message id used as the rewind point (only set for "duplicate"). */
    forkedFromMessageId?: string;
    /**
     * Identity of the account that requested this spawn, as known by the
     * client (e.g. the desktop app). Threaded into the new session's
     * metadata as `createdBy` so shared-account orgs can approximate "my
     * conversations" (specs/session-created-by). Not lineage — re-supplied
     * on every spawn, never inherited from a previous process's env.
     */
    createdByAccountId?: string;
    createdByDisplayName?: string;
    /**
     * The linked machine and its session that asked for this one (aplus-dev-studio
     * specs/cross-machine-agent-delegation R9), recorded as metadata `delegatedFrom`. Set only by the
     * daemon's delegated spawn, never from a request. Not lineage — re-supplied on every spawn.
     */
    delegatedFrom?: { machineId: string; sessionId: string };
    /** Who asked for this session, recorded as metadata `source` (see SessionSource). Not lineage. */
    sessionSource?: SessionSource;
    axStep?: 'plan' | 'design' | 'free';
    bootstrapFiles?: Array<{ relativePath: string; content: string }>;
    /**
     * First user prompt for the spawned session. Delivered via
     * HAPPY_INITIAL_PROMPT (a per-spawn lineage env, scrubbed like
     * HAPPY_FORK*) and consumed exactly once by supported agent startup
     * paths so the agent starts its first turn without waiting for app input.
     * Used by scheduled automations.
     */
    initialPrompt?: string;
    /** Web optimistic message id preserved on the initial prompt server row. */
    initialPromptLocalId?: string;
    /** User/project/operational prompt preserved for an atomically delivered first turn. */
    appendSystemPrompt?: string;
    /** Saycode-owned prompt policy applied to an atomically delivered initial prompt. */
    saycodeSystemPromptEnabled?: boolean;
    /** Per-block Saycode overrides seeded into the spawned session's first turn. */
    saycodePromptBlocks?: Record<string, boolean>;
    /** Exit cleanly after the spawned agent completes its first turn. */
    exitAfterFirstTurn?: boolean;
    /**
     * Run-once only: the host keeps the session parked while an Agent Browser task waits for the user
     * (Studio Chat(beta)), so the agent is told the chat continues after the console action.
     */
    browserContinuation?: boolean;
    /**
     * Shared Agent Browser machines: Studio's signed statement of who started this new chat (abp2
     * session-user). The daemon hands it to the Runtime broker only (never to the child's env); the broker
     * verifies it and binds the session to that user's browser profile.
     */
    browserAttestation?: string;
    /**
     * Internal only. Set by the daemon's managed dispatch wrapper, never read
     * from RPC params — a caller that supplied it would be choosing its own
     * delivery guarantees. Turns on confirmed delivery of the initial prompt
     * and nothing else; it conveys no identity or permission.
     */
    requireInitialPromptAck?: boolean;
    /**
     * Internal only. Attaches the child to a session the daemon already created (the channel host
     * spawn), with the key the daemon sealed it with — the same HAPPY_RECONNECT_* handoff a resume
     * uses. Never read from RPC params: `spawn-happy-session` names its fields, and a caller that
     * could set this would point a new child at somebody else's session.
     */
    reconnectEnvironment?: ReconnectSessionEnvironment;
    /** Remove inherited daemon credentials before applying the explicit spawn environment. */
    filterInheritedCredentials?: boolean;
    /** Restrict an unattended automation session to repository reads. */
    permissionMode?: PermissionMode;
    /**
     * Which credential the requester explicitly chose for this spawn.
     *
     * Only sent by a client that saw the daemon advertise
     * `MachineMetadata.aiAuthSelection`. Absent means "whatever the machine
     * would have used", which is the behaviour that predates the choice.
     */
    aiAuthSelection?: AiAuthSelection;
    /**
     * aplus specs/org-agent-plan §6.3-2 — the organization agent plan grant, sealed to this machine. Only sent
     * to a daemon advertising `MachineMetadata.agentPlan`, for Codex, never together with `aiAuthSelection`.
     */
    agentPlan?: AgentPlanSpawnParam;
    /** Session-scoped Claude structured output, validated at the RPC boundary (specs/claude-cli-benchmark-followups R2). */
    outputFormat?: ClaudeOutputFormat;
    /** aplus-dev-studio specs/agent-app-api T5 — a run-once Claude session's app profile, validated at the RPC boundary. */
    appProfile?: ClaudeAppProfile;
    /** aplus-dev-studio specs/agent-app-session-prewarm — started ahead of its turn; only with `appProfile`. */
    appWarm?: AppWarmSpawnParam;
    /**
     * MCP servers a Desktop extension adds to this launch, checked at the RPC boundary
     * (aplus/launchMcpServers.ts). Only sent to a daemon advertising `daemonState.launchMcpServers`.
     */
    launchMcpServers?: LaunchMcpRequest;
}

export type SpawnSessionResult =
    | {
        type: 'success';
        sessionId: string;
        /**
         * Which credential the daemon actually applied, as the usage ledger
         * names it. Reported so a requester can tell what ran from what it
         * asked for; `unknown` is an answer, not a missing value.
         */
        appliedAiAuthSource?: AiAuthSource;
        personalLlmEndpoint?: import('@/daemon/personalLlmEndpoint').PersonalEndpointMarker;
        /**
         * aplus specs/org-llm-endpoints C5 — the endpoint target the daemon actually pointed the session at,
         * present only for an `org-endpoint` selection. Studio records it as the session's URL binding.
         */
        appliedOrgLlmEndpoint?: { bindingId: string; targetId: string };
        additionalDirectories?: {
            version: 1;
            accepted: string[];
            skipped: Partial<Record<'missing' | 'not-directory' | 'canonicalize-failed' | 'duplicate' | 'primary', number>>;
        };
        /** `launchMcpServers` entries this launch did not add, by name and reason. Absent when none. */
        launchMcpDropped?: LaunchMcpDropped[];
    }
    | { type: 'requestToApproveDirectoryCreation'; directory: string }
    | {
        type: 'error';
        errorMessage: string;
        /**
         * Machine-readable refusal. `daemon-restarting` (aplus codexcli-daemon-restart-drain R1·R6):
         * refused before anything ran, retryable once the daemon is back — `deadlineAt` (epoch ms)
         * is when the drain ends at the latest.
         */
        code?: string;
        deadlineAt?: number;
    };

export type ResumeSessionErrorCode =
    /** aplus codexcli-daemon-restart-drain R1 — refused before anything ran; retry after the restart. */
    | 'daemon-restarting'
    | 'SESSION_LIVE'
    | 'SESSION_NOT_TRACKED'
    | 'SESSION_METADATA_MISSING'
    | 'SESSION_ENCRYPTION_MISSING'
    | 'SESSION_IDENTITY_MISMATCH'
    | 'SESSION_CURSOR_MISSING'
    | 'SESSION_SERVER_UNAVAILABLE'
    | 'SESSION_ALIVE_ELSEWHERE'
    | 'SESSION_DIRECTORY_MISMATCH'
    | 'SESSION_DIRECTORY_MISSING'
    | 'SESSION_NATIVE_SESSION_MISSING'
    | 'MCP_CALLER_GRANT_REJECTED'
    /**
     * Saycode specs/claude-org-personal-coexistence I — the recorded binding cannot vouch for the process this resume would
     * use: no record of the required organization, another organization, or a live child. Nothing ran.
     */
    | 'CLAUDE_ORGANIZATION_RESUME_REQUIRED'
    | 'SESSION_RESUME_FAILED';

export type ResumeSessionResult =
    | { type: 'success'; sessionId: string; launchMcpDropped?: LaunchMcpDropped[] }
    | { type: 'requestToApproveDirectoryCreation'; directory: string }
    | {
        type: 'error';
        code: ResumeSessionErrorCode;
        errorMessage: string;
        /** With `daemon-restarting`: when the drain ends at the latest (epoch ms). */
        deadlineAt?: number;
    };

export type RecoverSessionOptions = {
    initialPrompt: string;
    initialPromptLocalId?: string;
    appendSystemPrompt?: string;
    saycodeSystemPromptEnabled?: boolean;
    /** Per-block Saycode overrides for the recovered first turn (sanitized at the RPC boundary). */
    saycodePromptBlocks?: Record<string, boolean>;
    environmentVariables?: Record<string, string>;
    model?: string;
    permissionMode?: PermissionMode;
    mcpCallerGrantEnvelope?: string;
    mcpConfigProjectId?: string;
    expectedConnectors?: string[];
};

export type RecoverSessionResult =
    | {
        type: 'success';
        sessionId: string;
        previousSessionId: string;
        recovery: 'same-session' | 'new-session';
        initialPromptDelivered: boolean;
    }
    | { type: 'error'; code: ResumeSessionErrorCode; errorMessage: string };

/**
 * Register all RPC handlers with the session
 */
export interface CommonHandlerOptions {
    /**
     * Where `bash` RPC commands sit relative to this scope's session: `in-session` for a
     * session's own handlers, `session` (default) for the machine scope (utils/childEnv).
     */
    childEnvBoundary?: ChildEnvBoundary;
    /** Internal run sessions have no interactive process RPC producer. Host-only, never RPC input. */
    processExecution?: 'disabled';
    /** Host-owned operation admission; never populated from RPC input. */
    withFilesystemMutation?: <T>(operation: () => Promise<T>) => Promise<T>;
    /** Persist an unknown process writer before submission; host-only, never an RPC field. */
    admitSubprocess?: TypedMachineRunHandlerOptions['admitSubprocess'];
    machineRun?: {
        /** Host-owned immutable registry. Extension input must never populate this. */
        profileRegistry: TrustedMachineRunProfileRegistry;
        extensionDataDirectory?: string;
        tempDirectory?: string;
        environment?: NodeJS.ProcessEnv;
        platform?: NodeJS.Platform;
        /** Explicit internal compatibility escape hatch; never enabled for extension RPCs. */
        allowLegacyRaw?: boolean;
        /** Host-owned write policy. Without it, write profiles are neither advertised nor run. */
        writeScopePolicy?: MachineRunWriteScopePolicy;
        /** Host-owned pinned tools; their profiles run only the verified install. */
        managedTools?: MachineRunManagedTools;
        /** Only the machine scope downloads and installs managed tools. */
        allowToolInstall?: boolean;
    };
    /** Tests lower it; production uses DIRECTORY_TREE_MAX_ENTRIES. */
    directoryTreeMaxEntries?: number;
    /**
     * Folders outside `workingDirectory` the machine owner approved (modules/common/approvedFolders),
     * asked on every check so an approval or revocation applies at once. Machine scope only.
     */
    approvedRoots?: () => readonly string[];
}

export function registerCommonHandlers(rpcHandlerManager: RpcHandlerManager, workingDirectory: string, options: CommonHandlerOptions = {}) {
    const downloadDirectories = createWorkspaceDownloadDirectoryReader();
    const withFilesystemMutation = options.withFilesystemMutation ?? (async <T>(operation: () => Promise<T>) => operation());
    const admitSubprocess = options.admitSubprocess;
    const checkPath = (path: string) => validatePath(path, workingDirectory, options.approvedRoots?.());
    // The root a workspace RPC is anchored to: the working directory, or the approved folder enclosing workspaceRoot.
    const workspaceAnchor = (workspaceRoot: unknown) => approvedAnchor(workspaceRoot, workingDirectory, options.approvedRoots?.());
    rpcHandlerManager.registerHandler('file-discovery', (request: unknown) => fileDiscovery(workspaceAnchor((request as { root?: unknown } | null)?.root), request));
    const bashScheduler = createBashRpcScheduler();
    const bashEnvBoundary = options.childEnvBoundary ?? 'session';
    const rawMachineRunHandler = createTypedMachineRunHandler(workingDirectory, { admitSubprocess });
    const machineRunOptions = options.machineRun;
    const profileHandlerOptions: MachineRunProfileHandlerOptions = machineRunOptions ? {
        extensionDataDirectory: machineRunOptions.extensionDataDirectory,
        tempDirectory: machineRunOptions.tempDirectory,
        environment: machineRunOptions.environment,
        platform: machineRunOptions.platform,
        writeScopePolicy: machineRunOptions.writeScopePolicy,
        managedTools: machineRunOptions.managedTools,
        admitSubprocess,
    } : { platform: process.platform, admitSubprocess };
    // `machine.run` is the profile-aware capability used by Desktop. The
    // hyphenated alias is profile-only by default; raw executable/argv is an
    // explicit internal compatibility mode and is never an extension default.
    const profileMachineRunHandler = createProfileAwareMachineRunHandler(
        workingDirectory,
        machineRunOptions?.profileRegistry ?? TRUSTED_MACHINE_RUN_PROFILE_REGISTRY,
        profileHandlerOptions,
    );
    const machineRunHandler = async (request: unknown) => {
        if (options.processExecution === 'disabled') throw new Error('AUTOMATION_PROCESS_RPC_UNSUPPORTED');
        const input = request && typeof request === 'object' && !Array.isArray(request) ? request as Record<string, unknown> : {};
        if (input.action === 'capabilities' || (input.action === 'start' && 'profileId' in input)) return profileMachineRunHandler(request);
        if (input.action === 'status' || input.action === 'cancel') {
            try {
                return await profileMachineRunHandler(request);
            } catch (error) {
                // Operation ids are shared by the two request shapes for
                // compatibility. If the profile store does not own it, let
                // the legacy handler answer for an older raw caller.
                if (!(error instanceof Error) || !error.message.startsWith('MACHINE_RUN_NOT_FOUND:')) throw error;
                if (!machineRunOptions?.allowLegacyRaw) throw new Error('MACHINE_RUN_LEGACY_RAW_UNAVAILABLE');
                return rawMachineRunHandler(request);
            }
        }
        if (!machineRunOptions?.allowLegacyRaw) throw new Error('MACHINE_RUN_LEGACY_RAW_UNAVAILABLE');
        return rawMachineRunHandler(request);
    };
    rpcHandlerManager.registerHandler('machine-run', machineRunHandler);
    rpcHandlerManager.registerHandler('machine.run', async (request: unknown) => {
        if (options.processExecution === 'disabled') throw new Error('AUTOMATION_PROCESS_RPC_UNSUPPORTED');
        return profileMachineRunHandler(request);
    });
    const managedTools = machineRunOptions?.managedTools;
    if (managedTools) {
        rpcHandlerManager.registerHandler('machine.tool', async (request: unknown) => {
            const input = request && typeof request === 'object' && !Array.isArray(request) ? request as Record<string, unknown> : null;
            if (!input || Object.keys(input).sort().join(',') !== 'action,toolId,version' || input.version !== 1
                || (input.action !== 'status' && input.action !== 'install') || typeof input.toolId !== 'string') {
                throw new Error('MANAGED_TOOL_INVALID: expected { version: 1, action: status|install, toolId }');
            }
            const tool = managedTools.tools.find((candidate) => candidate.id === input.toolId);
            if (!tool) throw new Error(`MANAGED_TOOL_NOT_FOUND: ${input.toolId}`);
            const platform = managedTools.platform !== undefined ? managedTools.platform : managedMachineToolPlatform();
            if (input.action === 'install') {
                if (!machineRunOptions?.allowToolInstall) throw new Error('MANAGED_TOOL_INSTALL_UNAVAILABLE');
                return { version: 1, action: 'install', tool: await installManagedMachineTool(tool, { root: managedTools.root, platform }) };
            }
            return { version: 1, action: 'status', tool: await managedMachineToolStatus(tool, managedTools.root, platform) };
        });
    }

    // Shell command handler - executes commands in the default shell
    rpcHandlerManager.registerHandler<BashRequest, BashResponse>('bash', async (data) => {
        if (options.processExecution === 'disabled') return { success: false, error: 'AUTOMATION_PROCESS_RPC_UNSUPPORTED' };
        logger.debug('Shell command request:', data.command);

        // Validate cwd if provided
        // Special case: "/" means "use shell's default cwd" (used by CLI detection)
        // Security: Still validate all other paths to prevent directory traversal
        if (data.cwd && data.cwd !== '/') {
            const validation = checkPath(data.cwd);
            if (!validation.valid) {
                return { success: false, error: validation.error };
            }
            data.cwd = validation.resolvedPath;
        }

        const executionClass = data.executionClass === 'background' ? 'background' : 'foreground';
        const schedulerState = bashScheduler.snapshot();
        if (schedulerState.queued > 0 || schedulerState.running >= 8) {
            logger.debug('Shell command queued', { executionClass, ...schedulerState });
        }
        try {
            return await bashScheduler.run(executionClass, async () => {
                try {
                    // Build options with shell enabled by default
                    // Note: ExecOptions doesn't support boolean for shell, but exec() uses the default shell when shell is undefined
                    // If cwd is "/", use undefined to let shell use its default (respects user's PATH)
                    const commandCwd = data.cwd === '/' ? undefined : data.cwd;
                    const options: ExecOptions = {
                        cwd: commandCwd,
                        timeout: data.timeout || 30000, // Default 30 seconds timeout
                        windowsHide: true, // Prevent cmd.exe popup on Windows for every RPC bash call
                        env: sanitizeChildEnv(process.env, { boundary: bashEnvBoundary }),
                    };

                    logger.debug('Shell command executing...', { cwd: options.cwd, timeout: options.timeout });
                    const start = Date.now();
                    await admitSubprocess?.([commandCwd ?? process.cwd()]);
                    const admitted = Date.now();
                    const completion = execAsync(data.command, options);
                    const launched = Date.now();
                    const { stdout, stderr } = await completion.finally(() => {
                        const elapsed = Date.now() - start;
                        if (process.platform !== 'win32' || elapsed < 1000) return;
                        const kind = data.command.includes('machine-resource-probe-') ? 'resources'
                            : /^node\s/i.test(data.command) ? 'node' : /^powershell\s/i.test(data.command) ? 'powershell' : 'other';
                        logger.debug(`[timing] shell ${kind} ${elapsed}ms admission=${admitted - start} spawn=${launched - admitted} wait=${elapsed - (launched - start)} pid=${completion.child?.pid ?? 0}`);
                    });
                    logger.debug('Shell command executed, processing result...');

                    const result = {
                        success: true,
                        stdout: stdout ? stdout.toString() : '',
                        stderr: stderr ? stderr.toString() : '',
                        exitCode: 0
                    };
                    logger.debug('Shell command result:', {
                        success: true,
                        exitCode: 0,
                        stdoutLen: result.stdout.length,
                        stderrLen: result.stderr.length
                    });
                    return result;
                } catch (error) {
                    const execError = error as NodeJS.ErrnoException & {
                        stdout?: string;
                        stderr?: string;
                        code?: number | string;
                        killed?: boolean;
                    };

                    // Check if the error was due to timeout
                    if (execError.code === 'ETIMEDOUT' || execError.killed) {
                        const result = {
                            success: false,
                            stdout: execError.stdout || '',
                            stderr: execError.stderr || '',
                            exitCode: typeof execError.code === 'number' ? execError.code : -1,
                            error: 'Command timed out'
                        };
                        logger.debug('Shell command timed out:', {
                            success: false,
                            exitCode: result.exitCode,
                            error: 'Command timed out'
                        });
                        return result;
                    }

                    // If exec fails, it includes stdout/stderr in the error
                    const result = {
                        success: false,
                        stdout: execError.stdout ? execError.stdout.toString() : '',
                        stderr: execError.stderr ? execError.stderr.toString() : execError.message || 'Command failed',
                        exitCode: typeof execError.code === 'number' ? execError.code : 1,
                        error: execError.message || 'Command failed'
                    };
                    logger.debug('Shell command failed:', {
                        success: false,
                        exitCode: result.exitCode,
                        error: result.error,
                        stdoutLen: result.stdout.length,
                        stderrLen: result.stderr.length
                    });
                    return result;
                }
            });
        } catch (error) {
            if (error instanceof BashRpcBusyError) {
                const state = bashScheduler.snapshot();
                logger.debug('Shell command rejected: daemon busy', { executionClass, ...state });
                return {
                    success: false,
                    stdout: '',
                    stderr: '',
                    exitCode: -1,
                    error: error.message,
                    errorCode: error.errorCode,
                    retryAfterMs: error.retryAfterMs,
                };
            }
            throw error;
        }
    });

    // Read file handler - returns base64 encoded content
    rpcHandlerManager.registerHandler<ReadFileRequest, ReadFileResponse>('readFile', async (data) => {
        logger.debug('Read file request:', data.path);

        // Validate path is within working directory
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        try {
            const buffer = await readFile(validation.resolvedPath!);
            const content = buffer.toString('base64');
            return { success: true, content };
        } catch (error) {
            logger.debug('Failed to read file:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to read file' };
        }
    });

    rpcHandlerManager.registerHandler<ReadFileChunkRequest, ReadFileChunkResponse>('readFileChunk', async (data) => {
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }
        if (!Number.isSafeInteger(data.offset) || data.offset < 0) {
            return { success: false, error: 'Chunk offset must be a non-negative integer' };
        }
        if (!Number.isSafeInteger(data.length) || data.length < 1 || data.length > READ_FILE_CHUNK_MAX_BYTES) {
            return {
                success: false,
                error: `Chunk length must be an integer between 1 and ${READ_FILE_CHUNK_MAX_BYTES} bytes`,
            };
        }

        try {
            const file = await open(validation.resolvedPath!, 'r');
            try {
                const stats = await file.stat();
                const length = Math.min(data.length, Math.max(0, stats.size - data.offset));
                const buffer = Buffer.alloc(length);
                const { bytesRead } = length > 0
                    ? await file.read(buffer, 0, length, data.offset)
                    : { bytesRead: 0 };
                return {
                    success: true,
                    content: buffer.subarray(0, bytesRead).toString('base64'),
                    offset: data.offset,
                    bytesRead,
                    totalBytes: stats.size,
                    modified: stats.mtimeMs,
                    eof: data.offset + bytesRead >= stats.size,
                };
            } finally {
                await file.close();
            }
        } catch (error) {
            logger.debug('Failed to read file chunk:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to read file chunk' };
        }
    });

    // Write file handler - with hash verification
    rpcHandlerManager.registerHandler<WriteFileRequest, WriteFileResponse>('writeFile', async (data) => {
        logger.debug('Write file request:', data.path);

        // Validate path is within working directory
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        if (data.attemptId !== undefined && !isValidWriteFileAttemptId(data.attemptId)) {
            return { success: false, errorCode: 'INVALID_ATTEMPT_ID', error: 'attemptId must be 8-128 letters, digits, "-" or "_"' };
        }
        try {
            const path = validation.resolvedPath!;
            const buffer = Buffer.from(data.content, 'base64');
            const contentHash = sha256Hex(buffer);
            const expectedHash = data.expectedHash ?? null;
            const writeAndRecord = (acceptSameBytes: boolean) => withPathLock(path, () => withFilesystemMutation(async () => {
                const result = await writeFileWithHashGate(path, buffer, contentHash, expectedHash, acceptSameBytes);
                const root = data.attachmentWorkspaceRoot;
                if (result.success && !result.replayed && typeof root === 'string') {
                    await chatAttachmentUploads.record(workspaceAnchor(root), root, path);
                }
                return result;
            }));
            // A sibling write changes the directory timestamps verified by record(). Keep the file
            // lock for hash checks, and serialize composer writes through the end of verification.
            const write = (acceptSameBytes: boolean) => typeof data.attachmentWorkspaceRoot === 'string'
                ? withPathLock('\0upload:' + dirname(path), () => writeAndRecord(acceptSameBytes))
                : writeAndRecord(acceptSameBytes);
            if (data.attemptId === undefined) return await write(false);

            const attempt = writeFileAttempts.run(data.attemptId, { path, expectedHash, contentHash },
                () => write(true));
            if (attempt.kind === 'conflict') {
                return { success: false, errorCode: 'ATTEMPT_CONFLICT', error: 'attemptId was already used for a different write' };
            }
            const result = await attempt.result;
            return attempt.kind === 'replay' && result.success ? { ...result, replayed: true } : result;
        } catch (error) {
            logger.debug('Failed to write file:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to write file' };
        }
    });

    // List directory handler
    // Separate method names are the capability gate: old daemons must not
    // silently ignore workspaceRoot and execute a machine-wide read.
    for (const operation of ['listWorkspaceDirectory', 'readWorkspaceFile', 'listWorkspaceDownloadDirectory', 'closeWorkspaceDownloadDirectory', 'readWorkspaceFileChunk'] as const) {
        rpcHandlerManager.registerHandler<{ workspaceRoot: string; path: string; offset?: number; length?: number; expectedIdentity?: string; listingId?: string }, object>(operation, async (data) => {
            // aplus-dev-studio specs/e2ee-machine-control-boundary R11. Checked here
            // rather than in workspaceFileBoundary, which also runs outside the CLI.
            if ([data?.workspaceRoot, data?.path].some((path) => typeof path === 'string' && isStrictlyGuardedPath(path))) {
                return {
                    success: false,
                    error: 'Workspace path is in the happy home directory, which strict machine control keeps out of reach',
                    errorCode: 'WORKSPACE_PATH_DENIED',
                };
            }
            try {
                if (operation === 'listWorkspaceDownloadDirectory') {
                    return { success: true, ...await downloadDirectories.list(workspaceAnchor(data.workspaceRoot), data.workspaceRoot, data.path, data.offset!, data.expectedIdentity, data.listingId) };
                }
                if (operation === 'closeWorkspaceDownloadDirectory') {
                    await downloadDirectories.close(workspaceAnchor(data.workspaceRoot), data.workspaceRoot, data.path, data.listingId!);
                    return { success: true };
                }
                if (operation === 'readWorkspaceFileChunk') {
                    return { success: true, ...await readWorkspaceFileChunk(workspaceAnchor(data.workspaceRoot), data.workspaceRoot, data.path, data.offset!, data.length!, data.expectedIdentity) };
                }
                if (operation === 'listWorkspaceDirectory') {
                    return { success: true, entries: await listWorkspaceDirectory(workspaceAnchor(data.workspaceRoot), data.workspaceRoot, data.path) };
                }
                return { success: true, content: (await readWorkspaceFile(workspaceAnchor(data.workspaceRoot), data.workspaceRoot, data.path)).toString('base64') };
            } catch (error) {
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Workspace read failed',
                    errorCode: error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'WORKSPACE_READ_FAILED',
                };
            }
        });
    }

    // Link-safe, create-only companion to writeFile (aplus-dev-studio#5176). Its own
    // method name is the capability gate, as for the reads above: a client that needs
    // the guarantee must fail closed on an old daemon instead of falling back to
    // writeFile, which follows links.
    rpcHandlerManager.registerHandler<{ workspaceRoot: string; path: string; content: string; expectedHash?: null }, object>('writeWorkspaceFile', async (data) => {
        if ([data?.workspaceRoot, data?.path].some((path) => typeof path === 'string' && isStrictlyGuardedPath(path))) {
            return {
                success: false,
                error: 'Workspace path is in the happy home directory, which strict machine control keeps out of reach',
                errorCode: 'WORKSPACE_PATH_DENIED',
            };
        }
        if (data?.expectedHash !== null && data?.expectedHash !== undefined) {
            return { success: false, error: 'writeWorkspaceFile only creates new files', errorCode: 'WORKSPACE_OVERWRITE_UNSUPPORTED' };
        }
        try {
            const buffer = Buffer.from(data.content, 'base64');
            await withFilesystemMutation(() => writeWorkspaceFile(workspaceAnchor(data.workspaceRoot), data.workspaceRoot, data.path, buffer));
            return { success: true, hash: createHash('sha256').update(buffer).digest('hex') };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Workspace write failed',
                errorCode: error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'WORKSPACE_WRITE_FAILED',
            };
        }
    });

    rpcHandlerManager.registerHandler<ListDirectoryRequest, ListDirectoryResponse>('listDirectory', async (data) => {
        logger.debug('List directory request:', data.path);

        // Validate path is within working directory
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        try {
            const directoryPath = validation.resolvedPath!;
            const entries = await readdir(directoryPath, { withFileTypes: true });

            const directoryEntries: DirectoryEntry[] = await Promise.all(
                entries.map(async (entry) => {
                    const fullPath = join(directoryPath, entry.name);
                    let type: 'file' | 'directory' | 'other' = 'other';
                    let size: number | undefined;
                    let modified: number | undefined;

                    if (entry.isDirectory()) {
                        type = 'directory';
                    } else if (entry.isFile()) {
                        type = 'file';
                    }

                    try {
                        const stats = await stat(fullPath);
                        size = stats.size;
                        modified = stats.mtime.getTime();
                    } catch (error) {
                        // Ignore stat errors for individual files
                        logger.debug(`Failed to stat ${fullPath}:`, error);
                    }

                    return {
                        name: entry.name,
                        type,
                        size,
                        modified
                    };
                })
            );

            // Sort entries: directories first, then files, alphabetically
            directoryEntries.sort((a, b) => {
                if (a.type === 'directory' && b.type !== 'directory') return -1;
                if (a.type !== 'directory' && b.type === 'directory') return 1;
                return a.name.localeCompare(b.name);
            });

            return { success: true, entries: directoryEntries };
        } catch (error) {
            logger.debug('Failed to list directory:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to list directory' };
        }
    });

    // Rename file or directory handler
    rpcHandlerManager.registerHandler<RenameFileRequest, RenameFileResponse>('renameFile', async (data) => {
        logger.debug('Rename file request:', data.path, 'newName:', data.newName);

        // Validate original path is within working directory
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        // Validate newName
        const trimmedName = data.newName.trim();
        if (!trimmedName) {
            return { success: false, error: 'Invalid name' };
        }
        if (trimmedName.includes('/') || trimmedName.includes('\\')) {
            return { success: false, error: 'Invalid name' };
        }
        if (trimmedName === '.' || trimmedName === '..') {
            return { success: false, error: 'Invalid name' };
        }

        try {
            // Construct new path
            const newPath = join(dirname(validation.resolvedPath!), trimmedName);

            // Validate new path is within working directory
            const newValidation = checkPath(newPath);
            if (!newValidation.valid) {
                return { success: false, error: newValidation.error };
            }

            // Check if target with new name already exists
            try {
                await stat(newValidation.resolvedPath!);
                return { success: false, error: 'A file or folder with that name already exists' };
            } catch (error) {
                const nodeError = error as NodeJS.ErrnoException;
                if (nodeError.code !== 'ENOENT') {
                    throw error;
                }
                // File doesn't exist - this is expected
            }

            // Perform rename
            await withFilesystemMutation(() => rename(validation.resolvedPath!, newValidation.resolvedPath!));
            return { success: true, path: newValidation.resolvedPath };
        } catch (error) {
            logger.debug('Failed to rename:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to rename' };
        }
    });

    // Delete file or directory handler
    rpcHandlerManager.registerHandler<DeleteFileRequest, DeleteFileResponse>('deleteFile', async (data) => {
        logger.debug('Delete file request:', data.path);

        // Validate path is within working directory
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        try {
            // Prevent deletion of the project root directory
            // ...or anything holding it or an approved folder: an approved drive reaches the folders above home.
            const resolvedWorkingDir = resolve(workingDirectory);
            if ([resolvedWorkingDir, ...(options.approvedRoots?.() ?? []).map((root) => resolve(root))].some((root) => isWithin(root, validation.resolvedPath!))) {
                return { success: false, error: 'Cannot delete the project root directory' };
            }

            // Perform deletion
            await withFilesystemMutation(() => rm(validation.resolvedPath!, { recursive: true, force: false }));
            return { success: true };
        } catch (error) {
            logger.debug('Failed to delete:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to delete' };
        }
    });

    // Copy file or directory handler
    rpcHandlerManager.registerHandler<CopyFileRequest, CopyFileResponse>('copyFile', async (data) => {
        logger.debug('Copy file request:', data.path, 'newName:', data.newName);

        // Validate source path is within working directory
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        try {
            let targetPath: string;
            let targetName: string;

            if (data.newName) {
                // Use provided name
                const trimmedName = data.newName.trim();
                if (!trimmedName) {
                    return { success: false, error: 'Invalid name' };
                }
                if (trimmedName.includes('/') || trimmedName.includes('\\')) {
                    return { success: false, error: 'Invalid name' };
                }
                if (trimmedName === '.' || trimmedName === '..') {
                    return { success: false, error: 'Invalid name' };
                }

                targetName = trimmedName;
                targetPath = join(dirname(validation.resolvedPath!), trimmedName);

                // Validate new path is within working directory
                const newValidation = checkPath(targetPath);
                if (!newValidation.valid) {
                    return { success: false, error: newValidation.error };
                }
                targetPath = newValidation.resolvedPath!;

                // Check if target already exists
                try {
                    await stat(targetPath);
                    return { success: false, error: 'A file or folder with that name already exists' };
                } catch (error) {
                    const nodeError = error as NodeJS.ErrnoException;
                    if (nodeError.code !== 'ENOENT') {
                        throw error;
                    }
                }
            } else {
                // Auto-generate name
                const sourceBaseName = basename(validation.resolvedPath!);
                const ext = extname(sourceBaseName);
                const nameWithoutExt = ext ? sourceBaseName.slice(0, -ext.length) : sourceBaseName;
                const sourceDir = dirname(validation.resolvedPath!);

                let candidateName = `${nameWithoutExt} copy${ext}`;
                let counter = 2;
                let candidatePath = join(sourceDir, candidateName);

                // Find the first non-existing name
                while (counter <= 100) {
                    try {
                        await stat(candidatePath);
                        // File exists, try next candidate
                        candidateName = ext
                            ? `${nameWithoutExt} copy ${counter}${ext}`
                            : `${nameWithoutExt} copy ${counter}`;
                        candidatePath = join(sourceDir, candidateName);
                        counter++;
                    } catch (error) {
                        const nodeError = error as NodeJS.ErrnoException;
                        if (nodeError.code === 'ENOENT') {
                            // File doesn't exist - use this name
                            break;
                        }
                        throw error;
                    }
                }

                if (counter > 100) {
                    return { success: false, error: 'Failed to find a valid name for the copy' };
                }

                targetName = candidateName;
                targetPath = candidatePath;

                // Validate new path is within working directory
                const newValidation = checkPath(targetPath);
                if (!newValidation.valid) {
                    return { success: false, error: newValidation.error };
                }
                targetPath = newValidation.resolvedPath!;
            }

            // Perform copy. `errorOnExist` only takes effect when `force` is
            // false (force defaults to true and would silently overwrite), so
            // both are needed to close the gap between the stat check above
            // and the copy itself.
            await withFilesystemMutation(() => cp(validation.resolvedPath!, targetPath, { recursive: true, force: false, errorOnExist: true }));
            return { success: true, path: targetPath, name: targetName };
        } catch (error) {
            logger.debug('Failed to copy:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to copy' };
        }
    });

    // Ensure directory exists — creates the target and any missing
    // parents inside the allowed working directory. Idempotent.
    // Used by web-ui to bootstrap a freshly-created project's
    // workspaceDir before the first terminal/upload (see
    // specs/project-workspace-auto-create/).
    rpcHandlerManager.registerHandler<EnsureDirectoryRequest, EnsureDirectoryResponse>('ensureDirectory', async (data) => {
        logger.debug('Ensure directory request:', data.path);
        try {
            const result = await withFilesystemMutation(() => ensureDirectory(data.path, workingDirectory, options.approvedRoots?.()));
            return { success: result.success, error: result.error };
        } catch (error) {
            return { success: false, error: error instanceof Error ? error.message : 'Directory admission unconfirmed' };
        }
    });

    // Get directory tree handler - recursive with depth control
    rpcHandlerManager.registerHandler<GetDirectoryTreeRequest, GetDirectoryTreeResponse>('getDirectoryTree', async (data) => {
        logger.debug('Get directory tree request:', data.path, 'maxDepth:', data.maxDepth);

        // Validate path is within working directory
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        // Counted per node and checked as a flag: buildTree's own catch would
        // swallow a throw and hand back a tree with holes in it.
        const maxEntries = options.directoryTreeMaxEntries ?? DIRECTORY_TREE_MAX_ENTRIES;
        let entryCount = 0;

        // Helper function to build tree recursively. parentIgnore carries
        // the preset baseline plus any .gitignore layers accumulated from
        // ancestor directories; relPath is the path relative to the walk
        // root — needed so scoped gitignore rules can match correctly.
        async function buildTree(
            path: string,
            name: string,
            currentDepth: number,
            parentIgnore: GitignoreContext,
            relPath: string,
        ): Promise<TreeNode | null> {
            // Over the limit the answer is refused anyway; stop walking.
            if (++entryCount > maxEntries) return null;
            try {
                const stats = await stat(path);

                // Base node information
                const node: TreeNode = {
                    name,
                    path,
                    type: stats.isDirectory() ? 'directory' : 'file',
                    size: stats.size,
                    modified: stats.mtime.getTime()
                };

                // If it's a directory and we haven't reached max depth, get children
                if (stats.isDirectory() && currentDepth < data.maxDepth) {
                    // Layer this directory's .gitignore (if any) on top of the
                    // parent context before scanning children. enterDirectory
                    // returns the same context when there is no .gitignore,
                    // so the common case allocates nothing.
                    const localIgnore = await enterDirectory(parentIgnore, path, relPath);
                    const entries = await readdir(path, { withFileTypes: true });
                    const children: TreeNode[] = [];

                    await Promise.all(
                        entries.map(async (entry) => {
                            // Skip symbolic links completely
                            if (entry.isSymbolicLink()) {
                                logger.debug(`Skipping symlink: ${join(path, entry.name)}`);
                                return;
                            }

                            const childRel = relPath
                                ? `${relPath}/${entry.name}`
                                : entry.name;
                            if (localIgnore.ignores(childRel, entry.isDirectory())) {
                                return;
                            }

                            const childPath = join(path, entry.name);
                            const childNode = await buildTree(
                                childPath,
                                entry.name,
                                currentDepth + 1,
                                localIgnore,
                                childRel,
                            );
                            if (childNode) {
                                children.push(childNode);
                            }
                        })
                    );

                    // Sort children: directories first, then files, alphabetically
                    children.sort((a, b) => {
                        if (a.type === 'directory' && b.type !== 'directory') return -1;
                        if (a.type !== 'directory' && b.type === 'directory') return 1;
                        return a.name.localeCompare(b.name);
                    });

                    node.children = children;
                }

                return node;
            } catch (error) {
                // Log error but continue traversal
                logger.debug(`Failed to process ${path}:`, error instanceof Error ? error.message : String(error));
                return null;
            }
        }

        try {
            // Validate maxDepth
            if (data.maxDepth < 0) {
                return { success: false, error: 'maxDepth must be non-negative' };
            }

            // Get the base name for the root node
            const rootPath = validation.resolvedPath!;
            const baseName = rootPath === '/' ? '/' : rootPath.split('/').pop() || rootPath;
            const tree = await buildTree(rootPath, baseName, 0, baseDirectoryIgnoreContext, '');

            if (entryCount > maxEntries) {
                return {
                    success: false,
                    errorCode: 'DIRECTORY_TREE_TOO_LARGE',
                    error: `Directory tree has more than ${maxEntries} entries; open a subdirectory or lower maxDepth`,
                };
            }
            if (!tree) {
                return { success: false, error: 'Failed to access the specified path' };
            }

            return { success: true, tree };
        } catch (error) {
            logger.debug('Failed to get directory tree:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to get directory tree' };
        }
    });

    // The files getDirectoryTree would return for the same path and maxDepth, a page at a
    // time, for callers that need every file of a tree too large for one socket message
    // (aplus-dev-studio specs/remote-file-list-pages). Stateless: a page resumes after
    // the cursor in walkWorkspace order.
    rpcHandlerManager.registerHandler<ListFilesPageRequest, ListFilesPageResponse>('listFilesPage', async (data) => {
        const validation = checkPath(data.path);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }
        if (!Number.isSafeInteger(data.maxDepth) || data.maxDepth < 0) {
            return { success: false, error: 'maxDepth must be a non-negative integer' };
        }
        const limit = data.limit ?? LIST_FILES_PAGE_DEFAULT_LIMIT;
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > LIST_FILES_PAGE_MAX_LIMIT) {
            return { success: false, error: `limit must be an integer between 1 and ${LIST_FILES_PAGE_MAX_LIMIT}` };
        }
        // The answer carries `nextCursor: null` on the last page; a client echoing it back
        // means the first page.
        const cursor = data.cursor ?? undefined;
        if (cursor !== undefined && typeof cursor !== 'string') {
            return { success: false, error: 'cursor must be a string' };
        }
        const root = validation.resolvedPath!;
        try {
            // Same answer as getDirectoryTree for a root it cannot read, which callers read as
            // "the workspace is not on this machine". readdir rather than stat: the walk
            // swallows a directory it cannot list, which at the root would be an empty success.
            await readdir(root);
        } catch {
            return { success: false, error: 'Failed to access the specified path' };
        }
        // getDirectoryTree's maxDepth counts the root as depth 0, so a file sits at most
        // maxDepth segments down; walkWorkspace's maxDepth counts levels below the root.
        if (data.maxDepth < 1) {
            return { success: true, entries: [], nextCursor: null };
        }

        const entries: ListFilesPageEntry[] = [];
        try {
            await walkWorkspace({
                root,
                presetMatcher: directoryIgnoreMatcher,
                maxDepth: data.maxDepth - 1,
                after: cursor,
                // One past the page tells whether another page follows.
                onFile: (absPath, relPath, stats) => {
                    entries.push({ relPath, absPath, size: stats.size, modified: stats.mtime.getTime() });
                    return entries.length <= limit;
                },
            });
        } catch (error) {
            logger.debug('Failed to list files page:', error);
            return { success: false, error: error instanceof Error ? error.message : 'Failed to list files' };
        }
        const page = entries.slice(0, limit);
        return { success: true, entries: page, nextCursor: entries.length > limit ? page[page.length - 1].relPath : null };
    });

    // Ripgrep handler - raw interface to ripgrep
    rpcHandlerManager.registerHandler<RipgrepRequest, RipgrepResponse>('ripgrep', async (data) => {
        if (options.processExecution === 'disabled') return { success: false, error: 'AUTOMATION_PROCESS_RPC_UNSUPPORTED' };
        logger.debug('Ripgrep request with args:', data.args, 'cwd:', data.cwd);

        // Validate cwd if provided
        if (data.cwd) {
            const validation = checkPath(data.cwd);
            if (!validation.valid) {
                return { success: false, error: validation.error };
            }
            data.cwd = validation.resolvedPath;
        }

        try {
            await admitSubprocess?.([data.cwd ?? process.cwd()]);
            const result = await runRipgrep(data.args, { cwd: data.cwd });
            return {
                success: true,
                exitCode: result.exitCode,
                stdout: result.stdout.toString(),
                stderr: result.stderr.toString()
            };
        } catch (error) {
            logger.debug('Failed to run ripgrep:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Failed to run ripgrep'
            };
        }
    });

    // Difftastic handler - raw interface to difftastic
    rpcHandlerManager.registerHandler<DifftasticRequest, DifftasticResponse>('difftastic', async (data) => {
        if (options.processExecution === 'disabled') return { success: false, error: 'AUTOMATION_PROCESS_RPC_UNSUPPORTED' };
        logger.debug('Difftastic request with args:', data.args, 'cwd:', data.cwd);

        // Validate cwd if provided
        if (data.cwd) {
            const validation = checkPath(data.cwd);
            if (!validation.valid) {
                return { success: false, error: validation.error };
            }
            data.cwd = validation.resolvedPath;
        }

        try {
            await admitSubprocess?.([data.cwd ?? process.cwd()]);
            const result = await runDifftastic(data.args, { cwd: data.cwd });
            return {
                success: true,
                exitCode: result.exitCode,
                stdout: result.stdout.toString(),
                stderr: result.stderr.toString()
            };
        } catch (error) {
            logger.debug('Failed to run difftastic:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Failed to run difftastic'
            };
        }
    });
}
