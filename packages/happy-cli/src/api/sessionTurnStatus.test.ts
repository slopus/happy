import { describe, expect, it } from 'vitest';
import {
  applyPersistedTurnStatus,
  recordDelegationHandoffs,
  applyQueuedMessageCount,
  clearStaleRunningTurnStatus,
  updateQueuedMessageCount,
} from './sessionTurnStatus';

import { taskDoneMailId } from '@/delegation/taskDoneMail';

describe('persisted session turn status', () => {
  it('retains an early review receipt, excludes unrelated and cancelled work, and fences revisions', () => {
    const review = { id: 'review', version: 1, parentSessionId: 'p', title: 'Review', roleName: 'Reviewer',
      status: 'running', startedAt: 1, updatedAt: 2, resultAvailable: false, agent: 'codex' } as const;
    const received = recordDelegationHandoffs({}, 'p', [review, { ...review, id: 'foreign', parentSessionId: 'other' },
      { ...review, id: 'cancelled', status: 'cancelled' }], 3, ['session-mail:' + taskDoneMailId('review', 1)]);
    expect(received.delegationHandoffs).toEqual([{ taskId: 'review', version: 1, received: true }]);
    const completed = { ...review, status: 'completed' as const, finishedAt: 6 };
    expect(recordDelegationHandoffs(received, 'p', [completed], 4, [])).toEqual(received);
    expect(recordDelegationHandoffs(received, 'p', [completed], 8, [])).toEqual({});
    expect(recordDelegationHandoffs(received, 'p', [{ ...review, version: 2 }], 8, []).delegationHandoffs)
      .toEqual([{ taskId: 'review', version: 2, received: false }]);
  });

  it('preserves unrelated encrypted agent state fields', () => {
    const state = {
      requests: {
        permission: { tool: 'Bash', arguments: {}, createdAt: 1 },
      },
    };
    expect(applyPersistedTurnStatus(state, {
      status: 'running',
      updatedAt: 100,
      turnId: 'turn-1',
    })).toEqual({
      ...state,
      turnStatus: { status: 'running', updatedAt: 100, turnId: 'turn-1' },
    });
  });

  it('does not let a late running event overwrite a terminal outcome', () => {
    const terminal = {
      turnStatus: { status: 'failed' as const, updatedAt: 200, turnId: 'turn-1' },
    };
    expect(applyPersistedTurnStatus(terminal, {
      status: 'running',
      updatedAt: 199,
      turnId: 'turn-1',
    })).toBe(terminal);
    expect(applyPersistedTurnStatus(terminal, {
      status: 'running',
      updatedAt: 200,
      turnId: 'turn-1',
    })).toBe(terminal);
  });

  it('keeps the first terminal outcome for a turn despite newer legacy events', () => {
    const cancelled = {
      turnStatus: { status: 'cancelled' as const, updatedAt: 200, turnId: 'turn-1' },
    };
    expect(applyPersistedTurnStatus(cancelled, {
      status: 'completed',
      updatedAt: 201,
      turnId: 'turn-1',
    })).toBe(cancelled);

    const failed = {
      turnStatus: { status: 'failed' as const, updatedAt: 200, turnId: 'turn-1' },
    };
    expect(applyPersistedTurnStatus(failed, {
      status: 'completed',
      updatedAt: 201,
      turnId: 'turn-1',
    })).toBe(failed);

    expect(applyPersistedTurnStatus(failed, {
      status: 'running',
      updatedAt: 202,
      turnId: 'turn-2',
    })).toEqual({
      turnStatus: { status: 'running', updatedAt: 202, turnId: 'turn-2' },
    });
  });

  it('clears only inherited running state on a fresh ready', () => {
    expect(clearStaleRunningTurnStatus({
      controlledByUser: true,
      turnStatus: { status: 'running', updatedAt: 100 },
    })).toEqual({ controlledByUser: true });

    const completed = { turnStatus: { status: 'completed' as const, updatedAt: 101 } };
    expect(clearStaleRunningTurnStatus(completed)).toBe(completed);
  });

  it('tracks queued messages without disturbing lifecycle or permission state', () => {
    const state = {
      requests: {
        permission: { tool: 'Bash', arguments: {}, createdAt: 1 },
      },
      turnStatus: { status: 'completed' as const, updatedAt: 100, turnId: 'turn-1' },
    };
    const queued = applyQueuedMessageCount(state, 2);
    expect(queued).toEqual({ ...state, queuedMessages: 2 });
    expect(applyQueuedMessageCount(queued, 0)).toEqual(state);
  });

  it('replays the current queue count when an offline session is swapped online', async () => {
    const offlineSession = {
      updateAgentState: async () => {},
    };
    let onlineState = { queuedMessages: 3 };
    const onlineSession = {
      updateAgentState: async (updater: (state: typeof onlineState) => typeof onlineState) => {
        onlineState = updater(onlineState);
      },
    };

    await updateQueuedMessageCount(offlineSession, 0);
    expect(onlineState).toEqual({ queuedMessages: 3 });

    await updateQueuedMessageCount(onlineSession, 0);
    expect(onlineState).toEqual({});
  });
});
