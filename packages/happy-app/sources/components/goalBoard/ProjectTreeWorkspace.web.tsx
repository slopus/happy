import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    buildGoalContextRolloverPrompt,
    GoalScopeOverviewSchema,
    type GoalArchiveEntry,
    type GoalArtifact,
    type GoalAssociationTarget,
    type GoalManagedCounts,
    type GoalManagedKind,
    type GoalProject,
    type GoalTask,
    type GoalTaskSession,
    type GoalTrashEntry,
} from '@slopus/happy-wire';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { Typography } from '@/constants/Typography';
import { getCurrentLanguage, t } from '@/text';
import { Modal } from '@/modal';
import { storage, useSocketStatus } from '@/sync/storage';
import { sync } from '@/sync/sync';
import { ensureSessionHydratedWithRetry } from '@/sync/ensureSessionHydratedWithRetry';
import { resolveConversationRootSessionId } from '@/sync/conversationSession';
import { bulkArchiveSessions, bulkDeleteSessions } from '@/hooks/bulkSessionActions';
import {
    archiveGoalItem,
    canConfirmProjectDeliverable,
    canCreateProjectConversation,
    createGoalItem,
    emptyGoalTrash,
    findProjectTask,
    launchProjectGoalTask,
    loadGoalArchiveState,
    loadProjectScope,
    moveGoalItem,
    openProjectGoalConversation,
    projectFeatureFiles,
    projectGoalRequest,
    projectScopeFiles,
    projectSessionMatchesTask,
    projectTaskExecutionAttempted,
    purgeGoalItem,
    markProjectTaskExecutionAttempt,
    clearUndispatchedProjectTaskAttempt,
    ProjectGoalLaunchError,
    renameGoalItem,
    restoreGoalItem,
    taskApproval,
    taskCanExecute,
    trashGoalItem,
    type ProjectBoardData,
} from '@/sync/projectGoals';
import {
    getProjectLibraryRevision,
    projectLibraryOwner,
    readLibraryItems,
    subscribeProjectLibrary,
    updateLibraryItem,
    type ProjectLibraryEntry,
} from '@/sync/projectLibrary';
import {
    getProjectSessionDeletionRevision,
    isProjectSessionDeleted,
    projectCacheKey,
    projectHistorySchema,
    readProjectCache,
    removeProjectSessionFromCache,
    subscribeProjectSessionDeletions,
    writeProjectCache,
} from '@/sync/projectWorkspaceCache';
import { isProjectConversationArchived } from '@/sync/projectConversationLifecycle';
import { isRetiredSession } from '@/sync/retiredSessions';
import { loadGoalAssociationCatalog } from '@/sync/sessionAssociations.web';
import type { Session } from '@/sync/storageTypes';
import { machineReadGoalStewardConfig, machineStartGoalAuthor, sessionUpdateMetadata, type DirectoryEntry } from '@/sync/ops';
import { getDirectoryCache } from '@/components/fileWorkspace/directoryCache';
import { SessionFileWorkspaceProvider } from '@/components/fileWorkspace/SessionFileWorkspaceProvider';
import { useFileWorkspace } from '@/components/fileWorkspace/context';
import { FileWorkspace, FileWorkspaceResizeHandle } from '@/components/fileWorkspace/FileWorkspace';
import { workspaceChatMinWidth, workspaceResizeWidth } from '@/components/fileWorkspace/documentPresentation';
import { PanelTabs } from '@/components/PanelTabs';
import { SessionView } from '@/-session/SessionView';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { isArchivedLifecycleState, isSessionArchived } from '@/utils/sessionLifecycle';
import { getSessionName } from '@/utils/sessionUtils';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { GoalDraftComposer } from './GoalDraftComposer';
import { subscribeGoalDraftSessionCreated, type GoalDraftTarget } from './goalDraftEvents';
import { ProjectArchiveTree } from './ProjectArchiveTree';
import { ProjectConversationActions } from './ProjectConversationActions';
import { ProjectConversationEmptyState } from './ProjectConversationEmptyState';
import { ProjectStewardBotPanel } from './ProjectStewardBotPanel';
import { ProjectStewardTemplateModal, type ProjectStewardLaunchRequest, type ProjectStewardTemplateModalProps } from './ProjectStewardTemplateModal';
type ProjectStewardTemplateModalPropsProfile = ProjectStewardTemplateModalProps['initialProfile'];
import { getOrCreateStewardAttempt, settleStewardAttempt } from './stewardAttemptState';
import { ProjectSurfaces } from './ProjectSurfaces';
import { ProjectTaskDetails } from './ProjectTaskDetails';
import { ProjectTaskProgress } from './ProjectTaskProgress';
import { useCachedProjectResource } from './useProjectData';
import { useProjectConversation } from './useProjectConversation';
import { projectPanelGap } from './projectWorkspaceLayout';
import { ProjectActiveTreeSidebar } from './ProjectActiveTreeSidebar.web';
import {
    loadGoalLeftSidebarWidth,
    ProjectLeftSidebarResizeHandle,
} from './ProjectLeftSidebarResizeHandle.web';
import {
    AnchoredActionMenu,
    GoalActionConfirmDialog,
    GoalCreateOrEditDialog,
    ProjectWorkspaceLibraryModal,
    type ActionMenuItem,
    type ActionMenuRect,
    type AnchoredMenuState,
    type GoalConfirmDialogState,
    type GoalFormDialogState,
} from './ProjectTreeManageDialogs.web';
import { taskHistoryKey, useActiveWorkspaceBoards } from './useActiveWorkspaceBoards';
import {
    buildChildrenByParent,
    buildGlobalTreeSessions,
    buildTaskTreeSessions,
    classifySessionStatus,
    globalChatLocation,
    groupActiveWorkspaceProjects,
    workspaceChatScopes,
    normalizeArchivePath,
    resolveActiveWorkspaceFeatures,
    resolveCenterSplitLayout,
    stripLeadingTaskCode,
    taskDirectoryPath,
    TREE_DEFAULT_FALLBACK_ACTIVE_COUNT,
    treeWorkspaceCopy,
    type ActiveWorkspaceFeature,
    type FileTreeScope,
    type RightInspectorTab,
    type SessionGoalScopeRef,
    type SplitPreference,
    type TreeSessionRow,
    type WorkspaceLibraryTab,
    type WorkspaceProjectGroup,
    type WorkspaceStatusFilter,
} from './projectTreeWorkspaceModel';
import type { ProjectTreeWorkspaceProps } from './ProjectTreeWorkspace';

const requestId = () => `goal-tree-${Date.now()}-${Math.random().toString(36).slice(2)}`;
function accountKey() {
    const a = getRuntimeAccountSelection();
    return JSON.stringify([a?.key, a?.generation, a?.serverUrl]);
}

function isEligibleTaskConversation(
    sessionId: string,
    live: Session | undefined,
    row?: Pick<GoalTaskSession, 'updatedAt' | 'lifecycleState'>,
): boolean {
    if (!sessionId || isProjectSessionDeleted(sessionId)) return false;
    if (row && (isProjectConversationArchived(row, live) || (row.lifecycleState && isArchivedLifecycleState(row.lifecycleState)))) {
        return false;
    }
    if (!live) return true;
    if (isProjectConversationArchived({ updatedAt: live.updatedAt }, live)) return false;
    if (isSessionArchived(live) || isRetiredSession(live)) return false;
    const meta = live.metadata;
    if (meta?.goalAssociationSuppressed) return false;
    if (meta?.linkedChildSession === true) return false;
    if (meta?.sideChat?.parentSessionId && !meta.sideChat.promotedAt) return false;
    return true;
}

function ApprovalTag({ task }: { task: GoalTask }) {
    const { theme } = useUnistyles();
    const state = taskApproval(task);
    const needsDecision = task.review?.decisions.some(item => !item.answer);
    const label = needsDecision ? 'needsJudgment' : state === 'accepted' ? 'accepted' : state === 'changed' ? 'changed' : state === 'unreviewed' ? 'notReviewed' : 'autoMaintainDelivery';
    const warning = needsDecision || state === 'changed';
    return (
        <View style={[styles.tag, state === 'accepted' ? styles.acceptedTag : warning ? styles.pendingTag : { backgroundColor: theme.colors.surfaceSelected }]}>
            <Text numberOfLines={1} style={[styles.tagText, state === 'accepted' ? styles.acceptedText : warning ? styles.pendingText : { color: theme.colors.textSecondary }]}>
                {t(`projectGoals.${label}`)}
            </Text>
        </View>
    );
}

function DeliverableRow({
    artifact,
    task,
    machineId,
    featurePath,
    refresh,
    openFile,
    offline,
}: {
    artifact: GoalArtifact;
    task: GoalTask;
    machineId: string;
    featurePath: string;
    refresh: () => Promise<void>;
    openFile: (path: string) => void;
    offline: boolean;
}) {
    const workspace = useFileWorkspace()!;
    const { theme } = useUnistyles();
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [openedLink, setOpenedLink] = React.useState<string | null>(null);
    const aliveRef = React.useRef(true);
    const approveLockRef = React.useRef(false);
    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    const document = artifact.path ? workspace.snapshot.documents[artifact.path] : undefined;
    const hasReadVersion = artifact.path
        ? !!document?.hash && document?.fileRevision === artifact.revision && document?.phase === 'ready' && document.draft === document.content
        : !!artifact.url && openedLink === artifact.revision;
    const accepted = artifact.available && artifact.approval?.status === 'accepted';
    const opened = !!artifact.path && workspace.snapshot.open && workspace.snapshot.active === artifact.path;

    const approve = async () => {
        if (approveLockRef.current || offline || !artifact.available || !canConfirmProjectDeliverable() || !hasReadVersion || !artifact.revision || busy) return;
        const owner = accountKey();
        approveLockRef.current = true;
        try {
            const confirmed = await Modal.confirm(t('projectGoals.approveTitle'), t(artifact.path ? 'projectGoals.approveMessage' : 'projectGoals.approveLinkMessage'));
            if (!confirmed || !aliveRef.current || accountKey() !== owner) return;
            setBusy(true);
            setError(null);
            await projectGoalRequest(machineId, 'goalTaskApprove', {
                featurePath,
                taskId: task.id,
                artifactId: artifact.id,
                expectedRevision: artifact.revision,
                expectedHash: document?.hash,
            });
            if (!aliveRef.current || accountKey() !== owner) return;
            await refresh();
        } catch (err) {
            if (aliveRef.current && accountKey() === owner) setError(err instanceof Error ? err.message : String(err));
        } finally {
            approveLockRef.current = false;
            if (aliveRef.current) setBusy(false);
        }
    };

    return (
        <View style={[styles.deliverable, opened && { borderColor: theme.colors.textLink }]}>
            <Button
                variant="row"
                selected={opened}
                label={artifact.name}
                disabled={!artifact.available}
                testID={`project-deliverable-${artifact.id}`}
                onPress={() => {
                    if (artifact.path) openFile(artifact.path);
                    else if (artifact.url) {
                        const owner = accountKey();
                        void openExternalUrl(artifact.url)
                            .then(() => {
                                if (aliveRef.current && accountKey() === owner) setOpenedLink(artifact.revision ?? null);
                            })
                            .catch(err => {
                                if (aliveRef.current && accountKey() === owner) setError(String(err));
                            });
                    }
                }}
            >
                <Ionicons name={artifact.path ? 'document-text-outline' : 'open-outline'} size={16} color={theme.colors.textLink} />
                <View style={styles.flexOne}>
                    <Text numberOfLines={1} style={styles.body}>{artifact.name}</Text>
                    {!!artifact.description && <Text numberOfLines={2} style={styles.meta}>{artifact.description}</Text>}
                </View>
            </Button>
            <View style={styles.deliverableFooter}>
                <Text style={accepted ? styles.acceptedText : styles.pendingText}>
                    {t(!artifact.available ? 'projectGoals.deliverableUnavailable' : accepted ? 'projectGoals.accepted' : artifact.approval?.status === 'changed' ? 'projectGoals.changed' : 'projectGoals.notReviewed')}
                </Text>
                {artifact.available && canConfirmProjectDeliverable() && !accepted && (
                    <Button
                        variant="toolbar"
                        label={t(artifact.path ? 'projectGoals.approve' : 'projectGoals.approveLink')}
                        disabled={offline || !hasReadVersion || busy}
                        onPress={() => { void approve(); }}
                        testID={`project-deliverable-approve-${artifact.id}`}
                    >
                        <Text style={styles.link}>{t(artifact.path ? 'projectGoals.approve' : 'projectGoals.approveLink')}</Text>
                    </Button>
                )}
            </View>
            {artifact.available && canConfirmProjectDeliverable() && !accepted && !hasReadVersion && (
                <Text style={styles.meta}>{t(artifact.path ? 'projectGoals.readFileFirst' : 'projectGoals.openLinkFirst')}</Text>
            )}
            {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        </View>
    );
}

function SelectableChip({
    label,
    selected,
    onPress,
    testID,
    hoverBg,
    pressedBg,
    selectedBg,
    focusColor,
    style,
    textStyle,
    activeTextStyle,
}: {
    label: string;
    selected: boolean;
    onPress: () => void;
    testID?: string;
    hoverBg: string;
    pressedBg: string;
    selectedBg: string;
    focusColor: string;
    style: any;
    textStyle: any;
    activeTextStyle?: any;
}) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onPress={onPress}
            testID={testID}
            style={({ pressed }) => [
                style,
                selected && { backgroundColor: selectedBg, borderColor: focusColor },
                !selected && hovered && { backgroundColor: hoverBg },
                pressed && { backgroundColor: selected ? selectedBg : pressedBg, opacity: selected ? 0.9 : 1 },
                focused && { borderColor: focusColor, borderWidth: 1 },
            ]}
        >
            <Text style={[textStyle, selected && activeTextStyle]}>{label}</Text>
        </Pressable>
    );
}

export function ProjectTreeWorkspace(props: ProjectTreeWorkspaceProps) {
    const {
        machineId,
        projects: rawProjects,
        selectedProjectPath,
        selectedFeaturePath,
        selectedTaskId,
        selectedConversationId,
        authorSessionId,
        draftMode = false,
        selectedBoard,
        offline,
        readOnly,
        revision,
        onNavigate,
        onLibraryOpenChange,
    } = props;
    const { theme } = useUnistyles();
    const copy = treeWorkspaceCopy();
    const liveSessions = storage(state => state.sessions);
    const unreadSessions = storage(state => state.unreadSessionIds);
    const currentMachineState = storage(state => state.machines?.[machineId]);
    const canSearchGoalCatalog = Boolean(
        machineId
        && !offline
        && !readOnly
        && currentMachineState?.active
        && currentMachineState.metadata?.goalAssociations === 1,
    );
    const socket = useSocketStatus();
    const connected = socket.status === 'connected';
    const deletionRevision = React.useSyncExternalStore(subscribeProjectSessionDeletions, getProjectSessionDeletionRevision, getProjectSessionDeletionRevision);
    const libraryRevision = React.useSyncExternalStore(subscribeProjectLibrary, getProjectLibraryRevision, getProjectLibraryRevision);
    const libraryOwner = projectLibraryOwner();

    const [optimisticProjects, setOptimisticProjects] = React.useState<Array<{ project: GoalProject; seq: number }>>([]);
    const [optimisticFeaturesByProject, setOptimisticFeaturesByProject] = React.useState<Record<string, Array<{ feature: { featurePath: string; title: string; summary?: string }; seq: number }>>>({});
    const optimisticSeqRef = React.useRef(0);
    const [reconciledRefreshSeq, setReconciledRefreshSeq] = React.useState(0);
    const [leftSidebarWidth, setLeftSidebarWidth] = React.useState<number>(() => loadGoalLeftSidebarWidth());
    const [fileMaximized, setFileMaximized] = React.useState(false);
    const [revealTarget, setRevealTarget] = React.useState<{ testID: string; nonce: number } | null>(null);
    const revealNonceRef = React.useRef(0);
    const requestReveal = React.useCallback((testID: string) => {
        revealNonceRef.current += 1;
        setRevealTarget({ testID, nonce: revealNonceRef.current });
    }, []);
    const handleRevealHandled = React.useCallback((nonce: number) => {
        setRevealTarget(prev => (prev && prev.nonce === nonce ? null : prev));
    }, []);
    const manageLockRef = React.useRef(false);

    React.useEffect(() => {
        setOptimisticProjects([]);
        setOptimisticFeaturesByProject({});
        setRevealTarget(null);
    }, [machineId, libraryOwner]);

    // Prune optimistic entries once authoritative catalog props catch up or a post-mutation refresh settles.
    React.useEffect(() => {
        setOptimisticProjects(prev => {
            if (prev.length === 0) return prev;
            const livePaths = new Set(rawProjects.map(p => normalizeArchivePath(p.projectPath)));
            const next = prev.filter(entry => entry.seq > reconciledRefreshSeq && !livePaths.has(normalizeArchivePath(entry.project.projectPath)));
            return next.length === prev.length ? prev : next;
        });
        setOptimisticFeaturesByProject(prev => {
            const entries = Object.entries(prev);
            if (entries.length === 0) return prev;
            let changed = false;
            const next: typeof prev = {};
            for (const [projKey, list] of entries) {
                const liveProj = rawProjects.find(p => normalizeArchivePath(p.projectPath) === projKey);
                const liveFeatures = new Set(
                    (liveProj?.features ?? []).map(f => normalizeArchivePath(f.featurePath)),
                );
                const remaining = list.filter(
                    entry => entry.seq > reconciledRefreshSeq && !liveFeatures.has(normalizeArchivePath(entry.feature.featurePath)),
                );
                if (remaining.length !== list.length) changed = true;
                if (remaining.length > 0) next[projKey] = remaining;
            }
            return changed ? next : prev;
        });
    }, [rawProjects, reconciledRefreshSeq]);

    const projects = React.useMemo(() => {
        if (optimisticProjects.length === 0 && Object.keys(optimisticFeaturesByProject).length === 0) {
            return rawProjects;
        }
        const livePaths = new Set(rawProjects.map(p => normalizeArchivePath(p.projectPath)));
        const mergedBase = [
            ...rawProjects,
            ...optimisticProjects
                .map(entry => entry.project)
                .filter(p => !livePaths.has(normalizeArchivePath(p.projectPath))),
        ];
        if (Object.keys(optimisticFeaturesByProject).length === 0) return mergedBase;
        return mergedBase.map(proj => {
            const projKey = normalizeArchivePath(proj.projectPath);
            const extra = optimisticFeaturesByProject[projKey];
            if (!extra || extra.length === 0) return proj;
            const existingFeatures = new Set(proj.features.map(f => normalizeArchivePath(f.featurePath)));
            const toAdd = extra
                .map(entry => entry.feature)
                .filter(f => !existingFeatures.has(normalizeArchivePath(f.featurePath)));
            if (toAdd.length === 0) return proj;
            return {
                ...proj,
                features: [...proj.features, ...toAdd],
            };
        });
    }, [rawProjects, optimisticProjects, optimisticFeaturesByProject]);

    const libraryItems = React.useMemo(() => readLibraryItems(machineId), [machineId, libraryOwner, libraryRevision]);
    const { all: allFeatures, active: activeFeatures } = React.useMemo(
        () => resolveActiveWorkspaceFeatures(projects, libraryItems, selectedFeaturePath),
        [projects, libraryItems, selectedFeaturePath],
    );

    const treeScopes = React.useMemo(
        () => workspaceChatScopes(activeFeatures, allFeatures, selectedProjectPath),
        [activeFeatures, allFeatures, selectedProjectPath],
    );
    const projectGroups = React.useMemo(
        () => groupActiveWorkspaceProjects(treeScopes, projects),
        [treeScopes, projects],
    );
    const activeProjectPaths = React.useMemo(() => {
        const set = new Set<string>();
        for (const group of projectGroups) {
            if (!group.ephemeral) set.add(normalizeArchivePath(group.projectPath));
        }
        return set;
    }, [projectGroups]);
    const goalTreeProjectPaths = React.useMemo(() => {
        const set = new Set<string>();
        for (const item of libraryItems) {
            if (item.kind === 'project' && item.showGoalTree) {
                set.add(normalizeArchivePath(item.projectPath));
            }
        }
        return set;
    }, [libraryItems]);
    const activeFeature = React.useMemo<ActiveWorkspaceFeature | undefined>(() => {
        const path = selectedFeaturePath ?? selectedProjectPath;
        if (!path) return activeFeatures[0];
        const scope = normalizeArchivePath(path);
        return treeScopes.find(item => normalizeArchivePath(item.featurePath) === scope);
    }, [selectedFeaturePath, selectedProjectPath, activeFeatures, treeScopes]);
    const selectedSessionId = selectedConversationId ?? authorSessionId;
    const locationKey = JSON.stringify([machineId, selectedProjectPath, selectedFeaturePath, selectedTaskId, selectedSessionId, draftMode]);
    const latestLocationKeyRef = React.useRef(locationKey);
    latestLocationKeyRef.current = locationKey;

    const navEpochRef = React.useRef(0);
    const internalStewardDirtyRef = React.useRef(false);
    const stewardPanelDirtyRef = props.stewardPanelDirtyRef ?? internalStewardDirtyRef;
    const navigateSafe = React.useCallback(
        (patch: Parameters<ProjectTreeWorkspaceProps['onNavigate']>[0], onCommitted?: () => void) => {
            const nextFeature = patch.feature ?? patch.project;
            const changingScope = Boolean(
                stewardPanelDirtyRef.current
                && nextFeature
                && activeFeature?.featurePath
                && normalizeArchivePath(nextFeature) !== normalizeArchivePath(activeFeature.featurePath),
            );
            if (changingScope) {
                void Modal.confirm(t('projectGoals.stewardUnsavedLeaveTitle'), '').then(confirmed => {
                    if (!confirmed) return;
                    stewardPanelDirtyRef.current = false;
                    navEpochRef.current++;
                    onNavigate(patch);
                    onCommitted?.();
                });
                return;
            }
            navEpochRef.current++;
            onNavigate(patch);
            onCommitted?.();
        },
        [onNavigate, activeFeature?.featurePath, stewardPanelDirtyRef],
    );

    // Auto-route once when landing on /projects without a feature so the tree workspace immediately activates.
    const autoSelectedRef = React.useRef<string | undefined>(undefined);
    React.useEffect(() => {
        if (!selectedProjectPath && !selectedFeaturePath && !selectedSessionId && activeFeature && autoSelectedRef.current !== `${machineId}:${activeFeature.featurePath}`) {
            autoSelectedRef.current = `${machineId}:${activeFeature.featurePath}`;
            navigateSafe({ project: activeFeature.projectPath, feature: activeFeature.featurePath, task: undefined, conversation: undefined });
        }
    }, [selectedProjectPath, selectedFeaturePath, selectedSessionId, activeFeature, machineId, navigateSafe]);

    const [treeQuery, setTreeQuery] = React.useState('');
    const [treeFilter, setTreeFilter] = React.useState<WorkspaceStatusFilter>('all');
    const [externalCatalogTargets, setExternalCatalogTargets] = React.useState<GoalAssociationTarget[]>([]);
    const [searchingExternalCatalog, setSearchingExternalCatalog] = React.useState(false);
    const externalCatalogSeqRef = React.useRef(0);
    const [expandedProjects, setExpandedProjects] = React.useState<Record<string, boolean>>({});
    const [expandedFeatures, setExpandedFeatures] = React.useState<Record<string, boolean>>({});
    const [libraryInitialTab, setLibraryInitialTab] = React.useState<WorkspaceLibraryTab>('all');
    const [archiveState, setArchiveState] = React.useState<{ archived: GoalArchiveEntry[]; trashed: GoalTrashEntry[] }>({
        archived: [],
        trashed: [],
    });
    const [loadingArchiveState, setLoadingArchiveState] = React.useState(false);
    const [activeMenu, setActiveMenu] = React.useState<AnchoredMenuState | null>(null);
    const [formDialog, setFormDialog] = React.useState<GoalFormDialogState | null>(null);
    const [confirmDialog, setConfirmDialog] = React.useState<GoalConfirmDialogState | null>(null);
    const [manageBusy, setManageBusy] = React.useState(false);
    const [manageError, setManageError] = React.useState<string | null>(null);

    // Reset sidebar expand/filter state when switching machines or accounts so Machine A never leaks to Machine B.
    const prevTreeScopeRef = React.useRef(`${machineId}:${libraryOwner}`);
    React.useEffect(() => {
        const nextScope = `${machineId}:${libraryOwner}`;
        if (prevTreeScopeRef.current === nextScope) return;
        prevTreeScopeRef.current = nextScope;
        navEpochRef.current += 1;
        externalCatalogSeqRef.current += 1;
        setExpandedProjects({});
        setExpandedFeatures({});
        setTreeQuery('');
        setTreeFilter('all');
        setExternalCatalogTargets([]);
        setSearchingExternalCatalog(false);
    }, [machineId, libraryOwner]);

    // Default-expand the active project/feature and up to 2 active projects/features so parallelism is visible immediately.
    React.useEffect(() => {
        setExpandedProjects(prev => {
            let changed = false;
            const next = { ...prev };
            if (activeFeature && next[activeFeature.projectPath] === undefined) {
                next[activeFeature.projectPath] = true;
                changed = true;
            }
            for (const group of projectGroups.slice(0, 2)) {
                if (next[group.projectPath] === undefined) {
                    next[group.projectPath] = true;
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
        setExpandedFeatures(prev => {
            let changed = false;
            const next = { ...prev };
            if (activeFeature && next[activeFeature.featurePath] === undefined) {
                next[activeFeature.featurePath] = true;
                changed = true;
            }
            for (const item of activeFeatures.slice(0, 2)) {
                if (next[item.featurePath] === undefined) {
                    next[item.featurePath] = true;
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
    }, [machineId, libraryOwner, activeFeature?.projectPath, activeFeature?.featurePath, projectGroups, activeFeatures]);

    // Reveal links from ordinary chat and Back/Forward exactly once per selection.
    React.useEffect(() => {
        const path = activeFeature?.featurePath;
        if (!path || !selectedSessionId || selectedTaskId) return;
        if (activeFeature?.projectPath) {
            const proj = activeFeature.projectPath;
            setExpandedProjects(prev => prev[proj] ? prev : { ...prev, [proj]: true });
        }
        setExpandedFeatures(prev => prev[path] ? prev : { ...prev, [path]: true });
    }, [activeFeature?.projectPath, activeFeature?.featurePath, selectedSessionId, selectedTaskId]);

    const filterOrSearchActive = treeQuery.trim().length > 0 || treeFilter !== 'all';

    // When a project is expanded (or search/status filter is active), load all its feature boards
    // and scope histories so sessions flatten directly under the project like Sidebar Lists.
    const expandedFeaturePaths = React.useMemo(
        () =>
            activeFeatures
                .filter(item => filterOrSearchActive || !!expandedProjects[item.projectPath])
                .map(item => item.featurePath),
        [activeFeatures, expandedProjects, filterOrSearchActive],
    );
    const expandedGlobalPaths = React.useMemo(
        () =>
            treeScopes
                .filter(
                    item =>
                        filterOrSearchActive
                        || !!expandedProjects[item.projectPath]
                        || (activeFeature?.featurePath === item.featurePath && !selectedTaskId),
                )
                .map(item => item.featurePath),
        [treeScopes, expandedProjects, activeFeature?.featurePath, selectedTaskId, filterOrSearchActive],
    );

    const expandedTaskTargets = React.useMemo(() => {
        if (!activeFeature || !selectedTaskId) return [];
        return [{ featurePath: activeFeature.featurePath, taskId: selectedTaskId }];
    }, [activeFeature?.featurePath, selectedTaskId]);

    const activeBoards = useActiveWorkspaceBoards({
        machineId,
        featurePaths: expandedFeaturePaths,
        globalExpandedPaths: expandedGlobalPaths,
        expandedTaskTargets,
        autoLoadBoardTaskHistories: true,
        offline,
        readOnly,
        revision,
        selectedFeaturePath: activeFeature?.projectChatOnly ? undefined : activeFeature?.featurePath,
        selectedBoard,
        onBoardUpdated: props.onBoardUpdated,
    });

    const currentBoard = React.useMemo(() => {
        if (!activeFeature || activeFeature.projectChatOnly) return null;
        const fromActive = activeBoards.boards[activeFeature.featurePath];
        if (fromActive) return fromActive;
        if (selectedBoard && normalizeArchivePath(selectedBoard.snapshot.featurePath) === normalizeArchivePath(activeFeature.featurePath)) {
            return selectedBoard;
        }
        return null;
    }, [activeFeature, activeBoards.boards, selectedBoard]);

    const currentTasks = currentBoard?.snapshot.tasks ?? [];
    const currentTask = selectedTaskId ? findProjectTask(currentTasks, selectedTaskId) : undefined;

    const [leftOpen, setLeftOpen] = React.useState(true);
    const [rightOpen, setRightOpen] = React.useState(true);
    const [rightTab, setRightTab] = React.useState<RightInspectorTab>('task');
    const [fsScope, setFsScope] = React.useState<FileTreeScope>('task');
    const [splitPreference, setSplitPreference] = React.useState<SplitPreference>('split');
    const [activeCenterTab, setActiveCenterTab] = React.useState<'chat' | 'file'>('chat');
    const [actionBusy, setActionBusy] = React.useState(false);
    const [actionError, setActionError] = React.useState<string | null>(null);
    const [stewardModalFeature, setStewardModalFeature] = React.useState<ActiveWorkspaceFeature | null>(null);
    const [stewardModalError, setStewardModalError] = React.useState<string | null>(null);
    const [stewardModalProfile, setStewardModalProfile] = React.useState<ProjectStewardTemplateModalPropsProfile | undefined>(undefined);
    const [stewardModalProfileLoading, setStewardModalProfileLoading] = React.useState(false);
    const [stewardModalProfileError, setStewardModalProfileError] = React.useState<string | null>(null);
    const defaultFocusedRef = React.useRef(true);
    const defaultFocusEpochRef = React.useRef(0);
    const focusedRef = props.focusedRef ?? defaultFocusedRef;
    const focusEpochRef = props.focusEpochRef ?? defaultFocusEpochRef;
    const leftBeforeSplitRef = React.useRef(true);
    const autoFoldedBySplitRef = React.useRef(false);
    const launchLockRef = React.useRef(false);
    const aliveRef = React.useRef(true);
    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    // If switching features while left tree was auto-folded by split view, restore the previous state cleanly.
    const previousFeaturePathRef = React.useRef(activeFeature?.featurePath);
    React.useEffect(() => {
        if (previousFeaturePathRef.current !== activeFeature?.featurePath) {
            previousFeaturePathRef.current = activeFeature?.featurePath;
            if (autoFoldedBySplitRef.current) {
                autoFoldedBySplitRef.current = false;
                setLeftOpen(leftBeforeSplitRef.current);
            }
        }
    }, [activeFeature?.featurePath]);

    const handleManualLeftOpen = React.useCallback((next: boolean) => {
        autoFoldedBySplitRef.current = false;
        leftBeforeSplitRef.current = next;
        setLeftOpen(next);
    }, []);

    const refreshArchiveState = React.useCallback(async (force = false) => {
        if (!machineId || offline || readOnly) return;
        const owner = accountKey();
        setLoadingArchiveState(true);
        try {
            const next = await loadGoalArchiveState(machineId, force ? `${revision ?? ''}:${Date.now()}` : revision);
            if (aliveRef.current && accountKey() === owner) {
                setArchiveState(next);
            }
        } catch {
            // Gracefully degrade when offline or daemon does not support archive state yet.
        } finally {
            if (aliveRef.current && accountKey() === owner) {
                setLoadingArchiveState(false);
            }
        }
    }, [machineId, offline, readOnly, revision]);

    React.useEffect(() => {
        setArchiveState({ archived: [], trashed: [] });
        setActiveMenu(null);
        setFormDialog(null);
        setConfirmDialog(null);
    }, [machineId, libraryOwner]);

    React.useEffect(() => {
        void refreshArchiveState(false);
    }, [refreshArchiveState]);

    React.useEffect(() => {
        if (!props.libraryOpen) {
            setActiveMenu(prev => (prev && (prev.key.startsWith('archive:') || prev.key.startsWith('trash:')) ? null : prev));
        } else {
            void refreshArchiveState(true);
        }
    }, [props.libraryOpen, refreshArchiveState]);

    const handleToggleProjectVisibility = React.useCallback(
        (project: GoalProject, currentlyInWorkspace: boolean) => {
            try {
                const normTarget = normalizeArchivePath(project.projectPath);
                const hasExplicitPins = allFeatures.some(item => item.pinned && !item.archived);
                if (currentlyInWorkspace) {
                    // Transition cleanly from fallback mode by pinning remaining visible projects before hiding target.
                    if (!hasExplicitPins) {
                        for (const group of projectGroups) {
                            const normGroup = normalizeArchivePath(group.projectPath);
                            if (normGroup === normTarget || group.ephemeral) continue;
                            updateLibraryItem(
                                machineId,
                                'project',
                                group.projectPath,
                                { favorite: true, hiddenFromWorkspace: false, title: group.title, state: 'active' },
                                libraryOwner,
                            );
                        }
                    }
                    // Clear any legacy feature-level pins under this project so it truly leaves Active Workspace.
                    for (const entry of libraryItems) {
                        if (
                            entry.kind === 'feature'
                            && entry.favorite
                            && (
                                normalizeArchivePath(entry.parentProjectPath ?? '') === normTarget
                                || normalizeArchivePath(entry.projectPath) === normTarget
                                || normalizeArchivePath(entry.projectPath).startsWith(`${normTarget}/`)
                            )
                        ) {
                            updateLibraryItem(machineId, 'feature', entry.projectPath, { favorite: false, state: 'active' }, libraryOwner);
                        }
                    }
                    updateLibraryItem(
                        machineId,
                        'project',
                        project.projectPath,
                        { favorite: false, hiddenFromWorkspace: true, title: project.title, state: 'active' },
                        libraryOwner,
                    );
                } else {
                    updateLibraryItem(
                        machineId,
                        'project',
                        project.projectPath,
                        { favorite: true, hiddenFromWorkspace: false, title: project.title, state: 'active' },
                        libraryOwner,
                    );
                }
            } catch (err) {
                setActionError(err instanceof Error ? err.message : String(err));
            }
        },
        [machineId, libraryOwner, libraryItems, allFeatures, projectGroups],
    );

    const handleToggleProjectGoalTree = React.useCallback(
        (project: Pick<GoalProject, 'projectPath' | 'title'>, currentlyShown: boolean) => {
            try {
                updateLibraryItem(
                    machineId,
                    'project',
                    project.projectPath,
                    { showGoalTree: !currentlyShown, title: project.title },
                    libraryOwner,
                );
                if (!currentlyShown) {
                    setExpandedProjects(v => ({ ...v, [project.projectPath]: true }));
                }
            } catch (err) {
                setActionError(err instanceof Error ? err.message : String(err));
            }
        },
        [machineId, libraryOwner],
    );

    React.useEffect(() => {
        return subscribeGoalDraftSessionCreated(event => {
            if (event.machineId !== machineId) return;
            if (event.target.kind === 'task' && event.target.taskId) {
                activeBoards.addLocalTaskSession(event.target.featurePath, event.target.taskId, event.session);
            } else {
                activeBoards.addLocalGlobalSession(event.target.featurePath, event.session);
            }
        });
    }, [machineId, activeBoards.addLocalGlobalSession, activeBoards.addLocalTaskSession]);

    const handleNewGlobalSession = React.useCallback(
        (feature: ActiveWorkspaceFeature) => {
            if (offline || readOnly || !canCreateProjectConversation()) return;
            pendingGlobal.current = null;
            setActionError(null);
            setExpandedProjects(v => ({ ...v, [feature.projectPath]: true }));
            setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
            setActiveCenterTab('chat');
            navigateSafe({ ...globalChatLocation(feature, undefined), draft: '1' });
        },
        [offline, readOnly, navigateSafe],
    );

    const handleNewTaskDraftSession = React.useCallback(
        (feature: ActiveWorkspaceFeature, task: GoalTask) => {
            if (offline || readOnly || !canCreateProjectConversation()) return;
            pendingGlobal.current = null;
            setActionError(null);
            setExpandedProjects(v => ({ ...v, [feature.projectPath]: true }));
            setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
            setActiveCenterTab('chat');
            navigateSafe({
                project: feature.projectPath,
                feature: feature.featurePath,
                task: task.id,
                conversation: undefined,
                author: undefined,
                draft: '1',
            });
        },
        [offline, readOnly, navigateSafe],
    );

    const stewardModalLoadSeqRef = React.useRef(0);
    const handleOpenStewardTemplates = React.useCallback(
        (feature: ActiveWorkspaceFeature) => {
            if (offline || readOnly || !canCreateProjectConversation()) return;
            const seq = ++stewardModalLoadSeqRef.current;
            setStewardModalError(null);
            setStewardModalProfileError(null);
            setStewardModalProfile(undefined);
            setStewardModalProfileLoading(true);
            setStewardModalFeature(feature);
            const owner = accountKey();
            const targetPath = feature.featurePath;
            void machineReadGoalStewardConfig(machineId, { scopePath: targetPath, language: getCurrentLanguage() }).then(res => {
                if (!aliveRef.current || seq !== stewardModalLoadSeqRef.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
                if (!res.success) {
                    setStewardModalProfileError(res.error);
                    return;
                }
                if (res.initialized) {
                    setStewardModalProfile({
                        name: res.profile.name,
                        templateId: res.profile.templateId,
                        defaultAgent: res.profile.defaultAgent,
                        engineeringPath: res.profile.engineeringPath,
                    });
                }
            }).catch(err => {
                if (!aliveRef.current || seq !== stewardModalLoadSeqRef.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
                setStewardModalProfileError(err instanceof Error ? err.message : t('projectGoals.sessionUnavailable'));
            }).finally(() => {
                if (aliveRef.current && seq === stewardModalLoadSeqRef.current) {
                    setStewardModalProfileLoading(false);
                }
            });
        },
        [offline, readOnly, machineId],
    );

    const handleLaunchStewardTemplate = React.useCallback(
        async (request: ProjectStewardLaunchRequest) => {
            const target = stewardModalFeature;
            if (!target || launchLockRef.current || actionBusy || offline || readOnly || !canCreateProjectConversation()) return;
            launchLockRef.current = true;
            setActionBusy(true);
            setActionError(null);
            setStewardModalError(null);
            const owner = accountKey();
            const epoch = navEpochRef.current;
            const startLocationKey = latestLocationKeyRef.current;
            const startFocusEpoch = focusEpochRef.current;
            const attemptKey = JSON.stringify([owner, machineId, target.featurePath, request.templateId, request.agent, request.botName ?? '', request.engineeringPath ?? '']);
            const activeAttempt = getOrCreateStewardAttempt(attemptKey, requestId);
            let settled = false;
            try {
                const res = await machineStartGoalAuthor(machineId, {
                    scopePath: target.featurePath,
                    requestId: activeAttempt.requestId,
                    agent: request.agent,
                    stewardTemplate: request.templateId,
                    ...(request.botName ? { botName: request.botName } : {}),
                    ...(request.engineeringPath ? { engineeringPath: request.engineeringPath } : {}),
                    language: getCurrentLanguage(),
                });
                // Always settle idempotency state BEFORE any UI/focus/location guard so a blur or navigation
                // mid-request can never drop a possibly-dispatched requestId on later retry.
                if (res.type === 'success') {
                    settleStewardAttempt(attemptKey, activeAttempt, 'success');
                    settled = true;
                } else {
                    const wasNotDispatched = res.type === 'error' && 'notDispatched' in res && res.notDispatched === true;
                    settleStewardAttempt(attemptKey, activeAttempt, wasNotDispatched ? 'notDispatched' : 'uncertain');
                    settled = true;
                    throw new Error(res.type === 'error' ? res.errorMessage : t('projectGoals.sessionUnavailable'));
                }
                if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
                const linked: GoalTaskSession = {
                    sessionId: res.sessionId,
                    title: target.title,
                    directory: target.featurePath,
                    updatedAt: Date.now(),
                    executed: true,
                };
                activeBoards.addLocalGlobalSession(target.featurePath, linked);
                const cacheKey = projectCacheKey('history', machineId, target.featurePath);
                const prev = readProjectCache(cacheKey, projectHistorySchema)?.value.sessions ?? [];
                writeProjectCache(cacheKey, { sessions: [linked, ...prev.filter(s => s.sessionId !== linked.sessionId)] });
                setStewardModalFeature(null);
                if (
                    !focusedRef.current
                    || focusEpochRef.current !== startFocusEpoch
                    || navEpochRef.current !== epoch
                    || latestLocationKeyRef.current !== startLocationKey
                ) {
                    return;
                }
                setExpandedProjects(v => ({ ...v, [target.projectPath]: true }));
                setExpandedFeatures(v => ({ ...v, [target.featurePath]: true }));
                setActiveCenterTab('chat');
                setRightOpen(true);
                setRightTab('steward');
                navigateSafe(globalChatLocation(target, res.sessionId));
            } catch (err) {
                if (!settled) {
                    settleStewardAttempt(attemptKey, activeAttempt, 'uncertain');
                }
                if (
                    aliveRef.current
                    && focusedRef.current
                    && focusEpochRef.current === startFocusEpoch
                    && accountRuntimeCurrent()
                    && accountKey() === owner
                    && navEpochRef.current === epoch
                    && latestLocationKeyRef.current === startLocationKey
                ) {
                    setStewardModalError(err instanceof Error ? err.message : String(err));
                }
            } finally {
                launchLockRef.current = false;
                if (aliveRef.current) setActionBusy(false);
            }
        },
        [stewardModalFeature, actionBusy, offline, readOnly, machineId, activeBoards.addLocalGlobalSession, navigateSafe, focusedRef, focusEpochRef],
    );

    const handleStartTaskSession = React.useCallback(
        async (feature: ActiveWorkspaceFeature, task: GoalTask, mode: 'chat' | 'execute', forceNew = false) => {
            if (launchLockRef.current || actionBusy || offline || (readOnly && mode !== 'chat')) return;
            if (mode === 'chat' && !canCreateProjectConversation()) return;
            launchLockRef.current = true;
            setActionBusy(true);
            setActionError(null);
            const owner = accountKey();
            const epoch = navEpochRef.current;
            const dir = taskDirectoryPath(task);
            const board = activeBoards.boards[feature.featurePath];
            const key = taskHistoryKey(feature.featurePath, task.id);
            const cacheKey = projectCacheKey('history', machineId, feature.featurePath, task.id);
            const known = buildTaskTreeSessions(
                board?.sessions[task.id] ?? [],
                activeBoards.taskHistories[key] ?? [],
                storage.getState().sessions,
                storage.getState().unreadSessionIds,
                connected,
                { machineId, featurePath: feature.featurePath, taskId: task.id, directory: dir },
            );

            if (mode === 'execute') markProjectTaskExecutionAttempt(machineId, task);
            try {
                const reqId = requestId();
                const result =
                    mode === 'chat'
                        ? await openProjectGoalConversation(machineId, feature.featurePath, task, reqId, props.agent, known, forceNew)
                        : null;
                const sessionId =
                    result?.session.sessionId ?? (await launchProjectGoalTask(machineId, feature.featurePath, task, 'execute', reqId, props.agent));
                if (!aliveRef.current || accountKey() !== owner) return;
                const linked: GoalTaskSession = result?.session ?? {
                    sessionId,
                    title: task.title,
                    directory: dir,
                    updatedAt: Date.now(),
                    executed: mode === 'execute',
                };
                activeBoards.addLocalTaskSession(feature.featurePath, task.id, linked);
                writeProjectCache(cacheKey, { sessions: [linked, ...known.filter(s => s.sessionId !== sessionId)].slice(0, 1000) });
                if (mode === 'execute') void activeBoards.refreshFeature(feature.featurePath);
                if (navEpochRef.current !== epoch) return;
                setExpandedProjects(v => ({ ...v, [feature.projectPath]: true }));
                setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
                navigateSafe({ project: feature.projectPath, feature: feature.featurePath, task: task.id, conversation: sessionId });
            } catch (err) {
                if (mode === 'execute') {
                    if (err instanceof ProjectGoalLaunchError && err.notDispatched) {
                        clearUndispatchedProjectTaskAttempt(machineId, task);
                    } else {
                        void activeBoards.refreshFeature(feature.featurePath);
                        if (aliveRef.current && accountKey() === owner) {
                            setActionError(t('projectGoals.executionUncertain'));
                        }
                        return;
                    }
                }
                if (aliveRef.current && accountKey() === owner) setActionError(err instanceof Error ? err.message : String(err));
            } finally {
                launchLockRef.current = false;
                if (aliveRef.current) setActionBusy(false);
            }
        },
        [actionBusy, offline, readOnly, machineId, props.agent, activeBoards, connected, navigateSafe],
    );

    const handleSelectTask = React.useCallback(
        (feature: ActiveWorkspaceFeature, task: GoalTask) => {
            setActionError(null);
            const key = taskHistoryKey(feature.featurePath, task.id);
            setExpandedProjects(v => ({ ...v, [feature.projectPath]: true }));
            setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
            const board = activeBoards.boards[feature.featurePath];
            const dir = taskDirectoryPath(task);
            const rows = buildTaskTreeSessions(
                board?.sessions[task.id] ?? [],
                activeBoards.taskHistories[key] ?? [],
                storage.getState().sessions,
                storage.getState().unreadSessionIds,
                connected,
                { machineId, featurePath: feature.featurePath, taskId: task.id, directory: dir },
            );
            navigateSafe({
                project: feature.projectPath,
                feature: feature.featurePath,
                task: task.id,
                conversation: rows[0]?.sessionId,
            });
            // If no local/cached session was found yet, fetch paginated task history and auto-select the latest historical session.
            if (!rows[0] && !offline) {
                const owner = accountKey();
                const epoch = navEpochRef.current;
                void activeBoards.ensureTaskHistory(feature.featurePath, task.id).then(fetched => {
                    if (!aliveRef.current || accountKey() !== owner || navEpochRef.current !== epoch) return;
                    const resolved = buildTaskTreeSessions(
                        fetched,
                        [],
                        storage.getState().sessions,
                        storage.getState().unreadSessionIds,
                        connected,
                        { machineId, featurePath: feature.featurePath, taskId: task.id, directory: dir },
                    );
                    if (resolved[0]?.sessionId) {
                        navigateSafe({
                            project: feature.projectPath,
                            feature: feature.featurePath,
                            task: task.id,
                            conversation: resolved[0].sessionId,
                        });
                    }
                });
            }
        },
        [activeBoards, machineId, connected, offline, navigateSafe],
    );

    const handleSelectSession = React.useCallback(
        (feature: ActiveWorkspaceFeature, task: GoalTask, sessionId: string) => {
            setActionError(null);
            setExpandedProjects(v => ({ ...v, [feature.projectPath]: true }));
            setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
            setActiveCenterTab('chat');
            navigateSafe({
                project: feature.projectPath,
                feature: feature.featurePath,
                task: task.id,
                conversation: sessionId,
            });
        },
        [navigateSafe],
    );

    const pendingGlobal = React.useRef<{ path: string; epoch: number; from?: string } | null>(null);
    const handleSelectGlobal = React.useCallback(
        (feature: ActiveWorkspaceFeature, sessionId?: string) => {
            setActionError(null);
            setExpandedProjects(v => ({ ...v, [feature.projectPath]: true }));
            setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
            setActiveCenterTab('chat');
            navigateSafe(globalChatLocation(feature, sessionId));
            // Expansion owns the history request. A second request here used to
            // race the expansion and could leave the newly opened scope blank.
            pendingGlobal.current = !sessionId && !offline && !readOnly
                ? { path: feature.featurePath, epoch: navEpochRef.current, from: locationKey }
                : null;
        },
        [navigateSafe, offline, readOnly, locationKey],
    );

    const handleToggleProject = React.useCallback((pp: string) => {
        setExpandedProjects(prev => ({ ...prev, [pp]: !prev[pp] }));
    }, []);
    const handleToggleFeature = React.useCallback((fp: string) => {
        setExpandedFeatures(prev => ({ ...prev, [fp]: !prev[fp] }));
    }, []);
    const handleOpenLibrary = React.useCallback(() => {
        setActiveMenu(null);
        setManageError(null);
        setLibraryInitialTab('all');
        onLibraryOpenChange(true);
    }, [onLibraryOpenChange]);
    const handleOpenTrash = React.useCallback(() => {
        setActiveMenu(null);
        setManageError(null);
        setLibraryInitialTab('trash');
        onLibraryOpenChange(true);
    }, [onLibraryOpenChange]);
    const handleCollapseLeft = React.useCallback(() => handleManualLeftOpen(false), [handleManualLeftOpen]);
    const handleNewGlobalFromTree = React.useCallback((feature: ActiveWorkspaceFeature) => { handleNewGlobalSession(feature); }, [handleNewGlobalSession]);
    const handleNewTaskFromTree = React.useCallback((feature: ActiveWorkspaceFeature, task: GoalTask) => {
        if (readOnly) void handleStartTaskSession(feature, task, 'chat', true);
        else handleNewTaskDraftSession(feature, task);
    }, [readOnly, handleStartTaskSession, handleNewTaskDraftSession]);
    const handleExecTaskFromTree = React.useCallback((feature: ActiveWorkspaceFeature, task: GoalTask) => { void handleStartTaskSession(feature, task, 'execute', true); }, [handleStartTaskSession]);

    const menuDismissedAtRef = React.useRef(0);
    const closeActiveMenu = React.useCallback(() => {
        menuDismissedAtRef.current = Date.now();
        setActiveMenu(null);
    }, []);
    const openOrToggleMenu = React.useCallback((next: AnchoredMenuState) => {
        setActiveMenu(prev => (prev?.key === next.key ? null : next));
    }, []);

    const handleOpenCreateProjectDialog = React.useCallback(() => {
        if (readOnly || offline || !machineId) return;
        setActiveMenu(null);
        onLibraryOpenChange(false);
        setManageError(null);
        setFormDialog({
            mode: 'create',
            kind: 'project',
            parentTrail: [],
            existingSiblingTitles: projects.map(p => p.title),
        });
    }, [readOnly, offline, machineId, projects, onLibraryOpenChange]);

    const resolveLiveSessionForAction = React.useCallback(async (sessionId: string) => {
        let live = storage.getState().sessions[sessionId];
        if (!live) {
            const hydrated = await ensureSessionHydratedWithRetry(sessionId).catch(() => false);
            if (hydrated) live = storage.getState().sessions[sessionId];
        }
        if (!live) throw new Error(t('session.conversationActionUnavailable'));
        return live;
    }, []);

    const handleArchiveTreeSession = React.useCallback(async (sess: TreeSessionRow) => {
        if (manageBusy || offline || readOnly) return;
        const owner = accountKey();
        setManageBusy(true);
        setActionError(null);
        try {
            const live = await resolveLiveSessionForAction(sess.sessionId);
            await bulkArchiveSessions([live]);
            await sync.refreshSessions().catch(() => undefined);
            if (!aliveRef.current || accountKey() !== owner) return;
            await activeBoards.refreshAll();
            if (selectedSessionId === sess.sessionId) {
                navigateSafe({ conversation: undefined, author: undefined });
            }
        } catch (err) {
            if (aliveRef.current && accountKey() === owner) {
                setActionError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            if (aliveRef.current && accountKey() === owner) setManageBusy(false);
        }
    }, [manageBusy, offline, readOnly, resolveLiveSessionForAction, activeBoards, selectedSessionId, navigateSafe]);

    const handleDeleteTreeSession = React.useCallback(async (sess: TreeSessionRow) => {
        if (manageBusy || offline || readOnly) return;
        const owner = accountKey();
        const confirmed = await Modal.confirm(
            t('sessionInfo.deleteSession'),
            t('sessionInfo.deleteSessionWarning'),
        );
        if (!confirmed || !aliveRef.current || accountKey() !== owner) return;
        setManageBusy(true);
        setActionError(null);
        try {
            const live = await resolveLiveSessionForAction(sess.sessionId);
            await bulkDeleteSessions([live]);
            removeProjectSessionFromCache(sess.sessionId);
            await sync.refreshSessions().catch(() => undefined);
            if (!aliveRef.current || accountKey() !== owner) return;
            await activeBoards.refreshAll();
            if (selectedSessionId === sess.sessionId) {
                navigateSafe({ conversation: undefined, author: undefined });
            }
        } catch (err) {
            if (aliveRef.current && accountKey() === owner) {
                setActionError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            if (aliveRef.current && accountKey() === owner) setManageBusy(false);
        }
    }, [manageBusy, offline, readOnly, resolveLiveSessionForAction, activeBoards, selectedSessionId, navigateSafe]);

    const computeProjectCounts = React.useCallback((projectPath: string): GoalManagedCounts | undefined => {
        const raw = projects.find(p => normalizeArchivePath(p.projectPath) === normalizeArchivePath(projectPath));
        if (!raw) return undefined;
        let tasks = activeBoards.boards[raw.projectPath]?.snapshot.tasks.length ?? 0;
        for (const f of raw.features) {
            tasks += activeBoards.boards[f.featurePath]?.snapshot.tasks.length ?? 0;
        }
        const features = raw.features.length;
        if (!features && !tasks) return undefined;
        return { features, tasks };
    }, [projects, activeBoards.boards]);

    const handleOpenProjectMenu = React.useCallback(
        (group: WorkspaceProjectGroup, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => {
            const raw = projects.find(p => normalizeArchivePath(p.projectPath) === normalizeArchivePath(group.projectPath));
            const inWorkspace = activeProjectPaths.has(normalizeArchivePath(group.projectPath));
            const projectObj: GoalProject = raw ?? {
                projectPath: group.projectPath,
                title: group.title,
                summary: group.summary,
                features: [],
            };
            const directBoardTasks = activeBoards.boards[group.projectPath]?.snapshot.tasks ?? [];
            const items: ActionMenuItem[] = [
                {
                    type: 'item',
                    id: 'toggle-goal-tree',
                    label: group.showGoalTree ? copy.goalTasksToggleOff : copy.goalTasksToggleOn,
                    icon: group.showGoalTree ? 'eye-off-outline' : 'git-branch-outline',
                    testID: 'menu-action-toggle-goal-tree',
                    onPress: () => handleToggleProjectGoalTree(projectObj, group.showGoalTree),
                },
                {
                    type: 'item',
                    id: 'project-steward',
                    label: copy.stewardTemplates,
                    icon: 'sparkles-outline',
                    testID: 'menu-action-project-steward',
                    onPress: () => handleOpenStewardTemplates(group.projectScope),
                },
                { type: 'divider', id: 'div-goal' },
                {
                    type: 'item',
                    id: 'new-feature',
                    label: copy.newFeature,
                    icon: 'folder-open-outline',
                    testID: 'menu-action-new-feature',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'create',
                            kind: 'feature',
                            parentPath: group.projectPath,
                            parentTrail: [{ kind: 'project', title: group.title, path: group.projectPath }],
                            existingSiblingTitles: (raw?.features ?? []).map(f => f.title),
                        });
                    },
                },
                ...(group.features.length === 0 ? [{
                    type: 'item' as const,
                    id: 'new-direct-task',
                    label: copy.newTask,
                    icon: 'add-circle-outline' as const,
                    testID: 'menu-action-new-task',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'create',
                            kind: 'task',
                            parentPath: group.projectPath,
                            parentTrail: [{ kind: 'project', title: group.title, path: group.projectPath }],
                            existingSiblingTitles: directBoardTasks.map(item => item.title),
                        });
                    },
                }] : []),
                {
                    type: 'item',
                    id: 'new-project-chat',
                    label: `${copy.newShort}${copy.projectChat}`,
                    icon: 'chatbubble-outline',
                    testID: 'menu-action-new-project-chat',
                    onPress: () => { void handleNewGlobalSession(group.projectScope); },
                },
                { type: 'divider', id: 'div-1' },
                {
                    type: 'item',
                    id: 'rename',
                    label: copy.rename,
                    icon: 'pencil-outline',
                    testID: 'menu-action-rename',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'rename',
                            kind: 'project',
                            targetPath: group.projectPath,
                            initialTitle: group.title,
                            parentTrail: [],
                            existingSiblingTitles: projects
                                .filter(p => normalizeArchivePath(p.projectPath) !== normalizeArchivePath(group.projectPath))
                                .map(p => p.title),
                        });
                    },
                },
                { type: 'divider', id: 'div-2' },
                {
                    type: 'item',
                    id: 'toggle-workspace',
                    label: inWorkspace ? copy.unpinFromWorkspace : copy.pinToWorkspace,
                    icon: inWorkspace ? 'remove-circle-outline' : 'add-circle-outline',
                    testID: 'menu-action-toggle-workspace',
                    onPress: () => handleToggleProjectVisibility(projectObj, inWorkspace),
                },
                {
                    type: 'item',
                    id: 'archive',
                    label: copy.archiveProject,
                    icon: 'archive-outline',
                    testID: 'menu-action-archive',
                    onPress: () => {
                        setManageError(null);
                        setConfirmDialog({
                            action: 'archive',
                            kind: 'project',
                            title: group.title,
                            parentLabel: copy.topLevelProject,
                            targetPath: group.projectPath,
                            summary: computeProjectCounts(group.projectPath),
                        });
                    },
                },
                {
                    type: 'item',
                    id: 'delete',
                    label: copy.deleteProject,
                    icon: 'trash-outline',
                    destructive: true,
                    testID: 'menu-action-delete',
                    onPress: () => {
                        setManageError(null);
                        setConfirmDialog({
                            action: 'delete',
                            kind: 'project',
                            title: group.title,
                            parentLabel: copy.topLevelProject,
                            targetPath: group.projectPath,
                            summary: computeProjectCounts(group.projectPath),
                        });
                    },
                },
            ];
            openOrToggleMenu({
                key: `project:${group.projectPath}`,
                captionKind: copy.kindProject,
                captionTitle: group.title,
                anchor,
                triggerElement: triggerEl,
                align: 'beside',
                items,
            });
        },
        [projects, activeBoards.boards, activeProjectPaths, copy, handleToggleProjectGoalTree, handleOpenStewardTemplates, handleNewGlobalSession, handleToggleProjectVisibility, computeProjectCounts, openOrToggleMenu],
    );

    const handleOpenFeatureMenu = React.useCallback(
        (feature: ActiveWorkspaceFeature, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => {
            const parentProject = projects.find(p => normalizeArchivePath(p.projectPath) === normalizeArchivePath(feature.projectPath));
            const featureBoard = activeBoards.boards[feature.featurePath];
            const featureTasks = featureBoard?.snapshot.tasks ?? [];
            const moveOptions = projects
                .filter(p => normalizeArchivePath(p.projectPath) !== normalizeArchivePath(feature.projectPath))
                .map(p => ({
                    path: p.projectPath,
                    label: p.title,
                    trail: [{ kind: 'project' as const, title: p.title, path: p.projectPath }],
                }));
            const items: ActionMenuItem[] = [
                {
                    type: 'item',
                    id: 'new-task',
                    label: copy.newTask,
                    icon: 'add-circle-outline',
                    testID: 'menu-action-new-task',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'create',
                            kind: 'task',
                            parentPath: feature.featurePath,
                            parentTrail: [
                                { kind: 'project', title: feature.projectTitle, path: feature.projectPath },
                                { kind: 'feature', title: feature.title, path: feature.featurePath },
                            ],
                            existingSiblingTitles: featureTasks.map(item => item.title),
                        });
                    },
                },
                {
                    type: 'item',
                    id: 'new-feature-chat',
                    label: `${copy.newShort}${copy.featureChat}`,
                    icon: 'chatbubble-outline',
                    testID: 'menu-action-new-feature-chat',
                    onPress: () => { void handleNewGlobalSession(feature); },
                },
                { type: 'divider', id: 'div-1' },
                {
                    type: 'item',
                    id: 'rename',
                    label: copy.rename,
                    icon: 'pencil-outline',
                    testID: 'menu-action-rename',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'rename',
                            kind: 'feature',
                            targetPath: feature.featurePath,
                            initialTitle: feature.title,
                            parentTrail: [{ kind: 'project', title: feature.projectTitle, path: feature.projectPath }],
                            existingSiblingTitles: (parentProject?.features ?? [])
                                .filter(f => normalizeArchivePath(f.featurePath) !== normalizeArchivePath(feature.featurePath))
                                .map(f => f.title),
                        });
                    },
                },
                {
                    type: 'item',
                    id: 'move',
                    label: copy.moveToProject,
                    icon: 'swap-horizontal-outline',
                    testID: 'menu-action-move',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'move',
                            kind: 'feature',
                            targetPath: feature.featurePath,
                            title: feature.title,
                            currentLocationLabel: feature.projectTitle,
                            options: moveOptions,
                        });
                    },
                },
                { type: 'divider', id: 'div-2' },
                {
                    type: 'item',
                    id: 'archive',
                    label: copy.archiveFeature,
                    icon: 'archive-outline',
                    testID: 'menu-action-archive',
                    onPress: () => {
                        setManageError(null);
                        setConfirmDialog({
                            action: 'archive',
                            kind: 'feature',
                            title: feature.title,
                            parentLabel: feature.projectTitle,
                            targetPath: feature.featurePath,
                            summary: featureTasks.length ? { features: 0, tasks: featureTasks.length } : undefined,
                        });
                    },
                },
                {
                    type: 'item',
                    id: 'delete',
                    label: copy.deleteFeature,
                    icon: 'trash-outline',
                    destructive: true,
                    testID: 'menu-action-delete',
                    onPress: () => {
                        setManageError(null);
                        setConfirmDialog({
                            action: 'delete',
                            kind: 'feature',
                            title: feature.title,
                            parentLabel: feature.projectTitle,
                            targetPath: feature.featurePath,
                            summary: featureTasks.length ? { features: 0, tasks: featureTasks.length } : undefined,
                        });
                    },
                },
            ];
            openOrToggleMenu({
                key: `feature:${feature.featurePath}`,
                captionKind: copy.kindFeature,
                captionTitle: feature.title,
                anchor,
                triggerElement: triggerEl,
                align: 'beside',
                items,
            });
        },
        [projects, activeBoards.boards, copy, handleNewGlobalSession, openOrToggleMenu],
    );

    const handleOpenTaskMenu = React.useCallback(
        (feature: ActiveWorkspaceFeature, task: GoalTask, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => {
            const featureBoard = activeBoards.boards[feature.featurePath];
            const siblingTasks = (featureBoard?.snapshot.tasks ?? []).filter(item => item.id !== task.id);
            const parentTrail: Array<{ kind: 'project' | 'feature'; title: string; path: string }> = feature.isDirect
                ? [{ kind: 'project', title: feature.projectTitle, path: feature.projectPath }]
                : [
                    { kind: 'project', title: feature.projectTitle, path: feature.projectPath },
                    { kind: 'feature', title: feature.title, path: feature.featurePath },
                ];
            const moveOptions: Array<{ path: string; label: string; trail: Array<{ kind: 'project' | 'feature'; title: string; path: string }> }> = [];
            for (const proj of projects) {
                for (const sub of proj.features) {
                    if (normalizeArchivePath(sub.featurePath) === normalizeArchivePath(feature.featurePath)) continue;
                    moveOptions.push({
                        path: sub.featurePath,
                        label: `${proj.title} / ${sub.title}`,
                        trail: [
                            { kind: 'project', title: proj.title, path: proj.projectPath },
                            { kind: 'feature', title: sub.title, path: sub.featurePath },
                        ],
                    });
                }
                if (proj.direct && normalizeArchivePath(proj.direct.featurePath) !== normalizeArchivePath(feature.featurePath)) {
                    moveOptions.push({
                        path: proj.direct.featurePath,
                        label: proj.title,
                        trail: [{ kind: 'project', title: proj.title, path: proj.projectPath }],
                    });
                }
            }
            const taskDir = taskDirectoryPath(task);
            const items: ActionMenuItem[] = [
                {
                    type: 'item',
                    id: 'new-task-session',
                    label: copy.newSession,
                    icon: 'chatbubble-outline',
                    testID: 'menu-action-new-task-session',
                    onPress: () => {
                        if (readOnly) void handleStartTaskSession(feature, task, 'chat', true);
                        else handleNewTaskDraftSession(feature, task);
                    },
                },
                { type: 'divider', id: 'div-1' },
                {
                    type: 'item',
                    id: 'edit-task',
                    label: copy.editTask,
                    icon: 'pencil-outline',
                    testID: 'menu-action-edit-task',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'rename',
                            kind: 'task',
                            targetPath: taskDir,
                            taskId: task.id,
                            initialTitle: task.title,
                            initialSummary: task.goal,
                            initialStatus: task.status,
                            parentTrail,
                            existingSiblingTitles: siblingTasks.map(item => item.title),
                        });
                    },
                },
                {
                    type: 'item',
                    id: 'move-task',
                    label: copy.moveToFeature,
                    icon: 'swap-horizontal-outline',
                    testID: 'menu-action-move',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'move',
                            kind: 'task',
                            targetPath: taskDir,
                            taskId: task.id,
                            title: task.title,
                            currentLocationLabel: feature.isDirect ? feature.projectTitle : `${feature.projectTitle} / ${feature.title}`,
                            options: moveOptions,
                        });
                    },
                },
                { type: 'divider', id: 'div-2' },
                {
                    type: 'item',
                    id: 'archive-task',
                    label: copy.archiveTask,
                    icon: 'archive-outline',
                    testID: 'menu-action-archive',
                    onPress: () => {
                        setManageError(null);
                        setConfirmDialog({
                            action: 'archive',
                            kind: 'task',
                            title: task.title,
                            parentLabel: feature.isDirect ? feature.projectTitle : `${feature.projectTitle} / ${feature.title}`,
                            targetPath: taskDir,
                            featurePath: feature.featurePath,
                            taskId: task.id,
                        });
                    },
                },
                {
                    type: 'item',
                    id: 'delete-task',
                    label: copy.deleteTask,
                    icon: 'trash-outline',
                    destructive: true,
                    testID: 'menu-action-delete',
                    onPress: () => {
                        setManageError(null);
                        setConfirmDialog({
                            action: 'delete',
                            kind: 'task',
                            title: task.title,
                            parentLabel: feature.isDirect ? feature.projectTitle : `${feature.projectTitle} / ${feature.title}`,
                            targetPath: taskDir,
                            featurePath: feature.featurePath,
                            taskId: task.id,
                        });
                    },
                },
            ];
            openOrToggleMenu({
                key: `task:${feature.featurePath}:${task.id}`,
                captionKind: copy.kindTask,
                captionTitle: task.title,
                anchor,
                triggerElement: triggerEl,
                align: 'beside',
                items,
            });
        },
        [projects, activeBoards.boards, copy, readOnly, handleStartTaskSession, handleNewTaskDraftSession, openOrToggleMenu],
    );

    const handleOpenSessionMenu = React.useCallback(
        (sess: TreeSessionRow, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => {
            const items: ActionMenuItem[] = [
                {
                    type: 'item',
                    id: 'rename-session',
                    label: copy.rename,
                    icon: 'pencil-outline',
                    testID: 'menu-action-rename-session',
                    onPress: () => {
                        setManageError(null);
                        setFormDialog({
                            mode: 'rename',
                            kind: 'session',
                            targetPath: sess.directory,
                            sessionId: sess.sessionId,
                            initialTitle: sess.displayTitle,
                            parentTrail: [],
                            existingSiblingTitles: [],
                        });
                    },
                },
                { type: 'divider', id: 'div-1' },
                {
                    type: 'item',
                    id: 'archive-session',
                    label: copy.archiveSession,
                    icon: 'archive-outline',
                    testID: 'menu-action-archive-session',
                    onPress: () => { void handleArchiveTreeSession(sess); },
                },
                {
                    type: 'item',
                    id: 'delete-session',
                    label: copy.deleteSession,
                    icon: 'trash-outline',
                    destructive: true,
                    testID: 'menu-action-delete-session',
                    onPress: () => { void handleDeleteTreeSession(sess); },
                },
            ];
            openOrToggleMenu({
                key: `session:${sess.sessionId}`,
                captionKind: copy.kindSession,
                captionTitle: sess.displayTitle,
                anchor,
                triggerElement: triggerEl,
                align: 'beside',
                items,
            });
        },
        [copy, handleArchiveTreeSession, handleDeleteTreeSession, openOrToggleMenu],
    );

    const ensureProjectVisibleInWorkspace = React.useCallback((projectPath: string, title?: string) => {
        const hasExplicitPins = allFeatures.some(item => item.pinned && !item.archived);
        const normTarget = normalizeArchivePath(projectPath);
        if (!hasExplicitPins && projectGroups.length >= TREE_DEFAULT_FALLBACK_ACTIVE_COUNT) {
            for (const group of projectGroups) {
                if (group.ephemeral || normalizeArchivePath(group.projectPath) === normTarget) continue;
                updateLibraryItem(
                    machineId,
                    'project',
                    group.projectPath,
                    { favorite: true, hiddenFromWorkspace: false, title: group.title, state: 'active' },
                    libraryOwner,
                );
            }
            updateLibraryItem(
                machineId,
                'project',
                projectPath,
                { favorite: true, hiddenFromWorkspace: false, ...(title ? { title } : {}), state: 'active' },
                libraryOwner,
            );
            return;
        }
        if (hasExplicitPins) {
            updateLibraryItem(
                machineId,
                'project',
                projectPath,
                { favorite: true, hiddenFromWorkspace: false, ...(title ? { title } : {}), state: 'active' },
                libraryOwner,
            );
            return;
        }
        const wasHidden = libraryItems.some(
            item => item.kind === 'project' && normalizeArchivePath(item.projectPath) === normTarget && item.hiddenFromWorkspace,
        );
        if (wasHidden) {
            updateLibraryItem(
                machineId,
                'project',
                projectPath,
                { favorite: false, hiddenFromWorkspace: false, ...(title ? { title } : {}), state: 'active' },
                libraryOwner,
            );
        }
    }, [allFeatures, projectGroups, libraryItems, machineId, libraryOwner]);

    const handleRestoreEntry = React.useCallback(async (source: 'archive' | 'trash', id: string) => {
        if (manageLockRef.current || manageBusy || offline || readOnly || !machineId) return;
        const owner = accountKey();
        manageLockRef.current = true;
        setManageBusy(true);
        setManageError(null);
        setActionError(null);
        try {
            const res = await restoreGoalItem(machineId, { source, entryId: id });
            if (!aliveRef.current || accountKey() !== owner) return;
            if (res.projectPath) {
                setExpandedProjects(v => ({ ...v, [res.projectPath!]: true }));
                ensureProjectVisibleInWorkspace(res.projectPath, res.kind === 'project' ? res.title : undefined);
                if (res.kind === 'feature' || res.kind === 'task') {
                    try {
                        updateLibraryItem(machineId, 'project', res.projectPath, { showGoalTree: true }, libraryOwner);
                    } catch {
                        // Ignore local preference write failure after successful restore.
                    }
                }
            }
            if (res.featurePath) {
                setExpandedFeatures(v => ({ ...v, [res.featurePath!]: true }));
            }
            manageLockRef.current = false;
            setManageBusy(false);
            const refreshCatalog = props.onRefreshCatalog ?? props.onRefresh;
            void Promise.all([refreshCatalog(), activeBoards.refreshAll(), refreshArchiveState(true)]).catch(() => undefined);
        } catch (err) {
            if (aliveRef.current && accountKey() === owner) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            manageLockRef.current = false;
            if (aliveRef.current && accountKey() === owner) setManageBusy(false);
        }
    }, [manageBusy, offline, readOnly, machineId, libraryOwner, ensureProjectVisibleInWorkspace, props, activeBoards, refreshArchiveState]);

    const handleOpenArchiveItemMenu = React.useCallback(
        (entry: GoalArchiveEntry, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => {
            const items: ActionMenuItem[] = [
                {
                    type: 'item',
                    id: 'restore',
                    label: copy.restore,
                    icon: 'refresh-outline',
                    disabled: !!entry.restoreBlocked,
                    testID: `menu-archive-restore-${entry.id}`,
                    onPress: () => { void handleRestoreEntry('archive', entry.id); },
                },
                ...(entry.restoreBlocked ? [{ type: 'note' as const, id: 'blocked-note', text: copy.restoreBlockedHint }] : []),
                { type: 'divider', id: 'div-1' },
                {
                    type: 'item',
                    id: 'move-to-trash',
                    label: copy.moveToTrashAction,
                    icon: 'trash-outline',
                    destructive: true,
                    testID: `menu-archive-trash-${entry.id}`,
                    onPress: () => {
                        setManageError(null);
                        onLibraryOpenChange(false);
                        setConfirmDialog({
                            action: 'delete',
                            kind: entry.kind,
                            title: entry.title,
                            parentLabel: entry.parentTitle || copy.topLevelProject,
                            archiveId: entry.id,
                            summary: entry.summary,
                            returnToLibraryTab: 'archived',
                        });
                    },
                },
            ];
            openOrToggleMenu({
                key: `archive:${entry.id}`,
                anchor,
                triggerElement: triggerEl,
                align: 'right',
                items,
            });
        },
        [copy, handleRestoreEntry, onLibraryOpenChange, openOrToggleMenu],
    );

    const handleOpenTrashItemMenu = React.useCallback(
        (entry: GoalTrashEntry, anchor: ActionMenuRect, triggerEl: HTMLElement | null) => {
            const items: ActionMenuItem[] = [
                {
                    type: 'item',
                    id: 'restore',
                    label: copy.restore,
                    icon: 'refresh-outline',
                    disabled: !!entry.restoreBlocked,
                    testID: `menu-trash-restore-${entry.id}`,
                    onPress: () => { void handleRestoreEntry('trash', entry.id); },
                },
                ...(entry.restoreBlocked ? [{ type: 'note' as const, id: 'blocked-note', text: copy.restoreBlockedHint }] : []),
                { type: 'divider', id: 'div-1' },
                {
                    type: 'item',
                    id: 'purge',
                    label: copy.purgeAction,
                    icon: 'trash-outline',
                    destructive: true,
                    testID: `menu-trash-purge-${entry.id}`,
                    onPress: () => {
                        setManageError(null);
                        onLibraryOpenChange(false);
                        setConfirmDialog({
                            action: 'purge',
                            kind: entry.kind,
                            title: entry.title,
                            parentLabel: entry.parentTitle || copy.topLevelProject,
                            trashId: entry.id,
                            summary: entry.summary,
                            returnToLibraryTab: 'trash',
                        });
                    },
                },
            ];
            openOrToggleMenu({
                key: `trash:${entry.id}`,
                anchor,
                triggerElement: triggerEl,
                align: 'right',
                items,
            });
        },
        [copy, handleRestoreEntry, onLibraryOpenChange, openOrToggleMenu],
    );

    const handleRequestEmptyTrash = React.useCallback(() => {
        if (archiveState.trashed.length === 0 || readOnly || offline) return;
        setActiveMenu(null);
        setManageError(null);
        onLibraryOpenChange(false);
        const totalFeatures = archiveState.trashed.reduce((sum, item) => sum + (item.summary?.features ?? 0), 0);
        const totalTasks = archiveState.trashed.reduce((sum, item) => sum + (item.summary?.tasks ?? 0), 0);
        setConfirmDialog({
            action: 'emptyTrash',
            count: archiveState.trashed.length,
            summary: totalFeatures || totalTasks ? { features: totalFeatures, tasks: totalTasks } : undefined,
            returnToLibraryTab: 'trash',
        });
    }, [archiveState.trashed, readOnly, offline, onLibraryOpenChange]);

    const clearLibraryFavoritesForPaths = React.useCallback((rawPaths: Array<string | undefined>) => {
        const targets = rawPaths
            .filter((p): p is string => typeof p === 'string' && p.length > 0)
            .map(normalizeArchivePath)
            .filter(Boolean);
        if (!targets.length || !machineId) return;
        const currentItems = readLibraryItems(machineId);
        for (const item of currentItems) {
            if (!item.favorite && !item.showGoalTree) continue;
            const normItem = normalizeArchivePath(item.projectPath);
            const normParent = item.parentProjectPath ? normalizeArchivePath(item.parentProjectPath) : '';
            const matches = targets.some(
                target =>
                    normItem === target
                    || normItem.startsWith(`${target}/`)
                    || (normParent && (normParent === target || normParent.startsWith(`${target}/`))),
            );
            if (matches) {
                try {
                    updateLibraryItem(
                        machineId,
                        item.kind,
                        item.projectPath,
                        { favorite: false, ...(item.showGoalTree ? { showGoalTree: false } : {}), state: 'active' },
                        libraryOwner,
                    );
                } catch {
                    // Ignore if account switched concurrently.
                }
            }
        }
    }, [machineId, libraryOwner]);

    const handleSubmitCreate = React.useCallback(async (payload: {
        kind: GoalManagedKind;
        parentPath?: string;
        title: string;
        summary?: string;
        status?: 'pending' | 'running' | 'review' | 'done' | 'blocked';
    }) => {
        if (manageLockRef.current || manageBusy || offline || readOnly || !machineId) return;
        const owner = accountKey();
        manageLockRef.current = true;
        setManageBusy(true);
        setManageError(null);
        try {
            const res = await createGoalItem(machineId, payload);
            if (!aliveRef.current || accountKey() !== owner) return;
            setFormDialog(null);
            const hasExplicitPins = allFeatures.some(item => item.pinned && !item.archived);
            const resolvedTitle = res.title || payload.title;
            const createdSeq = ++optimisticSeqRef.current;
            if (payload.kind === 'project' && res.projectPath) {
                const isDirect = !res.featurePath || normalizeArchivePath(res.featurePath) === normalizeArchivePath(res.projectPath);
                const optimisticProj: GoalProject = {
                    projectPath: res.projectPath,
                    title: resolvedTitle,
                    ...(payload.summary ? { summary: payload.summary } : {}),
                    features: [],
                    ...(isDirect
                        ? {
                              direct: {
                                  featurePath: res.projectPath,
                                  title: resolvedTitle,
                                  ...(payload.summary ? { summary: payload.summary } : {}),
                              },
                          }
                        : {}),
                };
                setOptimisticProjects(prev => [
                    ...prev.filter(entry => normalizeArchivePath(entry.project.projectPath) !== normalizeArchivePath(res.projectPath)),
                    { project: optimisticProj, seq: createdSeq },
                ]);
                ensureProjectVisibleInWorkspace(res.projectPath, resolvedTitle);
                setExpandedProjects(v => ({ ...v, [res.projectPath]: true }));
                if (res.featurePath) setExpandedFeatures(v => ({ ...v, [res.featurePath!]: true }));
                requestReveal(`tree-project-row-${res.projectPath}`);
                navigateSafe({ project: res.projectPath, feature: res.featurePath ?? res.projectPath, task: undefined, conversation: undefined });
            } else if (payload.kind === 'feature' && res.featurePath) {
                if (res.projectPath) {
                    const projKey = normalizeArchivePath(res.projectPath);
                    setOptimisticFeaturesByProject(prev => {
                        const existing = prev[projKey] ?? [];
                        const normNew = normalizeArchivePath(res.featurePath!);
                        const nextList = [
                            ...existing.filter(entry => normalizeArchivePath(entry.feature.featurePath) !== normNew),
                            {
                                feature: { featurePath: res.featurePath!, title: resolvedTitle, ...(payload.summary ? { summary: payload.summary } : {}) },
                                seq: createdSeq,
                            },
                        ];
                        return { ...prev, [projKey]: nextList };
                    });
                    setExpandedProjects(v => ({ ...v, [res.projectPath]: true }));
                    try {
                        updateLibraryItem(machineId, 'project', res.projectPath, { showGoalTree: true }, libraryOwner);
                    } catch {
                        // Ignore local preference write failure after successful archive creation.
                    }
                }
                setExpandedFeatures(v => ({ ...v, [res.featurePath!]: true }));
                if (hasExplicitPins && res.projectPath) {
                    const parentPinned = libraryItems.some(
                        item => item.kind === 'project' && normalizeArchivePath(item.projectPath) === normalizeArchivePath(res.projectPath) && item.favorite,
                    );
                    if (!parentPinned) {
                        updateLibraryItem(
                            machineId,
                            'feature',
                            res.featurePath,
                            { favorite: true, title: resolvedTitle, parentProjectPath: res.projectPath, state: 'active' },
                            libraryOwner,
                        );
                    }
                }
                requestReveal(`tree-feature-${res.featurePath}`);
                navigateSafe({ project: res.projectPath, feature: res.featurePath, task: undefined, conversation: undefined });
            } else if (payload.kind === 'task' && res.featurePath && res.taskId) {
                const targetFeature = allFeatures.find(
                    f => normalizeArchivePath(f.featurePath) === normalizeArchivePath(res.featurePath!),
                );
                const existingTasks = activeBoards.boards[res.featurePath]?.snapshot.tasks ?? [];
                const nextCode = `TASK ${String(existingTasks.length + 1).padStart(2, '0')}`;
                const taskIndexPath = res.path.endsWith('/index.md') ? res.path : `${res.path.replace(/\/+$/, '')}/index.md`;
                const optimisticTask: GoalTask = {
                    id: res.taskId,
                    code: nextCode,
                    title: resolvedTitle,
                    status: payload.status ?? 'pending',
                    goal: payload.summary ?? '',
                    indexPath: taskIndexPath,
                    dependencies: [],
                    expectedDeliverables: [],
                    artifacts: [],
                    execution: { state: 'never' },
                };
                activeBoards.addLocalTask(res.featurePath, optimisticTask, targetFeature?.title);
                const targetProjectPath = res.projectPath ?? targetFeature?.projectPath;
                if (targetProjectPath) {
                    setExpandedProjects(v => ({ ...v, [targetProjectPath]: true }));
                    try {
                        updateLibraryItem(machineId, 'project', targetProjectPath, { showGoalTree: true }, libraryOwner);
                    } catch {
                        // Ignore local preference write failure after successful task creation.
                    }
                }
                setExpandedFeatures(v => ({ ...v, [res.featurePath!]: true }));
                requestReveal(`tree-task-${res.taskId}`);
                navigateSafe({ project: res.projectPath, feature: res.featurePath, task: res.taskId, conversation: undefined });
            }
            // Release busy lock immediately after mutation succeeds; reconcile only the affected scope in
            // background so sidebar actions (`···`) stay responsive and unrelated projects are not re-fetched.
            manageLockRef.current = false;
            setManageBusy(false);
            const backgroundRefreshes: Promise<unknown>[] = [];
            if (payload.kind !== 'task') {
                const refreshCatalog = props.onRefreshCatalog ?? props.onRefresh;
                backgroundRefreshes.push(
                    refreshCatalog().then(() => {
                        if (aliveRef.current && accountKey() === owner) {
                            setReconciledRefreshSeq(prev => Math.max(prev, createdSeq));
                        }
                    }),
                );
                backgroundRefreshes.push(refreshArchiveState(true));
            }
            if (res.featurePath) backgroundRefreshes.push(activeBoards.refreshFeature(res.featurePath));
            void Promise.all(backgroundRefreshes).catch(() => undefined);
        } catch (err) {
            if (aliveRef.current && accountKey() === owner) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            manageLockRef.current = false;
            if (aliveRef.current && accountKey() === owner) setManageBusy(false);
        }
    }, [manageBusy, offline, readOnly, machineId, allFeatures, libraryItems, libraryOwner, ensureProjectVisibleInWorkspace, requestReveal, navigateSafe, props, activeBoards, refreshArchiveState]);

    const handleSubmitRename = React.useCallback(async (payload: {
        kind: GoalManagedKind | 'session';
        targetPath: string;
        taskId?: string;
        sessionId?: string;
        title: string;
        summary?: string;
        status?: 'pending' | 'running' | 'review' | 'done' | 'blocked';
    }) => {
        if (manageLockRef.current || manageBusy || offline || readOnly || !machineId) return;
        const owner = accountKey();
        manageLockRef.current = true;
        setManageBusy(true);
        setManageError(null);
        try {
            if (payload.kind === 'session' && payload.sessionId) {
                const live = await resolveLiveSessionForAction(payload.sessionId);
                const rootId = resolveConversationRootSessionId(storage.getState().sessions, live.id) ?? live.id;
                const root = storage.getState().sessions[rootId] ?? live;
                if (!root.metadata) throw new Error(t('sessionInfo.renameSessionMissingMetadata'));
                const updated = await sessionUpdateMetadata(root.id, root.metadata, root.metadataVersion, metadata => ({
                    ...metadata,
                    summary: { text: payload.title, updatedAt: Date.now() },
                }));
                const currentLive = storage.getState().sessions[root.id];
                if (currentLive && currentLive.metadataVersion <= updated.version) {
                    storage.getState().applySessions([{ ...currentLive, metadata: updated.metadata, metadataVersion: updated.version }]);
                }
                if (!aliveRef.current || accountKey() !== owner) return;
                setFormDialog(null);
                manageLockRef.current = false;
                setManageBusy(false);
                void activeBoards.refreshAll().catch(() => undefined);
                return;
            }
            if (payload.kind !== 'session') {
                await renameGoalItem(machineId, {
                    kind: payload.kind,
                    targetPath: payload.targetPath,
                    ...(payload.taskId ? { taskId: payload.taskId } : {}),
                    title: payload.title,
                    ...(payload.summary !== undefined ? { summary: payload.summary } : {}),
                    ...(payload.status ? { status: payload.status } : {}),
                });
                if (!aliveRef.current || accountKey() !== owner) return;
                setFormDialog(null);
                manageLockRef.current = false;
                setManageBusy(false);
                if (payload.kind === 'task') {
                    const parentFeaturePath = payload.targetPath.replace(/[\\/]tasks[\\/][^\\/]+$/, '');
                    if (parentFeaturePath && parentFeaturePath !== payload.targetPath) {
                        void activeBoards.refreshFeature(parentFeaturePath).catch(() => undefined);
                    } else {
                        void activeBoards.refreshAll().catch(() => undefined);
                    }
                } else {
                    const refreshCatalog = props.onRefreshCatalog ?? props.onRefresh;
                    void Promise.all([refreshCatalog(), activeBoards.refreshAll()]).catch(() => undefined);
                }
            }
        } catch (err) {
            if (aliveRef.current && accountKey() === owner) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            manageLockRef.current = false;
            if (aliveRef.current && accountKey() === owner) setManageBusy(false);
        }
    }, [manageBusy, offline, readOnly, machineId, resolveLiveSessionForAction, props, activeBoards]);

    const handleSubmitMove = React.useCallback(async (payload: {
        kind: 'feature' | 'task';
        targetPath: string;
        taskId?: string;
        destinationParentPath: string;
    }) => {
        if (manageLockRef.current || manageBusy || offline || readOnly || !machineId) return;
        const owner = accountKey();
        manageLockRef.current = true;
        setManageBusy(true);
        setManageError(null);
        try {
            const res = await moveGoalItem(machineId, payload);
            if (!aliveRef.current || accountKey() !== owner) return;
            setFormDialog(null);
            const movedSeq = ++optimisticSeqRef.current;
            if (payload.kind === 'feature') {
                const normOld = normalizeArchivePath(payload.targetPath);
                const oldLibraryEntry = readLibraryItems(machineId).find(
                    item => item.kind === 'feature' && item.favorite && normalizeArchivePath(item.projectPath) === normOld,
                );
                clearLibraryFavoritesForPaths([payload.targetPath]);
                if (oldLibraryEntry && res.featurePath && res.projectPath) {
                    try {
                        updateLibraryItem(
                            machineId,
                            'feature',
                            res.featurePath,
                            { favorite: true, title: oldLibraryEntry.title, parentProjectPath: res.projectPath, state: 'active' },
                            libraryOwner,
                        );
                    } catch {
                        // Ignore if account switched concurrently.
                    }
                }
                setOptimisticFeaturesByProject(prev => {
                    let changed = false;
                    const next: typeof prev = {};
                    let movedFeature: { featurePath: string; title: string; summary?: string } | undefined;
                    for (const [k, list] of Object.entries(prev)) {
                        const filtered = list.filter(entry => {
                            const match = normalizeArchivePath(entry.feature.featurePath) === normOld;
                            if (match) movedFeature = entry.feature;
                            return !match;
                        });
                        if (filtered.length !== list.length) changed = true;
                        if (filtered.length > 0) next[k] = filtered;
                    }
                    if (movedFeature && res.projectPath && res.featurePath) {
                        const destKey = normalizeArchivePath(res.projectPath);
                        const existingDest = next[destKey] ?? [];
                        const normDestFeature = normalizeArchivePath(res.featurePath);
                        next[destKey] = [
                            ...existingDest.filter(entry => normalizeArchivePath(entry.feature.featurePath) !== normDestFeature),
                            { feature: { ...movedFeature, featurePath: res.featurePath }, seq: movedSeq },
                        ];
                        changed = true;
                    }
                    return changed ? next : prev;
                });
            }
            const destFeature = res.featurePath
                ? allFeatures.find(f => normalizeArchivePath(f.featurePath) === normalizeArchivePath(res.featurePath!))
                : undefined;
            const destProjectPath = res.projectPath ?? destFeature?.projectPath;
            if (destProjectPath) {
                setExpandedProjects(v => ({ ...v, [destProjectPath]: true }));
                try {
                    updateLibraryItem(machineId, 'project', destProjectPath, { showGoalTree: true }, libraryOwner);
                } catch {
                    // Ignore local preference write failure after successful move.
                }
            }
            if (res.featurePath) setExpandedFeatures(v => ({ ...v, [res.featurePath!]: true }));
            if (payload.kind === 'task' && (res.taskId ?? payload.taskId)) {
                requestReveal(`tree-task-${res.taskId ?? payload.taskId}`);
            } else if (res.featurePath) {
                requestReveal(`tree-feature-${res.featurePath}`);
            }
            navigateSafe({
                project: res.projectPath,
                feature: res.featurePath,
                task: payload.kind === 'task' ? (res.taskId ?? payload.taskId) : undefined,
                conversation: undefined,
            });
            manageLockRef.current = false;
            setManageBusy(false);
            const refreshCatalog = props.onRefreshCatalog ?? props.onRefresh;
            const catalogRefresh = refreshCatalog().then(() => {
                if (aliveRef.current && accountKey() === owner) {
                    setReconciledRefreshSeq(prev => Math.max(prev, movedSeq));
                }
            });
            void Promise.all([catalogRefresh, activeBoards.refreshAll(), refreshArchiveState(true)]).catch(() => undefined);
        } catch (err) {
            if (aliveRef.current && accountKey() === owner) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            manageLockRef.current = false;
            if (aliveRef.current && accountKey() === owner) setManageBusy(false);
        }
    }, [manageBusy, offline, readOnly, machineId, libraryOwner, allFeatures, clearLibraryFavoritesForPaths, requestReveal, navigateSafe, props, activeBoards, refreshArchiveState]);

    const closeConfirmAndReturn = React.useCallback((returnTab?: WorkspaceLibraryTab) => {
        setConfirmDialog(null);
        setManageError(null);
        if (returnTab) {
            setLibraryInitialTab(returnTab);
            onLibraryOpenChange(true);
        }
    }, [onLibraryOpenChange]);

    const handleConfirmAction = React.useCallback(async () => {
        const state = confirmDialog;
        if (!state || manageLockRef.current || manageBusy || offline || readOnly || !machineId) return;
        const owner = accountKey();
        manageLockRef.current = true;
        setManageBusy(true);
        setManageError(null);
        try {
            if (state.action === 'emptyTrash') {
                await emptyGoalTrash(machineId);
            } else if (state.action === 'purge' && state.trashId) {
                await purgeGoalItem(machineId, { entryId: state.trashId });
            } else if (state.action === 'archive' && state.targetPath) {
                await archiveGoalItem(machineId, {
                    kind: state.kind,
                    targetPath: state.targetPath,
                    ...(state.taskId ? { taskId: state.taskId } : {}),
                });
            } else if (state.action === 'delete') {
                await trashGoalItem(machineId, {
                    kind: state.kind,
                    ...(state.targetPath ? { targetPath: state.targetPath } : {}),
                    ...(state.taskId ? { taskId: state.taskId } : {}),
                    ...(state.archiveId ? { archiveId: state.archiveId } : {}),
                });
            }
            if (!aliveRef.current || accountKey() !== owner) return;

            // Optimistically prune removed archive/trash entries so reopening the Library modal immediately reflects removal.
            if (state.action === 'emptyTrash') {
                clearLibraryFavoritesForPaths(
                    archiveState.trashed
                        .filter(entry => entry.kind === 'project' || entry.kind === 'feature')
                        .map(entry => entry.originalPath),
                );
                setArchiveState(prev => ({ ...prev, trashed: [] }));
            } else if (state.action === 'purge' && state.trashId) {
                const purgedEntry = archiveState.trashed.find(entry => entry.id === state.trashId);
                if (purgedEntry && (purgedEntry.kind === 'project' || purgedEntry.kind === 'feature')) {
                    clearLibraryFavoritesForPaths([purgedEntry.originalPath]);
                }
                setArchiveState(prev => ({ ...prev, trashed: prev.trashed.filter(entry => entry.id !== state.trashId) }));
            } else if (state.action === 'archive' && state.targetPath && (state.kind === 'project' || state.kind === 'feature')) {
                clearLibraryFavoritesForPaths([state.targetPath]);
            } else if (state.action === 'delete') {
                if (state.targetPath && (state.kind === 'project' || state.kind === 'feature')) {
                    clearLibraryFavoritesForPaths([state.targetPath]);
                } else if (state.archiveId) {
                    const archivedEntry = archiveState.archived.find(entry => entry.id === state.archiveId);
                    if (archivedEntry && (archivedEntry.kind === 'project' || archivedEntry.kind === 'feature')) {
                        clearLibraryFavoritesForPaths([archivedEntry.originalPath]);
                    }
                    setArchiveState(prev => ({ ...prev, archived: prev.archived.filter(entry => entry.id !== state.archiveId) }));
                }
            }

            // If the currently viewed project/feature/task was archived or moved to trash, navigate to a safe parent.
            if (state.action !== 'emptyTrash' && state.action !== 'purge' && state.targetPath) {
                const normTarget = normalizeArchivePath(state.targetPath);
                if (state.kind === 'project') {
                    setOptimisticProjects(prev => prev.filter(entry => normalizeArchivePath(entry.project.projectPath) !== normTarget));
                    setOptimisticFeaturesByProject(prev => {
                        if (!prev[normTarget]) return prev;
                        const next = { ...prev };
                        delete next[normTarget];
                        return next;
                    });
                } else if (state.kind === 'feature') {
                    setOptimisticFeaturesByProject(prev => {
                        let changed = false;
                        const next: typeof prev = {};
                        for (const [k, list] of Object.entries(prev)) {
                            const filtered = list.filter(entry => normalizeArchivePath(entry.feature.featurePath) !== normTarget);
                            if (filtered.length !== list.length) changed = true;
                            if (filtered.length > 0) next[k] = filtered;
                        }
                        return changed ? next : prev;
                    });
                }
                const normCurrentFeature = activeFeature ? normalizeArchivePath(activeFeature.featurePath) : '';
                const normCurrentProject = activeFeature ? normalizeArchivePath(activeFeature.projectPath) : '';
                const normTaskFeature = state.featurePath ? normalizeArchivePath(state.featurePath) : '';
                if (
                    state.kind === 'task'
                    && state.taskId
                    && selectedTaskId === state.taskId
                    && (
                        (normTaskFeature && normCurrentFeature === normTaskFeature)
                        || normTarget.startsWith(`${normCurrentFeature}/`)
                    )
                ) {
                    navigateSafe({ task: undefined, conversation: undefined });
                } else if (state.kind === 'feature' && (normCurrentFeature === normTarget || normCurrentFeature.startsWith(`${normTarget}/`))) {
                    navigateSafe({ project: activeFeature?.projectPath, feature: undefined, task: undefined, conversation: undefined });
                } else if (state.kind === 'project' && (normCurrentProject === normTarget || normCurrentFeature === normTarget || normCurrentFeature.startsWith(`${normTarget}/`))) {
                    const fallback = projects.find(p => normalizeArchivePath(p.projectPath) !== normTarget);
                    navigateSafe({
                        project: fallback?.projectPath,
                        feature: fallback?.direct?.featurePath ?? fallback?.features[0]?.featurePath,
                        task: undefined,
                        conversation: undefined,
                    });
                }
            }

            closeConfirmAndReturn(state.returnToLibraryTab);
            manageLockRef.current = false;
            setManageBusy(false);
            const refreshCatalog = props.onRefreshCatalog ?? props.onRefresh;
            void Promise.all([refreshCatalog(), activeBoards.refreshAll(), refreshArchiveState(true)]).catch(() => undefined);
        } catch (err) {
            if (aliveRef.current && accountKey() === owner) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            manageLockRef.current = false;
            if (aliveRef.current && accountKey() === owner) setManageBusy(false);
        }
    }, [confirmDialog, manageBusy, offline, readOnly, machineId, archiveState, clearLibraryFavoritesForPaths, activeFeature, selectedTaskId, projects, navigateSafe, closeConfirmAndReturn, props, activeBoards, refreshArchiveState]);

    const currentFeatureFileBinding = React.useMemo(() => {
        if (!activeFeature || !machineId) return undefined;
        return readOnly
            ? projectFeatureFiles(machineId, activeFeature.featurePath)
            : projectScopeFiles(machineId, activeFeature.featurePath);
    }, [activeFeature?.featurePath, machineId, readOnly]);

    const currentGlobalSessions = React.useMemo(
        () =>
            activeFeature
                ? buildGlobalTreeSessions(
                      activeBoards.globalSessions[activeFeature.featurePath] ?? [],
                      liveSessions,
                      unreadSessions,
                      connected,
                      machineId,
                      activeFeature.featurePath,
                  )
                : [],
        [activeFeature, activeBoards.globalSessions, liveSessions, unreadSessions, connected, machineId, deletionRevision],
    );

    React.useEffect(() => {
        const pending = pendingGlobal.current;
        if (!pending) return;
        // Router params may lag the expansion render. Only wait at the source
        // until the destination arrives; Back or another selection cancels it.
        if (pending.from === locationKey && (activeFeature?.featurePath !== pending.path || selectedSessionId || selectedTaskId || draftMode)) return;
        if (navEpochRef.current !== pending.epoch || activeFeature?.featurePath !== pending.path || selectedSessionId || selectedTaskId || draftMode) {
            pendingGlobal.current = null;
            return;
        }
        pending.from = undefined;
        const first = currentGlobalSessions[0];
        if (!first && activeBoards.loadingGlobal[pending.path] !== false) return;
        pendingGlobal.current = null;
        if (first) navigateSafe(globalChatLocation(activeFeature, first.sessionId));
    }, [locationKey, activeFeature, selectedSessionId, selectedTaskId, draftMode, currentGlobalSessions, activeBoards.loadingGlobal, navigateSafe]);

    const currentTaskSessions = React.useMemo(() => {
        if (!activeFeature) return [];
        if (currentTask) {
            return buildTaskTreeSessions(
                currentBoard?.sessions[currentTask.id] ?? [],
                activeBoards.taskHistories[taskHistoryKey(activeFeature.featurePath, currentTask.id)] ?? [],
                liveSessions,
                unreadSessions,
                connected,
                {
                    machineId,
                    featurePath: activeFeature.featurePath,
                    taskId: currentTask.id,
                    directory: taskDirectoryPath(currentTask),
                },
            );
        }
        if (selectedTaskId && !currentBoard) {
            const normFeat = normalizeArchivePath(activeFeature.featurePath);
            const byId = new Map<string, GoalTaskSession>();
            for (const row of activeBoards.taskHistories[taskHistoryKey(activeFeature.featurePath, selectedTaskId)] ?? []) {
                const live = liveSessions[row.sessionId];
                if (!isEligibleTaskConversation(row.sessionId, live, row)) continue;
                const meta = live?.metadata;
                if (meta && (meta.machineId !== machineId || (meta.goalBoard && (meta.goalBoard.taskId !== selectedTaskId || normalizeArchivePath(meta.goalBoard.featurePath) !== normFeat)))) {
                    continue;
                }
                byId.set(row.sessionId, row);
            }
            for (const live of Object.values(liveSessions)) {
                if (byId.has(live.id) || !isEligibleTaskConversation(live.id, live)) continue;
                const meta = live.metadata;
                if (
                    meta?.machineId === machineId
                    && meta.goalBoard?.taskId === selectedTaskId
                    && normalizeArchivePath(meta.goalBoard.featurePath) === normFeat
                ) {
                    byId.set(live.id, {
                        sessionId: live.id,
                        title: getSessionName(live),
                        directory: meta.path,
                        updatedAt: live.updatedAt,
                        executed: (live.seq ?? 0) > 1,
                    });
                }
            }
            return [...byId.values()]
                .map(row => {
                    const live = liveSessions[row.sessionId];
                    return {
                        ...row,
                        displayTitle: (live ? getSessionName(live) : row.title) || row.title || row.sessionId,
                        updatedAt: Math.max(row.updatedAt, live?.updatedAt ?? 0),
                        status: classifySessionStatus(row.sessionId, liveSessions, unreadSessions, connected),
                    };
                })
                .sort((a, b) => b.updatedAt - a.updatedAt || b.sessionId.localeCompare(a.sessionId));
        }
        return [];
    }, [activeFeature, currentTask, currentBoard, selectedTaskId, activeBoards.taskHistories, liveSessions, unreadSessions, connected, machineId, deletionRevision]);

    const nonArchivedFeaturePaths = React.useMemo(() => {
        const set = new Set<string>();
        for (const item of allFeatures) {
            if (item.archived) continue;
            set.add(normalizeArchivePath(item.featurePath));
        }
        return set;
    }, [allFeatures]);

    const nonArchivedProjectPaths = React.useMemo(() => {
        const set = new Set<string>();
        const libByProj = new Map<string, ProjectLibraryEntry>();
        for (const item of libraryItems) {
            if (item.kind === 'project') {
                libByProj.set(normalizeArchivePath(item.projectPath), item);
            }
        }
        for (const item of allFeatures) {
            if (!item.archived) set.add(normalizeArchivePath(item.projectPath));
        }
        for (const project of projects) {
            if (project.direct || project.features.length > 0) continue;
            const normProj = normalizeArchivePath(project.projectPath);
            const entry = libByProj.get(normProj);
            if (entry?.state !== 'archived' && entry?.state !== 'deleted') {
                set.add(normProj);
            }
        }
        return set;
    }, [allFeatures, projects, libraryItems]);

    const searchMachineGoalCatalog = React.useCallback(async (queryText: string): Promise<GoalAssociationTarget[]> => {
        const trimmed = queryText.trim();
        if (!trimmed || !canSearchGoalCatalog) return [];
        const page = await loadGoalAssociationCatalog(machineId, { query: trimmed, limit: 80 });
        return page.items;
    }, [canSearchGoalCatalog, machineId]);

    const trimmedTreeQuery = treeQuery.trim();
    React.useEffect(() => {
        const seq = ++externalCatalogSeqRef.current;
        if (!trimmedTreeQuery || !canSearchGoalCatalog) {
            setExternalCatalogTargets([]);
            setSearchingExternalCatalog(false);
            return;
        }
        const owner = accountKey();
        setSearchingExternalCatalog(true);
        let active = true;
        const timer = setTimeout(() => {
            void searchMachineGoalCatalog(trimmedTreeQuery)
                .then(items => {
                    if (!active || !aliveRef.current || accountKey() !== owner || externalCatalogSeqRef.current !== seq) return;
                    setExternalCatalogTargets(items);
                })
                .catch(() => {
                    if (!active || !aliveRef.current || accountKey() !== owner || externalCatalogSeqRef.current !== seq) return;
                    setExternalCatalogTargets([]);
                })
                .finally(() => {
                    if (active && aliveRef.current && accountKey() === owner && externalCatalogSeqRef.current === seq) {
                        setSearchingExternalCatalog(false);
                    }
                });
        }, 150);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [trimmedTreeQuery, canSearchGoalCatalog, searchMachineGoalCatalog, revision]);

    const handleSelectGoalTarget = React.useCallback(
        (target: { projectPath: string; featurePath: string; taskId?: string }) => {
            setActionError(null);
            const commitUi = () => {
                setExpandedProjects(v => ({ ...v, [target.projectPath]: true }));
                setExpandedFeatures(v => ({ ...v, [target.featurePath]: true }));
                setActiveCenterTab('chat');
                requestReveal(target.taskId ? `tree-task-${target.taskId}` : `tree-feature-${target.featurePath}`);
            };
            if (target.taskId) {
                const board = activeBoards.boards[target.featurePath];
                const task = board ? findProjectTask(board.snapshot.tasks, target.taskId) : undefined;
                const dir = task ? taskDirectoryPath(task) : '';
                const key = taskHistoryKey(target.featurePath, target.taskId);
                const rows = dir
                    ? buildTaskTreeSessions(
                        board?.sessions[target.taskId] ?? [],
                        activeBoards.taskHistories[key] ?? [],
                        storage.getState().sessions,
                        storage.getState().unreadSessionIds,
                        connected,
                        { machineId, featurePath: target.featurePath, taskId: target.taskId, directory: dir },
                    )
                    : [];
                const normFeat = normalizeArchivePath(target.featurePath);
                const liveFallback = !rows[0]
                    ? Object.values(storage.getState().sessions)
                        .filter(s => {
                            const gb = s.metadata?.goalBoard;
                            return Boolean(
                                s.metadata?.machineId === machineId
                                && gb
                                && gb.taskId === target.taskId
                                && normalizeArchivePath(gb.featurePath) === normFeat
                                && isEligibleTaskConversation(s.id, s),
                            );
                        })
                        .sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id
                    : undefined;
                const initialConversation = rows[0]?.sessionId ?? liveFallback;
                navigateSafe(
                    {
                        project: target.projectPath,
                        feature: target.featurePath,
                        task: target.taskId,
                        conversation: initialConversation,
                        author: undefined,
                    },
                    () => {
                        commitUi();
                        if (!initialConversation && !offline) {
                            const owner = accountKey();
                            const reqMachine = machineId;
                            const epoch = navEpochRef.current;
                            void activeBoards.ensureTaskHistory(target.featurePath, target.taskId!).then(fetched => {
                                if (!aliveRef.current || accountKey() !== owner || navEpochRef.current !== epoch) return;
                                const liveMap = storage.getState().sessions;
                                const latest = fetched.find(row => {
                                    const live = liveMap[row.sessionId];
                                    if (!isEligibleTaskConversation(row.sessionId, live, row)) return false;
                                    const meta = live?.metadata;
                                    if (meta) {
                                        if (meta.machineId !== reqMachine) return false;
                                        if (meta.goalBoard && (meta.goalBoard.taskId !== target.taskId || normalizeArchivePath(meta.goalBoard.featurePath) !== normFeat)) {
                                            return false;
                                        }
                                    }
                                    return true;
                                })?.sessionId;
                                if (latest) {
                                    navigateSafe({
                                        project: target.projectPath,
                                        feature: target.featurePath,
                                        task: target.taskId,
                                        conversation: latest,
                                        author: undefined,
                                    });
                                }
                            });
                        }
                    },
                );
                return;
            }
            navigateSafe(
                {
                    project: target.projectPath,
                    feature: target.featurePath,
                    task: undefined,
                    conversation: undefined,
                    author: undefined,
                },
                commitUi,
            );
        },
        [activeBoards, connected, machineId, offline, navigateSafe, requestReveal],
    );

    const childrenByParent = React.useMemo(
        () => buildChildrenByParent({
            liveSessions,
            unread: unreadSessions,
            connected,
            machineId,
            projects,
            boards: activeBoards.boards,
            availableScopePaths: nonArchivedFeaturePaths,
        }),
        [liveSessions, unreadSessions, connected, machineId, projects, activeBoards.boards, nonArchivedFeaturePaths, deletionRevision],
    );

    const handleSelectActiveSession = React.useCallback(
        (target: { sessionId: string; directGoalScope?: SessionGoalScopeRef }) => {
            const { sessionId, directGoalScope } = target;
            if (directGoalScope) {
                setExpandedProjects(prev => (prev[directGoalScope.projectPath] ? prev : { ...prev, [directGoalScope.projectPath]: true }));
                if (directGoalScope.featurePath) {
                    setExpandedFeatures(prev => (prev[directGoalScope.featurePath!] ? prev : { ...prev, [directGoalScope.featurePath!]: true }));
                }
                setActiveCenterTab('chat');
                navigateSafe({
                    project: directGoalScope.projectPath,
                    feature: directGoalScope.featurePath,
                    task: directGoalScope.taskId,
                    conversation: sessionId,
                    author: undefined,
                });
                return;
            }
            props.onOpenSession?.(sessionId);
        },
        [navigateSafe, props.onOpenSession],
    );

    const handleOpenWorkspaceSettings = React.useCallback(
        (anchor: ActionMenuRect, triggerEl: HTMLElement | null) => {
            if (activeMenu?.key === 'workspace-settings') {
                setActiveMenu(null);
                return;
            }
            const currentMachine = props.machines?.find(m => m.id === machineId);
            const items: ActionMenuItem[] = [];
            items.push({
                type: 'item',
                id: 'ws-refresh',
                label: copy.refreshWorkspace,
                icon: 'refresh-outline',
                disabled: props.loading || actionBusy || manageBusy || ((offline || !machineId) && !props.canRetryMachine),
                testID: 'menu-workspace-refresh',
                onPress: () => {
                    void Promise.all([props.onRefresh(), activeBoards.refreshAll()]);
                },
            });
            if (!readOnly && props.onOpenRetrospective) {
                items.push({
                    type: 'item',
                    id: 'ws-retrospective',
                    label: copy.retrospective,
                    icon: 'clipboard-outline',
                    disabled: offline || actionBusy || manageBusy,
                    testID: 'menu-workspace-retrospective',
                    onPress: () => props.onOpenRetrospective?.(),
                });
            }
            if (!readOnly && props.onSelectAgent) {
                const engineOptions: Array<{ id: 'antigravity' | 'codex' | 'claude'; label: string }> = [
                    { id: 'antigravity', label: 'Antigravity' },
                    { id: 'codex', label: 'Codex' },
                    { id: 'claude', label: 'Claude' },
                ];
                items.push({ type: 'divider', id: 'ws-agent-divider' });
                items.push({ type: 'note', id: 'ws-agent-note', text: copy.defaultEngineSection });
                for (const engine of engineOptions) {
                    items.push({
                        type: 'item',
                        id: `ws-agent-${engine.id}`,
                        label: engine.label,
                        icon: props.agent === engine.id ? 'checkmark-outline' : 'sparkles-outline',
                        disabled: props.agent === engine.id,
                        testID: `menu-workspace-agent-${engine.id}`,
                        onPress: () => props.onSelectAgent?.(engine.id),
                    });
                }
            } else if (!readOnly && props.onCycleAgent) {
                const agentLabel = props.agent === 'codex' ? 'Codex' : props.agent === 'antigravity' ? 'Antigravity' : 'Claude';
                items.push({
                    type: 'item',
                    id: 'ws-cycle-agent',
                    label: copy.defaultEngineLabel(agentLabel),
                    icon: 'sparkles-outline',
                    testID: 'menu-workspace-agent',
                    onPress: () => props.onCycleAgent?.(),
                });
            }
            if (!readOnly && props.machines && props.machines.length > 0 && props.onSelectMachine) {
                items.push({ type: 'divider', id: 'ws-machines-divider' });
                items.push({ type: 'note', id: 'ws-machines-note', text: copy.switchMachine });
                for (const m of props.machines) {
                    items.push({
                        type: 'item',
                        id: `ws-machine-${m.id}`,
                        label: m.online ? m.label : `${m.label} · ${copy.machineOfflineSuffix}`,
                        icon: m.id === machineId ? 'checkmark-outline' : 'desktop-outline',
                        disabled: m.id === machineId,
                        testID: `menu-workspace-machine-${m.id}`,
                        onPress: () => props.onSelectMachine?.(m.id),
                    });
                }
            }
            setActiveMenu({
                key: 'workspace-settings',
                captionKind: copy.workspaceSettings,
                captionTitle: currentMachine?.label,
                anchor,
                triggerElement: triggerEl,
                align: 'right',
                items,
            });
        },
        [
            activeMenu?.key,
            props.agent,
            props.machines,
            props.loading,
            props.canRetryMachine,
            props.onSelectAgent,
            props.onCycleAgent,
            props.onSelectMachine,
            props.onOpenRetrospective,
            props.onRefresh,
            machineId,
            readOnly,
            offline,
            actionBusy,
            manageBusy,
            activeBoards,
            copy,
        ],
    );

    const hasWorkspaceSettings = Boolean(
        props.onSelectAgent
        || props.onCycleAgent
        || props.onOpenRetrospective
        || (props.machines && props.machines.length > 0 && props.onSelectMachine)
        || props.onRefresh,
    );

    const sidebarNode = (
        <ProjectActiveTreeSidebar
            machineId={machineId}
            projectGroups={projectGroups}
            activeCount={projectGroups.length}
            totalProjectCount={projects.length}
            trashCount={archiveState.trashed.length}
            boards={activeBoards.boards}
            loadingFeatures={activeBoards.loadingFeatures}
            loadingGlobal={activeBoards.loadingGlobal}
            errorsByFeature={activeBoards.errorsByFeature}
            globalSessionsByFeature={activeBoards.globalSessions}
            globalFailed={activeBoards.globalFailed}
            onRetryGlobal={activeBoards.refreshGlobal}
            onRetryBoard={activeBoards.refreshFeature}
            taskHistories={activeBoards.taskHistories}
            liveSessions={liveSessions}
            unreadSessions={unreadSessions}
            connected={connected}
            deletionRevision={deletionRevision}
            query={treeQuery}
            onQueryChange={setTreeQuery}
            filter={treeFilter}
            onFilterChange={setTreeFilter}
            selectedProjectPath={activeFeature?.projectPath ?? selectedProjectPath}
            selectedFeaturePath={activeFeature?.featurePath}
            selectedTaskId={currentTask?.id}
            selectedConversationId={draftMode ? undefined : selectedSessionId}
            draftMode={draftMode}
            expandedProjects={expandedProjects}
            expandedFeatures={expandedFeatures}
            onToggleProject={handleToggleProject}
            onToggleFeature={handleToggleFeature}
            onSelectGlobal={handleSelectGlobal}
            onSelectTask={handleSelectTask}
            onSelectSession={handleSelectSession}
            onNewGlobalSession={handleNewGlobalFromTree}
            onOpenStewardTemplates={handleOpenStewardTemplates}
            onNewTaskSession={handleNewTaskFromTree}
            onExecuteTask={handleExecTaskFromTree}
            onCreateProject={handleOpenCreateProjectDialog}
            onOpenProjectMenu={handleOpenProjectMenu}
            onOpenFeatureMenu={handleOpenFeatureMenu}
            onOpenTaskMenu={handleOpenTaskMenu}
            onOpenSessionMenu={handleOpenSessionMenu}
            onOpenLibrary={handleOpenLibrary}
            onOpenTrash={handleOpenTrash}
            onCollapse={handleCollapseLeft}
            childrenByParent={childrenByParent}
            onSelectActiveSession={handleSelectActiveSession}
            allProjects={projects}
            availableScopePaths={nonArchivedFeaturePaths}
            availableProjectPaths={nonArchivedProjectPaths}
            externalCatalogTargets={externalCatalogTargets}
            searchingExternalCatalog={searchingExternalCatalog}
            onSelectExternalGoal={handleSelectGoalTarget}
            onOpenWorkspaceSettings={hasWorkspaceSettings ? handleOpenWorkspaceSettings : undefined}
            workspaceSettingsOpen={activeMenu?.key === 'workspace-settings'}
            dataStatusLabel={props.dataStatusLabel}
            revealTarget={revealTarget}
            onRevealHandled={handleRevealHandled}
            width={leftSidebarWidth}
            busy={actionBusy || manageBusy}
            offline={offline}
            readOnly={readOnly}
            surface={props.surface}
        />
    );

    const currentHistoryLoaded = React.useMemo(() => {
        if (!activeFeature) return false;
        if (offline) return true;
        if (selectedTaskId) {
            const key = taskHistoryKey(activeFeature.featurePath, selectedTaskId);
            return activeBoards.loadingTasks[key] === false;
        }
        return readOnly || activeBoards.loadingGlobal[activeFeature.featurePath] === false;
    }, [activeFeature, offline, readOnly, selectedTaskId, activeBoards.loadingTasks, activeBoards.loadingGlobal]);

    const showLeftSidebar = leftOpen && !(activeFeature && fileMaximized);
    React.useEffect(() => {
        if (!showLeftSidebar) setRevealTarget(null);
    }, [showLeftSidebar]);

    return (
        <View style={styles.root} testID="project-tree-workspace">
            {!!actionError && (
                <View style={styles.errorBanner} accessibilityRole="alert">
                    <Text style={styles.error}>{actionError}</Text>
                    <Button variant="toolbar" label={t('common.cancel')} onPress={() => setActionError(null)}>
                        <Ionicons name="close" size={14} color={theme.colors.textDestructive} />
                    </Button>
                </View>
            )}

            <View style={styles.workspaceRow}>
                {showLeftSidebar && (
                    <>
                        <View style={styles.leftSlot}>{sidebarNode}</View>
                        <ProjectLeftSidebarResizeHandle
                            width={leftSidebarWidth}
                            onWidthChange={setLeftSidebarWidth}
                        />
                    </>
                )}

                {activeFeature && currentFeatureFileBinding ? (
                    <SessionFileWorkspaceProvider
                        key={JSON.stringify([accountKey(), machineId, activeFeature.featurePath])}
                        sessionId={selectedSessionId ?? ''}
                        binding={currentFeatureFileBinding}
                    >
                        <ActiveFeatureStage
                            machineId={machineId}
                            feature={activeFeature}
                            task={currentTask}
                            selectedTaskId={selectedTaskId}
                            boardLoaded={!!currentBoard}
                            historyLoaded={currentHistoryLoaded}
                            allTasks={currentTasks}
                            conversationId={selectedConversationId}
                            authorSessionId={authorSessionId}
                            draftMode={draftMode}
                            globalSessions={currentGlobalSessions}
                            taskSessions={currentTaskSessions}
                            offline={offline}
                            readOnly={readOnly}
                            busy={actionBusy}
                            surface={props.surface}
                            revision={JSON.stringify([revision, currentBoard?.snapshot.revision])}
                            leftOpen={leftOpen}
                            setLeftOpen={setLeftOpen}
                            onManualLeftOpen={handleManualLeftOpen}
                            onMaximizedChange={setFileMaximized}
                            leftBeforeSplitRef={leftBeforeSplitRef}
                            autoFoldedBySplitRef={autoFoldedBySplitRef}
                            rightOpen={rightOpen}
                            setRightOpen={setRightOpen}
                            rightTab={rightTab}
                            setRightTab={setRightTab}
                            fsScope={fsScope}
                            setFsScope={setFsScope}
                            splitPreference={splitPreference}
                            setSplitPreference={setSplitPreference}
                            activeCenterTab={activeCenterTab}
                            setActiveCenterTab={setActiveCenterTab}
                            onSelectTask={task => handleSelectTask(activeFeature, task)}
                            onRevealParentProject={() => {
                                if (!leftOpen) handleManualLeftOpen(true);
                                setExpandedProjects(v => (v[activeFeature.projectPath] ? v : { ...v, [activeFeature.projectPath]: true }));
                                requestReveal(`tree-project-row-${activeFeature.projectPath}`);
                            }}
                            onOpenStewardTemplates={handleOpenStewardTemplates}
                            onNewConversation={() => {
                                if (currentTask) {
                                    if (readOnly) void handleStartTaskSession(activeFeature, currentTask, 'chat', true);
                                    else handleNewTaskDraftSession(activeFeature, currentTask);
                                } else {
                                    handleNewGlobalSession(activeFeature);
                                }
                            }}
                            onOpenConversation={() => {
                                if (currentTask) {
                                    if (currentTaskSessions[0]?.sessionId) {
                                        handleSelectSession(activeFeature, currentTask, currentTaskSessions[0].sessionId);
                                    } else if (readOnly) {
                                        void handleStartTaskSession(activeFeature, currentTask, 'chat', false);
                                    } else {
                                        handleNewTaskDraftSession(activeFeature, currentTask);
                                    }
                                } else if (currentGlobalSessions[0]?.sessionId) {
                                    handleSelectGlobal(activeFeature, currentGlobalSessions[0].sessionId);
                                } else {
                                    handleNewGlobalSession(activeFeature);
                                }
                            }}
                            onDraftReady={(sessionId, target) => {
                                setExpandedProjects(v => ({ ...v, [target.projectPath]: true }));
                                setExpandedFeatures(v => ({ ...v, [target.featurePath]: true }));
                                setActiveCenterTab('chat');
                                if (target.kind === 'task' && target.taskId) {
                                    navigateSafe({
                                        project: target.projectPath,
                                        feature: target.featurePath,
                                        task: target.taskId,
                                        conversation: sessionId,
                                        author: undefined,
                                        draft: undefined,
                                    });
                                } else {
                                    navigateSafe({
                                        project: target.projectPath,
                                        feature: target.kind === 'project' ? undefined : target.featurePath,
                                        task: undefined,
                                        author: undefined,
                                        conversation: sessionId,
                                        draft: undefined,
                                    });
                                }
                            }}
                            onExecuteTask={() => {
                                if (currentTask) void handleStartTaskSession(activeFeature, currentTask, 'execute', true);
                            }}
                            onEditDelivery={tasks => props.onEditDelivery(activeFeature.featurePath, tasks)}
                            onOpenRetrospective={props.onOpenRetrospective}
                            canvasAvailable={props.canvasAvailable}
                            onOpenCanvas={props.onOpenCanvas}
                            onClearConversation={() => navigateSafe({ conversation: undefined, author: undefined })}
                            stewardPanelDirtyRef={stewardPanelDirtyRef}
                            onTaskStatusSaved={(taskId, nextStatus) => {
                                if (nextStatus) {
                                    activeBoards.updateLocalTaskStatus(activeFeature.featurePath, taskId, nextStatus);
                                }
                                void activeBoards.refreshFeature(activeFeature.featurePath).catch(() => undefined);
                            }}
                            onRefresh={async () => {
                                await activeBoards.refreshFeature(activeFeature.featurePath);
                            }}
                        />
                    </SessionFileWorkspaceProvider>
                ) : authorSessionId ? (
                    <View style={[styles.centerStage, { backgroundColor: props.surface }]} testID="project-tree-author-stage">
                        <View style={styles.centerHeader}>
                            <View style={styles.centerCrumb}>
                                {!leftOpen && (
                                    <Button variant="toolbar" label={copy.expandLeftTree} onPress={() => handleManualLeftOpen(true)}>
                                        <Ionicons name="menu-outline" size={18} color={theme.colors.textSecondary} />
                                    </Button>
                                )}
                                <Text numberOfLines={1} style={styles.crumbTask}>{t('projectGoals.authoringHint')}</Text>
                            </View>
                            <Button variant="toolbar" label={t('common.cancel')} onPress={() => navigateSafe({ author: undefined })}>
                                <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
                            </Button>
                        </View>
                        <View style={styles.flexOne}>
                            <SessionView key={authorSessionId} id={authorSessionId} embedded fullWidth />
                        </View>
                    </View>
                ) : (
                    <View style={[styles.emptyStage, { backgroundColor: props.surface }]}>
                        {!leftOpen && (
                            <Button variant="toolbar" label={copy.expandLeftTree} onPress={() => handleManualLeftOpen(true)}>
                                <Ionicons name="menu-outline" size={18} color={theme.colors.textSecondary} />
                                <Text style={styles.body}>{copy.expandLeftTree}</Text>
                            </Button>
                        )}
                        {props.loading ? (
                            <ActivityIndicator color={theme.colors.textSecondary} />
                        ) : (
                            <>
                                <Ionicons name="folder-open-outline" size={28} color={theme.colors.textSecondary} />
                                <Text style={styles.meta}>{copy.noFeatureSelected}</Text>
                                <Button variant="primary" label={copy.allLibrary} onPress={handleOpenLibrary}>
                                    <Ionicons name="library-outline" size={16} color={theme.colors.textLink} />
                                    <Text style={styles.link}>{copy.allLibrary}</Text>
                                </Button>
                            </>
                        )}
                    </View>
                )}
            </View>

            <ProjectWorkspaceLibraryModal
                visible={props.libraryOpen}
                initialTab={libraryInitialTab}
                onClose={() => {
                    if (activeMenu || Date.now() - menuDismissedAtRef.current < 350) {
                        setActiveMenu(null);
                        return;
                    }
                    setManageError(null);
                    onLibraryOpenChange(false);
                }}
                projects={projects}
                boards={activeBoards.boards}
                availableScopePaths={nonArchivedFeaturePaths}
                activeProjectPaths={activeProjectPaths}
                goalTreeProjectPaths={goalTreeProjectPaths}
                archived={archiveState.archived}
                trashed={archiveState.trashed}
                loadingArchiveState={loadingArchiveState}
                error={manageError}
                overlay={
                    activeMenu && (activeMenu.key.startsWith('archive:') || activeMenu.key.startsWith('trash:')) ? (
                        <AnchoredActionMenu menu={activeMenu} onClose={closeActiveMenu} portal={false} />
                    ) : null
                }
                onToggleProjectVisibility={handleToggleProjectVisibility}
                onToggleProjectGoalTree={handleToggleProjectGoalTree}
                onSelectProject={project => {
                    const targetFeature = project.direct?.featurePath ?? project.features[0]?.featurePath;
                    setExpandedProjects(v => ({ ...v, [project.projectPath]: true }));
                    if (targetFeature) setExpandedFeatures(v => ({ ...v, [targetFeature]: true }));
                    requestReveal(`tree-project-row-${project.projectPath}`);
                    navigateSafe({ project: project.projectPath, feature: targetFeature, task: undefined, conversation: undefined });
                }}
                onSelectGoalTarget={handleSelectGoalTarget}
                onSearchCatalog={canSearchGoalCatalog ? searchMachineGoalCatalog : undefined}
                onCreateProject={handleOpenCreateProjectDialog}
                onOpenArchiveItemMenu={handleOpenArchiveItemMenu}
                onOpenTrashItemMenu={handleOpenTrashItemMenu}
                onRequestEmptyTrash={handleRequestEmptyTrash}
                createDisabled={readOnly || offline || actionBusy || manageBusy || !machineId}
                readOnly={readOnly}
                offline={offline}
            />

            <GoalCreateOrEditDialog
                state={formDialog}
                busy={manageBusy}
                error={manageError}
                onCancel={() => {
                    setFormDialog(null);
                    setManageError(null);
                }}
                onSubmitCreate={payload => { void handleSubmitCreate(payload); }}
                onSubmitRename={payload => { void handleSubmitRename(payload); }}
                onSubmitMove={payload => { void handleSubmitMove(payload); }}
            />

            <GoalActionConfirmDialog
                state={confirmDialog}
                busy={manageBusy}
                error={manageError}
                onCancel={() => closeConfirmAndReturn(confirmDialog?.returnToLibraryTab)}
                onConfirm={() => { void handleConfirmAction(); }}
            />

            <AnchoredActionMenu
                menu={activeMenu && !(activeMenu.key.startsWith('archive:') || activeMenu.key.startsWith('trash:')) ? activeMenu : null}
                onClose={closeActiveMenu}
            />

            <ProjectStewardTemplateModal
                visible={!!stewardModalFeature}
                scopeTitle={stewardModalFeature?.title ?? activeFeature?.title ?? ''}
                scopePath={stewardModalFeature?.featurePath ?? activeFeature?.featurePath ?? ''}
                initialEngineeringPath={stewardModalFeature?.engineeringPath}
                initialProfile={stewardModalProfile}
                profileLoading={stewardModalProfileLoading}
                profileLoadError={stewardModalProfileError}
                onRetryProfileLoad={stewardModalFeature ? () => handleOpenStewardTemplates(stewardModalFeature) : undefined}
                defaultAgent={props.agent}
                busy={actionBusy}
                error={stewardModalError}
                onClose={() => {
                    stewardModalLoadSeqRef.current++;
                    setStewardModalFeature(null);
                    setStewardModalProfile(undefined);
                    setStewardModalProfileLoading(false);
                    setStewardModalProfileError(null);
                    setStewardModalError(null);
                }}
                onLaunch={handleLaunchStewardTemplate}
            />
        </View>
    );
}

type ActiveFeatureStageProps = {
    machineId: string;
    feature: ActiveWorkspaceFeature;
    task?: GoalTask;
    selectedTaskId?: string;
    boardLoaded?: boolean;
    historyLoaded?: boolean;
    allTasks: GoalTask[];
    conversationId?: string;
    authorSessionId?: string;
    draftMode?: boolean;
    globalSessions: ReturnType<typeof buildGlobalTreeSessions>;
    taskSessions: ReturnType<typeof buildTaskTreeSessions>;
    offline: boolean;
    readOnly: boolean;
    busy: boolean;
    surface: string;
    revision?: string;
    leftOpen: boolean;
    setLeftOpen: React.Dispatch<React.SetStateAction<boolean>>;
    onManualLeftOpen: (next: boolean) => void;
    onMaximizedChange: (maximized: boolean) => void;
    leftBeforeSplitRef: React.MutableRefObject<boolean>;
    autoFoldedBySplitRef: React.MutableRefObject<boolean>;
    rightOpen: boolean;
    setRightOpen: React.Dispatch<React.SetStateAction<boolean>>;
    rightTab: RightInspectorTab;
    setRightTab: React.Dispatch<React.SetStateAction<RightInspectorTab>>;
    fsScope: FileTreeScope;
    setFsScope: React.Dispatch<React.SetStateAction<FileTreeScope>>;
    splitPreference: SplitPreference;
    setSplitPreference: React.Dispatch<React.SetStateAction<SplitPreference>>;
    activeCenterTab: 'chat' | 'file';
    setActiveCenterTab: React.Dispatch<React.SetStateAction<'chat' | 'file'>>;
    onSelectTask: (task: GoalTask) => void;
    onRevealParentProject?: () => void;
    onOpenStewardTemplates: (feature: ActiveWorkspaceFeature) => void;
    onNewConversation: () => void;
    onOpenConversation: () => void;
    onDraftReady: (sessionId: string, target: GoalDraftTarget) => void;
    onExecuteTask: () => void;
    onEditDelivery: (tasks: GoalTask[]) => void;
    onOpenRetrospective?: () => void;
    canvasAvailable?: boolean;
    onOpenCanvas?: () => void;
    onClearConversation: () => void;
    stewardPanelDirtyRef: React.MutableRefObject<boolean>;
    onTaskStatusSaved?: (taskId: string, nextStatus?: GoalTask['status']) => void;
    onRefresh: () => Promise<void>;
};

function ActiveFeatureStage(props: ActiveFeatureStageProps) {
    const { machineId, feature, task, allTasks, conversationId, offline, readOnly, busy, surface } = props;
    const { theme } = useUnistyles();
    const surfaces = React.useContext(ProjectSurfaces);
    const copy = treeWorkspaceCopy();
    const workspace = useFileWorkspace()!;
    const { width: windowWidth } = useWindowDimensions();
    const { rightExpandedWidth } = useDesktopWorkspaceLayout();
    const [stageWidth, setStageWidth] = React.useState(0);
    const [chatSplitWidth, setChatSplitWidth] = React.useState<number | null>(null);
    const [draftInsertRequest, setDraftInsertRequest] = React.useState<{ sessionId: string; text: string; requestId: string } | undefined>(undefined);
    const [rolloverNotice, setRolloverNotice] = React.useState(false);
    const [crumbProjectHovered, setCrumbProjectHovered] = React.useState(false);
    const [crumbProjectFocused, setCrumbProjectFocused] = React.useState(false);

    React.useEffect(() => {
        setDraftInsertRequest(undefined);
        setRolloverNotice(false);
        setCrumbProjectHovered(false);
        setCrumbProjectFocused(false);
    }, [conversationId, props.authorSessionId, feature.featurePath, task?.id]);

    const hoverBg = surfaces ? surfaces.surface : theme.colors.surfaceHigh;
    const pressedBg = surfaces ? surfaces.pressed : theme.colors.surfacePressed;
    const selectedBg = surfaces ? surfaces.selected : theme.colors.surfaceSelected;

    const fileOpen = workspace.enabled && workspace.snapshot.open;
    const maximized = fileOpen && workspace.maximized;
    React.useEffect(() => {
        if (!fileOpen && workspace.maximized) workspace.setMaximized(false);
    }, [fileOpen, workspace.maximized, workspace.setMaximized]);
    React.useEffect(() => {
        props.onMaximizedChange(maximized);
        return () => { props.onMaximizedChange(false); };
    }, [maximized, props.onMaximizedChange]);

    const layout = resolveCenterSplitLayout({
        hasFileOpen: fileOpen,
        splitPreference: props.splitPreference,
        activeCenterTab: props.activeCenterTab,
        maximized,
        leftSidebarOpen: props.leftOpen,
        rightPanelOpen: props.rightOpen,
        viewportWidth: windowWidth,
    });

    // V2.1 core UX: entering Split View below ultra-wide auto-folds the left tree;
    // closing all files (or switching out of Split View) automatically restores it.
    const prevAutoFoldRef = React.useRef(false);
    React.useEffect(() => {
        const shouldAutoFold = layout.autoFoldLeft;
        const wasAutoFold = prevAutoFoldRef.current;
        prevAutoFoldRef.current = shouldAutoFold;

        if (!wasAutoFold && shouldAutoFold) {
            props.setActiveCenterTab('file');
            if (props.leftOpen) {
                props.leftBeforeSplitRef.current = true;
                props.autoFoldedBySplitRef.current = true;
                props.setLeftOpen(false);
            }
        } else if (wasAutoFold && !shouldAutoFold) {
            if (!fileOpen) props.setActiveCenterTab('chat');
            if (props.autoFoldedBySplitRef.current) {
                props.autoFoldedBySplitRef.current = false;
                props.setLeftOpen(props.leftBeforeSplitRef.current);
            }
        }
    }, [layout.autoFoldLeft, fileOpen]);

    const openFile = React.useCallback(
        (path: string) => {
            props.setActiveCenterTab('file');
            const alreadyOpen = !!workspace.controller.getSnapshot().documents[path];
            void workspace.openReference(path).then(() => {
                if (alreadyOpen) return workspace.controller.refresh(path);
            });
        },
        [workspace],
    );

    // Scope overview (for Global Conversation inspector; skip goalScopeRead in readOnly preview mode)
    const readOverview = React.useCallback(
        () => loadProjectScope(machineId, feature.featurePath, props.revision),
        [machineId, feature.featurePath, props.revision],
    );
    const overview = useCachedProjectResource(
        projectCacheKey('overview', machineId, feature.featurePath),
        GoalScopeOverviewSchema,
        readOverview,
        !offline && !readOnly && !task,
        props.revision,
    );

    const taskDir = task ? taskDirectoryPath(task) : undefined;
    const effectiveFsScope: FileTreeScope = task ? props.fsScope : 'project';
    const treeRootPath = effectiveFsScope === 'task' && taskDir ? taskDir : feature.featurePath;

    const listDirectory = React.useCallback(
        async (_sessionId: string, path: string) => {
            try {
                return await projectGoalRequest<{ success: boolean; entries?: DirectoryEntry[]; error?: string }>(
                    machineId,
                    readOnly ? 'goalFeatureListDirectory' : 'goalScopeListDirectory',
                    { featurePath: feature.featurePath, path },
                );
            } catch (err) {
                return { success: false, error: err instanceof Error ? err.message : String(err) };
            }
        },
        [machineId, readOnly, feature.featurePath],
    );

    const directoryCacheKey = JSON.stringify([accountKey(), machineId, treeRootPath]);
    const runtimeAccount = accountKey();
    React.useEffect(() => {
        if (!offline && treeRootPath) {
            void getDirectoryCache(directoryCacheKey).load(
                treeRootPath,
                () => listDirectory('', treeRootPath),
                () => accountRuntimeCurrent() && accountKey() === runtimeAccount,
            );
        }
    }, [directoryCacheKey, treeRootPath, listDirectory, props.revision, offline]);

    // Verify selected conversation belongs to the current task/scope
    const isAuthorSession = !!props.authorSessionId && !conversationId;
    const rawConversationId = isAuthorSession ? props.authorSessionId : conversationId;
    const activeConversationId = rawConversationId && !isProjectSessionDeleted(rawConversationId) ? rawConversationId : undefined;
    const inTaskContext = Boolean(task || (props.selectedTaskId && !props.boardLoaded));
    const knownSessions = inTaskContext ? props.taskSessions : props.globalSessions;
    const isKnownSession = knownSessions.some(s => s.sessionId === activeConversationId);
    const conversationState = useProjectConversation(
        activeConversationId,
        isAuthorSession || isKnownSession,
        metadata => {
            if (metadata.machineId !== machineId) return false;
            if (isAuthorSession) return true;
            if (task && taskDir) {
                return (
                    projectSessionMatchesTask(metadata, machineId, feature.featurePath, task.id, taskDir)
                    || (!metadata.goalBoard && isKnownSession)
                );
            }
            if (props.selectedTaskId && !props.boardLoaded) {
                if (metadata.goalAssociationSuppressed) return false;
                if (metadata.goalBoard) {
                    return (
                        metadata.goalBoard.taskId === props.selectedTaskId
                        && normalizeArchivePath(metadata.goalBoard.featurePath) === normalizeArchivePath(feature.featurePath)
                    );
                }
                return isKnownSession;
            }
            if (metadata.goalAssociationSuppressed) return false;
            return metadata.goalBoard
                ? !metadata.goalBoard.taskId && normalizeArchivePath(metadata.goalBoard.featurePath) === normalizeArchivePath(feature.featurePath)
                : normalizeArchivePath(metadata.path) === normalizeArchivePath(feature.featurePath)
                    || isKnownSession;
        },
    );
    const verifiedConversationId = conversationState.verified ? activeConversationId : undefined;
    const liveSession = verifiedConversationId ? storage.getState().sessions[verifiedConversationId] : undefined;
    const currentSessionTitle = liveSession
        ? getSessionName(liveSession)
        : isAuthorSession
          ? t('projectGoals.authoringHint')
          : knownSessions.find(s => s.sessionId === activeConversationId)?.displayTitle;

    const rightWidth = Math.min(rightExpandedWidth || 340, Math.max(290, windowWidth * 0.25));
    const canExecute =
        !!task
        && !readOnly
        && !offline
        && taskCanExecute(task)
        && !projectTaskExecutionAttempted(machineId, task)
        && !props.taskSessions.some(s => s.executed);

    const toggleSplit = () => {
        if (props.splitPreference === 'split') {
            props.setSplitPreference('tabs');
            props.setActiveCenterTab('file');
        } else {
            props.setSplitPreference('split');
        }
    };

    const effectiveStageWidth = stageWidth || 900;
    const narrowSplit = effectiveStageWidth < 660;
    const minChatWidth = narrowSplit ? 240 : workspaceChatMinWidth;
    const minDocWidth = narrowSplit ? 260 : 340;
    const availableSplitWidth = Math.max(minChatWidth + minDocWidth, effectiveStageWidth - workspaceResizeWidth);
    const maxChatSplitWidth = Math.max(
        minChatWidth,
        Math.min(Math.round(availableSplitWidth * 0.62), availableSplitWidth - minDocWidth),
    );
    const resolvedChatWidth = chatSplitWidth ? Math.min(maxChatSplitWidth, Math.max(minChatWidth, chatSplitWidth)) : undefined;

    const stewardPanelDirtyRef = props.stewardPanelDirtyRef;
    const guardLeaveStewardPanel = React.useCallback(async (action: () => void) => {
        if (props.rightTab !== 'steward' || !stewardPanelDirtyRef.current) {
            action();
            return;
        }
        const confirmed = await Modal.confirm(t('projectGoals.stewardUnsavedLeaveTitle'), '');
        if (!confirmed) return;
        stewardPanelDirtyRef.current = false;
        action();
    }, [props.rightTab, stewardPanelDirtyRef]);

    const draftTarget = React.useMemo<GoalDraftTarget>(() => {
        if (task && taskDir) {
            return {
                kind: 'task',
                projectPath: feature.projectPath,
                projectTitle: feature.projectTitle,
                featurePath: feature.featurePath,
                featureTitle: feature.isDirect ? undefined : feature.title,
                taskId: task.id,
                taskTitle: task.title,
                directory: taskDir,
            };
        }
        return {
            kind: feature.isDirect ? 'project' : 'feature',
            projectPath: feature.projectPath,
            projectTitle: feature.projectTitle,
            featurePath: feature.featurePath,
            featureTitle: feature.isDirect ? undefined : feature.title,
            directory: feature.featurePath,
        };
    }, [task, taskDir, feature]);

    const taskMissingOrLoading = !activeConversationId && Boolean(props.selectedTaskId) && (!task || !taskDir);
    const showDraftComposer = !activeConversationId
        && !readOnly
        && canCreateProjectConversation()
        && !taskMissingOrLoading
        && (Boolean(props.draftMode) || (Boolean(props.historyLoaded) && knownSessions.length === 0));

    const chatSection = (
        <View
            testID="project-tree-chat-pane"
            style={[
                styles.chatPane,
                layout.splitActive && styles.splitChatPane,
                layout.splitActive && { minWidth: minChatWidth },
                layout.splitActive && resolvedChatWidth
                    ? { width: resolvedChatWidth, flexGrow: 0, flexShrink: 0, flexBasis: resolvedChatWidth }
                    : undefined,
                !layout.showChat && styles.hiddenPane,
            ]}
        >
            {layout.splitActive && (
                <View style={styles.splitSubhead}>
                    <View style={styles.inlineRow}>
                        <Ionicons name="chatbubble-outline" size={13} color={theme.colors.textLink} />
                        <Text numberOfLines={1} style={styles.splitSubheadTitle}>
                            {currentSessionTitle || copy.currentSession}
                        </Text>
                    </View>
                    <View style={styles.inlineRow}>
                        {verifiedConversationId && !readOnly && (
                            <ProjectConversationActions
                                id={verifiedConversationId}
                                disabled={busy}
                                testIDPrefix="project-tree-split"
                                onRemoved={props.onClearConversation}
                            />
                        )}
                        <Text style={styles.splitBadge}>{copy.chatPaneLabel}</Text>
                    </View>
                </View>
            )}

            {activeConversationId && !conversationState.verified ? (
                <View style={styles.emptyCenter} testID="project-conversation-loading">
                    {!conversationState.error && !conversationState.rejected && !offline && (
                        <ActivityIndicator color={theme.colors.textSecondary} />
                    )}
                    <Text style={styles.meta}>
                        {conversationState.error || t(conversationState.rejected ? 'projectGoals.sessionUnavailable' : offline ? 'projectGoals.offlineArchive' : 'common.loading')}
                    </Text>
                    {conversationState.error && (
                        <Button label={t('common.retry')} onPress={conversationState.retry}>
                            <Text style={styles.link}>{t('common.retry')}</Text>
                        </Button>
                    )}
                </View>
            ) : verifiedConversationId ? (
                <SessionView
                    key={verifiedConversationId}
                    id={verifiedConversationId}
                    embedded
                    fullWidth
                    draftInsertRequest={draftInsertRequest?.sessionId === verifiedConversationId ? draftInsertRequest : undefined}
                    onDraftInsertConsumed={consumedId => {
                        if (draftInsertRequest?.requestId === consumedId && draftInsertRequest.sessionId === verifiedConversationId) {
                            setDraftInsertRequest(undefined);
                            setRolloverNotice(true);
                        }
                    }}
                    emptyState={appendDraft => (
                        <ProjectConversationEmptyState
                            scope={task ? 'task' : 'global'}
                            task={task ?? { title: feature.title, goal: overview.value?.goal ?? '' }}
                            archivePath={task ? undefined : feature.featurePath}
                            compact={false}
                            scrollable={false}
                            onDraft={appendDraft}
                            onOpenStewardTemplates={!task && !readOnly && !offline && canCreateProjectConversation() ? () => props.onOpenStewardTemplates(feature) : undefined}
                            onFiles={() => {
                                void guardLeaveStewardPanel(() => {
                                    props.setRightOpen(true);
                                    props.setRightTab('files');
                                });
                            }}
                        />
                    )}
                />
            ) : taskMissingOrLoading ? (
                <View style={styles.emptyCenter} testID={!props.boardLoaded && !offline ? 'project-task-loading' : 'project-task-missing'}>
                    {!props.boardLoaded && !offline && (
                        <ActivityIndicator color={theme.colors.textSecondary} />
                    )}
                    <Text style={styles.meta}>
                        {t(!props.boardLoaded && !offline ? 'projectGoals.loadingTasks' : props.boardLoaded ? 'projectGoals.taskMissing' : 'projectGoals.offlineArchive')}
                    </Text>
                </View>
            ) : showDraftComposer ? (
                <GoalDraftComposer
                    machineId={machineId}
                    target={draftTarget}
                    task={task}
                    scopeOverviewGoal={overview.value?.goal}
                    offline={offline}
                    readOnly={readOnly}
                    onOpenStewardTemplates={!task && !readOnly && !offline && canCreateProjectConversation() ? () => props.onOpenStewardTemplates(feature) : undefined}
                    onFiles={() => {
                        void guardLeaveStewardPanel(() => {
                            props.setRightOpen(true);
                            props.setRightTab('files');
                        });
                    }}
                    onNavigateReady={(sessionId, event) => props.onDraftReady(sessionId, event.target)}
                />
            ) : (
                <ProjectConversationEmptyState
                    scope={task ? 'task' : 'global'}
                    task={task ?? { title: feature.title, goal: overview.value?.goal ?? '' }}
                    archivePath={task ? undefined : feature.featurePath}
                    compact={false}
                    onStart={props.onOpenConversation}
                    onOpenStewardTemplates={!task && !readOnly && !offline && canCreateProjectConversation() ? () => props.onOpenStewardTemplates(feature) : undefined}
                    startLabel={t(knownSessions.length ? 'projectGoals.continueChat' : 'projectGoals.openChat')}
                    disabled={busy || (!knownSessions.length && (offline || !canCreateProjectConversation()))}
                    onFiles={() => {
                        void guardLeaveStewardPanel(() => {
                            props.setRightOpen(true);
                            props.setRightTab('files');
                        });
                    }}
                />
            )}
        </View>
    );

    const keepRightPanelMounted = layout.showRightPanel || (props.rightOpen && props.rightTab === 'steward');
    const rightPanel = (
        <View
            testID="project-tree-right-panel"
            style={[
                styles.rightPanel,
                { width: rightWidth, marginLeft: projectPanelGap, backgroundColor: surface },
                !layout.showRightPanel && styles.hiddenPane,
            ]}
        >
            <View style={styles.rightHeader}>
                <View style={styles.rightTabsWrap}>
                    <PanelTabs
                        activeTab={props.rightTab}
                        onTabChange={val => {
                            const next = val as RightInspectorTab;
                            if (next === props.rightTab) return;
                            void guardLeaveStewardPanel(() => props.setRightTab(next));
                        }}
                        testIDPrefix="project-tree-right"
                        tabs={[
                            { key: 'task', label: task ? copy.taskTab : copy.overviewTab, icon: task ? 'reader-outline' : 'compass-outline' },
                            { key: 'steward', label: copy.stewardTab, icon: 'sparkles-outline' },
                            { key: 'files', label: copy.filesTab, icon: 'folder-outline' },
                        ]}
                    />
                </View>
                <Button variant="toolbar" label={copy.toggleRightPanel} onPress={() => { void guardLeaveStewardPanel(() => props.setRightOpen(false)); }} testID="tree-close-right-panel">
                    <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
                </Button>
            </View>

            {props.rightTab === 'steward' ? (
                <ProjectStewardBotPanel
                    machineId={machineId}
                    scopePath={feature.featurePath}
                    projectTitle={feature.projectTitle}
                    featureTitle={feature.isDirect ? undefined : feature.title}
                    engineeringPath={feature.engineeringPath}
                    activeSession={liveSession}
                    offline={offline}
                    readOnly={readOnly}
                    revision={props.revision}
                    onOpenStewardTemplates={() => props.onOpenStewardTemplates(feature)}
                    onDirtyChange={dirty => { stewardPanelDirtyRef.current = dirty; }}
                    onDraftPrompt={(prompt, targetSessionId) => {
                        setDraftInsertRequest({
                            sessionId: targetSessionId,
                            text: prompt,
                            requestId: `steward-memory-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                        });
                        props.setActiveCenterTab('chat');
                    }}
                />
            ) : props.rightTab === 'files' ? (
                <View style={styles.flexOne}>
                    {task && (
                        <View style={styles.fsScopeBar}>
                            {([
                                ['task', copy.scopeTask],
                                ['project', copy.scopeProject],
                            ] as const).map(([scopeKey, label]) => (
                                <SelectableChip
                                    key={scopeKey}
                                    label={label}
                                    selected={effectiveFsScope === scopeKey}
                                    onPress={() => props.setFsScope(scopeKey)}
                                    testID={`tree-fs-scope-${scopeKey}`}
                                    hoverBg={hoverBg}
                                    pressedBg={pressedBg}
                                    selectedBg={selectedBg}
                                    focusColor={theme.colors.textLink}
                                    style={styles.scopeChip}
                                    textStyle={styles.scopeChipText}
                                    activeTextStyle={styles.scopeChipTextActive}
                                />
                            ))}
                        </View>
                    )}
                    <ProjectArchiveTree
                        key={treeRootPath}
                        machineId={machineId}
                        scopePath={feature.featurePath}
                        taskId={effectiveFsScope === 'task' ? task?.id : undefined}
                        sessionId={verifiedConversationId ?? ''}
                        rootPath={treeRootPath}
                        listDirectory={listDirectory}
                        cacheKey={directoryCacheKey}
                        revision={props.revision}
                        onOpenFile={openFile}
                    />
                </View>
            ) : task ? (
                <ScrollView style={styles.flexOne} contentContainerStyle={styles.inspectorBody}>
                    <View style={styles.taskQuickBar}>
                        <ProjectTaskProgress
                            machineId={machineId}
                            featurePath={feature.featurePath}
                            task={task}
                            disabled={offline || busy}
                            onSaved={nextStatus => {
                                if (props.onTaskStatusSaved) {
                                    props.onTaskStatusSaved(task.id, nextStatus);
                                    return;
                                }
                                return props.onRefresh();
                            }}
                        />
                        <View style={styles.inlineRow}>
                            {canExecute && (
                                <Button
                                    variant="primary"
                                    label={copy.execute}
                                    disabled={busy || offline}
                                    onPress={props.onExecuteTask}
                                    testID="project-tree-task-execute"
                                >
                                    <Ionicons name="play" size={14} color={theme.colors.textLink} />
                                    <Text style={styles.link}>{copy.execute}</Text>
                                </Button>
                            )}
                            {!!task.promptPath && (
                                <Button
                                    variant="toolbar"
                                    label={copy.openPromptFile}
                                    onPress={() => openFile(task.promptPath!)}
                                    testID="project-tree-open-prompt"
                                >
                                    <Ionicons name="document-text-outline" size={14} color={theme.colors.textLink} />
                                    <Text style={styles.link}>{copy.openPromptFile}</Text>
                                </Button>
                            )}
                        </View>
                    </View>

                    {(task.progress || task.nextStep) && (
                        <View style={[styles.progressCard, surfaces && { backgroundColor: surfaces.surface }]}>
                            {!!task.progress && (
                                <View style={styles.progressItem}>
                                    <Text style={styles.progressLabel}>{copy.taskProgress}</Text>
                                    <Text selectable style={styles.meta}>{task.progress}</Text>
                                </View>
                            )}
                            {!!task.nextStep && (
                                <View style={styles.progressItem}>
                                    <Text style={styles.progressLabel}>{copy.taskNextStep}</Text>
                                    <Text selectable style={styles.body}>{task.nextStep}</Text>
                                </View>
                            )}
                        </View>
                    )}

                    <ProjectTaskDetails
                        task={task}
                        number={Math.max(1, allTasks.indexOf(task) + 1)}
                        approval={<ApprovalTag task={task} />}
                        editDisabled={busy || (!props.taskSessions.length && (!canCreateProjectConversation() || offline))}
                        onEdit={props.onOpenConversation}
                        onDelivery={() => props.onEditDelivery([task])}
                        deliveryDisabled={readOnly || offline || busy}
                    >
                        {task.artifacts
                            .filter(artifact => artifact.relation === 'output')
                            .map(artifact => (
                                <DeliverableRow
                                    key={artifact.id}
                                    artifact={artifact}
                                    task={task}
                                    machineId={machineId}
                                    featurePath={feature.featurePath}
                                    refresh={props.onRefresh}
                                    openFile={openFile}
                                    offline={offline}
                                />
                            ))}
                    </ProjectTaskDetails>
                </ScrollView>
            ) : (
                <ScrollView style={styles.flexOne} contentContainerStyle={styles.overviewBody}>
                    <View style={styles.overviewTitleRow}>
                        <Text accessibilityRole="header" style={[styles.overviewTitle, styles.flexOne]}>
                            {overview.value?.title || feature.title}
                        </Text>
                        {props.onOpenRetrospective && !readOnly && (
                            <Button
                                variant="toolbar"
                                label={copy.retrospective}
                                disabled={busy || offline}
                                onPress={props.onOpenRetrospective}
                                testID="overview-open-retrospective"
                            >
                                <Ionicons name="clipboard-outline" size={14} color={theme.colors.textLink} />
                                <Text style={styles.link}>{copy.retrospective}</Text>
                            </Button>
                        )}
                    </View>
                    <View style={styles.overviewSection}>
                        <Text style={styles.sectionLabel}>{t('projectGoals.scopeGoal')}</Text>
                        <Text selectable style={styles.overviewGoal}>
                            {overview.value ? overview.value.goal || t('projectGoals.noScopeGoal') : t(overview.loading ? 'common.loading' : 'projectGoals.overviewUnavailable')}
                        </Text>
                    </View>
                    {overview.value?.indexPath && (
                        <Button variant="row" label="index.md" onPress={() => openFile(overview.value!.indexPath)} testID="project-tree-open-index">
                            <Ionicons name="document-text-outline" size={16} color={theme.colors.textLink} />
                            <Text style={styles.body}>index.md</Text>
                        </Button>
                    )}
                    <View style={styles.overviewSection} testID="overview-active-items">
                        <View style={styles.overviewSectionHead}>
                            <Text style={styles.sectionLabel}>{copy.overviewItemsTitle}</Text>
                            {!readOnly && !offline && canCreateProjectConversation() && (
                                <Button
                                    variant="toolbar"
                                    label={copy.stewardTemplates}
                                    disabled={busy}
                                    onPress={() => props.onOpenStewardTemplates(feature)}
                                    testID="overview-open-steward-templates"
                                >
                                    <Ionicons name="sparkles-outline" size={14} color={theme.colors.textLink} />
                                    <Text style={styles.link}>{copy.stewardTemplates}</Text>
                                </Button>
                            )}
                        </View>
                        {(() => {
                            const activeItems = allTasks.filter(item => item.status === 'running' || item.status === 'review' || item.status === 'blocked');
                            if (activeItems.length === 0) {
                                return (
                                    <View style={[styles.overviewItemsEmptyCard, surfaces && { backgroundColor: surfaces.surface }]}>
                                        <Text style={styles.meta}>{copy.overviewItemsEmpty}</Text>
                                    </View>
                                );
                            }
                            return activeItems.map(item => (
                                <Button
                                    key={`active-${item.id}`}
                                    variant="row"
                                    label={item.title}
                                    onPress={() => props.onSelectTask(item)}
                                    testID={`overview-active-item-${item.id}`}
                                >
                                    <View style={[styles.tag, item.status === 'blocked' ? styles.pendingTag : { backgroundColor: theme.colors.surfaceSelected }]}>
                                        <Text style={[styles.tagText, item.status === 'blocked' ? styles.pendingText : { color: theme.colors.textLink }]}>
                                            {t(`goalBoard.status.${item.status}`)}
                                        </Text>
                                    </View>
                                    <Text numberOfLines={1} style={[styles.body, styles.flexOne]}>{item.title}</Text>
                                </Button>
                            ));
                        })()}
                    </View>
                    <View style={styles.overviewSection}>
                        <Text style={styles.sectionLabel}>{t('goalBoard.allTasks')} · {allTasks.length}</Text>
                        {allTasks.map((item, idx) => {
                            const code = item.code || `TASK ${String(idx + 1).padStart(2, '0')}`;
                            const cleanTitle = stripLeadingTaskCode(item.title, code.replace(/^TASK\s*/i, ''));
                            return (
                                <Button
                                    key={item.id}
                                    variant="row"
                                    label={cleanTitle}
                                    onPress={() => props.onSelectTask(item)}
                                    testID={`overview-jump-task-${item.id}`}
                                >
                                    <Text style={styles.taskCodeBadge}>{code}</Text>
                                    <Text numberOfLines={1} style={[styles.body, styles.flexOne]}>{cleanTitle}</Text>
                                </Button>
                            );
                        })}
                    </View>
                    <Text style={styles.meta}>{copy.openFilesHint}</Text>
                </ScrollView>
            )}
        </View>
    );

    return (
        <View style={styles.workspaceRow}>
            <View
                testID="project-tree-center-stage"
                style={[styles.centerStage, { backgroundColor: surface }]}
                onLayout={e => setStageWidth(Math.round(e.nativeEvent.layout.width))}
            >
                <View style={styles.centerHeader}>
                    <View style={styles.centerCrumb}>
                        {!layout.showLeftTree && !maximized && (
                            <Button
                                variant="toolbar"
                                label={copy.expandLeftTree}
                                tooltip={copy.expandLeftTree}
                                onPress={() => props.onManualLeftOpen(true)}
                                testID="tree-expand-sidebar"
                            >
                                <Ionicons name="menu-outline" size={18} color={theme.colors.textSecondary} />
                            </Button>
                        )}
                        {!feature.isDirect && !!feature.projectTitle && feature.projectTitle.trim() !== feature.title.trim() && (
                            <>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={feature.projectTitle}
                                    onHoverIn={() => setCrumbProjectHovered(true)}
                                    onHoverOut={() => setCrumbProjectHovered(false)}
                                    onFocus={() => setCrumbProjectFocused(true)}
                                    onBlur={() => setCrumbProjectFocused(false)}
                                    onPress={props.onRevealParentProject}
                                    testID="tree-crumb-project"
                                    style={({ pressed }) => [
                                        styles.crumbProjectPill,
                                        {
                                            backgroundColor: multiplyColorOpacity(
                                                theme.colors.textLink,
                                                pressed ? 0.22 : crumbProjectHovered ? 0.18 : 0.12,
                                            ),
                                            borderColor: crumbProjectFocused
                                                ? theme.colors.textLink
                                                : multiplyColorOpacity(theme.colors.textLink, 0.28),
                                        },
                                    ]}
                                >
                                    <Text numberOfLines={1} style={[styles.crumbProjectText, { color: theme.colors.textLink }]}>
                                        {feature.projectTitle}
                                    </Text>
                                </Pressable>
                                <Text style={styles.crumbSep}>/</Text>
                            </>
                        )}
                        <Text numberOfLines={1} style={styles.crumbFeature} testID="tree-crumb-feature">{feature.title}</Text>
                        <Text style={styles.crumbSep}>/</Text>
                        <Text numberOfLines={1} style={styles.crumbTask}>
                            {task
                                ? (() => {
                                      const code = (task.code || '').replace(/^TASK\s*/i, '');
                                      const cleanTitle = stripLeadingTaskCode(task.title, code);
                                      return code ? `${code} · ${cleanTitle}` : cleanTitle;
                                  })()
                                : feature.isDirect ? copy.projectChat : copy.featureChat}
                        </Text>
                        {!layout.splitActive && (showDraftComposer ? (
                            <View style={[styles.sessionChip, { backgroundColor: selectedBg }]} testID="tree-draft-session-chip">
                                <Text numberOfLines={1} style={[styles.sessionChipText, { color: theme.colors.textLink }]}>{copy.draftSessionChip}</Text>
                            </View>
                        ) : !!currentSessionTitle && (
                            <View style={[styles.sessionChip, { backgroundColor: selectedBg }]}>
                                <Text numberOfLines={1} style={styles.sessionChipText}>{currentSessionTitle}</Text>
                            </View>
                        ))}
                    </View>

                    <View style={styles.centerActions}>
                        {!layout.splitActive && verifiedConversationId && !readOnly && (
                            <ProjectConversationActions
                                id={verifiedConversationId}
                                disabled={busy}
                                testIDPrefix="project-tree-chat"
                                onRemoved={props.onClearConversation}
                            />
                        )}
                        {verifiedConversationId && !readOnly && (
                            <Button
                                variant="toolbar"
                                selected={rolloverNotice}
                                label={rolloverNotice ? t('projectGoals.rolloverDraftReady') : copy.rolloverContext}
                                tooltip={t('projectGoals.rolloverContextTooltip')}
                                disabled={busy}
                                onPress={() => {
                                    const prompt = buildGoalContextRolloverPrompt({
                                        scopePath: feature.featurePath,
                                        taskId: task?.id,
                                        taskTitle: task?.title,
                                        taskIndexPath: task?.indexPath,
                                        language: getCurrentLanguage(),
                                    });
                                    setDraftInsertRequest({
                                        sessionId: verifiedConversationId,
                                        text: prompt,
                                        requestId: `rollover-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                                    });
                                    props.setActiveCenterTab('chat');
                                }}
                                testID="tree-context-rollover"
                            >
                                <Ionicons name="archive-outline" size={15} color={theme.colors.textLink} />
                                <Text style={styles.link}>
                                    {rolloverNotice ? t('projectGoals.rolloverDraftReady') : copy.rolloverContext}
                                </Text>
                            </Button>
                        )}
                        {fileOpen && !maximized && (
                            <>
                                {!layout.splitActive && (
                                    <View style={styles.modeSwitch}>
                                        <SelectableChip
                                            label={copy.showChatOnly}
                                            selected={props.activeCenterTab === 'chat'}
                                            onPress={() => props.setActiveCenterTab('chat')}
                                            testID="tree-center-tab-chat"
                                            hoverBg={hoverBg}
                                            pressedBg={pressedBg}
                                            selectedBg={selectedBg}
                                            focusColor={theme.colors.textLink}
                                            style={styles.modeBtn}
                                            textStyle={styles.modeBtnText}
                                        />
                                        <SelectableChip
                                            label={copy.showDocOnly}
                                            selected={props.activeCenterTab === 'file'}
                                            onPress={() => props.setActiveCenterTab('file')}
                                            testID="tree-center-tab-file"
                                            hoverBg={hoverBg}
                                            pressedBg={pressedBg}
                                            selectedBg={selectedBg}
                                            focusColor={theme.colors.textLink}
                                            style={styles.modeBtn}
                                            textStyle={styles.modeBtnText}
                                        />
                                    </View>
                                )}
                                <Button
                                    variant="toolbar"
                                    selected={layout.splitActive}
                                    label={layout.splitActive ? copy.splitOn : copy.splitOff}
                                    onPress={toggleSplit}
                                    testID="tree-toggle-split"
                                >
                                    <Ionicons name="albums-outline" size={15} color={layout.splitActive ? theme.colors.textLink : theme.colors.textSecondary} />
                                    <Text style={[styles.headerActionText, layout.splitActive && { color: theme.colors.textLink }]}>
                                        {layout.splitActive ? copy.splitOn : copy.splitOff}
                                    </Text>
                                </Button>
                            </>
                        )}
                        {props.canvasAvailable && props.onOpenCanvas && (
                            <Button
                                variant="toolbar"
                                label={copy.projectCanvas}
                                onPress={props.onOpenCanvas}
                                testID="tree-center-canvas"
                            >
                                <Ionicons name="grid-outline" size={15} color={theme.colors.textLink} />
                                <Text style={styles.link}>{copy.projectCanvas}</Text>
                            </Button>
                        )}
                        <Button
                            variant="toolbar"
                            label={copy.newSession}
                            disabled={busy || offline || !canCreateProjectConversation() || Boolean(props.draftMode)}
                            onPress={props.onNewConversation}
                            testID="tree-center-new-session"
                        >
                            <Ionicons name="add-outline" size={16} color={theme.colors.textLink} />
                            <Text style={styles.link}>{copy.newSession}</Text>
                        </Button>
                        {!maximized && (
                            <Button
                                variant="toolbar"
                                selected={props.rightOpen}
                                label={copy.toggleRightPanel}
                                onPress={() => {
                                    if (props.rightOpen) {
                                        void guardLeaveStewardPanel(() => props.setRightOpen(false));
                                    } else {
                                        props.setRightOpen(true);
                                    }
                                }}
                                testID="tree-toggle-right-panel"
                            >
                                <Ionicons
                                    name={props.rightTab === 'files' ? 'folder-outline' : props.rightTab === 'steward' ? 'sparkles-outline' : task ? 'reader-outline' : 'compass-outline'}
                                    size={15}
                                    color={props.rightOpen ? theme.colors.textLink : theme.colors.textSecondary}
                                />
                                <Text style={[styles.headerActionText, props.rightOpen && { color: theme.colors.textLink }]}>
                                    {props.rightTab === 'files' ? copy.filesTab : props.rightTab === 'steward' ? copy.stewardTab : task ? copy.taskTab : copy.overviewTab}
                                </Text>
                            </Button>
                        )}
                    </View>
                </View>

                <View style={styles.centerBody}>
                    {chatSection}
                    {layout.splitActive && (
                        <FileWorkspaceResizeHandle
                            width={resolvedChatWidth ?? Math.round(availableSplitWidth * 0.44)}
                            maximumWidth={maxChatSplitWidth}
                            onWidthChange={setChatSplitWidth}
                        />
                    )}
                    {fileOpen && (
                        <View
                            testID="project-tree-doc-pane"
                            style={[
                                styles.docPane,
                                layout.splitActive && styles.splitDocPane,
                                layout.splitActive && { minWidth: minDocWidth },
                                !layout.showDoc && styles.hiddenPane,
                            ]}
                        >
                            <FileWorkspace
                                framed={false}
                                readingSurface="inherited"
                                sessionId={verifiedConversationId ?? ''}
                                fileTreeExpanded={props.rightOpen && props.rightTab === 'files'}
                                onToggleFileTree={() => {
                                    void guardLeaveStewardPanel(() => {
                                        props.setRightOpen(true);
                                        props.setRightTab(current => (current === 'files' ? 'task' : 'files'));
                                    });
                                }}
                            />
                        </View>
                    )}
                </View>
            </View>

            {keepRightPanelMounted ? rightPanel : null}
        </View>
    );
}

const styles = StyleSheet.create(theme => ({
    root: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        padding: 10,
        gap: 8,
    },
    workspaceRow: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        flexDirection: 'row',
    },
    leftSlot: {
        alignSelf: 'stretch',
        minHeight: 0,
        flexShrink: 0,
    },
    centerStage: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        borderRadius: 13,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        overflow: 'hidden',
    },
    centerHeader: {
        minHeight: 46,
        paddingHorizontal: 10,
        paddingVertical: 6,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    centerCrumb: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    crumbProjectPill: {
        maxWidth: 140,
        flexShrink: 1,
        minWidth: 0,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 6,
        borderWidth: StyleSheet.hairlineWidth,
    },
    crumbProjectText: {
        fontSize: 11.5,
        lineHeight: 16,
        ...Typography.default('semiBold'),
    },
    crumbFeature: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        maxWidth: 150,
        flexShrink: 1,
        minWidth: 0,
        ...Typography.default(),
    },
    crumbSep: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        opacity: 0.5,
    },
    crumbTask: {
        fontSize: 13,
        color: theme.colors.text,
        flexShrink: 1,
        minWidth: 0,
        ...Typography.default('semiBold'),
    },
    sessionChip: {
        maxWidth: 180,
        flexShrink: 1,
        minWidth: 0,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 6,
    },
    sessionChipText: {
        fontSize: 11,
        color: theme.colors.textLink,
        ...Typography.default(),
    },
    centerActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
    },
    headerActionText: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    modeSwitch: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 2,
        borderRadius: 7,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        gap: 2,
    },
    modeBtn: {
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 5,
        borderWidth: 1,
        borderColor: 'transparent',
    },
    modeBtnText: {
        fontSize: 11.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    centerBody: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        flexDirection: 'row',
    },
    hiddenPane: {
        display: 'none',
    },
    chatPane: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
    },
    splitChatPane: {
        flex: 0.9,
        borderRightWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    docPane: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
    },
    splitDocPane: {
        flex: 1.14,
    },
    splitSubhead: {
        minHeight: 34,
        paddingHorizontal: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    splitSubheadTitle: {
        fontSize: 12,
        color: theme.colors.text,
        maxWidth: 220,
        ...Typography.default('semiBold'),
    },
    splitBadge: {
        fontSize: 10.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    rightPanel: {
        minHeight: 0,
        flexShrink: 0,
        borderRadius: 13,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        overflow: 'hidden',
    },
    rightHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
    },
    rightTabsWrap: {
        flex: 1,
        minWidth: 0,
    },
    fsScopeBar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingTop: 8,
        paddingBottom: 4,
    },
    scopeChip: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 5,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    scopeChipText: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    scopeChipTextActive: {
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    inspectorBody: {
        paddingBottom: 20,
    },
    taskQuickBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
        paddingHorizontal: 16,
        paddingTop: 12,
    },
    progressCard: {
        marginHorizontal: 16,
        marginTop: 10,
        padding: 12,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
        gap: 8,
    },
    progressItem: {
        gap: 2,
    },
    progressLabel: {
        fontSize: 10.5,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
    overviewBody: {
        padding: 16,
        gap: 16,
    },
    overviewTitleRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 8,
    },
    overviewTitle: {
        fontSize: 18,
        lineHeight: 26,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    overviewSection: {
        gap: 8,
    },
    overviewSectionHead: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    overviewItemsEmptyCard: {
        padding: 12,
        borderRadius: 9,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    sectionLabel: {
        fontSize: 12,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    overviewGoal: {
        fontSize: 13,
        lineHeight: 22,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    taskCodeBadge: {
        fontSize: 10.5,
        color: theme.colors.textSecondary,
        ...Typography.mono(),
    },
    deliverable: {
        gap: 8,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        padding: 10,
    },
    deliverableFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    tag: {
        borderRadius: 6,
        paddingHorizontal: 7,
        paddingVertical: 3,
    },
    tagText: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    pendingTag: {
        backgroundColor: theme.colors.box.warning.background,
    },
    pendingText: {
        color: theme.colors.markdown?.alerts?.warning?.title ?? theme.colors.box.warning.text,
        fontSize: 11,
        ...Typography.default(),
    },
    acceptedTag: {
        backgroundColor: theme.colors.surfaceSelected,
    },
    acceptedText: {
        color: theme.colors.success,
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    emptyStage: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        borderRadius: 13,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: 24,
    },
    emptyCenter: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        gap: 10,
    },
    errorBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 6,
        borderRadius: 9,
        backgroundColor: theme.colors.box.error.background,
    },
    error: {
        fontSize: 12,
        color: theme.colors.textDestructive,
        flex: 1,
        ...Typography.default(),
    },
    inlineRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    flexOne: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
    },
    body: {
        fontSize: 13,
        lineHeight: 20,
        color: theme.colors.text,
        ...Typography.default(),
    },
    meta: {
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    link: {
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textLink,
        ...Typography.default('semiBold'),
    },
}));
