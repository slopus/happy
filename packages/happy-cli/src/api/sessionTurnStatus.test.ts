import { describe, expect, it } from 'vitest';
import type { DelegatedTaskSummary, DelegationBatchSummary } from '@slopus/happy-wire';
import {
  applyPersistedTurnStatus,
  parseDelegationBatchesSnapshot,
  readDelegationTasksList,
  reconcileDelegationHandoffs,
  recordDelegationHandoffs,
  applyQueuedMessageCount,
  clearStaleRunningTurnStatus,
  updateQueuedMessageCount,
} from './sessionTurnStatus';

import { batchDoneMailId, batchSummaryRequestId, taskDoneMailId } from '@/delegation/taskDoneMail';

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

  describe('delegation batch handoffs', () => {
    const makeTask = (id: string, overrides: Partial<DelegatedTaskSummary> = {}): DelegatedTaskSummary => ({
      id,
      parentSessionId: 'p',
      title: `Reviewer ${id}`,
      roleName: `Reviewer ${id}`,
      agent: 'codex',
      version: 1,
      status: 'running',
      startedAt: 1,
      updatedAt: 2,
      resultAvailable: false,
      ...overrides,
    });

    const makeBatch = (overrides: Partial<DelegationBatchSummary> = {}): DelegationBatchSummary => ({
      id: 'batch-1',
      parentSessionId: 'p',
      title: 'Blind review PR',
      mode: 'blind-review',
      status: 'running',
      round: 1,
      artifact: { kind: 'document', bundleId: '11111111-1111-4111-8111-111111111111', sha256: 'a'.repeat(64) },
      deadlineAt: 600,
      minCompleted: 2,
      sealedRevision: 0,
      createdAt: 1,
      updatedAt: 2,
      members: [
        { slotId: 'reviewer-A', anonymousLabel: 'Reviewer A', taskId: 't-a', version: 1, roleName: 'Reviewer A', agent: 'codex', status: 'running', startedAt: 1, updatedAt: 2, includedInSeal: false },
        { slotId: 'reviewer-B', anonymousLabel: 'Reviewer B', taskId: 't-b', version: 1, roleName: 'Reviewer B', agent: 'antigravity', status: 'running', startedAt: 1, updatedAt: 2, includedInSeal: false },
        { slotId: 'reviewer-C', anonymousLabel: 'Reviewer C', taskId: 't-c', version: 1, roleName: 'Reviewer C', agent: 'codex', status: 'running', startedAt: 1, updatedAt: 2, includedInSeal: false },
      ],
      ...overrides,
    });

    it('matches the exact deterministic batch summary mail id used by sessionMailbox', () => {
      expect(batchDoneMailId('b2408187-757b-4636-846c-98905a230293', 1)).toBe('mail_af41f6aed7f21774c0eedc89');
      expect(batchDoneMailId('b2408187-757b-4636-846c-98905a230293', 0)).toBe('mail_af41f6aed7f21774c0eedc89');
      expect(batchDoneMailId('b2408187-757b-4636-846c-98905a230293', 2)).not.toBe('mail_af41f6aed7f21774c0eedc89');
    });

    it('tracks a 3-reviewer sealed-no-judge batch across unrelated follow-ups and clears on the real summary mail', () => {
      const runningTasks = [makeTask('t-a'), makeTask('t-b'), makeTask('t-c')];
      const runningBatch = makeBatch();

      const afterDispatch = recordDelegationHandoffs({}, 'p', runningTasks, 1, ['user-1'], [runningBatch]);
      expect(afterDispatch.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: false }]);
      expect(afterDispatch.delegationHandoffs).toEqual([
        { taskId: 't-a', version: 1, received: false },
        { taskId: 't-b', version: 1, received: false },
        { taskId: 't-c', version: 1, received: false },
      ]);

      const completedTasks = [
        makeTask('t-a', { status: 'completed', finishedAt: 10, updatedAt: 10, resultAvailable: true }),
        makeTask('t-b', { status: 'completed', finishedAt: 11, updatedAt: 11, resultAvailable: true }),
        makeTask('t-c', { status: 'completed', finishedAt: 12, updatedAt: 12, resultAvailable: true }),
      ];
      const sealedBatch = makeBatch({
        status: 'sealed-no-judge',
        sealedRevision: 1,
        sealedAt: 12,
        finishedAt: 12,
        updatedAt: 12,
        members: runningBatch.members.map((m, idx) => ({ ...m, status: 'completed', finishedAt: 10 + idx, updatedAt: 10 + idx, includedInSeal: true })),
      });

      // Unrelated human follow-up MUST NOT clear the pending batch summary.
      const afterUnrelated = recordDelegationHandoffs(afterDispatch, 'p', completedTasks, 15, ['user-followup'], [sealedBatch]);
      expect(afterUnrelated.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: false }]);
      expect(afterUnrelated.delegationHandoffs).toEqual([
        { taskId: 't-a', version: 1, received: false },
        { taskId: 't-b', version: 1, received: false },
        { taskId: 't-c', version: 1, received: false },
      ]);

      // Consuming the exact batch summary mail clears all per-member handoffs and marks batch received.
      const afterSummary = recordDelegationHandoffs(
        afterUnrelated,
        'p',
        completedTasks,
        20,
        ['session-mail:' + batchDoneMailId('batch-1', 1)],
        [sealedBatch],
      );
      expect(afterSummary.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: true }]);
      expect(afterSummary.delegationHandoffs).toBeUndefined();
      expect(afterSummary.delegationConsumedMailIds).toBeUndefined();
    });

    it('tracks judge tasks with the batch and does not let late-arriving members resurrect waiting', () => {
      const tasks = [
        makeTask('t-a', { status: 'completed', finishedAt: 10, updatedAt: 10, resultAvailable: true }),
        makeTask('t-b', { status: 'completed', finishedAt: 11, updatedAt: 11, resultAvailable: true }),
        makeTask('t-c', { status: 'running', updatedAt: 12 }), // slow/late arrival
        makeTask('t-judge', { title: 'Synthesis', roleName: 'Synthesizer', status: 'completed', finishedAt: 15, updatedAt: 15, resultAvailable: true }),
      ];
      const completedWithJudge = makeBatch({
        status: 'completed',
        sealedRevision: 1,
        sealedAt: 12,
        finishedAt: 15,
        updatedAt: 15,
        members: [
          { ...makeBatch().members[0], status: 'completed', finishedAt: 10, updatedAt: 10, includedInSeal: true },
          { ...makeBatch().members[1], status: 'completed', finishedAt: 11, updatedAt: 11, includedInSeal: true },
          { ...makeBatch().members[2], status: 'timed-out', finishedAt: 12, updatedAt: 12, includedInSeal: false },
        ],
        judge: {
          taskId: 't-judge',
          version: 1,
          roleName: 'Synthesizer',
          agent: 'codex',
          status: 'completed',
          sealedRevision: 1,
          startedAt: 12,
          updatedAt: 15,
          finishedAt: 15,
          resultAvailable: true,
        },
      });

      const afterSummary = recordDelegationHandoffs(
        { turnStatus: { status: 'completed', updatedAt: 22 } },
        'p',
        tasks,
        20,
        ['session-mail:' + batchDoneMailId('batch-1', 1)],
        [completedWithJudge],
      );
      expect(afterSummary.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: true }]);
      // Still-running late member mirrors received: true for older apps; completed members + judge are dropped.
      expect(afterSummary.delegationHandoffs).toEqual([{ taskId: 't-c', version: 1, received: true }]);

      // Late member finishes after parent's turn ended (t=30 > 22): reconcile keeps received: true and never revives waiting.
      const lateFinishedTasks = tasks.map(t => (t.id === 't-c' ? { ...t, status: 'completed' as const, finishedAt: 30, updatedAt: 30, resultAvailable: true } : t));
      const lateBatch = {
        ...completedWithJudge,
        members: completedWithJudge.members.map(m => (m.taskId === 't-c' ? { ...m, arrivedAfterSeal: true, updatedAt: 30 } : m)),
      };
      const afterLate = reconcileDelegationHandoffs(afterSummary, 'p', lateFinishedTasks, [lateBatch], { legacyUpgradeBoundaryAt: undefined });
      expect(afterLate.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: true }]);
      expect(afterLate.delegationHandoffs).toEqual([{ taskId: 't-c', version: 1, received: true }]);

      // On a subsequent turn starting after t=30, late member drops cleanly.
      const afterNextTurn = recordDelegationHandoffs(afterLate, 'p', lateFinishedTasks, 35, ['user-next'], [lateBatch]);
      expect(afterNextTurn.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: true }]);
      expect(afterNextTurn.delegationHandoffs).toBeUndefined();
    });

    it('clears cancelled and failed batches while keeping single-slot cancellation waiting', () => {
      const runningTasks = [
        makeTask('t-a', { status: 'completed', finishedAt: 10, updatedAt: 10, resultAvailable: true }),
        makeTask('t-b', { status: 'cancelled', finishedAt: 11, updatedAt: 11 }),
        makeTask('t-c', { status: 'running', updatedAt: 11 }),
      ];
      // Single-slot cancel: batch still running -> stays waiting.
      const singleSlotBatch = makeBatch({
        status: 'running',
        members: [
          { ...makeBatch().members[0], status: 'completed', finishedAt: 10, updatedAt: 10 },
          { ...makeBatch().members[1], status: 'cancelled', finishedAt: 11, updatedAt: 11 },
          { ...makeBatch().members[2], status: 'running', updatedAt: 11 },
        ],
      });
      const singleSlotState = recordDelegationHandoffs({ turnStatus: { status: 'completed', updatedAt: 8 } }, 'p', runningTasks, 5, ['user'], [singleSlotBatch]);
      expect(singleSlotState.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: false }]);

      // Whole-batch cancel: no summary mail is sent, but already-completed member (finishedAt 10 > turn 8) is mirrored received: true.
      const cancelledBatch = makeBatch({ status: 'cancelled', finishedAt: 12, updatedAt: 12 });
      const afterCancel = reconcileDelegationHandoffs(singleSlotState, 'p', [runningTasks[0]], [cancelledBatch], { legacyUpgradeBoundaryAt: undefined });
      expect(afterCancel.delegationBatchHandoffs).toBeUndefined();
      expect(afterCancel.delegationHandoffs).toEqual([{ taskId: 't-a', version: 1, received: true }]);

      // Failed batch also clears waiting immediately.
      const failedBatch = makeBatch({ status: 'failed', finishedAt: 12, updatedAt: 12 });
      const afterFail = reconcileDelegationHandoffs(singleSlotState, 'p', [runningTasks[0]], [failedBatch], { legacyUpgradeBoundaryAt: undefined });
      expect(afterFail.delegationBatchHandoffs).toBeUndefined();
      expect(afterFail.delegationHandoffs).toEqual([{ taskId: 't-a', version: 1, received: true }]);
    });

    it('handles out-of-order mail and metadata publishes and heals pre-upgrade stale member handoffs', () => {
      const completedTasks = [
        makeTask('t-a', { status: 'completed', finishedAt: 10, updatedAt: 10, resultAvailable: true }),
        makeTask('t-b', { status: 'completed', finishedAt: 11, updatedAt: 11, resultAvailable: true }),
      ];
      const sealedBatch = makeBatch({
        status: 'sealed-no-judge',
        sealedRevision: 1,
        sealedAt: 11,
        finishedAt: 11,
        updatedAt: 11,
        members: makeBatch().members.slice(0, 2).map((m, idx) => ({ ...m, status: 'completed', finishedAt: 10 + idx, updatedAt: 10 + idx, includedInSeal: true })),
      });

      // Race 1: Summary mail consumed BEFORE delegationBatchesV1 arrives (and even before tasks exist).
      const afterEarlyMail = recordDelegationHandoffs(
        { turnStatus: { status: 'completed', updatedAt: 15 } },
        'p',
        [],
        12,
        ['session-mail:' + batchDoneMailId('batch-1', 1)],
        undefined,
      );
      expect(afterEarlyMail.delegationConsumedMailIds).toEqual([batchDoneMailId('batch-1', 1)]);
      const afterDelayedBatch = reconcileDelegationHandoffs(afterEarlyMail, 'p', completedTasks, [sealedBatch], { legacyUpgradeBoundaryAt: undefined });
      expect(afterDelayedBatch.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: true }]);
      expect(afterDelayedBatch.delegationHandoffs).toBeUndefined();
      expect(afterDelayedBatch.delegationConsumedMailIds).toBeUndefined();

      // Race 2: Summary mail consumed while batch snapshot still reports running (sealedRevision: 0).
      const runningBatch = makeBatch({ status: 'running', sealedRevision: 0 });
      const afterEarlyMailWhileRunning = recordDelegationHandoffs(
        { turnStatus: { status: 'completed', updatedAt: 15 } },
        'p',
        [makeTask('t-a'), makeTask('t-b')],
        12,
        ['session-mail:' + batchDoneMailId('batch-1', 1)],
        [runningBatch],
      );
      expect(afterEarlyMailWhileRunning.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: true }]);
      const afterFinalSnap = reconcileDelegationHandoffs(afterEarlyMailWhileRunning, 'p', completedTasks, [sealedBatch], { legacyUpgradeBoundaryAt: undefined });
      expect(afterFinalSnap.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: true }]);
      expect(afterFinalSnap.delegationHandoffs).toBeUndefined();

      // Pre-upgrade dirty session: old CLI persisted stale member received: false without delegationBatchHandoffs.
      const dirtyLegacyState = {
        turnStatus: { status: 'completed' as const, updatedAt: 100 },
        delegationHandoffs: [
          { taskId: 't-a', version: 1, received: false },
          { taskId: 't-b', version: 1, received: false },
        ],
      };
      const healedOnReconcile = reconcileDelegationHandoffs(dirtyLegacyState, 'p', completedTasks, [sealedBatch]);
      expect(healedOnReconcile.delegationHandoffs).toBeUndefined();
      expect(healedOnReconcile.delegationBatchHandoffs).toBeUndefined();

      const healedOnNextTurn = recordDelegationHandoffs(dirtyLegacyState, 'p', completedTasks, 110, ['user-later'], [sealedBatch]);
      expect(healedOnNextTurn.delegationHandoffs).toBeUndefined();
      expect(healedOnNextTurn.delegationBatchHandoffs).toBeUndefined();
    });

    it('isolates foreign parents, distinct revisions, and concurrent batches without disturbing standalone tasks', () => {
      const standalone = makeTask('solo', { title: 'Code Review', status: 'completed', finishedAt: 10, updatedAt: 10, resultAvailable: true });
      const b1Tasks = [makeTask('b1-a', { status: 'completed', finishedAt: 10, updatedAt: 10 }), makeTask('b1-b', { status: 'completed', finishedAt: 10, updatedAt: 10 })];
      const b2Tasks = [makeTask('b2-a'), makeTask('b2-b')];
      const b1 = makeBatch({
        id: 'batch-1',
        status: 'sealed-no-judge',
        sealedRevision: 1,
        finishedAt: 10,
        members: [
          { ...makeBatch().members[0], taskId: 'b1-a', status: 'completed', finishedAt: 10, includedInSeal: true },
          { ...makeBatch().members[1], taskId: 'b1-b', status: 'completed', finishedAt: 10, includedInSeal: true },
        ],
      });
      const b2 = makeBatch({
        id: 'batch-2',
        status: 'running',
        sealedRevision: 0,
        members: [
          { ...makeBatch().members[0], taskId: 'b2-a', status: 'running' },
          { ...makeBatch().members[1], taskId: 'b2-b', status: 'running' },
        ],
      });
      const foreignBatch = makeBatch({ id: 'batch-foreign', parentSessionId: 'other-parent' });

      const initial = {
        delegationHandoffs: [{ taskId: 'solo', version: 1, received: false }],
        delegationBatchHandoffs: [{ batchId: 'batch-1', revision: 1, received: false }],
      };
      const next = recordDelegationHandoffs(
        initial,
        'p',
        [standalone, ...b1Tasks, ...b2Tasks],
        15,
        ['session-mail:' + batchDoneMailId('batch-1', 1)],
        [b1, b2, foreignBatch],
      );
      expect(next.delegationBatchHandoffs).toEqual([
        { batchId: 'batch-1', revision: 1, received: true },
        { batchId: 'batch-2', revision: 1, received: false },
      ]);
      // Standalone task remains pending; batch-1 members dropped; batch-2 members mirrored pending.
      expect(next.delegationHandoffs).toEqual([
        { taskId: 'solo', version: 1, received: false },
        { taskId: 'b2-a', version: 1, received: false },
        { taskId: 'b2-b', version: 1, received: false },
      ]);

      // Bumping batch-1 to sealedRevision: 2 fences revision 1's receipt.
      const b1Rev2 = { ...b1, sealedRevision: 2 };
      const afterRev2 = recordDelegationHandoffs(next, 'p', [standalone, ...b1Tasks, ...b2Tasks], 20, ['user'], [b1Rev2, b2]);
      expect(afterRev2.delegationBatchHandoffs).toContainEqual({ batchId: 'batch-1', revision: 2, received: false });
    });

    it('fixes P1-1/P1-2/P1-3/P2-3: validates malformed metadata, separates upgrade boundary from delayed publishes, preserves omitted batch handoffs, and clamps 128-char batchId requestId', () => {
      // P1-1: malformed batch/task snapshots return undefined safely without throwing.
      expect(parseDelegationBatchesSnapshot({ version: 1, batches: 'not-an-array' })).toBeUndefined();
      expect(parseDelegationBatchesSnapshot({ version: 1, batches: [{ id: 'broken' }] })).toBeUndefined();
      expect(readDelegationTasksList('not-an-array')).toBeUndefined();

      const completedTasks = [
        makeTask('t-a', { status: 'completed', finishedAt: 10, updatedAt: 10, resultAvailable: true }),
        makeTask('t-b', { status: 'completed', finishedAt: 11, updatedAt: 11, resultAvailable: true }),
      ];
      const sealedBatch = makeBatch({
        status: 'sealed-no-judge',
        sealedRevision: 1,
        sealedAt: 11,
        finishedAt: 11,
        updatedAt: 11,
        members: makeBatch().members.slice(0, 2).map((m, idx) => ({ ...m, status: 'completed', finishedAt: 10 + idx, updatedAt: 10 + idx, includedInSeal: true })),
      });

      // P1-2: upgraded worker's first turn is currently running (turnStatus=running), yet
      // inherited legacyUpgradeBoundaryAt=100 prevents old dirty members from freezing as received:false.
      const dirtyRunningFirstTurn = {
        turnStatus: { status: 'running' as const, updatedAt: 200, turnId: 'first-after-upgrade' },
        delegationHandoffs: [
          { taskId: 't-a', version: 1, received: false },
          { taskId: 't-b', version: 1, received: false },
        ],
      };
      const reconciledWhileRunning = reconcileDelegationHandoffs(
        dirtyRunningFirstTurn,
        'p',
        completedTasks,
        [sealedBatch],
        { legacyUpgradeBoundaryAt: 100 },
      );
      expect(reconciledWhileRunning.delegationBatchHandoffs).toBeUndefined();
      expect(reconciledWhileRunning.delegationHandoffs).toBeUndefined();
      const afterFirstTurnEnd = recordDelegationHandoffs(
        { ...reconciledWhileRunning, turnStatus: { status: 'completed', updatedAt: 205, turnId: 'first-after-upgrade' } },
        'p',
        completedTasks,
        200,
        ['user-first'],
        [sealedBatch],
        { legacyUpgradeBoundaryAt: 100 },
      );
      expect(afterFirstTurnEnd.delegationBatchHandoffs).toBeUndefined();
      expect(afterFirstTurnEnd.delegationHandoffs).toBeUndefined();

      // P1-3a: New CLI records member tasks before delegationBatchesV1 arrives, batch finishes at t=15,
      // an unrelated human turn completes at t=20..21, and delegationBatchesV1 arrives late at t=25 ->
      // MUST NOT misclassify as pre-upgrade history.
      const delayedBatch = makeBatch({
        status: 'sealed-no-judge',
        sealedRevision: 1,
        sealedAt: 15,
        finishedAt: 15,
        updatedAt: 15,
        members: makeBatch().members.slice(0, 2).map(m => ({ ...m, status: 'completed', finishedAt: 15, updatedAt: 15, includedInSeal: true })),
      });
      const delayedTasks = [
        makeTask('t-a', { status: 'completed', finishedAt: 15, updatedAt: 15, resultAvailable: true }),
        makeTask('t-b', { status: 'completed', finishedAt: 15, updatedAt: 15, resultAvailable: true }),
      ];
      const afterUnrelatedBeforeBatchPub = recordDelegationHandoffs(
        {
          turnStatus: { status: 'completed', updatedAt: 21 },
          delegationHandoffs: [
            { taskId: 't-a', version: 1, received: false },
            { taskId: 't-b', version: 1, received: false },
          ],
        },
        'p',
        delayedTasks,
        20,
        ['user-unrelated'],
        undefined,
        { legacyUpgradeBoundaryAt: undefined },
      );
      const afterLateBatchPub = reconcileDelegationHandoffs(
        afterUnrelatedBeforeBatchPub,
        'p',
        delayedTasks,
        [delayedBatch],
        { legacyUpgradeBoundaryAt: undefined },
      );
      expect(afterLateBatchPub.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: false }]);

      // P1-3b: Temporary omission of delegationBatchesV1 (batches === undefined) preserves existing batch handoffs.
      const preservedOnReconcile = reconcileDelegationHandoffs(
        afterLateBatchPub,
        'p',
        delayedTasks,
        undefined,
        { legacyUpgradeBoundaryAt: undefined },
      );
      expect(preservedOnReconcile.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: false }]);
      const preservedOnTurn = recordDelegationHandoffs(
        afterLateBatchPub,
        'p',
        delayedTasks,
        28,
        ['user-while-omitted'],
        undefined,
        { legacyUpgradeBoundaryAt: undefined },
      );
      expect(preservedOnTurn.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: false }]);

      // P2-3: 128-char batchId produces <= 128-char deterministic requestId with revision isolation.
      const longBatchId = 'b'.repeat(128);
      const req1 = batchSummaryRequestId(longBatchId, 1);
      const req2 = batchSummaryRequestId(longBatchId, 2);
      expect(req1.length).toBeLessThanOrEqual(128);
      expect(req2.length).toBeLessThanOrEqual(128);
      expect(req1).not.toBe(req2);
      expect(batchDoneMailId(longBatchId, 1)).not.toBe(batchDoneMailId(longBatchId, 2));
    });

    it('fixes Round 2 findings: validates task version/finishedAt, preserves standalone handoffs when tasks omitted, keeps dual-late batches, and preserves new-CLI marker across restarts', () => {
      // Malformed task entries (non-positive / float version, invalid finishedAt) never emit bad handoffs or throw.
      const sanitized = readDelegationTasksList([
        { id: 'zero-ver', parentSessionId: 'p', version: 0, status: 'running' },
        { id: 'float-ver', parentSessionId: 'p', version: 1.5, status: 'running' },
        { id: 'bad-fin', parentSessionId: 'p', version: 1, status: 'completed', finishedAt: 'not-a-number' },
      ]);
      expect(sanitized).toEqual([{ id: 'bad-fin', parentSessionId: 'p', version: 1, status: 'completed' }]);

      // Missing tasks snapshot (undefined) preserves standalone delegationHandoffs (and still promotes consumed done mail).
      const soloPending = {
        turnStatus: { status: 'completed' as const, updatedAt: 10 },
        delegationHandoffs: [{ taskId: 'solo', version: 1, received: false }],
        delegationHandoffsVersion: 2 as const,
      };
      const preservedWhenTasksOmitted = recordDelegationHandoffs(soloPending, 'p', undefined, 20, ['unrelated'], undefined, { legacyUpgradeBoundaryAt: undefined });
      expect(preservedWhenTasksOmitted.delegationHandoffs).toEqual([{ taskId: 'solo', version: 1, received: false }]);
      const promotedWhenMailConsumed = recordDelegationHandoffs(soloPending, 'p', undefined, 25, ['session-mail:' + taskDoneMailId('solo', 1)], undefined, { legacyUpgradeBoundaryAt: undefined });
      expect(promotedWhenMailConsumed.delegationHandoffs).toEqual([{ taskId: 'solo', version: 1, received: true }]);

      // Dual late snapshots on new CLI: t=10 dispatch, t=15 batch finishes, t=21 turn ends with no snapshots, t=25 BOTH arrive.
      const lateTasks = [
        makeTask('t-a', { status: 'completed', finishedAt: 15, updatedAt: 15, resultAvailable: true }),
        makeTask('t-b', { status: 'completed', finishedAt: 15, updatedAt: 15, resultAvailable: true }),
      ];
      const lateBatch = makeBatch({
        status: 'sealed-no-judge',
        sealedRevision: 1,
        sealedAt: 15,
        finishedAt: 15,
        updatedAt: 15,
        members: makeBatch().members.slice(0, 2).map(m => ({ ...m, status: 'completed', finishedAt: 15, updatedAt: 15, includedInSeal: true })),
      });
      const afterDualLate = reconcileDelegationHandoffs(
        { turnStatus: { status: 'completed', updatedAt: 21 } },
        'p',
        lateTasks,
        [lateBatch],
        { legacyUpgradeBoundaryAt: undefined },
      );
      expect(afterDualLate.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: false }]);
      expect(afterDualLate.delegationHandoffsVersion).toBe(2);

      // New CLI wrote member-only handoffs (marking delegationHandoffsVersion: 2) then restarted before batch snapshot arrived:
      // even without options, delegationHandoffsVersion: 2 prevents false legacy self-heal!
      const memberOnlyBeforeRestart = recordDelegationHandoffs(
        { turnStatus: { status: 'completed', updatedAt: 21 } },
        'p',
        lateTasks,
        10,
        ['dispatch'],
        undefined,
        { legacyUpgradeBoundaryAt: undefined },
      );
      expect(memberOnlyBeforeRestart.delegationHandoffsVersion).toBe(2);
      const afterRestartBatchArrives = reconcileDelegationHandoffs(
        memberOnlyBeforeRestart,
        'p',
        lateTasks,
        [lateBatch],
      );
      expect(afterRestartBatchArrives.delegationBatchHandoffs).toEqual([{ batchId: 'batch-1', revision: 1, received: false }]);
    });
  });
});
