import * as React from 'react';
import type { HistoryViewportReader } from '@/sync/historyWindowPolicy';
import { useShallow } from 'zustand/react/shallow';
import { storage } from '@/sync/storage';
import { sync } from '@/sync/sync';
import { SessionRequestError } from '@/sync/sessionRequestError';
import { ensureSessionHydratedWithRetry } from '@/sync/ensureSessionHydratedWithRetry';
import { resolveConversationRootSessionId } from '@/sync/conversationSession';
import { accountRuntimeCurrent } from '@/auth/accountRuntime';
import { visibleContinuationIds, type ContinuationSection } from '@/components/continuationTranscript';
import {
    consumeCommittedForkArchive,
    getPendingPortableFork,
    hasCommittedForkArchive,
    subscribePendingPortableForks,
} from '@/sync/portableForkRuntime';
import { t } from '@/text';
import { isSideChatSession, type PortableContextArchive, type PortableContextItem } from '@slopus/happy-wire';
import type { FrozenAttachmentReader } from '@/sync/frozenContextAttachments';
import type { Message } from '@/sync/typesMessage';
import type { Metadata } from '@/sync/storageTypes';

const FROZEN_PAGE_SIZE = 200;
type FrozenPrefix = { ownerId: string; snapshotId: string; sha256: string; identity: string; encryption: unknown; items: PortableContextItem[]; count: number; attachments?: FrozenAttachmentReader };
const frozenIdentity = (metadata: Metadata | null | undefined): string => JSON.stringify([
    metadata?.machineId, metadata?.path, metadata?.portableFork, metadata?.parentSessionId,
    metadata?.continuationOfSessionId, metadata?.conversationRootSessionId, metadata?.portableContext,
]);

/** Historical tools are shown as evidence text, never restored as live approvals or calls. */
function frozenMessages(prefix: FrozenPrefix, createdAt: number): Message[] {
    return prefix.items.slice(-prefix.count).reverse().map(item => ({
        kind: item.role === 'user' ? 'user-text' as const : 'agent-text' as const,
        id: `frozen:${prefix.snapshotId}:${item.id}`, localId: null, createdAt, text: item.text,
    }));
}

/** Live segments retain their stores; independent conversations read their saved inherited prefix. */
export function useContinuationHistory(currentId: string, recoverOnConnect = false) {
    const [ids, setIds] = React.useState([currentId]);
    const [frozen, setFrozen] = React.useState<FrozenPrefix | null>(null);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [olderRetryable, setOlderRetryable] = React.useState(true);
    const busy = React.useRef<object | null>(null);
    const owner = React.useRef({ currentId, live: true });
    const failedRead = React.useRef<{
        connection: number;
        owner: typeof owner.current;
        encryption: typeof sync.encryption;
        id: string;
        identity: string;
        cursor: number | undefined | null;
        viewport?: HistoryViewportReader;
    } | null>(null);
    const pendingInitLoadedRef = React.useRef<string | null>(null);
    React.useEffect(() => {
        const token = { currentId, live: true }; owner.current = token;
        pendingInitLoadedRef.current = null;
        failedRead.current = null;
        setIds([currentId]); setFrozen(null); setError(null); setLoading(false); setOlderRetryable(true);
        return () => { token.live = false; };
    }, [currentId]);
    const snapshots = storage(useShallow(state => ids.map(id => state.sessionMessages[id])));
    const sessions = storage(useShallow(state => ids.map(id => state.sessions[id])));
    const pendingFork = React.useSyncExternalStore(
        subscribePendingPortableForks,
        () => getPendingPortableFork(currentId),
        () => null,
    );
    const windows = Object.fromEntries(ids.map((id, i) => [id, snapshots[i]]));
    const visibleIds = visibleContinuationIds(ids, windows);
    const visible = new Set(visibleIds);
    const sections: ContinuationSection[] = ids.flatMap((id, i) => visible.has(id)
        ? [{ id, metadata: sessions[i]?.metadata ?? null, messages: snapshots[i]?.messages ?? [] }] : []);
    const oldestId = ids.at(-1)!;
    const oldest = snapshots.at(-1);
    const oldestSession = sessions.at(-1);
    const oldestMetadata = oldestSession?.metadata;
    // Side chats retain portableContext for the model/CLI, while presenting a clean
    // transcript UI without fetching or rendering the parent's full history prefix.
    const cleanSideChat = isSideChatSession(oldestMetadata);
    const parentId = cleanSideChat ? undefined : oldestMetadata?.continuationOfSessionId;
    const portableFork = !cleanSideChat && oldestMetadata?.portableFork === 1;
    const logicalRootId = storage(state => resolveConversationRootSessionId(state.sessions, oldestId));
    // Each switched agent has a portable archive too. Only the logical root
    // owns an inherited prefix; intermediate agents must show their live chain.
    const frozenPrefix = !cleanSideChat && (portableFork || Boolean(oldestMetadata?.portableContext && logicalRootId === oldestId));
    const prefixCleared = Boolean(oldestMetadata?.portableContextBoundary);
    const snapshotId = oldestMetadata?.portableContext?.id;
    const identity = frozenIdentity(oldestMetadata);
    const currentFrozen = frozenPrefix && frozen?.ownerId === oldestId && frozen.snapshotId === snapshotId
        && frozen.sha256 === oldestMetadata?.portableContext?.sha256 && frozen.identity === identity
        && frozen.encryption === sync.encryption ? frozen : null;
    // Restored session pages can be readable before machines and the socket
    // hydrate. Machine publication follows initializeMachines; subscribe to
    // those real events instead of attempting RPC against an empty key map.
    const machineId = oldestMetadata?.machineId ?? '';
    const [machine, machinesStatus, socketStatus] = storage(useShallow(state => [
        state.machines[machineId], state.machinesStatus, state.socketStatus,
    ] as const));
    const machineReady = Boolean(machine && sync.encryption?.getMachineEncryption(machineId));
    const frozenRpcReady = machineReady && socketStatus === 'connected';
    const waitingForFrozenRpc = !frozenRpcReady && machinesStatus !== 'error' && socketStatus !== 'error'
        && (machinesStatus === 'loading' || socketStatus === 'connecting' || socketStatus === 'disconnected');
    const handoffDescriptor = frozenPrefix && !currentFrozen && !prefixCleared && parentId
        && oldestMetadata?.portableContext?.sourceSessionId === parentId
        && (!portableFork || oldestMetadata?.parentSessionId === parentId)
        ? oldestMetadata.portableContext : undefined;
    const hasHandoffArchive = Boolean(handoffDescriptor && hasCommittedForkArchive({
        targetSessionId: oldestId,
        descriptor: handoffDescriptor,
        sourceSessionId: parentId!,
        owner: sync.encryption,
    }));
    const connection = React.useRef({ connected: socketStatus === 'connected', generation: 0 });
    React.useEffect(() => {
        const connected = socketStatus === 'connected';
        if (connected && !connection.current.connected) connection.current.generation++;
        connection.current.connected = connected;
    }, [socketStatus]);
    const wasFrozenRpcReady = React.useRef(frozenRpcReady);
    const prevSnapshotId = React.useRef<string | undefined>(snapshotId);
    React.useEffect(() => {
        const recovered = !wasFrozenRpcReady.current && frozenRpcReady;
        wasFrozenRpcReady.current = frozenRpcReady;
        const snapshotCommitted = Boolean(snapshotId && snapshotId !== prevSnapshotId.current);
        prevSnapshotId.current = snapshotId;
        if ((recovered || snapshotCommitted || hasHandoffArchive) && frozenPrefix && !currentFrozen) setError(null);
    }, [frozenRpcReady, frozenPrefix, currentFrozen, snapshotId, hasHandoffArchive]);
    if (currentFrozen && !prefixCleared && oldest?.isLoaded && !oldest.hasMoreOlder) {
        const messages = frozenMessages(currentFrozen, oldestSession?.createdAt ?? 0);
        const key = `frozen:${oldestId}:${currentFrozen.snapshotId}`;
        sections.push({ id: key, metadata: null, messages, attachments: currentFrozen.attachments, reading: {
            key, read: () => Promise.resolve(null), save: () => {}, wireId: id => id,
            wireSeq: id => currentFrozen.items.find(item => `frozen:${currentFrozen.snapshotId}:${item.id}` === id)?.seq ?? null,
        } });
    } else if (!cleanSideChat && pendingFork && ids.length === 1 && !currentFrozen && !prefixCleared && !oldest?.hasMoreOlder && pendingFork.previewMessages.length > 0) {
        const key = `pending-fork:${currentId}`;
        sections.push({
            id: key,
            metadata: null,
            messages: pendingFork.previewMessages as Message[],
            reading: {
                key,
                read: () => Promise.resolve(null),
                save: () => {},
                wireId: id => id,
                wireSeq: () => null,
            },
        });
    }
    const newestId = visibleIds[0];
    const newest = windows[newestId];
    const run = async (
        action: (isCurrent: () => boolean) => Promise<void>,
        older?: { viewport?: HistoryViewportReader },
    ) => {
        const token = owner.current;
        if (busy.current === token || ids[0] !== currentId) return;
        const isCurrent = () => token.live && owner.current === token && accountRuntimeCurrent();
        if (!isCurrent()) return;
        failedRead.current = null;
        const attempt = recoverOnConnect && older && (!frozenPrefix || oldest?.hasMoreOlder) ? {
            connection: connection.current.generation, owner: token, encryption: sync.encryption,
            id: oldestId, identity, cursor: sync.getHistoryBoundarySeq(oldestId, 'older'), viewport: older.viewport,
        } : null;
        busy.current = token; setLoading(true); setError(null); setOlderRetryable(true);
        try { await action(isCurrent); }
        catch (e) {
            if (isCurrent()) {
                const reason = e instanceof Error ? e.message : '';
                const retryable = reason !== 'unavailable' && reason !== 'cycle'
                    && (!(e instanceof SessionRequestError) || e.retryable);
                if (retryable) failedRead.current = attempt;
                setOlderRetryable(retryable);
                setError(reason === 'unavailable' ? t('session.continueHistoryUnavailable')
                    : reason === 'cycle' ? t('session.continueCycle') : t('session.continueHistoryError'));
            }
        }
        finally { if (busy.current === token) busy.current = null; if (isCurrent()) setLoading(false); }
    };
    const loadOlder = (viewport?: HistoryViewportReader) => run(async isCurrent => {
        if (!oldest?.isLoaded) { await sync.ensureMessagesLoaded(oldestId); return; }
        if (oldest.hasMoreOlder) { await sync.loadOlderMessages(oldestId, viewport); return; }
        if (!parentId || prefixCleared) return;
        if (frozenPrefix) {
            const descriptor = oldestMetadata?.portableContext;
            if (!oldestMetadata?.machineId || !snapshotId || !descriptor
                || (portableFork && oldestMetadata.parentSessionId !== parentId) || descriptor.sourceSessionId !== parentId) throw new Error('unreadable');
            if (currentFrozen) {
                setFrozen({ ...currentFrozen, count: Math.min(currentFrozen.items.length, currentFrozen.count + FROZEN_PAGE_SIZE) });
                return;
            }
            const machineId = oldestMetadata.machineId, path = oldestMetadata.path, encryption = sync.encryption;
            const assertCurrent = () => {
                const state = storage.getState(), metadata = state.sessions[oldestId]?.metadata;
                if (!isCurrent() || sync.encryption !== encryption || !metadata
                    || (metadata.portableFork !== 1 && resolveConversationRootSessionId(state.sessions, oldestId) !== oldestId)
                    || frozenIdentity(metadata) !== identity || metadata.machineId !== machineId
                    || metadata.path !== path || metadata.continuationOfSessionId !== parentId
                    || (metadata.portableFork === 1 && metadata.parentSessionId !== parentId)
                    || metadata.portableContext?.sourceSessionId !== parentId || metadata.portableContextBoundary) throw new Error('unreadable');
            };
            const handedOff = consumeCommittedForkArchive({
                targetSessionId: oldestId,
                descriptor,
                sourceSessionId: parentId,
                owner: encryption,
            });
            let archive: PortableContextArchive;
            if (handedOff) {
                assertCurrent();
                archive = handedOff;
            } else {
                if (waitingForFrozenRpc) return;
                if (!frozenRpcReady) throw new Error('unreadable');
                const { readFrozenPrefix } = await import('@/sync/sessionContextHandoff');
                assertCurrent();
                archive = await readFrozenPrefix(machineId, oldestId, parentId, assertCurrent, descriptor);
                assertCurrent();
            }
            if (archive.snapshot.id !== snapshotId) throw new Error('unreadable');
            let attachments: FrozenAttachmentReader | undefined;
            if (archive.snapshot.items.some(item => item.attachments?.length)) {
                const { createFrozenAttachmentReader } = await import('@/sync/frozenContextAttachments');
                assertCurrent();
                attachments = createFrozenAttachmentReader(oldestId, archive, assertCurrent);
            }
            setFrozen({ ownerId: oldestId, snapshotId, sha256: descriptor.sha256, identity, encryption, items: archive.snapshot.items, count: FROZEN_PAGE_SIZE, attachments });
            return;
        }
        if (ids.includes(parentId)) throw new Error('cycle');
        if (!await ensureSessionHydratedWithRetry(parentId, isCurrent)) {
            if (!isCurrent()) return;
            throw new Error(await sync.checkSessionExists(parentId) ? 'missing' : 'unavailable');
        }
        if (!isCurrent()) return;
        await sync.ensureMessagesLoaded(parentId);
        if (!isCurrent()) return;
        if (!storage.getState().sessionMessages[parentId]?.isLoaded) {
            throw new Error(await sync.checkSessionExists(parentId) ? 'unreadable' : 'unavailable');
        }
        if (storage.getState().sessionMessages[parentId]?.hasMoreNewer) await sync.jumpToLatestMessages(parentId);
        if (isCurrent()) setIds(previous => previous.includes(parentId) ? previous : [...previous, parentId]);
    }, { viewport });

    // A live parent can fail independently of the current session. Replay
    // only that read on a new connection, including a late offline rejection.
    // Frozen archives already have their own encryption/readiness transition.
    React.useEffect(() => {
        const read = failedRead.current;
        if (!recoverOnConnect || !error || loading || !read || socketStatus !== 'connected'
            || read.connection === connection.current.generation) return;
        failedRead.current = null;
        if (read.owner !== owner.current || !read.owner.live || read.encryption !== sync.encryption
            || read.id !== oldestId || read.identity !== identity || prefixCleared
            || read.cursor !== sync.getHistoryBoundarySeq(oldestId, 'older')
            || storage.getState().currentViewingSessionId !== currentId) return;
        void loadOlder(read.viewport);
    }, [currentId, error, loading, socketStatus, recoverOnConnect, oldestId, identity, prefixCleared]);
    // An empty fresh session still immediately shows the saved conversation.
    React.useEffect(() => {
        if (!loading && ids.length === 1 && !oldest?.isLoaded && pendingFork && !error && pendingInitLoadedRef.current !== currentId) {
            pendingInitLoadedRef.current = currentId;
            void loadOlder();
            return;
        }
        if (!loading && ids.length === 1 && oldest?.isLoaded && !oldest.hasMoreOlder && parentId && !error && !prefixCleared
            && (!frozenPrefix || (!currentFrozen && (hasHandoffArchive || !waitingForFrozenRpc)))) void loadOlder();
    }, [currentId, oldest?.isLoaded, oldest?.hasMoreOlder, parentId, identity, snapshotId, prefixCleared, frozenPrefix, ids.length, error, loading, frozenRpcReady, waitingForFrozenRpc, hasHandoffArchive, pendingFork]);
    const loadNewer = (viewport?: HistoryViewportReader) => run(async () => { await sync.loadNewerMessages(newestId, viewport); });
    const jumpLatest = () => run(async isCurrent => {
        await sync.jumpToLatestMessages(currentId);
        if (isCurrent()) setIds([currentId]);
    });
    return { sections, loadOlder, loadNewer, jumpLatest,
        hasMoreOlder: !oldest?.isLoaded || !!oldest.hasMoreOlder || Boolean(parentId && !prefixCleared
            && (!frozenPrefix || !currentFrozen || currentFrozen.count < currentFrozen.items.length)),
        hasMoreNewer: !!newest?.hasMoreNewer,
        isAtLatest: newestId === currentId && newest?.isAtLatest !== false,
        olderCursor: `${oldestId}:${sync.getHistoryBoundarySeq(oldestId, 'older') ?? ''}:${currentFrozen?.count ?? ''}`,
        newerCursor: `${newestId}:${sync.getHistoryBoundarySeq(newestId, 'newer') ?? ''}`,
        loading: loading || Boolean(frozenPrefix && !currentFrozen && !prefixCleared && parentId
            && oldest?.isLoaded && !oldest.hasMoreOlder && !hasHandoffArchive && waitingForFrozenRpc),
        olderRetryable, olderError: error ?? oldest?.olderError ?? null,
        olderErrorMessage: error ?? (oldest?.olderError ? t('session.continueHistoryError') : null),
        newerError: newest?.newerError ?? null,
    };
}
