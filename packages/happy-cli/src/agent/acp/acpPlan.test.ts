import { describe, expect, it } from 'vitest';
import { createAntigravityUpdateStepsTracker, normalizeAcpPlanEntries } from './acpPlan';

describe('normalizeAcpPlanEntries', () => {
  it('normalizes Antigravity update_steps steps and statuses', () => {
    expect(
      normalizeAcpPlanEntries({
        steps: [
          { title: 'Read release rules', status: 'done' },
          { title: 'Create iteration', status: 'in_progress' },
          { title: 'Publish DEV', status: 'pending' },
          { title: 'Optional check', status: 'skipped' },
          { title: 'Verify PROD', status: 'failed' },
        ],
      }),
    ).toEqual([
      { content: 'Read release rules', status: 'completed' },
      { content: 'Create iteration', status: 'in_progress' },
      { content: 'Publish DEV', status: 'pending' },
      { content: 'Optional check', status: 'skipped' },
      { content: 'Verify PROD', status: 'failed' },
    ]);
  });

  it('normalizes standard ACP plan entries with priority and id', () => {
    expect(
      normalizeAcpPlanEntries({
        entries: [
          { id: 's1', content: 'Inspect repo', status: 'completed', priority: 'high' },
          { content: 'Run tests', status: 'inProgress', priority: 'medium' },
          { content: 'Old step', status: 'cancelled' },
          { content: '   ', status: 'pending' },
        ],
      }),
    ).toEqual([
      { id: 's1', content: 'Inspect repo', status: 'completed', priority: 'high' },
      { content: 'Run tests', status: 'in_progress', priority: 'medium' },
      { content: 'Old step', status: 'skipped' },
    ]);
  });

  it('distinguishes explicit empty arrays from malformed or non-plan payloads', () => {
    expect(normalizeAcpPlanEntries({ entries: [] })).toEqual([]);
    expect(normalizeAcpPlanEntries({ steps: [] })).toEqual([]);
    expect(normalizeAcpPlanEntries({ entries: [{ content: '   ' }, 42] })).toBeNull();
    expect(normalizeAcpPlanEntries(null)).toBeNull();
    expect(normalizeAcpPlanEntries({ command: 'ls' })).toBeNull();
  });
});

describe('createAntigravityUpdateStepsTracker', () => {
  it('buffers agy 1.5.16 Run update_steps on tool_call and commits only on completed', () => {
    const tracker = createAntigravityUpdateStepsTracker();

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'update-steps-1',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: {
          steps: [
            { title: 'Create a.txt', status: 'in_progress' },
            { title: 'Create b.txt', status: 'pending' },
          ],
        },
      }),
    ).toEqual({ action: 'drop', toolCallId: 'update-steps-1', lifecycle: 'started' });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'update-steps-1',
        status: 'completed',
      }),
    ).toEqual({
      action: 'plan',
      toolCallId: 'update-steps-1',
      lifecycle: 'terminal',
      entries: [
        { content: 'Create a.txt', status: 'in_progress' },
        { content: 'Create b.txt', status: 'pending' },
      ],
    });
  });

  it('commits agy 1.5.21 repeated rawInput once on completed and ignores stale replays of terminal IDs', () => {
    const tracker = createAntigravityUpdateStepsTracker();
    const steps = [
      { status: 'in_progress', title: 'Step A' },
      { status: 'pending', title: 'Step B' },
      { status: 'skipped', title: 'Step C' },
    ];

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_1',
        name: 'update_steps',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        args: { steps },
        rawInput: { steps },
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_1', lifecycle: 'started' });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_1',
        name: 'update_steps',
        title: 'Run update_steps',
        kind: 'other',
        status: 'completed',
        args: { steps },
        rawInput: { steps },
      }),
    ).toEqual({
      action: 'plan',
      toolCallId: 'call_1',
      lifecycle: 'terminal',
      entries: [
        { content: 'Step A', status: 'in_progress' },
        { content: 'Step B', status: 'pending' },
        { content: 'Step C', status: 'skipped' },
      ],
    });

    // Replaying the completed call_1 after a newer checklist cannot roll back the plan
    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_1',
        name: 'update_steps',
        title: 'Run update_steps',
        kind: 'other',
        status: 'completed',
        rawInput: { steps },
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_1', lifecycle: 'none' });
  });

  it('surfaces failure feedback for failed update_steps and silently drops cancelled calls without committing steps', () => {
    const tracker = createAntigravityUpdateStepsTracker();

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_rejected',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: [{ title: 'Rejected plan', status: 'in_progress' }] },
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_rejected', lifecycle: 'started' });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_rejected',
        status: 'failed',
        rawOutput: { error: 'Steps array exceeds maximum length' },
      }),
    ).toEqual({
      action: 'error',
      toolCallId: 'call_rejected',
      errorDetail: 'Steps array exceeds maximum length',
      lifecycle: 'terminal',
    });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_cancelled',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: [{ title: 'Cancelled plan', status: 'pending' }] },
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_cancelled', lifecycle: 'started' });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_cancelled',
        status: 'cancelled',
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_cancelled', lifecycle: 'terminal' });
  });

  it('retains partial rawOutput/content diagnostic details across updates until a bare failed terminal frame', () => {
    const tracker = createAntigravityUpdateStepsTracker();

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_partial_fail',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: [{ title: 'Step 1', status: 'in_progress' }] },
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_partial_fail', lifecycle: 'started' });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_partial_fail',
        status: 'in_progress',
        content: [{ type: 'content', content: { type: 'text', text: 'Checklist schema rejected by host' } }],
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_partial_fail', lifecycle: 'none' });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_partial_fail',
        status: 'failed',
      }),
    ).toEqual({
      action: 'error',
      toolCallId: 'call_partial_fail',
      errorDetail: 'Checklist schema rejected by host',
      lifecycle: 'terminal',
    });
  });

  it('prefers terminal frame failure details over earlier progress rawOutput', () => {
    const tracker = createAntigravityUpdateStepsTracker();

    tracker.intercept('sess-1', {
      sessionUpdate: 'tool_call',
      toolCallId: 'call_progress_then_fail',
      title: 'Run update_steps',
      kind: 'other',
      status: 'in_progress',
      rawInput: { steps: [{ title: 'Step 1', status: 'in_progress' }] },
      rawOutput: { message: 'Updating tasks' },
    });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_progress_then_fail',
        status: 'failed',
        content: [{ type: 'content', content: { type: 'text', text: 'Invalid step status' } }],
      }),
    ).toEqual({
      action: 'error',
      toolCallId: 'call_progress_then_fail',
      errorDetail: 'Invalid step status',
      lifecycle: 'terminal',
    });
  });

  it('abandons pending calls so late completions from an ended prompt are dropped', () => {
    const tracker = createAntigravityUpdateStepsTracker();

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_abandoned',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: [{ title: 'Old turn step', status: 'in_progress' }] },
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_abandoned', lifecycle: 'started' });

    tracker.abandonPending();

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_abandoned',
        status: 'completed',
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_abandoned', lifecycle: 'none' });
  });

  it('commits late rawInput on completion and supports explicit empty clear', () => {
    const tracker = createAntigravityUpdateStepsTracker();

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_late',
        title: 'Run update_steps',
        kind: 'other',
        status: 'pending',
      }),
    ).toEqual({ action: 'drop', toolCallId: 'call_late', lifecycle: 'started' });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_late',
        status: 'completed',
        rawInput: { steps: [{ title: 'Late step', status: 'done' }] },
      }),
    ).toEqual({
      action: 'plan',
      toolCallId: 'call_late',
      lifecycle: 'terminal',
      entries: [{ content: 'Late step', status: 'completed' }],
    });

    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_clear',
        title: 'Run update_steps',
        kind: 'other',
        status: 'completed',
        rawInput: { steps: [] },
      }),
    ).toEqual({
      action: 'plan',
      toolCallId: 'call_clear',
      lifecycle: 'terminal',
      entries: [],
    });
  });

  it('passes unrelated tool calls through untouched', () => {
    const tracker = createAntigravityUpdateStepsTracker();
    expect(
      tracker.intercept('sess-1', {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_cmd',
        title: 'Run command',
        kind: 'execute',
        status: 'in_progress',
        rawInput: { CommandLine: 'ls' },
      }),
    ).toEqual({ action: 'pass' });
  });
});
