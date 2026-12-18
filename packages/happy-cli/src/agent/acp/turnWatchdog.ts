import type { AgentMessage } from '@/agent/core';
import { createPausableDeadline } from './pausableDeadline';

const WARNING_MS = 2 * 60_000;
const INACTIVITY_MS = 5 * 60_000;
const CANCEL_GRACE_MS = 15_000;

/** A native prompt can stay pending after tools or the text stream report idle. */
export function createTurnWatchdog(onWarning: (tool?: string) => void, onStall: () => void) {
  const tools = new Map<string, string>();
  let rejectWait!: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { rejectWait = reject; });
  let failed = false;
  function interrupt(error: Error) {
    failed = true;
    rejectWait(error);
  }
  let grace: ReturnType<typeof setTimeout> | undefined;
  const warning = createPausableDeadline(WARNING_MS, () => onWarning(tools.values().next().value));
  const stall = createPausableDeadline(INACTIVITY_MS, onStall);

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
      warning.reset();
      stall.reset();
    },
    wait<T>(work: Promise<T>): Promise<T> {
      return Promise.race([work, interrupted]);
    },
    observe(msg: AgentMessage) {
      if (msg.type === 'tool-call') {
        if (tools.has(msg.callId)) return;
        tools.set(msg.callId, msg.toolName);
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
      warning.reset();
      stall.reset();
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
