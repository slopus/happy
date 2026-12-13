import { describe, expect, it } from 'vitest';
import { ClientSideConnection, ndJsonStream } from '@agentclientprotocol/sdk';
import type { AgentMessage } from '../core';
import { AcpBackend, normalizeAcpPermissionRequest, normalizeIncomingAcpMessage } from './AcpBackend';

describe('normalizeAcpPermissionRequest', () => {
  it('reads standard ACP toolCallId and rawInput fields', () => {
    const normalized = normalizeAcpPermissionRequest({
      sessionId: 'session-1',
      toolCall: {
        toolCallId: 'call-read',
        title: 'read',
        kind: 'read',
        status: 'pending',
        rawInput: {
          command: '/tmp/workspace/note.txt',
          scopes: ['read-in-cwd'],
        },
      },
      options: [
        { optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'allow_always', kind: 'allow_always', name: 'Always allow this permission scope' },
        { optionId: 'reject_once', kind: 'reject_once', name: 'Deny' },
      ],
    }, () => 'fallback-id');

    expect(normalized.toolCallId).toBe('call-read');
    expect(normalized.toolName).toBe('read');
    expect(normalized.input).toEqual({
      command: '/tmp/workspace/note.txt',
      scopes: ['read-in-cwd'],
    });
    expect(normalized.options.map((option) => option.optionId)).toEqual([
      'allow_once',
      'allow_always',
      'reject_once',
    ]);
  });
});

describe('AcpBackend plan and Antigravity update_steps handling', () => {
  it('turns Antigravity Run update_steps tool calls into plan events without emitting raw tool rows', () => {
    const backend = new AcpBackend({
      agentName: 'antigravity',
      cwd: '/tmp',
      command: 'agy',
      args: ['acp'],
    });
    const emitted: AgentMessage[] = [];
    backend.onMessage((msg) => emitted.push(msg));

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    const steps1 = [
      { title: 'Read release rules', status: 'in_progress' },
      { title: 'Publish DEV', status: 'pending' },
    ];
    const steps2 = [
      { title: 'Read release rules', status: 'done' },
      { title: 'Publish DEV', status: 'in_progress' },
    ];

    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_1',
        name: 'update_steps',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: steps1 },
      },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_1',
        name: 'update_steps',
        title: 'Run update_steps',
        kind: 'other',
        status: 'completed',
        rawInput: { steps: steps1 },
      },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_2',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: steps2 },
      },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_2',
        status: 'completed',
      },
    });

    expect(emitted).toEqual([
      { type: 'status', status: 'running' },
      {
        type: 'event',
        name: 'plan',
        payload: {
          entries: [
            { content: 'Read release rules', status: 'in_progress' },
            { content: 'Publish DEV', status: 'pending' },
          ],
        },
      },
      { type: 'status', status: 'idle' },
      { type: 'status', status: 'running' },
      {
        type: 'event',
        name: 'plan',
        payload: {
          entries: [
            { content: 'Read release rules', status: 'completed' },
            { content: 'Publish DEV', status: 'in_progress' },
          ],
        },
      },
      { type: 'status', status: 'idle' },
    ]);
  });

  it('emits idle without committing plan when an Antigravity update_steps call fails', () => {
    const backend = new AcpBackend({
      agentName: 'antigravity',
      cwd: '/tmp',
      command: 'agy',
      args: ['acp'],
    });
    const emitted: AgentMessage[] = [];
    backend.onMessage((msg) => emitted.push(msg));

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_fail',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: [{ title: 'Should not persist', status: 'in_progress' }] },
      },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_fail',
        status: 'failed',
        rawOutput: { error: 'Invalid step schema' },
      },
    });

    expect(emitted).toEqual([
      { type: 'status', status: 'running' },
      {
        type: 'tool-call',
        toolName: 'TodoWrite',
        title: 'TodoWrite',
        args: {},
        callId: 'call_fail',
      },
      {
        type: 'tool-result',
        toolName: 'TodoWrite',
        status: 'failed',
        result: 'Invalid step schema',
        callId: 'call_fail',
      },
      { type: 'status', status: 'idle' },
    ]);
  });

  it('rejects late update_steps completions after prompt cancellation and emits idle when unfinished update_steps drains after an earlier idle', async () => {
    const backend = new AcpBackend({
      agentName: 'antigravity',
      cwd: '/tmp',
      command: 'agy',
      args: ['acp'],
    });
    const emitted: AgentMessage[] = [];
    backend.onMessage((msg) => emitted.push(msg));

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    let resolvePrompt!: (value: { stopReason: string }) => void;
    (backend as unknown as { acpSessionId: string }).acpSessionId = 'sess-agy';
    (backend as unknown as { connection: { prompt: () => Promise<{ stopReason: string }> } }).connection = {
      prompt: () => new Promise((resolve) => {
        resolvePrompt = resolve;
      }),
    };

    // Prompt 1: tool finishes (emits idle), then update_steps starts without a terminal update before prompt ends
    const prompt1 = backend.sendPrompt('sess-agy', 'First turn');
    handleUpdate({
      sessionId: 'sess-agy',
      update: { sessionUpdate: 'tool_call', toolCallId: 'read-1', kind: 'read', status: 'in_progress' },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: { sessionUpdate: 'tool_call_update', toolCallId: 'read-1', status: 'completed' },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'late-steps-1',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: [{ title: 'Stale cancelled step', status: 'in_progress' }] },
      },
    });
    const idleCountBeforeResolve = emitted.filter((m) => m.type === 'status' && m.status === 'idle').length;
    resolvePrompt({ stopReason: 'end_turn' });
    await prompt1;

    // Prompt cleanup drained the unfinished update_steps call and emitted a fresh idle
    expect(emitted.filter((m) => m.type === 'status' && m.status === 'idle').length).toBe(idleCountBeforeResolve + 1);
    expect(emitted.filter((m) => m.type === 'status').at(-1)).toEqual({ type: 'status', status: 'idle' });

    // A late completed frame for late-steps-1 arriving later cannot emit a plan update
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'late-steps-1',
        status: 'completed',
      },
    });
    expect(emitted.some((m) => m.type === 'event' && m.name === 'plan')).toBe(false);
    await backend.dispose();
  });

  it('keeps activeToolCalls busy while an intercepted update_steps overlaps another tool', () => {
    const backend = new AcpBackend({
      agentName: 'antigravity',
      cwd: '/tmp',
      command: 'agy',
      args: ['acp'],
    });
    const statuses: string[] = [];
    backend.onMessage((msg) => {
      if (msg.type === 'status') statuses.push(msg.status);
    });

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    handleUpdate({
      sessionId: 'sess-agy',
      update: { sessionUpdate: 'tool_call', toolCallId: 'read-1', kind: 'read', status: 'in_progress' },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'plan-1',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: [{ title: 'Read', status: 'in_progress' }] },
      },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: { sessionUpdate: 'tool_call_update', toolCallId: 'read-1', status: 'completed' },
    });
    // read-1 finished, but plan-1 is still active -> no premature idle!
    expect(statuses).toEqual(['running', 'running']);

    handleUpdate({
      sessionId: 'sess-agy',
      update: { sessionUpdate: 'tool_call_update', toolCallId: 'plan-1', status: 'completed' },
    });
    expect(statuses).toEqual(['running', 'running', 'idle']);
  });

  it('does not emit premature idle from a standard ACP plan update and emits idle on plan-only prompt completion', async () => {
    const backend = new AcpBackend({
      agentName: 'opencode',
      cwd: '/tmp',
      command: 'opencode',
      args: ['acp'],
    });
    const emitted: AgentMessage[] = [];
    backend.onMessage((msg) => emitted.push(msg));

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    let resolvePrompt!: (value: { stopReason: string }) => void;
    (backend as unknown as { acpSessionId: string }).acpSessionId = 'sess-acp';
    (backend as unknown as { connection: { prompt: () => Promise<{ stopReason: string }> } }).connection = {
      prompt: () => new Promise((resolve) => {
        resolvePrompt = resolve;
      }),
    };

    const promptPromise = backend.sendPrompt('sess-acp', 'Plan this work');
    handleUpdate({
      sessionId: 'sess-acp',
      update: {
        sessionUpdate: 'plan',
        entries: [{ content: 'Audit code', status: 'in_progress', priority: 'high' }],
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(emitted.some((msg) => msg.type === 'status' && msg.status === 'idle')).toBe(false);

    resolvePrompt({ stopReason: 'end_turn' });
    await promptPromise;
    expect(emitted.filter((msg) => msg.type === 'status' && msg.status === 'idle')).toHaveLength(1);
    await backend.dispose();
  });

  it('handles standard ACP plan session updates including explicit clears', async () => {
    const backend = new AcpBackend({
      agentName: 'opencode',
      cwd: '/tmp',
      command: 'opencode',
      args: ['acp'],
    });
    const emitted: AgentMessage[] = [];
    backend.onMessage((msg) => emitted.push(msg));

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    handleUpdate({
      sessionId: 'sess-acp',
      update: {
        sessionUpdate: 'plan',
        entries: [
          { content: 'Audit code', status: 'completed', priority: 'high' },
          { content: 'Ship fix', status: 'in_progress', priority: 'medium' },
        ],
      },
    });
    handleUpdate({
      sessionId: 'sess-acp',
      update: {
        sessionUpdate: 'plan',
        entries: [],
      },
    });

    expect(emitted).toEqual([
      {
        type: 'event',
        name: 'plan',
        payload: {
          entries: [
            { content: 'Audit code', status: 'completed', priority: 'high' },
            { content: 'Ship fix', status: 'in_progress', priority: 'medium' },
          ],
        },
      },
      {
        type: 'event',
        name: 'plan',
        payload: { entries: [] },
      },
    ]);
    await backend.dispose();
  });

  it('normalizes Antigravity name/args and cancelled status across real ACP SDK ClientSideConnection validation', async () => {
    const backend = new AcpBackend({
      agentName: 'antigravity',
      cwd: '/tmp',
      command: 'agy',
      args: ['acp'],
    });
    const emitted: AgentMessage[] = [];
    backend.onMessage((msg) => emitted.push(msg));

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    const encoder = new TextEncoder();
    let enqueueRaw!: (line: string) => void;
    let closeRaw!: () => void;
    const rawReadable = new ReadableStream<Uint8Array>({
      start(controller) {
        enqueueRaw = (line) => controller.enqueue(encoder.encode(`${line}\n`));
        closeRaw = () => controller.close();
      },
    });
    const writable = new WritableStream<Uint8Array>();
    const stream = ndJsonStream(writable, rawReadable);
    stream.readable = stream.readable.pipeThrough(new TransformStream({
      transform(message, controller) {
        controller.enqueue(normalizeIncomingAcpMessage(message));
      },
    }));

    const connection = new ClientSideConnection(
      () => ({
        sessionUpdate: async (params) => {
          handleUpdate(params);
        },
        requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
      }),
      stream,
    );

    // 1) Name/args-only update_steps (no title, no rawInput) survives SDK Zod validation
    enqueueRaw(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-sdk',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'call_args_only',
          name: 'update_steps',
          kind: 'other',
          status: 'in_progress',
          args: { steps: [{ title: 'SDK step', status: 'in_progress' }] },
        },
      },
    }));
    enqueueRaw(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-sdk',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'call_args_only',
          status: 'completed',
        },
      },
    }));

    // 2) status: 'cancelled' survives zToolCallStatus validation and cancels tracked update_steps cleanly
    enqueueRaw(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-sdk',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'call_cancel_sdk',
          title: 'Run update_steps',
          kind: 'other',
          status: 'in_progress',
          rawInput: { steps: [{ title: 'Should cancel', status: 'pending' }] },
        },
      },
    }));
    enqueueRaw(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-sdk',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'call_cancel_sdk',
          status: 'cancelled',
        },
      },
    }));

    // 3) Generic tool status: 'cancelled' also survives SDK validation
    enqueueRaw(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-sdk',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'call_generic_cancel',
          title: 'Run command',
          kind: 'execute',
          status: 'in_progress',
        },
      },
    }));
    enqueueRaw(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-sdk',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'call_generic_cancel',
          status: 'cancelled',
        },
      },
    }));

    // 4) rawInput: null + args.steps and rawOutput: null + error both survive SDK validation
    enqueueRaw(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-sdk',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'call_null_raw_input',
          title: 'Run update_steps',
          kind: 'other',
          status: 'completed',
          rawInput: null,
          args: { steps: [{ title: 'Null rawInput step', status: 'done' }] },
        },
      },
    }));
    enqueueRaw(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-sdk',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'call_null_raw_output',
          title: 'Run update_steps',
          kind: 'other',
          status: 'failed',
          rawOutput: null,
          error: 'Checklist update rejected',
        },
      },
    }));

    closeRaw();
    await connection.closed;

    expect(emitted.filter((m) => m.type === 'event' && m.name === 'plan')).toEqual([
      {
        type: 'event',
        name: 'plan',
        payload: { entries: [{ content: 'SDK step', status: 'in_progress' }] },
      },
      {
        type: 'event',
        name: 'plan',
        payload: { entries: [{ content: 'Null rawInput step', status: 'completed' }] },
      },
    ]);
    expect(emitted).toContainEqual({
      type: 'tool-result',
      toolName: 'TodoWrite',
      status: 'failed',
      result: 'Checklist update rejected',
      callId: 'call_null_raw_output',
    });
    expect(emitted.some((m) => m.type === 'tool-call' && m.callId === 'call_cancel_sdk')).toBe(false);
    expect(emitted).toContainEqual(expect.objectContaining({
      type: 'tool-result',
      callId: 'call_generic_cancel',
      status: 'cancelled',
    }));
    await backend.dispose();
  });

  it('keeps a tool call on the generic path when it started generically before being named update_steps', async () => {
    const backend = new AcpBackend({
      agentName: 'antigravity',
      cwd: '/tmp',
      command: 'agy',
      args: ['acp'],
    });
    const emitted: AgentMessage[] = [];
    backend.onMessage((msg) => emitted.push(msg));

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_late_name',
        title: 'Running tool',
        kind: 'other',
        status: 'in_progress',
      },
    });
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_late_name',
        title: 'Run update_steps',
        kind: 'other',
        status: 'completed',
        rawInput: { steps: [{ title: 'Late identified step', status: 'done' }] },
      },
    });

    // Generic tool call is properly closed and its timeout cleared (no orphaned running tool or leaked timer)
    expect(emitted).toContainEqual(expect.objectContaining({ type: 'tool-call', callId: 'call_late_name' }));
    expect(emitted).toContainEqual(expect.objectContaining({ type: 'tool-result', callId: 'call_late_name', status: 'completed' }));
    expect((backend as unknown as { activeToolCalls: Set<string> }).activeToolCalls.size).toBe(0);
    expect((backend as unknown as { toolCallTimeouts: Map<string, unknown> }).toolCallTimeouts.size).toBe(0);
    await backend.dispose();
  });

  it('publishes completed update_steps immediately while keeping an active prompt busy until nativePrompt resolves', async () => {
    const backend = new AcpBackend({
      agentName: 'antigravity',
      cwd: '/tmp',
      command: 'agy',
      args: ['acp'],
    });
    const emitted: AgentMessage[] = [];
    backend.onMessage((msg) => emitted.push(msg));

    const handleUpdate = (backend as unknown as { handleSessionUpdate: (params: unknown) => void }).handleSessionUpdate.bind(backend);
    let resolvePrompt!: (value: { stopReason: string }) => void;
    (backend as unknown as { acpSessionId: string }).acpSessionId = 'sess-agy';
    (backend as unknown as { connection: { prompt: () => Promise<{ stopReason: string }> } }).connection = {
      prompt: () => new Promise((resolve) => {
        resolvePrompt = resolve;
      }),
    };

    const promptPromise = backend.sendPrompt('sess-agy', 'Plan and work');
    // One-shot completed update_steps while prompt is still executing
    handleUpdate({
      sessionId: 'sess-agy',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_oneshot',
        title: 'Run update_steps',
        kind: 'other',
        status: 'completed',
        rawInput: { steps: [{ title: 'Investigate', status: 'in_progress' }] },
      },
    });

    // Checklist publishes immediately, but NO premature idle is emitted while prompt is active
    expect(emitted.filter((m) => m.type === 'event' && m.name === 'plan')).toHaveLength(1);
    expect(emitted.some((m) => m.type === 'status' && m.status === 'idle')).toBe(false);

    resolvePrompt({ stopReason: 'end_turn' });
    await promptPromise;
    expect(emitted.filter((m) => m.type === 'status' && m.status === 'idle')).toHaveLength(1);
    await backend.dispose();
  });

  it('preserves raw whitespace in toolCall.locations without silently trimming paths', () => {
    const normalized = normalizeAcpPermissionRequest({
      sessionId: 'session-1',
      toolCall: {
        toolCallId: 'call-space',
        toolName: 'read_file',
        kind: 'read',
        locations: [{ path: 'sub /escape-link/task.json' }, ' /etc/passwd '],
        rawInput: { Path: 'src/index.ts' },
      } as any,
      options: [],
    }, () => 'fallback-id');
    expect(normalized.identity?.locations).toEqual(['sub /escape-link/task.json', ' /etc/passwd ']);
  });
});
