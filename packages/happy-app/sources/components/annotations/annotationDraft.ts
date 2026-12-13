import type { FileReference } from '../fileWorkspace/context';

/** Persisted offsets refer to rendered text, never Markdown source offsets. */
export type MessageAnnotation = Readonly<{
    id: string;
    revision: number;
    messageId: string;
    file?: FileReference;
    quote: string;
    anchorText: string;
    start: number;
    end: number;
    comment: string;
    context?: { before: string; after: string };
}>;
export type AnnotationSelection = Omit<MessageAnnotation, 'id' | 'revision' | 'comment'>;
export const EMPTY_ANNOTATIONS: readonly MessageAnnotation[] = Object.freeze([]);

export function fileAnnotationLabel(file: FileReference): string {
    return file.path.split('/').slice(-2).join('/');
}

/** Revision-bound identity prevents highlights moving to a different file or version. */
export function fileAnnotationSourceId(file: FileReference): string {
    return 'workspace-file:' + JSON.stringify([file.path, file.hash]);
}
function isFileReference(value: unknown): value is FileReference {
    if (!value || typeof value !== 'object') return false;
    const file = value as FileReference;
    return typeof file.path === 'string' && !!file.path && typeof file.hash === 'string' && !!file.hash
        && (file.artifact === undefined || (!!file.artifact && ['workspaceId', 'artifactId', 'expectedRevision'].every(key =>
            typeof file.artifact![key as keyof NonNullable<FileReference['artifact']>] === 'string')
            && (file.artifact.versionId === undefined || typeof file.artifact.versionId === 'string')));
}
export function isAnnotation(value: unknown): value is MessageAnnotation {
    if (!value || typeof value !== 'object') return false;
    const a = value as MessageAnnotation;
    return ['id', 'messageId', 'quote', 'anchorText', 'comment'].every(key => typeof a[key as keyof MessageAnnotation] === 'string')
        && !!a.id && !!a.messageId && !!a.quote.trim() && !!a.anchorText
        && (a.file === undefined || (isFileReference(a.file) && a.messageId === fileAnnotationSourceId(a.file)))
        && (a.context === undefined || (!!a.context && typeof a.context.before === 'string' && typeof a.context.after === 'string'))
        && Number.isSafeInteger(a.revision) && a.revision >= 0
        && Number.isSafeInteger(a.start) && a.start >= 0
        && Number.isSafeInteger(a.end) && a.end > a.start;
}

type DeferredMutation =
    | { kind: 'add'; item: MessageAnnotation }
    | { kind: 'update'; id: string; comment: string }
    | { kind: 'remove'; id: string }
    | { kind: 'restore'; items: readonly MessageAnnotation[] }
    | { kind: 'clearSubmitted'; submitted: readonly MessageAnnotation[] };

function applyMutation(items: readonly MessageAnnotation[], op: DeferredMutation): readonly MessageAnnotation[] {
    switch (op.kind) {
        case 'add': {
            if (items.some(a => a.id === op.item.id
                || (a.messageId === op.item.messageId && a.start === op.item.start && a.end === op.item.end && a.anchorText === op.item.anchorText))) {
                return items;
            }
            return [...items, op.item];
        }
        case 'update':
            return items.map(a => a.id === op.id ? { ...a, comment: op.comment, revision: a.revision + 1 } : a);
        case 'remove':
            return items.filter(a => a.id !== op.id);
        case 'restore': {
            const ids = new Set(items.map(a => a.id));
            const missing = op.items.filter(a => {
                if (ids.has(a.id)) return false;
                ids.add(a.id);
                return true;
            });
            return missing.length ? [...items, ...missing] : items;
        }
        case 'clearSubmitted': {
            const versions = new Map(op.submitted.map(a => [a.id, a.revision]));
            return items.filter(a => versions.get(a.id) !== a.revision);
        }
    }
}

/** Storage is injected so account isolation, failed writes and reloads can be tested. */
export function createAnnotationDraftStore(deps: {
    read: (sessionId: string) => string | undefined;
    write: (sessionId: string, value: string) => void;
    writeBatch?: (
        entries: ReadonlyArray<{ sessionId: string; value: string }>,
        options?: { beforeCommit?: () => boolean },
    ) => Promise<void>;
    newId: () => string;
    isCurrent?: () => boolean;
}) {
    const sessions = new Map<string, readonly MessageAnnotation[]>();
    const listeners = new Set<() => void>();
    const current = () => deps.isCurrent?.() !== false;
    let transferTail: Promise<unknown> = Promise.resolve();
    // Keys actively awaiting an atomic batch write; sync mutations on these keys
    // update in-memory state immediately and replay durably once the batch settles
    // so neither destination additions nor source removals can race or be overwritten.
    const activeTransferKeys = new Set<string>();
    const deferredMutations = new Map<string, DeferredMutation[]>();

    const notify = () => listeners.forEach(listener => listener());
    const getSnapshot = (sessionId: string): readonly MessageAnnotation[] => {
        if (!current()) return EMPTY_ANNOTATIONS;
        if (!sessions.has(sessionId)) {
            let annotations: readonly MessageAnnotation[] = EMPTY_ANNOTATIONS;
            try {
                const parsed = JSON.parse(deps.read(sessionId) ?? 'null');
                if (parsed?.version === 1 && Array.isArray(parsed.items) && parsed.items.every(isAnnotation)
                    && new Set(parsed.items.map((a: MessageAnnotation) => a.id)).size === parsed.items.length) annotations = parsed.items;
            } catch { /* Corrupt local caches do not prevent opening the conversation. */ }
            sessions.set(sessionId, annotations);
        }
        return sessions.get(sessionId)!;
    };
    const commit = (sessionId: string, items: readonly MessageAnnotation[], deferredOp?: DeferredMutation) => {
        if (!current()) throw new Error('Account changed; reload required');
        if (deferredOp && activeTransferKeys.has(sessionId)) {
            const queue = deferredMutations.get(sessionId) ?? [];
            queue.push(deferredOp);
            deferredMutations.set(sessionId, queue);
            sessions.set(sessionId, items);
            notify();
            return;
        }
        // A failed save must not replace the last durable draft in the view.
        deps.write(sessionId, JSON.stringify({ version: 1, items }));
        sessions.set(sessionId, items);
        notify();
    };

    const replayDeferredForKey = (sessionId: string, baseItems: readonly MessageAnnotation[]): readonly MessageAnnotation[] => {
        const queued = deferredMutations.get(sessionId);
        deferredMutations.delete(sessionId);
        if (!queued || queued.length === 0) {
            sessions.set(sessionId, baseItems);
            return baseItems;
        }
        let next = baseItems;
        for (const op of queued) {
            next = applyMutation(next, op);
        }
        if (current()) {
            try {
                deps.write(sessionId, JSON.stringify({ version: 1, items: next }));
            } catch {
                // Keep replayed state visible in memory; storage error status is observed by persistence layer.
            }
            sessions.set(sessionId, next);
        }
        return next;
    };

    return {
        getSnapshot,
        subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
        add(sessionId: string, selection: AnnotationSelection, comment = '') {
            const items = getSnapshot(sessionId);
            const existing = items.find(a => a.messageId === selection.messageId && a.start === selection.start
                && a.end === selection.end && a.anchorText === selection.anchorText);
            if (existing) return existing;
            const item: MessageAnnotation = { ...selection, comment, id: deps.newId(), revision: 0 };
            if (!isAnnotation(item)) throw new Error('Invalid annotation selection');
            commit(sessionId, [...items, item], { kind: 'add', item });
            return item;
        },
        update(sessionId: string, id: string, comment: string) {
            const items = getSnapshot(sessionId);
            if (!items.some(a => a.id === id)) return;
            commit(sessionId, items.map(a => a.id === id ? { ...a, comment, revision: a.revision + 1 } : a), { kind: 'update', id, comment });
        },
        remove(sessionId: string, id: string) {
            commit(sessionId, getSnapshot(sessionId).filter(a => a.id !== id), { kind: 'remove', id });
        },
        /** Atomically move selected annotations from one session/draft key to another.
         * Persists destination before source so a write error never drops drafts. */
        transfer(fromSessionId: string, toSessionId: string, ids: readonly string[]): readonly MessageAnnotation[] {
            if (!current()) throw new Error('Account changed; reload required');
            if (!ids.length || fromSessionId === toSessionId) return EMPTY_ANNOTATIONS;
            const idSet = new Set(ids);
            const fromItems = getSnapshot(fromSessionId);
            const moving = fromItems.filter(a => idSet.has(a.id));
            if (!moving.length) return EMPTY_ANNOTATIONS;
            const remaining = fromItems.filter(a => !idSet.has(a.id));
            const toItems = getSnapshot(toSessionId);
            const existingToIds = new Set(toItems.map(a => a.id));
            const nextToItems = [...toItems, ...moving.filter(a => !existingToIds.has(a.id))];
            deps.write(toSessionId, JSON.stringify({ version: 1, items: nextToItems }));
            try {
                deps.write(fromSessionId, JSON.stringify({ version: 1, items: remaining }));
            } catch (error) {
                // Roll back destination persistence best-effort so annotations are never duplicated on reload.
                try { deps.write(toSessionId, JSON.stringify({ version: 1, items: toItems })); } catch { /* best-effort rollback */ }
                throw error;
            }
            sessions.set(toSessionId, nextToItems);
            sessions.set(fromSessionId, remaining);
            notify();
            return moving;
        },
        /**
         * Durably moves annotations across two keys inside a single atomic storage batch.
         * Concurrent sync edits/additions on either key are buffered and replayed cleanly
         * on top of the committed outcome so no annotation is lost or duplicated.
         */
        transferAtomic(
            fromSessionId: string,
            toSessionId: string,
            ids: readonly string[],
            options?: { beforeWrite?: () => boolean },
        ): Promise<readonly MessageAnnotation[]> {
            const run = async (): Promise<readonly MessageAnnotation[]> => {
                if (!current()) throw new Error('Account changed; reload required');
                if (!ids.length || fromSessionId === toSessionId) return EMPTY_ANNOTATIONS;
                // Revalidate endpoints right before the actual serialized write so a
                // parent/child execution switch or launch lock acquired while queued
                // never writes to stale endpoints (V2R2-P1-4).
                if (options?.beforeWrite && !options.beforeWrite()) return EMPTY_ANNOTATIONS;
                const idSet = new Set(ids);
                const fromItems = getSnapshot(fromSessionId);
                const moving = fromItems.filter(a => idSet.has(a.id));
                if (!moving.length) return EMPTY_ANNOTATIONS;
                const remaining = fromItems.filter(a => !idSet.has(a.id));
                const toItems = getSnapshot(toSessionId);
                const existingToIds = new Set(toItems.map(a => a.id));
                const nextToItems = [...toItems, ...moving.filter(a => !existingToIds.has(a.id))];
                const toPayload = JSON.stringify({ version: 1, items: nextToItems });
                const fromPayload = JSON.stringify({ version: 1, items: remaining });

                if (deps.writeBatch) {
                    activeTransferKeys.add(fromSessionId);
                    activeTransferKeys.add(toSessionId);
                    try {
                        // Carry endpoint validation all the way into the storage queue and IDB
                        // transaction before either put commits (V2R3-P1-8).
                        await deps.writeBatch([
                            { sessionId: toSessionId, value: toPayload },
                            { sessionId: fromSessionId, value: fromPayload },
                        ], options?.beforeWrite ? { beforeCommit: options.beforeWrite } : undefined);
                    } catch (error) {
                        activeTransferKeys.delete(fromSessionId);
                        activeTransferKeys.delete(toSessionId);
                        const hadDeferred = deferredMutations.has(fromSessionId) || deferredMutations.has(toSessionId);
                        replayDeferredForKey(toSessionId, toItems);
                        replayDeferredForKey(fromSessionId, fromItems);
                        if (hadDeferred) notify();
                        if (error instanceof Error && error.name === 'BatchValidationAbortedError') {
                            return EMPTY_ANNOTATIONS;
                        }
                        throw error;
                    }
                    activeTransferKeys.delete(fromSessionId);
                    activeTransferKeys.delete(toSessionId);
                    if (!current()) {
                        deferredMutations.delete(fromSessionId);
                        deferredMutations.delete(toSessionId);
                        throw new Error('Account changed; reload required');
                    }
                    // Route any deferred edits/removals made to moved annotations on the source key
                    // onto the destination key so in-flight edits to moved items are never lost (R3-P0-1).
                    const movedIdSet = new Set(moving.map(item => item.id));
                    const rawFromDeferred = deferredMutations.get(fromSessionId);
                    if (rawFromDeferred && rawFromDeferred.length > 0) {
                        const stayOnFrom: DeferredMutation[] = [];
                        const forwardToDest: DeferredMutation[] = [];
                        for (const op of rawFromDeferred) {
                            if ((op.kind === 'update' || op.kind === 'remove') && movedIdSet.has(op.id)) {
                                forwardToDest.push(op);
                            } else if (op.kind === 'clearSubmitted') {
                                const movedSubmitted = op.submitted.filter(item => movedIdSet.has(item.id));
                                const remainingSubmitted = op.submitted.filter(item => !movedIdSet.has(item.id));
                                if (movedSubmitted.length > 0) forwardToDest.push({ kind: 'clearSubmitted', submitted: movedSubmitted });
                                if (remainingSubmitted.length > 0) stayOnFrom.push({ kind: 'clearSubmitted', submitted: remainingSubmitted });
                            } else {
                                stayOnFrom.push(op);
                            }
                        }
                        if (stayOnFrom.length > 0) deferredMutations.set(fromSessionId, stayOnFrom);
                        else deferredMutations.delete(fromSessionId);
                        if (forwardToDest.length > 0) {
                            const existingToDeferred = deferredMutations.get(toSessionId) ?? [];
                            deferredMutations.set(toSessionId, [...forwardToDest, ...existingToDeferred]);
                        }
                    }
                    replayDeferredForKey(toSessionId, nextToItems);
                    replayDeferredForKey(fromSessionId, remaining);
                    notify();
                    return moving;
                }

                // Synchronous fallback when no async batch backend is injected (e.g. native / sync tests).
                deps.write(toSessionId, toPayload);
                try {
                    deps.write(fromSessionId, fromPayload);
                } catch (error) {
                    try { deps.write(toSessionId, JSON.stringify({ version: 1, items: toItems })); } catch { /* best-effort rollback */ }
                    throw error;
                }
                sessions.set(toSessionId, nextToItems);
                sessions.set(fromSessionId, remaining);
                notify();
                return moving;
            };
            const op = transferTail.then(run, run);
            transferTail = op.catch(() => {});
            return op;
        },
        restore(sessionId: string, submitted: readonly MessageAnnotation[]) {
            if (!submitted.every(isAnnotation)) throw new Error('Invalid annotations');
            const items = getSnapshot(sessionId);
            const ids = new Set(items.map(a => a.id));
            const missing = submitted.filter(a => {
                if (ids.has(a.id)) return false;
                ids.add(a.id);
                return true;
            });
            if (missing.length) commit(sessionId, [...items, ...missing], { kind: 'restore', items: missing });
        },
        clearSubmitted(sessionId: string, submitted: readonly MessageAnnotation[]) {
            const versions = new Map(submitted.map(a => [a.id, a.revision]));
            const currentItems = getSnapshot(sessionId);
            const items = currentItems.filter(a => versions.get(a.id) !== a.revision);
            if (items.length !== currentItems.length) {
                // The queue already accepted this snapshot. Retire it in memory
                // even if local persistence fails, so another click cannot resend
                // it. The caller reports that a refresh may restore the old cache.
                try { commit(sessionId, items, { kind: 'clearSubmitted', submitted }); }
                catch (error) {
                    if (current()) {
                        sessions.set(sessionId, items);
                        notify();
                    }
                    throw error;
                }
            }
        },
    };
}

export type AnnotationPromptLabels = { intro: string; annotation: string; quote: string; comment: string; explain: string; additional: string; fileInstructions?: string; fileReview?: string };

/** Formats ONLY the quoted annotation sections (without trailing user text) so quotes can be sent strictly after composer reference resolution. */
export function formatAnnotationContextOnly(
    items: readonly MessageAnnotation[],
    labels: AnnotationPromptLabels,
    includeFileContext = true,
    numberById?: ReadonlyMap<string, number>,
): string {
    if (!items.length) return '';
    // Keep file and message annotation headings strictly unambiguous so a mixed
    // file + message submission never emits two `Annotation 1` headings (V2R3-P2-4).
    let fileSeq = 0;
    let messageSeq = 0;
    const sections = items.map((a) => {
        const headingLabel = a.file
            ? `${labels.annotation} F${++fileSeq}`
            : `${labels.annotation} ${numberById?.get(a.id) ?? (++messageSeq)}`;
        return `${headingLabel}${a.file ? (includeFileContext ? '\n[Workspace file annotation]\n' + JSON.stringify({ ...a.file, renderedStart: a.start, renderedEnd: a.end, ...(a.context ? { context: a.context } : {}) }) : '\n' + fileAnnotationLabel(a.file)) : ''}\n${labels.quote}\n${a.quote.split('\n').map(line => '> ' + line).join('\n')}\n\n${labels.comment}\n${a.comment.trim() || (a.file ? labels.fileReview ?? labels.explain : labels.explain)}`;
    });
    return [labels.intro, includeFileContext && items.some(a => a.file) ? labels.fileInstructions : '', ...sections].filter(Boolean).join('\n\n');
}

export function formatAnnotatedMessage(
    text: string,
    items: readonly MessageAnnotation[],
    labels: AnnotationPromptLabels,
    includeFileContext = true,
    numberById?: ReadonlyMap<string, number>,
): string {
    if (!items.length) return text;
    // Context precedes the free text so an attached /command is not accidentally
    // interpreted as a CLI command with the annotation payload as arguments.
    const prefix = formatAnnotationContextOnly(items, labels, includeFileContext, numberById);
    return [prefix, text.trim() ? `${labels.additional}\n${text}` : ''].filter(Boolean).join('\n\n');
}
