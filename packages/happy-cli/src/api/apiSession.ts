import { HubInputGate, TurnInputEvidence, queueInputEvidence, type QueueInputEvidence, type EvidenceBatch } from './turnInputEvidence';
import type { MessageQueue2 } from '@/utils/MessageQueue2';
import type { SetupTokenRotationState } from './types';
import { logger } from '@/ui/logger'
import { buildScheduledRunPrompt } from '@/utils/scheduledRunPrompt'
import { EventEmitter } from 'node:events'
import { watchWorkMachineCredential, type WorkMachineSessionCredentials } from '@/daemon/workMachineCredential';
import {
    clearWorkMachineSessionStop, createWorkMachineInputLedger, writeWorkMachineSessionStop, type WorkMachineInputLedger,
} from '@/daemon/workMachineSessionStop';
import { io, Socket } from 'socket.io-client'
import { SessionPrompt } from '@/prompt/sessionPrompt';
import { AgentState, ClientToServerEvents, FileEventMessage, FileEventMessageSchema, Metadata, ServerToClientEvents, Session, Update, UserMessage, UserMessageSchema, Usage } from './types'
import { decodeBase64, decryptBlob, decrypt, encodeBase64, encrypt, encryptBlob } from './encryption';
import type { StreamDeltaFrame } from '@/claude/streamDeltaRelay';
import type { StructuredOutputEnvelope } from '@/claude/structuredOutput';
import type { ClaudeTurnLatencyDiagnostic } from '@/claude/claudeRemote';
import type { CodexTurnLatencyProgress } from '@/codex/codexTurnLatency';
import { backoff, isSessionGoneError } from '@/utils/time';
import { configuration } from '@/configuration';
import { RawJSONLines } from '@/claude/types';
import { randomBytes, randomUUID } from 'node:crypto';
import { SessionStateWrites, SessionStateWriteRefused } from './sessionStateWrites';
import { SessionStorageBarrier, type StorageConfirmation } from './sessionStorageBarrier';
import { deriveKey } from '@/utils/deriveKey';
import { RpcHandlerManager } from './rpc/RpcHandlerManager';
import { createRpcRequestListener } from './rpc/rpcRequestListener';
import { registerCommonHandlers, type CommonHandlerOptions } from '../modules/common/registerCommonHandlers';
import { TRUSTED_MACHINE_RUN_PROFILE_REGISTRY } from '../modules/common/machineRunProfile';
import { hostManagedMachineTools } from '../modules/common/moaiMachineRunProfiles';
import { calculateCost } from '@/utils/pricing';
import { shouldReconnect } from '@/utils/lidState';
import { RECONNECT_DIAL_TIMEOUT_MS, RECONNECT_NOT_READY_POLL_MS, reconnectDelayMs } from '@/api/reconnectCadence';
import { AUTOMATION_EXECUTION_SESSION_PREFIX, automationExecutionEvidenceLocalId, isAutomationExecutionSessionId, bindRpcRequest, createEnvelope, readBoundRpcResponse, type CreateEnvelopeOptions, type SessionEnvelope, type SessionTurnEndStatus, type SessionTurnFailure } from '@slopus/happy-wire';
import {
    closeClaudeTurnWithStatus,
    observeClaudeBackgroundInput,
    failClaudeLaunchTurn,
    mapClaudeChannelFinalAnswer,
    mapClaudeStructuredOutput,
    missingStructuredOutputBeforeClose,
    mapClaudeLogMessageToSessionEnvelopes,
    toolCallTurnFor,
    type ClaudeSessionProtocolState,
} from '@/claude/utils/sessionProtocolMapper';
import { InvalidateSync } from '@/utils/sync';
import { notifyDaemonAutomationTurnResult, notifyDaemonSessionRuntime, notifyDaemonUsageLimit } from '@/daemon/controlClient';
import { CLAUDE_AUTH_OVERRIDE_ENV_KEYS } from '@/claude/utils/claudeAuthOverrideEnv';
import { AutomationTurnTracker, automationRunIdFromLocalKey, type AutomationTurnResult } from './automationTurnTracker';
import axios from 'axios';
import {
    ProviderUsageEventV1Schema,
    type ProviderUsageEventV1,
} from '@slopus/happy-wire';
import { ClaudeTurnUsageTracker } from '@/usage/claudeTurnUsage';
import { ClaudeTranscriptUsageReader } from '@/usage/claudeTranscriptUsage';
import { ClaudeStreamedUsage } from '@/usage/claudeStreamedUsage';
import { PROVIDER_USAGE_ACK_TIMEOUT_MS, ProviderUsageDelivery } from '@/usage/providerUsageDelivery';
import type { ProviderUsageStore } from '@/usage/providerUsageSpool';
import { ClaudeRuntimeAccountPublisher } from '@/claude/claudeRuntimeAccount';
import { ClaudeContextUsageTracker, type ClaudeContextUsageSignal, type ClaudeControlRequest } from '@/claude/claudeContextUsage';
import { createClaudeTurnUsageEvent, createClaudeUsageEvent } from '@/usage/providerUsageAdapters';
import type { AiPlanTierSource } from '@/usage/aiPlanTier';
import { claudeRateLimits } from '@/usage/aiRateLimits';
import type { ObservedAiAuthSource } from '@/claude/aiAuthObservation';
import { createTurnSequence, registerCleanBackgroundProcessesHandler, sessionBackgroundProcesses } from '@/utils/sessionBackgroundProcesses';

const DAEMON_RUNTIME_REPORT_MAX_INTERVAL_MS = 30_000;
/**
 * Runtime reports sent to the daemon and not yet answered. Past it a report only marks
 * that one is owed, and the latest state goes out when a slot frees: a burst of state
 * changes (a fork replaying its whole transcript) used to fire one request per change
 * and time the daemon's control server out, /session-started included.
 */
const DAEMON_RUNTIME_REPORTS_IN_FLIGHT_MAX = 4;
/** Repairs a Desktop that restarted or reconnected while the meter was showing (Saycode specs/desktop-chat-context-window-meter R12). */
const CONTEXT_USAGE_RESEND_INTERVAL_MS = 30_000;
/** Ticks a take-down (reset, local mode) is repeated for: a lost one would leave old numbers on screen. */
const CONTEXT_USAGE_TAKE_DOWN_REPEATS = 2;
/** A `summary` breakdown is computed locally by the runtime; one that takes longer is not coming. */
const CONTEXT_USAGE_BREAKDOWN_TIMEOUT_MS = 10_000;

/**
 * ACP (Agent Communication Protocol) message data types.
 * This is the unified format for all agent messages - CLI adapts each provider's format to ACP.
 */
export type ACPMessageData =
    // Core message types
    | { type: 'message'; message: string; setupTokenRotation?: { version: 1; state: SetupTokenRotationState } }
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
    | { type: 'turn_aborted'; id: string }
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

type V3GetSessionEventsResponse = {
    events: Array<{
        id: string;
        eventType: string;
        seq: number;
        content: unknown;
        createdAt: number;
        updatedAt: number;
    }>;
    hasMore: boolean;
};

type V2SessionLookupResponse = {
    sessions: Array<{
        id: string;
        active: boolean;
    }>;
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

/**
 * Outcome of waiting for one message to be durably acknowledged.
 *
 * `ok: false` means the acknowledgement was not observed — **not** that the
 * message was lost. A 2xx whose body omits our row leaves durability unknown,
 * and a caller must treat it as "do not proceed", never as "it is gone".
 */
export type MessageAckOutcome =
    | { ok: true; id: string; seq: number }
    | { ok: false; reason: 'deadline' | 'closed' | 'sync-failed' | 'contradictory-ack' };

/**
 * Whether a server row is a usable acknowledgement for `localId`.
 *
 * Exported for the exhaustive shape tests; kept in this file because the
 * acknowledgement map that consumes it is a concern of this class and moving
 * one predicate out would not give it a second owner.
 */
export function readMessageAck(
    rows: unknown,
    localId: string,
): { ok: true; id: string; seq: number } | { ok: false; reason: 'absent' | 'contradictory-ack' } {
    // The body is network input: the declared type is a hope, not a guarantee.
    if (!Array.isArray(rows)) return { ok: false, reason: 'absent' };
    const matches = rows.filter((row) => (
        row !== null && typeof row === 'object'
        && (row as { localId?: unknown }).localId === localId
    )) as Array<{ id?: unknown; seq?: unknown }>;
    if (matches.length === 0) return { ok: false, reason: 'absent' };

    const usable = matches.filter((row) => (
        typeof row.id === 'string' && row.id.length > 0
        && typeof row.seq === 'number' && Number.isSafeInteger(row.seq) && row.seq > 0
    )) as Array<{ id: string; seq: number }>;
    // A malformed row alongside a well-formed one is not a clean answer: the
    // server is describing our localId twice and we cannot tell which is ours.
    // Picking the valid one would turn an inconsistent response into a
    // confirmation.
    if (usable.length !== matches.length) return { ok: false, reason: 'contradictory-ack' };

    const first = usable[0]!;
    if (usable.some((row) => row.id !== first.id || row.seq !== first.seq)) {
        return { ok: false, reason: 'contradictory-ack' };
    }
    return { ok: true, id: first.id, seq: first.seq };
}

type AttachmentUploadResult = {
    ref: string;
    uploadUrl: string;
    method?: 'PUT' | 'POST';
    formFields?: Record<string, string>;
};

export type LocalImageAttachment = {
    data: Uint8Array;
    mimeType: string;
    name: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function extensionForImageMime(mimeType: string): string {
    switch (mimeType.toLowerCase()) {
        case 'image/jpeg':
        case 'image/jpg':
            return 'jpg';
        case 'image/gif':
            return 'gif';
        case 'image/webp':
            return 'webp';
        case 'image/png':
        default:
            return 'png';
    }
}

function isAskUserQuestionToolName(value: string | undefined | null): boolean {
    if (!value) return false;
    const normalized = value
        .replace(/^functions\./i, '')
        .replace(/^mcp__.+?__/i, '')
        .replace(/\s+call$/i, '')
        .replace(/[._\-\s]+/g, '')
        .trim()
        .toLowerCase();
    return normalized === 'askuserquestion'
        || normalized === 'requestuserinput'
        || normalized === '사용자에게질문';
}

/**
 * True when a tool-call-start launches detached background work (Claude Code's
 * Bash tool with `run_in_background`). Such a call returns immediately, so the
 * session reaches turn-end while the job is still running — we use this to
 * exempt the conversation from the aggressive turn-end reap. Best-effort on the
 * tool input; the daemon idle knob is the reliable backstop.
 */
export function toolCallStartLaunchesBackgroundJob(ev: { name: string; args: Record<string, unknown> }): boolean {
    const bg = ev.args?.run_in_background ?? ev.args?.runInBackground;
    return bg === true;
}

function extractLocalTranscriptImageAttachments(body: RawJSONLines): LocalImageAttachment[] {
    if (body.type !== 'user' || body.isMeta || body.isSidechain) {
        return [];
    }

    const content = (body as { message?: { content?: unknown } }).message?.content;
    if (!Array.isArray(content)) {
        return [];
    }

    // Tool results are user-role messages from Claude's protocol, but they
    // represent agent tool lifecycle, not human multimodal input.
    if (content.some((block) => isRecord(block) && block.type === 'tool_result')) {
        return [];
    }

    const attachments: LocalImageAttachment[] = [];
    for (const block of content) {
        if (!isRecord(block) || block.type !== 'image') {
            continue;
        }
        const source = block.source;
        if (!isRecord(source) || source.type !== 'base64' || typeof source.data !== 'string') {
            continue;
        }

        const data = decodeBase64(source.data);
        if (data.length === 0) {
            continue;
        }

        const mimeType = typeof source.media_type === 'string' && source.media_type.startsWith('image/')
            ? source.media_type
            : 'image/png';
        const index = attachments.length + 1;
        attachments.push({
            data,
            mimeType,
            name: `claude-image-${index}.${extensionForImageMime(mimeType)}`,
        });
    }

    return attachments;
}

function escapeMultipartValue(value: string): string {
    return value.replaceAll('\r', '').replaceAll('\n', '').replaceAll('"', '%22');
}

function buildMultipartUploadBody(
    fields: Record<string, string> | undefined,
    data: Uint8Array,
): { body: Buffer; boundary: string } {
    const boundary = `----happy-cli-${randomUUID()}`;
    const chunks: Buffer[] = [];

    for (const [key, value] of Object.entries(fields ?? {})) {
        chunks.push(Buffer.from(
            `--${boundary}\r\n`
            + `Content-Disposition: form-data; name="${escapeMultipartValue(key)}"\r\n\r\n`
            + `${value}\r\n`,
            'utf8',
        ));
    }

    chunks.push(Buffer.from(
        `--${boundary}\r\n`
        + 'Content-Disposition: form-data; name="file"; filename="blob"\r\n'
        + 'Content-Type: application/octet-stream\r\n\r\n',
        'utf8',
    ));
    chunks.push(Buffer.from(data));
    chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));

    return {
        body: Buffer.concat(chunks),
        boundary,
    };
}

/**
 * How the usage on a Claude assistant row is treated.
 * - `final`: the row carries the usage its response ended on (a transcript line) — metered now.
 * - `streaming`: handed over by the SDK stream before its response ended — metered once the
 *   stream ends it (src/usage/claudeStreamedUsage.ts).
 * - `historical`: replayed history — never metered.
 */
export type ClaudeMessageUsage = 'final' | 'streaming' | 'historical';

/**
 * The managed relay contract, as the child must enforce it.
 *
 * `serverOrigin` is the exact origin every managed attachment URL must be on.
 * A scoped bearer is only ever sent there, and never through a redirect.
 */
export type ManagedCredentialMode = {
    serverOrigin: string;
};

/**
 * Checks a URL the server handed back before a scoped bearer is sent to it.
 *
 * Exact origin, no credentials, and the path this session owns. A redirect is
 * refused at the transport (`maxRedirects: 0`) rather than inspected, because a
 * 302 is read after the request — and the request already carried the token.
 */
export function assertManagedAttachmentUrl(
    raw: string,
    managed: ManagedCredentialMode,
    sessionId: string,
): URL {
    let parsed: URL;
    try {
        parsed = new URL(raw);
    } catch {
        throw new Error('managed attachment URL is not absolute');
    }
    if (parsed.origin !== managed.serverOrigin) {
        throw new Error('managed attachment URL is not on the configured server origin');
    }
    if (parsed.username || parsed.password) {
        throw new Error('managed attachment URL carries credentials');
    }
    const expected = `/v1/sessions/${encodeURIComponent(sessionId)}/attachments/`;
    if (!parsed.pathname.startsWith(expected)) {
        throw new Error('managed attachment URL is not under this session');
    }
    return parsed;
}

/**
 * Requires the configured server and the managed relay origin to be the one
 * origin, compared canonically.
 *
 * String equality on the raw values would call `https://relay.test` and
 * `https://relay.test/` different, and `HTTPS://Relay.test` the same as
 * nothing at all; `URL.origin` normalises scheme, host and port and drops
 * everything that is not part of an origin.
 */
export function assertManagedServerOrigin(managed: ManagedCredentialMode): string {
    let configured: string;
    try {
        configured = new URL(configuration.serverUrl).origin;
    } catch {
        throw new Error('managed mode requires an absolute server URL');
    }
    let expected: string;
    try {
        expected = new URL(managed.serverOrigin).origin;
    } catch {
        throw new Error('managed mode requires an absolute relay origin');
    }
    if (configured !== expected) {
        throw new Error('managed relay origin does not match the configured server origin');
    }
    return expected;
}

/** One waiter per open prompt; a session does not hold many at once. */
const MAX_PENDING_CHANNEL_BINDS = 64;

export interface ApiSessionClientOptions {
    providerUsageStore?: ProviderUsageStore;
    trackShutdownStorage?: boolean;
    storageHighWaterBytes?: number;
    storageHighWaterWrites?: number;
    /** Live host dependency; never part of a session snapshot or RPC payload. */
    withFilesystemMutation?: CommonHandlerOptions['withFilesystemMutation'];
    admitSubprocess?: CommonHandlerOptions['admitSubprocess'];
}

export class ApiSessionClient extends EventEmitter {
    private token: string;
    private disposeWorkMachineCredential?: () => void;
    /** Asks the server whether a work machine session may start a turn now; refused while draining or frozen. */
    private permitWorkMachineTurn?: () => Promise<void>;
    /**
     * The clean-stop record this process owes (aplus specs/work-machine-migration requirement 6):
     * which routed input a started turn took, and whether a turn was running when it was told to stop.
     */
    private workMachineStop: {
        path: string; ledger: WorkMachineInputLedger; turnInFlight: boolean; release: () => void;
    } | null = null;
    /** Server seqs of the input still in the agent loop's queue. */
    private queuedInputSeqs: () => ReadonlySet<number> = () => new Set();
    readonly sessionId: string;
    /**
     * Identity of *this process's* attachment to the session, minted per client instance
     * (Saycode specs/desktop-messenger-channels).
     *
     * A caller that proved a runtime's capability names it when it later hands that runtime work.
     * If the process has been replaced in between — a restart, a downgrade — the id no longer
     * matches and the work is refused instead of being run by a runtime whose capability was
     * never checked. A session id cannot do this job: it survives the process.
     */
    readonly runtimeId: string = randomUUID();
    readonly inputEvidence = new TurnInputEvidence(this.runtimeId, envelope => this.sendSessionProtocolMessage(envelope));
    readonly inputGate: HubInputGate;
    private inputEvidenceSupported = false;
    private contactSteer = false;
    private invalidateGuardedInputs: (() => void) | null = null;
    private rejectedInputs = new Set<string>();
    private acceptedInputs = new Set<string>();
    private readonly inputToolTurns = new Map<string, string>();

    configureInputQueue<T>(queue: MessageQueue2<T>, mode: 'local' | 'remote', evidence: boolean): void {
        this.inputEvidenceSupported = evidence;
        queue.setInputValidator(input => this.admitInput(input), input => {
            this.admitInput(input, true);
            if (input.ref.kind === 'rest' && typeof input.ref.serverSeq === 'number') this.workMachineStop?.ledger.queued(input.ref.serverSeq);
        });
        this.invalidateGuardedInputs = () => queue.discardInvalid();
        this.queuedInputSeqs = () => new Set(queue.queue.flatMap(item =>
            item.evidence?.ref.kind === 'rest' && typeof item.evidence.ref.serverSeq === 'number' ? [item.evidence.ref.serverSeq] : []));
        this.setInputMode(mode);
    }
    setInputMode(mode: 'remote' | 'local' | 'transitioning'): void {
        this.inputGate.transition(mode);
        this.invalidateGuardedInputs?.();
        this.pendingMessages = this.pendingMessages.filter(message => this.admitInput(this.queueInput(message)));
        // OFF mode changes preserve the complete incoming document, including
        // stale or foreign advertisements. Observing a contact grants no ownership.
        if (!this.inputEvidenceSupported) return;
        const agentContact: NonNullable<Metadata['runtimeCapabilities']>['agentContact'] = {
            v: 1, runtimeId: this.runtimeId, principal: this.managed ? 'managed' : 'account',
            prompt: !this.managed && mode === 'remote', steer: !this.managed && mode === 'remote' && this.contactSteer,
            inputEvidence: !this.managed && this.inputEvidenceSupported && mode === 'remote' ? 1 : null, guardedPrompt: 1, ...(!this.managed && mode === 'remote' ? { desktopInput: 1 as const } : {}),
            mode, modeEpoch: this.inputGate.modeEpoch,
        };
        this.updateMetadata(meta => ({ ...meta, runtimeCapabilities: { ...meta.runtimeCapabilities, agentContact } }));
    }
    setInputSteerAvailable(available: boolean): void { this.contactSteer = available; this.setInputMode(this.inputGate.mode); }
    queueInput(message: UserMessage): QueueInputEvidence { return queueInputEvidence(message); }
    admitInput(input: QueueInputEvidence, publishAccepted = false): boolean {
        if (input.continuation && !this.inputEvidence.isContinuationCurrent(input.continuation)) return false;
        if (input.guard === undefined) return true;
        if (!this.inputEvidenceSupported) return false;
        const admission = this.inputGate.check(input);
        if (!admission) return false;
        if (admission.state === 'rejected') {
            if (!this.rejectedInputs.has(admission.serverMessageId)) {
                this.rejectedInputs.add(admission.serverMessageId);
                if (this.rejectedInputs.size > 1024) this.rejectedInputs.delete(this.rejectedInputs.values().next().value!);
                this.sendSessionProtocolMessage(createEnvelope('agent', admission));
            }
            return false;
        }
        if (publishAccepted && !this.acceptedInputs.has(admission.serverMessageId)) {
            this.acceptedInputs.add(admission.serverMessageId);
            if (this.acceptedInputs.size > 1024) this.acceptedInputs.delete(this.acceptedInputs.values().next().value!);
            this.sendSessionProtocolMessage(createEnvelope('agent', admission));
        }
        return true;
    }
    setPendingInputEvidence(batch: EvidenceBatch | null): void { this.inputEvidence.setPending(batch); }
    startClaudeInputEvidence(batch: EvidenceBatch): void {
        this.inputEvidence.setPending(batch);
    }
    continueClaudeInputEvidence(kind: Parameters<TurnInputEvidence['continuePending']>[0]): void {
        this.inputEvidence.continuePending(kind);
    }
    /** Tool membership, rather than the mutable current turn, binds a permission answer. */
    recordPermissionInput(id: string, tool: string, response: unknown, turn?: string): (state?: 'accepted' | 'rejected' | 'unknown') => void {
        if (!this.inputEvidenceSupported) return () => undefined;
        const value = response as Record<string, unknown> | null;
        const question = tool === 'AskUserQuestion' || tool === 'request_user_input';
        const known = new Set(['id', 'approved', 'decision', 'updatedInput', 'reason', 'mode', 'allowTools', 'policyGrant', 'receivedAt', 'channelClaim']);
        const owningTurn = turn ?? this.inputToolTurns.get(id) ?? null;
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !known.has(key))
            || ('updatedInput' in value && (typeof value.updatedInput !== 'object' || value.updatedInput === null || Array.isArray(value.updatedInput)))
            || ('reason' in value && typeof value.reason !== 'string')) {
            const affectedTurn = owningTurn ?? this.inputEvidence.currentTurn();
            if (affectedTurn) this.inputEvidence.incomplete('unknown-permission-shape', affectedTurn);
        }
        const textual = value && (Object.hasOwn(value, 'updatedInput') || (typeof value.reason === 'string' && value.reason.length > 0));
        if (!question && !textual) return () => undefined;
        const attempt = this.inputEvidence.attempt(question ? 'question-answer' : 'permission-text', turn ?? this.inputToolTurns.get(id) ?? null);
        return (state = 'accepted') => attempt.settle(state);
    }
    /** Permission prompts waiting for their tool call's turn to be mapped. */
    private readonly pendingChannelPermissionBinds = new Map<string, (context: {
        turnId: string; channelRequestId: string | null; runtimeId: string;
    }) => void>();
    private metadata: Metadata | null;
    private metadataVersion: number;
    // Set synchronously the moment a summary (title) message passes through this
    // client, so callers can tell "a title was already chosen this run" without
    // waiting for the async updateMetadata socket round-trip to reflect it.
    private summarySent: boolean = false;
    private agentState: AgentState | null;
    private agentStateVersion: number;
    private socket: Socket<ServerToClientEvents, ClientToServerEvents>;
    private pendingMessages: UserMessage[] = [];
    private pendingMessageCallback: ((message: UserMessage) => void) | null = null;
    private pendingFileEvents: FileEventMessage[] = [];
    private pendingFileEventCallback: ((data: FileEventMessage) => void) | null = null;
    private blobKey: Uint8Array | null = null;
    /**
     * In-flight attachment download promises that belong to the *current*
     * (not-yet-drained) batch. Each promise resolves to the decoded blob (or
     * null on failure), so per-message ownership is intrinsic — there is no
     * shared push-array between batches that a late download could leak into.
     */
    private pendingDownloads: Promise<{ data: Uint8Array; mimeType: string; name: string } | null>[] = [];
    readonly rpcHandlerManager: RpcHandlerManager;
    private readonly agentStateWrites: SessionStateWrites;
    private readonly metadataWrites: SessionStateWrites;
    private encryptionKey: Uint8Array;
    private encryptionVariant: 'legacy' | 'dataKey';
    /** 예약된 다음 dial. non-null 이면 재연결 cadence 가 돌고 있다는 뜻이다. */
    private reconnectInterval: NodeJS.Timeout | null = null;
    /** 마지막 성공 연결 이후 연속 dial 횟수. 백오프 계산용. */
    private reconnectAttempts = 0;
    /**
     * 응답을 기다리는 `socket.connect()` 가 발사된 시각. 대기 중인 dial 이 없으면 null.
     *
     * specs/machine-socket-duplicate-registration/ — apiMachine 과 같은 결함이다.
     * 기존 cadence 는 직전 dial 의 성패와 무관하게 3초마다 connect() 를 다시 불렀고,
     * 핸드셰이크가 느린 구간에서 여러 dial 이 겹쳐 성립해 서버가 같은 세션의 소켓을
     * 여러 개 들고 있게 됐다.
     */
    private reconnectDialStartedAt: number | null = null;
    /**
     * close() 로 의도적으로 끝낸 세션인가.
     *
     * 2026-09-05 프로덕션 — 리뷰 워커가 turn 을 끝내고 정리까지 마쳤는데
     * (sendSessionDeath → flush → close → client.disconnect → happyServer.stop)
     * 프로세스가 2시간 11분 살아남았다. close() 의 socket.close() 가 'disconnect'
     * 핸들러를 깨우고, 그 핸들러가 startSmartReconnect() 를 걸어 1초 뒤 소켓이 다시
     * 붙는다. 살아있는 소켓이 이벤트 루프를 붙잡아 run-once 세션이 끝나지 못했고,
     * 그 프로세스가 worktree 를 점유해 그 저장소의 리뷰 큐가 통째로 멈췄다.
     */
    private closed = false;
    private ignoreArchiveSignal = false;
    private syncFatalHandled = false;
    // Durable session-end event log baseline, captured on first connect.
    // null = baseline unavailable (fetch failed) → reconnect rechecks disabled.
    private sessionEndSeqBaseline: number | null = null;
    private hasConnectedOnce = false;
    // While a reconnect recheck is deciding whether the session was archived
    // during the disconnect, keepalives are suppressed — they set active=true
    // server-side and would mask the very state the recheck is reading.
    private archiveRecheckPending = false;
    private skipInitialMessages = false;
    private skipExistingMessagesThroughSeq: number | null = null;
    private skippedInitialMessageSeqs = new Set<number>();
    private claudeSessionProtocolState: ClaudeSessionProtocolState = {
        onBackgroundInputLaunch: (id, turn) => this.inputEvidence.rememberBackground(id, turn),
        onBackgroundInputRearm: (ids, reasons, nextTurn) => this.inputEvidence.rearmBackground(ids, reasons, nextTurn),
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
    private lastSeq = 0;
    private shutdownReceiveSeq: number | null = null;
    private inputDeliveryDepth = 0;
    private runtimeProcessedSeqCap: number | null = null;
    private pendingOutbox: Array<{ content: string; localId: string; confirmStorage: (confirmed: boolean) => void }> = [];
    private readonly storageBarrier = new SessionStorageBarrier();
    private unconfirmedOutbox: typeof this.pendingOutbox = [];
    private outboxRequest: AbortController | null = null;
    private outboxInFlightCount = 0;
    private outboxPaused = false;
    private outboxRetryTimer: ReturnType<typeof setTimeout> | null = null;
    private outboxRetryDelayMs = 1000;
    private stateWritesPaused = false;
    private stateRetryDelayMs = 1000;
    private stateRetryTimer: ReturnType<typeof setTimeout> | null = null;
    private shutdownStorageDeadline: number | null = null;
    private shutdownStorageFlush: Promise<StorageConfirmation> | null = null;
    private readonly sendSync: InvalidateSync;
    /**
     * Callers waiting for a specific message to be acknowledged. Registered
     * before the message is enqueued, because a flush can start immediately
     * afterwards and a waiter added later would miss its own acknowledgement.
     */
    private readonly messageAckWaiters = new Map<string, {
        settle: (outcome: MessageAckOutcome) => void;
        timer: ReturnType<typeof setTimeout>;
    }>();
    private readonly receiveSync: InvalidateSync;
    private receivePollInterval: NodeJS.Timeout | null = null;
    private receivePollDelayMs = 5000;
    private receivePollTicksRemaining = 1;
    private currentThinking = false;
    private openToolCallIds = new Set<string>();
    private openAskUserQuestionIds = new Set<string>();
    private openAskUserQuestionTurnIds = new Map<string, string>();
    private lastDaemonRuntimeReport: {
        thinking: boolean;
        hasOpenToolCall: boolean;
        pendingUserInput: boolean;
        reportedAt: number;
    } | null = null;
    private daemonRuntimeReportSeq = 0;
    private daemonRuntimeReportsInFlight = 0;
    private daemonRuntimeReportOwed = false;
    private currentMode: 'local' | 'remote' = 'remote';
    private lastUserInteractionAt: number | undefined;
    private lastTurnEndAt: number | undefined;
    /** aplus-dev-studio-desktop#2111 — which turn a background process belongs to (see sessionBackgroundProcesses). */
    private readonly turns = createTurnSequence();
    private assistantTurns = 0;
    private providerTokens = 0;
    private providerUsageEventIds = new Set<string>();
    private aiPlanTierSource: AiPlanTierSource | null = null;
    private readonly claudeTurnUsage = new ClaudeTurnUsageTracker();
    private readonly claudeStreamedUsage = new ClaudeStreamedUsage();
    private readonly providerUsageDelivery: ProviderUsageDelivery;
    private readonly runtimeAccount = new ClaudeRuntimeAccountPublisher(() => this.sessionId, frame => this.emitSessionStream(frame));
    private personalClaudeFallback: Parameters<ClaudeRuntimeAccountPublisher['update']>[1];
    setPersonalClaudeFallback(value: Parameters<ClaudeRuntimeAccountPublisher['update']>[1]) { this.personalClaudeFallback = value; }
    setClaudeRuntimeAccount(binding: string | undefined) { if (!this.closed) this.runtimeAccount.update(binding, this.personalClaudeFallback); }
    private readonly contextUsage = new ClaudeContextUsageTracker((snapshot) => {
        this.contextUsageTakeDownRepeats = this.contextUsage.hasValue() ? 0 : CONTEXT_USAGE_TAKE_DOWN_REPEATS;
        this.emitSessionStream(snapshot);
        this.syncContextUsageResend();
    });
    private contextUsageResendTimer: ReturnType<typeof setInterval> | null = null;
    private contextUsageTakeDownRepeats = 0;
    private lastClaudeTurnResultUuid: string | null = null;
    private inputObservedForNextTurn = false;
    private launchedBackgroundJob = false;
    /** Whether `scode`'s native Codex screen is attached (Saycode Desktop specs/terminal-native-agent); unset otherwise. */
    private terminalScreen: boolean | undefined;
    /** The turn answering a daemon-delivered scheduled prompt (Saycode specs/_archive/automation-result-delivery). */
    private readonly automationTurns = new AutomationTurnTracker();
    /** The daemon may hold a usage limit for this conversation, from this process or an earlier one. */
    private usageLimitMayBeHeld = true;
    /** A temporary API failure is waiting to be retried by the engine (specs claude-transient-retry). */
    private transientRetryPending = false;
    /** The waiting retry was just dispatched, so its turn answers a carried scheduled run. */
    private transientRetryDispatched = false;
    /**
     * Set only when the caller says so.
     *
     * Never inferred from the shape of the token or the key: a mode guessed
     * from a credential is a mode that changes when the credential format
     * does, and this one decides whether redirects are followed.
     */
    private readonly managed: ManagedCredentialMode | null;

    /** The origin this client is allowed to talk to, when it is a managed one. */
    getManagedOrigin(): string | null {
        return this.managed?.serverOrigin ?? null;
    }

    /**
     * Desktop P0a §4.5 owner-relay-v1 call over the existing rpc-call protocol, sealed with this
     * session's key (T1c-b2 H2). One attempt, 20s deadline; the key and remote errors stay here.
     */
    async callOwnerRelay(method: string, request: unknown, signal: AbortSignal): Promise<unknown> {
        if (!/^owner-relay-v1:[A-Za-z0-9_-]{16,128}$/.test(method)) throw new Error('invalid-owner-relay-method');
        // p0a §4.5: only the source session's DEK, never the legacy/account key, and the existing RPC binding
        // (method, scope = this source session, issuedAt, nonce) so the receiver can refuse replays and cross-method use.
        if (this.encryptionVariant !== 'dataKey') throw new Error('owner-relay-unavailable');
        signal.throwIfAborted();
        const nonce = randomBytes(16).toString('base64');
        const bound = bindRpcRequest({ method, scope: this.sessionId, params: request, issuedAt: Date.now(), nonce });
        const params = encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, bound));
        const response = await this.socket.timeout(20_000).emitWithAck('rpc-call', { method, params });
        signal.throwIfAborted();
        let opened: unknown = null;
        try {
            if (response?.ok && typeof response.result === 'string') opened = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(response.result));
        } catch { opened = null; }
        const reply = readBoundRpcResponse(opened, nonce);
        if (!reply.ok || reply.result === null || reply.result === undefined) throw new Error('owner-relay-unavailable');
        return reply.result;
    }

    constructor(token: string, session: Session, managed?: ManagedCredentialMode, private readonly options: ApiSessionClientOptions = {}) {
        super()
        for (const value of [options.storageHighWaterBytes, options.storageHighWaterWrites]) {
            if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) throw new Error('Invalid storage high water mark');
        }
        const storage = options.trackShutdownStorage ? this.storageBarrier : null;
        this.metadataWrites = new SessionStateWrites(storage, () => logger.warn('[API] Metadata storage could not be confirmed'), () => this.canWriteSessionState(), () => this.scheduleStateRetry());
        this.agentStateWrites = new SessionStateWrites(storage, () => logger.warn('[API] Agent state storage could not be confirmed'), () => this.canWriteSessionState(), () => this.scheduleStateRetry());
        this.token = token;
        // Before the socket, before the handlers, before anything is sent.
        //
        // Every request below is built from `configuration.serverUrl`, which
        // is process-wide and not this client's to own. A managed client that
        // accepted a mismatch would put its scoped bearer wherever that value
        // points — including the socket, which the constructor opens — and no
        // check after the fact can recall it. Agreement is required up front
        // rather than assumed to hold in some later configuration.
        //
        // What is kept is the *canonical* origin, not the text that was
        // handed in. `HTTPS://Relay.test:443/` names the same origin as
        // `https://relay.test` and is accepted as such, so storing the raw
        // spelling would then fail every `URL.origin` comparison against it —
        // the client would admit itself and refuse the very server it was
        // configured for.
        this.managed = managed ? { serverOrigin: assertManagedServerOrigin(managed) } : null;
        this.sessionId = session.id;
        this.inputGate = new HubInputGate(session.id, this.runtimeId, Boolean(this.managed));
        this.metadata = session.metadata;
        this.metadataVersion = session.metadataVersion;
        this.agentState = session.agentState;
        this.agentStateVersion = session.agentStateVersion;
        this.encryptionKey = session.encryptionKey;
        this.encryptionVariant = session.encryptionVariant;
        this.providerUsageDelivery = new ProviderUsageDelivery({
            isConnected: () => this.socket.connected,
            emit: (event, ack) => { this.socket.timeout(PROVIDER_USAGE_ACK_TIMEOUT_MS).emit('provider-usage-report', event, ack); },
        }, options.providerUsageStore);
        this.sendSync = new InvalidateSync(() => this.flushOutbox(), (e) => this.onSyncFatal('send', e));
        this.receiveSync = new InvalidateSync(() => this.fetchMessages(), (e) => this.onSyncFatal('receive', e));

        // Initialize RPC handler manager
        this.rpcHandlerManager = new RpcHandlerManager({
            scopePrefix: this.sessionId,
            encryptionKey: this.encryptionKey,
            encryptionVariant: this.encryptionVariant,
            // aplus-dev-studio specs/e2ee-machine-control-boundary R19.
            requireBoundRequests: configuration.machineControl === 'strict',
            logger: (msg, data) => logger.debug(msg, data)
        });
        registerCommonHandlers(this.rpcHandlerManager, this.metadata.path, {
            childEnvBoundary: 'in-session',
            ...(isAutomationExecutionSessionId(this.sessionId) ? { processExecution: 'disabled' as const } : {}),
            machineRun: { profileRegistry: TRUSTED_MACHINE_RUN_PROFILE_REGISTRY, managedTools: hostManagedMachineTools(configuration.happyHomeDir) },
            ...(options.withFilesystemMutation ? { withFilesystemMutation: options.withFilesystemMutation } : {}),
            ...(options.admitSubprocess ? { admitSubprocess: options.admitSubprocess } : {}),
        });
        // aplus-dev-studio-desktop#2111 — stops only what this session's runtime recorded at spawn.
        registerCleanBackgroundProcessesHandler(this.rpcHandlerManager, this.sessionId);

        //
        // Create socket
        //

        // The managed origin, where there is one: the constructor already
        // refused to exist unless it matches the configured server, and the
        // HTTP calls below already read it, so naming it here keeps the socket
        // on the same axis instead of a second source that can drift.
        this.socket = io(this.managed?.serverOrigin ?? configuration.serverUrl, {
            auth: {
                token: this.token,
                clientType: 'session-scoped' as const,
                sessionId: this.sessionId,
                happyClient: `cli-coding-session/${configuration.currentCliVersion}`
            },
            /*
             * Two socket servers share the port: the ordinary one verifies
             * account tokens, the managed one verifies scoped runner grants.
             * A managed child carries a grant, so the ordinary path drops its
             * token through to `auth.verifyToken` and rejects it — every three
             * seconds, forever. The path is the server's wire format
             * (`managedSocketPath.ts`), so this side is the one that matches
             * it; it is written out here rather than imported because the
             * server is not a dependency of this package.
             */
            path: this.managed ? '/v1/managed-updates' : '/v1/updates',
            reconnection: false,
            transports: ['websocket'],
            withCredentials: true,
            autoConnect: false
        });

        //
        // Handlers
        //

        this.socket.on('connect', () => {
            logger.debug('Socket connected successfully');
            this.stateRetryDelayMs = 1000;
            this.resumeStateWrites();
            this.providerUsageDelivery.resume();
            // dial 성공: cadence 를 끝내고 백오프를 첫 단계로 되돌린다.
            this.stopSmartReconnect();
            this.reconnectAttempts = 0;
            this.rpcHandlerManager.onSocketConnect(this.socket);
            this.startReceivePolling();
            this.receiveSync.invalidate();
            // Volatile frames sent while the socket was down were dropped; the snapshot repairs them.
            this.resendContextUsage();
            this.runtimeAccount.resend();
            // The 'archived' ephemeral is transient: archived-while-disconnected
            // is invisible to the handlers below (and archive keeps the session
            // row, so the message sync never 404s either). The durable
            // session-end event log covers that gap — baseline it on first
            // connect, recheck it on every reconnect.
            if (!this.hasConnectedOnce) {
                this.hasConnectedOnce = true;
                void this.initSessionEndBaseline();
            } else {
                this.archiveRecheckPending = true;
                void this.recheckArchivedWhileDisconnected();
            }
        })

        // Set up global RPC request handler
        this.socket.on('rpc-request', createRpcRequestListener({
            handleRequest: (data) => this.rpcHandlerManager.handleRequest(data),
            logger: (message) => logger.debug(`[API] ${message}`),
        }))

        this.socket.on('disconnect', (reason) => {
            logger.debug(`[API] Socket disconnected: ${reason}`);
            this.storageBarrier.interrupt('disconnected');
            // dial 이 (성공 후든 핸드셰이크 중이든) 끝났다는 신호. 다음 tick 이
            // in-flight 예산을 기다리지 않고 바로 dial 할 수 있게 지운다.
            this.reconnectDialStartedAt = null;
            this.rpcHandlerManager.onSocketDisconnect();
            this.stopReceivePolling();
            this.startSmartReconnect();
        })

        this.socket.on('connect_error', (error) => {
            logger.debug('[API] Socket connection error:', error);
            // dial 이 실패로 결말난 경로.
            this.reconnectDialStartedAt = null;
            this.rpcHandlerManager.onSocketDisconnect();
            this.stopReceivePolling();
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
                    if (this.shutdownReceiveSeq !== null) return;
                    // A work machine generation that froze can still hold this socket. Its input comes
                    // only through the read the server authorizes per request (refused once frozen).
                    if (this.disposeWorkMachineCredential) {
                        this.receiveSync.invalidate();
                        return;
                    }
                    this.receivePollDelayMs = ApiSessionClient.RECEIVE_POLL_INTERVAL_MS;
                    this.receivePollTicksRemaining = 1;
                    const messageSeq = data.body.message?.seq;
                    const isSkippedCatchupMessage =
                        typeof messageSeq === 'number' && this.skippedInitialMessageSeqs.delete(messageSeq);
                    if (
                        typeof messageSeq !== 'number'
                        || (messageSeq !== this.lastSeq + 1 && !isSkippedCatchupMessage)
                        || data.body.message.content.t !== 'encrypted'
                    ) {
                        this.receiveSync.invalidate();
                        return;
                    }
                    const body = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(data.body.message.content.c));
                    logger.debug('[SOCKET] [UPDATE] Decrypted message', {
                        role: typeof (body as { role?: unknown })?.role === 'string'
                            ? (body as { role: string }).role
                            : 'unknown',
                        contentType: typeof (body as { content?: { type?: unknown } })?.content?.type === 'string'
                            ? (body as { content: { type: string } }).content.type
                            : 'unknown',
                    });
                    const messageId = data.body.message.id;
                    this.deliverInput(() => this.routeIncomingMessage(body, messageId, messageSeq));
                    this.lastSeq = Math.max(this.lastSeq, messageSeq);
                } else if (data.body.t === 'update-session') {
                    if (data.body.metadata && data.body.metadata.version > this.metadataVersion) {
                        this.metadata = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(data.body.metadata.value));
                        this.metadataVersion = data.body.metadata.version;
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
                    }
                } else if (data.body.t === 'update-machine') {
                    // Session clients shouldn't receive machine updates - log warning
                    logger.debug(`[SOCKET] WARNING: Session client received unexpected machine update - ignoring`);
                } else {
                    // If not a user message, it might be a permission response or other message type
                    this.emit('message', data.body);
                }
            } catch (error) {
                logger.debug('[SOCKET] [UPDATE] [ERROR] Error handling update', { error });
            }
        });

        // Session archived from web/mobile via the /archive endpoint. That path
        // flips server-side `active` but does not stamp lifecycleState into the
        // (E2E-encrypted) metadata, so the metadata-based archive trigger above
        // never fires for it. The server now sends an activity ephemeral with
        // reason='archived' to this session's connection — exit on it so we stop
        // instead of retrying the now-404 message endpoint forever.
        this.socket.on('ephemeral', (data) => {
            try {
                if (data?.type === 'activity' && data.id === this.sessionId && data.reason === 'archived') {
                    if (this.ignoreArchiveSignal) {
                        logger.debug('[SOCKET] Session archived (ephemeral) but suppressed for reconnect');
                        this.ignoreArchiveSignal = false;
                    } else {
                        logger.debug('[SOCKET] Session archived (ephemeral), exiting...');
                        this.emit('archived');
                    }
                }
            } catch (error) {
                logger.debug('[SOCKET] [EPHEMERAL] [ERROR] Error handling ephemeral', { error });
            }
        });

        // DEATH
        this.socket.on('error', (error) => {
            logger.debug('[API] Socket error:', error);
        });

        //
        // Connect (after short delay to give a time to add handlers)
        //

        this.socket.connect();
    }

    /** Pure admission check; accepted async callbacks and turns need their own runtime gate. */
    canFreezeInboundMessagesForShutdown(): boolean {
        return this.options.trackShutdownStorage === true && !this.closed && !this.syncFatalHandled
            && this.inputDeliveryDepth === 0 && this.pendingMessages.length === 0
            && this.pendingFileEvents.length === 0 && this.pendingDownloads.length === 0;
    }

    /** Permanent for this API instance. Stops durable input, not ACKs, state updates or control RPCs. */
    freezeInboundMessagesForShutdown(): boolean {
        if (this.shutdownReceiveSeq !== null) return true;
        if (!this.canFreezeInboundMessagesForShutdown()) return false;
        this.shutdownReceiveSeq = this.lastSeq;
        this.stopReceivePolling();
        // Best effort only; the future daemon receipt must persist this boundary explicitly.
        this.reportDaemonRuntime(this.currentThinking, true);
        return true;
    }

    private deliverInput(callback: () => void): void {
        this.inputDeliveryDepth += 1;
        try { callback(); }
        finally { this.inputDeliveryDepth -= 1; }
    }

    onUserMessage(callback: (data: UserMessage) => void) {
        this.pendingMessageCallback = callback;
        while (this.shutdownReceiveSeq === null && this.pendingMessages.length > 0) {
            this.deliverInput(() => {
                const message = this.pendingMessages.shift()!;
                if (this.admitInput(this.queueInput(message))) callback(message);
            });
        }
    }

    onFileEvent(callback: (data: FileEventMessage) => void) {
        this.pendingFileEventCallback = callback;
        while (this.shutdownReceiveSeq === null && this.pendingFileEvents.length > 0) {
            this.deliverInput(() => callback(this.pendingFileEvents.shift()!));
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

    private async requestAttachmentUpload(filename: string, size: number): Promise<AttachmentUploadResult> {
        const base = this.managed ? this.managed.serverOrigin : configuration.serverUrl;
        const response = await axios.post<AttachmentUploadResult>(
            `${base}/v1/sessions/${encodeURIComponent(this.sessionId)}/attachments/request-upload`,
            { filename, size },
            {
                headers: this.authHeaders(),
                timeout: 30000,
                // Managed: a redirect would carry the bearer somewhere this
                // client never agreed to send it.
                ...(this.managed ? { maxRedirects: 0 } : {}),
            },
        );

        const upload = response.data;
        if (
            !upload
            || typeof upload.ref !== 'string'
            || typeof upload.uploadUrl !== 'string'
            || (upload.method !== undefined && upload.method !== 'PUT' && upload.method !== 'POST')
        ) {
            throw new Error('request-upload returned an invalid response');
        }

        const method = upload.method ?? 'PUT';
        if (this.managed) {
            // The relay contract: this server, this session, a plain PUT. A
            // presigned POST would carry its own authority to another origin.
            if (method !== 'PUT') {
                throw new Error('managed upload must be a PUT to the relay');
            }
            assertManagedAttachmentUrl(upload.uploadUrl, this.managed, this.sessionId);
        }

        return { ...upload, method };
    }

    private async uploadEncryptedAttachmentBlob(upload: AttachmentUploadResult, encrypted: Uint8Array): Promise<void> {
        if (upload.method === 'POST') {
            const { body, boundary } = buildMultipartUploadBody(upload.formFields, encrypted);
            await axios.post(upload.uploadUrl, body, {
                headers: {
                    'Content-Type': `multipart/form-data; boundary=${boundary}`,
                },
                timeout: 60000,
                maxBodyLength: 10 * 1024 * 1024,
            });
            return;
        }

        const headers: Record<string, string> = {
            'Content-Type': 'application/octet-stream',
        };
        if (this.managed) {
            assertManagedAttachmentUrl(upload.uploadUrl, this.managed, this.sessionId);
            headers.Authorization = `Bearer ${this.token}`;
        } else if (upload.uploadUrl.startsWith(configuration.serverUrl)) {
            headers.Authorization = `Bearer ${this.token}`;
        }

        await axios.put(upload.uploadUrl, Buffer.from(encrypted), {
            headers,
            timeout: 60000,
            maxBodyLength: 10 * 1024 * 1024,
            ...(this.managed ? { maxRedirects: 0 } : {}),
        });
    }

    async uploadLocalImageAttachmentEnvelope(
        attachment: LocalImageAttachment,
        opts: Pick<CreateEnvelopeOptions, 'id' | 'time' | 'claudeUuid' | 'codexItemId'> = {},
    ): Promise<SessionEnvelope> {
        const blobKey = await this.getBlobKey();
        const encrypted = encryptBlob(attachment.data, blobKey);
        const upload = await this.requestAttachmentUpload(attachment.name, encrypted.length);
        await this.uploadEncryptedAttachmentBlob(upload, encrypted);

        return createEnvelope('user', {
            t: 'file',
            ref: upload.ref,
            name: attachment.name,
            size: attachment.data.length,
            mimeType: attachment.mimeType,
        }, opts);
    }

    /**
     * Download an encrypted attachment blob via the request-download flow:
     * POST /request-download → { downloadUrl } → GET downloadUrl. Local mode
     * downloadUrl points back at our server (Bearer required); S3 mode is a
     * presigned URL that does not accept extra headers.
     */
    async downloadAttachment(ref: string): Promise<Uint8Array> {
        const base = this.managed ? this.managed.serverOrigin : configuration.serverUrl;
        const requestUrl = `${base}/v1/sessions/${this.sessionId}/attachments/request-download`;
        const requestRes = await axios.post(
            requestUrl,
            { ref },
            {
                headers: { 'Authorization': `Bearer ${this.token}`, 'Content-Type': 'application/json' },
                timeout: 30000,
                // Both metadata calls, not only the blob transfers: a redirect
                // on this one carries the bearer just as far.
                ...(this.managed ? { maxRedirects: 0 } : {}),
            },
        );
        const downloadUrl = requestRes.data?.downloadUrl;
        if (typeof downloadUrl !== 'string') {
            throw new Error('request-download returned no downloadUrl');
        }

        const headers: Record<string, string> = {};
        if (this.managed) {
            assertManagedAttachmentUrl(downloadUrl, this.managed, this.sessionId);
            headers['Authorization'] = `Bearer ${this.token}`;
        } else if (downloadUrl.startsWith(configuration.serverUrl)) {
            headers['Authorization'] = `Bearer ${this.token}`;
        }
        const response = await axios.get(downloadUrl, {
            headers,
            responseType: 'arraybuffer',
            timeout: 60000,
            // BYOS follows a presigned redirect; managed never does.
            maxRedirects: this.managed ? 0 : 5,
            maxContentLength: 10 * 1024 * 1024,
        });
        return new Uint8Array(response.data);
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
     * Track an attachment download whose promise resolves to the decoded blob
     * (or null on failure). The download stays in the current batch until the
     * next drainAttachmentsForUserMessage call swaps the bucket out — file
     * events that arrive after the swap go into a fresh bucket bound to the
     * next user-text message.
     */
    trackAttachmentDownload(promise: Promise<{ data: Uint8Array; mimeType: string; name: string } | null>): void {
        this.pendingDownloads.push(promise);
    }

    /**
     * Atomically claim every download started before this call, wait for them
     * to resolve, and return the successful ones. The swap-then-await order
     * guarantees that a late-arriving file event cannot leak into this batch.
     */
    async drainAttachmentsForUserMessage(): Promise<Array<{ data: Uint8Array; mimeType: string; name: string }>> {
        const downloads = this.pendingDownloads;
        this.pendingDownloads = [];
        if (downloads.length === 0) return [];
        const results = await Promise.all(downloads);
        return results.filter((x): x is { data: Uint8Array; mimeType: string; name: string } => x !== null);
    }

    private readonly sessionPrompt = new SessionPrompt();

    /** Restore a queued reference after restart without replaying the row or advancing the input cursor. */
    async resolveSessionPrompt(message: UserMessage): Promise<string | undefined | null> {
        const advertise = (sessionPrompt: string) => this.updateMetadata(meta =>
            meta.sessionPromptUsed && meta.runtimeCapabilities?.sessionPrompt === sessionPrompt ? meta
                : { ...meta, sessionPromptUsed: true, runtimeCapabilities: { ...meta.runtimeCapabilities, sessionPrompt } },
        { skipUnchanged: true });
        try {
            return await this.sessionPrompt.resolve(message, async seq => {
                const { data } = await axios.get<V3GetSessionMessagesResponse>(
                    `${configuration.serverUrl}/v3/sessions/${encodeURIComponent(this.sessionId)}/messages`,
                    { params: { after_seq: seq - 1, limit: 1 }, headers: this.authHeaders(), timeout: 10000 },
                );
                const row = data.messages[0];
                if (row?.seq !== seq || row.content?.t !== 'encrypted') return;
                const body = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(row.content.c));
                return { ...UserMessageSchema.parse(body), serverSeq: row.seq };
            }, advertise);
        } catch {
            advertise('v1');
            // Only the queue consumer may end a turn. A previous turn can still have open tools.
            return null;
        }
    }

    private authHeaders() {
        return {
            'Authorization': `Bearer ${this.token}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`
        };
    }

    private routeIncomingMessage(message: unknown, serverMessageId?: string, serverSeq?: number) {
        const userResult = UserMessageSchema.safeParse(message);
        if (userResult.success) {
            if (isAutomationExecutionSessionId(this.sessionId)) {
                logger.warn('[API] Rejected external text for an isolated automation execution');
                return;
            }
            const incoming: UserMessage = serverMessageId
                ? { ...userResult.data, serverMessageId, serverSeq }
                : userResult.data;
            if (!this.admitInput(this.queueInput(incoming))) return;
            if (serverSeq !== undefined) this.workMachineStop?.ledger.routed(serverSeq, 'user');
            this.inputEvidence.cancelContinuation('replaced');
            const automationRunId = incoming.meta?.sentFrom === 'automation' ? automationRunIdFromLocalKey(incoming.localKey) : null;
            const userMessage = automationRunId
                ? { ...incoming, content: { ...incoming.content, text: buildScheduledRunPrompt(incoming.content.text, { at: Date.now() }) } }
                : incoming;
            const settledAutomationTurns = automationRunId
                ? this.automationTurns.arm(automationRunId)
                : this.automationTurns.userInput();
            for (const settled of settledAutomationTurns) this.reportAutomationTurn(settled);
            this.inputObservedForNextTurn = true;
            if (userMessage.meta?.sentFrom !== 'daemon') {
                this.lastUserInteractionAt = Date.now();
            }
            this.reportDaemonRuntime(this.currentThinking, true);
            if (this.pendingMessageCallback) {
                this.pendingMessageCallback(userMessage);
            } else {
                this.pendingMessages.push(userMessage);
            }
            return;
        }

        // Check for file events (image attachments from app)
        const fileResult = FileEventMessageSchema.safeParse(message);
        if (fileResult.success) {
            if (isAutomationExecutionSessionId(this.sessionId)) {
                logger.warn('[API] Rejected external attachment for an isolated automation execution');
                return;
            }
            const ev = fileResult.data.content.data.ev;
            if (serverSeq !== undefined) this.workMachineStop?.ledger.routed(serverSeq, 'file');
            logger.debug('[API] Received file event', {
                size: ev.size,
                hasMimeType: Boolean(ev.mimeType),
            });
            if (this.pendingFileEventCallback) {
                this.pendingFileEventCallback(fileResult.data);
            } else {
                this.pendingFileEvents.push(fileResult.data);
            }
            return;
        }

        this.emit('message', message);
    }

    private async fetchMessages() {
        if (this.shutdownReceiveSeq !== null) return;
        // On reconnect, skip only messages that existed before the agent reattached.
        const skipRouting = this.skipInitialMessages;
        const skipThroughSeq = this.skipExistingMessagesThroughSeq;
        if (skipRouting) {
            this.skipInitialMessages = false;
            this.skipExistingMessagesThroughSeq = null;
            logger.debug('[API] Reconnect mode: skipping existing messages through baseline seq', {
                sessionId: this.sessionId,
                skipThroughSeq,
            });
        }

        const initialSeq = this.lastSeq;
        let afterSeq = this.lastSeq;
        // aplus specs/work-machine-migration plan 5.1: drain refuses new turns but still lets the
        // generation read. A work machine session asks once per catch-up before a user message can
        // start a turn; refused, that message and everything after it stay for the next generation.
        // File events carry the next message's attachments, so they wait for that decision too: held
        // until the next row, never past the end of a catch-up.
        let turnPermitted = !this.permitWorkMachineTurn;
        let turnRefused = false;
        const heldFileEvents: Array<{ body: unknown; id: string; seq: number }> = [];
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

            // A request admitted before freeze may finish after it. Its rows stay durable for resume.
            if (this.shutdownReceiveSeq !== null) return;
            const messages = Array.isArray(response.data.messages) ? response.data.messages : [];
            let maxSeq = afterSeq;

            for (const message of messages) {
                if (message.seq > maxSeq) {
                    maxSeq = message.seq;
                }

                // A polling request can begin before a live socket update advances
                // lastSeq, then return the same durable message afterward. Re-check
                // the shared cursor at apply time so the message is routed once.
                if (message.seq <= this.lastSeq) {
                    continue;
                }

                const shouldSkipExistingMessage = skipRouting
                    && (skipThroughSeq === null || message.seq <= skipThroughSeq);
                if (shouldSkipExistingMessage) {
                    if (message.content?.t === 'encrypted') {
                        this.skippedInitialMessageSeqs.add(message.seq);
                    }
                    continue;
                }

                if (message.content?.t !== 'encrypted') {
                    continue;
                }

                try {
                    const body = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(message.content.c));
                    if (!turnPermitted && FileEventMessageSchema.safeParse(body).success) {
                        heldFileEvents.push({ body, id: message.id, seq: message.seq });
                        continue;
                    }
                    if (!turnPermitted && (heldFileEvents.length > 0 || UserMessageSchema.safeParse(body).success)) {
                        turnPermitted = await this.permitWorkMachineTurn!().then(() => true, () => false);
                        if (this.shutdownReceiveSeq !== null) return;
                        if (!turnPermitted) {
                            logger.debug('[API] Work machine turn not permitted; leaving the message for a later read', {
                                sessionId: this.sessionId,
                                seq: message.seq,
                            });
                            maxSeq = (heldFileEvents[0]?.seq ?? message.seq) - 1;
                            turnRefused = true;
                            break;
                        }
                    }
                    for (const held of heldFileEvents.splice(0)) this.deliverInput(() => this.routeIncomingMessage(held.body, held.id, held.seq));
                    this.deliverInput(() => this.routeIncomingMessage(body, message.id, message.seq));
                } catch (error) {
                    logger.debug('[API] Failed to decrypt fetched message', {
                        sessionId: this.sessionId,
                        seq: message.seq,
                        error
                    });
                }
            }

            this.lastSeq = Math.max(this.lastSeq, heldFileEvents.length > 0 ? heldFileEvents[0].seq - 1 : maxSeq);
            if (turnRefused) break;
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
        // Empty catch-ups back off; socket delivery stays immediate. Even after
        // prolonged inactivity, a lost socket update is recovered within 30s.
        this.receivePollDelayMs = this.lastSeq > initialSeq
            ? ApiSessionClient.RECEIVE_POLL_INTERVAL_MS
            : Math.min(this.receivePollDelayMs * 2, 30_000);
    }

    private static readonly MAX_OUTBOX_BATCH_SIZE = 50;
    private static readonly RECEIVE_POLL_INTERVAL_MS = 5000;

    private startReceivePolling() {
        this.stopReceivePolling();
        if (this.shutdownReceiveSeq !== null) return;
        this.receivePollDelayMs = ApiSessionClient.RECEIVE_POLL_INTERVAL_MS;
        this.receivePollTicksRemaining = 1;
        this.receivePollInterval = setInterval(() => {
            if (this.socket.connected && --this.receivePollTicksRemaining <= 0) {
                this.receivePollTicksRemaining = this.receivePollDelayMs / ApiSessionClient.RECEIVE_POLL_INTERVAL_MS;
                this.receiveSync.invalidate();
            }
        }, ApiSessionClient.RECEIVE_POLL_INTERVAL_MS);
        this.receivePollInterval.unref?.();
    }

    private stopReceivePolling() {
        if (!this.receivePollInterval) return;
        clearInterval(this.receivePollInterval);
        this.receivePollInterval = null;
    }

    /**
     * A message sync (send/receive) hit a permanently non-retryable error —
     * almost always a 404 after the session was deleted/archived server-side.
     * The InvalidateSync has already stopped itself; tear the whole session down
     * (same path as the archive signal) rather than leaving the process alive
     * with one dead sync direction silently dropping messages.
     */
    private onSyncFatal(which: 'send' | 'receive', error: unknown) {
        // Both syncs can fail near-simultaneously; only tear down once.
        if (this.syncFatalHandled) {
            return;
        }
        this.syncFatalHandled = true;
        // Nothing will be flushed after this, so no acknowledgement can arrive.
        this.settleAllMessageAcks('sync-failed');
        this.storageBarrier.fail('sync-failed');
        // A sync 404/410 is NOT proof the session row is gone: happy-server
        // returns the identical 404 for "row deleted" and "row exists under
        // another account" (2026-07-23 incident — the session was alive, the
        // credentials were mismatched), and the bounded retry in backoff has
        // already ruled out a transient lookup miss. Tear the session down
        // either way (this sync direction is dead), but NEVER stamp archive
        // from a 404 alone — archive is only confirmed by explicit signals
        // (archive ephemeral, durable session-end recheck). The session stays
        // resumable once the credential/server issue clears.
        const sessionUnreachable = isSessionGoneError(error);
        logger.debug(`[SOCKET] ${which} sync stopped on non-retryable error (sessionUnreachable=${sessionUnreachable}), exiting session without archive stamp:`, error);
        this.emit('archived', { stampArchive: false });
    }

    /**
     * Capture the newest durable session-end event seq at startup. Everything
     * at or below this seq predates this process (previous runs' graceful
     * deaths, an old archive before a resume) and must not trigger an exit.
     * Anything above it appeared while THIS process is alive — and since we
     * only send our own session-end during cleanup, a newer event means an
     * external archive/kill happened while our socket was down.
     * (specs/followups/session-archive-ephemeral-miss.md)
     */
    private async initSessionEndBaseline() {
        try {
            const response = await axios.get<V3GetSessionEventsResponse>(
                `${configuration.serverUrl}/v3/sessions/${encodeURIComponent(this.sessionId)}/events`,
                {
                    params: { type: 'session-end', order: 'desc', limit: 1 },
                    headers: this.authHeaders(),
                    timeout: 30000
                }
            );
            const events = Array.isArray(response.data.events) ? response.data.events : [];
            this.sessionEndSeqBaseline = events.length > 0 ? events[0].seq : 0;
            logger.debug('[API] session-end baseline captured', { baseline: this.sessionEndSeqBaseline });
        } catch (error) {
            // Leave the baseline null — reconnect rechecks stay disabled, which
            // fails safe (behaves exactly like before this feature existed).
            logger.debug('[API] Failed to capture session-end baseline, reconnect recheck disabled:', error);
        }
    }

    /**
     * After a reconnect, decide whether the session was archived/killed while
     * our socket was down (the transient 'archived' ephemeral would have been
     * missed). A session-end event newer than our baseline says someone ended
     * the session during our lifetime; `active === false` confirms it stayed
     * dead (an active session means it was legitimately revived — e.g. control
     * transfer — and the event is stale). Keepalives are gated via
     * archiveRecheckPending so our own presence pings can't flip active=true
     * back on mid-decision.
     */
    private async recheckArchivedWhileDisconnected() {
        try {
            if (this.sessionEndSeqBaseline === null || this.syncFatalHandled) {
                return;
            }
            const eventsResponse = await axios.get<V3GetSessionEventsResponse>(
                `${configuration.serverUrl}/v3/sessions/${encodeURIComponent(this.sessionId)}/events`,
                {
                    params: { type: 'session-end', after_seq: this.sessionEndSeqBaseline, limit: 100 },
                    headers: this.authHeaders(),
                    timeout: 30000
                }
            );
            const events = Array.isArray(eventsResponse.data.events) ? eventsResponse.data.events : [];
            if (events.length === 0) {
                return;
            }
            // Advance the baseline so a stale (revived) event can't re-trigger
            // on every later reconnect.
            this.sessionEndSeqBaseline = events.reduce((max, e) => Math.max(max, e.seq), this.sessionEndSeqBaseline);

            const lookupResponse = await axios.post<V2SessionLookupResponse>(
                `${configuration.serverUrl}/v2/sessions/lookup`,
                { ids: [this.sessionId] },
                { headers: this.authHeaders(), timeout: 30000 }
            );
            const record = Array.isArray(lookupResponse.data.sessions)
                ? lookupResponse.data.sessions.find((s) => s.id === this.sessionId)
                : undefined;
            if (record?.active === true) {
                logger.debug('[API] session-end seen during disconnect but session is active again (revived), ignoring');
                return;
            }
            if (this.ignoreArchiveSignal) {
                logger.debug('[API] Session archived while disconnected but suppressed for reconnect');
                this.ignoreArchiveSignal = false;
                return;
            }
            logger.debug('[API] Session was archived/killed while disconnected, exiting...');
            this.emit('archived');
        } catch (error) {
            // Recheck is best-effort: on any failure keep running (same
            // behavior as before this feature).
            logger.debug('[API] archived-while-disconnected recheck failed:', error);
        } finally {
            this.archiveRecheckPending = false;
        }
    }

    private async flushOutbox() {
        // Post in enqueue (oldest-first) order. The server assigns each
        // message's `seq` at insertion time, and every consumer (desktop,
        // mobile) renders messages sorted by that seq — it is the only
        // ordering signal they have. Posting newest-first (as this used to,
        // to surface "recent activity" sooner) permanently assigns the
        // *lowest* seq to the *newest* content once a backlog exceeds one
        // batch, silently corrupting render order for the rest of the
        // session's life. That backlog isn't hypothetical: FORK BACKFILL
        // (runClaude.ts) enqueues an entire historical transcript — hundreds
        // of messages — before the first flush ever runs. "Show recent
        // activity fast" is already handled correctly on the read side via
        // latest-first paginated loading (fetchLatestMessagesPage); nothing
        // needs the write path to reorder.
        while (this.pendingOutbox.length > 0) {
            if (this.outboxPaused) return;
            const remaining = this.shutdownStorageDeadline === null ? 60_000 : this.shutdownStorageDeadline - performance.now();
            if (remaining <= 0) return;
            const batchSize = Math.min(this.pendingOutbox.length, ApiSessionClient.MAX_OUTBOX_BATCH_SIZE);
            const batch = this.pendingOutbox.slice(0, batchSize);

            const request = new AbortController();
            this.outboxRequest = request;
            this.outboxInFlightCount = batch.length;
            let data: V3PostSessionMessagesResponse;
            try {
                const response = await axios.post<V3PostSessionMessagesResponse>(
                    `${configuration.serverUrl}/v3/sessions/${encodeURIComponent(this.sessionId)}/messages`,
                    { messages: batch.map(({ content, localId }) => ({ content, localId })) },
                    { headers: this.authHeaders(), timeout: Math.min(60_000, Math.max(1, Math.floor(remaining))), signal: request.signal },
                );
                data = response.data;
            } catch (error) {
                // A failed drain keeps the exact queue for an explicit retry; no fatal sync or implicit replay.
                if (request.signal.aborted) return;
                throw error;
            } finally {
                if (this.outboxRequest === request) { this.outboxRequest = null; this.outboxInFlightCount = 0; }
            }

            const messages = Array.isArray(data.messages) ? data.messages : [];
            const maxSeq = messages.reduce((acc, message) => (
                message.seq > acc ? message.seq : acc
            ), this.lastSeq);
            // An outgoing ACK must not jump over unseen input. Only a contiguous prefix
            // of confirmed rows from our own batch can advance a tracked receive cursor.
            if (!this.options.trackShutdownStorage) this.lastSeq = maxSeq;
            else if (this.shutdownReceiveSeq === null) {
                const ownSeqs = batch.flatMap(item => {
                    const ack = readMessageAck(messages, item.localId);
                    return ack.ok ? [ack.seq] : [];
                }).sort((a, b) => a - b);
                for (const seq of ownSeqs) {
                    if (seq <= this.lastSeq) continue;
                    if (seq !== this.lastSeq + 1) break;
                    this.lastSeq = seq;
                }
            }
            this.pendingOutbox.splice(0, batch.length);
            let unconfirmed = false;
            for (const item of batch) {
                if (readMessageAck(messages, item.localId).ok) item.confirmStorage(true);
                else if (this.options.trackShutdownStorage) { this.unconfirmedOutbox.push(item); unconfirmed = true; }
            }
            if (unconfirmed) {
                this.outboxPaused = true;
                this.storageBarrier.interrupt('unconfirmed-write');
                this.scheduleOutboxRetry();
            } else { this.outboxRetryDelayMs = 1000; }
            // Resolution rides the existing flush rather than a second POST, so
            // ordering against everything already queued is unchanged. Only the
            // localIds this batch actually carried are considered: a response
            // naming anything else must not confirm a message that has not been
            // sent yet.
            this.resolveMessageAcks(messages, new Set(batch.map((item) => item.localId)));
        }
    }

    /**
     * Waits for one enqueued message to be acknowledged by the server.
     *
     * Register before enqueuing. The returned promise always resolves: an
     * unobserved acknowledgement is an outcome, not an exception, and a
     * rejected promise nobody awaited would surface as an unhandled rejection.
     */
    awaitMessageAck(localId: string, deadlineMs: number): Promise<MessageAckOutcome> {
        if (this.messageAckWaiters.has(localId)) {
            throw new Error(`message ack waiter already registered for ${localId}`);
        }
        return new Promise<MessageAckOutcome>((resolve) => {
            const settle = (outcome: MessageAckOutcome) => {
                const entry = this.messageAckWaiters.get(localId);
                if (!entry) return;
                this.messageAckWaiters.delete(localId);
                clearTimeout(entry.timer);
                resolve(outcome);
            };
            const timer = setTimeout(() => settle({ ok: false, reason: 'deadline' }), deadlineMs);
            timer.unref?.();
            this.messageAckWaiters.set(localId, { settle, timer });
            // Registering after the session already died would otherwise wait
            // for a flush that will never run.
            if (this.closed) settle({ ok: false, reason: 'closed' });
            else if (this.syncFatalHandled) settle({ ok: false, reason: 'sync-failed' });
        });
    }

    private resolveMessageAcks(
        rows: ReadonlyArray<{ id: string; seq: number; localId: string | null }>,
        sentLocalIds: ReadonlySet<string>,
    ): void {
        if (this.messageAckWaiters.size === 0) return;
        for (const localId of [...this.messageAckWaiters.keys()]) {
            if (!sentLocalIds.has(localId)) continue;
            const ack = readMessageAck(rows, localId);
            // `absent` is not a verdict: this batch simply did not carry it,
            // and a later batch or the deadline decides.
            if (ack.ok) this.messageAckWaiters.get(localId)?.settle(ack);
            else if (ack.reason === 'contradictory-ack') {
                this.messageAckWaiters.get(localId)?.settle({ ok: false, reason: 'contradictory-ack' });
            }
        }
    }

    private settleAllMessageAcks(reason: 'closed' | 'sync-failed'): void {
        for (const localId of [...this.messageAckWaiters.keys()]) {
            this.messageAckWaiters.get(localId)?.settle({ ok: false, reason });
        }
    }

    private enqueueMessage(content: unknown, invalidate: boolean = true, localId?: string) {
        const encrypted = encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, content));
        this.pendingOutbox.push({
            content: encrypted,
            localId: localId ?? randomUUID(),
            confirmStorage: this.options.trackShutdownStorage ? this.storageBarrier.track(Buffer.byteLength(encrypted)) : () => {},
        });
        if (invalidate) {
            this.sendSync.invalidate();
        }
    }

    private enqueueSessionProtocolEnvelopes(
        envelopes: SessionEnvelope[],
        invalidate: boolean = true,
        localId?: string,
    ) {
        let pendingLocalId = localId;
        for (let i = 0; i < envelopes.length; i += 1) {
            const envelope = envelopes[i];
            const envelopeLocalId = pendingLocalId && envelope.role === 'user' && envelope.ev.t === 'text'
                ? pendingLocalId
                : undefined;
            this.enqueueSessionProtocolEnvelope(envelope, invalidate && i === envelopes.length - 1, envelopeLocalId);
            if (envelopeLocalId) pendingLocalId = undefined;
        }
    }

    private reportClaudeAssistantUsage(
        body: RawJSONLines & { type: 'assistant' },
        usage: Usage,
        quality: 'exact' | 'estimated',
        observedAiAuthSource?: ObservedAiAuthSource,
    ) {
        let sourceEventId: string | undefined;
        const rawMessage = body.message as { id?: unknown; model?: unknown };
        try {
            const rawTimestamp = (body as { timestamp?: unknown }).timestamp;
            const parsedTimestamp = typeof rawTimestamp === 'string'
                ? Date.parse(rawTimestamp)
                : rawTimestamp;
            const occurredAt = typeof parsedTimestamp === 'number' && Number.isFinite(parsedTimestamp)
                ? Math.floor(parsedTimestamp)
                : Date.now();
            const providerUsageEvent = createClaudeUsageEvent({
                sessionId: this.sessionId,
                occurredAt,
                messageId: typeof rawMessage.id === 'string' ? rawMessage.id : null,
                transcriptUuid: body.uuid,
                model: typeof rawMessage.model === 'string' ? rawMessage.model : null,
                usage,
                quality,
                observedAiAuthSource,
            });
            sourceEventId = providerUsageEvent.sourceEventId;
            this.sendProviderUsageEvent(providerUsageEvent);
            this.claudeTurnUsage.noteAssistant({
                usage,
                model: typeof rawMessage.model === 'string' ? rawMessage.model : null,
            });
        } catch (error) {
            logger.warn('[SOCKET] Failed to normalize provider usage data:', error);
        }

        try {
            this.sendUsageData(usage, typeof rawMessage.model === 'string' ? rawMessage.model : undefined, sourceEventId);
        } catch (error) {
            logger.debug('[SOCKET] Failed to send usage data:', error);
        }
    }

    private applyClaudeSessionMessageSideEffects(body: RawJSONLines, observedAiAuthSource?: ObservedAiAuthSource, usage: ClaudeMessageUsage = 'final') {
        this.noteClaudeContextUsage(body);
        // Replayed history restores context/summary but must not charge usage or seed the next turn tracker.
        if (usage !== 'historical' && body.type === 'assistant' && body.message?.usage) {
            const messageId = (body.message as { id?: unknown }).id;
            const report = (reported: Usage, final: boolean) =>
                this.reportClaudeAssistantUsage(body, reported, final ? 'exact' : 'estimated', observedAiAuthSource);
            if (usage === 'streaming' && typeof messageId === 'string') {
                this.claudeStreamedUsage.noteAssistant(messageId, body.message.usage, report);
            } else {
                report(body.message.usage, usage !== 'streaming');
            }
        }

        // Update metadata with summary if this is a summary message
        if (body.type === 'summary' && 'summary' in body && 'leafUuid' in body) {
            this.summarySent = true;
            this.updateMetadata((metadata) => ({
                ...metadata,
                summary: {
                    text: body.summary,
                    updatedAt: Date.now()
                }
            }));
        }
    }

    /**
     * Send message to session
     * @param body - Message body (can be MessageContent or raw content for agent messages)
     */
    /**
     * Declares that the next turn to open answers an external messenger request
     * (Saycode specs/desktop-messenger-channels).
     *
     * Called by the launcher at the moment it takes a batch off the queue, which is the only
     * point where "this work" and "that request" are both known. The mapper consumes it on the
     * `turn-start` it stamps, so an id set for a turn that never opens cannot leak onto a later
     * unrelated one. Passing null clears it, which is what an in-app batch does.
     */
    setPendingTurnRequestId(requestId: string | null): void {
        this.claudeSessionProtocolState.pendingRequestId = requestId;
    }

    /**
     * Binds a permission prompt to the turn **that contains its tool call**, whenever both facts
     * are known (Saycode specs/desktop-messenger-channels — R9).
     *
     * Order-independent on purpose. The SDK reads the assistant message and the permission
     * `control_request` off one transport loop but puts them on different paths —
     * `handleControlRequest` is dispatched without being awaited, and the message is enqueued into
     * a separate input stream our own loop drains — so either can be observed first. "Which turn
     * is current" would therefore sometimes name the previous turn, and a binding against the
     * previous turn accepts an answer aimed at it while refusing the right one.
     *
     * So this waits for membership rather than reading a moving value: whichever of the two
     * arrives second triggers the bind. Nothing is bound until then, which is the fail-closed
     * direction — an answer arriving early is refused as `unknown-request`.
     */
    bindChannelPermissionWhenKnown(
        toolCallId: string,
        apply: (context: { turnId: string; channelRequestId: string | null; runtimeId: string }) => void,
    ): void {
        const membership = toolCallTurnFor(this.claudeSessionProtocolState, toolCallId);
        if (membership) {
            apply({
                turnId: membership.turnId,
                channelRequestId: membership.requestId,
                runtimeId: this.runtimeId,
            });
            return;
        }
        // Bounded: one waiter per tool call, replaced rather than stacked, and dropped when the
        // turn it would have belonged to is mapped.
        this.pendingChannelPermissionBinds.set(toolCallId, apply);
        while (this.pendingChannelPermissionBinds.size > MAX_PENDING_CHANNEL_BINDS) {
            const oldest = this.pendingChannelPermissionBinds.keys().next();
            if (oldest.done) break;
            this.pendingChannelPermissionBinds.delete(oldest.value);
        }
    }

    /** Resolves waiters whose tool call has since been mapped to a turn. */
    private drainChannelPermissionBinds(): void {
        if (this.pendingChannelPermissionBinds.size === 0) return;
        for (const [toolCallId, apply] of [...this.pendingChannelPermissionBinds]) {
            const membership = toolCallTurnFor(this.claudeSessionProtocolState, toolCallId);
            if (!membership) continue;
            this.pendingChannelPermissionBinds.delete(toolCallId);
            apply({
                turnId: membership.turnId,
                channelRequestId: membership.requestId,
                runtimeId: this.runtimeId,
            });
        }
    }

    /**
     * Publishes the engine's authoritative final answer for an open or pending channel turn
     * (Saycode specs/desktop-messenger-channels — R14).
     *
     * A result with no preceding transcript opens its pending channel turn first. An in-app turn shows its
     * answer in the transcript, and adding a duplicate envelope for it would be noise on every
     * ordinary session. Silently does nothing otherwise, which is why callers can hand it every
     * result without checking first.
     */
    private reportAutomationTurn(result: AutomationTurnResult): void {
        void notifyDaemonAutomationTurnResult(this.sessionId, result).catch((error) => {
            logger.debug('[API] Scheduled turn result not reported', { error: String(error) });
        });
    }

    /**
     * Tells the daemon when this PC's own Claude login ran out, so schedules on this conversation wait for the reset
     * (Saycode specs/scheduled-usage-limit-hold). A session on a token of its own (an organization account, an API key)
     * says nothing about that login's limit, and organization accounts already move to another one by themselves. An
     * answer ends the wait whichever account gave it, and so does a failure of another kind: the limit did not stop that turn.
     */
    private reportUsageLimit(envelope: SessionEnvelope): void {
        const { ev } = envelope;
        if (envelope.role !== 'agent' || envelope.subagent || ev.t !== 'turn-end') return;
        const limited = ev.status === 'failed' && ev.failureReason === 'usage_limit' && ev.resetsAt !== undefined
            && !CLAUDE_AUTH_OVERRIDE_ENV_KEYS.some((key) => process.env[key]);
        const other = ev.status === 'completed' || (ev.status === 'failed' && ev.failureReason !== 'usage_limit');
        if (!limited && !(other && this.usageLimitMayBeHeld)) return;
        this.usageLimitMayBeHeld = limited;
        void notifyDaemonUsageLimit(this.sessionId, limited ? ev.resetsAt! : null).catch((error) => {
            logger.debug('[API] Usage limit not reported', { error: String(error) });
        });
    }

    /**
     * Whether the engine is waiting to retry a temporary API failure by itself. A wait that ends
     * without the retry being dispatched (stopped, replaced, given up) leaves a carried scheduled
     * run with no turn to settle it, so it is settled as the failure it was.
     */
    setTransientRetryPending(pending: boolean): void {
        this.transientRetryPending = pending;
        if (pending) {
            this.transientRetryDispatched = false;
            return;
        }
        // The launcher says whether the retry runs right after clearing the wait.
        setTimeout(() => {
            if (this.transientRetryPending || this.transientRetryDispatched) return;
            for (const settled of this.automationTurns.retryAbandoned()) this.reportAutomationTurn(settled);
        }, 0);
    }

    /**
     * The engine has no input waiting (Claude after a turn with an empty queue, Codex when idle).
     * Until it says so, a scheduled prompt behind other input is not tracked — see AutomationTurnTracker.
     */
    noteInputQueueEmpty(): void {
        this.automationTurns.inputQueueEmpty();
    }

    /** The waiting retry is being sent now; its turn settles any carried scheduled run. */
    noteTransientRetryDispatched(): void {
        this.transientRetryDispatched = true;
    }

    sendFinalAnswerForChannelTurn(text: string): void {
        // The same authoritative answer, for a scheduled prompt's turn (Saycode specs/_archive/automation-result-delivery).
        this.automationTurns.noteFinalAnswer(text);
        const mapped = mapClaudeChannelFinalAnswer(this.claudeSessionProtocolState, text);
        const turn = this.claudeSessionProtocolState.currentTurnId;
        const recordFinal = this.inputEvidenceSupported || isAutomationExecutionSessionId(this.sessionId);
        const envelopes = mapped.envelopes.length || !recordFinal || typeof text !== 'string' || !text.trim()
            ? mapped.envelopes : turn
                ? [createEnvelope('agent', { t: 'final-answer', text }, { turn })]
                : this.inputEvidenceSupported ? [this.inputEvidence.unmappedFinalEvidence()] : [];
        this.enqueueSessionProtocolEnvelopes(envelopes, false);
    }

    /** Every later turn of this session closes with a verdict, filled in as `missing` if none came. */
    enableStructuredOutputVerdicts(): void {
        this.claudeSessionProtocolState.structuredOutputVerdicts = true;
    }

    /** A structured-output session's verdict on the turn (specs/claude-cli-benchmark-followups R2). */
    sendStructuredOutput(envelope: StructuredOutputEnvelope): void {
        const mapped = mapClaudeStructuredOutput(this.claudeSessionProtocolState, envelope);
        this.enqueueSessionProtocolEnvelopes(mapped.envelopes, false);
    }

    /**
     * `observedAiAuthSource` is the remote run's own observation of its login
     * (src/claude/aiAuthObservation.ts), captured when the SDK message arrived.
     * It is an argument so that nothing else — a local-mode transcript line,
     * a later run — can pick it up.
     */
    sendClaudeSessionMessage(body: RawJSONLines, localId?: string, observedAiAuthSource?: ObservedAiAuthSource, usage: ClaudeMessageUsage = 'final') {
        const mapped = mapClaudeLogMessageToSessionEnvelopes(body, this.claudeSessionProtocolState);
        this.claudeSessionProtocolState.currentTurnId = mapped.currentTurnId;
        this.enqueueSessionProtocolEnvelopes(mapped.envelopes, true, localId);
        this.applyClaudeSessionMessageSideEffects(body, observedAiAuthSource, usage);
        // A `tool-call-start` may have just named the turn a waiting prompt belongs to.
        this.drainChannelPermissionBinds();
    }

    async sendClaudeSessionMessageFromLocalTranscript(body: RawJSONLines, options?: { historical?: boolean }): Promise<void> {
        const attachments = extractLocalTranscriptImageAttachments(body);
        if (attachments.length === 0) {
            this.sendClaudeSessionMessage(body, undefined, undefined, options?.historical ? 'historical' : 'final');
            return;
        }

        const closeMapped = closeClaudeTurnWithStatus(this.claudeSessionProtocolState, 'completed');
        this.claudeSessionProtocolState.currentTurnId = closeMapped.currentTurnId;
        this.enqueueSessionProtocolEnvelopes(closeMapped.envelopes, false);

        const claudeUuid = typeof (body as { uuid?: unknown }).uuid === 'string'
            ? (body as { uuid: string }).uuid
            : undefined;
        for (const attachment of attachments) {
            try {
                const envelope = await this.uploadLocalImageAttachmentEnvelope(attachment, { claudeUuid });
                this.enqueueSessionProtocolEnvelope(envelope, false);
            } catch (error) {
                logger.debug('[API] Failed to upload local Claude transcript image attachment', {
                    sessionId: this.sessionId,
                    name: attachment.name,
                    error,
                });
            }
        }

        const mapped = mapClaudeLogMessageToSessionEnvelopes(body, this.claudeSessionProtocolState);
        this.claudeSessionProtocolState.currentTurnId = mapped.currentTurnId;
        this.enqueueSessionProtocolEnvelopes(mapped.envelopes, mapped.envelopes.length > 0);
        if (mapped.envelopes.length === 0) {
            this.sendSync.invalidate();
        }
        this.applyClaudeSessionMessageSideEffects(body, undefined, options?.historical ? 'historical' : 'final');
    }

    private claudeUsageTranscript: { projectDir: string; sessionId: string; reader: ClaudeTranscriptUsageReader } | null = null;
    private claudeUsageReconciliation: Promise<void> | null = null;

    setClaudeUsageTranscript(projectDir: string, sessionId: string): void {
        if (this.claudeUsageTranscript?.projectDir === projectDir && this.claudeUsageTranscript.sessionId === sessionId) return;
        this.claudeUsageTranscript = { projectDir, sessionId, reader: new ClaudeTranscriptUsageReader(projectDir, sessionId) };
    }

    async reconcileClaudeTranscriptUsage(): Promise<void> {
        const previous = this.claudeUsageReconciliation ?? Promise.resolve();
        const work = previous.then(async () => {
            const source = this.claudeUsageTranscript;
            if (!source) return;
            try {
                for (const [id, usage] of await source.reader.read(this.claudeStreamedUsage.pendingIds())) {
                    this.claudeStreamedUsage.noteTranscriptFinal(id, usage);
                }
            } catch {
                // Diagnostic only: do not log transcript contents or interrupt the conversation.
                logger.warn('[usage] Claude transcript final usage unavailable; pending requests remain unconfirmed');
            }
        });
        this.claudeUsageReconciliation = work;
        await work;
        if (this.claudeUsageReconciliation === work) this.claudeUsageReconciliation = null;
    }

    async finishClaudeUsageExecution(): Promise<void> {
        await this.reconcileClaudeTranscriptUsage();
        const unresolved = this.claudeStreamedUsage.pendingIds().size;
        if (unresolved > 0) logger.warn(`[usage] Claude execution ended with ${unresolved} request(s) without confirmed final usage; reporting observed estimates`);
        this.claudeStreamedUsage.drain();
    }

    /** The SDK's partial stream: where the usage a response ended on arrives (src/usage/claudeStreamedUsage.ts). */
    noteClaudeStreamEvent(message: { parent_tool_use_id: string | null; event: unknown }): void {
        this.claudeStreamedUsage.noteStreamEvent(message);
    }

    observeClaudeBackgroundInput(message: RawJSONLines): void {
        observeClaudeBackgroundInput(message, this.claudeSessionProtocolState);
    }

    /** A launch that died before its first message: fail its turn, opening one if none is open. */
    failClaudeLaunchTurn(failure?: SessionTurnFailure) {
        const mapped = failClaudeLaunchTurn(this.claudeSessionProtocolState, failure);
        this.claudeSessionProtocolState.currentTurnId = mapped.currentTurnId;
        this.enqueueSessionProtocolEnvelopes(mapped.envelopes);
    }

    closeClaudeSessionTurn(status: SessionTurnEndStatus = 'completed', options?: { opensTurn?: true; failure?: SessionTurnFailure }) {
        void this.reconcileClaudeTranscriptUsage();
        this.claudeStreamedUsage.drain(false);
        const mapped = closeClaudeTurnWithStatus(this.claudeSessionProtocolState, status, options?.opensTurn, options?.failure);
        this.claudeSessionProtocolState.currentTurnId = mapped.currentTurnId;
        if (!mapped.envelopes.length) this.inputEvidence.setPending(null);
        this.enqueueSessionProtocolEnvelopes(mapped.envelopes);
    }

    closeOpenAskUserQuestionsAsCancelled() {
        const openQuestionIds = Array.from(this.openAskUserQuestionIds);
        if (openQuestionIds.length === 0) {
            return;
        }

        const turnId = this.claudeSessionProtocolState.currentTurnId
            ?? this.openAskUserQuestionTurnIds.get(openQuestionIds[0]);
        if (!turnId) {
            return;
        }

        const envelopes: SessionEnvelope[] = openQuestionIds.map((call) => (
            createEnvelope('agent', { t: 'tool-call-end', call }, {
                turn: this.openAskUserQuestionTurnIds.get(call) ?? turnId
            })
        ));
        // Carries the correlation the mapper's own `closeTurn` would have carried. This path
        // builds the turn-end by hand, so without this a cancelled channel turn ends with no
        // `requestId` and the caller waits forever for an answer that was already decided.
        const requestId = this.claudeSessionProtocolState.currentRequestId ?? undefined;
        envelopes.push(...missingStructuredOutputBeforeClose(this.claudeSessionProtocolState, turnId, 'cancelled'));
        envelopes.push(createEnvelope(
            'agent',
            { t: 'turn-end', status: 'cancelled', ...(requestId ? { requestId } : {}) },
            { turn: turnId },
        ));

        this.claudeSessionProtocolState.backgroundCompletions?.endTurn(turnId);
        this.claudeSessionProtocolState.currentTurnId = null;
        // Cleared for the same reason the mapper clears them: an id left behind here would be
        // stamped onto whatever turn opens next, which answers the wrong request.
        this.claudeSessionProtocolState.currentRequestId = null;
        this.claudeSessionProtocolState.pendingRequestId = null;
        this.enqueueSessionProtocolEnvelopes(envelopes);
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

    private enqueueSessionProtocolEnvelope(envelope: SessionEnvelope, invalidate: boolean = true, localId?: string) {
        // Includes late tracker callbacks and direct provider/admission publications.
        if (!this.inputEvidenceSupported && (envelope.ev.t === 'turn-input-evidence' || envelope.ev.t === 'hub-input-admission')) return;
        if (this.inputEvidenceSupported) envelope = this.inputEvidence.stamp(envelope);
        if (envelope.role === 'agent' && !envelope.subagent && envelope.turn && envelope.ev.t === 'tool-call-start') {
            this.inputToolTurns.set(envelope.ev.call, envelope.turn);
            while (this.inputToolTurns.size > 512) this.inputToolTurns.delete(this.inputToolTurns.keys().next().value!);
        }
        this.applySessionProtocolRuntimeSideEffects(envelope);

        const content = {
            role: 'session',
            content: envelope,
            meta: {
                sentFrom: 'cli'
            }
        };

        const evidenceLocalId = isAutomationExecutionSessionId(this.sessionId) && envelope.role === 'agent' && !envelope.subagent
            && ['turn-start', 'final-answer', 'turn-end'].includes(envelope.ev.t)
            ? automationExecutionEvidenceLocalId(this.sessionId.slice(AUTOMATION_EXECUTION_SESSION_PREFIX.length), envelope.id) : undefined;
        this.enqueueMessage(content, invalidate, localId ?? evidenceLocalId);
    }

    private applySessionProtocolRuntimeSideEffects(envelope: SessionEnvelope) {
        this.reportUsageLimit(envelope);
        const settledAutomationTurn = this.automationTurns.observe(envelope);
        if (settledAutomationTurn?.status === 'failed') {
            // The launcher decides on a retry right after it closes the turn; ask once it has.
            setTimeout(() => {
                if (this.transientRetryPending) this.automationTurns.carry(settledAutomationTurn);
                else this.reportAutomationTurn(settledAutomationTurn);
            }, 0);
        } else if (settledAutomationTurn) {
            this.reportAutomationTurn(settledAutomationTurn);
        }
        const openToolCallCount = this.openToolCallIds.size;
        const openAskUserQuestionCount = this.openAskUserQuestionIds.size;

        if (envelope.ev.t === 'tool-call-start') {
            if (isAskUserQuestionToolName(envelope.ev.name)) {
                this.openAskUserQuestionIds.add(envelope.ev.call);
                if (typeof envelope.turn === 'string' && envelope.turn.length > 0) {
                    this.openAskUserQuestionTurnIds.set(envelope.ev.call, envelope.turn);
                }
            } else {
                this.openToolCallIds.add(envelope.ev.call);
                // A background job (e.g. Bash run_in_background) returns its
                // tool call immediately, so the session looks idle at turn end
                // while the detached work keeps running. Flag the conversation
                // so the reaper falls back to the conservative absolute cut
                // instead of the aggressive turn-end reap. Best-effort: the
                // flag is derived from the tool input, and the daemon idle knob
                // is the reliable backstop if the field name ever changes.
                if (!this.launchedBackgroundJob && toolCallStartLaunchesBackgroundJob(envelope.ev)) {
                    this.launchedBackgroundJob = true;
                }
            }
        } else if (envelope.ev.t === 'tool-call-end') {
            this.openToolCallIds.delete(envelope.ev.call);
            this.openAskUserQuestionIds.delete(envelope.ev.call);
            this.openAskUserQuestionTurnIds.delete(envelope.ev.call);
        } else if (envelope.ev.t === 'turn-end') {
            this.openToolCallIds.clear();
            this.openAskUserQuestionIds.clear();
            this.openAskUserQuestionTurnIds.clear();
        }

        if (this.openToolCallIds.size !== openToolCallCount || this.openAskUserQuestionIds.size !== openAskUserQuestionCount) {
            this.reportDaemonRuntime(this.currentThinking, true);
        }
    }

    sendSessionProtocolMessage(envelope: SessionEnvelope, localId?: string) {
        if (envelope.role !== 'user') {
            this.enqueueSessionProtocolEnvelope(envelope, true, localId);
            return;
        }

        if (envelope.ev.t !== 'text') {
            this.enqueueSessionProtocolEnvelope(envelope, true, localId);
            return;
        }

        this.enqueueSessionProtocolEnvelope(envelope, true, localId);
    }

    /**
     * Send a generic agent message to the session using ACP (Agent Communication Protocol) format.
     * Works for any agent type (Gemini, Codex, Claude, etc.) - CLI normalizes to unified ACP format.
     * 
     * @param provider - The agent provider sending the message (e.g., 'gemini', 'codex', 'claude')
     * @param body - The message payload (type: 'message' | 'reasoning' | 'tool-call' | 'tool-result')
     */
    sendAgentMessage(provider: 'gemini' | 'codex' | 'claude' | 'opencode' | 'openclaw', body: ACPMessageData) {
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
        type: 'message', message: string, setupTokenRotation?: { version: 1; state: SetupTokenRotationState }
        setupTokenAdmission?: 'start-budget' | 'account' | 'capacity' | 'transition' | 'daemon-updating' | 'clear'
        /** This notice is why the turn failed; clients report it as the failure reason. */
        isError?: true
    } | {
        type: 'permission-mode-changed', mode: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan'
    } | {
        type: 'ready'
    }, id?: string) {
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

    /**
     * Relay one coalesced slice of streaming assistant text. Volatile on
     * purpose: a dropped frame costs nothing because the persisted assistant
     * message that follows is authoritative, and the consumer detects the gap
     * via `seq`.
     */
    sendStreamDelta(frame: StreamDeltaFrame) {
        this.emitSessionStream(frame);
    }

    /**
     * Context-window occupancy for Saycode Desktop (specs/desktop-chat-context-window-meter).
     *
     * Read here, on the ordered transcript path, so a compaction boundary lands after the
     * responses that came before it. Main agent only: a subagent's request (`isSidechain`) and the
     * `/compact` summary measure a different prompt. Remote mode only: a local terminal session
     * never gets a turn result, so it could never name the window.
     */
    private noteClaudeContextUsage(body: RawJSONLines) {
        if (this.currentMode !== 'remote') return;
        if (body.type === 'assistant' && body.message?.usage && body.isSidechain !== true
            && (body as { isCompactSummary?: unknown }).isCompactSummary !== true) {
            this.contextUsage.noteMainAssistant({ model: body.message.model, usage: body.message.usage });
        }
    }

    /**
     * `system`/`init` and `compact_boundary`, in their transcript position. They come as their own
     * queue items from the launcher because the outgoing queue never forwards `system` messages.
     */
    noteContextUsageSignal(signal: ClaudeContextUsageSignal) {
        if (this.currentMode !== 'remote') return;
        if (signal.kind === 'provider-model') this.contextUsage.noteProviderModel(signal.model);
        else if (signal.kind === 'breakdown-request') this.refreshContextUsageBreakdown(signal.request);
        else this.contextUsage.noteCompactBoundary();
    }

    /**
     * Asks the running Claude process what fills its window (`get_context_usage`, `detail: 'summary'`:
     * local estimates, no token-count API calls) and adds the answer to the frame. Best effort: a
     * runtime that fails, times out or answers in another shape leaves the frame as it was.
     */
    refreshContextUsageBreakdown(request: ClaudeControlRequest) {
        if (this.currentMode !== 'remote' || this.closed) return;
        const ticket = this.contextUsage.beginBreakdown();
        request({ subtype: 'get_context_usage', detail: 'summary' }, { signal: AbortSignal.timeout(CONTEXT_USAGE_BREAKDOWN_TIMEOUT_MS) })
            .then((response) => { if (!this.closed) this.contextUsage.noteBreakdown(ticket, response); })
            .catch((error: unknown) => logger.debug('[context-usage] breakdown request failed', error));
    }

    /** `/clear` or another Claude session id: the new conversation may run under other settings. */
    resetContextUsage() {
        this.contextUsage.reset();
    }

    /** Local terminal mode: nothing to show, but the same conversation keeps its windows. */
    hideContextUsage() {
        this.contextUsage.hide();
    }

    /** Something shown, or a take-down still owed its repeats. */
    private contextUsageOwed(): boolean {
        return this.contextUsage.hasValue() || this.contextUsageTakeDownRepeats > 0;
    }

    /** The latest snapshot again, same seq — for a reconnect and a turn result. */
    private resendContextUsage() {
        if (this.contextUsageOwed()) this.emitSessionStream(this.contextUsage.snapshot());
    }

    private tickContextUsageResend() {
        // A volatile frame on a closed socket goes nowhere; the reconnect resends instead.
        if (!this.socket.connected) return;
        this.resendContextUsage();
        if (!this.contextUsage.hasValue() && this.contextUsageTakeDownRepeats > 0) this.contextUsageTakeDownRepeats -= 1;
        this.syncContextUsageResend();
    }

    private syncContextUsageResend() {
        if (this.contextUsageOwed() && !this.closed) {
            this.contextUsageResendTimer ??= setInterval(() => this.tickContextUsageResend(), CONTEXT_USAGE_RESEND_INTERVAL_MS);
            this.contextUsageResendTimer.unref?.();
            return;
        }
        if (this.contextUsageResendTimer) clearInterval(this.contextUsageResendTimer);
        this.contextUsageResendTimer = null;
    }

    /** A bounded, opt-in daemon duration record sent through the existing opaque stream relay. */
    sendTurnLatency(diagnostic: ClaudeTurnLatencyDiagnostic | CodexTurnLatencyProgress) {
        this.emitSessionStream(diagnostic);
    }

    /**
     * The opaque, unpersisted relay to the session's viewers: encrypted with the session key, and
     * volatile, so every frame on it must be safe to lose. One envelope for every frame type —
     * a consumer that cannot read one drops the frame silently.
     */
    private emitSessionStream(frame: unknown) {
        this.socket.volatile.emit('session-stream', {
            sid: this.sessionId,
            time: Date.now(),
            data: encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, frame)),
        });
    }

    /**
     * Send a ping message to keep the connection alive
     */
    keepAlive(thinking: boolean, mode: 'local' | 'remote') {
        if (process.env.DEBUG) { // too verbose for production
            logger.debug(`[API] Sending keep alive message: ${thinking}`);
        }
        // Every runner reports its thinking state here; a turn starts on idle → thinking.
        // Observed before the archive recheck below, which only skips the send.
        const turnWasRunning = this.turns.current() !== null;
        this.turns.observeThinking(thinking);
        if (turnWasRunning !== (this.turns.current() !== null)) this.workMachineStop?.ledger.turnBoundary(this.queuedInputSeqs());
        // A reconnect recheck is reading the server-side `active` flag to
        // decide if we were archived while disconnected — a keepalive now
        // would set active=true and mask it. Skip; the next tick resumes.
        if (this.archiveRecheckPending) {
            return;
        }
        this.currentThinking = thinking;
        this.currentMode = mode;
        this.socket.volatile.emit('session-alive', {
            sid: this.sessionId,
            time: Date.now(),
            thinking,
            mode
        });
        this.reportDaemonRuntime(thinking);
    }

    /** The turn running now, or null between turns (aplus-dev-studio-desktop#2111). */
    currentTurnId(): number | null {
        return this.turns.current();
    }

    /**
     * Called first thing by a runtime's abort handler, before it awaits anything, so the
     * interrupted turn is marked by the time the abort RPC answers and Desktop sends
     * `clean-background-processes`. Between turns there is nothing to mark.
     */
    markCurrentTurnAborted(): void {
        sessionBackgroundProcesses.markTurnAborted(this.sessionId, this.turns.current());
    }

    /**
     * Exempts the conversation from the daemon's turn-end reap, as a Claude `run_in_background` launch does: a Codex
     * sub-agent keeps running after the main turn ends, and its `CodexAgent` tool call carries no background flag.
     * Called by runCodex when the running sub-agent list holds a child. Sticky like the tool-call path; the next
     * runtime report carries it (keep-alive resends an unchanged report within 30 s).
     */
    markLaunchedBackgroundJob(): void {
        this.launchedBackgroundJob = true;
    }

    /**
     * A native Codex screen (`scode codex`) attaches to a session that stays in remote mode, so its mode does not show
     * a person at the terminal; this does, for the daemon's idle guard. The next runtime report carries it (keep-alive
     * resends an unchanged report within 30 s).
     */
    setTerminalScreenAttached(attached: boolean): void {
        this.terminalScreen = attached;
    }

    private reportDaemonRuntime(thinking: boolean, force = false) {
        const hasOpenToolCall = this.openToolCallIds.size > 0;
        // Blocked waiting on a human: an open AskUserQuestion, or a pending
        // permission/approval request that the Claude/Codex permission handlers
        // mirror into agentState.requests. Codex approvals never open a tool
        // call (exec_approval_request is deliberately not mapped to
        // tool-call-start), so agentState.requests is the only signal for them.
        // Reported as not-thinking for the UI, but surfaced separately so the
        // daemon idle guard never reaps a session waiting on the user.
        const hasPendingPermissionRequest = Object.keys(this.agentState?.requests ?? {}).length > 0;
        const pendingUserInput = (this.openAskUserQuestionIds.size > 0 || hasPendingPermissionRequest) && !hasOpenToolCall;
        const daemonThinking = thinking && !pendingUserInput;
        const now = Date.now();

        const prev = this.lastDaemonRuntimeReport;

        // Stamp a user-interaction timestamp on user-caused transitions: the
        // agent starting a turn (idle -> thinking) means the user just sent a
        // prompt, and an AskUserQuestion clearing (pending -> not pending) means
        // the user just answered. The daemon idle guard uses this to protect
        // sessions the user touched recently, without conflating it with
        // keep-alive liveness.
        if ((daemonThinking && !prev?.thinking && !this.inputObservedForNextTurn)
            || (prev?.pendingUserInput === true && !pendingUserInput)) {
            this.lastUserInteractionAt = now;
        }
        if (daemonThinking && !prev?.thinking) this.inputObservedForNextTurn = false;

        // Stamp a turn-end timestamp when the agent goes from busy to fully idle
        // (finished a turn, now waiting on the user). This marks a safe point to
        // reclaim a done conversation before the multi-day absolute cut.
        const prevBusy = !!prev && (prev.thinking || prev.hasOpenToolCall || prev.pendingUserInput);
        const nowIdle = !daemonThinking && !hasOpenToolCall && !pendingUserInput;
        if (prevBusy && nowIdle) {
            this.lastTurnEndAt = now;
            this.assistantTurns += 1;
        }

        if (!force && prev
            && prev.thinking === daemonThinking
            && prev.hasOpenToolCall === hasOpenToolCall
            && prev.pendingUserInput === pendingUserInput
            && now - prev.reportedAt < DAEMON_RUNTIME_REPORT_MAX_INTERVAL_MS) {
            return;
        }

        this.lastDaemonRuntimeReport = {
            thinking: daemonThinking,
            hasOpenToolCall,
            pendingUserInput,
            reportedAt: now
        };
        this.sendDaemonRuntimeReport();
    }

    /** Sends the state lastDaemonRuntimeReport holds, or owes it while the in-flight slots are full. */
    private sendDaemonRuntimeReport(): void {
        const report = this.lastDaemonRuntimeReport;
        if (!report) return;
        if (this.daemonRuntimeReportsInFlight >= DAEMON_RUNTIME_REPORTS_IN_FLIGHT_MAX) {
            this.daemonRuntimeReportOwed = true;
            return;
        }
        this.daemonRuntimeReportsInFlight += 1;
        const settled = () => {
            this.daemonRuntimeReportsInFlight -= 1;
            if (!this.daemonRuntimeReportOwed) return;
            this.daemonRuntimeReportOwed = false;
            this.sendDaemonRuntimeReport();
        };
        void notifyDaemonSessionRuntime(this.sessionId, {
            reportSeq: ++this.daemonRuntimeReportSeq,
            thinking: report.thinking,
            hasOpenToolCall: report.hasOpenToolCall,
            pendingUserInput: report.pendingUserInput,
            ...(this.lastUserInteractionAt !== undefined ? { lastUserInteractionAt: this.lastUserInteractionAt } : {}),
            ...(this.lastTurnEndAt !== undefined ? { lastTurnEndAt: this.lastTurnEndAt } : {}),
            ...(this.assistantTurns > 0 ? { assistantTurns: this.assistantTurns } : {}),
            ...(this.providerTokens > 0 ? { providerTokens: this.providerTokens } : {}),
            ...(this.launchedBackgroundJob ? { launchedBackgroundJob: true } : {}),
            ...(this.terminalScreen !== undefined ? { terminalScreen: this.terminalScreen } : {}),
            // Resume skip-baseline: the last seq delivered to the agent loop.
            // Without it the daemon falls back to the server-head seq, which
            // swallows messages that arrive while the session has no process.
            lastProcessedSeq: Math.min(this.runtimeProcessedSeqCap ?? this.lastSeq, this.shutdownReceiveSeq ?? Infinity),
            mode: this.currentMode,
            // The daemon's resume record names the provider conversation from here (a work machine export reads it).
            ...(typeof this.metadata?.claudeSessionId === 'string' ? { claudeSessionId: this.metadata.claudeSessionId } : {}),
            ...(typeof this.metadata?.codexThreadId === 'string' ? { codexThreadId: this.metadata.codexThreadId } : {}),
        }).then(settled, settled);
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
    /**
     * 턴 종료 result 메시지. Z.AI 호환 경로처럼 assistant usage 가 0 으로 온 턴은 result 의
     * 토큰으로 한 번 보정한다 (src/usage/claudeTurnUsage.ts). 이미 계량된 턴은 건드리지 않는다.
     */
    applyClaudeTurnResult(result: {
        uuid?: unknown;
        usage?: unknown;
        modelUsage?: unknown;
    }, observedAiAuthSource?: ObservedAiAuthSource) {
        // 같은 result 가 두 번 전달돼도(SDK 재전달) 한 턴은 한 번만 본다.
        if (typeof result.uuid === 'string' && result.uuid === this.lastClaudeTurnResultUuid) return;
        if (typeof result.uuid === 'string') this.lastClaudeTurnResultUuid = result.uuid;
        const usage = result.usage && typeof result.usage === 'object' ? result.usage as Usage : null;
        const modelUsage = result.modelUsage && typeof result.modelUsage === 'object'
            ? result.modelUsage as Record<string, { inputTokens?: number; outputTokens?: number; contextWindow?: number }>
            : null;
        // The only place the window size arrives. Sent whatever the fallback below decides: a
        // metered turn makes no usage-report, and this frame is what shows its first window.
        if (this.currentMode === 'remote' && !this.contextUsage.noteTurnResult(modelUsage)) this.resendContextUsage();
        // Before the fallback decides: a message still held is this turn's usage too.
        void this.reconcileClaudeTranscriptUsage();
        // Reset turn-local accounting even while a background request is still pending.
        const fallback = this.claudeTurnUsage.resolveResult({ usage, modelUsage });
        // Background requests can finish in later turns. Never seal their first partial here.
        if (this.claudeStreamedUsage.pendingIds().size > 0) return;
        if (!fallback || typeof result.uuid !== 'string' || !result.uuid.trim()) return;
        let sourceEventId: string | undefined;
        try {
            const providerUsageEvent = createClaudeTurnUsageEvent({
                sessionId: this.sessionId,
                occurredAt: Date.now(),
                resultUuid: result.uuid,
                model: fallback.model,
                usage: fallback.usage,
                observedAiAuthSource,
            });
            sourceEventId = providerUsageEvent.sourceEventId;
            this.sendProviderUsageEvent(providerUsageEvent);
        } catch (error) {
            logger.warn('[SOCKET] Failed to normalize turn usage data:', error);
            return;
        }
        try {
            this.sendUsageData(fallback.usage, fallback.model ?? undefined, sourceEventId);
        } catch (error) {
            logger.debug('[SOCKET] Failed to send turn usage data:', error);
        }
    }

    /**
     * `/btw` 곁질문 사용량 (src/claude/claudeSideQuestion.ts). transcript 에 assistant 메시지가
     * 남지 않아 위 경로로는 잡히지 않는다 — 곁질문마다 고유 id 로 한 번 보고한다.
     */
    reportSideQuestionUsage(input: {
        requestId: string;
        usage: Usage;
        model: string | null;
        quality: 'exact' | 'estimated';
    }, observedAiAuthSource?: ObservedAiAuthSource) {
        let sourceEventId: string | undefined;
        try {
            const providerUsageEvent = createClaudeUsageEvent({
                sessionId: this.sessionId,
                occurredAt: Date.now(),
                messageId: `btw:${input.requestId}`,
                transcriptUuid: input.requestId,
                model: input.model,
                usage: input.usage,
                quality: input.quality,
                observedAiAuthSource,
            });
            sourceEventId = providerUsageEvent.sourceEventId;
            this.sendProviderUsageEvent(providerUsageEvent);
        } catch (error) {
            logger.warn('[SOCKET] Failed to normalize side question usage data:', error);
            return;
        }
        try {
            this.sendUsageData(input.usage, input.model ?? undefined, sourceEventId);
        } catch (error) {
            logger.debug('[SOCKET] Failed to send side question usage data:', error);
        }
    }

    sendUsageData(usage: Usage, model?: string, sourceEventId?: string) {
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
            },
            ...(sourceEventId ? { sourceEventId } : {}),
        }
        logger.debugLargeJson('[SOCKET] Sending usage data:', usageReport)
        this.socket.emit('usage-report', usageReport);
    }

    /**
     * aplus specs/org-member-ai-plan-usage — the running agent's plan observation
     * (src/usage/aiPlanTier.ts). The runner sets it while a run is live and clears it
     * when the run ends; events sent without one stay exactly as an older CLI sends them.
     */
    setAiPlanTierSource(source: AiPlanTierSource | null) {
        this.aiPlanTierSource = source;
    }

    sendProviderUsageEvent(event: ProviderUsageEventV1) {
        const planTier = event.planTier ?? this.aiPlanTierSource?.current(event.provider) ?? null;
        // Account attribution uses the same query as the quota snapshot. The
        // session's older rate-limit state may belong to a previous login.
        const accountQuota = event.accountEmail || event.rateLimits ? null : this.aiPlanTierSource?.accountQuota?.(event.provider);
        const rateLimits = event.rateLimits ?? accountQuota?.rateLimits
            ?? (event.provider === 'anthropic' ? claudeRateLimits(this.agentState?.usageLimits) : null);
        const parsed = ProviderUsageEventV1Schema.parse({
            ...event,
            ...(planTier ? { planTier } : {}),
            ...(accountQuota && { accountEmail: accountQuota.accountEmail }),
            ...(rateLimits ? { rateLimits } : {}),
        });
        this.providerUsageDelivery.send(parsed);
        if (!this.providerUsageEventIds.has(parsed.sourceEventId)) {
            this.providerUsageEventIds.add(parsed.sourceEventId);
            this.providerTokens += parsed.tokens.total;
            this.reportDaemonRuntime(this.currentThinking, true);
        }
    }

    /**
     * Returns the latest session metadata known to the client.
     */
    getMetadata(): Metadata | null {
        return this.metadata;
    }

    /**
     * Whether this session already has a title. True if a summary message was
     * sent this run (tracked synchronously, so it's reliable even before the
     * async metadata round-trip lands) or if the loaded metadata already
     * carries a non-empty summary (e.g. a resumed session titled earlier).
     */
    hasTitle(): boolean {
        return this.summarySent || !!this.metadata?.summary?.text?.trim();
    }

    /**
     * Update session metadata
     * @param handler - Handler function that returns the updated metadata
     */
    suppressNextArchiveSignal() {
        this.ignoreArchiveSignal = true;
    }

    skipExistingMessages(throughSeq?: number) {
        this.skipInitialMessages = true;
        if (typeof throughSeq === 'number' && Number.isFinite(throughSeq)) {
            this.skipExistingMessagesThroughSeq = Math.max(0, throughSeq);
            this.lastSeq = Math.max(this.lastSeq, this.skipExistingMessagesThroughSeq);
        } else {
            this.skipExistingMessagesThroughSeq = null;
        }
    }

    /**
     * Keep a one-turn automation resume from acknowledging user input that
     * arrived while its privileged turn was running. The next normal resume
     * replays everything after this baseline once the automation process and
     * its scoped credentials have exited.
     */
    capRuntimeProcessedSeq(throughSeq: number) {
        const cap = Math.max(0, throughSeq);
        this.runtimeProcessedSeqCap = this.shutdownReceiveSeq === null
            ? cap : Math.min(this.runtimeProcessedSeqCap ?? this.shutdownReceiveSeq, cap);
    }

    private clearOutboxRetry() {
        if (this.outboxRetryTimer) clearTimeout(this.outboxRetryTimer);
        this.outboxRetryTimer = null;
    }

    private scheduleOutboxRetry() {
        if (this.closed || this.shutdownStorageFlush || this.outboxRetryTimer) return;
        const delayMs = Math.ceil(this.outboxRetryDelayMs * (0.8 + Math.random() * 0.2));
        this.outboxRetryDelayMs = Math.min(30_000, this.outboxRetryDelayMs * 2);
        this.outboxRetryTimer = setTimeout(() => {
            this.outboxRetryTimer = null;
            if (this.closed || this.shutdownStorageFlush) return;
            const replay = this.unconfirmedOutbox.splice(0);
            this.pendingOutbox = [...this.pendingOutbox.slice(0, this.outboxInFlightCount), ...replay, ...this.pendingOutbox.slice(this.outboxInFlightCount)];
            this.outboxPaused = false;
            this.sendSync.invalidate();
        }, delayMs);
        this.outboxRetryTimer.unref?.();
    }

    private clearStateRetry() {
        if (this.stateRetryTimer) clearTimeout(this.stateRetryTimer);
        this.stateRetryTimer = null;
    }

    private scheduleStateRetry() {
        if (!this.options.trackShutdownStorage || this.shutdownStorageFlush || !this.canWriteSessionState() || this.stateRetryTimer) return;
        const delayMs = Math.ceil(this.stateRetryDelayMs * (0.8 + Math.random() * 0.2));
        this.stateRetryDelayMs = Math.min(30_000, this.stateRetryDelayMs * 2);
        this.stateRetryTimer = setTimeout(() => { this.stateRetryTimer = null; this.resumeStateWrites(); }, delayMs);
        this.stateRetryTimer.unref?.();
    }

    private resumeStateWrites() {
        if (!this.options.trackShutdownStorage || this.shutdownStorageFlush || !this.canWriteSessionState()) return;
        this.clearStateRetry();
        const active = () => !this.shutdownStorageFlush && this.canWriteSessionState();
        this.metadataWrites.retry(active);
        this.agentStateWrites.retry(active);
    }

    private canWriteSessionState(): boolean {
        return !this.closed && (!this.options.trackShutdownStorage || (this.socket.connected && !this.stateWritesPaused
            && (this.shutdownStorageDeadline === null || performance.now() < this.shutdownStorageDeadline)));
    }

    private stateAckTimeout(): number {
        // Normal latency gets 5s; a pre-drain request can retain this bounded settlement tail.
        return this.shutdownStorageDeadline === null ? 5000
            : Math.max(1, Math.min(1000, Math.floor(this.shutdownStorageDeadline - performance.now())));
    }

    private runStateWrite(apply: () => Promise<boolean>): Promise<boolean> {
        // SessionStateWrites bounds tracked retries, including transport errors and version conflicts.
        return this.options.trackShutdownStorage ? apply() : backoff(apply);
    }

    /**
     * With storage tracking enabled, handlers must be pure and safe to replay against newer state (idempotent).
     * `skipUnchanged`: a handler that returns the document it was given sends nothing, also on a replay.
     * `onStored` runs once the server has the result (or, with `skipUnchanged`, already had it).
     */
    updateMetadata(handler: (metadata: Metadata) => Metadata, options: { skipUnchanged?: boolean; onStored?: () => void } = {}) {
        let attempt: { encrypted: string; expectedVersion: number; uncertain: boolean } | null = null;
        this.metadataWrites.enqueue(() => this.runStateWrite(async () => {
            if (this.closed) return false;
            if (!attempt || !this.options.trackShutdownStorage) {
                try {
                    const current = this.metadata!;
                    const updated = handler(current);
                    if (options.skipUnchanged && updated === current) {
                        options.onStored?.();
                        return true;
                    }
                    attempt = { expectedVersion: this.metadataVersion, encrypted: encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, updated)), uncertain: false };
                } catch (error) {
                    if (this.options.trackShutdownStorage) throw new SessionStateWriteRefused('Invalid local metadata transform');
                    throw error;
                }
            }
            const { expectedVersion, encrypted } = attempt;
            const data = { sid: this.sessionId, expectedVersion, metadata: encrypted };
            const answer = this.options.trackShutdownStorage
                ? await this.socket.timeout(this.stateAckTimeout()).emitWithAck('update-metadata', data).catch(error => { if (attempt) attempt.uncertain = true; throw error; })
                : await this.socket.emitWithAck('update-metadata', data);
            if (answer.result === 'success' || (this.options.trackShutdownStorage && answer.result === 'version-mismatch'
                && answer.metadata === encrypted && answer.version === expectedVersion + 1)) {
                this.metadata = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(answer.metadata));
                this.metadataVersion = answer.version;
                const stored = answer.metadata === encrypted && Number.isSafeInteger(answer.version) && answer.version === expectedVersion + 1;
                if (stored) options.onStored?.();
                return stored;
            } else if (answer.result === 'version-mismatch') {
                if (answer.version > this.metadataVersion) {
                    this.metadataVersion = answer.version;
                    this.metadata = decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(answer.metadata));
                }
                if (this.options.trackShutdownStorage && attempt.uncertain) throw new SessionStateWriteRefused('Metadata changed after an unconfirmed write');
                attempt = null;
                throw new Error('Metadata version mismatch');
            } else if (answer.result === 'error') {
                return false;
            }
            return false;
        }));
    }

    /**
     * Update session agent state
     * @param handler - Pure update; with storage tracking enabled it must be idempotent under replay against newer state.
     */
    updateAgentState(handler: (metadata: AgentState) => AgentState) {
        let attempt: { encrypted: string | null; expectedVersion: number; uncertain: boolean } | null = null;
        logger.debugLargeJson('Updating agent state', this.agentState);
        this.agentStateWrites.enqueue(() => this.runStateWrite(async () => {
            if (this.closed) return false;
            if (!attempt || !this.options.trackShutdownStorage) {
                try {
                    const updated = handler(this.agentState || {});
                    attempt = { expectedVersion: this.agentStateVersion, encrypted: updated ? encodeBase64(encrypt(this.encryptionKey, this.encryptionVariant, updated)) : null, uncertain: false };
                } catch (error) {
                    if (this.options.trackShutdownStorage) throw new SessionStateWriteRefused('Invalid local agent state transform');
                    throw error;
                }
            }
            const { expectedVersion, encrypted } = attempt;
            const data = { sid: this.sessionId, expectedVersion, agentState: encrypted };
            const answer = this.options.trackShutdownStorage
                ? await this.socket.timeout(this.stateAckTimeout()).emitWithAck('update-state', data).catch(error => { if (attempt) attempt.uncertain = true; throw error; })
                : await this.socket.emitWithAck('update-state', data);
            if (answer.result === 'success' || (this.options.trackShutdownStorage && answer.result === 'version-mismatch'
                && encrypted !== null && answer.agentState === encrypted && answer.version === expectedVersion + 1)) {
                this.agentState = answer.agentState ? decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(answer.agentState)) : null;
                this.agentStateVersion = answer.version;
                logger.debug('Agent state updated', this.agentState);
                // agentState.requests feeds pendingUserInput for the daemon
                // idle guard — re-report promptly instead of waiting for the
                // next keep-alive tick (dedupe suppresses no-op reports).
                this.reportDaemonRuntime(this.currentThinking);
                return answer.agentState === encrypted && Number.isSafeInteger(answer.version) && answer.version === expectedVersion + 1;
            } else if (answer.result === 'version-mismatch') {
                if (answer.version > this.agentStateVersion) {
                    this.agentStateVersion = answer.version;
                    this.agentState = answer.agentState ? decrypt(this.encryptionKey, this.encryptionVariant, decodeBase64(answer.agentState)) : null;
                }
                if (this.options.trackShutdownStorage && attempt.uncertain) throw new SessionStateWriteRefused('Agent state changed after an unconfirmed write');
                attempt = null;
                throw new Error('Agent state version mismatch');
            } else if (answer.result === 'error') {
                return false;
            }
            return false;
        }));
    }

    /**
     * Wait for socket buffer to flush
     */
    async flush(): Promise<void> {
        if (!this.shutdownStorageFlush) {
            this.clearOutboxRetry();
            this.outboxRetryDelayMs = 1000;
            const replay = this.unconfirmedOutbox.splice(0);
            this.pendingOutbox = [...this.pendingOutbox.slice(0, this.outboxInFlightCount), ...replay, ...this.pendingOutbox.slice(this.outboxInFlightCount)];
            this.outboxPaused = false;
            this.stateWritesPaused = false;
            this.stateRetryDelayMs = 1000;
            this.resumeStateWrites();
        }
        let flushTimer: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                this.sendSync.invalidateAndAwait(),
                new Promise<void>(resolve => { flushTimer = setTimeout(resolve, 10000); })
            ]);
        } finally { clearTimeout(flushTimer); }
        if (!this.socket.connected) {
            return;
        }
        return new Promise<void>((resolve, reject) => {
            // Reserve before emit: a synchronous ACK must clear the same timer.
            const timer = setTimeout(resolve, 10000);
            try {
                this.socket.emit('ping', () => { clearTimeout(timer); resolve(); });
            } catch (error) { clearTimeout(timer); reject(error); }
        });
    }

    /** Call only after input dispatch and provider output/resume producers have quiesced. */
    async flushForShutdown(budgetMs: number, signal?: AbortSignal): Promise<StorageConfirmation> {
        if (!this.options.trackShutdownStorage) return { stored: false, reason: 'unsupported' };
        if (this.shutdownStorageFlush) return this.shutdownStorageFlush;
        if (this.closed) return { stored: false, reason: 'closed' };
        if (this.syncFatalHandled) return { stored: false, reason: 'sync-failed' };
        if (!this.socket.connected) return { stored: false, reason: 'disconnected' };
        if (signal?.aborted) return { stored: false, reason: 'aborted' };
        const confirmed = this.storageBarrier.wait(budgetMs, signal);
        this.clearStateRetry();
        this.clearOutboxRetry();
        this.shutdownStorageDeadline = performance.now() + budgetMs;
        this.outboxPaused = false;
        this.stateWritesPaused = false;
        // Keep the active batch's head stable, but replay older rows before unsent new rows.
        const replay = this.unconfirmedOutbox.splice(0);
        this.pendingOutbox = [...this.pendingOutbox.slice(0, this.outboxInFlightCount), ...replay, ...this.pendingOutbox.slice(this.outboxInFlightCount)];
        const operation = confirmed.then(result => {
            if (!result.stored) {
                this.outboxPaused = true;
                this.stateWritesPaused = true;
                this.outboxRequest?.abort();
            }
            return result;
        }).finally(() => {
            this.shutdownStorageDeadline = null;
            this.shutdownStorageFlush = null;
        });
        this.shutdownStorageFlush = operation;
        const active = () => this.shutdownStorageFlush === operation && !this.outboxPaused;
        this.metadataWrites.retry(active);
        this.agentStateWrites.retry(active);
        this.sendSync.invalidate();
        return operation;
    }

    get tracksShutdownStorage(): boolean { return this.options.trackShutdownStorage === true; }

    /** Confirm the frozen resume cursor before a launch coordinator releases this runtime. */
    async confirmShutdownCursor(): Promise<boolean> {
        if (!this.tracksShutdownStorage || this.shutdownReceiveSeq === null) return false;
        const result = await notifyDaemonSessionRuntime(this.sessionId, {
            reportSeq: ++this.daemonRuntimeReportSeq, thinking: false, hasOpenToolCall: false, pendingUserInput: false,
            lastProcessedSeq: Math.min(this.runtimeProcessedSeqCap ?? this.lastSeq, this.shutdownReceiveSeq),
        });
        return result?.status === 'ok';
    }

    /** High-water flow control, not a reservation or a hard bound for uncooperative producers. */
    waitForStorageCapacity(signal?: AbortSignal): Promise<void> {
        if (!this.tracksShutdownStorage) return Promise.resolve();
        if (this.closed) return Promise.reject(new Error('Storage client closed'));
        return this.storageBarrier.waitForCapacity(this.options.storageHighWaterBytes ?? 16 * 1024 * 1024,
            this.options.storageHighWaterWrites ?? 256, signal);
    }

    markStorageOutputIncomplete() {
        if (this.tracksShutdownStorage) this.storageBarrier.fail('unconfirmed-write');
    }

    /** Recheck immediately before the runtime's final exit receipt; any later write invalidates it. */
    isStorageConfirmationCurrent(proof: StorageConfirmation): boolean {
        return this.options.trackShutdownStorage === true && this.storageBarrier.isCurrent(proof);
    }

    bindWorkMachineCredential(credential: WorkMachineSessionCredentials, apply: (token: string) => void, permitTurn: () => Promise<void>): void {
        if (this.disposeWorkMachineCredential || credential.sessionId !== this.sessionId
            || credential.initial.token !== this.token) throw new Error('Work machine session authorization mismatch');
        this.permitWorkMachineTurn = permitTurn;
        if (credential.stopRecord) this.recordWorkMachineStopOnExit(credential.stopRecord);
        this.disposeWorkMachineCredential = watchWorkMachineCredential({
            initial: credential.initial,
            renew: credential.renew,
            apply: renewed => {
                this.token = renewed.token;
                apply(renewed.token);
                this.socket.auth = { ...(this.socket.auth as Record<string, unknown>), token: renewed.token };
                this.stopSmartReconnect();
                if (this.socket.active) this.socket.disconnect();
                this.startSmartReconnect();
            },
            retrying: () => logger.warn('[API] Work machine session credential refresh will retry'),
            stop: reason => {
                logger.warn(`[API] Work machine session authorization ${reason}`);
                this.latchWorkMachineTurn();
                this.shutdownReceiveSeq = this.lastSeq;
                this.stopReceivePolling();
                this.onSyncFatal('receive', new Error('Work machine session authorization lost'));
            },
        });
    }

    /**
     * Removes the previous process's record now and writes this one's when the client closes or the
     * process exits, whichever comes first. A stop signal notes a running turn before the runner's
     * handler can abort it: a turn cut short is not a finished one.
     */
    private recordWorkMachineStopOnExit(path: string): void {
        clearWorkMachineSessionStop(path);
        const latch = () => this.latchWorkMachineTurn();
        const onExit = () => this.finishWorkMachineStop();
        for (const signal of ['SIGTERM', 'SIGINT'] as const) process.prependListener(signal, latch);
        process.once('exit', onExit);
        this.workMachineStop = {
            path, ledger: createWorkMachineInputLedger(), turnInFlight: false,
            release: () => {
                for (const signal of ['SIGTERM', 'SIGINT'] as const) process.off(signal, latch);
                process.off('exit', onExit);
            },
        };
    }

    private latchWorkMachineTurn(): void {
        if (!this.workMachineStop) return;
        this.workMachineStop.turnInFlight ||= this.turns.current() !== null || this.openToolCallIds.size > 0
            || this.openAskUserQuestionIds.size > 0 || Object.keys(this.agentState?.requests ?? {}).length > 0;
    }

    /** Synchronous: it also runs from the process `exit` handler. */
    private finishWorkMachineStop(): void {
        const stop = this.workMachineStop;
        if (!stop) return;
        this.latchWorkMachineTurn();
        this.workMachineStop = null;
        stop.release();
        const processed = Math.min(this.runtimeProcessedSeqCap ?? this.lastSeq, this.shutdownReceiveSeq ?? Infinity);
        try {
            writeWorkMachineSessionStop(stop.path, {
                v: 1, sessionId: this.sessionId, cleanStop: true, stoppedAt: Date.now(), turnInFlight: stop.turnInFlight,
                ...stop.ledger.cursor(processed),
                ...(typeof this.metadata?.claudeSessionId === 'string' ? { claudeSessionId: this.metadata.claudeSessionId } : {}),
                ...(typeof this.metadata?.codexThreadId === 'string' ? { codexThreadId: this.metadata.codexThreadId } : {}),
            });
        } catch (error) {
            // Without the record the export refuses this session; it never signs a guessed cursor.
            logger.warn('[API] Work machine stop record could not be written', error);
        }
    }

    async close() {
        logger.debug('[API] socket.close() called');
        this.disposeWorkMachineCredential?.();
        this.finishWorkMachineStop();
        await this.finishClaudeUsageExecution();
        // socket.close() 가 부를 disconnect 핸들러보다 먼저 세운다.
        this.closed = true;
        this.clearStateRetry();
        this.clearOutboxRetry();
        this.settleAllMessageAcks('closed');
        this.storageBarrier.interrupt('closed');
        this.sendSync.stop();
        this.receiveSync.stop();
        this.stopReceivePolling();
        this.stopSmartReconnect();
        this.syncContextUsageResend();
        this.runtimeAccount.dispose();
        // The socket stays open, for a bounded time, for the answers usage events are still owed.
        await this.providerUsageDelivery.close();
        this.socket.close();
    }

    private startSmartReconnect() {
        if (this.closed) {
            logger.debug('[API] Session closed — not reconnecting');
            return;
        }
        if (this.reconnectInterval) return;
        this.scheduleReconnectDial();
    }

    /** cadence 를 끝내고 기다리던 dial 도 잊는다. */
    private stopSmartReconnect() {
        if (this.reconnectInterval) {
            clearTimeout(this.reconnectInterval);
            this.reconnectInterval = null;
        }
        this.reconnectDialStartedAt = null;
    }

    /**
     * `connect` 나 `connect_error` 를 아직 기다리는 dial 이 있는가.
     *
     * 스스로 만료된다 — 둘 중 아무것도 못 받는 핸드셰이크가 single-flight 가드를
     * "영원히 재연결 안 함"으로 바꿔 버리면 안 된다.
     */
    private isReconnectDialInFlight(): boolean {
        if (this.reconnectDialStartedAt === null) return false;
        if (Date.now() - this.reconnectDialStartedAt < RECONNECT_DIAL_TIMEOUT_MS) return true;
        this.reconnectDialStartedAt = null;
        return false;
    }

    private scheduleReconnectDial(overrideDelayMs?: number) {
        const delayMs = overrideDelayMs ?? reconnectDelayMs(this.reconnectAttempts);
        const timer = setTimeout(async () => {
            this.reconnectInterval = null;
            // 예약 시점이 아니라 발사 시점에 다시 읽는다 — 그 사이 close() 가
            // 들어왔을 수 있고, 그러면 이 세션은 다시 붙으면 안 된다.
            if (this.closed) return;
            if (this.socket.connected) {
                this.reconnectAttempts = 0;
                return;
            }
            if (this.isReconnectDialInFlight()) {
                // 아직 응답이 없는 dial 위에 또 쌓는 것이 소켓을 복제한 원인이다.
                this.scheduleReconnectDial();
                return;
            }
            // 확인에 몇 초 걸릴 수 있다. 그동안 이 타이머가 자리를 지켜 두 번째 cadence 를 막고,
            // 연결·정지·종료가 자리를 비우면 이 dial 은 무효다.
            this.reconnectInterval = timer;
            const ready = await shouldReconnect();
            if (this.reconnectInterval !== timer) return;
            this.reconnectInterval = null;
            if (!ready) {
                logger.debug('[API] Still not ready to reconnect');
                // Not a failed dial: `reconnectAttempts` stays where it is, so
                // the backoff cannot pace this branch. Poll on its own clock
                // instead of re-asking `shouldReconnect()` every base delay for
                // as long as the machine stays shut.
                this.scheduleReconnectDial(RECONNECT_NOT_READY_POLL_MS);
                return;
            }
            this.reconnectAttempts += 1;
            this.reconnectDialStartedAt = Date.now();
            logger.debug(`[API] Attempting reconnect (attempt ${this.reconnectAttempts})`);
            this.socket.connect();
            this.scheduleReconnectDial();
        }, delayMs);
        this.reconnectInterval = timer;
    }
}
