import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoalArchiveEntry, GoalProject, GoalTaskSession, GoalTrashEntry } from '@slopus/happy-wire';
import type { ProjectBoardData } from '@/sync/projectGoals';
import type { ProjectLibraryEntry } from '@/sync/projectLibrary';

const mock = vi.hoisted(() => ({
    sessions: {} as Record<string, any>,
    machines: {} as Record<string, any>,
    unread: new Set<string>(),
    libraryItems: [] as ProjectLibraryEntry[],
    libraryRevision: 1,
    libraryListeners: new Set<() => void>(),
    boardsByFeature: {} as Record<string, ProjectBoardData>,
    globalSessionsByFeature: {} as Record<string, GoalTaskSession[]>,
    archived: [] as GoalArchiveEntry[],
    trashed: [] as GoalTrashEntry[],
    loadGoalArchiveState: vi.fn(),
    loadGoalAssociationCatalog: vi.fn(),
    createGoalItem: vi.fn(),
    renameGoalItem: vi.fn(),
    archiveGoalItem: vi.fn(),
    trashGoalItem: vi.fn(),
    restoreGoalItem: vi.fn(),
    purgeGoalItem: vi.fn(),
    emptyGoalTrash: vi.fn(),
    machineStartGoalAuthor: vi.fn(),
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'android', select: (map: Record<string, any>) => map.android ?? map.default },
    Modal: ({ visible, children }: any) => (visible ? children : null),
    Pressable: 'Pressable',
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    ScrollView: 'ScrollView',
    ActivityIndicator: 'Spinner',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
vi.mock('react-native-unistyles', () => {
    // Non-default dark theme semantic token set (ginghamDark style)
    const theme = {
        dark: true,
        colors: {
            surface: 'token-gingham-surface',
            surfaceHigh: 'token-gingham-surfaceHigh',
            surfaceSelected: 'token-gingham-surfaceSelected',
            surfacePressed: 'token-gingham-surfacePressed',
            text: 'token-gingham-text',
            textSecondary: 'token-gingham-textSecondary',
            textLink: 'token-gingham-textLink',
            textDestructive: 'token-gingham-textDestructive',
            success: 'token-gingham-success',
            divider: 'token-gingham-divider',
            shadow: { color: 'token-gingham-shadow', opacity: 0.3 },
            modal: { backdrop: 'token-gingham-backdrop' },
            input: {
                background: 'token-gingham-input-bg',
                text: 'token-gingham-input-text',
                placeholder: 'token-gingham-placeholder',
            },
            box: {
                warning: { background: 'token-gingham-warn-bg', text: 'token-gingham-warn-text' },
                error: { background: 'token-gingham-err-bg', text: 'token-gingham-err-text' },
            },
            permission: { fullAccess: 'token-gingham-perm' },
            markdown: { alerts: { warning: { border: 'token-gingham-warn-border', title: 'token-gingham-warn-title' } } },
            activityBadge: {
                runningBackground: 'token-gingham-run-bg',
                runningText: 'token-gingham-run-text',
                notificationBackground: 'token-gingham-notif-bg',
                notificationText: 'token-gingham-notif-text',
            },
            button: {
                primary: { background: 'token-gingham-primary-bg', tint: 'token-gingham-primary-tint' },
                destructive: { background: 'token-gingham-danger-bg', tint: 'token-gingham-danger-tint' },
            },
            imageOverlay: {
                surface: 'token-gingham-overlay-surface',
                surfacePressed: 'token-gingham-overlay-pressed',
                surfaceSelected: 'token-gingham-overlay-selected',
                text: 'token-gingham-overlay-text',
                destructive: 'token-gingham-overlay-danger',
            },
        },
    };
    return {
        useUnistyles: () => ({ theme }),
        StyleSheet: {
            hairlineWidth: 1,
            absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
            create: (factory: any) => (typeof factory === 'function' ? factory(theme) : factory),
        },
    };
});
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}), mono: () => ({}) } }));
vi.mock('@/text', () => ({ t: (key: string) => key, getCurrentLanguage: () => 'zh-Hans' }));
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
vi.mock('@/sync/ops', () => ({
    machineStartGoalAuthor: (...args: any[]) => mock.machineStartGoalAuthor(...args),
}));
vi.mock('@/sync/projectGoals', () => ({
    canCreateProjectConversation: () => true,
    projectSessionMatchesTask: () => false,
    loadProjectGoalBoard: vi.fn(async (_machineId: string, fp: string) => mock.boardsByFeature[fp]),
    loadProjectScopeHistory: vi.fn(async (_machineId: string, fp: string) => mock.globalSessionsByFeature[fp] ?? []),
    loadProjectTaskHistory: vi.fn(async () => ({ sessions: [] })),
    loadGoalArchiveState: (...args: any[]) => mock.loadGoalArchiveState(...args),
    loadGoalAssociationCatalog: (...args: any[]) => mock.loadGoalAssociationCatalog(...args),
    createGoalItem: (...args: any[]) => mock.createGoalItem(...args),
    renameGoalItem: (...args: any[]) => mock.renameGoalItem(...args),
    archiveGoalItem: (...args: any[]) => mock.archiveGoalItem(...args),
    trashGoalItem: (...args: any[]) => mock.trashGoalItem(...args),
    restoreGoalItem: (...args: any[]) => mock.restoreGoalItem(...args),
    purgeGoalItem: (...args: any[]) => mock.purgeGoalItem(...args),
    emptyGoalTrash: (...args: any[]) => mock.emptyGoalTrash(...args),
}));
vi.mock('@/sync/projectLibrary', () => ({
    projectLibraryOwner: () => 'acc-1',
    getProjectLibraryRevision: () => mock.libraryRevision,
    subscribeProjectLibrary: (listener: () => void) => {
        mock.libraryListeners.add(listener);
        return () => mock.libraryListeners.delete(listener);
    },
    readLibraryItems: () => [...mock.libraryItems],
    libraryItemAvailable: (item: ProjectLibraryEntry) => item.state === 'active',
    updateLibraryItem: (machineId: string, kind: 'project' | 'feature' | 'file', projectPath: string, patch: any) => {
        const idx = mock.libraryItems.findIndex(e => e.machineId === machineId && e.kind === kind && e.projectPath === projectPath);
        const prev = idx >= 0 ? mock.libraryItems[idx] : { machineId, kind, projectPath, favorite: false, state: 'active' as const };
        const next = { ...prev, ...patch };
        mock.libraryItems = idx >= 0
            ? mock.libraryItems.map((item, i) => (i === idx ? next : item))
            : [...mock.libraryItems, next];
        mock.libraryRevision += 1;
        mock.libraryListeners.forEach(fn => fn());
    },
}));
vi.mock('@/sync/projectWorkspaceCache', () => ({
    getProjectSessionDeletionRevision: () => 1,
    subscribeProjectSessionDeletions: () => () => {},
    isProjectSessionDeleted: () => false,
    projectCacheKey: (...parts: string[]) => parts.join(':'),
    projectBoardSchema: { parse: (v: any) => v },
    projectHistorySchema: { parse: (v: any) => v },
    readProjectCache: () => null,
    writeProjectCache: vi.fn(),
}));

import { MobileGoalWorkspace } from './MobileGoalWorkspace';

function makeProject(id: string, title: string, features: Array<{ path: string; title: string }> = []): GoalProject {
    return {
        projectPath: `/projects/${id}`,
        title,
        summary: `Summary ${title}`,
        direct: { featurePath: `/projects/${id}`, title, summary: '' },
        features: features.map(f => ({ featurePath: f.path, title: f.title, summary: '' })),
    };
}

function makeBoard(featurePath: string, tasks: Array<{ id: string; code: string; title: string; status: 'pending' | 'running' | 'review' | 'done' | 'blocked' }>): ProjectBoardData {
    return {
        snapshot: {
            featurePath,
            title: featurePath.split('/').pop() ?? featurePath,
            revision: 'rev-1',
            updatedAt: 1000,
            warnings: [],
            tasks: tasks.map(task => ({
                id: task.id,
                code: task.code,
                title: task.title,
                goal: task.title,
                status: task.status,
                indexPath: `${featurePath}/tasks/${task.id}/index.md`,
                dependencies: [],
                expectedDeliverables: [],
                artifacts: [],
            })),
        },
        sessions: {},
    };
}

function findByTestID(root: any, testID: string) {
    return root.findAll((node: any) => node.props?.testID === testID)[0];
}

function textContent(node: any): string {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || !node.children) return '';
    return node.children.map(textContent).join('');
}

describe('MobileGoalWorkspace', () => {
    const projects: GoalProject[] = [
        makeProject('paws', 'Happy / Paws 客户端迭代', [{ path: '/projects/paws/features/mobile', title: '移动端工作台' }]),
        makeProject('review', 'Page Review / Chrome 网页评注'),
        makeProject('cf', 'Cloudflare 边缘发布流水线'),
    ];

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        mock.sessions = {
            'sess-run': {
                id: 'sess-run',
                active: true,
                presence: 'online',
                thinking: true,
                thinkingAt: Date.now(),
                updatedAt: Date.now(),
                seq: 3,
                metadata: { machineId: 'm1', path: '/projects/paws', name: '对齐 PC 工作台会话' },
                agentState: {},
            },
        };
        mock.machines = {
            m1: { id: 'm1', active: true, metadata: { goalAssociations: 1 } },
        };
        mock.unread = new Set();
        mock.libraryItems = [
            { machineId: 'm1', kind: 'project', projectPath: '/projects/paws', favorite: true, state: 'active', showGoalTree: false },
            { machineId: 'm1', kind: 'project', projectPath: '/projects/review', favorite: true, state: 'active', showGoalTree: false },
        ];
        mock.libraryRevision = 1;
        mock.boardsByFeature = {
            '/projects/paws': makeBoard('/projects/paws', []),
            '/projects/paws/features/mobile': makeBoard('/projects/paws/features/mobile', [
                { id: 'task-1', code: '01', title: 'Android 工作台对齐 PC', status: 'running' },
            ]),
            '/projects/review': makeBoard('/projects/review', []),
        };
        mock.globalSessionsByFeature = {
            '/projects/paws': [
                { sessionId: 'sess-run', title: '对齐 PC 工作台会话', directory: '/projects/paws', updatedAt: Date.now(), executed: true },
            ],
            '/projects/review': [],
        };
        mock.archived = [
            { id: 'arch-1', kind: 'project', title: '旧版封面画廊', originalPath: '/projects/legacy', originalParentPath: '/projects', archivedAt: 1000 },
        ];
        mock.trashed = [
            { id: 'trash-1', kind: 'project', title: '已删除实验项目', originalPath: '/projects/exp', originalParentPath: '/projects', trashedAt: 1000, expiresAt: 2000 },
        ];
        mock.loadGoalArchiveState.mockImplementation(async () => ({
            success: true,
            archived: mock.archived,
            trashed: mock.trashed,
        }));
        mock.loadGoalAssociationCatalog.mockResolvedValue({
            success: true,
            items: [],
            revision: 'cat-1',
            complete: true,
            warnings: [],
        });
        mock.createGoalItem.mockResolvedValue({ success: true, projectPath: '/projects/new-proj', title: '新项目' });
        mock.archiveGoalItem.mockResolvedValue({ success: true });
        mock.trashGoalItem.mockResolvedValue({ success: true });
        mock.restoreGoalItem.mockResolvedValue({ success: true });
        mock.purgeGoalItem.mockResolvedValue({ success: true });
        mock.emptyGoalTrash.mockResolvedValue({ success: true });
        mock.machineStartGoalAuthor.mockResolvedValue({ type: 'success', sessionId: 'sess-new' });
    });

    async function renderWorkspace(overrides: Partial<React.ComponentProps<typeof MobileGoalWorkspace>> = {}) {
        const props: React.ComponentProps<typeof MobileGoalWorkspace> = {
            machineId: 'm1',
            projects,
            loading: false,
            offline: false,
            readOnly: false,
            agent: 'codex',
            surface: 'token-gingham-surface',
            bottomInset: 0,
            onBack: vi.fn(),
            onOpenTopMenu: vi.fn(),
            onOpenTask: vi.fn(),
            onOpenSession: vi.fn(),
            onOpenStewardTemplates: vi.fn(),
            onRefreshCatalog: vi.fn().mockResolvedValue(undefined),
            ...overrides,
        };
        let tree: any;
        await act(async () => {
            tree = TestRenderer.create(<MobileGoalWorkspace {...props} />);
            await Promise.resolve();
        });
        return { tree, props };
    }

    it('renders active workspace projects without cover images and uses theme tokens', async () => {
        const { tree } = await renderWorkspace();
        const root = tree.root;

        expect(findByTestID(root, 'mobile-goal-workspace')).toBeDefined();
        // Active workspace only shows the 2 pinned projects, not unpinned Cloudflare
        expect(findByTestID(root, 'mobile-tree-project-/projects/paws')).toBeDefined();
        expect(findByTestID(root, 'mobile-tree-project-/projects/review')).toBeDefined();
        expect(findByTestID(root, 'mobile-tree-project-/projects/cf')).toBeUndefined();
        expect(textContent(findByTestID(root, 'mobile-workspace-active-count'))).toBe('2');

        // Zero cover images rendered anywhere
        expect(root.findAllByType('Image' as any)).toHaveLength(0);
        // Uses non-default dark theme surface token
        const workspaceNode = findByTestID(root, 'mobile-goal-workspace');
        expect(JSON.stringify(workspaceNode.props.style)).toContain('token-gingham-surface');
    });

    it('toggles Goal tasks tree via project action sheet and opens task on tap', async () => {
        const { tree, props } = await renderWorkspace();
        const root = tree.root;

        // Goal section hidden initially
        expect(findByTestID(root, 'mobile-tree-project-goals-/projects/paws')).toBeUndefined();

        await act(async () => {
            findByTestID(root, 'mobile-tree-project-menu-/projects/paws').props.onPress();
        });
        expect(findByTestID(root, 'mobile-project-action-sheet')).toBeDefined();

        await act(async () => {
            findByTestID(root, 'mobile-project-menu-toggle-goal').props.onPress();
            await Promise.resolve();
        });

        expect(findByTestID(root, 'mobile-tree-project-goals-/projects/paws')).toBeDefined();

        // Expand subproject feature and tap task
        await act(async () => {
            findByTestID(root, 'mobile-tree-feature-toggle-/projects/paws/features/mobile').props.onPress();
        });
        const taskBtn = findByTestID(root, 'mobile-tree-task-task-1');
        expect(taskBtn).toBeDefined();

        await act(async () => {
            taskBtn.props.onPress();
        });
        expect(props.onOpenTask).toHaveBeenCalledWith({
            projectPath: '/projects/paws',
            featurePath: '/projects/paws/features/mobile',
            taskId: 'task-1',
        });
    });

    it('filters active workspace by running status and opens flat session', async () => {
        const { tree, props } = await renderWorkspace();
        const root = tree.root;

        await act(async () => {
            findByTestID(root, 'mobile-workspace-filter-running').props.onPress();
        });

        // Only paws has a running session; review is filtered out
        expect(findByTestID(root, 'mobile-tree-project-/projects/paws')).toBeDefined();
        expect(findByTestID(root, 'mobile-tree-project-/projects/review')).toBeUndefined();

        const sessionBtn = findByTestID(root, 'mobile-tree-session-sess-run');
        expect(sessionBtn).toBeDefined();
        await act(async () => {
            sessionBtn.props.onPress();
        });
        expect(props.onOpenSession).toHaveBeenCalledWith('sess-run');
    });

    it('surfaces external search matches for non-workspace projects and adds on tap', async () => {
        const { tree } = await renderWorkspace();
        const root = tree.root;

        await act(async () => {
            findByTestID(root, 'mobile-workspace-search').props.onChangeText('Cloudflare');
        });

        const extSection = findByTestID(root, 'mobile-tree-external-search');
        expect(extSection).toBeDefined();
        const hitBtn = findByTestID(root, 'mobile-tree-external-hit-project:/projects/cf');
        expect(hitBtn).toBeDefined();

        await act(async () => {
            hitBtn.props.onPress();
        });

        // After tapping external hit, Cloudflare joins Active Workspace
        expect(findByTestID(root, 'mobile-tree-project-/projects/cf')).toBeDefined();
    });

    it('manages workspace visibility, archived restore, and trash restore in library modal', async () => {
        const { tree } = await renderWorkspace();
        const root = tree.root;

        // Open Manage Workspace modal from footer
        await act(async () => {
            findByTestID(root, 'mobile-workspace-open-library').props.onPress();
            await Promise.resolve();
        });
        expect(findByTestID(root, 'mobile-workspace-library-modal')).toBeDefined();

        // Switch to Hidden tab and add Cloudflare to workspace
        await act(async () => {
            findByTestID(root, 'mobile-library-tab-hidden').props.onPress();
        });
        expect(findByTestID(root, 'mobile-library-item-/projects/cf')).toBeDefined();
        await act(async () => {
            findByTestID(root, 'mobile-library-pin-/projects/cf').props.onPress();
        });
        expect(findByTestID(root, 'mobile-tree-project-/projects/cf')).toBeDefined();

        // Switch to Archived tab and restore
        await act(async () => {
            findByTestID(root, 'mobile-library-tab-archived').props.onPress();
        });
        await act(async () => {
            findByTestID(root, 'mobile-library-restore-archive-arch-1').props.onPress();
            await Promise.resolve();
        });
        expect(mock.restoreGoalItem).toHaveBeenCalledWith('m1', { source: 'archive', entryId: 'arch-1' });

        // Switch to Trash tab and restore
        await act(async () => {
            findByTestID(root, 'mobile-library-tab-trash').props.onPress();
        });
        await act(async () => {
            findByTestID(root, 'mobile-library-restore-trash-trash-1').props.onPress();
            await Promise.resolve();
        });
        expect(mock.restoreGoalItem).toHaveBeenCalledWith('m1', { source: 'trash', entryId: 'trash-1' });
    });

    it('archives project through protected confirm dialog using real daemon RPC', async () => {
        const { tree, props } = await renderWorkspace();
        const root = tree.root;

        await act(async () => {
            findByTestID(root, 'mobile-tree-project-menu-/projects/review').props.onPress();
        });
        await act(async () => {
            findByTestID(root, 'mobile-project-menu-archive').props.onPress();
        });
        expect(findByTestID(root, 'mobile-goal-confirm-dialog')).toBeDefined();

        await act(async () => {
            findByTestID(root, 'mobile-goal-confirm-submit').props.onPress();
            await Promise.resolve();
        });

        expect(mock.archiveGoalItem).toHaveBeenCalledWith('m1', {
            kind: 'project',
            targetPath: '/projects/review',
        });
        expect(props.onRefreshCatalog).toHaveBeenCalled();
    });

    it('creates a new project via form dialog and pins it to Active Workspace', async () => {
        const { tree, props } = await renderWorkspace();
        const root = tree.root;

        await act(async () => {
            findByTestID(root, 'mobile-workspace-create-project').props.onPress();
        });
        expect(findByTestID(root, 'mobile-goal-form-dialog')).toBeDefined();

        await act(async () => {
            findByTestID(root, 'mobile-goal-form-input').props.onChangeText('新移动端项目');
        });
        await act(async () => {
            findByTestID(root, 'mobile-goal-form-submit').props.onPress();
            await Promise.resolve();
        });

        expect(mock.createGoalItem).toHaveBeenCalledWith('m1', {
            kind: 'project',
            parentPath: undefined,
            title: '新移动端项目',
        });
        expect(props.onRefreshCatalog).toHaveBeenCalled();
    });

    it('preserves existing fallback projects when adding a project from default unpinned state', async () => {
        // Start with zero explicit pins (fallback mode shows up to 4 projects: paws, review, cf)
        mock.libraryItems = [];
        const extraProjects: GoalProject[] = [
            ...projects,
            makeProject('p4', 'Project 4'),
            makeProject('p5', 'Project 5'),
        ];
        const { tree } = await renderWorkspace({ projects: extraProjects });
        const root = tree.root;

        // Fallback shows first 4 (paws, review, cf, p4); p5 is outside workspace
        expect(findByTestID(root, 'mobile-tree-project-/projects/paws')).toBeDefined();
        expect(findByTestID(root, 'mobile-tree-project-/projects/p5')).toBeUndefined();

        // Open library -> Hidden -> Add p5 to workspace
        await act(async () => {
            findByTestID(root, 'mobile-workspace-open-library').props.onPress();
            await Promise.resolve();
        });
        await act(async () => {
            findByTestID(root, 'mobile-library-tab-hidden').props.onPress();
        });
        await act(async () => {
            findByTestID(root, 'mobile-library-pin-/projects/p5').props.onPress();
        });

        // Both previously visible fallback projects AND p5 remain in Active Workspace
        expect(findByTestID(root, 'mobile-tree-project-/projects/paws')).toBeDefined();
        expect(findByTestID(root, 'mobile-tree-project-/projects/review')).toBeDefined();
        expect(findByTestID(root, 'mobile-tree-project-/projects/p5')).toBeDefined();
    });

    it('displays accurate item kind when confirming purge of a trashed subproject', async () => {
        mock.trashed = [
            { id: 'trash-feat', kind: 'feature', title: '废弃子目标', originalPath: '/projects/paws/features/old', originalParentPath: '/projects/paws', trashedAt: 1000, expiresAt: 2000 },
        ];
        const { tree } = await renderWorkspace();
        const root = tree.root;

        await act(async () => {
            findByTestID(root, 'mobile-workspace-open-trash').props.onPress();
            await Promise.resolve();
        });
        await act(async () => {
            findByTestID(root, 'mobile-library-purge-trash-trash-feat').props.onPress();
        });

        const dialog = findByTestID(root, 'mobile-goal-confirm-dialog');
        expect(dialog).toBeDefined();
        expect(textContent(dialog)).toContain('彻底删除子目标？');
        expect(textContent(dialog)).not.toContain('彻底删除项目？');
    });

    it('opens instant draft session on tap with zero backend spawn and updates list when background draft completes', async () => {
        const onNewDraftSession = vi.fn();
        const { tree } = await renderWorkspace({ onNewDraftSession });
        const root = tree.root;

        await act(async () => {
            findByTestID(root, 'mobile-tree-new-session-/projects/paws').props.onPress();
        });
        expect(onNewDraftSession).toHaveBeenCalledWith(expect.objectContaining({
            projectPath: '/projects/paws',
            featurePath: '/projects/paws',
        }));
        expect(mock.machineStartGoalAuthor).not.toHaveBeenCalled();

        // Background draft completion immediately adds the new session row into Mobile workspace
        const { emitGoalDraftSessionCreated } = await import('./goalDraftEvents');
        await act(async () => {
            emitGoalDraftSessionCreated({
                scopeKey: 'k1',
                machineId: 'm1',
                target: {
                    kind: 'project',
                    projectPath: '/projects/paws',
                    projectTitle: 'Happy / Paws',
                    featurePath: '/projects/paws',
                    directory: '/projects/paws',
                },
                session: {
                    sessionId: 'sess-mobile-draft-ready',
                    title: '移动端草稿首条消息',
                    directory: '/projects/paws',
                    updatedAt: Date.now(),
                    executed: true,
                },
            });
        });
        expect(findByTestID(root, 'mobile-tree-session-sess-mobile-draft-ready')).toBeDefined();
    });
});
