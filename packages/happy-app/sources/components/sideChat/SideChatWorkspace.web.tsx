import * as React from 'react';
import { getSideChatMetadata } from '@slopus/happy-wire';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { storage, useAllSessions, useLocalSetting, useSetting } from '@/sync/storage';
import { sync } from '@/sync/sync';
import type { Session } from '@/sync/storageTypes';
import type { AgentTextMessage, Message } from '@/sync/typesMessage';
import {
    isRestrictivePermissionMode,
    resolveEffectiveSourcePermissionMode,
    resolveForkPermissionMode,
} from '@/sync/portableForkRuntime';
import { createConversationSessionResolver, getConversationSessionChain, resolveConversationSessionId } from '@/sync/conversationSession';
import { decodePersistedComposerDraft, encodePersistedComposerDraft } from '@/sync/composerReferences';
import { flushSessionDraftsStorage } from '@/sync/persistence';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import {
    archiveSideChatSession,
    listSessionSideChats,
    materializeSideChatSession,
    promoteSideChatSession,
    reconcileSideChatTargetPermissionPolicy,
    resolvePortableForkAgent,
} from '@/sync/sideChatSession';
import { messageStagingQueue, stageSessionMessage } from '@/sync/messageStagingQueueRuntime';
import { StagedAttachmentSaveError } from '@/sync/messageStagingQueue';
import { useImagePicker } from '@/hooks/useImagePicker';
import {
    clearSessionAttachmentDraft,
    getSessionAttachmentDraft,
    transferSessionAttachmentDraft,
    useSessionAttachmentDraft,
} from '@/hooks/useSessionAttachmentDraft.web';
import { getAgentAttachmentCapability, supportsAgentAttachments } from '@/utils/newSessionExperience';
import { isDraftOperationInFlight, runDraftExclusive, runDraftsExclusive } from './sideChatDraftLocks';
import {
    doesSideChatReceiptMatchText,
    flushPersistedSideChatDrafts,
    getSideChatFirstTurnReceipt,
    hashSideChatSubmittedText,
    hasSideChatFirstTurnReceipt,
    recordSideChatFirstTurnReceipt,
    retireSideChatFirstTurnReceipt,
    type SideChatFirstTurnReceipt,
} from './sideChatDraftPersistence';
import { isSessionInProgress } from '@/utils/sessionDelegation';
import { getSessionName, resolveSessionState } from '@/utils/sessionUtils';
import { describeSpawnSessionError } from '@/utils/spawnSessionError';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import {
    getAgentPermissionModeForTaskLevel,
    getTaskPermissionLevelForAgentMode,
    normalizeTaskPermissionMode,
    resolveTaskPermissionAgent,
    supportsTaskPermissionLevel,
} from '@/utils/taskPermissionModes';
import type { SessionComposerPermissionSelectorConfig } from '@/components/SessionComposerPermissionSelector';
import { MessageComposer, type MessageComposerHandle } from '@/components/MessageComposer';
import { useDictatingSplitTabIds } from '@/voice/dictatingSplitTabRegistry';
import { DesktopReadingWidthContext } from '@/components/DesktopReadingWidth';
import {
    COMPOSER_DEFAULT_WEB_READING_WIDTH,
    getDesktopComposerLayout,
    resolveSessionReadingWidth,
} from '@/components/composerLayout';
import {
    annotationDraftStore,
    listAnnotationStorageSessionIds,
    useMessageAnnotations,
} from '@/components/annotations/annotationRuntime';
import {
    AnnotationComposer,
    formatAnnotatedMessageFromSnapshot,
} from '@/components/annotations/MessageAnnotations';
import {
    getActiveAnnotationDrag,
    registerAnnotationDropTarget,
    subscribeAnnotationDragActive,
} from '@/components/annotations/annotationDrag';
import {
    clearTransferredForTarget,
    rebindTransferredTarget,
    removeTransferredAnnotation,
} from '@/components/annotations/annotationTransferTracker';
import {
    useSideChatWorkspaceStore,
    type SideChatDraftDefaults,
    type SideChatDraftTab,
    type SideChatSessionTab,
    type SideChatTab,
} from './useSideChatWorkspaceStore';
import { SideChatMessageContext } from './SideChatMessageContext';
import { buildSideChatSummaryVariants, buildSingleReplyVariants } from './summarizeSideChat';
import { bringBackDraftStore } from './bringBackRuntime';
import type {
    MainPaneBodyRect,
    SideChatSplitStageProps,
    SideChatWorkspaceProps,
    SubagentSplitTabMeta,
} from './SideChatWorkspace';
import {
    SIDE_CHAT_AGENT_DISPLAY_LABELS,
    useSideChatDraftModeSelector,
} from './useSideChatDraftModeSelector';
import {
    computeSplitLayout,
    createInitialSplitTree,
    findPaneById,
    findPaneByTabId,
    listLeaves,
    MAIN_SESSION_PANE_ID,
    MAIN_SESSION_TAB_ID,
    SPLIT_DEFAULT_GAP,
    SPLIT_MAX_LEAVES,
    SPLIT_STRIP_MAX_LEAVES,
    type SplitDropZone,
    type SplitLeafNode,
    type SplitLeafRect,
} from './splitPaneTree';
import {
    getActiveSplitTabDrag,
    registerDraggableSplitTab,
    subscribeSplitTabDragActive,
    type SplitTabDragPayload,
} from './splitTabDrag';
import {
    ChevronLeftIcon,
    ChevronRightIcon,
    CollapseSplitIcon,
    HorizontalStripIcon,
    MaximizePaneIcon,
    RestorePaneIcon,
    SplitHorizontalIcon,
    SplitPaneDropOverlay,
    SplitStageDivider,
    SplitVerticalIcon,
    StripColumnResizeHandle,
    WidenPaneIcon,
} from './SideChatSplitControls.web';
import {
    buildVisibilityFingerprint,
    computeEdgeStepScrollTarget,
    computeScrollTargetForPane,
    computeStripLayout,
    computeStripVisibility,
    getSplitStripPreferences,
    getStripPaneWidthsSnapshot,
    pruneStripPaneWidths,
    setSplitStripPreferences,
    setStripPaneWidth,
    STRIP_APPEND_SLOT_WIDTH,
    STRIP_WIDENED_TARGET_WIDTH,
    subscribeSplitStripPreferences,
    subscribeStripPaneWidths,
    type SplitStageLayoutMode,
    type SplitStripPaneRect,
    type SplitStripPreferences,
    type StripPaneStatus,
} from './splitStripLayout.web';

const EMPTY_WIDENED_PANE_IDS: ReadonlySet<string> = new Set();
const EMPTY_STRIP_PANE_WIDTHS: Readonly<Record<string, number>> = Object.freeze({});
import { SideChatStripBar, type StripBarItem } from './SideChatStripBar.web';

export function getSplitStripLayoutMode(): SplitStageLayoutMode {
    return getSplitStripPreferences().mode;
}

export function setSplitStripLayoutMode(mode: SplitStageLayoutMode): void {
    setSplitStripPreferences({ mode });
}

function useSplitStripPreferences(): SplitStripPreferences {
    return React.useSyncExternalStore(
        subscribeSplitStripPreferences,
        getSplitStripPreferences,
        getSplitStripPreferences,
    );
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (target.isContentEditable) return true;
    return Boolean(target.closest('[contenteditable="true"], [role="textbox"]'));
}

function hasOpenModalDialog(): boolean {
    if (typeof document === 'undefined') return false;
    return Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
}

function canInnerHorizontalScroll(target: EventTarget | null, boundary: HTMLElement | null, deltaX: number): boolean {
    if (!(target instanceof HTMLElement)) return false;
    let node: HTMLElement | null = target;
    while (node && node !== boundary) {
        if (node.scrollWidth > node.clientWidth + 1) {
            const overflowX = typeof window !== 'undefined' ? window.getComputedStyle(node).overflowX : '';
            if (overflowX === 'auto' || overflowX === 'scroll') {
                const maxScroll = node.scrollWidth - node.clientWidth;
                if ((deltaX > 0 && node.scrollLeft < maxScroll - 1) || (deltaX < 0 && node.scrollLeft > 1)) {
                    return true;
                }
            }
        }
        node = node.parentElement;
    }
    return false;
}

const PANE_HEADER_HEIGHT = 48;

function useActiveSplitTabDrag(): SplitTabDragPayload | null {
    return React.useSyncExternalStore(
        subscribeSplitTabDragActive,
        getActiveSplitTabDrag,
        () => null,
    );
}

function resolveSideChatTabTitle(tab: SideChatTab | { kind: 'main-session'; title: string }): string {
    if (tab.title && tab.title.trim().length > 0) return tab.title;
    switch (tab.kind) {
        case 'launcher': return t('sideChat.openPanel');
        case 'linked': return t('sideChat.linkedItems');
        case 'files': return t(tab.mode === 'changes' ? 'sideChat.diffItem' : 'sideChat.filesItem');
        case 'capabilities': return t('sideChat.capabilitiesItem');
        case 'delegated-task': return t('delegation.taskTitle');
        case 'subagent': return t('toolGroup.subagentLabel');
        default: return t('sideChat.tabTitle');
    }
}

const EMPTY_DRAFT_AUTOCOMPLETE_PREFIXES: string[] = [];

function useActiveAnnotationDrag() {
    return React.useSyncExternalStore(
        subscribeAnnotationDragActive,
        getActiveAnnotationDrag,
        () => null,
    );
}

function isEditableElement(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function hasOpenWebDialog(): boolean {
    if (typeof document === 'undefined') return false;
    return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]:not([aria-hidden="true"])')).some(el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    });
}

function SideChatLauncherView({
    parentRootSessionId,
    active,
    canShowFilePanel,
    linkedCount,
    primaryButtonRef,
    onCreateSideChat,
    onOpenFiles,
    onOpenCapabilities,
    onOpenLinked,
    onDropCreateSideChat,
}: {
    parentRootSessionId: string;
    active: boolean;
    canShowFilePanel: boolean;
    linkedCount: number;
    primaryButtonRef?: React.Ref<HTMLButtonElement>;
    onCreateSideChat: () => void;
    onOpenFiles: (mode: 'allFiles' | 'changes') => void;
    onOpenCapabilities: () => void;
    onOpenLinked: () => void;
    onDropCreateSideChat: (sourceSessionId: string, annotationIds: readonly string[]) => void;
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const activeDrag = useActiveAnnotationDrag();
    const [dragOver, setDragOver] = React.useState(false);
    const [hoveredKey, setHoveredKey] = React.useState<string | null>(null);
    const dropRef = React.useRef<HTMLDivElement>(null);
    const onDropRef = React.useRef(onDropCreateSideChat);
    onDropRef.current = onDropCreateSideChat;

    React.useEffect(() => {
        const el = dropRef.current;
        if (!el) return;
        return registerAnnotationDropTarget({
            element: el,
            targetKey: `launcher:${parentRootSessionId}`,
            onDragEnter: () => setDragOver(true),
            onDragLeave: () => setDragOver(false),
            onDrop: (payload) => {
                setDragOver(false);
                onDropRef.current(payload.sourceSessionId, payload.annotationIds);
            },
        });
    }, [parentRootSessionId]);

    // Single-letter shortcuts attach ONLY when this owning route, right panel, and launcher are visible and active.
    React.useEffect(() => {
        if (!active) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.isComposing || event.keyCode === 229) return;
            if (isEditableElement(event.target) || isEditableElement(document.activeElement)) return;
            if (hasOpenWebDialog()) return;
            const key = event.key.toLowerCase();
            if (key === 's') {
                event.preventDefault();
                onCreateSideChat();
            } else if (key === 'f' && canShowFilePanel) {
                event.preventDefault();
                onOpenFiles('allFiles');
            } else if (key === 'd' && canShowFilePanel) {
                event.preventDefault();
                onOpenFiles('changes');
            } else if (key === 'c') {
                event.preventDefault();
                onOpenCapabilities();
            } else if (key === 'l') {
                event.preventDefault();
                onOpenLinked();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [active, canShowFilePanel, onCreateSideChat, onOpenCapabilities, onOpenFiles, onOpenLinked]);

    const items: Array<{ key: string; testId: string; label: string; shortcut: string; badge?: number; onClick: () => void }> = [
        { key: 'sidechat', testId: 'sidechat-launcher-new', label: t('sideChat.newSideChat'), shortcut: 'S', onClick: onCreateSideChat },
        ...(canShowFilePanel ? [
            { key: 'files', testId: 'sidechat-launcher-files', label: t('sideChat.filesItem'), shortcut: 'F', onClick: () => onOpenFiles('allFiles') },
            { key: 'diff', testId: 'sidechat-launcher-diff', label: t('sideChat.diffItem'), shortcut: 'D', onClick: () => onOpenFiles('changes') },
        ] : []),
        { key: 'capabilities', testId: 'sidechat-launcher-capabilities', label: t('sideChat.capabilitiesItem'), shortcut: 'C', onClick: onOpenCapabilities },
        { key: 'linked', testId: 'sidechat-launcher-linked', label: t('sideChat.linkedItems'), shortcut: 'L', badge: linkedCount > 0 ? linkedCount : undefined, onClick: onOpenLinked },
    ];

    return (
        <div
            ref={dropRef}
            data-testid="sidechat-launcher"
            style={{
                flex: 1,
                width: '100%',
                minWidth: 0,
                minHeight: 0,
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                position: 'relative',
                background: dragOver ? c.surfaceSelected : 'transparent',
                outline: dragOver ? `2px dashed ${c.accent}` : activeDrag ? `1px dashed ${c.divider}` : 'none',
                outlineOffset: -8,
                borderRadius: 12,
                transition: 'background-color 140ms ease',
            }}
        >
            <div style={{ width: '100%', maxWidth: 260, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: c.textSecondary, textAlign: 'center', marginBottom: 14 }}>
                    {t('sideChat.openPanel')}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {items.map((item, idx) => {
                        const hovered = hoveredKey === item.key;
                        return (
                            <button
                                key={item.key}
                                ref={idx === 0 ? primaryButtonRef : undefined}
                                type="button"
                                data-testid={item.testId}
                                onClick={item.onClick}
                                onMouseEnter={() => setHoveredKey(item.key)}
                                onMouseLeave={() => setHoveredKey(current => (current === item.key ? null : current))}
                                style={{
                                    border: 0,
                                    background: hovered ? c.surfacePressed : 'transparent',
                                    color: c.text,
                                    borderRadius: 10,
                                    padding: '9px 12px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: 10,
                                    cursor: 'pointer',
                                    font: 'inherit',
                                    fontSize: 13,
                                    transition: 'background-color 110ms ease',
                                }}
                            >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
                                    {item.badge !== undefined && (
                                        <span style={{ fontSize: 11, color: c.textLink, background: c.surfaceSelected, borderRadius: 999, padding: '1px 6px', flexShrink: 0 }}>
                                            {item.badge}
                                        </span>
                                    )}
                                </span>
                                <kbd style={{
                                    fontSize: 11,
                                    color: c.textSecondary,
                                    background: c.surfaceHigh,
                                    border: `1px solid ${c.divider}`,
                                    borderRadius: 6,
                                    padding: '2px 6px',
                                    fontFamily: 'inherit',
                                    flexShrink: 0,
                                }}>
                                    {item.shortcut}
                                </kbd>
                            </button>
                        );
                    })}
                </div>
                {activeDrag && (
                    <div
                        data-testid="sidechat-launcher-drop-hint"
                        style={{
                            marginTop: 18,
                            padding: '10px 12px',
                            borderRadius: 10,
                            border: `1px dashed ${c.accent}`,
                            background: c.surfaceSelected,
                            color: c.accent,
                            fontSize: 12,
                            textAlign: 'center',
                        }}
                    >
                        {t('sideChat.dropToCreateHint')}
                    </div>
                )}
            </div>
        </div>
    );
}

function useWebWindowWidth(): number {
    const [width, setWidth] = React.useState<number>(() => (
        typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
            ? window.innerWidth
            : 1280
    ));
    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        const onResize = () => {
            if (Number.isFinite(window.innerWidth) && window.innerWidth > 0) {
                setWidth(current => (current === window.innerWidth ? current : window.innerWidth));
            }
        };
        onResize();
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    return width;
}

function SideChatDraftView({
    parentRootSessionId,
    parentExecutionSessionId,
    parentConversationSessionIds,
    parentSession,
    tab,
    active,
    composerBottomInset = 0,
    paneWidth,
    paneHeight,
    onTransferAnnotationsToTarget,
    onReturnAnnotationsToParent,
}: {
    parentRootSessionId: string;
    parentExecutionSessionId: string;
    parentConversationSessionIds: readonly string[];
    parentSession: Session;
    tab: SideChatDraftTab;
    active: boolean;
    composerBottomInset?: number;
    paneWidth?: number;
    paneHeight?: number;
    onTransferAnnotationsToTarget: SideChatWorkspaceProps['onTransferAnnotationsToTarget'];
    onReturnAnnotationsToParent?: SideChatWorkspaceProps['onReturnAnnotationsToParent'];
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const windowWidth = useWebWindowWidth();
    const activeDrag = useActiveAnnotationDrag();
    const [dragOver, setDragOver] = React.useState(false);
    const [paneSize, setPaneSize] = React.useState({ width: 0, height: 0 });
    const dropRef = React.useRef<HTMLDivElement>(null);
    const composerInputRef = React.useRef<MessageComposerHandle>(null);
    const sendQueuedRef = React.useRef(false);
    const materializingRef = React.useRef(tab.materializing);
    materializingRef.current = tab.materializing;

    const draftAnnotations = useMessageAnnotations(tab.draftKey);
    const attachmentDraft = useSessionAttachmentDraft(tab.draftKey);
    const {
        selectedImages,
        pickImages,
        pickAttachment,
        removeImage,
        addImages,
        prepareAddImages,
    } = useImagePicker({ selection: attachmentDraft });
    const selectedImagesRef = React.useRef(selectedImages);
    selectedImagesRef.current = selectedImages;
    const draftAttachmentCapability = getAgentAttachmentCapability(tab.agent);
    const canAttachDraft = draftAttachmentCapability !== 'none';
    const imageOnlyDraft = draftAttachmentCapability === 'image-only';
    const handleRemoveImage = React.useCallback((id: string) => {
        if (materializingRef.current) return;
        removeImage(id);
    }, [removeImage]);
    const updateDraft = useSideChatWorkspaceStore(state => state.updateDraft);
    const resetDraftLaunch = useSideChatWorkspaceStore(state => state.resetDraftLaunch);
    const promoteDraftToSession = useSideChatWorkspaceStore(state => state.promoteDraftToSession);
    const parentTitle = getSessionName(parentSession);
    const onTransferRef = React.useRef(onTransferAnnotationsToTarget);
    onTransferRef.current = onTransferAnnotationsToTarget;

    // Subscribe reactively to parent discussion mode and global permission overrides
    // so toggling read-only discussion mode immediately surfaces required policy choices (R3-P2-2).
    const discussionModes = useLocalSetting('sessionDiscussionModes');
    const agentDefaultOverrides = useSetting('agentDefaultOverrides');
    const sourceEffectivePermission = React.useMemo(
        () => resolveEffectiveSourcePermissionMode(
            parentSession,
            { agentDefaultOverrides },
            { sessionDiscussionModes: discussionModes },
        ),
        [agentDefaultOverrides, discussionModes, parentSession],
    );
    const needsPermissionPolicy = isRestrictivePermissionMode(sourceEffectivePermission)
        && tab.agent !== 'codex'
        && tab.agent !== 'claude'
        && !tab.targetPermissionMode;
    const launchLocked = tab.materializing || Boolean(tab.pendingTargetSessionId) || tab.spawnOutcomeUnknown;

    const handleSelectionPatch = React.useCallback((patch: {
        agent: SideChatDraftTab['agent'];
        modelMode: string | null;
        effortLevel: string | null;
        fastMode: boolean;
        expectedCodexAccountProfileId?: string | null;
        magpieModel?: string | null;
        targetPermissionMode?: string | null;
    }) => {
        if (!active || launchLocked) return;
        const nextSupportsDiscussion = patch.agent === 'codex' || patch.agent === 'claude';
        updateDraft(parentRootSessionId, tab.id, {
            ...patch,
            ...(patch.agent !== tab.agent ? { targetPermissionMode: undefined } : {}),
            ...(!nextSupportsDiscussion ? { discussionMode: false } : {}),
        });
    }, [active, launchLocked, parentRootSessionId, tab.agent, tab.id, updateDraft]);

    const {
        modeSelector,
        liveCodexProfile,
        codexProfileUnresolved,
        codexAccountLoading,
        codexAccountError,
        retryCodexAccounts,
        effectiveModelMode,
        effectiveEffortLevel,
        effectiveFastMode,
        machineOnline,
    } = useSideChatDraftModeSelector({
        parentSession,
        draftId: tab.id,
        agent: tab.agent,
        modelMode: tab.modelMode,
        effortLevel: tab.effortLevel,
        fastMode: tab.fastMode,
        expectedCodexAccountProfileId: tab.expectedCodexAccountProfileId,
        magpieModel: tab.magpieModel,
        launchLocked,
        active,
        onChange: handleSelectionPatch,
    });

    const parentSourceAgent = resolvePortableForkAgent(parentSession.metadata?.flavor) ?? 'claude';
    const supportsDraftDiscussion = tab.agent === 'codex' || tab.agent === 'claude';
    const draftDiscussing = supportsDraftDiscussion && tab.discussionMode === true;

    const draftPermissionSelector = React.useMemo<SessionComposerPermissionSelectorConfig | undefined>(() => {
        const permAgent = resolveTaskPermissionAgent(tab.agent);
        if (!permAgent) return undefined;
        let resolvedMode: string | null | undefined = tab.targetPermissionMode;
        if (!resolvedMode) {
            try {
                resolvedMode = resolveForkPermissionMode({
                    sourceAgent: parentSourceAgent,
                    targetAgent: tab.agent,
                    sourcePermissionMode: sourceEffectivePermission,
                });
            } catch {
                // Restrictive parent with non-read-only target (e.g. Antigravity): show read-only
                // until user explicitly chooses a supported target policy.
                resolvedMode = sourceEffectivePermission;
            }
        }
        const effectiveMode = normalizeTaskPermissionMode(
            tab.agent,
            resolvedMode ?? resolveAgentDefaultConfig(agentDefaultOverrides, tab.agent).permissionMode,
        );
        const currentLevel = getTaskPermissionLevelForAgentMode(tab.agent, effectiveMode);
        const canEditPermission = machineOnline && active && !launchLocked;
        return {
            online: canEditPermission,
            supported: true,
            supportsAutomatic: supportsTaskPermissionLevel(tab.agent, 'automatic'),
            fullAccessOnly: tab.agent === 'antigravity',
            currentMode: effectiveMode,
            level: currentLevel,
            unavailableReason: machineOnline ? null : t('newSession.machineOffline'),
            onLevelChange: async (nextLevel) => {
                if (!canEditPermission) return false;
                const nextMode = getAgentPermissionModeForTaskLevel(tab.agent, nextLevel);
                if (!nextMode) return false;
                if (nextLevel === 'full-access' && currentLevel !== 'full-access') {
                    const { Modal } = await import('@/modal');
                    const confirmed = await Modal.confirm(
                        t('agentInput.taskPermission.riskTitle'),
                        t('agentInput.taskPermission.riskMessage'),
                        {
                            cancelText: t('common.cancel'),
                            confirmText: t('agentInput.taskPermission.riskConfirm'),
                            destructive: true,
                        },
                    );
                    if (!confirmed) return false;
                }
                updateDraft(parentRootSessionId, tab.id, { targetPermissionMode: nextMode, error: null });
                return true;
            },
        };
    }, [
        active,
        agentDefaultOverrides,
        launchLocked,
        machineOnline,
        parentRootSessionId,
        parentSourceAgent,
        sourceEffectivePermission,
        tab.agent,
        tab.id,
        tab.targetPermissionMode,
        updateDraft,
    ]);

    React.useLayoutEffect(() => {
        const el = dropRef.current;
        if (!el) return;
        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            const nextWidth = Math.round(rect.width);
            const nextHeight = Math.round(rect.height);
            if (nextWidth > 0 || nextHeight > 0) {
                setPaneSize(current => (
                    current.width === nextWidth && current.height === nextHeight
                        ? current
                        : { width: nextWidth, height: nextHeight }
                ));
            }
        };
        updateSize();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(updateSize);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    React.useEffect(() => {
        const el = dropRef.current;
        if (!el) return;
        return registerAnnotationDropTarget({
            element: el,
            targetKey: tab.draftKey,
            canDrop: (payload) => !materializingRef.current && payload.sourceSessionId !== tab.draftKey,
            onDragEnter: () => { if (!materializingRef.current) setDragOver(true); },
            onDragLeave: () => setDragOver(false),
            onDrop: (payload) => {
                setDragOver(false);
                if (materializingRef.current || payload.sourceSessionId === tab.draftKey) return;
                void onTransferRef.current(payload.sourceSessionId, payload.annotationIds, {
                    tabId: tab.id,
                    targetKey: tab.draftKey,
                    targetTitle: tab.title,
                });
            },
        });
    }, [tab.draftKey, tab.id, tab.title]);

    const handleReturnAnnotations = React.useCallback((annotationIds: string[]) => {
        if (materializingRef.current || annotationIds.length === 0) return;
        if (onReturnAnnotationsToParent) {
            void onReturnAnnotationsToParent(tab.draftKey, annotationIds);
            return;
        }
        const resolveCurrentParentExec = (): string | null => {
            const sessions = storage.getState().sessions;
            if (!sessions[parentRootSessionId]) return null;
            // Require positive live resolution; never fall back to a retired execution prop
            // while a successor pointer is unhydrated (V2R3-P1-7).
            return resolveConversationSessionId(sessions, parentRootSessionId);
        };
        void (async () => {
            for (let attempt = 0; attempt < 2; attempt += 1) {
                const lockedParentExec = resolveCurrentParentExec();
                if (!lockedParentExec || lockedParentExec === tab.draftKey) return;
                const outcome = await runDraftsExclusive([tab.draftKey, lockedParentExec], async (): Promise<'retry' | 'done'> => {
                    if (materializingRef.current) return 'done';
                    if (resolveCurrentParentExec() !== lockedParentExec) return 'retry';
                    try {
                        let staleAtWrite = false;
                        const returned = await annotationDraftStore.transferAtomic(tab.draftKey, lockedParentExec, annotationIds, {
                            beforeWrite: () => {
                                const valid = !materializingRef.current && resolveCurrentParentExec() === lockedParentExec;
                                if (!valid) staleAtWrite = true;
                                return valid;
                            },
                        });
                        if (staleAtWrite) return 'retry';
                        for (const item of returned) {
                            removeTransferredAnnotation(parentRootSessionId, item.id);
                        }
                    } catch {
                        updateDraft(parentRootSessionId, tab.id, { error: t('sideChat.transferFailed') });
                    }
                    return 'done';
                });
                if (outcome !== 'retry') return;
            }
        })();
    }, [onReturnAnnotationsToParent, parentExecutionSessionId, parentRootSessionId, tab.draftKey, tab.id, updateDraft]);

    const handleDraftTextChange = React.useCallback((text: string) => {
        updateDraft(parentRootSessionId, tab.id, { draftText: text });
    }, [parentRootSessionId, tab.id, updateDraft]);

    const sendDisabled = tab.materializing || codexProfileUnresolved || needsPermissionPolicy;
    const isIncomingDrag = activeDrag !== null && activeDrag.sourceSessionId !== tab.draftKey && !tab.materializing;

    const handleSendDraft = React.useCallback(async () => {
        if (sendDisabled || sendQueuedRef.current) return;
        // Guard duplicate Send clicks before the lock, but do NOT mark `materializingRef`
        // until Send actually acquires `runDraftExclusive` so any already-queued Return or
        // Drop ahead of Send completes cleanly instead of being silently cancelled (R3-P1-5).
        sendQueuedRef.current = true;
        try {
            await runDraftExclusive(tab.draftKey, async () => {
                materializingRef.current = true;
                try {
                    const ws = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
                    const liveTab = ws?.tabs.find(
                        (entry): entry is SideChatDraftTab => entry.id === tab.id && entry.kind === 'sidechat-draft',
                    );
                    if (!liveTab) return;

                    const liveComposerText = composerInputRef.current?.getText();
                    const frozenText = liveComposerText !== undefined ? liveComposerText : liveTab.draftText;
                    const frozenAnnotations = [...annotationDraftStore.getSnapshot(liveTab.draftKey)];
                    const frozenAttachments = [...(attachmentDraft ? getSessionAttachmentDraft(liveTab.draftKey) : selectedImagesRef.current)];
                    const frozenLaunchRequestId = liveTab.launchRequestId;
                    const firstTurnSubmissionId = `sidechat-first-turn:${frozenLaunchRequestId}`;
                    const preExistingReceipt = getSideChatFirstTurnReceipt(firstTurnSubmissionId) ?? liveTab.acceptedFirstTurn ?? null;
                    if (
                        frozenText.trim().length === 0
                        && frozenAnnotations.length === 0
                        && frozenAttachments.length === 0
                        && !liveTab.firstTurnAccepted
                        && !preExistingReceipt
                    ) return;

                    if (
                        !liveTab.firstTurnAccepted
                        && !preExistingReceipt
                        && frozenAttachments.length > 0
                        && !supportsAgentAttachments(liveTab.agent, frozenAttachments)
                    ) {
                        const { Modal } = await import('@/modal');
                        Modal.alert(
                            t('imageUpload.notSupportedTitle'),
                            t('imageUpload.notSupportedMessage'),
                            [{ text: t('common.ok'), style: 'cancel' }],
                        );
                        return;
                    }

                    // Publish materializing=true synchronously BEFORE any await (including legacy Codex
                    // session refresh) so editing freezes immediately upon Send/Retry (V2R3-P1-10).
                    updateDraft(parentRootSessionId, liveTab.id, {
                        ...(frozenText !== liveTab.draftText ? { draftText: frozenText } : {}),
                        materializing: true,
                        error: null,
                    });

                    const frozenAgent = liveTab.agent;
                    const frozenMagpieModel = liveTab.magpieModel ?? null;
                    const wasPreSpawnUnlocked = !liveTab.pendingTargetSessionId && !liveTab.pendingTargetAttached && !liveTab.spawnOutcomeUnknown;
                    const selectionMatchesRender = liveTab.agent === tab.agent
                        && liveTab.modelMode === tab.modelMode
                        && liveTab.effortLevel === tab.effortLevel
                        && liveTab.fastMode === tab.fastMode
                        && (liveTab.magpieModel ?? null) === (tab.magpieModel ?? null);
                    // On fresh unlocked launches freeze validated selector output (preserving explicit `'default'`
                    // Automatic); on locked retries reuse the original frozen persisted launch snapshot instead
                    // of recomputing from a changed live catalog (V2R2-P2-2, V2R3-P2-2, V2R3-P2-3).
                    const frozenModelMode = wasPreSpawnUnlocked
                        ? (selectionMatchesRender ? effectiveModelMode : liveTab.modelMode)
                        : liveTab.modelMode;
                    const frozenEffortLevel = wasPreSpawnUnlocked
                        ? (selectionMatchesRender ? effectiveEffortLevel : liveTab.effortLevel)
                        : liveTab.effortLevel;
                    const frozenFastMode = wasPreSpawnUnlocked
                        ? (selectionMatchesRender ? effectiveFastMode : Boolean(liveTab.fastMode && effectiveFastMode))
                        : liveTab.fastMode;

                    let existingTargetId = liveTab.pendingTargetSessionId ?? undefined;
                    let newSessionId = existingTargetId ?? '';

                    // Resolve Codex binding safely: unlocked launches capture `liveCodexProfile`;
                    // already-locked pre-fix drafts missing `expectedCodexAccountProfileId` NEVER fall back
                    // to the current machine binding — they either recover from an existing verified worker
                    // or fail closed requiring explicit Reset Launch (V2R1-P1-10, V2R2-P1-7).
                    let frozenExpectedCodexProfile: string | null | undefined = undefined;
                    if (frozenAgent === 'codex') {
                        if (frozenMagpieModel) {
                            frozenExpectedCodexProfile = null;
                        } else if (liveTab.expectedCodexAccountProfileId !== undefined) {
                            frozenExpectedCodexProfile = liveTab.expectedCodexAccountProfileId;
                        } else if (wasPreSpawnUnlocked) {
                            frozenExpectedCodexProfile = liveCodexProfile;
                        } else {
                            // Locked pre-fix draft with missing profile: try reconciling an existing verified worker first.
                            if (!existingTargetId && liveTab.spawnOutcomeUnknown) {
                                try { await sync.refreshSessions?.(); } catch { /* inspect latest store */ }
                            }
                            const sessionsSnap = storage.getState().sessions;
                            const parentMeta = sessionsSnap[parentExecutionSessionId]?.metadata ?? parentSession.metadata;
                            let candidateWorker = existingTargetId ? sessionsSnap[existingTargetId] : undefined;
                            if (!candidateWorker && liveTab.spawnOutcomeUnknown) {
                                const liveLinked = listSessionSideChats(
                                    sessionsSnap,
                                    parentRootSessionId,
                                    parentConversationSessionIds,
                                    { includePreparing: true },
                                );
                                candidateWorker = liveLinked.find(s => s.metadata?.sideChat?.launchRequestId === frozenLaunchRequestId);
                            }
                            const workerMeta = candidateWorker?.metadata;
                            const verifiedCodexWorker = Boolean(
                                candidateWorker
                                && workerMeta
                                && !isSessionArchived(candidateWorker)
                                && !workerMeta.conversationDeletePlan
                                && resolvePortableForkAgent(workerMeta.flavor) === 'codex'
                                && workerMeta.codexMagpieConnection !== true
                                && (!parentMeta?.machineId || workerMeta.machineId === parentMeta.machineId)
                                && (!parentMeta?.path || workerMeta.path === parentMeta.path)
                                && workerMeta.sideChat?.parentSessionId === parentRootSessionId
                                && workerMeta.sideChat?.launchRequestId === frozenLaunchRequestId,
                            );
                            if (verifiedCodexWorker && candidateWorker && workerMeta) {
                                existingTargetId = candidateWorker.id;
                                newSessionId = candidateWorker.id;
                                frozenExpectedCodexProfile = workerMeta.codexAccountProfileId ?? null;
                                updateDraft(parentRootSessionId, liveTab.id, {
                                    pendingTargetSessionId: candidateWorker.id,
                                    spawnOutcomeUnknown: false,
                                    expectedCodexAccountProfileId: frozenExpectedCodexProfile,
                                });
                            } else {
                                updateDraft(parentRootSessionId, liveTab.id, {
                                    materializing: false,
                                    error: t('sideChat.codexAccountError'),
                                });
                                return;
                            }
                        }
                    }
                    if (frozenAgent === 'codex' && !frozenMagpieModel && frozenExpectedCodexProfile === undefined) {
                        updateDraft(parentRootSessionId, liveTab.id, {
                            materializing: false,
                            error: t('sideChat.codexAccountError'),
                        });
                        return;
                    }
                    const frozenPermissionMode = liveTab.targetPermissionMode;

                    // Durably persist the frozen launch configuration (including resolved Codex profile,
                    // effective model/effort/fast, protocol version 2, typed text, and `spawnOutcomeUnknown: true`)
                    // BEFORE calling spawn so reload or binding changes mid-launch cannot alter identity
                    // (R3-P1-3, V2R1-P1-8, V2R1-P1-10, V2R2-P1-1, V2R2-P1-8).
                    updateDraft(parentRootSessionId, liveTab.id, {
                        ...(wasPreSpawnUnlocked && frozenModelMode !== liveTab.modelMode ? { modelMode: frozenModelMode } : {}),
                        ...(wasPreSpawnUnlocked && frozenEffortLevel !== liveTab.effortLevel ? { effortLevel: frozenEffortLevel } : {}),
                        ...(wasPreSpawnUnlocked && frozenFastMode !== liveTab.fastMode ? { fastMode: frozenFastMode } : {}),
                        ...(wasPreSpawnUnlocked && frozenAgent === 'codex' && frozenExpectedCodexProfile !== undefined
                            ? { expectedCodexAccountProfileId: frozenExpectedCodexProfile }
                            : {}),
                        ...(wasPreSpawnUnlocked ? { firstTurnProtocolVersion: 2 } : {}),
                        materializing: true,
                        ...(!liveTab.pendingTargetAttached ? { spawnOutcomeUnknown: true } : {}),
                        error: null,
                    });

                    try {
                        await flushPersistedSideChatDrafts(parentRootSessionId);
                    } catch {
                        updateDraft(parentRootSessionId, liveTab.id, {
                            materializing: false,
                            ...(wasPreSpawnUnlocked ? { spawnOutcomeUnknown: false } : {}),
                            error: t('common.retry'),
                        });
                        return;
                    }

                    if (!liveTab.pendingTargetAttached || !existingTargetId) {
                        // If a prior spawn had an unknown network outcome, refresh sessions first and
                        // include preparing children when reconciling by launchRequestId (R3-P0-4, R3-P1-3).
                        if (!existingTargetId && liveTab.spawnOutcomeUnknown) {
                            try {
                                await sync.refreshSessions?.();
                            } catch {
                                // Continue check against latest store snapshot
                            }
                            const liveLinked = listSessionSideChats(
                                storage.getState().sessions,
                                parentRootSessionId,
                                parentConversationSessionIds,
                                { includePreparing: true },
                            );
                            const matched = liveLinked.find(s => s.metadata?.sideChat?.launchRequestId === frozenLaunchRequestId);
                            if (matched) {
                                existingTargetId = matched.id;
                                updateDraft(parentRootSessionId, liveTab.id, {
                                    pendingTargetSessionId: matched.id,
                                    spawnOutcomeUnknown: false,
                                });
                            }
                        }

                        const latestBeforeSpawn = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId]?.tabs.find(
                            (entry): entry is SideChatDraftTab => entry.id === liveTab.id && entry.kind === 'sidechat-draft',
                        );
                        const sessionsBeforeSpawn = storage.getState().sessions;
                        const currentParentExecBeforeSpawn = sessionsBeforeSpawn[parentRootSessionId]
                            ? resolveConversationSessionId(sessionsBeforeSpawn, parentRootSessionId)
                            : null;
                        if (!currentParentExecBeforeSpawn) {
                            updateDraft(parentRootSessionId, liveTab.id, {
                                materializing: false,
                                error: t('sideChat.startFailed'),
                            });
                            return;
                        }

                        const spawned = await materializeSideChatSession({
                            parentRootSessionId,
                            sourceSessionId: currentParentExecBeforeSpawn,
                            targetAgent: frozenAgent,
                            targetModelMode: frozenModelMode,
                            targetEffortLevel: frozenEffortLevel,
                            targetFastMode: frozenFastMode,
                            targetPermissionMode: latestBeforeSpawn?.targetPermissionMode ?? frozenPermissionMode,
                            expectedCodexAccountProfileId: frozenExpectedCodexProfile,
                            magpieModel: frozenMagpieModel,
                            launchRequestId: frozenLaunchRequestId,
                            existingTargetSessionId: existingTargetId,
                        });
                        if (spawned.type !== 'success') {
                            const rawError = spawned.type === 'error' ? spawned.errorMessage : undefined;
                            const isPermissionError = rawError === 'portable-fork-permission-policy-required';
                            const isPreSpawnError = isPermissionError
                                || rawError === 'portable-fork-machine-offline'
                                || rawError === 'portable-fork-source-changed'
                                || rawError === 'portable-fork-invalid-boundary';
                            const detail = isPermissionError
                                ? t('sideChat.permissionPolicyRequired')
                                : spawned.type === 'error'
                                    ? (describeSpawnSessionError(spawned, t('sideChat.startFailed')) || spawned.errorMessage)
                                    : t('sideChat.startFailed');
                            const spawnedSessionId = spawned.type === 'error' && 'sessionId' in spawned && typeof spawned.sessionId === 'string'
                                ? spawned.sessionId
                                : null;
                            const outcomeUnknown = spawned.type === 'error' && 'outcomeUnknown' in spawned && spawned.outcomeUnknown === true;
                            updateDraft(parentRootSessionId, liveTab.id, {
                                materializing: false,
                                error: detail || t('sideChat.startFailed'),
                                ...(spawnedSessionId
                                    ? { pendingTargetSessionId: spawnedSessionId, spawnOutcomeUnknown: false }
                                    : isPreSpawnError && !liveTab.pendingTargetSessionId && !liveTab.spawnOutcomeUnknown
                                        ? { spawnOutcomeUnknown: false }
                                        : outcomeUnknown
                                            ? { spawnOutcomeUnknown: true }
                                            : {}),
                            });
                            return;
                        }
                        newSessionId = spawned.sessionId;
                        updateDraft(parentRootSessionId, liveTab.id, {
                            pendingTargetSessionId: newSessionId,
                            pendingTargetAttached: true,
                            spawnOutcomeUnknown: false,
                        });
                        try {
                            await flushPersistedSideChatDrafts(parentRootSessionId);
                        } catch {
                            updateDraft(parentRootSessionId, liveTab.id, {
                                materializing: false,
                                error: t('common.retry'),
                            });
                            return;
                        }
                    }

                    // 1. Check acceptance FIRST (before any permission mutation) so recovering an
                    // already-accepted turn NEVER overwrites an independently tightened child policy (V2R3-P1-9).
                    const latestPostAttachTab = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId]?.tabs.find(
                        (entry): entry is SideChatDraftTab => entry.id === liveTab.id && entry.kind === 'sidechat-draft',
                    );
                    const acceptedReceipt = getSideChatFirstTurnReceipt(firstTurnSubmissionId)
                        ?? latestPostAttachTab?.acceptedFirstTurn
                        ?? liveTab.acceptedFirstTurn
                        ?? null;
                    let alreadyAccepted = Boolean(
                        liveTab.firstTurnAccepted
                        || acceptedReceipt
                        || hasSideChatFirstTurnReceipt(firstTurnSubmissionId)
                        || messageStagingQueue?.getSnapshot?.().messages.some(m => m.id === firstTurnSubmissionId)
                        || sync.hasPendingOutboxLocalId?.(newSessionId, firstTurnSubmissionId),
                    );
                    let matchedTranscriptUserText: string | undefined;

                    // 2. For attached retries without a local acceptance hit, load history FIRST
                    // (before policy reconciliation) so a policy change during history loading is
                    // enforced right before staging, and inspect complete history safely (V2R3-P0-3, V2R3-P1-4).
                    if (!alreadyAccepted && liveTab.pendingTargetAttached && existingTargetId && typeof sync.ensureMessagesLoaded === 'function') {
                        try {
                            await sync.ensureMessagesLoaded(newSessionId);
                        } catch {
                            updateDraft(parentRootSessionId, liveTab.id, {
                                materializing: false,
                                error: t('common.retry'),
                            });
                            return;
                        }
                        const msgBucket = storage.getState().sessionMessages?.[newSessionId];
                        if (msgBucket && msgBucket.isLoaded === false) {
                            updateDraft(parentRootSessionId, liveTab.id, {
                                materializing: false,
                                error: t('common.retry'),
                            });
                            return;
                        }
                        const existingMessages = msgBucket?.messages ?? [];
                        const historyIncomplete = Boolean(
                            msgBucket?.hasMoreOlder
                            || msgBucket?.hasMoreNewer
                            || msgBucket?.isAtLatest === false,
                        );
                        // Check exact deterministic localId FIRST even on legacy/unversioned drafts (V2R3-P1-4).
                        const exactTranscriptMatch = existingMessages.find(
                            (m): m is Extract<Message, { kind: 'user-text' }> =>
                                m.kind === 'user-text' && m.localId === firstTurnSubmissionId,
                        );
                        if (exactTranscriptMatch) {
                            alreadyAccepted = true;
                            matchedTranscriptUserText = exactTranscriptMatch.displayText ?? exactTranscriptMatch.text;
                        } else {
                            const protocolVersion = latestPostAttachTab?.firstTurnProtocolVersion ?? liveTab.firstTurnProtocolVersion ?? 1;
                            if (protocolVersion < 2) {
                                // Legacy unversioned draft: ANY observed message (including agent-only output
                                // from a partial page), incomplete history, or pending outbox/staged items is
                                // ambiguous and must hold rather than replay (V2R2-P1-8, V2R3-P1-4).
                                const hasAmbiguousLegacyActivity = existingMessages.length > 0
                                    || historyIncomplete
                                    || Boolean(sync.hasPendingOutboxMessagesForSession?.(newSessionId))
                                    || Boolean(messageStagingQueue?.getSnapshot?.().messages.some(m => m.sessionId === newSessionId));
                                if (hasAmbiguousLegacyActivity) {
                                    updateDraft(parentRootSessionId, liveTab.id, {
                                        materializing: false,
                                        error: t('sideChat.startFailed'),
                                    });
                                    return;
                                }
                                updateDraft(parentRootSessionId, liveTab.id, { firstTurnProtocolVersion: 2 });
                                try {
                                    await flushPersistedSideChatDrafts(parentRootSessionId);
                                } catch {
                                    updateDraft(parentRootSessionId, liveTab.id, {
                                        materializing: false,
                                        error: t('common.retry'),
                                    });
                                    return;
                                }
                            } else if (historyIncomplete) {
                                // Incomplete history page cannot prove an older page does not hold our deterministic turn (V2R3-P1-4).
                                updateDraft(parentRootSessionId, liveTab.id, {
                                    materializing: false,
                                    error: t('common.retry'),
                                });
                                return;
                            }
                        }
                    }

                    // 3. Reconcile target identity & permission policy AFTER history finishes.
                    // Already-accepted turns run a strictly READ-ONLY identity check; unsent turns
                    // re-read the latest parent policy and user choice and enforce them right before staging (V2R3-P0-3, V2R3-P1-9).
                    const latestPreStageTab = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId]?.tabs.find(
                        (entry): entry is SideChatDraftTab => entry.id === liveTab.id && entry.kind === 'sidechat-draft',
                    );
                    const latestSessions = storage.getState().sessions;
                    const latestParentExecId = latestSessions[parentRootSessionId]
                        ? resolveConversationSessionId(latestSessions, parentRootSessionId)
                        : null;
                    if (!latestParentExecId) {
                        updateDraft(parentRootSessionId, liveTab.id, {
                            materializing: false,
                            error: t('sideChat.startFailed'),
                        });
                        return;
                    }
                    const latestTargetPermission = latestPreStageTab?.targetPermissionMode ?? frozenPermissionMode;
                    const reconciled = await reconcileSideChatTargetPermissionPolicy({
                        parentRootSessionId,
                        sourceSessionId: latestParentExecId,
                        targetSessionId: newSessionId,
                        targetAgent: frozenAgent,
                        targetPermissionMode: latestTargetPermission,
                        expectedCodexAccountProfileId: frozenExpectedCodexProfile,
                        magpieModel: frozenMagpieModel,
                        launchRequestId: frozenLaunchRequestId,
                        readOnly: alreadyAccepted,
                    });
                    if (!reconciled.ok) {
                        const detail = reconciled.errorMessage === 'portable-fork-permission-policy-required'
                            ? t('sideChat.permissionPolicyRequired')
                            : (reconciled.errorMessage || t('sideChat.startFailed'));
                        updateDraft(parentRootSessionId, liveTab.id, {
                            materializing: false,
                            error: detail,
                        });
                        return;
                    }

                    const snippetSeed = frozenText.trim()
                        || frozenAnnotations[0]?.comment
                        || frozenAnnotations[0]?.quote
                        || frozenAttachments[0]?.name
                        || t('sideChat.tabTitle');
                    const derivedTitle = snippetSeed.replace(/\s+/g, ' ').slice(0, 32);
                    const annotated = formatAnnotatedMessageFromSnapshot(liveTab.draftKey, frozenText, frozenAnnotations);

                    // Helper to merge & durably persist follow-up draft text into the promoted child
                    // BEFORE retiring the source draft tab (V2R3-P1-3).
                    const carryFollowUpTextDurably = async (followUpText: string): Promise<boolean> => {
                        if (!followUpText.trim()) return true;
                        const existingRaw = storage.getState().sessions[newSessionId]?.draft ?? '';
                        const existingDecoded = decodePersistedComposerDraft(existingRaw);
                        const mergedText = existingDecoded.text.trim()
                            && existingDecoded.text.trim() !== followUpText.trim()
                            ? `${existingDecoded.text}\n\n${followUpText}`
                            : followUpText;
                        storage.getState().updateSessionDraft(
                            newSessionId,
                            encodePersistedComposerDraft({
                                text: mergedText,
                                references: existingDecoded.references,
                                literal: true,
                            }),
                        );
                        try {
                            await flushSessionDraftsStorage();
                            return true;
                        } catch {
                            return false;
                        }
                    };

                    if (!alreadyAccepted) {
                        // SideChatDraftView disables composer reference picking: always mark literalDraft=true
                        // and send quoted annotations (or literal `<paws-context>` pasted text) via
                        // literalAnnotationPrefix so neither initial send nor queued Edit can ever resolve
                        // private conversation references (R2-P0-4, V2R1-P0-1).
                        const stageHasLiteralQuotes = annotated.annotations.length > 0 || frozenText.includes('<paws-context');
                        const expectedTargetMetaVersion = reconciled.targetMetadataVersion;
                        const expectedReconciledPermission = reconciled.permissionMode;
                        const assertTargetCurrent = () => {
                            const snap = storage.getState();
                            const target = snap.sessions[newSessionId];
                            if (!target || isSessionArchived(target) || target.metadata?.conversationDeletePlan) {
                                throw new Error('portable-fork-target-unavailable');
                            }
                            if (target.metadata?.sideChat?.preparing === true) {
                                throw new Error('portable-fork-target-not-ready');
                            }
                            if (target.id === newSessionId && resolveConversationSessionId(snap.sessions, newSessionId) !== newSessionId) {
                                throw new Error('portable-fork-target-retired');
                            }
                            if (expectedTargetMetaVersion !== undefined
                                && target.metadataVersion !== undefined
                                && target.metadataVersion !== expectedTargetMetaVersion) {
                                throw new Error('portable-fork-target-changed');
                            }
                            const liveParentExec = snap.sessions[parentRootSessionId]
                                ? resolveConversationSessionId(snap.sessions, parentRootSessionId)
                                : null;
                            const liveParent = liveParentExec ? snap.sessions[liveParentExec] : undefined;
                            const liveSourceAgent = resolvePortableForkAgent(liveParent?.metadata?.flavor);
                            if (!liveParent || !liveSourceAgent) {
                                throw new Error('side-chat-source-unavailable');
                            }
                            const liveDraftNow = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId]?.tabs.find(
                                (entry): entry is SideChatDraftTab => entry.id === liveTab.id && entry.kind === 'sidechat-draft',
                            );
                            const currentSourcePolicy = resolveEffectiveSourcePermissionMode(
                                liveParent,
                                snap.settings,
                                snap.localSettings,
                            );
                            const currentResolvedPolicy = resolveForkPermissionMode({
                                sourceAgent: liveSourceAgent,
                                targetAgent: frozenAgent,
                                sourcePermissionMode: currentSourcePolicy,
                                explicitTargetPermissionMode: liveDraftNow?.targetPermissionMode ?? latestTargetPermission,
                            });
                            if (currentResolvedPolicy !== expectedReconciledPermission) {
                                throw new Error('portable-fork-permission-policy-required');
                            }
                        };
                        try {
                            // Propagate draft Discussion Mode to the newly spawned child before staging
                            // so the first turn executes in Discussion Mode identically to Main Chat.
                            if (liveTab.discussionMode === true && (frozenAgent === 'codex' || frozenAgent === 'claude')) {
                                const currentDiscussionModes = storage.getState().localSettings.sessionDiscussionModes;
                                storage.getState().applyLocalSettings({
                                    sessionDiscussionModes: { ...currentDiscussionModes, [newSessionId]: true },
                                });
                            }
                            await stageSessionMessage(
                                newSessionId,
                                stageHasLiteralQuotes ? '' : frozenText,
                                frozenAttachments.length > 0 ? frozenAttachments : undefined,
                                'queue',
                                annotated.annotations.length > 0
                                    ? {
                                        submissionId: firstTurnSubmissionId,
                                        literalDraft: true,
                                        draftText: frozenText,
                                        displayText: annotated.displayText,
                                        annotations: annotated.annotations,
                                        annotationReview: annotated.annotationReview,
                                        literalAnnotationPrefix: annotated.text,
                                        assertTargetCurrent,
                                    }
                                    : stageHasLiteralQuotes
                                        ? {
                                            submissionId: firstTurnSubmissionId,
                                            literalDraft: true,
                                            draftText: frozenText,
                                            displayText: frozenText,
                                            literalAnnotationPrefix: frozenText,
                                            assertTargetCurrent,
                                        }
                                        : {
                                            submissionId: firstTurnSubmissionId,
                                            literalDraft: true,
                                            assertTargetCurrent,
                                        },
                            );
                        } catch (error) {
                            // Never retire/promote the draft if staging fails (R2-P1-3): keep pendingTargetSessionId,
                            // pendingTargetAttached=true, draftText, and draftKey annotations intact for an idempotent retry.
                            const detail = error instanceof Error && error.message === 'portable-fork-permission-policy-required'
                                ? t('sideChat.permissionPolicyRequired')
                                : error instanceof StagedAttachmentSaveError
                                    ? t('messageQueue.attachmentsSaveFailed')
                                    : t('common.retry');
                            updateDraft(parentRootSessionId, liveTab.id, {
                                materializing: false,
                                pendingTargetSessionId: newSessionId,
                                pendingTargetAttached: true,
                                error: detail,
                            });
                            return;
                        }
                        const minimalReceipt: SideChatFirstTurnReceipt = {
                            version: 2,
                            submissionId: firstTurnSubmissionId,
                            targetSessionId: newSessionId,
                            submittedTextDigest: hashSideChatSubmittedText(frozenText),
                            submittedAnnotations: frozenAnnotations.map(a => ({ id: a.id, revision: a.revision })),
                            acceptedAt: Date.now(),
                        };
                        await recordSideChatFirstTurnReceipt(minimalReceipt).catch(() => {});
                        updateDraft(parentRootSessionId, liveTab.id, {
                            firstTurnAccepted: true,
                            acceptedFirstTurn: minimalReceipt,
                        });
                        await flushPersistedSideChatDrafts(parentRootSessionId).catch(() => {});

                        // Cleanup runs strictly AFTER queue acceptance; retire ONLY the submitted revisions!
                        try {
                            annotated.commit();
                        } catch {
                            // Submitted revisions are already retired in memory by clearSubmitted; do not re-restore.
                        }
                        if (frozenAttachments.length > 0) {
                            const submittedIds = new Set(frozenAttachments.map(item => item.id));
                            if (attachmentDraft) {
                                attachmentDraft.setImages(prev => prev.filter(item => !submittedIds.has(item.id)));
                            } else {
                                for (const item of frozenAttachments) removeImage(item.id);
                            }
                        }
                    } else {
                        // Post-acceptance recovery: retire ONLY revisions proven submitted by an immutable
                        // receipt or live queued row; keep any unmatched/edited annotations and follow-up text
                        // as recoverable follow-ups on the live child before retiring the draft (V2R2-P1-2, V2R3-P1-2, V2R3-P1-3).
                        const queuedMatch = messageStagingQueue?.getSnapshot?.().messages.find(m => m.id === firstTurnSubmissionId);
                        if (acceptedReceipt) {
                            const submittedRevs = new Map(acceptedReceipt.submittedAnnotations.map(item => [item.id, item.revision]));
                            const exactSubmitted = frozenAnnotations.filter(item => submittedRevs.get(item.id) === item.revision);
                            if (exactSubmitted.length > 0) {
                                try {
                                    annotationDraftStore.clearSubmitted(liveTab.draftKey, exactSubmitted);
                                } catch {
                                    // Retired in memory.
                                }
                            }
                            const remainingAfterRetire = annotationDraftStore.getSnapshot(liveTab.draftKey);
                            if (remainingAfterRetire.length > 0) {
                                try {
                                    await annotationDraftStore.transferAtomic(
                                        liveTab.draftKey,
                                        newSessionId,
                                        remainingAfterRetire.map(item => item.id),
                                    );
                                } catch {
                                    updateDraft(parentRootSessionId, liveTab.id, {
                                        materializing: false,
                                        error: t('sideChat.transferFailed'),
                                    });
                                    return;
                                }
                            }
                            if (!doesSideChatReceiptMatchText(acceptedReceipt, frozenText) && frozenText.trim().length > 0) {
                                if (!await carryFollowUpTextDurably(frozenText)) {
                                    updateDraft(parentRootSessionId, liveTab.id, {
                                        materializing: false,
                                        error: t('common.retry'),
                                    });
                                    return;
                                }
                            }
                        } else if (queuedMatch) {
                            if (queuedMatch.annotations?.length) {
                                try {
                                    annotationDraftStore.clearSubmitted(liveTab.draftKey, queuedMatch.annotations);
                                } catch { /* retired in memory */ }
                            }
                            const remainingUnsent = annotationDraftStore.getSnapshot(liveTab.draftKey);
                            if (remainingUnsent.length > 0) {
                                try {
                                    await annotationDraftStore.transferAtomic(
                                        liveTab.draftKey,
                                        newSessionId,
                                        remainingUnsent.map(item => item.id),
                                    );
                                } catch {
                                    updateDraft(parentRootSessionId, liveTab.id, {
                                        materializing: false,
                                        error: t('sideChat.transferFailed'),
                                    });
                                    return;
                                }
                            }
                            if (frozenText !== (queuedMatch.draftText ?? queuedMatch.text) && frozenText.trim().length > 0) {
                                if (!await carryFollowUpTextDurably(frozenText)) {
                                    updateDraft(parentRootSessionId, liveTab.id, {
                                        materializing: false,
                                        error: t('common.retry'),
                                    });
                                    return;
                                }
                            }
                        } else {
                            // Acceptance was proved ONLY by ID (legacy receipt / outbox / transcript) without
                            // an immutable revision snapshot: NEVER wipe current annotations or discard current
                            // edited text — preserve unmatched annotations & text as follow-ups (V2R3-P1-2, V2R3-P1-3).
                            const remainingUnsent = annotationDraftStore.getSnapshot(liveTab.draftKey);
                            if (remainingUnsent.length > 0) {
                                try {
                                    await annotationDraftStore.transferAtomic(
                                        liveTab.draftKey,
                                        newSessionId,
                                        remainingUnsent.map(item => item.id),
                                    );
                                } catch {
                                    updateDraft(parentRootSessionId, liveTab.id, {
                                        materializing: false,
                                        error: t('sideChat.transferFailed'),
                                    });
                                    return;
                                }
                            }
                            const textAlreadyProven = matchedTranscriptUserText !== undefined && matchedTranscriptUserText === frozenText;
                            if (!textAlreadyProven && frozenText.trim().length > 0) {
                                if (!await carryFollowUpTextDurably(frozenText)) {
                                    updateDraft(parentRootSessionId, liveTab.id, {
                                        materializing: false,
                                        error: t('common.retry'),
                                    });
                                    return;
                                }
                            }
                        }
                        transferSessionAttachmentDraft(liveTab.draftKey, newSessionId);
                    }

                    const nextTabId = promoteDraftToSession(parentRootSessionId, liveTab.id, newSessionId, derivedTitle, frozenAgent);
                    rebindTransferredTarget(parentRootSessionId, liveTab.draftKey, newSessionId, nextTabId, newSessionId, derivedTitle);
                    // Retire temporary per-submission receipt after durable handoff so completed first
                    // turns never accumulate permanent prompt-recovery records (V2R3-P2-7).
                    void flushPersistedSideChatDrafts(parentRootSessionId)
                        .then(() => retireSideChatFirstTurnReceipt(firstTurnSubmissionId))
                        .catch(() => {});
                } finally {
                    materializingRef.current = false;
                }
            });
        } catch (error) {
            updateDraft(parentRootSessionId, tab.id, {
                materializing: false,
                error: error instanceof Error && error.message ? error.message : t('sideChat.startFailed'),
            });
        } finally {
            sendQueuedRef.current = false;
            materializingRef.current = false;
        }
    }, [
        attachmentDraft,
        effectiveEffortLevel,
        effectiveFastMode,
        effectiveModelMode,
        liveCodexProfile,
        parentConversationSessionIds,
        parentExecutionSessionId,
        parentRootSessionId,
        parentSession.metadata,
        promoteDraftToSession,
        removeImage,
        sendDisabled,
        tab.agent,
        tab.draftKey,
        tab.effortLevel,
        tab.fastMode,
        tab.id,
        tab.magpieModel,
        tab.modelMode,
        updateDraft,
    ]);

    const effectivePaneWidth = paneWidth !== undefined && paneWidth > 0 ? paneWidth : paneSize.width;
    const effectivePaneHeight = paneHeight !== undefined && paneHeight > 0 ? paneHeight : paneSize.height;
    const composerLayout = getDesktopComposerLayout({
        isWeb: true,
        isTablet: true,
        windowWidth,
        paneWidth: effectivePaneWidth,
        paneHeight: effectivePaneHeight,
        secondaryPane: true,
        safeAreaBottom: composerBottomInset,
    });
    const draftReadingWidth = resolveSessionReadingWidth({
        fullWidth: true,
        paneWidth: effectivePaneWidth,
        dreamskin: false,
        desktopReadingWidth: COMPOSER_DEFAULT_WEB_READING_WIDTH,
        defaultMaxWidth: COMPOSER_DEFAULT_WEB_READING_WIDTH,
    });

    return (
        <div
            ref={dropRef}
            data-testid="sidechat-draft-view"
            style={{
                flex: 1,
                width: '100%',
                minWidth: 0,
                minHeight: 0,
                // Allow vertical scrolling in very short panes so permission alerts, retry
                // actions, and the composer Send button always remain reachable (V2R2-P2-7).
                overflowX: 'hidden',
                overflowY: 'auto',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                paddingTop: 12,
                paddingBottom: 0,
                gap: 8,
                background: dragOver ? c.surfaceSelected : 'transparent',
                outline: dragOver ? `2px dashed ${c.accent}` : isIncomingDrag ? `1px dashed ${c.divider}` : 'none',
                outlineOffset: -6,
                borderRadius: 12,
                transition: 'background-color 140ms ease',
            }}
        >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', color: c.textSecondary, fontSize: 11, flexShrink: 0 }}>
                <span style={{ flex: 1, height: 1, background: c.divider }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '80%' }}>
                    {t('sideChat.contextFrom', { title: parentTitle })}
                </span>
                <span style={{ flex: 1, height: 1, background: c.divider }} />
            </div>

            <div
                data-testid="sidechat-draft-body-scroll"
                style={{
                    // Keep natural content height (`flex: '1 0 auto'`) inside the outer vertical
                    // scroll container so very short panes never squeeze permission/retry controls to 0px (V2R3-P2-5).
                    flex: '1 0 auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                }}
            >
                <div style={{ flex: '1 0 auto', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: '8px 18px', textAlign: 'center', gap: 10 }}>
                    <div style={{ fontSize: 13, color: c.textSecondary, lineHeight: 1.65, maxWidth: 320 }}>
                        {tab.materializing
                            ? t('sideChat.startingSideChat')
                            : codexAccountLoading
                                ? t('sideChat.codexAccountLoading')
                                : t('sideChat.emptyHint')}
                    </div>
                    {codexAccountError && (
                        <div
                            role="alert"
                            data-testid="sidechat-codex-account-error"
                            style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 8,
                                padding: '8px 12px',
                                borderRadius: 10,
                                border: `1px solid ${c.divider}`,
                                background: c.surfaceHigh,
                                color: c.textDestructive,
                                fontSize: 12,
                                maxWidth: 320,
                            }}
                        >
                            <span>{t('sideChat.codexAccountError')}</span>
                            {retryCodexAccounts && (
                                <button
                                    type="button"
                                    data-testid="sidechat-codex-account-retry"
                                    onClick={() => { void retryCodexAccounts(); }}
                                    style={{
                                        border: `1px solid ${c.divider}`,
                                        borderRadius: 8,
                                        padding: '4px 10px',
                                        background: c.surface,
                                        color: c.text,
                                        font: 'inherit',
                                        fontSize: 12,
                                        fontWeight: 500,
                                        cursor: 'pointer',
                                    }}
                                >
                                    {t('common.retry')}
                                </button>
                            )}
                        </div>
                    )}
                    {isIncomingDrag && (
                        <div
                            data-testid="sidechat-draft-drop-hint"
                            style={{
                                padding: '8px 12px',
                                borderRadius: 10,
                                border: `1px dashed ${c.accent}`,
                                background: c.surfaceSelected,
                                color: c.accent,
                                fontSize: 12,
                            }}
                        >
                            {t('sideChat.dropHint', { title: tab.title })}
                        </div>
                    )}
                </div>

                {needsPermissionPolicy && (
                    <div
                        role="alert"
                        data-testid="sidechat-permission-policy-picker"
                        style={{
                            margin: '0 12px',
                            borderRadius: 10,
                            border: `1px solid ${c.accent}`,
                            background: c.surfaceSelected,
                            padding: '8px 10px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            fontSize: 12,
                            color: c.text,
                            flexShrink: 0,
                        }}
                    >
                        <div>{t('sideChat.permissionPolicyRequired')}</div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            <button
                                type="button"
                                data-testid="sidechat-permission-choice-confirm"
                                onClick={() => updateDraft(parentRootSessionId, tab.id, { targetPermissionMode: 'default', error: null })}
                                style={{
                                    border: 0,
                                    borderRadius: 8,
                                    padding: '5px 10px',
                                    background: c.button.primary.background,
                                    color: c.button.primary.tint,
                                    font: 'inherit',
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                }}
                            >
                                {t('sideChat.useConfirmPolicy')}
                            </button>
                            {!launchLocked && (
                                <button
                                    type="button"
                                    data-testid="sidechat-permission-choice-codex"
                                    onClick={() => updateDraft(parentRootSessionId, tab.id, {
                                        agent: 'codex',
                                        modelMode: null,
                                        effortLevel: null,
                                        fastMode: false,
                                        magpieModel: null,
                                        expectedCodexAccountProfileId: liveCodexProfile,
                                        targetPermissionMode: undefined,
                                        error: null,
                                    })}
                                    style={{
                                        border: `1px solid ${c.divider}`,
                                        borderRadius: 8,
                                        padding: '5px 10px',
                                        background: c.surfaceHigh,
                                        color: c.text,
                                        font: 'inherit',
                                        fontSize: 12,
                                        cursor: 'pointer',
                                    }}
                                >
                                    Codex (read-only)
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {isRestrictivePermissionMode(sourceEffectivePermission) && tab.targetPermissionMode === 'default' && (
                    <div data-testid="sidechat-permission-policy-badge" style={{ padding: '0 14px', fontSize: 11, color: c.textSecondary, flexShrink: 0 }}>
                        {t('sideChat.permissionPolicySelected')}
                    </div>
                )}

                {(tab.error || (!tab.materializing && (Boolean(tab.pendingTargetSessionId) || tab.spawnOutcomeUnknown))) && (
                    <div
                        role="alert"
                        data-testid="sidechat-draft-error"
                        style={{ padding: '0 14px', fontSize: 12, color: tab.error ? c.textDestructive : c.textSecondary, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 0 }}
                    >
                        <span style={{ flex: 1, minWidth: 160 }}>{tab.error || t('sideChat.resetLaunch')}</span>
                        {!tab.materializing && (Boolean(tab.pendingTargetSessionId) || tab.spawnOutcomeUnknown) && (
                            <button
                                type="button"
                                data-testid="sidechat-draft-reset-launch"
                                onClick={() => {
                                    void retireSideChatFirstTurnReceipt(`sidechat-first-turn:${tab.launchRequestId}`).catch(() => {});
                                    resetDraftLaunch(parentRootSessionId, tab.id);
                                }}
                                style={{
                                    border: `1px solid ${c.divider}`,
                                    borderRadius: 8,
                                    padding: '3px 8px',
                                    background: c.surfaceHigh,
                                    color: c.text,
                                    font: 'inherit',
                                    fontSize: 11,
                                    cursor: 'pointer',
                                }}
                            >
                                {t('sideChat.resetLaunch')}
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Reuse the real main-session MessageComposer (DreamSkin frosted surface, real AnnotationComposer
                inside the composer card with bi-directional drag, and real SessionComposerModeSelector!). */}
            <div
                data-testid="sidechat-draft-composer-shell"
                style={{
                    width: '100%',
                    minWidth: 0,
                    flexShrink: 0,
                    boxSizing: 'border-box',
                    paddingBottom: composerLayout.bottomInset,
                }}
            >
                <DesktopReadingWidthContext.Provider value={draftReadingWidth}>
                    <MessageComposer
                        ref={composerInputRef}
                        mode="session"
                        initialValue={tab.draftText}
                        placeholder={t('sideChat.inputPlaceholder')}
                        onChangeText={handleDraftTextChange}
                        onSend={() => { void handleSendDraft(); }}
                        isSending={tab.materializing}
                        isSendDisabled={sendDisabled}
                        editable={!tab.materializing}
                        paneVisible={active}
                        horizontalPadding={composerLayout.horizontalPadding}
                        compact={composerLayout.compact}
                        maxInputHeight={composerLayout.maxInputHeight}
                        maxContextHeight={composerLayout.maxContextHeight}
                        blockSend={false}
                        hasContext={draftAnnotations.length > 0 || tab.firstTurnAccepted}
                        contextContent={
                            <AnnotationComposer
                                sessionId={tab.draftKey}
                                transferDirection="to-main"
                                dragDisabled={tab.materializing}
                                readOnly={tab.materializing}
                                onMoveAnnotationsToSideChat={tab.materializing ? undefined : handleReturnAnnotations}
                            />
                        }
                        modeSelector={modeSelector}
                        permissionSelector={draftDiscussing ? undefined : draftPermissionSelector}
                        discussionMode={supportsDraftDiscussion ? {
                            active: draftDiscussing,
                            disabled: launchLocked,
                            onToggle: () => updateDraft(parentRootSessionId, tab.id, { discussionMode: !draftDiscussing, error: null }),
                        } : undefined}
                        selectedImages={selectedImages}
                        onPickImages={canAttachDraft ? (imageOnlyDraft ? pickImages : pickAttachment) : undefined}
                        onRemoveImage={tab.materializing ? undefined : handleRemoveImage}
                        onAddImages={canAttachDraft ? addImages : undefined}
                        onPrepareAddImages={canAttachDraft ? prepareAddImages : undefined}
                        imageAttachmentsOnly={imageOnlyDraft}
                        disableContextPicker
                        autocompletePrefixes={EMPTY_DRAFT_AUTOCOMPLETE_PREFIXES}
                    />
                </DesktopReadingWidthContext.Provider>
            </div>
        </div>
    );
}

function SideChatLiveSessionView({
    parentRootSessionId,
    tab,
    liveSession,
    active,
    renderEmbeddedSession,
    onTransferAnnotationsToTarget,
    onReturnAnnotationsToParent,
    onCloseTab,
}: {
    parentRootSessionId: string;
    tab: SideChatSessionTab;
    liveSession: Session | undefined;
    active: boolean;
    renderEmbeddedSession: SideChatWorkspaceProps['renderEmbeddedSession'];
    onTransferAnnotationsToTarget: SideChatWorkspaceProps['onTransferAnnotationsToTarget'];
    onReturnAnnotationsToParent?: SideChatWorkspaceProps['onReturnAnnotationsToParent'];
    onCloseTab: () => void;
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const activeDrag = useActiveAnnotationDrag();
    const [dragOver, setDragOver] = React.useState(false);
    const [notice, setNotice] = React.useState<string | null>(null);
    const [promoting, setPromoting] = React.useState(false);
    const [archiving, setArchiving] = React.useState(false);
    const [summarizing, setSummarizing] = React.useState(false);
    const [addedFeedback, setAddedFeedback] = React.useState(false);
    const dropRef = React.useRef<HTMLDivElement>(null);
    const onTransferRef = React.useRef(onTransferAnnotationsToTarget);
    onTransferRef.current = onTransferAnnotationsToTarget;

    const sessionTitle = liveSession ? getSessionName(liveSession) : tab.title;
    const resolvedAgent = resolvePortableForkAgent(liveSession?.metadata?.flavor) ?? tab.agent;
    const agentLabel = SIDE_CHAT_AGENT_DISPLAY_LABELS[resolvedAgent];
    const isSideChatChild = Boolean(liveSession && getSideChatMetadata(liveSession.metadata));
    const isPromoted = liveSession?.metadata?.sideChat?.promotedAt !== undefined;

    React.useEffect(() => {
        if (!addedFeedback) return;
        const timer = setTimeout(() => setAddedFeedback(false), 1800);
        return () => clearTimeout(timer);
    }, [addedFeedback]);

    React.useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(null), 2600);
        return () => clearTimeout(timer);
    }, [notice]);

    const allSessions = useAllSessions();
    // Resolve the verified active execution ID for switched side chats while keeping
    // stable logical root `tab.sessionId` for tab identity and lifecycle actions (R2-P1-8).
    const resolvedExecutionId = React.useMemo(() => {
        const sessions = storage.getState().sessions;
        if (!sessions[tab.sessionId]) return tab.sessionId;
        return resolveConversationSessionId(sessions, tab.sessionId);
    }, [allSessions, tab.sessionId]);

    const isIncomingDrag = activeDrag !== null && activeDrag.sourceSessionId !== resolvedExecutionId;

    React.useEffect(() => {
        const el = dropRef.current;
        if (!el || !resolvedExecutionId) return;
        return registerAnnotationDropTarget({
            element: el,
            targetKey: resolvedExecutionId,
            canDrop: (payload) => payload.sourceSessionId !== resolvedExecutionId,
            onDragEnter: () => setDragOver(true),
            onDragLeave: () => setDragOver(false),
            onDrop: (payload) => {
                setDragOver(false);
                if (payload.sourceSessionId === resolvedExecutionId) return;
                void onTransferRef.current(payload.sourceSessionId, payload.annotationIds, {
                    tabId: tab.id,
                    targetKey: resolvedExecutionId,
                    targetTitle: sessionTitle,
                    targetSessionId: tab.sessionId,
                });
            },
        });
    }, [resolvedExecutionId, sessionTitle, tab.id, tab.sessionId]);

    const handleBringSummaryBack = React.useCallback(async () => {
        if (summarizing) return;
        setSummarizing(true);
        try {
            const sessionsSnapshot = storage.getState().sessions;
            const activeExecId = sessionsSnapshot[tab.sessionId]
                ? resolveConversationSessionId(sessionsSnapshot, tab.sessionId)
                : tab.sessionId;
            if (!activeExecId) {
                setNotice(t('sideChat.loadingLatestFailed'));
                return;
            }
            let msgState = storage.getState().sessionMessages[activeExecId];
            // Never silently summarize a stale older history page: load the verified latest window on active execution first.
            if (!msgState?.isLoaded || msgState.hasMoreNewer || msgState.isAtLatest === false) {
                try {
                    if (msgState?.hasMoreNewer || msgState?.isAtLatest === false) {
                        await sync.jumpToLatestMessages?.(activeExecId);
                    } else {
                        await sync.ensureMessagesLoaded?.(activeExecId);
                    }
                } catch {
                    setNotice(t('sideChat.loadingLatestFailed'));
                    return;
                }
                msgState = storage.getState().sessionMessages[activeExecId];
                if (!msgState?.isLoaded || msgState.hasMoreNewer || msgState.isAtLatest === false) {
                    setNotice(t('sideChat.loadingLatestFailed'));
                    return;
                }
            }
            // Merge messages across the verified side-chat execution chain (newest execution + earlier loaded segments).
            const chain = sessionsSnapshot[tab.sessionId]
                ? (getConversationSessionChain(sessionsSnapshot, tab.sessionId) ?? [activeExecId])
                : [activeExecId];
            const allMessagesById = new Map<string, Message>();
            for (const segmentId of [...chain].reverse()) {
                const segmentMessages = storage.getState().sessionMessages[segmentId]?.messages ?? [];
                for (const message of segmentMessages) {
                    allMessagesById.set(message.id, message);
                }
            }
            const messages = [...allMessagesById.values()];
            const variants = buildSideChatSummaryVariants(messages);
            if (!variants) {
                setNotice(t('sideChat.noMessagesToSummarize'));
                return;
            }
            bringBackDraftStore.add(parentRootSessionId, {
                sourceSessionId: tab.sessionId,
                sourceTitle: t('sideChat.bringBackSummaryTitle', { title: sessionTitle }),
                sourceAgentLabel: agentLabel,
                kind: 'summary',
                variants,
            });
            setAddedFeedback(true);
        } finally {
            setSummarizing(false);
        }
    }, [agentLabel, parentRootSessionId, sessionTitle, summarizing, tab.sessionId]);

    const handleBringSingleMessage = React.useCallback((message: AgentTextMessage) => {
        const variants = buildSingleReplyVariants(message.text);
        if (!variants) return;
        bringBackDraftStore.add(parentRootSessionId, {
            sourceSessionId: tab.sessionId,
            sourceTitle: t('sideChat.bringBackSingleTitle', { title: sessionTitle }),
            sourceAgentLabel: agentLabel,
            kind: 'single-reply',
            variants,
        });
        setAddedFeedback(true);
    }, [agentLabel, parentRootSessionId, sessionTitle, tab.sessionId]);

    const handlePromote = React.useCallback(async () => {
        if (promoting || isPromoted) return;
        setPromoting(true);
        try {
            await promoteSideChatSession(tab.sessionId);
            setNotice(t('sideChat.promoted'));
        } catch {
            setNotice(t('common.error'));
        } finally {
            setPromoting(false);
        }
    }, [isPromoted, promoting, tab.sessionId]);

    const handleDiscard = React.useCallback(async () => {
        if (archiving) return;
        setArchiving(true);
        try {
            const sessionsSnapshot = storage.getState().sessions;
            const chainIds = sessionsSnapshot[tab.sessionId]
                ? (getConversationSessionChain(sessionsSnapshot, tab.sessionId) ?? [])
                : [];
            await archiveSideChatSession(tab.sessionId);
            // Clear moved annotation badges across root, active execution, and every verified chain member (R3-P2-4).
            const clearedTargets = new Set<string>([tab.sessionId, ...chainIds]);
            if (resolvedExecutionId) clearedTargets.add(resolvedExecutionId);
            for (const targetId of clearedTargets) {
                clearTransferredForTarget(parentRootSessionId, targetId);
            }
            onCloseTab();
        } catch {
            setNotice(t('common.error'));
            setArchiving(false);
        }
    }, [archiving, onCloseTab, parentRootSessionId, resolvedExecutionId, tab.sessionId]);

    const contextValue = React.useMemo(() => ({
        parentSessionId: parentRootSessionId,
        sideSessionId: tab.sessionId,
        sideChatTitle: sessionTitle,
        sideChatAgentLabel: agentLabel,
        onBringSingleMessage: handleBringSingleMessage,
        onReturnAnnotationsToParent,
    }), [agentLabel, handleBringSingleMessage, onReturnAnnotationsToParent, parentRootSessionId, sessionTitle, tab.sessionId]);

    return (
        <div
            ref={dropRef}
            data-testid="sidechat-live-view"
            style={{
                flex: 1,
                width: '100%',
                minWidth: 0,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                position: 'relative',
                background: 'transparent',
                outline: dragOver ? `2px dashed ${c.accent}` : 'none',
                outlineOffset: -4,
            }}
        >
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '6px 10px',
                    borderBottom: `1px solid ${c.divider}`,
                    background: 'transparent',
                    flexShrink: 0,
                    minWidth: 0,
                    flexWrap: 'wrap',
                }}
            >
                <span style={{ fontSize: 11, fontWeight: 600, color: c.textSecondary, background: c.surfaceSelected, borderRadius: 999, padding: '2px 7px', flexShrink: 0 }}>
                    {agentLabel}
                </span>
                <span style={{ flex: 1, minWidth: 60, fontSize: 12, color: c.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {sessionTitle}
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                    <button
                        type="button"
                        disabled={summarizing}
                        data-testid="sidechat-add-to-conversation"
                        onClick={() => { void handleBringSummaryBack(); }}
                        style={{
                            border: `1px solid ${addedFeedback ? c.accent : c.divider}`,
                            background: addedFeedback ? c.surfaceSelected : c.surfaceHigh,
                            color: addedFeedback ? c.accent : c.text,
                            borderRadius: 8,
                            padding: '4px 9px',
                            font: 'inherit',
                            fontSize: 11,
                            fontWeight: 500,
                            cursor: summarizing ? 'default' : 'pointer',
                            opacity: summarizing ? 0.65 : 1,
                            flexShrink: 0,
                        }}
                    >
                        {summarizing
                            ? t('sideChat.addingSummary')
                            : addedFeedback
                                ? `✓ ${t('sideChat.addToConversation')}`
                                : t('sideChat.addToConversation')}
                    </button>
                    {isSideChatChild && (
                        <>
                            <button
                                type="button"
                                data-testid="sidechat-promote"
                                disabled={isPromoted || promoting}
                                title={isPromoted ? t('sideChat.promoted') : t('sideChat.promoteToSession')}
                                onClick={() => { void handlePromote(); }}
                                style={{
                                    border: `1px solid ${c.divider}`,
                                    background: 'transparent',
                                    color: isPromoted ? c.accent : c.textSecondary,
                                    opacity: promoting ? 0.5 : 1,
                                    borderRadius: 8,
                                    padding: '4px 8px',
                                    font: 'inherit',
                                    fontSize: 11,
                                    cursor: isPromoted || promoting ? 'default' : 'pointer',
                                    flexShrink: 0,
                                }}
                            >
                                {isPromoted ? t('sideChat.promoted') : t('sideChat.promoteToSession')}
                            </button>
                            <button
                                type="button"
                                data-testid="sidechat-discard"
                                disabled={archiving}
                                aria-label={t('sideChat.discard')}
                                title={t('sideChat.discard')}
                                onClick={() => { void handleDiscard(); }}
                                style={{
                                    border: 0,
                                    background: 'transparent',
                                    color: c.textSecondary,
                                    borderRadius: 6,
                                    padding: '4px 6px',
                                    font: 'inherit',
                                    fontSize: 12,
                                    cursor: archiving ? 'default' : 'pointer',
                                    flexShrink: 0,
                                }}
                            >
                                🗑
                            </button>
                        </>
                    )}
                </div>
            </div>
            {notice && (
                <div role="status" style={{ padding: '5px 10px', fontSize: 11, color: c.textLink, background: c.surfaceSelected, borderBottom: `1px solid ${c.divider}` }}>
                    {notice}
                </div>
            )}
            {isIncomingDrag && (
                <div
                    style={{
                        padding: '6px 10px',
                        fontSize: 11,
                        color: c.accent,
                        background: c.surfaceSelected,
                        borderBottom: `1px dashed ${c.accent}`,
                        textAlign: 'center',
                    }}
                >
                    {t('sideChat.dropHint', { title: sessionTitle })}
                </div>
            )}
            <div style={{ flex: 1, width: '100%', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                <SideChatMessageContext.Provider value={contextValue}>
                    {renderEmbeddedSession(tab.sessionId, { active })}
                </SideChatMessageContext.Provider>
            </div>
        </div>
    );
}

function SideChatLinkedView({
    linkedSessions,
    onSelectSession,
    onCreateNew,
}: {
    linkedSessions: readonly Session[];
    onSelectSession: (session: Session) => void;
    onCreateNew: () => void;
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const [hoveredId, setHoveredId] = React.useState<string | null>(null);
    return (
        <div data-testid="sidechat-linked-view" style={{ flex: 1, width: '100%', minWidth: 0, boxSizing: 'border-box', overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 10, background: 'transparent' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: c.text }}>{t('sideChat.linkedItems')}</span>
                <button
                    type="button"
                    onClick={onCreateNew}
                    style={{
                        border: `1px solid ${c.divider}`,
                        background: c.surfaceSelected,
                        color: c.text,
                        borderRadius: 8,
                        padding: '5px 10px',
                        font: 'inherit',
                        fontSize: 12,
                        cursor: 'pointer',
                        flexShrink: 0,
                    }}
                >
                    + {t('sideChat.newSideChat')}
                </button>
            </div>
            {linkedSessions.length === 0 ? (
                <div style={{ fontSize: 12, color: c.textSecondary, padding: '24px 8px', textAlign: 'center' }}>
                    {t('sideChat.emptyLinked')}
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {linkedSessions.map(session => {
                        const agent = resolvePortableForkAgent(session.metadata?.flavor) ?? 'claude';
                        const promoted = session.metadata?.sideChat?.promotedAt !== undefined;
                        const hovered = hoveredId === session.id;
                        return (
                            <button
                                key={session.id}
                                type="button"
                                data-testid={`sidechat-linked-item-${session.id}`}
                                onClick={() => onSelectSession(session)}
                                onMouseEnter={() => setHoveredId(session.id)}
                                onMouseLeave={() => setHoveredId(current => (current === session.id ? null : current))}
                                style={{
                                    border: `1px solid ${c.divider}`,
                                    background: hovered ? c.surfaceSelected : c.surfacePressed,
                                    color: c.text,
                                    borderRadius: 10,
                                    padding: '10px 12px',
                                    textAlign: 'left',
                                    cursor: 'pointer',
                                    font: 'inherit',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: 8,
                                    minWidth: 0,
                                }}
                            >
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, fontWeight: 500, minWidth: 0 }}>
                                    {getSessionName(session)}
                                </span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0, fontSize: 11, color: c.textSecondary }}>
                                    <span>{SIDE_CHAT_AGENT_DISPLAY_LABELS[agent]}</span>
                                    {promoted && <span style={{ color: c.accent }}>· {t('sideChat.promoted')}</span>}
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

type LiveTabDropTargetInfo = {
    activeExecId: string;
    chainIds: ReadonlySet<string>;
};

function SideChatTabPill({
    tab,
    index,
    isActive,
    isHovered,
    canClose,
    singleTab = false,
    liveTargetInfo,
    subagentMeta,
    tabRef,
    onHoverEnter,
    onHoverLeave,
    onSelect,
    onKeyDown,
    onClose,
    onDropAnnotations,
    dragConfig,
}: {
    tab: SideChatTab | { id: typeof MAIN_SESSION_TAB_ID; kind: 'main-session'; title: string };
    index: number;
    isActive: boolean;
    isHovered: boolean;
    canClose: boolean;
    /** When this pill is the sole tab in its pane, allow it to shrink to fit the tab strip without clipping its badge or close button. */
    singleTab?: boolean;
    /** Precomputed snapshot cache for O(1) dragover `canDrop` checks (V2R2-P2-4). */
    liveTargetInfo?: LiveTabDropTargetInfo;
    /** Reactive status / version metadata for subagent and delegated-task tabs. */
    subagentMeta?: SubagentSplitTabMeta | null;
    tabRef: (el: HTMLButtonElement | null) => void;
    onHoverEnter: () => void;
    onHoverLeave: () => void;
    onSelect: () => void;
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => void;
    onClose: (wasFocused: boolean) => void;
    onDropAnnotations: (
        sourceSessionId: string,
        annotationIds: readonly string[],
        target: { tabId: string; targetKey: string; targetTitle: string; targetSessionId?: string },
    ) => void;
    dragConfig?: {
        parentRootId: string;
        paneId: string;
        disabled?: boolean;
    };
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const pillRef = React.useRef<HTMLDivElement>(null);
    const [dragOver, setDragOver] = React.useState(false);
    const onDropRef = React.useRef(onDropAnnotations);
    onDropRef.current = onDropAnnotations;
    const onSelectRef = React.useRef(onSelect);
    onSelectRef.current = onSelect;
    const liveTargetInfoRef = React.useRef(liveTargetInfo);
    liveTargetInfoRef.current = liveTargetInfo;

    const isEligibleDropTab = (tab.kind === 'sidechat-draft' && !tab.materializing) || tab.kind === 'sidechat-session';
    const isSubagentLike = tab.kind === 'delegated-task' || tab.kind === 'subagent';
    const resolvedDisplayTitle = subagentMeta?.title?.trim() || resolveSideChatTabTitle(tab);

    React.useEffect(() => {
        const el = pillRef.current;
        if (!el || !dragConfig || dragConfig.disabled) return;
        const isMaterializingDraft = tab.kind === 'sidechat-draft' && tab.materializing;
        if (isMaterializingDraft) return;
        return registerDraggableSplitTab(el, {
            parentRootId: dragConfig.parentRootId,
            tabId: tab.id,
            sourcePaneId: dragConfig.paneId,
            title: resolvedDisplayTitle,
            previewSurface: c.surface,
            previewTextColor: c.text,
            previewBorderColor: c.divider,
        });
    }, [c.divider, c.surface, c.text, dragConfig?.disabled, dragConfig?.paneId, dragConfig?.parentRootId, resolvedDisplayTitle, tab]);

    React.useEffect(() => {
        const el = pillRef.current;
        if (!el || !isEligibleDropTab) return;
        const targetKey = tab.kind === 'sidechat-draft' ? tab.draftKey : tab.kind === 'sidechat-session' ? tab.sessionId : '';
        if (!targetKey) return;
        return registerAnnotationDropTarget({
            element: el,
            targetKey: `tab:${tab.id}:${targetKey}`,
            canDrop: (payload) => {
                if (tab.kind === 'sidechat-draft') {
                    return !tab.materializing && payload.sourceSessionId !== tab.draftKey;
                }
                if (tab.kind === 'sidechat-session') {
                    // O(1) snapshot-cached lookup during continuous dragover; exact ownership &
                    // active-execution revalidation still run inside the serialized write (V2R2-P2-4).
                    const cached = liveTargetInfoRef.current;
                    if (cached) {
                        if (!cached.activeExecId) return false;
                        return !cached.chainIds.has(payload.sourceSessionId);
                    }
                    return payload.sourceSessionId !== tab.sessionId;
                }
                return false;
            },
            onDragEnter: () => setDragOver(true),
            onDragLeave: () => setDragOver(false),
            onDrop: (payload) => {
                setDragOver(false);
                if (tab.kind === 'sidechat-draft') {
                    if (tab.materializing || payload.sourceSessionId === tab.draftKey) return;
                    onSelectRef.current();
                    onDropRef.current(payload.sourceSessionId, payload.annotationIds, {
                        tabId: tab.id,
                        targetKey: tab.draftKey,
                        targetTitle: tab.title,
                    });
                    return;
                }
                if (tab.kind === 'sidechat-session') {
                    const sessions = storage.getState().sessions;
                    const activeExecId = sessions[tab.sessionId]
                        ? resolveConversationSessionId(sessions, tab.sessionId)
                        : tab.sessionId;
                    if (!activeExecId) return;
                    if (payload.sourceSessionId === activeExecId || payload.sourceSessionId === tab.sessionId) return;
                    const chain = sessions[tab.sessionId] ? getConversationSessionChain(sessions, tab.sessionId) : null;
                    if (chain?.includes(payload.sourceSessionId)) return;
                    onSelectRef.current();
                    onDropRef.current(payload.sourceSessionId, payload.annotationIds, {
                        tabId: tab.id,
                        targetKey: activeExecId,
                        targetTitle: tab.title,
                        targetSessionId: tab.sessionId,
                    });
                }
            },
        });
    }, [isEligibleDropTab, tab]);

    const statusDotColor = subagentMeta?.status === 'running'
        ? c.textLink
        : subagentMeta?.status === 'completed'
            ? c.success
            : subagentMeta?.status === 'failed'
                ? c.textDestructive
                : subagentMeta?.status === 'attention'
                    ? c.warning
                    : subagentMeta?.status === 'cancelled'
                        ? c.textSecondary
                        : null;

    return (
        <div
            ref={pillRef}
            data-testid={`sidechat-tab-pill-${tab.id}`}
            data-split-tab-pill={tab.id}
            data-split-tab-active={isActive ? 'true' : 'false'}
            data-drop-active={dragOver ? 'true' : undefined}
            onMouseEnter={onHoverEnter}
            onMouseLeave={onHoverLeave}
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                maxWidth: singleTab ? '100%' : (isSubagentLike ? 220 : 168),
                minWidth: 0,
                borderRadius: 8,
                background: dragOver
                    ? c.surfaceSelected
                    : isActive
                        ? c.surfaceSelected
                        : isHovered
                            ? c.surfacePressed
                            : 'transparent',
                border: `1px solid ${dragOver ? c.accent : isActive ? c.divider : 'transparent'}`,
                flexShrink: singleTab ? 1 : 0,
                transition: 'background-color 110ms ease, border-color 110ms ease',
            }}
        >
            <button
                ref={tabRef}
                type="button"
                role="tab"
                tabIndex={isActive ? 0 : -1}
                aria-selected={isActive}
                data-testid={`sidechat-tab-${tab.id}`}
                title={resolvedDisplayTitle}
                onClick={onSelect}
                onKeyDown={event => onKeyDown(event, index)}
                style={{
                    border: 0,
                    background: 'transparent',
                    color: dragOver ? c.accent : isActive ? c.text : c.textSecondary,
                    padding: '4px 8px',
                    font: 'inherit',
                    fontSize: 12,
                    fontWeight: isActive || dragOver ? 600 : 400,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    minWidth: 0,
                    flex: singleTab ? '1 1 auto' : undefined,
                    maxWidth: singleTab ? '100%' : (isSubagentLike ? (canClose ? 190 : 214) : (canClose ? 136 : 164)),
                }}
            >
                {statusDotColor && (
                    <span
                        data-testid={`sidechat-tab-status-${tab.id}`}
                        data-status={subagentMeta?.status}
                        aria-hidden="true"
                        style={{
                            width: 6,
                            height: 6,
                            borderRadius: 999,
                            background: statusDotColor,
                            flexShrink: 0,
                        }}
                    />
                )}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flexShrink: 1 }}>
                    {resolvedDisplayTitle}
                </span>
                {subagentMeta?.badge && (
                    <span
                        data-testid={`sidechat-tab-badge-${tab.id}`}
                        style={{
                            fontSize: 10,
                            lineHeight: 1.2,
                            color: c.textSecondary,
                            flexShrink: 0,
                        }}
                    >
                        {subagentMeta.badge}
                    </span>
                )}
            </button>
            {canClose && (
                <button
                    type="button"
                    data-testid={`sidechat-tab-close-${tab.id}`}
                    aria-label={t('sideChat.close')}
                    onClick={event => {
                        const wasFocused = event.currentTarget === document.activeElement || isActive;
                        onClose(wasFocused);
                    }}
                    style={{
                        border: 0,
                        background: 'transparent',
                        color: c.textSecondary,
                        padding: '4px 6px 4px 2px',
                        cursor: 'pointer',
                        font: 'inherit',
                        fontSize: 12,
                        lineHeight: 1,
                        flexShrink: 0,
                    }}
                >
                    ×
                </button>
            )}
        </div>
    );
}

export function SideChatWorkspace({
    parentRootSessionId,
    parentExecutionSessionId,
    parentConversationSessionIds,
    parentSession,
    active,
    canShowFilePanel,
    onOpenFiles,
    onOpenCapabilities,
    renderFilesPane,
    renderCapabilitiesPane,
    renderDelegatedTaskPane,
    renderSubagentPane,
    resolveSubagentTabMeta,
    renderEmbeddedSession,
    onTransferAnnotationsToTarget,
    onReturnAnnotationsToParent,
    excludedTabIds,
    composerBottomInset = 0,
}: SideChatWorkspaceProps) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const allSessions = useAllSessions();
    const { linkedSessions, liveTabTargetsBySessionId, tombstonedSessionIds } = React.useMemo(() => {
        const record: Record<string, Session> = {};
        const tombstones = new Set<string>();
        for (const entry of allSessions) {
            if (typeof entry !== 'string') {
                record[entry.id] = entry;
                if (isSessionArchived(entry) || Boolean(entry.metadata?.conversationDeletePlan)) {
                    tombstones.add(entry.id);
                }
            }
        }
        // Build one conversation resolver per sessions snapshot and share it with both
        // linked-session queries AND O(1) tab-header drag `canDrop` checks (V2R2-P2-4).
        const resolver = createConversationSessionResolver(record);
        const linked = listSessionSideChats(record, parentRootSessionId, parentConversationSessionIds, { resolver });
        const targets = new Map<string, LiveTabDropTargetInfo>();
        for (const child of linked) {
            const activeExecId = resolver.resolveActive(child.id) ?? child.id;
            const chainIds = new Set<string>([child.id, activeExecId]);
            // O(1) lookup on the prebuilt resolver instead of rebuilding the account index per child (V2R3-P2-6).
            const chain = resolver.getChain(child.id);
            if (chain) {
                for (const memberId of chain) chainIds.add(memberId);
            }
            targets.set(child.id, { activeExecId, chainIds });
        }
        return { linkedSessions: linked, liveTabTargetsBySessionId: targets, tombstonedSessionIds: tombstones };
    }, [allSessions, parentConversationSessionIds, parentRootSessionId]);

    const workspace = useSideChatWorkspaceStore(state => state.workspaces[parentRootSessionId]);
    const syncPersistedSideChats = useSideChatWorkspaceStore(state => state.syncPersistedSideChats);
    const openLauncher = useSideChatWorkspaceStore(state => state.openLauncher);
    const openNewDraft = useSideChatWorkspaceStore(state => state.openNewDraft);
    const openSessionTab = useSideChatWorkspaceStore(state => state.openSessionTab);
    const openLinkedTab = useSideChatWorkspaceStore(state => state.openLinkedTab);
    const openFilesTab = useSideChatWorkspaceStore(state => state.openFilesTab);
    const setActiveTab = useSideChatWorkspaceStore(state => state.setActiveTab);
    const updateDraft = useSideChatWorkspaceStore(state => state.updateDraft);
    const closeTab = useSideChatWorkspaceStore(state => state.closeTab);
    const toggleMaximized = useSideChatWorkspaceStore(state => state.toggleMaximized);
    const dictatingTabIds = useDictatingSplitTabIds(parentRootSessionId);

    const tabStripRef = React.useRef<HTMLDivElement | null>(null);
    const tabRefs = React.useRef(new Map<string, HTMLButtonElement | null>());
    const launcherPrimaryRef = React.useRef<HTMLButtonElement | null>(null);
    const pendingFocusRestoreRef = React.useRef(false);
    const reconciledOrphansRef = React.useRef<string | null>(null);
    const [hoveredTabId, setHoveredTabId] = React.useState<string | null>(null);
    const [hoveredAction, setHoveredAction] = React.useState<'add' | 'maximize' | null>(null);

    React.useEffect(() => {
        syncPersistedSideChats(parentRootSessionId, linkedSessions, t('sideChat.openPanel'), { tombstonedSessionIds });
    }, [linkedSessions, parentRootSessionId, syncPersistedSideChats, tombstonedSessionIds]);

    // Shared live-parent-resolving return path used by draft Close and orphan recovery:
    // resolves the active parent execution fresh inside both the key lock AND write-time
    // revalidation so a concurrent parent agent switch never returns annotations to a retired execution (V2R2-P1-4).
    const returnDraftAnnotationsToCurrentParent = React.useCallback(async (
        draftKey: string,
        annotationIds: readonly string[],
        options?: { tabIdForMaterializingGuard?: string },
    ): Promise<boolean> => {
        if (annotationIds.length === 0) return true;
        const resolveCurrentParentExec = (): string | null => {
            const sessions = storage.getState().sessions;
            if (!sessions[parentRootSessionId]) return null;
            // Require positive live resolution; never fall back to a retired execution prop
            // when a successor pointer is not yet hydrated (V2R3-P1-7).
            return resolveConversationSessionId(sessions, parentRootSessionId);
        };
        const isDraftAllowed = (): boolean => {
            if (!options?.tabIdForMaterializingGuard) return true;
            const latestWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
            const latestTab = latestWs?.tabs.find(
                (tab): tab is SideChatDraftTab => tab.id === options.tabIdForMaterializingGuard && tab.kind === 'sidechat-draft',
            );
            return Boolean(latestTab && !latestTab.materializing);
        };

        for (let attempt = 0; attempt < 2; attempt += 1) {
            if (!isDraftAllowed()) return false;
            const targetParentExec = resolveCurrentParentExec();
            if (!targetParentExec || targetParentExec === draftKey) return false;
            const outcome = await runDraftsExclusive([draftKey, targetParentExec], async (): Promise<'retry' | boolean> => {
                if (!isDraftAllowed()) return false;
                if (resolveCurrentParentExec() !== targetParentExec) return 'retry';
                const currentUnsent = annotationDraftStore.getSnapshot(draftKey);
                const idsToMove = annotationIds.filter(id => currentUnsent.some(item => item.id === id));
                if (idsToMove.length === 0) return true;
                let staleAtWrite = false;
                const returned = await annotationDraftStore.transferAtomic(draftKey, targetParentExec, idsToMove, {
                    beforeWrite: () => {
                        const valid = isDraftAllowed() && resolveCurrentParentExec() === targetParentExec;
                        if (!valid) staleAtWrite = true;
                        return valid;
                    },
                });
                if (staleAtWrite) return 'retry';
                for (const item of returned) {
                    removeTransferredAnnotation(parentRootSessionId, item.id);
                }
                return true;
            });
            if (outcome !== 'retry') return outcome;
        }
        return false;
    }, [parentExecutionSessionId, parentRootSessionId]);

    // Recover any orphaned draft annotations left behind by an unexpected crash/reload without a matching draft tab.
    React.useEffect(() => {
        if (!workspace?.restoredDrafts || reconciledOrphansRef.current === parentRootSessionId) return;
        reconciledOrphansRef.current = parentRootSessionId;
        const ownedDraftKeys = new Set(
            workspace.tabs
                .filter((tab): tab is SideChatDraftTab => tab.kind === 'sidechat-draft')
                .map(tab => tab.draftKey),
        );
        const orphanKeys = listAnnotationStorageSessionIds(`sidechat-draft:${parentRootSessionId}:`)
            .filter(key => !ownedDraftKeys.has(key));
        for (const key of orphanKeys) {
            const items = annotationDraftStore.getSnapshot(key);
            if (items.length > 0) {
                void returnDraftAnnotationsToCurrentParent(key, items.map(item => item.id)).catch(() => {});
            }
        }
    }, [parentRootSessionId, returnDraftAnnotationsToCurrentParent, workspace?.restoredDrafts, workspace?.tabs]);

    const draftDefaults = React.useCallback((): SideChatDraftDefaults => {
        const flavor = resolvePortableForkAgent(parentSession.metadata?.flavor) ?? 'claude';
        const parentMagpie = flavor === 'codex' && parentSession.metadata?.codexMagpieConnection === true
            ? (parentSession.modelMode ?? parentSession.metadata?.currentModelCode ?? null)
            : null;
        return {
            agent: flavor,
            modelMode: parentSession.modelMode ?? parentSession.metadata?.currentModelCode ?? null,
            effortLevel: parentSession.effortLevel ?? parentSession.metadata?.currentThoughtLevelCode ?? null,
            fastMode: parentSession.fastMode ?? false,
            ...(flavor === 'codex'
                ? (parentMagpie
                    ? { magpieModel: parentMagpie, expectedCodexAccountProfileId: null }
                    : { expectedCodexAccountProfileId: parentSession.metadata?.codexAccountProfileId ?? null })
                : {}),
            title: t('sideChat.tabTitle'),
        };
    }, [parentSession]);

    const handleCloseTab = React.useCallback(async (tabId: string, restoreFocus: boolean) => {
        const currentWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
        const target = currentWs?.tabs.find(tab => tab.id === tabId);
        if (!target) return;

        if (target.kind === 'sidechat-draft') {
            if (target.materializing) return;
            const unsentSnapshot = annotationDraftStore.getSnapshot(target.draftKey);
            if (unsentSnapshot.length > 0) {
                try {
                    const returned = await returnDraftAnnotationsToCurrentParent(
                        target.draftKey,
                        unsentSnapshot.map(item => item.id),
                        { tabIdForMaterializingGuard: tabId },
                    );
                    if (!returned) {
                        const latestWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
                        const latestTarget = latestWs?.tabs.find(
                            (tab): tab is SideChatDraftTab => tab.id === tabId && tab.kind === 'sidechat-draft',
                        );
                        if (latestTarget && !latestTarget.materializing) {
                            updateDraft(parentRootSessionId, latestTarget.id, { error: t('sideChat.transferFailed') });
                        }
                        return;
                    }
                } catch {
                    // Keep the draft open and accessible if atomic return failed!
                    updateDraft(parentRootSessionId, target.id, { error: t('sideChat.transferFailed') });
                    return;
                }
            }
            await runDraftExclusive(target.draftKey, async () => {
                const latestWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
                const latestTarget = latestWs?.tabs.find(
                    (tab): tab is SideChatDraftTab => tab.id === tabId && tab.kind === 'sidechat-draft',
                );
                if (!latestTarget || latestTarget.materializing) return;
                // If another annotation arrived between return and closing, leave the draft open rather than dropping it.
                if (annotationDraftStore.getSnapshot(latestTarget.draftKey).length > 0) return;
                clearTransferredForTarget(parentRootSessionId, latestTarget.draftKey);
                clearSessionAttachmentDraft(latestTarget.draftKey);
                pendingFocusRestoreRef.current = restoreFocus;
                closeTab(parentRootSessionId, tabId, t('sideChat.openPanel'));
            });
            return;
        }

        pendingFocusRestoreRef.current = restoreFocus;
        closeTab(parentRootSessionId, tabId, t('sideChat.openPanel'));
    }, [closeTab, parentRootSessionId, returnDraftAnnotationsToCurrentParent, updateDraft]);

    const handleCreateSideChat = React.useCallback(() => {
        openNewDraft(parentRootSessionId, draftDefaults());
    }, [draftDefaults, openNewDraft, parentRootSessionId]);

    const handleDropCreateSideChat = React.useCallback((sourceSessionId: string, annotationIds: readonly string[]) => {
        const created = openNewDraft(parentRootSessionId, draftDefaults());
        void onTransferAnnotationsToTarget(sourceSessionId, annotationIds, {
            tabId: created.id,
            targetKey: created.draftKey,
            targetTitle: created.title,
        });
    }, [draftDefaults, onTransferAnnotationsToTarget, openNewDraft, parentRootSessionId]);

    const tabs: SideChatTab[] = workspace?.tabs ?? [];
    const activeTab = tabs.find(tab => tab.id === workspace?.activeTabId) ?? tabs[0];
    const maximized = workspace?.maximized ?? false;
    const linkedById = React.useMemo(() => new Map(linkedSessions.map(item => [item.id, item])), [linkedSessions]);

    const handleAddTabClick = React.useCallback(() => {
        if (activeTab?.kind === 'launcher') {
            handleCreateSideChat();
            return;
        }
        openLauncher(parentRootSessionId, t('sideChat.openPanel'));
    }, [activeTab?.kind, handleCreateSideChat, openLauncher, parentRootSessionId]);

    const revealTabInStrip = React.useCallback((tabId: string) => {
        const el = tabRefs.current.get(tabId);
        if (!el) return;
        const strip = tabStripRef.current;
        if (strip && strip.clientWidth > 0 && el.offsetWidth > 0) {
            const left = el.offsetLeft;
            const right = left + el.offsetWidth;
            if (left < strip.scrollLeft) {
                strip.scrollLeft = left;
            } else if (right > strip.scrollLeft + strip.clientWidth) {
                strip.scrollLeft = right - strip.clientWidth;
            }
            return;
        }
        el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }, []);

    // Reveal the selected tab inside the horizontal overflow strip whenever activeTab changes (V2R1-P2-7).
    React.useEffect(() => {
        if (!activeTab) return;
        revealTabInStrip(activeTab.id);
    }, [activeTab?.id, revealTabInStrip]);

    // Restore keyboard focus cleanly to the surviving active tab (or launcher) after closing a tab.
    React.useEffect(() => {
        if (!pendingFocusRestoreRef.current || !activeTab) return;
        pendingFocusRestoreRef.current = false;
        const focusTarget = tabs.length === 1 && activeTab.kind === 'launcher'
            ? (launcherPrimaryRef.current ?? tabRefs.current.get(activeTab.id))
            : tabRefs.current.get(activeTab.id);
        focusTarget?.focus({ preventScroll: true });
        revealTabInStrip(activeTab.id);
    }, [activeTab?.id, activeTab?.kind, revealTabInStrip, tabs.length]);

    const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        if (tabs.length <= 1) return;
        let nextIndex: number | null = null;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = tabs.length - 1;
        if (nextIndex === null) return;
        event.preventDefault();
        const nextTab = tabs[nextIndex];
        setActiveTab(parentRootSessionId, nextTab.id);
        tabRefs.current.get(nextTab.id)?.focus({ preventScroll: true });
        revealTabInStrip(nextTab.id);
    };

    return (
        <div
            data-testid="sidechat-workspace"
            style={{
                flex: 1,
                width: '100%',
                minWidth: 0,
                minHeight: 0,
                overflow: 'hidden',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                // The parent DesktopRightPanelFrame owns the panel surface (DreamSkin glass or theme surface);
                // keep inner root transparent per theme-and-visual-standard.md so photo skins shine through cleanly.
                background: 'transparent',
                color: c.text,
            }}
        >
            <div
                data-testid="sidechat-tab-bar"
                role="tablist"
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '6px 8px',
                    borderBottom: `1px solid ${c.divider}`,
                    background: 'transparent',
                    flexShrink: 0,
                    minWidth: 0,
                }}
            >
                <div
                    ref={tabStripRef}
                    data-testid="sidechat-tab-strip"
                    style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 4, overflowX: 'auto' }}
                >
                    {tabs.map((tab, index) => {
                        const isActive = tab.id === activeTab?.id;
                        const isHovered = hoveredTabId === tab.id;
                        const canClose = (tabs.length > 1 || tab.kind !== 'launcher')
                            && !(tab.kind === 'sidechat-draft' && tab.materializing);
                        return (
                            <SideChatTabPill
                                key={tab.id}
                                tab={tab}
                                index={index}
                                isActive={isActive}
                                isHovered={isHovered}
                                canClose={canClose}
                                singleTab={tabs.length === 1}
                                liveTargetInfo={tab.kind === 'sidechat-session' ? liveTabTargetsBySessionId.get(tab.sessionId) : undefined}
                                subagentMeta={(tab.kind === 'delegated-task' || tab.kind === 'subagent')
                                    ? resolveSubagentTabMeta?.(tab)
                                    : undefined}
                                tabRef={el => { tabRefs.current.set(tab.id, el); }}
                                onHoverEnter={() => setHoveredTabId(tab.id)}
                                onHoverLeave={() => setHoveredTabId(current => (current === tab.id ? null : current))}
                                onSelect={() => setActiveTab(parentRootSessionId, tab.id)}
                                onKeyDown={handleTabKeyDown}
                                onClose={wasFocused => { void handleCloseTab(tab.id, wasFocused); }}
                                onDropAnnotations={(sourceSessionId, annotationIds, target) => {
                                    void onTransferAnnotationsToTarget(sourceSessionId, annotationIds, target);
                                }}
                            />
                        );
                    })}
                </div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                    <button
                        type="button"
                        data-testid="sidechat-add-tab"
                        aria-label={t('sideChat.openPanel')}
                        title={t('sideChat.openPanel')}
                        onClick={handleAddTabClick}
                        onMouseEnter={() => setHoveredAction('add')}
                        onMouseLeave={() => setHoveredAction(current => (current === 'add' ? null : current))}
                        style={{
                            border: 0,
                            background: hoveredAction === 'add' ? c.surfacePressed : 'transparent',
                            color: hoveredAction === 'add' ? c.text : c.textSecondary,
                            borderRadius: 8,
                            width: 28,
                            height: 28,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            font: 'inherit',
                            fontSize: 16,
                            flexShrink: 0,
                            transition: 'background-color 110ms ease',
                        }}
                    >
                        +
                    </button>
                    <button
                        type="button"
                        data-testid="sidechat-maximize-toggle"
                        aria-pressed={maximized}
                        aria-label={t(maximized ? 'sideChat.restore' : 'sideChat.maximize')}
                        title={t(maximized ? 'sideChat.restore' : 'sideChat.maximize')}
                        onClick={() => toggleMaximized(parentRootSessionId)}
                        onMouseEnter={() => setHoveredAction('maximize')}
                        onMouseLeave={() => setHoveredAction(current => (current === 'maximize' ? null : current))}
                        style={{
                            border: 0,
                            background: maximized ? c.surfaceSelected : hoveredAction === 'maximize' ? c.surfacePressed : 'transparent',
                            color: maximized ? c.accent : hoveredAction === 'maximize' ? c.text : c.textSecondary,
                            borderRadius: 8,
                            width: 28,
                            height: 28,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            font: 'inherit',
                            fontSize: 13,
                            flexShrink: 0,
                            transition: 'background-color 110ms ease',
                        }}
                    >
                        {maximized ? <RestorePaneIcon size={15} /> : <MaximizePaneIcon size={15} />}
                    </button>
                </div>
            </div>

            {activeTab?.kind === 'launcher' && (
                <SideChatLauncherView
                    parentRootSessionId={parentRootSessionId}
                    active={active}
                    canShowFilePanel={canShowFilePanel}
                    linkedCount={linkedSessions.length}
                    primaryButtonRef={launcherPrimaryRef}
                    onCreateSideChat={handleCreateSideChat}
                    onOpenFiles={onOpenFiles}
                    onOpenCapabilities={onOpenCapabilities}
                    onOpenLinked={() => openLinkedTab(parentRootSessionId, t('sideChat.linkedItems'))}
                    onDropCreateSideChat={handleDropCreateSideChat}
                />
            )}

            {/* Render active draft/live tab PLUS any inactive sibling currently finalizing voice dictation
                in ONE flat keyed list so switching sibling tabs NEVER unmounts & cancels ASR (V3R2-P1-3). */}
            {tabs
                .filter(tab => (tab.kind === 'sidechat-draft' || tab.kind === 'sidechat-session')
                    && !excludedTabIds?.has(tab.id)
                    && (tab.id === activeTab?.id || dictatingTabIds.has(tab.id)))
                .sort((a, b) => a.id.localeCompare(b.id))
                .map(tab => {
                    const isCurrent = tab.id === activeTab?.id;
                    return (
                        <div
                            key={tab.id}
                            data-split-stage={parentRootSessionId}
                            data-split-tab={tab.id}
                            aria-hidden={!isCurrent || undefined}
                            {...(!isCurrent ? { inert: true } as any : {})}
                            style={{
                                flex: isCurrent ? 1 : undefined,
                                minWidth: 0,
                                minHeight: 0,
                                display: isCurrent ? 'flex' : 'none',
                                flexDirection: 'column',
                                overflow: 'hidden',
                                pointerEvents: isCurrent ? 'auto' : 'none',
                            }}
                        >
                            {tab.kind === 'sidechat-draft' && (
                                <SideChatDraftView
                                    parentRootSessionId={parentRootSessionId}
                                    parentExecutionSessionId={parentExecutionSessionId}
                                    parentConversationSessionIds={parentConversationSessionIds}
                                    parentSession={parentSession}
                                    tab={tab}
                                    active={active && isCurrent}
                                    composerBottomInset={composerBottomInset}
                                    onTransferAnnotationsToTarget={onTransferAnnotationsToTarget}
                                    onReturnAnnotationsToParent={onReturnAnnotationsToParent}
                                />
                            )}
                            {tab.kind === 'sidechat-session' && (
                                <SideChatLiveSessionView
                                    parentRootSessionId={parentRootSessionId}
                                    tab={tab}
                                    liveSession={linkedById.get(tab.sessionId)}
                                    active={active && isCurrent}
                                    renderEmbeddedSession={renderEmbeddedSession}
                                    onTransferAnnotationsToTarget={onTransferAnnotationsToTarget}
                                    onReturnAnnotationsToParent={onReturnAnnotationsToParent}
                                    onCloseTab={() => { void handleCloseTab(tab.id, true); }}
                                />
                            )}
                        </div>
                    );
                })}

            {activeTab?.kind === 'linked' && (
                <SideChatLinkedView
                    linkedSessions={linkedSessions}
                    onSelectSession={session => openSessionTab(parentRootSessionId, session)}
                    onCreateNew={handleCreateSideChat}
                />
            )}

            {activeTab?.kind === 'files' && (
                renderFilesPane ? (
                    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                        {renderFilesPane(activeTab.mode, nextMode => {
                            openFilesTab(
                                parentRootSessionId,
                                t(nextMode === 'changes' ? 'sideChat.diffItem' : 'sideChat.filesItem'),
                                nextMode,
                            );
                        }, { active })}
                    </div>
                ) : (
                    <div
                        data-testid="sidechat-files-unavailable"
                        style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 16, textAlign: 'center', color: c.textSecondary, fontSize: 13 }}
                    >
                        <span>{t('sideChat.filesUnavailable')}</span>
                        {canShowFilePanel ? (
                            <button
                                type="button"
                                onClick={() => onOpenFiles(activeTab.mode)}
                                style={{
                                    border: `1px solid ${c.divider}`,
                                    borderRadius: 10,
                                    padding: '8px 14px',
                                    background: c.surfaceHigh,
                                    color: c.text,
                                    font: 'inherit',
                                    fontSize: 13,
                                    cursor: 'pointer',
                                }}
                            >
                                {t(activeTab.mode === 'changes' ? 'sideChat.diffItem' : 'sideChat.filesItem')}
                            </button>
                        ) : (
                            <button
                                type="button"
                                data-testid="sidechat-files-unavailable-close"
                                onClick={() => { void handleCloseTab(activeTab.id, true); }}
                                style={{
                                    border: `1px solid ${c.divider}`,
                                    borderRadius: 10,
                                    padding: '8px 14px',
                                    background: c.surfaceHigh,
                                    color: c.text,
                                    font: 'inherit',
                                    fontSize: 13,
                                    cursor: 'pointer',
                                }}
                            >
                                {t('sideChat.close')}
                            </button>
                        )}
                    </div>
                )
            )}

            {activeTab?.kind === 'capabilities' && (
                renderCapabilitiesPane ? (
                    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                        {renderCapabilitiesPane({ active })}
                    </div>
                ) : (
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
                        <button
                            type="button"
                            onClick={onOpenCapabilities}
                            style={{
                                border: `1px solid ${c.divider}`,
                                borderRadius: 10,
                                padding: '8px 14px',
                                background: c.surfaceHigh,
                                color: c.text,
                                font: 'inherit',
                                fontSize: 13,
                                cursor: 'pointer',
                            }}
                        >
                            {t('sideChat.capabilitiesItem')}
                        </button>
                    </div>
                )
            )}

            {activeTab?.kind === 'delegated-task' && (
                renderDelegatedTaskPane ? (
                    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                        {renderDelegatedTaskPane(activeTab, {
                            active,
                            onCloseTab: () => { void handleCloseTab(activeTab.id, true); },
                        })}
                    </div>
                ) : (
                    <div
                        data-testid="sidechat-subagent-unavailable"
                        style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 16, textAlign: 'center', color: c.textSecondary, fontSize: 13 }}
                    >
                        <span>{t('delegation.paneUnavailable')}</span>
                        <button
                            type="button"
                            onClick={() => { void handleCloseTab(activeTab.id, true); }}
                            style={{
                                border: `1px solid ${c.divider}`,
                                borderRadius: 10,
                                padding: '8px 14px',
                                background: c.surfaceHigh,
                                color: c.text,
                                font: 'inherit',
                                fontSize: 13,
                                cursor: 'pointer',
                            }}
                        >
                            {t('sideChat.close')}
                        </button>
                    </div>
                )
            )}

            {activeTab?.kind === 'subagent' && (
                renderSubagentPane ? (
                    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                        {renderSubagentPane(activeTab, {
                            active,
                            onCloseTab: () => { void handleCloseTab(activeTab.id, true); },
                        })}
                    </div>
                ) : (
                    <div
                        data-testid="sidechat-subagent-unavailable"
                        style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 16, textAlign: 'center', color: c.textSecondary, fontSize: 13 }}
                    >
                        <span>{t('delegation.paneUnavailable')}</span>
                        <button
                            type="button"
                            onClick={() => { void handleCloseTab(activeTab.id, true); }}
                            style={{
                                border: `1px solid ${c.divider}`,
                                borderRadius: 10,
                                padding: '8px 14px',
                                background: c.surfaceHigh,
                                color: c.text,
                                font: 'inherit',
                                fontSize: 13,
                                cursor: 'pointer',
                            }}
                        >
                            {t('sideChat.close')}
                        </button>
                    </div>
                )
            )}
        </div>
    );
}

/**
 * Full-stage Orca recursive split workspace:
 * - Main Chat (`main-session`) and every Side Chat / Launcher / Linked / Files / Capabilities
 *   tab live inside one unified recursive horizontal (左右) + vertical (上下) split tree.
 * - Main Chat's React subtree stays owned by SessionView and positioned via `onMainPaneRectChange`
 *   so splitting, moving, or collapsing NEVER unmounts Main Chat.
 * - Active non-main tab bodies render in a flat map keyed by `tab.id`, so dragging a live Side Chat
 *   across panes (e.g. right -> bottom) NEVER unmounts `<SessionView embedded />`.
 */
export function SideChatSplitStage({
    parentRootSessionId,
    parentExecutionSessionId,
    parentConversationSessionIds,
    parentSession,
    active,
    visible = true,
    fuseMainHeader = false,
    canShowFilePanel,
    canShowPrWatch = false,
    onOpenFiles,
    onOpenCapabilities,
    renderEmbeddedSession,
    onTransferAnnotationsToTarget,
    onReturnAnnotationsToParent,
    stageWidth,
    stageHeight,
    paneSurfaceColor,
    onMainPaneRectChange,
    onMainPaneScrollOffsetChange,
    onRegisterMainWheelForwarder,
    renderFilesPane,
    renderCapabilitiesPane,
    renderDelegatedTaskPane,
    renderSubagentPane,
    resolveSubagentTabMeta,
    onCollapseSplit,
    composerBottomInset = 0,
}: SideChatSplitStageProps) {
    const stageVisible = visible !== false;
    const effectiveActive = active && stageVisible;
    const { theme } = useUnistyles();
    const c = theme.colors;
    const allSessions = useAllSessions();
    const activeTabDrag = useActiveSplitTabDrag();
    const stripPrefs = useSplitStripPreferences();
    const isStripMode = stripPrefs.mode === 'strip';

    const { linkedSessions, liveTabTargetsBySessionId, tombstonedSessionIds } = React.useMemo(() => {
        const record: Record<string, Session> = {};
        const tombstones = new Set<string>();
        for (const entry of allSessions) {
            if (typeof entry !== 'string') {
                record[entry.id] = entry;
                if (isSessionArchived(entry) || Boolean(entry.metadata?.conversationDeletePlan)) {
                    tombstones.add(entry.id);
                }
            }
        }
        const resolver = createConversationSessionResolver(record);
        const linked = listSessionSideChats(record, parentRootSessionId, parentConversationSessionIds, { resolver });
        const targets = new Map<string, LiveTabDropTargetInfo>();
        for (const child of linked) {
            const activeExecId = resolver.resolveActive(child.id) ?? child.id;
            const chainIds = new Set<string>([child.id, activeExecId]);
            const chain = resolver.getChain(child.id);
            if (chain) {
                for (const memberId of chain) chainIds.add(memberId);
            }
            targets.set(child.id, { activeExecId, chainIds });
        }
        return { linkedSessions: linked, liveTabTargetsBySessionId: targets, tombstonedSessionIds: tombstones };
    }, [allSessions, parentConversationSessionIds, parentRootSessionId]);

    const workspace = useSideChatWorkspaceStore(state => state.workspaces[parentRootSessionId]);
    const syncPersistedSideChats = useSideChatWorkspaceStore(state => state.syncPersistedSideChats);
    const openLauncher = useSideChatWorkspaceStore(state => state.openLauncher);
    const openNewDraft = useSideChatWorkspaceStore(state => state.openNewDraft);
    const openSessionTab = useSideChatWorkspaceStore(state => state.openSessionTab);
    const openLinkedTab = useSideChatWorkspaceStore(state => state.openLinkedTab);
    const openFilesTab = useSideChatWorkspaceStore(state => state.openFilesTab);
    const openCapabilitiesTab = useSideChatWorkspaceStore(state => state.openCapabilitiesTab);
    const splitPaneWithNewDraft = useSideChatWorkspaceStore(state => state.splitPaneWithNewDraft);
    const ensureDefaultSidePane = useSideChatWorkspaceStore(state => state.ensureDefaultSidePane);
    const moveTabToPane = useSideChatWorkspaceStore(state => state.moveTabToPane);
    const reorderSidePane = useSideChatWorkspaceStore(state => state.reorderSidePane);
    const closeSidePane = useSideChatWorkspaceStore(state => state.closeSidePane);
    const resizeSplit = useSideChatWorkspaceStore(state => state.resizeSplit);
    const resetSplitRatio = useSideChatWorkspaceStore(state => state.resetSplitRatio);
    const focusPane = useSideChatWorkspaceStore(state => state.focusPane);
    const setPaneActiveTab = useSideChatWorkspaceStore(state => state.setPaneActiveTab);
    const updateDraft = useSideChatWorkspaceStore(state => state.updateDraft);
    const closeTab = useSideChatWorkspaceStore(state => state.closeTab);
    const setMaximizedPane = useSideChatWorkspaceStore(state => state.setMaximizedPane);
    const dictatingTabIds = useDictatingSplitTabIds(parentRootSessionId);

    const reconciledOrphansRef = React.useRef<string | null>(null);
    const stageContainerRef = React.useRef<HTMLDivElement | null>(null);
    const stripScrollRef = React.useRef<HTMLDivElement | null>(null);
    const mainChromeRef = React.useRef<HTMLDivElement | null>(null);
    const scrollRafRef = React.useRef<number | null>(null);
    const snapSuspendTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const columnResizeActiveRef = React.useRef(false);
    const pinSnapGuardRaf1Ref = React.useRef<number | null>(null);
    const pinSnapGuardRaf2Ref = React.useRef<number | null>(null);
    const prevTrackOriginRef = React.useRef<{ pinActive: boolean; sideScrollLeft: number } | null>(null);
    const stripScrollLeftRef = React.useRef(0);
    const savedScrollLeftRef = React.useRef(0);
    const wasStripScrollActiveRef = React.useRef(false);
    const prevParentRootIdRef = React.useRef<string>(parentRootSessionId);
    const prevLeafIdsRef = React.useRef<Set<string> | null>(null);
    const pendingScrollPaneRef = React.useRef<string | null>(null);
    const lastVisFingerprintRef = React.useRef<string>('');
    const tabStripRefs = React.useRef(new Map<string, HTMLDivElement | null>());
    const tabRefs = React.useRef(new Map<string, HTMLButtonElement | null>());
    const launcherPrimaryRefs = React.useRef(new Map<string, HTMLButtonElement | null>());
    const addTriggerRefs = React.useRef(new Map<string, HTMLButtonElement | null>());
    const moreTriggerRefs = React.useRef(new Map<string, HTMLButtonElement | null>());
    const pendingFocusRestoreRef = React.useRef(false);
    const userClosedTabWhileVisibleRef = React.useRef(false);
    const [hoveredTabId, setHoveredTabId] = React.useState<string | null>(null);
    const [hoveredAction, setHoveredAction] = React.useState<string | null>(null);
    const [openOverflowPaneId, setOpenOverflowPaneId] = React.useState<string | null>(null);
    const [openAddMenuPaneId, setOpenAddMenuPaneId] = React.useState<string | null>(null);
    const [widenedPaneState, setWidenedPaneState] = React.useState<{
        rootId: string;
        ids: ReadonlySet<string>;
    }>(() => ({ rootId: parentRootSessionId, ids: EMPTY_WIDENED_PANE_IDS }));
    const widenedPaneIds = widenedPaneState.rootId === parentRootSessionId
        ? widenedPaneState.ids
        : EMPTY_WIDENED_PANE_IDS;
    const stripPaneWidths = React.useSyncExternalStore(
        subscribeStripPaneWidths,
        React.useCallback(() => getStripPaneWidthsSnapshot(parentRootSessionId), [parentRootSessionId]),
        () => EMPTY_STRIP_PANE_WIDTHS,
    );
    const [stripScrollLeftState, setStripScrollLeftState] = React.useState(0);

    React.useEffect(() => {
        syncPersistedSideChats(parentRootSessionId, linkedSessions, t('sideChat.openPanel'), { tombstonedSessionIds });
    }, [linkedSessions, parentRootSessionId, syncPersistedSideChats, tombstonedSessionIds]);

    const returnDraftAnnotationsToCurrentParent = React.useCallback(async (
        draftKey: string,
        annotationIds: readonly string[],
        options?: { tabIdForMaterializingGuard?: string },
    ): Promise<boolean> => {
        if (annotationIds.length === 0) return true;
        const resolveCurrentParentExec = (): string | null => {
            const sessions = storage.getState().sessions;
            if (!sessions[parentRootSessionId]) return null;
            return resolveConversationSessionId(sessions, parentRootSessionId);
        };
        const isDraftAllowed = (): boolean => {
            if (!options?.tabIdForMaterializingGuard) return true;
            const latestWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
            const latestTab = latestWs?.tabs.find(
                (tab): tab is SideChatDraftTab => tab.id === options.tabIdForMaterializingGuard && tab.kind === 'sidechat-draft',
            );
            return Boolean(latestTab && !latestTab.materializing);
        };

        for (let attempt = 0; attempt < 2; attempt += 1) {
            if (!isDraftAllowed()) return false;
            const targetParentExec = resolveCurrentParentExec();
            if (!targetParentExec || targetParentExec === draftKey) return false;
            const outcome = await runDraftsExclusive([draftKey, targetParentExec], async (): Promise<'retry' | boolean> => {
                if (!isDraftAllowed()) return false;
                if (resolveCurrentParentExec() !== targetParentExec) return 'retry';
                const currentUnsent = annotationDraftStore.getSnapshot(draftKey);
                const idsToMove = annotationIds.filter(id => currentUnsent.some(item => item.id === id));
                if (idsToMove.length === 0) return true;
                let staleAtWrite = false;
                const returned = await annotationDraftStore.transferAtomic(draftKey, targetParentExec, idsToMove, {
                    beforeWrite: () => {
                        const valid = isDraftAllowed() && resolveCurrentParentExec() === targetParentExec;
                        if (!valid) staleAtWrite = true;
                        return valid;
                    },
                });
                if (staleAtWrite) return 'retry';
                for (const item of returned) {
                    removeTransferredAnnotation(parentRootSessionId, item.id);
                }
                return true;
            });
            if (outcome !== 'retry') return outcome;
        }
        return false;
    }, [parentRootSessionId]);

    React.useEffect(() => {
        if (!workspace?.restoredDrafts || reconciledOrphansRef.current === parentRootSessionId) return;
        reconciledOrphansRef.current = parentRootSessionId;
        const ownedDraftKeys = new Set(
            workspace.tabs
                .filter((tab): tab is SideChatDraftTab => tab.kind === 'sidechat-draft')
                .map(tab => tab.draftKey),
        );
        const orphanKeys = listAnnotationStorageSessionIds(`sidechat-draft:${parentRootSessionId}:`)
            .filter(key => !ownedDraftKeys.has(key));
        for (const key of orphanKeys) {
            const items = annotationDraftStore.getSnapshot(key);
            if (items.length > 0) {
                void returnDraftAnnotationsToCurrentParent(key, items.map(item => item.id)).catch(() => {});
            }
        }
    }, [parentRootSessionId, returnDraftAnnotationsToCurrentParent, workspace?.restoredDrafts, workspace?.tabs]);

    const draftDefaults = React.useCallback((): SideChatDraftDefaults => {
        const flavor = resolvePortableForkAgent(parentSession.metadata?.flavor) ?? 'claude';
        const parentMagpie = flavor === 'codex' && parentSession.metadata?.codexMagpieConnection === true
            ? (parentSession.modelMode ?? parentSession.metadata?.currentModelCode ?? null)
            : null;
        return {
            agent: flavor,
            modelMode: parentSession.modelMode ?? parentSession.metadata?.currentModelCode ?? null,
            effortLevel: parentSession.effortLevel ?? parentSession.metadata?.currentThoughtLevelCode ?? null,
            fastMode: parentSession.fastMode ?? false,
            ...(flavor === 'codex'
                ? (parentMagpie
                    ? { magpieModel: parentMagpie, expectedCodexAccountProfileId: null }
                    : { expectedCodexAccountProfileId: parentSession.metadata?.codexAccountProfileId ?? null })
                : {}),
            title: t('sideChat.tabTitle'),
        };
    }, [parentSession]);

    const handleCloseTab = React.useCallback(async (tabId: string, restoreFocus = false) => {
        if (tabId === MAIN_SESSION_TAB_ID) return;
        const currentWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
        const target = currentWs?.tabs.find(tab => tab.id === tabId);
        if (!target) return;

        if (target.kind === 'sidechat-draft') {
            if (target.materializing) return;
            const unsentSnapshot = annotationDraftStore.getSnapshot(target.draftKey);
            if (unsentSnapshot.length > 0) {
                try {
                    const returned = await returnDraftAnnotationsToCurrentParent(
                        target.draftKey,
                        unsentSnapshot.map(item => item.id),
                        { tabIdForMaterializingGuard: tabId },
                    );
                    if (!returned) {
                        const latestWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
                        const latestTarget = latestWs?.tabs.find(
                            (tab): tab is SideChatDraftTab => tab.id === tabId && tab.kind === 'sidechat-draft',
                        );
                        if (latestTarget && !latestTarget.materializing) {
                            updateDraft(parentRootSessionId, latestTarget.id, { error: t('sideChat.transferFailed') });
                        }
                        return;
                    }
                } catch {
                    updateDraft(parentRootSessionId, target.id, { error: t('sideChat.transferFailed') });
                    return;
                }
            }
            await runDraftExclusive(target.draftKey, async () => {
                const latestWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
                const latestTarget = latestWs?.tabs.find(
                    (tab): tab is SideChatDraftTab => tab.id === tabId && tab.kind === 'sidechat-draft',
                );
                if (!latestTarget || latestTarget.materializing) return;
                if (annotationDraftStore.getSnapshot(latestTarget.draftKey).length > 0) return;
                clearTransferredForTarget(parentRootSessionId, latestTarget.draftKey);
                clearSessionAttachmentDraft(latestTarget.draftKey);
                userClosedTabWhileVisibleRef.current = true;
                pendingFocusRestoreRef.current = restoreFocus;
                closeTab(parentRootSessionId, tabId, t('sideChat.openPanel'));
            });
            return;
        }

        userClosedTabWhileVisibleRef.current = true;
        pendingFocusRestoreRef.current = restoreFocus;
        closeTab(parentRootSessionId, tabId, t('sideChat.openPanel'));
    }, [closeTab, parentRootSessionId, returnDraftAnnotationsToCurrentParent, updateDraft]);

    const prevStageVisibleRef = React.useRef(stageVisible);
    React.useEffect(() => {
        const wasVisible = prevStageVisibleRef.current;
        prevStageVisibleRef.current = stageVisible;
        if (!stageVisible) {
            userClosedTabWhileVisibleRef.current = false;
            return;
        }
        if (!fuseMainHeader || !workspace?.restoredDrafts) return;
        const mainPaneId = findPaneByTabId(workspace.layout, MAIN_SESSION_TAB_ID)?.id;
        // Reopening via Option+S while Main was previously maximized unmaximizes Main so the side pane appears.
        if (!wasVisible && mainPaneId && workspace.maximizedPaneId === mainPaneId) {
            ensureDefaultSidePane(parentRootSessionId, draftDefaults());
            return;
        }
        if (userClosedTabWhileVisibleRef.current) return;
        if (workspace.pendingPersistedLayout !== null) return;
        if (workspace.tabs.length > 0 && workspace.tabs.every(tab => tab.kind === 'launcher')) {
            ensureDefaultSidePane(parentRootSessionId, draftDefaults());
        }
    }, [
        draftDefaults,
        ensureDefaultSidePane,
        fuseMainHeader,
        parentRootSessionId,
        stageVisible,
        workspace?.layout,
        workspace?.maximizedPaneId,
        workspace?.pendingPersistedLayout,
        workspace?.restoredDrafts,
        workspace?.tabs,
    ]);

    const tabs: SideChatTab[] = workspace?.tabs ?? [];
    const tabById = React.useMemo(() => new Map(tabs.map(tab => [tab.id, tab])), [tabs]);
    const linkedById = React.useMemo(() => new Map(linkedSessions.map(item => [item.id, item])), [linkedSessions]);
    const layoutRoot = workspace?.layout ?? createInitialSplitTree(MAIN_SESSION_TAB_ID);
    const focusedPaneId = workspace?.focusedPaneId ?? MAIN_SESSION_PANE_ID;
    const maximizedPaneId = workspace?.maximizedPaneId ?? null;

    const revealPaneTab = React.useCallback((paneId: string, tabId: string) => {
        const el = tabRefs.current.get(tabId);
        if (!el) return;
        const strip = tabStripRefs.current.get(paneId);
        if (strip && strip.clientWidth > 0 && el.offsetWidth > 0) {
            const left = el.offsetLeft;
            const right = left + el.offsetWidth;
            if (left < strip.scrollLeft) {
                strip.scrollLeft = left;
            } else if (right > strip.scrollLeft + strip.clientWidth) {
                strip.scrollLeft = right - strip.clientWidth;
            }
            return;
        }
        el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }, []);

    // Restore keyboard focus cleanly to the surviving tab (or fallback launcher) after keyboard close (V3R1-P2-12).
    React.useEffect(() => {
        if (!pendingFocusRestoreRef.current || !stageVisible) return;
        pendingFocusRestoreRef.current = false;
        const survivingPane = findPaneById(layoutRoot, focusedPaneId) ?? listLeaves(layoutRoot)[0];
        const targetTabId = survivingPane?.activeTabId;
        if (!survivingPane || !targetTabId) return;
        const targetTab = tabById.get(targetTabId);
        let focusTarget: HTMLElement | null | undefined = survivingPane.tabIds.length === 1 && targetTab?.kind === 'launcher'
            ? (launcherPrimaryRefs.current.get(survivingPane.id) ?? tabRefs.current.get(targetTabId))
            : tabRefs.current.get(targetTabId);
        if (!focusTarget && fuseMainHeader && targetTabId === MAIN_SESSION_TAB_ID && survivingPane.tabIds.length === 1 && typeof document !== 'undefined') {
            focusTarget = (
                document.querySelector<HTMLElement>(`[data-testid="split-pane-add-${survivingPane.id}"]`)
                ?? document.querySelector<HTMLElement>(`[data-testid="split-pane-more-${survivingPane.id}"]`)
            );
        }
        focusTarget?.focus({ preventScroll: true });
        revealPaneTab(survivingPane.id, targetTabId);
    }, [focusedPaneId, fuseMainHeader, layoutRoot, revealPaneTab, stageVisible, tabById, workspace?.activeTabId]);

    const paneCount = listLeaves(layoutRoot).length;
    const effectiveMaxLeaves = isStripMode ? SPLIT_STRIP_MAX_LEAVES : SPLIT_MAX_LEAVES;
    const atMaxLeaves = Math.max(
        paneCount,
        workspace?.pendingPersistedLayout ? listLeaves(workspace.pendingPersistedLayout).length : 0,
    ) >= effectiveMaxLeaves;

    const gridComputed = React.useMemo(
        () => computeSplitLayout(layoutRoot, stageWidth, stageHeight, {
            gap: SPLIT_DEFAULT_GAP,
            maximizedPaneId,
        }),
        [layoutRoot, maximizedPaneId, stageHeight, stageWidth],
    );

    const stripLayout = React.useMemo(
        () => computeStripLayout(layoutRoot, stageWidth, stageHeight, {
            gap: SPLIT_DEFAULT_GAP,
            columnWidth: stripPrefs.columnWidth,
            sizing: stripPrefs.sizing,
            pinMain: stripPrefs.pinMain,
            widenedPaneIds,
            paneWidthOverrides: stripPaneWidths,
            maximizedPaneId,
            showAppendSlot: !atMaxLeaves,
            showMinimap: true,
        }),
        [atMaxLeaves, layoutRoot, maximizedPaneId, stageHeight, stageWidth, stripPaneWidths, stripPrefs.columnWidth, stripPrefs.pinMain, stripPrefs.sizing, widenedPaneIds],
    );

    const stripRectByPaneId = React.useMemo(() => {
        const map = new Map<string, SplitStripPaneRect>();
        for (const rect of stripLayout.orderedPanes) {
            map.set(rect.pane.id, rect);
        }
        return map;
    }, [stripLayout.orderedPanes]);

    // Unified leaf list (sorted by pane.id for stable React keys in grid mode, visual order available via stripLayout.orderedPanes).
    const activeLeaves: SplitLeafRect[] = React.useMemo(() => {
        if (!isStripMode) return gridComputed.leaves;
        return [...stripLayout.orderedPanes]
            .sort((a, b) => a.pane.id.localeCompare(b.pane.id))
            .map(rect => ({
                pane: rect.pane,
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
            }));
    }, [gridComputed.leaves, isStripMode, stripLayout.orderedPanes]);

    // Resolve live status for each pane so the strip minimap surfaces running / waiting / done / idle accurately.
    const statusByPaneId = React.useMemo(() => {
        const map = new Map<string, StripPaneStatus>();
        const resolveSessionStatus = (session: Session): StripPaneStatus => {
            const state = resolveSessionState(session).state;
            if (state === 'permission_required' || state === 'delegation_input' || state === 'failed') return 'attention';
            if (isSessionInProgress(state)) return 'running';
            if (state === 'completed') return 'done';
            return 'idle';
        };
        const resolveTabStatus = (tabId: string): StripPaneStatus => {
            if (tabId === MAIN_SESSION_TAB_ID) {
                return resolveSessionStatus(parentSession);
            }
            const tab = tabById.get(tabId);
            if (!tab) return 'idle';
            if (tab.kind === 'sidechat-session') {
                const live = linkedById.get(tab.sessionId);
                return live ? resolveSessionStatus(live) : 'idle';
            }
            if (tab.kind === 'sidechat-draft') {
                return tab.materializing ? 'running' : 'idle';
            }
            if (tab.kind === 'delegated-task' || tab.kind === 'subagent') {
                const meta = resolveSubagentTabMeta?.(tab);
                if (meta?.status === 'attention' || meta?.status === 'failed') return 'attention';
                if (meta?.status === 'running') return 'running';
                if (meta?.status === 'completed') return 'done';
                return 'idle';
            }
            return 'idle';
        };
        for (const pane of listLeaves(layoutRoot)) {
            let best: StripPaneStatus = pane.activeTabId ? resolveTabStatus(pane.activeTabId) : 'idle';
            if (best !== 'attention') {
                for (const id of pane.tabIds) {
                    const st = resolveTabStatus(id);
                    if (st === 'attention') {
                        best = 'attention';
                        break;
                    }
                    if (st === 'running' && best !== 'running') {
                        best = 'running';
                    }
                }
            }
            map.set(pane.id, best);
        }
        return map;
    }, [layoutRoot, linkedById, parentSession, resolveSubagentTabMeta, tabById]);

    const stripVisibility = React.useMemo(() => {
        const vis = computeStripVisibility({
            layout: stripLayout,
            scrollLeft: stripScrollLeftState,
            statusByPaneId,
        });
        lastVisFingerprintRef.current = buildVisibilityFingerprint(vis);
        return vis;
    }, [statusByPaneId, stripLayout, stripScrollLeftState]);

    const stripBarItems: StripBarItem[] = React.useMemo(() => {
        if (!isStripMode) return [];
        const mainTitle = getSessionName(parentSession) || t('sideChat.mainSessionTab');
        return stripLayout.orderedPanes.map(rect => {
            const activeId = rect.pane.activeTabId ?? rect.pane.tabIds[0];
            let title = mainTitle;
            if (activeId && activeId !== MAIN_SESSION_TAB_ID) {
                const tab = tabById.get(activeId);
                if (tab) {
                    if (tab.kind === 'sidechat-session') {
                        const live = linkedById.get(tab.sessionId);
                        title = live ? getSessionName(live) : resolveSideChatTabTitle(tab);
                    } else if (tab.kind === 'delegated-task' || tab.kind === 'subagent') {
                        title = resolveSubagentTabMeta?.(tab)?.title || resolveSideChatTabTitle(tab);
                    } else {
                        title = resolveSideChatTabTitle(tab);
                    }
                }
            }
            return {
                paneId: rect.pane.id,
                orderIndex: rect.orderIndex,
                isMain: rect.isMain,
                title,
                status: statusByPaneId.get(rect.pane.id) ?? 'idle',
                isWidened: rect.isWidened,
            };
        });
    }, [isStripMode, linkedById, parentSession, resolveSubagentTabMeta, statusByPaneId, stripLayout.orderedPanes, tabById]);

    const mainShowsMainChat = Boolean(
        stripLayout.mainRect && stripLayout.mainRect.pane.activeTabId === MAIN_SESSION_TAB_ID,
    );

    // Imperative 60fps synchronization of unpinned Main Chat scroll offset (zero React re-renders during scroll).
    const syncMainScrollOffset = React.useCallback((rawScrollLeft: number) => {
        const shouldShiftMain = stageVisible && isStripMode && !stripLayout.pinMainActive && !maximizedPaneId && mainShowsMainChat;
        const offset = shouldShiftMain ? Math.max(0, Math.round(rawScrollLeft)) : 0;
        if (mainChromeRef.current) {
            mainChromeRef.current.style.transform = offset === 0 ? '' : `translate3d(${-offset}px, 0, 0)`;
        }
        onMainPaneScrollOffsetChange?.(offset);
    }, [isStripMode, mainShowsMainChat, maximizedPaneId, onMainPaneScrollOffsetChange, stageVisible, stripLayout.pinMainActive]);

    const clearPinSnapGuard = React.useCallback(() => {
        if (pinSnapGuardRaf1Ref.current !== null) {
            cancelAnimationFrame(pinSnapGuardRaf1Ref.current);
            pinSnapGuardRaf1Ref.current = null;
        }
        if (pinSnapGuardRaf2Ref.current !== null) {
            cancelAnimationFrame(pinSnapGuardRaf2Ref.current);
            pinSnapGuardRaf2Ref.current = null;
        }
    }, []);

    // Preserve horizontal scroll across maximize/restore, collapse/reopen, and pinMain toggles.
    // On real Chromium, shifting side panes by ±(mainWidth + gap) while scroll-snap-type is active
    // triggers CSS Scroll Snap Level 1 re-snapping onto the shifted previously-snapped child
    // (teleporting scrollLeft by ±430px). Suspending scroll-snap across the transition frame and
    // locking scrollLeft to stripScrollLeftRef keeps Main and every side column pixel-stationary.
    React.useLayoutEffect(() => {
        const scroller = stripScrollRef.current;
        const activeNow = Boolean(stageVisible && isStripMode && !maximizedPaneId);
        const wasActive = wasStripScrollActiveRef.current;
        wasStripScrollActiveRef.current = activeNow;

        if (!activeNow) {
            clearPinSnapGuard();
            prevTrackOriginRef.current = null;
            if (wasActive && scroller) {
                savedScrollLeftRef.current = Math.round(scroller.scrollLeft);
            }
            if (scroller && scroller.scrollLeft !== 0) {
                scroller.scrollLeft = 0;
            }
            stripScrollLeftRef.current = 0;
            setStripScrollLeftState(0);
            syncMainScrollOffset(0);
            return;
        }

        const prevOrigin = prevTrackOriginRef.current;
        const trackOriginChanged = Boolean(
            wasActive
            && prevOrigin
            && (prevOrigin.pinActive !== stripLayout.pinMainActive || prevOrigin.sideScrollLeft !== stripLayout.sideScrollLeft),
        );
        prevTrackOriginRef.current = {
            pinActive: stripLayout.pinMainActive,
            sideScrollLeft: stripLayout.sideScrollLeft,
        };

        const maxScroll = Math.max(0, stripLayout.sideContentWidth - stripLayout.sideScrollWidth);
        let nextLeft: number;

        if (trackOriginChanged && scroller) {
            // Suspend snap BEFORE touching scrollLeft so Chromium cannot re-snap onto the shifted column.
            clearPinSnapGuard();
            scroller.style.scrollSnapType = 'none';
            nextLeft = Math.max(0, Math.min(maxScroll, stripScrollLeftRef.current));
            scroller.scrollLeft = nextLeft;
        } else {
            nextLeft = scroller ? scroller.scrollLeft : stripScrollLeftRef.current;
            if (!wasActive && savedScrollLeftRef.current > 0) {
                // Restore saved horizontal scroll position on unmaximize / reopen.
                nextLeft = Math.max(0, Math.min(maxScroll, savedScrollLeftRef.current));
                if (scroller) scroller.scrollLeft = nextLeft;
            } else if (nextLeft > maxScroll) {
                nextLeft = maxScroll;
                if (scroller) scroller.scrollLeft = nextLeft;
            }
        }

        const rounded = Math.round(nextLeft);
        stripScrollLeftRef.current = rounded;
        savedScrollLeftRef.current = rounded;
        syncMainScrollOffset(rounded);
        setStripScrollLeftState(prev => (prev === rounded ? prev : rounded));

        if (trackOriginChanged && scroller) {
            // Keep scroll-snap suspended across the layout + paint frames so Chromium CSS Scroll Snap
            // Level 1 cannot re-snap onto the shifted side column, then restore user snap preference.
            pinSnapGuardRaf1Ref.current = requestAnimationFrame(() => {
                pinSnapGuardRaf1Ref.current = null;
                pinSnapGuardRaf2Ref.current = requestAnimationFrame(() => {
                    pinSnapGuardRaf2Ref.current = null;
                    if (stripScrollRef.current && snapSuspendTimerRef.current === null && !columnResizeActiveRef.current) {
                        stripScrollRef.current.style.scrollSnapType = getSplitStripPreferences().snap ? 'x proximity' : 'none';
                    }
                });
            });
        }
    }, [clearPinSnapGuard, isStripMode, maximizedPaneId, stageVisible, stripLayout.pinMainActive, stripLayout.sideContentWidth, stripLayout.sideScrollLeft, stripLayout.sideScrollWidth, syncMainScrollOffset]);

    React.useEffect(() => () => {
        clearPinSnapGuard();
        if (scrollRafRef.current !== null) {
            cancelAnimationFrame(scrollRafRef.current);
            scrollRafRef.current = null;
        }
        if (snapSuspendTimerRef.current !== null) {
            clearTimeout(snapSuspendTimerRef.current);
            snapSuspendTimerRef.current = null;
        }
        onMainPaneScrollOffsetChange?.(0);
    }, [clearPinSnapGuard, onMainPaneScrollOffsetChange]);

    // Latest layout/status refs so RAF scroll handler avoids 60fps React re-renders unless visibility actually changes.
    const stripLayoutRef = React.useRef(stripLayout);
    stripLayoutRef.current = stripLayout;
    const statusByPaneIdRef = React.useRef(statusByPaneId);
    statusByPaneIdRef.current = statusByPaneId;
    const hasOpenPanePopoverRef = React.useRef(false);
    hasOpenPanePopoverRef.current = Boolean(openAddMenuPaneId || openOverflowPaneId);

    const handleStripScroll = React.useCallback(() => {
        const scroller = stripScrollRef.current;
        if (!scroller || !isStripMode || maximizedPaneId) return;
        const nextLeft = scroller.scrollLeft;
        stripScrollLeftRef.current = nextLeft;
        savedScrollLeftRef.current = Math.round(nextLeft);
        syncMainScrollOffset(nextLeft);
        // Dismiss detached pane popovers immediately on horizontal scroll (overlay-interaction-standard.md).
        if (hasOpenPanePopoverRef.current) {
            setOpenAddMenuPaneId(null);
            setOpenOverflowPaneId(null);
        }
        if (scrollRafRef.current !== null) return;
        scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = null;
            const liveLeft = Math.round(stripScrollRef.current?.scrollLeft ?? 0);
            stripScrollLeftRef.current = liveLeft;
            const nextVis = computeStripVisibility({
                layout: stripLayoutRef.current,
                scrollLeft: liveLeft,
                statusByPaneId: statusByPaneIdRef.current,
            });
            const nextFp = buildVisibilityFingerprint(nextVis);
            if (nextFp !== lastVisFingerprintRef.current) {
                lastVisFingerprintRef.current = nextFp;
                setStripScrollLeftState(liveLeft);
            }
        });
    }, [isStripMode, maximizedPaneId, syncMainScrollOffset]);

    const temporarilySuspendSnapForWheel = React.useCallback((scroller: HTMLDivElement) => {
        if (!stripPrefs.snap) return;
        scroller.style.scrollSnapType = 'none';
        if (snapSuspendTimerRef.current !== null) {
            clearTimeout(snapSuspendTimerRef.current);
        }
        snapSuspendTimerRef.current = setTimeout(() => {
            snapSuspendTimerRef.current = null;
            if (stripScrollRef.current && !columnResizeActiveRef.current) {
                stripScrollRef.current.style.scrollSnapType = getSplitStripPreferences().snap ? 'x proximity' : 'none';
            }
        }, 180);
    }, [stripPrefs.snap]);

    const scrollStripTo = React.useCallback((targetLeft: number, smooth = true) => {
        const scroller = stripScrollRef.current;
        if (!scroller) return;
        clearPinSnapGuard();
        const layout = stripLayoutRef.current;
        const maxScroll = Math.max(0, layout.sideContentWidth - layout.sideScrollWidth);
        const clamped = Math.max(0, Math.min(maxScroll, Math.round(targetLeft)));
        const prefersReduced = typeof window !== 'undefined'
            && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (typeof scroller.scrollTo === 'function') {
            scroller.scrollTo({ left: clamped, behavior: smooth && !prefersReduced ? 'smooth' : 'auto' });
        } else {
            scroller.scrollLeft = clamped;
        }
        if (!smooth || prefersReduced || typeof scroller.scrollTo !== 'function') {
            stripScrollLeftRef.current = clamped;
            savedScrollLeftRef.current = clamped;
            syncMainScrollOffset(clamped);
            setStripScrollLeftState(clamped);
        }
    }, [clearPinSnapGuard, syncMainScrollOffset]);

    const scrollToStripPane = React.useCallback((paneId: string, align: 'start' | 'nearest' = 'start') => {
        focusPane(parentRootSessionId, paneId);
        if (!isStripMode || maximizedPaneId) return;
        const currentLeft = stripScrollRef.current?.scrollLeft ?? stripScrollLeftRef.current;
        const target = computeScrollTargetForPane(stripLayoutRef.current, paneId, currentLeft, align);
        if (target !== null) {
            scrollStripTo(target, true);
        }
    }, [focusPane, isStripMode, maximizedPaneId, parentRootSessionId, scrollStripTo]);

    const handleSelectStripBarPane = React.useCallback((paneId: string) => {
        scrollToStripPane(paneId, 'start');
    }, [scrollToStripPane]);

    const handleUpdateStripPreferences = React.useCallback((patch: Partial<SplitStripPreferences>) => {
        // Suspend scroll-snap BEFORE React mutates column offsets on pinMain toggle so Chromium
        // never triggers CSS Scroll Snap re-snapping during commit.
        if (patch.pinMain !== undefined && stripScrollRef.current) {
            stripScrollRef.current.style.scrollSnapType = 'none';
        }
        setSplitStripPreferences(patch);
        if (patch.mode === 'grid') {
            pendingFocusRestoreRef.current = true;
        }
    }, []);

    // Auto-scroll smoothly to any newly added column (tracked via full layoutRoot, never polluted by maximize)
    // or any explicitly widened/reordered column.
    React.useEffect(() => {
        if (prevParentRootIdRef.current !== parentRootSessionId) {
            prevParentRootIdRef.current = parentRootSessionId;
            prevLeafIdsRef.current = new Set(listLeaves(layoutRoot).map(leaf => leaf.id));
            pendingScrollPaneRef.current = null;
            savedScrollLeftRef.current = 0;
            return;
        }
        const fullIds = new Set(listLeaves(layoutRoot).map(leaf => leaf.id));
        const prev = prevLeafIdsRef.current;
        prevLeafIdsRef.current = fullIds;

        if (!stageVisible || !isStripMode || maximizedPaneId) return;

        if (pendingScrollPaneRef.current && fullIds.has(pendingScrollPaneRef.current)) {
            const targetId = pendingScrollPaneRef.current;
            pendingScrollPaneRef.current = null;
            const target = computeScrollTargetForPane(stripLayout, targetId, stripScrollRef.current?.scrollLeft ?? stripScrollLeftRef.current, 'nearest');
            if (target !== null) {
                scrollStripTo(target, true);
            }
            return;
        }

        if (!prev) return;
        for (const rect of stripLayout.orderedPanes) {
            if (!prev.has(rect.pane.id)) {
                const target = computeScrollTargetForPane(stripLayout, rect.pane.id, stripScrollRef.current?.scrollLeft ?? stripScrollLeftRef.current, 'nearest');
                if (target !== null) {
                    scrollStripTo(target, true);
                }
                break;
            }
        }
    }, [isStripMode, layoutRoot, maximizedPaneId, parentRootSessionId, scrollStripTo, stageVisible, stripLayout]);

    // Prune widenedPaneIds when panes close.
    React.useEffect(() => {
        if (widenedPaneIds.size === 0) return;
        const validIds = new Set(listLeaves(layoutRoot).map(leaf => leaf.id));
        let changed = false;
        const next = new Set<string>();
        for (const id of widenedPaneIds) {
            if (validIds.has(id)) next.add(id);
            else changed = true;
        }
        if (changed) {
            setWidenedPaneState({ rootId: parentRootSessionId, ids: next });
        }
    }, [layoutRoot, parentRootSessionId, widenedPaneIds]);

    // Prune persisted custom column widths only after draft & pending-layout hydration completes.
    React.useEffect(() => {
        if (!workspace?.restoredDrafts || workspace.pendingPersistedLayout !== null) return;
        const validIds = new Set(listLeaves(layoutRoot).map(leaf => leaf.id));
        const hasStale = Object.keys(stripPaneWidths).some(id => !validIds.has(id));
        if (!hasStale) return;
        pruneStripPaneWidths(parentRootSessionId, validIds);
    }, [layoutRoot, parentRootSessionId, stripPaneWidths, workspace?.pendingPersistedLayout, workspace?.restoredDrafts]);

    const handleResizeStripPane = React.useCallback((paneId: string, nextWidth: number, persist: boolean) => {
        if (maximizedPaneId) setMaximizedPane(parentRootSessionId, null);
        setWidenedPaneState(prev => {
            const currIds = prev.rootId === parentRootSessionId ? prev.ids : EMPTY_WIDENED_PANE_IDS;
            if (!currIds.has(paneId)) return prev;
            const next = new Set(currIds);
            next.delete(paneId);
            return { rootId: parentRootSessionId, ids: next };
        });
        setStripPaneWidth(parentRootSessionId, paneId, nextWidth, persist);
    }, [maximizedPaneId, parentRootSessionId, setMaximizedPane]);

    const handleResetStripPaneWidth = React.useCallback((paneId: string) => {
        setWidenedPaneState(prev => {
            const currIds = prev.rootId === parentRootSessionId ? prev.ids : EMPTY_WIDENED_PANE_IDS;
            if (!currIds.has(paneId)) return prev;
            const next = new Set(currIds);
            next.delete(paneId);
            return { rootId: parentRootSessionId, ids: next };
        });
        setStripPaneWidth(parentRootSessionId, paneId, null, true);
    }, [parentRootSessionId]);

    const handleStripColumnResizeDragState = React.useCallback((dragging: boolean) => {
        columnResizeActiveRef.current = dragging;
        const scroller = stripScrollRef.current;
        if (!scroller) return;
        if (dragging) {
            clearPinSnapGuard();
            scroller.style.scrollSnapType = 'none';
        } else if (
            snapSuspendTimerRef.current === null
            && pinSnapGuardRaf1Ref.current === null
            && pinSnapGuardRaf2Ref.current === null
        ) {
            scroller.style.scrollSnapType = getSplitStripPreferences().snap ? 'x proximity' : 'none';
        }
    }, [clearPinSnapGuard]);

    const toggleWidenPane = React.useCallback((paneId: string) => {
        if (maximizedPaneId) setMaximizedPane(parentRootSessionId, null);
        const currentLayout = stripLayoutRef.current;
        const currentRect = currentLayout.orderedPanes.find(rect => rect.pane.id === paneId);
        const shouldRestoreUniform = Boolean(
            currentRect?.isWidened
            || (currentRect?.hasCustomWidth && currentRect.width >= STRIP_WIDENED_TARGET_WIDTH),
        );
        const evenAdaptiveWidth = currentLayout.orderedPanes.length > 1 && stageWidth > 0
            ? Math.floor((stageWidth - SPLIT_DEFAULT_GAP * (currentLayout.orderedPanes.length - 1)) / currentLayout.orderedPanes.length)
            : 0;
        const clearingCustomAlreadyWide = Boolean(
            currentRect?.hasCustomWidth
            && stripPrefs.sizing === 'adaptive'
            && evenAdaptiveWidth >= STRIP_WIDENED_TARGET_WIDTH,
        );
        setStripPaneWidth(parentRootSessionId, paneId, null, true);
        setWidenedPaneState(prev => {
            const currIds = prev.rootId === parentRootSessionId ? prev.ids : EMPTY_WIDENED_PANE_IDS;
            const next = new Set(currIds);
            if (shouldRestoreUniform || clearingCustomAlreadyWide || next.has(paneId)) {
                next.delete(paneId);
            } else {
                next.add(paneId);
                pendingScrollPaneRef.current = paneId;
            }
            return { rootId: parentRootSessionId, ids: next };
        });
        focusPane(parentRootSessionId, paneId);
    }, [focusPane, maximizedPaneId, parentRootSessionId, setMaximizedPane, stageWidth, stripPrefs.sizing]);

    const handleAppendStripColumn = React.useCallback(() => {
        if (atMaxLeaves) return;
        const lastPane = stripLayoutRef.current.orderedPanes.at(-1)?.pane ?? listLeaves(layoutRoot).at(-1);
        if (!lastPane) return;
        splitPaneWithNewDraft(parentRootSessionId, lastPane.id, 'horizontal', draftDefaults(), 'after', effectiveMaxLeaves);
    }, [atMaxLeaves, draftDefaults, effectiveMaxLeaves, layoutRoot, parentRootSessionId, splitPaneWithNewDraft]);

    // Shift+Wheel on scroll host -> smooth horizontal glide with temporary snap suspension.
    React.useEffect(() => {
        const scroller = stripScrollRef.current;
        if (!scroller || !stageVisible || !isStripMode || maximizedPaneId || !stripLayout.isOverflowing) return;
        const onWheel = (event: WheelEvent) => {
            if (!event.shiftKey) return;
            if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
            if (canInnerHorizontalScroll(event.target, scroller, event.deltaY)) return;
            event.preventDefault();
            temporarilySuspendSnapForWheel(scroller);
            scroller.scrollLeft += event.deltaY;
            handleStripScroll();
        };
        scroller.addEventListener('wheel', onWheel, { passive: false });
        return () => scroller.removeEventListener('wheel', onWheel);
    }, [handleStripScroll, isStripMode, maximizedPaneId, stageVisible, stripLayout.isOverflowing, temporarilySuspendSnapForWheel]);

    React.useEffect(() => {
        if (!onRegisterMainWheelForwarder) return;
        if (!stageVisible || !isStripMode || stripLayout.pinMainActive || !stripLayout.isOverflowing || maximizedPaneId || !mainShowsMainChat) {
            onRegisterMainWheelForwarder(null);
            return;
        }
        const forwarder = (event: WheelEvent) => {
            const scroller = stripScrollRef.current;
            if (!scroller) return;
            const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
                ? event.deltaX
                : event.shiftKey
                    ? event.deltaY
                    : 0;
            if (delta === 0) return;
            const mainBoundary = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
            if (canInnerHorizontalScroll(event.target, mainBoundary, delta)) return;
            event.preventDefault();
            temporarilySuspendSnapForWheel(scroller);
            scroller.scrollLeft += delta;
            handleStripScroll();
        };
        onRegisterMainWheelForwarder(forwarder);
        return () => onRegisterMainWheelForwarder(null);
    }, [handleStripScroll, isStripMode, mainShowsMainChat, maximizedPaneId, onRegisterMainWheelForwarder, stageVisible, stripLayout.isOverflowing, stripLayout.pinMainActive, temporarilySuspendSnapForWheel]);

    // Keyboard navigation in horizontal strip mode: Alt+Left/Right, Alt+1..9, Alt+P, Alt+N.
    // Never hijacks macOS Option+Arrow word editing inside inputs/textareas or modal dialogs,
    // and matches `event.code` so Option+key works reliably on macOS layouts.
    React.useEffect(() => {
        if (!effectiveActive || !isStripMode || maximizedPaneId || typeof window === 'undefined') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
            if (isEditableKeyboardTarget(event.target) || isEditableKeyboardTarget(document.activeElement)) return;
            if (hasOpenModalDialog()) return;
            const ordered = stripLayoutRef.current.orderedPanes;
            if (event.code === 'ArrowRight' || event.key === 'ArrowRight' || event.code === 'ArrowLeft' || event.key === 'ArrowLeft') {
                const isRight = event.code === 'ArrowRight' || event.key === 'ArrowRight';
                const idx = ordered.findIndex(rect => rect.pane.id === focusedPaneId);
                const nextIdx = isRight
                    ? Math.min(ordered.length - 1, Math.max(0, idx) + 1)
                    : Math.max(0, (idx < 0 ? 0 : idx) - 1);
                const target = ordered[nextIdx];
                if (target) {
                    event.preventDefault();
                    scrollToStripPane(target.pane.id, 'start');
                }
                return;
            }
            if (event.code === 'KeyP' || event.key.toLowerCase() === 'p') {
                event.preventDefault();
                if (stripScrollRef.current) {
                    stripScrollRef.current.style.scrollSnapType = 'none';
                }
                setSplitStripPreferences(prev => ({ ...prev, pinMain: !prev.pinMain }));
                return;
            }
            if (event.code === 'KeyN' || event.key.toLowerCase() === 'n') {
                if (!atMaxLeaves) {
                    event.preventDefault();
                    handleAppendStripColumn();
                }
                return;
            }
            const digitMatch = /^Digit([1-9])$/.exec(event.code) ?? /^([1-9])$/.exec(event.key);
            if (digitMatch) {
                const target = ordered[Number(digitMatch[1]) - 1];
                if (target) {
                    event.preventDefault();
                    scrollToStripPane(target.pane.id, 'start');
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [atMaxLeaves, effectiveActive, focusedPaneId, handleAppendStripColumn, isStripMode, maximizedPaneId, scrollToStripPane]);

    const closePane = (pane: SplitLeafNode) => {
        setOpenAddMenuPaneId(null);
        setOpenOverflowPaneId(null);
        setHoveredAction(null);
        if (paneCount <= 2) {
            // Keep the last side pane intact for reopening, including unsent drafts.
            if (maximizedPaneId) setMaximizedPane(parentRootSessionId, null);
            onCollapseSplit();
            return;
        }
        const currentWs = useSideChatWorkspaceStore.getState().workspaces[parentRootSessionId];
        const retainTabIds = new Set<string>();
        if (currentWs) {
            const wsTabById = new Map(currentWs.tabs.map(tab => [tab.id, tab]));
            const livePane = findPaneById(currentWs.layout, pane.id);
            for (const tabId of livePane?.tabIds ?? pane.tabIds) {
                const tab = wsTabById.get(tabId);
                if (tab?.kind !== 'sidechat-draft') continue;
                const firstTurnSubmissionId = `sidechat-first-turn:${tab.launchRequestId}`;
                if (
                    dictatingTabIds.has(tabId)
                    || annotationDraftStore.getSnapshot(tab.draftKey).length > 0
                    || getSessionAttachmentDraft(tab.draftKey).length > 0
                    || isDraftOperationInFlight(tab.draftKey)
                    || hasSideChatFirstTurnReceipt(firstTurnSubmissionId)
                ) {
                    retainTabIds.add(tabId);
                }
            }
        }
        pendingFocusRestoreRef.current = true;
        const { discardedDraftKeys } = closeSidePane(
            parentRootSessionId,
            pane.id,
            retainTabIds.size > 0 ? { retainTabIds } : undefined,
        );
        for (const draftKey of discardedDraftKeys) {
            clearTransferredForTarget(parentRootSessionId, draftKey);
            clearSessionAttachmentDraft(draftKey);
        }
    };

    // Identify the top-rightmost visible pane for hosting the global "Collapse split" action.
    const topRightPaneId = React.useMemo(() => {
        if (activeLeaves.length === 0) return null;
        return activeLeaves.reduce((best, leaf) => {
            const bestRight = best.x + best.width;
            const leafRight = leaf.x + leaf.width;
            if (leaf.y < best.y || (leaf.y === best.y && leafRight > bestRight)) return leaf;
            return best;
        }).pane.id;
    }, [activeLeaves]);

    // The X already collapses the whole workspace when only one side pane remains.
    const showCollapseAll = (pane: SplitLeafNode) => pane.id === topRightPaneId
        && (paneCount > 2 || (paneCount > 1 && pane.tabIds.includes(MAIN_SESSION_TAB_ID)));

    // Sync Main Chat's exact body rectangle so SessionView positions `desktop-workspace-main`
    // cleanly without ever unmounting or losing state. When `fuseMainHeader` is enabled and Main
    // pane holds only MAIN_SESSION_TAB_ID, omit the extra Orca tab bar so Main Chat's native header
    // sits seamlessly at y = mainLeafRect.y with zero double header (Scheme A).
    const mainLeafRect = React.useMemo(
        () => activeLeaves.find(leaf => leaf.pane.tabIds.includes(MAIN_SESSION_TAB_ID)) ?? null,
        [activeLeaves],
    );
    const isMainLeafFused = Boolean(
        fuseMainHeader
        && mainLeafRect
        && mainLeafRect.pane.tabIds.length === 1
        && mainLeafRect.pane.activeTabId === MAIN_SESSION_TAB_ID,
    );
    const lastReportedMainRectRef = React.useRef<MainPaneBodyRect | null>(null);
    React.useLayoutEffect(() => {
        if (!stageVisible) {
            lastReportedMainRectRef.current = null;
            return;
        }
        const mainHeaderOffset = isMainLeafFused ? 0 : PANE_HEADER_HEIGHT;
        const mainIsCollapseHost = Boolean(
            mainLeafRect
            && mainLeafRect.pane.id === topRightPaneId
            && (activeLeaves.length > 1 || maximizedPaneId === mainLeafRect.pane.id),
        );
        const next: MainPaneBodyRect = mainLeafRect && mainLeafRect.pane.activeTabId === MAIN_SESSION_TAB_ID
            ? {
                visible: true,
                paneId: mainLeafRect.pane.id,
                x: mainLeafRect.x,
                y: mainLeafRect.y + mainHeaderOffset,
                width: mainLeafRect.width,
                height: Math.max(0, mainLeafRect.height - mainHeaderOffset),
                fusedHeader: isMainLeafFused,
                canSplitMore: !atMaxLeaves,
                isMaximized: maximizedPaneId === mainLeafRect.pane.id,
                isCollapseHost: mainIsCollapseHost,
            }
            : {
                visible: false,
                paneId: mainLeafRect?.pane.id,
                x: 0,
                y: 0,
                width: 0,
                height: 0,
                fusedHeader: false,
                canSplitMore: !atMaxLeaves,
                isMaximized: false,
                isCollapseHost: false,
            };
        const prev = lastReportedMainRectRef.current;
        if (
            prev
            && prev.visible === next.visible
            && prev.paneId === next.paneId
            && prev.x === next.x
            && prev.y === next.y
            && prev.width === next.width
            && prev.height === next.height
            && prev.fusedHeader === next.fusedHeader
            && prev.canSplitMore === next.canSplitMore
            && prev.isMaximized === next.isMaximized
            && prev.isCollapseHost === next.isCollapseHost
        ) {
            return;
        }
        lastReportedMainRectRef.current = next;
        onMainPaneRectChange(next);
    }, [activeLeaves.length, atMaxLeaves, isMainLeafFused, mainLeafRect, maximizedPaneId, onMainPaneRectChange, stageVisible, topRightPaneId]);

    // Build flat active non-main tab entries across ALL open leaves (not just visible leaves),
    // PLUS any inactive sibling tab currently owning an in-flight voice dictation (`dictatingTabIds`)
    // so dragging across panes, maximizing, collapsing, or switching away mid-dictation NEVER
    // unmounts open side sessions or cancels unfinished ASR (V3R1-P2-4, V3R2-P1-3).
    const activeNonMainEntries = React.useMemo(() => {
        const visibleById = new Map<string, SplitLeafRect>();
        for (const leaf of activeLeaves) {
            visibleById.set(leaf.pane.id, leaf);
        }
        const seenTabIds = new Set<string>();
        const entries: Array<{ tab: SideChatTab; pane: SplitLeafNode; visibleLeaf: SplitLeafRect | null }> = [];
        for (const pane of listLeaves(layoutRoot)) {
            const activeId = pane.activeTabId;
            if (activeId && activeId !== MAIN_SESSION_TAB_ID && !seenTabIds.has(activeId)) {
                const tab = tabById.get(activeId);
                if (tab) {
                    seenTabIds.add(activeId);
                    entries.push({ tab, pane, visibleLeaf: visibleById.get(pane.id) ?? null });
                }
            }
            for (const siblingId of pane.tabIds) {
                if (siblingId === activeId || siblingId === MAIN_SESSION_TAB_ID || seenTabIds.has(siblingId)) continue;
                if (!dictatingTabIds.has(siblingId)) continue;
                const siblingTab = tabById.get(siblingId);
                if (siblingTab) {
                    seenTabIds.add(siblingId);
                    entries.push({ tab: siblingTab, pane, visibleLeaf: null });
                }
            }
        }
        entries.sort((a, b) => a.tab.id.localeCompare(b.tab.id));
        return entries;
    }, [activeLeaves, dictatingTabIds, layoutRoot, tabById]);

    const handleDropTab = React.useCallback(
        (payload: SplitTabDragPayload, targetPaneId: string, zone: SplitDropZone) => {
            if (isStripMode && stripPrefs.pinMain) {
                const targetIsMain = mainLeafRect?.pane.id === targetPaneId;
                const movingMain = payload.tabId === MAIN_SESSION_TAB_ID;
                if ((movingMain && zone !== 'center') || (targetIsMain && zone === 'left')) {
                    // Honor the user's explicit drag placement instead of silently snapping Main back to slot 0.
                    if (stripScrollRef.current) {
                        stripScrollRef.current.style.scrollSnapType = 'none';
                    }
                    setSplitStripPreferences({ pinMain: false });
                }
            }
            moveTabToPane(parentRootSessionId, payload.tabId, targetPaneId, zone, undefined, effectiveMaxLeaves);
        },
        [effectiveMaxLeaves, isStripMode, mainLeafRect?.pane.id, moveTabToPane, parentRootSessionId, stripPrefs.pinMain],
    );

    const handleResizeSplit = React.useCallback(
        (splitId: string, ratio: number, persist: boolean) => {
            resizeSplit(parentRootSessionId, splitId, ratio, persist);
        },
        [parentRootSessionId, resizeSplit],
    );

    const handleResetSplit = React.useCallback(
        (splitId: string) => {
            resetSplitRatio(parentRootSessionId, splitId);
        },
        [parentRootSessionId, resetSplitRatio],
    );

    const cardSurface = paneSurfaceColor ?? c.surface;
    const COMPACT_PANE_HEADER_WIDTH = isStripMode ? 360 : 410;

    React.useEffect(() => {
        if (!stageVisible) {
            setOpenOverflowPaneId(null);
            setOpenAddMenuPaneId(null);
            return;
        }
        if (openOverflowPaneId) {
            const leaf = activeLeaves.find(item => item.pane.id === openOverflowPaneId);
            if (!leaf || leaf.width >= COMPACT_PANE_HEADER_WIDTH) {
                setOpenOverflowPaneId(null);
            }
        }
        if (openAddMenuPaneId) {
            const leaf = activeLeaves.find(item => item.pane.id === openAddMenuPaneId);
            if (!leaf || leaf.width < COMPACT_PANE_HEADER_WIDTH) {
                setOpenAddMenuPaneId(null);
            }
        }
    }, [COMPACT_PANE_HEADER_WIDTH, activeLeaves, openAddMenuPaneId, openOverflowPaneId, stageVisible]);

    React.useEffect(() => {
        if ((!openOverflowPaneId && !openAddMenuPaneId) || typeof document === 'undefined') return;
        const onPointerDown = (event: PointerEvent) => {
            if (event.button !== 0) return;
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest('[data-split-pane-overflow-root="true"]')) return;
            if (target?.closest('[data-split-pane-add-root="true"]')) return;
            setOpenOverflowPaneId(null);
            setOpenAddMenuPaneId(null);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing) return;
            event.stopPropagation();
            const restoreTrigger = openAddMenuPaneId
                ? addTriggerRefs.current.get(openAddMenuPaneId)
                : openOverflowPaneId
                    ? moreTriggerRefs.current.get(openOverflowPaneId)
                    : null;
            setOpenOverflowPaneId(null);
            setOpenAddMenuPaneId(null);
            restoreTrigger?.focus({ preventScroll: true });
        };
        const onResize = () => {
            setOpenOverflowPaneId(null);
            setOpenAddMenuPaneId(null);
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('resize', onResize);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('resize', onResize);
        };
    }, [openAddMenuPaneId, openOverflowPaneId]);

    const headerButtonStyle = (key: string, highlighted = false, disabled = false): React.CSSProperties => ({
        border: 0,
        background: disabled
            ? 'transparent'
            : highlighted
                ? c.surfaceSelected
                : hoveredAction === key
                    ? c.surfacePressed
                    : 'transparent',
        color: disabled
            ? c.textSecondary
            : highlighted
                ? c.accent
                : hoveredAction === key
                    ? c.text
                    : c.textSecondary,
        opacity: disabled ? 0.4 : 1,
        borderRadius: 7,
        width: 26,
        height: 26,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: disabled ? 'not-allowed' : 'pointer',
        font: 'inherit',
        fontSize: 13,
        flexShrink: 0,
        transition: 'background-color 110ms ease, color 110ms ease',
    });

    const overflowMenuItemStyle = (key: string, highlighted = false, disabled = false): React.CSSProperties => ({
        width: '100%',
        border: 0,
        borderRadius: 8,
        padding: '6px 8px',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        background: disabled
            ? 'transparent'
            : highlighted
                ? c.surfaceSelected
                : hoveredAction === key
                    ? c.surfacePressed
                    : 'transparent',
        color: disabled ? c.textSecondary : highlighted ? c.accent : c.text,
        opacity: disabled ? 0.45 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        font: 'inherit',
        fontSize: 12,
        textAlign: 'left',
        boxSizing: 'border-box',
    });

    const resolveLeafScreenRect = React.useCallback((leaf: SplitLeafRect) => {
        if (!isStripMode || maximizedPaneId) return leaf;
        const sRect = stripRectByPaneId.get(leaf.pane.id);
        if (!sRect) return leaf;
        // Read live scrollLeft directly rather than visibility-throttled React state so popovers
        // and drag drop overlays never lag behind sub-column scroll offsets.
        const liveScrollLeft = Math.round(stripScrollRef.current?.scrollLeft ?? stripScrollLeftRef.current);
        const scrollX = sRect.isMain && stripLayout.pinMainActive
            ? 0
            : liveScrollLeft;
        return {
            ...leaf,
            x: sRect.isMain ? sRect.x - scrollX : stripLayout.sideScrollLeft + sRect.scrollX - scrollX,
            y: sRect.y,
        };
    }, [isStripMode, maximizedPaneId, stripLayout.pinMainActive, stripLayout.sideScrollLeft, stripRectByPaneId]);

    const openOverflowLeaf = React.useMemo(
        () => {
            const raw = openOverflowPaneId ? activeLeaves.find(item => item.pane.id === openOverflowPaneId) ?? null : null;
            return raw ? resolveLeafScreenRect(raw) : null;
        },
        [activeLeaves, openOverflowPaneId, resolveLeafScreenRect],
    );
    const openAddMenuLeaf = React.useMemo(
        () => {
            const raw = openAddMenuPaneId ? activeLeaves.find(item => item.pane.id === openAddMenuPaneId) ?? null : null;
            return raw ? resolveLeafScreenRect(raw) : null;
        },
        [activeLeaves, openAddMenuPaneId, resolveLeafScreenRect],
    );

    const stripStageActive = stageVisible && isStripMode && !maximizedPaneId;
    // When Main pane holds a non-main active tab in strip mode (desktop-workspace-main is hidden),
    // render Main's chrome inside the horizontal scroll host alongside its body so the tab header
    // stays 100% clickable and glides in lockstep with zero frame/body tearing (P0-1).
    const mainChromeInScrollHost = Boolean(stripStageActive && mainLeafRect && !mainShowsMainChat);
    const reorderCandidateIds = React.useMemo(
        () => stripLayout.orderedPanes
            .filter(item => (!stripLayout.pinMainActive || !item.isMain))
            .map(item => item.pane.id),
        [stripLayout.orderedPanes, stripLayout.pinMainActive],
    );
    // In Grid Mode, host the "Switch to horizontal strip" button on topRightPaneId unless that pane is
    // a fused Main header (which omits the Orca tab bar), falling back to the rightmost non-fused leaf.
    const gridSwitchHostPaneId = React.useMemo(() => {
        if (isStripMode) return null;
        const isFused = (leaf: SplitLeafRect) => Boolean(
            fuseMainHeader
            && leaf.pane.tabIds.includes(MAIN_SESSION_TAB_ID)
            && leaf.pane.tabIds.length === 1
            && leaf.pane.activeTabId === MAIN_SESSION_TAB_ID,
        );
        const preferred = activeLeaves.find(leaf => leaf.pane.id === topRightPaneId);
        if (preferred && !isFused(preferred)) return preferred.pane.id;
        const candidates = activeLeaves.filter(leaf => !isFused(leaf));
        if (candidates.length === 0) return null;
        return candidates.reduce((best, leaf) => {
            const bestRight = best.x + best.width;
            const leafRight = leaf.x + leaf.width;
            if (leaf.y < best.y || (leaf.y === best.y && leafRight > bestRight)) return leaf;
            return best;
        }).pane.id;
    }, [activeLeaves, fuseMainHeader, isStripMode, topRightPaneId]);

    const renderPaneChrome = (leaf: SplitLeafRect, mode: 'main-root' | 'scroll-host') => {
        const pane = leaf.pane;
        const isPaneFocused = pane.id === focusedPaneId;
        const isPaneMaximized = maximizedPaneId === pane.id;
        const isMainOwner = pane.tabIds.includes(MAIN_SESSION_TAB_ID);
        const stripRect = isStripMode ? stripRectByPaneId.get(pane.id) ?? null : null;
        const isPaneWidened = Boolean(
            stripRect?.isWidened
            || (stripRect?.hasCustomWidth && stripRect.width >= STRIP_WIDENED_TARGET_WIDTH),
        );
        const canPaneWiden = Boolean(stripRect?.canWiden || isPaneWidened);
        const isPaneFusedMain = Boolean(
            fuseMainHeader
            && isMainOwner
            && pane.tabIds.length === 1
            && pane.activeTabId === MAIN_SESSION_TAB_ID,
        );
        const compactHeader = leaf.width < COMPACT_PANE_HEADER_WIDTH;
        const canReorderThisPane = Boolean(isStripMode && !maximizedPaneId && (!stripLayout.pinMainActive || !isMainOwner) && reorderCandidateIds.length > 1);
        const reorderIdx = canReorderThisPane ? reorderCandidateIds.indexOf(pane.id) : -1;
        const canMoveLeft = reorderIdx > 0;
        const canMoveRight = reorderIdx >= 0 && reorderIdx < reorderCandidateIds.length - 1;

        const handlePaneAdd = () => {
            setOpenOverflowPaneId(null);
            setOpenAddMenuPaneId(curr => (curr === pane.id ? null : pane.id));
        };

        const handlePaneTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
            if (pane.tabIds.length <= 1) return;
            let nextIndex: number | null = null;
            if (event.key === 'ArrowRight') nextIndex = (index + 1) % pane.tabIds.length;
            else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + pane.tabIds.length) % pane.tabIds.length;
            else if (event.key === 'Home') nextIndex = 0;
            else if (event.key === 'End') nextIndex = pane.tabIds.length - 1;
            if (nextIndex === null) return;
            event.preventDefault();
            const nextId = pane.tabIds[nextIndex];
            setPaneActiveTab(parentRootSessionId, pane.id, nextId);
            tabRefs.current.get(nextId)?.focus({ preventScroll: true });
            revealPaneTab(pane.id, nextId);
        };

        // Focus-only action so synchronous focus moves (e.g. ArrowLeft tab navigation)
        // never overwrite the newly selected tab via a stale render closure (V3R2-P2-1).
        const activatePaneFocus = () => {
            focusPane(parentRootSessionId, pane.id);
        };

        const chromeLeft = mode === 'scroll-host' && stripStageActive && stripRect
            ? stripRect.scrollX
            : leaf.x;
        const chromeTop = mode === 'scroll-host' && stripStageActive
            ? 0
            : leaf.y;

        return (
            <div
                key={`chrome-${pane.id}`}
                ref={mode === 'main-root' ? mainChromeRef : undefined}
                data-testid={`split-pane-chrome-${pane.id}`}
                data-split-stage={parentRootSessionId}
                data-split-pane={pane.id}
                data-pane-widened={isPaneWidened ? 'true' : 'false'}
                onMouseDownCapture={activatePaneFocus}
                onFocusCapture={activatePaneFocus}
                style={{
                    position: 'absolute',
                    left: chromeLeft,
                    top: chromeTop,
                    width: leaf.width,
                    height: leaf.height,
                    zIndex: 1,
                    borderRadius: 20,
                    background: cardSurface,
                    border: `1px solid ${isPaneFocused && isStripMode ? c.accent : c.divider}`,
                    boxShadow: mode === 'main-root' && stripStageActive && stripLayout.pinMainActive && stripVisibility.scrolledRight
                        ? `10px 0 24px ${c.shadow.color}`
                        : undefined,
                    boxSizing: 'border-box',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    pointerEvents: 'auto',
                    scrollSnapAlign: mode === 'scroll-host' && stripStageActive ? 'start' : undefined,
                    transition: isStripMode ? 'border-color 140ms ease, box-shadow 180ms ease' : undefined,
                }}
            >
                {!isPaneFusedMain && (
                <div
                    data-testid={`split-pane-header-${pane.id}`}
                    data-compact-header={compactHeader ? 'true' : 'false'}
                    role="tablist"
                    style={{
                        height: PANE_HEADER_HEIGHT,
                        minHeight: PANE_HEADER_HEIGHT,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: compactHeader ? '0 4px' : '0 8px',
                        borderBottom: `1px solid ${c.divider}`,
                        background: 'transparent',
                        flexShrink: 0,
                        minWidth: 0,
                        boxSizing: 'border-box',
                    }}
                >
                    <div
                        ref={el => { tabStripRefs.current.set(pane.id, el); }}
                        style={{
                            flex: 1,
                            minWidth: 0,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            overflowX: 'auto',
                        }}
                    >
                        {pane.tabIds.map((tabId, index) => {
                            const isMainTab = tabId === MAIN_SESSION_TAB_ID;
                            const resolvedTab = isMainTab
                                ? { id: MAIN_SESSION_TAB_ID as typeof MAIN_SESSION_TAB_ID, kind: 'main-session' as const, title: t('sideChat.mainSessionTab') }
                                : tabById.get(tabId);
                            if (!resolvedTab) return null;
                            const isTabActive = pane.activeTabId === tabId;
                            const canClose = !isMainTab
                                && (tabs.length > 1 || resolvedTab.kind !== 'launcher')
                                && !(resolvedTab.kind === 'sidechat-draft' && resolvedTab.materializing);
                            return (
                                <SideChatTabPill
                                    key={tabId}
                                    tab={resolvedTab}
                                    index={index}
                                    isActive={isTabActive}
                                    isHovered={hoveredTabId === tabId}
                                    canClose={canClose}
                                    singleTab={pane.tabIds.length === 1}
                                    liveTargetInfo={resolvedTab.kind === 'sidechat-session'
                                        ? liveTabTargetsBySessionId.get(resolvedTab.sessionId)
                                        : undefined}
                                    subagentMeta={(resolvedTab.kind === 'delegated-task' || resolvedTab.kind === 'subagent')
                                        ? resolveSubagentTabMeta?.(resolvedTab)
                                        : undefined}
                                    tabRef={el => { tabRefs.current.set(tabId, el); }}
                                    onHoverEnter={() => setHoveredTabId(tabId)}
                                    onHoverLeave={() => setHoveredTabId(curr => (curr === tabId ? null : curr))}
                                    onSelect={() => {
                                        setPaneActiveTab(parentRootSessionId, pane.id, tabId);
                                        revealPaneTab(pane.id, tabId);
                                    }}
                                    onKeyDown={handlePaneTabKeyDown}
                                    onClose={wasFocused => { void handleCloseTab(tabId, wasFocused); }}
                                    onDropAnnotations={(sourceSessionId, annotationIds, target) => {
                                        void onTransferAnnotationsToTarget(sourceSessionId, annotationIds, target);
                                    }}
                                    dragConfig={{
                                        parentRootId: parentRootSessionId,
                                        paneId: pane.id,
                                    }}
                                />
                            );
                        })}
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                        {compactHeader ? (
                            <>
                                <button
                                    ref={el => { moreTriggerRefs.current.set(pane.id, el); }}
                                    type="button"
                                    data-testid={`split-pane-more-${pane.id}`}
                                    data-split-pane-overflow-root="true"
                                    aria-haspopup="menu"
                                    aria-expanded={openOverflowPaneId === pane.id}
                                    aria-label={t('sideChat.moreActions')}
                                    title={t('sideChat.moreActions')}
                                    onClick={() => {
                                        setOpenAddMenuPaneId(null);
                                        setOpenOverflowPaneId(curr => (curr === pane.id ? null : pane.id));
                                    }}
                                    onMouseEnter={() => setHoveredAction(`more:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `more:${pane.id}` ? null : curr))}
                                    style={headerButtonStyle(`more:${pane.id}`, openOverflowPaneId === pane.id)}
                                >
                                    ⋯
                                </button>
                                {showCollapseAll(pane) && (
                                    <button
                                        type="button"
                                        data-testid="sidechat-collapse-split"
                                        aria-label={t('sideChat.collapseSplit')}
                                        title={t('sideChat.collapseSplit')}
                                        onClick={onCollapseSplit}
                                        onMouseEnter={() => setHoveredAction(`collapse:${pane.id}`)}
                                        onMouseLeave={() => setHoveredAction(curr => (curr === `collapse:${pane.id}` ? null : curr))}
                                        style={headerButtonStyle(`collapse:${pane.id}`)}
                                    >
                                        <CollapseSplitIcon size={15} />
                                    </button>
                                )}
                            </>
                        ) : (
                            <>
                                {canReorderThisPane && (
                                    <>
                                        <button
                                            type="button"
                                            data-testid={`split-pane-move-left-${pane.id}`}
                                            aria-label={t('sideChat.stripMovePaneLeft')}
                                            title={t('sideChat.stripMovePaneLeft')}
                                            disabled={!canMoveLeft}
                                            aria-disabled={!canMoveLeft || undefined}
                                            onClick={() => {
                                                if (canMoveLeft) {
                                                    pendingScrollPaneRef.current = pane.id;
                                                    reorderSidePane(parentRootSessionId, pane.id, -1, stripLayout.pinMainActive);
                                                }
                                            }}
                                            onMouseEnter={() => setHoveredAction(`ml:${pane.id}`)}
                                            onMouseLeave={() => setHoveredAction(curr => (curr === `ml:${pane.id}` ? null : curr))}
                                            style={headerButtonStyle(`ml:${pane.id}`, false, !canMoveLeft)}
                                        >
                                            <ChevronLeftIcon size={13} />
                                        </button>
                                        <button
                                            type="button"
                                            data-testid={`split-pane-move-right-${pane.id}`}
                                            aria-label={t('sideChat.stripMovePaneRight')}
                                            title={t('sideChat.stripMovePaneRight')}
                                            disabled={!canMoveRight}
                                            aria-disabled={!canMoveRight || undefined}
                                            onClick={() => {
                                                if (canMoveRight) {
                                                    pendingScrollPaneRef.current = pane.id;
                                                    reorderSidePane(parentRootSessionId, pane.id, 1, stripLayout.pinMainActive);
                                                }
                                            }}
                                            onMouseEnter={() => setHoveredAction(`mr:${pane.id}`)}
                                            onMouseLeave={() => setHoveredAction(curr => (curr === `mr:${pane.id}` ? null : curr))}
                                            style={headerButtonStyle(`mr:${pane.id}`, false, !canMoveRight)}
                                        >
                                            <ChevronRightIcon size={13} />
                                        </button>
                                    </>
                                )}
                                <button
                                    ref={el => { addTriggerRefs.current.set(pane.id, el); }}
                                    type="button"
                                    data-testid={`split-pane-add-${pane.id}`}
                                    data-split-pane-add-root="true"
                                    aria-haspopup="menu"
                                    aria-expanded={openAddMenuPaneId === pane.id}
                                    aria-label={t('sideChat.openPanel')}
                                    title={t('sideChat.openPanel')}
                                    onClick={handlePaneAdd}
                                    onMouseEnter={() => setHoveredAction(`add:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `add:${pane.id}` ? null : curr))}
                                    style={{ ...headerButtonStyle(`add:${pane.id}`, openAddMenuPaneId === pane.id), fontSize: 16 }}
                                >
                                    +
                                </button>
                                <button
                                    type="button"
                                    data-testid={`split-pane-horizontal-${pane.id}`}
                                    aria-label={t('sideChat.splitHorizontal')}
                                    title={t('sideChat.splitHorizontal')}
                                    disabled={atMaxLeaves}
                                    aria-disabled={atMaxLeaves || undefined}
                                    onClick={() => {
                                        if (!atMaxLeaves) {
                                            splitPaneWithNewDraft(parentRootSessionId, pane.id, 'horizontal', draftDefaults(), 'after', effectiveMaxLeaves);
                                        }
                                    }}
                                    onMouseEnter={() => setHoveredAction(`sh:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `sh:${pane.id}` ? null : curr))}
                                    style={headerButtonStyle(`sh:${pane.id}`, false, atMaxLeaves)}
                                >
                                    <SplitHorizontalIcon size={14} />
                                </button>
                                {isStripMode ? (
                                    <button
                                        type="button"
                                        data-testid={`split-pane-widen-${pane.id}`}
                                        disabled={!canPaneWiden}
                                        aria-disabled={!canPaneWiden || undefined}
                                        aria-pressed={isPaneWidened}
                                        aria-label={t(isPaneWidened ? 'sideChat.stripRestoreWidth' : 'sideChat.stripWidenPane')}
                                        title={t(isPaneWidened ? 'sideChat.stripRestoreWidth' : 'sideChat.stripWidenPane')}
                                        onClick={() => {
                                            if (canPaneWiden) toggleWidenPane(pane.id);
                                        }}
                                        onMouseEnter={() => setHoveredAction(`widen:${pane.id}`)}
                                        onMouseLeave={() => setHoveredAction(curr => (curr === `widen:${pane.id}` ? null : curr))}
                                        style={headerButtonStyle(`widen:${pane.id}`, isPaneWidened, !canPaneWiden)}
                                    >
                                        <WidenPaneIcon size={14} />
                                    </button>
                                ) : (
                                    <>
                                        <button
                                            type="button"
                                            data-testid={`split-pane-vertical-${pane.id}`}
                                            aria-label={t('sideChat.splitVertical')}
                                            title={t('sideChat.splitVertical')}
                                            disabled={atMaxLeaves}
                                            aria-disabled={atMaxLeaves || undefined}
                                            onClick={() => {
                                                if (!atMaxLeaves) {
                                                    splitPaneWithNewDraft(parentRootSessionId, pane.id, 'vertical', draftDefaults(), 'after', effectiveMaxLeaves);
                                                }
                                            }}
                                            onMouseEnter={() => setHoveredAction(`sv:${pane.id}`)}
                                            onMouseLeave={() => setHoveredAction(curr => (curr === `sv:${pane.id}` ? null : curr))}
                                            style={headerButtonStyle(`sv:${pane.id}`, false, atMaxLeaves)}
                                        >
                                            <SplitVerticalIcon size={14} />
                                        </button>
                                        {pane.id === gridSwitchHostPaneId && (
                                            <button
                                                type="button"
                                                data-testid="split-grid-switch-to-strip"
                                                aria-label={t('sideChat.switchToStripMode')}
                                                title={t('sideChat.switchToStripMode')}
                                                onClick={() => setSplitStripPreferences({ mode: 'strip' })}
                                                onMouseEnter={() => setHoveredAction(`to-strip:${pane.id}`)}
                                                onMouseLeave={() => setHoveredAction(curr => (curr === `to-strip:${pane.id}` ? null : curr))}
                                                style={headerButtonStyle(`to-strip:${pane.id}`)}
                                            >
                                                <HorizontalStripIcon size={14} />
                                            </button>
                                        )}
                                    </>
                                )}
                                <button
                                    type="button"
                                    data-testid={`split-pane-maximize-${pane.id}`}
                                    aria-pressed={isPaneMaximized}
                                    aria-label={t(isPaneMaximized ? 'sideChat.restore' : 'sideChat.maximize')}
                                    title={t(isPaneMaximized ? 'sideChat.restore' : 'sideChat.maximize')}
                                    onClick={() => setMaximizedPane(parentRootSessionId, isPaneMaximized ? null : pane.id)}
                                    onMouseEnter={() => setHoveredAction(`max:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `max:${pane.id}` ? null : curr))}
                                    style={headerButtonStyle(`max:${pane.id}`, isPaneMaximized)}
                                >
                                    {isPaneMaximized ? <RestorePaneIcon size={15} /> : <MaximizePaneIcon size={15} />}
                                </button>
                                {showCollapseAll(pane) && (
                                    <button
                                        type="button"
                                        data-testid="sidechat-collapse-split"
                                        aria-label={t('sideChat.collapseSplit')}
                                        title={t('sideChat.collapseSplit')}
                                        onClick={onCollapseSplit}
                                        onMouseEnter={() => setHoveredAction(`collapse:${pane.id}`)}
                                        onMouseLeave={() => setHoveredAction(curr => (curr === `collapse:${pane.id}` ? null : curr))}
                                        style={headerButtonStyle(`collapse:${pane.id}`)}
                                    >
                                        <CollapseSplitIcon size={15} />
                                    </button>
                                )}
                            </>
                        )}
                        {(!isMainOwner || paneCount === 1) && (
                            <button
                                type="button"
                                data-testid={paneCount <= 2 && pane.id === topRightPaneId
                                    ? 'sidechat-collapse-split' : `split-pane-close-${pane.id}`}
                                data-split-close-pane={pane.id}
                                aria-label={t('sideChat.closePane')}
                                title={t('sideChat.closePane')}
                                onClick={() => closePane(pane)}
                                onMouseEnter={() => setHoveredAction(`close:${pane.id}`)}
                                onMouseLeave={() => setHoveredAction(null)}
                                style={{ ...headerButtonStyle(`close:${pane.id}`), outlineColor: c.textLink }}
                            >
                                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                    <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                                </svg>
                            </button>
                        )}
                    </div>
                </div>
                )}
            </div>
        );
    };

    const scrollHostChromeLeaves = React.useMemo(
        () => (mainChromeInScrollHost && mainLeafRect
            ? activeLeaves
            : activeLeaves.filter(leaf => !leaf.pane.tabIds.includes(MAIN_SESSION_TAB_ID))),
        [activeLeaves, mainChromeInScrollHost, mainLeafRect],
    );

    return (
        <div
            ref={stageContainerRef}
            data-testid="sidechat-split-stage"
            data-split-stage={parentRootSessionId}
            data-split-layout-mode={isStripMode ? 'strip' : 'grid'}
            aria-hidden={!stageVisible || undefined}
            {...(!stageVisible ? { inert: true } as any : {})}
            style={{
                position: 'absolute',
                inset: 0,
                overflow: 'hidden',
                pointerEvents: 'none',
                color: c.text,
                ...(stageVisible ? {} : { display: 'none' }),
            }}
        >
            {/* Theme-driven thin scrollbar and reduced-motion-safe status pulse for strip mode */}
            {isStripMode && (
                <style data-paws-strip-style={parentRootSessionId}>{`
                    .paws-split-strip-scroll::-webkit-scrollbar { height: 8px; }
                    .paws-split-strip-scroll::-webkit-scrollbar-track { background: transparent; border-radius: 999px; }
                    .paws-split-strip-scroll::-webkit-scrollbar-thumb {
                        background: ${c.divider};
                        border-radius: 999px;
                        border: 2px solid transparent;
                        background-clip: content-box;
                    }
                    .paws-split-strip-scroll::-webkit-scrollbar-thumb:hover {
                        background: ${c.textSecondary};
                        border: 1px solid transparent;
                        background-clip: content-box;
                    }
                    .paws-split-strip-pills::-webkit-scrollbar { display: none; }
                    @keyframes paws-strip-dot-pulse {
                        0%, 100% { opacity: 1; transform: scale(1); }
                        50% { opacity: 0.45; transform: scale(0.84); }
                    }
                    .paws-strip-dot-pulse { animation: paws-strip-dot-pulse 1.6s infinite ease-in-out; }
                    @media (prefers-reduced-motion: reduce) {
                        .paws-strip-dot-pulse { animation: none; }
                    }
                `}</style>
            )}

            {/* Top Compact Column Minimap & Status Strip (strip mode with >= 2 panes, non-maximized) */}
            {stripStageActive && paneCount > 1 && (
                <SideChatStripBar
                    items={stripBarItems}
                    focusedPaneId={focusedPaneId}
                    visibility={stripVisibility}
                    preferences={stripPrefs}
                    pinMainActive={stripLayout.pinMainActive}
                    canPinMain={mainShowsMainChat}
                    stageWidth={stageWidth}
                    surfaceColor={cardSurface}
                    atMaxLeaves={atMaxLeaves}
                    onSelectPane={handleSelectStripBarPane}
                    onAddColumn={handleAppendStripColumn}
                    onUpdatePreferences={handleUpdateStripPreferences}
                    onCollapseSplit={onCollapseSplit}
                />
            )}

            {/* Persistent Scroll Host: wraps non-main pane chromes (plus multi-tab Main when showing a non-main tab)
                and Layer 2 embedded bodies in BOTH strip and grid modes so switching modes NEVER unmounts `<SessionView embedded />`.
                Placed BEFORE main-root in DOM order so unpinned Main's 48px tab header stays unobstructed above the scroll container's empty Main slot (P0-1). */}
            <div
                ref={stripScrollRef}
                data-testid="sidechat-stage-scroll-host"
                className={stripStageActive ? 'paws-split-strip-scroll' : undefined}
                onScroll={handleStripScroll}
                style={stripStageActive ? {
                    position: 'absolute',
                    left: stripLayout.sideScrollLeft,
                    top: stripLayout.topOffset,
                    right: 0,
                    bottom: 0,
                    overflowX: 'auto',
                    overflowY: 'hidden',
                    scrollSnapType: stripPrefs.snap ? 'x proximity' : 'none',
                    overflowAnchor: 'none',
                    overscrollBehaviorX: 'contain',
                    zIndex: stripLayout.pinMainActive ? 3 : 1,
                    pointerEvents: 'auto',
                    boxSizing: 'border-box',
                } : {
                    position: 'absolute',
                    inset: 0,
                    overflow: 'hidden',
                    pointerEvents: 'none',
                    zIndex: 1,
                    boxSizing: 'border-box',
                }}
            >
                <div
                    style={stripStageActive ? {
                        position: 'relative',
                        width: stripLayout.sideContentWidth,
                        height: stripLayout.trackHeight,
                        pointerEvents: 'none',
                    } : {
                        position: 'relative',
                        width: '100%',
                        height: '100%',
                        pointerEvents: 'none',
                    }}
                >
                    {/* Invisible snap anchor for unpinned Main Chat so scroll-snap-proximity aligns cleanly to Main (P1-1). */}
                    {stripStageActive && !stripLayout.pinMainActive && mainShowsMainChat && stripLayout.mainRect && (
                        <div
                            aria-hidden="true"
                            style={{
                                position: 'absolute',
                                left: stripLayout.mainRect.scrollX,
                                top: 0,
                                width: stripLayout.mainRect.width,
                                height: 1,
                                scrollSnapAlign: 'start',
                                pointerEvents: 'none',
                            }}
                        />
                    )}

                    {/* Layer 1 (scroll-host): Pane glass cards + headers */}
                    {stageVisible && scrollHostChromeLeaves.map(leaf => renderPaneChrome(leaf, 'scroll-host'))}

                    {/* Layer 2: Flat non-remounting active non-main tab bodies keyed by tab.id (zIndex 3).
                        Hidden panes stay mounted with display:none + inert + active=false across maximize and collapse (V3R1-P2-4). */}
                    {activeNonMainEntries.map(({ tab, pane, visibleLeaf }) => {
                        const isBodyVisible = stageVisible && visibleLeaf !== null;
                        const isBodyActive = effectiveActive && isBodyVisible;
                        const isLauncherActive = isBodyActive && pane.id === focusedPaneId;
                        const stripRect = stripStageActive ? stripRectByPaneId.get(pane.id) ?? null : null;
                        const bodyLeft = visibleLeaf
                            ? (stripStageActive && stripRect ? stripRect.scrollX : visibleLeaf.x)
                            : 0;
                        const bodyTop = visibleLeaf
                            ? (stripStageActive ? PANE_HEADER_HEIGHT : visibleLeaf.y + PANE_HEADER_HEIGHT)
                            : 0;
                        const bodyWidth = visibleLeaf ? visibleLeaf.width : 0;
                        const bodyHeight = visibleLeaf ? Math.max(0, visibleLeaf.height - PANE_HEADER_HEIGHT) : 0;
                        const activateBodyFocus = () => focusPane(parentRootSessionId, pane.id);
                        return (
                            <div
                                key={tab.id}
                                data-testid="sidechat-workspace"
                                data-split-stage={parentRootSessionId}
                                data-split-pane={pane.id}
                                data-split-tab={tab.id}
                                aria-hidden={!isBodyVisible || undefined}
                                {...(!isBodyVisible ? { inert: true } as any : {})}
                                onMouseDownCapture={activateBodyFocus}
                                onFocusCapture={activateBodyFocus}
                                style={{
                                    position: 'absolute',
                                    left: bodyLeft,
                                    top: bodyTop,
                                    width: bodyWidth,
                                    height: bodyHeight,
                                    zIndex: 3,
                                    borderBottomLeftRadius: 20,
                                    borderBottomRightRadius: 20,
                                    overflow: 'hidden',
                                    display: isBodyVisible ? 'flex' : 'none',
                                    flexDirection: 'column',
                                    background: 'transparent',
                                    pointerEvents: isBodyVisible ? 'auto' : 'none',
                                    boxSizing: 'border-box',
                                }}
                            >
                                {tab.kind === 'launcher' && (
                                    <SideChatLauncherView
                                        parentRootSessionId={parentRootSessionId}
                                        active={isLauncherActive}
                                        canShowFilePanel={canShowFilePanel}
                                        linkedCount={linkedSessions.length}
                                        primaryButtonRef={el => { launcherPrimaryRefs.current.set(pane.id, el); }}
                                        onCreateSideChat={() => openNewDraft(parentRootSessionId, draftDefaults(), pane.id)}
                                        onOpenFiles={mode => {
                                            if (renderFilesPane) {
                                                openFilesTab(
                                                    parentRootSessionId,
                                                    t(mode === 'changes' ? 'sideChat.diffItem' : 'sideChat.filesItem'),
                                                    mode,
                                                    pane.id,
                                                );
                                            } else {
                                                onOpenFiles(mode);
                                            }
                                        }}
                                        onOpenCapabilities={() => {
                                            if (renderCapabilitiesPane) {
                                                openCapabilitiesTab(parentRootSessionId, t('sideChat.capabilitiesItem'), pane.id);
                                            } else {
                                                onOpenCapabilities();
                                            }
                                        }}
                                        onOpenLinked={() => openLinkedTab(parentRootSessionId, t('sideChat.linkedItems'), pane.id)}
                                        onDropCreateSideChat={(sourceSessionId, annotationIds) => {
                                            const created = openNewDraft(parentRootSessionId, draftDefaults(), pane.id);
                                            void onTransferAnnotationsToTarget(sourceSessionId, annotationIds, {
                                                tabId: created.id,
                                                targetKey: created.draftKey,
                                                targetTitle: created.title,
                                            });
                                        }}
                                    />
                                )}
                                {tab.kind === 'sidechat-draft' && (
                                    <SideChatDraftView
                                        parentRootSessionId={parentRootSessionId}
                                        parentExecutionSessionId={parentExecutionSessionId}
                                        parentConversationSessionIds={parentConversationSessionIds}
                                        parentSession={parentSession}
                                        tab={tab}
                                        active={isBodyActive}
                                        composerBottomInset={composerBottomInset}
                                        paneWidth={bodyWidth}
                                        paneHeight={bodyHeight}
                                        onTransferAnnotationsToTarget={onTransferAnnotationsToTarget}
                                        onReturnAnnotationsToParent={onReturnAnnotationsToParent}
                                    />
                                )}
                                {tab.kind === 'sidechat-session' && (
                                    <SideChatLiveSessionView
                                        parentRootSessionId={parentRootSessionId}
                                        tab={tab}
                                        liveSession={linkedById.get(tab.sessionId)}
                                        active={isBodyActive}
                                        renderEmbeddedSession={renderEmbeddedSession}
                                        onTransferAnnotationsToTarget={onTransferAnnotationsToTarget}
                                        onReturnAnnotationsToParent={onReturnAnnotationsToParent}
                                        onCloseTab={() => { void handleCloseTab(tab.id, true); }}
                                    />
                                )}
                                {tab.kind === 'linked' && (
                                    <SideChatLinkedView
                                        linkedSessions={linkedSessions}
                                        onSelectSession={session => openSessionTab(parentRootSessionId, session, pane.id)}
                                        onCreateNew={() => openNewDraft(parentRootSessionId, draftDefaults(), pane.id)}
                                    />
                                )}
                                {tab.kind === 'files' && (
                                    renderFilesPane ? (
                                        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                                            {renderFilesPane(tab.mode, nextMode => {
                                                openFilesTab(
                                                    parentRootSessionId,
                                                    t(nextMode === 'changes' ? 'sideChat.diffItem' : 'sideChat.filesItem'),
                                                    nextMode,
                                                    pane.id,
                                                );
                                            }, { active: isBodyActive })}
                                        </div>
                                    ) : (
                                        <div
                                            data-testid="sidechat-files-unavailable"
                                            style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 16, textAlign: 'center', color: c.textSecondary, fontSize: 13 }}
                                        >
                                            <span>{t('sideChat.filesUnavailable')}</span>
                                            <button
                                                type="button"
                                                data-testid="sidechat-files-unavailable-close"
                                                onClick={() => { void handleCloseTab(tab.id, true); }}
                                                style={{
                                                    border: `1px solid ${c.divider}`,
                                                    borderRadius: 10,
                                                    padding: '7px 14px',
                                                    background: c.surfaceHigh,
                                                    color: c.text,
                                                    font: 'inherit',
                                                    fontSize: 12,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {t('sideChat.close')}
                                            </button>
                                        </div>
                                    )
                                )}
                                {tab.kind === 'capabilities' && renderCapabilitiesPane && (
                                    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                                        {renderCapabilitiesPane({ active: isBodyActive })}
                                    </div>
                                )}
                                {tab.kind === 'delegated-task' && (
                                    renderDelegatedTaskPane ? (
                                        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                                            {renderDelegatedTaskPane(tab, {
                                                active: isBodyActive,
                                                onCloseTab: () => { void handleCloseTab(tab.id, true); },
                                            })}
                                        </div>
                                    ) : (
                                        <div
                                            data-testid="sidechat-subagent-unavailable"
                                            style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 16, textAlign: 'center', color: c.textSecondary, fontSize: 13 }}
                                        >
                                            <span>{t('delegation.paneUnavailable')}</span>
                                            <button
                                                type="button"
                                                data-testid="sidechat-subagent-unavailable-close"
                                                onClick={() => { void handleCloseTab(tab.id, true); }}
                                                style={{
                                                    border: `1px solid ${c.divider}`,
                                                    borderRadius: 10,
                                                    padding: '7px 14px',
                                                    background: c.surfaceHigh,
                                                    color: c.text,
                                                    font: 'inherit',
                                                    fontSize: 12,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {t('sideChat.close')}
                                            </button>
                                        </div>
                                    )
                                )}
                                {tab.kind === 'subagent' && (
                                    renderSubagentPane ? (
                                        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                                            {renderSubagentPane(tab, {
                                                active: isBodyActive,
                                                onCloseTab: () => { void handleCloseTab(tab.id, true); },
                                            })}
                                        </div>
                                    ) : (
                                        <div
                                            data-testid="sidechat-subagent-unavailable"
                                            style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 16, textAlign: 'center', color: c.textSecondary, fontSize: 13 }}
                                        >
                                            <span>{t('delegation.paneUnavailable')}</span>
                                            <button
                                                type="button"
                                                data-testid="sidechat-subagent-unavailable-close"
                                                onClick={() => { void handleCloseTab(tab.id, true); }}
                                                style={{
                                                    border: `1px solid ${c.divider}`,
                                                    borderRadius: 10,
                                                    padding: '7px 14px',
                                                    background: c.surfaceHigh,
                                                    color: c.text,
                                                    font: 'inherit',
                                                    fontSize: 12,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {t('sideChat.close')}
                                            </button>
                                        </div>
                                    )
                                )}
                            </div>
                        );
                    })}

                    {/* Right-end Ghost "Append Column" Slot inside horizontal strip */}
                    {stripStageActive && stripLayout.appendSlotScrollX !== null && !atMaxLeaves && (
                        <button
                            type="button"
                            data-testid="split-strip-append-slot"
                            aria-label={t('sideChat.stripAddColumnTitle')}
                            title={t('sideChat.stripAddColumnTitle')}
                            onClick={handleAppendStripColumn}
                            onMouseEnter={() => setHoveredAction('append-slot')}
                            onMouseLeave={() => setHoveredAction(curr => (curr === 'append-slot' ? null : curr))}
                            style={{
                                position: 'absolute',
                                left: stripLayout.appendSlotScrollX,
                                top: 0,
                                width: STRIP_APPEND_SLOT_WIDTH,
                                height: stripLayout.trackHeight,
                                zIndex: 2,
                                pointerEvents: 'auto',
                                borderRadius: 20,
                                border: `1px dashed ${hoveredAction === 'append-slot' ? c.accent : c.divider}`,
                                background: hoveredAction === 'append-slot' ? c.surfacePressed : 'transparent',
                                color: hoveredAction === 'append-slot' ? c.text : c.textSecondary,
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 8,
                                font: 'inherit',
                                fontSize: 12,
                                cursor: 'pointer',
                                scrollSnapAlign: 'end',
                                boxSizing: 'border-box',
                                transition: 'background-color 140ms ease, border-color 140ms ease, color 140ms ease',
                            }}
                        >
                            <span style={{ fontSize: 20, lineHeight: 1 }}>+</span>
                            <span>{t('sideChat.stripAddColumn')}</span>
                        </button>
                    )}

                    {/* Layer 3 (scroll-host): Per-column right-edge drag resize handles in strip mode */}
                    {stripStageActive && paneCount > 1 && stripLayout.orderedPanes.map(rect => {
                        if (rect.isMain && stripLayout.pinMainActive) return null;
                        const isRightmost = rect.orderIndex === stripLayout.orderedPanes.length - 1;
                        if (isRightmost && stripLayout.appendSlotScrollX === null && !stripLayout.isOverflowing) return null;
                        return (
                            <StripColumnResizeHandle
                                key={`strip-resize-${rect.pane.id}`}
                                paneId={rect.pane.id}
                                left={rect.scrollX + rect.width}
                                top={0}
                                width={SPLIT_DEFAULT_GAP}
                                height={rect.height}
                                paneWidth={rect.width}
                                minWidth={rect.minResizeWidth}
                                maxWidth={rect.maxResizeWidth}
                                onResize={handleResizeStripPane}
                                onReset={handleResetStripPaneWidth}
                                onDragStateChange={handleStripColumnResizeDragState}
                            />
                        );
                    })}

                    {/* Layer 4 (scroll-host): Tab Drop Overlay aligned inside scroll canvas */}
                    {stageVisible && scrollHostChromeLeaves.map(leaf => {
                        const sRect = stripStageActive ? stripRectByPaneId.get(leaf.pane.id) : null;
                        const overlayLeaf: SplitLeafRect = sRect
                            ? { pane: leaf.pane, x: sRect.scrollX, y: 0, width: sRect.width, height: sRect.height }
                            : leaf;
                        return (
                            <SplitPaneDropOverlay
                                key={`drop-${leaf.pane.id}`}
                                parentRootId={parentRootSessionId}
                                layoutRoot={layoutRoot}
                                leaf={overlayLeaf}
                                activeDrag={activeTabDrag}
                                onDropTab={handleDropTab}
                                maxLeaves={effectiveMaxLeaves}
                                horizontalOnly={isStripMode}
                            />
                        );
                    })}
                </div>
            </div>

            {/* Main Pane Chrome Card (rendered AFTER scroll host so unpinned Main's 48px tab header is never
                blocked by scroll-host's empty Main slot, while staying zIndex 1 behind desktop-workspace-main at zIndex 2). */}
            {stageVisible && mainLeafRect && !mainChromeInScrollHost && renderPaneChrome(mainLeafRect, 'main-root')}

            {/* Subtle pinned-Main right-edge scroll shadow painted above the scrolling side track (P2-1) */}
            {stripStageActive && stripLayout.pinMainActive && stripVisibility.scrolledRight && (
                <div
                    aria-hidden="true"
                    style={{
                        position: 'absolute',
                        left: stripLayout.sideScrollLeft,
                        top: stripLayout.topOffset,
                        width: 14,
                        height: stripLayout.trackHeight,
                        zIndex: 6,
                        pointerEvents: 'none',
                        background: `linear-gradient(90deg, ${c.shadow.color} 0%, transparent 100%)`,
                    }}
                />
            )}

            {/* Layer 3 (pinned Main): Right-edge drag resize handle for pinned Main column in strip mode */}
            {stripStageActive && paneCount > 1 && stripLayout.pinMainActive && stripLayout.mainRect && (
                <StripColumnResizeHandle
                    key={`strip-resize-${stripLayout.mainRect.pane.id}`}
                    paneId={stripLayout.mainRect.pane.id}
                    left={stripLayout.mainRect.x + stripLayout.mainRect.width}
                    top={stripLayout.mainRect.y}
                    width={SPLIT_DEFAULT_GAP}
                    height={stripLayout.mainRect.height}
                    paneWidth={stripLayout.mainRect.width}
                    minWidth={stripLayout.mainRect.minResizeWidth}
                    maxWidth={stripLayout.mainRect.maxResizeWidth}
                    onResize={handleResizeStripPane}
                    onReset={handleResetStripPaneWidth}
                    onDragStateChange={handleStripColumnResizeDragState}
                />
            )}

            {/* Layer 3: Draggable Horizontal (左右) & Vertical (上下) Split Dividers (grid mode only; zIndex 12) */}
            {stageVisible && !isStripMode && gridComputed.dividers.map(divider => (
                <SplitStageDivider
                    key={`divider-${divider.splitId}`}
                    divider={divider}
                    onResize={handleResizeSplit}
                    onReset={handleResetSplit}
                />
            ))}

            {/* Layer 4 (Main): Tab Drop Overlay aligned to Main Pane's current screen rect (zIndex 25) */}
            {stageVisible && mainLeafRect && !mainChromeInScrollHost && (
                <SplitPaneDropOverlay
                    key={`drop-${mainLeafRect.pane.id}`}
                    parentRootId={parentRootSessionId}
                    layoutRoot={layoutRoot}
                    leaf={resolveLeafScreenRect(mainLeafRect)}
                    activeDrag={activeTabDrag}
                    onDropTab={handleDropTab}
                    maxLeaves={effectiveMaxLeaves}
                    horizontalOnly={isStripMode}
                />
            )}

            {/* Left / Right Edge Scroll Chevrons in Strip Mode (positioned outside pinned Main; steps by exact column boundaries) */}
            {stripStageActive && stripVisibility.canScrollLeft && (
                <button
                    type="button"
                    data-testid="split-strip-edge-left"
                    aria-label={t('sideChat.stripScrollLeft')}
                    title={t('sideChat.stripScrollLeft')}
                    onClick={() => {
                        const curr = stripScrollRef.current?.scrollLeft ?? stripScrollLeftRef.current;
                        scrollStripTo(computeEdgeStepScrollTarget(stripLayoutRef.current, curr, -1), true);
                    }}
                    onMouseEnter={() => setHoveredAction('edge-left')}
                    onMouseLeave={() => setHoveredAction(curr => (curr === 'edge-left' ? null : curr))}
                    style={{
                        position: 'absolute',
                        left: stripLayout.sideScrollLeft + 8,
                        top: stripLayout.topOffset + Math.round(stripLayout.trackHeight / 2) - 26,
                        width: 30,
                        height: 52,
                        zIndex: 24,
                        pointerEvents: 'auto',
                        borderRadius: 10,
                        border: `1px solid ${c.divider}`,
                        background: hoveredAction === 'edge-left' ? c.surfacePressed : c.surface,
                        color: c.text,
                        boxShadow: `0 6px 20px ${c.shadow.color}`,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                    }}
                >
                    <ChevronLeftIcon size={16} />
                </button>
            )}
            {stripStageActive && stripVisibility.canScrollRight && (
                <button
                    type="button"
                    data-testid="split-strip-edge-right"
                    aria-label={t('sideChat.stripScrollRight')}
                    title={t('sideChat.stripScrollRight')}
                    onClick={() => {
                        const curr = stripScrollRef.current?.scrollLeft ?? stripScrollLeftRef.current;
                        scrollStripTo(computeEdgeStepScrollTarget(stripLayoutRef.current, curr, 1), true);
                    }}
                    onMouseEnter={() => setHoveredAction('edge-right')}
                    onMouseLeave={() => setHoveredAction(curr => (curr === 'edge-right' ? null : curr))}
                    style={{
                        position: 'absolute',
                        right: 8,
                        top: stripLayout.topOffset + Math.round(stripLayout.trackHeight / 2) - 26,
                        width: 30,
                        height: 52,
                        zIndex: 24,
                        pointerEvents: 'auto',
                        borderRadius: 10,
                        border: `1px solid ${c.divider}`,
                        background: hoveredAction === 'edge-right' ? c.surfacePressed : c.surface,
                        color: c.text,
                        boxShadow: `0 6px 20px ${c.shadow.color}`,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                    }}
                >
                    <ChevronRightIcon size={16} />
                </button>
            )}

            {/* Layer 5A: Stage-level Add Panel Popover Menu for pane '+' trigger */}
            {stageVisible && openAddMenuLeaf && (() => {
                const pane = openAddMenuLeaf.pane;
                const menuWidth = 184;
                const menuLeft = Math.max(8, Math.min(openAddMenuLeaf.x + openAddMenuLeaf.width - menuWidth - 8, stageWidth - menuWidth - 8));
                const menuTop = Math.max(8, Math.min(openAddMenuLeaf.y + PANE_HEADER_HEIGHT - 2, Math.max(8, stageHeight - 210)));
                return (
                    <div
                        data-testid={`split-pane-add-menu-${pane.id}`}
                        data-split-pane-add-root="true"
                        role="menu"
                        style={{
                            position: 'absolute',
                            left: menuLeft,
                            top: menuTop,
                            width: menuWidth,
                            zIndex: 35,
                            pointerEvents: 'auto',
                            borderRadius: 12,
                            padding: 4,
                            background: c.surface,
                            border: `1px solid ${c.divider}`,
                            boxShadow: `0 10px 28px ${c.shadow.color}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 2,
                            boxSizing: 'border-box',
                        }}
                    >
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-add-sidechat-${pane.id}`}
                            onClick={() => {
                                setOpenAddMenuPaneId(null);
                                openNewDraft(parentRootSessionId, draftDefaults(), pane.id);
                            }}
                            onMouseEnter={() => setHoveredAction(`add-sc:${pane.id}`)}
                            onMouseLeave={() => setHoveredAction(curr => (curr === `add-sc:${pane.id}` ? null : curr))}
                            style={overflowMenuItemStyle(`add-sc:${pane.id}`)}
                        >
                            <span>{t('sideChat.newSideChat')}</span>
                        </button>
                        {canShowFilePanel && (
                            <>
                                <button
                                    type="button"
                                    role="menuitem"
                                    data-testid={`split-pane-add-files-${pane.id}`}
                                    onClick={() => {
                                        setOpenAddMenuPaneId(null);
                                        if (renderFilesPane) {
                                            openFilesTab(parentRootSessionId, t('sideChat.filesItem'), 'allFiles', pane.id);
                                        } else {
                                            onOpenFiles('allFiles');
                                        }
                                    }}
                                    onMouseEnter={() => setHoveredAction(`add-files:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `add-files:${pane.id}` ? null : curr))}
                                    style={overflowMenuItemStyle(`add-files:${pane.id}`)}
                                >
                                    <span>{t('sideChat.filesItem')}</span>
                                </button>
                                <button
                                    type="button"
                                    role="menuitem"
                                    data-testid={`split-pane-add-diff-${pane.id}`}
                                    onClick={() => {
                                        setOpenAddMenuPaneId(null);
                                        if (renderFilesPane) {
                                            openFilesTab(parentRootSessionId, t('sideChat.diffItem'), 'changes', pane.id);
                                        } else {
                                            onOpenFiles('changes');
                                        }
                                    }}
                                    onMouseEnter={() => setHoveredAction(`add-diff:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `add-diff:${pane.id}` ? null : curr))}
                                    style={overflowMenuItemStyle(`add-diff:${pane.id}`)}
                                >
                                    <span>{t('sideChat.diffItem')}</span>
                                </button>
                            </>
                        )}
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-add-capabilities-${pane.id}`}
                            onClick={() => {
                                setOpenAddMenuPaneId(null);
                                if (renderCapabilitiesPane) {
                                    openCapabilitiesTab(parentRootSessionId, t('sideChat.capabilitiesItem'), pane.id);
                                } else {
                                    onOpenCapabilities();
                                }
                            }}
                            onMouseEnter={() => setHoveredAction(`add-cap:${pane.id}`)}
                            onMouseLeave={() => setHoveredAction(curr => (curr === `add-cap:${pane.id}` ? null : curr))}
                            style={overflowMenuItemStyle(`add-cap:${pane.id}`)}
                        >
                            <span>{t('sideChat.capabilitiesItem')}</span>
                        </button>
                        {canShowPrWatch && (
                            <button
                                type="button"
                                role="menuitem"
                                data-testid={`split-pane-add-pr-watch-${pane.id}`}
                                onClick={() => {
                                    setOpenAddMenuPaneId(null);
                                    if (renderCapabilitiesPane) {
                                        openCapabilitiesTab(parentRootSessionId, t('sideChat.capabilitiesItem'), pane.id);
                                    } else {
                                        onOpenCapabilities();
                                    }
                                }}
                                onMouseEnter={() => setHoveredAction(`add-pr:${pane.id}`)}
                                onMouseLeave={() => setHoveredAction(curr => (curr === `add-pr:${pane.id}` ? null : curr))}
                                style={overflowMenuItemStyle(`add-pr:${pane.id}`)}
                            >
                                <span>{t('prWatch.splitMenuItem')}</span>
                            </button>
                        )}
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-add-linked-${pane.id}`}
                            onClick={() => {
                                setOpenAddMenuPaneId(null);
                                openLinkedTab(parentRootSessionId, t('sideChat.linkedItems'), pane.id);
                            }}
                            onMouseEnter={() => setHoveredAction(`add-linked:${pane.id}`)}
                            onMouseLeave={() => setHoveredAction(curr => (curr === `add-linked:${pane.id}` ? null : curr))}
                            style={{ ...overflowMenuItemStyle(`add-linked:${pane.id}`), justifyContent: 'space-between' }}
                        >
                            <span>{t('sideChat.linkedItems')}</span>
                            {linkedSessions.length > 0 && (() => {
                                const hasActiveLinked = linkedSessions.some((child) => {
                                    const state = resolveSessionState(child).state;
                                    return isSessionInProgress(state) || state === 'permission_required';
                                });
                                return (
                                    <span
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: 4,
                                            minWidth: 18,
                                            height: 18,
                                            padding: '0 6px',
                                            borderRadius: 999,
                                            fontSize: 11,
                                            fontWeight: 600,
                                            background: c.surfaceSelected,
                                            color: hasActiveLinked ? c.accent : c.textSecondary,
                                        }}
                                    >
                                        {hasActiveLinked && (
                                            <span
                                                style={{
                                                    width: 5,
                                                    height: 5,
                                                    borderRadius: 999,
                                                    background: c.accent,
                                                }}
                                            />
                                        )}
                                        {linkedSessions.length}
                                    </span>
                                );
                            })()}
                        </button>
                    </div>
                );
            })()}

            {/* Layer 5B: Clamped Compact Pane Header Overflow Menu (never clipped by narrow leaf overflow:hidden; V3R3-P2-7) */}
            {stageVisible && openOverflowLeaf && (() => {
                const pane = openOverflowLeaf.pane;
                const isPaneMaximized = maximizedPaneId === pane.id;
                const stripRect = isStripMode ? stripRectByPaneId.get(pane.id) ?? null : null;
                const isPaneWidened = Boolean(
                    stripRect?.isWidened
                    || (stripRect?.hasCustomWidth && stripRect.width >= STRIP_WIDENED_TARGET_WIDTH),
                );
                const canPaneWiden = Boolean(stripRect?.canWiden || isPaneWidened);
                const isMainOwner = pane.tabIds.includes(MAIN_SESSION_TAB_ID);
                const canReorderOverflow = Boolean(isStripMode && !maximizedPaneId && (!stripLayout.pinMainActive || !isMainOwner) && reorderCandidateIds.length > 1);
                const overflowReorderIdx = canReorderOverflow ? reorderCandidateIds.indexOf(pane.id) : -1;
                const canOverflowMoveLeft = overflowReorderIdx > 0;
                const canOverflowMoveRight = overflowReorderIdx >= 0 && overflowReorderIdx < reorderCandidateIds.length - 1;
                const paneActiveTab = pane.activeTabId && pane.activeTabId !== MAIN_SESSION_TAB_ID
                    ? tabById.get(pane.activeTabId)
                    : undefined;
                const menuWidth = 196;
                const menuLeft = Math.max(8, Math.min(openOverflowLeaf.x + openOverflowLeaf.width - menuWidth, stageWidth - menuWidth - 8));
                const menuTop = Math.max(8, Math.min(openOverflowLeaf.y + PANE_HEADER_HEIGHT - 2, Math.max(8, stageHeight - 280)));
                return (
                    <div
                        data-testid={`split-pane-more-menu-${pane.id}`}
                        data-split-pane-overflow-root="true"
                        role="menu"
                        style={{
                            position: 'absolute',
                            left: menuLeft,
                            top: menuTop,
                            width: menuWidth,
                            zIndex: 35,
                            pointerEvents: 'auto',
                            borderRadius: 12,
                            padding: 4,
                            background: c.surface,
                            border: `1px solid ${c.divider}`,
                            boxShadow: `0 10px 28px ${c.shadow.color}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 2,
                            boxSizing: 'border-box',
                        }}
                    >
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-add-${pane.id}`}
                            onClick={() => {
                                setOpenOverflowPaneId(null);
                                if (paneActiveTab?.kind === 'launcher') {
                                    openNewDraft(parentRootSessionId, draftDefaults(), pane.id);
                                } else {
                                    openLauncher(parentRootSessionId, t('sideChat.openPanel'), pane.id);
                                }
                            }}
                            onMouseEnter={() => setHoveredAction(`m-add:${pane.id}`)}
                            onMouseLeave={() => setHoveredAction(curr => (curr === `m-add:${pane.id}` ? null : curr))}
                            style={overflowMenuItemStyle(`m-add:${pane.id}`)}
                        >
                            <span style={{ width: 16, textAlign: 'center', fontSize: 15 }}>+</span>
                            <span>{t('sideChat.openPanel')}</span>
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-horizontal-${pane.id}`}
                            disabled={atMaxLeaves}
                            aria-disabled={atMaxLeaves || undefined}
                            onClick={() => {
                                if (atMaxLeaves) return;
                                setOpenOverflowPaneId(null);
                                splitPaneWithNewDraft(parentRootSessionId, pane.id, 'horizontal', draftDefaults(), 'after', effectiveMaxLeaves);
                            }}
                            onMouseEnter={() => setHoveredAction(`m-sh:${pane.id}`)}
                            onMouseLeave={() => setHoveredAction(curr => (curr === `m-sh:${pane.id}` ? null : curr))}
                            style={overflowMenuItemStyle(`m-sh:${pane.id}`, false, atMaxLeaves)}
                        >
                            <SplitHorizontalIcon size={14} />
                            <span>{t('sideChat.splitHorizontal')}</span>
                        </button>
                        {isStripMode ? (
                            <>
                                {canReorderOverflow && (
                                    <>
                                        <button
                                            type="button"
                                            role="menuitem"
                                            data-testid={`split-pane-move-left-${pane.id}`}
                                            disabled={!canOverflowMoveLeft}
                                            aria-disabled={!canOverflowMoveLeft || undefined}
                                            onClick={() => {
                                                if (!canOverflowMoveLeft) return;
                                                setOpenOverflowPaneId(null);
                                                pendingScrollPaneRef.current = pane.id;
                                                reorderSidePane(parentRootSessionId, pane.id, -1, stripLayout.pinMainActive);
                                            }}
                                            onMouseEnter={() => setHoveredAction(`m-ml:${pane.id}`)}
                                            onMouseLeave={() => setHoveredAction(curr => (curr === `m-ml:${pane.id}` ? null : curr))}
                                            style={overflowMenuItemStyle(`m-ml:${pane.id}`, false, !canOverflowMoveLeft)}
                                        >
                                            <ChevronLeftIcon size={14} />
                                            <span>{t('sideChat.stripMovePaneLeft')}</span>
                                        </button>
                                        <button
                                            type="button"
                                            role="menuitem"
                                            data-testid={`split-pane-move-right-${pane.id}`}
                                            disabled={!canOverflowMoveRight}
                                            aria-disabled={!canOverflowMoveRight || undefined}
                                            onClick={() => {
                                                if (!canOverflowMoveRight) return;
                                                setOpenOverflowPaneId(null);
                                                pendingScrollPaneRef.current = pane.id;
                                                reorderSidePane(parentRootSessionId, pane.id, 1, stripLayout.pinMainActive);
                                            }}
                                            onMouseEnter={() => setHoveredAction(`m-mr:${pane.id}`)}
                                            onMouseLeave={() => setHoveredAction(curr => (curr === `m-mr:${pane.id}` ? null : curr))}
                                            style={overflowMenuItemStyle(`m-mr:${pane.id}`, false, !canOverflowMoveRight)}
                                        >
                                            <ChevronRightIcon size={14} />
                                            <span>{t('sideChat.stripMovePaneRight')}</span>
                                        </button>
                                    </>
                                )}
                                <button
                                    type="button"
                                    role="menuitem"
                                    data-testid={`split-pane-widen-${pane.id}`}
                                    disabled={!canPaneWiden}
                                    aria-disabled={!canPaneWiden || undefined}
                                    onClick={() => {
                                        if (!canPaneWiden) return;
                                        setOpenOverflowPaneId(null);
                                        toggleWidenPane(pane.id);
                                    }}
                                    onMouseEnter={() => setHoveredAction(`m-widen:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `m-widen:${pane.id}` ? null : curr))}
                                    style={overflowMenuItemStyle(`m-widen:${pane.id}`, isPaneWidened, !canPaneWiden)}
                                >
                                    <WidenPaneIcon size={14} />
                                    <span>{t(isPaneWidened ? 'sideChat.stripRestoreWidth' : 'sideChat.stripWidenPane')}</span>
                                </button>
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    role="menuitem"
                                    data-testid={`split-pane-vertical-${pane.id}`}
                                    disabled={atMaxLeaves}
                                    aria-disabled={atMaxLeaves || undefined}
                                    onClick={() => {
                                        if (atMaxLeaves) return;
                                        setOpenOverflowPaneId(null);
                                        splitPaneWithNewDraft(parentRootSessionId, pane.id, 'vertical', draftDefaults(), 'after', effectiveMaxLeaves);
                                    }}
                                    onMouseEnter={() => setHoveredAction(`m-sv:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `m-sv:${pane.id}` ? null : curr))}
                                    style={overflowMenuItemStyle(`m-sv:${pane.id}`, false, atMaxLeaves)}
                                >
                                    <SplitVerticalIcon size={14} />
                                    <span>{t('sideChat.splitVertical')}</span>
                                </button>
                                <button
                                    type="button"
                                    role="menuitem"
                                    data-testid="split-grid-switch-to-strip"
                                    onClick={() => {
                                        setOpenOverflowPaneId(null);
                                        setSplitStripPreferences({ mode: 'strip' });
                                    }}
                                    onMouseEnter={() => setHoveredAction(`m-strip:${pane.id}`)}
                                    onMouseLeave={() => setHoveredAction(curr => (curr === `m-strip:${pane.id}` ? null : curr))}
                                    style={overflowMenuItemStyle(`m-strip:${pane.id}`)}
                                >
                                    <HorizontalStripIcon size={14} />
                                    <span>{t('sideChat.switchToStripMode')}</span>
                                </button>
                            </>
                        )}
                        <button
                            type="button"
                            role="menuitem"
                            data-testid={`split-pane-maximize-${pane.id}`}
                            onClick={() => {
                                setOpenOverflowPaneId(null);
                                setMaximizedPane(parentRootSessionId, isPaneMaximized ? null : pane.id);
                            }}
                            onMouseEnter={() => setHoveredAction(`m-max:${pane.id}`)}
                            onMouseLeave={() => setHoveredAction(curr => (curr === `m-max:${pane.id}` ? null : curr))}
                            style={overflowMenuItemStyle(`m-max:${pane.id}`, isPaneMaximized)}
                        >
                            <span style={{ width: 16, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                                {isPaneMaximized ? <RestorePaneIcon size={15} /> : <MaximizePaneIcon size={15} />}
                            </span>
                            <span>{t(isPaneMaximized ? 'sideChat.restore' : 'sideChat.maximize')}</span>
                        </button>
                        {showCollapseAll(pane) && (
                            <button
                                type="button"
                                role="menuitem"
                                data-testid={`split-pane-more-collapse-${pane.id}`}
                                onClick={() => {
                                    setOpenOverflowPaneId(null);
                                    onCollapseSplit();
                                }}
                                onMouseEnter={() => setHoveredAction(`m-col:${pane.id}`)}
                                onMouseLeave={() => setHoveredAction(curr => (curr === `m-col:${pane.id}` ? null : curr))}
                                style={overflowMenuItemStyle(`m-col:${pane.id}`)}
                            >
                                <span style={{ width: 16, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <CollapseSplitIcon size={15} />
                                </span>
                                <span>{t('sideChat.collapseSplit')}</span>
                            </button>
                        )}
                    </div>
                );
            })()}
        </div>
    );
}
