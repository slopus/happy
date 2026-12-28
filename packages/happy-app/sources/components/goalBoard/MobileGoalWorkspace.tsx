import * as React from 'react';
import {
    ActivityIndicator,
    Modal as RNModal,
    Platform,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type {
    GoalArchiveEntry,
    GoalAssociationTarget,
    GoalAuthorAgent,
    GoalManagedKind,
    GoalProject,
    GoalTask,
    GoalTaskSession,
    GoalTrashEntry,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { formatLastSeen } from '@/utils/sessionUtils';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { storage, useSocketStatus } from '@/sync/storage';
import { machineStartGoalAuthor } from '@/sync/ops';
import {
    archiveGoalItem,
    canCreateProjectConversation,
    createGoalItem,
    emptyGoalTrash,
    loadGoalArchiveState,
    loadGoalAssociationCatalog,
    purgeGoalItem,
    renameGoalItem,
    restoreGoalItem,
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
    projectCacheKey,
    projectHistorySchema,
    readProjectCache,
    subscribeProjectSessionDeletions,
    writeProjectCache,
} from '@/sync/projectWorkspaceCache';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { MobileProjectLibraryModal } from './MobileProjectLibraryModal';
import { subscribeGoalDraftSessionCreated } from './goalDraftEvents';
import { taskHistoryKey, useActiveWorkspaceBoards } from './useActiveWorkspaceBoards';
import {
    buildChildrenByParent,
    buildExternalWorkspaceSearchHits,
    buildGlobalTreeSessions,
    buildProjectFlatSessions,
    buildTaskTreeSessions,
    childMatchesQuery,
    computeProjectFlatCounts,
    groupActiveWorkspaceProjects,
    normalizeArchivePath,
    resolveActiveWorkspaceFeatures,
    sessionMatchesStatusFilter,
    sessionRowMatchesFilter,
    sessionRowMatchesQuery,
    stripLeadingTaskCode,
    taskDirectoryPath,
    taskMatchesFilter,
    treeWorkspaceCopy,
    workspaceChatScopes,
    type ActiveWorkspaceFeature,
    type ProjectFlatSessionItem,
    type SessionGoalScopeRef,
    type TreeSessionRow,
    type TreeSessionStatus,
    type WorkspaceExternalGoalHit,
    type WorkspaceExternalSearchHit,
    type WorkspaceLibraryTab,
    type WorkspaceProjectGroup,
    type WorkspaceStatusFilter,
} from './projectTreeWorkspaceModel';

const requestId = () => `goal-mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
function accountKey() {
    const a = getRuntimeAccountSelection();
    return JSON.stringify([a?.key, a?.generation, a?.serverUrl]);
}

function resolveWarningColor(theme: ReturnType<typeof useUnistyles>['theme']) {
    return theme.colors.markdown?.alerts?.warning?.title ?? theme.colors.permission?.fullAccess ?? theme.colors.box.warning.text;
}

function StatusDot({ status, size = 7 }: { status: TreeSessionStatus | GoalTask['status']; size?: number }) {
    const { theme } = useUnistyles();
    const color =
        status === 'running'
            ? theme.colors.textLink
            : status === 'attention' || status === 'blocked'
                ? resolveWarningColor(theme)
                : status === 'failed'
                    ? theme.colors.textDestructive
                    : status === 'completed' || status === 'done'
                        ? theme.colors.success
                        : status === 'review' || status === 'unread'
                            ? theme.colors.textLink
                            : theme.colors.textSecondary;
    const hollow = status === 'pending' || status === 'unknown' || status === 'idle' || status === 'history';
    return (
        <View
            style={{
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: hollow ? 'transparent' : color,
                borderWidth: hollow ? 1.5 : 0,
                borderColor: color,
                flexShrink: 0,
            }}
        />
    );
}

type MobileFormDialogState =
    | {
        mode: 'create';
        kind: GoalManagedKind;
        parentPath?: string;
        existingSiblingTitles: string[];
    }
    | {
        mode: 'rename';
        kind: 'project';
        targetPath: string;
        initialTitle: string;
        existingSiblingTitles: string[];
    };

type MobileConfirmDialogState =
    | {
        action: 'archive' | 'delete' | 'purge';
        kind: GoalManagedKind;
        title: string;
        targetPath?: string;
        trashId?: string;
        returnToLibraryTab?: WorkspaceLibraryTab;
    }
    | {
        action: 'emptyTrash';
        count: number;
        returnToLibraryTab?: WorkspaceLibraryTab;
    };

function joinCopy(first: string, second: string): string {
    return /[\u4e00-\u9fff]/.test(first) ? `${first}${second}` : `${first} ${second}`;
}

function managedKindLabel(kind: GoalManagedKind, copy: ReturnType<typeof treeWorkspaceCopy>): string {
    if (kind === 'project') return copy.kindProject;
    if (kind === 'feature') return copy.kindFeature;
    return copy.kindTask;
}

export type MobileGoalWorkspaceProps = {
    machineId: string;
    projects: GoalProject[];
    loading: boolean;
    offline: boolean;
    readOnly: boolean;
    agent: GoalAuthorAgent;
    revision?: string;
    dataStatusLabel?: string;
    errorMessage?: string | null;
    surface: string;
    bottomInset: number;
    onBack: () => void;
    onOpenTopMenu: () => void;
    onOpenTask: (target: { projectPath: string; featurePath: string; taskId: string; conversationId?: string }) => void;
    onOpenSession: (sessionId: string) => void;
    onNewDraftSession?: (scope: ActiveWorkspaceFeature) => void;
    onOpenStewardTemplates: (scopePath: string, projectTitle: string) => void;
    onRefreshCatalog: () => Promise<void>;
    onBoardUpdated?: (featurePath: string, board: ProjectBoardData) => void;
};

/**
 * Mobile (Android / narrow screen) Goal First workspace aligned 1:1 with PC ProjectTreeWorkspace:
 * Active Workspace tree + Manage Workspace (All / Removed / Archived / Trash), zero cover images.
 */
export function MobileGoalWorkspace(props: MobileGoalWorkspaceProps) {
    const {
        machineId,
        projects,
        loading,
        offline,
        readOnly,
        agent,
        revision,
        dataStatusLabel,
        errorMessage,
        surface,
        bottomInset,
        onBack,
        onOpenTopMenu,
        onOpenTask,
        onOpenSession,
        onNewDraftSession,
        onOpenStewardTemplates,
        onRefreshCatalog,
        onBoardUpdated,
    } = props;

    const { theme } = useUnistyles();
    const copy = treeWorkspaceCopy();
    const warningColor = resolveWarningColor(theme);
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
    const deletionRevision = React.useSyncExternalStore(
        subscribeProjectSessionDeletions,
        getProjectSessionDeletionRevision,
        getProjectSessionDeletionRevision,
    );
    const libraryRevision = React.useSyncExternalStore(
        subscribeProjectLibrary,
        getProjectLibraryRevision,
        getProjectLibraryRevision,
    );
    const libraryOwner = projectLibraryOwner();

    const aliveRef = React.useRef(true);
    React.useEffect(() => {
        aliveRef.current = true;
        return () => { aliveRef.current = false; };
    }, []);

    const [query, setQuery] = React.useState('');
    const [filter, setFilter] = React.useState<WorkspaceStatusFilter>('all');
    const [searchFocused, setSearchFocused] = React.useState(false);
    const [expandedProjects, setExpandedProjects] = React.useState<Record<string, boolean>>({});
    const [expandedFeatures, setExpandedFeatures] = React.useState<Record<string, boolean>>({});
    const [collapsedGoalSections, setCollapsedGoalSections] = React.useState<Record<string, boolean>>({});
    const [libraryOpen, setLibraryOpen] = React.useState(false);
    const [libraryInitialTab, setLibraryInitialTab] = React.useState<WorkspaceLibraryTab>('all');
    const [archiveState, setArchiveState] = React.useState<{ archived: GoalArchiveEntry[]; trashed: GoalTrashEntry[] }>({
        archived: [],
        trashed: [],
    });
    const [loadingArchiveState, setLoadingArchiveState] = React.useState(false);
    const [projectMenuTarget, setProjectMenuTarget] = React.useState<WorkspaceProjectGroup | null>(null);
    const [formDialog, setFormDialog] = React.useState<MobileFormDialogState | null>(null);
    const [formTitle, setFormTitle] = React.useState('');
    const [confirmDialog, setConfirmDialog] = React.useState<MobileConfirmDialogState | null>(null);
    const [actionBusy, setActionBusy] = React.useState(false);
    const [actionError, setActionError] = React.useState<string | null>(null);
    const [manageError, setManageError] = React.useState<string | null>(null);
    const [externalCatalogTargets, setExternalCatalogTargets] = React.useState<GoalAssociationTarget[]>([]);
    const [searchingExternalCatalog, setSearchingExternalCatalog] = React.useState(false);

    const busyLockRef = React.useRef(false);
    const archiveSeqRef = React.useRef(0);
    const externalCatalogSeqRef = React.useRef(0);

    const scopeKey = `${machineId}:${libraryOwner}`;
    const scopeRef = React.useRef(scopeKey);
    scopeRef.current = scopeKey;
    const prevScopeRef = React.useRef(scopeKey);
    React.useEffect(() => {
        if (prevScopeRef.current === scopeKey) return;
        prevScopeRef.current = scopeKey;
        archiveSeqRef.current += 1;
        externalCatalogSeqRef.current += 1;
        setExpandedProjects({});
        setExpandedFeatures({});
        setCollapsedGoalSections({});
        setQuery('');
        setFilter('all');
        setLibraryOpen(false);
        setArchiveState({ archived: [], trashed: [] });
        setLoadingArchiveState(false);
        setProjectMenuTarget(null);
        setFormDialog(null);
        setConfirmDialog(null);
        setActionError(null);
        setManageError(null);
        setExternalCatalogTargets([]);
        setSearchingExternalCatalog(false);
    }, [scopeKey]);

    const libraryItems = React.useMemo(() => readLibraryItems(machineId), [machineId, libraryOwner, libraryRevision]);
    const { all: allFeatures, active: activeFeatures } = React.useMemo(
        () => resolveActiveWorkspaceFeatures(projects, libraryItems),
        [projects, libraryItems],
    );
    const treeScopes = React.useMemo(
        () => workspaceChatScopes(activeFeatures, allFeatures),
        [activeFeatures, allFeatures],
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

    // Default-expand up to 2 active projects on mount (matching PC behavior).
    React.useEffect(() => {
        setExpandedProjects(prev => {
            let changed = false;
            const next = { ...prev };
            for (const group of projectGroups.slice(0, 2)) {
                if (next[group.projectPath] === undefined) {
                    next[group.projectPath] = true;
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
    }, [projectGroups]);

    const trimmedQuery = query.trim();
    const q = trimmedQuery.toLowerCase();
    const filterActive = filter !== 'all';
    const filterOrSearchActive = q.length > 0 || filterActive;

    const expandedFeaturePaths = React.useMemo(
        () => activeFeatures
            .filter(item => filterOrSearchActive || !!expandedProjects[item.projectPath])
            .map(item => item.featurePath),
        [activeFeatures, expandedProjects, filterOrSearchActive],
    );
    const expandedGlobalPaths = React.useMemo(
        () => treeScopes
            .filter(item => filterOrSearchActive || !!expandedProjects[item.projectPath])
            .map(item => item.featurePath),
        [treeScopes, expandedProjects, filterOrSearchActive],
    );

    const activeBoards = useActiveWorkspaceBoards({
        machineId,
        featurePaths: expandedFeaturePaths,
        globalExpandedPaths: expandedGlobalPaths,
        expandedTaskTargets: [],
        autoLoadBoardTaskHistories: true,
        offline,
        readOnly,
        revision,
        onBoardUpdated,
    });

    const nonArchivedFeaturePaths = React.useMemo(() => {
        const set = new Set<string>();
        for (const item of allFeatures) {
            if (!item.archived) set.add(normalizeArchivePath(item.featurePath));
        }
        return set;
    }, [allFeatures]);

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

    const nonArchivedProjectPaths = React.useMemo(() => {
        const set = new Set<string>();
        const libByProj = new Map<string, ProjectLibraryEntry>();
        for (const item of libraryItems) {
            if (item.kind === 'project') libByProj.set(normalizeArchivePath(item.projectPath), item);
        }
        for (const item of allFeatures) {
            if (!item.archived) set.add(normalizeArchivePath(item.projectPath));
        }
        for (const project of projects) {
            if (project.direct || project.features.length > 0) continue;
            const normProj = normalizeArchivePath(project.projectPath);
            const entry = libByProj.get(normProj);
            if (entry?.state !== 'archived' && entry?.state !== 'deleted') set.add(normProj);
        }
        return set;
    }, [allFeatures, projects, libraryItems]);

    const refreshArchiveState = React.useCallback(async (force = false) => {
        if (!machineId || offline || readOnly) return;
        const reqScope = scopeRef.current;
        const owner = accountKey();
        const seq = ++archiveSeqRef.current;
        setLoadingArchiveState(true);
        try {
            const next = await loadGoalArchiveState(machineId, force ? `${revision ?? ''}:${seq}` : revision);
            if (aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && scopeRef.current === reqScope && archiveSeqRef.current === seq) {
                setArchiveState(next);
            }
        } catch {
            // Gracefully degrade when offline or daemon does not support archive state yet.
        } finally {
            if (aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && scopeRef.current === reqScope && archiveSeqRef.current === seq) {
                setLoadingArchiveState(false);
            }
        }
    }, [machineId, offline, readOnly, revision]);

    React.useEffect(() => {
        void refreshArchiveState(false);
    }, [refreshArchiveState]);

    React.useEffect(() => {
        if (libraryOpen) void refreshArchiveState(true);
    }, [libraryOpen, refreshArchiveState]);

    const searchMachineGoalCatalog = React.useCallback(async (queryText: string): Promise<GoalAssociationTarget[]> => {
        const trimmed = queryText.trim();
        if (!trimmed || !canSearchGoalCatalog) return [];
        const page = await loadGoalAssociationCatalog(machineId, { query: trimmed, limit: 80 });
        return page.items;
    }, [canSearchGoalCatalog, machineId]);

    React.useEffect(() => {
        const seq = ++externalCatalogSeqRef.current;
        if (!trimmedQuery || !canSearchGoalCatalog) {
            setExternalCatalogTargets([]);
            setSearchingExternalCatalog(false);
            return;
        }
        const owner = accountKey();
        setSearchingExternalCatalog(true);
        let active = true;
        const timer = setTimeout(() => {
            void searchMachineGoalCatalog(trimmedQuery)
                .then(items => {
                    if (!active || !aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner || externalCatalogSeqRef.current !== seq) return;
                    setExternalCatalogTargets(items);
                })
                .catch(() => {
                    if (!active || !aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner || externalCatalogSeqRef.current !== seq) return;
                    setExternalCatalogTargets([]);
                })
                .finally(() => {
                    if (active && aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && externalCatalogSeqRef.current === seq) {
                        setSearchingExternalCatalog(false);
                    }
                });
        }, 150);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [trimmedQuery, canSearchGoalCatalog, searchMachineGoalCatalog, revision]);

    const pinFallbackGroupsExcept = React.useCallback((excludeNormPath?: string) => {
        for (const group of projectGroups) {
            const normGroup = normalizeArchivePath(group.projectPath);
            if (group.ephemeral || (excludeNormPath && normGroup === excludeNormPath)) continue;
            updateLibraryItem(
                machineId,
                'project',
                group.projectPath,
                { favorite: true, hiddenFromWorkspace: false, title: group.title, state: 'active' },
                libraryOwner,
            );
        }
    }, [machineId, libraryOwner, projectGroups]);

    const handleToggleProjectVisibility = React.useCallback(
        (project: Pick<GoalProject, 'projectPath' | 'title'>, currentlyInWorkspace: boolean) => {
            try {
                const normTarget = normalizeArchivePath(project.projectPath);
                const hasExplicitPins = allFeatures.some(item => item.pinned && !item.archived);
                if (currentlyInWorkspace) {
                    if (!hasExplicitPins) {
                        pinFallbackGroupsExcept(normTarget);
                    }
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
                    if (!hasExplicitPins) {
                        pinFallbackGroupsExcept(normTarget);
                    }
                    updateLibraryItem(
                        machineId,
                        'project',
                        project.projectPath,
                        { favorite: true, hiddenFromWorkspace: false, title: project.title, state: 'active' },
                        libraryOwner,
                    );
                    setExpandedProjects(v => ({ ...v, [project.projectPath]: true }));
                }
            } catch (err) {
                setActionError(err instanceof Error ? err.message : String(err));
            }
        },
        [machineId, libraryOwner, libraryItems, allFeatures, pinFallbackGroupsExcept],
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
                    setCollapsedGoalSections(v => {
                        if (!v[project.projectPath]) return v;
                        const next = { ...v };
                        delete next[project.projectPath];
                        return next;
                    });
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
        async (scope: ActiveWorkspaceFeature) => {
            if (offline || readOnly || !canCreateProjectConversation()) return;
            if (onNewDraftSession) {
                setActionError(null);
                setExpandedProjects(v => ({ ...v, [scope.projectPath]: true }));
                onNewDraftSession(scope);
                return;
            }
            if (busyLockRef.current || actionBusy) return;
            busyLockRef.current = true;
            setActionBusy(true);
            setActionError(null);
            const reqScope = scopeRef.current;
            const owner = accountKey();
            try {
                const res = await machineStartGoalAuthor(machineId, {
                    scopePath: scope.featurePath,
                    requestId: requestId(),
                    agent,
                });
                if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner || scopeRef.current !== reqScope) return;
                if (res.type !== 'success') {
                    throw new Error(res.type === 'error' ? res.errorMessage : t('projectGoals.sessionUnavailable'));
                }
                const linked: GoalTaskSession = {
                    sessionId: res.sessionId,
                    title: scope.title,
                    directory: scope.featurePath,
                    updatedAt: Date.now(),
                    executed: false,
                };
                activeBoards.addLocalGlobalSession(scope.featurePath, linked);
                const cacheKey = projectCacheKey('history', machineId, scope.featurePath);
                const prev = readProjectCache(cacheKey, projectHistorySchema)?.value.sessions ?? [];
                writeProjectCache(cacheKey, { sessions: [linked, ...prev.filter(s => s.sessionId !== linked.sessionId)] });
                setExpandedProjects(v => ({ ...v, [scope.projectPath]: true }));
                onOpenSession(res.sessionId);
            } catch (err) {
                if (aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && scopeRef.current === reqScope) {
                    setActionError(err instanceof Error ? err.message : String(err));
                }
            } finally {
                busyLockRef.current = false;
                if (aliveRef.current) setActionBusy(false);
            }
        },
        [actionBusy, offline, readOnly, machineId, agent, activeBoards.addLocalGlobalSession, onOpenSession, onNewDraftSession],
    );

    const clearLibraryFavoritesForPaths = React.useCallback((paths: string[]) => {
        const normalized = paths.map(normalizeArchivePath);
        for (const entry of readLibraryItems(machineId)) {
            const normEntry = normalizeArchivePath(entry.projectPath);
            if (normalized.some(p => normEntry === p || normEntry.startsWith(`${p}/`))) {
                updateLibraryItem(machineId, entry.kind, entry.projectPath, { favorite: false, hiddenFromWorkspace: false, state: 'active' }, libraryOwner);
            }
        }
    }, [machineId, libraryOwner]);

    const openCreateProjectForm = React.useCallback(() => {
        if (offline || readOnly) return;
        setManageError(null);
        setFormTitle('');
        setFormDialog({
            mode: 'create',
            kind: 'project',
            existingSiblingTitles: projects.map(p => p.title),
        });
    }, [offline, readOnly, projects]);

    const handleSubmitForm = React.useCallback(async () => {
        if (!formDialog || busyLockRef.current || offline || readOnly) return;
        const trimmed = formTitle.trim();
        if (!trimmed) return;
        const duplicate = formDialog.existingSiblingTitles.some(item => item.trim().toLowerCase() === trimmed.toLowerCase());
        if (duplicate) {
            setManageError(copy.duplicateNameError(managedKindLabel(formDialog.kind, copy)));
            return;
        }
        busyLockRef.current = true;
        setActionBusy(true);
        setManageError(null);
        const reqScope = scopeRef.current;
        const owner = accountKey();
        try {
            if (formDialog.mode === 'create') {
                const res = await createGoalItem(machineId, {
                    kind: formDialog.kind,
                    parentPath: formDialog.parentPath,
                    title: trimmed,
                });
                if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner || scopeRef.current !== reqScope) return;
                if (formDialog.kind === 'project' && res.projectPath) {
                    const hasExplicitPins = allFeatures.some(item => item.pinned && !item.archived);
                    if (!hasExplicitPins) {
                        pinFallbackGroupsExcept(normalizeArchivePath(res.projectPath));
                    }
                    updateLibraryItem(
                        machineId,
                        'project',
                        res.projectPath,
                        { favorite: true, hiddenFromWorkspace: false, title: trimmed, state: 'active' },
                        libraryOwner,
                    );
                    setExpandedProjects(v => ({ ...v, [res.projectPath!]: true }));
                } else if (formDialog.parentPath) {
                    const parentProject = projects.find(p => normalizeArchivePath(p.projectPath) === normalizeArchivePath(formDialog.parentPath!));
                    if (parentProject) {
                        updateLibraryItem(
                            machineId,
                            'project',
                            parentProject.projectPath,
                            { showGoalTree: true, title: parentProject.title },
                            libraryOwner,
                        );
                        setExpandedProjects(v => ({ ...v, [parentProject.projectPath]: true }));
                    }
                    if (res.featurePath) {
                        void activeBoards.refreshFeature(res.featurePath);
                    }
                }
            } else {
                await renameGoalItem(machineId, {
                    kind: 'project',
                    targetPath: formDialog.targetPath,
                    title: trimmed,
                });
                if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner || scopeRef.current !== reqScope) return;
            }
            setFormDialog(null);
            setFormTitle('');
            void onRefreshCatalog();
        } catch (err) {
            if (aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && scopeRef.current === reqScope) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            busyLockRef.current = false;
            if (aliveRef.current) setActionBusy(false);
        }
    }, [formDialog, formTitle, offline, readOnly, copy, machineId, libraryOwner, allFeatures, pinFallbackGroupsExcept, projects, activeBoards.refreshFeature, onRefreshCatalog]);

    const handleConfirmAction = React.useCallback(async () => {
        if (!confirmDialog || busyLockRef.current || offline || readOnly) return;
        busyLockRef.current = true;
        setActionBusy(true);
        setManageError(null);
        const reqScope = scopeRef.current;
        const owner = accountKey();
        const returnTab = confirmDialog.returnToLibraryTab;
        try {
            if (confirmDialog.action === 'emptyTrash') {
                await emptyGoalTrash(machineId);
            } else if (confirmDialog.action === 'archive' && confirmDialog.targetPath) {
                await archiveGoalItem(machineId, { kind: confirmDialog.kind, targetPath: confirmDialog.targetPath });
                clearLibraryFavoritesForPaths([confirmDialog.targetPath]);
            } else if (confirmDialog.action === 'delete' && confirmDialog.targetPath) {
                await trashGoalItem(machineId, { kind: confirmDialog.kind, targetPath: confirmDialog.targetPath });
                clearLibraryFavoritesForPaths([confirmDialog.targetPath]);
            } else if (confirmDialog.action === 'purge' && confirmDialog.trashId) {
                await purgeGoalItem(machineId, { entryId: confirmDialog.trashId });
            }
            if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner || scopeRef.current !== reqScope) return;
            setConfirmDialog(null);
            try {
                await Promise.all([onRefreshCatalog(), refreshArchiveState(true)]);
            } catch {
                // Mutation already succeeded; catalog will reconcile on next refresh.
            }
            if (returnTab && aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && scopeRef.current === reqScope) {
                setLibraryInitialTab(returnTab);
                setLibraryOpen(true);
            }
        } catch (err) {
            if (aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && scopeRef.current === reqScope) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            busyLockRef.current = false;
            if (aliveRef.current) setActionBusy(false);
        }
    }, [confirmDialog, offline, readOnly, machineId, clearLibraryFavoritesForPaths, onRefreshCatalog, refreshArchiveState]);

    const handleRestoreArchive = React.useCallback(async (entry: GoalArchiveEntry) => {
        if (busyLockRef.current || offline || readOnly) return;
        busyLockRef.current = true;
        setActionBusy(true);
        setManageError(null);
        const reqScope = scopeRef.current;
        const owner = accountKey();
        try {
            await restoreGoalItem(machineId, { source: 'archive', entryId: entry.id });
            if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner || scopeRef.current !== reqScope) return;
            await Promise.all([onRefreshCatalog(), refreshArchiveState(true)]);
        } catch (err) {
            if (aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && scopeRef.current === reqScope) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            busyLockRef.current = false;
            if (aliveRef.current) setActionBusy(false);
        }
    }, [offline, readOnly, machineId, onRefreshCatalog, refreshArchiveState]);

    const handleRestoreTrash = React.useCallback(async (entry: GoalTrashEntry) => {
        if (busyLockRef.current || offline || readOnly) return;
        busyLockRef.current = true;
        setActionBusy(true);
        setManageError(null);
        const reqScope = scopeRef.current;
        const owner = accountKey();
        try {
            await restoreGoalItem(machineId, { source: 'trash', entryId: entry.id });
            if (!aliveRef.current || !accountRuntimeCurrent() || accountKey() !== owner || scopeRef.current !== reqScope) return;
            await Promise.all([onRefreshCatalog(), refreshArchiveState(true)]);
        } catch (err) {
            if (aliveRef.current && accountRuntimeCurrent() && accountKey() === owner && scopeRef.current === reqScope) {
                setManageError(err instanceof Error ? err.message : String(err));
            }
        } finally {
            busyLockRef.current = false;
            if (aliveRef.current) setActionBusy(false);
        }
    }, [offline, readOnly, machineId, onRefreshCatalog, refreshArchiveState]);

    const evaluateScope = (scope: ActiveWorkspaceFeature, parentMatchedQuery: boolean) => {
        const board = scope.projectChatOnly ? undefined : activeBoards.boards[scope.featurePath];
        const tasks = board?.snapshot.tasks ?? [];
        const globalRows = buildGlobalTreeSessions(
            activeBoards.globalSessions[scope.featurePath] ?? [],
            liveSessions,
            unreadSessions,
            connected,
            machineId,
            scope.featurePath,
        );
        const taskSessionsMap: Record<string, TreeSessionRow[]> = {};
        for (const task of tasks) {
            const historyKey = taskHistoryKey(scope.featurePath, task.id);
            taskSessionsMap[task.id] = buildTaskTreeSessions(
                board?.sessions[task.id] ?? [],
                activeBoards.taskHistories[historyKey] ?? [],
                liveSessions,
                unreadSessions,
                connected,
                {
                    machineId,
                    featurePath: scope.featurePath,
                    taskId: task.id,
                    directory: taskDirectoryPath(task),
                },
            );
        }
        const scopeMatchedQuery = parentMatchedQuery || !q || `${scope.projectTitle} ${scope.title}`.toLowerCase().includes(q);
        const filteredGlobalRows = globalRows.filter(
            s => (scopeMatchedQuery || sessionRowMatchesQuery(s, q, childrenByParent))
                && sessionRowMatchesFilter(s, filter, childrenByParent),
        );
        const filteredTasks = tasks.filter(
            task => taskMatchesFilter(task, taskSessionsMap[task.id] ?? [], query, filter, scopeMatchedQuery, childrenByParent),
        );
        const hasLoadedBoard = !!board || !!scope.projectChatOnly;
        return {
            scope,
            board,
            tasks,
            globalRows,
            taskSessionsMap,
            filteredGlobalRows,
            filteredTasks,
            hasLoadedBoard,
        };
    };

    const visibleProjectPaths = new Set<string>();
    const visibleFeaturePaths = new Set<string>();
    const loadedVisibleFeaturePaths = new Set<string>();
    const visibleSessionIds = new Set<string>();
    let visibleProjectCount = 0;

    const goalTintBg = multiplyColorOpacity(theme.colors.textLink, 0.06);
    const goalTintBorder = multiplyColorOpacity(theme.colors.textLink, 0.28);
    const goalBadgeBg = multiplyColorOpacity(theme.colors.textLink, 0.14);

    const handleSelectFlatSession = (item: ProjectFlatSessionItem) => {
        if (item.task) {
            onOpenTask({
                projectPath: item.scope.projectPath,
                featurePath: item.scope.featurePath,
                taskId: item.task.id,
                conversationId: item.session.sessionId,
            });
        } else {
            onOpenSession(item.session.sessionId);
        }
    };

    const renderTasksSection = (evalScope: ReturnType<typeof evaluateScope>) => {
        const { scope, filteredTasks, taskSessionsMap, hasLoadedBoard } = evalScope;
        const isLoading = !!activeBoards.loadingFeatures[scope.featurePath];
        const featureError = activeBoards.errorsByFeature[scope.featurePath];

        return (
            <>
                {isLoading && !hasLoadedBoard && (
                    <View style={styles.loadingRow}>
                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        <Text style={styles.mutedHint}>{copy.loadingTasks}</Text>
                    </View>
                )}
                {featureError && !hasLoadedBoard && (
                    <Text numberOfLines={2} style={styles.errorText}>{featureError}</Text>
                )}
                {filteredTasks.map((task, idx) => {
                    const allTaskSessions = taskSessionsMap[task.id] ?? [];
                    const compactCode = (task.code || String(idx + 1).padStart(2, '0')).replace(/^TASK\s*/i, '');
                    const cleanTitle = stripLeadingTaskCode(task.title, compactCode);
                    return (
                        <Pressable
                            key={task.id}
                            testID={`mobile-tree-task-${task.id}`}
                            accessibilityRole="button"
                            accessibilityLabel={`${task.code || compactCode} · ${cleanTitle}`}
                            onPress={() => onOpenTask({
                                projectPath: scope.projectPath,
                                featurePath: scope.featurePath,
                                taskId: task.id,
                            })}
                            style={({ pressed }) => [
                                styles.taskRow,
                                pressed && { backgroundColor: theme.colors.surfacePressed },
                            ]}
                        >
                            <StatusDot status={task.status} size={7} />
                            <Text style={styles.taskCode}>{compactCode}</Text>
                            <Text numberOfLines={1} style={styles.taskTitle}>{cleanTitle}</Text>
                            {allTaskSessions.length > 0 && (
                                <Text style={styles.mutedCount}>{allTaskSessions.length}</Text>
                            )}
                        </Pressable>
                    );
                })}
            </>
        );
    };

    const projectNodes = projectGroups.map(group => {
        visibleProjectPaths.add(normalizeArchivePath(group.projectPath));
        if (!group.projectScope.projectChatOnly) {
            const normDirect = normalizeArchivePath(group.projectScope.featurePath);
            visibleFeaturePaths.add(normDirect);
            if (activeBoards.boards[group.projectScope.featurePath]) {
                loadedVisibleFeaturePaths.add(normDirect);
            }
        }
        for (const f of group.features) {
            const normFeat = normalizeArchivePath(f.featurePath);
            visibleFeaturePaths.add(normFeat);
            if (activeBoards.boards[f.featurePath]) {
                loadedVisibleFeaturePaths.add(normFeat);
            }
        }

        const projectMatchedQuery = !q || group.title.toLowerCase().includes(q);
        const projectScopeEval = evaluateScope(group.projectScope, projectMatchedQuery);
        const featureEvals = group.features.map(feature => evaluateScope(feature, projectMatchedQuery));

        const allFlatSessions = buildProjectFlatSessions(projectScopeEval, featureEvals, childrenByParent);
        for (const item of allFlatSessions) {
            visibleSessionIds.add(item.session.sessionId);
            for (const child of childrenByParent[item.session.sessionId] ?? []) {
                if (child.sessionId) visibleSessionIds.add(child.sessionId);
            }
        }
        const projectCounts = computeProjectFlatCounts(allFlatSessions, childrenByParent);
        const flatItemMatchesDirectly = (item: ProjectFlatSessionItem) =>
            projectMatchedQuery
            || !q
            || item.session.displayTitle.toLowerCase().includes(q)
            || (item.contextLabel ?? '').toLowerCase().includes(q)
            || item.scope.title.toLowerCase().includes(q)
            || (item.task?.id ?? '').toLowerCase().includes(q)
            || (item.task?.legacyIds ?? []).some(id => id.toLowerCase().includes(q));
        const filteredFlatSessions = allFlatSessions.filter(item => {
            if (flatItemMatchesDirectly(item)) {
                return sessionRowMatchesFilter(item.session, filter, childrenByParent);
            }
            const children = childrenByParent[item.session.sessionId] ?? [];
            return children.some(
                c => childMatchesQuery(c, q) && (!filterActive || sessionMatchesStatusFilter(c.status, filter)),
            );
        });

        const directTasks = !group.projectScope.projectChatOnly ? projectScopeEval.filteredTasks : [];
        const visibleFeatureEvals = featureEvals.filter(item => {
            if (!filterActive && !q) return true;
            if (filterActive) return item.filteredTasks.length > 0;
            return projectMatchedQuery || item.scope.title.toLowerCase().includes(q) || item.filteredTasks.length > 0;
        });
        const totalGoalTasks = (!group.projectScope.projectChatOnly ? projectScopeEval.tasks.length : 0)
            + featureEvals.reduce((sum, item) => sum + item.tasks.length, 0);
        const hasVisibleGoals = directTasks.length > 0 || visibleFeatureEvals.length > 0;
        const hasMatchingGoalByQuery = q.length > 0
            && !projectMatchedQuery
            && (
                directTasks.length > 0
                || visibleFeatureEvals.some(item => item.scope.title.toLowerCase().includes(q) || item.filteredTasks.length > 0)
            );
        const hasMatchingGoalByFilter = filterActive
            && group.showGoalTree
            && (directTasks.length > 0 || visibleFeatureEvals.some(item => item.filteredTasks.length > 0));
        const showGoalSection = q.length > 0
            ? (hasMatchingGoalByQuery || (group.showGoalTree && hasVisibleGoals))
            : filterActive
                ? hasMatchingGoalByFilter
                : group.showGoalTree;

        const groupVisible = filterActive
            ? (filteredFlatSessions.length > 0 || hasMatchingGoalByFilter || hasMatchingGoalByQuery)
            : (projectMatchedQuery || filteredFlatSessions.length > 0 || hasMatchingGoalByQuery);
        if (!groupVisible) return null;

        visibleProjectCount++;
        const isProjectOpen = !!expandedProjects[group.projectPath] || q.length > 0 || filterActive;
        const goalSectionOpen = q.length > 0 || filterActive || !collapsedGoalSections[group.projectPath];
        const allScopes = [group.projectScope, ...group.features];
        const failedGlobalScope = allScopes.find(scope => activeBoards.globalFailed[scope.featurePath] && !offline);
        const failedBoardScope = allScopes.find(
            scope => !scope.projectChatOnly && !!activeBoards.errorsByFeature[scope.featurePath] && !activeBoards.boards[scope.featurePath] && !offline,
        );
        const isLoadingProject = allScopes.some(
            scope =>
                (!scope.projectChatOnly && !!activeBoards.loadingFeatures[scope.featurePath] && !activeBoards.boards[scope.featurePath])
                || (!!activeBoards.loadingGlobal[scope.featurePath] && !(activeBoards.globalSessions[scope.featurePath]?.length)),
        );
        const noGoalItems = totalGoalTasks === 0
            && visibleFeatureEvals.length === 0
            && (group.projectScope.projectChatOnly || (projectScopeEval.hasLoadedBoard && !activeBoards.errorsByFeature[group.projectScope.featurePath]));

        return (
            <View
                key={group.projectPath}
                testID={`mobile-tree-project-${group.projectPath}`}
                style={[styles.projectCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
            >
                <View style={styles.projectRow}>
                    <Pressable
                        testID={`mobile-tree-project-toggle-${group.projectPath}`}
                        accessibilityRole="button"
                        accessibilityLabel={`${isProjectOpen ? copy.collapseLabel : copy.expandLabel} ${group.title}`}
                        accessibilityState={{ expanded: isProjectOpen }}
                        onPress={() => setExpandedProjects(prev => ({ ...prev, [group.projectPath]: !prev[group.projectPath] }))}
                        style={({ pressed }) => [
                            styles.projectToggleBtn,
                            pressed && { backgroundColor: theme.colors.surfacePressed },
                        ]}
                    >
                        <Ionicons
                            name={isProjectOpen ? 'chevron-down' : 'chevron-forward'}
                            size={14}
                            color={theme.colors.textSecondary}
                        />
                        <View
                            style={[
                                styles.projectGlyph,
                                { backgroundColor: group.showGoalTree ? goalBadgeBg : theme.colors.surfaceHigh },
                            ]}
                        >
                            <Ionicons
                                name={group.showGoalTree ? 'git-branch-outline' : (isProjectOpen ? 'folder-open-outline' : 'folder-outline')}
                                size={15}
                                color={group.showGoalTree ? theme.colors.textLink : theme.colors.textSecondary}
                            />
                        </View>
                        <Text numberOfLines={2} style={styles.projectTitle}>{group.title}</Text>
                        {group.showGoalTree && (
                            <View style={[styles.goalBadge, { backgroundColor: goalBadgeBg }]}>
                                <Text style={[styles.goalBadgeText, { color: theme.colors.textLink }]}>{copy.goalBadge}</Text>
                            </View>
                        )}
                    </Pressable>

                    <View style={styles.badgeRow}>
                        {projectCounts.running > 0 && (
                            <View style={[styles.countPill, { backgroundColor: theme.colors.activityBadge.runningBackground }]}>
                                <Text style={[styles.countPillText, { color: theme.colors.activityBadge.runningText }]}>
                                    {projectCounts.running}
                                </Text>
                            </View>
                        )}
                        {projectCounts.attention > 0 && (
                            <View style={[styles.countPill, { backgroundColor: theme.colors.activityBadge.notificationBackground }]}>
                                <Text style={[styles.countPillText, { color: theme.colors.activityBadge.notificationText }]}>
                                    {projectCounts.attention}
                                </Text>
                            </View>
                        )}
                        {projectCounts.running === 0 && projectCounts.attention === 0 && projectCounts.totalSessions > 0 && (
                            <Text style={styles.mutedCount}>{projectCounts.totalSessions}</Text>
                        )}
                        {!readOnly && (
                            <Pressable
                                testID={`mobile-tree-project-menu-${group.projectPath}`}
                                accessibilityRole="button"
                                accessibilityLabel={`${copy.moreActions} · ${group.title}`}
                                disabled={actionBusy}
                                onPress={() => setProjectMenuTarget(group)}
                                style={({ pressed }) => [
                                    styles.rowMoreBtn,
                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                <Ionicons name="ellipsis-horizontal" size={18} color={theme.colors.textSecondary} />
                            </Pressable>
                        )}
                    </View>
                </View>

                {isProjectOpen && (
                    <View style={[styles.projectChildren, { borderTopColor: theme.colors.divider }]}>
                        {!readOnly && (
                            <Pressable
                                testID={`mobile-tree-new-session-${group.projectPath}`}
                                accessibilityRole="button"
                                accessibilityLabel={`${copy.newSessionInProject} · ${group.title}`}
                                disabled={actionBusy || offline}
                                onPress={() => { void handleNewGlobalSession(group.projectScope); }}
                                style={({ pressed }) => [
                                    styles.newSessionRow,
                                    pressed && { backgroundColor: theme.colors.surfacePressed },
                                    (actionBusy || offline) && styles.disabled,
                                ]}
                            >
                                <Ionicons name="add" size={16} color={theme.colors.textSecondary} />
                                <Text numberOfLines={1} style={styles.newSessionText}>{copy.newSessionInProject}</Text>
                            </Pressable>
                        )}

                        {showGoalSection && (
                            <View
                                testID={`mobile-tree-project-goals-${group.projectPath}`}
                                style={[styles.goalSectionBox, { backgroundColor: goalTintBg, borderColor: goalTintBorder }]}
                            >
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityState={{ expanded: goalSectionOpen }}
                                    onPress={() => setCollapsedGoalSections(prev => ({ ...prev, [group.projectPath]: !prev[group.projectPath] }))}
                                    style={styles.goalSectionToggle}
                                >
                                    <Ionicons
                                        name={goalSectionOpen ? 'chevron-down' : 'chevron-forward'}
                                        size={13}
                                        color={theme.colors.textLink}
                                    />
                                    <Text style={[styles.goalSectionTitle, { color: theme.colors.textLink }]}>
                                        {copy.goalSectionLabel}
                                    </Text>
                                    {totalGoalTasks > 0 && <Text style={styles.mutedCount}>{totalGoalTasks}</Text>}
                                </Pressable>

                                {goalSectionOpen && (
                                    <View style={styles.goalSectionBody}>
                                        {!group.projectScope.projectChatOnly && renderTasksSection(projectScopeEval)}
                                        {noGoalItems && !q && !filterActive && (
                                            <Text style={styles.emptyFlatHint}>{copy.emptyGoalTasks}</Text>
                                        )}
                                        {visibleFeatureEvals.map(evalFeature => {
                                            const feat = evalFeature.scope;
                                            const isFeatureOpen = !!expandedFeatures[feat.featurePath] || q.length > 0 || filterActive;
                                            return (
                                                <View key={feat.featurePath} style={styles.featureBlock}>
                                                    <Pressable
                                                        testID={`mobile-tree-feature-toggle-${feat.featurePath}`}
                                                        accessibilityRole="button"
                                                        accessibilityState={{ expanded: isFeatureOpen }}
                                                        onPress={() => setExpandedFeatures(prev => ({ ...prev, [feat.featurePath]: !prev[feat.featurePath] }))}
                                                        style={({ pressed }) => [
                                                            styles.featureRow,
                                                            pressed && { backgroundColor: theme.colors.surfacePressed },
                                                        ]}
                                                    >
                                                        <Ionicons
                                                            name={isFeatureOpen ? 'chevron-down' : 'chevron-forward'}
                                                            size={13}
                                                            color={theme.colors.textSecondary}
                                                        />
                                                        <Ionicons
                                                            name={isFeatureOpen ? 'folder-open-outline' : 'folder-outline'}
                                                            size={14}
                                                            color={theme.colors.textLink}
                                                        />
                                                        <Text numberOfLines={1} style={styles.featureTitle}>{feat.title}</Text>
                                                        {evalFeature.hasLoadedBoard && evalFeature.tasks.length > 0 && (
                                                            <Text style={styles.mutedCount}>{evalFeature.tasks.length}</Text>
                                                        )}
                                                    </Pressable>
                                                    {isFeatureOpen && (
                                                        <View style={styles.goalFeatureIndent}>
                                                            {renderTasksSection(evalFeature)}
                                                        </View>
                                                    )}
                                                </View>
                                            );
                                        })}
                                    </View>
                                )}
                            </View>
                        )}

                        {filteredFlatSessions.length > 0 && (
                            <View style={styles.sessionsList}>
                                {filteredFlatSessions.map(item => (
                                    <Pressable
                                        key={item.session.sessionId}
                                        testID={`mobile-tree-session-${item.session.sessionId}`}
                                        accessibilityRole="button"
                                        accessibilityLabel={item.session.displayTitle}
                                        onPress={() => handleSelectFlatSession(item)}
                                        style={({ pressed }) => [
                                            styles.sessionRow,
                                            pressed && { backgroundColor: theme.colors.surfacePressed },
                                        ]}
                                    >
                                        <StatusDot status={item.session.status} size={7} />
                                        <View style={styles.sessionMain}>
                                            <View style={styles.sessionTop}>
                                                <Text numberOfLines={1} style={styles.sessionTitle}>
                                                    {item.session.displayTitle}
                                                </Text>
                                                <Text numberOfLines={1} style={styles.sessionTime}>
                                                    {formatLastSeen(item.session.updatedAt, item.session.status === 'running')}
                                                </Text>
                                            </View>
                                            {!!item.contextLabel && (
                                                <Text numberOfLines={1} style={styles.sessionContext}>
                                                    {item.contextLabel}
                                                </Text>
                                            )}
                                        </View>
                                    </Pressable>
                                ))}
                            </View>
                        )}

                        {failedGlobalScope && (
                            <Pressable
                                accessibilityRole="button"
                                onPress={() => { void activeBoards.refreshGlobal(failedGlobalScope.featurePath); }}
                                style={styles.retryRow}
                            >
                                <Text style={[styles.inlineLink, { color: theme.colors.textLink }]}>
                                    {copy.historyUnavailable}
                                </Text>
                            </Pressable>
                        )}
                        {failedBoardScope && (!showGoalSection || !goalSectionOpen) && (
                            <Pressable
                                accessibilityRole="button"
                                onPress={() => { void activeBoards.refreshFeature(failedBoardScope.featurePath); }}
                                style={styles.retryRow}
                            >
                                <Text style={[styles.inlineLink, { color: theme.colors.textLink }]}>
                                    {copy.boardUnavailableRetry}
                                </Text>
                            </Pressable>
                        )}
                        {!failedGlobalScope && !failedBoardScope && !isLoadingProject && filteredFlatSessions.length === 0 && !q && !filterActive && (
                            <Text style={styles.emptyFlatHint}>{copy.flatEmptySessions}</Text>
                        )}
                    </View>
                )}
            </View>
        );
    });

    const externalSearchHits: WorkspaceExternalSearchHit[] = q.length > 0 && projects.length > 0
        ? buildExternalWorkspaceSearchHits({
            query,
            filter,
            projects,
            catalogTargets: externalCatalogTargets,
            visibleProjectPaths,
            visibleFeaturePaths,
            loadedVisibleFeaturePaths,
            visibleSessionIds,
            availableScopePaths: nonArchivedFeaturePaths,
            availableProjectPaths: nonArchivedProjectPaths,
            liveSessions,
            childrenByParent,
            unread: unreadSessions,
            connected,
            machineId,
            boards: activeBoards.boards,
        })
        : [];
    const showExternalSection = q.length > 0 && (externalSearchHits.length > 0 || searchingExternalCatalog);

    const handleSelectExternalHit = (hit: WorkspaceExternalSearchHit) => {
        if (hit.kind === 'session' || hit.kind === 'child') {
            onOpenSession(hit.sessionId);
            return;
        }
        const goalHit = hit as WorkspaceExternalGoalHit;
        if (goalHit.kind === 'task' && goalHit.taskId) {
            onOpenTask({
                projectPath: goalHit.projectPath,
                featurePath: goalHit.featurePath,
                taskId: goalHit.taskId,
            });
            return;
        }
        const proj = projects.find(p => normalizeArchivePath(p.projectPath) === normalizeArchivePath(goalHit.projectPath));
        if (proj) {
            if (!activeProjectPaths.has(normalizeArchivePath(proj.projectPath))) {
                handleToggleProjectVisibility(proj, false);
            }
            if (goalHit.kind === 'feature') {
                handleToggleProjectGoalTree(proj, false);
                setExpandedFeatures(prev => ({ ...prev, [goalHit.featurePath]: true }));
            }
            setExpandedProjects(prev => ({ ...prev, [proj.projectPath]: true }));
            setQuery('');
        }
    };

    const openLibraryTab = (tab: WorkspaceLibraryTab) => {
        setManageError(null);
        setLibraryInitialTab(tab);
        setLibraryOpen(true);
    };

    const formDuplicate = formDialog
        ? Boolean(formTitle.trim()) && formDialog.existingSiblingTitles.some(item => item.trim().toLowerCase() === formTitle.trim().toLowerCase())
        : false;

    const menuRawProject = projectMenuTarget
        ? projects.find(p => normalizeArchivePath(p.projectPath) === normalizeArchivePath(projectMenuTarget.projectPath))
        : undefined;
    const menuInWorkspace = projectMenuTarget
        ? activeProjectPaths.has(normalizeArchivePath(projectMenuTarget.projectPath))
        : false;

    return (
        <View style={[styles.root, { backgroundColor: surface }]} testID="mobile-goal-workspace">
            <View style={[styles.header, { borderBottomColor: theme.colors.divider }]}>
                <View style={styles.headLeft}>
                    <Button variant="icon" label={t('common.back')} onPress={onBack} testID="project-navigation-back">
                        <Ionicons name="chevron-back" size={22} color={theme.colors.text} />
                    </Button>
                    <Text numberOfLines={1} style={styles.headTitle}>{copy.workspaceBrand}</Text>
                    <View style={[styles.countBadge, { backgroundColor: theme.colors.surfaceSelected }]} testID="mobile-workspace-active-count">
                        <Text style={styles.countBadgeText}>{projectGroups.length}</Text>
                    </View>
                </View>

                <View style={styles.headRight}>
                    <Pressable
                        testID="mobile-workspace-manage"
                        accessibilityRole="button"
                        accessibilityLabel={copy.allLibrary}
                        onPress={() => openLibraryTab('all')}
                        style={({ pressed }) => [
                            styles.manageBtn,
                            pressed && { backgroundColor: theme.colors.surfacePressed },
                        ]}
                    >
                        <Ionicons name="library-outline" size={15} color={theme.colors.textSecondary} />
                        <Text style={styles.manageBtnText}>{copy.manage}</Text>
                    </Pressable>
                    {!readOnly && (
                        <Button
                            variant="icon"
                            label={copy.newProject}
                            disabled={actionBusy || offline}
                            onPress={openCreateProjectForm}
                            testID="mobile-workspace-create-project"
                        >
                            <Ionicons name="add" size={22} color={theme.colors.textLink} />
                        </Button>
                    )}
                    <Button
                        variant="icon"
                        label={t('sessionSearch.actions.more')}
                        onPress={onOpenTopMenu}
                        testID="project-mobile-more"
                    >
                        <Ionicons name="ellipsis-horizontal" size={21} color={theme.colors.text} />
                    </Button>
                </View>
            </View>

            {!!dataStatusLabel && (
                <Text accessibilityLiveRegion="polite" style={styles.statusNotice}>{dataStatusLabel}</Text>
            )}
            {!!(actionError || errorMessage) && (
                <View style={[styles.errorBar, { backgroundColor: theme.colors.box.error.background }]} accessibilityRole="alert">
                    <Text style={styles.errorText}>{actionError || errorMessage}</Text>
                </View>
            )}

            <View style={styles.controls}>
                <View
                    style={[
                        styles.searchWrap,
                        {
                            borderColor: searchFocused ? theme.colors.textLink : theme.colors.divider,
                            backgroundColor: theme.colors.input.background,
                        },
                    ]}
                >
                    <Ionicons name="search-outline" size={16} color={theme.colors.textSecondary} />
                    <TextInput
                        testID="mobile-workspace-search"
                        value={query}
                        onChangeText={setQuery}
                        onFocus={() => setSearchFocused(true)}
                        onBlur={() => setSearchFocused(false)}
                        placeholder={copy.searchPlaceholder}
                        placeholderTextColor={theme.colors.input.placeholder}
                        accessibilityLabel={copy.searchPlaceholder}
                        style={[styles.searchInput, { color: theme.colors.input.text }]}
                    />
                    {!!query && (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={copy.clearSearch}
                            onPress={() => setQuery('')}
                            style={styles.clearBtn}
                        >
                            <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
                        </Pressable>
                    )}
                </View>

                <View style={styles.filterRow} testID="mobile-workspace-filters">
                    {([
                        ['all', copy.all, null],
                        ['running', copy.running, 'running'],
                        ['attention', copy.attention, 'attention'],
                    ] as const).map(([key, label, dot]) => {
                        const selected = filter === key;
                        return (
                            <Pressable
                                key={key}
                                testID={`mobile-workspace-filter-${key}`}
                                accessibilityRole="button"
                                accessibilityLabel={label}
                                accessibilityState={{ selected }}
                                onPress={() => setFilter(key)}
                                style={({ pressed }) => [
                                    styles.filterChip,
                                    {
                                        backgroundColor: selected ? theme.colors.surfaceSelected : theme.colors.surface,
                                        borderColor: selected ? theme.colors.textLink : theme.colors.divider,
                                    },
                                    pressed && !selected && { backgroundColor: theme.colors.surfacePressed },
                                ]}
                            >
                                {dot && <StatusDot status={dot} size={6} />}
                                <Text
                                    numberOfLines={1}
                                    style={[
                                        styles.filterChipText,
                                        selected && { color: theme.colors.text, ...Typography.default('semiBold') },
                                    ]}
                                >
                                    {label}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>
            </View>

            <ScrollView
                style={styles.scroll}
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled"
            >
                {loading && projects.length === 0 ? (
                    <View style={styles.emptyBox}>
                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                        <Text style={styles.mutedHint}>{t('projectGoals.loadingArchive')}</Text>
                    </View>
                ) : projectGroups.length === 0 && !showExternalSection ? (
                    <View style={styles.emptyBox}>
                        <Text style={styles.mutedHint}>{copy.emptyActive}</Text>
                    </View>
                ) : visibleProjectCount === 0 && !showExternalSection ? (
                    <View style={styles.emptyBox}>
                        <Text style={styles.mutedHint}>{copy.emptyFilter}</Text>
                    </View>
                ) : (
                    <>
                        {visibleProjectCount > 0 ? projectNodes : null}
                        {showExternalSection && (
                            <View
                                testID="mobile-tree-external-search"
                                style={[
                                    styles.externalSection,
                                    visibleProjectCount > 0 && { borderTopColor: theme.colors.divider, borderTopWidth: StyleSheet.hairlineWidth },
                                ]}
                            >
                                <View style={styles.externalHeader}>
                                    <Text style={[styles.externalTitle, { color: theme.colors.textLink }]}>
                                        {copy.otherProjectsMatches}
                                    </Text>
                                    {externalSearchHits.length > 0 && (
                                        <Text style={styles.mutedCount}>{externalSearchHits.length}</Text>
                                    )}
                                    {searchingExternalCatalog && (
                                        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                                    )}
                                </View>
                                {externalSearchHits.length === 0 && searchingExternalCatalog ? (
                                    <Text style={styles.mutedHint}>{copy.searchingAllProjects}</Text>
                                ) : externalSearchHits.map(hit => {
                                    const badgeColor = hit.kind === 'feature'
                                        ? theme.colors.success
                                        : hit.kind === 'session'
                                            ? warningColor
                                            : theme.colors.textLink;
                                    const badgeLabel = hit.kind === 'project'
                                        ? copy.kindProject
                                        : hit.kind === 'feature'
                                            ? copy.kindFeature
                                            : hit.kind === 'task'
                                                ? copy.kindTask
                                                : hit.kind === 'child'
                                                    ? copy.childSessionBadge
                                                    : copy.kindSession;
                                    return (
                                        <Pressable
                                            key={hit.id}
                                            testID={`mobile-tree-external-hit-${hit.id}`}
                                            accessibilityRole="button"
                                            accessibilityLabel={`${badgeLabel} · ${hit.title}`}
                                            onPress={() => handleSelectExternalHit(hit)}
                                            style={({ pressed }) => [
                                                styles.externalCard,
                                                { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider },
                                                pressed && { backgroundColor: theme.colors.surfacePressed },
                                            ]}
                                        >
                                            <View style={styles.externalCardTop}>
                                                {(hit.kind === 'session' || hit.kind === 'child') && (
                                                    <StatusDot status={hit.status} size={6} />
                                                )}
                                                <View style={[styles.externalBadge, { backgroundColor: multiplyColorOpacity(badgeColor, 0.14) }]}>
                                                    <Text style={[styles.externalBadgeText, { color: badgeColor }]}>{badgeLabel}</Text>
                                                </View>
                                                <Text numberOfLines={1} style={styles.externalHitTitle}>{hit.title}</Text>
                                            </View>
                                            {!!hit.subtitle && (
                                                <Text numberOfLines={1} style={styles.externalHitSub}>{hit.subtitle}</Text>
                                            )}
                                        </Pressable>
                                    );
                                })}
                            </View>
                        )}
                    </>
                )}
            </ScrollView>

            <View style={[styles.footer, { borderTopColor: theme.colors.divider }]}>
                <Pressable
                    testID="mobile-workspace-open-library"
                    accessibilityRole="button"
                    accessibilityLabel={copy.allLibrary}
                    onPress={() => openLibraryTab('all')}
                    style={({ pressed }) => [
                        styles.footerLibraryBtn,
                        { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider },
                        pressed && { backgroundColor: theme.colors.surfacePressed },
                    ]}
                >
                    <View style={styles.footerLibraryLeft}>
                        <Ionicons name="library-outline" size={16} color={theme.colors.textLink} />
                        <Text numberOfLines={1} style={styles.footerLibraryText}>{copy.allLibrary}</Text>
                    </View>
                    <View style={[styles.countBadge, { backgroundColor: theme.colors.surfaceSelected }]}>
                        <Text style={styles.countBadgeText}>{projects.length}</Text>
                    </View>
                </Pressable>
                {!readOnly && (
                    <Pressable
                        testID="mobile-workspace-open-trash"
                        accessibilityRole="button"
                        accessibilityLabel={copy.trash}
                        onPress={() => openLibraryTab('trash')}
                        style={({ pressed }) => [
                            styles.footerTrashBtn,
                            { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider },
                            pressed && { backgroundColor: theme.colors.surfacePressed },
                        ]}
                    >
                        <Ionicons name="trash-outline" size={17} color={theme.colors.textSecondary} />
                        {archiveState.trashed.length > 0 && (
                            <View style={[styles.countBadge, { backgroundColor: theme.colors.surfaceSelected }]}>
                                <Text style={styles.countBadgeText}>{archiveState.trashed.length}</Text>
                            </View>
                        )}
                    </Pressable>
                )}
            </View>

            <MobileProjectLibraryModal
                visible={libraryOpen}
                initialTab={libraryInitialTab}
                onClose={() => setLibraryOpen(false)}
                projects={projects}
                boards={activeBoards.boards}
                availableScopePaths={nonArchivedFeaturePaths}
                activeProjectPaths={activeProjectPaths}
                goalTreeProjectPaths={goalTreeProjectPaths}
                archived={archiveState.archived}
                trashed={archiveState.trashed}
                loadingArchiveState={loadingArchiveState}
                error={manageError}
                busy={actionBusy}
                onToggleProjectVisibility={handleToggleProjectVisibility}
                onToggleProjectGoalTree={handleToggleProjectGoalTree}
                onSelectProject={proj => {
                    if (!activeProjectPaths.has(normalizeArchivePath(proj.projectPath))) {
                        handleToggleProjectVisibility(proj, false);
                    }
                    setExpandedProjects(v => ({ ...v, [proj.projectPath]: true }));
                }}
                onSelectGoalTarget={target => {
                    if (target.taskId) {
                        onOpenTask({
                            projectPath: target.projectPath,
                            featurePath: target.featurePath,
                            taskId: target.taskId,
                        });
                    } else {
                        const proj = projects.find(p => normalizeArchivePath(p.projectPath) === normalizeArchivePath(target.projectPath));
                        if (proj) {
                            if (!activeProjectPaths.has(normalizeArchivePath(proj.projectPath))) {
                                handleToggleProjectVisibility(proj, false);
                            }
                            handleToggleProjectGoalTree(proj, false);
                            setExpandedFeatures(v => ({ ...v, [target.featurePath]: true }));
                        }
                    }
                }}
                onSearchCatalog={canSearchGoalCatalog ? searchMachineGoalCatalog : undefined}
                onCreateProject={openCreateProjectForm}
                onRestoreArchive={entry => { void handleRestoreArchive(entry); }}
                onRestoreTrash={entry => { void handleRestoreTrash(entry); }}
                onRequestPurgeTrash={entry => {
                    setLibraryOpen(false);
                    setManageError(null);
                    setConfirmDialog({
                        action: 'purge',
                        kind: entry.kind,
                        title: entry.title,
                        trashId: entry.id,
                        returnToLibraryTab: 'trash',
                    });
                }}
                onRequestEmptyTrash={() => {
                    setLibraryOpen(false);
                    setManageError(null);
                    setConfirmDialog({
                        action: 'emptyTrash',
                        count: archiveState.trashed.length,
                        returnToLibraryTab: 'trash',
                    });
                }}
                createDisabled={actionBusy || offline || readOnly}
                readOnly={readOnly}
                offline={offline}
                bottomInset={bottomInset}
            />

            {/* Project Action Sheet */}
            {projectMenuTarget && (
                <RNModal
                    transparent
                    visible
                    animationType={Platform.OS === 'web' ? 'none' : 'fade'}
                    onRequestClose={() => setProjectMenuTarget(null)}
                >
                    <View style={[styles.sheetBackdrop, { backgroundColor: theme.colors.modal.backdrop }]}>
                        <Pressable
                            style={StyleSheet.absoluteFill}
                            accessibilityRole="button"
                            accessibilityLabel={copy.cancel}
                            onPress={() => setProjectMenuTarget(null)}
                        />
                        <View
                            testID="mobile-project-action-sheet"
                            style={[
                                styles.actionSheetCard,
                                {
                                    backgroundColor: theme.colors.surface,
                                    borderColor: theme.colors.divider,
                                    paddingBottom: Math.max(12, bottomInset),
                                },
                            ]}
                        >
                            <View style={styles.sheetHeader}>
                                <Text style={styles.sheetKind}>{copy.kindProject}</Text>
                                <Text numberOfLines={2} style={styles.sheetTitle}>{projectMenuTarget.title}</Text>
                            </View>
                            <ScrollView style={{ flexGrow: 0 }}>
                                <Pressable
                                    testID="mobile-project-menu-toggle-goal"
                                    style={({ pressed }) => [styles.sheetRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                                    onPress={() => {
                                        const target = projectMenuTarget;
                                        setProjectMenuTarget(null);
                                        handleToggleProjectGoalTree(
                                            { projectPath: target.projectPath, title: target.title },
                                            target.showGoalTree,
                                        );
                                    }}
                                >
                                    <Ionicons
                                        name={projectMenuTarget.showGoalTree ? 'eye-off-outline' : 'git-branch-outline'}
                                        size={18}
                                        color={theme.colors.text}
                                    />
                                    <Text style={styles.sheetRowText}>
                                        {projectMenuTarget.showGoalTree ? copy.goalTasksToggleOff : copy.goalTasksToggleOn}
                                    </Text>
                                </Pressable>

                                <Pressable
                                    testID="mobile-project-menu-steward"
                                    disabled={offline || !canCreateProjectConversation()}
                                    style={({ pressed }) => [styles.sheetRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.surfacePressed }, offline && styles.disabled]}
                                    onPress={() => {
                                        const target = projectMenuTarget;
                                        setProjectMenuTarget(null);
                                        onOpenStewardTemplates(target.projectPath, target.title);
                                    }}
                                >
                                    <Ionicons name="sparkles-outline" size={18} color={theme.colors.textLink} />
                                    <Text style={[styles.sheetRowText, { color: theme.colors.textLink }]}>{copy.stewardTemplates}</Text>
                                </Pressable>

                                <Pressable
                                    testID="mobile-project-menu-new-feature"
                                    disabled={offline}
                                    style={({ pressed }) => [styles.sheetRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.surfacePressed }, offline && styles.disabled]}
                                    onPress={() => {
                                        const target = projectMenuTarget;
                                        setProjectMenuTarget(null);
                                        setManageError(null);
                                        setFormTitle('');
                                        setFormDialog({
                                            mode: 'create',
                                            kind: 'feature',
                                            parentPath: target.projectPath,
                                            existingSiblingTitles: (menuRawProject?.features ?? []).map(f => f.title),
                                        });
                                    }}
                                >
                                    <Ionicons name="folder-open-outline" size={18} color={theme.colors.text} />
                                    <Text style={styles.sheetRowText}>{copy.newFeature}</Text>
                                </Pressable>

                                <Pressable
                                    testID="mobile-project-menu-new-chat"
                                    disabled={offline || !canCreateProjectConversation()}
                                    style={({ pressed }) => [styles.sheetRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.surfacePressed }, offline && styles.disabled]}
                                    onPress={() => {
                                        const scope = projectMenuTarget.projectScope;
                                        setProjectMenuTarget(null);
                                        void handleNewGlobalSession(scope);
                                    }}
                                >
                                    <Ionicons name="chatbubble-outline" size={18} color={theme.colors.text} />
                                    <Text style={styles.sheetRowText}>{joinCopy(copy.newShort, copy.projectChat)}</Text>
                                </Pressable>

                                <Pressable
                                    testID="mobile-project-menu-rename"
                                    disabled={offline}
                                    style={({ pressed }) => [styles.sheetRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.surfacePressed }, offline && styles.disabled]}
                                    onPress={() => {
                                        const target = projectMenuTarget;
                                        setProjectMenuTarget(null);
                                        setManageError(null);
                                        setFormTitle(target.title);
                                        setFormDialog({
                                            mode: 'rename',
                                            kind: 'project',
                                            targetPath: target.projectPath,
                                            initialTitle: target.title,
                                            existingSiblingTitles: projects
                                                .filter(p => normalizeArchivePath(p.projectPath) !== normalizeArchivePath(target.projectPath))
                                                .map(p => p.title),
                                        });
                                    }}
                                >
                                    <Ionicons name="pencil-outline" size={18} color={theme.colors.text} />
                                    <Text style={styles.sheetRowText}>{copy.rename}</Text>
                                </Pressable>

                                <Pressable
                                    testID="mobile-project-menu-toggle-workspace"
                                    style={({ pressed }) => [styles.sheetRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                                    onPress={() => {
                                        const target = projectMenuTarget;
                                        const wasIn = menuInWorkspace;
                                        setProjectMenuTarget(null);
                                        handleToggleProjectVisibility(
                                            { projectPath: target.projectPath, title: target.title },
                                            wasIn,
                                        );
                                    }}
                                >
                                    <Ionicons
                                        name={menuInWorkspace ? 'remove-circle-outline' : 'add-circle-outline'}
                                        size={18}
                                        color={theme.colors.text}
                                    />
                                    <Text style={styles.sheetRowText}>
                                        {menuInWorkspace ? copy.unpinFromWorkspace : copy.pinToWorkspace}
                                    </Text>
                                </Pressable>

                                <Pressable
                                    testID="mobile-project-menu-archive"
                                    disabled={offline}
                                    style={({ pressed }) => [styles.sheetRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.surfacePressed }, offline && styles.disabled]}
                                    onPress={() => {
                                        const target = projectMenuTarget;
                                        setProjectMenuTarget(null);
                                        setManageError(null);
                                        setConfirmDialog({
                                            action: 'archive',
                                            kind: 'project',
                                            title: target.title,
                                            targetPath: target.projectPath,
                                        });
                                    }}
                                >
                                    <Ionicons name="archive-outline" size={18} color={theme.colors.text} />
                                    <Text style={styles.sheetRowText}>{copy.archiveProject}</Text>
                                </Pressable>

                                <Pressable
                                    testID="mobile-project-menu-delete"
                                    disabled={offline}
                                    style={({ pressed }) => [styles.sheetRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.box.error.background }, offline && styles.disabled]}
                                    onPress={() => {
                                        const target = projectMenuTarget;
                                        setProjectMenuTarget(null);
                                        setManageError(null);
                                        setConfirmDialog({
                                            action: 'delete',
                                            kind: 'project',
                                            title: target.title,
                                            targetPath: target.projectPath,
                                        });
                                    }}
                                >
                                    <Ionicons name="trash-outline" size={18} color={theme.colors.textDestructive} />
                                    <Text style={[styles.sheetRowText, { color: theme.colors.textDestructive }]}>
                                        {copy.deleteProject}
                                    </Text>
                                </Pressable>
                            </ScrollView>
                            <Pressable
                                style={({ pressed }) => [styles.sheetRow, styles.sheetCancelRow, { borderTopColor: theme.colors.divider }, pressed && { backgroundColor: theme.colors.surfacePressed }]}
                                onPress={() => setProjectMenuTarget(null)}
                            >
                                <Text style={[styles.sheetRowText, { color: theme.colors.textSecondary, textAlign: 'center', flex: 1 }]}>
                                    {copy.cancel}
                                </Text>
                            </Pressable>
                        </View>
                    </View>
                </RNModal>
            )}

            {/* Protected Create / Rename Modal */}
            {formDialog && (
                <RNModal
                    transparent
                    visible
                    animationType="fade"
                    onRequestClose={() => { if (!actionBusy) setFormDialog(null); }}
                >
                    <View style={[styles.dialogBackdrop, { backgroundColor: theme.colors.modal.backdrop }]}>
                        <View
                            testID="mobile-goal-form-dialog"
                            accessibilityViewIsModal
                            style={[styles.dialogCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                        >
                            <Text style={styles.dialogTitle}>
                                {formDialog.mode === 'create'
                                    ? (formDialog.kind === 'project' ? copy.newProject : formDialog.kind === 'feature' ? copy.newFeature : copy.newTask)
                                    : joinCopy(copy.rename, copy.kindProject)}
                            </Text>
                            <TextInput
                                testID="mobile-goal-form-input"
                                value={formTitle}
                                onChangeText={setFormTitle}
                                autoFocus
                                maxLength={120}
                                placeholder={joinCopy(managedKindLabel(formDialog.kind, copy), copy.nameLabel)}
                                placeholderTextColor={theme.colors.input.placeholder}
                                onSubmitEditing={() => { void handleSubmitForm(); }}
                                style={[
                                    styles.dialogInput,
                                    {
                                        backgroundColor: theme.colors.input.background,
                                        color: theme.colors.input.text,
                                        borderColor: formDuplicate ? theme.colors.textDestructive : theme.colors.divider,
                                    },
                                ]}
                            />
                            {formDuplicate && (
                                <Text accessibilityRole="alert" style={styles.errorText}>
                                    {copy.duplicateNameError(formDialog.kind === 'project' ? copy.kindProject : copy.kindFeature)}
                                </Text>
                            )}
                            {!!manageError && (
                                <Text accessibilityRole="alert" style={styles.errorText}>{manageError}</Text>
                            )}
                            <View style={styles.dialogActions}>
                                <Pressable
                                    testID="mobile-goal-form-cancel"
                                    disabled={actionBusy}
                                    onPress={() => setFormDialog(null)}
                                    style={[styles.dialogBtn, { backgroundColor: theme.colors.surfaceHigh }]}
                                >
                                    <Text style={[styles.dialogBtnText, { color: theme.colors.text }]}>{copy.cancel}</Text>
                                </Pressable>
                                <Pressable
                                    testID="mobile-goal-form-submit"
                                    disabled={actionBusy || !formTitle.trim() || formDuplicate}
                                    onPress={() => { void handleSubmitForm(); }}
                                    style={[
                                        styles.dialogBtn,
                                        { backgroundColor: theme.colors.button.primary.background },
                                        (actionBusy || !formTitle.trim() || formDuplicate) && styles.disabled,
                                    ]}
                                >
                                    {actionBusy && <ActivityIndicator size="small" color={theme.colors.button.primary.tint} />}
                                    <Text style={[styles.dialogBtnText, { color: theme.colors.button.primary.tint }]}>
                                        {formDialog.mode === 'create'
                                            ? (formDialog.kind === 'project' ? copy.newProject : copy.newFeature)
                                            : copy.save}
                                    </Text>
                                </Pressable>
                            </View>
                        </View>
                    </View>
                </RNModal>
            )}

            {/* Protected Archive / Trash / Purge / Empty Trash Confirm Modal */}
            {confirmDialog && (
                <RNModal
                    transparent
                    visible
                    animationType="fade"
                    onRequestClose={() => { if (!actionBusy) setConfirmDialog(null); }}
                >
                    <View style={[styles.dialogBackdrop, { backgroundColor: theme.colors.modal.backdrop }]}>
                        <View
                            testID="mobile-goal-confirm-dialog"
                            accessibilityViewIsModal
                            style={[styles.dialogCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider }]}
                        >
                            <Text style={styles.dialogTitle}>
                                {confirmDialog.action === 'emptyTrash'
                                    ? copy.confirmEmptyTrashTitle
                                    : confirmDialog.action === 'archive'
                                        ? copy.confirmArchiveTitle(managedKindLabel(confirmDialog.kind, copy))
                                        : confirmDialog.action === 'purge'
                                            ? copy.confirmPurgeTitle(managedKindLabel(confirmDialog.kind, copy))
                                            : copy.confirmDeleteTitle(managedKindLabel(confirmDialog.kind, copy))}
                            </Text>
                            <Text style={styles.dialogBody}>
                                {confirmDialog.action === 'emptyTrash'
                                    ? `${copy.emptyTrashCountText(confirmDialog.count)} · ${copy.emptyTrashConfirmNote}`
                                    : `「${confirmDialog.title}」\n${confirmDialog.action === 'archive' ? copy.archiveConfirmNote : confirmDialog.action === 'purge' ? copy.purgeConfirmNote : copy.deleteConfirmNote}`}
                            </Text>
                            {!!manageError && (
                                <Text accessibilityRole="alert" style={styles.errorText}>{manageError}</Text>
                            )}
                            <View style={styles.dialogActions}>
                                <Pressable
                                    testID="mobile-goal-confirm-cancel"
                                    disabled={actionBusy}
                                    onPress={() => setConfirmDialog(null)}
                                    style={[styles.dialogBtn, { backgroundColor: theme.colors.surfaceHigh }]}
                                >
                                    <Text style={[styles.dialogBtnText, { color: theme.colors.text }]}>{copy.cancel}</Text>
                                </Pressable>
                                <Pressable
                                    testID="mobile-goal-confirm-submit"
                                    disabled={actionBusy}
                                    onPress={() => { void handleConfirmAction(); }}
                                    style={[
                                        styles.dialogBtn,
                                        {
                                            backgroundColor: confirmDialog.action === 'archive'
                                                ? theme.colors.button.primary.background
                                                : theme.colors.button.destructive.background,
                                        },
                                        actionBusy && styles.disabled,
                                    ]}
                                >
                                    {actionBusy && (
                                        <ActivityIndicator
                                            size="small"
                                            color={confirmDialog.action === 'archive' ? theme.colors.button.primary.tint : theme.colors.button.destructive.tint}
                                        />
                                    )}
                                    <Text
                                        style={[
                                            styles.dialogBtnText,
                                            {
                                                color: confirmDialog.action === 'archive'
                                                    ? theme.colors.button.primary.tint
                                                    : theme.colors.button.destructive.tint,
                                            },
                                        ]}
                                    >
                                        {confirmDialog.action === 'emptyTrash'
                                            ? copy.emptyTrash
                                            : confirmDialog.action === 'archive'
                                                ? copy.archiveAction
                                                : confirmDialog.action === 'purge'
                                                    ? copy.purgeConfirm
                                                    : copy.moveToTrashConfirm}
                                    </Text>
                                </Pressable>
                            </View>
                        </View>
                    </View>
                </RNModal>
            )}
        </View>
    );
}

const styles = StyleSheet.create(theme => ({
    root: {
        flex: 1,
        minWidth: 0,
        minHeight: 0,
    },
    header: {
        minHeight: 54,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: 6,
    },
    headLeft: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    headTitle: {
        fontSize: 17,
        lineHeight: 23,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    headRight: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
    },
    countBadge: {
        minWidth: 22,
        height: 20,
        paddingHorizontal: 6,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    countBadgeText: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    manageBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        minHeight: 34,
        paddingHorizontal: 9,
        borderRadius: 9,
    },
    manageBtnText: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    statusNotice: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        paddingHorizontal: 14,
        paddingTop: 6,
        ...Typography.default(),
    },
    errorBar: {
        marginHorizontal: 12,
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
    },
    errorText: {
        fontSize: 12,
        lineHeight: 17,
        color: theme.colors.textDestructive,
        ...Typography.default(),
    },
    controls: {
        paddingHorizontal: 12,
        paddingTop: 10,
        paddingBottom: 8,
        gap: 8,
    },
    searchWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        height: 40,
        paddingHorizontal: 12,
        borderRadius: 11,
        borderWidth: 1,
    },
    searchInput: {
        flex: 1,
        minWidth: 0,
        fontSize: 14,
        paddingVertical: 0,
        ...Typography.default(),
    },
    clearBtn: {
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
    },
    filterRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    filterChip: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        minHeight: 34,
        paddingHorizontal: 8,
        borderRadius: 9,
        borderWidth: 1,
    },
    filterChipText: {
        fontSize: 12.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    scroll: {
        flex: 1,
    },
    scrollContent: {
        paddingHorizontal: 12,
        paddingTop: 4,
        paddingBottom: 14,
        gap: 8,
    },
    projectCard: {
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    projectRow: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 48,
        paddingRight: 4,
    },
    projectToggleBtn: {
        flex: 1,
        minWidth: 0,
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 9,
        paddingLeft: 10,
        paddingRight: 6,
    },
    projectGlyph: {
        width: 28,
        height: 28,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    projectTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 14,
        lineHeight: 19,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    goalBadge: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 5,
        flexShrink: 0,
    },
    goalBadgeText: {
        fontSize: 10.5,
        ...Typography.default('semiBold'),
    },
    badgeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        flexShrink: 0,
    },
    countPill: {
        minWidth: 20,
        height: 20,
        paddingHorizontal: 6,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    countPillText: {
        fontSize: 11,
        ...Typography.default('semiBold'),
    },
    mutedCount: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        paddingHorizontal: 2,
        ...Typography.default(),
    },
    rowMoreBtn: {
        width: 38,
        height: 38,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    projectChildren: {
        borderTopWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 10,
        paddingTop: 6,
        paddingBottom: 8,
        gap: 4,
    },
    newSessionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        minHeight: 38,
        paddingHorizontal: 8,
        borderRadius: 8,
    },
    newSessionText: {
        fontSize: 13,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    goalSectionBox: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 7,
        gap: 4,
    },
    goalSectionToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 30,
        paddingHorizontal: 4,
    },
    goalSectionTitle: {
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    goalSectionBody: {
        gap: 3,
    },
    featureBlock: {
        gap: 2,
    },
    featureRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 36,
        paddingHorizontal: 6,
        borderRadius: 8,
    },
    featureTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    goalFeatureIndent: {
        paddingLeft: 14,
        gap: 2,
    },
    taskRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        minHeight: 36,
        paddingHorizontal: 6,
        borderRadius: 8,
    },
    taskCode: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        ...Typography.default('semiBold'),
    },
    taskTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 13,
        color: theme.colors.text,
        ...Typography.default(),
    },
    sessionsList: {
        gap: 2,
    },
    sessionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        minHeight: 44,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 8,
    },
    sessionMain: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    sessionTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    sessionTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 13.5,
        lineHeight: 18,
        color: theme.colors.text,
        ...Typography.default(),
    },
    sessionTime: {
        fontSize: 11,
        color: theme.colors.textSecondary,
        flexShrink: 0,
        ...Typography.default(),
    },
    sessionContext: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    loadingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        padding: 8,
    },
    retryRow: {
        paddingHorizontal: 8,
        paddingVertical: 6,
    },
    inlineLink: {
        fontSize: 12,
        ...Typography.default('semiBold'),
    },
    emptyFlatHint: {
        fontSize: 12,
        color: theme.colors.textSecondary,
        paddingHorizontal: 8,
        paddingVertical: 6,
        ...Typography.default(),
    },
    emptyBox: {
        paddingVertical: 40,
        paddingHorizontal: 18,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
    },
    mutedHint: {
        fontSize: 13,
        lineHeight: 19,
        color: theme.colors.textSecondary,
        textAlign: 'center',
        ...Typography.default(),
    },
    externalSection: {
        marginTop: 6,
        paddingTop: 10,
        gap: 8,
    },
    externalHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 4,
    },
    externalTitle: {
        fontSize: 12.5,
        ...Typography.default('semiBold'),
    },
    externalCard: {
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 11,
        paddingVertical: 9,
        gap: 4,
    },
    externalCardTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    externalBadge: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 5,
    },
    externalBadgeText: {
        fontSize: 10.5,
        ...Typography.default('semiBold'),
    },
    externalHitTitle: {
        flex: 1,
        minWidth: 0,
        fontSize: 13.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    externalHitSub: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    footer: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    footerLibraryBtn: {
        flex: 1,
        minHeight: 42,
        paddingHorizontal: 12,
        borderRadius: 11,
        borderWidth: StyleSheet.hairlineWidth,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    footerLibraryLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 0,
    },
    footerLibraryText: {
        fontSize: 13.5,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    footerTrashBtn: {
        minWidth: 44,
        minHeight: 42,
        paddingHorizontal: 10,
        borderRadius: 11,
        borderWidth: StyleSheet.hairlineWidth,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
    },
    sheetBackdrop: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    actionSheetCard: {
        maxHeight: '78%',
        borderTopLeftRadius: 18,
        borderTopRightRadius: 18,
        borderTopWidth: StyleSheet.hairlineWidth,
        paddingTop: 12,
    },
    sheetHeader: {
        alignItems: 'center',
        paddingHorizontal: 18,
        paddingBottom: 12,
        gap: 3,
    },
    sheetKind: {
        fontSize: 11.5,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    sheetTitle: {
        fontSize: 15,
        color: theme.colors.text,
        textAlign: 'center',
        ...Typography.default('semiBold'),
    },
    sheetRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 48,
        paddingHorizontal: 18,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    sheetCancelRow: {
        justifyContent: 'center',
    },
    sheetRowText: {
        fontSize: 14.5,
        color: theme.colors.text,
        ...Typography.default(),
    },
    dialogBackdrop: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
    },
    dialogCard: {
        width: '100%',
        maxWidth: 380,
        borderRadius: 16,
        borderWidth: 1,
        padding: 18,
        gap: 12,
    },
    dialogTitle: {
        fontSize: 16,
        color: theme.colors.text,
        ...Typography.default('semiBold'),
    },
    dialogBody: {
        fontSize: 13.5,
        lineHeight: 20,
        color: theme.colors.textSecondary,
        ...Typography.default(),
    },
    dialogInput: {
        minHeight: 42,
        paddingHorizontal: 12,
        borderRadius: 10,
        borderWidth: 1,
        fontSize: 14,
        ...Typography.default(),
    },
    dialogActions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 10,
        marginTop: 4,
    },
    dialogBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 38,
        paddingHorizontal: 16,
        borderRadius: 10,
    },
    dialogBtnText: {
        fontSize: 13.5,
        ...Typography.default('semiBold'),
    },
    disabled: {
        opacity: 0.45,
    },
}));
