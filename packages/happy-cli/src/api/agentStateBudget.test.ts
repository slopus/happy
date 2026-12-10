import { describe, expect, it } from 'vitest';
import type { AgentState } from './types';
import {
  compactAgentState,
  compactCompletedArguments,
  MAX_COMPLETED_AGENT_ARGUMENT_BYTES,
  MAX_COMPLETED_AGENT_REQUESTS,
  MAX_COMPLETED_AGENT_REQUEST_BYTES,
} from './agentStateBudget';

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

    expect(Object.keys(compacted.completedRequests ?? {})).toHaveLength(MAX_COMPLETED_AGENT_REQUESTS);
    expect(compacted.completedRequests?.['call-399']).toBe(completedRequests['call-399']);
    expect(compacted.completedRequests?.['call-350']).toBe(completedRequests['call-350']);
    expect(compacted.completedRequests?.['call-349']).toBeUndefined();
    expect(JSON.stringify(state)).toBe(before);
    expect(compactAgentState(compacted)).toBe(compacted);
  });

  it('compacts bulky arguments while preserving decision metadata and compact locators', () => {
    const completedRequests = Object.fromEntries(Array.from({ length: 80 }, (_, index) => [
      `审批-"\\-${index}`,
      approval(index, { path: `/tmp/file-${index}.md`, Content: '猫😀"\\\n'.repeat(1200) }),
    ]));
    const compacted = compactAgentState({ completedRequests });
    const compactedBytes = Buffer.byteLength(JSON.stringify(compacted.completedRequests), 'utf8');

    expect(compactedBytes).toBeLessThanOrEqual(MAX_COMPLETED_AGENT_REQUEST_BYTES);
    expect(Object.keys(compacted.completedRequests ?? {})).toHaveLength(MAX_COMPLETED_AGENT_REQUESTS);
    expect(compacted.completedRequests?.['审批-"\\-79']).toEqual({
      ...completedRequests['审批-"\\-79'],
      arguments: { path: '/tmp/file-79.md' },
    });
    expect(compacted.completedRequests?.['审批-"\\-0']).toBeUndefined();
    expect(compactAgentState(compacted)).toBe(compacted);
  });

  it('omits oversized locator keys instead of writing truncated values and retains shorter verbatim locators', () => {
    const compacted = compactCompletedArguments({
      DirectoryPath: '/'.repeat(600),
      CommandLine: '测试😀'.repeat(200),
      url: 'https://example.com/status',
      query: 42,
      Content: 'huge body'.repeat(500),
    }) as Record<string, unknown>;

    expect(compacted).toEqual({
      url: 'https://example.com/status',
      query: 42,
    });
    expect(Buffer.byteLength(JSON.stringify(compacted), 'utf8')).toBeLessThanOrEqual(MAX_COMPLETED_AGENT_ARGUMENT_BYTES);
  });

  it('compacts oversized bare string and array arguments to empty objects without partial truncation', () => {
    expect(compactCompletedArguments('x'.repeat(2000))).toEqual({});
    expect(compactCompletedArguments(['a'.repeat(600), 'b'])).toEqual({});
    expect(compactCompletedArguments('short string')).toBe('short string');
  });

  it('strips a 1 MiB completed argument instead of dropping the approval decision', () => {
    const small = approval(10);
    const oversized = approval(11, { Content: 'x'.repeat(1024 * 1024) });
    const compacted = compactAgentState({
      completedRequests: { oversized, small },
    });

    expect(Object.keys(compacted.completedRequests ?? {})).toEqual(['oversized', 'small']);
    expect(compacted.completedRequests?.oversized).toEqual({ ...oversized, arguments: {} });
    expect(compacted.completedRequests?.small).toBe(small);
  });

  it('keeps an exact byte budget and skips an entry whose non-argument metadata exceeds it', () => {
    const exact = { ...approval(10), reason: '' };
    const overhead = Buffer.byteLength(JSON.stringify({ exact }), 'utf8');
    exact.reason = 'x'.repeat(MAX_COMPLETED_AGENT_REQUEST_BYTES - overhead);
    const state: AgentState = { completedRequests: { exact } };
    expect(Buffer.byteLength(JSON.stringify(state.completedRequests), 'utf8')).toBe(MAX_COMPLETED_AGENT_REQUEST_BYTES);
    expect(compactAgentState(state)).toBe(state);

    const oversized = { ...exact, reason: exact.reason + 'x' };
    const small = approval(5);
    const compacted = compactAgentState({ completedRequests: { exact: oversized, small } });
    expect(Object.keys(compacted.completedRequests ?? {})).toEqual(['small']);
    expect(compacted.completedRequests?.small).toBe(small);
  });

  it('preserves exact active requests and lifecycle fields while compacting inherited approvals', () => {
    const requests = {
      shared: { tool: 'execute', arguments: { CommandLine: '完整待审批内容'.repeat(100_000) }, createdAt: 500 },
    };
    const turnStatus = { status: 'completed' as const, updatedAt: 600, turnId: 'root-turn' };
    const state: AgentState = {
      requests,
      completedRequests: {
        shared: approval(1, { TargetFile: '/repo/a.ts', Content: '旧审批参数'.repeat(100_000) }),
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
    expect(Object.keys(compacted.completedRequests ?? {})).toEqual(['recent', 'shared']);
    expect(compacted).toEqual({
      ...state,
      completedRequests: {
        recent: state.completedRequests!.recent,
        shared: { ...state.completedRequests!.shared, arguments: { TargetFile: '/repo/a.ts' } },
      },
    });
    expect(state.completedRequests!.shared.arguments.Content).toContain('旧审批参数');
  });

  it('uses creation time and then stable call IDs when completion times tie', () => {
    const completedRequests = Object.fromEntries(Array.from({ length: MAX_COMPLETED_AGENT_REQUESTS - 1 }, (_, index) => [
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
      ...Array.from({ length: MAX_COMPLETED_AGENT_REQUESTS }, (_, index) => [`call-${index}`, approval(index)]),
    ]))) as NonNullable<AgentState['completedRequests']>;
    const compacted = compactAgentState({ completedRequests });

    expect(Object.keys(compacted.completedRequests ?? {})).toHaveLength(MAX_COMPLETED_AGENT_REQUESTS);
    expect(Object.hasOwn(compacted.completedRequests!, '__proto__')).toBe(true);
    expect(compacted.completedRequests!.__proto__).toBe(completedRequests.__proto__);
    expect(Object.getPrototypeOf(compacted.completedRequests)).toBe(Object.prototype);
    expect(compacted.completedRequests?.['call-0']).toBeUndefined();
  });
});
