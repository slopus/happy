import type { AgentMessage } from '@/agent/core';
import { createPausableDeadline } from './pausableDeadline';

export const DEFAULT_TURN_WARNING_MS = 2 * 60_000;
export const DEFAULT_TURN_INACTIVITY_MS = 5 * 60_000;
export const LONG_TOOL_WARNING_MS = 5 * 60_000;
export const LONG_TOOL_INACTIVITY_MS = 30 * 60_000;
export const MAX_TOOL_INACTIVITY_MS = 60 * 60_000;
const CANCEL_GRACE_MS = 15_000;

const EXECUTE_TOOL_NAMES = new Set([
  'execute',
  'bash',
  'shell',
  'run_command',
  'run_shell_command',
  'execute_command',
]);

export type ToolWatchdogBudget = {
  warningMs: number;
  inactivityMs: number;
  longRunningTool: boolean;
  displayName?: string;
};

export type TurnWatchdogNotice = ToolWatchdogBudget & {
  tool?: string;
};

export type TurnWatchdogStall = {
  tool?: string;
  inactivityMs: number;
  longRunningTool: boolean;
};

type ActiveTool = {
  name: string;
  budget: ToolWatchdogBudget;
};

function readPositiveSecondsMs(args: Record<string, unknown> | undefined, key: string): number | null {
  const value = args?.[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 1000);
}

function isExecuteTool(toolName: string, explicitToolName?: string): boolean {
  if (EXECUTE_TOOL_NAMES.has(toolName.trim().toLowerCase())) return true;
  return typeof explicitToolName === 'string' && EXECUTE_TOOL_NAMES.has(explicitToolName.trim().toLowerCase());
}

function isScheduleTool(toolName: string, explicitToolName?: string, title?: string): boolean {
  if (toolName.trim().toLowerCase() === 'schedule') return true;
  if (typeof explicitToolName === 'string' && explicitToolName.trim().toLowerCase() === 'schedule') return true;
  const normalizedTitle = title?.trim().toLowerCase();
  return normalizedTitle === 'schedule' || normalizedTitle === 'run schedule';
}

/**
 * Long-running shell commands and explicit timer waits may not stream intermediate ACP updates.
 * Extend the inactivity budget only while those calls are open, and snap back to 2m/5m once done.
 */
export function resolveToolWatchdogBudget(tool: {
  toolName: string;
  explicitToolName?: string;
  title?: string;
  args?: Record<string, unknown>;
}): ToolWatchdogBudget {
  if (isExecuteTool(tool.toolName, tool.explicitToolName)) {
    const requestedMs = readPositiveSecondsMs(tool.args, 'NotificationTimeoutSeconds');
    const inactivityMs = Math.min(
      MAX_TOOL_INACTIVITY_MS,
      Math.max(
        LONG_TOOL_INACTIVITY_MS,
        requestedMs !== null ? requestedMs + DEFAULT_TURN_INACTIVITY_MS : LONG_TOOL_INACTIVITY_MS,
      ),
    );
    return {
      warningMs: LONG_TOOL_WARNING_MS,
      inactivityMs,
      longRunningTool: true,
    };
  }
  if (isScheduleTool(tool.toolName, tool.explicitToolName, tool.title)) {
    const durationMs = readPositiveSecondsMs(tool.args, 'DurationSeconds');
    if (durationMs !== null) {
      const inactivityMs = Math.min(
        MAX_TOOL_INACTIVITY_MS,
        Math.max(DEFAULT_TURN_INACTIVITY_MS, durationMs + DEFAULT_TURN_INACTIVITY_MS),
      );
      const warningMs = Math.min(
        Math.max(DEFAULT_TURN_WARNING_MS, inactivityMs - DEFAULT_TURN_WARNING_MS),
        Math.max(DEFAULT_TURN_WARNING_MS, durationMs + DEFAULT_TURN_WARNING_MS),
      );
      return {
        warningMs,
        inactivityMs,
        longRunningTool: true,
        displayName: 'schedule',
      };
    }
  }
  return {
    warningMs: DEFAULT_TURN_WARNING_MS,
    inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
    longRunningTool: false,
  };
}

/** A native prompt can stay pending after tools or the text stream report idle. */
export function createTurnWatchdog(
  onWarning: (notice: TurnWatchdogNotice) => void,
  onStall: (stall: TurnWatchdogStall) => void,
) {
  const tools = new Map<string, ActiveTool>();
  let rejectWait!: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { rejectWait = reject; });
  let failed = false;
  function interrupt(error: Error) {
    failed = true;
    rejectWait(error);
  }
  let grace: ReturnType<typeof setTimeout> | undefined;

  function activeBudget(): TurnWatchdogNotice {
    let selected: ActiveTool | undefined;
    for (const entry of tools.values()) {
      if (!selected
        || entry.budget.inactivityMs > selected.budget.inactivityMs
        || (entry.budget.inactivityMs === selected.budget.inactivityMs
          && entry.budget.warningMs > selected.budget.warningMs)) {
        selected = entry;
      }
    }
    if (!selected) {
      return {
        tool: undefined,
        warningMs: DEFAULT_TURN_WARNING_MS,
        inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
        longRunningTool: false,
      };
    }
    return {
      tool: selected.name,
      warningMs: selected.budget.warningMs,
      inactivityMs: selected.budget.inactivityMs,
      longRunningTool: selected.budget.longRunningTool,
    };
  }

  const warning = createPausableDeadline(DEFAULT_TURN_WARNING_MS, () => onWarning(activeBudget()));
  const stall = createPausableDeadline(DEFAULT_TURN_INACTIVITY_MS, () => {
    const budget = activeBudget();
    onStall({
      tool: budget.tool,
      inactivityMs: budget.inactivityMs,
      longRunningTool: budget.longRunningTool,
    });
  });

  function resetBudgets() {
    const budget = activeBudget();
    warning.reset(budget.warningMs);
    stall.reset(budget.inactivityMs);
  }

  function pause() {
    const resumeWarning = warning.pause();
    const resumeStall = stall.pause();
    return () => { resumeWarning(); resumeStall(); };
  }

  return {
    get failed() { return failed; },
    pause,
    interrupt,
    touch() {
      resetBudgets();
    },
    wait<T>(work: Promise<T>): Promise<T> {
      return Promise.race([work, interrupted]);
    },
    observe(msg: AgentMessage) {
      if (msg.type === 'tool-call') {
        if (tools.has(msg.callId)) return;
        const budget = resolveToolWatchdogBudget({
          toolName: msg.toolName,
          explicitToolName: msg.explicitToolName,
          title: msg.title,
          args: msg.args,
        });
        const displayName = budget.displayName
          ?? (msg.toolName === 'other' && msg.explicitToolName ? msg.explicitToolName : msg.toolName);
        tools.set(msg.callId, {
          name: displayName,
          budget,
        });
      } else if (msg.type === 'tool-result') {
        if (!tools.delete(msg.callId)) return;
      } else if (msg.type === 'model-output') {
        if (!msg.textDelta && !msg.fullText) return;
      } else if (msg.type === 'event' && msg.name === 'tool_progress') {
        const id = (msg.payload as { toolCallId?: unknown } | null)?.toolCallId;
        if (typeof id !== 'string' || !tools.has(id)) return;
      } else if (msg.type === 'event' && msg.name === 'thinking') {
        const text = typeof msg.payload === 'string' ? msg.payload : (msg.payload as { text?: unknown } | null)?.text;
        if (typeof text !== 'string' || !text) return;
      } else if (msg.type !== 'event' || msg.name !== 'plan') {
        return;
      }
      // A fired warning stays closed, so each turn gets at most one reminder.
      resetBudgets();
    },
    beginCancellation() {
      // This limit must run even during a permission or delegation wait.
      const resume = pause();
      grace = setTimeout(() => interrupt(new Error('Timed out waiting for ACP cancellation')), CANCEL_GRACE_MS);
      return () => {
        clearTimeout(grace);
        resume();
      };
    },
    close() {
      clearTimeout(grace);
      warning.cancel();
      stall.cancel();
    },
  };
}
