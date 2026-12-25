import { createId } from '@paralleldrive/cuid2';
import { createEnvelope, type CreateEnvelopeOptions, type SessionEnvelope } from '@slopus/happy-wire';
import type { AgentMessage } from '@/agent/core';

function turnOptions(turnId: string | null, time: number): CreateEnvelopeOptions {
  return turnId ? { turn: turnId, time } : { time };
}

function buildToolTitle(toolName: string): string {
  return toolName;
}

function buildToolDescription(toolName: string): string {
  return `Running ${toolName}`;
}

function parseThinkingPayload(payload: unknown): { text: string; streaming: boolean } {
  if (typeof payload === 'string') {
    return { text: payload, streaming: false };
  }
  if (!payload || typeof payload !== 'object') {
    return { text: '', streaming: false };
  }
  const text = typeof (payload as { text?: unknown }).text === 'string'
    ? (payload as { text: string }).text
    : '';
  const streaming = (payload as { streaming?: unknown }).streaming === true;
  return { text, streaming };
}

/**
 * True when text ends where a message may be cut: after a line or a sentence,
 * with inline code, code fences and bold markers all closed.
 */
export function isAtTextBoundary(text: string): boolean {
  if (!text.trim()) {
    return true;
  }
  if (!/(\n|[.!?:;)\]`*_>|])\s*$/.test(text)) {
    return false;
  }
  const fences = (text.match(/^\s*```/gm) ?? []).length;
  if (fences % 2 !== 0) {
    return false;
  }
  const withoutFences = text.replace(/```[\s\S]*?```/g, '');
  if ((withoutFences.match(/`/g) ?? []).length % 2 !== 0) {
    return false;
  }
  if ((withoutFences.match(/\*\*/g) ?? []).length % 2 !== 0) {
    return false;
  }
  return true;
}

export type AcpSessionManagerOptions = {
  /**
   * Hidden tool calls: a tool call or result never flushes pending text; the
   * runner calls flushIdle() and the text goes out once the stream is quiet.
   * Shown tool calls always split the text, so each tool appears after the
   * line that announced it.
   */
  toolCallsHidden?: boolean;
  /** Quiet time before flushIdle() sends text that ends at a boundary (ms). */
  idleFlushMs?: number;
  /** Quiet time after which flushIdle() sends text wherever it ends (ms). */
  idleFlushMaxMs?: number;
};

export const DEFAULT_IDLE_FLUSH_MS = 2_000;
export const DEFAULT_IDLE_FLUSH_MAX_MS = 10_000;

export class AcpSessionManager {
  constructor(private readonly options: AcpSessionManagerOptions = {}) {}

  private currentTurnId: string | null = null;
  private readonly acpCallToSessionCall = new Map<string, string>();

  /** Monotonic clock: max(lastTime + 1, Date.now()) */
  private lastTime = 0;

  /** Pending text waiting to be flushed when the stream type changes */
  private pendingText = '';
  private pendingType: 'thinking' | 'output' | null = null;
  /** When text was last appended to the pending buffer (Date.now()). */
  private lastTextAt = 0;

  private nextTime(): number {
    this.lastTime = Math.max(this.lastTime + 1, Date.now());
    return this.lastTime;
  }

  private ensureSessionCallId(acpCallId: string): string {
    const existing = this.acpCallToSessionCall.get(acpCallId);
    if (existing) {
      return existing;
    }

    const created = createId();
    this.acpCallToSessionCall.set(acpCallId, created);
    return created;
  }

  /**
   * A tool call or result. Subagents' tool calls arrive while the main agent is
   * still streaming, and a flush there cut messages into separate chat bubbles,
   * mid-sentence or between sentences of one paragraph. With tool calls hidden
   * the text keeps accumulating until flushIdle() finds the stream quiet.
   */
  private softFlush(): SessionEnvelope[] {
    return this.options.toolCallsHidden ? [] : this.flush();
  }

  /**
   * Send pending text once the agent has stopped writing: no new text for
   * idleFlushMs and the text ends at a boundary, or no new text for
   * idleFlushMaxMs. The runner calls this on a timer when tool calls are hidden.
   */
  flushIdle(now: number = Date.now()): SessionEnvelope[] {
    if (!this.pendingText || !this.pendingType) {
      return [];
    }
    const quiet = now - this.lastTextAt;
    const minQuiet = this.options.idleFlushMs ?? DEFAULT_IDLE_FLUSH_MS;
    const maxQuiet = this.options.idleFlushMaxMs ?? DEFAULT_IDLE_FLUSH_MAX_MS;
    if (quiet >= maxQuiet || (quiet >= minQuiet && isAtTextBoundary(this.pendingText))) {
      return this.flush();
    }
    return [];
  }

  private flush(): SessionEnvelope[] {
    if (!this.pendingText || !this.pendingType) {
      return [];
    }
    const text = this.pendingText.replace(/^\n+|\n+$/g, '');
    const type = this.pendingType;
    this.pendingText = '';
    this.pendingType = null;

    if (!text) {
      return [];
    }
    if (type === 'thinking') {
      return [createEnvelope('agent', { t: 'text', text, thinking: true }, turnOptions(this.currentTurnId, this.nextTime()))];
    }
    return [createEnvelope('agent', { t: 'text', text }, turnOptions(this.currentTurnId, this.nextTime()))];
  }

  startTurn(): SessionEnvelope[] {
    if (this.currentTurnId) {
      return [];
    }

    this.currentTurnId = createId();
    this.acpCallToSessionCall.clear();
    return [
      createEnvelope('agent', { t: 'turn-start' }, { turn: this.currentTurnId, time: this.nextTime() }),
    ];
  }

  endTurn(status: 'completed' | 'failed' | 'cancelled'): SessionEnvelope[] {
    const flushed = this.flush();
    if (!this.currentTurnId) {
      return flushed;
    }

    const turnId = this.currentTurnId;
    this.currentTurnId = null;
    this.acpCallToSessionCall.clear();
    return [
      ...flushed,
      createEnvelope('agent', { t: 'turn-end', status }, { turn: turnId, time: this.nextTime() }),
    ];
  }

  mapMessage(msg: AgentMessage): SessionEnvelope[] {
    if (msg.type === 'event' && msg.name === 'thinking') {
      const { text, streaming } = parseThinkingPayload(msg.payload);
      if (!text) {
        return [];
      }

      if (streaming) {
        // Streaming thinking: accumulate, flush if switching from a different type
        const flushed = this.pendingType !== 'thinking' ? this.flush() : [];
        this.pendingType = 'thinking';
        this.pendingText += text;
        this.lastTextAt = Date.now();
        return flushed;
      }

      // Non-streaming thinking: flush pending, emit immediately
      const trimmed = text.replace(/^\n+|\n+$/g, '');
      if (!trimmed) {
        return this.flush();
      }
      return [
        ...this.flush(),
        createEnvelope('agent', { t: 'text', text: trimmed, thinking: true }, turnOptions(this.currentTurnId, this.nextTime())),
      ];
    }

    if (msg.type === 'status') {
      if (msg.status === 'error' && this.currentTurnId) {
        const detail = msg.detail?.trim() || 'The agent stopped because of an unknown error.';
        return [
          ...this.flush(),
          createEnvelope(
            'agent',
            { t: 'service', text: `Error: ${detail}` },
            { turn: this.currentTurnId, time: this.nextTime() },
          ),
        ];
      }
      return [];
    }

    if (msg.type === 'model-output') {
      const text = msg.textDelta ?? '';
      if (!text) {
        return [];
      }
      // Accumulate output, flush if switching from a different type
      const flushed = this.pendingType !== 'output' ? this.flush() : [];
      this.pendingType = 'output';
      this.pendingText += text;
      this.lastTextAt = Date.now();
      return flushed;
    }

    if (msg.type === 'tool-call') {
      const flushed = this.softFlush();
      const call = this.ensureSessionCallId(msg.callId);
      return [
        ...flushed,
        createEnvelope('agent', {
          t: 'tool-call-start',
          call,
          name: msg.toolName,
          title: buildToolTitle(msg.toolName),
          description: buildToolDescription(msg.toolName),
          args: msg.args,
        }, turnOptions(this.currentTurnId, this.nextTime())),
      ];
    }

    if (msg.type === 'tool-result') {
      const flushed = this.softFlush();
      const call = this.ensureSessionCallId(msg.callId);
      return [
        ...flushed,
        createEnvelope('agent', { t: 'tool-call-end', call }, turnOptions(this.currentTurnId, this.nextTime())),
      ];
    }

    return [];
  }
}
