import { isDelegationWait } from '@/utils/sessionDelegation';
import type { SessionState } from '@/utils/sessionUtils';
import { DISCUSSION_INSTRUCTIONS } from './discussionMode';
import type { MessageAnnotation } from '@/components/annotations/annotationDraft';
import type { AnnotationReview } from '@/components/annotations/annotationMessage';
import type { BringBackSnippet } from '@/components/sideChat/bringBackDraft';
import type { AttachmentPreview } from './attachmentTypes';
import type { ComposerReference } from './composerReferences';
import type { MessageModeMeta } from './messageMeta';

export class StagedAttachmentSaveError extends Error {
    name = 'StagedAttachmentSaveError';
}

export type StagedMessage = {
    id: string;
    sessionId: string;
    text: string;
    draftText?: string;
    displayText?: string;
    /** Frozen before the first transport attempt, including ACK-loss retries. */
    preparedText?: string;
    /** Fixed encrypted bytes, IDs and routing epochs; never automatically replayed after restoration. */
    transportEnvelope?: string;
    /** A durable switch-attempt backup, never an executable queued message. */
    manualRecovery?: { kind: 'conversation-switch'; rootSessionId: string; accepted?: true };
    annotations?: readonly MessageAnnotation[];
    annotationReview?: AnnotationReview;
    /** Literal quoted-annotation prefix prepended strictly after composer reference resolution (R2-P0-4). */
    literalAnnotationPrefix?: string;
    /** Preserves literal provenance so edited/recovered turns never parse raw `<paws-context>` markup as private references (V2R1-P0-1). */
    literalDraft?: boolean;
    /** Schema version 2 marks explicit structured reference handling; unversioned legacy rows with `<paws-context>` are held for review (V2R3-P0-2). */
    referenceResolutionVersion?: 2;
    /** Explicit structured references selected in the composer alongside a literal draft body. */
    composerReferences?: readonly ComposerReference[];
    bringBackSnippets?: readonly BringBackSnippet[];
    fileReference?: import('@/components/fileWorkspace/context').FileReference;
    attachments?: AttachmentPreview[];
    modeMeta: MessageModeMeta;
    status: 'queued' | 'sending' | 'failed';
    attachmentsExpired?: boolean;
    expiredAttachmentIds?: string[];
    deliveryUncertain?: boolean;
};

export type StagingSession = {
    connected: boolean;
    canWake?: boolean;
    state: SessionState;
    turnId?: string;
    terminal?: boolean;
    supportsSteer?: boolean;
    steerCapableAgent?: boolean;
    steerBlockedByPermission?: boolean;
};

/** Keep unavailable actions out of both the view and the dispatcher. */
export function canSendStagedMessageNow(message: Pick<StagedMessage, 'text' | 'attachmentsExpired' | 'transportEnvelope' | 'manualRecovery'>, session?: StagingSession): boolean {
    if ((!session?.connected && !session?.canWake) || message.attachmentsExpired || message.transportEnvelope || message.manualRecovery) return false;
    const busy = session.state === 'running' || session.state === 'permission_required';
    return !busy || (session.connected && session.supportsSteer === true && !session.steerBlockedByPermission && !!session.turnId && !message.text.trimStart().startsWith('/') && !message.text.startsWith(DISCUSSION_INSTRUCTIONS));
}

type TurnBarrier = { turnId?: string; sawRunning: boolean; messageId?: string; motionProjectPath?: string };
export type StagingSnapshot = {
    messages: StagedMessage[];
    barriers: Record<string, TurnBarrier>;
};

/** One dispatcher per app runtime, independent of the currently viewed route.
 * A successful submission is not a completed turn: retain a barrier until the
 * runner has started and finished that turn (or reports a new completed ID).
 */
function recoveredMessage(message: StagedMessage, availableBlobUris: ReadonlySet<string> = new Set()): StagedMessage {
    const previouslyExpired = expiredStagedAttachments(message);
    const expiredAttachmentIds = [...new Set([
        ...(message.attachments?.filter(attachment => attachment.uri.startsWith('blob:') && !availableBlobUris.has(attachment.uri)) ?? []),
        ...previouslyExpired.filter(attachment => !availableBlobUris.has(attachment.uri)),
    ].map(attachment => attachment.id))];
    const unresolvedPreviousFlag = message.attachmentsExpired && (!previouslyExpired.length || previouslyExpired.some(attachment => !availableBlobUris.has(attachment.uri)));
    const attachmentsExpired = expiredAttachmentIds.length > 0 || unresolvedPreviousFlag;
    return {
        ...message,
        attachmentsExpired: attachmentsExpired || undefined,
        expiredAttachmentIds: attachmentsExpired ? expiredAttachmentIds : undefined,
        status: message.status === 'sending' || attachmentsExpired || message.transportEnvelope || message.manualRecovery ? 'failed' : message.status,
        ...(message.status === 'sending' ? { deliveryUncertain: true } : {}),
    };
}

export function expiredStagedAttachments(message: StagedMessage): AttachmentPreview[] {
    if (!message.attachmentsExpired) return [];
    return message.attachments?.filter(attachment => message.expiredAttachmentIds
        ? message.expiredAttachmentIds.includes(attachment.id)
        : attachment.uri.startsWith('blob:')) ?? [];
}

export function availableStagedAttachments(message: StagedMessage): AttachmentPreview[] {
    const expired = new Set(expiredStagedAttachments(message).map(attachment => attachment.id));
    return message.attachments?.filter(attachment => !expired.has(attachment.id)) ?? [];
}

export function createMessageStagingQueue(deps: {
    load: () => StagingSnapshot;
    save: (snapshot: StagingSnapshot) => void | Promise<void>;
    session: (id: string) => StagingSession | undefined;
    prepare?: (message: StagedMessage) => Promise<{ text: string; displayText?: string; annotationReview?: AnnotationReview } | undefined>;
    send: (message: StagedMessage, rememberTransport: (envelope: string) => Promise<void>) => Promise<unknown>;
    steer: (message: StagedMessage, expectedTurnId: string) => Promise<unknown>;
    confirmFromHistory?: (message: StagedMessage) => Promise<boolean> | undefined;
    discard?: (message: StagedMessage) => Promise<void>;
}) {
    const restored = deps.load();
    let snapshot: StagingSnapshot = {
        ...restored,
        // A process may have died after acceptance. Never silently resend an
        // ambiguous submission; let the user inspect history and retry it.
        messages: restored.messages.map(message => recoveredMessage(message)),
    };
    const listeners = new Set<() => void>();
    const locks = new Set<string>();
    const acceptedRecoveries = new Set<string>();
    let generation = 0;

    let commitTail: Promise<void> | undefined;
    const isPromise = (value: unknown): value is Promise<void> => !!value && typeof (value as Promise<void>).then === 'function';
    function commit(update: (current: StagingSnapshot) => StagingSnapshot): void | Promise<void> {
        const owner = generation;
        const run = () => {
            if (owner !== generation) throw new Error('Queue owner changed');
            const applyAccepted = (value: StagingSnapshot): StagingSnapshot => ({ ...value, messages: value.messages.map(message =>
                message.manualRecovery && acceptedRecoveries.has(message.id)
                    ? { ...message, manualRecovery: { ...message.manualRecovery, accepted: true } } : message) });
            const next = applyAccepted(update(snapshot));
            const publish = () => {
                if (owner !== generation) throw new Error('Queue owner changed');
                snapshot = applyAccepted(next);
                for (const listener of listeners) listener();
            };
            const saved = deps.save(next);
            if (isPromise(saved)) return saved.then(publish);
            publish();
        };
        const result = commitTail ? commitTail.then(run) : run();
        if (!isPromise(result)) return;
        const tail = result.catch(() => {});
        commitTail = tail;
        void tail.then(() => { if (commitTail === tail) commitTail = undefined; });
        return result;
    }
    function afterCommit<T>(result: void | Promise<void>, next: () => T | Promise<T>): T | Promise<T> {
        return isPromise(result) ? result.then(next) : next();
    }

    async function dispatch(message: StagedMessage, guide: boolean) {
        if (message.manualRecovery) return;
        const sid = message.sessionId;
        const target = deps.session(sid);
        if (locks.has(sid) || (!target?.connected && !target?.canWake)) return;
        if (guide && !canSendStagedMessageNow(message, deps.session(sid))) return;
        locks.add(sid);
        const owner = generation;
        let submitted = false;
        let barrierCreated = false;
        const previousBarrier = snapshot.barriers[sid];
        try {
            await commit(state => {
                const current = state.messages.find(m => m.id === message.id);
                if (!current || current.status === 'sending') throw new Error('Message is no longer available');
                message = current;
                return { ...state, messages: state.messages.map(m => m.id === message.id ? { ...m, status: 'sending' } : m) };
            });
            if (owner !== generation) return;
            if (message.preparedText === undefined && deps.prepare) {
                const prepared = await deps.prepare(message);
                if (owner !== generation) return;
                if (prepared) {
                    message = { ...message, preparedText: prepared.text, displayText: prepared.displayText ?? message.displayText, annotationReview: prepared.annotationReview ?? message.annotationReview };
                    await commit(state => ({ ...state, messages: state.messages.map(m => m.id === message.id ? { ...m, preparedText: message.preparedText, displayText: message.displayText, annotationReview: message.annotationReview } : m) }));
                }
            }
            const delivery = message.preparedText === undefined ? message : { ...message, text: message.preparedText };
            const active = deps.session(sid);
            if (guide && (!active?.connected || message.text.startsWith(DISCUSSION_INSTRUCTIONS) || !active.supportsSteer || active.steerBlockedByPermission || !active.turnId)) throw new Error('Native steering unavailable');
            // Native steering joins the existing turn. Its completion releases
            // the barrier; it does not produce another turn/started event.
            await commit(state => ({ ...state, barriers: { ...state.barriers, [sid]: { turnId: active?.turnId, sawRunning: guide, messageId: message.id, ...(message.fileReference?.motion?.projectPath ? { motionProjectPath: message.fileReference.motion.projectPath } : {}) } } }));
            barrierCreated = true;
            if (guide) await deps.steer(delivery, active!.turnId!);
            else await deps.send(delivery, async transportEnvelope => {
                if (owner !== generation) throw new Error('Queue owner changed');
                await commit(state => ({ ...state, messages: state.messages.map(m => m.id === message.id ? { ...m, transportEnvelope } : m) }));
                if (owner !== generation) throw new Error('Queue owner changed');
            });
            submitted = true;
            if (owner !== generation) return;
            await commit(state => ({ ...state, messages: state.messages.filter(m => m.id !== message.id) }));
        } catch (error) {
            if (owner === generation) {
                const barriers = { ...snapshot.barriers };
                // A lost response can still be followed by a committed history row.
                // Keep the turn barrier until the runner advances or the user takes/removes it.
                const uncertain = (error as { deliveryUncertain?: boolean } | null)?.deliveryUncertain;
                if (barrierCreated && !submitted && !(uncertain && snapshot.messages.some(m => m.id === message.id && m.transportEnvelope))) {
                    if (previousBarrier) barriers[sid] = previousBarrier;
                    else delete barriers[sid];
                }
                try {
                    await commit(state => ({ ...state, barriers, messages: state.messages.map(m => m.id === message.id ? { ...m, status: 'failed', ...(submitted || uncertain ? { deliveryUncertain: true } : {}) } : m) }));
                } catch {
                    snapshot = { ...snapshot, messages: snapshot.messages.map(m => m.id === message.id ? { ...m, status: 'failed', deliveryUncertain: true } : m) };
                    for (const listener of listeners) listener();
                }
            }
        } finally {
            locks.delete(sid);
            if (owner === generation) refresh();
        }
    }

    const checking = new WeakSet<StagedMessage>();
    async function reconcile(message: StagedMessage) {
        const owner = generation;
        checking.add(message);
        try {
            const proof = deps.confirmFromHistory?.(message);
            if (!proof || !await proof || owner !== generation || !snapshot.messages.includes(message)) return;
            // Recheck object identity inside the serialized write. A draft taken
            // or replaced during decryption no longer belongs to this receipt.
            await commit(state => ({ ...state, messages: state.messages.filter(row => row !== message) }));
            if (owner === generation) refresh();
        } catch { /* Missing evidence or failed persistence leaves the draft recoverable. */ }
        finally { checking.delete(message); }
    }

    function refresh() {
        for (const message of snapshot.messages) {
            if (message.status === 'failed' && message.transportEnvelope && !message.manualRecovery
                && !checking.has(message)) void reconcile(message);
        }
        for (const sid of new Set([...snapshot.messages.filter(m => !m.manualRecovery).map(m => m.sessionId), ...Object.keys(snapshot.barriers)])) {
            const session = deps.session(sid);
            if (!session?.connected && !session?.canWake) continue;
            const barrier = snapshot.barriers[sid];
            if (barrier) {
                if (session.state === 'running' || session.state === 'permission_required') {
                    // A delayed running update for the previous turn does
                    // not prove the newly submitted turn has started.
                    // Codex reports pending input as busy before turn/start.
                    // That is not proof that this submission's turn started.
                    const started = session.turnId
                        ? session.turnId !== barrier.turnId
                        : !session.supportsSteer;
                    if (!barrier.sawRunning && started) {
                        const saved = commit(state => ({ ...state, barriers: { ...state.barriers, [sid]: { ...barrier, sawRunning: true } } }));
                        if (isPromise(saved)) void saved.catch(() => {});
                    }
                    continue;
                }
                if (!barrier.sawRunning && !((session.terminal || session.state === 'completed') && session.turnId && session.turnId !== barrier.turnId)) continue;
                const barriers = { ...snapshot.barriers };
                delete barriers[sid];
                const saved = commit(state => { const next = { ...state.barriers }; delete next[sid]; return { ...state, barriers: next }; });
                if (isPromise(saved)) { void saved.then(refresh, () => {}); continue; }
            }
            // The parent yielded its turn. A delegated worker never holds the composer queue.
            if (session.state !== 'idle' && session.state !== 'completed' && !isDelegationWait(session.state)) continue;
            if (locks.has(sid)) continue;
            const first = snapshot.messages.find(m => m.sessionId === sid && !m.manualRecovery);
            if (first?.status === 'queued') void dispatch(first, false);
        }
    }

    return {
        getSnapshot: () => snapshot,
        subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        refresh,
        restore(value: StagingSnapshot, availableBlobUris?: ReadonlySet<string>) {
            generation++;
            acceptedRecoveries.clear();
            snapshot = { ...value, messages: value.messages.map(message => recoveredMessage(message, availableBlobUris)) };
            for (const listener of listeners) listener();
        },
        preserveManualRecovery(message: Omit<StagedMessage, 'status'> & { manualRecovery: NonNullable<StagedMessage['manualRecovery']> }) {
            return commit(state => ({ ...state, messages: [...state.messages, { ...message, status: 'sending', deliveryUncertain: true }] }));
        },
        setOwnedRecoveryStatus(id: string, status: StagedMessage['status']) {
            return commit(state => ({ ...state, messages: state.messages.map(message => message.id === id && message.manualRecovery
                && !message.manualRecovery.accepted ? { ...message, status } : message) }));
        },
        /** Only a persisted SwitchJob may promote its own following input after
         * the daemon proved the target committed. Ordinary recoveries stay inert. */
        promoteOwnedRecovery(id: string, targetId: string, modeMeta: MessageModeMeta) {
            return afterCommit(commit(state => ({ ...state, messages: state.messages.map(message => {
                if (message.id !== id || !message.manualRecovery || message.manualRecovery.accepted || message.transportEnvelope) return message;
                const { manualRecovery: _recovery, deliveryUncertain: _uncertain, ...rest } = message;
                return { ...rest, sessionId: targetId, modeMeta, status: 'queued' as const };
            }) })), refresh);
        },
        acknowledgeManualRecovery(id: string) {
            if (!snapshot.messages.some(message => message.id === id && message.manualRecovery)) return;
            // ACK is monotonic even when a subsequent disk write fails. Late
            // false/unmount results cannot expose confirmed input for resending.
            acceptedRecoveries.add(id);
            snapshot = { ...snapshot, messages: snapshot.messages.map(message => message.id === id && message.manualRecovery
                ? { ...message, manualRecovery: { ...message.manualRecovery, accepted: true } } : message) };
            for (const listener of listeners) listener();
            return commit(state => state);
        },
        copyManualRecovery(id: string): StagedMessage | undefined {
            const message = snapshot.messages.find(message => message.id === id && message.manualRecovery
                && !message.manualRecovery.accepted && !acceptedRecoveries.has(id) && message.status === 'failed');
            // Editing gets its own values while the durable original stays
            // owned until the next explicit submission has a durable copy.
            return message ? JSON.parse(JSON.stringify(message)) : undefined;
        },
        settleManualRecovery(id: string, accepted: boolean) {
            return commit(state => ({ ...state, messages: accepted
                ? state.messages.filter(message => message.id !== id || !message.manualRecovery)
                : state.messages.map(message => message.id === id && message.manualRecovery && !message.manualRecovery.accepted && !acceptedRecoveries.has(id)
                    ? { ...message, status: 'failed', deliveryUncertain: true } : message) }));
        },
        enqueue(message: Omit<StagedMessage, 'status'>) {
            let retryFailedTurn = false;
            let duplicate = false;
            return afterCommit(commit(state => {
                // Idempotent by message.id so retrying an already-accepted first turn
                // never creates a duplicate queued entry (R3-P1-4).
                if (state.messages.some(m => m.id === message.id)) {
                    duplicate = true;
                    return state;
                }
                retryFailedTurn = deps.session(message.sessionId)?.state === 'failed'
                    && !state.messages.some(m => m.sessionId === message.sessionId && !m.manualRecovery) && !state.barriers[message.sessionId];
                return { ...state, messages: [...state.messages, { ...message, status: 'queued' }] };
            }), () => {
                if (duplicate) return;
                if (retryFailedTurn) { void dispatch({ ...message, status: 'queued' }, false); return; }
                refresh();
            });
        },
        remove(id: string) {
            const message = snapshot.messages.find(m => m.id === id && m.status !== 'sending');
            return afterCommit(commit(state => {
                const barriers = { ...state.barriers };
                const current = state.messages.find(m => m.id === id && m.status === 'failed');
                if (current && barriers[current.sessionId]?.messageId === id && !barriers[current.sessionId].sawRunning) delete barriers[current.sessionId];
                return { ...state, barriers, messages: state.messages.filter(m => m.id !== id || m.status === 'sending') };
            }), async () => {
                // This only retires already suspended local transport bytes.
                // Cleanup failure must not turn a durable UI removal into a retry.
                try { if (message) await deps.discard?.(message); } catch { /* suspended bytes remain inert */ }
                refresh();
            });
        },
        take(id: string) {
            let taken: StagedMessage | undefined;
            return afterCommit(commit(state => {
                taken = state.messages.find(m => m.id === id && m.status !== 'sending' && !m.manualRecovery);
                if (!taken) return state;
                const barriers = { ...state.barriers };
                if (taken.status === 'failed' && barriers[taken.sessionId]?.messageId === id && !barriers[taken.sessionId].sawRunning) delete barriers[taken.sessionId];
                return { ...state, barriers, messages: state.messages.filter(m => m.id !== id) };
            }), async () => {
                try { if (taken) await deps.discard?.(taken); } catch { /* return the user's recovered draft even if inert-byte cleanup failed */ }
                refresh(); return taken;
            });
        },
        steer(id: string) {
            const message = snapshot.messages.find(m => m.id === id);
            if (!message || message.status === 'sending' || message.attachmentsExpired || message.transportEnvelope || message.manualRecovery) return Promise.resolve();
            const session = deps.session(message.sessionId);
            // Commands execute between turns in the CLI. A queued command
            // must never be inserted into the current model turn as prose.
            if (message.text.trimStart().startsWith('/')
                && (session?.state === 'running' || session?.state === 'permission_required')) return Promise.resolve();
            return dispatch(message, session?.state === 'running' || session?.state === 'permission_required');
        },
        clear() {
            generation++;
            acceptedRecoveries.clear();
            return commit(() => ({ messages: [], barriers: {} }));
        },
    };
}
