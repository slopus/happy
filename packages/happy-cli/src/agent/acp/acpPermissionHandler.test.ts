import { describe, expect, it } from 'vitest';
import type { ApiSessionClient } from '@/api/apiSession';
import { GenericAcpPermissionHandler } from './runAcp';

type State = { requests?: Record<string, unknown>; completedRequests?: Record<string, { status: string; decision?: string }> };

function fakeSession() {
  let state: State = {};
  const handlers = new Map<string, (arg: unknown) => Promise<unknown>>();
  const session = {
    rpcHandlerManager: {
      registerHandler: (name: string, fn: (arg: unknown) => Promise<unknown>) => handlers.set(name, fn),
    },
    updateAgentState: (fn: (s: State) => State) => {
      state = fn(state);
    },
  } as unknown as ApiSessionClient;
  return { session, handlers, state: () => state };
}

describe('GenericAcpPermissionHandler', () => {
  it.each(['yolo', 'bypassPermissions'])('approves on its own in %s mode', async (mode) => {
    const s = fakeSession();
    const handler = new GenericAcpPermissionHandler(s.session, 'agy', () => mode);
    await expect(handler.handleToolCall('t1', 'execute', { command: 'git --version' })).resolves.toEqual({ decision: 'approved' });
    expect(s.state().requests?.t1).toBeUndefined();
    expect(s.state().completedRequests?.t1).toBeUndefined();
  });

  it.each([undefined, 'default', 'acceptEdits', 'safe-yolo', 'plan'])('asks the app in mode %s', async (mode) => {
    const s = fakeSession();
    const handler = new GenericAcpPermissionHandler(s.session, 'agy', () => mode);
    const result = handler.handleToolCall('t2', 'execute', {});
    expect(s.state().requests?.t2).toBeDefined();
    await s.handlers.get('permission')!({ id: 't2', approved: false, decision: 'denied' });
    await expect(result).resolves.toEqual({ decision: 'denied' });
  });

  it('reads the mode per request', async () => {
    const s = fakeSession();
    let mode: string | undefined = 'default';
    const handler = new GenericAcpPermissionHandler(s.session, 'agy', () => mode);
    void handler.handleToolCall('a', 'execute', {});
    expect(s.state().requests?.a).toBeDefined();
    mode = 'yolo';
    await expect(handler.handleToolCall('b', 'execute', {})).resolves.toEqual({ decision: 'approved' });
  });
});
