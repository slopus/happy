import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ApiClient } from '@/api/api';
import type { ApiSessionClient } from '@/api/apiSession';
import type { Metadata, Session as ApiSession } from '@/api/types';
import type { AgentMessage } from '@/agent/core';
import { AcpBackend, type AcpPermissionHandler } from './AcpBackend';
import { DefaultTransport } from '@/agent/transport';
import { AcpSessionManager } from './AcpSessionManager';
import type { SessionEnvelope } from '@slopus/happy-wire';
import { logger } from '@/ui/logger';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { hashObject } from '@/utils/deterministicJson';
import { Credentials, readSettings } from '@/persistence';
import { initialMachineMetadata } from '@/daemon/run';
import { createSessionMetadata, type BackendFlavor } from '@/utils/createSessionMetadata';
import { setupOfflineReconnection } from '@/utils/setupOfflineReconnection';
import { notifyDaemonSessionStarted } from '@/daemon/controlClient';
import { isPromptRefusal } from './promptRefusal';
import { decodeBase64, encodeBase64 } from '@/api/encryption';
import { registerKillSessionHandler } from '@/claude/registerKillSessionHandler';
import { startHappyServer } from '@/claude/utils/startHappyServer';
import { projectPath } from '@/projectPath';
import { BasePermissionHandler, type PermissionResult } from '@/utils/BasePermissionHandler';
import { connectionState } from '@/utils/serverConnectionErrors';
import {
  extractConfigOptionsFromPayload,
  extractCurrentModeIdFromPayload,
  extractModeStateFromPayload,
  extractModelStateFromPayload,
  mergeAcpSessionConfigIntoMetadata,
} from './sessionConfigMetadata';
import type { SessionConfigOption, SessionModeState, SessionModelState } from '@agentclientprotocol/sdk';

const ACP_EVENT_PREVIEW_CHARS = 240;
const ACP_RAW_PREVIEW_CHARS = 2000;
const ACP_COLOR_RESET = '\u001b[0m';
const ACP_LOG_COLORS = {
  muted: '\u001b[90m',
  error: '\u001b[31m',
  incoming: '\u001b[32m',
  outgoing: '\u001b[34m',
  tool: '\u001b[38;5;208m',
} as const;

type AcpLogKind = keyof typeof ACP_LOG_COLORS;
type AcpFormattedLog = {
  kind: AcpLogKind;
  text: string;
};

function shouldUseColoredAcpLogs(): boolean {
  if (process.env.FORCE_COLOR === '0') {
    return false;
  }
  if (process.env.FORCE_COLOR !== undefined) {
    return true;
  }
  return process.stdout.isTTY === true || process.stderr.isTTY === true;
}

function formatAcpTime(date: Date = new Date()): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function colorizeAcpLine(kind: AcpLogKind, line: string): string {
  if (!shouldUseColoredAcpLogs()) {
    return line;
  }
  return `${ACP_LOG_COLORS[kind]}${line}${ACP_COLOR_RESET}`;
}

function logAcp(kind: AcpLogKind, message: string): void {
  const line = `[${formatAcpTime()}] ${message}`;
  console.log(colorizeAcpLine(kind, line));
}

function toSingleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function truncateForConsole(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  return `${text.slice(0, limit)}...`;
}

function formatUnknownForConsole(value: unknown, limit: number): string {
  let serialized = '';
  if (typeof value === 'string') {
    serialized = value;
  } else {
    try {
      serialized = JSON.stringify(value);
    } catch {
      serialized = String(value);
    }
  }
  return truncateForConsole(toSingleLine(serialized), limit);
}

function formatTextForConsole(text: string): string {
  return JSON.stringify(truncateForConsole(toSingleLine(text), ACP_EVENT_PREVIEW_CHARS));
}

function formatOptionalDetail(text: string | null | undefined, limit = ACP_EVENT_PREVIEW_CHARS): string {
  if (!text) {
    return '';
  }
  return ` - ${truncateForConsole(toSingleLine(text), limit)}`;
}

function extractThinkingText(payload: unknown): string {
  if (typeof payload === 'string') {
    return payload;
  }
  if (payload && typeof payload === 'object' && typeof (payload as { text?: unknown }).text === 'string') {
    return (payload as { text: string }).text;
  }
  return '';
}

function formatAcpMessageForFrontend(agentName: string, msg: AgentMessage, detailed: boolean): AcpFormattedLog | null {
  switch (msg.type) {
    case 'status':
      return null;
    case 'model-output': {
      const text = msg.textDelta ?? msg.fullText ?? '';
      return {
        kind: 'outgoing',
        text: `Outgoing message: ${formatTextForConsole(text)}`,
      };
    }
    case 'tool-call':
      return {
        kind: 'tool',
        text: `Tool: ${msg.toolName} started (callId=${msg.callId})`,
      };
    case 'tool-result':
      return {
        kind: 'tool',
        text: `Tool: ${msg.toolName} completed (callId=${msg.callId})`,
      };
    case 'permission-request':
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing permission request from ${agentName}: id=${msg.id} reason=${msg.reason}`,
      };
    case 'permission-response':
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing permission response from ${agentName}: id=${msg.id} approved=${msg.approved}`,
      };
    case 'fs-edit':
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing fs edit from ${agentName}: description=${formatTextForConsole(msg.description)}`,
      };
    case 'terminal-output':
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing terminal output from ${agentName}: text=${formatTextForConsole(msg.data)}`,
      };
    case 'event': {
      if (msg.name === 'thinking') {
        const thinkingText = extractThinkingText(msg.payload);
        return {
          kind: 'muted',
          text: `Thinking: ${formatTextForConsole(thinkingText)}`,
        };
      }
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing event from ${agentName}: name=${msg.name} payload=${formatUnknownForConsole(msg.payload, ACP_EVENT_PREVIEW_CHARS)}`,
      };
    }
    case 'token-count':
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing token count from ${agentName}: data=${formatUnknownForConsole(msg, ACP_EVENT_PREVIEW_CHARS)}`,
      };
    case 'exec-approval-request':
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing exec approval request from ${agentName}: callId=${msg.call_id}`,
      };
    case 'patch-apply-begin':
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing patch apply begin from ${agentName}: callId=${msg.call_id} autoApproved=${msg.auto_approved === true}`,
      };
    case 'patch-apply-end':
      if (!detailed) {
        return null;
      }
      return {
        kind: 'muted',
        text: `Outgoing patch apply end from ${agentName}: callId=${msg.call_id} success=${msg.success}`,
      };
    default:
      return null;
  }
}

/** Tool call start/end envelopes, which `--hide-tool-calls` keeps from the app. */
export function isToolCallEnvelope(envelope: SessionEnvelope): boolean {
  return envelope.ev.t === 'tool-call-start' || envelope.ev.t === 'tool-call-end';
}

function formatEnvelopeForServerLog(agentName: string, envelope: SessionEnvelope): AcpFormattedLog {
  if (envelope.ev.t === 'text') {
    const thinkingPrefix = envelope.ev.thinking ? 'thinking' : 'text';
    return {
      kind: 'incoming',
      text: `Incoming ${thinkingPrefix} prompt for ${agentName}: ${formatUnknownForConsole(envelope.ev.text, ACP_EVENT_PREVIEW_CHARS)}`,
    };
  }
  if (envelope.ev.t === 'tool-call-start') {
    return {
      kind: 'tool',
      text: `Tool start sent to server from ${agentName}: tool=${envelope.ev.name} callId=${envelope.ev.call} args=${formatUnknownForConsole(envelope.ev.args, ACP_EVENT_PREVIEW_CHARS)}`,
    };
  }
  if (envelope.ev.t === 'tool-call-end') {
    return {
      kind: 'tool',
      text: `Tool end sent to server from ${agentName}: callId=${envelope.ev.call}`,
    };
  }
  if (envelope.ev.t === 'turn-start') {
    return {
      kind: 'incoming',
      text: `Incoming turn start for ${agentName}`,
    };
  }
  if (envelope.ev.t === 'turn-end') {
    return {
      kind: 'incoming',
      text: `Incoming turn end for ${agentName}: status=${envelope.ev.status}`,
    };
  }
  return {
    kind: 'incoming',
    text: `Incoming ${envelope.ev.t} for ${agentName}: ${formatUnknownForConsole(envelope.ev, ACP_EVENT_PREVIEW_CHARS)}`,
  };
}

type AcpSwitchMode = {
  permissionMode?: string;
  model?: string | null;
  effort?: string | null;
};

type AcpSelectableOption = {
  code: string;
  value: string;
};

type AcpConfigSelector = {
  configId: string;
  currentCode: string;
  options: AcpSelectableOption[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

function isSelectValue(value: unknown): value is { value: string; name: string } {
  return isRecord(value) && typeof value.value === 'string' && typeof value.name === 'string';
}

function isSelectGroup(value: unknown): value is { options: unknown[] } {
  return isRecord(value) && Array.isArray(value.options);
}

function flattenSelectOptions(options: unknown): AcpSelectableOption[] {
  if (!Array.isArray(options)) {
    return [];
  }

  const flattened: AcpSelectableOption[] = [];

  for (const entry of options) {
    if (isSelectValue(entry)) {
      flattened.push({ code: entry.value, value: entry.name });
      continue;
    }
    if (isSelectGroup(entry)) {
      for (const grouped of entry.options) {
        if (!isSelectValue(grouped)) {
          continue;
        }
        flattened.push({ code: grouped.value, value: grouped.name });
      }
    }
  }

  return flattened;
}

function extractConfigSelector(
  configOptions: SessionConfigOption[],
  category: 'mode' | 'model' | 'thought_level',
): AcpConfigSelector | null {
  const optionMatchesCategory = (option: SessionConfigOption): boolean => {
    if (option.category === category) {
      return true;
    }
    // Some ACP providers omit category; fallback to id/name heuristics.
    const id = normalizeComparable(option.id);
    const name = normalizeComparable(option.name);
    if (category === 'model') {
      return id.includes('model') || name.includes('model');
    }
    if (category === 'thought_level') {
      return ['thought', 'effort', 'reasoning'].some((word) => id.includes(word) || name.includes(word));
    }
    return id.includes('mode') || id.includes('permission') || name.includes('mode') || name.includes('permission');
  };

  for (const option of configOptions) {
    if (option.type !== 'select' || !optionMatchesCategory(option)) {
      continue;
    }
    return {
      configId: option.id,
      currentCode: option.currentValue,
      options: flattenSelectOptions(option.options),
    };
  }
  return null;
}

function normalizeComparable(value: string): string {
  return value.trim().toLowerCase();
}

export function resolveRequestedCode(options: AcpSelectableOption[], requested: string): string | null {
  for (const option of options) {
    if (option.code === requested || option.value === requested) {
      return option.code;
    }
  }

  const normalizedRequested = normalizeComparable(requested);
  for (const option of options) {
    if (normalizeComparable(option.code) === normalizedRequested || normalizeComparable(option.value) === normalizedRequested) {
      return option.code;
    }
  }

  // The app labels agy models with their effort ("Gemini 4 Neon (Medium)"); the
  // effort comes separately, so match the name without it. Exact names with a
  // parenthesis of their own ("Orchestrator (Carbon)") matched above.
  const withoutEffort = /^(.*\S)\s+\((?:low|medium|high|extra|xhigh|max|minimal|none)\)$/i.exec(requested.trim());
  if (withoutEffort) {
    return resolveRequestedCode(options, withoutEffort[1]);
  }

  return null;
}

function resolveRequestedLegacyModeCode(modes: SessionModeState, requested: string): string | null {
  for (const mode of modes.availableModes) {
    if (mode.id === requested || mode.name === requested) {
      return mode.id;
    }
  }

  const normalizedRequested = normalizeComparable(requested);
  for (const mode of modes.availableModes) {
    if (normalizeComparable(mode.id) === normalizedRequested || normalizeComparable(mode.name) === normalizedRequested) {
      return mode.id;
    }
  }

  return null;
}

function resolveRequestedLegacyModelCode(models: SessionModelState, requested: string): string | null {
  for (const model of models.availableModels) {
    if (model.modelId === requested || model.name === requested) {
      return model.modelId;
    }
  }

  const normalizedRequested = normalizeComparable(requested);
  for (const model of models.availableModels) {
    if (normalizeComparable(model.modelId) === normalizedRequested || normalizeComparable(model.name) === normalizedRequested) {
      return model.modelId;
    }
  }

  return null;
}

/**
 * Happy permission modes the generic ACP handler approves on its own. ACP agents
 * may have no mode of their own for them (agy offers only default, accept-edits
 * and plan), so the session's request reaches the agent as an unknown mode and
 * every tool call would still ask.
 */
export const ACP_AUTO_APPROVE_MODES: ReadonlySet<string> = new Set(['yolo', 'bypassPermissions']);

export class GenericAcpPermissionHandler extends BasePermissionHandler implements AcpPermissionHandler {
  private readonly logPrefix: string;

  /** `getPermissionMode` is read per request, so a mode change applies to the next tool call. */
  constructor(
    session: ApiSessionClient,
    agentName: string,
    private readonly getPermissionMode: () => string | undefined = () => undefined,
  ) {
    super(session);
    this.logPrefix = `[${agentName}]`;
  }

  protected getLogPrefix(): string {
    return this.logPrefix;
  }

  async handleToolCall(toolCallId: string, toolName: string, input: unknown): Promise<PermissionResult> {
    const mode = this.getPermissionMode();
    if (mode && ACP_AUTO_APPROVE_MODES.has(mode)) {
      // Not recorded in agent state: the app draws every completed request as a
      // "Ran ... Yes" permission box, and the map grows by one per tool call.
      logger.debug(`${this.logPrefix} Auto-approving tool ${toolName} (${toolCallId}) in ${mode} mode`);
      return { decision: 'approved' };
    }
    return new Promise<PermissionResult>((resolve, reject) => {
      this.pendingRequests.set(toolCallId, {
        resolve,
        reject,
        toolName,
        input,
      });
      this.addPendingRequestToState(toolCallId, toolName, input);
      logger.debug(`${this.logPrefix} Permission request sent for tool: ${toolName} (${toolCallId})`);
    });
  }
}

type PendingTurn = {
  resolve: () => void;
  reject: (err: Error) => void;
};

/** The resume-in-place session the daemon hands a resumed child (HAPPY_RECONNECT_*). */
function readReconnectEnvironment(env: NodeJS.ProcessEnv = process.env): Omit<ApiSession, 'metadata' | 'agentState'> | null {
  const id = env.HAPPY_RECONNECT_SESSION_ID;
  const key = env.HAPPY_RECONNECT_ENCRYPTION_KEY;
  const variant = env.HAPPY_RECONNECT_ENCRYPTION_VARIANT as 'legacy' | 'dataKey' | undefined;
  if (!id || !key || !variant) {
    return null;
  }
  return {
    id,
    seq: parseInt(env.HAPPY_RECONNECT_SEQ || '0', 10),
    encryptionKey: decodeBase64(key),
    encryptionVariant: variant,
    metadataVersion: parseInt(env.HAPPY_RECONNECT_METADATA_VERSION || '0', 10),
    agentStateVersion: parseInt(env.HAPPY_RECONNECT_AGENT_STATE_VERSION || '0', 10),
  };
}

function resolveSessionFlavor(agentName: string): 'gemini' | 'opencode' | 'acp' {
  if (agentName === 'gemini') {
    return 'gemini';
  }
  if (agentName === 'opencode') {
    return 'opencode';
  }
  return 'acp';
}

export async function runAcp(opts: {
  credentials: Credentials;
  agentName: string;
  command: string;
  args: string[];
  startedBy?: 'daemon' | 'terminal';
  verbose?: boolean;
  /** The agent's session id to resume (`happy acp --resume <id>`). */
  resumeSessionId?: string;
  /** Don't send tool calls to the app (`happy acp --hide-tool-calls`). */
  hideToolCalls?: boolean;
  /** Session flavor; defaults by agent name (gemini, opencode, else acp). */
  flavor?: BackendFlavor;
  /** Model, effort and permission mode for the first turn (daemon spawn args). */
  initialModel?: string;
  initialEffort?: string;
  initialPermissionMode?: string;
  /**
   * A message that arrives mid-turn cancels that turn (ACP session/cancel) and
   * goes next, instead of waiting for the turn to end. The session stays up.
   */
  interruptOnMessage?: boolean;
  /**
   * Send a message that arrives mid-turn as a new prompt at once, without
   * cancelling. agy takes it as steering: the running prompt resolves and the
   * new one carries on with the work in progress (tool calls and subagents keep
   * running). The turn ends when the latest prompt resolves. Wins over
   * interruptOnMessage.
   */
  steerOnMessage?: boolean;
  /**
   * Waits between retries of a steering prompt the agent refused (agy refuses
   * one while the running prompt waits on a permission answer, which in
   * bypass mode clears within milliseconds). Once they run out the message
   * waits for the turn to end.
   */
  steerRetryDelaysMs?: readonly number[];
}): Promise<void> {
  const verbose = opts.verbose === true;
  const sessionTag = randomUUID();
  connectionState.setBackend(opts.agentName);

  const api = await ApiClient.create(opts.credentials);
  const settings = await readSettings();
  if (!settings?.machineId) {
    throw new Error('No machine ID found in settings');
  }

  await api.getOrCreateMachine({
    machineId: settings.machineId,
    metadata: initialMachineMetadata,
  });

  const { state, metadata } = createSessionMetadata({
    flavor: opts.flavor ?? resolveSessionFlavor(opts.agentName),
    machineId: settings.machineId,
    startedBy: opts.startedBy,
    sandbox: settings.sandboxConfig,
  });

  // Set by the daemon to resume in place: reattach to the existing Happy
  // session (same chat in the app) instead of creating a new one.
  const reconnect = readReconnectEnvironment();
  let response: ApiSession | null;
  if (reconnect) {
    logger.debug(`[${opts.agentName}] Reconnecting to existing session ${reconnect.id}`);
    response = { ...reconnect, metadata, agentState: state };
  } else {
    response = await api.getOrCreateSession({ tag: sessionTag, metadata, state });
  }
  if (response) {
    logAcp('muted', `Happy Session ID: ${response.id}`);
  }

  let session: ApiSessionClient;
  let permissionHandler: GenericAcpPermissionHandler;
  const { session: initialSession, reconnectionHandle } = setupOfflineReconnection({
    api,
    sessionTag,
    metadata,
    state,
    response,
    onSessionSwap: (newSession) => {
      session = newSession;
      if (permissionHandler) {
        permissionHandler.updateSession(newSession);
      }
    },
  });
  session = initialSession;

  // On reconnect, un-archive the session and don't replay its old messages.
  if (reconnect) {
    session.suppressNextArchiveSignal();
    session.skipExistingMessages();
    session.updateMetadata((meta) => ({
      ...meta,
      lifecycleState: 'running',
      archivedBy: undefined,
    }));
  }

  if (response) {
    try {
      await notifyDaemonSessionStarted(response.id, metadata, {
        encryptionKey: encodeBase64(response.encryptionKey),
        encryptionVariant: response.encryptionVariant,
        seq: response.seq,
        metadataVersion: response.metadataVersion,
        agentStateVersion: response.agentStateVersion,
      });
    } catch (error) {
      logger.debug('[acp] Failed to report session to daemon:', error);
    }
  }

  let currentPermissionMode: string | undefined = opts.initialPermissionMode;
  permissionHandler = new GenericAcpPermissionHandler(session, opts.agentName, () => currentPermissionMode);
  // Drop any permission requests left in agent state from a previous CLI
  // process that died while a tool prompt was open — see the matching
  // call in claudeRemoteLauncher for the full rationale.
  permissionHandler.reset('Previous CLI process exited before responding');
  const sessionManager = new AcpSessionManager();
  const messageQueue = new MessageQueue2<AcpSwitchMode>((mode) => hashObject(mode));
  let currentModel: string | null | undefined = opts.initialModel;
  let currentEffort: string | null | undefined = opts.initialEffort;
  let modeSelector: AcpConfigSelector | null = null;
  let modelSelector: AcpConfigSelector | null = null;
  let thoughtLevelSelector: AcpConfigSelector | null = null;
  /** True from sending a prompt until the agent answers it: the ACP turn. */
  let promptInFlight = false;
  // Each prompt sent gets a number. The one carrying the turn (the latest
  // sent, unless the agent refused it) ends the turn when it resolves; an
  // earlier one resolves early when a steering prompt replaces it.
  let promptGeneration = 0;
  let turnCarrier = 0;
  const openPrompts = new Set<number>();
  let legacyModes: SessionModeState | null = null;
  let legacyModels: SessionModelState | null = null;
  let sawSlashCommands = false;
  let sawModes = false;
  let sawModels = false;

  const happyServer = await startHappyServer(session);
  const mcpServers = {
    happy: {
      command: join(projectPath(), 'bin', 'happy-mcp.mjs'),
      args: ['--url', happyServer.url],
    },
  };

  const backend = new AcpBackend({
    agentName: opts.agentName,
    cwd: process.cwd(),
    command: opts.command,
    args: opts.args,
    mcpServers,
    permissionHandler,
    transportHandler: new DefaultTransport(opts.agentName),
    verbose,
    resumeSessionId: opts.resumeSessionId,
  });

  let thinking = false;
  let acpSessionId: string | null = null;
  let shouldExit = false;
  let abortController = new AbortController();
  let pendingTurn: PendingTurn | null = null;
  let errorReportedForCurrentTurn = false;

  const clearPendingTurn = (error?: Error) => {
    if (!pendingTurn) {
      return;
    }
    const current = pendingTurn;
    pendingTurn = null;
    if (error) {
      current.reject(error);
      return;
    }
    current.resolve();
  };

  // A turn ends when the agent answers session/prompt (ACP's end of turn), not
  // on an idle status: agents go idle between tool calls, and a turn that runs
  // subagents or a long build can last hours. Kill and backend errors still
  // end it early through clearPendingTurn.
  const waitForTurnEnd = () => new Promise<void>((resolve, reject) => {
    pendingTurn = { resolve, reject };
  });

  // Send a prompt; when it resolves, end the turn unless a later prompt
  // (steering) has taken it over. With onRefused, a prompt the agent refuses
  // (isPromptRefusal) leaves the turn to the prompt still running and goes to
  // onRefused instead of failing the turn.
  const startPrompt = (sessionId: string, text: string, onRefused?: (refusal: Error) => void) => {
    const generation = ++promptGeneration;
    turnCarrier = generation;
    openPrompts.add(generation);
    backend.sendPrompt(sessionId, text, { quietRefusal: onRefused !== undefined }).then(
      () => {
        openPrompts.delete(generation);
        if (generation === turnCarrier) {
          clearPendingTurn();
        } else {
          logger.debug(`[${opts.agentName}] Prompt ${generation} resolved; prompt ${turnCarrier} carries the turn on`);
        }
      },
      (error) => {
        openPrompts.delete(generation);
        const failure = error instanceof Error ? error : new Error(String(error));
        if (onRefused && isPromptRefusal(error)) {
          if (generation === turnCarrier) {
            // The latest prompt still open carries the turn; none left means
            // the turn finished while this one was being refused.
            const stillOpen = Math.max(0, ...openPrompts);
            if (stillOpen > 0) {
              turnCarrier = stillOpen;
            } else {
              clearPendingTurn();
            }
          }
          onRefused(failure);
          return;
        }
        if (generation === turnCarrier) {
          clearPendingTurn(failure);
        } else {
          logger.debug(`[${opts.agentName}] Superseded prompt ${generation} failed:`, failure);
        }
      },
    );
  };

  const queueUserMessage = (text: string) => {
    messageQueue.push(text, {
      permissionMode: currentPermissionMode,
      model: currentModel,
      effort: currentEffort,
    });
  };

  // A mid-turn message as steering. agy refuses it while the running prompt
  // waits on a permission or question answer: retry a few times, then let it
  // wait for the turn to end.
  const steerRetryDelaysMs = opts.steerRetryDelaysMs ?? [250, 1_000, 3_000];
  const steer = (sessionId: string, text: string, attempt: number) => {
    startPrompt(sessionId, text, (refusal) => {
      if (shouldExit) {
        return;
      }
      const delayMs = steerRetryDelaysMs[attempt];
      if (delayMs === undefined) {
        logger.debug(`[${opts.agentName}] Steering prompt refused ${attempt + 1} times (${refusal.message}); it goes when the turn ends`);
        session.sendSessionEvent({
          type: 'message',
          message: `${opts.agentName} can't take your message mid-turn right now (${refusal.message}). It will be sent when this turn ends.`,
        });
        queueUserMessage(text);
        return;
      }
      logger.debug(`[${opts.agentName}] Steering prompt refused (${refusal.message}); retrying in ${delayMs} ms`);
      setTimeout(() => {
        if (shouldExit) {
          return;
        }
        if (promptInFlight && acpSessionId) {
          steer(acpSessionId, text, attempt + 1);
        } else {
          queueUserMessage(text);
        }
      }, delayMs);
    });
  };

  const setThinking = (next: boolean) => {
    if (thinking !== next) {
      thinking = next;
      session.keepAlive(thinking, 'remote');
    }
  };

  // agy's pickers in the app key models by display name ("Gemini 4 Carbon": its
  // effort levels and the model meta it sends), so publish names as codes.
  // Requests by name still resolve to the agent's own ids (resolveRequestedCode).
  const withAgentModelCodes = (metadata: Metadata): Metadata => {
    if (opts.flavor !== 'agy' || !metadata.models) {
      return metadata;
    }
    const current = metadata.models.find((model) => model.code === metadata.currentModelCode);
    return {
      ...metadata,
      models: metadata.models.map((model) => ({ ...model, code: model.value })),
      ...(current ? { currentModelCode: current.value } : {}),
    };
  };

  // AcpBackend.cancel reports status 'stopped' ("Cancelled by user"), which
  // otherwise reads as the agent going away and ends the whole session: a stop
  // (abort) or an interrupt must only end the turn.
  let cancellingTurn = false;
  const cancelTurn = async () => {
    if (!acpSessionId) {
      return;
    }
    cancellingTurn = true;
    try {
      await backend.cancel(acpSessionId);
    } finally {
      cancellingTurn = false;
    }
  };

  const stopRunnerFromBackendStatus = (status: 'error' | 'stopped', detail?: string) => {
    const reason = detail
      ? `${opts.agentName} backend ${status}: ${detail}`
      : `${opts.agentName} backend ${status}`;
    logger.debug(`[${opts.agentName}] ${reason}; stopping ACP runner`);
    shouldExit = true;
    messageQueue.close();
    clearPendingTurn(new Error(reason));
  };

  const sendEnvelopes = (envelopes: SessionEnvelope[]) => {
    for (const envelope of envelopes) {
      if (opts.hideToolCalls && isToolCallEnvelope(envelope)) {
        continue;
      }
      if (verbose) {
        const formatted = formatEnvelopeForServerLog(opts.agentName, envelope);
        logAcp('muted', formatted.text);
      }
      session.sendSessionProtocolMessage(envelope);
      if (verbose) {
        logAcp('muted', `Incoming raw envelope for ${opts.agentName}: ${formatUnknownForConsole(envelope, ACP_RAW_PREVIEW_CHARS)}`);
      }
    }
  };

  const switchPermissionModeIfRequested = async (requestedMode: string): Promise<void> => {
    if (!requestedMode) {
      return;
    }

    if (modeSelector) {
      const resolved = resolveRequestedCode(modeSelector.options, requestedMode);
      if (!resolved) {
        logger.debug(`[${opts.agentName}] Ignoring unknown ACP permission mode request: ${requestedMode}`);
        return;
      }
      if (resolved === modeSelector.currentCode) {
        return;
      }
      const switched = await backend.setSessionConfigOption(modeSelector.configId, resolved);
      if (switched) {
        modeSelector.currentCode = resolved;
        return;
      }
    }

    if (!legacyModes) {
      return;
    }

    const resolvedLegacyMode = resolveRequestedLegacyModeCode(legacyModes, requestedMode);
    if (!resolvedLegacyMode) {
      logger.debug(`[${opts.agentName}] Ignoring unknown ACP legacy mode request: ${requestedMode}`);
      return;
    }
    if (resolvedLegacyMode === legacyModes.currentModeId) {
      return;
    }

    const switched = await backend.setSessionMode(resolvedLegacyMode);
    if (switched) {
      legacyModes = {
        ...legacyModes,
        currentModeId: resolvedLegacyMode,
      };
    }
  };

  const switchModelIfRequested = async (requestedModel: string): Promise<void> => {
    if (!requestedModel) {
      return;
    }

    if (modelSelector) {
      const resolved = resolveRequestedCode(modelSelector.options, requestedModel);
      if (!resolved) {
        logger.debug(`[${opts.agentName}] Ignoring unknown ACP model request: ${requestedModel}`);
        return;
      }
      if (resolved === modelSelector.currentCode) {
        return;
      }
      const switched = await backend.setSessionConfigOption(modelSelector.configId, resolved);
      if (switched) {
        modelSelector.currentCode = resolved;
        return;
      }
    }

    if (!legacyModels) {
      return;
    }

    const resolvedLegacyModel = resolveRequestedLegacyModelCode(legacyModels, requestedModel);
    if (!resolvedLegacyModel) {
      logger.debug(`[${opts.agentName}] Ignoring unknown ACP legacy model request: ${requestedModel}`);
      return;
    }
    if (resolvedLegacyModel === legacyModels.currentModelId) {
      return;
    }

    const switched = await backend.setSessionModel(resolvedLegacyModel);
    if (switched) {
      legacyModels = {
        ...legacyModels,
        currentModelId: resolvedLegacyModel,
      };
    }
  };

  const switchEffortIfRequested = async (requestedEffort: string): Promise<void> => {
    if (!requestedEffort || !thoughtLevelSelector) {
      return;
    }
    const resolved = resolveRequestedCode(thoughtLevelSelector.options, requestedEffort);
    if (!resolved) {
      logger.debug(`[${opts.agentName}] Ignoring unknown ACP thought level request: ${requestedEffort}`);
      return;
    }
    if (resolved === thoughtLevelSelector.currentCode) {
      return;
    }
    const switched = await backend.setSessionConfigOption(thoughtLevelSelector.configId, resolved);
    if (switched) {
      thoughtLevelSelector.currentCode = resolved;
    }
  };

  const onBackendMessage = (msg: AgentMessage) => {
    if (verbose) {
      logAcp('muted', `Outgoing raw backend message from ${opts.agentName}: ${formatUnknownForConsole(msg, ACP_RAW_PREVIEW_CHARS)}`);
    }

    if (msg.type === 'event' && msg.name === 'available_commands') {
      const commands = msg.payload as { name: string; description?: string }[];
      const commandNames = commands.map((c) => c.name);
      sawSlashCommands = commands.length > 0;
      if (verbose) {
        logAcp('muted', `Outgoing slash commands from ${opts.agentName} (${commands.length}):`);
        for (const command of commands) {
          logAcp('muted', `  /${command.name}${formatOptionalDetail(command.description, 160)}`);
        }
      }
      session.updateMetadata((currentMetadata) => ({
        ...currentMetadata,
        slashCommands: commandNames,
      }));
    }

    if (msg.type === 'event' && msg.name === 'config_options_update') {
      const configOptions = extractConfigOptionsFromPayload(msg.payload);
      if (configOptions) {
        if (verbose) {
          logAcp('muted', `Outgoing config options from ${opts.agentName} (${configOptions.length}):`);
          for (const option of configOptions) {
            if (option.type === 'select') {
              const optionValues = flattenSelectOptions(option.options);
              logAcp('muted', `  config=${option.id} category=${option.category ?? 'unknown'} current=${option.currentValue} options=${optionValues.length}`);
            } else {
              logAcp('muted', `  config=${option.id} type=${option.type} category=${option.category ?? 'unknown'}`);
            }
          }
        }

        modeSelector = extractConfigSelector(configOptions, 'mode');
        modelSelector = extractConfigSelector(configOptions, 'model');
        thoughtLevelSelector = extractConfigSelector(configOptions, 'thought_level');
        if (verbose) {
          if (modeSelector) {
            sawModes = true;
            logAcp('muted', `Outgoing mode options from ${opts.agentName} (${modeSelector.options.length}), current=${modeSelector.currentCode}:`);
            for (const option of modeSelector.options) {
              logAcp('muted', `  mode=${option.code} label=${option.value}`);
            }
          } else {
            logAcp('muted', `Outgoing mode options from ${opts.agentName}: not reported in config options`);
          }
          if (modelSelector) {
            sawModels = true;
            logAcp('muted', `Outgoing model options from ${opts.agentName} (${modelSelector.options.length}), current=${modelSelector.currentCode}:`);
            for (const option of modelSelector.options) {
              logAcp('muted', `  model=${option.code} label=${option.value}`);
            }
          } else {
            logAcp('muted', `Outgoing model options from ${opts.agentName}: not reported in config options`);
          }
        }
        session.updateMetadata((currentMetadata) =>
          withAgentModelCodes(mergeAcpSessionConfigIntoMetadata(currentMetadata, { configOptions })),
        );
      }
    }

    if (msg.type === 'event' && msg.name === 'modes_update') {
      const modes = extractModeStateFromPayload(msg.payload);
      if (modes) {
        legacyModes = modes;
        sawModes = true;
        if (verbose) {
          logAcp('muted', `Outgoing modes from ${opts.agentName} (${modes.availableModes.length}), current=${modes.currentModeId}:`);
          for (const mode of modes.availableModes) {
            logAcp('muted', `  mode=${mode.id} name=${mode.name}${formatOptionalDetail(mode.description, 160)}`);
          }
        }
        session.updateMetadata((currentMetadata) =>
          withAgentModelCodes(mergeAcpSessionConfigIntoMetadata(currentMetadata, { modes })),
        );
      }
    }

    if (msg.type === 'event' && msg.name === 'models_update') {
      const models = extractModelStateFromPayload(msg.payload);
      if (models) {
        legacyModels = models;
        sawModels = true;
        if (verbose) {
          logAcp('muted', `Outgoing models from ${opts.agentName} (${models.availableModels.length}), current=${models.currentModelId}:`);
          for (const model of models.availableModels) {
            logAcp('muted', `  model=${model.modelId} name=${model.name}`);
          }
        }
        session.updateMetadata((currentMetadata) =>
          withAgentModelCodes(mergeAcpSessionConfigIntoMetadata(currentMetadata, { models })),
        );
      }
    }

    if (msg.type === 'event' && msg.name === 'current_mode_update') {
      const currentModeId = extractCurrentModeIdFromPayload(msg.payload);
      if (currentModeId) {
        if (modeSelector) {
          modeSelector = {
            ...modeSelector,
            currentCode: currentModeId,
          };
        }
        if (legacyModes) {
          legacyModes = {
            ...legacyModes,
            currentModeId,
          };
        }
        session.updateMetadata((currentMetadata) =>
          withAgentModelCodes(mergeAcpSessionConfigIntoMetadata(currentMetadata, { currentModeId })),
        );
      }
    }

    if (msg.type === 'status') {
      const suffix = msg.detail ? `: ${msg.detail}` : '';
      const statusLine = `Status: ${msg.status}${suffix}`;
      logAcp('muted', statusLine);
      // Idle between tool calls is not the end of the turn: keep "thinking" on
      // while the prompt is open (see waitForTurnEnd).
      setThinking(promptInFlight || msg.status === 'running');
      if (msg.status === 'stopped' && cancellingTurn && !shouldExit) {
        logger.debug(`[${opts.agentName}] Turn cancelled; the session stays up`);
      } else if (msg.status === 'error' || msg.status === 'stopped') {
        stopRunnerFromBackendStatus(msg.status, msg.detail);
      }
    }

    const frontendMessage = formatAcpMessageForFrontend(opts.agentName, msg, verbose);
    if (frontendMessage) {
      logAcp(frontendMessage.kind, frontendMessage.text);
    }

    const envelopes = sessionManager.mapMessage(msg);
    sendEnvelopes(envelopes);
    if (msg.type === 'status' && msg.status === 'error' && envelopes.length === 0) {
      session.sendSessionEvent({
        type: 'message',
        message: `${opts.agentName} error: ${msg.detail?.trim() || 'The agent stopped because of an unknown error.'}`,
      });
    }
    if (msg.type === 'status' && msg.status === 'error') {
      errorReportedForCurrentTurn = true;
    }
  };

  backend.onMessage(onBackendMessage);

  session.onUserMessage((message) => {
    if (!message.content.text) {
      return;
    }

    if (typeof message.meta?.permissionMode === 'string') {
      currentPermissionMode = message.meta.permissionMode;
      logger.debug(`[${opts.agentName}] Requested ACP permission mode: ${currentPermissionMode}`);
    }

    if (message.meta && Object.prototype.hasOwnProperty.call(message.meta, 'model')) {
      currentModel = message.meta.model ?? null;
      logger.debug(`[${opts.agentName}] Requested ACP model: ${currentModel ?? 'null'}`);
    }

    if (message.meta && Object.prototype.hasOwnProperty.call(message.meta, 'effort')) {
      currentEffort = message.meta.effort ?? null;
      logger.debug(`[${opts.agentName}] Requested ACP thought level: ${currentEffort ?? 'null'}`);
    }

    if (opts.steerOnMessage && promptInFlight && acpSessionId) {
      logger.debug(`[${opts.agentName}] Message arrived mid-turn; sending it now as steering`);
      logAcp('incoming', `Incoming steering prompt: ${formatUnknownForConsole(message.content.text, ACP_EVENT_PREVIEW_CHARS)}`);
      steer(acpSessionId, message.content.text, 0);
      return;
    }

    queueUserMessage(message.content.text);

    if (opts.interruptOnMessage && promptInFlight && acpSessionId) {
      logger.debug(`[${opts.agentName}] Message arrived mid-turn; cancelling the turn so it goes next`);
      permissionHandler.abortAll();
      cancelTurn().catch((error) => {
        logger.debug(`[${opts.agentName}] Cancel for interrupt failed:`, error);
      });
    }
  });
  session.keepAlive(thinking, 'remote');

  const keepAliveInterval = setInterval(() => {
    session.keepAlive(thinking, 'remote');
  }, 2000);

  async function handleAbort() {
    try {
      await cancelTurn();
      permissionHandler.reset();
      abortController.abort();
    } catch (error) {
      logger.debug(`[${opts.agentName}] Abort failed:`, error);
    } finally {
      abortController = new AbortController();
    }
  }

  session.rpcHandlerManager.registerHandler('abort', handleAbort);
  registerKillSessionHandler(session.rpcHandlerManager, async () => {
    shouldExit = true;
    messageQueue.close();
    clearPendingTurn(new Error('Session terminated'));
    await handleAbort();
  });

  try {
    const started = await backend.startSession();
    acpSessionId = started.sessionId;
    const agentSessionId = backend.agentSessionId;
    if (agentSessionId) {
      logAcp('incoming', `${opts.agentName} session ${agentSessionId}${opts.resumeSessionId ? ' (resumed)' : ''}; resume it with: happy acp --resume ${agentSessionId} ...`);
      // What the daemon's resume (the app's resume button) reattaches to.
      session.updateMetadata((currentMetadata) => ({ ...currentMetadata, acpSessionId: agentSessionId }));
    }
    if (verbose) {
      if (!sawSlashCommands) {
        logAcp('muted', `Outgoing slash commands from ${opts.agentName}: not reported yet`);
      }
      if (!sawModes) {
        logAcp('muted', `Outgoing modes from ${opts.agentName}: not reported yet`);
      }
      if (!sawModels) {
        logAcp('muted', `Outgoing models from ${opts.agentName}: not reported yet`);
      }
    }

    while (!shouldExit) {
      const waitSignal = abortController.signal;
      const batch = await messageQueue.waitForMessagesAndGetAsString(waitSignal);
      if (!batch) {
        if (shouldExit) {
          break;
        }
        if (waitSignal.aborted) {
          continue;
        }
        break;
      }

      if (!acpSessionId) {
        throw new Error('ACP session is not started');
      }

      logAcp('incoming', `Incoming prompt: ${formatUnknownForConsole(batch.message, ACP_EVENT_PREVIEW_CHARS)}`);
      errorReportedForCurrentTurn = false;
      sendEnvelopes(sessionManager.startTurn());
      const turnEnded = waitForTurnEnd();
      try {
        if (typeof batch.mode.permissionMode === 'string' && batch.mode.permissionMode.length > 0) {
          await switchPermissionModeIfRequested(batch.mode.permissionMode);
        }
        if (typeof batch.mode.model === 'string' && batch.mode.model.length > 0) {
          await switchModelIfRequested(batch.mode.model);
        }
        if (typeof batch.mode.effort === 'string' && batch.mode.effort.length > 0) {
          await switchEffortIfRequested(batch.mode.effort);
        }
        promptInFlight = true;
        setThinking(true);
        startPrompt(acpSessionId, batch.message);
        try {
          await turnEnded;
        } finally {
          promptInFlight = false;
          setThinking(false);
        }
        sendEnvelopes(sessionManager.endTurn('completed'));
        session.sendSessionEvent({ type: 'ready' });
        if (verbose) {
          logAcp('muted', `Outgoing prompt completion from ${opts.agentName}`);
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if (!errorReportedForCurrentTurn) {
          session.sendSessionEvent({
            type: 'message',
            message: `${opts.agentName} error: ${detail}`,
          });
          errorReportedForCurrentTurn = true;
        }
        sendEnvelopes(sessionManager.endTurn('failed'));
        session.sendSessionEvent({ type: 'ready' });
        logAcp('error', `Prompt error from ${opts.agentName}: ${detail}`);
        clearPendingTurn(error instanceof Error ? error : new Error(String(error)));
        await turnEnded.catch(() => {});
        throw error;
      }
    }
  } finally {
    clearInterval(keepAliveInterval);
    reconnectionHandle?.cancel();
    clearPendingTurn(new Error('ACP runner shutting down'));

    try {
      permissionHandler.reset();
    } catch (error) {
      logger.debug(`[${opts.agentName}] Failed to reset permission handler:`, error);
    }

    backend.offMessage?.(onBackendMessage);
    await backend.dispose();

    try {
      happyServer.stop();
    } catch (error) {
      logger.debug(`[${opts.agentName}] Failed to stop Happy MCP server:`, error);
    }

    try {
      session.updateMetadata((currentMetadata) => ({
        ...currentMetadata,
        lifecycleState: 'archived',
        lifecycleStateSince: Date.now(),
        archivedBy: 'cli',
        archiveReason: 'Session ended',
      }));
      session.sendSessionDeath();
      await session.flush();
      await session.close();
    } catch (error) {
      logger.debug(`[${opts.agentName}] Session close failed:`, error);
    }
  }
}
