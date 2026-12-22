import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
    DelegatedTask,
    DelegatedTaskStatus,
    DelegationBatchSummary,
    DelegationRole,
} from '@slopus/happy-wire';
import { createDelegationBatchService, type DelegationBatchDependencies } from './batchService';
import type { DelegationParent, DelegationTaskEventInfo } from './service';

const tempDirs: string[] = [];
const disposers: Array<() => void> = [];

afterEach(() => {
    vi.useRealTimers();
    while (disposers.length) disposers.pop()!();
    while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function createHarness() {
    const dir = mkdtempSync(join(tmpdir(), 'paws-batch-svc-'));
    const workdir = join(dir, 'workspace');
    tempDirs.push(dir);
    writeFileSync(join(dir, 'marker'), 'ok');
    const storageDir = join(dir, 'delegation');
    const parent: DelegationParent = {
        id: 'parent-1',
        agent: 'antigravity',
        directory: dir,
        permissionMode: 'default',
        delegationRoutes: true,
    };
    const roles = new Map<string, DelegationRole>([
        ['role-codex', {
            id: 'role-codex',
            name: 'Codex Reviewer',
            description: 'Read-only backend review',
            agent: 'codex',
            model: 'gpt-6.3-astra',
            autoDelegate: false,
            createdAt: 1,
            updatedAt: 1,
        }],
    ]);

    const taskRecords = new Map<string, {
        task: DelegatedTask;
        batchId: string;
        batchSlotId: string;
        batchRole: 'reviewer' | 'judge';
        prompt: string;
    }>();
    let seq = 0;
    const cancelledTaskIds: string[] = [];
    const publishedSnapshots: DelegationBatchSummary[][] = [];
    const deliveredSummaries: Array<{ batchId: string; sealedRevision: number; subject: string; body: string }> = [];
    const startedJudgeInputs: Array<{ prompt: string; requestId: string }> = [];
    const startedReviewerInputs: Array<{ slotId: string; prompt: string; agent: string }> = [];

    const deps: DelegationBatchDependencies = {
        resolveParent: vi.fn(async (id, opts) => ({
            ...parent,
            id,
            ...(opts?.inspection ? { inspectionOnly: true } : {}),
        })),
        getRole: roleId => roles.get(roleId),
        startBatchTask: vi.fn(async input => {
            const taskId = `task-${++seq}`;
            const now = Date.now();
            const role = input.roleId ? roles.get(input.roleId)! : undefined;
            const agent = role?.agent ?? input.route!.agent;
            const model = role?.model ?? input.route?.model;
            const task: DelegatedTask = {
                id: taskId,
                parentSessionId: input.parent.id,
                childSessionId: `child-${seq}`,
                title: input.title,
                roleId: role?.id,
                roleName: role?.name ?? input.title,
                agent,
                model,
                version: 1,
                status: 'running',
                startedAt: now,
                updatedAt: now,
                resultAvailable: false,
                prompt: input.prompt,
                history: [{
                    version: 1,
                    requestId: input.requestId,
                    intent: 'explicit',
                    prompt: input.prompt,
                    status: 'running',
                    startedAt: now,
                    updatedAt: now,
                }],
            };
            taskRecords.set(taskId, {
                task,
                batchId: input.batchId,
                batchSlotId: input.batchSlotId,
                batchRole: input.batchRole,
                prompt: input.prompt,
            });
            if (input.batchRole === 'judge') {
                startedJudgeInputs.push({ prompt: input.prompt, requestId: input.requestId });
            } else {
                startedReviewerInputs.push({ slotId: input.batchSlotId, prompt: input.prompt, agent });
            }
            return { task, version: 1 };
        }),
        findTaskByRequestId: vi.fn((parentId, requestId, expectedBatch) => {
            for (const rec of taskRecords.values()) {
                if (rec.task.parentSessionId === parentId && rec.task.history.some(h => h.requestId === requestId)) {
                    if (
                        expectedBatch
                        && (rec.batchId !== expectedBatch.batchId
                            || rec.batchSlotId !== expectedBatch.batchSlotId
                            || rec.batchRole !== expectedBatch.batchRole)
                    ) {
                        continue;
                    }
                    return { task: structuredClone(rec.task), version: rec.task.version };
                }
            }
            return undefined;
        }),
        isTaskWorkspaceSafeToReclaim: vi.fn(async () => true),
        readBatchTask: vi.fn(async (_parentId, taskId) => {
            const rec = taskRecords.get(taskId);
            if (!rec) throw new Error(`Unknown task ${taskId}`);
            return structuredClone(rec.task);
        }),
        cancelBatchTask: vi.fn(async (_parentId, taskId) => {
            cancelledTaskIds.push(taskId);
            const rec = taskRecords.get(taskId)!;
            if (!['completed', 'failed', 'cancelled'].includes(rec.task.status)) {
                rec.task.status = 'cancelled';
                rec.task.finishedAt = Date.now();
                rec.task.updatedAt = Date.now();
            }
            return structuredClone(rec.task);
        }),
        isChildProcessAlive: vi.fn(async () => false),
        publishBatches: vi.fn(async (_parentId, batches) => {
            publishedSnapshots.push(structuredClone(batches));
        }),
        deliverBatchSummary: vi.fn(async input => {
            deliveredSummaries.push({
                batchId: input.batchId,
                sealedRevision: input.sealedRevision,
                subject: input.subject,
                body: input.body,
            });
            return { delivered: true };
        }),
    };

    const emitTask = (
        service: Awaited<ReturnType<typeof createDelegationBatchService>>,
        taskId: string,
        status: DelegatedTaskStatus,
        resultText?: string,
        error?: string,
    ) => {
        const rec = taskRecords.get(taskId)!;
        const now = Date.now();
        rec.task.status = status;
        rec.task.updatedAt = now;
        if (['completed', 'failed', 'cancelled'].includes(status)) rec.task.finishedAt = now;
        if (resultText !== undefined) {
            rec.task.result = { text: resultText, truncated: false, turnId: `turn-${taskId}` };
            rec.task.resultAvailable = true;
        }
        if (error) rec.task.error = error;
        const event: DelegationTaskEventInfo = {
            task: structuredClone(rec.task),
            version: 1,
            status,
            childSessionId: rec.task.childSessionId,
            resultText,
            error,
            batchId: rec.batchId,
            batchSlotId: rec.batchSlotId,
            batchRole: rec.batchRole,
            suppressParentMail: true,
        };
        service.onTaskEvent(event);
    };

    return {
        dir,
        workdir,
        storageDir,
        deps,
        taskRecords,
        cancelledTaskIds,
        publishedSnapshots,
        deliveredSummaries,
        startedJudgeInputs,
        startedReviewerInputs,
        emitTask,
    };
}

describe('DelegationBatchService anti-anchoring convergence', () => {
    it('runs 3-way blind review, suppresses early wakeups, seals once, dispatches one anonymized judge, and delivers one parent mail', async () => {
        const h = createHarness();
        const service = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => service.dispose());

        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-1',
            intent: 'explicit',
            title: 'Blind architecture review',
            mode: 'blind-review',
            artifact: { kind: 'document', subject: 'Should we use atomic seal?', rubric: 'Cite evidence' },
            reviewers: [
                { roleId: 'role-codex', label: 'Backend angle' },
                { route: { agent: 'antigravity', model: 'gemini-4-neon' }, label: 'Systems angle' },
                { route: { agent: 'antigravity', model: 'claude-opus-4-6' } },
            ],
        });
        expect(started.success).toBe(true);
        const batchId = started.batchId!;
        expect(started.batch!.status).toBe('running');
        expect(started.batch!.members.map(m => m.slotId)).toEqual(['reviewer-A', 'reviewer-B', 'reviewer-C']);
        expect(h.deliveredSummaries).toHaveLength(0);

        const [mA, mB, mC] = started.batch!.members;

        // First two completions MUST NOT seal or wake parent!
        h.emitTask(service, mA.taskId, 'completed', 'Finding A: P1 lock race at spec:1');
        await vi.waitFor(() => expect(h.publishedSnapshots.at(-1)?.[0]?.members[0].status).toBe('completed'));
        expect(h.startedJudgeInputs).toHaveLength(0);
        expect(h.deliveredSummaries).toHaveLength(0);

        h.emitTask(service, mB.taskId, 'completed', 'Finding B: P1 deadline timer leak at spec:2');
        await vi.waitFor(() => expect(h.publishedSnapshots.at(-1)?.[0]?.members[1].status).toBe('completed'));
        expect(h.startedJudgeInputs).toHaveLength(0);
        expect(h.deliveredSummaries).toHaveLength(0);

        // Third completion seals ONCE and dispatches ONE anonymized judge.
        h.emitTask(service, mC.taskId, 'completed', 'Finding C: P2 missing quorum check');
        await vi.waitFor(() => expect(h.startedJudgeInputs).toHaveLength(1));

        // Judge prompt MUST anonymize reviewers and hide model names!
        const judgePrompt = h.startedJudgeInputs[0].prompt;
        expect(judgePrompt).toContain('Reviewer A');
        expect(judgePrompt).toContain('Reviewer B');
        expect(judgePrompt).toContain('Reviewer C');
        expect(judgePrompt).not.toContain('gpt-6.3-astra');
        expect(judgePrompt).not.toContain('gemini-4-neon');
        expect(judgePrompt).not.toContain('claude-opus-4-6');
        expect(h.deliveredSummaries).toHaveLength(0);

        // Complete judge -> batch completes and delivers EXACTLY ONE parent summary mail!
        const readJudging = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(readJudging.batch?.status).toBe('judging');
        const judgeTaskId = readJudging.batch!.judge!.taskId;

        h.emitTask(service, judgeTaskId, 'completed', 'Judge Synthesis: Consensus on P1 lock race + deadline.');
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1));

        const finalRead = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(finalRead.batch?.status).toBe('completed');
        expect(finalRead.batch?.sealedRevision).toBe(1);
        expect(finalRead.batch?.sealedMemberSlots).toEqual(['reviewer-A', 'reviewer-B', 'reviewer-C']);
        expect(finalRead.batch?.judge?.result?.text).toContain('Judge Synthesis');
        expect(h.deliveredSummaries[0].body).toContain('Judge Synthesis');
    });

    it('keeps waiting-for-input open until deadline, actively cancels timed-out slot, and isolates late results after seal', async () => {
        vi.useFakeTimers();
        const h = createHarness();
        const service = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => service.dispose());

        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-deadline',
            intent: 'explicit',
            title: 'Deadline & late arrival test',
            artifact: { kind: 'document', subject: 'Spec under review' },
            reviewers: [
                { route: { agent: 'codex' } },
                { route: { agent: 'antigravity' } },
                { route: { agent: 'codex' } },
            ],
            minCompleted: 2,
            deadlineMs: 30_000,
        });
        const batchId = started.batchId!;
        const [mA, mB, mC] = started.batch!.members;

        h.emitTask(service, mA.taskId, 'completed', 'Review A evidence');
        h.emitTask(service, mB.taskId, 'completed', 'Review B evidence');
        h.emitTask(service, mC.taskId, 'waiting-for-input');

        // waiting-for-input is NOT terminal — batch must remain running until deadline or manual seal.
        await vi.advanceTimersByTimeAsync(1_000);
        const mid = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(mid.batch?.status).toBe('running');
        expect(mid.batch?.members[2].status).toBe('waiting-for-input');
        expect(h.startedJudgeInputs).toHaveLength(0);

        // Advance past 30s deadline -> C is cancelled + timed-out, A & B sealed, judge dispatched once!
        await vi.advanceTimersByTimeAsync(30_000);
        await vi.waitFor(() => expect(h.startedJudgeInputs).toHaveLength(1));
        expect(h.cancelledTaskIds).toContain(mC.taskId);
        expect(h.startedJudgeInputs[0].prompt).toContain('2 of 3 blind reviewers completed before seal');
        expect(h.startedJudgeInputs[0].prompt).toContain('Reviewer C: excluded (timed-out');

        // Late arrival from C after seal MUST NOT modify sealed set or dispatch a second judge!
        h.emitTask(service, mC.taskId, 'completed', 'Late review C after seal');
        await vi.advanceTimersByTimeAsync(50);

        const afterLate = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(afterLate.batch?.sealedMemberSlots).toEqual(['reviewer-A', 'reviewer-B']);
        expect(afterLate.batch?.lateArrivalSlots).toEqual(['reviewer-C']);
        expect(afterLate.batch?.members[2].includedInSeal).toBe(false);
        expect(afterLate.batch?.members[2].arrivedAfterSeal).toBe(true);
        expect(afterLate.batch?.members[2].lateResult?.text).toBe('Late review C after seal');
        expect(h.startedJudgeInputs).toHaveLength(1);
    });

    it('supports manual early seal with judge="none", single-slot cancel, full-batch cancel, quorum failure, and idempotency', async () => {
        const h = createHarness();
        const service = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => service.dispose());

        // 1. Manual early seal with judge: 'none'
        const noJudge = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-no-judge',
            intent: 'explicit',
            title: 'Manual seal no judge',
            artifact: { kind: 'document', subject: 'Doc' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }, { route: { agent: 'codex' } }],
            judge: 'none',
            minCompleted: 2,
        });
        // Replay with same requestId + inputHash is idempotent!
        const replay = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-no-judge',
            intent: 'explicit',
            title: 'Manual seal no judge',
            artifact: { kind: 'document', subject: 'Doc' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }, { route: { agent: 'codex' } }],
            judge: 'none',
            minCompleted: 2,
        });
        expect(replay.batchId).toBe(noJudge.batchId);
        // Reusing same requestId with different payload fails loudly.
        const mismatch = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-no-judge',
            intent: 'explicit',
            title: 'Different title',
            artifact: { kind: 'document', subject: 'Doc' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        });
        expect(mismatch.success).toBe(false);

        h.emitTask(service, noJudge.batch!.members[0].taskId, 'completed', 'Draft A');
        h.emitTask(service, noJudge.batch!.members[1].taskId, 'completed', 'Draft B');
        const sealed = await service.handle({ action: 'seal', parentSessionId: 'parent-1', batchId: noJudge.batchId! });
        expect(sealed.batch?.status).toBe('sealed-no-judge');
        expect(h.startedJudgeInputs).toHaveLength(0);
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1));

        // 2. Cancel ONE slot without killing the batch -> remaining 2 still satisfy minCompleted=2!
        const partial = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-slot-cancel',
            intent: 'explicit',
            title: 'Single slot cancel',
            artifact: { kind: 'document', subject: 'Doc 2' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }, { route: { agent: 'codex' } }],
            judge: 'none',
            minCompleted: 2,
        });
        const cancelOne = await service.handle({
            action: 'cancel',
            parentSessionId: 'parent-1',
            batchId: partial.batchId!,
            slotId: 'reviewer-B',
        });
        expect(cancelOne.batch?.status).toBe('running');
        expect(cancelOne.batch?.members[1].status).toBe('cancelled');
        h.emitTask(service, partial.batch!.members[0].taskId, 'completed', 'A ok');
        h.emitTask(service, partial.batch!.members[2].taskId, 'completed', 'C ok');
        await vi.waitFor(async () => {
            const r = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId: partial.batchId! });
            expect(r.batch?.status).toBe('sealed-no-judge');
            expect(r.batch?.sealedMemberSlots).toEqual(['reviewer-A', 'reviewer-C']);
        });

        // 3. Quorum failure when too many reviewers fail -> never dispatches judge!
        const failQuorum = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-quorum-fail',
            intent: 'explicit',
            title: 'Quorum fail',
            artifact: { kind: 'document', subject: 'Doc 3' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            minCompleted: 2,
        });
        h.emitTask(service, failQuorum.batch!.members[0].taskId, 'completed', 'Only one ok');
        h.emitTask(service, failQuorum.batch!.members[1].taskId, 'failed', undefined, 'Worker crashed');
        await vi.waitFor(async () => {
            const r = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId: failQuorum.batchId! });
            expect(r.batch?.status).toBe('failed');
            expect(r.batch?.error).toContain('minCompleted=2');
        });
        expect(h.startedJudgeInputs).toHaveLength(0);

        // 4. Full batch cancel cascades to all active members.
        const fullCancel = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-full-cancel',
            intent: 'explicit',
            title: 'Cancel all',
            artifact: { kind: 'document', subject: 'Doc 4' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        });
        const cancelled = await service.handle({ action: 'cancel', parentSessionId: 'parent-1', batchId: fullCancel.batchId! });
        expect(cancelled.batch?.status).toBe('cancelled');
        expect(h.cancelledTaskIds).toContain(fullCancel.batch!.members[0].taskId);
        expect(h.cancelledTaskIds).toContain(fullCancel.batch!.members[1].taskId);
    });

    it('recovers persisted judging batch on restart and delivers summary once without duplicate judge', async () => {
        const h = createHarness();
        const service1 = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        const started = await service1.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-restart',
            intent: 'explicit',
            title: 'Restart resilience',
            artifact: { kind: 'document', subject: 'Doc restart' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        });
        const [mA, mB] = started.batch!.members;
        h.emitTask(service1, mA.taskId, 'completed', 'A done');
        h.emitTask(service1, mB.taskId, 'completed', 'B done');
        await vi.waitFor(() => expect(h.startedJudgeInputs).toHaveLength(1));
        const judging = await service1.handle({ action: 'read', parentSessionId: 'parent-1', batchId: started.batchId! });
        const judgeTaskId = judging.batch!.judge!.taskId;
        service1.dispose();

        // Judge finishes while daemon was restarting!
        const rec = h.taskRecords.get(judgeTaskId)!;
        rec.task.status = 'completed';
        rec.task.finishedAt = Date.now();
        rec.task.result = { text: 'Recovered judge verdict', truncated: false };
        rec.task.resultAvailable = true;

        const service2 = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => service2.dispose());

        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1));
        expect(h.startedJudgeInputs).toHaveLength(1);
        const recovered = await service2.handle({ action: 'read', parentSessionId: 'parent-1', batchId: started.batchId! });
        expect(recovered.batch?.status).toBe('completed');
        expect(recovered.batch?.judge?.result?.text).toBe('Recovered judge verdict');
    });

    it('P1-11: redacts member results before seal and exposes them only after seal', async () => {
        const h = createHarness();
        const service = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => service.dispose());

        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-privacy',
            intent: 'explicit',
            title: 'Privacy check',
            artifact: { kind: 'document', subject: 'Secret design' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        const [mA, mB] = started.batch!.members;
        h.emitTask(service, mA.taskId, 'completed', 'Sensitive early finding A');
        await vi.waitFor(() => expect(h.publishedSnapshots.at(-1)?.[0]?.members[0].status).toBe('completed'));

        // Before seal, read MUST hide member A's draft result and canReadBatchTaskResult MUST return false!
        expect(service.canReadBatchTaskResult(started.batchId!, mA.taskId)).toBe(false);
        const preSeal = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId: started.batchId! });
        expect(preSeal.batch?.status).toBe('running');
        expect(preSeal.batch?.members[0].status).toBe('completed');
        expect(preSeal.batch?.members[0].result).toBeUndefined();
        expect(preSeal.batch?.members[0].resultSha256).toBeUndefined();

        // Once B finishes and batch seals, both results become readable!
        h.emitTask(service, mB.taskId, 'completed', 'Finding B');
        await vi.waitFor(() => expect(service.canReadBatchTaskResult(started.batchId!, mA.taskId)).toBe(true));
        const postSeal = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId: started.batchId! });
        expect(postSeal.batch?.members[0].result?.text).toBe('Sensitive early finding A');
    });

    it('P1-7: deduplicates concurrent duplicate requestId starts without double-dispatching reviewers and cleans crash provisionings on restart', async () => {
        const h = createHarness();
        const origStart = h.deps.startBatchTask;
        let releaseFirst!: () => void;
        const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
        let firstHit = false;
        h.deps.startBatchTask = vi.fn(async input => {
            if (!firstHit) {
                firstHit = true;
                await gate;
            }
            return origStart(input);
        });

        const service = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => service.dispose());

        const payload = {
            action: 'start' as const,
            parentSessionId: 'parent-1',
            requestId: 'batch-concurrent',
            intent: 'explicit' as const,
            title: 'Concurrent dedupe',
            artifact: { kind: 'document' as const, subject: 'Same payload' },
            reviewers: [{ route: { agent: 'codex' as const } }, { route: { agent: 'antigravity' as const } }],
            judge: 'none' as const,
        };
        const p1 = service.handle(payload);
        const p2 = service.handle(payload);
        const pMismatch = service.handle({ ...payload, title: 'Different title' });
        await vi.waitFor(() => expect(firstHit).toBe(true));
        releaseFirst();

        const [r1, r2, rMismatch] = await Promise.all([p1, p2, pMismatch]);
        expect(r1.success).toBe(true);
        expect(r2.success).toBe(true);
        expect(r2.batchId).toBe(r1.batchId);
        expect(rMismatch.success).toBe(false);
        expect(h.startedReviewerInputs).toHaveLength(2);
    });

    it('P1-9: on restart after deadlineAt, admits pre-deadline completions and isolates post-deadline completions as late arrivals', async () => {
        const h = createHarness();
        const service1 = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        const started = await service1.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-restart-deadline',
            intent: 'explicit',
            title: 'Restart deadline enforcement',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            minCompleted: 1,
            judge: 'none',
            deadlineMs: 60_000,
        });
        const batchId = started.batchId!;
        const [mA, mB] = started.batch!.members;
        service1.dispose();

        // Simulate daemon being down across deadlineAt: A finished BEFORE deadlineAt, B finished AFTER deadlineAt.
        const batchFile = join(h.storageDir, 'batches', `batch-${batchId}.json`);
        const persisted = JSON.parse(readFileSync(batchFile, 'utf8'));
        const pastDeadline = Date.now() - 5_000;
        persisted.deadlineAt = pastDeadline;
        writeFileSync(batchFile, JSON.stringify(persisted, null, 2));

        const recA = h.taskRecords.get(mA.taskId)!;
        recA.task.status = 'completed';
        recA.task.finishedAt = pastDeadline - 1_000;
        recA.task.updatedAt = pastDeadline - 1_000;
        recA.task.result = { text: 'On-time A', truncated: false };
        recA.task.resultAvailable = true;

        const recB = h.taskRecords.get(mB.taskId)!;
        recB.task.status = 'completed';
        recB.task.finishedAt = pastDeadline + 2_000;
        recB.task.updatedAt = pastDeadline + 2_000;
        recB.task.result = { text: 'Late B after deadline', truncated: false };
        recB.task.resultAvailable = true;

        const service2 = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => service2.dispose());

        const recovered = await service2.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(recovered.batch?.status).toBe('sealed-no-judge');
        expect(recovered.batch?.sealedMemberSlots).toEqual(['reviewer-A']);
        expect(recovered.batch?.lateArrivalSlots).toEqual(['reviewer-B']);
        expect(recovered.batch?.members[0].includedInSeal).toBe(true);
        expect(recovered.batch?.members[1].includedInSeal).toBe(false);
        expect(recovered.batch?.members[1].status).toBe('timed-out');
        expect(recovered.batch?.members[1].lateResult?.text).toBe('Late B after deadline');
    });

    it('P1-10 & P2-1: keeps sealed across transient relay disconnect, adopts existing judge task on restart, and retries summary on reconnect', async () => {
        const h = createHarness();
        let relayOnline = false;
        let allowSummaryDelivery = false;
        const origResolve = h.deps.resolveParent;
        h.deps.resolveParent = vi.fn(async (id, opts) => {
            if (!opts?.inspection && !relayOnline) {
                throw new Error('Machine relay is disconnected');
            }
            return origResolve(id, opts);
        });
        const origDeliver = h.deps.deliverBatchSummary;
        h.deps.deliverBatchSummary = vi.fn(async input => {
            if (!allowSummaryDelivery) return { delivered: false };
            return origDeliver(input);
        });

        // Start while online, then drop relay before sealing.
        relayOnline = true;
        const service1 = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps, deferStartupDispatch: true });
        const started = await service1.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-relay',
            intent: 'explicit',
            title: 'Relay reconnect resilience',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        });
        const batchId = started.batchId!;
        const [mA, mB] = started.batch!.members;

        relayOnline = false;
        h.emitTask(service1, mA.taskId, 'completed', 'A finding');
        h.emitTask(service1, mB.taskId, 'completed', 'B finding');
        await vi.waitFor(async () => {
            const r = await service1.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
            expect(r.batch?.status).toBe('sealed');
        });
        expect(h.startedJudgeInputs).toHaveLength(0);

        // Now bring relay online and notify onRelayConnected() -> judge dispatches cleanly!
        relayOnline = true;
        service1.onRelayConnected();
        await vi.waitFor(() => expect(h.startedJudgeInputs).toHaveLength(1));
        const judging = await service1.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        const judgeTaskId = judging.batch!.judge!.taskId;

        // Complete judge while summary delivery transiently returns delivered: false -> reconnect retries and succeeds!
        h.emitTask(service1, judgeTaskId, 'completed', 'Judge final synthesis');
        await vi.waitFor(async () => {
            const r = await service1.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
            expect(r.batch?.status).toBe('completed');
        });
        expect(h.deliveredSummaries).toHaveLength(0);

        allowSummaryDelivery = true;
        service1.onRelayConnected();
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1));
        expect(h.deliveredSummaries[0].body).toContain('Judge final synthesis');
        service1.dispose();

        // Simulate crash between startBatchTask(judge) and saving batch.judge: reset persisted batch to 'sealed' without judge
        // while the judge task record still exists under batch-judge.<batchId>.1 -> restart adopts WITHOUT starting a second judge!
        const batchFile = join(h.storageDir, 'batches', `batch-${batchId}.json`);
        const persisted = JSON.parse(readFileSync(batchFile, 'utf8'));
        persisted.status = 'sealed';
        delete persisted.judge;
        delete persisted.finishedAt;
        writeFileSync(batchFile, JSON.stringify(persisted, null, 2));

        const service2 = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps, deferStartupDispatch: true });
        disposers.push(() => service2.dispose());
        service2.onRelayConnected();
        await vi.waitFor(async () => {
            const r = await service2.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
            expect(r.batch?.status).toBe('completed');
            expect(r.batch?.judge?.taskId).toBe(judgeTaskId);
        });
        expect(h.startedJudgeInputs).toHaveLength(1);
    });

    it('P1-12: times out a stalled waiting-for-input judge, cancels it, preserves sealed reviewer outputs, and delivers degraded summary', async () => {
        vi.useFakeTimers();
        const h = createHarness();
        const service = await createDelegationBatchService({
            directory: h.storageDir,
            deps: h.deps,
            judgeDeadlineMs: 10_000,
        });
        disposers.push(() => service.dispose());

        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-judge-timeout',
            intent: 'explicit',
            title: 'Judge timeout recovery',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        });
        const batchId = started.batchId!;
        const [mA, mB] = started.batch!.members;
        h.emitTask(service, mA.taskId, 'completed', 'Sealed finding from A');
        h.emitTask(service, mB.taskId, 'completed', 'Sealed finding from B');
        await vi.waitFor(() => expect(h.startedJudgeInputs).toHaveLength(1));

        const judging = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        const judgeTaskId = judging.batch!.judge!.taskId;
        h.emitTask(service, judgeTaskId, 'waiting-for-input');

        // Advance past judgeDeadlineMs -> judge is cancelled, batch fails cleanly, sealed outputs preserved in parent summary!
        await vi.advanceTimersByTimeAsync(10_500);
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1));
        expect(h.cancelledTaskIds).toContain(judgeTaskId);

        const final = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(final.batch?.status).toBe('failed');
        expect(final.batch?.members[0].result?.text).toBe('Sealed finding from A');
        expect(final.batch?.members[1].result?.text).toBe('Sealed finding from B');
        expect(h.deliveredSummaries[0].body).toContain('Sealed finding from A');
        expect(h.deliveredSummaries[0].body).toContain('Sealed finding from B');
    });

    it('P1-8: does not corrupt in-memory batch state or clear deadline timer when disk persistence fails', async () => {
        const h = createHarness();
        const service = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => service.dispose());

        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-disk-fail',
            intent: 'explicit',
            title: 'Atomic persistence check',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        const batchId = started.batchId!;
        const batchesDir = join(h.storageDir, 'batches');
        chmodSync(batchesDir, 0o500);
        try {
            const failedSeal = await service.handle({ action: 'seal', parentSessionId: 'parent-1', batchId });
            expect(failedSeal.success).toBe(false);
            // In-memory state MUST remain 'running' and unsealed (never half-mutated!).
            const stillRunning = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
            expect(stillRunning.batch?.status).toBe('running');
            expect(stillRunning.batch?.sealedRevision).toBe(0);
        } finally {
            chmodSync(batchesDir, 0o700);
        }
    });

    it('P0-2: provisioning recovery never deletes a workspace whose task cancel failed or whose liveness is unsafe', async () => {
        const h = createHarness();
        const cleanupCalls: string[] = [];
        h.deps.cleanupDetachedWorktree = vi.fn(async ({ workspace }) => {
            cleanupCalls.push(workspace.directory);
            return { removed: true };
        });
        // Seed a task that was persisted BEFORE a crash updated provisioning.tasks, AND another whose cancel fails.
        const fakeBatchId = '22222222-2222-4222-8222-222222222222';
        const wsA = {
            mode: 'worktree' as const,
            sourceDirectory: h.dir,
            directory: join(h.dir, 'wt-A'),
            worktreeRoot: join(h.dir, 'wt-A'),
            gitCommonDir: join(h.dir, '.git'),
            detached: true as const,
            expectedCommit: 'a'.repeat(40),
        };
        const wsB = { ...wsA, directory: join(h.dir, 'wt-B'), worktreeRoot: join(h.dir, 'wt-B') };
        const startedA = await h.deps.startBatchTask({
            parent: { id: 'parent-1', agent: 'antigravity', directory: h.dir, permissionMode: 'default', delegationRoutes: true },
            requestId: `batch-member.${fakeBatchId}.reviewer-A`,
            title: 'Reviewer A',
            route: { agent: 'codex' },
            prompt: 'Inspect',
            batchId: fakeBatchId,
            batchSlotId: 'reviewer-A',
            batchRole: 'reviewer',
            workspace: wsA,
        });
        const startedB = await h.deps.startBatchTask({
            parent: { id: 'parent-1', agent: 'antigravity', directory: h.dir, permissionMode: 'default', delegationRoutes: true },
            requestId: `batch-member.${fakeBatchId}.reviewer-B`,
            title: 'Reviewer B',
            route: { agent: 'codex' },
            prompt: 'Inspect',
            batchId: fakeBatchId,
            batchSlotId: 'reviewer-B',
            batchRole: 'reviewer',
            workspace: wsB,
        });

        // Simulate cancel failure on A AND unsafe reclaim on B (missing from provisioning.tasks due to crash!).
        const origCancel = h.deps.cancelBatchTask;
        h.deps.cancelBatchTask = vi.fn(async (p, id) => {
            if (id === startedA.task.id) throw new Error('Cancel RPC failed');
            return origCancel(p, id);
        });
        h.deps.isTaskWorkspaceSafeToReclaim = vi.fn(async () => false);

        const serviceBoot = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        serviceBoot.dispose();
        // Write provisioning record manually where B was NOT yet recorded in provisioning.tasks!
        writeFileSync(join(h.storageDir, 'batches', `provisioning-${fakeBatchId}.json`), JSON.stringify({
            batchId: fakeBatchId,
            parentSessionId: 'parent-1',
            requestId: 'crash-req',
            inputHash: 'c'.repeat(64),
            createdAt: Date.now(),
            workspaces: [
                { slotId: 'reviewer-A', requestId: `batch-member.${fakeBatchId}.reviewer-A`, workspace: wsA },
                { slotId: 'reviewer-B', requestId: `batch-member.${fakeBatchId}.reviewer-B`, workspace: wsB },
            ],
            tasks: [
                { taskId: startedA.task.id, slotId: 'reviewer-A', requestId: `batch-member.${fakeBatchId}.reviewer-A` },
            ],
        }));

        const recovered = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => recovered.dispose());
        // NEITHER wsA (cancel failed) NOR wsB (discovered via findTaskByRequestId, unsafe to reclaim) was deleted!
        expect(cleanupCalls).toEqual([]);
        expect(h.cancelledTaskIds).toContain(startedB.task.id);
    });

    it('P1-C: rejects judge completion whose trusted finishedAt exceeded judgeDeadlineAt on restart', async () => {
        const h = createHarness();
        const service1 = await createDelegationBatchService({
            directory: h.storageDir,
            deps: h.deps,
            judgeDeadlineMs: 10_000,
        });
        const started = await service1.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-late-judge',
            intent: 'explicit',
            title: 'Late judge rejection',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        });
        const batchId = started.batchId!;
        const [mA, mB] = started.batch!.members;
        h.emitTask(service1, mA.taskId, 'completed', 'Sealed A');
        h.emitTask(service1, mB.taskId, 'completed', 'Sealed B');
        await vi.waitFor(() => expect(h.startedJudgeInputs).toHaveLength(1));
        const judging = await service1.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        const judgeTaskId = judging.batch!.judge!.taskId;
        service1.dispose();

        // Force judgeDeadlineAt into the past and mark judge completed AFTER judgeDeadlineAt!
        const batchFile = join(h.storageDir, 'batches', `batch-${batchId}.json`);
        const persisted = JSON.parse(readFileSync(batchFile, 'utf8'));
        const pastJudgeDeadline = Date.now() - 5_000;
        persisted.judge.judgeDeadlineAt = pastJudgeDeadline;
        writeFileSync(batchFile, JSON.stringify(persisted, null, 2));

        const recJudge = h.taskRecords.get(judgeTaskId)!;
        recJudge.task.status = 'completed';
        recJudge.task.finishedAt = pastJudgeDeadline + 2_000;
        recJudge.task.updatedAt = pastJudgeDeadline + 2_000;
        recJudge.task.result = { text: 'Expired judge verdict', truncated: false };
        recJudge.task.resultAvailable = true;

        const service2 = await createDelegationBatchService({
            directory: h.storageDir,
            deps: h.deps,
            judgeDeadlineMs: 10_000,
        });
        disposers.push(() => service2.dispose());

        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1));
        const after = await service2.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(after.batch?.status).toBe('failed');
        expect(after.batch?.judge?.status).toBe('failed');
        expect(after.batch?.judge?.result).toBeUndefined();
        expect(h.deliveredSummaries[0].body).toContain('Sealed A');
        expect(h.deliveredSummaries[0].body).not.toContain('Expired judge verdict');
    });

    it('P1-D & P2-A: re-arms deadline timer after transient disk write failure and reconciles in-flight updates on reconnect', async () => {
        vi.useFakeTimers();
        const h = createHarness();
        const service = await createDelegationBatchService({
            directory: h.storageDir,
            deps: h.deps,
            deadlineRetryMs: 500,
        });
        disposers.push(() => service.dispose());

        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-timer-retry',
            intent: 'explicit',
            title: 'Deadline retry after disk error',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            minCompleted: 1,
            judge: 'none',
            deadlineMs: 30_000,
        });
        const batchId = started.batchId!;
        const [mA] = started.batch!.members;
        h.emitTask(service, mA.taskId, 'completed', 'A completed in time');
        await vi.advanceTimersByTimeAsync(50);

        // Make batches dir read-only when deadline fires -> persistence fails, timer MUST re-arm!
        const batchesDir = join(h.storageDir, 'batches');
        chmodSync(batchesDir, 0o500);
        try {
            await vi.advanceTimersByTimeAsync(30_100);
            const stillRunning = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
            expect(stillRunning.batch?.status).toBe('running');
        } finally {
            chmodSync(batchesDir, 0o700);
        }

        // Advance past retry interval (500ms) -> re-armed timer seals the batch automatically!
        await vi.advanceTimersByTimeAsync(600);
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1));
        const sealed = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(sealed.batch?.status).toBe('sealed-no-judge');

        // P2-A: Start a second batch and complete tasks silently (simulating missed live events during disconnect) -> onRelayConnected reconciles!
        const b2 = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-reconnect-reconcile',
            intent: 'explicit',
            title: 'Reconnect reconcile',
            artifact: { kind: 'document', subject: 'Spec 2' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        for (const m of b2.batch!.members) {
            const rec = h.taskRecords.get(m.taskId)!;
            rec.task.status = 'completed';
            rec.task.finishedAt = Date.now();
            rec.task.updatedAt = Date.now();
            rec.task.result = { text: `Silent result ${m.slotId}`, truncated: false };
            rec.task.resultAvailable = true;
        }
        service.onRelayConnected();
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(2));
        const b2Read = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId: b2.batchId! });
        expect(b2Read.batch?.status).toBe('sealed-no-judge');
    });

    it('Round 3 P0-2, P1-3, P1-4, P2-1 & P2-3: fails closed on unreadable tasks, recovers orphan document tasks, migrates legacy provisioning, suppresses unhandledRejection on disk failure, and blocks expired judge result reads', async () => {
        const h = createHarness();
        const cleanupCalls: string[] = [];
        h.deps.cleanupDetachedWorktree = vi.fn(async ({ workspace }) => {
            cleanupCalls.push(workspace.directory);
            return { removed: true };
        });

        // Boot once to initialize storage directory.
        const boot = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        boot.dispose();

        // 1. P0-2: unreadable tasks present + provisioning workspace without indexed task -> MUST preserve workspace!
        const unreadableBatchId = '33333333-3333-4333-8333-333333333333';
        const wsProtected = {
            mode: 'worktree' as const,
            sourceDirectory: h.dir,
            directory: join(h.dir, 'wt-unreadable'),
            worktreeRoot: join(h.dir, 'wt-unreadable'),
            gitCommonDir: join(h.dir, '.git'),
            detached: true as const,
            expectedCommit: 'b'.repeat(40),
        };
        writeFileSync(join(h.storageDir, 'batches', `provisioning-${unreadableBatchId}.json`), JSON.stringify({
            batchId: unreadableBatchId,
            parentSessionId: 'parent-1',
            requestId: 'req-unreadable',
            inputHash: 'd'.repeat(64),
            createdAt: Date.now(),
            taskDispatchStarted: true,
            expectedSlots: [{ slotId: 'reviewer-A', requestId: `batch-member.${unreadableBatchId}.reviewer-A` }],
            workspaces: [{ slotId: 'reviewer-A', requestId: `batch-member.${unreadableBatchId}.reviewer-A`, workspace: wsProtected }],
            tasks: [],
        }));

        // 2. P2-1: Legacy provisioning record with bare DelegatedTaskWorkspace entry -> migrates cleanly & preserves workspace!
        const legacyProvBatchId = '44444444-4444-4444-8444-444444444444';
        const wsLegacy = { ...wsProtected, directory: join(h.dir, 'wt-legacy'), worktreeRoot: join(h.dir, 'wt-legacy') };
        writeFileSync(join(h.storageDir, 'batches', `provisioning-${legacyProvBatchId}.json`), JSON.stringify({
            batchId: legacyProvBatchId,
            parentSessionId: 'parent-1',
            requestId: 'req-legacy',
            inputHash: 'e'.repeat(64),
            createdAt: Date.now(),
            workspaces: [wsLegacy],
            tasks: [],
        }));

        // 3. P2-3: Document batch orphan task (workspaces: []) discovered via expectedSlots & cancelled on restart!
        const docOrphanBatchId = '55555555-5555-4555-8555-555555555555';
        const startedDocOrphan = await h.deps.startBatchTask({
            parent: { id: 'parent-1', agent: 'antigravity', directory: h.dir, permissionMode: 'default', delegationRoutes: true },
            requestId: `batch-member.${docOrphanBatchId}.reviewer-A`,
            title: 'Orphan Doc Reviewer A',
            route: { agent: 'codex' },
            prompt: 'Inspect doc',
            batchId: docOrphanBatchId,
            batchSlotId: 'reviewer-A',
            batchRole: 'reviewer',
        });
        writeFileSync(join(h.storageDir, 'batches', `provisioning-${docOrphanBatchId}.json`), JSON.stringify({
            batchId: docOrphanBatchId,
            parentSessionId: 'parent-1',
            requestId: 'req-doc-orphan',
            inputHash: 'f'.repeat(64),
            createdAt: Date.now(),
            taskDispatchStarted: true,
            expectedSlots: [{ slotId: 'reviewer-A', requestId: `batch-member.${docOrphanBatchId}.reviewer-A` }],
            workspaces: [],
            tasks: [],
        }));

        h.deps.hasUnreadableTasks = () => true;
        const recovered = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        disposers.push(() => recovered.dispose());

        expect(cleanupCalls).toEqual([]);
        expect(h.cancelledTaskIds).toContain(startedDocOrphan.task.id);

        // 4. P1-3: Disk write failure during onTaskEvent MUST NOT emit an unhandledRejection!
        h.deps.hasUnreadableTasks = () => false;
        const rejections: unknown[] = [];
        const onRejection = (reason: unknown) => { rejections.push(reason); };
        process.on('unhandledRejection', onRejection);
        try {
            const started = await recovered.handle({
                action: 'start',
                parentSessionId: 'parent-1',
                requestId: 'batch-r3-unhandled',
                intent: 'explicit',
                title: 'Unhandled rejection guard',
                artifact: { kind: 'document', subject: 'Spec' },
                reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
                judge: 'none',
            });
            const batchId = started.batchId!;
            const [mA] = started.batch!.members;
            const batchesDir = join(h.storageDir, 'batches');
            chmodSync(batchesDir, 0o500);
            try {
                h.emitTask(recovered, mA.taskId, 'completed', 'Result while disk read-only');
                await new Promise(resolve => setTimeout(resolve, 60));
            } finally {
                chmodSync(batchesDir, 0o700);
            }
            expect(rejections).toEqual([]);
        } finally {
            process.off('unhandledRejection', onRejection);
        }

        // 5. P1-4: Adopted expired judge result is NEVER readable via canReadBatchTaskResult or fullView!
        const startedJudgeBatch = await recovered.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-r3-expired-judge-guard',
            intent: 'explicit',
            title: 'Expired judge read guard',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
        });
        const jBatchId = startedJudgeBatch.batchId!;
        const [jmA, jmB] = startedJudgeBatch.batch!.members;
        h.emitTask(recovered, jmA.taskId, 'completed', 'Sealed reviewer A');
        h.emitTask(recovered, jmB.taskId, 'completed', 'Sealed reviewer B');
        await vi.waitFor(() => expect(h.startedJudgeInputs).toHaveLength(1));
        const jRead = await recovered.handle({ action: 'read', parentSessionId: 'parent-1', batchId: jBatchId });
        const judgeTaskId = jRead.batch!.judge!.taskId;
        const jRecord = h.taskRecords.get(judgeTaskId)!;
        // Mark judge as completed far past judgeDeadlineMs and simulate restart adoption!
        const expiredStartedAt = Date.now() - 120_000;
        jRecord.task.startedAt = expiredStartedAt;
        jRecord.task.status = 'completed';
        jRecord.task.finishedAt = expiredStartedAt + 60_000;
        jRecord.task.updatedAt = expiredStartedAt + 60_000;
        jRecord.task.result = { text: 'SECRET EXPIRED JUDGE OUTPUT', truncated: false };
        jRecord.task.resultAvailable = true;

        // Rewind persisted batch back to 'sealed' (without judge field) so restart exercises adoptJudgeRecord!
        const jFile = join(h.storageDir, 'batches', `batch-${jBatchId}.json`);
        const persistedSealed = JSON.parse(readFileSync(jFile, 'utf8'));
        persistedSealed.status = 'sealed';
        delete persistedSealed.judge;
        writeFileSync(jFile, JSON.stringify(persistedSealed, null, 2));

        const afterAdopt = await createDelegationBatchService({
            directory: h.storageDir,
            deps: h.deps,
            judgeDeadlineMs: 10_000,
        });
        disposers.push(() => afterAdopt.dispose());

        await vi.waitFor(async () => {
            const r = await afterAdopt.handle({ action: 'read', parentSessionId: 'parent-1', batchId: jBatchId });
            expect(r.batch?.status).toBe('failed');
        });
        const finalJ = await afterAdopt.handle({ action: 'read', parentSessionId: 'parent-1', batchId: jBatchId });
        expect(finalJ.batch?.judge?.result).toBeUndefined();
        expect(afterAdopt.canReadBatchTaskResult(jBatchId, judgeTaskId)).toBe(false);
        // Round 4 P1-4: An unbound/unknown taskId (e.g. a judge task before adoption) MUST fail closed!
        expect(afterAdopt.canReadBatchTaskResult(jBatchId, 'unbound-judge-task-999')).toBe(false);
        expect(afterAdopt.canReadBatchTaskResult(jBatchId, jmA.taskId)).toBe(true);
    });

    it('Round 4 P0-2 & P1-3: legacy slotted provisioning without taskDispatchStarted fails closed on unreadable tasks, and transient disk write failure retries reconciliation without prematurely timing out the batch', async () => {
        const h = createHarness();
        const cleanupCalls: string[] = [];
        h.deps.cleanupDetachedWorktree = vi.fn(async ({ workspace }) => {
            cleanupCalls.push(workspace.directory);
            return { removed: true };
        });

        const boot = await createDelegationBatchService({ directory: h.storageDir, deps: h.deps });
        boot.dispose();

        // P0-2: Legacy slotted provisioning record (OMITS taskDispatchStarted, tasks: []) + unreadable tasks -> preserve workspace!
        const legacySlottedBatchId = '66666666-6666-4666-8666-666666666666';
        const wsLegacySlot = {
            mode: 'worktree' as const,
            sourceDirectory: h.dir,
            directory: join(h.dir, 'wt-legacy-slotted'),
            worktreeRoot: join(h.dir, 'wt-legacy-slotted'),
            gitCommonDir: join(h.dir, '.git'),
            detached: true as const,
            expectedCommit: 'c'.repeat(40),
        };
        writeFileSync(join(h.storageDir, 'batches', `provisioning-${legacySlottedBatchId}.json`), JSON.stringify({
            batchId: legacySlottedBatchId,
            parentSessionId: 'parent-1',
            requestId: 'req-legacy-slotted',
            inputHash: 'a'.repeat(64),
            createdAt: Date.now(),
            workspaces: [{ slotId: 'reviewer-A', requestId: `batch-member.${legacySlottedBatchId}.reviewer-A`, workspace: wsLegacySlot }],
            tasks: [],
        }));
        h.deps.hasUnreadableTasks = () => true;

        const service = await createDelegationBatchService({
            directory: h.storageDir,
            deps: h.deps,
            deadlineRetryMs: 40,
        });
        disposers.push(() => service.dispose());
        expect(cleanupCalls).toEqual([]);

        // P1-3: Transient disk failure during onTaskEvent with a 60s batch deadline MUST NOT time out after 40ms!
        // Instead, once disk recovers, the dedicated reconciliation retry persists the member update cleanly while keeping the batch running!
        h.deps.hasUnreadableTasks = () => false;
        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-r4-no-premature-timeout',
            intent: 'explicit',
            title: 'No premature timeout on disk failure',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
            deadlineMs: 60_000,
        });
        const batchId = started.batchId!;
        const [mA] = started.batch!.members;
        const batchesDir = join(h.storageDir, 'batches');
        chmodSync(batchesDir, 0o500);
        try {
            h.emitTask(service, mA.taskId, 'completed', 'A finished while disk failed');
            await new Promise(resolve => setTimeout(resolve, 25));
        } finally {
            chmodSync(batchesDir, 0o700);
        }
        // Wait well past deadlineRetryMs (40ms) so the retry timer fires!
        await new Promise(resolve => setTimeout(resolve, 120));
        const afterRetry = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(afterRetry.batch?.status).toBe('running');
        expect(afterRetry.batch?.sealedRevision).toBe(0);
        expect(afterRetry.batch?.members[0].status).toBe('completed');
        expect(afterRetry.batch?.members[1].status).toBe('running');
    });

    it('Round 5 P1-3: deadline seal reconciles on-time completions whose live persistence failed right before deadlineAt', async () => {
        vi.useFakeTimers();
        const h = createHarness();
        const service = await createDelegationBatchService({
            directory: h.storageDir,
            deps: h.deps,
            deadlineRetryMs: 5_000,
        });
        disposers.push(() => service.dispose());

        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-r5-deadline-reconcile',
            intent: 'explicit',
            title: 'Deadline reconciles on-time completion after disk glitch',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            minCompleted: 1,
            judge: 'none',
            deadlineMs: 30_000,
        });
        expect(started.success).toBe(true);
        const batchId = started.batchId!;
        const [mA] = started.batch!.members;

        // 1s before deadline, disk fails while Reviewer A completes on time -> 5s retry timer is armed.
        await vi.advanceTimersByTimeAsync(29_000);
        const batchesDir = join(h.storageDir, 'batches');
        chmodSync(batchesDir, 0o500);
        try {
            h.emitTask(service, mA.taskId, 'completed', 'Completed 1s before deadline');
            await vi.advanceTimersByTimeAsync(200);
        } finally {
            chmodSync(batchesDir, 0o700);
        }

        // Advance to deadlineAt (BEFORE the 5s retry fires!) -> deadline handler MUST reconcile Reviewer A's on-time completion!
        await vi.advanceTimersByTimeAsync(900);
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1));
        const sealed = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId });
        expect(sealed.batch?.status).toBe('sealed-no-judge');
        expect(sealed.batch?.members[0].status).toBe('completed');
        expect(sealed.batch?.members[0].includedInSeal).toBe(true);
        expect(sealed.batch?.members[0].result?.text).toBe('Completed 1s before deadline');
        expect(sealed.batch?.members[1].status).toBe('timed-out');

        // Also verify sibling B's live event right after deadlineAt NEVER preempts sealing before reconciling A!
        const started2 = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-r6-sibling-event-race',
            intent: 'explicit',
            title: 'Late sibling event reconciles on-time peer',
            artifact: { kind: 'document', subject: 'Spec 2' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            minCompleted: 1,
            judge: 'none',
            deadlineMs: 30_000,
        });
        expect(started2.success).toBe(true);
        const batch2Id = started2.batchId!;
        const [m2A, m2B] = started2.batch!.members;
        await vi.advanceTimersByTimeAsync(29_000);
        chmodSync(batchesDir, 0o500);
        try {
            h.emitTask(service, m2A.taskId, 'completed', 'Peer A completed before deadline');
            await vi.advanceTimersByTimeAsync(200);
        } finally {
            chmodSync(batchesDir, 0o700);
        }
        // Jump past deadlineAt without waiting for timer callback, and fire sibling B's event FIRST!
        vi.setSystemTime(Date.now() + 900);
        h.emitTask(service, m2B.taskId, 'running');
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(2));
        const sealed2 = await service.handle({ action: 'read', parentSessionId: 'parent-1', batchId: batch2Id });
        expect(sealed2.batch?.status).toBe('sealed-no-judge');
        expect(sealed2.batch?.members[0].status).toBe('completed');
        expect(sealed2.batch?.members[0].includedInSeal).toBe(true);
        expect(sealed2.batch?.members[0].result?.text).toBe('Peer A completed before deadline');
    });

    it('automatically retries transient batch summary delivery failures with bounded backoff and skips non-retryable terminal errors', async () => {
        const h = createHarness();
        let attempts = 0;
        const origDeliver = h.deps.deliverBatchSummary;
        h.deps.deliverBatchSummary = vi.fn(async input => {
            attempts += 1;
            if (attempts === 1) {
                return { delivered: false, reason: 'delivery_failed', error: 'Session mail write was not acknowledged (HTTP 409: conversation-write-fence-stale)' };
            }
            if (attempts === 2) {
                throw new Error('Transient relay timeout');
            }
            return origDeliver(input);
        });

        const service = await createDelegationBatchService({
            directory: h.storageDir,
            deps: h.deps,
            summaryRetryDelaysMs: [25, 40, 80],
        });
        disposers.push(() => service.dispose());

        const started = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-summary-retry',
            intent: 'explicit',
            title: 'Summary backoff retry',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        const [mA, mB] = started.batch!.members;
        h.emitTask(service, mA.taskId, 'completed', 'A ok');
        h.emitTask(service, mB.taskId, 'completed', 'B ok');

        // Without onRelayConnected(), automatic bounded retry recovers after two transient failures
        await vi.waitFor(() => expect(h.deliveredSummaries).toHaveLength(1), { timeout: 3_000 });
        expect(attempts).toBe(3);

        // Non-retryable target_archived stops immediately after 1 attempt
        let archivedAttempts = 0;
        h.deps.deliverBatchSummary = vi.fn(async () => {
            archivedAttempts += 1;
            return { delivered: false, reason: 'target_archived', error: 'Parent session is archived' };
        });
        const startedArchived = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-summary-archived',
            intent: 'explicit',
            title: 'Archived parent no retry',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        h.emitTask(service, startedArchived.batch!.members[0].taskId, 'completed', 'A');
        h.emitTask(service, startedArchived.batch!.members[1].taskId, 'completed', 'B');
        await vi.waitFor(() => expect(archivedAttempts).toBe(1));
        await new Promise(resolve => setTimeout(resolve, 120));
        expect(archivedAttempts).toBe(1);

        // Non-retryable message-local-id-conflict (both return and catch) stops immediately AND stays suppressed on reconnect
        const conflictAttemptsByBatch = new Map<string, number>();
        h.deps.deliverBatchSummary = vi.fn(async input => {
            conflictAttemptsByBatch.set(input.batchId, (conflictAttemptsByBatch.get(input.batchId) ?? 0) + 1);
            throw new Error('Session mail write was not acknowledged (HTTP 409: message-local-id-conflict)');
        });
        const startedConflict = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-summary-conflict',
            intent: 'explicit',
            title: 'LocalId conflict no retry',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        h.emitTask(service, startedConflict.batch!.members[0].taskId, 'completed', 'A');
        h.emitTask(service, startedConflict.batch!.members[1].taskId, 'completed', 'B');
        await vi.waitFor(() => expect(conflictAttemptsByBatch.get(startedConflict.batchId!)).toBe(1));
        await new Promise(resolve => setTimeout(resolve, 120));
        service.onRelayConnected();
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(conflictAttemptsByBatch.get(startedConflict.batchId!)).toBe(1);

        // Guard abort ("Session mail conversation changed") never retries to a replacement context
        let changedAttempts = 0;
        h.deps.deliverBatchSummary = vi.fn(async () => {
            changedAttempts += 1;
            return { delivered: false, reason: 'delivery_failed', error: 'Session mail conversation changed' };
        });
        const startedChanged = await service.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-summary-changed',
            intent: 'explicit',
            title: 'Conversation changed no retry',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        h.emitTask(service, startedChanged.batch!.members[0].taskId, 'completed', 'A');
        h.emitTask(service, startedChanged.batch!.members[1].taskId, 'completed', 'B');
        await vi.waitFor(() => expect(changedAttempts).toBe(1));
        await new Promise(resolve => setTimeout(resolve, 120));
        expect(changedAttempts).toBe(1);
    });

    it('handles retry exhaustion + reconnect reset, in-flight onRelayConnected redelivery, post-delivery disk failure without duplicate mail, and dispose timer cleanup', async () => {
        // 1. Exhaust retry budget (1 + 2 retries = 3 attempts), then onRelayConnected() resets budget and succeeds
        const h1 = createHarness();
        let exhaustionAttempts = 0;
        let allowExhausted = false;
        const origDeliver1 = h1.deps.deliverBatchSummary;
        h1.deps.deliverBatchSummary = vi.fn(async input => {
            exhaustionAttempts += 1;
            if (!allowExhausted) return { delivered: false, reason: 'target_unavailable', error: 'Snapshot unavailable' };
            return origDeliver1(input);
        });
        const s1 = await createDelegationBatchService({
            directory: h1.storageDir,
            deps: h1.deps,
            summaryRetryDelaysMs: [20, 20],
        });
        disposers.push(() => s1.dispose());
        const b1 = await s1.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-exhaust-reset',
            intent: 'explicit',
            title: 'Exhaust then reconnect',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        h1.emitTask(s1, b1.batch!.members[0].taskId, 'completed', 'A');
        h1.emitTask(s1, b1.batch!.members[1].taskId, 'completed', 'B');
        await vi.waitFor(() => expect(exhaustionAttempts).toBe(3), { timeout: 2_000 });
        await new Promise(resolve => setTimeout(resolve, 80));
        expect(exhaustionAttempts).toBe(3);

        allowExhausted = true;
        s1.onRelayConnected();
        await vi.waitFor(() => expect(h1.deliveredSummaries).toHaveLength(1), { timeout: 2_000 });
        expect(exhaustionAttempts).toBe(4);

        // 2. onRelayConnected() firing while a stale pre-reconnect delivery is still in-flight triggers an immediate fresh retry
        const h2 = createHarness();
        let resolveStale!: (value: { delivered: boolean; reason: string }) => void;
        let inFlightCalls = 0;
        const origDeliver2 = h2.deps.deliverBatchSummary;
        h2.deps.deliverBatchSummary = vi.fn(async input => {
            inFlightCalls += 1;
            if (inFlightCalls === 1) {
                return await new Promise<{ delivered: boolean; reason: string }>(resolve => {
                    resolveStale = resolve;
                });
            }
            return origDeliver2(input);
        });
        const s2 = await createDelegationBatchService({
            directory: h2.storageDir,
            deps: h2.deps,
            summaryRetryDelaysMs: [5_000],
        });
        disposers.push(() => s2.dispose());
        const b2 = await s2.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-inflight-reconnect',
            intent: 'explicit',
            title: 'In-flight reconnect',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        h2.emitTask(s2, b2.batch!.members[0].taskId, 'completed', 'A');
        h2.emitTask(s2, b2.batch!.members[1].taskId, 'completed', 'B');
        await vi.waitFor(() => expect(inFlightCalls).toBe(1));
        // Relay reconnects while the first call is still blocked; then the stale call resolves with target_archived
        s2.onRelayConnected();
        resolveStale({ delivered: false, reason: 'target_archived' });
        await vi.waitFor(() => expect(h2.deliveredSummaries).toHaveLength(1), { timeout: 2_000 });
        expect(inFlightCalls).toBe(2);

        // 3. Transient disk failure persisting summaryDeliveredRevision after delivered: true NEVER re-sends mail
        const h3 = createHarness();
        let deliveryCalls3 = 0;
        const origDeliver3 = h3.deps.deliverBatchSummary;
        const batchesDir3 = join(h3.storageDir, 'batches');
        h3.deps.deliverBatchSummary = vi.fn(async input => {
            deliveryCalls3 += 1;
            const res = await origDeliver3(input);
            // Make directory read-only right after delivery succeeds so commitBatch(draft) fails once
            chmodSync(batchesDir3, 0o500);
            setTimeout(() => { try { chmodSync(batchesDir3, 0o700); } catch {} }, 40);
            return res;
        });
        const s3 = await createDelegationBatchService({
            directory: h3.storageDir,
            deps: h3.deps,
            summaryRetryDelaysMs: [80, 120],
        });
        disposers.push(() => {
            try { chmodSync(batchesDir3, 0o700); } catch {}
            s3.dispose();
        });
        const b3 = await s3.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-commit-retry-no-dup',
            intent: 'explicit',
            title: 'Commit retry without duplicate send',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        h3.emitTask(s3, b3.batch!.members[0].taskId, 'completed', 'A');
        h3.emitTask(s3, b3.batch!.members[1].taskId, 'completed', 'B');
        await vi.waitFor(() => {
            const persisted = JSON.parse(readFileSync(join(batchesDir3, `batch-${b3.batchId!}.json`), 'utf8'));
            expect(persisted.summaryDeliveredRevision).toBe(1);
        }, { timeout: 2_000 });
        expect(deliveryCalls3).toBe(1);
        expect(h3.deliveredSummaries).toHaveLength(1);

        // 4. dispose() cancels any armed summary retry timer
        const h4 = createHarness();
        let disposeCalls = 0;
        h4.deps.deliverBatchSummary = vi.fn(async () => {
            disposeCalls += 1;
            return { delivered: false, reason: 'delivery_failed' };
        });
        const s4 = await createDelegationBatchService({
            directory: h4.storageDir,
            deps: h4.deps,
            summaryRetryDelaysMs: [60, 60],
        });
        const b4 = await s4.handle({
            action: 'start',
            parentSessionId: 'parent-1',
            requestId: 'batch-dispose-timer',
            intent: 'explicit',
            title: 'Dispose cancels retry timer',
            artifact: { kind: 'document', subject: 'Spec' },
            reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
            judge: 'none',
        });
        h4.emitTask(s4, b4.batch!.members[0].taskId, 'completed', 'A');
        h4.emitTask(s4, b4.batch!.members[1].taskId, 'completed', 'B');
        await vi.waitFor(() => expect(disposeCalls).toBe(1));
        s4.dispose();
        await new Promise(resolve => setTimeout(resolve, 150));
        expect(disposeCalls).toBe(1);
    });
});
