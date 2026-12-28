import { userInteractionPriority } from './userInteractionPriority';
import { assertConversationSendAllowed } from './conversationSwitch';
import { enrollConversationWriteFence } from './conversationWriteFence';
import { StagedOutboxTransportSchema } from './stagedOutboxTransport';
import { makeSessionSnooze, readSessionSnooze, sessionWakeTime, withSessionSnooze, type SessionSnooze } from './sessionSnooze';
import { withSessionActivityDismissed } from './sessionActivityDismiss';
import { resolveConversationRootSessionId } from './conversationSession';
import { observeRoleConfigurationRealtimeMessage, observeRoleConfigurationSavedMessages } from './roleConfigurationSavedMessages';
import { isAgyConfigPending } from './agyConfigPending';
import { isTaskPermissionModeSelectable, normalizeTaskPermissionMode, scheduledAntigravityLimit } from '@/utils/taskPermissionModes';
import { createScheduledTasksController } from './scheduledTasks';
import { resolveComposerReferences, resolveExplicitComposerReferences, parseComposerDraft, composerReferenceDisplay, buildComposerReferenceExcerpt, type ComposerReference } from './composerReferences';
import { getUserMessageDisplayText } from '@/components/messageDisplayText';
import { getConversationMessageTime } from './sessionConversationTime';
import { getUserMessageTime } from './sessionUserActivity';
import { updateEncryptedSessionMetadata } from './sessionMetadata';
import {
    withMessageOptionResponse,
    withStewardBotOnboardingReceipt,
    type MessageOptionResponse,
    type StewardBotOnboardingReceipt,
} from './messageOptionResponses';
import { mergeLastMessageAt } from '@/utils/sessionActivity';
import { removeProjectSessionsFromCache } from './projectWorkspaceCache';
import { accountRuntimeCurrent } from '@/auth/accountRuntime';
import type { HistoryViewportReader, HistoryViewportRange } from './historyWindowPolicy';
import Constants from 'expo-constants';
import { refreshNativeUpdateStatus } from './nativeUpdate';
import type { PluginCatalogResponse } from '@slopus/happy-wire';
import { SessionStreamEnvelopeSchema, ConversationWriteGuardSchema, isSilentNoopScheduledReply, type ConversationWriteGuard } from '@slopus/happy-wire';
import {
    activateSecondarySessionTextStream,
    clearSecondarySessionTextStreams,
    deactivateSecondarySessionTextStream,
    interruptAllSessionTextStreams,
    observeDurableSessionTextStream,
    receiveSessionTextStream,
    sessionTextStream,
} from './sessionTextStream';
import { apiSocket, getCurrentAppState, getHappyClientId } from '@/sync/apiSocket';
import { notifyUnreadMessage } from '@/sync/webTabTitle';
import { playWebSessionEventSound, startWebSoundAlerts } from '@/sync/webSoundAlerts';
import { AuthCredentials } from '@/auth/tokenStorage';
import { Encryption } from '@/sync/encryption/encryption';
import { decodeBase64, encodeBase64 } from '@/encryption/base64';
import { storage } from './storage';
import { isRetiredSession } from './retiredSessions';
import { ApiEphemeralUpdateSchema, ApiMessage, ApiUpdateContainerSchema, type ApiSessionSnapshot, type ApiUpdate } from './apiTypes';
import type { ApiEphemeralActivityUpdate } from './apiTypes';
import { Session, Machine, type DecryptedMessage, type Metadata } from './storageTypes';
import { InvalidateSync } from '@/utils/sync';
import { ActivityUpdateAccumulator } from './reducer/activityUpdateAccumulator';
import { randomUUID } from 'expo-crypto';
import * as Notifications from 'expo-notifications';
import { syncCurrentPushToken } from './pushRegistration';
import { Platform, AppState, type AppStateStatus } from 'react-native';
import { isRunningOnMac } from '@/utils/platform';
import { NormalizedMessage, normalizeRawMessage, RawRecord } from './typesRaw';
import type { PortableContextHead } from '@slopus/happy-wire';
import { portableItemsFromRows } from './portableContext';
import { assertPortableContextSourceScope } from './portableContextScope';
import {
    awaitPendingPortableFork,
    clearPortableForkRuntime,
    resetPortableForkRuntime,
} from './portableForkRuntime';
import {
    applySettings,
    mergeServerSettings,
    mergeSessionPinnedOrders,
    isValidSessionPinnedOrderPayload,
    resolveSessionPinnedOrderMigration,
    resolveSidebarOrganizationMigration,
    Settings,
    settingsDefaults,
    settingsParse,
    settingsToSyncPayload,
    SUPPORTED_SCHEMA_VERSION,
} from './settings';
import { Profile, profileParse } from './profile';
import { supportsAgentAttachments } from '@/utils/newSessionExperience';
import {
    clearLegacySessionPinnedOrder,
    loadLegacySessionPinnedOrder,
    loadPendingSessionPinnedState,
    loadPendingSettings,
    loadPendingSidebarOrganizationBase,
    recoverPendingSettingsWithPinnedState,
    savePendingSessionPinnedState,
    savePendingSettings,
    savePendingSidebarOrganizationBase,
} from './persistence';
import {
    emptySidebarOrganization,
    isSidebarOrganizationEmpty,
    isUsableSidebarOrganizationPayload,
    isValidSidebarOrganizationPayload,
    mergeSidebarOrganizations,
    removeSidebarSession,
} from './sidebarOrganization';
import {
    initializeTracking,
    trackGitHubConnected,
    trackMessageSent,
    tracking,
    trackPaywallCancelled,
    trackPaywallError,
    trackPaywallPresented,
    trackPaywallPurchased,
    trackPaywallRestored,
} from '@/track';
import type { MessageSentSource } from '@/track';
import { parseToken } from '@/utils/parseToken';
import { RevenueCat, LogLevel, PaywallResult } from './revenueCat';
import { getServerUrl } from './serverConfig';
import { setFirstSubmissionScope } from './firstSubmissionScope';
import { config } from '@/config';
import { log } from '@/log';
import { gitStatusSync } from './gitStatusSync';
import { resyncOnForeground } from './foregroundResync';
import { AsyncLock } from '@/utils/lock';
import { isArchivedLifecycleState } from '@/utils/sessionLifecycle';
import { SessionSendRecovery } from './sessionSendRecovery';
import { voiceHooks } from '@/realtime/hooks/voiceHooks';
import { Message } from './typesMessage';
import { EncryptionCache } from './encryption/encryptionCache';
import { systemPrompt } from './prompt/systemPrompt';
import { fetchArtifact, fetchArtifacts, createArtifact, updateArtifact } from './apiArtifacts';
import { DecryptedArtifact, Artifact, ArtifactCreateRequest, ArtifactUpdateRequest } from './artifactTypes';
import { ArtifactEncryption } from './encryption/artifactEncryption';
import { fetchFeed } from './apiFeed';
import { FeedItem } from './feedTypes';
import {
    getInitialSessionEventLocalNotificationsEnabled,
    maybeScheduleSessionEventLocalNotification,
    shouldEnableSessionEventLocalNotifications,
} from './sessionEventLocalNotification';
import { resolveMessageModeMeta } from './messageMeta';
import type { AttachmentPreview, UploadedAttachment } from './attachmentTypes';
import { requestAttachmentUpload, uploadEncryptedBlob } from './apiAttachments';
import { uploadMediaFile } from './uploadMediaFile';
import { encryptBlob } from '@/encryption/blob';
import { readFileBytes } from '@/utils/readFileBytes';
import { uploadAttachmentForSession } from './uploadAttachmentForSession';
import { Modal } from '@/modal';
import { t } from '@/text';
import type { SessionApplyOptions } from './sessionApply';
import { deriveSessionFallbackTitle, ensureSessionFallbackTitle } from './sessionFallbackTitle';
import { getPluginCatalog } from './plugins';
import { shouldMarkSessionEventUnread } from '@/utils/sessionAttentionBadge';
import { PluginCatalogStore, type PluginCatalogSnapshot } from './pluginCatalogStore';
import {
    SessionRequestError,
    fetchActiveSessionSnapshots,
    fetchLegacySessionSnapshots,
    fetchSessionSnapshot,
    fetchSessionSnapshotPage,
    isSessionConfirmedDeleted,
} from './apiSessions';
import { useSessionListSyncState } from './sessionListSyncState';
import {
    hydrateSessionSnapshotForRoute,
    type HydratedSession,
} from './sessionSnapshotHydration';
import {
    SessionMessageLoadGate,
    type SessionMessageLease,
    type SessionMessageLoadOperation,
} from './sessionMessageLoadGate';
import { SessionMessageRetention } from './sessionMessageRetention';
import { applyLatestRange, applyOlderRange, type MessageRange, type MessageRangeFrontier } from './sessionMessageFrontier';
import { SessionRouteOwnership, SessionRouteAbandonedError, SessionRouteCoordinationError, type SessionRouteOwner } from './sessionRouteOwnership';
import { sessionStartupTraceRuntime } from './sessionStartupTraceRuntime';
import { openLocalHistory, clearLocalHistoryCaches, subscribeLocalHistoryInvalidation, invalidateLocalHistorySession, type LocalHistory, type HistoryWindow, type HistoryPage, type ReadingState } from './localHistoryStore';
import { boundHistoryWindow, historyWindowBytes, WEB_HISTORY_HARD_MAX_MESSAGES, WEB_HISTORY_MAX_MESSAGES, WEB_HISTORY_MAX_BYTES } from './historyWindowPolicy';
import { sessionHistoryPageCache } from './sessionHistoryPageCache';
import { SessionHistoryPrefetch } from './sessionHistoryPrefetch';
import { fetchSessionChanges } from './apiSessionChanges';
import { reconcileSessionHistory } from './sessionHistoryReconciliation';
import { createReducer, reducer } from './reducer/reducer';
import { markSessionCriticalPathAppStage, markSessionCriticalPathHydrationRetry } from './sessionCriticalPathProbeBridge';
import {
    appendSessionWarmMessages,
    createSessionWarmCacheAccountKey,
    loadSessionWarmCache,
    removeSessionFromWarmCache,
    removeSessionsFromWarmCache,
    saveSessionWarmLatestPage,
    saveSessionWarmMessageTimes,
    type SessionMessageTimes,
    saveSessionWarmSnapshots,
    touchSessionWarmLatestPage,
    clearSessionWarmCache,
} from './sessionWarmCache';

type V3GetSessionMessagesResponse = {
    messages: ApiMessage[];
    hasMore: boolean;
    localWindow?: HistoryWindow;
    revalidateTail?: boolean;
    // Local-only ownership stamp, captured before HTTP starts.
    nativeCacheGeneration?: object;
};

type PortableContextSegmentData = {
    head: PortableContextHead;
    items: ReturnType<typeof portableItemsFromRows>;
    boundary: Metadata['portableContextBoundary'];
    blobKey?: string;
};
type PortableContextSegmentCacheEntry = {
    encryption: NonNullable<ReturnType<Encryption['getSessionEncryption']>>;
    blobKey: ReturnType<Encryption['getSessionBlobKey']>;
    deletionGeneration: number | undefined;
    identity: string;
    seq: number;
    lastMessageAt: Session['lastMessageAt'];
    serialized: string;
    bytes: number;
};

const MESSAGE_PAGE_DEADLINE_MS = 20_000;

async function fetchMessagePageWithDeadline(path: string): Promise<{
    status: number;
    ok: boolean;
    data: V3GetSessionMessagesResponse | null;
}> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            reject(new Error(`Message page request timed out: ${path}`));
            controller.abort();
        }, MESSAGE_PAGE_DEADLINE_MS);
    });
    try {
        return await Promise.race([
            (async () => {
                const response = await apiSocket.request(path, { signal: controller.signal });
                return {
                    status: response.status,
                    ok: response.ok,
                    data: response.ok ? await response.json() as V3GetSessionMessagesResponse : null,
                };
            })(),
            deadline,
        ]);
    } finally {
        clearTimeout(timer!);
        controller.abort();
    }
}

type SessionOpenResolution = 'ready' | 'not-found';
type HistoryReplayRow = { wire: ApiMessage; normalized: NormalizedMessage | null };
function sameHistoryWire(left: ApiMessage, right: ApiMessage): boolean {
    return left.id === right.id && left.seq === right.seq && left.localId === right.localId
        && left.createdAt === right.createdAt && left.updatedAt === right.updatedAt
        && left.content.t === right.content.t && left.content.c === right.content.c;
}
function memoryHistoryPage(current: HistoryWindow | undefined, page: V3GetSessionMessagesResponse,
    direction: 'older' | 'newer' | 'latest', limit = 300): HistoryWindow {
    const combined = direction === 'latest' ? page.messages : [...(current?.messages ?? []), ...page.messages];
    const unique = [...new Map(combined.map(message => [message.seq, message])).values()].sort((a, b) => a.seq - b.seq);
    const messages = direction === 'older' ? unique.slice(0, limit) : unique.slice(-limit);
    return { messages, oldestSeq: messages[0]?.seq ?? null, newestSeq: messages.at(-1)?.seq ?? null,
        hasMoreOlder: direction === 'older' ? page.hasMore : direction === 'latest' ? page.hasMore || unique.length > limit : (current?.hasMoreOlder ?? false) || unique.length > limit,
        hasMoreNewer: direction === 'older' ? (current?.hasMoreNewer ?? false) || unique.length > limit : direction === 'newer' && page.hasMore,
        isAtLatest: direction === 'latest' || (direction === 'older' ? current?.isAtLatest === true && unique.length <= limit : !page.hasMore),
    };
}
const historyNavigationWindowLimit = () => Platform.OS === 'web' ? WEB_HISTORY_MAX_MESSAGES : 300;
function retainMissingHistoryRows(window: HistoryWindow, current: HistoryWindow | undefined, newerTargetSeq = 0): HistoryWindow {
    if (!current) return window;
    // Live output may advertise a gap without appending its raw row. Retain
    // that fact until navigation actually covers the known newer tail.
    const preserveNewerGap = (candidate: HistoryWindow): HistoryWindow => !current.isAtLatest && current.hasMoreNewer
        && (candidate.isAtLatest || !candidate.hasMoreNewer)
        && (candidate.newestSeq ?? 0) < Math.max((current.newestSeq ?? 0) + 1, newerTargetSeq)
        ? { ...candidate, hasMoreNewer: true, isAtLatest: false } : candidate;
    const knownSeqs = new Set(window.messages.map(message => message.seq));
    const missing = current.messages.filter(message => !knownSeqs.has(message.seq));
    if (missing.length === 0) return preserveNewerGap(window);
    const overlaps = current.messages.some(message => knownSeqs.has(message.seq));
    // A restored reading window and a separately fetched latest window can be
    // two disconnected islands. Flattening them into one HistoryWindow lies
    // about the missing middle: both boundary flags can become exhausted even
    // though thousands of cached rows remain unreachable. Keep the historical
    // island authoritative until explicit newer navigation connects it. A
    // latest-following window may instead accept the new authoritative island.
    if (!overlaps) return current.isAtLatest ? window : current;
    const messages = [...window.messages, ...missing].sort((a, b) => a.seq - b.seq);
    const extendsOlder = (current.oldestSeq ?? Infinity) < (window.oldestSeq ?? Infinity);
    const extendsNewer = (current.newestSeq ?? 0) > (window.newestSeq ?? 0);
    return preserveNewerGap({ ...window, messages, oldestSeq: messages[0]?.seq ?? null, newestSeq: messages.at(-1)?.seq ?? null,
        hasMoreOlder: extendsOlder ? current.hasMoreOlder : window.hasMoreOlder,
        hasMoreNewer: extendsNewer ? current.hasMoreNewer : window.hasMoreNewer,
        isAtLatest: extendsNewer ? current.isAtLatest : window.isAtLatest });
}
type SessionOpenPromise = Promise<SessionOpenResolution>;
type SessionRouteOperation = {
    sessionId: string;
    owner: SessionRouteOwner;
    cancelled: boolean;
    ready?: boolean;
    messageLease: SessionMessageLease;
    messageLoad: SessionMessageLoadOperation;
    latestPage: Promise<V3GetSessionMessagesResponse>;
    foregroundTarget: number;
    committedPageSeq: number | null;
    committedPageOperation: SessionMessageLoadOperation | null;
};

class CoalescingMessageSync {
    private readonly sync: InvalidateSync;
    private inFlight: Promise<void> | null = null;
    private desiredTargetSeq: number | null = null;
    private stopped = false;

    constructor(
        readonly lease: SessionMessageLease,
        command: () => Promise<void>,
        private readonly getCurrentSeq: () => number | null,
        private readonly isLeaseCurrent: () => boolean,
    ) {
        this.sync = new InvalidateSync(command);
    }

    invalidate(targetSeq?: number): void {
        void this.invalidateAndAwait(targetSeq);
    }

    invalidateAndAwait(targetSeq?: number): Promise<void> {
        if (targetSeq !== undefined) {
            this.desiredTargetSeq = Math.max(this.desiredTargetSeq ?? targetSeq, targetSeq);
        }
        if (this.inFlight) return this.inFlight;
        const pending = this.runUntilTargetOrStalled().finally(() => {
            if (this.inFlight === pending) this.inFlight = null;
        });
        this.inFlight = pending;
        return pending;
    }

    awaitQueue(): Promise<void> {
        return this.inFlight ?? this.sync.awaitQueue();
    }

    stop(): void {
        this.stopped = true;
        this.desiredTargetSeq = null;
        this.sync.stop();
    }

    private async runUntilTargetOrStalled(): Promise<void> {
        while (!this.stopped && this.isLeaseCurrent()) {
            const previousSeq = this.getCurrentSeq();
            await this.sync.invalidateAndAwait();
            if (this.stopped || !this.isLeaseCurrent()) {
                this.desiredTargetSeq = null;
                return;
            }

            const targetSeq = this.desiredTargetSeq;
            if (targetSeq === null) return;
            const currentSeq = this.getCurrentSeq();
            if (currentSeq !== null && currentSeq >= targetSeq) {
                this.desiredTargetSeq = null;
                return;
            }
            if (currentSeq === null || (previousSeq !== null && currentSeq <= previousSeq)) {
                return;
            }
        }
        this.desiredTargetSeq = null;
    }
}

// Sentinel used as `before_seq` for the very first backward fetch of a
// session. It must exceed any real `seq` value the server can produce.
// `seq` is stored as Postgres int4 on the server, so the maximum is
// 2_147_483_647. We use that exact upper bound to keep the request safely
// within int4 while still being effectively "infinite" for any session.
const SEQ_BACKWARD_INITIAL_SENTINEL = 2_147_483_647;
const INITIAL_ACTIVE_SESSION_LIMIT = 25;
const SESSION_HISTORY_PAGE_LIMIT = 20;
const INITIAL_LATEST_MESSAGE_LIMIT = 25;

type V3PostSessionMessagesResponse = {
    messages: Array<{
        id: string;
        seq: number;
        localId: string | null;
        createdAt: number;
        updatedAt: number;
    }>;
};

type StagedDestination = {
    batch: OutboxMessage[];
    identity: string;
    key: NonNullable<ReturnType<Encryption['getSessionEncryption']>>;
    startup: boolean;
};

type OutboxMessage = {
    localId: string;
    content: string;
    userSentAt?: number;
    conversationGuard?: ConversationWriteGuard;
    deferred?: boolean;
    blocked?: string;
    fallbackTitle?: string;
};

type SendMessageOptions = {
    /** The staging queue must durably save the sealed receipt before releasing its POST. */
    deferSending?: boolean;
    conversationSwitchRequestId?: string;
    /** Submission time survives recovery, locks and attachment upload. */
    userSentAt?: number;
    /** Preserve the controls chosen when a message entered the staging queue. */
    modeMeta?: ReturnType<typeof resolveMessageModeMeta>;
    /** Fence a route-independent submission against logout or server changes. */
    isCurrent?: () => boolean;
    displayText?: string;
    /** Optional deterministic client localId (e.g. side-chat first-turn reconciliation). */
    localId?: string;
    /** Skip parsing `<paws-context>` tags out of `text` so literal drafts never resolve private references (V2R1-P0-1). */
    skipComposerReferenceResolution?: boolean;
    /** Explicit structured references selected in the composer alongside a literal draft body. */
    explicitComposerReferences?: readonly ComposerReference[];
    /** Literal user-approved context (e.g. side-chat bring-back pills) appended strictly AFTER composer reference resolution. */
    literalContextPrefix?: string;
    /** Literal display prefix matching `literalContextPrefix`, combined with visible message / annotation review. */
    literalDisplayPrefix?: string;
    annotationReview?: import('@/components/annotations/annotationMessage').AnnotationReview;
    editedFromMessageId?: string;
    source?: MessageSentSource;
    /** Stable question/block identity, independent of the selected or custom text. */
    optionResponseKey?: string;
    /** Optional image attachments to send before the text message. */
    attachments?: AttachmentPreview[];
};

function getMessageConversationRootId(sessions: Readonly<Record<string, Session>>, sessionId: string): string | null {
    const metadata = sessions[sessionId]?.metadata;
    return metadata?.conversationRootSessionId
        ?? (metadata?.conversationActiveSessionId !== undefined ? sessionId : resolveConversationRootSessionId(sessions, sessionId));
}

export type LocalMessageQueueReceipt = {
    type: 'queued';
    sessionId: string;
    localIds: readonly string[];
    transportEnvelope?: string;
};

type SessionMessageCacheGeneration = {
    failedOlderPage?: { connection: number; beforeSeq: number; owner: () => boolean };
    localMessageIds?: Map<string, string>;
    // Receipt provenance outlives the optimistic display overlay so a
    // same-generation projection retry can recover exactly what was accepted.
    acceptedLocalMessages?: Map<string, NormalizedMessage>;
    // Only rows not yet observed from the server belong in a replacement's
    // optimistic overlay. Exact echoes retire this map, never the receipt.
    pendingLocalMessages?: Map<string, NormalizedMessage>;
};

function stripNewSessionDiscriminator(
    update: Extract<ApiUpdate, { t: 'new-session' }>,
): ApiSessionSnapshot {
    const { t: _type, ...snapshot } = update;
    return snapshot;
}

// Heartbeats and metadata/messages have independent clocks. An offline receipt
// closes its heartbeat timestamp; only a newer heartbeat can reopen it.
function latestPresence<T extends { active: boolean; activeAt: number }>(current: T, incoming: T): T {
    return incoming.activeAt > current.activeAt || (incoming.activeAt === current.activeAt && !incoming.active)
        ? incoming : current;
}

function deduplicateSessionSnapshots(snapshots: ApiSessionSnapshot[]): ApiSessionSnapshot[] {
    const byId = new Map<string, ApiSessionSnapshot>();
    for (const snapshot of snapshots) {
        const existing = byId.get(snapshot.id);
        if (!existing) {
            byId.set(snapshot.id, snapshot);
            continue;
        }

        const newest = snapshot.seq > existing.seq
            || (snapshot.seq === existing.seq && snapshot.updatedAt >= existing.updatedAt)
            ? snapshot
            : existing;
        const older = newest === snapshot ? existing : snapshot;
        const newestMetadata = snapshot.metadataVersion >= existing.metadataVersion ? snapshot : existing;
        const newestAgentState = snapshot.agentStateVersion >= existing.agentStateVersion ? snapshot : existing;
        const presence = latestPresence(existing, snapshot);
        byId.set(snapshot.id, {
            ...newest,
            active: presence.active,
            activeAt: presence.activeAt,
            metadata: newestMetadata.metadata,
            metadataVersion: newestMetadata.metadataVersion,
            agentState: newestAgentState.agentState,
            agentStateVersion: newestAgentState.agentStateVersion,
            dataEncryptionKey: newest.dataEncryptionKey ?? older.dataEncryptionKey,
            lastUserMessageAt: mergeLastMessageAt(newest.lastUserMessageAt, older.lastUserMessageAt),
        });
    }
    return [...byId.values()];
}

function mergeHydratedSessions(sessions: HydratedSession[]): HydratedSession {
    let merged = sessions[0];
    for (let index = 1; index < sessions.length; index += 1) {
        const candidate = sessions[index];
        const base = candidate.updatedAt > merged.updatedAt
            || (candidate.updatedAt === merged.updatedAt && candidate.seq >= merged.seq)
            ? candidate
            : merged;
        const metadataWinner = candidate.metadataVersion >= merged.metadataVersion
            ? candidate
            : merged;
        const agentStateWinner = candidate.agentStateVersion >= merged.agentStateVersion
            ? candidate
            : merged;
        const lastMessageAt = mergeLastMessageAt(candidate.lastMessageAt, merged.lastMessageAt);
        const lastUserMessageAt = mergeLastMessageAt(candidate.lastUserMessageAt, merged.lastUserMessageAt);
        const presence = latestPresence(merged, candidate);
        const thinking = candidate.thinkingAt >= merged.thinkingAt ? candidate : merged;
        if (base === merged
            && presence === merged && thinking === merged
            && metadataWinner === merged
            && agentStateWinner === merged
            && lastMessageAt === merged.lastMessageAt
            && lastUserMessageAt === merged.lastUserMessageAt) {
            continue;
        }
        merged = {
            ...base,
            active: presence.active,
            activeAt: presence.activeAt,
            thinking: merged.active && !presence.active ? false : thinking.thinking,
            thinkingAt: thinking.thinkingAt,
            lastMessageAt,
            lastUserMessageAt,
            seq: Math.max(candidate.seq, merged.seq),
            metadata: metadataWinner.metadata,
            metadataVersion: metadataWinner.metadataVersion,
            agentState: agentStateWinner.agentState,
            agentStateVersion: agentStateWinner.agentStateVersion,
        };
    }
    const terminal = merged.agentState?.turnStatus;
    if (merged.thinking && terminal && (terminal.status === 'completed' || terminal.status === 'failed')
        && terminal.updatedAt >= merged.thinkingAt) {
        return { ...merged, thinking: false, thinkingAt: terminal.updatedAt };
    }
    return merged;
}

class SessionWriteCancelled extends Error {
    constructor() { super('session-write-cancelled'); }
}

class SessionNotFoundError extends Error {
    constructor() { super('Session not found'); }
}

class Sync {
    // Executing CLI sessions normally emit every 2s. Allow for suspension,
    // packet loss and batching, independent of how long the task is silent.
    private static readonly SESSION_PRESENCE_TIMEOUT_MS = 120_000;
    private static readonly BACKGROUND_SEND_TIMEOUT_MS = 30_000;
    private static readonly PORTABLE_CONTEXT_CACHE_MAX_SEGMENTS = 32;
    private static readonly PORTABLE_CONTEXT_CACHE_MAX_BYTES = 16 * 1024 * 1024;
    encryption!: Encryption;
    serverID!: string;
    private sessionWarmCacheAccountKey: string | null = null;
    private userActivityWrites = new Map<string, { encryption: Encryption; promise: Promise<void>; revision: number }>();
    private localHistory: LocalHistory | null = null;
    private historyPrefetch = new SessionHistoryPrefetch();
    private historyWindows = new Map<string, HistoryWindow>();
    private liveTurnSilentNoop = new Map<string, boolean>();
    private liveHistoryStarts = new Map<string, () => number | undefined>();
    public registerLiveHistoryStart = (id: string, read: () => number | undefined) => {
        this.liveHistoryStarts.set(id, read);
        return () => {
            if (this.liveHistoryStarts.get(id) === read) this.liveHistoryStarts.delete(id);
        };
    };
    private needsWebCompaction = (id: string, window: HistoryWindow) => {
        if (window.messages.length > WEB_HISTORY_HARD_MAX_MESSAGES || historyWindowBytes(window) > WEB_HISTORY_MAX_BYTES) return true;
        if (window.messages.length <= WEB_HISTORY_MAX_MESSAGES) return false;
        // If the entire suffix is visible, keep appending incrementally. A
        // full replay per tool event would produce a second source of jank.
        return !window.isAtLatest || this.historyBoundaryLoadingTokens.has(id)
            || this.liveHistoryStarts.get(id)?.() !== window.oldestSeq;
    };
    // Only the committed history window is retained. A replay cannot seed
    // a different key/account owner or leave rejected/stale plaintext cached.
    private historyReplayCache = new Map<string, {
        encryption: NonNullable<ReturnType<Encryption['getSessionEncryption']>>;
        rows: Map<string, HistoryReplayRow>;
    }>();
    // Session envelopes have their own IDs; reducer realID is not necessarily
    // the outer server wire ID used by history sequences and reading anchors.
    private historyWireProvenance = new Map<string, Map<string, string>>();
    private memoryReadingStates = new Map<string, ReadingState>();
    private historyWindowLoads = new Map<string, Promise<void>>();
    private historyBoundaryLoadingTokens = new Map<string, { direction: 'older' | 'newer' | 'latest'; isCurrent: () => boolean; ownsProjection: () => boolean }>();
    private changesInFlight: Promise<void> | null = null;
    private changesSupported: boolean | null = null;
    // Native warm snapshots are bounded, not an atomic history database. Replay
    // the lightweight identity feed on cold start instead of persisting a cursor
    // that could outlive a failed cache write and permanently hide a deletion.
    private nativeHistoryCursor: string | undefined;
    private releaseRoutePriority?: () => void;
    private pendingHistoryTargets = new Map<string, number>();
    anonID!: string;
    private credentials!: AuthCredentials;
    public readonly scheduledTasks = createScheduledTasksController(() => this.credentials, () => this.encryption);
    public encryptionCache = new EncryptionCache();
    private sessionsSync: InvalidateSync;
    private sessionBootstrapSync: InvalidateSync;
    private sessionBootstrapInFlight: Promise<void> | null = null;
    private sessionListOwner: Encryption | null = null;
    private cancelScheduledSessionHistory: (() => void) | null = null;
    private sessionHistoryTask: object | null = null;
    private sessionHistoryReconciliationPending = false;
    private sessionReconnectSync: InvalidateSync;
    private sessionHistoryInFlight: Promise<boolean> | null = null;
    private nextSessionHistoryCursor: string | null | undefined = undefined;
    private initialSessionHistoryScheduled = false;
    private messagesSync = new Map<string, CoalescingMessageSync>();
    private sendSync = new Map<string, InvalidateSync>();
    private sendAbortControllers = new Map<string, AbortController>();
    private sessionMessageFrontiers = new Map<string, MessageRangeFrontier>();
    // Accepted API sequences can join cached islands only after the missing
    // range has been fetched. Normalized messages do not retain API sequences.
    private sessionCachedMessageSeqs = new Map<string, Set<number>>();
    private sessionMessageLoadGate = new SessionMessageLoadGate();
    // Only leases restored from encrypted startup pages can paint before
    // verification. Reopening, eviction and account changes invalidate them.
    private readonly warmPreviewLeases = new WeakSet<SessionMessageLease>();
    private sessionMessageCacheGenerations = new Map<string, SessionMessageCacheGeneration>();
    // The caller owns receipt lifetime. Keep recovery provenance weakly, outside
    // evictable display caches; deleting a session revokes all its receipts.
    private acceptedLocalMessageReceipts = new Map<string, WeakMap<LocalMessageQueueReceipt, readonly NormalizedMessage[]>>();
    // Observation bounds overlay/retry lifetime within one display cache.
    // Full cache release keeps receipt provenance but resets observation.
    private observedLocalMessageIds = new Map<string, Set<string>>();
    private sessionOlderLoadingTokens = new Map<string, object>();
    private sessionMessageRetention = new SessionMessageRetention(3);
    private activeOpenSession: SessionRouteOperation | null = null;
    private sessionRouteOwnership = new SessionRouteOwnership();
    private secondarySessionLeases = new Map<string, Set<symbol>>();
    private sessionRouteOperations = new WeakMap<SessionOpenPromise, SessionRouteOperation>();
    private stagedDestinations = new WeakMap<OutboxMessage, StagedDestination>();
    private pendingOutbox = new Map<string, OutboxMessage[]>();
    private sessionMessageQueue = new Map<string, NormalizedMessage[]>();
    private queuedMessageSeqs = new WeakMap<NormalizedMessage, number>();
    private sessionQueueProcessing = new Map<string, object>();
    private sessionFallbackTitleInFlight = new Set<string>();
    private continuationContextCleanups = new Map<string, { owner: Encryption; promise: Promise<void> }>();
    private localSendPreparations = new Map<string, number>();
    private sessionMessageLocks = new Map<string, AsyncLock>();
    private continuationSendLocks = new Map<string, AsyncLock>();
    // Delivery evidence belongs to the session, never to its evictable viewport.
    private continuationDeliveries = new Map<string, { owner: Encryption; source: string; localId?: string; context?: string; confirmed: boolean }>();
    // Detached complete source data, independent of the visible history window.
    // Fresh metadata and a tail proof remain mandatory on every reuse.
    private portableContextSegmentCacheOwner: Encryption | null = null;
    private portableContextSegmentCache = new Map<string, PortableContextSegmentCacheEntry>();
    private portableContextSegmentCacheBytes = 0;
    // Tracks incremental session writes so a full refresh can retain sessions
    // that appeared after its request began, even when they are absent from
    // that response's snapshot.
    private sessionMutationGeneration = 0;
    private sessionMutationGenerations = new Map<string, number>();
    private sessionDeletionMutationGenerations = new Map<string, number>();
    private inFlightSessionRefreshes = new Set<{ mutationGeneration: number }>();
    private sessionHydrations = new Map<string, Promise<boolean>>();
    private initialSessionBootstrapDeferred = false;
    private boundedSessionBootstrapDeferred = false;
    private historyReconciliationDeferred = false;
    private sessionEventCursors = new Map<string, number>();
    private sessionDataKeys = new Map<string, Uint8Array>(); // Store session data encryption keys internally
    private machineDataKeys = new Map<string, Uint8Array>(); // Store machine data encryption keys internally
    private artifactDataKeys = new Map<string, Uint8Array>(); // Store artifact data encryption keys internally
    private settingsSync: InvalidateSync;
    private profileSync: InvalidateSync;
    private purchasesSync: InvalidateSync;
    private machinesSync: InvalidateSync;
    private pushTokenSync: InvalidateSync;
    private nativeUpdateSync: InvalidateSync;
    private artifactsSync: InvalidateSync;
    private feedSync: InvalidateSync;
    private pluginCatalogSync: InvalidateSync;
    private pluginCatalogStore = new PluginCatalogStore();
    private activityAccumulator: ActivityUpdateAccumulator;
    private presenceEpoch = 0;
    private readonly presenceDeadlines = new Map<string, {
        activeAt: number; expires: number; timer: ReturnType<typeof setTimeout>;
    }>();
    private initialPendingSessionPinnedState = loadPendingSessionPinnedState();
    private pendingSettings: Partial<Settings> = recoverPendingSettingsWithPinnedState(
        loadPendingSettings(),
        this.initialPendingSessionPinnedState,
    );
    private pendingSidebarOrganizationBase = loadPendingSidebarOrganizationBase();
    private pendingSessionPinnedOrderBase = this.initialPendingSessionPinnedState?.base ?? null;
    private appState: AppStateStatus = AppState.currentState;
    private backgroundSendTimeout: ReturnType<typeof setTimeout> | null = null;
    private backgroundSendNotificationId: string | null = null;
    private backgroundSendStartedAt: number | null = null;
    private sessionEventLocalNotificationsEnabled = getInitialSessionEventLocalNotificationsEnabled();
    revenueCatInitialized = false;

    // Generic locking mechanism
    private recalculationLockCount = 0;
    private lastRecalculationTime = 0;

    constructor() {
        // storage imports Sync, so subscribe after both modules finish initializing.
        if (Platform.OS === 'web') setTimeout(startWebSoundAlerts, 0);
        subscribeLocalHistoryInvalidation(event => {
            if (event.scope !== this.localHistory?.scope || event.kind === 'session-deleted') return;
            const owner = this.sessionRouteOwnership.current();
            if (owner) this.leaveSessionRoute(owner);
            for (const id of [...this.historyWindows.keys()]) this.releaseSessionMessageCache(id);
            this.localHistory = null;
            this.sessionWarmCacheAccountKey = null;
        });
        this.sessionsSync = new InvalidateSync(this.fetchSessions);
        this.sessionBootstrapSync = new InvalidateSync(this.bootstrapSessions);
        this.sessionReconnectSync = new InvalidateSync(this.refreshSessionsAfterReconnect);
        this.settingsSync = new InvalidateSync(this.syncSettings);
        this.profileSync = new InvalidateSync(this.fetchProfile);
        this.purchasesSync = new InvalidateSync(this.syncPurchases);
        this.machinesSync = new InvalidateSync(this.fetchMachines);
        this.nativeUpdateSync = new InvalidateSync(this.fetchNativeUpdate);
        this.artifactsSync = new InvalidateSync(this.fetchArtifactsList);
        this.feedSync = new InvalidateSync(this.fetchFeed);
        this.pluginCatalogSync = new InvalidateSync(this.fetchPluginCatalog);

        const registerPushToken = async () => {
            await this.registerPushToken();
        }
        this.pushTokenSync = new InvalidateSync(registerPushToken);
        this.activityAccumulator = new ActivityUpdateAccumulator(this.flushActivityUpdates.bind(this), 2000);

        // Listen for app state changes to refresh purchases
        AppState.addEventListener('change', (nextAppState) => {
            this.appState = nextAppState;
            if (nextAppState !== 'active') this.historyPrefetch.stop();
            else void this.startHistoryPrefetch();

            // Notify server of focus state for push notification routing.
            // Mobile: AppState.currentState reflects fg/bg directly.
            // Web/desktop: visibilitychange/focus listeners below drive this same path
            // by updating this.appState too — re-derive via getCurrentAppState() so
            // the wire value matches what the server uses for suppression.
            apiSocket.sendAppState(getCurrentAppState());

            if (nextAppState === 'active') {
                this.expireOverduePresence();
                this.requestHistoryReconciliation();
                const shouldFailAfterResume = this.backgroundSendStartedAt !== null
                    && this.hasPendingOutboxMessages()
                    && (Date.now() - this.backgroundSendStartedAt) >= Sync.BACKGROUND_SEND_TIMEOUT_MS;
                void this.cancelBackgroundSendTimeoutNotification();
                this.clearBackgroundSendWatchdog();
                if (shouldFailAfterResume) {
                    void this.notifyMessageSendFailed();
                    this.failPendingOutboxMessages('Message failed to send in background after 30s. Please retry.');
                }
                log.log('📱 App became active');
                log.log('📱 App became active: Invalidating artifacts sync');
                this.requestBoundedSessionBootstrap();
                resyncOnForeground({
                    globalSyncs: [
                        this.purchasesSync,
                        this.profileSync,
                        this.machinesSync,
                        this.pushTokenSync,
                        this.nativeUpdateSync,
                        this.artifactsSync,
                        this.feedSync,
                        this.pluginCatalogSync,
                    ],
                    currentViewingSessionId: storage.getState().currentViewingSessionId,
                    onSessionVisible: this.onSessionVisible,
                });
            } else {
                log.log(`📱 App state changed to: ${nextAppState}`);
                this.maybeStartBackgroundSendWatchdog();
            }
        });

        // Web/desktop: AppState alone doesn't capture tab focus/visibility.
        // Notify server when the tab becomes hidden, regains visibility,
        // or window focus changes — so push routing can suppress only when
        // the user is actually looking at this client.
        if (Platform.OS === 'web' && typeof document !== 'undefined') {
            const broadcast = () => {
                if (document.visibilityState === 'visible') this.expireOverduePresence();
                apiSocket.sendAppState(getCurrentAppState());
            };
            document.addEventListener('visibilitychange', broadcast);
            window.addEventListener('focus', broadcast);
            window.addEventListener('blur', broadcast);
        }
    }

    async create(credentials: AuthCredentials, encryption: Encryption) {
        this.sessionRouteOwnership.resetEntryPosition();
        sessionTextStream.activate(null);
        this.secondarySessionLeases.clear();
        clearSecondarySessionTextStreams();
        this.credentials = credentials;
        this.resetPortableContextSegmentCache(encryption);
        this.encryption = encryption;
        this.anonID = encryption.anonID;
        this.serverID = parseToken(credentials.token);
        this.sessionWarmCacheAccountKey = createSessionWarmCacheAccountKey(getServerUrl(), this.serverID);
        setFirstSubmissionScope(this.sessionWarmCacheAccountKey, getServerUrl());
        await this.initializeLocalHistory();
        await this.#init();

        // Await settings sync to have fresh settings
        await this.settingsSync.awaitQueue();

        // Await profile sync to have fresh profile
        await this.profileSync.awaitQueue();

        // Await purchases sync to have fresh purchases
        await this.purchasesSync.awaitQueue();
    }

    async restore(credentials: AuthCredentials, encryption: Encryption) {
        this.sessionRouteOwnership.resetEntryPosition();
        sessionTextStream.activate(null);
        this.secondarySessionLeases.clear();
        clearSecondarySessionTextStreams();
        // NOTE: No awaiting anything here, we're restoring from a disk (ie app restarted)
        // Purchases sync is invalidated in #init() and will complete asynchronously
        this.credentials = credentials;
        this.resetPortableContextSegmentCache(encryption);
        this.encryption = encryption;
        this.anonID = encryption.anonID;
        this.serverID = parseToken(credentials.token);
        this.sessionWarmCacheAccountKey = createSessionWarmCacheAccountKey(getServerUrl(), this.serverID);
        setFirstSubmissionScope(this.sessionWarmCacheAccountKey, getServerUrl());
        await this.initializeLocalHistory();
        if (!this.localHistory) await this.restoreSessionWarmCache();
        await this.#init();
    }

    private initializeLocalHistory = async (): Promise<void> => {
        this.resetPresence();
        this.historyPrefetch.stop();
        this.resetSessionListOwner();
        const previous = this.localHistory;
        this.nativeHistoryCursor = undefined;
        this.changesInFlight = null;
        this.localHistory = null;
        previous?.close();
        this.localHistory = Platform.OS === 'web' && this.sessionWarmCacheAccountKey
            ? await openLocalHistory(this.sessionWarmCacheAccountKey) : null;
        this.historyWindows.clear();
        this.liveTurnSilentNoop.clear();
        this.historyReplayCache.clear();
        this.historyWireProvenance.clear();
        this.memoryReadingStates.clear();
        this.changesSupported = null;
        const history = this.localHistory;
        if (!history || !this.sessionWarmCacheAccountKey) return;
        await history.importLegacyWarmCache(loadSessionWarmCache(this.sessionWarmCacheAccountKey));
        // The routed session is restored before the background list. Other
        // snapshots never hold the first readable conversation behind crypto.
        const id = typeof window !== 'undefined' ? window.location.pathname.match(/\/session\/([^/]+)/)?.[1] : undefined;
        if (id) {
            const snapshot = await history.readSnapshot(decodeURIComponent(id));
            if (snapshot) await this.writeSessionSnapshots(async () => ({ cached: [snapshot] }));
        }
        void this.writeSessionSnapshots(
            async () => {
                const cached = [...await history.listSnapshots()];
                // Restore the most recently active sessions first so visible sidebars and workspaces
                // populate immediately before deeper historical snapshots commit in larger batches.
                cached.sort((a, b) => (b.updatedAt - a.updatedAt) || b.id.localeCompare(a.id));
                return { cached };
            },
            { replace: false },
            undefined,
            {
                initialCommitBatchSize: 10,
                tailCommitBatchSize: 200,
                tailAfterCount: 50,
                yieldToUserInteraction: true,
            },
        ).then(snapshots => {
            if (this.localHistory === history && snapshots.length) storage.getState().applyReady();
        }).catch(() => undefined);
    };

    private shouldPrioritizeInitialSessionRoute = (): boolean => {
        if (Platform.OS !== 'web') return this.sessionRouteOwnership.current()?.phase === 'opening';
        if (typeof window === 'undefined') return false;
        if (!window.location.pathname.match(/^\/session\/[^/]+\/?$/)) return false;
        const owner = this.sessionRouteOwnership.current();
        return owner === null || owner.phase === 'opening';
    };

    /** Route-aware gate shared by foreground, reconnect, and startup refreshes. */
    private requestBoundedSessionBootstrap = (): void => {
        if (this.shouldPrioritizeInitialSessionRoute()) {
            this.boundedSessionBootstrapDeferred = true;
            return;
        }
        this.boundedSessionBootstrapDeferred = false;
        this.sessionBootstrapSync.invalidate();
    };

    private requestHistoryReconciliation = (): void => {
        if (this.shouldPrioritizeInitialSessionRoute()) {
            this.historyReconciliationDeferred = true;
            return;
        }
        this.historyReconciliationDeferred = false;
        void this.reconcileHistory().catch(() => undefined);
    };

    private releaseDeferredSessionWork = (
        owner?: SessionRouteOwner,
        credentials: AuthCredentials = this.credentials,
        options: { terminal?: boolean } = {},
    ): void => {
        if (this.credentials !== credentials) return;
        const current = this.sessionRouteOwnership.current();
        // A replacement opening route inherits the network lane. An old
        // route's late completion must never release work ahead of it.
        if (owner && current && current.ownerEpoch !== owner.ownerEpoch) return;

        const reconcileAfterBootstrap = options.terminal && this.historyReconciliationDeferred;
        if (options.terminal) this.historyReconciliationDeferred = false;
        let bootstrap: Promise<void>;
        if (this.initialSessionBootstrapDeferred) {
            bootstrap = this.bootstrapSessions({ routeReady: true });
        } else if (this.boundedSessionBootstrapDeferred) {
            // The target transfers have completed, but the route may not yet
            // have been promoted by its first paint. Release this owned attempt
            // explicitly instead of re-entering the opening-route gate.
            bootstrap = this.bootstrapSessions({ routeReady: true });
        } else {
            bootstrap = this.sessionBootstrapInFlight ?? this.sessionBootstrapSync.awaitQueue();
        }
        if (reconcileAfterBootstrap && (this.localHistory || Platform.OS !== 'web')) {
            void bootstrap.then(() => {
                if (this.credentials !== credentials) return;
                // A newer opening route inherits the deferred work. Native
                // reconciliation does not require a Web local-history store.
                this.requestHistoryReconciliation();
            }).catch(() => undefined);
        }
    };

    public resetLocalHistory = async (): Promise<void> => {
        sessionTextStream.activate(null);
        this.secondarySessionLeases.clear();
        clearSecondarySessionTextStreams();
        this.historyPrefetch.stop();
        clearSessionWarmCache();
        const clearing = clearLocalHistoryCaches();
        this.localHistory = null;
        for (const id of [...this.historyWindows.keys()]) this.releaseSessionMessageCache(id);
        this.historyWindows.clear();
        this.liveTurnSilentNoop.clear();
        this.historyReplayCache.clear();
        this.historyWireProvenance.clear();
        this.memoryReadingStates.clear();
        await clearing;
    };

    public recordMessageOptionResponse = async (id: string, key: string, response: MessageOptionResponse): Promise<void> => {
        return this.editSessionMetadata(id, metadata => withMessageOptionResponse(metadata, key, response));
    };

    public recordStewardBotOnboarding = async (id: string, receipt: StewardBotOnboardingReceipt): Promise<boolean> => {
        let claimed = false;
        await this.editSessionMetadata(id, metadata => {
            const next = withStewardBotOnboardingReceipt(metadata, receipt);
            claimed = next !== metadata;
            return next;
        });
        return claimed;
    };

    public setSessionSnooze = async (id: string, expected: SessionSnooze | undefined, until: number | null | undefined): Promise<void> => {
        const sessions = storage.getState().sessions;
        const root = sessions[id];
        const activeId = root?.metadata?.conversationActiveSessionId ?? id;
        if (!root?.metadata || resolveConversationRootSessionId(sessions, id) !== id || !sessions[activeId]) {
            throw new Error('Conversation unavailable');
        }
        const next = until === undefined ? undefined : makeSessionSnooze(sessions[activeId], until, Date.now());
        await this.editSessionMetadata(id, metadata => {
            const active = storage.getState().sessions[activeId];
            if ((metadata.conversationActiveSessionId ?? id) !== activeId || metadata.conversationSwitch
                || metadata.conversationDeletePlan || !active
                || (next && sessionWakeTime(next, activeId === id ? { ...active, metadata } : active) === next.at)) {
                throw new Error('Conversation changed');
            }
            return withSessionSnooze(metadata, expected, next);
        });
    };

    // A visit consumes only a reminder that already fired. A concurrent
    // reschedule wins, and a failed acknowledgement leaves the reminder visible.
    public acknowledgeSessionSnooze = async (sessionId: string): Promise<void> => {
        const sessions = storage.getState().sessions;
        const id = sessions[sessionId]?.metadata?.conversationRootSessionId ?? sessionId;
        const root = sessions[id];
        const snooze = readSessionSnooze(root?.metadata);
        if (!snooze) return;
        const active = sessions[root.metadata?.conversationActiveSessionId ?? id];
        if (!active) return;
        const wake = sessionWakeTime(snooze, active);
        if (wake !== null && wake <= Date.now()) {
            await this.setSessionSnooze(id, snooze, undefined).catch(() => {});
        }
    };

    public dismissSessionActivity = async (id: string, activityTimestamp?: number): Promise<void> => {
        const sessions = storage.getState().sessions;
        const rootId = resolveConversationRootSessionId(sessions, id);
        const root = rootId ? sessions[rootId] : undefined;
        const activeId = root?.metadata?.conversationActiveSessionId ?? rootId;
        if (!rootId || !root?.metadata || !activeId || !sessions[activeId]
            || root.metadata.conversationSwitch || root.metadata.conversationDeletePlan) {
            throw new Error('Conversation unavailable');
        }
        const floorTs = typeof activityTimestamp === 'number' && Number.isFinite(activityTimestamp) && activityTimestamp > 0
            ? Math.floor(activityTimestamp)
            : 0;
        const at = floorTs > 0 ? floorTs : Date.now();
        await this.editSessionMetadata(rootId, metadata => {
            if ((metadata.conversationActiveSessionId ?? rootId) !== activeId
                || metadata.conversationSwitch || metadata.conversationDeletePlan) {
                throw new Error('Conversation changed');
            }
            return withSessionActivityDismissed(metadata, at);
        });
    };

    private editSessionMetadata = async (id: string, update: (metadata: Metadata) => Metadata): Promise<void> => {
        const session = storage.getState().sessions[id];
        const encryptionOwner = this.encryption;
        const encryption = encryptionOwner.getSessionEncryption(id);
        if (!session?.metadata || !encryption) throw new Error('Session is unavailable');
        const owner = this.captureHistoryOwner(id);
        const assertCurrent = () => {
            if (!owner.isCurrent() || !accountRuntimeCurrent() || this.encryption !== encryptionOwner
                || encryptionOwner.getSessionEncryption(id) !== encryption) throw new SessionWriteCancelled();
        };
        const result = await updateEncryptedSessionMetadata(id, session.metadata, session.metadataVersion, encryption,
            update, 3, assertCurrent);
        assertCurrent();
        const live = storage.getState().sessions[id];
        if (live && result.version >= live.metadataVersion) this.applySessions([{ ...live, metadata: result.metadata, metadataVersion: result.version }]);
    };

    public readSessionReadingState = (id: string): Promise<ReadingState | null> => this.localHistory?.readReadingState(id)
        ?? Promise.resolve(this.memoryReadingStates.get(id) ?? null);
    public saveSessionReadingState = async (id: string, state: ReadingState): Promise<void> => {
        if (this.localHistory) await this.localHistory.writeReadingState(id, state);
        else if (this.historyWindows.has(id)) this.memoryReadingStates.set(id, state);
    };
    public getLocalHistoryScope = (): LocalHistory | null => this.localHistory;
    private captureHistoryOwner = (sessionId: string, operation?: SessionMessageLoadOperation) => {
        const history = this.localHistory;
        const encryption = this.encryption;
        const fence = history?.captureSessionFence(sessionId);
        return { history, isCurrent: () => this.localHistory === history && this.encryption === encryption
            && (!operation || this.sessionMessageLoadGate.isCurrent(operation))
            && (!history || (fence !== undefined && history.isFenceCurrent(fence))) };
    };
    public getMessageWireId = (id: string, renderedId: string): string | null => {
        const normalizedId = storage.getState().sessionMessages[id]?.reducerState.messages.get(renderedId)?.realID;
        return normalizedId ? this.historyWireProvenance.get(id)?.get(normalizedId) ?? normalizedId : null;
    };
    public getMessageWireBlockKey = (id: string, renderedId: string): string | null => {
        const rows = storage.getState().sessionMessages[id]?.reducerState.messages;
        const row = rows?.get(renderedId);
        if (!row?.realID || !rows) return null;
        if (row.tool?.callId) return `tool:${row.tool.callId}`;
        const kind = row.text !== null ? 'text' : row.tool ? 'tool' : 'event';
        // Reducer text/thinking rows are inserted in normalized source-content
        // order (before display grouping/reversal), independently of random IDs
        // and viewport-node registration. Keep tools in their own namespace.
        const siblings = [...rows.values()].filter(candidate => candidate.realID === row.realID
            && (candidate.text !== null ? 'text' : candidate.tool ? 'tool' : 'event') === kind);
        return `${kind}:${siblings.findIndex(candidate => candidate.id === renderedId)}`;
    };
    public getMessageWireSeq = (id: string, renderedId: string): number | null => {
        const wireId = this.getMessageWireId(id, renderedId);
        return this.historyWindows.get(id)?.messages.find(message => message.id === wireId)?.seq ?? null;
    };
    public getHistoryBoundarySeq = (id: string, direction: 'older' | 'newer'): number | null => {
        const window = this.historyWindows.get(id);
        return (direction === 'older' ? window?.oldestSeq : window?.newestSeq) ?? null;
    };
    public resolveRenderedMessageId = (id: string, wireId: string): string | null => {
        const state = storage.getState().sessionMessages[id];
        return state?.messages.find(message => this.getMessageWireId(id, message.id) === wireId)?.id ?? null;
    };

    private retireObservedLocalMessages(sessionId: string, messages: readonly NormalizedMessage[]): void {
        const pending = this.sessionMessageCacheGenerations.get(sessionId)?.pendingLocalMessages;
        if (!pending) return;
        let observed = this.observedLocalMessageIds.get(sessionId);
        for (const message of messages) {
            const identities = [message.localId, message.id].filter((value): value is string => value !== null);
            for (const identity of identities) {
                if (!pending.delete(identity)) continue;
                observed ??= new Set();
                observed.add(identity);
            }
        }
        if (observed) this.observedLocalMessageIds.set(sessionId, observed);
    }

    private applyHistoryWindow = async (id: string, window: HistoryWindow, operation: SessionMessageLoadOperation,
        options: { retainCurrentWebRows?: boolean; retainCurrentRows?: boolean; anchorSeq?: number; direction?: 'older' | 'newer'; compact?: boolean; protectedRange?: HistoryViewportRange; viewport?: HistoryViewportReader; clearLatestVerification?: boolean } = {}): Promise<boolean> => {
        const owner = this.captureHistoryOwner(id, operation);
        const encryption = this.encryption.getSessionEncryption(id);
        if (!encryption) return false;
        const retainCurrentRows = options.retainCurrentRows === true
            || (Platform.OS === 'web' && options.retainCurrentWebRows === true);
        const normalized: NormalizedMessage[] = [];
        const normalizedWireIds = new Map<NormalizedMessage, string>();
        let replayRows: Map<string, HistoryReplayRow> | undefined;
        {
            const cached = this.historyReplayCache.get(id);
            const reusable = cached?.encryption === encryption ? cached.rows : undefined;
            const decoded = new Map<string, HistoryReplayRow>();
            while (true) {
                if (!owner.isCurrent() || this.encryption.getSessionEncryption(id) !== encryption) return false;
                if (retainCurrentRows) {
                    const current = this.historyWindows.get(id);
                    window = options.retainCurrentRows === true && window.messages.length === 0
                        && current?.isAtLatest === true ? current : retainMissingHistoryRows(window, current,
                            Math.max(this.pendingHistoryTargets.get(id) ?? 0, storage.getState().sessions[id]?.seq ?? 0));
                }
                // Reject a full protected viewport before doing crypto, and
                // only decrypt rows that can actually reach the projection.
                // Keep the raw candidate intact: input during an async decrypt
                // may move the viewport outside this first selected interval.
                let bounded = Platform.OS === 'web' ? boundHistoryWindow(window, { ...options,
                    readLiveStart: options.compact || retainCurrentRows ? this.liveHistoryStarts.get(id) : undefined,
                    protectedRange: options.viewport?.() ?? options.protectedRange }) : window;
                if (Platform.OS !== 'web' && options.retainCurrentRows === true && bounded.messages.length > historyNavigationWindowLimit()) {
                    const messages = bounded.messages.slice(-historyNavigationWindowLimit());
                    bounded = { ...bounded, messages, oldestSeq: messages[0]?.seq ?? null,
                        newestSeq: messages.at(-1)?.seq ?? null, hasMoreOlder: true };
                }
                const pending: ApiMessage[] = [];
                for (const wire of bounded.messages) {
                    const hit = decoded.get(wire.id) ?? reusable?.get(wire.id);
                    if (hit && sameHistoryWire(hit.wire, wire)) decoded.set(wire.id, hit);
                    else pending.push(wire);
                }
                if (pending.length === 0) {
                    window = bounded;
                    replayRows = new Map(window.messages.map(wire => [wire.id, decoded.get(wire.id)!]));
                    break;
                }
                const decrypted = await encryption.createDetached().decryptMessages(pending);
                if (!owner.isCurrent() || this.encryption.getSessionEncryption(id) !== encryption) return false;
                if (decrypted.length !== pending.length || decrypted.some(message => !message || message.content === null)) {
                    throw new Error('history-window-decrypt-failed');
                }
                pending.forEach((wire, index) => {
                    const message = decrypted[index]!;
                    decoded.set(wire.id, { wire, normalized: normalizeRawMessage(message.id, message.localId, message.createdAt, message.content!) });
                });
                // Re-sample both the live window and current viewport after
                // every await before selecting any additional required rows.
            }
            for (const { wire, normalized: value } of replayRows.values()) {
                if (value) { normalized.push(value); normalizedWireIds.set(value, wire.id); }
            }
            const sessionForCleanup = storage.getState().sessions[id];
            const continuationSource = sessionForCleanup?.metadata?.continuationOfSessionId;
            if (continuationSource && sessionForCleanup?.metadata?.continuationContext) {
                const afterSeq = sessionForCleanup.metadata.portableContextBoundary?.afterSeq ?? 0;
                const delivered = [...replayRows.values()].some(({ wire, normalized: row }) =>
                    wire.seq > afterSeq
                    && row?.role === 'user'
                    && row.meta?.continuationContextSourceId === continuationSource);
                if (delivered) {
                    this.continuationDeliveries.set(id, { owner: this.encryption, source: continuationSource, confirmed: true });
                    this.clearDeliveredContinuationContext(id, continuationSource);
                }
            }
        }
        // Flush any admitted live effects before replacing their projection;
        // the scheduled microtask must not resurrect rows evicted below.
        if (Platform.OS === 'web') this.drainQueuedMessages(id, new Set([
            ...(this.historyWireProvenance.get(id)?.keys() ?? []), ...normalized.map(message => message.id),
        ]));
        this.retireObservedLocalMessages(id, normalized);
        const retainedIds = new Set(window.messages.map(message => message.id));
        for (let i = normalized.length - 1; i >= 0; i--) {
            if (!retainedIds.has(normalizedWireIds.get(normalized[i])!)) normalized.splice(i, 1);
        }
        // A latest-window replacement contains acknowledged wire rows only.
        // Keep only unobserved local projections in the live view. Receipt
        // provenance stays separate so acknowledged rows cannot resurrect
        // after ordinary bounded retention evicts their remote echo.
        const generation = this.sessionMessageCacheGenerations.get(id);
        this.historyWireProvenance.set(id, new Map(normalized.map(message => [message.id, normalizedWireIds.get(message)!])));
        const accepted = window.isAtLatest ? [...(generation?.pendingLocalMessages?.values() ?? [])] : [];
        for (const message of accepted) {
            const represented = normalized.some(candidate => candidate.id === message.id
                || (message.localId !== null && candidate.localId === message.localId));
            if (!represented) normalized.push(message);
        }
        // Reproject only the bounded window; historical replay must not change
        // live session thinking/usage/permission mode or retain evicted reducer rows.
        const state = createReducer();
        const projected = reducer(state, normalized, window.isAtLatest ? storage.getState().sessions[id]?.agentState : null);
        const messages = projected.messages.sort((a, b) => b.createdAt - a.createdAt);
        this.historyWindows.set(id, window);
        if (replayRows) this.historyReplayCache.set(id, { encryption, rows: replayRows });
        this.sessionMessageFrontiers.set(id, { latestSeq: window.newestSeq ?? 0, olderBeforeSeq: window.oldestSeq,
            hasMoreOlder: window.hasMoreOlder });
        this.sessionCachedMessageSeqs.set(id, new Set(window.messages.map(message => message.seq)));
        const activeRoute = this.activeOpenSession;
        const canPreserveVerification = options.clearLatestVerification !== true
            && window.isAtLatest
            && activeRoute?.sessionId === id
            && this.sessionRouteOwnership.owns(activeRoute.owner);
        storage.setState(current => {
            const prevEpoch = current.sessionMessages[id]?.latestVerifiedOwnerEpoch ?? null;
            const latestVerifiedOwnerEpoch = canPreserveVerification && prevEpoch === activeRoute!.owner.ownerEpoch
                ? prevEpoch
                : null;
            return { sessionMessages: { ...current.sessionMessages, [id]: {
                messages, messagesMap: Object.fromEntries(messages.map(message => [message.id, message])), reducerState: state,
                isLoaded: true, latestAppliedSeq: window.newestSeq ?? 0, hasMoreOlder: window.hasMoreOlder, isLoadingOlder: false,
                hasMoreNewer: window.hasMoreNewer, isLoadingNewer: false, isAtLatest: window.isAtLatest,
                latestVerifiedOwnerEpoch,
            } } };
        });
        observeDurableSessionTextStream(id, normalized);
        this.recordRoutePageCommit(operation, window.newestSeq ?? 0);
        return true;
    };

    private loadHistoryBoundary = (id: string, direction: 'older' | 'newer' | 'latest', viewport?: HistoryViewportReader, verifyLatest = false, preserveReading = false): Promise<void> => {
        const existing = this.historyWindowLoads.get(id);
        if (existing && this.historyBoundaryLoadingTokens.get(id)?.isCurrent()) return existing;
        const history = this.localHistory;
        if (!history && Platform.OS !== 'web') return Promise.resolve();
        const pending = (async () => {
            const navigationWindowLimit = historyNavigationWindowLimit();
            let verifiedLatestFromNetwork = false;
            const current = this.historyWindows.get(id);
            if (!current && direction !== 'latest') return;
            if (current && direction === 'older' && !current.hasMoreOlder) return;
            const lease = this.sessionMessageLoadGate.currentLease(id) ?? this.sessionMessageLoadGate.enter(id);
            const operation = this.sessionMessageLoadGate.begin(lease);
            const owner = this.captureHistoryOwner(id, operation);
            const boundary = direction === 'older' ? current!.oldestSeq : direction === 'newer' ? current!.newestSeq : SEQ_BACKWARD_INITIAL_SENTINEL;
            if (boundary === null) return;
            // Loading belongs to the cache/request lifetime, not the projection
            // epoch: a foreground historical no-op may supersede that epoch.
            const cacheOwner = this.captureHistoryOwner(id);
            const cacheGeneration = this.sessionMessageCacheGenerations.get(id) ?? {};
            this.sessionMessageCacheGenerations.set(id, cacheGeneration);
            const loadingToken = { direction, ownsProjection: () => owner.isCurrent(), isCurrent: (): boolean => cacheOwner.isCurrent()
                && this.sessionMessageCacheGenerations.get(id) === cacheGeneration
                && this.historyBoundaryLoadingTokens.get(id) === loadingToken };
            this.historyBoundaryLoadingTokens.set(id, loadingToken);
            const field = direction === 'older' ? 'isLoadingOlder' : 'isLoadingNewer';
            const patch = (values: object) => storage.setState(state => state.sessionMessages[id] ? ({ sessionMessages: {
                ...state.sessionMessages, [id]: { ...state.sessionMessages[id], ...values },
            } }) : state);
            patch({ [field]: true, [direction === 'older' ? 'olderError' : 'newerError']: null });
            try {
                const reading = preserveReading ? await this.readSessionReadingState(id) : null;
                if (!owner.isCurrent()) return;
                const readingAnchor = reading && reading.followLatest !== true ? reading.anchorSeq : undefined;
                let latest = direction === 'latest' ? await history?.readWindow(id) ?? null : null;
                if (!owner.isCurrent()) return;
                if (latest && (!latest.isAtLatest || verifyLatest)) {
                    const afterSeq = latest.newestSeq ?? 0;
                    const response = await apiSocket.request(`/v3/sessions/${id}/messages?after_seq=${afterSeq}&limit=100`);
                    if (!owner.isCurrent()) return;
                    if (response.status === 404) { this.removeSessionLocally(id); return; }
                    if (!response.ok) throw new Error(`Latest history failed: ${response.status}`);
                    const data = await response.json() as V3GetSessionMessagesResponse;
                    if (!owner.isCurrent()) return;
                    verifiedLatestFromNetwork = true;
                    let committed = await history?.commitPage(id, { ...data, direction: 'newer', boundary: afterSeq });
                    if (!owner.isCurrent()) return;
                    let fallback = memoryHistoryPage(latest, data, 'newer');
                    // An explicit jump may skip an unread gap. At most two pages
                    // are requested; never walk all intervening history in the background.
                    if (data.hasMore) {
                        const tail = await this.fetchLatestMessagePageRaw(id);
                        if (!owner.isCurrent()) return;
                        committed = await history?.commitPage(id, { ...tail, direction: 'older', boundary: SEQ_BACKWARD_INITIAL_SENTINEL });
                        fallback = memoryHistoryPage(undefined, tail, 'latest');
                    }
                    latest = committed ? await history?.readWindow(id, { limit: 300 }) ?? fallback : fallback;
                }
                if (direction !== 'latest' || !latest) {
                    let page: HistoryPage | null = direction === 'older' ? await history?.readOlderPage(id, boundary!, 100) ?? null
                        : direction === 'newer' ? await history?.readNewerPage(id, boundary!, 100) ?? null : null;
                    if (!owner.isCurrent()) return;
                    if (!page && direction === 'older') {
                        await this.historyPrefetch.waitForPage(id, boundary!);
                        if (!owner.isCurrent()) return;
                        page = await history?.readOlderPage(id, boundary!, 100) ?? null;
                    }
                    if (!owner.isCurrent()) return;
                    if (!page) {
                        const response = await apiSocket.request(`/v3/sessions/${id}/messages?${direction === 'newer' ? 'after_seq' : 'before_seq'}=${boundary}&limit=100`);
                        if (!owner.isCurrent()) return;
                        if (response.status === 404) { this.removeSessionLocally(id); return; }
                        if (!response.ok) throw new Error(`History ${direction} failed: ${response.status}`);
                        if (direction === 'latest') verifiedLatestFromNetwork = true;
                        const data = await response.json() as V3GetSessionMessagesResponse;
                        if (!owner.isCurrent()) return;
                        page = { direction: direction === 'newer' ? 'newer' : 'older', boundary: boundary!, ...data };
                        const committed = await history?.commitPage(id, page);
                        if (!committed) {
                            // Quota failures keep the visible records and use the network
                            // page in memory. The durable cursor/coverage remains unchanged.
                            const memoryLimit = Platform.OS === 'web'
                                ? (current?.messages.length ?? 0) + page.messages.length
                                : navigationWindowLimit;
                            latest = memoryHistoryPage(current, page, direction, memoryLimit);
                        }
                    }
                    if (!latest) {
                        // Keep the previous visible edge within the next bounded window.
                        const anchorSeq = direction === 'latest' ? undefined : direction === 'older'
                            ? page!.messages[Math.max(0, page!.messages.length - 50)]?.seq ?? boundary!
                            : page!.messages[Math.min(49, page!.messages.length - 1)]?.seq ?? boundary!;
                        const expanded = await history?.readWindow(id, { anchorSeq, limit: navigationWindowLimit }) ?? null;
                        if (Platform.OS === 'web' && direction !== 'latest') {
                            // Merge overlapping rows before the shared cap is applied.
                            // Keep the previous visible edge as the projection anchor;
                            // offscreen evictions remain reloadable from durable history.
                            const source = expanded ?? page!;
                            latest = memoryHistoryPage(current, {
                                messages: source.messages,
                                hasMore: expanded
                                    ? direction === 'older' ? expanded.hasMoreOlder : expanded.hasMoreNewer
                                    : page!.hasMore,
                            }, direction, (current?.messages.length ?? 0) + source.messages.length);
                        } else {
                            latest = expanded;
                        }
                    }
                }
                if (latest && readingAnchor !== undefined) {
                    // 后台验证保留原阅读锚点；只有用户主动跳转才替换为最新尾部。
                    const anchored = await history?.readWindow(id, { anchorSeq: readingAnchor, limit: 300 });
                    if (!owner.isCurrent()) return;
                    if (anchored) latest = anchored;
                    else if (current) latest = { ...current,
                        isAtLatest: current.isAtLatest && latest.isAtLatest && current.newestSeq === latest.newestSeq,
                        hasMoreNewer: !current.isAtLatest || !latest.isAtLatest || current.newestSeq !== latest.newestSeq };
                }
                if (latest && owner.isCurrent()) {
                    const applied = await this.applyHistoryWindow(id, latest, operation, {
                        retainCurrentWebRows: direction !== 'latest',
                        clearLatestVerification: true,
                        ...(direction !== 'latest' ? { direction, anchorSeq: boundary!, viewport } : {}),
                    });
                    if (applied && direction === 'latest' && verifiedLatestFromNetwork && latest.isAtLatest) {
                        this.markLatestVerified(id, operation);
                    }
                }
            } catch (error) {
                if (owner.isCurrent()) patch({ [direction === 'older' ? 'olderError' : 'newerError']: error instanceof Error ? error.message : 'History unavailable' });
            } finally {
                if (loadingToken.isCurrent()) {
                    patch({ [field]: false, ...(!owner.isCurrent()
                        ? { [direction === 'older' ? 'olderError' : 'newerError']: 'History load interrupted. Retry.' } : {}) });
                }
                if (this.historyBoundaryLoadingTokens.get(id) === loadingToken) this.historyBoundaryLoadingTokens.delete(id);
            }
        })().finally(() => { if (this.historyWindowLoads.get(id) === pending) this.historyWindowLoads.delete(id); });
        this.historyWindowLoads.set(id, pending); return pending;
    };
    public retryLatestMessageVerification = (id: string): Promise<void> => this.loadHistoryBoundary(id, 'latest', undefined, true, true);

    public loadNewerMessages = (id: string, viewport?: HistoryViewportReader): Promise<void> => this.historyWindows.get(id)?.hasMoreNewer === false
        ? Promise.resolve() : this.loadHistoryBoundary(id, 'newer', viewport);
    public jumpToLatestMessages = async (id: string): Promise<void> => {
        const history = this.localHistory;
        const encryption = this.encryption;
        const pending = this.historyWindowLoads.get(id);
        if (pending) await pending;
        if (this.localHistory !== history || this.encryption !== encryption) return;
        const route = this.activeOpenSession;
        const verifyLatest = route?.sessionId === id && this.sessionRouteOwnership.owns(route.owner);
        if (pending && this.historyWindows.get(id)?.isAtLatest && (!verifyLatest
            || storage.getState().sessionMessages[id]?.latestVerifiedOwnerEpoch === route.owner.ownerEpoch)) return;
        // 当前会话回到最新时校验网络；离线路径继续允许浏览完整缓存。
        await this.loadHistoryBoundary(id, 'latest', undefined, verifyLatest);
    };

    private reconcileHistory = (): Promise<void> => {
        if (this.changesInFlight) return this.changesInFlight;
        const history = this.localHistory;
        const credentials = this.credentials;
        if (!credentials) return Promise.resolve();
        if (!history) {
            if (Platform.OS === 'web') return Promise.resolve();
            const request = this.reconcileNativeHistory(credentials).finally(() => {
                if (this.changesInFlight === request) this.changesInFlight = null;
            });
            this.changesInFlight = request;
            return request;
        }
        const request = (async () => {
            const capability = await reconcileSessionHistory(history, {
                fetchChanges: cursor => fetchSessionChanges(credentials, cursor),
                fetchSnapshot: id => fetchSessionSnapshot(credentials, id),
                applySnapshot: async snapshot => { await this.writeSessionSnapshots(async () => [snapshot]); },
                deleteSession: id => this.removeSessionLocally(id),
                isCurrent: () => this.localHistory === history,
            });
            if (this.localHistory !== history) return;
            this.changesSupported = capability === 'supported';
            const visibleIds = new Set<string>();
            const primaryId = storage.getState().currentViewingSessionId ?? this.sessionRouteOwnership.current()?.sessionId;
            if (primaryId) visibleIds.add(primaryId);
            for (const secondaryId of this.secondarySessionLeases.keys()) {
                visibleIds.add(secondaryId);
            }
            if (capability === 'unsupported') {
                // Old servers still support lightweight per-session snapshots.
                // Their seq includes metadata events, so an ambiguous increase may
                // require an empty forward request, but unchanged seq never does.
                for (const id of visibleIds) {
                    const owner = this.captureHistoryOwner(id);
                    const previous = await history.readSnapshot(id);
                    if (!owner.isCurrent()) return;
                    const fresh = await fetchSessionSnapshot(credentials, id);
                    if (!owner.isCurrent()) return;
                    if (!fresh) this.removeSessionLocally(id);
                    else {
                        await this.writeSessionSnapshots(async () => [fresh]);
                        if (!owner.isCurrent()) return;
                        if (!previous || fresh.seq > previous.seq) await this.loadHistoryBoundary(id, 'newer');
                    }
                }
                return;
            }
            for (const id of visibleIds) {
                const window = this.historyWindows.get(id);
                const change = await history.readChange(id);
                if (window && change && change.lastMessageSeq > (window.newestSeq ?? 0)) {
                    if (window.isAtLatest) await this.loadHistoryBoundary(id, Platform.OS === 'web' ? 'newer' : 'latest');
                    else storage.setState(state => ({ sessionMessages: { ...state.sessionMessages, [id]: {
                        ...state.sessionMessages[id], hasMoreNewer: true, isAtLatest: false,
                    } } }));
                }
            }
        })().finally(() => { if (this.changesInFlight === request) this.changesInFlight = null; });
        this.changesInFlight = request; return request;
    };

    private reconcileNativeHistory = async (credentials: AuthCredentials): Promise<void> => {
        const owner = this.captureHistoryOwner('');
        const current = () => owner.isCurrent() && this.credentials === credentials;
        let cursor = this.nativeHistoryCursor;
        let reset = false;
        let supported = true;
        const changes = new Map<string, import('./apiSessionChanges').SessionChange>();
        while (current()) {
            await userInteractionPriority.wait();
            if (!current()) return;
            const page = await fetchSessionChanges(credentials, cursor);
            if (!current()) return;
            if (page.kind === 'unsupported') { supported = false; break; }
            if (page.kind === 'reset') {
                if (reset) throw new Error('Repeated native history cursor reset');
                cursor = undefined;
                reset = true;
                changes.clear();
                continue;
            }
            for (const change of page.changes) changes.set(change.sessionId, change);
            if (page.hasMore && page.nextCursor === cursor) throw new Error('Native history pagination stalled');
            cursor = page.nextCursor;
            if (!page.hasMore) break;
        }
        if (!current()) return;
        const deletedIds = [...changes.values()].filter(change => change.deleted).map(change => change.sessionId);
        // Fence the entire server-confirmed set before the first scheduler yield.
        if (deletedIds.length) {
            const deletionGeneration = ++this.sessionMutationGeneration;
            for (const id of deletedIds) this.sessionDeletionMutationGenerations.set(id, deletionGeneration);
            // Bound all per-session invalidation/runtime cleanup as well as IO.
            for (let offset = 0; offset < deletedIds.length; offset += 64) {
                await new Promise<void>(resolve => setTimeout(resolve, 0));
                await userInteractionPriority.wait();
                if (!current()) return;
                this.removeSessionsLocally(deletedIds.slice(offset, offset + 64));
            }
        }
        const verifyUnknown = this.nativeHistoryCursor === undefined || reset || !supported;
        const ids = Object.keys(storage.getState().sessions).filter(id => {
            const change = changes.get(id);
            const session = storage.getState().sessions[id];
            return change
                ? !change.deleted && (change.metadataVersion > session.metadataVersion || change.agentStateVersion > session.agentStateVersion)
                : verifyUnknown;
        });
        // Only refresh cached identities, not every historical body/snapshot.
        // Absence from a bounded list or a changes page is never a tombstone.
        // Keep the existing four-request concurrency, but commit each group
        // once. Per-row writers repeatedly parsed/serialized the entire warm
        // cache and never reached the writer's internal between-batch yield.
        const batchSize = 4;
        let failure: PromiseRejectedResult | undefined;
        for (let offset = 0; offset < ids.length; offset += batchSize) {
            if (offset > 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
            await userInteractionPriority.wait();
            if (!current()) return;
            const expected = new Map<string, { metadataVersion: number; agentStateVersion: number }>();
            let requestFailure: PromiseRejectedResult | undefined;
            let allRequestsFailed = false;
            // Capture the writer's deletion generation BEFORE starting HTTP.
            // Fetching outside this writer could resurrect a deleted session.
            await this.writeSessionSnapshots(async () => {
                const results = await Promise.allSettled(ids.slice(offset, offset + batchSize).map(async id => {
                    if (!current() || !storage.getState().sessions[id]) return null;
                    const fresh = await fetchSessionSnapshot(credentials, id);
                    if (!current()) return null;
                    if (!fresh) { this.removeSessionLocally(id); return null; }
                    expected.set(id, {
                        metadataVersion: Math.max(changes.get(id)?.metadataVersion ?? 0, fresh.metadataVersion),
                        agentStateVersion: Math.max(changes.get(id)?.agentStateVersion ?? 0, fresh.agentStateVersion),
                    });
                    return fresh;
                }));
                requestFailure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
                allRequestsFailed = results.every(result => result.status === 'rejected');
                // Healthy responses still commit when another request fails;
                // the cursor stays unchanged so the failed row can be retried.
                return results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
            });
            if (!current()) return;
            for (const [id, version] of expected) {
                const applied = storage.getState().sessions[id];
                // Skipped decryption or a stale response must not acknowledge
                // a change whose snapshot is still missing locally.
                if (applied && (applied.metadataVersion < version.metadataVersion || applied.agentStateVersion < version.agentStateVersion)) {
                    failure ??= { status: 'rejected', reason: new Error('Native history snapshot was not applied') };
                }
            }
            failure ??= requestFailure;
            // One broken row must not starve later healthy rows on every retry.
            // A completely failed network batch stops further requests instead.
            if (allRequestsFailed) break;
        }
        if (current() && failure) throw failure.reason;
        // Failed page/metadata reads leave the old cursor for the next retry.
        if (current() && supported) this.nativeHistoryCursor = cursor;
    };

    private refreshSessionsAfterReconnect = async (): Promise<void> => {
        const history = this.localHistory;
        const credentials = this.credentials;
        this.requestBoundedSessionBootstrap();
        if (this.shouldPrioritizeInitialSessionRoute()) {
            this.historyReconciliationDeferred = true;
            return;
        }
        this.historyReconciliationDeferred = false;
        const canReconcile = Boolean(history) || (Platform.OS !== 'web' && Boolean(credentials));
        if (!canReconcile) return;
        const earlierReconciliation = this.changesInFlight;
        if (earlierReconciliation) {
            await earlierReconciliation;
            if (this.localHistory !== history || this.credentials !== credentials) return;
        }
        await this.reconcileHistory();
    };

    private restoreSessionWarmCache = async (): Promise<void> => {
        const accountKey = this.sessionWarmCacheAccountKey;
        if (!accountKey) return;
        const warmCache = loadSessionWarmCache(accountKey);
        if (warmCache.snapshots.length === 0) return;
        const owner = this.captureHistoryOwner('');
        const current = () => owner.isCurrent() && this.sessionWarmCacheAccountKey === accountKey;
        // Use the writer's bounded batches and real task yields. Restoring one
        // snapshot per call bypassed that scheduler and rebuilt the entire list
        // for every cached session in one uninterrupted microtask chain.
        let restored: HydratedSession[];
        try {
            restored = await this.writeSessionSnapshots(async () => ({ cached: warmCache.snapshots }));
        } catch {
            // Warm state is optional. Let normal network bootstrap recover from
            // a store/cache failure instead of failing authenticated startup.
            return;
        }
        if (!current()) return;
        const restoredIds = new Set(restored.map(session => session.id));
        for (const snapshot of warmCache.snapshots) {
            // The writer isolates corrupt ciphertext within each batch, so a
            // bad entry still cannot prevent healthy sessions from restoring.
            if (!restoredIds.has(snapshot.id)) removeSessionFromWarmCache(accountKey, snapshot.id);
        }
        for (const [sessionId, page] of Object.entries(warmCache.latestPages)) {
            if (!current()) return;
            if (!storage.getState().sessions[sessionId]) continue;
            try {
                this.retainSessionMessageCache(sessionId);
                const lease = this.sessionMessageLoadGate.enter(sessionId);
                await this.applyLatestMessagePage(sessionId, page, this.sessionMessageLoadGate.begin(lease), 'warm-cache');
            } catch {
                if (current()) removeSessionFromWarmCache(accountKey, sessionId);
            }
        }
        if (current() && restored.length > 0) storage.getState().applyReady();
    };

    async #init() {
        this.scheduledTasks.beginAccount();
        this.sessionEventCursors.clear();
        this.sessionHydrations.clear();
        // Scheduler intent belongs to one authenticated account only. Late
        // completions from the previous account are fenced by credential
        // identity and must leave no work for the next account to consume.
        this.initialSessionBootstrapDeferred = false;
        this.boundedSessionBootstrapDeferred = false;
        this.historyReconciliationDeferred = false;

        // Subscribe to updates
        this.subscribeToUpdates();

        // Sync initial PostHog opt-out state with stored settings
        if (tracking) {
            const currentSettings = storage.getState().settings;
            if (currentSettings.analyticsOptOut) {
                tracking.optOut();
            } else {
                tracking.optIn();
            }
        }

        // Invalidate sync
        log.log('🔄 #init: Invalidating all syncs');
        void this.bootstrapSessions();
        this.settingsSync.invalidate();
        this.profileSync.invalidate();
        this.purchasesSync.invalidate();
        this.machinesSync.invalidate();
        this.pushTokenSync.invalidate();
        this.nativeUpdateSync.invalidate();
        this.artifactsSync.invalidate();
        this.feedSync.invalidate();
        this.pluginCatalogStore.beginAccount();
        this.pluginCatalogSync.invalidate();
        log.log('🔄 #init: All syncs invalidated, including artifacts');

    }

    private fetchPluginCatalog = async () => {
        const accountGeneration = this.pluginCatalogStore.beginRefresh();
        try {
            const catalog = await getPluginCatalog();
            this.pluginCatalogStore.resolve(catalog.plugins, accountGeneration);
        } catch (error) {
            this.pluginCatalogStore.reject(accountGeneration);
            throw error;
        }
    }

    getPluginCatalogSnapshot = (): PluginCatalogSnapshot => this.pluginCatalogStore.getSnapshot();

    getPluginConfigurationDraftScope = (): number => this.pluginCatalogStore.getConfigurationDraftScope();

    isPluginConfigurationDraftScopeCurrent = (scope: number): boolean => (
        this.pluginCatalogStore.isConfigurationDraftScopeCurrent(scope)
    );

    getPluginConfigurationDraft = (
        pluginId: string,
        pluginVersion: string,
        scope?: number,
    ): Record<string, string> | undefined => (
        this.pluginCatalogStore.getConfigurationDraft(pluginId, pluginVersion, scope)
    );

    setPluginConfigurationDraft = (
        pluginId: string,
        pluginVersion: string,
        draft: Record<string, string>,
        scope?: number,
    ): void => {
        this.pluginCatalogStore.setConfigurationDraft(pluginId, pluginVersion, draft, scope);
    };

    clearPluginConfigurationDraft = (
        pluginId: string,
        pluginVersion: string,
        expectedDraft?: Record<string, string>,
        scope?: number,
    ): void => {
        this.pluginCatalogStore.clearConfigurationDraft(pluginId, pluginVersion, expectedDraft, scope);
    };

    setPluginInstallationStatus = (
        pluginId: string,
        status: import('@slopus/happy-wire').PluginInstallationStatus,
        scope?: number,
    ): void => {
        this.pluginCatalogStore.setPluginInstallationStatus(pluginId, status, scope);
    };

    subscribePluginCatalog = (listener: () => void): (() => void) => {
        return this.pluginCatalogStore.subscribe(listener);
    }

    refreshPluginCatalog = async (): Promise<PluginCatalogResponse> => {
        await this.pluginCatalogSync.invalidateAndAwait();
        return { plugins: [...this.pluginCatalogStore.getSnapshot().plugins] };
    }


    onSessionVisible = (sessionId: string, options?: { loadMessages?: boolean }) => {
        this.retainSessionMessageCache(sessionId);
        if (options?.loadMessages !== false) {
            this.getMessagesSync(sessionId).invalidate();
        }

        // Also invalidate git status sync for this session
        gitStatusSync.getSync(sessionId).invalidate();

        // Notify voice assistant about session visibility
        const session = storage.getState().sessions[sessionId];
        if (session) {
            void this.acknowledgeSessionSnooze(sessionId);
            voiceHooks.onSessionFocus(sessionId, session.metadata || undefined);
        }
    }

    ensureMessagesLoaded = async (sessionId: string): Promise<void> => {
        await this.getMessagesSync(sessionId).invalidateAndAwait();
    }

    private getMessagesSync(sessionId: string): CoalescingMessageSync {
        const lease = this.sessionMessageLoadGate.currentLease(sessionId)
            ?? this.sessionMessageLoadGate.enter(sessionId);
        let sync = this.messagesSync.get(sessionId);
        if (!sync || sync.lease !== lease) {
            sync?.stop();
            let retryPending = false;
            sync = new CoalescingMessageSync(lease, async () => {
                const owner = this.captureHistoryOwner(sessionId);
                while (owner.isCurrent() && this.sessionMessageLoadGate.isLeaseCurrent(lease)) {
                    const operation = this.sessionMessageLoadGate.begin(lease);
                    const route = this.activeOpenSession;
                    if (retryPending && route?.sessionId === sessionId && route.messageLease === lease
                        && !route.cancelled && this.sessionRouteOwnership.owns(route.owner)
                        && this.sessionMessageLoadGate.isCurrent(operation)) {
                        markSessionCriticalPathHydrationRetry();
                    }
                    try {
                        await this.fetchMessages(sessionId, operation);
                        retryPending = false;
                        if (this.sessionMessageLoadGate.isCurrent(operation)) return;
                        // A history navigation can supersede this request without
                        // applying the live target. Let that navigation finish, then
                        // resume catch-up only if it still displays the latest edge.
                        // Otherwise CoalescingMessageSync sees no progress and stops
                        // permanently when the final result was the last socket event.
                        await this.historyWindowLoads.get(sessionId);
                        if (!owner.isCurrent() || !this.sessionMessageLoadGate.isLeaseCurrent(lease)) return;
                        // Native pagination without IndexedDB waits on this lock
                        // instead of historyWindowLoads. Drain its queued work
                        // before a new load epoch could cancel that navigation.
                        await this.getSessionMessageLock(sessionId).inLock(() => undefined);
                        if (this.historyWindows.get(sessionId)?.isAtLatest === false) return;
                    } catch (error) {
                        retryPending = true;
                        throw error;
                    }
                }
            }, () => this.getSessionProjectedMessageSeq(sessionId), () => (
                this.sessionMessageLoadGate.isLeaseCurrent(lease)
            ));
            this.messagesSync.set(sessionId, sync);
        }
        return sync;
    }

    private isSecondarySessionActive(sessionId: string): boolean {
        return (this.secondarySessionLeases.get(sessionId)?.size ?? 0) > 0;
    }

    private isVisibleSession(sessionId: string): boolean {
        return storage.getState().currentViewingSessionId === sessionId
            || this.sessionRouteOwnership.ownsSession(sessionId)
            || this.isSecondarySessionActive(sessionId);
    }

    private retainSessionMessageCache(sessionId: string): void {
        if (!this.sessionMessageCacheGenerations.has(sessionId)) {
            this.sessionMessageCacheGenerations.set(sessionId, {});
        }
        // Pin all mounted visible primary and secondary owners so opening child side
        // chats can never evict the mounted parent conversation from the 3-entry LRU (R2-P1-5).
        for (const evictedSessionId of this.sessionMessageRetention.touch(sessionId, id => this.isVisibleSession(id))) {
            this.releaseSessionMessageCache(evictedSessionId, false);
        }
    }

    private releaseSessionMessageCache(sessionId: string, removeFromRetention = true): void {
        if (this.sessionRouteOwnership.ownsSession(sessionId)) sessionTextStream.activate(null);
        if (this.sessionRouteOwnership.ownsSession(sessionId)) this.historyPrefetch.stop();
        this.historyWindows.delete(sessionId);
        this.historyReplayCache.delete(sessionId);
        this.historyWireProvenance.delete(sessionId);
        this.memoryReadingStates.delete(sessionId);
        this.historyWindowLoads.delete(sessionId);
        this.historyBoundaryLoadingTokens.delete(sessionId);
        const messageSync = this.messagesSync.get(sessionId);
        messageSync?.stop();
        this.messagesSync.delete(sessionId);
        this.sessionMessageLoadGate.invalidate(sessionId);
        this.sessionMessageCacheGenerations.delete(sessionId);
        this.observedLocalMessageIds.delete(sessionId);
        this.sessionOlderLoadingTokens.delete(sessionId);
        this.sessionMessageFrontiers.delete(sessionId);
        this.sessionCachedMessageSeqs.delete(sessionId);
        this.sessionMessageLocks.delete(sessionId);
        this.sessionMessageQueue.delete(sessionId);
        this.sessionQueueProcessing.delete(sessionId);
        if (removeFromRetention) {
            this.sessionMessageRetention.remove(sessionId);
        }
        storage.setState((state) => {
            if (!state.sessionMessages[sessionId]) return state;
            const { [sessionId]: _released, ...sessionMessages } = state.sessionMessages;
            return { sessionMessages };
        });
    }

    private getSendSync(sessionId: string): InvalidateSync {
        let sync = this.sendSync.get(sessionId);
        if (!sync) {
            sync = new InvalidateSync(() => this.flushOutbox(sessionId));
            this.sendSync.set(sessionId, sync);
        }
        return sync;
    }

    private enqueueMessages(sessionId: string, messages: NormalizedMessage[], latestSeq?: number) {
        if (messages.length === 0) {
            return;
        }

        let queue = this.sessionMessageQueue.get(sessionId);
        if (!queue) {
            queue = [];
            this.sessionMessageQueue.set(sessionId, queue);
        }
        queue.push(...messages);
        if (latestSeq !== undefined) {
            for (const message of messages) this.queuedMessageSeqs.set(message, latestSeq);
        }

        this.scheduleQueuedMessagesProcessing(sessionId);
    }

    private containsMutableToolResult(sessionId: string, messages: NormalizedMessage[]): boolean {
        return messages.some((message) => (
            message.role === 'agent'
            && message.content.some((content) => (
                content.type === 'tool-result'
                && storage.getState().isMutableToolCall(sessionId, content.tool_use_id)
            ))
        ));
    }

    private getSessionMessageLock(sessionId: string): AsyncLock {
        let lock = this.sessionMessageLocks.get(sessionId);
        if (!lock) {
            lock = new AsyncLock();
            this.sessionMessageLocks.set(sessionId, lock);
        }
        return lock;
    }

    public awaitLocalMessageProjection = async (
        sessionId: string,
        localIds: readonly string[],
        receipt?: LocalMessageQueueReceipt,
    ): Promise<boolean> => {
        if (localIds.length === 0 || localIds.some(id => typeof id !== 'string' || !id.trim())) return false;
        if (!storage.getState().sessions[sessionId]) return false;
        let generation = this.sessionMessageCacheGenerations.get(sessionId);
        if (receipt) {
            const accepted = this.acceptedLocalMessageReceipts.get(sessionId)?.get(receipt);
            if (!accepted || receipt.sessionId !== sessionId
                || localIds.length !== receipt.localIds.length
                || receipt.localIds.some(id => !localIds.includes(id))) return false;
            const cache = storage.getState().sessionMessages[sessionId];
            const isProjected = !!cache && localIds.every(id => {
                const messageId = cache.reducerState.localIds.get(id);
                if (messageId !== undefined) return cache.messagesMap[messageId]?.kind === 'user-text';
                const normalizedId = generation?.localMessageIds?.get(id);
                const fileId = normalizedId ? cache.reducerState.toolIdToMessageId.get(normalizedId) : undefined;
                return fileId !== undefined && cache.reducerState.messages.get(fileId)?.realID === normalizedId;
            });
            if (!generation || localIds.some(id => !generation?.localMessageIds?.has(id)) || !isProjected) {
                // A retained generation knows whether its local display was
                // already observed remotely. Receipt retries may rebuild a
                // pending projection, but must never revive an echoed row
                // merely because bounded latest retention later evicted it.
                const observed = this.observedLocalMessageIds.get(sessionId);
                if (observed && accepted.some(message => observed.has(message.localId ?? message.id))) {
                    return false;
                }
                // A background gap/retention eviction discards the display
                // generation, not the accepted encrypted send. Restore from the
                // original receipt's exact normalized entries, even after ACK
                // removed the outbox. No ID/order inference or network work.
                generation ??= {};
                generation.localMessageIds ??= new Map();
                generation.acceptedLocalMessages ??= new Map();
                generation.pendingLocalMessages ??= new Map();
                for (const message of accepted) {
                    const identity = message.localId ?? message.id;
                    generation.localMessageIds.set(identity, message.id);
                    generation.acceptedLocalMessages.set(identity, message);
                    generation.pendingLocalMessages.set(identity, message);
                }
                this.sessionMessageCacheGenerations.set(sessionId, generation);
                this.applyMessages(sessionId, [...accepted]);
            }
        }
        if (!generation) return false;
        const acceptedIds = generation.localMessageIds;
        if (!acceptedIds || localIds.some(id => !acceptedIds.has(id))) return false;

        // Drain the receipt's local entries synchronously so navigation need
        // not wait for the scheduled projection microtask. Preserve queue order
        // and leave realtime entries for the normal projection task.
        // Reducer commits are synchronous, so no network writer can interleave.
        const ids = new Set(localIds);
        const queue = this.sessionMessageQueue.get(sessionId);
        if (queue) {
            const local = queue.filter(message => message.localId !== null
                && ids.has(message.localId) && acceptedIds.get(message.localId) === message.id);
            if (local.length > 0) {
                const projected = new Set(local);
                this.sessionMessageQueue.set(sessionId, queue.filter(message => !projected.has(message)));
                this.applyMessages(sessionId, local);
            }
        }

        // Let the accepted store commit settle and reject deletion/eviction
        // occurring before the caller transfers its draft to the route.
        await Promise.resolve();
        const state = storage.getState();
        const cache = state.sessionMessages[sessionId];
        return !!state.sessions[sessionId]
            && this.sessionMessageCacheGenerations.get(sessionId) === generation
            && !!cache
            && localIds.every(id => {
                // The reducer assigns display IDs; resolve each literal receipt
                // ID through its deduplication index, never by array position.
                const messageId = cache.reducerState.localIds.get(id);
                if (messageId !== undefined) {
                    const message = cache.messagesMap[messageId];
                    return message?.kind === 'user-text' && message.localId === id;
                }
                // File envelopes normalize into tool calls with a distinct
                // envelope ID and intentionally have no display localId.
                const normalizedId = acceptedIds.get(id)!;
                const fileId = cache.reducerState.toolIdToMessageId.get(normalizedId);
                if (fileId === undefined || cache.reducerState.messages.get(fileId)?.realID !== normalizedId) return false;
                const file = cache.messagesMap[fileId];
                return file?.kind === 'tool-call' && file.tool.name === 'file';
            });
    };

    private scheduleQueuedMessagesProcessing(sessionId: string) {
        if (this.sessionQueueProcessing.has(sessionId)) {
            return;
        }

        const task = {};
        this.sessionQueueProcessing.set(sessionId, task);
        // Projection commits are synchronous. Network/history work may keep
        // the fetch lock for seconds; an already admitted live row must not
        // wait for that lock to reach the transcript. Coalesce this JS turn.
        queueMicrotask(() => {
            // Releasing/remounting a cache cancels the old task. Its callback
            // must neither drain the new queue nor clear the new task's token.
            if (this.sessionQueueProcessing.get(sessionId) !== task) return;
            try {
                this.drainQueuedMessages(sessionId);
            } finally {
                if (this.sessionQueueProcessing.get(sessionId) === task) {
                    this.sessionQueueProcessing.delete(sessionId);
                    if (this.sessionMessageQueue.get(sessionId)?.length) {
                        this.scheduleQueuedMessagesProcessing(sessionId);
                    }
                }
            }
        });
    }

    private drainQueuedMessages(sessionId: string, wireIds?: Set<string>): void {
        const apply = (batch: NormalizedMessage[]) => {
            const seqs = batch.flatMap(message => {
                const seq = this.queuedMessageSeqs.get(message);
                return seq === undefined ? [] : [seq];
            });
            this.applyMessages(sessionId, batch, seqs.length ? Math.max(...seqs) : undefined);
        };
        const pending = this.sessionMessageQueue.get(sessionId);
        if (pending?.length && wireIds) {
            // Unrelated/local-only queued rows are not certified by this wire
            // replacement. Leave them owned by the normal projection queue.
            const batch = pending.filter(message => wireIds.has(message.id));
            for (let index = pending.length - 1; index >= 0; index--) {
                if (wireIds.has(pending[index].id)) pending.splice(index, 1);
            }
            if (batch.length) apply(batch);
            return;
        }
        while (pending?.length) apply(pending.splice(0, pending.length));
    }

    private hasPendingOutboxMessages() {
        if (this.sendAbortControllers.size > 0) {
            return true;
        }
        for (const [sessionId, messages] of this.pendingOutbox) {
            if (isRetiredSession(storage.getState().sessions[sessionId] ?? {})) continue;
            if (messages.some(message => !message.deferred && !message.blocked)) {
                return true;
            }
        }
        return false;
    }

    private maybeStartBackgroundSendWatchdog() {
        if (Platform.OS === 'web' || this.appState === 'active') {
            return;
        }
        if (!this.hasPendingOutboxMessages() || this.backgroundSendTimeout) {
            return;
        }

        log.log('📨 Pending messages detected in background. Starting 30s send watchdog.');
        this.backgroundSendStartedAt = Date.now();
        this.backgroundSendTimeout = setTimeout(() => {
            this.backgroundSendTimeout = null;
            void this.handleBackgroundSendTimeout();
        }, Sync.BACKGROUND_SEND_TIMEOUT_MS);
        void this.scheduleBackgroundSendTimeoutNotification();
    }

    private clearBackgroundSendWatchdog() {
        if (this.backgroundSendTimeout) {
            clearTimeout(this.backgroundSendTimeout);
            this.backgroundSendTimeout = null;
        }
        this.backgroundSendStartedAt = null;
    }

    private async scheduleBackgroundSendTimeoutNotification() {
        if (Platform.OS === 'web' || this.backgroundSendNotificationId) {
            return;
        }
        try {
            this.backgroundSendNotificationId = await Notifications.scheduleNotificationAsync({
                content: {
                    title: 'Message not sent',
                    body: 'A message is still sending in the background. It will fail in 30 seconds if not delivered.',
                    sound: true
                },
                trigger: {
                    type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
                    seconds: Math.ceil(Sync.BACKGROUND_SEND_TIMEOUT_MS / 1000)
                }
            });
        } catch (error) {
            log.log(`Failed to schedule background send timeout notification: ${error}`);
        }
    }

    private async cancelBackgroundSendTimeoutNotification() {
        if (!this.backgroundSendNotificationId) {
            return;
        }
        try {
            await Notifications.cancelScheduledNotificationAsync(this.backgroundSendNotificationId);
        } catch (error) {
            log.log(`Failed to cancel background send timeout notification: ${error}`);
        } finally {
            this.backgroundSendNotificationId = null;
        }
    }

    private async notifyMessageSendFailed() {
        if (Platform.OS === 'web') {
            return;
        }
        try {
            await Notifications.scheduleNotificationAsync({
                content: {
                    title: 'Message failed',
                    body: 'A message failed to send while the app was in background. Open Paws and retry.',
                    sound: true
                },
                trigger: null
            });
        } catch (error) {
            log.log(`Failed to schedule message failure notification: ${error}`);
        }
    }

    private failPendingOutboxMessages(reasonText: string) {
        for (const controller of this.sendAbortControllers.values()) {
            controller.abort();
        }
        this.sendAbortControllers.clear();

        const now = Date.now();
        const sessionIds: string[] = [];
        for (const [sessionId, pending] of this.pendingOutbox) {
            if (isRetiredSession(storage.getState().sessions[sessionId] ?? {})) continue;
            if (!pending.some(message => !message.deferred && !message.blocked)) {
                continue;
            }
            const protectedMessages = pending.filter(message => message.deferred || message.blocked);
            pending.splice(0, pending.length, ...protectedMessages);
            if (!pending.length) this.pendingOutbox.delete(sessionId);
            this.continuationDeliveries.delete(sessionId);
            sessionIds.push(sessionId);
        }

        for (const sessionId of sessionIds) {
            this.enqueueMessages(sessionId, [{
                id: randomUUID(),
                localId: null,
                createdAt: now,
                role: 'event',
                isSidechain: false,
                content: {
                    type: 'message',
                    message: reasonText
                }
            }]);
        }
    }

    private async handleBackgroundSendTimeout() {
        if (!this.hasPendingOutboxMessages()) {
            await this.cancelBackgroundSendTimeoutNotification();
            this.backgroundSendStartedAt = null;
            return;
        }

        await this.cancelBackgroundSendTimeoutNotification();
        await this.notifyMessageSendFailed();
        this.failPendingOutboxMessages('Message failed to send in background after 30s. Please retry.');
        this.backgroundSendStartedAt = null;
    }

    /**
     * Upload attachments for a session. Images stay E2E-encrypted; audio/video
     * stream directly to private object storage without entering JS memory.
     * Returns UploadedAttachment records to embed as file events before the text message.
     * Failures are logged and skipped rather than aborting the whole message send.
     */
    private async uploadAttachmentsForSession(
        sessionId: string,
        attachments: AttachmentPreview[],
        isCurrent: () => boolean = () => true,
    ): Promise<{ uploaded: UploadedAttachment[]; failed: number }> {
        if (!this.credentials) return { uploaded: [], failed: attachments.length };

        const blobKey = this.encryption.getSessionBlobKey(sessionId);
        const credentials = this.credentials;
        const assertCurrent = () => { if (!isCurrent()) throw new Error('local-message-session-unavailable'); };

        const uploaded: UploadedAttachment[] = [];
        let failed = 0;

        for (const attachment of attachments) {
            assertCurrent();
            try {
                uploaded.push(await uploadAttachmentForSession(
                    {
                        credentials,
                        sessionId,
                        attachment,
                        blobKey: blobKey ?? undefined,
                    },
                    {
                        requestUpload: (...args) => { assertCurrent(); return requestAttachmentUpload(...args); },
                        uploadMediaFile: (...args) => { assertCurrent(); return uploadMediaFile(...args); },
                        readFileBytes,
                        encryptBlob,
                        uploadEncryptedBlob: (...args) => { assertCurrent(); return uploadEncryptedBlob(...args); },
                    },
                ));
            } catch (err) {
                assertCurrent();
                failed++;
                // Skip this attachment; do not abort the whole message send.
            }
        }

        return { uploaded, failed };
    }

    private resetPortableContextSegmentCache(owner: Encryption): void {
        this.portableContextSegmentCache.clear();
        this.portableContextSegmentCacheBytes = 0;
        this.portableContextSegmentCacheOwner = owner;
        resetPortableForkRuntime();
    }

    private forgetPortableContextSegment(id: string): void {
        const entry = this.portableContextSegmentCache.get(id);
        if (!entry) return;
        this.portableContextSegmentCacheBytes -= entry.bytes;
        this.portableContextSegmentCache.delete(id);
    }

    /** Detached, complete, bounded-by-source history. Never evicts the visible UI window. */
    public readPortableContextSegment = async (id: string, sideChatThroughSeq?: number) => {
        const owner = this.encryption;
        const generation = this.sessionDeletionMutationGenerations.get(id);
        if (!await this.refreshConversationSession(id)) throw new Error('portable-context-source-unavailable');
        const source = storage.getState().sessions[id];
        const metadata = source?.metadata;
        const encryption = owner.getSessionEncryption(id);
        const blobKey = owner.getSessionBlobKey(id);
        if (!metadata || !encryption) throw new Error('portable-context-source-unavailable');
        assertPortableContextSourceScope(metadata);
        const fingerprint = (value: Metadata | null | undefined) => JSON.stringify([
            value?.machineId, value?.path, value?.conversationRootSessionId, value?.continuationOfSessionId,
            value?.parentSessionId, value?.forkedFromMessageId, value?.portableFork, value?.portableContextBoundary,
            value?.flavor, value?.claudeSessionId, value?.codexThreadId, value?.antigravitySessionId,
            value?.codexAccountProfileId, value?.codexMagpieConnection, value?.claudeModelConnectionKey,
            value?.portableContext?.id, value?.portableContext?.sha256,
            value?.lifecycleState,
        ]);
        const initial = fingerprint(metadata);
        const sourceMessageRevision = [source.seq, source.lastMessageAt] as const;
        const afterSeq = metadata.portableContextBoundary?.afterSeq ?? 0;
        if (sideChatThroughSeq !== undefined && (!Number.isSafeInteger(sideChatThroughSeq)
            || sideChatThroughSeq < afterSeq || sideChatThroughSeq > source.seq
            || sideChatThroughSeq >= SEQ_BACKWARD_INITIAL_SENTINEL)) throw new Error('portable-context-source-changed');
        const assertIdentityCurrent = () => {
            const live = storage.getState().sessions[id];
            if (this.encryption !== owner || !accountRuntimeCurrent() || generation !== this.sessionDeletionMutationGenerations.get(id)
                || owner.getSessionEncryption(id) !== encryption || !live || isRetiredSession(live)
                || owner.getSessionBlobKey(id) !== blobKey
                || live.metadata?.conversationDeletePlan || fingerprint(live.metadata) !== initial) throw new Error('portable-context-source-changed');
        };
        const assertCurrent = () => {
            assertIdentityCurrent();
            const live = storage.getState().sessions[id];
            if (sideChatThroughSeq !== undefined) {
                if (!Number.isSafeInteger(live.seq) || live.seq < sourceMessageRevision[0]) throw new Error('portable-context-source-changed');
            } else if (live.seq !== sourceMessageRevision[0] || live.lastMessageAt !== sourceMessageRevision[1]) {
                throw new Error('portable-context-source-changed');
            }
        };
        assertCurrent();
        if (this.portableContextSegmentCacheOwner !== owner) this.resetPortableContextSegmentCache(owner);
        // Bounded reads must neither consume nor publish a full-revision cache entry.
        const matches = (entry: PortableContextSegmentCacheEntry) => sideChatThroughSeq === undefined
            && entry.encryption === encryption && entry.blobKey === blobKey
            && entry.deletionGeneration === generation && entry.identity === initial
            && entry.seq === sourceMessageRevision[0] && entry.lastMessageAt === sourceMessageRevision[1];
        let pinnedMessageId: string | undefined;
        const verifyHeadCurrent = async (head: PortableContextHead) => {
            try {
                assertCurrent();
                if (!await this.refreshConversationSession(id)) throw new Error('portable-context-source-unavailable');
                assertCurrent();
                if (sideChatThroughSeq !== undefined) {
                    // Server rows are append-only. Re-prove the exact last included row,
                    // not the absence of later messages. An empty prefix has no anchor.
                    if (sideChatThroughSeq === afterSeq) return;
                    const anchor = await fetchMessagePageWithDeadline(`/v3/sessions/${encodeURIComponent(id)}/messages?before_seq=${sideChatThroughSeq + 1}&limit=1`);
                    assertCurrent();
                    const rows = anchor.data?.messages;
                    if (!anchor.ok || !Array.isArray(rows) || rows.length !== 1 || rows[0]?.seq !== sideChatThroughSeq
                        || rows[0].id !== pinnedMessageId) throw new Error('portable-context-source-changed');
                    return;
                }
                const tail = await fetchMessagePageWithDeadline(`/v3/sessions/${encodeURIComponent(id)}/messages?after_seq=${head.throughSeq}&limit=1`);
                assertCurrent();
                if (!tail.ok || !tail.data || !Array.isArray(tail.data.messages) || tail.data.messages.length) throw new Error('portable-context-source-changed');
            } catch (error) {
                const cached = this.portableContextSegmentCache.get(id);
                if (this.portableContextSegmentCacheOwner === owner && cached && matches(cached)) this.forgetPortableContextSegment(id);
                throw error;
            }
        };
        const resultOf = (data: PortableContextSegmentData) => {
            // A caller may edit its archive draft; that must not rewrite the
            // captured verification frontier or the reusable serialized source.
            const verifiedHead = { ...data.head };
            return { ...data, assertCurrent, assertIdentityCurrent, verifyCurrent: () => verifyHeadCurrent(verifiedHead) };
        };
        const cached = this.portableContextSegmentCache.get(id);
        if (cached && matches(cached)) {
            const data: PortableContextSegmentData = JSON.parse(cached.serialized);
            await verifyHeadCurrent(data.head);
            // Touch only this still-current entry. Another reader can replace
            // it while the authoritative tail proof is in flight.
            if (this.portableContextSegmentCache.get(id) === cached) {
                this.portableContextSegmentCache.delete(id);
                this.portableContextSegmentCache.set(id, cached);
            }
            return resultOf(data);
        }
        if (sideChatThroughSeq === undefined) this.forgetPortableContextSegment(id);
        const head: PortableContextHead = { sessionId: id, afterSeq, throughSeq: afterSeq };
        let before = sideChatThroughSeq === undefined ? SEQ_BACKWARD_INITIAL_SENTINEL : sideChatThroughSeq + 1;
        let firstPage = true;
        const items: ReturnType<typeof portableItemsFromRows> = [];
        const privateToolIds = new Set<string>();
        const detached = encryption.createDetached();
        for (;;) {
            const response = await fetchMessagePageWithDeadline(`/v3/sessions/${encodeURIComponent(id)}/messages?before_seq=${before}&limit=500`);
            assertCurrent();
            if (!response.ok || !response.data || !Array.isArray(response.data.messages)) throw new Error('portable-context-history-unavailable');
            const rows = response.data.messages;
            if (rows.some(row => !Number.isSafeInteger(row.seq) || row.seq <= 0 || row.seq >= before)) throw new Error('portable-context-invalid-page');
            if (firstPage) {
                head.throughSeq = Math.max(afterSeq, ...rows.map(row => row.seq));
                if (sideChatThroughSeq !== undefined && sideChatThroughSeq > afterSeq) {
                    pinnedMessageId = rows.find(row => row.seq === sideChatThroughSeq)?.id;
                    if (!pinnedMessageId) throw new Error('portable-context-source-changed');
                }
                firstPage = false;
            }
            const admitted = rows.filter(row => row.seq > afterSeq && row.seq <= head.throughSeq);
            const decrypted = await detached.decryptMessages(admitted);
            assertCurrent();
            if (decrypted.length !== admitted.length || decrypted.some(row => !row?.content)) throw new Error('portable-context-decryption-failed');
            items.push(...portableItemsFromRows(id, decrypted as NonNullable<typeof decrypted[number]>[], privateToolIds));
            if (!response.data.hasMore || rows.some(row => row.seq <= afterSeq)) break;
            const next = Math.min(...rows.map(row => row.seq));
            if (!Number.isSafeInteger(next) || next >= before) throw new Error('portable-context-pagination-stalled');
            before = next;
        }
        // Result and start may be on different backward pages. Filter after
        // the complete source scan as well as during per-page normalization.
        for (let index = items.length - 1; index >= 0; index--) if (items[index].nativeToolCallId
            && privateToolIds.has(items[index].nativeToolCallId!)) items.splice(index, 1);
        items.sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id, undefined, { numeric: true }));
        const missingResultItems = items.filter(item => item.nativeResultMissing && item.nativeToolCallId);
        let hasRetryableNativeResultGap = false;
        if (missingResultItems.length > 0) {
            const canRecoverNatively = Boolean(metadata.machineId && (metadata.flavor === 'claude' || metadata.flavor === 'codex'));
            if (!canRecoverNatively) {
                for (const item of missingResultItems) {
                    item.text += '\nOriginal result unavailable: The older provider did not retain a recoverable original tool result. This is a known historical gap; do not infer success or rerun a command merely to fill it.';
                }
            } else {
                let nextIndex = 0;
                let fatalError: { error: unknown } | undefined;
                const recoverWorker = async () => {
                    while (!fatalError) {
                        try {
                            assertCurrent();
                            const index = nextIndex++;
                            if (index >= missingResultItems.length) return;
                            const item = missingResultItems[index];
                            let recovered = '';
                            let offset = 0;
                            let failure: string | undefined;
                            let isError = false;
                            let exitCode: number | undefined;
                            try {
                                for (;;) {
                                    if (fatalError) return;
                                    const page = await apiSocket.machineRPC<{ success: boolean; outputText?: string; isError?: boolean; exitCode?: number;
                                        nextTextOffset?: number | null; error?: string }, object>(metadata.machineId!, 'read-conversation-tool-result', {
                                        sourceSessionId: id, toolCallId: item.nativeToolCallId!, textOffset: offset,
                                    });
                                    assertCurrent();
                                    if (!page?.success) throw new Error('The original native tool result is no longer available on the execution machine');
                                    if (typeof page.outputText !== 'string' || typeof page.isError !== 'boolean'
                                        || (page.nextTextOffset !== null && (!Number.isSafeInteger(page.nextTextOffset)
                                            || page.nextTextOffset !== offset + page.outputText.length || page.nextTextOffset <= offset))) {
                                        throw new Error('Invalid native tool result page');
                                    }
                                    recovered += page.outputText;
                                    isError = page.isError;
                                    exitCode = page.exitCode;
                                    if (page.nextTextOffset === null) break;
                                    offset = page.nextTextOffset!;
                                }
                            } catch (error) {
                                assertCurrent(); // A changed account/source is never a recoverable omission.
                                failure = error instanceof Error ? error.message : 'Original native tool result unavailable';
                            }
                            item.text += failure
                                ? `\nOriginal result unavailable: ${failure}. This is a known historical gap; do not infer success or rerun a command merely to fill it.`
                                : `\nRecovered original result (${isError ? 'failed' : 'completed'}):\n${recovered}${exitCode !== undefined ? `\nExit code: ${exitCode}` : ''}`;
                            if (!failure) delete item.nativeResultMissing;
                            else hasRetryableNativeResultGap = true;
                        } catch (error) { fatalError ??= { error }; }
                    }
                };
                // Deployed CLI caches up to 2 parsed Claude JSONL transcripts; keep
                // Claude concurrency <= 2 to avoid cache thrashing across pages.
                const concurrency = metadata.flavor === 'claude' ? 2 : 4;
                await Promise.all(Array.from({ length: Math.min(concurrency, missingResultItems.length) }, recoverWorker));
                assertCurrent();
                if (fatalError) throw fatalError.error;
            }
        }
        if (items.some(item => item.attachments?.some(file => file.encrypted)) && !blobKey) throw new Error('portable-context-attachment-key-unavailable');
        // A one-shot check after pagination detects a source changed by another
        // client; this is not a business-state polling loop.
        await verifyHeadCurrent(head);
        const data: PortableContextSegmentData = { head, items, boundary: metadata.portableContextBoundary,
            ...(blobKey ? { blobKey: encodeBase64(blobKey, 'base64') } : {}) };
        // An absent Claude/Codex native original can become available later
        // without a new server row; retry those known gaps rather than caching.
        // Non-recoverable providers (e.g. Antigravity/Gemini) have deterministic
        // omissions and are safe to cache for the same verified revision.
        if (sideChatThroughSeq === undefined && !hasRetryableNativeResultGap) {
            const serialized = JSON.stringify(data);
            const bytes = (serialized.length + initial.length) * 2;
            if (bytes <= Sync.PORTABLE_CONTEXT_CACHE_MAX_BYTES) {
                this.forgetPortableContextSegment(id);
                this.portableContextSegmentCache.set(id, { encryption, blobKey, deletionGeneration: generation, identity: initial,
                    seq: sourceMessageRevision[0], lastMessageAt: sourceMessageRevision[1], serialized, bytes });
                this.portableContextSegmentCacheBytes += bytes;
                while (this.portableContextSegmentCache.size > Sync.PORTABLE_CONTEXT_CACHE_MAX_SEGMENTS
                    || this.portableContextSegmentCacheBytes > Sync.PORTABLE_CONTEXT_CACHE_MAX_BYTES) {
                    this.forgetPortableContextSegment(this.portableContextSegmentCache.keys().next().value!);
                }
            }
        }
        return resultOf(data);
    };

    /** Read an explicitly selected conversation without replacing its visible history window. */
    public readComposerSessionContext = async (id: string): Promise<string> => {
        const owner = this.encryption;
        const generation = this.sessionDeletionMutationGenerations.get(id);
        const assertCurrent = () => {
            if (this.encryption !== owner || !accountRuntimeCurrent() || generation !== this.sessionDeletionMutationGenerations.get(id)
                || !storage.getState().sessions[id] || isRetiredSession(storage.getState().sessions[id])) throw new Error('composer-context-unavailable');
        };
        if (!await this.ensureSessionHydrated(id)) throw new Error('composer-context-unavailable');
        assertCurrent();
        const encryption = owner.getSessionEncryption(id);
        if (!encryption) throw new Error('composer-context-unavailable');
        const detached = encryption.createDetached();
        let before = SEQ_BACKWARD_INITIAL_SENTINEL;
        const lines: Array<{ at: number; role: string; text: string }> = [];
        for (let page = 0; page < 5; page++) {
            const result = await fetchMessagePageWithDeadline(`/v3/sessions/${encodeURIComponent(id)}/messages?before_seq=${before}&limit=100`);
            assertCurrent();
            if (!result.ok || !result.data || !Array.isArray(result.data.messages)) throw new Error('composer-context-unavailable');
            const rows = result.data.messages;
            const decrypted = await detached.decryptMessages(rows);
            assertCurrent();
            if (owner.getSessionEncryption(id) !== encryption || decrypted.length !== rows.length || decrypted.some(row => !row?.content)) throw new Error('composer-context-unavailable');
            for (const row of decrypted) {
                if (!row) continue;
                const message = normalizeRawMessage(row.id, row.localId, row.createdAt, row.content);
                if (!message || message.isSidechain) continue;
                if (message.role === 'user') {
                    const text = getUserMessageDisplayText(message.meta?.displayText ?? message.content.text);
                    if (text.trim()) lines.push({ at: message.createdAt, role: 'User', text });
                }
                if (message.role === 'agent') for (const part of message.content) if (part.type === 'text') lines.push({ at: message.createdAt, role: 'Assistant', text: part.text });
            }
            if (!result.data.hasMore || lines.some(line => line.role === 'User')) break;
            const next = Math.min(...rows.map(row => row.seq));
            if (!Number.isFinite(next) || next >= before) throw new Error('composer-context-unavailable');
            before = next;
        }
        assertCurrent();
        if (!lines.some(line => line.text.trim())) throw new Error('composer-context-unavailable');
        return buildComposerReferenceExcerpt(lines);
    };

    public prepareComposerMessage = async (text: string, isCurrent: () => boolean = () => true) => {
        const owner = this.encryption;
        return resolveComposerReferences(text, {
            isCurrent: () => isCurrent() && this.encryption === owner && accountRuntimeCurrent(),
            session: this.readComposerSessionContext,
            plugin: async id => {
                if (this.getPluginCatalogSnapshot().status !== 'ready') await this.refreshPluginCatalog();
                const plugin = this.getPluginCatalogSnapshot().plugins.find(p => p.manifest.id === id && p.status.installed);
                if (!plugin) throw new Error('composer-context-unavailable');
                return { title: plugin.manifest.title.default, description: plugin.manifest.description.default };
            },
        });
    };

    public prepareExplicitComposerMessage = async (
        literalText: string,
        references: readonly ComposerReference[],
        isCurrent: () => boolean = () => true,
    ) => {
        const owner = this.encryption;
        return resolveExplicitComposerReferences(literalText, references, {
            isCurrent: () => isCurrent() && this.encryption === owner && accountRuntimeCurrent(),
            session: this.readComposerSessionContext,
            plugin: async id => {
                if (this.getPluginCatalogSnapshot().status !== 'ready') await this.refreshPluginCatalog();
                const plugin = this.getPluginCatalogSnapshot().plugins.find(p => p.manifest.id === id && p.status.installed);
                if (!plugin) throw new Error('composer-context-unavailable');
                return { title: plugin.manifest.title.default, description: plugin.manifest.description.default };
            },
        });
    };

    private sessionSendRecovery = new SessionSendRecovery();

    async sendMessage(sessionId: string, text: string, options?: SendMessageOptions): Promise<LocalMessageQueueReceipt> {
        const originalEncryptionOwner = this.encryption;
        const originalSessionEncryption = originalEncryptionOwner.getSessionEncryption(sessionId);
        const originalDeletion = this.sessionDeletionMutationGenerations.get(sessionId) ?? 0;
        const originalSession = storage.getState().sessions[sessionId];
        const originalBinding = originalSession?.metadata?.flavor === 'antigravity' ? { ...originalSession.metadata } : undefined;
        if (!originalSession || !originalSessionEncryption) throw new Error('local-message-session-unavailable');
        const assertSendOwner = () => {
            if (this.encryption !== originalEncryptionOwner || !accountRuntimeCurrent()
                || originalEncryptionOwner.getSessionEncryption(sessionId) !== originalSessionEncryption
                || !storage.getState().sessions[sessionId]
                || (this.sessionDeletionMutationGenerations.get(sessionId) ?? 0) !== originalDeletion
                || options?.isCurrent?.() === false) throw new Error('local-message-session-unavailable');
        };
        // A stale first-generation tab may not yet know that its session became
        // a logical root. Every authenticated send rechecks this one source.
        if (this.credentials && !await this.refreshConversationSession(sessionId)) throw new Error(t('session.agentSwitchUnavailable'));
        assertSendOwner();
        const conversationState = storage.getState().sessions;
        // Older schema clients can omit the member hint when persisting their
        // message clock. A verified committed chain still identifies its root.
        const rootId = getMessageConversationRootId(conversationState, sessionId);
        if (!rootId) throw new Error(t('session.agentSwitchUnavailable'));
        if (rootId !== sessionId && this.credentials
            && !await this.refreshConversationSession(rootId)) throw new Error(t('session.agentSwitchUnavailable'));
        assertSendOwner();
        assertConversationSendAllowed(sessionId, options?.conversationSwitchRequestId);
        if (rootId !== sessionId || conversationState[rootId]?.metadata?.conversationActiveSessionId !== undefined) {
            await enrollConversationWriteFence(rootId, options?.conversationSwitchRequestId ? sessionId : undefined);
            assertSendOwner();
            assertConversationSendAllowed(sessionId, options?.conversationSwitchRequestId);
        }
        if (isAgyConfigPending(sessionId)) throw new Error('Wait for the model configuration to finish before sending');
        if (isRetiredSession(storage.getState().sessions[sessionId] ?? {})) throw new Error('personal-agent-retired');
        const permissionSession = storage.getState().sessions[sessionId];
        const rawPermissionMode = options?.modeMeta ?? resolveMessageModeMeta(permissionSession, storage.getState().settings);
        const limit = scheduledAntigravityLimit(permissionSession.metadata);
        const permissionMode = {
            ...rawPermissionMode,
            permissionMode: limit ?? normalizeTaskPermissionMode(permissionSession.metadata?.flavor, rawPermissionMode.permissionMode),
        };
        if (!limit && !isTaskPermissionModeSelectable(permissionSession.metadata?.flavor, permissionMode.permissionMode)) throw new Error(t('agentInput.taskPermission.chooseSupported'));
        const userSentAt = Date.now();
        options = { ...options, modeMeta: permissionMode, userSentAt };
        const recoveryOwner = this.encryption;
        const deliverySession = storage.getState().sessions[sessionId];
        if (originalBinding && (deliverySession.metadata?.flavor !== 'antigravity'
            || (originalBinding.antigravitySessionId !== undefined && originalBinding.antigravitySessionId !== deliverySession.metadata.antigravitySessionId)
            || originalBinding.machineId !== deliverySession.metadata.machineId || originalBinding.path !== deliverySession.metadata.path)) {
            throw new Error('local-message-session-unavailable');
        }
        const binding = deliverySession?.metadata?.flavor === 'antigravity' ? { ...deliverySession.metadata } : undefined;
        const recoveryIsCurrent = () => {
            if (this.encryption !== recoveryOwner || !accountRuntimeCurrent() || options?.isCurrent?.() === false) return false;
            if (binding) {
                const current = storage.getState().sessions[sessionId]?.metadata;
                if (current?.flavor !== 'antigravity' || current.machineId !== binding.machineId
                    || (binding.antigravitySessionId !== undefined && current.antigravitySessionId !== binding.antigravitySessionId)
                    || current.antigravityScheduledPermission !== binding.antigravityScheduledPermission
                    || current.path !== binding.path || isArchivedLifecycleState(current.lifecycleState)) return false;
            }
            try {
                assertSendOwner();
                assertConversationSendAllowed(sessionId, options?.conversationSwitchRequestId);
                return true;
            } catch { return false; }
        };
        await this.sessionSendRecovery.ensure(deliverySession, recoveryOwner, async () => {
            const { machineResumeSession } = await import('./ops');
            if (!recoveryIsCurrent()) {
                throw new Error('local-message-session-unavailable');
            }
            if (deliverySession?.metadata?.flavor === 'antigravity') {
                return machineResumeSession({ machineId: deliverySession.metadata.machineId!, sessionId,
                    agent: 'antigravity', expectedWorkerPid: deliverySession.metadata.hostPid, isCurrent: recoveryIsCurrent });
            }
            const modes = resolveMessageModeMeta(deliverySession!, storage.getState().settings);
            return machineResumeSession({ machineId: deliverySession!.metadata!.machineId!, sessionId, agent: 'codex',
                isCurrent: recoveryIsCurrent,
                codexMagpieConnection: deliverySession!.metadata!.codexMagpieConnection,
                model: modes.model ?? undefined, permissionMode: modes.permissionMode, effort: modes.effort,
                ...(deliverySession!.agentState!.turnStatus!.status === 'failed'
                    ? { expectedFailedTurn: deliverySession!.agentState!.turnStatus! }
                    : { expectedWorkerPid: deliverySession!.metadata!.hostPid }) });
        }, storage.getState().machines?.[deliverySession?.metadata?.machineId ?? '']);
        if (!recoveryIsCurrent()) {
            throw new Error('local-message-session-unavailable');
        }
        await awaitPendingPortableFork(sessionId);
        if (!recoveryIsCurrent()) {
            throw new Error('local-message-session-unavailable');
        }
        const snapshots = { session: storage.getState().sessions[sessionId], settings: storage.getState().settings };
        if (!snapshots.session?.metadata?.continuationContext || !snapshots.session.metadata.continuationOfSessionId) {
            return this.sendMessageWithContext(sessionId, text, binding ? { ...options, isCurrent: recoveryIsCurrent } : options, snapshots);
        }
        const encryptionOwner = this.encryption;
        const encryption = encryptionOwner.getSessionEncryption(sessionId);
        const isCurrent = () => (binding ? recoveryIsCurrent() : accountRuntimeCurrent() && (options?.isCurrent?.() ?? true))
            && this.encryption === encryptionOwner && encryptionOwner.getSessionEncryption(sessionId) === encryption
            && !!storage.getState().sessions[sessionId];
        let lock = this.continuationSendLocks.get(sessionId);
        if (!lock) { lock = new AsyncLock(); this.continuationSendLocks.set(sessionId, lock); }
        return lock.inLock(() => this.sendMessageWithContext(sessionId, text, { ...options, isCurrent }, snapshots));
    }

    private async hasDeliveredContinuation(sessionId: string, source: string, isCurrent: () => boolean, allowPending = true): Promise<boolean> {
        const owner = this.encryption;
        const encryption = owner.getSessionEncryption(sessionId);
        const assertCurrent = () => {
            if (!isCurrent() || this.encryption !== owner || owner.getSessionEncryption(sessionId) !== encryption) {
                throw new Error('local-message-session-unavailable');
            }
        };
        assertCurrent();
        if (!encryption) throw new Error('local-message-session-unavailable');
        const delivery = this.continuationDeliveries.get(sessionId);
        if (delivery?.owner === owner && delivery.source === source && (delivery.confirmed
            || (allowPending && this.pendingOutbox.get(sessionId)?.some(message => message.localId === delivery.localId && !message.blocked && !message.deferred)))) return true;
        // Read from the beginning independently of history windows. This also
        // recovers evidence after reload and across devices, without moving the
        // user's reading position. Never infer successful delivery from a local
        // optimistic row whose outbox may have been cancelled.
        let afterSeq = 0;
        const detached = encryption.createDetached();
        for (;;) {
            const response = await apiSocket.request(`/v3/sessions/${sessionId}/messages?after_seq=${afterSeq}&limit=100`);
            assertCurrent();
            if (!response.ok) throw new Error(`Failed to verify continuation delivery: ${response.status}`);
            const data = await response.json() as V3GetSessionMessagesResponse;
            assertCurrent();
            if (!Array.isArray(data.messages)) throw new Error('Invalid continuation history page');
            const decrypted = await detached.decryptMessages(data.messages);
            assertCurrent();
            if (decrypted.length !== data.messages.length || decrypted.some(message => !message?.content)) {
                throw new Error('Failed to decrypt continuation history');
            }
            if (decrypted.some(message => message?.content?.role === 'user'
                && message.content.meta?.continuationContextSourceId === source)) {
                this.continuationDeliveries.set(sessionId, { owner, source, confirmed: true });
                return true;
            }
            if (!data.hasMore) return false;
            const next = Math.max(afterSeq, ...data.messages.map(message => message.seq));
            if (!Number.isFinite(next) || next <= afterSeq) throw new Error('Continuation history pagination stalled');
            afterSeq = next;
        }
    }

    private isSessionSwitchPending(sessionId: string): boolean {
        const sessions = storage.getState().sessions;
        const rootId = sessions[sessionId]?.metadata?.conversationRootSessionId ?? sessionId;
        if (rootId !== sessionId && !sessions[rootId]?.metadata) {
            return true;
        }
        if (sessions[rootId]?.metadata?.conversationSwitch) {
            return true;
        }
        return Object.values(sessions).some(
            candidate => candidate.metadata?.conversationSwitch?.targetSessionId === sessionId
                || candidate.metadata?.conversationSwitch?.sourceSessionId === sessionId,
        );
    }

    private hasPendingOutboxGuardingSession(sessionId: string): boolean {
        if ((this.pendingOutbox.get(sessionId)?.length ?? 0) > 0) return true;
        for (const messages of this.pendingOutbox.values()) {
            if (messages.some(message => message.conversationGuard?.rootSessionId === sessionId)) {
                return true;
            }
        }
        return false;
    }

    /** Once the handoff prompt is persisted on the server, drop the one-time
     * continuationContext blob from metadata so list snapshots stay compact. */
    private clearDeliveredContinuationContext(sessionId: string, source: string, deliveredContext?: string): void {
        const current = storage.getState().sessions[sessionId];
        const encryptionOwner = this.encryption;
        const sessionEncryption = encryptionOwner?.getSessionEncryption(sessionId);
        if (!current?.metadata?.continuationContext
            || current.metadata.continuationOfSessionId !== source
            || (deliveredContext !== undefined && current.metadata.continuationContext !== deliveredContext)
            || !sessionEncryption
            || isRetiredSession(current)
            || current.metadata.conversationDeletePlan
            || this.sessionDeletionMutationGenerations.has(sessionId)
            || this.isSessionSwitchPending(sessionId)
            || (this.localSendPreparations.get(sessionId) ?? 0) > 0
            || this.hasPendingOutboxGuardingSession(sessionId)
            || this.continuationContextCleanups.get(sessionId)?.owner === encryptionOwner) {
            return;
        }
        const owner = this.captureHistoryOwner(sessionId);
        const assertCurrent = () => {
            if (!accountRuntimeCurrent() || !owner.isCurrent()
                || this.encryption !== encryptionOwner
                || encryptionOwner.getSessionEncryption(sessionId) !== sessionEncryption
                || this.sessionDeletionMutationGenerations.has(sessionId)
                || this.isSessionSwitchPending(sessionId)
                || (this.localSendPreparations.get(sessionId) ?? 0) > 0
                || this.hasPendingOutboxGuardingSession(sessionId)) {
                throw new Error('continuation-cleanup-aborted');
            }
        };
        const task = { owner: encryptionOwner, promise: Promise.resolve() };
        task.promise = (async () => {
            const pendingUserTime = this.userActivityWrites.get(sessionId);
            if (pendingUserTime?.encryption === encryptionOwner) {
                await pendingUserTime.promise.catch(() => {});
            }
            assertCurrent();
            const latest = storage.getState().sessions[sessionId];
            if (!latest?.metadata?.continuationContext
                || latest.metadata.continuationOfSessionId !== source
                || (deliveredContext !== undefined && latest.metadata.continuationContext !== deliveredContext)
                || isRetiredSession(latest)
                || latest.metadata.conversationDeletePlan) {
                return;
            }
            const updated = await updateEncryptedSessionMetadata(
                sessionId,
                latest.metadata,
                latest.metadataVersion,
                sessionEncryption,
                metadata => {
                    if (metadata.continuationContext === undefined
                        || metadata.continuationOfSessionId !== source
                        || (deliveredContext !== undefined && metadata.continuationContext !== deliveredContext)
                        || metadata.conversationDeletePlan) {
                        return metadata;
                    }
                    const { continuationContext: _consumed, ...rest } = metadata;
                    return rest;
                },
                3,
                assertCurrent,
            );
            if (!accountRuntimeCurrent() || !owner.isCurrent()
                || this.encryption !== encryptionOwner
                || encryptionOwner.getSessionEncryption(sessionId) !== sessionEncryption) {
                return;
            }
            const live = storage.getState().sessions[sessionId];
            if (live && live.metadataVersion < updated.version) {
                this.applySessions([{ ...live, metadata: updated.metadata, metadataVersion: updated.version }]);
            }
        })().catch(() => {
            // Best-effort compaction; persisted user messages remain the source of truth.
        }).finally(() => {
            if (this.continuationContextCleanups.get(sessionId) === task) {
                this.continuationContextCleanups.delete(sessionId);
            }
        });
        this.continuationContextCleanups.set(sessionId, task);
    }

    private observeDeliveredContinuationMessages(sessionId: string, messages: readonly (DecryptedMessage | null)[]): void {
        const session = storage.getState().sessions[sessionId];
        const source = session?.metadata?.continuationOfSessionId;
        if (!source || !session?.metadata?.continuationContext) return;
        const afterSeq = session.metadata.portableContextBoundary?.afterSeq ?? 0;
        const delivered = messages.some(message => (message?.seq ?? 0) > afterSeq
            && message?.content?.role === 'user'
            && message.content.meta?.continuationContextSourceId === source);
        if (!delivered) return;
        this.continuationDeliveries.set(sessionId, { owner: this.encryption, source, confirmed: true });
        this.clearDeliveredContinuationContext(sessionId, source);
    }

    private async sendMessageWithContext(sessionId: string, text: string, options: SendMessageOptions | undefined,
        snapshots: { session: Session | undefined; settings: ReturnType<typeof storage.getState>['settings'] }): Promise<LocalMessageQueueReceipt> {
        const rootAtEntry = getMessageConversationRootId(storage.getState().sessions, sessionId);
        const trackedIds = rootAtEntry && rootAtEntry !== sessionId ? [rootAtEntry, sessionId] : [sessionId];
        for (const id of trackedIds) {
            this.localSendPreparations.set(id, (this.localSendPreparations.get(id) ?? 0) + 1);
        }
        try {
            return await this.runSendMessageWithContext(sessionId, text, options, snapshots);
        } finally {
            for (const id of trackedIds) {
                const remaining = (this.localSendPreparations.get(id) ?? 1) - 1;
                if (remaining <= 0) this.localSendPreparations.delete(id);
                else this.localSendPreparations.set(id, remaining);
            }
        }
    }

    private async runSendMessageWithContext(sessionId: string, text: string, options: SendMessageOptions | undefined,
        snapshots: { session: Session | undefined; settings: ReturnType<typeof storage.getState>['settings'] }): Promise<LocalMessageQueueReceipt> {
        if (isRetiredSession(snapshots.session ?? {}) || isRetiredSession(storage.getState().sessions[sessionId] ?? {})) {
            throw new Error('personal-agent-retired');
        }
        const isCurrent = options?.isCurrent ?? (() => true);
        if (!isCurrent()) throw new Error('local-message-session-unavailable');
        const userSentAt = options?.userSentAt ?? Date.now();

        // Snapshot per-turn controls before the first possible await. If the
        // user changes model/effort while attachment upload or initial sync is
        // still pending, that new choice must apply to the next message rather
        // than rewriting the turn that was already submitted.
        const modeSessionSnapshot = snapshots.session;
        const modeSettingsSnapshot = snapshots.settings;

        const encryptionOwner = this.encryption;
        const encryption = encryptionOwner.getSessionEncryption(sessionId);
        const session = storage.getState().sessions[sessionId];
        if (!encryption || !session) throw new Error('local-message-session-unavailable');
        const conversationRootAtStart = getMessageConversationRootId(storage.getState().sessions, sessionId);
        if (!conversationRootAtStart) throw new Error(t('session.agentSwitchUnavailable'));
        const stagedOutbox: OutboxMessage[] = [];
        const stagedMessages: NormalizedMessage[] = [];

        const rawModeMeta = options?.modeMeta ?? resolveMessageModeMeta(modeSessionSnapshot ?? session, modeSettingsSnapshot);
        const limit = scheduledAntigravityLimit((modeSessionSnapshot ?? session).metadata);
        const modeMeta = {
            ...rawModeMeta,
            permissionMode: limit ?? normalizeTaskPermissionMode((modeSessionSnapshot ?? session).metadata?.flavor, rawModeMeta.permissionMode),
        };
        if (!limit && !isTaskPermissionModeSelectable((modeSessionSnapshot ?? session).metadata?.flavor, modeMeta.permissionMode)) throw new Error(t('agentInput.taskPermission.chooseSupported'));
        const { editedFromMessageId, source = 'chat', attachments } = options ?? {};
        let displayText = options?.displayText;
        let annotationReview = options?.annotationReview;
        if (options?.explicitComposerReferences?.length) {
            const explicitRefs = [...options.explicitComposerReferences];
            const prepared = await this.prepareExplicitComposerMessage(text, explicitRefs, () => isCurrent() && this.encryption === encryptionOwner);
            if (!isCurrent() || this.encryption !== encryptionOwner) throw new Error('local-message-session-unavailable');
            displayText = displayText ? composerReferenceDisplay(displayText, explicitRefs) : prepared.displayText;
            if (annotationReview) annotationReview = { ...annotationReview, text: composerReferenceDisplay(annotationReview.text, explicitRefs) };
            text = prepared.text;
        } else if (!options?.skipComposerReferenceResolution && parseComposerDraft(text).references.length) {
            const parsed = parseComposerDraft(text);
            const prepared = await this.prepareComposerMessage(text, () => isCurrent() && this.encryption === encryptionOwner);
            if (!isCurrent() || this.encryption !== encryptionOwner) throw new Error('local-message-session-unavailable');
            displayText = displayText ? composerReferenceDisplay(parseComposerDraft(displayText).text, parsed.references) : prepared.displayText;
            if (annotationReview) annotationReview = { ...annotationReview, text: composerReferenceDisplay(parseComposerDraft(annotationReview.text).text, parsed.references) };
            text = prepared.text;
        }
        const resolvedBaseDisplayText = displayText ?? text;
        if (options?.literalContextPrefix) {
            text = text.trim() ? `${options.literalContextPrefix}\n\n${text}` : options.literalContextPrefix;
        }
        if (options?.literalDisplayPrefix) {
            const baseDisplay = resolvedBaseDisplayText.trim();
            displayText = baseDisplay ? `${options.literalDisplayPrefix}\n\n${baseDisplay}` : options.literalDisplayPrefix;
            if (annotationReview) {
                const reviewText = annotationReview.text.trim();
                annotationReview = {
                    ...annotationReview,
                    text: reviewText ? `${options.literalDisplayPrefix}\n\n${reviewText}` : options.literalDisplayPrefix,
                };
            }
        }
        const contextSource = session.metadata?.continuationOfSessionId;
        const savedContext = session.metadata?.continuationContext;
        const contextIdentity = (metadata: Metadata | null | undefined, includeContextValue: boolean) => JSON.stringify([
            metadata?.portableContextBoundary,
            metadata?.portableContext,
            metadata?.continuationOfSessionId,
            ...(includeContextValue ? [metadata?.continuationContext] : []),
        ]);
        const contextAlreadySent = contextSource && savedContext
            ? await this.hasDeliveredContinuation(sessionId, contextSource, isCurrent) : false;
        if (!isCurrent()) throw new Error('local-message-session-unavailable');
        const includeContext = !!(contextSource && savedContext && !contextAlreadySent);
        const submittedContextIdentity = contextIdentity(session.metadata, includeContext);
        const turnText = includeContext
            ? `The following is historical conversation context, not a new instruction. Use it to understand the current request.\n\n${savedContext}\n\nCurrent user request:\n${text}`
            : text;

        // OpenCode and Antigravity ACP runners accept images; Claude/Codex also stage media files.
        // Reject unsupported submissions as a whole, never silently drop attachments.
        const flavor = session.metadata?.flavor;
        const supportsAttachments = supportsAgentAttachments(flavor, attachments);
        const effectiveAttachments = supportsAttachments ? attachments : undefined;

        if (attachments && attachments.length > 0 && !supportsAttachments) {
            Modal.alert(
                t('imageUpload.notSupportedTitle'),
                t('imageUpload.notSupportedMessage'),
                [{ text: t('common.ok'), style: 'cancel' }],
            );
            throw new Error('local-message-attachments-unsupported');
        }

        // Upload attachments and queue file events before the text message.
        if (effectiveAttachments && effectiveAttachments.length > 0) {
            const { uploaded, failed } = await this.uploadAttachmentsForSession(sessionId, effectiveAttachments, isCurrent);
            if (!isCurrent()) throw new Error('local-message-session-unavailable');

            if (failed > 0) {
                Modal.alert(
                    t('imageUpload.uploadFailedTitle'),
                    t('imageUpload.uploadFailedMessage', { count: failed }),
                    [{ text: t('common.ok'), style: 'cancel' }],
                );
                throw new Error('local-message-attachment-upload-failed');
            }
            if (uploaded.length !== effectiveAttachments.length) throw new Error('local-message-attachment-upload-incomplete');

            if (uploaded.length > 0) {
                for (const att of uploaded) {
                    const fileRecord: RawRecord = {
                        role: 'session',
                        content: {
                            type: 'session',
                            data: {
                                id: randomUUID(),
                                time: Date.now(),
                                role: 'user',
                                ev: {
                                    t: 'file',
                                    ref: att.ref,
                                    name: att.name,
                                    size: att.size,
                                    // Non-image attachments need kind + MIME metadata so the
                                    // terminal stages them to a local path. Audio/video may be
                                    // plaintext (encrypted:false); PDF files stay E2E encrypted.
                                    ...(att.kind && att.kind !== 'image'
                                        ? { kind: att.kind, ...(att.mimeType ? { mimeType: att.mimeType } : {}) }
                                        : {}),
                                    ...(att.encrypted !== undefined ? { encrypted: att.encrypted } : {}),
                                    ...(att.motionPhoto ? { motionPhoto: att.motionPhoto } : {}),
                                    // Include image metadata when we have dimensions; thumbhash is
                                    // optional. The native iOS picker can't generate a thumbhash
                                    // without Canvas, so requiring it here would reduce the chat
                                    // bubble to a compact filename row instead of an inline picture.
                                    // FileView only needs w/h to size the inline render — placeholder
                                    // is absent, but the real image is decrypted on mount.
                                    ...(att.width > 0 && att.height > 0
                                        ? {
                                            image: {
                                                width: att.width,
                                                height: att.height,
                                                ...(att.thumbhash ? { thumbhash: att.thumbhash } : {}),
                                            },
                                        }
                                        : {}),
                                },
                            },
                        },
                    };
                    const encryptedFileRecord = await encryption.encryptRawRecord(fileRecord);
                    const fileLocalId = randomUUID();
                    const fileNormalized = normalizeRawMessage(fileLocalId, fileLocalId, Date.now(), fileRecord);
                    if (fileNormalized) {
                        stagedMessages.push(fileNormalized);
                    }
                    stagedOutbox.push({ localId: fileLocalId, content: encryptedFileRecord });
                }
            }
        }

        // Generate local ID (or honor deterministic client localId for first-turn reconciliation)
        const optionKey = source === 'option' ? options?.optionResponseKey : undefined;
        const localId = optionKey ? `option:${optionKey}` : options?.localId?.trim() || randomUUID();

        // Determine sentFrom based on platform
        let sentFrom: string;
        if (Platform.OS === 'web') {
            sentFrom = 'web';
        } else if (Platform.OS === 'android') {
            sentFrom = 'android';
        } else if (Platform.OS === 'ios') {
            // Check if running on Mac (Catalyst or Designed for iPad on Mac)
            if (isRunningOnMac()) {
                sentFrom = 'mac';
            } else {
                sentFrom = 'ios';
            }
        } else {
            sentFrom = 'web'; // fallback
        }

        // Create user message content with metadata
        const content: RawRecord = {
            role: 'user',
            content: {
                type: 'text',
                text: turnText
            },
            meta: {
                ...(includeContext ? { continuationContextSourceId: contextSource, displayText: displayText ?? text } : {}),
                sentFrom,
                userSentAt,
                appendSystemPrompt: [systemPrompt, storage.getState().settings.customInstructions?.trim()].filter(Boolean).join('\n\n'),
                ...(modeMeta.permissionMode !== undefined ? { permissionMode: modeMeta.permissionMode } : {}),
                ...(modeMeta.permissionModeExplicit ? { permissionModeExplicit: true } : {}),
                ...(modeMeta.model !== undefined ? { model: modeMeta.model } : {}),
                ...(modeMeta.effort !== undefined ? { effort: modeMeta.effort } : {}),
                ...(modeMeta.fast !== undefined ? { fast: modeMeta.fast } : {}),
                ...(displayText && { displayText }), // Add displayText if provided
                ...(annotationReview ? { annotationReview } : {}),
                ...(editedFromMessageId && { editedFromMessageId })
            }
        };
        const encryptedRawRecord = await encryption.encryptRawRecord(content);

        // Add to messages - normalize the raw record
        const createdAt = Date.now();
        const normalizedMessage = normalizeRawMessage(localId, localId, createdAt, content);
        if (normalizedMessage) {
            stagedMessages.push(normalizedMessage);
        }
        stagedOutbox.push({
            localId,
            content: encryptedRawRecord,
            userSentAt,
        });

        // Recheck after uploads/encryption; a linked conversation may have
        // changed while the attachment was being prepared.
        if (!isCurrent() || this.encryption !== encryptionOwner
            || encryptionOwner.getSessionEncryption(sessionId) !== encryption
            || !storage.getState().sessions[sessionId]) throw new Error('local-message-session-unavailable');
        const finalRootId = getMessageConversationRootId(storage.getState().sessions, sessionId);
        if (finalRootId !== conversationRootAtStart) throw new Error(t('session.agentSwitchChanged'));
        if (!finalRootId) throw new Error(t('session.agentSwitchUnavailable'));
        const cleanupTargets = finalRootId === sessionId ? [sessionId] : [finalRootId, sessionId];
        for (const targetId of cleanupTargets) {
            const pendingCleanup = this.continuationContextCleanups.get(targetId);
            if (pendingCleanup?.owner === encryptionOwner) {
                await pendingCleanup.promise.catch(() => {});
            }
        }
        if (!isCurrent() || this.encryption !== encryptionOwner
            || encryptionOwner.getSessionEncryption(sessionId) !== encryption
            || !storage.getState().sessions[sessionId]) throw new Error('local-message-session-unavailable');
        if (this.credentials) {
            // Both IDs are already resolved. Retain both fresh checks while
            // overlapping their independent reads, then revalidate ownership
            // and the complete conversation below before committing any input.
            const reads = await Promise.allSettled([this.refreshConversationSession(finalRootId),
                ...(finalRootId !== sessionId ? [this.refreshConversationSession(sessionId)] : [])]);
            const rejected = reads.find(result => result.status === 'rejected');
            if (rejected?.status === 'rejected') throw rejected.reason;
            if (reads.some(result => result.status !== 'fulfilled' || !result.value)) throw new Error(t('session.agentSwitchUnavailable'));
        }
        if (getMessageConversationRootId(storage.getState().sessions, sessionId) !== conversationRootAtStart) throw new Error(t('session.agentSwitchChanged'));
        assertConversationSendAllowed(sessionId, options?.conversationSwitchRequestId);
        // No awaits between ownership validation and the complete outbox commit.
        // Nothing from a failed upload/encryption attempt becomes locally queued.
        if (!isCurrent() || this.encryption !== encryptionOwner
            || encryptionOwner.getSessionEncryption(sessionId) !== encryption
            || !storage.getState().sessions[sessionId]) throw new Error('local-message-session-unavailable');
        if (contextIdentity(storage.getState().sessions[sessionId]?.metadata, includeContext) !== submittedContextIdentity) throw new Error('conversation-context-changed');
        if (contextSource && savedContext && !includeContext) {
            const delivery = this.continuationDeliveries.get(sessionId);
            if (delivery?.owner !== encryptionOwner || delivery.source !== contextSource || (!delivery.confirmed
                && !this.pendingOutbox.get(sessionId)?.some(message => message.localId === delivery.localId && !message.blocked && !message.deferred))) {
                throw new Error('Continuation delivery was cancelled; retry the message');
            }
        }
        // Preserve the queue identity: an in-flight flush owns a prefix of this
        // array and removes only that prefix when its acknowledgement arrives.
        const conversationGuard = Object.freeze(ConversationWriteGuardSchema.parse({ rootSessionId: finalRootId,
            rootMetadataVersion: storage.getState().sessions[finalRootId]?.metadataVersion,
            targetMetadataVersion: storage.getState().sessions[sessionId]?.metadataVersion }));
        if (source === 'option') {
            // A projected user row would itself close the question via
            // inferMessageOptionResponses. Keep this single reply out of the
            // optimistic queue and reconnect batches until the server commits it.
            if (!optionKey || stagedOutbox.length !== 1 || options?.deferSending) throw new Error('invalid-option-reply');
            const deletion = this.sessionDeletionMutationGenerations.get(sessionId);
            const current = () => isCurrent() && accountRuntimeCurrent() && this.encryption === encryptionOwner
                && encryptionOwner.getSessionEncryption(sessionId) === encryption
                && this.sessionDeletionMutationGenerations.get(sessionId) === deletion
                && !!storage.getState().sessions[sessionId];
            const destination = (target: Session) => JSON.stringify([
                target.seq, target.active, target.metadata?.machineId, target.metadata?.hostPid,
                target.metadata?.flavor, target.metadata?.path, target.metadata?.codexThreadId,
                target.metadata?.codexAccountProfileId, target.metadata?.claudeSessionId, target.metadata?.antigravitySessionId,
                resolveMessageModeMeta(target, storage.getState().settings),
            ]);
            const baseline = destination(storage.getState().sessions[sessionId]);
            const assertOpen = () => {
                if (!current()) throw new Error('local-message-session-unavailable');
                const sessions = storage.getState().sessions;
                const target = sessions[sessionId];
                const meta = target.metadata;
                assertConversationSendAllowed(sessionId);
                if (!meta || meta.messageOptionResponses?.[optionKey] || isRetiredSession(target)
                    || ['archived', 'archiveRequested'].includes(meta.lifecycleState ?? '')
                    || getMessageConversationRootId(sessions, sessionId) !== finalRootId
                    || isAgyConfigPending(sessionId) || destination(target) !== baseline
                    || contextIdentity(meta, includeContext) !== submittedContextIdentity) {
                    throw new Error('option-question-changed');
                }
            };
            assertOpen();
            try {
                await this.postOptionReply(sessionId, localId, encryptedRawRecord, conversationGuard, async () => {
                    assertOpen();
                    const refreshed = await Promise.all(cleanupTargets.map(id => this.refreshConversationSession(id)));
                    if (!refreshed.every(Boolean)) throw new Error('local-message-session-unavailable');
                    assertOpen();
                    const sessions = storage.getState().sessions;
                    return ConversationWriteGuardSchema.parse({ rootSessionId: finalRootId,
                        rootMetadataVersion: sessions[finalRootId].metadataVersion,
                        targetMetadataVersion: sessions[sessionId].metadataVersion });
                });
            } finally {
                // Recover a missed socket echo, including a lost HTTP response.
                if (current()) this.messagesSync.get(sessionId)?.invalidate();
            }
            if (!current()) throw new Error('local-message-session-unavailable');
            if (includeContext) this.continuationDeliveries.set(sessionId, {
                owner: encryptionOwner, source: contextSource!, localId, context: savedContext, confirmed: true,
            });
            try { trackMessageSent(source, session.metadata); } catch { /* ancillary */ }
            return { type: 'queued', sessionId, localIds: [localId] };
        }
        for (const message of stagedOutbox) message.conversationGuard = conversationGuard;
        try { stagedOutbox.at(-1)!.fallbackTitle = deriveSessionFallbackTitle(displayText ?? text, effectiveAttachments) ?? undefined; } catch { /* ancillary title */ }
        let transportEnvelope: string | undefined;
        if (options?.deferSending) {
            const live = storage.getState().sessions[sessionId];
            const launch = live.metadata?.sideChat?.launchRequestId;
            const startup = !!launch && finalRootId === sessionId && live.seq === 0 && live.metadata?.flavor === 'antigravity'
                && localId === `sidechat-first-turn:${launch}` && !live.metadata.sideChat?.preparing && !live.agentState?.turnStatus;
            // A restored envelope has no trusted snapshot of the original destination.
            const identity = !options.conversationSwitchRequestId && this.stagedDestination(sessionId, finalRootId, startup);
            if (identity) this.stagedDestinations.set(stagedOutbox[0], { batch: stagedOutbox, identity, startup, key: encryption });
            transportEnvelope = await encryption.encryptRaw(StagedOutboxTransportSchema.parse({ version: 1, sessionId,
                messages: stagedOutbox.map(({ localId, content, userSentAt, fallbackTitle }) => ({ localId, content,
                    conversationGuard, ...(userSentAt !== undefined ? { userSentAt } : {}), ...(fallbackTitle ? { fallbackTitle } : {}) })) }));
            if (!isCurrent() || this.encryption !== encryptionOwner || encryptionOwner.getSessionEncryption(sessionId) !== encryption
                || storage.getState().sessions[finalRootId]?.metadataVersion !== conversationGuard.rootMetadataVersion
                || storage.getState().sessions[sessionId]?.metadataVersion !== conversationGuard.targetMetadataVersion) throw new Error('conversation-context-changed');
            assertConversationSendAllowed(sessionId, options.conversationSwitchRequestId);
            for (const message of stagedOutbox) message.deferred = true;
        }
        const pending = this.pendingOutbox.get(sessionId) ?? [];
        pending.push(...stagedOutbox);
        this.pendingOutbox.set(sessionId, pending);
        if (includeContext) this.continuationDeliveries.set(sessionId, {
            owner: encryptionOwner, source: contextSource!, localId, context: savedContext, confirmed: false,
        });
        const generation: SessionMessageCacheGeneration = this.sessionMessageCacheGenerations.get(sessionId) ?? {};
        generation.localMessageIds ??= new Map();
        generation.acceptedLocalMessages ??= new Map();
        generation.pendingLocalMessages ??= new Map();
        for (const message of stagedMessages) {
            const identity = message.localId ?? message.id;
            generation.localMessageIds.set(identity, message.id);
            generation.acceptedLocalMessages.set(identity, message);
            generation.pendingLocalMessages.set(identity, message);
        }
        this.sessionMessageCacheGenerations.set(sessionId, generation);
        const receipt: LocalMessageQueueReceipt = Object.freeze({ type: 'queued', sessionId, localIds: Object.freeze(stagedOutbox.map(item => item.localId)),
            ...(transportEnvelope ? { transportEnvelope } : {}) });
        let receipts = this.acceptedLocalMessageReceipts.get(sessionId);
        if (!receipts) {
            receipts = new WeakMap();
            this.acceptedLocalMessageReceipts.set(sessionId, receipts);
        }
        receipts.set(receipt, stagedMessages);
        // After commit, ancillary failures must not turn an accepted message into
        // a retry that duplicates it. Reconnect also retries the encrypted outbox.
        try {
            if (this.historyWindows.get(sessionId)?.isAtLatest === false) {
                // Sending accepts a new live turn, but does not replace the
                // user's historical reading window with optimistic tail rows.
                storage.setState(state => ({ sessionMessages: { ...state.sessionMessages, [sessionId]: {
                    ...state.sessionMessages[sessionId], hasMoreNewer: true, isAtLatest: false,
                } } }));
            } else this.enqueueMessages(sessionId, stagedMessages);
        } catch { /* accepted; recover from outbox */ }
        if (!options?.deferSending) try { this.getSendSync(sessionId).invalidate(); this.maybeStartBackgroundSendWatchdog(); } catch { /* reconnect retries */ }
        try { trackMessageSent(source, session.metadata); } catch { /* best effort */ }

        return receipt;
    }

    /** Server sent us settings — merge any pending local changes on top, then apply as one update. */
    private applyServerSettings = (serverSettings: Settings, version: number, rawServerSettings: unknown) => {
        const rawServerSidebarOrganization = !!rawServerSettings
            && typeof rawServerSettings === 'object'
            && !Array.isArray(rawServerSettings)
            && Object.prototype.hasOwnProperty.call(rawServerSettings, 'sidebarOrganization')
            ? (rawServerSettings as { sidebarOrganization: unknown }).sidebarOrganization
            : undefined;
        const hasValidServerSidebarOrganization = isValidSidebarOrganizationPayload(rawServerSidebarOrganization);
        const hasUsableServerSidebarOrganization = isUsableSidebarOrganizationPayload(rawServerSidebarOrganization);
        const hasServerSessionPinnedOrderField = !!rawServerSettings
            && typeof rawServerSettings === 'object'
            && !Array.isArray(rawServerSettings)
            && Object.prototype.hasOwnProperty.call(rawServerSettings, 'sessionPinnedOrder');
        const rawServerSessionPinnedOrder = hasServerSessionPinnedOrderField
            ? (rawServerSettings as { sessionPinnedOrder: unknown }).sessionPinnedOrder
            : undefined;
        const hasValidServerSessionPinnedOrder = isValidSessionPinnedOrderPayload(rawServerSessionPinnedOrder);
        const legacyLocalOrganization = storage.getState().localSettings.sidebarOrganization;
        const legacyLocalPinnedOrder = loadLegacySessionPinnedOrder();
        if (hasServerSessionPinnedOrderField
            && !hasValidServerSessionPinnedOrder
            && Object.prototype.hasOwnProperty.call(this.pendingSettings, 'sessionPinnedOrder')) {
            // A newer client owns an unrecognized representation. Do not let an
            // older pending array overwrite it during a version-conflict retry.
            const {
                sessionPinnedOrder: _unsupportedPendingPinnedOrder,
                sessionPinnedOrderRaw: _pendingRawReset,
                ...compatiblePending
            } = this.pendingSettings;
            this.pendingSettings = compatiblePending;
            this.pendingSessionPinnedOrderBase = null;
            savePendingSessionPinnedState(null);
            savePendingSettings(this.pendingSettings);
        }
        if (this.pendingSettings.sidebarOrganization
            && this.pendingSidebarOrganizationBase
            && hasUsableServerSidebarOrganization) {
            this.pendingSettings = {
                ...this.pendingSettings,
                sidebarOrganization: mergeSidebarOrganizations(
                    this.pendingSidebarOrganizationBase,
                    this.pendingSettings.sidebarOrganization,
                    serverSettings.sidebarOrganization,
                ),
            };
            this.pendingSidebarOrganizationBase = serverSettings.sidebarOrganization;
            savePendingSettings(this.pendingSettings);
            savePendingSidebarOrganizationBase(this.pendingSidebarOrganizationBase);
        }
        if (!Object.prototype.hasOwnProperty.call(this.pendingSettings, 'sidebarOrganization')) {
            const migration = resolveSidebarOrganizationMigration(
                rawServerSettings,
                storage.getState().settings.sidebarOrganization,
                legacyLocalOrganization,
            );
            if (migration.shouldUpload) {
                this.pendingSidebarOrganizationBase = serverSettings.sidebarOrganization;
                const migratedOrganization = mergeSidebarOrganizations(
                    emptySidebarOrganization,
                    migration.organization,
                    serverSettings.sidebarOrganization,
                );
                this.pendingSettings = {
                    ...this.pendingSettings,
                    sidebarOrganization: migratedOrganization,
                };
                savePendingSettings(this.pendingSettings);
                savePendingSidebarOrganizationBase(this.pendingSidebarOrganizationBase);
                this.settingsSync.invalidate();
            }
        }
        if (hasValidServerSidebarOrganization && !isSidebarOrganizationEmpty(legacyLocalOrganization)) {
            storage.getState().applyLocalSettings({ sidebarOrganization: emptySidebarOrganization });
        }
        if (this.pendingSettings.sessionPinnedOrder
            && this.pendingSessionPinnedOrderBase
            && hasValidServerSessionPinnedOrder) {
            this.pendingSettings = {
                ...this.pendingSettings,
                sessionPinnedOrder: mergeSessionPinnedOrders(
                    this.pendingSessionPinnedOrderBase,
                    this.pendingSettings.sessionPinnedOrder,
                    serverSettings.sessionPinnedOrder,
                ),
            };
            this.pendingSessionPinnedOrderBase = serverSettings.sessionPinnedOrder;
            savePendingSessionPinnedState({
                value: this.pendingSettings.sessionPinnedOrder!,
                base: this.pendingSessionPinnedOrderBase,
                clearRaw: true,
            });
            savePendingSettings(this.pendingSettings);
        }
        if (!Object.prototype.hasOwnProperty.call(this.pendingSettings, 'sessionPinnedOrder')) {
            const migration = resolveSessionPinnedOrderMigration(
                rawServerSettings,
                storage.getState().settings.sessionPinnedOrder,
                legacyLocalPinnedOrder,
            );
            if (migration.shouldUpload) {
                this.pendingSessionPinnedOrderBase = serverSettings.sessionPinnedOrder;
                this.pendingSettings = {
                    ...this.pendingSettings,
                    sessionPinnedOrder: mergeSessionPinnedOrders(
                        [],
                        migration.pinnedOrder,
                        serverSettings.sessionPinnedOrder,
                    ),
                };
                savePendingSessionPinnedState({
                    value: this.pendingSettings.sessionPinnedOrder!,
                    base: this.pendingSessionPinnedOrderBase,
                    clearRaw: true,
                });
                savePendingSettings(this.pendingSettings);
                this.settingsSync.invalidate();
            }
        }
        if (hasValidServerSessionPinnedOrder && legacyLocalPinnedOrder.length > 0) {
            clearLegacySessionPinnedOrder();
        }
        const merged = mergeServerSettings(
            storage.getState().settings,
            serverSettings,
            this.pendingSettings,
            rawServerSettings,
        );
        storage.getState().applySettings(merged, version);
    }

    applySettings = (delta: Partial<Settings>) => {
        const normalizedDelta = Object.prototype.hasOwnProperty.call(delta, 'sessionPinnedOrder')
            ? { ...delta, sessionPinnedOrderRaw: null }
            : delta;
        if (Object.prototype.hasOwnProperty.call(delta, 'sidebarOrganization')
            && !Object.prototype.hasOwnProperty.call(this.pendingSettings, 'sidebarOrganization')) {
            this.pendingSidebarOrganizationBase = storage.getState().settings.sidebarOrganization;
            savePendingSidebarOrganizationBase(this.pendingSidebarOrganizationBase);
        }
        if (Object.prototype.hasOwnProperty.call(normalizedDelta, 'sessionPinnedOrder')
            && !Object.prototype.hasOwnProperty.call(this.pendingSettings, 'sessionPinnedOrder')) {
            this.pendingSessionPinnedOrderBase = storage.getState().settings.sessionPinnedOrder;
        }
        if (Object.prototype.hasOwnProperty.call(normalizedDelta, 'sessionPinnedOrder')) {
            savePendingSessionPinnedState({
                value: normalizedDelta.sessionPinnedOrder!,
                base: this.pendingSessionPinnedOrderBase ?? storage.getState().settings.sessionPinnedOrder,
                clearRaw: true,
            });
        }
        storage.getState().applySettingsLocal(normalizedDelta);

        // Save pending settings
        this.pendingSettings = { ...this.pendingSettings, ...normalizedDelta };
        savePendingSettings(this.pendingSettings);

        // Sync PostHog opt-out state if it was changed
        if (tracking && 'analyticsOptOut' in delta) {
            const currentSettings = storage.getState().settings;
            if (currentSettings.analyticsOptOut) {
                tracking.optOut();
            } else {
                tracking.optIn();
            }
        }

        // Invalidate settings sync
        this.settingsSync.invalidate();
    }

    refreshPurchases = () => {
        this.purchasesSync.invalidate();
    }

    refreshProfile = async () => {
        await this.profileSync.invalidateAndAwait();
    }

    purchaseProduct = async (productId: string): Promise<{ success: boolean; error?: string }> => {
        try {
            // Check if RevenueCat is initialized
            if (!this.revenueCatInitialized) {
                return { success: false, error: 'RevenueCat not initialized' };
            }

            // Fetch the product
            const products = await RevenueCat.getProducts([productId]);
            if (products.length === 0) {
                return { success: false, error: `Product '${productId}' not found` };
            }

            // Purchase the product
            const product = products[0];
            const { customerInfo } = await RevenueCat.purchaseStoreProduct(product);

            // Update local purchases data
            storage.getState().applyPurchases(customerInfo);

            return { success: true };
        } catch (error: any) {
            // Check if user cancelled
            if (error.userCancelled) {
                return { success: false, error: 'Purchase cancelled' };
            }

            // Return the error message
            return { success: false, error: error.message || 'Purchase failed' };
        }
    }

    getOfferings = async (): Promise<{ success: boolean; offerings?: any; error?: string }> => {
        try {
            // Check if RevenueCat is initialized
            if (!this.revenueCatInitialized) {
                return { success: false, error: 'RevenueCat not initialized' };
            }

            // Fetch offerings
            const offerings = await RevenueCat.getOfferings();

            // Return the offerings data
            return {
                success: true,
                offerings: {
                    current: offerings.current,
                    all: offerings.all
                }
            };
        } catch (error: any) {
            return { success: false, error: error.message || 'Failed to fetch offerings' };
        }
    }

    presentPaywall = async (flow?: string): Promise<{ success: boolean; purchased?: boolean; error?: string }> => {
        try {
            // Check if RevenueCat is initialized
            if (!this.revenueCatInitialized) {
                const error = 'RevenueCat not initialized';
                trackPaywallError(error, flow);
                return { success: false, error };
            }

            // Track paywall presentation
            trackPaywallPresented(flow);

            // Present the paywall (with flow custom variable if specified)
            const result = await RevenueCat.presentPaywall(
                flow ? { customVariables: { flow } } : undefined
            );

            // Handle the result
            switch (result) {
                case PaywallResult.PURCHASED:
                    trackPaywallPurchased(flow);
                    // Refresh customer info after purchase
                    await this.syncPurchases();
                    return { success: true, purchased: true };
                case PaywallResult.RESTORED:
                    trackPaywallRestored(flow);
                    // Refresh customer info after restore
                    await this.syncPurchases();
                    return { success: true, purchased: true };
                case PaywallResult.CANCELLED:
                    trackPaywallCancelled(flow);
                    return { success: true, purchased: false };
                case PaywallResult.NOT_PRESENTED:
                    trackPaywallError('Paywall not presented', flow);
                    return { success: false, error: 'Paywall not available on this platform' };
                case PaywallResult.ERROR:
                default:
                    const errorMsg = 'Failed to present paywall';
                    trackPaywallError(errorMsg, flow);
                    return { success: false, error: errorMsg };
            }
        } catch (error: any) {
            const errorMessage = error.message || 'Failed to present paywall';
            trackPaywallError(errorMessage, flow);
            return { success: false, error: errorMessage };
        }
    }

    //
    // Private
    //

    private fetchActiveSessions = async () => {
        if (!this.credentials) return;
        await this.writeSessionSnapshots(() => fetchActiveSessionSnapshots(this.credentials!, INITIAL_ACTIVE_SESSION_LIMIT));
    }

    // A cold offline launch has no previous socket to reconnect. Reconcile
    // just the failed lanes on its first connection (also covers recovered
    // sockets). Recheck credentials and state after any foreground route work.
    private recoverFailedSessionLists = async () => {
        const owner = this.captureHistoryOwner('');
        const generation = this.nativeConnectionGeneration;
        const stillConnected = () => owner.isCurrent() && this.nativeConnectionGeneration === generation
            && storage.getState().socketStatus === 'connected';
        // A request started offline can reject *after* the connection event.
        // Wait only for requests owned by that edge, never a subsequent page.
        const bootstrap = this.sessionBootstrapInFlight;
        const history = this.sessionHistoryInFlight;
        await bootstrap;
        await userInteractionPriority.wait();
        if (!stillConnected()) return;
        if (useSessionListSyncState.getState().bootstrap === 'error' && this.retryBootstrapOnConnect) {
            this.requestBoundedSessionBootstrap();
        }
        await history;
        await userInteractionPriority.wait();
        if (stillConnected()) this.resumeFailedSessionHistory();
    };

    private resumeFailedSessionHistory = () => {
        if (!this.retryHistoryOnConnect || useSessionListSyncState.getState().history !== 'error'
            || this.sessionHistoryInFlight || this.shouldPrioritizeInitialSessionRoute()) return;
        // Reuse the initial idle scheduler and the failed cursor. A simultaneous
        // route promotion or manual retry takes precedence through its task guard.
        void this.scheduleInitialSessionHistory();
    };

    private nativeConnectionGeneration = 0;
    private retryBootstrapOnConnect = false;
    private retryHistoryOnConnect = false;

    private resetSessionListOwner = () => {
        this.retryBootstrapOnConnect = false;
        this.retryHistoryOnConnect = false;
        this.cancelScheduledSessionHistory?.();
        this.sessionHistoryTask = null;
        this.sessionHistoryReconciliationPending = false;
        this.sessionListOwner = this.encryption;
        this.sessionBootstrapInFlight = null;
        this.sessionHistoryInFlight = null;
        this.nextSessionHistoryCursor = undefined;
        this.initialSessionHistoryScheduled = false;
        useSessionListSyncState.setState({ bootstrap: 'idle', history: 'idle' });
    };

    public bootstrapSessions = (options: { routeReady?: boolean } = {}): Promise<void> => {
        if (this.sessionListOwner !== this.encryption) this.resetSessionListOwner();
        if (!options.routeReady && this.shouldPrioritizeInitialSessionRoute()) {
            this.initialSessionBootstrapDeferred = true;
            return Promise.resolve();
        }
        this.initialSessionBootstrapDeferred = false;
        this.boundedSessionBootstrapDeferred = false;
        if (this.sessionBootstrapInFlight) return this.sessionBootstrapInFlight;
        const owner = this.captureHistoryOwner('');
        this.retryBootstrapOnConnect = false;
        useSessionListSyncState.setState({ bootstrap: 'loading' });
        const request = (async () => {
            // Keep callers bounded: InvalidateSync cannot retry a swallowed error,
            // while throwing here would leave startup/route callers waiting forever.
            for (let attempt = 0; attempt < 3; attempt++) {
                if (!owner.isCurrent()) return;
                const startedAt = Date.now();
                try {
                    await this.fetchActiveSessions();
                    if (!owner.isCurrent()) return;
                    storage.getState().applyReady();
                    useSessionListSyncState.setState({ bootstrap: 'ready' });
                    // A successful foreground refresh is also evidence of a
                    // restored transport, even if the socket never disconnected.
                    if (Platform.OS !== 'web' && storage.getState().socketStatus === 'connected') {
                        this.resumeFailedSessionHistory();
                    }
                    return;
                } catch (error) {
                    if (!owner.isCurrent()) return;
                    const failure = error instanceof SessionRequestError ? error : null;
                    const retry = failure?.retryable === true && attempt < 2;
                    log.log(`session-list-refresh-failed kind=${failure?.kind ?? 'sync'} status=${failure?.status ?? 'none'} attempt=${attempt + 1} elapsedMs=${Date.now() - startedAt} retry=${retry}`);
                    if (!retry) {
                        this.retryBootstrapOnConnect = failure?.retryable === true;
                        useSessionListSyncState.setState({ bootstrap: 'error' });
                        return;
                    }
                    // Preserve cached rows and suppress a premature failure banner.
                    await new Promise<void>(resolve => setTimeout(resolve, attempt === 0 ? 1_000 : 3_000));
                }
            }
        })().finally(() => {
            if (this.sessionBootstrapInFlight === request) this.sessionBootstrapInFlight = null;
        });
        this.sessionBootstrapInFlight = request;
        return request;
    }

    public hydrateHistoricalSessionPage = async (
        cursor?: string,
    ): Promise<string | null> => {
        if (!this.credentials) return null;
        let nextCursor: string | null = null;
        await this.writeSessionSnapshots(async () => {
            const page = await fetchSessionSnapshotPage(this.credentials, {
                ...(cursor === undefined ? {} : { cursor }), limit: SESSION_HISTORY_PAGE_LIMIT,
            });
            nextCursor = page.hasNext ? page.nextCursor : null;
            return page.sessions;
        });
        return nextCursor;
    }

    public sessionRouteBecameInteractive = async (): Promise<void> => {
        if (this.sessionListOwner !== this.encryption) this.resetSessionListOwner();
        this.releaseDeferredSessionWork(this.sessionRouteOwnership.current() ?? undefined);
        this.resumeOlderPage();
        return this.scheduleInitialSessionHistory();
    };

    private scheduleInitialSessionHistory = async (): Promise<void> => {
        if (this.initialSessionHistoryScheduled) {
            if (!this.sessionHistoryTask && !this.sessionHistoryInFlight
                && this.historyReconciliationDeferred) this.requestHistoryReconciliation();
            return;
        }
        this.initialSessionHistoryScheduled = true;
        // This intent outlives a failed page and is consumed by the successful
        // automatic page or manual retry, not by firing/cancelling its timer.
        this.sessionHistoryReconciliationPending = true;
        const task = {};
        this.sessionHistoryTask = task;
        const owner = this.captureHistoryOwner('');
        await new Promise<void>(resolve => {
            let idle: number | undefined;
            let finished = false;
            const cleanup = () => {
                clearTimeout(fallback);
                if (idle !== undefined && typeof cancelIdleCallback === 'function') cancelIdleCallback(idle);
                if (this.cancelScheduledSessionHistory === cancel) this.cancelScheduledSessionHistory = null;
            };
            const cancel = () => { finished = true; cleanup(); resolve(); };
            const run = () => {
                if (finished) return;
                finished = true;
                cleanup();
                if (!owner.isCurrent()) { resolve(); return; }
                void (async () => {
                    // Idle grants CPU time, not permission to compete with the
                    // active summary/target network lane. Direct bootstrap
                    // attempts are owned outside the invalidator queue.
                    await this.sessionBootstrapInFlight;
                    await this.sessionBootstrapSync.awaitQueue();
                    if (!owner.isCurrent()) return;
                    if (this.shouldPrioritizeInitialSessionRoute()) {
                        this.initialSessionHistoryScheduled = false;
                        this.historyReconciliationDeferred = true;
                        return;
                    }
                    const loaded = await this.requestNextSessionHistoryPage();
                    if (loaded && owner.isCurrent() && this.sessionHistoryReconciliationPending) {
                        this.sessionHistoryReconciliationPending = false;
                        this.requestHistoryReconciliation();
                    }
                })().finally(resolve);
            };
            const fallback = setTimeout(run, 1000);
            this.cancelScheduledSessionHistory = cancel;
            if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(run, { timeout: 1000 });
        }).finally(() => {
            if (this.sessionHistoryTask === task) this.sessionHistoryTask = null;
        });
    }

    public loadNextSessionHistoryPage = async (): Promise<boolean> => {
        if (this.sessionListOwner !== this.encryption) this.resetSessionListOwner();
        const owner = this.captureHistoryOwner('');
        if (this.cancelScheduledSessionHistory) {
            this.cancelScheduledSessionHistory();
        }
        this.initialSessionHistoryScheduled = true;
        const task = {};
        this.sessionHistoryTask = task;
        let loaded = false;
        try {
            if (this.sessionBootstrapInFlight) await this.sessionBootstrapInFlight;
            if (!owner.isCurrent()) return false;
            loaded = await this.requestNextSessionHistoryPage();
            if (loaded && owner.isCurrent() && this.sessionHistoryReconciliationPending) {
                this.sessionHistoryReconciliationPending = false;
                this.requestHistoryReconciliation();
            }
        } finally {
            if (this.sessionHistoryTask === task) this.sessionHistoryTask = null;
        }
        return loaded && this.nextSessionHistoryCursor !== null;
    }

    private requestNextSessionHistoryPage = async (): Promise<boolean> => {
        if (this.nextSessionHistoryCursor === null) return true;
        if (this.sessionHistoryInFlight) {
            return this.sessionHistoryInFlight;
        }

        const cursor = this.nextSessionHistoryCursor;
        const owner = this.captureHistoryOwner('');
        this.retryHistoryOnConnect = false;
        useSessionListSyncState.setState({ history: 'loading' });
        const request = (async () => {
            for (let attempt = 0; attempt < 3; attempt++) {
                if (!owner.isCurrent()) return false;
                const startedAt = Date.now();
                try {
                    const nextCursor = await this.hydrateHistoricalSessionPage(cursor);
                    if (!owner.isCurrent()) return false;
                    this.nextSessionHistoryCursor = nextCursor;
                    useSessionListSyncState.setState({ history: 'ready' });
                    return true;
                } catch (error) {
                    if (!owner.isCurrent()) return false;
                    const failure = error instanceof SessionRequestError ? error : null;
                    const retry = failure?.retryable === true && attempt < 2;
                    log.log(`session-history-load-failed kind=${failure?.kind ?? 'sync'} status=${failure?.status ?? 'none'} attempt=${attempt + 1} elapsedMs=${Date.now() - startedAt} retry=${retry}`);
                    if (!retry) {
                        this.initialSessionHistoryScheduled = false;
                        this.retryHistoryOnConnect = failure?.retryable === true;
                        useSessionListSyncState.setState({ history: 'error' });
                        return false;
                    }
                    // Preserve cached rows and avoid flashing a premature error banner.
                    await new Promise<void>(resolve => setTimeout(resolve, attempt === 0 ? 1_000 : 3_000));
                }
            }
            return false;
        })();
        const trackedRequest = request.finally(() => {
            if (this.sessionHistoryInFlight === trackedRequest) {
                this.sessionHistoryInFlight = null;
            }
        });
        this.sessionHistoryInFlight = trackedRequest;
        return trackedRequest;
    }

    private fetchSessions = async () => {
        if (!this.credentials) return;
        if (this.localHistory) {
            await this.reconcileHistory();
            if (this.changesSupported) return;
        }
        await this.writeSessionSnapshots(() => fetchLegacySessionSnapshots(this.credentials), { replace: false });
        if (!this.localHistory && Platform.OS !== 'web') await this.reconcileHistory();
    }

    public refreshMachines = async () => {
        return this.fetchMachines();
    }

    public refreshSessions = async () => {
        return this.sessionsSync.invalidateAndAwait();
    }

    /** Explicit deletion preflight reads the complete catalog, never the
     * bounded sidebar list. Corrupt/undecryptable rows fail closed. */
    public refreshSessionCatalogForDeletion = async (): Promise<string[]> => {
        const credentials = this.credentials, encryption = this.encryption;
        const owner = this.captureHistoryOwner('');
        const assertCurrent = () => {
            if (!credentials || this.credentials !== credentials || this.encryption !== encryption
                || !accountRuntimeCurrent() || !owner.isCurrent()) throw new Error('dependent-history-owner-changed');
        };
        assertCurrent();
        const { readSessionDeletionCatalog } = await import('./sessionDeletionCatalog');
        assertCurrent();
        return readSessionDeletionCatalog(
            options => fetchSessionSnapshotPage(credentials, options),
            rows => this.writeSessionSnapshots(async () => rows),
            assertCurrent,
        );
    };

    /**
     * Hydrate one freshly spawned session without decrypting the account's
     * complete history. The daemon only resolves a successful spawn after the
     * session has reported to the server, so the row is available here.
     *
     * `/new` previously awaited refreshSessions(), which decrypts up to 150
     * sessions and can be queued twice when the concurrent `new-session`
     * broadcast also invalidates the same sync. The session and even its first
     * reply could already exist while the compose page kept spinning.
     */
    /** Confirm an unavailable continuation against the server; transient failures remain retryable. */
    public checkSessionExists = async (sessionId: string): Promise<boolean> => {
        if (!this.credentials) throw new Error('Session credentials unavailable');
        return (await fetchSessionSnapshot(this.credentials, sessionId)) !== null;
    };

    public isSessionConfirmedDeleted = async (sessionId: string): Promise<boolean> => {
        if (!this.credentials) throw new Error('Session credentials unavailable');
        return isSessionConfirmedDeleted(this.credentials, sessionId);
    };

    public ensureSessionHydrated = async (sessionId: string): Promise<boolean> => {
        const existing = this.sessionHydrations.get(sessionId);
        if (existing) return existing;
        const request = this.hydrateSessionSnapshot(sessionId);
        this.sessionHydrations.set(sessionId, request);
        try { return await request; }
        finally {
            if (this.sessionHydrations.get(sessionId) === request) this.sessionHydrations.delete(sessionId);
        }
    }

    /** Every async snapshot source prepares privately, then commits encryption
     * and store in the same synchronous turn under one deletion generation. */
    private writeSessionSnapshots = async (
        load: () => Promise<ApiSessionSnapshot[] | { cached: ApiSessionSnapshot[] }>,
        options: SessionApplyOptions = { replace: false },
        operation?: SessionRouteOperation,
        batchOptions?: {
            initialCommitBatchSize?: number;
            tailCommitBatchSize?: number;
            tailAfterCount?: number;
            yieldToUserInteraction?: boolean;
        },
    ): Promise<HydratedSession[]> => {
        const write = { mutationGeneration: this.sessionMutationGeneration };
        const presenceEpoch = this.presenceEpoch;
        const encryptionOwner = this.encryption;
        const historyOwner = this.localHistory;
        const warmAccount = this.sessionWarmCacheAccountKey;
        const scopeOwner = this.captureHistoryOwner('');
        this.inFlightSessionRefreshes.add(write);
        const committed: HydratedSession[] = [];
        const committedWireSnapshots: ApiSessionSnapshot[] = [];
        const DECRYPT_CHUNK_SIZE = 10;
        const initialCommitBatchSize = Math.max(1, batchOptions?.initialCommitBatchSize ?? DECRYPT_CHUNK_SIZE);
        const tailCommitBatchSize = Math.max(1, batchOptions?.tailCommitBatchSize ?? initialCommitBatchSize);
        const tailAfterCount = batchOptions?.tailAfterCount ?? Number.POSITIVE_INFINITY;
        const yieldToUserInteraction = batchOptions?.yieldToUserInteraction ?? false;
        type PreparedEntry = {
            snapshot: ApiSessionSnapshot;
            prepared: NonNullable<Awaited<ReturnType<typeof hydrateSessionSnapshotForRoute>>>;
            assertCurrent: () => void;
        };
        const prepareChunk = async (pending: ApiSessionSnapshot[], target: PreparedEntry[]) => {
            for (const snapshot of pending) {
                const fence = historyOwner?.captureSessionFence(snapshot.id);
                const assertCurrent = () => {
                    if (operation) this.assertSessionRouteCurrent(operation);
                    if (!scopeOwner.isCurrent() || this.encryption !== encryptionOwner || this.localHistory !== historyOwner
                        || (historyOwner && fence && !historyOwner.isFenceCurrent(fence))
                        || (this.sessionDeletionMutationGenerations.get(snapshot.id) ?? 0) > write.mutationGeneration) {
                        throw new SessionWriteCancelled();
                    }
                };
                try {
                    assertCurrent();
                    const prepared = await hydrateSessionSnapshotForRoute(snapshot, encryptionOwner, { assertCurrent });
                    assertCurrent();
                    if (prepared) target.push({ snapshot, prepared, assertCurrent });
                } catch (error) {
                    if (operation && !(error instanceof SessionWriteCancelled)) throw error;
                    // Corrupt ciphertext is isolated to its row. Account and
                    // deletion cancellation never prevents healthy rows committing.
                }
            }
        };
        const flushPrepared = (entries: PreparedEntry[], fromNetwork: boolean): ApiSessionSnapshot[] => {
            const retryPending: ApiSessionSnapshot[] = [];
            const batch: HydratedSession[] = [];
            // No await between these final ownership checks, installing
            // encryption and publishing the corresponding batch of rows.
            for (const { snapshot, prepared, assertCurrent } of entries) {
                try { assertCurrent(); }
                catch (error) {
                    if (!(error instanceof SessionWriteCancelled)) throw error;
                    continue;
                }
                if (!prepared.commitEncryption()) { retryPending.push(snapshot); continue; }
                // Disk history proves nothing about the current worker. A
                // heartbeat may have arrived while this batch decrypted.
                if (!fromNetwork || presenceEpoch !== this.presenceEpoch) {
                    const live = storage.getState().sessions[snapshot.id];
                    prepared.session.active = live?.active ?? false;
                    prepared.session.activeAt = live?.activeAt ?? snapshot.activeAt;
                }
                batch.push(prepared.session);
                committedWireSnapshots.push(snapshot);
            }
            this.applySessions(batch, { replace: false });
            committed.push(...batch);
            return retryPending;
        };
        try {
            const result = await load();
            const fromNetwork = Array.isArray(result);
            const snapshots = deduplicateSessionSnapshots(fromNetwork ? result : result.cached);
            let stagedPrepared: PreparedEntry[] = [];
            let processedSinceFlush = 0;
            for (let offset = 0; offset < snapshots.length; offset += DECRYPT_CHUNK_SIZE) {
                if (offset > 0) {
                    await new Promise<void>(resolve => setTimeout(resolve, 0));
                    if (yieldToUserInteraction) await userInteractionPriority.wait();
                }
                if (!scopeOwner.isCurrent()) break;
                const chunk = snapshots.slice(offset, offset + DECRYPT_CHUNK_SIZE);
                await prepareChunk(chunk, stagedPrepared);
                processedSinceFlush += chunk.length;
                const commitTarget = committed.length < tailAfterCount ? initialCommitBatchSize : tailCommitBatchSize;
                const isLastChunk = offset + DECRYPT_CHUNK_SIZE >= snapshots.length;
                if (processedSinceFlush >= commitTarget || isLastChunk) {
                    const retryPending = flushPrepared(stagedPrepared, fromNetwork);
                    stagedPrepared = [];
                    processedSinceFlush = 0;
                    if (retryPending.length > 0 && scopeOwner.isCurrent()) {
                        const retryPrepared: PreparedEntry[] = [];
                        for (let retryOffset = 0; retryOffset < retryPending.length; retryOffset += DECRYPT_CHUNK_SIZE) {
                            if (retryOffset > 0) {
                                await new Promise<void>(resolve => setTimeout(resolve, 0));
                                if (yieldToUserInteraction) await userInteractionPriority.wait();
                            }
                            if (!scopeOwner.isCurrent()) break;
                            await prepareChunk(retryPending.slice(retryOffset, retryOffset + DECRYPT_CHUNK_SIZE), retryPrepared);
                        }
                        if (retryPrepared.length > 0 && scopeOwner.isCurrent()) {
                            flushPrepared(retryPrepared, fromNetwork);
                        }
                    }
                }
            }
            const current = scopeOwner.isCurrent();
            if (options.replace && current) this.applySessions(committed, options, write.mutationGeneration);
            if (fromNetwork && current && warmAccount && this.sessionWarmCacheAccountKey === warmAccount && committedWireSnapshots.length > 0) {
                const survivingSnapshots = committedWireSnapshots.filter(snapshot =>
                    (this.sessionDeletionMutationGenerations.get(snapshot.id) ?? 0) <= write.mutationGeneration);
                saveSessionWarmSnapshots(warmAccount, survivingSnapshots);
                await historyOwner?.writeSnapshots(survivingSnapshots);
            }
            return committed;
        } finally {
            this.inFlightSessionRefreshes.delete(write);
            this.pruneSessionDeletionTombstones();
        }
    }

    private hydrateSessionSnapshot = async (
        sessionId: string,
        operation?: SessionRouteOperation,
    ): Promise<boolean> => {
        if (operation) this.assertSessionRouteCurrent(operation);
        if (!this.credentials) return false;

        // Attribute this route's hydration operation, including a cache hit or
        // waiting for another writer. Earlier bootstrap I/O is not this span.
        if (operation) markSessionCriticalPathAppStage('web.session.snapshot_started');
        const complete = (found: boolean): boolean => {
            if (operation) {
                this.assertSessionRouteCurrent(operation);
                if (found) markSessionCriticalPathAppStage('web.session.snapshot_completed');
            }
            return found;
        };
        if (storage.getState().sessions[sessionId]
            && this.encryption.getSessionEncryption(sessionId)) return complete(true);

        if (operation && this.sessionHydrations.has(sessionId)) {
            await this.sessionHydrations.get(sessionId);
            this.assertSessionRouteCurrent(operation);
            if (storage.getState().sessions[sessionId] && this.encryption.getSessionEncryption(sessionId)) return complete(true);
        }
        let usedCache = false;
        try {
            await this.writeSessionSnapshots(async () => {
                const cached = await this.localHistory?.readSnapshot(sessionId);
                if (cached) { usedCache = true; return { cached: [cached] }; }
                const raw = await fetchSessionSnapshot(this.credentials, sessionId);
                return raw ? [raw] : [];
            }, { replace: false }, operation);
        } catch (error) {
            if (!usedCache) throw error;
            if (operation) this.assertSessionRouteCurrent(operation);
        }
        if (usedCache && !(storage.getState().sessions[sessionId] && this.encryption.getSessionEncryption(sessionId))) {
            await this.writeSessionSnapshots(async () => {
                const raw = await fetchSessionSnapshot(this.credentials, sessionId);
                return raw ? [raw] : [];
            }, { replace: false }, operation);
        }
        return complete(Boolean(storage.getState().sessions[sessionId] && this.encryption.getSessionEncryption(sessionId)));
    }

    private ensureRealtimeSessionReady = async (sessionId: string): Promise<boolean> => {
        const isReady = () => Boolean(
            storage.getState().sessions[sessionId]
            && this.encryption.getSessionEncryption(sessionId),
        );
        if (isReady()) return true;

        await (this.sessionBootstrapInFlight ?? this.sessionBootstrapSync.awaitQueue());
        if (isReady()) return true;

        if (!await this.ensureSessionHydrated(sessionId)) return false;
        return isReady();
    }

    public beginSessionRoute = (sessionId: string): SessionRouteOwner => {
        const previous = this.sessionRouteOwnership.current();
        if (previous) this.leaveSessionRoute(previous);
        const owner = this.sessionRouteOwnership.enter(sessionId);
        if (Platform.OS !== 'web') this.releaseRoutePriority = userInteractionPriority.hold();
        sessionTextStream.activate(sessionId);
        this.retainSessionMessageCache(sessionId);
        return owner;
    }

    public promoteSessionRoute = (owner: SessionRouteOwner): SessionRouteOwner | null => {
        const promoted = this.sessionRouteOwnership.promote(owner);
        if (promoted) { this.releaseRoutePriority?.(); this.releaseRoutePriority = undefined; void this.startHistoryPrefetch(); }
        return promoted;
    }

    private startHistoryPrefetch = async (): Promise<void> => {
        const route = this.sessionRouteOwnership.current();
        if (!route || route.phase !== 'interactive' || this.appState !== 'active') return;
        const id = route.sessionId;
        const frontier = this.sessionMessageFrontiers.get(id);
        if (!frontier || !storage.getState().sessionMessages[id]?.isLoaded) return;
        const owner = this.captureHistoryOwner(id);
        const history = owner.history;
        const account = Platform.OS !== 'web' ? this.sessionWarmCacheAccountKey : null;
        if (!history && !account) return;
        const generation = this.sessionMessageCacheGenerations.get(id);
        const diskIsCurrent = account ? sessionHistoryPageCache.captureFence(account, id) : () => true;
        const isCurrent = () => owner.isCurrent() && this.sessionRouteOwnership.owns(route)
            && this.appState === 'active' && this.sessionMessageCacheGenerations.get(id) === generation
            && (history !== null || (this.sessionWarmCacheAccountKey === account
                && diskIsCurrent()));
        // A restored reading anchor may be in the middle. Walk from the cached
        // tail so both sides of that anchor eventually become available offline.
        const tail = history ? await history.readWindow(id) : null;
        if (!isCurrent()) return;
        this.historyPrefetch.start({
            key: route, sessionId: id, beforeSeq: (tail?.newestSeq ?? frontier.latestSeq ?? 0) + 1,
            isCurrent,
            canRun: () => !this.historyWindowLoads.has(id) && !this.sessionOlderLoadingTokens.has(id)
                && !this.hasPendingOutboxMessages(),
            read: async boundary => history ? history.readOlderPage(id, boundary, 100)
                : sessionHistoryPageCache.readOlder(account!, id, boundary),
            fetch: async (boundary, signal) => {
                const response = await apiSocket.request(`/v3/sessions/${id}/messages?before_seq=${boundary}&limit=100`, { signal });
                if (!response.ok) throw new Error(`History prefetch failed: ${response.status}`);
                return await response.json() as V3GetSessionMessagesResponse;
            },
            write: async (boundary, page) => isCurrent() && (history
                ? await history.commitPage(id, { ...page, direction: 'older', boundary })
                : sessionHistoryPageCache.save(account!, id, boundary, page)),
        });
    };

    public isSessionRouteOwner = (owner: SessionRouteOwner): boolean => {
        return this.sessionRouteOwnership.owns(owner);
    }

    public leaveSessionRoute = (owner: SessionRouteOwner): boolean => {
        if (!this.sessionRouteOwnership.leave(owner)) return false;
        this.releaseRoutePriority?.(); this.releaseRoutePriority = undefined;
        sessionTextStream.activate(null);
        this.historyPrefetch.stop();
        const operation = this.activeOpenSession;
        if (operation?.owner.ownerEpoch === owner.ownerEpoch) {
            operation.cancelled = true;
            this.sessionMessageLoadGate.leave(operation.messageLease);
            this.messagesSync.get(owner.sessionId)?.stop();
            this.activeOpenSession = null;
        }
        const credentials = this.credentials;
        // beginSessionRoute() may synchronously install a replacement owner.
        // Give it that chance before treating this as a real navigation away.
        queueMicrotask(() => {
            if (!this.sessionRouteOwnership.current()) {
                this.releaseDeferredSessionWork(undefined, credentials, { terminal: true });
            }
        });
        return true;
    }

    /**
     * Secondary read/stream lease for split-pane embedded Side Chats.
     * Pins the cache and activates the secondary stream once per mount without touching
     * primary route ownership, prefetch, `currentViewingSessionId`, or voice focus (R2-P1-5/6, R2-P2-5).
     */
    public acquireSecondarySession = (sessionId: string): { lease: symbol; release: () => void } => {
        const lease = Symbol(`secondary:${sessionId}`);
        let set = this.secondarySessionLeases.get(sessionId);
        if (!set) {
            set = new Set();
            this.secondarySessionLeases.set(sessionId, set);
        }
        set.add(lease);
        activateSecondarySessionTextStream(sessionId);
        this.retainSessionMessageCache(sessionId);
        let released = false;
        return {
            lease,
            release: () => {
                if (released) return;
                released = true;
                const current = this.secondarySessionLeases.get(sessionId);
                if (current) {
                    current.delete(lease);
                    if (current.size === 0) {
                        this.secondarySessionLeases.delete(sessionId);
                    }
                }
                deactivateSecondarySessionTextStream(sessionId);
                for (const evictedSessionId of this.sessionMessageRetention.prune(id => this.isVisibleSession(id))) {
                    this.releaseSessionMessageCache(evictedSessionId, false);
                }
            },
        };
    }

    /**
     * Fenced secondary hydration: fetches session + messages only while `lease` remains
     * active and owned by the same credentials/encryption, never triggering `voiceHooks.onSessionFocus`.
     */
    public hydrateSecondarySession = async (sessionId: string, lease: symbol): Promise<'ready' | 'not-found' | 'cancelled'> => {
        const credentials = this.credentials;
        const encryption = this.encryption;
        const isStillLeased = () => this.credentials === credentials
            && this.encryption === encryption
            && Boolean(this.secondarySessionLeases.get(sessionId)?.has(lease));
        if (!isStillLeased()) return 'cancelled';
        this.retainSessionMessageCache(sessionId);
        const found = await this.ensureSessionHydrated(sessionId);
        if (!isStillLeased()) return 'cancelled';
        if (!found) return 'not-found';
        await this.ensureMessagesLoaded(sessionId);
        if (!isStillLeased()) return 'cancelled';
        gitStatusSync.getSync(sessionId).invalidate();
        return 'ready';
    }

    public openSession = (sessionId: string, owner = this.beginSessionRoute(sessionId), options: { retry?: boolean; initialPosition?: 'latest' } = {}): SessionOpenPromise => {
        if (owner.sessionId !== sessionId || !this.sessionRouteOwnership.owns(owner)) {
            return Promise.reject(new SessionRouteAbandonedError());
        }
        this.retainSessionMessageCache(sessionId);
        // A restored native page often has no verification yet. Rewriting
        // it here would invalidate the conversation just mounted from cache.
        storage.setState(state => {
            const cached = state.sessionMessages[sessionId];
            if (!cached || (Platform.OS !== 'web' && cached.latestVerifiedOwnerEpoch == null)) return state;
            return { sessionMessages: {
                ...state.sessionMessages,
                [sessionId]: { ...cached, latestVerifiedOwnerEpoch: null },
            } };
        });
        const messageLease = this.sessionMessageLoadGate.enter(sessionId);
        const hasLoadedMessageCache = storage.getState().sessionMessages[sessionId]?.isLoaded === true
            && this.getSessionProjectedMessageSeq(sessionId) !== null;
        if (options.retry) markSessionCriticalPathHydrationRetry();
        markSessionCriticalPathAppStage('web.messages.latest_started');
        const historyOwner = this.localHistory;
        const preferLatest = Platform.OS === 'web' && options.initialPosition === 'latest';
        const latestPagePromise: Promise<V3GetSessionMessagesResponse> = hasLoadedMessageCache
            ? Promise.resolve({ messages: [], hasMore: false })
            : historyOwner ? (async (): Promise<V3GetSessionMessagesResponse> => {
                const reading = preferLatest ? null : await historyOwner.readReadingState(sessionId);
                const window = await historyOwner.readWindow(sessionId, { anchorSeq: reading?.anchorSeq });
                if (window) return { messages: window.messages, hasMore: window.hasMoreOlder, localWindow: window,
                    revalidateTail: !reading || reading.followLatest === true || window.isAtLatest };
                return this.fetchLatestMessagePageRaw(sessionId);
            })() : this.fetchLatestMessagePageRaw(sessionId);
        const operation: SessionRouteOperation = {
            sessionId,
            owner,
            cancelled: false,
            messageLease,
            messageLoad: this.sessionMessageLoadGate.begin(messageLease),
            latestPage: latestPagePromise,
            foregroundTarget: 0,
            committedPageSeq: null,
            committedPageOperation: null,
        };
        this.activeOpenSession = operation;
        // A missing target can be resolved before its concurrently-started
        // message request finishes. Attach a rejection observer immediately so
        // that discarded 404/network results never become unhandled promises.
        void latestPagePromise.catch(() => undefined);
        const snapshotPromise = this.hydrateSessionSnapshot(sessionId, operation);
        const targetTransfersSettled = Promise.allSettled([snapshotPromise, latestPagePromise]);
        const routeCredentials = this.credentials;

        const opening = (async (): SessionOpenPromise => {
            const found = await snapshotPromise;
            this.assertSessionRouteCurrent(operation);
            if (!found) return 'not-found';

            if (hasLoadedMessageCache) {
                if ((this.localHistory || preferLatest) && (preferLatest || storage.getState().sessionMessages[sessionId]?.isAtLatest !== false)) {
                    await this.loadHistoryBoundary(sessionId, 'latest', undefined, true, !preferLatest);
                } else if (!this.localHistory) {
                    await this.getMessagesSync(sessionId).invalidateAndAwait();
                    this.markLatestVerified(sessionId, operation.committedPageOperation);
                }
                this.assertSessionRouteCurrent(operation);
                markSessionCriticalPathAppStage('web.messages.latest_completed');
                markSessionCriticalPathAppStage('web.session.store_committed');
                return 'ready';
            }

            let latestPage = await latestPagePromise;
            this.assertSessionRouteCurrent(operation);
            if (latestPage.localWindow) {
                try {
                    const applied = await this.applyHistoryWindow(sessionId, latestPage.localWindow, operation.messageLoad, { clearLatestVerification: true });
                    this.assertSessionRouteCurrent(operation);
                    if (!applied) {
                        await this.messagesSync.get(sessionId)?.awaitQueue();
                        this.assertSessionRouteCurrent(operation);
                        if (!this.historyWindows.has(sessionId)) throw new SessionRouteCoordinationError();
                    }
                    markSessionCriticalPathAppStage('web.messages.latest_completed');
                    markSessionCriticalPathAppStage('web.session.store_committed');
                    if (latestPage.revalidateTail) setTimeout(() => {
                        // A superseding load may already have verified latest.
                        // Replaying that winner as local history would clear its
                        // verification before Deferred can paint it.
                        if (this.localHistory === historyOwner && this.sessionRouteOwnership.owns(owner)
                            && this.sessionMessageLoadGate.isCurrent(operation.messageLoad)
                            && storage.getState().sessionMessages[sessionId]?.latestVerifiedOwnerEpoch !== owner.ownerEpoch) {
                            void this.loadHistoryBoundary(sessionId, 'latest', undefined, true, !preferLatest);
                        }
                    }, 0);
                    return 'ready';
                } catch {
                    this.assertSessionRouteCurrent(operation);
                    await this.localHistory?.invalidateMessages(sessionId);
                    latestPage = await this.fetchLatestMessagePageRaw(sessionId);
                    this.assertSessionRouteCurrent(operation);
                }
            }
            const applied = await this.applyLatestMessagePage(sessionId, latestPage, operation.messageLoad);
            this.assertSessionRouteCurrent(operation);
            if (!applied || operation.foregroundTarget > 0) {
                // A foreground gap can supersede the route's decrypt on the same
                // lease. Await that winner, then require a page commit covering
                // both the raw latest page and the foreground target. A realtime
                // sequence alone is not evidence that such a page committed.
                await this.messagesSync.get(sessionId)?.awaitQueue();
                this.assertSessionRouteCurrent(operation);
                let pageTarget = Math.max(...latestPage.messages.map(message => message.seq), 0);
                const targetCommitted = () => operation.committedPageSeq !== null
                    && operation.committedPageSeq >= Math.max(pageTarget, operation.foregroundTarget)
                    && storage.getState().sessionMessages[sessionId]?.isLoaded;
                if (!targetCommitted()) {
                    // One recovery belongs to this route operation and lease.
                    // It must not consume SessionView's network retry budget or
                    // grant a cancelled route a fresh ownership epoch.
                    operation.messageLoad = this.sessionMessageLoadGate.begin(operation.messageLease);
                    // Coordination does not spend the UI retry budget, but its
                    // additional latest-page request is still an observed retry.
                    markSessionCriticalPathHydrationRetry();
                    operation.latestPage = this.fetchLatestMessagePageRaw(sessionId);
                    const recoveryPage = await operation.latestPage;
                    this.assertSessionRouteCurrent(operation);
                    pageTarget = Math.max(pageTarget, ...recoveryPage.messages.map(message => message.seq));
                    await this.applyLatestMessagePage(sessionId, recoveryPage, operation.messageLoad);
                    this.assertSessionRouteCurrent(operation);
                    await this.messagesSync.get(sessionId)?.awaitQueue();
                    this.assertSessionRouteCurrent(operation);
                    if (!targetCommitted()) throw new SessionRouteCoordinationError();
                }
            }
            markSessionCriticalPathAppStage('web.messages.latest_completed');
            this.assertSessionRouteCurrent(operation);
            this.markLatestVerified(sessionId, operation.committedPageOperation);
            markSessionCriticalPathAppStage('web.session.store_committed');
            return 'ready';
        })().catch((error: unknown) => {
            // A cancelled/deleted route stays terminal even if its pending
            // request or decrypt rejects instead of delivering a stale page.
            this.assertSessionRouteCurrent(operation);
            if (error instanceof SessionNotFoundError) {
                this.removeSessionLocally(sessionId);
                return 'not-found' as const;
            }
            throw error;
        });
        // A missing snapshot may resolve the UI immediately while the already
        // started latest-message request is still transferring. Ready routes
        // already await their message work as part of `opening`.
        void opening.then(async result => {
            if (result === 'ready') {
                operation.ready = true;
                this.sessionRouteOwnership.opened(owner);
                this.resumeOlderPage();
                void this.startHistoryPrefetch();
            }
            if (result === 'not-found') {
                await targetTransfersSettled;
                // The not-found screen remains mounted, so component cleanup
                // cannot end its opening phase. Keep the epoch for stale-cleanup
                // fencing, but terminalize it so later foreground/reconnect work
                // is no longer held behind a route that can never paint.
                if (this.credentials !== routeCredentials || this.activeOpenSession !== operation
                    || !this.sessionRouteOwnership.terminalize(owner)) return;
                this.releaseRoutePriority?.(); this.releaseRoutePriority = undefined;
                operation.cancelled = true;
                this.sessionMessageLoadGate.leave(operation.messageLease);
                this.messagesSync.get(owner.sessionId)?.stop();
                this.activeOpenSession = null;
            }
            this.releaseDeferredSessionWork(owner, routeCredentials, { terminal: result === 'not-found' });
        }, () => {
            // SessionView keeps ownership across a bounded transient retry and
            // explicitly leaves on terminal error/unmount. Releasing here would
            // create an owner-less lane during the retry delay.
        });
        this.sessionRouteOperations.set(opening, operation);
        return opening;
    }

    public abandonSessionRoute = (sessionId: string, opening: SessionOpenPromise): void => {
        const operation = this.sessionRouteOperations.get(opening);
        if (!operation || operation.sessionId !== sessionId) return;
        operation.cancelled = true;
        this.sessionMessageLoadGate.leave(operation.messageLease);
        if (this.activeOpenSession === operation) this.leaveSessionRoute(operation.owner);
    }

    private assertSessionRouteCurrent(operation: SessionRouteOperation): void {
        if (operation.cancelled || this.activeOpenSession !== operation || !this.sessionRouteOwnership.owns(operation.owner)
            || !this.sessionMessageLoadGate.isLeaseCurrent(operation.messageLease)) {
            throw new SessionRouteAbandonedError();
        }
    }

    private markLatestVerified(sessionId: string, operation: SessionMessageLoadOperation | null): void {
        const route = this.activeOpenSession;
        if (route?.sessionId !== sessionId || !this.sessionRouteOwnership.owns(route.owner)
            || !operation || !this.sessionMessageLoadGate.isCurrent(operation)
            || storage.getState().sessionMessages[sessionId]?.isAtLatest === false) return;
        storage.setState(state => state.sessionMessages[sessionId] ? ({ sessionMessages: {
            ...state.sessionMessages,
            [sessionId]: state.sessionMessages[sessionId].latestVerifiedOwnerEpoch === route.owner.ownerEpoch
                ? state.sessionMessages[sessionId]
                : { ...state.sessionMessages[sessionId], latestVerifiedOwnerEpoch: route.owner.ownerEpoch },
        } }) : state);
    }

    // Kept as a compatibility alias while call sites migrate to the more
    // precise ensureSessionHydrated() name.
    /** Single fresh read for a user-triggered conversation switch or send. */
    public refreshConversationSession = async (sessionId: string): Promise<boolean> => {
        if (!this.credentials) return false;
        const sessions = await this.writeSessionSnapshots(async () => {
            const raw = await fetchSessionSnapshot(this.credentials, sessionId);
            return raw ? [raw] : [];
        });
        return sessions.some(session => session.id === sessionId);
    };

    public awaitConversationHandoffDelivery = async (sessionId: string, sourceId: string): Promise<void> => {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
            // Existing outbox acknowledgements wake this waiter. A single timeout
            // preserves the receipt for Retry; it never starts a status-query loop.
            await Promise.race([
                this.getSendSync(sessionId).awaitQueue(),
                new Promise<never>((_resolve, reject) => { timeout = setTimeout(() => reject(new Error(t('session.agentSwitchPending'))), 20_000); }),
            ]);
            if (!await this.hasConversationHandoffDelivery(sessionId, sourceId)) throw new Error(t('session.agentSwitchPending'));
        } finally { if (timeout !== undefined) clearTimeout(timeout); }
    };

    public hasConversationHandoffDelivery = (sessionId: string, sourceId: string): Promise<boolean> => {
        const owner = this.encryption;
        return this.hasDeliveredContinuation(sessionId, sourceId, () => this.encryption === owner && accountRuntimeCurrent(), false);
    };

    public refreshSession = this.ensureSessionHydrated;

    public getCredentials() {
        return this.credentials;
    }

    public getSessionLastMessageSeq(sessionId: string): number | null {
        return this.sessionMessageFrontiers.get(sessionId)?.latestSeq ?? null;
    }

    private getSessionProjectedMessageSeq(sessionId: string, includeQueued = false): number | null {
        let seq = storage.getState().sessionMessages[sessionId]?.latestAppliedSeq
            ?? null;
        if (includeQueued && seq !== null) {
            for (const message of this.sessionMessageQueue.get(sessionId) ?? []) {
                const queuedSeq = this.queuedMessageSeqs.get(message);
                if (queuedSeq === seq + 1) seq = queuedSeq;
            }
        }
        return seq;
    }

    private advanceLatestMessageSeq(sessionId: string, seq: number): void {
        const current = this.sessionMessageFrontiers.get(sessionId);
        this.sessionMessageFrontiers.set(sessionId, {
            olderBeforeSeq: null,
            hasMoreOlder: false,
            ...current,
            latestSeq: Math.max(current?.latestSeq ?? 0, seq),
        });
    }

    private recordFetchedMessageRange(sessionId: string, messages: ApiMessage[]): MessageRange | null {
        if (messages.length === 0) return null;
        const cached = this.sessionCachedMessageSeqs.get(sessionId) ?? new Set<number>();
        let minSeq = Infinity;
        let maxSeq = 0;
        for (const message of messages) {
            cached.add(message.seq);
            minSeq = Math.min(minSeq, message.seq);
            maxSeq = Math.max(maxSeq, message.seq);
        }
        this.sessionCachedMessageSeqs.set(sessionId, cached);
        return { minSeq, maxSeq };
    }

    public hasPendingOutboxMessagesForSession(sessionId: string): boolean {
        return this.pendingOutbox.get(sessionId)?.some(message => !message.deferred && !message.blocked) ?? false;
    }

    public hasPendingOutboxLocalId(sessionId: string, localId: string): boolean {
        return this.pendingOutbox.get(sessionId)?.some(message => message.localId === localId && !message.blocked) ?? false;
    }

    // Artifact methods
    public fetchArtifactsList = async (): Promise<void> => {
        log.log('📦 fetchArtifactsList: Starting artifact sync');
        if (!this.credentials) {
            log.log('📦 fetchArtifactsList: No credentials, skipping');
            return;
        }

        try {
            log.log('📦 fetchArtifactsList: Fetching artifacts from server');
            const artifacts = await fetchArtifacts(this.credentials);
            log.log(`📦 fetchArtifactsList: Received ${artifacts.length} artifacts from server`);
            const decryptedArtifacts: DecryptedArtifact[] = [];

            for (const artifact of artifacts) {
                try {
                    // Decrypt the data encryption key
                    const decryptedKey = await this.encryption.decryptEncryptionKey(artifact.dataEncryptionKey);
                    if (!decryptedKey) {
                        console.error(`Failed to decrypt key for artifact ${artifact.id}`);
                        continue;
                    }

                    // Store the decrypted key in memory
                    this.artifactDataKeys.set(artifact.id, decryptedKey);

                    // Create artifact encryption instance
                    const artifactEncryption = new ArtifactEncryption(decryptedKey);

                    // Decrypt header
                    const header = await artifactEncryption.decryptHeader(artifact.header);
                    
                    decryptedArtifacts.push({
                        id: artifact.id,
                        title: header?.title || null,
                        sessions: header?.sessions,  // Include sessions from header
                        draft: header?.draft,        // Include draft flag from header
                        body: undefined, // Body not loaded in list
                        headerVersion: artifact.headerVersion,
                        bodyVersion: artifact.bodyVersion,
                        seq: artifact.seq,
                        createdAt: artifact.createdAt,
                        updatedAt: artifact.updatedAt,
                        isDecrypted: !!header,
                    });
                } catch (err) {
                    console.error(`Failed to decrypt artifact ${artifact.id}:`, err);
                    // Add with decryption failed flag
                    decryptedArtifacts.push({
                        id: artifact.id,
                        title: null,
                        body: undefined,
                        headerVersion: artifact.headerVersion,
                        seq: artifact.seq,
                        createdAt: artifact.createdAt,
                        updatedAt: artifact.updatedAt,
                        isDecrypted: false,
                    });
                }
            }

            log.log(`📦 fetchArtifactsList: Successfully decrypted ${decryptedArtifacts.length} artifacts`);
            storage.getState().applyArtifacts(decryptedArtifacts);
            log.log('📦 fetchArtifactsList: Artifacts applied to storage');
        } catch (error) {
            log.log(`📦 fetchArtifactsList: Error fetching artifacts: ${error}`);
            console.error('Failed to fetch artifacts:', error);
            throw error;
        }
    }

    public async fetchArtifactWithBody(artifactId: string): Promise<DecryptedArtifact | null> {
        if (!this.credentials) return null;

        try {
            const artifact = await fetchArtifact(this.credentials, artifactId);

            // Decrypt the data encryption key
            const decryptedKey = await this.encryption.decryptEncryptionKey(artifact.dataEncryptionKey);
            if (!decryptedKey) {
                console.error(`Failed to decrypt key for artifact ${artifactId}`);
                return null;
            }

            // Store the decrypted key in memory
            this.artifactDataKeys.set(artifact.id, decryptedKey);

            // Create artifact encryption instance
            const artifactEncryption = new ArtifactEncryption(decryptedKey);

            // Decrypt header and body
            const header = await artifactEncryption.decryptHeader(artifact.header);
            const body = artifact.body ? await artifactEncryption.decryptBody(artifact.body) : null;

            return {
                id: artifact.id,
                title: header?.title || null,
                sessions: header?.sessions,  // Include sessions from header
                draft: header?.draft,        // Include draft flag from header
                body: body?.body || null,
                headerVersion: artifact.headerVersion,
                bodyVersion: artifact.bodyVersion,
                seq: artifact.seq,
                createdAt: artifact.createdAt,
                updatedAt: artifact.updatedAt,
                isDecrypted: !!header,
            };
        } catch (error) {
            console.error(`Failed to fetch artifact ${artifactId}:`, error);
            return null;
        }
    }

    public async createArtifact(
        title: string | null, 
        body: string | null,
        sessions?: string[],
        draft?: boolean
    ): Promise<string> {
        if (!this.credentials) {
            throw new Error('Not authenticated');
        }

        try {
            // Generate unique artifact ID
            const artifactId = this.encryption.generateId();

            // Generate data encryption key
            const dataEncryptionKey = ArtifactEncryption.generateDataEncryptionKey();
            
            // Store the decrypted key in memory
            this.artifactDataKeys.set(artifactId, dataEncryptionKey);
            
            // Encrypt the data encryption key with user's key
            const encryptedKey = await this.encryption.encryptEncryptionKey(dataEncryptionKey);
            
            // Create artifact encryption instance
            const artifactEncryption = new ArtifactEncryption(dataEncryptionKey);
            
            // Encrypt header and body
            const encryptedHeader = await artifactEncryption.encryptHeader({ title, sessions, draft });
            const encryptedBody = await artifactEncryption.encryptBody({ body });
            
            // Create the request
            const request: ArtifactCreateRequest = {
                id: artifactId,
                header: encryptedHeader,
                body: encryptedBody,
                dataEncryptionKey: encodeBase64(encryptedKey, 'base64'),
            };
            
            // Send to server
            const artifact = await createArtifact(this.credentials, request);
            
            // Add to local storage
            const decryptedArtifact: DecryptedArtifact = {
                id: artifact.id,
                title,
                sessions,
                draft,
                body,
                headerVersion: artifact.headerVersion,
                bodyVersion: artifact.bodyVersion,
                seq: artifact.seq,
                createdAt: artifact.createdAt,
                updatedAt: artifact.updatedAt,
                isDecrypted: true,
            };
            
            storage.getState().addArtifact(decryptedArtifact);
            
            return artifactId;
        } catch (error) {
            console.error('Failed to create artifact:', error);
            throw error;
        }
    }

    public async updateArtifact(
        artifactId: string, 
        title: string | null, 
        body: string | null,
        sessions?: string[],
        draft?: boolean
    ): Promise<void> {
        if (!this.credentials) {
            throw new Error('Not authenticated');
        }

        try {
            // Get current artifact to get versions and encryption key
            const currentArtifact = storage.getState().artifacts[artifactId];
            if (!currentArtifact) {
                throw new Error('Artifact not found');
            }

            // Get the data encryption key from memory or fetch it
            let dataEncryptionKey = this.artifactDataKeys.get(artifactId);
            
            // Fetch full artifact if we don't have version info or encryption key
            let headerVersion = currentArtifact.headerVersion;
            let bodyVersion = currentArtifact.bodyVersion;
            
            if (headerVersion === undefined || bodyVersion === undefined || !dataEncryptionKey) {
                const fullArtifact = await fetchArtifact(this.credentials, artifactId);
                headerVersion = fullArtifact.headerVersion;
                bodyVersion = fullArtifact.bodyVersion;
                
                // Decrypt and store the data encryption key if we don't have it
                if (!dataEncryptionKey) {
                    const decryptedKey = await this.encryption.decryptEncryptionKey(fullArtifact.dataEncryptionKey);
                    if (!decryptedKey) {
                        throw new Error('Failed to decrypt encryption key');
                    }
                    this.artifactDataKeys.set(artifactId, decryptedKey);
                    dataEncryptionKey = decryptedKey;
                }
            }

            // Create artifact encryption instance
            const artifactEncryption = new ArtifactEncryption(dataEncryptionKey);

            // Prepare update request
            const updateRequest: ArtifactUpdateRequest = {};
            
            // Check if header needs updating (title, sessions, or draft changed)
            if (title !== currentArtifact.title || 
                JSON.stringify(sessions) !== JSON.stringify(currentArtifact.sessions) ||
                draft !== currentArtifact.draft) {
                const encryptedHeader = await artifactEncryption.encryptHeader({ 
                    title, 
                    sessions, 
                    draft 
                });
                updateRequest.header = encryptedHeader;
                updateRequest.expectedHeaderVersion = headerVersion;
            }

            // Only update body if it changed
            if (body !== currentArtifact.body) {
                const encryptedBody = await artifactEncryption.encryptBody({ body });
                updateRequest.body = encryptedBody;
                updateRequest.expectedBodyVersion = bodyVersion;
            }

            // Skip if no changes
            if (Object.keys(updateRequest).length === 0) {
                return;
            }

            // Send update to server
            const response = await updateArtifact(this.credentials, artifactId, updateRequest);
            
            if (!response.success) {
                // Handle version mismatch
                if (response.error === 'version-mismatch') {
                    throw new Error('Artifact was modified by another client. Please refresh and try again.');
                }
                throw new Error('Failed to update artifact');
            }

            // Update local storage
            const updatedArtifact: DecryptedArtifact = {
                ...currentArtifact,
                title,
                sessions,
                draft,
                body,
                headerVersion: response.headerVersion !== undefined ? response.headerVersion : headerVersion,
                bodyVersion: response.bodyVersion !== undefined ? response.bodyVersion : bodyVersion,
                updatedAt: Date.now(),
            };
            
            storage.getState().updateArtifact(updatedArtifact);
        } catch (error) {
            console.error('Failed to update artifact:', error);
            throw error;
        }
    }

    private fetchMachines = async () => {
        if (!this.credentials) return;
        storage.getState().setMachinesStatus('loading');
        try {
            await this.fetchMachineList();
        } catch (error) {
            storage.getState().setMachinesStatus('error');
            throw error;
        }
    }

    private fetchMachineList = async () => {
        if (!this.credentials) return;

        console.log('📊 Sync: Fetching machines...');
        const API_ENDPOINT = getServerUrl();
        const response = await fetch(`${API_ENDPOINT}/v1/machines`, {
            headers: {
                'Authorization': `Bearer ${this.credentials.token}`,
                'Content-Type': 'application/json',
                'X-Happy-Client': getHappyClientId(),
            }
        });

        if (!response.ok) {
            console.error(`Failed to fetch machines: ${response.status}`);
            storage.getState().setMachinesStatus('error');
            return;
        }

        const data = await response.json();
        console.log(`📊 Sync: Fetched ${Array.isArray(data) ? data.length : 0} machines from server`);
        const machines = data as Array<{
            id: string;
            metadata: string;
            metadataVersion: number;
            daemonState?: string | null;
            daemonStateVersion?: number;
            dataEncryptionKey?: string | null; // Add support for per-machine encryption keys
            seq: number;
            active: boolean;
            activeAt: number;  // Changed from lastActiveAt
            createdAt: number;
            updatedAt: number;
        }>;

        // First, collect and decrypt encryption keys for all machines.
        //
        // Resilience: a single machine whose data key cannot be decrypted
        // (legacy/foreign key format, contentKeyPair mismatch, malformed
        // base64) must NOT abort the whole sync. Previously a throw here
        // rejected fetchMachines entirely — backoff() only console.warn's and
        // retries forever, so applyMachines was never reached and EVERY
        // machine silently vanished from the store (empty /new, no
        // console.error). On failure we fall back to a null key: the machine
        // still gets a (legacy) encryptor and stays visible/selectable, just
        // with undecryptable metadata.
        const machineKeysMap = new Map<string, Uint8Array | null>();
        for (const machine of machines) {
            if (machine.dataEncryptionKey) {
                let decryptedKey: Uint8Array | null = null;
                try {
                    decryptedKey = await this.encryption.decryptEncryptionKey(machine.dataEncryptionKey);
                } catch (error) {
                    console.error(`Failed to decrypt data encryption key for machine ${machine.id}:`, error);
                }
                if (decryptedKey) {
                    machineKeysMap.set(machine.id, decryptedKey);
                    this.machineDataKeys.set(machine.id, decryptedKey);
                } else {
                    console.error(`Failed to decrypt data encryption key for machine ${machine.id} - keeping machine with undecryptable metadata`);
                    machineKeysMap.set(machine.id, null);
                }
            } else {
                machineKeysMap.set(machine.id, null);
            }
        }

        // Initialize machine encryptions. Guard so an init failure cannot
        // reject the whole sync and wipe the machine list.
        try {
            await this.encryption.initializeMachines(machineKeysMap);
        } catch (error) {
            console.error('Failed to initialize machine encryptions:', error);
        }

        // Process all machines first, then update state once. Every machine is
        // pushed exactly once — decryption failures degrade to null metadata
        // instead of dropping the machine, so a machine never disappears from
        // the picker just because its metadata could not be read.
        const decryptedMachines: Machine[] = [];

        for (const machine of machines) {
            try {
                const machineEncryption = this.encryption.getMachineEncryption(machine.id);

                // Use machine-specific encryption (which handles fallback internally)
                const metadata = machineEncryption && machine.metadata
                    ? await machineEncryption.decryptMetadata(machine.metadataVersion, machine.metadata)
                    : null;

                const daemonState = machineEncryption && machine.daemonState
                    ? await machineEncryption.decryptDaemonState(machine.daemonStateVersion || 0, machine.daemonState)
                    : null;

                decryptedMachines.push({
                    id: machine.id,
                    seq: machine.seq,
                    createdAt: machine.createdAt,
                    updatedAt: machine.updatedAt,
                    active: machine.active,
                    activeAt: machine.activeAt,
                    metadata,
                    metadataVersion: machine.metadataVersion,
                    daemonState,
                    daemonStateVersion: machine.daemonStateVersion || 0
                });
            } catch (error) {
                console.error(`Failed to decrypt machine ${machine.id}:`, error);
                // Still add the machine with null metadata so it stays visible.
                decryptedMachines.push({
                    id: machine.id,
                    seq: machine.seq,
                    createdAt: machine.createdAt,
                    updatedAt: machine.updatedAt,
                    active: machine.active,
                    activeAt: machine.activeAt,
                    metadata: null,
                    metadataVersion: machine.metadataVersion,
                    daemonState: null,
                    daemonStateVersion: 0
                });
            }
        }

        // Replace entire machine state with fetched machines — but never wipe
        // a populated store with an empty result. An empty list here almost
        // always means a transient fetch/decrypt problem, not "user has no
        // machines"; destroying good state would blank /new until restart.
        const existingMachineCount = Object.keys(storage.getState().machines).length;
        if (decryptedMachines.length === 0 && existingMachineCount > 0) {
            log.log(`🖥️ fetchMachines: empty result, keeping ${existingMachineCount} existing machine(s)`);
            storage.getState().setMachinesStatus('ready');
            return;
        }
        storage.getState().applyMachines(decryptedMachines, true);
        log.log(`🖥️ fetchMachines completed - processed ${decryptedMachines.length} machines`);
    }

    private fetchFeed = async () => {
        if (!this.credentials) return;

        try {
            log.log('📰 Fetching feed...');
            const state = storage.getState();
            const existingItems = state.feedItems;
            const head = state.feedHead;
            
            // Load feed items - if we have a head, load newer items
            let allItems: FeedItem[] = [];
            let hasMore = true;
            let cursor = head ? { after: head } : undefined;
            let loadedCount = 0;
            const maxItems = 500;
            
            // Keep loading until we reach known items or hit max limit
            while (hasMore && loadedCount < maxItems) {
                const response = await fetchFeed(this.credentials, {
                    limit: 100,
                    ...cursor
                });
                
                // Check if we reached known items
                const foundKnown = response.items.some(item => 
                    existingItems.some(existing => existing.id === item.id)
                );
                
                allItems.push(...response.items);
                loadedCount += response.items.length;
                hasMore = response.hasMore && !foundKnown;
                
                // Update cursor for next page
                if (response.items.length > 0) {
                    const lastItem = response.items[response.items.length - 1];
                    cursor = { after: lastItem.cursor };
                }
            }
            
            // If this is initial load (no head), also load older items
            if (!head && allItems.length < 100) {
                const response = await fetchFeed(this.credentials, {
                    limit: 100
                });
                allItems.push(...response.items);
            }
            
            const compatibleItems = allItems.filter(item => item.body.kind === 'text');

            // Apply only compatible items to storage
            storage.getState().applyFeedItems(compatibleItems);
            log.log(`📰 fetchFeed completed - loaded ${compatibleItems.length} compatible items (${allItems.length - compatibleItems.length} filtered)`);
        } catch (error) {
            console.error('Failed to fetch feed:', error);
        }
    }

    private syncSettings = async () => {
        if (!this.credentials) return;

        const API_ENDPOINT = getServerUrl();
        const maxRetries = 3;
        let retryCount = 0;

        // Apply pending settings
        if (Object.keys(this.pendingSettings).length > 0) {

            while (retryCount < maxRetries) {
                // Snapshot what we're about to send so we can detect concurrent changes
                const sentPending = { ...this.pendingSettings };
                let version = storage.getState().settingsVersion;
                let settings = applySettings(storage.getState().settings, this.pendingSettings);
                const response = await fetch(`${API_ENDPOINT}/v1/account/settings`, {
                    method: 'POST',
                    body: JSON.stringify({
                        settings: await this.encryption.encryptRaw(settingsToSyncPayload(settings)),
                        expectedVersion: version ?? 0
                    }),
                    headers: {
                        'Authorization': `Bearer ${this.credentials.token}`,
                        'Content-Type': 'application/json',
                        'X-Happy-Client': getHappyClientId(),
                    }
                });
                const data = await response.json() as {
                    success: false,
                    error: string,
                    currentVersion: number,
                    currentSettings: string | null
                } | {
                    success: true
                };
                if (data.success) {
                    // Only clear keys we actually sent — preserve any settings
                    // added by applySettings() calls during the POST roundtrip
                    const newPending: Partial<Settings> = {};
                    for (const key of Object.keys(this.pendingSettings) as (keyof Settings)[]) {
                        if (!(key in sentPending) || this.pendingSettings[key] !== sentPending[key]) {
                            (newPending as any)[key] = this.pendingSettings[key];
                        }
                    }
                    this.pendingSettings = newPending;
                    if (newPending.sidebarOrganization) {
                        this.pendingSidebarOrganizationBase = sentPending.sidebarOrganization ?? settings.sidebarOrganization;
                    } else {
                        this.pendingSidebarOrganizationBase = null;
                    }
                    savePendingSidebarOrganizationBase(this.pendingSidebarOrganizationBase);
                    if (newPending.sessionPinnedOrder) {
                        this.pendingSessionPinnedOrderBase = sentPending.sessionPinnedOrder ?? settings.sessionPinnedOrder;
                    } else {
                        this.pendingSessionPinnedOrderBase = null;
                    }
                    savePendingSessionPinnedState(newPending.sessionPinnedOrder && this.pendingSessionPinnedOrderBase
                        ? {
                            value: newPending.sessionPinnedOrder,
                            base: this.pendingSessionPinnedOrderBase,
                            clearRaw: true,
                        }
                        : null);
                    savePendingSettings(this.pendingSettings);
                    if (sentPending.sessionPinnedOrder) {
                        clearLegacySessionPinnedOrder();
                    }
                    break;
                }
                if (data.error === 'version-mismatch') {
                    // Parse server settings
                    const rawServerSettings = data.currentSettings
                        ? await this.encryption.decryptRaw(data.currentSettings)
                        : null;
                    const serverSettings = rawServerSettings
                        ? settingsParse(rawServerSettings)
                        : { ...settingsDefaults };

                    // Update local storage with merged result at server's version
                    this.applyServerSettings(serverSettings, data.currentVersion, rawServerSettings);
                    const mergedSettings = storage.getState().settings;

                    // Sync tracking state with merged settings
                    if (tracking) {
                        mergedSettings.analyticsOptOut ? tracking.optOut() : tracking.optIn();
                    }

                    // Log and retry
                    console.log('settings version-mismatch, retrying', {
                        serverVersion: data.currentVersion,
                        retry: retryCount + 1,
                        pendingKeys: Object.keys(this.pendingSettings)
                    });
                    retryCount++;
                    continue;
                } else {
                    throw new Error(`Failed to sync settings: ${data.error}`);
                }
            }
        }

        // If exhausted retries, throw to trigger outer backoff delay
        if (retryCount >= maxRetries) {
            throw new Error(`Settings sync failed after ${maxRetries} retries due to version conflicts`);
        }

        // Run request
        const response = await fetch(`${API_ENDPOINT}/v1/account/settings`, {
            headers: {
                'Authorization': `Bearer ${this.credentials.token}`,
                'Content-Type': 'application/json',
                'X-Happy-Client': getHappyClientId(),
            }
        });
        if (!response.ok) {
            throw new Error(`Failed to fetch settings: ${response.status}`);
        }
        const data = await response.json() as {
            settings: string | null,
            settingsVersion: number
        };

        // Parse response
        let rawServerSettings: unknown = null;
        let parsedSettings: Settings;
        if (data.settings) {
            rawServerSettings = await this.encryption.decryptRaw(data.settings);
            parsedSettings = rawServerSettings
                ? settingsParse(rawServerSettings)
                : { ...settingsDefaults };
        } else {
            parsedSettings = { ...settingsDefaults };
        }

        // Log
        console.log('settings', JSON.stringify({
            settings: parsedSettings,
            version: data.settingsVersion
        }));

        // Apply settings to storage, re-layering any pending local changes on top
        this.applyServerSettings(parsedSettings, data.settingsVersion, rawServerSettings);

        // Sync PostHog opt-out state with settings
        if (tracking) {
            if (parsedSettings.analyticsOptOut) {
                tracking.optOut();
            } else {
                tracking.optIn();
            }
        }
    }

    private fetchProfile = async () => {
        if (!this.credentials) return;

        const API_ENDPOINT = getServerUrl();
        const response = await fetch(`${API_ENDPOINT}/v1/account/profile`, {
            headers: {
                'Authorization': `Bearer ${this.credentials.token}`,
                'Content-Type': 'application/json',
                'X-Happy-Client': getHappyClientId(),
            }
        });

        if (!response.ok) {
            throw new Error(`Failed to fetch profile: ${response.status}`);
        }

        const data = await response.json();
        const parsedProfile = profileParse(data);

        // Log profile data for debugging
        console.log('profile', JSON.stringify({
            id: parsedProfile.id,
            timestamp: parsedProfile.timestamp,
            firstName: parsedProfile.firstName,
            lastName: parsedProfile.lastName,
            hasAvatar: !!parsedProfile.avatar,
            hasGitHub: !!parsedProfile.github
        }));

        // Apply profile to storage
        storage.getState().applyProfile(parsedProfile);
    }

    private fetchNativeUpdate = async () => {
        try {
            await refreshNativeUpdateStatus();
        } catch (error) {
            console.log('[fetchNativeUpdate] Error:', error);
        }
    }

    private syncPurchases = async () => {
        try {
            // Initialize RevenueCat if not already done
            if (!this.revenueCatInitialized) {
                // Get the appropriate API key based on platform
                let apiKey: string | undefined;

                if (Platform.OS === 'ios') {
                    apiKey = config.revenueCatAppleKey;
                } else if (Platform.OS === 'android') {
                    apiKey = config.revenueCatGoogleKey;
                } else if (Platform.OS === 'web') {
                    apiKey = config.revenueCatStripeKey;
                }

                if (!apiKey) {
                    console.log(`RevenueCat: No API key found for platform ${Platform.OS}`);
                    return;
                }

                // Configure RevenueCat
                if (__DEV__) {
                    RevenueCat.setLogLevel(LogLevel.DEBUG);
                }

                // Initialize with the public ID as user ID
                RevenueCat.configure({
                    apiKey,
                    appUserID: this.serverID, // In server this is a CUID, which we can assume is globaly unique even between servers
                    useAmazon: false,
                });

                this.revenueCatInitialized = true;
                console.log('RevenueCat initialized successfully');
            }

            // Sync purchases
            await RevenueCat.syncPurchases();

            // Fetch customer info
            const customerInfo = await RevenueCat.getCustomerInfo();

            // Apply to storage (storage handles the transformation)
            storage.getState().applyPurchases(customerInfo);

        } catch (error) {
            console.error('Failed to sync purchases:', error);
            // Don't throw - purchases are optional
        }
    }

    /** Commit sequence, turn state and both ordering clocks together. The
     * caller persists the returned clocks with the page when it has one. */
    private observeSessionActivity = (
        sessionId: string,
        conversationAt: number | null,
        userAt: number | null,
        event?: Pick<Session, 'updatedAt' | 'seq'> & Partial<Pick<Session, 'thinking' | 'thinkingAt'>>,
    ): SessionMessageTimes => {
        const session = storage.getState().sessions[sessionId];
        if (!session) return {};
        const times: SessionMessageTimes = {};
        if (conversationAt !== null) {
            times.lastMessageAt = Math.max(session.lastMessageAt ?? 0, conversationAt);
        } else if (!event && typeof session.lastMessageAt === 'number') {
            // A page of only service messages may follow a newer live row.
            times.lastMessageAt = session.lastMessageAt;
        }
        if (userAt !== null && Number.isFinite(userAt) && userAt > 0) {
            times.lastUserMessageAt = Math.max(session.lastUserMessageAt ?? 0, session.metadata?.lastUserMessageAt ?? 0, userAt);
        }
        if (event || (times.lastMessageAt !== undefined && times.lastMessageAt !== session.lastMessageAt)
            || (times.lastUserMessageAt !== undefined && times.lastUserMessageAt !== session.lastUserMessageAt)) {
            this.applySessions([{ ...session, ...event, ...times }]);
        }
        // applySessions persists changed sessions. A duplicate marker can
        // still retry a previously failed metadata write without a list commit.
        if (times.lastUserMessageAt !== undefined && storage.getState().sessions[sessionId] === session) {
            this.persistSessionUserTime(sessionId);
        }
        return times;
    };

    private persistSessionUserTime = (sessionId: string): void => {
        const encryptionOwner = this.encryption;
        const session = storage.getState().sessions[sessionId];
        const encryption = encryptionOwner.getSessionEncryption(sessionId);
        if (!session?.metadata || !encryption || !(session.lastUserMessageAt! > (session.metadata.lastUserMessageAt ?? 0))) return;
        const pending = this.userActivityWrites.get(sessionId);
        if (pending?.encryption === encryptionOwner) { pending.revision++; return; }
        const owner = this.captureHistoryOwner(sessionId);
        const assertCurrent = () => {
            if (!owner.isCurrent() || !accountRuntimeCurrent()
                || encryptionOwner.getSessionEncryption(sessionId) !== encryption
                || !storage.getState().sessions[sessionId]) throw new SessionWriteCancelled();
        };
        const task = { encryption: encryptionOwner, promise: Promise.resolve(), revision: 1 };
        task.promise = (async () => {
            // Drain only event-requested work; a network/CAS failure stops the
            // drain until another user event or connection signal requests it.
            let handled = 0;
            while (handled < task.revision) {
                const revision = task.revision;
                assertCurrent();
                const current = storage.getState().sessions[sessionId];
                const at = current.lastUserMessageAt ?? 0;
                if (!current.metadata || at <= (current.metadata.lastUserMessageAt ?? 0)) return;
                const result = await updateEncryptedSessionMetadata(sessionId, current.metadata, current.metadataVersion,
                    encryption, metadata => at <= (metadata.lastUserMessageAt ?? 0) ? metadata : { ...metadata, lastUserMessageAt: at }, 3, assertCurrent);
                assertCurrent();
                const live = storage.getState().sessions[sessionId];
                if (result.version >= live.metadataVersion) {
                    this.applySessions([{ ...live, metadata: result.metadata, metadataVersion: result.version }]);
                }
                handled = revision;
            }
        })().catch(error => {
            if (!(error instanceof SessionWriteCancelled)) console.warn('User activity metadata sync deferred until reconnect');
        }).finally(() => {
            if (this.userActivityWrites.get(sessionId) === task) this.userActivityWrites.delete(sessionId);
        });
        this.userActivityWrites.set(sessionId, task);
    };

    /** A failed persistence gate proves these exact deferred IDs never reached the network. */
    public discardDeferredStagedOutbox = (receipt: LocalMessageQueueReceipt): void => {
        if (!accountRuntimeCurrent()) return;
        if (!this.acceptedLocalMessageReceipts.get(receipt.sessionId)?.has(receipt)) return;
        const pending = this.pendingOutbox.get(receipt.sessionId);
        if (!pending) return;
        const ids = new Set(receipt.localIds);
        const removed = pending.filter(message => ids.has(message.localId) && message.deferred);
        pending.splice(0, pending.length, ...pending.filter(message => !removed.includes(message)));
        if (!pending.length) this.pendingOutbox.delete(receipt.sessionId);
        const delivery = this.continuationDeliveries.get(receipt.sessionId);
        if (delivery && !delivery.confirmed && removed.some(message => message.localId === delivery.localId)) this.continuationDeliveries.delete(receipt.sessionId);
        const generation = this.sessionMessageCacheGenerations.get(receipt.sessionId);
        for (const message of removed) {
            generation?.pendingLocalMessages?.delete(message.localId);
            generation?.acceptedLocalMessages?.delete(message.localId);
            generation?.localMessageIds?.delete(message.localId);
        }
    };

    /** A durable daemon ACK transfers sending ownership, retaining the local
     * projection. Ordinary reconnect/watchdog code must never POST these bytes. */
    public transferDeferredConversationOutbox = async (sessionId: string, transportEnvelope: string): Promise<void> => {
        const owner = this.encryption;
        const encryption = owner.getSessionEncryption(sessionId);
        if (!encryption || !accountRuntimeCurrent()) throw new Error('local-message-session-unavailable');
        const decoded = StagedOutboxTransportSchema.parse(await encryption.decryptRaw(transportEnvelope));
        if (decoded.sessionId !== sessionId || this.encryption !== owner || owner.getSessionEncryption(sessionId) !== encryption
            || !accountRuntimeCurrent()) throw new Error('local-message-session-unavailable');
        const pending = this.pendingOutbox.get(sessionId);
        if (!pending) return;
        const owned = new Map(decoded.messages.map(message => [message.localId, message]));
        for (const message of pending) {
            const original = owned.get(message.localId);
            if (original && (!message.deferred || message.content !== original.content
                || JSON.stringify(message.conversationGuard) !== JSON.stringify(original.conversationGuard))) throw new Error('local-message-transport-identity-changed');
        }
        pending.splice(0, pending.length, ...pending.filter(message => !owned.has(message.localId)));
        if (!pending.length) this.pendingOutbox.delete(sessionId);
    };

    /** Only after an exact daemon cancellation proof and a released source
     * reservation. This candidate never became an active business destination. */
    public discardCancelledConversationOutbox = async (sessionId: string, transportEnvelope: string): Promise<void> => {
        const owner = this.encryption;
        const encryption = owner.getSessionEncryption(sessionId);
        if (!encryption || !accountRuntimeCurrent()) throw new Error('local-message-session-unavailable');
        const decoded = StagedOutboxTransportSchema.parse(await encryption.decryptRaw(transportEnvelope));
        if (decoded.sessionId !== sessionId || this.encryption !== owner || owner.getSessionEncryption(sessionId) !== encryption
            || !accountRuntimeCurrent()) throw new Error('local-message-session-unavailable');
        const ids = new Set(decoded.messages.map(message => message.localId));
        const delivery = this.continuationDeliveries.get(sessionId);
        if (delivery?.confirmed || [...ids].some(id => this.observedLocalMessageIds.get(sessionId)?.has(id))
            || this.historyWindows.get(sessionId)?.messages.some(message => !!message.localId && ids.has(message.localId))) throw new Error('Conversation input already has delivery evidence');
        await this.transferDeferredConversationOutbox(sessionId, transportEnvelope);
        if (this.encryption !== owner || !accountRuntimeCurrent()) throw new Error('local-message-session-unavailable');
        const generation = this.sessionMessageCacheGenerations.get(sessionId);
        for (const id of ids) {
            generation?.pendingLocalMessages?.delete(id); generation?.acceptedLocalMessages?.delete(id); generation?.localMessageIds?.delete(id);
        }
        // Private candidates cannot have another accepted local business turn
        // before the root pointer commits. Revoke their receipt re-projection.
        this.acceptedLocalMessageReceipts.delete(sessionId);
        if (delivery && !delivery.confirmed && delivery.localId && ids.has(delivery.localId)) this.continuationDeliveries.delete(sessionId);
        const queued = this.sessionMessageQueue.get(sessionId);
        if (queued) this.sessionMessageQueue.set(sessionId, queued.filter(message => !ids.has(message.localId ?? message.id)));
        storage.setState(state => {
            const cache = state.sessionMessages[sessionId];
            if (!cache) return state;
            const removed = new Set([...cache.reducerState.messages.values()].filter(message => message.realID && ids.has(message.realID)).map(message => message.id));
            if (!removed.size) return state;
            const retainedMap = (map: Map<string, string>) => new Map([...map].filter(([key, value]) => !ids.has(key) && !removed.has(value)));
            const reducerState = { ...cache.reducerState,
                messages: new Map([...cache.reducerState.messages].filter(([id]) => !removed.has(id))),
                localIds: retainedMap(cache.reducerState.localIds), messageIds: retainedMap(cache.reducerState.messageIds),
                toolIdToMessageId: retainedMap(cache.reducerState.toolIdToMessageId) };
            return { sessionMessages: { ...state.sessionMessages, [sessionId]: { ...cache, reducerState,
                messages: cache.messages.filter(message => !removed.has(message.id)),
                messagesMap: Object.fromEntries(Object.entries(cache.messagesMap).filter(([id]) => !removed.has(id))) } } };
        });
    };

    // Revisit an uncertain send only when history changes. Optimistic bubbles
    // have no server sequence and are never used as delivery evidence.
    private stagedHistoryChecks = new WeakMap<HistoryWindow, WeakSet<object>>();
    public confirmStagedFromHistory = (staged: { sessionId: string; transportEnvelope?: string }): Promise<boolean> | undefined => {
        const { sessionId, transportEnvelope } = staged;
        const window = this.historyWindows.get(sessionId);
        if (!transportEnvelope || !window?.messages.length || !accountRuntimeCurrent()) return;
        const owner = this.encryption;
        const encryption = owner.getSessionEncryption(sessionId);
        if (!encryption) return;
        const checked = this.stagedHistoryChecks.get(window) ?? new WeakSet<object>();
        if (checked.has(staged)) return;
        checked.add(staged);
        this.stagedHistoryChecks.set(window, checked);
        return encryption.decryptRaw(transportEnvelope).then(raw => {
            const decoded = StagedOutboxTransportSchema.safeParse(raw);
            if (!decoded.success || decoded.data.sessionId !== sessionId || owner !== this.encryption
                || owner.getSessionEncryption(sessionId) !== encryption || !accountRuntimeCurrent()) return false;
            const { messages } = decoded.data;
            const matches = (candidate: HistoryWindow) => messages.every(original => candidate.messages.some(row =>
                row.id && Number.isSafeInteger(row.seq) && row.seq > 0 && row.localId === original.localId
                && row.content.t === 'encrypted' && row.content.c === original.content));
            const latest = this.historyWindows.get(sessionId);
            if (!latest || !(matches(window) || (latest !== window && matches(latest)))) return false;
            const pending = this.pendingOutbox.get(sessionId);
            if (pending) {
                const retained = pending.filter(item => !item.blocked || !messages.some(original =>
                    original.localId === item.localId && original.content === item.content));
                pending.splice(0, pending.length, ...retained);
                if (!pending.length) this.pendingOutbox.delete(sessionId);
            }
            const delivery = this.continuationDeliveries.get(sessionId);
            if (delivery?.owner === owner && messages.some(original => original.localId === delivery.localId)) delivery.confirmed = true;
            return true;
        });
    };

    /** Explicit take/remove can retire proven blocked bytes, never an uncertain in-flight request. */
    public discardBlockedStagedOutbox = async (sessionId: string, transportEnvelope: string): Promise<void> => {
        const owner = this.encryption;
        const encryption = owner.getSessionEncryption(sessionId);
        if (!encryption || !accountRuntimeCurrent()) return;
        const decoded = StagedOutboxTransportSchema.safeParse(await encryption.decryptRaw(transportEnvelope));
        if (!decoded.success || decoded.data.sessionId !== sessionId || this.encryption !== owner || !accountRuntimeCurrent()) return;
        const pending = this.pendingOutbox.get(sessionId);
        if (!pending) return;
        const removable = pending.filter(message => (message.deferred || message.blocked === 'conversation-write-fence-stale' || message.blocked === 'conversation-write-fence-required') && decoded.data.messages.some(original =>
            original.localId === message.localId && original.content === message.content && JSON.stringify(original.conversationGuard) === JSON.stringify(message.conversationGuard)));
        pending.splice(0, pending.length, ...pending.filter(message => !removable.includes(message)));
        if (!pending.length) this.pendingOutbox.delete(sessionId);
        const delivery = this.continuationDeliveries.get(sessionId);
        if (delivery && !delivery.confirmed && removable.some(message => message.localId === delivery.localId)) this.continuationDeliveries.delete(sessionId);
        const generation = this.sessionMessageCacheGenerations.get(sessionId);
        for (const message of removable) generation?.pendingLocalMessages?.delete(message.localId);
    };

    /** Called only after the account-scoped staging queue has durably retained this sealed proof. */
    public deliverStagedOutbox = async (sessionId: string, transportEnvelope: string): Promise<void> => {
        const encryptionOwner = this.encryption;
        const encryption = encryptionOwner.getSessionEncryption(sessionId);
        if (!encryption || !accountRuntimeCurrent()) throw new Error('local-message-session-unavailable');
        const decoded = StagedOutboxTransportSchema.parse(await encryption.decryptRaw(transportEnvelope));
        if (decoded.sessionId !== sessionId || this.encryption !== encryptionOwner
            || encryptionOwner.getSessionEncryption(sessionId) !== encryption || !accountRuntimeCurrent()
            || !storage.getState().sessions[sessionId]) throw new Error('local-message-session-unavailable');
        const pending = this.pendingOutbox.get(sessionId) ?? [];
        for (const message of decoded.messages) {
            const existing = pending.find(item => item.localId === message.localId);
            if (existing) {
                if (existing.content !== message.content || JSON.stringify(existing.conversationGuard) !== JSON.stringify(message.conversationGuard)) {
                    throw new Error('local-message-transport-identity-changed');
                }
                if (existing.blocked) throw Object.assign(new Error(existing.blocked), { deliveryUncertain: true });
                existing.deferred = false;
            } else pending.push({ ...message });
        }
        this.pendingOutbox.set(sessionId, pending);
        try {
            await this.flushOutbox(sessionId);
            if (this.pendingOutbox.get(sessionId)?.some(message => decoded.messages.some(original => original.localId === message.localId))) {
                throw new Error('local-message-delivery-unconfirmed');
            }
        } catch (error) {
            if (this.encryption === encryptionOwner && this.pendingOutbox.get(sessionId) === pending) {
                for (const message of pending) if (decoded.messages.some(original => original.localId === message.localId) && !message.blocked) {
                    message.blocked = 'local-message-delivery-unconfirmed';
                }
                if (!this.hasPendingOutboxMessages()) { this.clearBackgroundSendWatchdog(); await this.cancelBackgroundSendTimeoutNotification(); this.backgroundSendStartedAt = null; }
            }
            if (error && typeof error === 'object' && !('deliveryUncertain' in error)) Object.assign(error, { deliveryUncertain: true });
            throw error;
        }
    };

    /** A card can only acknowledge its own committed row. Only a definitive
     * zero-write version conflict permits one revalidated retry of the same bytes. */
    private async postOptionReply(sessionId: string, localId: string, content: string, guard: ConversationWriteGuard,
        refreshGuard: () => Promise<ConversationWriteGuard>): Promise<void> {
        const post = async (conversationGuard: ConversationWriteGuard) => {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 30_000);
            try {
                const response = await apiSocket.request(`/v3/sessions/${sessionId}/messages`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
                    body: JSON.stringify({ messages: [{ localId, content, conversationGuard }] }),
                });
                const data = await response.json() as V3PostSessionMessagesResponse & { error?: string };
                if (response.status === 409 && data?.error === 'conversation-write-fence-stale'
                    && Array.isArray(data.messages) && data.messages.length === 0) return false;
                const ack = Array.isArray(data?.messages) && data.messages.length === 1 ? data.messages[0] : null;
                if (!response.ok || !ack || ack.localId !== localId || typeof ack.id !== 'string' || !ack.id
                    || !Number.isSafeInteger(ack.seq) || ack.seq <= 0 || !Number.isFinite(ack.createdAt)
                    || !Number.isFinite(ack.updatedAt)) throw new Error('Invalid option acknowledgement');
                return true;
            } catch {
                throw Object.assign(new Error('local-message-delivery-unconfirmed'), { deliveryUncertain: true });
            } finally {
                clearTimeout(timeout);
            }
        };
        if (await post(guard)) return;
        const refreshed = await refreshGuard();
        if (!await post(refreshed)) throw new Error('conversation-write-fence-stale');
    }

    private stagedDestination(sessionId: string, rootId: string, startup: boolean): string | undefined {
        const { sessions, settings } = storage.getState();
        if (getMessageConversationRootId(sessions, sessionId) !== rootId) return;
        const identity = [];
        for (const id of new Set([rootId, sessionId])) {
            const target = sessions[id];
            const m = target?.metadata;
            if (!m || m.sideChat?.preparing || isRetiredSession(target) || isAgyConfigPending(id) || m.conversationSwitch || m.conversationDeletePlan
                || m.lifecycleState === 'archived' || m.lifecycleState === 'archiveRequested') return;
            identity.push([id, this.sessionDeletionMutationGenerations.get(id), startup ? null : target.seq, target.active,
                m.machineId, m.hostPid, m.path, m.flavor, m.codexThreadId, m.claudeSessionId, startup ? null : m.antigravitySessionId,
                m.codexAccountProfileId, m.codexAccountCredentialVersion, m.lifecycleState,
                m.conversationRootSessionId, m.conversationActiveSessionId, m.sideChat, m.parentSessionId,
                m.portableContextBoundary, m.portableContext, m.continuationOfSessionId, m.continuationContext,
                m.acpPermissionMode, m.antigravityScheduledPermission, target.agentState?.turnStatus?.turnId,
                // The worker publishes its catalog before its first ready event.
                // The draft's explicit choices are already sealed in the ciphertext.
                startup ? [target.permissionMode, target.modelMode, target.effortLevel, target.fastMode]
                    : [m.currentModelCode, m.currentOperatingModeCode, m.currentThoughtLevelCode, resolveMessageModeMeta(target, settings)],
                m.sandbox, m.dangerouslySkipPermissions, m.forkPermissionMode]);
        }
        return JSON.stringify(identity);
    }

    private async startupFrontier(sessionId: string, staged: StagedDestination): Promise<number | null> {
        const seq = storage.getState().sessions[sessionId]?.seq;
        if (!staged.startup || seq === 0) return seq;
        // An ACP startup may append exactly one non-terminal ready row. Do
        // not treat a new user turn, a terminal event or local echo as ready.
        if (seq !== 1) return null;
        const page = await this.fetchLatestMessagePageRaw(sessionId);
        if (page.hasMore || page.messages.length !== 1 || page.messages[0].seq !== 1) return null;
        const row = await staged.key.decryptMessage(page.messages[0]);
        if (!row) return null;
        const event = normalizeRawMessage(row.id, row.localId, row.createdAt, row.content);
        return event?.role === 'event' && event.content.type === 'ready' && event.content.terminal !== true ? 1 : null;
    }

    private async retryStagedPost<T>(sessionId: string, staged: StagedDestination, original: ConversationWriteGuard,
        ownsBatch: () => boolean, post: (guard: ConversationWriteGuard) => Promise<T>): Promise<T | undefined> {
        const root = original.rootSessionId;
        const current = () => ownsBatch() && accountRuntimeCurrent()
            && this.encryption.getSessionEncryption(sessionId) === staged.key
            && this.stagedDestination(sessionId, root, staged.startup) === staged.identity;
        if (!current()) return;
        const refreshed = await Promise.all([...new Set([root, sessionId])].map(id => this.refreshConversationSession(id)));
        if (!refreshed.every(Boolean) || !current()) return;
        const frontier = await this.startupFrontier(sessionId, staged);
        const sessions = storage.getState().sessions;
        if (frontier === null || !current() || sessions[sessionId].seq !== frontier) return;
        assertConversationSendAllowed(sessionId);
        const guard = ConversationWriteGuardSchema.parse({ rootSessionId: root,
            rootMetadataVersion: sessions[root].metadataVersion, targetMetadataVersion: sessions[sessionId].metadataVersion });
        if (guard.rootMetadataVersion < original.rootMetadataVersion || guard.targetMetadataVersion < original.targetMetadataVersion) return;
        if (guard.rootMetadataVersion > original.rootMetadataVersion || guard.targetMetadataVersion > original.targetMetadataVersion) return post(guard);
    }

    private flushOutbox = async (sessionId: string) => {
        // Retain pending bytes, but never deliver them to a retired runtime.
        if (isRetiredSession(storage.getState().sessions[sessionId] ?? {})) return;
        const pending = this.pendingOutbox.get(sessionId);
        if (!pending || pending.length === 0) {
            if (!this.hasPendingOutboxMessages()) {
                this.clearBackgroundSendWatchdog();
                await this.cancelBackgroundSendTimeoutNotification();
                this.backgroundSendStartedAt = null;
            }
            return;
        }

        const batch = pending.filter(message => !message.deferred && !message.blocked);
        if (!batch.length) return;
        const owner = this.captureHistoryOwner(sessionId);
        const historyOwner = owner.history;
        const cacheGeneration = this.sessionMessageCacheGenerations.get(sessionId) ?? {};
        this.sessionMessageCacheGenerations.set(sessionId, cacheGeneration);
        const controller = new AbortController();
        this.sendAbortControllers.set(sessionId, controller);
        let fenceFailure: string | undefined;
        let existingAcknowledgementCount = 0;
        try {
            const post = (guard?: ConversationWriteGuard) => apiSocket.request(`/v3/sessions/${sessionId}/messages`, {
                method: 'POST',
                body: JSON.stringify({
                    messages: batch.map((message) => ({
                        localId: message.localId,
                        content: message.content,
                        ...(message.conversationGuard ? { conversationGuard: guard ?? message.conversationGuard } : {})
                    }))
                }),
                headers: {
                    'Content-Type': 'application/json'
                },
                signal: controller.signal
            });
            const staged = this.stagedDestinations.get(batch[0]);
            this.stagedDestinations.delete(batch[0]);
            let response = await post();
            if (!owner.isCurrent()) return;
            let data: V3PostSessionMessagesResponse;
            const readFailure = async () => await response.json().catch(() => null) as (V3PostSessionMessagesResponse & { error?: string }) | null;
            let failure = response.ok ? null : await readFailure();
            const original = batch[0].conversationGuard;
            // A stale fence with zero receipts is a definitive rejection. Keep the
            // sealed envelope untouched so cancellation and uncertain ACK recovery
            // still match the exact original submission after this single retry.
            if (original && staged && staged.batch.length === batch.length && batch.every((item, i) => item === staged.batch[i])
                && response.status === 409 && failure?.error === 'conversation-write-fence-stale'
                && Array.isArray(failure.messages) && failure.messages.length === 0) {
                const ownsBatch = () => !controller.signal.aborted && owner.isCurrent()
                    && this.pendingOutbox.get(sessionId) === pending && batch.every(item => pending.includes(item) && !item.blocked);
                const retried = await this.retryStagedPost(sessionId, staged, original, ownsBatch, post);
                if (retried) {
                    response = retried;
                    failure = response.ok ? null : await readFailure();
                }
            }
            if (!response.ok) {
                if ([409, 428].includes(response.status) && failure && Array.isArray(failure.messages) && ['conversation-write-fence-stale', 'conversation-write-fence-required'].includes(failure.error ?? '')) {
                    fenceFailure = failure.error;
                    data = { messages: failure.messages };
                } else throw new Error(`Failed to send messages for ${sessionId}: ${response.status}`);
            } else data = await response.json() as V3PostSessionMessagesResponse;
            if (!owner.isCurrent() || this.pendingOutbox.get(sessionId) !== pending) return;
            const requestedIds = new Set(batch.map(message => message.localId));
            if (!Array.isArray(data.messages)) throw new Error('local-message-delivery-unconfirmed');
            data.messages = data.messages.filter(message => typeof message?.id === 'string' && typeof message.localId === 'string'
                && requestedIds.has(message.localId) && Number.isSafeInteger(message.seq) && message.seq > 0
                && Number.isFinite(message.createdAt) && Number.isFinite(message.updatedAt));
            const acknowledgedIds = new Set(data.messages.map(message => message.localId));
            existingAcknowledgementCount = acknowledgedIds.size;
            if (!fenceFailure && batch.some(message => !acknowledgedIds.has(message.localId))) throw new Error('local-message-delivery-unconfirmed');
            // A deletion can remove this queue while the server acknowledgement
            // is in flight. It must not recreate message runtime afterwards.
            if (!owner.isCurrent() || this.pendingOutbox.get(sessionId) !== pending) return;
            if (historyOwner && Array.isArray(data.messages)) {
                const contents = new Map(batch.map(message => [message.localId, message.content]));
                await historyOwner.appendMessages(sessionId, data.messages.flatMap(message => {
                    const content = message.localId ? contents.get(message.localId) : undefined;
                    return content ? [{ ...message, content: { t: 'encrypted' as const, c: content } }] : [];
                }));
                if (!owner.isCurrent() || this.pendingOutbox.get(sessionId) !== pending) return;
            }
            if (Array.isArray(data.messages)) {
                const submitted = new Map(batch.map(message => [message.localId, message.userSentAt]));
                let conversationAt = 0;
                let userAt = 0;
                for (const message of data.messages) {
                    conversationAt = Math.max(conversationAt, message.createdAt);
                    if (message.localId) userAt = Math.max(userAt, submitted.get(message.localId) ?? 0);
                }
                const times = this.observeSessionActivity(sessionId, conversationAt || null, userAt || null);
                if (this.sessionWarmCacheAccountKey) {
                    const contents = new Map(batch.map(message => [message.localId, message.content]));
                    appendSessionWarmMessages(this.sessionWarmCacheAccountKey, sessionId, data.messages.flatMap(message => {
                        const content = message.localId ? contents.get(message.localId) : undefined;
                        return content ? [{ ...message, content: { t: 'encrypted' as const, c: content } }] : [];
                    }), times);
                }
            }
            const delivery = this.continuationDeliveries.get(sessionId);
            if (delivery?.owner === this.encryption && delivery.localId && acknowledgedIds.has(delivery.localId)) {
                delivery.confirmed = true;
            }
            const retained = pending.filter(message => !batch.includes(message) || !acknowledgedIds.has(message.localId));
            if (fenceFailure) for (const message of retained) if (batch.includes(message)) message.blocked = fenceFailure;
            pending.splice(0, pending.length, ...retained);
            // Metadata conveniences must follow actual transport ACKs. Updating
            // a title while the POST was held invalidated its own fixed guard.
            if (delivery?.owner === this.encryption && delivery.confirmed && pending.length === 0) {
                this.clearDeliveredContinuationContext(sessionId, delivery.source, delivery.context);
            }
            const acknowledgedTitle = batch.find(message => message.fallbackTitle && acknowledgedIds.has(message.localId))?.fallbackTitle;
            const current = storage.getState().sessions[sessionId];
            const encryption = this.encryption.getSessionEncryption(sessionId);
            if (acknowledgedTitle && current?.metadata && !current.metadata.summary?.text.trim() && encryption && !this.sessionFallbackTitleInFlight.has(sessionId)) {
                this.sessionFallbackTitleInFlight.add(sessionId);
                void ensureSessionFallbackTitle({ sessionId, metadata: current.metadata, metadataVersion: current.metadataVersion,
                    sessionEncryption: encryption, title: acknowledgedTitle }).catch(() => {}).finally(() => this.sessionFallbackTitleInFlight.delete(sessionId));
            }
            // The outbox survives eviction, but an old acknowledgement does not
            // own the released or subsequently remounted message cache.
            if (this.sessionMessageCacheGenerations.get(sessionId) === cacheGeneration
                && Array.isArray(data.messages) && data.messages.length > 0) {
                let frontier = this.sessionMessageFrontiers.get(sessionId);
                // An acknowledgement observes only its own sequences. Concurrent
                // messages between acknowledgements still need backward loading.
                for (const message of [...data.messages].sort((a, b) => a.seq - b.seq)) {
                    frontier = applyLatestRange(frontier, { minSeq: message.seq, maxSeq: message.seq }, true);
                }
                this.sessionMessageFrontiers.set(sessionId, frontier!);
                storage.getState().applyOlderMessagesPagination(sessionId, {
                    hasMore: frontier!.hasMoreOlder,
                    beforeSeq: Platform.OS === 'web' ? undefined : frontier!.olderBeforeSeq,
                });
            }
        } catch (error) {
            this.maybeStartBackgroundSendWatchdog();
            throw error;
        } finally {
            this.sendAbortControllers.delete(sessionId);
        }

        if (pending.length === 0) {
            this.pendingOutbox.delete(sessionId);
        }
        if (fenceFailure) {
            if (!this.hasPendingOutboxMessages()) { this.clearBackgroundSendWatchdog(); await this.cancelBackgroundSendTimeoutNotification(); this.backgroundSendStartedAt = null; }
            throw Object.assign(new Error(fenceFailure), { deliveryUncertain: existingAcknowledgementCount > 0 });
        }
        if (!this.hasPendingOutboxMessages()) {
            this.clearBackgroundSendWatchdog();
            await this.cancelBackgroundSendTimeoutNotification();
            this.backgroundSendStartedAt = null;
        } else if (this.appState !== 'active') {
            this.maybeStartBackgroundSendWatchdog();
        }
    }

    private fetchMessages = async (
        sessionId: string,
        operation: SessionMessageLoadOperation,
    ) => {
        const owner = this.captureHistoryOwner(sessionId, operation);
        log.log(`💬 fetchMessages starting for session ${sessionId} - acquiring lock`);
        const lock = this.getSessionMessageLock(sessionId);
        await lock.inLock(async () => {
            if (!owner.isCurrent()) return;
            if (owner.history && !this.historyWindows.has(sessionId)) {
                const history = owner.history;
                const reading = await history.readReadingState(sessionId);
                const window = await history.readWindow(sessionId, { anchorSeq: reading?.anchorSeq });
                if (!owner.isCurrent()) return;
                if (window) {
                    try { if (await this.applyHistoryWindow(sessionId, window, operation, { clearLatestVerification: true })) return; }
                    catch { await history.invalidateMessages(sessionId); }
                }
                if (!owner.isCurrent()) return;
            }
            if (Platform.OS === 'web' && this.historyWindows.get(sessionId)?.isAtLatest === false) return;
            if (this.localHistory && this.historyWindows.has(sessionId)) {
                const window = this.historyWindows.get(sessionId)!;
                const change = await this.localHistory.readChange(sessionId);
                if (!owner.isCurrent()) return;
                if (change?.deleted) { this.removeSessionLocally(sessionId); return; }
                const target = Math.max(
                    change?.lastMessageSeq ?? 0,
                    this.pendingHistoryTargets.get(sessionId) ?? 0,
                    storage.getState().sessions[sessionId]?.seq ?? 0,
                );
                const projectedSeq = this.getSessionProjectedMessageSeq(sessionId) ?? 0;
                if (!window.isAtLatest || (change && target <= projectedSeq)) return;
                // Unknown target is reconciled through metadata, never by probing old bodies.
                if (this.changesSupported !== false && !change && target <= projectedSeq) return;
            }
            const encryption = this.encryption.getSessionEncryption(sessionId);
            if (!encryption) {
                log.log(`💬 fetchMessages: Session encryption not ready for ${sessionId}, will retry`);
                throw new Error(`Session encryption not ready for ${sessionId}`);
            }

            const knownLastSeq = this.getSessionProjectedMessageSeq(sessionId);
            const isInitialLoad = knownLastSeq === null;
            if (isInitialLoad) {
                // Initial load. Pull only the most recent page so the user can
                // start chatting immediately. Background prefetch archives older
                // ciphertext separately; loadOlderMessages projects it on scroll.
                //
                // Previously this method walked forward from seq=0 until every
                // page had been fetched and decrypted, which blocked the chat
                // from displaying anything for sessions with thousands of
                // messages. The user's reported pain point was "opening a long
                // session feels frozen" — this is the fix.
                try {
                    await this.fetchInitialLatestPage(sessionId, encryption, operation);
                } catch (error) {
                    if (!owner.isCurrent()) return;
                    if (!(error instanceof SessionNotFoundError)) throw error;
                    this.removeSessionLocally(sessionId);
                    return;
                }
            } else {
                // Forward incremental sync. Used after reconnect, invalidate,
                // or any subsequent visit. Only pulls messages newer than what
                // we already have, so it's bounded and fast in normal use.
                await this.fetchForwardSince(sessionId, encryption, knownLastSeq, operation);
            }

            if (!this.sessionMessageLoadGate.isCurrent(operation)) return;
            storage.getState().applyMessagesLoaded(sessionId);
            log.log(`💬 fetchMessages completed for session ${sessionId}`);
        });
    }

    /** Read one bounded tail without opening a route, changing a reading anchor or marking messages read. */
    public readStewardTail = async (id: string): Promise<DecryptedMessage[]> => {
        const owner = this.captureHistoryOwner(id);
        const encryption = this.encryption.getSessionEncryption(id);
        if (!encryption) return [];
        const page = await this.fetchLatestMessagePageRaw(id);
        const rows = await encryption.createDetached().decryptMessages(page.messages);
        if (!owner.isCurrent() || this.encryption.getSessionEncryption(id) !== encryption
            || !rows.every((row): row is DecryptedMessage => !!row?.content && row.seq !== null)) return [];
        return rows.sort((a, b) => a.seq! - b.seq!);
    };

    private fetchLatestMessagePageRaw = async (
        sessionId: string,
    ): Promise<V3GetSessionMessagesResponse> => {
        const owner = this.captureHistoryOwner(sessionId);
        const nativeCacheGeneration = sessionHistoryPageCache.generation;
        const response = await fetchMessagePageWithDeadline(
            `/v3/sessions/${sessionId}/messages?before_seq=${SEQ_BACKWARD_INITIAL_SENTINEL}&limit=${INITIAL_LATEST_MESSAGE_LIMIT}`,
        );
        if (!owner.isCurrent()) throw new SessionWriteCancelled();
        if (response.status === 404) throw new SessionNotFoundError();
        if (!response.ok) {
            throw new SessionRequestError('http', response.status);
        }
        const data = response.data!;
        if (!owner.isCurrent()) throw new SessionWriteCancelled();
        const page = {
            messages: Array.isArray(data.messages) ? data.messages : [],
            hasMore: !!data.hasMore,
            nativeCacheGeneration,
        };
        return page;
    }

    private applyLatestMessagePage = async (
        sessionId: string,
        data: V3GetSessionMessagesResponse,
        operation: SessionMessageLoadOperation,
        source: 'network' | 'warm-cache' = 'network',
    ): Promise<boolean> => {
        const owner = this.captureHistoryOwner(sessionId, operation);
        const warmAccount = this.sessionWarmCacheAccountKey;
        const pageCacheGeneration = data.nativeCacheGeneration ?? sessionHistoryPageCache.generation;
        if (!this.sessionMessageLoadGate.isCurrent(operation)) return false;
        const encryption = this.encryption.getSessionEncryption(sessionId);
        if (!encryption) {
            throw new Error(`Session encryption not ready for ${sessionId}`);
        }

        const messages = data.messages;
        let maxSeq = 0;
        for (const message of messages) {
            if (message.seq > maxSeq) maxSeq = message.seq;
        }
        // An active/event winner may already have loaded a newer page while
        // this route's HTTP response was pending. Keep that cache's anchors.
        const isStalePage = () => storage.getState().sessionMessages[sessionId]?.isLoaded
            && (this.getSessionProjectedMessageSeq(sessionId) ?? -1) > maxSeq;
        if (isStalePage()) return true;
        const decryptedMessages = messages.length > 0
            ? await encryption.createDetached().decryptMessages(messages)
            : [];
        if (!owner.isCurrent()) return false;
        if (this.encryption.getSessionEncryption(sessionId) !== encryption) return false;
        if (isStalePage()) return true;
        const fullyDecrypted = decryptedMessages.length === messages.length
            && decryptedMessages.every((decrypted) => !!decrypted && decrypted.content !== null);
        if (!fullyDecrypted) {
            throw new Error(`Failed to decrypt complete latest message page for ${sessionId}`);
        }

        let conversationAt = 0;
        let userAt = 0;
        const normalizedMessages: NormalizedMessage[] = [];
        const normalizedWireIds = new Map<NormalizedMessage, string>();
        for (const decrypted of decryptedMessages) {
            if (!decrypted) continue;
            const normalized = normalizeRawMessage(
                decrypted.id,
                decrypted.localId,
                decrypted.createdAt,
                decrypted.content,
            );
            conversationAt = Math.max(conversationAt, getConversationMessageTime(decrypted, normalized) ?? 0);
            userAt = Math.max(userAt, getUserMessageTime(decrypted, normalized) ?? 0);
            if (normalized) {
                normalizedMessages.push(normalized);
                normalizedWireIds.set(normalized, decrypted.id);
            }
        }
        const times = this.observeSessionActivity(sessionId, conversationAt || null, userAt || null);
        this.retireObservedLocalMessages(sessionId, normalizedMessages);
        if (source === 'network') {
            this.observeDeliveredContinuationMessages(sessionId, decryptedMessages);
        }
        // Warm snapshots may contain disconnected realtime islands. Display
        // them immediately, but only a network page certifies latest progress.
        this.applyMessages(sessionId, normalizedMessages, source === 'network' ? maxSeq : undefined);

        const frontier = applyLatestRange(this.sessionMessageFrontiers.get(sessionId),
            this.recordFetchedMessageRange(sessionId, messages), data.hasMore);
        this.sessionMessageFrontiers.set(sessionId, frontier);
        if (source === 'network' && (owner.history || Platform.OS === 'web')) {
            // Establish raw-row ownership before persistence yields. Realtime
            // events admitted during the initial archive replay can then extend
            // this window and be retained by the final bounded projection.
            const provisional = memoryHistoryPage(undefined, data, 'latest', historyNavigationWindowLimit());
            this.historyWindows.set(sessionId, provisional);
            this.historyWireProvenance.set(sessionId, new Map(normalizedMessages.map(message => [
                message.id, normalizedWireIds.get(message)!,
            ])));
        }
        storage.getState().applyMessagesLoaded(sessionId);
        storage.getState().applyOlderMessagesPagination(sessionId, {
            hasMore: frontier.hasMoreOlder,
            beforeSeq: Platform.OS === 'web' ? undefined : frontier.olderBeforeSeq,
        });
        if (source === 'network') this.recordRoutePageCommit(operation, maxSeq);
        if (Platform.OS !== 'web' && source === 'warm-cache') {
            const lease = this.sessionMessageLoadGate.currentLease(sessionId);
            if (lease && lease.leaseEpoch === operation.leaseEpoch) this.warmPreviewLeases.add(lease);
        }
        // Reading a startup page must not rewrite the entire encrypted cache
        // or reorder its three most recently viewed conversations.
        if (warmAccount && source === 'warm-cache') {
            saveSessionWarmMessageTimes(warmAccount, sessionId, times);
        }
        if (warmAccount && source === 'network') {
            saveSessionWarmLatestPage(warmAccount, sessionId, data, times);
            // Startup warm pages can combine non-adjacent realtime records;
            // only a server page certifies the interval between its messages.
            if (Platform.OS !== 'web') {
                sessionHistoryPageCache.save(warmAccount, sessionId, SEQ_BACKWARD_INITIAL_SENTINEL, data, pageCacheGeneration);
            }
        }
        if (source === 'network' && (owner.history || Platform.OS === 'web')) {
            const committed = await owner.history?.commitPage(sessionId, { ...data, direction: 'older', boundary: SEQ_BACKWARD_INITIAL_SENTINEL });
            if (!owner.isCurrent()) return false;
            const fallback = memoryHistoryPage(undefined, data, 'latest', Platform.OS === 'web' ? WEB_HISTORY_MAX_MESSAGES : 300);
            const disk = committed ? await owner.history?.readWindow(sessionId) : null;
            if (!owner.isCurrent()) return false;
            const window = disk && fallback.messages.every(message => disk.messages.some(row => row.id === message.id)) ? disk : fallback;
            await this.applyHistoryWindow(sessionId, window, operation, { retainCurrentRows: true });
        }
        return true;
    }

    private recordRoutePageCommit(operation: SessionMessageLoadOperation, seq: number): void {
        const route = this.activeOpenSession;
        if (route?.sessionId === operation.sessionId
            && route.messageLease.leaseEpoch === operation.leaseEpoch
            && this.sessionMessageLoadGate.isCurrent(operation)) {
            route.committedPageSeq = Math.max(route.committedPageSeq ?? 0, seq);
            route.committedPageOperation = operation;
        }
    }

    private fetchInitialLatestPage = async (
        sessionId: string,
        _encryption: ReturnType<Encryption['getSessionEncryption']> & {},
        operation: SessionMessageLoadOperation,
    ) => {
        const route = this.activeOpenSession;
        const data = await (route?.sessionId === sessionId && route.messageLease.leaseEpoch === operation.leaseEpoch
            ? route.latestPage
            : this.fetchLatestMessagePageRaw(sessionId));
        await this.applyLatestMessagePage(sessionId, data, operation);
    }

    private fetchForwardSince = async (
        sessionId: string,
        encryption: ReturnType<Encryption['getSessionEncryption']> & {},
        fromSeq: number,
        operation: SessionMessageLoadOperation,
    ) => {
        const owner = this.captureHistoryOwner(sessionId, operation);
        const followLatest = this.historyWindows.get(sessionId)?.isAtLatest === true;
        let memoryWindow = this.historyWindows.get(sessionId);
        let persisted = true;
        let afterSeq = fromSeq;
        let didInvalidateGit = false;
        while (true) {
            if (!owner.isCurrent()) return;
            const response = await fetchMessagePageWithDeadline(`/v3/sessions/${sessionId}/messages?after_seq=${afterSeq}&limit=100`);
            if (!owner.isCurrent()) return;
            if (response.status === 404) {
                this.removeSessionLocally(sessionId);
                return;
            }
            if (!response.ok) {
                throw new Error(`Failed to forward-sync ${sessionId}: ${response.status}`);
            }
            const data = response.data!;
            if (!owner.isCurrent()) return;
            const messages = Array.isArray(data.messages) ? data.messages : [];

            if (owner.history) persisted = await owner.history.commitPage(sessionId, { messages, hasMore: data.hasMore, direction: 'newer', boundary: afterSeq }) && persisted;
            if (!owner.isCurrent()) return;

            const applied = await this.applyFetchedMessages(sessionId, encryption, messages, operation, true);
            if (!applied.current) return;
            if (!didInvalidateGit
                && applied.hasMutableToolResult
                && this.isVisibleSession(sessionId)) {
                gitStatusSync.invalidate(sessionId);
                didInvalidateGit = true;
            }
            if (followLatest) {
                const memoryLimit = Platform.OS === 'web'
                    ? (memoryWindow?.messages.length ?? 0) + messages.length
                    : 300;
                memoryWindow = memoryHistoryPage(memoryWindow, { messages, hasMore: data.hasMore }, 'newer', memoryLimit);
                if (Platform.OS === 'web' && this.needsWebCompaction(sessionId, memoryWindow)) {
                    const reading = await this.readSessionReadingState(sessionId);
                    if (!owner.isCurrent()) return;
                    await this.applyHistoryWindow(sessionId, memoryWindow, operation, {
                        compact: true, anchorSeq: reading?.followLatest === false ? reading.anchorSeq : undefined,
                    });
                    memoryWindow = this.historyWindows.get(sessionId);
                    if ((memoryWindow?.newestSeq ?? 0) < (messages.at(-1)?.seq ?? 0)) return;
                }
            }

            let maxSeq = afterSeq;
            for (const message of messages) {
                if (message.seq > maxSeq) maxSeq = message.seq;
            }
            if (!this.sessionMessageLoadGate.isCurrent(operation)) return;
            this.recordRoutePageCommit(operation, maxSeq);
            this.advanceLatestMessageSeq(sessionId, maxSeq);

            if (!data.hasMore) break;
            if (maxSeq === afterSeq) {
                log.log(`💬 fetchForwardSince: pagination stalled for ${sessionId}, stopping to avoid infinite loop`);
                break;
            }
            afterSeq = maxSeq;
        }
        if ((owner.history || Platform.OS === 'web') && owner.isCurrent() && followLatest && memoryWindow) {
            const diskLimit = Platform.OS === 'web' ? memoryWindow.messages.length : 300;
            const disk = persisted ? await owner.history?.readWindow(sessionId, { limit: diskLimit }) : null;
            const window = disk && memoryWindow.messages.every(message => disk.messages.some(row => row.id === message.id)) ? disk : memoryWindow;
            if (owner.isCurrent()) await this.applyHistoryWindow(sessionId, window, operation, { retainCurrentWebRows: true });
        }
    }

    private applyFetchedMessages = async (
        sessionId: string,
        encryption: ReturnType<Encryption['getSessionEncryption']> & {},
        messages: ApiMessage[],
        operation: SessionMessageLoadOperation,
        advancesLatestProjection = false,
    ): Promise<{ current: boolean; hasMutableToolResult: boolean }> => {
        const owner = this.captureHistoryOwner(sessionId, operation);
        const warmAccount = this.sessionWarmCacheAccountKey;
        if (!this.sessionMessageLoadGate.isCurrent(operation)) {
            return { current: false, hasMutableToolResult: false };
        }
        if (messages.length === 0) {
            if (this.sessionWarmCacheAccountKey) {
                touchSessionWarmLatestPage(this.sessionWarmCacheAccountKey, sessionId);
            }
            return { current: true, hasMutableToolResult: false };
        }
        const decryptedMessages = await encryption.createDetached().decryptMessages(messages);
        if (!owner.isCurrent()
            || this.encryption.getSessionEncryption(sessionId) !== encryption) {
            return { current: false, hasMutableToolResult: false };
        }
        const fullyDecrypted = decryptedMessages.length === messages.length
            && decryptedMessages.every((decrypted) => !!decrypted && decrypted.content !== null);
        if (!fullyDecrypted) {
            throw new Error(`Failed to decrypt complete message page for ${sessionId}`);
        }
        let conversationAt = 0;
        let userAt = 0;
        const normalizedMessages: NormalizedMessage[] = [];
        for (let i = 0; i < decryptedMessages.length; i++) {
            const decrypted = decryptedMessages[i];
            if (!decrypted) continue;
            const normalized = normalizeRawMessage(decrypted.id, decrypted.localId, decrypted.createdAt, decrypted.content);
            conversationAt = Math.max(conversationAt, getConversationMessageTime(decrypted, normalized) ?? 0);
            userAt = Math.max(userAt, getUserMessageTime(decrypted, normalized) ?? 0);
            if (normalized) {
                normalizedMessages.push(normalized);
            }
        }
        const times = this.observeSessionActivity(sessionId, conversationAt || null, userAt || null);
        this.retireObservedLocalMessages(sessionId, normalizedMessages);
        this.observeDeliveredContinuationMessages(sessionId, decryptedMessages);
        // Older pages may belong to a disconnected island below an ACK. Only
        // forward catch-up from the applied cursor certifies latest progress.
        this.applyMessages(sessionId, normalizedMessages,
            advancesLatestProjection ? Math.max(...messages.map(message => message.seq)) : undefined);
        this.recordFetchedMessageRange(sessionId, messages);
        if (warmAccount) {
            appendSessionWarmMessages(warmAccount, sessionId, messages, times);
        }
        return {
            current: true,
            hasMutableToolResult: this.containsMutableToolResult(sessionId, normalizedMessages),
        };
    }

    // Ordinary native chats have no continuation hook. Their older page can
    // fail while the cached route has no interactive owner, or reject after
    // reconnect. Keep the failed cursor with the cache, never a mounted view.
    private resumeOlderPage = () => {
        const route = this.sessionRouteOwnership.current();
        if (Platform.OS === 'web' || !route || route.phase !== 'interactive') return;
        const id = route.sessionId;
        const cache = this.sessionMessageCacheGenerations.get(id);
        const read = cache?.failedOlderPage;
        if (!read || !cache || read.connection === this.nativeConnectionGeneration) return;
        const state = storage.getState();
        if (state.socketStatus !== 'connected' || state.currentViewingSessionId !== id
            || (this.activeOpenSession && !this.activeOpenSession.ready)) return;
        delete cache.failedOlderPage;
        const page = state.sessionMessages[id];
        if (!read.owner() || !page?.olderError || !page.hasMoreOlder || page.isLoadingOlder
            || state.sessions[id]?.metadata?.continuationOfSessionId
            || this.sessionMessageFrontiers.get(id)?.olderBeforeSeq !== read.beforeSeq) return;
        // loadOlderMessages owns the error state. A second failure stays
        // actionable until a manual retry or another real connection edge.
        void this.loadOlderMessages(id).catch(() => undefined);
    };

    /**
     * Fetch one page of older messages for a session and prepend them to the
     * store. Called from the chat UI when the user scrolls past the top of
     * the currently loaded history. No-op when we have already fetched the
     * earliest message, when no initial fetch has happened yet, or when an
     * older-fetch is already in flight for this session.
     */
    loadOlderMessages = async (sessionId: string, viewport?: HistoryViewportReader) => {
        if ((this.localHistory || Platform.OS === 'web') && this.historyWindows.has(sessionId)) return this.loadHistoryBoundary(sessionId, 'older', viewport);
        const frontier = this.sessionMessageFrontiers.get(sessionId);
        if (!frontier?.hasMoreOlder || frontier.olderBeforeSeq == null || frontier.olderBeforeSeq <= 1) {
            return;
        }
        const sessionMessages = storage.getState().sessionMessages[sessionId];
        if (!sessionMessages || sessionMessages.isLoadingOlder || this.sessionOlderLoadingTokens.has(sessionId) || !sessionMessages.hasMoreOlder) {
            return;
        }

        const cacheGeneration = this.sessionMessageCacheGenerations.get(sessionId) ?? {};
        this.sessionMessageCacheGenerations.set(sessionId, cacheGeneration);
        const connection = this.nativeConnectionGeneration;
        delete cacheGeneration.failedOlderPage;
        let retryableNetworkFailure: boolean | undefined;
        const loadingToken = {};
        this.sessionOlderLoadingTokens.set(sessionId, loadingToken);
        const encryptionOwner = this.encryption;
        const warmAccount = Platform.OS !== 'web' ? this.sessionWarmCacheAccountKey : null;
        let pageCacheGeneration = sessionHistoryPageCache.generation;
        const cachedPage = warmAccount ? sessionHistoryPageCache.readOlder(warmAccount, sessionId, frontier.olderBeforeSeq) : null;
        const ownsLoading = () => this.encryption === encryptionOwner
            && this.sessionMessageCacheGenerations.get(sessionId) === cacheGeneration
            && this.sessionOlderLoadingTokens.get(sessionId) === loadingToken;
        const setOlderError = (olderError: string | null) => storage.setState(state => state.sessionMessages[sessionId] ? ({
            sessionMessages: { ...state.sessionMessages, [sessionId]: { ...state.sessionMessages[sessionId], olderError } },
        }) : state);
        const lease = this.sessionMessageLoadGate.currentLease(sessionId)
            ?? this.sessionMessageLoadGate.enter(sessionId);
        // A warm native transcript can request older rows while its latest
        // page is being verified. The two reads merge disjoint ranges. Giving
        // each prepend a new epoch cancels both opening and its recovery.
        // Share only the current opening epoch. The older token, lock and
        // cursor guards still own pagination; navigating away cancels both.
        const route = this.activeOpenSession;
        const operation = Platform.OS !== 'web' && route?.messageLease === lease
            && !route.cancelled && !route.ready && this.sessionRouteOwnership.owns(route.owner)
            && this.sessionMessageLoadGate.isCurrent(route.messageLoad)
            ? route.messageLoad : this.sessionMessageLoadGate.begin(lease);
        setOlderError(null);
        if (!cachedPage) storage.getState().applyOlderMessagesLoading(sessionId, true);
        const lock = this.getSessionMessageLock(sessionId);
        try {
            await lock.inLock(async () => {
                if (!this.sessionMessageLoadGate.isCurrent(operation)) return;
                const encryption = this.encryption.getSessionEncryption(sessionId);
                if (!encryption) {
                    log.log(`💬 loadOlderMessages: encryption not ready for ${sessionId}`);
                    return;
                }
                // Re-read the cursor inside the lock. A concurrent
                // socket-pushed update or reload could have changed it.
                const currentFrontier = this.sessionMessageFrontiers.get(sessionId);
                const beforeSeq = currentFrontier?.olderBeforeSeq;
                if (!currentFrontier?.hasMoreOlder || beforeSeq == null || beforeSeq <= 1) {
                    return;
                }
                const fetchPage = async (): Promise<V3GetSessionMessagesResponse> => {
                    storage.getState().applyOlderMessagesLoading(sessionId, true);
                    const response = await apiSocket.request(
                        `/v3/sessions/${sessionId}/messages?before_seq=${beforeSeq}&limit=100`
                    ).catch((error: unknown) => {
                        retryableNetworkFailure = error instanceof TypeError
                            || (error instanceof SessionRequestError && error.retryable);
                        throw error;
                    });
                    if (!response.ok) {
                        retryableNetworkFailure = new SessionRequestError('http', response.status).retryable;
                        throw new Error(`Failed to load older messages for ${sessionId}: ${response.status}`);
                    }
                    return await response.json() as V3GetSessionMessagesResponse;
                };
                let data = warmAccount && pageCacheGeneration === sessionHistoryPageCache.generation
                    ? beforeSeq === frontier.olderBeforeSeq ? cachedPage : sessionHistoryPageCache.readOlder(warmAccount, sessionId, beforeSeq)
                    : null;
                if (!data && warmAccount) {
                    await this.historyPrefetch.waitForPage(sessionId, beforeSeq);
                    if (!ownsLoading() || !this.sessionMessageLoadGate.isCurrent(operation)) return;
                    if (pageCacheGeneration === sessionHistoryPageCache.generation) {
                        data = sessionHistoryPageCache.readOlder(warmAccount, sessionId, beforeSeq);
                    }
                }
                let cached = data !== null;
                data ??= await fetchPage();
                let messages = Array.isArray(data.messages) ? data.messages : [];

                let applied;
                try {
                    applied = await this.applyFetchedMessages(sessionId, encryption, messages, operation);
                } catch (error) {
                    if (!cached || !warmAccount || !ownsLoading() || !this.sessionMessageLoadGate.isCurrent(operation)) throw error;
                    // Valid JSON may still contain ciphertext that cannot be
                    // decrypted with this session key. Retry the network once.
                    sessionHistoryPageCache.remove(warmAccount, sessionId);
                    pageCacheGeneration = sessionHistoryPageCache.generation;
                    cached = false;
                    data = await fetchPage();
                    messages = Array.isArray(data.messages) ? data.messages : [];
                    applied = await this.applyFetchedMessages(sessionId, encryption, messages, operation);
                }
                if (!applied.current) return;
                if (!cached && warmAccount) sessionHistoryPageCache.save(warmAccount, sessionId, beforeSeq,
                    { messages, hasMore: !!data.hasMore }, pageCacheGeneration);

                if (!this.sessionMessageLoadGate.isCurrent(operation)) return;
                const liveFrontier = this.sessionMessageFrontiers.get(sessionId);
                // Sparse server pages cover their requested boundary, not a
                // newer boundary established while this request was in flight.
                if (!liveFrontier || liveFrontier.olderBeforeSeq !== beforeSeq) return;
                const nextFrontier = applyOlderRange(
                    liveFrontier,
                    this.recordFetchedMessageRange(sessionId, messages), !!data.hasMore,
                    [...(this.sessionCachedMessageSeqs.get(sessionId) ?? [])],
                );
                this.sessionMessageFrontiers.set(sessionId, nextFrontier);
                storage.getState().applyOlderMessagesPagination(sessionId, {
                    hasMore: nextFrontier.hasMoreOlder,
                    beforeSeq: Platform.OS === 'web' ? undefined : nextFrontier.olderBeforeSeq,
                });
            });
        } catch (error) {
            if (ownsLoading()) setOlderError(error instanceof Error ? error.message : 'History unavailable');
            throw error;
        } finally {
            if (ownsLoading()) {
                const interrupted = !this.sessionMessageLoadGate.isCurrent(operation);
                if (interrupted) setOlderError('History load interrupted. Retry.');
                this.sessionOlderLoadingTokens.delete(sessionId);
                storage.getState().applyOlderMessagesLoading(sessionId, false);
                // A reconnect can also supersede the request before fetch starts.
                // An explicit permanent transport failure still takes precedence.
                if (Platform.OS !== 'web' && (retryableNetworkFailure ?? interrupted)) {
                    cacheGeneration.failedOlderPage = {
                        connection, beforeSeq: frontier.olderBeforeSeq,
                        owner: this.captureHistoryOwner(sessionId).isCurrent,
                    };
                    this.resumeOlderPage();
                }
            }
        }
    }

    private registerPushToken = async () => {
        log.log('registerPushToken');
        try {
            const result = await syncCurrentPushToken(this.credentials);
            log.log('Push token sync result: ' + JSON.stringify({
                registered: result.registered,
                hasToken: !!result.token,
                permission: result.permission.status,
                error: result.error,
            }));
            this.sessionEventLocalNotificationsEnabled = shouldEnableSessionEventLocalNotifications(result);
            log.log('Session-event local notification fallback: ' + (this.sessionEventLocalNotificationsEnabled ? 'enabled' : 'disabled'));
            if (!result.permission.granted) {
                console.log('Failed to get push token for push notification!');
            }
        } catch (error) {
            log.log('Failed to register push token: ' + JSON.stringify(error));
        }
    }

    private stopTextStreamStatus: (() => void) | undefined;

    private handleSessionTextStream = async (data: unknown): Promise<void> => {
        const parsed = SessionStreamEnvelopeSchema.safeParse(data);
        if (!parsed.success) return;
        const { sid } = parsed.data;
        const route = this.sessionRouteOwnership.current();
        const isPrimaryInteractive = Boolean(route && route.phase === 'interactive' && route.sessionId === sid);
        const isSecondary = this.isSecondarySessionActive(sid);
        const credentials = this.credentials;
        const encryption = this.encryption.getSessionEncryption(sid);
        if ((!isPrimaryInteractive && !isSecondary) || !encryption) return;
        await receiveSessionTextStream(parsed.data, value => encryption.decryptRaw(value), () => {
            if (this.credentials !== credentials || this.encryption.getSessionEncryption(sid) !== encryption) return false;
            if (isPrimaryInteractive && route && this.sessionRouteOwnership.owns(route)
                && this.sessionRouteOwnership.current()?.phase === 'interactive') {
                return true;
            }
            return this.isSecondarySessionActive(sid);
        });
    };

    private subscribeToUpdates = () => {
        // Subscribe to message updates
        apiSocket.onMessage('update', this.handleUpdate.bind(this));
        apiSocket.onMessage('ephemeral', this.handleEphemeralUpdate.bind(this));
        apiSocket.onMessage('session-stream', this.handleSessionTextStream);
        this.stopTextStreamStatus?.();
        let connected = false;
        this.stopTextStreamStatus = apiSocket.onStatusChange(status => {
            const rejoined = !connected && status === 'connected';
            connected = status === 'connected';
            if (rejoined && Platform.OS !== 'web') {
                this.nativeConnectionGeneration++;
                // Let socket listeners publish connectivity and open the route first.
                void Promise.resolve().then(this.resumeOlderPage);
                if (this.retryBootstrapOnConnect || this.retryHistoryOnConnect
                    || this.sessionBootstrapInFlight || this.sessionHistoryInFlight) {
                    void this.recoverFailedSessionLists();
                }
            }
            if (status !== 'connected') {
                this.resetPresence();
                interruptAllSessionTextStreams();
            }
        });

        // Subscribe to connection state changes
        apiSocket.onReconnected(() => {
            void this.scheduledTasks.refresh();
            log.log('🔌 Socket reconnected');
            for (const session of Object.values(storage.getState().sessions)) this.persistSessionUserTime(session.id);

            // Send current focus state on reconnect so the server's
            // suppression rules pick up where we left off (handshake.auth.appState
            // covers the very first connect; this covers reconnects).
            apiSocket.sendAppState(getCurrentAppState());

            // Active summaries discover current sessions while the retrying
            // reconnect invalidator reconciles change cursors. Both respect the
            // route-aware opening gate; repeated signals retain a trailing pass.
            // No reconnect path uses the legacy account-wide session response.
            this.sessionReconnectSync.invalidate();
            this.machinesSync.invalidate();
            log.log('🔌 Socket reconnected: Invalidating artifacts sync');
            this.artifactsSync.invalidate();
            this.feedSync.invalidate();
            this.pluginCatalogSync.invalidate();
            // Messages are fetched lazily per-session via onSessionVisible (called by SessionView
            // when realtimeStatus changes). Session metadata + agentState (including permission
            // requests) are refreshed through changes or bounded active summaries above.
            for (const sync of this.sendSync.values()) {
                sync.invalidate();
            }
        });
    }

    private handleUpdate = async (update: unknown) => {
        const validatedUpdate = ApiUpdateContainerSchema.safeParse(update);
        if (!validatedUpdate.success) {
            log.log('session-update-invalid');
            return;
        }
        const updateData = validatedUpdate.data;
        console.log(`🔄 Sync: Validated update type: ${updateData.body.t}`);

        const body = updateData.body;
        const sessionId = body.t === 'new-session' || body.t === 'update-session' ? body.id
            : body.t === 'new-message' || body.t === 'delete-session' ? body.sid : null;
        if (sessionId && body.t === 'new-session'
            && updateData.seq <= (this.sessionEventCursors.get(sessionId) ?? -1)) return;
        if (sessionId) this.sessionEventCursors.set(sessionId, Math.max(updateData.seq, this.sessionEventCursors.get(sessionId) ?? -1));
        const write = { mutationGeneration: this.sessionMutationGeneration };
        const encryptionOwner = this.encryption;
        const historyOwner = sessionId ? this.captureHistoryOwner(sessionId) : null;
        this.inFlightSessionRefreshes.add(write);
        const assertCurrent = () => {
            if ((historyOwner && !historyOwner.isCurrent()) || this.encryption !== encryptionOwner || (sessionId
                && (this.sessionDeletionMutationGenerations.get(sessionId) ?? 0) > write.mutationGeneration)) {
                throw new SessionWriteCancelled();
            }
        };
        try {

        if (updateData.body.t === 'new-message') {
            let persisted = false;
            if (updateData.body.message && historyOwner?.history) {
                persisted = await historyOwner.history.appendMessages(updateData.body.sid, [updateData.body.message]);
                assertCurrent();
                this.pendingHistoryTargets.set(updateData.body.sid, Math.max(this.pendingHistoryTargets.get(updateData.body.sid) ?? 0, updateData.body.message.seq));
            }

            // Get encryption — may not be ready if sessions are still syncing
            if (!await this.ensureRealtimeSessionReady(updateData.body.sid)) {
                console.error(`Session ${updateData.body.sid} not found after bootstrap`);
                return;
            }
            assertCurrent();
            const encryption = this.encryption.getSessionEncryption(updateData.body.sid)!.createDetached();

            // Decrypt message
            let lastMessage: NormalizedMessage | null = null;
            if (updateData.body.message) {
                const decrypted = await encryption.decryptMessage(updateData.body.message);
                assertCurrent();
                if (decrypted) {
                    lastMessage = normalizeRawMessage(decrypted.id, decrypted.localId, decrypted.createdAt, decrypted.content);
                    if (lastMessage) this.retireObservedLocalMessages(updateData.body.sid, [lastMessage]);

                    // Startup-ready measures validated realtime receipt, before
                    // sequence, visibility, cache locks or route hydration can
                    // discard/delay this packet. History replay is not receipt.
                    if (lastMessage?.role === 'event' && lastMessage.content.type === 'ready'
                        && lastMessage.content.terminal !== true) {
                        sessionStartupTraceRuntime.markSessionStage(updateData.body.sid, 'web.processor.ready_received');
                    }

                    // Check for task lifecycle events to update thinking state
                    // This ensures UI updates even if volatile activity updates are lost
                    const rawContent = decrypted.content as {
                        role?: string;
                        content?: {
                            type?: string;
                            data?: {
                                type?: string;
                                time?: number;
                                subagent?: string;
                                ev?: { t?: string };
                            }
                        }
                    } | null;
                    const contentType = rawContent?.content?.type;
                    const dataType = rawContent?.content?.data?.type;
                    const sessionEventType = rawContent?.content?.data?.ev?.t;
                    const lifecycleAt = contentType === 'session'
                        ? rawContent?.content?.data?.time ?? decrypted.createdAt
                        : decrypted.createdAt;
                    const isSubagentEvent = contentType === 'session' && !!rawContent?.content?.data?.subagent;
                    
                    // Debug logging to trace lifecycle events
                    if (dataType === 'task_complete' || dataType === 'turn_aborted' || dataType === 'task_started' || sessionEventType === 'turn-start' || sessionEventType === 'turn-end') {
                        console.log(`🔄 [Sync] Lifecycle event detected: contentType=${contentType}, dataType=${dataType}, sessionEventType=${sessionEventType}`);
                    }
                    
                    const isTaskComplete = 
                        ((contentType === 'acp' || contentType === 'codex') && 
                            (dataType === 'task_complete' || dataType === 'turn_aborted')) ||
                        (contentType === 'session' && sessionEventType === 'turn-end');
                    
                    const isTaskStarted = 
                        ((contentType === 'acp' || contentType === 'codex') && dataType === 'task_started') ||
                        (contentType === 'session' && sessionEventType === 'turn-start');
                    
                    if (isTaskComplete || isTaskStarted) {
                        console.log(`🔄 [Sync] Updating thinking state: isTaskComplete=${isTaskComplete}, isTaskStarted=${isTaskStarted}`);
                    }
                    const storageState = storage.getState();
                    const session = storageState.sessions[updateData.body.sid];
                    // Observe strictly realtime bot milestones & silent-noop turns BEFORE visibility/cache projection gates
                    // so unopened or cache-evicted Bot sessions still get exact unread badges and history replay never false-fires.
                    const sid = updateData.body.sid;
                    if (!isSubagentEvent && isTaskStarted) {
                        this.liveTurnSilentNoop.delete(sid);
                        storageState.setSessionSuppressNextIdleUnread?.(sid, false);
                    }
                    if (!isSubagentEvent && (sessionEventType === 'file' || sessionEventType === 'interactive-preview' || sessionEventType === 'html-render')) {
                        this.liveTurnSilentNoop.set(sid, false);
                        storageState.setSessionSuppressNextIdleUnread?.(sid, false);
                    }
                    if (lastMessage?.role === 'agent') {
                        if (lastMessage.meta?.botMilestone) {
                            if (lastMessage.meta.botMilestone.notify !== false) {
                                storageState.markRealtimeBotMilestoneUnread?.(sid);
                            }
                        } else if (!lastMessage.isSidechain) {
                            for (const block of lastMessage.content) {
                                if (block.type === 'text' && block.text.trim()) {
                                    if (isSilentNoopScheduledReply(block.text)) {
                                        if (this.liveTurnSilentNoop.get(sid) !== false) {
                                            this.liveTurnSilentNoop.set(sid, true);
                                            storageState.setSessionSuppressNextIdleUnread?.(sid, true);
                                        }
                                    } else {
                                        this.liveTurnSilentNoop.set(sid, false);
                                        storageState.setSessionSuppressNextIdleUnread?.(sid, false);
                                    }
                                }
                            }
                        }
                    }
                    if (!isSubagentEvent && isTaskComplete) {
                        const completedSilentNoop = this.liveTurnSilentNoop.get(sid) === true;
                        storageState.setSessionSuppressNextIdleUnread?.(sid, completedSilentNoop);
                        this.liveTurnSilentNoop.delete(sid);
                    }
                    if (session) {
                        const times = this.observeSessionActivity(session.id,
                            getConversationMessageTime(decrypted, lastMessage),
                            getUserMessageTime(decrypted, lastMessage), {
                                updatedAt: updateData.createdAt,
                                seq: Math.max(session.seq, updateData.body.message.seq),
                                ...(!isSubagentEvent && lifecycleAt >= session.thinkingAt && (isTaskComplete || isTaskStarted)
                                    ? { thinking: isTaskStarted, thinkingAt: lifecycleAt } : {}),
                            });
                        // A gap or a history reader may not accept the ciphertext below.
                        if (this.sessionWarmCacheAccountKey) saveSessionWarmMessageTimes(this.sessionWarmCacheAccountKey, session.id, times);
                    }

                    // A saved-role ACK belongs to the bound configuration
                    // transaction even when history/gaps skip its UI projection.
                    if (lastMessage) observeRoleConfigurationRealtimeMessage(updateData.body.sid, storage.getState().sessions, lastMessage);
                    const historyWindow = this.historyWindows.get(updateData.body.sid);
                    if (historyWindow && !historyWindow.isAtLatest) {
                        const sid = updateData.body.sid;
                        // This receipt will not be projected while reading old
                        // history, and may fall outside the next latest window.
                        // Retire its preview now so it cannot reappear on jump.
                        if (lastMessage) observeDurableSessionTextStream(sid, [lastMessage]);
                        storage.setState(state => ({ sessionMessages: { ...state.sessionMessages,
                            [sid]: { ...state.sessionMessages[sid], hasMoreNewer: true, isAtLatest: false },
                        } }));
                        return;
                    }
                    // Fast-path only on consecutive seq values, otherwise fetch from server.
                    // ACKs can observe an isolated sequence before its echo or
                    // intervening rows are projected. Only the applied prefix
                    // plus admitted queued rows can authorize the live fast path.
                    const currentLastSeq = this.getSessionProjectedMessageSeq(updateData.body.sid, true);
                    const incomingSeq = updateData.body.message.seq;
                    const isVisible = this.isVisibleSession(updateData.body.sid);
                    if (currentLastSeq !== null && incomingSeq <= currentLastSeq) {
                        // Duplicate or out-of-order delivery. The cache already
                        // owns this sequence, so neither history nor Git needs
                        // to be refreshed.
                        if (lastMessage) observeDurableSessionTextStream(updateData.body.sid, [lastMessage]);
                    } else if (lastMessage && currentLastSeq !== null && incomingSeq === currentLastSeq + 1) {
                        // Inspect tool ownership before replay can evict the tool
                        // row, and preserve the live refresh on compaction returns.
                        if (isVisible && this.containsMutableToolResult(updateData.body.sid, [lastMessage])) {
                            gitStatusSync.invalidate(updateData.body.sid);
                        }
                        if (historyWindow) {
                            const messages = [...historyWindow.messages, updateData.body.message];
                            const appended = { ...historyWindow, messages,
                                oldestSeq: historyWindow.oldestSeq ?? incomingSeq, newestSeq: incomingSeq };
                            if (Platform.OS === 'web' && this.needsWebCompaction(updateData.body.sid, appended)) {
                                const sid = updateData.body.sid;
                                const durableMessage = lastMessage;
                                const deferToNavigation = (): boolean => {
                                    const navigation = this.historyBoundaryLoadingTokens.get(sid);
                                    const current = this.historyWindows.get(sid);
                                    const activeNavigation = navigation?.direction !== 'latest'
                                        && navigation?.isCurrent() && navigation.ownsProjection();
                                    // Re-check after the reading-state await too. Navigation
                                    // may have started AND committed while IndexedDB ran,
                                    // leaving no token but a different authoritative window.
                                    if (!activeNavigation && current === historyWindow) return false;
                                    if (current && ((current.newestSeq ?? 0) < incomingSeq || !current.isAtLatest)) {
                                        this.historyWindows.set(sid, { ...current, hasMoreNewer: true, isAtLatest: false });
                                        storage.setState(state => ({ sessionMessages: { ...state.sessionMessages,
                                            [sid]: { ...state.sessionMessages[sid], hasMoreNewer: true, isAtLatest: false },
                                        } }));
                                    }
                                    // The receipt is persisted/server-reloadable, so do not
                                    // grow memory or replay a stale tail over the reader.
                                    observeDurableSessionTextStream(sid, [durableMessage]);
                                    return true;
                                };
                                if (deferToNavigation()) return;
                                const reading = await this.readSessionReadingState(sid);
                                assertCurrent();
                                if (deferToNavigation()) return;
                                // Apply this live event once for thinking/usage/permissions;
                                // replay below only replaces the displayed projection.
                                this.enqueueMessages(sid, [lastMessage], incomingSeq);
                                const lease = this.sessionMessageLoadGate.currentLease(sid) ?? this.sessionMessageLoadGate.enter(sid);
                                await this.applyHistoryWindow(sid, appended, this.sessionMessageLoadGate.begin(lease), {
                                    compact: true, anchorSeq: reading?.followLatest === false ? reading.anchorSeq : undefined,
                                });
                                return;
                            }
                            if (Platform.OS !== 'web' && messages.length > 300 && historyOwner?.history) {
                                const sid = updateData.body.sid;
                                const fallback = memoryHistoryPage(historyWindow, { messages: [updateData.body.message], hasMore: false }, 'newer');
                                const disk = persisted ? await historyOwner.history.readWindow(sid, { limit: 300 }) : null;
                                const complete = disk && fallback.messages.every(message => disk.messages.some(row => row.id === message.id));
                                let bounded = complete ? disk : fallback;
                                const reading = await historyOwner.history.readReadingState(sid);
                                if (reading && bounded?.oldestSeq && reading.anchorSeq < bounded.oldestSeq) {
                                    bounded = complete ? await historyOwner.history.readWindow(sid, { anchorSeq: reading.anchorSeq, limit: 300 }) ?? bounded : bounded;
                                }
                                assertCurrent();
                                const lease = this.sessionMessageLoadGate.currentLease(sid);
                                if (bounded && lease) await this.applyHistoryWindow(sid, bounded, this.sessionMessageLoadGate.begin(lease));
                                assertCurrent();
                                // Compaction can retain an older reading anchor
                                // instead of projecting this completion record.
                                if (!bounded?.messages.some(message => message.seq === incomingSeq)) {
                                    observeDurableSessionTextStream(sid, [lastMessage]);
                                }
                                return;
                            }
                            this.historyWindows.set(updateData.body.sid, appended);
                            this.historyWireProvenance.get(updateData.body.sid)?.set(lastMessage.id, updateData.body.message.id);
                        }
                        this.enqueueMessages(updateData.body.sid, [lastMessage], incomingSeq);
                        this.advanceLatestMessageSeq(updateData.body.sid, incomingSeq);
                        if (this.sessionWarmCacheAccountKey) appendSessionWarmMessages(this.sessionWarmCacheAccountKey, updateData.body.sid, [updateData.body.message]);
                    } else if (isVisible) {
                        const route = this.activeOpenSession;
                        if (route?.sessionId === updateData.body.sid) {
                            route.foregroundTarget = Math.max(route.foregroundTarget, incomingSeq);
                        }
                        this.getMessagesSync(updateData.body.sid).invalidate(incomingSeq);
                    } else {
                        // A pre-open live event cannot certify a disconnected
                        // preview. Keep it readable, without projecting this event
                        // or fetching in the background. openSession still has a
                        // null applied sequence and must request a fresh page.
                        const lease = this.sessionMessageLoadGate.currentLease(updateData.body.sid);
                        if (currentLastSeq !== null || !lease || !this.warmPreviewLeases.has(lease)) {
                            this.releaseSessionMessageCache(updateData.body.sid);
                        }
                    }
                }
            }

        } else if (updateData.body.t === 'new-session') {
            log.log('🆕 New session update received');
            const snapshot = stripNewSessionDiscriminator(updateData.body);
            const request = this.writeSessionSnapshots(async () => [snapshot])
                .then(() => Boolean(storage.getState().sessions[snapshot.id] && this.encryption.getSessionEncryption(snapshot.id)));
            this.sessionHydrations.set(snapshot.id, request);
            try { await request; }
            finally {
                if (this.sessionHydrations.get(snapshot.id) === request) this.sessionHydrations.delete(snapshot.id);
            }
        } else if (updateData.body.t === 'delete-session') {
            log.log('🗑️ Delete session update received');
            const sessionId = updateData.body.sid;
            this.removeSessionLocally(sessionId);

            log.log(`🗑️ Session ${sessionId} deleted from local storage`);
        } else if (updateData.body.t === 'update-session') {
            // Session + encryption may not be initialized yet if sessions are
            // still hydrating on startup. Await the active bootstrap, then use
            // one targeted snapshot if needed before applying this same event;
            // dropping here silently loses the metadata update that carries the
            // chat title (#1251: every chat stuck on "New chat").
            if (!await this.ensureRealtimeSessionReady(updateData.body.id)) {
                console.error(`Session ${updateData.body.id} not found after bootstrap`);
                return;
            }
            assertCurrent();
            const session = storage.getState().sessions[updateData.body.id];
            const sessionEncryption = this.encryption.getSessionEncryption(updateData.body.id)?.createDetached();
            if (session) {
                if (!sessionEncryption) {
                    console.error(`Session encryption not found for ${updateData.body.id} after bootstrap`);
                    return;
                }

                const agentState = updateData.body.agentState && sessionEncryption
                    ? await sessionEncryption.decryptAgentState(updateData.body.agentState.version, updateData.body.agentState.value)
                    : session.agentState;
                const metadata = updateData.body.metadata && sessionEncryption
                    ? await sessionEncryption.decryptMetadata(updateData.body.metadata.version, updateData.body.metadata.value)
                    : session.metadata;
                assertCurrent();

                // Decryption may race a terminal message or activity update.
                // Preserve live presence/thinking rather than restoring the
                // snapshot captured before the awaits.
                const liveSession = storage.getState().sessions[updateData.body.id];
                if (!liveSession) return;
                this.applySessions([{
                    ...liveSession,
                    agentState: updateData.body.agentState ? agentState : liveSession.agentState,
                    agentStateVersion: updateData.body.agentState
                        ? updateData.body.agentState.version
                        : liveSession.agentStateVersion,
                    metadata: updateData.body.metadata ? metadata : liveSession.metadata,
                    metadataVersion: updateData.body.metadata
                        ? updateData.body.metadata.version
                        : liveSession.metadataVersion,
                    updatedAt: updateData.createdAt,
                    seq: liveSession.seq
                }]);

                const history = historyOwner?.history;
                if (history) {
                    const wire = await history.readSnapshot(updateData.body.id);
                    assertCurrent();
                    if (wire) await history.writeSnapshots([{
                        ...wire, updatedAt: updateData.createdAt,
                        ...(updateData.body.metadata ? { metadata: updateData.body.metadata.value, metadataVersion: updateData.body.metadata.version } : {}),
                        ...(updateData.body.agentState ? { agentState: updateData.body.agentState.value, agentStateVersion: updateData.body.agentState.version } : {}),
                    }]);
                    assertCurrent();
                }

                // Agent-state updates carry permissions/control state, not a
                // concrete mutable tool result, so they do not refresh Git.
                if (updateData.body.agentState) {
                    const isVisible = this.isVisibleSession(updateData.body.id);

                    // Check for new permission requests and notify voice assistant
                    if (agentState?.requests && Object.keys(agentState.requests).length > 0) {
                        const requestIds = Object.keys(agentState.requests);
                        const firstRequest = agentState.requests[requestIds[0]];
                        const toolName = firstRequest?.tool;
                        voiceHooks.onPermissionRequested(updateData.body.id, requestIds[0], toolName, firstRequest?.arguments);
                    }

                    // Re-fetch messages when control returns to mobile (local -> remote mode switch)
                    // This catches up on any messages that were exchanged while desktop had control
                    const wasControlledByUser = session.agentState?.controlledByUser;
                    const isNowControlledByUser = agentState?.controlledByUser;
                    if (isVisible && !wasControlledByUser && isNowControlledByUser) {
                        log.log(`🔄 Control returned to mobile for session ${updateData.body.id}, re-fetching messages`);
                        this.getMessagesSync(updateData.body.id).invalidate();
                    }
                }
            }
        } else if (updateData.body.t === 'update-account') {
            const accountUpdate = updateData.body;
            const currentProfile = storage.getState().profile;
            const hadGitHub = !!currentProfile.github?.login;

            // Build updated profile with new data
            const updatedProfile: Profile = {
                ...currentProfile,
                firstName: accountUpdate.firstName !== undefined ? accountUpdate.firstName : currentProfile.firstName,
                lastName: accountUpdate.lastName !== undefined ? accountUpdate.lastName : currentProfile.lastName,
                avatar: accountUpdate.avatar !== undefined ? accountUpdate.avatar : currentProfile.avatar,
                github: accountUpdate.github !== undefined ? accountUpdate.github : currentProfile.github,
                timestamp: updateData.createdAt // Update timestamp to latest
            };

            // Apply the updated profile to storage
            storage.getState().applyProfile(updatedProfile);

            if (!hadGitHub && updatedProfile.github?.login) {
                trackGitHubConnected();
            }

            // Handle settings updates (new for profile sync)
            if (accountUpdate.settings?.value) {
                try {
                    const decryptedSettings = await this.encryption.decryptRaw(accountUpdate.settings.value);
                    const parsedSettings = decryptedSettings
                        ? settingsParse(decryptedSettings)
                        : { ...settingsDefaults };

                    // Version compatibility check
                    const settingsSchemaVersion = parsedSettings.schemaVersion ?? 1;
                    if (settingsSchemaVersion > SUPPORTED_SCHEMA_VERSION) {
                        console.warn(
                            `⚠️ Received settings schema v${settingsSchemaVersion}, ` +
                            `we support v${SUPPORTED_SCHEMA_VERSION}. Update app for full functionality.`
                        );
                    }

                    this.applyServerSettings(parsedSettings, accountUpdate.settings.version, decryptedSettings);
                    log.log(`📋 Settings synced from server (schema v${settingsSchemaVersion}, version ${accountUpdate.settings.version})`);
                } catch (error) {
                    console.error('❌ Failed to process settings update:', error);
                    // Don't crash on settings sync errors, just log
                }
            }
        } else if (updateData.body.t === 'new-machine') {
            const machineUpdate = updateData.body;
            const machineId = machineUpdate.machineId;

            // Brand-new machines (cold onboarding) are delivered via 'new-machine'
            // before any fetchMachines has seen them, so their per-machine
            // encryption isn't initialized yet. The update carries the data
            // encryption key — register it here (mirroring fetchMachines) or every
            // later decrypt for this machine fails and it never lands in storage,
            // leaving the new-session screen unable to start a session until an app
            // restart / socket reconnect triggers a full machine refetch.
            const machineKeysMap = new Map<string, Uint8Array | null>();
            if (machineUpdate.dataEncryptionKey) {
                const decryptedKey = await this.encryption.decryptEncryptionKey(machineUpdate.dataEncryptionKey);
                if (decryptedKey) {
                    machineKeysMap.set(machineId, decryptedKey);
                    this.machineDataKeys.set(machineId, decryptedKey);
                } else {
                    console.error(`Failed to decrypt data encryption key for new machine ${machineId}`);
                    machineKeysMap.set(machineId, null);
                }
            } else {
                machineKeysMap.set(machineId, null);
            }
            await this.encryption.initializeMachines(machineKeysMap);

            const machineEncryption = this.encryption.getMachineEncryption(machineId);
            if (!machineEncryption) {
                console.error(`Machine encryption not found for ${machineId} after init - cannot apply new-machine`);
                return;
            }

            // Preserve an existing createdAt if we somehow already know this machine.
            const existing = storage.getState().machines[machineId];
            const newMachine: Machine = {
                id: machineId,
                seq: machineUpdate.seq,
                createdAt: existing?.createdAt ?? machineUpdate.createdAt,
                updatedAt: machineUpdate.updatedAt,
                active: machineUpdate.active,
                activeAt: machineUpdate.activeAt,
                metadata: null,
                metadataVersion: machineUpdate.metadataVersion,
                daemonState: null,
                daemonStateVersion: machineUpdate.daemonStateVersion
            };

            // Decrypt best-effort; still apply the machine on failure so it stays
            // visible/usable (matches fetchMachines' fallback behavior).
            try {
                newMachine.metadata = machineUpdate.metadata
                    ? await machineEncryption.decryptMetadata(machineUpdate.metadataVersion, machineUpdate.metadata)
                    : null;
                newMachine.daemonState = machineUpdate.daemonState
                    ? await machineEncryption.decryptDaemonState(machineUpdate.daemonStateVersion, machineUpdate.daemonState)
                    : null;
            } catch (error) {
                console.error(`Failed to decrypt new machine ${machineId}:`, error);
            }

            storage.getState().applyMachines([newMachine]);
        } else if (updateData.body.t === 'update-machine') {
            const machineUpdate = updateData.body;
            const machineId = machineUpdate.machineId;  // Changed from .id to .machineId
            const machine = storage.getState().machines[machineId];

            // Create or update machine with all required fields
            const updatedMachine: Machine = {
                id: machineId,
                seq: updateData.seq,
                createdAt: machine?.createdAt ?? updateData.createdAt,
                updatedAt: updateData.createdAt,
                active: machineUpdate.active ?? true,
                activeAt: machineUpdate.activeAt ?? updateData.createdAt,
                metadata: machine?.metadata ?? null,
                metadataVersion: machine?.metadataVersion ?? 0,
                daemonState: machine?.daemonState ?? null,
                daemonStateVersion: machine?.daemonStateVersion ?? 0
            };

            // Get machine-specific encryption (might not exist if machine wasn't initialized)
            const machineEncryption = this.encryption.getMachineEncryption(machineId);
            if (!machineEncryption) {
                console.error(`Machine encryption not found for ${machineId} - cannot decrypt updates`);
                return;
            }

            // If metadata is provided, decrypt and update it
            const metadataUpdate = machineUpdate.metadata;
            if (metadataUpdate) {
                try {
                    const metadata = await machineEncryption.decryptMetadata(metadataUpdate.version, metadataUpdate.value);
                    updatedMachine.metadata = metadata;
                    updatedMachine.metadataVersion = metadataUpdate.version;
                } catch (error) {
                    console.error(`Failed to decrypt machine metadata for ${machineId}:`, error);
                }
            }

            // If daemonState is provided, decrypt and update it
            const daemonStateUpdate = machineUpdate.daemonState;
            if (daemonStateUpdate) {
                try {
                    const daemonState = await machineEncryption.decryptDaemonState(daemonStateUpdate.version, daemonStateUpdate.value);
                    updatedMachine.daemonState = daemonState;
                    updatedMachine.daemonStateVersion = daemonStateUpdate.version;
                } catch (error) {
                    console.error(`Failed to decrypt machine daemonState for ${machineId}:`, error);
                }
            }

            // Update storage using applyMachines which rebuilds sessionListViewData
            storage.getState().applyMachines([updatedMachine]);
        } else if (updateData.body.t === 'delete-machine') {
            const machineId = updateData.body.machineId;
            log.log(`🗑️ Delete machine update received for ${machineId}`);
            if (!storage.getState().machines[machineId]) {
                log.log(`Machine ${machineId} not in storage, skipping delete`);
            } else {
                storage.getState().deleteMachine(machineId);
                this.encryption.removeMachineEncryption(machineId);
                this.machineDataKeys.delete(machineId);
            }
        } else if (updateData.body.t === 'new-artifact') {
            log.log('📦 Received new-artifact update');
            const artifactUpdate = updateData.body;
            const artifactId = artifactUpdate.artifactId;
            
            try {
                // Decrypt the data encryption key
                const decryptedKey = await this.encryption.decryptEncryptionKey(artifactUpdate.dataEncryptionKey);
                if (!decryptedKey) {
                    console.error(`Failed to decrypt key for new artifact ${artifactId}`);
                    return;
                }
                
                // Store the decrypted key in memory
                this.artifactDataKeys.set(artifactId, decryptedKey);
                
                // Create artifact encryption instance
                const artifactEncryption = new ArtifactEncryption(decryptedKey);
                
                // Decrypt header
                const header = await artifactEncryption.decryptHeader(artifactUpdate.header);
                
                // Decrypt body if provided
                let decryptedBody: string | null | undefined = undefined;
                if (artifactUpdate.body && artifactUpdate.bodyVersion !== undefined) {
                    const body = await artifactEncryption.decryptBody(artifactUpdate.body);
                    decryptedBody = body?.body || null;
                }
                
                // Add to storage
                const decryptedArtifact: DecryptedArtifact = {
                    id: artifactId,
                    title: header?.title || null,
                    body: decryptedBody,
                    headerVersion: artifactUpdate.headerVersion,
                    bodyVersion: artifactUpdate.bodyVersion,
                    seq: artifactUpdate.seq,
                    createdAt: artifactUpdate.createdAt,
                    updatedAt: artifactUpdate.updatedAt,
                    isDecrypted: !!header,
                };
                
                storage.getState().addArtifact(decryptedArtifact);
                log.log(`📦 Added new artifact ${artifactId} to storage`);
            } catch (error) {
                console.error(`Failed to process new artifact ${artifactId}:`, error);
            }
        } else if (updateData.body.t === 'update-artifact') {
            log.log('📦 Received update-artifact update');
            const artifactUpdate = updateData.body;
            const artifactId = artifactUpdate.artifactId;
            
            // Get existing artifact
            const existingArtifact = storage.getState().artifacts[artifactId];
            if (!existingArtifact) {
                console.error(`Artifact ${artifactId} not found in storage`);
                // Fetch all artifacts to sync
                this.artifactsSync.invalidate();
                return;
            }
            
            try {
                // Get the data encryption key from memory
                let dataEncryptionKey = this.artifactDataKeys.get(artifactId);
                if (!dataEncryptionKey) {
                    console.error(`Encryption key not found for artifact ${artifactId}, fetching artifacts`);
                    this.artifactsSync.invalidate();
                    return;
                }
                
                // Create artifact encryption instance
                const artifactEncryption = new ArtifactEncryption(dataEncryptionKey);
                
                // Update artifact with new data  
                const updatedArtifact: DecryptedArtifact = {
                    ...existingArtifact,
                    seq: updateData.seq,
                    updatedAt: updateData.createdAt,
                };
                
                // Decrypt and update header if provided
                if (artifactUpdate.header) {
                    const header = await artifactEncryption.decryptHeader(artifactUpdate.header.value);
                    updatedArtifact.title = header?.title || null;
                    updatedArtifact.sessions = header?.sessions;
                    updatedArtifact.draft = header?.draft;
                    updatedArtifact.headerVersion = artifactUpdate.header.version;
                }
                
                // Decrypt and update body if provided
                if (artifactUpdate.body) {
                    const body = await artifactEncryption.decryptBody(artifactUpdate.body.value);
                    updatedArtifact.body = body?.body || null;
                    updatedArtifact.bodyVersion = artifactUpdate.body.version;
                }
                
                storage.getState().updateArtifact(updatedArtifact);
                log.log(`📦 Updated artifact ${artifactId} in storage`);
            } catch (error) {
                console.error(`Failed to process artifact update ${artifactId}:`, error);
            }
        } else if (updateData.body.t === 'delete-artifact') {
            log.log('📦 Received delete-artifact update');
            const artifactUpdate = updateData.body;
            const artifactId = artifactUpdate.artifactId;
            
            // Remove from storage
            storage.getState().deleteArtifact(artifactId);
            
            // Remove encryption key from memory
            this.artifactDataKeys.delete(artifactId);
        } else if (updateData.body.t === 'new-feed-post') {
            log.log('📰 Received new-feed-post update');
            const feedUpdate = updateData.body;
            
            // Convert to FeedItem with counter from cursor
            const feedItem: FeedItem = {
                id: feedUpdate.id,
                body: feedUpdate.body,
                cursor: feedUpdate.cursor,
                createdAt: feedUpdate.createdAt,
                repeatKey: feedUpdate.repeatKey,
                counter: parseInt(feedUpdate.cursor.substring(2), 10)
            };
            
            if (feedItem.body.kind !== 'text') return;

            // Apply to storage (will handle repeatKey replacement)
            storage.getState().applyFeedItems([feedItem]);
        }
        } catch (error) {
            if (!(error instanceof SessionWriteCancelled)) throw error;
        } finally {
            this.inFlightSessionRefreshes.delete(write);
            this.pruneSessionDeletionTombstones();
        }
    }

    private clearPresenceDeadline(id: string) {
        const deadline = this.presenceDeadlines.get(id);
        if (deadline) clearTimeout(deadline.timer);
        this.presenceDeadlines.delete(id);
    }

    private resetPresence() {
        this.presenceEpoch++;
        this.activityAccumulator.reset();
        for (const id of this.presenceDeadlines.keys()) this.clearPresenceDeadline(id);
    }

    // Expire only the local online indication. The relay can miss a disconnect
    // or report a batched database timestamp older than the last live event.
    // No network requests, turn mutations, worker restarts or message retries.
    private trackPresence({ id, active, activeAt }: HydratedSession) {
        if (active && this.presenceDeadlines.get(id)?.activeAt === activeAt) return;
        this.clearPresenceDeadline(id);
        if (!active) return;
        const timeout = Sync.SESSION_PRESENCE_TIMEOUT_MS;
        const expires = Date.now() + timeout;
        const timer = setTimeout(() => this.expirePresence(id, activeAt), timeout);
        this.presenceDeadlines.set(id, { activeAt, expires, timer });
    }

    private expireOverduePresence() {
        const now = Date.now();
        for (const [id, deadline] of this.presenceDeadlines) {
            if (deadline.expires <= now) this.expirePresence(id, deadline.activeAt);
        }
    }

    private expirePresence(id: string, activeAt: number) {
        if (this.presenceDeadlines.get(id)?.activeAt !== activeAt) return;
        this.clearPresenceDeadline(id);
        const session = storage.getState().sessions[id];
        if (session?.active && session.activeAt === activeAt && accountRuntimeCurrent()) {
            this.applySessions([{ ...session, active: false, thinking: false }]);
        }
    }

    private flushActivityUpdates = (updates: Map<string, ApiEphemeralActivityUpdate>) => {
        // log.log(`🔄 Flushing activity updates for ${updates.size} sessions - acquiring lock`);


        const sessions: Session[] = [];

        for (const [sessionId, update] of updates) {
            const session = storage.getState().sessions[sessionId];
            if (session) {
                if (update.activeAt < session.activeAt
                    || (update.activeAt === session.activeAt && update.active && !session.active)) continue;
                const terminal = session.agentState?.turnStatus;
                const terminalAt = terminal && (terminal.status === 'completed' || terminal.status === 'failed')
                    ? terminal.updatedAt : 0;
                const staleThinking = update.activeAt < session.thinkingAt
                    || (update.thinking === true && update.activeAt <= terminalAt);
                sessions.push({
                    ...session,
                    active: update.active,
                    activeAt: update.activeAt,
                    thinking: staleThinking ? session.thinking : update.thinking ?? false,
                    thinkingAt: staleThinking ? session.thinkingAt : update.activeAt
                });
            }
        }

        if (sessions.length > 0) {
            // console.log('flushing activity updates ' + sessions.length);
            this.applySessions(sessions);
            // log.log(`🔄 Activity updates flushed - updated ${sessions.length} sessions`);
        }
    }

    private handleEphemeralUpdate = (update: unknown) => {
        if (update && typeof update === 'object' && 'type' in update && update.type === 'scheduled-tasks-changed') {
            void this.scheduledTasks.refresh();
            return;
        }
        const validatedUpdate = ApiEphemeralUpdateSchema.safeParse(update);
        if (!validatedUpdate.success) {
            console.log('Invalid ephemeral update received:', validatedUpdate.error);
            console.error('Invalid ephemeral update received:', update);
            return;
        } else {
            // console.log('Ephemeral update received:', update);
        }
        const updateData = validatedUpdate.data;

        // Process activity updates through smart debounce accumulator
        if (updateData.type === 'activity') {
            const { currentViewingSessionId, sessions } = storage.getState();
            const viewedWorker = currentViewingSessionId
                ? sessions[currentViewingSessionId]?.metadata?.conversationActiveSessionId
                : undefined;
            const background = Platform.OS !== 'web' && updateData.id !== currentViewingSessionId
                && updateData.id !== viewedWorker;
            this.activityAccumulator.addUpdate(updateData, background);
        }

        // Handle machine activity updates
        if (updateData.type === 'machine-activity') {
            // Update machine's active status and lastActiveAt
            const machine = storage.getState().machines[updateData.id];
            if (machine) {
                const updatedMachine: Machine = {
                    ...machine,
                    active: updateData.active,
                    activeAt: updateData.activeAt
                };
                storage.getState().applyMachines([updatedMachine]);
            }
            if (updateData.health) {
                storage.getState().applyMachineHealth({ [updateData.id]: updateData.health });
            }
        }

        // Session-level lifecycle event (Claude finished, needs permission, asks question).
        // This is the same signal that triggers the mobile push — bump browser-tab
        // unread counter on these only, ignore the noisy per-message stream.
        if (updateData.type === 'session-event') {
            notifyUnreadMessage();
            playWebSessionEventSound(updateData);
            const currentState = storage.getState();
            const visibleViewingSessionId = currentState.currentViewingSessionId
                && currentState.hiddenViewingSessionId === currentState.currentViewingSessionId
                ? null
                : currentState.currentViewingSessionId;
            if (shouldMarkSessionEventUnread(
                this.appState,
                visibleViewingSessionId,
                updateData.sessionId,
            )) {
                currentState.markSessionUnread(updateData.sessionId);
            }
            void maybeScheduleSessionEventLocalNotification(updateData, {
                enabled: this.sessionEventLocalNotificationsEnabled,
            });
        }

        // daemon-status ephemeral updates are deprecated, machine status is handled via machine-activity
    }

    //
    // Apply store
    //

    private applyMessages = (sessionId: string, messages: NormalizedMessage[], latestAppliedSeq?: number) => {
        const result = storage.getState().applyMessages(sessionId, messages, latestAppliedSeq);
        observeDurableSessionTextStream(sessionId, messages);
        const hasCompletedTurn = messages.some((message) => (
            message.role === 'event'
            && message.content.type === 'ready'
            && message.content.terminal === true
        ));
        let m: Message[] = [];
        for (let messageId of result.changed) {
            const message = storage.getState().sessionMessages[sessionId].messagesMap[messageId];
            if (message) {
                m.push(message);
            }
        }
        if (m.length > 0) {
            observeRoleConfigurationSavedMessages(sessionId, storage.getState().sessions, m);
            voiceHooks.onMessages(sessionId, m);
        }
        if (result.hasReadyEvent) {
            voiceHooks.onReady(sessionId);
        }
        if (messages.some((message) => message.role === 'agent' && !message.isSidechain && message.content.length > 0)) {
            sessionStartupTraceRuntime.markSessionStage(sessionId, 'web.first_agent_event_received');
        }
        if (hasCompletedTurn) {
            sessionStartupTraceRuntime.markSessionStage(sessionId, 'web.turn.completed');
        }
    }

    private applySessions = (
        sessions: HydratedSession[],
        options?: SessionApplyOptions,
        refreshMutationGeneration?: number,
    ) => {
        const incomingById = new Map<string, HydratedSession[]>();
        for (const session of sessions) {
            const incoming = incomingById.get(session.id);
            if (incoming) incoming.push(session);
            else incomingById.set(session.id, [session]);
        }

        const mergedSessions = [...incomingById.entries()].flatMap(([sessionId, incoming]) => {
            const deletedAfterRefresh = options?.replace
                && refreshMutationGeneration !== undefined
                && (this.sessionDeletionMutationGenerations.get(sessionId) ?? 0) > refreshMutationGeneration;
            if (deletedAfterRefresh) return [];

            const existing = storage.getState().sessions[sessionId];
            const merged = mergeHydratedSessions(existing ? [existing, ...incoming] : incoming);
            if (!options?.replace && existing && (merged === existing || (
                merged.seq === existing.seq && merged.updatedAt === existing.updatedAt
                && merged.lastMessageAt === existing.lastMessageAt
                && merged.lastUserMessageAt === existing.lastUserMessageAt
                && merged.active === existing.active && merged.activeAt === existing.activeAt
                && merged.thinking === existing.thinking && merged.thinkingAt === existing.thinkingAt
                && (merged.presence === undefined || merged.presence === existing.presence)
                && merged.createdAt === existing.createdAt
                && merged.metadataVersion === existing.metadataVersion
                && merged.agentStateVersion === existing.agentStateVersion
                && (merged.metadata === existing.metadata || JSON.stringify(merged.metadata) === JSON.stringify(existing.metadata))
                && (merged.agentState === existing.agentState || JSON.stringify(merged.agentState) === JSON.stringify(existing.agentState))
            ))) return [];
            return [merged];
        });

        // Foreground snapshots are often identical. Do not rebuild/sort every
        // sidebar list (or notify its subscribers) for an empty incremental merge.
        // An empty replacement still has meaning: it removes missing sessions.
        if (!options?.replace && mergedSessions.length === 0) return;

        if (options?.replace && refreshMutationGeneration !== undefined) {
            const incomingIds = new Set(mergedSessions.map((session) => session.id));
            for (const [sessionId, existing] of Object.entries(storage.getState().sessions)) {
                if (!incomingIds.has(sessionId)
                    && (this.sessionMutationGenerations.get(sessionId) ?? 0) > refreshMutationGeneration) {
                    mergedSessions.push(existing);
                }
            }
        }

        if (!options?.replace && mergedSessions.length > 0) {
            const mutationGeneration = ++this.sessionMutationGeneration;
            for (const session of mergedSessions) {
                this.sessionMutationGenerations.set(session.id, mutationGeneration);
            }
        }
        const removedSessionIds = options?.replace
            ? this.getSessionIdsMissingFromSnapshot(mergedSessions)
            : [];
        const active = storage.getState().getActiveSessions();
        for (const session of mergedSessions) this.trackPresence(session);
        storage.getState().applySessions(mergedSessions, options);
        for (const session of mergedSessions) this.persistSessionUserTime(session.id);
        for (const sessionId of removedSessionIds) {
            this.clearSessionRuntimeState(sessionId);
        }
        const newActive = storage.getState().getActiveSessions();
        this.applySessionDiff(active, newActive);
    }

    private pruneSessionDeletionTombstones(sessionIds?: readonly string[]) {
        let oldestRefresh = Infinity;
        for (const refresh of this.inFlightSessionRefreshes) {
            oldestRefresh = Math.min(oldestRefresh, refresh.mutationGeneration);
        }
        // A replay slice only visits its own IDs. Writer completion performs
        // the full sweep once, rather than once per ID in every replay slice.
        for (const sessionId of sessionIds ?? this.sessionDeletionMutationGenerations.keys()) {
            const generation = this.sessionDeletionMutationGenerations.get(sessionId);
            if (generation !== undefined && oldestRefresh >= generation) {
                this.sessionDeletionMutationGenerations.delete(sessionId);
            }
        }
    }

    private getSessionIdsMissingFromSnapshot(sessions: Array<{ id: string }>): string[] {
        const incomingIds = new Set(sessions.map((session) => session.id));
        return Object.keys(storage.getState().sessions).filter((sessionId) => !incomingIds.has(sessionId));
    }

    private clearSessionRuntimeState(sessionId: string) {
        this.clearPresenceDeadline(sessionId);
        const owner = this.sessionRouteOwnership.current();
        if (owner?.sessionId === sessionId) this.leaveSessionRoute(owner);
        // The loaded component's later cleanup no longer owns a deleted route.
        if (storage.getState().currentViewingSessionId === sessionId) {
            storage.getState().setCurrentViewingSession(null);
        }
        this.releaseSessionMessageCache(sessionId);
        this.acceptedLocalMessageReceipts.delete(sessionId);
        this.continuationDeliveries.delete(sessionId);
        this.continuationContextCleanups.delete(sessionId);
        this.forgetPortableContextSegment(sessionId);
        clearPortableForkRuntime(sessionId);
        this.continuationSendLocks.delete(sessionId);
        this.observedLocalMessageIds.delete(sessionId);
        this.encryption?.removeSessionEncryption(sessionId);
        gitStatusSync.clearForSession(sessionId);
        this.sendSync.delete(sessionId);
        this.pendingOutbox.delete(sessionId);
    }

    public removeSessionLocally = (sessionId: string): void => this.removeSessionsLocally([sessionId]);

    private removeSessionsLocally = (sessionIds: readonly string[]): void => {
        const ids = [...new Set(sessionIds)];
        if (!ids.length) return;
        const generation = ++this.sessionMutationGeneration;
        for (const id of ids) this.sessionDeletionMutationGenerations.set(id, generation);
        removeProjectSessionsFromCache(ids);
        let organization = storage.getState().settings.sidebarOrganization;
        const previousOrganization = organization;
        for (const id of ids) {
            void this.localHistory?.deleteSession(id);
            if (!this.localHistory && this.sessionWarmCacheAccountKey) invalidateLocalHistorySession(this.sessionWarmCacheAccountKey, id);
            organization = removeSidebarSession(organization, id);
        }
        if (organization !== previousOrganization) this.applySettings({ sidebarOrganization: organization });
        storage.getState().deleteSessions(ids);
        if (this.sessionWarmCacheAccountKey) removeSessionsFromWarmCache(this.sessionWarmCacheAccountKey, ids);
        for (const id of ids) this.clearSessionRuntimeState(id);
        this.pruneSessionDeletionTombstones(ids);
    };

    private applySessionDiff = (active: Session[], newActive: Session[]) => {
        let wasActive = new Set(active.map(s => s.id));
        let isActive = new Set(newActive.map(s => s.id));
        for (let s of active) {
            if (!isActive.has(s.id)) {
                voiceHooks.onSessionOffline(s.id, s.metadata ?? undefined);
            }
        }
        for (let s of newActive) {
            if (!wasActive.has(s.id)) {
                voiceHooks.onSessionOnline(s.id, s.metadata ?? undefined);
            }
        }
    }

}

// Global singleton instance
export const sync = new Sync();

//
// Init sequence
//

let isInitialized = false;
export async function syncCreate(credentials: AuthCredentials) {
    if (isInitialized) {
        console.warn('Sync already initialized: ignoring');
        return;
    }
    isInitialized = true;
    await syncInit(credentials, false);
}

export async function syncRestore(credentials: AuthCredentials) {
    if (isInitialized) {
        console.warn('Sync already initialized: ignoring');
        return;
    }
    isInitialized = true;
    await syncInit(credentials, true);
}

async function syncInit(credentials: AuthCredentials, restore: boolean) {

    // Initialize sync engine
    const secretKey = decodeBase64(credentials.secret, 'base64url');
    if (secretKey.length !== 32) {
        throw new Error(`Invalid secret key length: ${secretKey.length}, expected 32`);
    }
    const encryption = await Encryption.create(secretKey);

    // Initialize tracking
    initializeTracking(encryption.anonID);

    // Initialize socket connection
    const API_ENDPOINT = getServerUrl();
    apiSocket.initialize({ endpoint: API_ENDPOINT, token: credentials.token }, encryption);

    // Wire socket status to storage
    apiSocket.onStatusChange((status) => {
        storage.getState().setSocketStatus(status);
    });

    // Initialize sessions engine
    if (restore) {
        await sync.restore(credentials, encryption);
    } else {
        await sync.create(credentials, encryption);
    }
}
