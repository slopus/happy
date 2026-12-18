import { describe, expect, it, vi } from 'vitest';
import type { GoalProject, GoalTask, GoalTaskSession } from '@slopus/happy-wire';
import type { ProjectLibraryEntry } from '@/sync/projectLibrary';

vi.mock('react-native', () => ({
    Platform: { OS: 'web' },
}));
vi.mock('@/utils/sessionUtils', () => ({
    getSessionName: (s: any) => s?.metadata?.summary?.text || s?.id || 'Session',
    resolveSessionState: (s: any) => {
        const requests = s?.agentState?.requests;
        if (requests && Object.keys(requests).length > 0) return { state: 'permission_required' };
        if (s?.thinking) return { state: 'running' };
        if (s?.active) return { state: 'completed' };
        return { state: 'idle' };
    },
}));
vi.mock('@/components/sessionActivity/sessionActivity', () => ({
    buildSessionActivity: (sessions: any[], unread: ReadonlySet<string>) =>
        sessions.map(s => {
            const requests = s?.agentState?.requests;
            if (requests && Object.keys(requests).length > 0) {
                return { sessionId: s.id, category: 'attention', state: 'permission_required' };
            }
            if (s?.thinking) return { sessionId: s.id, category: 'running', state: 'running' };
            if (unread.has(s.id)) return { sessionId: s.id, category: 'unread', state: 'completed' };
            return { sessionId: s.id, category: 'unknown', state: 'completed' };
        }),
}));
vi.mock('@/sync/projectLibrary', () => ({
    libraryItemAvailable: () => true,
}));
vi.mock('@/sync/projectGoals', () => ({
    projectSessionMatchesTask: (
        metadata: any,
        machineId: string,
        featurePath: string,
        taskId: string,
        directory: string,
    ) => {
        if (!metadata || metadata.machineId !== machineId) return false;
        if (metadata.goalBoard) {
            return metadata.goalBoard.featurePath === featurePath && metadata.goalBoard.taskId === taskId;
        }
        return metadata.path === directory;
    },
}));
vi.mock('@/sync/projectSessionLinks', () => ({
    isProjectSessionDeleted: () => false,
}));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => key,
}));
vi.mock('@/sync/projectWorkspaceCache', () => ({
    isProjectSessionDeleted: () => false,
}));
vi.mock('@/sync/projectConversationLifecycle', () => ({
    isProjectConversationArchived: () => false,
}));

import {
    buildGlobalTreeSessions,
    buildTaskTreeSessions,
    classifySessionStatus,
    collectAllWorkspaceFeatures,
    computeFeatureLiveCounts,
    groupActiveWorkspaceProjects,
    resolveActiveWorkspaceFeatures,
    workspaceChatScopes,
    resolveCenterSplitLayout,
    sessionMatchesStatusFilter,
    stripLeadingTaskCode,
    taskMatchesFilter,
    treeWorkspaceCopy,
    TREE_DEFAULT_FALLBACK_ACTIVE_COUNT,
    TREE_ULTRA_WIDE_MIN_WIDTH,
} from './projectTreeWorkspaceModel.web';

function makeProject(id: string, features: Array<{ path: string; title: string }> = [], hasDirect = true): GoalProject {
    return {
        projectPath: `/projects/${id}`,
        title: `Project ${id}`,
        summary: `Summary ${id}`,
        direct: hasDirect
            ? {
                  featurePath: `/projects/${id}`,
                  title: `Project ${id}`,
                  summary: `Direct ${id}`,
              }
            : undefined,
        features: features.map(f => ({
            featurePath: f.path,
            title: f.title,
            summary: `Sub ${f.title}`,
        })),
    };
}

function makeTask(id: string, overrides: Partial<GoalTask> = {}): GoalTask {
    return {
        id,
        code: `TASK ${id}`,
        title: `Task ${id}`,
        goal: `Goal for ${id}`,
        status: 'pending',
        indexPath: `/projects/p1/tasks/${id}/index.md`,
        dependencies: [],
        expectedDeliverables: [],
        acceptanceCriteria: [],
        artifacts: [],
        execution: { state: 'never' },
        ...overrides,
    };
}

describe('projectTreeWorkspaceModel', () => {
    it('lists the project root once even when only children are pinned, without adding fake library entries', () => {
        const project = makeProject('book', [{ path: '/projects/book/a', title: 'Case A' }, { path: '/projects/book/b', title: 'Case B' }], false);
        const { active, all } = resolveActiveWorkspaceFeatures([project], []);
        const rows = workspaceChatScopes(active, all);
        expect(rows.map(row => row.featurePath)).toEqual(['/projects/book', '/projects/book/a', '/projects/book/b']);
        expect(rows[0]).toMatchObject({ projectChatOnly: true, isDirect: true, title: 'Project book' });
        expect(all).toHaveLength(2);
        expect(workspaceChatScopes([], all, '/projects/book/')).toEqual([{ ...rows[0], ephemeral: true }]);
        const direct = collectAllWorkspaceFeatures([makeProject('book', [{ path: '/projects/book/a', title: 'Case A' }])], []);
        expect(workspaceChatScopes(direct, direct)).toEqual(direct);
    });

    it('groups project-wide chat and sub-features into one collapsible project group and respects hiddenFromWorkspace', () => {
        const ai3d = makeProject(
            'ai-3d-video',
            [
                { path: '/projects/ai-3d-video/features/rain-alley', title: '案例 001' },
                { path: '/projects/ai-3d-video/features/sutro-baths', title: '案例 002' },
            ],
            false,
        );
        const { active, all } = resolveActiveWorkspaceFeatures([ai3d], []);
        const scopes = workspaceChatScopes(active, all);
        const groups = groupActiveWorkspaceProjects(scopes, [ai3d]);
        expect(groups).toHaveLength(1);
        expect(groups[0].projectPath).toBe('/projects/ai-3d-video');
        expect(groups[0].projectScope.projectChatOnly).toBe(true);
        expect(groups[0].features.map(f => f.title)).toEqual(['案例 001', '案例 002']);
        expect(groups[0].ephemeral).toBe(false);

        // Removing the only project from workspace via hiddenFromWorkspace empties fallback active list cleanly.
        const hiddenLib: ProjectLibraryEntry[] = [
            { machineId: 'm1', kind: 'project', projectPath: '/projects/ai-3d-video', state: 'active', favorite: false, hiddenFromWorkspace: true },
        ];
        const afterHide = resolveActiveWorkspaceFeatures([ai3d], hiddenLib);
        expect(afterHide.active).toHaveLength(0);
        // Opening a hidden project via URL marks the group ephemeral so activeProjectPaths stays accurate.
        const ephemeralRes = resolveActiveWorkspaceFeatures([ai3d], hiddenLib, '/projects/ai-3d-video/features/sutro-baths');
        const ephemeralGroups = groupActiveWorkspaceProjects(
            workspaceChatScopes(ephemeralRes.active, ephemeralRes.all, '/projects/ai-3d-video'),
            [ai3d],
        );
        expect(ephemeralGroups).toHaveLength(1);
        expect(ephemeralGroups[0].ephemeral).toBe(true);

        // Fallback mode slices by projects (not features), so a single project with 6 features keeps all 6 visible.
        const sixFeatProject = makeProject(
            'big',
            Array.from({ length: 6 }, (_, i) => ({ path: `/projects/big/features/f${i + 1}`, title: `F${i + 1}` })),
            false,
        );
        const fallbackBig = resolveActiveWorkspaceFeatures([sixFeatProject], []);
        expect(fallbackBig.active).toHaveLength(6);
    });

    it('keeps trash copy free of countdowns and expiration reminders', () => {
        const copy = treeWorkspaceCopy();
        const strings = Object.values(copy).filter((v): v is string => typeof v === 'string');
        for (const text of strings) {
            expect(text).not.toMatch(/30\s*天|剩余|到期|days?\s+left|auto.?delet/i);
        }
    });

    it('honors explicit project bindings over cwd and excludes other machines, removed bindings, children and tasks', () => {
        const scope = '/projects/book';
        const live = {
            original: { path: '/other', goalBoard: { featurePath: scope } },
            legacy: { path: scope },
            removed: { path: scope, goalAssociationSuppressed: true },
            child: { path: scope, goalBoard: { featurePath: scope + '/a' } },
            task: { path: scope, goalBoard: { featurePath: scope, taskId: 't1' } },
            foreign: { path: scope, machineId: 'other' },
        };
        const sessions = Object.fromEntries(Object.entries(live).map(([id, metadata]) => [id,
            { id, active: false, updatedAt: 100, metadata: { machineId: 'm1', ...metadata } }]));
        const history = Object.keys(live).map(sessionId => ({ sessionId, directory: scope, title: sessionId, updatedAt: 10, executed: true }));
        for (const source of [[], history]) {
            const rows = buildGlobalTreeSessions(source, sessions as any, new Set(), true, 'm1', scope);
            expect(rows.map(row => row.sessionId).sort()).toEqual(['legacy', 'original']);
        }
    });

    it('falls back to top N non-archived features when nothing is pinned yet', () => {
        const projects = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => makeProject(id));
        const { all, active } = resolveActiveWorkspaceFeatures(projects, []);
        expect(all).toHaveLength(6);
        expect(active).toHaveLength(TREE_DEFAULT_FALLBACK_ACTIVE_COUNT);
        expect(active.map(f => f.featurePath)).toEqual(['/projects/a', '/projects/b', '/projects/c', '/projects/d']);
    });

    it('shows only pinned features when favorites exist, plus ephemeral currentFeaturePath', () => {
        const projects = ['a', 'b', 'c'].map(id => makeProject(id));
        const library: ProjectLibraryEntry[] = [
            { machineId: 'm1', kind: 'project', projectPath: '/projects/b', state: 'active', favorite: true },
        ];
        const { active } = resolveActiveWorkspaceFeatures(projects, library, '/projects/c');
        expect(active.map(f => ({ path: f.featurePath, pinned: f.pinned, ephemeral: f.ephemeral }))).toEqual([
            { path: '/projects/c', pinned: false, ephemeral: true },
            { path: '/projects/b', pinned: true, ephemeral: false },
        ]);
    });

    it('allows unpinning an individual sub-feature even when its parent project was favorited', () => {
        const project = makeProject(
            'multi',
            [
                { path: '/projects/multi/features/f1', title: 'Feature 1' },
                { path: '/projects/multi/features/f2', title: 'Feature 2' },
            ],
            false,
        );
        const library: ProjectLibraryEntry[] = [
            { machineId: 'm1', kind: 'project', projectPath: '/projects/multi', state: 'active', favorite: true },
            { machineId: 'm1', kind: 'feature', projectPath: '/projects/multi/features/f1', parentProjectPath: '/projects/multi', state: 'active', favorite: false },
        ];
        const all = collectAllWorkspaceFeatures([project], library);
        expect(all.find(f => f.featurePath.endsWith('/f1'))?.pinned).toBe(false);
        expect(all.find(f => f.featurePath.endsWith('/f2'))?.pinned).toBe(true);
    });

    it('excludes deleted projects and separates archived projects from active workspace', () => {
        const projects = ['keep', 'archived', 'deleted'].map(id => makeProject(id));
        const library: ProjectLibraryEntry[] = [
            { machineId: 'm1', kind: 'project', projectPath: '/projects/archived', state: 'archived', favorite: true },
            { machineId: 'm1', kind: 'project', projectPath: '/projects/deleted', state: 'deleted', favorite: false },
        ];
        const { all, active } = resolveActiveWorkspaceFeatures(projects, library);
        expect(all.map(f => f.featurePath)).toEqual(['/projects/keep', '/projects/archived']);
        expect(all.find(f => f.featurePath === '/projects/archived')?.archived).toBe(true);
        expect(active.map(f => f.featurePath)).toEqual(['/projects/keep']);
    });

    it('resolves V2.1 default Split View layout with MD centered and left-tree auto-fold rules', () => {
        const noFile = resolveCenterSplitLayout({
            hasFileOpen: false,
            splitPreference: 'split',
            activeCenterTab: 'chat',
            maximized: false,
            leftSidebarOpen: true,
            rightPanelOpen: true,
            viewportWidth: 1440,
        });
        expect(noFile).toEqual({
            splitActive: false,
            showChat: true,
            showDoc: false,
            showLeftTree: true,
            showRightPanel: true,
            autoFoldLeft: false,
        });

        const splitStandard = resolveCenterSplitLayout({
            hasFileOpen: true,
            splitPreference: 'split',
            activeCenterTab: 'file',
            maximized: false,
            leftSidebarOpen: false,
            rightPanelOpen: true,
            viewportWidth: 1440,
        });
        expect(splitStandard.splitActive).toBe(true);
        expect(splitStandard.showChat).toBe(true);
        expect(splitStandard.showDoc).toBe(true);
        expect(splitStandard.autoFoldLeft).toBe(true);

        const splitUltraWide = resolveCenterSplitLayout({
            hasFileOpen: true,
            splitPreference: 'split',
            activeCenterTab: 'file',
            maximized: false,
            leftSidebarOpen: true,
            rightPanelOpen: true,
            viewportWidth: TREE_ULTRA_WIDE_MIN_WIDTH,
        });
        expect(splitUltraWide.autoFoldLeft).toBe(false);
        expect(splitUltraWide.showLeftTree).toBe(true);

        const tabDocOnly = resolveCenterSplitLayout({
            hasFileOpen: true,
            splitPreference: 'tabs',
            activeCenterTab: 'file',
            maximized: false,
            leftSidebarOpen: true,
            rightPanelOpen: true,
            viewportWidth: 1440,
        });
        expect(tabDocOnly.splitActive).toBe(false);
        expect(tabDocOnly.showChat).toBe(false);
        expect(tabDocOnly.showDoc).toBe(true);

        const maxDoc = resolveCenterSplitLayout({
            hasFileOpen: true,
            splitPreference: 'split',
            activeCenterTab: 'file',
            maximized: true,
            leftSidebarOpen: true,
            rightPanelOpen: true,
            viewportWidth: 1920,
        });
        expect(maxDoc).toEqual({
            splitActive: false,
            showChat: false,
            showDoc: true,
            showLeftTree: false,
            showRightPanel: false,
            autoFoldLeft: false,
        });
    });

    it('merges task & global sessions with live statuses and computes running/attention counts', () => {
        const now = Date.now();
        const liveSessions: Record<string, any> = {
            'sess-run': {
                id: 'sess-run',
                active: true,
                thinking: true,
                thinkingAt: now,
                updatedAt: now,
                seq: 3,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/p1/tasks/01',
                    summary: { text: 'Running task' },
                    goalBoard: { featurePath: '/projects/p1', taskId: '01' },
                },
                agentState: {},
            },
            'sess-perm': {
                id: 'sess-perm',
                active: true,
                thinking: false,
                updatedAt: now - 1000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/p1',
                    summary: { text: 'Need permission' },
                    goalBoard: { featurePath: '/projects/p1' },
                },
                agentState: {
                    requests: { r1: { tool: 'bash', arguments: {} } },
                },
            },
        };

        const taskSessions = buildTaskTreeSessions(
            [{ sessionId: 'sess-hist', title: 'Old run', directory: '/projects/p1/tasks/01', updatedAt: now - 5000, executed: true }],
            [],
            liveSessions,
            new Set(),
            true,
            { machineId: 'm1', featurePath: '/projects/p1', taskId: '01', directory: '/projects/p1/tasks/01' },
        );
        expect(taskSessions.map(s => [s.sessionId, s.status])).toEqual([
            ['sess-run', 'running'],
            ['sess-hist', 'history'],
        ]);

        const globalSessions = buildGlobalTreeSessions(
            [] as GoalTaskSession[],
            liveSessions,
            new Set(),
            true,
            'm1',
            '/projects/p1',
        );
        expect(globalSessions.map(s => [s.sessionId, s.status])).toEqual([['sess-perm', 'attention']]);

        const counts = computeFeatureLiveCounts(globalSessions, { '01': taskSessions });
        expect(counts).toEqual({ running: 1, attention: 1, totalSessions: 3 });

        expect(classifySessionStatus('missing', liveSessions, new Set(), true)).toBe('history');
        expect(sessionMatchesStatusFilter('running', 'running')).toBe(true);
        expect(sessionMatchesStatusFilter('attention', 'running')).toBe(false);
        expect(sessionMatchesStatusFilter('attention', 'attention')).toBe(true);
        expect(sessionMatchesStatusFilter('failed', 'attention')).toBe(true);

        const t1 = makeTask('01', { title: 'API gateway', status: 'pending' });
        expect(taskMatchesFilter(t1, taskSessions, 'gateway', 'running', false)).toBe(true);
        expect(taskMatchesFilter(t1, taskSessions, 'other', 'all', false)).toBe(false);
        expect(taskMatchesFilter(t1, taskSessions, 'other', 'all', true)).toBe(true);

        expect(stripLeadingTaskCode('01 · 代领月度抵用金与素材采集', '01')).toBe('代领月度抵用金与素材采集');
        expect(stripLeadingTaskCode('TASK 02 - 部署限流API网关', '02')).toBe('部署限流API网关');
        expect(stripLeadingTaskCode('终验任务 A：交付与原件确认', '01')).toBe('终验任务 A：交付与原件确认');
    });
});
