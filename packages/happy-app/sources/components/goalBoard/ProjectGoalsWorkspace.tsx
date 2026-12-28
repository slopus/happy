import * as React from 'react';
import { ActivityIndicator, BackHandler, Keyboard, Modal as RNModal, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, useFocusEffect, useNavigation } from 'expo-router';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MobileTaskWorkspace } from './MobileTaskWorkspace';
import { MobileProjectFileReader } from './MobileProjectFileReader';
import { mergeMobileProjectLocation, replaceMobileProjectLocation, canPopMobileProjectLocation, mobileProjectParent, findProjectForLocation, mobileProjectBackView, type MobileProjectLocation } from './mobileProjectNavigation';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { GoalArtifact, GoalAuthorAgent, GoalBoardCatalogEntry, GoalProject, GoalTask, GoalTaskSession } from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { getCurrentLanguage, t } from '@/text';
import { storage, useAllMachines, useLocalSetting, useMachine } from '@/sync/storage';
import { getRuntimeAccountSelection, accountRuntimeCurrent } from '@/auth/accountRuntime';
import { useContinueProjectTask } from '@/hooks/useContinueProjectTask';
import { useNewSessionDraft } from '@/hooks/useNewSessionDraft';
import { useIsTablet } from '@/utils/responsive';
import { ProjectSurfaces, projectSurfaces } from './ProjectSurfaces';
import { useReducedTransparency } from '@/hooks/useReducedTransparency';
import { useDesktopWorkspaceLayout } from '@/hooks/useDesktopWorkspaceLayout';
import { isMachineOnline } from '@/utils/machineUtils';
import { getSessionName } from '@/utils/sessionUtils';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import { isProjectConversationArchived } from '@/sync/projectConversationLifecycle';
import { ensureSessionHydratedWithRetry } from '@/sync/ensureSessionHydratedWithRetry';
import { machineReadGoalStewardConfig, machineStartGoalAuthor, type DirectoryEntry } from '@/sync/ops';
import { findProjectTask, loadProjectScopeHistory, loadProjectTaskHistory, launchProjectGoalTask, projectGoalRequest, projectTaskFiles, taskApproval, taskCanExecute, projectTaskExecutionAttempted, markProjectTaskExecutionAttempt, clearUndispatchedProjectTaskAttempt, ProjectGoalLaunchError, type ProjectHistoryCursor, isReadOnlyProjectPreview, type ProjectHistoryCandidate } from '@/sync/projectGoals';
import { SessionView } from '@/-session/SessionView';
import { SessionFileWorkspaceProvider } from '@/components/fileWorkspace/SessionFileWorkspaceProvider';
import { FileWorkspace } from '@/components/fileWorkspace/FileWorkspace';
import { useFileWorkspace } from '@/components/fileWorkspace/context';
import { ProjectArchiveTree } from './ProjectArchiveTree';
import { getProjectCatalogWidth, projectPanelGap } from './projectWorkspaceLayout';
import { ProjectWorkspaceWidthProvider, useProjectWorkspaceWidth } from './ProjectWorkspaceWidth';
import { ProjectCatalogResizeHandle } from './ProjectCatalogResizeHandle';
import { ProjectOverviewWorkspace } from './ProjectOverviewWorkspace';
import { ProjectStewardBotPanel } from './ProjectStewardBotPanel';
import { ProjectStewardTemplateModal, type ProjectStewardLaunchRequest, type ProjectStewardTemplateModalProps } from './ProjectStewardTemplateModal';
import { getOrCreateStewardAttempt, settleStewardAttempt } from './stewardAttemptState';
import { ProjectTreeWorkspace } from './ProjectTreeWorkspace';
import { getProjectCanvasFramePath } from './ProjectCanvas';
import { ProjectConversationNavigationProvider } from './ProjectConversationNavigation';
import { ProjectDetailsPanel } from './ProjectDetailsPanel';
import { ProjectConversationHeader } from './ProjectConversationHeader';
import { useProjectConversation } from './useProjectConversation';
import { ProjectConversationEmptyState } from './ProjectConversationEmptyState';
import { GoalDraftComposer } from './GoalDraftComposer';
import { subscribeGoalDraftSessionCreated, type GoalDraftTarget } from './goalDraftEvents';
import { normalizeArchivePath, treeWorkspaceCopy } from './projectTreeWorkspaceModel';
import { ProjectTaskSwitcher } from './ProjectTaskSwitcher';
import { ProjectTaskDetails } from './ProjectTaskDetails';
import { ProjectTaskProgress } from './ProjectTaskProgress';
import { ProjectRetrospective, type ReviewTask } from './ProjectRetrospective';
import { buildRetrospectivePrompt } from '@/sync/projectReview';
import { PanelTabs } from '@/components/PanelTabs';
import { Modal } from '@/modal';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { GoalBoardButton as Button } from './GoalBoardButton';
import { GoalBoardCard } from './GoalBoardCard';
import { GlobalConversationCard } from './GlobalConversationCard';
import { RunningTaskBorder } from './RunningTaskBorder';
import { ProjectSessionMonitor, GlobalSessionEntry, ProjectSessionSummary, ProjectTaskSessions } from '../sessionActivity/ProjectSessionMonitor';
import { ProjectGalleryLoading } from './ProjectGallery';
import { ProjectLibrary } from './ProjectLibrary';
import { ProjectFeatureLibrary } from './ProjectFeatureLibrary';
import { MobileGoalWorkspace } from './MobileGoalWorkspace';
import { ProjectSavedFile } from './ProjectSavedFile';
import type { ProjectLibraryEntry } from '@/sync/projectLibrary';
import { canCreateProjectConversation, canConfirmProjectDeliverable, openProjectGoalConversation } from '@/sync/projectGoals';
import { getProjectPreviewMachineId } from '@/sync/projectGoals';
import { selectProjectMachine, supportsProjectCanvas } from './projectMachine';
import { useProjectNavigation } from './useProjectNavigation';
import { useTaskCardSelection } from './useTaskCardSelection';
import { readTaskCardHistory } from './taskCardHistory';
import { useRememberProjectLocation } from '@/hooks/useRememberProjectLocation';
import { rememberedProjectMachineId } from '@/utils/projectReturnLocation';
import { useProjectData } from './useProjectData';
import { getDirectoryCache } from '@/components/fileWorkspace/directoryCache';
import { ProjectDeliveryEditor } from './ProjectDeliveryEditor';
import { projectCacheKey, projectHistorySchema, readProjectCache, writeProjectCache, isProjectSessionDeleted, subscribeProjectSessionDeletions, getProjectSessionDeletionRevision } from '@/sync/projectWorkspaceCache';
import { mergeProjectTaskHistory } from '@/sync/mergeProjectTaskHistory';
import { latestProjectTaskConversation, projectSessionMatchesTask } from '@/sync/projectGoals';

const requestId = () => `goal-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const nextGoalAgent = (value: GoalAuthorAgent): GoalAuthorAgent => value === 'codex' ? 'antigravity' : value === 'antigravity' ? 'claude' : 'codex';
const goalAgentLabel = (value: GoalAuthorAgent) => value === 'codex' ? 'Codex' : value === 'antigravity' ? 'Antigravity' : 'Claude';
function accountKey() { const a = getRuntimeAccountSelection(); return JSON.stringify([a?.key, a?.generation, a?.serverUrl]); }

const verifiedHistories = new Map<string, string>();
const catalogStates = new Map<string, { query: string; status: TaskStatusFilter; scroll: number }>();

function useProjectTaskHistory(machineId: string, featurePath: string, taskId: string, directory: string) {
    const machine = useMachine(machineId);
    // The account store already decrypted these real session headers. Send only
    // candidates from this machine; the reader canonicalizes and authorizes paths.
    const candidateRevision = storage(state => isReadOnlyProjectPreview() ? Object.values(state.sessions)
        .filter(session => session.metadata?.machineId === machineId && (/goal-first-ops/.test(session.metadata.path) || session.metadata.goalBoard))
        .map(session => `${session.id}:${session.updatedAt}:${session.metadata?.path}`).sort().join('|') : '');
    const key = JSON.stringify([accountKey(), machineId, featurePath, taskId]);
    const context = React.useRef(key); context.current = key;
    const epoch = React.useRef(0);
    const invalidation = (machine?.daemonState as { goalProjectRevision?: string } | null)?.goalProjectRevision;
    const verification = JSON.stringify([invalidation, candidateRevision]);
    const cacheKey = projectCacheKey('history', machineId, featurePath, taskId);
    const cached = React.useMemo(() => readProjectCache(cacheKey, projectHistorySchema), [cacheKey]);
    const [state, setState] = React.useState<{ key: string; sessions: GoalTaskSession[]; loaded: boolean; nextCursor?: ProjectHistoryCursor }>({ key, sessions: cached?.value.sessions ?? [], loaded: !!cached, nextCursor: cached?.value.nextCursor });
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const read = React.useCallback(async (cursor?: ProjectHistoryCursor) => {
        const request = ++epoch.current;
        setLoading(true); setError(null);
        try {
            const candidates: ProjectHistoryCandidate[] | undefined = isReadOnlyProjectPreview() ? Object.values(storage.getState().sessions)
                .filter(session => session.metadata?.machineId === machineId && (/goal-first-ops/.test(session.metadata.path) || session.metadata.goalBoard))
                .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 250)
                .map(session => ({ sessionId: session.id, title: getSessionName(session).slice(0, 4000), directory: session.metadata!.path,
                    updatedAt: session.updatedAt, executed: (session.seq ?? 0) > 1, active: session.active,
                    featurePath: session.metadata?.goalBoard?.featurePath, taskId: session.metadata?.goalBoard?.taskId })) : undefined;
            const page = await loadProjectTaskHistory(machineId, featurePath, taskId, cursor, candidates, verification);
            if (context.current !== key || epoch.current !== request) return;
            verifiedHistories.set(key, verification);
            if (verifiedHistories.size > 200) verifiedHistories.delete(verifiedHistories.keys().next().value!);
            setState(previous => {
                const merged = new Map((cursor && previous.key === key ? previous.sessions : []).map(session => [session.sessionId, session]));
                for (const session of page.sessions) merged.set(session.sessionId, session);
                const value = { sessions: [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt || b.sessionId.localeCompare(a.sessionId)), nextCursor: page.nextCursor };
                writeProjectCache(cacheKey, value);
                return { key, loaded: true, ...value };
            });
        } catch (error) { if (context.current === key && epoch.current === request) setError(error instanceof Error ? error.message : String(error)); }
        finally { if (context.current === key && epoch.current === request) setLoading(false); }
    }, [machineId, featurePath, taskId, key, cacheKey, candidateRevision, verification]);
    React.useEffect(() => {
        // Reconcile once per runtime/Task/archive revision, in the background.
        // A persisted association is not proof of freshness after a new boot.
        if (!cached || verifiedHistories.get(key) !== verification) void read();
        return () => { epoch.current++; };
    }, [read, key, verification, cached]);
    return { sessions: state.key === key ? state.sessions : [], nextCursor: state.key === key ? state.nextCursor : undefined, ready: state.key === key && state.loaded, loading, error, read, verification };
}

export function ProjectGoalsWorkspace() {
    const params = useLocalSearchParams<MobileProjectLocation>();
    const router = useRouter();
    const stack = useNavigation();
    const desktopNavigation = useProjectNavigation(params, values => router.setParams(values));
    const { width } = useWindowDimensions();
    const mobile = Platform.OS !== 'web' || width < 1100;
    const navigation = mobile ? {
        navigate: (patch: MobileProjectLocation) => {
            const next = mergeMobileProjectLocation(params, patch);
            if (replaceMobileProjectLocation(params, next)) router.setParams(next);
            else router.push({ pathname: '/projects', params: Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)) });
        },
        back: (project?: GoalProject) => {
            const state = stack.getState();
            const previous = state?.routes[(state.index ?? 0) - 1];
            if (router.canGoBack() && canPopMobileProjectLocation(params, previous?.name)) router.back();
            else if (params.project || params.feature || params.task || params.author || params.draft) router.replace({ pathname: '/projects', params: mobileProjectParent(params, project) });
            else router.replace('/');
        },
        forward: () => {}, canBack: true, canForward: false,
    } : desktopNavigation;
    const machines = useAllMachines({ includeOffline: true });
    const draftMachine = useNewSessionDraft(state => state.selectedMachineId);
    const savedProjectLocation = useLocalSetting('desktopProjectLocation');
    const rememberedMachine = Platform.OS === 'web' ? rememberedProjectMachineId(savedProjectLocation) : undefined;
    const selectedMachine = selectProjectMachine(machines, params.machine, draftMachine ?? rememberedMachine, getProjectPreviewMachineId());
    // Preserve an explicit owner while machine metadata reconnects, so its cached
    // archive remains readable offline and cannot fall back to another machine.
    const machineId = selectedMachine?.id ?? getProjectPreviewMachineId() ?? params.machine ?? draftMachine ?? rememberedMachine ?? '';
    useRememberProjectLocation({ ...params, machine: machineId || params.machine }, Platform.OS === 'web');
    // Account/machine switches remount the archive owner, so stale async work cannot navigate the new account.
    return <ProjectGoalsOwner key={JSON.stringify([accountKey(), machineId])} machineId={machineId} machines={machines} params={params}
        navigation={navigation} />;
}

function ProjectGoalsOwner({ machineId, machines, params, navigation }: {
    machineId: string; machines: ReturnType<typeof useAllMachines>;
    params: MobileProjectLocation;
    navigation: Omit<ReturnType<typeof useProjectNavigation>, 'navigate' | 'back'> & { navigate: (patch: MobileProjectLocation) => void; back: (project?: GoalProject) => void };
}) {
    const { theme } = useUnistyles();
    const router = useRouter();
    const { navigate } = navigation;
    const data = useProjectData(machineId, params.feature);
    const readOnly = isReadOnlyProjectPreview();
    const [savedFile, setSavedFile] = React.useState<ProjectLibraryEntry | null>(null);
    const scope = JSON.stringify([accountKey(), machineId, params.project, params.feature]);
    const [catalogState, updateCatalogState] = React.useState(() => ({ scope, query: catalogStates.get(scope)?.query ?? '', status: catalogStates.get(scope)?.status ?? 'all' as TaskStatusFilter }));
    const currentCatalog = catalogState.scope === scope ? catalogState : { scope, query: catalogStates.get(scope)?.query ?? '', status: catalogStates.get(scope)?.status ?? 'all' as TaskStatusFilter };
    const query = currentCatalog.query;
    const statusFilter = currentCatalog.status;
    const setQuery = (query: string) => { const next = { ...currentCatalog, query }; updateCatalogState(next); catalogStates.set(scope, { ...next, scroll: scrollPosition.current }); };
    const setStatusFilter = (status: TaskStatusFilter) => { const next = { ...currentCatalog, status }; updateCatalogState(next); catalogStates.set(scope, { ...next, scroll: scrollPosition.current }); };
    const catalogScroll = React.useRef<ScrollView>(null);
    const scrollPosition = React.useRef(catalogStates.get(scope)?.scroll ?? 0);
    const [scopeRefresh, setScopeRefresh] = React.useState(0);
    const [machineMenuOpen, setMachineMenuOpen] = React.useState(false);
    const [libraryModalOpen, setLibraryModalOpen] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const [actionError, setActionError] = React.useState<string | null>(null);
    const [reviewOpen, setReviewOpen] = React.useState(false);
    React.useEffect(() => { setReviewOpen(false); }, [scope]);
    const [deliveryTarget, setDeliveryTarget] = React.useState<{ featurePath: string; tasks: GoalTask[] } | null>(null);
    React.useEffect(() => { setDeliveryTarget(null); }, [scope]);
    const setDeliveryTasks = (tasks: GoalTask[] | null) => setDeliveryTarget(tasks && feature ? { featurePath: feature.featurePath, tasks } : null);
    const [agent, setAgent] = React.useState<GoalAuthorAgent>(() => {
        const draft = useNewSessionDraft.getState().agentType;
        return draft === 'claude' ? 'claude' : draft === 'antigravity' ? 'antigravity' : 'codex';
    });
    const [mobileStewardOpen, setMobileStewardOpen] = React.useState(false);
    const [mobileStewardTarget, setMobileStewardTarget] = React.useState<{ scopePath: string; title: string; engineeringPath?: string } | null>(null);
    const [mobileStewardProfile, setMobileStewardProfile] = React.useState<ProjectStewardTemplateModalProps['initialProfile']>(undefined);
    const [mobileStewardProfileLoading, setMobileStewardProfileLoading] = React.useState(false);
    const [mobileStewardProfileError, setMobileStewardProfileError] = React.useState<string | null>(null);
    const mobileStewardLoadSeqRef = React.useRef(0);
    const [mobileBotPanelOpen, setMobileBotPanelOpen] = React.useState(false);
    const mobileBotPanelDirtyRef = React.useRef(false);
    const desktopStewardDirtyRef = React.useRef(false);
    const [mobileStewardError, setMobileStewardError] = React.useState<string | null>(null);
    const mobileStewardLockRef = React.useRef(false);
    React.useEffect(() => {
        mobileStewardLoadSeqRef.current++;
        setMobileStewardOpen(false);
        setMobileStewardTarget(null);
        setMobileStewardProfile(undefined);
        setMobileStewardProfileLoading(false);
        setMobileStewardProfileError(null);
        setMobileBotPanelOpen(false);
        mobileBotPanelDirtyRef.current = false;
        desktopStewardDirtyRef.current = false;
        setMobileStewardError(null);
    }, [scope]);
    const guardDesktopStewardLeave = React.useCallback((action: () => void) => {
        if (!desktopStewardDirtyRef.current) {
            action();
            return;
        }
        void Modal.confirm(t('projectGoals.stewardUnsavedLeaveTitle'), '').then(confirmed => {
            if (!confirmed) return;
            desktopStewardDirtyRef.current = false;
            action();
        });
    }, []);
    const guardMobileBotLeave = React.useCallback((action: () => void) => {
        if (!mobileBotPanelDirtyRef.current) {
            action();
            return;
        }
        void Modal.confirm(t('projectGoals.stewardUnsavedLeaveTitle'), '').then(confirmed => {
            if (!confirmed) return;
            mobileBotPanelDirtyRef.current = false;
            action();
        });
    }, []);
    const closeMobileBotPanel = React.useCallback(() => {
        guardMobileBotLeave(() => setMobileBotPanelOpen(false));
    }, [guardMobileBotLeave]);
    const alive = React.useRef(true);
    const openMobileStewardTemplates = React.useCallback((targetPath?: string, targetTitle?: string) => {
        const seq = ++mobileStewardLoadSeqRef.current;
        setMobileStewardError(null);
        setMobileStewardProfileError(null);
        setMobileStewardProfile(undefined);
        if (targetPath && targetTitle) {
            const matchedProj = data.projects.find(p => p.projectPath === targetPath);
            setMobileStewardTarget({ scopePath: targetPath, title: targetTitle, engineeringPath: matchedProj?.engineeringPath });
        } else {
            setMobileStewardTarget(null);
        }
        setMobileStewardOpen(true);
        if (targetPath && machineId) {
            setMobileStewardProfileLoading(true);
            const owner = accountKey();
            void machineReadGoalStewardConfig(machineId, { scopePath: targetPath, language: getCurrentLanguage() }).then(res => {
                if (!alive.current || seq !== mobileStewardLoadSeqRef.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
                if (!res.success) {
                    setMobileStewardProfileError(res.error);
                    return;
                }
                if (res.initialized) {
                    setMobileStewardProfile({
                        name: res.profile.name,
                        templateId: res.profile.templateId,
                        defaultAgent: res.profile.defaultAgent,
                        engineeringPath: res.profile.engineeringPath,
                    });
                }
            }).catch(err => {
                if (!alive.current || seq !== mobileStewardLoadSeqRef.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
                setMobileStewardProfileError(err instanceof Error ? err.message : t('projectGoals.sessionUnavailable'));
            }).finally(() => {
                if (alive.current && seq === mobileStewardLoadSeqRef.current) {
                    setMobileStewardProfileLoading(false);
                }
            });
        } else {
            setMobileStewardProfileLoading(false);
        }
    }, [machineId, data.projects]);
    const focused = React.useRef(true);
    const focusEpoch = React.useRef(0);
    useFocusEffect(React.useCallback(() => {
        focused.current = true;
        focusEpoch.current++;
        return () => {
            focused.current = false;
            focusEpoch.current++;
        };
    }, []));
    const safeArea = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const mobile = Platform.OS !== 'web' || width < 1100;
    const taskBackView = mobileProjectBackView(params);
    useFocusEffect(React.useCallback(() => {
        if (!mobile || Platform.OS !== 'android' || !taskBackView) return;
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            Keyboard.dismiss();
            navigate({ view: taskBackView, file: undefined });
            return true;
        });
        return () => subscription.remove();
    }, [mobile, taskBackView, navigate]));

    const [moreOpen, setMoreOpen] = React.useState(false);
    const [taskMenuOpen, setTaskMenuOpen] = React.useState(false);
    const scopeRef = React.useRef(scope); scopeRef.current = scope;
    React.useEffect(() => {
        scrollPosition.current = catalogStates.get(scope)?.scroll ?? 0;
    }, [scope]);
    if (catalogStates.size > 100) catalogStates.delete(catalogStates.keys().next().value!);
    React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    const selectedMachine = machines.find(machine => machine.id === machineId);
    const project = findProjectForLocation(data.projects, params);
    const feature = data.board?.snapshot;
    const task = feature ? findProjectTask(feature.tasks, params.task) : undefined;
    const skin = useLocalSetting('desktopSkinId');
    const reduced = useReducedTransparency();
    const desktop = useIsTablet() && Platform.OS === 'web';
    const scopeDesktop = desktop && !mobile;
    const [canvasScope, setCanvasScope] = React.useState<string>();
    const canvasSupported = Platform.OS === 'web' && !!project && !params.task && !readOnly && !!getProjectCanvasFramePath();
    const canvasAvailable = canvasSupported && supportsProjectCanvas(selectedMachine);
    const canvasOpen = canvasSupported && canvasScope === scope;
    React.useEffect(() => {
        if (canvasOpen || mobile) setLibraryModalOpen(false);
    }, [canvasOpen, mobile]);
    const closeCanvas = () => setCanvasScope(undefined);
    const openCanvas = () => guardDesktopStewardLeave(() => setCanvasScope(scope));
    const photo = desktop && skin !== 'default';
    const readingSurface = photo ? (reduced ? theme.colors.desktopSkin.readingSolid : (mobile ? theme.colors.desktopSkin.readingWide : theme.colors.desktopSkin.readingCompact)) : theme.colors.surface;
    const surface = photo && !reduced && !mobile ? 'transparent' : readingSurface;
    const navigationEpoch = React.useRef(0);
    const location = JSON.stringify([params.project, params.feature, params.task, params.conversation, params.author, params.draft, params.view, params.file]);
    const latestLocation = React.useRef(location); latestLocation.current = location;
    const go = (values: Record<string, string | undefined>) => {
        const changesScope = ('project' in values && values.project !== params.project)
            || ('feature' in values && values.feature !== params.feature);
        const run = () => {
            navigationEpoch.current++;
            setActionError(null);
            navigate({ conversation: undefined, author: undefined, draft: undefined, view: undefined, file: undefined, ...values });
        };
        if (changesScope) {
            guardDesktopStewardLeave(run);
            return;
        }
        run();
    };
    const selectDesktopTask = useTaskCardSelection({
        selectedId: params.conversation ? params.task : undefined,
        context: JSON.stringify([accountKey(), machineId, scope, location, navigationEpoch.current, focused.current]),
        resolve: async id => {
            const target = feature?.tasks.find(value => value.id === id);
            if (!feature || !target) throw new Error(t('projectGoals.sessionUnavailable'));
            const owner = accountKey();
            const key = projectCacheKey('history', machineId, feature.featurePath, id);
            const directory = target.indexPath.replace(/[\\/][^\\/]+$/, '');
            const merge = (known: GoalTaskSession[]) => mergeProjectTaskHistory(known, Object.values(storage.getState().sessions), {
                machineId, featurePath: feature.featurePath, taskId: id, directory,
            });
            const known = merge([...(data.board?.sessions[id] ?? []), ...(readProjectCache(key, projectHistorySchema)?.value.sessions ?? [])]);
            const latest = latestProjectTaskConversation(known, directory);
            if (latest || data.offline) return latest?.sessionId;
            const page = await readTaskCardHistory(async cursor => {
                const result = await loadProjectTaskHistory(machineId, feature.featurePath, id, cursor);
                if (accountKey() !== owner) throw new Error('Project conversation account changed');
                return result;
            }, sessions => latestProjectTaskConversation(merge(sessions), directory));
            const sessions = merge(page.sessions);
            writeProjectCache(key, { sessions, nextCursor: page.nextCursor });
            return latestProjectTaskConversation(sessions, directory)?.sessionId;
        },
        commit: (task, conversation) => { if (alive.current && focused.current) go({ task, conversation }); },
        onError: error => setActionError(error instanceof Error ? error.message : String(error)),
    });
    const selectTaskCard = (id: string) => { if (mobile) go({ task: id }); else void selectDesktopTask(id); };
    const chooseProject = (project: GoalProject) => go({ project: project.projectPath, feature: project.features.length ? undefined : project.direct?.featurePath, task: undefined });
    const chooseFeature = (feature: GoalBoardCatalogEntry) => go({ feature: feature.featurePath, task: undefined });
    const organize = async (createNewProject = false) => {
        if (busy || !machineId || readOnly) return;
        const owner = accountKey();
        const requestedScope = scope;
        const targetScopePath = createNewProject ? undefined : (params.feature ?? params.project);
        setBusy(true); setActionError(null);
        try {
            const result = await machineStartGoalAuthor(machineId, { scopePath: targetScopePath, requestId: requestId(), agent });
            if (!alive.current || !focused.current || accountKey() !== owner || scopeRef.current !== requestedScope) return;
            if (result.type !== 'success') throw new Error(result.type === 'error' ? result.errorMessage : 'Archive is unavailable');
            await ensureSessionHydratedWithRetry(result.sessionId);
            if (!alive.current || !focused.current || accountKey() !== owner || scopeRef.current !== requestedScope) return;
            storage.getState().updateSessionDraft(result.sessionId,
                `请使用 goal-first-ops 和 goal-first，帮我整理${!createNewProject && params.feature ? '当前子项目的任务' : !createNewProject && params.project ? '当前项目及子项目' : '一个新的项目'}。先通过对话对齐目标、最终交付与验收标准，给出只读草案让我确认，再更新档案。任务相互独立，不添加自动依赖执行。\n\n${targetScopePath ?? '从已安装的 Goal First 项目资料库开始。'}\n\n我的想法：`);
            navigate({ author: result.sessionId, conversation: undefined, task: undefined, draft: undefined });
        } catch (error) { if (alive.current) setActionError(error instanceof Error ? error.message : String(error)); }
        finally { if (alive.current) setBusy(false); }
    };
    const startRetrospective = async (selected: ReviewTask[]) => {
        if (busy || readOnly || !selected.length) return;
        const owner = accountKey(), requestedScope = scope;
        setBusy(true); setActionError(null);
        try {
            const scopePath = params.feature ?? project?.projectPath;
            if (!scopePath) throw new Error(t('projectGoals.sessionUnavailable'));
            const result = await machineStartGoalAuthor(machineId, { scopePath, requestId: requestId(), agent });
            if (!alive.current || !focused.current || accountKey() !== owner || scopeRef.current !== requestedScope) return;
            if (result.type !== 'success') throw new Error(result.type === 'error' ? result.errorMessage : t('projectGoals.sessionUnavailable'));
            await ensureSessionHydratedWithRetry(result.sessionId);
            if (!alive.current || !focused.current || accountKey() !== owner || scopeRef.current !== requestedScope) return;
            storage.getState().updateSessionDraft(result.sessionId, buildRetrospectivePrompt(scopePath, selected.map(item => item.task)));
            setReviewOpen(false);
            navigate({ author: result.sessionId, conversation: undefined, task: undefined, draft: undefined });
        } finally { if (alive.current) setBusy(false); }
    };
    const cardOpening = React.useRef(false);
    const cardAttempts = React.useRef(new Map<string, string>());
    const openCardConversation = async (target: GoalTask) => {
        if (cardOpening.current || !feature || data.offline) return;
        cardOpening.current = true; setBusy(true); setActionError(null);
        const owner = accountKey(), requestedScope = scope, requestedNavigation = navigationEpoch.current, requestedLocation = latestLocation.current;
        const directory = target.indexPath.replace(/[\\/][^\\/]+$/, '');
        const key = projectCacheKey('history', machineId, feature.featurePath, target.id);
        const cached = (readProjectCache(key, projectHistorySchema)?.value.sessions ?? []).filter(session => {
            const live = storage.getState().sessions[session.sessionId]?.metadata;
            return !live || (live.machineId === machineId && (!live.goalBoard || projectSessionMatchesTask(live, machineId, feature.featurePath, target.id, directory)));
        });
        const known = [...cached];
        for (const session of Object.values(storage.getState().sessions)) {
            if (projectSessionMatchesTask(session.metadata, machineId, feature.featurePath, target.id, directory))
                known.push({ sessionId: session.id, directory, title: getSessionName(session), updatedAt: session.updatedAt, executed: (session.seq ?? 0) > 1 });
        }
        const id = cardAttempts.current.get(target.id) ?? requestId(); cardAttempts.current.set(target.id, id);
        try {
            const result = await openProjectGoalConversation(machineId, feature.featurePath, target, id, agent, known);
            if (!alive.current || !focused.current || accountKey() !== owner || scopeRef.current !== requestedScope || navigationEpoch.current !== requestedNavigation || latestLocation.current !== requestedLocation) return;
            cardAttempts.current.delete(target.id);
            writeProjectCache(key, { sessions: [result.session, ...cached.filter(session => session.sessionId !== result.session.sessionId)] });
            navigate({ task: target.id, conversation: result.session.sessionId, author: undefined, draft: undefined });
        } catch (error) { if (alive.current && scopeRef.current === requestedScope) setActionError(error instanceof Error ? error.message : String(error)); }
        finally { cardOpening.current = false; if (alive.current) setBusy(false); }
    };
    const globalAttempt = React.useRef<{ scope: string; id: string } | undefined>(undefined);
    const pendingGlobal = React.useRef(new Map<string, GoalTaskSession>());
    const openGlobalConversation = async () => {
        if (cardOpening.current || busy || !feature) return;
        cardOpening.current = true; setBusy(true); setActionError(null);
        const owner = accountKey(), requestedLocation = latestLocation.current, requestedNavigation = navigationEpoch.current;
        const current = () => alive.current && focused.current && accountKey() === owner && latestLocation.current === requestedLocation && navigationEpoch.current === requestedNavigation;
        try {
            const key = projectCacheKey('history', machineId, feature.featurePath);
            const cached = readProjectCache(key, projectHistorySchema)?.value.sessions ?? [];
            const fresh = data.offline ? [] : await loadProjectScopeHistory(machineId, feature.featurePath);
            const pending = pendingGlobal.current.get(key);
            if (pending && (fresh.some(session => session.sessionId === pending.sessionId) || storage.getState().sessions[pending.sessionId]?.metadata)) pendingGlobal.current.delete(key);
            const candidates = data.offline ? cached : [...fresh, ...(pendingGlobal.current.has(key) ? [pendingGlobal.current.get(key)!] : [])];
            const sessions = [...new Map(candidates.map(session => [session.sessionId, session])).values()]
                .filter(session => {
                    const live = storage.getState().sessions[session.sessionId];
                    const metadata = live?.metadata;
                    return session.directory === feature.featurePath && !isProjectSessionDeleted(session.sessionId) && !isProjectConversationArchived(session, live) && (!metadata || (metadata.machineId === machineId && (!metadata.goalBoard || (!metadata.goalBoard.taskId && metadata.goalBoard.featurePath === feature.featurePath))));
                })
                .sort((a, b) => b.updatedAt - a.updatedAt || b.sessionId.localeCompare(a.sessionId));
            if (!current()) return;
            let id = sessions[0]?.sessionId;
            if (!id) {
                if (data.offline || !canCreateProjectConversation()) { go({ task: undefined, view: 'files' }); return; }
                if (globalAttempt.current?.scope !== key) globalAttempt.current = { scope: key, id: requestId() };
                const result = await machineStartGoalAuthor(machineId, { scopePath: feature.featurePath, requestId: globalAttempt.current.id, agent });
                if (result.type !== 'success') throw new Error(result.type === 'error' ? result.errorMessage : t('projectGoals.sessionUnavailable'));
                id = result.sessionId;
                if (!current()) return;
                const linked = { sessionId: id, title: feature.title, directory: feature.featurePath, updatedAt: Date.now(), executed: false };
                pendingGlobal.current.set(key, linked); sessions.unshift(linked);
            }
            writeProjectCache(key, { sessions });
            globalAttempt.current = undefined;
            go({ task: undefined, conversation: id, view: 'files' });
        } catch (error) { if (current()) setActionError(error instanceof Error ? error.message : String(error)); }
        finally { cardOpening.current = false; if (alive.current) setBusy(false); }
    };
    const cardAction = useContinueProjectTask({ machineId, featurePath: params.feature, agent, sessions: data.board?.sessions,
        onOpened: (task, conversation) => go({ task, conversation, view: 'chat' }) });
    const tasks = feature?.tasks ?? [];
    const hideDesktopTreeHeader = !mobile && scopeDesktop && !canvasOpen && !(!machineId && data.status === 'offline');
    React.useEffect(() => {
        if (hideDesktopTreeHeader) setMachineMenuOpen(false);
    }, [hideDesktopTreeHeader]);
    const desktopMachines = React.useMemo(
        () => machines.map(machine => ({
            id: machine.id,
            label: machine.metadata?.displayName || machine.metadata?.host || machine.id,
            online: isMachineOnline(machine),
        })),
        [machines],
    );
    const desktopDataStatusLabel = [
        data.status === 'offline'
            ? t('projectGoals.offlineArchive')
            : data.status === 'connecting'
                ? t('projectGoals.connecting')
                : data.stale
                    ? t(data.error ? 'projectGoals.cachedContent' : 'projectGoals.refreshing')
                    : undefined,
        readOnly ? t('projectGoals.realArchive') : undefined,
    ].filter(Boolean).join(' · ') || undefined;
    const mobileRootWorkspace = mobile && !canvasOpen && !params.author && !params.draft && !params.project && !params.feature && !params.task && !task && !feature && !project && !(!machineId && data.status === 'offline');
    const mobileStewardEffectivePath = mobileStewardTarget?.scopePath ?? feature?.featurePath ?? project?.projectPath;
    const mobileStewardEffectiveTitle = mobileStewardTarget?.title ?? feature?.title ?? project?.title ?? '';
    const mobileStewardEffectiveEng = mobileStewardTarget?.engineeringPath ?? project?.engineeringPath;
    const mobileDraftCopy = treeWorkspaceCopy();
    const isMobileScopeDraft = !scopeDesktop && !canvasOpen && params.draft === '1' && !task && Boolean(project);
    return <ProjectConversationNavigationProvider project={project} machineId={machineId} agent={agent} offline={data.offline} selectedId={params.conversation ?? params.author} locationKey={location}
        revision={JSON.stringify([(selectedMachine?.daemonState as { goalProjectRevision?: string } | null)?.goalProjectRevision, scopeRefresh])}
        onSelect={({ scopePath, taskId, sessionId }) => go({ project: project?.projectPath, feature: !taskId && scopePath === project?.projectPath ? undefined : scopePath, task: taskId, conversation: sessionId })}>
        <ProjectSessionMonitor knownScopes={data.projects.flatMap(entry => [{ machineId, path: entry.projectPath, title: entry.title }, ...entry.features.map(feature => ({ machineId, path: feature.featurePath, title: feature.title }))])} scope={feature ? { machineId, path: feature.featurePath, title: feature.title } : project ? { machineId, path: project.projectPath, title: project.title } : undefined}><ProjectWorkspaceWidthProvider><ProjectSurfaces.Provider value={photo && !reduced ? projectSurfaces(theme.colors) : null}><View style={[styles.page, !mobile && { backgroundColor: readingSurface }, mobile && { paddingTop: safeArea.top, paddingBottom: safeArea.bottom }]} testID="project-goals-workspace">
        {mobile && !mobileRootWorkspace && <View style={[styles.mobileHeader, { backgroundColor: surface }]}>
            <Button variant="icon" label={t(canvasOpen ? 'projectCanvas.backToProject' : 'common.back')} onPress={() => { if (canvasOpen) { closeCanvas(); return; } if (taskBackView) { Keyboard.dismiss(); navigate({ view: taskBackView, file: undefined }); } else navigation.back(project); }} testID="project-navigation-back"><Ionicons name="chevron-back" size={22} color={theme.colors.text} /></Button>
            <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} style={styles.mobileTitle}>{task?.title || feature?.title || project?.title || t('projectGoals.allProjects')}</Text>
                {isMobileScopeDraft ? <Text numberOfLines={1} style={[styles.meta, { color: theme.colors.textLink }]}>{mobileDraftCopy.draftSessionChip}</Text>
                    : !!(task || feature) && <Text numberOfLines={1} style={styles.meta}>{[project?.title, task ? feature?.title : undefined].filter(Boolean).join(' / ')}</Text>}</View>
            {canvasAvailable && !canvasOpen && <Button variant="icon" label={t('projectCanvas.title')} onPress={openCanvas} testID="project-mobile-canvas"><Ionicons name="grid-outline" size={21} color={theme.colors.text} /></Button>}
            <Button variant="icon" label={t('sessionSearch.actions.more')} onPress={() => task ? setTaskMenuOpen(true) : setMoreOpen(true)} testID="project-mobile-more"><Ionicons name="ellipsis-horizontal" size={22} color={theme.colors.text} /></Button>
        </View>}
        {!hideDesktopTreeHeader && <View testID="project-workspace-header" style={[styles.header, canvasOpen && styles.canvasHeader, { backgroundColor: surface }, mobile && { display: 'none' }]}>
            {canvasOpen ? <View style={[styles.line, styles.canvasBreadcrumb]}>
                <Button variant="toolbar" label={t('projectCanvas.backToProject')} tooltip={t('projectCanvas.backToProject')} testID="project-canvas-toggle" onPress={closeCanvas}>
                    <Ionicons name="arrow-back-outline" size={18} color={theme.colors.textSecondary} />
                    <Text numberOfLines={1} style={styles.canvasProjectTitle}>{project?.title}</Text>
                </Button>
            </View> : <View style={styles.line}>
                <Button variant="toolbar" label={`${t('projectGoals.allProjects')} · ${t('common.back')}`} tooltip={`${t('projectGoals.allProjects')} · ${t('common.back')}`} disabled={!navigation.canBack} onPress={() => guardDesktopStewardLeave(() => { navigationEpoch.current++; navigation.back(); })} testID="project-navigation-back"><Ionicons name="arrow-back" size={18} color={theme.colors.textSecondary} /></Button>
                <Button variant="toolbar" label={`${t('projectGoals.allProjects')} · ${t('desktopWorkspace.forward')}`} tooltip={`${t('projectGoals.allProjects')} · ${t('desktopWorkspace.forward')}`} disabled={!navigation.canForward} onPress={() => guardDesktopStewardLeave(() => { navigationEpoch.current++; navigation.forward(); })} testID="project-navigation-forward"><Ionicons name="arrow-forward" size={18} color={theme.colors.textSecondary} /></Button>
                <Button variant="toolbar" label={t('projectGoals.backProjects')} testID="project-header-all-projects" onPress={() => {
                    if (scopeDesktop && !canvasOpen) setLibraryModalOpen(true);
                    else go({ project: undefined, feature: undefined, task: undefined });
                }}>
                    <Ionicons name="folder-open-outline" size={17} color={theme.colors.textSecondary} /><Text style={styles.body}>{t('projectGoals.allProjects')}</Text>
                </Button>
                {project && <><Ionicons name="chevron-forward" size={13} color={theme.colors.textSecondary} /><Button variant="toolbar" label={project.title} onPress={() => chooseProject(project)}><Text numberOfLines={1} style={styles.body}>{project.title}</Text></Button></>}
                {feature && feature.featurePath !== project?.projectPath && <><Ionicons name="chevron-forward" size={13} color={theme.colors.textSecondary} /><Button variant="toolbar" label={feature.title} onPress={() => go({ task: undefined })}><Text numberOfLines={1} style={styles.body}>{feature.title}</Text></Button></>}
            </View>}
            <View style={styles.line}>
                {canvasAvailable && !canvasOpen && <Button variant="toolbar" label={t('projectCanvas.title')} testID="project-canvas-toggle" onPress={openCanvas}>
                    <Ionicons name="grid-outline" size={16} color={theme.colors.textLink} /><Text style={styles.link}>{t('projectCanvas.title')}</Text>
                </Button>}
                {!canvasOpen && (feature || project) && <Button variant="toolbar" label={t('projectGoals.retrospective')} disabled={busy || data.offline || readOnly} onPress={() => setReviewOpen(true)} testID="project-goals-retrospective"><Ionicons name="clipboard-outline" size={16} color={theme.colors.textLink} /><Text style={styles.link}>{t('projectGoals.retrospective')}</Text></Button>}
                <GlobalSessionEntry compact={canvasOpen} />
                <Button variant="toolbar" label={t('projectGoals.chooseMachine')} disabled={readOnly} expanded={machineMenuOpen} onPress={() => setMachineMenuOpen(value => !value)} testID="project-machine-picker"><Ionicons name="desktop-outline" size={15} color={theme.colors.textSecondary} /><Text numberOfLines={1} style={[styles.meta, { maxWidth: 200 }]}>{selectedMachine?.metadata?.displayName || selectedMachine?.metadata?.host || t('projectGoals.machine')}</Text><Ionicons name="chevron-down" size={12} color={theme.colors.textSecondary} /></Button>
                <Button variant="toolbar" label={t('projectGoals.refresh')} disabled={data.loading || ((!machineId || data.offline) && !data.canRetryMachine)} onPress={() => { setScopeRefresh(value => value + 1); void data.refresh(); }} testID="project-goals-refresh">{data.loading ? <ActivityIndicator size="small" color={theme.colors.textSecondary} /> : <Ionicons name="refresh-outline" size={17} color={theme.colors.textSecondary} />}</Button>
                {(data.stale || data.status === 'offline' || data.status === 'connecting') && <Text testID="project-data-status" style={[styles.meta, { maxWidth: 220 }]} accessibilityLiveRegion="polite">{t(data.status === 'offline' ? 'projectGoals.offlineArchive' : data.status === 'connecting' ? 'projectGoals.connecting' : data.error ? 'projectGoals.cachedContent' : 'projectGoals.refreshing')}</Text>}
                {readOnly && <Text style={styles.meta}>{t('projectGoals.realArchive')}</Text>}

                {!readOnly && <Button variant="toolbar" label={t('projectGoals.agent')} onPress={() => setAgent(nextGoalAgent)}><Text style={styles.meta}>{goalAgentLabel(agent)}</Text></Button>}
                {!scopeDesktop && <Button variant="toolbar" label={t(params.feature ? 'projectGoals.createTask' : 'projectGoals.createProject')} disabled={readOnly || busy || !machineId || data.offline} onPress={() => { void organize(); }} testID="project-goals-organize"><Ionicons name="sparkles-outline" size={16} color={theme.colors.textLink} /><Text style={styles.link}>{t(params.feature ? 'projectGoals.createTask' : 'projectGoals.createProject')}</Text></Button>}
            </View>
        </View>}
        {!mobile && !hideDesktopTreeHeader && machineMenuOpen && <>
            <Pressable style={styles.machineBackdrop} accessibilityRole="button" accessibilityLabel={t('common.cancel')} onPress={() => setMachineMenuOpen(false)} />
            <ScrollView style={styles.machineMenu}>
                {machines.map(machine => <Button variant="toolbar" key={machine.id} selected={machineId === machine.id} label={machine.metadata?.displayName || machine.metadata?.host || machine.id}
                    onPress={() => { setMachineMenuOpen(false); guardDesktopStewardLeave(() => navigate({ machine: machine.id, project: undefined, feature: undefined, task: undefined, conversation: undefined, author: undefined, draft: undefined })); }}>
                    <Text style={styles.meta}>{machine.metadata?.displayName || machine.metadata?.host || machine.id}{!isMachineOnline(machine) ? ` · ${t('projectGoals.offline')}` : ''}</Text>
                </Button>)}
            </ScrollView>
        </>}
        {mobile && moreOpen && <RNModal transparent visible animationType={Platform.OS === 'web' ? 'none' : 'slide'} onRequestClose={() => setMoreOpen(false)}>
            <View style={styles.mobileSheetBackdrop}><Pressable style={StyleSheet.absoluteFill} accessibilityLabel={t('common.cancel')} accessibilityRole="button" onPress={() => setMoreOpen(false)} />
                <View style={[styles.mobileSheet, { paddingBottom: Math.max(12, safeArea.bottom) }]}>
                    <View style={styles.line}><Text style={[styles.mobileTitle, { flex: 1 }]}>{t('projectGoals.allProjects')}</Text><Button variant="icon" label={t('sidebarLists.close')} onPress={() => setMoreOpen(false)}><Ionicons name="close" size={22} color={theme.colors.text} /></Button></View>
                    <ScrollView style={{ flexGrow: 0 }}>
                        <Button variant="row" label={t('projectGoals.backProjects')} onPress={() => { setMoreOpen(false); go({ project: undefined, feature: undefined, task: undefined }); }}><Text style={styles.body}>{t('projectGoals.allProjects')}</Text></Button>
                        <Button variant="row" label={t('projectGoals.refresh')} disabled={data.loading || ((!machineId || data.offline) && !data.canRetryMachine)} onPress={() => { void data.refresh(); }}><Text style={styles.body}>{t(data.loading ? 'projectGoals.refreshing' : 'projectGoals.refresh')}</Text></Button>
                        <Button variant="row" label={t('projectGoals.agent')} onPress={() => setAgent(nextGoalAgent)}><Text style={styles.body}>{goalAgentLabel(agent)}</Text></Button>
                        {(feature || project) && !readOnly && <Button variant="row" testID="project-mobile-steward-panel" label={t('projectGoals.stewardBotConfigure')} disabled={data.offline || !machineId} onPress={() => { setMoreOpen(false); setMobileBotPanelOpen(true); }}><Text style={styles.link}>{t('projectGoals.stewardBotConfigure')}</Text></Button>}
                        {(feature || project) && !readOnly && <Button variant="row" testID="project-mobile-steward-templates" label={t('projectGoals.stewardTemplates')} disabled={busy || data.offline || !machineId || !canCreateProjectConversation()} onPress={() => {
                            setMoreOpen(false);
                            openMobileStewardTemplates(feature?.featurePath ?? project?.projectPath);
                        }}><Text style={styles.link}>{t('projectGoals.stewardTemplates')}</Text></Button>}
                        <Button variant="row" label={t(params.feature ? 'projectGoals.createTask' : 'projectGoals.createProject')} disabled={readOnly || busy || data.offline} onPress={() => { setMoreOpen(false); void organize(); }}><Text style={styles.link}>{t(params.feature ? 'projectGoals.createTask' : 'projectGoals.createProject')}</Text></Button>
                        <Text style={[styles.meta, { padding: 12 }]}>{t('projectGoals.chooseMachine')}</Text>
                        {machines.map(machine => <Button key={machine.id} variant="row" selected={machine.id === machineId} disabled={readOnly} label={machine.metadata?.displayName || machine.id} onPress={() => { setMoreOpen(false); navigate({ machine: machine.id, project: undefined, feature: undefined, task: undefined, conversation: undefined, author: undefined, draft: undefined, view: undefined, file: undefined }); }}><Text style={styles.body}>{machine.metadata?.displayName || machine.metadata?.host || machine.id}</Text></Button>)}
                    </ScrollView>
                </View>
            </View>
        </RNModal>}
        {mobile && !mobileRootWorkspace && (data.stale || data.offline) && <Text accessibilityLiveRegion="polite" style={[styles.meta, { paddingHorizontal: 16 }]}>{t(data.offline ? 'projectGoals.offlineArchive' : 'projectGoals.refreshing')}</Text>}
        {!mobileRootWorkspace && (data.error || actionError || cardAction.error) && <View style={styles.errorBar} accessibilityRole="alert"><Text style={styles.error}>{data.error || actionError || cardAction.error}</Text></View>}
        {!machineId && data.status === 'offline' ? <Empty text={t('projectGoals.noMachine')} /> : mobileRootWorkspace ? <MobileGoalWorkspace
            machineId={machineId}
            projects={data.projects}
            loading={!data.contentLoaded && (data.status === 'loading' || data.status === 'connecting')}
            offline={data.offline}
            readOnly={readOnly}
            agent={agent}
            revision={JSON.stringify([(selectedMachine?.daemonState as { goalProjectRevision?: string } | null)?.goalProjectRevision, scopeRefresh])}
            dataStatusLabel={desktopDataStatusLabel}
            errorMessage={data.error || actionError || cardAction.error}
            surface={surface}
            bottomInset={safeArea.bottom}
            onBack={() => navigation.back(project)}
            onOpenTopMenu={() => setMoreOpen(true)}
            onOpenTask={({ projectPath, featurePath, taskId, conversationId }) => go({
                project: projectPath,
                feature: featurePath,
                task: taskId,
                ...(conversationId ? { conversation: conversationId, view: 'chat' } : {}),
            })}
            onOpenSession={sessionId => router.push(`/session/${encodeURIComponent(sessionId)}` as any)}
            onNewDraftSession={scope => go({
                project: scope.projectPath,
                feature: scope.isDirect ? undefined : scope.featurePath,
                task: undefined,
                conversation: undefined,
                author: undefined,
                draft: '1',
            })}
            onOpenStewardTemplates={(scopePath, title) => openMobileStewardTemplates(scopePath, title)}
            onRefreshCatalog={async () => { setScopeRefresh(value => value + 1); await data.refreshCatalog(); }}
            onBoardUpdated={data.syncBoard}
        /> : scopeDesktop && !canvasOpen ? <ProjectTreeWorkspace
            machineId={machineId}
            machines={desktopMachines}
            onSelectMachine={nextMachineId => guardDesktopStewardLeave(() => navigate({ machine: nextMachineId, project: undefined, feature: undefined, task: undefined, conversation: undefined, author: undefined, draft: undefined }))}
            projects={data.projects}
            selectedProjectPath={project?.projectPath ?? params.project}
            selectedFeaturePath={params.feature ?? project?.direct?.featurePath}
            selectedTaskId={params.task}
            selectedConversationId={params.conversation}
            authorSessionId={params.author}
            draftMode={params.draft === '1'}
            selectedBoard={data.board}
            agent={agent}
            onSelectAgent={setAgent}
            onCycleAgent={() => setAgent(nextGoalAgent)}
            offline={data.offline}
            canRetryMachine={data.canRetryMachine}
            loading={!data.contentLoaded && (data.status === 'loading' || data.status === 'connecting')}
            readOnly={readOnly}
            surface={surface}
            revision={JSON.stringify([(selectedMachine?.daemonState as { goalProjectRevision?: string } | null)?.goalProjectRevision, scopeRefresh])}
            dataStatusLabel={desktopDataStatusLabel}
            libraryOpen={libraryModalOpen}
            onLibraryOpenChange={setLibraryModalOpen}
            onNavigate={go}
            onOpenSession={sessionId => guardDesktopStewardLeave(() => router.push(`/session/${encodeURIComponent(sessionId)}` as any))}
            onRefresh={async () => { setScopeRefresh(value => value + 1); await data.refresh(); }}
            onRefreshCatalog={data.refreshCatalog}
            onBoardUpdated={data.syncBoard}
            onOpenRetrospective={!readOnly && (feature || project) ? () => setReviewOpen(true) : undefined}
            canvasAvailable={canvasAvailable}
            onOpenCanvas={canvasAvailable ? openCanvas : undefined}
            onEditDelivery={(featurePath, tasks) => setDeliveryTarget({ featurePath, tasks })}
            onCreateNewProject={() => { void organize(true); }}
            focusedRef={focused}
            focusEpochRef={focusEpoch}
            stewardPanelDirtyRef={desktopStewardDirtyRef}
        /> : !scopeDesktop && !canvasOpen && params.author ? <View style={[styles.author, { backgroundColor: photo && !reduced ? 'transparent' : surface }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8 }}>
                <Text style={styles.meta}>{t('projectGoals.authoringHint')}</Text>
                {(feature || project) && !readOnly && (
                    <Button variant="toolbar" testID="project-mobile-author-bot-config" label={t('projectGoals.stewardBotConfigure')} disabled={data.offline || !machineId} onPress={() => setMobileBotPanelOpen(true)}>
                        <Ionicons name="sparkles-outline" size={14} color={theme.colors.textLink} />
                        <Text style={styles.link}>{t('projectGoals.stewardBotConfigure')}</Text>
                    </Button>
                )}
            </View>
            <SessionView key={params.author} id={params.author} embedded fullWidth />
        </View>
            : isMobileScopeDraft ? (() => {
                const scopePath = feature?.featurePath ?? params.feature ?? project!.projectPath;
                const matchedFeat = project!.features.find(entry => normalizeArchivePath(entry.featurePath) === normalizeArchivePath(scopePath));
                const isProjectRootScope = normalizeArchivePath(scopePath) === normalizeArchivePath(project!.projectPath);
                const draftTarget: GoalDraftTarget = !isProjectRootScope
                    ? {
                        kind: 'feature',
                        projectPath: project!.projectPath,
                        projectTitle: project!.title,
                        featurePath: matchedFeat?.featurePath ?? scopePath,
                        featureTitle: matchedFeat?.title ?? feature?.title ?? scopePath.split('/').filter(Boolean).pop() ?? '',
                        directory: matchedFeat?.featurePath ?? scopePath,
                    }
                    : {
                        kind: 'project',
                        projectPath: project!.projectPath,
                        projectTitle: project!.title,
                        featurePath: project!.projectPath,
                        directory: project!.projectPath,
                    };
                return <View style={[styles.author, { backgroundColor: photo && !reduced ? 'transparent' : surface }]} testID="mobile-project-draft-screen">
                    <SafeAreaInsetsContext.Provider value={{ ...safeArea, top: 0, bottom: 0 }}>
                        <GoalDraftComposer
                            machineId={machineId}
                            target={draftTarget}
                            scopeOverviewGoal={matchedFeat?.summary ?? project?.summary ?? ''}
                            offline={data.offline}
                            readOnly={readOnly}
                            compact
                            onOpenStewardTemplates={!readOnly && !data.offline && canCreateProjectConversation() ? () => openMobileStewardTemplates(draftTarget.featurePath, draftTarget.featureTitle ?? draftTarget.projectTitle) : undefined}
                            onNavigateReady={sessionId => router.replace(`/session/${encodeURIComponent(sessionId)}` as any)}
                        />
                    </SafeAreaInsetsContext.Provider>
                </View>;
            })()
            : task && feature ? <TaskWorkspace key={JSON.stringify([machineId, feature.featurePath, task.id])} machineId={machineId} projectPath={project?.projectPath ?? feature.featurePath} projectTitle={project?.title ?? feature.title} featurePath={feature.featurePath} task={task}
                mobileMenuOpen={taskMenuOpen} closeMobileMenu={() => setTaskMenuOpen(false)} openProjectMenu={() => setMoreOpen(true)} editDelivery={setDeliveryTasks} openCardConversation={openCardConversation} featureTitle={feature.title} githubUrl={project?.githubUrl} catalogScrollPosition={scrollPosition} onCatalogScroll={offset => { scrollPosition.current = offset; catalogStates.set(scope, { query, status: statusFilter, scroll: offset }); }} query={query} setQuery={setQuery} statusFilter={statusFilter} setStatusFilter={setStatusFilter}
                deselectTask={() => go({ task: undefined, view: 'files' })} openGlobalConversation={() => { void openGlobalConversation(); }} globalBusy={busy} allTasks={tasks} conversationId={params.conversation} draftMode={params.draft === '1'} onStartDraft={() => navigate({ conversation: undefined, draft: '1', ...(mobile ? { view: 'chat' } : {}) })} agent={agent} offline={data.offline}
                mobileView={params.view} readerPath={params.file} changeView={view => { Keyboard.dismiss(); navigate({ view, file: undefined }); }} openReader={file => { Keyboard.dismiss(); navigate({ file, view: 'reader' }); }} closeReader={() => navigate({ view: 'files', file: undefined })}
                refresh={data.refresh} selectTask={selectTaskCard} selectConversation={id => navigate({ conversation: id, draft: undefined, ...(mobile ? { view: id ? 'chat' : 'details' } : {}) })} />
            : <ScopeCatalog enabled={scopeDesktop || canvasOpen} canvasOpen={canvasOpen} initialTab={params.view === 'files' ? 'files' : undefined} scopePath={params.feature ?? project?.projectPath} projectPath={project?.projectPath} machineId={machineId} title={feature?.title ?? project?.title ?? ''} connecting={data.status === 'connecting'} conversationId={params.conversation ?? params.author} agent={agent} offline={data.offline} revision={JSON.stringify([feature?.revision, (selectedMachine?.daemonState as { goalProjectRevision?: string } | null)?.goalProjectRevision, scopeRefresh])} surface={surface} selectConversation={id => navigate({ conversation: id, author: undefined, draft: undefined })}><ScrollView ref={catalogScroll} onContentSizeChange={() => catalogScroll.current?.scrollTo({ y: scrollPosition.current, animated: false })} onScroll={event => { scrollPosition.current = event.nativeEvent.contentOffset.y; catalogStates.set(scope, { query, status: statusFilter, scroll: scrollPosition.current }); }} scrollEventThrottle={100} style={[styles.catalog, { backgroundColor: surface }]} contentContainerStyle={[styles.catalogContent, mobile && styles.mobileCatalog]}>
                <CatalogHeading githubUrl={project?.githubUrl} title={feature ? feature.title : params.feature ? t('projectGoals.loadingTasks') : project ? project.title : t('projectGoals.allProjects')} subtitle={feature ? `${tasks.length} ${t('projectGoals.tasks')}` : project ? project.summary || t('projectGoals.subprojects') : t('projectGoals.galleryDescription')} query={query} setQuery={setQuery} />
                {params.task && feature && !task && <Text style={styles.error}>{t('projectGoals.taskMissing')}</Text>}
                {!data.contentLoaded && (data.status === 'loading' || data.status === 'connecting') ? <ProjectLoading kind={scopeDesktop ? params.feature ? 'tasks' : params.project ? 'features' : 'projects' : 'projects'} /> : feature ? <TaskCards globalCard={!mobile ? <GlobalConversationCard selected={!!params.conversation || !!params.author} busy={busy} onPress={() => { void openGlobalConversation(); }} /> : undefined} machineId={machineId} featurePath={feature.featurePath} onRefresh={data.refresh} onDelivery={target => setDeliveryTasks([target])} tasks={tasks} query={query} status={statusFilter} setStatus={setStatusFilter} onSelect={selectTaskCard} mobile={mobile} actionLabel={target => { const cached = readProjectCache(projectCacheKey('history', machineId, feature!.featurePath, target.id), projectHistorySchema); const known = data.board?.sessions[target.id] ?? cached?.value.sessions; return t(known ? known.length ? 'projectGoals.continueChat' : 'projectGoals.openChat' : 'projectGoals.chooseChat'); }} onAction={target => { if (mobile) void cardAction.continueTask(target); else void openCardConversation(target); }} offline={data.offline} busy={busy || cardAction.busy} hideExecution />
                    : project ? <ProjectFeatureLibrary machineId={machineId} entries={[...(project.direct ? [project.direct] : []), ...project.features]} query={query} projectPath={project.projectPath} onSelect={chooseFeature} compactList={mobile} />
                        : <ProjectLibrary key={machineId} machineId={machineId} projects={data.projects} loaded={data.loaded} query={query} onSelect={chooseProject} onOpenItem={item => {
                            if (item.kind === 'file') setSavedFile(item);
                            else go({ project: item.parentProjectPath, feature: item.projectPath, task: undefined });
                        }} />}
                {data.status === 'offline' && <Empty text={t('projectGoals.offlineArchive')} />}
                {feature && !tasks.length && <Empty text={t('projectGoals.emptyTasks')} />}
            </ScrollView></ScopeCatalog>}
        {savedFile && <ProjectSavedFile key={savedFile.projectPath} machineId={machineId} item={savedFile} onClose={() => setSavedFile(null)} />}
        {reviewOpen && <ProjectRetrospective key={scope} machineId={machineId} featurePaths={feature ? [feature.featurePath] : [...new Set([...(project?.features.map(item => item.featurePath) ?? []), ...(project?.direct ? [project.direct.featurePath] : [])])]} disabled={readOnly || data.offline || busy} onClose={() => setReviewOpen(false)} onStart={startRetrospective} onSaved={data.refresh} onOpenTask={item => { setReviewOpen(false); go({ feature: item.featurePath, task: item.task.id }); }} />}
        {deliveryTarget && !!deliveryTarget.tasks.length && <ProjectDeliveryEditor key={JSON.stringify([accountKey(), machineId, deliveryTarget.featurePath])} machineId={machineId} featurePath={deliveryTarget.featurePath} tasks={deliveryTarget.tasks} onClose={() => setDeliveryTarget(null)} onSaved={data.refresh} onDiscuss={target => { setDeliveryTarget(null); if (mobile) void cardAction.continueTask(target); else void openCardConversation(target); }} />}
        {mobile && !!mobileStewardEffectivePath && (
            <ProjectStewardTemplateModal
                visible={mobileStewardOpen}
                scopeTitle={mobileStewardEffectiveTitle}
                scopePath={mobileStewardEffectivePath}
                initialEngineeringPath={mobileStewardEffectiveEng}
                initialProfile={mobileStewardProfile}
                profileLoading={mobileStewardProfileLoading}
                profileLoadError={mobileStewardProfileError}
                onRetryProfileLoad={() => openMobileStewardTemplates(mobileStewardEffectivePath, mobileStewardTarget?.title)}
                defaultAgent={agent}
                busy={busy}
                error={mobileStewardError}
                onClose={() => {
                    mobileStewardLoadSeqRef.current++;
                    setMobileStewardOpen(false);
                    setMobileStewardTarget(null);
                    setMobileStewardProfile(undefined);
                    setMobileStewardProfileLoading(false);
                    setMobileStewardProfileError(null);
                    setMobileStewardError(null);
                }}
                onLaunch={async (request: ProjectStewardLaunchRequest) => {
                    const targetScope = mobileStewardEffectivePath;
                    if (!targetScope || mobileStewardLockRef.current || busy || !machineId || readOnly || data.offline) return;
                    const owner = accountKey();
                    const requestedScope = scope;
                    const requestedEpoch = navigationEpoch.current;
                    const requestedLocation = latestLocation.current;
                    const requestedFocusEpoch = focusEpoch.current;
                    const attemptKey = JSON.stringify([owner, machineId, targetScope, request.templateId, request.agent, request.botName ?? '', request.engineeringPath ?? '']);
                    const activeAttempt = getOrCreateStewardAttempt(attemptKey, requestId);
                    mobileStewardLockRef.current = true;
                    setBusy(true); setMobileStewardError(null);
                    let settled = false;
                    try {
                        const result = await machineStartGoalAuthor(machineId, {
                            scopePath: targetScope,
                            requestId: activeAttempt.requestId,
                            agent: request.agent,
                            stewardTemplate: request.templateId,
                            ...(request.botName ? { botName: request.botName } : {}),
                            ...(request.engineeringPath ? { engineeringPath: request.engineeringPath } : {}),
                            language: getCurrentLanguage(),
                        });
                        // Always settle idempotency state BEFORE any UI/focus/location guard so blur or
                        // location changes mid-request never drop a possibly-dispatched requestId.
                        if (result.type === 'success') {
                            settleStewardAttempt(attemptKey, activeAttempt, 'success');
                            settled = true;
                        } else {
                            const wasNotDispatched = result.type === 'error' && 'notDispatched' in result && result.notDispatched === true;
                            settleStewardAttempt(attemptKey, activeAttempt, wasNotDispatched ? 'notDispatched' : 'uncertain');
                            settled = true;
                            throw new Error(result.type === 'error' ? result.errorMessage : t('projectGoals.sessionUnavailable'));
                        }
                        if (!alive.current || !accountRuntimeCurrent() || accountKey() !== owner) return;
                        const key = projectCacheKey('history', machineId, targetScope);
                        const prev = readProjectCache(key, projectHistorySchema)?.value.sessions ?? [];
                        const linked: GoalTaskSession = { sessionId: result.sessionId, title: mobileStewardEffectiveTitle, directory: targetScope, updatedAt: Date.now(), executed: true };
                        writeProjectCache(key, { sessions: [linked, ...prev.filter(s => s.sessionId !== linked.sessionId)] });
                        setMobileStewardOpen(false);
                        setMobileStewardTarget(null);
                        if (
                            !focused.current
                            || focusEpoch.current !== requestedFocusEpoch
                            || scopeRef.current !== requestedScope
                            || navigationEpoch.current !== requestedEpoch
                            || latestLocation.current !== requestedLocation
                        ) {
                            return;
                        }
                        navigate({ ...(mobileStewardTarget ? { project: mobileStewardTarget.scopePath } : {}), author: result.sessionId, conversation: undefined, task: undefined, draft: undefined });
                    } catch (err) {
                        if (!settled) {
                            settleStewardAttempt(attemptKey, activeAttempt, 'uncertain');
                        }
                        if (
                            alive.current
                            && focused.current
                            && focusEpoch.current === requestedFocusEpoch
                            && accountRuntimeCurrent()
                            && accountKey() === owner
                            && scopeRef.current === requestedScope
                            && navigationEpoch.current === requestedEpoch
                            && latestLocation.current === requestedLocation
                        ) {
                            setMobileStewardError(err instanceof Error ? err.message : String(err));
                        }
                    } finally {
                        mobileStewardLockRef.current = false;
                        if (alive.current) setBusy(false);
                    }
                }}
            />
        )}
        {mobile && (feature || project) && mobileBotPanelOpen && (
            <RNModal transparent visible animationType={Platform.OS === 'web' ? 'none' : 'slide'} onRequestClose={closeMobileBotPanel}>
                <View style={styles.mobileSheetBackdrop}>
                    <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={t('common.cancel')} accessibilityRole="button" onPress={closeMobileBotPanel} />
                    <View style={[styles.mobileSheet, { height: '86%', paddingBottom: Math.max(12, safeArea.bottom) }]}>
                        <View style={styles.line}>
                            <Text style={[styles.mobileTitle, { flex: 1 }]}>{t('projectGoals.stewardPanelTitle')}</Text>
                            <Button variant="icon" label={t('sidebarLists.close')} onPress={closeMobileBotPanel}>
                                <Ionicons name="close" size={22} color={theme.colors.text} />
                            </Button>
                        </View>
                        <ProjectStewardBotPanel
                            machineId={machineId}
                            scopePath={feature?.featurePath ?? project?.projectPath ?? ''}
                            projectTitle={project?.title ?? feature?.title ?? ''}
                            featureTitle={feature && feature.featurePath !== project?.projectPath ? feature.title : undefined}
                            engineeringPath={project?.engineeringPath}
                            activeSession={params.author ? storage.getState().sessions[params.author] : params.conversation ? storage.getState().sessions[params.conversation] : undefined}
                            offline={data.offline}
                            readOnly={readOnly}
                            standalone
                            onDirtyChange={dirty => { mobileBotPanelDirtyRef.current = dirty; }}
                            onNavigateAway={() => {
                                mobileBotPanelDirtyRef.current = false;
                                setMobileBotPanelOpen(false);
                            }}
                            onOpenStewardTemplates={() => {
                                guardMobileBotLeave(() => {
                                    setMobileBotPanelOpen(false);
                                    openMobileStewardTemplates(feature?.featurePath ?? project?.projectPath);
                                });
                            }}
                        />
                    </View>
                </View>
            </RNModal>
        )}
    </View></ProjectSurfaces.Provider></ProjectWorkspaceWidthProvider></ProjectSessionMonitor></ProjectConversationNavigationProvider>;
}

function ScopeCatalog({ scopePath, children, enabled, ...props }: Omit<React.ComponentProps<typeof ProjectOverviewWorkspace>, 'scopePath'> & { scopePath?: string; enabled: boolean }) {
    return enabled && scopePath ? <ProjectOverviewWorkspace key={scopePath} scopePath={scopePath} {...props}>{children}</ProjectOverviewWorkspace> : <>{children}</>;
}
function ProjectLoading({ kind }: { kind: 'projects' | 'features' | 'tasks' }) {
    return <View testID="project-loading" accessibilityLabel={t('projectGoals.loadingArchive')} accessibilityState={{ busy: true }} style={{ gap: 20 }}>
        <Text style={styles.meta}>{t('projectGoals.loadingArchive')}</Text>
        {kind !== 'tasks' ? <ProjectGalleryLoading compact={kind === 'projects'} /> : <View style={styles.grid} testID="project-tasks-loading">{Array.from({ length: 6 }, (_, i) => <View key={i} style={styles.taskCard}><View style={[styles.taskCardContent, styles.loadingCard, { minHeight: 230 }]}><View style={[styles.skeletonLine, { width: '30%' }]} /><View style={[styles.skeletonLine, { width: '75%' }]} /><View style={[styles.skeletonLine, { width: '90%' }]} /><View style={[styles.skeletonLine, { width: '65%' }]} /></View></View>)}</View>}
    </View>;
}

function CatalogHeading({ title, subtitle, query, setQuery, githubUrl }: { githubUrl?: string; title: string; subtitle: string; query: string; setQuery: (value: string) => void }) {
    const { theme } = useUnistyles();
    return <View style={styles.catalogHeading} testID="project-catalog-heading"><View style={{ gap: 8, flexShrink: 1 }}><View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text accessibilityRole="header" style={[styles.heading, { flexShrink: 1 }]}>{title}</Text>{githubUrl && <Button variant="icon" label={`GitHub: ${githubUrl}`} tooltip={githubUrl} testID="project-github-link" onPress={() => { void openExternalUrl(githubUrl); }}><Ionicons name="logo-github" size={22} color={theme.colors.textSecondary} /></Button>}</View><View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}><Text style={styles.meta}>{subtitle}</Text><ProjectSessionSummary /></View></View>
        <TextInput style={styles.search} placeholder={t('projectGoals.search')} placeholderTextColor={theme.colors.input.placeholder} value={query} onChangeText={setQuery} accessibilityLabel={t('projectGoals.search')} /></View>;
}

type TaskStatusFilter = 'all' | GoalTask['status'];
function ApprovalTag({ task }: { task: GoalTask }) {
    const { theme } = useUnistyles();
    const state = taskApproval(task);
    const needsDecision = task.review?.decisions.some(item => !item.answer);
    const label = needsDecision ? 'needsJudgment' : state === 'accepted' ? 'accepted' : state === 'changed' ? 'changed' : state === 'unreviewed' ? 'notReviewed' : 'autoMaintainDelivery';
    const warning = needsDecision || state === 'changed';
    return <View style={[styles.tag, state === 'accepted' ? styles.acceptedTag : warning ? styles.pendingTag : { backgroundColor: theme.colors.surfaceSelected }]}><Text numberOfLines={2} style={[styles.tagText, { maxWidth: 110 }, state === 'accepted' ? styles.acceptedText : warning ? styles.pendingText : { color: theme.colors.textSecondary }]}>{t(`projectGoals.${label}`)}</Text></View>;
}
export function TaskCards({ globalCard, machineId, featurePath, onRefresh, onDelivery, tasks, query, status, setStatus, selectedId, onSelect, onAction, offline, busy, hideExecution, mobile = false, actionLabel }: {
    globalCard?: React.ReactNode; machineId: string; featurePath: string;
    query: string; status: TaskStatusFilter; setStatus: (status: TaskStatusFilter) => void; mobile?: boolean; actionLabel?: (task: GoalTask) => string;
    onDelivery?: (task: GoalTask) => void; onRefresh?: () => Promise<void>;
    tasks: GoalTask[]; selectedId?: string; onSelect: (id: string) => void; onAction?: (task: GoalTask, action: 'chat' | 'execute') => void; offline?: boolean; busy?: boolean; hideExecution?: boolean;
}) {
    const { theme } = useUnistyles();
    const statuses: GoalTask['status'][] = ['pending', 'running', 'review', 'done', 'blocked', ...(tasks.some(task => task.status === 'unknown') ? ['unknown' as const] : [])];
    // Equal implicit rows preserve card dimensions after the catalog narrows to one column.
    const desktopGrid = Platform.OS === 'web' && !mobile ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(248px, 100%), 248px))', gridAutoRows: '1fr' } as any : undefined;
    const visible = tasks.filter(task => (status === 'all' || task.status === status) && (task.title + task.goal).toLowerCase().includes(query.toLowerCase()));
    return <View style={styles.taskBoard} testID="project-task-board">
        <View style={styles.taskFilters} testID="project-task-filters">
            {(['all', ...statuses] as const).map(value => <Button key={value} variant="chip" selected={status === value} label={value === 'all' ? t('goalBoard.allTasks') : t(`goalBoard.status.${value}`)} onPress={() => setStatus(value)} testID={`project-task-filter-${value}`}><Text style={status === value ? styles.link : styles.meta}>{value === 'all' ? t('goalBoard.allTasks') : t(`goalBoard.status.${value}`)}</Text><Text style={styles.taskNumber}>{value === 'all' ? tasks.length : tasks.filter(task => task.status === value).length}</Text></Button>)}
        </View>
        <View style={[styles.grid, desktopGrid]}>{globalCard}{visible.map(task => <GoalBoardCard key={task.id} selected={selectedId === task.id} style={[styles.taskCard, mobile && styles.mobileTaskCard, task.status === 'running' && styles.runningCard]} testID={`project-task-card-${task.id}`}>
        <View style={[styles.line, { justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 8 }]}><View style={styles.line}><Text style={styles.taskNumber}>{task.code || `TASK ${String(tasks.indexOf(task) + 1).padStart(2, '0')}`}</Text><ProjectTaskProgress compact machineId={machineId} featurePath={featurePath} task={task} disabled={offline || busy} onSaved={onRefresh} /></View><Button variant="toolbar" label={t('projectGoals.editDelivery')} disabled={!onDelivery || offline || busy || isReadOnlyProjectPreview()} onPress={() => onDelivery?.(task)} testID={`project-task-delivery-${task.id}`}><ApprovalTag task={task} /></Button></View>
        <Button variant="card" selected={selectedId === task.id} label={task.title} onPress={() => onSelect(task.id)}>
            <View style={styles.taskCardContent}>
                <Text numberOfLines={2} style={styles.cardTitle}>{task.title}</Text><Text numberOfLines={2} style={styles.taskGoal}>{task.goal || task.title}</Text><View style={styles.taskDelivery}><Ionicons name="document-text-outline" size={13} color={theme.colors.textLink} /><Text numberOfLines={2} style={[styles.meta, { flex: 1 }]}>{task.expectedDeliverables.join(' · ') || t('projectGoals.noExpected')}</Text></View></View>
        </Button>
        {onAction && mobile ? <View style={styles.mobileCardActions}><Button variant="primary" label={actionLabel?.(task) ?? t('projectGoals.chooseChat')} disabled={offline || busy} busy={busy} testID={`project-task-continue-${task.id}`} onPress={() => onAction(task, 'chat')}><Ionicons name="chatbubble-outline" size={16} color={theme.colors.textLink} /><Text style={styles.link}>{actionLabel?.(task) ?? t('projectGoals.chooseChat')}</Text></Button></View> : onAction && <View style={styles.cardActions}><ProjectTaskSessions task={task} machineId={machineId} featurePath={featurePath} disabled={busy} offline={offline} onFallback={() => onAction(task, 'chat')} />
            {!isReadOnlyProjectPreview() && !hideExecution && taskCanExecute(task) && <Button variant="toolbar" label={t('projectGoals.execute')} disabled={offline || busy} onPress={() => onAction(task, 'execute')}><Ionicons name="play" size={17} color={theme.colors.textLink} /></Button>}</View>}
        <RunningTaskBorder task={task} machineId={machineId} featurePath={featurePath} />
    </GoalBoardCard>)}</View>{!visible.length && <View style={styles.noFilteredTasks}><Text style={styles.meta}>{t('goalBoard.noMatches')}</Text></View>}
    </View>;
}

type TaskWorkspaceProps = { mobileMenuOpen?: boolean; closeMobileMenu: () => void; openProjectMenu: () => void; deselectTask: () => void; openGlobalConversation: () => void; globalBusy: boolean; catalogScrollPosition: React.MutableRefObject<number>; onCatalogScroll: (offset: number) => void; editDelivery: (tasks: GoalTask[]) => void; openCardConversation: (task: GoalTask) => Promise<void>; mobileView?: string; readerPath?: string; changeView: (view: string) => void; openReader: (file: string) => void; closeReader: () => void; projectPath: string; projectTitle: string; featureTitle: string; githubUrl?: string; query: string; setQuery: (value: string) => void; statusFilter: TaskStatusFilter; setStatusFilter: (value: TaskStatusFilter) => void; machineId: string; featurePath: string; task: GoalTask; allTasks: GoalTask[]; conversationId?: string; draftMode?: boolean; onStartDraft: () => void; agent: GoalAuthorAgent; offline: boolean; refresh: () => Promise<void>; selectTask: (id: string) => void; selectConversation: (id?: string) => void; };
function TaskWorkspace(props: TaskWorkspaceProps) {
    const { machineId, featurePath, task } = props;
    const binding = React.useMemo(() => projectTaskFiles(machineId, featurePath, task), [machineId, featurePath, task.id, task.indexPath]);
    return <SessionFileWorkspaceProvider sessionId={props.conversationId ?? ''} binding={binding}><TaskWorkspaceContent {...props} /></SessionFileWorkspaceProvider>;
}
function TaskWorkspaceContent(props: TaskWorkspaceProps) {
    const { task, machineId, featurePath, allTasks, selectTask, selectConversation, refresh, agent, offline } = props;
    const taskRouter = useRouter();
    const { theme } = useUnistyles();
    const workspace = useFileWorkspace()!;
    const safeArea = useSafeAreaInsets();
    const readOnly = isReadOnlyProjectPreview();
    const taskHistory = useProjectTaskHistory(machineId, featurePath, task.id, workspace.root);
    const skin = useLocalSetting('desktopSkinId');
    const reduced = useReducedTransparency();
    const desktop = useIsTablet() && Platform.OS === 'web';
    const photo = desktop && skin !== 'default';
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const mobile = Platform.OS !== 'web' || windowWidth < 1100;
    const surface = photo ? reduced ? theme.colors.desktopSkin.readingSolid : mobile ? theme.colors.desktopSkin.readingCompact : 'transparent' : theme.colors.surface;
    const mobileView = props.mobileView === 'files' ? 'files' : props.mobileView === 'chat' || (!props.mobileView && (props.conversationId || props.draftMode)) ? 'chat' : 'details';
    const { rightExpandedWidth } = useDesktopWorkspaceLayout();
    const fileRequest = React.useRef(workspace.openRequestId);
    React.useEffect(() => {
        if (fileRequest.current === workspace.openRequestId) return;
        fileRequest.current = workspace.openRequestId;
        if (mobile && focused.current && props.mobileView !== 'reader' && workspace.snapshot.active) props.openReader(workspace.snapshot.active);
    }, [workspace.openRequestId, workspace.snapshot.active, mobile, props.mobileView]);
    const { width: rowWidth, measure: setRowWidth, catalogWidth: preferredCatalogWidth, resizeCatalog } = useProjectWorkspaceWidth();
    const [tab, setTab] = React.useState('details');
    const [busy, setBusy] = React.useState(false);
    const [executionAttempted, setExecutionAttempted] = React.useState(() => projectTaskExecutionAttempted(machineId, task));
    const [error, setError] = React.useState<string | null>(null);
    const [compactTab, setCompactTab] = React.useState(props.conversationId || props.draftMode ? 'chat' : 'details');
    React.useEffect(() => {
        setCompactTab(current => (props.conversationId || props.draftMode) ? 'chat' : current === 'chat' ? 'tasks' : current);
    }, [props.conversationId, props.draftMode]);
    const [localHistory, setLocalHistory] = React.useState<GoalTaskSession[]>([]);
    const lifetime = React.useRef({ alive: true });
    const focused = React.useRef(true);
    const focusEpoch = React.useRef(0);
    useFocusEffect(React.useCallback(() => { focused.current = true; focusEpoch.current++; return () => { focused.current = false; focusEpoch.current++; }; }, []));
    const action = React.useRef<{ key: string; id: string; uncertain: boolean } | null>(null);
    const opening = React.useRef(false);
    React.useEffect(() => { lifetime.current.alive = true; return () => { lifetime.current.alive = false; }; }, []);
    const historyFromStore = storage(state => Object.values(state.sessions)
        .map(session => `${session.id}:${session.updatedAt}:${session.metadata?.machineId}:${session.metadata?.path}:${session.metadata?.goalBoard?.featurePath}:${session.metadata?.goalBoard?.taskId}:${isSessionArchived(session)}`).sort().join('|'));
    const deletionRevision = React.useSyncExternalStore(subscribeProjectSessionDeletions, getProjectSessionDeletionRevision, getProjectSessionDeletionRevision);
    const history = React.useMemo(() => {
        return mergeProjectTaskHistory([...taskHistory.sessions, ...localHistory], Object.values(storage.getState().sessions), { machineId, featurePath, taskId: task.id, directory: workspace.root });
    }, [taskHistory.sessions, localHistory, historyFromStore, deletionRevision, machineId, featurePath, task.id, workspace.root]);
    const conversationId = props.conversationId && !isProjectSessionDeleted(props.conversationId) ? props.conversationId : undefined;
    const conversationState = useProjectConversation(props.conversationId, history.some(value => value.sessionId === props.conversationId), metadata =>
        metadata.machineId === machineId && (projectSessionMatchesTask(metadata, machineId, featurePath, task.id, workspace.root)
            || (!metadata.goalBoard && history.some(value => value.sessionId === props.conversationId))));
    const conversationVerified = conversationState.verified;
    const conversationRejected = conversationState.rejected;
    const start = async (target: GoalTask, mode: 'chat' | 'execute', keepFileVisible = false, forceNew = false) => {
        if (opening.current) return;
        if (target.id !== task.id) { if (mode === 'chat' && desktop) void props.openCardConversation(target); else selectTask(target.id); return; }
        if (mode === 'chat' && !forceNew && history.length) {
            setError(null);
            setCompactTab('chat');
            selectConversation(history[0].sessionId);
            return history[0].sessionId;
        }
        if (offline || (readOnly && mode !== 'chat')) return;
        opening.current = true;
        setBusy(true); setError(null);
        if (mode === 'execute') { markProjectTaskExecutionAttempt(machineId, task); setExecutionAttempted(true); }
        const key = `${target.id}:${mode}`;
        if (!action.current || action.current.key !== key || !action.current.uncertain) action.current = { key, id: requestId(), uncertain: true };
        try {
            const result = mode === 'chat' ? await openProjectGoalConversation(machineId, featurePath, target, action.current.id, agent, history, forceNew, taskHistory.verification) : null;
            const id = result?.session.sessionId ?? await launchProjectGoalTask(machineId, featurePath, target, mode, action.current.id, agent);
            if (!lifetime.current.alive || !focused.current) return;
            action.current.uncertain = false;
            setLocalHistory(values => [...values.filter(session => session.sessionId !== id), result?.session ?? { sessionId: id, title: task.title, directory: workspace.root, updatedAt: Date.now(), executed: mode === 'execute' }]);
            if (!keepFileVisible) setCompactTab('chat'); selectConversation(id);
            const linked = result?.session ?? { sessionId: id, title: task.title, directory: workspace.root, updatedAt: Date.now(), executed: mode === 'execute' };
            writeProjectCache(projectCacheKey('history', machineId, featurePath, task.id), { sessions: [linked, ...history.filter(session => session.sessionId !== id)].slice(0, 1000) });
            if (mode === 'execute') void refresh();
            return id;
        } catch (error) { if (lifetime.current.alive) {
            if (mode === 'execute' && error instanceof ProjectGoalLaunchError && error.notDispatched) { clearUndispatchedProjectTaskAttempt(machineId, task); setExecutionAttempted(false); }
            setError(error instanceof Error ? error.message : String(error)); if (mode === 'execute') void refresh();
        } }
        finally { opening.current = false; if (lifetime.current.alive) setBusy(false); }
    };
    const resolveNextConversation = taskHistory.nextCursor ? async () => {
        const epoch = focusEpoch.current;
        try {
            const page = await readTaskCardHistory(cursor => loadProjectTaskHistory(machineId, featurePath, task.id, cursor ?? taskHistory.nextCursor, undefined, taskHistory.verification),
                sessions => mergeProjectTaskHistory(sessions, Object.values(storage.getState().sessions), { machineId, featurePath, taskId: task.id, directory: workspace.root })[0]);
            if (!lifetime.current.alive || !focused.current || focusEpoch.current !== epoch) throw new Error('Project conversation lookup cancelled');
            setLocalHistory(values => [...new Map([...values, ...page.sessions].map(session => [session.sessionId, session])).values()]);
            return page.conversation?.sessionId;
        } catch (error) {
            if (lifetime.current.alive && focused.current && focusEpoch.current === epoch) setError(error instanceof Error ? error.message : String(error));
            throw error;
        }
    } : undefined;
    const openFile = async (path: string) => {
        if (mobile) { props.openReader(path); return; }
        setCompactTab('file');
        const alreadyOpen = !!workspace.controller.getSnapshot().documents[path];
        void workspace.openReference(path).then(() => { if (alreadyOpen) return workspace.controller.refresh(path); });
        // Reading a file does not create a conversation or reserve an empty chat column.
    };
    const listDirectory = React.useCallback(async (_sessionId: string, path: string) => {
        try { return await projectGoalRequest<{ success: boolean; entries?: DirectoryEntry[]; error?: string }>(machineId, 'goalTaskListDirectory', { featurePath, taskId: task.id, path }); }
        catch (error) { return { success: false, error: error instanceof Error ? error.message : String(error) }; }
    }, [machineId, featurePath, task.id]);
    const directoryCacheKey = JSON.stringify([accountKey(), machineId, workspace.root]);
    const directoryMachine = useMachine(machineId);
    const directoryRevision = (directoryMachine?.daemonState as { goalProjectRevision?: string } | null)?.goalProjectRevision;
    const runtimeAccount = accountKey();
    React.useEffect(() => {
        if (!offline) void getDirectoryCache(directoryCacheKey).load(workspace.root, () => listDirectory('', workspace.root), () => accountRuntimeCurrent() && accountKey() === runtimeAccount);
    }, [directoryCacheKey, workspace.root, listDirectory, directoryRevision, offline]);
    const wide = !mobile;
    const rightWidth = wide ? Math.min(rightExpandedWidth || 340, Math.max(280, rowWidth * 0.3)) : undefined;
    const fileOpen = workspace.enabled && workspace.snapshot.open;
    const maximized = fileOpen && workspace.maximized;
    React.useEffect(() => { if (!fileOpen && workspace.maximized) workspace.setMaximized(false); }, [fileOpen, workspace.maximized, workspace.setMaximized]);
    React.useEffect(() => {
        return subscribeGoalDraftSessionCreated(event => {
            if (event.machineId !== machineId || event.target.kind !== 'task' || event.target.taskId !== task.id) return;
            if (normalizeArchivePath(event.target.featurePath) !== normalizeArchivePath(featurePath)) return;
            setLocalHistory(values => [...values.filter(session => session.sessionId !== event.session.sessionId), event.session]);
        });
    }, [machineId, featurePath, task.id]);
    const taskDraftTarget = React.useMemo<GoalDraftTarget>(() => ({
        kind: 'task',
        projectPath: props.projectPath,
        projectTitle: props.projectTitle,
        featurePath,
        featureTitle: normalizeArchivePath(featurePath) === normalizeArchivePath(props.projectPath) ? undefined : props.featureTitle,
        taskId: task.id,
        taskTitle: task.title,
        directory: workspace.root,
    }), [props.projectPath, props.projectTitle, featurePath, props.featureTitle, task.id, task.title, workspace.root]);
    const showTaskDraft = !conversationId && !readOnly && canCreateProjectConversation() && (Boolean(props.draftMode) || history.length === 0);
    // Keep the header mounted while a deleted route advances to its successor.
    const showChat = !!props.conversationId || Boolean(props.draftMode);
    const centerOpen = showChat || fileOpen;
    const catalogWidth = getProjectCatalogWidth(rowWidth, rightWidth ?? 0, preferredCatalogWidth);
    const showTaskFiles = () => { if (mobile) props.changeView('files'); else { setTab('files'); if (fileOpen) setCompactTab('file'); } };
    const openOrStartTaskChat = () => {
        if (!history.length && !readOnly && canCreateProjectConversation()) {
            if (!mobile) setCompactTab('chat');
            props.onStartDraft();
            return;
        }
        void start(task, 'chat');
    };
    const emptyConversation = <ProjectConversationEmptyState task={task} compact={mobile} onStart={openOrStartTaskChat} startLabel={t(history.length ? 'projectGoals.continueChat' : 'projectGoals.openChat')} disabled={busy || (!history.length && (offline || !canCreateProjectConversation()))} onFiles={showTaskFiles} />;
    const changeTab = (value: string) => { setTab(value); if (value === 'details' && showChat) setCompactTab('chat'); else if (value === 'files' && fileOpen) setCompactTab('file'); };
    const canExecute = !readOnly && taskCanExecute(task) && !executionAttempted && !history.some(session => session.executed);
    const details = <ProjectDetailsPanel style={[{ backgroundColor: surface }, wide ? { width: rightWidth, marginLeft: projectPanelGap } : { flex: 1 }]} testID="project-task-panel" tab={tab} onTab={changeTab} showTabs={!mobile}
        header={mobile ? <><ProjectTaskProgress machineId={machineId} featurePath={featurePath} task={task} disabled={offline || busy} onSaved={props.refresh} /><ApprovalTag task={task} /></> : <><ProjectTaskSwitcher tasks={allTasks} selectedId={task.id} onSelect={selectTask} /><View style={{ flex: 1 }} /><ProjectTaskProgress machineId={machineId} featurePath={featurePath} task={task} disabled={offline || busy} onSaved={props.refresh} /></>} footer={<>{readOnly && <Text style={styles.meta}>{t(canCreateProjectConversation() ? 'projectGoals.previewChatHint' : 'projectGoals.readOnlyArchive')}</Text>}<Button variant="primary" label={t(history.length ? 'projectGoals.continueChat' : 'projectGoals.openChat')} disabled={busy || (!history.length && (offline || !canCreateProjectConversation()))} onPress={openOrStartTaskChat} testID="project-task-open-chat"><Ionicons name="chatbubble-outline" size={16} color={theme.colors.text} /><Text style={styles.body}>{t(history.length ? 'projectGoals.continueChat' : 'projectGoals.openChat')}</Text></Button>
            {!mobile && canExecute && <Button variant="primary" label={t('projectGoals.execute')} disabled={busy || offline} onPress={() => { void start(task, 'execute'); }} testID="project-task-execute"><Ionicons name="play" size={16} color={theme.colors.textLink} /><Text style={styles.link}>{t('projectGoals.execute')}</Text></Button>}{busy && <ActivityIndicator size="small" color={theme.colors.textSecondary} />}</>}>
        {!mobile && tab === 'files' ? <ProjectArchiveTree machineId={machineId} scopePath={featurePath} taskId={task.id} sessionId={conversationId ?? ''} rootPath={workspace.root} listDirectory={listDirectory} cacheKey={directoryCacheKey} revision={directoryRevision} onOpenFile={path => { void openFile(path); }} />
            : <ScrollView style={styles.detailScroll}><ProjectTaskDetails task={task} number={allTasks.indexOf(task) + 1} approval={<ApprovalTag task={task} />} editDisabled={busy || (!history.length && (!canCreateProjectConversation() || offline))} onEdit={openOrStartTaskChat} onDelivery={() => props.editDelivery([task])} deliveryDisabled={readOnly || offline || busy}>
                {task.artifacts.filter(artifact => artifact.relation === 'output').map(artifact => <Deliverable key={artifact.id} {...{ artifact, task, machineId, featurePath, refresh }} openFile={openFile} offline={offline} />)}
            </ProjectTaskDetails></ScrollView>}
        {error && <Text accessibilityRole="alert" style={[styles.error, { padding: 12 }]}>{error}</Text>}
        {!readOnly && task.execution?.state === 'uncertain' && <Text style={[styles.meta, { paddingHorizontal: 14, paddingVertical: 6 }]}>{t('projectGoals.executionUncertain')}</Text>}
    </ProjectDetailsPanel>;
    const conversationHeader = <ProjectConversationHeader mobileMenu={mobile ? { open: !!props.mobileMenuOpen, onClose: props.closeMobileMenu, onView: props.changeView,
            onInfo: () => { if (conversationId) taskRouter.push(`/session/${conversationId}/info`); },
            onOrdinary: () => { if (conversationId) taskRouter.push(`/session/${conversationId}`); }, onProjectMenu: props.openProjectMenu, bottomInset: safeArea.bottom } : undefined} onGlobal={mobile ? undefined : props.openGlobalConversation} onClose={() => { setError(null); selectConversation(undefined); }} manage={!readOnly && conversationVerified} testIDPrefix="project-task" onResolveNext={resolveNextConversation} sessions={history} selectedId={props.conversationId} onSelect={id => { setError(null); selectConversation(id); }} onNew={canCreateProjectConversation() ? () => { if (readOnly) void start(task, 'chat', false, true); else { if (!mobile) setCompactTab('chat'); props.onStartDraft(); } } : undefined} onRefresh={() => { void taskHistory.read(); }} loading={taskHistory.loading} error={taskHistory.error} onRetry={() => { void taskHistory.read(); }} onMore={taskHistory.nextCursor ? () => { void taskHistory.read(taskHistory.nextCursor); } : undefined} busy={busy || props.globalBusy} offline={offline} mobile={mobile} />;
    const chat = <View testID="project-task-chat" style={[styles.chat, mobile && { borderWidth: 0, borderRadius: 0 }, { backgroundColor: surface }, wide && fileOpen && compactTab === 'file' && { display: 'none' }]}>
        {!mobile && conversationHeader}
        {conversationId && !conversationVerified ? <View style={styles.empty} testID="project-conversation-loading">{!conversationState.error && !conversationRejected && !offline && <ActivityIndicator color={theme.colors.textSecondary} />}<Text style={styles.meta}>{conversationState.error || t(conversationRejected ? 'projectGoals.sessionUnavailable' : offline ? 'projectGoals.offlineArchive' : 'common.loading')}</Text>{conversationState.error && <Button label={t('common.retry')} onPress={conversationState.retry}><Text style={styles.link}>{t('common.retry')}</Text></Button>}</View> : conversationId ? <SafeAreaInsetsContext.Provider value={mobile ? { ...safeArea, top: 0, bottom: 0 } : safeArea}><SessionView key={conversationId} id={conversationId} embedded fullWidth projectTaskContext={mobile} emptyState={desktop || mobile ? appendDraft => <ProjectConversationEmptyState task={task} compact={mobile} scrollable={false} onDraft={appendDraft} onFiles={showTaskFiles} /> : undefined} /></SafeAreaInsetsContext.Provider> : showTaskDraft ? <SafeAreaInsetsContext.Provider value={mobile ? { ...safeArea, top: 0, bottom: 0 } : safeArea}><GoalDraftComposer machineId={machineId} target={taskDraftTarget} task={task} offline={offline} readOnly={readOnly} compact={mobile} onFiles={showTaskFiles} onNavigateReady={sessionId => { if (!mobile) setCompactTab('chat'); selectConversation(sessionId); }} /></SafeAreaInsetsContext.Provider> : desktop || mobile ? emptyConversation : <View style={styles.empty}><Text style={styles.cardTitle}>{t('projectGoals.emptyChat')}</Text><Text style={styles.meta}>{t('projectGoals.emptyChatHint')}</Text><Button label={t('projectGoals.openChat')} disabled={busy || offline || !canCreateProjectConversation()} onPress={openOrStartTaskChat}><Text style={styles.link}>{t('projectGoals.openChat')}</Text></Button></View>}
    </View>;
    const catalogScroll = React.useRef<ScrollView>(null);
    const catalog = <ScrollView ref={catalogScroll} onContentSizeChange={() => catalogScroll.current?.scrollTo({ y: props.catalogScrollPosition.current, animated: false })} onScroll={event => props.onCatalogScroll(event.nativeEvent.contentOffset.y)} scrollEventThrottle={100} style={[styles.catalog, { backgroundColor: surface, borderRadius: 13 }]} contentContainerStyle={styles.taskCatalogContent}>
        <CatalogHeading githubUrl={props.githubUrl} title={props.featureTitle} subtitle={`${allTasks.length} ${t('projectGoals.tasks')}`} query={props.query} setQuery={props.setQuery} />
        <TaskCards globalCard={!mobile ? <GlobalConversationCard busy={props.globalBusy || busy} onPress={props.openGlobalConversation} /> : undefined} machineId={machineId} featurePath={featurePath} onRefresh={props.refresh} onDelivery={target => props.editDelivery([target])} tasks={allTasks} query={props.query} status={props.statusFilter} setStatus={props.setStatusFilter} selectedId={task.id} onSelect={selectTask} onAction={(task, mode) => { void start(task, mode); }} busy={busy} offline={offline} hideExecution={executionAttempted} />
    </ScrollView>;
    const reading = props.mobileView === 'reader' && !!props.readerPath;
    const readingArtifact = task.artifacts.find(value => value.path === props.readerPath && value.relation === 'output');
    if (mobile) return <MobileTaskWorkspace view={reading ? 'reader' : mobileView} menu={conversationHeader} chat={chat} details={details}
        files={<ProjectArchiveTree machineId={machineId} scopePath={featurePath} taskId={task.id} sessionId="" rootPath={workspace.root} listDirectory={listDirectory} cacheKey={directoryCacheKey} revision={directoryRevision} onOpenFile={path => { void openFile(path); }} />}
        reader={props.readerPath ? <MobileProjectFileReader scope={JSON.stringify([machineId, featurePath, task.id])} path={props.readerPath} footer={readingArtifact ? readable => <Deliverable artifact={readingArtifact} {...{ task, machineId, featurePath, refresh }} openFile={openFile} offline={offline} readable={readable} /> : undefined} /> : undefined} />;
    return <View style={styles.taskArea}>
        {!wide && <View style={styles.compactTabs}><PanelTabs activeTab={compactTab} onTabChange={setCompactTab} testIDPrefix="project-workspace" tabs={[{ key: 'tasks', label: t('projectGoals.tasks'), icon: 'grid-outline' }, ...(showChat ? [{ key: 'chat', label: t('projectGoals.discussion'), icon: 'chatbubble-outline' as const }] : []), ...(fileOpen ? [{ key: 'file', label: t('projectGoals.files'), icon: 'document-outline' as const }] : []), { key: 'details', label: t('projectGoals.details'), icon: 'reader-outline' }]} /></View>}
        <View style={[styles.workspaceRow, !wide && { flexDirection: 'column' }]} onLayout={event => setRowWidth(Math.round(event.nativeEvent.layout.width))}>
            {wide ? <>

                <View testID="project-task-catalog" style={[{ minWidth: 0, minHeight: 0 }, centerOpen ? { width: catalogWidth, flexBasis: catalogWidth, flexGrow: 0, flexShrink: 0 } : { flex: 1 }, maximized && { display: 'none' }]}>{catalog}</View>
                {centerOpen && !maximized && <ProjectCatalogResizeHandle width={catalogWidth} rowWidth={rowWidth} rightWidth={rightWidth ?? 0} onResize={resizeCatalog} />}
                {centerOpen && <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
                    {fileOpen && showChat && !maximized && <View style={{ height: 44, flexShrink: 0, paddingBottom: 6 }}><PanelTabs activeTab={compactTab === 'file' ? 'file' : 'chat'} onTabChange={setCompactTab} testIDPrefix="project-center" tabs={[{ key: 'chat', label: t('projectGoals.discussion'), icon: 'chatbubble-outline' }, { key: 'file', label: t('projectGoals.files'), icon: 'document-outline' }]} /></View>}
                    <View style={styles.workspaceRow}>
                        {!maximized && showChat && chat}
                        {fileOpen && <View style={{ flex: 1, minWidth: 0, minHeight: 0, ...(showChat && !maximized && compactTab !== 'file' ? { display: 'none' as const } : {}) }}><FileWorkspace framed readingSurface="inherited" sessionId={conversationId ?? ''} fileTreeExpanded={tab === 'files'} onToggleFileTree={() => changeTab(tab === 'files' ? 'details' : 'files')} /></View>}
                    </View>
                </View>}
                {details}
            </> : compactTab === 'details' ? details : compactTab === 'chat' ? chat : compactTab === 'file' ? <FileWorkspace framed readingSurface="inherited" sessionId={conversationId ?? ''} /> : catalog}
        </View>
    </View>;
}

function Deliverable({ artifact, task, machineId, featurePath, refresh, openFile, offline = false, readable = true }: { offline?: boolean; readable?: boolean; artifact: GoalArtifact; task: GoalTask; machineId: string; featurePath: string; refresh: () => Promise<void>; openFile: (path: string) => Promise<void> }) {
    const workspace = useFileWorkspace()!;
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [openedLink, setOpenedLink] = React.useState<string | null>(null);
    const { theme } = useUnistyles();
    const document = artifact.path ? workspace.snapshot.documents[artifact.path] : undefined;
    const supportedDocument = Platform.OS === 'web' || !document?.media || document.media.mime.startsWith('image/');
    const hasReadVersion = artifact.path ? supportedDocument && !!document?.hash && document?.fileRevision === artifact.revision && document?.phase === 'ready' && document.draft === document.content : !!artifact.url && openedLink === artifact.revision;
    const accepted = artifact.available && artifact.approval?.status === 'accepted';
    const approve = async () => {
        if (!readable || offline || !artifact.available || !canConfirmProjectDeliverable() || !hasReadVersion || !artifact.revision || busy) return;
        if (!await Modal.confirm(t('projectGoals.approveTitle'), t(artifact.path ? 'projectGoals.approveMessage' : 'projectGoals.approveLinkMessage'))) return;
        setBusy(true); setError(null);
        try { await projectGoalRequest(machineId, 'goalTaskApprove', { featurePath, taskId: task.id, artifactId: artifact.id, expectedRevision: artifact.revision, expectedHash: document?.hash }); await refresh(); }
        catch (error) { setError(error instanceof Error ? error.message : String(error)); }
        finally { setBusy(false); }
    };
    return <View style={styles.deliverable}>
        <Button variant="row" label={artifact.name} disabled={!artifact.available} onPress={() => { if (artifact.path) void openFile(artifact.path); else if (artifact.url) void openExternalUrl(artifact.url).then(() => setOpenedLink(artifact.revision ?? null)).catch(error => setError(String(error))); }} testID={`project-deliverable-${artifact.id}`}><Ionicons name={artifact.path ? 'document-outline' : 'open-outline'} size={16} color={theme.colors.textLink} /><View style={styles.cardBody}><Text style={styles.body}>{artifact.name}</Text>{artifact.description && <Text style={styles.meta}>{artifact.description}</Text>}</View></Button>
        <Text style={accepted ? styles.acceptedText : styles.pendingText}>{t(!artifact.available ? 'projectGoals.deliverableUnavailable' : accepted ? 'projectGoals.accepted' : artifact.approval?.status === 'changed' ? 'projectGoals.changed' : 'projectGoals.notReviewed')}</Text>
        {artifact.available && canConfirmProjectDeliverable() && !accepted && <Button label={t(artifact.path ? 'projectGoals.approve' : 'projectGoals.approveLink')} disabled={!readable || offline || !hasReadVersion || busy} onPress={() => { void approve(); }} testID={`project-deliverable-approve-${artifact.id}`}><Text style={styles.link}>{t(artifact.path ? 'projectGoals.approve' : 'projectGoals.approveLink')}</Text></Button>}
        {artifact.available && canConfirmProjectDeliverable() && !accepted && !hasReadVersion && <Text style={styles.meta}>{t(artifact.path ? 'projectGoals.readFileFirst' : 'projectGoals.openLinkFirst')}</Text>}
        {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    </View>;
}
function Empty({ text }: { text: string }) { return <View style={styles.empty}><Text style={styles.meta}>{text}</Text></View>; }

const styles = StyleSheet.create(theme => ({
    mobileHeader: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider },
    mobileTitle: { fontSize: 16, lineHeight: 23, color: theme.colors.text, ...Typography.default('semiBold') },
    mobileSheetBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: theme.colors.modal.backdrop },
    mobileSheet: { maxHeight: '80%', padding: 16, borderTopLeftRadius: 18, borderTopRightRadius: 18, backgroundColor: theme.colors.surface },
    mobileCatalog: { paddingHorizontal: 16, paddingTop: 16, gap: 18 },
    mobileTaskCard: { width: '100%', minHeight: 0 },
    mobileCardActions: { alignItems: 'flex-end', paddingHorizontal: 12, paddingBottom: 10 },
    mobileTaskArea: { flex: 1, minHeight: 0 }, mobileView: { flex: 1, minHeight: 0 }, hidden: { display: 'none' },
    page: { flex: 1, minWidth: 0, minHeight: 0, backgroundColor: 'transparent' },
    header: { minHeight: 58, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider },
    canvasHeader: { minHeight: 48, paddingVertical: 4, flexWrap: 'nowrap' },
    canvasBreadcrumb: { flex: 1 },
    canvasProjectTitle: { maxWidth: 320, flexShrink: 1, fontSize: 14, color: theme.colors.text, ...Typography.default('semiBold') },
    line: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
    machineBackdrop: { position: 'absolute', inset: 0, zIndex: 20 },
    machineMenu: { position: 'absolute', top: 56, right: 16, width: 310, maxHeight: 320, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface, zIndex: 21 },
    catalog: { flex: 1, minWidth: 0 }, catalogContent: { paddingHorizontal: 22, paddingTop: 28, paddingBottom: 36, gap: 24 },
    catalogHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 },
    heading: { fontSize: 28, lineHeight: 38, color: theme.colors.text, ...Typography.default('semiBold') },
    search: { minWidth: 180, maxWidth: 320, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface, color: theme.colors.text, fontSize: 13 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 14 },
    loadingCard: { borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface, gap: 18 },
    skeletonLine: { height: 10, borderRadius: 5, backgroundColor: theme.colors.surfaceSelected },
    taskBoard: { gap: 20 }, taskFilters: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
    taskCatalogContent: { paddingHorizontal: 22, paddingTop: 18, paddingBottom: 26, gap: 24 }, noFilteredTasks: { paddingVertical: 28 },
    taskCard: { width: 248, maxWidth: '100%', flexGrow: 0, flexShrink: 0, minHeight: 230 },
    taskCardContent: { paddingHorizontal: 16, paddingTop: 15, paddingBottom: 12, gap: 10, width: '100%' },
    taskNumber: { fontSize: 9, letterSpacing: 0.8, color: theme.colors.textSecondary, ...Typography.default() },
    taskGoal: { fontSize: 12, lineHeight: 21, minHeight: 42, color: theme.colors.textSecondary, ...Typography.default() },
    taskDelivery: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider, paddingTop: 10, minHeight: 42 },
    runningCard: { borderColor: theme.colors.status.connecting },
    cardBody: { flex: 1, minWidth: 0, gap: 10 }, cardTitle: { fontSize: 14, lineHeight: 20, color: theme.colors.text, ...Typography.default('semiBold') },
    body: { fontSize: 13, lineHeight: 21, color: theme.colors.text, ...Typography.default() }, meta: { fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary, ...Typography.default() },
    link: { color: theme.colors.textLink, fontSize: 12, lineHeight: 18, ...Typography.default('semiBold') },
    cardActions: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 7, paddingBottom: 4 },
    tag: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, alignSelf: 'flex-start' },
    tagText: { fontSize: 11, lineHeight: 16, ...Typography.default('semiBold') },
    pendingTag: { backgroundColor: theme.colors.box.warning.background }, pendingText: { color: theme.colors.box.warning.text, fontSize: 11 },
    acceptedTag: { backgroundColor: theme.colors.surfaceSelected }, acceptedText: { color: theme.colors.success, fontSize: 11 },
    taskArea: { flex: 1, minHeight: 0, minWidth: 0, padding: 10 }, workspaceRow: { flex: 1, minHeight: 0, flexDirection: 'row' },
    taskPanel: { minHeight: 0, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider, overflow: 'hidden' }, panelHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, padding: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider },
    tabs: { flexDirection: 'row', minHeight: 48, paddingHorizontal: 12, paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider },
    detailScroll: { flex: 1, minHeight: 0 },
    deliverable: { gap: 9, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider, padding: 10 },
    footer: { padding: 12, gap: 8, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider },
    chat: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, minHeight: 0, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider, overflow: 'hidden' }, historyHeader: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.divider },
    historyBackdrop: { position: 'absolute', inset: 0 },
    historyPopover: { position: 'absolute', borderRadius: 12, borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface, overflow: 'hidden', shadowColor: theme.colors.shadow.color, shadowOpacity: theme.colors.shadow.opacity, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } },
    historyList: { flexGrow: 0, padding: 8 },
    compactTabs: { flexDirection: 'row', padding: 8, minHeight: 48 }, empty: { flex: 1, padding: 28, justifyContent: 'center', alignItems: 'center', gap: 14 },
    errorBar: { paddingHorizontal: 16, paddingVertical: 8, backgroundColor: theme.colors.box.error.background }, error: { fontSize: 12, lineHeight: 19, color: theme.colors.textDestructive },
    author: { flex: 1, minHeight: 0, borderRadius: 16, overflow: 'hidden' },
}));
