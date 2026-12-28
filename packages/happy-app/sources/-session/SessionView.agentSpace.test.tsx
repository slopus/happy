vi.mock('@/components/delegation/RoleDetailPanel', () => ({ RoleDetailPanel: 'RoleDetailPanel' }));
// Startup state and recovery are covered by ConversationAgentStatus's own suite.
vi.mock('@/components/ConversationAgentStatus', () => ({ ConversationAgentStatus: 'ConversationAgentStatus' }));
vi.mock('@/hooks/useRoleConfigurationReturn', () => ({ useRoleConfigurationReturn: () => null }));
vi.mock('@/sync/conversationWriteFence', () => ({ enrollConversationWriteFence: vi.fn() }));
vi.mock('@/sync/conversationSubmissionRuntime', () => ({
    getConversationSubmissions: () => submissionJobs, subscribeConversationSubmissions: () => () => {},
}));
const submissionJobs = vi.hoisted(() => []);
import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentLauncher } from '@/components/agents/launchAgent';
import type { Message } from '@/sync/typesMessage';
import {
    AgentSpaceExitButton,
    SessionRightPanelContent,
} from '@/components/agents/SessionAgentSpaceBoundary';
import {
    getDesktopRightPanelWidth,
} from '@/utils/desktopNavigationLayout';
import { InactiveArchivedHint, SessionView } from './SessionView';
import { FileWorkspaceContext } from '@/components/fileWorkspace/context';
import { MessageStagingQueueView } from '@/components/MessageStagingQueueView';
import { StagedAttachmentSaveError } from '@/sync/messageStagingQueue';
import { Modal } from '@/modal';

// react-test-renderer does not publish TypeScript declarations with the package.
// @ts-expect-error The test only needs the small create/unmount surface typed below.
import TestRenderer from 'react-test-renderer';

vi.mock('@/components/ReadingWidthHandles', () => ({ ReadingWidthHandles: 'ReadingWidthHandles' }));
// Workspace identity/RPC fencing is exercised by SessionWorkspaceLink's own tests.
vi.mock('@/components/goalBoard/SessionWorkspaceLink', () => ({ SessionWorkspaceLink: 'SessionWorkspaceLink' }));
vi.mock('@/components/delegation/DelegationPanel', () => ({ DelegationAssistantBar: 'DelegationAssistantBar', DelegationInspectorPanel: 'DelegationInspectorPanel' }));
vi.mock('@/components/steward/StewardContextMenuSection', () => ({ StewardContextMenuSection: 'StewardContextMenuSection' }));
vi.mock('@/components/steward/StewardSuggestionCapsule', () => ({ StewardSuggestionCapsule: () => null }));
vi.mock('@/components/bots/StewardBotWorkbench', () => ({ StewardBotWorkbench: 'StewardBotWorkbench' }));
vi.mock('@/components/bots/StewardBotEmptyState', () => ({ StewardBotEmptyState: 'StewardBotEmptyState' }));
vi.mock('@/hooks/useSessionSteward', () => ({
    useSessionSteward: () => ({
        supported: false,
        machineId: null,
        config: { enabled: true, mode: 'hint', engine: 'codex', model: 'gpt-6.3-astra', effort: 'low', thresholds: { minTurns: 2, minChars: 80, cooldownTurns: 2, allowWithDraft: true } },
        sessionMuted: false,
        checking: false,
        recentLogs: [],
        activeSuggestion: null,
        activeSuggestionLogId: null,
        optionRecommendationForMessage: null,
        acceptSuggestion: vi.fn(),
        dismissSuggestion: vi.fn(),
        toggleSessionMute: vi.fn(async () => undefined),
        rateLog: vi.fn(async () => undefined),
        refreshState: vi.fn(async () => undefined),
        notifyUserSent: vi.fn(),
        notifyOptionAnswered: vi.fn(),
    }),
}));
vi.mock('@/components/motionWorkbench/MotionArtifactPanel', () => ({ MotionArtifactPanel: 'MotionArtifactPanel' }));
vi.mock('@/components/motionWorkbench/MotionWorkbench', async () => {
    const ReactModule = await import('react');
    return { MotionWorkbench: ReactModule.forwardRef((props: any, ref: any) => {
        ReactModule.useImperativeHandle(ref, () => ({ prepareClose: mocks.motionPrepareClose }));
        return ReactModule.createElement('MotionWorkbench', props);
    }) };
});

const mocks = vi.hoisted(() => ({
    closePanel: vi.fn(),
    motionPrepareClose: vi.fn(),
    nativeBack: null as (() => boolean) | null,
    toggleLayoutRightSidebar: vi.fn(),
    pendingCloseCallback: null as (() => void) | null,
    isDataReady: false,
    sessionAvailable: true,
    fileDiffsSidebarEnabled: false,
    runningOnMac: false,
    windowWidth: 390,
    desktopSkinId: 'default',
    reducedTransparency: false,
    desktopReadingWidth: 960,
    setDesktopReadingWidth: vi.fn(),
    flushDraft: vi.fn(),
    updateDraft: vi.fn(),
    clearDraft: vi.fn(),
    accountCurrent: true,
    accountKey: 'synthetic-account-a',
    credentials: { token: 'synthetic-test-credentials-a' },
    agentComposer: undefined as any,
    agentComposerArgs: undefined as any,
    isTablet: false,
    isLandscape: false,
    focusContext: null as unknown as React.Context<boolean>,
    rightPanelRoute: true,
    platformOS: 'android',
    desktopRightPanelCollapsed: false,
    desktopSessionRightPanelExpanded: null as string[] | null,
    extraSessions: {} as Record<string, any>,
    storageListeners: new Set<() => void>(),
    globalRightSidebarShortcut: undefined as (() => void) | undefined,
    setDesktopRightPanelCollapsed: vi.fn(),
    setDesktopSessionRightPanelExpanded: vi.fn(),
    registerRightPanelSessionScope: vi.fn(() => vi.fn()),
    updateSidebarOrganization: vi.fn(),
    sidebarOrganization: {
        lists: [],
        tags: [{ id: 'product', name: 'product', color: 'green', createdAt: 1 }],
        sessions: { 'session-1': { listId: null, tagIds: ['product'] } },
    } as any,
    spaceAgent: null as AgentLauncher | null,
    useSpaceAgentForSession: vi.fn(),
    enterSpace: vi.fn(),
    exitSpace: vi.fn(),
    routerNavigate: vi.fn(),
    navigateToTaskSession: vi.fn(),
    legacyGoalBoard: vi.fn(),
    routerPush: vi.fn(),
    routerBack: vi.fn(),
    navigationDispatch: vi.fn(),
    modalShow: vi.fn(),
    styleUseVariants: vi.fn(),
    switchDirectory: vi.fn(),
    renameSession: vi.fn(),
    renameSessionToTitle: vi.fn(),
    sessionAbort: vi.fn(),
    sendMessage: vi.fn(),
    stageSessionMessage: vi.fn(),
    copyDraftRecovery: vi.fn(),
    takeStagedMessage: vi.fn(),
    selectedImages: [] as any[],
    addImages: vi.fn(),
    removeImage: vi.fn(),
    annotations: [] as any[],
    restoreAnnotations: vi.fn(),
    commitAnnotations: vi.fn(),
    steerStagedMessage: vi.fn(),
    stagingSnapshot: { messages: [] as any[], barriers: {} },
    resumeSession: vi.fn(),
    hasPendingOutboxMessagesForSession: vi.fn(() => false),
    canResume: false,
    statusState: 'connected',
    statusConnected: true,
    socketStatus: 'connected',
    isAtLatest: true,
    hasMoreNewer: false,
    historyLoaded: true,
    verifiedOwnerEpoch: 1 as number | null,
    newerError: null as string | null,
    retryLatestMessageVerification: vi.fn(async () => {}),
    overlayPublish: vi.fn(),
    overlayReset: vi.fn(),
    abandonSessionRoute: vi.fn(),
    openSession: vi.fn(),
    sessionRouteBecameInteractive: vi.fn(),
    suspendFileViewPanel: false,
    fileViewPanelSuspender: null as Promise<void> | null,
    sessionMessages: [] as Message[],
    openSubagent: undefined as ((selection: import('@/components/subagent/SubagentInspectorContext').SubagentInspectorSelection) => void) | undefined,
    openAllSubagents: undefined as ((selections: readonly import('@/components/subagent/SubagentInspectorContext').SubagentInspectorSelection[]) => void) | undefined,
    session: {
        id: 'session-1',
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: true,
        activeAt: 1,
        metadata: {
            machineId: 'm1',
            path: '/Users/jacky/health',
            host: 'mac',
            name: 'Mac mini',
            flavor: 'codex',
            capabilities: undefined as undefined | { codexSteer?: boolean; delegation?: 1 },
        },
        metadataVersion: 1,
        agentState: null as null | { turnStatus: { status: 'failed' | 'running' | 'completed'; updatedAt: number; turnId: string } },
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 1,
        presence: 'online',
    },
}));

// Goal Board owns its RPC/account lifecycle in dedicated hook tests. Keep
// this SessionView test focused on route ownership and surface composition.
vi.mock('@/hooks/useGoalBoard', () => ({ useGoalBoard: (...args: unknown[]) => { mocks.legacyGoalBoard(...args); return ({
    snapshot: null, catalog: [], loading: false, error: null, offline: true,
    openingTaskId: null, activeTaskId: undefined, parentSessionId: (mocks.session.metadata as any).goalBoard?.parentSessionId,
    selectFeature: vi.fn(), refresh: vi.fn(), openTask: vi.fn(), getTaskSessionId: () => null,
}); } }));
vi.mock('@/hooks/useNavigateToSession', () => ({ useNavigateToSession: () => mocks.navigateToTaskSession }));

vi.mock('@/components/goalBoard/GoalBoardPanel', () => ({ GoalBoardPanel: (props: any) => React.createElement('GoalBoardPanel', props) }));
vi.mock('@/components/GoalArtifactWindow', () => ({ GoalArtifactWindow: (props: any) => React.createElement('GoalArtifactWindow', props) }));
vi.mock('@/components/GoalArtifactViewer', () => ({ GoalArtifactViewer: (props: any) => React.createElement('GoalArtifactViewer', props) }));

vi.mock('react-native', () => ({
    BackHandler: { addEventListener: (_event: string, listener: () => boolean) => { mocks.nativeBack = listener; return { remove: () => { mocks.nativeBack = null; } }; } },
    AccessibilityInfo: {
        isReduceMotionEnabled: vi.fn(() => new Promise<boolean>(() => {})),
        addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    ActivityIndicator: 'ActivityIndicator',
    Platform: {
        get OS() {
            return mocks.platformOS;
        },
        select: (choices: Record<string, unknown>) => choices[mocks.platformOS] ?? choices.default,
    },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View',
    useWindowDimensions: () => ({ width: mocks.windowWidth, height: 844 }),
}));
vi.mock('react-native-reanimated', () => ({
    default: { View: 'AnimatedView' },
    Easing: { cubic: 'cubic', out: (value: unknown) => value },
    useAnimatedStyle: (factory: () => object) => factory(),
    useSharedValue: (value: unknown) => ({ value }),
    withTiming: (value: unknown) => value,
}));
vi.mock('@expo/vector-icons', () => ({ Feather: 'Feather', Ionicons: 'Ionicons', Octicons: 'Octicons', MaterialCommunityIcons: 'MaterialCommunityIcons' }));
vi.mock('react-native-unistyles', () => {
    const theme = {
        dark: true,
        colors: {
            imageOverlay: {
                surface: '#222', surfacePressed: '#333', surfaceSelected: '#444',
                text: '#fff', destructive: '#ffb4ab',
            },
            accent: '#7c5cbf',
            divider: '#444444',
            groupped: { background: '#111111' },
            header: { tint: '#ffffff' },
            primary: '#7c5cbf',
            shadow: { color: '#000000', opacity: 0.2 },
            desktopSkin: { readingWide: 'rgba(21,26,33,0.51)', readingSolid: '#151A21' },
            surface: '#171717',
            surfaceHigh: '#202020',
            surfacePressed: '#333333',
            text: '#ffffff',
            textSecondary: '#aaaaaa',
            textLink: '#9cc8ef',
            button: {
                primary: {
                    background: '#7c5cbf',
                    tint: '#ffffff',
                },
            },
        },
    };
    return {
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: unknown) => {
                const styles = typeof factory === 'function'
                    ? (factory as (value: typeof theme) => object)(theme)
                    : factory;
                return { ...styles as object, useVariants: mocks.styleUseVariants };
            },
        },
        useUnistyles: () => ({ theme }),
    };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/components/haptics', () => ({ hapticsLight: vi.fn() }));
vi.mock('@/hooks/useReducedTransparency', () => ({ useReducedTransparency: () => mocks.reducedTransparency }));
vi.mock('@/components/DesktopSkinCanvas', () => ({ DesktopSkinCanvas: (props: any) => React.createElement('DesktopSkinCanvas', props) }));
vi.mock('@/components/rightPanel/SessionCapabilityHub', () => ({ SessionCapabilityHub: 'SessionCapabilityHub' }));
vi.mock('@/components/RightSwipePanelHost', async () => {
    const ReactModule = await import('react');
    return {
        RightSwipePanelHost: ({ panelContent, children, ...props }: { panelContent: React.ReactNode; children: React.ReactNode }) => (
            ReactModule.createElement('RightSwipePanelHost', { panelContent, ...props }, children, panelContent)
        ),
        useRightSwipePanel: () => ({
            isOpen: true,
            closePanel: (callback?: () => void) => {
                mocks.closePanel(callback);
                mocks.pendingCloseCallback = callback ?? null;
            },
            focusPanel: vi.fn(),
            registerBackHandler: vi.fn(),
        }),
    };
});
vi.mock('@/text', () => ({
    t: (key: string, values?: { current?: number; total?: number; title?: string }) => {
        if (key === 'agentSpace.exit') return 'Exit space';
        if (key.endsWith('paginationAccessibility')) return `Tip ${values?.current} of ${values?.total}`;
        if (key.endsWith('actionAccessibility')) return `Use quick action: ${values?.title}`;
        return key;
    },
}));

vi.mock('@/components/AgentContentView', async () => {
    const ReactModule = await import('react');
    return {
        AgentContentView: ({ children, content, input }: {
            children?: React.ReactNode;
            content?: React.ReactNode;
            input: React.ReactNode;
        }) => ReactModule.createElement('AgentContentView', {}, content ?? children, input),
    };
});
vi.mock('@/components/SubmittedAttachmentPreview', () => ({ SubmittedAttachmentPreview: 'SubmittedAttachmentPreview' }));
vi.mock('@/components/MessageComposer', () => ({ MessageComposer: 'MessageComposer' }));
vi.mock('@/sync/messageStagingQueueRuntime', () => ({
    stageSessionMessage: mocks.stageSessionMessage,
    copyConversationSwitchDraftRecovery: mocks.copyDraftRecovery,
    messageStagingQueue: {
        getSnapshot: () => mocks.stagingSnapshot,
        subscribe: () => () => {},
        steer: mocks.steerStagedMessage,
        remove: vi.fn(),
        take: mocks.takeStagedMessage,
    },
}));
vi.mock('@/components/layout', () => ({ layout: { maxWidth: 800, headerMaxWidth: 800 } }));
vi.mock('@/components/autocomplete/suggestions', () => ({ getSuggestions: () => [] }));
vi.mock('@/components/ChatHeaderView', async () => {
    const ReactModule = await import('react');
    return {
        ChatHeaderView: ({ leftSlot, titleSlot, rightSlot, ...props }: { leftSlot?: React.ReactNode; titleSlot?: React.ReactNode; rightSlot?: React.ReactNode; headerContentLeftInset?: number }) => (
            ReactModule.createElement('ChatHeaderView', props, leftSlot, titleSlot, rightSlot)
        ),
    };
});
vi.mock('@/components/SessionHeaderChip', () => ({ SessionHeaderChip: 'SessionHeaderChip' }));
vi.mock('@/components/SessionInfoDropdown', () => ({ SessionInfoDropdown: 'SessionInfoDropdown' }));
vi.mock('@/components/PublicSessionShareDialog', () => ({ PublicSessionShareDialog: 'PublicSessionShareDialog' }));
vi.mock('@/components/SessionOrganizerDialog', () => ({ SessionOrganizerDialog: 'SessionOrganizerDialog' }));
vi.mock('@/components/ChatList', async () => {
    const ReactModule = await import('react');
    const { useSubagentInspector } = await import('@/components/subagent/SubagentInspectorContext');
    return {
        ChatList: (props: { followLatestRequest?: number }) => {
            const inspector = useSubagentInspector();
            mocks.openSubagent = inspector?.open;
            mocks.openAllSubagents = inspector?.openAll;
            return ReactModule.createElement('ChatList', props);
        },
    };
});
vi.mock('@/components/subagent/SubagentInspectorPanel', async () => {
    const ReactModule = await import('react');
    return {
        SubagentInspectorPanel: (props: Record<string, unknown>) => (
            ReactModule.createElement('SubagentInspectorPanel', props)
        ),
    };
});
vi.mock('@/components/Deferred', () => ({ Deferred: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/EmptyMessages', () => ({ EmptyMessages: 'EmptyMessages' }));
vi.mock('@/components/FilesSidebar', () => ({ FilesSidebar: 'FilesSidebar' }));
vi.mock('@/components/DesktopPresenceTransition', async () => {
    const ReactModule = await import('react');
    return {
        DesktopPresenceTransition: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
            ReactModule.createElement('DesktopPresenceTransition', props, children)
        ),
    };
});
vi.mock('@/components/AllFilesDiffView', () => ({ AllFilesDiffView: 'AllFilesDiffView' }));
vi.mock('@/components/FileViewPanel', async () => {
    const ReactModule = await import('react');
    return {
        FileViewPanel: (props: Record<string, unknown>) => {
            if (mocks.suspendFileViewPanel && mocks.fileViewPanelSuspender) {
                throw mocks.fileViewPanelSuspender;
            }
            return ReactModule.createElement('FileViewPanel', props);
        },
    };
});
vi.mock('@/components/diff/PierreDiffView', () => ({ prefetchPierreDiff: vi.fn() }));
vi.mock('@/hooks/useDraft', () => ({ useDraft: () => ({ clearDraft: mocks.clearDraft, updateDraft: mocks.updateDraft, flushDraft: mocks.flushDraft }) }));
vi.mock('@/auth/accountRuntime', () => ({
    accountRuntimeCurrent: () => mocks.accountCurrent,
    getActiveAccountKey: () => mocks.accountKey,
}));
vi.mock('@/components/annotations/MessageAnnotations', async importOriginal => {
    const actual = await importOriginal<typeof import('@/components/annotations/MessageAnnotations')>();
    return { ...actual,
        useMessageAnnotations: () => mocks.annotations,
        prepareAnnotatedMessage: (_sessionId: string, text: string) => {
            const annotations = [...mocks.annotations];
            return { text, displayText: text, annotations, annotationReview: undefined,
                commit: () => mocks.commitAnnotations(annotations) };
        },
        restoreAnnotatedMessage: (sessionId: string, annotations: any[]) => {
            mocks.restoreAnnotations(sessionId, annotations);
            mocks.annotations = structuredClone(annotations);
        },
    };
});
vi.mock('@/hooks/useSessionAgentComposer', () => ({ useSessionAgentComposer: (args: any) => {
    mocks.agentComposerArgs = args;
    return mocks.agentComposer;
} }));
vi.mock('@/hooks/useComposerPrediction', () => ({ useComposerPrediction: () => ({ text: null, invalidate: vi.fn(), onTextChange: vi.fn(), onInputActivity: vi.fn() }) }));
vi.mock('@/hooks/useImagePicker', () => ({
    useImagePicker: () => ({
        selectedImages: mocks.selectedImages,
        pickImages: vi.fn(),
        removeImage: mocks.removeImage,
        clearImages: vi.fn(),
        addImages: mocks.addImages,
    }),
}));
vi.mock('@/hooks/useGlobalKeyboard', () => ({
    useGlobalKeyboard: (_handler: (() => void) | undefined, options: { onToggleRightSidebar?: () => void }) => {
        mocks.globalRightSidebarShortcut = options.onToggleRightSidebar;
    },
}));
vi.mock('@/hooks/useSessionQuickActions', () => ({
    useSessionQuickActions: () => ({
        canResume: mocks.canResume,
        renameSession: mocks.renameSession,
        renameSessionToTitle: mocks.renameSessionToTitle,
        renamingSession: false,
        resumeSession: mocks.resumeSession,
        resumingSession: false,
    }),
}));
vi.mock('@/hooks/useSessionWorkingDirectory', () => ({
    useSessionWorkingDirectory: () => ({
        currentPath: mocks.session.metadata.path,
        currentPathLabel: '~/health',
        fullPath: mocks.session.metadata.path,
        homeDir: '/Users/jacky',
        machineId: mocks.session.metadata.machineId,
        machineOnline: true,
        recentPaths: [],
        switching: false,
        switchDirectory: mocks.switchDirectory,
    }),
}));
vi.mock('@/hooks/useDesktopWorkspaceLayout', () => ({
    useDesktopWorkspaceLayout: () => ({
        enabled: mocks.isTablet,
        leftVisible: mocks.isTablet,
        leftMaximumWidth: 640,
        leftWidth: mocks.isTablet ? Math.min(Math.max(Math.floor(mocks.windowWidth * 0.3), 250), 360) : 0,
        rightPanelAvailable: mocks.isTablet
            && mocks.rightPanelRoute
            && (mocks.platformOS === 'web' || mocks.runningOnMac)
            && mocks.windowWidth >= 1100,
        rightExpandedWidth: getDesktopRightPanelWidth(mocks.windowWidth),
        rightVisible: !mocks.desktopRightPanelCollapsed,
        rightMaximumWidth: 640,
        rightWidth: getDesktopRightPanelWidth(mocks.windowWidth),
        resizingSide: null,
        beginPanelResize: vi.fn(),
        continuePanelResize: vi.fn(),
        endPanelResize: vi.fn(),
        resizePanelBy: vi.fn(),
        registerRightPanelSessionScope: mocks.registerRightPanelSessionScope,
        toggleLeftSidebar: vi.fn(),
        toggleRightSidebar: mocks.toggleLayoutRightSidebar,
    }),
}));
vi.mock('@/hooks/useAgentSpace', () => ({
    useAgentSpace: () => ({ enter: mocks.enterSpace, exit: mocks.exitSpace }),
    useSpaceAgentForSession: (session: unknown) => mocks.useSpaceAgentForSession(session),
}));
vi.mock('@/sync/storage', () => ({
    storage: {
        subscribe: (listener: () => void) => {
            mocks.storageListeners.add(listener);
            return () => { mocks.storageListeners.delete(listener); };
        },
        getState: () => ({
            sessions: {
                'session-1': { id: 'session-1', draft: '', metadata: mocks.session.metadata },
                ...mocks.extraSessions,
            },
            currentViewingSessionId: null,
            applyLocalSettings: vi.fn(),
            resetSessionAgentOverrides: vi.fn(),
            setCurrentViewingSession: vi.fn(),
        }),
    },
    useIsDataReady: () => mocks.isDataReady,
    useSocketStatus: () => ({ status: mocks.socketStatus }),
    useLocalSetting: (key: string) => {
        if (key === 'sessionDiscussionModes') return {};
        if (key === 'acknowledgedCliVersions') return {};
        if (key === 'desktopRightPanelCollapsed') return mocks.desktopRightPanelCollapsed;
        if (key === 'desktopSessionRightPanelExpanded') {
            return mocks.desktopSessionRightPanelExpanded ?? (mocks.desktopRightPanelCollapsed ? [] : ['session-1']);
        }
        if (key === 'desktopSkinId') return mocks.desktopSkinId;
        if (key === 'desktopReadingWidth') return mocks.desktopReadingWidth;
        if (key === 'sidebarOrganization') return mocks.sidebarOrganization;
        return false;
    },
    useLocalSettingMutable: (key: string) => {
        if (key === 'desktopRightPanelCollapsed') {
            return [mocks.desktopRightPanelCollapsed, mocks.setDesktopRightPanelCollapsed];
        }
        if (key === 'desktopSessionRightPanelExpanded') {
            return [
                mocks.desktopSessionRightPanelExpanded ?? (mocks.desktopRightPanelCollapsed ? [] : ['session-1']),
                mocks.setDesktopSessionRightPanelExpanded,
            ];
        }
        if (key === 'desktopReadingWidth') return [mocks.desktopReadingWidth, mocks.setDesktopReadingWidth];
        return [false, vi.fn()];
    },
    useSettingUpdater: () => mocks.updateSidebarOrganization,
    useMachine: () => null,
    useSession: (id?: string) => mocks.sessionAvailable ? ((id && mocks.extraSessions[id]) || mocks.session) : null,
    useSessionMessages: () => ({ messages: mocks.sessionMessages, isLoaded: mocks.historyLoaded,
        isAtLatest: mocks.isAtLatest, hasMoreNewer: mocks.hasMoreNewer,
        latestVerifiedOwnerEpoch: mocks.verifiedOwnerEpoch, newerError: mocks.newerError }),
    useSessionUsage: () => undefined,
    useSetting: (key: string) => {
        if (key === 'fileDiffsSidebar') return mocks.fileDiffsSidebarEnabled;
        if (key === 'sidebarOrganization') return mocks.sidebarOrganization;
        return false;
    },
}));
vi.mock('@/sync/gitStatusSync', () => ({ gitStatusSync: { getSync: vi.fn() } }));
vi.mock('@/sync/ops', () => ({ sessionAbort: mocks.sessionAbort, sessionListDirectory: vi.fn() }));
vi.mock('@/sync/sync', () => ({ sync: {
    getCredentials: () => mocks.credentials,
    beginSessionRoute: (sessionId: string) => ({ sessionId, ownerEpoch: 1, phase: 'opening' as const }),
    isSessionRouteOwner: () => true,
    promoteSessionRoute: (owner: object) => ({ ...owner, phase: 'interactive' as const }),
    leaveSessionRoute: () => true,
    abandonSessionRoute: mocks.abandonSessionRoute,
    onSessionVisible: vi.fn(),
    openSession: mocks.openSession,
    sendMessage: mocks.sendMessage,
    retryLatestMessageVerification: mocks.retryLatestMessageVerification,
    hasPendingOutboxMessagesForSession: mocks.hasPendingOutboxMessagesForSession,
    sessionRouteBecameInteractive: mocks.sessionRouteBecameInteractive,
} }));
vi.mock('@/modal', () => ({ Modal: { alert: vi.fn(), confirm: vi.fn(), show: mocks.modalShow } }));
vi.mock('@/utils/platform', () => ({ isRunningOnMac: () => mocks.runningOnMac }));
vi.mock('@/utils/responsive', () => ({
    useDeviceType: () => 'phone',
    useHeaderHeight: () => 52,
    useIsLandscape: () => mocks.isLandscape,
    useIsTablet: () => mocks.isTablet,
}));
vi.mock('@/hooks/useSessionResultSyncing', () => ({ useSessionResultSyncing: () => false }));
vi.mock('@/utils/sessionUtils', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/utils/sessionUtils')>();
    return {
        ...actual,
        formatPathRelativeToHome: (path: string) => path,
        getResumeCommandBlock: () => null,
        getSessionName: () => 'Health session',
        useSessionStatus: () => ({
            isConnected: mocks.statusConnected,
            state: mocks.statusState,
            statusColor: '#ffffff',
            statusDotColor: '#00ff00',
            statusText: 'Online',
            isPulsing: false,
        }),
    };
});
vi.mock('@/utils/versionUtils', () => ({ isVersionSupported: () => true, MINIMUM_CLI_VERSION: '0.0.0' }));
vi.mock('@/-session/sessionOverlayNav', () => ({
    useOverlayNav: {
        getState: () => ({ publish: mocks.overlayPublish, reset: mocks.overlayReset }),
    },
}));
vi.mock('expo-application', () => ({ applicationId: 'build.paws.preview' }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('expo-router', () => ({
    useNavigation: () => ({ dispatch: mocks.navigationDispatch }),
    useRouter: () => ({ back: mocks.routerBack, navigate: mocks.routerNavigate, push: mocks.routerPush }),
}));
vi.mock('@react-navigation/native', async () => {
    const ReactModule = await import('react');
    mocks.focusContext = ReactModule.createContext(true);
    return {
        DrawerActions: { openDrawer: () => ({ type: 'OPEN_DRAWER' }) },
        useIsFocused: () => ReactModule.useContext(mocks.focusContext),
    };
});

function makeAgent(overrides: Partial<AgentLauncher> = {}): AgentLauncher {
    return {
        id: 'health-agent',
        name: 'Health Agent',
        glyph: 'H',
        color: '#0F766E',
        machineId: 'm1',
        path: '~/health',
        presets: [],
        kind: 'standard',
        spaceType: 'health',
        imageStyleIds: [],
        imageVariantsPerStyle: 1,
        ...overrides,
    };
}

describe('SessionView Agent-space boundary', () => {
    const originalConsoleError = console.error;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.motionPrepareClose.mockResolvedValue(true);
        mocks.extraSessions = {};
        mocks.storageListeners.clear();
        mocks.selectedImages = [];
        mocks.annotations = [];
        mocks.stagingSnapshot = { messages: [], barriers: {} };
        mocks.accountCurrent = true;
        mocks.accountKey = 'synthetic-account-a';
        mocks.credentials = { token: 'synthetic-test-credentials-a' };
        mocks.copyDraftRecovery.mockReset();
        mocks.takeStagedMessage.mockReset();
        mocks.addImages.mockReset();
        mocks.addImages.mockImplementation((images: any[]) => { mocks.selectedImages = [...mocks.selectedImages, ...images]; });
        vi.mocked(Modal.confirm).mockReset();
        vi.mocked(Modal.confirm).mockResolvedValue(true);
        mocks.agentComposer = undefined;
        mocks.agentComposerArgs = undefined;
        mocks.pendingCloseCallback = null;
        mocks.isDataReady = false;
        mocks.nativeBack = null;
        mocks.session.metadata.flavor = 'codex';
        (mocks.session.metadata as any).goalBoard = undefined;
        mocks.sessionAvailable = true;
        mocks.fileDiffsSidebarEnabled = false;
        mocks.runningOnMac = false;
        mocks.windowWidth = 390;
        mocks.desktopSkinId = 'default';
        mocks.reducedTransparency = false;
        mocks.desktopReadingWidth = 960;
        mocks.isTablet = false;
        mocks.isLandscape = false;
        mocks.rightPanelRoute = true;
        mocks.platformOS = 'android';
        mocks.desktopRightPanelCollapsed = false;
        mocks.desktopSessionRightPanelExpanded = null;
        mocks.setDesktopSessionRightPanelExpanded.mockReset();
        mocks.registerRightPanelSessionScope.mockReset().mockImplementation(() => vi.fn());
        mocks.sidebarOrganization = {
            lists: [],
            tags: [{ id: 'product', name: 'product', color: 'green', createdAt: 1 }],
            sessions: { 'session-1': { listId: null, tagIds: ['product'] } },
        };
        mocks.suspendFileViewPanel = false;
        mocks.fileViewPanelSuspender = null;
        mocks.sessionMessages = [];
        mocks.openSubagent = undefined;
        mocks.openAllSubagents = undefined;
        mocks.globalRightSidebarShortcut = undefined;
        mocks.spaceAgent = null;
        mocks.canResume = false;
        mocks.statusState = 'connected';
        mocks.statusConnected = true;
        mocks.socketStatus = 'connected';
        mocks.isAtLatest = true;
        mocks.hasMoreNewer = false;
        mocks.historyLoaded = true;
        mocks.verifiedOwnerEpoch = 1;
        mocks.newerError = null;
        mocks.session.agentState = null;
        mocks.session.metadata.capabilities = undefined;
        mocks.stageSessionMessage.mockResolvedValue(undefined);
        mocks.sendMessage.mockResolvedValue(undefined);
        mocks.hasPendingOutboxMessagesForSession.mockReturnValue(false);
        mocks.useSpaceAgentForSession.mockImplementation(() => mocks.spaceAgent);
        mocks.openSession.mockImplementation(async () => mocks.sessionAvailable ? 'ready' : 'not-found');
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => {
            if (values[0] === 'react-test-renderer is deprecated. See https://react.dev/warnings/react-test-renderer') return;
            originalConsoleError(...values);
        });
    });

    afterEach(() => consoleErrorSpy.mockRestore());

    function syntheticEditor(text = '') {
        const editor = { text, write: vi.fn(), focus: vi.fn() };
        editor.write.mockImplementation((value: string) => { editor.text = value; });
        return editor;
    }

    function syntheticWorkspace() {
        const workspace = { enabled: false, root: '/synthetic', sessionId: 'session-1',
            snapshot: { open: false, active: null, tabs: [], documents: {} }, maximized: false, chatWidth: 500,
            reference: null as any, setReference: vi.fn() };
        workspace.setReference.mockImplementation((update: any) => {
            workspace.reference = typeof update === 'function' ? update(workspace.reference) : update;
        });
        return workspace;
    }

    it.each([false, true])('keeps one Web film-association request host in ordinary and project conversations (embedded=%s)', async embedded => {
        mocks.isDataReady = true; mocks.platformOS = 'web';
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={syntheticWorkspace() as any}>
            <SessionView id="session-1" embedded={embedded} />
        </FileWorkspaceContext.Provider>); });
        expect(renderer.root.findAllByType('MotionArtifactPanel')).toHaveLength(1);
        expect(renderer.root.findByType('MotionArtifactPanel').props).toMatchObject({ sessionId: 'session-1', mode: 'request' });
        expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it.each(['android', 'ios'])('does not mount a film-association request host on %s', async platform => {
        mocks.isDataReady = true; mocks.platformOS = platform;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" embedded />); });
        expect(renderer.root.findAllByType('MotionArtifactPanel')).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it('opens a project film in the embedded host and honors its close guard without replacing the conversation', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web';
        let guard: (() => Promise<boolean>) | undefined;
        const workspace = { ...syntheticWorkspace(), motionProjectRequest: { id: 1, sessionId: 'session-1', projectPath: '/elsewhere/film' } as any,
            registerMotionLeaveGuard: vi.fn((callback: () => Promise<boolean>) => { guard = callback; return () => { guard = undefined; }; }),
            prepareLeave: vi.fn(() => guard?.() ?? Promise.resolve(true)), closeMotionProject: vi.fn() };
        workspace.closeMotionProject.mockImplementation(() => { workspace.motionProjectRequest = undefined; });
        const render = () => <FileWorkspaceContext.Provider value={{ ...workspace } as any}><SessionView id="session-1" embedded projectTaskContext /></FileWorkspaceContext.Provider>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(render()); });
        const composer = renderer.root.findByType('MessageComposer');
        expect(renderer.root.findByType('RightSwipePanelHost').props).toMatchObject({ open: true, enabled: true, fullWidth: true, panelAccessibilityLabel: 'motionWorkbench.title' });
        expect(renderer.root.findByType('MotionWorkbench').props).toMatchObject({ sessionId: 'session-1', projectPath: '/elsewhere/film', visible: true });
        expect(workspace.registerMotionLeaveGuard).toHaveBeenCalledOnce();
        mocks.motionPrepareClose.mockResolvedValueOnce(false);
        await act(async () => renderer.root.findByType('RightSwipePanelHost').props.onOpenChange(false));
        expect(workspace.closeMotionProject).not.toHaveBeenCalled();
        expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(true);
        await act(async () => renderer.root.findByType('RightSwipePanelHost').props.onOpenChange(false));
        expect(workspace.closeMotionProject).toHaveBeenCalledOnce();
        await act(async () => renderer.update(render()));
        expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(false);
        expect(renderer.root.findByType('MessageComposer')).toBe(composer);
        expect(mocks.clearDraft).not.toHaveBeenCalled(); expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        expect(mocks.routerNavigate).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('does not close a newer embedded film after an older close confirmation resolves', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web';
        let finish!: (ready: boolean) => void;
        const workspace = { ...syntheticWorkspace(), motionProjectRequest: { id: 1, sessionId: 'session-1', projectPath: '/elsewhere/film' },
            prepareLeave: vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; })), closeMotionProject: vi.fn() };
        const render = () => <FileWorkspaceContext.Provider value={{ ...workspace } as any}><SessionView id="session-1" embedded /></FileWorkspaceContext.Provider>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(render()); });
        act(() => renderer.root.findByType('RightSwipePanelHost').props.onOpenChange(false));
        workspace.motionProjectRequest = { id: 2, sessionId: 'session-1', projectPath: '/elsewhere/new-film' };
        await act(async () => renderer.update(render()));
        await act(async () => finish(true));
        expect(workspace.closeMotionProject).not.toHaveBeenCalled();
        expect(renderer.root.findByType('MotionWorkbench').props.projectPath).toBe('/elsewhere/new-film');
        act(() => renderer.unmount());
    });

    it('allocates the main desktop workspace to a film while preserving the mounted conversation and panel preferences', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web'; mocks.isTablet = true; mocks.windowWidth = 1600;
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Keep this conversation' }];
        const workspace = { ...syntheticWorkspace(), motionProjectRequest: undefined as any,
            closeMotionProject: vi.fn(), setChatWidth: vi.fn() };
        workspace.closeMotionProject.mockImplementation(() => { workspace.motionProjectRequest = undefined; });
        const render = () => <FileWorkspaceContext.Provider value={{ ...workspace } as any}><SessionView id="session-1" /></FileWorkspaceContext.Provider>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(render()); });
        const chat = renderer.root.findByType('ChatList'), composer = renderer.root.findByType('MessageComposer');
        workspace.motionProjectRequest = { id: 1, sessionId: 'session-1', projectPath: '/elsewhere/film' };
        await act(async () => renderer.update(render()));
        const stage = renderer.root.findByProps({ testID: 'desktop-motion-workbench-panel' });
        expect([stage.props.style].flat(Infinity)).toContainEqual(expect.objectContaining({ flex: 1, minWidth: 0 }));
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-motion' }).findAllByType('MotionWorkbench')).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-toggle-button' })).toHaveLength(0);
        await act(async () => renderer.root.findByType('FileWorkspaceResizeHandle').props.onWidthChange(460));
        expect([renderer.root.findByProps({ testID: 'desktop-workspace-main' }).props.style].flat(Infinity)).toContainEqual(expect.objectContaining({ width: 460 }));
        expect(workspace.setChatWidth).not.toHaveBeenCalled(); expect(workspace.chatWidth).toBe(500);
        const studio = renderer.root.findByType('MotionWorkbench');
        await act(async () => renderer.root.findByProps({ testID: 'desktop-motion-toggle-chat' }).props.onPress());
        const chatStyles = [renderer.root.findByProps({ testID: 'desktop-workspace-main' }).props.style].flat(Infinity).filter(Boolean);
        expect(chatStyles).toContainEqual({ display: 'none' });
        expect(renderer.root.findByType('MotionWorkbench')).toBe(studio);
        await act(async () => renderer.root.findByProps({ testID: 'desktop-motion-toggle-chat' }).props.onPress());
        expect([renderer.root.findByProps({ testID: 'desktop-workspace-main' }).props.style].flat(Infinity).filter(Boolean)).not.toContainEqual({ display: 'none' });
        await act(async () => studio.props.onClose());
        await act(async () => renderer.update(render()));
        expect(renderer.root.findByType('ChatList')).toBe(chat); expect(renderer.root.findByType('MessageComposer')).toBe(composer);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled(); expect(mocks.clearDraft).not.toHaveBeenCalled();
        expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('temporarily uses the full available film width on a smaller desktop and restores the existing conversation on demand', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web'; mocks.isTablet = true; mocks.windowWidth = 1100;
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Keep reading position' }];
        const workspace = { ...syntheticWorkspace(), motionProjectRequest: { id: 1, sessionId: 'session-1', projectPath: '/elsewhere/film' } };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={workspace as any}><SessionView id="session-1" /></FileWorkspaceContext.Provider>); });
        const chat = renderer.root.findByType('ChatList'), studio = renderer.root.findByType('MotionWorkbench');
        expect([renderer.root.findByProps({ testID: 'desktop-workspace-main' }).props.style].flat(Infinity)).toContainEqual({ display: 'none' });
        expect(renderer.root.findByProps({ testID: 'desktop-motion-workbench-panel' }).findByType('MotionWorkbench')).toBe(studio);
        await act(async () => renderer.root.findByProps({ testID: 'desktop-motion-toggle-chat' }).props.onPress());
        expect([renderer.root.findByProps({ testID: 'desktop-workspace-main' }).props.style].flat(Infinity).filter(Boolean)).not.toContainEqual({ display: 'none' });
        expect(renderer.root.findByType('ChatList')).toBe(chat); expect(renderer.root.findByType('MotionWorkbench')).toBe(studio);
        act(() => renderer.unmount());
    });

    it('does not inherit a maximized file pane or its wide chat allocation when opening a film', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web'; mocks.isTablet = true; mocks.windowWidth = 1600;
        const workspace = { ...syntheticWorkspace(), enabled: true, maximized: true, chatWidth: 1200, chatWidthCustomized: true, closeMotionProject: vi.fn(),
            snapshot: { open: true, active: '/synthetic/readme.md', tabs: [], documents: {} },
            motionProjectRequest: { id: 1, sessionId: 'session-1', projectPath: '/elsewhere/film' } as any };
        workspace.closeMotionProject.mockImplementation(() => { workspace.motionProjectRequest = undefined; });
        const render = () => <FileWorkspaceContext.Provider value={{ ...workspace } as any}><SessionView id="session-1" /></FileWorkspaceContext.Provider>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(render()); });
        const main = () => [renderer.root.findByProps({ testID: 'desktop-workspace-main' }).props.style].flat(Infinity).filter(Boolean);
        expect(main()).not.toContainEqual({ display: 'none' });
        expect(main()).toContainEqual(expect.objectContaining({ width: 486, minWidth: 310 }));
        expect(renderer.root.findAllByType('FileWorkspace')).toHaveLength(0);
        expect(workspace.maximized).toBe(true); expect(workspace.chatWidth).toBe(1200);
        await act(async () => renderer.root.findByType('MotionWorkbench').props.onClose());
        await act(async () => renderer.update(render()));
        expect(renderer.root.findByType('FileWorkspace')).toBeDefined();
        expect(main()).toContainEqual({ display: 'none' });
        expect(workspace.maximized).toBe(true); expect(workspace.chatWidth).toBe(1200);
        act(() => renderer.unmount());
    });

    it('closes an auxiliary desktop inspector without closing the film in the main workspace', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web'; mocks.isTablet = true; mocks.windowWidth = 1600;
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Conversation' }];
        const workspace = { ...syntheticWorkspace(), motionProjectRequest: { id: 1, sessionId: 'session-1', projectPath: '/elsewhere/film' }, closeMotionProject: vi.fn() };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={workspace as any}><SessionView id="session-1" /></FileWorkspaceContext.Provider>); });
        const studio = renderer.root.findByType('MotionWorkbench');
        act(() => mocks.openSubagent?.({ kind: 'role-detail', id: 'role:writer', roleId: 'writer', machineId: 'm1', title: 'Writer', status: 'completed' }));
        expect(renderer.root.findByType('RoleDetailPanel')).toBeDefined();
        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props.onPress());
        expect(renderer.root.findAllByType('RoleDetailPanel')).toHaveLength(0);
        expect(renderer.root.findByType('MotionWorkbench')).toBe(studio);
        expect(workspace.closeMotionProject).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('uses the full compact Web drawer for the film while keeping the conversation beneath it', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web'; mocks.isTablet = true; mocks.windowWidth = 960;
        const workspace = { ...syntheticWorkspace(), motionProjectRequest: { id: 1, sessionId: 'session-1', projectPath: '/elsewhere/film' } };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={workspace as any}><SessionView id="session-1" /></FileWorkspaceContext.Provider>); });
        expect(renderer.root.findByType('RightSwipePanelHost').props).toMatchObject({ open: true, fullWidth: true });
        expect(renderer.root.findByType('MessageComposer')).toBeDefined();
        act(() => renderer.unmount());
    });

    async function mountRecoveryView(editor: ReturnType<typeof syntheticEditor>, workspace: ReturnType<typeof syntheticWorkspace>) {
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={workspace as any}>
                <SessionView id="session-1" embedded />
            </FileWorkspaceContext.Provider>, {
                createNodeMock: (element: any) => element.type === 'MessageComposer' ? {
                    getText: () => editor.text, setTextAndSelection: editor.write, focus: editor.focus,
                } : null,
            });
        });
        return renderer;
    }

    it.each(['ordinary', 'agent-switch'] as const)('keeps the selected film reference across two accepted %s submissions', async destination => {
        mocks.isDataReady = true; mocks.platformOS = 'web';
        const editor = syntheticEditor('First film request');
        const workspace = syntheticWorkspace();
        const reference = { path: '/synthetic/film/mh.json', hash: 'b'.repeat(64), motion: { projectId: 'a'.repeat(64), projectPath: '/synthetic/film', title: 'Selected film', documentRevision: 7, buildId: 'build-7', markerVersion: 'markers', snapshotHash: 'b'.repeat(64) } };
        workspace.reference = reference;
        const renderer = await mountRecoveryView(editor, workspace);
        for (const prompt of ['First film request', 'Second film request']) {
            editor.text = prompt;
            if (destination === 'agent-switch') {
                const submission = await mocks.agentComposerArgs.readSubmission();
                expect(submission.prompt).toContain('/synthetic/film');
                await act(async () => submission.onQueued());
            } else {
                await act(async () => renderer.root.findByType('MessageComposer').props.onSend());
            }
            expect(workspace.reference).toEqual(reference);
        }
        if (destination === 'ordinary') expect(mocks.stageSessionMessage).toHaveBeenCalledTimes(2);
        act(() => renderer.unmount());
    });

    function syntheticManualRecovery() {
        const message = {
            id: 'synthetic-switch-draft', sessionId: 'session-1', text: 'Synthetic model-only prepared context',
            draftText: '  原样 synthetic draft\nsecond line  \n', displayText: 'Synthetic visible draft', modeMeta: {},
            status: 'failed' as const, deliveryUncertain: true,
            manualRecovery: { kind: 'conversation-switch' as const, rootSessionId: 'session-1' },
            annotations: [{ id: 'synthetic-annotation', revision: 1, messageId: 'synthetic-message', quote: 'synthetic quote',
                anchorText: 'synthetic quote', start: 0, end: 15, comment: 'synthetic comment' }],
            fileReference: { path: '/synthetic/reference.md', hash: 'synthetic-baseline', quote: 'synthetic selected passage' },
            attachments: [{ id: 'synthetic-image', uri: 'file:///synthetic/recovery.png', width: 1, height: 1, size: 6,
                mimeType: 'image/png', name: 'synthetic.png', stagingKey: 'synthetic-owned-blob-key',
                canvasReview: { canvasId: 'synthetic-canvas', mark: { id: 'synthetic-mark', number: 1, pageId: 'synthetic-page',
                    bounds: { x: 1, y: 2, w: 3, h: 4 }, ids: ['synthetic-shape'] }, assets: [] } }],
        };
        const accepted = vi.fn(async () => {
            mocks.stagingSnapshot = { ...mocks.stagingSnapshot,
                messages: mocks.stagingSnapshot.messages.filter(item => item.id !== message.id) };
            return true;
        });
        const failed = vi.fn(async () => {});
        mocks.stagingSnapshot = { messages: [message], barriers: {} };
        mocks.copyDraftRecovery.mockImplementation((id: string) => id === message.id
            ? { id, message: structuredClone(message), accepted, failed } : undefined);
        return { message, accepted, failed };
    }

    it.each(['unmount-reopen', 'typing', 'account', 'credentials', 'account-runtime'] as const)(
        'does not copy, take or overwrite a manual recovery after confirmation ownership changes: %s', async change => {
        mocks.isDataReady = true; mocks.platformOS = 'web';
        const { message, accepted } = syntheticManualRecovery();
        const oldEditor = syntheticEditor(), workspace = syntheticWorkspace();
        let renderer = await mountRecoveryView(oldEditor, workspace);
        let confirm!: (value: boolean) => void;
        vi.mocked(Modal.confirm).mockImplementationOnce(() => new Promise<boolean>(resolve => { confirm = resolve; }));
        await act(async () => renderer.root.findByType(MessageStagingQueueView).props.onEdit(message));
        expect(Modal.confirm).toHaveBeenCalledOnce();
        let currentEditor = oldEditor;
        if (change === 'unmount-reopen') {
            act(() => renderer.unmount());
            currentEditor = syntheticEditor('synthetic newly opened input');
            renderer = await mountRecoveryView(currentEditor, workspace);
        } else if (change === 'typing') {
            oldEditor.text = 'synthetic text typed while confirming';
            act(() => renderer.root.findByType('MessageComposer').props.onChangeText(oldEditor.text));
        } else if (change === 'account') mocks.accountKey = 'synthetic-account-b';
        else if (change === 'credentials') mocks.credentials = { token: 'synthetic-replacement-credentials' };
        else mocks.accountCurrent = false;
        await act(async () => { confirm(true); });
        expect(mocks.copyDraftRecovery).not.toHaveBeenCalled();
        expect(mocks.takeStagedMessage).not.toHaveBeenCalled();
        expect(oldEditor.write).not.toHaveBeenCalled(); expect(currentEditor.write).not.toHaveBeenCalled();
        expect(mocks.restoreAnnotations).not.toHaveBeenCalled(); expect(workspace.setReference).not.toHaveBeenCalled();
        expect(mocks.addImages).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled();
        expect(mocks.stagingSnapshot.messages).toEqual([message]);
        if (change === 'unmount-reopen') expect(currentEditor.text).toBe('synthetic newly opened input');
        if (change === 'typing') expect(currentEditor.text).toBe('synthetic text typed while confirming');
        act(() => renderer.unmount());
    });

    it('copies raw manual context synchronously, hides its row and retains the backup until the next normal submission is durable', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web';
        const { message, accepted } = syntheticManualRecovery();
        const editor = syntheticEditor(), workspace = syntheticWorkspace();
        const renderer = await mountRecoveryView(editor, workspace);
        await act(async () => renderer.root.findByType(MessageStagingQueueView).props.onEdit(message));
        expect(mocks.copyDraftRecovery).toHaveBeenCalledExactlyOnceWith(message.id);
        expect(mocks.takeStagedMessage).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled();
        expect(editor.text).toBe(message.draftText);
        expect(editor.write).toHaveBeenCalledExactlyOnceWith(message.draftText, { start: message.draftText.length, end: message.draftText.length });
        expect(mocks.restoreAnnotations).toHaveBeenCalledExactlyOnceWith('session-1', message.annotations);
        expect(workspace.reference).toEqual(message.fileReference);
        expect(mocks.addImages).toHaveBeenCalledExactlyOnceWith(message.attachments);
        expect(renderer.root.findByType(MessageStagingQueueView).props.messages).toEqual([]);
        expect(mocks.stagingSnapshot.messages).toEqual([message]);

        let stored!: () => void;
        mocks.stageSessionMessage.mockImplementationOnce(() => new Promise<void>(resolve => { stored = resolve; }));
        await act(async () => renderer.root.findByType('MessageComposer').props.onSend());
        expect(mocks.stageSessionMessage).toHaveBeenCalledOnce();
        const [sessionId, prompt, attachments, delivery, context] = mocks.stageSessionMessage.mock.calls[0];
        expect(sessionId).toBe('session-1'); expect(prompt).toContain(message.draftText);
        expect(prompt).toContain('[Workspace file context]'); expect(attachments).toEqual(message.attachments); expect(delivery).toBe('queue');
        expect(context).toMatchObject({ draftText: message.draftText, annotations: message.annotations, fileReference: message.fileReference });
        expect(accepted).not.toHaveBeenCalled(); expect(mocks.stagingSnapshot.messages).toEqual([message]);
        expect(editor.text).toBe(message.draftText);
        await act(async () => { stored(); });
        expect(accepted).toHaveBeenCalledOnce();
        expect(mocks.stagingSnapshot.messages).toEqual([]);
        expect(editor.text).toBe('');
        expect(mocks.takeStagedMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('does not retire a copied manual backup when the next normal staging attempt fails', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web';
        const { message, accepted } = syntheticManualRecovery();
        const editor = syntheticEditor(), workspace = syntheticWorkspace();
        const renderer = await mountRecoveryView(editor, workspace);
        await act(async () => renderer.root.findByType(MessageStagingQueueView).props.onEdit(message));
        mocks.stageSessionMessage.mockRejectedValueOnce(new StagedAttachmentSaveError('synthetic durable storage failure'));
        await act(async () => renderer.root.findByType('MessageComposer').props.onSend());
        expect(accepted).not.toHaveBeenCalled(); expect(mocks.takeStagedMessage).not.toHaveBeenCalled();
        expect(mocks.stagingSnapshot.messages).toEqual([message]);
        expect(editor.text).toBe(message.draftText); expect(workspace.reference).toEqual(message.fileReference);
        expect(mocks.commitAnnotations).not.toHaveBeenCalled(); expect(mocks.removeImage).not.toHaveBeenCalled();
        expect(Modal.alert).toHaveBeenCalledWith('common.error', 'messageQueue.attachmentsSaveFailed');
        act(() => renderer.unmount());
    });

    it.each(['unmount-reopen', 'account', 'credentials'] as const)(
        'keeps newer input, annotations and file reference when an old onQueued callback loses ownership: %s', async change => {
        mocks.isDataReady = true; mocks.platformOS = 'web';
        const editor = syntheticEditor('synthetic submitted input'), workspace = syntheticWorkspace();
        workspace.reference = { path: '/synthetic/old.md', hash: 'synthetic-old' };
        mocks.annotations = [{ id: 'synthetic-old-annotation', revision: 1 }];
        mocks.selectedImages = [{ id: 'synthetic-old-image', uri: 'file:///synthetic/old.png' }];
        let renderer = await mountRecoveryView(editor, workspace);
        const submitted = mocks.agentComposerArgs.readSubmission();
        const newerReference = { path: '/synthetic/new.md', hash: 'synthetic-new' };
        workspace.reference = newerReference;
        const newerAnnotations = [{ id: 'synthetic-new-annotation', revision: 2 }];
        mocks.annotations = newerAnnotations;
        mocks.selectedImages = [{ id: 'synthetic-new-image', uri: 'file:///synthetic/new.png' }];
        let currentEditor = editor;
        if (change === 'unmount-reopen') {
            act(() => renderer.unmount());
            currentEditor = syntheticEditor('synthetic newly opened draft');
            renderer = await mountRecoveryView(currentEditor, workspace);
        } else {
            currentEditor.text = 'synthetic newer typed draft';
            if (change === 'account') mocks.accountKey = 'synthetic-account-b';
            else mocks.credentials = { token: 'synthetic-replacement-credentials' };
        }
        act(() => submitted.onQueued());
        expect(currentEditor.text).toBe(change === 'unmount-reopen' ? 'synthetic newly opened draft' : 'synthetic newer typed draft');
        expect(currentEditor.write).not.toHaveBeenCalled(); expect(editor.write).not.toHaveBeenCalled();
        expect(mocks.clearDraft).not.toHaveBeenCalled(); expect(mocks.commitAnnotations).not.toHaveBeenCalled();
        expect(mocks.annotations).toBe(newerAnnotations); expect(workspace.reference).toBe(newerReference);
        expect(workspace.setReference).not.toHaveBeenCalled(); expect(mocks.removeImage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('routes ordinary send and explicit new session to different staged Agent actions', async () => {
        mocks.isDataReady = true;
        mocks.platformOS = 'web';
        const inChat = vi.fn();
        const newSession = vi.fn();
        mocks.agentComposer = { pendingAgent: 'claude', sending: false, disabled: false,
            submitInChat: inChat, submitNewSession: newSession, modeSelector: {} };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        const composer = renderer.root.findByType('MessageComposer');
        expect(composer.props.newSessionAgent).toBe('claude');
        expect(composer.props.sendLabel).toBe('agentInput.switchInConversation');
        act(() => composer.props.onSend());
        expect(inChat).toHaveBeenCalledOnce();
        expect(newSession).not.toHaveBeenCalled();
        act(() => composer.props.onNewSession());
        expect(newSession).toHaveBeenCalledOnce();
        expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('cleans the submitted in-chat snapshot only when its accepted callback runs', async () => {
        mocks.isDataReady = true;
        mocks.platformOS = 'web';
        mocks.selectedImages = [{ id: 'submitted-image', uri: 'blob:image' }];
        mocks.agentComposer = { pendingAgent: 'claude', sending: false, disabled: false,
            submitInChat: vi.fn(), submitNewSession: vi.fn(), modeSelector: {} };
        let draft = 'Continue the task';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />, {
                createNodeMock: (element: any) => element.type === 'MessageComposer' ? {
                    getText: () => draft,
                    setTextAndSelection: (value: string) => { draft = value; },
                } : null,
            });
        });
        const submitted = mocks.agentComposerArgs.readSubmission();
        expect(submitted.prompt).toBe('Continue the task');
        expect(draft).toBe('Continue the task');
        expect(mocks.removeImage).not.toHaveBeenCalled();
        act(() => submitted.onQueued());
        expect(draft).toBe('');
        expect(mocks.removeImage).toHaveBeenCalledExactlyOnceWith('submitted-image');
        act(() => renderer.unmount());
    });

    it.each(['web', 'android', 'ios'])('keeps discussion web-only without a separate composer row (%s)', async platform => {
        mocks.platformOS = platform;
        mocks.session.metadata.flavor = 'codex';
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        const composer = renderer.root.findByType('MessageComposer');
        expect(composer.props.belowComposer).toBeUndefined();
        if (platform === 'web') {
            expect(composer.props.discussionMode).toMatchObject({ active: false, disabled: false });
        } else {
            expect(composer.props.discussionMode).toBeUndefined();
        }
        act(() => renderer.unmount());
    });

    it.each(['connecting', 'disconnected', 'error', 'connected'])(
        'matches the visible queue gate to the realtime transport: %s', async socketStatus => {
        mocks.isDataReady = true;
        mocks.socketStatus = socketStatus;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        expect(renderer.root.findByType(MessageStagingQueueView).props.session.connected).toBe(socketStatus === 'connected');
        act(() => renderer.unmount());
    });

    it('keeps composer submissions queued after Send now and across later native turns', async () => {
        mocks.isDataReady = true;
        mocks.statusState = 'running';
        mocks.session.metadata.capabilities = { codexSteer: true };
        let draft = '';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />, {
                createNodeMock: (element: any) => element.type === 'MessageComposer' ? {
                    getText: () => draft,
                    setTextAndSelection: (value: string) => { draft = value; },
                } : null,
            });
        });
        for (const [index, turnId] of ['first-turn', 'first-turn', 'second-turn'].entries()) {
            mocks.session.agentState = { turnStatus: { status: 'running', turnId, updatedAt: index + 1 } };
            await act(async () => renderer.update(<SessionView id="session-1" />));
            const composer = renderer.root.findByType('MessageComposer');
            expect(composer.props.sendLabel).toBe('messageQueue.enqueueSend');
            draft = `queued-${index}`;
            await act(async () => composer.props.onSend());
            expect(mocks.stageSessionMessage).toHaveBeenLastCalledWith('session-1', `queued-${index}`, undefined, 'queue');
            expect(draft).toBe('');
            if (index === 0) {
                (mocks.stagingSnapshot.messages as any[]).push({ id: 'queued-0', sessionId: 'session-1', text: 'queued-0', modeMeta: {}, status: 'queued' });
                act(() => renderer.root.findByType(MessageStagingQueueView).props.onSteer('queued-0'));
                expect(mocks.steerStagedMessage).toHaveBeenCalledExactlyOnceWith('queued-0');
                mocks.stagingSnapshot.messages.length = 0;
            }
        }
        expect(mocks.stageSessionMessage).toHaveBeenCalledTimes(3);
        act(() => renderer.unmount());
    });

    it('retains composer text and attachments and explains a durable attachment save failure', async () => {
        mocks.isDataReady = true;
        mocks.platformOS = 'web';
        mocks.selectedImages = [{ id: 'image', uri: 'blob:original', name: 'image.png', mimeType: 'image/png', width: 1, height: 1, size: 1 }];
        mocks.stageSessionMessage.mockRejectedValueOnce(new StagedAttachmentSaveError('Storage unavailable'));
        let draft = 'Keep this text and image';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />, {
                createNodeMock: (element: any) => element.type === 'MessageComposer' ? {
                    getText: () => draft,
                    setTextAndSelection: (value: string) => { draft = value; },
                } : null,
            });
        });
        await act(async () => renderer.root.findByType('MessageComposer').props.onSend());
        expect(draft).toBe('Keep this text and image');
        expect(mocks.removeImage).not.toHaveBeenCalled();
        expect(Modal.alert).toHaveBeenCalledWith('common.error', 'messageQueue.attachmentsSaveFailed');
        act(() => renderer.unmount());
    });

    it('continues a failed task on its connected worker without restarting it', async () => {
        mocks.isDataReady = true;
        mocks.statusState = 'failed';
        mocks.session.agentState = { turnStatus: { status: 'failed', updatedAt: 1, turnId: 'turn-1' } };
        const Focus = mocks.focusContext.Provider;
        const tree = (focused: boolean) => <Focus value={focused}><SessionView id="session-1" /></Focus>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(tree(true)); });

        const continueButton = renderer.root.findByProps({ testID: 'failed-session-continue-button' });
        expect(renderer.root.findAllByProps({ testID: 'session-resume-button' })).toHaveLength(0);
        await act(async () => { continueButton.props.onPress(); continueButton.props.onPress(); });

        expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
        expect(mocks.sendMessage).toHaveBeenCalledWith('session-1', 'session.failedContinuePrompt', { source: 'chat' });
        expect(mocks.resumeSession).not.toHaveBeenCalled();
        const queuedButton = renderer.root.findByProps({ testID: 'failed-session-continue-button' });
        expect(queuedButton.props.disabled).toBe(true);
        await act(async () => { queuedButton.props.onPress(); });
        expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
        act(() => renderer.unmount());
        mocks.sessionMessages = [{
            kind: 'user-text', id: 'follow-up', localId: 'follow-up', createdAt: 2,
            text: 'Please continue this task',
        }];
        await act(async () => { renderer = TestRenderer.create(tree(true)); });
        expect(renderer.root.findByProps({ testID: 'failed-session-continue-button' }).props.disabled).toBe(true);

        mocks.session.agentState = { turnStatus: { status: 'failed', updatedAt: 3, turnId: 'turn-2' } };
        await act(async () => { renderer.update(tree(false)); });
        const newFailureButton = renderer.root.findByProps({ testID: 'failed-session-continue-button' });
        expect(newFailureButton.props.disabled).toBe(false);
        await act(async () => { newFailureButton.props.onPress(); });
        expect(mocks.sendMessage).toHaveBeenCalledTimes(2);
        act(() => renderer.unmount());
    });

    it('offers Resume only when the failed session is disconnected', async () => {
        mocks.isDataReady = true;
        mocks.statusState = 'failed';
        mocks.statusConnected = false;
        mocks.canResume = true;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });

        expect(renderer.root.findAllByProps({ testID: 'failed-session-continue-button' })).toHaveLength(0);
        const resumeButton = renderer.root.findByProps({ testID: 'session-resume-button' });
        await act(async () => { resumeButton.props.onPress(); });

        expect(mocks.resumeSession).toHaveBeenCalledTimes(1);
        expect(mocks.sendMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('does not offer another continuation when a newer user message already exists', async () => {
        mocks.isDataReady = true;
        mocks.statusState = 'failed';
        mocks.session.agentState = { turnStatus: { status: 'failed', updatedAt: 1, turnId: 'turn-1' } };
        mocks.sessionMessages = [{
            kind: 'user-text', id: 'follow-up', localId: 'follow-up', createdAt: 2,
            text: 'Please continue this task',
        }];
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });

        const continueButton = renderer.root.findByProps({ testID: 'failed-session-continue-button' });
        expect(continueButton.props.disabled).toBe(true);
        await act(async () => { continueButton.props.onPress(); });
        expect(mocks.sendMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('blocks continuation while a previous message remains in the local outbox', async () => {
        mocks.isDataReady = true;
        mocks.statusState = 'failed';
        mocks.session.agentState = { turnStatus: { status: 'failed', updatedAt: 1, turnId: 'turn-1' } };
        mocks.hasPendingOutboxMessagesForSession.mockReturnValue(true);
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });

        expect(renderer.root.findByProps({ testID: 'failed-session-continue-button' }).props.disabled).toBe(true);
        expect(mocks.hasPendingOutboxMessagesForSession).toHaveBeenCalledWith('session-1');
        act(() => renderer.unmount());
    });

    it('opens the latest history without submitting, then permits continuation after verification', async () => {
        mocks.isDataReady = true;
        mocks.statusState = 'failed';
        mocks.session.agentState = { turnStatus: { status: 'failed', updatedAt: 1, turnId: 'turn-1' } };
        mocks.sessionMessages = [{ kind: 'user-text', id: 'original', localId: 'original', createdAt: 0, text: 'original task' }];
        mocks.isAtLatest = false;
        mocks.hasMoreNewer = true;
        mocks.verifiedOwnerEpoch = null;
        const Focus = mocks.focusContext.Provider;
        const tree = (focused: boolean) => <Focus value={focused}><SessionView id="session-1" /></Focus>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(tree(true)); });

        const continueButton = renderer.root.findByProps({ testID: 'failed-session-continue-button' });
        expect(continueButton.props.disabled).toBe(false);
        expect(continueButton.findByType('Text').children).toContain('session.failedContinueViewLatest');
        await act(async () => { continueButton.props.onPress(); });
        expect(mocks.sendMessage).not.toHaveBeenCalled();
        expect(renderer.root.findByType('ChatList').props.followLatestRequest).toBe(1);
        mocks.isAtLatest = true;
        mocks.hasMoreNewer = false;
        await act(async () => { renderer.update(tree(false)); });
        expect(renderer.root.findByProps({ testID: 'failed-session-continue-button' }).props.disabled).toBe(true);
        mocks.verifiedOwnerEpoch = 1;
        await act(async () => { renderer.update(tree(true)); });
        const readyButton = renderer.root.findByProps({ testID: 'failed-session-continue-button' });
        expect(readyButton.props.disabled).toBe(false);
        await act(async () => { readyButton.props.onPress(); });
        expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
        act(() => renderer.unmount());
    });

    it('waits for a verified latest page before offering continuation', async () => {
        mocks.isDataReady = true;
        mocks.statusState = 'failed';
        mocks.session.agentState = { turnStatus: { status: 'failed', updatedAt: 1, turnId: 'turn-1' } };
        mocks.historyLoaded = false;
        mocks.verifiedOwnerEpoch = null;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });

        const continueButton = renderer.root.findByProps({ testID: 'failed-session-continue-button' });
        expect(continueButton.props.disabled).toBe(true);
        expect(continueButton.findByType('Text').children).toContain('common.loading');
        await act(async () => { continueButton.props.onPress(); });
        expect(mocks.sendMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('offers an actionable verification retry without sending another task after a network error', async () => {
        mocks.isDataReady = true;
        mocks.statusState = 'failed';
        mocks.session.agentState = { turnStatus: { status: 'failed', updatedAt: 1, turnId: 'turn-1' } };
        mocks.verifiedOwnerEpoch = null;
        mocks.newerError = 'Latest history failed: 503';
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        const button = renderer.root.findByProps({ testID: 'failed-session-continue-button' });
        expect(button.props.disabled).toBe(false);
        await act(async () => { button.props.onPress(); button.props.onPress(); });
        expect(mocks.retryLatestMessageVerification).toHaveBeenCalledTimes(1);
        expect(mocks.retryLatestMessageVerification).toHaveBeenCalledWith('session-1');
        expect(mocks.sendMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('ignores canonical Agent matching in the phone header and panel', () => {
        mocks.spaceAgent = makeAgent();
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(mocks.useSpaceAgentForSession).not.toHaveBeenCalled();
        expect(renderer.root.findAllByProps({
            accessibilityLabel: 'Use quick action: agentSpace.companion.actionSleepTitle',
        })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ accessibilityLabel: 'Exit space' })).toHaveLength(0);
        expect(renderer.root.findAllByType('SessionCapabilityHub')).toHaveLength(1);
        expect(renderer.root.findByType('RightSwipePanelHost').props.panelAccessibilityLabel)
            .toBe('rightPanelCapabilityHub.title');

        act(() => renderer.unmount());
    });

    it('keeps the composer abort pending until the session RPC settles', async () => {
        mocks.isDataReady = true;
        const pendingAbort = new Promise<void>(() => {});
        mocks.sessionAbort.mockReturnValueOnce(pendingAbort);
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        const composer = renderer.root.findByType('MessageComposer');
        expect(composer.props.onAbort()).toBe(pendingAbort);
        expect(mocks.sessionAbort).toHaveBeenCalledWith('session-1');

        act(() => renderer.unmount());
    });

    it('keeps the ordinary session header when a legacy Agent matches', () => {
        mocks.isDataReady = true;
        mocks.spaceAgent = makeAgent();
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findAllByProps({ accessibilityLabel: 'Exit space' })).toHaveLength(0);
        expect(renderer.root.findAllByType('SessionCapabilityHub')).toHaveLength(1);
        expect(renderer.root.findAllByType('SessionHeaderChip')).toHaveLength(1);

        act(() => renderer.unmount());
    });

    it('keeps the ordinary phone capability hub and omits Agent exit chrome', () => {
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findAllByType('SessionCapabilityHub')).toHaveLength(1);
        expect(renderer.root.findAllByProps({ accessibilityLabel: 'Exit space' })).toHaveLength(0);
        expect(renderer.root.findByType('RightSwipePanelHost').props.panelAccessibilityLabel)
            .toBe('rightPanelCapabilityHub.title');

        act(() => renderer.unmount());
    });

    it('keeps the phone header focused on the current session and right-panel access', () => {
        mocks.isDataReady = true;
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findAllByType('SessionHeaderChip')).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'session-header-title' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-header-run-status' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-header-more-button' })).toHaveLength(0);
        const panelToggle = renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' });
        expect(panelToggle.props['aria-expanded']).toBe(false);
        expect(renderer.root.findByType('RightSwipePanelHost').props.gestureEnabled).toBe(false);

        act(() => panelToggle.props.onPress());
        expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(true);
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props['aria-expanded']).toBe(true);

        expect(renderer.root.findAllByProps({ testID: 'session-header-new-session-button' })).toHaveLength(0);
        expect(mocks.routerNavigate).not.toHaveBeenCalledWith('/new');

        act(() => renderer.unmount());
    });

    it('opens the public-session share dialog from the phone session chip', () => {
        mocks.isDataReady = true;
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        act(() => renderer.root.findByType('SessionHeaderChip').props.onPress());
        const sessionInfo = renderer.root.findByType('SessionInfoDropdown');
        expect(sessionInfo.props.onShareSession).toEqual(expect.any(Function));

        act(() => sessionInfo.props.onShareSession());
        expect(mocks.modalShow).toHaveBeenCalledWith({
            accessibilityLabel: 'sessionShare.shareSession',
            component: 'PublicSessionShareDialog',
            props: {
                sessionId: 'session-1',
                title: 'Health session',
            },
        });
        expect(renderer.root.findAllByType('SessionInfoDropdown')).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it.each([
        { isDataReady: false, sessionAvailable: true, windowWidth: 390, label: 'phone loading' },
        { isDataReady: true, sessionAvailable: false, windowWidth: 390, label: 'deleted phone session' },
        { isDataReady: false, sessionAvailable: true, windowWidth: 1100, label: 'wide loading' },
        { isDataReady: true, sessionAvailable: false, windowWidth: 1100, label: 'deleted wide session' },
    ])('disables every right drawer entry while $label is unavailable', ({ isDataReady, sessionAvailable, windowWidth }) => {
        mocks.isDataReady = isDataReady;
        mocks.sessionAvailable = sessionAvailable;
        mocks.windowWidth = windowWidth;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        const host = renderer.root.findByType('RightSwipePanelHost');
        expect(host.props.enabled).toBe(false);
        expect(host.props.open).toBe(false);
        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-toggle-button' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel' })).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('uses the T14 header toggle to control a compact drawer at 1024px', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1024;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel' })).toHaveLength(0);
        const host = renderer.root.findByType('RightSwipePanelHost');
        expect(host.props.open).toBe(false);
        expect(renderer.root.findByType('ChatHeaderView').props.compactRightSlot).toBe(true);
        expect(renderer.root.findAllByType('SessionHeaderChip')).toHaveLength(0);
        expect(mocks.styleUseVariants).toHaveBeenCalledWith({ headerTitleDensity: 'compact' });
        const toggle = renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' });
        expect(toggle.props['aria-expanded']).toBe(false);

        act(() => toggle.props.onPress());
        expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(true);
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props['aria-expanded']).toBe(true);
        expect(renderer.root.findAllByType('SessionHeaderChip')).toHaveLength(0);

        expect(mocks.globalRightSidebarShortcut).toEqual(expect.any(Function));
        act(() => mocks.globalRightSidebarShortcut?.());
        expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(false);
        expect(renderer.root.findByType('RightSwipePanelHost').props.showEdgeHandle).toBe(false);

        act(() => renderer.unmount());
    });

    it('blocks a closed compact drawer behind a visible dialog but still lets an open drawer close', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1024;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
        const visibleDialog = {
            getBoundingClientRect: () => ({ width: 320, height: 240 }),
        };
        let dialogs: unknown[] = [visibleDialog];
        Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: { querySelectorAll: () => dialogs },
        });
        let renderer: any;

        try {
            act(() => {
                renderer = TestRenderer.create(<SessionView id="session-1" />);
            });

            act(() => mocks.globalRightSidebarShortcut?.());
            expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(false);

            dialogs = [];
            act(() => mocks.globalRightSidebarShortcut?.());
            expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(true);

            dialogs = [visibleDialog];
            act(() => mocks.globalRightSidebarShortcut?.());
            expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(false);
        } finally {
            if (renderer) act(() => renderer.unmount());
            if (originalDocument) {
                Object.defineProperty(globalThis, 'document', originalDocument);
            } else {
                Reflect.deleteProperty(globalThis, 'document');
            }
        }
    });

    it('restores the compact drawer entry after crossing both persistent breakpoints', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1099;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        mocks.desktopRightPanelCollapsed = true;
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props['aria-expanded']).toBe(false);

        act(() => {
            mocks.windowWidth = 1100;
            renderer.update(<SessionView id="session-1" key="persistent-1100" />);
        });
        expect(renderer.root.findAllByType('RightSwipePanelHost')).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel' })).toHaveLength(1);
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props['aria-expanded']).toBe(false);

        act(() => {
            mocks.windowWidth = 1099;
            renderer.update(<SessionView id="session-1" key="drawer-1099" />);
        });
        expect(renderer.root.findAllByType('RightSwipePanelHost')).toHaveLength(1);
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props['aria-expanded']).toBe(false);

        act(() => renderer.unmount());
    });

    it('keeps the photo-backed reading canvas in a 960px DreamSkin session', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 960;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.desktopSkinId = 'dreamskin';
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        expect(renderer.root.findByType('RightSwipePanelHost').props.transparentBackground).toBe(true);
        expect(renderer.root.findByProps({ testID: 'desktop-workspace-main' })).toBeDefined();
        expect(renderer.root.findByType('DesktopSkinCanvas').props).toMatchObject({ reading: true, photo: false });
        act(() => renderer.unmount());
    });

    it('keeps the same reading interactions with the Warm Night skin', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 960;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.desktopSkinId = 'warmNight';
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        expect(renderer.root.findByType('RightSwipePanelHost').props.transparentBackground).toBe(true);
        expect(renderer.root.findByType('DesktopSkinCanvas').props).toMatchObject({ reading: true, photo: false, skin: 'warmNight' });
        act(() => renderer.unmount());
    });

    it('keeps sharing in the dropdown and resizes the reading frame directly without header shortcuts', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1600;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.desktopSkinId = 'dreamskin';
        mocks.desktopRightPanelCollapsed = true;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        act(() => renderer.root.findByProps({ testID: 'desktop-workspace-main' }).props.onLayout({ nativeEvent: { layout: { width: 1360 } } }));
        for (const testID of ['dreamskin-session-share', 'dreamskin-session-pin', 'dreamskin-reading-width-button']) {
            expect(renderer.root.findAllByProps({ testID })).toHaveLength(0);
        }
        const handles = renderer.root.findByType('ReadingWidthHandles');
        expect(handles.props).toMatchObject({ available: 1360, value: 960 });
        act(() => handles.props.onPreview(1330));
        expect(renderer.root.findByType('DesktopSkinCanvas').props.readingWidth).toBe(1330);
        expect(mocks.setDesktopReadingWidth).not.toHaveBeenCalled();
        act(() => {
            handles.props.onPreview(null);
            handles.props.onCommit(1330);
        });
        expect(mocks.setDesktopReadingWidth).toHaveBeenCalledExactlyOnceWith(1330);
        act(() => renderer.root.findByProps({ testID: 'session-header-more-button' }).props.onPress());
        act(() => renderer.root.findByType('SessionInfoDropdown').props.onShareSession());
        expect(mocks.modalShow).toHaveBeenCalledWith(expect.objectContaining({ component: 'PublicSessionShareDialog' }));
        act(() => renderer.unmount());
    });

    it('falls back to a visible drawer toggle when a wide native tablet cannot host a persistent panel', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'android';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel' })).toHaveLength(0);
        expect(renderer.root.findAllByType('RightSwipePanelHost')).toHaveLength(1);
        expect(renderer.root.findByType('RightSwipePanelHost').props.mode).toBe('drawer-toggle');
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' })).toBeTruthy();

        act(() => renderer.unmount());
    });

    it('preserves the desktop file sidebar instead of mounting the swipe panel', () => {
        mocks.isDataReady = true;
        mocks.fileDiffsSidebarEnabled = true;
        mocks.runningOnMac = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findAllByType('SessionCapabilityHub')).toHaveLength(1);
        expect(renderer.root.findAllByType('FilesSidebar')).toHaveLength(0);
        expect(renderer.root.findAllByType('RightSwipePanelHost')).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-content-transition' }).props).toMatchObject({
            direction: 'back',
            transitionKey: 'capabilities',
        });
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-capabilities-tab' }).props.dataSet).toMatchObject({
            happyMotion: 'desktop-tab',
            happyMotionState: 'selected',
        });

        const filesTab = renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' });
        expect(filesTab.props.accessibilityRole).toBe('tab');
        expect(filesTab.props.dataSet).toMatchObject({
            happyMotion: 'desktop-tab',
            happyMotionState: 'idle',
        });

        act(() => filesTab.props.onPress());
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-content-transition' }).props).toMatchObject({
            direction: 'forward',
            transitionKey: 'files',
        });
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-capabilities-tab' }).props.dataSet.happyMotionState).toBe('idle');
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.dataSet.happyMotionState).toBe('selected');
        expect(renderer.root.findAllByType('FilesSidebar')).toHaveLength(1);
        expect(renderer.root.findAllByType('SessionCapabilityHub')).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('animates file overlay history without remounting chat or accepting stale header cleanup', async () => {
        mocks.isDataReady = true;
        mocks.fileDiffsSidebarEnabled = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        const chatContent = renderer.root.findByType('MessageComposer');
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props).toMatchObject({
            direction: 'forward',
            immediate: true,
            transitionKey: 'chat',
        });

        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.onPress());
        let filesSidebar = renderer.root.findByType('FilesSidebar');
        act(() => filesSidebar.props.onFilePress({
            status: 'modified',
            fullPath: 'src/changed-motion.ts',
        }));
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props).toMatchObject({
            direction: 'forward',
            immediate: false,
            transitionKey: 'diff:src/changed-motion.ts',
        });
        expect(renderer.root.findAllByProps({ testID: 'workspace-diff-panel' })).toHaveLength(1);
        expect(renderer.root.findByType('MessageComposer')).toBe(chatContent);

        const publishedAfterDiff = mocks.overlayPublish.mock.calls.at(-1)?.[0];
        act(() => publishedAfterDiff.back());
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props).toMatchObject({
            direction: 'back',
            immediate: false,
            transitionKey: 'chat',
        });
        expect(renderer.root.findAllByProps({ testID: 'workspace-diff-panel' })).toHaveLength(0);
        expect(renderer.root.findByType('MessageComposer')).toBe(chatContent);

        const publishedAfterBack = mocks.overlayPublish.mock.calls.at(-1)?.[0];
        act(() => publishedAfterBack.forward());
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props).toMatchObject({
            direction: 'forward',
            immediate: false,
            transitionKey: 'diff:src/changed-motion.ts',
        });

        filesSidebar = renderer.root.findByType('FilesSidebar');
        const oldDiffPublisher = renderer.root.findByType('AllFilesDiffView').props.onHeaderRightSlotChange;
        act(() => filesSidebar.props.onAllFilesFilePress('src/second-motion.ts'));
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props).toMatchObject({
            direction: 'forward',
            immediate: false,
            transitionKey: 'file:src/second-motion.ts',
        });
        expect(renderer.root.findAllByProps({ testID: 'workspace-file-panel' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'workspace-diff-panel' })).toHaveLength(0);

        const filePublisher = renderer.root.findByType('FileViewPanel').props.onHeaderRightSlotChange;
        act(() => filePublisher('file-header-slot'));
        act(() => oldDiffPublisher('stale-diff-slot'));
        let header = renderer.root.findByType('ChatHeaderView');
        expect(header.findAll((node: any) => node.children.includes('file-header-slot'))).not.toHaveLength(0);
        expect(header.findAll((node: any) => node.children.includes('stale-diff-slot'))).toHaveLength(0);
        act(() => oldDiffPublisher(null));
        header = renderer.root.findByType('ChatHeaderView');
        expect(header.findAll((node: any) => node.children.includes('file-header-slot'))).not.toHaveLength(0);
        expect(renderer.root.findByType('MessageComposer')).toBe(chatContent);

        act(() => renderer.unmount());
    });

    it('restores the file panel and overlay history when returning from a modal route', async () => {
        mocks.isDataReady = true;
        mocks.fileDiffsSidebarEnabled = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        const Focus = mocks.focusContext.Provider;
        const tree = (focused: boolean) => <Focus value={focused}><SessionView id="session-1" /></Focus>;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(tree(true)); });
        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.onPress());
        const filesSidebar = renderer.root.findByType('FilesSidebar');
        act(() => filesSidebar.props.onFilePress({ status: 'modified', fullPath: 'src/before-modal.ts' }));
        act(() => filesSidebar.props.onAllFilesFilePress('src/current-file.ts'));
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props.transitionKey).toBe('file:src/current-file.ts');

        mocks.rightPanelRoute = false;
        await act(async () => { renderer.update(tree(false)); });
        mocks.rightPanelRoute = true;
        await act(async () => { renderer.update(tree(true)); });

        expect(renderer.root.findByType('FilesSidebar')).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props.transitionKey).toBe('file:src/current-file.ts');
        act(() => mocks.overlayPublish.mock.calls.at(-1)?.[0].back());
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props.transitionKey).toBe('diff:src/before-modal.ts');
        act(() => renderer.unmount());
    });

    it('immediately clears file overlays when the capability becomes unavailable', () => {
        mocks.isDataReady = true;
        mocks.fileDiffsSidebarEnabled = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.onPress());
        const filesSidebar = renderer.root.findByType('FilesSidebar');
        act(() => filesSidebar.props.onFilePress({
            status: 'modified',
            fullPath: 'src/changed-motion.ts',
        }));
        expect(renderer.root.findAllByProps({ testID: 'workspace-diff-panel' })).toHaveLength(1);

        mocks.fileDiffsSidebarEnabled = false;
        act(() => filesSidebar.props.onModeChange('allFiles'));

        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props).toMatchObject({
            direction: 'back',
            immediate: true,
            transitionKey: 'chat',
        });
        expect(renderer.root.findAllByProps({ testID: 'workspace-diff-panel' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'workspace-file-panel' })).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('changes overlay publisher ownership only after a suspended overlay commits', async () => {
        mocks.isDataReady = true;
        mocks.fileDiffsSidebarEnabled = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />, {
                unstable_isConcurrent: true,
            } as any);
        });

        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.onPress());
        const filesSidebar = renderer.root.findByType('FilesSidebar');
        act(() => filesSidebar.props.onFilePress({
            status: 'modified',
            fullPath: 'src/changed-motion.ts',
        }));
        const diffPublisher = renderer.root.findByType('AllFilesDiffView').props.onHeaderRightSlotChange;
        act(() => diffPublisher('committed-diff-slot'));

        let releaseFilePanel!: () => void;
        mocks.fileViewPanelSuspender = new Promise<void>((resolve) => {
            releaseFilePanel = resolve;
        });
        mocks.suspendFileViewPanel = true;
        act(() => {
            React.startTransition(() => {
                filesSidebar.props.onAllFilesFilePress('src/suspended-motion.ts');
            });
        });

        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props.transitionKey)
            .toBe('diff:src/changed-motion.ts');
        act(() => diffPublisher('still-current-diff-slot'));
        let header = renderer.root.findByType('ChatHeaderView');
        expect(header.findAll((node: any) => node.children.includes('still-current-diff-slot'))).not.toHaveLength(0);

        mocks.suspendFileViewPanel = false;
        await act(async () => {
            releaseFilePanel();
            await mocks.fileViewPanelSuspender;
        });
        expect(renderer.root.findByProps({ testID: 'workspace-overlay-transition' }).props.transitionKey)
            .toBe('file:src/suspended-motion.ts');

        const filePublisher = renderer.root.findByType('FileViewPanel').props.onHeaderRightSlotChange;
        act(() => filePublisher('committed-file-slot'));
        act(() => diffPublisher('stale-after-file-commit'));
        header = renderer.root.findByType('ChatHeaderView');
        expect(header.findAll((node: any) => node.children.includes('committed-file-slot'))).not.toHaveLength(0);
        expect(header.findAll((node: any) => node.children.includes('stale-after-file-commit'))).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it.each([
        ['dreamskin', false, 'rgba(21,26,33,0.51)'],
        ['dreamskin', true, '#151A21'],
        ['default', false, '#111111'],
    ] as const)('shares one reading surface with the right pane for %s (reduced transparency: %s)', (skin, reduced, color) => {
        mocks.isDataReady = true; mocks.fileDiffsSidebarEnabled = true;
        mocks.windowWidth = 2048; mocks.isTablet = true; mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        mocks.desktopSkinId = skin; mocks.reducedTransparency = reduced;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        const flatten = (style: any) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
        const pane = renderer.root.findByProps({ testID: 'desktop-right-panel' });
        expect(flatten(pane.props.style).backgroundColor).toBe(color);
        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.onPress());
        expect(renderer.root.findByType('FilesSidebar').props.transparentBackground).toBe(skin !== 'default');
        act(() => renderer.unmount());
    });

    it.each([
        ['dreamskin', false, 'rgba(21,26,33,0.51)'],
        ['dreamskin', true, '#151A21'],
        ['default', false, '#111111'],
    ] as const)('keeps the %s pane surface behind both inspectors (reduced: %s)', async (skin, reduced, color) => {
        mocks.isDataReady = true; mocks.fileDiffsSidebarEnabled = true;
        mocks.windowWidth = 2048; mocks.isTablet = true; mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        mocks.desktopSkinId = skin; mocks.reducedTransparency = reduced;
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        const flatten = (style: any) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
        for (const kind of [undefined, 'delegated-task'] as const) {
            act(() => mocks.openSubagent?.({ kind, id: 'agent-one', title: 'Long review task', status: 'completed' }));
            const frame = renderer.root.findByProps({ testID: 'desktop-right-panel' });
            expect(flatten(frame.props.style).backgroundColor).toBe(color);
            expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-capabilities-tab' })).toHaveLength(0);
            const inspector = renderer.root.findByType(kind ? 'DelegationInspectorPanel' : 'SubagentInspectorPanel');
            expect(inspector.props.surfaceColor).toBe('transparent');
            act(() => inspector.props.onBack());
            expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-capabilities-tab' })).toHaveLength(1);
        }
        act(() => renderer.unmount());
    });

    it('keeps the session header clear of navigation controls when the desktop file panel is open', () => {
        mocks.isDataReady = true;
        mocks.fileDiffsSidebarEnabled = true;
        mocks.runningOnMac = true;
        mocks.windowWidth = 1470;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findByType('ChatHeaderView').props.headerContentLeftInset).toBe(0);

        act(() => renderer.unmount());
    });

    it('does not reserve inline navigation space below the global desktop bar', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 2560;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        const value = { enabled: true, root: '/work', snapshot: { open: true, active: '/work/a.md', tabs: ['/work/a.md'], documents: {} }, maximized: false, chatWidth: 900 } as any;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={value}><SessionView id="session-1" /></FileWorkspaceContext.Provider>); });
        const main = () => renderer.root.findByProps({ testID: 'desktop-workspace-main' });
        const header = () => renderer.root.findByType('ChatHeaderView').props;
        act(() => main().props.onLayout({ nativeEvent: { layout: { width: 800 } } }));
        expect(header().headerContentLeftInset).toBe(0);
        expect(header().headerContentTopInset).toBe(0);
        act(() => main().props.onLayout({ nativeEvent: { layout: { width: 1000 } } }));
        expect(header().headerContentLeftInset).toBe(0);
        act(() => main().props.onLayout({ nativeEvent: { layout: { width: 600 } } }));
        expect(header().headerContentLeftInset).toBe(0);
        expect(header().headerContentTopInset).toBe(40); // The narrow file header still uses its own second row.
        act(() => renderer.unmount());
    });

    it('shows the capability hub by default on a wide desktop session', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel' })).toHaveLength(1);
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel' }).props.style).toContainEqual(
            expect.objectContaining({ borderLeftWidth: 0 }),
        );
        expect(renderer.root.findAllByType('SessionCapabilityHub')).toHaveLength(1);
        expect(renderer.root.findAllByType('RightSwipePanelHost')).toHaveLength(0);
        expect(renderer.root.findByType('ChatHeaderView').props.compactRightSlot).toBe(false);

        act(() => renderer.unmount());
    });

    it('opens the subagent inspector in the compact drawer and returns to capabilities', async () => {
        mocks.isDataReady = true;
        mocks.sessionMessages = [{
            kind: 'agent-text',
            id: 'message-one',
            localId: null,
            createdAt: 1,
            text: 'Visible message',
        }];
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(false);

        expect(mocks.openSubagent).toEqual(expect.any(Function));
        act(() => mocks.openSubagent?.({
            id: 'agent-one',
            title: 'Implementation agent',
            status: 'running',
        }));

        expect(renderer.root.findByType('RightSwipePanelHost').props).toMatchObject({
            fullWidth: true,
            open: true,
        });
        const inspectorPanel = renderer.root.findByType('SubagentInspectorPanel');
        expect(inspectorPanel.props.selection.id).toBe('agent-one');
        expect(renderer.root.findAllByType('SessionCapabilityHub')).toHaveLength(0);

        act(() => inspectorPanel.props.onBack());
        expect(renderer.root.findByType('RightSwipePanelHost').props).toMatchObject({
            fullWidth: false,
            open: true,
        });
        expect(renderer.root.findAllByType('SubagentInspectorPanel')).toHaveLength(0);
        expect(renderer.root.findAllByType('SessionCapabilityHub')).toHaveLength(1);

        act(() => renderer.unmount());
    });

    it('opens delegated task details in the compact drawer and prefills without sending', async () => {
        mocks.isDataReady = true;
        mocks.session.metadata.capabilities = { delegation: 1 };
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        const input = { getText: () => 'Keep my draft', setTextAndSelection: vi.fn(), focus: vi.fn() };
        renderer.root.findByType('MessageComposer').props.ref.current = input;
        act(() => mocks.openSubagent?.({ kind: 'delegated-task', id: 'task-a', title: 'Write README', status: 'running' }));
        expect(renderer.root.findByType('RightSwipePanelHost').props).toMatchObject({ fullWidth: true, open: true });
        expect(renderer.root.findAllByType('SubagentInspectorPanel')).toHaveLength(0);
        const external = renderer.root.findByType('DelegationInspectorPanel');
        expect(external.props.selection.id).toBe('task-a');
        act(() => external.props.onCompose('Append to task-a'));
        expect(input.setTextAndSelection).toHaveBeenCalledWith('Keep my draft\n\nAppend to task-a', expect.any(Object));
        expect(input.focus).toHaveBeenCalledOnce();
        expect(mocks.sendMessage).not.toHaveBeenCalled();
        expect(renderer.root.findAllByType('DelegationInspectorPanel')).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it.each([false, true])('opens role details in the existing compact host and preserves the conversation (embedded=%s)', async embedded => {
        mocks.isDataReady = true;
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" embedded={embedded} />); });
        const originalChat = renderer.root.findByType('ChatList');
        mocks.routerPush.mockClear(); mocks.openSession.mockClear(); mocks.stageSessionMessage.mockClear();
        const selection = { kind: 'role-detail' as const, id: 'role:writer', title: 'Writer', status: 'completed' as const, machineId: 'm1', roleId: 'writer' };
        act(() => mocks.openSubagent?.(selection));
        expect(renderer.root.findByType('RightSwipePanelHost').props).toMatchObject({ fullWidth: true, open: true });
        expect(renderer.root.findByType('RoleDetailPanel').props.selection).toEqual(selection);
        expect(renderer.root.findByType('ChatList')).toBe(originalChat);
        expect(mocks.routerPush).not.toHaveBeenCalled(); expect(mocks.openSession).not.toHaveBeenCalled(); expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        act(() => renderer.root.findByType('RoleDetailPanel').props.onClose());
        expect(renderer.root.findAllByType('RoleDetailPanel')).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it.each([{ collapsed: false }, { collapsed: true }])('temporarily opens a role inspector without changing collapsed preference ($collapsed)', async ({ collapsed }) => {
        mocks.isDataReady = true; mocks.windowWidth = 1400; mocks.isTablet = true; mocks.platformOS = 'web';
        mocks.desktopRightPanelCollapsed = collapsed;
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        mocks.setDesktopRightPanelCollapsed.mockClear(); mocks.toggleLayoutRightSidebar.mockClear();
        act(() => mocks.openSubagent?.({ kind: 'role-detail', id: 'role:writer', title: 'Writer', status: 'completed' }));
        expect(renderer.root.findByType('RoleDetailPanel')).toBeDefined();
        const motion = renderer.root.findByProps({ testID: 'desktop-right-panel-motion' });
        expect([motion.props.style].flat(Infinity).filter(Boolean).some((style: any) => style.display === 'none')).toBe(false);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled(); expect(mocks.setDesktopSessionRightPanelExpanded).not.toHaveBeenCalled(); expect(mocks.toggleLayoutRightSidebar).not.toHaveBeenCalled();
        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props.onPress());
        expect([renderer.root.findByProps({ testID: 'desktop-right-panel-motion' }).props.style].flat(Infinity).filter(Boolean).some((style: any) => style.display === 'none')).toBe(collapsed);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled(); expect(mocks.setDesktopSessionRightPanelExpanded).not.toHaveBeenCalled(); expect(mocks.toggleLayoutRightSidebar).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('keeps role management reachable in embedded task conversations', async () => {
        mocks.isDataReady = true;
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" embedded projectTaskContext />); });
        act(() => mocks.openSubagent?.({ kind: 'agent-roles', id: 'agent-roles', title: 'Assistants', status: 'completed' }));
        expect(renderer.root.findByType('RightSwipePanelHost').props).toMatchObject({ fullWidth: true, open: true });
        const external = renderer.root.findByType('DelegationInspectorPanel');
        expect(external.props.selection.kind).toBe('agent-roles');
        act(() => external.props.onBack());
        expect(renderer.root.findAllByType('DelegationInspectorPanel')).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it('temporarily replaces the desktop Files panel and restores it on inspector back', async () => {
        mocks.isDataReady = true;
        mocks.fileDiffsSidebarEnabled = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        mocks.sessionMessages = [{
            kind: 'agent-text',
            id: 'message-one',
            localId: null,
            createdAt: 1,
            text: 'Visible message',
        }];
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.onPress());
        expect(renderer.root.findAllByType('FilesSidebar')).toHaveLength(1);

        expect(mocks.openSubagent).toEqual(expect.any(Function));
        act(() => mocks.openSubagent?.({
            id: 'agent-one',
            title: 'Implementation agent',
            status: 'completed',
        }));

        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();
        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-files-tab' })).toHaveLength(0);
        expect(renderer.root.findAllByType('FilesSidebar')).toHaveLength(0);
        const inspectorPanel = renderer.root.findByType('SubagentInspectorPanel');

        act(() => inspectorPanel.props.onBack());
        expect(renderer.root.findAllByType('SubagentInspectorPanel')).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel' })).toHaveLength(1);
        expect(renderer.root.findAllByType('FilesSidebar')).toHaveLength(1);

        act(() => renderer.unmount());
    });

    it.each([
        { embedded: false, platform: 'web', width: 1600, landscape: false },
        { embedded: true, platform: 'web', width: 1600, landscape: false },
        { embedded: true, platform: 'web', width: 390, landscape: false },
        { embedded: true, platform: 'android', width: 844, landscape: true },
    ])('wires the exact session and synchronous draft flush into its workspace link ($embedded/$platform/$width)', async ({ embedded, platform, width, landscape }) => {
        mocks.isDataReady = true; mocks.platformOS = platform; mocks.windowWidth = width;
        mocks.isTablet = width >= 1100; mocks.isLandscape = landscape;
        const liveText = 'Draft typed immediately before switching';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" embedded={embedded} />, {
                createNodeMock: (element: any) => element.type === 'MessageComposer' ? { getText: () => liveText } : null,
            });
        });
        const link = renderer.root.findByType('SessionWorkspaceLink');
        expect(link.props.id).toBe('session-1');
        expect(link.props.embedded).toBe(embedded);
        expect(link.props.metadata).toBe(mocks.session.metadata);
        expect(link.props.floating).toBe(landscape);
        act(() => link.props.beforeNavigate());
        expect(mocks.flushDraft).toHaveBeenLastCalledWith(liveText);
        expect(mocks.sendMessage).not.toHaveBeenCalled();
        await act(async () => renderer.unmount());
    });

    it.each([
        { platform: 'web', width: 1600, tablet: true },
        { platform: 'web', width: 900, tablet: true },
        { platform: 'android', width: 390, tablet: false },
    ])('keeps the parent return action in the header without a banner on $platform/$width', async ({ platform, width, tablet }) => {
        mocks.isDataReady = true;
        mocks.platformOS = platform;
        mocks.windowWidth = width;
        mocks.isTablet = tablet;
        (mocks.session.metadata as any).goalBoard = { featurePath: '/goal/feature', taskId: 'G01', parentSessionId: 'parent-1' };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        expect(renderer.root.findAllByProps({ testID: 'goal-board-parent-banner' })).toHaveLength(0);
        const header = renderer.root.findByType('ChatHeaderView');
        const action = header.findAllByType('Pressable').find((node: any) => node.props.testID === 'goal-board-return-parent');
        expect(action.props.accessibilityLabel).toBe('goalBoard.returnToParent');
        const rest = Object.assign({}, ...action.props.style({ pressed: false }).filter(Boolean));
        expect(rest.backgroundColor).toBe('transparent');
        expect(rest.borderColor).toBe('transparent');
        const pressed = Object.assign({}, ...action.props.style({ pressed: true }).filter(Boolean));
        expect(pressed.backgroundColor).toBe('#333333');
        act(() => action.props.onFocus());
        const focused = Object.assign({}, ...action.props.style({ pressed: false }).filter(Boolean));
        expect(focused.borderColor).toBe('#9cc8ef');
        act(() => action.props.onBlur());
        expect(action.findAllByType('Text').some((node: any) => node.props.children === 'goalBoard.returnToParent')).toBe(tablet && width >= 1180);
        act(() => action.props.onPress());
        expect(mocks.navigateToTaskSession).toHaveBeenCalledExactlyOnceWith('parent-1');
        await act(async () => renderer.unmount());
    });

    it.each(['android', 'ios'])('keeps a small return action when the native phone header is hidden in landscape on %s', async (platform) => {
        mocks.isDataReady = true;
        mocks.platformOS = platform;
        mocks.isLandscape = true;
        mocks.windowWidth = 844;
        (mocks.session.metadata as any).goalBoard = { featurePath: '/goal/feature', parentSessionId: 'parent-1' };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        expect(renderer.root.findAllByType('ChatHeaderView')).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'goal-board-parent-banner' })).toHaveLength(0);
        const action = renderer.root.findAllByType('Pressable').find((node: any) => node.props.testID === 'goal-board-return-parent');
        expect(action).toBeTruthy();
        const rest = Object.assign({}, ...action.props.style({ pressed: false }).filter(Boolean));
        expect(rest.backgroundColor).toBe('#171717');
        act(() => action.props.onPress());
        expect(mocks.navigateToTaskSession).toHaveBeenCalledExactlyOnceWith('parent-1');
        await act(async () => renderer.unmount());
    });

    it('does not add a parent return action to a normal or main Goal conversation', async () => {
        mocks.isDataReady = true;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        expect(renderer.root.findAllByProps({ testID: 'goal-board-return-parent' })).toHaveLength(0);
        (mocks.session.metadata as any).goalBoard = { featurePath: '/goal/feature' };
        await act(async () => renderer.update(<SessionView id="session-1" />));
        expect(renderer.root.findAllByProps({ testID: 'goal-board-return-parent' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'goal-board-trigger' })).toHaveLength(0);
        await act(async () => renderer.unmount());
    });

    it.each([
        { platform: 'web', width: 1600, tablet: true, embedded: false, landscape: false },
        { platform: 'web', width: 900, tablet: false, embedded: false, landscape: false },
        { platform: 'android', width: 390, tablet: false, embedded: false, landscape: false },
        { platform: 'ios', width: 844, tablet: false, embedded: false, landscape: true },
        { platform: 'web', width: 1600, tablet: true, embedded: true, landscape: false },
    ])('retires the legacy task chip/panel and its reads while keeping workspace navigation ($platform/$width/$embedded)', async ({ platform, width, tablet, embedded, landscape }) => {
        mocks.isDataReady = true; mocks.platformOS = platform; mocks.windowWidth = width;
        mocks.isTablet = tablet; mocks.isLandscape = landscape;
        (mocks.session.metadata as any).goalBoard = { featurePath: '/goal/feature', taskId: 'G01', parentSessionId: 'parent-1' };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" embedded={embedded} />); });
        expect(renderer.root.findAllByProps({ testID: 'goal-board-trigger' })).toHaveLength(0);
        expect(renderer.root.findAllByType('GoalBoardPanel')).toHaveLength(0);
        expect(mocks.legacyGoalBoard).not.toHaveBeenCalled();
        expect(renderer.root.findByType('SessionWorkspaceLink').props).toMatchObject({ id: 'session-1', embedded });
        expect(renderer.root.findAllByType('Pressable').filter((node: any) => node.props.testID === 'goal-board-return-parent')).toHaveLength(embedded && !landscape ? 0 : 1);
        await act(async () => renderer.unmount());
    });

    it('does not restore the retired chip in file overlays and keeps parent/workspace links', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web'; mocks.windowWidth = 1400;
        mocks.isTablet = true; mocks.fileDiffsSidebarEnabled = true;
        mocks.session.metadata.flavor = 'openclaw';
        (mocks.session.metadata as any).goalBoard = { featurePath: '/goal/feature', parentSessionId: 'parent-1' };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.onPress());
        act(() => renderer.root.findByType('FilesSidebar').props.onAllFilesFilePress('src/result.md'));
        expect(renderer.root.findByType('FileViewPanel')).toBeDefined();
        expect(renderer.root.findAllByProps({ testID: 'goal-board-trigger' })).toHaveLength(0);
        expect(renderer.root.findByType('SessionWorkspaceLink').props.id).toBe('session-1');
        expect(renderer.root.findByProps({ testID: 'goal-board-return-parent' })).toBeDefined();
        expect(mocks.legacyGoalBoard).not.toHaveBeenCalled();
        await act(async () => renderer.unmount());
    });

    it('opens the capability drawer after the task drawer is retired', async () => {
        mocks.isDataReady = true;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        await act(async () => renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props.onPress());
        expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(true);
        expect(renderer.root.findByType('RightSwipePanelHost').props.panelAccessibilityLabel).toBe('rightPanelCapabilityHub.title');
        expect(renderer.root.findAllByType('GoalBoardPanel')).toHaveLength(0);
        await act(async () => renderer.unmount());
    });

    it('closes an active subagent over the capability drawer', async () => {
        mocks.isDataReady = true;
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        await act(async () => renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props.onPress());
        act(() => mocks.openSubagent?.({ id: 'agent-one', title: 'Agent', status: 'running' }));
        expect(renderer.root.findByType('SubagentInspectorPanel')).toBeDefined();
        await act(async () => renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props.onPress());
        expect(renderer.root.findAllByType('SubagentInspectorPanel')).toHaveLength(0);
        expect(renderer.root.findByType('RightSwipePanelHost').props.open).toBe(false);
        await act(async () => renderer.unmount());
    });

    it('restores the file tree through the shared layout action when collapsed', () => {
        mocks.isDataReady = true; mocks.windowWidth = 1400; mocks.isTablet = true; mocks.platformOS = 'web'; mocks.desktopRightPanelCollapsed = true;
        let renderer: any;
        const value = { enabled: true, root: '/work', snapshot: { open: true, active: '/work/a.md', tabs: ['/work/a.md'], documents: {} }, maximized: true, chatWidth: 430 } as any;
        act(() => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={value}><SessionView id="session-1" /></FileWorkspaceContext.Provider>); });
        const workspace = renderer.root.findByType('FileWorkspace');
        expect(workspace.props.fileTreeExpanded).toBe(false);
        act(() => workspace.props.onToggleFileTree());
        expect(mocks.toggleLayoutRightSidebar).toHaveBeenCalledTimes(1);
        expect(renderer.root.findByType('FilesSidebar').props.mode).toBe('allFiles');
        act(() => renderer.unmount());
    });

    it('restores all files instead of the previous changes list or subagent inspector', () => {
        mocks.isDataReady = true; mocks.windowWidth = 1400; mocks.isTablet = true; mocks.platformOS = 'web';
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        let renderer: any;
        const value = { enabled: true, root: '/work', snapshot: { open: true, active: '/work/a.md', tabs: ['/work/a.md'], documents: {} }, maximized: false, chatWidth: 430 } as any;
        act(() => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={value}><SessionView id="session-1" /></FileWorkspaceContext.Provider>); });
        act(() => renderer.root.findByType('FilesSidebar').props.onModeChange('changes'));
        act(() => mocks.openSubagent?.({ id: 'agent-one', title: 'Implementation agent', status: 'running' }));
        expect(renderer.root.findAllByType('SubagentInspectorPanel')).toHaveLength(1);
        act(() => renderer.root.findByType('FileWorkspace').props.onToggleFileTree());
        expect(renderer.root.findAllByType('SubagentInspectorPanel')).toHaveLength(0);
        expect(renderer.root.findByType('FilesSidebar').props.mode).toBe('allFiles');
        act(() => renderer.unmount());
    });

    it('consumes a desktop file handoff once and opens repeated requests for the same path', () => {
        mocks.isDataReady = true; mocks.windowWidth = 1400; mocks.isTablet = true; mocks.platformOS = 'web';
        const openReference = vi.fn();
        const value = { sessionId: 'session-1', enabled: true, root: '/work', snapshot: { open: true, active: '/work/a.md', tabs: ['/work/a.md'], documents: {} }, maximized: false, chatWidth: 430, openRequestId: 0, openReference } as any;
        let renderer: any;
        const node = (requestId: string) => <FileWorkspaceContext.Provider value={value}><SessionView id="session-1" fileOpenRequest={{ path: '/work/PRIVACY.md', requestId }} /></FileWorkspaceContext.Provider>;
        act(() => { renderer = TestRenderer.create(node('first')); });
        expect(openReference).toHaveBeenCalledWith('/work/PRIVACY.md');
        act(() => renderer.update(node('first'))); expect(openReference).toHaveBeenCalledTimes(1);
        act(() => renderer.update(node('second'))); expect(openReference).toHaveBeenCalledTimes(2);
        act(() => renderer.unmount());
    });

    it('reveals the file tree for an explicit file open when the right sidebar was collapsed', () => {
        mocks.isDataReady = true; mocks.windowWidth = 1400; mocks.isTablet = true; mocks.platformOS = 'web'; mocks.desktopRightPanelCollapsed = true;
        const value = { sessionId: 'session-1', enabled: true, root: '/work', snapshot: { open: true, active: '/work/a.md', tabs: ['/work/a.md'], documents: {} }, maximized: false, chatWidth: 430, openRequestId: 1 } as any;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={value}><SessionView id="session-1" /></FileWorkspaceContext.Provider>); });
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenCalledWith(['session-1']);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();
        expect(renderer.root.findByType('FilesSidebar').props.mode).toBe('allFiles');
        act(() => renderer.unmount());
    });

    it('opens a desktop handoff outside the project root without leaving the conversation', () => {
        mocks.isDataReady = true; mocks.windowWidth = 1400; mocks.isTablet = true; mocks.platformOS = 'web';
        const openReference = vi.fn();
        const value = { sessionId: 'session-1', enabled: true, root: '/work', snapshot: { open: true, active: '/work/a.md', tabs: ['/work/a.md'], documents: {} }, maximized: false, chatWidth: 430, openRequestId: 0, openReference } as any;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={value}><SessionView id="session-1" fileOpenRequest={{ path: '/outside/a.md', requestId: 'outside' }} /></FileWorkspaceContext.Provider>); });
        expect(openReference).toHaveBeenCalledWith('/outside/a.md'); expect(mocks.routerPush).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('does not replay an old file-tree reveal after returning to the conversation', () => {
        mocks.isDataReady = true; mocks.windowWidth = 1400; mocks.isTablet = true; mocks.platformOS = 'web';
        let value = { sessionId: 'session-1', enabled: true, root: '/work', snapshot: { open: true, active: '/work/a.md', tabs: ['/work/a.md'], documents: {} }, maximized: false, chatWidth: 430, openRequestId: 1 } as any;
        const node = (focused: boolean) => <mocks.focusContext.Provider value={focused}><FileWorkspaceContext.Provider value={value}><SessionView id="session-1" /></FileWorkspaceContext.Provider></mocks.focusContext.Provider>;
        let renderer: any; act(() => { renderer = TestRenderer.create(node(true)); });
        mocks.setDesktopSessionRightPanelExpanded.mockClear(); mocks.desktopRightPanelCollapsed = true;
        act(() => renderer.update(node(false))); act(() => renderer.update(node(true)));
        expect(mocks.setDesktopSessionRightPanelExpanded).not.toHaveBeenCalled();
        value = { ...value, openRequestId: 2 }; act(() => renderer.update(node(true)));
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenCalledWith(['session-1']);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('collapses and restores the desktop capability panel independently', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        const panelCollapse = renderer.root.findByProps({ testID: 'desktop-right-panel-collapse-button' });
        act(() => panelCollapse.props.onPress());
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenCalledWith([]);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();
        const toggle = renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' });
        expect(toggle.props['aria-expanded']).toBe(true);
        expect(renderer.root.findByProps({ testID: 'desktop-right-panel-motion' }).props.dataSet).toMatchObject({
            happyMotion: 'desktop-panel',
            happyMotionSide: 'right',
            happyMotionState: 'open',
        });
        act(() => toggle.props.onPress());
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenCalledWith([]);

        act(() => {
            renderer.unmount();
            mocks.desktopRightPanelCollapsed = true;
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        const collapsedToggle = renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' });
        expect(collapsedToggle.props['aria-expanded']).toBe(false);
        const collapsedPanelMotion = renderer.root.findByProps({ testID: 'desktop-right-panel-motion' });
        expect(collapsedPanelMotion.parent?.props.inert).toBe(true);
        expect(collapsedPanelMotion.props.dataSet).toMatchObject({
            happyMotion: 'desktop-panel',
            happyMotionSide: 'right',
            happyMotionState: 'closed',
        });
        act(() => collapsedToggle.props.onPress());
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenLastCalledWith(['session-1']);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();

        act(() => renderer.unmount());
    });

    it('keeps the unified right-panel toggle available while a file overlay is open', () => {
        mocks.isDataReady = true;
        mocks.fileDiffsSidebarEnabled = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'openclaw';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-files-tab' }).props.onPress());
        const filesSidebar = renderer.root.findByType('FilesSidebar');
        act(() => filesSidebar.props.onFilePress({
            status: 'modified',
            fullPath: '/tmp/example.ts',
        }));
        act(() => renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' }).props.onPress());

        act(() => {
            mocks.desktopRightPanelCollapsed = true;
            filesSidebar.props.onModeChange('allFiles');
        });

        const toggle = renderer.root.findByProps({ testID: 'desktop-right-panel-toggle-button' });
        expect(toggle.props.accessibilityLabel).toBe('desktopWorkspace.showPanel');
        act(() => toggle.props.onPress());
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenLastCalledWith(['session-1']);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();

        act(() => renderer.unmount());
    });

    it('restores the existing bottom pane when reopening from the vertical split shortcut', async () => {
        const { useSideChatWorkspaceStore } = await import('@/components/sideChat/useSideChatWorkspaceStore');
        useSideChatWorkspaceStore.setState({ workspaces: {} });
        mocks.isDataReady = true;
        mocks.windowWidth = 1600;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'codex';
        mocks.desktopRightPanelCollapsed = true;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        const workspace = () => useSideChatWorkspaceStore.getState().workspaces['session-1'];
        const openBottom = () => renderer.root.findByType('MainHeaderSplitControls').props.onSplitVertical();
        act(openBottom);
        const original = workspace().tabs[0].id;
        act(() => useSideChatWorkspaceStore.getState().updateDraft('session-1', original, { draftText: 'keep me' }));
        act(openBottom);
        expect(workspace().layout).toMatchObject({ type: 'split', direction: 'vertical' });
        expect(workspace().tabs).toMatchObject([{ id: original, draftText: 'keep me' }]);
        act(() => renderer.unmount());
    });

    it('fuses 1-click Sidebar entry into Main Session header and mounts unified Orca Split Stage with fuseMainHeader on portable PC Web sessions (Scheme A)', async () => {
        const { useSideChatWorkspaceStore } = await import('@/components/sideChat/useSideChatWorkspaceStore');
        useSideChatWorkspaceStore.setState({ workspaces: {} });

        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'codex';
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        mocks.desktopRightPanelCollapsed = true;
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        // 1. Collapsed single-pane suppresses detached global right-panel toggle and renders fused MainHeaderSplitControls inline
        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-toggle-button' })).toHaveLength(0);
        const collapsedControls = renderer.root.findByType('MainHeaderSplitControls');
        expect(collapsedControls.props.splitOpen).toBe(false);
        expect(renderer.root.findAllByType('MainPaneDragHandle')).toHaveLength(0);

        // 2. Clicking 1-click Sidebar populates a ready-to-type Side Chat draft and expands right panel in 1 step
        act(() => collapsedControls.props.onOpenSidebar());
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenLastCalledWith(['session-1']);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();
        const ws = useSideChatWorkspaceStore.getState().workspaces['session-1'];
        expect(ws?.tabs).toHaveLength(1);
        expect(ws?.tabs[0].kind).toBe('sidechat-draft');

        // 3. Expanded Orca Split Stage passes fuseMainHeader=true, renders MainPaneDragHandle + rounded 20px Main card when fusedHeader=true
        act(() => {
            renderer.unmount();
            mocks.desktopRightPanelCollapsed = false;
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        const stage = renderer.root.findByType('SideChatSplitStage');
        expect(stage.props.visible).toBe(true);
        expect(stage.props.fuseMainHeader).toBe(true);

        act(() => {
            stage.props.onMainPaneRectChange({
                visible: true,
                paneId: 'pane-main',
                x: 0,
                y: 0,
                width: 700,
                height: 800,
                fusedHeader: true,
                canSplitMore: true,
                isMaximized: false,
                isCollapseHost: false,
            });
        });

        expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-toggle-button' })).toHaveLength(0);
        expect(renderer.root.findAllByType('MainPaneDragHandle')).toHaveLength(1);
        expect(renderer.root.findByType('MainHeaderSplitControls').props).toMatchObject({
            splitOpen: true,
            fusedHeader: true,
            canSplitMore: true,
        });
        const mainStyle = [renderer.root.findByProps({ testID: 'desktop-workspace-main' }).props.style].flat(Infinity).filter(Boolean);
        expect(mainStyle).toContainEqual(expect.objectContaining({ borderRadius: 20, top: 0, height: 800 }));
        expect(renderer.root.findByType('SideChatSplitStage').props.composerBottomInset).toBe(0);
        expect(renderer.root.findByType('MessageComposer').props).toMatchObject({
            horizontalPadding: 12,
            compact: false,
            maxInputHeight: undefined,
            maxContextHeight: undefined,
        });

        // 3b. Wide split Main pane (> 800px) fills its pane width just like Side Chat, and short panes share maxInputHeight/maxContextHeight
        act(() => {
            renderer.root.findByType('SideChatSplitStage').props.onMainPaneRectChange({
                visible: true,
                paneId: 'pane-main',
                x: 0,
                y: 0,
                width: 920,
                height: 400,
                fusedHeader: true,
                canSplitMore: true,
                isMaximized: false,
                isCollapseHost: false,
            });
        });
        expect(renderer.root.findByType('MessageComposer').props).toMatchObject({
            horizontalPadding: 12,
            compact: false,
            maxInputHeight: 112,
            maxContextHeight: 72,
        });
        const centeredInputContainer = renderer.root
            .findByType(MessageStagingQueueView)
            .parent;
        expect(centeredInputContainer?.props.style).toEqual(expect.objectContaining({ maxWidth: 920 }));
        expect(centeredInputContainer?.parent?.props.style).toEqual(expect.objectContaining({ paddingHorizontal: 12 }));

        // Restore tall Main pane dimensions before subagent assertions
        act(() => {
            renderer.root.findByType('SideChatSplitStage').props.onMainPaneRectChange({
                visible: true,
                paneId: 'pane-main',
                x: 0,
                y: 0,
                width: 700,
                height: 800,
                fusedHeader: true,
                canSplitMore: true,
                isMaximized: false,
                isCollapseHost: false,
            });
        });

        // 4. Opening native subagents & delegated tasks routes into Orca Split Stage (keeping it mounted and auto-splitting 2nd pane)
        const { listLeaves } = await import('@/components/sideChat/splitPaneTree');
        act(() => mocks.openSubagent?.({ kind: 'native', id: 'agent-one', title: 'Reviewer', status: 'completed' }));
        expect(renderer.root.findByType('SideChatSplitStage').props.visible).toBe(true);
        expect(useSideChatWorkspaceStore.getState().workspaces['session-1'].tabs.some(t => t.id === 'sc-subagent-agent-one')).toBe(true);

        act(() => mocks.openSubagent?.({ kind: 'delegated-task', id: 'task-two', parentSessionId: 'session-1', title: 'Codex Audit', status: 'running' }));
        const wsAfterSecond = useSideChatWorkspaceStore.getState().workspaces['session-1'];
        expect(wsAfterSecond.tabs.some(t => t.id === 'sc-delegated-task-two')).toBe(true);
        expect(listLeaves(wsAfterSecond.layout).length).toBeGreaterThanOrEqual(3);

        // 5. Role configuration drawer (agent-roles) still suspends Orca Split Stage cleanly,
        // and clicking a subagent while agent-roles is open routes straight back into Orca Split Stage (P1-1).
        act(() => mocks.openSubagent?.({ kind: 'agent-roles', id: 'agent-roles', title: 'Assistants', status: 'completed' }));
        expect(renderer.root.findByType('DelegationInspectorPanel')).toBeDefined();
        expect(renderer.root.findAllByType('SideChatSplitStage')).toHaveLength(0);
        act(() => mocks.openSubagent?.({ kind: 'delegated-task', id: 'task-three', parentSessionId: 'session-1', title: 'Quick Review', status: 'running' }));
        expect(renderer.root.findAllByType('DelegationInspectorPanel')).toHaveLength(0);
        expect(renderer.root.findByType('SideChatSplitStage').props.visible).toBe(true);
        expect(useSideChatWorkspaceStore.getState().workspaces['session-1'].tabs.some(t => t.id === 'sc-delegated-task-three')).toBe(true);

        // Role drawer back action still restores Orca Split Stage cleanly
        act(() => mocks.openSubagent?.({ kind: 'agent-roles', id: 'agent-roles', title: 'Assistants', status: 'completed' }));
        expect(renderer.root.findByType('DelegationInspectorPanel')).toBeDefined();
        act(() => renderer.root.findByType('DelegationInspectorPanel').props.onBack());
        expect(renderer.root.findAllByType('DelegationInspectorPanel')).toHaveLength(0);
        expect(renderer.root.findByType('SideChatSplitStage').props.visible).toBe(true);

        act(() => renderer.unmount());
    });

    it('surfaces linked side-chat count & active status in header, consumes sidebar direct-open intent to focus exact child tab, and renders return-to-parent only on standalone side chats', async () => {
        const { useSideChatWorkspaceStore } = await import('@/components/sideChat/useSideChatWorkspaceStore');
        const { useSideChatNavigationIntentStore } = await import('@/components/sideChat/sideChatNavigationIntent');
        useSideChatWorkspaceStore.setState({ workspaces: {} });
        useSideChatNavigationIntentStore.getState().resetForTest();

        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'codex';
        mocks.desktopRightPanelCollapsed = true;
        mocks.extraSessions = {
            'side-1': {
                id: 'side-1',
                seq: 1,
                createdAt: 1000,
                updatedAt: 1000,
                active: true,
                activeAt: 1000,
                presence: 'online',
                thinking: false,
                metadata: {
                    path: '/repo',
                    host: 'mac',
                    flavor: 'codex',
                    summary: { text: 'HotRepo 讨论', updatedAt: 1000 },
                    sideChat: { version: 1, parentSessionId: 'session-1' },
                },
                metadataVersion: 1,
            },
            'side-2': {
                id: 'side-2',
                seq: 2,
                createdAt: 2000,
                updatedAt: 2000,
                active: true,
                activeAt: 2000,
                presence: 'online',
                thinking: true,
                metadata: {
                    path: '/repo',
                    host: 'mac',
                    flavor: 'codex',
                    summary: { text: 'Blender 测试', updatedAt: 2000 },
                    sideChat: { version: 1, parentSessionId: 'session-1' },
                },
                metadataVersion: 1,
            },
        };

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        // 1. MainHeaderSplitControls receives linked count=2 and hasActiveSideChat=true (side-2 is thinking)
        expect(renderer.root.findByType('MainHeaderSplitControls').props).toMatchObject({
            linkedSideChatCount: 2,
            hasActiveSideChat: true,
        });

        // 2. Dispatching direct-open intent for side-2 expands right panel and activates sc-session-side-2 immediately
        await act(async () => {
            useSideChatNavigationIntentStore.getState().requestOpenSideChat('session-1', 'side-2');
        });
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toBeNull();
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenLastCalledWith(['session-1']);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();
        const ws = useSideChatWorkspaceStore.getState().workspaces['session-1'];
        expect(ws?.activeTabId).toBe('sc-session-side-2');

        act(() => renderer.unmount());

        // 3. Standalone promoted side chat renders return-to-parent header button; embedded side chat omits it
        mocks.session.metadata = {
            ...mocks.session.metadata,
            sideChat: { version: 1, parentSessionId: 'parent-origin', originTitle: '主对话标题', promotedAt: 1797000000000 },
        } as any;
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        const returnBtn = renderer.root.findByProps({ testID: 'sidechat-return-parent' });
        act(() => returnBtn.props.onPress());
        expect(mocks.navigateToTaskSession).toHaveBeenCalledWith('parent-origin');
        act(() => renderer.unmount());

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" embedded />);
        });
        expect(renderer.root.findAllByProps({ testID: 'sidechat-return-parent' })).toHaveLength(0);
        act(() => renderer.unmount());

        // 4. Arriving at an unrelated session clears a pre-existing stale intent, while a departing focused screen
        //    preserves a newly dispatched cross-parent intent until navigation commits; preparing targets are rejected.
        mocks.session.metadata = {
            ...mocks.session.metadata,
            flavor: 'codex',
            sideChat: undefined,
        } as any;
        mocks.extraSessions = {
            'side-preparing': {
                id: 'side-preparing',
                seq: 3,
                createdAt: 3000,
                updatedAt: 3000,
                active: true,
                activeAt: 3000,
                presence: 'online',
                thinking: false,
                metadata: {
                    path: '/repo',
                    host: 'mac',
                    flavor: 'codex',
                    sideChat: { version: 1, parentSessionId: 'session-1', preparing: true },
                },
                metadataVersion: 1,
            },
        };
        useSideChatWorkspaceStore.setState({ workspaces: {} });
        useSideChatNavigationIntentStore.getState().resetForTest();
        useSideChatNavigationIntentStore.getState().ensureAccount(mocks.accountKey);
        useSideChatNavigationIntentStore.getState().requestOpenSideChat('other-parent', 'side-x');
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toBeNull();

        // While session-1 remains mounted & focused, clicking a child of another parent must NOT be swallowed by session-1
        await act(async () => {
            useSideChatNavigationIntentStore.getState().requestOpenSideChat('other-parent', 'side-y');
        });
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toMatchObject({
            parentRootId: 'other-parent',
            targetSessionId: 'side-y',
        });

        await act(async () => {
            useSideChatNavigationIntentStore.getState().requestOpenSideChat('session-1', 'side-preparing');
        });
        const wsAfterPreparing = useSideChatWorkspaceStore.getState().workspaces['session-1'];
        expect(wsAfterPreparing?.tabs.some(tab => tab.kind === 'sidechat-session' && tab.sessionId === 'side-preparing')).toBe(false);

        // 5. Account switch clears pending open intent and active child highlight
        act(() => {
            useSideChatNavigationIntentStore.getState().setActiveSideChat('session-1', 'side-1');
            useSideChatNavigationIntentStore.getState().requestOpenSideChat('session-1', 'side-1');
            useSideChatNavigationIntentStore.getState().ensureAccount('synthetic-account-b');
        });
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toBeNull();
        expect(useSideChatNavigationIntentStore.getState().activeSideChatByParent).toEqual({});
        act(() => renderer.unmount());

        // 6. Cold hydration (!isDataReady) defers intent instead of falling back prematurely, then opens split pane once ready
        mocks.navigateToTaskSession.mockClear();
        mocks.isDataReady = false;
        mocks.session.metadata = {
            ...mocks.session.metadata,
            flavor: 'codex',
            sideChat: undefined,
        } as any;
        mocks.extraSessions = {
            'side-cold': {
                id: 'side-cold',
                seq: 4,
                createdAt: 4000,
                updatedAt: 4000,
                active: true,
                activeAt: 4000,
                presence: 'online',
                thinking: false,
                metadata: {
                    path: '/repo',
                    host: 'mac',
                    flavor: 'codex',
                    sideChat: { version: 1, parentSessionId: 'session-1' },
                },
                metadataVersion: 1,
            },
        };
        useSideChatWorkspaceStore.setState({ workspaces: {} });
        useSideChatNavigationIntentStore.getState().resetForTest();
        useSideChatNavigationIntentStore.getState().ensureAccount(mocks.accountKey);
        useSideChatNavigationIntentStore.getState().requestOpenSideChat('session-1', 'side-cold');
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toMatchObject({
            parentRootId: 'session-1',
            targetSessionId: 'side-cold',
        });
        expect(mocks.navigateToTaskSession).not.toHaveBeenCalled();

        mocks.isDataReady = true;
        await act(async () => {
            renderer.update(<SessionView id="session-1" fullWidth={false} />);
        });
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toBeNull();
        expect(useSideChatWorkspaceStore.getState().workspaces['session-1']?.activeTabId).toBe('sc-session-side-cold');
        act(() => renderer.unmount());

        // 7. Matched parent without split support (!canShowSideChatPanel) consumes intent and falls back to navigating to verified child
        mocks.navigateToTaskSession.mockClear();
        mocks.isDataReady = true;
        mocks.session.metadata = {
            ...mocks.session.metadata,
            flavor: 'openclaw',
            sideChat: undefined,
        } as any;
        mocks.extraSessions = {
            'side-fallback': {
                id: 'side-fallback',
                seq: 5,
                createdAt: 5000,
                updatedAt: 5000,
                active: true,
                activeAt: 5000,
                presence: 'online',
                thinking: false,
                metadata: {
                    path: '/repo',
                    host: 'mac',
                    flavor: 'codex',
                    sideChat: { version: 1, parentSessionId: 'session-1' },
                },
                metadataVersion: 1,
            },
        };
        useSideChatNavigationIntentStore.getState().resetForTest();
        useSideChatNavigationIntentStore.getState().ensureAccount(mocks.accountKey);
        useSideChatNavigationIntentStore.getState().requestOpenSideChat('session-1', 'side-fallback');
        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toBeNull();
        expect(mocks.navigateToTaskSession).toHaveBeenCalledWith('side-fallback');
        act(() => renderer.unmount());
    });

    it('isolates desktop right-panel expansion per session and defaults fresh sessions to collapsed', async () => {
        const { useSideChatWorkspaceStore } = await import('@/components/sideChat/useSideChatWorkspaceStore');
        useSideChatWorkspaceStore.setState({ workspaces: {} });

        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'codex';
        // Another session is remembered as expanded AND the global non-session flag is expanded:
        // a fresh session must still start collapsed in single-column mode.
        mocks.desktopRightPanelCollapsed = false;
        mocks.desktopSessionRightPanelExpanded = ['session-other'];
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        expect(renderer.root.findByType('MainHeaderSplitControls').props.splitOpen).toBe(false);
        expect(renderer.root.findByType('SideChatSplitStage').props.visible).toBe(false);
        expect(useSideChatWorkspaceStore.getState().workspaces['session-1']).toBeUndefined();
        // Normal non-continuation sessions resolve directly from pathname without extra root layout writes.
        expect(mocks.registerRightPanelSessionScope).not.toHaveBeenCalled();

        // Expanding session-1 remembers only session-1 alongside session-other without mutating global collapse.
        act(() => renderer.root.findByType('MainHeaderSplitControls').props.onOpenSidebar());
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenLastCalledWith(['session-other', 'session-1']);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();

        // Collapsing session-1 removes only session-1 and leaves session-other untouched.
        act(() => {
            renderer.unmount();
            mocks.desktopSessionRightPanelExpanded = ['session-other', 'session-1'];
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        expect(renderer.root.findByType('SideChatSplitStage').props.visible).toBe(true);
        act(() => renderer.root.findByType('SideChatSplitStage').props.onCollapseSplit());
        expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenLastCalledWith(['session-other']);
        expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('registers continuation root scope across focus blur and keys right-panel state on conversationRootId', async () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.extraSessions = {
            'root-1': {
                id: 'root-1',
                draft: '',
                metadata: {
                    machineId: 'machine-1',
                    path: '/repo',
                    host: 'mac',
                    flavor: 'codex',
                    conversationActiveSessionId: 'child-exec-2',
                },
            },
            'child-exec-2': {
                id: 'child-exec-2',
                draft: '',
                metadata: {
                    machineId: 'machine-1',
                    path: '/repo',
                    host: 'mac',
                    flavor: 'codex',
                    conversationRootSessionId: 'root-1',
                    continuationOfSessionId: 'root-1',
                },
            },
        };
        mocks.desktopSessionRightPanelExpanded = ['root-1'];

        const renderFocused = (focused: boolean) => (
            <mocks.focusContext.Provider value={focused}>
                <SessionView id="child-exec-2" />
            </mocks.focusContext.Provider>
        );
        let renderer: any;
        try {
            await act(async () => {
                renderer = TestRenderer.create(renderFocused(true));
            });
            expect(mocks.registerRightPanelSessionScope).toHaveBeenLastCalledWith({
                routeSessionId: 'child-exec-2',
                sessionId: 'child-exec-2',
                sessionRootId: 'root-1',
                focused: true,
            });
            expect(renderer.root.findByType('SideChatSplitStage').props.visible).toBe(true);

            // Modal blur keeps the scope registered with focused=false instead of dropping root-1.
            await act(async () => {
                renderer.update(renderFocused(false));
            });
            expect(mocks.registerRightPanelSessionScope).toHaveBeenLastCalledWith({
                routeSessionId: 'child-exec-2',
                sessionId: 'child-exec-2',
                sessionRootId: 'root-1',
                focused: false,
            });

            // Collapsing updates root-1 rather than child-exec-2.
            act(() => renderer.root.findByType('SideChatSplitStage').props.onCollapseSplit());
            expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenLastCalledWith([]);
        } finally {
            if (renderer) act(() => renderer.unmount());
        }
    });

    it('scopes workflow auto-expand to the active session and disables resize handles on temporary role detail overlay', async () => {
        const previousMetadata = mocks.session.metadata;
        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.sessionMessages = [{ kind: 'agent-text', id: 'message-one', localId: null, createdAt: 1, text: 'Visible message' }];
        mocks.session.metadata = {
            ...previousMetadata,
            flavor: 'openclaw',
            workflowRunV1: {
                version: 1,
                runId: 'run-1',
                mode: 'handoff',
                title: 'Review flow',
                sessionId: 'session-1',
                status: 'running',
                nodes: [],
                edges: [],
                updatedAt: 1000,
            },
        } as any;
        mocks.desktopSessionRightPanelExpanded = ['session-other'];
        let renderer: any;

        try {
            await act(async () => {
                renderer = TestRenderer.create(<SessionView id="session-1" />);
            });
            expect(mocks.setDesktopSessionRightPanelExpanded).toHaveBeenCalledWith(['session-other', 'session-1']);
            expect(mocks.setDesktopRightPanelCollapsed).not.toHaveBeenCalled();

            // Opening temporary RoleDetailPanel on a collapsed session disables non-functional resize handles.
            act(() => mocks.openSubagent?.({ kind: 'role-detail', id: 'role:writer', title: 'Writer', status: 'completed' }));
            expect(renderer.root.findByType('RoleDetailPanel')).toBeDefined();
            expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-gap-resize-handle' })).toHaveLength(0);
            expect(renderer.root.findAllByProps({ testID: 'desktop-right-panel-resize-handle' })).toHaveLength(0);
        } finally {
            if (renderer) act(() => renderer.unmount());
            mocks.session.metadata = previousMetadata;
        }
    });

    it('never registers desktop right-panel scope or writes expanded session state from embedded side chats', async () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        mocks.session.metadata.flavor = 'codex';
        mocks.desktopSessionRightPanelExpanded = [];
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" embedded />);
        });
        expect(mocks.registerRightPanelSessionScope).not.toHaveBeenCalled();
        expect(mocks.setDesktopSessionRightPanelExpanded).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('exposes title tag suggestions as a list of selectable buttons on Android tablets', async () => {
        mocks.isDataReady = true;
        mocks.isTablet = true;
        mocks.windowWidth = 1100;
        mocks.platformOS = 'android';
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        act(() => renderer.root.findByProps({ testID: 'session-header-tags-button' }).props.onPress());
        const results = renderer.root.findByProps({ testID: 'session-title-tag-results' });
        expect(results.props.role).toBe('list');
        const option = results.findByProps({ testID: 'session-title-tag-result-product' });
        expect(option.props.role).toBe('button');
        expect(option.props.accessibilityState.selected).toBe(true);
        act(() => option.props.onPress());
        expect(mocks.updateSidebarOrganization).toHaveBeenCalledOnce();
        expect(renderer.root.findAllByProps({ testID: 'session-title-tag-results' })).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it('edits the desktop title inline while keeping status and the More menu', async () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findAllByProps({ testID: 'session-header-new-session-button' })).toHaveLength(0);
        expect(renderer.root.findAllByType('SessionHeaderChip')).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-canvas-tags' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-canvas-add-tag' })).toHaveLength(0);

        const title = renderer.root.findByProps({ testID: 'session-header-title' });
        expect(title.props.accessibilityRole).toBe('button');
        expect(title.props.accessibilityLabel).toBe(
            `sessionInfo.renameSession: ${renderer.root.findByType('ChatHeaderView').props.title}`,
        );
        expect(title.props.style).toMatchObject({ minHeight: 40, overflow: 'hidden' });
        expect(renderer.root.findAllByProps({ testID: 'session-header-title-edit-icon' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'session-header-run-status' }).props.accessibilityLabel).toBe('Online');
        expect(title.parent.props.style).not.toMatchObject({ overflow: 'hidden' });
        expect(title.props.onFocus).toBeUndefined();
        expect(title.props.onHoverIn).toBeUndefined();
        expect(renderer.root.findAllByProps({ testID: 'session-header-title-tooltip' })).toHaveLength(0);
        const tagsButton = renderer.root.findByProps({ testID: 'session-header-tags-button' });
        expect(tagsButton.findByType('Text').props.children).toBe('#');
        act(() => tagsButton.props.onPress());
        const tagInput = renderer.root.findByProps({ testID: 'session-header-title-input' });
        expect(tagInput.props.value).toBe('Health session #');
        expect(renderer.root.findByProps({ testID: 'session-title-tag-results' }).props.role).toBe('listbox');
        expect(renderer.root.findByProps({ testID: 'session-title-tag-result-product' }).props.role).toBe('option');
        expect(renderer.root.findByProps({ testID: 'session-title-tag-result-product' }).props['aria-selected']).toBe(true);
        act(() => tagInput.props.onSubmitEditing());
        expect(renderer.root.findByProps({ testID: 'session-header-title-input' }).props.value).toBe('Health session');
        expect(mocks.updateSidebarOrganization).toHaveBeenCalledTimes(1);

        act(() => renderer.root.findByProps({ testID: 'session-header-title-input' }).props.onSubmitEditing());
        expect(mocks.renameSessionToTitle).toHaveBeenCalledWith('Health session');
        expect(renderer.root.findByType('SessionOrganizerDialog').props.assignment.tagIds).toEqual(['product']);

        act(() => renderer.root.findByProps({ testID: 'session-header-title' }).props.onPress());
        const titleInput = renderer.root.findByProps({ testID: 'session-header-title-input' });
        act(() => titleInput.props.onChangeText('Renamed inline'));
        act(() => titleInput.props.onSubmitEditing());
        expect(mocks.renameSessionToTitle).toHaveBeenCalledWith('Renamed inline');

        const updatedTitle = renderer.root.findByProps({ testID: 'session-header-title' });
        act(() => updatedTitle.props.onPress());
        const cancelledTitleInput = renderer.root.findByProps({ testID: 'session-header-title-input' });
        act(() => cancelledTitleInput.props.onChangeText('Cancelled rename'));
        act(() => cancelledTitleInput.props.onKeyPress({ nativeEvent: { key: 'Escape' } }));
        expect(mocks.renameSessionToTitle).toHaveBeenCalledTimes(2);

        act(() => renderer.root.findByProps({ testID: 'session-header-title' }).props.onPress());
        const createInput = renderer.root.findByProps({ testID: 'session-header-title-input' });
        act(() => createInput.props.onChangeText('Health session #fresh'));
        expect(renderer.root.findByProps({ testID: 'session-title-create-tag' }).props.role).toBe('option');
        act(() => renderer.root.findByProps({ testID: 'session-header-title-input' }).props.onSubmitEditing());
        expect(renderer.root.findByProps({ testID: 'session-header-title-input' }).props.value).toBe('Health session');
        const updater = mocks.updateSidebarOrganization.mock.calls.at(-1)?.[0];
        const updatedOrganization = updater({
            lists: [],
            tags: [{ id: 'product', name: 'product', color: 'green', createdAt: 1 }],
            sessions: { 'session-1': { listId: null, tagIds: ['product'] } },
        });
        expect(updatedOrganization.tags.map((tag: { name: string }) => tag.name)).toContain('fresh');

        expect(updatedOrganization.sessions['session-1'].tagIds).toContain('product');
        expect(updatedOrganization.sessions['session-1'].tagIds).toHaveLength(2);
        expect(renderer.root.findByType('SessionOrganizerDialog').props.visible).toBe(false);

        const more = renderer.root.findByProps({ testID: 'session-header-more-button' });
        expect(more.props.accessibilityLabel).toBe('sessionInfo.viewDetails');
        expect(more.props.style({ pressed: false })).toContainEqual(expect.objectContaining({ width: 40, height: 40 }));
        expect(renderer.root.findAllByProps({ testID: 'session-header-more-tooltip' })).toHaveLength(0);
        act(() => more.props.onPress());
        expect(renderer.root.findAllByType('SessionInfoDropdown')).toHaveLength(1);

        act(() => renderer.unmount());
    });

    it.each(['android', 'ios'])('keeps native canvas Tags and organizer edits on %s', async (platformOS) => {
        mocks.isDataReady = true;
        mocks.platformOS = platformOS;
        const current = {
            lists: [{
                id: 'list-1',
                name: 'Happy',
                kind: 'workspace',
                color: 'green',
                machineId: null,
                path: null,
                defaultAgent: null,
                createdAt: 1,
            }],
            tags: [
                { id: 'product', name: 'product', color: 'green', createdAt: 1 },
                { id: 'research', name: 'research', color: 'blue', createdAt: 2 },
            ],
            sessions: { 'session-1': { listId: 'list-1', tagIds: ['product', 'research'] } },
        } as any;
        mocks.sidebarOrganization = current;
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        const tag = renderer.root.findByProps({ testID: 'session-canvas-tag-product' });
        expect(tag.findByType('Text').props.children.join('')).toBe('#product');
        expect(renderer.root.findAllByProps({ testID: 'session-canvas-remove-tag-product' })).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'session-canvas-add-tag' }).props.onPress());
        expect(renderer.root.findByType('SessionOrganizerDialog').props.visible).toBe(true);
        expect(renderer.root.findByType('SessionOrganizerDialog').props.assignment).toEqual(current.sessions['session-1']);
        act(() => renderer.root.findByType('SessionOrganizerDialog').props.onClose());
        expect(renderer.root.findByType('SessionOrganizerDialog').props.visible).toBe(false);
        expect(mocks.updateSidebarOrganization).not.toHaveBeenCalled();

        act(() => tag.props.onPress());
        expect(renderer.root.findByType('SessionOrganizerDialog').props.visible).toBe(true);
        act(() => renderer.root.findByType('SessionOrganizerDialog').props.onSave({ listId: 'list-1', tagIds: ['research'] }, []));
        expect(mocks.updateSidebarOrganization).toHaveBeenCalledTimes(1);
        const updater = mocks.updateSidebarOrganization.mock.calls[0]?.[0];
        const updated = updater(current);
        expect(updated.tags).toEqual(current.tags);
        expect(updated.sessions['session-1']).toEqual({ listId: 'list-1', tagIds: ['research'] });
        act(() => renderer.unmount());
    });

    it('omits the empty canvas Tag row on compact desktop Web while keeping title Tag creation', async () => {
        mocks.isDataReady = true;
        mocks.platformOS = 'web';
        mocks.windowWidth = 800;
        mocks.isTablet = true;
        mocks.sidebarOrganization = { lists: [], tags: [], sessions: {} };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        expect(renderer.root.findAllByProps({ testID: 'session-canvas-tags' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'session-canvas-add-tag' })).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'session-header-tags-button' }).props.onPress());
        act(() => renderer.root.findByProps({ testID: 'session-header-title-input' }).props.onChangeText('Health session #fresh'));
        act(() => renderer.root.findByProps({ testID: 'session-title-create-tag' }).props.onPress());
        const updated = mocks.updateSidebarOrganization.mock.calls[0][0](mocks.sidebarOrganization);
        expect(updated.tags.map((tag: { name: string }) => tag.name)).toEqual(['fresh']);
        expect(updated.sessions['session-1'].tagIds).toEqual([updated.tags[0].id]);
        act(() => renderer.unmount());
    });

    it('keeps unselected title Tag options disabled when the session reaches its limit', () => {
        mocks.isDataReady = true;
        mocks.windowWidth = 1400;
        mocks.isTablet = true;
        mocks.platformOS = 'web';
        const tags = Array.from({ length: 101 }, (_, index) => ({
            id: `tag-${index}`,
            name: `tag-${index}`,
            color: 'green',
            createdAt: index,
        }));
        mocks.sidebarOrganization = {
            lists: [],
            tags,
            sessions: { 'session-1': { listId: null, tagIds: tags.slice(0, 100).map((tag) => tag.id) } },
        };
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });
        act(() => renderer.root.findByProps({ testID: 'session-header-tags-button' }).props.onPress());
        const input = renderer.root.findByProps({ testID: 'session-header-title-input' });
        act(() => input.props.onChangeText('Health session #tag-100'));
        const blockedOption = renderer.root.findByProps({ testID: 'session-title-tag-result-tag-100' });
        expect(blockedOption.props.disabled).toBe(true);
        expect(blockedOption.props['aria-disabled']).toBe(true);
        act(() => renderer.root.findByProps({ testID: 'session-header-title-input' }).props.onSubmitEditing());
        expect(renderer.root.findByProps({ testID: 'session-header-title-input' }).props.value).toBe('Health session #tag-100');

        act(() => input.props.onChangeText('Health session #missing'));
        expect(renderer.root.findAllByType('Text').some((node: any) => node.props.children === 'sidebarLists.tagLimitReached')).toBe(true);
        act(() => renderer.unmount());
    });

    it.each([
        { windowWidth: 1100, compact: true },
        { windowWidth: 1179, compact: true },
        { windowWidth: 1180, compact: false },
        { windowWidth: 1280, compact: false },
    ])('keeps the native tablet metadata chip compact=$compact at $windowWidth px', ({ windowWidth, compact }) => {
        mocks.isDataReady = true;
        mocks.isTablet = true;
        mocks.platformOS = 'android';
        mocks.windowWidth = windowWidth;
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SessionView id="session-1" />);
        });

        expect(renderer.root.findByType('SessionHeaderChip').props.compact).toBe(compact);
        expect(mocks.styleUseVariants).toHaveBeenCalledWith({
            agentChipDensity: 'regular',
            headerDensity: compact ? 'compact' : 'regular',
        });
        expect(mocks.styleUseVariants).toHaveBeenCalledWith({
            headerTitleDensity: compact ? 'compact' : 'regular',
        });

        act(() => renderer.unmount());
    });

    it('resolves a matched Agent to companion content and an ordinary session to the capability hub', () => {
        const agent = makeAgent({
            spaceType: 'default',
            presets: [{ label: 'Quick review', prompt: 'Review the latest changes.' }],
        });
        const composerHandleRef = { current: { setMessage: vi.fn() } };
        let matched: any;
        let ordinary: any;

        act(() => {
            matched = TestRenderer.create(
                <SessionRightPanelContent
                    composerHandleRef={composerHandleRef}
                    sessionId="session-1"
                    spaceAgent={agent}
                />,
            );
            ordinary = TestRenderer.create(
                <SessionRightPanelContent
                    composerHandleRef={composerHandleRef}
                    sessionId="session-1"
                    spaceAgent={null}
                />,
            );
        });

        expect(matched.root.findAllByType('ScrollView')).toHaveLength(1);
        expect(matched.root.findAllByProps({
            accessibilityLabel: 'Use quick action: Quick review',
        })).toHaveLength(1);
        expect(matched.root.findAllByType('SessionCapabilityHub')).toHaveLength(0);
        expect(ordinary.root.findAllByType('SessionCapabilityHub')).toHaveLength(1);

        act(() => {
            matched.unmount();
            ordinary.unmount();
        });
    });

    it('hands a companion action to the composer owner only after panel close completion', () => {
        const composer = { setMessage: vi.fn() };
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(
                <SessionRightPanelContent
                    composerHandleRef={{ current: composer }}
                    sessionId="session-1"
                    spaceAgent={makeAgent({
                        spaceType: 'default',
                        presets: [{ label: 'Quick review', prompt: 'Review the latest changes.' }],
                    })}
                />,
            );
        });
        const action = renderer.root.findByProps({
            accessibilityLabel: 'Use quick action: Quick review',
        });

        act(() => action.props.onPress());
        expect(mocks.closePanel).toHaveBeenCalledTimes(1);
        expect(mocks.pendingCloseCallback).toEqual(expect.any(Function));
        expect(composer.setMessage).not.toHaveBeenCalled();

        act(() => mocks.pendingCloseCallback?.());
        expect(composer.setMessage).toHaveBeenCalledWith('Review the latest changes.');

        act(() => renderer.unmount());
    });

    it('renders a localized Agent-space exit button and forwards its action', () => {
        const onPress = vi.fn();
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(
                <AgentSpaceExitButton color="#FFFFFF" onPress={onPress} />,
            );
        });
        const exitButton = renderer.root.findByProps({ accessibilityLabel: 'Exit space' });

        expect(exitButton.props.accessibilityRole).toBe('button');
        act(() => exitButton.props.onPress());
        expect(onPress).toHaveBeenCalledTimes(1);

        act(() => renderer.unmount());
    });
describe('reply relay screen ownership', () => {
    it('wires the latest completed reply to the transcript and snapshots the live draft without submitting it', async () => {
        mocks.isDataReady = true; mocks.platformOS = 'web'; mocks.statusState = 'completed';
        const reply: any = { kind: 'agent-text', id: 'relay-answer', text: 'A completed answer', createdAt: 2, localId: null };
        mocks.sessionMessages = [reply];
        const relay = { messageId: reply.id, agents: [], busyAgent: null, onRelay: vi.fn() };
        mocks.agentComposer = { replyRelay: relay };
        let renderer: any;
        await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
        expect(mocks.agentComposerArgs.replyMessage).toBe(reply);
        expect(renderer.root.findByType('ChatList').props.replyAgentRelay).toBe(relay);
        act(() => mocks.agentComposerArgs.preserveReplyDraft());
        expect(mocks.flushDraft).toHaveBeenCalled();
        expect(mocks.clearDraft).not.toHaveBeenCalled();
        expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it.each(['running', 'permission_required', 'failed', 'older-window', 'newer-history', 'disconnected', 'pending-local', 'queued', 'pending-approval', 'thinking', 'new-user'])(
        'withholds the shortcut for %s state', async state => {
            mocks.isDataReady = true; mocks.platformOS = 'web'; mocks.statusState = 'completed';
            mocks.sessionMessages = [{ kind: 'agent-text', id: 'relay-answer', text: 'Old answer', createdAt: 2, localId: null }];
            const source = mocks.session as any;
            if (['running', 'permission_required', 'failed'].includes(state)) mocks.statusState = state;
            if (state === 'older-window') mocks.isAtLatest = false;
            if (state === 'newer-history') mocks.hasMoreNewer = true;
            if (state === 'disconnected') mocks.statusConnected = false;
            if (state === 'pending-local') source.hasPendingLocalMessages = true;
            if (state === 'queued') source.agentState = { queuedMessages: 1 };
            if (state === 'pending-approval') source.agentState = { requests: { approval: {} } };
            if (state === 'thinking') source.thinking = true;
            if (state === 'new-user') mocks.sessionMessages.unshift({ kind: 'user-text', id: 'next', text: 'Next turn', createdAt: 3, localId: null });
            let renderer: any;
            try {
                await act(async () => { renderer = TestRenderer.create(<SessionView id="session-1" />); });
                expect(mocks.agentComposerArgs.replyMessage).toBeUndefined();
            } finally {
                act(() => renderer?.unmount());
                delete source.hasPendingLocalMessages; source.thinking = false;
            }
        },
    );
});

describe('InactiveArchivedHint auto-resume status', () => {
    it('renders scheduled, resuming, skipped, and exhausted states without legacy cross-agent button', async () => {
        const onResume = vi.fn();
        let renderer: any;

        await act(async () => {
            renderer = TestRenderer.create(
                <InactiveArchivedHint
                    resumeCommandBlock={null}
                    canResume
                    resuming={false}
                    onResume={onResume}
                    failed
                    connected={false}
                    autoResumeStatus={{
                        state: 'scheduled',
                        turnKey: 't1:100',
                        attempt: 1,
                        maxAttempts: 2,
                        updatedAt: 100,
                        nextAttemptAt: Date.now() + 15_000,
                        retryable: true,
                    }}
                />,
            );
        });
        expect(renderer.root.findByProps({ testID: 'auto-resume-status-scheduled' })).toBeTruthy();
        expect(renderer.root.findAllByProps({ testID: 'auto-resume-switch-agent-button' })).toHaveLength(0);

        await act(async () => {
            renderer.update(
                <InactiveArchivedHint
                    resumeCommandBlock={null}
                    canResume
                    resuming={false}
                    onResume={onResume}
                    failed
                    connected={false}
                    autoResumeStatus={{
                        state: 'resuming',
                        turnKey: 't1:100',
                        attempt: 1,
                        maxAttempts: 2,
                        updatedAt: 200,
                        retryable: true,
                    }}
                />,
            );
        });
        expect(renderer.root.findByProps({ testID: 'auto-resume-status-resuming' })).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'session-resume-button' }).props.disabled).toBe(true);

        await act(async () => {
            renderer.update(
                <InactiveArchivedHint
                    resumeCommandBlock={null}
                    canResume
                    resuming={false}
                    onResume={onResume}
                    failed
                    connected={false}
                    autoResumeStatus={{
                        state: 'exhausted',
                        turnKey: 't1:100',
                        attempt: 2,
                        maxAttempts: 2,
                        updatedAt: 300,
                        reason: 'ECONNRESET',
                        retryable: true,
                    }}
                />,
            );
        });
        expect(renderer.root.findByProps({ testID: 'auto-resume-status-exhausted' })).toBeTruthy();
        expect(renderer.root.findAllByProps({ testID: 'auto-resume-switch-agent-button' })).toHaveLength(0);

        await act(async () => {
            renderer.update(
                <InactiveArchivedHint
                    resumeCommandBlock={null}
                    canResume
                    resuming={false}
                    onResume={onResume}
                    failed
                    connected={false}
                    autoResumeStatus={{
                        state: 'skipped',
                        turnKey: 't1:100',
                        attempt: 0,
                        maxAttempts: 2,
                        updatedAt: 400,
                        errorCode: 'quota',
                        reason: 'RESOURCE_EXHAUSTED',
                        retryable: false,
                    }}
                />,
            );
        });
        expect(renderer.root.findByProps({ testID: 'auto-resume-status-skipped' })).toBeTruthy();
        act(() => renderer.unmount());
    });
});

});

// File workspace transport/ownership is covered in its dedicated tests and real App fixture.
vi.mock('@/components/fileWorkspace/SessionFileWorkspaceProvider', () => ({ SessionFileWorkspaceProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/fileWorkspace/FileWorkspace', () => ({ FileWorkspace: (props: any) => React.createElement('FileWorkspace', props), FileWorkspaceResizeHandle: (props: any) => React.createElement('FileWorkspaceResizeHandle', props) }));
vi.mock('@/components/fileWorkspace/WorkspaceDirectoryTree', () => ({ WorkspaceDirectoryTree: () => null }));
vi.mock('@/components/sideChat/MainHeaderSplitControls', () => ({
    MainHeaderSplitControls: (props: any) => React.createElement('MainHeaderSplitControls', props),
    MainPaneDragHandle: (props: any) => React.createElement('MainPaneDragHandle', props),
}));
vi.mock('@/components/sideChat/SideChatWorkspace', () => ({
    SideChatWorkspace: (props: any) => React.createElement('SideChatWorkspace', props),
    SideChatSplitStage: (props: any) => React.createElement('SideChatSplitStage', props),
    getSplitStripLayoutMode: () => 'strip',
    setSplitStripLayoutMode: vi.fn(),
}));
