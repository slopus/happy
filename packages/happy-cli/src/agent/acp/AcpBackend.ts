/**
 * AcpBackend - Agent Client Protocol backend using official SDK
 *
 * This module provides a universal backend implementation using the official
 * @agentclientprotocol/sdk. Agent-specific behavior (timeouts, filtering,
 * error handling) is delegated to TransportHandler implementations.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import {
  ClientSideConnection,
  ndJsonStream,
  type Client,
  type Agent,
  type SessionNotification,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type InitializeRequest,
  type NewSessionRequest,
  type NewSessionResponse,
  type PromptRequest,
  type ContentBlock,
} from '@agentclientprotocol/sdk';
import { randomUUID } from 'node:crypto';
import { canResumeAntigravity } from '@slopus/happy-wire';
import type { ImageAttachment } from '@/utils/MessageQueue2';
import { AcpImagePromptError } from './imagePromptError';
import type {
  AgentBackend,
  AgentMessage,
  AgentMessageHandler,
  SessionId,
  StartSessionResult,
  McpServerConfig,
} from '../core';
import { logger } from '@/ui/logger';
import { delay } from '@/utils/time';
import packageJson from '../../../package.json';
import type { DelegationMcpToolName } from '@/delegation/mcpTools';

/**
 * Retry configuration for ACP operations
 */
const RETRY_CONFIG = {
  /** Maximum number of retry attempts for init/newSession */
  maxAttempts: 3,
  /** Base delay between retries in ms */
  baseDelayMs: 1000,
  /** Maximum delay between retries in ms */
  maxDelayMs: 5000,
} as const;
const ACP_MUTED_COLOR = '\u001b[90m';
const ACP_COLOR_RESET = '\u001b[0m';

function formatAcpTime(date: Date = new Date()): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function logAcpBackendMuted(message: string): void {
  const line = `[${formatAcpTime()}] ${message}`;
  const forceColor = process.env.FORCE_COLOR;
  if (forceColor === '0') {
    console.log(line);
    return;
  }
  const useColor = forceColor !== undefined || process.stdout.isTTY === true || process.stderr.isTTY === true;
  if (useColor) {
    console.log(`${ACP_MUTED_COLOR}${line}${ACP_COLOR_RESET}`);
    return;
  }
  console.log(line);
}

function summarizeSessionMetadataPayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    return 'invalid payload';
  }
  const asRecord = payload as Record<string, unknown>;
  const configOptions = Array.isArray(asRecord.configOptions) ? asRecord.configOptions.length : 0;
  const modes = asRecord.modes && typeof asRecord.modes === 'object'
    ? (Array.isArray((asRecord.modes as { availableModes?: unknown }).availableModes)
        ? ((asRecord.modes as { availableModes: unknown[] }).availableModes.length)
        : 0)
    : 0;
  const models = asRecord.models && typeof asRecord.models === 'object'
    ? (Array.isArray((asRecord.models as { availableModels?: unknown }).availableModels)
        ? ((asRecord.models as { availableModels: unknown[] }).availableModels.length)
        : 0)
    : 0;
  return `configOptions=${configOptions} modes=${modes} models=${models}`;
}
import {
  type TransportHandler,
  type StderrContext,
  type ToolNameContext,
  DefaultTransport,
} from '../transport';
import {
  type SessionUpdate,
  type HandlerContext,
  type ToolCallState,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_TOOL_CALL_TIMEOUT_MS,
  handleAgentMessageChunk,
  handleAgentThoughtChunk,
  handleToolCallUpdate,
  handleToolCall,
  handleLegacyMessageChunk,
  handlePlanUpdate,
  handleThinkingUpdate,
} from './sessionUpdateHandlers';
import {
  ACP_UPDATE_CANCELLED_META,
  ACP_UPDATE_TOOL_NAME_META,
  createAntigravityUpdateStepsTracker,
  getNormalizedAcpToolUpdateStatus,
} from './acpPlan';

/**
 * Extended RequestPermissionRequest with additional fields that may be present
 */
type ExtendedRequestPermissionRequest = RequestPermissionRequest & {
  toolCall?: {
    id?: string;
    toolCallId?: string;
    kind?: string;
    toolName?: string;
    title?: string;
    input?: Record<string, unknown>;
    arguments?: Record<string, unknown>;
    content?: Record<string, unknown>;
    rawInput?: Record<string, unknown>;
  };
  kind?: string;
  input?: Record<string, unknown>;
  arguments?: Record<string, unknown>;
  content?: Record<string, unknown>;
  options?: Array<{
    optionId?: string;
    name?: string;
    kind?: string;
  }>;
};

// Keep this permission allowlist bounded even if more MCP tools are registered.
export const ACP_HAPPY_DELEGATION_TOOLS = [
  'agent_roles', 'delegate_task', 'read_delegated_task', 'cancel_delegated_task',
  'delegation_batch',
] as const satisfies readonly DelegationMcpToolName[];
export const ACP_HAPPY_SESSION_TOOLS = [
  'start_session', 'list_linked_sessions', 'report_task_done', 'report_bot_milestone', 'send_session_message',
] as const;
const nativeHappyPermissionTitles = new Map<string, string>(
  [...ACP_HAPPY_DELEGATION_TOOLS, ...ACP_HAPPY_SESSION_TOOLS].map(name =>
    [`Run mcp_happy_${name}`, `mcp_happy_${name}`] as const),
);
const ACP_PERMISSION_TOOL_NAME_META = 'paws.acpPermissionToolName';

function preservePermissionToolIdentity(params: unknown): unknown {
  if (!params || typeof params !== 'object' || !('toolCall' in params)) return params;
  const toolCall = params.toolCall;
  if (!toolCall || typeof toolCall !== 'object' || Array.isArray(toolCall)) return params;
  const call = toolCall as Record<string, unknown>;
  // Leave malformed metadata for the SDK to reject rather than repairing it.
  if (call._meta != null && (typeof call._meta !== 'object' || Array.isArray(call._meta))) return params;
  const meta = { ...call._meta as Record<string, unknown> | undefined };
  // This marker is local to this one RPC. The provider cannot supply its value.
  delete meta[ACP_PERMISSION_TOOL_NAME_META];
  if (Object.hasOwn(call, 'toolName')) {
    meta[ACP_PERMISSION_TOOL_NAME_META] = typeof call.toolName === 'string' ? call.toolName : '';
  }
  return { ...params, toolCall: { ...call, _meta: meta } };
}

/**
 * Normalize Antigravity nonstandard `session/update` tool-call variants before
 * the ACP SDK runs strict Zod validation (`zToolCall` / `zToolCallUpdate`):
 * - Preserve `name` (stripped by Zod) into local `_meta` and supply `title` when missing on `tool_call`.
 * - Promote `args` into `rawInput` when `rawInput` is absent (since `args` is stripped by Zod).
 * - Preserve `error` into `rawOutput` when `rawOutput` is absent.
 * - Map `status: 'cancelled'` (rejected by `zToolCallStatus`) to `'failed'` with a local `_meta` marker.
 */
export function normalizeIncomingSessionUpdateParams(params: unknown): unknown {
  if (!params || typeof params !== 'object' || !('update' in params)) return params;
  const rawUpdate = (params as { update?: unknown }).update;
  if (!rawUpdate || typeof rawUpdate !== 'object' || Array.isArray(rawUpdate)) return params;
  const update = rawUpdate as Record<string, unknown>;
  if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') {
    return params;
  }
  // Leave malformed metadata for the SDK to reject rather than repairing it.
  if (update._meta != null && (typeof update._meta !== 'object' || Array.isArray(update._meta))) {
    return params;
  }

  const existingMeta = update._meta as Record<string, unknown> | undefined;
  const meta: Record<string, unknown> = { ...existingMeta };
  const hadSpoofedMarker = Object.hasOwn(meta, ACP_UPDATE_TOOL_NAME_META) || Object.hasOwn(meta, ACP_UPDATE_CANCELLED_META);
  delete meta[ACP_UPDATE_TOOL_NAME_META];
  delete meta[ACP_UPDATE_CANCELLED_META];

  let changed = hadSpoofedMarker;
  let wroteMeta = hadSpoofedMarker;
  const normalized: Record<string, unknown> = { ...update };

  if (typeof update.name === 'string' && update.name.length > 0) {
    meta[ACP_UPDATE_TOOL_NAME_META] = update.name;
    wroteMeta = true;
    changed = true;
    if (update.sessionUpdate === 'tool_call' && typeof update.title !== 'string') {
      normalized.title = update.name;
    }
  }

  if (update.rawInput == null && update.args !== undefined) {
    normalized.rawInput = update.args;
    changed = true;
  }

  if (update.rawOutput == null && update.error !== undefined) {
    normalized.rawOutput = { error: update.error };
    changed = true;
  }

  if (update.status === 'cancelled') {
    normalized.status = 'failed';
    meta[ACP_UPDATE_CANCELLED_META] = true;
    wroteMeta = true;
    changed = true;
  }

  if (!changed) return params;
  if (wroteMeta || existingMeta !== undefined) {
    normalized._meta = meta;
  }
  return { ...(params as Record<string, unknown>), update: normalized };
}

export function normalizeIncomingAcpMessage<T>(message: T): T {
  if (message === null || typeof message !== 'object' || !('method' in message)) {
    return message;
  }
  const rpc = message as Record<string, unknown>;
  if (rpc.method === 'session/request_permission') {
    return { ...rpc, params: preservePermissionToolIdentity(rpc.params) } as T;
  }
  if (rpc.method === 'session/update') {
    return { ...rpc, params: normalizeIncomingSessionUpdateParams(rpc.params) } as T;
  }
  return message;
}

export interface AcpPermissionToolIdentity {
  /** Trusted explicit tool identity asserted by the ACP subprocess (never a kind/title fallback). */
  explicitToolName?: string;
  /** ACP toolCall/request category (`read`, `search`, `edit`, `execute`, `other`, etc.). */
  kind?: string;
  /** File paths declared in `toolCall.locations`. */
  locations?: readonly string[];
}

export function normalizeAcpPermissionRequest(
  params: RequestPermissionRequest,
  createFallbackId: () => string = randomUUID,
): {
  extendedParams: ExtendedRequestPermissionRequest;
  toolName: string;
  toolCallId: string;
  input: Record<string, unknown>;
  options: NonNullable<ExtendedRequestPermissionRequest['options']>;
  identity: AcpPermissionToolIdentity;
} {
  const extendedParams = params as ExtendedRequestPermissionRequest;
  const toolCall = extendedParams.toolCall;
  const hasExplicitToolName = !!toolCall && (Object.hasOwn(toolCall, 'toolName')
    || Object.hasOwn(toolCall._meta ?? {}, ACP_PERMISSION_TOOL_NAME_META));
  const explicitToolName = toolCall && Object.hasOwn(toolCall, 'toolName')
    ? toolCall.toolName : toolCall?._meta?.[ACP_PERMISSION_TOOL_NAME_META];
  // AGY's adapter puts the server-qualified MCP identity in this exact title
  // while `kind` remains the ACP category `other`. Never infer identity from
  // arguments, partial titles, another category, or over an explicit toolName.
  // These identities are asserted by the trusted ACP subprocess, not user input.
  const nativeHappyToolName = toolCall?.kind === 'other' && !hasExplicitToolName
    ? nativeHappyPermissionTitles.get(toolCall.title ?? '') : undefined;
  const trustedExplicitToolName = (typeof explicitToolName === 'string' && explicitToolName.trim())
    ? explicitToolName.trim()
    : undefined;
  const toolName = trustedExplicitToolName || nativeHappyToolName
    || toolCall?.kind || toolCall?.title || extendedParams.kind || 'Unknown tool';
  const kind = typeof toolCall?.kind === 'string' && toolCall.kind.trim()
    ? toolCall.kind.trim()
    : (typeof extendedParams.kind === 'string' && extendedParams.kind.trim() ? extendedParams.kind.trim() : undefined);
  const rawLocations = Array.isArray((toolCall as { locations?: unknown } | undefined)?.locations)
    ? ((toolCall as { locations?: unknown[] }).locations ?? [])
    : [];
  const locations = rawLocations.flatMap((entry) => {
    // Preserve raw path strings without `.trim()` so read-only path containment checks see exact OS path bytes.
    if (typeof entry === 'string' && entry.length > 0) return [entry];
    if (entry && typeof entry === 'object' && typeof (entry as { path?: unknown }).path === 'string' && (entry as { path: string }).path.length > 0) {
      return [(entry as { path: string }).path];
    }
    return [];
  });
  const toolCallId = toolCall?.id || toolCall?.toolCallId || createFallbackId();
  let input: Record<string, unknown> = {};
  if (toolCall) {
    input = toolCall.rawInput ?? toolCall.input ?? toolCall.arguments ?? toolCall.content ?? {};
  } else {
    input = extendedParams.input || extendedParams.arguments || extendedParams.content || {};
  }

  return {
    extendedParams,
    toolName,
    toolCallId,
    input,
    options: extendedParams.options || [],
    identity: {
      ...(trustedExplicitToolName ? { explicitToolName: trustedExplicitToolName } : {}),
      ...(kind ? { kind } : {}),
      ...(locations.length > 0 ? { locations } : {}),
    },
  };
}

export function normalizeAcpPermissionResult(
  options: RequestPermissionRequest['options'],
  result: { decision: 'approved' | 'approved_for_session' | 'denied' | 'abort'; optionId?: string },
): { decision: 'approved' | 'approved_for_session' | 'denied' | 'abort'; optionId?: string } {
  if (result.decision === 'abort') return { decision: 'abort' };
  const kinds = result.decision === 'approved_for_session' ? ['allow_always']
    : result.decision === 'approved' ? ['allow_once'] : ['reject_once', 'reject_always'];
  // Existing client-managed modes (including Gemini YOLO) persist in the client;
  // their native response can safely remain a single-use approval.
  if (result.optionId === undefined && result.decision === 'approved_for_session' && !options.some(o => o.kind === 'allow_always')) kinds.push('allow_once');
  const candidates = options.filter(option => result.optionId !== undefined
    ? option.optionId === result.optionId : option.kind === (kinds.includes('allow_once') ? 'allow_once' : kinds[0]));
  const selected = candidates.length === 1 ? candidates[0] : undefined;
  // Never infer a broader scope from position, translated labels or an unknown ID.
  if (!selected || !kinds.includes(selected.kind)) return { decision: 'abort' };
  return { decision: selected.kind === 'allow_always' ? 'approved_for_session'
    : selected.kind === 'allow_once' ? 'approved' : 'denied', optionId: selected.optionId };
}

function acpPermissionResponse(options: RequestPermissionRequest['options'], result: Parameters<typeof normalizeAcpPermissionResult>[1]): RequestPermissionResponse {
  const normalized = normalizeAcpPermissionResult(options, result);
  return normalized.optionId === undefined ? { outcome: { outcome: 'cancelled' } }
    : { outcome: { outcome: 'selected', optionId: normalized.optionId } };
}

/**
 * Extended SessionNotification with additional fields
 */
type ExtendedSessionNotification = SessionNotification & {
  update?: {
    sessionUpdate?: string;
    toolCallId?: string;
    status?: string;
    kind?: string | unknown;
    content?: {
      text?: string;
      error?: string | { message?: string };
      [key: string]: unknown;
    } | string | unknown;
    locations?: unknown[];
    messageChunk?: {
      textDelta?: string;
    };
    plan?: unknown;
    thinking?: unknown;
    [key: string]: unknown;
  };
}

/**
 * Permission handler interface for ACP backends
 */
export interface AcpPermissionHandler {
  /**
   * Handle a tool permission request
   * @param toolCallId - The unique ID of the tool call
   * @param toolName - The name of the tool being called
   * @param input - The input parameters for the tool
   * @returns Promise resolving to permission result with decision
   */
  handleToolCall(
    toolCallId: string,
    toolName: string,
    input: unknown,
    options?: RequestPermissionRequest['options'],
    identity?: AcpPermissionToolIdentity,
  ): Promise<{ decision: 'approved' | 'approved_for_session' | 'denied' | 'abort'; optionId?: string }>;
}

/**
 * Configuration for AcpBackend
 */
export interface AcpBackendOptions {
  /** An explicit native binding. Never substitute session/new on a failed load. */
  resumeSessionId?: string;
  /** Catalog probes never retry session creation after a failed handshake. */
  startupAttempts?: 1;
  /** Agent name for identification */
  agentName: string;

  /** Working directory for the agent */
  cwd: string;

  /** Command to spawn the ACP agent */
  command: string;

  /** Arguments for the agent command */
  args?: string[];

  /** Environment variables to pass to the agent */
  env?: Record<string, string>;

  /** MCP servers to make available to the agent */
  mcpServers?: Record<string, McpServerConfig>;

  /** Optional permission handler for tool approval */
  permissionHandler?: AcpPermissionHandler;

  /** Transport handler for agent-specific behavior (timeouts, filtering, etc.) */
  transportHandler?: TransportHandler;

  /** Optional callback to check if prompt has change_title instruction */
  hasChangeTitleInstruction?: (prompt: string) => boolean;

  /** Log raw session updates to console */
  verbose?: boolean;
}

/**
 * Convert Node.js streams to Web Streams for ACP SDK
 * 
 * NOTE: This function registers event handlers on stdout. If you also register
 * handlers directly on stdout (e.g., for logging), both will fire.
 */
function nodeToWebStreams(
  stdin: Writable, 
  stdout: Readable
): { writable: WritableStream<Uint8Array>; readable: ReadableStream<Uint8Array> } {
  // Convert Node writable to Web WritableStream
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      return new Promise((resolve, reject) => {
        const ok = stdin.write(chunk, (err) => {
          if (err) {
            logger.debug(`[AcpBackend] Error writing to stdin:`, err);
            reject(err);
          }
        });
        if (ok) {
          resolve();
        } else {
          stdin.once('drain', resolve);
        }
      });
    },
    close() {
      return new Promise((resolve) => {
        stdin.end(resolve);
      });
    },
    abort(reason) {
      stdin.destroy(reason instanceof Error ? reason : new Error(String(reason)));
    }
  });

  // Convert Node readable to Web ReadableStream
  // Filter out non-JSON debug output from gemini CLI (experiments, flags, etc.)
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      stdout.on('data', (chunk: Buffer) => {
        controller.enqueue(new Uint8Array(chunk));
      });
      stdout.on('end', () => {
        controller.close();
      });
      stdout.on('error', (err) => {
        logger.debug(`[AcpBackend] Stdout error:`, err);
        controller.error(err);
      });
    },
    cancel() {
      stdout.destroy();
    }
  });

  return { writable, readable };
}

/**
 * Helper to run an async operation with retry logic
 */
async function withRetry<T>(
  operation: () => Promise<T>,
  options: {
    operationName: string;
    maxAttempts: number;
    baseDelayMs: number;
    maxDelayMs: number;
    shouldRetry?: (error: Error) => boolean;
    onRetry?: (attempt: number, error: Error) => void;
  }
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      const shouldRetry = options.shouldRetry ? options.shouldRetry(lastError) : true;
      if (attempt < options.maxAttempts && shouldRetry) {
        // Calculate delay with exponential backoff
        const delayMs = Math.min(
          options.baseDelayMs * Math.pow(2, attempt - 1),
          options.maxDelayMs
        );

        logger.debug(`[AcpBackend] ${options.operationName} failed (attempt ${attempt}/${options.maxAttempts}): ${lastError.message}. Retrying in ${delayMs}ms...`);
        options.onRetry?.(attempt, lastError);

        await delay(delayMs);
      } else {
        break;
      }
    }
  }

  throw lastError;
}

/**
 * Antigravity CLI (`agy acp`) natively supports steering an active turn by
 * sending a concurrent `session/prompt` starting in v1.5.0. Baseline ACP v1
 * does not standardize mid-turn steering, so keep this gated to Antigravity.
 */
export function supportsAntigravitySteer(agentName: string, agentVersion?: string | null): boolean {
  if (agentName !== 'antigravity' || typeof agentVersion !== 'string') return false;
  const match = agentVersion.trim().match(/^v?(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 5);
}

/**
 * ACP backend using the official @agentclientprotocol/sdk
 */
export class AcpBackend implements AgentBackend {
  private listeners: AgentMessageHandler[] = [];
  private process: ChildProcess | null = null;
  private connection: ClientSideConnection | null = null;
  private acpSessionId: string | null = null;
  private agentVersion: string | null = null;
  private disposed = false;
  private acceptsImages = false;
  private cancelling = false;
  private steerTail: Promise<void> = Promise.resolve();
  /** Track active tool calls to prevent duplicate events */
  private activeToolCalls = new Set<string>();
  private toolCallStates = new Map<string, ToolCallState>();
  private toolCallTimeouts = new Map<string, NodeJS.Timeout>();
  /** Track tool call start times for performance monitoring */
  private toolCallStartTimes = new Map<string, number>();
  /** Pending permission requests that need response */
  private pendingPermissions = new Map<string, (response: RequestPermissionResponse) => void>();

  /** Map from permission request ID to real tool call ID for tracking */
  private permissionToToolCallMap = new Map<string, string>();

  /** Map from real tool call ID to tool name for auto-approval */
  private toolCallIdToNameMap = new Map<string, string>();

  /** Track if we just sent a prompt with change_title instruction */
  private recentPromptHadChangeTitle = false;

  /** Track tool calls count since last prompt (to identify first tool call) */
  private toolCallCountSincePrompt = 0;
  /** Timeout for emitting 'idle' status after last message chunk */
  private idleTimeout: NodeJS.Timeout | null = null;

  /** Transport handler for agent-specific behavior */
  private readonly transport: TransportHandler;
  /** Intercepts Antigravity `update_steps` tool calls into standard ACP plan events */
  private readonly antigravityUpdateSteps = createAntigravityUpdateStepsTracker();
  /** Tracks active intercepted `update_steps` call IDs so prompt teardown cleans them up */
  private readonly activeUpdateStepsCalls = new Set<string>();
  /** Tracks whether a standard ACP plan update arrived during the active prompt */
  private emittedPlanThisPrompt = false;

  constructor(private options: AcpBackendOptions) {
    this.transport = options.transportHandler ?? new DefaultTransport(options.agentName);
  }

  onMessage(handler: AgentMessageHandler): void {
    this.listeners.push(handler);
  } 

  offMessage(handler: AgentMessageHandler): void {
    const index = this.listeners.indexOf(handler);
    if (index !== -1) {
      this.listeners.splice(index, 1);
    }
  }

  private emit(msg: AgentMessage): void {
    if (this.disposed) return;
    for (const listener of this.listeners) {
      try {
        listener(msg);
      } catch (error) {
        logger.warn('[AcpBackend] Error in message handler:', error);
      }
    }
  }

  async startSession(initialPrompt?: string): Promise<StartSessionResult & { resumableSessionId?: string }> {
    if (this.disposed) {
      throw new Error('Backend has been disposed');
    }

    const { resumeSessionId } = this.options;
    let loadingHistory = resumeSessionId !== undefined;
    this.emit({ type: 'status', status: 'starting' });
    let startupStatusErrorEmitted = false;

    try {
      logger.debug(`[AcpBackend] Starting ${this.options.agentName} session`);
      // Spawn the ACP agent process
      const args = this.options.args || [];
      
      // On Windows, spawn via cmd.exe to handle .cmd files and PATH resolution
      // This ensures proper stdio piping without shell buffering
      if (process.platform === 'win32') {
        const fullCommand = [this.options.command, ...args].join(' ');
        this.process = spawn('cmd.exe', ['/c', fullCommand], {
          cwd: this.options.cwd,
          env: { ...process.env, ...this.options.env },
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } else {
        this.process = spawn(this.options.command, args, {
          cwd: this.options.cwd,
          env: { ...process.env, ...this.options.env },
          // Use 'pipe' for all stdio to capture output without printing to console
          // stdout and stderr will be handled by our event listeners
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      }
      
      // Ensure stderr doesn't leak to console - redirect to logger only
      // This prevents gemini CLI debug output from appearing in user's console
      if (this.process.stderr) {
        // stderr is already handled by the event listener below
        // but we ensure it doesn't go to parent's stderr
      }

      if (!this.process.stdin || !this.process.stdout || !this.process.stderr) {
        throw new Error('Failed to create stdio pipes');
      }

      let startupFailure: Error | null = null;
      let startupFailureSettled = false;
      let rejectStartupFailure: ((error: Error) => void) | null = null;
      const startupFailurePromise = new Promise<never>((_, reject) => {
        rejectStartupFailure = (error: Error) => {
          if (startupFailureSettled) {
            return;
          }
          startupFailureSettled = true;
          startupFailure = error;
          reject(error);
        };
      });
      const signalStartupFailure = (error: Error) => {
        rejectStartupFailure?.(error);
      };

      // Handle stderr output via transport handler
      this.process.stderr.on('data', (data: Buffer) => {
        const text = data.toString();
        if (!text.trim()) return;

        // Build context for transport handler
        const hasActiveInvestigation = this.transport.isInvestigationTool
          ? Array.from(this.activeToolCalls).some(id => this.transport.isInvestigationTool!(id))
          : false;

        const context: StderrContext = {
          activeToolCalls: this.activeToolCalls,
          hasActiveInvestigation,
        };

        // Log to file (not console)
        if (hasActiveInvestigation) {
          logger.debug(`[AcpBackend] 🔍 Agent stderr (during investigation): ${text.trim()}`);
        } else {
          logger.debug(`[AcpBackend] Agent stderr: ${text.trim()}`);
        }

        // Let transport handler process stderr and optionally emit messages
        if (this.transport.handleStderr) {
          const result = this.transport.handleStderr(text, context);
          if (result.message) {
            this.emit(result.message);
          }
        }
      });

      this.process.on('error', (err) => {
        signalStartupFailure(err);
        // Log to file only, not console
        logger.debug(`[AcpBackend] Process error:`, err);
        startupStatusErrorEmitted = true;
        this.emit({ type: 'status', status: 'error', detail: err.message });
      });

      this.process.on('exit', (code, signal) => {
        if (!this.disposed && code !== 0 && code !== null) {
          signalStartupFailure(new Error(`Exit code: ${code}`));
          logger.debug(`[AcpBackend] Process exited with code ${code}, signal ${signal}`);
          this.emit({ type: 'status', status: 'stopped', detail: `Exit code: ${code}` });
        }
      });

      // Create Web Streams from Node streams
      const streams = nodeToWebStreams(
        this.process.stdin,
        this.process.stdout
      );
      const writable = streams.writable;
      const readable = streams.readable;

      // Filter stdout via transport handler before ACP parsing
      // Some agents output debug info that breaks JSON-RPC parsing
      const transport = this.transport;
      const filteredReadable = new ReadableStream<Uint8Array>({
        async start(controller) {
          const reader = readable.getReader();
          const decoder = new TextDecoder();
          const encoder = new TextEncoder();
          let buffer = '';
          let filteredCount = 0;

          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) {
                // Flush any remaining buffer
                if (buffer.trim()) {
                  const filtered = transport.filterStdoutLine?.(buffer);
                  if (filtered === undefined) {
                    controller.enqueue(encoder.encode(buffer));
                  } else if (filtered !== null) {
                    controller.enqueue(encoder.encode(filtered));
                  } else {
                    filteredCount++;
                  }
                }
                if (filteredCount > 0) {
                  logger.debug(`[AcpBackend] Filtered out ${filteredCount} non-JSON lines from ${transport.agentName} stdout`);
                }
                controller.close();
                break;
              }

              // Decode and accumulate data
              buffer += decoder.decode(value, { stream: true });

              // Process line by line (ndJSON is line-delimited)
              const lines = buffer.split('\n');
              buffer = lines.pop() || ''; // Keep last incomplete line in buffer

              for (const line of lines) {
                if (!line.trim()) continue;

                // Use transport handler to filter lines
                // Note: filterStdoutLine returns null to filter out, string to keep
                // If method not implemented (undefined), pass through original line
                const filtered = transport.filterStdoutLine?.(line);
                if (filtered === undefined) {
                  // Method not implemented, pass through
                  controller.enqueue(encoder.encode(line + '\n'));
                } else if (filtered !== null) {
                  // Method returned transformed line
                  controller.enqueue(encoder.encode(filtered + '\n'));
                } else {
                  // Method returned null, filter out
                  filteredCount++;
                }
              }
            }
          } catch (error) {
            logger.debug(`[AcpBackend] Error filtering stdout stream:`, error);
            controller.error(error);
          } finally {
            reader.releaseLock();
          }
        }
      });

      // Create ndJSON stream for ACP
      const stream = ndJsonStream(writable, filteredReadable);
      // The SDK strips compatible nonstandard fields (toolName, update_steps name/args)
      // and rejects status='cancelled'. Normalize them at the RPC boundary before validation.
      stream.readable = stream.readable.pipeThrough(new TransformStream({
        transform(message, controller) {
          controller.enqueue(normalizeIncomingAcpMessage(message));
        },
      }));

      // Create Client implementation
      const client: Client = {
        sessionUpdate: async (params: SessionNotification) => {
          // ACP streams the transcript before acknowledging session/load. Paws
          // already owns these messages, including historic tool calls.
          if (loadingHistory) return;
          this.handleSessionUpdate(params);
        },
        requestPermission: async (params: RequestPermissionRequest): Promise<RequestPermissionResponse> => {
          if (loadingHistory) return { outcome: { outcome: 'cancelled' } };
          const normalized = normalizeAcpPermissionRequest(params);
          const extendedParams = normalized.extendedParams;
          const toolCall = extendedParams.toolCall;
          let toolName = normalized.toolName;
          const toolCallId = normalized.toolCallId;
          const permissionId = toolCallId; // Use same ID for consistency!
          const input = normalized.input;
          
          // If toolName is "other" or "Unknown tool", try to determine real tool name
          const context: ToolNameContext = {
            recentPromptHadChangeTitle: this.recentPromptHadChangeTitle,
            toolCallCountSincePrompt: this.toolCallCountSincePrompt,
          };
          toolName = this.transport.determineToolName?.(toolName, toolCallId, input, context) ?? toolName;
          
          if (toolName !== (toolCall?.kind || toolCall?.toolName || extendedParams.kind || 'Unknown tool')) {
            logger.debug(`[AcpBackend] Detected tool name: ${toolName} from toolCallId: ${toolCallId}`);
          }
          
          // Increment tool call counter for context tracking
          this.toolCallCountSincePrompt++;
          
          const options = normalized.options;
          
          // Log permission request for debugging (include full params to understand structure)
          logger.debug(`[AcpBackend] Permission request: tool=${toolName}, toolCallId=${toolCallId}, input=`, JSON.stringify(input));
          logger.debug(`[AcpBackend] Permission request params structure:`, JSON.stringify({
            hasToolCall: !!toolCall,
            toolCallKind: toolCall?.kind,
            toolCallId: toolCall?.id || toolCall?.toolCallId,
            paramsKind: extendedParams.kind,
            paramsKeys: Object.keys(params),
          }, null, 2));
          
          // Emit permission request event for UI/mobile handling
          this.emit({
            type: 'permission-request',
            id: permissionId,
            reason: toolName,
            payload: {
              ...params,
              permissionId,
              toolCallId,
              toolName,
              input,
              options: options.map((opt) => ({
                id: opt.optionId,
                name: opt.name,
                kind: opt.kind,
              })),
            },
          });
          
          // Use permission handler if provided, otherwise auto-approve
          if (this.options.permissionHandler) {
            try {
              const result = await this.options.permissionHandler.handleToolCall(
                toolCallId,
                toolName,
                input,
                options,
                normalized.identity,
              );
              return acpPermissionResponse(options, result);
            } catch (error) {
              // Log to file only, not console
              logger.debug('[AcpBackend] Error in permission handler:', error);
              // Fallback to deny on error
              return { outcome: { outcome: 'cancelled' } };
            }
          }
          
          return acpPermissionResponse(options, { decision: 'approved' });
        },
      };

      // Create ClientSideConnection
      this.connection = new ClientSideConnection(
        (agent: Agent) => client,
        stream
      );

      // Initialize the connection with timeout and retry
      const initRequest: InitializeRequest = {
        protocolVersion: 1,
        clientCapabilities: {
          fs: {
            readTextFile: false,
            writeTextFile: false,
          },
        },
        clientInfo: {
          name: 'happy-cli',
          version: packageJson.version,
        },
      };

      const initTimeout = this.transport.getInitTimeout();
      logger.debug(`[AcpBackend] Initializing connection (timeout: ${initTimeout}ms)...`);
      const isNonRetryableStartupError = (error: Error): boolean => {
        const maybeErr = error as NodeJS.ErrnoException;
        if (startupFailure && error === startupFailure) {
          return true;
        }
        return maybeErr.code === 'ENOENT' || maybeErr.code === 'EACCES' || maybeErr.code === 'EPIPE';
      };

      const initializeResponse = await withRetry(
        async () => {
          let timeoutHandle: NodeJS.Timeout | null = null;
          try {
            const result = await Promise.race([
              startupFailurePromise,
              this.connection!.initialize(initRequest).then((res) => {
                if (timeoutHandle) {
                  clearTimeout(timeoutHandle);
                  timeoutHandle = null;
                }
                return res;
              }),
              new Promise<never>((_, reject) => {
                timeoutHandle = setTimeout(() => {
                  reject(new Error(`Initialize timeout after ${initTimeout}ms - ${this.transport.agentName} did not respond`));
                }, initTimeout);
              }),
            ]);
            return result;
          } finally {
            if (timeoutHandle) {
              clearTimeout(timeoutHandle);
            }
          }
        },
        {
          operationName: 'Initialize',
          maxAttempts: this.options.startupAttempts ?? RETRY_CONFIG.maxAttempts,
          baseDelayMs: RETRY_CONFIG.baseDelayMs,
          maxDelayMs: RETRY_CONFIG.maxDelayMs,
          shouldRetry: (error) => !isNonRetryableStartupError(error),
        }
      );
      this.acceptsImages = initializeResponse.agentCapabilities?.promptCapabilities?.image === true;
      this.agentVersion = typeof initializeResponse.agentInfo?.version === 'string'
        ? initializeResponse.agentInfo.version
        : null;
      logger.debug(`[AcpBackend] Initialize completed`);
      if (this.options.verbose) {
        logAcpBackendMuted(
          `Incoming initialize response from ${this.options.agentName}: ${summarizeSessionMetadataPayload(initializeResponse)}`,
        );
      }

      // A restored agent must connect to this worker's MCP bridge.
      const mcpServers = this.options.mcpServers
        ? Object.entries(this.options.mcpServers).map(([name, config]) => ({
            name,
            command: config.command,
            args: config.args || [],
            env: config.env
              ? Object.entries(config.env).map(([envName, envValue]) => ({ name: envName, value: envValue }))
              : [],
          }))
        : [];

      const sessionRequest: NewSessionRequest = {
        cwd: this.options.cwd,
        mcpServers: mcpServers as unknown as NewSessionRequest['mcpServers'],
      };

      const supportsLoad = initializeResponse.agentCapabilities?.loadSession === true;
      const openSession = async (): Promise<NewSessionResponse> => {
        if (resumeSessionId === undefined) return this.connection!.newSession(sessionRequest);
        if (!supportsLoad || !canResumeAntigravity({ flavor: this.options.agentName, antigravitySessionId: resumeSessionId })) {
          throw new Error('Antigravity session/load is unavailable for this session');
        }
        const loaded = await this.connection!.loadSession({ ...sessionRequest, sessionId: resumeSessionId }).catch(error => {
          // The SDK rejects JSON-RPC failures with a plain object.
          if (error?.code === -32002) throw new Error('Antigravity session not found on this machine');
          throw error instanceof Error ? error : new Error('Antigravity session/load failed');
        });
        // ACP does not require the ID in the response, but agy echoes it.
        if ('sessionId' in loaded && loaded.sessionId !== resumeSessionId) {
          throw new Error('Antigravity loaded a different session');
        }
        return { ...loaded, sessionId: resumeSessionId };
      };

      const sessionResponse = await withRetry(
        async () => {
          let timeoutHandle: NodeJS.Timeout | null = null;
          try {
            const result = await Promise.race([
              startupFailurePromise,
              openSession(),
              new Promise<never>((_, reject) => {
                timeoutHandle = setTimeout(() => {
                  reject(new Error(`${loadingHistory ? 'Load' : 'New'} session timeout after ${initTimeout}ms - ${this.transport.agentName} did not respond`));
                }, initTimeout);
              }),
            ]);
            return result;
          } finally {
            if (timeoutHandle) {
              clearTimeout(timeoutHandle);
            }
          }
        },
        {
          operationName: loadingHistory ? 'LoadSession' : 'NewSession',
          maxAttempts: loadingHistory ? 1 : this.options.startupAttempts ?? RETRY_CONFIG.maxAttempts,
          baseDelayMs: RETRY_CONFIG.baseDelayMs,
          maxDelayMs: RETRY_CONFIG.maxDelayMs,
          shouldRetry: (error) => !isNonRetryableStartupError(error),
        }
      );
      const { sessionId } = sessionResponse;
      this.acpSessionId = sessionId;
      loadingHistory = false;
      logger.debug(`[AcpBackend] Session ready: ${this.acpSessionId}`);
      if (this.options.verbose) {
        logAcpBackendMuted(
          `Incoming session response from ${this.options.agentName}: ${summarizeSessionMetadataPayload(sessionResponse)}`,
        );
      }
      this.emitInitialSessionMetadata(sessionResponse);

      this.emitIdleStatus();

      // Send initial prompt if provided
      if (initialPrompt) {
        this.sendPrompt(sessionId, initialPrompt).catch((error) => {
          // Log to file only, not console
          logger.debug('[AcpBackend] Error sending initial prompt:', error);
          this.emit({ type: 'status', status: 'error', detail: String(error) });
        });
      }

      const resumable = supportsLoad && canResumeAntigravity({ flavor: this.options.agentName, antigravitySessionId: sessionId });
      // Other ACP providers keep their opaque wrapper handle.
      return resumable ? { sessionId, resumableSessionId: sessionId } : { sessionId: randomUUID() };

    } catch (error) {
      // Log to file only, not console
      logger.debug('[AcpBackend] Error starting session:', error);
      if (!startupStatusErrorEmitted) {
        this.emit({ 
          type: 'status', 
          status: 'error', 
          detail: error instanceof Error ? error.message : String(error) 
        });
      }
      throw error;
    }
  }

  /**
   * Create handler context for session update processing
   */
  private createHandlerContext(): HandlerContext {
    return {
      transport: this.transport,
      activeToolCalls: this.activeToolCalls,
      toolCallStates: this.toolCallStates,
      toolCallStartTimes: this.toolCallStartTimes,
      toolCallTimeouts: this.toolCallTimeouts,
      toolCallIdToNameMap: this.toolCallIdToNameMap,
      idleTimeout: this.idleTimeout,
      toolCallCountSincePrompt: this.toolCallCountSincePrompt,
      emit: (msg) => this.emit(msg),
      emitIdleStatus: () => this.emitIdleStatus(),
      clearIdleTimeout: () => {
        if (this.idleTimeout) {
          clearTimeout(this.idleTimeout);
          this.idleTimeout = null;
        }
      },
      setIdleTimeout: (callback, ms) => {
        this.idleTimeout = setTimeout(() => {
          callback();
          this.idleTimeout = null;
        }, ms);
      },
    };
  }

  private emitInitialSessionMetadata(sessionResponse: NewSessionResponse): void {
    if (Array.isArray(sessionResponse.configOptions)) {
      this.emit({
        type: 'event',
        name: 'config_options_update',
        payload: { configOptions: sessionResponse.configOptions },
      });
    }

    if (sessionResponse.modes) {
      this.emit({
        type: 'event',
        name: 'modes_update',
        payload: sessionResponse.modes,
      });
      this.emit({
        type: 'event',
        name: 'current_mode_update',
        payload: { currentModeId: sessionResponse.modes.currentModeId },
      });
    }

    if (sessionResponse.models) {
      this.emit({
        type: 'event',
        name: 'models_update',
        payload: sessionResponse.models,
      });
    }
  }

  private handleSessionUpdate(params: SessionNotification): void {
    const notification = params as ExtendedSessionNotification;
    const update = notification.update;

    if (!update) {
      logger.debug('[AcpBackend] Received session update without update field:', params);
      return;
    }

    const sessionUpdateType = update.sessionUpdate;
    const updateType = sessionUpdateType as string | undefined;
    const isRedactedUserChunk = updateType === 'user_message_chunk';
    const logPayload = isRedactedUserChunk
      ? JSON.stringify({ sessionUpdate: updateType, redacted: true })
      : JSON.stringify(update);

    logger.debug(`[AcpBackend] sessionUpdate: ${sessionUpdateType}`, logPayload);
    if (this.options.verbose) {
      logAcpBackendMuted(
        `Incoming raw session update from ${this.options.agentName}: ${logPayload}`,
      );
    }

    const ctx = this.createHandlerContext();

    const rawToolCallId = typeof (update as Record<string, unknown>).toolCallId === 'string'
      ? ((update as Record<string, unknown>).toolCallId as string)
      : undefined;
    const isTrackedGenericToolCall = Boolean(
      rawToolCallId && (
        this.toolCallStates.has(rawToolCallId)
        || (this.activeToolCalls.has(rawToolCallId) && !this.activeUpdateStepsCalls.has(rawToolCallId))
      ),
    );

    if (
      this.options.agentName === 'antigravity' &&
      (sessionUpdateType === 'tool_call' || sessionUpdateType === 'tool_call_update') &&
      !isTrackedGenericToolCall
    ) {
      const intercepted = this.antigravityUpdateSteps.intercept(
        notification.sessionId,
        update as Record<string, unknown>,
      );
      if (intercepted.action !== 'pass') {
        if (intercepted.lifecycle === 'started') {
          this.activeToolCalls.add(intercepted.toolCallId);
          this.activeUpdateStepsCalls.add(intercepted.toolCallId);
          this.waitingForResponse = true;
          this.emittedPlanThisPrompt = true;
          ctx.clearIdleTimeout();
          ctx.emit({ type: 'status', status: 'running' });
        } else if (intercepted.lifecycle === 'terminal') {
          const wasActiveUpdateSteps = this.activeUpdateStepsCalls.has(intercepted.toolCallId);
          this.activeToolCalls.delete(intercepted.toolCallId);
          this.activeUpdateStepsCalls.delete(intercepted.toolCallId);
          if (intercepted.action === 'plan') {
            handlePlanUpdate({ sessionUpdate: 'plan', entries: intercepted.entries }, ctx);
            this.emittedPlanThisPrompt = true;
          } else if (intercepted.action === 'error') {
            ctx.emit({
              type: 'tool-call',
              toolName: 'TodoWrite',
              title: 'TodoWrite',
              args: {},
              callId: intercepted.toolCallId,
            });
            ctx.emit({
              type: 'tool-result',
              toolName: 'TodoWrite',
              status: 'failed',
              result: intercepted.errorDetail,
              callId: intercepted.toolCallId,
            });
            this.emittedPlanThisPrompt = true;
          } else {
            this.emittedPlanThisPrompt = true;
          }
          // Keep the prompt busy while nativePrompt is still executing; prompt teardown
          // emits idle once the turn actually completes. Outside an active prompt, balance
          // any prior started->running transition when no other tools remain active.
          if (!this.activePrompt && wasActiveUpdateSteps && ctx.activeToolCalls.size === 0) {
            ctx.clearIdleTimeout();
            ctx.emitIdleStatus();
          }
        }
        return;
      }
    }

    const effectiveUpdate = (sessionUpdateType === 'tool_call' || sessionUpdateType === 'tool_call_update')
      && getNormalizedAcpToolUpdateStatus(update as Record<string, unknown>) === 'cancelled'
      && (update as Record<string, unknown>).status !== 'cancelled'
      ? { ...(update as Record<string, unknown>), status: 'cancelled' } as SessionUpdate
      : update as SessionUpdate;

    // Dispatch to appropriate handler based on update type
    if (sessionUpdateType === 'agent_message_chunk') {
      handleAgentMessageChunk(update as SessionUpdate, ctx);
      return;
    }

    if (sessionUpdateType === 'tool_call_update') {
      const result = handleToolCallUpdate(effectiveUpdate, ctx);
      if (result.toolCallCountSincePrompt !== undefined) {
        this.toolCallCountSincePrompt = result.toolCallCountSincePrompt;
      }
      return;
    }

    if (sessionUpdateType === 'agent_thought_chunk') {
      handleAgentThoughtChunk(update as SessionUpdate, ctx);
      return;
    }

    if (sessionUpdateType === 'tool_call') {
      handleToolCall(effectiveUpdate, ctx);
      return;
    }

    if (sessionUpdateType === 'plan') {
      const result = handlePlanUpdate(update as SessionUpdate, ctx);
      if (result.handled) {
        this.emittedPlanThisPrompt = true;
      }
      return;
    }

    if (sessionUpdateType === 'available_commands_update') {
      const commands = (update as { availableCommands?: { name: string; description?: string }[] }).availableCommands;
      if (Array.isArray(commands)) {
        this.emit({
          type: 'event',
          name: 'available_commands',
          payload: commands,
        });
      }
      return;
    }

    if (updateType === 'config_option_update' || updateType === 'config_options_update') {
      const configOptions = (update as { configOptions?: unknown }).configOptions;
      if (Array.isArray(configOptions)) {
        this.emit({
          type: 'event',
          name: 'config_options_update',
          payload: { configOptions },
        });
      }
      return;
    }

    if (updateType === 'current_mode_update') {
      const currentModeId = (update as { currentModeId?: unknown }).currentModeId;
      if (typeof currentModeId === 'string' && currentModeId.length > 0) {
        this.emit({
          type: 'event',
          name: 'current_mode_update',
          payload: { currentModeId },
        });
      }
      return;
    }

    // Handle legacy and auxiliary update types
    handleLegacyMessageChunk(update as SessionUpdate, ctx);
    const legacyPlanResult = handlePlanUpdate(update as SessionUpdate, ctx);
    if (legacyPlanResult.handled) {
      this.emittedPlanThisPrompt = true;
    }
    handleThinkingUpdate(update as SessionUpdate, ctx);

    // Log unhandled session update types for debugging
    // Cast to string to avoid TypeScript errors (SDK types don't include all Gemini-specific update types)
    const handledTypes = [
      'agent_message_chunk',
      'tool_call_update',
      'agent_thought_chunk',
      'tool_call',
      'plan',
      'available_commands_update',
      'config_option_update',
      'config_options_update',
      'current_mode_update',
    ];
    if (updateType &&
        !handledTypes.includes(updateType) &&
        !update.messageChunk &&
        !update.plan &&
        !update.thinking) {
      logger.debug(
        `[AcpBackend] Unhandled session update type: ${updateType}`,
        isRedactedUserChunk ? JSON.stringify({ sessionUpdate: updateType, redacted: true }) : JSON.stringify(update, null, 2),
      );
    }
  }

  // Promise resolver for waitForIdle - set when waiting for response to complete
  private idleResolver: (() => void) | null = null;
  private waitingForResponse = false;
  /** Native prompt completion is the cancellation acknowledgement, not session/cancel's write. */
  private activePrompt: Promise<unknown> | null = null;

  supportsSteer(): boolean {
    return supportsAntigravitySteer(this.options.agentName, this.agentVersion);
  }

  private getAgentDisplayName(): string {
    return this.options.agentName === 'opencode'
      ? 'OpenCode'
      : this.options.agentName === 'antigravity'
        ? 'Antigravity'
        : this.options.agentName;
  }

  private validatePromptImages(images: readonly ImageAttachment[]): void {
    if (images.length && !this.acceptsImages) {
      throw new AcpImagePromptError(`This ACP agent does not support image input. Update ${this.getAgentDisplayName()} or switch to an agent with image support, then retry.`);
    }
    if (images.some(image => !image.mimeType.startsWith('image/') || image.data.length === 0)) {
      throw new AcpImagePromptError('The image could not be read. Paste or select the image again and retry.');
    }
  }

  async sendPrompt(sessionId: SessionId, prompt: string, images: readonly ImageAttachment[] = []): Promise<void> {
    // Check if prompt contains change_title instruction (via optional callback)
    const promptHasChangeTitle = this.options.hasChangeTitleInstruction?.(prompt) ?? false;

    // Reset tool call counter and set flag
    this.toolCallCountSincePrompt = 0;
    this.recentPromptHadChangeTitle = promptHasChangeTitle;
    
    if (promptHasChangeTitle) {
      logger.debug('[AcpBackend] Prompt contains change_title instruction - will auto-approve first "other" tool call if it matches pattern');
    }
    if (this.disposed) {
      throw new Error('Backend has been disposed');
    }

    if (!this.connection || !this.acpSessionId) {
      throw new Error('Session not started');
    }

    const agentDisplayName = this.getAgentDisplayName();
    this.validatePromptImages(images);

    this.emit({ type: 'status', status: 'running' });
    this.waitingForResponse = true;
    this.emittedPlanThisPrompt = false;

    let currentPrompt: Promise<unknown> | null = null;
    try {
      // Never write raw prompt bodies (which may contain private SOUL.md, MEMORY.md, or user secrets) into log files.
      logger.debug(`[AcpBackend] Sending prompt (length: ${prompt.length}, images: ${images.length})`);
      
      const contentBlock: ContentBlock = {
        type: 'text',
        text: prompt,
      };

      const promptRequest: PromptRequest = {
        sessionId: this.acpSessionId,
        prompt: [contentBlock, ...images.map((image): ContentBlock => ({
          type: 'image',
          data: Buffer.from(image.data).toString('base64'),
          mimeType: image.mimeType,
        }))],
      };

      logger.debug(`[AcpBackend] Prompt request: text length=${prompt.length}, images=${images.length}`);
      currentPrompt = this.connection.prompt(promptRequest);
      this.activePrompt = currentPrompt;
      let response: unknown;
      while (true) {
        response = await currentPrompt;
        if (this.activePrompt && this.activePrompt !== currentPrompt) {
          // A mid-turn steer handed ownership of the running turn to a newer
          // session/prompt request; stay attached to the turn until it settles.
          currentPrompt = this.activePrompt;
          continue;
        }
        break;
      }
      const hadUnfinishedUpdateSteps = this.activeUpdateStepsCalls.size > 0;
      for (const callId of this.activeUpdateStepsCalls) {
        this.activeToolCalls.delete(callId);
      }
      this.activeUpdateStepsCalls.clear();
      this.antigravityUpdateSteps.abandonPending();
      if (response && typeof response === 'object' && 'stopReason' in response && response.stopReason === 'cancelled') {
        this.emit({ type: 'event', name: 'prompt_cancelled', payload: {} });
        this.emitIdleStatus();
      } else if (
        ((this.waitingForResponse && this.emittedPlanThisPrompt) || hadUnfinishedUpdateSteps)
        && this.activeToolCalls.size === 0
        && !this.idleTimeout
      ) {
        this.emitIdleStatus();
      }
      logger.debug('[AcpBackend] Prompt request sent to ACP connection');
      
      // Don't emit 'idle' here - it will be emitted after all message chunks are received
      // The idle timeout in handleSessionUpdate will emit 'idle' after the last chunk

    } catch (error) {
      logger.debug('[AcpBackend] Error sending prompt:', error);
      this.waitingForResponse = false;
      
      // Extract error details for better error handling
      let errorDetail: string;
      if (error instanceof Error) {
        errorDetail = error.message;
      } else if (typeof error === 'object' && error !== null) {
        const errObj = error as Record<string, unknown>;
        // Try to extract structured error information
        const fallbackMessage = (typeof errObj.message === 'string' ? errObj.message : undefined) || String(error);
        if (errObj.code !== undefined) {
          errorDetail = JSON.stringify({ code: errObj.code, message: fallbackMessage });
        } else if (typeof errObj.message === 'string') {
          errorDetail = errObj.message;
        } else {
          errorDetail = String(error);
        }
      } else {
        errorDetail = String(error);
      }
      
      if (images.length) {
        // The ACP agent can accept images while its selected model cannot.
        // Keep that turn failed and visible; never retry as text-only.
        throw new AcpImagePromptError(`${agentDisplayName} could not process the image. Select a model with image support and retry. ${errorDetail}`);
      }
      this.emit({ 
        type: 'status', 
        status: 'error', 
        detail: errorDetail
      });
      throw error;
    } finally {
      for (const callId of this.activeUpdateStepsCalls) {
        this.activeToolCalls.delete(callId);
      }
      this.activeUpdateStepsCalls.clear();
      this.antigravityUpdateSteps.abandonPending();
      if (this.activePrompt === currentPrompt) this.activePrompt = null;
    }
  }

  /**
   * Steer the currently running ACP turn without cancelling in-flight tools.
   * Antigravity (`agy acp` >= 1.5.0) accepts a concurrent `session/prompt`,
   * immediately resolves the previous prompt with `end_turn`, and keeps the
   * new prompt pending until the steered turn finishes. If the server rejects
   * the steer (for example while waiting on a permission response), restore
   * the previous active prompt so the running turn continues uninterrupted.
   */
  async steerPrompt(sessionId: SessionId, prompt: string, images: readonly ImageAttachment[] = []): Promise<void> {
    if (this.disposed) {
      throw new Error('Backend has been disposed');
    }
    if (!this.connection || !this.acpSessionId) {
      throw new Error('Session not started');
    }
    if (!this.supportsSteer()) {
      throw new Error('Native steering is not supported by this ACP agent');
    }
    if (!prompt.trim() && images.length === 0) {
      throw new Error('Steering input must not be empty.');
    }
    this.validatePromptImages(images);

    const run = async (): Promise<void> => {
      if (this.disposed || !this.connection || !this.acpSessionId) {
        throw new Error('Session not started');
      }
      if (this.cancelling) {
        throw new Error('Cannot steer while cancellation is in progress');
      }
      const previousPrompt = this.activePrompt;
      if (!previousPrompt) {
        throw new Error('No active ACP turn to steer');
      }

      const promptBlocks: ContentBlock[] = [
        ...(prompt ? [{ type: 'text' as const, text: prompt }] : []),
        ...images.map((image): ContentBlock => ({
          type: 'image',
          data: Buffer.from(image.data).toString('base64'),
          mimeType: image.mimeType,
        })),
      ];
      const promptRequest: PromptRequest = {
        sessionId: this.acpSessionId,
        prompt: promptBlocks,
      };

      logger.debug(`[AcpBackend] Steering active prompt: text length=${prompt.length}, images=${images.length}`);
      const steeredPrompt = this.connection.prompt(promptRequest);
      this.activePrompt = steeredPrompt;

      const outcome = await Promise.race([
        previousPrompt.then(
          (res) => ({ kind: 'handed_off' as const, res }),
          (err) => ({ kind: 'prev_failed' as const, err }),
        ),
        steeredPrompt.then(
          () => ({ kind: 'steered_settled' as const }),
          (err) => ({ kind: 'steered_failed' as const, err }),
        ),
      ]);

      if (outcome.kind === 'steered_failed') {
        if (this.activePrompt === steeredPrompt) {
          this.activePrompt = previousPrompt;
        }
        throw outcome.err;
      }
      if (outcome.kind === 'prev_failed') {
        if (this.activePrompt === steeredPrompt) {
          this.activePrompt = null;
        }
        void steeredPrompt.catch(() => {});
        throw outcome.err;
      }
      if (
        outcome.kind === 'handed_off'
        && outcome.res
        && typeof outcome.res === 'object'
        && 'stopReason' in outcome.res
        && (outcome.res as { stopReason?: unknown }).stopReason === 'cancelled'
      ) {
        throw new Error('The active turn was cancelled before steering was accepted.');
      }

      // Keep the backend marked running if an idle timer was queued between chunks.
      if (this.idleTimeout) {
        clearTimeout(this.idleTimeout);
        this.idleTimeout = null;
      }
      this.waitingForResponse = true;
      this.emit({ type: 'status', status: 'running' });
    };

    const next = this.steerTail.then(run, run);
    this.steerTail = next.then(() => undefined, () => undefined);
    return next;
  }

  /**
   * Set a session config option value.
   * Returns false when unsupported or when the update fails.
   */
  async setSessionConfigOption(configId: string, value: string): Promise<boolean> {
    if (this.disposed || !this.connection || !this.acpSessionId) {
      return false;
    }

    try {
      const response = await this.connection.setSessionConfigOption({
        sessionId: this.acpSessionId,
        configId,
        value,
      });

      if (Array.isArray(response.configOptions)) {
        this.emit({
          type: 'event',
          name: 'config_options_update',
          payload: { configOptions: response.configOptions },
        });
      }

      return true;
    } catch (error) {
      logger.debug('[AcpBackend] Failed to set session config option:', {
        configId,
        value,
        error,
      });
      return false;
    }
  }

  /**
   * Set the current ACP session mode.
   * Returns false when unsupported or when the update fails.
   */
  async setSessionMode(modeId: string): Promise<boolean> {
    if (this.disposed || !this.connection || !this.acpSessionId) {
      return false;
    }

    try {
      await this.connection.setSessionMode({
        sessionId: this.acpSessionId,
        modeId,
      });

      this.emit({
        type: 'event',
        name: 'current_mode_update',
        payload: { currentModeId: modeId },
      });

      return true;
    } catch (error) {
      logger.debug('[AcpBackend] Failed to set session mode:', { modeId, error });
      return false;
    }
  }

  /**
   * Set the current ACP session model (UNSTABLE ACP capability).
   * Returns false when unsupported or when the update fails.
   */
  async setSessionModel(modelId: string): Promise<boolean> {
    if (this.disposed || !this.connection || !this.acpSessionId) {
      return false;
    }

    if (typeof this.connection.unstable_setSessionModel !== 'function') {
      return false;
    }

    try {
      await this.connection.unstable_setSessionModel({
        sessionId: this.acpSessionId,
        modelId,
      });
      return true;
    } catch (error) {
      logger.debug('[AcpBackend] Failed to set session model:', { modelId, error });
      return false;
    }
  }

  /**
   * Wait for the response to complete (idle status after all chunks received)
   * Call this after sendPrompt to wait for Gemini to finish responding
   */
  async waitForResponseComplete(timeoutMs: number = 120000): Promise<void> {
    if (!this.waitingForResponse) {
      return; // Already completed or no prompt sent
    }

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.idleResolver = null;
        this.waitingForResponse = false;
        reject(new Error('Timeout waiting for response to complete'));
      }, timeoutMs);

      this.idleResolver = () => {
        clearTimeout(timeout);
        this.idleResolver = null;
        this.waitingForResponse = false;
        resolve();
      };
    });
  }

  /**
   * Helper to emit idle status and resolve any waiting promises
   */
  private emitIdleStatus(): void {
    this.waitingForResponse = false;
    this.emit({ type: 'status', status: 'idle' });
    // Resolve any waiting promises
    if (this.idleResolver) {
      logger.debug('[AcpBackend] Resolving idle waiter');
      this.idleResolver();
    }
  }

  async cancel(sessionId: SessionId): Promise<void> {
    if (this.disposed || !this.connection || !this.acpSessionId) {
      throw new Error('ACP session is not available for cancellation');
    }
    this.cancelling = true;
    try {
      await this.connection.cancel({ sessionId: this.acpSessionId });
      while (this.activePrompt) {
        // A successful notification only requests cancellation. The worker remains
        // busy until the latest active prompt (including any steered prompt) settles.
        const prompt = this.activePrompt;
        await prompt;
        if (this.activePrompt === prompt) break;
      }
      if (this.waitingForResponse) this.emitIdleStatus();
    } finally {
      this.cancelling = false;
    }
  }

  /**
   * Emit permission response event for UI/logging purposes.
   *
   * **IMPORTANT:** For ACP backends, this method does NOT send the actual permission
   * response to the agent. The ACP protocol requires synchronous permission handling,
   * which is done inside the `requestPermission` RPC handler via `this.options.permissionHandler`.
   *
   * This method only emits a `permission-response` event for:
   * - UI updates (e.g., closing permission dialogs)
   * - Logging and debugging
   * - Other parts of the CLI that need to react to permission decisions
   *
   * @param requestId - The ID of the permission request
   * @param approved - Whether the permission was granted
   */
  async respondToPermission(requestId: string, approved: boolean): Promise<void> {
    logger.debug(`[AcpBackend] Permission response event (UI only): ${requestId} = ${approved}`);
    this.emit({ type: 'permission-response', id: requestId, approved });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    
    logger.debug('[AcpBackend] Disposing backend');
    this.disposed = true;

    // Try graceful shutdown first
    if (this.connection && this.acpSessionId && this.activePrompt) {
      try {
        // Idle discovery sessions have never prompted and need no cancellation.
        await Promise.race([
          this.connection.cancel({ sessionId: this.acpSessionId }),
          new Promise((resolve) => setTimeout(resolve, 2000)), // 2s timeout for graceful shutdown
        ]);
      } catch (error) {
        logger.debug('[AcpBackend] Error during graceful shutdown:', error);
      }
    }

    // Kill the process
    if (this.process) {
      const child = this.process;
      // A signal request is not a confirmed exit. Catalog serialization keeps
      // this slot until the child exits, including after SIGKILL escalation.
      if (child.exitCode == null && child.signalCode == null) await new Promise<void>((resolve, reject) => {
        let killDeadline: ReturnType<typeof setTimeout> | undefined;
        const finish = (error?: Error) => {
          clearTimeout(timeout);
          if (killDeadline) clearTimeout(killDeadline);
          child.removeListener('exit', onExit);
          if (error) reject(error); else resolve();
        };
        const onExit = () => finish();
        const timeout = setTimeout(() => {
          logger.debug('[AcpBackend] Force killing process');
          try {
            child.kill('SIGKILL');
            killDeadline = setTimeout(() => finish(new Error('ACP process did not exit after SIGKILL')), 1000);
          } catch (error) { finish(error as Error); }
        }, 1000);
        child.once('exit', onExit);
        try { child.kill('SIGTERM'); } catch (error) { finish(error as Error); }
      });
      this.process = null;
    }

    // Clear timeouts
    if (this.idleTimeout) {
      clearTimeout(this.idleTimeout);
      this.idleTimeout = null;
    }

    // Clear state
    this.listeners = [];
    this.connection = null;
    this.acpSessionId = null;
    this.activeToolCalls.clear();
    this.toolCallStates.clear();
    this.activeUpdateStepsCalls.clear();
    this.antigravityUpdateSteps.clear();
    this.emittedPlanThisPrompt = false;
    // Clear all tool call timeouts
    for (const timeout of this.toolCallTimeouts.values()) {
      clearTimeout(timeout);
    }
    this.toolCallTimeouts.clear();
    this.toolCallStartTimes.clear();
    this.pendingPermissions.clear();
  }
}
