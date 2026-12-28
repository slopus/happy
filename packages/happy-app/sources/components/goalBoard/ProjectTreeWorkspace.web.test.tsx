import * as React from 'react';
import { act } from 'react';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoalProject, GoalTask, GoalTaskSession } from '@slopus/happy-wire';
import type { ProjectBoardData } from '@/sync/projectGoals';
import type { ProjectLibraryEntry } from '@/sync/projectLibrary';

const mock = vi.hoisted(() => ({
    width: 1440,
    fileOpen: false,
    maximized: false,
    activeFile: null as string | null,
    documents: {} as Record<string, any>,
    sessions: {} as Record<string, any>,
    machines: {} as Record<string, any>,
    deletedSessionIds: new Set<string>(),
    modalConfirm: vi.fn().mockResolvedValue(true),
    unread: new Set<string>(),
    libraryItems: [] as ProjectLibraryEntry[],
    libraryRevision: 1,
    libraryListeners: new Set<() => void>(),
    boardsByFeature: {} as Record<string, ProjectBoardData>,
    taskHistoryByKey: {} as Record<string, GoalTaskSession[]>,
    loadGoalAssociationCatalog: vi.fn().mockResolvedValue({ success: true, items: [], revision: 'cat-1', complete: true, warnings: [] }),
    openReference: vi.fn(),
    updateLibraryItem: vi.fn(),
    setMaximized: vi.fn(),
    readProjectCache: vi.fn((..._args: any[]) => null),
    loadProjectGoalBoard: vi.fn(),
    loadProjectScopeHistory: vi.fn(),
    loadProjectTaskHistory: vi.fn(),
    loadGoalArchiveState: vi.fn(),
    createGoalItem: vi.fn(),
    renameGoalItem: vi.fn(),
    moveGoalItem: vi.fn(),
    archiveGoalItem: vi.fn(),
    trashGoalItem: vi.fn(),
    restoreGoalItem: vi.fn(),
    purgeGoalItem: vi.fn(),
    emptyGoalTrash: vi.fn(),
    bulkArchiveSessions: vi.fn(),
    bulkDeleteSessions: vi.fn(),
    sessionUpdateMetadata: vi.fn(),
    removeProjectSessionFromCache: vi.fn(),
    projectSessionMatchesTask: vi.fn((..._args: any[]) => true),
    stewardPanelMounts: 0,
    stewardPanelUnmounts: 0,
}));

vi.mock('react-dom', () => ({
    createPortal: (node: any) => node,
}));
vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (map: Record<string, any>) => map.web ?? map.default },
    Modal: ({ visible, children }: any) => (visible ? children : null),
    Pressable: 'Pressable',
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    ScrollView: 'ScrollView',
    ActivityIndicator: 'Spinner',
    useWindowDimensions: () => ({ width: mock.width, height: 900 }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
vi.mock('react-native-unistyles', () => {
    // Non-default dark theme semantic token set (ginghamDark style)
    const theme = {
        dark: true,
        colors: {
            surface: 'token-surface',
            surfaceHigh: 'token-surfaceHigh',
            surfaceSelected: 'token-surfaceSelected',
            surfacePressed: 'token-surfacePressed',
            text: 'token-text',
            textSecondary: 'token-textSecondary',
            textLink: 'token-textLink',
            textDestructive: 'token-textDestructive',
            success: 'token-success',
            divider: 'token-divider',
            shadow: { color: 'token-shadow', opacity: 0.3 },
            modal: { backdrop: 'token-modal-backdrop' },
            input: { background: 'token-input-bg', text: 'token-input-text', placeholder: 'token-placeholder' },
            box: {
                warning: { background: 'token-warn-bg', text: 'token-warn-text' },
                error: { background: 'token-err-bg', text: 'token-err-text' },
            },
            permission: {
                fullAccess: 'token-perm-full',
            },
            markdown: {
                alerts: {
                    warning: { border: 'token-warn-border', title: 'token-warn-title' },
                },
            },
            activityBadge: {
                runningBackground: 'token-run-bg',
                runningText: 'token-run-text',
                notificationBackground: 'token-notif-bg',
                notificationText: 'token-notif-text',
            },
            button: {
                primary: { background: 'token-btn-primary-bg', tint: 'token-btn-primary-tint' },
                secondary: { tint: 'token-btn-tint' },
                destructive: { background: 'token-btn-danger-bg', tint: 'token-btn-danger-tint' },
            },
        },
    };
    return {
        useUnistyles: () => ({ theme }),
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: any) => (typeof factory === 'function' ? factory(theme) : factory),
        },
    };
});
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}), mono: () => ({}) } }));
vi.mock('@/text', () => ({
    t: (key: string) => key,
    getCurrentLanguage: () => 'zh-Hans',
}));
vi.mock('@/modal', () => ({ Modal: { confirm: (...args: any[]) => mock.modalConfirm(...args) } }));
vi.mock('@/auth/accountRuntime', () => ({
    accountRuntimeCurrent: () => true,
    getRuntimeAccountSelection: () => ({ key: 'acc-1', generation: 1, serverUrl: 'https://test' }),
}));
vi.mock('@/sync/storage', () => ({
    storage: Object.assign(
        (selector: any) => selector({ sessions: mock.sessions, unreadSessionIds: mock.unread, machines: mock.machines }),
        { getState: () => ({ sessions: mock.sessions, unreadSessionIds: mock.unread, machines: mock.machines }) },
    ),
    useSocketStatus: () => ({ status: 'connected' }),
}));
vi.mock('@/sync/sessionAssociations.web', () => ({
    loadGoalAssociationCatalog: (...args: any[]) => mock.loadGoalAssociationCatalog(...args),
}));
vi.mock('@/sync/projectGoals', () => ({
    canConfirmProjectDeliverable: () => true,
    canCreateProjectConversation: () => true,
    findProjectTask: (tasks: GoalTask[], id?: string) => tasks.find(item => item.id === id),
    isReadOnlyProjectPreview: () => false,
    launchProjectGoalTask: vi.fn().mockResolvedValue('sess-exec'),
    loadProjectGoalBoard: (...args: any[]) => mock.loadProjectGoalBoard(...args),
    loadProjectScope: vi.fn().mockResolvedValue({ title: 'Scope', goal: 'Project Goal', scopePath: '/p1', indexPath: '/p1/index.md', fileCount: 3, countComplete: true }),
    loadProjectScopeHistory: (...args: any[]) => mock.loadProjectScopeHistory(...args),
    loadProjectTaskHistory: (...args: any[]) => mock.loadProjectTaskHistory(...args),
    openProjectGoalConversation: vi.fn().mockResolvedValue({ session: { sessionId: 'sess-new', title: 'New', directory: '/p1/tasks/01', updatedAt: 100, executed: false } }),
    projectFeatureFiles: (_m: string, fp: string) => ({ root: fp, scope: fp, machineId: 'm1', readOnly: true }),
    projectGoalRequest: vi.fn().mockResolvedValue({ success: true, entries: [] }),
    projectScopeFiles: (_m: string, fp: string) => ({ root: fp, scope: fp, machineId: 'm1' }),
    projectSessionMatchesTask: (...args: any[]) => mock.projectSessionMatchesTask(...args),
    projectTaskExecutionAttempted: () => false,
    markProjectTaskExecutionAttempt: vi.fn(),
    clearUndispatchedProjectTaskAttempt: vi.fn(),
    ProjectGoalLaunchError: class extends Error { notDispatched = false; },
    taskApproval: () => 'unreviewed',
    taskCanExecute: (task: GoalTask) => task.status === 'pending' && task.execution?.state === 'never',
    loadGoalArchiveState: (...args: any[]) => mock.loadGoalArchiveState(...args),
    createGoalItem: (...args: any[]) => mock.createGoalItem(...args),
    renameGoalItem: (...args: any[]) => mock.renameGoalItem(...args),
    moveGoalItem: (...args: any[]) => mock.moveGoalItem(...args),
    archiveGoalItem: (...args: any[]) => mock.archiveGoalItem(...args),
    trashGoalItem: (...args: any[]) => mock.trashGoalItem(...args),
    restoreGoalItem: (...args: any[]) => mock.restoreGoalItem(...args),
    purgeGoalItem: (...args: any[]) => mock.purgeGoalItem(...args),
    emptyGoalTrash: (...args: any[]) => mock.emptyGoalTrash(...args),
}));
vi.mock('@/hooks/useWebPopoverDismiss', () => ({ useWebPopoverDismiss: () => {} }));
vi.mock('@/hooks/bulkSessionActions', () => ({
    bulkArchiveSessions: (...args: any[]) => mock.bulkArchiveSessions(...args),
    bulkDeleteSessions: (...args: any[]) => mock.bulkDeleteSessions(...args),
}));
vi.mock('@/sync/ensureSessionHydratedWithRetry', () => ({
    ensureSessionHydratedWithRetry: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/sync/conversationSession', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/sync/conversationSession')>();
    return {
        ...actual,
        resolveConversationRootSessionId: (_sessions: any, id: string) => id,
    };
});
vi.mock('@/sync/projectLibrary', () => ({
    getProjectLibraryRevision: () => mock.libraryRevision,
    projectLibraryOwner: () => 'owner-1',
    readLibraryItems: () => mock.libraryItems,
    subscribeProjectLibrary: (listener: () => void) => {
        mock.libraryListeners.add(listener);
        return () => { mock.libraryListeners.delete(listener); };
    },
    updateLibraryItem: (...args: any[]) => mock.updateLibraryItem(...args),
    libraryItemAvailable: () => true,
}));
vi.mock('@/sync/projectWorkspaceCache', () => ({
    getProjectSessionDeletionRevision: () => 0,
    isProjectSessionDeleted: (id: string) => mock.deletedSessionIds.has(id),
    projectBoardSchema: {},
    projectCacheKey: (...parts: string[]) => parts.join(':'),
    projectHistorySchema: {},
    readProjectCache: (...args: any[]) => mock.readProjectCache(...args),
    removeProjectSessionFromCache: (...args: any[]) => mock.removeProjectSessionFromCache(...args),
    subscribeProjectSessionDeletions: () => () => {},
    writeProjectCache: vi.fn(),
}));
vi.mock('@/sync/ops', () => ({
    machineReadGoalStewardConfig: vi.fn().mockResolvedValue({ success: true, initialized: false }),
    machineStartGoalAuthor: vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-global-new' }),
    sessionUpdateMetadata: (...args: any[]) => mock.sessionUpdateMetadata(...args),
}));
vi.mock('@/components/fileWorkspace/directoryCache', () => ({
    getDirectoryCache: () => ({ load: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock('./GoalDraftComposer', () => ({
    GoalDraftComposer: (props: any) => React.createElement('GoalDraftComposerMock', props),
}));
vi.mock('@/components/fileWorkspace/SessionFileWorkspaceProvider', () => ({
    SessionFileWorkspaceProvider: ({ children }: any) => children,
}));
vi.mock('@/components/fileWorkspace/context', () => ({
    useFileWorkspace: () => ({
        enabled: true,
        maximized: mock.maximized,
        setMaximized: mock.setMaximized,
        snapshot: { open: mock.fileOpen, active: mock.activeFile, documents: mock.documents },
        openReference: (...args: any[]) => mock.openReference(...args),
        controller: {
            getSnapshot: () => ({ open: mock.fileOpen, active: mock.activeFile, documents: mock.documents }),
            refresh: vi.fn().mockResolvedValue(undefined),
        },
    }),
}));
vi.mock('@/components/fileWorkspace/FileWorkspace', () => ({
    FileWorkspace: 'FileWorkspaceMock',
    FileWorkspaceResizeHandle: 'ResizeHandleMock',
}));
vi.mock('@/components/fileWorkspace/documentPresentation', () => ({
    workspaceChatMinWidth: 310,
    workspaceResizeWidth: 10,
}));
vi.mock('@/components/PanelTabs', () => ({
    PanelTabs: ({ tabs, activeTab, onTabChange, testIDPrefix }: any) => (
        <React.Fragment>
            {tabs.map((tab: any) => (
                <button
                    key={tab.key}
                    data-testid={`${testIDPrefix}-tab-${tab.key}`}
                    data-active={activeTab === tab.key}
                    onClick={() => onTabChange(tab.key)}
                >
                    {tab.label}
                </button>
            ))}
        </React.Fragment>
    ),
}));
vi.mock('@/components/DesktopDialogFrame', () => ({
    DesktopDialogFrame: ({ visible, children, overlay, testID }: any) => (
        visible ? <div data-testid={testID}>{children}{overlay}</div> : null
    ),
}));
vi.mock('@/-session/SessionView', () => ({ SessionView: 'SessionViewMock' }));
vi.mock('@/hooks/useDesktopWorkspaceLayout', () => ({
    useDesktopWorkspaceLayout: () => ({ rightExpandedWidth: 340 }),
}));
vi.mock('@/utils/openExternalUrl', () => ({ openExternalUrl: vi.fn() }));
vi.mock('@/utils/sessionUtils', () => ({
    formatLastSeen: () => '2m',
    getSessionName: (s: any) => s?.metadata?.summary?.text || s?.id || 'Session',
    resolveSessionState: (s: any) => ({ state: s?.thinking ? 'running' : 'completed' }),
}));
vi.mock('./GoalBoardButton', () => ({ GoalBoardButton: 'GoalBoardButton' }));
vi.mock('./ProjectArchiveTree', () => ({ ProjectArchiveTree: 'ProjectArchiveTreeMock' }));
vi.mock('./ProjectConversationActions', () => ({ ProjectConversationActions: 'ConversationActionsMock' }));
vi.mock('./ProjectConversationEmptyState', () => ({ ProjectConversationEmptyState: 'ConversationEmptyMock' }));
vi.mock('./ProjectStewardBotPanel', () => ({
    ProjectStewardBotPanel: (props: any) => {
        React.useEffect(() => {
            mock.stewardPanelMounts += 1;
            return () => { mock.stewardPanelUnmounts += 1; };
        }, []);
        return React.createElement('ProjectStewardBotPanelMock', props);
    },
}));
vi.mock('./ProjectTaskDetails', () => ({ ProjectTaskDetails: ({ children }: any) => <div data-testid="task-details">{children}</div> }));
vi.mock('./ProjectTaskProgress', () => ({ ProjectTaskProgress: 'TaskProgressMock' }));
vi.mock('./useProjectData', () => ({
    useCachedProjectResource: () => ({
        value: { title: 'P1', goal: 'P1 Goal', scopePath: '/p1', indexPath: '/p1/index.md', fileCount: 3, countComplete: true },
        loading: false,
    }),
}));
vi.mock('@/sync/sync', () => ({
    sync: {
        ensureSessionHydrated: vi.fn().mockResolvedValue(false),
        refreshSessions: vi.fn().mockResolvedValue(undefined),
    },
}));
vi.mock('@/sync/projectSessionLinks', () => ({ isProjectSessionDeleted: (id: string) => mock.deletedSessionIds.has(id) }));

import { ProjectTreeWorkspace } from './ProjectTreeWorkspace.web';
import { resetSharedStewardAttemptsForTest } from './stewardAttemptState';

const task1: GoalTask = {
    id: 't1',
    code: 'TASK 01',
    title: 'Implement tree layout',
    goal: 'Build 3-level tree workspace',
    status: 'running',
    indexPath: '/p1/tasks/01-tree/index.md',
    promptPath: '/p1/tasks/01-tree/prompt.md',
    progress: 'In progress',
    nextStep: 'Wire tests',
    dependencies: [],
    expectedDeliverables: ['Tree sidebar'],
    acceptanceCriteria: ['Works on 1440px'],
    artifacts: [
        {
            id: 'art-1',
            kind: 'text',
            name: 'design.md',
            relation: 'output',
            path: '/p1/tasks/01-tree/design.md',
            available: true,
            revision: 'rev-1',
        },
    ],
    execution: { state: 'submitted' },
};

// Daemon-accurate: goalProjectRead always returns sessions: {}; historical sessions arrive via loadProjectTaskHistory.
const board1: ProjectBoardData = {
    snapshot: {
        featurePath: '/p1',
        title: 'Project One',
        revision: 'r1',
        updatedAt: 1000,
        warnings: [],
        tasks: [task1],
    },
    sessions: {},
};

const board2: ProjectBoardData = {
    snapshot: {
        featurePath: '/p2',
        title: 'Project Two',
        revision: 'r2',
        updatedAt: 1000,
        warnings: [],
        tasks: [{ ...task1, id: 't2', code: 'TASK 02', title: 'Second project task', indexPath: '/p2/tasks/02/index.md' }],
    },
    sessions: {},
};

const board3: ProjectBoardData = {
    snapshot: {
        featurePath: '/p3',
        title: 'Project Three',
        revision: 'r3',
        updatedAt: 1000,
        warnings: [],
        tasks: [{ ...task1, id: 't3', code: 'TASK 03', title: 'Hidden collapsed task', indexPath: '/p3/tasks/03/index.md' }],
    },
    sessions: {},
};

const projects: GoalProject[] = [
    { projectPath: '/p1', title: 'Project One', summary: 'P1', direct: { featurePath: '/p1', title: 'Project One' }, features: [] },
    { projectPath: '/p2', title: 'Project Two', summary: 'P2', direct: { featurePath: '/p2', title: 'Project Two' }, features: [] },
    { projectPath: '/p3', title: 'Project Three', summary: 'P3', direct: { featurePath: '/p3', title: 'Project Three' }, features: [] },
];

let renderer: any;

function renderWorkspace(overrides: Partial<React.ComponentProps<typeof ProjectTreeWorkspace>> = {}) {
    const props: React.ComponentProps<typeof ProjectTreeWorkspace> = {
        machineId: 'm1',
        projects,
        selectedProjectPath: '/p1',
        selectedFeaturePath: '/p1',
        selectedTaskId: 't1',
        selectedConversationId: 'sess-1',
        selectedBoard: board1,
        agent: 'codex',
        offline: false,
        loading: false,
        readOnly: false,
        surface: 'transparent',
        revision: 'rev-1',
        libraryOpen: false,
        onLibraryOpenChange: vi.fn(),
        onNavigate: vi.fn(),
        onRefresh: vi.fn().mockResolvedValue(undefined),
        onEditDelivery: vi.fn(),
        onCreateNewProject: vi.fn(),
        ...overrides,
    };
    act(() => {
        if (!renderer) renderer = TestRenderer.create(<ProjectTreeWorkspace {...props} />);
        else renderer.update(<ProjectTreeWorkspace {...props} />);
    });
    return props;
}

describe('ProjectTreeWorkspace (PC Web V2.1)', () => {
    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        mock.width = 1440;
        mock.fileOpen = false;
        mock.maximized = false;
        mock.activeFile = null;
        mock.documents = {};
        mock.sessions = {
            'sess-1': {
                id: 'sess-1',
                active: true,
                thinking: true,
                thinkingAt: Date.now(),
                updatedAt: Date.now(),
                seq: 2,
                metadata: { machineId: 'm1', path: '/p1/tasks/01-tree', summary: { text: 'Fix tree' }, goalBoard: { featurePath: '/p1', taskId: 't1' } },
                agentState: {},
            },
        };
        mock.unread = new Set();
        mock.machines = {};
        mock.deletedSessionIds = new Set();
        mock.modalConfirm = vi.fn().mockResolvedValue(true);
        mock.libraryItems = [];
        mock.loadGoalAssociationCatalog = vi.fn().mockResolvedValue({ success: true, items: [], revision: 'cat-1', complete: true, warnings: [] });
        mock.libraryRevision = 1;
        mock.updateLibraryItem.mockImplementation((machineId: string, kind: 'project' | 'feature' | 'file', projectPath: string, patch: Record<string, any>) => {
            const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
            const idx = mock.libraryItems.findIndex(
                item => item.machineId === machineId && item.kind === kind && norm(item.projectPath) === norm(projectPath),
            );
            const prev = idx >= 0 ? mock.libraryItems[idx] : { machineId, kind, projectPath, favorite: false, state: 'active' as const };
            const next = { ...prev, ...patch, machineId, kind, projectPath } as ProjectLibraryEntry;
            const remaining = idx >= 0 ? mock.libraryItems.filter((_, i) => i !== idx) : [...mock.libraryItems];
            if (next.favorite || next.state !== 'active' || next.hiddenFromWorkspace || next.showGoalTree) {
                remaining.push(next);
            }
            mock.libraryItems = remaining;
            mock.libraryRevision++;
            mock.libraryListeners.forEach(listener => listener());
        });
        mock.boardsByFeature = { '/p1': board1, '/p2': board2, '/p3': board3 };
        mock.taskHistoryByKey = {
            '/p1::t1': [{ sessionId: 'sess-hist-1', title: 'Archived task run', directory: '/p1/tasks/01-tree', updatedAt: 500, executed: true }],
        };
        mock.loadProjectScopeHistory = vi.fn().mockResolvedValue([]);
        mock.loadProjectGoalBoard = vi.fn(async (_m: string, fp: string) => mock.boardsByFeature[fp]);
        mock.loadProjectTaskHistory = vi.fn(async (_m: string, fp: string, taskId: string) => ({
            sessions: mock.taskHistoryByKey[`${fp}::${taskId}`] ?? [],
            nextCursor: undefined,
        }));
        mock.loadGoalArchiveState = vi.fn().mockResolvedValue({ archived: [], trashed: [] });
        mock.createGoalItem = vi.fn().mockResolvedValue({ success: true, projectPath: '/new-proj', featurePath: '/new-proj' });
        mock.renameGoalItem = vi.fn().mockResolvedValue({ success: true, projectPath: '/p1', featurePath: '/p1' });
        mock.moveGoalItem = vi.fn().mockResolvedValue({ success: true, projectPath: '/p2', featurePath: '/p2/features/moved' });
        mock.archiveGoalItem = vi.fn().mockResolvedValue({ success: true });
        mock.trashGoalItem = vi.fn().mockResolvedValue({ success: true });
        mock.restoreGoalItem = vi.fn().mockResolvedValue({ success: true, projectPath: '/p1', featurePath: '/p1' });
        mock.purgeGoalItem = vi.fn().mockResolvedValue({ success: true });
        mock.emptyGoalTrash = vi.fn().mockResolvedValue({ success: true, purgedCount: 1 });
        mock.bulkArchiveSessions = vi.fn().mockResolvedValue(undefined);
        mock.bulkDeleteSessions = vi.fn().mockResolvedValue(undefined);
        mock.sessionUpdateMetadata = vi.fn().mockResolvedValue({ version: 2, metadata: {} });
        mock.readProjectCache = vi.fn((..._args: any[]) => null);
        mock.openReference = vi.fn().mockResolvedValue(undefined);
        mock.projectSessionMatchesTask = vi.fn((metadata: any, machineId: string, featurePath: string, taskId: string, directory: string) => {
            if (!metadata || metadata.machineId !== machineId) return false;
            const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
            if (metadata.goalBoard) {
                return metadata.goalBoard.taskId === taskId && norm(metadata.goalBoard.featurePath) === norm(featurePath);
            }
            return typeof metadata.path === 'string' && norm(metadata.path) === norm(directory);
        });
        renderer = null;
    });

    afterEach(() => {
        if (renderer) {
            act(() => renderer.unmount());
            renderer = null;
        }
    });

    it('defaults to flat list sessions with quick-create, loads historical task sessions, and reveals goal tasks only when configured per project', async () => {
        renderWorkspace();
        await act(async () => {});

        expect(mock.loadProjectTaskHistory).toHaveBeenCalledWith('m1', '/p1', 't1', undefined, undefined, 'rev-1');
        expect(renderer.root.findAllByProps({ testID: 'project-active-tree-sidebar' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-feature-/p1' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-feature-/p2' })).toHaveLength(1);
        // Flat list default: quick-create row & flattened sessions show immediately; goal-first-ops task block stays hidden until enabled.
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-new-session-/p1')).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'tree-project-goal-badge-/p1' })).toHaveLength(0);
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-1')).toHaveLength(1);
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-hist-1')).toHaveLength(1);

        // Enabling goal-first-ops display via project menu reveals Goal badge and task block for /p1 only (sibling /p2 stays flat).
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-menu-/p1').props.onPress({});
        });
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'menu-action-toggle-goal-tree').props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'tree-project-goal-badge-/p1' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-project-goal-badge-/p2' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t2' })).toHaveLength(0);

        // 3 right inspector panel tabs: Task/Overview, Steward Bot, Files (no redundant Sessions tab)
        const rightTabButtons = renderer.root.findAll(
            (n: any) => typeof n.props['data-testid'] === 'string' && n.props['data-testid'].startsWith('project-tree-right-tab-'),
        );
        expect(rightTabButtons.map((b: any) => b.props['data-testid'])).toEqual([
            'project-tree-right-tab-task',
            'project-tree-right-tab-steward',
            'project-tree-right-tab-files',
        ]);
        const stewardTabButton = rightTabButtons.find((b: any) => b.props['data-testid'] === 'project-tree-right-tab-steward');
        act(() => {
            stewardTabButton.props.onClick();
        });
        expect(renderer.root.findAllByType('ProjectStewardBotPanelMock' as any)).toHaveLength(1);
    });

    it('defaults to MD-centered Split View, auto-folds/restores left tree at 1440px, and keeps SessionView mounted when maximizing', async () => {
        renderWorkspace();
        await act(async () => {});

        expect(renderer.root.findAllByProps({ testID: 'project-active-tree-sidebar' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'project-tree-chat-pane' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'project-tree-doc-pane' })).toHaveLength(0);

        // Open a file -> Split View activates with [Chat (left) | ResizeHandle | Doc (middle)] and left tree auto-folds
        mock.fileOpen = true;
        mock.activeFile = '/p1/tasks/01-tree/design.md';
        renderWorkspace();
        await act(async () => {});

        expect(renderer.root.findAllByProps({ testID: 'project-active-tree-sidebar' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'tree-expand-sidebar' })).toHaveLength(1);

        const chatPane = renderer.root.findByProps({ testID: 'project-tree-chat-pane' });
        const docPane = renderer.root.findByProps({ testID: 'project-tree-doc-pane' });
        const bodyChildren = chatPane.parent.children;
        expect(bodyChildren.indexOf(chatPane)).toBeLessThan(bodyChildren.indexOf(docPane));
        expect(renderer.root.findAllByType('ResizeHandleMock')).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'project-tree-right-panel' })).toHaveLength(1);

        // Maximize document -> SessionView stays mounted (hidden via display: 'none') to preserve scroll/drafts
        const sessionBeforeMax = renderer.root.findByType('SessionViewMock');
        mock.maximized = true;
        renderWorkspace();
        await act(async () => {});
        expect(renderer.root.findByType('SessionViewMock')).toBe(sessionBeforeMax);
        const flatChatStyle = Array.isArray(renderer.root.findByProps({ testID: 'project-tree-chat-pane' }).props.style)
            ? Object.assign({}, ...renderer.root.findByProps({ testID: 'project-tree-chat-pane' }).props.style.filter(Boolean))
            : renderer.root.findByProps({ testID: 'project-tree-chat-pane' }).props.style;
        expect(flatChatStyle.display).toBe('none');

        // Close file -> Split View exits and left tree automatically restores
        mock.maximized = false;
        mock.fileOpen = false;
        mock.activeFile = null;
        renderWorkspace();
        await act(async () => {});

        expect(renderer.root.findAllByProps({ testID: 'project-active-tree-sidebar' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'project-tree-doc-pane' })).toHaveLength(0);
    });

    it('keeps left tree expanded during Split View on ultra-wide screens (>= 1840px)', async () => {
        mock.width = 1920;
        renderWorkspace();
        await act(async () => {});

        mock.fileOpen = true;
        mock.activeFile = '/p1/tasks/01-tree/prompt.md';
        renderWorkspace();
        await act(async () => {});

        expect(renderer.root.findAllByProps({ testID: 'project-active-tree-sidebar' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'project-tree-chat-pane' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'project-tree-doc-pane' })).toHaveLength(1);
    });

    it('collapses the optional goal-tasks block independently while keeping flat sessions visible, and supports toggling from Manage modal', async () => {
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/p1', favorite: true, state: 'active', showGoalTree: true },
            { machineId: 'm1', kind: 'project', projectPath: '/p2', favorite: true, state: 'active', showGoalTree: false },
        ];
        renderWorkspace({ libraryOpen: true });
        await act(async () => {});

        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(1);
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-1')).toHaveLength(1);

        // Collapsing the goal-tasks block hides tasks while keeping flat sessions immediately clickable.
        const goalsToggle = renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-goals-toggle-/p1');
        act(() => goalsToggle.props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(0);
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-1')).toHaveLength(1);

        // Manage Workspace modal toggles goal-first-ops display for /p2 on and /p1 off.
        const p2GoalBtn = renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'library-modal-goal-tree-/p2');
        act(() => p2GoalBtn.props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'tree-project-goal-badge-/p2' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t2' })).toHaveLength(1);

        const p1GoalBtn = renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'library-modal-goal-tree-/p1');
        act(() => p1GoalBtn.props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'tree-project-goal-badge-/p1' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'tree-project-goals-/p1' })).toHaveLength(0);
    });

    it('loads collapsed 3rd active feature when searching and avoids render-time cache thrashing', async () => {
        renderWorkspace();
        await act(async () => {});

        // Initially only top 2 active features are auto-expanded and fetched
        expect(mock.loadProjectGoalBoard).not.toHaveBeenCalledWith('m1', '/p3', expect.anything());
        const cacheCallsBeforeTyping = mock.readProjectCache.mock.calls.length;

        // Type search matching task in 3rd collapsed project -> triggers fetch of /p3 without render-loop cache reads
        const searchInput = renderer.root.findByProps({ testID: 'tree-search-input' });
        act(() => searchInput.props.onChangeText('Hidden collapsed'));
        await act(async () => {});

        expect(mock.loadProjectGoalBoard).toHaveBeenCalledWith('m1', '/p3', 'rev-1');
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t3' })).toHaveLength(1);

        // Typing further on already-loaded boards should NOT invoke readProjectCache again during render
        const cacheCallsAfterLoad = mock.readProjectCache.mock.calls.length;
        act(() => searchInput.props.onChangeText('Hidden'));
        act(() => searchInput.props.onChangeText('Hidden c'));
        expect(mock.readProjectCache.mock.calls.length).toBe(cacheCallsAfterLoad);
        expect(cacheCallsBeforeTyping).toBeGreaterThanOrEqual(0);
    });

    it('switches right-panel Files tree root between [ 本 Task ] and [ 整个项目 ]', async () => {
        renderWorkspace();
        await act(async () => {});

        const filesTabBtn = renderer.root.findByProps({ 'data-testid': 'project-tree-right-tab-files' });
        act(() => filesTabBtn.props.onClick());

        let archiveTree = renderer.root.findByType('ProjectArchiveTreeMock');
        expect(archiveTree.props.rootPath).toBe('/p1/tasks/01-tree');
        expect(archiveTree.props.taskId).toBe('t1');

        const wholeProjectChip = renderer.root.findByProps({ testID: 'tree-fs-scope-project' });
        act(() => wholeProjectChip.props.onPress());

        archiveTree = renderer.root.findByType('ProjectArchiveTreeMock');
        expect(archiveTree.props.rootPath).toBe('/p1');
        expect(archiveTree.props.taskId).toBeUndefined();
    });

    it('removes a project from Active Workspace at project level while clearing legacy feature pins', async () => {
        const multiProject: GoalProject = {
            projectPath: '/multi',
            title: 'Multi Project',
            features: [
                { featurePath: '/multi/f1', title: 'Feature One' },
                { featurePath: '/multi/f2', title: 'Feature Two' },
            ],
        };
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/multi', state: 'active', favorite: true },
            { machineId: 'm1', kind: 'feature', projectPath: '/multi/f1', parentProjectPath: '/multi', state: 'active', favorite: true },
        ];
        renderWorkspace({
            projects: [multiProject],
            selectedProjectPath: '/multi',
            selectedFeaturePath: '/multi/f1',
            selectedBoard: null,
            libraryOpen: true,
        });
        await act(async () => {});

        const removeProjectBtn = renderer.root.findByProps({ testID: 'library-modal-pin-/multi' });
        act(() => removeProjectBtn.props.onPress());

        // Clears legacy feature pin and hides the whole project from Active Workspace
        expect(mock.updateLibraryItem).toHaveBeenCalledWith(
            'm1',
            'feature',
            '/multi/f1',
            expect.objectContaining({ favorite: false, state: 'active' }),
            'owner-1',
        );
        expect(mock.updateLibraryItem).toHaveBeenCalledWith(
            'm1',
            'project',
            '/multi',
            expect.objectContaining({ favorite: false, hiddenFromWorkspace: true, state: 'active' }),
            'owner-1',
        );
    });

    describe('project and feature chat scopes', () => {
        const multi: GoalProject = {
            projectPath: '/book', title: 'Book',
            features: [{ featurePath: '/book/a', title: 'Case A' }, { featurePath: '/book/b', title: 'Case B' }],
        };
        const initial = {
            projects: [multi], selectedProjectPath: '/book', selectedFeaturePath: undefined,
            selectedTaskId: undefined, selectedConversationId: undefined, selectedBoard: null,
        };
        const button = (testID: string) => renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === testID);
        const row = (id: string) => button('tree-session-' + id);
        const live = (id: string, featurePath: string, updatedAt: number) => ({
            id, updatedAt, seq: 5, active: false,
            metadata: { machineId: 'm1', path: '/external/workdir', summary: { text: id }, goalBoard: { featurePath } },
        });
        const historical = { sessionId: 'old', title: 'Earlier discussion', directory: '/book', updatedAt: 10, executed: true };

        it('flattens project and feature sessions directly under the project, switches between them cleanly, and supports one-click new session', async () => {
            const ops = await import('@/sync/ops');
            vi.mocked(ops.machineStartGoalAuthor).mockClear();
            mock.sessions = { original: live('original', '/book', 100), newer: live('newer', '/book', 200), child: live('child', '/book/a', 300) };
            const onNavigate = vi.fn();
            const follow = () => {
                const patch = onNavigate.mock.lastCall![0];
                renderWorkspace({ ...initial, onNavigate, selectedFeaturePath: patch.feature, selectedConversationId: patch.conversation });
            };
            renderWorkspace({ ...initial, authorSessionId: 'original', onNavigate });
            await act(async () => {});
            expect(onNavigate).not.toHaveBeenCalled();
            expect(mock.loadProjectScopeHistory).toHaveBeenCalledWith('m1', '/book');
            expect(mock.loadProjectGoalBoard).not.toHaveBeenCalledWith('m1', '/book', expect.anything());
            // Redundant 项目全局对话 / 子目标全局对话 rows are removed in flat list mode.
            expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-global-/book')).toHaveLength(0);
            expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-global-/book/a')).toHaveLength(0);
            expect(row('original').props.accessibilityState.selected).toBe(true);
            expect(row('newer').props.accessibilityState.selected).toBe(false);
            expect(row('original').props.style({ pressed: false })).toContainEqual({ backgroundColor: 'token-surfaceSelected' });
            // Switch directly to a sub-feature session from the flat project list.
            act(() => row('child').props.onPress());
            follow();
            await act(async () => {});
            expect(renderer.root.findByType('SessionViewMock').props.id).toBe('child');
            expect(row('child').props.accessibilityState.selected).toBe(true);
            expect(row('original').props.accessibilityState.selected).toBe(false);
            // Return to the project root session and verify file root switches back to /book.
            act(() => row('original').props.onPress());
            expect(onNavigate.mock.lastCall![0]).toEqual({ project: '/book', feature: undefined, task: undefined, author: undefined, conversation: 'original' });
            follow();
            await act(async () => {});
            expect(renderer.root.findByType('SessionViewMock').props.id).toBe('original');
            expect(row('original').props.accessibilityState.selected).toBe(true);
            act(() => renderer.root.findByProps({ 'data-testid': 'project-tree-right-tab-files' }).props.onClick());
            expect(renderer.root.findByType('ProjectArchiveTreeMock').props.rootPath).toBe('/book');
            // One-click "+ 在此项目中新建会话" opens instant draft mode at project root /book with zero backend spawn.
            await act(async () => {
                button('tree-project-new-session-/book').props.onPress();
            });
            expect(ops.machineStartGoalAuthor).not.toHaveBeenCalled();
            expect(onNavigate).toHaveBeenLastCalledWith(expect.objectContaining({ project: '/book', feature: undefined, task: undefined, conversation: undefined, draft: '1' }));
            renderWorkspace({ ...initial, onNavigate, draftMode: true });
            await act(async () => {});
            expect(renderer.root.findByType('GoalDraftComposerMock').props.target).toMatchObject({
                kind: 'project',
                projectPath: '/book',
                featurePath: '/book',
                directory: '/book',
            });
            expect(button('tree-project-new-session-/book').props.accessibilityState).toEqual({ selected: true });
            expect(renderer.root.findByProps({ testID: 'tree-draft-session-chip' })).toBeTruthy();
        });

        it('finds history-only project chats from a child without loading a root task board', async () => {
            mock.loadProjectScopeHistory.mockImplementation(async (_m: string, path: string) => path === '/book' ? [historical] : []);
            const { onNavigate } = renderWorkspace({ ...initial, selectedFeaturePath: '/book/b' });
            await act(async () => {});
            act(() => renderer.root.findByProps({ testID: 'tree-search-input' }).props.onChangeText('earlier'));
            await act(async () => {});
            expect(row('old').props.accessibilityLabel).toBe('Earlier discussion');
            expect(mock.loadProjectGoalBoard).not.toHaveBeenCalledWith('m1', '/book', expect.anything());
            act(() => row('old').props.onPress());
            expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ feature: undefined, conversation: 'old' }));
            renderWorkspace({ ...initial, selectedConversationId: 'old' });
            await act(async () => {});
            expect(renderer.root.findByType('SessionViewMock').props.id).toBe('old');
        });

        it('shows a retry action instead of a false empty history after a failed read', async () => {
            let bookCalls = 0;
            mock.loadProjectScopeHistory.mockImplementation(async (_m: string, path: string) => {
                if (path !== '/book') return [];
                bookCalls++;
                if (bookCalls === 1) throw new Error('unavailable');
                return [historical];
            });
            renderWorkspace({ ...initial, authorSessionId: 'old' });
            await act(async () => {});
            const retry = renderer.root.findByProps({ accessibilityLabel: '历史会话读取失败，点击重试' });
            await act(async () => retry.props.onPress());
            expect(row('old').props.accessibilityState.selected).toBe(true);
        });

        it('loads expanded project root scope history once without duplicating requests across re-renders', async () => {
            let finish!: (rows: GoalTaskSession[]) => void;
            const slow = new Promise<GoalTaskSession[]>(resolve => { finish = resolve; });
            mock.loadProjectScopeHistory.mockImplementation(async (_m: string, path: string) => path === '/book' ? slow : []);
            const onNavigate = vi.fn();
            renderWorkspace({ ...initial, selectedFeaturePath: '/book/a', onNavigate });
            await act(async () => {});
            renderWorkspace({ ...initial, onNavigate });
            await act(async () => {});
            expect(mock.loadProjectScopeHistory.mock.calls.filter(([, path]) => path === '/book')).toHaveLength(1);
            await act(async () => finish([historical]));
            expect(row('old').props.accessibilityLabel).toBe('Earlier discussion');
        });
    });

    it('renders authorSessionId cleanly when organizing or running retrospective', async () => {
        renderWorkspace({ selectedConversationId: undefined, authorSessionId: 'author-sess-1', selectedTaskId: undefined });
        await act(async () => {});

        const sessionView = renderer.root.findByType('SessionViewMock');
        expect(sessionView.props.id).toBe('author-sess-1');
    });

    it('launches a Project Small Steward from template modal with engineeringPath and passes rollover draft to SessionView', async () => {
        resetSharedStewardAttemptsForTest();
        const ops = await import('@/sync/ops');
        vi.mocked(ops.machineStartGoalAuthor).mockClear();
        const projectWithEng: GoalProject = {
            projectPath: '/p1',
            title: 'Project One',
            engineeringPath: '/repos/p1',
            direct: { featurePath: '/p1', title: 'Project One', projectPath: '/p1', projectTitle: 'Project One' },
            features: [],
        };
        const { onNavigate } = renderWorkspace({
            projects: [projectWithEng],
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
        });
        await act(async () => {});

        // Right panel Overview renders Active items including running task1.
        expect(renderer.root.findByProps({ testID: 'overview-active-items' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'overview-active-item-t1' })).toBeDefined();

        // Open Project Small Steward template modal from project ··· menu (available even in flat list mode) and await initial profile hydration.
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-menu-/p1').props.onPress({});
        });
        await act(async () => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'menu-action-project-steward').props.onPress();
        });
        expect(renderer.root.findByProps({ 'data-testid': 'project-steward-template-modal' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'steward-engineering-path-input' }).props.value).toBe('/repos/p1');

        // First attempt returns uncertain error, second returns notDispatched — third retry MUST STILL reuse first requestId (1 -> 1 -> 1).
        vi.mocked(ops.machineStartGoalAuthor)
            .mockResolvedValueOnce({ type: 'error', outcomeUnknown: true, errorMessage: 'network timeout' })
            .mockResolvedValueOnce({ type: 'error', notDispatched: true, errorMessage: 'RPC method not available' })
            .mockResolvedValueOnce({ type: 'success', sessionId: 'sess-global-new' });
        await act(async () => {
            await renderer.root.findByProps({ testID: 'steward-template-launch-primary' }).props.onPress();
        });
        const firstRequestId = vi.mocked(ops.machineStartGoalAuthor).mock.calls[0][1].requestId;
        expect(renderer.root.findByProps({ testID: 'steward-template-error' })).toBeDefined();

        await act(async () => {
            await renderer.root.findByProps({ testID: 'steward-template-launch-primary' }).props.onPress();
        });
        expect(vi.mocked(ops.machineStartGoalAuthor).mock.calls[1][1].requestId).toBe(firstRequestId);

        await act(async () => {
            await renderer.root.findByProps({ testID: 'steward-template-launch-primary' }).props.onPress();
        });
        expect(vi.mocked(ops.machineStartGoalAuthor).mock.calls[2][1].requestId).toBe(firstRequestId);
        expect(ops.machineStartGoalAuthor).toHaveBeenCalledWith('m1', expect.objectContaining({
            scopePath: '/p1',
            requestId: firstRequestId,
            agent: 'codex',
            stewardTemplate: 'multi-model-dev',
            engineeringPath: '/repos/p1',
            language: 'zh-Hans',
        }));
        expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({
            project: '/p1',
            feature: '/p1',
            conversation: 'sess-global-new',
        }));

        // Verify Context Rollover toolbar button drafts a session-bound Goal First rollover checkpoint and clears after consumption.
        mock.sessions = {
            'sess-global-new': {
                id: 'sess-global-new',
                updatedAt: 500,
                metadata: { machineId: 'm1', path: '/p1/tasks/01-tree', goalBoard: { featurePath: '/p1', taskId: 't1' } },
            },
        };
        renderWorkspace({
            projects: [projectWithEng],
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: 't1',
            selectedConversationId: 'sess-global-new',
        });
        await act(async () => {});
        act(() => {
            renderer.root.findByProps({ testID: 'tree-context-rollover' }).props.onPress();
        });
        const sessionView = renderer.root.findByType('SessionViewMock');
        expect(sessionView.props.draftInsertRequest?.sessionId).toBe('sess-global-new');
        expect(sessionView.props.draftInsertRequest?.text).toContain('rollover.mjs checkpoint');
        expect(sessionView.props.draftInsertRequest?.text).toContain('t1');
        act(() => {
            sessionView.props.onDraftInsertConsumed(sessionView.props.draftInsertRequest.requestId);
        });
        expect(renderer.root.findByType('SessionViewMock').props.draftInsertRequest).toBeUndefined();
    });

    it('keeps per-key steward requestIds across A(uncertain) -> B(notDispatched) -> A(retry) and survives mid-flight blur', async () => {
        resetSharedStewardAttemptsForTest();
        const ops = await import('@/sync/ops');
        vi.mocked(ops.machineStartGoalAuthor).mockReset();
        const projectWithEng: GoalProject = {
            projectPath: '/p1',
            title: 'Project One',
            engineeringPath: '/repos/p1',
            direct: { featurePath: '/p1', title: 'Project One', projectPath: '/p1', projectTitle: 'Project One' },
            features: [],
        };
        const focusedRef = { current: true };
        const focusEpochRef = { current: 1 };
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/p1', favorite: true, state: 'active', showGoalTree: true },
        ];
        const { onNavigate } = renderWorkspace({
            projects: [projectWithEng],
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            focusedRef,
            focusEpochRef,
        });
        await act(async () => {});

        await act(async () => {
            renderer.root.findByProps({ testID: 'tree-global-steward-/p1' }).props.onPress();
        });

        // 1) Launch key A (multi-model-dev) and simulate blur while in flight -> settles uncertain BEFORE UI guard, suppressing stale modal error.
        let resolveFirst!: (val: any) => void;
        vi.mocked(ops.machineStartGoalAuthor).mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve; }));
        const firstPromise = act(async () => {
            const p = renderer.root.findByProps({ testID: 'steward-template-launch-primary' }).props.onPress();
            focusedRef.current = false;
            focusEpochRef.current = 2;
            resolveFirst({ type: 'error', outcomeUnknown: true, errorMessage: 'timed out after dispatch' });
            await p;
        });
        await firstPromise;
        const reqA = vi.mocked(ops.machineStartGoalAuthor).mock.calls[0][1].requestId;
        // Stale error must NOT render because the screen lost focus mid-flight.
        expect(renderer.root.findAllByProps({ testID: 'steward-template-error' })).toHaveLength(0);

        // User returns focus to /projects.
        focusedRef.current = true;
        focusEpochRef.current = 3;

        // 2) Switch to key B (staged-creation) and get notDispatched -> B gets a fresh requestId and is cleared, A stays intact!
        vi.mocked(ops.machineStartGoalAuthor).mockResolvedValueOnce({
            type: 'error',
            notDispatched: true,
            errorMessage: 'RPC method not available',
        });
        act(() => {
            renderer.root.findByProps({ testID: 'steward-template-item-staged-creation' }).props.onPress();
        });
        await act(async () => {
            await renderer.root.findByProps({ testID: 'steward-template-launch-primary' }).props.onPress();
        });
        const reqB = vi.mocked(ops.machineStartGoalAuthor).mock.calls[1][1].requestId;
        expect(reqB).not.toBe(reqA);

        // 3) Switch back to key A -> gets notDispatched, MUST still reuse reqA (1 -> 2 -> 1), and 4th retry ALSO reuses reqA!
        vi.mocked(ops.machineStartGoalAuthor)
            .mockResolvedValueOnce({ type: 'error', notDispatched: true, errorMessage: 'RPC method not available' })
            .mockResolvedValueOnce({ type: 'success', sessionId: 'sess-a-reused' });
        act(() => {
            renderer.root.findByProps({ testID: 'steward-template-item-multi-model-dev' }).props.onPress();
        });
        await act(async () => {
            await renderer.root.findByProps({ testID: 'steward-template-launch-primary' }).props.onPress();
        });
        expect(vi.mocked(ops.machineStartGoalAuthor).mock.calls[2][1].requestId).toBe(reqA);

        await act(async () => {
            await renderer.root.findByProps({ testID: 'steward-template-launch-primary' }).props.onPress();
        });
        expect(vi.mocked(ops.machineStartGoalAuthor).mock.calls[3][1].requestId).toBe(reqA);
        expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ conversation: 'sess-a-reused' }));
    });

    describe('tree hierarchy, node management menus, and clutter-free trash (C2/C3/C4/C6)', () => {
        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props.testID === testID);
        const findHost = (testID: string) =>
            renderer.root.find((n: any) => typeof n.type === 'string' && n.props.testID === testID);
        const ai3d: GoalProject = {
            projectPath: '/ai-3d-video',
            title: 'AI × 3D 建模与视频创作',
            features: [
                { featurePath: '/ai-3d-video/features/rain-alley', title: '案例 001 · 听雨' },
                { featurePath: '/ai-3d-video/features/sutro-baths', title: '案例 002 · 苏特罗浴场《潮汐之间》' },
            ],
        };
        const secondProj: GoalProject = {
            projectPath: '/other-proj',
            title: '其他项目',
            direct: { featurePath: '/other-proj', title: '其他项目', projectPath: '/other-proj', projectTitle: '其他项目' },
            features: [],
        };

        it('collapses a multi-feature project into a single row hiding quick-create, sessions, and configured goal sub-features (C2)', async () => {
            mock.libraryItems = [
                { machineId: 'm1', kind: 'project', projectPath: '/ai-3d-video', favorite: true, state: 'active', showGoalTree: true },
            ];
            renderWorkspace({
                projects: [ai3d, secondProj],
                selectedProjectPath: '/ai-3d-video',
                selectedFeaturePath: '/ai-3d-video/features/sutro-baths',
                selectedTaskId: undefined,
                selectedConversationId: undefined,
                selectedBoard: null,
            });
            await act(async () => {});

            expect(findHostAll('tree-project-/ai-3d-video')).toHaveLength(1);
            expect(findHostAll('tree-project-new-session-/ai-3d-video')).toHaveLength(1);
            expect(findHostAll('tree-feature-/ai-3d-video/features/sutro-baths')).toHaveLength(1);

            // Collapsing the project row hides quick-create AND all goal sub-features at once
            const toggle = findHost('tree-project-toggle-/ai-3d-video');
            act(() => toggle.props.onPress());

            expect(findHostAll('tree-project-new-session-/ai-3d-video')).toHaveLength(0);
            expect(findHostAll('tree-feature-/ai-3d-video/features/rain-alley')).toHaveLength(0);
            expect(findHostAll('tree-feature-/ai-3d-video/features/sutro-baths')).toHaveLength(0);

            // Re-expanding brings them back
            act(() => findHost('tree-project-toggle-/ai-3d-video').props.onPress());
            expect(findHostAll('tree-project-new-session-/ai-3d-video')).toHaveLength(1);
            expect(findHostAll('tree-feature-/ai-3d-video/features/sutro-baths')).toHaveLength(1);
        });

        it('creates a top-level project from header + with save-location preview and duplicate check (C3)', async () => {
            renderWorkspace({
                projects: [ai3d],
                selectedProjectPath: '/ai-3d-video',
                selectedFeaturePath: '/ai-3d-video/features/sutro-baths',
                selectedTaskId: undefined,
                selectedConversationId: undefined,
                selectedBoard: null,
            });
            await act(async () => {});

            act(() => findHost('tree-create-project').props.onPress());
            expect(findHostAll('goal-manage-form-dialog')).toHaveLength(1);
            expect(findHostAll('goal-form-location-preview')).toHaveLength(1);

            // Duplicate title disables submit
            const input = findHost('goal-form-title-input');
            act(() => input.props.onChangeText('AI × 3D 建模与视频创作'));
            expect(findHost('goal-form-submit').props.disabled).toBe(true);

            // Valid unique title submits createGoalItem({ kind: 'project', title })
            act(() => input.props.onChangeText('全新顶层项目'));
            expect(findHost('goal-form-submit').props.disabled).toBe(false);
            await act(async () => {
                await findHost('goal-form-submit').props.onPress();
            });
            expect(mock.createGoalItem).toHaveBeenCalledWith('m1', { kind: 'project', title: '全新顶层项目' });
        });

        it('opens feature menu for move and delete-to-trash confirmation and invokes real RPCs (C3/C4)', async () => {
            mock.libraryItems = [
                { machineId: 'm1', kind: 'project', projectPath: '/ai-3d-video', favorite: true, state: 'active', showGoalTree: true },
            ];
            const onNavigate = vi.fn();
            renderWorkspace({
                projects: [ai3d, secondProj],
                selectedProjectPath: '/ai-3d-video',
                selectedFeaturePath: '/ai-3d-video/features/sutro-baths',
                selectedTaskId: undefined,
                selectedConversationId: undefined,
                selectedBoard: null,
                onNavigate,
            });
            await act(async () => {});

            // Open feature menu -> Move to another project
            act(() => findHost('tree-feature-menu-/ai-3d-video/features/sutro-baths').props.onPress({}));
            expect(findHostAll('goal-tree-action-menu')).toHaveLength(1);
            act(() => findHost('menu-action-move').props.onPress());

            expect(findHostAll('goal-manage-form-dialog')).toHaveLength(1);
            expect(findHostAll('goal-move-option-/other-proj')).toHaveLength(1);
            await act(async () => {
                await findHost('goal-form-submit').props.onPress();
            });
            expect(mock.moveGoalItem).toHaveBeenCalledWith('m1', {
                kind: 'feature',
                targetPath: '/ai-3d-video/features/sutro-baths',
                destinationParentPath: '/other-proj',
            });

            // Open feature menu -> Delete (moves to .trash after confirmation)
            act(() => findHost('tree-feature-menu-/ai-3d-video/features/sutro-baths').props.onPress({}));
            act(() => findHost('menu-action-delete').props.onPress());
            expect(findHostAll('goal-manage-confirm-dialog')).toHaveLength(1);
            await act(async () => {
                await findHost('goal-confirm-submit').props.onPress();
            });
            expect(mock.trashGoalItem).toHaveBeenCalledWith('m1', {
                kind: 'feature',
                targetPath: '/ai-3d-video/features/sutro-baths',
            });
            // Deleting the currently active feature navigates safely back to its parent project
            expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ project: '/ai-3d-video', feature: undefined }));
        });

        it('renders Trash tab with zero countdown/reminder text, overflow menu per row, restoreBlocked guard, and Empty Trash (C6)', async () => {
            mock.loadGoalArchiveState = vi.fn().mockResolvedValue({
                archived: [
                    {
                        id: 'arc-1',
                        kind: 'feature',
                        title: '已归档子目标',
                        parentTitle: 'AI × 3D 建模与视频创作',
                        originalPath: '/ai-3d-video/features/old',
                        originalParentPath: '/ai-3d-video',
                        archivedAt: 1_700_000_000_000,
                        restoreBlocked: false,
                    },
                ],
                trashed: [
                    {
                        id: 'tr-1',
                        kind: 'feature',
                        title: '案例 002 · 苏特罗浴场《潮汐之间》',
                        parentTitle: 'AI × 3D 建模与视频创作',
                        originalPath: '/ai-3d-video/features/sutro-baths',
                        originalParentPath: '/ai-3d-video',
                        trashedAt: 1_700_000_000_000,
                        expiresAt: 1_702_592_000_000,
                        restoreBlocked: false,
                    },
                    {
                        id: 'tr-blocked',
                        kind: 'task',
                        title: '孤儿任务',
                        parentTitle: '已删除子目标',
                        originalPath: '/ai-3d-video/features/gone/tasks/01',
                        originalParentPath: '/ai-3d-video/features/gone',
                        trashedAt: 1_700_000_000_000,
                        expiresAt: 1_702_592_000_000,
                        restoreBlocked: true,
                    },
                ],
            });

            const onLibraryOpenChange = vi.fn();
            renderWorkspace({
                projects: [ai3d],
                selectedProjectPath: '/ai-3d-video',
                selectedFeaturePath: '/ai-3d-video/features/rain-alley',
                selectedTaskId: undefined,
                selectedConversationId: undefined,
                selectedBoard: null,
                libraryOpen: false,
                onLibraryOpenChange,
            });
            await act(async () => {});

            // Click Trash button in sidebar footer -> requests library modal on trash tab
            act(() => findHost('tree-open-trash-footer').props.onPress());
            expect(onLibraryOpenChange).toHaveBeenCalledWith(true);

            renderWorkspace({
                projects: [ai3d],
                selectedProjectPath: '/ai-3d-video',
                selectedFeaturePath: '/ai-3d-video/features/rain-alley',
                selectedTaskId: undefined,
                selectedConversationId: undefined,
                selectedBoard: null,
                libraryOpen: true,
                onLibraryOpenChange,
            });
            await act(async () => {});

            // Trash tab has NO explanation banner, NO countdown, NO 30-day reminder, NO inline restore/purge buttons
            expect(findHostAll('library-modal-explanation')).toHaveLength(0);
            const modalText = renderer.root
                .findByProps({ 'data-testid': 'project-workspace-library-modal' })
                .findAllByType('Text')
                .map((n: any) => String(n.props.children ?? ''))
                .join(' ');
            expect(modalText).not.toMatch(/30\s*天|剩余|到期|自动清理/);
            expect(findHostAll('library-trash-item-tr-1')).toHaveLength(1);
            expect(findHostAll('library-trash-more-tr-1')).toHaveLength(1);

            // Blocked item disables restore and shows hint inside overflow menu
            act(() => findHost('library-trash-more-tr-blocked').props.onPress({}));
            expect(findHost('menu-trash-restore-tr-blocked').props.disabled).toBe(true);

            // Normal item -> Purge opens secondary confirmation and returns to trash tab
            act(() => findHost('library-trash-more-tr-1').props.onPress({}));
            act(() => findHost('menu-trash-purge-tr-1').props.onPress());
            expect(findHostAll('goal-manage-confirm-dialog')).toHaveLength(1);
            await act(async () => {
                await findHost('goal-confirm-submit').props.onPress();
            });
            expect(mock.purgeGoalItem).toHaveBeenCalledWith('m1', { entryId: 'tr-1' });
            expect(onLibraryOpenChange).toHaveBeenLastCalledWith(true);

            // Footer Empty Trash triggers confirmation -> emptyGoalTrash
            act(() => findHost('library-empty-trash-btn').props.onPress());
            expect(findHostAll('goal-manage-confirm-dialog')).toHaveLength(1);
            await act(async () => {
                await findHost('goal-confirm-submit').props.onPress();
            });
            expect(mock.emptyGoalTrash).toHaveBeenCalledWith('m1');
        });

        it('passes taskDirectoryPath (not featurePath) for all task menu mutations and exposes New Task on direct-only projects', async () => {
            mock.libraryItems = [
                { machineId: 'm1', kind: 'project', projectPath: '/p1', favorite: true, state: 'active', showGoalTree: true },
            ];
            const onNavigate = vi.fn();
            renderWorkspace({ onNavigate });
            await act(async () => {});

            // Direct-only project menu exposes 新建任务
            act(() => findHost('tree-project-menu-/p1').props.onPress({}));
            expect(findHostAll('menu-action-new-task')).toHaveLength(1);

            // Task menu -> Edit Task sends targetPath: '/p1/tasks/01-tree'
            act(() => findHost('tree-task-menu-t1').props.onPress({}));
            act(() => findHost('menu-action-edit-task').props.onPress());
            act(() => findHost('goal-form-title-input').props.onChangeText('Updated Tree Task'));
            await act(async () => {
                await findHost('goal-form-submit').props.onPress();
            });
            expect(mock.renameGoalItem).toHaveBeenCalledWith(
                'm1',
                expect.objectContaining({
                    kind: 'task',
                    targetPath: '/p1/tasks/01-tree',
                    taskId: 't1',
                    title: 'Updated Tree Task',
                }),
            );

            // Task menu -> Move Task sends targetPath: '/p1/tasks/01-tree'
            act(() => findHost('tree-task-menu-t1').props.onPress({}));
            act(() => findHost('menu-action-move').props.onPress());
            await act(async () => {
                await findHost('goal-form-submit').props.onPress();
            });
            expect(mock.moveGoalItem).toHaveBeenCalledWith(
                'm1',
                expect.objectContaining({
                    kind: 'task',
                    targetPath: '/p1/tasks/01-tree',
                    taskId: 't1',
                    destinationParentPath: '/p2',
                }),
            );

            // Task menu -> Archive Task sends targetPath: '/p1/tasks/01-tree'
            act(() => findHost('tree-task-menu-t1').props.onPress({}));
            act(() => findHost('menu-action-archive').props.onPress());
            await act(async () => {
                await findHost('goal-confirm-submit').props.onPress();
            });
            expect(mock.archiveGoalItem).toHaveBeenCalledWith(
                'm1',
                expect.objectContaining({
                    kind: 'task',
                    targetPath: '/p1/tasks/01-tree',
                    taskId: 't1',
                }),
            );

            // Task menu -> Delete Task sends targetPath: '/p1/tasks/01-tree' and navigates away from active task
            act(() => findHost('tree-task-menu-t1').props.onPress({}));
            act(() => findHost('menu-action-delete').props.onPress());
            await act(async () => {
                await findHost('goal-confirm-submit').props.onPress();
            });
            expect(mock.trashGoalItem).toHaveBeenCalledWith(
                'm1',
                expect.objectContaining({
                    kind: 'task',
                    targetPath: '/p1/tasks/01-tree',
                    taskId: 't1',
                }),
            );
            expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ task: undefined, conversation: undefined }));
        });
    });

    it('keeps ProjectStewardBotPanel mounted without remounting when FileWorkspace is maximized and restored', async () => {
        mock.stewardPanelMounts = 0;
        mock.stewardPanelUnmounts = 0;
        renderWorkspace();
        await act(async () => {});

        // Switch right inspector panel to the 小总管 tab.
        await act(async () => {
            renderer.root.findByProps({ 'data-testid': 'project-tree-right-tab-steward' }).props.onClick();
        });
        expect(mock.stewardPanelMounts).toBe(1);
        expect(mock.stewardPanelUnmounts).toBe(0);
        expect(renderer.root.findByType('ProjectStewardBotPanelMock')).toBeDefined();

        // Maximize FileWorkspace (layout.showRightPanel transitions true -> false).
        mock.fileOpen = true;
        mock.maximized = true;
        renderWorkspace();
        await act(async () => {});
        expect(mock.stewardPanelMounts).toBe(1);
        expect(mock.stewardPanelUnmounts).toBe(0);
        const hiddenRightPanel = renderer.root.findByProps({ testID: 'project-tree-right-panel' });
        const flatStyle = [hiddenRightPanel.props.style].flat(Infinity).filter(Boolean);
        expect(flatStyle.some((entry: any) => entry.display === 'none')).toBe(true);

        // Restore FileWorkspace (layout.showRightPanel transitions false -> true): panel must stay the exact same mounted instance.
        mock.maximized = false;
        renderWorkspace();
        await act(async () => {});
        expect(mock.stewardPanelMounts).toBe(1);
        expect(mock.stewardPanelUnmounts).toBe(0);
    });

    it('omits top active-sessions section while preserving nested project child sessions, de-noised empty tasks, compact trash footer, and relocated settings/retrospective/canvas controls', async () => {
        mock.projectSessionMatchesTask.mockImplementation((metadata: any, machineId: string, featurePath: string, taskId: string, directory: string) => {
            if (!metadata || metadata.machineId !== machineId) return false;
            if (metadata.goalBoard) return metadata.goalBoard.taskId === taskId && metadata.goalBoard.featurePath === featurePath;
            const normalize = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
            return typeof metadata.path === 'string' && normalize(metadata.path) === normalize(directory);
        });
        const now = Date.now();
        mock.sessions = {
            'sess-1': {
                id: 'sess-1',
                active: true,
                thinking: true,
                updatedAt: now,
                seq: 3,
                metadata: {
                    machineId: 'm1',
                    path: '/p1/tasks/01-tree',
                    flavor: 'antigravity',
                    summary: { text: '主任务会话' },
                    goalBoard: { featurePath: '/p1', taskId: 't1' },
                    delegationV2: {
                        tasks: [
                            {
                                id: 'dt-1',
                                parentSessionId: 'sess-1',
                                childSessionId: 'child-worker-1',
                                title: 'Codex 审查子会话',
                                status: 'running',
                                agent: 'codex',
                                updatedAt: now,
                            },
                        ],
                    },
                },
                agentState: {},
            },
            'child-worker-1': {
                id: 'child-worker-1',
                active: true,
                thinking: true,
                updatedAt: now,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/repos/worktree-1',
                    flavor: 'codex',
                    parentSessionId: 'sess-1',
                    linkedChildSession: true,
                    summary: { text: 'Codex 审查子会话' },
                },
                agentState: {},
            },
            'indie-run': {
                id: 'indie-run',
                active: true,
                thinking: true,
                updatedAt: now - 1000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/Users/jacky/scratch',
                    flavor: 'claude',
                    summary: { text: '普通独立运行会话' },
                },
                agentState: {},
            },
            'indie-attn': {
                id: 'indie-attn',
                active: true,
                thinking: false,
                updatedAt: now - 500,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/Users/jacky/scratch',
                    flavor: 'codex',
                    summary: { text: '独立待处理会话' },
                },
                agentState: {
                    requests: {
                        'req-1': { tool: 'bash', arguments: {}, createdAt: now - 400 },
                    },
                },
            },
            'child-goal-1': {
                id: 'child-goal-1',
                active: true,
                thinking: false,
                updatedAt: now - 100,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/p2',
                    flavor: 'codex',
                    parentSessionId: 'sess-1',
                    linkedChildSession: true,
                    goalBoard: { featurePath: '/p2' },
                    summary: { text: '子目标关联子会话' },
                },
                agentState: {},
            },
        };

        const onNavigate = vi.fn();
        const onOpenSession = vi.fn();
        const onSelectMachine = vi.fn();
        const onSelectAgent = vi.fn();
        const onOpenRetrospective = vi.fn();
        const onOpenCanvas = vi.fn();

        renderWorkspace({
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            onNavigate,
            onOpenSession,
            machines: [
                { id: 'm1', label: 'Mac Mini', online: true },
                { id: 'm2', label: 'Workstation', online: false },
            ],
            onSelectMachine,
            onSelectAgent,
            onOpenRetrospective,
            canvasAvailable: true,
            onOpenCanvas,
        });
        await act(async () => {});

        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props?.testID === testID);
        const findHost = (testID: string) => {
            const matches = findHostAll(testID);
            expect(matches.length, `expected host with testID=${testID}`).toBeGreaterThan(0);
            return matches[0];
        };

        // 1) Top active parent-child section and independent sessions are omitted; filter chips show clean labels without independent-session counts.
        expect(findHostAll('tree-active-sessions-section')).toHaveLength(0);
        expect(findHostAll('tree-active-include-indie')).toHaveLength(0);
        expect(findHostAll('tree-active-session-sess-1')).toHaveLength(0);
        expect(findHostAll('tree-active-session-indie-run')).toHaveLength(0);
        expect(findHost('tree-filter-all').props.accessibilityLabel).not.toMatch(/\d/);
        expect(findHost('tree-filter-running').props.accessibilityLabel).not.toMatch(/\d/);
        expect(findHost('tree-filter-attention').props.accessibilityLabel).not.toMatch(/\d/);

        // Inline child sessions nested under a flattened project session render immediately without needing to expand a task node.
        expect(findHostAll('tree-session-sess-1')).toHaveLength(1);
        expect(findHostAll('tree-session-child-session:child-worker-1')).toHaveLength(1);
        expect(findHostAll('tree-session-child-session:child-goal-1')).toHaveLength(1);
        act(() => findHost('tree-session-sess-1').props.onPress());
        expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({
            project: '/p1',
            feature: '/p1',
            task: 't1',
            conversation: 'sess-1',
        }));
        act(() => findHost('tree-session-child-session:child-worker-1').props.onPress());
        expect(onOpenSession).toHaveBeenCalledWith('child-worker-1');
        // Clicking a Goal-scoped nested child navigates directly inside the workspace.
        act(() => findHost('tree-session-child-session:child-goal-1').props.onPress());
        expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({
            project: '/p2',
            feature: '/p2',
            conversation: 'child-goal-1',
        }));
        // Collapsing and re-expanding parent chevron toggles child rows cleanly.
        act(() => findHost('tree-session-children-toggle-sess-1').props.onPress({ stopPropagation() {} }));
        expect(findHostAll('tree-session-child-session:child-worker-1')).toHaveLength(0);
        act(() => findHost('tree-session-children-toggle-sess-1').props.onPress({ stopPropagation() {} }));
        expect(findHostAll('tree-session-child-session:child-worker-1')).toHaveLength(1);

        // Searching by a nested child's title keeps the parent task & session visible and auto-expands the child branch even if previously collapsed.
        act(() => findHost('tree-session-children-toggle-sess-1').props.onPress({ stopPropagation() {} }));
        expect(findHostAll('tree-session-child-session:child-worker-1')).toHaveLength(0);
        act(() => findHost('tree-search-input').props.onChangeText('Codex 审查子会话'));
        expect(findHostAll('tree-session-sess-1')).toHaveLength(1);
        expect(findHostAll('tree-session-child-session:child-worker-1')).toHaveLength(1);
        act(() => findHost('tree-search-input').props.onChangeText(''));

        // Filtering to attention with zero matching projects (even when an independent attention session exists) shows emptyFilter instead of a blank list.
        act(() => findHost('tree-filter-attention').props.onPress());
        await act(async () => {});
        const emptyFilterTexts = renderer.root
            .findByProps({ testID: 'project-active-tree-sidebar' })
            .findAllByType('Text')
            .map((n: any) => String(n.props.children ?? ''));
        expect(emptyFilterTexts.join(' ')).toContain('工作台 3');
        expect(emptyFilterTexts.join(' ')).toContain('没有匹配当前筛选的项目、任务或会话');
        expect(emptyFilterTexts.join(' ')).not.toContain('独立待处理会话');

        // When a nested child inside a Goal project enters attention while its parent is idle, filtering to attention surfaces both parent and child.
        mock.sessions = {
            ...mock.sessions,
            'sess-1': { ...mock.sessions['sess-1'], active: false, thinking: false },
            'child-worker-1': {
                ...mock.sessions['child-worker-1'],
                active: true,
                thinking: false,
                agentState: { requests: { 'req-child': { tool: 'bash', arguments: {}, createdAt: now } } },
            },
        };
        renderWorkspace({
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            onNavigate,
            onOpenSession,
            machines: [
                { id: 'm1', label: 'Mac Mini', online: true },
                { id: 'm2', label: 'Workstation', online: false },
            ],
            onSelectMachine,
            onSelectAgent,
            onOpenRetrospective,
            canvasAvailable: true,
            onOpenCanvas,
        });
        await act(async () => {});
        expect(findHostAll('tree-session-sess-1')).toHaveLength(1);
        expect(findHostAll('tree-session-child-session:child-worker-1')).toHaveLength(1);
        act(() => findHost('tree-filter-all').props.onPress());

        // 2) De-noised project tree: zero "暂无会话" spam text and zero independent session titles anywhere in the sidebar.
        const sidebarTexts = renderer.root
            .findByProps({ testID: 'project-active-tree-sidebar' })
            .findAllByType('Text')
            .map((n: any) => String(n.props.children ?? ''));
        expect(sidebarTexts.join(' ')).not.toContain('暂无会话');
        expect(sidebarTexts.join(' ')).not.toContain('活跃与父子会话');
        expect(sidebarTexts.join(' ')).not.toContain('普通独立运行会话');
        expect(sidebarTexts.join(' ')).not.toContain('独立待处理会话');

        // 3) Compact trash footer button is icon-only (zero "回收站" text competing with "全部项目库").
        const trashTexts = findHost('tree-open-trash-footer')
            .findAllByType('Text')
            .map((n: any) => String(n.props.children ?? ''));
        expect(trashTexts.join('')).not.toContain('回收站');

        // 4) Relocated Workspace Settings (⚙) menu lists explicit selectable agents, retrospective, refresh, and machines; second click closes.
        act(() => findHost('tree-workspace-settings').props.onPress({}));
        expect(findHostAll('goal-tree-action-menu')).toHaveLength(1);
        expect(findHostAll('menu-workspace-agent-antigravity')).toHaveLength(1);
        expect(findHostAll('menu-workspace-agent-codex')).toHaveLength(1);
        expect(findHostAll('menu-workspace-agent-claude')).toHaveLength(1);
        expect(findHost('menu-workspace-agent-codex').props.disabled).toBe(true);
        expect(findHostAll('menu-workspace-retrospective')).toHaveLength(1);
        expect(findHostAll('menu-workspace-refresh')).toHaveLength(1);
        expect(findHostAll('menu-workspace-machine-m2')).toHaveLength(1);
        act(() => findHost('menu-workspace-agent-antigravity').props.onPress());
        expect(onSelectAgent).toHaveBeenCalledWith('antigravity');

        act(() => findHost('tree-workspace-settings').props.onPress({}));
        act(() => findHost('menu-workspace-retrospective').props.onPress());
        expect(onOpenRetrospective).toHaveBeenCalledTimes(1);

        act(() => findHost('tree-workspace-settings').props.onPress({}));
        act(() => findHost('menu-workspace-machine-m2').props.onPress());
        expect(onSelectMachine).toHaveBeenCalledWith('m2');

        act(() => findHost('tree-workspace-settings').props.onPress({}));
        expect(findHostAll('goal-tree-action-menu')).toHaveLength(1);
        act(() => findHost('tree-workspace-settings').props.onPress({}));
        expect(findHostAll('goal-tree-action-menu')).toHaveLength(0);

        // 5) Relocated Retrospective (in right Overview) & Canvas (in center header) invoke callbacks cleanly.
        act(() => findHost('overview-open-retrospective').props.onPress());
        expect(onOpenRetrospective).toHaveBeenCalledTimes(2);
        act(() => findHost('tree-center-canvas').props.onPress());
        expect(onOpenCanvas).toHaveBeenCalledTimes(1);
    });

    it('keeps workspace refresh enabled when canRetryMachine is true while offline, and accepts task conversation before board finishes loading', async () => {
        mock.loadProjectGoalBoard = vi.fn(() => new Promise(() => {}));
        renderWorkspace({
            selectedProjectPath: '/p2',
            selectedFeaturePath: '/p2',
            selectedTaskId: 't2',
            selectedConversationId: 'sess-unloaded-task',
            selectedBoard: null,
            offline: true,
            canRetryMachine: true,
            dataStatusLabel: '离线归档 · 只读存档',
            machines: [{ id: 'm1', label: 'Mac Mini', online: false }],
            onSelectMachine: vi.fn(),
        });
        await act(async () => {});

        const findHost = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props?.testID === testID)[0];
        expect(findHost('project-data-status').props.children).toBe('离线归档 · 只读存档');

        // Refresh stays enabled for machine recovery even while offline
        act(() => findHost('tree-workspace-settings').props.onPress({}));
        expect(findHost('menu-workspace-refresh').props.disabled).toBe(false);

        // Task conversation whose metadata.goalBoard matches (featurePath, selectedTaskId) is accepted even before board loads
        mock.sessions = {
            'sess-unloaded-task': {
                id: 'sess-unloaded-task',
                active: true,
                thinking: true,
                updatedAt: Date.now(),
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/p2/tasks/02',
                    summary: { text: '待加载任务会话' },
                    goalBoard: { featurePath: '/p2', taskId: 't2' },
                },
            },
        };
        renderWorkspace({
            selectedProjectPath: '/p2',
            selectedFeaturePath: '/p2',
            selectedTaskId: 't2',
            selectedConversationId: 'sess-unloaded-task',
            selectedBoard: null,
            offline: false,
        });
        await act(async () => {});
        expect(renderer.root.findByType('SessionViewMock').props.id).toBe('sess-unloaded-task');
    });

    it('hides empty-task expand chevron and zero-session placeholder rows when goal tasks are enabled and have no sessions', async () => {
        mock.sessions = {};
        mock.taskHistoryByKey = {};
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/p1', favorite: true, state: 'active', showGoalTree: true },
            { machineId: 'm1', kind: 'project', projectPath: '/p2', favorite: true, state: 'active', showGoalTree: true },
        ];
        renderWorkspace({
            selectedTaskId: undefined,
            selectedConversationId: undefined,
        });
        await act(async () => {});

        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props?.testID === testID);
        expect(findHostAll('tree-task-t1')).toHaveLength(1);
        expect(findHostAll('tree-task-t2')).toHaveLength(1);
        expect(findHostAll('tree-task-toggle-t1')).toHaveLength(0);
        expect(findHostAll('tree-task-toggle-t2')).toHaveLength(0);

        const sidebarTexts = renderer.root
            .findByProps({ testID: 'project-active-tree-sidebar' })
            .findAllByType('Text')
            .map((n: any) => String(n.props.children ?? ''));
        expect(sidebarTexts.join(' ')).not.toContain('暂无会话');
    });

    it('keeps left sidebar mounted across feature switches, resizes via handle, unlocks create immediately, clears zombie favorites on trash/purge, and suppresses empty-task loading spinners', async () => {
        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && (n.props?.testID === testID || n.props?.['data-testid'] === testID));
        const findHost = (testID: string) => {
            const matches = findHostAll(testID);
            expect(matches.length, `expected host with testID=${testID}`).toBeGreaterThan(0);
            return matches[0];
        };

        // Hold loadProjectTaskHistory & onRefresh unresolved to prove 0ms non-blocking UX
        mock.sessions = {};
        mock.taskHistoryByKey = {};
        mock.loadProjectTaskHistory = vi.fn(() => new Promise(() => {}));
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/p1', state: 'active', favorite: true, title: 'P1' },
            { machineId: 'm1', kind: 'feature', projectPath: '/p1/features/sub', parentProjectPath: '/p1', state: 'active', favorite: true, title: 'Sub' },
        ];
        let resolveRefresh!: () => void;
        const pendingRefresh = vi.fn(() => new Promise<void>(resolve => { resolveRefresh = resolve; }));
        mock.createGoalItem = vi.fn().mockResolvedValue({
            success: true,
            kind: 'project',
            path: '/p-new',
            projectPath: '/p-new',
            featurePath: '/p-new',
            title: 'Fresh Project',
        });

        renderWorkspace({
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: 't1',
            selectedConversationId: undefined,
            onRefresh: pendingRefresh,
        });
        await act(async () => {});

        // 1) Empty task t1 while loadProjectTaskHistory is still pending must NOT show phantom chevron or loading spinner text
        expect(findHostAll('tree-task-toggle-t1')).toHaveLength(0);
        const initialTexts = renderer.root
            .findByProps({ testID: 'project-active-tree-sidebar' })
            .findAllByType('Text')
            .map((n: any) => String(n.props.children ?? ''))
            .join(' ');
        expect(initialTexts).not.toContain('正在读取历史会话');

        // 2) Left sidebar stays mounted (same instance) when switching activeFeature from /p1 to /p2
        const sidebarBeforeSwitch = renderer.root.findByProps({ testID: 'project-active-tree-sidebar' });
        renderWorkspace({
            selectedProjectPath: '/p2',
            selectedFeaturePath: '/p2',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            onRefresh: pendingRefresh,
        });
        await act(async () => {});
        const sidebarAfterSwitch = renderer.root.findByProps({ testID: 'project-active-tree-sidebar' });
        expect(sidebarAfterSwitch).toBe(sidebarBeforeSwitch);

        // 3) Left sidebar resize handle updates width via keyboard and clamps within [240, 440]
        const handle = findHost('project-left-sidebar-resize-handle');
        expect(handle.props['aria-valuenow']).toBe(282);
        act(() => {
            handle.props.onKeyDown({ key: 'ArrowRight', preventDefault: vi.fn(), stopPropagation: vi.fn() });
        });
        expect(findHost('project-left-sidebar-resize-handle').props['aria-valuenow']).toBe(298);
        act(() => {
            findHost('project-left-sidebar-resize-handle').props.onKeyDown({ key: 'End', preventDefault: vi.fn(), stopPropagation: vi.fn() });
        });
        expect(findHost('project-left-sidebar-resize-handle').props['aria-valuenow']).toBe(440);
        act(() => {
            findHost('project-left-sidebar-resize-handle').props.onDoubleClick();
        });
        expect(findHost('project-left-sidebar-resize-handle').props['aria-valuenow']).toBe(282);

        // 4) Create project inserts optimistically and unlocks `···` immediately even while onRefresh() is still pending
        let lastNav: any = null;
        const onNavigateCapture = vi.fn(patch => { lastNav = patch; });
        renderWorkspace({
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: 't1',
            selectedConversationId: undefined,
            onRefresh: pendingRefresh,
            onNavigate: onNavigateCapture,
        });
        await act(async () => {});
        act(() => findHost('tree-create-project').props.onPress());
        act(() => findHost('goal-form-title-input').props.onChangeText('Fresh Project'));
        await act(async () => {
            await findHost('goal-form-submit').props.onPress();
        });
        expect(mock.updateLibraryItem).toHaveBeenCalledWith('m1', 'project', '/p-new', expect.objectContaining({ favorite: true }), expect.any(String));
        expect(lastNav).toEqual(expect.objectContaining({ project: '/p-new', feature: '/p-new' }));
        // Simulate router applying onNavigate while onRefresh() is STILL unresolved
        renderWorkspace({
            selectedProjectPath: lastNav.project,
            selectedFeaturePath: lastNav.feature,
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            onRefresh: pendingRefresh,
            onNavigate: onNavigateCapture,
        });
        await act(async () => {});
        expect(findHostAll('tree-project-row-/p-new')).toHaveLength(1);
        expect(findHost('tree-project-menu-/p-new').props.disabled).toBe(false);
        expect(pendingRefresh).toHaveBeenCalledTimes(1);

        // 4b) Create task inserts optimistically into /p-new and unlocks its `···` immediately while refreshFeature is still pending
        let resolveNewBoard!: (val: ProjectBoardData) => void;
        mock.loadProjectGoalBoard = vi.fn((_m: string, fp: string) =>
            fp === '/p-new'
                ? new Promise<ProjectBoardData>(resolve => { resolveNewBoard = resolve; })
                : Promise.resolve(mock.boardsByFeature[fp] ?? board1),
        );
        mock.createGoalItem.mockResolvedValueOnce({
            success: true,
            kind: 'task',
            path: '/p-new/tasks/01-opt',
            projectPath: '/p-new',
            featurePath: '/p-new',
            taskId: 'task-opt-1',
            title: 'Instant Optimistic Task',
        });
        act(() => findHost('tree-project-menu-/p-new').props.onPress({}));
        act(() => findHost('menu-action-new-task').props.onPress());
        act(() => findHost('goal-form-title-input').props.onChangeText('Instant Optimistic Task'));
        await act(async () => {
            await findHost('goal-form-submit').props.onPress();
        });
        expect(findHostAll('tree-task-task-opt-1')).toHaveLength(1);
        expect(findHost('tree-task-menu-task-opt-1').props.disabled).toBe(false);
        // Forced refresh after create must pass a salted readVersion so it bypasses pre-create dedup
        expect(mock.loadProjectGoalBoard).toHaveBeenCalledWith('m1', '/p-new', expect.stringContaining(':force:'));
        // Stale cached selectedBoard from parent must NOT wipe the optimistic task before forced refresh resolves
        renderWorkspace({
            selectedProjectPath: '/p-new',
            selectedFeaturePath: '/p-new',
            selectedTaskId: 'task-opt-1',
            selectedConversationId: undefined,
            selectedBoard: {
                snapshot: { featurePath: '/p-new', title: 'Fresh Project', revision: 'r-stale', updatedAt: 500, warnings: [], tasks: [] },
                sessions: {},
            },
            onRefresh: pendingRefresh,
            onNavigate: onNavigateCapture,
        });
        await act(async () => {});
        expect(findHostAll('tree-task-task-opt-1')).toHaveLength(1);
        resolveNewBoard?.({
            snapshot: { featurePath: '/p-new', title: 'Fresh Project', revision: 'r-new', updatedAt: 2000, warnings: [], tasks: [] },
            sessions: {},
        });
        resolveRefresh();

        // 5) Deleting favorited project /p1 clears favorites for both /p1 and its descendant feature /p1/features/sub
        mock.updateLibraryItem.mockClear();
        act(() => findHost('tree-project-menu-/p1').props.onPress({}));
        act(() => findHost('menu-action-delete').props.onPress());
        await act(async () => {
            await findHost('goal-confirm-submit').props.onPress();
        });
        expect(mock.trashGoalItem).toHaveBeenCalledWith('m1', expect.objectContaining({ kind: 'project', targetPath: '/p1' }));
        expect(mock.updateLibraryItem).toHaveBeenCalledWith('m1', 'project', '/p1', { favorite: false, state: 'active' }, expect.any(String));
        expect(mock.updateLibraryItem).toHaveBeenCalledWith('m1', 'feature', '/p1/features/sub', { favorite: false, state: 'active' }, expect.any(String));
    });

    it('contains zero hardcoded hex colors in the new tree workspace components (theme token contract)', () => {
        const dir = path.dirname(fileURLToPath(import.meta.url));
        const files = [
            'ProjectTreeWorkspace.web.tsx',
            'ProjectActiveTreeSidebar.web.tsx',
            'ProjectLeftSidebarResizeHandle.web.tsx',
            'ProjectTreeManageDialogs.web.tsx',
            'ProjectStewardTemplateModal.tsx',
        ];
        const hexColorPattern = /#[0-9a-fA-F]{3,8}\b/;
        for (const file of files) {
            const content = fs.readFileSync(path.join(dir, file), 'utf8');
            expect(hexColorPattern.test(content), `${file} must not hardcode hex colors`).toBe(false);
        }
    });

    it('scrolls newly created top-level projects into the sidebar viewport without triggering RN-Web patched scrollTo(0), re-runs on boards update, and consumes immediately under active search', async () => {
        const { ProjectActiveTreeSidebar } = await import('./ProjectActiveTreeSidebar.web');
        let scrollTop = 0;
        let overflowEnabled = true;
        const rnWebPatchedScrollTo = vi.fn((opts: { x?: number; y?: number; animated?: boolean }) => {
            // Emulate react-native-web@0.21.2 ScrollView._setScrollNodeRef override: `{ top }` lacks `y` and resets scrollTop to 0!
            scrollTop = typeof opts?.y === 'number' ? opts.y : 0;
        });
        const nativeScroll = vi.fn((opts: { top?: number; behavior?: ScrollBehavior }) => {
            if (typeof opts?.top === 'number') scrollTop = opts.top;
        });
        const scrollNode = {
            get scrollHeight() { return overflowEnabled ? 2200 : 800; },
            clientHeight: 1000,
            get scrollTop() { return scrollTop; },
            set scrollTop(v: number) { scrollTop = v; },
            getBoundingClientRect: () => ({ top: 200, bottom: 1200, height: 1000 }),
            scrollTo: rnWebPatchedScrollTo,
            scroll: nativeScroll,
        };

        let rowMounted = false;
        let rowTopRelativeToContent = 2050;
        const targetTestID = 'tree-project-row-/Users/jacky/projects/全新顶层项目';
        const targetNode = {
            getAttribute: (name: string) => (name === 'data-testid' ? targetTestID : null),
            getBoundingClientRect: () => ({
                top: 200 + rowTopRelativeToContent - scrollTop,
                bottom: 200 + rowTopRelativeToContent - scrollTop + 36,
                height: 36,
            }),
            scrollIntoView: vi.fn(),
        };
        const rootNode = {
            querySelectorAll: () => (rowMounted ? [targetNode] : []),
        };

        const rafQueue: Array<() => void> = [];
        const origRaf = globalThis.requestAnimationFrame;
        const origCancelRaf = globalThis.cancelAnimationFrame;
        (globalThis as any).requestAnimationFrame = (cb: () => void) => {
            rafQueue.push(cb);
            return rafQueue.length;
        };
        (globalThis as any).cancelAnimationFrame = () => undefined;

        const onRevealHandled = vi.fn();
        const makeGroup = (projectPath: string, title: string) => ({
            projectPath,
            title,
            projectScope: {
                projectPath,
                featurePath: projectPath,
                projectTitle: title,
                title,
                isDirect: true,
                projectChatOnly: false,
                libraryKind: 'project' as const,
                pinned: true,
                archived: false,
                ephemeral: false,
            },
            features: [],
            pinned: true,
            showGoalTree: false,
            ephemeral: false,
        });
        const baseSidebarProps = (overrides: Record<string, any> = {}) => ({
            machineId: 'm1',
            projectGroups: [makeGroup('/p1', 'Existing')],
            totalProjectCount: 1,
            activeCount: 1,
            trashCount: 0,
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            expandedProjects: {},
            expandedFeatures: {},
            boards: {},
            loadingFeatures: {},
            errorsByFeature: {},
            globalSessionsByFeature: {},
            taskHistories: {},
            globalFailed: {},
            onRetryGlobal: vi.fn(),
            liveSessions: {},
            unreadSessions: new Set<string>(),
            connected: true,
            deletionRevision: 0,
            query: '',
            filter: 'all' as const,
            onQueryChange: vi.fn(),
            onFilterChange: vi.fn(),
            onToggleProject: vi.fn(),
            onToggleFeature: vi.fn(),
            onSelectGlobal: vi.fn(),
            onSelectTask: vi.fn(),
            onSelectSession: vi.fn(),
            onNewGlobalSession: vi.fn(),
            onNewTaskSession: vi.fn(),
            onExecuteTask: vi.fn(),
            onCreateProject: vi.fn(),
            onOpenProjectMenu: vi.fn(),
            onOpenFeatureMenu: vi.fn(),
            onOpenTaskMenu: vi.fn(),
            onOpenSessionMenu: vi.fn(),
            onOpenLibrary: vi.fn(),
            onOpenTrash: vi.fn(),
            onCollapse: vi.fn(),
            revealTarget: { testID: targetTestID, nonce: 1 },
            onRevealHandled,
            busy: false,
            offline: false,
            readOnly: false,
            surface: 'transparent',
            ...overrides,
        });

        let sidebarTree!: ReturnType<typeof TestRenderer.create>;
        try {
            // 1) Row is NOT in DOM yet when revealTarget arrives (e.g. waiting for catalog refresh):
            //    must NOT drop revealTarget prematurely.
            act(() => {
                sidebarTree = TestRenderer.create(
                    React.createElement(ProjectActiveTreeSidebar, baseSidebarProps()),
                    {
                        createNodeMock: (el: any) => {
                            if (el.props?.testID === 'project-active-tree-sidebar') return rootNode;
                            if (el.type === 'ScrollView') return { getScrollableNode: () => scrollNode };
                            return null;
                        },
                    },
                );
            });
            expect(onRevealHandled).not.toHaveBeenCalled();
            expect(scrollTop).toBe(0);
            expect(rnWebPatchedScrollTo).not.toHaveBeenCalled();

            // 2) Next render adds the created project to projectGroups -> must scroll container to center it
            //    without ever calling RN-Web's patched `scrollTo({ top })`.
            rowMounted = true;
            act(() => {
                sidebarTree.update(
                    React.createElement(
                        ProjectActiveTreeSidebar,
                        baseSidebarProps({
                            projectGroups: [
                                makeGroup('/p1', 'Existing'),
                                makeGroup('/Users/jacky/projects/全新顶层项目', '全新顶层项目'),
                            ],
                        }),
                    ),
                );
            });
            expect(rnWebPatchedScrollTo).not.toHaveBeenCalled();
            expect(scrollTop).toBeGreaterThan(900);

            // 3) Simulate modal unmount focus-restoration yanking scrollTop back to 0 before raf2 runs ->
            //    post-modal verification frame must restore scrollTop to keep the new project visible.
            scrollTop = 0;
            act(() => {
                while (rafQueue.length > 0) rafQueue.shift()?.();
            });
            expect(rnWebPatchedScrollTo).not.toHaveBeenCalled();
            expect(scrollTop).toBeGreaterThan(900);
            expect(onRevealHandled).toHaveBeenCalledWith(1);

            // 4) Non-overflowing scroll container must NOT fall through to el.scrollIntoView() (avoids scrolling outer ancestors).
            overflowEnabled = false;
            scrollTop = 0;
            targetNode.scrollIntoView.mockClear();
            onRevealHandled.mockClear();
            act(() => {
                sidebarTree.update(
                    React.createElement(
                        ProjectActiveTreeSidebar,
                        baseSidebarProps({
                            revealTarget: { testID: targetTestID, nonce: 2 },
                        }),
                    ),
                );
            });
            act(() => {
                while (rafQueue.length > 0) rafQueue.shift()?.();
            });
            expect(targetNode.scrollIntoView).not.toHaveBeenCalled();
            expect(onRevealHandled).toHaveBeenCalledWith(2);

            // 5) Delayed boards update must immediately trigger reveal for moved/created tasks without waiting 3.5s.
            overflowEnabled = true;
            rowMounted = false;
            scrollTop = 0;
            onRevealHandled.mockClear();
            act(() => {
                sidebarTree.update(
                    React.createElement(
                        ProjectActiveTreeSidebar,
                        baseSidebarProps({
                            revealTarget: { testID: targetTestID, nonce: 3 },
                        }),
                    ),
                );
            });
            expect(onRevealHandled).not.toHaveBeenCalled();
            rowMounted = true;
            act(() => {
                sidebarTree.update(
                    React.createElement(
                        ProjectActiveTreeSidebar,
                        baseSidebarProps({
                            boards: {
                                '/p1': {
                                    snapshot: { featurePath: '/p1', title: 'Existing', revision: 'r2', updatedAt: 2, warnings: [], tasks: [] },
                                    sessions: {},
                                },
                            },
                            revealTarget: { testID: targetTestID, nonce: 3 },
                        }),
                    ),
                );
            });
            act(() => {
                while (rafQueue.length > 0) rafQueue.shift()?.();
            });
            expect(scrollTop).toBeGreaterThan(900);
            expect(onRevealHandled).toHaveBeenCalledWith(3);

            // 6) When search query hides the target, revealTarget must be consumed immediately so
            //    clearing the query later never hijacks scroll.
            rowMounted = false;
            onRevealHandled.mockClear();
            act(() => {
                sidebarTree.update(
                    React.createElement(
                        ProjectActiveTreeSidebar,
                        baseSidebarProps({
                            query: 'no-match',
                            revealTarget: { testID: 'tree-project-row-/hidden', nonce: 4 },
                        }),
                    ),
                );
            });
            expect(onRevealHandled).toHaveBeenCalledWith(4);
            act(() => sidebarTree.unmount());
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            globalThis.cancelAnimationFrame = origCancelRaf;
        }
    });

    it('updates task status optimistically and avoids full-workspace onRefresh storms on task status save and task creation', async () => {
        const boardP1 = {
            snapshot: {
                featurePath: '/p1',
                title: 'P1',
                revision: 'r1',
                updatedAt: 1000,
                warnings: [],
                tasks: [
                    {
                        id: 't1',
                        code: 'TASK 01',
                        title: 'Existing Task',
                        status: 'pending' as const,
                        goal: 'Check status update',
                        indexPath: '/p1/tasks/01/index.md',
                        dependencies: [],
                        expectedDeliverables: [],
                        artifacts: [],
                        execution: { state: 'never' as const },
                    },
                ],
            },
            sessions: {},
        };
        const boardP2 = {
            snapshot: { featurePath: '/p2', title: 'P2', revision: 'r2', updatedAt: 1000, warnings: [], tasks: [] },
            sessions: {},
        };
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/p1', state: 'active', favorite: true, title: 'P1' },
            { machineId: 'm1', kind: 'project', projectPath: '/p2', state: 'active', favorite: true, title: 'P2' },
        ];
        let resolveP1Refresh: ((value: any) => void) | undefined;
        mock.loadProjectGoalBoard = vi.fn(async (_machineId: string, featurePath: string, readVersion?: string) => {
            if (featurePath === '/p1' && readVersion?.includes(':force:')) {
                return new Promise(resolve => { resolveP1Refresh = resolve; });
            }
            return featurePath === '/p1' ? boardP1 : boardP2;
        });
        mock.createGoalItem = vi.fn(async (_m: string, payload: any) => {
            if (payload.kind === 'task') {
                return { success: true, kind: 'task', path: '/p1/tasks/02-fast', projectPath: '/p1', featurePath: '/p1', taskId: 'GFT-fast0001', title: payload.title };
            }
            return { success: true, kind: 'project', path: '/p3', projectPath: '/p3', title: payload.title };
        });

        const onRefresh = vi.fn().mockResolvedValue(undefined);
        const onRefreshCatalog = vi.fn().mockResolvedValue(undefined);
        const onBoardUpdated = vi.fn();
        const twoProjects = [
            { projectPath: '/p1', title: 'P1', features: [], direct: { featurePath: '/p1', title: 'P1' } },
            { projectPath: '/p2', title: 'P2', features: [], direct: { featurePath: '/p2', title: 'P2' } },
        ];

        renderWorkspace({
            projects: twoProjects,
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: 't1',
            selectedConversationId: undefined,
            selectedBoard: boardP1,
            onRefresh,
            onRefreshCatalog,
            onBoardUpdated,
        });
        await act(async () => {});
        mock.loadProjectGoalBoard.mockClear();
        onBoardUpdated.mockClear();

        // 1) Task status save optimistically updates task status at 0ms while refreshFeature(/p1) is still pending,
        //    notifies onBoardUpdated, and never touches /p2 or full onRefresh/onRefreshCatalog.
        const progressEl = renderer.root.findByType('TaskProgressMock');
        expect(progressEl.props.task.status).toBe('pending');
        act(() => {
            progressEl.props.onSaved('review');
        });
        expect(renderer.root.findByType('TaskProgressMock').props.task.status).toBe('review');
        expect(onBoardUpdated).toHaveBeenCalledWith(
            '/p1',
            expect.objectContaining({
                snapshot: expect.objectContaining({
                    tasks: expect.arrayContaining([expect.objectContaining({ id: 't1', status: 'review' })]),
                }),
            }),
        );
        // A stale selectedBoard prop arriving later must NOT regress the fresher saved status!
        renderWorkspace({
            projects: twoProjects,
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: 't1',
            selectedConversationId: undefined,
            selectedBoard: { ...boardP1, snapshot: { ...boardP1.snapshot, updatedAt: 900 } },
            onRefresh,
            onRefreshCatalog,
            onBoardUpdated,
        });
        await act(async () => {});
        expect(renderer.root.findByType('TaskProgressMock').props.task.status).toBe('review');
        expect(onRefresh).not.toHaveBeenCalled();
        expect(onRefreshCatalog).not.toHaveBeenCalled();
        expect(mock.loadProjectGoalBoard).toHaveBeenCalledTimes(1);
        expect(mock.loadProjectGoalBoard).toHaveBeenCalledWith('m1', '/p1', expect.stringContaining(':force:'));
        await act(async () => {
            resolveP1Refresh?.({
                ...boardP1,
                snapshot: {
                    ...boardP1.snapshot,
                    revision: 'r1-updated',
                    tasks: [{ ...boardP1.snapshot.tasks[0], status: 'review' }],
                },
            });
        });

        // 2) Creating a task under /p1 only refreshes /p1 board — never triggers full catalog onRefresh/onRefreshCatalog or /p2.
        mock.loadProjectGoalBoard.mockClear();
        act(() => {
            renderer.root.findAll((n: any) => n.props?.testID === 'tree-project-menu-/p1')[0].props.onPress({});
        });
        act(() => {
            renderer.root.findAll((n: any) => n.props?.testID === 'menu-action-new-task')[0].props.onPress();
        });
        act(() => {
            renderer.root.findAll((n: any) => n.props?.testID === 'goal-form-title-input')[0].props.onChangeText('Fast Task');
        });
        await act(async () => {
            await renderer.root.findAll((n: any) => n.props?.testID === 'goal-form-submit')[0].props.onPress();
        });
        expect(onRefresh).not.toHaveBeenCalled();
        expect(onRefreshCatalog).not.toHaveBeenCalled();
        expect(mock.loadProjectGoalBoard).toHaveBeenCalledWith('m1', '/p1', expect.stringContaining(':force:'));
        expect(mock.loadProjectGoalBoard.mock.calls.some((call: any[]) => call[1] === '/p2')).toBe(false);

        // 3) Creating a top-level project uses targeted onRefreshCatalog instead of full scopeRefresh onRefresh.
        act(() => {
            renderer.root.findAll((n: any) => n.props?.testID === 'tree-create-project')[0].props.onPress();
        });
        act(() => {
            renderer.root.findAll((n: any) => n.props?.testID === 'goal-form-title-input')[0].props.onChangeText('Catalog Only Project');
        });
        await act(async () => {
            await renderer.root.findAll((n: any) => n.props?.testID === 'goal-form-submit')[0].props.onPress();
        });
        expect(onRefreshCatalog).toHaveBeenCalledTimes(1);
        expect(onRefresh).not.toHaveBeenCalled();
    });

    it('auto-loads bounded historical task sessions for expanded projects without a selected task, handles board errors in flat mode, re-opens toggled Goal boxes, and supports combined filter+query & theme opacity', async () => {
        // 1) Landing with selectedTaskId=undefined and empty liveSessions still auto-loads expanded /p1 historical task sessions,
        // while collapsed /p3 triggers zero task history RPCs.
        mock.sessions = {};
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/p1', favorite: true, state: 'active' },
            { machineId: 'm1', kind: 'project', projectPath: '/p2', favorite: true, state: 'active' },
            { machineId: 'm1', kind: 'project', projectPath: '/p3', favorite: true, state: 'active' },
        ];
        renderWorkspace({
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
        });
        await act(async () => {});
        await act(async () => {});

        expect(mock.loadProjectTaskHistory).toHaveBeenCalledWith('m1', '/p1', 't1', undefined, undefined, 'rev-1');
        expect(mock.loadProjectTaskHistory.mock.calls.some((c: any[]) => c[1] === '/p3')).toBe(false);
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-hist-1')).toHaveLength(1);

        // 2) Combining status filter (running) + search query surfaces matching flat-mode goal task (showGoalTree: false).
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-filter-running').props.onPress();
        });
        act(() => {
            renderer.root.findByProps({ testID: 'tree-search-input' }).props.onChangeText('Implement');
        });
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(1);

        // Reset filter/search and verify Goal box collapse -> toggle off -> toggle on reopens expanded.
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-filter-all').props.onPress();
            renderer.root.findByProps({ testID: 'tree-search-input' }).props.onChangeText('');
        });
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-menu-/p1').props.onPress({});
        });
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'menu-action-toggle-goal-tree').props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(1);

        // Collapse Goal box inside /p1
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-goals-toggle-/p1').props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(0);

        // Toggle showGoalTree OFF then back ON -> Goal box must open expanded again (not stuck collapsed).
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-menu-/p1').props.onPress({});
        });
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'menu-action-toggle-goal-tree').props.onPress();
        });
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-menu-/p1').props.onPress({});
        });
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'menu-action-toggle-goal-tree').props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(1);

        // 3) Moving a task into flat-mode /p2 automatically enables showGoalTree on /p2 so moved task stays visible.
        mock.moveGoalItem.mockResolvedValueOnce({ success: true, projectPath: '/p2', featurePath: '/p2', taskId: 't1' });
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-task-menu-t1').props.onPress({});
        });
        act(() => {
            renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'menu-action-move').props.onPress();
        });
        await act(async () => {
            await renderer.root.find((n: any) => n.type === 'Pressable' && n.props.testID === 'goal-form-submit').props.onPress();
        });
        expect(mock.libraryItems.some(item => item.projectPath === '/p2' && item.showGoalTree)).toBe(true);

        // 4) Board load error in flat mode surfaces retry action instead of false empty state.
        mock.loadProjectGoalBoard.mockImplementation(async (_m: string, fp: string) => {
            if (fp === '/p-err') throw new Error('board timeout');
            return mock.boardsByFeature[fp];
        });
        const errProject: GoalProject = {
            projectPath: '/p-err',
            title: 'Errored Project',
            direct: { featurePath: '/p-err', title: 'Errored Project', projectPath: '/p-err', projectTitle: 'Errored Project' },
            features: [],
        };
        mock.libraryItems = [{ machineId: 'm2', kind: 'project', projectPath: '/p-err', favorite: true, state: 'active' }];
        renderWorkspace({
            machineId: 'm2',
            projects: [errProject],
            selectedProjectPath: '/p-err',
            selectedFeaturePath: '/p-err',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
        });
        await act(async () => {});
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-project-board-retry-/p-err')).toHaveLength(1);
        const sidebarTexts = renderer.root
            .findByProps({ testID: 'project-active-tree-sidebar' })
            .findAllByType('Text')
            .map((n: any) => String(n.props.children ?? ''))
            .join(' ');
        expect(sidebarTexts).not.toContain('这个项目还没有会话');

        // 5) Searching a sub-feature title includes its task sessions in the project's flattened session list.
        const multiFeatProject: GoalProject = {
            projectPath: '/p-multi',
            title: 'Multi Project',
            features: [{ featurePath: '/p-multi/features/alpha', title: 'Alpha Engine', projectPath: '/p-multi', projectTitle: 'Multi Project' }],
        };
        const alphaTask: GoalTask = {
            ...task1,
            id: 't-alpha',
            code: 'TASK 01',
            title: 'Build parser',
            indexPath: '/p-multi/features/alpha/tasks/01-parser/index.md',
        };
        mock.boardsByFeature['/p-multi/features/alpha'] = {
            snapshot: { featurePath: '/p-multi/features/alpha', title: 'Alpha Engine', revision: 'r-a', updatedAt: 1000, warnings: [], tasks: [alphaTask] },
            sessions: {},
        };
        mock.sessions = {
            'sess-alpha-1': {
                id: 'sess-alpha-1',
                active: true,
                thinking: false,
                updatedAt: 900,
                seq: 1,
                metadata: { machineId: 'm3', path: '/p-multi/features/alpha/tasks/01-parser', summary: { text: 'Parser chat' }, goalBoard: { featurePath: '/p-multi/features/alpha', taskId: 't-alpha' } },
            },
        };
        mock.libraryItems = [{ machineId: 'm3', kind: 'project', projectPath: '/p-multi', favorite: true, state: 'active' }];
        renderWorkspace({
            machineId: 'm3',
            projects: [multiFeatProject],
            selectedProjectPath: '/p-multi',
            selectedFeaturePath: '/p-multi/features/alpha',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
        });
        await act(async () => {});
        act(() => {
            renderer.root.findByProps({ testID: 'tree-search-input' }).props.onChangeText('Alpha Engine');
        });
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-alpha-1')).toHaveLength(1);
        // Flat session status and timestamp must stay single-line non-shrinking while only contextLabel shrinks with ellipsis.
        const statusNode = renderer.root.findByProps({ testID: 'tree-session-status-sess-alpha-1' });
        const contextNode = renderer.root.findByProps({ testID: 'tree-session-context-sess-alpha-1' });
        const timeNode = renderer.root.findByProps({ testID: 'tree-session-time-sess-alpha-1' });
        expect(statusNode.props.numberOfLines).toBe(1);
        expect(statusNode.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ flexShrink: 0, whiteSpace: 'nowrap' })]));
        expect(contextNode.props.numberOfLines).toBe(1);
        expect(contextNode.props.style).toEqual(expect.objectContaining({ flexShrink: 1, minWidth: 0 }));
        expect(timeNode.props.numberOfLines).toBe(1);
        expect(timeNode.props.style).toEqual(expect.objectContaining({ flexShrink: 0, whiteSpace: 'nowrap' }));

        // 6) Real appThemes opacity contract: light (caramelLight) and non-default dark (ginghamDark) resolve valid rgba tints.
        const { appThemes } = await import('@/themePacks');
        const { multiplyColorOpacity } = await import('@/utils/colorOpacity');
        for (const themePack of [appThemes.caramelLight, appThemes.ginghamDark]) {
            for (const alpha of [0.06, 0.12, 0.14, 0.16, 0.28]) {
                const resolved = multiplyColorOpacity(themePack.colors.textLink, alpha);
                expect(resolved).toMatch(/^rgba\(\d+,\s*\d+,\s*\d+,\s*[\d.]+\)$/);
            }
        }
    });

    it('shows parent project in sub-feature breadcrumb, searches unpinned projects/tasks/GFT/child sessions across sidebar & Manage Workspace modal, and filters matched pinned child sessions', async () => {
        const now = Date.now();
        const pinnedProject: GoalProject = {
            projectPath: '/projects/p-pinned',
            title: 'Pinned Main',
            direct: { featurePath: '/projects/p-pinned', title: 'Pinned Main', projectPath: '/projects/p-pinned', projectTitle: 'Pinned Main' },
            features: [],
        };
        const unpinnedSkillsProject: GoalProject = {
            projectPath: '/projects/jacky-skills',
            title: 'jacky-skills',
            features: [
                {
                    featurePath: '/projects/jacky-skills/features/image-effect-exploration',
                    title: '图片效果探索',
                    projectPath: '/projects/jacky-skills',
                    projectTitle: 'jacky-skills',
                },
            ],
        };
        mock.boardsByFeature['/projects/p-pinned'] = {
            snapshot: {
                featurePath: '/projects/p-pinned',
                title: 'Pinned Main',
                revision: 'rp-1',
                updatedAt: now,
                warnings: [],
                tasks: [{ ...task1, id: 'GFT-pin00001', title: 'Pinned Task', indexPath: '/projects/p-pinned/tasks/01/index.md' }],
            },
            sessions: {},
        };
        mock.machines = {
            m1: { id: 'm1', active: true, metadata: { goalAssociations: 1 } },
        };
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/projects/p-pinned', favorite: true, state: 'active', title: 'Pinned Main' },
            { machineId: 'm1', kind: 'project', projectPath: '/projects/jacky-skills', favorite: false, hiddenFromWorkspace: true, state: 'active', title: 'jacky-skills' },
        ];
        mock.sessions = {
            'sess-pin-parent': {
                id: 'sess-pin-parent',
                active: true,
                thinking: false,
                updatedAt: now - 200,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/p-pinned/tasks/01',
                    goalBoard: { featurePath: '/projects/p-pinned', taskId: 'GFT-pin00001' },
                    summary: { text: '置顶父会话' },
                    delegationV2: {
                        tasks: [
                            { id: 'dp-1', parentSessionId: 'sess-pin-parent', childSessionId: 'child-pin-match', title: '专项审校子会话', status: 'completed', agent: 'codex', updatedAt: now - 100 },
                            { id: 'dp-2', parentSessionId: 'sess-pin-parent', childSessionId: 'child-pin-other', title: '无关旁支子会话', status: 'completed', agent: 'antigravity', updatedAt: now - 120 },
                        ],
                    },
                },
            },
            'child-pin-match': {
                id: 'child-pin-match',
                active: false,
                thinking: false,
                updatedAt: now - 100,
                seq: 2,
                metadata: { machineId: 'm1', path: '/repos/wt-a', parentSessionId: 'sess-pin-parent', linkedChildSession: true, summary: { text: '专项审校子会话' } },
            },
            'child-pin-other': {
                id: 'child-pin-other',
                active: false,
                thinking: false,
                updatedAt: now - 120,
                seq: 2,
                metadata: { machineId: 'm1', path: '/repos/wt-b', parentSessionId: 'sess-pin-parent', linkedChildSession: true, summary: { text: '无关旁支子会话' } },
            },
            'sess-unpinned-img': {
                id: 'sess-unpinned-img',
                active: true,
                thinking: false,
                updatedAt: now - 50,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/jacky-skills/features/image-effect-exploration/tasks/03',
                    goalBoard: {
                        featurePath: '/projects/jacky-skills/features/image-effect-exploration',
                        taskId: 'GFT-sf7e23ed',
                    },
                    summary: { text: '认可入口，分两阶段推进' },
                    delegationV2: {
                        tasks: [
                            { id: 'du-1', parentSessionId: 'sess-unpinned-img', childSessionId: 'child-unpinned-codex', title: 'Codex 审查：Image OPS 选路边界', status: 'running', agent: 'codex', updatedAt: now - 10 },
                        ],
                    },
                },
            },
            'child-unpinned-codex': {
                id: 'child-unpinned-codex',
                active: true,
                thinking: true,
                updatedAt: now - 10,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/repos/wt-img',
                    flavor: 'codex',
                    parentSessionId: 'sess-unpinned-img',
                    linkedChildSession: true,
                    summary: { text: 'Codex 审查：Image OPS 选路边界' },
                },
            },
        };
        const catalogTaskItem = {
            kind: 'task' as const,
            projectPath: '/projects/jacky-skills',
            featurePath: '/projects/jacky-skills/features/image-effect-exploration',
            taskId: 'GFT-sf7e23ed',
            title: '03 · Image OPS 讨论',
            projectTitle: 'jacky-skills',
            featureTitle: '图片效果探索',
        };
        const catalogFeatureItem = {
            kind: 'feature' as const,
            projectPath: '/projects/jacky-skills',
            featurePath: '/projects/jacky-skills/features/image-effect-exploration',
            title: '图片效果探索',
            projectTitle: 'jacky-skills',
            featureTitle: '图片效果探索',
        };
        mock.loadGoalAssociationCatalog = vi.fn(async (_machineId: string, input: { query?: string }) => {
            const q = (input.query ?? '').toLowerCase();
            const items = [catalogFeatureItem, catalogTaskItem].filter(item =>
                `${item.title} ${item.projectTitle} ${item.featureTitle ?? ''} ${'taskId' in item ? item.taskId : ''}`.toLowerCase().includes(q),
            );
            return { success: true, items, revision: 'cat-2', complete: true, warnings: [] };
        });

        const onNavigate = vi.fn();
        const onOpenSession = vi.fn();
        const onLibraryOpenChange = vi.fn();
        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props?.testID === testID);
        const findHost = (testID: string) => {
            const matches = findHostAll(testID);
            expect(matches.length, `expected host with testID=${testID}`).toBeGreaterThan(0);
            return matches[0];
        };

        // 1) Direct project breadcrumb omits duplicate parent project pill; idle state renders zero external search section.
        renderWorkspace({
            projects: [pinnedProject, unpinnedSkillsProject],
            selectedProjectPath: '/projects/p-pinned',
            selectedFeaturePath: '/projects/p-pinned',
            selectedTaskId: 'GFT-pin00001',
            selectedConversationId: 'sess-pin-parent',
            onNavigate,
            onOpenSession,
            onLibraryOpenChange,
        });
        await act(async () => {});
        expect(findHostAll('tree-crumb-project')).toHaveLength(0);
        expect(findHostAll('tree-external-search-section')).toHaveLength(0);

        // 2) Searching a pinned child session expands ONLY the matched child and hides unrelated sibling.
        act(() => findHost('tree-search-input').props.onChangeText('专项审校子会话'));
        expect(findHostAll('tree-session-child-session:child-pin-match')).toHaveLength(1);
        expect(findHostAll('tree-session-child-session:child-pin-other')).toHaveLength(0);

        // 3) Searching "Image OPS" across unpinned projects triggers debounced catalog RPC and surfaces task + session + child session hits.
        vi.useFakeTimers();
        try {
            act(() => findHost('tree-search-input').props.onChangeText('Image OPS'));
            await act(async () => {
                vi.advanceTimersByTime(160);
            });
            await act(async () => {});
        } finally {
            vi.useRealTimers();
        }
        expect(mock.loadGoalAssociationCatalog).toHaveBeenCalledWith('m1', { query: 'Image OPS', limit: 80 });
        expect(findHostAll('tree-external-search-section')).toHaveLength(1);
        expect(findHostAll('tree-external-hit-task:/projects/jacky-skills/features/image-effect-exploration:GFT-sf7e23ed')).toHaveLength(1);
        expect(findHostAll('tree-external-hit-session:sess-unpinned-img')).toHaveLength(1);
        expect(findHostAll('tree-external-hit-child:child-unpinned-codex')).toHaveLength(1);

        // Clicking the worktree child session opens it directly via onOpenSession.
        act(() => findHost('tree-external-hit-child:child-unpinned-codex').props.onPress());
        expect(onOpenSession).toHaveBeenCalledWith('child-unpinned-codex');

        // Clicking the unpinned task hit jumps directly to its project/feature/task and immediately picks its live session.
        act(() => findHost('tree-external-hit-task:/projects/jacky-skills/features/image-effect-exploration:GFT-sf7e23ed').props.onPress());
        expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({
            project: '/projects/jacky-skills',
            feature: '/projects/jacky-skills/features/image-effect-exploration',
            task: 'GFT-sf7e23ed',
            conversation: 'sess-unpinned-img',
        }));

        // 4) Sub-feature breadcrumb displays parent project pill ("jacky-skills") before sub-feature ("图片效果探索"); clicking it does not navigate away from chat.
        onNavigate.mockClear();
        renderWorkspace({
            projects: [pinnedProject, unpinnedSkillsProject],
            selectedProjectPath: '/projects/jacky-skills',
            selectedFeaturePath: '/projects/jacky-skills/features/image-effect-exploration',
            selectedTaskId: 'GFT-sf7e23ed',
            selectedConversationId: 'sess-unpinned-img',
            onNavigate,
            onOpenSession,
            onLibraryOpenChange,
        });
        await act(async () => {});
        expect(findHostAll('tree-crumb-project')).toHaveLength(1);
        expect(findHost('tree-crumb-project').findAllByType('Text').map((n: any) => n.props.children).join('')).toBe('jacky-skills');
        expect(findHost('tree-crumb-feature').props.children).toBe('图片效果探索');
        act(() => findHost('tree-crumb-project').props.onPress());
        expect(onNavigate).not.toHaveBeenCalled();

        // 5) Manage Workspace modal searches subprojects & GFT tasks across both "全部项目" and "已移出", and jumps directly on submatch click.
        renderWorkspace({
            projects: [pinnedProject, unpinnedSkillsProject],
            selectedProjectPath: '/projects/p-pinned',
            selectedFeaturePath: '/projects/p-pinned',
            libraryOpen: true,
            onNavigate,
            onOpenSession,
            onLibraryOpenChange,
        });
        await act(async () => {});
        vi.useFakeTimers();
        try {
            act(() => findHost('library-tab-hidden').props.onPress());
            act(() => findHost('library-modal-search').props.onChangeText('GFT-sf7e23ed'));
            await act(async () => {
                vi.advanceTimersByTime(160);
            });
            await act(async () => {});
        } finally {
            vi.useRealTimers();
        }
        expect(findHostAll('library-modal-item-/projects/jacky-skills')).toHaveLength(1);
        const subMatchId = 'library-modal-submatch-task:/projects/jacky-skills/features/image-effect-exploration:GFT-sf7e23ed';
        expect(findHostAll(subMatchId)).toHaveLength(1);
        act(() => findHost(subMatchId).props.onPress());
        expect(onLibraryOpenChange).toHaveBeenCalledWith(false);
        expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({
            project: '/projects/jacky-skills',
            feature: '/projects/jacky-skills/features/image-effect-exploration',
            task: 'GFT-sf7e23ed',
        }));

        // 6) Stale async catalog response arriving after query changes or clears is discarded cleanly.
        let resolveStale!: (value: any) => void;
        mock.loadGoalAssociationCatalog = vi.fn(() => new Promise(resolve => { resolveStale = resolve; }));
        renderWorkspace({
            projects: [pinnedProject, unpinnedSkillsProject],
            selectedProjectPath: '/projects/p-pinned',
            selectedFeaturePath: '/projects/p-pinned',
            libraryOpen: false,
            onNavigate,
            onOpenSession,
            onLibraryOpenChange,
        });
        await act(async () => {});
        vi.useFakeTimers();
        try {
            act(() => findHost('tree-search-input').props.onChangeText('GFT-sf7e23ed'));
            await act(async () => {
                vi.advanceTimersByTime(160);
            });
            // Clear search before the in-flight RPC settles.
            act(() => findHost('tree-search-input').props.onChangeText(''));
            await act(async () => {
                resolveStale({ success: true, items: [catalogTaskItem], revision: 'cat-stale', complete: true, warnings: [] });
            });
        } finally {
            vi.useRealTimers();
        }
        expect(findHostAll('tree-external-search-section')).toHaveLength(0);
    });

    it('handles out-of-order catalog queries, offline/unsupported fallback, ensureTaskHistory filtering/pre-board-load acceptance, dirty-steward cancel, and compound query+status filtering', async () => {
        const now = Date.now();
        const pinnedProject: GoalProject = {
            projectPath: '/projects/p-main',
            title: 'Pinned Main',
            direct: { featurePath: '/projects/p-main', title: 'Pinned Main', projectPath: '/projects/p-main', projectTitle: 'Pinned Main' },
            features: [],
        };
        const hiddenProject: GoalProject = {
            projectPath: '/projects/p-lab',
            title: 'Lab Workspace',
            features: [
                {
                    featurePath: '/projects/p-lab/features/vision-lab',
                    title: 'Vision Exploration',
                    projectPath: '/projects/p-lab',
                    projectTitle: 'Lab Workspace',
                },
            ],
        };
        mock.boardsByFeature['/projects/p-main'] = {
            snapshot: {
                featurePath: '/projects/p-main',
                title: 'Pinned Main',
                revision: 'r-main',
                updatedAt: now,
                warnings: [],
                tasks: [{ ...task1, id: 'GFT-main0001', title: 'Main Task', indexPath: '/projects/p-main/tasks/01/index.md' }],
            },
            sessions: {},
        };
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/projects/p-main', favorite: true, state: 'active', title: 'Pinned Main' },
            { machineId: 'm1', kind: 'project', projectPath: '/projects/p-lab', favorite: false, hiddenFromWorkspace: true, state: 'active', title: 'Lab Workspace' },
        ];
        mock.machines = {
            m1: { id: 'm1', active: true, metadata: { goalAssociations: 1 } },
            m2: { id: 'm2', active: true, metadata: { goalAssociations: 1 } },
        };
        mock.sessions = {
            'sess-main-parent': {
                id: 'sess-main-parent',
                active: false,
                thinking: false,
                updatedAt: now - 200,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/p-main/tasks/01',
                    goalBoard: { featurePath: '/projects/p-main', taskId: 'GFT-main0001' },
                    summary: { text: '主会话父节点' },
                    delegationV2: {
                        tasks: [
                            { id: 'd-done', parentSessionId: 'sess-main-parent', childSessionId: 'child-audit-done', title: 'Audit Done Child', status: 'completed', agent: 'codex', updatedAt: now - 80 },
                            { id: 'd-run', parentSessionId: 'sess-main-parent', childSessionId: 'child-other-run', title: 'Unrelated Running Child', status: 'running', agent: 'antigravity', updatedAt: now - 40 },
                        ],
                    },
                },
            },
            'child-audit-done': {
                id: 'child-audit-done',
                active: false,
                thinking: false,
                updatedAt: now - 80,
                seq: 2,
                metadata: { machineId: 'm1', path: '/repos/wt-1', parentSessionId: 'sess-main-parent', linkedChildSession: true, summary: { text: 'Audit Done Child' } },
            },
            'child-other-run': {
                id: 'child-other-run',
                active: true,
                thinking: true,
                updatedAt: now - 40,
                seq: 2,
                metadata: { machineId: 'm1', path: '/repos/wt-2', parentSessionId: 'sess-main-parent', linkedChildSession: true, summary: { text: 'Unrelated Running Child' } },
            },
        };

        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props?.testID === testID);
        const findHost = (testID: string) => {
            const matches = findHostAll(testID);
            expect(matches.length, `expected host with testID=${testID}`).toBeGreaterThan(0);
            return matches[0];
        };

        // 1) Compound query + status filter on pinned parent: completed child matching "Audit" + running child "Unrelated" must NOT leak parent or unrelated child under filter=running.
        const onNavigate = vi.fn();
        renderWorkspace({
            projects: [pinnedProject, hiddenProject],
            selectedProjectPath: '/projects/p-main',
            selectedFeaturePath: '/projects/p-main',
            selectedTaskId: 'GFT-main0001',
            selectedConversationId: 'sess-main-parent',
            onNavigate,
        });
        await act(async () => {});
        act(() => {
            findHost('tree-filter-running').props.onPress();
            findHost('tree-search-input').props.onChangeText('Audit');
        });
        expect(findHostAll('tree-session-sess-main-parent')).toHaveLength(0);
        expect(findHostAll('tree-session-child-session:child-other-run')).toHaveLength(0);
        act(() => {
            findHost('tree-filter-all').props.onPress();
            findHost('tree-search-input').props.onChangeText('');
        });

        // 2) Slow query A resolving after fast query B does NOT overwrite query B's results.
        let resolveQueryA!: (value: any) => void;
        let resolveQueryB!: (value: any) => void;
        const hitA = {
            kind: 'task' as const,
            projectPath: '/projects/p-lab',
            featurePath: '/projects/p-lab/features/vision-lab',
            taskId: 'GFT-alpha001',
            title: 'Alpha Task',
            projectTitle: 'Lab Workspace',
            featureTitle: 'Vision Exploration',
        };
        const hitB = {
            kind: 'task' as const,
            projectPath: '/projects/p-lab',
            featurePath: '/projects/p-lab/features/vision-lab',
            taskId: 'GFT-beta0002',
            title: 'Beta Task',
            projectTitle: 'Lab Workspace',
            featureTitle: 'Vision Exploration',
        };
        mock.loadGoalAssociationCatalog = vi.fn((_m: string, input: { query?: string }) => {
            if (input.query === 'Alpha') return new Promise(resolve => { resolveQueryA = resolve; });
            return new Promise(resolve => { resolveQueryB = resolve; });
        });
        vi.useFakeTimers();
        try {
            act(() => findHost('tree-search-input').props.onChangeText('Alpha'));
            await act(async () => { vi.advanceTimersByTime(160); });
            act(() => findHost('tree-search-input').props.onChangeText('Beta'));
            await act(async () => { vi.advanceTimersByTime(160); });
            await act(async () => {
                resolveQueryB({ success: true, items: [hitB], revision: 'cat-b', complete: true, warnings: [] });
            });
            await act(async () => {
                resolveQueryA({ success: true, items: [hitA], revision: 'cat-a', complete: true, warnings: [] });
            });
        } finally {
            vi.useRealTimers();
        }
        expect(findHostAll('tree-external-hit-task:/projects/p-lab/features/vision-lab:GFT-beta0002')).toHaveLength(1);
        expect(findHostAll('tree-external-hit-task:/projects/p-lab/features/vision-lab:GFT-alpha001')).toHaveLength(0);

        // 3) Unsupported daemon (goalAssociations !== 1) & RPC rejection degrade to client-side search with no stuck spinner.
        mock.machines = { m1: { id: 'm1', active: true, metadata: { goalAssociations: 0 } } };
        mock.loadGoalAssociationCatalog = vi.fn().mockRejectedValue(new Error('rpc failed'));
        renderWorkspace({
            projects: [pinnedProject, hiddenProject],
            selectedProjectPath: '/projects/p-main',
            selectedFeaturePath: '/projects/p-main',
            onNavigate,
        });
        await act(async () => {});
        act(() => findHost('tree-search-input').props.onChangeText('Vision Exploration'));
        expect(mock.loadGoalAssociationCatalog).not.toHaveBeenCalled();
        expect(findHostAll('tree-external-hit-feature:/projects/p-lab/features/vision-lab')).toHaveLength(1);
        const externalSectionSpinners = renderer.root
            .findByProps({ testID: 'tree-external-search-section' })
            .findAllByType('Spinner');
        expect(externalSectionSpinners).toHaveLength(0);

        // 4) handleSelectGoalTarget: dirty-steward cancel blocks navigation & skips ensureTaskHistory; confirm runs ensureTaskHistory, filters out deleted/archived/linked-child rows, and pre-board-load accepts the directory-matched historical session without sessionUnavailable.
        mock.machines = {
            m1: { id: 'm1', active: true, metadata: { goalAssociations: 1 } },
            m2: { id: 'm2', active: true, metadata: { goalAssociations: 1 } },
        };
        mock.loadGoalAssociationCatalog = vi.fn().mockResolvedValue({
            success: true,
            items: [hitB],
            revision: 'cat-c',
            complete: true,
            warnings: [],
        });
        mock.deletedSessionIds.add('sess-deleted');
        mock.sessions = {
            ...mock.sessions,
            'sess-archived': {
                id: 'sess-archived',
                active: false,
                thinking: false,
                updatedAt: now - 1,
                metadata: { machineId: 'm1', path: '/projects/p-lab/features/vision-lab/tasks/02', lifecycleState: 'archived', summary: { text: 'Archived' } },
            },
            'sess-linked-child': {
                id: 'sess-linked-child',
                active: true,
                thinking: false,
                updatedAt: now - 2,
                metadata: { machineId: 'm1', path: '/projects/p-lab/features/vision-lab/tasks/02', parentSessionId: 'sess-dir-valid', linkedChildSession: true, summary: { text: 'Child' } },
            },
            'sess-dir-valid': {
                id: 'sess-dir-valid',
                active: false,
                thinking: false,
                updatedAt: now - 3,
                seq: 2,
                // Intentionally no metadata.goalBoard to exercise pre-board-load directory-matched history verification.
                metadata: { machineId: 'm1', path: '/projects/p-lab/features/vision-lab/tasks/02', summary: { text: '目录匹配历史会话' } },
            },
        };
        mock.taskHistoryByKey['/projects/p-lab/features/vision-lab::GFT-beta0002'] = [
            { sessionId: 'sess-deleted', title: 'Deleted', directory: '/projects/p-lab/features/vision-lab/tasks/02', updatedAt: now, executed: true },
            { sessionId: 'sess-archived', title: 'Archived', directory: '/projects/p-lab/features/vision-lab/tasks/02', updatedAt: now - 1, executed: true, lifecycleState: 'archived' },
            { sessionId: 'sess-linked-child', title: 'Linked Child', directory: '/projects/p-lab/features/vision-lab/tasks/02', updatedAt: now - 2, executed: true },
            { sessionId: 'sess-dir-valid', title: '目录匹配历史会话', directory: '/projects/p-lab/features/vision-lab/tasks/02', updatedAt: now - 3, executed: true },
        ];
        // Hold board fetch unresolved for vision-lab to test pre-board-load acceptance.
        mock.loadProjectGoalBoard = vi.fn((_m: string, fp: string) => {
            if (fp === '/projects/p-lab/features/vision-lab') return new Promise(() => {});
            return Promise.resolve(mock.boardsByFeature[fp]);
        });
        const dirtyRef = { current: true };
        mock.modalConfirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        onNavigate.mockClear();
        mock.loadProjectTaskHistory.mockClear();

        renderWorkspace({
            projects: [pinnedProject, hiddenProject],
            selectedProjectPath: '/projects/p-main',
            selectedFeaturePath: '/projects/p-main',
            selectedTaskId: 'GFT-main0001',
            selectedConversationId: 'sess-main-parent',
            stewardPanelDirtyRef: dirtyRef,
            onNavigate,
        });
        await act(async () => {});
        vi.useFakeTimers();
        try {
            act(() => findHost('tree-search-input').props.onChangeText('GFT-beta0002'));
            await act(async () => { vi.advanceTimersByTime(160); });
            await act(async () => {});
        } finally {
            vi.useRealTimers();
        }
        const taskHitId = 'tree-external-hit-task:/projects/p-lab/features/vision-lab:GFT-beta0002';
        expect(findHostAll(taskHitId)).toHaveLength(1);

        // First click: dirty-steward confirm cancelled -> no navigation, no ensureTaskHistory call.
        await act(async () => {
            findHost(taskHitId).props.onPress();
        });
        expect(mock.modalConfirm).toHaveBeenCalledTimes(1);
        expect(onNavigate).not.toHaveBeenCalled();
        expect(mock.loadProjectTaskHistory).not.toHaveBeenCalled();

        // Second click: dirty-steward confirmed -> navigates to task, fetches history, filters invalid entries, and selects sess-dir-valid.
        await act(async () => {
            findHost(taskHitId).props.onPress();
        });
        await act(async () => {});
        expect(onNavigate).toHaveBeenLastCalledWith(expect.objectContaining({
            project: '/projects/p-lab',
            feature: '/projects/p-lab/features/vision-lab',
            task: 'GFT-beta0002',
            conversation: 'sess-dir-valid',
        }));

        // Render target route while board is still unresolved -> pre-board-load must verify sess-dir-valid via taskHistories and mount SessionViewMock (NOT sessionUnavailable).
        renderWorkspace({
            projects: [pinnedProject, hiddenProject],
            selectedProjectPath: '/projects/p-lab',
            selectedFeaturePath: '/projects/p-lab/features/vision-lab',
            selectedTaskId: 'GFT-beta0002',
            selectedConversationId: 'sess-dir-valid',
            selectedBoard: null,
            stewardPanelDirtyRef: dirtyRef,
            onNavigate,
        });
        await act(async () => {});
        expect(renderer.root.findByType('SessionViewMock').props.id).toBe('sess-dir-valid');
        expect(findHostAll('project-conversation-loading')).toHaveLength(0);

        // 5) Switching machine while Manage Workspace modal is open drops previous machine's stale catalog hits.
        let resolveM1Modal!: (val: any) => void;
        let resolveM2Modal!: (val: any) => void;
        mock.loadGoalAssociationCatalog = vi.fn((mid: string) => {
            if (mid === 'm1') return new Promise(resolve => { resolveM1Modal = resolve; });
            return new Promise(resolve => { resolveM2Modal = resolve; });
        });
        renderWorkspace({
            machineId: 'm1',
            projects: [pinnedProject, hiddenProject],
            libraryOpen: true,
            onNavigate,
        });
        await act(async () => {});
        vi.useFakeTimers();
        try {
            act(() => findHost('library-modal-search').props.onChangeText('Beta'));
            await act(async () => { vi.advanceTimersByTime(160); });
            await act(async () => {
                resolveM1Modal({ success: true, items: [hitB], revision: 'cat-m1', complete: true, warnings: [] });
            });
            expect(findHostAll('library-modal-submatch-task:/projects/p-lab/features/vision-lab:GFT-beta0002')).toHaveLength(1);
            // Switch machine to m2 while modal stays open -> m1 submatch clears immediately before m2 settles.
            renderWorkspace({
                machineId: 'm2',
                projects: [pinnedProject, hiddenProject],
                libraryOpen: true,
                onNavigate,
            });
            await act(async () => { vi.advanceTimersByTime(160); });
            expect(findHostAll('library-modal-submatch-task:/projects/p-lab/features/vision-lab:GFT-beta0002')).toHaveLength(0);
            await act(async () => {
                resolveM2Modal({ success: true, items: [], revision: 'cat-m2', complete: true, warnings: [] });
            });
        } finally {
            vi.useRealTimers();
        }
        expect(findHostAll('library-modal-submatch-task:/projects/p-lab/features/vision-lab:GFT-beta0002')).toHaveLength(0);
    });

    it('deduplicates same-project child sessions from top-level flat list while keeping nested rendering, search, filters, and workspace navigation intact', async () => {
        mock.projectSessionMatchesTask.mockImplementation((metadata: any, machineId: string, featurePath: string, taskId: string, directory: string) => {
            if (!metadata || metadata.machineId !== machineId) return false;
            if (metadata.goalBoard) return metadata.goalBoard.taskId === taskId && metadata.goalBoard.featurePath === featurePath;
            const normalize = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
            return typeof metadata.path === 'string' && normalize(metadata.path) === normalize(directory);
        });
        const now = Date.now();
        mock.sessions = {
            'parent-ops': {
                id: 'parent-ops',
                active: true,
                thinking: false,
                updatedAt: now - 2000,
                seq: 3,
                metadata: {
                    machineId: 'm1',
                    path: '/p1/tasks/01-tree',
                    flavor: 'codex',
                    summary: { text: 'Image OPS 正式同设备父会话' },
                    goalBoard: { featurePath: '/p1', taskId: 't1' },
                    delegationV2: {
                        tasks: [
                            {
                                id: 'dt-ops-child',
                                parentSessionId: 'parent-ops',
                                childSessionId: 'child-ops',
                                title: '请结合各条所选原文逐条回答',
                                status: 'running',
                                agent: 'antigravity',
                                updatedAt: now,
                            },
                            {
                                id: 'dt-board-only-child',
                                parentSessionId: 'parent-ops',
                                childSessionId: 'child-board-only',
                                title: '仅任务历史关联子会话',
                                status: 'idle',
                                agent: 'codex',
                                updatedAt: now - 3000,
                            },
                        ],
                    },
                },
                agentState: {
                    requests: {
                        'req-parent': { tool: 'bash', arguments: {}, createdAt: now - 1500 },
                    },
                },
            },
            'child-ops': {
                id: 'child-ops',
                active: true,
                thinking: true,
                updatedAt: now,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/p1/tasks/01-tree',
                    flavor: 'antigravity',
                    parentSessionId: 'parent-ops',
                    linkedChildSession: true,
                    goalBoard: { featurePath: '/p1', taskId: 't1' },
                    summary: { text: '请结合各条所选原文逐条回答' },
                },
                agentState: {},
            },
            'child-board-only': {
                id: 'child-board-only',
                active: true,
                thinking: false,
                updatedAt: now - 3000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/p1',
                    flavor: 'codex',
                    parentSessionId: 'parent-ops',
                    linkedChildSession: true,
                    summary: { text: '仅任务历史关联子会话' },
                },
                agentState: {},
            },
            'done-ops': {
                id: 'done-ops',
                active: true,
                thinking: false,
                updatedAt: now - 1000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/p1/tasks/01-tree',
                    flavor: 'claude',
                    goalBoard: { featurePath: '/p1', taskId: 't1' },
                    summary: { text: '认可入口分两阶段' },
                },
                agentState: {},
            },
        };

        mock.boardsByFeature = {
            ...mock.boardsByFeature,
            '/p1': {
                ...mock.boardsByFeature['/p1'],
                sessions: {
                    t1: [
                        { sessionId: 'parent-ops', title: 'Image OPS 正式同设备父会话', directory: '/p1/tasks/01-tree', updatedAt: now - 2000, executed: true },
                        { sessionId: 'child-ops', title: '请结合各条所选原文逐条回答', directory: '/p1/tasks/01-tree', updatedAt: now, executed: true },
                        { sessionId: 'child-board-only', title: '仅任务历史关联子会话', directory: '/repos/worktree-board-only', updatedAt: now - 3000, executed: true },
                        { sessionId: 'done-ops', title: '认可入口分两阶段', directory: '/p1/tasks/01-tree', updatedAt: now - 1000, executed: true },
                    ],
                },
            },
        };

        const onNavigate = vi.fn();
        const onOpenSession = vi.fn();
        renderWorkspace({
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            onNavigate,
            onOpenSession,
        });
        await act(async () => {});

        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props?.testID === testID);
        const findHost = (testID: string) => {
            const matches = findHostAll(testID);
            expect(matches.length, `expected host with testID=${testID}`).toBeGreaterThan(0);
            return matches[0];
        };

        // 1) Same-project children must NOT render as duplicate top-level rows, only nested beneath parent-ops.
        expect(findHostAll('tree-session-parent-ops')).toHaveLength(1);
        expect(findHostAll('tree-session-done-ops')).toHaveLength(1);
        expect(findHostAll('tree-session-child-ops')).toHaveLength(0);
        expect(findHostAll('tree-session-child-board-only')).toHaveLength(0);
        expect(findHostAll('tree-session-child-session:child-ops')).toHaveLength(1);
        expect(findHostAll('tree-session-child-session:child-board-only')).toHaveLength(1);

        // 2) Clicking the goal-scoped nested child navigates directly inside the workspace.
        act(() => findHost('tree-session-child-session:child-ops').props.onPress());
        expect(onNavigate).toHaveBeenLastCalledWith(expect.objectContaining({
            project: '/p1',
            feature: '/p1',
            task: 't1',
            conversation: 'child-ops',
        }));
        expect(onOpenSession).not.toHaveBeenCalled();

        // 3) Clicking a folded board-only child (without directGoalScope) falls back to its folded workspace scope instead of leaving workspace.
        act(() => findHost('tree-session-child-session:child-board-only').props.onPress());
        expect(onNavigate).toHaveBeenLastCalledWith(expect.objectContaining({
            project: '/p1',
            feature: '/p1',
            task: 't1',
            conversation: 'child-board-only',
        }));
        expect(onOpenSession).not.toHaveBeenCalled();

        // 4) Filtering to running keeps parent-ops + child-ops visible without resurrecting top-level child duplicate.
        act(() => findHost('tree-filter-running').props.onPress());
        expect(findHostAll('tree-session-parent-ops')).toHaveLength(1);
        expect(findHostAll('tree-session-done-ops')).toHaveLength(0);
        expect(findHostAll('tree-session-child-ops')).toHaveLength(0);
        expect(findHostAll('tree-session-child-session:child-ops')).toHaveLength(1);

        // 5) Searching by folded child title keeps parent + child visible and never duplicates top-level child row.
        act(() => findHost('tree-filter-all').props.onPress());
        act(() => findHost('tree-search-input').props.onChangeText('请结合各条所选原文'));
        expect(findHostAll('tree-session-parent-ops')).toHaveLength(1);
        expect(findHostAll('tree-session-child-ops')).toHaveLength(0);
        expect(findHostAll('tree-session-child-session:child-ops')).toHaveLength(1);

        // 6) Searching by project title ("Project One") must NOT force-expand collapsed idle/completed parents or break manual collapse toggle.
        act(() => findHost('tree-search-input').props.onChangeText('Project One'));
        act(() => findHost('tree-session-children-toggle-parent-ops').props.onPress({ stopPropagation() {} }));
        expect(findHostAll('tree-session-child-session:child-ops')).toHaveLength(0);
        expect(findHostAll('tree-session-child-session:child-board-only')).toHaveLength(0);
        act(() => findHost('tree-search-input').props.onChangeText(''));

        // 7) Navigating selectedConversationId to a folded child re-expands a previously collapsed parent so active conversation is visible.
        renderWorkspace({
            selectedTaskId: 't1',
            selectedConversationId: 'child-board-only',
            onNavigate,
            onOpenSession,
        });
        await act(async () => {});
        expect(findHostAll('tree-session-child-session:child-board-only')).toHaveLength(1);
        // User can still manually collapse after selection settles without getting locked open.
        act(() => findHost('tree-session-children-toggle-parent-ops').props.onPress({ stopPropagation() {} }));
        expect(findHostAll('tree-session-child-session:child-board-only')).toHaveLength(0);
    });

    it('does not mount GoalDraftComposer against parent feature while a selected task board is still loading', async () => {
        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props?.testID === testID);

        mock.loadProjectGoalBoard = vi.fn(() => new Promise(() => {}));
        renderWorkspace({
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: 't1',
            selectedConversationId: undefined,
            selectedBoard: null,
            draftMode: true,
        });
        await act(async () => {});
        expect(findHostAll('project-task-loading')).toHaveLength(1);
        expect(renderer.root.findAllByType('GoalDraftComposerMock')).toHaveLength(0);
    });

    it('waits for history load before auto-opening empty draft, opens immediately on explicit draftMode, and avoids false highlight on sub-feature draft', async () => {
        const findHostAll = (testID: string) =>
            renderer.root.findAll((n: any) => typeof n.type === 'string' && n.props?.testID === testID);

        // 1) While global history is still loading and draftMode is false, GoalDraftComposer must NOT prematurely mount.
        const globalResolvers: Record<string, (rows: any[]) => void> = {};
        mock.loadProjectGoalBoard = vi.fn(async (_m: string, fp: string) => mock.boardsByFeature[fp]);
        mock.loadProjectScopeHistory = vi.fn((_m: string, fp: string) => new Promise(resolve => { globalResolvers[fp] = resolve; }));
        renderWorkspace({
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            draftMode: false,
        });
        await act(async () => {});
        expect(renderer.root.findAllByType('GoalDraftComposerMock')).toHaveLength(0);

        // 2) Explicit draftMode=true mounts GoalDraftComposer immediately even while global history is still in flight.
        renderWorkspace({
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            draftMode: true,
        });
        await act(async () => {});
        expect(renderer.root.findAllByType('GoalDraftComposerMock')).toHaveLength(1);
        expect(findHostAll('tree-project-new-session-/p1')[0].props.accessibilityState?.selected).toBe(true);

        // 3) Resolving global history for /p1 to empty allows passive empty-scope draft composer when draftMode=false.
        await act(async () => {
            globalResolvers['/p1']?.([]);
        });
        renderWorkspace({
            selectedProjectPath: '/p1',
            selectedFeaturePath: '/p1',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            draftMode: false,
        });
        await act(async () => {});
        expect(renderer.root.findAllByType('GoalDraftComposerMock')).toHaveLength(1);

        // 4) Drafting a sub-feature must NOT falsely highlight the parent project's "+ 在此项目中新建会话" row.
        const subProj = {
            projectPath: '/multi',
            title: 'Multi Project',
            features: [{ featurePath: '/multi/features/sub-a', title: 'Sub A' }],
        };
        mock.boardsByFeature['/multi/features/sub-a'] = {
            snapshot: { featurePath: '/multi/features/sub-a', title: 'Sub A', revision: 'r1', updatedAt: 1, tasks: [], warnings: [] },
            sessions: {},
        };
        mock.loadProjectScopeHistory = vi.fn().mockResolvedValue([]);
        renderWorkspace({
            projects: [subProj],
            selectedProjectPath: '/multi',
            selectedFeaturePath: '/multi/features/sub-a',
            selectedTaskId: undefined,
            selectedConversationId: undefined,
            selectedBoard: mock.boardsByFeature['/multi/features/sub-a'],
            draftMode: true,
        });
        await act(async () => {});
        expect(findHostAll('tree-project-new-session-/multi')[0].props.accessibilityState?.selected).toBe(false);
    });
});
