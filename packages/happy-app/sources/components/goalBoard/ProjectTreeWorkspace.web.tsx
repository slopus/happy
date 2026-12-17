import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { buildGoalContextRolloverPrompt, GoalScopeOverviewSchema, type GoalArtifact, type GoalTask, type GoalTaskSession } from '@slopus/happy-wire';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { Typography } from '@/constants/Typography';
import { getCurrentLanguage, t } from '@/text';
import { Modal } from '@/modal';
import { storage, useSocketStatus } from '@/sync/storage';
import {
    canConfirmProjectDeliverable,
    canCreateProjectConversation,
    findProjectTask,
    launchProjectGoalTask,
    loadProjectScope,
    openProjectGoalConversation,
    projectFeatureFiles,
    projectGoalRequest,
    projectScopeFiles,
    projectSessionMatchesTask,
    projectTaskExecutionAttempted,
    markProjectTaskExecutionAttempt,
    clearUndispatchedProjectTaskAttempt,
    ProjectGoalLaunchError,
    taskApproval,
    taskCanExecute,
    type ProjectBoardData,
} from '@/sync/projectGoals';
import {
    getProjectLibraryRevision,
    projectLibraryOwner,
    readLibraryItems,
    subscribeProjectLibrary,
    updateLibraryItem,
} from '@/sync/projectLibrary';
import {
    getProjectSessionDeletionRevision,
    isProjectSessionDeleted,
    projectCacheKey,
    projectHistorySchema,
    readProjectCache,
    subscribeProjectSessionDeletions,
    writeProjectCache,
} from '@/sync/projectWorkspaceCache';
import { machineStartGoalAuthor, type DirectoryEntry } from '@/sync/ops';
import { getDirectoryCache } from '@/components/fileWorkspace/directoryCache';
import { SessionFileWorkspaceProvider } from '@/components/fileWorkspace/SessionFileWorkspaceProvider';
import { useFileWorkspace } from '@/components/fileWorkspace/context';
import { FileWorkspace, FileWorkspaceResizeHandle } from '@/components/fileWorkspace/FileWorkspace';
import { workspaceChatMinWidth, workspaceResizeWidth } from '@/components/fileWorkspace/documentPresentation';
import { PanelTabs } from '@/components/PanelTabs';
import { SessionView } from '@/-session/SessionView';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { getSessionName } from '@/utils/sessionUtils';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { ProjectArchiveTree } from './ProjectArchiveTree';
import { ProjectConversationActions } from './ProjectConversationActions';
import { ProjectConversationEmptyState } from './ProjectConversationEmptyState';
import { ProjectStewardTemplateModal, type ProjectStewardLaunchRequest } from './ProjectStewardTemplateModal';
import { getOrCreateStewardAttempt, settleStewardAttempt } from './stewardAttemptState';
import { ProjectSurfaces } from './ProjectSurfaces';
import { ProjectTaskDetails } from './ProjectTaskDetails';
import { ProjectTaskProgress } from './ProjectTaskProgress';
import { useCachedProjectResource } from './useProjectData';
import { useProjectConversation } from './useProjectConversation';
import { projectPanelGap } from './projectWorkspaceLayout';
import { ProjectActiveTreeSidebar, ProjectWorkspaceLibraryModal } from './ProjectActiveTreeSidebar.web';
import { taskHistoryKey, useActiveWorkspaceBoards } from './useActiveWorkspaceBoards.web';
import {
    buildGlobalTreeSessions,
    buildTaskTreeSessions,
    globalChatLocation,
    workspaceChatScopes,
    normalizeArchivePath,
    resolveActiveWorkspaceFeatures,
    resolveCenterSplitLayout,
    stripLeadingTaskCode,
    taskDirectoryPath,
    treeWorkspaceCopy,
    type ActiveWorkspaceFeature,
    type FileTreeScope,
    type RightInspectorTab,
    type SplitPreference,
    type WorkspaceStatusFilter,
} from './projectTreeWorkspaceModel.web';
import type { ProjectTreeWorkspaceProps } from './ProjectTreeWorkspace';

const requestId = () => `goal-tree-${Date.now()}-${Math.random().toString(36).slice(2)}`;
function accountKey() {
    const a = getRuntimeAccountSelection();
    return JSON.stringify([a?.key, a?.generation, a?.serverUrl]);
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
        projects,
        selectedProjectPath,
        selectedFeaturePath,
        selectedTaskId,
        selectedConversationId,
        authorSessionId,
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
    const socket = useSocketStatus();
    const connected = socket.status === 'connected';
    const deletionRevision = React.useSyncExternalStore(subscribeProjectSessionDeletions, getProjectSessionDeletionRevision, getProjectSessionDeletionRevision);
    const libraryRevision = React.useSyncExternalStore(subscribeProjectLibrary, getProjectLibraryRevision, getProjectLibraryRevision);
    const libraryOwner = projectLibraryOwner();

    const libraryItems = React.useMemo(() => readLibraryItems(machineId), [machineId, libraryOwner, libraryRevision]);
    const { all: allFeatures, active: activeFeatures } = React.useMemo(
        () => resolveActiveWorkspaceFeatures(projects, libraryItems, selectedFeaturePath),
        [projects, libraryItems, selectedFeaturePath],
    );

    const treeScopes = React.useMemo(
        () => workspaceChatScopes(activeFeatures, allFeatures, selectedProjectPath),
        [activeFeatures, allFeatures, selectedProjectPath],
    );
    const activeFeature = React.useMemo<ActiveWorkspaceFeature | undefined>(() => {
        const path = selectedFeaturePath ?? selectedProjectPath;
        if (!path) return activeFeatures[0];
        const scope = normalizeArchivePath(path);
        return treeScopes.find(item => normalizeArchivePath(item.featurePath) === scope);
    }, [selectedFeaturePath, selectedProjectPath, activeFeatures, treeScopes]);
    const selectedSessionId = selectedConversationId ?? authorSessionId;
    const locationKey = JSON.stringify([machineId, selectedProjectPath, selectedFeaturePath, selectedTaskId, selectedSessionId]);
    const latestLocationKeyRef = React.useRef(locationKey);
    latestLocationKeyRef.current = locationKey;

    const navEpochRef = React.useRef(0);
    const navigateSafe = React.useCallback(
        (patch: Parameters<ProjectTreeWorkspaceProps['onNavigate']>[0]) => {
            navEpochRef.current++;
            onNavigate(patch);
        },
        [onNavigate],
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
    const [expandedFeatures, setExpandedFeatures] = React.useState<Record<string, boolean>>({});
    const [expandedTasks, setExpandedTasks] = React.useState<Record<string, boolean>>({});
    const [expandedGlobals, setExpandedGlobals] = React.useState<Record<string, boolean>>({});

    // Default-expand the active feature and up to 2 active features so multi-project parallelism is immediately visible.
    React.useEffect(() => {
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
    }, [activeFeature?.featurePath, activeFeatures]);

    const [lastGlobalByPath, setLastGlobalByPath] = React.useState<Record<string, string>>({});
    // Reveal links from ordinary chat and Back/Forward exactly once per selection.
    React.useEffect(() => {
        const path = activeFeature?.featurePath;
        if (!path || !selectedSessionId || selectedTaskId) return;
        setLastGlobalByPath(prev => prev[path] === selectedSessionId ? prev : { ...prev, [path]: selectedSessionId });
        setExpandedFeatures(prev => prev[path] ? prev : { ...prev, [path]: true });
        setExpandedGlobals(prev => prev[path] ? prev : { ...prev, [path]: true });
    }, [activeFeature?.featurePath, selectedSessionId, selectedTaskId]);

    const filterOrSearchActive = treeQuery.trim().length > 0 || treeFilter !== 'all';

    // When search or status filter is active, expand & load all active features so 3rd/4th collapsed projects are included.
    const expandedFeaturePaths = React.useMemo(
        () =>
            activeFeatures
                .filter(item => filterOrSearchActive || expandedFeatures[item.featurePath])
                .map(item => item.featurePath),
        [activeFeatures, expandedFeatures, filterOrSearchActive],
    );
    const expandedGlobalPaths = React.useMemo(
        () =>
            treeScopes
                .filter(
                    item =>
                        filterOrSearchActive
                        || expandedGlobals[item.featurePath]
                        || (activeFeature?.featurePath === item.featurePath && !selectedTaskId),
                )
                .map(item => item.featurePath),
        [treeScopes, expandedGlobals, activeFeature?.featurePath, selectedTaskId, filterOrSearchActive],
    );

    const expandedTaskTargets = React.useMemo(() => {
        const targets: Array<{ featurePath: string; taskId: string }> = [];
        const seen = new Set<string>();
        for (const [key, open] of Object.entries(expandedTasks)) {
            if (!open) continue;
            const sep = key.lastIndexOf('::');
            if (sep <= 0) continue;
            const featurePath = key.slice(0, sep);
            const taskId = key.slice(sep + 2);
            if (!seen.has(key)) {
                seen.add(key);
                targets.push({ featurePath, taskId });
            }
        }
        if (activeFeature && selectedTaskId) {
            const key = taskHistoryKey(activeFeature.featurePath, selectedTaskId);
            if (!seen.has(key)) {
                seen.add(key);
                targets.push({ featurePath: activeFeature.featurePath, taskId: selectedTaskId });
            }
        }
        return targets;
    }, [expandedTasks, activeFeature?.featurePath, selectedTaskId]);

    const activeBoards = useActiveWorkspaceBoards({
        machineId,
        featurePaths: expandedFeaturePaths,
        globalExpandedPaths: expandedGlobalPaths,
        expandedTaskTargets,
        offline,
        readOnly,
        revision,
        selectedFeaturePath: activeFeature?.projectChatOnly ? undefined : activeFeature?.featurePath,
        selectedBoard,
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

    // Auto-expand the selected task once when selectedTaskId changes (without locking out manual collapse!).
    React.useEffect(() => {
        const resolvedId = currentTask?.id ?? selectedTaskId;
        if (activeFeature && resolvedId) {
            const key = taskHistoryKey(activeFeature.featurePath, resolvedId);
            setExpandedTasks(prev => (prev[key] ? prev : { ...prev, [key]: true }));
        }
    }, [activeFeature?.featurePath, currentTask?.id, selectedTaskId]);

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

    const handleTogglePin = React.useCallback(
        (feature: ActiveWorkspaceFeature) => {
            try {
                const nextFavorite = !feature.pinned;
                if (!nextFavorite && feature.libraryKind === 'feature') {
                    // projectLibrary.ts deletes records when !favorite && state === 'active'.
                    // If parent project was favorited, migrate favorite to remaining pinned siblings and clear parent.
                    const normProject = normalizeArchivePath(feature.projectPath);
                    const parentFav = libraryItems.find(
                        item => item.kind === 'project' && normalizeArchivePath(item.projectPath) === normProject && item.favorite,
                    );
                    if (parentFav) {
                        updateLibraryItem(machineId, 'project', parentFav.projectPath, { favorite: false, state: 'active' }, libraryOwner);
                        for (const sibling of allFeatures) {
                            if (
                                normalizeArchivePath(sibling.projectPath) === normProject
                                && normalizeArchivePath(sibling.featurePath) !== normalizeArchivePath(feature.featurePath)
                                && sibling.pinned
                                && !sibling.archived
                            ) {
                                updateLibraryItem(
                                    machineId,
                                    'feature',
                                    sibling.featurePath,
                                    { favorite: true, title: sibling.title, parentProjectPath: sibling.projectPath, state: 'active' },
                                    libraryOwner,
                                );
                            }
                        }
                    }
                }
                const targetPath = feature.libraryKind === 'project' ? feature.projectPath : feature.featurePath;
                updateLibraryItem(
                    machineId,
                    feature.libraryKind,
                    targetPath,
                    {
                        favorite: nextFavorite,
                        title: feature.title,
                        parentProjectPath: feature.projectPath,
                        state: 'active',
                    },
                    libraryOwner,
                );
                // If unpinning a direct project that also had a legacy feature-level favorite, clear it too.
                if (!nextFavorite && feature.libraryKind === 'project') {
                    const normFeat = normalizeArchivePath(feature.featurePath);
                    const legacyFeat = libraryItems.find(
                        item => item.kind === 'feature' && normalizeArchivePath(item.projectPath) === normFeat && item.favorite,
                    );
                    if (legacyFeat) {
                        updateLibraryItem(machineId, 'feature', legacyFeat.projectPath, { favorite: false, state: 'active' }, libraryOwner);
                    }
                }
            } catch (err) {
                setActionError(err instanceof Error ? err.message : String(err));
            }
        },
        [machineId, libraryOwner, libraryItems, allFeatures],
    );

    const handleNewGlobalSession = React.useCallback(
        async (feature: ActiveWorkspaceFeature) => {
            if (launchLockRef.current || actionBusy || offline || readOnly || !canCreateProjectConversation()) return;
            launchLockRef.current = true;
            setActionBusy(true);
            setActionError(null);
            const owner = accountKey();
            const epoch = navEpochRef.current;
            try {
                const res = await machineStartGoalAuthor(machineId, {
                    scopePath: feature.featurePath,
                    requestId: requestId(),
                    agent: props.agent,
                });
                if (!aliveRef.current || accountKey() !== owner) return;
                if (res.type !== 'success') throw new Error(res.type === 'error' ? res.errorMessage : t('projectGoals.sessionUnavailable'));
                const linked: GoalTaskSession = {
                    sessionId: res.sessionId,
                    title: feature.title,
                    directory: feature.featurePath,
                    updatedAt: Date.now(),
                    executed: false,
                };
                activeBoards.addLocalGlobalSession(feature.featurePath, linked);
                const cacheKey = projectCacheKey('history', machineId, feature.featurePath);
                const prev = readProjectCache(cacheKey, projectHistorySchema)?.value.sessions ?? [];
                writeProjectCache(cacheKey, { sessions: [linked, ...prev.filter(s => s.sessionId !== linked.sessionId)] });
                if (navEpochRef.current !== epoch) return;
                setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
                setExpandedGlobals(v => ({ ...v, [feature.featurePath]: true }));
                setActiveCenterTab('chat');
                navigateSafe(globalChatLocation(feature, res.sessionId));
            } catch (err) {
                if (aliveRef.current && accountKey() === owner) setActionError(err instanceof Error ? err.message : String(err));
            } finally {
                launchLockRef.current = false;
                if (aliveRef.current) setActionBusy(false);
            }
        },
        [actionBusy, offline, readOnly, machineId, props.agent, activeBoards.addLocalGlobalSession, navigateSafe],
    );

    const handleOpenStewardTemplates = React.useCallback(
        (feature: ActiveWorkspaceFeature) => {
            if (offline || readOnly || !canCreateProjectConversation()) return;
            setStewardModalError(null);
            setStewardModalFeature(feature);
        },
        [offline, readOnly],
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
            const attemptKey = JSON.stringify([owner, machineId, target.featurePath, request.templateId, request.agent, request.engineeringPath ?? '']);
            const activeAttempt = getOrCreateStewardAttempt(attemptKey, requestId);
            let settled = false;
            try {
                const res = await machineStartGoalAuthor(machineId, {
                    scopePath: target.featurePath,
                    requestId: activeAttempt.requestId,
                    agent: request.agent,
                    stewardTemplate: request.templateId,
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
                setExpandedFeatures(v => ({ ...v, [target.featurePath]: true }));
                setExpandedGlobals(v => ({ ...v, [target.featurePath]: true }));
                setActiveCenterTab('chat');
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
                setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
                setExpandedTasks(v => ({ ...v, [key]: true }));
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
            setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
            setExpandedTasks(v => ({ ...v, [key]: true }));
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
            const key = taskHistoryKey(feature.featurePath, task.id);
            setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
            setExpandedTasks(v => ({ ...v, [key]: true }));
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
            setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
            setExpandedGlobals(v => ({ ...v, [feature.featurePath]: true }));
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

    const handleToggleFeature = React.useCallback((fp: string) => {
        setExpandedFeatures(prev => ({ ...prev, [fp]: !prev[fp] }));
    }, []);
    const handleToggleTask = React.useCallback((key: string) => {
        setExpandedTasks(prev => ({ ...prev, [key]: !prev[key] }));
    }, []);
    const handleToggleGlobal = React.useCallback((fp: string) => {
        setExpandedGlobals(prev => ({ ...prev, [fp]: !prev[fp] }));
    }, []);
    const handleOpenLibrary = React.useCallback(() => onLibraryOpenChange(true), [onLibraryOpenChange]);
    const handleCollapseLeft = React.useCallback(() => handleManualLeftOpen(false), [handleManualLeftOpen]);
    const handleNewGlobalFromTree = React.useCallback((feature: ActiveWorkspaceFeature) => { void handleNewGlobalSession(feature); }, [handleNewGlobalSession]);
    const handleNewTaskFromTree = React.useCallback((feature: ActiveWorkspaceFeature, task: GoalTask) => { void handleStartTaskSession(feature, task, 'chat', true); }, [handleStartTaskSession]);
    const handleExecTaskFromTree = React.useCallback((feature: ActiveWorkspaceFeature, task: GoalTask) => { void handleStartTaskSession(feature, task, 'execute', true); }, [handleStartTaskSession]);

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
        if (pending.from === locationKey && (activeFeature?.featurePath !== pending.path || selectedSessionId || selectedTaskId)) return;
        if (navEpochRef.current !== pending.epoch || activeFeature?.featurePath !== pending.path || selectedSessionId || selectedTaskId) {
            pendingGlobal.current = null;
            return;
        }
        pending.from = undefined;
        const first = currentGlobalSessions[0];
        if (!first && activeBoards.loadingGlobal[pending.path] !== false) return;
        pendingGlobal.current = null;
        if (first) navigateSafe(globalChatLocation(activeFeature, first.sessionId));
    }, [locationKey, activeFeature, selectedSessionId, selectedTaskId, currentGlobalSessions, activeBoards.loadingGlobal, navigateSafe]);

    const currentTaskSessions = React.useMemo(
        () =>
            activeFeature && currentTask
                ? buildTaskTreeSessions(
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
                  )
                : [],
        [activeFeature, currentTask, currentBoard, activeBoards.taskHistories, liveSessions, unreadSessions, connected, machineId, deletionRevision],
    );

    const sidebarNode = (
        <ProjectActiveTreeSidebar
            machineId={machineId}
            treeScopes={treeScopes}
            activeCount={activeFeatures.length}
            allFeatures={allFeatures}
            boards={activeBoards.boards}
            loadingFeatures={activeBoards.loadingFeatures}
            errorsByFeature={activeBoards.errorsByFeature}
            globalSessionsByFeature={activeBoards.globalSessions}
            loadingGlobal={activeBoards.loadingGlobal}
            globalFailed={activeBoards.globalFailed}
            onRetryGlobal={activeBoards.refreshGlobal}
            lastGlobalByPath={lastGlobalByPath}
            taskHistories={activeBoards.taskHistories}
            loadingTasks={activeBoards.loadingTasks}
            liveSessions={liveSessions}
            unreadSessions={unreadSessions}
            connected={connected}
            deletionRevision={deletionRevision}
            query={treeQuery}
            onQueryChange={setTreeQuery}
            filter={treeFilter}
            onFilterChange={setTreeFilter}
            selectedFeaturePath={activeFeature?.featurePath}
            selectedTaskId={currentTask?.id}
            selectedConversationId={selectedSessionId}
            expandedFeatures={expandedFeatures}
            expandedTasks={expandedTasks}
            expandedGlobals={expandedGlobals}
            onToggleFeature={handleToggleFeature}
            onToggleTask={handleToggleTask}
            onToggleGlobal={handleToggleGlobal}
            onSelectGlobal={handleSelectGlobal}
            onSelectTask={handleSelectTask}
            onSelectSession={handleSelectSession}
            onNewGlobalSession={handleNewGlobalFromTree}
            onOpenStewardTemplates={handleOpenStewardTemplates}
            onNewTaskSession={handleNewTaskFromTree}
            onExecuteTask={handleExecTaskFromTree}
            onTogglePin={handleTogglePin}
            onOpenLibrary={handleOpenLibrary}
            onCollapse={handleCollapseLeft}
            busy={actionBusy}
            offline={offline}
            readOnly={readOnly}
            surface={props.surface}
        />
    );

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
                        allTasks={currentTasks}
                        conversationId={selectedConversationId}
                        authorSessionId={authorSessionId}
                        globalSessions={currentGlobalSessions}
                        taskSessions={currentTaskSessions}
                        offline={offline}
                        readOnly={readOnly}
                        busy={actionBusy}
                        surface={props.surface}
                        revision={revision}
                        leftOpen={leftOpen}
                        setLeftOpen={setLeftOpen}
                        onManualLeftOpen={handleManualLeftOpen}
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
                        sidebarNode={sidebarNode}
                        onSelectTask={task => handleSelectTask(activeFeature, task)}
                        onOpenStewardTemplates={handleOpenStewardTemplates}
                        onNewConversation={() => {
                            if (currentTask) void handleStartTaskSession(activeFeature, currentTask, 'chat', true);
                            else void handleNewGlobalSession(activeFeature);
                        }}
                        onOpenConversation={() => {
                            if (currentTask) {
                                if (currentTaskSessions[0]?.sessionId) {
                                    handleSelectSession(activeFeature, currentTask, currentTaskSessions[0].sessionId);
                                } else {
                                    void handleStartTaskSession(activeFeature, currentTask, 'chat', false);
                                }
                            } else if (currentGlobalSessions[0]?.sessionId) {
                                handleSelectGlobal(activeFeature, currentGlobalSessions[0].sessionId);
                            } else {
                                void handleNewGlobalSession(activeFeature);
                            }
                        }}
                        onExecuteTask={() => {
                            if (currentTask) void handleStartTaskSession(activeFeature, currentTask, 'execute', true);
                        }}
                        onEditDelivery={tasks => props.onEditDelivery(activeFeature.featurePath, tasks)}
                        onClearConversation={() => navigateSafe({ conversation: undefined, author: undefined })}
                        onRefresh={async () => {
                            await Promise.all([props.onRefresh(), activeBoards.refreshAll()]);
                        }}
                    />
                </SessionFileWorkspaceProvider>
            ) : (
                <View style={styles.workspaceRow}>
                    {leftOpen && <View style={styles.leftSlot}>{sidebarNode}</View>}
                    {authorSessionId ? (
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
            )}

            <ProjectWorkspaceLibraryModal
                visible={props.libraryOpen}
                onClose={() => onLibraryOpenChange(false)}
                features={allFeatures}
                onTogglePin={handleTogglePin}
                onSelectFeature={feature => {
                    setExpandedFeatures(v => ({ ...v, [feature.featurePath]: true }));
                    navigateSafe({ project: feature.projectPath, feature: feature.featurePath, task: undefined, conversation: undefined });
                }}
                onCreateProject={props.onCreateNewProject}
                createDisabled={readOnly || offline || actionBusy || !machineId}
            />

            <ProjectStewardTemplateModal
                visible={!!stewardModalFeature}
                scopeTitle={stewardModalFeature?.title ?? activeFeature?.title ?? ''}
                scopePath={stewardModalFeature?.featurePath ?? activeFeature?.featurePath ?? ''}
                initialEngineeringPath={stewardModalFeature?.engineeringPath}
                defaultAgent={props.agent}
                busy={actionBusy}
                error={stewardModalError}
                onClose={() => {
                    setStewardModalFeature(null);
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
    allTasks: GoalTask[];
    conversationId?: string;
    authorSessionId?: string;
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
    sidebarNode: React.ReactNode;
    onSelectTask: (task: GoalTask) => void;
    onOpenStewardTemplates: (feature: ActiveWorkspaceFeature) => void;
    onNewConversation: () => void;
    onOpenConversation: () => void;
    onExecuteTask: () => void;
    onEditDelivery: (tasks: GoalTask[]) => void;
    onClearConversation: () => void;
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

    React.useEffect(() => {
        setDraftInsertRequest(undefined);
        setRolloverNotice(false);
    }, [conversationId, props.authorSessionId, feature.featurePath, task?.id]);

    const hoverBg = surfaces ? surfaces.surface : theme.colors.surfaceHigh;
    const pressedBg = surfaces ? surfaces.pressed : theme.colors.surfacePressed;
    const selectedBg = surfaces ? surfaces.selected : theme.colors.surfaceSelected;

    const fileOpen = workspace.enabled && workspace.snapshot.open;
    const maximized = fileOpen && workspace.maximized;
    React.useEffect(() => {
        if (!fileOpen && workspace.maximized) workspace.setMaximized(false);
    }, [fileOpen, workspace.maximized, workspace.setMaximized]);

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
    const knownSessions = task ? props.taskSessions : props.globalSessions;
    const conversationState = useProjectConversation(
        activeConversationId,
        isAuthorSession || knownSessions.some(s => s.sessionId === activeConversationId),
        metadata => {
            if (metadata.machineId !== machineId) return false;
            if (isAuthorSession) return true;
            if (task && taskDir) {
                return (
                    projectSessionMatchesTask(metadata, machineId, feature.featurePath, task.id, taskDir)
                    || (!metadata.goalBoard && knownSessions.some(s => s.sessionId === activeConversationId))
                );
            }
            if (metadata.goalAssociationSuppressed) return false;
            return metadata.goalBoard
                ? !metadata.goalBoard.taskId && normalizeArchivePath(metadata.goalBoard.featurePath) === normalizeArchivePath(feature.featurePath)
                : normalizeArchivePath(metadata.path) === normalizeArchivePath(feature.featurePath)
                    || knownSessions.some(s => s.sessionId === activeConversationId);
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
                                props.setRightOpen(true);
                                props.setRightTab('files');
                            }}
                        />
                    )}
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
                        props.setRightOpen(true);
                        props.setRightTab('files');
                    }}
                />
            )}
        </View>
    );

    const rightPanel = (
        <View
            testID="project-tree-right-panel"
            style={[
                styles.rightPanel,
                { width: rightWidth, marginLeft: projectPanelGap, backgroundColor: surface },
            ]}
        >
            <View style={styles.rightHeader}>
                <View style={styles.rightTabsWrap}>
                    <PanelTabs
                        activeTab={props.rightTab}
                        onTabChange={val => props.setRightTab(val as RightInspectorTab)}
                        testIDPrefix="project-tree-right"
                        tabs={[
                            { key: 'task', label: task ? copy.taskTab : copy.overviewTab, icon: task ? 'reader-outline' : 'compass-outline' },
                            { key: 'files', label: copy.filesTab, icon: 'folder-outline' },
                        ]}
                    />
                </View>
                <Button variant="toolbar" label={copy.toggleRightPanel} onPress={() => props.setRightOpen(false)} testID="tree-close-right-panel">
                    <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
                </Button>
            </View>

            {props.rightTab === 'files' ? (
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
                            onSaved={props.onRefresh}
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
                    <Text accessibilityRole="header" style={styles.overviewTitle}>{overview.value?.title || feature.title}</Text>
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
                        {allTasks.map((item, idx) => (
                            <Button
                                key={item.id}
                                variant="row"
                                label={item.title}
                                onPress={() => props.onSelectTask(item)}
                                testID={`overview-jump-task-${item.id}`}
                            >
                                <Text style={styles.taskCodeBadge}>{item.code || `TASK ${String(idx + 1).padStart(2, '0')}`}</Text>
                                <Text numberOfLines={1} style={[styles.body, styles.flexOne]}>{item.title}</Text>
                            </Button>
                        ))}
                    </View>
                    <Text style={styles.meta}>{copy.openFilesHint}</Text>
                </ScrollView>
            )}
        </View>
    );

    return (
        <View style={styles.workspaceRow}>
            {layout.showLeftTree && <View style={styles.leftSlot}>{props.sidebarNode}</View>}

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
                        <Text numberOfLines={1} style={styles.crumbFeature}>{feature.title}</Text>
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
                        {!layout.splitActive && !!currentSessionTitle && (
                            <View style={[styles.sessionChip, { backgroundColor: selectedBg }]}>
                                <Text numberOfLines={1} style={styles.sessionChipText}>{currentSessionTitle}</Text>
                            </View>
                        )}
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
                        <Button
                            variant="toolbar"
                            label={copy.newSession}
                            disabled={busy || offline || !canCreateProjectConversation()}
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
                                onPress={() => props.setRightOpen(v => !v)}
                                testID="tree-toggle-right-panel"
                            >
                                <Ionicons
                                    name={props.rightTab === 'files' ? 'folder-outline' : task ? 'reader-outline' : 'compass-outline'}
                                    size={15}
                                    color={props.rightOpen ? theme.colors.textLink : theme.colors.textSecondary}
                                />
                                <Text style={[styles.headerActionText, props.rightOpen && { color: theme.colors.textLink }]}>
                                    {props.rightTab === 'files' ? copy.filesTab : task ? copy.taskTab : copy.overviewTab}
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
                                    props.setRightOpen(true);
                                    props.setRightTab(current => (current === 'files' ? 'task' : 'files'));
                                }}
                            />
                        </View>
                    )}
                </View>
            </View>

            {layout.showRightPanel && rightPanel}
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
        marginRight: projectPanelGap,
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
    crumbFeature: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        maxWidth: 160,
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
        ...Typography.default('semiBold'),
    },
    sessionChip: {
        maxWidth: 180,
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
