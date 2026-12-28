import { isRetiredSession } from './retiredSessions';
import { create } from "zustand";
import { useShallow } from 'zustand/react/shallow'
import equal from 'fast-deep-equal'

function useDeepEqual<T>(selector: (state: StorageState) => T): (state: StorageState) => T {
    const prev = React.useRef<T>(undefined);
    return (state: StorageState) => {
        const next = selector(state);
        return equal(prev.current, next) ? prev.current! : (prev.current = next);
    };
}
import { Session, Machine, GitStatus, Metadata } from "./storageTypes";
import type { MachineHealthSnapshot } from '@slopus/happy-wire';
import { createSessionApplyBase, type SessionApplyOptions } from "./sessionApply";
import type { GitStatusFiles } from "./gitStatusFiles";
import type { ProjectFilesList } from "./projectFiles";
import { createReducer, reducer, ReducerState } from "./reducer/reducer";
import { Message } from "./typesMessage";
import { NormalizedMessage } from "./typesRaw";
import { isMachineOnline } from '@/utils/machineUtils';
import { getSessionName, getSessionSubtitle, getSessionAvatarId, resolveSessionState, type SessionState } from '@/utils/sessionUtils';
import { applySettings, Settings } from "./settings";
import { LocalSettings, applyLocalSettings } from "./localSettings";
import { Purchases, customerInfoToPurchases } from "./purchases";
import { Profile } from "./profile";
import { UserProfile, RelationshipUpdatedEvent } from "./friendTypes";
import { loadSettings, loadLocalSettings, saveLocalSettings, saveSettings, loadPurchases, savePurchases, loadProfile, saveProfile, loadSessionDrafts, saveSessionDrafts, loadSessionPermissionModes, saveSessionPermissionModes, loadSessionModelModes, saveSessionModelModes, loadSessionEffortLevels, saveSessionEffortLevels, loadSessionFastModes, saveSessionFastModes } from "./persistence";
import { collectPersistedSessionPermissionModes, resolveRestoredSessionPermissionMode } from './sessionPermissionModes';
import type { CustomerInfo } from './revenueCat/types';
import React from "react";
import { sync } from "./sync";
import { getCurrentRealtimeSessionId, getVoiceSession } from '@/realtime/RealtimeSession';
import { isMutableTool } from "@/components/tools/toolMutability";
import { DecryptedArtifact } from "./artifactTypes";
import { FeedItem } from "./feedTypes";
import { selectAgentSpaceSessions } from '@/utils/agentSpaceIdentity';
import { readSessionSnooze, sessionWakeTime } from './sessionSnooze';
import { isActivityDismissedAt, readSessionActivityDismissed } from './sessionActivityDismiss';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import {
    getDelegatedTaskMetadata,
    getParentDelegatedChildSummary,
    type DelegatedTaskSessionMetadata,
} from '@/utils/sessionDelegation';
import { compareSessionOrder, getSessionExecutionPriority } from '@/utils/sessionOrdering';
import { getSessionActivityTime, mergeLastMessageAt, compareSessionActivity } from '@/utils/sessionActivity';
import { projectConversationSessions, type ConversationSessionProjection } from './conversationSession';

// Debounce timer for realtimeMode changes
let realtimeModeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
const REALTIME_MODE_DEBOUNCE_MS = 150;

/**
 * Centralized session online state resolver
 * Returns either "online" (string) or a timestamp (number) for last seen
 */
function resolveSessionOnlineState(session: { active: boolean; activeAt: number }): "online" | number {
    // Session is online if the active flag is true
    return session.active ? "online" : session.activeAt;
}

/**
 * Checks if a session should be shown in the active sessions group
 */
function isSessionActive(session: { active: boolean; activeAt: number }): boolean {
    // Use the active flag directly, no timeout checks
    return session.active;
}

// Known entitlement IDs
export type KnownEntitlements = 'pro';

interface SessionMessages {
    messages: Message[];
    messagesMap: Record<string, Message>;
    reducerState: ReducerState;
    isLoaded: boolean;
    // Latest verified tail/projection commit, distinct from received socket seq.
    // Undefined until a page establishes the starting point; not a disk cursor.
    latestAppliedSeq?: number;
    // True when the server reported more older messages exist beyond the
    // oldest one we currently have. Drives the "load older" affordance in
    // the chat list. Defaults to false until the initial fetch resolves —
    // the UI must not show a stale paginate-up spinner before that.
    hasMoreOlder: boolean;
    // A native page containing only grouped/hidden tools can advance without
    // changing the visible messages or firing another content-size event.
    olderBeforeSeq?: number | null;
    // True while a backward (older-history) page is in flight. Used by the
    // chat list to render a loading footer at the top of the inverted list
    // and to suppress duplicate triggers from FlatList onEndReached.
    isLoadingOlder: boolean;
    hasMoreNewer?: boolean;
    isLoadingNewer?: boolean;
    isAtLatest?: boolean;
    // Only a current route operation that has committed a verified latest page
    // may authorize the critical-path latest-paint marker.
    latestVerifiedOwnerEpoch?: number | null;
    olderError?: string | null;
    newerError?: string | null;
}

// Machine type is now imported from storageTypes - represents persisted machine data

// Lightweight summary of an unpromoted side chat tucked under its parent sidebar row.
export interface SessionSideChatSummary {
    id: string;
    name: string;
    state: SessionState;
    isConnected: boolean;
    hasUnread: boolean;
    createdAt?: number;
}

// Display-only row data — all primitives, cheap to deep-equal
export interface SessionRowData {
    id: string;
    /** Actual worker behind a stable logical chat row. */
    executionSessionId?: string;
    conversationSessionIds?: readonly string[];
    name: string;
    subtitle: string;
    application?: Metadata['application'];
    sideChat?: Metadata['sideChat'];
    /** Normalized delegated worker ownership metadata (`metadata.delegatedTask`). */
    delegatedTask?: DelegatedTaskSessionMetadata;
    /** Delegated child session IDs declared on this parent's delegation snapshot. */
    delegatedChildSessionIds?: readonly string[];
    /** Delegated child session IDs whose task is currently waiting for human input. */
    delegatedInputChildSessionIds?: readonly string[];
    /** Delegated child session IDs whose task is currently interrupted. */
    delegatedInterruptedChildSessionIds?: readonly string[];
    /** Count of unpromoted ephemeral side chats attached to this parent row. */
    sideChatCount?: number;
    /** Unpromoted ephemeral side chats tucked under this parent row, sorted oldest-first. */
    sideChats?: readonly SessionSideChatSummary[];
    /** Resolved parent root session ID when this top-level row is a promoted side chat. */
    sideChatParentId?: string;
    /** Resolved parent session title (or originTitle fallback) when this top-level row is a promoted side chat. */
    sideChatParentName?: string;
    avatarId: string;
    flavor: string | null;
    state: SessionState;
    isConnected: boolean;
    // Presence only; never used for conversation ordering.
    activeAt?: number;
    // Last message time (or creation for empty conversations).
    activityAt?: number;
    lastUserMessageAt?: number | null;
    executionPriority?: number;
    createdAt?: number;
    updatedAt?: number;
    hasDraft: boolean;
    active: boolean;
    archived: boolean;
    snoozeUntil?: number | null;
    machineId: string | null;
    path: string | null;
    homeDir: string | null;
    happyHomeDir?: string | null;
    completedTodosCount: number;
    totalTodosCount: number;
    hasUnread: boolean;
    hasDecisionGate?: boolean;
    failedDismissed?: boolean;
    disconnectedDismissed?: boolean;
}

export function buildSessionRowData(session: ConversationSessionProjection, unreadSessionIds?: Set<string>): SessionRowData {
    const resolved = resolveSessionState(session);
    const hasDecisionGate = Boolean(session.metadata?.delegationGovernanceV1?.tasks?.some(task => task.awaitingDecision));
    const dismissed = readSessionActivityDismissed(session.metadata);
    const failAt = session.agentState?.turnStatus?.updatedAt || session.activeAt || session.updatedAt;
    const failedDismissed = resolved.state === 'failed' && isActivityDismissedAt(dismissed, failAt);
    const execRunningAt = Math.max(
        session.agentState?.turnStatus?.updatedAt ?? 0,
        session.lastMessageAt ?? 0,
        session.thinkingAt ?? 0,
        session.activeAt ?? 0,
    );
    const runningAt = execRunningAt > 0 ? execRunningAt : session.updatedAt;
    const disconnectedDismissed = !resolved.isConnected && isActivityDismissedAt(dismissed, runningAt);
    const delegatedTask = getDelegatedTaskMetadata(session.metadata);
    const delegatedChildren = getParentDelegatedChildSummary(session);

    return {
        id: session.id,
        ...(session.executionSessionId ? { executionSessionId: session.executionSessionId } : {}),
        ...(session.conversationSessionIds ? { conversationSessionIds: session.conversationSessionIds } : {}),
        application: session.metadata?.application,
        ...(session.metadata?.sideChat ? { sideChat: session.metadata.sideChat } : {}),
        ...(delegatedTask ? { delegatedTask } : {}),
        ...(delegatedChildren.childSessionIds ? { delegatedChildSessionIds: delegatedChildren.childSessionIds } : {}),
        ...(delegatedChildren.inputChildSessionIds ? { delegatedInputChildSessionIds: delegatedChildren.inputChildSessionIds } : {}),
        ...(delegatedChildren.interruptedChildSessionIds ? { delegatedInterruptedChildSessionIds: delegatedChildren.interruptedChildSessionIds } : {}),
        name: getSessionName(session),
        subtitle: getSessionSubtitle(session),
        avatarId: getSessionAvatarId(session),
        flavor: session.metadata?.flavor ?? null,
        state: resolved.state,
        isConnected: resolved.isConnected,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        activityAt: getSessionActivityTime(session),
        lastUserMessageAt: session.lastUserMessageAt,
        executionPriority: getSessionExecutionPriority(session),
        ...(!resolved.isConnected && { activeAt: session.activeAt }),
        hasDraft: !!session.draft,
        active: session.active,
        archived: isSessionArchived(session),
        machineId: session.metadata?.machineId ?? null,
        path: session.metadata?.path ?? null,
        homeDir: session.metadata?.homeDir ?? null,
        happyHomeDir: session.metadata?.happyHomeDir ?? null,
        completedTodosCount: session.todos?.filter(todo => todo.status === 'completed').length ?? 0,
        totalTodosCount: session.todos?.length ?? 0,
        hasUnread: (session.conversationSessionIds ?? [session.id]).some(id => unreadSessionIds?.has(id) === true),
        ...(hasDecisionGate ? { hasDecisionGate: true } : {}),
        ...(failedDismissed ? { failedDismissed: true } : {}),
        ...(disconnectedDismissed ? { disconnectedDismissed: true } : {}),
    };
}

// Unified list item type for SessionsList component
export type SessionListViewItem =
    | { type: 'header'; title: string }
    | { type: 'active-sessions'; sessions: SessionRowData[] }
    | { type: 'archive-toggle'; hidden: boolean }
    | { type: 'project-group'; displayPath: string; machine: Machine }
    | { type: 'session'; session: SessionRowData };

// Legacy type for backward compatibility - to be removed
export type SessionListItem = string | Session;

interface StorageState {
    settings: Settings;
    settingsVersion: number | null;
    localSettings: LocalSettings;
    purchases: Purchases;
    profile: Profile;
    sessions: Record<string, Session>;
    pendingMessageSessionIds: Set<string>;
    sessionsData: SessionListItem[] | null;  // Legacy - to be removed
    sessionListViewData: SessionListViewItem[] | null;
    sessionMessages: Record<string, SessionMessages>;
    pathGitStatus: Record<string, GitStatus | null>;        // keyed by "machineId:path"
    pathGitStatusFiles: Record<string, GitStatusFiles | null>; // keyed by "machineId:path"
    pathProjectFiles: Record<string, ProjectFilesList | null>;  // keyed by "machineId:path"
    sessionFileCache: Record<string, Record<string, { content: string | null; diff: string | null; isBinary: boolean; cachedAt: number }>>;
    machines: Record<string, Machine>;
    machineHealthById: Record<string, MachineHealthSnapshot>;
    machinesStatus: 'loading' | 'ready' | 'error';
    setMachinesStatus: (status: 'loading' | 'ready' | 'error') => void;
    applyMachineHealth: (updates: Record<string, MachineHealthSnapshot>) => void;
    artifacts: Record<string, DecryptedArtifact>;  // New artifacts storage
    friends: Record<string, UserProfile>;  // All relationships (friends, pending, requested, etc.)
    users: Record<string, UserProfile | null>;  // Global user cache, null = 404/failed fetch
    feedItems: FeedItem[];  // Simple list of feed items
    feedHead: string | null;  // Newest cursor
    feedTail: string | null;  // Oldest cursor
    feedHasMore: boolean;
    feedLoaded: boolean;  // True after initial feed fetch
    friendsLoaded: boolean;  // True after initial friends fetch
    realtimeStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
    realtimeMode: 'idle' | 'agent-speaking' | 'user-speaking';
    voiceSessionGeneration: number;
    socketStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
    socketLastConnectedAt: number | null;
    socketLastDisconnectedAt: number | null;
    isDataReady: boolean;
    nativeUpdateStatus: { available: boolean; updateUrl?: string } | null;
    applySessions: (sessions: (Omit<Session, 'presence'> & { presence?: "online" | number })[], options?: SessionApplyOptions) => void;
    applyMachines: (machines: Machine[], replace?: boolean) => void;
    deleteMachine: (machineId: string) => void;
    applyLoaded: () => void;
    applyReady: () => void;
    applyMessages: (sessionId: string, messages: NormalizedMessage[], latestAppliedSeq?: number) => { changed: string[], hasReadyEvent: boolean };
    applyMessagesLoaded: (sessionId: string) => void;
    applyOlderMessagesPagination: (sessionId: string, info: { hasMore: boolean; beforeSeq?: number | null }) => void;
    applyOlderMessagesLoading: (sessionId: string, isLoading: boolean) => void;
    applySettings: (settings: Settings, version: number) => void;
    applySettingsLocal: (settings: Partial<Settings>) => void;
    applyLocalSettings: (settings: Partial<LocalSettings>) => void;
    updateLocalSettings: (updater: (settings: LocalSettings) => Partial<LocalSettings>) => void;
    applyPurchases: (customerInfo: CustomerInfo) => void;
    applyProfile: (profile: Profile) => void;
    applyGitStatus: (pathKey: string, status: GitStatus | null) => void;
    applyGitStatusFiles: (pathKey: string, files: GitStatusFiles | null) => void;
    applyProjectFiles: (pathKey: string, files: ProjectFilesList | null) => void;
    getSessionPathKey: (sessionId: string) => string | null;
    applyFileCache: (sessionId: string, filePath: string, content: string | null, diff: string | null, isBinary: boolean) => void;
    applyNativeUpdateStatus: (status: { available: boolean; updateUrl?: string } | null) => void;
    isMutableToolCall: (sessionId: string, callId: string) => boolean;
    setRealtimeStatus: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => void;
    setRealtimeMode: (mode: 'idle' | 'agent-speaking' | 'user-speaking', immediate?: boolean) => void;
    clearRealtimeModeDebounce: () => void;
    incrementVoiceSessionGeneration: () => void;
    setSocketStatus: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => void;
    getActiveSessions: () => Session[];
    updateSessionDraft: (sessionId: string, draft: string | null) => void;
    applyPendingMessageSessions: (sessionIds: Set<string>) => void;
    updateSessionPermissionMode: (sessionId: string, mode: string | null) => void;
    updateSessionModelMode: (sessionId: string, mode: string | null) => void;
    updateSessionEffortLevel: (sessionId: string, level: string | null) => void;
    updateSessionFastMode: (sessionId: string, enabled: boolean) => void;
    resetSessionAgentOverrides: (sessionId: string) => void;
    // Artifact methods
    applyArtifacts: (artifacts: DecryptedArtifact[]) => void;
    addArtifact: (artifact: DecryptedArtifact) => void;
    updateArtifact: (artifact: DecryptedArtifact) => void;
    deleteArtifact: (artifactId: string) => void;
    deleteSession: (sessionId: string) => void;
    deleteSessions: (sessionIds: readonly string[]) => void;
    // Friend management methods
    applyFriends: (friends: UserProfile[]) => void;
    applyRelationshipUpdate: (event: RelationshipUpdatedEvent) => void;
    getFriend: (userId: string) => UserProfile | undefined;
    getAcceptedFriends: () => UserProfile[];
    // User cache methods
    applyUsers: (users: Record<string, UserProfile | null>) => void;
    getUser: (userId: string) => UserProfile | null | undefined;
    // Feed methods
    applyFeedItems: (items: FeedItem[]) => void;
    clearFeed: () => void;
    // Unread session tracking (memory-only)
    unreadSessionIds: Set<string>;
    /** One-shot per-session flag set by realtime silent-noop observation; consumed on next idle transition without clearing pre-existing unread. */
    suppressNextIdleUnreadSessionIds: Set<string>;
    currentViewingSessionId: string | null;
    /** Session ID whose primary route is mounted but visually hidden (e.g. another split pane maximized), so completions still mark unread (V3R2-P2-7). */
    hiddenViewingSessionId: string | null;
    markSessionRead: (sessionId: string) => void;
    markSessionUnread: (sessionId: string) => void;
    markRealtimeBotMilestoneUnread: (sessionId: string) => void;
    setSessionSuppressNextIdleUnread: (sessionId: string, suppress: boolean) => void;
    setCurrentViewingSession: (sessionId: string | null) => void;
    setViewingSessionVisible: (sessionId: string, visible: boolean) => void;
}

// Helper function to build unified list view data from sessions and machines
function buildSessionListViewData(
    sessions: Record<string, Session>,
    unreadSessionIds?: Set<string>,
    previous?: Pick<StorageState, 'sessionListViewData' | 'sessions'>,
): SessionListViewItem[] {
    // Explicit lifecycle archives and completed application turns share archive
    // membership. Transport presence alone never implies an archive.
    const regularSessions: ConversationSessionProjection[] = [];
    const archivedSessions: ConversationSessionProjection[] = [];

    projectConversationSessions(sessions).forEach(session => {
        if (isRetiredSession(session)) return;
        if (isSessionArchived(session)) {
            archivedSessions.push(session);
        } else {
            regularSessions.push(session);
        }
    });

    // Presence and metadata writes do not change conversation recency.
    regularSessions.sort(compareSessionOrder);
    archivedSessions.sort(compareSessionActivity);

    // Build unified list view data
    const listData: SessionListViewItem[] = [];

    // Add active sessions as a single item at the top (if any)
    if (regularSessions.length > 0) {
        // Keep unchanged props stable even when an online worker changes
        // position. A logical conversation may depend on multiple workers,
        // so always recompute it before comparing its display data.
        const prior = previous?.sessionListViewData?.[0];
        const rows = prior?.type === 'active-sessions' ? prior.sessions : [];
        const byId = new Map(rows.map(row => [row.id, row]));
        const next = regularSessions.map(session => {
            const old = byId.get(session.id);
            if (old && !old.conversationSessionIds && previous?.sessions[session.id] === session
                && old.hasUnread === !!unreadSessionIds?.has(session.id)) return old;
            const row = buildSessionRowData(session, unreadSessionIds);
            const snooze = readSessionSnooze(sessions[session.id].metadata);
            if (snooze) row.snoozeUntil = sessionWakeTime(snooze, session);
            return old && equal(old, row) ? old : row;
        });
        listData.push(prior?.type === 'active-sessions' && rows.length === next.length
            && rows.every((row, index) => row === next[index])
            ? prior : { type: 'active-sessions', sessions: next });
    }

    // Group inactive sessions by date
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);

    let currentDateGroup: ConversationSessionProjection[] = [];
    let currentDateString: string | null = null;

    for (const session of archivedSessions) {
        const sessionDate = new Date(getSessionActivityTime(session));
        const dateString = sessionDate.toDateString();

        if (currentDateString !== dateString) {
            // Process previous group
            if (currentDateGroup.length > 0 && currentDateString) {
                const groupDate = new Date(currentDateString);
                const sessionDateOnly = new Date(groupDate.getFullYear(), groupDate.getMonth(), groupDate.getDate());

                let headerTitle: string;
                if (sessionDateOnly.getTime() === today.getTime()) {
                    headerTitle = 'Today';
                } else if (sessionDateOnly.getTime() === yesterday.getTime()) {
                    headerTitle = 'Yesterday';
                } else {
                    const diffTime = today.getTime() - sessionDateOnly.getTime();
                    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
                    headerTitle = `${diffDays} days ago`;
                }

                listData.push({ type: 'header', title: headerTitle });
                currentDateGroup.forEach(sess => {
                    listData.push({ type: 'session', session: buildSessionRowData(sess, unreadSessionIds) });
                });
            }

            // Start new group
            currentDateString = dateString;
            currentDateGroup = [session];
        } else {
            currentDateGroup.push(session);
        }
    }

    // Process final group
    if (currentDateGroup.length > 0 && currentDateString) {
        const groupDate = new Date(currentDateString);
        const sessionDateOnly = new Date(groupDate.getFullYear(), groupDate.getMonth(), groupDate.getDate());

        let headerTitle: string;
        if (sessionDateOnly.getTime() === today.getTime()) {
            headerTitle = 'Today';
        } else if (sessionDateOnly.getTime() === yesterday.getTime()) {
            headerTitle = 'Yesterday';
        } else {
            const diffTime = today.getTime() - sessionDateOnly.getTime();
            const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
            headerTitle = `${diffDays} days ago`;
        }

        listData.push({ type: 'header', title: headerTitle });
        currentDateGroup.forEach(sess => {
            listData.push({ type: 'session', session: buildSessionRowData(sess, unreadSessionIds) });
        });
    }

    return listData;
}

function conversationReadSessionIds(sessions: Record<string, Session>, sessionId: string): readonly string[] {
    const row = projectConversationSessions(sessions).find(session => session.id === sessionId
        || session.executionSessionId === sessionId || session.conversationSessionIds?.includes(sessionId));
    return row?.conversationSessionIds ?? [sessionId];
}

export const storage = create<StorageState>()((set, get) => {
    let { settings, version } = loadSettings();
    let localSettings = loadLocalSettings();
    let purchases = loadPurchases();
    let profile = loadProfile();
    let sessionDrafts = loadSessionDrafts();
    let sessionPermissionModes = loadSessionPermissionModes();
    let sessionModelModes = loadSessionModelModes();
    let sessionFastModes = loadSessionFastModes();
    let sessionEffortLevels = loadSessionEffortLevels();
    return {
        settings,
        settingsVersion: version,
        localSettings,
        purchases,
        profile,
        sessions: {},
        pendingMessageSessionIds: new Set<string>(),
        machines: {},
        machineHealthById: {},
        machinesStatus: 'loading',
        setMachinesStatus: (machinesStatus) => set({ machinesStatus }),
        applyMachineHealth: (updates) => set((state) => {
            const entries = Object.entries(updates);
            if (entries.length === 0) return state;
            let next: Record<string, MachineHealthSnapshot> | null = null;
            for (const [machineId, snapshot] of entries) {
                const prev = state.machineHealthById[machineId];
                if (prev && prev.sampledAt >= snapshot.sampledAt) continue;
                if (!next) next = { ...state.machineHealthById };
                next[machineId] = snapshot;
            }
            return next ? { ...state, machineHealthById: next } : state;
        }),
        artifacts: {},  // Initialize artifacts
        friends: {},  // Initialize relationships cache
        users: {},  // Initialize global user cache
        feedItems: [],  // Initialize feed items list
        feedHead: null,
        feedTail: null,
        feedHasMore: false,
        feedLoaded: false,  // Initialize as false
        friendsLoaded: false,  // Initialize as false
        sessionsData: null,  // Legacy - to be removed
        sessionListViewData: null,
        sessionMessages: {},
        pathGitStatus: {},
        pathGitStatusFiles: {},
        pathProjectFiles: {},
        sessionFileCache: {},
        realtimeStatus: 'disconnected',
        realtimeMode: 'idle',
        voiceSessionGeneration: 0,
        socketStatus: 'disconnected',
        socketLastConnectedAt: null,
        socketLastDisconnectedAt: null,
        isDataReady: false,
        nativeUpdateStatus: null,
        unreadSessionIds: new Set<string>(),
        suppressNextIdleUnreadSessionIds: new Set<string>(),
        currentViewingSessionId: null,
        hiddenViewingSessionId: null,
        isMutableToolCall: (sessionId: string, callId: string) => {
            const sessionMessages = get().sessionMessages[sessionId];
            if (!sessionMessages) {
                return true;
            }
            const toolCall = sessionMessages.reducerState.toolIdToMessageId.get(callId);
            if (!toolCall) {
                return true;
            }
            const toolCallMessage = sessionMessages.messagesMap[toolCall];
            if (!toolCallMessage || toolCallMessage.kind !== 'tool-call') {
                return true;
            }
            return toolCallMessage.tool?.name ? isMutableTool(toolCallMessage.tool?.name) : true;
        },
        getActiveSessions: () => {
            const state = get();
            return Object.values(state.sessions).filter(s => s.active);
        },
        applySessions: (sessions: (Omit<Session, 'presence'> & { presence?: "online" | number })[], options?: SessionApplyOptions) => set((state) => {
            // Each page can introduce sessions for the first time. Persistence
            // also contains sessions that have not arrived in this process yet.
            const needsRestore = sessions.some(session => !state.sessions[session.id]);
            const savedDrafts = needsRestore ? loadSessionDrafts() : null;
            const savedPermissionModes = needsRestore ? loadSessionPermissionModes() : null;
            const savedModelModes = needsRestore ? loadSessionModelModes() : null;
            const savedEffortLevels = needsRestore ? loadSessionEffortLevels() : null;
            const savedFastModes = needsRestore ? loadSessionFastModes() : null;

            const incomingSessionIds = new Set(sessions.map((session) => session.id));
            const { sessions: mergedSessions, removedIds } = createSessionApplyBase(
                state.sessions,
                incomingSessionIds,
                options,
            );
            const removedIdSet = removedIds.length > 0 ? new Set(removedIds) : null;
            if (removedIdSet) {
                sessionDrafts = Object.fromEntries(Object.entries(loadSessionDrafts()).filter(([id]) => !removedIdSet.has(id)));
                saveSessionDrafts(sessionDrafts);
                sessionPermissionModes = Object.fromEntries(Object.entries(loadSessionPermissionModes()).filter(([id]) => !removedIdSet.has(id)));
                saveSessionPermissionModes(sessionPermissionModes);
                sessionModelModes = Object.fromEntries(Object.entries(loadSessionModelModes()).filter(([id]) => !removedIdSet.has(id)));
                saveSessionModelModes(sessionModelModes);
                sessionEffortLevels = Object.fromEntries(Object.entries(loadSessionEffortLevels()).filter(([id]) => !removedIdSet.has(id)));
                saveSessionEffortLevels(sessionEffortLevels);
            }

            // Update sessions with calculated presence using centralized resolver
            sessions.forEach(session => {
                // Use centralized resolver for consistent state management
                const presence = resolveSessionOnlineState(session);

                // Preserve explicit local overrides if they exist, or load from
                // saved data. Missing/null means "no user override"; the UI and
                // CLI resolve code defaults later.
                const existingSession = state.sessions[session.id];
                const existingDraft = existingSession?.draft;
                const savedDraft = savedDrafts?.[session.id];
                const resolvedPermissionMode = resolveRestoredSessionPermissionMode({
                    existingPermissionMode: state.sessions[session.id]?.permissionMode ?? null,
                    savedPermissionMode: savedPermissionModes?.[session.id] ?? null,
                    incomingPermissionMode: session.permissionMode ?? null,
                });

                // Restore model mode / effort level from MMKV on first load — server
                // does not sync these, and they used to reset on every app restart (#1028).
                const savedModelMode = savedModelModes?.[session.id] ?? null;
                const existingModelModeRaw = state.sessions[session.id]?.modelMode ?? null;
                const existingModelMode = existingModelModeRaw === 'default' && savedModelMode !== 'default'
                    ? null
                    : existingModelModeRaw;
                const resolvedModelMode = existingModelMode ?? savedModelMode ?? session.modelMode ?? null;
                const existingEffortLevel = state.sessions[session.id]?.effortLevel ?? null;
                const resolvedEffortLevel = existingEffortLevel ?? savedEffortLevels?.[session.id] ?? session.effortLevel ?? null;
                const resolvedFastMode = existingSession ? existingSession.fastMode ?? null : savedFastModes?.[session.id] ?? null;

                mergedSessions[session.id] = {
                    ...session,
                    lastMessageAt: mergeLastMessageAt(existingSession?.lastMessageAt, session.lastMessageAt),
                    lastUserMessageAt: mergeLastMessageAt(existingSession?.lastUserMessageAt, mergeLastMessageAt(session.lastUserMessageAt, session.metadata?.lastUserMessageAt)),
                    presence,
                    draft: existingSession ? existingDraft ?? null : savedDraft ?? session.draft ?? null,
                    hasPendingLocalMessages: state.pendingMessageSessionIds.has(session.id),
                    permissionMode: existingSession ? existingSession.permissionMode ?? null : resolvedPermissionMode,
                    modelMode: existingSession ? existingSession.modelMode ?? null : resolvedModelMode,
                    effortLevel: existingSession ? existingSession.effortLevel ?? null : resolvedEffortLevel,
                    fastMode: resolvedFastMode,
                };
            });

            // Separate active and inactive sessions
            const activeSessions: Session[] = [];
            const inactiveSessions: Session[] = [];

            // Process all sessions from merged set
            Object.values(mergedSessions).forEach(session => {
                if (isRetiredSession(session)) return;
                if (isSessionActive(session)) {
                    activeSessions.push(session);
                } else {
                    inactiveSessions.push(session);
                }
            });

            // Keep legacy consumers aligned with the primary list's activity ordering.
            activeSessions.sort(compareSessionOrder);
            inactiveSessions.sort(compareSessionOrder);

            // Build flat list data for FlashList
            const listData: SessionListItem[] = [];

            if (activeSessions.length > 0) {
                listData.push('online');
                listData.push(...activeSessions);
            }

            // Legacy sessionsData - to be removed
            // Machines are now integrated into sessionListViewData

            if (inactiveSessions.length > 0) {
                listData.push('offline');
                listData.push(...inactiveSessions);
            }

            // console.log(`📊 Storage: applySessions called with ${sessions.length} sessions, active: ${activeSessions.length}, inactive: ${inactiveSessions.length}`);

            // Process AgentState updates for sessions that already have messages loaded
            let updatedSessionMessages = state.sessionMessages;
            let sessionMessagesCloned = false;
            const ensureMutableSessionMessages = () => {
                if (!sessionMessagesCloned) {
                    updatedSessionMessages = { ...state.sessionMessages };
                    sessionMessagesCloned = true;
                }
                return updatedSessionMessages;
            };
            const updatedSessionFileCache = removedIdSet ? { ...state.sessionFileCache } : state.sessionFileCache;
            let unreadSessionIds = state.unreadSessionIds;
            if (removedIdSet) {
                for (const sessionId of removedIdSet) {
                    if (sessionId in updatedSessionMessages) {
                        delete ensureMutableSessionMessages()[sessionId];
                    }
                    delete updatedSessionFileCache[sessionId];
                }
                const nextUnreadSessionIds = new Set<string>();
                for (const sessionId of unreadSessionIds) {
                    if (!removedIdSet.has(sessionId)) {
                        nextUnreadSessionIds.add(sessionId);
                    }
                }
                unreadSessionIds = nextUnreadSessionIds;
            }

            sessions.forEach(session => {
                const oldSession = state.sessions[session.id];
                const newSession = mergedSessions[session.id];

                // Check if sessionMessages exists AND agentStateVersion is newer
                const existingSessionMessages = updatedSessionMessages[session.id];
                if (existingSessionMessages && existingSessionMessages.isAtLatest !== false && newSession.agentState &&
                    (!oldSession || newSession.agentStateVersion > (oldSession.agentStateVersion || 0))) {

                    // Check for NEW permission requests before processing
                    const currentRealtimeSessionId = getCurrentRealtimeSessionId();
                    const voiceSession = getVoiceSession();

                    // console.log('[REALTIME DEBUG] Permission check:', {
                    //     currentRealtimeSessionId,
                    //     sessionId: session.id,
                    //     match: currentRealtimeSessionId === session.id,
                    //     hasVoiceSession: !!voiceSession,
                    //     oldRequests: Object.keys(oldSession?.agentState?.requests || {}),
                    //     newRequests: Object.keys(newSession.agentState?.requests || {})
                    // });

                    if (currentRealtimeSessionId === session.id && voiceSession) {
                        const oldRequests = oldSession?.agentState?.requests || {};
                        const newRequests = newSession.agentState?.requests || {};

                        // Find NEW permission requests only
                        for (const [requestId, request] of Object.entries(newRequests)) {
                            if (!oldRequests[requestId]) {
                                // This is a NEW permission request
                                const toolName = request.tool;
                                // console.log('[REALTIME DEBUG] Sending permission notification for:', toolName);
                                voiceSession.sendTextMessage(
                                    `Claude is requesting permission to use the ${toolName} tool`
                                );
                            }
                        }
                    }

                    // Process new AgentState through reducer
                    const reducerResult = reducer(existingSessionMessages.reducerState, [], newSession.agentState);
                    const processedMessages = reducerResult.messages;

                    // Always update the session messages, even if no new messages were created
                    // This ensures the reducer state is updated with the new AgentState
                    const mergedMessagesMap = { ...existingSessionMessages.messagesMap };
                    processedMessages.forEach(message => {
                        mergedMessagesMap[message.id] = message;
                    });

                    const messagesArray = Object.values(mergedMessagesMap)
                        .sort((a, b) => b.createdAt - a.createdAt);

                    ensureMutableSessionMessages()[session.id] = {
                        ...existingSessionMessages,
                        messages: messagesArray,
                        messagesMap: mergedMessagesMap,
                        reducerState: existingSessionMessages.reducerState, // The reducer modifies state in-place, so this has the updates
                        isLoaded: existingSessionMessages.isLoaded,
                        hasMoreOlder: existingSessionMessages.hasMoreOlder,
                        isLoadingOlder: existingSessionMessages.isLoadingOlder
                    };

                    // IMPORTANT: Copy latestUsage from reducerState to Session for immediate availability
                    if (existingSessionMessages.reducerState.latestUsage) {
                        mergedSessions[session.id] = {
                            ...mergedSessions[session.id],
                            latestUsage: { ...existingSessionMessages.reducerState.latestUsage }
                        };
                    }
                }
            });

            // Track unread: detect when agent finishes all work for a request.
            // "Was active" = thinking or had pending permission requests.
            // "Now idle" = online, not thinking, no pending permissions.
            let suppressNextIdleUnreadSessionIds = state.suppressNextIdleUnreadSessionIds;
            sessions.forEach(session => {
                const oldSession = state.sessions[session.id];
                if (!oldSession) return;
                const wasActive = oldSession.thinking === true
                    || (oldSession.agentState?.requests && Object.keys(oldSession.agentState.requests).length > 0);
                const newSession = mergedSessions[session.id];
                if (!newSession || !wasActive) return;
                const isNowIdle = newSession.thinking !== true
                    && newSession.presence === 'online'
                    && (!newSession.agentState?.requests || Object.keys(newSession.agentState.requests).length === 0);
                if (!isNowIdle) return;
                const suppressIdleUnread = suppressNextIdleUnreadSessionIds.has(session.id);
                if (suppressIdleUnread) {
                    suppressNextIdleUnreadSessionIds = new Set(suppressNextIdleUnreadSessionIds);
                    suppressNextIdleUnreadSessionIds.delete(session.id);
                    // One-shot suppression for a quiet [PAWS_SILENT_NOOP] turn; never removes pre-existing unread.
                    return;
                }
                const isActivelyViewed = state.currentViewingSessionId === session.id
                    && state.hiddenViewingSessionId !== session.id;
                if (!isActivelyViewed) {
                    if (!unreadSessionIds.has(session.id)) {
                        unreadSessionIds = new Set(unreadSessionIds);
                        unreadSessionIds.add(session.id);
                    }
                }
            });

            // Build new unified list view data
            const sessionListViewData = buildSessionListViewData(
                mergedSessions,
                unreadSessionIds,
                state,
            );

            return {
                ...state,
                sessions: mergedSessions,
                sessionsData: listData,  // Legacy - to be removed
                sessionListViewData,
                sessionMessages: updatedSessionMessages,
                sessionFileCache: updatedSessionFileCache,
                unreadSessionIds,
                suppressNextIdleUnreadSessionIds,
            };
        }),
        applyLoaded: () => set((state) => {
            const result = {
                ...state,
                sessionsData: []
            };
            return result;
        }),
        applyReady: () => set((state) => ({
            ...state,
            isDataReady: true
        })),
        applyMessages: (sessionId: string, messages: NormalizedMessage[], latestAppliedSeq?: number) => {
            let changed = new Set<string>();
            let hasReadyEvent = false;
            let latestReadyEventAt: number | null = null;

            // Track plan mode transitions through the batch in order.
            // Set true on EnterPlanMode, false on ExitPlanMode. The final value
            // tells us whether the batch ends with an unresolved plan entry.
            // This prevents history replays (which contain both Enter + Exit) from
            // re-triggering plan mode, while still catching real-time EnterPlanMode.
            let shouldEnterPlanMode = false;
            for (const msg of messages) {
                if (msg.role === 'event' && msg.content.type === 'ready') {
                    latestReadyEventAt = Math.max(latestReadyEventAt ?? 0, msg.createdAt);
                }

                if (msg.role === 'agent') {
                    for (const c of msg.content) {
                        if (c.type === 'tool-call') {
                            if (c.name === 'EnterPlanMode' || c.name === 'enter_plan_mode') {
                                shouldEnterPlanMode = true;
                            } else if (c.name === 'ExitPlanMode' || c.name === 'exit_plan_mode') {
                                shouldEnterPlanMode = false;
                            }
                        }
                    }
                }
            }

            set((state) => {

                // Resolve session messages state
                const existingSession: SessionMessages = state.sessionMessages[sessionId] || {
                    messages: [],
                    messagesMap: {},
                    reducerState: createReducer(),
                    isLoaded: false,
                    hasMoreOlder: false,
                    isLoadingOlder: false
                };

                // Get the session's agentState if available
                const session = state.sessions[sessionId];
                const agentState = session?.agentState;

                // Messages are already normalized, no need to process them again
                const normalizedMessages = messages;

                // Run reducer with agentState
                const reducerResult = reducer(existingSession.reducerState, normalizedMessages, agentState);
                const processedMessages = reducerResult.messages;
                for (let message of processedMessages) {
                    changed.add(message.id);
                }
                if (reducerResult.hasReadyEvent) {
                    hasReadyEvent = true;
                }

                // Merge messages
                const mergedMessagesMap = { ...existingSession.messagesMap };
                processedMessages.forEach(message => {
                    mergedMessagesMap[message.id] = message;
                });

                // Convert to array and sort by createdAt
                const messagesArray = Object.values(mergedMessagesMap)
                    .sort((a, b) => b.createdAt - a.createdAt);

                // Update session with todos and latestUsage only when values actually changed,
                // so normal messages do not churn state.sessions references and re-render session lists.
                let updatedSessions = state.sessions;
                const shouldClearThinking = !!session
                    && session.thinking === true
                    && hasReadyEvent
                    && latestReadyEventAt !== null
                    && latestReadyEventAt >= session.thinkingAt;
                const todosChanged = !!session
                    && reducerResult.todos !== undefined
                    && !sameTodos(session.todos, reducerResult.todos);
                const latestUsageChanged = !!session
                    && !!existingSession.reducerState.latestUsage
                    && !sameLatestUsage(session.latestUsage, existingSession.reducerState.latestUsage);
                const permissionModeChanged = !!session
                    && shouldEnterPlanMode
                    && session.permissionMode !== 'plan';
                const needsUpdate = !!session && (todosChanged || latestUsageChanged || permissionModeChanged || shouldClearThinking);

                if (needsUpdate) {
                    updatedSessions = {
                        ...state.sessions,
                        [sessionId]: {
                            ...session,
                            ...(todosChanged && { todos: reducerResult.todos }),
                            // Copy latestUsage from reducerState to make it immediately available
                            ...(latestUsageChanged && existingSession.reducerState.latestUsage && {
                                latestUsage: { ...existingSession.reducerState.latestUsage },
                            }),
                            // Auto-switch to plan mode when EnterPlanMode tool call is detected
                            ...(permissionModeChanged && { permissionMode: 'plan' }),
                            // 补拉的终止事件只能关闭它所属的旧运行态，不能让更晚开始的
                            // 当前 Turn 被历史消息误标为空闲。
                            ...(shouldClearThinking && { thinking: false })
                        }
                    };
                }

                return {
                    ...state,
                    sessions: updatedSessions,
                    ...(session && isSessionArchived(session) !== isSessionArchived(updatedSessions[sessionId]) ? {
                        sessionListViewData: buildSessionListViewData(updatedSessions, state.unreadSessionIds),
                    } : {}),
                    sessionMessages: {
                        ...state.sessionMessages,
                        [sessionId]: {
                            ...existingSession,
                            messages: messagesArray,
                            messagesMap: mergedMessagesMap,
                            reducerState: existingSession.reducerState, // Explicitly include the mutated reducer state
                            ...(latestAppliedSeq !== undefined ? {
                                latestAppliedSeq: Math.max(existingSession.latestAppliedSeq ?? 0, latestAppliedSeq),
                            } : {}),
                            isLoaded: true
                        }
                    }
                };
            });

            // Persist plan mode change
            if (shouldEnterPlanMode) {
                const sessions = get().sessions;
                const persistedModes = loadSessionPermissionModes();
                for (const id of Object.keys(sessions)) delete persistedModes[id];
                saveSessionPermissionModes({ ...persistedModes, ...collectPersistedSessionPermissionModes(sessions) });
            }

            return { changed: Array.from(changed), hasReadyEvent };
        },
        applyMessagesLoaded: (sessionId: string) => set((state) => {
            const existingSession = state.sessionMessages[sessionId];
            let result: StorageState;

            if (!existingSession) {
                // First time loading - check for AgentState
                const session = state.sessions[sessionId];
                const agentState = session?.agentState;

                // Create new reducer state
                const reducerState = createReducer();

                // Process AgentState if it exists
                let messages: Message[] = [];
                let messagesMap: Record<string, Message> = {};

                if (agentState) {
                    // Process AgentState through reducer to get initial permission messages
                    const reducerResult = reducer(reducerState, [], agentState);
                    const processedMessages = reducerResult.messages;

                    processedMessages.forEach(message => {
                        messagesMap[message.id] = message;
                    });

                    messages = Object.values(messagesMap)
                        .sort((a, b) => b.createdAt - a.createdAt);
                }

                // Extract latestUsage from reducerState if available and update session
                let updatedSessions = state.sessions;
                if (session && reducerState.latestUsage) {
                    updatedSessions = {
                        ...state.sessions,
                        [sessionId]: {
                            ...session,
                            latestUsage: { ...reducerState.latestUsage }
                        }
                    };
                }

                result = {
                    ...state,
                    sessions: updatedSessions,
                    sessionMessages: {
                        ...state.sessionMessages,
                        [sessionId]: {
                            reducerState,
                            messages,
                            messagesMap,
                            isLoaded: true,
                            hasMoreOlder: false,
                            isLoadingOlder: false
                        } satisfies SessionMessages
                    }
                };
            } else {
                result = {
                    ...state,
                    sessionMessages: {
                        ...state.sessionMessages,
                        [sessionId]: {
                            ...existingSession,
                            isLoaded: true
                        } satisfies SessionMessages
                    }
                };
            }

            return result;
        }),
        applyOlderMessagesPagination: (sessionId: string, info: { hasMore: boolean; beforeSeq?: number | null }) => set((state) => {
            const existing = state.sessionMessages[sessionId];
            if (!existing) {
                // Pagination metadata is only meaningful once the session has
                // a SessionMessages entry. The fetch path always creates one
                // through applyMessages / applyMessagesLoaded before calling
                // this — but if for any reason it hasn't, ignore the update
                // rather than synthesize a partial entry.
                return state;
            }
            return {
                ...state,
                sessionMessages: {
                    ...state.sessionMessages,
                    [sessionId]: {
                        ...existing,
                        hasMoreOlder: info.hasMore,
                        olderBeforeSeq: info.beforeSeq ?? null,
                    } satisfies SessionMessages
                }
            };
        }),
        applyOlderMessagesLoading: (sessionId: string, isLoading: boolean) => set((state) => {
            const existing = state.sessionMessages[sessionId];
            if (!existing) {
                return state;
            }
            if (existing.isLoadingOlder === isLoading) {
                return state;
            }
            return {
                ...state,
                sessionMessages: {
                    ...state.sessionMessages,
                    [sessionId]: {
                        ...existing,
                        isLoadingOlder: isLoading
                    } satisfies SessionMessages
                }
            };
        }),
        applySettingsLocal: (settings: Partial<Settings>) => set((state) => {
            saveSettings(applySettings(state.settings, settings), state.settingsVersion ?? 0);
            return {
                ...state,
                settings: applySettings(state.settings, settings)
            };
        }),
        applySettings: (settings: Settings, version: number) => set((state) => {
            if (state.settingsVersion === null || state.settingsVersion < version) {
                saveSettings(settings, version);
                return {
                    ...state,
                    settings,
                    settingsVersion: version
                };
            } else {
                return state;
            }
        }),
        applyLocalSettings: (delta: Partial<LocalSettings>) => set((state) => {
            const updatedLocalSettings = applyLocalSettings(state.localSettings, delta);
            saveLocalSettings(updatedLocalSettings);
            return {
                ...state,
                localSettings: updatedLocalSettings
            };
        }),
        updateLocalSettings: (updater) => set((state) => {
            const updatedLocalSettings = applyLocalSettings(state.localSettings, updater(state.localSettings));
            saveLocalSettings(updatedLocalSettings);
            return {
                ...state,
                localSettings: updatedLocalSettings,
            };
        }),
        applyPurchases: (customerInfo: CustomerInfo) => set((state) => {
            // Transform CustomerInfo to our Purchases format
            const purchases = customerInfoToPurchases(customerInfo);

            // Always save and update - no need for version checks
            savePurchases(purchases);
            return {
                ...state,
                purchases
            };
        }),
        applyProfile: (profile: Profile) => set((state) => {
            // Always save and update profile
            saveProfile(profile);
            return {
                ...state,
                profile
            };
        }),
        applyGitStatus: (pathKey: string, status: GitStatus | null) => set((state) => ({
            ...state,
            pathGitStatus: {
                ...state.pathGitStatus,
                [pathKey]: status
            }
        })),
        applyGitStatusFiles: (pathKey: string, files: GitStatusFiles | null) => set((state) => {
            // Short-circuit on no-op writes. gitStatusSync.invalidate fires on every
            // mutable-tool message and on every update-session, but most of those
            // don't actually change the file set. Without this guard, every fetch
            // produces a fresh object reference, the useSessionGitStatusFiles
            // subscription fires, and AllFilesDiffView nukes its scroll position
            // and re-runs every git diff. fast-deep-equal handles arrays + nested
            // objects so we don't have to enumerate fields.
            if (equal(state.pathGitStatusFiles[pathKey] ?? null, files)) {
                return state;
            }
            return {
                ...state,
                pathGitStatusFiles: {
                    ...state.pathGitStatusFiles,
                    [pathKey]: files
                }
            };
        }),
        applyProjectFiles: (pathKey: string, files: ProjectFilesList | null) => set((state) => ({
            ...state,
            pathProjectFiles: {
                ...state.pathProjectFiles,
                [pathKey]: files
            }
        })),
        applyFileCache: (sessionId: string, filePath: string, content: string | null, diff: string | null, isBinary: boolean) => set((state) => ({
            ...state,
            sessionFileCache: {
                ...state.sessionFileCache,
                [sessionId]: {
                    ...(state.sessionFileCache[sessionId] || {}),
                    [filePath]: { content, diff, isBinary, cachedAt: Date.now() }
                }
            }
        })),
        applyNativeUpdateStatus: (status: { available: boolean; updateUrl?: string } | null) => set((state) => ({
            ...state,
            nativeUpdateStatus: status
        })),
        setRealtimeStatus: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => set((state) => ({
            ...state,
            realtimeStatus: status
        })),
        setRealtimeMode: (mode: 'idle' | 'agent-speaking' | 'user-speaking', immediate?: boolean) => {
            if (immediate) {
                // Clear any pending debounce and set immediately
                if (realtimeModeDebounceTimer) {
                    clearTimeout(realtimeModeDebounceTimer);
                    realtimeModeDebounceTimer = null;
                }
                set((state) => ({ ...state, realtimeMode: mode }));
            } else {
                // Debounce mode changes to avoid flickering
                if (realtimeModeDebounceTimer) {
                    clearTimeout(realtimeModeDebounceTimer);
                }
                realtimeModeDebounceTimer = setTimeout(() => {
                    realtimeModeDebounceTimer = null;
                    set((state) => ({ ...state, realtimeMode: mode }));
                }, REALTIME_MODE_DEBOUNCE_MS);
            }
        },
        clearRealtimeModeDebounce: () => {
            if (realtimeModeDebounceTimer) {
                clearTimeout(realtimeModeDebounceTimer);
                realtimeModeDebounceTimer = null;
            }
        },
        incrementVoiceSessionGeneration: () => set((state) => ({
            ...state,
            voiceSessionGeneration: state.voiceSessionGeneration + 1
        })),
        setSocketStatus: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => set((state) => {
            const now = Date.now();
            const updates: Partial<StorageState> = {
                socketStatus: status
            };

            // Transport reconnection is not evidence that cached workers are still
            // alive. Only a subsequent authoritative header/presence event may
            // restore online status; keep the durable turn outcome untouched.
            if (status !== 'connected') {
                let sessions = state.sessions;
                for (const session of Object.values(state.sessions)) {
                    if (session.presence !== 'online') continue;
                    if (sessions === state.sessions) sessions = { ...state.sessions };
                    sessions[session.id] = { ...session, active: false, thinking: false, presence: session.activeAt };
                }
                if (sessions !== state.sessions) {
                    updates.sessions = sessions;
                    updates.sessionListViewData = buildSessionListViewData(sessions, state.unreadSessionIds);
                    updates.sessionsData = state.sessionsData?.map(item => typeof item === 'string' ? item : sessions[item.id] ?? item) ?? null;
                }
            }

            // Update timestamp based on status
            if (status === 'connected') {
                updates.socketLastConnectedAt = now;
            } else if (status === 'disconnected' || status === 'error') {
                updates.socketLastDisconnectedAt = now;
            }

            return {
                ...state,
                ...updates
            };
        }),
        applyPendingMessageSessions: (sessionIds) => set((state) => {
            if (sessionIds.size === state.pendingMessageSessionIds.size
                && [...sessionIds].every(id => state.pendingMessageSessionIds.has(id))) return state;
            const sessions = { ...state.sessions };
            let membershipChanged = false;
            for (const id of new Set([...state.pendingMessageSessionIds, ...sessionIds])) {
                const session = sessions[id];
                if (!session || !!session.hasPendingLocalMessages === sessionIds.has(id)) continue;
                const updated = { ...session, hasPendingLocalMessages: sessionIds.has(id) };
                membershipChanged ||= isSessionArchived(session) !== isSessionArchived(updated);
                sessions[id] = updated;
            }
            return {
                sessions,
                pendingMessageSessionIds: new Set(sessionIds),
                ...(membershipChanged ? { sessionListViewData: buildSessionListViewData(sessions, state.unreadSessionIds) } : {}),
            };
        }),
        updateSessionDraft: (sessionId: string, draft: string | null) => set((state) => {
            const session = state.sessions[sessionId];

            // Don't store empty strings, convert to null
            const normalizedDraft = draft?.trim() ? draft : null;

            // Patch only this persisted draft, including sessions not loaded yet.
            const allDrafts = loadSessionDrafts();
            if (normalizedDraft) allDrafts[sessionId] = normalizedDraft;
            else delete allDrafts[sessionId];

            // Persist drafts
            saveSessionDrafts(allDrafts);
            sessionDrafts = allDrafts;
            if (!session || session.draft === normalizedDraft) return state;

            const updatedSessions = {
                ...state.sessions,
                [sessionId]: {
                    ...session,
                    draft: normalizedDraft
                }
            };

            return {
                ...state,
                sessions: updatedSessions,
                sessionListViewData: isSessionArchived(session) !== isSessionArchived(updatedSessions[sessionId])
                    ? buildSessionListViewData(updatedSessions, state.unreadSessionIds)
                    : !!session.draft?.trim() === !!normalizedDraft
                    ? state.sessionListViewData
                    : state.sessionListViewData?.map(item => {
                        // Keep unread and all other derived flags intact.
                        const patchRow = (row: SessionRowData) => (row.executionSessionId ?? row.id) === sessionId
                            ? { ...row, hasDraft: !!normalizedDraft }
                            : row;
                        if (item.type === 'session' && (item.session.executionSessionId ?? item.session.id) === sessionId) {
                            return { ...item, session: patchRow(item.session) };
                        }
                        if (item.type === 'active-sessions' && item.sessions.some(row => (row.executionSessionId ?? row.id) === sessionId)) {
                            return { ...item, sessions: item.sessions.map(patchRow) };
                        }
                        return item;
                    }) ?? null
            };
        }),
        updateSessionPermissionMode: (sessionId: string, mode: string | null) => set((state) => {
            const session = state.sessions[sessionId];
            if (!session) return state;

            // Update the session with the new permission mode
            const updatedSessions = {
                ...state.sessions,
                [sessionId]: {
                    ...session,
                    permissionMode: mode
                }
            };

            // Collect all permission modes for persistence
            // Persist only durable explicit overrides. `default` is a per-turn
            // reset to CLI settings; keeping it across OTA/restarts would mask
            // the agent default (Codex uses yolo).
            const persistedModes = loadSessionPermissionModes();
            for (const id of Object.keys(updatedSessions)) delete persistedModes[id];
            saveSessionPermissionModes({ ...persistedModes, ...collectPersistedSessionPermissionModes(updatedSessions) });

            // No need to rebuild sessionListViewData since permission mode doesn't affect the list display
            return {
                ...state,
                sessions: updatedSessions
            };
        }),
        updateSessionModelMode: (sessionId: string, mode: string | null) => set((state) => {
            const session = state.sessions[sessionId];
            if (!session) return state;

            // Update the session with the new model mode
            const updatedSessions = {
                ...state.sessions,
                [sessionId]: {
                    ...session,
                    modelMode: mode
                }
            };

            // Persist only explicit overrides; null/missing means code default.
            const allModes = loadSessionModelModes();
            Object.entries(updatedSessions).forEach(([id, sess]) => {
                delete allModes[id];
                if (sess.modelMode) {
                    allModes[id] = sess.modelMode;
                }
            });
            saveSessionModelModes(allModes);

            // No need to rebuild sessionListViewData since model mode doesn't affect the list display
            return {
                ...state,
                sessions: updatedSessions
            };
        }),
        updateSessionEffortLevel: (sessionId: string, level: string | null) => set((state) => {
            const session = state.sessions[sessionId];
            if (!session) return state;

            const updatedSessions = {
                ...state.sessions,
                [sessionId]: {
                    ...session,
                    effortLevel: level
                }
            };

            // Persist effort levels so the selection survives app restart (#1028).
            const allLevels = loadSessionEffortLevels();
            Object.entries(updatedSessions).forEach(([id, sess]) => {
                delete allLevels[id];
                if (sess.effortLevel) {
                    allLevels[id] = sess.effortLevel;
                }
            });
            saveSessionEffortLevels(allLevels);

            return {
                ...state,
                sessions: updatedSessions
            };
        }),
        updateSessionFastMode: (sessionId: string, enabled: boolean) => set((state) => {
            const session = state.sessions[sessionId];
            if (!session) return state;
            const updatedSessions = { ...state.sessions, [sessionId]: { ...session, fastMode: enabled } };
            const modes = loadSessionFastModes();
            Object.entries(updatedSessions).forEach(([id, entry]) => {
                delete modes[id];
                if (entry.fastMode !== undefined && entry.fastMode !== null) modes[id] = entry.fastMode;
            });
            saveSessionFastModes(modes);
            return { ...state, sessions: updatedSessions };
        }),
        resetSessionAgentOverrides: (sessionId: string) => set((state) => {
            const session = state.sessions[sessionId];
            if (!session) return state;

            const updatedSessions = {
                ...state.sessions,
                [sessionId]: {
                    ...session,
                    permissionMode: null,
                    modelMode: null,
                    effortLevel: null,
                    fastMode: null,
                }
            };

            const permissionModes = loadSessionPermissionModes();
            const modelModes = loadSessionModelModes();
            const effortLevels = loadSessionEffortLevels();
            const fastModes = loadSessionFastModes();
            delete permissionModes[sessionId];
            delete modelModes[sessionId];
            delete effortLevels[sessionId];
            delete fastModes[sessionId];
            saveSessionPermissionModes(permissionModes);
            saveSessionModelModes(modelModes);
            saveSessionEffortLevels(effortLevels);
            saveSessionFastModes(fastModes);

            return {
                ...state,
                sessions: updatedSessions
            };
        }),
        getSessionPathKey: (sessionId: string): string | null => {
            const session = get().sessions[sessionId];
            if (!session?.metadata?.machineId || !session?.metadata?.path) return null;
            return `${session.metadata.machineId}:${session.metadata.path}`;
        },
        applyMachines: (machines: Machine[], replace: boolean = false) => set((state) => {
            // Either replace all machines or merge updates
            let mergedMachines: Record<string, Machine>;

            if (replace) {
                // Replace entire machine state (used by fetchMachines)
                mergedMachines = {};
                machines.forEach(machine => {
                    mergedMachines[machine.id] = machine;
                });
            } else {
                // Merge individual updates (used by update-machine)
                mergedMachines = { ...state.machines };
                machines.forEach(machine => {
                    mergedMachines[machine.id] = machine;
                });
            }

            let nextHealth = state.machineHealthById;
            if (replace) {
                let prunedAny = false;
                for (const machineId of Object.keys(state.machineHealthById)) {
                    if (!mergedMachines[machineId]) {
                        prunedAny = true;
                        break;
                    }
                }
                if (prunedAny) {
                    const pruned: Record<string, MachineHealthSnapshot> = {};
                    for (const [machineId, snapshot] of Object.entries(state.machineHealthById)) {
                        if (mergedMachines[machineId]) {
                            pruned[machineId] = snapshot;
                        }
                    }
                    nextHealth = pruned;
                }
            }

            // Rows contain machine IDs only. Their labels and grouping use
            // machine subscriptions, independent of the session projection.
            return {
                ...state,
                machines: mergedMachines,
                machineHealthById: nextHealth,
                machinesStatus: replace ? 'ready' : state.machinesStatus,
                sessionListViewData: state.sessionListViewData ?? buildSessionListViewData(state.sessions, state.unreadSessionIds),
            };
        }),
        deleteMachine: (machineId: string) => set((state) => {
            if (!state.machines[machineId]) {
                return state;
            }
            const { [machineId]: _removed, ...remaining } = state.machines;
            const { [machineId]: _removedHealth, ...remainingHealth } = state.machineHealthById;
            return {
                ...state,
                machines: remaining,
                machineHealthById: remainingHealth,
            };
        }),
        // Artifact methods
        applyArtifacts: (artifacts: DecryptedArtifact[]) => set((state) => {
            console.log(`🗂️ Storage.applyArtifacts: Applying ${artifacts.length} artifacts`);
            const mergedArtifacts = { ...state.artifacts };
            artifacts.forEach(artifact => {
                mergedArtifacts[artifact.id] = artifact;
            });
            console.log(`🗂️ Storage.applyArtifacts: Total artifacts after merge: ${Object.keys(mergedArtifacts).length}`);
            
            return {
                ...state,
                artifacts: mergedArtifacts
            };
        }),
        addArtifact: (artifact: DecryptedArtifact) => set((state) => {
            const updatedArtifacts = {
                ...state.artifacts,
                [artifact.id]: artifact
            };
            
            return {
                ...state,
                artifacts: updatedArtifacts
            };
        }),
        updateArtifact: (artifact: DecryptedArtifact) => set((state) => {
            const updatedArtifacts = {
                ...state.artifacts,
                [artifact.id]: artifact
            };
            
            return {
                ...state,
                artifacts: updatedArtifacts
            };
        }),
        deleteArtifact: (artifactId: string) => set((state) => {
            const { [artifactId]: _, ...remainingArtifacts } = state.artifacts;
            
            return {
                ...state,
                artifacts: remainingArtifacts
            };
        }),
        deleteSession: (sessionId: string) => get().deleteSessions([sessionId]),
        deleteSessions: (sessionIds: readonly string[]) => set((state) => {
            const ids = new Set(sessionIds);
            if (!ids.size) return state;
            const omit = <T,>(value: Record<string, T>): Record<string, T> => {
                if (!Object.keys(value).some(id => ids.has(id))) return value;
                return Object.fromEntries(Object.entries(value).filter(([id]) => !ids.has(id)));
            };
            const clean = <T,>(load: () => Record<string, T>, save: (value: Record<string, T>) => void) => {
                const previous = load(); const next = omit(previous);
                if (next !== previous) save(next);
            };
            clean(loadSessionDrafts, saveSessionDrafts);
            clean(loadSessionPermissionModes, saveSessionPermissionModes);
            clean(loadSessionModelModes, saveSessionModelModes);
            clean(loadSessionEffortLevels, saveSessionEffortLevels);
            clean(loadSessionFastModes, saveSessionFastModes);
            const sessions = omit(state.sessions);
            const sessionMessages = omit(state.sessionMessages);
            const sessionFileCache = omit(state.sessionFileCache);
            const unreadChanged = [...state.unreadSessionIds].some(id => ids.has(id));
            if (sessions === state.sessions && sessionMessages === state.sessionMessages
                && sessionFileCache === state.sessionFileCache && !unreadChanged) return state;
            const unreadSessionIds = unreadChanged ? new Set([...state.unreadSessionIds].filter(id => !ids.has(id))) : state.unreadSessionIds;
            return { ...state, sessions, sessionMessages, sessionFileCache, unreadSessionIds,
                sessionsData: state.sessionsData?.filter(item => typeof item === 'string' || !ids.has(item.id)) ?? null,
                sessionListViewData: buildSessionListViewData(sessions, unreadSessionIds) };
        }),
        // Friend management methods
        applyFriends: (friends: UserProfile[]) => set((state) => {
            const mergedFriends = { ...state.friends };
            friends.forEach(friend => {
                mergedFriends[friend.id] = friend;
            });
            return {
                ...state,
                friends: mergedFriends,
                friendsLoaded: true  // Mark as loaded after first fetch
            };
        }),
        applyRelationshipUpdate: (event: RelationshipUpdatedEvent) => set((state) => {
            const { fromUserId, toUserId, status, action, fromUser, toUser } = event;
            const currentUserId = state.profile.id;
            
            // Update friends cache
            const updatedFriends = { ...state.friends };
            
            // Determine which user profile to update based on perspective
            const otherUserId = fromUserId === currentUserId ? toUserId : fromUserId;
            const otherUser = fromUserId === currentUserId ? toUser : fromUser;
            
            if (action === 'deleted' || status === 'none') {
                // Remove from friends if deleted or status is none
                delete updatedFriends[otherUserId];
            } else if (otherUser) {
                // Update or add the user profile with current status
                updatedFriends[otherUserId] = otherUser;
            }
            
            return {
                ...state,
                friends: updatedFriends
            };
        }),
        getFriend: (userId: string) => {
            return get().friends[userId];
        },
        getAcceptedFriends: () => {
            const friends = get().friends;
            return Object.values(friends).filter(friend => friend.status === 'friend');
        },
        // User cache methods
        applyUsers: (users: Record<string, UserProfile | null>) => set((state) => ({
            ...state,
            users: { ...state.users, ...users }
        })),
        getUser: (userId: string) => {
            return get().users[userId];  // Returns UserProfile | null | undefined
        },
        // Feed methods
        applyFeedItems: (items: FeedItem[]) => set((state) => {
            // Always mark feed as loaded even if empty
            if (items.length === 0) {
                return {
                    ...state,
                    feedLoaded: true  // Mark as loaded even when empty
                };
            }

            // Create a map of existing items for quick lookup
            const existingMap = new Map<string, FeedItem>();
            state.feedItems.forEach(item => {
                existingMap.set(item.id, item);
            });

            // Process new items
            const updatedItems = [...state.feedItems];
            let head = state.feedHead;
            let tail = state.feedTail;

            items.forEach(newItem => {
                // Remove items with same repeatKey if it exists
                if (newItem.repeatKey) {
                    const indexToRemove = updatedItems.findIndex(item =>
                        item.repeatKey === newItem.repeatKey
                    );
                    if (indexToRemove !== -1) {
                        updatedItems.splice(indexToRemove, 1);
                    }
                }

                // Add new item if it doesn't exist
                if (!existingMap.has(newItem.id)) {
                    updatedItems.push(newItem);
                }

                // Update head/tail cursors
                if (!head || newItem.counter > parseInt(head.substring(2), 10)) {
                    head = newItem.cursor;
                }
                if (!tail || newItem.counter < parseInt(tail.substring(2), 10)) {
                    tail = newItem.cursor;
                }
            });

            // Sort by counter (desc - newest first)
            updatedItems.sort((a, b) => b.counter - a.counter);

            return {
                ...state,
                feedItems: updatedItems,
                feedHead: head,
                feedTail: tail,
                feedLoaded: true  // Mark as loaded after first fetch
            };
        }),
        clearFeed: () => set((state) => ({
            ...state,
            feedItems: [],
            feedHead: null,
            feedTail: null,
            feedHasMore: false,
            feedLoaded: false,  // Reset loading flag
            friendsLoaded: false  // Reset loading flag
        })),
        markSessionRead: (sessionId: string) => set((state) => {
            const readIds = conversationReadSessionIds(state.sessions, sessionId);
            if (!readIds.some(id => state.unreadSessionIds.has(id))) return state;
            const next = new Set(state.unreadSessionIds);
            readIds.forEach(id => next.delete(id));
            return {
                ...state,
                unreadSessionIds: next,
                sessionListViewData: buildSessionListViewData(state.sessions, next),
            };
        }),
        markSessionUnread: (sessionId: string) => set((state) => {
            if (state.unreadSessionIds.has(sessionId)) return state;
            const next = new Set(state.unreadSessionIds);
            next.add(sessionId);
            return {
                ...state,
                unreadSessionIds: next,
                sessionListViewData: buildSessionListViewData(state.sessions, next),
            };
        }),
        markRealtimeBotMilestoneUnread: (sessionId: string) => set((state) => {
            const isActivelyViewed = state.currentViewingSessionId === sessionId
                && state.hiddenViewingSessionId !== sessionId;
            if (isActivelyViewed || state.unreadSessionIds.has(sessionId)) return state;
            const next = new Set(state.unreadSessionIds);
            next.add(sessionId);
            return {
                ...state,
                unreadSessionIds: next,
                sessionListViewData: buildSessionListViewData(state.sessions, next, state),
            };
        }),
        setSessionSuppressNextIdleUnread: (sessionId: string, suppress: boolean) => set((state) => {
            const has = state.suppressNextIdleUnreadSessionIds.has(sessionId);
            if (has === suppress) return state;
            const next = new Set(state.suppressNextIdleUnreadSessionIds);
            if (suppress) next.add(sessionId);
            else next.delete(sessionId);
            return {
                ...state,
                suppressNextIdleUnreadSessionIds: next,
            };
        }),
        setCurrentViewingSession: (sessionId: string | null) => set((state) => {
            if (state.currentViewingSessionId === sessionId && state.hiddenViewingSessionId === null) return state;
            // If switching to a new session, mark it as read
            const readIds = sessionId ? conversationReadSessionIds(state.sessions, sessionId) : [];
            const next = readIds.some(id => state.unreadSessionIds.has(id))
                ? (() => { const s = new Set(state.unreadSessionIds); readIds.forEach(id => s.delete(id)); return s; })()
                : state.unreadSessionIds;
            return {
                ...state,
                currentViewingSessionId: sessionId,
                hiddenViewingSessionId: null,
                unreadSessionIds: next,
                ...(next !== state.unreadSessionIds ? {
                    sessionListViewData: buildSessionListViewData(state.sessions, next),
                } : {}),
            };
        }),
        setViewingSessionVisible: (sessionId: string, visible: boolean) => set((state) => {
            if (!visible) {
                if (state.currentViewingSessionId !== sessionId || state.hiddenViewingSessionId === sessionId) {
                    return state;
                }
                return { ...state, hiddenViewingSessionId: sessionId };
            }
            const nextHidden = state.hiddenViewingSessionId === sessionId ? null : state.hiddenViewingSessionId;
            const readIds = state.currentViewingSessionId === sessionId
                ? conversationReadSessionIds(state.sessions, sessionId)
                : [];
            const nextUnread = readIds.some(id => state.unreadSessionIds.has(id))
                ? (() => { const s = new Set(state.unreadSessionIds); readIds.forEach(id => s.delete(id)); return s; })()
                : state.unreadSessionIds;
            if (nextHidden === state.hiddenViewingSessionId && nextUnread === state.unreadSessionIds) {
                return state;
            }
            return {
                ...state,
                hiddenViewingSessionId: nextHidden,
                unreadSessionIds: nextUnread,
                ...(nextUnread !== state.unreadSessionIds ? {
                    sessionListViewData: buildSessionListViewData(state.sessions, nextUnread),
                } : {}),
            };
        }),
    }
});

export function useSessions() {
    return storage(useShallow((state) => state.isDataReady ? state.sessionsData : null));
}

export function useSessionExists(id: string): boolean {
    return storage(state => !!state.sessions[id]);
}

export function useSession(id: string): Session | null {
    return storage(useShallow((state) => state.sessions[id] ?? null));
}

const emptyArray: unknown[] = [];

export function useSessionMessages(sessionId: string): {
    messages: Message[],
    isLoaded: boolean,
    hasMoreOlder: boolean,
    olderBeforeSeq?: number | null,
    isLoadingOlder: boolean,
    hasMoreNewer: boolean,
    isLoadingNewer: boolean,
    isAtLatest: boolean,
    latestVerifiedOwnerEpoch: number | null,
    olderError: string | null,
    newerError: string | null
} {
    return storage(useShallow((state) => {
        const session = state.sessionMessages[sessionId];
        return {
            messages: session?.messages ?? emptyArray,
            isLoaded: session?.isLoaded ?? false,
            hasMoreOlder: session?.hasMoreOlder ?? false,
            olderBeforeSeq: session?.olderBeforeSeq ?? null,
            isLoadingOlder: session?.isLoadingOlder ?? false,
            hasMoreNewer: session?.hasMoreNewer ?? false,
            isLoadingNewer: session?.isLoadingNewer ?? false,
            isAtLatest: session?.isAtLatest ?? true,
            latestVerifiedOwnerEpoch: session?.latestVerifiedOwnerEpoch ?? null,
            olderError: session?.olderError ?? null,
            newerError: session?.newerError ?? null
        };
    }));
}

export function useMessage(sessionId: string, messageId: string): Message | null {
    return storage(useShallow((state) => {
        const session = state.sessionMessages[sessionId];
        return session?.messagesMap[messageId] ?? null;
    }));
}

export function useSessionUsage(sessionId: string) {
    return storage(useShallow((state) => {
        const session = state.sessionMessages[sessionId];
        return session?.reducerState?.latestUsage ?? null;
    }));
}

export function useSettings(): Settings {
    return storage(useShallow((state) => state.settings));
}

export function useSettingMutable<K extends keyof Settings>(name: K): [Settings[K], (value: Settings[K]) => void] {
    const setValue = React.useCallback((value: Settings[K]) => {
        sync.applySettings({ [name]: value });
    }, [name]);
    const value = useSetting(name);
    return [value, setValue];
}

export function useSettingUpdater<K extends keyof Settings>(name: K): (updater: (value: Settings[K]) => Settings[K]) => void {
    return React.useCallback((updater: (value: Settings[K]) => Settings[K]) => {
        const currentValue = storage.getState().settings[name];
        sync.applySettings({ [name]: updater(currentValue) });
    }, [name]);
}

export function useSetting<K extends keyof Settings>(name: K): Settings[K] {
    return storage(useShallow((state) => state.settings[name]));
}

export function useLocalSettings(): LocalSettings {
    return storage(useShallow((state) => state.localSettings));
}

// Machine snapshots are immutable. Do not sort for each session/message
// notification, or once per subscriber to the very same snapshot.
const machineLists = new WeakMap<StorageState['machines'], { all: Machine[]; active: Machine[] }>();

export function useAllMachines(options?: { includeOffline?: boolean }): Machine[] {
    const includeOffline = options?.includeOffline ?? false;
    return storage(useShallow((state) => {
        if (!state.isDataReady) return [];
        let lists = machineLists.get(state.machines);
        if (!lists) {
            const all = Object.values(state.machines).sort((a, b) => b.createdAt - a.createdAt);
            lists = { all, active: all.filter(machine => machine.active) };
            machineLists.set(state.machines, lists);
        }
        return includeOffline ? lists.all : lists.active;
    }));
}

export function useMachine(machineId: string): Machine | null {
    return storage(useShallow((state) => state.machines[machineId] ?? null));
}

export function useMachineHealthMap(): Record<string, MachineHealthSnapshot> {
    return storage((state) => state.machineHealthById);
}

export function useMachineHealth(machineId: string | null): MachineHealthSnapshot | null {
    return storage((state) => (machineId ? state.machineHealthById[machineId] ?? null : null));
}

// Sidebar rows only render the label, not a machine's last heartbeat.
export function useMachineLabel(machineId: string | null): string | null {
    return storage(state => {
        const metadata = machineId ? state.machines[machineId]?.metadata : null;
        return metadata?.displayName || metadata?.host || null;
    });
}

export function useSessionListViewData(): SessionListViewItem[] | null {
    return storage(useDeepEqual((state) => state.isDataReady ? state.sessionListViewData : null));
}

function sameLatestUsage(a: Session['latestUsage'], b: Session['latestUsage']): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.inputTokens === b.inputTokens
        && a.outputTokens === b.outputTokens
        && a.cacheCreation === b.cacheCreation
        && a.cacheRead === b.cacheRead
        && a.contextSize === b.contextSize
        && a.timestamp === b.timestamp;
}

function sameTodos(a: Session['todos'], b: Session['todos']): boolean {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const left = a[i];
        const right = b[i];
        if (
            left.content !== right.content
            || left.status !== right.status
            || left.priority !== right.priority
            || left.id !== right.id
        ) {
            return false;
        }
    }
    return true;
}

const EMPTY_ALL_SESSIONS: Session[] = [];
const allSessionsCache = new WeakMap<Record<string, Session>, Session[]>();

export function selectAllSessions(state: Pick<StorageState, 'isDataReady' | 'sessions'>): Session[] {
    if (!state.isDataReady) return EMPTY_ALL_SESSIONS;
    const cached = allSessionsCache.get(state.sessions);
    if (cached) return cached;
    const sorted = Object.values(state.sessions)
        .filter(s => !isRetiredSession(s))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    allSessionsCache.set(state.sessions, sorted);
    return sorted;
}

export function useAllSessions(): Session[] {
    return storage(useShallow(selectAllSessions));
}

const EMPTY_AGENT_SPACE_SESSIONS: Session[] = [];

/**
 * 「Agent 空间模式」的本空间会话列表：按 machineId+path 过滤出属于该空间的会话，活跃优先、
 * 再按创建时间倒序。两段式（先 useShallow 选出稳定的 Session[]，再 useMemo 映射成行数据）避免
 * 每次 storage 变更都重建行对象、触发多余渲染。machineId/path 缺失时返回空列表。
 */
export function useAgentSpaceSessions(machineId: string | null, path: string | null): SessionRowData[] {
    const sessions = storage(useShallow((state) => {
        if (!machineId || !path || !state.isDataReady) return EMPTY_AGENT_SPACE_SESSIONS;
        return selectAgentSpaceSessions({
            sessions: selectAllSessions(state),
            machineId,
            agentPath: path,
            homeDir: state.machines[machineId]?.metadata?.homeDir,
        });
    }));
    const unreadSessionIds = storage((state) => state.unreadSessionIds);
    return React.useMemo(
        () => projectConversationSessions(Object.fromEntries(sessions.map(session => [session.id, session])))
            .map((s) => buildSessionRowData(s, unreadSessionIds)),
        [sessions, unreadSessionIds],
    );
}

export function useLocalSettingMutable<K extends keyof LocalSettings>(name: K): [LocalSettings[K], (value: LocalSettings[K]) => void] {
    const setValue = React.useCallback((value: LocalSettings[K]) => {
        storage.getState().applyLocalSettings({ [name]: value });
    }, [name]);
    const value = useLocalSetting(name);
    return [value, setValue];
}

export function useLocalSettingUpdater<K extends keyof LocalSettings>(name: K): (updater: (value: LocalSettings[K]) => LocalSettings[K]) => void {
    return React.useCallback((updater) => {
        storage.getState().updateLocalSettings((settings) => ({
            [name]: updater(settings[name]),
        } as Partial<LocalSettings>));
    }, [name]);
}

export function useLocalSetting<K extends keyof LocalSettings>(name: K): LocalSettings[K] {
    return storage(useShallow((state) => state.localSettings[name]));
}

export function useIsSessionUnread(sessionId: string): boolean {
    return storage((state) => state.unreadSessionIds.has(sessionId));
}

export function useUnreadSessionIds(): Set<string> {
    return storage((state) => state.unreadSessionIds);
}

// Artifact hooks
export function useArtifacts(): DecryptedArtifact[] {
    return storage(useShallow((state) => {
        if (!state.isDataReady) return [];
        // Filter out draft artifacts from the main list
        return Object.values(state.artifacts)
            .filter(artifact => !artifact.draft)
            .sort((a, b) => b.updatedAt - a.updatedAt);
    }));
}

export function useAllArtifacts(): DecryptedArtifact[] {
    return storage(useShallow((state) => {
        if (!state.isDataReady) return [];
        // Return all artifacts including drafts
        return Object.values(state.artifacts).sort((a, b) => b.updatedAt - a.updatedAt);
    }));
}

export function useDraftArtifacts(): DecryptedArtifact[] {
    return storage(useShallow((state) => {
        if (!state.isDataReady) return [];
        // Return only draft artifacts
        return Object.values(state.artifacts)
            .filter(artifact => artifact.draft === true)
            .sort((a, b) => b.updatedAt - a.updatedAt);
    }));
}

export function useArtifact(artifactId: string): DecryptedArtifact | null {
    return storage(useShallow((state) => state.artifacts[artifactId] ?? null));
}

export function useArtifactsCount(): number {
    return storage(useShallow((state) => {
        // Count only non-draft artifacts
        return Object.values(state.artifacts).filter(a => !a.draft).length;
    }));
}

export function useEntitlement(id: KnownEntitlements): boolean {
    return storage(useShallow((state) => state.purchases.entitlements[id] ?? false));
}

export function useRealtimeStatus(): 'disconnected' | 'connecting' | 'connected' | 'error' {
    return storage(useShallow((state) => state.realtimeStatus));
}

export function useRealtimeMode(): 'idle' | 'agent-speaking' | 'user-speaking' {
    return storage(useShallow((state) => state.realtimeMode));
}

export function useVoiceSessionGeneration(): number {
    return storage(useShallow((state) => state.voiceSessionGeneration));
}

export function useSocketStatus() {
    return storage(useShallow((state) => ({
        status: state.socketStatus,
        lastConnectedAt: state.socketLastConnectedAt,
        lastDisconnectedAt: state.socketLastDisconnectedAt
    })));
}

export function useSessionGitStatus(sessionId: string): GitStatus | null {
    return storage(useShallow((state) => {
        const pathKey = state.getSessionPathKey(sessionId);
        return pathKey ? state.pathGitStatus[pathKey] ?? null : null;
    }));
}

export function useSessionGitStatusFiles(sessionId: string): GitStatusFiles | null {
    return storage(useShallow((state) => {
        const pathKey = state.getSessionPathKey(sessionId);
        return pathKey ? state.pathGitStatusFiles[pathKey] ?? null : null;
    }));
}

export function useSessionProjectFiles(sessionId: string): ProjectFilesList | null {
    return storage(useShallow((state) => {
        const pathKey = state.getSessionPathKey(sessionId);
        return pathKey ? state.pathProjectFiles[pathKey] ?? null : null;
    }));
}

export function useSessionFileCache(sessionId: string, filePath: string) {
    return storage(useShallow((state) => state.sessionFileCache[sessionId]?.[filePath] ?? null));
}

export function useIsDataReady(): boolean {
    return storage(useShallow((state) => state.isDataReady));
}

export function useProfile() {
    return storage(useShallow((state) => state.profile));
}

export function useFriends() {
    return storage(useShallow((state) => state.friends));
}

export function useFriendRequests() {
    return storage(useShallow((state) => {
        // Filter friends to get pending requests (where status is 'pending')
        return Object.values(state.friends).filter(friend => friend.status === 'pending');
    }));
}

export function useAcceptedFriends() {
    return storage(useShallow((state) => {
        return Object.values(state.friends).filter(friend => friend.status === 'friend');
    }));
}

export function useFriendsLoaded() {
    return storage((state) => state.friendsLoaded);
}

export function useFriend(userId: string | undefined) {
    return storage(useShallow((state) => userId ? state.friends[userId] : undefined));
}

export function useUser(userId: string | undefined) {
    return storage(useShallow((state) => userId ? state.users[userId] : undefined));
}

export function useRequestedFriends() {
    return storage(useShallow((state) => {
        // Filter friends to get sent requests (where status is 'requested')
        return Object.values(state.friends).filter(friend => friend.status === 'requested');
    }));
}
