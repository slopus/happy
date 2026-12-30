import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolveExecutable } from '@/environment/processRunner';
import { dirname, isAbsolute, join, parse, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiClient } from '@/api/api';
import type { ApiSessionClient } from '@/api/apiSession';
import { createSessionArchivedBinder } from '@/api/sessionArchivedHandler';
import type { AgentMessage } from '@/agent/core';
import { AcpBackend, ACP_HAPPY_DELEGATION_TOOLS, ACP_HAPPY_SESSION_TOOLS, normalizeAcpPermissionResult, type AcpPermissionHandler, type AcpPermissionToolIdentity } from './AcpBackend';
import { DefaultTransport } from '@/agent/transport';
import { AcpSessionManager } from './AcpSessionManager';
import type { SessionEnvelope } from '@slopus/happy-wire';
import { logger } from '@/ui/logger';
import { MessageQueue2, createSerializedTaskRunner, isMediaAttachment, type ImageAttachment } from '@/utils/MessageQueue2';
import { AcpImagePromptError } from './imagePromptError';
import { detectCodexImage } from '@/codex/codexImageInput';
import { hashObject } from '@/utils/deterministicJson';
import { Credentials, readSettings } from '@/persistence';
import { initialMachineMetadata } from '@/daemon/machineMetadata';
import { createSessionMetadata } from '@/utils/createSessionMetadata';
import { setupOfflineReconnection } from '@/utils/setupOfflineReconnection';
import {
  getWorkerInstanceId,
  notifyDaemonSessionStarted,
  notifyDaemonSessionTurnCompleted,
  notifyDaemonSessionTurnFailed,
} from '@/daemon/controlClient';
import {
  SCHEDULED_EPHEMERAL_RUN_ENV,
  SCHEDULED_PERMISSION_ENV,
  assertScheduledRuntimeSupported,
  consumeScheduledInitialTitle,
  scheduledLaunchPermission,
} from '@/daemon/scheduledTasks/permissions';
import { scheduledTaskControlProof } from '@/daemon/scheduledTasks/mcpControlHandler';
import { classifyAutoResumeError } from '@slopus/happy-wire';
import { encodeBase64 } from '@/api/encryption';
import { registerKillSessionHandler } from '@/claude/registerKillSessionHandler';
import { startHappyServer } from '@/claude/utils/startHappyServer';
import { selectCode, SelectionError, selectionError, takeIndependentSelection, type SelectionReceipt } from '@/daemon/independentSelection';
import { delegationLaunchContext } from '@/daemon/delegationLaunchContext';
import { createDelegationRetireHandler, finishDelegationRetirement } from '@/daemon/delegation/journal';
import { createDelegationPromptLifecycle } from '@/delegation/delegationPrompt';
import { consumeStewardBotLaunchBinding, consumeStewardBotLaunchScope, createStewardBotPromptLifecycle } from '@/daemon/stewardBotContext';
import { cleanupBotSkillIsolationDir, consumeBotSkillIsolationConfig } from '@/daemon/steward/botSkillIsolation';
import { createGlobalPlaybookPromptLifecycle } from '@/daemon/globalPlaybook';
import { createConversationPreparation } from '@/continuation/conversationPreparation';
import type { RoleSaveObserver } from '@/delegation/roleSaveReceipt';
import { createAcpSteerHandler, type AcpSteerRequest, type AcpSteerResponse } from './acpSteerRpc';
import { createTurnWatchdog } from './turnWatchdog';
import { projectPath } from '@/projectPath';
import { BasePermissionHandler, type PendingRequest, type PermissionResponse, type PermissionResult } from '@/utils/BasePermissionHandler';
import { connectionState } from '@/utils/serverConnectionErrors';
import type { AgentState, FileEventMessage, Metadata } from '@/api/types';
import type { WorkerSessionStartupLifecycle } from '@/api/sessionStartupTrace';
import {
  extractConfigOptionsFromPayload,
  extractCurrentModeIdFromPayload,
  extractModeStateFromPayload,
  extractModelStateFromPayload,
  mergeAcpSessionConfigIntoMetadata,
  mergeAntigravityLegacyEfforts,
} from './sessionConfigMetadata';
import type { SessionConfigOption, SessionModeState, SessionModelState } from '@agentclientprotocol/sdk';
import { registerSessionTitleWorker } from '@/title/sessionTitleWorker';
import { assertAntigravityBinding, sameAntigravityArchive, takeAntigravityReconnect } from '@/resume/antigravityResume';

const MODEL_CATALOG_TIMEOUT_MS = 5 * 60 * 1000;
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
  attachmentError?: string;
  imageBatchId?: string;
  effort?: string | null;
  permissionMode?: string;
  model?: string | null;
  appendSystemPrompt?: string;
  scheduledRun?: boolean;
  scheduledReadOnly?: boolean;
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

type AcpRootTurn = {
  localIds: string[];
  turnId?: string;
  cancelled: boolean;
  promptStarted: boolean;
  cancellation?: Promise<void>;
  watchdog?: ReturnType<typeof createTurnWatchdog>;
  stalled?: boolean;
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
    if (category === 'thought_level') return false;
    // Some ACP providers omit category; fallback to id/name heuristics.
    const id = normalizeComparable(option.id);
    const name = normalizeComparable(option.name);
    if (category === 'model') {
      return id.includes('model') || name.includes('model');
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

function resolveRequestedCode(options: AcpSelectableOption[], requested: string): string | null {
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

  return null;
}

/** Delegation must identify one advertised native value, never silently fall back. */
function resolveDelegationCode(options: AcpSelectableOption[], requested: string, label: string): string {
  const exact = options.filter(option => option.code === requested);
  if (exact.length === 1) return exact[0].code;
  const normalized = normalizeComparable(requested);
  const labels = options.filter(option => normalizeComparable(option.code) === normalized || normalizeComparable(option.value) === normalized);
  const matches = labels.length ? labels : options.filter(option => {
    const tokens = normalizeComparable(option.value).split(/[^\p{L}\p{N}]+/u);
    return normalized.length > 0 && tokens.includes(normalized);
  });
  const codes = [...new Set(matches.map(option => option.code))];
  if (codes.length === 1) return codes[0];
  throw new Error(codes.length ? `Ambiguous ${label}: ${requested}` : `Unknown ${label}: ${requested}`);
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

const ACP_READ_ONLY_SAFE_TOOLS: ReadonlySet<string> = new Set([
  'read_file',
  'view_file',
  'view_file_outline',
  'view_code_item',
  'list_dir',
  'find_by_name',
  'grep_search',
  'search_code',
  'glob',
  'grep',
]);
const ACP_READ_ONLY_ALLOWED_KINDS: ReadonlySet<string> = new Set(['read', 'search']);
const ACP_READ_ONLY_FORBIDDEN_INPUT_KEYS: ReadonlySet<string> = new Set([
  'command',
  'cmd',
  'script',
  'code',
  'shell',
  'exec',
  'args',
  'argv',
  'url',
  'endpoint',
]);
const ACP_PATH_KEY_RE = /(path|file|dir|directory|root|cwd|target|uri|location|folder|workspace)/i;
const ACP_GLOB_KEY_RE = /(pattern|glob|include|exclude)/i;

function isWithinCanonicalRoot(candidate: string, canonicalRoot: string): boolean {
  const rel = relative(canonicalRoot, candidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function expandGlobBraceBranches(raw: string, maxBranches = 32): string[] | null {
  let branches = [raw];
  const innerBraceRe = /\{([^{}]+)\}/;
  while (branches.some(item => innerBraceRe.test(item))) {
    const next: string[] = [];
    for (const item of branches) {
      const match = innerBraceRe.exec(item);
      if (!match) {
        next.push(item);
        continue;
      }
      const prefix = item.slice(0, match.index);
      const suffix = item.slice(match.index + match[0].length);
      const parts = match[1].split(',');
      for (const part of parts) {
        next.push(`${prefix}${part}${suffix}`);
        if (next.length > maxBranches) return null;
      }
    }
    branches = next;
  }
  if (branches.some(item => item.includes('{') || item.includes('}'))) {
    return null;
  }
  return branches;
}

function isSafeRelativeGlobPattern(
  raw: string,
  canonicalRoot: string,
  baseDirs: Iterable<string> = [canonicalRoot],
): boolean {
  if (!raw) return true;
  // Never silently trim whitespace-padded globs: OS path resolution preserves spaces (`"sub "` !== `"sub"`).
  if (raw !== raw.trim() || raw.includes('\0') || raw.includes('~') || /file:\/\//i.test(raw)) return false;
  const trimmed = raw;
  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[a-zA-Z]:/.test(trimmed)) {
    return false;
  }
  // Reject absolute paths or parent traversals hidden inside brace/group expansions (e.g. `{/etc/*,src/*}` or `{../sibling/*,*.ts}`).
  if (/(?:^|[{,(\s!])(?:[/\\~]|[a-zA-Z]:)/.test(trimmed)) {
    return false;
  }
  if (/(?:^|[{,(\s!/\\])\.\.(?:$|[/\\}),\s])/.test(trimmed)) {
    return false;
  }
  const expanded = expandGlobBraceBranches(trimmed);
  if (!expanded) {
    return false;
  }
  // Validate the static leading path prefix of EVERY expanded branch against BOTH canonicalRoot AND every resolved
  // base directory (e.g. SearchDirectory / SearchPath) so `SearchDirectory: "sub", Pattern: "dir-link/*.json"` cannot
  // traverse a symlink nested inside SearchDirectory.
  for (const branch of expanded) {
    if (branch !== branch.trim()) return false;
    const cleaned = branch.replace(/^!+/, '');
    if (!cleaned) continue;
    if (cleaned.startsWith('/') || cleaned.startsWith('\\') || /^[a-zA-Z]:/.test(cleaned)) {
      return false;
    }
    const firstMeta = cleaned.search(/[*?[]/);
    const staticPart = firstMeta === -1 ? cleaned : cleaned.slice(0, firstMeta);
    const staticPrefix = staticPart.replace(/[/\\]+$/, '');
    if (staticPrefix) {
      for (const baseDir of baseDirs) {
        if (!resolveCanonicalWithinRoot(staticPrefix, canonicalRoot, baseDir)) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Segment-by-segment canonical path containment check.
 * Never trims leading/trailing whitespace (preventing `"sub "` vs `"sub"` mismatch with OS resolution),
 * never lexically collapses `..` before resolving symlinks (blocking `symlink_to_outside/..`),
 * never skips `lstatSync` after a missing segment (blocking `missing/../dir-link/secret`),
 * rejects dangling symlinks, and fails immediately if any traversal escapes `canonicalRoot`.
 */
function resolveCanonicalWithinRoot(rawPath: string, canonicalRoot: string, baseDir: string = canonicalRoot): string | null {
  if (!rawPath || rawPath !== rawPath.trim() || rawPath.includes('\0')) return null;
  const trimmed = rawPath;
  if (!isWithinCanonicalRoot(baseDir, canonicalRoot)) return null;
  let fsPath = trimmed;
  if (trimmed.startsWith('file://')) {
    try {
      fsPath = fileURLToPath(trimmed);
    } catch {
      return null;
    }
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return null;
  }
  if (fsPath.startsWith('~')) return null;

  const absoluteInput = isAbsolute(fsPath);
  const parsedRoot = absoluteInput ? parse(fsPath).root : '';
  const remainder = absoluteInput ? fsPath.slice(parsedRoot.length) : fsPath;
  const segments = remainder.split(/[/\\]+/).filter(seg => seg.length > 0 && seg !== '.');

  let current = absoluteInput ? parsedRoot : baseDir;
  let enteredRoot = !absoluteInput || isWithinCanonicalRoot(current, canonicalRoot);
  let nonExistentDepth = 0;

  for (const segment of segments) {
    if (segment === '..') {
      // Never allow `..` backtracking after stepping into a non-existent segment (prevents `missing/../symlink` tricks).
      if (nonExistentDepth > 0) {
        return null;
      }
      current = dirname(current);
      if (enteredRoot && !isWithinCanonicalRoot(current, canonicalRoot)) {
        return null;
      }
      continue;
    }
    const next = join(current, segment);
    if (nonExistentDepth === 0) {
      let st;
      try {
        st = lstatSync(next);
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
          nonExistentDepth += 1;
          current = next;
          if (!enteredRoot && isWithinCanonicalRoot(current, canonicalRoot)) {
            enteredRoot = true;
          }
          continue;
        }
        return null;
      }
      if (st.isSymbolicLink()) {
        try {
          current = realpathSync(next);
        } catch {
          // Dangling or unreadable symlink -> fail closed.
          return null;
        }
      } else {
        try {
          current = realpathSync(next);
        } catch {
          return null;
        }
      }
      if (enteredRoot && !isWithinCanonicalRoot(current, canonicalRoot)) {
        return null;
      }
      if (!enteredRoot && isWithinCanonicalRoot(current, canonicalRoot)) {
        enteredRoot = true;
      }
    } else {
      nonExistentDepth += 1;
      current = next;
      if (enteredRoot && !isWithinCanonicalRoot(current, canonicalRoot)) {
        return null;
      }
    }
  }

  return isWithinCanonicalRoot(current, canonicalRoot) ? current : null;
}

function collectReadOnlyPathCandidates(
  value: unknown,
  pathOut: string[],
  globOut: string[],
  depth = 0,
): boolean {
  if (depth > 6) return false;
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') {
        pathOut.push(item);
      } else if (item && typeof item === 'object') {
        if (!collectReadOnlyPathCandidates(item, pathOut, globOut, depth + 1)) return false;
      } else {
        return false;
      }
    }
    return true;
  }
  if (typeof value !== 'object') return false;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === undefined || entry === null) continue;
    const lowered = key.toLowerCase();
    if (ACP_READ_ONLY_FORBIDDEN_INPUT_KEYS.has(lowered)) return false;
    if (ACP_GLOB_KEY_RE.test(key)) {
      if (typeof entry === 'string') {
        globOut.push(entry);
      } else if (Array.isArray(entry)) {
        for (const item of entry) {
          if (typeof item !== 'string') return false;
          globOut.push(item);
        }
      } else {
        return false;
      }
      continue;
    }
    if (ACP_PATH_KEY_RE.test(key)) {
      if (typeof entry === 'string') {
        pathOut.push(entry);
      } else if (Array.isArray(entry)) {
        for (const item of entry) {
          if (typeof item === 'string') pathOut.push(item);
          else if (item && typeof item === 'object' && typeof (item as { path?: unknown }).path === 'string') {
            pathOut.push((item as { path: string }).path);
          } else {
            return false;
          }
        }
      } else if (entry && typeof entry === 'object' && typeof (entry as { path?: unknown }).path === 'string') {
        pathOut.push((entry as { path: string }).path);
      } else {
        return false;
      }
      continue;
    }
    if (typeof entry === 'object') {
      if (!collectReadOnlyPathCandidates(entry, pathOut, globOut, depth + 1)) return false;
    }
  }
  return true;
}

export function evaluateAcpReadOnlyToolCall(options: {
  toolName: string;
  input: unknown;
  identity?: AcpPermissionToolIdentity;
  workspaceRoot: string | null;
}): boolean {
  const explicit = options.identity?.explicitToolName?.trim().toLowerCase();
  if (!explicit || !ACP_READ_ONLY_SAFE_TOOLS.has(explicit)) return false;
  if (options.toolName.trim().toLowerCase() !== explicit) return false;
  if (
    options.identity?.kind !== undefined
    && !ACP_READ_ONLY_ALLOWED_KINDS.has(options.identity.kind.trim().toLowerCase())
  ) {
    return false;
  }
  if (!options.workspaceRoot) return false;
  let canonicalRoot: string;
  try {
    canonicalRoot = realpathSync(options.workspaceRoot);
  } catch {
    return false;
  }
  const pathCandidates: string[] = [];
  const globCandidates: string[] = [];
  if (options.identity?.locations) {
    pathCandidates.push(...options.identity.locations);
  }
  if (options.input !== undefined && options.input !== null) {
    if (typeof options.input !== 'object' || Array.isArray(options.input)) return false;
    if (!collectReadOnlyPathCandidates(options.input, pathCandidates, globCandidates)) return false;
  }
  if (pathCandidates.length === 0) return false;
  const globBaseDirs = new Set<string>([canonicalRoot]);
  for (const candidate of pathCandidates) {
    const resolved = resolveCanonicalWithinRoot(candidate, canonicalRoot);
    if (!resolved) {
      return false;
    }
    try {
      const st = lstatSync(resolved);
      if (st.isDirectory()) {
        globBaseDirs.add(resolved);
      } else {
        const parentDir = dirname(resolved);
        if (isWithinCanonicalRoot(parentDir, canonicalRoot)) {
          globBaseDirs.add(parentDir);
        }
      }
    } catch {
      globBaseDirs.add(resolved);
    }
  }
  for (const glob of globCandidates) {
    if (!isSafeRelativeGlobPattern(glob, canonicalRoot, globBaseDirs)) {
      return false;
    }
  }
  return true;
}

class GenericAcpPermissionHandler extends BasePermissionHandler implements AcpPermissionHandler {
  private readonly logPrefix: string;
  private permissionMode: 'default' | 'bypassPermissions' = 'default';
  private readOnlyMode = false;
  private readOnlyLocked = false;
  private readOnlyRoot: string | null = null;
  private static readonly ALWAYS_AUTO_APPROVE_NAMES: ReadonlySet<string> = new Set([
    'change_title',
    'happy__change_title',
    'mcp__happy__change_title',
    'archive_session',
    'happy__archive_session',
    'mcp__happy__archive_session',
    ...[...ACP_HAPPY_DELEGATION_TOOLS, ...ACP_HAPPY_SESSION_TOOLS].flatMap(name => [name, `happy__${name}`, `mcp__happy__${name}`, `mcp_happy_${name}`]),
  ]);
  private static readonly ALWAYS_AUTO_APPROVE_ID_PREFIXES: readonly string[] = [
    'change_title',
    'archive_session',
    'start_session',
    'list_linked_sessions',
    'report_task_done',
    'report_bot_milestone',
    'send_session_message',
  ];

  constructor(session: ApiSessionClient, agentName: string, private readonly sessionCallId: (id: string) => string,
    private readonly pauseForApproval: () => (() => void) | undefined) {
    super(session);
    this.logPrefix = `[${agentName}]`;
  }

  protected getLogPrefix(): string {
    return this.logPrefix;
  }

  get effectiveMode(): 'read-only' | 'default' | 'bypassPermissions' {
    return this.readOnlyMode || this.readOnlyLocked ? 'read-only' : this.permissionMode;
  }

  setPermissionMode(mode: 'default' | 'bypassPermissions'): void {
    this.permissionMode = this.readOnlyMode || this.readOnlyLocked ? 'default' : mode;
    if (!this.readOnlyMode && !this.readOnlyLocked && mode === 'bypassPermissions') this.approveAllPending('approved');
  }

  setReadOnly(enabled: boolean, workspaceRoot?: string, lock = false): void {
    if (this.readOnlyLocked && !enabled) {
      throw new Error('Read-only ACP policy is locked for this delegated worker');
    }
    this.readOnlyMode = enabled;
    if (enabled) {
      this.permissionMode = 'default';
      if (workspaceRoot) {
        this.readOnlyRoot = workspaceRoot;
      } else if (!this.readOnlyRoot) {
        this.readOnlyRoot = process.cwd();
      }
      if (lock) {
        this.readOnlyLocked = true;
      }
    } else {
      this.readOnlyRoot = null;
    }
  }

  protected resolvePermissionResponse(response: PermissionResponse, pending: PendingRequest): PermissionResult {
    const result = super.resolvePermissionResponse(response, pending);
    return pending.permissionOptions ? normalizeAcpPermissionResult(pending.permissionOptions.map(option => ({
      optionId: option.id, name: option.name, kind: option.kind,
    })), result) : result;
  }

  private shouldAutoApprove(toolName: string, toolCallId: string): boolean {
    if (GenericAcpPermissionHandler.ALWAYS_AUTO_APPROVE_NAMES.has(toolName)) {
      return true;
    }

    for (const prefix of GenericAcpPermissionHandler.ALWAYS_AUTO_APPROVE_ID_PREFIXES) {
      if (toolCallId === prefix || toolCallId.startsWith(`${prefix}-`)) {
        return true;
      }
    }

    return false;
  }

  async handleToolCall(
    providerCallId: string,
    toolName: string,
    input: unknown,
    options?: Parameters<AcpPermissionHandler['handleToolCall']>[3],
    identity?: AcpPermissionToolIdentity,
  ): Promise<PermissionResult> {
    const toolCallId = this.sessionCallId(providerCallId);
    const permissionOptions = options?.map(option => ({ id: option.optionId, name: option.name, kind: option.kind }));
    if (this.readOnlyMode || this.readOnlyLocked) {
      const allowed = evaluateAcpReadOnlyToolCall({
        toolName,
        input,
        identity,
        workspaceRoot: this.readOnlyRoot,
      });
      const result = options
        ? normalizeAcpPermissionResult(options, { decision: allowed ? 'approved' : 'denied' })
        : { decision: (allowed ? 'approved' : 'denied') as 'approved' | 'denied' };
      this.session.updateAgentState((currentState) => ({
        ...currentState,
        completedRequests: {
          ...currentState.completedRequests,
          [toolCallId]: {
            tool: toolName,
            arguments: input,
            createdAt: Date.now(),
            completedAt: Date.now(),
            status: result.decision === 'approved' ? 'approved' : 'denied',
            ...result,
            ...(permissionOptions ? { permissionOptions } : {}),
          },
        },
      } satisfies AgentState));
      logger.debug(`${this.logPrefix} Enforced read-only ACP policy: ${toolName} -> ${result.decision} (${toolCallId})`);
      return result;
    }
    if (this.permissionMode === 'bypassPermissions' || this.shouldAutoApprove(toolName, providerCallId)) {
      const result = options ? normalizeAcpPermissionResult(options, { decision: 'approved' }) : { decision: 'approved' as const };
      this.session.updateAgentState((currentState) => ({
        ...currentState,
        completedRequests: {
          ...currentState.completedRequests,
          [toolCallId]: {
            tool: toolName,
            arguments: input,
            createdAt: Date.now(),
            completedAt: Date.now(),
            status: result.decision === 'abort' ? 'denied' : 'approved',
            ...result,
            ...(permissionOptions ? { permissionOptions } : {}),
          },
        },
      } satisfies AgentState));

      logger.debug(`${this.logPrefix} Applied ACP approval policy: ${toolName} (${toolCallId})`);
      return result;
    }

    const resume = this.pauseForApproval();
    return new Promise<PermissionResult>((resolve, reject) => {
      this.pendingRequests.set(toolCallId, {
        resolve,
        reject,
        toolName,
        input,
        permissionOptions,
      });
      this.addPendingRequestToState(toolCallId, toolName, input, permissionOptions);
      logger.debug(`${this.logPrefix} Permission request sent for tool: ${toolName} (${toolCallId})`);
    }).finally(resume);
  }
}

function resolveSessionFlavor(agentName: string): 'gemini' | 'opencode' | 'antigravity' | 'acp' {
  if (agentName === 'gemini') {
    return 'gemini';
  }
  if (agentName === 'antigravity') return 'antigravity';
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
  resumeSessionId?: string;
  startedBy?: 'daemon' | 'terminal';
  verbose?: boolean;
  startupLifecycle?: WorkerSessionStartupLifecycle;
}): Promise<void> {
  const requireDefaultPermission = process.env.HAPPY_RECONNECT_REQUIRE_DEFAULT === '1';
  const reconnect = takeAntigravityReconnect(opts.agentName, opts.resumeSessionId);
  let reconnectPending = Boolean(reconnect);
  const verbose = opts.verbose === true;
  const stewardBotLaunchScope = consumeStewardBotLaunchScope();
  const stewardBotLaunchBinding = consumeStewardBotLaunchBinding();
  const botSkillIsolation = consumeBotSkillIsolationConfig();
  const botInitialModel = process.env.HAPPY_BOT_INITIAL_MODEL?.trim() || undefined;
  const botInitialEffort = process.env.HAPPY_BOT_INITIAL_EFFORT?.trim() || undefined;
  delete process.env.HAPPY_BOT_INITIAL_MODEL;
  delete process.env.HAPPY_BOT_INITIAL_EFFORT;
  const scheduledInitialTitle = consumeScheduledInitialTitle();
  const sessionTag = randomUUID();
  connectionState.setBackend(opts.agentName);

  const api = await ApiClient.create(opts.credentials, opts.startupLifecycle);
  const settings = await readSettings();
  if (!settings?.machineId) {
    throw new Error('No machine ID found in settings');
  }

  await api.getOrCreateMachine({
    machineId: settings.machineId,
    metadata: initialMachineMetadata,
  });

  const { state, metadata } = createSessionMetadata({
    flavor: resolveSessionFlavor(opts.agentName),
    machineId: settings.machineId,
    startedBy: opts.startedBy,
    sandbox: settings.sandboxConfig,
    parentSessionId: process.env.HAPPY_FORKED_FROM_SESSION_ID,
    forkedFromMessageId: process.env.HAPPY_FORKED_FROM_MESSAGE_ID,
    crossAgentRequestId: process.env.HAPPY_CROSS_AGENT_REQUEST_ID,
    ...(scheduledInitialTitle && !reconnect ? { initialSummary: scheduledInitialTitle } : {}),
  });
  delete process.env.HAPPY_CROSS_AGENT_REQUEST_ID;
  if (reconnect) {
    assertAntigravityBinding(reconnect.metadata, { ...reconnect.metadata, path: metadata.path }, settings.machineId, true);
  }
  const ephemeralScheduledRun = !reconnect && opts.agentName === 'antigravity' && process.env[SCHEDULED_EPHEMERAL_RUN_ENV] === '1';
  delete process.env[SCHEDULED_EPHEMERAL_RUN_ENV];
  // One-shot workers are never interactive delivery targets. The client keeps
  // replies durable until session-end, including the push/teardown window.
  if (ephemeralScheduledRun || reconnect) metadata.antigravityEphemeral = ephemeralScheduledRun;
  // Keep HAPPY_SCHEDULED_PERMISSION_MODE in process.env (matching runClaude/runCodex) so startHappyServer's MCP guard stays active.
  const initialScheduledPermission = opts.agentName === 'antigravity'
    ? scheduledLaunchPermission('antigravity')
    : undefined;
  if (initialScheduledPermission) {
    assertScheduledRuntimeSupported(Boolean(settings.sandboxConfig?.enabled), process.env[SCHEDULED_PERMISSION_ENV]);
  }
  const independent = takeIndependentSelection();
  const delegatedLaunch = delegationLaunchContext();
  const readOnlyLocked = delegatedLaunch?.readOnly === true;
  const scheduledReadOnlyLocked = opts.agentName === 'antigravity' && initialScheduledPermission === 'read-only';
  const scheduledPermissionCeiling: 'read-only' | 'default' | 'bypassPermissions' | undefined = opts.agentName === 'antigravity'
    ? (initialScheduledPermission === 'read-only' || initialScheduledPermission === 'default' || initialScheduledPermission === 'bypassPermissions'
      ? initialScheduledPermission
      : undefined)
    : undefined;
  // The daemon persists the verified native binding from this webhook.
  const deferSessionStarted = opts.agentName === 'antigravity' && !delegatedLaunch && !independent;
  const antigravityFullAccess = opts.agentName === 'antigravity'
    && !readOnlyLocked
    && (!reconnect || (!requireDefaultPermission && reconnect.metadata.acpPermissionMode === 'bypassPermissions'))
    && (!scheduledPermissionCeiling || scheduledPermissionCeiling === 'bypassPermissions');
  const isDelegatedBotChild = Boolean(
    delegatedLaunch
    && stewardBotLaunchScope
    && stewardBotLaunchBinding?.delegatedBot === true,
  );
  if (delegatedLaunch) {
    metadata.parentSessionId = delegatedLaunch.parentSessionId;
    metadata.delegatedTask = { taskId: delegatedLaunch.taskId, parentSessionId: delegatedLaunch.parentSessionId };
    if (isDelegatedBotChild && stewardBotLaunchBinding && stewardBotLaunchScope) {
      metadata.stewardBot = {
        ...stewardBotLaunchBinding,
        scopePath: stewardBotLaunchScope,
      };
    }
    if (readOnlyLocked) {
      metadata.acpPermissionMode = 'default';
      metadata.delegatedReadOnly = true;
    }
  } else if (process.env.HAPPY_LINKED_CHILD_SESSION === '1') {
    metadata.linkedChildSession = true;
  } else if (stewardBotLaunchScope && !metadata.parentSessionId) {
    if (stewardBotLaunchBinding) {
      metadata.stewardBot = {
        ...stewardBotLaunchBinding,
        scopePath: stewardBotLaunchScope,
      };
    } else {
      metadata.goalBoard = {
        ...metadata.goalBoard,
        featurePath: stewardBotLaunchScope,
        stewardBot: true,
      };
    }
  }
  if (antigravityFullAccess) metadata.acpPermissionMode = 'bypassPermissions';
  else if (reconnect || scheduledPermissionCeiling) metadata.acpPermissionMode = 'default';
  if (scheduledPermissionCeiling) metadata.antigravityScheduledPermission =
    scheduledPermissionCeiling === 'bypassPermissions' ? 'yolo' : scheduledPermissionCeiling;
  if (scheduledPermissionCeiling && !readOnlyLocked) metadata.acpScheduledPermissionMode = scheduledPermissionCeiling;
  if (opts.agentName === 'antigravity') metadata.capabilities = { ...metadata.capabilities, acpPermissionPolicy: true };
  const response = reconnect ?? await api.getOrCreateSession({ tag: sessionTag, metadata, state });
  if (response) {
    logAcp('muted', `Happy Session ID: ${response.id}`);
  }

  let session: ApiSessionClient;
  let roleSaveScopeEpoch = 0;
  let invalidateRoleReceipts: (() => void) | undefined;
  const invalidateRoleSaveScope = () => {
    if (opts.agentName !== 'antigravity') return;
    roleSaveScopeEpoch++;
    invalidateRoleReceipts?.();
  };
  let permissionHandler: GenericAcpPermissionHandler;
  let bindInputHandlers: (() => void) | undefined;
  let bindPermissionModeHandler: (() => void) | undefined;
  let bindDelegationHandlers: (() => void) | undefined;
  let bindSteerHandler: (() => void) | undefined;
  let steerSupported = false;
  let unbindPermissionMetadata: (() => void) | undefined;
  let archivedBinder: ReturnType<typeof createSessionArchivedBinder> | undefined;
  const { session: initialSession, reconnectionHandle } = setupOfflineReconnection({
    api,
    sessionTag,
    metadata,
    state,
    // No agent-state body travels through the child environment. Start the
    // state cursor at zero so the first CAS imports any newer server state
    // before applying a reset instead of overwriting it with an empty object.
    response: reconnect ? { ...reconnect, agentStateVersion: 0 } : response,
    onSessionSwap: (newSession) => {
      invalidateRoleSaveScope();
      session = newSession;
      bindInputHandlers?.();
      if (permissionHandler) {
        permissionHandler.updateSession(newSession);
      }
      bindPermissionModeHandler?.();
      bindDelegationHandlers?.();
      bindSteerHandler?.();
      archivedBinder?.bind();
    },
  });
  session = initialSession;
  if (reconnect) session.skipExistingMessages();

  const reportSessionStarted = async (receipt?: SelectionReceipt, startupError?: string) => {
    if (!response) return;
    try {
      const encryption = {
        encryptionKey: encodeBase64(response.encryptionKey),
        encryptionVariant: response.encryptionVariant,
        seq: response.seq,
        metadataVersion: response.metadataVersion,
        agentStateVersion: response.agentStateVersion,
      };
      const scheduledRuntime = opts.agentName === 'antigravity'
        ? {
          perTurnPermissions: 1 as const,
          sandboxEnabled: Boolean(settings.sandboxConfig?.enabled),
          metadataSynced: !startupError,
          ...(startupError ? { startupError } : {}),
          controlProof: opts.credentials.token ? scheduledTaskControlProof(opts.credentials.token) : undefined,
        }
        : undefined;
      const reported = !startupError && metadata.antigravitySessionId ? session.getMetadata() ?? metadata : metadata;
      if (receipt) await notifyDaemonSessionStarted(response.id, reported, encryption, scheduledRuntime, receipt);
      else if (scheduledRuntime) await notifyDaemonSessionStarted(response.id, reported, encryption, scheduledRuntime);
      else await notifyDaemonSessionStarted(response.id, metadata, encryption);
    } catch (error) {
      logger.debug('[acp] Failed to report session to daemon:', error);
    }
  };
  if (!delegatedLaunch && !independent && !deferSessionStarted) await reportSessionStarted();

  const sessionManager = new AcpSessionManager();
  invalidateRoleReceipts = () => sessionManager.invalidateRoleSaveObservations();
  const isDelegatedAcpChild = Boolean(delegatedLaunch || process.env.HAPPY_LINKED_CHILD_SESSION === '1');
  const delegationPrompt = createDelegationPromptLifecycle({
    delegatedChild: isDelegatedAcpChild || opts.agentName !== 'antigravity',
  });
  const stewardBotPrompt = createStewardBotPromptLifecycle({
    delegatedChild: isDelegatedAcpChild,
    delegatedBot: isDelegatedBotChild,
    launchScopePath: stewardBotLaunchScope,
    sessionId: session.sessionId,
    getMetadata: () => session.getMetadata(),
  });
  const globalPlaybookPrompt = createGlobalPlaybookPromptLifecycle({
    delegatedChild: isDelegatedAcpChild,
    readOnlyBlind: readOnlyLocked,
    application: Boolean(metadata.application),
    getMetadata: () => session.getMetadata(),
  });
  let activeRoot: AcpRootTurn | null = null;
  permissionHandler = new GenericAcpPermissionHandler(session, opts.agentName,
    id => sessionManager.getSessionCallId(id), () => activeRoot?.watchdog?.pause());
  if (readOnlyLocked) {
    permissionHandler.setReadOnly(true, metadata.path, true);
  } else if (initialScheduledPermission === 'read-only') {
    permissionHandler.setReadOnly(true, metadata.path, false);
  } else if (antigravityFullAccess) {
    // The ACP handler starts in confirmation mode for safety. Antigravity's
    // interactive contract is full access, so set the native handler before
    // it can process the first tool call.
    permissionHandler.setPermissionMode('bypassPermissions');
  }
  // Drop any permission requests left in agent state from a previous CLI
  // process that died while a tool prompt was open — see the matching
  // call in claudeRemoteLauncher for the full rationale.
  if (!reconnect) permissionHandler.reset('Previous CLI process exited before responding');
  const messageQueue = new MessageQueue2<AcpSwitchMode>((mode) => hashObject(mode));
  let currentPermissionMode: string | undefined = readOnlyLocked || (reconnect && !antigravityFullAccess)
    ? 'default'
    : initialScheduledPermission
      ? (initialScheduledPermission === 'bypassPermissions' ? 'bypassPermissions' : 'default')
      : antigravityFullAccess
        ? 'bypassPermissions'
        : undefined;
  let permissionModeOverride: 'default' | 'bypassPermissions' | null = readOnlyLocked || (reconnect && !antigravityFullAccess)
    ? 'default'
    : initialScheduledPermission
      ? (initialScheduledPermission === 'bypassPermissions' ? 'bypassPermissions' : 'default')
      : antigravityFullAccess
        ? 'bypassPermissions'
        : null;
  let currentAppendSystemPrompt: string | undefined;
  let appendSystemPromptInjected = false;
  const effectiveDelegationContext = () => {
    const validDelegationModes = ['default', 'acceptEdits', 'bypassPermissions', 'plan', 'read-only', 'safe-yolo', 'yolo'] as const;
    type DelegationPermissionMode = typeof validDelegationModes[number];
    const resolvedPermissionMode: DelegationPermissionMode = opts.agentName === 'antigravity'
      ? (permissionModeOverride ?? (currentPermissionMode === 'bypassPermissions' ? 'bypassPermissions' : 'default'))
      : (currentPermissionMode && (validDelegationModes as readonly string[]).includes(currentPermissionMode)
        ? currentPermissionMode as DelegationPermissionMode
        : 'default');
    return {
      permissionMode: resolvedPermissionMode,
      ...(currentAppendSystemPrompt !== undefined ? { appendSystemPrompt: currentAppendSystemPrompt } : {}),
    };
  };
  let currentModel: string | null | undefined;
  let modeSelector: AcpConfigSelector | null = null;
  let modelSelector: AcpConfigSelector | null = null;
  let effortSelector: AcpConfigSelector | null = null;
  let configSnapshot: SessionConfigOption[] = [];
  let configTail: Promise<unknown> = Promise.resolve();
  const serializeConfig = <T>(action: () => Promise<T>): Promise<T> => {
    const next = configTail.then(action);
    configTail = next.catch(() => {});
    return next;
  };
  let hasCategorizedModeConfig = false;
  let hasCategorizedModelConfig = false;
  let legacyModes: SessionModeState | null = null;
  let legacyModels: SessionModelState | null = null;
  let sawSlashCommands = false;
  let sawModes = false;
  let sawModels = false;
  let archiveReason = 'Session ended';
  let archiveCurrentSession: ((reason?: string) => void) | null = null;
  let pauseDelegationWait: () => (() => void) = () => () => {};
  let observeRoleSave: RoleSaveObserver | undefined;

  const happyServer = await startHappyServer(session, {
    delegationContext: effectiveDelegationContext,
    independentSettings: () => ({
      currentModel: modelSelector?.currentCode ?? legacyModels?.currentModelId ?? currentModel,
      currentEffort: effortSelector?.currentCode ?? null,
    }),
    currentDelegationSessionId: () => session.sessionId,
    currentDelegationClient: () => session,
    onDelegationWait: () => pauseDelegationWait(),
    ...(opts.agentName === 'antigravity' ? { observeRoleSave: ((parentId, request) => observeRoleSave?.(parentId, request)) as RoleSaveObserver } : {}),
    archiveSession: async (reason?: string) => {
      if (!archiveCurrentSession) {
        return { success: false, error: 'Archive handler is not ready' };
      }
      archiveCurrentSession(reason);
      return { success: true };
    },
  });
  const mcpServers = {
    happy: {
      command: join(projectPath(), 'bin', 'happy-mcp.mjs'),
      args: ['--url', happyServer.url, ...(opts.agentName === 'antigravity' ? ['--schema-profile', 'antigravity'] : [])],
    },
  };

  session.processorStarting?.();
  const effectiveBackendArgs = opts.agentName === 'antigravity' && botSkillIsolation?.agent === 'antigravity' && botSkillIsolation.geminiDir
    ? [...opts.args, '--gemini-dir', botSkillIsolation.geminiDir, '--include-default-customizations=false']
    : opts.args;
  const backend = new AcpBackend({
    agentName: opts.agentName,
    cwd: process.cwd(),
    command: opts.agentName === 'antigravity' && opts.command === 'agy'
      ? await resolveExecutable('agy', process.env.PATH, [join(homedir(), '.local/bin/agy')]) ?? 'agy'
      : opts.command,
    args: effectiveBackendArgs,
    ...(reconnect ? { resumeSessionId: opts.resumeSessionId, startupAttempts: 1 as const } : {}),
    mcpServers,
    permissionHandler,
    transportHandler: new DefaultTransport(opts.agentName),
    verbose,
  });

  let thinking = false;
  let acpSessionId: string | null = null;
  let shouldExit = false;
  let delegationRetiring = false;
  let scheduledEphemeralExiting = false;
  let userArchiveRequested = false;
  let activeScheduledTurn = false;
  let abortController = new AbortController();
  let pendingInputCount = 0;
  let resolveBackendReady!: () => void;
  let rejectBackendReady!: (error: Error) => void;
  const backendReady = new Promise<void>((resolve, reject) => {
    resolveBackendReady = resolve;
    rejectBackendReady = reject;
  });
  void backendReady.catch(() => {});
  let resolveConfigOptionsReady!: () => void;
  let rejectConfigOptionsReady!: (error: Error) => void;
  const configOptionsReady = new Promise<void>((resolve, reject) => {
    resolveConfigOptionsReady = resolve;
    rejectConfigOptionsReady = reject;
  });
  void configOptionsReady.catch(() => {});
  let configOptionsReceived = false;
  let backendReadinessReported = false;
  const updateBackendReady = () => {
    if (acpSessionId && (modelSelector?.options.length || legacyModels?.availableModels.length) && !backendReadinessReported) {
      backendReadinessReported = true;
      resolveBackendReady();
      session.reportDelegationReady?.();
    }
  };

  pauseDelegationWait = () => {
    const root = activeRoot;
    if (opts.agentName !== 'antigravity' || delegatedLaunch || session.getMetadata?.()?.delegatedTask
      || shouldExit || !root?.watchdog || root.cancelled
      || !root.turnId || session.getCurrentRootTurnId?.() !== root.turnId) return () => {};
    return root.watchdog.pause();
  };

  const stopRunnerFromBackendStatus = (status: 'error' | 'stopped', detail?: string) => {
    const reason = detail
      ? `${opts.agentName} backend ${status}: ${detail}`
      : `${opts.agentName} backend ${status}`;
    logger.debug(`[${opts.agentName}] ${reason}; stopping ACP runner`);
    shouldExit = true;
    rejectBackendReady(new Error(reason));
    rejectConfigOptionsReady(new Error(reason));
    messageQueue.close();
    activeRoot?.watchdog?.interrupt(new Error(reason));
  };

  const sendEnvelopes = (envelopes: SessionEnvelope[]) => {
    for (const envelope of envelopes) {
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

  if (opts.agentName === 'antigravity') observeRoleSave = (parentId, request) => {
    const owner = session;
    const root = activeRoot;
    const epoch = roleSaveScopeEpoch;
    const current = () => {
      const metadata = owner.getMetadata();
      return !shouldExit && epoch === roleSaveScopeEpoch && session === owner && owner.sessionId === parentId && activeRoot === root
        && !!root?.promptStarted && !root.cancelled && !!root.turnId && owner.getCurrentRootTurnId() === root.turnId
        && metadata?.hostPid === process.pid && metadata.flavor === 'antigravity'
        && metadata.lifecycleState !== 'archiveRequested' && metadata.lifecycleState !== 'archived';
    };
    if (!current()) return undefined;
    const receive = sessionManager.observeRoleSave(request);
    return receive ? role => {
      if (!current()) return;
      for (const envelope of receive(role)) {
        if (!current()) return;
        owner.sendSessionProtocolMessage(envelope);
      }
    } : undefined;
  };

  const ownsPermissionMetadata = (current: Metadata): boolean => current.flavor === 'antigravity'
    && (typeof current.hostPid !== 'number' || current.hostPid === metadata.hostPid);
  // Bound sessions can temporarily run below their interactive policy. Publish
  // what the handler enforces without replacing the user's next-turn choice.
  const scheduledMode = () => activeScheduledTurn || scheduledPermissionCeiling
    ? permissionHandler.effectiveMode : undefined;
  const hasPermissionPolicy = (metadata: Metadata): boolean => metadata.capabilities?.acpPermissionPolicy === true
    && (!steerSupported || metadata.capabilities?.steer === true)
    && (permissionModeOverride === null ? metadata.acpPermissionMode !== 'bypassPermissions' : metadata.acpPermissionMode === permissionModeOverride)
    && metadata.acpScheduledPermissionMode === scheduledMode()
    && (!readOnlyLocked || metadata.delegatedReadOnly === true);
  const publishPermissionPolicy = (force = false): void => {
    const owner = session;
    owner.updateMetadata(metadata => shouldExit || owner !== session || !metadata || !ownsPermissionMetadata(metadata)
      || metadata.lifecycleState === 'archived' || metadata.lifecycleState === 'archiveRequested'
      || (!force && hasPermissionPolicy(metadata)) ? metadata : {
      ...metadata,
      capabilities: {
        ...metadata.capabilities,
        acpPermissionPolicy: true,
        ...(steerSupported ? { steer: true } : {}),
      },
      acpScheduledPermissionMode: scheduledMode(),
      acpPermissionMode: readOnlyLocked ? 'default' : (permissionModeOverride ?? (metadata.acpPermissionMode === 'bypassPermissions' ? undefined : metadata.acpPermissionMode)),
      ...(readOnlyLocked ? { delegatedReadOnly: true } : {}),
    });
  };

  const switchPermissionModeIfRequested = async (requestedMode: string): Promise<void> => {
    if (opts.agentName === 'antigravity') {
      if (readOnlyLocked || scheduledReadOnlyLocked) {
        permissionModeOverride = 'default';
        permissionHandler.setReadOnly(true, metadata.path, readOnlyLocked);
        permissionHandler.setPermissionMode('default');
        publishPermissionPolicy();
        return;
      }
      const maxMode: 'default' | 'bypassPermissions' = scheduledPermissionCeiling === 'default'
        ? 'default'
        : 'bypassPermissions';
      const resolved = permissionModeOverride ?? (requestedMode === 'default' ? maxMode : requestedMode);
      if (resolved !== 'default' && resolved !== 'bypassPermissions') throw new Error('Unsupported Antigravity permission mode');
      const mode: 'default' | 'bypassPermissions' = maxMode === 'default' ? 'default' : resolved;
      permissionModeOverride = mode;
      permissionHandler.setReadOnly(false);
      permissionHandler.setPermissionMode(mode);
      publishPermissionPolicy();
      return;
    }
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
      const resolved = independent
        ? selectCode(modelSelector.options, requestedModel, 'model').code
        : resolveRequestedCode(modelSelector.options, requestedModel);
      if (!resolved) {
        logger.debug(`[${opts.agentName}] Ignoring unknown ACP model request: ${requestedModel}`);
        return;
      }
      if (resolved === modelSelector.currentCode) {
        return;
      }
      const switched = await backend.setSessionConfigOption(modelSelector.configId, resolved);
      if (switched) {
        if ((opts.agentName === 'antigravity' || independent) && modelSelector?.currentCode !== resolved) throw new Error('Model change was not confirmed');
        modelSelector.currentCode = resolved;
        return;
      }
      if (opts.agentName === 'antigravity' || independent) throw new Error('Model change failed');
    }

    if (!legacyModels) {
      return;
    }

    const resolvedLegacyModel = independent
      ? selectCode(legacyModels.availableModels.map(model => ({ code: model.modelId })), requestedModel, 'model').code
      : resolveRequestedLegacyModelCode(legacyModels, requestedModel);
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

  const switchEffortIfRequested = async (effort: string | null | undefined) => {
    if (!effort) return;
    const selector = effortSelector;
    if (!selector || !selector.options.some(option => option.code === effort)) {
      throw new Error(`Unsupported reasoning effort for the selected model: ${effort}`);
    }
    if (selector.currentCode === effort) return;
    if (!await backend.setSessionConfigOption(selector.configId, effort)
      || effortSelector?.currentCode !== effort) {
      throw new Error(`Failed to confirm reasoning effort: ${effort}`);
    }
  };

  // Model switches can replace the available thought levels. Read those only after the model ACK.
  const prepareIndependent = async (): Promise<SelectionReceipt> => {
    if (!independent) throw new Error('No independent selection');
    let timeout: NodeJS.Timeout | undefined;
    try {
      await Promise.race([backendReady, new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new SelectionError('ACP model catalog timed out')), 30_000);
      })]);
    } finally { if (timeout) clearTimeout(timeout); }
    return serializeConfig(async () => {
      const model = independent.model ?? modelSelector?.currentCode ?? legacyModels?.currentModelId;
      if (!model) throw new SelectionError('ACP did not advertise a default model');
      await switchModelIfRequested(model);
      if ((modelSelector?.currentCode ?? legacyModels?.currentModelId) !== model) throw new SelectionError('ACP model was not confirmed');
      if (independent.effort) {
        selectCode(effortSelector?.options ?? [], independent.effort, 'effort');
        await switchEffortIfRequested(independent.effort);
      }
      currentModel = model;
      const effort = effortSelector?.currentCode;
      return { model, ...(effort ? { effort } : {}) };
    });
  };

  const onBackendMessage = (msg: AgentMessage) => {
    if (verbose) {
      logAcp('muted', `Outgoing raw backend message from ${opts.agentName}: ${formatUnknownForConsole(msg, ACP_RAW_PREVIEW_CHARS)}`);
    }

    if (msg.type === 'event' && msg.name === 'prompt_cancelled' && activeRoot) {
      activeRoot.cancelled = true;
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
      session.updateMetadata(current => {
        const previous = current.slashCommands;
        if (previous?.length === commandNames.length && previous.every((name, i) => name === commandNames[i])) return current;
        return { ...current, slashCommands: commandNames };
      });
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

        // Match metadata reconciliation: only explicitly categorized selects
        // take precedence over legacy catalogs (selectors also use heuristics).
        hasCategorizedModeConfig = configOptions.some(option => option.type === 'select' && option.category === 'mode');
        hasCategorizedModelConfig = configOptions.some(option => option.type === 'select' && option.category === 'model');
        modeSelector = extractConfigSelector(configOptions, 'mode');
        modelSelector = extractConfigSelector(configOptions, 'model');
        effortSelector = extractConfigSelector(configOptions, 'thought_level');
        configSnapshot = configOptions;
        if (!configOptionsReceived) {
          configOptionsReceived = true;
          resolveConfigOptionsReady();
        }
        updateBackendReady();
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
        session.updateMetadata((currentMetadata) => {
          const next = mergeAcpSessionConfigIntoMetadata(currentMetadata, { configOptions });
          return legacyModels ? mergeAntigravityLegacyEfforts(next, legacyModels) : next;
        });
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
        if (!hasCategorizedModeConfig) session.updateMetadata((currentMetadata) =>
          mergeAcpSessionConfigIntoMetadata(currentMetadata, { modes }),
        );
      }
    }

    if (msg.type === 'event' && msg.name === 'models_update') {
      const models = extractModelStateFromPayload(msg.payload);
      if (models) {
        legacyModels = models;
        updateBackendReady();
        sawModels = true;
        if (verbose) {
          logAcp('muted', `Outgoing models from ${opts.agentName} (${models.availableModels.length}), current=${models.currentModelId}:`);
          for (const model of models.availableModels) {
            logAcp('muted', `  model=${model.modelId} name=${model.name}`);
          }
        }
        // Offer identifiers accepted by the preferred config selector, not
        // legacy aliases such as Antigravity's model IDs with effort suffixes.
        if (!hasCategorizedModelConfig) session.updateMetadata((currentMetadata) =>
          mergeAcpSessionConfigIntoMetadata(currentMetadata, { models }),
        );
        if (hasCategorizedModelConfig && opts.agentName === 'antigravity') session.updateMetadata(currentMetadata => mergeAntigravityLegacyEfforts(currentMetadata, models));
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
          mergeAcpSessionConfigIntoMetadata(currentMetadata, { currentModeId }),
        );
      }
    }

    if (msg.type === 'status') {
      const suffix = msg.detail ? `: ${msg.detail}` : '';
      const statusLine = `Status: ${msg.status}${suffix}`;
      logAcp('muted', statusLine);
      // Text debounce, tool completion and tool bookkeeping expiry can all
      // emit idle before session/prompt returns its actual stop reason.
      if (msg.status === 'idle' && activeRoot) return;
      const nextThinking = msg.status === 'running';
      if (thinking !== nextThinking) {
        thinking = nextThinking;
        session.keepAlive(thinking, 'remote');
      }
      if (msg.status === 'error' || msg.status === 'stopped') {
        stopRunnerFromBackendStatus(msg.status, msg.detail);
      }
    }

    const frontendMessage = formatAcpMessageForFrontend(opts.agentName, msg, verbose);
    if (frontendMessage) {
      logAcp(frontendMessage.kind, frontendMessage.text);
    }

    const envelopes = sessionManager.mapMessage(msg);
    // The mapper already filters repeated plan snapshots.
    if (msg.type !== 'event' || msg.name !== 'plan' || envelopes.length) activeRoot?.watchdog?.observe(msg);
    sendEnvelopes(envelopes);
  };

  backend.onMessage(onBackendMessage);

  type ImageDownload = { image: ImageAttachment } | { error: string };
  const acceptsImageAttachments = opts.agentName === 'opencode' || opts.agentName === 'antigravity';
  const agentDisplayName = opts.agentName === 'opencode'
    ? 'OpenCode'
    : opts.agentName === 'antigravity'
      ? 'Antigravity'
      : opts.agentName;
  let pendingImages: Array<Promise<ImageDownload>> = [];
  const processUserMessage = createSerializedTaskRunner(error => {
    logger.debug(`[${opts.agentName}] Could not queue user message:`, error);
  });

  const handleFileEvent = (fileEvent: FileEventMessage) => {
    if (shouldExit) return;
    const ev = fileEvent.content.data.ev;
    // Start downloading immediately, but retain both success and failure until
    // the next text claims this exact bucket. No rejected background promises.
    pendingImages.push((async (): Promise<ImageDownload> => {
      try {
        if (ev.kind && ev.kind !== 'image') {
          return { error: `${agentDisplayName} currently accepts image attachments only. Your message was not sent.` };
        }
        const data = await session.downloadAndDecryptAttachment(ev.ref);
        if (!data?.length) throw new Error('empty image');
        const detected = detectCodexImage(data);
        if (!detected) return { error: 'This image format is not supported. Please use PNG, JPEG, GIF, or WebP and retry.' };
        return { image: { data, mimeType: detected.mime, name: ev.name } };
      } catch {
        return { error: 'The image could not be downloaded or decrypted. Your message was not sent. Please attach it again and retry.' };
      }
    })());
  };
  const handleUserMessage: Parameters<ApiSessionClient['onUserMessage']>[0] = (message) => {
    const claimedImages = pendingImages;
    pendingImages = [];
    const scheduledWorkerId = message.meta?.scheduledRun?.workerInstanceId;
    if (scheduledWorkerId && scheduledWorkerId !== getWorkerInstanceId()) {
      if (message.localId) session.discardUserInputs([message.localId]);
      return;
    }
    if (readOnlyLocked && !message.meta?.delegation) {
      if (message.localId) session.discardUserInputs([message.localId]);
      logger.debug(`[${opts.agentName}] Ignored non-delegated user message on locked read-only worker`);
      return;
    }
    if ((delegatedLaunch || metadata.application) && message.meta?.scheduledRun) {
      if (message.localId) session.discardUserInputs([message.localId]);
      return;
    }
    if (!message.content.text && !claimedImages.length) return;

    const isScheduledMessage = Boolean(message.meta?.scheduledRun);
    let messagePermissionMode = (readOnlyLocked || scheduledReadOnlyLocked) ? 'default' : currentPermissionMode;
    let scheduledReadOnly = scheduledReadOnlyLocked;
    if (isScheduledMessage && opts.agentName === 'antigravity') {
      const incoming = typeof message.meta?.permissionMode === 'string' ? message.meta.permissionMode : 'read-only';
      scheduledReadOnly = scheduledReadOnlyLocked || incoming === 'read-only' || incoming === 'plan';
      messagePermissionMode = !readOnlyLocked && !scheduledReadOnly
        && scheduledPermissionCeiling !== 'default'
        && (incoming === 'bypassPermissions' || incoming === 'yolo')
        && message.meta?.permissionModeExplicit === true
        ? 'bypassPermissions'
        : 'default';
      logger.debug(`[${opts.agentName}] Scheduled turn permission ceiling: mode=${messagePermissionMode} readOnly=${scheduledReadOnly}`);
    } else if (!readOnlyLocked && !scheduledReadOnlyLocked && typeof message.meta?.permissionMode === 'string'
      && (opts.agentName !== 'antigravity' || message.meta.permissionMode !== 'bypassPermissions' || message.meta.permissionModeExplicit === true)) {
      currentPermissionMode = opts.agentName === 'antigravity'
        ? (scheduledPermissionCeiling === 'default' || permissionModeOverride === 'default' ? 'default' : 'bypassPermissions')
        : message.meta.permissionMode;
      messagePermissionMode = currentPermissionMode;
      logger.debug(`[${opts.agentName}] Requested ACP permission mode: ${currentPermissionMode}`);
    } else if (readOnlyLocked || scheduledReadOnlyLocked) {
      currentPermissionMode = 'default';
      messagePermissionMode = 'default';
    }
    let messageModel: string | null | undefined = isScheduledMessage ? null : currentModel;
    if (message.meta && Object.prototype.hasOwnProperty.call(message.meta, 'model')) {
      messageModel = message.meta.model ?? null;
      if (!isScheduledMessage) {
        currentModel = messageModel;
      }
      logger.debug(`[${opts.agentName}] Requested ACP model${isScheduledMessage ? ' (scheduled turn)' : ''}: ${messageModel ?? 'null'}`);
    }
    if (!isScheduledMessage && message.meta && Object.prototype.hasOwnProperty.call(message.meta, 'appendSystemPrompt')) {
      currentAppendSystemPrompt = typeof message.meta.appendSystemPrompt === 'string' ? message.meta.appendSystemPrompt : undefined;
    }
    const mode: AcpSwitchMode = { permissionMode: messagePermissionMode, model: messageModel,
      ...(isScheduledMessage ? { scheduledRun: true, scheduledReadOnly } : {}),
      ...(currentAppendSystemPrompt !== undefined && !isScheduledMessage ? { appendSystemPrompt: currentAppendSystemPrompt } : {}),
      ...(opts.agentName === 'antigravity' || independent ? { effort: message.meta?.effort ?? null } : {}),
      ...(claimedImages.length ? { imageBatchId: randomUUID() } : {}) };
    pendingInputCount += 1;
    void processUserMessage(async () => {
      try {
        const results = await Promise.all(claimedImages);
        if (shouldExit) return;
        const failed = results.find((result): result is { error: string } => 'error' in result);
        messageQueue.push(message.content.text || 'Please describe the attached image.',
          failed ? { ...mode, attachmentError: failed.error } : mode,
          failed ? [] : results.flatMap(result => 'image' in result ? [result.image] : []), message.localId, Boolean(message.meta?.delegation || message.meta?.sessionMail || isScheduledMessage));
      } finally {
        pendingInputCount -= 1;
      }
    });
  };
  bindInputHandlers = () => {
    pendingImages = [];
    session.onUserMessage(handleUserMessage, acceptsImageAttachments ? handleFileEvent : undefined);
  };
  bindInputHandlers();
  if (!reconnectPending) session.keepAlive(thinking, 'remote');

  const keepAliveInterval = setInterval(() => {
    if (!reconnectPending) session.keepAlive(thinking, 'remote');
  }, 2000);

  async function handleAbort() {
    const root = activeRoot;
    if (root?.cancellation) return root.cancellation;
    invalidateRoleSaveScope();
    // Publish the shared promise before pausing timers. A pause can expire
    // an overdue deadline synchronously and request the very same cancel.
    let resumeOnFailure: (() => void) | undefined;
    const cancellation = Promise.resolve().then(async () => {
      resumeOnFailure = root?.watchdog?.beginCancellation();
      permissionHandler.abortAll();
      if (acpSessionId) {
        const cancel = backend.cancel(acpSessionId);
        await (root?.watchdog ? root.watchdog.wait(cancel) : cancel);
      }
      // Once native work started, only its cancelled stop reason confirms a
      // cancellation. A concurrent natural end_turn must stay completed.
      if (root && activeRoot === root && !root.promptStarted) {
        root.cancelled = true;
      }
      permissionHandler.reset();
      abortController.abort();
      abortController = new AbortController();
    });
    if (root) root.cancellation = cancellation;
    try {
      await cancellation;
    } catch (error) {
      resumeOnFailure?.();
      if (root) root.cancellation = undefined;
      throw error;
    }
  }

  let sessionArchivePromise: Promise<void> | null = null;
  async function requestSessionArchive(reason = 'User terminated') {
    if (delegationRetiring) return;
    if (sessionArchivePromise) return sessionArchivePromise;
    sessionArchivePromise = (async () => {
      userArchiveRequested = true;
      archiveReason = reason;
      shouldExit = true;
      rejectBackendReady(new Error('Session terminated'));
      rejectConfigOptionsReady(new Error('Session terminated'));
      messageQueue.close();
      try {
        await handleAbort();
      } catch (error) {
        logger.debug('[acp] Cancel during archive failed', error);
        activeRoot?.watchdog?.interrupt(new Error('Session terminated'));
      }
    })();
    return sessionArchivePromise;
  }

  session.rpcHandlerManager.registerHandler('abort', handleAbort);
  bindPermissionModeHandler = () => {
    unbindPermissionMetadata?.();
    if (opts.agentName !== 'antigravity') return;
    const boundSession = session;
    const restorePolicy = (metadata: Metadata | null) => {
      if (!metadata || metadata.hostPid !== process.pid || metadata.flavor !== 'antigravity'
        || metadata.lifecycleState === 'archived' || metadata.lifecycleState === 'archiveRequested') invalidateRoleSaveScope();
      if (shouldExit || boundSession !== session || !metadata || !ownsPermissionMetadata(metadata)
        || metadata.lifecycleState === 'archived' || metadata.lifecycleState === 'archiveRequested'
        || hasPermissionPolicy(metadata)) return;
      // Older clients can strip unknown fields when writing activity/title metadata.
      // Only the live worker's RPC changes its policy; restore its published state
      // from this event without reinterpreting the foreign snapshot as consent.
      publishPermissionPolicy();
    };
    boundSession.on?.('metadata-updated', restorePolicy);
    const reconcileAfterConnect = () => {
      if (!shouldExit && boundSession === session) publishPermissionPolicy(true);
    };
    boundSession.on?.('connected', reconcileAfterConnect);
    unbindPermissionMetadata = () => {
      boundSession.off?.('metadata-updated', restorePolicy);
      boundSession.off?.('connected', reconcileAfterConnect);
    };
    // Also cover a first connection that completed before these listeners bound.
    publishPermissionPolicy(true);
    session.rpcHandlerManager.registerHandler('setPermissionMode', async (request: { mode?: unknown }) => {
      const current = boundSession.getMetadata?.();
      if (shouldExit || boundSession !== session || (typeof boundSession.getMetadata === 'function' && !current) || (current && (!ownsPermissionMetadata(current)
        || current.lifecycleState === 'archived' || current.lifecycleState === 'archiveRequested'))) throw new Error('Session worker changed or ended');
      if (request.mode !== 'default' && request.mode !== 'bypassPermissions') throw new Error('Unsupported Antigravity permission mode');
      if (activeScheduledTurn || ephemeralScheduledRun) throw new Error('Scheduled worker permission mode cannot be changed');
      if (readOnlyLocked && request.mode !== 'default') throw new Error('Read-only delegated worker permission mode is locked');
      if (scheduledReadOnlyLocked && request.mode !== 'default') throw new Error('Read-only scheduled worker permission mode is locked');
      if (scheduledPermissionCeiling === 'default' && request.mode !== 'default') throw new Error('Scheduled worker permission mode cannot exceed task ceiling');
      const mode = (readOnlyLocked || scheduledReadOnlyLocked || scheduledPermissionCeiling === 'default')
        ? 'default'
        : 'bypassPermissions';
      permissionModeOverride = mode;
      currentPermissionMode = mode;
      if (readOnlyLocked || scheduledReadOnlyLocked) {
        permissionHandler.setReadOnly(true, metadata.path, readOnlyLocked);
      } else {
        permissionHandler.setReadOnly(false);
      }
      permissionHandler.setPermissionMode(mode);
      publishPermissionPolicy();
      return true;
    });
  };
  bindPermissionModeHandler();
  if (opts.agentName === 'antigravity') session.rpcHandlerManager.registerHandler('setAcpConfig', async (request: { model?: string; effort?: string | null }) => serializeConfig(async () => {
    if (shouldExit || !acpSessionId || thinking || activeRoot) throw new Error('Session must be idle to change configuration');
    if (request.model !== undefined) {
      if (typeof request.model !== 'string' || !modelSelector?.options.some(option => option.code === request.model)) throw new Error('Unknown model');
      await switchModelIfRequested(request.model);
      if (modelSelector?.currentCode !== request.model) throw new Error('Model change was not confirmed');
      currentModel = request.model;
    }
    if (request.effort !== undefined && request.effort !== null && typeof request.effort !== 'string') throw new Error('Invalid effort');
    await switchEffortIfRequested(request.effort);
    return { configOptions: configSnapshot };
  }));

  bindDelegationHandlers = () => {
    if (opts.agentName !== 'antigravity') return;
    const boundSession = session;
    const requireWorker = () => {
      const current = boundSession.getMetadata?.();
      if (shouldExit || boundSession !== session || !current || !ownsPermissionMetadata(current)
        || current.lifecycleState === 'archived' || current.lifecycleState === 'archiveRequested') throw new Error('Session worker changed or ended');
      return current;
    };
    const requireDelegatedOwner = (candidate?: Metadata) => {
      const live = requireWorker();
      const current = candidate ?? live;
      if (current.hostPid !== process.pid) throw new Error('Session worker changed or ended');
      if (!delegatedLaunch || !current.delegatedTask || current.delegatedTask.taskId !== delegatedLaunch.taskId
        || current.delegatedTask.parentSessionId !== delegatedLaunch.parentSessionId || current.parentSessionId !== delegatedLaunch.parentSessionId) throw new Error('Only the bound delegated task worker can prepare or cancel delegation');
      if (current.application) throw new Error('Application-bound sessions cannot prepare delegation');
      return current;
    };
    boundSession.rpcHandlerManager.registerHandler('delegation-context', async () => {
      const current = requireWorker();
      return { agent: 'antigravity', ...effectiveDelegationContext(), hostPid: process.pid,
        lifecycleState: current.lifecycleState ?? 'running' };
    });
    const prepareConfiguration = async (request: { model?: string; effort?: string; permissionMode: string; readOnly?: boolean }, requireOwner: (candidate?: Metadata) => void) => {
      if (!request || (request.model !== undefined && (typeof request.model !== 'string' || !request.model.trim()))
        || (request.effort !== undefined && (typeof request.effort !== 'string' || !request.effort.trim()))
        || (request.readOnly !== undefined && typeof request.readOnly !== 'boolean')
        || (request.permissionMode !== 'default' && request.permissionMode !== 'bypassPermissions')) throw new Error('Invalid delegation configuration');
      if (request.readOnly === true && request.permissionMode !== 'default') {
        throw new Error('Read-only delegation requires default ACP permission mode');
      }
      if (readOnlyLocked && (request.readOnly !== true || request.permissionMode !== 'default')) {
        throw new Error('Read-only delegated worker cannot disable read-only enforcement');
      }
      const readOnly = readOnlyLocked || request.readOnly === true;
      const permissionMode: 'default' | 'bypassPermissions' = readOnly
        ? 'default'
        : 'bypassPermissions';
      requireOwner();
      let timeout: NodeJS.Timeout | undefined;
      try {
        await Promise.race([backendReady, new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Timed out waiting for ACP model catalog')), MODEL_CATALOG_TIMEOUT_MS);
        })]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
      return serializeConfig(async () => {
        const requireIdle = () => {
          requireOwner();
          if (shouldExit || !acpSessionId || thinking || activeRoot || pendingInputCount || messageQueue.size() || session.hasPendingUserInputs?.() || session.getCurrentRootTurnId?.()
          ) throw new Error('Session must be idle to prepare delegation');
        };
        requireIdle();
        if (!modelSelector) throw new Error('Native model configuration is unavailable');
        const model = request.model === undefined ? modelSelector.currentCode : resolveDelegationCode(modelSelector.options, request.model, 'model');
        if (!model || !modelSelector.options.some(option => option.code === model)) throw new Error('Current native model configuration is unavailable');
        await switchModelIfRequested(model);
        if (modelSelector?.currentCode !== model) throw new Error('Model change was not confirmed');
        const effort = request.effort === undefined ? undefined : resolveDelegationCode(effortSelector?.options ?? [], request.effort, 'reasoning effort');
        await switchEffortIfRequested(effort);
        if (effort && effortSelector?.currentCode !== effort) throw new Error('Reasoning effort change was not confirmed');
        requireIdle();
        const actualEffort = effortSelector?.currentCode;
        if (effortSelector && (!actualEffort || !effortSelector.options.some(option => option.code === actualEffort))) {
          throw new Error('Current native reasoning effort configuration is unavailable');
        }
        const previousPolicy = permissionModeOverride;
        permissionModeOverride = permissionMode;
        let invalidated = false;
        try {
          await boundSession.updateMetadataAndAwait(current => {
            try { requireIdle(); } catch { invalidated = true; }
            try { requireOwner(current); } catch { invalidated = true; }
            if (invalidated || current.hostPid !== process.pid || current.flavor !== 'antigravity'
              || current.application
              || current.lifecycleState === 'archived' || current.lifecycleState === 'archiveRequested') {
              invalidated = true;
              return current;
            }
            const merged = { ...mergeAcpSessionConfigIntoMetadata(current, { configOptions: configSnapshot }),
              capabilities: { ...current.capabilities, acpPermissionPolicy: true, ...(steerSupported ? { steer: true } : {}) }, acpPermissionMode: permissionMode };
            if (readOnly) {
              return { ...merged, delegatedReadOnly: true };
            }
            const { delegatedReadOnly: _cleared, ...withoutReadOnly } = merged;
            return withoutReadOnly;
          });
          if (invalidated) throw new Error('Delegated worker changed or became busy while preparing configuration');
          requireIdle();
          const acknowledged = boundSession.getMetadata();
          if (acknowledged?.currentModelCode !== model || acknowledged.currentThoughtLevelCode !== actualEffort
            || acknowledged.acpPermissionMode !== permissionMode || (readOnly && acknowledged.delegatedReadOnly !== true)
            || (!readOnly && acknowledged.delegatedReadOnly === true)
            || modelSelector?.currentCode !== model || effortSelector?.currentCode !== actualEffort) throw new Error('Delegation configuration metadata was not acknowledged');
        } catch (error) {
          permissionModeOverride = previousPolicy;
          publishPermissionPolicy();
          throw error;
        }
        currentPermissionMode = permissionMode;
        permissionHandler.setReadOnly(readOnly, metadata.path, readOnlyLocked);
        permissionHandler.setPermissionMode(permissionMode);
        currentModel = model;
        return { model, permissionMode, ...(actualEffort ? { effort: actualEffort } : {}), ...(readOnly ? { readOnly: true as const } : {}) };
      });
    };
    boundSession.rpcHandlerManager.registerHandler('delegation-prepare', async (request: { model?: string; effort?: string; permissionMode: string; readOnly?: boolean }) => {
      const { permissionMode: _permissionMode, ...result } = await prepareConfiguration(request, requireDelegatedOwner);
      return result;
    });
    boundSession.rpcHandlerManager.registerHandler('conversation-prepare', createConversationPreparation({
      agent: 'antigravity', sessionId: () => boundSession.sessionId,
      metadata: () => boundSession === session && !shouldExit ? boundSession.getMetadata() ?? null : null,
      prepare: async (request, assertCurrent) => {
        if (readOnlyLocked) throw new Error('Read-only delegated worker cannot accept interactive conversation preparation');
        const config = await prepareConfiguration(request, assertCurrent);
        // Catalog and command events can queue writes while the configuration
        // ACK is in flight. Drain them before the daemon snapshots its guard.
        await boundSession.awaitPendingMetadata();
        assertCurrent();
        return config;
      },
    }));
    boundSession.rpcHandlerManager.registerHandler('delegation-abort', async (request: { expectedTurnId?: string; localId: string }) => {
      if (!request || typeof request.localId !== 'string' || !request.localId
        || (request.expectedTurnId !== undefined && (typeof request.expectedTurnId !== 'string' || !request.expectedTurnId))) throw new Error('Invalid delegation cancellation');
      requireDelegatedOwner();
      if (!request.localId.startsWith(`delegation:${delegatedLaunch!.taskId}:`)) throw new Error('Delegated task does not own this session input');
      if (messageQueue.removeByLocalId(request.localId)) {
        session.acknowledgeCancelledUserInput(request.localId);
        return { queuedCancelled: true };
      }
      const root = activeRoot;
      const actualTurnId = session.getCurrentRootTurnId?.();
      if (!root || root.localIds.length !== 1 || root.localIds[0] !== request.localId || !root.turnId || actualTurnId !== root.turnId
        || request.expectedTurnId !== root.turnId) throw new Error('Delegated turn does not match the current root turn');
      await handleAbort();
      return { cancelled: root.cancelled };
    });
    const retire = createDelegationRetireHandler({
      launch: delegatedLaunch,
      state: () => ({ metadata: boundSession === session ? boundSession.getMetadata() ?? null : null,
        queueSize: messageQueue.size(), pendingInputs: pendingInputCount > 0 || !!boundSession.hasPendingUserInputs?.(),
        activeRootTurnId: boundSession.getCurrentRootTurnId?.() ?? activeRoot?.turnId ?? null, thinking }),
      canRetire: request => boundSession.canRetireDelegation(request),
      retire: () => {
        // Fence new input and preparation before the RPC ACK. A protected final
        // receipt proves the native root ended, so do not issue a new cancel.
        delegationRetiring = true;
        boundSession.beginDelegationRetirement();
        archiveReason = 'Delegated task finished';
        shouldExit = true;
        messageQueue.close();
      },
    });
    boundSession.rpcHandlerManager.registerHandler('delegation-retire', async request => retire(request));
    boundSession.declareDelegationSupport('antigravity');
  };
  bindDelegationHandlers();

  // A delegated child may receive its configuration as soon as this webhook
  // resolves. Publish only after its ownership/configuration RPCs exist.
  if (delegatedLaunch) await reportSessionStarted();

  registerSessionTitleWorker(session, 'acp');

  archiveCurrentSession = (reason?: string) => {
    setTimeout(() => {
      void requestSessionArchive(reason || 'Requested by user');
    }, 100);
  };

  registerKillSessionHandler(session.rpcHandlerManager, () => requestSessionArchive());
  archivedBinder = createSessionArchivedBinder({
    getCurrentSession: () => session,
    // A restored archived snapshot can be echoed by the server during
    // session/load. Never swallow a subsequent user archive after readiness.
    isSuppressed: () => delegationRetiring || (reconnectPending && !!reconnect
      && sameAntigravityArchive(reconnect.metadata, session.getMetadata())),
    onArchived: () => {
      logger.debug(`[${opts.agentName}] Session archived from web/mobile, shutting down...`);
      void requestSessionArchive('Archived from app');
    },
  });
  archivedBinder.bind();

  const assertCanSteer = (expectedTurnId: string): void => {
    if (shouldExit || !acpSessionId || !steerSupported) {
      throw new Error('Steering is unavailable for this ACP session.');
    }
    const root = activeRoot;
    const currentTurnId = session.getCurrentRootTurnId?.() ?? root?.turnId;
    if (!root || !root.promptStarted || root.cancelled || root.cancellation || !root.turnId
      || root.turnId !== expectedTurnId || currentTurnId !== expectedTurnId) {
      throw new Error('The active turn changed before steering could be applied.');
    }
    if (permissionHandler.hasPendingRequests()) {
      throw new Error('Cannot steer while waiting for a permission or question answer. Respond to the prompt first.');
    }
  };
  const steerHandler = createAcpSteerHandler({
    assertCanSteer,
    steerTurn: async (text, expectedTurnId, images) => {
      assertCanSteer(expectedTurnId);
      await backend.steerPrompt(acpSessionId!, text, images);
      activeRoot?.watchdog?.touch();
      return { turnId: expectedTurnId };
    },
    sendMessage: (envelope) => session.sendSessionProtocolMessage(envelope),
    uploadImageAttachment: (filePath) => session.uploadImageAttachment(filePath),
  });
  bindSteerHandler = () => {
    if (!steerSupported) return;
    session.rpcHandlerManager.registerHandler<AcpSteerRequest, AcpSteerResponse>('steer', steerHandler);
  };

  let ephemeralIdleTimer: NodeJS.Timeout | undefined;
  const clearEphemeralIdleTimer = () => {
    if (ephemeralIdleTimer) {
      clearTimeout(ephemeralIdleTimer);
      ephemeralIdleTimer = undefined;
    }
  };

  try {
    try {
      const started = await backend.startSession();
      acpSessionId = started.sessionId;
      steerSupported = backend.supportsSteer?.() === true;
      if (reconnect && started.resumableSessionId !== opts.resumeSessionId) {
        throw new Error('Antigravity did not confirm the original conversation');
      }
      if (started.resumableSessionId && !delegatedLaunch) {
        metadata.antigravitySessionId = started.resumableSessionId;
        if (response) {
          const synced = await session.updateMetadataAndVerify(current => {
            if (reconnect) {
              try { assertAntigravityBinding(reconnect.metadata, current, settings.machineId!, sameAntigravityArchive(reconnect.metadata, current)); }
              catch { return current; }
            }
            if (current.hostPid !== (reconnect?.metadata.hostPid ?? process.pid)
              || ((current.lifecycleState === 'archiveRequested' || current.lifecycleState === 'archived')
                && (!reconnect || !sameAntigravityArchive(reconnect.metadata, current)))
              || (current.antigravitySessionId && current.antigravitySessionId !== started.resumableSessionId)) return current;
            return {
              ...current, ...metadata,
              ...(current.summary ? { summary: current.summary } : {}),
              capabilities: { ...current.capabilities, ...metadata.capabilities, steer: steerSupported },
              archivedBy: undefined, archiveReason: undefined,
            };
          }, { timeoutMs: 15_000 });
          const saved = session.getMetadata();
          if (!synced || saved?.antigravitySessionId !== started.resumableSessionId || saved.hostPid !== process.pid
            || saved.lifecycleState !== 'running' || saved.machineId !== metadata.machineId || saved.path !== metadata.path
            || saved.antigravityScheduledPermission !== metadata.antigravityScheduledPermission) throw new Error('Antigravity session binding was not acknowledged');
        }
      }
      if (steerSupported) {
        bindSteerHandler?.();
        publishPermissionPolicy(true);
      }
      updateBackendReady();
      if (independent) {
        await reportSessionStarted(await prepareIndependent());
      } else if (!delegatedLaunch && opts.agentName === 'antigravity' && (botInitialModel || botInitialEffort)) {
        const waitInitialReady = async (promise: Promise<void>) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              promise,
              new Promise<void>((resolveWait) => {
                timer = setTimeout(resolveWait, 10_000);
              }),
            ]);
          } finally {
            if (timer) clearTimeout(timer);
          }
        };
        try {
          if (!modelSelector && !legacyModels) {
            await waitInitialReady(backendReady);
          }
          if (!configOptionsReceived && (botInitialEffort || !modelSelector)) {
            await waitInitialReady(configOptionsReady);
          }
          await serializeConfig(async () => {
            if (botInitialModel) await switchModelIfRequested(botInitialModel);
            if (botInitialEffort) await switchEffortIfRequested(botInitialEffort);
          });
          const readActiveModel = () => modelSelector?.currentCode ?? legacyModels?.currentModelId ?? currentModel;
          currentModel = readActiveModel();
        } catch (error) {
          logger.debug('[antigravity] Failed to apply Bot initial model/effort:', error);
        }
      }
    } catch (error) {
      if (independent) await reportSessionStarted(selectionError(error));
      else if (deferSessionStarted && opts.startedBy === 'daemon') await reportSessionStarted(undefined, reconnect
        ? 'Could not restore the original Antigravity session.' : 'Could not start the Antigravity session.');
      await session.failScheduledProcessorStartup?.().catch(() => {});
      throw error;
    }
    if (reconnectPending) {
      // Only the winner of the metadata compare-and-swap owns shared approvals.
      permissionHandler.reset('Previous CLI process exited before responding');
      reconnectPending = false;
      session.keepAlive(thinking, 'remote');
    }
    session.processorReady?.();
    session.sendSessionEvent({ type: 'ready' });
    if (deferSessionStarted) {
      // Flush the initial `ready` event and drain startup metadata writes before
      // reporting `/session-started`, so the daemon's `/deliver` seq/metadataVersion
      // fences observe a settled session rather than racing startup churn.
      if (initialScheduledPermission || ephemeralScheduledRun || reconnect) {
        await session.flushOutboxAndAwait?.(10_000).catch(() => {});
        await session.awaitPendingMetadata?.().catch(() => {});
      }
      await reportSessionStarted();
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

    if (ephemeralScheduledRun) {
      const parsedIdleTimeout = Number(process.env.HAPPY_SCHEDULED_EPHEMERAL_IDLE_TIMEOUT_MS);
      const idleTimeoutMs = Number.isFinite(parsedIdleTimeout) && parsedIdleTimeout > 0 ? parsedIdleTimeout : 90_000;
      ephemeralIdleTimer = setTimeout(() => {
        if (shouldExit || activeRoot || messageQueue.size() > 0 || pendingInputCount > 0 || session.hasPendingUserInputs?.()) {
          return;
        }
        logger.debug(`[${opts.agentName}] Ephemeral scheduled worker received no prompt within ${idleTimeoutMs}ms; exiting cleanly without archiving`);
        scheduledEphemeralExiting = true;
        shouldExit = true;
        messageQueue.close();
      }, idleTimeoutMs);
      ephemeralIdleTimer.unref?.();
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
      clearEphemeralIdleTimer();

      if (!acpSessionId) {
        throw new Error('ACP session is not started');
      }

      logAcp('incoming', `Incoming prompt: ${formatUnknownForConsole(batch.message, ACP_EVENT_PREVIEW_CHARS)}`);
      const root: AcpRootTurn = { localIds: batch.localIds ?? [], cancelled: false, promptStarted: false };
      activeRoot = root;
      const startedEnvelopes = sessionManager.startTurn(batch.localIds);
      root.turnId = startedEnvelopes.find(envelope => envelope.ev.t === 'turn-start')?.turn;
      sendEnvelopes(startedEnvelopes);
      const endScheduledDispatch = batch.mode.scheduledRun ? session.beginScheduledTurnDispatch?.() : undefined;
      const suppressAutoResumeTurnNotification = isDelegatedAcpChild
        || Boolean(batch.mode.scheduledRun)
        || ephemeralScheduledRun
        || Boolean(initialScheduledPermission);
      let scheduledPreviousModel: string | null | undefined = undefined;
      let scheduledPreviousEffort: string | null | undefined = undefined;
      let scheduledModelEffortChanged = false;
      const restoreScheduledPermissions = () => {
        if (!activeScheduledTurn) return;
        activeScheduledTurn = false;
        if (!readOnlyLocked) {
          if (scheduledReadOnlyLocked) {
            permissionHandler.setReadOnly(true, metadata.path, false);
            permissionHandler.setPermissionMode('default');
          } else {
            permissionHandler.setReadOnly(false);
            const restoredMode = scheduledPermissionCeiling === 'default'
              ? 'default'
              : (permissionModeOverride ?? (currentPermissionMode === 'bypassPermissions' ? 'bypassPermissions' : 'default'));
            permissionHandler.setPermissionMode(restoredMode);
          }
        }
        publishPermissionPolicy();
      };
      const restoreScheduledModelEffort = async () => {
        if (!scheduledModelEffortChanged || ephemeralScheduledRun || shouldExit || scheduledEphemeralExiting || !acpSessionId) return;
        scheduledModelEffortChanged = false;
        try {
          await serializeConfig(async () => {
            if (shouldExit || scheduledEphemeralExiting || !acpSessionId) return;
            if (scheduledPreviousModel && (modelSelector?.currentCode ?? legacyModels?.currentModelId) !== scheduledPreviousModel) {
              await switchModelIfRequested(scheduledPreviousModel);
            }
            if (scheduledPreviousEffort && effortSelector?.currentCode !== scheduledPreviousEffort) {
              await switchEffortIfRequested(scheduledPreviousEffort);
            }
          });
        } catch (restoreError) {
          logger.debug(`[${opts.agentName}] Failed to restore interactive model/effort after scheduled turn:`, restoreError);
        }
      };
      const maybeExitEphemeralScheduledRun = (): boolean => {
        if (!ephemeralScheduledRun || !batch.mode.scheduledRun || userArchiveRequested) return false;
        if (messageQueue.size() > 0 || pendingInputCount > 0 || session.hasPendingUserInputs?.()) return false;
        scheduledEphemeralExiting = true;
        shouldExit = true;
        messageQueue.close();
        return true;
      };
      if (batch.mode.attachmentError) {
        sendEnvelopes(sessionManager.mapMessage({ type: 'model-output', textDelta: batch.mode.attachmentError }));
        sendEnvelopes(sessionManager.endTurn('failed'));
        if (!suppressAutoResumeTurnNotification) {
          const classified = classifyAutoResumeError(`AcpImagePromptError: ${batch.mode.attachmentError}`);
          void notifyDaemonSessionTurnFailed({
            sessionId: session.sessionId,
            workerPid: process.pid,
            ...(root.turnId ? { turnId: root.turnId } : {}),
            updatedAt: Date.now(),
            retryable: classified.retryable,
            errorCode: classified.errorCode,
            reason: classified.reason,
          });
        }
        session.sendSessionEvent({ type: 'ready' });
        endScheduledDispatch?.();
        activeRoot = null;
        if (maybeExitEphemeralScheduledRun()) {
          break;
        }
        continue;
      }
      const formatWatchdogMinutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));
      const watchdog = createTurnWatchdog(notice => {
        const subject = notice.tool ? `${agentDisplayName} (${notice.tool})` : agentDisplayName;
        const warnMinutes = formatWatchdogMinutes(notice.warningMs);
        const stallMinutes = formatWatchdogMinutes(notice.inactivityMs);
        const message = notice.longRunningTool
          ? `${subject} 已持续 ${warnMinutes} 分钟未收到新进展（长耗时命令或定时等待期间可能不会实时回传输出）。如确认卡住可点击停止，连续 ${stallMinutes} 分钟无进展将自动停止。`
          : `${subject} 已有 ${warnMinutes} 分钟没有新进展。可检查执行设备上的权限弹窗，或点击停止。连续 ${stallMinutes} 分钟无进展将自动停止。`;
        session.sendSessionEvent({ type: 'message', message });
      }, stall => {
        root.stalled = true;
        const subject = stall.longRunningTool && stall.tool ? `${agentDisplayName} (${stall.tool})` : agentDisplayName;
        const stallMinutes = formatWatchdogMinutes(stall.inactivityMs);
        session.sendSessionEvent({ type: 'message', message: `${subject} 连续 ${stallMinutes} 分钟没有新进展，正在停止本轮任务。` });
        void handleAbort().catch(error => watchdog.interrupt(error));
      });
      root.watchdog = watchdog;
      try {
        await watchdog.wait(serializeConfig(async () => {
          if (batch.mode.scheduledRun && opts.agentName === 'antigravity') {
            activeScheduledTurn = true;
            const waitWithTimeout = async (promise: Promise<void>, message: string) => {
              let readyTimer: NodeJS.Timeout | undefined;
              try {
                await Promise.race([
                  promise,
                  new Promise<never>((_, reject) => {
                    readyTimer = setTimeout(() => reject(new Error(message)), 30_000);
                  }),
                ]);
              } finally {
                if (readyTimer) clearTimeout(readyTimer);
              }
            };
            const needsConfigOptionsForModel = Boolean(
              batch.mode.model
              && !modelSelector
              && (!legacyModels || !legacyModels.availableModels.some(option => option.modelId === batch.mode.model)),
            );
            if (!configOptionsReceived && (Boolean(batch.mode.effort && !effortSelector) || needsConfigOptionsForModel)) {
              await waitWithTimeout(configOptionsReady, 'Timed out waiting for ACP config options');
            }
            if (batch.mode.model && !modelSelector && !legacyModels) {
              await waitWithTimeout(backendReady, 'Timed out waiting for ACP model catalog');
            }
            if (readOnlyLocked || scheduledReadOnlyLocked || batch.mode.scheduledReadOnly) {
              permissionHandler.setReadOnly(true, metadata.path, readOnlyLocked);
            } else {
              permissionHandler.setReadOnly(false);
              const turnMode = scheduledPermissionCeiling === 'default'
                ? 'default'
                : (batch.mode.permissionMode === 'bypassPermissions' ? 'bypassPermissions' : 'default');
              permissionHandler.setPermissionMode(turnMode);
            }
            publishPermissionPolicy();
            if (!ephemeralScheduledRun && (batch.mode.model || batch.mode.effort)) {
              scheduledPreviousModel = modelSelector?.currentCode ?? legacyModels?.currentModelId ?? null;
              scheduledPreviousEffort = effortSelector?.currentCode ?? null;
            }
          } else if (opts.agentName === 'antigravity' || (typeof batch.mode.permissionMode === 'string' && batch.mode.permissionMode.length > 0)) {
            await switchPermissionModeIfRequested(batch.mode.permissionMode ?? 'default');
          }
          if (typeof batch.mode.model === 'string' && batch.mode.model.length > 0) {
            await switchModelIfRequested(batch.mode.model);
            if ((opts.agentName === 'antigravity' || independent) && (modelSelector?.currentCode ?? legacyModels?.currentModelId) !== batch.mode.model) throw new Error('Model change was not confirmed');
            if (batch.mode.scheduledRun && opts.agentName === 'antigravity' && !ephemeralScheduledRun) {
              scheduledModelEffortChanged = true;
            }
          }
          if (opts.agentName === 'antigravity' || independent) {
            await switchEffortIfRequested(batch.mode.effort);
            if (batch.mode.effort && batch.mode.scheduledRun && opts.agentName === 'antigravity' && !ephemeralScheduledRun) {
              scheduledModelEffortChanged = true;
            }
          }
        }));
        if (root.cancellation) await watchdog.wait(root.cancellation.catch(() => {}));
        // Load Steward Bot context & global PLAYBOOK.md BEFORE marking promptStarted so an abort during disk read cleanly cancels the turn.
        const stewardBotUpdate = !root.cancelled ? await watchdog.wait(stewardBotPrompt.getUpdate()) : undefined;
        const globalPlaybookUpdate = !root.cancelled ? await watchdog.wait(globalPlaybookPrompt.getUpdate()) : undefined;
        if (root.cancellation) await watchdog.wait(root.cancellation.catch(() => {}));
        if (!root.cancelled) {
          root.promptStarted = true;
          const images = (batch.attachments ?? []).filter((a): a is ImageAttachment => !isMediaAttachment(a));
          const systemInstructions = !appendSystemPromptInjected && batch.mode.appendSystemPrompt?.trim()
            ? batch.mode.appendSystemPrompt.trim()
            : undefined;
          const discovery = delegationPrompt.getPrompt();
          const promptParts: string[] = [];
          if (systemInstructions) {
            promptParts.push(`<happy-system-instructions>\n${systemInstructions}\n</happy-system-instructions>`);
          }
          if (globalPlaybookUpdate) {
            promptParts.push(globalPlaybookUpdate.prompt);
          }
          if (stewardBotUpdate) {
            promptParts.push(stewardBotUpdate.prompt);
          }
          promptParts.push(batch.message);
          if (discovery) {
            promptParts.push(`<happy-delegation-discovery>\n${discovery}\n</happy-delegation-discovery>`);
          }
          const prompt = promptParts.join('\n\n');
          await watchdog.wait(backend.sendPrompt(acpSessionId, prompt, images));
          if (systemInstructions) appendSystemPromptInjected = true;
          delegationPrompt.markPromptSent();
          if (globalPlaybookUpdate && !root.cancelled) globalPlaybookPrompt.markSent(globalPlaybookUpdate.hash);
          if (stewardBotUpdate && !root.cancelled) stewardBotPrompt.markSent(stewardBotUpdate.hash);
        }
        if (root.cancellation) await watchdog.wait(root.cancellation.catch(() => {}));
        restoreScheduledPermissions();
        await restoreScheduledModelEffort();
        const turnOutcome = root.cancelled ? (root.stalled ? 'failed' : 'cancelled') : 'completed';
        sendEnvelopes(sessionManager.endTurn(turnOutcome));
        if (!suppressAutoResumeTurnNotification) {
          if (turnOutcome === 'completed') {
            void notifyDaemonSessionTurnCompleted({
              sessionId: session.sessionId,
              workerPid: process.pid,
              ...(root.turnId ? { turnId: root.turnId } : {}),
              updatedAt: Date.now(),
            });
          } else if (turnOutcome === 'failed') {
            const classified = classifyAutoResumeError('ACP worker stalled: 没有新进展');
            void notifyDaemonSessionTurnFailed({
              sessionId: session.sessionId,
              workerPid: process.pid,
              ...(root.turnId ? { turnId: root.turnId } : {}),
              updatedAt: Date.now(),
              retryable: classified.retryable,
              errorCode: classified.errorCode,
              reason: classified.reason,
            });
          }
        }
        session.sendSessionEvent({ type: 'ready' });
        let completionPushPromise: Promise<void> | void = undefined;
        if (!root.cancelled && !isDelegatedAcpChild && root.promptStarted && pendingInputCount === 0 && messageQueue.queue.length === 0) {
          try {
            completionPushPromise = api.push().sendSessionNotification({
              kind: 'done',
              metadata: session.getMetadata(),
              data: {
                sessionId: session.sessionId,
                type: 'ready',
                provider: opts.agentName,
              },
            });
          } catch (pushError) {
            logger.debug(`[acp] Failed to send ready push for ${opts.agentName}:`, pushError);
          }
        }
        if (verbose) {
          logAcp('muted', `Outgoing prompt completion from ${opts.agentName}`);
        }
        if (maybeExitEphemeralScheduledRun()) {
          if (completionPushPromise) {
            let pushTimer: NodeJS.Timeout | undefined;
            try {
              await Promise.race([
                Promise.resolve(completionPushPromise).catch(() => {}),
                new Promise<void>(resolve => {
                  pushTimer = setTimeout(resolve, 5_000);
                  pushTimer.unref?.();
                }),
              ]);
            } finally {
              if (pushTimer) clearTimeout(pushTimer);
            }
          }
          break;
        }
      } catch (error) {
        const rawErrMsg = error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error);
        if (!shouldExit && !watchdog.failed && (error instanceof AcpImagePromptError || !root.promptStarted)) {
          restoreScheduledPermissions();
          await restoreScheduledModelEffort();
          sendEnvelopes(sessionManager.mapMessage({ type: 'model-output', textDelta: error instanceof Error ? error.message : String(error) }));
          sendEnvelopes(sessionManager.endTurn('failed'));
          if (!suppressAutoResumeTurnNotification) {
            const classified = classifyAutoResumeError(rawErrMsg);
            void notifyDaemonSessionTurnFailed({
              sessionId: session.sessionId,
              workerPid: process.pid,
              ...(root.turnId ? { turnId: root.turnId } : {}),
              updatedAt: Date.now(),
              retryable: classified.retryable,
              errorCode: classified.errorCode,
              reason: classified.reason,
            });
          }
          session.sendSessionEvent({ type: 'ready' });
          if (maybeExitEphemeralScheduledRun()) {
            break;
          }
          continue;
        }
        if (watchdog.failed && !shouldExit) {
          archiveReason = 'ACP worker unresponsive';
          session.sendSessionEvent({ type: 'message', message: `${agentDisplayName} 未能确认停止，本次会话将关闭。请新建会话继续。` });
        } else if (batch.attachments?.length) {
          sendEnvelopes(sessionManager.mapMessage({ type: 'model-output', textDelta: `${agentDisplayName} could not process this image message. Please retry.` }));
        }
        sendEnvelopes(sessionManager.endTurn('failed'));
        if (!suppressAutoResumeTurnNotification) {
          const classified = classifyAutoResumeError(watchdog.failed ? 'ACP worker unresponsive' : rawErrMsg);
          await notifyDaemonSessionTurnFailed({
            sessionId: session.sessionId,
            workerPid: process.pid,
            ...(root.turnId ? { turnId: root.turnId } : {}),
            updatedAt: Date.now(),
            retryable: classified.retryable,
            errorCode: classified.errorCode,
            reason: classified.reason,
          });
        }
        logAcp('error', `Prompt error from ${opts.agentName}: ${error instanceof Error ? error.message : String(error)}`);
        if (ephemeralScheduledRun && batch.mode.scheduledRun && !userArchiveRequested) {
          scheduledEphemeralExiting = true;
        }
        throw error;
      } finally {
        watchdog.close();
        restoreScheduledPermissions();
        await restoreScheduledModelEffort();
        endScheduledDispatch?.();
        if (thinking) {
          thinking = false;
          session.keepAlive(false, 'remote');
        }
        if (activeRoot === root) activeRoot = null;
      }
    }
  } finally {
    shouldExit = true;
    clearEphemeralIdleTimer();
    rejectBackendReady(new Error('ACP runner shutting down'));
    rejectConfigOptionsReady(new Error('ACP runner shutting down'));
    unbindPermissionMetadata?.();
    archivedBinder?.unbind();
    pendingImages = [];
    clearInterval(keepAliveInterval);
    reconnectionHandle?.cancel();

    try {
      if (!reconnectPending) permissionHandler.reset();
    } catch (error) {
      logger.debug(`[${opts.agentName}] Failed to reset permission handler:`, error);
    }

    backend.offMessage?.(onBackendMessage);
    if (delegationRetiring) {
      const succeeded = await finishDelegationRetirement([
        { name: 'backend', run: () => backend.dispose() },
        { name: 'bridge', run: () => happyServer.stop() },
        { name: 'archive', run: async () => {
          await session.updateMetadataAndAwait(meta => ({ ...meta, lifecycleState: 'archived',
            lifecycleStateSince: Date.now(), archivedBy: 'cli', archiveReason }));
          if (session.getMetadata()?.lifecycleState !== 'archived') throw new Error('Delegated worker archive was not acknowledged');
        } },
        { name: 'session-death', run: () => session.sendSessionDeath() },
        { name: 'outbox', run: () => session.flush() },
        { name: 'session', run: () => session.close() },
        { name: 'skill-isolation', run: () => cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir) },
      ], (step, error) => logger.debug(`[${opts.agentName}] Delegation retirement ${step} failed`, error));
      return process.exit(succeeded ? 0 : 1);
    }
    try {
      await backend.dispose();
    } catch (error) {
      // Failure to confirm a child exit must not strand the failed turn in the outbox.
      logger.debug(`[${opts.agentName}] Failed to dispose ACP backend:`, error);
    }
    await cleanupBotSkillIsolationDir(botSkillIsolation?.isolationDir).catch(() => undefined);

    try {
      happyServer.stop();
    } catch (error) {
      logger.debug(`[${opts.agentName}] Failed to stop Happy MCP server:`, error);
    }

    try {
      if (!scheduledEphemeralExiting && !reconnectPending) {
        session.updateMetadata((currentMetadata) => ({
          ...currentMetadata,
          lifecycleState: 'archived',
          lifecycleStateSince: Date.now(),
          archivedBy: 'cli',
          archiveReason,
        }));
      }
      if (!reconnectPending) session.sendSessionDeath();
      await session.flush();
      await session.close();
    } catch (error) {
      logger.debug(`[${opts.agentName}] Session close failed:`, error);
    }
  }
}
