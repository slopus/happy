import { ConversationSubmissionRequestSchema, ConversationSubmissionStateSchema,
    type QueueConversationInputRequest, type ConversationSubmissionState, type ConversationSubmissionResponse,
    type ConversationSubmissionErrorCode, type ConversationPrepareResponse } from '@slopus/happy-wire';
import { AsyncLock } from '@/utils/lock';
import { conversationSubmissionHash, conversationSubmissionKey, type ConversationSubmissionJournal,
    type ConversationSubmissionJournalEntry as Entry } from './conversationSubmissionJournal';

export class ConversationSubmissionFailure extends Error {
    constructor(readonly code: ConversationSubmissionErrorCode, readonly definitelyUnsent = false) { super(code); }
}
type Messages = NonNullable<Entry['messages']>;
type Receipts = NonNullable<Entry['receipts']>;
export type ConversationSubmissionDependencies = {
    validate(request: QueueConversationInputRequest, sourceSeq?: number): Promise<{ sourceSeq: number }>;
    prepare(entry: Entry): Promise<ConversationPrepareResponse>;
    plan(entry: Entry): Promise<Messages>;
    post(entry: Entry): Promise<Receipts>;
    commit(entry: Entry): Promise<void>;
    publish(states: ConversationSubmissionState[]): Promise<void>;
};
const copy = <T>(value: T): T => structuredClone(value);
const cancellable = (entry: Entry) => !['posting', 'delivered', 'committed'].includes(entry.phase);
const terminal = (entry: Entry) => ['cancelled', 'completed', 'failed'].includes(entry.state.status);
const cancelled = (entry: Entry) => entry.phase === 'cancelled';

/** Owns asynchronous preparation; accepting a request never awaits native readiness. */
export async function createConversationSubmissionController(options: { journal: ConversationSubmissionJournal; deps: ConversationSubmissionDependencies }) {
    const { journal, deps } = options;
    const entries = new Map((await journal.load()).map(entry => [conversationSubmissionKey(entry.state.rootId, entry.state.requestId), entry]));
    const locks = new Map<string, AsyncLock>();
    const running = new Map<string, Promise<void>>();
    const recoveryRequested = new Set<string>();
    const admissions = new Set<string>();
    let disposed = false;
    let publishing = Promise.resolve();
    const lock = (rootId: string) => {
        const previous = locks.get(rootId);
        if (previous) return previous;
        const created = new AsyncLock(); locks.set(rootId, created); return created;
    };
    const assertOpen = () => { if (disposed) throw new ConversationSubmissionFailure('unavailable'); };
    function publish() {
        const states = [...entries.values()].map(entry => copy(entry.state)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 200);
        publishing = publishing.catch(() => {}).then(() => disposed ? undefined : deps.publish(states)).catch(() => {});
    }
    async function save(entry: Entry, phase: Entry['phase'], status: ConversationSubmissionState['status'],
        extra: Partial<Pick<Entry, 'prepared' | 'messages' | 'receipts' | 'guardRefreshCount'>> = {}, errorCode?: ConversationSubmissionErrorCode) {
        assertOpen();
        const next: Entry = { ...entry, ...extra, phase, state: ConversationSubmissionStateSchema.parse({
            ...entry.state, status, revision: entry.state.revision + 1, updatedAt: Math.max(Date.now(), entry.state.updatedAt + 1),
            deliveryConfirmed: ['delivered', 'committed'].includes(phase), errorCode,
        }) };
        await journal.save(next);
        Object.assign(entry, next);
        publish();
    }
    async function guarded(entry: Entry, run: () => Promise<void>) {
        return lock(entry.state.rootId).inLock(async () => {
            assertOpen();
            if (entry.phase === 'cancelled') throw new ConversationSubmissionFailure('not-cancellable', true);
            await run();
        });
    }
    async function dispatch(entry: Entry): Promise<void> {
        try {
            if (entry.phase === 'committed' || entry.phase === 'cancelled') return;
            if (!['posting', 'delivered'].includes(entry.phase)) {
                await guarded(entry, async () => {
                    await deps.validate(entry.request, entry.sourceSeq);
                    await save(entry, 'preparing', 'preparing');
                });
                // No root lock is held while the provider takes seconds to start.
                const prepared = await deps.prepare(copy(entry));
                await guarded(entry, async () => {
                    await deps.validate(entry.request, entry.sourceSeq);
                    await save(entry, 'prepared', 'preparing', { prepared });
                    const messages = await deps.plan(copy(entry));
                    // This fsync freezes the final fresh guard with the original
                    // localIds/ciphertexts before the first business POST.
                    await save(entry, 'posting', 'delivering', { messages });
                });
            }
            if (disposed || cancelled(entry)) return;
            if (entry.phase === 'posting') {
                // Recovery intentionally skips native preparation: the original
                // POST may already have made the same worker busy.
                let receipts: Receipts;
                // Antigravity can publish two successive startup updates after
                // prepare. Allow one extra replan only in this uninterrupted
                // dispatch. The durable spent flag still fences every restart.
                const refreshLimit = entry.guardRefreshCount ? 0 : entry.request.configuration.agent === 'antigravity' ? 2 : 1;
                for (let refresh = 0; ; refresh++) {
                    try {
                        receipts = await deps.post(copy(entry));
                        break;
                    } catch (error) {
                        if (!(error instanceof ConversationSubmissionFailure) || !error.definitelyUnsent
                            || error.code !== 'changed' || refresh >= refreshLimit) throw error;
                        // Only a definitive empty rejection can unfreeze the guard.
                        // Keep the exact original IDs and ciphertext on every retry.
                        await guarded(entry, async () => {
                            await save(entry, 'prepared', 'preparing', { guardRefreshCount: 1 });
                            await deps.validate(entry.request, entry.sourceSeq);
                            const messages = await deps.plan(copy(entry));
                            const prior = entry.messages![0].conversationGuard;
                            const next = messages[0].conversationGuard;
                            if (refresh > 0 && next.targetMetadataVersion <= prior.targetMetadataVersion) throw error;
                            await save(entry, 'posting', 'delivering', { messages });
                        });
                        if (disposed || cancelled(entry)) return;
                    }
                }
                if (disposed) return;
                const ids = entry.request.localIds;
                if (receipts.length !== ids.length || new Set(receipts.map(receipt => receipt.localId)).size !== ids.length
                    || new Set(receipts.map(receipt => receipt.seq)).size !== ids.length
                    || ids.some(id => !receipts.some(receipt => receipt.localId === id && Number.isSafeInteger(receipt.seq) && receipt.seq > 0))) {
                    throw new ConversationSubmissionFailure('delivery-uncertain');
                }
                await guarded(entry, () => save(entry, 'delivered', 'committing', { receipts }));
            }
            if (disposed) return;
            if (entry.phase === 'delivered') await guarded(entry, async () => {
                await deps.commit(copy(entry));
                await save(entry, 'committed', 'completed');
            });
        } catch (error) {
            if (disposed || entry.phase === 'cancelled' || entry.phase === 'committed') return;
            await lock(entry.state.rootId).inLock(async () => {
                if (disposed || entry.phase === 'cancelled' || entry.phase === 'committed') return;
                const code = error instanceof ConversationSubmissionFailure ? error.code : 'unavailable';
                if (entry.phase === 'posting' && error instanceof ConversationSubmissionFailure && error.definitelyUnsent) {
                    await save(entry, 'prepared', 'failed', {}, code);
                } else {
                    const uncertain = ['posting', 'delivered'].includes(entry.phase) || code === 'unavailable' || code === 'worker-unavailable';
                    await save(entry, entry.phase, uncertain ? 'interrupted' : 'failed', {}, entry.phase === 'posting' ? 'delivery-uncertain' : code);
                }
            });
        }
    }
    function kick(entry: Entry, recoveryEvent = false) {
        const key = conversationSubmissionKey(entry.state.rootId, entry.state.requestId);
        if (disposed || terminal(entry)) return;
        if (running.has(key)) { if (recoveryEvent) recoveryRequested.add(key); return; }
        const promise = dispatch(entry).catch(() => {}).finally(() => {
            if (running.get(key) === promise) running.delete(key);
            if (recoveryRequested.delete(key)) kick(entry);
        });
        running.set(key, promise);
    }
    function response(entry: Entry): ConversationSubmissionResponse { return { success: true, submission: copy(entry.state) }; }
    const errorResponse = (error: unknown): ConversationSubmissionResponse => ({ success: false,
        errorCode: error instanceof ConversationSubmissionFailure ? error.code : 'unavailable' });
    return {
        async handle(raw: unknown): Promise<ConversationSubmissionResponse> {
            const parsed = ConversationSubmissionRequestSchema.safeParse(raw);
            if (!parsed.success) return { success: false, errorCode: 'invalid-request' };
            const request = parsed.data;
            const rootId = request.action === 'enqueue' ? request.record.rootId : request.rootId;
            const requestId = request.action === 'enqueue' ? request.record.requestId : request.requestId;
            const key = conversationSubmissionKey(rootId, requestId);
            let dispatchEntry: Entry | undefined;
            try {
                const result = await lock(rootId).inLock(async (): Promise<ConversationSubmissionResponse> => {
                    assertOpen();
                    const previous = entries.get(key);
                    if (request.action !== 'enqueue') {
                        if (!previous) throw new ConversationSubmissionFailure('not-found');
                        if (request.action === 'cancel') {
                            if (!cancellable(previous)) throw new ConversationSubmissionFailure('not-cancellable');
                            if (previous.phase !== 'cancelled') await save(previous, 'cancelled', 'cancelled');
                        } else if (!terminal(previous)) dispatchEntry = previous;
                        return response(previous);
                    }
                    const inputHash = conversationSubmissionHash(request);
                    if (previous) {
                        if (previous.inputHash !== inputHash) throw new ConversationSubmissionFailure('identity-mismatch');
                        if (!terminal(previous)) dispatchEntry = previous;
                        return response(previous);
                    }
                    if (entries.size + admissions.size >= 1000 || [...entries.values()].filter(entry => !terminal(entry)).length + admissions.size >= 64
                        || [...entries.values()].some(entry => entry.state.rootId === rootId && !terminal(entry))) {
                        throw new ConversationSubmissionFailure('unavailable');
                    }
                    admissions.add(key);
                    try {
                    const verified = await deps.validate(request);
                    const entry: Entry = { version: 1, request: copy(request), inputHash, phase: 'accepted', sourceSeq: verified.sourceSeq,
                        state: { ...request.record, localIds: [...request.localIds], status: 'accepted', revision: 1,
                            updatedAt: Date.now(), deliveryConfirmed: false } };
                    try { await journal.save(entry); } catch { throw new ConversationSubmissionFailure('storage-unavailable'); }
                    entries.set(key, entry); dispatchEntry = entry; publish();
                    return response(entry);
                    } finally { admissions.delete(key); }
                });
                // Return the durable receipt independently of provider readiness.
                if (dispatchEntry) kick(dispatchEntry, request.action !== 'enqueue' || entries.get(key)?.state.revision !== 1);
                return result;
            } catch (error) { return errorResponse(error); }
        },
        async protectCandidateCancellation<T>(request: { rootSessionId: string; sourceSessionId: string; requestId: string }, cancel: () => Promise<T>): Promise<T | { success: false; error: string }> {
            return lock(request.rootSessionId).inLock(async () => {
                assertOpen();
                const entry = entries.get(conversationSubmissionKey(request.rootSessionId, request.requestId));
                if (entry) {
                    if (entry.state.sourceId !== request.sourceSessionId || !cancellable(entry)) return { success: false, error: 'Queued conversation input may already have been delivered.' };
                    if (entry.phase !== 'cancelled') await save(entry, 'cancelled', 'cancelled');
                }
                return cancel();
            });
        },
        recover() { if (!disposed) { publish(); for (const entry of entries.values()) kick(entry, true); } },
        async dispose() {
            disposed = true;
            await Promise.all([...locks.values()].map(rootLock => rootLock.inLock(() => undefined)));
        },
        async settled() {
            for (;;) { const pending = [...running.values()]; if (!pending.length) return; await Promise.all(pending); }
        },
    };
}
