import type { AgentState } from './types';

// Completed approvals are a working cache, not the durable tool-message history.
// Bound entry count, per-entry arguments, and total UTF-8 bytes so session-list
// snapshots stay compact even for sessions with many large file approvals.
export const MAX_COMPLETED_AGENT_REQUESTS = 50;
export const MAX_COMPLETED_AGENT_REQUEST_BYTES = 16 * 1024;
export const MAX_COMPLETED_AGENT_ARGUMENT_BYTES = 512;

const COMPACT_ARGUMENT_KEYS = [
  'path', 'file_path', 'Path', 'TargetFile', 'filePath',
  'directory', 'DirectoryPath', 'command', 'CommandLine',
  'url', 'Url', 'query', 'Query',
] as const;

const timestamp = (value: number): number => Number.isFinite(value) ? value : 0;

function jsonBytes(value: unknown): number {
  const encoded = JSON.stringify(value);
  return encoded === undefined ? 0 : Buffer.byteLength(encoded, 'utf8');
}

/**
 * Compact oversized completed-approval arguments without mutating any field value.
 *
 * App reducers merge `completedRequests[id].arguments` on top of durable tool-call
 * inputs (`{ ...nextInput, ...existingInput }`), so storing truncated strings under
 * original argument keys would overwrite full commands/paths in the transcript UI.
 * Only retain whitelisted locator keys whose exact original value fits verbatim.
 */
export function compactCompletedArguments(argumentsValue: unknown): unknown {
  if (argumentsValue === undefined || argumentsValue === null) return argumentsValue;
  const encoded = JSON.stringify(argumentsValue);
  if (encoded === undefined) return undefined;
  if (Buffer.byteLength(encoded, 'utf8') <= MAX_COMPLETED_AGENT_ARGUMENT_BYTES) return argumentsValue;

  if (typeof argumentsValue === 'object' && !Array.isArray(argumentsValue)) {
    const record = argumentsValue as Record<string, unknown>;
    const summary: Record<string, string | number | boolean> = {};
    let usedBytes = 2; // {}
    for (const key of COMPACT_ARGUMENT_KEYS) {
      if (!Object.hasOwn(record, key)) continue;
      const value = record[key];
      const keyPrefixBytes = (usedBytes > 2 ? 1 : 0) + jsonBytes(key) + 1; // [,] + "key":
      const remaining = MAX_COMPLETED_AGENT_ARGUMENT_BYTES - usedBytes - keyPrefixBytes;
      if (remaining <= 0) continue;
      if (typeof value === 'boolean'
        || (typeof value === 'number' && Number.isFinite(value))
        || typeof value === 'string') {
        const valueBytes = jsonBytes(value);
        if (valueBytes <= remaining) {
          summary[key] = value;
          usedBytes += keyPrefixBytes + valueBytes;
        }
      }
    }
    return summary;
  }

  return {};
}

export function compactAgentState(state: AgentState): AgentState {
  const completed = state.completedRequests;
  if (!completed) return state;

  let mutated = false;
  const entries = Object.entries(completed).map(([id, request]) => {
    const compactedArguments = compactCompletedArguments(request.arguments);
    const compactedRequest = compactedArguments === request.arguments
      ? request
      : (mutated = true, { ...request, arguments: compactedArguments });
    return {
      id,
      request: compactedRequest,
      // Include JSON escaping in keys/arguments as well as the member's colon.
      bytes: Buffer.byteLength(JSON.stringify(id), 'utf8') + 1 + Buffer.byteLength(JSON.stringify(compactedRequest), 'utf8'),
    };
  });
  const bytes = 2 + entries.reduce((sum, entry) => sum + entry.bytes, 0) + Math.max(0, entries.length - 1);
  if (!mutated && entries.length <= MAX_COMPLETED_AGENT_REQUESTS && bytes <= MAX_COMPLETED_AGENT_REQUEST_BYTES) return state;

  entries.sort((left, right) =>
    timestamp(right.request.completedAt) - timestamp(left.request.completedAt)
    || timestamp(right.request.createdAt) - timestamp(left.request.createdAt)
    || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

  const retained: typeof entries = [];
  let retainedBytes = 2; // Empty JSON object braces.
  for (const entry of entries) {
    if (retained.length >= MAX_COMPLETED_AGENT_REQUESTS) break;
    const additionalBytes = entry.bytes + (retained.length > 0 ? 1 : 0);
    if (retainedBytes + additionalBytes > MAX_COMPLETED_AGENT_REQUEST_BYTES) continue;
    retained.push(entry);
    retainedBytes += additionalBytes;
  }

  // Active approvals, including their full arguments, must remain unchanged.
  return { ...state, completedRequests: Object.fromEntries(retained.map(entry => [entry.id, entry.request])) };
}
