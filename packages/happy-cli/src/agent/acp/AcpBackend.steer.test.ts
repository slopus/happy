import { describe, expect, it, vi } from 'vitest';
import { AcpBackend, supportsAntigravitySteer } from './AcpBackend';
import type { AgentMessage } from '@/agent/core';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function connectedAntigravityBackend(
  connection: { prompt: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> },
  options: { agentName?: string; version?: string | null; acceptsImages?: boolean } = {},
) {
  const backend = new AcpBackend({
    agentName: options.agentName ?? 'antigravity',
    cwd: '/tmp',
    command: '/unused',
  });
  Reflect.set(backend, 'connection', connection);
  Reflect.set(backend, 'acpSessionId', 'native-session');
  Reflect.set(backend, 'agentVersion', options.version === undefined ? '1.5.21' : options.version);
  Reflect.set(backend, 'acceptsImages', options.acceptsImages ?? true);
  const messages: AgentMessage[] = [];
  backend.onMessage((message) => messages.push(message));
  return { backend, messages };
}

describe('supportsAntigravitySteer', () => {
  it('enables steering only for Antigravity ACP >= 1.5.0', () => {
    expect(supportsAntigravitySteer('antigravity', '1.5.0')).toBe(true);
    expect(supportsAntigravitySteer('antigravity', '1.5.21')).toBe(true);
    expect(supportsAntigravitySteer('antigravity', 'v1.6.0-beta.1')).toBe(true);
    expect(supportsAntigravitySteer('antigravity', '2.0.0')).toBe(true);
    expect(supportsAntigravitySteer('antigravity', '1.4.9')).toBe(false);
    expect(supportsAntigravitySteer('antigravity', '0.9.9')).toBe(false);
    expect(supportsAntigravitySteer('antigravity', null)).toBe(false);
    expect(supportsAntigravitySteer('antigravity', undefined)).toBe(false);
    expect(supportsAntigravitySteer('opencode', '1.19.5')).toBe(false);
    expect(supportsAntigravitySteer('gemini', '1.5.21')).toBe(false);
  });
});

describe('AcpBackend mid-turn steering', () => {
  it('keeps sendPrompt open across single and consecutive steer handoffs until the latest prompt finishes', async () => {
    const p1 = deferred<{ stopReason: string }>();
    const p2 = deferred<{ stopReason: string }>();
    const p3 = deferred<{ stopReason: string }>();
    const connection = {
      prompt: vi.fn()
        .mockReturnValueOnce(p1.promise)
        .mockReturnValueOnce(p2.promise)
        .mockReturnValueOnce(p3.promise),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const { backend, messages } = connectedAntigravityBackend(connection);

    let turnFinished = false;
    const turn = backend.sendPrompt('logical-session', 'initial task').then(() => {
      turnFinished = true;
    });

    // Steer #1: server immediately resolves p1 with end_turn while keeping p2 running.
    const steer1 = backend.steerPrompt('logical-session', 'FIRST_CODE');
    p1.resolve({ stopReason: 'end_turn' });
    await steer1;
    await Promise.resolve();
    expect(turnFinished).toBe(false);

    // Steer #2: server immediately resolves p2 with end_turn while keeping p3 running.
    const steer2 = backend.steerPrompt('logical-session', 'SECOND_CODE');
    p2.resolve({ stopReason: 'end_turn' });
    await steer2;
    await Promise.resolve();
    expect(turnFinished).toBe(false);

    expect(connection.prompt).toHaveBeenCalledTimes(3);
    expect(connection.prompt).toHaveBeenNthCalledWith(2, {
      sessionId: 'native-session',
      prompt: [{ type: 'text', text: 'FIRST_CODE' }],
    });
    expect(connection.prompt).toHaveBeenNthCalledWith(3, {
      sessionId: 'native-session',
      prompt: [{ type: 'text', text: 'SECOND_CODE' }],
    });

    // Final steered prompt settles -> original sendPrompt completes.
    p3.resolve({ stopReason: 'end_turn' });
    await turn;
    expect(turnFinished).toBe(true);
    expect(messages.some((m) => m.type === 'event' && m.name === 'prompt_cancelled')).toBe(false);
  });

  it('rolls back activePrompt when agy acp rejects steering during a permission wait', async () => {
    const p1 = deferred<{ stopReason: string }>();
    const p2 = deferred<{ stopReason: string }>();
    const connection = {
      prompt: vi.fn()
        .mockReturnValueOnce(p1.promise)
        .mockReturnValueOnce(p2.promise),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const { backend } = connectedAntigravityBackend(connection);

    let turnFinished = false;
    const turn = backend.sendPrompt('logical-session', 'initial task').then(() => {
      turnFinished = true;
    });

    const steer = backend.steerPrompt('logical-session', 'PERM_CODE');
    p2.reject({
      code: -32603,
      message: "Can't add this prompt to session: the running prompt is waiting for a permission or question answer",
    });

    await expect(steer).rejects.toMatchObject({ code: -32603 });
    expect(turnFinished).toBe(false);
    expect(Reflect.get(backend, 'activePrompt')).toBe(p1.promise);

    // Original prompt continues uninterrupted and completes normally.
    p1.resolve({ stopReason: 'end_turn' });
    await turn;
    expect(turnFinished).toBe(true);
    expect(Reflect.get(backend, 'activePrompt')).toBeNull();
  });

  it('forwards image attachments in steerPrompt and supports image-only steers', async () => {
    const p1 = deferred<{ stopReason: string }>();
    const p2 = deferred<{ stopReason: string }>();
    const connection = {
      prompt: vi.fn()
        .mockReturnValueOnce(p1.promise)
        .mockReturnValueOnce(p2.promise),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const { backend } = connectedAntigravityBackend(connection);

    const turn = backend.sendPrompt('logical-session', 'initial task');
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const steer = backend.steerPrompt('logical-session', '', [{ data: bytes, mimeType: 'image/png', name: 'shot.png' }]);
    p1.resolve({ stopReason: 'end_turn' });
    await steer;

    expect(connection.prompt).toHaveBeenNthCalledWith(2, {
      sessionId: 'native-session',
      prompt: [{ type: 'image', data: bytes.toString('base64'), mimeType: 'image/png' }],
    });

    p2.resolve({ stopReason: 'end_turn' });
    await turn;
  });

  it('cancels the latest steered prompt and awaits its cancelled settlement', async () => {
    const p1 = deferred<{ stopReason: string }>();
    const p2 = deferred<{ stopReason: string }>();
    const connection = {
      prompt: vi.fn()
        .mockReturnValueOnce(p1.promise)
        .mockReturnValueOnce(p2.promise),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const { backend, messages } = connectedAntigravityBackend(connection);

    const turn = backend.sendPrompt('logical-session', 'long task');
    const steer = backend.steerPrompt('logical-session', 'steer note');
    p1.resolve({ stopReason: 'end_turn' });
    await steer;

    let cancelled = false;
    const cancellation = backend.cancel('logical-session').then(() => {
      cancelled = true;
    });
    await Promise.resolve();
    expect(connection.cancel).toHaveBeenCalledWith({ sessionId: 'native-session' });
    expect(cancelled).toBe(false);

    // Steering while cancellation is in progress is rejected.
    await expect(backend.steerPrompt('logical-session', 'too late')).rejects.toThrow('cancellation is in progress');

    p2.resolve({ stopReason: 'cancelled' });
    await Promise.all([turn, cancellation]);
    expect(cancelled).toBe(true);
    expect(messages).toContainEqual({ type: 'event', name: 'prompt_cancelled', payload: {} });
    expect(messages).toContainEqual({ type: 'status', status: 'idle' });
  });

  it('rejects steerPrompt when idle or when backend does not support steering', async () => {
    const connection = { prompt: vi.fn(), cancel: vi.fn() };
    const { backend } = connectedAntigravityBackend(connection);
    await expect(backend.steerPrompt('logical-session', 'note')).rejects.toThrow('No active ACP turn');

    const { backend: oldAgy } = connectedAntigravityBackend(connection, { version: '1.4.9' });
    await expect(oldAgy.steerPrompt('logical-session', 'note')).rejects.toThrow('not supported');

    const { backend: opencode } = connectedAntigravityBackend(connection, { agentName: 'opencode', version: '1.19.5' });
    await expect(opencode.steerPrompt('logical-session', 'note')).rejects.toThrow('not supported');
  });

  it('handles a closing-window steer when the steered prompt settles immediately before the prior prompt', async () => {
    const p1 = deferred<{ stopReason: string }>();
    const p2 = deferred<{ stopReason: string }>();
    const connection = {
      prompt: vi.fn()
        .mockReturnValueOnce(p1.promise)
        .mockReturnValueOnce(p2.promise),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const { backend } = connectedAntigravityBackend(connection);

    let turnFinished = false;
    const turn = backend.sendPrompt('logical-session', 'short closing task').then(() => {
      turnFinished = true;
    });

    const steer = backend.steerPrompt('logical-session', 'CLOSING_TOKEN');
    // Simulate steered prompt settling before p1 resolves (steered_settled branch).
    p2.resolve({ stopReason: 'end_turn' });
    await steer;
    await Promise.resolve();
    expect(turnFinished).toBe(false);

    // Once p1 resolves, sendPrompt observes activePrompt=p2 (already resolved) and completes cleanly.
    p1.resolve({ stopReason: 'end_turn' });
    await turn;
    expect(turnFinished).toBe(true);
    expect(Reflect.get(backend, 'activePrompt')).toBeNull();
  });

  it('rejects a queued steerPrompt on steerTail when the active turn terminates before it runs', async () => {
    const p1 = deferred<{ stopReason: string }>();
    const p2 = deferred<{ stopReason: string }>();
    const connection = {
      prompt: vi.fn()
        .mockReturnValueOnce(p1.promise)
        .mockReturnValueOnce(p2.promise),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const { backend } = connectedAntigravityBackend(connection);

    const turn = backend.sendPrompt('logical-session', 'finishing task');
    // First steer enters run(); second steer queues behind it on steerTail.
    const steer1 = backend.steerPrompt('logical-session', 'FIRST_CLOSING');
    const steer2 = backend.steerPrompt('logical-session', 'QUEUED_AFTER_FAILURE');

    // If p1 fails mid-handoff, steer1 clears activePrompt so the queued steer2 rejects without invoking prompt again.
    p1.reject(new Error('turn ended unexpectedly'));
    await expect(steer1).rejects.toThrow('turn ended unexpectedly');
    await expect(steer2).rejects.toThrow('No active ACP turn to steer');
    await expect(turn).rejects.toThrow('turn ended unexpectedly');

    expect(connection.prompt).toHaveBeenCalledTimes(2);
    expect(Reflect.get(backend, 'activePrompt')).toBeNull();
  });

  it('rejects steerPrompt immediately after a steered turn finishes naturally', async () => {
    const p1 = deferred<{ stopReason: string }>();
    const p2 = deferred<{ stopReason: string }>();
    const connection = {
      prompt: vi.fn()
        .mockReturnValueOnce(p1.promise)
        .mockReturnValueOnce(p2.promise),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const { backend } = connectedAntigravityBackend(connection);

    const turn = backend.sendPrompt('logical-session', 'short task');
    const steer = backend.steerPrompt('logical-session', 'PRE_END');
    p1.resolve({ stopReason: 'end_turn' });
    await steer;
    p2.resolve({ stopReason: 'end_turn' });
    await turn;

    await expect(backend.steerPrompt('logical-session', 'POST_END')).rejects.toThrow('No active ACP turn to steer');
    expect(connection.prompt).toHaveBeenCalledTimes(2);
    expect(Reflect.get(backend, 'activePrompt')).toBeNull();
  });
});
