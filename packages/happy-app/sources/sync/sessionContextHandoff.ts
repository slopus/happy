import { digestStringAsync, CryptoDigestAlgorithm, randomUUID } from 'expo-crypto';
import { PortableContextArchiveSchema, PortableContextDescriptorSchema, type PortableArchiveRead, type PortableContextArchive, type PortableContextDescriptor, type PortableContextHead, type SideChatMetadata } from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { storage } from './storage';
import { sync } from './sync';
import { apiSocket } from './apiSocket';
import { prepareArchiveRead } from './prepareArchiveRead';
import { sessionUpdateMetadata } from './ops';
import { assertPortableContextSourceScope, buildPortableContextPreview, truncatePortableForkArchive, type PortableForkBoundary } from './portableContext';
import type { Metadata } from './storageTypes';
import { hasConversationClaim, resolveConversationRootSessionId } from './conversationSession';
import { uploadPortableContextChunks } from './uploadPortableContextChunks';
import {
    canDecodePortableContextGzip,
    decodePortableContextDownload,
    encodePortableContextUpload,
    type PortableContextDownloadEncoding,
} from './portableContextEncoding';
import {
    awaitPendingPortableFork,
    clearCommittedForkArchive,
    seedCommittedForkArchive,
} from './portableForkRuntime';
import { attachmentLocatorKey, retainPortableContextAttachments } from './retainPortableContextAttachments';

export { assertPortableContextSourceScope, buildPortableContextPreview } from './portableContext';
export type PreparedSessionContinuationContext = {
    context: string; archive: PortableContextArchive; sha256: string;
    assertCurrent: () => void; assertIdentityCurrent: () => void; verifyCurrent: () => Promise<void>;
    /** Locator keys already verified as permanently unavailable from deleted legacy ancestors. */
    unavailableLegacyAttachments?: ReadonlySet<string>;
};

/** Wire parsing may reorder object properties; segment identity and bounds must match. */
function sameHistoryHeads(actual: PortableContextHead[], expected: PortableContextHead[]): boolean {
    return actual.length === expected.length && actual.every((head, index) => {
        const other = expected[index];
        return head.sessionId === other.sessionId && head.afterSeq === other.afterSeq && head.throughSeq === other.throughSeq;
    });
}

/** Independent source reads share a small request budget. A failed operation
 * drains its started reads before its caller can retry or publish anything. */
async function mapLiveSegments<T, R>(items: readonly T[], read: (item: T) => Promise<R>, assertCurrent: () => void): Promise<R[]> {
    assertCurrent();
    const results: R[] = new Array(items.length);
    let next = 0;
    let failure: { error: unknown } | undefined;
    const worker = async () => {
        while (!failure) {
            try {
                assertCurrent();
                const index = next++;
                if (index >= items.length) return;
                results[index] = await read(items[index]);
                assertCurrent();
            } catch (error) { failure ??= { error }; }
        }
    };
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
    assertCurrent();
    if (failure) throw failure.error;
    return results;
}

/** Cached pointers are a prefetch hint only. Incomplete hints retain serial
 * discovery; the authoritative archive walk below always uses fresh metadata. */
function cachedLiveLineage(id: string): string[] | undefined {
    const sessions = storage.getState().sessions;
    const source = sessions[id]?.metadata;
    if (!source) return;
    const claims = Object.values(sessions).filter(session => session.metadata?.conversationActiveSessionId === id);
    if (claims.length > 1) return;
    const rootId = source.conversationRootSessionId ?? claims[0]?.id ?? id;
    const ids: string[] = [];
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current && seen.size < 1000 && !seen.has(current)) {
        const metadata: Metadata | null | undefined = sessions[current]?.metadata;
        if (!metadata) return;
        seen.add(current); ids.push(current);
        if (metadata.portableContextBoundary || current === rootId) return ids;
        current = metadata.continuationOfSessionId;
    }
}

/** Read the immutable inherited prefix, not the parent's later live history. */
export async function readFrozenPrefix(machineId: string, rootId: string, predecessor: string, assertCurrent: () => void,
    expectedDescriptor?: PortableContextDescriptor): Promise<PortableContextArchive> {
    const expected = expectedDescriptor ? PortableContextDescriptorSchema.parse(expectedDescriptor) : undefined;
    const acceptEncoding: PortableContextDownloadEncoding | undefined = canDecodePortableContextGzip() ? 'gzip-base64' : undefined;
    let offset = 0;
    const chunks: string[] = [];
    let descriptor: PortableContextDescriptor | undefined;
    let encoding: PortableContextDownloadEncoding | undefined;
    let sawEncoding = false;
    let archiveRead: PortableArchiveRead | undefined;
    for (;;) {
        const page = await apiSocket.machineRPC<{ success: boolean; chunk?: string; nextTextOffset?: number | null;
            descriptor?: PortableContextDescriptor; encoding?: unknown; archiveStorageScope?: unknown }, object>(machineId, 'read-conversation-context', {
            sourceSessionId: rootId,
            textOffset: offset,
            ...(acceptEncoding ? { acceptEncoding } : {}),
            ...(archiveRead ? { archiveRead } : {}),
        });
        assertCurrent();
        // Only an explicit first-page cache miss can request a scoped read.
        // Never fall back on a malformed, cleared or partially read archive.
        if (page?.success === false && offset === 0 && !archiveRead && expected?.sourceSessionId === predecessor
            && typeof page.archiveStorageScope === 'string') {
            archiveRead = await prepareArchiveRead(machineId, rootId, expected, page.archiveStorageScope, assertCurrent);
            assertCurrent();
            continue;
        }
        if (!page?.success || typeof page.chunk !== 'string') throw new Error('portable-context-inherited-history-unavailable');
        const pageEncoding = page.encoding === undefined ? undefined : page.encoding === 'gzip-base64' ? 'gzip-base64' : null;
        if (pageEncoding === null || (pageEncoding === 'gzip-base64' && !acceptEncoding)) {
            throw new Error('portable-context-invalid-inherited-page');
        }
        if (!sawEncoding) {
            encoding = pageEncoding;
            sawEncoding = true;
        } else if (pageEncoding !== encoding) {
            throw new Error('portable-context-invalid-inherited-page');
        }
        const parsed = PortableContextDescriptorSchema.safeParse(page.descriptor);
        if (!parsed.success || (expected && (parsed.data.id !== expected.id || parsed.data.sha256 !== expected.sha256
                || parsed.data.sourceSessionId !== expected.sourceSessionId || parsed.data.rootSessionId !== expected.rootSessionId
                || !sameHistoryHeads(parsed.data.heads, expected.heads)))
            || (descriptor && JSON.stringify(descriptor) !== JSON.stringify(parsed.data))
            || (page.nextTextOffset !== null && (!Number.isSafeInteger(page.nextTextOffset)
                || page.nextTextOffset !== offset + page.chunk.length || page.nextTextOffset <= offset))) throw new Error('portable-context-invalid-inherited-page');
        descriptor = parsed.data;
        chunks.push(page.chunk);
        if (page.nextTextOffset === null) break;
        offset = page.nextTextOffset!;
    }
    const joined = chunks.join('');
    const text = encoding ? await decodePortableContextDownload(joined, encoding) : joined;
    if (encoding) assertCurrent();
    const sha256 = await digestStringAsync(CryptoDigestAlgorithm.SHA256, text);
    assertCurrent();
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new Error('portable-context-invalid-inherited-history'); }
    const parsed = PortableContextArchiveSchema.safeParse(value);
    if (!parsed.success || sha256 !== descriptor!.sha256 || parsed.data.snapshot.id !== descriptor!.id
        || parsed.data.snapshot.sourceSessionId !== predecessor
        || !sameHistoryHeads(parsed.data.snapshot.heads, descriptor!.heads)) throw new Error('portable-context-invalid-inherited-history');
    return parsed.data;
}

/** Read every live logical segment and reuse any independent branch's frozen prefix. */
export async function prepareSessionContinuationContext(
    id: string,
    options?: { boundary?: PortableForkBoundary; sideChat?: { parentSessionId: string; throughSeq: number } },
): Promise<PreparedSessionContinuationContext> {
    assertAccountRuntime();
    const account = getRuntimeAccountSelection(), encryption = sync.encryption;
    const assertOwner = () => {
        assertAccountRuntime();
        if (getRuntimeAccountSelection() !== account || sync.encryption !== encryption) throw new Error('portable-context-owner-changed');
    };
    await awaitPendingPortableFork(id);
    assertOwner();
    assertPortableContextSourceScope(storage.getState().sessions[id]?.metadata);
    // Only the active segment can grow. Keep strict tail checks on all ancestors.
    const readSegment = (sourceId: string) => sourceId === id && options?.sideChat
        ? sync.readPortableContextSegment(sourceId, options.sideChat.throughSeq)
        : sync.readPortableContextSegment(sourceId);
    const cachedIds = cachedLiveLineage(id);
    const prefetched = cachedIds ? await mapLiveSegments(cachedIds, async value => {
        try { return { status: 'fulfilled' as const, value: await readSegment(value) }; }
        catch (reason) { return { status: 'rejected' as const, reason }; }
    }, assertOwner) : undefined;
    assertOwner();
    // A stale hint can include ancestors no longer in the freshly read chain.
    // Drain their reads, but adopt failures/identity guards only for sources
    // the authoritative walk actually selects. Global owner guards still bind
    // the entire operation, including speculative reads that were discarded.
    const available = new Map(cachedIds?.map((sourceId, index) => [sourceId, prefetched![index]] as const));
    const segments: Awaited<ReturnType<typeof sync.readPortableContextSegment>>[] = [];
    const seen = new Set<string>();
    let current: string | undefined = id;
    let rootSessionId = id;
    let machineId: string | undefined;
    let path: string | undefined;
    let inheritedFrom: string | undefined;
    while (current) {
        if (seen.has(current) || seen.size >= 1000) throw new Error('portable-context-invalid-lineage');
        seen.add(current);
        const speculative = available.get(current);
        if (speculative?.status === 'rejected') throw speculative.reason;
        const segment = speculative?.status === 'fulfilled' ? speculative.value : await readSegment(current);
        assertOwner(); segment.assertCurrent();
        const metadata: Metadata | null | undefined = storage.getState().sessions[current]?.metadata;
        if (!metadata?.machineId || !metadata.path) throw new Error('portable-context-source-unavailable');
        assertPortableContextSourceScope(metadata);
        if (current === id) {
            const claims = Object.values(storage.getState().sessions).filter(session => session.metadata?.conversationActiveSessionId === id);
            if (claims.length > 1) throw new Error('portable-context-ambiguous-conversation');
            rootSessionId = metadata.conversationRootSessionId ?? claims[0]?.id ?? id;
            machineId = metadata.machineId; path = metadata.path;
        } else if (metadata.machineId !== machineId || metadata.path !== path) throw new Error('portable-context-lineage-mismatch');
        segments.push(segment);
        if (segment.boundary) break;
        if (current === rootSessionId) {
            inheritedFrom = metadata.continuationOfSessionId;
            if (inheritedFrom && seen.has(inheritedFrom)) throw new Error('portable-context-invalid-lineage');
            break;
        }
        if (!metadata.continuationOfSessionId) throw new Error('portable-context-incomplete-conversation');
        current = metadata.continuationOfSessionId;
    }
    const resolvedRoot = resolveConversationRootSessionId(storage.getState().sessions, id);
    if ((!resolvedRoot && hasConversationClaim(storage.getState().sessions, id)) || (resolvedRoot && resolvedRoot !== rootSessionId)) throw new Error('portable-context-ambiguous-conversation');
    const assertCurrent = () => {
        assertOwner();
        segments.forEach(segment => segment.assertCurrent());
        if (options?.sideChat) {
            const root = storage.getState().sessions[rootSessionId]?.metadata;
            if (rootSessionId !== options.sideChat.parentSessionId || !root || root.conversationSwitch || root.conversationDeletePlan
                || (root.conversationActiveSessionId ?? rootSessionId) !== id) throw new Error('portable-context-source-changed');
        }
    };
    const assertIdentityCurrent = () => { assertOwner(); segments.forEach(segment => segment.assertIdentityCurrent()); };
    const verifyCurrent = async () => {
        assertCurrent();
        await mapLiveSegments(segments, segment => segment.verifyCurrent(), assertCurrent);
        assertCurrent();
    };
    assertCurrent();
    const rootMetadata = storage.getState().sessions[rootSessionId]?.metadata;
    const expectedPrefixDescriptor = rootMetadata?.portableContext?.sourceSessionId === inheritedFrom
        ? rootMetadata?.portableContext : undefined;
    const inherited = inheritedFrom
        ? await readFrozenPrefix(machineId!, rootSessionId, inheritedFrom, assertCurrent, expectedPrefixDescriptor)
        : undefined;
    // Legacy archives retain original provenance only. Their owner can already
    // hold deterministic protected copies after the original session is gone.
    // Bind those locators before exporting to another independent destination,
    // without rewriting the owner's immutable archive or its bound hash.
    // If an older ancestor was already permanently deleted before retention
    // existed, degrade only those proven-deleted legacy attachments instead of
    // blocking the entire fork/continuation.
    const unavailableLegacyAttachments = new Set<string>();
    const verifiedDeletedLegacySources = new Map<string, boolean>();
    const inheritedHeadIds = new Set(inherited?.snapshot.heads.map(head => head.sessionId) ?? []);
    const isDeletedLegacySource = async (sourceSessionId: string, errorMessage: string): Promise<boolean> => {
        assertCurrent();
        if (errorMessage !== 'Session not found' || sourceSessionId === rootSessionId
            || seen.has(sourceSessionId) || !inheritedHeadIds.has(sourceSessionId)) {
            return false;
        }
        if (typeof sync.refreshConversationSession !== 'function' || typeof sync.isSessionConfirmedDeleted !== 'function') {
            return false;
        }
        const rootAlive = await sync.refreshConversationSession(rootSessionId);
        assertCurrent();
        if (!rootAlive) return false;
        const cachedDecision = verifiedDeletedLegacySources.get(sourceSessionId);
        if (cachedDecision !== undefined) return cachedDecision;
        let deleted = false;
        try {
            deleted = await sync.isSessionConfirmedDeleted(sourceSessionId);
        } catch {
            assertCurrent();
            return false;
        }
        assertCurrent();
        verifiedDeletedLegacySources.set(sourceSessionId, deleted);
        return deleted;
    };
    const prefix = inherited
        ? await retainPortableContextAttachments(rootSessionId, inherited, assertCurrent, {
            unavailableKeys: unavailableLegacyAttachments,
            onMissingLegacySource: isDeletedLegacySource,
        })
        : undefined;
    assertCurrent();
    const ordered = [...segments].reverse();
    const heads = [...(prefix?.snapshot.heads ?? []), ...ordered.map(segment => segment.head)];
    if (new Set(heads.map(head => head.sessionId)).size !== heads.length) throw new Error('portable-context-invalid-lineage');
    const snapshot: PortableContextArchive['snapshot'] = {
        version: 1, id: randomUUID(), rootSessionId, sourceSessionId: id, heads,
        items: [...(prefix?.snapshot.items ?? []), ...ordered.flatMap(segment => segment.items)],
    };
    const archive: PortableContextArchive = { snapshot, blobKeys: { ...prefix?.blobKeys } };
    for (const segment of segments) {
        if (segment.blobKey && segment.items.some(item => item.attachments?.some(file => file.encrypted))) archive.blobKeys[segment.head.sessionId] = segment.blobKey;
    }
    const finalArchive = options?.boundary ? truncatePortableForkArchive(archive, options.boundary) : archive;
    const sha256 = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify(finalArchive));
    assertCurrent();
    return {
        context: buildPortableContextPreview(finalArchive.snapshot), archive: finalArchive, sha256, assertCurrent, assertIdentityCurrent, verifyCurrent,
        ...(unavailableLegacyAttachments.size ? { unavailableLegacyAttachments } : {}),
    };
}

/** Wait for a real MCP-ready capability event; never probe an old worker with fallback text. */
async function awaitPortableContextCapability(id: string, assertCurrent: () => void): Promise<void> {
    const check = () => { assertCurrent(); return storage.getState().sessions[id]?.metadata?.portableContextProtocol === 1; };
    if (check()) return;
    await new Promise<void>((resolve, reject) => {
        let unsubscribe = () => {};
        const timer = setTimeout(() => { unsubscribe(); reject(new Error('portable-context-worker-upgrade-required')); }, 20_000);
        const onChange = () => {
            try { if (!check()) return; clearTimeout(timer); unsubscribe(); resolve(); }
            catch (error) { clearTimeout(timer); unsubscribe(); reject(error); }
        };
        unsubscribe = storage.subscribe(onChange);
        onChange();
    });
}

/** Commit a complete encrypted archive before persisting its model-visible reference. */
export async function attachSessionContinuationContext(targetId: string, sourceId: string, prepared: PreparedSessionContinuationContext,
    options?: {
        portableFork?: { forkedFromMessageId?: string };
        sideChat?: SideChatMetadata;
        forkPermissionMode?: string | null;
        assertCurrent?: () => void;
        seedUiHandoff?: boolean;
    }): Promise<{ archive: PortableContextArchive; descriptor: PortableContextDescriptor }> {
    const initialTarget = storage.getState().sessions[targetId];
    if (!initialTarget?.metadata || prepared.archive.snapshot.sourceSessionId !== sourceId) throw new Error('portable-context-target-unavailable');
    const owner = sync.encryption;
    const shouldSeedUiHandoff = options?.seedUiHandoff ?? Boolean(options?.portableFork);
    const account = shouldSeedUiHandoff ? getRuntimeAccountSelection() : null;
    const assertCurrent = () => {
        prepared.assertCurrent();
        options?.assertCurrent?.();
        const target = storage.getState().sessions[targetId];
        if (!target?.metadata || target.metadata.machineId !== initialTarget.metadata!.machineId || target.metadata.path !== initialTarget.metadata!.path
            || target.metadata.hostPid !== initialTarget.metadata!.hostPid
            || target.metadata.portableContextBoundary || target.metadata.conversationDeletePlan
            || target.metadata.conversationSwitch || target.metadata.conversationActiveSessionId !== undefined
            || ['archived', 'archiveRequested'].includes(target.metadata.lifecycleState ?? '')) throw new Error('portable-context-target-changed');
    };
    await prepared.verifyCurrent();
    await awaitPortableContextCapability(targetId, assertCurrent);
    const unavailable = prepared.unavailableLegacyAttachments;
    const hasRetainableAttachments = prepared.archive.snapshot.items.some(item => (item.attachments ?? []).some(attachment => {
        const locator = attachment.storage ?? { sessionId: attachment.sourceSessionId, ref: attachment.ref };
        return !unavailable?.has(attachmentLocatorKey(locator.sessionId, locator.ref));
    }));
    const receiver = storage.getState().sessions[targetId]?.metadata;
    if (hasRetainableAttachments && (receiver?.portableContextAttachmentStorage?.version !== 1
        || receiver.portableContextAttachmentStorage.hostPid !== receiver.hostPid)) {
        throw new Error('portable-context-worker-upgrade-required');
    }
    const archive = await retainPortableContextAttachments(targetId, prepared.archive, assertCurrent,
        unavailable?.size ? { skipKeys: unavailable } : undefined);
    const text = JSON.stringify(archive);
    const sha256 = archive === prepared.archive ? prepared.sha256 : await digestStringAsync(CryptoDigestAlgorithm.SHA256, text);
    const targetMetadata = storage.getState().sessions[targetId]?.metadata;
    const transport = await encodePortableContextUpload(text, targetMetadata?.portableContextCompression?.gzip === true
        && targetMetadata.portableContextCompression.hostPid === targetMetadata.hostPid);
    assertCurrent();
    const snapshotId = prepared.archive.snapshot.id;
    const chunks = await uploadPortableContextChunks(transport.text, async (index, chunk) => {
        const result = await apiSocket.sessionRPC<{ success: boolean }, object>(targetId, 'portable-context-upload', {
            action: 'append', snapshotId, index, chunk,
        });
        if (!result?.success) throw new Error('portable-context-upload-failed');
    }, assertCurrent);
    const result = await apiSocket.sessionRPC<{ success: boolean; descriptor?: PortableContextDescriptor }, object>(targetId, 'portable-context-upload', {
        action: 'commit', snapshotId, chunks, sha256,
        ...(transport.encoding ? { encoding: transport.encoding } : {}),
    });
    assertCurrent();
    const descriptor = PortableContextDescriptorSchema.parse(result?.descriptor);
    if (!result.success || descriptor.id !== snapshotId || descriptor.sha256 !== sha256
        || descriptor.rootSessionId !== prepared.archive.snapshot.rootSessionId || descriptor.sourceSessionId !== sourceId
        || !sameHistoryHeads(descriptor.heads, prepared.archive.snapshot.heads)) throw new Error('portable-context-commit-unconfirmed');
    await prepared.verifyCurrent();
    assertCurrent();
    const target = storage.getState().sessions[targetId];
    if (!target?.metadata) throw new Error('portable-context-target-unavailable');
    if (shouldSeedUiHandoff) {
        // Seed before sessionUpdateMetadata so an early WebSocket update-session
        // broadcast still hits the one-shot UI handoff without re-downloading.
        seedCommittedForkArchive({
            targetSessionId: targetId,
            descriptor,
            archive,
            owner,
            byteLength: text.length,
            isCurrent: () => {
                try { assertAccountRuntime(); } catch { return false; }
                if (sync.encryption !== owner || getRuntimeAccountSelection() !== account) return false;
                const liveTarget = storage.getState().sessions[targetId];
                return Boolean(liveTarget?.metadata && !liveTarget.metadata.portableContextBoundary && !liveTarget.metadata.conversationDeletePlan);
            },
        });
    }
    try {
        const updated = await sessionUpdateMetadata(targetId, target.metadata, target.metadataVersion, metadata => {
            assertCurrent();
            if (metadata.portableContextBoundary) throw new Error('portable-context-target-changed');
            const rawSideChat = options?.sideChat ? (metadata.sideChat ?? options.sideChat) : undefined;
            const readySideChat = rawSideChat
                ? (() => {
                    const { preparing: _preparing, ...rest } = rawSideChat;
                    return rest;
                })()
                : undefined;
            return { ...metadata, continuationOfSessionId: sourceId, continuationContext: prepared.context, portableContext: descriptor,
                portableContextAttachmentsRetained: { snapshotId: descriptor.id, sha256: descriptor.sha256 },
                ...(readySideChat ? { sideChat: readySideChat } : {}),
                ...(options?.forkPermissionMode ? { forkPermissionMode: options.forkPermissionMode } : {}),
                ...(options?.portableFork ? { portableFork: 1 as const, parentSessionId: sourceId,
                    ...(options.portableFork.forkedFromMessageId ? { forkedFromMessageId: options.portableFork.forkedFromMessageId } : {}) } : {}) };
        });
        assertCurrent();
        const live = storage.getState().sessions[targetId];
        if (!live) throw new Error('portable-context-target-unavailable');
        if (live.metadataVersion <= updated.version) storage.getState().applySessions([{ ...live, metadata: updated.metadata, metadataVersion: updated.version }]);
    } catch (error) {
        if (shouldSeedUiHandoff) clearCommittedForkArchive(targetId, descriptor.id);
        throw error;
    }
    return { archive, descriptor };
}
