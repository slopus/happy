import { createReplyRelayDraft, ReplyRelayDraftContext, useReplyRelayDraft } from '@/hooks/replyRelayDraft';
import { latestRelayReply } from '@/utils/replyAgentRelay';
import { closeTemporaryConversationPanel } from '@/navigation/conversationPanelNavigation';
import { useRoleConfigurationReturn } from '@/hooks/useRoleConfigurationReturn';
import { RoleConfigurationReturnButton } from '@/components/delegation/RoleConfigurationReturnButton';
import { createConversationSessionResolver, getConversationSessionChain, hasConversationClaim, resolveConversationRootSessionId, resolveConversationSessionId } from '@/sync/conversationSession';
import { repairCommittedConversationMembership } from '@/sync/conversationSwitch';
import { getPendingPortableFork, subscribePendingPortableForks } from '@/sync/portableForkRuntime';
import { ConversationAgentStatus } from '@/components/ConversationAgentStatus';
import { useAgyConfig } from '@/hooks/useAgyConfig';
import { useSessionAttachmentDraft } from '@/hooks/useSessionAttachmentDraft';
import { useSessionAgentComposer } from '@/hooks/useSessionAgentComposer';
import { WorkspaceDirectoryTree } from '@/components/fileWorkspace/WorkspaceDirectoryTree';
import { SessionFileWorkspaceProvider } from '@/components/fileWorkspace/SessionFileWorkspaceProvider';
import { FileWorkspace, FileWorkspaceResizeHandle } from '@/components/fileWorkspace/FileWorkspace';
import { WorkspaceButton } from '@/components/fileWorkspace/WorkspaceButton';
import { getWorkspaceChatWidth, getWorkspaceChatMaximumWidth, workspaceChatMinWidth } from '@/components/fileWorkspace/documentPresentation';
import { getMotionWorkspaceLayout } from './motionWorkspaceLayout';
import { FileWorkspaceContext, useFileWorkspace } from '@/components/fileWorkspace/context';
import { buildFileContextMessage, prepareFileContextMessage } from '@/components/fileWorkspace/fileContext';
import { FileReferencePill } from '@/components/fileWorkspace/FileReferencePill';
import { AgentContentView } from '@/components/AgentContentView';
import { MessageComposer, type MessageComposerHandle } from '@/components/MessageComposer';
import { AnnotationComposer, useMessageAnnotations, prepareAnnotatedMessage, restoreAnnotatedMessage, transferMessageAnnotationsAtomic, getMessageAnnotationsSnapshot } from '@/components/annotations/MessageAnnotations';
import { getTransferredAnnotations, pinAnnotationDisplayNumbers, recordTransferredAnnotations, rebindTransferredAnnotationsById, removeTransferredAnnotation, resolveMessageAnnotationNumbers } from '@/components/annotations/annotationTransferTracker';
import { decodePersistedComposerDraft, encodePersistedComposerDraft, type ComposerReference } from '@/sync/composerReferences';
import { getSideChatMetadata, type StewardTargetAgent } from '@slopus/happy-wire';
import { StewardContextMenuSection } from '@/components/steward/StewardContextMenuSection';
import { StewardAutoAdvanceHeaderPill } from '@/components/steward/StewardAutoAdvanceHeaderPill';
import { StewardAutoAdvanceCountdownCapsule } from '@/components/steward/StewardAutoAdvanceCountdownCapsule';
import { StewardOptionRecommendationContext } from '@/components/steward/StewardOptionContext';
import { SessionStewardSuggestion, canRenderSessionStewardSuggestion } from '@/components/steward/SessionStewardSuggestion';
import { StewardWindowWatchCapsule } from '@/components/steward/StewardWindowWatchCapsule';
import {
    isStewardAutoAdvanceAttentionStatus,
    isStewardAutoAdvanceEligibleSession,
    isStewardAutoAdvanceHeaderVisible,
    readSessionStewardAutoAdvance,
} from '@/sync/stewardAutoAdvanceStatus';
import { codexCatalogDefault, getEffortLevelsForModel } from '@/components/modelModeOptions';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import { useSessionSteward } from '@/hooks/useSessionSteward';
import { useStewardWindowWatch } from '@/hooks/useStewardWindowWatch';
import { BringBackComposer, guardDirtyBringBackEditor, useBringBackSnippets, prepareBringBackMessage, restoreBringBackSnippets } from '@/components/sideChat/BringBackComposer';
import { MainHeaderSplitControls, MainPaneDragHandle } from '@/components/sideChat/MainHeaderSplitControls';
import { SideChatParentReturnButton } from '@/components/sideChat/SideChatParentReturnButton';
import {
    getSplitStripLayoutMode,
    setSplitStripLayoutMode,
    SideChatSplitStage,
    SideChatWorkspace,
    type MainPaneBodyRect,
    type SubagentSplitTabMeta,
} from '@/components/sideChat/SideChatWorkspace';
import {
    findPaneById,
    findPaneByTabId,
    listLeaves,
    MAIN_SESSION_PANE_ID,
    MAIN_SESSION_TAB_ID,
    SPLIT_MAX_LEAVES,
    SPLIT_STRIP_MAX_LEAVES,
} from '@/components/sideChat/splitPaneTree';
import { SIDE_CHAT_OPEN_INTENT_TTL_MS, useSideChatNavigationIntentStore } from '@/components/sideChat/sideChatNavigationIntent';
import { useLinkedSideChatSummary, useSideChatParentInfo } from '@/components/sideChat/useLinkedSideChatSummary';
import { useDictatingSplitTabIds } from '@/voice/dictatingSplitTabRegistry';
import { MainChatAnnotationDropZone } from '@/components/sideChat/MainChatAnnotationDropZone';
import { SideChatHostContext } from '@/components/sideChat/SideChatHostContext';
import {
    useSideChatWorkspaceStore,
    type SideChatDelegatedTaskTab,
    type SideChatSubagentOpenDescriptor,
    type SideChatSubagentTab,
} from '@/components/sideChat/useSideChatWorkspaceStore';
import { isDraftOperationInFlight, runDraftExclusive, runDraftsExclusive } from '@/components/sideChat/sideChatDraftLocks';
import { resolvePortableForkAgent } from '@/sync/portableForkRuntime';
import { listSessionSideChats } from '@/sync/sideChatQuery';
import { assertPortableContextSourceScope } from '@/sync/portableContextScope';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import { isDelegationWait } from '@/utils/sessionDelegation';
import { MessageStagingQueueView } from '@/components/MessageStagingQueueView';
import { canSteerProjectedStagedMessage, projectConversationStagedMessages } from '@/sync/conversationStagingProjection';
import { copyConversationSwitchDraftRecovery, messageStagingQueue, preserveConversationSwitchDraft, stageSessionMessage } from '@/sync/messageStagingQueueRuntime';
import { accountRuntimeCurrent, getActiveAccountKey } from '@/auth/accountRuntime';
import { prepareThinkingMessage } from '@/sync/thinkingModeMessage';
import { thinkingDisplayText } from '@/thinking/submission';
import { availableStagedAttachments, expiredStagedAttachments, StagedAttachmentSaveError } from '@/sync/messageStagingQueue';
import type { SessionComposerDirectorySelectorConfig } from '@/components/SessionComposerDirectorySelector';
import type { MultiTextInputHandle } from '@/components/MultiTextInput';
import { layout } from '@/components/layout';
import { getSuggestions } from '@/components/autocomplete/suggestions';
import { ChatHeaderView } from '@/components/ChatHeaderView';
import { SessionWorkspaceLink } from '@/components/goalBoard/SessionWorkspaceLink';
import { useSessionAssociationControls } from '@/components/associations/SessionAssociationControls';
import { goalAssociationWorkspaceRoute } from '@/utils/sessionWorkspaceRoute';
import { GoalBoardButton } from '@/components/goalBoard/GoalBoardButton';
import { useNavigateToSession } from '@/hooks/useNavigateToSession';
import { DesktopSkinCanvas } from '@/components/DesktopSkinCanvas';
import { useReducedTransparency } from '@/hooks/useReducedTransparency';
import { DesktopReadingWidthContext, useDesktopReadingWidth } from '@/components/DesktopReadingWidth';
import { getDesktopComposerLayout, resolveSessionReadingWidth } from '@/components/composerLayout';
import { SessionHeaderChip } from '@/components/SessionHeaderChip';
import { SessionInfoDropdown } from '@/components/SessionInfoDropdown';
import { PublicSessionShareDialog } from '@/components/PublicSessionShareDialog';
import { SessionOrganizerDialog } from '@/components/SessionOrganizerDialog';
import { DesktopRightPanel, DesktopRightPanelFrame, DesktopRightPanelToggleButton } from '@/components/DesktopRightPanel';
import { DesktopPanelResizeHandle } from '@/components/DesktopPanelResizeHandle';
import { DesktopPresenceTransition } from '@/components/DesktopPresenceTransition';
import type { DesktopTransitionDirection } from '@/components/DesktopPresenceTransition.types';
import { RightSwipePanelHost } from '@/components/RightSwipePanelHost';
import { ChatList } from '@/components/ChatList';
import { Deferred } from '@/components/Deferred';
import { EmptyMessages } from '@/components/EmptyMessages';
import { StewardBotEmptyState } from '@/components/bots/StewardBotEmptyState';
import { StewardBotWorkbench } from '@/components/bots/StewardBotWorkbench';
import { canHandoffSessionToStewardBot, isStewardBotSession } from '@/components/bots/stewardBotUtils';
import { handoffSessionToStewardBot } from '@/components/bots/stewardBotHandoff';
import { useDraft } from '@/hooks/useDraft';
import { useComposerPrediction, type ComposerPredictionSource } from '@/hooks/useComposerPrediction';
import { useImagePicker } from '@/hooks/useImagePicker';
import { useGlobalKeyboard } from '@/hooks/useGlobalKeyboard';
import { gitStatusSync } from '@/sync/gitStatusSync';
import { sessionAbort, sessionRefreshModels } from '@/sync/ops';
import { imageViewer } from '@/sync/imageViewer';
import { Modal } from '@/modal';
import { storage, useIsDataReady, useLocalSetting, useLocalSettingMutable, useMachine, useSessionMessages, useSessionUsage, useSetting, useSettingUpdater, useSocketStatus } from '@/sync/storage';
import { isDesktopSessionRightPanelCollapsed, updateDesktopSessionRightPanelExpanded } from '@/sync/localSettings';
import { useSession } from '@/sync/storage';
import { Session } from '@/sync/storageTypes';
import { formatAutoResumeWaitSeconds, readSessionAutoResumeStatus } from '@/sync/sessionAutoResumeStatus';
import { isPrWatchEligibleSession, isPrWatchHeaderVisibleState, isPrWatchSupportedMachine, readSessionPrWatch } from '@/sync/prWatchStatus';
import { SessionPrWatchHeaderPill } from '@/components/rightPanel/SessionPrWatchHeaderPill';
import { SessionWorkflowPanel } from '@/components/workflow/SessionWorkflowPanel';
import { SessionWorkflowHeaderPill } from '@/components/workflow/SessionWorkflowHeaderPill';
import { SessionWorkflowGateBanner } from '@/components/workflow/SessionWorkflowGateBanner';
import { findActiveWorkflowGateNode, isWorkflowAwaitingHuman } from '@slopus/happy-wire';
import {
    SESSION_ACTIVITY_INTENT_TTL_MS,
    useSessionActivityNavigationIntentStore,
} from '@/components/sessionActivity/sessionActivityNavigationIntent';
import { isProjectSessionDeleted } from '@/sync/projectSessionLinks';
import type { SessionAutoResumeStatus } from '@slopus/happy-wire';
import {
    createSidebarOrganizationId,
    organizeSessionWithCreatedTags,
    SIDEBAR_LIST_COLORS,
    SIDEBAR_SESSION_TAG_MAX_COUNT,
    SIDEBAR_TAG_MAX_COUNT,
    type SidebarTag,
} from '@/sync/sidebarOrganization';
import { userInteractionPriority } from '@/sync/userInteractionPriority';
import { sync } from '@/sync/sync';
import { t } from '@/text';
import { isRunningOnMac } from '@/utils/platform';
import { useDeviceType, useHeaderHeight, useIsLandscape, useIsTablet } from '@/utils/responsive';
import {
    DESKTOP_MAIN_MIN_WIDTH,
    DESKTOP_WIDE_MAIN_MIN_WIDTH,
    DESKTOP_WORKSPACE_OUTER_GAP,
    getDesktopPanelShortcutPresentation,
    getPersistentHeaderContentInset,
    getDesktopRightPanelPresentation,
    getPersistentNavigationControlsWidth,
    getResponsiveRightPanelMode,
    shouldUseCompactSessionHeader,
    TAURI_HEADER_CONTROL_LEFT,
} from '@/utils/desktopNavigationLayout';
import { isTauri } from '@/utils/isTauri';
import { FilesSidebar, SidebarMode } from '@/components/FilesSidebar';
import { AllFilesDiffView } from '@/components/AllFilesDiffView';
import { FileViewPanel } from '@/components/FileViewPanel';
import { SessionRightPanelContent } from '@/components/agents/SessionAgentSpaceBoundary';
import { MotionWorkbench } from '@/components/motionWorkbench/MotionWorkbench';
import { MotionArtifactPanel } from '@/components/motionWorkbench/MotionArtifactPanel';
import type { MotionWorkbenchHandle } from '@/components/motionWorkbench/types';
import { prefetchPierreDiff } from '@/components/diff/PierreDiffView';
import { GitFileStatus } from '@/sync/gitStatusFiles';
import { useOverlayNav } from '@/-session/sessionOverlayNav';
import { formatPathRelativeToHome, getResumeCommandBlock, getSessionName, useSessionStatus } from '@/utils/sessionUtils';
import { isScratchSessionPath } from '@/utils/scratchWorkspace';
import { useSessionQuickActions } from '@/hooks/useSessionQuickActions';
import { useSessionTaskPermission } from '@/hooks/useSessionTaskPermission';
import { useSessionWorkingDirectory } from '@/hooks/useSessionWorkingDirectory';
import { useSessionResultSyncing } from '@/hooks/useSessionResultSyncing';
import { isVersionSupported, MINIMUM_CLI_VERSION } from '@/utils/versionUtils';
import { getAgentAttachmentCapability } from '@/utils/newSessionExperience';
import * as Application from 'expo-application';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { ReadingWidthHandles } from '@/components/ReadingWidthHandles';
import { Redirect, useRouter, useNavigation } from 'expo-router';
import { canWakeAntigravity } from '@/utils/sessionResumeAvailability';
import { isHiddenRetiredSession as isRetiredSession, isRetiredAgentFlavor } from '@/sync/retiredSessions';
import { SessionRequestError } from '@/sync/sessionRequestError';
import { SessionRouteAbandonedError, SessionRouteCoordinationError, type SessionRouteOwner } from '@/sync/sessionRouteOwnership';
import { DrawerActions, useIsFocused } from '@react-navigation/native';
import * as React from 'react';
import { useMemo } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { resolveRunningSessionTurnModes } from '@/utils/runningSessionTurnModes';
import { supportsCodexFast } from '@/utils/codexFast';
import {
    subagentSplitKey,
    SubagentInspectorProvider,
    useSubagentInspector,
    type SubagentInspectorSelection,
} from '@/components/subagent/SubagentInspectorContext';
import { collectConversationActivities } from '@/utils/conversationActivity';
import { SubagentInspectorPanel } from '@/components/subagent/SubagentInspectorPanel';
import { DelegationInspectorPanel } from '@/components/delegation/DelegationPanel';
import { RoleDetailPanel } from '@/components/delegation/RoleDetailPanel';
import { findSessionTitleTagQuery, getTagSuggestionRoles, removeSessionTitleTagQuery } from '@/utils/sessionTitleTags';
import { markSessionCriticalPathAppStage } from '@/sync/sessionCriticalPathProbeBridge';

// Agent display labels for the header chip. Mirrors ComposeHome's map, but keyed
// off the running session's `flavor` (an active session reports its agent there).
const AGENT_LABELS: Record<string, string> = {
    ask: 'ask',
    claude: 'claude code',
    codex: 'codex',
    opencode: 'opencode',
    antigravity: 'Antigravity',
    openclaw: 'openclaw',
    gemini: 'gemini',
};

const CAN_COPY_SESSION_ID = Application.applicationId === 'build.paws.preview';

function hasVisibleWebDialog(): boolean {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return false;

    return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]:not([aria-hidden="true"])')).some((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const style = typeof window === 'undefined' ? null : window.getComputedStyle(element);
        return style?.display !== 'none' && style?.visibility !== 'hidden';
    });
}

function SessionHeaderTitle({
    availableTags = [],
    compact = false,
    onAddTag,
    session,
    tags = [],
    title,
    tintColor,
}: {
    availableTags?: readonly SidebarTag[];
    compact?: boolean;
    onAddTag?: (tag: SidebarTag) => void;
    session: Session;
    tags?: readonly SidebarTag[];
    title: string;
    tintColor?: string;
}) {
    const { theme } = useUnistyles();
    const [editing, setEditing] = React.useState(false);
    const [draftTitle, setDraftTitle] = React.useState(title);
    const [activeTagOption, setActiveTagOption] = React.useState(0);
    const editingRef = React.useRef(false);
    const draftTitleRef = React.useRef(title);
    const inputRef = React.useRef<TextInput>(null);
    const choosingTagRef = React.useRef(false);
    const { renameSessionToTitle, renamingSession } = useSessionQuickActions(session);
    const isSyncingResults = useSessionResultSyncing(session.id);
    const sessionStatus = useSessionStatus(session, isSyncingResults);

    React.useEffect(() => {
        if (!editingRef.current) {
            draftTitleRef.current = title;
            setDraftTitle(title);
        }
    }, [title]);

    const beginEditing = React.useCallback(() => {
        draftTitleRef.current = title;
        setDraftTitle(title);
        editingRef.current = true;
        setEditing(true);
    }, [title]);

    const beginAddingTag = React.useCallback(() => {
        const nextTitle = `${title.trimEnd()} #`;
        draftTitleRef.current = nextTitle;
        setDraftTitle(nextTitle);
        setActiveTagOption(0);
        editingRef.current = true;
        setEditing(true);
    }, [title]);

    const finishEditing = React.useCallback((save: boolean) => {
        if (!editingRef.current) {
            return;
        }
        editingRef.current = false;
        setEditing(false);

        if (save) {
            const pendingTagQuery = findSessionTitleTagQuery(draftTitleRef.current);
            const cleanTitle = pendingTagQuery
                ? removeSessionTitleTagQuery(draftTitleRef.current, pendingTagQuery.start) || title
                : draftTitleRef.current;
            draftTitleRef.current = cleanTitle;
            setDraftTitle(cleanTitle);
            renameSessionToTitle(cleanTitle);
        } else {
            draftTitleRef.current = title;
            setDraftTitle(title);
        }
    }, [renameSessionToTitle, title]);

    const handleDraftTitleChange = React.useCallback((value: string) => {
        draftTitleRef.current = value;
        setDraftTitle(value);
        setActiveTagOption(0);
    }, []);
    const tagQuery = React.useMemo(() => findSessionTitleTagQuery(draftTitle), [draftTitle]);
    const tagRoles = getTagSuggestionRoles(Platform.OS);
    const foldedTagQuery = tagQuery?.query.toLocaleLowerCase() ?? '';
    const matchingTags = React.useMemo(() => tagQuery
        ? availableTags.filter((tag) => tag.name.toLocaleLowerCase().includes(foldedTagQuery))
        : [], [availableTags, foldedTagQuery, tagQuery]);
    const exactTag = tagQuery
        ? availableTags.find((tag) => tag.name.toLocaleLowerCase() === foldedTagQuery)
        : undefined;
    const canCreateTag = !!tagQuery
        && tagQuery.query.trim().length > 0
        && !exactTag
        && availableTags.length < SIDEBAR_TAG_MAX_COUNT
        && tags.length < SIDEBAR_SESSION_TAG_MAX_COUNT;
    const tagOptionCount = matchingTags.length + (canCreateTag ? 1 : 0);
    const sessionTagLimitReached = tags.length >= SIDEBAR_SESSION_TAG_MAX_COUNT;
    const tagCreationLimitReached = availableTags.length >= SIDEBAR_TAG_MAX_COUNT || sessionTagLimitReached;

    React.useEffect(() => {
        setActiveTagOption((current) => Math.max(0, Math.min(current, Math.max(0, tagOptionCount - 1))));
    }, [tagOptionCount]);

    React.useEffect(() => {
        if (Platform.OS !== 'web' || !tagQuery || tagOptionCount === 0 || typeof document === 'undefined') return;
        document
            .getElementById(`session-title-tag-option-${activeTagOption}`)
            ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [activeTagOption, tagOptionCount, tagQuery]);

    const applyTag = React.useCallback((tag: SidebarTag) => {
        if (!tagQuery || !onAddTag) return;
        if (!tags.some((selectedTag) => selectedTag.id === tag.id) && sessionTagLimitReached) return;
        const cleanTitle = removeSessionTitleTagQuery(draftTitleRef.current, tagQuery.start) || title;
        draftTitleRef.current = cleanTitle;
        setDraftTitle(cleanTitle);
        setActiveTagOption(0);
        onAddTag(tag);
        setTimeout(() => {
            inputRef.current?.focus();
            choosingTagRef.current = false;
        }, 0);
    }, [onAddTag, sessionTagLimitReached, tagQuery, tags, title]);

    const createTag = React.useCallback(() => {
        if (!tagQuery || !canCreateTag) return;
        applyTag({
            id: createSidebarOrganizationId('tag'),
            name: tagQuery.query.trim(),
            color: SIDEBAR_LIST_COLORS[availableTags.length % SIDEBAR_LIST_COLORS.length],
            createdAt: Date.now(),
        });
    }, [applyTag, availableTags.length, canCreateTag, tagQuery]);

    const activateTagOption = React.useCallback(() => {
        const tag = matchingTags[activeTagOption];
        if (tag) applyTag(tag);
        else if (canCreateTag && activeTagOption === matchingTags.length) createTag();
    }, [activeTagOption, applyTag, canCreateTag, createTag, matchingTags]);
    sessionHeaderTitleStyles.useVariants({ headerTitleDensity: compact ? 'compact' : 'regular' });

    return (
        <View style={sessionHeaderTitleStyles.headerTitleWrapper}>
            <View style={sessionHeaderTitleStyles.headerTitleLine}>
                {editing ? (
                    <TextInput
                        accessibilityLabel={t('sessionInfo.renameSession')}
                        autoFocus
                        aria-activedescendant={tagQuery && tagOptionCount > 0 ? `session-title-tag-option-${activeTagOption}` : undefined}
                        aria-controls="session-title-tag-results"
                        aria-expanded={!!tagQuery}
                        blurOnSubmit={false}
                        onBlur={() => {
                            setTimeout(() => {
                                if (!choosingTagRef.current) finishEditing(true);
                            }, 0);
                        }}
                        onChangeText={handleDraftTitleChange}
                        onKeyPress={(event) => {
                            if (event.nativeEvent.key === 'Escape') {
                                if (tagQuery) {
                                    const cleanTitle = removeSessionTitleTagQuery(draftTitleRef.current, tagQuery.start) || title;
                                    draftTitleRef.current = cleanTitle;
                                    setDraftTitle(cleanTitle);
                                } else {
                                    finishEditing(false);
                                }
                            } else if (tagQuery && event.nativeEvent.key === 'ArrowDown') {
                                if (Platform.OS === 'web') event.preventDefault();
                                setActiveTagOption((current) => tagOptionCount > 0 ? (current + 1) % tagOptionCount : 0);
                            } else if (tagQuery && event.nativeEvent.key === 'ArrowUp') {
                                if (Platform.OS === 'web') event.preventDefault();
                                setActiveTagOption((current) => tagOptionCount > 0 ? (current - 1 + tagOptionCount) % tagOptionCount : 0);
                            }
                        }}
                        onSubmitEditing={() => tagQuery ? activateTagOption() : finishEditing(true)}
                        ref={inputRef}
                        returnKeyType="done"
                        role="combobox"
                        style={[
                            sessionHeaderTitleStyles.headerTitleInput,
                            tintColor ? { color: tintColor, borderColor: tintColor } : null,
                        ]}
                        testID="session-header-title-input"
                        value={draftTitle}
                    />
                ) : (
                    <Pressable
                        accessibilityLabel={`${t('sessionInfo.renameSession')}: ${title}`}
                        accessibilityRole="button"
                        {...({ tabIndex: 0 } as any)}
                        onPress={beginEditing}
                        style={sessionHeaderTitleStyles.headerTitleTarget}
                        testID="session-header-title"
                    >
                        <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={[sessionHeaderTitleStyles.headerTitleText, tintColor ? { color: tintColor } : null]}
                        >
                            {title}
                        </Text>
                    </Pressable>
                )}
                {renamingSession ? (
                    <ActivityIndicator size="small" color={tintColor ?? theme.colors.header.tint} />
                ) : null}
                {!editing && onAddTag ? (
                    <Pressable
                        accessibilityLabel={t('sidebarLists.tagInputPlaceholder')}
                        accessibilityRole="button"
                        onPress={beginAddingTag}
                        style={({ pressed }) => [
                            sessionHeaderTitleStyles.headerTagsButton,
                            pressed && sessionHeaderTitleStyles.headerTagsButtonPressed,
                        ]}
                        testID="session-header-tags-button"
                    >
                        <Text numberOfLines={1} style={sessionHeaderTitleStyles.headerTagsText}>
                            #
                        </Text>
                    </Pressable>
                ) : null}
                <View
                    accessibilityLabel={sessionStatus.statusText}
                    style={sessionHeaderTitleStyles.headerRunStatus}
                    testID="session-header-run-status"
                >
                    <View style={[sessionHeaderTitleStyles.headerRunStatusDot, { backgroundColor: sessionStatus.statusDotColor }]} />
                    <Text
                        numberOfLines={1}
                        style={[sessionHeaderTitleStyles.headerRunStatusText, { color: sessionStatus.statusColor }]}
                    >
                        {sessionStatus.statusText}
                    </Text>
                </View>
            </View>
            {editing && tagQuery ? (
                <ScrollView
                    keyboardShouldPersistTaps="handled"
                    nativeID="session-title-tag-results"
                    role={tagRoles.list}
                    style={sessionHeaderTitleStyles.tagResults}
                    testID="session-title-tag-results"
                >
                    {matchingTags.map((tag, index) => (
                        <Pressable
                            accessibilityState={{
                                disabled: !tags.some((selectedTag) => selectedTag.id === tag.id) && sessionTagLimitReached,
                                selected: tags.some((selectedTag) => selectedTag.id === tag.id),
                            }}
                            aria-disabled={!tags.some((selectedTag) => selectedTag.id === tag.id) && sessionTagLimitReached}
                            aria-selected={tags.some((selectedTag) => selectedTag.id === tag.id)}
                            disabled={!tags.some((selectedTag) => selectedTag.id === tag.id) && sessionTagLimitReached}
                            key={tag.id}
                            nativeID={`session-title-tag-option-${index}`}
                            onPress={() => applyTag(tag)}
                            onPressIn={() => { choosingTagRef.current = true; }}
                            role={tagRoles.option}
                            style={({ pressed }) => [
                                sessionHeaderTitleStyles.tagResult,
                                (pressed || activeTagOption === index) && sessionHeaderTitleStyles.tagResultActive,
                                !tags.some((selectedTag) => selectedTag.id === tag.id) && sessionTagLimitReached && sessionHeaderTitleStyles.tagResultDisabled,
                            ]}
                            testID={`session-title-tag-result-${tag.id}`}
                        >
                            <Text numberOfLines={1} style={sessionHeaderTitleStyles.tagResultText}>#{tag.name}</Text>
                            {tags.some((selectedTag) => selectedTag.id === tag.id) ? <Ionicons color={theme.colors.accent} name="checkmark" size={15} /> : null}
                        </Pressable>
                    ))}
                    {canCreateTag ? (
                        <Pressable
                            nativeID={`session-title-tag-option-${matchingTags.length}`}
                            onPress={createTag}
                            onPressIn={() => { choosingTagRef.current = true; }}
                            role={tagRoles.option}
                            style={({ pressed }) => [sessionHeaderTitleStyles.tagResult, (pressed || activeTagOption === matchingTags.length) && sessionHeaderTitleStyles.tagResultActive]}
                            testID="session-title-create-tag"
                        >
                            <Ionicons color={theme.colors.textSecondary} name="add" size={16} />
                            <Text numberOfLines={1} style={sessionHeaderTitleStyles.tagResultText}>{t('sidebarLists.createTagNamed', { name: `#${tagQuery.query.trim()}` })}</Text>
                        </Pressable>
                    ) : null}
                    {matchingTags.length === 0 && !canCreateTag ? (
                        <Text style={sessionHeaderTitleStyles.tagEmpty}>{tagCreationLimitReached ? t('sidebarLists.tagLimitReached') : t('sidebarLists.noTags')}</Text>
                    ) : null}
                </ScrollView>
            ) : null}
        </View>
    );
}

function SessionHeaderMoreAction({
    expanded,
    onPress,
}: {
    expanded: boolean;
    onPress: () => void;
}) {
    const { theme } = useUnistyles();
    const label = t('sessionInfo.viewDetails');

    return (
        <View style={workspaceStyles.headerIconWrapper}>
            <Pressable
                accessibilityLabel={label}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                aria-expanded={expanded}
                onPress={onPress}
                hitSlop={8}
                style={({ pressed }) => [
                    workspaceStyles.headerIconButton,
                    expanded && workspaceStyles.headerIconButtonSelected,
                    pressed && workspaceStyles.headerIconButtonPressed,
                ]}
                testID="session-header-more-button"
            >
                <Ionicons
                    name="ellipsis-horizontal"
                    size={20}
                    color={theme.colors.header.tint}
                />
            </Pressable>
        </View>
    );
}

type SessionViewProps = {
    id: string;
    fileOpenRequest?: { path: string; requestId: string };
    embedded?: boolean;
    hideEmbeddedHeader?: boolean;
    /** Hide composer & inactive resume chrome in read-only embedded live transcript streams (e.g. delegated subagent panes). */
    hideEmbeddedComposer?: boolean;
    /** Secondary split-pane view: subscribes without taking over the main foreground route. */
    secondaryPane?: boolean;
    /** False when an embedded secondary pane is hidden/collapsed so its portaled popovers close (V2R1-P2-12). */
    paneActive?: boolean;
    projectTaskContext?: boolean;
    fullWidth?: boolean;
    emptyState?: React.ReactNode | ((appendDraft: (text: string) => void) => React.ReactNode);
    /** One-shot draft insertion from an embedded workspace action (e.g. Goal First context rollover); never auto-submits. */
    draftInsertRequest?: { sessionId: string; text: string; requestId: string };
    onDraftInsertConsumed?: (requestId: string) => void;
};

function ConversationDeleteRecovery({ session }: { session: Session }) {
    const router = useRouter();
    const { theme } = useUnistyles();
    const actions = useSessionQuickActions(session, { onAfterDelete: () => router.navigate('/') });
    return <Pressable testID="conversation-delete-retry" accessibilityRole="button" accessibilityLabel={t('common.delete')}
        disabled={actions.deletingSession} onPress={() => { void actions.confirmDeleteSession(); }}>
        <Text style={{ color: theme.colors.text }}>{t('common.delete')}</Text>
    </Pressable>;
}

/** Candidate ownership is used only to load/validate; never to route an executor. */
function conversationOwnerCandidates(sessions: Readonly<Record<string, Session>>, routeId: string): string[] {
    const candidates: string[] = [];
    for (const root of Object.values(sessions)) {
        if (!root.metadata?.conversationActiveSessionId) continue;
        const seen = new Set<string>();
        let id: string | undefined = root.metadata.conversationActiveSessionId;
        for (let count = 0; id && count < 1000 && !seen.has(id); count++) {
            if (id === routeId) { candidates.push(root.id); break; }
            seen.add(id);
            if (id === root.id) break;
            id = sessions[id]?.metadata?.continuationOfSessionId;
        }
    }
    return candidates;
}

function conversationViewRevision(routeId: string): string {
    const sessions = storage.getState().sessions;
    const requested = sessions[routeId];
    const hint = requested?.metadata?.conversationRootSessionId;
    const ownsRoot = requested?.metadata?.conversationActiveSessionId !== undefined;
    const needsInference = !hint && !ownsRoot && !!requested;
    const inferred = needsInference ? resolveConversationRootSessionId(sessions, routeId) : null;
    const directOwners = needsInference && !inferred
        ? conversationOwnerCandidates(sessions, routeId) : [];
    const rootId = hint ?? (ownsRoot ? routeId : inferred) ?? (directOwners.length === 1 ? directOwners[0] : routeId);
    const root = sessions[rootId];
    const parts: unknown[] = [routeId, rootId, directOwners, root?.metadataVersion,
        root?.metadata?.conversationActiveSessionId, root?.metadata?.conversationSwitch?.id, !!root?.metadata?.conversationDeletePlan];
    const seen = new Set<string>();
    let id: string | undefined = root?.metadata?.conversationActiveSessionId ?? rootId;
    for (let count = 0; id && count < 1000 && !seen.has(id); count++) {
        seen.add(id);
        const member: Session | undefined = sessions[id];
        parts.push([id, member?.metadataVersion, member?.metadata?.conversationRootSessionId,
            member?.metadata?.conversationActiveSessionId, member?.metadata?.continuationOfSessionId,
            member?.metadata?.machineId, member?.metadata?.path]);
        if (id === rootId) break;
        id = member?.metadata?.continuationOfSessionId;
    }
    return JSON.stringify(parts);
}

export const SessionView = React.memo((props: SessionViewProps) => {
    // Subscribe to this conversation's ownership revisions, including historical
    // members. The snapshot is a stable primitive, not a new account-wide map.
    const subscribe = React.useCallback((notify: () => void) => storage.subscribe?.(notify) ?? (() => {}), []);
    const snapshot = React.useCallback(() => conversationViewRevision(props.id), [props.id]);
    const revision = React.useSyncExternalStore(subscribe, snapshot, snapshot);
    const session = useSession(props.id);
    const stored = storage.getState().sessions;
    const requestedMap = session && stored[session.id] !== session ? { ...stored, [session.id]: session } : stored;
    const hint = session?.metadata?.conversationRootSessionId;
    const ownsRoot = session?.metadata?.conversationActiveSessionId !== undefined;
    const inferredRootId = !hint && !ownsRoot ? resolveConversationRootSessionId(requestedMap, props.id) : null;
    const directOwners = !hint && !ownsRoot && !inferredRootId
        ? conversationOwnerCandidates(requestedMap, props.id) : [];
    const rootId = hint ?? (ownsRoot ? props.id : inferredRootId) ?? (directOwners.length === 1 ? directOwners[0] : props.id);
    const draftAccount = getActiveAccountKey();
    const relayDraftStore = React.useMemo(() => createReplyRelayDraft(), [rootId, draftAccount]);
    const root = useSession(rootId);
    const targetId = root?.metadata?.conversationActiveSessionId ?? rootId;
    const target = useSession(targetId);
    let sessions = requestedMap;
    if (root && sessions[root.id] !== root) sessions = { ...sessions, [root.id]: root };
    if (target && sessions[target.id] !== target) sessions = { ...sessions, [target.id]: target };
    const currentId = resolveConversationSessionId(sessions, props.id);
    const committed = !!root?.metadata?.conversationActiveSessionId && targetId !== rootId;
    const chain = committed ? getConversationSessionChain(sessions, rootId) : null;
    const needsRepair = committed && (!currentId || target?.metadata?.conversationRootSessionId !== rootId
        || !!chain?.some(id => id !== rootId && sessions[id]?.metadata?.conversationRootSessionId !== rootId));
    const guardedConversation = committed || !!session?.metadata?.conversationRootSessionId || directOwners.length > 0
        || (!currentId && session?.id === props.id && hasConversationClaim(sessions, props.id));
    const [failed, setFailed] = React.useState(false);
    const [retry, setRetry] = React.useState(0);
    const [validation, setValidation] = React.useState<{ rootId: string; loading: boolean }>({ rootId: '', loading: false });
    const inFlight = React.useRef<string | null>(null);
    const generation = React.useRef(0);
    const handledRetry = React.useRef(0);
    const { theme } = useUnistyles();
    const isRouteFocused = useIsFocused();
    const {
        rightPanelAvailable: routeRightPanelAvailable,
        registerRightPanelSessionScope,
    } = useDesktopWorkspaceLayout();
    const effectiveId = currentId ?? props.id;
    React.useLayoutEffect(() => {
        if (props.embedded || !routeRightPanelAvailable || !registerRightPanelSessionScope) return;
        if (rootId === props.id && effectiveId === rootId) return;
        return registerRightPanelSessionScope({
            routeSessionId: props.id,
            sessionId: effectiveId,
            sessionRootId: rootId,
            focused: isRouteFocused,
        });
    }, [effectiveId, isRouteFocused, props.embedded, props.id, registerRightPanelSessionScope, rootId, routeRightPanelAvailable]);
    React.useEffect(() => () => { generation.current++; inFlight.current = null; }, [props.id]);
    React.useEffect(() => {
        const explicitRetry = handledRetry.current !== retry;
        const missing = [...new Set([!session ? props.id : '', !root ? rootId : '', !target ? targetId : ''])].filter(Boolean);
        if ((!needsRepair && missing.length === 0 && !explicitRetry) || inFlight.current === rootId) return;
        handledRetry.current = retry;
        const owner = ++generation.current;
        inFlight.current = rootId;
        setFailed(false);
        if (guardedConversation) setValidation({ rootId, loading: true });
        void (async () => {
            if (committed && (needsRepair || explicitRetry)) {
                await repairCommittedConversationMembership(rootId);
            } else {
                const ids = explicitRetry ? [...new Set([props.id, rootId, targetId])] : missing;
                for (const id of ids) {
                    const loaded = explicitRetry ? await sync.refreshConversationSession(id) : await sync.ensureSessionHydrated(id);
                    if (!loaded) throw new Error('missing-conversation-session');
                }
                const loadedRoot = storage.getState().sessions[rootId]?.metadata;
                if (loadedRoot?.conversationActiveSessionId && loadedRoot.conversationActiveSessionId !== rootId
                    && !loadedRoot.conversationSwitch) await repairCommittedConversationMembership(rootId);
            }
        })().catch(() => { if (generation.current === owner) setFailed(true); }).finally(() => {
            if (generation.current === owner) {
                const finalSessions = storage.getState().sessions;
                const finalActive = finalSessions[rootId]?.metadata?.conversationActiveSessionId;
                if (finalActive && finalActive !== rootId) {
                    const finalChain = getConversationSessionChain(finalSessions, rootId);
                    if (!resolveConversationSessionId(finalSessions, props.id) || !finalChain
                        || finalChain.some(id => id !== rootId && finalSessions[id]?.metadata?.conversationRootSessionId !== rootId)) setFailed(true);
                }
                // A real metadata event that invalidates the graph mid-flight
                // becomes an explicit Retry state, never an automatic query loop.
                inFlight.current = null;
                setValidation({ rootId, loading: false });
            }
        });
        // Own writes can change revision while the verification is in flight.
        // Keep that one operation alive; only route/unmount generation revokes it.
    }, [props.id, rootId, targetId, revision, needsRepair, committed, guardedConversation, Boolean(session), Boolean(root), Boolean(target), retry]);
    if (session && isRetiredSession(session)) return <Redirect href="/bots" />;
    const validating = validation.rootId === rootId && validation.loading;
    if (guardedConversation && (needsRepair || validating || !currentId)) return (
        <View testID={validating || (needsRepair && !failed) ? 'conversation-validating' : 'conversation-unavailable'} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
            {validating || (needsRepair && !failed) ? <ActivityIndicator /> : <Text style={{ color: theme.colors.text }}>{t('session.agentSwitchUnavailable')}</Text>}
            {root?.metadata?.conversationDeletePlan && <ConversationDeleteRecovery session={root} />}
            <Pressable accessibilityRole="button" accessibilityLabel={t('common.retry')} disabled={validating} onPress={() => setRetry(value => value + 1)}>
                <Text style={{ color: theme.colors.text }}>{t('common.retry')}</Text>
            </Pressable>
        </View>
    );
    const contentProps = { ...props, id: effectiveId, conversationRootId: rootId, conversationSessionIds: chain ?? [effectiveId] };
    return <ReplyRelayDraftContext.Provider value={relayDraftStore}><View testID={`session-route-${effectiveId}`} style={{ flex: 1 }}>
        <SubagentInspectorProvider sessionId={effectiveId}>
            {props.embedded ? <SessionViewContent key={effectiveId} {...contentProps} /> : <SessionFileWorkspaceProvider sessionId={effectiveId}><SessionViewContent key={effectiveId} {...contentProps} /></SessionFileWorkspaceProvider>}
        </SubagentInspectorProvider>
    </View></ReplyRelayDraftContext.Provider>;
});

type SessionViewContentProps = SessionViewProps & { conversationRootId: string; conversationSessionIds: readonly string[] };

const SessionViewContent = React.memo((props: SessionViewContentProps) => {
    const sessionId = props.id;
    const fileWorkspace = useFileWorkspace();
    const router = useRouter();
    const navigation = useNavigation();
    const isFocused = useIsFocused();
    const executionSession = useSession(sessionId);
    const conversationRoot = useSession(props.conversationRootId ?? executionSession?.metadata?.conversationRootSessionId ?? sessionId);
    const session = React.useMemo(() => executionSession?.metadata?.conversationRootSessionId && conversationRoot?.metadata
        ? { ...executionSession, metadata: { ...executionSession.metadata, summary: conversationRoot.metadata.summary } }
        : executionSession, [executionSession, conversationRoot?.metadata?.summary]);
    const { messages: cachedMessages, isLoaded: hasLoadedMessageCache, latestVerifiedOwnerEpoch } = useSessionMessages(sessionId);
    const isDataReady = useIsDataReady();
    const [retryGeneration, setRetryGeneration] = React.useState(0);
    const [sessionResolution, setSessionResolution] = React.useState<'loading' | 'retrying' | 'error' | 'ready' | 'not-found'>(
        'loading',
    );
    const { theme } = useUnistyles();
    const safeArea = useSafeAreaInsets();
    const isLandscape = useIsLandscape();
    const deviceType = useDeviceType();
    const taskConversation = !!props.embedded && !!props.projectTaskContext;
    const hideEmbeddedHeader = !!props.embedded && !!props.hideEmbeddedHeader;
    const showSessionHeader = !hideEmbeddedHeader && !taskConversation && !(isLandscape && deviceType === 'phone' && Platform.OS !== 'web');
    const headerHeight = useHeaderHeight();
    const isTablet = useIsTablet();
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const inTauri = isTauri();
    const isMacTauri = inTauri && typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
    const fileDiffsSidebarEnabled = useSetting('fileDiffsSidebar');
    const desktopSkinId = useLocalSetting('desktopSkinId');
    const dreamskin = Platform.OS === 'web' && isTablet && desktopSkinId !== 'default';
    const reducedTransparency = useReducedTransparency();
    const desktopPaneSurface = !dreamskin ? undefined
        : reducedTransparency ? theme.colors.desktopSkin.readingSolid : theme.colors.desktopSkin.readingWide;
    const [savedReadingWidth, setReadingWidth] = useLocalSettingMutable('desktopReadingWidth');
    const [previewReadingWidth, setPreviewReadingWidth] = React.useState<number | null>(null);
    const desktopReadingWidth = previewReadingWidth ?? savedReadingWidth;
    const sidebarOrganization = useSetting('sidebarOrganization');
    const updateSidebarOrganization = useSettingUpdater('sidebarOrganization');
    const sideChatRootId = props.conversationRootId ?? sessionId;
    const [rawExpandedSessionIds, setExpandedSessionIds] = useLocalSettingMutable('desktopSessionRightPanelExpanded');
    const expandedSessionIds = React.useMemo(
        () => (Array.isArray(rawExpandedSessionIds) ? rawExpandedSessionIds : []),
        [rawExpandedSessionIds],
    );
    const expandedSessionIdsRef = React.useRef(expandedSessionIds);
    React.useLayoutEffect(() => {
        expandedSessionIdsRef.current = expandedSessionIds;
    }, [expandedSessionIds]);
    const desktopRightPanelCollapsed = props.embedded
        ? true
        : isDesktopSessionRightPanelCollapsed(expandedSessionIds, sideChatRootId);
    const setDesktopRightPanelCollapsed = React.useCallback((collapsed: boolean) => {
        if (props.embedded) return;
        const latest = storage.getState().localSettings?.desktopSessionRightPanelExpanded;
        const base = Array.isArray(latest) ? latest : expandedSessionIdsRef.current;
        const next = updateDesktopSessionRightPanelExpanded(base, sideChatRootId, collapsed);
        if (next === base) return;
        expandedSessionIdsRef.current = next;
        setExpandedSessionIds(next);
    }, [props.embedded, setExpandedSessionIds, sideChatRootId]);
    const [desktopMainWidth, setDesktopMainWidth] = React.useState(0);
    const [desktopMainHeight, setDesktopMainHeight] = React.useState(0);
    const [workspaceRowWidth, setWorkspaceRowWidth] = React.useState(0);
    const [workspaceRowHeight, setWorkspaceRowHeight] = React.useState(0);
    const [orcaMainPaneRect, setOrcaMainPaneRect] = React.useState<MainPaneBodyRect | null>(null);
    const orcaMainPaneRectRef = React.useRef<MainPaneBodyRect | null>(null);
    orcaMainPaneRectRef.current = orcaMainPaneRect;
    const desktopMainRef = React.useRef<View>(null);
    const [rightDrawerOpen, setRightDrawerOpen] = React.useState(false);
    const [organizerOpen, setOrganizerOpen] = React.useState(false);
    const {
        leftVisible: desktopLeftSidebarVisible,
        leftWidth: desktopLeftSidebarWidth,
        rightPanelAvailable: layoutRightPanelAvailable,
        rightExpandedWidth: layoutRightPanelExpandedWidth,
        rightWidth: layoutRightPanelWidth,
        setWideRightPanel: setLayoutWideRightPanel,
        toggleRightSidebar: toggleLayoutRightSidebar,
    } = useDesktopWorkspaceLayout();
    const sessionComposerHandleRef = React.useRef<ChatComposerHandle | null>(null);
    const roleConfigurationReturn = useRoleConfigurationReturn({ machineId: session?.metadata?.machineId, sessionId: session?.metadata?.conversationRootSessionId ?? sessionId, enabled: isFocused && !props.embedded, beforeReturn: () => sessionComposerHandleRef.current?.flushDraft() });
    const [routeOwner, setRouteOwner] = React.useState<SessionRouteOwner | null>(null);
    const hasOpenedSession = React.useRef(false);
    const subagentInspector = useSubagentInspector();
    const subagentSelection = subagentInspector?.selection ?? null;
    const roleDetailOpen = subagentSelection?.kind === 'role-detail';
    const delegationSessionRef = React.useRef(sessionId);
    delegationSessionRef.current = sessionId;
    const composeDelegation = React.useCallback((text: string) => {
        if (delegationSessionRef.current !== sessionId || storage.getState().sessions[sessionId]?.metadata?.capabilities?.delegation !== 1) return;
        subagentInspector?.close({ restoreFocus: false });
        const composer = sessionComposerHandleRef.current;
        if (!composer) return;
        const sub = composer.getSubmission();
        const nextText = sub.rawText.trim() ? `${sub.rawText}\n\n${text}` : text;
        composer.setMessage(nextText, { literal: sub.literalDraft, references: sub.references });
    }, [sessionId, subagentInspector]);

    // Secondary pane acquires strictly ONE lease per focused mount (decoupled from retryGeneration)
    // so retries never stack stream subscriptions or leak cache pins (R2-P2-5).
    const secondaryLeaseRef = React.useRef<{ sessionId: string; lease: symbol; release: () => void } | null>(null);
    React.useEffect(() => {
        if (!props.secondaryPane || !isFocused) return;
        const acquired = sync.acquireSecondarySession(sessionId);
        const entry = { sessionId, ...acquired };
        secondaryLeaseRef.current = entry;
        return () => {
            if (secondaryLeaseRef.current === entry) secondaryLeaseRef.current = null;
            acquired.release();
        };
    }, [sessionId, props.secondaryPane, isFocused]);

    React.useEffect(() => {
        // Transparent desktop modals retain the conversation underneath. Only
        // the focused route owns synchronization; returning reacquires a fresh
        // owner without discarding the retained chat, scroll position or draft.
        if (!isFocused) return;
        let cancelled = false;
        let retryTimer: ReturnType<typeof setTimeout> | undefined;
        const delays = [100, 250, 500];

        if (props.secondaryPane) {
            setRouteOwner(null);
            setSessionResolution('loading');
            const lease = secondaryLeaseRef.current?.sessionId === sessionId ? secondaryLeaseRef.current.lease : null;
            if (!lease) return;
            const openSecondary = (index: number) => {
                void sync.hydrateSecondarySession(sessionId, lease).then((resolution) => {
                    if (cancelled || resolution === 'cancelled') return;
                    if (resolution === 'ready') hasOpenedSession.current = true;
                    setSessionResolution(resolution);
                }).catch(() => {
                    if (cancelled) return;
                    if (index === delays.length) {
                        setSessionResolution('error');
                        return;
                    }
                    setSessionResolution('retrying');
                    retryTimer = setTimeout(() => openSecondary(index + 1), delays[index]);
                });
            };
            openSecondary(0);
            return () => {
                cancelled = true;
                if (retryTimer) clearTimeout(retryTimer);
            };
        }

        // The very first successful connection after an offline launch does
        // not fire onReconnected. Listen to the transport edge for this focused
        // route only. A connection is a reason to retry, never proof of success.
        let connected = storage.getState().socketStatus === 'connected';
        let connectionChanged = false;
        let waitingForConnection = false;
        const recover = () => {
            waitingForConnection = false;
            setSessionResolution('retrying');
            attempt(0, true);
        };
        const unsubscribe = Platform.OS === 'web' ? undefined : storage.subscribe(() => {
            const next = storage.getState().socketStatus === 'connected';
            if (cancelled || connected === next) return;
            connected = next;
            if (!connected) return;
            connectionChanged = true;
            // Finish notifying the store before a new owner writes to it.
            if (waitingForConnection) void Promise.resolve().then(() => {
                if (!cancelled && waitingForConnection && connected) recover();
            });
        });

        let opening: ReturnType<typeof sync.openSession> | undefined;
        let owner: SessionRouteOwner | undefined;
        setSessionResolution('loading');
        const attempt = (index: number, recovering = false): void => {
            connectionChanged = false;
            owner = sync.beginSessionRoute(sessionId);
            setRouteOwner(owner);
            const initialPosition = Platform.OS === 'web' && !hasOpenedSession.current
                && owner.initialPosition === 'latest' ? 'latest' as const : undefined;
            opening = sync.openSession(sessionId, owner, {
                ...(recovering || index > 0 || retryGeneration > 0 ? { retry: true } : {}),
                ...(initialPosition ? { initialPosition } : {}),
            });
            void opening.then((resolution) => {
                if (cancelled) return;
                if (resolution === 'ready') hasOpenedSession.current = true;
                setSessionResolution(resolution);
            }).catch((error: unknown) => {
                if (cancelled) return;
                // The socket can be usable before HTTP is. Give a transient
                // recovery failure the same finite budget as the initial open.
                const retryable = !(error instanceof SessionRouteCoordinationError)
                    && !(error instanceof SessionRouteAbandonedError)
                    && (!(error instanceof SessionRequestError) || error.retryable);
                if ((recovering && (!connected || !retryable))
                    || error instanceof SessionRouteCoordinationError || index === delays.length) {
                    if (owner) sync.leaveSessionRoute(owner);
                    waitingForConnection = retryable;
                    // The last offline request can reject just after connect.
                    if (waitingForConnection && connectionChanged && connected) {
                        recover();
                        return;
                    }
                    setSessionResolution('error');
                    return;
                }
                // Keep this owner reserved across the bounded retry delay.
                // beginSessionRoute() replaces it synchronously on the next
                // attempt, preventing background account sync from taking the
                // cold-route network lane in the owner-less gap.
                setSessionResolution('retrying');
                retryTimer = setTimeout(() => {
                    if (cancelled) return;
                    if (recovering && !connected) {
                        if (owner) sync.leaveSessionRoute(owner);
                        waitingForConnection = true;
                        setSessionResolution('error');
                        return;
                    }
                    attempt(index + 1, recovering);
                }, delays[index]);
            });
        };
        attempt(0);
        return () => {
            cancelled = true;
            unsubscribe?.();
            if (retryTimer) clearTimeout(retryTimer);
            if (owner) sync.leaveSessionRoute(owner);
        };
        // `session` intentionally is not a dependency: hydration inserts the
        // target into the store before its concurrently-started message page
        // completes, and restarting here would abandon that valid first load.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionId, retryGeneration, isFocused, props.secondaryPane]);

    const hadSession = React.useRef(!!session);
    React.useEffect(() => {
        if (session) hadSession.current = true;
        // This content is keyed by sessionId. Once hydrated, losing its store
        // entry is a terminal removal, not another initial load. The opening
        // promise may already have resolved before a background tombstone lands.
        else if (hadSession.current) setSessionResolution('not-found');
    }, [session]);

    React.useEffect(() => {
        markSessionCriticalPathAppStage('web.route.mounted');
    }, [sessionId]);

    // The capability hub is a first-class desktop panel. File browsing is an
    // optional mode inside that same panel instead of a separate fourth column.
    const desktopRightPanelAvailable = layoutRightPanelAvailable && isDataReady && !!session;
    const widthRightPanelMode = getResponsiveRightPanelMode(windowWidth);
    const responsiveRightPanelMode = desktopRightPanelAvailable
        ? 'persistent'
        : widthRightPanelMode === 'edge-handle'
            ? 'edge-handle'
            : 'drawer-toggle';
    const compactRightDrawerAvailable = !desktopRightPanelAvailable && isDataReady && !!session;
    const canRenderCachedSession = session?.id === sessionId
        && (hasLoadedMessageCache || cachedMessages.length > 0)
        // Native can paint the matching cache on the first render. Route
        // promotion, reading state and synchronization still require an owner.
        && (props.secondaryPane || routeOwner?.sessionId === sessionId
            || (Platform.OS !== 'web' && isFocused && !routeOwner && isDataReady))
        && sessionResolution !== 'not-found';
    const verifiedRouteOwnerEpoch = sessionResolution === 'ready'
        && routeOwner?.sessionId === sessionId
        && latestVerifiedOwnerEpoch === routeOwner.ownerEpoch
        ? routeOwner.ownerEpoch
        : null;
    const paintOwnerEpoch = routeOwner?.sessionId === sessionId
        && session?.id === sessionId
        && (sessionResolution === 'loading' || sessionResolution === 'ready')
        && (canRenderCachedSession || sessionResolution === 'ready')
        ? routeOwner.ownerEpoch
        : null;
    const paintedSessionId = React.useRef<string | null>(null);
    React.useEffect(() => {
        if (paintOwnerEpoch === null || paintedSessionId.current === sessionId
            || Platform.OS !== 'web' || typeof requestAnimationFrame !== 'function') return;
        let cancelled = false;
        const frame = requestAnimationFrame(() => {
            // Validation can release this owner before React replaces the
            // cached route tree or runs this effect's cleanup.
            if (cancelled || !routeOwner || !sync.isSessionRouteOwner(routeOwner)) return;
            paintedSessionId.current = sessionId;
            markSessionCriticalPathAppStage('web.session.route_painted');
        });
        return () => { cancelled = true; cancelAnimationFrame(frame); };
    }, [sessionId, paintOwnerEpoch, routeOwner]);
    const canShowFilePanel = desktopRightPanelAvailable && (fileDiffsSidebarEnabled || !!fileWorkspace?.enabled);
    const directMotionProject = Platform.OS === 'web' && fileWorkspace?.motionProjectRequest?.sessionId === sessionId
        ? fileWorkspace.motionProjectRequest : undefined;
    const directMotionRef = React.useRef<MotionWorkbenchHandle | null>(null);
    const [motionChatCollapsed, setMotionChatCollapsed] = React.useState<boolean>();
    const [motionChatWidth, setMotionChatWidth] = React.useState<number>();
    React.useEffect(() => { setMotionChatCollapsed(undefined); setMotionChatWidth(undefined); }, [directMotionProject?.sessionId, directMotionProject?.projectPath]);
    const desktopMotionWorkspace = !!directMotionProject && desktopRightPanelAvailable && !props.embedded;
    const fileWorkspaceOpen = !directMotionProject && !!fileWorkspace?.enabled && fileWorkspace.snapshot.open;
    const activeDirectMotion = React.useRef(directMotionProject);
    activeDirectMotion.current = directMotionProject;
    const closeDirectMotionProject = React.useCallback(async () => {
        const closingRequest = activeDirectMotion.current;
        try {
            await directMotionRef.current?.cancelStartup?.();
            if (activeDirectMotion.current !== closingRequest) return false;
            fileWorkspace?.closeMotionProject?.();
            return true;
        } catch (error) {
            Modal.alert(t('motionWorkbench.title'), error instanceof Error ? error.message : String(error));
            return false;
        }
    }, [fileWorkspace?.closeMotionProject]);
    React.useEffect(() => {
        if (!directMotionProject) return;
        return fileWorkspace?.registerMotionLeaveGuard?.(
            () => directMotionRef.current?.prepareClose() ?? Promise.resolve(true),
            () => directMotionRef.current?.cancelStartup?.(),
        );
    }, [directMotionProject?.id, directMotionProject?.projectPath, fileWorkspace?.registerMotionLeaveGuard]);
    const desktopRightPanelPresentation = getDesktopRightPanelPresentation({
        available: desktopRightPanelAvailable,
        collapsed: roleDetailOpen ? false : desktopRightPanelCollapsed,
    });
    const showDesktopRightPanel = !props.embedded && desktopRightPanelPresentation === 'expanded' && (!directMotionProject || !!subagentSelection);

    React.useEffect(() => {
        if (responsiveRightPanelMode === 'persistent' || !isDataReady || !session) {
            setRightDrawerOpen(false);
        }
    }, [isDataReady, responsiveRightPanelMode, session]);
    React.useEffect(() => {
        if (directMotionProject && !desktopRightPanelAvailable) setRightDrawerOpen(true);
    }, [directMotionProject, desktopRightPanelAvailable]);

    const rightPanelWidth = desktopRightPanelAvailable
        ? Math.max(layoutRightPanelWidth, layoutRightPanelExpandedWidth)
        : 0;
    const motionLayout = getMotionWorkspaceLayout(
        Math.max(0, (workspaceRowWidth || windowWidth - (desktopLeftSidebarVisible ? desktopLeftSidebarWidth : 0)) - (showDesktopRightPanel ? rightPanelWidth : 0)),
        motionChatWidth ?? (fileWorkspace?.chatWidthCustomized ? fileWorkspace.chatWidth : 430),
        motionChatCollapsed,
    );
    const workspaceChatWidth = desktopMotionWorkspace ? motionLayout.chatWidth : getWorkspaceChatWidth(fileWorkspace?.chatWidth ?? 430, workspaceRowWidth, showDesktopRightPanel ? rightPanelWidth : 0);
    const workspaceChatMaximumWidth = desktopMotionWorkspace ? motionLayout.chatMaximumWidth : getWorkspaceChatMaximumWidth(workspaceRowWidth, showDesktopRightPanel ? rightPanelWidth : 0);

    // Animate diff sidebar width.
    //
    // On web we snap the value (duration: 0). The animated `width` change
    // triggers a flex-row reflow on every frame, which in turn re-measures
    // the entire chat tree (FlatList rows, message blocks). At ~60fps that
    // grinds to ~15fps on dev builds. Snapping skips the layout thrash —
    // the chat reflows once instead of 60 times. Native keeps the smooth
    // animation because it runs on Reanimated's UI thread.
    const rightPanelAnim = useSharedValue(showDesktopRightPanel ? 1 : 0);
    React.useEffect(() => {
        rightPanelAnim.value = withTiming(showDesktopRightPanel ? 1 : 0, {
            duration: Platform.OS === 'web' ? 0 : 250,
            easing: Easing.out(Easing.cubic),
        });
    }, [showDesktopRightPanel]);
    const animatedRightPanelStyle = useAnimatedStyle(() => ({
        width: rightPanelAnim.value * rightPanelWidth,
        opacity: Platform.OS === 'web' ? 1 : rightPanelAnim.value,
    }), [rightPanelWidth]);

    const [sidebarMode, setSidebarMode] = React.useState<SidebarMode>(fileWorkspace?.enabled ? 'allFiles' : 'changes');
    React.useEffect(() => {
        if (fileWorkspace?.enabled && fileWorkspace.snapshot.open) { setDesktopPanelMode('files'); setSidebarMode('allFiles'); }
    }, [fileWorkspace?.enabled, fileWorkspace?.snapshot.open]);
    const [desktopPanelMode, setDesktopPanelMode] = React.useState<'workflow' | 'capabilities' | 'files' | 'sideChat'>('capabilities');
    const sessionWorkflowRun = session?.metadata?.workflowRunV1;
    const hasSessionWorkflow = Boolean(sessionWorkflowRun);
    const isStewardBot = Boolean(session && isStewardBotSession(session));
    const autoExpandedBotRightPanelRef = React.useRef<string | null>(null);
    React.useEffect(() => {
        if (props.embedded || !isFocused || !isStewardBot || !session || !desktopRightPanelAvailable) return;
        if (autoExpandedBotRightPanelRef.current === session.id) return;
        autoExpandedBotRightPanelRef.current = session.id;
        if (desktopRightPanelCollapsed) {
            setDesktopRightPanelCollapsed(false);
        }
        setDesktopPanelMode(current => (current === 'capabilities' ? current : 'capabilities'));
    }, [
        props.embedded,
        isFocused,
        isStewardBot,
        session?.id,
        desktopRightPanelAvailable,
        desktopRightPanelCollapsed,
        setDesktopRightPanelCollapsed,
    ]);
    const isSideChatSourceSupported = React.useMemo(() => {
        const meta = session?.metadata;
        if (!meta?.machineId || !meta.path) return false;
        if (!resolvePortableForkAgent(meta.flavor)) return false;
        try {
            assertPortableContextSourceScope(meta);
            return true;
        } catch {
            return false;
        }
    }, [session?.metadata]);
    const canShowSideChatPanel = Platform.OS === 'web' && desktopRightPanelAvailable && !props.embedded && isSideChatSourceSupported;
    const sideChatMaximized = useSideChatWorkspaceStore(state => Boolean(state.workspaces[sideChatRootId]?.maximized));
    const canRouteSubagentToSplitStage = Platform.OS === 'web'
        && canShowSideChatPanel
        && Boolean(session)
        && !fileWorkspaceOpen
        && !desktopMotionWorkspace;
    const orcaSplitStageCanOwnStage = canRouteSubagentToSplitStage
        && !subagentSelection;
    const sideChatMaximizedActive = showDesktopRightPanel
        && canShowSideChatPanel
        && sideChatMaximized
        && (orcaSplitStageCanOwnStage || desktopPanelMode === 'sideChat');
    const dictatingSideTabIds = useDictatingSplitTabIds(sideChatRootId);
    const hasDictatingSideTab = dictatingSideTabIds.size > 0;
    const orcaSplitStageActive = orcaSplitStageCanOwnStage && showDesktopRightPanel;
    const fusedMainSplitEntry = orcaSplitStageCanOwnStage;
    // Retain SideChatSplitStage mounted hidden ONLY if it was already mounted while a side tab is
    // finalizing voice dictation across FileWorkspace / Motion / panel switches so ASR final text is never cancelled (V3R3-P1-2).
    const orcaStageWasMountedRef = React.useRef(false);
    const orcaSplitStageMounted = orcaSplitStageCanOwnStage || (
        orcaStageWasMountedRef.current && Platform.OS === 'web' && canShowSideChatPanel && Boolean(session) && hasDictatingSideTab
    );
    orcaStageWasMountedRef.current = orcaSplitStageMounted;
    const mainWheelForwarderRef = React.useRef<((event: WheelEvent) => void) | null>(null);
    const [hasMainWheelForwarder, setHasMainWheelForwarder] = React.useState(false);
    const registerMainWheelForwarder = React.useCallback((forwarder: ((event: WheelEvent) => void) | null) => {
        mainWheelForwarderRef.current = forwarder;
        setHasMainWheelForwarder(Boolean(forwarder));
    }, []);
    const handleOrcaMainScrollOffsetChange = React.useCallback((offsetX: number) => {
        if (Platform.OS !== 'web') return;
        const el = desktopMainRef.current as unknown as HTMLElement | null;
        if (el?.style) {
            el.style.transform = offsetX === 0 ? '' : `translate3d(${-offsetX}px, 0, 0)`;
        }
    }, []);
    React.useEffect(() => {
        if (!orcaSplitStageActive) {
            setOrcaMainPaneRect(null);
            handleOrcaMainScrollOffsetChange(0);
        }
    }, [handleOrcaMainScrollOffsetChange, orcaSplitStageActive]);
    const handleOrcaMainPaneRectChange = React.useCallback((rect: MainPaneBodyRect) => {
        setOrcaMainPaneRect(rect);
        if (rect.visible && rect.width > 0) {
            setDesktopMainWidth(current => (current === rect.width ? current : rect.width));
        }
        if (rect.visible && rect.height > 0) {
            setDesktopMainHeight(current => (current === rect.height ? current : rect.height));
        }
    }, []);
    // Track pointer & keyboard focus inside externally rendered Main Chat so clicking the
    // Main transcript or tabbing into Main updates `focusedPaneId` and disarms Launcher shortcuts (V3R1-P2-7).
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !orcaSplitStageActive) return;
        const el = desktopMainRef.current as unknown as HTMLElement | null;
        if (!el || typeof el.addEventListener !== 'function') return;
        const focusMainPane = () => {
            const store = useSideChatWorkspaceStore.getState();
            const ws = store.workspaces[sideChatRootId];
            const paneId = orcaMainPaneRectRef.current?.paneId
                ?? (ws ? findPaneByTabId(ws.layout, MAIN_SESSION_TAB_ID)?.id : undefined);
            if (paneId) {
                // Focus-only action so clicking/focusing Main never rewrites any pane's activeTabId (V3R2-P2-1).
                store.focusPane(sideChatRootId, paneId);
            }
        };
        el.addEventListener('pointerdown', focusMainPane, true);
        el.addEventListener('focusin', focusMainPane, true);
        return () => {
            el.removeEventListener('pointerdown', focusMainPane, true);
            el.removeEventListener('focusin', focusMainPane, true);
        };
    }, [orcaSplitStageActive, sideChatRootId]);
    // Only attach a non-passive wheel listener to Main Chat when strip mode actually registers a forwarder
    // (avoiding main-thread scroll-blocking overhead in grid mode or when no strip overflow exists).
    React.useEffect(() => {
        if (Platform.OS !== 'web' || !orcaSplitStageActive || !hasMainWheelForwarder) return;
        const el = desktopMainRef.current as unknown as HTMLElement | null;
        if (!el || typeof el.addEventListener !== 'function') return;
        const forwardWheel = (event: WheelEvent) => {
            mainWheelForwarderRef.current?.(event);
        };
        el.addEventListener('wheel', forwardWheel, { passive: false });
        return () => {
            el.removeEventListener('wheel', forwardWheel);
        };
    }, [hasMainWheelForwarder, orcaSplitStageActive]);
    React.useEffect(() => {
        if (props.embedded) return;
        const active = showDesktopRightPanel && desktopPanelMode === 'sideChat' && canShowSideChatPanel && !orcaSplitStageCanOwnStage;
        setLayoutWideRightPanel?.(active);
        return () => {
            setLayoutWideRightPanel?.(false);
        };
    }, [canShowSideChatPanel, desktopPanelMode, orcaSplitStageCanOwnStage, props.embedded, setLayoutWideRightPanel, showDesktopRightPanel]);
    const handledFileRequest = React.useRef<string | null>(null);
    React.useEffect(() => {
        const request = props.fileOpenRequest;
        if (!isFocused || !request || !fileWorkspace?.enabled || !fileWorkspace.root) return;
        const key = `${sessionId}:${request.requestId}`;
        if (handledFileRequest.current === key) return;
        handledFileRequest.current = key;
        void fileWorkspace.openReference(request.path);
    }, [isFocused, sessionId, props.fileOpenRequest?.requestId, props.fileOpenRequest?.path, fileWorkspace?.enabled, fileWorkspace?.root]);
    const revealedFileRequest = React.useRef(0);
    React.useEffect(() => {
        if (props.embedded || !isFocused || !fileWorkspace?.enabled || !fileWorkspace.openRequestId || revealedFileRequest.current === fileWorkspace.openRequestId) return;
        revealedFileRequest.current = fileWorkspace.openRequestId;
        subagentInspector?.close();
        setDesktopPanelMode('files');
        setSidebarMode('allFiles');
        setDesktopRightPanelCollapsed(false);
    }, [isFocused, props.embedded, fileWorkspace?.enabled, fileWorkspace?.openRequestId, setDesktopRightPanelCollapsed]);
    const navigateToTaskSession = useNavigateToSession();
    const goalParentSessionId = session?.metadata?.goalBoard?.parentSessionId;
    const ownSideChatMeta = React.useMemo(
        () => (props.embedded ? null : (getSideChatMetadata(conversationRoot?.metadata) ?? getSideChatMetadata(session?.metadata))),
        [conversationRoot?.metadata, props.embedded, session?.metadata],
    );
    const sideChatParentInfo = useSideChatParentInfo(ownSideChatMeta, !props.embedded && !goalParentSessionId);
    const linkedSideChatSummary = useLinkedSideChatSummary(sideChatRootId, props.conversationSessionIds, canShowSideChatPanel);

    React.useEffect(() => {
        if (isFocused && !hasSessionWorkflow && desktopPanelMode === 'workflow') {
            setDesktopPanelMode('capabilities');
        }
        if (isFocused && !canShowFilePanel && desktopPanelMode === 'files') {
            setDesktopPanelMode('capabilities');
        }
        if (isFocused && !canShowSideChatPanel && desktopPanelMode === 'sideChat') {
            setDesktopPanelMode('capabilities');
        }
    }, [canShowFilePanel, canShowSideChatPanel, desktopPanelMode, hasSessionWorkflow, isFocused]);

    const buildMainSideChatDraftDefaults = React.useCallback(() => {
        const flavor = resolvePortableForkAgent(session?.metadata?.flavor) ?? 'claude';
        const parentMagpie = flavor === 'codex' && session?.metadata?.codexMagpieConnection === true
            ? (session?.modelMode ?? session?.metadata?.currentModelCode ?? null)
            : null;
        return {
            agent: flavor,
            modelMode: session?.modelMode ?? session?.metadata?.currentModelCode ?? null,
            effortLevel: session?.effortLevel ?? session?.metadata?.currentThoughtLevelCode ?? null,
            fastMode: session?.fastMode ?? false,
            ...(flavor === 'codex'
                ? (parentMagpie
                    ? { magpieModel: parentMagpie, expectedCodexAccountProfileId: null }
                    : { expectedCodexAccountProfileId: session?.metadata?.codexAccountProfileId ?? null })
                : {}),
            title: t('sideChat.tabTitle'),
        };
    }, [session]);

    const expandRightPanelForSideChat = React.useCallback(() => {
        setDesktopRightPanelCollapsed(false);
    }, [setDesktopRightPanelCollapsed]);

    const subagentSplitSignature = useSideChatWorkspaceStore(state => {
        if (!canShowSideChatPanel || !orcaSplitStageActive) return '';
        const ws = state.workspaces[sideChatRootId];
        if (!ws || ws.tabs.length === 0) return '';
        const visibleTabIds = ws.maximizedPaneId
            ? new Set(findPaneById(ws.layout, ws.maximizedPaneId)?.tabIds ?? [])
            : null;
        const keys: string[] = [];
        for (const tab of ws.tabs) {
            if (visibleTabIds && !visibleTabIds.has(tab.id)) continue;
            if (tab.kind === 'delegated-task') keys.push(subagentSplitKey('delegated-task', tab.taskId));
            else if (tab.kind === 'subagent') keys.push(subagentSplitKey('native', tab.activityId));
        }
        if (keys.length === 0) return '';
        const activeFocusPaneId = ws.maximizedPaneId ?? ws.focusedPaneId;
        const focusedPane = findPaneById(ws.layout, activeFocusPaneId);
        const focusedTab = focusedPane?.activeTabId ? ws.tabs.find(t => t.id === focusedPane.activeTabId) : null;
        const focusedKey = focusedTab?.kind === 'delegated-task'
            ? subagentSplitKey('delegated-task', focusedTab.taskId)
            : focusedTab?.kind === 'subagent'
                ? subagentSplitKey('native', focusedTab.activityId)
                : '';
        return `${focusedKey}|${keys.join(',')}`;
    });

    const orcaStageSizeRef = React.useRef({ width: 0, height: 0 });
    orcaStageSizeRef.current = {
        width: workspaceRowWidth || Math.max(0, windowWidth - (desktopLeftSidebarVisible ? desktopLeftSidebarWidth : 0)),
        height: workspaceRowHeight || windowHeight,
    };

    const openSubagentInSplitStage = React.useCallback((nextSelection: SubagentInspectorSelection): boolean => {
        if (!canRouteSubagentToSplitStage) return false;
        if (nextSelection.kind === 'agent-roles' || nextSelection.kind === 'role-detail') return false;
        const store = useSideChatWorkspaceStore.getState();
        const { width, height } = orcaStageSizeRef.current;
        if (nextSelection.kind === 'delegated-task') {
            store.openDelegatedTaskTab(
                sideChatRootId,
                {
                    taskId: nextSelection.id,
                    parentSessionId: nextSelection.parentSessionId ?? sessionId,
                    title: nextSelection.title || nextSelection.id,
                },
                { stageWidth: width, stageHeight: height },
            );
        } else {
            store.openSubagentTab(
                sideChatRootId,
                {
                    activityId: nextSelection.id,
                    parentSessionId: nextSelection.parentSessionId ?? sessionId,
                    title: nextSelection.title || nextSelection.id,
                    ...(nextSelection.provider ? { provider: nextSelection.provider } : {}),
                },
                { stageWidth: width, stageHeight: height },
            );
        }
        setDesktopPanelMode('sideChat');
        expandRightPanelForSideChat();
        return true;
    }, [canRouteSubagentToSplitStage, expandRightPanelForSideChat, sessionId, sideChatRootId]);

    const tileSubagentsInSplitStage = React.useCallback((selections: readonly SubagentInspectorSelection[]): boolean => {
        if (!canRouteSubagentToSplitStage) return false;
        const descriptors: SideChatSubagentOpenDescriptor[] = [];
        for (const item of selections) {
            if (item.kind === 'agent-roles' || item.kind === 'role-detail') continue;
            if (item.kind === 'delegated-task') {
                descriptors.push({
                    kind: 'delegated-task',
                    taskId: item.id,
                    parentSessionId: item.parentSessionId ?? sessionId,
                    title: item.title || item.id,
                });
            } else {
                descriptors.push({
                    kind: 'subagent',
                    activityId: item.id,
                    parentSessionId: item.parentSessionId ?? sessionId,
                    title: item.title || item.id,
                    ...(item.provider ? { provider: item.provider } : {}),
                });
            }
        }
        if (descriptors.length === 0) return false;
        // 2×2 subagent tiling requires free 2D grid mode rather than single-row horizontal strip.
        if (getSplitStripLayoutMode() === 'strip') {
            setSplitStripLayoutMode('grid');
        }
        const { width, height } = orcaStageSizeRef.current;
        useSideChatWorkspaceStore.getState().tileSubagentsInStage(
            sideChatRootId,
            descriptors,
            { stageWidth: width, stageHeight: height },
        );
        setDesktopPanelMode('sideChat');
        expandRightPanelForSideChat();
        return true;
    }, [canRouteSubagentToSplitStage, expandRightPanelForSideChat, sessionId, sideChatRootId]);

    const openSubagentInSplitStageRef = React.useRef(openSubagentInSplitStage);
    openSubagentInSplitStageRef.current = openSubagentInSplitStage;
    const tileSubagentsInSplitStageRef = React.useRef(tileSubagentsInSplitStage);
    tileSubagentsInSplitStageRef.current = tileSubagentsInSplitStage;
    const setSubagentSplitBridgeRef = React.useRef(subagentInspector?.setSplitBridge);
    setSubagentSplitBridgeRef.current = subagentInspector?.setSplitBridge;

    React.useEffect(() => {
        const setBridge = subagentInspector?.setSplitBridge;
        if (!setBridge) return;
        if (!canRouteSubagentToSplitStage) {
            setBridge(null);
            return;
        }
        const [focusedPart, openPart] = subagentSplitSignature.split('|');
        const openSplitKeys = new Set<string>(openPart ? openPart.split(',').filter(Boolean) : []);
        const focusedSplitKey = focusedPart || null;
        setBridge({
            open: (sel) => openSubagentInSplitStageRef.current(sel),
            openAll: (items) => tileSubagentsInSplitStageRef.current(items),
            openSplitKeys,
            focusedSplitKey,
        });
    }, [
        canRouteSubagentToSplitStage,
        subagentInspector?.setSplitBridge,
        subagentSplitSignature,
    ]);

    React.useEffect(() => () => {
        setSubagentSplitBridgeRef.current?.(null);
    }, []);

    const openSideChatPanel = React.useCallback((): boolean => {
        if (!canShowSideChatPanel) return false;
        subagentInspector?.close();
        setDesktopPanelMode('sideChat');
        expandRightPanelForSideChat();
        return true;
    }, [canShowSideChatPanel, expandRightPanelForSideChat, subagentInspector]);

    const openOneClickSidebar = React.useCallback((direction: 'horizontal' | 'vertical') => {
        if (!canShowSideChatPanel || !session) return;
        const store = useSideChatWorkspaceStore.getState();
        const sessions = storage.getState().sessions;
        const tombstones = new Set<string>();
        for (const entry of Object.values(sessions)) {
            if (isSessionArchived(entry) || Boolean(entry.metadata?.conversationDeletePlan)) {
                tombstones.add(entry.id);
            }
        }
        const resolver = createConversationSessionResolver(sessions);
        const linked = listSessionSideChats(sessions, sideChatRootId, props.conversationSessionIds, { resolver });
        store.syncPersistedSideChats(sideChatRootId, linked, t('sideChat.openPanel'), { tombstonedSessionIds: tombstones });
        // Reopening a collapsed bottom pane must not stack a new draft above it.
        const layout = useSideChatWorkspaceStore.getState().workspaces[sideChatRootId]?.layout;
        const hasBottomPane = layout?.type === 'split' && layout.direction === 'vertical'
            && findPaneByTabId(layout.first, MAIN_SESSION_TAB_ID) !== null;
        const createdDraft = store.ensureDefaultSidePane(sideChatRootId, buildMainSideChatDraftDefaults(), {
            direction,
            forceNewSplit: direction === 'vertical' && !hasBottomPane,
        });
        subagentInspector?.close();
        setDesktopPanelMode('sideChat');
        expandRightPanelForSideChat();
        return createdDraft;
    }, [
        buildMainSideChatDraftDefaults,
        canShowSideChatPanel,
        expandRightPanelForSideChat,
        props.conversationSessionIds,
        session,
        sideChatRootId,
        subagentInspector,
    ]);

    const canOpenStewardSideChat = orcaSplitStageCanOwnStage;
    const openStewardSideChat = React.useCallback((prefillText?: string): boolean => {
        if (!canOpenStewardSideChat || !canShowSideChatPanel || !session) return false;
        const draft = openOneClickSidebar('horizontal');
        const trimmed = prefillText?.trim();
        if (!trimmed) return true;
        const store = useSideChatWorkspaceStore.getState();
        let targetDraft = draft && !draft.draftText.trim() ? draft : null;
        if (!targetDraft) {
            targetDraft = store.openNewDraft(sideChatRootId, buildMainSideChatDraftDefaults());
        }
        if (!targetDraft) return false;
        store.updateDraft(sideChatRootId, targetDraft.id, { draftText: trimmed });
        return true;
    }, [buildMainSideChatDraftDefaults, canOpenStewardSideChat, canShowSideChatPanel, openOneClickSidebar, session, sideChatRootId]);

    const openWatchedSessionInSplit = React.useCallback((targetSessionId: string): boolean => {
        if (!canShowSideChatPanel) return false;
        const sessions = storage.getState().sessions;
        const rootId = resolveConversationRootSessionId(sessions, targetSessionId) ?? targetSessionId;
        const activeId = resolveConversationSessionId(sessions, rootId) ?? rootId;
        if (rootId === sideChatRootId || activeId === sideChatRootId) return false;
        const root = sessions[rootId];
        const active = sessions[activeId] ?? root;
        if (!root || !active) return false;
        if (
            isRetiredSession(root)
            || isRetiredSession(active)
            || isSessionArchived(root)
            || isSessionArchived(active)
            || Boolean(root.metadata?.conversationDeletePlan)
            || Boolean(active.metadata?.conversationDeletePlan)
            || isProjectSessionDeleted(root.id)
            || isProjectSessionDeleted(active.id)
        ) {
            return false;
        }
        const projectedTarget = active.id === root.id
            ? root
            : {
                ...active,
                id: root.id,
                metadata: active.metadata
                    ? {
                        ...active.metadata,
                        summary: root.metadata?.summary ?? active.metadata.summary,
                        ...(root.metadata?.name && !active.metadata.name ? { name: root.metadata.name } : {}),
                    }
                    : root.metadata,
            };
        useSideChatWorkspaceStore.getState().openSessionTab(sideChatRootId, projectedTarget);
        openSideChatPanel();
        return true;
    }, [canShowSideChatPanel, openSideChatPanel, sideChatRootId]);

    const pendingSideChatOpenIntent = useSideChatNavigationIntentStore(state => state.pendingOpenIntent);
    const conversationIdsRef = React.useRef(props.conversationSessionIds);
    conversationIdsRef.current = props.conversationSessionIds;

    // On route arrival / focus change (NOT on pendingOpenIntent updates), fence account state
    // and clear any stale intent targeting an unrelated parent so departing focused screens never
    // swallow a cross-parent click before navigation commits.
    React.useEffect(() => {
        if (props.embedded || !isFocused) return;
        const intentStore = useSideChatNavigationIntentStore.getState();
        intentStore.ensureAccount(getActiveAccountKey());
        const existing = useSideChatNavigationIntentStore.getState().pendingOpenIntent;
        if (!existing) return;
        const matchesThisParent = existing.parentRootId === sideChatRootId
            || existing.parentRootId === sessionId
            || conversationIdsRef.current.includes(existing.parentRootId);
        if (!matchesThisParent) {
            intentStore.consumeOpenSideChat(existing.requestId);
        }
    }, [isFocused, props.embedded, sessionId, sideChatRootId]);

    React.useEffect(() => {
        if (!pendingSideChatOpenIntent || props.embedded || !isFocused || !isDataReady || !session) return;
        const intentStore = useSideChatNavigationIntentStore.getState();
        intentStore.ensureAccount(getActiveAccountKey());
        const liveIntent = useSideChatNavigationIntentStore.getState().pendingOpenIntent;
        if (!liveIntent || liveIntent.requestId !== pendingSideChatOpenIntent.requestId) return;

        if (Date.now() - liveIntent.createdAt > SIDE_CHAT_OPEN_INTENT_TTL_MS) {
            intentStore.consumeOpenSideChat(liveIntent.requestId);
            return;
        }

        const matchesThisParent = liveIntent.parentRootId === sideChatRootId
            || liveIntent.parentRootId === sessionId
            || props.conversationSessionIds.includes(liveIntent.parentRootId);
        if (!matchesThisParent) return;

        intentStore.consumeOpenSideChat(liveIntent.requestId);
        const sessions = storage.getState().sessions;
        const resolver = createConversationSessionResolver(sessions);
        const linked = listSessionSideChats(sessions, sideChatRootId, props.conversationSessionIds, { resolver });
        const resolvedTargetRootId = liveIntent.targetSessionId
            ? (resolver.resolveRoot(liveIntent.targetSessionId) ?? liveIntent.targetSessionId)
            : undefined;
        const targetSession = resolvedTargetRootId
            ? linked.find(item => item.id === resolvedTargetRootId)
            : undefined;

        if (!canShowSideChatPanel) {
            if (targetSession) {
                navigateToTaskSession(targetSession.id);
            }
            return;
        }

        const store = useSideChatWorkspaceStore.getState();
        const tombstones = new Set<string>();
        for (const entry of Object.values(sessions)) {
            if (isSessionArchived(entry) || Boolean(entry.metadata?.conversationDeletePlan)) {
                tombstones.add(entry.id);
            }
        }
        store.syncPersistedSideChats(sideChatRootId, linked, t('sideChat.openPanel'), { tombstonedSessionIds: tombstones });

        if (targetSession) {
            store.openSessionTab(sideChatRootId, targetSession);
        } else {
            store.ensureDefaultSidePane(sideChatRootId, buildMainSideChatDraftDefaults());
        }
        subagentInspector?.close();
        setDesktopPanelMode('sideChat');
        expandRightPanelForSideChat();
    }, [
        buildMainSideChatDraftDefaults,
        canShowSideChatPanel,
        expandRightPanelForSideChat,
        isDataReady,
        isFocused,
        navigateToTaskSession,
        pendingSideChatOpenIntent,
        props.conversationSessionIds,
        props.embedded,
        session,
        sessionId,
        sideChatRootId,
        subagentInspector,
    ]);

    const activeSideChatSessionId = useSideChatWorkspaceStore((state) => {
        if (!showDesktopRightPanel || !canShowSideChatPanel || !isFocused || props.embedded) return null;
        if (!orcaSplitStageActive && desktopPanelMode !== 'sideChat') return null;
        const ws = state.workspaces[sideChatRootId];
        if (!ws) return null;
        if (!orcaSplitStageActive) {
            const activeTab = ws.tabs.find(tab => tab.id === ws.activeTabId);
            return activeTab?.kind === 'sidechat-session' ? activeTab.sessionId : null;
        }
        const mainPaneId = findPaneByTabId(ws.layout, MAIN_SESSION_TAB_ID)?.id ?? null;
        if (ws.maximizedPaneId !== null) {
            if (ws.maximizedPaneId === mainPaneId) return null;
            const maxPane = findPaneById(ws.layout, ws.maximizedPaneId);
            const maxTab = maxPane?.activeTabId ? ws.tabs.find(tab => tab.id === maxPane.activeTabId) : undefined;
            return maxTab?.kind === 'sidechat-session' ? maxTab.sessionId : null;
        }
        const focusedPane = findPaneById(ws.layout, ws.focusedPaneId);
        const focusedTabId = focusedPane?.activeTabId ?? null;
        if (focusedTabId && focusedTabId !== MAIN_SESSION_TAB_ID) {
            const focusedTab = ws.tabs.find(tab => tab.id === focusedTabId);
            return focusedTab?.kind === 'sidechat-session' ? focusedTab.sessionId : null;
        }
        const visibleTabIds = new Set(listLeaves(ws.layout).map(leaf => leaf.activeTabId));
        if (ws.activeTabId && visibleTabIds.has(ws.activeTabId)) {
            const activeTab = ws.tabs.find(tab => tab.id === ws.activeTabId);
            if (activeTab?.kind === 'sidechat-session') return activeTab.sessionId;
        }
        return null;
    });
    React.useEffect(() => {
        if (props.embedded) return;
        const store = useSideChatNavigationIntentStore.getState();
        store.setActiveSideChat(sideChatRootId, activeSideChatSessionId);
        return () => {
            store.setActiveSideChat(sideChatRootId, null);
        };
    }, [activeSideChatSessionId, props.embedded, sideChatRootId]);

    // Reveal Main Chat across Orca split, legacy maximized Side Chat, maximized FileWorkspace,
    // and collapsed Motion chat whenever an action hosted in Files or Capabilities targets Main.
    // Composer actions also dismiss any covering file/diff overlay and focus after commit (V3R1-P2-1, V3R2-P2-5, V3R3-P2-5).
    const revealMainPane = React.useCallback((options?: { dismissOverlay?: boolean }) => {
        const store = useSideChatWorkspaceStore.getState();
        if (orcaSplitStageCanOwnStage) {
            store.revealMainPane(sideChatRootId);
        } else if (sideChatMaximizedActive) {
            store.setMaximized(sideChatRootId, false);
        }
        if (fileWorkspaceOpen && fileWorkspace?.maximized) {
            fileWorkspace.setMaximized(false);
        }
        if (desktopMotionWorkspace && motionLayout.chatCollapsed) {
            setMotionChatCollapsed(false);
        }
        if (options?.dismissOverlay) {
            setOverlayHistory((prev) => {
                const current = prev.stack[prev.cursor];
                if (!current || current.kind === 'none') return prev;
                const truncated = prev.stack.slice(0, prev.cursor + 1);
                truncated.push({ kind: 'none' });
                return {
                    stack: truncated,
                    cursor: truncated.length - 1,
                    direction: 'back',
                    immediate: false,
                };
            });
            if (Platform.OS === 'web' && typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => {
                    sessionComposerHandleRef.current?.focus?.();
                });
            }
        }
    }, [
        desktopMotionWorkspace,
        fileWorkspace,
        fileWorkspaceOpen,
        motionLayout.chatCollapsed,
        orcaSplitStageCanOwnStage,
        sideChatMaximizedActive,
        sideChatRootId,
    ]);
    const revealMainForComposer = React.useCallback(() => {
        revealMainPane({ dismissOverlay: true });
    }, [revealMainPane]);

    const focusSideChatTab = React.useCallback((tabId: string, targetSessionId?: string) => {
        if (!canShowSideChatPanel) return;
        const store = useSideChatWorkspaceStore.getState();
        const ws = store.workspaces[sideChatRootId];
        if (ws?.tabs.some(tab => tab.id === tabId)) {
            store.setActiveTab(sideChatRootId, tabId);
            openSideChatPanel();
            return;
        }
        if (targetSessionId) {
            const targetSession = storage.getState().sessions[targetSessionId];
            if (targetSession && !isSessionArchived(targetSession)) {
                store.openSessionTab(sideChatRootId, targetSession);
                openSideChatPanel();
                return;
            }
        }
        openSideChatPanel();
    }, [canShowSideChatPanel, openSideChatPanel, sideChatRootId]);

    const ownedSideChatIndexCacheRef = React.useRef<{
        sessions: Record<string, Session> | null;
        rootId: string;
        convKey: string;
        executionIds: Set<string>;
        rootByMemberId: Map<string, string>;
        activeExecByRootId: Map<string, string>;
    }>({
        sessions: null,
        rootId: '',
        convKey: '',
        executionIds: new Set(),
        rootByMemberId: new Map(),
        activeExecByRootId: new Map(),
    });

    const getOwnedSideChatIndex = React.useCallback((sessions: Record<string, Session>) => {
        const convKey = props.conversationSessionIds.join('\0');
        const cache = ownedSideChatIndexCacheRef.current;
        if (cache.sessions === sessions && cache.rootId === sideChatRootId && cache.convKey === convKey) {
            return cache;
        }
        // Build one conversation index per sessions snapshot (O(N)) and memoize for O(1) drag canDrop checks (V2R1-P2-11).
        const resolver = createConversationSessionResolver(sessions);
        const linked = listSessionSideChats(sessions, sideChatRootId, props.conversationSessionIds, { resolver });
        const executionIds = new Set<string>();
        const rootByMemberId = new Map<string, string>();
        const activeExecByRootId = new Map<string, string>();
        for (const child of linked) {
            const activeExecId = resolver.resolveActive(child.id) ?? child.id;
            activeExecByRootId.set(child.id, activeExecId);
            executionIds.add(child.id);
            rootByMemberId.set(child.id, child.id);
            executionIds.add(activeExecId);
            rootByMemberId.set(activeExecId, child.id);
            const chain = resolver.getChain(child.id);
            if (chain) {
                for (const memberId of chain) {
                    executionIds.add(memberId);
                    rootByMemberId.set(memberId, child.id);
                }
            }
        }
        const next = { sessions, rootId: sideChatRootId, convKey, executionIds, rootByMemberId, activeExecByRootId };
        ownedSideChatIndexCacheRef.current = next;
        return next;
    }, [props.conversationSessionIds, sideChatRootId]);

    const isOwnedSideChatAnnotationSource = React.useCallback((sourceKey: string): boolean => {
        if (!sourceKey || sourceKey === sessionId) return false;
        if (sourceKey.startsWith(`sidechat-draft:${sideChatRootId}:`)) {
            const ws = useSideChatWorkspaceStore.getState().workspaces[sideChatRootId];
            return Boolean(ws?.tabs.some(
                tab => tab.kind === 'sidechat-draft' && tab.draftKey === sourceKey && !tab.materializing,
            ));
        }
        return getOwnedSideChatIndex(storage.getState().sessions).executionIds.has(sourceKey);
    }, [getOwnedSideChatIndex, sessionId, sideChatRootId]);

    const transferAnnotationsToSideChat = React.useCallback(async (
        sourceSessionId: string,
        annotationIds: readonly string[],
        explicitTarget?: { tabId: string; targetKey: string; targetTitle: string; targetSessionId?: string },
    ): Promise<boolean> => {
        if (!canShowSideChatPanel || !session || annotationIds.length === 0) return false;
        const store = useSideChatWorkspaceStore.getState();
        const flavor = resolvePortableForkAgent(session.metadata?.flavor) ?? 'claude';
        const parentMagpie = flavor === 'codex' && session.metadata?.codexMagpieConnection === true
            ? (session.modelMode ?? session.metadata?.currentModelCode ?? null)
            : null;
        const resolvedTarget = explicitTarget ?? store.getOrCreateAnnotationTarget(sideChatRootId, {
            agent: flavor,
            modelMode: session.modelMode ?? session.metadata?.currentModelCode ?? null,
            effortLevel: session.effortLevel ?? session.metadata?.currentThoughtLevelCode ?? null,
            fastMode: session.fastMode ?? false,
            ...(flavor === 'codex'
                ? (parentMagpie
                    ? { magpieModel: parentMagpie, expectedCodexAccountProfileId: null }
                    : { expectedCodexAccountProfileId: session.metadata?.codexAccountProfileId ?? null })
                : {}),
            title: t('sideChat.tabTitle'),
        });

        const resolveFreshEndpoints = () => {
            const sessions = storage.getState().sessions;
            const currentParentExecId = sessions[sideChatRootId]
                ? (resolveConversationSessionId(sessions, sideChatRootId) ?? sessionId)
                : sessionId;
            const ownedIndex = getOwnedSideChatIndex(sessions);

            // Validate source ownership: must be parent main chat, an owned non-materializing draft,
            // or an owned live side-chat execution belonging to this workspace (V2R1-P1-4).
            let sourceKind: 'parent' | 'draft' | 'live' | null = null;
            if (sourceSessionId === sessionId || sourceSessionId === currentParentExecId) {
                sourceKind = 'parent';
            } else if (sourceSessionId.startsWith(`sidechat-draft:${sideChatRootId}:`)) {
                const ws = useSideChatWorkspaceStore.getState().workspaces[sideChatRootId];
                const sourceDraft = ws?.tabs.find(
                    tab => tab.kind === 'sidechat-draft' && tab.draftKey === sourceSessionId,
                );
                if (sourceDraft && sourceDraft.kind === 'sidechat-draft' && !sourceDraft.materializing) {
                    sourceKind = 'draft';
                }
            } else if (ownedIndex.executionIds.has(sourceSessionId)) {
                sourceKind = 'live';
            }
            if (!sourceKind) return null;

            // Validate destination ownership and resolve logical root to verified active execution (V2R1-P1-4).
            let destStorageKey: string | null = null;
            let destRootSessionId = resolvedTarget.targetSessionId;
            if (resolvedTarget.targetKey.startsWith(`sidechat-draft:${sideChatRootId}:`)) {
                const ws = useSideChatWorkspaceStore.getState().workspaces[sideChatRootId];
                const draftTab = ws?.tabs.find(
                    tab => tab.kind === 'sidechat-draft' && tab.draftKey === resolvedTarget.targetKey,
                );
                if (!draftTab || draftTab.kind !== 'sidechat-draft' || draftTab.materializing) {
                    return null;
                }
                destStorageKey = draftTab.draftKey;
            } else {
                const candidateRoot = resolvedTarget.targetSessionId
                    ? ownedIndex.rootByMemberId.get(resolvedTarget.targetSessionId)
                    : ownedIndex.rootByMemberId.get(resolvedTarget.targetKey);
                if (!candidateRoot) return null;
                const activeExecId = ownedIndex.activeExecByRootId.get(candidateRoot);
                if (!activeExecId) return null;
                destStorageKey = activeExecId;
                destRootSessionId = candidateRoot;
            }
            if (!destStorageKey || destStorageKey === sourceSessionId) return null;
            return { sourceKind, sourceKey: sourceSessionId, destStorageKey, destRootSessionId };
        };

        // Acquire per-key locks covering BOTH draft keys and live execution IDs, re-validating
        // endpoints inside the lock and retrying once if a live child switched execution mid-wait (V2R1-P1-3, V2R1-P1-4).
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const initial = resolveFreshEndpoints();
            if (!initial) return false;
            const lockedDestKey = initial.destStorageKey;
            const outcome = await runDraftsExclusive([initial.sourceKey, lockedDestKey], async (): Promise<'retry' | boolean> => {
                const verified = resolveFreshEndpoints();
                if (!verified) return false;
                if (verified.destStorageKey !== lockedDestKey) {
                    return 'retry';
                }
                const sourceSnapshot = getMessageAnnotationsSnapshot(verified.sourceKey);
                const numberMap = verified.sourceKind === 'parent'
                    ? resolveMessageAnnotationNumbers(sourceSnapshot, getTransferredAnnotations(sideChatRootId), sideChatRootId)
                    : null;
                let moved;
                let staleAtWrite = false;
                try {
                    moved = await transferMessageAnnotationsAtomic(verified.sourceKey, verified.destStorageKey, annotationIds, {
                        beforeWrite: () => {
                            const atWrite = resolveFreshEndpoints();
                            const valid = Boolean(
                                atWrite
                                && atWrite.sourceKey === verified.sourceKey
                                && atWrite.destStorageKey === verified.destStorageKey,
                            );
                            if (!valid) staleAtWrite = true;
                            return valid;
                        },
                    });
                } catch {
                    Modal.alert(t('common.error'), t('sideChat.transferFailed'));
                    return false;
                }
                if (staleAtWrite) return 'retry';
                if (moved.length > 0) {
                    if (verified.sourceKind === 'parent') {
                        if (numberMap) pinAnnotationDisplayNumbers(sideChatRootId, numberMap);
                        recordTransferredAnnotations(
                            sideChatRootId,
                            moved.map(annotation => ({
                                annotation,
                                number: numberMap?.get(annotation.id) ?? 1,
                                targetKey: verified.destStorageKey,
                                targetTitle: resolvedTarget.targetTitle,
                                tabId: resolvedTarget.tabId,
                                ...(verified.destRootSessionId ? { targetSessionId: verified.destRootSessionId } : {}),
                            })),
                        );
                    } else {
                        // Cross-tab side-chat transfer: rebind the moved annotations by ID so their
                        // original parent badge numbers stay intact and click-jump to the new tab.
                        rebindTransferredAnnotationsById(
                            sideChatRootId,
                            moved.map(annotation => annotation.id),
                            {
                                targetKey: verified.destStorageKey,
                                tabId: resolvedTarget.tabId,
                                targetTitle: resolvedTarget.targetTitle,
                                ...(verified.destRootSessionId ? { targetSessionId: verified.destRootSessionId } : {}),
                            },
                        );
                    }
                }
                openSideChatPanel();
                return moved.length > 0;
            });
            if (outcome !== 'retry') return outcome;
        }
        return false;
    }, [canShowSideChatPanel, getOwnedSideChatIndex, openSideChatPanel, session, sessionId, sideChatRootId]);

    const returnAnnotationsToParent = React.useCallback(async (
        sourceSessionId: string,
        annotationIds: readonly string[],
    ): Promise<boolean> => {
        if (!canShowSideChatPanel || !session || annotationIds.length === 0 || sourceSessionId === sessionId) return false;

        const resolveFreshReturn = () => {
            const sessions = storage.getState().sessions;
            const currentParentExecId = sessions[sideChatRootId]
                ? resolveConversationSessionId(sessions, sideChatRootId)
                : sessionId;
            if (!currentParentExecId || sourceSessionId === currentParentExecId) return null;

            // Enforce ownership on ALL return entry points (drag AND click-return) (V2R1-P1-4).
            if (sourceSessionId.startsWith(`sidechat-draft:${sideChatRootId}:`)) {
                const ws = useSideChatWorkspaceStore.getState().workspaces[sideChatRootId];
                const draftTab = ws?.tabs.find(
                    tab => tab.kind === 'sidechat-draft' && tab.draftKey === sourceSessionId,
                );
                if (!draftTab || (draftTab.kind === 'sidechat-draft' && draftTab.materializing)) {
                    return null;
                }
            } else {
                const ownedIndex = getOwnedSideChatIndex(sessions);
                if (!ownedIndex.executionIds.has(sourceSessionId)) {
                    return null;
                }
            }
            return { sourceKey: sourceSessionId, parentExecId: currentParentExecId };
        };

        // Lock BOTH source (draft or live child execution) and destination (parent execution) so
        // concurrent live child Send and Return can never double-consume or drop annotations (V2R1-P1-3).
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const initial = resolveFreshReturn();
            if (!initial) return false;
            const lockedParentExecId = initial.parentExecId;
            const outcome = await runDraftsExclusive([initial.sourceKey, lockedParentExecId], async (): Promise<'retry' | boolean> => {
                const verified = resolveFreshReturn();
                if (!verified) return false;
                if (verified.parentExecId !== lockedParentExecId) {
                    return 'retry';
                }
                let returned;
                let staleAtWrite = false;
                try {
                    returned = await transferMessageAnnotationsAtomic(verified.sourceKey, verified.parentExecId, annotationIds, {
                        beforeWrite: () => {
                            const atWrite = resolveFreshReturn();
                            const valid = Boolean(
                                atWrite
                                && atWrite.sourceKey === verified.sourceKey
                                && atWrite.parentExecId === verified.parentExecId,
                            );
                            if (!valid) staleAtWrite = true;
                            return valid;
                        },
                    });
                } catch {
                    Modal.alert(t('common.error'), t('sideChat.transferFailed'));
                    return false;
                }
                if (staleAtWrite) return 'retry';
                for (const item of returned) {
                    removeTransferredAnnotation(sideChatRootId, item.id);
                }
                return returned.length > 0;
            });
            if (outcome !== 'retry') return outcome;
        }
        return false;
    }, [canShowSideChatPanel, getOwnedSideChatIndex, session, sessionId, sideChatRootId]);

    const sideChatHostValue = React.useMemo(() => (
        canShowSideChatPanel
            ? {
                parentSessionId: sessionId,
                parentRootSessionId: sideChatRootId,
                moveAnnotationsToSideChat: (ids: string[]) => { void transferAnnotationsToSideChat(sessionId, ids); },
                focusSideChatTab,
                openSideChatPanel,
            }
            : null
    ), [canShowSideChatPanel, focusSideChatTab, openSideChatPanel, sessionId, sideChatRootId, transferAnnotationsToSideChat]);

    // Each embedded side chat receives an isolated null FileWorkspaceContext (preventing
    // parent file selections from leaking into child sends), secondaryPane=true (preventing
    // the side pane from stealing primary route ownership), paneActive (closing portaled
    // popovers on right-pane collapse), and fullWidth (fitting the side pane).
    const renderEmbeddedSideChat = React.useCallback((sideSessionId: string, options?: { active?: boolean }) => (
        <FileWorkspaceContext.Provider value={null}>
            <SessionView
                key={sideSessionId}
                id={sideSessionId}
                embedded
                hideEmbeddedHeader
                secondaryPane
                paneActive={options?.active ?? true}
                fullWidth
            />
        </FileWorkspaceContext.Provider>
    ), []);

    // Delegated-task live child stream is a read-only monitor pane (follow-up guidance routes back
    // to Main Chat via onCompose), so omit the embedded composer and inactive-resume chrome to avoid
    // narrow-pane toolbar crowding and maximize live transcript reading height.
    const renderLiveDelegatedChildSession = React.useCallback((childSessionId: string, options?: { active?: boolean }) => (
        <FileWorkspaceContext.Provider value={null}>
            <SessionView
                key={childSessionId}
                id={childSessionId}
                embedded
                hideEmbeddedHeader
                hideEmbeddedComposer
                secondaryPane
                paneActive={options?.active ?? true}
                fullWidth
            />
        </FileWorkspaceContext.Provider>
    ), []);

    const composeDelegationFromPane = React.useCallback((text: string) => {
        if (delegationSessionRef.current !== sessionId || storage.getState().sessions[sessionId]?.metadata?.capabilities?.delegation !== 1) return;
        const composer = sessionComposerHandleRef.current;
        if (!composer) return;
        const sub = composer.getSubmission();
        const nextText = sub.rawText.trim() ? `${sub.rawText}\n\n${text}` : text;
        composer.setMessage(nextText, { literal: sub.literalDraft, references: sub.references });
        revealMainForComposer();
    }, [revealMainForComposer, sessionId]);

    const hasOpenNativeSubagentTab = subagentSplitSignature.includes('native:');
    const currentSubagentActivities = React.useMemo(
        () => (canShowSideChatPanel && hasOpenNativeSubagentTab ? collectConversationActivities(cachedMessages).subagents : []),
        [cachedMessages, canShowSideChatPanel, hasOpenNativeSubagentTab],
    );

    const resolveSplitSubagentTabMeta = React.useCallback((
        tab: SideChatDelegatedTaskTab | SideChatSubagentTab,
    ): SubagentSplitTabMeta | null => {
        if (tab.kind === 'delegated-task') {
            const ownerSession = tab.parentSessionId === sessionId
                ? session
                : storage.getState().sessions[tab.parentSessionId];
            const tasks = ownerSession?.metadata?.delegationV2?.tasks ?? ownerSession?.metadata?.delegatedTasks;
            const task = tasks?.find(item => item.id === tab.taskId && item.parentSessionId === tab.parentSessionId);
            if (!task) return null;
            const gov = ownerSession?.metadata?.delegationGovernanceV1?.tasks?.find(
                item => item.taskId === tab.taskId && item.parentSessionId === tab.parentSessionId,
            );
            const status: SubagentSplitTabMeta['status'] = gov?.awaitingDecision
                ? 'attention'
                : task.status === 'starting' || task.status === 'running' || task.status === 'waiting-for-input'
                    ? 'running'
                    : task.status === 'completed'
                        ? 'completed'
                        : task.status === 'cancelled'
                            ? 'cancelled'
                            : 'failed';
            const badge = gov?.maxVersions ? `v${task.version}/${gov.maxVersions}` : `v${task.version}`;
            return {
                title: task.title,
                status,
                badge,
                provider: task.agent,
            };
        }
        const activities = tab.parentSessionId === sessionId
            ? currentSubagentActivities
            : collectConversationActivities(storage.getState().sessionMessages[tab.parentSessionId]?.messages ?? []).subagents;
        const activity = activities.find(item => item.id === tab.activityId);
        if (!activity) return null;
        return {
            title: activity.title ?? undefined,
            status: activity.status,
            provider: activity.provider ?? undefined,
        };
    }, [currentSubagentActivities, session, sessionId]);

    const renderSplitDelegatedTaskPane = React.useCallback((
        tab: SideChatDelegatedTaskTab,
        options: { active: boolean; onCloseTab: () => void },
    ) => (
        <DelegationInspectorPanel
            key={`split-delegated:${tab.parentSessionId}:${tab.taskId}`}
            embeddedInPane
            paneActive={options.active}
            surfaceColor="transparent"
            sessionId={sessionId}
            selection={{
                kind: 'delegated-task',
                id: tab.taskId,
                parentSessionId: tab.parentSessionId,
                title: tab.title,
                status: 'running',
            }}
            onBack={options.onCloseTab}
            onCompose={composeDelegationFromPane}
            renderLiveChildSession={renderLiveDelegatedChildSession}
        />
    ), [composeDelegationFromPane, renderLiveDelegatedChildSession, sessionId]);

    const renderSplitSubagentPane = React.useCallback((
        tab: SideChatSubagentTab,
        options: { active: boolean; onCloseTab: () => void },
    ) => (
        <SubagentInspectorPanel
            key={`split-subagent:${tab.parentSessionId}:${tab.activityId}`}
            embeddedInPane
            surfaceColor="transparent"
            sessionId={tab.parentSessionId}
            selection={{
                kind: 'native',
                id: tab.activityId,
                parentSessionId: tab.parentSessionId,
                title: tab.title,
                status: 'running',
                provider: tab.provider,
            }}
            onBack={options.onCloseTab}
        />
    ), []);

    // Overlay state is managed as a browser-style history stack so the
    // sidebar's back / forward arrows can navigate between chat ↔ diff ↔ file
    // without a per-overlay close button. Stack + cursor live in one piece
    // of state so functional updates stay coordinated.
    type OverlayEntry =
        | { kind: 'none' }
        | { kind: 'diff'; file: string }
        | { kind: 'file'; path: string };
    type OverlayHistoryState = {
        cursor: number;
        direction: DesktopTransitionDirection;
        immediate: boolean;
        stack: OverlayEntry[];
    };
    const [overlayHistory, setOverlayHistory] = React.useState<OverlayHistoryState>({
        cursor: 0,
        direction: 'forward',
        immediate: true,
        stack: [{ kind: 'none' }],
    });
    const overlayCurrent = overlayHistory.stack[overlayHistory.cursor] ?? { kind: 'none' };
    const diffViewOpen = overlayCurrent.kind === 'diff';
    const fileViewPath = overlayCurrent.kind === 'file' ? overlayCurrent.path : null;
    const scrollToFile = overlayCurrent.kind === 'diff' ? overlayCurrent.file : null;
    const overlayTransitionKey = overlayCurrent.kind === 'diff'
        ? `diff:${overlayCurrent.file}`
        : overlayCurrent.kind === 'file'
            ? `file:${overlayCurrent.path}`
            : 'chat';

    const pushOverlay = React.useCallback((entry: OverlayEntry) => {
        if (entry.kind !== 'none') {
            revealMainPane();
        }
        setOverlayHistory((prev) => {
            const truncated = prev.stack.slice(0, prev.cursor + 1);
            truncated.push(entry);
            return {
                stack: truncated,
                cursor: truncated.length - 1,
                direction: 'forward',
                immediate: false,
            };
        });
    }, [revealMainPane]);

    const handleSidebarFilePress = React.useCallback((file: GitFileStatus) => {
        if (file.status === 'deleted') return;
        pushOverlay({ kind: 'diff', file: file.fullPath });
    }, [pushOverlay]);
    const handleAllFilesFilePress = React.useCallback((filePath: string) => {
        if (fileWorkspace?.enabled) { void fileWorkspace.openReference(filePath); return; }
        pushOverlay({ kind: 'file', path: filePath });
    }, [pushOverlay, fileWorkspace]);

    // Clear unavailable views only on the active route. A modal changes the
    // global workspace pathname while retaining this session underneath it.
    React.useEffect(() => {
        if (isFocused && !canShowFilePanel) {
            setOverlayHistory({
                stack: [{ kind: 'none' }],
                cursor: 0,
                direction: 'back',
                immediate: true,
            });
        }
    }, [canShowFilePanel, isFocused]);

    // Right-side header content published by the active overlay (diff toggle / save button).
    type OwnedHeaderRightSlot = { ownerKey: string; slot: React.ReactNode };
    const [ownedHeaderRightSlot, setOwnedHeaderRightSlot] = React.useState<OwnedHeaderRightSlot>({
        ownerKey: 'chat',
        slot: null,
    });
    const headerRightSlot = ownedHeaderRightSlot.ownerKey === overlayTransitionKey
        ? ownedHeaderRightSlot.slot
        : null;
    const activeOverlayKeyRef = React.useRef(overlayTransitionKey);
    const publishOverlayHeaderRightSlot = React.useCallback((slot: React.ReactNode) => {
        const publisherOwnerKey = overlayTransitionKey;
        if (activeOverlayKeyRef.current !== publisherOwnerKey) return;
        setOwnedHeaderRightSlot((current) => {
            if (activeOverlayKeyRef.current !== publisherOwnerKey) return current;
            return { ownerKey: publisherOwnerKey, slot };
        });
    }, [overlayTransitionKey]);

    React.useLayoutEffect(() => {
        activeOverlayKeyRef.current = overlayTransitionKey;
        setOwnedHeaderRightSlot({ ownerKey: overlayTransitionKey, slot: null });
    }, [overlayTransitionKey]);

    // Opens the phone session-list drawer (same root Drawer the compose home opens).
    const openSessionList = React.useCallback(() => {
        if (Platform.OS !== 'web') userInteractionPriority.afterPaint();
        navigation.dispatch(DrawerActions.openDrawer());
    }, [navigation]);

    // Wire intra-session back / forward into the global SidebarNavigator arrows.
    // Embedded/secondary side-chat panes must never overwrite or reset the primary session's nav (R3-P2-3).
    const canOverlayBack = overlayHistory.cursor > 0;
    const canOverlayForward = overlayHistory.cursor < overlayHistory.stack.length - 1;
    React.useEffect(() => {
        if (props.secondaryPane || props.embedded) return;
        useOverlayNav.getState().publish({
            canBack: canOverlayBack,
            canForward: canOverlayForward,
            back: () => {
                if (!canOverlayBack) return false;
                setOverlayHistory((prev) => (
                    prev.cursor <= 0 ? prev : {
                        ...prev,
                        cursor: prev.cursor - 1,
                        direction: 'back',
                        immediate: false,
                    }
                ));
                return true;
            },
            forward: () => {
                if (!canOverlayForward) return false;
                setOverlayHistory((prev) => (
                    prev.cursor >= prev.stack.length - 1 ? prev : {
                        ...prev,
                        cursor: prev.cursor + 1,
                        direction: 'forward',
                        immediate: false,
                    }
                ));
                return true;
            },
        });
        return () => useOverlayNav.getState().reset();
    }, [canOverlayBack, canOverlayForward, props.embedded, props.secondaryPane]);

    // Warm Pierre's lazy web chunks while the user is still reading chat.
    React.useEffect(() => {
        prefetchPierreDiff();
    }, []);

    const sessionMachine = useMachine(session?.metadata?.machineId ?? '');

    // Compute header props based on session state
    const headerProps = useMemo(() => {
        if (!session && sessionResolution !== 'not-found') {
            return { title: '', folderName: undefined, isConnected: false };
        }
        if (!session) {
            return { title: t('errors.sessionDeleted'), folderName: undefined, isConnected: false };
        }
        const isConnected = session.presence === 'online';
        const isScratch = isScratchSessionPath(session.metadata?.path, {
            happyHomeDir: session.metadata?.happyHomeDir ?? sessionMachine?.metadata?.happyHomeDir,
            homeDir: session.metadata?.homeDir ?? sessionMachine?.metadata?.homeDir,
        });
        const pathSegments = session.metadata?.path?.split(/[/\\]/).filter(Boolean);
        const folderName = isScratch ? t('directoryPicker.noProject') : pathSegments?.[pathSegments.length - 1];
        const sessionName = getSessionName(session);
        return {
            title: sessionName,
            folderName,
            isConnected,
        };
    }, [session, sessionMachine?.metadata?.happyHomeDir, sessionMachine?.metadata?.homeDir, sessionResolution]);

    // Header chip (replaces the breadcrumb title): shows the running session's
    // agent + machine + connection state. The dropdown keeps runtime identity
    // read-only while letting next-turn model, effort, and permissions update.
    const [infoPanelOpen, setInfoPanelOpen] = React.useState(false);
    const closeRoleDetail = React.useCallback(() => {
        subagentInspector?.close();
        if (!desktopRightPanelAvailable) setRightDrawerOpen(false);
    }, [subagentInspector, desktopRightPanelAvailable]);
    React.useEffect(() => {
        if (props.embedded || !subagentSelection || !isDataReady || !session) return;
        setInfoPanelOpen(false);
        if (desktopRightPanelAvailable) {
            // A read-only role view temporarily reveals the host without changing
            // the user's collapse preference or the previous panel tab.
            if (!roleDetailOpen) setDesktopRightPanelCollapsed(false);
        } else {
            setRightDrawerOpen(true);
        }
    }, [desktopRightPanelAvailable, isDataReady, props.embedded, session, setDesktopRightPanelCollapsed, subagentSelection, roleDetailOpen]);
    const toggleCompactRightDrawer = React.useCallback(() => {
        if (!compactRightDrawerAvailable) return;
        if (roleDetailOpen && closeTemporaryConversationPanel()) return;
        if (rightDrawerOpen) {
            subagentInspector?.close();
            setRightDrawerOpen(false);
            return;
        }
        // Do not stack the Capability Hub over another top-level dialog such
        // as the composer permission picker. The open drawer itself remains
        // closable through this same shortcut.
        if (hasVisibleWebDialog()) return;
        setInfoPanelOpen(false);
        setRightDrawerOpen(true);
    }, [compactRightDrawerAvailable, rightDrawerOpen, subagentInspector, roleDetailOpen]);
    useGlobalKeyboard(undefined, {
        onToggleRightSidebar: compactRightDrawerAvailable ? toggleCompactRightDrawer : undefined,
    });
    const sessionOnline = session?.presence === 'online';
    const agentLabel = React.useMemo(() => {
        const flavor = session?.metadata?.flavor ?? 'claude';
        return AGENT_LABELS[flavor] ?? flavor;
    }, [session?.metadata?.flavor]);
    const machineName = sessionMachine?.metadata?.displayName
        || session?.metadata?.name
        || sessionMachine?.metadata?.host
        || session?.metadata?.host
        || null;
    const showChip = isDataReady && !!session;
    const splitFileHeader = (fileWorkspaceOpen || desktopMotionWorkspace) && (desktopMainWidth || workspaceChatWidth) < 700;
    const fileHeaderTopInset = splitFileHeader ? 40 : 0;
    const compactSessionHeader = splitFileHeader || shouldUseCompactSessionHeader({ isTablet, windowWidth });
    const sessionOrganization = sidebarOrganization.sessions[sessionId] ?? { listId: null, tagIds: [] };
    const sessionTags = sessionOrganization.tagIds
        .map((tagId) => sidebarOrganization.tags.find((tag) => tag.id === tagId))
        .filter((tag): tag is SidebarTag => !!tag);
    const addSessionTag = React.useCallback((tag: SidebarTag) => {
        updateSidebarOrganization((current) => {
            const currentAssignment = current.sessions[sessionId] ?? { listId: null, tagIds: [] };
            if (currentAssignment.tagIds.includes(tag.id)) return current;
            if (currentAssignment.tagIds.length >= SIDEBAR_SESSION_TAG_MAX_COUNT) return current;
            return organizeSessionWithCreatedTags(current, sessionId, {
                ...currentAssignment,
                tagIds: [...currentAssignment.tagIds, tag.id],
            }, current.tags.some((currentTag) => currentTag.id === tag.id) ? [] : [tag]);
        });
    }, [sessionId, updateSidebarOrganization]);
    const removeSessionTag = React.useCallback((tagId: string) => {
        updateSidebarOrganization((current) => {
            const currentAssignment = current.sessions[sessionId] ?? { listId: null, tagIds: [] };
            if (!currentAssignment.tagIds.includes(tagId)) return current;
            return organizeSessionWithCreatedTags(current, sessionId, {
                ...currentAssignment,
                tagIds: currentAssignment.tagIds.filter((currentTagId) => currentTagId !== tagId),
            }, []);
        });
    }, [sessionId, updateSidebarOrganization]);
    const constrainedDrawerHeader = compactSessionHeader && compactRightDrawerAvailable && rightDrawerOpen;
    workspaceStyles.useVariants({
        agentChipDensity: constrainedDrawerHeader || splitFileHeader ? 'constrained' : 'regular',
        headerDensity: compactSessionHeader ? 'compact' : 'regular',
    });

    const sessionHeaderChip = showChip ? (
        <SessionHeaderChip
            agentLabel={agentLabel}
            compact={compactSessionHeader}
            condensed={constrainedDrawerHeader}
            machineName={machineName}
            online={sessionOnline}
            open={infoPanelOpen}
            onPress={() => setInfoPanelOpen(v => !v)}
        />
    ) : undefined;
    const desktopWebHeader = Platform.OS === 'web' && isTablet;
    const mainPaneFusedHeaderActive = Boolean(orcaSplitStageActive && orcaMainPaneRect?.fusedHeader);
    const mainSplitPaneId = orcaMainPaneRect?.paneId ?? MAIN_SESSION_PANE_ID;
    const headerTitleSlot = showChip ? (
        desktopWebHeader ? (
            <View style={workspaceStyles.headerIdentity}>
                {mainPaneFusedHeaderActive && (
                    <MainPaneDragHandle parentRootId={sideChatRootId} paneId={mainSplitPaneId} />
                )}
                <SessionHeaderTitle
                    availableTags={sidebarOrganization.tags}
                    compact={compactSessionHeader}
                    onAddTag={addSessionTag}
                    session={session!}
                    tags={sessionTags}
                    title={headerProps.title}
                />
            </View>
        ) : isTablet ? (
            <View style={workspaceStyles.headerIdentity}>
                <SessionHeaderTitle
                    availableTags={sidebarOrganization.tags}
                    compact={compactSessionHeader}
                    onAddTag={addSessionTag}
                    session={session!}
                    tags={sessionTags}
                    title={headerProps.title}
                />
                <View style={workspaceStyles.headerAgentChip}>
                    {sessionHeaderChip}
                </View>
            </View>
        ) : sessionHeaderChip
    ) : undefined;

    const subagentPanelLabel = subagentSelection
        ? subagentSelection.kind === 'role-detail' ? t('delegation.roleDetails')
            : subagentSelection.kind === 'agent-roles' ? t('delegation.rolesTitle')
            : subagentSelection.kind === 'delegated-task' ? subagentSelection.title ?? t('delegation.task')
                : t('toolGroup.subagentPanelLabel', { title: subagentSelection.title ?? subagentSelection.id })
        : null;
    const desktopPanelLabel = subagentPanelLabel ?? (desktopPanelMode === 'workflow' && hasSessionWorkflow
        ? t('workflow.tabTitle')
        : desktopPanelMode === 'files' && canShowFilePanel
            ? t('common.files')
            : desktopPanelMode === 'sideChat' && canShowSideChatPanel
                ? t('sideChat.tabTitle')
                : t('rightPanelCapabilityHub.title'));
    const compactPanelLabel = subagentPanelLabel ?? t('rightPanelCapabilityHub.title');
    const rightPanelToggleLabel = desktopRightPanelAvailable ? desktopPanelLabel : compactPanelLabel;
    const rightPanelToggleExpanded = desktopRightPanelAvailable ? showDesktopRightPanel : rightDrawerOpen;
    const rightPanelShortcuts = getDesktopPanelShortcutPresentation();
    const rightPanelToggleButton = (
        (desktopRightPanelAvailable && (!directMotionProject || !!subagentSelection) && !fusedMainSplitEntry)
        || compactRightDrawerAvailable
    ) ? (
        <DesktopRightPanelToggleButton
            globalPlacement={Platform.OS === 'web' && desktopRightPanelAvailable && isFocused}
            expanded={rightPanelToggleExpanded}
            label={rightPanelToggleExpanded
                ? t('desktopWorkspace.hidePanel', { panel: rightPanelToggleLabel })
                : t('desktopWorkspace.showPanel', { panel: rightPanelToggleLabel })}
            onPress={() => {
                if (roleDetailOpen) { if (!closeTemporaryConversationPanel()) closeRoleDetail(); return; }
                if (desktopRightPanelAvailable) {
                    if (showDesktopRightPanel) {
                        subagentInspector?.close();
                    }
                    setDesktopRightPanelCollapsed(showDesktopRightPanel);
                    return;
                }
                toggleCompactRightDrawer();
            }}
        />
    ) : null;

    const restoreSplitFocus = React.useRef(false);
    const collapseSplit = () => {
        restoreSplitFocus.current = true;
        setDesktopRightPanelCollapsed(true);
    };
    React.useLayoutEffect(() => {
        if (orcaSplitStageActive || !restoreSplitFocus.current) return;
        restoreSplitFocus.current = false;
        if (!isFocused) return;
        const main = desktopMainRef.current as unknown as HTMLElement | null;
        main?.querySelector<HTMLElement>('[data-testid="session-header-sidebar-toggle"]')?.focus({ preventScroll: true });
    }, [isFocused, orcaSplitStageActive]);

    const prWatchEligible = Boolean(
        isPrWatchSupportedMachine(sessionMachine)
        && isPrWatchEligibleSession(session, conversationRoot),
    );
    const mainHeaderSplitControls = fusedMainSplitEntry ? (
        <MainHeaderSplitControls
            splitOpen={orcaSplitStageActive}
            fusedHeader={Boolean(orcaMainPaneRect?.fusedHeader)}
            mainPaneId={mainSplitPaneId}
            paneWidth={orcaSplitStageActive ? (orcaMainPaneRect?.width ?? desktopMainWidth) : desktopMainWidth}
            compact={compactSessionHeader || (desktopMainWidth > 0 && desktopMainWidth < 760)}
            canSplitMore={orcaMainPaneRect?.canSplitMore ?? true}
            isMaximized={Boolean(orcaMainPaneRect?.isMaximized)}
            isCollapseHost={Boolean(orcaMainPaneRect?.isCollapseHost)}
            canShowFilePanel={canShowFilePanel}
            canShowPrWatch={prWatchEligible}
            linkedSideChatCount={linkedSideChatSummary.count}
            hasActiveSideChat={linkedSideChatSummary.hasActive}
            shortcutLabel={rightPanelShortcuts.rightLabel}
            shortcutAria={rightPanelShortcuts.rightAria}
            onOpenSidebar={() => openOneClickSidebar('horizontal')}
            onSplitHorizontal={() => {
                if (!orcaSplitStageActive) {
                    openOneClickSidebar('horizontal');
                    return;
                }
                const maxLeaves = getSplitStripLayoutMode() === 'strip' ? SPLIT_STRIP_MAX_LEAVES : SPLIT_MAX_LEAVES;
                useSideChatWorkspaceStore.getState().splitPaneWithNewDraft(
                    sideChatRootId,
                    mainSplitPaneId,
                    'horizontal',
                    buildMainSideChatDraftDefaults(),
                    'after',
                    maxLeaves,
                );
            }}
            onSplitVertical={() => {
                const store = useSideChatWorkspaceStore.getState();
                const ws = store.workspaces[sideChatRootId];
                const currentLeaves = ws ? listLeaves(ws.layout).length : 1;
                if (!orcaSplitStageActive) {
                    const hasBottomPane = ws?.layout.type === 'split'
                        && ws.layout.direction === 'vertical'
                        && findPaneByTabId(ws.layout.first, MAIN_SESSION_TAB_ID) !== null;
                    if (!hasBottomPane && currentLeaves >= SPLIT_MAX_LEAVES) {
                        openOneClickSidebar('horizontal');
                        return;
                    }
                    if (getSplitStripLayoutMode() === 'strip') {
                        setSplitStripLayoutMode('grid');
                    }
                    openOneClickSidebar('vertical');
                    return;
                }
                if (currentLeaves >= SPLIT_MAX_LEAVES) {
                    return;
                }
                if (getSplitStripLayoutMode() === 'strip') {
                    setSplitStripLayoutMode('grid');
                }
                store.splitPaneWithNewDraft(
                    sideChatRootId,
                    mainSplitPaneId,
                    'vertical',
                    buildMainSideChatDraftDefaults(),
                );
            }}
            onAddSideChatInMain={() => {
                useSideChatWorkspaceStore.getState().openNewDraft(
                    sideChatRootId,
                    buildMainSideChatDraftDefaults(),
                    mainSplitPaneId,
                );
            }}
            onAddFilesInMain={(mode) => {
                useSideChatWorkspaceStore.getState().openFilesTab(
                    sideChatRootId,
                    t(mode === 'changes' ? 'sideChat.diffItem' : 'sideChat.filesItem'),
                    mode,
                    mainSplitPaneId,
                );
            }}
            onAddCapabilitiesInMain={() => {
                useSideChatWorkspaceStore.getState().openCapabilitiesTab(
                    sideChatRootId,
                    t('sideChat.capabilitiesItem'),
                    mainSplitPaneId,
                );
            }}
            onOpenPrWatchInMain={() => {
                openPrWatchPanel(mainSplitPaneId);
            }}
            onAddLinkedInMain={() => {
                useSideChatWorkspaceStore.getState().openLinkedTab(
                    sideChatRootId,
                    t('sideChat.linkedItems'),
                    mainSplitPaneId,
                );
            }}
            onToggleMaximize={() => {
                useSideChatWorkspaceStore.getState().setMaximizedPane(
                    sideChatRootId,
                    orcaMainPaneRect?.isMaximized ? null : mainSplitPaneId,
                );
            }}
            onCollapseSplit={collapseSplit}
        />
    ) : null;

    const moreButton = isTablet ? (
        <SessionHeaderMoreAction
            expanded={infoPanelOpen}
            onPress={() => setInfoPanelOpen((value) => !value)}
        />
    ) : null;
    const shareSession = () => {
        setInfoPanelOpen(false);
        Modal.show({
            accessibilityLabel: t('sessionShare.shareSession'),
            component: PublicSessionShareDialog,
            props: { sessionId, title: headerProps.title },
        });
    };
    const canHandoffCurrentSession = Boolean(session && canHandoffSessionToStewardBot(session, sessionMachine));
    const [handingOffToSteward, setHandingOffToSteward] = React.useState(false);
    const handoffLockRef = React.useRef<string | null>(null);
    const handoffActiveSessionIdRef = React.useRef(sessionId);
    handoffActiveSessionIdRef.current = sessionId;
    const handoffAliveRef = React.useRef(true);
    React.useEffect(() => {
        handoffAliveRef.current = true;
        return () => {
            handoffAliveRef.current = false;
        };
    }, []);
    React.useEffect(() => {
        setHandingOffToSteward(handoffLockRef.current === sessionId);
    }, [sessionId]);
    const handoffCurrentSessionToSteward = React.useCallback(async () => {
        if (!session || handoffLockRef.current || !canHandoffSessionToStewardBot(session, sessionMachine)) return;
        const sourceId = session.id;
        handoffLockRef.current = sourceId;
        setHandingOffToSteward(true);
        try {
            const result = await handoffSessionToStewardBot(session, sessionMachine);
            if (!handoffAliveRef.current || handoffActiveSessionIdRef.current !== sourceId) return;
            setInfoPanelOpen(false);
            navigateToTaskSession(result.sessionId);
        } catch (error) {
            if (!handoffAliveRef.current || handoffActiveSessionIdRef.current !== sourceId) return;
            Modal.alert(
                t('common.error'),
                error instanceof Error ? error.message : t('stewardBot.handoffFailed'),
            );
        } finally {
            if (handoffLockRef.current === sourceId) {
                handoffLockRef.current = null;
                if (handoffAliveRef.current) {
                    setHandingOffToSteward(false);
                }
            }
        }
    }, [navigateToTaskSession, session, sessionMachine]);
    const workspaceLink = showChip ? <SessionWorkspaceLink id={sessionId} metadata={session?.metadata} embedded={props.embedded} focused={isFocused}
        compact={Platform.OS === 'web' ? compactSessionHeader || !!props.embedded : !isTablet || compactSessionHeader || !!props.embedded} floating={!showSessionHeader} beforeNavigate={() => {
            // Save the imperative textarea before the destination composer renders.
            sessionComposerHandleRef.current?.flushDraft();
        }} /> : null;
    const goalParentAction = showChip && goalParentSessionId ? (
        <GoalBoardButton testID="goal-board-return-parent" label={t('goalBoard.returnToParent')}
            variant={showSessionHeader ? "toolbar" : "chip"} onPress={() => navigateToTaskSession(goalParentSessionId!)}>
            <Ionicons name="arrow-undo-outline" size={16} color={theme.colors.textSecondary} />
            {isTablet && !compactSessionHeader && <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 12 }}>{t('goalBoard.returnToParent')}</Text>}
        </GoalBoardButton>
    ) : null;
    const sideChatParentAction = showChip && !props.embedded && sideChatParentInfo && !goalParentSessionId ? (
        <SideChatParentReturnButton
            compact={!isTablet || compactSessionHeader}
            onPress={() => {
                sessionComposerHandleRef.current?.flushDraft();
                navigateToTaskSession(sideChatParentInfo.parentId);
            }}
            parentTitle={sideChatParentInfo.parentTitle}
        />
    ) : null;
    const sessionPrWatch = React.useMemo(
        () => readSessionPrWatch(sessionMachine, sessionId),
        [sessionMachine, sessionId],
    );
    const sessionAutoAdvance = React.useMemo(
        () => readSessionStewardAutoAdvance(sessionMachine, sessionId),
        [sessionMachine, sessionId],
    );
    const [autoAdvanceHeaderBusy, setAutoAdvanceHeaderBusy] = React.useState(false);
    const [reopenAutoAdvancePausedSeq, setReopenAutoAdvancePausedSeq] = React.useState(0);
    const headerMountedRef = React.useRef(true);
    const headerReqEpochRef = React.useRef(0);
    React.useEffect(() => {
        headerMountedRef.current = true;
        return () => { headerMountedRef.current = false; };
    }, []);
    React.useEffect(() => {
        headerReqEpochRef.current += 1;
        setAutoAdvanceHeaderBusy(false);
    }, [sessionId, sessionMachine?.id]);

    const handleAutoAdvanceHeaderPress = React.useCallback(() => {
        if (!sessionAutoAdvance) return;
        // When paused on an alert, tapping the header pill reopens the paused notice instead of
        // silently wiping stopReason (P2-2). When active, 1 tap turns Auto-Advance OFF.
        if (!sessionAutoAdvance.enabled) {
            setReopenAutoAdvancePausedSeq(seq => seq + 1);
            return;
        }
        const targetMachineId = sessionMachine?.id;
        if (!targetMachineId || autoAdvanceHeaderBusy) return;
        const reqEpoch = ++headerReqEpochRef.current;
        setAutoAdvanceHeaderBusy(true);
        void Promise.all([
            import('@/sync/apiSteward'),
            import('@/sync/stewardStore'),
            import('@/text'),
        ])
            .then(async ([{ setStewardSessionAutoAdvance }, { applyStewardSnapshot }, textMod]) => {
                const lang = typeof textMod.getCurrentLanguage === 'function' ? textMod.getCurrentLanguage() : undefined;
                const res = await setStewardSessionAutoAdvance(targetMachineId, sessionId, false, lang);
                if (res.state) applyStewardSnapshot(targetMachineId, res.state, sessionId);
            })
            .catch(() => undefined)
            .finally(() => {
                if (headerMountedRef.current && headerReqEpochRef.current === reqEpoch) {
                    setAutoAdvanceHeaderBusy(false);
                }
            });
    }, [sessionAutoAdvance, sessionMachine?.id, sessionId, autoAdvanceHeaderBusy]);
    const openPrWatchPanel = React.useCallback((targetPaneId?: string) => {
        setInfoPanelOpen(false);
        if (orcaSplitStageCanOwnStage) {
            subagentInspector?.close();
            useSideChatWorkspaceStore.getState().openCapabilitiesTab(
                sideChatRootId,
                t('sideChat.capabilitiesItem'),
                targetPaneId,
            );
            expandRightPanelForSideChat();
            return;
        }
        if (desktopRightPanelAvailable) {
            subagentInspector?.close();
            setDesktopPanelMode('capabilities');
            setDesktopRightPanelCollapsed(false);
            return;
        }
        subagentInspector?.close();
        setRightDrawerOpen(true);
    }, [desktopRightPanelAvailable, expandRightPanelForSideChat, orcaSplitStageCanOwnStage, setDesktopRightPanelCollapsed, sideChatRootId, subagentInspector]);

    const openWorkflowPanel = React.useCallback((targetPaneId?: string) => {
        setInfoPanelOpen(false);
        if (orcaSplitStageCanOwnStage) {
            subagentInspector?.close();
            useSideChatWorkspaceStore.getState().openCapabilitiesTab(
                sideChatRootId,
                t('sideChat.capabilitiesItem'),
                targetPaneId,
            );
            expandRightPanelForSideChat();
            return;
        }
        if (desktopRightPanelAvailable) {
            subagentInspector?.close();
            setDesktopPanelMode('workflow');
            setDesktopRightPanelCollapsed(false);
            return;
        }
        subagentInspector?.close();
        setRightDrawerOpen(true);
    }, [desktopRightPanelAvailable, expandRightPanelForSideChat, orcaSplitStageCanOwnStage, setDesktopRightPanelCollapsed, sideChatRootId, subagentInspector]);

    const lastAutoFocusedWorkflowKeyRef = React.useRef<string | null>(null);
    const activeWorkflowGateId = findActiveWorkflowGateNode(sessionWorkflowRun)?.gate?.gateId ?? null;
    React.useEffect(() => {
        if (props.embedded || !isFocused || !sessionWorkflowRun || !desktopRightPanelAvailable) return;
        const isActiveRun = sessionWorkflowRun.status === 'running' || sessionWorkflowRun.status === 'awaiting-human';
        if (!isActiveRun) return;
        const focusKey = `${sessionWorkflowRun.sessionId}:${sessionWorkflowRun.runId}:${activeWorkflowGateId ?? 'started'}`;
        if (lastAutoFocusedWorkflowKeyRef.current === focusKey) return;
        lastAutoFocusedWorkflowKeyRef.current = focusKey;
        if (orcaSplitStageCanOwnStage) {
            useSideChatWorkspaceStore.getState().openCapabilitiesTab(
                sideChatRootId,
                t('sideChat.capabilitiesItem'),
            );
            setDesktopRightPanelCollapsed(false);
        } else {
            setDesktopPanelMode('workflow');
            setDesktopRightPanelCollapsed(false);
        }
    }, [activeWorkflowGateId, desktopRightPanelAvailable, isFocused, orcaSplitStageCanOwnStage, props.embedded, sessionWorkflowRun, setDesktopRightPanelCollapsed, sideChatRootId]);

    const pendingPrWatchIntent = useSessionActivityNavigationIntentStore(state => state.pendingPrWatchIntent);
    const pendingSplitIntent = useSessionActivityNavigationIntentStore(state => state.pendingSplitIntent);

    React.useEffect(() => {
        if (props.embedded || !isFocused) return;
        const intentStore = useSessionActivityNavigationIntentStore.getState();
        intentStore.ensureAccount(getActiveAccountKey());
        const existingPr = useSessionActivityNavigationIntentStore.getState().pendingPrWatchIntent;
        if (existingPr) {
            const matchesThisSession = existingPr.sessionId === sideChatRootId
                || existingPr.sessionId === sessionId
                || conversationIdsRef.current.includes(existingPr.sessionId);
            if (!matchesThisSession) {
                intentStore.consumeOpenPrWatchPanel(existingPr.requestId);
            }
        }
        if (!canShowSideChatPanel) return;
        intentStore.setActiveSplitHostRootId(sideChatRootId);
        return () => {
            const live = useSessionActivityNavigationIntentStore.getState();
            if (live.activeSplitHostRootId === sideChatRootId) {
                live.setActiveSplitHostRootId(null);
            }
        };
    }, [canShowSideChatPanel, isFocused, props.embedded, sessionId, sideChatRootId]);

    React.useEffect(() => {
        if (!pendingPrWatchIntent || props.embedded || !isFocused || !isDataReady || !session) return;
        const intentStore = useSessionActivityNavigationIntentStore.getState();
        intentStore.ensureAccount(getActiveAccountKey());
        const live = useSessionActivityNavigationIntentStore.getState().pendingPrWatchIntent;
        if (!live || live.requestId !== pendingPrWatchIntent.requestId) return;
        if (Date.now() - live.createdAt > SESSION_ACTIVITY_INTENT_TTL_MS) {
            intentStore.consumeOpenPrWatchPanel(live.requestId);
            return;
        }
        const matchesThisSession = live.sessionId === sideChatRootId
            || live.sessionId === sessionId
            || props.conversationSessionIds.includes(live.sessionId);
        if (!matchesThisSession) return;
        intentStore.consumeOpenPrWatchPanel(live.requestId);
        openPrWatchPanel();
    }, [isDataReady, isFocused, openPrWatchPanel, pendingPrWatchIntent, props.conversationSessionIds, props.embedded, session, sessionId, sideChatRootId]);

    React.useEffect(() => {
        if (!pendingSplitIntent || props.embedded || !isFocused || !canShowSideChatPanel) return;
        const intentStore = useSessionActivityNavigationIntentStore.getState();
        intentStore.ensureAccount(getActiveAccountKey());
        const live = useSessionActivityNavigationIntentStore.getState().pendingSplitIntent;
        if (!live || live.requestId !== pendingSplitIntent.requestId) return;
        intentStore.consumeOpenInSplitPane(live.requestId);
        if (Date.now() - live.createdAt > SESSION_ACTIVITY_INTENT_TTL_MS) return;
        openWatchedSessionInSplit(live.targetSessionId);
    }, [canShowSideChatPanel, isFocused, openWatchedSessionInSplit, pendingSplitIntent, props.embedded]);

    const prWatchHeaderPill = showChip && sessionPrWatch && isPrWatchHeaderVisibleState(sessionPrWatch) ? (
        <SessionPrWatchHeaderPill
            compact={!isTablet || compactSessionHeader}
            onPress={openPrWatchPanel}
            watch={sessionPrWatch}
        />
    ) : null;
    const autoAdvanceHeaderPill = showChip && sessionAutoAdvance && isStewardAutoAdvanceHeaderVisible(sessionAutoAdvance) ? (
        <StewardAutoAdvanceHeaderPill
            status={sessionAutoAdvance}
            compact={!isTablet || compactSessionHeader}
            busy={autoAdvanceHeaderBusy}
            onPress={handleAutoAdvanceHeaderPress}
        />
    ) : null;
    const workflowHeaderPill = showChip && sessionWorkflowRun ? (
        <SessionWorkflowHeaderPill
            compact={!isTablet || compactSessionHeader}
            onPress={() => openWorkflowPanel()}
            run={sessionWorkflowRun}
        />
    ) : null;
    const defaultHeaderRightSlot = (
        <View style={workspaceStyles.headerActions}>
            {roleConfigurationReturn && <RoleConfigurationReturnButton onPress={roleConfigurationReturn.back} />}
            {goalParentAction}
            {sideChatParentAction}
            {autoAdvanceHeaderPill}
            {workflowHeaderPill}
            {prWatchHeaderPill}
            {workspaceLink}
            {mainHeaderSplitControls}
            {moreButton}
            {rightPanelToggleButton}
        </View>
    );
    const overlayHeaderRightSlot = (
        <View style={workspaceStyles.headerActions}>
            {roleConfigurationReturn && <RoleConfigurationReturnButton onPress={roleConfigurationReturn.back} />}
            {goalParentAction}
            {sideChatParentAction}
            {autoAdvanceHeaderPill}
            {workflowHeaderPill}
            {prWatchHeaderPill}
            {workspaceLink}
            {mainHeaderSplitControls}
            {moreButton}
            {rightPanelToggleButton}
            {headerRightSlot}
        </View>
    );
    const persistentHeaderContentInset = isTablet && Platform.OS !== 'web'
        ? getPersistentHeaderContentInset({
            windowWidth,
            mainContentWidth: desktopMainWidth || undefined,
            headerMaxWidth: layout.headerMaxWidth,
            headerHorizontalPadding: Platform.OS === 'ios' ? 8 : 16,
            sidebarVisible: desktopLeftSidebarVisible,
            sidebarWidth: desktopLeftSidebarWidth,
            rightPanelWidth: showDesktopRightPanel ? rightPanelWidth : 0,
            // SidebarNavigator 同时存在 `left: sidebar + 16` 和非 Tauri 环境下的
            // `paddingLeft: 16`，命中区域计算必须包含第二段偏移。
            controlStartPadding: isMacTauri ? TAURI_HEADER_CONTROL_LEFT : 16,
            buttonCount: 3,
            controlsWidth: getPersistentNavigationControlsWidth(3),
            targetHitSlop: 8,
        })
        : 0;

    const mainPaneHiddenBySplit = Boolean(
        (orcaSplitStageActive && orcaMainPaneRect !== null && !orcaMainPaneRect.visible)
        || (fileWorkspaceOpen && fileWorkspace?.maximized)
        || (desktopMotionWorkspace && motionLayout.chatCollapsed)
        || (!orcaSplitStageActive && sideChatMaximizedActive),
    );
    const mainComposerObscuredByOverlay = !props.secondaryPane && Boolean((diffViewOpen || fileViewPath) && canShowFilePanel);
    const effectivePaneActive = props.secondaryPane
        ? Boolean(props.paneActive ?? true) && isFocused
        : isFocused && !mainPaneHiddenBySplit;
    const effectiveComposerVisible = effectivePaneActive && !mainComposerObscuredByOverlay && !props.hideEmbeddedComposer;

    const resizableReadingFrame = dreamskin && !props.embedded && !props.fullWidth && showChip
        && !showDesktopRightPanel && !fileWorkspaceOpen && !desktopMotionWorkspace && !mainComposerObscuredByOverlay;
    const mainContent = (
        <>
            {Platform.OS === 'web' && <MotionArtifactPanel sessionId={sessionId} mode="request" />}
            {/* Status bar shadow for landscape mode */}
            {!taskConversation && isLandscape && deviceType === 'phone' && (
                <View style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: safeArea.top,
                    backgroundColor: theme.colors.surface,
                    zIndex: 1000,
                    shadowColor: theme.colors.shadow.color,
                    shadowOffset: {
                        width: 0,
                        height: 2,
                    },
                    shadowOpacity: theme.colors.shadow.opacity,
                    shadowRadius: 3,
                    elevation: 5,
                }} />
            )}

            {/* Header - always shown on desktop/Mac, hidden in landscape mode only on actual phones */}
            {showSessionHeader && (
                <View style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    zIndex: 1000
                }}>
                    <ChatHeaderView
                        backgroundColor={dreamskin ? 'transparent' : undefined}
                        title={headerProps.title}
                        folderName={headerProps.folderName}
                        isConnected={headerProps.isConnected}
                        extraPathSegment={fileViewPath ?? undefined}
                        headerContentLeftInset={props.embedded || splitFileHeader ? 0 : persistentHeaderContentInset}
                        headerContentTopInset={fileHeaderTopInset}
                        contentMaxWidth={(props.fullWidth || orcaSplitStageActive) ? desktopMainWidth || undefined
                            : resizableReadingFrame ? desktopReadingWidth : undefined}
                        compactRightSlot={compactSessionHeader}
                        titleSlot={headerTitleSlot}
                        rightSlot={props.embedded ? workspaceLink : (diffViewOpen || !!fileViewPath) ? overlayHeaderRightSlot : defaultHeaderRightSlot}
                        onTitlePress={session ? () => router.push(`/session/${sessionId}/info`) : undefined}
                        onListPress={openSessionList}
                        onBackPress={roleConfigurationReturn ? () => { void roleConfigurationReturn.back(); } : undefined}
                    />
                </View>
            )}

            {/* Content based on state */}
            <View nativeID={`session-route-${sessionId}`} testID="session-content" style={{ flex: 1, minHeight: 0, paddingTop: showSessionHeader ? safeArea.top + headerHeight + fileHeaderTopInset : 0 }}>
                {!hideEmbeddedHeader && !taskConversation && !showSessionHeader && (goalParentAction || sideChatParentAction || workspaceLink) && <View testID="goal-board-parent-floating-action" pointerEvents="box-none"
                    style={{ position: 'absolute', top: safeArea.top + 8, right: safeArea.right + 8, zIndex: 2, flexDirection: 'row', gap: 4 }}>
                    {goalParentAction}{sideChatParentAction}{workspaceLink}
                </View>}
                {canRenderCachedSession && (sessionResolution === 'retrying' || sessionResolution === 'error') && (
                    <View testID={sessionResolution === 'error' ? 'session-load-error-cached' : 'session-retrying-cached'}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, backgroundColor: theme.colors.surface }}>
                        <Text style={{ color: theme.colors.textSecondary }}>{t(sessionResolution === 'error' ? 'common.error' : 'common.retry')}</Text>
                        {sessionResolution === 'error' && (
                            <Pressable testID="session-retry-cached" onPress={() => setRetryGeneration(value => value + 1)}
                                style={({ pressed }) => ({ padding: 8, borderRadius: 8, backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surface })}>
                                <Text style={{ color: theme.colors.text }}>{t('common.retry')}</Text>
                            </Pressable>
                        )}
                    </View>
                )}
                {sessionResolution === 'error' && !canRenderCachedSession ? (
                    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 }} testID="session-load-error">
                        <Text style={{ color: theme.colors.textSecondary }}>{t('common.error')}</Text>
                        <Pressable testID="session-retry" onPress={() => setRetryGeneration(value => value + 1)}
                            style={({ pressed }) => ({ padding: 12, borderRadius: 8, backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surface })}>
                            <Text style={{ color: theme.colors.text }}>{t('common.retry')}</Text>
                        </Pressable>
                    </View>
                ) : !canRenderCachedSession && (sessionResolution === 'loading' || sessionResolution === 'retrying' || (!session && sessionResolution !== 'not-found') || (!props.secondaryPane && routeOwner?.sessionId !== sessionId)) ? (
                    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }} testID="session-loading">
                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        {sessionResolution === 'retrying' && <Text testID="session-retrying" style={{ color: theme.colors.textSecondary }}>{t('common.retry')}</Text>}
                    </View>
                ) : !canRenderCachedSession && (sessionResolution !== 'ready' || !session) ? (
                    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }} testID="session-not-found">
                        <Ionicons name="trash-outline" size={48} color={theme.colors.textSecondary} />
                        <Text style={{ color: theme.colors.text, fontSize: 20, marginTop: 16, fontWeight: '600' }}>{t('errors.sessionDeleted')}</Text>
                        <Text style={{ color: theme.colors.textSecondary, fontSize: 15, marginTop: 8, textAlign: 'center', paddingHorizontal: 32 }}>{t('errors.sessionDeletedDescription')}</Text>
                    </View>
                ) : (
                    <DesktopReadingWidthContext.Provider value={resolveSessionReadingWidth({
                        fullWidth: Boolean(props.fullWidth || orcaSplitStageActive),
                        paneWidth: desktopMainWidth,
                        dreamskin,
                        desktopReadingWidth,
                        defaultMaxWidth: layout.maxWidth,
                    })}>
                        <SessionViewLoaded
                            key={sessionId}
                            emptyState={props.emptyState}
                            draftInsertRequest={props.draftInsertRequest}
                            onDraftInsertConsumed={props.onDraftInsertConsumed}
                            projectTaskContext={taskConversation}
                            composerHandleRef={sessionComposerHandleRef}
                            onManageTags={() => setOrganizerOpen(true)}
                            onRemoveTag={removeSessionTag}
                            sessionId={sessionId}
                            conversationRootId={sideChatRootId}
                            conversationSessionIds={props.conversationSessionIds}
                            secondaryPane={props.secondaryPane}
                            paneActive={effectivePaneActive}
                            composerVisible={effectiveComposerVisible}
                            hideEmbeddedComposer={Boolean(props.embedded && props.hideEmbeddedComposer)}
                            routeOwner={routeOwner}
                            verifiedRouteOwnerEpoch={verifiedRouteOwnerEpoch}
                            session={session}
                            desktopMainWidth={desktopMainWidth}
                            desktopMainHeight={desktopMainHeight}
                            tags={sessionTags}
                            canOpenSideChat={canOpenStewardSideChat}
                            onOpenSideChat={openStewardSideChat}
                            canOpenWatchedInSplit={canShowSideChatPanel}
                            onOpenWatchedInSplit={openWatchedSessionInSplit}
                            reopenAutoAdvancePausedSeq={reopenAutoAdvancePausedSeq}
                            onOpenWorkflowPanel={() => openWorkflowPanel()}
                        />
                    </DesktopReadingWidthContext.Provider>
                )}
            </View>

            {resizableReadingFrame && isFocused && (
                <ReadingWidthHandles
                    key={sessionId}
                    available={desktopMainWidth}
                    value={desktopReadingWidth}
                    onPreview={setPreviewReadingWidth}
                    onCommit={setReadingWidth}
                />
            )}

            {/* Read-only session-info dropdown, anchored under the header chip.
                A sibling of the (padded) content view — not a child — so its
                absolute `top` measures from the screen edge without the content
                padding offsetting it. Its backdrop covers the chat; the header's
                zIndex keeps the chip itself tappable above the panel. */}
            {infoPanelOpen && session && (
                <SessionInfoDropdown
                    session={session}
                    machineName={machineName}
                    online={sessionOnline}
                    top={safeArea.top + headerHeight}
                    canCopySessionId={CAN_COPY_SESSION_ID}
                    onClose={() => setInfoPanelOpen(false)}
                    onHandoffToStewardBot={canHandoffCurrentSession ? () => { void handoffCurrentSessionToSteward(); } : undefined}
                    handingOffToStewardBot={handingOffToSteward}
                    onShareSession={shareSession}
                    onViewDetails={() => {
                        setInfoPanelOpen(false);
                        router.push(`/session/${sessionId}/info`);
                    }}
                />
            )}
            {session ? (
                <SessionOrganizerDialog
                    assignment={sessionOrganization}
                    autoFocusTags
                    onClose={() => setOrganizerOpen(false)}
                    onSave={(assignment, createdTags) => updateSidebarOrganization((current) => (
                        organizeSessionWithCreatedTags(current, sessionId, assignment, createdTags)
                    ))}
                    organization={sidebarOrganization}
                    sessionName={headerProps.title}
                    visible={organizerOpen}
                />
            ) : null}
        </>
    );

    // The desktop frame owns its tint once; drawers keep their opaque theme surface.
    const inspectorSurfaceColor = desktopRightPanelAvailable && !props.embedded ? 'transparent' : undefined;
    const inspectorPanel = subagentSelection
        ? subagentSelection.kind === 'role-detail'
            ? <RoleDetailPanel key={`${sessionId}:${subagentSelection.machineId}:${subagentSelection.roleId}`} surfaceColor={inspectorSurfaceColor} selection={subagentSelection} onClose={closeRoleDetail} />
            : subagentSelection.kind === 'agent-roles' || subagentSelection.kind === 'delegated-task'
            ? <DelegationInspectorPanel surfaceColor={inspectorSurfaceColor} sessionId={sessionId} selection={subagentSelection} onBack={() => subagentInspector?.close()} onCompose={composeDelegation} />
            : <SubagentInspectorPanel surfaceColor={inspectorSurfaceColor} onBack={() => subagentInspector?.close()} selection={subagentSelection} sessionId={sessionId} />
        : null;
    if (props.embedded) {
        const delegatedPanel = subagentSelection?.kind === 'role-detail' || subagentSelection?.kind === 'agent-roles' || subagentSelection?.kind === 'delegated-task';
        const closeMotion = async () => {
            if (!directMotionProject || activeDirectMotion.current !== directMotionProject) return;
            if (!await closeDirectMotionProject()) return;
            subagentInspector?.close();
        };
        const panel = directMotionProject ? <MotionWorkbench ref={directMotionRef} sessionId={sessionId}
            projectPath={directMotionProject.projectPath} visible onClose={closeMotion} /> : inspectorPanel;
        return <RightSwipePanelHost enabled={!!directMotionProject || !!delegatedPanel} gestureEnabled={false} fullWidth
            transparentBackground={dreamskin && !!props.secondaryPane}
            open={!!directMotionProject || !!delegatedPanel} onOpenChange={open => {
                if (open) return;
                if (directMotionProject) {
                    void (fileWorkspace?.prepareLeave?.() ?? directMotionRef.current?.prepareClose() ?? Promise.resolve(true))
                        .then(ready => { if (ready) closeMotion(); });
                } else subagentInspector?.close();
            }} panelContent={panel}
            openAccessibilityLabel={directMotionProject ? t('motionWorkbench.title') : t('delegation.assistants')}
            closeAccessibilityLabel={t('common.back')} panelAccessibilityLabel={directMotionProject ? t('motionWorkbench.title') : compactPanelLabel}>
            <View style={{ flex: 1, minWidth: 0, minHeight: 0 }} onLayout={event => {
                const width = Math.round(event.nativeEvent.layout.width);
                const height = Math.round(event.nativeEvent.layout.height);
                setDesktopMainWidth(current => (current === width ? current : width));
                setDesktopMainHeight(current => (current === height ? current : height));
            }}>{mainContent}</View>
        </RightSwipePanelHost>;
    }

    if (!desktopRightPanelAvailable) {
        const rightPanel = directMotionProject ? <MotionWorkbench
            ref={directMotionRef}
            sessionId={sessionId}
            projectPath={directMotionProject.projectPath}
            visible
            onClose={async () => { if (await closeDirectMotionProject()) setRightDrawerOpen(false); }}
        /> : subagentSelection ? inspectorPanel : (session && isStewardBotSession(session)) ? (
            <StewardBotWorkbench session={session} />
        ) : (
            <SessionRightPanelContent
                composerHandleRef={sessionComposerHandleRef}
                sessionId={sessionId}
                spaceAgent={null}
            />
        );
        return (
            <RightSwipePanelHost
                closeAccessibilityLabel={t('desktopWorkspace.hidePanel', { panel: compactPanelLabel })}
                enabled={isDataReady && !!session}
                gestureEnabled={false}
                fullWidth={!!directMotionProject || subagentSelection !== null}
                mode={responsiveRightPanelMode === 'edge-handle' ? 'edge-handle' : 'drawer-toggle'}
                onOpenChange={(nextOpen) => {
                    if (nextOpen) setInfoPanelOpen(false);
                    if (!nextOpen && directMotionProject) {
                        void (fileWorkspace?.prepareLeave?.() ?? Promise.resolve(true)).then(async ready => {
                            if (!ready || !await closeDirectMotionProject()) return;
                            subagentInspector?.close();
                            setRightDrawerOpen(false);
                        });
                        return;
                    }
                    if (!nextOpen) subagentInspector?.close();
                    setRightDrawerOpen(nextOpen);
                }}
                open={!!directMotionProject || rightDrawerOpen}
                openAccessibilityLabel={t('desktopWorkspace.showPanel', { panel: compactPanelLabel })}
                panelAccessibilityLabel={compactPanelLabel}
                panelContent={rightPanel}
                showEdgeHandle={false}
                transparentBackground={dreamskin}
            >
                {dreamskin ? (
                    <View
                        onLayout={(event) => {
                            const width = Math.round(event.nativeEvent.layout.width);
                            setDesktopMainWidth((current) => current === width ? current : width);
                        }}
                        style={{ flex: 1, position: 'relative', backgroundColor: 'transparent' }}
                        testID="desktop-workspace-main"
                    >
                        <DesktopSkinCanvas reading photo={false} readingWidth={desktopReadingWidth} skin={desktopSkinId} />
                        {mainContent}
                    </View>
                ) : mainContent}
            </RightSwipePanelHost>
        );
    }

    const desktopPanelTabs = [
        ...(hasSessionWorkflow ? [{
            key: 'workflow',
            label: t('workflow.tabTitle'),
            icon: 'git-network-outline' as const,
            badge: isWorkflowAwaitingHuman(sessionWorkflowRun) ? 1 : undefined,
            badgeActive: isWorkflowAwaitingHuman(sessionWorkflowRun) || sessionWorkflowRun?.status === 'running',
        }] : []),
        {
            key: 'capabilities',
            label: isStewardBot ? t('stewardBot.workbenchTab') : t('rightPanelCapabilityHub.title'),
            icon: isStewardBot ? 'paw-outline' as const : 'sparkles-outline' as const,
        },
        ...(canShowFilePanel ? [{
            key: 'files',
            label: t('common.files'),
            icon: 'folder-outline' as const,
        }] : []),
        ...(canShowSideChatPanel ? [{
            key: 'sideChat',
            label: t('sideChat.tabTitle'),
            icon: 'chatbubbles-outline' as const,
            badge: linkedSideChatSummary.count > 0 ? linkedSideChatSummary.count : undefined,
            badgeActive: linkedSideChatSummary.hasActive,
        }] : []),
    ];

    const sideChatSplitActive = showDesktopRightPanel && (orcaSplitStageCanOwnStage || desktopPanelMode === 'sideChat') && canShowSideChatPanel && !fileWorkspaceOpen && !desktopMotionWorkspace;
    const orcaStageWidth = workspaceRowWidth || Math.max(0, windowWidth - (desktopLeftSidebarVisible ? desktopLeftSidebarWidth : 0));
    const orcaStageHeight = workspaceRowHeight || windowHeight;

    const renderSplitFilesPane = canShowFilePanel ? (
        mode: 'changes' | 'allFiles',
        onModeChange: (nextMode: 'changes' | 'allFiles') => void,
        options?: { active?: boolean },
    ) => {
        const paneVisible = options?.active ?? true;
        return (
            <FilesSidebar
                active={paneVisible}
                transparentBackground={dreamskin}
                allFilesContent={fileWorkspace?.enabled && paneVisible ? <WorkspaceDirectoryTree sessionId={sessionId} /> : undefined}
                mode={mode}
                onAllFilesFilePress={handleAllFilesFilePress}
                onFilePress={handleSidebarFilePress}
                onModeChange={onModeChange}
                selectedPath={mode === 'changes' ? scrollToFile : fileWorkspace?.snapshot.active ?? fileViewPath}
                sessionId={sessionId}
            />
        );
    } : undefined;
    const renderSplitCapabilitiesPane = (options?: { active?: boolean }) => (
        (options?.active ?? true) ? (
            isStewardBot && session ? (
                <StewardBotWorkbench session={session} />
            ) : (
                <SessionRightPanelContent
                    composerHandleRef={sessionComposerHandleRef}
                    onRevealMain={revealMainForComposer}
                    sessionId={sessionId}
                    spaceAgent={null}
                />
            )
        ) : null
    );

    // Desktop layout: chat + one independently collapsible capability panel, or full-stage
    // Orca recursive free-split workspace (horizontal + vertical splits + 4-edge tab drag)
    // when Side Chat is active. `desktop-workspace-main` stays mounted as Child #1 so
    // splitting, moving, or collapsing never unmounts Main Chat.
    return (
        <View testID="desktop-workspace-row" onLayout={event => {
            const width = Math.round(event.nativeEvent.layout.width);
            const height = Math.round(event.nativeEvent.layout.height);
            setWorkspaceRowWidth(current => current === width ? current : width);
            setWorkspaceRowHeight(current => current === height ? current : height);
        }} style={{ flex: 1, flexDirection: 'row', position: 'relative', overflow: orcaSplitStageActive ? 'hidden' : undefined, backgroundColor: dreamskin ? 'transparent' : theme.colors.groupped.background }}>
            <View
                ref={desktopMainRef}
                {...(Platform.OS === 'web' && orcaSplitStageActive && orcaMainPaneRect?.paneId ? {
                    dataSet: {
                        splitStage: sideChatRootId,
                        splitPane: orcaMainPaneRect.paneId,
                    },
                } as any : {})}
                aria-hidden={mainPaneHiddenBySplit || undefined}
                {...(Platform.OS === 'web' && mainPaneHiddenBySplit ? { inert: true } as any : {})}
                onLayout={(event) => {
                    const width = Math.round(event.nativeEvent.layout.width);
                    const height = Math.round(event.nativeEvent.layout.height);
                    setDesktopMainWidth((current) => current === width ? current : width);
                    setDesktopMainHeight((current) => current === height ? current : height);
                }}
                style={[
                    workspaceStyles.desktopMain,
                    orcaSplitStageActive && orcaMainPaneRect?.visible && {
                        position: 'absolute',
                        left: orcaMainPaneRect.x,
                        top: orcaMainPaneRect.y,
                        width: orcaMainPaneRect.width,
                        height: orcaMainPaneRect.height,
                        minWidth: 0,
                        flex: undefined,
                        zIndex: 2,
                        ...(orcaMainPaneRect.fusedHeader
                            ? { borderRadius: 20 }
                            : { borderBottomLeftRadius: 20, borderBottomRightRadius: 20 }),
                        overflow: 'hidden',
                        backgroundColor: 'transparent',
                    },
                    orcaSplitStageActive && orcaMainPaneRect !== null && !orcaMainPaneRect.visible && { display: 'none' },
                    !orcaSplitStageActive && sideChatSplitActive && { minWidth: DESKTOP_WIDE_MAIN_MIN_WIDTH },
                    (fileWorkspaceOpen || desktopMotionWorkspace) && { flexGrow: 0, flexShrink: 0, flexBasis: workspaceChatWidth, width: workspaceChatWidth, minWidth: workspaceChatMinWidth },
                    ((fileWorkspaceOpen && fileWorkspace?.maximized) || (desktopMotionWorkspace && motionLayout.chatCollapsed) || (!orcaSplitStageActive && sideChatMaximizedActive)) && { display: 'none' },
                    dreamskin && { backgroundColor: 'transparent' },
                    // Web-only: isolate the chat subtree's layout from the
                    // parent flex-row so right-panel layout work stays local.
                    Platform.OS === 'web' && ({ contain: 'layout style paint' } as any),
                ]}
                testID="desktop-workspace-main"
            >
                {dreamskin && !orcaSplitStageActive && <DesktopSkinCanvas reading photo={false} readingWidth={desktopReadingWidth} skin={desktopSkinId} />}
                <View
                    aria-hidden={mainComposerObscuredByOverlay || undefined}
                    {...(Platform.OS === 'web' && mainComposerObscuredByOverlay ? { inert: true } as any : {})}
                    style={{ flex: 1, minHeight: 0 }}
                >
                    <SideChatHostContext.Provider value={sideChatHostValue}>
                        <MainChatAnnotationDropZone
                            enabled={(orcaSplitStageActive || (canShowSideChatPanel && showDesktopRightPanel && desktopPanelMode === 'sideChat')) && !mainComposerObscuredByOverlay}
                            targetSessionId={sessionId}
                            canAcceptSource={isOwnedSideChatAnnotationSource}
                            onDropAnnotations={(payload) => { void returnAnnotationsToParent(payload.sourceSessionId, payload.annotationIds); }}
                        >
                            {mainContent}
                        </MainChatAnnotationDropZone>
                    </SideChatHostContext.Provider>
                </View>
                <View
                    pointerEvents="box-none"
                    style={{
                        position: 'absolute',
                        top: safeArea.top + headerHeight + fileHeaderTopInset,
                        left: 0,
                        right: 0,
                        bottom: 0,
                    }}
                >
                    <DesktopPresenceTransition
                        direction={overlayHistory.direction}
                        immediate={overlayHistory.immediate}
                        testID="workspace-overlay-transition"
                        transitionKey={overlayTransitionKey}
                    >
                        {diffViewOpen && canShowFilePanel ? (
                            <View style={workspaceStyles.overlaySurface} testID="workspace-diff-panel">
                                <AllFilesDiffView
                                    onHeaderRightSlotChange={publishOverlayHeaderRightSlot}
                                    scrollToFile={scrollToFile}
                                    sessionId={sessionId}
                                />
                            </View>
                        ) : fileViewPath && canShowFilePanel ? (
                            <View style={workspaceStyles.overlaySurface} testID="workspace-file-panel">
                                <FileViewPanel
                                    filePath={fileViewPath}
                                    onHeaderRightSlotChange={publishOverlayHeaderRightSlot}
                                    sessionId={sessionId}
                                />
                            </View>
                        ) : null}
                    </DesktopPresenceTransition>
                </View>
            </View>
            {fileWorkspaceOpen && fileWorkspace && <>
                {!fileWorkspace.maximized && !sideChatMaximizedActive && <FileWorkspaceResizeHandle width={desktopMainWidth || workspaceChatWidth} maximumWidth={workspaceChatMaximumWidth} />}
                <FileWorkspace hidden={sideChatMaximizedActive} sessionId={sessionId} fileTreeExpanded={showDesktopRightPanel} onToggleFileTree={() => {
                    subagentInspector?.close();
                    setDesktopPanelMode('files');
                    setSidebarMode('allFiles');
                    toggleLayoutRightSidebar();
                }} />
            </>}
            {desktopMotionWorkspace && directMotionProject && <>
                {!motionLayout.chatCollapsed && !sideChatMaximizedActive && <FileWorkspaceResizeHandle width={workspaceChatWidth} maximumWidth={workspaceChatMaximumWidth} onWidthChange={setMotionChatWidth} />}
                <View
                    testID="desktop-motion-workbench-panel"
                    pointerEvents={sideChatMaximizedActive ? 'none' : 'auto'}
                    aria-hidden={sideChatMaximizedActive || undefined}
                    {...(Platform.OS === 'web' && sideChatMaximizedActive ? { inert: true } as any : {})}
                    style={[
                        workspaceStyles.desktopMotionWorkspace,
                        desktopPaneSurface && { backgroundColor: desktopPaneSurface },
                        sideChatMaximizedActive && { display: 'none' },
                    ]}
                >
                    <View style={workspaceStyles.motionWorkspaceHeader}>
                        <Text style={{ flex: 1, fontSize: 13, color: theme.colors.text }}>{t('motionWorkbench.title')}</Text>
                        <WorkspaceButton testID="desktop-motion-toggle-chat" label={t(motionLayout.chatCollapsed ? 'fileWorkspace.restore' : 'fileWorkspace.maximize')}
                            icon={motionLayout.chatCollapsed ? 'contract-outline' : 'expand-outline'} onPress={() => setMotionChatCollapsed(!motionLayout.chatCollapsed)} />
                    </View>
                    <MotionWorkbench ref={directMotionRef} sessionId={sessionId} projectPath={directMotionProject.projectPath} visible={!sideChatMaximizedActive}
                        onClose={async () => { if (await closeDirectMotionProject()) setRightDrawerOpen(false); }} />
                </View>
            </>}
            <Animated.View
                {...(Platform.OS === 'web' ? { inert: (showDesktopRightPanel && !orcaSplitStageActive) ? undefined : true } as any : {})}
                aria-hidden={!showDesktopRightPanel || orcaSplitStageActive}
                accessibilityElementsHidden={!showDesktopRightPanel || orcaSplitStageActive}
                importantForAccessibility={(showDesktopRightPanel && !orcaSplitStageActive) ? 'auto' : 'no-hide-descendants'}
                pointerEvents={(showDesktopRightPanel && !orcaSplitStageActive) ? 'auto' : 'none'}
                style={[
                    workspaceStyles.desktopPanelClip,
                    Platform.OS === 'web'
                        ? { width: (showDesktopRightPanel && !orcaSplitStageActive) ? rightPanelWidth : 0, opacity: 1 }
                        : animatedRightPanelStyle,
                    orcaSplitStageActive && { display: 'none' },
                    !orcaSplitStageActive && sideChatMaximizedActive && { flex: 1, width: undefined },
                ]}
            >
                <View
                    {...(Platform.OS === 'web' ? {
                        dataSet: {
                            happyMotion: 'desktop-panel',
                            happyMotionSide: 'right',
                            happyMotionState: showDesktopRightPanel ? 'open' : 'closed',
                        },
                    } as any : {})}
                    style={[
                        workspaceStyles.desktopPanel,
                        Platform.OS === 'web' && workspaceStyles.desktopPanelWeb,
                        sideChatMaximizedActive
                            ? { flex: 1, left: 0, right: 0, width: undefined, paddingLeft: 0 }
                            : { width: rightPanelWidth },
                        Platform.OS === 'web' && !showDesktopRightPanel && { display: 'none' },
                    ]}
                    testID="desktop-right-panel-motion"
                >
                    {Platform.OS === 'web' && showDesktopRightPanel && !sideChatMaximizedActive && !(roleDetailOpen && desktopRightPanelCollapsed) && (
                        <DesktopPanelResizeHandle
                            accessibilityLabel={t('desktopWorkspace.resizePanel', { panel: desktopPanelLabel })}
                            offset={0}
                            placement="gap"
                            side="right"
                            testID="desktop-right-panel-gap-resize-handle"
                        />
                    )}
                    {orcaSplitStageCanOwnStage ? null : subagentSelection ? <DesktopRightPanelFrame disableResize={sideChatMaximizedActive || (roleDetailOpen && desktopRightPanelCollapsed)} surfaceColor={desktopPaneSurface} panelLabel={compactPanelLabel}>{inspectorPanel}</DesktopRightPanelFrame> : <DesktopRightPanel
                        activeTab={desktopPanelMode}
                        collapseAccessibilityLabel={t('desktopWorkspace.hidePanel', {
                            panel: desktopPanelLabel,
                        })}
                        collapseLabel={t('desktopWorkspace.hidePanelShort')}
                        disableResize={sideChatMaximizedActive || (roleDetailOpen && desktopRightPanelCollapsed)}
                        onCollapse={() => setDesktopRightPanelCollapsed(true)}
                        onTabChange={(key) => setDesktopPanelMode(key === 'workflow' ? 'workflow' : key === 'files' ? 'files' : key === 'sideChat' ? 'sideChat' : 'capabilities')}
                        showCollapseButton
                        surfaceColor={desktopPaneSurface}
                        tabs={desktopPanelTabs}
                    >
                        <DesktopPresenceTransition
                            direction={desktopPanelMode === 'capabilities' || desktopPanelMode === 'workflow' ? 'back' : 'forward'}
                            immediate={!canShowFilePanel && !canShowSideChatPanel && !hasSessionWorkflow}
                            testID="desktop-right-panel-content-transition"
                            transitionKey={desktopPanelMode}
                        >
                            {desktopPanelMode === 'workflow' && sessionWorkflowRun ? (
                                <SessionWorkflowPanel
                                    key={`${sessionId}:${sessionWorkflowRun.runId}`}
                                    machineId={session?.metadata?.machineId}
                                    run={sessionWorkflowRun}
                                    transparentBackground={dreamskin}
                                />
                            ) : desktopPanelMode === 'files' && canShowFilePanel ? (
                                <FilesSidebar
                                    active={showDesktopRightPanel}
                                    transparentBackground={dreamskin}
                                    allFilesContent={fileWorkspace?.enabled && showDesktopRightPanel ? <WorkspaceDirectoryTree sessionId={sessionId} /> : undefined}
                                    mode={sidebarMode}
                                    onAllFilesFilePress={handleAllFilesFilePress}
                                    onFilePress={handleSidebarFilePress}
                                    onModeChange={setSidebarMode}
                                    selectedPath={sidebarMode === 'changes' ? scrollToFile : fileWorkspace?.snapshot.active ?? fileViewPath}
                                    sessionId={sessionId}
                                />
                            ) : desktopPanelMode === 'sideChat' && canShowSideChatPanel && session ? (
                                <SideChatWorkspace
                                    parentRootSessionId={sideChatRootId}
                                    parentExecutionSessionId={sessionId}
                                    parentConversationSessionIds={props.conversationSessionIds}
                                    parentSession={session}
                                    active={showDesktopRightPanel && desktopPanelMode === 'sideChat' && isFocused && !subagentSelection}
                                    canShowFilePanel={canShowFilePanel}
                                    composerBottomInset={safeArea.bottom}
                                    excludedTabIds={orcaSplitStageMounted && !orcaSplitStageCanOwnStage ? dictatingSideTabIds : undefined}
                                    onOpenFiles={(mode) => {
                                        setSidebarMode(mode);
                                        setDesktopPanelMode('files');
                                    }}
                                    onOpenCapabilities={() => setDesktopPanelMode('capabilities')}
                                    renderFilesPane={renderSplitFilesPane}
                                    renderCapabilitiesPane={renderSplitCapabilitiesPane}
                                    renderDelegatedTaskPane={renderSplitDelegatedTaskPane}
                                    renderSubagentPane={renderSplitSubagentPane}
                                    resolveSubagentTabMeta={resolveSplitSubagentTabMeta}
                                    renderEmbeddedSession={renderEmbeddedSideChat}
                                    onTransferAnnotationsToTarget={transferAnnotationsToSideChat}
                                    onReturnAnnotationsToParent={returnAnnotationsToParent}
                                />
                            ) : isStewardBot && session ? (
                                <StewardBotWorkbench session={session} />
                            ) : (
                                <SessionRightPanelContent
                                    composerHandleRef={sessionComposerHandleRef}
                                    onRevealMain={revealMainForComposer}
                                    sessionId={sessionId}
                                    spaceAgent={null}
                                />
                            )}
                        </DesktopPresenceTransition>
                    </DesktopRightPanel>}
                </View>
            </Animated.View>
            {orcaSplitStageMounted && session && (
                <SideChatSplitStage
                    parentRootSessionId={sideChatRootId}
                    parentExecutionSessionId={sessionId}
                    parentConversationSessionIds={props.conversationSessionIds}
                    parentSession={session}
                    visible={orcaSplitStageActive}
                    active={orcaSplitStageActive && isFocused}
                    fuseMainHeader={showSessionHeader}
                    canShowFilePanel={canShowFilePanel}
                    canShowPrWatch={prWatchEligible}
                    composerBottomInset={safeArea.bottom}
                    onOpenFiles={(mode) => {
                        setSidebarMode(mode);
                        setDesktopPanelMode('files');
                    }}
                    onOpenCapabilities={() => setDesktopPanelMode('capabilities')}
                    renderEmbeddedSession={renderEmbeddedSideChat}
                    onTransferAnnotationsToTarget={transferAnnotationsToSideChat}
                    onReturnAnnotationsToParent={returnAnnotationsToParent}
                    stageWidth={orcaStageWidth}
                    stageHeight={orcaStageHeight}
                    paneSurfaceColor={desktopPaneSurface}
                    onMainPaneRectChange={handleOrcaMainPaneRectChange}
                    onMainPaneScrollOffsetChange={handleOrcaMainScrollOffsetChange}
                    onRegisterMainWheelForwarder={registerMainWheelForwarder}
                    renderFilesPane={renderSplitFilesPane}
                    renderCapabilitiesPane={renderSplitCapabilitiesPane}
                    renderDelegatedTaskPane={renderSplitDelegatedTaskPane}
                    renderSubagentPane={renderSplitSubagentPane}
                    resolveSubagentTabMeta={resolveSplitSubagentTabMeta}
                    onCollapseSplit={collapseSplit}
                />
            )}
        </View>
    );
});

// Hoisted so MessageComposer's React.memo doesn't see a new array ref on every keystroke
const AGENT_INPUT_AUTOCOMPLETE_PREFIXES = ['@', '/'];
const CODEX_AGENT_INPUT_AUTOCOMPLETE_PREFIXES = ['@', '/', '$'];

function isCodexSessionFlavor(flavor: string | null | undefined): boolean {
    return flavor === 'codex' || flavor === 'openai' || flavor === 'gpt';
}

// Imperative handle exposed by ChatComposer so SessionViewLoaded can read /
// clear the message text without subscribing to it (which would re-render
// the whole loaded screen on every keystroke).
type ChatComposerHandle = {
    getMessage: () => string;
    getPersistedDraft: () => string;
    getSubmission: () => {
        rawText: string;
        serializedText: string;
        references: readonly ComposerReference[];
        literalDraft: boolean;
    };
    flushDraft: () => void;
    clearMessage: () => void;
    focus?: () => void;
    setMessage: (text: string, options?: {
        literal?: boolean;
        references?: readonly ComposerReference[];
        /** True ONLY when hydrating a trusted serialized draft (e.g. legacy v1 queue recovery), never raw text insertion (V2R3-P0-1). */
        trustedPersistedDraft?: boolean;
    }) => void;
};

type ChatComposerProps = Omit<
    React.ComponentProps<typeof MessageComposer>,
    'initialValue' | 'onChangeText'
> & {
    sessionId: string;
    composerHandleRef: React.RefObject<ChatComposerHandle | null>;
    predictionSource?: ComposerPredictionSource;
};

// Owns the chat-message draft autosave. The textarea itself is uncontrolled:
// keystrokes never round-trip through React state, so the parent can stay
// stable on every keystroke and deletion doesn't batch on a busy main thread.
// `message` is a low-priority mirror. Input also reaches useDraft synchronously
// so navigation can flush characters whose mirror has not committed yet.
// Reads/clears on send go through the MultiTextInput handle imperatively.
const ChatComposer = React.memo(function ChatComposer(props: ChatComposerProps) {
    const { sessionId, composerHandleRef, predictionSource, ...rest } = props;
    const relayDraft = React.useContext(ReplyRelayDraftContext);
    // Synchronously hydrate the textarea with any saved draft (including durable
    // version-2 literal draft provenance + explicit structured references) so full
    // reloads preserve literal text and picked chips intact (V2R2-P0-1).
    const initialRawDraft = React.useMemo(() => {
        return relayDraft?.getText() ?? storage.getState().sessions[sessionId]?.draft ?? '';
    }, [sessionId, relayDraft]);
    const decodedInitialDraft = React.useMemo(
        () => decodePersistedComposerDraft(initialRawDraft),
        [initialRawDraft],
    );
    React.useEffect(() => {
        // The new execution session owns a persisted copy even without another keystroke.
        if (relayDraft?.getText() !== undefined) storage.getState().updateSessionDraft(sessionId, initialRawDraft || null);
    }, [sessionId, relayDraft, initialRawDraft]);
    const inputHandleRef = React.useRef<MessageComposerHandle>(null);
    const [message, setMessage] = React.useState(initialRawDraft);
    const getLiveText = React.useCallback(
        () => inputHandleRef.current?.getSubmissionState?.().rawText ?? decodedInitialDraft.text,
        [decodedInitialDraft.text],
    );
    const prediction = useComposerPrediction(sessionId, predictionSource, getLiveText);

    const applyDraft = React.useCallback((rawSaved: string) => {
        relayDraft?.setText(rawSaved);
        const decoded = decodePersistedComposerDraft(rawSaved);
        if (decoded.literalDraft && inputHandleRef.current?.setLiteralTextAndSelection) {
            inputHandleRef.current.setLiteralTextAndSelection(
                decoded.text,
                { start: decoded.text.length, end: decoded.text.length },
                decoded.references,
            );
        } else {
            inputHandleRef.current?.setTextAndSelection(rawSaved, { start: rawSaved.length, end: rawSaved.length });
        }
        setMessage(rawSaved);
    }, [relayDraft]);

    const { clearDraft, updateDraft, flushDraft } = useDraft(sessionId, message, applyDraft);
    const handledByPersistedRef = React.useRef(false);

    const handlePersistedDraftChange = React.useCallback((encodedDraft: string) => {
        handledByPersistedRef.current = true;
        relayDraft?.setText(encodedDraft);
        updateDraft(encodedDraft);
        React.startTransition(() => setMessage(encodedDraft));
    }, [updateDraft, relayDraft]);

    const handleChangeText = React.useCallback((semanticText: string) => {
        prediction.onTextChange(inputHandleRef.current?.getSubmissionState?.().rawText ?? semanticText);
        if (handledByPersistedRef.current) {
            handledByPersistedRef.current = false;
            return;
        }
        relayDraft?.setText(semanticText);
        updateDraft(semanticText);
        // Transition keeps the textarea responsive even when the draft
        // autosave / re-render takes longer than a frame.
        React.startTransition(() => setMessage(semanticText));
    }, [updateDraft, prediction.onTextChange, relayDraft]);

    const handleCallbacksRef = React.useRef({ clearDraft, updateDraft, flushDraft, relayDraft, sessionId });
    handleCallbacksRef.current = { clearDraft, updateDraft, flushDraft, relayDraft, sessionId };

    // Keep handle object identity stable across routine re-renders of the same
    // mounted composer (only changing on unmount/remount) so async ownership checks
    // (`composerHandleRef.current === composer`) stay true during queue edits.
    React.useImperativeHandle(composerHandleRef, () => ({
        getMessage: () => inputHandleRef.current?.getText() ?? '',
        getPersistedDraft: () => inputHandleRef.current?.getPersistedDraft?.() ?? inputHandleRef.current?.getText() ?? '',
        getSubmission: () => {
            const state = inputHandleRef.current?.getSubmissionState?.();
            if (state) return state;
            const rawText = inputHandleRef.current?.getText() ?? '';
            return {
                rawText,
                serializedText: rawText,
                references: [],
                literalDraft: false,
            };
        },
        flushDraft: () => handleCallbacksRef.current.flushDraft(
            inputHandleRef.current?.getPersistedDraft?.() ?? inputHandleRef.current?.getText(),
        ),
        clearMessage: () => {
            handleCallbacksRef.current.relayDraft?.setText('');
            inputHandleRef.current?.setTextAndSelection('', { start: 0, end: 0 });
            setMessage('');
            handleCallbacksRef.current.clearDraft();
        },
        focus: () => inputHandleRef.current?.focus(),
        setMessage: (text: string, options?: { literal?: boolean; references?: readonly ComposerReference[]; trustedPersistedDraft?: boolean }) => {
            if (options?.trustedPersistedDraft) {
                const decoded = decodePersistedComposerDraft(text);
                handleCallbacksRef.current.relayDraft?.setText(text);
                handleCallbacksRef.current.updateDraft(text);
                if (decoded.literalDraft && inputHandleRef.current?.setLiteralTextAndSelection) {
                    inputHandleRef.current.setLiteralTextAndSelection(
                        decoded.text,
                        { start: decoded.text.length, end: decoded.text.length },
                        decoded.references,
                    );
                } else {
                    inputHandleRef.current?.setTextAndSelection(text, { start: text.length, end: text.length });
                }
                inputHandleRef.current?.focus();
                setMessage(text);
                return;
            }
            // Literal text insertion (Quick Prompts, starters, delegation, literal recovery):
            // NEVER decode inserted raw text as saved composer-reference metadata (V2R3-P0-1).
            const references = options?.references ? [...options.references] : [];
            const isLiteral = Boolean(options?.literal || text.includes('<paws-context') || text.startsWith('\u0000paws-literal-draft-v1:'));
            const encoded = isLiteral || references.length > 0
                ? encodePersistedComposerDraft({ text, references, literal: isLiteral })
                : text;
            handleCallbacksRef.current.relayDraft?.setText(encoded);
            handleCallbacksRef.current.updateDraft(encoded);
            if (inputHandleRef.current?.setLiteralTextAndSelection && (isLiteral || references.length > 0)) {
                inputHandleRef.current.setLiteralTextAndSelection(
                    text,
                    { start: text.length, end: text.length },
                    references,
                );
            } else {
                inputHandleRef.current?.setTextAndSelection(text, { start: text.length, end: text.length });
            }
            inputHandleRef.current?.focus();
            setMessage(encoded);
        },
    }), []);

    return (
        <MessageComposer
            {...rest}
            ref={inputHandleRef}
            sessionId={sessionId}
            initialValue={decodedInitialDraft.text}
            initialLiteralDraft={decodedInitialDraft.literalDraft}
            initialReferences={decodedInitialDraft.references}
            onChangeText={handleChangeText}
            onPersistedDraftChange={handlePersistedDraftChange}
            predictionText={prediction.text}
            onPredictionInputActivity={prediction.onInputActivity}
            onDismissPrediction={prediction.invalidate}
        />
    );
});

function VerifiedSessionMessageContent({
    routeOwner,
    verifiedRouteOwnerEpoch,
    isLoaded,
    children,
}: {
    routeOwner: SessionRouteOwner | null;
    verifiedRouteOwnerEpoch: number | null;
    isLoaded: boolean;
    children: React.ReactNode;
}) {
    // This boundary mounts with the message subtree, after Deferred releases it.
    // Store readiness alone does not establish that ChatList has committed.
    React.useEffect(() => {
        if (!routeOwner || verifiedRouteOwnerEpoch === null || !isLoaded || Platform.OS !== 'web' || typeof requestAnimationFrame !== 'function') return;
        let cancelled = false;
        const frame = requestAnimationFrame(() => {
            if (cancelled || !sync.isSessionRouteOwner(routeOwner)) return;
            markSessionCriticalPathAppStage('web.session.latest_message_painted');
        });
        return () => { cancelled = true; cancelAnimationFrame(frame); };
    }, [isLoaded, verifiedRouteOwnerEpoch, routeOwner]);
    return <>{children}</>;
}

function SessionViewLoaded({
    sessionId,
    conversationRootId,
    conversationSessionIds,
    secondaryPane = false,
    paneActive = true,
    composerVisible = true,
    hideEmbeddedComposer = false,
    routeOwner,
    verifiedRouteOwnerEpoch,
    session,
    desktopMainWidth,
    desktopMainHeight,
    composerHandleRef,
    onManageTags,
    onRemoveTag,
    tags,
    emptyState,
    draftInsertRequest,
    onDraftInsertConsumed,
    projectTaskContext = false,
    canOpenSideChat = false,
    onOpenSideChat,
    canOpenWatchedInSplit = false,
    onOpenWatchedInSplit,
    reopenAutoAdvancePausedSeq = 0,
    onOpenWorkflowPanel,
}: {
    sessionId: string;
    conversationRootId?: string;
    conversationSessionIds: readonly string[];
    secondaryPane?: boolean;
    paneActive?: boolean;
    composerVisible?: boolean;
    hideEmbeddedComposer?: boolean;
    routeOwner: SessionRouteOwner | null;
    verifiedRouteOwnerEpoch: number | null;
    session: Session;
    desktopMainWidth: number;
    desktopMainHeight: number;
    composerHandleRef: React.RefObject<ChatComposerHandle | null>;
    onManageTags: () => void;
    onRemoveTag: (tagId: string) => void;
    tags: readonly SidebarTag[];
    emptyState?: SessionViewProps['emptyState'];
    draftInsertRequest?: SessionViewProps['draftInsertRequest'];
    onDraftInsertConsumed?: SessionViewProps['onDraftInsertConsumed'];
    projectTaskContext?: boolean;
    canOpenSideChat?: boolean;
    onOpenSideChat?: (prefillText?: string) => boolean;
    canOpenWatchedInSplit?: boolean;
    onOpenWatchedInSplit?: (sessionId: string) => boolean;
    reopenAutoAdvancePausedSeq?: number;
    onOpenWorkflowPanel?: () => void;
}) {
    const { theme } = useUnistyles();
    const fileWorkspace = useFileWorkspace();
    const router = useRouter();
    const isFocused = useIsFocused();
    const safeArea = useSafeAreaInsets();
    const { width: windowWidth } = useWindowDimensions();
    const isLandscape = useIsLandscape();
    const deviceType = useDeviceType();
    const isTablet = useIsTablet();
    const { messages, isLoaded, isAtLatest, hasMoreNewer, newerError } = useSessionMessages(sessionId);
    const sideChatRootId = conversationRootId ?? sessionId;
    const conversationRoot = useSession(conversationRootId ?? session.metadata?.conversationRootSessionId ?? sessionId);
    const annotations = useMessageAnnotations(sessionId);
    const bringBackSnippets = useBringBackSnippets(sideChatRootId);
    // A route can remount on a same-session detail return. Only conversation
    // switches request latest; the route owner survives those UI lifetimes.
    const [followLatestRequest, setFollowLatestRequest] = React.useState(
        Platform.OS === 'web' && routeOwner?.initialPosition === 'latest' ? 1 : 0,
    );
    const acknowledgedCliVersions = useLocalSetting('acknowledgedCliVersions');
    const composerLayout = getDesktopComposerLayout({
        isWeb: Platform.OS === 'web',
        isTablet,
        isMac: isRunningOnMac(),
        windowWidth,
        paneWidth: desktopMainWidth,
        paneHeight: desktopMainHeight,
        secondaryPane,
        safeAreaBottom: safeArea.bottom,
    });
    const sessionInputHorizontalPadding = composerLayout.horizontalPadding;

    // Check if CLI version is outdated and not already acknowledged
    const cliVersion = session.metadata?.version;
    const machineId = session.metadata?.machineId;
    const composerMachine = useMachine(machineId ?? '');
    const composerMachineName = composerMachine?.metadata?.displayName
        || composerMachine?.metadata?.host
        || session.metadata?.host
        || null;
    const isCliOutdated = cliVersion && !isVersionSupported(cliVersion, MINIMUM_CLI_VERSION);
    const isAcknowledged = machineId && acknowledgedCliVersions[machineId] === cliVersion;
    const shouldShowCliWarning = isCliOutdated && !isAcknowledged;

    const isSyncingResults = useSessionResultSyncing(session.id, true);
    const sessionStatus = useSessionStatus(session, isSyncingResults);
    const sessionUsage = useSessionUsage(sessionId);
    const alwaysShowContextSize = useSetting('alwaysShowContextSize');
    const agentDefaultOverrides = useSetting('agentDefaultOverrides');
    const experiments = useSetting('experiments');
    const {
        canResume,
        resumeSession,
        resumeSessionSubtitle,
        resumingSession,
        canContinue,
        continueSession,
        continuingSession,
    } = useSessionQuickActions(session);
    const isDisconnected = !sessionStatus.isConnected;
    const associations = useSessionAssociationControls({
        machineId, path: session.metadata?.path, sessionId,
        disabled: !isFocused || !!session.metadata?.conversationDeletePlan || ['archived', 'archiveRequested'].includes(session.metadata?.lifecycleState ?? ''),
        onOpenGoal: target => {
            if (!machineId) return;
            composerHandleRef.current?.flushDraft();
            router.navigate(goalAssociationWorkspaceRoute(sessionId, machineId, target));
        },
        onOpenFilm: projectId => {
            const film = associations.films.find(link => link.projectId === projectId);
            if (!film || !fileWorkspace?.openMotionProject) return;
            composerHandleRef.current?.flushDraft();
            void fileWorkspace.openMotionProject(film.projectPath, film.projectId).catch(error => {
                Modal.alert(t('common.error'), error instanceof Error ? error.message : String(error));
            });
        },
    });
    const { status: socketStatus } = useSocketStatus();
    const isRecoverableFailure = sessionStatus.state === 'failed';
    const resumeCommandBlock = getResumeCommandBlock(session);
    const permissionSelector = useSessionTaskPermission(session, !isDisconnected && paneActive);
    const getCurrentDraft = React.useCallback(
        () => composerHandleRef.current?.getPersistedDraft() ?? composerHandleRef.current?.getMessage() ?? '',
        [composerHandleRef],
    );
    const workingDirectory = useSessionWorkingDirectory(session, getCurrentDraft);
    const directorySelector = React.useMemo<SessionComposerDirectorySelectorConfig | undefined>(() => {
        if (!workingDirectory.currentPath || !workingDirectory.machineId) {
            return undefined;
        }
        return {
            currentPath: workingDirectory.currentPath,
            currentPathLabel: workingDirectory.isScratch ? t('directoryPicker.noProject') : workingDirectory.currentPathLabel,
            homeDir: workingDirectory.homeDir,
            isScratch: workingDirectory.isScratch,
            machineId: workingDirectory.machineId,
            machineOnline: workingDirectory.machineOnline,
            recentPaths: workingDirectory.recentPaths,
            switching: workingDirectory.switching,
            onSwitch: async (path: string) => {
                const result = await workingDirectory.switchDirectory(path);
                return result.success ? { success: true } : result;
            },
        };
    }, [workingDirectory]);

    const nextTurnModes = React.useMemo(() => resolveRunningSessionTurnModes({
        session,
        agentDefaultOverrides,
        translate: t,
    }), [agentDefaultOverrides, session]);
    const agyConfig = useAgyConfig(sessionId, session.metadata?.flavor);
    const handleModelChange = React.useCallback((key: string) => {
        if (session.metadata?.flavor === 'antigravity') { void agyConfig.apply({ model: key }); return; }
        storage.getState().updateSessionModelMode(sessionId, key);
        if (!supportsCodexFast(session.metadata, key)) {
            storage.getState().updateSessionFastMode(sessionId, false);
        }
    }, [session.metadata, sessionId, agyConfig.apply]);
    const handleEffortChange = React.useCallback((key: string) => {
        if (session.metadata?.flavor === 'antigravity') { void agyConfig.apply({ effort: key }); return; }
        storage.getState().updateSessionEffortLevel(sessionId, key);
    }, [sessionId, session.metadata?.flavor, agyConfig.apply]);
    const handleFastModeChange = React.useCallback((enabled: boolean) => {
        storage.getState().updateSessionFastMode(sessionId, enabled);
    }, [sessionId]);
    const handleRefreshModels = React.useCallback(() => sessionRefreshModels(sessionId), [sessionId]);
    const modeSelector = React.useMemo(() => ({
        agentId: session.metadata?.flavor === 'gpt' || session.metadata?.flavor === 'openai'
            ? 'codex'
            : (session.metadata?.flavor ?? 'claude'),
        preferModelList: nextTurnModes.availableModels.length > 1,
        unifiedCodex: session.metadata?.flavor === 'codex',
        refreshScope: sessionId,
        online: !isDisconnected && !agyConfig.busy && paneActive,
        model: nextTurnModes.modelMode,
        modelOptions: nextTurnModes.availableModels,
        effort: nextTurnModes.effortLevel,
        effortOptions: nextTurnModes.availableEffortLevels,
        onReset: session.metadata?.flavor === 'codex' ? () => {
            const defaults = resolveAgentDefaultConfig(agentDefaultOverrides, 'codex');
            const model = codexCatalogDefault(nextTurnModes.availableModels, defaults.modelMode)?.key ?? 'default';
            const efforts = getEffortLevelsForModel('codex', model, session.metadata);
            storage.getState().updateSessionModelMode(sessionId, model);
            storage.getState().updateSessionEffortLevel(sessionId, efforts.find(e => e.key === defaults.effortLevel)?.key ?? 'default');
            storage.getState().updateSessionFastMode(sessionId, false);
        } : undefined,
        onModelChange: handleModelChange,
        onRefreshModels: (session.metadata?.flavor === 'codex' && session.metadata?.capabilities?.codexModelCatalogRefresh)
            || (session.metadata?.flavor === 'claude' && session.metadata?.capabilities?.claudeModelCatalogRefresh) ? handleRefreshModels : undefined,
        onEffortChange: handleEffortChange,
        fastMode: session.fastMode === true,
        supportsFast: nextTurnModes.supportsFast,
        onFastModeChange: handleFastModeChange,
    }), [agentDefaultOverrides, session.metadata, agyConfig.busy, handleEffortChange, handleFastModeChange, handleModelChange, handleRefreshModels, isDisconnected, nextTurnModes, paneActive, session.fastMode, session.metadata?.flavor, session.metadata?.capabilities?.codexModelCatalogRefresh, session.metadata?.capabilities?.claudeModelCatalogRefresh, sessionId]);

    // Attachment state（图片/音视频，会话内默认可用）。pickAttachment 弹出
    // 图片/音视频选择器；音视频不支持的 flavor 由 sendMessage 兜底提示。
    const attachmentDraft = useSessionAttachmentDraft(sessionId);
    const relayDraft = useReplyRelayDraft(attachmentDraft);
    const { selectedImages, pickImages, pickAttachment, removeImage, clearImages, addImages, prepareAddImages } = useImagePicker({ selection: relayDraft.selection ?? attachmentDraft });
    const selectedImagesRef = React.useRef(selectedImages);
    selectedImagesRef.current = selectedImages;

    // The editor receives a copy; its durable recovery stays until a later
    // explicit submission has persisted fresh attachment keys and message data.
    const editingRecovery = React.useRef<ReturnType<typeof copyConversationSwitchDraftRecovery>>(undefined);
    const [editingRecoveryId, setEditingRecoveryId] = React.useState<string | null>(null);
    const retireEditedRecovery = async (recovery: ReturnType<typeof copyConversationSwitchDraftRecovery>) => {
        if (!recovery) return;
        try { await recovery.accepted(); } catch { /* Keep uncertain storage inert. */ }
        if (editingRecovery.current === recovery) editingRecovery.current = undefined;
    };

    const agentComposer = useSessionAgentComposer({
        session, base: modeSelector, paneActive,
        preserveReplyDraft: () => {
            const composer = composerHandleRef.current;
            composer?.flushDraft();
            relayDraft.store?.begin(composer?.getPersistedDraft() ?? composer?.getMessage() ?? '', selectedImagesRef.current);
        },
        replyMessage: isLoaded && isAtLatest && !hasMoreNewer && !newerError && !isDisconnected && !isSyncingResults
            && ['idle', 'completed'].includes(sessionStatus.state) && !session.thinking
            && !Object.keys(session.agentState?.requests ?? {}).length && !session.hasPendingLocalMessages
            && !session.agentState?.claudeThinking && !(session.agentState?.queuedMessages ?? 0)
            && !session.metadata?.conversationSwitch && !session.metadata?.conversationDeletePlan
            && !['archived', 'archiveRequested'].includes(session.metadata?.lifecycleState ?? '')
            ? latestRelayReply(messages) : undefined,
        flushDraft: () => composerHandleRef.current?.flushDraft(),
        readSubmission: () => {
            const composer = composerHandleRef.current;
            const account = getActiveAccountKey();
            const credentials = sync.getCredentials();
            const submittedRecovery = editingRecovery.current;
            const composerSubmission = composer?.getSubmission();
            const originalComposerMessage = composer?.getMessage() ?? '';
            const originalPersistedDraft = composer?.getPersistedDraft() ?? originalComposerMessage;
            const hasExplicitRefs = Boolean(composerSubmission?.references.length);
            const literalDraft = Boolean(composerSubmission?.literalDraft || hasExplicitRefs);
            const liveMessage = composerSubmission
                ? (literalDraft ? composerSubmission.rawText : composerSubmission.serializedText)
                : originalComposerMessage;
            const composerReferences = hasExplicitRefs
                ? composerSubmission!.references
                : undefined;
            const currentAnnotations = getMessageAnnotationsSnapshot(sessionId);
            const annotationNumberMap = !secondaryPane
                ? resolveMessageAnnotationNumbers(currentAnnotations, getTransferredAnnotations(sideChatRootId), sideChatRootId)
                : undefined;
            const annotated = prepareAnnotatedMessage(sessionId, liveMessage, annotationNumberMap);
            // Keep quoted annotations AND bring-back snippets strictly out of composer
            // reference parsing so quoted <paws-context> references are never resolved
            // as private conversation excerpts (R1-P0-4, R2-P0-4, V2R1-P0-1).
            const broughtBack = prepareBringBackMessage(sideChatRootId, '');
            const userBody = annotated.annotations.length > 0
                ? (annotated.userText ?? annotated.text)
                : annotated.text;
            const literalAnnotationPrefix = annotated.annotations.length > 0
                ? (annotated.contextPrefix || undefined)
                : undefined;
            const submittedReference = fileWorkspace?.reference;
            const submittedImages = selectedImagesRef.current;
            let switchPreserved = false;
            const completeSubmission = (fileMessage: ReturnType<typeof buildFileContextMessage>) => {
                if (!accountRuntimeCurrent() || getActiveAccountKey() !== account || sync.getCredentials() !== credentials
                    || composerHandleRef.current !== composer) throw new Error('The conversation owner changed before preparing the message.');
                return { prompt: fileMessage.text, images: submittedImages, draftText: liveMessage,
                ...(annotated.annotations.length ? { displayText: annotated.displayText, annotations: annotated.annotations, annotationReview: annotated.annotationReview } : {}),
                ...(literalAnnotationPrefix ? { literalAnnotationPrefix } : {}),
                ...(literalDraft ? { literalDraft: true } : {}),
                ...(composerReferences ? { composerReferences } : {}),
                ...(broughtBack.snippets.length ? { bringBackSnippets: broughtBack.snippets } : {}),
                ...(fileMessage.fileReference ? { fileReference: fileMessage.fileReference } : {}),
                onPreserved: async () => {
                    switchPreserved = true;
                    await retireEditedRecovery(submittedRecovery);
                },
                onQueued: () => {
                    if (!accountRuntimeCurrent() || getActiveAccountKey() !== account || sync.getCredentials() !== credentials) return;
                    const sameMountedComposer = composerHandleRef.current === composer;
                    // Once durably preserved (or inside an embedded live side-chat tab), retire
                    // accepted annotation revisions and persisted draft text independent of mount
                    // so closing the tab mid-switch cannot let Return resend submitted pills (V2R3-P1-6).
                    if (!sameMountedComposer && !switchPreserved && !secondaryPane) return;
                    let cleanupFailed = false;
                    try { annotated.commit(); } catch { cleanupFailed = true; }
                    if (broughtBack.snippets.length > 0) {
                        try { broughtBack.commit(); } catch { cleanupFailed = true; }
                        if (broughtBack.commitDurable) {
                            void broughtBack.commitDurable().catch(() => {
                                Modal.alert(t('messageAnnotations.submitted'), t('messageAnnotations.cleanupError'));
                            });
                        }
                    }
                    if (composer && sameMountedComposer) {
                        if (fileMessage.fileReference && !fileMessage.fileReference.motion) fileWorkspace?.setReference(current => current === submittedReference ? null : current);
                        if ((composer.getPersistedDraft() ?? composer.getMessage()) === originalPersistedDraft) composer.clearMessage();
                        for (const attachment of submittedImages) removeImage(attachment.id);
                        setFollowLatestRequest(value => value + 1);
                    } else if (originalPersistedDraft) {
                        const savedDraft = storage.getState().sessions[sessionId]?.draft ?? '';
                        if (savedDraft === originalPersistedDraft) {
                            storage.getState().updateSessionDraft(sessionId, null);
                        }
                    }
                    if (cleanupFailed) Modal.alert(t('messageAnnotations.submitted'), t('messageAnnotations.cleanupError'));
                },
                };
            };
            return submittedReference?.motion && fileWorkspace?.prepareMotionContext
                ? prepareFileContextMessage(userBody, submittedReference, fileWorkspace.prepareMotionContext).then(completeSubmission)
                : completeSubmission(buildFileContextMessage(userBody, submittedReference ?? null));
        },
    });

    // Handle dismissing CLI version warning
    const handleDismissCliWarning = React.useCallback(() => {
        if (machineId && cliVersion) {
            storage.getState().applyLocalSettings({
                acknowledgedCliVersions: {
                    ...acknowledgedCliVersions,
                    [machineId]: cliVersion
                }
            });
        }
    }, [machineId, cliVersion, acknowledgedCliVersions]);

    // Memoize header-dependent styles to prevent re-renders
    const headerDependentStyles = React.useMemo(() => ({
        contentContainer: {
            flex: 1
        },
        flatListStyle: {
            marginTop: 0 // No marginTop needed since header is handled by parent
        },
    }), []);

    // handleSend reads the live message via the composer ref, so it doesn't
    // need to re-create on every keystroke.
    const sendInFlight = React.useRef(false);
    const stagedSnapshot = React.useSyncExternalStore(messageStagingQueue.subscribe, messageStagingQueue.getSnapshot, messageStagingQueue.getSnapshot);
    const discussionModes = useLocalSetting('sessionDiscussionModes');
    const discussing = Platform.OS === 'web' && discussionModes[sessionId] === true;
    const supportsDiscussion = Platform.OS === 'web' && (session.metadata?.flavor === 'codex' || session.metadata?.flavor === 'claude');
    const [continuingFailedTurn, setContinuingFailedTurn] = React.useState(false);
    const continuedFailedTurnKey = React.useRef<string | null>(null);
    const [renderedContinuedFailedTurnKey, setRenderedContinuedFailedTurnKey] = React.useState<string | null>(null);
    const failedTurn = session.agentState?.turnStatus;
    const failedTurnKey = `${failedTurn?.turnId ?? 'unknown'}:${failedTurn?.updatedAt ?? 0}`;
    const autoResumeStatus = React.useMemo(
        () => readSessionAutoResumeStatus(composerMachine, sessionId, failedTurn),
        [composerMachine, sessionId, failedTurn],
    );
    const failedTurnHasFollowUp = failedTurn?.status === 'failed' && (
        messages.some(message => message.kind === 'user-text' && message.createdAt > failedTurn.updatedAt)
        || sync.hasPendingOutboxMessagesForSession(sessionId)
    );
    const failedContinueQueued = renderedContinuedFailedTurnKey === failedTurnKey
        || continuedFailedTurnKey.current === failedTurnKey || failedTurnHasFollowUp;
    // An older history window cannot prove whether a follow-up already exists.
    const failedHistoryBehind = !isAtLatest || hasMoreNewer;
    // 历史窗口已加载时提示查看最新，避免把有意保留的阅读位置显示成永久加载。
    const failedHistoryLoading = !isLoaded || (!failedHistoryBehind && !secondaryPane && verifiedRouteOwnerEpoch === null);
    const isTaskRunning = sessionStatus.state === 'running' || sessionStatus.state === 'permission_required';
    const submitComposer = React.useCallback((delivery: 'queue' | 'steer') => {
        if (sendInFlight.current) return;
        // Block submission while a bring-back pill popover has unsaved edits (R2-P1-7).
        if (guardDirtyBringBackEditor(sideChatRootId)) return;
        const composer = composerHandleRef.current;
        const account = getActiveAccountKey();
        const credentials = sync.getCredentials();
        const submittedRecovery = editingRecovery.current;
        const composerSubmission = composer?.getSubmission();
        const originalComposerMessage = composer?.getMessage() ?? '';
        const originalPersistedDraft = composer?.getPersistedDraft() ?? originalComposerMessage;
        const hasExplicitRefs = Boolean(composerSubmission?.references.length);
        const literalDraft = Boolean(composerSubmission?.literalDraft || hasExplicitRefs);
        const liveMessage = composerSubmission
            ? (literalDraft ? composerSubmission.rawText : composerSubmission.serializedText)
            : originalComposerMessage;
        const composerReferences = hasExplicitRefs
            ? composerSubmission!.references
            : undefined;
        const submittedReference = fileWorkspace?.reference;
        const preCheckAnnotations = getMessageAnnotationsSnapshot(sessionId);
        const preCheckBringBack = prepareBringBackMessage(sideChatRootId, '');
        if (preCheckAnnotations.length > 0 || liveMessage.trim() || (composerReferences?.length ?? 0) > 0 || preCheckBringBack.snippets.length > 0 || selectedImages.length > 0) {
            const attachments = selectedImages.length > 0 ? selectedImages : undefined;
            sendInFlight.current = true;
            // Serialize live-session annotation Send with Return/Move transfers on `sessionId`
            // so concurrent Send and Return can never consume the same annotation (V2R1-P1-3).
            void runDraftExclusive(sessionId, async () => {
                let fileMessage: Awaited<ReturnType<typeof prepareFileContextMessage>>;
                try {
                    if (!accountRuntimeCurrent() || getActiveAccountKey() !== account || sync.getCredentials() !== credentials
                        || composerHandleRef.current !== composer) return;
                    const liveAnnotations = getMessageAnnotationsSnapshot(sessionId);
                    const annotationNumberMap = !secondaryPane
                        ? resolveMessageAnnotationNumbers(liveAnnotations, getTransferredAnnotations(sideChatRootId), sideChatRootId)
                        : undefined;
                    const annotated = prepareAnnotatedMessage(sessionId, liveMessage, annotationNumberMap);
                    // Keep quoted annotations AND bring-back snippets strictly out of composer
                    // reference parsing so quoted <paws-context> tags are never resolved as private
                    // conversations (R1-P0-4, R2-P0-4, V2R1-P0-1).
                    const broughtBack = prepareBringBackMessage(sideChatRootId, '');
                    const userBody = annotated.annotations.length > 0
                        ? (annotated.userText ?? annotated.text)
                        : annotated.text;
                    const literalAnnotationPrefix = annotated.annotations.length > 0
                        ? (annotated.contextPrefix || undefined)
                        : undefined;
                    if (!(annotated.annotations.length > 0 || userBody.trim() || (composerReferences?.length ?? 0) > 0 || broughtBack.snippets.length > 0 || (attachments?.length ?? 0) > 0)) {
                        return;
                    }
                    // CLI slash commands are handled between turns, rather
                    // than inserted literally into the model's current turn.
                    try {
                        fileMessage = await prepareFileContextMessage(userBody, submittedReference ?? null, fileWorkspace?.prepareMotionContext);
                        if (!accountRuntimeCurrent() || getActiveAccountKey() !== account || sync.getCredentials() !== credentials
                            || composerHandleRef.current !== composer) return;
                        const submittedText = await prepareThinkingMessage(sessionId, fileMessage.text);
                        if (!accountRuntimeCurrent() || getActiveAccountKey() !== account || sync.getCredentials() !== credentials
                            || composerHandleRef.current !== composer) return;
                        const stageDelivery = (annotated.annotations.length === 0 && broughtBack.snippets.length === 0 && userBody.trimStart().startsWith('/')) ? 'queue' : delivery;
                        if (fileMessage.fileReference || annotated.annotations.length || literalAnnotationPrefix || literalDraft || composerReferences || broughtBack.snippets.length || submittedText !== fileMessage.text) await stageSessionMessage(sessionId, submittedText, attachments, stageDelivery, {
                            draftText: liveMessage,
                            ...(annotated.annotations.length ? { displayText: annotated.displayText, annotations: annotated.annotations, annotationReview: annotated.annotationReview } : {}),
                            ...(literalAnnotationPrefix ? { literalAnnotationPrefix } : {}),
                            ...(literalDraft ? { literalDraft: true } : {}),
                            ...(composerReferences ? { composerReferences } : {}),
                            ...(broughtBack.snippets.length ? { bringBackSnippets: broughtBack.snippets } : {}),
                            ...(submittedText !== fileMessage.text ? { displayText: thinkingDisplayText(liveMessage, annotated.displayText, fileMessage.fileReference?.path, t('messageQueue.attachments')) } : {}),
                            fileReference: fileMessage.fileReference,
                        });
                        else await stageSessionMessage(sessionId, submittedText, attachments, stageDelivery);
                        await retireEditedRecovery(submittedRecovery);
                    } catch (error) {
                        Modal.alert(t('common.error'), error instanceof StagedAttachmentSaveError ? t('messageQueue.attachmentsSaveFailed') : t('common.retry'));
                        return;
                    }
                    // Queue acceptance has already committed durably. Retire accepted store
                    // revisions inside the lock even if this tab/composer unmounted while
                    // staging awaited, so Return cannot resurrect submitted items (V2R2-P1-3).
                    if (!accountRuntimeCurrent() || getActiveAccountKey() !== account || sync.getCredentials() !== credentials) return;
                    let cleanupFailed = false;
                    try { annotated.commit(); } catch { cleanupFailed = true; }
                    try {
                        if (broughtBack.commitDurable) await broughtBack.commitDurable();
                        else broughtBack.commit();
                    } catch { cleanupFailed = true; }
                    if (composer && composerHandleRef.current === composer) {
                        if (fileMessage.fileReference && !fileMessage.fileReference.motion) fileWorkspace?.setReference(current => current === submittedReference ? null : current);
                        if (Platform.OS === 'web') setFollowLatestRequest(value => value + 1);
                        if ((composer.getPersistedDraft() ?? composer.getMessage()) === originalPersistedDraft) composer.clearMessage();
                        for (const attachment of attachments ?? []) removeImage(attachment.id);
                    } else if (originalPersistedDraft) {
                        // Compare-and-clear the accepted persisted text draft even if the tab unmounted
                        // while staging persisted so reload never resurrects already-sent text (V2R3-P2-8).
                        const savedDraft = storage.getState().sessions[sessionId]?.draft ?? '';
                        if (savedDraft === originalPersistedDraft) {
                            storage.getState().updateSessionDraft(sessionId, null);
                        }
                    }
                    if (cleanupFailed) Modal.alert(t('messageAnnotations.submitted'), t('messageAnnotations.cleanupError'));
                } finally { sendInFlight.current = false; }
            });
        }
    }, [composerHandleRef, secondaryPane, sessionId, sideChatRootId, selectedImages, removeImage, fileWorkspace]);
    // Keep ordinary submissions staged on every turn, including after Send now.
    // Only the explicit queue-row action inserts guidance into the active turn.
    const handleSend = React.useCallback(() => submitComposer('queue'), [submitComposer]);

    const handleContinueFailedTurn = React.useCallback(() => {
        if (failedHistoryBehind && !failedHistoryLoading && !failedContinueQueued && !sendInFlight.current) {
            setFollowLatestRequest(value => value + 1);
            return;
        }
        if (failedHistoryLoading && newerError && !failedHistoryBehind) {
            if (sendInFlight.current) return;
            sendInFlight.current = true;
            setContinuingFailedTurn(true);
            void sync.retryLatestMessageVerification(sessionId).finally(() => {
                sendInFlight.current = false;
                setContinuingFailedTurn(false);
            });
            return;
        }
        if (sendInFlight.current || continuedFailedTurnKey.current === failedTurnKey
            || failedContinueQueued || failedHistoryLoading || failedHistoryBehind) return;
        sendInFlight.current = true;
        setContinuingFailedTurn(true);
        void (async () => {
            try {
                if (discussing) await stageSessionMessage(sessionId, t('session.failedContinuePrompt'));
                else await sync.sendMessage(sessionId, t('session.failedContinuePrompt'), { source: 'chat' });
                // Queue acceptance precedes worker execution; set the ref
                // synchronously so another tap cannot enqueue a duplicate.
                continuedFailedTurnKey.current = failedTurnKey;
                setRenderedContinuedFailedTurnKey(failedTurnKey);
                if (Platform.OS === 'web') setFollowLatestRequest(value => value + 1);
            } catch {
                Modal.alert(t('common.error'), t('common.retry'));
            } finally {
                sendInFlight.current = false;
                setContinuingFailedTurn(false);
            }
        })();
    }, [sessionId, discussing, failedContinueQueued, failedHistoryLoading, failedHistoryBehind, failedTurnKey, newerError]);

    const stewardDisarmAutoAdvanceRef = React.useRef<(() => void) | null>(null);
    const handleAbort = React.useCallback(() => {
        stewardDisarmAutoAdvanceRef.current?.();
        return sessionAbort(sessionId);
    }, [sessionId]);

    const handleAutocompleteSuggestions = React.useCallback((query: string) => (
        getSuggestions(sessionId, query, { flavor: session.metadata?.flavor ?? null })
    ), [sessionId, session.metadata?.flavor]);

    const autocompletePrefixes = React.useMemo(
        () => (isCodexSessionFlavor(session.metadata?.flavor) ? CODEX_AGENT_INPUT_AUTOCOMPLETE_PREFIXES : AGENT_INPUT_AUTOCOMPLETE_PREFIXES),
        [session.metadata?.flavor],
    );

    const connectionStatus = React.useMemo(() => ({
        text: sessionStatus.statusText,
        color: sessionStatus.statusColor,
        dotColor: sessionStatus.statusDotColor,
        isPulsing: sessionStatus.isPulsing,
    }), [sessionStatus.statusText, sessionStatus.statusColor, sessionStatus.statusDotColor, sessionStatus.isPulsing]);

    const usageData = React.useMemo(() => {
        const source = sessionUsage ?? session.latestUsage;
        if (!source) return undefined;
        return {
            inputTokens: source.inputTokens,
            outputTokens: source.outputTokens,
            cacheCreation: source.cacheCreation,
            cacheRead: source.cacheRead,
            contextSize: source.contextSize,
        };
    }, [sessionUsage, session.latestUsage]);

    // Trigger session visibility and initialize git status sync.
    // Embedded secondary side panes do NOT own the primary route or currentViewingSessionId (R1-P1-1).
    React.useLayoutEffect(() => {
        if (!isFocused || secondaryPane || !routeOwner) return;
        if (!sync.promoteSessionRoute(routeOwner)) return;

        // Trigger session sync
        sync.onSessionVisible(sessionId, { loadMessages: false });

        // Mark session as currently being viewed (clears unread)
        storage.getState().setCurrentViewingSession(sessionId);
        void sync.sessionRouteBecameInteractive();

        // Initialize git status sync for this session
        gitStatusSync.getSync(sessionId);

        return () => {
            // The parent SessionView owns the route lifetime. This loaded child
            // can remount during cold hydration (and StrictMode effect replay);
            // releasing the parent's owner here prevents it from being promoted
            // again and silently cancels history prefetch for a visible chat.
            const current = storage.getState().currentViewingSessionId;
            if (sync.isSessionRouteOwner(routeOwner) && current === sessionId) {
                storage.getState().setCurrentViewingSession(null);
            }
        };
    }, [sessionId, routeOwner, isFocused, secondaryPane]);

    // Track visual visibility of the primary Main pane separately from route ownership so
    // maximizing another split pane lets Main completions mark unread while preserving primary
    // route ownership, and restoring Main marks it read again (V3R2-P2-7).
    React.useEffect(() => {
        if (!isFocused || secondaryPane || !routeOwner) return;
        storage.getState().setViewingSessionVisible?.(sessionId, Boolean(paneActive));
        return () => {
            if (storage.getState().hiddenViewingSessionId === sessionId) {
                storage.getState().setViewingSessionVisible?.(sessionId, true);
            }
        };
    }, [isFocused, paneActive, routeOwner, secondaryPane, sessionId]);

    const pendingPortableFork = React.useSyncExternalStore(
        subscribePendingPortableForks,
        () => getPendingPortableFork(sessionId),
        () => null,
    );
    const stewardAvailableAgents = React.useMemo<StewardTargetAgent[]>(() => {
        const switcher = agentComposer?.modeSelector?.agentSwitcher;
        if (switcher) {
            const set = new Set<StewardTargetAgent>();
            if (['codex', 'claude', 'antigravity'].includes(switcher.id)) {
                set.add(switcher.id as StewardTargetAgent);
            }
            for (const opt of switcher.options) {
                if (['codex', 'claude', 'antigravity'].includes(opt.key)
                    && (opt.key === switcher.id || !agentComposer?.canSelectHandoffAgent || agentComposer.canSelectHandoffAgent(opt.key))) {
                    set.add(opt.key as StewardTargetAgent);
                }
            }
            return [...set];
        }
        const out: StewardTargetAgent[] = [];
        if (session.metadata?.flavor && ['codex', 'claude', 'antigravity'].includes(session.metadata.flavor)) {
            out.push(session.metadata.flavor as StewardTargetAgent);
        }
        return out;
    }, [agentComposer, session.metadata?.flavor]);

    // Check text, references, selected images, annotations, bring-back snippets, and file refs (P2-14).
    const stewardHasDraft = React.useCallback(() => {
        const sub = composerHandleRef.current?.getSubmission();
        return Boolean(
            sub?.rawText.trim()
            || (sub?.references.length ?? 0) > 0
            || selectedImagesRef.current.length > 0
            || annotations.length > 0
            || bringBackSnippets.length > 0
            || fileWorkspace?.reference,
        );
    }, [composerHandleRef, annotations.length, bringBackSnippets.length, fileWorkspace?.reference]);

    const handleStewardPrefillPrompt = React.useCallback((text: string, targetAgent?: StewardTargetAgent): boolean => {
        const composer = composerHandleRef.current;
        if (!composer) return false;
        const switcher = agentComposer?.modeSelector?.agentSwitcher;
        const activeAgent = switcher?.id ?? session.metadata?.flavor;
        if (targetAgent && targetAgent !== activeAgent) {
            const selectable = agentComposer?.canSelectHandoffAgent
                ? agentComposer.canSelectHandoffAgent(targetAgent)
                : Boolean(switcher?.options.some(opt => opt.key === targetAgent));
            if (!switcher || !selectable) {
                return false;
            }
            switcher.onSelect(targetAgent);
        }
        const sub = composer.getSubmission();
        const nextText = sub.rawText.trim() ? `${sub.rawText}\n\n${text}` : text;
        composer.setMessage(nextText, { literal: sub.literalDraft, references: sub.references });
        return true;
    }, [composerHandleRef, session.metadata?.flavor, agentComposer]);

    const stewardContextPercent = React.useMemo(() => {
        const size = usageData?.contextSize;
        if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) return null;
        return Math.min(100, Math.round((size / 200_000) * 100));
    }, [usageData?.contextSize]);

    const handleStewardOpenSideChat = React.useCallback((prefillText?: string): boolean => {
        if (!canOpenSideChat || !onOpenSideChat) return false;
        return Boolean(onOpenSideChat(prefillText));
    }, [canOpenSideChat, onOpenSideChat]);

    const handleAutoAdvanceError = React.useCallback((message: string) => {
        Modal.alert(t('common.error'), message);
    }, []);

    const rawTurnStatus = session.agentState?.turnStatus?.status;
    // Exclude cancelled/aborted/failed/running turns, result-sync gaps, and queued/staged/outbox replies (P2-1).
    const stewardTurnCompleted = !isSyncingResults
        && !newerError
        && !(session.agentState?.queuedMessages ?? 0)
        && !stagedSnapshot.messages.some(message => message.sessionId === sessionId)
        && !stagedSnapshot.barriers[sessionId]
        && !(sync.hasPendingOutboxMessagesForSession?.(sessionId) ?? false)
        && (rawTurnStatus === 'completed'
            || (rawTurnStatus === undefined && sessionStatus.state === 'idle'));

    const stewardAgent = agentComposer?.modeSelector?.agentSwitcher?.id ?? session.metadata?.flavor;
    const activePicker = agentComposer?.modeSelector ?? modeSelector;
    const preferredModel = stewardAgent === 'codex'
        ? codexCatalogDefault(activePicker.modelOptions ?? [], agentDefaultOverrides?.codex?.modelMode)?.key
        : activePicker.model?.key;
    const handoffModel = agentComposer?.preferredCodexHandoffModel;
    const steward = useSessionSteward({
        sessionId,
        conversationSessionIds,
        machineId,
        projectPath: session.metadata?.path ?? null,
        currentAgent: stewardAgent ?? null,
        preferredModels: {
            ...(handoffModel && handoffModel.length <= 128 && stewardAvailableAgents.includes('codex') ? { codex: handoffModel } : {}),
            ...(stewardAgent && preferredModel && preferredModel !== 'default' && preferredModel.length <= 128
                && !preferredModel.includes('::') && activePicker.modelOptions?.some(option => option.key === preferredModel)
                ? { [stewardAgent]: preferredModel } : {}),
        },
        availableAgents: stewardAvailableAgents,
        canOpenSideChat,
        messages,
        isFocused: isFocused && paneActive && !secondaryPane,
        isLoaded,
        verifiedTailEpoch: !isSyncingResults && !newerError ? verifiedRouteOwnerEpoch : null,
        isAtLatest,
        hasMoreNewer,
        isDisconnected,
        isTaskRunning,
        isWaitingForDelegation: isDelegationWait(sessionStatus.state),
        isTurnCompleted: stewardTurnCompleted,
        turnStatus: session.agentState?.turnStatus ?? null,
        contextUsagePercent: stewardContextPercent,
        hasDraft: stewardHasDraft,
        onPrefillPrompt: handleStewardPrefillPrompt,
        onOpenSideChat: handleStewardOpenSideChat,
        onAutoAdvanceError: handleAutoAdvanceError,
    });

    const stewardNotifySentRef = React.useRef(steward.notifyUserSent);
    stewardNotifySentRef.current = steward.notifyUserSent;
    stewardDisarmAutoAdvanceRef.current = () => {
        if (steward.autoAdvanceStatus?.enabled) {
            void steward.setAutoAdvanceEnabled(false);
        }
    };

    const navigateToWatchedSession = useNavigateToSession();
    const windowWatch = useStewardWindowWatch({
        enabled: steward.supported && steward.config.enabled && !steward.sessionMuted && isFocused && paneActive && !secondaryPane,
        currentSessionId: sessionId,
        conversationSessionIds,
        currentProjectPath: session.metadata?.path ?? null,
    });
    const [showWatchList, setShowWatchList] = React.useState(false);
    React.useEffect(() => {
        if (windowWatch.alerts.length === 0) setShowWatchList(false);
    }, [windowWatch.alerts.length]);
    React.useEffect(() => {
        setShowWatchList(false);
    }, [steward.activeSuggestionLogId]);

    const isPrWatchAlertForSession = React.useCallback((targetSessionId: string) => {
        const alert = windowWatch.alerts.find(item => item.sessionId === targetSessionId);
        return alert?.reason === 'pr_ready_to_merge'
            || alert?.reason === 'pr_conflict'
            || alert?.reason === 'pr_exhausted';
    }, [windowWatch.alerts]);

    const handleOpenWatchedSplit = React.useCallback((targetSessionId: string) => {
        const shouldOpenPrPanel = isPrWatchAlertForSession(targetSessionId);
        windowWatch.acknowledgeSession(targetSessionId);
        setShowWatchList(false);
        if (shouldOpenPrPanel) {
            useSessionActivityNavigationIntentStore.getState().requestOpenPrWatchPanel(targetSessionId, getActiveAccountKey());
            navigateToWatchedSession(targetSessionId, { directSessionRoute: true });
            return;
        }
        if (!onOpenWatchedInSplit?.(targetSessionId)) {
            navigateToWatchedSession(targetSessionId);
        }
    }, [isPrWatchAlertForSession, windowWatch, onOpenWatchedInSplit, navigateToWatchedSession]);

    const handleSwitchWatchedMain = React.useCallback((targetSessionId: string) => {
        const shouldOpenPrPanel = isPrWatchAlertForSession(targetSessionId);
        if (shouldOpenPrPanel) {
            useSessionActivityNavigationIntentStore.getState().requestOpenPrWatchPanel(targetSessionId, getActiveAccountKey());
        }
        windowWatch.acknowledgeSession(targetSessionId);
        setShowWatchList(false);
        navigateToWatchedSession(targetSessionId, shouldOpenPrPanel ? { directSessionRoute: true } : undefined);
    }, [isPrWatchAlertForSession, windowWatch, navigateToWatchedSession]);

    const canDelegateStewardSuggestion = Boolean(
        session.metadata?.capabilities?.delegation === 1 && session.metadata.capabilities.delegationRoutes === 1
        && composerMachine?.metadata?.delegationGovernance === 1 && !session.metadata.delegatedTask
        && !session.metadata.application && !session.metadata.sandbox?.enabled,
    );
    const canShowActiveStewardSuggestion = canRenderSessionStewardSuggestion({
        suggestion: steward.activeSuggestion,
        machineId,
        project: session.metadata?.path,
        logId: steward.activeSuggestionLogId,
        canDelegate: canDelegateStewardSuggestion,
    });

    const canEnableAutoAdvance = React.useMemo(
        () => isStewardAutoAdvanceEligibleSession(session, conversationRoot),
        [session, conversationRoot],
    );
    const [dismissedAutoAdvancePausedAt, setDismissedAutoAdvancePausedAt] = React.useState<number | null>(null);
    React.useEffect(() => {
        setDismissedAutoAdvancePausedAt(null);
    }, [sessionId]);
    React.useEffect(() => {
        if (reopenAutoAdvancePausedSeq > 0) {
            setDismissedAutoAdvancePausedAt(null);
        }
    }, [reopenAutoAdvancePausedSeq]);
    const showAutoAdvanceCapsule = Boolean(
        steward.autoAdvanceStatus && (
            (steward.autoAdvanceStatus.phase === 'countdown' && steward.autoAdvanceStatus.pending)
            || (
                isStewardAutoAdvanceAttentionStatus(steward.autoAdvanceStatus)
                && dismissedAutoAdvancePausedAt !== steward.autoAdvanceStatus.updatedAt
            )
        ),
    );

    const stewardMenuSection = React.useMemo(() => {
        if (!steward.supported) return null;
        return (
            <StewardContextMenuSection
                config={steward.config}
                sessionMuted={steward.sessionMuted}
                checking={steward.checking}
                recentLogs={steward.recentLogs}
                onToggleSessionMute={steward.toggleSessionMute}
                onRateLog={steward.rateLog}
                autoAdvanceSupported={steward.autoAdvanceSupported}
                autoAdvanceEligible={canEnableAutoAdvance}
                autoAdvanceStatus={steward.autoAdvanceStatus}
                autoAdvanceBusy={steward.autoAdvanceBusy}
                onToggleAutoAdvance={steward.toggleAutoAdvance}
                machineId={machineId}
            />
        );
    }, [
        steward.supported,
        steward.config,
        steward.sessionMuted,
        steward.checking,
        steward.recentLogs,
        steward.toggleSessionMute,
        steward.rateLog,
        steward.autoAdvanceSupported,
        canEnableAutoAdvance,
        steward.autoAdvanceStatus,
        steward.autoAdvanceBusy,
        steward.toggleAutoAdvance,
        machineId,
    ]);

    const hasTranscript = messages.length > 0 || !!session.metadata?.continuationOfSessionId
        || !!pendingPortableFork
        || !!session.metadata?.conversationSwitch || agentComposer?.submissionSending
        || (agentComposer?.sending && agentComposer.sendingAction === 'in-chat');
    let content = (
        <>
            {/* On Android an extra timer can expose the empty screen between
                drawer dismissal and the next transcript commit. Only mount
                eagerly when this route already has decrypted rows. */}
            <Deferred enabled={Platform.OS === 'android' && isLoaded && messages.length > 0}>
                <VerifiedSessionMessageContent
                    routeOwner={routeOwner}
                    verifiedRouteOwnerEpoch={verifiedRouteOwnerEpoch}
                    isLoaded={isLoaded}
                >
                    {hasTranscript && (
                        <StewardOptionRecommendationContext.Provider value={steward.optionRecommendationForMessage}>
                            <ChatList
                                session={session}
                                activity={
                                    isWorkflowAwaitingHuman(session.metadata?.workflowRunV1) ? (
                                        <>
                                            <SessionWorkflowGateBanner
                                                run={session.metadata?.workflowRunV1 ?? null}
                                                onOpenFlow={() => onOpenWorkflowPanel?.()}
                                            />
                                            <ConversationAgentStatus sessionId={sessionId} />
                                        </>
                                    ) : (
                                        <ConversationAgentStatus sessionId={sessionId} />
                                    )
                                }
                                replyAgentRelay={agentComposer?.replyRelay}
                                followLatestRequest={followLatestRequest}
                                desktopMainWidth={desktopMainWidth}
                            />
                        </StewardOptionRecommendationContext.Provider>
                    )}
                </VerifiedSessionMessageContent>
            </Deferred>
        </>
    );
    const appendEmptyStateDraft = React.useCallback((text: string) => {
        const composer = composerHandleRef.current;
        if (!composer) return;
        const sub = composer.getSubmission();
        if (!sub.rawText.includes(text)) {
            composer.setMessage(
                sub.rawText.trim() ? `${sub.rawText}\n\n${text}` : text,
                { literal: sub.literalDraft, references: sub.references },
            );
        }
    }, [composerHandleRef]);
    const lastDraftInsertRequestIdRef = React.useRef<string | null>(null);
    React.useEffect(() => {
        if (!draftInsertRequest?.requestId || !draftInsertRequest.text) return;
        const matchesTarget = draftInsertRequest.sessionId === sessionId
            || (conversationRootId !== undefined && draftInsertRequest.sessionId === conversationRootId)
            || conversationSessionIds.includes(draftInsertRequest.sessionId);
        if (!matchesTarget) return;
        if (lastDraftInsertRequestIdRef.current === draftInsertRequest.requestId) return;
        if (!composerHandleRef.current) return;
        lastDraftInsertRequestIdRef.current = draftInsertRequest.requestId;
        appendEmptyStateDraft(draftInsertRequest.text);
        onDraftInsertConsumed?.(draftInsertRequest.requestId);
    }, [draftInsertRequest, sessionId, conversationRootId, conversationSessionIds, appendEmptyStateDraft, composerHandleRef, onDraftInsertConsumed]);
    const placeholder = !hasTranscript ? (
        <>
            {isLoaded ? (
                typeof emptyState === 'function'
                    ? emptyState(appendEmptyStateDraft)
                    : emptyState ?? (isStewardBotSession(session)
                        ? (
                            <StewardBotEmptyState
                                session={session}
                                onPickStarter={appendEmptyStateDraft}
                                autoOnboard={isFocused && paneActive && !hideEmbeddedComposer && !isSessionArchived(session)}
                                readOnly={isRetiredAgentFlavor(session.metadata?.flavor) || isSessionArchived(session) || hideEmbeddedComposer}
                            />
                        )
                        : <EmptyMessages session={session} />)
            ) : (
                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
            )}
        </>
    ) : null;

    const effectiveAttachmentAgent = agentComposer?.pendingAgent ?? session.metadata?.flavor;
    const attachmentCapability = getAgentAttachmentCapability(effectiveAttachmentAgent);
    const canAttachInSession = attachmentCapability !== 'none';
    const imageOnlyInSession = attachmentCapability === 'image-only';
    const composer = isRetiredAgentFlavor(session.metadata?.flavor) ? null : (
        <ChatComposer
            mode="session"
            discussionMode={supportsDiscussion ? {
                active: discussing,
                disabled: isTaskRunning,
                onToggle: () => {
                    const current = storage.getState().localSettings.sessionDiscussionModes;
                    storage.getState().applyLocalSettings({ sessionDiscussionModes: { ...current, [sessionId]: !discussing } });
                },
            } : undefined}
            composerHandleRef={composerHandleRef}
            placeholder={t('session.inputPlaceholder')}
            sessionId={sessionId}
            associationMenuSection={associations.menuSection}
            stewardMenuSection={stewardMenuSection}
            aboveComposer={showAutoAdvanceCapsule ? (
                <StewardAutoAdvanceCountdownCapsule
                    status={steward.autoAdvanceStatus}
                    dismissedPausedAt={dismissedAutoAdvancePausedAt}
                    busy={steward.autoAdvanceBusy}
                    onSendNow={decisionId => { void steward.sendAutoAdvanceNow(decisionId); }}
                    onEditInstead={(decisionId, promptText) => { void steward.editAutoAdvancePending(decisionId, promptText); }}
                    onCancelOnce={decisionId => { void steward.cancelAutoAdvancePending(decisionId); }}
                    onDisable={() => { void steward.setAutoAdvanceEnabled(false); }}
                    onReenable={() => { void steward.setAutoAdvanceEnabled(true); }}
                    onDismissPaused={updatedAt => { setDismissedAutoAdvancePausedAt(updatedAt); }}
                />
            ) : windowWatch.alerts.length > 0 && (!canShowActiveStewardSuggestion || showWatchList) ? (
                <StewardWindowWatchCapsule
                    alerts={windowWatch.alerts}
                    canOpenInSplit={Boolean(canOpenWatchedInSplit && onOpenWatchedInSplit)}
                    canReturnToSuggestion={canShowActiveStewardSuggestion}
                    onOpenSplit={handleOpenWatchedSplit}
                    onSwitchMain={handleSwitchWatchedMain}
                    onAcknowledge={windowWatch.acknowledge}
                    onReturnToSuggestion={() => setShowWatchList(false)}
                />
            ) : canShowActiveStewardSuggestion && steward.activeSuggestion ? (
                <SessionStewardSuggestion
                    key={steward.activeSuggestionLogId}
                    sessionId={sessionId}
                    logId={steward.activeSuggestionLogId}
                    project={session.metadata?.path}
                    machineId={machineId}
                    suggestion={steward.activeSuggestion}
                    feedback={steward.activeSuggestionFeedback}
                    watchBadgeCount={windowWatch.alerts.length}
                    onAccept={steward.acceptSuggestion}
                    onDismiss={steward.dismissSuggestion}
                    onRate={steward.rateActiveSuggestion}
                    onOpenWatchList={() => setShowWatchList(true)}
                />
            ) : null}
            onManageDelegationRoles={() => router.push({ pathname: '/settings/delegation-roles', params: machineId ? { machineId } : {} })}
            predictionSource={{
                turnId: session.agentState?.turnStatus?.turnId ?? '',
                contextKey: JSON.stringify([session.metadata?.codexThreadId, session.metadata?.hostPid,
                    session.metadata?.codexAccountProfileId, session.metadata?.codexAccountCredentialVersion,
                    session.metadata?.currentModelCode, session.metadata?.currentThoughtLevelCode,
                    nextTurnModes.modelMode, nextTurnModes.effortLevel, session.permissionMode, session.fastMode,
                    session.metadata?.path, workingDirectory.currentPath]),
                readyToDisplay: !isSyncingResults,
                enabled: !agentComposer?.pendingAgent && isFocused && composerVisible && !isDisconnected && isLoaded && isAtLatest
                    && isCodexSessionFlavor(session.metadata?.flavor)
                    && !hasMoreNewer && session.metadata?.capabilities?.composerPrediction === true
                    && session.agentState?.turnStatus?.status === 'completed'
                    && sessionStatus.state === 'completed'
                    && !(session.agentState?.queuedMessages ?? 0)
                    && !stagedSnapshot.messages.some(message => message.sessionId === sessionId)
                    && !stagedSnapshot.barriers[sessionId]
                    && !sync.hasPendingOutboxMessagesForSession(sessionId)
                    && selectedImages.length === 0 && annotations.length === 0 && bringBackSnippets.length === 0 && !fileWorkspace?.reference
                    && !workingDirectory.switching,
            }}
            connectionStatus={connectionStatus}
            blockSend={false}
            hasContext={annotations.length > 0 || bringBackSnippets.length > 0 || !!fileWorkspace?.reference}
            contextContent={<><BringBackComposer sessionId={sideChatRootId} /><AnnotationComposer sessionId={sessionId} /><FileReferencePill /></>}
            onSend={agentComposer?.pendingAgent ? () => {
                if (guardDirtyBringBackEditor(sideChatRootId)) return;
                stewardNotifySentRef.current();
                void agentComposer.submitInChat();
            } : () => {
                stewardNotifySentRef.current();
                handleSend();
            }}
            onNewSession={agentComposer?.pendingAgent ? () => {
                if (guardDirtyBringBackEditor(sideChatRootId)) return;
                void agentComposer.submitNewSession();
            } : undefined}
            newSessionAgent={agentComposer?.pendingAgent}
            isSending={agentComposer?.sending}
            sendingAction={agentComposer?.sendingAction}
            isSendDisabled={agyConfig.busy || Boolean(agentComposer?.pendingAgent && agentComposer.disabled)}
            onQueue={!agentComposer?.pendingAgent && isTaskRunning ? handleSend : undefined}
            sendLabel={agentComposer?.pendingAgent ? t('agentInput.switchInConversation') : isTaskRunning ? t('messageQueue.enqueueSend') : undefined}
            sendHint={!agentComposer?.pendingAgent && isTaskRunning ? t('messageQueue.enqueueHint') : undefined}
            onAbort={isDisconnected ? undefined : handleAbort}
            showAbortButton={sessionStatus.state === 'running' && !agentComposer?.pendingAgent}
            selectedImages={selectedImages}
            onPickImages={canAttachInSession ? (imageOnlyInSession ? pickImages : pickAttachment) : undefined}
            onRemoveImage={removeImage}
            onAddImages={canAttachInSession ? addImages : undefined}
            onPrepareAddImages={canAttachInSession ? prepareAddImages : undefined}
            imageAttachmentsOnly={imageOnlyInSession}
            autocompletePrefixes={autocompletePrefixes}
            autocompleteSuggestions={handleAutocompleteSuggestions}
            usageData={usageData}
            alwaysShowContextSize={alwaysShowContextSize}
            paneVisible={composerVisible && isFocused}
            horizontalPadding={composerLayout.horizontalPadding}
            maxInputHeight={composerLayout.maxInputHeight}
            maxContextHeight={composerLayout.maxContextHeight}
            compact={composerLayout.compact}
            permissionSelector={discussing ? undefined : agentComposer?.permissionSelector ?? permissionSelector}
            modeSelector={agentComposer?.modeSelector ?? modeSelector}
            directorySelector={directorySelector}
            machineName={composerMachineName}
        />
    );

    // A disconnected worker can be resumed on its original machine. An online
    // worker whose previous turn failed needs a new message in this session;
    // restarting that worker would not retry the failed turn.
    const inactiveHint = (isDisconnected || isRecoverableFailure) ? (
        <CenteredInputWidth horizontalPadding={sessionInputHorizontalPadding}>
            <InactiveArchivedHint
                compact={projectTaskContext}
                resumeCommandBlock={resumeCommandBlock}
                canResume={canResume}
                resuming={resumingSession}
                onResume={resumeSession}
                onContinue={canContinue ? continueSession : undefined}
                continuing={continuingSession}
                failed={isRecoverableFailure}
                connected={!isDisconnected}
                onContinueFailed={handleContinueFailedTurn}
                continuingFailed={continuingFailedTurn}
                continueFailedQueued={failedContinueQueued}
                continueFailedHistoryLoading={failedHistoryLoading}
                continueFailedHistoryError={Boolean(newerError)}
                continueFailedHistoryBehind={failedHistoryBehind}
                unavailableMessage={resumeSessionSubtitle}
                autoResumeStatus={autoResumeStatus}
            />
        </CenteredInputWidth>
    ) : null;

    const input = (
        <>
            {!projectTaskContext && inactiveHint}
            {Platform.OS !== 'web' && (!projectTaskContext || tags.length > 0) && <CenteredInputWidth horizontalPadding={sessionInputHorizontalPadding}>
                <View style={sessionCanvasTagStyles.row} testID="session-canvas-tags">
                    {tags.length > 0 ? (
                        <>
                        {tags.map((tag) => (
                            <SessionCanvasTag
                                key={tag.id}
                                onManageTags={onManageTags}
                                onRemove={() => onRemoveTag(tag.id)}
                                tag={tag}
                            />
                        ))}
                        </>
                    ) : null}
                    <Pressable accessibilityLabel={t('sidebarLists.organizeSession')} accessibilityRole="button" onPress={onManageTags} style={({ pressed }) => [sessionCanvasTagStyles.add, pressed && sessionCanvasTagStyles.tagPressed]} testID="session-canvas-add-tag">
                        <Ionicons color={theme.colors.textLink} name="add" size={18} />
                    </Pressable>
                </View>
            </CenteredInputWidth>}
            <CenteredInputWidth horizontalPadding={sessionInputHorizontalPadding}>
                <MessageStagingQueueView
                    hint={agentComposer?.submissionHint}
                    submissionSending={agentComposer?.submissionSending}
                    messages={projectConversationStagedMessages(stagedSnapshot.messages, sessionId, conversationSessionIds).filter(message => message.id !== editingRecoveryId)}
                    executionSessionId={sessionId}
                    session={{ connected: !isDisconnected && !session.metadata?.antigravityEphemeral && socketStatus === 'connected', state: sessionStatus.state,
                        canWake: socketStatus === 'connected' && canWakeAntigravity(session, composerMachine),
                        supportsSteer: session.metadata?.capabilities?.steer === true || session.metadata?.capabilities?.codexSteer === true,
                        steerCapableAgent: session.metadata?.flavor === 'codex' || session.metadata?.flavor === 'antigravity',
                        steerBlockedByPermission: session.metadata?.flavor === 'antigravity' && sessionStatus.state === 'permission_required',
                        turnId: session.agentState?.turnStatus?.turnId }}
                    onSteer={id => {
                        const message = messageStagingQueue.getSnapshot().messages.find(item => item.id === id);
                        if (message && canSteerProjectedStagedMessage(message, sessionId)) void messageStagingQueue.steer(id);
                    }}
                    onRemove={id => { void Promise.resolve().then(async () => { await messageStagingQueue.remove(id); }).catch(() => Modal.alert(t('common.error'), t('common.retry'))); }}
                    onEdit={message => { void (async () => {
                        const isComposerOccupied = (handle: ChatComposerHandle | null | undefined) => {
                            if (!handle) return false;
                            const sub = handle.getSubmission();
                            return Boolean(sub.rawText.trim() || sub.references.length > 0 || selectedImagesRef.current.length > 0);
                        };
                        if (isComposerOccupied(composerHandleRef.current)) {
                            Modal.alert(t('messageQueue.title'), t('messageQueue.occupied'));
                            return;
                        }
                        const composer = composerHandleRef.current;
                        const account = getActiveAccountKey();
                        const credentials = sync.getCredentials();
                        const currentEditor = () => accountRuntimeCurrent() && getActiveAccountKey() === account
                            && sync.getCredentials() === credentials && composerHandleRef.current === composer;
                        if (!composer) return;
                        if (message.deliveryUncertain || message.attachmentsExpired) {
                            const names = expiredStagedAttachments(message).map(attachment => attachment.name).join('、');
                            const warning = [message.deliveryUncertain ? t('messageQueue.failed') : '',
                                ...(message.attachmentsExpired ? [t('messageQueue.attachmentsExpired'), names] : []),
                            ].filter(Boolean).join('\n');
                            if (!await Modal.confirm(t('messageQueue.title'), warning)) return;
                            // The user may have typed while the confirmation was open.
                            if (!currentEditor()) return;
                            if (isComposerOccupied(composer)) {
                                Modal.alert(t('messageQueue.title'), t('messageQueue.occupied'));
                                return;
                            }
                        }
                        if (message.manualRecovery) {
                            // No deletion or asynchronous persistence between the
                            // final editor check and copying the original values.
                            if (!currentEditor()) return;
                            if (isComposerOccupied(composer)) {
                                Modal.alert(t('messageQueue.title'), t('messageQueue.occupied'));
                                return;
                            }
                            let recovery;
                            try { recovery = copyConversationSwitchDraftRecovery(message.id); }
                            catch { Modal.alert(t('common.error'), t('common.retry')); return; }
                            if (!recovery) return;
                            try {
                                if (recovery.message.annotations) restoreAnnotatedMessage(sessionId, recovery.message.annotations);
                                if (recovery.message.bringBackSnippets) restoreBringBackSnippets(sideChatRootId, recovery.message.bringBackSnippets);
                            }
                            catch { Modal.alert(t('common.error'), t('messageAnnotations.saveError')); return; }
                            const recoveryIsLiteral = Boolean(
                                recovery.message.literalDraft
                                || (recovery.message.text === '' && recovery.message.literalAnnotationPrefix && recovery.message.draftText?.includes('<paws-context')),
                            );
                            composer.setMessage(recovery.message.draftText ?? recovery.message.text, recoveryIsLiteral
                                ? { literal: true, references: recovery.message.composerReferences }
                                : { trustedPersistedDraft: true });
                            if (recovery.message.fileReference) fileWorkspace?.setReference(recovery.message.fileReference);
                            const valid = availableStagedAttachments(recovery.message);
                            if (valid.length) addImages(valid);
                            editingRecovery.current = recovery;
                            setEditingRecoveryId(recovery.id);
                            return;
                        }
                        // Verify editor ownership BEFORE taking, and if ownership is lost or the
                        // composer becomes occupied while take awaits, preserve a durable backup
                        // so a taken message is never permanently lost (R2-P1-10, R3-P0-2).
                        if (!currentEditor()) return;
                        if (isComposerOccupied(composer)) {
                            Modal.alert(t('messageQueue.title'), t('messageQueue.occupied'));
                            return;
                        }
                        let recovered;
                        try { recovered = await messageStagingQueue.take(message.id); }
                        catch { Modal.alert(t('common.error'), t('common.retry')); return; }
                        if (!recovered) return;
                        const preserveTakenBackup = async () => {
                            try {
                                const backup = await preserveConversationSwitchDraft(sessionId, {
                                    prompt: recovered.text,
                                    draftText: recovered.draftText,
                                    displayText: recovered.displayText,
                                    annotations: recovered.annotations,
                                    annotationReview: recovered.annotationReview,
                                    literalAnnotationPrefix: recovered.literalAnnotationPrefix,
                                    literalDraft: recovered.literalDraft,
                                    composerReferences: recovered.composerReferences,
                                    bringBackSnippets: recovered.bringBackSnippets,
                                    fileReference: recovered.fileReference,
                                    images: availableStagedAttachments(recovered),
                                });
                                await backup.failed();
                            } catch { /* best-effort recovery backup */ }
                        };
                        if (!currentEditor()) {
                            await preserveTakenBackup();
                            return;
                        }
                        if (isComposerOccupied(composer)) {
                            await preserveTakenBackup();
                            Modal.alert(t('messageQueue.title'), t('messageQueue.occupied'));
                            return;
                        }
                        try {
                            if (recovered.annotations) restoreAnnotatedMessage(sessionId, recovered.annotations);
                            if (recovered.bringBackSnippets) restoreBringBackSnippets(sideChatRootId, recovered.bringBackSnippets);
                        } catch {
                            await preserveTakenBackup();
                            Modal.alert(t('common.error'), t('messageAnnotations.saveError'));
                            return;
                        }
                        const recoveredIsLiteral = Boolean(
                            recovered.literalDraft
                            || (recovered.text === '' && recovered.literalAnnotationPrefix && recovered.draftText?.includes('<paws-context')),
                        );
                        composer.setMessage(recovered.draftText ?? recovered.text, recoveredIsLiteral
                            ? { literal: true, references: recovered.composerReferences }
                            : { trustedPersistedDraft: true });
                        if (recovered.fileReference) fileWorkspace?.setReference(recovered.fileReference);
                        const valid = availableStagedAttachments(recovered);
                        if (valid?.length) addImages(valid);
                    })(); }}
                />
            </CenteredInputWidth>
            {composer}
        </>
    );


    return (
        <>
            {associations.dialogs}
            {/* CLI Version Warning Overlay - Subtle centered pill */}
            {shouldShowCliWarning && !(isLandscape && deviceType === 'phone') && (
                <Pressable
                    onPress={handleDismissCliWarning}
                    style={{
                        position: 'absolute',
                        top: 8, // Position at top of content area (padding handled by parent)
                        alignSelf: 'center',
                        backgroundColor: '#FFF3CD',
                        borderRadius: 100, // Fully rounded pill
                        paddingHorizontal: 14,
                        paddingVertical: 7,
                        flexDirection: 'row',
                        alignItems: 'center',
                        zIndex: 998, // Below voice bar but above content
                        shadowColor: '#000',
                        shadowOffset: { width: 0, height: 2 },
                        shadowOpacity: 0.15,
                        shadowRadius: 4,
                        elevation: 4,
                    }}
                >
                    <Ionicons name="warning-outline" size={14} color="#FF9500" style={{ marginRight: 6 }} />
                    <Text style={{
                        fontSize: 12,
                        color: '#856404',
                        fontWeight: '600'
                    }}>
                        {t('sessionInfo.cliVersionOutdated')}
                    </Text>
                    <Ionicons name="close" size={14} color="#856404" style={{ marginLeft: 8 }} />
                </Pressable>
            )}

            {/* Main content area - no padding since header is overlay */}
            <View style={{ flexBasis: 0, flexGrow: 1, flexShrink: 1, minHeight: 0, paddingBottom: safeArea.bottom + (Platform.OS !== 'web' && isRunningOnMac() ? 8 : 0) }}>
                <AgentContentView
                    content={content}
                    input={hideEmbeddedComposer ? null : input}
                    placeholder={projectTaskContext && placeholder ? <>{inactiveHint}{placeholder}</> : placeholder}
                    conversationFirst={projectTaskContext}
                    inputAccessory={projectTaskContext && !placeholder ? inactiveHint : undefined}
                />
            </View >

            {/* Back button for landscape phone mode when header is hidden */}
            {
                !projectTaskContext && isLandscape && deviceType === 'phone' && (
                    <Pressable
                        onPress={() => router.back()}
                        style={{
                            position: 'absolute',
                            top: safeArea.top + 8,
                            left: 16,
                            width: 44,
                            height: 44,
                            borderRadius: 22,
                            backgroundColor: `rgba(${theme.dark ? '28, 23, 28' : '255, 255, 255'}, 0.9)`,
                            alignItems: 'center',
                            justifyContent: 'center',
                            ...Platform.select({
                                ios: {
                                    shadowColor: '#000',
                                    shadowOffset: { width: 0, height: 2 },
                                    shadowOpacity: 0.1,
                                    shadowRadius: 4,
                                },
                                android: {
                                    elevation: 2,
                                }
                            }),
                        }}
                        hitSlop={15}
                    >
                        <Ionicons
                            name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
                            size={Platform.select({ ios: 28, default: 24 })}
                            color="#000"
                        />
                    </Pressable>
                )
            }

        </>
    )
}

function SessionCanvasTag({
    onManageTags,
    onRemove,
    tag,
}: {
    onManageTags: () => void;
    onRemove: () => void;
    tag: SidebarTag;
}) {
    const { theme } = useUnistyles();
    const removable = Platform.OS === 'web';
    const [hovered, setHovered] = React.useState(false);
    const [removeFocused, setRemoveFocused] = React.useState(false);
    const showRemove = removable && (hovered || removeFocused);

    return (
        <View style={sessionCanvasTagStyles.tag}>
            <Pressable
                accessibilityLabel={`${t('sidebarLists.organizeSession')}: #${tag.name}`}
                accessibilityRole="button"
                onHoverIn={removable ? () => setHovered(true) : undefined}
                onHoverOut={removable ? () => setHovered(false) : undefined}
                onPress={onManageTags}
                style={({ pressed }) => [
                    sessionCanvasTagStyles.tagLabel,
                    pressed && sessionCanvasTagStyles.tagPressed,
                ]}
                testID={`session-canvas-tag-${tag.id}`}
            >
                <Text numberOfLines={1} style={sessionCanvasTagStyles.tagText}>#{tag.name}</Text>
            </Pressable>
            {removable ? (
                <Pressable
                    accessibilityLabel={`${t('common.delete')} #${tag.name}`}
                    accessibilityRole="button"
                    onBlur={() => setRemoveFocused(false)}
                    onFocus={() => setRemoveFocused(true)}
                    onHoverIn={() => setHovered(true)}
                    onHoverOut={() => setHovered(false)}
                    onPress={onRemove}
                    style={({ pressed }) => [
                        sessionCanvasTagStyles.remove,
                        showRemove ? sessionCanvasTagStyles.removeVisible : sessionCanvasTagStyles.removeHidden,
                        pressed && sessionCanvasTagStyles.removePressed,
                    ]}
                    testID={`session-canvas-remove-tag-${tag.id}`}
                >
                    <Ionicons color={theme.colors.textSecondary} name="close" size={13} />
                </Pressable>
            ) : null}
        </View>
    );
}

export function InactiveArchivedHint(props: {
    compact?: boolean;
    resumeCommandBlock: NonNullable<ReturnType<typeof getResumeCommandBlock>> | null;
    canResume: boolean;
    resuming: boolean;
    onResume: () => void;
    onContinue?: () => void;
    continuing?: boolean;
    failed?: boolean;
    connected?: boolean;
    onContinueFailed?: () => void;
    continuingFailed?: boolean;
    continueFailedQueued?: boolean;
    continueFailedHistoryLoading?: boolean;
    continueFailedHistoryBehind?: boolean;
    continueFailedHistoryError?: boolean;
    unavailableMessage?: string;
    autoResumeStatus?: SessionAutoResumeStatus | null;
}) {
    const { theme } = useUnistyles();
    const hintTextStyle = {
        color: theme.colors.agentEventText,
        fontSize: 13,
        lineHeight: 18,
        textAlign: 'left' as const,
    };

    const autoResume = props.failed ? props.autoResumeStatus ?? null : null;
    const [countdownNow, setCountdownNow] = React.useState(() => Date.now());
    React.useEffect(() => {
        if (autoResume?.state !== 'scheduled' || typeof autoResume.nextAttemptAt !== 'number') {
            return;
        }
        const remainingMs = autoResume.nextAttemptAt - Date.now();
        if (remainingMs <= 0) return;
        const timer = setTimeout(() => {
            setCountdownNow(Date.now());
        }, Math.min(1_000, remainingMs));
        return () => clearTimeout(timer);
    }, [autoResume?.state, autoResume?.nextAttemptAt, countdownNow]);
    const primaryHintText = (() => {
        if (autoResume) {
            switch (autoResume.state) {
                case 'scheduled':
                    return t('session.autoResumeScheduled', {
                        attempt: autoResume.attempt,
                        maxAttempts: autoResume.maxAttempts,
                        seconds: formatAutoResumeWaitSeconds(autoResume.nextAttemptAt, countdownNow),
                    });
                case 'resuming':
                    return t('session.autoResumeResuming', {
                        attempt: autoResume.attempt,
                        maxAttempts: autoResume.maxAttempts,
                    });
                case 'exhausted':
                    return t('session.autoResumeExhausted', {
                        attempt: autoResume.attempt,
                        maxAttempts: autoResume.maxAttempts,
                    });
                case 'skipped':
                    return t('session.autoResumeSkipped');
            }
        }
        return props.failed
            ? (props.connected ? t('session.failedConnected')
                : props.canResume ? t('session.failedRecoveryAvailable') : props.unavailableMessage)
            : t('session.inactiveArchived');
    })();
    const autoResumeBusy = autoResume?.state === 'resuming';
    const showAutoResumeReason = Boolean(
        autoResume?.reason && (autoResume.state === 'exhausted' || autoResume.state === 'skipped'),
    );

    return (
        <View style={{
            paddingTop: props.compact ? 6 : 12,
            paddingBottom: props.compact ? 6 : 10,
            gap: props.compact ? 6 : 10,
            alignItems: 'stretch',
        }}>
            <View style={{ paddingHorizontal: 8, gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {autoResumeBusy ? (
                        <ActivityIndicator size="small" color={theme.colors.agentEventText} />
                    ) : null}
                    <Text testID={autoResume ? `auto-resume-status-${autoResume.state}` : undefined} style={[hintTextStyle, { flex: 1 }]}>
                        {primaryHintText}
                    </Text>
                </View>
                {showAutoResumeReason ? (
                    <Text numberOfLines={2} style={[hintTextStyle, { fontSize: 12 }]}>
                        {t('session.autoResumeReason', { reason: autoResume!.reason! })}
                    </Text>
                ) : null}
                {props.canResume || props.connected || autoResume ? null : props.resumeCommandBlock && (
                    <Text style={hintTextStyle}>
                        {t('session.resumeFromTerminal')}
                    </Text>
                )}
            </View>
            <View style={{ flexDirection: props.compact ? 'row' : 'column', ...(props.compact ? { flexWrap: 'wrap' as const } : {}), gap: props.compact ? 6 : 10 }}>
            {props.failed && props.connected && props.onContinueFailed ? (
                <Pressable
                    testID="failed-session-continue-button"
                    accessibilityRole="button"
                    onPress={props.onContinueFailed}
                    disabled={autoResumeBusy || props.continuingFailed || props.continueFailedQueued || (props.continueFailedHistoryLoading && !props.continueFailedHistoryError)}
                    style={({ pressed }) => ({
                        height: 40,
                        ...(props.compact ? { flex: 1, minWidth: 0 } : {}),
                        borderRadius: 10,
                        backgroundColor: theme.colors.button.primary.background,
                        opacity: autoResumeBusy || props.continuingFailed || props.continueFailedQueued || (props.continueFailedHistoryLoading && !props.continueFailedHistoryError) ? 0.6 : pressed ? 0.8 : 1,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginHorizontal: props.compact ? 0 : 8,
                    })}
                >
                    {props.continuingFailed ? (
                        <ActivityIndicator size="small" color={theme.colors.button.primary.tint} />
                    ) : (
                        <Text numberOfLines={props.compact ? 2 : undefined} style={{ color: theme.colors.button.primary.tint, fontSize: props.compact ? 12 : 15, fontWeight: '600' }}>
                            {props.continueFailedQueued ? t('status.queued', { count: 1 })
                                : props.continueFailedHistoryLoading ? t(props.continueFailedHistoryError ? 'common.retry' : 'common.loading')
                                : props.continueFailedHistoryBehind ? t('session.failedContinueViewLatest')
                                : t('session.failedContinueTask')}
                        </Text>
                    )}
                </Pressable>
            ) : props.canResume ? (
                <Pressable
                    testID="session-resume-button"
                    accessibilityRole="button"
                    onPress={props.onResume}
                    disabled={autoResumeBusy || props.resuming}
                    style={({ pressed }) => ({
                        height: 40,
                        ...(props.compact ? { flex: 1, minWidth: 0 } : {}),
                        borderRadius: 10,
                        backgroundColor: theme.colors.button.primary.background,
                        opacity: autoResumeBusy || props.resuming ? 0.6 : pressed ? 0.8 : 1,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginHorizontal: props.compact ? 0 : 8,
                    })}
                >
                    {props.resuming ? (
                        <ActivityIndicator size="small" color={theme.colors.button.primary.tint} />
                    ) : (
                        <Text numberOfLines={props.compact ? 2 : undefined} style={{ color: theme.colors.button.primary.tint, fontSize: props.compact ? 12 : 15, fontWeight: '600' }}>
                            {t('sessionInfo.resumeSession')}
                        </Text>
                    )}
                </Pressable>
            ) : props.resumeCommandBlock && (
                <ResumeCommandCopyBlock resumeCommandBlock={props.resumeCommandBlock} />
            )}
            {props.onContinue && <Pressable accessibilityRole="button" accessibilityLabel={t('session.continueFresh')}
                onPress={props.onContinue} disabled={props.continuing}
                style={({ pressed }) => ({ padding: 12, marginHorizontal: props.compact ? 0 : 8, borderRadius: 10,
                    ...(props.compact ? { flex: 1, minWidth: 0 } : {}),
                    backgroundColor: pressed ? theme.colors.surfacePressed : theme.colors.surface,
                    alignItems: 'center', opacity: props.continuing ? 0.6 : 1 })}>
                <Text numberOfLines={props.compact ? 2 : undefined} style={{ color: theme.colors.text, fontWeight: '600', fontSize: props.compact ? 12 : undefined }}>{t(props.continuing ? 'session.continueCreating' : 'session.continueFresh')}</Text>
            </Pressable>}
            </View>
        </View>
    );
}

function ResumeCommandCopyBlock({ resumeCommandBlock }: {
    resumeCommandBlock: NonNullable<ReturnType<typeof getResumeCommandBlock>>;
}) {
    const { theme } = useUnistyles();
    const [copied, setCopied] = React.useState(false);

    return (
        <Pressable
            onPress={async () => {
                await Clipboard.setStringAsync(resumeCommandBlock.copyText);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
            }}
            style={{
                minHeight: 48,
                borderRadius: 14,
                backgroundColor: theme.colors.surfaceHigh,
                flexDirection: 'row',
                gap: 8,
                paddingHorizontal: 16,
                paddingVertical: 12,
                alignItems: 'flex-start',
            }}
        >
            <View style={{ flex: 1 }}>
                {resumeCommandBlock.lines.map((line, index) => (
                    <Text
                        key={`${line}-${index}`}
                        style={{
                            color: theme.colors.text,
                            fontSize: 13,
                            lineHeight: 18,
                            fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
                        }}
                    >
                        {line}
                    </Text>
                ))}
            </View>
            <Ionicons
                name={copied ? 'checkmark' : 'copy-outline'}
                size={16}
                color={copied ? '#30D158' : theme.colors.textSecondary}
                style={{ marginTop: 1 }}
            />
        </Pressable>
    );
}

function CenteredInputWidth(props: {
    children: React.ReactNode;
    horizontalPadding: number;
}) {
    const readingWidth = useDesktopReadingWidth();
    return (
        <View style={{
            width: '100%',
            paddingHorizontal: props.horizontalPadding,
            alignItems: 'center',
        }}>
            <View style={{
                width: '100%',
                maxWidth: readingWidth,
            }}>
                {props.children}
            </View>
        </View>
    );
}

const sessionHeaderTitleStyles = StyleSheet.create((theme) => ({
    headerTitleWrapper: {
        position: 'relative',
        flex: 1,
        variants: {
            headerTitleDensity: {
                regular: {
                    minWidth: 64,
                },
                compact: {
                    minWidth: 39,
                },
            },
        },
    },
    headerTitleLine: {
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        variants: {
            headerTitleDensity: {
                regular: {
                    gap: 8,
                },
                compact: {
                    gap: 0,
                },
            },
        },
    },
    headerTitleTarget: {
        minHeight: 40,
        minWidth: 32,
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        overflow: 'hidden',
    },
    headerTitleText: {
        flex: 1,
        minWidth: 0,
        color: theme.colors.header.tint,
        fontSize: 14,
        fontWeight: '600',
    },
    headerTitleInput: {
        minHeight: 32,
        flex: 1,
        minWidth: 0,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderWidth: 1,
        borderRadius: 8,
        borderColor: theme.colors.textLink,
        color: theme.colors.header.tint,
        fontSize: 14,
        fontWeight: '600',
        ...Platform.select({ web: { outlineStyle: 'none' } as any, default: {} }),
    },
    tagResults: {
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.divider,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        left: 0,
        maxHeight: 280,
        minWidth: 220,
        overflow: 'hidden',
        position: 'absolute',
        top: 38,
        width: '100%',
        zIndex: 1200,
        shadowColor: theme.colors.shadow.color,
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: theme.colors.shadow.opacity,
        shadowRadius: 18,
    },
    tagResult: {
        alignItems: 'center',
        flexDirection: 'row',
        gap: 8,
        minHeight: 40,
        paddingHorizontal: 12,
    },
    tagResultActive: { backgroundColor: theme.colors.surfaceSelected },
    tagResultDisabled: { opacity: 0.45 },
    tagResultText: { color: theme.colors.text, flex: 1, fontSize: 13, fontWeight: '600' },
    tagEmpty: { color: theme.colors.textSecondary, fontSize: 12, paddingHorizontal: 12, paddingVertical: 12 },
    headerTagsButton: {
        alignItems: 'center',
        borderRadius: 12,
        flexShrink: 1,
        justifyContent: 'center',
        maxWidth: 180,
        minHeight: 28,
        minWidth: 28,
        paddingHorizontal: 8,
    },
    headerTagsButtonSelected: { backgroundColor: theme.colors.surfaceSelected },
    headerTagsButtonPressed: { backgroundColor: theme.colors.surfacePressed },
    headerTagsText: { color: theme.colors.header.tint, flexShrink: 1, fontSize: 11, fontWeight: '600' },
    headerRunStatus: {
        maxWidth: 122,
        minWidth: 0,
        flexShrink: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    headerRunStatusDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
        flexShrink: 0,
    },
    headerRunStatusText: {
        flexShrink: 1,
        fontSize: 11,
        fontWeight: '600',
    },
}));

const sessionCanvasTagStyles = StyleSheet.create((theme) => ({
    row: {
        alignItems: 'center',
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        paddingBottom: 8,
        paddingHorizontal: 6,
        paddingTop: 4,
    },
    tag: {
        alignItems: 'center',
        backgroundColor: theme.colors.surfaceSelected,
        borderRadius: 14,
        flexDirection: 'row',
        minHeight: 28,
        maxWidth: 204,
        overflow: 'hidden',
    },
    tagLabel: {
        flexShrink: 1,
        justifyContent: 'center',
        minHeight: 28,
        minWidth: 0,
        paddingHorizontal: 11,
    },
    tagPressed: { opacity: 0.72 },
    tagText: { color: theme.colors.text, fontSize: 12, fontWeight: '600' },
    remove: {
        alignItems: 'center',
        alignSelf: 'stretch',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    removeHidden: {
        opacity: 0,
        width: 0,
    },
    removeVisible: {
        opacity: 1,
        paddingRight: 7,
        width: 22,
    },
    removePressed: { backgroundColor: theme.colors.surfacePressed },
    add: {
        alignItems: 'center',
        borderColor: theme.colors.textLink,
        borderRadius: 14,
        borderWidth: 1,
        height: 28,
        justifyContent: 'center',
        width: 38,
    },
}));

const workspaceStyles = StyleSheet.create((theme) => ({
    headerIdentity: {
        flex: 1,
        alignSelf: 'stretch',
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        variants: {
            headerDensity: {
                regular: {
                    gap: 10,
                },
                compact: {
                    gap: 0,
                },
            },
        },
    },
    headerAgentChip: {
        flexShrink: 1,
        variants: {
            agentChipDensity: {
                regular: {
                    flexBasis: 160,
                    minWidth: 116,
                    maxWidth: 220,
                },
                constrained: {
                    flexBasis: 60,
                    minWidth: 60,
                    maxWidth: 60,
                },
            },
        },
    },
    headerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        variants: {
            headerDensity: {
                regular: {
                    gap: 5,
                },
                compact: {
                    gap: 3,
                },
            },
        },
    },
    headerIconWrapper: {
        position: 'relative',
        width: 40,
        height: 40,
    },
    headerIconButton: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
    },
    headerIconButtonSelected: {
        backgroundColor: theme.colors.surfacePressed,
    },
    headerIconButtonPressed: {
        opacity: 0.7,
    },
    desktopMain: {
        ...(Platform.OS === 'web' ? { borderRadius: 20, overflow: 'hidden' as const, backgroundColor: theme.colors.surface } : {}),
        flex: 1,
        minWidth: DESKTOP_MAIN_MIN_WIDTH,
    },
    overlaySurface: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: theme.colors.surface,
        pointerEvents: 'box-none',
    },
    desktopPanelClip: {
        minWidth: 0,
        alignSelf: 'stretch',
    },
    desktopMotionWorkspace: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        borderRadius: 20,
        overflow: 'hidden',
        backgroundColor: theme.colors.surface,
    },
    motionWorkspaceHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.colors.divider,
    },
    desktopPanel: {
        flex: 1,
    },
    desktopPanelWeb: {
        paddingLeft: DESKTOP_WORKSPACE_OUTER_GAP,
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
    },
}));
