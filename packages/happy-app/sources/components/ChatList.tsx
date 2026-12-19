import type { ReplyAgentRelay } from '@/utils/replyAgentRelay';
import type { HistoryViewportReader } from '@/sync/historyWindowPolicy';
import * as React from 'react';
import { useContinuationHistory } from '@/hooks/useContinuationHistory';
import { composeContinuationItems } from './continuationTranscript';
import { transcriptViewportRange } from './transcriptViewportRange';
import { itemMessages } from './transcriptReading';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useHeaderHeight } from '@/utils/responsive';
import { useLocalSetting, useProfile, useSession, useSessionMessages, useSetting } from '@/sync/storage';
import { getPendingPortableFork, subscribePendingPortableForks } from '@/sync/portableForkRuntime';
import { sync } from '@/sync/sync';
import type { Session } from '@/sync/storageTypes';
import { isSessionTurnActive } from '@/hooks/useGroupedMessages';
import { useSessionQuickActions } from '@/hooks/useSessionQuickActions';
import { ChatFooter } from './ChatFooter';
import { ConversationTranscript } from './ConversationTranscript';
import { getAvatarUrl } from '@/sync/profile';
import type { TranscriptReadingAdapter } from './transcriptReading';
import { useSessionTextPreviews } from '@/sync/sessionTextStream';
import { selectVisibleTextPreviews } from './sessionTextPreviewProjection';
import { StreamingTextPreviews } from './StreamingTextPreviews';
import type { Message } from '@/sync/typesMessage';
import { TranscriptReadOnlyContext, TranscriptRestrictedContentContext } from './TranscriptReadOnlyContext';

type ChatListProps = { session: Session; activity?: React.ReactNode; replyAgentRelay?: ReplyAgentRelay; followLatestRequest?: number; desktopMainWidth?: number; turnAvatar?: { id: string; imageUrl: string | null; thumbhash?: string | null } };
function useTurnAvatar(desktopMainWidth?: number) {
    const desktopSkinId = useLocalSetting('desktopSkinId');
    const profile = useProfile();
    return Platform.OS === 'web' && desktopSkinId !== 'default' && (desktopMainWidth ?? 0) >= 920
        ? { id: profile.id, imageUrl: getAvatarUrl(profile), thumbhash: profile.avatar?.thumbhash }
        : undefined;
}

export const ChatList = React.memo((props: ChatListProps) => {
    const turnAvatar = useTurnAvatar(props.desktopMainWidth);
    const pendingPortableFork = React.useSyncExternalStore(
        subscribePendingPortableForks,
        () => getPendingPortableFork(props.session.id),
        () => null,
    );
    const childProps = { ...props, turnAvatar };
    return (props.session.metadata?.continuationOfSessionId || pendingPortableFork)
        ? <ContinuationChatList key={props.session.id} {...childProps} /> : <SingleSessionChatList {...childProps} />;
});

/** Application-owned histories use the same transcript without session RPC or a composer. */
export const ReadOnlyChatList = React.memo((props: {
    scopeId: string;
    messages: Message[];
    currentTurnActive: boolean;
    desktopMainWidth?: number;
}) => {
    const turnAvatar = useTurnAvatar(props.desktopMainWidth);
    const safeArea = useSafeAreaInsets();
    const groupToolCalls = useSetting('groupToolCalls');
    return <TranscriptReadOnlyContext.Provider value={true}><TranscriptRestrictedContentContext.Provider value={true}>
        <ConversationTranscript
            key={props.scopeId}
            browserProgressScope={props.scopeId}
            // Native keeps its normal inverted scroll/follow behavior. Align a
            // short, read-only history to the visual top instead of the bottom.
            contentContainerStyle={Platform.OS === 'web' ? { paddingBottom: safeArea.bottom }
                : { flexGrow: 1, justifyContent: 'flex-end', paddingTop: safeArea.bottom }}
            metadata={null}
            messages={props.messages}
            turnAvatar={turnAvatar}
            groupToolCalls={groupToolCalls}
            currentTurnActive={props.currentTurnActive}
            showMessageActions={Platform.OS === 'web'}
            visualTop={<View style={{ height: 16 }} />}
            visualBottom={<ChatFooter />}
        />
    </TranscriptRestrictedContentContext.Provider></TranscriptReadOnlyContext.Provider>;
});

const EMPTY_MESSAGES: readonly Message[] = [];

/** Subscribe to streaming previews at the transcript leaf so high-frequency tokens do not re-render ConversationTranscript. */
function SessionStreamingTextPreviews(props: {
    sessionId: string;
    isAtLatest: boolean;
    messages: readonly Message[];
}) {
    const textPreviews = useSessionTextPreviews(props.sessionId);
    const visibleTextPreviews = React.useMemo(
        () => selectVisibleTextPreviews(props.sessionId, props.isAtLatest, props.messages, textPreviews),
        [props.sessionId, props.isAtLatest, props.messages, textPreviews],
    );
    return <StreamingTextPreviews previews={visibleTextPreviews} />;
}

const ContinuationChatList = React.memo((props: ChatListProps) => {
    const history = useContinuationHistory(props.session.id, Platform.OS !== 'web');
    const session = useSession(props.session.id) ?? props.session;
    const groupToolCalls = useSetting('groupToolCalls');
    const { canFork, forkFromMessage, forkingFromMessageId } = useSessionQuickActions(session);
    const sections = history.sections.map(section => ({ ...section, reading: section.reading ?? {
        key: section.id, read: () => Promise.resolve(null), save: () => {},
        wireId: (id: string) => sync.getMessageWireId(section.id, id),
        wireSeq: (id: string) => sync.getMessageWireSeq(section.id, id),
        blockKey: (id: string) => sync.getMessageWireBlockKey(section.id, id),
    } }));
    const messages = history.sections.flatMap(section => section.messages);
    const currentSessionMessages = React.useMemo(
        () => history.sections.find(section => section.id === props.session.id)?.messages ?? EMPTY_MESSAGES,
        [history.sections, props.session.id],
    );
    const items = React.useMemo(() => composeContinuationItems(sections, props.session.id,
        groupToolCalls, isSessionTurnActive(session)), [sections, props.session.id, groupToolCalls, session]);
    return <ConversationTranscript replyAgentRelay={history.isAtLatest ? props.replyAgentRelay : undefined} sessionId={props.session.id} metadata={session.metadata}
        turnAvatar={props.turnAvatar}
        registerLiveHistoryStart={sync.registerLiveHistoryStart}
        messages={messages} scopedItems={items} groupToolCalls={groupToolCalls}
        scopedViewport={(visible, direction) => {
            const section = direction === 'older' ? sections.at(-1) : sections[0];
            if (!section) return undefined;
            return transcriptViewportRange(section.messages, visible.filter(item => item.source?.sessionId === section.id).flatMap(itemMessages),
                section.reading.wireSeq, { oldestSeq: sync.getHistoryBoundarySeq(section.id, 'older'), newestSeq: sync.getHistoryBoundarySeq(section.id, 'newer') });
        }}
        showMessageActions canEditLatestUserMessage={history.isAtLatest && !session.thinking}
        hasPendingPermission={Boolean(session.agentState?.requests && Object.keys(session.agentState.requests).length)}
        onEditUserMessage={async (id, text) => { await sync.sendMessage(session.id, text, { source: 'chat', editedFromMessageId: id }); }}
        onForkFromMessage={canFork ? (messageId, rewindPointId, messageText, retainSelectedTurn, messageCreatedAt, excludeSelectedPrompt) => {
            forkFromMessage({ messageId, rewindPointId, messageText, retainSelectedTurn, messageCreatedAt: messageCreatedAt ?? 0, excludeSelectedPrompt });
        } : undefined} forkingFromMessageId={forkingFromMessageId}
        currentTurnActive={history.isAtLatest && isSessionTurnActive(session)}
        followLatestRequest={props.followLatestRequest}
        onLoadOlder={history.loadOlder} onLoadNewer={history.loadNewer}
        hasMoreOlder={history.hasMoreOlder} hasMoreNewer={history.hasMoreNewer}
        isLoadingOlder={history.loading} isLoadingNewer={history.loading}
        olderError={history.olderError} olderErrorMessage={history.olderErrorMessage}
        olderRetryable={history.olderRetryable} newerError={history.newerError}
        boundaryScope={`${history.olderCursor}/${history.newerCursor}`}
        isAtLatest={history.isAtLatest} onJumpToLatest={history.jumpLatest}
        showAnchorNavigation={false} visualTop={<ListHeader />}
        visualBottom={history.isAtLatest ? <>
            <SessionStreamingTextPreviews sessionId={props.session.id} isAtLatest={true} messages={currentSessionMessages} />
            {props.activity}
            <ListFooter sessionId={props.session.id} />
        </> : null} />;
});

const SingleSessionChatList = React.memo((props: ChatListProps) => {
    const { messages, isLoaded, hasMoreOlder, olderBeforeSeq, isLoadingOlder, hasMoreNewer, isLoadingNewer, isAtLatest,
        olderError, newerError } = useSessionMessages(props.session.id);
    const session = useSession(props.session.id);
    const groupToolCalls = useSetting('groupToolCalls');
    const hasPendingPermission = Boolean(
        session?.agentState?.requests && Object.keys(session.agentState.requests).length > 0,
    );
    const { canFork, forkFromMessage, forkingFromMessageId } = useSessionQuickActions(session!, {});
    const handleForkFromMessage = React.useCallback((
        messageId: string,
        rewindPointId: string | undefined,
        messageText: string,
        retainSelectedTurn?: boolean,
        messageCreatedAt?: number,
        excludeSelectedPrompt?: boolean,
    ) => {
        forkFromMessage({
            messageId,
            messageText,
            messageCreatedAt: messageCreatedAt ?? 0,
            rewindPointId,
            retainSelectedTurn,
            excludeSelectedPrompt,
        });
    }, [forkFromMessage]);
    const handleEditUserMessage = React.useCallback(async (messageId: string, messageText: string) => {
        await sync.sendMessage(props.session.id, messageText, {
            source: 'chat',
            editedFromMessageId: messageId,
        });
    }, [props.session.id]);
    const handleLoadOlder = React.useCallback((viewport?: HistoryViewportReader) => {
        if (!hasMoreOlder || isLoadingOlder) return;
        void sync.loadOlderMessages(props.session.id, viewport).catch(() => undefined);
    }, [hasMoreOlder, isLoadingOlder, props.session.id]);
    const handleLoadNewer = React.useCallback((viewport?: HistoryViewportReader) => {
        if (!hasMoreNewer || isLoadingNewer) return;
        void sync.loadNewerMessages(props.session.id, viewport).catch(() => undefined);
    }, [hasMoreNewer, isLoadingNewer, props.session.id]);
    const handleJumpToLatest = React.useCallback(() => sync.jumpToLatestMessages(props.session.id), [props.session.id]);
    const history = sync.getLocalHistoryScope();
    const encryption = sync.encryption;
    const sessionEncryption = encryption?.getSessionEncryption(props.session.id);
    const reading = React.useMemo<TranscriptReadingAdapter | undefined>(() => {
        if (!history && (Platform.OS !== 'web' || !encryption)) return undefined;
        const id = props.session.id;
        const fence = history?.captureSessionFence(id);
        const current = () => sync.getLocalHistoryScope() === history && (history
            ? !!fence && history.isFenceCurrent(fence)
            : sync.encryption === encryption && encryption.getSessionEncryption(id) === sessionEncryption);
        return {
            key: JSON.stringify([history?.scope ?? 'memory', id]),
            read: async () => current() ? sync.readSessionReadingState(id) : null,
            save: async state => { if (current()) await sync.saveSessionReadingState(id, state); },
            wireId: renderedId => current() ? sync.getMessageWireId(id, renderedId) : null,
            wireSeq: renderedId => current() ? sync.getMessageWireSeq(id, renderedId) : null,
            blockKey: renderedId => current() ? sync.getMessageWireBlockKey(id, renderedId) : null,
        };
    }, [history, encryption, sessionEncryption, props.session.id]);

    return (
        <ConversationTranscript
            turnAvatar={props.turnAvatar}
            metadata={session?.metadata ?? props.session.metadata}
            sessionId={props.session.id}
            messages={messages}
            replyAgentRelay={isAtLatest ? props.replyAgentRelay : undefined}
            reading={reading}
            registerLiveHistoryStart={sync.registerLiveHistoryStart}
            groupToolCalls={groupToolCalls}
            currentTurnActive={isAtLatest && isSessionTurnActive(session)}
            followLatestRequest={props.followLatestRequest}
            hasPendingPermission={isAtLatest && hasPendingPermission}
            onLoadOlder={handleLoadOlder}
            olderCursor={sync.getHistoryBoundarySeq(props.session.id, 'older') ?? olderBeforeSeq}
            newerCursor={sync.getHistoryBoundarySeq(props.session.id, 'newer')}
            hasMoreOlder={hasMoreOlder || !isLoaded}
            isLoadingOlder={isLoadingOlder || !isLoaded}
            onLoadNewer={handleLoadNewer}
            onJumpToLatest={handleJumpToLatest}
            hasMoreNewer={hasMoreNewer}
            isLoadingNewer={isLoadingNewer}
            isAtLatest={isAtLatest}
            olderError={olderError}
            newerError={newerError}
            visualTop={<ListHeader />}
            visualBottom={isAtLatest ? <>
                <SessionStreamingTextPreviews sessionId={props.session.id} isAtLatest={isAtLatest} messages={messages} />
                {props.activity}
                <ListFooter sessionId={props.session.id} />
            </> : null}
            showMessageActions
            canEditLatestUserMessage={isAtLatest && session?.thinking !== true}
            onEditUserMessage={handleEditUserMessage}
            onForkFromMessage={canFork ? handleForkFromMessage : undefined}
            forkingFromMessageId={forkingFromMessageId}
        />
    );
});

const ListHeader = React.memo(() => {
    const headerHeight = useHeaderHeight();
    const safeArea = useSafeAreaInsets();
    return (
        <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', height: headerHeight + safeArea.top + 32 }} />
        </View>
    );
});

const ListFooter = React.memo((props: { sessionId: string }) => {
    const session = useSession(props.sessionId)!;
    return <ChatFooter controlledByUser={session.agentState?.controlledByUser || false} />;
});
