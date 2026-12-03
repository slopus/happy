import type { ConversationSubmissionState, QueueConversationInputRequest } from '@slopus/happy-wire';
import type { SpawnSessionArgs, SessionSpawnerCheckpoint } from '@/hooks/useSpawnSession';
import type { MessageModeMeta } from './messageMeta';

export type ConversationSubmissionPreferences = {
    permissionMode: string | null;
    modelMode: string | null;
    effortLevel: string | null;
    fastMode: boolean;
};
export const conversationSubmissionPreferences = (input: Omit<Partial<ConversationSubmissionPreferences>, 'fastMode'> & { fastMode?: boolean | null }): ConversationSubmissionPreferences => ({
    permissionMode: input.permissionMode ?? null, modelMode: input.modelMode ?? null,
    effortLevel: input.effortLevel ?? null, fastMode: input.fastMode === true,
});

export type ConversationSubmissionJob = {
    version: 1;
    id: string;
    rootId: string;
    sourceId: string;
    recoveryId: string;
    args: Omit<SpawnSessionArgs, 'machine' | 'images' | 'environmentVariables'>;
    checkpoint?: SessionSpawnerCheckpoint;
    request?: QueueConversationInputRequest;
    remote?: ConversationSubmissionState;
    status: 'local' | 'preparing' | 'unknown' | 'accepted' | 'failed' | 'completed';
    followers: Array<{ recoveryId: string; modeMeta: MessageModeMeta }>;
    desiredPreferences?: ConversationSubmissionPreferences;
    preferenceHandoff?: { targetId: string; previous: ConversationSubmissionPreferences; current: ConversationSubmissionPreferences; applied?: true };
    settled?: true;
};

/** Durable operation ownership. Neither React lifetime nor a restored manual
 * draft can cause a business send; only explicitly persisted jobs run here. */
export function createConversationSubmissionQueue(deps: {
    load(): Promise<ConversationSubmissionJob[]>;
    save(jobs: ConversationSubmissionJob[]): Promise<void>;
    current(): boolean;
    run(job: ConversationSubmissionJob, patch: (change: Partial<ConversationSubmissionJob>) => Promise<void>): Promise<void>;
    settle(job: ConversationSubmissionJob): Promise<void>;
    failed?(job: ConversationSubmissionJob): Promise<void>;
}) {
    let jobs: ConversationSubmissionJob[] = [];
    let ready: Promise<void> | undefined;
    let tail = Promise.resolve();
    let generation = 0;
    const listeners = new Set<() => void>();
    const running = new Map<string, object>();
    const reconcileAfterRun = new Set<string>();
    const settling = new Map<string, object>();
    const notify = () => listeners.forEach(listener => listener());
    const get = (id: string) => jobs.find(job => job.id === id);
    const assertOwner = (owner: number) => { if (generation !== owner || !deps.current()) throw new Error('Conversation submission owner changed'); };
    const commit = (update: (jobs: ConversationSubmissionJob[]) => ConversationSubmissionJob[]) => {
        const owner = generation;
        const operation = tail.then(async () => {
            assertOwner(owner);
            const next = update(jobs);
            if (next === jobs) return;
            await deps.save(next);
            assertOwner(owner);
            jobs = next; notify();
        });
        tail = operation.catch(() => {});
        return operation;
    };
    const terminal = (job: ConversationSubmissionJob) => job.settled || job.status === 'completed' || job.status === 'failed';
    const patch = (id: string, change: Partial<ConversationSubmissionJob> | ((job: ConversationSubmissionJob) => Partial<ConversationSubmissionJob>)) => commit(value => {
        const latest = value.find(job => job.id === id);
        // Operation callbacks can be queued behind a terminal receipt's disk
        // write. Decide from the latest serialized state, never its old caller.
        if (!latest || terminal(latest)) return value;
        const next = { ...latest, ...(typeof change === 'function' ? change(latest) : change) };
        return value.map(job => job.id === id ? next : job);
    });
    const settle = async (id: string) => {
        const job = get(id);
        if (!job || job.status !== 'completed' || job.settled || settling.has(id) || !deps.current()) return;
        const token = {}; settling.set(id, token);
        const owner = generation;
        let moreFollowers = false;
        try {
            await deps.settle(job); assertOwner(owner);
            await commit(value => value.map(latest => {
                if (latest.id !== id || latest.status !== 'completed') return latest;
                if (latest.followers.length !== job.followers.length
                    || latest.followers.some((follower, index) => follower.recoveryId !== job.followers[index]?.recoveryId)) {
                    moreFollowers = true; return latest;
                }
                return { ...latest, settled: true };
            }));
        }
        catch { /* Root push or reconnect can supply the remaining commit proof. */ }
        finally { if (settling.get(id) === token) settling.delete(id); if (moreFollowers && generation === owner && deps.current()) void settle(id); }
    };
    const run = async (id: string, reconcile = false) => {
        if (!deps.current()) return;
        if (running.has(id)) { if (reconcile) reconcileAfterRun.add(id); return; }
        const job = get(id);
        if (!job || ['completed', 'failed'].includes(job.status) || job.status === 'accepted' && !reconcile) { if (job?.status === 'completed') void settle(id); return; }
        const token = {}; running.set(id, token);
        const owner = generation;
        try {
            await patch(id, latest => ({ status: latest.request ? latest.status === 'accepted' ? 'accepted' : 'unknown' : 'preparing' }));
            assertOwner(owner);
            const latest = get(id);
            if (!latest || terminal(latest)) { if (latest?.status === 'completed') await settle(id); return; }
            await deps.run(latest, change => { assertOwner(owner); return patch(id, change); });
            assertOwner(owner);
        } catch (error) {
            if (generation === owner && deps.current()) {
                const latest = get(id);
                if (latest && !['accepted', 'completed', 'failed'].includes(latest.status)) {
                    if (error && typeof error === 'object' && 'submissionWaiting' in error && error.submissionWaiting === true) {
                        await patch(id, { status: latest.request ? 'unknown' : 'local' }).catch(() => {});
                        return;
                    }
                    // Exact sealed bytes survive an unknown enqueue outcome.
                    const rejected = !!error && typeof error === 'object' && 'submissionRejected' in error && error.submissionRejected === true;
                    const failed = !latest.request || rejected;
                    await patch(id, { status: failed ? 'failed' : 'unknown' }).catch(() => {});
                    const updated = get(id);
                    if (failed && generation === owner && deps.current() && updated?.status === 'failed' && !updated.settled) {
                        await deps.failed?.(updated).catch(() => {});
                    }
                }
            }
        } finally {
            if (running.get(id) === token) {
                running.delete(id);
                if (reconcileAfterRun.delete(id) && generation === owner && deps.current()) void run(id, true);
            }
        }
    };
    const initialize = () => ready ??= (async () => {
        const owner = generation;
        const restored = await deps.load();
        assertOwner(owner);
        const normalized = restored.map<ConversationSubmissionJob>(job => {
            const remote = job.remote, request = job.request;
            const status = remote?.status === 'completed' && remote.deliveryConfirmed ? 'completed'
                : remote && ['failed', 'cancelled'].includes(remote.status) ? 'failed' : undefined;
            // Older clients could persist a stale local status after observing
            // a terminal state. Repair only the exact authenticated receipt.
            if (!job.settled && status && job.status !== status && remote && request
                && remote.requestId === job.id && remote.rootId === job.rootId && remote.sourceId === job.sourceId
                && request.record.requestId === job.id && request.record.rootId === job.rootId && request.record.sourceId === job.sourceId
                && remote.targetId === request.record.targetId && remote.localIds.length === request.localIds.length
                && remote.localIds.every((id, index) => id === request.localIds[index])) return { ...job, status };
            return job;
        });
        if (normalized.some((job, index) => job !== restored[index])) { await deps.save(normalized); assertOwner(owner); }
        jobs = normalized; notify();
        // One restoration pass. Later progress comes from actual events or an
        // explicit retry, never a timer/status-query loop.
        for (const job of jobs) {
            if (job.status === 'completed') void settle(job.id);
            else if (job.status === 'failed') void deps.failed?.(job).catch(() => {});
            else void run(job.id, true);
        }
    })();
    return {
        initialize,
        getSnapshot: () => jobs,
        subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        findPending: (sessionId: string) => jobs.find(job => !job.settled && (job.sourceId === sessionId || job.rootId === sessionId || job.checkpoint?.targetId === sessionId)),
        async enqueue(job: ConversationSubmissionJob) {
            const submitted: ConversationSubmissionJob = JSON.parse(JSON.stringify(job));
            await initialize();
            await commit(value => {
                if (value.some(other => !other.settled && (other.rootId === submitted.rootId || other.sourceId === submitted.sourceId))) throw new Error('Conversation switch already queued');
                const unfinished = value.filter(other => !other.settled);
                if (unfinished.length >= 100) throw new Error('Conversation submission capacity reached');
                return [...unfinished, submitted];
            });
            // The UI returns after durable local acceptance, not after run().
            void run(job.id);
        },
        async append(id: string, follower: ConversationSubmissionJob['followers'][number]) {
            const submitted: typeof follower = JSON.parse(JSON.stringify(follower));
            await initialize();
            await commit(value => {
                if (!value.some(job => job.id === id)) throw new Error('Conversation submission unavailable');
                return value.map(job => {
                if (job.id !== id) return job;
                if (job.settled || job.status === 'failed') throw new Error('Conversation submission needs recovery');
                return { ...job, followers: [...job.followers, submitted] };
                });
            });
            if (get(id)?.status === 'completed') void settle(id);
        },
        async updatePreferences(id: string, change: Partial<ConversationSubmissionPreferences>) {
            await initialize();
            await commit(value => value.map(job => {
                if (job.id !== id) return job;
                if (job.settled || job.status === 'failed') throw new Error('Conversation submission changed');
                const desiredPreferences = conversationSubmissionPreferences({ ...(job.desiredPreferences ?? conversationSubmissionPreferences(job.args)), ...change });
                return { ...job, desiredPreferences, ...(job.preferenceHandoff ? { preferenceHandoff: {
                    targetId: job.preferenceHandoff.targetId, previous: job.preferenceHandoff.current, current: desiredPreferences,
                } } : {}) };
            }));
        },
        async preparePreferences(id: string, targetId: string) {
            await initialize();
            await commit(value => value.map(job => {
                if (job.id !== id || job.preferenceHandoff) return job;
                if (job.request?.record.targetId !== targetId) throw new Error('Conversation preference target changed');
                const previous = conversationSubmissionPreferences(job.args);
                return { ...job, preferenceHandoff: { targetId, previous, current: job.desiredPreferences ?? previous } };
            }));
        },
        async replayPreferences(id: string) {
            await initialize();
            await commit(value => value.some(job => job.id === id && job.preferenceHandoff && !job.preferenceHandoff.applied)
                ? value.map(job => job.id === id ? { ...job, preferenceHandoff: { ...job.preferenceHandoff! } } : job) : value);
        },
        async flushPreferences() { await initialize(); await tail; },
        async observe(state: ConversationSubmissionState) {
            await initialize();
            let adopted: ConversationSubmissionJob | undefined;
            await commit(value => {
                const job = value.find(job => job.id === state.requestId);
                const request = job?.request;
                if (!job || job.settled || !request || state.rootId !== request.record.rootId || state.sourceId !== request.record.sourceId
                    || state.targetId !== request.record.targetId || state.localIds.length !== request.localIds.length
                    || state.localIds.some((id, index) => id !== request.localIds[index])
                    || (job.status === 'completed' && state.status !== 'completed')
                    || (job.status === 'failed' && !['failed', 'cancelled', 'completed'].includes(state.status))
                    || (job.remote && state.revision <= job.remote.revision)) return value;
                adopted = { ...job, remote: state, status: state.status === 'completed' ? 'completed'
                    : ['failed', 'cancelled'].includes(state.status) ? 'failed' : state.status === 'interrupted' ? 'unknown' : 'accepted' };
                return value.map(current => current.id === job.id ? adopted! : current);
            });
            if (adopted?.status === 'completed') void settle(adopted.id);
            else if (adopted?.status === 'failed') await deps.failed?.(adopted);
        },
        /** A reconnect/user action may repeat the same sealed command once. */
        async resume(id?: string) { await initialize(); await Promise.all(jobs.filter(job => !id || job.id === id).map(job =>
            job.status === 'completed' ? settle(job.id) : job.status !== 'failed' ? run(job.id, true) : undefined)); },
        /** Caller has an exact daemon cancellation proof and fresh released root. */
        async retireCancelled(rootId: string, id: string) { await initialize(); await commit(value => value.map(job => job.id === id && job.rootId === rootId
            ? { ...job, status: 'failed' as const, settled: true } : job)); },
        clear() { generation++; jobs = []; ready = undefined; tail = Promise.resolve(); running.clear(); reconcileAfterRun.clear(); settling.clear(); notify(); },
    };
}
