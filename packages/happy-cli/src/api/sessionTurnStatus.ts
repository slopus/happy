import {
  DelegationBatchesSnapshotV1Schema,
  type DelegatedTaskSummary,
  type DelegationBatchSummary,
} from '@slopus/happy-wire';
import { batchDoneMailId, taskDoneMailId } from '@/delegation/taskDoneMail';
import type { AgentState, DelegationBatchHandoff, DelegationHandoff } from './types';
import type { ApiSessionClient } from './apiSession';

const MAX_DELEGATION_HANDOFFS = 100;
const MAX_DELEGATION_BATCH_HANDOFFS = 20;
const MAX_CONSUMED_DELEGATION_MAIL_IDS = 40;

export interface DelegationHandoffOptions {
  /**
   * Completed turn timestamp inherited from an older worker before this worker
   * observed any root turn lifecycle (and before `delegationBatchHandoffs`
   * existed). Explicitly pass `{ legacyUpgradeBoundaryAt: undefined }` once
   * running on a new CLI with no pre-upgrade boundary so delayed batch
   * publishes are never misclassified as pre-upgrade history.
   */
  legacyUpgradeBoundaryAt?: number;
}

/** Validate raw metadata `delegationBatchesV1` without throwing inside state locks. */
export function parseDelegationBatchesSnapshot(raw: unknown): DelegationBatchSummary[] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const parsed = DelegationBatchesSnapshotV1Schema.safeParse(raw);
  return parsed.success ? parsed.data.batches : undefined;
}

/** Guard raw metadata task lists so malformed payloads never throw or emit invalid state inside locks. */
export function readDelegationTasksList(raw: unknown): readonly DelegatedTaskSummary[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const safe: DelegatedTaskSummary[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<DelegatedTaskSummary>;
    if (
      typeof candidate.id !== 'string'
      || candidate.id.length === 0
      || typeof candidate.parentSessionId !== 'string'
      || candidate.parentSessionId.length === 0
      || typeof candidate.version !== 'number'
      || !Number.isInteger(candidate.version)
      || candidate.version <= 0
      || typeof candidate.status !== 'string'
    ) {
      continue;
    }
    const validFinishedAt = candidate.finishedAt === undefined
      || (typeof candidate.finishedAt === 'number' && Number.isFinite(candidate.finishedAt));
    if (!validFinishedAt) {
      const { finishedAt: _invalidFinishedAt, ...withoutFinishedAt } = candidate;
      safe.push(withoutFinishedAt as DelegatedTaskSummary);
      continue;
    }
    safe.push(candidate as DelegatedTaskSummary);
  }
  return safe;
}

export type PersistedTurnStatus = NonNullable<AgentState['turnStatus']>;

const STATUS_PRECEDENCE: Record<PersistedTurnStatus['status'], number> = {
  running: 0,
  cancelled: 1,
  completed: 2,
  failed: 3,
};

/** Apply a lifecycle outcome without allowing late or duplicate events to regress it. */
export function applyPersistedTurnStatus(
  state: AgentState,
  next: PersistedTurnStatus,
): AgentState {
  const current = state.turnStatus;
  if (current) {
    if (
      current.turnId
      && next.turnId
      && current.turnId === next.turnId
      && current.status !== 'running'
    ) {
      return state;
    }
    if (current.updatedAt > next.updatedAt) {
      return state;
    }
    if (
      current.updatedAt === next.updatedAt
      && STATUS_PRECEDENCE[current.status] > STATUS_PRECEDENCE[next.status]
    ) {
      return state;
    }
    if (
      current.updatedAt === next.updatedAt
      && current.status === next.status
      && current.turnId === next.turnId
    ) {
      return state;
    }
  }

  return { ...state, turnStatus: next };
}

function extractSessionMailIds(localIds: readonly string[]): string[] {
  const ids: string[] = [];
  for (const id of localIds) {
    if (!id.startsWith('session-mail:')) continue;
    const mailId = id.slice('session-mail:'.length).trim();
    if (mailId) ids.push(mailId);
  }
  return ids;
}

function batchHandoffRevision(batch: Pick<DelegationBatchSummary, 'sealedRevision'>): number {
  return Math.max(1, batch.sealedRevision);
}

function isBatchDismissed(status: DelegationBatchSummary['status']): boolean {
  return status === 'cancelled' || status === 'failed';
}

function isBatchSuccessFinal(status: DelegationBatchSummary['status']): boolean {
  return status === 'completed' || status === 'sealed-no-judge';
}

function taskVersionKey(taskId: string, version: number): string {
  return `${taskId}:${version}`;
}

function indexOwnerBatches(
  parentId: string,
  batches: readonly DelegationBatchSummary[] | undefined,
): {
  ownerBatches: DelegationBatchSummary[];
  batchByTaskKey: Map<string, DelegationBatchSummary>;
} {
  const ownerBatches: DelegationBatchSummary[] = [];
  const batchByTaskKey = new Map<string, DelegationBatchSummary>();
  if (!Array.isArray(batches)) return { ownerBatches, batchByTaskKey };
  for (const batch of batches) {
    if (!batch || typeof batch !== 'object' || batch.parentSessionId !== parentId) continue;
    ownerBatches.push(batch);
    if (Array.isArray(batch.members)) {
      for (const member of batch.members) {
        if (!member || typeof member.taskId !== 'string' || typeof member.version !== 'number') continue;
        batchByTaskKey.set(taskVersionKey(member.taskId, member.version), batch);
      }
    }
    if (batch.judge && typeof batch.judge.taskId === 'string' && typeof batch.judge.version === 'number') {
      batchByTaskKey.set(taskVersionKey(batch.judge.taskId, batch.judge.version), batch);
    }
  }
  return { ownerBatches, batchByTaskKey };
}

function handoffsEqual(
  left: readonly DelegationHandoff[] | undefined,
  right: readonly DelegationHandoff[] | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].taskId !== b[i].taskId || a[i].version !== b[i].version || a[i].received !== b[i].received) {
      return false;
    }
  }
  return true;
}

function batchHandoffsEqual(
  left: readonly DelegationBatchHandoff[] | undefined,
  right: readonly DelegationBatchHandoff[] | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].batchId !== b[i].batchId || a[i].revision !== b[i].revision || a[i].received !== b[i].received) {
      return false;
    }
  }
  return true;
}

function stringsEqual(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function applyHandoffFields(
  state: AgentState,
  handoffs: readonly DelegationHandoff[],
  batchHandoffs: readonly DelegationBatchHandoff[],
  consumedMailIds: readonly string[],
): AgentState {
  const nextHandoffs = handoffs.length > 0 ? handoffs.slice(-MAX_DELEGATION_HANDOFFS) : undefined;
  const nextBatchHandoffs = batchHandoffs.length > 0 ? batchHandoffs.slice(-MAX_DELEGATION_BATCH_HANDOFFS) : undefined;
  const nextConsumed = consumedMailIds.length > 0 ? consumedMailIds.slice(-MAX_CONSUMED_DELEGATION_MAIL_IDS) : undefined;
  const nextVersion: 2 | undefined = nextHandoffs || nextBatchHandoffs ? 2 : undefined;

  if (
    handoffsEqual(state.delegationHandoffs, nextHandoffs)
    && batchHandoffsEqual(state.delegationBatchHandoffs, nextBatchHandoffs)
    && stringsEqual(state.delegationConsumedMailIds, nextConsumed)
    && state.delegationHandoffsVersion === nextVersion
  ) {
    return state;
  }

  const {
    delegationHandoffs: _prevHandoffs,
    delegationBatchHandoffs: _prevBatchHandoffs,
    delegationHandoffsVersion: _prevVersion,
    delegationConsumedMailIds: _prevConsumed,
    ...rest
  } = state;

  return {
    ...rest,
    ...(nextHandoffs ? { delegationHandoffs: nextHandoffs } : {}),
    ...(nextBatchHandoffs ? { delegationBatchHandoffs: nextBatchHandoffs } : {}),
    ...(nextVersion ? { delegationHandoffsVersion: nextVersion } : {}),
    ...(nextConsumed ? { delegationConsumedMailIds: nextConsumed } : {}),
  };
}

function collectRemainingConsumedMails(
  priorConsumed: readonly string[],
  newlyConsumed: readonly string[],
  matchedMailIds: ReadonlySet<string>,
): string[] {
  const next: string[] = [];
  const seen = new Set<string>();
  for (const mailId of [...priorConsumed, ...newlyConsumed]) {
    if (matchedMailIds.has(mailId) || seen.has(mailId)) continue;
    seen.add(mailId);
    next.push(mailId);
  }
  return next.slice(-MAX_CONSUMED_DELEGATION_MAIL_IDS);
}

function resolveLegacyUpgradeBoundary(
  state: AgentState,
  options?: DelegationHandoffOptions,
): number | undefined {
  if (options && 'legacyUpgradeBoundaryAt' in options) {
    return options.legacyUpgradeBoundaryAt;
  }
  if (
    state.delegationHandoffsVersion === undefined
    && state.delegationBatchHandoffs === undefined
    && state.turnStatus?.status === 'completed'
  ) {
    return state.turnStatus.updatedAt;
  }
  return undefined;
}

/**
 * Commit handoffs with the root outcome, never with a child status write. A
 * human follow-up can finish after a child without consuming its result.
 * Conversely report_task_done may be consumed before the child's final event.
 *
 * Batch members and judges suppress individual task_done mails and instead
 * converge onto one deterministic batch summary mail per sealed revision.
 */
export function recordDelegationHandoffs(
  state: AgentState,
  parentId: string,
  tasks: readonly DelegatedTaskSummary[] | undefined,
  startedAt: number,
  localIds: readonly string[],
  batches?: readonly DelegationBatchSummary[],
  options?: DelegationHandoffOptions,
): AgentState {
  const previous = state.delegationHandoffs ?? [];
  const previousBatchHandoffs = state.delegationBatchHandoffs ?? [];
  const priorConsumed = state.delegationConsumedMailIds ?? [];
  const newlyConsumed = extractSessionMailIds(localIds);
  const consumedPool = new Set<string>([...priorConsumed, ...newlyConsumed]);
  const matchedMailIds = new Set<string>();
  const priorByTaskKey = new Map<string, DelegationHandoff>(
    previous.map(item => [taskVersionKey(item.taskId, item.version), item]),
  );
  const legacyUpgradeBoundaryAt = resolveLegacyUpgradeBoundary(state, options);

  const hasBatchesSnapshot = Array.isArray(batches);
  const { ownerBatches, batchByTaskKey } = indexOwnerBatches(parentId, batches);
  // Preserve existing batch handoffs when the batch snapshot is omitted or
  // malformed (e.g. legacy client metadata edit) instead of wiping receipts.
  const batchHandoffs: DelegationBatchHandoff[] = hasBatchesSnapshot ? [] : [...previousBatchHandoffs];
  const batchResolvedById = new Map<string, boolean>();

  if (hasBatchesSnapshot) {
    for (const batch of ownerBatches) {
      const revision = batchHandoffRevision(batch);
      const prior = previousBatchHandoffs.find(item => item.batchId === batch.id && item.revision === revision);
      const hadAnyPriorForBatch = Boolean(prior) || previousBatchHandoffs.some(item => item.batchId === batch.id);
      const summaryMailId = batchDoneMailId(batch.id, revision);
      const mailConsumed = consumedPool.has(summaryMailId);
      if (mailConsumed) matchedMailIds.add(summaryMailId);

      const hasMemberPrior = (Array.isArray(batch.members) && batch.members.some(m => priorByTaskKey.has(taskVersionKey(m.taskId, m.version))))
        || Boolean(batch.judge && priorByTaskKey.has(taskVersionKey(batch.judge.taskId, batch.judge.version)));

      if (isBatchDismissed(batch.status)) {
        batchResolvedById.set(batch.id, true);
        continue;
      }

      const received = prior?.received === true || mailConsumed;
      const batchFinishedAt = batch.finishedAt ?? batch.sealedAt;
      if (isBatchSuccessFinal(batch.status) && batchFinishedAt !== undefined && !hadAnyPriorForBatch && !mailConsumed) {
        // Pre-upgrade legacy history: batch finished strictly before the
        // inherited pre-upgrade completed turn boundary (never misclassifies
        // new-CLI batches whose snapshots arrive late across unrelated turns).
        const isPreUpgradeLegacy = legacyUpgradeBoundaryAt !== undefined && batchFinishedAt < legacyUpgradeBoundaryAt;
        // Direct untracked historical batch with no prior member records and no
        // batch handoff history that finished before this turn started.
        const isOldUntracked = !hasMemberPrior
          && state.delegationHandoffsVersion === undefined
          && batchFinishedAt < startedAt;
        if (isPreUpgradeLegacy || isOldUntracked) {
          batchResolvedById.set(batch.id, true);
          continue;
        }
      }

      batchResolvedById.set(batch.id, received);
      batchHandoffs.push({ batchId: batch.id, revision, received });
    }
  }

  const safeTasks = readDelegationTasksList(tasks);
  const handoffs: DelegationHandoff[] = [];
  if (safeTasks !== undefined) {
    for (const task of safeTasks) {
      if (task.parentSessionId !== parentId || task.status === 'cancelled') continue;
      const owningBatch = batchByTaskKey.get(taskVersionKey(task.id, task.version));
      if (owningBatch) {
        const received = batchResolvedById.get(owningBatch.id) === true;
        // Mirror batch resolution onto member task entries only while older apps
        // might still treat this task as awaiting parent consumption.
        if (task.finishedAt !== undefined && task.finishedAt < startedAt && received) continue;
        handoffs.push({ taskId: task.id, version: task.version, received });
        continue;
      }

      const prior = priorByTaskKey.get(taskVersionKey(task.id, task.version));
      const doneMailId = taskDoneMailId(task.id, task.version);
      const mailMatched = consumedPool.has(doneMailId);
      if (mailMatched) matchedMailIds.add(doneMailId);
      const received = prior?.received === true || mailMatched;
      // Ignore old history when upgrading or reconnecting. Keep pending versions
      // across unrelated turns, and forget superseded versions automatically.
      if (task.finishedAt !== undefined && task.finishedAt < startedAt && (!prior || received)) continue;
      handoffs.push({ taskId: task.id, version: task.version, received });
    }
  } else {
    // Preserve standalone handoffs when the task snapshot is omitted or malformed,
    // while still promoting any task whose done mail was consumed in this turn.
    for (const item of previous) {
      const owningBatch = batchByTaskKey.get(taskVersionKey(item.taskId, item.version));
      if (owningBatch) {
        const received = batchResolvedById.get(owningBatch.id) === true;
        if (received) continue;
        handoffs.push({ taskId: item.taskId, version: item.version, received: false });
        continue;
      }
      const doneMailId = taskDoneMailId(item.taskId, item.version);
      const mailMatched = consumedPool.has(doneMailId);
      if (mailMatched) matchedMailIds.add(doneMailId);
      handoffs.push({ taskId: item.taskId, version: item.version, received: item.received || mailMatched });
    }
  }

  const remainingConsumed = collectRemainingConsumedMails(priorConsumed, newlyConsumed, matchedMailIds);
  return applyHandoffFields(state, handoffs, batchHandoffs, remainingConsumed);
}

/**
 * Reconcile handoffs idempotently when delegation or batch metadata publishes
 * arrive out of order relative to a paired root turn. Never fabricates a
 * receipt without an already-consumed session-mail ID or terminal dismissal.
 */
export function reconcileDelegationHandoffs(
  state: AgentState,
  parentId: string,
  tasks: readonly DelegatedTaskSummary[] | undefined,
  batches: readonly DelegationBatchSummary[] | undefined,
  options?: DelegationHandoffOptions,
): AgentState {
  const previous = state.delegationHandoffs ?? [];
  const previousBatchHandoffs = state.delegationBatchHandoffs ?? [];
  const priorConsumed = state.delegationConsumedMailIds ?? [];
  const safeTasks = readDelegationTasksList(tasks);
  const hasTasksSnapshot = safeTasks !== undefined;
  const taskList = safeTasks ?? [];
  const hasBatchesSnapshot = Array.isArray(batches);
  const { ownerBatches, batchByTaskKey } = indexOwnerBatches(parentId, batches);

  if (!ownerBatches.length && !priorConsumed.length && (!hasBatchesSnapshot || !previousBatchHandoffs.length)) {
    return state;
  }

  const consumedPool = new Set<string>(priorConsumed);
  const matchedMailIds = new Set<string>();
  const priorByTaskKey = new Map<string, DelegationHandoff>(
    previous.map(item => [taskVersionKey(item.taskId, item.version), item]),
  );
  const turnCompletedAt = state.turnStatus?.status === 'completed' ? state.turnStatus.updatedAt : undefined;
  const legacyUpgradeBoundaryAt = resolveLegacyUpgradeBoundary(state, options);
  const settledBoundaryAt = turnCompletedAt ?? legacyUpgradeBoundaryAt;

  // Preserve existing batch handoffs when delegationBatchesV1 is omitted or invalid.
  const batchHandoffs: DelegationBatchHandoff[] = hasBatchesSnapshot ? [] : [...previousBatchHandoffs];
  const batchResolvedById = new Map<string, boolean>();
  const batchTouchedById = new Map<string, boolean>();

  if (hasBatchesSnapshot) {
    for (const batch of ownerBatches) {
      const revision = batchHandoffRevision(batch);
      const prior = previousBatchHandoffs.find(item => item.batchId === batch.id && item.revision === revision);
      const hadAnyPriorForBatch = Boolean(prior) || previousBatchHandoffs.some(item => item.batchId === batch.id);
      const summaryMailId = batchDoneMailId(batch.id, revision);
      const mailConsumed = consumedPool.has(summaryMailId);
      if (mailConsumed) matchedMailIds.add(summaryMailId);

      const hasMemberPrior = (Array.isArray(batch.members) && batch.members.some(m => priorByTaskKey.has(taskVersionKey(m.taskId, m.version))))
        || Boolean(batch.judge && priorByTaskKey.has(taskVersionKey(batch.judge.taskId, batch.judge.version)));

      if (isBatchDismissed(batch.status)) {
        batchResolvedById.set(batch.id, true);
        batchTouchedById.set(batch.id, true);
        continue;
      }

      const received = prior?.received === true || mailConsumed;
      if (isBatchSuccessFinal(batch.status)) {
        const batchFinishedAt = batch.finishedAt ?? batch.sealedAt;
        // Only treat an unconsumed final batch as historical when it finished
        // strictly before the inherited pre-upgrade boundary. Live delayed
        // dual-snapshot publishes on a new CLI must stay received: false.
        if (
          !hadAnyPriorForBatch
          && !mailConsumed
          && batchFinishedAt !== undefined
          && legacyUpgradeBoundaryAt !== undefined
          && batchFinishedAt < legacyUpgradeBoundaryAt
        ) {
          batchResolvedById.set(batch.id, true);
          batchTouchedById.set(batch.id, hasMemberPrior);
          continue;
        }
        batchResolvedById.set(batch.id, received);
        batchTouchedById.set(batch.id, true);
        if (hadAnyPriorForBatch || mailConsumed || hasMemberPrior || state.turnStatus?.status === 'completed') {
          batchHandoffs.push({ batchId: batch.id, revision, received });
        }
        continue;
      }

      // Active batch (running / sealed / judging).
      batchResolvedById.set(batch.id, received);
      const shouldTrackActive = Boolean(hadAnyPriorForBatch || mailConsumed || hasMemberPrior);
      batchTouchedById.set(batch.id, shouldTrackActive);
      if (shouldTrackActive) {
        batchHandoffs.push({ batchId: batch.id, revision, received });
      }
    }
  }

  const handoffs: DelegationHandoff[] = [];
  if (hasTasksSnapshot) {
    for (const task of taskList) {
      if (task.parentSessionId !== parentId || task.status === 'cancelled') continue;
      const key = taskVersionKey(task.id, task.version);
      const prior = priorByTaskKey.get(key);
      const owningBatch = batchByTaskKey.get(key);
      if (owningBatch) {
        const resolved = batchResolvedById.get(owningBatch.id) === true;
        if (resolved) {
          // If the task finished at or before the parent's last completed (or
          // pre-upgrade completed) turn, older apps already compute awaitingParent = false.
          if (task.finishedAt !== undefined && settledBoundaryAt !== undefined && task.finishedAt <= settledBoundaryAt) {
            continue;
          }
          // Mirror received: true so older apps clear cancelled/failed/late-arrival
          // batch tasks immediately even when finishedAt > turn.updatedAt or still running.
          if (prior || isBatchDismissed(owningBatch.status) || batchTouchedById.get(owningBatch.id)) {
            handoffs.push({ taskId: task.id, version: task.version, received: true });
          }
        } else if (prior) {
          handoffs.push({ taskId: task.id, version: task.version, received: false });
        }
        continue;
      }

      const doneMailId = taskDoneMailId(task.id, task.version);
      const mailMatched = consumedPool.has(doneMailId);
      if (mailMatched) {
        matchedMailIds.add(doneMailId);
        if (task.finishedAt !== undefined && turnCompletedAt !== undefined && task.finishedAt <= turnCompletedAt) {
          continue;
        }
        handoffs.push({ taskId: task.id, version: task.version, received: true });
      } else if (prior) {
        handoffs.push(prior);
      }
    }
  } else {
    // Tasks snapshot not yet available: keep existing non-batch handoffs intact
    // while clearing any entries now known to belong to a resolved batch.
    for (const item of previous) {
      const owningBatch = batchByTaskKey.get(taskVersionKey(item.taskId, item.version));
      if (owningBatch && batchResolvedById.get(owningBatch.id) === true) {
        continue;
      }
      handoffs.push(item);
    }
  }

  const remainingConsumed = collectRemainingConsumedMails(priorConsumed, [], matchedMailIds);
  return applyHandoffFields(state, handoffs, batchHandoffs, remainingConsumed);
}

/** A newly started CLI is authoritative that an inherited running flag is stale. */
export function clearStaleRunningTurnStatus(state: AgentState): AgentState {
  if (state.turnStatus?.status !== 'running') {
    return state;
  }
  const { turnStatus: _turnStatus, ...rest } = state;
  return rest;
}

export function applyQueuedMessageCount(state: AgentState, count: number): AgentState {
  const queuedMessages = Math.max(0, Math.floor(count));
  if (queuedMessages === 0) {
    if (state.queuedMessages === undefined) {
      return state;
    }
    const { queuedMessages: _queuedMessages, ...rest } = state;
    return rest;
  }
  if (state.queuedMessages === queuedMessages) {
    return state;
  }
  return { ...state, queuedMessages };
}

export function updateQueuedMessageCount(
  session: Pick<ApiSessionClient, 'updateAgentState'>,
  count: number,
): Promise<void> {
  return session.updateAgentState((state) => applyQueuedMessageCount(state, count));
}
