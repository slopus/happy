import { describe, expect, it } from 'vitest';
import type { AgentState } from './types';
import { compactAgentState } from './agentStateBudget';

type CompletedRequest = NonNullable<AgentState['completedRequests']>[string];

const approval = (completedAt: number, argumentsValue: unknown = {}): CompletedRequest => ({
  tool: 'edit',
  arguments: argumentsValue,
  createdAt: completedAt - 1,
  completedAt,
  status: 'approved',
  decision: 'approved',
  optionId: 'allow',
});

describe('agent state completed approval budget', () => {
  it('preserves a state already within the budget by reference', () => {
    const state: AgentState = { completedRequests: { recent: approval(10) } };
    expect(compactAgentState(state)).toBe(state);
    const noApprovals: AgentState = { queuedMessages: 0 };
    expect(compactAgentState(noApprovals)).toBe(noApprovals);
  });

  it('retains the newest decisions when hundreds of approvals have accumulated', () => {
    const completedRequests = Object.fromEntries(Array.from({ length: 400 }, (_, index) => [
      `call-${index}`,
      approval(index, { path: `file-${index}.md` }),
    ]));
    const state: AgentState = { completedRequests };
    const before = JSON.stringify(state);
    const compacted = compactAgentState(state);

    expect(Object.keys(compacted.completedRequests ?? {})).toHaveLength(100);
    expect(compacted.completedRequests?.['call-399']).toBe(completedRequests['call-399']);
    expect(compacted.completedRequests?.['call-300']).toBe(completedRequests['call-300']);
    expect(compacted.completedRequests?.['call-299']).toBeUndefined();
    expect(JSON.stringify(state)).toBe(before);
    expect(compactAgentState(compacted)).toBe(compacted);
  });

  it('bounds serialized UTF-8 bytes including escaped keys and values', () => {
    const completedRequests = Object.fromEntries(Array.from({ length: 80 }, (_, index) => [
      `审批-"\\-${index}`,
      approval(index, { Content: '猫😀"\\\n'.repeat(1200) }),
    ]));
    const compacted = compactAgentState({ completedRequests });
    const compactedBytes = Buffer.byteLength(JSON.stringify(compacted.completedRequests));

    expect(compactedBytes).toBeLessThanOrEqual(128 * 1024);
    expect(Object.keys(compacted.completedRequests ?? {}).length).toBeGreaterThan(0);
    expect(compacted.completedRequests?.['审批-"\\-79']).toBe(completedRequests['审批-"\\-79']);
    expect(compacted.completedRequests?.['审批-"\\-0']).toBeUndefined();
  });

  it('skips a single oversized completed argument and keeps smaller recent decisions', () => {
    const small = approval(10);
    const compacted = compactAgentState({
      completedRequests: {
        oversized: approval(11, { Content: 'x'.repeat(1024 * 1024) }),
        small,
      },
    });

    expect(Object.keys(compacted.completedRequests ?? {})).toEqual(['small']);
    expect(compacted.completedRequests?.small).toBe(small);
  });

  it('keeps an exact byte budget and drops an approval that exceeds it by one byte', () => {
    const exact = approval(10, { Content: '' });
    const overhead = Buffer.byteLength(JSON.stringify({ exact }));
    exact.arguments.Content = 'x'.repeat(128 * 1024 - overhead);
    const state: AgentState = { completedRequests: { exact } };
    expect(Buffer.byteLength(JSON.stringify(state.completedRequests))).toBe(131072);
    expect(compactAgentState(state)).toBe(state);

    const oversized = { ...exact, arguments: { Content: exact.arguments.Content + 'x' } };
    const compacted = compactAgentState({ completedRequests: { exact: oversized } });
    expect(Object.keys(compacted.completedRequests ?? {})).toEqual([]);
  });

  it('preserves exact active requests and lifecycle fields while compacting inherited approvals', () => {
    const requests = {
      shared: { tool: 'execute', arguments: { CommandLine: '完整待审批内容'.repeat(100_000) }, createdAt: 500 },
    };
    const turnStatus = { status: 'completed' as const, updatedAt: 600, turnId: 'root-turn' };
    const state: AgentState = {
      requests,
      completedRequests: {
        shared: approval(1, { Content: '旧审批参数'.repeat(100_000) }),
        recent: { ...approval(2), status: 'denied', decision: 'denied', reason: 'user denied' },
      },
      turnStatus,
      queuedMessages: 3,
      controlledByUser: false,
      claudeThinking: false,
    };
    const compacted = compactAgentState(state);

    expect(compacted.requests).toBe(requests);
    expect(compacted.requests?.shared.arguments).toBe(requests.shared.arguments);
    expect(compacted.turnStatus).toBe(turnStatus);
    expect(Object.keys(compacted.completedRequests ?? {})).toEqual(['recent']);
    expect(compacted).toEqual({
      ...state,
      completedRequests: { recent: state.completedRequests!.recent },
    });
    expect(state.completedRequests!.shared).toBeDefined();
  });

  it('uses creation time and then stable call IDs when completion times tie', () => {
    const completedRequests = Object.fromEntries(Array.from({ length: 99 }, (_, index) => [
      `later-${index}`,
      approval(30 + index),
    ]));
    completedRequests.z = { ...approval(10), createdAt: 9 };
    completedRequests.a = { ...approval(10), createdAt: 9 };
    completedRequests.createdEarlier = { ...approval(10), createdAt: 8 };
    const reverseInsertion = Object.fromEntries(Object.entries(completedRequests).reverse());

    const compacted = compactAgentState({ completedRequests });
    expect(compacted.completedRequests?.a).toBe(completedRequests.a);
    expect(compacted.completedRequests?.z).toBeUndefined();
    expect(compacted.completedRequests?.createdEarlier).toBeUndefined();
    expect(compactAgentState({ completedRequests: reverseInsertion })).toEqual(compacted);
  });

  it('retains a call named __proto__ as an own data property when compacting', () => {
    const completedRequests = JSON.parse(JSON.stringify(Object.fromEntries([
      ['__proto__', approval(1000)],
      ...Array.from({ length: 100 }, (_, index) => [`call-${index}`, approval(index)]),
    ]))) as NonNullable<AgentState['completedRequests']>;
    const compacted = compactAgentState({ completedRequests });

    expect(Object.keys(compacted.completedRequests ?? {})).toHaveLength(100);
    expect(Object.hasOwn(compacted.completedRequests!, '__proto__')).toBe(true);
    expect(compacted.completedRequests!.__proto__).toBe(completedRequests.__proto__);
    expect(Object.getPrototypeOf(compacted.completedRequests)).toBe(Object.prototype);
    expect(compacted.completedRequests?.['call-0']).toBeUndefined();
  });
});
