import type { PortableContextArchive } from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { storage } from './storage';
import { sync } from './sync';
import { readFrozenPrefix } from './sessionContextHandoff';
import { retainPortableContextAttachments } from './retainPortableContextAttachments';
import type { Metadata, Session } from './storageTypes';

const identity = (metadata: Metadata | null | undefined) => JSON.stringify([
    metadata?.machineId, metadata?.path, metadata?.continuationOfSessionId,
    metadata?.portableContextBoundary, metadata?.portableContext,
    metadata?.conversationRootSessionId, metadata?.portableFork,
    metadata?.hostPid, metadata?.portableContextAttachmentStorage,
]);
const sessionIdentity = (session: Session | undefined) => JSON.stringify([
    identity(session?.metadata), session?.active === true, session?.presence === 'online',
]);

/** Preserve legacy manifest-only originals before the first destructive action.
 * Copies use deterministic target keys, so old immutable archives can find them
 * without changing their bound hash. New archives already own their originals. */
export async function retainDependentHistory(deletingIds: readonly string[]): Promise<void> {
    const deleting = new Set(deletingIds);
    if (!deleting.size) return;
    const account = getRuntimeAccountSelection(), encryption = sync.encryption;
    const assertOwner = () => {
        assertAccountRuntime();
        if (account !== getRuntimeAccountSelection() || encryption !== sync.encryption) throw new Error('dependent-history-owner-changed');
    };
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
        if (!metadata.machineId) throw new Error('dependent-history-machine-unavailable');
        const targetIdentity = sessionIdentity(target);
        const assertCurrent = () => {
            assertOwner();
            if (sessionIdentity(storage.getState().sessions[targetId]) !== targetIdentity) throw new Error('dependent-history-target-changed');
        };
        const archive = await readFrozenPrefix(metadata.machineId, targetId, descriptor.sourceSessionId, assertCurrent, descriptor);
        assertCurrent();
        const items = archive.snapshot.items.map(item => ({ ...item, attachments: (item.attachments ?? []).filter(attachment => {
            const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
            if (!deleting.has(locator.sessionId)) return false;
            // Explicit external locators cannot silently be rebound without
            // changing the frozen archive; fail closed rather than lose files.
            if (attachment.storage) throw new Error('dependent-history-external-storage');
            return true;
        }) }));
        if (items.some(item => item.attachments.length > 0) && (target.active || target.presence === 'online')) {
            const receiver = metadata.portableContextAttachmentStorage;
            if (!Number.isSafeInteger(metadata.hostPid) || (metadata.hostPid ?? 0) <= 0 || receiver?.version !== 1
                || receiver.hostPid !== metadata.hostPid) throw new Error('dependent-history-worker-upgrade-required');
        }
        const affected: PortableContextArchive = { ...archive, snapshot: { ...archive.snapshot, items } };
        await retainPortableContextAttachments(targetId, affected, assertCurrent);
        assertCurrent();
    }
    // A new/changed dependency observed while files were copied requires a new
    // preflight; never proceed based on an incomplete or stale sidebar cache.
    const latestIds = await sync.refreshSessionCatalogForDeletion();
    assertOwner();
    if (fingerprint(latestIds) !== catalogIdentity) throw new Error('dependent-history-catalog-changed');
}
