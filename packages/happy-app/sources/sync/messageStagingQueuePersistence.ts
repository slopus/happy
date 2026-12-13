import { isAnnotation } from '@/components/annotations/annotationDraft';
import { AnnotationReviewSchema } from '@/components/annotations/annotationMessage';
import { isBringBackSnippet } from '@/components/sideChat/bringBackDraft';
import { purgeBringBackRetiredReceipts } from '@/components/sideChat/bringBackReceipts';
import { validComposerReference } from './composerReferences';
import { MMKV, flushDeviceStorageWrites, listDeviceStorageIds, addDeviceStorageString } from '@/persistence/deviceStorage';
import { v4 as uuid } from 'uuid';
import { accountStorageId, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import type { StagingSnapshot } from './messageStagingQueue';
import { clearStagedAttachments, deleteStagedAttachments } from './stagedAttachmentStorage';

let mmkv: MMKV | undefined;
let initialization: Promise<void> | undefined;
let namespace: string | undefined;
const index = new MMKV({ id: accountStorageId('message-staging-index')! });
function namespaces(): string[] {
    try {
        const value = JSON.parse(index.getString('namespaces') ?? '[]');
        return Array.isArray(value) ? value.filter(v => typeof v === 'string' && v.startsWith('message-staging-')) : [];
    } catch { return []; }
}

export async function clearMessageStagingStorage() {
    const scope = getRuntimeAccountSelection()?.scope;
    const suffix = scope && scope !== 'legacy' ? `-account-${scope}` : '';
    const authoritative = await listDeviceStorageIds('message-staging-', suffix);
    const names = [...new Set([...namespaces().map(name => accountStorageId(name)!), ...authoritative.filter(name => !name.startsWith('message-staging-index'))])];
    // Keep the namespace index until byte cleanup succeeds, so a failed logout
    // can retry rather than leaving inaccessible local originals behind.
    await clearStagedAttachments(names);
    for (const name of names) new MMKV({ id: name }).clearAll();
    index.clearAll();
    purgeBringBackRetiredReceipts();
    await flushDeviceStorageWrites();
}

export function getMessageStagingNamespace(): string {
    if (!namespace) throw new Error('Queue storage not ready');
    return namespace;
}

/** Shares the account/tab lease and logout cleanup with the ordinary queue. */
export function loadConversationSubmissionJobs(): unknown {
    const raw = mmkv?.getString('conversation-submission-jobs-v1');
    if (raw === undefined) return [];
    try { return JSON.parse(raw); } catch { throw new Error('Conversation submission journal requires recovery'); }
}
export async function saveConversationSubmissionJobs(value: unknown): Promise<void> {
    if (!mmkv) throw new Error('Queue storage not ready');
    mmkv.set('conversation-submission-jobs-v1', JSON.stringify(value));
    await flushDeviceStorageWrites(mmkv);
}

// Duplicate tabs inherit sessionStorage, but cannot inherit ownership of the
// original document's queue. Hold the Web Lock until the document is destroyed.
export function initializeMessageStagingPersistence(): Promise<void> {
    initialization ??= (async () => {
        let suffix = 'native';
        if (typeof window !== 'undefined' && typeof document !== 'undefined') {
            const key = 'paws-staging-tab';
            suffix = window.sessionStorage.getItem(key) || uuid();
            const claim = (id: string) => new Promise<boolean>((resolve, reject) => {
                void navigator.locks.request(accountStorageId(`message-staging-${id}`)!, { ifAvailable: true }, async lock => {
                    resolve(!!lock);
                    if (lock) await new Promise<void>(() => { /* document lifetime */ });
                }).catch(reject);
            });
            if (navigator.locks) {
                if (!await claim(suffix)) {
                    suffix = uuid();
                    if (!await claim(suffix)) throw new Error('Queue ownership unavailable');
                }
            } else {
                // Without Web Locks, never automatically replay a copied queue.
                suffix = uuid();
            }
            window.sessionStorage.setItem(key, suffix);
        }
        const name = `message-staging-${suffix}`;
        await addDeviceStorageString(index, 'namespaces', name);
        namespace = accountStorageId(name)!;
        mmkv = new MMKV({ id: namespace });
        await flushDeviceStorageWrites(index);
    })();
    return initialization;
}
export const messageStagingPersistence = {
    load(): StagingSnapshot {
        try {
            const value = JSON.parse(mmkv?.getString('queue-v1') ?? 'null');
            if (value && Array.isArray(value.messages) && value.barriers && typeof value.barriers === 'object'
                && !Array.isArray(value.barriers)
                && Object.values(value.barriers).every((b: any) => b && typeof b.sawRunning === 'boolean' && (b.turnId === undefined || typeof b.turnId === 'string')
                    && (b.messageId === undefined || typeof b.messageId === 'string')
                    && (b.motionProjectPath === undefined || typeof b.motionProjectPath === 'string'))
                && value.messages.every((m: any) => m && typeof m.id === 'string' && typeof m.sessionId === 'string'
                    && (m.preparedText === undefined || typeof m.preparedText === 'string') && typeof m.text === 'string' && (m.draftText === undefined || typeof m.draftText === 'string')
                    && (m.transportEnvelope === undefined || typeof m.transportEnvelope === 'string')
                    && (m.manualRecovery === undefined || (m.manualRecovery && m.manualRecovery.kind === 'conversation-switch'
                        && typeof m.manualRecovery.rootSessionId === 'string' && m.manualRecovery.rootSessionId.length > 0
                        && (m.manualRecovery.accepted === undefined || m.manualRecovery.accepted === true)))
                    && (m.displayText === undefined || typeof m.displayText === 'string')
                    && (m.expiredAttachmentIds === undefined || (Array.isArray(m.expiredAttachmentIds) && m.expiredAttachmentIds.every((id: unknown) => typeof id === 'string')))
                    && (m.annotations === undefined || (Array.isArray(m.annotations) && m.annotations.every(isAnnotation)))
                    && (m.annotationReview === undefined || AnnotationReviewSchema.safeParse(m.annotationReview).success)
                    && (m.literalAnnotationPrefix === undefined || typeof m.literalAnnotationPrefix === 'string')
                    && (m.literalDraft === undefined || typeof m.literalDraft === 'boolean')
                    && (m.referenceResolutionVersion === undefined || m.referenceResolutionVersion === 2)
                    && (m.composerReferences === undefined || (Array.isArray(m.composerReferences) && m.composerReferences.every(validComposerReference)))
                    && (m.bringBackSnippets === undefined || (Array.isArray(m.bringBackSnippets) && m.bringBackSnippets.every(isBringBackSnippet)))
                    && (m.fileReference === undefined || (m.fileReference && typeof m.fileReference.path === 'string' && typeof m.fileReference.hash === 'string' && (m.fileReference.quote === undefined || typeof m.fileReference.quote === 'string')))
                    && m.modeMeta && typeof m.modeMeta === 'object'
                    && ['queued', 'sending', 'failed'].includes(m.status)
                    && (m.attachments === undefined || (Array.isArray(m.attachments) && m.attachments.every((a: any) => a && typeof a.uri === 'string' && typeof a.id === 'string' && (a.stagingKey === undefined || typeof a.stagingKey === 'string')))))) {
                // Migrate legacy persisted annotated messages whose combined quoted text lived
                // in `text` without `literalAnnotationPrefix` so reload never feeds quoted
                // `<paws-context>` tags into the private-reference parser (R3-P0-5).
                const embedsAnnotationQuote = (m: any): boolean => {
                    if (m.manualRecovery || m.literalAnnotationPrefix !== undefined || !m.text) return false;
                    const quotes: string[] = [];
                    if (Array.isArray(m.annotations)) {
                        for (const item of m.annotations) if (typeof item?.quote === 'string' && item.quote.trim()) quotes.push(item.quote.trim());
                    }
                    if (Array.isArray(m.annotationReview?.items)) {
                        for (const item of m.annotationReview.items) if (typeof item?.quote === 'string' && item.quote.trim()) quotes.push(item.quote.trim());
                    }
                    return quotes.some(quote => m.text.includes(quote));
                };
                // Hold unversioned legacy pending rows containing `<paws-context>` for explicit
                // user review before preparation or delivery, since pre-v2 rows could mix typed
                // reference text with an intentional chip (V2R3-P0-2).
                const isAmbiguousLegacyReferenceRow = (m: any): boolean => (
                    !m.manualRecovery
                    && m.referenceResolutionVersion !== 2
                    && !m.literalDraft
                    && m.preparedText === undefined
                    && typeof m.text === 'string'
                    && m.text.includes('<paws-context')
                );
                return {
                    ...value,
                    messages: value.messages.map((m: any) => {
                        if (embedsAnnotationQuote(m)) {
                            return { ...m, text: '', literalAnnotationPrefix: m.text };
                        }
                        if (isAmbiguousLegacyReferenceRow(m)) {
                            return {
                                ...m,
                                status: 'failed' as const,
                                literalDraft: true,
                                draftText: m.draftText ?? m.text,
                                manualRecovery: {
                                    kind: 'conversation-switch' as const,
                                    rootSessionId: m.sessionId,
                                },
                            };
                        }
                        return m;
                    }),
                };
            }
        } catch { /* Start empty if the local cache is invalid. */ }
        return { messages: [], barriers: {} };
    },
    async save(snapshot: StagingSnapshot) {
        if (!mmkv) throw new Error('Queue storage not ready');
        const previous = messageStagingPersistence.load();
        mmkv.set('queue-v1', JSON.stringify(snapshot));
        await flushDeviceStorageWrites(mmkv);
        const retained = new Set(snapshot.messages.flatMap(message => message.attachments?.map(attachment => attachment.stagingKey) ?? []));
        const removed = previous.messages.flatMap(message => message.attachments?.filter(attachment => attachment.stagingKey && !retained.has(attachment.stagingKey)) ?? []);
        // The queue is committed before releasing its copies. A taken-back
        // message keeps its live URL for editing and gets fresh keys if requeued.
        if (removed.length) void deleteStagedAttachments(getMessageStagingNamespace(), removed).catch(() => {});
    },
};
