import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTurnWatchdog,
  DEFAULT_TURN_INACTIVITY_MS,
  DEFAULT_TURN_WARNING_MS,
  LONG_TOOL_INACTIVITY_MS,
  LONG_TOOL_WARNING_MS,
  MAX_TOOL_INACTIVITY_MS,
  resolveToolWatchdogBudget,
} from './turnWatchdog';

const minute = 60_000;

describe('resolveToolWatchdogBudget', () => {
  it('keeps standard 2m/5m budgets for regular tools', () => {
    expect(resolveToolWatchdogBudget({ toolName: 'read' })).toEqual({
      warningMs: DEFAULT_TURN_WARNING_MS,
      inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
      longRunningTool: false,
    });
    expect(resolveToolWatchdogBudget({ toolName: 'other', title: 'Run mcp_happy_thread_read', args: {} })).toEqual({
      warningMs: DEFAULT_TURN_WARNING_MS,
      inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
      longRunningTool: false,
    });
  });

  it('grants long-running 5m/30m budgets for execute commands and respects larger NotificationTimeoutSeconds up to 60m', () => {
    expect(resolveToolWatchdogBudget({ toolName: 'execute', args: {} })).toEqual({
      warningMs: LONG_TOOL_WARNING_MS,
      inactivityMs: LONG_TOOL_INACTIVITY_MS,
      longRunningTool: true,
    });
    expect(resolveToolWatchdogBudget({ toolName: 'execute', args: { NotificationTimeoutSeconds: 600 } })).toEqual({
      warningMs: LONG_TOOL_WARNING_MS,
      inactivityMs: LONG_TOOL_INACTIVITY_MS,
      longRunningTool: true,
    });
    expect(resolveToolWatchdogBudget({ toolName: 'execute', args: { NotificationTimeoutSeconds: 2400 } })).toEqual({
      warningMs: LONG_TOOL_WARNING_MS,
      inactivityMs: 45 * minute,
      longRunningTool: true,
    });
    expect(resolveToolWatchdogBudget({ toolName: 'execute', args: { NotificationTimeoutSeconds: 99_999 } })).toEqual({
      warningMs: LONG_TOOL_WARNING_MS,
      inactivityMs: MAX_TOOL_INACTIVITY_MS,
      longRunningTool: true,
    });
    expect(resolveToolWatchdogBudget({ toolName: 'other', explicitToolName: 'run_command', args: {} })).toEqual({
      warningMs: LONG_TOOL_WARNING_MS,
      inactivityMs: LONG_TOOL_INACTIVITY_MS,
      longRunningTool: true,
    });
  });

  it('extends budgets for explicit schedule DurationSeconds waits and keeps cron schedules at default', () => {
    expect(resolveToolWatchdogBudget({ toolName: 'other', title: 'Run schedule', args: { DurationSeconds: 180 } })).toEqual({
      warningMs: 5 * minute,
      inactivityMs: 8 * minute,
      longRunningTool: true,
      displayName: 'schedule',
    });
    expect(resolveToolWatchdogBudget({ toolName: 'other', title: 'Run schedule', args: { DurationSeconds: 600 } })).toEqual({
      warningMs: 12 * minute,
      inactivityMs: 15 * minute,
      longRunningTool: true,
      displayName: 'schedule',
    });
    expect(resolveToolWatchdogBudget({ toolName: 'other', title: 'Run schedule', args: { DurationSeconds: 7200 } })).toEqual({
      warningMs: 58 * minute,
      inactivityMs: MAX_TOOL_INACTIVITY_MS,
      longRunningTool: true,
      displayName: 'schedule',
    });
    expect(resolveToolWatchdogBudget({ toolName: 'other', title: 'Run schedule', args: { CronExpression: '*/5 * * * *' } })).toEqual({
      warningMs: DEFAULT_TURN_WARNING_MS,
      inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
      longRunningTool: false,
    });
  });

  it('ignores non-positive, non-finite, or non-numeric timeout hints', () => {
    for (const bad of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, '600']) {
      expect(resolveToolWatchdogBudget({ toolName: 'execute', args: { NotificationTimeoutSeconds: bad } })).toEqual({
        warningMs: LONG_TOOL_WARNING_MS,
        inactivityMs: LONG_TOOL_INACTIVITY_MS,
        longRunningTool: true,
      });
      expect(resolveToolWatchdogBudget({ toolName: 'other', title: 'Run schedule', args: { DurationSeconds: bad } })).toEqual({
        warningMs: DEFAULT_TURN_WARNING_MS,
        inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
        longRunningTool: false,
      });
    }
  });
});

describe('createTurnWatchdog', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('survives a silent 12-minute execute command even after intermediate model-output, then snaps back to 5m after completion', () => {
    const onWarning = vi.fn();
    const onStall = vi.fn();
    const watchdog = createTurnWatchdog(onWarning, onStall);

    watchdog.observe({
      type: 'tool-call',
      toolName: 'execute',
      title: 'gh pr checks 1146 --watch --interval 15',
      args: { NotificationTimeoutSeconds: 600 },
      callId: 'exec-1',
    });
    vi.advanceTimersByTime(10_000);
    watchdog.observe({ type: 'model-output', textDelta: '7/13 checks passed, waiting...' });

    vi.advanceTimersByTime(2 * minute);
    expect(onWarning).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3 * minute - 1);
    expect(onWarning).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onWarning).toHaveBeenCalledExactlyOnceWith({
      tool: 'execute',
      warningMs: LONG_TOOL_WARNING_MS,
      inactivityMs: LONG_TOOL_INACTIVITY_MS,
      longRunningTool: true,
    });

    vi.advanceTimersByTime(7 * minute);
    expect(onStall).not.toHaveBeenCalled();

    watchdog.observe({ type: 'tool-result', toolName: 'execute', result: 'all checks passed', callId: 'exec-1' });
    vi.advanceTimersByTime(5 * minute - 1);
    expect(onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStall).toHaveBeenCalledExactlyOnceWith({
      tool: undefined,
      inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
      longRunningTool: false,
    });
    watchdog.close();
  });

  it('still enforces the 30-minute stall cap on an execute command that genuinely hangs', () => {
    const onWarning = vi.fn();
    const onStall = vi.fn();
    const watchdog = createTurnWatchdog(onWarning, onStall);

    watchdog.observe({ type: 'tool-call', toolName: 'execute', args: {}, callId: 'hung-exec' });
    vi.advanceTimersByTime(LONG_TOOL_INACTIVITY_MS - 1);
    expect(onWarning).toHaveBeenCalledOnce();
    expect(onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStall).toHaveBeenCalledExactlyOnceWith({
      tool: 'execute',
      inactivityMs: LONG_TOOL_INACTIVITY_MS,
      longRunningTool: true,
    });
    watchdog.close();
  });

  it('keeps the largest active budget across overlapping tools and preserves it on touch()', () => {
    const onWarning = vi.fn();
    const onStall = vi.fn();
    const watchdog = createTurnWatchdog(onWarning, onStall);

    watchdog.observe({ type: 'tool-call', toolName: 'read', args: {}, callId: 'read-1' });
    watchdog.observe({ type: 'tool-call', toolName: 'execute', args: {}, callId: 'exec-1' });
    watchdog.observe({ type: 'tool-result', toolName: 'read', result: 'ok', callId: 'read-1' });
    vi.advanceTimersByTime(4 * minute);
    watchdog.touch();
    vi.advanceTimersByTime(10 * minute);
    expect(onStall).not.toHaveBeenCalled();

    watchdog.observe({ type: 'tool-call', toolName: 'read', args: {}, callId: 'read-2' });
    watchdog.observe({ type: 'tool-result', toolName: 'execute', result: 'done', callId: 'exec-1' });
    vi.advanceTimersByTime(5 * minute - 1);
    expect(onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStall).toHaveBeenCalledExactlyOnceWith({
      tool: 'read',
      inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
      longRunningTool: false,
    });
    watchdog.close();
  });

  it('honors explicit schedule DurationSeconds without premature warnings or stalls', () => {
    const onWarning = vi.fn();
    const onStall = vi.fn();
    const watchdog = createTurnWatchdog(onWarning, onStall);

    watchdog.observe({
      type: 'tool-call',
      toolName: 'other',
      title: 'Run schedule',
      args: { DurationSeconds: 600 },
      callId: 'sched-1',
    });
    vi.advanceTimersByTime(10 * minute);
    expect(onWarning).not.toHaveBeenCalled();
    expect(onStall).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2 * minute);
    expect(onWarning).toHaveBeenCalledExactlyOnceWith({
      tool: 'schedule',
      warningMs: 12 * minute,
      inactivityMs: 15 * minute,
      longRunningTool: true,
    });
    vi.advanceTimersByTime(3 * minute - 1);
    expect(onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStall).toHaveBeenCalledExactlyOnceWith({
      tool: 'schedule',
      inactivityMs: 15 * minute,
      longRunningTool: true,
    });
    watchdog.close();
  });

  it('snaps warning back to 2m when execute completes before the 5m warning fires', () => {
    const onWarning = vi.fn();
    const onStall = vi.fn();
    const watchdog = createTurnWatchdog(onWarning, onStall);

    watchdog.observe({ type: 'tool-call', toolName: 'execute', args: {}, callId: 'quick-exec' });
    vi.advanceTimersByTime(3 * minute);
    expect(onWarning).not.toHaveBeenCalled();

    watchdog.observe({ type: 'tool-result', toolName: 'execute', result: 'ok', callId: 'quick-exec' });
    vi.advanceTimersByTime(2 * minute - 1);
    expect(onWarning).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onWarning).toHaveBeenCalledExactlyOnceWith({
      tool: undefined,
      warningMs: DEFAULT_TURN_WARNING_MS,
      inactivityMs: DEFAULT_TURN_INACTIVITY_MS,
      longRunningTool: false,
    });
    watchdog.close();
  });

  it('keeps execute label even when title is "Run schedule" and honors explicitToolName on kind=other calls', () => {
    const onWarning = vi.fn();
    const onStall = vi.fn();
    const watchdog = createTurnWatchdog(onWarning, onStall);

    watchdog.observe({
      type: 'tool-call',
      toolName: 'execute',
      title: 'Run schedule',
      args: {},
      callId: 'exec-named-schedule',
    });
    vi.advanceTimersByTime(LONG_TOOL_WARNING_MS);
    expect(onWarning).toHaveBeenCalledExactlyOnceWith({
      tool: 'execute',
      warningMs: LONG_TOOL_WARNING_MS,
      inactivityMs: LONG_TOOL_INACTIVITY_MS,
      longRunningTool: true,
    });
    watchdog.observe({ type: 'tool-result', toolName: 'execute', result: 'ok', callId: 'exec-named-schedule' });

    watchdog.observe({
      type: 'tool-call',
      toolName: 'other',
      explicitToolName: 'run_command',
      title: 'Custom shell runner',
      args: {},
      callId: 'other-run-cmd',
    });
    vi.advanceTimersByTime(10 * minute);
    expect(onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20 * minute);
    expect(onStall).toHaveBeenCalledExactlyOnceWith({
      tool: 'run_command',
      inactivityMs: LONG_TOOL_INACTIVITY_MS,
      longRunningTool: true,
    });
    watchdog.close();
  });
});
