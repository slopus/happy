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
    unread: new Set<string>(),
    libraryItems: [] as ProjectLibraryEntry[],
    boardsByFeature: {} as Record<string, ProjectBoardData>,
    taskHistoryByKey: {} as Record<string, GoalTaskSession[]>,
    openReference: vi.fn(),
    updateLibraryItem: vi.fn(),
    setMaximized: vi.fn(),
    readProjectCache: vi.fn((..._args: any[]) => null),
    loadProjectGoalBoard: vi.fn(),
    loadProjectScopeHistory: vi.fn(),
    loadProjectTaskHistory: vi.fn(),
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web' },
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
            button: { secondary: { tint: 'token-btn-tint' } },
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
vi.mock('@/modal', () => ({ Modal: { confirm: vi.fn().mockResolvedValue(true) } }));
vi.mock('@/auth/accountRuntime', () => ({
    accountRuntimeCurrent: () => true,
    getRuntimeAccountSelection: () => ({ key: 'acc-1', generation: 1, serverUrl: 'https://test' }),
}));
vi.mock('@/sync/storage', () => ({
    storage: Object.assign(
        (selector: any) => selector({ sessions: mock.sessions, unreadSessionIds: mock.unread }),
        { getState: () => ({ sessions: mock.sessions, unreadSessionIds: mock.unread }) },
    ),
    useSocketStatus: () => ({ status: 'connected' }),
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
    projectSessionMatchesTask: () => true,
    projectTaskExecutionAttempted: () => false,
    markProjectTaskExecutionAttempt: vi.fn(),
    clearUndispatchedProjectTaskAttempt: vi.fn(),
    ProjectGoalLaunchError: class extends Error { notDispatched = false; },
    taskApproval: () => 'unreviewed',
    taskCanExecute: (task: GoalTask) => task.status === 'pending' && task.execution?.state === 'never',
}));
vi.mock('@/sync/projectLibrary', () => ({
    getProjectLibraryRevision: () => 1,
    projectLibraryOwner: () => 'owner-1',
    readLibraryItems: () => mock.libraryItems,
    subscribeProjectLibrary: () => () => {},
    updateLibraryItem: (...args: any[]) => mock.updateLibraryItem(...args),
    libraryItemAvailable: () => true,
}));
vi.mock('@/sync/projectWorkspaceCache', () => ({
    getProjectSessionDeletionRevision: () => 0,
    isProjectSessionDeleted: () => false,
    projectBoardSchema: {},
    projectCacheKey: (...parts: string[]) => parts.join(':'),
    projectHistorySchema: {},
    readProjectCache: (...args: any[]) => mock.readProjectCache(...args),
    subscribeProjectSessionDeletions: () => () => {},
    writeProjectCache: vi.fn(),
}));
vi.mock('@/sync/ops', () => ({
    machineStartGoalAuthor: vi.fn().mockResolvedValue({ type: 'success', sessionId: 'sess-global-new' }),
}));
vi.mock('@/components/fileWorkspace/directoryCache', () => ({
    getDirectoryCache: () => ({ load: vi.fn().mockResolvedValue(undefined) }),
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
    DesktopDialogFrame: ({ visible, children, testID }: any) => (visible ? <div data-testid={testID}>{children}</div> : null),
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
vi.mock('./ProjectTaskDetails', () => ({ ProjectTaskDetails: ({ children }: any) => <div data-testid="task-details">{children}</div> }));
vi.mock('./ProjectTaskProgress', () => ({ ProjectTaskProgress: 'TaskProgressMock' }));
vi.mock('./useProjectData', () => ({
    useCachedProjectResource: () => ({
        value: { title: 'P1', goal: 'P1 Goal', scopePath: '/p1', indexPath: '/p1/index.md', fileCount: 3, countComplete: true },
        loading: false,
    }),
}));
vi.mock('@/sync/sync', () => ({ sync: { ensureSessionHydrated: vi.fn().mockResolvedValue(false) } }));
vi.mock('@/sync/projectSessionLinks', () => ({ isProjectSessionDeleted: () => false }));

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
        mock.libraryItems = [];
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
        mock.readProjectCache = vi.fn((..._args: any[]) => null);
        mock.openReference = vi.fn().mockResolvedValue(undefined);
        renderer = null;
    });

    afterEach(() => {
        if (renderer) {
            act(() => renderer.unmount());
            renderer = null;
        }
    });

    it('loads real historical task sessions via loadProjectTaskHistory even when daemon board.sessions is empty, and renders strictly 2 right-panel tabs', async () => {
        renderWorkspace();
        await act(async () => {});

        expect(mock.loadProjectTaskHistory).toHaveBeenCalledWith('m1', '/p1', 't1', undefined, undefined, 'rev-1');
        expect(renderer.root.findAllByProps({ testID: 'project-active-tree-sidebar' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-feature-/p1' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-feature-/p2' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ testID: 'tree-task-t1' })).toHaveLength(1);
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-1')).toHaveLength(1);
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-hist-1')).toHaveLength(1);

        // Strictly 2 tabs on the right inspector panel (no redundant Sessions tab)
        const rightTabButtons = renderer.root.findAll(
            (n: any) => typeof n.props['data-testid'] === 'string' && n.props['data-testid'].startsWith('project-tree-right-tab-'),
        );
        expect(rightTabButtons.map((b: any) => b.props['data-testid'])).toEqual([
            'project-tree-right-tab-task',
            'project-tree-right-tab-files',
        ]);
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

    it('allows collapsing the currently selected task via its chevron', async () => {
        renderWorkspace();
        await act(async () => {});

        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-1')).toHaveLength(1);
        const toggleBtn = renderer.root.findByProps({ testID: 'tree-task-toggle-t1' });
        act(() => toggleBtn.props.onPress());
        expect(renderer.root.findAll((n: any) => n.type === 'Pressable' && n.props.testID === 'tree-session-sess-1')).toHaveLength(0);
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

    it('unpins a sub-feature of a favorited parent project by migrating sibling favorites and clearing the parent', async () => {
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
        ];
        renderWorkspace({
            projects: [multiProject],
            selectedProjectPath: '/multi',
            selectedFeaturePath: '/multi/f1',
            selectedBoard: null,
            libraryOpen: true,
        });
        await act(async () => {});

        const unpinF1 = renderer.root.findByProps({ testID: 'library-modal-pin-/multi/f1' });
        act(() => unpinF1.props.onPress());

        // Clears parent project favorite, pins sibling f2, and unpins f1
        expect(mock.updateLibraryItem).toHaveBeenCalledWith(
            'm1',
            'project',
            '/multi',
            expect.objectContaining({ favorite: false, state: 'active' }),
            'owner-1',
        );
        expect(mock.updateLibraryItem).toHaveBeenCalledWith(
            'm1',
            'feature',
            '/multi/f2',
            expect.objectContaining({ favorite: true, state: 'active' }),
            'owner-1',
        );
        expect(mock.updateLibraryItem).toHaveBeenCalledWith(
            'm1',
            'feature',
            '/multi/f1',
            expect.objectContaining({ favorite: false, state: 'active' }),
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

        it('reveals the exact bound author, switches to a child, and returns to the same project session and file root', async () => {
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
            expect(button('tree-global-/book').props.accessibilityLabel).toBe('Book · 项目全局对话');
            expect(button('tree-global-/book/a').props.accessibilityLabel).toBe('Case A · 子目标全局对话');
            expect(row('original').props.accessibilityState.selected).toBe(true);
            expect(row('newer').props.accessibilityState.selected).toBe(false);
            expect(row('original').props.style({ pressed: false })).toContainEqual({ backgroundColor: 'token-surfaceSelected' });
            act(() => button('tree-global-/book').props.onPress());
            expect(onNavigate.mock.lastCall![0].conversation).toBe('original');
            act(() => button('tree-global-/book/a').props.onPress());
            follow();
            await act(async () => {});
            expect(renderer.root.findByType('SessionViewMock').props.id).toBe('child');
            expect(row('child').props.accessibilityState.selected).toBe(true);
            expect(row('original').props.accessibilityState.selected).toBe(false);
            act(() => button('tree-global-/book').props.onPress());
            expect(onNavigate.mock.lastCall![0].conversation).toBe('original');
            act(() => row('original').props.onPress());
            expect(onNavigate.mock.lastCall![0]).toEqual({ project: '/book', feature: undefined, task: undefined, author: undefined, conversation: 'original' });
            follow();
            await act(async () => {});
            expect(renderer.root.findByType('SessionViewMock').props.id).toBe('original');
            expect(row('original').props.accessibilityState.selected).toBe(true);
            act(() => renderer.root.findByProps({ 'data-testid': 'project-tree-right-tab-files' }).props.onClick());
            expect(renderer.root.findByType('ProjectArchiveTreeMock').props.rootPath).toBe('/book');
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
            mock.loadProjectScopeHistory.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce([historical]);
            renderWorkspace({ ...initial, authorSessionId: 'old' });
            await act(async () => {});
            const retry = renderer.root.findByProps({ accessibilityLabel: '历史会话读取失败，点击重试' });
            await act(async () => retry.props.onPress());
            expect(row('old').props.accessibilityState.selected).toBe(true);
        });

        it.each([true, false])('loads once on first click and respects subsequent navigation (leave=%s)', async leave => {
            let finish!: (rows: GoalTaskSession[]) => void;
            const slow = new Promise<GoalTaskSession[]>(resolve => { finish = resolve; });
            mock.loadProjectScopeHistory.mockImplementation(async (_m: string, path: string) => path === '/book' ? slow : []);
            const onNavigate = vi.fn();
            renderWorkspace({ ...initial, selectedFeaturePath: '/book/a', onNavigate });
            await act(async () => {});
            act(() => button('tree-global-/book').props.onPress());
            renderWorkspace({ ...initial, onNavigate });
            await act(async () => {});
            expect(mock.loadProjectScopeHistory.mock.calls.filter(([, path]) => path === '/book')).toHaveLength(1);
            if (leave) renderWorkspace({ ...initial, selectedFeaturePath: '/book/b', onNavigate });
            await act(async () => finish([historical]));
            expect(onNavigate).toHaveBeenCalledTimes(leave ? 1 : 2);
            if (!leave) expect(onNavigate.mock.lastCall![0].conversation).toBe('old');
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

        // Open Project Small Steward template modal from sidebar sparkle action.
        act(() => {
            renderer.root.findByProps({ testID: 'tree-global-steward-/p1' }).props.onPress();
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
            'sess-global-new': { id: 'sess-global-new', updatedAt: 500, metadata: { machineId: 'm1', path: '/p1' } },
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

        act(() => {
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

    it('contains zero hardcoded hex colors in the new tree workspace components (theme token contract)', () => {
        const dir = path.dirname(fileURLToPath(import.meta.url));
        const files = ['ProjectTreeWorkspace.web.tsx', 'ProjectActiveTreeSidebar.web.tsx', 'ProjectStewardTemplateModal.tsx'];
        const hexColorPattern = /#[0-9a-fA-F]{3,8}\b/;
        for (const file of files) {
            const content = fs.readFileSync(path.join(dir, file), 'utf8');
            expect(hexColorPattern.test(content), `${file} must not hardcode hex colors`).toBe(false);
        }
    });
});
