export type AcpPlanTodoStatus = 'pending' | 'in_progress' | 'completed' | 'skipped' | 'failed';
export type AcpPlanTodoPriority = 'high' | 'medium' | 'low';

export type AcpPlanTodo = {
  content: string;
  status: AcpPlanTodoStatus;
  priority?: AcpPlanTodoPriority;
  id?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeAcpPlanStatus(status: unknown): AcpPlanTodoStatus {
  if (typeof status !== 'string') {
    return 'pending';
  }
  const normalized = status.trim().toLowerCase();
  if (normalized === 'done' || normalized === 'completed') {
    return 'completed';
  }
  if (normalized === 'in_progress' || normalized === 'inprogress' || normalized === 'running') {
    return 'in_progress';
  }
  if (normalized === 'skipped' || normalized === 'cancelled' || normalized === 'canceled') {
    return 'skipped';
  }
  if (normalized === 'failed' || normalized === 'error') {
    return 'failed';
  }
  return 'pending';
}

function normalizeAcpPlanPriority(priority: unknown): AcpPlanTodoPriority | undefined {
  if (priority === 'high' || priority === 'medium' || priority === 'low') {
    return priority;
  }
  return undefined;
}

function extractRawEntries(input: unknown): readonly unknown[] | null {
  if (Array.isArray(input)) {
    return input;
  }
  if (!isRecord(input)) {
    return null;
  }
  if (Array.isArray(input.entries)) {
    return input.entries;
  }
  if (Array.isArray(input.steps)) {
    return input.steps;
  }
  if (Array.isArray(input.todos)) {
    return input.todos;
  }
  if ('plan' in input && input.plan !== undefined) {
    return extractRawEntries(input.plan);
  }
  return null;
}

/**
 * Normalizes ACP plan entries or Antigravity `update_steps` steps.
 *
 * Returns:
 * - `[]` when the payload explicitly carries an empty list (an explicit clear)
 * - `AcpPlanTodo[]` when at least one valid entry is present
 * - `null` when the payload has no plan list or every element is malformed
 */
export function normalizeAcpPlanEntries(input: unknown): AcpPlanTodo[] | null {
  const rawEntries = extractRawEntries(input);
  if (!rawEntries) {
    return null;
  }
  if (rawEntries.length === 0) {
    return [];
  }

  const todos: AcpPlanTodo[] = [];
  for (const item of rawEntries) {
    if (!isRecord(item)) {
      continue;
    }
    const rawText = typeof item.content === 'string'
      ? item.content
      : typeof item.title === 'string'
        ? item.title
        : typeof item.text === 'string'
          ? item.text
          : null;
    const content = rawText?.trim();
    if (!content) {
      continue;
    }

    const priority = normalizeAcpPlanPriority(item.priority);
    const id = typeof item.id === 'string' && item.id.trim().length > 0 ? item.id.trim() : undefined;
    todos.push({
      content,
      status: normalizeAcpPlanStatus(item.status),
      ...(priority ? { priority } : {}),
      ...(id ? { id } : {}),
    });
  }

  return todos.length > 0 ? todos : null;
}

export const ACP_UPDATE_TOOL_NAME_META = 'paws.acpUpdateToolName';
export const ACP_UPDATE_CANCELLED_META = 'paws.acpUpdateCancelled';

export type AntigravityUpdateStepsLifecycle = 'started' | 'none' | 'terminal';

export type AntigravityUpdateStepsInterceptResult =
  | { action: 'pass' }
  | { action: 'drop'; toolCallId: string; lifecycle: AntigravityUpdateStepsLifecycle }
  | { action: 'plan'; toolCallId: string; entries: AcpPlanTodo[]; lifecycle: 'terminal' }
  | { action: 'error'; toolCallId: string; errorDetail: string; lifecycle: 'terminal' };

const MAX_TRACKED_UPDATE_STEPS_CALLS = 512;
const DEFAULT_UPDATE_STEPS_FAILURE_DETAIL = 'Failed to update task checklist';

type TrackedCallState =
  | {
      terminal: false;
      entries: AcpPlanTodo[] | null;
      rawOutput?: unknown;
      content?: unknown;
      error?: unknown;
    }
  | { terminal: true };

function getUpdateMeta(update: Record<string, unknown>): Record<string, unknown> | undefined {
  return update._meta && typeof update._meta === 'object' && !Array.isArray(update._meta)
    ? (update._meta as Record<string, unknown>)
    : undefined;
}

export function getNormalizedAcpToolUpdateStatus(update: Record<string, unknown>): string | undefined {
  const meta = getUpdateMeta(update);
  if (meta?.[ACP_UPDATE_CANCELLED_META] === true) {
    return 'cancelled';
  }
  return typeof update.status === 'string' ? update.status : undefined;
}

function extractTextFromFailurePayload(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed.slice(0, 500) : undefined;
  }

  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      const part = extractTextFromFailurePayload(item);
      if (part) {
        parts.push(part);
      }
    }
    const joined = parts.join('\n').trim();
    return joined.length > 0 ? joined.slice(0, 500) : undefined;
  }

  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const direct = extractTextFromFailurePayload(obj.error)
      ?? extractTextFromFailurePayload(obj.message)
      ?? extractTextFromFailurePayload(obj.text)
      ?? extractTextFromFailurePayload(obj.content)
      ?? extractTextFromFailurePayload(obj.reason);
    if (direct) {
      return direct;
    }
  }

  return undefined;
}

function extractOptionalUpdateStepsFailureDetail(
  source: { rawOutput?: unknown; content?: unknown; error?: unknown },
): string | undefined {
  return extractTextFromFailurePayload(source.rawOutput)
    ?? extractTextFromFailurePayload(source.content)
    ?? extractTextFromFailurePayload(source.error);
}

function isAntigravityUpdateStepsUpdate(update: Record<string, unknown>): boolean {
  const meta = getUpdateMeta(update);
  const name = typeof update.name === 'string'
    ? update.name
    : (typeof meta?.[ACP_UPDATE_TOOL_NAME_META] === 'string' ? meta[ACP_UPDATE_TOOL_NAME_META] : undefined);
  const nameMatches = name === 'update_steps' || update.title === 'Run update_steps';
  if (!nameMatches) {
    return false;
  }
  return update.kind === undefined || update.kind === null || update.kind === 'other';
}

/**
 * Antigravity CLI (`agy acp`) reports its `update_steps` checklist as `tool_call` /
 * `tool_call_update` notifications rather than standard ACP `plan` updates.
 *
 * This tracker buffers parsed steps for each tracked `toolCallId` until the call
 * reaches `status: "completed"`:
 * - `failed` / `cancelled` calls discard buffered steps without mutating the plan.
 * - Completed/failed/cancelled IDs are retained (bounded) as terminal so replayed
 *   updates for an older call cannot roll back a newer checklist.
 * - Call IDs and lifecycle transitions are returned to `AcpBackend` so active
 *   `update_steps` calls participate in `activeToolCalls` without emitting tool rows.
 */
export function createAntigravityUpdateStepsTracker() {
  const trackedCalls = new Map<string, TrackedCallState>();

  const setTracked = (key: string, value: TrackedCallState) => {
    // Refresh insertion order so recently seen IDs stay retained when bounding size.
    trackedCalls.delete(key);
    trackedCalls.set(key, value);
    if (trackedCalls.size > MAX_TRACKED_UPDATE_STEPS_CALLS) {
      const oldest = trackedCalls.keys().next().value;
      if (oldest !== undefined) {
        trackedCalls.delete(oldest);
      }
    }
  };

  return {
    intercept(
      sessionId: string | undefined,
      update: Record<string, unknown>,
    ): AntigravityUpdateStepsInterceptResult {
      const sessionUpdate = update.sessionUpdate;
      if (sessionUpdate !== 'tool_call' && sessionUpdate !== 'tool_call_update') {
        return { action: 'pass' };
      }

      const toolCallId = typeof update.toolCallId === 'string' && update.toolCallId.length > 0
        ? update.toolCallId
        : null;
      if (!toolCallId) {
        return { action: 'pass' };
      }

      const key = `${sessionId ?? ''}\u0000${toolCallId}`;
      let state = trackedCalls.get(key);
      if (state?.terminal) {
        return { action: 'drop', toolCallId, lifecycle: 'none' };
      }

      let isFirstSeen = false;
      if (!state && isAntigravityUpdateStepsUpdate(update)) {
        state = { terminal: false, entries: null };
        setTracked(key, state);
        isFirstSeen = true;
      }

      if (!state) {
        return { action: 'pass' };
      }

      if (Object.hasOwn(update, 'rawOutput')) state.rawOutput = update.rawOutput;
      if (Object.hasOwn(update, 'content')) state.content = update.content;
      if (Object.hasOwn(update, 'error')) state.error = update.error;

      const status = getNormalizedAcpToolUpdateStatus(update);
      if (status === 'failed') {
        const errorDetail = extractOptionalUpdateStepsFailureDetail(update)
          ?? extractOptionalUpdateStepsFailureDetail(state)
          ?? DEFAULT_UPDATE_STEPS_FAILURE_DETAIL;
        setTracked(key, { terminal: true });
        return {
          action: 'error',
          toolCallId,
          errorDetail,
          lifecycle: 'terminal',
        };
      }
      if (status === 'cancelled') {
        setTracked(key, { terminal: true });
        return { action: 'drop', toolCallId, lifecycle: 'terminal' };
      }

      const parsed = normalizeAcpPlanEntries(update.rawInput ?? update.args);
      if (parsed !== null) {
        state.entries = parsed;
      }

      if (status === 'completed') {
        const committed = state.entries;
        setTracked(key, { terminal: true });
        if (committed !== null) {
          return { action: 'plan', toolCallId, entries: committed, lifecycle: 'terminal' };
        }
        return { action: 'drop', toolCallId, lifecycle: 'terminal' };
      }

      return { action: 'drop', toolCallId, lifecycle: isFirstSeen ? 'started' : 'none' };
    },

    abandonPending(): void {
      for (const [key, state] of trackedCalls) {
        if (!state.terminal) {
          trackedCalls.set(key, { terminal: true });
        }
      }
    },

    clear(): void {
      trackedCalls.clear();
    },
  };
}
