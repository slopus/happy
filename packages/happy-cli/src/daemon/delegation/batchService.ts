import { createHash, randomUUID } from 'node:crypto';
import {
    DELEGATION_BATCH_DEFAULT_DEADLINE_MS,
    DelegationBatchRequestSchema,
    DelegationBatchSchema,
    DelegationBatchSummarySchema,
    isDelegationBatchFinal,
    isDelegationBatchMemberTerminal,
    type DelegationBatch,
    type DelegationBatchMember,
    type DelegationBatchMemberStatus,
    type DelegationBatchMemberSummary,
    type DelegationBatchRequest,
    type DelegationBatchResponse,
    type DelegationBatchSummary,
    type DelegatedTask,
    type DelegatedTaskStatus,
    type DelegatedTaskWorkspace,
    type DelegationRole,
    type DelegationRoute,
} from '@slopus/happy-wire';
import { delegationInputHash } from './store';
import {
    buildAnonymousJudgePrompt,
    buildBlindReviewerPrompt,
    freezeBatchArtifact,
    loadFrozenBatchArtifact,
    type FrozenArtifactBundle,
} from './batchArtifact';
import {
    createDelegationBatchStore,
    type StoredBatchJudge,
    type StoredBatchMember,
    type StoredBatchProvisioning,
    type StoredDelegationBatch,
} from './batchStore';
import {
    cleanupDetachedBlindWorktree,
    provisionDetachedBlindWorktree,
    type CleanupDelegatedWorktreeResult,
    type ProvisionedDelegatedWorkspace,
} from './worktree';
import type { DelegationParent, DelegationTaskEventInfo } from './service';
import { logger } from '@/ui/logger';

const SLOT_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;
const SUMMARY_TEXT_BUDGET = 14_000;
export const DELEGATION_BATCH_DEFAULT_JUDGE_DEADLINE_MS = 5 * 60_000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const cloneBatch = (batch: StoredDelegationBatch): StoredDelegationBatch => structuredClone(batch);

function trustedCompletionTimestamp(task: Pick<DelegatedTask, 'finishedAt' | 'updatedAt'>): number {
    return task.finishedAt ?? task.updatedAt;
}

function isTransientRelayError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error ?? '');
    return /relay is disconnected|machine relay|not connected|socket hang up|econnrefused|etimedout|coordinator is still starting|temporarily unavailable/i.test(message);
}

export interface DelegationBatchDependencies {
    resolveParent(id: string, options?: { inspection: true }): Promise<DelegationParent>;
    getRole(roleId: string): DelegationRole | undefined;
    startBatchTask(input: {
        parent: DelegationParent;
        requestId: string;
        title: string;
        roleId?: string;
        route?: DelegationRoute;
        prompt: string;
        batchId: string;
        batchSlotId: string;
        batchRole: 'reviewer' | 'judge';
        workspace?: DelegatedTaskWorkspace;
    }): Promise<{ task: DelegatedTask; version: number }>;
    findTaskByRequestId?(
        parentSessionId: string,
        requestId: string,
        expectedBatch?: { batchId: string; batchSlotId: string; batchRole: 'reviewer' | 'judge' },
    ): { task: DelegatedTask; version: number } | undefined;
    isTaskWorkspaceSafeToReclaim?(parentSessionId: string, taskId: string): Promise<boolean>;
    hasUnreadableTasks?(): boolean;
    readBatchTask(parentSessionId: string, taskId: string): Promise<DelegatedTask>;
    cancelBatchTask(parentSessionId: string, taskId: string): Promise<DelegatedTask>;
    isChildProcessAlive(childSessionId: string): Promise<boolean | null>;
    publishBatches(parentSessionId: string, batches: DelegationBatchSummary[]): Promise<void>;
    deliverBatchSummary(input: {
        batchId: string;
        sealedRevision: number;
        parentSessionId: string;
        title: string;
        subject: string;
        body: string;
    }): Promise<{ delivered: boolean; reason?: string; error?: string } | null>;
    provisionDetachedWorktree?: typeof provisionDetachedBlindWorktree;
    cleanupDetachedWorktree?: typeof cleanupDetachedBlindWorktree;
    freezeArtifact?: typeof freezeBatchArtifact;
    loadArtifact?: typeof loadFrozenBatchArtifact;
}

function mapTaskStatusToMemberStatus(status: DelegatedTaskStatus, previous: DelegationBatchMemberStatus): DelegationBatchMemberStatus {
    if (previous === 'timed-out') return 'timed-out';
    switch (status) {
        case 'starting': return 'starting';
        case 'running': return 'running';
        case 'waiting-for-input': return 'waiting-for-input';
        case 'completed': return 'completed';
        case 'cancelled': return 'cancelled';
        case 'failed':
        case 'interrupted':
            return 'failed';
    }
}

const DEFAULT_SUMMARY_RETRY_DELAYS_MS = [1_500, 4_000, 10_000] as const;

export async function createDelegationBatchService(options: {
    directory: string;
    deps: DelegationBatchDependencies;
    judgeDeadlineMs?: number;
    deadlineRetryMs?: number;
    summaryRetryDelaysMs?: readonly number[];
    deferStartupDispatch?: boolean;
}) {
    const { deps } = options;
    const judgeDeadlineMs = Math.max(50, options.judgeDeadlineMs ?? DELEGATION_BATCH_DEFAULT_JUDGE_DEADLINE_MS);
    const deadlineRetryMs = Math.max(25, options.deadlineRetryMs ?? 5_000);
    const summaryRetryDelaysMs = options.summaryRetryDelaysMs ?? DEFAULT_SUMMARY_RETRY_DELAYS_MS;
    const provisionWorktree = deps.provisionDetachedWorktree ?? provisionDetachedBlindWorktree;
    const cleanupWorktree = deps.cleanupDetachedWorktree ?? cleanupDetachedBlindWorktree;
    const freezeArtifact = deps.freezeArtifact ?? freezeBatchArtifact;
    const loadArtifact = deps.loadArtifact ?? loadFrozenBatchArtifact;

    const store = createDelegationBatchStore(options.directory);
    const batches = new Map<string, StoredDelegationBatch>(store.loadBatches().map(b => [b.id, b]));
    const requests = new Map<string, { batchId: string; inputHash: string }>();
    const inFlightStarts = new Map<string, { inputHash: string; promise: Promise<DelegationBatch> }>();
    const knownParents = new Set<string>();
    const deadlineTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const judgeDeadlineTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const reconcileRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const summaryRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const summaryRetryAttempts = new Map<string, number>();
    const summaryRedeliveryRequested = new Set<string>();
    const confirmedSummaryRevisions = new Map<string, number>();
    const summaryConflictRevisions = new Map<string, number>();
    const publishes = new Map<string, Promise<void>>();
    const judgeDispatchInFlight = new Set<string>();
    const summaryDeliveryInFlight = new Set<string>();
    const cleanupInFlight = new Set<string>();
    let provisioningRecoveryInFlight = false;
    let operations = Promise.resolve();
    let disposed = false;

    for (const batch of batches.values()) {
        knownParents.add(batch.parentSessionId);
        requests.set(JSON.stringify([batch.parentSessionId, batch.requestId]), {
            batchId: batch.id,
            inputHash: batch.inputHash,
        });
    }

    const serialize = <T>(run: () => T | Promise<T>): Promise<T> => {
        const next = operations.then(run, run);
        operations = next.then(() => {}, () => {});
        return next;
    };

    function canExposeMemberResults(batch: StoredDelegationBatch): boolean {
        return batch.sealedRevision > 0 || isDelegationBatchFinal(batch.status);
    }

    function memberSummaryView(member: StoredBatchMember, exposeResults: boolean): DelegationBatchMemberSummary {
        return {
            slotId: member.slotId,
            anonymousLabel: member.anonymousLabel,
            taskId: member.taskId,
            version: member.version,
            ...(member.childSessionId ? { childSessionId: member.childSessionId } : {}),
            ...(member.roleId ? { roleId: member.roleId } : {}),
            roleName: member.roleName,
            agent: member.agent,
            ...(member.model ? { model: member.model } : {}),
            ...(member.effort ? { effort: member.effort } : {}),
            ...(member.label ? { label: member.label } : {}),
            status: member.status,
            startedAt: member.startedAt,
            updatedAt: member.updatedAt,
            ...(member.finishedAt !== undefined ? { finishedAt: member.finishedAt } : {}),
            ...(exposeResults && member.resultSha256 ? { resultSha256: member.resultSha256 } : {}),
            includedInSeal: member.includedInSeal,
            ...(member.arrivedAfterSeal ? { arrivedAfterSeal: true } : {}),
            ...(member.cancelRequested ? { cancelRequested: true } : {}),
            ...(member.error ? { error: member.error } : {}),
        };
    }

    function memberFullView(member: StoredBatchMember, exposeResults: boolean): DelegationBatchMember {
        if (!exposeResults) {
            return memberSummaryView(member, false);
        }
        const activeResult = member.includedInSeal ? (member.sealedResult ?? member.result) : member.result;
        return {
            ...memberSummaryView(member, true),
            ...(activeResult ? { result: activeResult } : {}),
            ...(member.lateResult ? { lateResult: member.lateResult } : {}),
        };
    }

    function judgeSummaryView(judge: StoredBatchJudge, exposeJudgeResult: boolean) {
        return {
            taskId: judge.taskId,
            version: judge.version,
            ...(judge.childSessionId ? { childSessionId: judge.childSessionId } : {}),
            ...(judge.roleId ? { roleId: judge.roleId } : {}),
            roleName: judge.roleName,
            agent: judge.agent,
            ...(judge.model ? { model: judge.model } : {}),
            ...(judge.effort ? { effort: judge.effort } : {}),
            status: judge.status,
            sealedRevision: judge.sealedRevision,
            startedAt: judge.startedAt,
            updatedAt: judge.updatedAt,
            ...(judge.finishedAt !== undefined ? { finishedAt: judge.finishedAt } : {}),
            ...(judge.error ? { error: judge.error } : {}),
            resultAvailable: exposeJudgeResult && Boolean(judge.result),
        };
    }

    function canExposeJudgeResult(batch: StoredDelegationBatch): boolean {
        return batch.status === 'completed' && batch.judge?.status === 'completed';
    }

    function summaryView(batch: StoredDelegationBatch): DelegationBatchSummary {
        const exposeResults = canExposeMemberResults(batch);
        const exposeJudgeResult = canExposeJudgeResult(batch);
        return DelegationBatchSummarySchema.parse({
            id: batch.id,
            parentSessionId: batch.parentSessionId,
            title: batch.title,
            mode: batch.mode,
            status: batch.status,
            round: batch.round,
            artifact: batch.artifact,
            deadlineAt: batch.deadlineAt,
            minCompleted: batch.minCompleted,
            ...(batch.sealedAt !== undefined ? { sealedAt: batch.sealedAt } : {}),
            sealedRevision: batch.sealedRevision,
            createdAt: batch.createdAt,
            updatedAt: batch.updatedAt,
            ...(batch.finishedAt !== undefined ? { finishedAt: batch.finishedAt } : {}),
            ...(batch.cancelRequested ? { cancelRequested: true } : {}),
            ...(batch.error ? { error: batch.error } : {}),
            members: batch.members.map(m => memberSummaryView(m, exposeResults)),
            ...(batch.judge ? { judge: judgeSummaryView(batch.judge, exposeJudgeResult) } : {}),
        });
    }

    function fullView(batch: StoredDelegationBatch): DelegationBatch {
        const exposeResults = canExposeMemberResults(batch);
        const exposeJudgeResult = canExposeJudgeResult(batch);
        return DelegationBatchSchema.parse({
            ...summaryView(batch),
            members: batch.members.map(m => memberFullView(m, exposeResults)),
            ...(batch.judge ? {
                judge: {
                    ...judgeSummaryView(batch.judge, exposeJudgeResult),
                    ...(exposeJudgeResult && batch.judge.result ? { result: batch.judge.result } : {}),
                },
            } : {}),
            sealedMemberSlots: batch.members.filter(m => m.includedInSeal).map(m => m.slotId),
            lateArrivalSlots: batch.members.filter(m => m.arrivedAfterSeal).map(m => m.slotId),
        });
    }

    function parentSummaries(parentId: string): DelegationBatchSummary[] {
        return [...batches.values()]
            .filter(batch => batch.parentSessionId === parentId)
            .sort((a, b) => a.createdAt - b.createdAt)
            .slice(-20)
            .map(summaryView);
    }

    function publish(parentId: string): void {
        const previous = publishes.get(parentId) ?? Promise.resolve();
        const next = previous
            .catch(() => {})
            .then(() => disposed ? undefined : deps.publishBatches(parentId, parentSummaries(parentId)))
            .catch(() => {});
        publishes.set(parentId, next);
    }

    /** Atomically persist a cloned candidate BEFORE updating in-memory state. */
    function commitBatch(candidate: StoredDelegationBatch): StoredDelegationBatch {
        store.saveBatch(candidate);
        batches.set(candidate.id, candidate);
        if (isDelegationBatchFinal(candidate.status)) {
            clearReconcileRetry(candidate.id);
        }
        return candidate;
    }

    function clearDeadline(batchId: string): void {
        const timer = deadlineTimers.get(batchId);
        if (timer) {
            clearTimeout(timer);
            deadlineTimers.delete(batchId);
        }
    }

    function clearJudgeDeadline(batchId: string): void {
        const timer = judgeDeadlineTimers.get(batchId);
        if (timer) {
            clearTimeout(timer);
            judgeDeadlineTimers.delete(batchId);
        }
    }

    function clearReconcileRetry(batchId: string): void {
        const timer = reconcileRetryTimers.get(batchId);
        if (timer) {
            clearTimeout(timer);
            reconcileRetryTimers.delete(batchId);
        }
    }

    function scheduleReconcileRetry(batchId: string): void {
        if (disposed || reconcileRetryTimers.has(batchId)) return;
        const timer = setTimeout(() => {
            reconcileRetryTimers.delete(batchId);
            if (disposed) return;
            const current = batches.get(batchId);
            if (!current || isDelegationBatchFinal(current.status)) return;
            runBackground('reconcile-retry', () => reconcileBatchTasks(current));
        }, deadlineRetryMs);
        timer.unref?.();
        reconcileRetryTimers.set(batchId, timer);
    }

    function scheduleDeadline(batch: StoredDelegationBatch, delayOverrideMs?: number): void {
        clearDeadline(batch.id);
        if (disposed || batch.status !== 'running' || batch.sealedRevision > 0) return;
        const remaining = delayOverrideMs !== undefined ? Math.max(0, delayOverrideMs) : Math.max(0, batch.deadlineAt - Date.now());
        const timer = setTimeout(() => {
            deadlineTimers.delete(batch.id);
            runBackground('deadline-expired', () => handleDeadlineExpired(batch.id));
        }, remaining);
        timer.unref?.();
        deadlineTimers.set(batch.id, timer);
    }

    function scheduleJudgeDeadline(batch: StoredDelegationBatch, delayOverrideMs?: number): void {
        clearJudgeDeadline(batch.id);
        if (disposed || batch.status !== 'judging' || !batch.judge) return;
        const deadlineAt = batch.judge.judgeDeadlineAt ?? (batch.judge.startedAt + judgeDeadlineMs);
        const remaining = delayOverrideMs !== undefined ? Math.max(0, delayOverrideMs) : Math.max(0, deadlineAt - Date.now());
        const timer = setTimeout(() => {
            judgeDeadlineTimers.delete(batch.id);
            runBackground('judge-deadline-expired', () => handleJudgeDeadlineExpired(batch.id));
        }, remaining);
        timer.unref?.();
        judgeDeadlineTimers.set(batch.id, timer);
    }

    function formatBatchSummaryMail(batch: StoredDelegationBatch): { subject: string; body: string } {
        const statusLabel = batch.status === 'completed'
            ? '并行盲审已完成'
            : batch.status === 'sealed-no-judge'
                ? '并行盲审已封存汇总'
                : '并行盲审未完成';
        const subject = `${statusLabel}：${batch.title}`;
        const lines: string[] = [
            `批次 ID: ${batch.id} · 模式: ${batch.mode} · 状态: ${batch.status}`,
            `冻结标的: ${batch.artifact.kind} (sha256=${batch.artifact.sha256.slice(0, 12)}`
                + `${batch.artifact.targetCommit ? `, commit=${batch.artifact.targetCommit.slice(0, 12)}` : ''}`
                + `${batch.artifact.patchSha256 ? `, patch=${batch.artifact.patchSha256.slice(0, 12)}` : ''})`,
            '',
            '各路评审状态：',
            ...batch.members.map(m => {
                const route = [m.agent, m.model].filter(Boolean).join('/');
                const tag = m.includedInSeal ? '已入封存' : m.arrivedAfterSeal ? '封存后迟到(未计入)' : '未计入';
                return `- ${m.anonymousLabel} [${route}]${m.label ? ` (${m.label})` : ''}: ${m.status} · ${tag}${m.error ? ` — ${m.error}` : ''}`;
            }),
        ];

        if (batch.error) {
            lines.push('', `批次说明：${batch.error}`);
        }

        if (batch.status === 'completed' && batch.judge?.result?.text) {
            const judgeRoute = [batch.judge.agent, batch.judge.model].filter(Boolean).join('/');
            lines.push('', `=== 匿名裁判汇总 (${judgeRoute}) ===`, batch.judge.result.text);
        } else {
            const sealed = batch.members.filter(m => m.includedInSeal && (m.sealedResult?.text || m.result?.text));
            if (sealed.length) {
                const perReviewerLimit = Math.max(1_200, Math.floor(8_000 / sealed.length));
                lines.push('', '=== 已封存原稿摘录 ===');
                for (const m of sealed) {
                    const text = (m.sealedResult?.text ?? m.result?.text ?? '').trim();
                    const excerpt = text.length > perReviewerLimit ? `${text.slice(0, perReviewerLimit)}…` : text;
                    lines.push(`--- ${m.anonymousLabel} ---`, excerpt);
                }
            }
        }

        lines.push('', `完整原稿与证据请调用 delegation_batch(action="read", batchId="${batch.id}")。`);
        const full = lines.join('\n');
        const body = full.length <= SUMMARY_TEXT_BUDGET
            ? full
            : `${full.slice(0, SUMMARY_TEXT_BUDGET - 120)}\n\n[已截断，请调用 delegation_batch(action="read", batchId="${batch.id}") 查看完整结果。]`;
        return { subject, body };
    }

    function clearSummaryRetryTimer(batchId: string): void {
        const timer = summaryRetryTimers.get(batchId);
        if (timer) {
            clearTimeout(timer);
            summaryRetryTimers.delete(batchId);
        }
    }

    function clearSummaryRetry(batchId: string): void {
        clearSummaryRetryTimer(batchId);
        summaryRetryAttempts.delete(batchId);
    }

    const NON_RETRYABLE_SUMMARY_REASONS = new Set([
        'target_archived',
        'not_linked',
        'hop_limit_reached',
        'invalid_request',
    ]);

    function isLocalIdConflictMessage(message: string): boolean {
        return message.includes('message-local-id-conflict');
    }

    function isNonRetryableSummaryError(message: string): boolean {
        return isLocalIdConflictMessage(message)
            || message.includes('conversation-write-fence-required')
            || /\bHTTP (?:400|401|403|404|428)\b/.test(message)
            || message.includes('Session mail conversation changed')
            || message.includes('Session mail recipient is not the active conversation member')
            || message.includes('Cannot verify session mail conversation root')
            || message.includes('Target session encryption is unavailable on this daemon');
    }

    function isNonRetryableSummaryResult(result: { delivered: boolean; reason?: string; error?: string } | null | undefined): boolean {
        if (result === null) return true;
        if (!result) return false;
        if (result.reason && NON_RETRYABLE_SUMMARY_REASONS.has(result.reason)) return true;
        if (typeof result.error === 'string' && isNonRetryableSummaryError(result.error)) return true;
        return false;
    }

    function scheduleSummaryRetry(batchId: string): void {
        if (disposed) return;
        const batch = batches.get(batchId);
        if (!batch || !isDelegationBatchFinal(batch.status) || batch.status === 'cancelled') {
            clearSummaryRetry(batchId);
            return;
        }
        const deliveryKeyRevision = Math.max(1, batch.sealedRevision);
        if (batch.summaryDeliveredRevision === deliveryKeyRevision) {
            clearSummaryRetry(batchId);
            confirmedSummaryRevisions.delete(batchId);
            return;
        }
        if (summaryConflictRevisions.get(batchId) === deliveryKeyRevision) {
            clearSummaryRetry(batchId);
            return;
        }
        const attempt = summaryRetryAttempts.get(batchId) ?? 0;
        if (attempt >= summaryRetryDelaysMs.length) return;
        const delayMs = summaryRetryDelaysMs[attempt];
        summaryRetryAttempts.set(batchId, attempt + 1);
        clearSummaryRetryTimer(batchId);
        const timer = setTimeout(() => {
            summaryRetryTimers.delete(batchId);
            if (disposed) return;
            runBackground('retry-deliver-summary', () => deliverFinalSummary(batchId));
        }, delayMs);
        timer.unref?.();
        summaryRetryTimers.set(batchId, timer);
    }

    async function deliverFinalSummary(batchId: string): Promise<void> {
        if (disposed || summaryDeliveryInFlight.has(batchId)) return;
        // Acquire in-flight guard synchronously BEFORE awaiting serialize() to prevent TOCTOU double delivery.
        summaryDeliveryInFlight.add(batchId);
        clearSummaryRetryTimer(batchId);
        let shouldScheduleRetry = false;
        let shouldRedeliverImmediately = false;
        try {
            const snapshot = await serialize(() => {
                if (disposed) return null;
                const batch = batches.get(batchId);
                if (!batch || !isDelegationBatchFinal(batch.status) || batch.status === 'cancelled') return null;
                const deliveryKeyRevision = Math.max(1, batch.sealedRevision);
                if (batch.summaryDeliveredRevision === deliveryKeyRevision) return null;
                if (summaryConflictRevisions.get(batchId) === deliveryKeyRevision) return null;
                return {
                    batchId: batch.id,
                    sealedRevision: deliveryKeyRevision,
                    parentSessionId: batch.parentSessionId,
                    title: batch.title,
                    ...formatBatchSummaryMail(batch),
                };
            });
            if (!snapshot) {
                clearSummaryRetry(batchId);
                return;
            }

            let deliveryConfirmed = confirmedSummaryRevisions.get(batchId) === snapshot.sealedRevision;
            if (!deliveryConfirmed) {
                try {
                    const delivered = await deps.deliverBatchSummary(snapshot);
                    if (delivered?.delivered) {
                        deliveryConfirmed = true;
                        confirmedSummaryRevisions.set(batchId, snapshot.sealedRevision);
                    } else if (isNonRetryableSummaryResult(delivered)) {
                        if (typeof delivered?.error === 'string' && isLocalIdConflictMessage(delivered.error)) {
                            summaryConflictRevisions.set(batchId, snapshot.sealedRevision);
                        }
                        clearSummaryRetry(batchId);
                    } else {
                        shouldScheduleRetry = true;
                    }
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    logger.warn('[DELEGATION BATCH] Failed to deliver batch summary mail', {
                        batchId,
                        error: message,
                    });
                    if (isLocalIdConflictMessage(message)) {
                        summaryConflictRevisions.set(batchId, snapshot.sealedRevision);
                    }
                    shouldScheduleRetry = !isNonRetryableSummaryError(message);
                    if (!shouldScheduleRetry) clearSummaryRetry(batchId);
                }
            }

            if (deliveryConfirmed) {
                try {
                    await serialize(() => {
                        const batch = batches.get(batchId);
                        if (!batch) return;
                        const draft = cloneBatch(batch);
                        draft.summaryDeliveredRevision = snapshot.sealedRevision;
                        draft.updatedAt = Date.now();
                        commitBatch(draft);
                    });
                    confirmedSummaryRevisions.delete(batchId);
                    clearSummaryRetry(batchId);
                } catch (error) {
                    // Delivery already succeeded; retry ONLY persisting summaryDeliveredRevision without re-sending mail.
                    logger.warn('[DELEGATION BATCH] Failed to persist delivered batch summary revision', {
                        batchId,
                        sealedRevision: snapshot.sealedRevision,
                        error: error instanceof Error ? error.message : String(error),
                    });
                    shouldScheduleRetry = true;
                }
            }
        } finally {
            summaryDeliveryInFlight.delete(batchId);
            if (!disposed) {
                const batch = batches.get(batchId);
                const deliveryKeyRevision = batch ? Math.max(1, batch.sealedRevision) : 0;
                const stillPending = Boolean(
                    batch
                    && isDelegationBatchFinal(batch.status)
                    && batch.status !== 'cancelled'
                    && batch.summaryDeliveredRevision !== deliveryKeyRevision
                    && summaryConflictRevisions.get(batchId) !== deliveryKeyRevision,
                );
                if (summaryRedeliveryRequested.delete(batchId) && stillPending) {
                    clearSummaryRetry(batchId);
                    shouldRedeliverImmediately = true;
                } else if (shouldScheduleRetry && stillPending) {
                    scheduleSummaryRetry(batchId);
                }
            } else {
                summaryRedeliveryRequested.delete(batchId);
            }
        }
        if (shouldRedeliverImmediately) {
            runBackground('redeliver-summary-on-relay', () => deliverFinalSummary(batchId));
        }
    }

    async function safeCleanupWorktreeForTask(options: {
        workspace: DelegatedTaskWorkspace;
        parentSessionId?: string;
        taskId?: string;
        childSessionId?: string;
    }): Promise<boolean> {
        let childId = options.childSessionId;
        if (options.parentSessionId && options.taskId) {
            if (deps.isTaskWorkspaceSafeToReclaim) {
                let safe = false;
                try {
                    safe = await deps.isTaskWorkspaceSafeToReclaim(options.parentSessionId, options.taskId);
                } catch {
                    safe = false;
                }
                if (!safe) return false;
            }
            try {
                const refreshed = await deps.readBatchTask(options.parentSessionId, options.taskId);
                childId = refreshed.childSessionId ?? childId;
                if (!['completed', 'failed', 'cancelled', 'interrupted'].includes(refreshed.status)) {
                    // Task is still active (starting/running/waiting-for-input): never delete its workspace.
                    return false;
                }
                if (!childId && !deps.isTaskWorkspaceSafeToReclaim) {
                    // Without coordinator-level spawn-phase confirmation, a task with no recorded childSessionId
                    // could still have an in-flight spawn; fail closed only if status is interrupted/ambiguous.
                    if (refreshed.status === 'interrupted') return false;
                }
            } catch {
                // Unknown task liveness — fail closed and preserve the workspace.
                return false;
            }
        }
        if (childId) {
            const alive = await deps.isChildProcessAlive(childId);
            if (alive !== false) return false;
        }
        try {
            const result: CleanupDelegatedWorktreeResult = await cleanupWorktree({ workspace: options.workspace });
            return result.removed || result.reason === 'missing';
        } catch {
            return false;
        }
    }

    async function cleanupBatchWorktrees(batchId: string): Promise<void> {
        if (disposed || cleanupInFlight.has(batchId)) return;
        cleanupInFlight.add(batchId);
        try {
            const targets = await serialize(() => {
                const batch = batches.get(batchId);
                if (!batch || !isDelegationBatchFinal(batch.status)) return [];
                const items: Array<{
                    kind: 'member' | 'judge';
                    slotId: string;
                    parentSessionId: string;
                    taskId: string;
                    childSessionId?: string;
                    workspace: DelegatedTaskWorkspace;
                }> = [];
                for (const m of batch.members) {
                    if (m.workspace?.detached && !m.workspaceCleaned) {
                        items.push({
                            kind: 'member',
                            slotId: m.slotId,
                            parentSessionId: batch.parentSessionId,
                            taskId: m.taskId,
                            childSessionId: m.childSessionId,
                            workspace: m.workspace,
                        });
                    }
                }
                if (batch.judge?.workspace?.detached && !batch.judge.workspaceCleaned) {
                    items.push({
                        kind: 'judge',
                        slotId: 'judge',
                        parentSessionId: batch.parentSessionId,
                        taskId: batch.judge.taskId,
                        childSessionId: batch.judge.childSessionId,
                        workspace: batch.judge.workspace,
                    });
                }
                return items;
            });
            for (const target of targets) {
                const cleaned = await safeCleanupWorktreeForTask(target);
                if (!cleaned) continue;
                await serialize(() => {
                    const batch = batches.get(batchId);
                    if (!batch) return;
                    const draft = cloneBatch(batch);
                    if (target.kind === 'judge' && draft.judge) {
                        draft.judge.workspaceCleaned = true;
                    } else {
                        const member = draft.members.find(m => m.slotId === target.slotId);
                        if (member) member.workspaceCleaned = true;
                    }
                    commitBatch(draft);
                });
            }
        } finally {
            cleanupInFlight.delete(batchId);
        }
    }

    async function cleanupProvisioningRecord(record: StoredBatchProvisioning): Promise<void> {
        // If the batch committed before a crash deleted the provisioning journal, simply remove the journal.
        if (batches.has(record.batchId)) {
            try { store.deleteProvisioning(record.batchId); } catch { /* retry later */ }
            return;
        }
        // Build slot -> task mapping from BOTH the provisioning journal AND coordinator persistence
        // (catches a crash right between startBatchTask persisting a task and saveProvisioning writing it).
        const taskBySlot = new Map<string, { taskId: string; slotId: string; requestId: string; childSessionId?: string }>();
        for (const item of record.tasks) {
            taskBySlot.set(item.slotId, item);
        }
        // Discover tasks persisted before a crash updated provisioning.tasks — covers BOTH worktree AND document slots!
        const candidateSlots = new Map<string, string>();
        for (const slot of record.expectedSlots ?? []) {
            candidateSlots.set(slot.slotId, slot.requestId);
        }
        for (const wsEntry of record.workspaces) {
            candidateSlots.set(wsEntry.slotId, wsEntry.requestId);
        }
        for (const [slotId, reqId] of candidateSlots.entries()) {
            if (!taskBySlot.has(slotId)) {
                const discovered = deps.findTaskByRequestId?.(record.parentSessionId, reqId, {
                    batchId: record.batchId,
                    batchSlotId: slotId,
                    batchRole: 'reviewer',
                });
                if (discovered) {
                    taskBySlot.set(slotId, {
                        taskId: discovered.task.id,
                        slotId,
                        requestId: reqId,
                        ...(discovered.task.childSessionId ? { childSessionId: discovered.task.childSessionId } : {}),
                    });
                }
            }
        }

        const unreadableTasksPresent = deps.hasUnreadableTasks?.() === true;
        // Only treat provisioning as pre-dispatch when explicitly persisted as `false` with zero tasks found.
        const mayHaveStartedTasks = record.taskDispatchStarted !== false || record.tasks.length > 0 || taskBySlot.size > 0;

        const cancelledSlotStatus = new Map<string, { ok: boolean; taskId: string; childSessionId?: string }>();
        const remainingTasks: StoredBatchProvisioning['tasks'] = [];
        for (const item of taskBySlot.values()) {
            try {
                const cancelled = await deps.cancelBatchTask(record.parentSessionId, item.taskId);
                const childSessionId = cancelled.childSessionId ?? item.childSessionId;
                cancelledSlotStatus.set(item.slotId, { ok: true, taskId: item.taskId, childSessionId });
                if (childSessionId) {
                    const alive = await deps.isChildProcessAlive(childSessionId);
                    if (alive !== false) {
                        remainingTasks.push({ ...item, childSessionId });
                    }
                } else if (deps.isTaskWorkspaceSafeToReclaim) {
                    const safe = await deps.isTaskWorkspaceSafeToReclaim(record.parentSessionId, item.taskId).catch(() => false);
                    if (!safe) {
                        remainingTasks.push(item);
                    }
                }
            } catch {
                cancelledSlotStatus.set(item.slotId, { ok: false, taskId: item.taskId, childSessionId: item.childSessionId });
                remainingTasks.push(item);
            }
        }

        const remainingWorkspaces: StoredBatchProvisioning['workspaces'] = [];
        for (const wsEntry of record.workspaces) {
            if (wsEntry.slotId.startsWith('legacy-unknown-')) {
                // Migrated legacy provisioning record without slot->task ownership binding: fail closed and preserve.
                remainingWorkspaces.push(wsEntry);
                continue;
            }
            const slotStatus = cancelledSlotStatus.get(wsEntry.slotId);
            if (slotStatus && !slotStatus.ok) {
                // Cancel failed for this slot's task -> liveness is unknown; NEVER delete its workspace!
                remainingWorkspaces.push(wsEntry);
                continue;
            }
            if (!slotStatus && mayHaveStartedTasks) {
                // Fail closed if unreadable task records were skipped on startup OR findTaskByRequestId is absent:
                // an unindexed/corrupt task file could still own this workspace.
                if (unreadableTasksPresent || !deps.findTaskByRequestId) {
                    remainingWorkspaces.push(wsEntry);
                    continue;
                }
            }
            const cleaned = await safeCleanupWorktreeForTask({
                workspace: wsEntry.workspace,
                ...(slotStatus
                    ? { parentSessionId: record.parentSessionId, taskId: slotStatus.taskId, childSessionId: slotStatus.childSessionId }
                    : {}),
            });
            if (!cleaned) {
                remainingWorkspaces.push(wsEntry);
            }
        }
        if (remainingTasks.length === 0 && remainingWorkspaces.length === 0 && !(unreadableTasksPresent && mayHaveStartedTasks)) {
            store.deleteProvisioning(record.batchId);
        } else {
            store.saveProvisioning({
                ...record,
                tasks: remainingTasks,
                workspaces: remainingWorkspaces,
            });
        }
    }

    async function recoverPendingProvisionings(): Promise<void> {
        if (disposed || provisioningRecoveryInFlight) return;
        provisioningRecoveryInFlight = true;
        try {
            const records = store.loadProvisionings();
            for (const record of records) {
                if (disposed) break;
                // Skip active in-flight starts owned by this live process.
                const requestKey = JSON.stringify([record.parentSessionId, record.requestId]);
                if (inFlightStarts.has(requestKey)) continue;
                try {
                    await cleanupProvisioningRecord(record);
                } catch (error) {
                    logger.warn('[DELEGATION BATCH] Provisioning orphan recovery deferred', {
                        batchId: record.batchId,
                        error: error instanceof Error ? error.message : String(error),
                    });
                }
            }
        } finally {
            provisioningRecoveryInFlight = false;
        }
    }

    function adoptJudgeRecord(
        draft: StoredDelegationBatch,
        task: DelegatedTask,
        version: number,
        sealedRevision: number,
        workspace?: DelegatedTaskWorkspace,
    ): void {
        const now = Date.now();
        const effectiveWorkspace = workspace ?? task.workspace;
        const computedJudgeDeadlineAt = task.startedAt + judgeDeadlineMs;
        // Never pre-populate a completed result during adoption before applyTaskUpdate validates finishedAt <= judgeDeadlineAt!
        draft.judge = {
            taskId: task.id,
            version,
            ...(task.childSessionId ? { childSessionId: task.childSessionId } : {}),
            ...(task.roleId ? { roleId: task.roleId } : {}),
            roleName: task.roleName,
            agent: task.agent,
            ...(task.model ? { model: task.model } : {}),
            ...(task.effort ? { effort: task.effort } : {}),
            status: task.status === 'completed' ? 'running' : task.status,
            sealedRevision,
            startedAt: task.startedAt,
            updatedAt: now,
            judgeDeadlineAt: computedJudgeDeadlineAt,
            ...(task.error ? { error: task.error } : {}),
            ...(effectiveWorkspace ? { workspace: effectiveWorkspace } : {}),
        };
        draft.status = 'judging';
        draft.updatedAt = now;
    }

    async function dispatchJudgeForBatch(batchId: string): Promise<void> {
        if (disposed || judgeDispatchInFlight.has(batchId)) return;
        judgeDispatchInFlight.add(batchId);
        let judgeWorktree: ProvisionedDelegatedWorkspace | undefined;
        let judgeTaskStarted: { parentSessionId: string; taskId: string; childSessionId?: string } | undefined;
        try {
            const plan = await serialize(() => {
                const batch = batches.get(batchId);
                if (!batch || batch.status !== 'sealed' || batch.judgeSpec === 'none' || batch.judge) return null;
                const sealedMembers = batch.members.filter(m => m.includedInSeal && m.sealedResult);
                const excludedMembers = batch.members.filter(m => !m.includedInSeal);
                return {
                    batchId: batch.id,
                    parentSessionId: batch.parentSessionId,
                    parentDirectory: batch.parentDirectory,
                    title: batch.title,
                    mode: batch.mode,
                    sealedRevision: batch.sealedRevision,
                    artifactBundleDir: batch.artifactBundleDir,
                    expectedArtifactSummary: batch.artifact,
                    judgeSpec: batch.judgeSpec,
                    totalReviewers: batch.members.length,
                    sealedSubmissions: sealedMembers.map(m => ({
                        anonymousLabel: m.anonymousLabel,
                        text: m.sealedResult!.text,
                    })),
                    excludedReviewers: excludedMembers.map(m => ({
                        anonymousLabel: m.anonymousLabel,
                        status: m.status,
                    })),
                };
            });
            if (!plan) return;

            const judgeRequestId = `batch-judge.${plan.batchId}.${plan.sealedRevision}`;
            // Crash-recovery adoption: ONLY adopt a task whose batchId, batchSlotId='judge',
            // batchRole='judge', and forceReadOnly=true match this exact sealed batch!
            const existingJudge = deps.findTaskByRequestId?.(plan.parentSessionId, judgeRequestId, {
                batchId: plan.batchId,
                batchSlotId: 'judge',
                batchRole: 'judge',
            });
            if (existingJudge) {
                const adopted = await serialize(() => {
                    const batch = batches.get(plan.batchId);
                    if (!batch || batch.status !== 'sealed' || batch.cancelRequested || batch.judge) return null;
                    const draft = cloneBatch(batch);
                    adoptJudgeRecord(draft, existingJudge.task, existingJudge.version, plan.sealedRevision);
                    const committed = commitBatch(draft);
                    scheduleJudgeDeadline(committed);
                    publish(committed.parentSessionId);
                    return committed;
                });
                if (adopted) {
                    const refreshed = await deps.readBatchTask(plan.parentSessionId, existingJudge.task.id).catch(() => existingJudge.task);
                    await applyTaskUpdate({
                        task: refreshed,
                        version: refreshed.version,
                        status: refreshed.status,
                        childSessionId: refreshed.childSessionId,
                        resultText: refreshed.result?.text,
                        truncated: refreshed.result?.truncated,
                        error: refreshed.error,
                        batchId: plan.batchId,
                        batchSlotId: 'judge',
                        batchRole: 'judge',
                        suppressParentMail: true,
                    });
                }
                return;
            }

            const parent = await deps.resolveParent(plan.parentSessionId);
            const bundle = loadArtifact(plan.artifactBundleDir, plan.expectedArtifactSummary);
            if (!bundle) {
                throw new Error('Frozen batch artifact bundle is missing or failed integrity verification');
            }
            if (bundle.summary.kind === 'git-commit' || bundle.summary.kind === 'git-patch') {
                const commitSha = bundle.summary.kind === 'git-commit'
                    ? bundle.summary.targetCommit!
                    : bundle.summary.baseCommit!;
                judgeWorktree = await provisionWorktree({
                    slotToken: `${plan.batchId}-judge`,
                    sourceDirectory: plan.parentDirectory,
                    commitSha,
                    baseCommit: bundle.summary.baseCommit ?? commitSha,
                    ...(bundle.summary.kind === 'git-patch'
                        ? {
                            patchBytes: bundle.patchBase64 ? Buffer.from(bundle.patchBase64, 'base64') : Buffer.alloc(0),
                            patchSha256: bundle.summary.patchSha256,
                            untrackedFiles: bundle.untrackedFiles,
                        }
                        : {}),
                });
            }

            const stillActive = await serialize(() => {
                const batch = batches.get(plan.batchId);
                return Boolean(batch && batch.status === 'sealed' && !batch.cancelRequested && !batch.judge);
            });
            if (!stillActive) {
                if (judgeWorktree) {
                    await cleanupWorktree({ workspace: judgeWorktree.workspace }).catch(() => {});
                }
                return;
            }

            const judgeConfig = plan.judgeSpec;
            const judgePrompt = buildAnonymousJudgePrompt({
                mode: plan.mode,
                title: plan.title,
                bundle,
                totalReviewers: plan.totalReviewers,
                sealedSubmissions: plan.sealedSubmissions,
                excludedReviewers: plan.excludedReviewers,
                ...(judgeConfig.instructions ? { instructions: judgeConfig.instructions } : {}),
            });
            const roleId = judgeConfig.roleId;
            const route: DelegationRoute | undefined = roleId
                ? undefined
                : (judgeConfig.route ?? { agent: parent.agent });

            const started = await deps.startBatchTask({
                parent,
                requestId: judgeRequestId,
                title: `Judge: ${plan.title}`.slice(0, 200),
                ...(roleId ? { roleId } : { route }),
                prompt: judgePrompt,
                batchId: plan.batchId,
                batchSlotId: 'judge',
                batchRole: 'judge',
                ...(judgeWorktree ? { workspace: judgeWorktree.workspace } : {}),
            });
            judgeTaskStarted = {
                parentSessionId: plan.parentSessionId,
                taskId: started.task.id,
                childSessionId: started.task.childSessionId,
            };

            let cancelOrphanJudge = false;
            await serialize(() => {
                const batch = batches.get(plan.batchId);
                if (!batch || batch.status !== 'sealed' || batch.cancelRequested) {
                    cancelOrphanJudge = true;
                    return;
                }
                const draft = cloneBatch(batch);
                adoptJudgeRecord(draft, started.task, started.version, plan.sealedRevision, judgeWorktree?.workspace);
                const committed = commitBatch(draft);
                scheduleJudgeDeadline(committed);
                publish(committed.parentSessionId);
            });
            if (cancelOrphanJudge) {
                await deps.cancelBatchTask(plan.parentSessionId, started.task.id).catch(() => {});
                if (judgeWorktree) {
                    await safeCleanupWorktreeForTask({
                        workspace: judgeWorktree.workspace,
                        parentSessionId: plan.parentSessionId,
                        taskId: started.task.id,
                        childSessionId: started.task.childSessionId,
                    });
                }
                return;
            }
            // Refresh once in case the judge settled synchronously/immediately before state persisted.
            const latestJudge = await deps.readBatchTask(plan.parentSessionId, started.task.id).catch(() => started.task);
            if (latestJudge.status !== started.task.status || latestJudge.result) {
                await applyTaskUpdate({
                    task: latestJudge,
                    version: latestJudge.version,
                    status: latestJudge.status,
                    childSessionId: latestJudge.childSessionId,
                    resultText: latestJudge.result?.text,
                    truncated: latestJudge.result?.truncated,
                    error: latestJudge.error,
                    batchId: plan.batchId,
                    batchSlotId: 'judge',
                    batchRole: 'judge',
                    suppressParentMail: true,
                });
            }
        } catch (error) {
            if (judgeWorktree && !judgeTaskStarted) {
                await cleanupWorktree({ workspace: judgeWorktree.workspace }).catch(() => {});
            } else if (judgeWorktree && judgeTaskStarted) {
                await deps.cancelBatchTask(judgeTaskStarted.parentSessionId, judgeTaskStarted.taskId).catch(() => {});
                await safeCleanupWorktreeForTask({
                    workspace: judgeWorktree.workspace,
                    ...judgeTaskStarted,
                });
            }
            // Transient disconnect BEFORE a judge was started keeps batch in 'sealed' so onRelayConnected() retries.
            if (!judgeTaskStarted && isTransientRelayError(error)) {
                logger.warn('[DELEGATION BATCH] Deferring judge dispatch until relay reconnects', {
                    batchId,
                    error: error instanceof Error ? error.message : String(error),
                });
                return;
            }
            const errMsg = (error instanceof Error ? error.message : 'Anonymous judge dispatch failed').slice(0, 4_000);
            const shouldNotify = await serialize(() => {
                const batch = batches.get(batchId);
                if (!batch || batch.status !== 'sealed') return false;
                const draft = cloneBatch(batch);
                const now = Date.now();
                draft.status = 'failed';
                draft.finishedAt = now;
                draft.updatedAt = now;
                draft.error = `Judge dispatch failed (sealed reviewer outputs preserved): ${errMsg}`.slice(0, 4_000);
                commitBatch(draft);
                publish(draft.parentSessionId);
                return true;
            });
            if (shouldNotify) {
                runBackground('deliver-summary', () => deliverFinalSummary(batchId));
                runBackground('cleanup-worktrees', () => cleanupBatchWorktrees(batchId));
            }
        } finally {
            judgeDispatchInFlight.delete(batchId);
        }
    }

    function sealBatchLocked(
        batch: StoredDelegationBatch,
        reason: 'all-terminal' | 'deadline' | 'manual',
    ): {
        cancelTasks: Array<{ parentSessionId: string; taskId: string }>;
        shouldDispatchJudge: boolean;
        shouldDeliverSummary: boolean;
        finalized: boolean;
    } {
        if (batch.sealedRevision > 0 || batch.status !== 'running') {
            return { cancelTasks: [], shouldDispatchJudge: false, shouldDeliverSummary: false, finalized: false };
        }
        const draft = cloneBatch(batch);
        const now = Date.now();
        const cancelTasks: Array<{ parentSessionId: string; taskId: string }> = [];

        for (const member of draft.members) {
            // Never admit a completion whose trusted completion timestamp exceeded deadlineAt.
            if (
                reason === 'deadline'
                && member.status === 'completed'
                && member.result
                && trustedCompletionTimestamp(member) > draft.deadlineAt
            ) {
                member.status = 'timed-out';
                member.includedInSeal = false;
                member.arrivedAfterSeal = true;
                member.lateResult = { ...member.result };
                delete member.result;
                member.finishedAt = draft.deadlineAt;
                member.updatedAt = now;
                member.error = 'Reviewer completed after batch deadline';
                continue;
            }
            if (!isDelegationBatchMemberTerminal(member.status)) {
                member.status = reason === 'deadline' ? 'timed-out' : 'cancelled';
                member.cancelRequested = true;
                member.finishedAt = reason === 'deadline' ? Math.min(now, draft.deadlineAt) : now;
                member.updatedAt = now;
                member.error = reason === 'deadline'
                    ? 'Reviewer exceeded batch deadline before sealing'
                    : 'Batch was sealed early before this reviewer finished';
                cancelTasks.push({ parentSessionId: draft.parentSessionId, taskId: member.taskId });
            }
            if (member.status === 'completed' && member.result) {
                member.includedInSeal = true;
                member.sealedResult = { ...member.result };
                member.resultSha256 = sha256(member.result.text);
            } else {
                member.includedInSeal = false;
            }
        }

        draft.sealedAt = reason === 'deadline' ? Math.min(now, draft.deadlineAt) : now;
        draft.sealedRevision += 1;
        draft.updatedAt = now;

        const sealedCount = draft.members.filter(m => m.includedInSeal).length;
        let shouldDispatchJudge = false;
        let shouldDeliverSummary = false;
        if (sealedCount < draft.minCompleted) {
            draft.status = 'failed';
            draft.finishedAt = now;
            draft.error = `Only ${sealedCount} of ${draft.members.length} blind reviewers completed before seal (minCompleted=${draft.minCompleted})`;
            shouldDeliverSummary = true;
        } else if (draft.judgeSpec === 'none') {
            draft.status = 'sealed-no-judge';
            draft.finishedAt = now;
            shouldDeliverSummary = true;
        } else {
            draft.status = 'sealed';
            shouldDispatchJudge = true;
        }

        // Persist atomically BEFORE committing memory or clearing deadline timer!
        commitBatch(draft);
        clearDeadline(draft.id);
        publish(draft.parentSessionId);
        return {
            cancelTasks,
            shouldDispatchJudge,
            shouldDeliverSummary,
            finalized: isDelegationBatchFinal(draft.status),
        };
    }

    async function handleDeadlineExpired(batchId: string): Promise<void> {
        const snapshot = batches.get(batchId);
        if (disposed || !snapshot || snapshot.status !== 'running' || snapshot.sealedRevision > 0) return;
        if (Date.now() < snapshot.deadlineAt) {
            scheduleDeadline(snapshot);
            return;
        }
        // Reconcile authoritative task records BEFORE deadline-sealing so an on-time completion whose
        // live `onTaskEvent` persistence failed transiently is never misclassified as timed-out!
        const refreshedTasks = new Map<string, DelegatedTask>();
        for (const member of snapshot.members) {
            if (isDelegationBatchMemberTerminal(member.status)) continue;
            try {
                const task = await deps.readBatchTask(snapshot.parentSessionId, member.taskId);
                refreshedTasks.set(member.taskId, task);
            } catch { /* fall back to last persisted snapshot */ }
        }

        let outcome: ReturnType<typeof sealBatchLocked> | null = null;
        try {
            outcome = await serialize(() => {
                if (disposed) return null;
                const batch = batches.get(batchId);
                if (!batch || batch.status !== 'running' || batch.sealedRevision > 0) return null;
                if (Date.now() < batch.deadlineAt) {
                    scheduleDeadline(batch);
                    return null;
                }
                const merged = cloneBatch(batch);
                for (const member of merged.members) {
                    if (isDelegationBatchMemberTerminal(member.status)) continue;
                    const task = refreshedTasks.get(member.taskId);
                    if (!task) continue;
                    member.childSessionId = task.childSessionId ?? member.childSessionId;
                    member.model = task.model ?? member.model;
                    member.effort = task.effort ?? member.effort;
                    member.updatedAt = Math.max(member.updatedAt, task.updatedAt);
                    if (task.status === 'completed' && trustedCompletionTimestamp(task) <= merged.deadlineAt) {
                        member.status = 'completed';
                        if (task.finishedAt !== undefined) member.finishedAt = task.finishedAt;
                        delete member.error;
                        if (task.result) member.result = task.result;
                    } else if (task.status === 'completed') {
                        member.status = 'timed-out';
                        member.includedInSeal = false;
                        member.arrivedAfterSeal = true;
                        member.finishedAt = merged.deadlineAt;
                        member.error = 'Reviewer completed after batch deadline';
                        if (task.result) member.lateResult = task.result;
                        delete member.result;
                    } else {
                        member.status = mapTaskStatusToMemberStatus(task.status, member.status);
                        if (task.finishedAt !== undefined && isDelegationBatchMemberTerminal(member.status)) {
                            member.finishedAt = task.finishedAt;
                        }
                        if (task.error) member.error = task.error;
                        if (task.result) member.result = task.result;
                    }
                }
                return sealBatchLocked(merged, 'deadline');
            });
        } catch (error) {
            logger.warn('[DELEGATION BATCH] Deadline seal persistence failed; re-arming retry timer', {
                batchId,
                error: error instanceof Error ? error.message : String(error),
            });
            const current = batches.get(batchId);
            if (!disposed && current && current.status === 'running' && current.sealedRevision === 0) {
                scheduleDeadline(current, deadlineRetryMs);
            }
            return;
        }
        if (!outcome) return;
        for (const item of outcome.cancelTasks) {
            void deps.cancelBatchTask(item.parentSessionId, item.taskId).catch(() => {});
        }
        if (outcome.shouldDispatchJudge) {
            runBackground('dispatch-judge', () => dispatchJudgeForBatch(batchId));
        }
        if (outcome.shouldDeliverSummary) {
            runBackground('deliver-summary', () => deliverFinalSummary(batchId));
            runBackground('cleanup-worktrees', () => cleanupBatchWorktrees(batchId));
        }
    }

    async function handleJudgeDeadlineExpired(batchId: string): Promise<void> {
        const snapshot = batches.get(batchId);
        if (disposed || !snapshot || snapshot.status !== 'judging' || !snapshot.judge) return;
        const initialDeadlineAt = snapshot.judge.judgeDeadlineAt ?? (snapshot.judge.startedAt + judgeDeadlineMs);
        if (Date.now() < initialDeadlineAt) {
            scheduleJudgeDeadline(snapshot);
            return;
        }
        // Reconcile the authoritative judge task BEFORE timing out so an on-time completion whose
        // `onTaskEvent` write failed transiently is honored instead of discarded!
        let latestJudge: DelegatedTask | null = null;
        try {
            latestJudge = await deps.readBatchTask(snapshot.parentSessionId, snapshot.judge.taskId);
        } catch { /* fall back to persisted snapshot */ }

        let outcome: { parentSessionId: string; judgeTaskId: string; cancelJudge: boolean } | null = null;
        try {
            outcome = await serialize(() => {
                if (disposed) return null;
                const batch = batches.get(batchId);
                if (!batch || batch.status !== 'judging' || !batch.judge) return null;
                const deadlineAt = batch.judge.judgeDeadlineAt ?? (batch.judge.startedAt + judgeDeadlineMs);
                if (Date.now() < deadlineAt) {
                    scheduleJudgeDeadline(batch);
                    return null;
                }
                const draft = cloneBatch(batch);
                const now = Date.now();
                const judgeTaskId = draft.judge!.taskId;
                if (latestJudge && latestJudge.status === 'completed' && trustedCompletionTimestamp(latestJudge) <= deadlineAt) {
                    draft.judge!.childSessionId = latestJudge.childSessionId ?? draft.judge!.childSessionId;
                    draft.judge!.model = latestJudge.model ?? draft.judge!.model;
                    draft.judge!.effort = latestJudge.effort ?? draft.judge!.effort;
                    draft.judge!.status = 'completed';
                    draft.judge!.updatedAt = Math.max(draft.judge!.updatedAt, latestJudge.updatedAt);
                    if (latestJudge.finishedAt !== undefined) draft.judge!.finishedAt = latestJudge.finishedAt;
                    delete draft.judge!.error;
                    if (latestJudge.result) draft.judge!.result = latestJudge.result;
                    draft.status = 'completed';
                    draft.finishedAt = now;
                    draft.updatedAt = now;
                    commitBatch(draft);
                    clearJudgeDeadline(draft.id);
                    publish(draft.parentSessionId);
                    return { parentSessionId: draft.parentSessionId, judgeTaskId, cancelJudge: false };
                }
                draft.judge!.status = 'failed';
                draft.judge!.finishedAt = now;
                draft.judge!.updatedAt = now;
                draft.judge!.error = 'Anonymous judge exceeded timeout without completing';
                delete draft.judge!.result;
                draft.status = 'failed';
                draft.finishedAt = now;
                draft.updatedAt = now;
                draft.error = 'Anonymous judge timed out or stalled waiting for input (sealed reviewer outputs preserved)';
                commitBatch(draft);
                clearJudgeDeadline(draft.id);
                publish(draft.parentSessionId);
                return { parentSessionId: draft.parentSessionId, judgeTaskId, cancelJudge: true };
            });
        } catch (error) {
            logger.warn('[DELEGATION BATCH] Judge deadline persistence failed; re-arming retry timer', {
                batchId,
                error: error instanceof Error ? error.message : String(error),
            });
            const current = batches.get(batchId);
            if (!disposed && current && current.status === 'judging' && current.judge) {
                scheduleJudgeDeadline(current, deadlineRetryMs);
            }
            return;
        }
        if (!outcome) return;
        if (outcome.cancelJudge) {
            await deps.cancelBatchTask(outcome.parentSessionId, outcome.judgeTaskId).catch(() => {});
        }
        runBackground('deliver-summary', () => deliverFinalSummary(batchId));
        runBackground('cleanup-worktrees', () => cleanupBatchWorktrees(batchId));
    }

    async function applyTaskUpdate(
        info: DelegationTaskEventInfo,
        options?: { deferDeadlineSeal?: boolean; suppressSideEffects?: boolean },
    ): Promise<void> {
        if (disposed || !info.batchId) return;
        let postActions: {
            cancelTasks: Array<{ parentSessionId: string; taskId: string }>;
            shouldDispatchJudge: boolean;
            shouldDeliverSummary: boolean;
            shouldCleanupWorktrees: boolean;
            shouldTriggerDeadlineSeal: boolean;
            shouldTriggerJudgeDeadline: boolean;
        } | null = null;
        try {
            postActions = await serialize(() => {
            const batch = batches.get(info.batchId!);
            if (!batch) return null;
            const draft = cloneBatch(batch);
            const now = Date.now();
            const actions: {
                cancelTasks: Array<{ parentSessionId: string; taskId: string }>;
                shouldDispatchJudge: boolean;
                shouldDeliverSummary: boolean;
                shouldCleanupWorktrees: boolean;
                shouldTriggerDeadlineSeal: boolean;
                shouldTriggerJudgeDeadline: boolean;
            } = {
                cancelTasks: [],
                shouldDispatchJudge: false,
                shouldDeliverSummary: false,
                shouldCleanupWorktrees: false,
                shouldTriggerDeadlineSeal: false,
                shouldTriggerJudgeDeadline: false,
            };

            if (info.batchRole === 'judge') {
                if (!draft.judge || draft.judge.taskId !== info.task.id) return null;
                draft.judge.childSessionId = info.childSessionId ?? info.task.childSessionId ?? draft.judge.childSessionId;
                draft.judge.model = info.task.model ?? draft.judge.model;
                draft.judge.effort = info.task.effort ?? draft.judge.effort;
                draft.judge.updatedAt = Math.max(draft.judge.updatedAt, info.task.updatedAt);

                const judgeDeadlineAt = draft.judge.judgeDeadlineAt ?? (draft.judge.startedAt + judgeDeadlineMs);
                const judgeCompletionAt = trustedCompletionTimestamp(info.task);
                let judgeEnded = false;

                if (draft.status === 'judging') {
                    if (info.status === 'completed' && judgeCompletionAt > judgeDeadlineAt) {
                        // Judge completed strictly after judgeDeadlineAt: treat as timeout failure, preserve sealed outputs!
                        draft.judge.status = 'failed';
                        draft.judge.finishedAt = judgeDeadlineAt;
                        draft.judge.error = 'Anonymous judge completed after timeout deadline';
                        delete draft.judge.result;
                        draft.status = 'failed';
                        draft.finishedAt = now;
                        draft.error = 'Anonymous judge exceeded timeout before completing (sealed reviewer outputs preserved)';
                        actions.shouldDeliverSummary = true;
                        actions.shouldCleanupWorktrees = true;
                        judgeEnded = true;
                    } else if (info.status === 'completed') {
                        draft.judge.status = 'completed';
                        if (info.task.finishedAt !== undefined) draft.judge.finishedAt = info.task.finishedAt;
                        delete draft.judge.error;
                        if (info.task.result) draft.judge.result = info.task.result;
                        draft.status = 'completed';
                        draft.finishedAt = now;
                        actions.shouldDeliverSummary = true;
                        actions.shouldCleanupWorktrees = true;
                        judgeEnded = true;
                    } else if (['failed', 'cancelled', 'interrupted'].includes(info.status)) {
                        draft.judge.status = info.status;
                        if (info.task.finishedAt !== undefined) draft.judge.finishedAt = info.task.finishedAt;
                        if (info.error) draft.judge.error = info.error;
                        if (info.task.result) draft.judge.result = info.task.result;
                        draft.status = draft.cancelRequested ? 'cancelled' : 'failed';
                        draft.finishedAt = now;
                        if (draft.status === 'failed') {
                            draft.error = `Anonymous judge ended with status=${info.status}${info.error ? `: ${info.error}` : ''} (sealed reviewer outputs preserved)`.slice(0, 4_000);
                            actions.shouldDeliverSummary = true;
                        }
                        actions.shouldCleanupWorktrees = true;
                        judgeEnded = true;
                    } else if (!options?.deferDeadlineSeal && now >= judgeDeadlineAt) {
                        draft.judge.status = info.status;
                        if (info.error) draft.judge.error = info.error;
                        actions.shouldTriggerJudgeDeadline = true;
                    } else {
                        draft.judge.status = info.status;
                        if (info.error) draft.judge.error = info.error;
                    }
                }
                draft.updatedAt = now;
                commitBatch(draft);
                if (judgeEnded) clearJudgeDeadline(draft.id);
                publish(draft.parentSessionId);
                return actions;
            }

            const member = draft.members.find(m => m.taskId === info.task.id);
            if (!member) return null;

            member.childSessionId = info.childSessionId ?? info.task.childSessionId ?? member.childSessionId;
            member.model = info.task.model ?? member.model;
            member.effort = info.task.effort ?? member.effort;
            member.updatedAt = Math.max(member.updatedAt, info.task.updatedAt);

            if (draft.sealedRevision > 0) {
                // Batch is already sealed: NEVER mutate sealed results or re-dispatch judge!
                // Record late completion separately so the UI can surface it cleanly.
                if (!member.includedInSeal && info.status === 'completed' && info.task.result) {
                    member.arrivedAfterSeal = true;
                    member.lateResult = info.task.result;
                    draft.updatedAt = now;
                    commitBatch(draft);
                    publish(draft.parentSessionId);
                }
                return actions;
            }

            const completionTime = trustedCompletionTimestamp(info.task);
            if (info.status === 'completed' && completionTime > draft.deadlineAt) {
                // Completion occurred strictly after deadlineAt: exclude from seal and preserve as late arrival.
                member.status = 'timed-out';
                member.includedInSeal = false;
                member.arrivedAfterSeal = true;
                member.finishedAt = draft.deadlineAt;
                member.error = 'Reviewer completed after batch deadline';
                if (info.task.result) member.lateResult = info.task.result;
                delete member.result;
            } else {
                member.status = mapTaskStatusToMemberStatus(info.status, member.status);
                if (info.task.finishedAt !== undefined && isDelegationBatchMemberTerminal(member.status)) {
                    member.finishedAt = info.task.finishedAt;
                }
                if (info.error) member.error = info.error;
                else if (member.status === 'completed') delete member.error;
                if (info.task.result) member.result = info.task.result;
            }
            draft.updatedAt = now;

            if (draft.status === 'running' && draft.members.every(m => isDelegationBatchMemberTerminal(m.status))) {
                const sealReason = draft.members.some(m => m.status === 'timed-out') ? 'deadline' : 'all-terminal';
                const sealed = sealBatchLocked(draft, sealReason);
                actions.cancelTasks = sealed.cancelTasks;
                actions.shouldDispatchJudge = sealed.shouldDispatchJudge;
                actions.shouldDeliverSummary = sealed.shouldDeliverSummary;
                actions.shouldCleanupWorktrees = sealed.finalized;
            } else if (draft.status === 'running' && !options?.deferDeadlineSeal && now >= draft.deadlineAt) {
                // Never seal inline from a single late sibling event while other members appear non-terminal:
                // delegate to handleDeadlineExpired so it reconciles all non-terminal siblings from the task store first!
                commitBatch(draft);
                publish(draft.parentSessionId);
                actions.shouldTriggerDeadlineSeal = true;
            } else {
                commitBatch(draft);
                publish(draft.parentSessionId);
            }
            return actions;
            });
        } catch (error) {
            // Never let a transient disk write failure escape onTaskEvent as an unhandledRejection that crashes the daemon.
            logger.warn('[DELEGATION BATCH] Failed to persist task update; deferring reconciliation', {
                batchId: info.batchId,
                taskId: info.task.id,
                error: error instanceof Error ? error.message : String(error),
            });
            const current = batches.get(info.batchId);
            if (!disposed && current && !isDelegationBatchFinal(current.status)) {
                // Schedule a dedicated reconciliation retry WITHOUT altering the batch or judge deadline timer!
                scheduleReconcileRetry(info.batchId);
            }
            return;
        }
        if (!postActions || options?.suppressSideEffects) return;
        for (const item of postActions.cancelTasks) {
            void deps.cancelBatchTask(item.parentSessionId, item.taskId).catch(() => {});
        }
        if (postActions.shouldTriggerDeadlineSeal) {
            runBackground('deadline-seal', () => handleDeadlineExpired(info.batchId!));
        }
        if (postActions.shouldTriggerJudgeDeadline) {
            runBackground('judge-deadline', () => handleJudgeDeadlineExpired(info.batchId!));
        }
        if (postActions.shouldDispatchJudge) {
            runBackground('dispatch-judge', () => dispatchJudgeForBatch(info.batchId!));
        }
        if (postActions.shouldDeliverSummary) {
            runBackground('deliver-summary', () => deliverFinalSummary(info.batchId!));
        }
        if (postActions.shouldCleanupWorktrees) {
            runBackground('cleanup-worktrees', () => cleanupBatchWorktrees(info.batchId!));
        }
    }

    async function reconcileBatchTasks(
        batch: StoredDelegationBatch,
        options?: { suppressSideEffects?: boolean },
    ): Promise<void> {
        const taskIds: Array<{ taskId: string; role: 'reviewer' | 'judge'; slotId: string }> = [
            ...batch.members.map(m => ({ taskId: m.taskId, role: 'reviewer' as const, slotId: m.slotId })),
            ...(batch.judge ? [{ taskId: batch.judge.taskId, role: 'judge' as const, slotId: 'judge' }] : []),
        ];
        for (const item of taskIds) {
            try {
                const task = await deps.readBatchTask(batch.parentSessionId, item.taskId);
                await applyTaskUpdate({
                    task,
                    version: task.version,
                    status: task.status,
                    childSessionId: task.childSessionId,
                    resultText: task.result?.text,
                    truncated: task.result?.truncated,
                    error: task.error,
                    batchId: batch.id,
                    batchSlotId: item.slotId,
                    batchRole: item.role,
                    suppressParentMail: true,
                }, { deferDeadlineSeal: true, suppressSideEffects: options?.suppressSideEffects });
            } catch {
                // Keep persisted snapshot if underlying task cannot be refreshed.
            }
        }
        const refreshed = batches.get(batch.id);
        if (refreshed && refreshed.status === 'running' && Date.now() >= refreshed.deadlineAt) {
            if (options?.suppressSideEffects) {
                const outcome = await serialize(() => {
                    const current = batches.get(batch.id);
                    if (!current || current.status !== 'running' || current.sealedRevision > 0) return null;
                    return sealBatchLocked(current, 'deadline');
                });
                if (outcome) {
                    for (const item of outcome.cancelTasks) {
                        void deps.cancelBatchTask(item.parentSessionId, item.taskId).catch(() => {});
                    }
                }
            } else {
                await handleDeadlineExpired(refreshed.id);
            }
        }
        const postJudge = batches.get(batch.id);
        if (postJudge && postJudge.status === 'judging' && postJudge.judge) {
            const judgeDeadlineAt = postJudge.judge.judgeDeadlineAt ?? (postJudge.judge.startedAt + judgeDeadlineMs);
            if (Date.now() >= judgeDeadlineAt) {
                await handleJudgeDeadlineExpired(postJudge.id);
            }
        }
    }

    // Startup recovery: reconcile persisted batches (filtering completions by trusted finishedAt <= deadlineAt),
    // recover any incomplete provisioning orphans, and re-arm timers. When deferStartupDispatch is true,
    // relay-dependent judge dispatch & summary delivery wait for onRelayConnected().
    await recoverPendingProvisionings();
    for (const batch of [...batches.values()]) {
        if (!isDelegationBatchFinal(batch.status)) {
            try {
                await reconcileBatchTasks(batch, { suppressSideEffects: Boolean(options.deferStartupDispatch) });
            } catch (error) {
                logger.warn('[DELEGATION BATCH] Startup batch reconciliation failed; will retry', {
                    batchId: batch.id,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        }
        const current = batches.get(batch.id);
        if (!current) continue;
        if (current.status === 'running') {
            scheduleDeadline(current);
        } else if (current.status === 'judging') {
            scheduleJudgeDeadline(current);
        } else if (current.status === 'sealed' && current.judgeSpec !== 'none' && !current.judge) {
            if (!options.deferStartupDispatch) {
                runBackground('startup-dispatch-judge', () => dispatchJudgeForBatch(current.id));
            }
        } else if (isDelegationBatchFinal(current.status)) {
            if (!options.deferStartupDispatch && current.status !== 'cancelled' && current.summaryDeliveredRevision !== Math.max(1, current.sealedRevision)) {
                runBackground('startup-deliver-summary', () => deliverFinalSummary(current.id));
            }
            runBackground('startup-cleanup-worktrees', () => cleanupBatchWorktrees(current.id));
        }
    }

    async function runBatchProvisioning(
        request: Extract<ReturnType<typeof DelegationBatchRequestSchema.parse>, { action: 'start' }>,
        parent: DelegationParent,
        requestKey: string,
        inputHash: string,
        normalizedJudgeSpec: StoredDelegationBatch['judgeSpec'],
    ): Promise<DelegationBatch> {
        const batchId = randomUUID();
        const frozen = await freezeArtifact({
            parentDirectory: parent.directory,
            artifact: request.artifact,
            artifactsRoot: store.artifactsDirectory,
        });
        const bundle: FrozenArtifactBundle = frozen.bundle;

        const expectedSlots = request.reviewers.map((_, i) => {
            const slotId = `reviewer-${SLOT_LETTERS[i]}`;
            return { slotId, requestId: `batch-member.${batchId}.${slotId}` };
        });
        const provisioning: StoredBatchProvisioning = {
            batchId,
            parentSessionId: parent.id,
            requestId: request.requestId,
            inputHash,
            createdAt: Date.now(),
            taskDispatchStarted: false,
            expectedSlots,
            workspaces: [],
            tasks: [],
        };
        store.saveProvisioning(provisioning);

        const provisionedWorktrees: Array<ProvisionedDelegatedWorkspace | undefined> = [];
        const startedTasks: Array<{ taskId: string; childSessionId?: string; member: StoredBatchMember }> = [];

        try {
            for (let i = 0; i < request.reviewers.length; i += 1) {
                const slotLetter = SLOT_LETTERS[i];
                const slotId = `reviewer-${slotLetter}`;
                let wt: ProvisionedDelegatedWorkspace | undefined;
                if (bundle.summary.kind === 'git-commit' || bundle.summary.kind === 'git-patch') {
                    const commitSha = bundle.summary.kind === 'git-commit'
                        ? bundle.summary.targetCommit!
                        : bundle.summary.baseCommit!;
                    wt = await provisionWorktree({
                        slotToken: `${batchId}-${slotId}`,
                        sourceDirectory: parent.directory,
                        commitSha,
                        baseCommit: bundle.summary.baseCommit ?? commitSha,
                        ...(bundle.summary.kind === 'git-patch'
                            ? {
                                patchBytes: bundle.patchBase64 ? Buffer.from(bundle.patchBase64, 'base64') : Buffer.alloc(0),
                                patchSha256: bundle.summary.patchSha256,
                                untrackedFiles: bundle.untrackedFiles,
                            }
                            : {}),
                    });
                    provisioning.workspaces.push({
                        slotId,
                        requestId: `batch-member.${batchId}.${slotId}`,
                        workspace: wt.workspace,
                    });
                    store.saveProvisioning(provisioning);
                }
                provisionedWorktrees.push(wt);
            }

            const now = Date.now();
            const deadlineMs = request.deadlineMs ?? DELEGATION_BATCH_DEFAULT_DEADLINE_MS;
            const minCompleted = request.minCompleted ?? Math.min(2, request.reviewers.length);
            provisioning.taskDispatchStarted = true;
            store.saveProvisioning(provisioning);

            for (let i = 0; i < request.reviewers.length; i += 1) {
                const spec = request.reviewers[i];
                const slotLetter = SLOT_LETTERS[i];
                const slotId = `reviewer-${slotLetter}`;
                const memberRequestId = `batch-member.${batchId}.${slotId}`;
                const anonymousLabel = `Reviewer ${slotLetter}`;
                const wt = provisionedWorktrees[i];
                const reviewerPrompt = buildBlindReviewerPrompt({
                    mode: request.mode,
                    title: request.title,
                    anonymousLabel,
                    focus: spec.focus,
                    bundle,
                });
                const started = await deps.startBatchTask({
                    parent,
                    requestId: memberRequestId,
                    title: `${anonymousLabel}: ${spec.label ?? request.title}`.slice(0, 200),
                    ...(spec.roleId ? { roleId: spec.roleId } : { route: spec.route! }),
                    prompt: reviewerPrompt,
                    batchId,
                    batchSlotId: slotId,
                    batchRole: 'reviewer',
                    ...(wt ? { workspace: wt.workspace } : {}),
                });
                provisioning.tasks.push({
                    taskId: started.task.id,
                    slotId,
                    requestId: memberRequestId,
                    ...(started.task.childSessionId ? { childSessionId: started.task.childSessionId } : {}),
                });
                store.saveProvisioning(provisioning);
                startedTasks.push({
                    taskId: started.task.id,
                    childSessionId: started.task.childSessionId,
                    member: {
                        slotId,
                        anonymousLabel,
                        taskId: started.task.id,
                        version: started.version,
                        ...(started.task.childSessionId ? { childSessionId: started.task.childSessionId } : {}),
                        ...(started.task.roleId ? { roleId: started.task.roleId } : {}),
                        roleName: started.task.roleName,
                        agent: started.task.agent,
                        ...(started.task.model ? { model: started.task.model } : {}),
                        ...(started.task.effort ? { effort: started.task.effort } : {}),
                        ...(spec.label ? { label: spec.label } : {}),
                        ...(spec.focus ? { focus: spec.focus } : {}),
                        status: mapTaskStatusToMemberStatus(started.task.status, 'starting'),
                        startedAt: started.task.startedAt,
                        updatedAt: now,
                        includedInSeal: false,
                        ...(wt ? { workspace: wt.workspace } : {}),
                    },
                });
            }

            const stored: StoredDelegationBatch = {
                id: batchId,
                parentSessionId: parent.id,
                parentDirectory: parent.directory,
                requestId: request.requestId,
                inputHash,
                title: request.title,
                mode: request.mode,
                status: 'running',
                round: 1,
                artifact: bundle.summary,
                artifactBundleDir: frozen.bundleDirectory,
                deadlineAt: now + deadlineMs,
                minCompleted,
                sealedRevision: 0,
                createdAt: now,
                updatedAt: now,
                judgeSpec: normalizedJudgeSpec,
                members: startedTasks.map(item => item.member),
            };

            const persisted = await serialize(() => {
                const race = requests.get(requestKey);
                if (race) {
                    if (race.inputHash !== inputHash) {
                        throw new Error('requestId was already used for a different delegation batch');
                    }
                    return { duplicate: true as const, batch: batches.get(race.batchId)! };
                }
                // Persist atomically BEFORE updating in-memory maps and arming deadline timer!
                const committed = commitBatch(stored);
                knownParents.add(parent.id);
                requests.set(requestKey, { batchId: committed.id, inputHash });
                scheduleDeadline(committed);
                publish(parent.id);
                // Best-effort delete of provisioning journal AFTER deadline timer is armed;
                // any failure here cannot drop the timer and will be swept by recoverPendingProvisionings().
                try { store.deleteProvisioning(batchId); } catch { /* swept on next recovery */ }
                return { duplicate: false as const, batch: committed };
            });
            if (persisted.duplicate) {
                await cleanupProvisioningRecord(provisioning).catch(() => {});
                return fullView(persisted.batch);
            }
            // Refresh once in case any synchronous mock/fast task settled during startBatchTask.
            await reconcileBatchTasks(stored);
            return fullView(batches.get(stored.id)!);
        } catch (error) {
            await cleanupProvisioningRecord(provisioning).catch(() => {});
            throw error;
        }
    }

    async function startBatch(
        request: Extract<ReturnType<typeof DelegationBatchRequestSchema.parse>, { action: 'start' }>,
        parent: DelegationParent,
    ): Promise<DelegationBatch> {
        const inputHash = delegationInputHash({
            title: request.title,
            mode: request.mode,
            artifact: request.artifact,
            reviewers: request.reviewers,
            judge: request.judge ?? null,
            deadlineMs: request.deadlineMs ?? DELEGATION_BATCH_DEFAULT_DEADLINE_MS,
            minCompleted: request.minCompleted ?? Math.min(2, request.reviewers.length),
        });
        const requestKey = JSON.stringify([parent.id, request.requestId]);

        const reservation = await serialize(() => {
            const found = requests.get(requestKey);
            if (found) {
                if (found.inputHash !== inputHash) {
                    throw new Error('requestId was already used for a different delegation batch');
                }
                const batch = batches.get(found.batchId);
                if (!batch || batch.parentSessionId !== parent.id) {
                    throw new Error('Existing batch for requestId was not found');
                }
                return { kind: 'existing' as const, batch: fullView(batch) };
            }
            const active = inFlightStarts.get(requestKey);
            if (active) {
                if (active.inputHash !== inputHash) {
                    throw new Error('requestId was already used for a different delegation batch');
                }
                return { kind: 'in-flight' as const, promise: active.promise };
            }

            // Pre-validate saved roles & batch limit synchronously while holding the reservation slot.
            for (const spec of request.reviewers) {
                if (spec.roleId && !deps.getRole(spec.roleId)) {
                    throw new Error(`Delegation role was not found: ${spec.roleId}`);
                }
            }
            const normalizedJudgeSpec = request.judge === 'none'
                ? 'none' as const
                : request.judge?.roleId
                    ? request.judge
                    : {
                        ...(request.judge?.instructions ? { instructions: request.judge.instructions } : {}),
                        route: request.judge?.route ?? { agent: parent.agent },
                    };
            if (normalizedJudgeSpec !== 'none' && normalizedJudgeSpec.roleId && !deps.getRole(normalizedJudgeSpec.roleId)) {
                throw new Error(`Judge delegation role was not found: ${normalizedJudgeSpec.roleId}`);
            }
            if (batches.size + inFlightStarts.size >= 200) {
                throw new Error('Delegation batch limit reached');
            }

            let resolveRun!: (batch: DelegationBatch) => void;
            let rejectRun!: (error: unknown) => void;
            const promise = new Promise<DelegationBatch>((resolve, reject) => {
                resolveRun = resolve;
                rejectRun = reject;
            });
            // Prevent unhandled rejection if caller stops awaiting after error.
            void promise.catch(() => {});
            inFlightStarts.set(requestKey, { inputHash, promise });
            return {
                kind: 'reserved' as const,
                normalizedJudgeSpec,
                promise,
                resolveRun,
                rejectRun,
            };
        });

        if (reservation.kind === 'existing') return reservation.batch;
        if (reservation.kind === 'in-flight') return reservation.promise;

        try {
            const batch = await runBatchProvisioning(
                request,
                parent,
                requestKey,
                inputHash,
                reservation.normalizedJudgeSpec,
            );
            reservation.resolveRun(batch);
            return batch;
        } catch (error) {
            reservation.rejectRun(error);
            throw error;
        } finally {
            inFlightStarts.delete(requestKey);
        }
    }

    function runBackground(label: string, run: () => Promise<void>): void {
        void run().catch(error => {
            logger.warn(`[DELEGATION BATCH] Background ${label} failed`, {
                error: error instanceof Error ? error.message : String(error),
            });
        });
    }

    function resumePendingRelayWork(): void {
        if (disposed) return;
        for (const parentId of knownParents) publish(parentId);
        runBackground('provisioning-recovery', () => recoverPendingProvisionings());
        for (const batch of [...batches.values()]) {
            if (batch.status === 'running') {
                scheduleDeadline(batch);
                runBackground('reconcile-running', () => reconcileBatchTasks(batch));
            } else if (batch.status === 'sealed' && batch.judgeSpec !== 'none' && !batch.judge) {
                runBackground('dispatch-judge', () => dispatchJudgeForBatch(batch.id));
            } else if (batch.status === 'judging' && batch.judge) {
                scheduleJudgeDeadline(batch);
                runBackground('reconcile-judging', () => reconcileBatchTasks(batch));
            } else if (isDelegationBatchFinal(batch.status)) {
                const deliveryKeyRevision = Math.max(1, batch.sealedRevision);
                if (
                    batch.status !== 'cancelled'
                    && batch.summaryDeliveredRevision !== deliveryKeyRevision
                    && summaryConflictRevisions.get(batch.id) !== deliveryKeyRevision
                ) {
                    clearSummaryRetry(batch.id);
                    if (summaryDeliveryInFlight.has(batch.id)) {
                        summaryRedeliveryRequested.add(batch.id);
                    } else {
                        runBackground('deliver-summary', () => deliverFinalSummary(batch.id));
                    }
                }
                runBackground('cleanup-worktrees', () => cleanupBatchWorktrees(batch.id));
            }
        }
    }

    return {
        canReadBatchTaskResult(batchId: string, taskId: string): boolean {
            const batch = batches.get(batchId);
            if (!batch) return false;
            if (batch.judge?.taskId === taskId) {
                return canExposeJudgeResult(batch);
            }
            if (batch.members.some(m => m.taskId === taskId)) {
                return canExposeMemberResults(batch);
            }
            // Any unbound or unknown taskId (including a judge task before adoption) fails closed!
            return false;
        },
        getBatchView(parentSessionId: string, batchId: string): DelegationBatch | undefined {
            const batch = batches.get(batchId);
            if (!batch || batch.parentSessionId !== parentSessionId) return undefined;
            return fullView(batch);
        },
        onTaskEvent(info: DelegationTaskEventInfo): void {
            if (!info.batchId || disposed) return;
            runBackground('apply-task-update', () => applyTaskUpdate(info));
        },
        onWorkerExited(childSessionId: string): void {
            if (disposed) return;
            for (const batch of batches.values()) {
                if (!isDelegationBatchFinal(batch.status)) continue;
                const matched = batch.members.some(m => m.childSessionId === childSessionId)
                    || batch.judge?.childSessionId === childSessionId;
                if (matched) runBackground('cleanup-worktrees-on-exit', () => cleanupBatchWorktrees(batch.id));
            }
            runBackground('provisioning-recovery-on-exit', () => recoverPendingProvisionings());
        },
        onRelayConnected(): void {
            resumePendingRelayWork();
        },
        republish(): void {
            resumePendingRelayWork();
        },
        async handle(raw: DelegationBatchRequest): Promise<DelegationBatchResponse> {
            try {
                if (disposed) throw new Error('Delegation batch coordinator is stopping');
                const request = DelegationBatchRequestSchema.parse(raw);
                const parent = (request.action === 'read' || request.action === 'list')
                    ? await deps.resolveParent(request.parentSessionId, { inspection: true })
                    : await deps.resolveParent(request.parentSessionId);
                if (parent.id !== request.parentSessionId || !['codex', 'antigravity'].includes(parent.agent)) {
                    throw new Error('Unsupported delegation parent');
                }
                if (parent.inspectionOnly && !['read', 'list'].includes(request.action)) {
                    throw new Error('Inspection authorization only permits reading delegation batches');
                }
                if (parent.application || parent.sandbox) {
                    throw new Error('Delegation batches are unavailable for application-bound or sandboxed sessions');
                }
                if (parent.delegated && request.action === 'start') {
                    throw new Error('Recursive delegation batches are disabled for delegated workers');
                }
                knownParents.add(parent.id);

                if (request.action === 'list') {
                    return { success: true, batches: parentSummaries(parent.id) };
                }
                if (request.action === 'start') {
                    const batch = await startBatch(request, parent);
                    return { success: true, batchId: batch.id, batch };
                }

                const existing = batches.get(request.batchId);
                if (!existing || existing.parentSessionId !== parent.id) {
                    throw new Error('Delegation batch is not available in this parent session');
                }

                if (request.action === 'read') {
                    await reconcileBatchTasks(existing);
                    const latest = batches.get(request.batchId)!;
                    if (!parent.inspectionOnly) publish(parent.id);
                    return { success: true, batchId: latest.id, batch: fullView(latest) };
                }

                if (request.action === 'seal') {
                    await reconcileBatchTasks(existing);
                    const outcome = await serialize(() => {
                        const batch = batches.get(request.batchId)!;
                        if (batch.sealedRevision > 0 || batch.status !== 'running') {
                            throw new Error(`Delegation batch cannot be sealed from status "${batch.status}"`);
                        }
                        return sealBatchLocked(batch, 'manual');
                    });
                    for (const item of outcome.cancelTasks) {
                        void deps.cancelBatchTask(item.parentSessionId, item.taskId).catch(() => {});
                    }
                    if (outcome.shouldDispatchJudge) {
                        runBackground('seal-dispatch-judge', () => dispatchJudgeForBatch(request.batchId));
                    }
                    if (outcome.shouldDeliverSummary) {
                        runBackground('seal-deliver-summary', () => deliverFinalSummary(request.batchId));
                        runBackground('seal-cleanup-worktrees', () => cleanupBatchWorktrees(request.batchId));
                    }
                    return { success: true, batchId: request.batchId, batch: fullView(batches.get(request.batchId)!) };
                }

                // action === 'cancel'
                if (request.slotId) {
                    const targetTaskId = await serialize(() => {
                        const batch = batches.get(request.batchId)!;
                        if (batch.sealedRevision > 0 || batch.status !== 'running') {
                            throw new Error(`Cannot cancel a single reviewer once batch status is "${batch.status}"`);
                        }
                        const member = batch.members.find(m => m.slotId === request.slotId);
                        if (!member) throw new Error(`Reviewer slot "${request.slotId}" was not found in batch`);
                        if (isDelegationBatchMemberTerminal(member.status)) return null;
                        const draft = cloneBatch(batch);
                        const draftMember = draft.members.find(m => m.slotId === request.slotId)!;
                        draftMember.cancelRequested = true;
                        draftMember.updatedAt = Date.now();
                        commitBatch(draft);
                        publish(draft.parentSessionId);
                        return draftMember.taskId;
                    });
                    if (targetTaskId) {
                        await deps.cancelBatchTask(parent.id, targetTaskId);
                        await reconcileBatchTasks(batches.get(request.batchId)!);
                    }
                    return { success: true, batchId: request.batchId, batch: fullView(batches.get(request.batchId)!) };
                }

                const tasksToCancel = await serialize(() => {
                    const batch = batches.get(request.batchId)!;
                    if (isDelegationBatchFinal(batch.status)) return [];
                    const draft = cloneBatch(batch);
                    const now = Date.now();
                    draft.cancelRequested = true;
                    draft.status = 'cancelled';
                    draft.finishedAt = now;
                    draft.updatedAt = now;
                    const targets: string[] = [];
                    for (const member of draft.members) {
                        if (!isDelegationBatchMemberTerminal(member.status)) {
                            member.cancelRequested = true;
                            member.status = 'cancelled';
                            member.finishedAt = now;
                            member.updatedAt = now;
                            targets.push(member.taskId);
                        }
                    }
                    if (draft.judge && !['completed', 'failed', 'cancelled'].includes(draft.judge.status)) {
                        draft.judge.status = 'cancelled';
                        draft.judge.finishedAt = now;
                        draft.judge.updatedAt = now;
                        targets.push(draft.judge.taskId);
                    }
                    commitBatch(draft);
                    clearDeadline(draft.id);
                    clearJudgeDeadline(draft.id);
                    clearSummaryRetry(draft.id);
                    summaryRedeliveryRequested.delete(draft.id);
                    confirmedSummaryRevisions.delete(draft.id);
                    summaryConflictRevisions.delete(draft.id);
                    publish(draft.parentSessionId);
                    return targets;
                });
                for (const taskId of tasksToCancel) {
                    await deps.cancelBatchTask(parent.id, taskId).catch(() => {});
                }
                runBackground('cancel-cleanup-worktrees', () => cleanupBatchWorktrees(request.batchId));
                return { success: true, batchId: request.batchId, batch: fullView(batches.get(request.batchId)!) };
            } catch (error) {
                return {
                    success: false,
                    error: (error instanceof Error ? error.message : 'Delegation batch failed').slice(0, 4_000),
                };
            }
        },
        dispose(): void {
            disposed = true;
            for (const timer of deadlineTimers.values()) clearTimeout(timer);
            deadlineTimers.clear();
            for (const timer of judgeDeadlineTimers.values()) clearTimeout(timer);
            judgeDeadlineTimers.clear();
            for (const timer of reconcileRetryTimers.values()) clearTimeout(timer);
            reconcileRetryTimers.clear();
            for (const timer of summaryRetryTimers.values()) clearTimeout(timer);
            summaryRetryTimers.clear();
            summaryRetryAttempts.clear();
            summaryRedeliveryRequested.clear();
            confirmedSummaryRevisions.clear();
            summaryConflictRevisions.clear();
        },
    };
}

export type DelegationBatchService = Awaited<ReturnType<typeof createDelegationBatchService>>;
