import { copyImportPrefix } from '@/continuation/importPrefix';
import { type NativeLaunchPolicy } from '@/daemon/appDelegation/nativeLaunchPolicy';
import { restrictedCodexEnv, verifyRestrictedCodex } from '@/daemon/appDelegation/restrictedCodex';
import { nativeCodexConfig, nativeCodexRequest } from '@/daemon/appDelegation/nativeProviderPolicy';
/**
 * Codex App Server Client — drives Codex via the v2 JSON-RPC protocol
 * (`codex app-server`), replacing the legacy MCP-based CodexMcpClient.
 *
 * Protocol: JSON-RPC 2.0 over stdio (newline-delimited JSON) or WebSocket
 * frames over the Codex app-server Unix control socket.
 * Reference: codex-rs/app-server/README.md in the openai/codex repo.
 *
 * WARNING: @openai/codex-sdk (v0.118.0) exists but only wraps `codex exec`
 * (non-interactive, fire-and-forget). It has NO support for `app-server`,
 * interactive approvals, or bidirectional JSON-RPC. We need app-server for
 * mobile approval routing (exec:request, patch:request, mcp:call), which is
 * why this client is hand-rolled. Re-evaluate if the SDK ever adds an
 * app-server wrapper or approval callbacks. See docs/plans/codex-app-server-migration.md.
 */

import { execFile, execFileSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { spawn as crossSpawn } from 'cross-spawn';
import { createInterface, type Interface as ReadlineInterface } from 'node:readline';
import WebSocket from 'ws';
import { logger } from '@/ui/logger';
import { markNativeForkReplay } from './codexImportedUsage';
import { SESSION_STREAM_MAX_TEXT_BYTES, type SessionTextDelta } from '@slopus/happy-wire';
import type {
    InitializeParams,
    NewConversationParams,
    NewConversationResponse,
    ResumeConversationParams,
    ResumeConversationResponse,
    ForkConversationParams,
    ForkConversationResponse,
    DeleteConversationParams,
    DeleteConversationResponse,
    ReadConversationParams,
    ReadConversationResponse,
    ThreadListParams,
    ThreadListResponse,
    RollbackConversationParams,
    RollbackConversationResponse,
    InjectItemsParams,
    InjectItemsResponse,
    McpResourceReadParams,
    McpResourceReadResponse,
    Thread,
    ThreadGoalClearResponse,
    ThreadGoalGetResponse,
    ThreadGoalSetResponse,
    ThreadGoalStatus,
    GetAccountTokenUsageResponse,
    ListMcpServerStatusParams,
    ListMcpServerStatusResponse,
    McpServerToolCallParams,
    McpServerToolCallResponse,
    ReviewStartParams,
    ReviewStartResponse,
    ThreadCompactStartResponse,
    InterruptConversationParams,
    ReviewDecision,
    EventMsg,
    JsonRpcRequest,
    JsonRpcResponse,
    ApprovalPolicy,
    SandboxMode,
    InputItem,
    Model,
    ModelListParams,
    ModelListResponse,
    ReasoningEffort,
    McpServerElicitationRequestResponse,
    ThreadSettings,
    ThreadItem,
    ThreadSampleResponse,
} from './codexAppServerTypes';
import type { SandboxConfig } from '@/persistence';
import { initializeSandbox, wrapForMcpTransport } from '@/sandbox/manager';
import packageJson from '../../package.json';
import { CodexMcpAppAdapter } from './mcpApps/CodexMcpAppAdapter';
import { assertCodexAccountConfig, assertCodexAccountThreadConfig, assertCodexAccountModel, CODEX_ACCOUNT_OVERRIDES, CODEX_ACCOUNT_PROVIDER, CODEX_ACCOUNT_CONFIG_ERROR, CODEX_ACCOUNT_UNSET_ENV } from './codexAccountConfig';
import { recoverCodexProviderIndex } from './codexProviderIndexRecovery';

type PendingRequest = {
    resolve: (result: unknown) => void;
    reject: (error: Error) => void;
    method: string;
    epoch: number;
};

type LegacyPatchChanges = Record<string, Record<string, unknown>>;

type NativeThreadConfiguration = {
    threadId: string;
    model: string;
    reasoningEffort: ReasoningEffort | null;
    approvalPolicy: ApprovalPolicy;
    sandbox: unknown;
};

const JSON_RPC_INVALID_PARAMS = -32602;
const sandboxPolicyTypes: Record<SandboxMode, string> = {
    'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess',
};
const codexMcpAppAdapter = new CodexMcpAppAdapter();

enum InitializeAttempt {
    McpUi = 'mcpUi',
    Legacy = 'legacy',
}

class JsonRpcResponseError extends Error {
    constructor(
        readonly method: string,
        readonly code: number,
        message: string,
        readonly data?: unknown,
    ) {
        super(`${method}: ${message} (code=${code})`);
        this.name = 'JsonRpcResponseError';
    }
}

function isInvalidInitializeParams(error: unknown): boolean {
    return error instanceof JsonRpcResponseError
        && error.method === 'initialize'
        && error.code === JSON_RPC_INVALID_PARAMS;
}

export type CodexApprovalAuthority = 'desktop' | 'paws';

export type CodexAccountRateLimitsResponse = {
    rateLimits: {
        limitId?: string | null;
        planType?: string | null;
        primary?: { usedPercent?: number; windowDurationMins?: number; resetsAt?: number } | null;
        secondary?: { usedPercent?: number; windowDurationMins?: number; resetsAt?: number } | null;
        credits?: unknown;
    } | null;
};

export type CodexAppServerConnection =
    | { type: 'spawn' }
    | {
        type: 'unixSocket';
        socketPath: string;
        connectTimeoutMs?: number;
        approvalAuthority?: CodexApprovalAuthority;
    };

export function resolveCodexAppServerConnection(
    env: NodeJS.ProcessEnv = process.env,
): CodexAppServerConnection {
    const mode = env.HAPPY_CODEX_APP_SERVER_MODE?.trim().toLowerCase();
    if (!mode || mode === 'spawn') {
        return { type: 'spawn' };
    }
    if (mode !== 'shared') {
        throw new Error(
            `Invalid HAPPY_CODEX_APP_SERVER_MODE=${env.HAPPY_CODEX_APP_SERVER_MODE}; expected "spawn" or "shared"`,
        );
    }

    const codexHome = env.CODEX_HOME?.trim() || join(homedir(), '.codex');
    const socketPath = env.HAPPY_CODEX_APP_SERVER_SOCKET?.trim()
        || join(codexHome, 'app-server-control', 'app-server-control.sock');
    if (!isAbsolute(socketPath)) {
        throw new Error('HAPPY_CODEX_APP_SERVER_SOCKET must be an absolute path');
    }
    const approvalAuthority = env.HAPPY_CODEX_APPROVAL_AUTHORITY?.trim().toLowerCase() || 'desktop';
    if (approvalAuthority !== 'desktop' && approvalAuthority !== 'paws') {
        throw new Error(
            `Invalid HAPPY_CODEX_APPROVAL_AUTHORITY=${env.HAPPY_CODEX_APPROVAL_AUTHORITY}; expected "desktop" or "paws"`,
        );
    }
    return { type: 'unixSocket', socketPath, approvalAuthority };
}

export type ApprovalHandler = (params: {
    type: 'exec' | 'patch' | 'mcp';
    callId: string;
    command?: string[];
    cwd?: string;
    fileChanges?: Record<string, unknown>;
    reason?: string | null;
    toolName?: string;
    input?: unknown;
    serverName?: string;
    message?: string;
}) => Promise<ReviewDecision>;

export class CodexAppServerRequestTimeoutError extends Error {
    constructor(method: string, timeoutMs: number) {
        super(`${method} timed out after ${timeoutMs}ms`);
        this.name = 'CodexAppServerRequestTimeoutError';
    }
}

/**
 * Check that `codex app-server` is available.
 */
export function resolveCodexExecutablePath(env: NodeJS.ProcessEnv = process.env): string {
    const configuredPath = env.HAPPY_CODEX_PATH?.trim();
    if (!configuredPath) {
        return 'codex';
    }
    if (!isAbsolute(configuredPath)) {
        throw new Error('HAPPY_CODEX_PATH must be an absolute path');
    }

    const invalidPairMessage =
        'HAPPY_CODEX_PATH must point to a Codex installation with a matching code-mode host';
    try {
        if (!existsSync(configuredPath)) {
            throw new Error(invalidPairMessage);
        }
        const resolvedCodexPath = realpathSync(configuredPath);
        const hostName = process.platform === 'win32'
            ? 'codex-code-mode-host.exe'
            : 'codex-code-mode-host';
        const hostPath = join(dirname(resolvedCodexPath), hostName);
        if (
            !existsSync(hostPath)
            || dirname(realpathSync(hostPath)) !== dirname(resolvedCodexPath)
        ) {
            throw new Error(invalidPairMessage);
        }
    } catch (error) {
        if (error instanceof Error && error.message === invalidPairMessage) {
            throw error;
        }
        throw new Error(invalidPairMessage);
    }
    return configuredPath;
}

const CODEX_VERSION_CHECK_TIMEOUT_MS = 5_000;

function isSupportedAppServerVersionOutput(version: string): boolean {
    const match = version.trim().match(/codex-cli\s+(\d+\.\d+\.\d+)/);
    if (!match) return false;
    const [, ver] = match;
    const [major, minor] = ver.split('.').map(Number);
    // app-server available in recent versions
    return major > 0 || minor >= 100;
}

export function isAppServerAvailable(command: string): boolean {
    try {
        const version = execFileSync(command, ['--version'], {
            encoding: 'utf8',
            timeout: CODEX_VERSION_CHECK_TIMEOUT_MS,
            windowsHide: true,
            killSignal: 'SIGKILL',
        });
        return isSupportedAppServerVersionOutput(version);
    } catch {
        return false;
    }
}

export async function isAppServerAvailableAsync(
    command: string,
    timeoutMs = CODEX_VERSION_CHECK_TIMEOUT_MS,
    env: NodeJS.ProcessEnv = process.env,
    signal?: AbortSignal,
): Promise<boolean> {
    if (signal?.aborted) return false;
    return await new Promise<boolean>((resolve) => {
        let settled = false;
        let child: ReturnType<typeof execFile> | null = null;
        const finish = (value: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(hardTimer);
            signal?.removeEventListener('abort', onAbort);
            resolve(value);
        };
        const killAndFail = () => {
            try {
                child?.kill('SIGKILL');
            } catch {
                // Ignore kill errors after exit.
            }
            finish(false);
        };
        const onAbort = () => killAndFail();
        signal?.addEventListener('abort', onAbort, { once: true });
        const hardTimer = setTimeout(killAndFail, timeoutMs);
        hardTimer.unref?.();
        try {
            child = execFile(
                command,
                ['--version'],
                {
                    encoding: 'utf8',
                    timeout: timeoutMs,
                    killSignal: 'SIGKILL',
                    env,
                    windowsHide: true,
                },
                (error, stdout) => {
                    if (error) {
                        finish(false);
                        return;
                    }
                    finish(isSupportedAppServerVersionOutput(typeof stdout === 'string' ? stdout : String(stdout ?? '')));
                },
            );
        } catch {
            finish(false);
        }
    });
}

function buildCodexProcessEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(base)) {
        if (typeof value === 'string' && !key.startsWith('HAPPY_RECONNECT_')) {
            env[key] = value;
        }
    }

    const codexProxy = env.HAPPY_CODEX_PROXY_URL || env.CODEX_PROXY_URL;
    if (codexProxy) {
        env.HTTP_PROXY = codexProxy;
        env.HTTPS_PROXY = codexProxy;
        env.ALL_PROXY = codexProxy;
        env.http_proxy = codexProxy;
        env.https_proxy = codexProxy;
        env.all_proxy = codexProxy;
    }

    if (base.HAPPY_CODEX_ACCOUNT_PROFILE_ID) for (const key of CODEX_ACCOUNT_UNSET_ENV) delete env[key];
    return env;
}

function normalizeRawFileChangeList(changes: unknown): LegacyPatchChanges | undefined {
    if (!Array.isArray(changes)) {
        return undefined;
    }

    const normalized: LegacyPatchChanges = {};
    for (const change of changes) {
        if (!change || typeof change !== 'object' || Array.isArray(change)) {
            continue;
        }

        const path = typeof change.path === 'string' ? change.path : null;
        if (!path) {
            continue;
        }

        const entry: Record<string, unknown> = {};
        const changeRecord = change as Record<string, unknown>;
        const kind = changeRecord.kind && typeof changeRecord.kind === 'object' && !Array.isArray(changeRecord.kind)
            ? changeRecord.kind as Record<string, unknown>
            : null;
        const type = typeof changeRecord.type === 'string'
            ? changeRecord.type
            : (typeof kind?.type === 'string' ? kind.type : null);
        const movePath = changeRecord.move_path ?? kind?.move_path ?? null;

        if (kind) {
            entry.kind = kind;
        } else if (type) {
            entry.kind = { type, move_path: movePath };
        }

        const diff = typeof changeRecord.diff === 'string'
            ? changeRecord.diff
            : (typeof changeRecord.unified_diff === 'string' ? changeRecord.unified_diff : null);
        if (diff !== null) {
            entry.diff = diff;
        }

        if (changeRecord.add && typeof changeRecord.add === 'object' && !Array.isArray(changeRecord.add)) {
            entry.add = changeRecord.add;
        }
        if (changeRecord.modify && typeof changeRecord.modify === 'object' && !Array.isArray(changeRecord.modify)) {
            entry.modify = changeRecord.modify;
        }
        if (changeRecord.delete && typeof changeRecord.delete === 'object' && !Array.isArray(changeRecord.delete)) {
            entry.delete = changeRecord.delete;
        }

        const content = typeof changeRecord.content === 'string' ? changeRecord.content : null;
        if (type === 'add' && content !== null) {
            entry.add = { content };
        }
        if (type === 'delete' && content !== null) {
            entry.delete = { content };
        }

        const oldContent = typeof changeRecord.oldContent === 'string'
            ? changeRecord.oldContent
            : (typeof changeRecord.old_content === 'string' ? changeRecord.old_content : null);
        const newContent = typeof changeRecord.newContent === 'string'
            ? changeRecord.newContent
            : (typeof changeRecord.new_content === 'string' ? changeRecord.new_content : null);
        if ((oldContent !== null || newContent !== null) && type !== 'add' && type !== 'delete') {
            entry.modify = {
                old_content: oldContent ?? '',
                new_content: newContent ?? '',
            };
        }

        normalized[path] = entry;
    }

    return Object.keys(normalized).length > 0 ? normalized : undefined;
}

export class CodexAppServerClient {
    private process: ChildProcess | null = null;
    private exitingProcesses = new Set<ChildProcess>();
    private connectEpoch = 0;
    private activeConnectAbort: AbortController | null = null;
    private activeConnectPromise: Promise<void> | null = null;
    private readline: ReadlineInterface | null = null;
    private socket: WebSocket | null = null;
    private nextId = 1;
    private pending = new Map<number, PendingRequest>();
    private processEpoch = 0;
    private connected = false;
    private sandboxConfig?: SandboxConfig;
    private sandboxCleanup: (() => Promise<void>) | null = null;
    public sandboxEnabled = false;
    private serviceTier: 'standard' | 'fast' = 'standard';
    public mcpUiCapability: 'enabled' | 'legacy' | null = null;

    // Session state
    private accountModelCatalog: Model[] | null = null;
    private modelCatalogRefresh: Promise<Model[]> | null = null;
    private modelCatalogConnectionScope: string | null = null;
    private modelCatalogRefreshEnabled = false;
    private _threadId: string | null = null;
    private _turnId: string | null = null;
    // Only a thread created here with no attempted mutations is safe to discard.
    // Resumed/forked threads and ambiguous failed sends may contain history.
    private replaceableEmptyThread = false;
    private freshThreadConfiguration: { epoch: number; configuration: NativeThreadConfiguration } | null = null;
    private freshThreadConfigurationRevision = 0;
    private preparingThreadConfiguration = false;
    private threadDefaults: {
        model?: string;
        cwd?: string;
        approvalPolicy?: ApprovalPolicy;
        sandbox?: SandboxMode;
        mcpServers?: Record<string, unknown>;
        developerInstructions?: string | null;
    } | null = null;

    // Turn completion tracking for the currently active sendTurnAndWait call.
    // A completion event only resolves once we have seen task_started for this turn.
    private pendingTurnCompletion: {
        resolve: (aborted: boolean) => void;
        turnId: string | null;
        timer: ReturnType<typeof setTimeout> | null;
        timeoutMs: number;
        label: string;
        approvalPauseDepth: number;
    } | null = null;

    // Tracks in-flight interruptTurn() RPCs so sendTurnAndWait can wait for them
    // before starting a new turn (prevents stale turn/interrupt from aborting the next turn).
    private pendingInterrupt: Promise<void> | null = null;
    private notificationProtocol: 'unknown' | 'legacy' | 'raw' = 'unknown';
    private startedTurnIds = new Set<string>();
    private completedTurnIds = new Set<string>();
    private pawsStartedTurnIds = new Set<string>();
    private pendingPawsTurnStart: {
        prompt: string;
        nativeLifecycleObserved: boolean;
        deferredUserItems: Array<{
            content: unknown;
            itemId: unknown;
            turnId: string | null;
        }>;
    } | null = null;
    private pendingPawsSteers = new Set<{ text: string; turnId: string; items: Array<{ content: unknown; itemId: unknown; turnId: string | null }> }>();
    private acceptedPawsSteers: Array<{ text: string; turnId: string }> = [];
    private pawsSteerItemIds = new Set<string>();
    private rawFileChangesByItemId = new Map<string, LegacyPatchChanges>();
    private predictionControllers = new Set<AbortController>();
    private _predictionRevision = 0;
    /** Auxiliary inference stays invisible while users read; never delays their next turn. */
    static readonly PREDICTION_TIMEOUT_MS = 20_000;

    get predictionRevision(): number { return this._predictionRevision; }

    /** Invalidate auxiliary inference without waiting or interrupting the root turn. */
    private invalidatePredictions(): void {
        this._predictionRevision++;
        for (const controller of this.predictionControllers) controller.abort();
    }

    async sampleThread(sourceTurnId: string, prompt: string, signal: AbortSignal): Promise<ThreadSampleResponse> {
        if (!this._threadId || this._turnId || signal.aborted) throw new Error('Prediction source unavailable');
        await this.assertAccountModel(this.threadDefaults?.model);
        if (!this._threadId || this._turnId || signal.aborted) throw new Error('Prediction source unavailable');
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal.addEventListener('abort', abort, { once: true });
        this.predictionControllers.add(controller);
        const epoch = this.processEpoch;
        try {
            return await this.request('thread/sample', {
                threadId: this._threadId, expectedTurnId: sourceTurnId, prompt,
                effort: 'low', threadSource: 'composer_predictions', turnTrigger: 'composer_predictions',
                // With inherited incremental tool definitions, the sample can
                // skip MCP startup/discovery. Upstream guards other model paths.
                disableMcp: true, interruptOnCancel: true,
            }, CodexAppServerClient.PREDICTION_TIMEOUT_MS, controller.signal, (requestId) => {
                if (this.processEpoch !== epoch) return;
                void this.request('thread/sample/cancel', { requestId }, 2_000).catch(() => {});
            }) as ThreadSampleResponse;
        } finally {
            signal.removeEventListener('abort', abort);
            this.predictionControllers.delete(controller);
        }
    }

    // Handlers set by the consumer (runCodex.ts)
    private eventHandler: ((msg: EventMsg) => void) | null = null;
    private textStreamHandler: ((event: SessionTextDelta) => void) | null = null;
    private textStreams = new Map<string, { text: string; delta: string; dirty: boolean }>();
    private closedTextItems = new Set<string>();
    private completedTextItems = new Set<string>();
    private textStreamBytes = 0;
    private textStreamTimer: ReturnType<typeof setTimeout> | null = null;
    private approvalHandler: ApprovalHandler | null = null;

    constructor(
        sandboxConfig?: SandboxConfig,
        private readonly connection: CodexAppServerConnection = { type: 'spawn' },
        private readonly processEnv: NodeJS.ProcessEnv = process.env,
        private readonly applicationPolicy?: NativeLaunchPolicy,
        private readonly workingDirectory?: string,
    ) {
        this.sandboxConfig = sandboxConfig;
        this.serviceTier = applicationPolicy?.binding.serviceTier === 'fast' ? 'fast' : 'standard';
    }

    get supportsModelCatalogRefresh(): boolean {
        return this.connection.type === 'spawn' && !this.applicationPolicy && this.modelCatalogConnectionScope !== null;
    }

    get threadId(): string | null {
        return this._threadId;
    }

    get turnId(): string | null {
        return this._turnId;
    }

    setEventHandler(handler: (msg: EventMsg) => void): void {
        this.eventHandler = handler;
    }

    setTextStreamHandler(handler: (event: SessionTextDelta) => void): void {
        this.textStreamHandler = handler;
    }

    private clearTextStreams(): void {
        if (this.textStreamTimer) clearTimeout(this.textStreamTimer);
        this.textStreamTimer = null;
        this.textStreams.clear();
        this.closedTextItems.clear();
        this.completedTextItems.clear();
        this.textStreamBytes = 0;
    }

    private flushTextStreams(): void {
        if (this.textStreamTimer) clearTimeout(this.textStreamTimer);
        this.textStreamTimer = null;
        if (!this._turnId) return;
        for (const [itemId, state] of this.textStreams) {
            if (!state.dirty) continue;
            state.dirty = false;
            this.textStreamHandler?.({ type: 'text-delta', turnId: this._turnId, itemId, delta: state.delta, text: state.text });
            state.delta = '';
        }
    }

    private handleTextDelta(params: any): void {
        const turnId = this.extractTurnId(params);
        const itemId = params?.itemId;
        const delta = params?.delta;
        if (!this._threadId || this.extractThreadId(params) !== this._threadId
            || !turnId || turnId !== this._turnId || this.completedTurnIds.has(turnId)
            || typeof itemId !== 'string' || !itemId || itemId.length > 512 || turnId.length > 512
            || typeof delta !== 'string' || !delta || this.closedTextItems.has(itemId)) return;
        const previous = this.textStreams.get(itemId);
        // Bound both text bytes and item bookkeeping for long or malformed turns.
        if (!previous && this.textStreams.size + this.closedTextItems.size >= 256) return;
        const bytes = Buffer.byteLength(delta, 'utf8');
        if (this.textStreamBytes + bytes > SESSION_STREAM_MAX_TEXT_BYTES) {
            this.closedTextItems.add(itemId);
            if (previous) this.textStreamBytes -= Buffer.byteLength(previous.text, 'utf8');
            this.textStreams.delete(itemId);
            return;
        }
        this.textStreamBytes += bytes;
        this.textStreams.set(itemId, { text: (previous?.text ?? '') + delta, delta: (previous?.delta ?? '') + delta, dirty: true });
        if (!previous) this.flushTextStreams();
        if (!this.textStreamTimer) {
            this.textStreamTimer = setTimeout(() => this.flushTextStreams(), 50);
            this.textStreamTimer.unref();
        }
    }

    setApprovalHandler(handler: ApprovalHandler): void {
        this.approvalHandler = handler;
    }

    private extractTurnId(params: any): string | null {
        const turnId = params?.turn?.id ?? params?.turnId ?? params?.turn_id ?? null;
        return typeof turnId === 'string' && turnId.length > 0 ? turnId : null;
    }

    private extractTurnStatus(params: any): string | null {
        const status = params?.turn?.status ?? params?.status ?? null;
        return typeof status === 'string' && status.length > 0 ? status : null;
    }

    private extractThreadId(params: any): string | null {
        const threadId = params?.threadId ?? params?.thread?.id ?? null;
        return typeof threadId === 'string' && threadId.length > 0 ? threadId : null;
    }

    private isRootThreadNotification(params: any): boolean {
        const threadId = this.extractThreadId(params);
        return !threadId || !this._threadId || threadId === this._threadId;
    }

    private childEventScope(params: any): { subagent?: string } {
        const threadId = this.extractThreadId(params);
        return threadId && this._threadId && threadId !== this._threadId
            ? { subagent: threadId }
            : {};
    }

    private userMessageText(content: unknown): string | null {
        if (!Array.isArray(content)) return null;
        const text = content
            .filter((item): item is { type: 'text'; text: string } => (
                item?.type === 'text' && typeof item.text === 'string'
            ))
            .map((item) => item.text)
            .join('\n');
        return text.length > 0 ? text : null;
    }

    private rememberPawsStartedTurn(turnId: string): void {
        this.pawsStartedTurnIds.add(turnId);
        const oldest = this.pawsStartedTurnIds.values().next().value;
        if (this.pawsStartedTurnIds.size > 256 && typeof oldest === 'string') {
            this.pawsStartedTurnIds.delete(oldest);
        }
    }

    private suppressPawsSteerEcho(item: { content: unknown; itemId: unknown; turnId: string | null }): boolean {
        if (typeof item.itemId === 'string' && this.pawsSteerItemIds.has(item.itemId)) return true;
        const text = this.userMessageText(item.content);
        const pending = [...this.pendingPawsSteers].find((steer) => steer.turnId === item.turnId && steer.text === text);
        if (pending) {
            pending.items.push(item);
            return true;
        }
        const acceptedIndex = this.acceptedPawsSteers.findIndex((steer) => steer.turnId === item.turnId && steer.text === text);
        if (acceptedIndex < 0) return false;
        this.acceptedPawsSteers.splice(acceptedIndex, 1);
        if (typeof item.itemId === 'string') this.pawsSteerItemIds.add(item.itemId);
        return true;
    }

    private emitExternalUserItem(item: { content: unknown; itemId: unknown; turnId: string | null }): void {
        this.eventHandler?.({
            type: 'user_message',
            content: item.content,
            item_id: item.itemId,
            turn_id: item.turnId,
        });
    }

    private settlePawsTurnStart(turnId: string | null, accepted: boolean): void {
        const pending = this.pendingPawsTurnStart;
        this.pendingPawsTurnStart = null;
        if (!pending) return;

        if (accepted && turnId) {
            this.rememberPawsStartedTurn(turnId);
        }
        for (const item of pending.deferredUserItems) {
            if (!accepted || !turnId || item.turnId !== turnId) {
                this.emitExternalUserItem(item);
            }
        }
    }

    private shouldHandleRawNotification(method: string): boolean {
        const isRawNotification = method === 'thread/started'
            || method === 'turn/started'
            || method === 'turn/completed'
            || method === 'thread/settings/updated'
            || method === 'thread/status/changed'
            || method === 'thread/tokenUsage/updated'
            || method.startsWith('item/');

        if (!isRawNotification) {
            return false;
        }

        if (this.notificationProtocol === 'legacy') {
            return false;
        }

        if (this.notificationProtocol === 'unknown') {
            this.notificationProtocol = 'raw';
        }

        return true;
    }

    /** Native transport process identity, used to keep an orphaned writer excluded after worker death. */
    get artifactWriterPid(): number | undefined { return this.connection.type === 'spawn' ? this.process?.pid : undefined; }

    private emitRawTurnCompletion(
        turnId: string | null,
        status: string | null,
        error: unknown,
        source: string,
    ): void {
        const aborted = (error !== undefined && error !== null) || status === 'failed' || status === 'cancelled' || status === 'canceled' || status === 'aborted' || status === 'interrupted';

        // A timed-out turn may acknowledge its interrupt after a new start
        // request, before that request has supplied its own turnId.
        if (turnId && this.completedTurnIds.has(turnId)) return;
        if (turnId && this._turnId && turnId !== this._turnId) return;
        if (this.pendingPawsTurnStart) this.pendingPawsTurnStart.nativeLifecycleObserved = true;
        this.flushTextStreams();
        this.clearTextStreams();

        this.tryResolvePendingTurn(aborted, turnId, source);
        this._turnId = null;

        if (turnId) {
            this.completedTurnIds.add(turnId);
        }

        if (aborted) {
            this.eventHandler?.({
                type: 'turn_aborted',
                ...(turnId ? { turn_id: turnId } : {}),
                ...(status ? { status } : {}),
                ...(error !== undefined && error !== null ? { error } : {}),
            });
            return;
        }

        this.eventHandler?.({
            type: 'task_complete',
            ...(turnId ? { turn_id: turnId } : {}),
            ...(status ? { status } : {}),
            ...(error !== undefined && error !== null ? { error } : {}),
        });
    }

    private emitTaskStarted(turnId: string | null, event?: EventMsg): void {
        this.invalidateFreshThreadConfiguration();
        this.replaceableEmptyThread = false;
        if (turnId && this.completedTurnIds.has(turnId)) {
            return;
        }
        if (turnId && this.startedTurnIds.has(turnId)) {
            return;
        }
        if (this.pendingPawsTurnStart) this.pendingPawsTurnStart.nativeLifecycleObserved = true;
        this.invalidatePredictions();
        if (turnId) {
            if (this._turnId !== turnId) this.clearTextStreams();
            this._turnId = turnId;
            this.startedTurnIds.add(turnId);
        }
        this.markPendingTurnStarted(turnId);
        this.eventHandler?.(event ?? {
            type: 'task_started',
            ...(turnId ? { turn_id: turnId } : {}),
        });
    }

    private handleRawNotification(method: string, params: any): boolean {
        if (!this.shouldHandleRawNotification(method)) {
            return false;
        }

        if (method.startsWith('item/')) {
            // Item lifecycle notifications prove the root turn (or one of its
            // delegated child turns) is still making observable progress.
            this.markPendingTurnActivity(
                this.isRootThreadNotification(params) ? this.extractTurnId(params) : null,
            );
        }

        if (method === 'turn/started') {
            if (!this.isRootThreadNotification(params)) {
                return true;
            }
            const turnId = this.extractTurnId(params);
            this.emitTaskStarted(turnId);
            return true;
        }

        if (method === 'turn/completed') {
            if (!this.isRootThreadNotification(params)) {
                const threadId = this.extractThreadId(params);
                if (threadId) {
                    this.eventHandler?.({
                        type: 'subagent_completed',
                        subagent: threadId,
                        status: this.extractTurnStatus(params),
                        error: params?.turn?.error ?? params?.error,
                    });
                }
                return true;
            }
            this.emitRawTurnCompletion(
                this.extractTurnId(params),
                this.extractTurnStatus(params),
                params?.turn?.error ?? params?.error,
                method,
            );
            return true;
        }

        if (method === 'thread/settings/updated') {
            if (!this.isRootThreadNotification(params)) {
                return true;
            }
            this.invalidatePredictions();
            this.invalidateFreshThreadConfiguration();
            const threadId = typeof params?.threadId === 'string' ? params.threadId : null;
            const threadSettings = params?.threadSettings as ThreadSettings | undefined;
            if (threadSettings && typeof threadSettings.model === 'string') {
                this.threadDefaults = { ...this.threadDefaults, model: threadSettings.model };
                this.eventHandler?.({
                    type: 'thread_settings_updated',
                    ...(threadId ? { thread_id: threadId } : {}),
                    thread_settings: threadSettings,
                });
            }
            return true;
        }

        if (method === 'thread/status/changed') {
            // A parent thread may become idle while spawned agents are still running.
            // Only turn/completed is authoritative enough to close the Happy turn.
            return true;
        }

        if (method === 'thread/tokenUsage/updated') {
            if (!this.isRootThreadNotification(params)) {
                return true;
            }
            this.markPendingTurnActivity(this.extractTurnId(params));
            const tokenUsage = params?.tokenUsage;
            if (tokenUsage && typeof tokenUsage === 'object') {
                this.eventHandler?.({
                    type: 'token_count',
                    ...tokenUsage,
                });
            }
            return true;
        }

        if (method === 'item/agentMessage/delta') {
            this.handleTextDelta(params);
            return true;
        }

        const item = params?.item;
        if (!item || typeof item !== 'object') {
            return method.startsWith('item/');
        }

        const rootTurnId = this.isRootThreadNotification(params) ? this.extractTurnId(params) : null;
        const eventScope = {
            ...this.childEventScope(params),
            ...(rootTurnId ? { turn_id: rootTurnId } : {}),
        };

        if (item.type === 'mcpToolCall' && (method === 'item/started' || method === 'item/completed')) {
            const normalized = codexMcpAppAdapter.normalizeItem(
                item as Extract<ThreadItem, { type: 'mcpToolCall' }>,
            );
            const notificationThreadId = this.extractThreadId(params);
            this.eventHandler?.({
                type: method === 'item/started' ? 'mcp_tool_call_begin' : 'mcp_tool_call_end',
                call_id: normalized.callId,
                callId: normalized.callId,
                item_id: item.id,
                ...(notificationThreadId ? { thread_id: notificationThreadId } : {}),
                mcp_call: normalized,
                status: item.status,
                error: item.error,
                ...eventScope,
            });
            return true;
        }

        if (method === 'item/completed' && item.type === 'userMessage') {
            // A turn submitted through this Bridge already exists in Paws as the
            // incoming user message. Only mirror user items created by another
            // client of the shared app-server (for example Codex Desktop).
            if (!this.isRootThreadNotification(params)) {
                return true;
            }
            const userItem = {
                content: item.content,
                itemId: item.id,
                turnId: this.extractTurnId(params),
            };
            if (this.suppressPawsSteerEcho(userItem)) return true;
            if (userItem.turnId && this.pawsStartedTurnIds.has(userItem.turnId)) {
                return true;
            }
            const pendingStart = this.pendingPawsTurnStart;
            if (pendingStart && this.userMessageText(item.content) === pendingStart.prompt) {
                // The app-server may publish the item before replying to turn/start.
                // Defer only this matching candidate until the authoritative turn
                // ID arrives, so an overlapping Desktop turn is not hidden.
                pendingStart.deferredUserItems.push(userItem);
                return true;
            }
            this.emitExternalUserItem(userItem);
            return true;
        }

        if (method === 'item/completed' && item.type === 'subAgentActivity') {
            const kind = item.kind;
            const agentThreadId = typeof item.agentThreadId === 'string'
                ? item.agentThreadId
                : (typeof item.agent_thread_id === 'string' ? item.agent_thread_id : null);

            if (kind === 'started' && agentThreadId) {
                const callId = typeof item.id === 'string' ? item.id : '';
                const agentPath = typeof item.agentPath === 'string'
                    ? item.agentPath
                    : (typeof item.agent_path === 'string' ? item.agent_path : null);
                const common = {
                    call_id: callId,
                    callId,
                    tool: 'spawnAgent',
                    receiver_thread_ids: [agentThreadId],
                    prompt: agentPath,
                    agent_path: agentPath,
                    ...eventScope,
                };
                this.eventHandler?.({
                    type: 'collab_agent_tool_begin',
                    ...common,
                });
                this.eventHandler?.({
                    type: 'collab_agent_tool_end',
                    ...common,
                    status: 'completed',
                });
            }
            return true;
        }

        if (item.type === 'collabAgentToolCall') {
            const callId = typeof item.id === 'string' ? item.id : '';
            const receiverThreadIds = Array.isArray(item.receiverThreadIds)
                ? item.receiverThreadIds.filter((value: unknown): value is string => typeof value === 'string' && value.length > 0)
                : [];
            const common = {
                call_id: callId,
                callId,
                tool: item.tool,
                sender_thread_id: item.senderThreadId,
                receiver_thread_ids: receiverThreadIds,
                prompt: item.prompt,
                model: item.model,
                reasoning_effort: item.reasoningEffort,
                agents_states: item.agentsStates,
                ...eventScope,
            };

            if (method === 'item/started') {
                this.eventHandler?.({
                    type: 'collab_agent_tool_begin',
                    ...common,
                });
                return true;
            }

            if (method === 'item/completed') {
                this.eventHandler?.({
                    type: 'collab_agent_tool_end',
                    ...common,
                    status: item.status,
                });
                return true;
            }
        }

        if (method === 'item/started' && item.type === 'commandExecution') {
            const callId = typeof item.id === 'string' ? item.id : '';
            this.eventHandler?.({
                type: 'exec_command_begin',
                call_id: callId,
                callId,
                command: item.command,
                cwd: item.cwd,
                description: item.command,
                ...eventScope,
            });
            return true;
        }

        if (method === 'item/completed' && item.type === 'commandExecution') {
            const callId = typeof item.id === 'string' ? item.id : '';
            this.eventHandler?.({
                type: 'exec_command_end',
                call_id: callId,
                callId,
                output: item.aggregatedOutput ?? '',
                exit_code: item.exitCode ?? null,
                duration_ms: item.durationMs ?? null,
                status: item.status,
                cwd: item.cwd,
                command: item.command,
                ...eventScope,
            });
            return true;
        }

        if (item.type === 'fileChange') {
            const callId = typeof item.id === 'string' ? item.id : '';
            const changes = normalizeRawFileChangeList(item.changes);

            if (callId && changes) {
                this.rawFileChangesByItemId.set(callId, changes);
            }

            if (method === 'item/started') {
                this.eventHandler?.({
                    type: 'patch_apply_begin',
                    call_id: callId,
                    callId,
                    changes: changes ?? {},
                    ...eventScope,
                });
                return true;
            }

            if (method === 'item/completed') {
                this.eventHandler?.({
                    type: 'patch_apply_end',
                    call_id: callId,
                    callId,
                    status: item.status,
                    ...eventScope,
                });

                if (callId && (item.status === 'completed' || item.status === 'failed' || item.status === 'declined')) {
                    this.rawFileChangesByItemId.delete(callId);
                }
                return true;
            }
        }

        if (method === 'item/completed' && item.type === 'agentMessage') {
            const text = typeof item.text === 'string' ? item.text : '';
            const turnId = this.extractTurnId(params);
            if (this.isRootThreadNotification(params) && turnId && this.completedTurnIds.has(turnId)) return true;
            if (this.isRootThreadNotification(params) && turnId === this._turnId && typeof item.id === 'string') {
                const state = this.textStreams.get(item.id);
                // A size-suppressed preview still needs its authoritative final.
                if (this.completedTextItems.has(item.id)) return true;
                this.flushTextStreams();
                if (state) this.textStreamBytes -= Buffer.byteLength(state.text, 'utf8');
                this.textStreams.delete(item.id);
                if (this.closedTextItems.size < 512) {
                    this.closedTextItems.add(item.id);
                    this.completedTextItems.add(item.id);
                }
            }
            if (text.length > 0) {
                this.eventHandler?.({
                    type: 'agent_message',
                    message: text,
                    item_id: item.id,
                    phase: item.phase,
                    delivery: item.delivery,
                    questions: item.questions,
                    ...(turnId ? { turn_id: turnId } : {}),
                    ...eventScope,
                });
            }

            // Item completion only closes this message. Codex can label an async
            // user-input question final_answer and continue the same turn after
            // it. Keep the turn, inactivity watchdog, and interrupt target alive
            // until turn/completed supplies the actual terminal status.
            return true;
        }

        if (method === 'item/completed' && item.type === 'exitedReviewMode') {
            const review = typeof item.review === 'string' ? item.review : '';
            const turnId = this.extractTurnId(params);
            if (review.length > 0) {
                this.eventHandler?.({
                    type: 'agent_message',
                    message: review,
                    item_id: item.id,
                    phase: 'final_answer',
                    ...(turnId ? { turn_id: turnId } : {}),
                    ...eventScope,
                });
            }

            // Review output is an item too; wait for the enclosing turn to end.
            return true;
        }

        return method.startsWith('item/');
    }

    // ─── Lifecycle ──────────────────────────────────────────────

    async connect(options?: { signal?: AbortSignal }): Promise<void> {
        if (this.connected) return;
        if (options?.signal?.aborted) {
            throw new Error('Codex connect aborted');
        }
        this.mcpUiCapability = null;

        const attemptEpoch = ++this.connectEpoch;
        const abortController = new AbortController();
        const onExternalAbort = () => abortController.abort();
        options?.signal?.addEventListener('abort', onExternalAbort, { once: true });
        this.activeConnectAbort = abortController;
        const assertConnectActive = () => {
            if (this.connectEpoch !== attemptEpoch || abortController.signal.aborted) {
                throw new Error('Codex connect aborted');
            }
        };

        const run = (async () => {
            const codexCommand = this.connection.type === 'spawn'
                ? resolveCodexExecutablePath(this.processEnv)
                : undefined;
            if (codexCommand) {
                const available = await isAppServerAvailableAsync(
                    codexCommand,
                    CODEX_VERSION_CHECK_TIMEOUT_MS,
                    this.processEnv,
                    abortController.signal,
                );
                assertConnectActive();
                if (!available) {
                    throw new Error(
                        'Codex CLI is not installed\n\n' +
                        'Please install Codex CLI using one of these methods:\n\n' +
                        'Option 1 - npm (recommended):\n  npm install -g @openai/codex\n\n' +
                        'Option 2 - Homebrew (macOS):\n  brew install --cask codex\n\n' +
                        'Alternatively, use Claude Code:\n  happy claude',
                    );
                }
            }

            try {
                assertConnectActive();
                await this.connectWithCapabilityFallback(codexCommand, assertConnectActive);
                assertConnectActive();
                if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) await this.assertAccountConfig();
                assertConnectActive();
                if (this.modelCatalogRefreshEnabled) {
                    try { await this.prepareModelCatalogRefresh(); }
                    catch (error) { logger.debug('[Codex] Model catalog refresh unavailable after reconnect', error); }
                }
            } catch (error) {
                await this.disconnectInternal({ preserveThreadState: this._threadId !== null });
                throw error;
            }
        })().finally(() => {
            options?.signal?.removeEventListener('abort', onExternalAbort);
            if (this.activeConnectAbort === abortController) {
                this.activeConnectAbort = null;
            }
            if (this.activeConnectPromise === run) {
                this.activeConnectPromise = null;
            }
        });
        this.activeConnectPromise = run;
        return run;
    }

    private async connectWithCapabilityFallback(codexCommand?: string, assertConnectActive?: () => void): Promise<void> {
        try {
            assertConnectActive?.();
            await this.openTransport(codexCommand, assertConnectActive);
            assertConnectActive?.();
            await this.initializeConnection(InitializeAttempt.McpUi);
            assertConnectActive?.();
            this.mcpUiCapability = 'enabled';
        } catch (error) {
            if (!isInvalidInitializeParams(error)) throw error;
            assertConnectActive?.();
            await this.disconnectInternal({ preserveThreadState: true });
            assertConnectActive?.();
            await this.openTransport(codexCommand, assertConnectActive);
            assertConnectActive?.();
            await this.initializeConnection(InitializeAttempt.Legacy);
            assertConnectActive?.();
            this.mcpUiCapability = 'legacy';
        }
    }

    private async openTransport(codexCommand?: string, assertConnectActive?: () => void): Promise<void> {
        assertConnectActive?.();
        if (this.connection.type === 'unixSocket') {
            if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) throw new Error(CODEX_ACCOUNT_CONFIG_ERROR);
            await this.connectUnixSocket(this.connection);
            return;
        }

        await this.openLocalProcessTransport(codexCommand ?? resolveCodexExecutablePath(this.processEnv), assertConnectActive);
    }

    private async openLocalProcessTransport(codexCommand: string, assertConnectActive?: () => void): Promise<void> {
        assertConnectActive?.();
        this.accountModelCatalog = null;
        if (this.applicationPolicy && !await verifyRestrictedCodex(codexCommand)) throw new Error('unsupported-runtime');
        assertConnectActive?.();
        let command = codexCommand;
        let args = ['app-server', '--listen', 'stdio://', '-c', `service_tier=\"${this.serviceTier}\"`];
        if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) {
            for (const [key, value] of Object.entries(CODEX_ACCOUNT_OVERRIDES)) args.push('-c', `${key}=${JSON.stringify(value)}`);
        }
        if (this.processEnv.HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY === '1') {
            args.push('-c', 'features.skip_host_skill_discovery=true');
        }
        if (this.applicationPolicy) {
            for (const [key, value] of Object.entries((this.applicationPolicy ? nativeCodexConfig(this.applicationPolicy) : {}))) args.push('-c', `${key}=${JSON.stringify(value)}`);
        }
        this.sandboxEnabled = false;

        if (this.sandboxConfig?.enabled && process.platform !== 'win32') {
            try {
                this.sandboxCleanup = await initializeSandbox(this.sandboxConfig, process.cwd());
                const wrapped = await wrapForMcpTransport(codexCommand, args);
                command = wrapped.command;
                args = wrapped.args;
                this.sandboxEnabled = true;
                logger.info(`[CodexAppServer] Sandbox enabled`);
            } catch (error) {
                logger.warn('[CodexAppServer] Failed to initialize sandbox; continuing without.', error);
                this.sandboxCleanup = null;
            }
        }
        assertConnectActive?.();

        // Build env — same filtering as the old MCP client, with Codex-specific proxy isolation.
        const env = this.applicationPolicy
            ? restrictedCodexEnv(this.processEnv.CODEX_HOME!, this.applicationPolicy.directory, this.processEnv)
            : buildCodexProcessEnv(this.processEnv);
        delete env.HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY;
        // Mute noisy rollout list logging
        const filter = 'codex_core::rollout::list=off';
        if (!env.RUST_LOG) {
            env.RUST_LOG = filter;
        } else if (!env.RUST_LOG.includes('codex_core::rollout::list=')) {
            env.RUST_LOG += `,${filter}`;
        }
        if (this.sandboxEnabled) {
            env.CODEX_SANDBOX = 'seatbelt';
        }

        logger.debug(`[CodexAppServer] Spawning: ${command} ${args.join(' ')}`);

        const epoch = ++this.processEpoch;
        // Use cross-spawn so npm-installed wrappers (codex.cmd / codex.ps1) resolve on Windows.
        // Native child_process.spawn fails with ENOENT for .cmd shims (issues #980, #1016).
        const proc = crossSpawn(command, args, {
            stdio: ['pipe', 'pipe', 'pipe'],
            // The account home is a sanitized configuration snapshot. Starting
            // in the user's home would load its .codex directory again as a
            // project layer before the process-wide model catalog is created.
            // Thread/turn requests below retain the actual working directory.
            cwd: this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID ? this.processEnv.CODEX_HOME : this.workingDirectory,
            env,
            windowsHide: true,
        });
        this.process = proc;

        proc.on('error', (err) => {
            logger.debug('[CodexAppServer] Process error:', err);
        });

        proc.on('exit', (code, signal) => {
            logger.debug(`[CodexAppServer] Process exited: code=${code} signal=${signal}`);
            // Ignore stale process exits from prior generations during reconnect.
            if (this.process !== proc || this.processEpoch !== epoch) {
                logger.debug('[CodexAppServer] Ignoring stale process exit');
                return;
            }
            this.connected = false;
            this.invalidateFreshThreadConfiguration();
            // Reject all pending requests
            for (const [id, req] of this.pending) {
                if (req.epoch !== epoch) continue;
                req.reject(new Error(`Codex process exited (code=${code}) while waiting for ${req.method}`));
                this.pending.delete(id);
            }
            // Resolve pending turn completion (treat as abort)
            this.resolvePendingTurn(true);
        });

        // Pipe stderr for debug logging
        proc.stderr?.on('data', (chunk: Buffer) => {
            if (this.process !== proc || this.processEpoch !== epoch) return;
            const text = chunk.toString().trim();
            if (text) logger.debug(`[CodexAppServer:stderr] ${text}`);
        });

        // Parse newline-delimited JSON from stdout
        this.readline = createInterface({ input: proc.stdout! });
        this.readline.on('line', (line) => {
            if (this.process !== proc || this.processEpoch !== epoch) return;
            this.handleLine(line, epoch);
        });
    }

    private async connectUnixSocket(
        connection: Extract<CodexAppServerConnection, { type: 'unixSocket' }>,
    ): Promise<void> {
        this.sandboxEnabled = false;
        if (this.sandboxConfig?.enabled) {
            logger.warn('[CodexAppServer] Client sandbox is ignored when using a shared app-server');
        }

        const epoch = ++this.processEpoch;
        const socketUrl = `ws+unix://${connection.socketPath}:/`;
        const socket = new WebSocket(socketUrl, {
            handshakeTimeout: connection.connectTimeoutMs ?? 5_000,
            perMessageDeflate: false,
        });
        this.socket = socket;

        socket.on('message', (data, isBinary) => {
            if (this.socket !== socket || this.processEpoch !== epoch) return;
            if (isBinary) {
                logger.warn('[CodexAppServer] Ignoring unexpected binary message from shared app-server');
                return;
            }
            this.handleLine(data.toString(), epoch);
        });
        socket.on('error', (error) => {
            if (this.socket !== socket || this.processEpoch !== epoch) return;
            logger.debug('[CodexAppServer] Shared socket error:', error);
        });
        socket.on('close', (code, reason) => {
            if (this.socket !== socket || this.processEpoch !== epoch) return;
            this.socket = null;
            this.connected = false;
            for (const [id, request] of this.pending) {
                if (request.epoch !== epoch) continue;
                request.reject(new Error(
                    `Shared Codex app-server connection closed (${code}${reason.length > 0 ? `: ${reason.toString()}` : ''}) while waiting for ${request.method}`,
                ));
                this.pending.delete(id);
            }
            this.resolvePendingTurn(true);
        });

        await new Promise<void>((resolve, reject) => {
            const handleOpen = (): void => {
                socket.off('error', handleConnectError);
                socket.off('close', handleConnectClose);
                resolve();
            };
            const handleConnectError = (error: Error): void => {
                socket.off('open', handleOpen);
                socket.off('close', handleConnectClose);
                reject(new Error(`Unable to connect to shared Codex app-server at ${connection.socketPath}: ${error.message}`));
            };
            const handleConnectClose = (): void => {
                socket.off('open', handleOpen);
                socket.off('error', handleConnectError);
                reject(new Error(`Shared Codex app-server closed before initialization at ${connection.socketPath}`));
            };
            socket.once('open', handleOpen);
            socket.once('error', handleConnectError);
            socket.once('close', handleConnectClose);
        });

        logger.debug(`[CodexAppServer] Connected to shared Unix socket: ${connection.socketPath}`);
    }

    private async initializeConnection(attempt: InitializeAttempt): Promise<void> {
        // Perform initialize handshake
        const initParams: InitializeParams = {
            clientInfo: {
                name: 'happy-codex',
                title: 'Happy Codex Client',
                version: packageJson.version,
            },
            capabilities: attempt === InitializeAttempt.McpUi
                ? {
                    experimentalApi: true,
                    extensions: {
                        'io.modelcontextprotocol/ui': {
                            mimeTypes: ['text/html;profile=mcp-app'],
                        },
                    },
                }
                : { experimentalApi: true },
        };
        await this.request('initialize', initParams);
        this.notify('initialized');
        this.connected = true;
        logger.debug('[CodexAppServer] Connected and initialized');
    }

    private async disconnectInternal(opts?: { preserveThreadState?: boolean }): Promise<void> {
        this.invalidatePredictions();
        this.clearTextStreams();
        if (!this.connected && !this.process && !this.socket) return;

        const proc = this.process;
        const socket = this.socket;
        const pid = proc?.pid;
        const epoch = this.processEpoch;
        logger.debug(`[CodexAppServer] Disconnecting; pid=${pid ?? 'none'} shared=${socket !== null}`);

        this.readline?.close();
        this.readline = null;
        this.socket = null;

        try {
            proc?.stdin?.end();
            proc?.kill('SIGTERM');
        } catch { /* ignore */ }

        if (proc && proc.exitCode === null && proc.signalCode === null) {
            this.exitingProcesses.add(proc);
            proc.once('exit', () => {
                this.exitingProcesses.delete(proc);
            });
        }

        // Force kill after 2s (unref so timer doesn't block process exit)
        if (pid) {
            const killTimer = setTimeout(() => {
                try {
                    process.kill(pid, 0); // check alive
                    process.kill(pid, 'SIGKILL');
                } catch { /* already dead */ }
            }, 2000);
            killTimer.unref();
        }

        if (socket) {
            await new Promise<void>((resolve) => {
                if (socket.readyState === WebSocket.CLOSED) {
                    resolve();
                    return;
                }
                const timer = setTimeout(resolve, 1_000);
                timer.unref();
                socket.once('close', () => {
                    clearTimeout(timer);
                    resolve();
                });
                if (socket.readyState === WebSocket.CONNECTING) {
                    socket.terminate();
                } else {
                    socket.close(1000, 'Paws client disconnected');
                }
            });
        }

        this.process = null;
        this.invalidateFreshThreadConfiguration();
        this.connected = false;
        this.modelCatalogConnectionScope = null;
        this._turnId = null;
        this.notificationProtocol = 'unknown';
        this.startedTurnIds.clear();
        this.completedTurnIds.clear();
        this.settlePawsTurnStart(null, false);
        if (!opts?.preserveThreadState) {
            this._threadId = null;
            this.replaceableEmptyThread = false;
            this.threadDefaults = null;
            this.pawsStartedTurnIds.clear();
            this.pendingPawsSteers.clear();
            this.acceptedPawsSteers = [];
            this.pawsSteerItemIds.clear();
        }

        // Fail in-flight requests from this process generation.
        for (const [id, req] of this.pending) {
            if (req.epoch !== epoch) continue;
            req.reject(new Error(`Codex process disconnected while waiting for ${req.method}`));
            this.pending.delete(id);
        }

        // Resolve pending turn completion (treat as abort)
        this.resolvePendingTurn(true);

        if (this.sandboxCleanup) {
            try { await this.sandboxCleanup(); } catch { /* ignore */ }
            this.sandboxCleanup = null;
        }
        this.sandboxEnabled = false;

        logger.debug('[CodexAppServer] Disconnected');
    }

    async disconnect(options?: { waitForExit?: boolean }): Promise<void> {
        // Synchronously invalidate and abort any in-flight `connect()` (including `--version`
        // pre-check) so a timed-out connect can NEVER resume and spawn app-server after disconnect.
        ++this.connectEpoch;
        this.activeConnectAbort?.abort();
        const pendingConnect = this.activeConnectPromise;

        const collectProcesses = (): Set<ChildProcess> => {
            const set = new Set<ChildProcess>();
            if (this.process) set.add(this.process);
            for (const proc of this.exitingProcesses) {
                set.add(proc);
            }
            return set;
        };
        const toAwait = options?.waitForExit ? collectProcesses() : new Set<ChildProcess>();
        // Probe credentials must not be read/deleted while ANY spawned producer can still write
        // (including processes signaled during an earlier failed `connect()` attempt).
        const waitForProcessExit = (proc: ChildProcess): Promise<void> => (
            proc.exitCode === null && proc.signalCode === null
                ? new Promise<void>((resolve, reject) => {
                    const onExit = () => {
                        clearTimeout(timer);
                        this.exitingProcesses.delete(proc);
                        resolve();
                    };
                    const timer = setTimeout(() => {
                        proc.removeListener('exit', onExit);
                        reject(new Error('Codex process did not exit before credential recovery'));
                    }, 5_000);
                    proc.once('exit', onExit);
                })
                : Promise.resolve()
        );
        const exited = toAwait.size > 0
            ? Promise.all([...toAwait].map(waitForProcessExit)).then(() => undefined)
            : Promise.resolve();
        await Promise.all([this.disconnectInternal(), exited]);

        if (options?.waitForExit && pendingConnect) {
            let connectTimer: ReturnType<typeof setTimeout> | null = null;
            try {
                await Promise.race([
                    pendingConnect.catch(() => undefined),
                    new Promise<never>((_resolve, reject) => {
                        connectTimer = setTimeout(() => {
                            reject(new Error('Codex connect did not settle before credential recovery'));
                        }, 5_000);
                        connectTimer.unref?.();
                    }),
                ]);
            } finally {
                if (connectTimer) clearTimeout(connectTimer);
            }
            const residual = collectProcesses();
            if (residual.size > 0) {
                await Promise.all([
                    this.disconnectInternal(),
                    Promise.all([...residual].map(waitForProcessExit)).then(() => undefined),
                ]);
            }
        }
    }

    private buildThreadConfig(mcpServers?: Record<string, unknown>, effort?: ReasoningEffort): Record<string, unknown> | null {
        const config = { ...(this.applicationPolicy ? nativeCodexConfig(this.applicationPolicy) : {}), ...(mcpServers ? { mcp_servers: mcpServers } : {}),
            ...(effort ? { model_reasoning_effort: effort } : {}),
            ...(this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID ? CODEX_ACCOUNT_OVERRIDES : {}) };
        return Object.keys(config).length ? config : null;
    }

    private async assertAccountConfig(cwd?: string): Promise<void> {
        if (!this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) return;
        try {
            // Without cwd this reads the same thread-agnostic account snapshot
            // used to initialize app-server, rather than rediscovering host
            // project configuration that cannot replace its startup catalog.
            const result = await this.request('config/read', { includeLayers: false }) as { config?: unknown };
            assertCodexAccountConfig(result?.config);
            // Keep checking the actual thread's routing/authentication layers.
            // Only its catalog field is startup-only; provider extras such as
            // env_key or headers must still fail closed before a thread RPC.
            if (cwd) {
                const thread = await this.request('config/read', { includeLayers: false, cwd }) as { config?: unknown };
                assertCodexAccountThreadConfig(thread?.config);
            }
        } catch { throw new Error(CODEX_ACCOUNT_CONFIG_ERROR); }
    }

    private rememberThreadDefaults(opts: {
        model?: string;
        cwd?: string;
        approvalPolicy?: ApprovalPolicy;
        sandbox?: SandboxMode;
        mcpServers?: Record<string, unknown>;
        developerInstructions?: string | null;
    }): void {
        this.threadDefaults = {
            model: opts.model,
            cwd: opts.cwd,
            approvalPolicy: opts.approvalPolicy,
            sandbox: opts.sandbox,
            mcpServers: opts.mcpServers,
            ...(opts.developerInstructions !== undefined ? { developerInstructions: opts.developerInstructions } : {}),
        };
    }

    async listModels(opts?: ModelListParams): Promise<ModelListResponse> {
        const params: ModelListParams = {
            cursor: opts?.cursor ?? null,
            includeHidden: opts?.includeHidden ?? null,
            limit: opts?.limit ?? null,
        };
        return await this.request('model/list', params) as ModelListResponse;
    }

    async readEffectiveModelConfiguration(): Promise<Record<string, unknown>> {
        const result = await this.request('config/read', {
            includeLayers: false,
            ...(this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID ? {} : { cwd: this.workingDirectory ?? process.cwd() }),
        }) as { config?: Record<string, unknown> };
        if (!result.config) throw new Error('Could not verify the model connection.');
        return result.config;
    }

    private modelConnectionScope(config: Record<string, unknown>): string {
        const provider = config.model_provider ?? 'openai';
        const providers = config.model_providers as Record<string, unknown> | undefined;
        return JSON.stringify({
            provider,
            definition: providers?.[String(provider)] ?? null,
            openaiBaseUrl: config.openai_base_url ?? null,
            chatgptBaseUrl: config.chatgpt_base_url ?? null,
            login: config.forced_login_method ?? null,
        });
    }

    /** Capture before starting/resuming a thread: config/read re-reads disk later. */
    async prepareModelCatalogRefresh(): Promise<Record<string, unknown> | undefined> {
        if (this.connection.type !== 'spawn' || this.applicationPolicy) return;
        const config = await this.readEffectiveModelConfiguration();
        this.modelCatalogConnectionScope = this.modelConnectionScope(config);
        this.modelCatalogRefreshEnabled = true;
        return config;
    }

    /** Read a fresh catalog without restarting or touching the inference thread. */
    async refreshModelCatalog(): Promise<Model[]> {
        if (this.modelCatalogRefresh) return this.modelCatalogRefresh;
        if (!this.connected || !this.supportsModelCatalogRefresh) {
            throw new Error('Model catalog refresh is unavailable for this connection.');
        }
        const expectedEpoch = this.processEpoch;
        const expectedScope = this.modelCatalogConnectionScope;
        const refresh = async () => {
            const probe = new CodexAppServerClient(undefined, { type: 'spawn' }, this.processEnv, undefined, this.workingDirectory);
            probe.serviceTier = this.serviceTier;
            try {
                await probe.connect();
                // Re-read catalog files, but never expose models from a different provider.
                // Account probes retain the same isolated home and pinned OAuth overrides.
                const freshScope = probe.modelConnectionScope(await probe.readEffectiveModelConfiguration());
                if (expectedScope !== freshScope) {
                    throw new Error('The model connection changed. Reconnect this session before refreshing models.');
                }
                const models: Model[] = [];
                let cursor: string | null = null;
                const seen = new Set<string>();
                do {
                    const page = await probe.listModels({ cursor, includeHidden: true, limit: 100 });
                    models.push(...page.data);
                    cursor = page.nextCursor ?? null;
                    if (cursor && seen.has(cursor)) throw new Error('Invalid model catalog pagination.');
                    if (cursor) seen.add(cursor);
                } while (cursor);
                if (!this.connected || this.processEpoch !== expectedEpoch || this.modelCatalogConnectionScope !== expectedScope) {
                    throw new Error('The model connection changed while refreshing. Please try again.');
                }
                if (!models.length) throw new Error('The refreshed model catalog is empty.');
                if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) this.accountModelCatalog = models;
                return models;
            } finally {
                await probe.disconnect();
            }
        };
        this.modelCatalogRefresh = refresh();
        try {
            return await this.modelCatalogRefresh;
        } finally {
            this.modelCatalogRefresh = null;
        }
    }

    private async assertAccountModel(model: string | undefined): Promise<void> {
        if (!this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID || this.applicationPolicy || !model) return;
        if (!this.accountModelCatalog) {
            const models: Model[] = [];
            let cursor: string | null = null;
            try {
                do {
                    const page = await this.listModels({ cursor, includeHidden: true, limit: 100 });
                    models.push(...page.data);
                    cursor = page.nextCursor ?? null;
                } while (cursor);
            } catch {
                // Do not send a model request when its account catalog is unknown.
                assertCodexAccountModel(model, null);
            }
            this.accountModelCatalog ??= models;
        }
        assertCodexAccountModel(model, this.accountModelCatalog);
    }

    // ─── Thread management ──────────────────────────────────────

    async startThread(opts: {
        model?: string;
        effort?: ReasoningEffort;
        cwd?: string;
        approvalPolicy?: ApprovalPolicy;
        sandbox?: SandboxMode;
        mcpServers?: Record<string, unknown>;
        developerInstructions?: string | null;
    }): Promise<NativeThreadConfiguration> {
        if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) await this.assertAccountConfig(opts.cwd ?? process.cwd());
        const params: NewConversationParams = {
            model: opts.model ?? null,
            modelProvider: this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID ? CODEX_ACCOUNT_PROVIDER : null,
            profile: null,
            cwd: opts.cwd ?? process.cwd(),
            approvalPolicy: opts.approvalPolicy ?? null,
            sandbox: opts.sandbox ?? null,
            config: this.buildThreadConfig(opts.mcpServers, opts.effort),
            baseInstructions: null,
            developerInstructions: opts.developerInstructions ?? null,
            compactPrompt: null,
            includeApplyPatchTool: null,
            experimentalRawEvents: true,
            persistExtendedHistory: true,
        };

        // Codex may spend its own shell-snapshot timeout preparing a new thread.
        // Keep this startup RPC above that timeout without relaxing all RPCs.
        const epoch = this.processEpoch;
        const configurationRevision = this.invalidateFreshThreadConfiguration();
        const result = await this.request('thread/start', params, 120_000) as NewConversationResponse;
        this._threadId = result.thread.id;
        this.replaceableEmptyThread = true;
        this._turnId = null;
        this.rememberThreadDefaults({
            ...opts,
            model: opts.model ?? result.model,
        });
        // Reuse only the native response for this untouched, privately spawned
        // thread. Metadata and requested defaults are not configuration receipts.
        this.freshThreadConfiguration = this.connection.type === 'spawn' && this.connected && this.processEpoch === epoch
            && this.freshThreadConfigurationRevision === configurationRevision ? { epoch, configuration: {
            threadId: result.thread.id, model: result.model, reasoningEffort: result.reasoningEffort,
            approvalPolicy: result.approvalPolicy, sandbox: structuredClone(result.sandbox),
        } } : null;
        logger.debug('[CodexAppServer] Thread started:', this._threadId);
        return { threadId: result.thread.id, model: result.model, reasoningEffort: result.reasoningEffort,
            approvalPolicy: result.approvalPolicy, sandbox: result.sandbox };
    }

    async resumeThread(opts?: {
        threadId?: string;
        model?: string;
        effort?: ReasoningEffort;
        cwd?: string;
        approvalPolicy?: ApprovalPolicy;
        sandbox?: SandboxMode;
        mcpServers?: Record<string, unknown>;
        developerInstructions?: string | null;
    }): Promise<NativeThreadConfiguration> {
        const threadId = opts?.threadId ?? this._threadId;
        if (!threadId) {
            throw new Error('No thread available to resume.');
        }

        const defaults = this.threadDefaults ?? {};
        const developerInstructions = opts?.developerInstructions !== undefined
            ? opts.developerInstructions
            : (defaults.developerInstructions ?? null);
        if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) await this.assertAccountConfig(opts?.cwd ?? defaults.cwd ?? process.cwd());
        const params: ResumeConversationParams = {
            threadId,
            model: opts?.model ?? defaults.model ?? null,
            modelProvider: this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID ? CODEX_ACCOUNT_PROVIDER : null,
            cwd: opts?.cwd ?? defaults.cwd ?? process.cwd(),
            approvalPolicy: opts?.approvalPolicy ?? defaults.approvalPolicy ?? null,
            sandbox: opts?.sandbox ?? defaults.sandbox ?? null,
            config: this.buildThreadConfig(opts?.mcpServers ?? defaults.mcpServers, opts?.effort),
            baseInstructions: null,
            developerInstructions,
            persistExtendedHistory: true,
        };

        this.replaceableEmptyThread = false;
        let result: ResumeConversationResponse;
        try {
            result = await this.request('thread/resume', params) as ResumeConversationResponse;
        } catch (error) {
            const data = error instanceof JsonRpcResponseError ? error.data as Record<string, unknown> | undefined : undefined;
            const home = this.processEnv.CODEX_HOME;
            const profile = this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID;
            if (this.applicationPolicy || this.connection.type !== 'spawn' || !home || !profile
                || !(error instanceof JsonRpcResponseError) || error.code !== -32600
                || data?.type !== 'modelProviderMismatch' || data.modelProvider !== 'openai'
                || data.currentModelProvider !== CODEX_ACCOUNT_PROVIDER
                || !await recoverCodexProviderIndex(home, profile, threadId).catch(() => false)) throw error;
            await this.assertAccountConfig(opts?.cwd ?? defaults.cwd ?? process.cwd());
            logger.debug('[CodexAppServer] Recovered official provider index for restored thread:', threadId);
            // One retry of a rejected initialization, never a turn or business action.
            result = await this.request('thread/resume', params) as ResumeConversationResponse;
        }
        this._threadId = result.thread.id;
        this._turnId = null;
        this.rememberThreadDefaults({
            model: opts?.model ?? defaults.model ?? result.model,
            cwd: opts?.cwd ?? defaults.cwd,
            approvalPolicy: opts?.approvalPolicy ?? defaults.approvalPolicy,
            sandbox: opts?.sandbox ?? defaults.sandbox,
            mcpServers: opts?.mcpServers ?? defaults.mcpServers,
            developerInstructions,
        });
        logger.debug('[CodexAppServer] Thread resumed:', this._threadId);
        return { threadId: result.thread.id, model: result.model, reasoningEffort: result.reasoningEffort,
            approvalPolicy: result.approvalPolicy, sandbox: result.sandbox };
    }

    /** Configure an idle native thread without creating a business turn. */
    async prepareThreadConfiguration(opts: { model: string; effort: ReasoningEffort; approvalPolicy?: ApprovalPolicy; sandbox?: SandboxMode },
        assertCurrent: () => void): Promise<NativeThreadConfiguration & { reasoningEffort: ReasoningEffort }> {
        assertCurrent();
        if (this.preparingThreadConfiguration) throw new Error('Native Codex configuration preparation is already in progress');
        const threadId = this._threadId;
        const epoch = this.processEpoch;
        const assertIdle = () => {
            assertCurrent();
            if (!threadId || this._threadId !== threadId || this.processEpoch !== epoch || this._turnId || this.hasPendingTurnCompletion()) {
                throw new Error('Native Codex thread must remain idle before preparation');
            }
        };
        assertIdle();
        // A fresh empty thread has no rollout to resume. Only this client's
        // unmodified new thread may be replaced; restored/forked history never is.
        const replaceEmpty = this.replaceableEmptyThread;
        this.preparingThreadConfiguration = true;
        try {
            if (replaceEmpty && this.freshThreadConfiguration) {
                if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) await this.assertAccountConfig(this.threadDefaults?.cwd ?? process.cwd());
                assertIdle();
                const receipt = this.freshThreadConfiguration;
                const acknowledged = receipt?.configuration;
                const sandboxType = acknowledged?.sandbox && typeof acknowledged.sandbox === 'object'
                    ? (acknowledged.sandbox as { type?: unknown }).type : undefined;
                if (this.connected && receipt?.epoch === epoch && acknowledged?.threadId === threadId && acknowledged.model === opts.model
                    && acknowledged.reasoningEffort === opts.effort
                    && ['never', 'untrusted', 'on-request', 'on-failure'].includes(acknowledged.approvalPolicy)
                    && (opts.approvalPolicy === undefined || acknowledged.approvalPolicy === opts.approvalPolicy)
                    && Object.values(sandboxPolicyTypes).includes(sandboxType as string)
                    && (opts.sandbox === undefined || sandboxType === sandboxPolicyTypes[opts.sandbox])) {
                    return { ...acknowledged, sandbox: structuredClone(acknowledged.sandbox), reasoningEffort: opts.effort };
                }
            }
            if (!replaceEmpty) {
                if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) await this.assertAccountConfig(this.threadDefaults?.cwd ?? process.cwd());
                assertIdle();
                // Resume returns a loaded thread's current settings and ignores
                // overrides. Apply them through the native settings API first;
                // its empty response is never a configuration receipt.
                await this.request('thread/settings/update', { threadId, model: opts.model, effort: opts.effort,
                    ...(opts.approvalPolicy !== undefined ? { approvalPolicy: opts.approvalPolicy } : {}),
                    ...(opts.sandbox !== undefined ? { sandboxPolicy: { type: sandboxPolicyTypes[opts.sandbox] } } : {}) });
                assertIdle();
            }
            const prepared = replaceEmpty
                ? await this.startThread({ ...this.threadDefaults, ...opts })
                : await this.resumeThread({ threadId: threadId!, ...opts });
            assertCurrent();
            if (this.processEpoch !== epoch || this._threadId !== prepared.threadId || this._turnId || this.hasPendingTurnCompletion()) {
                throw new Error('Native Codex thread changed while preparing configuration');
            }
            const sandboxType = prepared.sandbox && typeof prepared.sandbox === 'object'
                ? (prepared.sandbox as { type?: unknown }).type : undefined;
            if ((!replaceEmpty && prepared.threadId !== threadId) || prepared.model !== opts.model || prepared.reasoningEffort !== opts.effort
                || !['never', 'untrusted', 'on-request', 'on-failure'].includes(prepared.approvalPolicy)
                || (opts.approvalPolicy !== undefined && prepared.approvalPolicy !== opts.approvalPolicy)
                || !Object.values(sandboxPolicyTypes).includes(sandboxType as string)
                || (opts.sandbox !== undefined && sandboxType !== sandboxPolicyTypes[opts.sandbox])) {
                throw new Error('Native Codex configuration was not acknowledged');
            }
            return { ...prepared, reasoningEffort: opts.effort };
        } finally { this.preparingThreadConfiguration = false; }
    }

    async forkThread(opts: {
        threadId: string;
        lastTurnId?: string;
        beforeTurnId?: string;
        model?: string;
        cwd?: string;
        approvalPolicy?: ApprovalPolicy;
        sandbox?: SandboxMode;
        mcpServers?: Record<string, unknown>;
        deferGoalContinuation?: boolean;
    }): Promise<{ threadId: string; model: string; thread: Thread }> {
        const defaults = this.threadDefaults ?? {};
        if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) await this.assertAccountConfig(opts.cwd ?? defaults.cwd ?? process.cwd());
        const params: ForkConversationParams = {
            threadId: opts.threadId,
            ...(opts.lastTurnId ? { lastTurnId: opts.lastTurnId } : {}),
            ...(opts.beforeTurnId ? { beforeTurnId: opts.beforeTurnId } : {}),
            model: opts.model ?? defaults.model ?? null,
            modelProvider: this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID ? CODEX_ACCOUNT_PROVIDER : null,
            cwd: opts.cwd ?? defaults.cwd ?? process.cwd(),
            approvalPolicy: opts.approvalPolicy ?? defaults.approvalPolicy ?? null,
            sandbox: opts.sandbox ?? defaults.sandbox ?? null,
            config: this.buildThreadConfig(opts.mcpServers ?? defaults.mcpServers),
            baseInstructions: null,
            developerInstructions: null,
            ephemeral: false,
            threadSource: null,
            // A managed fork must not start new billable work until the replay
            // boundary is recorded. This also covers the in-chat /fork command.
            deferGoalContinuation: this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID ? true : opts.deferGoalContinuation,
        };

        this.replaceableEmptyThread = false;
        const result = await this.request('thread/fork', params) as ForkConversationResponse;
        if (this.processEnv.HAPPY_CODEX_ACCOUNT_PROFILE_ID) {
            try {
                if (!this.processEnv.CODEX_HOME) throw new Error('Codex account home unavailable');
                await markNativeForkReplay(this.processEnv.CODEX_HOME, result.thread.id);
            } catch (error) {
                await this.deleteThread({ threadId: result.thread.id }).catch(() => undefined);
                throw error;
            }
        }
        // All native forks, including the in-chat /fork path, must carry the
        // portable import counterpart before exposing the new thread identity.
        try { await copyImportPrefix(opts.threadId, result.thread.id, opts.cwd ?? defaults.cwd); }
        catch (error) { await this.deleteThread({ threadId: result.thread.id }).catch(() => undefined); throw error; }
        this._threadId = result.thread.id;
        this._turnId = null;
        this.rememberThreadDefaults({
            model: opts.model ?? defaults.model ?? result.model,
            cwd: opts.cwd ?? defaults.cwd,
            approvalPolicy: opts.approvalPolicy ?? defaults.approvalPolicy,
            sandbox: opts.sandbox ?? defaults.sandbox,
            mcpServers: opts.mcpServers ?? defaults.mcpServers,
        });
        logger.debug('[CodexAppServer] Thread forked:', opts.threadId, '->', this._threadId);
        return { threadId: result.thread.id, model: result.model, thread: result.thread };
    }

    async readThread(opts: {
        threadId: string;
        includeTurns?: boolean;
    }): Promise<ReadConversationResponse> {
        const params: ReadConversationParams = {
            threadId: opts.threadId,
            includeTurns: opts.includeTurns ?? true,
        };
        return await this.request('thread/read', params) as ReadConversationResponse;
    }

    async deleteThread(opts: DeleteConversationParams): Promise<DeleteConversationResponse> {
        return await this.request('thread/delete', opts) as DeleteConversationResponse;
    }

    async listThreads(opts: ThreadListParams = {}): Promise<ThreadListResponse> {
        return await this.request('thread/list', opts) as ThreadListResponse;
    }

    async rollbackThread(opts: {
        threadId: string;
        numTurns: number;
    }): Promise<RollbackConversationResponse> {
        const params: RollbackConversationParams = {
            threadId: opts.threadId,
            numTurns: opts.numTurns,
        };
        return await this.request('thread/rollback', params) as RollbackConversationResponse;
    }

    async injectItems(opts: {
        threadId: string;
        items: unknown[];
    }): Promise<InjectItemsResponse> {
        const params: InjectItemsParams = {
            threadId: opts.threadId,
            items: opts.items,
        };
        return await this.request('thread/inject_items', params) as InjectItemsResponse;
    }

    async readMcpResource(
        params: McpResourceReadParams,
        options?: { signal?: AbortSignal; timeoutMs?: number },
    ): Promise<McpResourceReadResponse> {
        return await this.request('mcpServer/resource/read', params, options?.timeoutMs, options?.signal) as McpResourceReadResponse;
    }

    async setThreadGoal(opts: {
        threadId?: string;
        objective?: string | null;
        status?: ThreadGoalStatus | null;
        tokenBudget?: number | null;
    }): Promise<ThreadGoalSetResponse> {
        const threadId = opts.threadId ?? this._threadId;
        if (!threadId) {
            throw new Error('No thread available to set a goal.');
        }

        if (opts.status === 'active' || (opts.objective != null && opts.status == null)) {
            await this.assertAccountModel(this.threadDefaults?.model);
        }
        const params: Record<string, unknown> = { threadId };
        if (opts.objective !== undefined) params.objective = opts.objective;
        if (opts.status !== undefined) params.status = opts.status;
        if (opts.tokenBudget !== undefined) params.tokenBudget = opts.tokenBudget;

        return await this.request('thread/goal/set', params) as ThreadGoalSetResponse;
    }

    async getThreadGoal(opts?: { threadId?: string }): Promise<ThreadGoalGetResponse> {
        const threadId = opts?.threadId ?? this._threadId;
        if (!threadId) {
            throw new Error('No thread available to read a goal.');
        }

        return await this.request('thread/goal/get', { threadId }) as ThreadGoalGetResponse;
    }

    async clearThreadGoal(opts?: { threadId?: string }): Promise<ThreadGoalClearResponse> {
        const threadId = opts?.threadId ?? this._threadId;
        if (!threadId) {
            throw new Error('No thread available to clear a goal.');
        }

        return await this.request('thread/goal/clear', { threadId }) as ThreadGoalClearResponse;
    }

    async readAccountUsage(): Promise<GetAccountTokenUsageResponse> {
        return await this.request('account/usage/read') as GetAccountTokenUsageResponse;
    }

    async readAccountRateLimits(): Promise<CodexAccountRateLimitsResponse> {
        return await this.request('account/rateLimits/read', undefined, 15_000) as CodexAccountRateLimitsResponse;
    }

    async listMcpServerStatus(
        opts?: ListMcpServerStatusParams,
        options?: { signal?: AbortSignal; timeoutMs?: number },
    ): Promise<ListMcpServerStatusResponse> {
        const params: ListMcpServerStatusParams = {
            threadId: opts?.threadId ?? null,
            detail: opts?.detail ?? null,
            cursor: opts?.cursor ?? null,
            limit: opts?.limit ?? null,
        };
        return await this.request('mcpServerStatus/list', params, options?.timeoutMs, options?.signal) as ListMcpServerStatusResponse;
    }

    async callMcpTool(
        params: McpServerToolCallParams,
        options?: { signal?: AbortSignal; timeoutMs?: number },
    ): Promise<McpServerToolCallResponse> {
        return await this.request('mcpServer/tool/call', params, options?.timeoutMs, options?.signal) as McpServerToolCallResponse;
    }

    async startCompact(opts?: { threadId?: string }): Promise<ThreadCompactStartResponse> {
        const threadId = opts?.threadId ?? this._threadId;
        if (!threadId) {
            throw new Error('No thread available to compact.');
        }

        await this.assertAccountModel(this.threadDefaults?.model);
        return await this.request('thread/compact/start', { threadId }) as ThreadCompactStartResponse;
    }

    async startReview(opts: ReviewStartParams): Promise<ReviewStartResponse> {
        await this.assertAccountModel(this.threadDefaults?.model);
        return await this.request('review/start', opts) as ReviewStartResponse;
    }

    async reconnectAndResumeThread(): Promise<boolean> {
        const threadId = this._threadId;
        await this.disconnectInternal({ preserveThreadState: !!threadId });
        await this.connect();

        if (!threadId) {
            return false;
        }

        try {
            await this.resumeThread({ threadId });
            return true;
        } catch (error) {
            logger.warn('[CodexAppServer] Failed to resume thread after reconnect', error);
            // A failed resume must not turn the next message into a new conversation.
            throw error;
        }
    }

    async setServiceTier(tier: 'standard' | 'fast'): Promise<boolean> {
        if (tier === this.serviceTier) return false;
        const previousTier = this.serviceTier;
        this.serviceTier = tier;
        try {
            if (this.replaceableEmptyThread) {
                // Codex may not persist a rollout until turn/start. Let the
                // caller create the empty thread again under the requested tier,
                // and publish its new ID before dispatching the first message.
                // Clear before reconnect so a failed connect/start is retryable.
                this.clearThreadState();
            }
            return await this.reconnectAndResumeThread();
        } catch (error) {
            // Retry the same thread on the next request, including the tier transition.
            this.serviceTier = previousTier;
            throw error;
        }
    }

    // ─── Turn management ────────────────────────────────────────

    /** Default grace period after interrupt before forcing a restart (ms). */
    private static readonly ABORT_GRACE_MS = 3_000;

    private hasPendingTurnCompletion(): boolean {
        return this.pendingTurnCompletion !== null;
    }

    private resolvePendingTurn(aborted: boolean): void {
        if (aborted) this.clearTextStreams();
        if (!this.pendingTurnCompletion) return;
        if (this.pendingTurnCompletion.timer) {
            clearTimeout(this.pendingTurnCompletion.timer);
        }
        this.pendingTurnCompletion.resolve(aborted);
        this.pendingTurnCompletion = null;
    }

    private clearPendingTurnCompletion(): void {
        if (this.pendingTurnCompletion?.timer) {
            clearTimeout(this.pendingTurnCompletion.timer);
        }
        this.pendingTurnCompletion = null;
    }

    private armPendingTurnTimeout(): void {
        const pending = this.pendingTurnCompletion;
        if (!pending) return;

        if (pending.timer) {
            clearTimeout(pending.timer);
        }
        pending.timer = null;
        if (pending.approvalPauseDepth > 0) return;
        pending.timer = setTimeout(() => {
            this.resolveTimedOutTurn(pending.timeoutMs, pending.label);
        }, pending.timeoutMs);
    }

    private markPendingTurnActivity(turnId?: string | null): void {
        const pending = this.pendingTurnCompletion;
        if (!pending) return;
        if (pending.turnId && turnId && pending.turnId !== turnId) return;
        this.armPendingTurnTimeout();
    }

    private pausePendingTurnTimeout(turnId?: string | null): void {
        const pending = this.pendingTurnCompletion;
        if (!pending) return;
        if (pending.turnId && turnId && pending.turnId !== turnId) return;
        if (pending.timer) clearTimeout(pending.timer);
        pending.timer = null;
        pending.approvalPauseDepth += 1;
    }

    private resumePendingTurnTimeout(turnId?: string | null): void {
        const pending = this.pendingTurnCompletion;
        if (!pending) return;
        if (pending.turnId && turnId && pending.turnId !== turnId) return;
        if (pending.approvalPauseDepth > 0) pending.approvalPauseDepth -= 1;
        if (pending.approvalPauseDepth === 0) this.armPendingTurnTimeout();
    }

    private resolveTimedOutTurn(timeoutMs: number, label: string): void {
        const pending = this.pendingTurnCompletion;
        if (!pending) return;

        const turnId = pending.turnId ?? this._turnId;
        const error = `${label} timed out after ${timeoutMs}ms without progress`;
        logger.warn(`[CodexAppServer] ${error} — treating as failed abort`);

        // Capture and interrupt the native turn before clearing its identity.
        // sendTurnAndWait already waits for pendingInterrupt, so a follow-up
        // cannot race the old turn's interrupt request.
        void this.interruptTurn();
        this.resolvePendingTurn(true);
        this.clearTextStreams();
        this._turnId = null;
        if (turnId) {
            this.completedTurnIds.add(turnId);
        }
        this.eventHandler?.({
            type: 'turn_aborted',
            ...(turnId ? { turn_id: turnId } : {}),
            status: 'failed',
            reason: 'timeout',
            error,
        });
    }

    private markPendingTurnStarted(turnId?: string | null): void {
        if (!this.pendingTurnCompletion) return;
        if (turnId) {
            this.pendingTurnCompletion.turnId = turnId;
        }
        this.markPendingTurnActivity(turnId);
    }

    private tryResolvePendingTurn(aborted: boolean, turnId: string | null, source: string): void {
        const pending = this.pendingTurnCompletion;
        if (!pending) return;

        // Guard against stale completion notifications from a *different* turn.
        // We use turn ID matching instead of the `started` flag because Codex
        // can skip the turn/started notification entirely for fast turns,
        // which would cause us to discard a valid turn/completed and hang forever.
        if (pending.turnId && turnId && pending.turnId !== turnId) {
            logger.debug(
                `[CodexAppServer] Ignoring ${source} for turn ${turnId}; awaiting ${pending.turnId}`,
            );
            return;
        }

        this.resolvePendingTurn(aborted);
    }

    private async waitForTurnCompletion(timeoutMs: number): Promise<boolean> {
        if (!this.hasPendingTurnCompletion()) {
            return true;
        }

        const deadline = Date.now() + Math.max(0, timeoutMs);
        while (this.hasPendingTurnCompletion()) {
            if (Date.now() >= deadline) {
                return false;
            }
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return true;
    }

    /**
     * Request turn interruption and optionally force-restart the app-server if
     * the turn does not settle within a short grace period.
     */
    async abortTurnWithFallback(opts?: {
        gracePeriodMs?: number;
        forceRestartOnTimeout?: boolean;
    }): Promise<{ hadActiveTurn: boolean; aborted: boolean; forcedRestart: boolean; resumedThread: boolean }> {
        const hadActiveTurn = this.hasPendingTurnCompletion();

        // No active turn pending in this client call-site.
        if (!hadActiveTurn) {
            return { hadActiveTurn: false, aborted: false, forcedRestart: false, resumedThread: false };
        }

        // Best-effort interrupt request first.
        await this.interruptTurn();

        const gracePeriodMs = opts?.gracePeriodMs ?? CodexAppServerClient.ABORT_GRACE_MS;
        const settled = await this.waitForTurnCompletion(gracePeriodMs);
        if (settled) {
            return { hadActiveTurn: true, aborted: true, forcedRestart: false, resumedThread: false };
        }

        const shouldForceRestart = opts?.forceRestartOnTimeout ?? true;
        if (!shouldForceRestart) {
            return { hadActiveTurn: true, aborted: false, forcedRestart: false, resumedThread: false };
        }

        logger.warn(`[CodexAppServer] interrupt did not settle turn in ${gracePeriodMs}ms; force-restarting app-server`);
        const pendingTurnId = this.pendingTurnCompletion?.turnId ?? this._turnId;
        if (this.pendingTurnCompletion) {
            this.eventHandler?.({
                type: 'turn_aborted',
                reason: 'interrupted',
                ...(pendingTurnId ? { turn_id: pendingTurnId } : {}),
                forced_restart: true,
            });
        }
        const resumedThread = await this.reconnectAndResumeThread();
        return { hadActiveTurn: true, aborted: true, forcedRestart: true, resumedThread };
    }

    /** Append input to the exact active turn, preserving its completion lifecycle. */
    async steerTurn(text: string, expectedTurnId: string,
        images?: Array<{ type: 'localImage'; path: string }>,
        clientUserMessageId?: string,
    ): Promise<{ turnId: string }> {
        if (!this._threadId || !expectedTurnId || this._turnId !== expectedTurnId) {
            throw new Error('The active Codex turn changed. Keep this message queued and try again.');
        }
        if (!text.trim() && !images?.length) throw new Error('Steering input must not be empty.');
        const pending = { text, turnId: expectedTurnId, items: [] as Array<{ content: unknown; itemId: unknown; turnId: string | null }> };
        this.pendingPawsSteers.add(pending);
        try {
            const result = await this.request('turn/steer', {
                threadId: this._threadId,
                expectedTurnId,
                ...(clientUserMessageId ? { clientUserMessageId } : {}),
                input: [...(images ?? []), { type: 'text', text, text_elements: [] }],
            }) as { turnId?: string };
            if (result?.turnId !== expectedTurnId) throw new Error('Codex did not confirm the expected steering turn.');
            if (pending.items.length === 0) this.acceptedPawsSteers.push({ text, turnId: expectedTurnId });
            for (const item of pending.items) {
                if (typeof item.itemId === 'string') this.pawsSteerItemIds.add(item.itemId);
            }
            this.acceptedPawsSteers = this.acceptedPawsSteers.slice(-256);
            while (this.pawsSteerItemIds.size > 256) this.pawsSteerItemIds.delete(this.pawsSteerItemIds.values().next().value!);
            return { turnId: expectedTurnId };
        } catch (error) {
            for (const item of pending.items) this.emitExternalUserItem(item);
            throw error;
        } finally {
            this.pendingPawsSteers.delete(pending);
        }
    }

    /**
     * Send a user turn and wait for it to complete.
     * Returns when task_complete or turn_aborted is received.
     */
    async sendTurn(prompt: string, opts?: {
        model?: string;
        cwd?: string;
        approvalPolicy?: ApprovalPolicy;
        sandbox?: SandboxMode;
        effort?: ReasoningEffort;
        images?: Array<{ type: 'localImage'; path: string }>;
        shouldAbort?: () => boolean;
        onBeforeDispatch?: () => void;
    }): Promise<void> {
        await this.sendTurnInternal(prompt, opts);
    }

    private async sendTurnInternal(prompt: string, opts?: {
        model?: string;
        cwd?: string;
        approvalPolicy?: ApprovalPolicy;
        sandbox?: SandboxMode;
        effort?: ReasoningEffort;
        images?: Array<{ type: 'localImage'; path: string }>;
        shouldAbort?: () => boolean;
        onBeforeDispatch?: () => void;
    }): Promise<boolean> {
        if (!this._threadId) {
            throw new Error('No active thread. Call startThread first.');
        }

        if (opts?.shouldAbort?.()) {
            return false;
        }
        await this.assertAccountModel(opts?.model ?? this.threadDefaults?.model);
        if (opts?.shouldAbort?.()) {
            return false;
        }

        // Images first, then text — mirrors the Claude path's ordering and is
        // what Codex expects (visual context precedes the instruction).
        const input: InputItem[] = [
            ...(opts?.images ?? []),
            { type: 'text', text: prompt },
        ];

        // Build params — only include optional fields when set (server uses thread defaults otherwise)
        const params: Record<string, unknown> = {
            threadId: this._threadId,
            input,
        };
        if (opts?.cwd) params.cwd = opts.cwd;
        if (opts?.approvalPolicy) params.approvalPolicy = opts.approvalPolicy;
        if (opts?.model) params.model = opts.model;
        if (opts?.effort) params.effort = opts.effort;

        // Map sandbox mode to the camelCase policy format the server expects
        if (opts?.sandbox) {
            params.sandboxPolicy = { type: sandboxPolicyTypes[opts.sandbox] };
        }

        // turn/start returns immediately; turn completes via events.
        // We don't await completion here — the caller's event handler
        // tracks task_complete / turn_aborted.
        const defaultsAtStart = this.threadDefaults;
        const pendingStart = { prompt, deferredUserItems: [], nativeLifecycleObserved: this._turnId !== null };
        this.pendingPawsTurnStart = pendingStart;
        try {
            const result = await this.request('turn/start', params, undefined, undefined, undefined, opts?.onBeforeDispatch) as { turn?: { id?: string | null } };
            // Native model overrides persist on the thread. Prefer a settings
            // notification when one arrived while turn/start was in flight.
            if (opts?.model && this._threadId === params.threadId && this.threadDefaults === defaultsAtStart) {
                this.threadDefaults = { ...this.threadDefaults, model: opts.model };
            }
            const turnId = result?.turn?.id;
            const resolvedTurnId = typeof turnId === 'string' && turnId.length > 0 ? turnId : null;
            this.settlePawsTurnStart(resolvedTurnId, true);
            if (resolvedTurnId) {
                if (this.pendingTurnCompletion) {
                    this.pendingTurnCompletion.turnId = resolvedTurnId;
                }
                // Some app-server versions accept a turn but omit turn/started and
                // legacy task_started notifications. The successful RPC response is
                // authoritative that work has begun, so keep session state live.
                this.emitTaskStarted(resolvedTurnId);
            }
            return true;
        } catch (error) {
            this.settlePawsTurnStart(null, false);
            if (error instanceof JsonRpcResponseError && error.method === 'turn/start'
                && !pendingStart.nativeLifecycleObserved) {
                // A rejected RPC has no native Turn to publish a terminal outcome.
                // Give this accepted Paws input its own identity, never the last
                // completed native turn or a concurrent turn observed meanwhile.
                const rejectedTurnId = `paws-rejected-turn-${randomUUID()}`;
                // Emit only Paws lifecycle; never mutate native turn identity.
                this.eventHandler?.({ type: 'task_started', turn_id: rejectedTurnId });
                this.eventHandler?.({
                    type: 'turn_aborted', turn_id: rejectedTurnId, status: 'failed', error: error.message,
                });
            }
            throw error;
        }
    }

    /** Default inactivity timeout while waiting on turn completion (ms). */
    private static readonly TURN_TIMEOUT_MS = 10 * 60 * 1000;

    /**
     * Send a user turn and wait for it to complete (task_complete or turn_aborted).
     * Returns { aborted: true } if the turn was aborted (user cancel, permission reject, etc.).
     */
    async sendTurnAndWait(prompt: string, opts?: {
        model?: string;
        cwd?: string;
        approvalPolicy?: ApprovalPolicy;
        sandbox?: SandboxMode;
        effort?: ReasoningEffort;
        turnTimeoutMs?: number;
        images?: Array<{ type: 'localImage'; path: string }>;
        shouldAbort?: () => boolean;
        onBeforeDispatch?: () => void;
    }): Promise<{ aborted: boolean }> {
        // Wait for any in-flight interruptTurn() to complete before starting a new
        // turn. Otherwise the stale turn/interrupt RPC can reach Codex after our
        // turn/start and abort the wrong turn.
        if (this.pendingInterrupt) {
            await this.pendingInterrupt;
            // Yield to the event loop so any stale turn_aborted/task_complete
            // notifications queued by the interrupted turn are processed now
            // (harmlessly, since pendingTurnCompletion is null at this point).
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        if (opts?.shouldAbort?.()) {
            return { aborted: true };
        }

        const timeoutMs = opts?.turnTimeoutMs ?? CodexAppServerClient.TURN_TIMEOUT_MS;
        const completion = new Promise<boolean>((resolve) => {
            this.pendingTurnCompletion = {
                resolve,
                turnId: null,
                timer: null,
                timeoutMs,
                label: 'Turn',
                approvalPauseDepth: 0,
            };
            this.armPendingTurnTimeout();
        });

        let dispatched = false;
        try {
            dispatched = await this.sendTurnInternal(prompt, opts);
        } catch (err) {
            this.clearPendingTurnCompletion();
            throw err;
        }
        if (!dispatched) {
            this.clearPendingTurnCompletion();
            return { aborted: true };
        }

        const aborted = await completion;
        return { aborted };
    }

    private async waitForServerStartedTurn(
        start: () => Promise<{ turn?: { id?: string | null } } | Record<string, unknown>>,
        timeoutMs: number = CodexAppServerClient.TURN_TIMEOUT_MS,
    ): Promise<{ aborted: boolean }> {
        if (this.pendingInterrupt) {
            await this.pendingInterrupt;
            await new Promise(resolve => setTimeout(resolve, 0));
        }

        const completion = new Promise<boolean>((resolve) => {
            this.pendingTurnCompletion = {
                resolve,
                turnId: null,
                timer: null,
                timeoutMs,
                label: 'Server-started turn',
                approvalPauseDepth: 0,
            };
            this.armPendingTurnTimeout();
        });

        try {
            const result = await start();
            const turn = (result as { turn?: { id?: string | null } }).turn;
            const turnId = turn?.id;
            if (this.pendingTurnCompletion) {
                if (typeof turnId === 'string' && turnId.length > 0) {
                    this._turnId = turnId;
                    this.markPendingTurnStarted(turnId);
                } else {
                    this.markPendingTurnActivity();
                }
            }
        } catch (err) {
            this.clearPendingTurnCompletion();
            throw err;
        }

        const aborted = await completion;
        return { aborted };
    }

    async startCompactAndWait(opts?: {
        threadId?: string;
        turnTimeoutMs?: number;
    }): Promise<{ aborted: boolean }> {
        return this.waitForServerStartedTurn(
            () => this.startCompact({ threadId: opts?.threadId }),
            opts?.turnTimeoutMs,
        );
    }

    async startReviewAndWait(opts: ReviewStartParams & {
        turnTimeoutMs?: number;
    }): Promise<{ aborted: boolean }> {
        return this.waitForServerStartedTurn(
            () => this.startReview(opts),
            opts.turnTimeoutMs,
        );
    }

    async interruptTurn(): Promise<void> {
        if (!this._threadId) return;
        if (!this._turnId) {
            logger.debug('[CodexAppServer] interruptTurn: no active turnId, skipping');
            return;
        }
        const params: InterruptConversationParams = {
            threadId: this._threadId,
            turnId: this._turnId,
        };
        const doInterrupt = async () => {
            try {
                await this.request('turn/interrupt', params);
            } catch (err) {
                // Ignore if no turn is active
                logger.debug('[CodexAppServer] interruptTurn error (may be expected):', err);
            } finally {
                this.pendingInterrupt = null;
            }
        };
        this.pendingInterrupt = doInterrupt();
        return this.pendingInterrupt;
    }

    // ─── State queries ──────────────────────────────────────────

    hasActiveThread(): boolean {
        return this._threadId !== null;
    }

    clearThreadState(): void {
        this.invalidateFreshThreadConfiguration();
        this.invalidatePredictions();
        logger.debug(
            `[CodexAppServer] Clearing thread state: thread=${this._threadId ?? 'none'} turn=${this._turnId ?? 'none'}`,
        );
        this.resolvePendingTurn(true);
        this._threadId = null;
        this.replaceableEmptyThread = false;
        this._turnId = null;
        this.threadDefaults = null;
        this.startedTurnIds.clear();
        this.completedTurnIds.clear();
        this.pawsStartedTurnIds.clear();
        this.pendingPawsSteers.clear();
        this.acceptedPawsSteers = [];
        this.pawsSteerItemIds.clear();
        this.settlePawsTurnStart(null, false);
        this.rawFileChangesByItemId.clear();
    }

    // ─── JSON-RPC transport ─────────────────────────────────────

    /** Default timeout for RPC requests (ms). */
    private static readonly REQUEST_TIMEOUT_MS = 30_000;

    private invalidateFreshThreadConfiguration(): number {
        this.freshThreadConfiguration = null;
        return ++this.freshThreadConfigurationRevision;
    }

    private request(method: string, params?: unknown, timeoutMs?: number, signal?: AbortSignal, cancelRequest?: (id: number) => void, onWrite?: () => void): Promise<unknown> {
        // startThread invalidates before dispatch and captures this revision so
        // a notification in the response's stdout batch cannot restore old state.
        if (['thread/resume', 'thread/fork', 'thread/settings/update', 'turn/start', 'turn/steer',
            'thread/rollback', 'thread/inject_items', 'thread/compact/start', 'thread/goal/set', 'thread/goal/clear', 'review/start'].includes(method)) {
            this.invalidateFreshThreadConfiguration();
        }
        if (['turn/start', 'turn/steer', 'thread/start', 'thread/resume', 'thread/fork', 'thread/rollback',
            'thread/inject_items', 'thread/compact/start', 'thread/goal/set', 'thread/goal/clear'].includes(method)) {
            this.invalidatePredictions();
        }
        if (this.applicationPolicy && ['thread/start', 'thread/resume', 'thread/fork', 'turn/start'].includes(method)) {
            params = nativeCodexRequest(this.applicationPolicy, method, (params ?? {}) as Record<string, unknown>);
        }

        // Once a mutation is attempted, even a failed/ambiguous reply cannot
        // prove that no history was written. Never replace that thread later.
        if (['turn/start', 'turn/steer', 'thread/rollback', 'thread/inject_items',
            'thread/compact/start', 'thread/goal/set', 'thread/goal/clear', 'review/start'].includes(method)) {
            this.replaceableEmptyThread = false;
        }
        const timeout = timeoutMs ?? CodexAppServerClient.REQUEST_TIMEOUT_MS;
        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(new Error(`${method} aborted before sending`));
                return;
            }
            if (!this.canWriteToTransport()) {
                reject(new Error(`Cannot send ${method}: Codex transport is not writable`));
                return;
            }
            const id = this.nextId++;

            let abortListener: (() => void) | undefined;
            const cleanup = () => {
                clearTimeout(timer);
                if (abortListener) signal?.removeEventListener('abort', abortListener);
            };
            const timer = setTimeout(() => {
                this.pending.delete(id);
                cleanup();
                reject(new CodexAppServerRequestTimeoutError(method, timeout));
                cancelRequest?.(id);
            }, timeout);

            this.pending.set(id, {
                resolve: (result) => { cleanup(); resolve(result); },
                reject: (err) => { cleanup(); reject(err); },
                method,
                epoch: this.processEpoch,
            });

            abortListener = () => {
                if (!this.pending.delete(id)) return;
                cleanup();
                reject(new Error(`${method} aborted`));
                cancelRequest?.(id);
            };
            signal?.addEventListener('abort', abortListener, { once: true });

            const msg: JsonRpcRequest = { jsonrpc: '2.0', id, method, params };
            logger.debug(`[CodexAppServer] → ${method} (id=${id})`);
            try {
                this.writeTransportMessage(JSON.stringify(msg));
                onWrite?.();
            } catch (error) {
                cleanup();
                this.pending.delete(id);
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }

    private notify(method: string, params?: unknown): void {
        if (!this.canWriteToTransport()) return;
        const msg: JsonRpcRequest = { jsonrpc: '2.0', method, params };
        this.writeTransportMessage(JSON.stringify(msg));
        logger.debug(`[CodexAppServer] → ${method} (notification)`);
    }

    private respond(id: number, result: unknown): void {
        if (!this.canWriteToTransport()) return;
        const msg: JsonRpcResponse = { jsonrpc: '2.0', id, result };
        this.writeTransportMessage(JSON.stringify(msg));
        logger.debug(`[CodexAppServer] → response (id=${id})`);
    }

    private canWriteToTransport(): boolean {
        return this.socket?.readyState === WebSocket.OPEN || this.process?.stdin?.writable === true;
    }

    private writeTransportMessage(message: string): void {
        if (this.socket?.readyState === WebSocket.OPEN) {
            this.socket.send(message);
            return;
        }
        if (this.process?.stdin?.writable) {
            this.process.stdin.write(`${message}\n`);
            return;
        }
        throw new Error('Codex transport is not writable');
    }

    private handleLine(line: string, sourceEpoch: number = this.processEpoch): void {
        if (sourceEpoch !== this.processEpoch) {
            return;
        }
        if (!line.trim()) return;

        let msg: any;
        try {
            msg = JSON.parse(line);
        } catch {
            logger.debug('[CodexAppServer] Non-JSON line:', line.substring(0, 200));
            return;
        }

        // Response to our request
        if (msg.id != null && (msg.result !== undefined || msg.error !== undefined)) {
            const pending = this.pending.get(msg.id);
            if (pending) {
                if (pending.epoch !== sourceEpoch) {
                    logger.debug(`[CodexAppServer] Ignoring response from stale epoch for id=${msg.id}`);
                    return;
                }
                this.pending.delete(msg.id);
                if (msg.error) {
                    pending.reject(new JsonRpcResponseError(
                        pending.method,
                        msg.error.code,
                        msg.error.message,
                        msg.error.data,
                    ));
                } else {
                    pending.resolve(msg.result);
                }
            }
            return;
        }

        // Server → client request (approvals)
        if (msg.id != null && msg.method) {
            this.handleServerRequest(msg.id, msg.method, msg.params).catch((err) => {
                logger.debug('[CodexAppServer] Error handling server request:', err);
            });
            return;
        }

        // Notification (no id)
        if (msg.method) {
            this.handleNotification(msg.method, msg.params);
            return;
        }

        logger.debug('[CodexAppServer] Unhandled message:', JSON.stringify(msg).substring(0, 300));
    }

    /**
     * Map our internal ReviewDecision to the wire format the server expects.
     * Server uses: accept, acceptForSession, decline, cancel
     * Our handler uses: approved, approved_for_session, denied, abort
     */
    /**
     * Map our internal ReviewDecision to the wire format codex expects.
     * v2 methods (item/*) use: accept/acceptForSession/decline/cancel
     * Legacy methods (execCommandApproval/applyPatchApproval) use: approved/approved_for_session/denied/abort
     */
    private mapDecisionToWire(decision: ReviewDecision, legacy: boolean): string | Record<string, unknown> {
        if (typeof decision === 'string') {
            if (legacy) {
                // Legacy wire format — pass through as-is (approved/denied/abort)
                return decision;
            }
            // v2 wire format
            switch (decision) {
                case 'approved': return 'accept';
                case 'approved_for_session': return 'acceptForSession';
                case 'denied': return 'decline';
                case 'abort': return 'cancel';
                default: return 'decline';
            }
        }
        // Object variant: approved_execpolicy_amendment → pass through as-is
        if ('approved_execpolicy_amendment' in decision) {
            return decision;
        }
        return legacy ? 'denied' : 'decline';
    }

    private parseToolNameFromElicitationMessage(message: unknown): string | null {
        if (typeof message !== 'string') {
            return null;
        }
        const match = message.match(/tool "([^"]+)"/i);
        return match?.[1] ?? null;
    }

    private mapDecisionToMcpElicitationResponse(
        decision: ReviewDecision,
        params: any,
    ): McpServerElicitationRequestResponse {
        if (typeof decision === 'string') {
            switch (decision) {
                case 'approved':
                case 'approved_for_session':
                    return {
                        action: 'accept',
                        content: params?.mode === 'form' ? {} : null,
                        _meta: null,
                    };
                case 'abort':
                    return {
                        action: 'cancel',
                        content: null,
                        _meta: null,
                    };
                case 'denied':
                default:
                    return {
                        action: 'decline',
                        content: null,
                        _meta: null,
                    };
            }
        }

        return {
            action: 'decline',
            content: null,
            _meta: null,
        };
    }

    private async handleServerRequest(id: number, method: string, params: any): Promise<void> {
        const isApprovalRequest = method === 'mcpServer/elicitation/request'
            || method === 'item/commandExecution/requestApproval'
            || method === 'execCommandApproval'
            || method === 'item/fileChange/requestApproval'
            || method === 'applyPatchApproval';
        if (isApprovalRequest) {
            this.markPendingTurnActivity(params?.turnId ?? params?.turn_id ?? null);
        }
        const approvalAuthority = this.connection.type === 'unixSocket'
            ? (this.connection.approvalAuthority ?? 'desktop')
            : 'paws';
        if (isApprovalRequest && approvalAuthority === 'desktop') {
            logger.debug(`[CodexAppServer] Leaving ${method} for the Desktop approval authority`);
            return;
        }

        if (method === 'mcpServer/elicitation/request') {
            const turnId = params?.turnId ?? params?.turn_id ?? null;
            this.pausePendingTurnTimeout(turnId);
            const toolName = this.parseToolNameFromElicitationMessage(params?.message) ?? params?.serverName ?? 'McpTool';
            const decision = await this.handleApproval({
                type: 'mcp',
                callId: `${params?.serverName ?? 'mcp'}:${id}`,
                toolName,
                input: params?._meta?.tool_params ?? {},
                serverName: params?.serverName,
                message: params?.message,
            });
            this.resumePendingTurnTimeout(turnId);
            this.respond(id, this.mapDecisionToMcpElicitationResponse(decision, params));
            return;
        }

        // Command execution approval
        if (method === 'item/commandExecution/requestApproval' || method === 'execCommandApproval') {
            const turnId = params?.turnId ?? params?.turn_id ?? null;
            this.pausePendingTurnTimeout(turnId);
            const legacy = method === 'execCommandApproval';
            const callId = params.itemId ?? params.callId ?? String(id);
            const decision = await this.handleApproval({
                type: 'exec',
                callId,
                command: params.command != null ? [params.command] : [],
                cwd: params.cwd,
                reason: params.reason,
            });
            this.resumePendingTurnTimeout(turnId);
            this.respond(id, { decision: this.mapDecisionToWire(decision, legacy) });
            return;
        }

        // File change / patch approval
        if (method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval') {
            const turnId = params?.turnId ?? params?.turn_id ?? null;
            this.pausePendingTurnTimeout(turnId);
            const legacy = method === 'applyPatchApproval';
            const callId = params.itemId ?? params.callId ?? String(id);
            const decision = await this.handleApproval({
                type: 'patch',
                callId,
                fileChanges: params.fileChanges ?? (typeof callId === 'string'
                    ? this.rawFileChangesByItemId.get(callId)
                    : undefined),
                reason: params.reason,
            });
            this.resumePendingTurnTimeout(turnId);
            this.respond(id, { decision: this.mapDecisionToWire(decision, legacy) });
            return;
        }

        // Unknown server request — respond so server doesn't hang
        logger.debug(`[CodexAppServer] Unknown server request: ${method}`);
        this.respond(id, {});
    }

    private async handleApproval(params: Parameters<ApprovalHandler>[0]): Promise<ReviewDecision> {
        if (this.applicationPolicy && this.applicationPolicy.binding.permissionMode !== 'yolo') return 'denied';
        if (this.approvalHandler) {
            try {
                return await this.approvalHandler(params);
            } catch (err) {
                logger.debug('[CodexAppServer] Approval handler error:', err);
                return 'denied';
            }
        }
        return 'denied'; // default: deny if no handler
    }

    private handleNotification(method: string, params: any): void {
        if (method === 'thread/settings/updated' && this.isRootThreadNotification(params)) this.invalidateFreshThreadConfiguration();
        // codex/event notifications: either `codex/event` or `codex/event/<type>`
        if (method === 'codex/event' || method.startsWith('codex/event/')) {
            this.notificationProtocol = 'legacy';
            const msg = params?.msg;
            if (msg) {
                if (msg.type === 'thread_settings_updated') this.invalidateFreshThreadConfiguration();
                if (msg.type === 'task_complete' || msg.type === 'turn_aborted') {
                    const turnId = msg.turn_id ?? msg.turnId ?? null;
                    if (turnId && this.completedTurnIds.has(turnId)) return;
                    if (turnId && this._turnId && turnId !== this._turnId) return;
                    if (this.pendingPawsTurnStart) this.pendingPawsTurnStart.nativeLifecycleObserved = true;
                }
                if (msg.type === 'user_message' && this.suppressPawsSteerEcho({
                    content: msg.content,
                    itemId: msg.item_id ?? msg.itemId,
                    turnId: msg.turn_id ?? msg.turnId ?? this._turnId,
                })) return;
                if (msg.type !== 'task_complete' && msg.type !== 'turn_aborted') {
                    this.markPendingTurnActivity(msg.turn_id ?? msg.turnId ?? null);
                }
                // Extract turn_id from task_started events
                if (msg.type === 'task_started' && msg.turn_id) {
                    this._turnId = msg.turn_id;
                }
                if (msg.type === 'task_started') {
                    this.emitTaskStarted(msg.turn_id ?? msg.turnId ?? null, msg);
                } else {
                    // Fire event handler first (so consumer processes the event)
                    this.eventHandler?.(msg);
                }
                // Then resolve turn completion promise
                if (msg.type === 'task_complete' || msg.type === 'turn_aborted') {
                    const turnId = msg.turn_id ?? msg.turnId ?? null;
                    // Mark as completed so v2 turn/completed doesn't duplicate
                    if (turnId) {
                        this.completedTurnIds.add(turnId);
                    }
                    this.tryResolvePendingTurn(
                        msg.type === 'turn_aborted' || msg.status === 'failed' || (msg.error !== undefined && msg.error !== null),
                        turnId,
                        `codex/event/${msg.type}`,
                    );
                    this._turnId = null;
                }
            }
            return;
        }

        if (this.handleRawNotification(method, params)) {
            logger.debug(`[CodexAppServer] Raw notification: ${method}`);
            return;
        }

        // v2 lifecycle notifications
        if (method === 'thread/started' || method === 'turn/started' ||
            method === 'turn/completed' || method === 'thread/status/changed') {
            logger.debug(`[CodexAppServer] Lifecycle notification: ${method}`);
            if (!this.isRootThreadNotification(params)) {
                return;
            }
            // Mark the turn as started so the completion guard lets it through.
            if (method === 'turn/started') {
                const turnId = this.extractTurnId(params);
                if (turnId) {
                    this._turnId = turnId;
                }
                this.markPendingTurnStarted(turnId);
            }
            // turn/completed is a fallback signal — for mid-inference interrupts,
            // Codex may only signal completion here (not via codex/event turn_aborted).
            // emitRawTurnCompletion deduplicates via completedTurnIds if legacy already handled it.
            if (method === 'turn/completed') {
                this.emitRawTurnCompletion(
                    this.extractTurnId(params),
                    this.extractTurnStatus(params),
                    params?.turn?.error ?? params?.error,
                    method,
                );
            }
            return;
        }

        // MCP server lifecycle: log payload so we can diagnose failed launches
        // (e.g. happy-mcp bridge failing on Windows due to shebang execution).
        if (method === 'mcpServer/startupStatus/updated') {
            logger.debug(`[CodexAppServer] mcpServer startup status:`, params);
            return;
        }

        logger.debug(`[CodexAppServer] Notification: ${method}`);
    }
}
