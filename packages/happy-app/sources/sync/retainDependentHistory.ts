import { extractSessionHistoryDependencies, type PortableContextArchive, type SessionDependencyIndexEntry, type SessionDependencyPendingRow } from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { decodeBase64 } from '@/encryption/base64';
import {
    fetchDeletionPreflight,
    fetchPendingDependencyIndexPage,
    releaseDeletePlanDependencies,
    resolvePortableAttachmentDependencies,
    submitSessionDependencyIndex,
} from './apiSessionDependencies';
import { storage } from './storage';
import { sync } from './sync';
import { readFrozenPrefix } from './sessionContextHandoff';
import { retainPortableContextAttachments } from './retainPortableContextAttachments';
import {
    awaitPendingPortableForksForSources,
    hasActivePendingPortableForkForSources,
} from './portableForkRuntime';
import { MetadataSchema, type Metadata, type Session } from './storageTypes';

const MAX_PREFLIGHT_PASSES = 5;
const INDEX_BATCH_SIZE = 100;
const INDEX_BATCH_MAX_EDGES = 4000;
const DECRYPT_YIELD_INTERVAL = 16;

const identity = (metadata: Metadata | null | undefined) => JSON.stringify([
    metadata?.machineId, metadata?.path, metadata?.continuationOfSessionId,
    metadata?.portableContextBoundary, metadata?.portableContext,
    metadata?.portableContextAttachmentsRetained,
    metadata?.conversationRootSessionId, metadata?.portableFork,
    metadata?.hostPid, metadata?.portableContextAttachmentStorage,
]);
const sessionIdentity = (session: Session | undefined) => JSON.stringify([
    identity(session?.metadata), session?.active === true, session?.presence === 'online',
]);

function hasRetainedAttachmentsMarker(metadata: Metadata): boolean {
    const descriptor = metadata.portableContext;
    const marker = metadata.portableContextAttachmentsRetained;
    return Boolean(descriptor && marker && marker.snapshotId === descriptor.id && marker.sha256 === descriptor.sha256);
}

async function yieldBriefly(): Promise<void> {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
}

async function decryptPendingMetadata(
    row: SessionDependencyPendingRow,
    assertOwner: () => void,
): Promise<Metadata> {
    assertOwner();
    const encryption = sync.encryption;
    const existing = encryption.getSessionEncryption?.(row.id);
    if (existing) {
        let metadata: Metadata | null;
        try {
            metadata = await existing.createDetached().decryptMetadata(row.metadataVersion, row.metadata);
        } catch {
            throw new Error('dependent-history-catalog-unreadable');
        }
        assertOwner();
        if (!metadata) throw new Error('dependent-history-catalog-unreadable');
        return metadata;
    }
    let key: Uint8Array | null = null;
    if (row.dataEncryptionKey) {
        key = await encryption.decryptEncryptionKey(row.dataEncryptionKey);
        assertOwner();
        if (!key) throw new Error('dependent-history-catalog-unreadable');
    }
    const encryptor = await encryption.openEncryption(key);
    assertOwner();
    let decrypted: unknown;
    try {
        const encryptedData = decodeBase64(row.metadata, 'base64');
        const result = await encryptor.decrypt([encryptedData]);
        decrypted = result[0];
    } catch {
        throw new Error('dependent-history-catalog-unreadable');
    }
    assertOwner();
    const parsed = MetadataSchema.safeParse(decrypted);
    if (!parsed.success) throw new Error('dependent-history-catalog-unreadable');
    return parsed.data;
}

/**
 * Zero-knowledge incremental indexer for sessions whose current metadataVersion
 * has not been recorded in the server dependency registry yet. Decrypts only
 * lightweight metadata rows without writing to Zustand or persistent caches.
 */
async function indexPendingSessionDependencies(
    deleting: ReadonlySet<string>,
    assertOwner: () => void,
): Promise<'indexed' | 'unsupported'> {
    const seenIds = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    const batch: SessionDependencyIndexEntry[] = [];
    let batchEdges = 0;

    const flush = async () => {
        if (!batch.length) return;
        assertOwner();
        const payload = batch.splice(0, batch.length);
        batchEdges = 0;
        await submitSessionDependencyIndex(payload);
        assertOwner();
    };

    let processed = 0;
    const skipSingleDeletingTarget = deleting.size === 1;
    for (;;) {
        assertOwner();
        const page = await fetchPendingDependencyIndexPage({ ...(cursor ? { cursor } : {}), limit: 100 });
        assertOwner();
        if (page.kind === 'unsupported') return 'unsupported';
        if (page.sessions.some(row => seenIds.has(row.id))
            || new Set(page.sessions.map(row => row.id)).size !== page.sessions.length) {
            throw new Error('dependent-history-catalog-changed');
        }
        for (const row of page.sessions) {
            seenIds.add(row.id);
            // When deleting a single target, skipping it prevents corrupt metadata on
            // that target from blocking its own cleanup. For multi-session / grouped
            // deletions, sibling targets still exist when earlier DELETEs run and must
            // be indexed so the server's per-session DELETE fence accepts each step.
            if (skipSingleDeletingTarget && deleting.has(row.id)) continue;
            if (processed > 0 && processed % DECRYPT_YIELD_INTERVAL === 0) await yieldBriefly();
            const metadata = await decryptPendingMetadata(row, assertOwner);
            const dependencies = extractSessionHistoryDependencies(row.id, metadata);
            if (batch.length > 0 && (batch.length >= INDEX_BATCH_SIZE || batchEdges + dependencies.length > INDEX_BATCH_MAX_EDGES)) {
                await flush();
            }
            batch.push({
                sessionId: row.id,
                metadataVersion: row.metadataVersion,
                dependencies,
            });
            batchEdges += dependencies.length;
            processed++;
            if (batch.length >= INDEX_BATCH_SIZE || batchEdges >= INDEX_BATCH_MAX_EDGES) await flush();
        }
        await flush();
        if (!page.hasMore) return 'indexed';
        if (!page.nextCursor || cursors.has(page.nextCursor) || page.sessions.length === 0) {
            throw new Error('dependent-history-catalog-invalid-cursor');
        }
        cursor = page.nextCursor;
        cursors.add(cursor);
    }
}

async function preservePortableTargetAttachments(
    targetId: string,
    target: Session,
    deleting: ReadonlySet<string>,
    assertOwner: () => void,
    serverActive?: boolean,
): Promise<void> {
    const metadata = target.metadata;
    if (!metadata) throw new Error('dependent-history-catalog-unreadable');
    const descriptor = metadata.portableContext;
    if (!descriptor) throw new Error('dependent-history-target-changed');
    if (hasRetainedAttachmentsMarker(metadata)) return;
    if (!metadata.machineId) throw new Error('dependent-history-machine-unavailable');

    const targetIdentity = sessionIdentity(target);
    const assertCurrent = () => {
        assertOwner();
        if (sessionIdentity(storage.getState().sessions[targetId]) !== targetIdentity) {
            throw new Error('dependent-history-target-changed');
        }
    };
    const archive = await readFrozenPrefix(metadata.machineId, targetId, descriptor.sourceSessionId, assertCurrent, descriptor);
    assertCurrent();
    const items = archive.snapshot.items.map(item => ({
        ...item,
        attachments: (item.attachments ?? []).filter(attachment => {
            const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
            if (!deleting.has(locator.sessionId)) return false;
            // Explicit external locators cannot silently be rebound without
            // changing the frozen archive; fail closed rather than lose files.
            if (attachment.storage) throw new Error('dependent-history-external-storage');
            return true;
        }),
    }));
    const isLiveReceiver = target.active || serverActive === true || target.presence === 'online';
    if (items.some(item => item.attachments.length > 0) && isLiveReceiver) {
        const receiver = metadata.portableContextAttachmentStorage;
        if (!Number.isSafeInteger(metadata.hostPid) || (metadata.hostPid ?? 0) <= 0 || receiver?.version !== 1
            || receiver.hostPid !== metadata.hostPid) {
            throw new Error('dependent-history-worker-upgrade-required');
        }
    }
    const affected: PortableContextArchive = { ...archive, snapshot: { ...archive.snapshot, items } };
    await retainPortableContextAttachments(targetId, affected, assertCurrent);
    assertCurrent();
}

async function retainDependentHistoryLegacy(deleting: ReadonlySet<string>, assertOwner: () => void): Promise<void> {
    await awaitPendingPortableForksForSources(deleting);
    assertOwner();
    const catalogIds = await sync.refreshSessionCatalogForDeletion();
    assertOwner();
    const fingerprint = (ids: readonly string[]) => JSON.stringify([...ids].sort().map(id => [id, sessionIdentity(storage.getState().sessions[id])]));
    const catalogIdentity = fingerprint(catalogIds);
    for (const targetId of catalogIds) {
        if (deleting.has(targetId)) continue;
        const target = storage.getState().sessions[targetId];
        const metadata = target?.metadata;
        if (!metadata) throw new Error('dependent-history-catalog-unreadable');
        if (metadata.portableContextBoundary) continue;
        const descriptor = metadata.portableContext;
        if (!descriptor) {
            // Native forks have independent replayed logs. Only live legacy
            // continuation links depend on predecessor rows for text display.
            let parent = metadata.continuationOfSessionId;
            const visited = new Set([targetId]);
            while (parent) {
                if (deleting.has(parent)) throw new Error('dependent-history-snapshot-required');
                if (visited.has(parent)) throw new Error('dependent-history-invalid-lineage');
                visited.add(parent);
                const previous = storage.getState().sessions[parent]?.metadata;
                if (!previous || previous.portableContext || previous.portableContextBoundary) break;
                parent = previous.continuationOfSessionId;
            }
            continue;
        }
        if (!descriptor.heads.some(head => deleting.has(head.sessionId))) continue;
        await preservePortableTargetAttachments(targetId, target, deleting, assertOwner);
    }
    // A new/changed dependency observed while files were copied requires a new
    // preflight; never proceed based on an incomplete or stale sidebar cache.
    const latestIds = await sync.refreshSessionCatalogForDeletion();
    assertOwner();
    if (fingerprint(latestIds) !== catalogIdentity || hasActivePendingPortableForkForSources(deleting)) {
        throw new Error('dependent-history-catalog-changed');
    }
}

/**
 * Preserve dependent history before the first destructive action.
 *
 * Uses the server-side dependency registry for O(1) preflight and one-time
 * lightweight metadata-only backfill. Falls back to the legacy full-catalog
 * scan when connected to an older server that does not expose v3 dependency routes.
 */
export async function retainDependentHistory(deletingIds: readonly string[]): Promise<void> {
    const deleting = new Set(deletingIds);
    if (!deleting.size) return;
    const account = getRuntimeAccountSelection(), encryption = sync.encryption;
    const assertOwner = () => {
        assertAccountRuntime();
        if (account !== getRuntimeAccountSelection() || encryption !== sync.encryption) {
            throw new Error('dependent-history-owner-changed');
        }
    };

    for (let pass = 0; pass < MAX_PREFLIGHT_PASSES; pass++) {
        assertOwner();
        await awaitPendingPortableForksForSources(deleting);
        assertOwner();
        const preflight = await fetchDeletionPreflight([...deleting]);
        assertOwner();
        if (preflight.kind === 'unsupported') {
            await retainDependentHistoryLegacy(deleting, assertOwner);
            return;
        }
        if (preflight.hasPendingIndex) {
            const indexed = await indexPendingSessionDependencies(deleting, assertOwner);
            if (indexed === 'unsupported') {
                await retainDependentHistoryLegacy(deleting, assertOwner);
                return;
            }
            continue;
        }

        if (preflight.dependents.some(edge => edge.kind === 'live_continuation' || edge.kind === 'conversation_segment')) {
            throw new Error('dependent-history-snapshot-required');
        }

        const portableByTarget = new Map<string, { sourceIds: Set<string>; metadataVersion: number; active: boolean }>();
        for (const edge of preflight.dependents) {
            if (edge.kind !== 'portable_attachments') continue;
            let entry = portableByTarget.get(edge.dependentSessionId);
            if (!entry) {
                entry = { sourceIds: new Set(), metadataVersion: edge.dependentMetadataVersion, active: edge.dependentActive };
                portableByTarget.set(edge.dependentSessionId, entry);
            }
            entry.sourceIds.add(edge.sourceSessionId);
            if (edge.dependentActive) entry.active = true;
        }

        if (portableByTarget.size === 0) {
            if (hasActivePendingPortableForkForSources(deleting)) continue;
            return;
        }

        let targetChanged = false;
        for (const [targetId, info] of portableByTarget) {
            assertOwner();
            const hydrated = await sync.refreshConversationSession(targetId);
            assertOwner();
            if (!hydrated) {
                targetChanged = true;
                break;
            }
            const target = storage.getState().sessions[targetId];
            const metadata = target?.metadata;
            if (!metadata) throw new Error('dependent-history-catalog-unreadable');
            if (target.metadataVersion !== info.metadataVersion) {
                await submitSessionDependencyIndex([{
                    sessionId: targetId,
                    metadataVersion: target.metadataVersion,
                    dependencies: extractSessionHistoryDependencies(targetId, metadata),
                }]);
                assertOwner();
                targetChanged = true;
                break;
            }
            if (!metadata.portableContextBoundary) {
                await preservePortableTargetAttachments(targetId, target, deleting, assertOwner, info.active);
                assertOwner();
            }
            const resolved = await resolvePortableAttachmentDependencies({
                dependentSessionId: targetId,
                expectedMetadataVersion: target.metadataVersion,
                sourceSessionIds: [...info.sourceIds],
            });
            assertOwner();
            if (resolved.kind === 'stale') {
                targetChanged = true;
                break;
            }
        }
        if (!targetChanged) {
            if (hasActivePendingPortableForkForSources(deleting)) continue;
            return;
        }
    }

    throw new Error('dependent-history-catalog-changed');
}

/**
 * Release intra-group conversation_segment / portable_attachments edges once a
 * grouped conversation's durable delete plan is committed on its root.
 */
export async function releaseGroupedDeletePlan(
    rootSessionId: string,
    sessionIds: readonly string[],
    expectedRootMetadataVersion: number,
): Promise<
    | { kind: 'unsupported' }
    | { kind: 'released'; releasedCount: number }
    | { kind: 'conflict'; errorCode: string; dependentSessionIds?: string[] }
> {
    assertAccountRuntime();
    return releaseDeletePlanDependencies(rootSessionId, {
        expectedRootMetadataVersion,
        sessionIds: [...sessionIds],
    });
}
