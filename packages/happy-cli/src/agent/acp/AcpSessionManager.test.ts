import { describe, expect, it } from 'vitest';
import { isCuid } from '@paralleldrive/cuid2';
import type { AgentMessage } from '@/agent/core';
import { AcpSessionManager } from './AcpSessionManager';

function mapMany(mapper: AcpSessionManager, messages: AgentMessage[]) {
  return messages.flatMap((message) => mapper.mapMessage(message));
}

describe('AcpSessionManager turn lifecycle', () => {
  it('binds delegated inputs only to their root turn, without carrying them into the next turn', () => {
    const mapper = new AcpSessionManager();
    const [first] = mapper.startTurn(['delegation:task:1:request']);
    expect(first.ev).toEqual({ t: 'turn-start', localIds: ['delegation:task:1:request'] });
    mapper.endTurn('completed');
    const [second] = mapper.startTurn();
    expect(second.ev).toEqual({ t: 'turn-start' });
    expect(second.turn).not.toBe(first.turn);
  });
  it('preserves a failed Skill read instead of marking it completed', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    const [ended] = mapper.mapMessage({ type: 'tool-result', toolName: 'read', callId: 'skill-read',
      result: { status: 'failed', error: 'Permission denied: SKILL.md' } });
    expect(ended.ev).toMatchObject({ t: 'tool-call-end', status: 'failed', error: { summary: 'Permission denied: SKILL.md' } });
  });

  it('preserves cancellation and shares the protocol call ID with pending permission state', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    const call = mapper.getSessionCallId('native-call');
    const [started] = mapper.mapMessage({ type: 'tool-call', toolName: 'read', callId: 'native-call', args: {} });
    const [ended] = mapper.mapMessage({ type: 'tool-result', toolName: 'read', callId: 'native-call', result: { status: 'cancelled' } });
    expect(started.ev).toMatchObject({ t: 'tool-call-start', call });
    expect(ended.ev).toEqual({ t: 'tool-call-end', call, status: 'cancelled', output: { status: 'cancelled' } });
  });
  it('emits turn-start from startTurn()', () => {
    const mapper = new AcpSessionManager();
    const envelopes = mapper.startTurn();

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].ev.t).toBe('turn-start');
    expect(typeof envelopes[0].turn).toBe('string');
    expect(isCuid(envelopes[0].turn!)).toBe(true);
  });

  it('emits completed turn-end from endTurn()', () => {
    const mapper = new AcpSessionManager();
    const started = mapper.startTurn();
    const ended = mapper.endTurn('completed');

    expect(started).toHaveLength(1);
    expect(ended).toHaveLength(1);
    expect(ended[0].ev).toEqual({ t: 'turn-end', status: 'completed' });
    expect(ended[0].turn).toBe(started[0].turn);
  });

  it('emits failed turn-end from endTurn()', () => {
    const mapper = new AcpSessionManager();
    const started = mapper.startTurn();
    const ended = mapper.endTurn('failed');

    expect(ended).toHaveLength(1);
    expect(ended[0].ev).toEqual({ t: 'turn-end', status: 'failed' });
    expect(ended[0].turn).toBe(started[0].turn);
  });

  it('emits cancelled turn-end from endTurn()', () => {
    const mapper = new AcpSessionManager();
    const started = mapper.startTurn();
    const ended = mapper.endTurn('cancelled');

    expect(ended).toHaveLength(1);
    expect(ended[0].ev).toEqual({ t: 'turn-end', status: 'cancelled' });
    expect(ended[0].turn).toBe(started[0].turn);
  });

  it('is idempotent for repeated startTurn()', () => {
    const mapper = new AcpSessionManager();
    const first = mapper.startTurn();
    const second = mapper.startTurn();

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
  });

  it('does not emit turn-end without active turn', () => {
    const mapper = new AcpSessionManager();
    const envelopes = mapper.endTurn('completed');
    expect(envelopes).toHaveLength(0);
  });

  it('is idempotent for repeated endTurn()', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    const first = mapper.endTurn('completed');
    const second = mapper.endTurn('completed');

    expect(first).toHaveLength(1);
    expect(first[0].ev.t).toBe('turn-end');
    expect(second).toHaveLength(0);
  });

  it('supports multiple complete turn cycles with distinct turn ids', () => {
    const mapper = new AcpSessionManager();
    const start1 = mapper.startTurn();
    mapper.endTurn('completed');
    const start2 = mapper.startTurn();
    mapper.endTurn('completed');

    expect(start1[0].turn).not.toBe(start2[0].turn);
    expect(isCuid(start1[0].turn!)).toBe(true);
    expect(isCuid(start2[0].turn!)).toBe(true);
  });

  it('ignores status messages in mapMessage', () => {
    const mapper = new AcpSessionManager();
    expect(mapper.mapMessage({ type: 'status', status: 'running' })).toHaveLength(0);
    expect(mapper.mapMessage({ type: 'status', status: 'idle' })).toHaveLength(0);
    expect(mapper.mapMessage({ type: 'status', status: 'error' })).toHaveLength(0);
    expect(mapper.mapMessage({ type: 'status', status: 'stopped' })).toHaveLength(0);
    expect(mapper.mapMessage({ type: 'status', status: 'starting' })).toHaveLength(0);
  });

  it('flushes pending text on endTurn()', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    mapper.mapMessage({ type: 'model-output', textDelta: 'What command would you like me' });

    const ended = mapper.endTurn('completed');
    expect(ended).toHaveLength(2);
    expect(ended[0].ev).toEqual({ t: 'text', text: 'What command would you like me' });
    expect(ended[1].ev.t).toBe('turn-end');
  });

  it('flushes pending text on endTurn() even without active turn', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    mapper.endTurn('completed');

    // Late output arrives after turn ended
    mapper.mapMessage({ type: 'model-output', textDelta: 'late text' });

    // endTurn flushes it even though no active turn
    const ended = mapper.endTurn('completed');
    expect(ended).toHaveLength(1);
    expect(ended[0].ev).toEqual({ t: 'text', text: 'late text' });
  });
});

describe('AcpSessionManager text mapping', () => {
  it('accumulates model-output and flushes on endTurn()', () => {
    const mapper = new AcpSessionManager();
    const start = mapper.startTurn()[0];

    // Accumulates - not flushed yet
    expect(mapper.mapMessage({ type: 'model-output', textDelta: 'hel' })).toHaveLength(0);
    expect(mapper.mapMessage({ type: 'model-output', textDelta: 'lo' })).toHaveLength(0);

    // Flushed combined output on turn-end
    const envelopes = mapper.endTurn('completed');
    expect(envelopes).toHaveLength(2);
    expect(envelopes[0].ev).toEqual({ t: 'text', text: 'hello' });
    expect(envelopes[0].turn).toBe(start.turn);
    expect(envelopes[1].ev).toEqual({ t: 'turn-end', status: 'completed' });
  });

  it('flushes accumulated output when thinking starts', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();

    mapper.mapMessage({ type: 'model-output', textDelta: 'hello' });
    // Thinking flushes the pending output
    const envelopes = mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'hmm', streaming: true } });
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].ev).toEqual({ t: 'text', text: 'hello' });
  });

  it('skips empty model-output text', () => {
    const mapper = new AcpSessionManager();
    expect(mapper.mapMessage({ type: 'model-output', textDelta: '' })).toHaveLength(0);
    expect(mapper.mapMessage({ type: 'model-output' })).toHaveLength(0);
  });
});

describe('AcpSessionManager tool mapping', () => {
  it('keeps explicit native tool titles in the existing protocol title without reinterpreting kind/name', () => {
    const mapper = new AcpSessionManager();
    const [root] = mapper.startTurn(['native-parent-input']);
    const [started] = mapper.mapMessage({ type: 'tool-call', toolName: 'other', title: 'Run mcp_happy_delegate_task',
      args: { requestId: 'synthetic-request', toolSummary: 'Delegate synthetic acceptance task' }, callId: 'native-call' });
    expect(started.turn).toBe(root.turn);
    expect(started.ev).toMatchObject({ t: 'tool-call-start', name: 'other', title: 'Run mcp_happy_delegate_task',
      args: { requestId: 'synthetic-request', toolSummary: 'Delegate synthetic acceptance task' } });
  });

  it('maps tool-call to tool-call-start with generated call id', () => {
    const mapper = new AcpSessionManager();
    const start = mapper.startTurn()[0];

    const envelopes = mapper.mapMessage({
      type: 'tool-call',
      callId: 'acp-call-1',
      toolName: 'ReadFile',
      args: { path: 'README.md' },
    });

    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].ev.t).toBe('tool-call-start');
    if (envelopes[0].ev.t === 'tool-call-start') {
      expect(isCuid(envelopes[0].ev.call)).toBe(true);
      expect(envelopes[0].ev.name).toBe('ReadFile');
      expect(envelopes[0].ev.title).toBe('ReadFile');
      expect(envelopes[0].ev.description).toContain('ReadFile');
      expect(envelopes[0].ev.args).toEqual({ path: 'README.md' });
    }
    expect(envelopes[0].turn).toBe(start.turn);
  });

  it('maps tool-result to paired tool-call-end', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    const start = mapper.mapMessage({
      type: 'tool-call',
      callId: 'acp-call-1',
      toolName: 'ReadFile',
      args: { path: 'README.md' },
    })[0];
    const end = mapper.mapMessage({
      type: 'tool-result',
      callId: 'acp-call-1',
      toolName: 'ReadFile',
      result: { ok: true },
    })[0];

    expect(start.ev.t).toBe('tool-call-start');
    expect(end.ev.t).toBe('tool-call-end');
    if (start.ev.t === 'tool-call-start' && end.ev.t === 'tool-call-end') {
      expect(end.ev.call).toBe(start.ev.call);
    }
  });

  it('persists complete ACP command evidence and exit status for the next agent', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    const result = { stdout: `${'x'.repeat(90000)}\nFINAL_OUTPUT`, stderr: 'failed', exitCode: 9 };
    const [end] = mapper.mapMessage({ type: 'tool-result', callId: 'shell', toolName: 'execute', result });
    expect(end.ev).toMatchObject({ t: 'tool-call-end', status: 'failed', exitCode: 9, output: result });
  });

  it('creates distinct call ids for multiple tool calls', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();

    const first = mapper.mapMessage({
      type: 'tool-call',
      callId: 'acp-call-1',
      toolName: 'ReadFile',
      args: {},
    })[0];
    const second = mapper.mapMessage({
      type: 'tool-call',
      callId: 'acp-call-2',
      toolName: 'WriteFile',
      args: {},
    })[0];

    expect(first.ev.t).toBe('tool-call-start');
    expect(second.ev.t).toBe('tool-call-start');
    if (first.ev.t === 'tool-call-start' && second.ev.t === 'tool-call-start') {
      expect(first.ev.call).not.toBe(second.ev.call);
    }
  });

  it('emits tool-call-end with generated call id for unknown tool result', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    const envelope = mapper.mapMessage({
      type: 'tool-result',
      callId: 'missing-call',
      toolName: 'ReadFile',
      result: { ok: true },
    })[0];

    expect(envelope.ev.t).toBe('tool-call-end');
    if (envelope.ev.t === 'tool-call-end') {
      expect(isCuid(envelope.ev.call)).toBe(true);
    }
  });
});

describe('AcpSessionManager thinking mapping', () => {
  it('accumulates streaming thinking and flushes on type change', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();

    // Streaming thinking accumulates
    expect(mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'The user', streaming: true } })).toHaveLength(0);
    expect(mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: ' wants X', streaming: true } })).toHaveLength(0);

    // Model output flushes accumulated thinking, then accumulates output
    const envelopes = mapper.mapMessage({ type: 'model-output', textDelta: 'answer' });
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].ev).toEqual({ t: 'text', text: 'The user wants X', thinking: true });
  });

  it('emits non-streaming thinking immediately', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();

    const envelopes = mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'full thought' } });
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].ev).toEqual({ t: 'text', text: 'full thought', thinking: true });
  });

  it('flushes streaming thinking on endTurn()', () => {
    const mapper = new AcpSessionManager();
    const start = mapper.startTurn()[0];

    mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'A', streaming: true } });
    mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'B', streaming: true } });

    const envelopes = mapper.endTurn('completed');
    expect(envelopes).toHaveLength(2);
    expect(envelopes[0].ev).toEqual({ t: 'text', text: 'AB', thinking: true });
    expect(envelopes[1].ev).toEqual({ t: 'turn-end', status: 'completed' });
    expect(envelopes[0].turn).toBe(start.turn);
  });

  it('alternates between thinking and output correctly', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();

    // Streaming thinking
    mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'think1', streaming: true } });
    mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'think2', streaming: true } });
    // Output flushes thinking, then accumulates
    const e1 = mapper.mapMessage({ type: 'model-output', textDelta: 'out1' });
    expect(e1).toHaveLength(1);
    expect(e1[0].ev).toEqual({ t: 'text', text: 'think1think2', thinking: true });

    mapper.mapMessage({ type: 'model-output', textDelta: 'out2' });
    // More thinking flushes accumulated output
    const e2 = mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'think3', streaming: true } });
    expect(e2).toHaveLength(1);
    expect(e2[0].ev).toEqual({ t: 'text', text: 'out1out2' });

    // Turn end flushes remaining thinking
    const end = mapper.endTurn('completed');
    expect(end).toHaveLength(2);
    expect(end[0].ev).toEqual({ t: 'text', text: 'think3', thinking: true });
    expect(end[1].ev.t).toBe('turn-end');
  });

  it('skips thinking messages with empty text', () => {
    const mapper = new AcpSessionManager();
    expect(mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: '' } })).toHaveLength(0);
    expect(mapper.mapMessage({ type: 'event', name: 'thinking', payload: {} })).toHaveLength(0);
  });
});

describe('AcpSessionManager ignored messages', () => {
  it('ignores non-session-protocol ACP messages', () => {
    const mapper = new AcpSessionManager();
    const messages: AgentMessage[] = [
      { type: 'permission-request', id: 'p1', reason: 'ReadFile', payload: {} },
      { type: 'permission-response', id: 'p1', approved: true },
      { type: 'token-count', total: 1 },
      { type: 'fs-edit', description: 'edit' },
      { type: 'terminal-output', data: 'stdout' },
    ];

    const envelopes = mapMany(mapper, messages);
    expect(envelopes).toHaveLength(0);
  });
});

describe('AcpSessionManager id consistency', () => {
  it('keeps ids consistent across a full turn sequence', () => {
    const mapper = new AcpSessionManager();
    // startTurn, then output "hello" accumulates, tool-call flushes it,
    // tool-result, then output "done" accumulates, endTurn flushes it + turn-end
    const envelopes = [
      ...mapper.startTurn(),
      ...mapper.mapMessage({ type: 'model-output', textDelta: 'hello' }),
      ...mapper.mapMessage({ type: 'tool-call', callId: 'tool-1', toolName: 'ReadFile', args: { path: 'a.txt' } }),
      ...mapper.mapMessage({ type: 'tool-result', callId: 'tool-1', toolName: 'ReadFile', result: { ok: true } }),
      ...mapper.mapMessage({ type: 'model-output', textDelta: 'done' }),
      ...mapper.endTurn('completed'),
    ];

    expect(envelopes).toHaveLength(6);
    const turnId = envelopes[0].turn!;
    for (const envelope of envelopes) {
      expect(envelope.turn).toBe(turnId);
      expect(isCuid(envelope.id)).toBe(true);
    }

    const toolStart = envelopes.find((envelope) => envelope.ev.t === 'tool-call-start');
    const toolEnd = envelopes.find((envelope) => envelope.ev.t === 'tool-call-end');
    expect(toolStart).toBeDefined();
    expect(toolEnd).toBeDefined();
    if (toolStart?.ev.t === 'tool-call-start' && toolEnd?.ev.t === 'tool-call-end') {
      expect(toolStart.ev.call).toBe(toolEnd.ev.call);
      expect(isCuid(toolStart.ev.call)).toBe(true);
    }

    const allIds = envelopes.map((envelope) => envelope.id);
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it('assigns strictly increasing timestamps to all envelopes', () => {
    const mapper = new AcpSessionManager();
    const envelopes = [
      ...mapper.startTurn(),
      ...mapper.mapMessage({ type: 'event', name: 'thinking', payload: { text: 'hmm', streaming: true } }),
      ...mapper.mapMessage({ type: 'model-output', textDelta: 'hello' }),
      ...mapper.mapMessage({ type: 'tool-call', callId: 'c1', toolName: 'Bash', args: {} }),
      ...mapper.mapMessage({ type: 'tool-result', callId: 'c1', toolName: 'Bash', result: {} }),
      ...mapper.endTurn('completed'),
    ];

    // Every envelope should have a unique, strictly increasing time
    for (let i = 1; i < envelopes.length; i++) {
      expect(envelopes[i].time).toBeGreaterThan(envelopes[i - 1].time);
    }
  });

  it('uses different turn ids between separate turns', () => {
    const mapper = new AcpSessionManager();
    const firstStart = mapper.startTurn()[0];
    mapper.endTurn('completed');
    const secondStart = mapper.startTurn()[0];

    expect(firstStart.turn).not.toBe(secondStart.turn);
    expect(isCuid(firstStart.turn!)).toBe(true);
    expect(isCuid(secondStart.turn!)).toBe(true);
  });
});


describe('AcpSessionManager explicit terminal lifecycle', () => {
  it.each(['completed', 'failed', 'cancelled'] as const)('preserves explicit %s without an output body', status => {
    const mapper = new AcpSessionManager(); mapper.startTurn();
    mapper.mapMessage({ type: 'tool-call', callId: 'native-call', toolName: 'other', args: {} });
    const [end] = mapper.mapMessage({ type: 'tool-result', callId: 'native-call', toolName: 'other', status, result: undefined });
    expect(end.ev).toMatchObject({ t: 'tool-call-end', status });
    expect(Object.hasOwn(end.ev, 'output')).toBe(false);
  });

  it('ignores duplicate terminal messages and resets the call binding between turns', () => {
    const mapper = new AcpSessionManager(); const [firstTurn] = mapper.startTurn();
    const [start] = mapper.mapMessage({ type: 'tool-call', callId: 'native-call', toolName: 'other', args: {} });
    const result = { type: 'tool-result' as const, callId: 'native-call', toolName: 'other', status: 'completed' as const, result: 'first body' };
    const [end] = mapper.mapMessage(result);
    if (start.ev.t !== 'tool-call-start' || end.ev.t !== 'tool-call-end') throw new Error('Expected a tool pair');
    expect(end.ev).toMatchObject({ call: start.ev.call, status: 'completed', output: 'first body' });
    expect(mapper.mapMessage(result)).toEqual([]);
    mapper.endTurn('completed'); const [secondTurn] = mapper.startTurn();
    const [newStart] = mapper.mapMessage({ type: 'tool-call', callId: 'native-call', toolName: 'other', args: {} });
    const [newEnd] = mapper.mapMessage({ ...result, result: 'second body' });
    if (newStart.ev.t !== 'tool-call-start' || newEnd.ev.t !== 'tool-call-end') throw new Error('Expected a new tool pair');
    expect(newEnd.turn).toBe(secondTurn.turn); expect(newEnd.turn).not.toBe(firstTurn.turn);
    expect(newEnd.ev).toMatchObject({ call: newStart.ev.call, output: 'second body' }); expect(newEnd.ev.call).not.toBe(end.ev.call);
  });

  it('retains MCP errors even when native lifecycle says completed', () => {
    const mapper = new AcpSessionManager(); mapper.startTurn();
    const [end] = mapper.mapMessage({ type: 'tool-result', callId: 'mcp-error', toolName: 'other', status: 'completed',
      result: { isError: true, content: [{ type: 'text', text: 'original tool error' }] } });
    expect(end.ev).toMatchObject({ t: 'tool-call-end', status: 'failed' });
  });
});


it('does not attach a late duplicate result to a later root turn', () => {
  const mapper = new AcpSessionManager(); mapper.startTurn();
  mapper.mapMessage({ type: 'tool-call', callId: 'old-call', toolName: 'other', args: {} });
  const result = { type: 'tool-result' as const, callId: 'old-call', toolName: 'other', status: 'completed' as const, result: 'original body' };
  mapper.mapMessage(result); mapper.endTurn('completed'); mapper.startTurn();
  expect(mapper.mapMessage(result)).toEqual([]);
});

it.each(['completed', 'failed', 'cancelled'] as const)('does not attach the first late result from an ended %s turn to a later turn', status => {
  const mapper = new AcpSessionManager();
  mapper.startTurn();
  mapper.mapMessage({ type: 'tool-call', callId: 'old-call', toolName: 'read', args: { path: 'old.txt' } });
  mapper.endTurn(status);
  const [nextTurn] = mapper.startTurn();
  mapper.mapMessage({ type: 'model-output', textDelta: 'next-turn output' });
  const [nextStart] = mapper.mapMessage({ type: 'tool-call', callId: 'new-call', toolName: 'read', args: { path: 'new.txt' } }).filter(event => event.ev.t === 'tool-call-start');
  const lateResult = { type: 'tool-result' as const, callId: 'old-call', toolName: 'read', status: 'completed' as const, result: 'old-turn body' };

  expect(mapper.mapMessage(lateResult)).toEqual([]);
  const [nextEnd] = mapper.mapMessage({ type: 'tool-result', callId: 'new-call', toolName: 'read', status: 'completed', result: 'new-turn body' });
  expect(nextEnd.turn).toBe(nextTurn.turn);
  if (nextStart.ev.t !== 'tool-call-start') throw new Error('Expected the current tool start');
  expect(nextEnd.ev).toMatchObject({ t: 'tool-call-end', call: nextStart.ev.call, status: 'completed', output: 'new-turn body' });
});

it('ignores a first late result while no turn is active and still allows an explicit new call with the same native ID', () => {
  const mapper = new AcpSessionManager();
  mapper.startTurn();
  const [oldStart] = mapper.mapMessage({ type: 'tool-call', callId: 'reused-call', toolName: 'read', args: {} });
  mapper.endTurn('cancelled');
  expect(mapper.mapMessage({ type: 'tool-result', callId: 'reused-call', toolName: 'read', status: 'completed', result: 'late old body' })).toEqual([]);

  const [newTurn] = mapper.startTurn();
  const [newStart] = mapper.mapMessage({ type: 'tool-call', callId: 'reused-call', toolName: 'read', args: {} });
  const [newEnd] = mapper.mapMessage({ type: 'tool-result', callId: 'reused-call', toolName: 'read', status: 'completed', result: 'new body' });
  if (oldStart.ev.t !== 'tool-call-start' || newStart.ev.t !== 'tool-call-start') throw new Error('Expected both tool starts');
  expect(newStart.ev.call).not.toBe(oldStart.ev.call);
  expect(newEnd).toMatchObject({ turn: newTurn.turn, ev: { t: 'tool-call-end', call: newStart.ev.call, output: 'new body' } });
});

it('does not attach a late result from an ended permission-only call to a later turn', () => {
  const mapper = new AcpSessionManager();
  mapper.startTurn();
  mapper.getSessionCallId('pending-permission-call');
  mapper.endTurn('cancelled');
  mapper.startTurn();
  expect(mapper.mapMessage({ type: 'tool-result', callId: 'pending-permission-call', toolName: 'write', status: 'cancelled', result: undefined })).toEqual([]);
});

describe('AcpSessionManager plan checklist mapping', () => {
  it('maps ACP plan events into completed TodoWrite envelopes and deduplicates identical snapshots', () => {
    const mapper = new AcpSessionManager();
    const [turnStart] = mapper.startTurn();

    const first = mapper.mapMessage({
      type: 'event',
      name: 'plan',
      payload: {
        entries: [
          { content: 'Step 1', status: 'in_progress' },
          { content: 'Step 2', status: 'pending' },
        ],
      },
    });

    expect(first).toHaveLength(2);
    expect(first[0].turn).toBe(turnStart.turn);
    expect(first[0].ev).toMatchObject({
      t: 'tool-call-start',
      name: 'TodoWrite',
      title: 'TodoWrite',
      description: 'Update Tasks',
      args: {
        todos: [
          { content: 'Step 1', status: 'in_progress' },
          { content: 'Step 2', status: 'pending' },
        ],
      },
    });
    if (first[0].ev.t !== 'tool-call-start') throw new Error('Expected tool-call-start');
    expect(first[1].ev).toEqual({
      t: 'tool-call-end',
      call: first[0].ev.call,
      status: 'completed',
      output: {
        oldTodos: [],
        newTodos: [
          { content: 'Step 1', status: 'in_progress' },
          { content: 'Step 2', status: 'pending' },
        ],
      },
    });

    // Identical snapshot within the same turn is ignored
    expect(
      mapper.mapMessage({
        type: 'event',
        name: 'plan',
        payload: {
          entries: [
            { content: 'Step 1', status: 'in_progress' },
            { content: 'Step 2', status: 'pending' },
          ],
        },
      }),
    ).toEqual([]);

    // Updated snapshot emits with previous oldTodos -> newTodos
    const second = mapper.mapMessage({
      type: 'event',
      name: 'plan',
      payload: {
        entries: [
          { content: 'Step 1', status: 'completed' },
          { content: 'Step 2', status: 'skipped' },
        ],
      },
    });
    expect(second).toHaveLength(2);
    expect(second[1].ev).toMatchObject({
      t: 'tool-call-end',
      status: 'completed',
      output: {
        oldTodos: [
          { content: 'Step 1', status: 'in_progress' },
          { content: 'Step 2', status: 'pending' },
        ],
        newTodos: [
          { content: 'Step 1', status: 'completed' },
          { content: 'Step 2', status: 'skipped' },
        ],
      },
    });

    // Next turn resets deduplication so the same checklist can be emitted again
    mapper.endTurn('completed');
    mapper.startTurn();
    const nextTurn = mapper.mapMessage({
      type: 'event',
      name: 'plan',
      payload: {
        entries: [
          { content: 'Step 1', status: 'completed' },
          { content: 'Step 2', status: 'skipped' },
        ],
      },
    });
    expect(nextTurn).toHaveLength(2);
  });

  it('emits an explicit empty TodoWrite when clearing an active plan, and ignores initial empty or malformed payloads', () => {
    const mapper = new AcpSessionManager();
    mapper.startTurn();
    expect(mapper.mapMessage({ type: 'event', name: 'plan', payload: { entries: [] } })).toEqual([]);
    expect(mapper.mapMessage({ type: 'event', name: 'plan', payload: null })).toEqual([]);

    const published = mapper.mapMessage({
      type: 'event',
      name: 'plan',
      payload: { entries: [{ content: 'Open step', status: 'in_progress' }] },
    });
    expect(published).toHaveLength(2);

    const cleared = mapper.mapMessage({
      type: 'event',
      name: 'plan',
      payload: { entries: [] },
    });
    expect(cleared).toHaveLength(2);
    expect(cleared[0].ev).toMatchObject({ t: 'tool-call-start', name: 'TodoWrite', args: { todos: [] } });
    expect(cleared[1].ev).toMatchObject({
      t: 'tool-call-end',
      status: 'completed',
      output: {
        oldTodos: [{ content: 'Open step', status: 'in_progress' }],
        newTodos: [],
      },
    });

    // Repeated clear is a no-op once already cleared
    expect(mapper.mapMessage({ type: 'event', name: 'plan', payload: { entries: [] } })).toEqual([]);
  });
});
