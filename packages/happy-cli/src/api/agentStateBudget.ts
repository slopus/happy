import type { AgentState } from './types';

// Completed approvals are a working cache, not the durable tool-message history.
// Bound both cardinality and UTF-8 bytes: a single edit can contain a whole file.
export const MAX_COMPLETED_AGENT_REQUESTS = 100;
export const MAX_COMPLETED_AGENT_REQUEST_BYTES = 128 * 1024;

const timestamp = (value: number): number => Number.isFinite(value) ? value : 0;

export function compactAgentState(state: AgentState): AgentState {
  const completed = state.completedRequests;
  if (!completed) return state;

  const entries = Object.entries(completed).map(([id, request]) => ({
    id,
    request,
    // Include JSON escaping in keys/arguments as well as the member's colon.
    bytes: Buffer.byteLength(JSON.stringify(id)) + 1 + Buffer.byteLength(JSON.stringify(request)),
  }));
  const bytes = 2 + entries.reduce((sum, entry) => sum + entry.bytes, 0) + Math.max(0, entries.length - 1);
  if (entries.length <= MAX_COMPLETED_AGENT_REQUESTS && bytes <= MAX_COMPLETED_AGENT_REQUEST_BYTES) return state;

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
