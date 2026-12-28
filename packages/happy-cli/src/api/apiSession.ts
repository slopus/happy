import { createArtifactRuntime } from '@/modules/artifacts/runtime';
import { registerArtifactHandlers } from '@/modules/artifacts/rpc';
import { registerMotionWorkbenchHandlers } from '@/modules/motionWorkbench/bridge';
import { createMotionActivityReporter, motionActivityIsBusy } from '@/modules/motionWorkbench/activity';
import { notifyDaemonMotionActivity, notifyDaemonSessionMailActivity } from '@/daemon/controlClient';
import { readMotionProjectContext } from '@/modules/motionWorkbench/projectContext';
import { registerMotionEditorHandlers } from '@/modules/motionWorkbench/editor';
import { runArtifactTurn } from '@/modules/artifacts/turn';
import { logger } from '@/ui/logger'
import { createScheduledRunTracker } from './scheduledRun';
import { scheduledTaskControlProof } from '@/daemon/scheduledTasks/mcpControlHandler';
import { delegationBatchControlProof, getDaemonControlSecret } from '@/daemon/delegation/batchAuth';
import { prWatchSessionControlProof } from '@/daemon/prWatch';
import { workflowSessionControlProof } from '@/daemon/workflow/workflowService';
import { createDelegationReporter } from '@/daemon/delegation/journal';
import { delegationLaunchContext } from '@/daemon/delegationLaunchContext';
import { DelegationRoleSchema, DelegatedTaskSummarySchema, DelegationTaskGovernanceSummarySchema, DelegationBatchSummarySchema, WorkflowRunV1Schema, extractSessionHistoryDependencies, type PortableContextBoundary, type PortableContextDescriptor } from '@slopus/happy-wire';
import { projectDelegationSnapshotV1 } from '@/delegation/compatibility';
import { z } from 'zod';
import { scheduleJournalDirectory } from '@/daemon/scheduledTasks/journal';
import { EventEmitter } from 'node:events'
import { readFile, stat, unlink } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { basename, join } from 'node:path'
import { io, Socket } from 'socket.io-client'
import { AgentState, ClientToServerEvents, FileEventMessage, FileEventMessageSchema, Metadata, ServerToClientEvents, Session, Update, UserMessage, UserMessageSchema, Usage } from './types'
import { decodeBase64, decryptBlob, encryptBlob, decrypt, encodeBase64, encrypt } from './encryption';
import { requestAttachmentUpload, uploadEncryptedBlob, uploadMediaFile } from './attachmentUpload';
import { openAttachmentDownload } from './attachmentDownload';
import { detectHonorMotionPhoto, SessionTextDeltaSchema, SESSION_STREAM_MAX_CIPHERTEXT_LENGTH, type SessionTextDelta, type MotionPhotoVideo } from '@slopus/happy-wire';
import { backoff, delay } from '@/utils/time';
import { configuration } from '@/configuration';
import { RawJSONLines } from '@/claude/types';
import { randomUUID } from 'node:crypto';
import { AsyncLock } from '@/utils/lock';
import { deriveKey } from '@/utils/deriveKey';
import { RpcHandlerManager } from './rpc/RpcHandlerManager';
import { registerCommonHandlers } from '../modules/common/registerCommonHandlers';
import { registerGoalBoardHandlers } from '../modules/goalBoard/registerGoalBoardHandlers';
import { calculateCost } from '@/utils/pricing';
import { shouldReconnect } from '@/utils/lidState';
import { createEnvelope, type HtmlRenderEvent, type InteractivePreviewEvent, type SessionEnvelope, type SessionTurnEndStatus } from '@slopus/happy-wire';
import {
    closeClaudeTurnWithStatus,
    mapClaudeLogMessageToSessionEnvelopes,
    type ClaudeSessionProtocolState,
} from '@/claude/utils/sessionProtocolMapper';
import { InvalidateSync } from '@/utils/sync';
import { readImageSize } from './imageSize';
import type { PendingAttachment } from '@/utils/MessageQueue2';
import axios from 'axios';
import { resolveMediaArtifact } from './mediaArtifact';
import { applyPersistedTurnStatus, clearStaleRunningTurnStatus, parseDelegationBatchesSnapshot, readDelegationTasksList, reconcileDelegationHandoffs, recordDelegationHandoffs } from './sessionTurnStatus';
import { compactAgentState } from './agentStateBudget';
import type { WorkerSessionStartupLifecycle } from './sessionStartupTrace';
import { publishPreviewWorkspace } from '@/previews/previewApi';
import type { ResolvedPreviewWorkspace } from '@/previews/previewWorkspace';
import { PortableContextStore, PORTABLE_CONTEXT_DIRECTORY_NAME, type PortableThreadReadInput, type PortableThreadAttachmentInput } from '@/continuation/portableContextStore';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createToolPayloadPreparer } from './toolPayload';

function redactPresignedUrl(url: string): string {
    return url.replace(/([?&](?:X-Amz-Signature|Signature)=)[^&]+/g, '$1<redacted>');
}

/**
 * Stream an HTTP response body straight to a file on disk, backpressured, never
 * buffering the whole payload in memory. This is the plaintext audio/video lane
 * (blobs up to 500MB); on any failure the partial file is unlinked so callers
 * never observe a truncated file. Exported for unit testing against a real
 * local HTTP server (no mocks).
 */
export async function streamResponseBodyToFile(response: Response, destPath: string): Promise<void> {
    if (!response.body) {
        throw new Error('attachment download returned no body to stream');
    }
    try {
        await pipeline(Readable.fromWeb(response.body as any), createWriteStream(destPath));
    } catch (error) {
        await unlink(destPath).catch(() => {});
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`attachment stream-to-disk failed: ${message}`);
    }
}

/**
 * ACP (Agent Communication Protocol) message data types.
 * This is the unified format for all agent messages - CLI adapts each provider's format to ACP.
 */
export type ACPMessageData =
    // Core message types
    | { type: 'message'; message: string }
    | { type: 'reasoning'; message: string }
    | { type: 'thinking'; text: string }
    // Tool interactions
    | { type: 'tool-call'; callId: string; name: string; input: unknown; id: string }
    | { type: 'tool-result'; callId: string; output: unknown; id: string; isError?: boolean }
    // File operations
    | { type: 'file-edit'; description: string; filePath: string; diff?: string; oldContent?: string; newContent?: string; id: string }
    // Terminal/command output
    | { type: 'terminal-output'; data: string; callId: string }
    // Task lifecycle events
    | { type: 'task_started'; id: string }
    | { type: 'task_complete'; id: string }
    | { type: 'turn_aborted'; id: string; status?: 'failed' | 'cancelled' }
    // Permissions
    | { type: 'permission-request'; permissionId: string; toolName: string; description: string; options?: unknown }
    // Usage/metrics
    | { type: 'token_count';[key: string]: unknown };

export type ACPProvider = 'gemini' | 'codex' | 'claude' | 'opencode';

type V3SessionMessage = {
    id: string;
    seq: number;
    content: { t: 'encrypted'; c: string };
    localId: string | null;
    createdAt: number;
    updatedAt: number;
};

type V3GetSessionMessagesResponse = {
    messages: V3SessionMessage[];
    hasMore: boolean;
};

type V3PostSessionMessagesResponse = {
    messages: Array<{
        id: string;
        seq: number;
        localId: string | null;
        createdAt: number;
        updatedAt: number;
    }>;
};

type PendingOutboxMessage = {
    value: unknown;
    localId: string;
    encoded?: { content: string; localId: string };
};

export class ApiSessionClient extends EventEmitter {
    private readonly delegationReporter: ReturnType<typeof createDelegationReporter> | null;
    private readonly delegationReadOnlyLocked: boolean;
    private delegationRetiring = false;
    private readonly scheduledRunTracker: ReturnType<typeof createScheduledRunTracker>;
    private scheduledTurnDispatchCount = 0;
    private readonly pendingUserInputIds = new Set<string>();
    private readonly acceptedDelegationInputs = new Set<string>();
    private activeRootTurnId: string | undefined;
    private activeRootTurnStartedAt: number | undefined;
    private legacyUpgradeBoundaryAt: number | undefined;
    private hasCommittedAgentState = false;
    private readonly nonTaskDoneSessionMailIds = new Set<string>();
    private activeRootLocalIds: readonly string[] = [];
    private readonly startupLifecycle: WorkerSessionStartupLifecycle | undefined;
    private readonly token: string;
    private daemonControlSecret: string | null = null;
    readonly sessionId: string;
    readonly artifactRuntime: ReturnType<typeof createArtifactRuntime>;
    private metadata: Metadata | null;
    private metadataVersion: number;
    private delegationSupport: 'codex' | 'antigravity' | null = null;
    private readonly delegatedBinding: Metadata['delegatedTask'];
    private publishedDelegation: Pick<Metadata, 'delegationRoles' | 'delegatedTasks' | 'delegationV2' | 'delegationGovernanceV1'> | null = null;
    private publishedDelegationBatches: Metadata['delegationBatchesV1'] | null = null;
    private publishedWorkflowRun: Metadata['workflowRunV1'] | null = null;
    private delegationMetadataRepairQueued = false;
    private delegationMetadataRepairRequested = false;
    private agentState: AgentState | null;
    private agentStateVersion: number;
    private socket: Socket<ServerToClientEvents, ClientToServerEvents>;
    private pendingInputMessages: Array<{ type: 'user'; message: UserMessage; isReplay?: boolean } | { type: 'file'; message: FileEventMessage }> = [];
    private pendingMessageCallback: ((message: UserMessage, isReplay?: boolean) => void) | null = null;
    private pendingFileEventCallback: ((data: FileEventMessage) => void) | null = null;
    private blobKey: Uint8Array | null = null;
    /**
     * In-flight attachment download promises that belong to the *current*
     * (not-yet-drained) batch. Each promise resolves to the decoded blob (or
     * null on failure), so per-message ownership is intrinsic — there is no
     * shared push-array between batches that a late download could leak into.
     */
    private pendingDownloads: Promise<PendingAttachment | null>[] = [];
    readonly rpcHandlerManager: RpcHandlerManager;
    private agentStateLock = new AsyncLock();
    private metadataLock = new AsyncLock();
    private outboxLock = new AsyncLock();
    private encryptionKey: Uint8Array;
    private encryptionVariant: 'legacy' | 'dataKey';
    private isClosing = false;
    private reconnectInterval: NodeJS.Timeout | null = null;
    private reconnectTimeout: NodeJS.Timeout | null = null;
    private ignoreArchiveSignal = false;
    private readonly initialMessageSeq: number;
    private hasObservedRootTurnLifecycle = false;
    private hasSeenSessionMail = false;
    private artifactRunId?: string;
    private claudeSessionProtocolState: ClaudeSessionProtocolState = {
        currentTurnId: null,
        uuidToProviderSubagent: new Map<string, string>(),
        taskPromptToSubagents: new Map<string, string[]>(),
        providerSubagentToSessionSubagent: new Map<string, string>(),
        subagentTitles: new Map<string, string>(),
        bufferedSubagentMessages: new Map<string, RawJSONLines[]>(),
        hiddenParentToolCalls: new Set<string>(),
        startedSubagents: new Set<string>(),
        activeSubagents: new Set<string>(),
    };
    private goalBoardController: { dispose(): void };
    private motionEditor: ReturnType<typeof registerMotionEditorHandlers>;
    private motionActivityEnabled = false;
    private motionActivity = createMotionActivityReporter(async busy => {
        await this.motionEditor?.activity(busy, this.metadata?.motionProjectLinks?.map(link => link.projectPath) ?? []);
        await notifyDaemonMotionActivity({ sessionId: this.sessionId, busy, workerPid: process.pid });
    });
    private goalBoardSnapshotSequence = 0;
    private goalBoardClosed = false;
    private lastSeq = 0;
    private readonly receivedUserSequences = new Map<string, number>();
    private readonly portableContextStore: PortableContextStore;
    private portableContextEnabled = false;
    private portableContextBoundary: Metadata['portableContextBoundary'];
    private pendingOutbox: PendingOutboxMessage[] = [];
    private readonly prepareToolPayload = createToolPayloadPreparer(async data => {
        const encrypted = encryptBlob(data, await this.getBlobKey());
        const descriptor = await requestAttachmentUpload(configuration.serverUrl, this.token, this.sessionId,
            'tool-payload.json.enc', encrypted.length);
        await uploadEncryptedBlob(descriptor, encrypted, this.token);
        return descriptor.ref;
    });
    private readonly sendSync: InvalidateSync;
    private readonly receiveSync: InvalidateSync;

    constructor(token: string, session: Session, startupLifecycle?: WorkerSessionStartupLifecycle, artifactIdentity?: Uint8Array) {
        super()
        this.startupLifecycle = startupLifecycle;
        this.token = token;
        this.sessionId = session.id;
        const delegatedLaunch = delegationLaunchContext();
        this.delegatedBinding = delegatedLaunch ? { taskId: delegatedLaunch.taskId, parentSessionId: delegatedLaunch.parentSessionId } : undefined;
        this.daemonControlSecret = delegatedLaunch ? null : (getDaemonControlSecret() ?? null);
        this.delegationReadOnlyLocked = delegatedLaunch?.readOnly === true;
        this.delegationReporter = delegatedLaunch ? createDelegationReporter({ descriptor: delegatedLaunch, sessionId: session.id }) : null;
        this.initialMessageSeq = session.seq;
        this.metadata = session.metadata;
        this.portableContextBoundary = session.metadata.portableContextBoundary;
        this.metadataVersion = session.metadataVersion;
        this.agentState = session.agentState;
        this.agentStateVersion = session.agentStateVersion;
        this.observeLegacyUpgradeBoundary(session.agentState);
        this.encryptionKey = session.encryptionKey;
        this.encryptionVariant = session.encryptionVariant;
        this.scheduledRunTracker = createScheduledRunTracker({ directory: scheduleJournalDirectory(token, artifactIdentity), sessionId: session.id,
            send: async (taskId, runId, report) => {
                await axios.post(`${configuration.serverUrl}/v1/scheduled-tasks/${taskId}/runs/${runId}/report`, report,
                    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 });
            },
        });
        this.sendSync = new InvalidateSync(() => this.flushOutbox());
        this.receiveSync = new InvalidateSync(() => this.fetchMessages());

        // Initialize RPC handler manager
        this.rpcHandlerManager = new RpcHandlerManager({
            scopePrefix: this.sessionId,
            encryptionKey: this.encryptionKey,
            encryptionVariant: this.encryptionVariant,
            logger: (msg, data) => logger.debug(msg, data)
        });
        this.portableContextStore = new PortableContextStore({
            directory: join(configuration.happyHomeDir, PORTABLE_CONTEXT_DIRECTORY_NAME), sessionId: this.sessionId,
            serverUrl: configuration.serverUrl, token: this.token, encryptionKey: this.encryptionKey,
            descriptor: () => this.metadata?.portableContext,
            boundary: () => this.metadata?.portableContextBoundary ?? this.portableContextBoundary,
            allowed: () => this.isPortableContextAllowed(),
        });
        this.rpcHandlerManager.registerHandler('portable-context-upload', async (input: unknown) => {
            if (!this.portableContextEnabled) throw new Error('Portable history tools are not ready');
            return this.portableContextStore.upload(input);
        });
        this.rpcHandlerManager.registerHandler('portable-context-verify', async (input: unknown) => {
            if (!this.portableContextEnabled) throw new Error('Portable history tools are not ready');
            const request = z.object({
                snapshotId: z.string().uuid(),
                sha256: z.string().regex(/^[a-f0-9]{64}$/),
                attachmentsRetained: z.boolean().optional(),
            }).strict().parse(input);
            const boundaryKey = (boundary: PortableContextBoundary | undefined) => boundary ? `${boundary.id}:${boundary.afterSeq}` : 'none';
            const descriptorKey = (value: PortableContextDescriptor | undefined) => value ? `${value.id}:${value.sha256}` : 'none';
            const expectedBoundaryKey = boundaryKey(this.metadata?.portableContextBoundary ?? this.portableContextBoundary);
            const expectedSavedBoundaryKey = boundaryKey(this.portableContextStore.getSavedBoundary());
            const expectedMetadataDescriptorKey = descriptorKey(this.metadata?.portableContext);
            if (!this.isPortableContextAllowed()) {
                throw new Error('Portable history target is archived or being deleted');
            }
            const descriptor = this.portableContextStore.getPublishedDescriptor();
            if (!descriptor || descriptor.id !== request.snapshotId || descriptor.sha256 !== request.sha256) {
                throw new Error('Committed portable history descriptor does not match expected snapshot');
            }
            const targetDescriptorKey = descriptorKey(descriptor);
            const probe = await this.portableContextStore.read({ limit: 1 });
            const rawText = probe.content[0]?.type === 'text' ? probe.content[0].text : '';
            let parsedProbe: { snapshotId?: unknown; total?: unknown };
            try { parsedProbe = JSON.parse(rawText) as { snapshotId?: unknown; total?: unknown }; }
            catch { throw new Error('Portable history thread_read verification returned invalid JSON'); }
            if (parsedProbe.snapshotId !== request.snapshotId || typeof parsedProbe.total !== 'number') {
                throw new Error('Portable history thread_read verification mismatch');
            }
            const retainedMarker = request.attachmentsRetained === true
                ? { snapshotId: descriptor.id, sha256: descriptor.sha256 }
                : undefined;
            let epochMismatch = false;
            await this.updateMetadataAndAwait(metadata => {
                const liveDescriptor = this.portableContextStore.getPublishedDescriptor();
                const liveBoundaryKey = boundaryKey(metadata.portableContextBoundary ?? this.portableContextBoundary);
                const liveSavedBoundaryKey = boundaryKey(this.portableContextStore.getSavedBoundary());
                const liveMetadataDescriptorKey = descriptorKey(metadata.portableContext);
                if (
                    !this.portableContextEnabled
                    || !this.isPortableContextAllowed()
                    || liveBoundaryKey !== expectedBoundaryKey
                    || liveSavedBoundaryKey !== expectedSavedBoundaryKey
                    || (liveMetadataDescriptorKey !== expectedMetadataDescriptorKey && liveMetadataDescriptorKey !== targetDescriptorKey)
                    || !liveDescriptor
                    || liveDescriptor.id !== descriptor.id
                    || liveDescriptor.sha256 !== descriptor.sha256
                ) {
                    epochMismatch = true;
                    return metadata;
                }
                const { portableContextAttachmentsRetained: _prevRetained, ...rest } = metadata;
                return {
                    ...rest,
                    portableContext: descriptor,
                    ...(retainedMarker ? { portableContextAttachmentsRetained: retainedMarker } : {}),
                };
            });
            const finalDescriptor = this.portableContextStore.getPublishedDescriptor();
            if (
                epochMismatch
                || !this.portableContextEnabled
                || !this.isPortableContextAllowed()
                || boundaryKey(this.metadata?.portableContextBoundary ?? this.portableContextBoundary) !== expectedBoundaryKey
                || boundaryKey(this.portableContextStore.getSavedBoundary()) !== expectedSavedBoundaryKey
                || !finalDescriptor
                || finalDescriptor.id !== descriptor.id
                || finalDescriptor.sha256 !== descriptor.sha256
            ) {
                throw new Error('Portable history epoch changed during verification');
            }
            if (
                this.metadata?.portableContext?.id !== descriptor.id
                || this.metadata.portableContext.sha256 !== descriptor.sha256
                || (retainedMarker && (
                    this.metadata.portableContextAttachmentsRetained?.snapshotId !== retainedMarker.snapshotId
                    || this.metadata.portableContextAttachmentsRetained?.sha256 !== retainedMarker.sha256
                ))
            ) {
                throw new Error('Portable history metadata publication was not acknowledged');
            }
            return { verified: true as const, snapshotId: descriptor.id, sha256: descriptor.sha256, total: parsedProbe.total };
        });
        this.artifactRuntime = createArtifactRuntime(artifactIdentity, this.metadata.machineId);
        this.rpcHandlerManager.registerHandler('delegation-publish', async (input: unknown) => {
            const baseSchema = z.object({ roles: z.array(DelegationRoleSchema).max(100), tasks: z.array(DelegatedTaskSummarySchema).max(100) }).strict();
            const schema = baseSchema.extend({
                governance: z.array(DelegationTaskGovernanceSummarySchema).max(100).optional(),
            }).strict();
            const snapshot = schema.parse(input);
            if (snapshot.tasks.some(task => task.parentSessionId !== this.sessionId)) throw new Error('Delegated task belongs to another parent session');
            if (snapshot.governance?.some(item => item.parentSessionId !== this.sessionId)) throw new Error('Delegated governance record belongs to another parent session');
            const legacy = projectDelegationSnapshotV1(snapshot.roles, snapshot.tasks);
            const delegationV2 = { version: 2 as const, roles: snapshot.roles, tasks: snapshot.tasks };
            const delegationGovernanceV1 = snapshot.governance ? { version: 1 as const, tasks: snapshot.governance } : undefined;
            await this.updateMetadataAndAwait(metadata => ({
                ...metadata,
                delegationProtocol: 1,
                delegationRoles: legacy.roles,
                delegatedTasks: legacy.tasks,
                delegationV2,
                ...(delegationGovernanceV1 ? { delegationGovernanceV1 } : {}),
            }));
            const saved = baseSchema.safeParse({ roles: this.metadata?.delegationRoles, tasks: this.metadata?.delegatedTasks });
            if (this.metadata?.delegationProtocol !== 1 || !saved.success || JSON.stringify(saved.data) !== JSON.stringify(legacy)
                || JSON.stringify(this.metadata?.delegationV2) !== JSON.stringify(delegationV2)
                || (delegationGovernanceV1 && JSON.stringify(this.metadata?.delegationGovernanceV1) !== JSON.stringify(delegationGovernanceV1))) {
                throw new Error('Delegation publication was not acknowledged');
            }
            // Learn publication authority only from an acknowledged coordinator
            // RPC, never from arbitrary session metadata received from clients.
            this.publishedDelegation = {
                delegationRoles: legacy.roles,
                delegatedTasks: legacy.tasks,
                delegationV2,
                ...(delegationGovernanceV1 ? { delegationGovernanceV1 } : {}),
            };
            void this.reconcileDelegationHandoffsFromMetadata();
            return { success: true };
        });
        this.rpcHandlerManager.registerHandler('delegation-batch-publish', async (input: unknown) => {
            const schema = z.object({ batches: z.array(DelegationBatchSummarySchema).max(20) }).strict();
            const parsed = schema.parse(input);
            if (parsed.batches.some(batch => batch.parentSessionId !== this.sessionId)) {
                throw new Error('Delegation batch belongs to another parent session');
            }
            const delegationBatchesV1 = { version: 1 as const, batches: parsed.batches };
            await this.updateMetadataAndAwait(metadata => ({ ...metadata, delegationBatchesV1 }));
            if (JSON.stringify(this.metadata?.delegationBatchesV1) !== JSON.stringify(delegationBatchesV1)) {
                throw new Error('Delegation batch publication was not acknowledged');
            }
            this.publishedDelegationBatches = delegationBatchesV1;
            void this.reconcileDelegationHandoffsFromMetadata();
            return { success: true };
        });
        this.rpcHandlerManager.registerHandler('workflow-run-publish', async (input: unknown) => {
            const schema = z.object({ run: WorkflowRunV1Schema }).strict();
            const parsed = schema.parse(input);
            if (parsed.run.sessionId !== this.sessionId) {
                throw new Error('Workflow run belongs to another session');
            }
            const workflowRunV1 = parsed.run;
            await this.updateMetadataAndAwait(metadata => ({ ...metadata, workflowRunV1 }));
            if (JSON.stringify(this.metadata?.workflowRunV1) !== JSON.stringify(workflowRunV1)) {
                throw new Error('Workflow run publication was not acknowledged');
            }
            this.publishedWorkflowRun = workflowRunV1;
            return { success: true };
        });
        registerArtifactHandlers(this.rpcHandlerManager, this.artifactRuntime.getStore, this.metadata.path);
        registerCommonHandlers(this.rpcHandlerManager, this.metadata.path, this.artifactRuntime.supported && artifactIdentity && this.metadata.machineId ? this.artifactRuntime.getStore : undefined);
        const motionHandlers = registerMotionWorkbenchHandlers(this.rpcHandlerManager, this.metadata.path);
        this.motionEditor = registerMotionEditorHandlers(this.rpcHandlerManager, this.metadata.path, {
            onChange: (bindingId, sequence) => this.updateMetadata(metadata => ({ ...metadata,
                motionWorkbenchChanges: [...(metadata.motionWorkbenchChanges ?? []).filter(change => change.bindingId !== bindingId), { bindingId, sequence }].slice(-2),
            })),
        });
        this.rpcHandlerManager.registerHandler('motionWorkbenchContext', input => readMotionProjectContext(motionHandlers, this.motionEditor!, input, () => this.metadata?.motionProjectLinks));
        this.goalBoardController = registerGoalBoardHandlers(this.rpcHandlerManager, this.metadata.path, {
            homeDirectory: this.metadata.homeDir,
            initialFeaturePath: this.metadata.goalBoard?.featurePath,
            onSnapshot: (snapshot) => {
                const sequence = ++this.goalBoardSnapshotSequence;
                this.updateMetadata((metadata) => {
                    if (this.goalBoardClosed || sequence !== this.goalBoardSnapshotSequence ||
                        (metadata.goalBoard && metadata.goalBoard.featurePath !== snapshot.featurePath) ||
                        metadata.goalBoardSnapshot?.revision === snapshot.revision) return metadata;
                    return { ...metadata, goalBoardSnapshot: snapshot };
                });
            },
            prepareAttachment: async (path, kind) => {
                if (kind === 'audio' || kind === 'video') {
                    const uploaded = await this.uploadMediaAttachment(path);
                    return { ...uploaded, encrypted: false };
                }
                // uploadImageAttachment encrypts arbitrary bytes, including documents.
                const uploaded = await this.uploadImageAttachment(path);
                const extension = path.split('.').pop()?.toLowerCase();
                const imageMime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', heic: 'image/heic' };
                return { ref: uploaded.ref, name: uploaded.name, size: uploaded.size,
                    mimeType: kind === 'pdf' ? 'application/pdf' : kind === 'text' ? (extension === 'html' || extension === 'htm' ? 'text/html' : 'text/plain') : imageMime[extension || ''] || 'application/octet-stream',
                    kind: kind === 'pdf' || kind === 'text' ? 'file' as const : 'image' as const, encrypted: true };
            },
            // Launches now go through the machine's durable Task service. The old
            // session RPC must not provide a second, non-idempotent execution path.
        });

        //
        // Create socket
        //

        this.socket = io(configuration.serverUrl, {
            auth: {
                token: this.token,
                clientType: 'session-scoped' as const,
                sessionId: this.sessionId,
                happyClient: `cli-coding-session/${configuration.currentCliVersion}`
            },
            path: '/v1/updates',
            reconnection: false,
            transports: ['websocket'],
            withCredentials: true,
            autoConnect: false
        });

        //
        // Handlers
        //

        this.socket.on('connect', () => {
            if (this.isClosing) {
                this.socket.close();
                return;
            }
            logger.debug('Socket connected successfully');
            this.startupLifecycle?.socketReady(this.sessionId, this.metadata?.machineId);
            this.stopSmartReconnect();
            this.rpcHandlerManager.onSocketConnect(this.socket);
            this.requestDelegationMetadataRepair();
            void this.scheduledRunTracker.flush();
            this.receiveSync.invalidate();
            this.emit('connected');
        })

        // Set up global RPC request handler
        this.socket.on('rpc-request', async (data: { method: string, params: string }, callback: (response: string | Uint8Array) => void) => {
            callback(await this.rpcHandlerManager.handleRequest(data));
        })

        this.socket.on('disconnect', (reason) => {
            logger.debug(`[API] Socket disconnected: ${reason}`);
            this.rpcHandlerManager.onSocketDisconnect();
            this.startSmartReconnect();
        })

        this.socket.on('connect_error', () => {
            logger.debug('[API] Socket connection error', { errorCode: 'session-socket-connect-error' });
            this.rpcHandlerManager.onSocketDisconnect();
            this.startSmartReconnect();
        })

        // Server events
        this.socket.on('update', (data: Update) => {
            try {
                logger.debugLargeJson('[SOCKET] [UPDATE] Received update:', data);

                if (!data.body) {
                    logger.debug('[SOCKET] [UPDATE] [ERROR] No body in update!');
                    return;
                }

                if (data.body.t === 'new-message') {
                    const messageSeq = data.body.message?.seq;
                    if (this.lastSeq === 0) {
                        this.receiveSync.invalidate();
                        return;
                    }
                    if (typeof messageSeq !== 'number' || messageSeq !== this.lastSeq + 1 || data.body.message.content.t !== 'encrypted') {
                        this.receiveSync.invalidate();
                        return;
                    }
                    const body = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(data.body.message.content.c));
                    logger.debugLargeJson('[SOCKET] [UPDATE] Received update:', body)
                    this.lastSeq = messageSeq;
                    this.routeIncomingMessage(body, data.body.message.localId, messageSeq);
                } else if (data.body.t === 'update-session') {
                    if (data.body.metadata && this.acceptMetadata(data.body.metadata.version, data.body.metadata.value)) {
                        this.requestDelegationMetadataRepair();
                        // Check if session was archived from web/mobile
                        const meta = this.metadata as any;
                        if (meta?.lifecycleState === 'archiveRequested' || meta?.lifecycleState === 'archived') {
                            if (this.ignoreArchiveSignal) {
                                logger.debug(`[SOCKET] Session archived (${meta.lifecycleState}) but suppressed for reconnect`);
                                this.ignoreArchiveSignal = false;
                            } else {
                                logger.debug(`[SOCKET] Session archived (${meta.lifecycleState}), exiting...`);
                                this.emit('archived');
                            }
                        }
                    }
                    if (data.body.agentState && data.body.agentState.version > this.agentStateVersion) {
                        this.agentState = data.body.agentState.value ? decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(data.body.agentState.value)) : null;
                        this.agentStateVersion = data.body.agentState.version;
                        this.observeLegacyUpgradeBoundary(this.agentState);
                    }
                } else if (data.body.t === 'update-machine') {
                    // Session clients shouldn't receive machine updates - log warning
                    logger.debug(`[SOCKET] WARNING: Session client received unexpected machine update - ignoring`);
                } else {
                    // If not a user message, it might be a permission response or other message type
                    this.emit('message', data.body);
                }
            } catch {
                logger.debug('[SOCKET] [UPDATE] [ERROR] Error handling update', { errorCode: 'session-update-handler-error' });
            }
        });

        // DEATH
        this.socket.on('error', () => {
            logger.debug('[API] Socket error', { errorCode: 'session-socket-error' });
        });

        //
        // Connect (after short delay to give a time to add handlers)
        //

        this.socket.connect();
    }

    processorStarting(): boolean {
        return this.startupLifecycle?.processorStarting(this.sessionId, this.metadata?.machineId) ?? false;
    }

    processorReady(): boolean {
        return this.startupLifecycle?.processorReady(this.sessionId, this.metadata?.machineId) ?? false;
    }

    reportDelegationReady(): void {
        this.delegationReporter?.ready();
    }

    canRetireDelegation(input: { localId: string; expectedTurnId?: string }): boolean {
        return this.delegationReporter?.canRetire(input) ?? false;
    }

    beginDelegationRetirement(): void {
        this.delegationRetiring = true;
    }

    // Supplying both handlers installs them atomically before startup messages
    // replay, preserving file/text order and therefore attachment ownership.
    onUserMessage(callback: (data: UserMessage) => void, onFileEvent?: (data: FileEventMessage) => void) {
        this.pendingMessageCallback = (message, isReplay) => {
            if (this.delegationRetiring) return;
            if (this.delegationReadOnlyLocked && !message.meta?.delegation) {
                logger.debug(`[apiSession] Dropped non-delegated user message on locked read-only worker ${this.sessionId}`);
                return;
            }
            if (message.meta?.delegation) {
                if (message.meta.expectedPortableContext) {
                    const active = this.portableContextStore.getPublishedDescriptor();
                    if (
                        !this.portableContextEnabled
                        || !active
                        || active.id !== message.meta.expectedPortableContext.snapshotId
                        || active.sha256 !== message.meta.expectedPortableContext.sha256
                    ) {
                        return;
                    }
                }
                if (!message.localId || !this.delegationReporter || this.acceptedDelegationInputs.has(message.localId)
                    || !this.delegationReporter.acceptMessage(message)) return;
                // Relay sequence deduplication and stable server localIds are
                // additional fences; a bound input itself is enqueued once.
                this.acceptedDelegationInputs.add(message.localId);
            }
            if (message.meta?.scheduledRun && message.localId) {
                if (this.scheduledRunTracker.hasMessage(message.localId)) return;
                this.scheduledRunTracker.acceptMessage(message);
                const taskId = typeof (message.meta.scheduledRun as { taskId?: unknown }).taskId === 'string'
                    ? (message.meta.scheduledRun as { taskId: string }).taskId
                    : undefined;
                // Allow queuing behind an active user turn in a bound conversation, while avoiding
                // stacking multiple unstarted occurrences of the exact same scheduled task.
                if (taskId && this.scheduledRunTracker.hasQueuedTask(taskId, message.localId)) {
                    this.scheduledRunTracker.rejectMessage(message.localId); return;
                }
            }
            if (message.meta?.sessionMail) {
                this.hasSeenSessionMail = true;
            } else if (
                !isReplay
                && !message.meta?.delegation
                && !message.meta?.scheduledRun
                && message.meta?.sentFrom !== 'paws-delegation'
                && message.meta?.sentFrom !== 'paws-session-mail'
                && (
                    this.hasSeenSessionMail
                    || this.delegatedBinding
                    || this.metadata?.parentSessionId
                    || process.env.HAPPY_LINKED_CHILD_SESSION === '1'
                    || Boolean(this.metadata?.delegatedTasks?.length)
                    || Boolean(this.metadata?.delegationV2?.tasks?.length)
                )
            ) {
                // Live human input resets automatic mail hop counters and extends child idle sleep windows.
                void notifyDaemonSessionMailActivity({ sessionId: this.sessionId, source: 'human', occurredAt: Date.now() });
            }
            if (message.localId) this.pendingUserInputIds.add(message.localId);
            callback(message);
        };
        if (onFileEvent) this.pendingFileEventCallback = onFileEvent;
        this.flushPendingInputMessages();
    }

    onFileEvent(callback: (data: FileEventMessage) => void) {
        this.pendingFileEventCallback = callback;
        this.flushPendingInputMessages();
    }

    /** Release inputs deliberately removed by a local queue operation. */
    acknowledgeCancelledUserInput(localId: string) {
        // The delegation coordinator owns the durable cancelled receipt after
        // the worker confirms exact queue removal. Do not emit a failed report.
        this.pendingUserInputIds.delete(localId);
        this.delegationReporter?.acknowledgeQueuedCancellation(localId);
    }

    hasPendingUserInputs(): boolean {
        return this.pendingUserInputIds.size > 0 || this.pendingInputMessages.length > 0;
    }

    isHandlingScheduledRun(): boolean {
        return this.scheduledTurnDispatchCount > 0 || this.scheduledRunTracker.isActiveScheduledTurn();
    }

    beginScheduledTurnDispatch(): () => void {
        this.scheduledTurnDispatchCount++;
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this.scheduledTurnDispatchCount = Math.max(0, this.scheduledTurnDispatchCount - 1);
        };
    }

    getScheduledTaskControlProof(): string {
        return scheduledTaskControlProof(this.token);
    }

    setDaemonControlSecret(secret: string | undefined): void {
        if (typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret)) {
            this.daemonControlSecret = secret;
        }
    }

    getDelegationBatchControlProof(sessionId: string = this.sessionId): string | undefined {
        return delegationBatchControlProof({
            token: this.token,
            sessionId,
            encryptionVariant: this.encryptionVariant,
            sessionEncryptionKey: this.encryptionKey,
            controlSecret: this.daemonControlSecret ?? undefined,
        });
    }

    getPrWatchControlProof(sessionId: string = this.sessionId): string | undefined {
        return prWatchSessionControlProof({
            token: this.token,
            sessionId,
            encryptionVariant: this.encryptionVariant,
            sessionEncryptionKey: this.encryptionKey,
            controlSecret: this.daemonControlSecret ?? undefined,
        });
    }

    getWorkflowControlProof(sessionId: string = this.sessionId): string | undefined {
        return workflowSessionControlProof({
            token: this.token,
            sessionId,
            encryptionVariant: this.encryptionVariant,
            sessionEncryptionKey: this.encryptionKey,
            controlSecret: this.daemonControlSecret ?? undefined,
        });
    }

    discardUserInputs(localIds: readonly string[]) {
        for (const localId of localIds) {
            this.pendingUserInputIds.delete(localId);
            this.delegationReporter?.rejectMessage(localId);
            this.scheduledRunTracker.rejectMessage(localId);
        }
    }

    private flushPendingInputMessages() {
        const pending = this.pendingInputMessages;
        this.pendingInputMessages = [];
        for (const item of pending) {
            if (item.type === 'user' && this.pendingMessageCallback) this.pendingMessageCallback(item.message, item.isReplay);
            else if (item.type === 'file' && this.pendingFileEventCallback) this.pendingFileEventCallback(item.message);
            else this.pendingInputMessages.push(item);
        }
    }

    /**
     * Derive (and cache) the blob decryption key for this session.
     * Legacy sessions use deriveKey(masterSecret, 'Happy Blobs', ['master']).
     * DataKey sessions use deriveKey(dataKey, 'Happy Blobs', ['session']).
     */
    async getBlobKey(): Promise<Uint8Array> {
        if (!this.blobKey) {
            const path = this.encryptionVariant === 'dataKey' ? ['session'] : ['master'];
            this.blobKey = await deriveKey(this.encryptionKey, 'Happy Blobs', path);
        }
        return this.blobKey;
    }

    /**
     * Download an encrypted attachment blob via the request-download flow:
     * POST /request-download → { downloadUrl } → GET downloadUrl. Local mode
     * downloadUrl points back at our server (Bearer required); S3 mode is a
     * presigned URL that does not accept extra headers.
     */
    async downloadAttachment(ref: string): Promise<Uint8Array> {
        const response = await this.openAttachmentDownload(ref, 60000);
        const buffer = await response.arrayBuffer();
        return new Uint8Array(buffer);
    }

    /**
     * Resolve a ref to a fetched, ok Response ready to read/stream.
     *
     * POST /request-download → { downloadUrl }, then GET it. Local-storage
     * downloadUrls point back at our own happy server and need the Bearer
     * token; presigned S3 URLs carry auth in the query string and reject extra
     * headers, so only those go out unauthenticated. The serverUrl may be a
     * loopback address while the server builds the URL from its PUBLIC_URL
     * host, so an exact prefix match misses — detect presigned S3 by the
     * X-Amz-* / Signature query params instead.
     */
    private async openAttachmentDownload(ref: string, timeoutMs: number): Promise<Response> {
        return openAttachmentDownload({ serverUrl: configuration.serverUrl, sessionId: this.sessionId,
            token: this.token, ref, timeoutMs });
    }

    /**
     * Stream a plaintext (unencrypted) attachment straight to disk without ever
     * holding the whole file in memory. Used for the audio/video lane, where a
     * blob can be up to 500MB — an arrayBuffer() there would OOM the daemon,
     * especially with several sessions downloading concurrently. On any failure
     * the half-written file is removed so callers never see a truncated file.
     */
    async streamAttachmentToDisk(ref: string, destPath: string): Promise<void> {
        // Longer timeout than the buffered path: 500MB over a slow link needs more headroom.
        const response = await this.openAttachmentDownload(ref, 15 * 60 * 1000);
        await streamResponseBodyToFile(response, destPath);
    }

    /**
     * Download and decrypt an attachment blob.
     * Returns the decrypted binary data or null if decryption fails.
     */
    async downloadAndDecryptAttachment(ref: string): Promise<Uint8Array | null> {
        const encrypted = await this.downloadAttachment(ref);
        const key = await this.getBlobKey();
        const decrypted = decryptBlob(encrypted, key);
        return decrypted;
    }

    /**
     * Encrypt + upload a local image file via the attachment channel, returning the
     * server ref. Reuses getBlobKey() so the app can decrypt with the same session
     * blob key. Throws on read/encrypt/upload failure.
     */
    async uploadImageAttachment(filePath: string): Promise<{ ref: string; name: string; size: number; dims: { width: number; height: number } | null; motionPhoto: MotionPhotoVideo | null }> {
        const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
        const info = await stat(filePath);
        if (!info.isFile()) throw new Error(`Not a regular file: ${filePath}`);
        if (info.size > MAX_ATTACHMENT_BYTES) throw new Error(`Image too large: ${info.size} bytes (max ${MAX_ATTACHMENT_BYTES})`);
        const raw = new Uint8Array(await readFile(filePath));
        if (raw.length > MAX_ATTACHMENT_BYTES) {
            throw new Error(`Image too large: ${raw.length} bytes (max ${MAX_ATTACHMENT_BYTES})`);
        }
        const dims = readImageSize(raw);
        const name = basename(filePath);
        const key = await this.getBlobKey();
        const encrypted = encryptBlob(raw, key);
        const descriptor = await requestAttachmentUpload(
            configuration.serverUrl,
            this.token,
            this.sessionId,
            name,
            encrypted.length,
        );
        await uploadEncryptedBlob(descriptor, encrypted, this.token);
        return { ref: descriptor.ref, name, size: raw.length, dims, motionPhoto: detectHonorMotionPhoto(raw) };
    }

    /** Stream a locally generated media artifact through the plaintext lane. */
    async uploadMediaAttachment(filePath: string, requestedMimeType?: string): Promise<{
        ref: string;
        name: string;
        size: number;
        kind: 'audio' | 'video';
        mimeType: string;
    }> {
        const media = resolveMediaArtifact(filePath, requestedMimeType);
        const info = await stat(filePath);
        if (!info.isFile()) throw new Error(`Not a regular file: ${filePath}`);
        const maxBytes = 500 * 1024 * 1024;
        if (info.size > maxBytes) {
            throw new Error(`Media file too large: ${info.size} bytes (max ${maxBytes})`);
        }

        const name = basename(filePath);
        const descriptor = await requestAttachmentUpload(
            configuration.serverUrl,
            this.token,
            this.sessionId,
            name,
            info.size,
            media.kind,
        );
        await uploadMediaFile(descriptor, filePath, info.size, media.mimeType, this.token);
        return { ref: descriptor.ref, name, size: info.size, ...media };
    }

    /**
     * Emit a file event so the app renders the uploaded attachment inline (FileView).
     * When dims are provided we include an image{} block carrying the real width/height
     * so the app renders at the true aspect ratio. The wire schema requires
     * image.thumbhash; we don't compute a real one, so we pass thumbhash:'' — the app's
     * FileView treats a falsy thumbhash as "no placeholder" but still uses width/height.
     * When dims is null/undefined (non-image or unparseable) we omit image{} and the app
     * falls back to a 4:3 inline render. Use role 'user' to match the proven path.
     */
    sendFileEvent(ref: string, name: string, size: number, dims?: { width: number; height: number } | null, options?: {
        source?: 'user' | 'generated' | 'browser_step';
        kind?: 'audio' | 'video';
        mimeType?: string;
        encrypted?: boolean;
        prompt?: string;
        batchId?: string;
        localPath?: string;
        motionPhoto?: MotionPhotoVideo;
        browserStep?: { label: string; runId?: string; skillName?: 'ego-browser' | 'ego-ops' };
    }): void {
        const metadata = {
            ...(options?.source ? { source: options.source } : {}),
            ...(options?.kind ? { kind: options.kind } : {}),
            ...(options?.mimeType ? { mimeType: options.mimeType } : {}),
            ...(options?.encrypted !== undefined ? { encrypted: options.encrypted } : {}),
            ...(options?.prompt ? { prompt: options.prompt } : {}),
            ...(options?.batchId ? { batchId: options.batchId } : {}),
            ...(options?.localPath ? { localPath: options.localPath } : {}),
            ...(options?.motionPhoto ? { motionPhoto: options.motionPhoto } : {}),
            ...(options?.browserStep ? { browserStep: options.browserStep } : {}),
        };
        const ev = dims
            ? { t: 'file' as const, ref, name, size, ...metadata, image: { width: dims.width, height: dims.height, thumbhash: '' } }
            : { t: 'file' as const, ref, name, size, ...metadata };
        this.sendSessionProtocolMessage(createEnvelope('user', ev));
    }

    /**
     * Track an attachment download whose promise resolves to the decoded blob
     * (or null on failure). The download stays in the current batch until the
     * next drainAttachmentsForUserMessage call swaps the bucket out — file
     * events that arrive after the swap go into a fresh bucket bound to the
     * next user-text message.
     */
    trackAttachmentDownload(promise: Promise<PendingAttachment | null>): void {
        this.pendingDownloads.push(promise);
    }

    /**
     * Atomically claim every download started before this call, wait for them
     * to resolve, and return the successful ones. The swap-then-await order
     * guarantees that a late-arriving file event cannot leak into this batch.
     */
    async drainAttachmentsForUserMessage(): Promise<PendingAttachment[]> {
        const downloads = this.pendingDownloads;
        this.pendingDownloads = [];
        if (downloads.length === 0) return [];
        const results = await Promise.all(downloads);
        return results.filter((x): x is PendingAttachment => x !== null);
    }

    private authHeaders() {
        return {
            'Authorization': `Bearer ${this.token}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`
        };
    }

    private routeIncomingMessage(message: unknown, localId?: string | null, seq?: number) {
        const userResult = UserMessageSchema.safeParse(message);
        if (userResult.success) {
            // Never trust a localId supplied inside encrypted user content.
            userResult.data.localId = localId ?? undefined;
            if (localId && seq !== undefined) this.receivedUserSequences.set(localId, seq);
            const sessionMail = userResult.data.meta?.sessionMail;
            if (sessionMail && sessionMail.kind !== 'task_done' && typeof sessionMail.mailId === 'string') {
                this.nonTaskDoneSessionMailIds.add(sessionMail.mailId);
                if (this.nonTaskDoneSessionMailIds.size > 2000) {
                    const oldest = this.nonTaskDoneSessionMailIds.values().next().value;
                    if (oldest !== undefined) this.nonTaskDoneSessionMailIds.delete(oldest);
                }
            }
            const isReplay = typeof seq === 'number' && seq <= this.initialMessageSeq;
            if (this.pendingMessageCallback) {
                this.pendingMessageCallback(userResult.data, isReplay);
            } else {
                this.pendingInputMessages.push({ type: 'user', message: userResult.data, isReplay });
            }
            return;
        }

        // Check for file events (image attachments from app)
        const fileResult = FileEventMessageSchema.safeParse(message);
        if (fileResult.success) {
            logger.debug(`[API] Received file event: ${fileResult.data.content.data.ev.name} (ref: ${fileResult.data.content.data.ev.ref})`);
            if (this.pendingFileEventCallback) {
                this.pendingFileEventCallback(fileResult.data);
            } else {
                this.pendingInputMessages.push({ type: 'file', message: fileResult.data });
            }
            return;
        }

        this.emit('message', message);
    }

    private async fetchMessages() {
        let afterSeq = this.lastSeq;
        while (true) {
            const response = await axios.get<V3GetSessionMessagesResponse>(
                `${configuration.serverUrl}/v3/sessions/${encodeURIComponent(this.sessionId)}/messages`,
                {
                    params: {
                        after_seq: afterSeq,
                        limit: 100
                    },
                    headers: this.authHeaders(),
                    timeout: 60000
                }
            );

            const messages = Array.isArray(response.data.messages) ? response.data.messages : [];
            let maxSeq = afterSeq;

            for (const message of messages) {
                if (message.seq > maxSeq) {
                    maxSeq = message.seq;
                }

                // A live Socket.IO event can arrive while this HTTP request
                // is in flight. Its already-routed input must not run twice.
                if (message.seq <= this.lastSeq) continue;

                if (message.content?.t !== 'encrypted') {
                    continue;
                }

                try {
                    const body = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(message.content.c));
                    this.lastSeq = Math.max(this.lastSeq, message.seq);
                    this.routeIncomingMessage(body, message.localId, message.seq);
                } catch (error) {
                    logger.debug('[API] Failed to decrypt fetched message', {
                        sessionId: this.sessionId,
                        seq: message.seq,
                        error
                    });
                }
            }

            this.lastSeq = Math.max(this.lastSeq, maxSeq);
            const hasMore = !!response.data.hasMore;
            if (hasMore && maxSeq === afterSeq) {
                logger.debug('[API] fetchMessages pagination stalled, stopping to avoid infinite loop', {
                    sessionId: this.sessionId,
                    afterSeq
                });
                break;
            }
            afterSeq = maxSeq;
            if (!hasMore) {
                break;
            }
        }
    }

    private static readonly MAX_OUTBOX_BATCH_SIZE = 50;
    private static readonly MAX_HISTORY_BATCH_SIZE = 100;

    private async flushOutbox() {
        await this.outboxLock.inLock(async () => {
            // Server seq follows persistence order. Keep turn-start, text/tools,
            // and turn-end in producer order even when a reconnect built a backlog.
            while (this.pendingOutbox.length > 0) {
                const batchSize = Math.min(this.pendingOutbox.length, ApiSessionClient.MAX_OUTBOX_BATCH_SIZE);
                const pending = this.pendingOutbox.slice(0, batchSize);
                const batch: Array<{ content: string; localId: string }> = [];
                for (const message of pending) batch.push(await this.prepareOutboxMessage(message));

                await this.postOutboxBatch(batch);

                // Do not advance the receive cursor from POST acknowledgements.
                // Outbound agent messages can receive higher seq values while an
                // app-sent user message with a lower seq is still in flight on the
                // socket. Advancing here would make the next catch-up fetch start
                // after that queued user message, so Codex would never read it.
                this.pendingOutbox.splice(0, batch.length);
            }
        });
    }

    private async postOutboxBatch(batch: Array<{ content: string; localId: string }>): Promise<void> {
        await axios.post<V3PostSessionMessagesResponse>(
            `${configuration.serverUrl}/v3/sessions/${encodeURIComponent(this.sessionId)}/messages`,
            { messages: batch },
            {
                headers: this.authHeaders(),
                timeout: 60000
            }
        );
    }

    private encodeOutboxMessage(content: unknown, localId: string): { content: string; localId: string } {
        return {
            content: encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, content)),
            localId,
        };
    }

    private async prepareOutboxMessage(message: PendingOutboxMessage): Promise<{ content: string; localId: string }> {
        // Preparation and delivery share the outbox lock. A slow attachment may
        // delay later messages, but those messages must never overtake its result.
        // Retain the exact encrypted message on POST failure, avoiding duplicate
        // uploads and preserving idempotent retry bytes.
        if (!message.encoded) {
            message.encoded = this.encodeOutboxMessage(await this.prepareToolPayload(message.value), message.localId);
            message.value = undefined;
        }
        return message.encoded;
    }

    private enqueueMessage(content: unknown, invalidate: boolean = true, localId: string = randomUUID()) {
        // Match encryption's JSON snapshot semantics: providers may mutate their
        // event objects after returning from this synchronous send method.
        this.pendingOutbox.push({ value: JSON.parse(JSON.stringify(content)), localId });
        if (invalidate) {
            this.sendSync.invalidate();
        }
    }

    async withArtifactTurn<T extends { aborted: boolean }>(prompt: string, run: () => Promise<T>, writerPids?: number[]): Promise<T> {
        if (!this.artifactRuntime.supported) return run();
        const store = await this.artifactRuntime.getStore();
        const runId = randomUUID(); this.artifactRunId = runId;
        try { return await runArtifactTurn(store, { directory: this.metadata!.path, sessionId: this.sessionId, prompt, writerPids, runId }, run); }
        finally { this.artifactRunId = undefined; }
    }

    async trackArtifactWriter(pid: number | undefined): Promise<void> {
        if (this.artifactRunId && pid) await (await this.artifactRuntime.getStore()).trackWriterProcess(this.artifactRunId, pid);
    }

    async assertUnmanagedArtifactRunner(): Promise<void> {
        await (await this.artifactRuntime.getStore()).assertUnmanagedRunner(this.metadata!.path);
    }

    /** Link each accepted native input batch to the next durable Claude turn. */
    acceptClaudeInput(localIds: string[]): void {
        (this.claudeSessionProtocolState.acceptedLocalIds ??= []).push(localIds);
    }

    sendClaudeSessionMessage(body: RawJSONLines) {
        const mapped = mapClaudeLogMessageToSessionEnvelopes(body, this.claudeSessionProtocolState);
        this.claudeSessionProtocolState.currentTurnId = mapped.currentTurnId;
        for (const envelope of mapped.envelopes) {
            this.sendSessionProtocolMessage(envelope);
        }
        // Track usage from assistant messages
        if (body.type === 'assistant' && body.message?.usage) {
            try {
                this.sendUsageData(body.message.usage, body.message.model);
            } catch (error) {
                logger.debug('[SOCKET] Failed to send usage data:', error);
            }
        }

        // Update metadata with summary if this is a summary message
        if (body.type === 'summary' && 'summary' in body && 'leafUuid' in body) {
            this.updateMetadata((metadata) => ({
                ...metadata,
                summary: {
                    text: body.summary,
                    updatedAt: Date.now()
                }
            }));
        }
    }

    closeClaudeSessionTurn(status: SessionTurnEndStatus = 'completed') {
        const mapped = closeClaudeTurnWithStatus(this.claudeSessionProtocolState, status);
        this.claudeSessionProtocolState.currentTurnId = mapped.currentTurnId;
        for (const envelope of mapped.envelopes) {
            this.sendSessionProtocolMessage(envelope);
        }
    }

    /** Best-effort encrypted preview; never enqueue or replay across disconnects. */
    sendSessionTextDelta(event: SessionTextDelta): void {
        if (!this.socket.connected || !SessionTextDeltaSchema.safeParse(event).success) return;
        const ciphertext = encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, event));
        if (ciphertext.length > SESSION_STREAM_MAX_CIPHERTEXT_LENGTH) return;
        this.socket.volatile.emit('session-stream', { sid: this.sessionId, content: { t: 'encrypted', c: ciphertext } });
    }

    sendCodexMessage(body: any) {
        let content = {
            role: 'agent',
            content: {
                type: 'codex',
                data: body  // This wraps the entire Claude message
            },
            meta: {
                sentFrom: 'cli'
            }
        };
        this.enqueueMessage(content);
    }

    private enqueueSessionProtocolEnvelope(envelope: SessionEnvelope, invalidate: boolean = true) {
        const content = this.createSessionProtocolContent(envelope);

        // Envelope IDs are stable across thread/read replays. Reuse them as the
        // server idempotency key so a crash between message delivery and cursor
        // persistence cannot create duplicate history on reconnect.
        this.enqueueMessage(content, invalidate, `session-envelope:${envelope.id}`);
    }

    private createSessionProtocolContent(envelope: SessionEnvelope) {
        return {
            role: 'session',
            content: envelope,
            meta: {
                sentFrom: 'cli'
            }
        };
    }

    private observeSessionProtocolEnvelope(envelope: SessionEnvelope) {
        this.delegationReporter?.observe(envelope);
        this.scheduledRunTracker.observe(envelope);
        if (!envelope.subagent && envelope.role !== 'user') {
            if (envelope.ev.t === 'turn-start') {
                this.activeRootTurnId = envelope.turn;
                this.activeRootTurnStartedAt = envelope.time;
                this.activeRootLocalIds = envelope.ev.localIds ?? [];
                for (const localId of envelope.ev.localIds ?? []) this.pendingUserInputIds.delete(localId);
                this.hasObservedRootTurnLifecycle = true;
                this.persistTurnStatus('running', envelope.time, envelope.turn);
            } else if (envelope.ev.t === 'turn-end') {
                const matchedActive = this.activeRootTurnId === envelope.turn;
                const inputs = matchedActive ? this.activeRootLocalIds : undefined;
                const startedAt = matchedActive ? this.activeRootTurnStartedAt : undefined;
                if (matchedActive) {
                    this.activeRootTurnId = undefined;
                    this.activeRootTurnStartedAt = undefined;
                    this.activeRootLocalIds = [];
                }
                this.hasObservedRootTurnLifecycle = true;
                this.persistTurnStatus(envelope.ev.status, envelope.time, envelope.turn, inputs, startedAt);
            }
        }
    }

    private persistFinalSessionProtocolHistoryStatus(envelopes: readonly SessionEnvelope[]): Promise<void> {
        for (const envelope of envelopes) this.scheduledRunTracker.observe(envelope);
        for (let index = envelopes.length - 1; index >= 0; index -= 1) {
            const envelope = envelopes[index];
            if (envelope.subagent || envelope.role === 'user') continue;

            if (envelope.ev.t === 'turn-start') {
                this.hasObservedRootTurnLifecycle = true;
                return this.persistTurnStatus('running', envelope.time, envelope.turn);
            }
            if (envelope.ev.t === 'turn-end') {
                this.hasObservedRootTurnLifecycle = true;
                return this.persistTurnStatus(envelope.ev.status, envelope.time, envelope.turn);
            }
        }

        return Promise.resolve();
    }

    sendSessionProtocolMessage(envelope: SessionEnvelope) {
        this.observeSessionProtocolEnvelope(envelope);

        if (envelope.role !== 'user') {
            this.enqueueSessionProtocolEnvelope(envelope);
            return;
        }

        if (envelope.ev.t !== 'text') {
            this.enqueueSessionProtocolEnvelope(envelope);
            return;
        }

        this.enqueueSessionProtocolEnvelope(envelope);
    }

    reportInteractivePreview(preview: InteractivePreviewEvent): void {
        this.sendSessionProtocolMessage(createEnvelope('agent', { t: 'interactive-preview', preview }));
    }

    async uploadHtmlRenderAttachment(bytes: Uint8Array, fileName: string): Promise<{ ref: string; size: number }> {
        const key = await this.getBlobKey();
        const encrypted = encryptBlob(bytes, key);
        const descriptor = await requestAttachmentUpload(
            configuration.serverUrl,
            this.token,
            this.sessionId,
            fileName,
            encrypted.length,
        );
        await uploadEncryptedBlob(descriptor, encrypted, this.token);
        return { ref: descriptor.ref, size: bytes.byteLength };
    }

    reportHtmlRender(htmlRender: HtmlRenderEvent): void {
        this.sendSessionProtocolMessage(createEnvelope('agent', { t: 'html-render', htmlRender }));
    }

    async publishInteractivePreview(workspace: ResolvedPreviewWorkspace) {
        const preview = await publishPreviewWorkspace({
            serverUrl: configuration.serverUrl,
            token: this.token,
            sessionId: this.sessionId,
            workspace,
        });
        this.reportInteractivePreview(preview);
        return preview;
    }

    /**
     * Persist a reconstructed transcript in chronological order using larger
     * history batches. Server seq is also the pagination cursor, so replay and
     * live delivery both preserve producer order.
     */
    async sendSessionProtocolHistoryAndAwait(envelopes: readonly SessionEnvelope[], timeoutMs = 60_000): Promise<void> {
        if (envelopes.length === 0) {
            return;
        }
        // History producers also retain their native objects after this method
        // yields. Capture both array membership and nested event data before
        // waiting for the shared lock or any attachment upload.
        const snapshot = JSON.parse(JSON.stringify(envelopes)) as SessionEnvelope[];

        let timeout: NodeJS.Timeout | undefined;
        try {
            await Promise.race([
                this.outboxLock.inLock(async () => {
                    for (let offset = 0; offset < snapshot.length; offset += ApiSessionClient.MAX_HISTORY_BATCH_SIZE) {
                        const batch: Array<{ content: string; localId: string }> = [];
                        for (const envelope of snapshot.slice(offset, offset + ApiSessionClient.MAX_HISTORY_BATCH_SIZE)) {
                            batch.push(await this.prepareOutboxMessage({
                                value: this.createSessionProtocolContent(envelope),
                                localId: `session-envelope:${envelope.id}`,
                            }));
                        }
                        await this.postOutboxBatch(batch);
                    }

                    // Do not publish a terminal lifecycle state while the
                    // transcript is only partially acknowledged. A failed
                    // replay keeps its durable marker and retries on reconnect.
                    await this.persistFinalSessionProtocolHistoryStatus(snapshot);
                }),
                new Promise<never>((_, reject) => {
                    timeout = setTimeout(() => {
                        reject(new Error(`Timed out waiting for session history replay after ${timeoutMs}ms`));
                    }, timeoutMs);
                }),
            ]);
        } finally {
            if (timeout) clearTimeout(timeout);
        }
    }

    /**
     * Send a generic agent message to the session using ACP (Agent Communication Protocol) format.
     * Works for any agent type (Gemini, Codex, Claude, etc.) - CLI normalizes to unified ACP format.
     * 
     * @param provider - The agent provider sending the message (e.g., 'gemini', 'codex', 'claude')
     * @param body - The message payload (type: 'message' | 'reasoning' | 'tool-call' | 'tool-result')
     */
    sendAgentMessage(provider: 'gemini' | 'codex' | 'claude' | 'opencode' | 'antigravity' | 'openclaw', body: ACPMessageData) {
        if (body.type === 'task_started') {
            this.hasObservedRootTurnLifecycle = true;
            this.persistTurnStatus('running', Date.now(), body.id);
        } else if (body.type === 'task_complete') {
            this.hasObservedRootTurnLifecycle = true;
            this.persistTurnStatus('completed', Date.now(), body.id);
        } else if (body.type === 'turn_aborted') {
            this.hasObservedRootTurnLifecycle = true;
            this.persistTurnStatus(body.status ?? 'cancelled', Date.now(), body.id);
        }

        let content = {
            role: 'agent',
            content: {
                type: 'acp',
                provider,
                data: body
            },
            meta: {
                sentFrom: 'cli'
            }
        };

        logger.debug(`[SOCKET] Sending ACP message from ${provider}:`, { type: body.type, hasMessage: 'message' in body });

        this.enqueueMessage(content);
    }

    sendSessionEvent(event: {
        type: 'switch', mode: 'local' | 'remote'
    } | {
        type: 'message', message: string
    } | {
        type: 'permission-mode-changed', mode: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan'
    } | {
        type: 'ready'
    }, id?: string) {
        if (event.type === 'ready' && !this.hasObservedRootTurnLifecycle) {
            this.updateAgentState(clearStaleRunningTurnStatus);
        }
        let content = {
            role: 'agent',
            content: {
                id: id ?? randomUUID(),
                type: 'event',
                data: event
            }
        };
        this.enqueueMessage(content);
    }

    private observeLegacyUpgradeBoundary(state: AgentState | null | undefined): void {
        if (this.hasCommittedAgentState || !state) return;
        if (state.delegationHandoffsVersion === 2 || state.delegationBatchHandoffs !== undefined) {
            this.legacyUpgradeBoundaryAt = undefined;
            return;
        }
        if (state.turnStatus?.status === 'completed') {
            this.legacyUpgradeBoundaryAt = Math.max(this.legacyUpgradeBoundaryAt ?? 0, state.turnStatus.updatedAt);
        }
    }

    private filterDelegationMailInputs(rootInputs: readonly string[]): string[] {
        if (!this.nonTaskDoneSessionMailIds.size) return [...rootInputs];
        const filtered: string[] = [];
        for (const id of rootInputs) {
            if (id.startsWith('session-mail:')) {
                const mailId = id.slice('session-mail:'.length).trim();
                if (this.nonTaskDoneSessionMailIds.delete(mailId)) continue;
            }
            filtered.push(id);
        }
        return filtered;
    }

    private persistTurnStatus(
        status: 'running' | 'completed' | 'failed' | 'cancelled',
        updatedAt: number,
        turnId?: string,
        rootInputs?: readonly string[],
        rootStartedAt?: number,
    ): Promise<void> {
        const filteredInputs = rootInputs ? this.filterDelegationMailInputs(rootInputs) : undefined;
        return this.updateAgentState(currentState => {
            const next = applyPersistedTurnStatus(currentState, {
                status, updatedAt, ...(turnId ? { turnId } : {}),
            });
            if (next === currentState || !filteredInputs) return next;
            const tasks = readDelegationTasksList(
                this.metadata?.delegationV2?.tasks ?? this.metadata?.delegatedTasks ?? this.publishedDelegation?.delegationV2?.tasks,
            );
            const batches = parseDelegationBatchesSnapshot(
                this.metadata?.delegationBatchesV1 ?? this.publishedDelegationBatches,
            );
            const start = currentState.turnStatus;
            const startedAt = rootStartedAt ?? (start?.status === 'running' && start.turnId === turnId ? start.updatedAt : updatedAt);
            return recordDelegationHandoffs(next, this.sessionId, tasks, startedAt, filteredInputs, batches, {
                legacyUpgradeBoundaryAt: this.legacyUpgradeBoundaryAt,
            });
        });
    }

    private reconcileDelegationHandoffsFromMetadata(): Promise<void> {
        return this.updateAgentState(currentState => {
            const tasks = readDelegationTasksList(
                this.metadata?.delegationV2?.tasks ?? this.metadata?.delegatedTasks ?? this.publishedDelegation?.delegationV2?.tasks,
            );
            const batches = parseDelegationBatchesSnapshot(
                this.metadata?.delegationBatchesV1 ?? this.publishedDelegationBatches,
            );
            return reconcileDelegationHandoffs(
                currentState,
                this.sessionId,
                tasks,
                batches,
                { legacyUpgradeBoundaryAt: this.legacyUpgradeBoundaryAt },
            );
        });
    }

    /**
     * Send a ping message to keep the connection alive
     */
    keepAlive(thinking: boolean, mode: 'local' | 'remote') {
        if (process.env.DEBUG) { // too verbose for production
            logger.debug(`[API] Sending keep alive message: ${thinking}`);
        }
        this.socket.volatile.emit('session-alive', {
            sid: this.sessionId,
            time: Date.now(),
            thinking,
            mode
        });
    }

    /**
     * Send session death message
     */
    sendSessionDeath() {
        this.socket.emit('session-end', { sid: this.sessionId, time: Date.now() });
    }

    /**
     * Send usage data to the server
     */
    sendUsageData(usage: Usage, model?: string) {
        // Calculate total tokens
        const totalTokens = usage.input_tokens + usage.output_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);

        const costs = calculateCost(usage, model);

        // Transform Claude usage format to backend expected format
        const usageReport = {
            key: 'claude-session',
            sessionId: this.sessionId,
            tokens: {
                total: totalTokens,
                input: usage.input_tokens,
                output: usage.output_tokens,
                cache_creation: usage.cache_creation_input_tokens || 0,
                cache_read: usage.cache_read_input_tokens || 0
            },
            cost: {
                total: costs.total,
                input: costs.input,
                output: costs.output
            }
        }
        logger.debugLargeJson('[SOCKET] Sending usage data:', usageReport)
        this.socket.emit('usage-report', usageReport);
    }

    /**
     * Returns the latest session metadata known to the client.
     */
    getMetadata(): Metadata | null {
        return this.metadata;
    }

    /** Called only after the current worker's actual MCP server is listening. */
    async enablePortableContext(): Promise<void> {
        if (this.metadata?.application) return; // Application-bound providers intentionally receive no Happy MCP tools.
        await this.portableContextStore.initialize();
        this.portableContextBoundary ??= this.portableContextStore.getSavedBoundary();
        this.portableContextEnabled = true;
        try {
            await this.updateMetadataAndAwait(metadata => ({ ...metadata, portableContextProtocol: 1,
                portableContextCompression: { gzip: true, hostPid: process.pid },
                portableContextAttachmentStorage: { version: 1, hostPid: process.pid } }));
            if (this.metadata?.portableContextProtocol !== 1 || this.metadata.portableContextCompression?.gzip !== true
                || this.metadata.portableContextCompression.hostPid !== process.pid) throw new Error('Portable history capability was not acknowledged');
        } catch (error) { this.portableContextEnabled = false; throw error; }
    }

    private isPortableContextAllowed(): boolean {
        const metadata = this.metadata as (Metadata & { conversationDeletePlan?: unknown }) | null;
        return metadata !== null && metadata.lifecycleState !== 'archiveRequested' && metadata.lifecycleState !== 'archived'
            && !metadata.application && !metadata.conversationDeletePlan && (metadata.hostPid === undefined || metadata.hostPid === process.pid);
    }

    readPortableContext(input: PortableThreadReadInput): Promise<CallToolResult> { return this.portableContextStore.read(input); }
    readPortableContextAttachment(input: PortableThreadAttachmentInput): Promise<CallToolResult> { return this.portableContextStore.attachment(input); }

    /** Persist a clear/new epoch together with removal of native and portable pointers. */
    async resetPortableContextBoundary(localIds?: readonly string[]): Promise<void> {
        const commandSequences = (localIds ?? []).flatMap(id => {
            const seq = this.receivedUserSequences.get(id);
            return seq === undefined ? [] : [seq];
        });
        const boundary = { id: randomUUID(), afterSeq: commandSequences.length ? Math.max(...commandSequences) : this.lastSeq };
        await this.portableContextStore.revoke(boundary);
        this.portableContextBoundary = boundary;
        await this.updateMetadataAndAwait(metadata => {
            const { portableContext, portableContextAttachmentsRetained, continuationContext, claudeSessionId, codexThreadId, antigravitySessionId, crossAgentSourceAgent, ...rest } = metadata;
            return { ...rest, portableContextBoundary: boundary };
        });
        if (this.metadata?.portableContextBoundary?.id !== boundary.id || this.metadata.portableContextBoundary.afterSeq !== boundary.afterSeq || this.metadata.portableContext !== undefined
            || this.metadata.claudeSessionId !== undefined || this.metadata.codexThreadId !== undefined || this.metadata.antigravitySessionId !== undefined) {
            throw new Error('Portable history reset was not acknowledged');
        }
        for (const [id, seq] of this.receivedUserSequences) if (seq <= boundary.afterSeq) this.receivedUserSequences.delete(id);
    }

    /** Synchronous protocol identity, including before its metadata ACK arrives. */
    getCurrentRootTurnId(): string | undefined {
        return this.activeRootTurnId;
    }

    isCurrentRootTurnInput(turnId: string, localId: string): boolean {
        return this.activeRootTurnId === turnId && this.activeRootLocalIds.length === 1 && this.activeRootLocalIds[0] === localId;
    }

    /**
     * Update session metadata
     * @param handler - Handler function that returns the updated metadata
     */
    suppressNextArchiveSignal() {
        this.ignoreArchiveSignal = true;
    }

    skipExistingMessages() {
        // The daemon captured this snapshot before starting the replacement
        // worker. Skip only that history, not new input arriving during startup
        // or a failed first fetch. Both HTTP and live events use this cursor.
        this.lastSeq = Math.max(this.lastSeq, this.initialMessageSeq);
    }

    updateMetadata(handler: (metadata: Metadata) => Metadata) {
        void this.updateMetadataAndAwait(handler);
    }

    /** Call only after this worker has installed all three delegation RPCs. */
    declareDelegationSupport(agent: 'codex' | 'antigravity'): void {
        if (!['delegation-context', 'delegation-prepare', 'delegation-abort'].every(name => this.rpcHandlerManager.hasHandler(name))) {
            throw new Error('Delegation RPCs must be installed before declaring support');
        }
        this.delegationSupport = agent;
        this.requestDelegationMetadataRepair();
    }

    private retainWorkerDelegationMetadata(metadata: Metadata): Metadata {
        // A still-alive replaced worker must not restore capabilities or parent
        // bindings onto its replacement's session snapshot.
        if (metadata.hostPid !== process.pid) return metadata;
        let updated = metadata;
        if (this.portableContextEnabled && this.isPortableContextAllowed()) {
            if (metadata.portableContextProtocol === undefined) updated = { ...updated, portableContextProtocol: 1 };
            if (metadata.portableContextCompression?.gzip !== true || metadata.portableContextCompression.hostPid !== process.pid) {
                updated = { ...updated, portableContextCompression: { gzip: true, hostPid: process.pid } };
            }
            if (metadata.portableContextAttachmentStorage?.version !== 1 || metadata.portableContextAttachmentStorage.hostPid !== process.pid) {
                updated = { ...updated, portableContextAttachmentStorage: { version: 1, hostPid: process.pid } };
            }
            if (metadata.portableContextBoundary === undefined && this.portableContextBoundary) updated = { ...updated, portableContextBoundary: this.portableContextBoundary };
            const descriptor = this.portableContextStore.getPublishedDescriptor();
            if (metadata.portableContext === undefined && descriptor) updated = { ...updated, portableContext: descriptor };
        }
        if (this.delegationSupport && metadata.flavor === this.delegationSupport
            && (metadata.capabilities?.delegation !== 1 || metadata.capabilities?.delegationRoutes !== 1 || metadata.capabilities?.delegationGovernance !== 1)) {
            updated = { ...updated, capabilities: { ...updated.capabilities, delegation: 1, delegationRoutes: 1, delegationGovernance: 1 } };
        }
        if (this.delegatedBinding && (metadata.parentSessionId !== this.delegatedBinding.parentSessionId
            || metadata.delegatedTask?.taskId !== this.delegatedBinding.taskId
            || metadata.delegatedTask.parentSessionId !== this.delegatedBinding.parentSessionId)) {
            updated = { ...updated, parentSessionId: this.delegatedBinding.parentSessionId, delegatedTask: { ...this.delegatedBinding } };
        }
        // Old schema projections omit these fields. Preserve confirmed data on
        // omission while allowing newer explicit snapshots/normal edits through.
        if (this.publishedDelegation) {
            if (metadata.delegationProtocol === undefined) updated = { ...updated, delegationProtocol: 1 };
            if (metadata.delegationRoles === undefined) updated = { ...updated, delegationRoles: this.publishedDelegation.delegationRoles };
            if (metadata.delegatedTasks === undefined) updated = { ...updated, delegatedTasks: this.publishedDelegation.delegatedTasks };
            if (metadata.delegationV2 === undefined) updated = { ...updated, delegationV2: this.publishedDelegation.delegationV2 };
            if (metadata.delegationGovernanceV1 === undefined && this.publishedDelegation.delegationGovernanceV1 !== undefined) {
                updated = { ...updated, delegationGovernanceV1: this.publishedDelegation.delegationGovernanceV1 };
            }
        }
        if (this.publishedDelegationBatches && metadata.delegationBatchesV1 === undefined) {
            updated = { ...updated, delegationBatchesV1: this.publishedDelegationBatches };
        }
        if (this.publishedWorkflowRun && metadata.workflowRunV1 === undefined) {
            updated = { ...updated, workflowRunV1: this.publishedWorkflowRun };
        }
        return updated;
    }

    private requestDelegationMetadataRepair(): void {
        if (!this.metadata || this.retainWorkerDelegationMetadata(this.metadata) === this.metadata) return;
        this.delegationMetadataRepairRequested = true;
        if (this.delegationMetadataRepairQueued) return;
        this.delegationMetadataRepairQueued = true;
        void this.updateMetadataAndAwait(metadata => {
            this.delegationMetadataRepairRequested = false;
            return metadata;
        }).catch(() => {
            logger.debug('[API] Failed to retain worker delegation metadata');
        }).finally(() => {
            this.delegationMetadataRepairQueued = false;
            // Only another incoming event can request a follow-up. Our own CAS
            // ACK is never a repair trigger, so failed/echoed writes cannot loop.
            if (this.delegationMetadataRepairRequested) {
                this.delegationMetadataRepairRequested = false;
                this.requestDelegationMetadataRepair();
            }
        });
    }

    private acceptMetadata(version: number, encrypted: string): boolean {
        if (version <= this.metadataVersion) return false;
        const previousMetadata = this.metadata;
        const previousBoundary = this.metadata?.portableContextBoundary ?? this.portableContextBoundary;
        this.metadata = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(encrypted));
        this.metadataVersion = version;
        const nextBoundary = this.metadata?.portableContextBoundary ?? this.portableContextBoundary;
        if (!this.isPortableContextAllowed() || nextBoundary?.id !== previousBoundary?.id || nextBoundary?.afterSeq !== previousBoundary?.afterSeq) {
            void this.portableContextStore.invalidateForLifecycle().catch(() => logger.debug('[API] Could not remove private portable attachment files'));
        }
        const delegationChanged =
            JSON.stringify(previousMetadata?.delegationBatchesV1) !== JSON.stringify(this.metadata?.delegationBatchesV1)
            || JSON.stringify(previousMetadata?.delegationV2?.tasks) !== JSON.stringify(this.metadata?.delegationV2?.tasks)
            || JSON.stringify(previousMetadata?.delegatedTasks) !== JSON.stringify(this.metadata?.delegatedTasks);
        if (delegationChanged) {
            void this.reconcileDelegationHandoffsFromMetadata();
        }
        this.emit('metadata-updated', this.metadata);
        return true;
    }

    /** Wait behind writes already queued by native startup without publishing another version. */
    async awaitPendingMetadata(): Promise<void> {
        await this.metadataLock.inLock(() => {});
    }

    async updateMetadataAndAwait(handler: (metadata: Metadata) => Metadata): Promise<void> {
        await this.updateMetadataAndVerify(handler);
    }

    async updateMetadataAndVerify(
        handler: (metadata: Metadata) => Metadata,
        options?: { timeoutMs?: number },
    ): Promise<boolean> {
        const timeoutMs = options?.timeoutMs;
        if (timeoutMs === undefined) {
            let synced = true;
            await this.metadataLock.inLock(async () => {
                await backoff(async () => {
                    if (this.isClosing) {
                        synced = false;
                        return;
                    }
                    const updated = this.retainWorkerDelegationMetadata(handler(this.metadata!));
                    if (updated === this.metadata) return;
                    const answer = await this.socket.emitWithAck('update-metadata', {
                        sid: this.sessionId,
                        expectedVersion: this.metadataVersion,
                        metadata: encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, updated)),
                        historyDependencies: extractSessionHistoryDependencies(this.sessionId, updated),
                    });
                    if (answer.result === 'success') {
                        // A newer live snapshot may have arrived while this ACK was in flight.
                        this.acceptMetadata(answer.version, answer.metadata);
                    } else if (answer.result === 'version-mismatch') {
                        this.acceptMetadata(answer.version, answer.metadata);
                        if (this.isClosing) {
                            synced = false;
                            return;
                        }
                        throw new Error('Metadata version mismatch');
                    } else if (answer.result === 'error') {
                        // Hard error - surface false so callers know server metadata was not updated.
                        synced = false;
                    }
                });
            });
            return synced;
        }

        const deadline = Date.now() + Math.max(1, timeoutMs);
        let timedOut = false;
        let activeClientRequestId: string | null = null;
        const raceDeadline = <T>(promise: Promise<T>): Promise<{ timedOut: true } | { timedOut: false; value: T }> => {
            const remaining = deadline - Date.now();
            if (remaining <= 0) return Promise.resolve({ timedOut: true });
            let timer: ReturnType<typeof setTimeout> | undefined;
            return Promise.race([
                promise.then(value => ({ timedOut: false as const, value })),
                new Promise<{ timedOut: true }>(resolve => {
                    timer = setTimeout(() => resolve({ timedOut: true }), remaining);
                }),
            ]).finally(() => { if (timer) clearTimeout(timer); });
        };

        const waitUntilConnected = async (): Promise<boolean> => {
            if (this.socket.connected !== false) return true;
            const remaining = deadline - Date.now();
            if (timedOut || remaining <= 0) return false;
            return new Promise<boolean>((resolve) => {
                let timer: ReturnType<typeof setTimeout> | undefined;
                const onConnect = () => {
                    if (timer) clearTimeout(timer);
                    this.socket.off?.('connect', onConnect);
                    resolve(true);
                };
                timer = setTimeout(() => {
                    this.socket.off?.('connect', onConnect);
                    resolve(false);
                }, remaining);
                this.socket.on?.('connect', onConnect);
            });
        };

        const cancelPendingRequest = (clientRequestId: string | null) => {
            if (!clientRequestId) return;
            if (activeClientRequestId === clientRequestId) {
                activeClientRequestId = null;
            }
            // Remove any unsent buffered packet from Socket.IO's sendBuffer so it can never be flushed on reconnect.
            const sendBuffer = (this.socket as unknown as { sendBuffer?: Array<{ data?: unknown[] }> }).sendBuffer;
            if (Array.isArray(sendBuffer)) {
                for (let i = sendBuffer.length - 1; i >= 0; i--) {
                    const entry = sendBuffer[i];
                    if (Array.isArray(entry?.data) && entry.data[0] === 'update-metadata'
                        && (entry.data[1] as { clientRequestId?: string } | undefined)?.clientRequestId === clientRequestId) {
                        sendBuffer.splice(i, 1);
                    }
                }
            }
            // Notify the server best-effort so an already-in-flight request is also aborted before DB commit.
            try {
                this.socket.volatile?.emit?.('cancel-update-metadata', { sid: this.sessionId, clientRequestId });
            } catch {
                // Best effort only
            }
        };

        const lockedWork = this.metadataLock.inLock(async (): Promise<boolean> => {
            let attempt = 0;
            while (!timedOut && Date.now() < deadline) {
                if (!(await waitUntilConnected())) return false;
                if (timedOut || Date.now() >= deadline) return false;
                const updated = this.retainWorkerDelegationMetadata(handler(this.metadata!));
                if (updated === this.metadata) return true;
                const clientRequestId = randomUUID();
                activeClientRequestId = clientRequestId;
                const emitter = this.socket.volatile ?? this.socket;
                const ackPromise = emitter.emitWithAck('update-metadata', {
                    sid: this.sessionId,
                    expectedVersion: this.metadataVersion,
                    clientRequestId,
                    timeoutMs: Math.max(1, deadline - Date.now()),
                    metadata: encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, updated)),
                    historyDependencies: extractSessionHistoryDependencies(this.sessionId, updated),
                });
                // Prevent unhandled rejection if the socket rejects after the deadline has already expired.
                ackPromise.catch(() => {});
                let answer: any;
                try {
                    const raced = await raceDeadline(ackPromise);
                    if (raced.timedOut) {
                        cancelPendingRequest(clientRequestId);
                        return false;
                    }
                    if (activeClientRequestId === clientRequestId) activeClientRequestId = null;
                    answer = raced.value;
                } catch {
                    cancelPendingRequest(clientRequestId);
                    attempt++;
                    const remaining = deadline - Date.now();
                    if (timedOut || remaining <= 0) return false;
                    await delay(Math.min(remaining, Math.max(50, Math.min(1000, attempt * 200))));
                    continue;
                }
                if (answer.result === 'success') {
                    if (timedOut || Date.now() >= deadline) {
                        return false;
                    }
                    // Verify echoed clientRequestId when connected to an upgraded server; accept older servers
                    // that omit clientRequestId while still enforcing the local deadline and Socket.IO per-call ackId.
                    if (answer.clientRequestId !== undefined && answer.clientRequestId !== clientRequestId) {
                        return false;
                    }
                    this.acceptMetadata(answer.version, answer.metadata);
                    return true;
                }
                if (answer.result === 'version-mismatch') {
                    this.acceptMetadata(answer.version, answer.metadata);
                    attempt++;
                    const remaining = deadline - Date.now();
                    if (timedOut || remaining <= 0) return false;
                    await delay(Math.min(remaining, Math.max(50, Math.min(1000, attempt * 200))));
                    continue;
                }
                return false;
            }
            return false;
        });
        lockedWork.catch(() => {});

        let outerTimer: ReturnType<typeof setTimeout> | undefined;
        const outer = await Promise.race([
            lockedWork.then(synced => ({ timedOut: false as const, synced })),
            new Promise<{ timedOut: true }>(resolve => {
                outerTimer = setTimeout(() => {
                    timedOut = true;
                    cancelPendingRequest(activeClientRequestId);
                    resolve({ timedOut: true });
                }, Math.max(1, deadline - Date.now()));
            }),
        ]).finally(() => { if (outerTimer) clearTimeout(outerTimer); });

        return outer.timedOut ? false : outer.synced;
    }

    /**
     * Update session agent state
     * @param handler - Handler function that returns the updated agent state
     */
    updateAgentState(handler: (metadata: AgentState) => AgentState): Promise<void> {
        const update = this.agentStateLock.inLock(async () => {
            const failure = await backoff(async (): Promise<Error | undefined> => {
                if (this.isClosing) return;
                const current = this.agentState || {};
                // Compact even no-op updates: resumed workers can inherit an old unbounded cache.
                const updated = compactAgentState(handler(current));
                if (updated === current) return;
                const payload = { sid: this.sessionId, expectedVersion: this.agentStateVersion,
                    agentState: encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, updated)) };
                // Socket.IO defaults to 1 MB. Include encryption/base64 and packet overhead,
                // retaining headroom for its framing. Never truncate an active approval.
                const wireBytes = Buffer.byteLength(JSON.stringify(['update-state', payload]), 'utf8');
                if (wireBytes > 900_000) {
                    // A deterministic size failure cannot recover by reconnecting/retrying.
                    // Return it out of backoff, release the lock, then reject for the caller.
                    return new Error(`Agent state is too large to sync (${wireBytes} bytes)`);
                }
                const answer = await this.socket.emitWithAck('update-state', payload);
                if (answer.result === 'success') {
                    this.agentState = answer.agentState ? decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(answer.agentState)) : null;
                    this.agentStateVersion = answer.version;
                    this.hasCommittedAgentState = true;
                    logger.debug('Agent state updated', { version: answer.version, wireBytes });
                    const observed = this.agentState ?? updated;
                    if (this.metadata?.motionProjectLinks?.length) this.motionActivityEnabled = true;
                    if (this.motionActivityEnabled) this.motionActivity.report(motionActivityIsBusy(observed));
                    this.scheduledRunTracker.waitingForInput(Object.keys(this.agentState?.requests ?? {}).length > 0, this.agentState?.turnStatus?.turnId);
                    this.delegationReporter?.waitingForInput(Object.keys(this.agentState?.requests ?? {}).length > 0, this.activeRootTurnId);
                } else if (answer.result === 'version-mismatch') {
                    if (answer.version > this.agentStateVersion) {
                        this.agentStateVersion = answer.version;
                        this.agentState = answer.agentState ? decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(answer.agentState)) : null;
                        this.observeLegacyUpgradeBoundary(this.agentState);
                    }
                    if (this.isClosing) return;
                    throw new Error('Agent state version mismatch');
                }
                return undefined;
            });
            if (failure) throw failure;
        });
        // Many protocol/permission producers intentionally fire-and-forget. Mark failures
        // handled while preserving rejection for callers that await the acknowledgement.
        void update.catch(error => logger.debug('[API] Agent state update failed:', error.message));
        return update;
    }

    /** The processor stopped before ready; no scheduled input reached a root turn. */
    async failScheduledProcessorStartup(): Promise<void> {
        this.delegationReporter?.processorStartupFailed();
        this.scheduledRunTracker.processorStartupFailed();
        await this.scheduledRunTracker.flush();
    }

    /**
     * Wait for socket buffer to flush
     */
    async flush(): Promise<void> {
        await this.scheduledRunTracker.flush();
        // A completed flush must not keep an otherwise idle worker alive until
        // the losing outbox and ping deadlines fire during candidate retirement.
        const bounded = async (work: Promise<void>) => {
            let timer: NodeJS.Timeout | undefined;
            try {
                await Promise.race([work, new Promise<void>(resolve => { timer = setTimeout(resolve, 10_000); })]);
            } finally {
                clearTimeout(timer);
            }
        };
        await bounded(this.sendSync.invalidateAndAwait());
        if (this.socket.connected) {
            // Drain queued metadata (e.g. final archived lifecycleState) and agent-state writes
            // (e.g. final turnStatus) before socket close sets isClosing.
            await bounded(this.metadataLock.inLock(() => {}));
            await bounded(this.agentStateLock.inLock(() => {}));
            await bounded(new Promise<void>(resolve => { this.socket.emit('ping', () => resolve()); }));
        }
    }

    /**
     * Wait until every queued message has been acknowledged by the v3 API.
     * Unlike flush(), timing out rejects: callers must not commit a replay
     * cursor when the outbox may still contain undelivered envelopes.
     */
    async flushOutboxAndAwait(timeoutMs = 60_000): Promise<void> {
        let timeout: NodeJS.Timeout | undefined;
        try {
            await Promise.race([
                this.sendSync.invalidateAndAwait(),
                new Promise<never>((_, reject) => {
                    timeout = setTimeout(() => {
                        reject(new Error(`Timed out waiting for session outbox after ${timeoutMs}ms`));
                    }, timeoutMs);
                }),
            ]);
        } finally {
            if (timeout) clearTimeout(timeout);
        }
    }

    async close() {
        // Closing the socket emits disconnect too. Make closure terminal before
        // asynchronous cleanup so neither that event nor a queued retry reopens it.
        this.isClosing = true;
        this.stopSmartReconnect();
        this.portableContextEnabled = false;
        await this.portableContextStore.dispose();
        this.delegationReporter?.processorStartupFailed();
        logger.debug('[API] socket.close() called');
        this.goalBoardClosed = true;
        this.goalBoardSnapshotSequence++;
        this.goalBoardController.dispose();
        this.motionEditor.dispose();
        if (this.listenerCount('before-close') > 0) {
            try {
                this.emit('before-close');
                await this.flush();
            } catch (error) {
                logger.debug('[API] Could not flush session cleanup notifications', error);
            }
        }
        this.sendSync.stop();
        this.receiveSync.stop();
        this.socket.close();
    }

    private stopSmartReconnect() {
        if (this.reconnectInterval) {
            clearInterval(this.reconnectInterval);
            this.reconnectInterval = null;
        }
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
    }

    private startSmartReconnect() {
        if (this.isClosing || this.reconnectInterval) return;

        this.reconnectInterval = setInterval(() => {
            if (this.isClosing || this.socket.connected) {
                this.stopSmartReconnect();
                return;
            }
            if (!shouldReconnect()) {
                logger.debug('[API] Still not ready to reconnect');
                return;
            }
            logger.debug('[API] Attempting reconnect');
            this.socket.connect();
        }, 3000);

        if (shouldReconnect()) {
            logger.debug('[API] Network up + lid open — reconnecting in 1s');
            this.reconnectTimeout = setTimeout(() => {
                this.reconnectTimeout = null;
                if (!this.isClosing && !this.socket.connected) this.socket.connect();
            }, 1000);
        }
    }
}
