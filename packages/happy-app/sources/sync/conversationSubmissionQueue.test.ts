import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSubmissionState, QueueConversationInputRequest } from '@slopus/happy-wire';
import { createConversationSubmissionQueue, type ConversationSubmissionJob } from './conversationSubmissionQueue';

const requestId = '5aa214c3-9bd6-435a-9e22-5a7107d13dad';
function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(ok => { resolve = ok; });
    return { promise, resolve };
}
function request(id = requestId): QueueConversationInputRequest {
    return { action: 'enqueue', record: { requestId: id, rootId: `root-${id}`, sourceId: `source-${id}`, targetId: `target-${id}` },
        transportEnvelope: 'same-sealed-transport', localIds: ['first-input'], configuration: { agent: 'codex', model: 'chosen', effort: 'high', permissionMode: 'read-only' },
        contextId: '4e4c22ca-7d5c-4cc1-bc40-8f291ffdf01c', contextSha256: 'a'.repeat(64), expectedWorkerPid: 123,
        liveContextSources: [{ sessionId: `source-${id}`, throughSeq: 2, afterSeq: 0, identity: 'frozen-source' }] };
}
function job(id = requestId): ConversationSubmissionJob {
    return { version: 1, id, rootId: `root-${id}`, sourceId: `source-${id}`, recoveryId: `draft-${id}`,
        args: { machineId: 'machine', path: '/project', agent: 'codex', prompt: 'first input', worktreeKey: null,
            continuationSourceSessionId: `source-${id}`, continueInCurrentConversation: true }, status: 'local', followers: [] };
}
function state(status: ConversationSubmissionState['status'], revision: number, id = requestId): ConversationSubmissionState {
    return { ...request(id).record, localIds: ['first-input'], status, revision, updatedAt: revision,
        deliveryConfirmed: status === 'committing' || status === 'completed' };
}
const drain = async () => { for (let index = 0; index < 20; index++) await Promise.resolve(); };
afterEach(() => vi.useRealTimers());

describe('durable conversation submission owner', () => {
    it('returns after local persistence while native readiness remains blocked for twenty seconds', async () => {
        vi.useFakeTimers();
        const native = deferred();
        const save = vi.fn(async () => {});
        const run = vi.fn(async (_job, patch) => { await native.promise; await patch({ status: 'accepted' }); });
        const queue = createConversationSubmissionQueue({ load: async () => [], save, run, current: () => true, settle: async () => {} });
        await queue.enqueue(job());
        expect(save).toHaveBeenCalled();
        await drain(); expect(run).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(queue.getSnapshot()[0].status).toBe('preparing');
        native.resolve(); await drain();
        expect(queue.getSnapshot()[0].status).toBe('accepted');
    });

    it('never starts an operation when the local durability gate fails', async () => {
        const run = vi.fn();
        const queue = createConversationSubmissionQueue({ load: async () => [], save: async () => { throw new Error('quota'); }, run,
            current: () => true, settle: async () => {} });
        await expect(queue.enqueue(job())).rejects.toThrow('quota');
        expect(queue.getSnapshot()).toEqual([]); expect(run).not.toHaveBeenCalled();
    });

    it('restores the exact request, worker and ciphertext after an unknown enqueue ACK without creating another input', async () => {
        let disk: ConversationSubmissionJob[] = [];
        const save = async (jobs: ConversationSubmissionJob[]) => { disk = JSON.parse(JSON.stringify(jobs)); };
        const first = createConversationSubmissionQueue({ load: async () => [], save, current: () => true,
            run: async (_job, patch) => { await patch({ request: request(), checkpoint: { reservation: {
                rootId: job().rootId, sourceId: job().sourceId, requestId }, targetId: request().record.targetId } }); throw new Error('ACK lost'); }, settle: async () => {} });
        await first.enqueue(job()); await drain();
        expect(disk[0].status).toBe('unknown');
        const execute = vi.fn(async (restored, patch) => { expect(restored.request).toEqual(request()); await patch({ status: 'accepted' }); });
        const reloaded = createConversationSubmissionQueue({ load: async () => disk, save, current: () => true, run: execute, settle: async () => {} });
        await reloaded.initialize(); await drain();
        expect(execute).toHaveBeenCalledOnce();
        expect(execute.mock.calls[0][0].checkpoint.targetId).toBe(request().record.targetId);
        expect(reloaded.getSnapshot()[0].request?.localIds).toEqual(['first-input']);
    });

    it('binds two following inputs in order with independent mode snapshots and never dispatches them to the old source', async () => {
        const initial = { ...job(), request: request(), status: 'accepted' as const };
        const settle = vi.fn(async (_job: ConversationSubmissionJob) => {});
        const queue = createConversationSubmissionQueue({ load: async () => [initial], save: async () => {}, current: () => true, run: async () => {}, settle });
        await queue.initialize(); await drain();
        await queue.append(requestId, { recoveryId: 'second', modeMeta: { model: 'second-model', permissionMode: 'read-only', permissionModeExplicit: true } });
        await queue.append(requestId, { recoveryId: 'third', modeMeta: { model: 'third-model', permissionMode: 'yolo', permissionModeExplicit: true } });
        await queue.observe(state('completed', 5)); await drain();
        expect(settle).toHaveBeenCalledOnce();
        expect(settle.mock.calls[0][0].followers).toEqual([
            { recoveryId: 'second', modeMeta: { model: 'second-model', permissionMode: 'read-only', permissionModeExplicit: true } },
            { recoveryId: 'third', modeMeta: { model: 'third-model', permissionMode: 'yolo', permissionModeExplicit: true } },
        ]);
        expect(queue.getSnapshot()[0].settled).toBe(true);
    });

    it('does not lose a new follower appended while the previous completion promotion awaits storage', async () => {
        const promotion = deferred(); const entered = deferred();
        const promoted: string[] = [];
        const settle = vi.fn(async (value: ConversationSubmissionJob) => {
            promoted.push(...value.followers.map(follower => follower.recoveryId));
            if (settle.mock.calls.length === 1) { entered.resolve(); await promotion.promise; }
        });
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'accepted', followers: [{ recoveryId: 'second', modeMeta: { model: 'two' } }] }],
            save: async () => {}, current: () => true, run: async () => {}, settle });
        await queue.initialize(); await drain(); await queue.observe(state('completed', 5)); await entered.promise;
        await queue.append(requestId, { recoveryId: 'third', modeMeta: { model: 'three' } });
        expect(queue.getSnapshot()[0].settled).not.toBe(true);
        promotion.resolve(); await drain();
        expect(promoted).toContain('third'); expect(settle).toHaveBeenCalledTimes(2);
        expect(queue.getSnapshot()[0].settled).toBe(true);
    });

    it('never lets a stale enqueue ACK overwrite newer progress that arrived concurrently', async () => {
        const saveGate = deferred(); const saving = deferred(); let hold = false;
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'accepted' }],
            save: async jobs => { if (hold && jobs[0].remote?.revision === 5) { saving.resolve(); await saveGate.promise; } },
            current: () => true, run: async () => {}, settle: async () => {} });
        await queue.initialize(); await drain(); hold = true;
        const newer = queue.observe(state('preparing', 5));
        await saving.promise;
        const older = queue.observe(state('accepted', 1));
        saveGate.resolve(); await Promise.all([newer, older]);
        expect(queue.getSnapshot()[0].remote?.revision).toBe(5);
        expect(queue.getSnapshot()[0].remote?.status).toBe('preparing');
    });

    it('keeps completion authoritative when a resume is queued behind its unfinished journal write', async () => {
        const saving = deferred(), release = deferred(); let hold = false;
        const run = vi.fn(async () => {}), settle = vi.fn(async () => {});
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'accepted' }],
            current: () => true, run, settle, save: async jobs => {
                if (hold && jobs[0].status === 'completed') { hold = false; saving.resolve(); await release.promise; }
            } });
        await queue.initialize(); await drain(); run.mockClear(); hold = true;
        const completed = queue.observe(state('completed', 5)); await saving.promise;
        const resumed = queue.resume(requestId); await drain(); release.resolve();
        await Promise.all([completed, resumed]); await drain();
        expect(queue.getSnapshot()[0]).toMatchObject({ status: 'completed', settled: true,
            remote: { status: 'completed', deliveryConfirmed: true } });
        expect(queue.findPending(job().rootId)).toBeUndefined();
        expect(run).not.toHaveBeenCalled(); expect(settle).toHaveBeenCalledOnce();
    });

    it('ignores a late operation patch after its terminal receipt has settled', async () => {
        const entered = deferred(), release = deferred();
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'unknown' }],
            save: async () => {}, current: () => true, settle: async () => {},
            run: async (_job, patch) => { entered.resolve(); await release.promise; await patch({ status: 'unknown' }); } });
        await queue.initialize(); await entered.promise;
        await queue.observe(state('completed', 5)); await drain();
        expect(queue.getSnapshot()[0].settled).toBe(true);
        release.resolve(); await drain();
        expect(queue.getSnapshot()[0]).toMatchObject({ status: 'completed', settled: true });
    });

    it('does not invoke failure cleanup when completion wins ahead of a queued rejection patch', async () => {
        const entered = deferred(), reject = deferred(), saving = deferred(), release = deferred();
        let hold = true;
        const failed = vi.fn(async () => {}), settle = vi.fn(async () => {});
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'unknown' }],
            current: () => true, failed, settle, save: async jobs => {
                if (hold && jobs[0].status === 'completed') { hold = false; saving.resolve(); await release.promise; }
            }, run: async () => { entered.resolve(); await reject.promise;
                throw Object.assign(new Error('late rejection'), { submissionRejected: true }); } });
        await queue.initialize(); await entered.promise;
        const completed = queue.observe(state('completed', 5)); await saving.promise;
        reject.resolve(); await drain(); release.resolve();
        await completed; await drain();
        expect(queue.getSnapshot()[0]).toMatchObject({ status: 'completed', settled: true });
        expect(failed).not.toHaveBeenCalled(); expect(settle).toHaveBeenCalledOnce();
    });

    it.each(['completed', 'failed', 'cancelled'] as const)('repairs a persisted accepted projection of a %s receipt without running another operation', async status => {
        let disk: ConversationSubmissionJob[] = [{ ...job(), request: request(), status: 'accepted', remote: state(status, 5) }];
        const run = vi.fn(async () => {}), settle = vi.fn(async () => {}), failed = vi.fn(async () => {});
        const queue = createConversationSubmissionQueue({ load: async () => disk,
            save: async jobs => { disk = JSON.parse(JSON.stringify(jobs)); }, current: () => true, run, settle, failed });
        await queue.initialize(); await drain();
        const local = status === 'completed' ? 'completed' : 'failed';
        expect(queue.getSnapshot()[0]).toMatchObject({ status: local });
        expect(disk[0]).toMatchObject({ status: local, remote: { status, revision: 5 } });
        expect(run).not.toHaveBeenCalled();
        if (status === 'completed') {
            expect(disk[0].settled).toBe(true); expect(settle).toHaveBeenCalledOnce(); expect(failed).not.toHaveBeenCalled();
            expect(queue.findPending(job().rootId)).toBeUndefined();
        } else { expect(failed).toHaveBeenCalledOnce(); expect(settle).not.toHaveBeenCalled(); }
    });

    it('ignores a higher-revision nonterminal receipt while completed settlement is still pending', async () => {
        const entered = deferred(), release = deferred();
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'accepted' }],
            save: async () => {}, current: () => true, run: async () => {},
            settle: async () => { entered.resolve(); await release.promise; } });
        await queue.initialize(); await drain();
        await queue.observe(state('completed', 5)); await entered.promise;
        await queue.observe(state('preparing', 6));
        expect(queue.getSnapshot()[0]).toMatchObject({ status: 'completed', remote: { status: 'completed', revision: 5 } });
        release.resolve(); await drain(); expect(queue.getSnapshot()[0].settled).toBe(true);
    });

    it.each(['failed', 'cancelled'] as const)('keeps %s terminal but still accepts a later exact delivery proof', async status => {
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'failed', remote: state(status, 5) }],
            save: async () => {}, current: () => true, run: async () => {}, settle: async () => {} });
        await queue.initialize(); await drain();
        await queue.observe(state('accepted', 6));
        expect(queue.getSnapshot()[0]).toMatchObject({ status: 'failed', remote: { status, revision: 5 } });
        await queue.observe(state('completed', 7)); await drain();
        expect(queue.getSnapshot()[0]).toMatchObject({ status: 'completed', settled: true, remote: { revision: 7 } });
    });

    it('rejects capacity before accepting another job and retains every unfinished receipt', async () => {
        const existing = Array.from({ length: 100 }, (_, index) => ({ ...job(`request-${index}`), status: 'failed' as const }));
        const save = vi.fn(async () => {});
        const queue = createConversationSubmissionQueue({ load: async () => existing, save, current: () => true, run: async () => {}, settle: async () => {} });
        await expect(queue.enqueue(job())).rejects.toThrow('capacity');
        expect(queue.getSnapshot()).toEqual(existing); expect(save).not.toHaveBeenCalled();
    });

    it('preserves an unreadable durable journal without saving a filtered replacement or starting legacy work', async () => {
        const save = vi.fn(); const run = vi.fn();
        const queue = createConversationSubmissionQueue({ load: async () => { throw new Error('unknown journal'); }, save, run, current: () => true, settle: async () => {} });
        await expect(queue.enqueue(job())).rejects.toThrow('unknown journal');
        expect(save).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
    });

    it('does not run a second competing switch or revive work after owner clear', async () => {
        const waiting = deferred(); const started = deferred();
        const queue = createConversationSubmissionQueue({ load: async () => [], save: async () => {}, current: () => true,
            run: async (_job, patch) => { started.resolve(); await waiting.promise; await patch({ status: 'accepted' }); }, settle: async () => {} });
        await queue.enqueue(job()); await started.promise;
        await expect(queue.enqueue({ ...job(), id: 'different-request' })).rejects.toThrow('already queued');
        queue.clear(); waiting.resolve(); await drain();
        expect(queue.getSnapshot()).toEqual([]);
    });

    it('keeps an interrupted daemon receipt recoverable and retries only on a real resume event', async () => {
        const run = vi.fn(async () => {}), failed = vi.fn(async () => {});
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'accepted' }],
            save: async () => {}, current: () => true, run, failed, settle: async () => {} });
        await queue.initialize(); await drain();
        await queue.observe({ ...state('interrupted', 4), errorCode: 'worker-unavailable' });
        expect(queue.findPending(job().sourceId)?.status).toBe('unknown'); expect(failed).not.toHaveBeenCalled();
        const before = run.mock.calls.length;
        await queue.resume(); await drain();
        expect(run).toHaveBeenCalledTimes(before + 1);
    });

    it('retains one readiness event arriving while the waiting status is still being saved', async () => {
        const saving = deferred(), release = deferred(); let waiting = false;
        const run = vi.fn(async (_job: ConversationSubmissionJob, patch: (value: Partial<ConversationSubmissionJob>) => Promise<void>) => {
            if (run.mock.calls.length === 1) { waiting = true; throw Object.assign(new Error('not ready'), { submissionWaiting: true }); }
            await patch({ status: 'accepted' });
        });
        const queue = createConversationSubmissionQueue({ load: async () => [], current: () => true, run, settle: async () => {},
            save: async jobs => { if (waiting && jobs[0]?.status === 'local') { waiting = false; saving.resolve(); await release.promise; } } });
        await queue.enqueue(job()); await saving.promise;
        await queue.resume();
        release.resolve(); await drain();
        expect(run).toHaveBeenCalledTimes(2); expect(queue.getSnapshot()[0].status).toBe('accepted');
    });

    it('retires only a proven cancelled job, keeps its manual recovery references, and permits a new request', async () => {
        const run = vi.fn(async (_job: ConversationSubmissionJob) => {});
        const queue = createConversationSubmissionQueue({ load: async () => [{ ...job(), request: request(), status: 'failed',
            followers: [{ recoveryId: 'second', modeMeta: { model: 'second' } }] }], save: async () => {}, current: () => true, run, settle: async () => {} });
        await queue.initialize();
        await queue.retireCancelled(job().rootId, requestId);
        expect(queue.findPending(job().rootId)).toBeUndefined();
        expect(queue.getSnapshot()[0]).toMatchObject({ settled: true, recoveryId: job().recoveryId, followers: [{ recoveryId: 'second' }] });
        expect(run).not.toHaveBeenCalled();
        await queue.enqueue({ ...job(), id: 'new-request' }); await drain();
        expect(run).toHaveBeenCalledOnce(); expect(run.mock.calls[0][0].id).toBe('new-request');
    });

    it('loads the new owner after clear and fences a previous initialization that finishes later', async () => {
        const held = deferred(); let loads = 0;
        const old = { ...job('old-owner'), status: 'failed' as const };
        const next = { ...job('new-owner'), status: 'failed' as const };
        const queue = createConversationSubmissionQueue({ load: async () => { if (++loads === 1) { await held.promise; return [old]; } return [next]; },
            save: async () => {}, current: () => true, run: async () => {}, settle: async () => {} });
        const previous = queue.initialize(); const rejection = expect(previous).rejects.toThrow('owner changed');
        queue.clear(); await queue.initialize();
        expect(queue.getSnapshot()).toEqual([next]);
        held.resolve(); await rejection;
        expect(queue.getSnapshot()).toEqual([next]); expect(loads).toBe(2);
    });
});
