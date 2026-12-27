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
    buildActiveSessionForest,
    buildChildrenByParent,
    buildExternalWorkspaceSearchHits,
    buildGlobalTreeSessions,
    buildLibraryProjectMatches,
    buildProjectFlatSessions,
    buildTaskTreeSessions,
    childMatchesQuery,
    classifySessionStatus,
    collectAllWorkspaceFeatures,
    computeFeatureLiveCounts,
    computeProjectFlatCounts,
    filterNestedProjectFlatSessions,
    groupActiveWorkspaceProjects,
    resolveActiveWorkspaceFeatures,
    resolveSessionGoalScope,
    workspaceChatScopes,
    resolveCenterSplitLayout,
    sessionMatchesStatusFilter,
    sessionRowMatchesFilter,
    sessionRowMatchesQuery,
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
        expect(stripLeadingTaskCode('09 · 页面结构与内容决策', '03')).toBe('页面结构与内容决策');
        expect(stripLeadingTaskCode('TASK 12 - 风格库并入', '06')).toBe('风格库并入');
        expect(stripLeadingTaskCode('02. 接入验证', '03')).toBe('接入验证');
        expect(stripLeadingTaskCode('2.0 架构重构', '02')).toBe('2.0 架构重构');
        expect(stripLeadingTaskCode('2.0 架构重构', '03')).toBe('2.0 架构重构');
        expect(stripLeadingTaskCode('16:9 宣传片导出', '01')).toBe('16:9 宣传片导出');
        expect(stripLeadingTaskCode('1-3 天灰度方案', '01')).toBe('1-3 天灰度方案');
        expect(stripLeadingTaskCode('2026 Roadmap', '03')).toBe('2026 Roadmap');
        expect(stripLeadingTaskCode('3 天完成上线', '01')).toBe('3 天完成上线');
        expect(stripLeadingTaskCode('终验任务 A：交付与原件确认', '01')).toBe('终验任务 A：交付与原件确认');
    });

    it('builds active parent-child session forest across delegated, linked, sideChat, and goalBoard children while excluding ordinary forks and cycles', () => {
        const now = Date.now();
        const projects: GoalProject[] = [
            {
                ...makeProject('kling45', [
                    { path: '/projects/kling45/features/deconstruct', title: '视频拆解' },
                ]),
                title: '可灵 4.5',
            },
            {
                ...makeProject('happy'),
                title: 'Happy / Paws',
                engineeringPath: '/repos/happy',
            },
            {
                ...makeProject('shared-a'),
                title: '共享仓 A',
                engineeringPath: '/repos/shared',
            },
            {
                ...makeProject('shared-b'),
                title: '共享仓 B',
                engineeringPath: '/repos/shared',
            },
        ];

        const liveSessions: Record<string, any> = {
            // Idle parent that owns a running delegated child + a completed linked child -> MUST appear as active root!
            'parent-idle': {
                id: 'parent-idle',
                active: false,
                thinking: false,
                updatedAt: now - 10_000,
                seq: 4,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/kling45/features/deconstruct',
                    flavor: 'antigravity',
                    summary: { text: '可灵样板审片主控' },
                    goalBoard: { featurePath: '/projects/kling45/features/deconstruct' },
                    delegationV2: {
                        tasks: [
                            {
                                id: 'dt-1',
                                parentSessionId: 'parent-idle',
                                childSessionId: 'child-delegated',
                                title: 'Playwright 审片截图',
                                status: 'running',
                                agent: 'codex',
                                roleName: 'Reviewer',
                                updatedAt: now - 1000,
                            },
                            {
                                id: 'dt-unhydrated',
                                parentSessionId: 'parent-idle',
                                title: '待回复子任务',
                                status: 'waiting-for-input',
                                agent: 'claude',
                                updatedAt: now - 500,
                            },
                        ],
                    },
                },
            },
            'child-delegated': {
                id: 'child-delegated',
                active: true,
                thinking: true,
                updatedAt: now - 1000,
                seq: 3,
                metadata: {
                    machineId: 'm1',
                    path: '/repos/kling45-worktree',
                    flavor: 'codex',
                    parentSessionId: 'parent-idle',
                    linkedChildSession: true,
                    summary: { text: 'Playwright 审片截图' },
                },
            },
            'child-linked': {
                id: 'child-linked',
                active: true,
                thinking: false,
                updatedAt: now - 4000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/repos/kling45-worktree',
                    flavor: 'antigravity',
                    parentSessionId: 'parent-idle',
                    linkedChildSession: true,
                    summary: { text: '独立子会话已完成' },
                },
            },
            'child-side': {
                id: 'child-side',
                active: true,
                thinking: true,
                updatedAt: now - 2000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/kling45/features/deconstruct',
                    flavor: 'claude',
                    sideChat: { version: 1, parentSessionId: 'parent-idle' },
                    summary: { text: '侧边追问' },
                },
            },
            // Ordinary user fork (parentSessionId WITHOUT linkedChildSession: true) -> must NOT attach under parent-idle!
            'ordinary-fork': {
                id: 'ordinary-fork',
                active: true,
                thinking: true,
                updatedAt: now - 3000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/repos/happy/packages/happy-app',
                    flavor: 'codex',
                    parentSessionId: 'parent-idle',
                    summary: { text: 'Happy 仓普通 Fork 会话' },
                },
            },
            // Independent session on ambiguous shared repo -> remains independent (no false project tag)
            'indie-shared': {
                id: 'indie-shared',
                active: true,
                thinking: true,
                updatedAt: now - 6000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/repos/shared/sub',
                    flavor: 'antigravity',
                    summary: { text: '共享仓独立会话' },
                },
            },
            // Orphan running child whose parent is missing/archived -> must be promoted to top-level so it is never hidden
            'orphan-child': {
                id: 'orphan-child',
                active: true,
                thinking: true,
                updatedAt: now - 7000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/tmp/other',
                    flavor: 'codex',
                    parentSessionId: 'archived-parent',
                    linkedChildSession: true,
                    summary: { text: '孤儿运行子会话' },
                },
            },
            // Cycle guard: mutual parent pointers must never loop infinitely
            'cyc-a': {
                id: 'cyc-a',
                active: true,
                thinking: false,
                updatedAt: now - 20_000,
                seq: 1,
                metadata: {
                    machineId: 'm1',
                    path: '/tmp/cyc',
                    parentSessionId: 'cyc-b',
                    linkedChildSession: true,
                    summary: { text: 'Cycle A' },
                },
            },
            'cyc-b': {
                id: 'cyc-b',
                active: true,
                thinking: false,
                updatedAt: now - 20_000,
                seq: 1,
                metadata: {
                    machineId: 'm1',
                    path: '/tmp/cyc',
                    parentSessionId: 'cyc-a',
                    linkedChildSession: true,
                    summary: { text: 'Cycle B' },
                },
            },
        };

        const full = buildActiveSessionForest({
            liveSessions,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
            projects,
            includeIndependent: true,
        });

        // Order: attention first ('parent-idle' has waiting-for-input child), then running roots by recency.
        expect(full.items.map(i => i.sessionId)).toEqual(['parent-idle', 'ordinary-fork', 'indie-shared', 'orphan-child']);
        expect(full.counts).toEqual({
            total: 4,
            running: 4,
            attention: 1,
            unread: 0,
            independentHidden: 0,
        });

        // parent-idle has deduplicated children (child-delegated not double-counted by linkedChildSession)
        const parentRow = full.items[0];
        expect(parentRow.projectTitle).toBe('可灵 4.5');
        expect(parentRow.directGoalScope).toEqual({
            projectPath: '/projects/kling45',
            featurePath: '/projects/kling45/features/deconstruct',
            taskId: undefined,
        });
        expect(parentRow.children.map(c => c.id)).toEqual([
            'delegated:dt-unhydrated',
            'session:child-delegated',
            'session:child-side',
            'session:child-linked',
        ]);
        expect(parentRow.attentionChildCount).toBe(1);
        expect(parentRow.runningChildCount).toBe(2);

        // ordinary-fork uniquely matched Happy / Paws via engineeringPath without claiming directGoalScope
        const forkRow = full.items[1];
        expect(forkRow.projectTitle).toBe('Happy / Paws');
        expect(forkRow.isIndependent).toBe(false);
        expect(forkRow.directGoalScope).toBeUndefined();

        // indie-shared stays independent because /repos/shared belongs to 2 projects (ambiguous)
        expect(full.items[2].projectTitle).toBeNull();
        expect(full.items[2].isIndependent).toBe(true);

        // Goal-only toggle hides independent sessions and reports independentHidden
        const goalOnly = buildActiveSessionForest({
            liveSessions,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
            projects,
            includeIndependent: false,
        });
        expect(goalOnly.items.map(i => i.sessionId)).toEqual(['parent-idle', 'ordinary-fork']);
        expect(goalOnly.counts.independentHidden).toBe(2);

        // Search matches child title/roleName and attention filter keeps only attention items while preserving counts
        const filtered = buildActiveSessionForest({
            liveSessions,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
            projects,
            includeIndependent: true,
            filter: 'attention',
            query: 'Reviewer',
        });
        expect(filtered.items.map(i => i.sessionId)).toEqual(['parent-idle']);
        expect(filtered.counts.total).toBe(4);
        expect(filtered.counts.attention).toBe(1);
    });

    it('resolves task subdir sessions against loaded boards for exact taskCode and directGoalScope', () => {
        const project: GoalProject = {
            ...makeProject('kling45', [
                { path: '/projects/kling45/features/repo', title: 'Repo' },
            ]),
            title: '可灵 4.5',
        };
        const task03 = makeTask('GFT-abcd1234', {
            code: 'TASK 03',
            title: '实现检索 CLI',
            indexPath: '/projects/kling45/features/repo/tasks/03-cli/index.md',
        });
        const session: any = {
            id: 's-task-03',
            updatedAt: 1000,
            metadata: {
                machineId: 'm1',
                path: '/projects/kling45/features/repo/tasks/03-cli',
                summary: { text: 'CLI 讨论' },
            },
        };
        const resolved = resolveSessionGoalScope(session, [project], {
            '/projects/kling45/features/repo': { snapshot: { tasks: [task03] } },
        });
        expect(resolved).toEqual({
            projectTitle: '可灵 4.5',
            taskCode: '03',
            isIndependent: false,
            directGoalScope: {
                projectPath: '/projects/kling45',
                featurePath: '/projects/kling45/features/repo',
                taskId: 'GFT-abcd1234',
            },
        });

        // Subdirectory inside task folder keeps projectTitle/taskCode for display but omits directGoalScope (projectSessionMatchesTask requires exact directory)
        const subdirResolved = resolveSessionGoalScope(
            { ...session, metadata: { ...session.metadata, path: '/projects/kling45/features/repo/tasks/03-cli/src' } },
            [project],
            { '/projects/kling45/features/repo': { snapshot: { tasks: [task03] } } },
        );
        expect(subdirResolved).toEqual({
            projectTitle: '可灵 4.5',
            taskCode: '03',
            isIndependent: false,
            directGoalScope: undefined,
        });

        // Absent from availableScopePaths (e.g. library-deleted project) omits directGoalScope
        const unavailable = resolveSessionGoalScope(
            session,
            [project],
            { '/projects/kling45/features/repo': { snapshot: { tasks: [task03] } } },
            undefined,
            new Set(['/projects/other']),
        );
        expect(unavailable.directGoalScope).toBeUndefined();
    });

    it('preserves delegated starting/running on idle liveChild, links via executionSessionId, excludes promoted/preparing sideChats, and keeps depth-4 active descendants', () => {
        const now = Date.now();
        const liveSessions: Record<string, any> = {
            'parent-logical': {
                id: 'parent-logical',
                executionSessionId: 'parent-exec',
                active: false,
                thinking: false,
                updatedAt: now - 5000,
                seq: 3,
                metadata: {
                    machineId: 'm1',
                    path: '/tmp/work',
                    summary: { text: '逻辑父会话' },
                    delegationV2: {
                        tasks: [
                            {
                                id: 'dt-starting',
                                parentSessionId: 'parent-exec',
                                childSessionId: 'child-idle-live',
                                title: '刚拉起的委派任务',
                                status: 'starting',
                                agent: 'codex',
                                updatedAt: now - 1000,
                            },
                        ],
                    },
                },
            },
            'child-idle-live': {
                id: 'child-idle-live',
                active: false,
                thinking: false,
                updatedAt: now - 1000,
                seq: 1,
                metadata: {
                    machineId: 'm1',
                    path: '/tmp/work',
                    parentSessionId: 'parent-exec',
                    linkedChildSession: true,
                    summary: { text: '刚拉起的委派任务' },
                },
            },
            'child-via-exec': {
                id: 'child-via-exec',
                active: true,
                thinking: false,
                updatedAt: now - 2000,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/tmp/work',
                    parentSessionId: 'parent-exec',
                    linkedChildSession: true,
                    summary: { text: '按 executionSessionId 关联的子会话' },
                },
            },
            'side-promoted': {
                id: 'side-promoted',
                active: true,
                thinking: true,
                updatedAt: now - 500,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/tmp/work',
                    sideChat: { version: 1, parentSessionId: 'parent-logical', promotedAt: now - 100 },
                    summary: { text: '已提升为独立的侧边会话' },
                },
            },
            'side-preparing': {
                id: 'side-preparing',
                active: true,
                thinking: true,
                updatedAt: now - 400,
                seq: 1,
                metadata: {
                    machineId: 'm1',
                    path: '/tmp/work',
                    sideChat: { version: 1, parentSessionId: 'parent-logical', preparing: true },
                    summary: { text: '准备中的侧边会话' },
                },
            },
            // Depth-4 chain: d0 -> d1 -> d2 -> d3 -> d4 (running)
            d0: { id: 'd0', active: false, thinking: false, updatedAt: now - 9000, seq: 1, metadata: { machineId: 'm1', path: '/tmp/d', summary: { text: 'D0' } } },
            d1: { id: 'd1', active: false, thinking: false, updatedAt: now - 8000, seq: 1, metadata: { machineId: 'm1', path: '/tmp/d', parentSessionId: 'd0', linkedChildSession: true, summary: { text: 'D1' } } },
            d2: { id: 'd2', active: false, thinking: false, updatedAt: now - 7000, seq: 1, metadata: { machineId: 'm1', path: '/tmp/d', parentSessionId: 'd1', linkedChildSession: true, summary: { text: 'D2' } } },
            d3: { id: 'd3', active: false, thinking: false, updatedAt: now - 6000, seq: 1, metadata: { machineId: 'm1', path: '/tmp/d', parentSessionId: 'd2', linkedChildSession: true, summary: { text: 'D3' } } },
            d4: { id: 'd4', active: true, thinking: true, updatedAt: now - 100, seq: 2, metadata: { machineId: 'm1', path: '/tmp/d', parentSessionId: 'd3', linkedChildSession: true, summary: { text: 'D4 活跃叶节点' } } },
        };

        const forest = buildActiveSessionForest({
            liveSessions,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
            projects: [],
            includeIndependent: true,
        });

        const parent = forest.items.find(i => i.sessionId === 'parent-logical');
        expect(parent).toBeDefined();
        expect(parent?.runningChildCount).toBe(1);
        expect(parent?.children.map(c => [c.sessionId, c.status])).toEqual([
            ['child-idle-live', 'running'],
            ['child-via-exec', 'completed'],
        ]);
        // Promoted and preparing sideChats are NOT nested as children of parent-logical
        expect(parent?.children.some(c => c.sessionId === 'side-promoted' || c.sessionId === 'side-preparing')).toBe(false);
        expect(forest.items.some(i => i.sessionId === 'side-promoted')).toBe(true);

        // Depth-4 active descendant keeps d0 active and surfaces d4
        const d0 = forest.items.find(i => i.sessionId === 'd0');
        expect(d0).toBeDefined();
        expect(d0?.children.some(c => c.sessionId === 'd4' && c.status === 'running')).toBe(true);
    });

    it('factors nested childrenByParent into live counts, status filtering, and query search without double counting', () => {
        const now = Date.now();
        const childrenByParent = buildChildrenByParent({
            liveSessions: {
                'parent-idle': {
                    id: 'parent-idle',
                    active: false,
                    thinking: false,
                    updatedAt: now - 5000,
                    seq: 2,
                    metadata: {
                        machineId: 'm1',
                        path: '/projects/a/tasks/01',
                        summary: { text: '主会话' },
                        delegationV2: {
                            tasks: [
                                {
                                    id: 'dt-attn',
                                    parentSessionId: 'parent-idle',
                                    childSessionId: 'child-attn',
                                    title: '权限等待子会话',
                                    roleName: 'Code Reviewer',
                                    status: 'waiting-for-input',
                                    agent: 'codex',
                                    updatedAt: now - 100,
                                },
                            ],
                        },
                    },
                } as any,
                'child-attn': {
                    id: 'child-attn',
                    active: true,
                    thinking: false,
                    updatedAt: now - 100,
                    seq: 2,
                    metadata: {
                        machineId: 'm1',
                        path: '/repos/worktree',
                        parentSessionId: 'parent-idle',
                        linkedChildSession: true,
                        summary: { text: '权限等待子会话' },
                    },
                    agentState: {
                        requests: { r1: { tool: 'bash', arguments: {}, createdAt: now - 100 } },
                    },
                } as any,
            },
            unread: new Set(),
            connected: true,
            machineId: 'm1',
            projects: [],
        });

        const parentRow = {
            sessionId: 'parent-idle',
            title: '主会话',
            displayTitle: '主会话',
            directory: '/projects/a/tasks/01',
            updatedAt: now - 5000,
            executed: true,
            status: 'idle' as const,
        };
        const duplicatedChildRow = {
            sessionId: 'child-attn',
            title: '权限等待子会话',
            displayTitle: '权限等待子会话',
            directory: '/projects/a/tasks/01',
            updatedAt: now - 100,
            executed: true,
            status: 'attention' as const,
        };
        const task: GoalTask = {
            id: 't1',
            code: '01',
            title: 'Parent Task',
            status: 'pending',
            goal: 'Check nested child matching',
            indexPath: '/projects/a/tasks/01/index.md',
            dependencies: [],
            expectedDeliverables: [],
            artifacts: [],
            execution: { state: 'never' },
        };

        expect(computeFeatureLiveCounts([], { t1: [parentRow] }, childrenByParent)).toEqual({
            running: 0,
            attention: 1,
            totalSessions: 1,
        });
        // A child also listed directly in the same scope must not be double-counted.
        expect(computeFeatureLiveCounts([], { t1: [parentRow, duplicatedChildRow] }, childrenByParent)).toEqual({
            running: 0,
            attention: 1,
            totalSessions: 2,
        });
        expect(sessionRowMatchesFilter(parentRow, 'attention', childrenByParent)).toBe(true);
        expect(sessionRowMatchesFilter(parentRow, 'running', childrenByParent)).toBe(false);
        expect(sessionRowMatchesQuery(parentRow, '权限等待', childrenByParent)).toBe(true);
        expect(sessionRowMatchesQuery(parentRow, 'code reviewer', childrenByParent)).toBe(true);
        expect(taskMatchesFilter(task, [parentRow], '权限等待', 'attention', false, childrenByParent)).toBe(true);
        expect(taskMatchesFilter(task, [parentRow], '权限等待', 'running', false, childrenByParent)).toBe(false);
    });

    it('propagates per-project showGoalTree and flattens project/feature/task sessions by recency with specificity dedup', () => {
        const projects: GoalProject[] = [
            {
                projectPath: '/p-flat',
                title: 'Flat Project',
                direct: { featurePath: '/p-flat', title: 'Flat Project' },
                features: [],
            },
            {
                projectPath: '/p-goal',
                title: 'Goal Project',
                features: [
                    { featurePath: '/p-goal/features/f1', title: '子目标一' },
                ],
            },
        ];
        const library: ProjectLibraryEntry[] = [
            { machineId: 'm1', kind: 'project', projectPath: '/p-goal', favorite: true, state: 'active', showGoalTree: true },
            { machineId: 'm1', kind: 'project', projectPath: '/p-flat', favorite: true, state: 'active' },
        ];
        const { all, active } = resolveActiveWorkspaceFeatures(projects, library);
        const scopes = workspaceChatScopes(active, all);
        const groups = groupActiveWorkspaceProjects(scopes, projects);

        expect(groups.find(g => g.projectPath === '/p-flat')?.showGoalTree).toBe(false);
        expect(groups.find(g => g.projectPath === '/p-goal')?.showGoalTree).toBe(true);

        const goalGroup = groups.find(g => g.projectPath === '/p-goal')!;
        const featScope = goalGroup.features[0];
        const taskA: GoalTask = {
            id: 't1',
            code: 'TASK 01',
            title: '01 · 梳理方案',
            status: 'running',
            goal: 'Goal',
            indexPath: '/p-goal/features/f1/tasks/01/index.md',
            dependencies: [],
            expectedDeliverables: [],
            artifacts: [],
            execution: { state: 'never' },
        };
        const flat = buildProjectFlatSessions(
            {
                scope: goalGroup.projectScope,
                globalRows: [
                    { sessionId: 's-proj', title: '项目主会话', displayTitle: '项目主会话', directory: '/p-goal', updatedAt: 200, executed: true, status: 'completed' },
                    { sessionId: 's-shared', title: '重复会话', displayTitle: '重复会话', directory: '/p-goal', updatedAt: 100, executed: false, status: 'history' },
                ],
                tasks: [],
                taskSessionsMap: {},
            },
            [
                {
                    scope: featScope,
                    globalRows: [
                        { sessionId: 's-feat', title: '子目标讨论', displayTitle: '子目标讨论', directory: '/p-goal/features/f1', updatedAt: 300, executed: true, status: 'idle' },
                    ],
                    tasks: [taskA],
                    taskSessionsMap: {
                        t1: [
                            { sessionId: 's-shared', title: '任务执行会话', displayTitle: '任务执行会话', directory: '/p-goal/features/f1/tasks/01', updatedAt: 400, executed: true, status: 'running' },
                        ],
                    },
                },
            ],
        );

        expect(flat.map(item => item.session.sessionId)).toEqual(['s-shared', 's-feat', 's-proj']);
        expect(flat[0].task?.id).toBe('t1');
        expect(flat[0].contextLabel).toBe('01 · 梳理方案');
        expect(flat[0].session.status).toBe('running');
        expect(flat[1].task).toBeUndefined();
        expect(flat[1].contextLabel).toBe('子目标一');
        expect(flat[2].contextLabel).toBeUndefined();

        const counts = computeProjectFlatCounts(flat, {
            's-feat': [
                { id: 'session:child-1', sessionId: 'child-1', title: '待处理子会话', status: 'attention', updatedAt: 500, kind: 'delegated' },
                { id: 'session:s-shared', sessionId: 's-shared', title: '已去重', status: 'running', updatedAt: 400, kind: 'goalChild' },
            ],
        });
        expect(counts).toEqual({ running: 1, attention: 1, totalSessions: 3 });

        // When childrenByParent is passed to buildProjectFlatSessions, same-project children are folded
        // under their parent, effective activity bubbles the parent up, and counts stay exact.
        const deduped = buildProjectFlatSessions(
            {
                scope: goalGroup.projectScope,
                globalRows: [
                    { sessionId: 's-proj', title: '项目主会话', displayTitle: '项目主会话', directory: '/p-goal', updatedAt: 350, executed: true, status: 'completed' },
                    { sessionId: 's-orphan-child', title: '跨项目子会话', displayTitle: '跨项目子会话', directory: '/p-goal', updatedAt: 150, executed: true, status: 'idle' },
                ],
                tasks: [],
                taskSessionsMap: {},
            },
            [
                {
                    scope: featScope,
                    globalRows: [
                        { sessionId: 's-feat', title: '父会话', displayTitle: '父会话', directory: '/p-goal/features/f1', updatedAt: 200, executed: true, status: 'attention' },
                    ],
                    tasks: [taskA],
                    taskSessionsMap: {
                        t1: [
                            { sessionId: 's-child', title: '同项目子会话', displayTitle: '同项目子会话', directory: '/p-goal/features/f1/tasks/01', updatedAt: 500, executed: true, status: 'running' },
                            { sessionId: 's-grandchild', title: '同项目孙会话', displayTitle: '同项目孙会话', directory: '/p-goal/features/f1/tasks/01', updatedAt: 480, executed: true, status: 'idle' },
                        ],
                    },
                },
            ],
            {
                's-feat': [
                    { id: 'session:s-child', sessionId: 's-child', title: '同项目子会话', status: 'running', updatedAt: 500, kind: 'delegated' },
                    { id: 'session:s-grandchild', sessionId: 's-grandchild', title: '同项目孙会话', status: 'idle', updatedAt: 480, kind: 'linked' },
                ],
                's-child': [
                    { id: 'session:s-grandchild', sessionId: 's-grandchild', title: '同项目孙会话', status: 'idle', updatedAt: 480, kind: 'linked' },
                ],
                'external-parent-not-in-project': [
                    { id: 'session:s-orphan-child', sessionId: 's-orphan-child', title: '跨项目子会话', status: 'idle', updatedAt: 150, kind: 'linked' },
                ],
            },
        );
        // s-child & s-grandchild are folded under s-feat; s-orphan-child stays because its parent is outside this project;
        // s-feat bubbles above s-proj via its active child's updatedAt (500 > 350) while preserving its own updatedAt (200).
        expect(deduped.map(item => item.session.sessionId)).toEqual(['s-feat', 's-proj', 's-orphan-child']);
        expect(deduped[0].session.updatedAt).toBe(200);
        expect(computeProjectFlatCounts(deduped, {
            's-feat': [
                { id: 'session:s-child', sessionId: 's-child', title: '同项目子会话', status: 'running', updatedAt: 500, kind: 'delegated' },
                { id: 'session:s-grandchild', sessionId: 's-grandchild', title: '同项目孙会话', status: 'idle', updatedAt: 480, kind: 'linked' },
            ],
        })).toEqual({ running: 1, attention: 1, totalSessions: 3 });

        // Cycle safeguard: a malformed 2-cycle keeps the newer session as root regardless of input order.
        const cycA = { session: { sessionId: 'cyc-a', title: 'A', displayTitle: 'A', directory: '/p-goal', updatedAt: 600, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        const cycB = { session: { sessionId: 'cyc-b', title: 'B', displayTitle: 'B', directory: '/p-goal', updatedAt: 400, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        const cycMap = {
            'cyc-a': [{ id: 'session:cyc-b', sessionId: 'cyc-b', title: 'B', status: 'idle' as const, updatedAt: 400, kind: 'linked' as const }],
            'cyc-b': [{ id: 'session:cyc-a', sessionId: 'cyc-a', title: 'A', status: 'idle' as const, updatedAt: 600, kind: 'linked' as const }],
        };
        expect(filterNestedProjectFlatSessions([cycA, cycB], cycMap).map(item => item.session.sessionId)).toEqual(['cyc-a']);
        expect(filterNestedProjectFlatSessions([cycB, cycA], cycMap).map(item => item.session.sessionId)).toEqual(['cyc-a']);

        // Non-flattened direct-only graph { P: [C], C: [G] }: keeping P only hides C (directly rendered under P)
        // and preserves G as a reachable row instead of vanishing it.
        const rowP = { session: { sessionId: 'nf-p', title: 'P', displayTitle: 'P', directory: '/p-goal', updatedAt: 100, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        const rowC = { session: { sessionId: 'nf-c', title: 'C', displayTitle: 'C', directory: '/p-goal', updatedAt: 300, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        const rowG = { session: { sessionId: 'nf-g', title: 'G', displayTitle: 'G', directory: '/p-goal', updatedAt: 200, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        expect(filterNestedProjectFlatSessions([rowP, rowC, rowG], {
            'nf-p': [{ id: 'session:nf-c', sessionId: 'nf-c', title: 'C', status: 'idle', updatedAt: 0, kind: 'delegated' }],
            'nf-c': [{ id: 'session:nf-g', sessionId: 'nf-g', title: 'G', status: 'idle', updatedAt: 200, kind: 'delegated' }],
        }).map(item => item.session.sessionId)).toEqual(['nf-p', 'nf-g']);

        // Folded history updatedAt fallback + NaN safety in sorting.
        const rowNan = { session: { sessionId: 'nan-s', title: 'NaN', displayTitle: 'NaN', directory: '/p-goal', updatedAt: Number.NaN, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        const rowHistParent = { session: { sessionId: 'hist-p', title: 'HistParent', displayTitle: 'HistParent', directory: '/p-goal', updatedAt: 50, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        const rowHistChild = { session: { sessionId: 'hist-c', title: 'HistChild', displayTitle: 'HistChild', directory: '/p-goal', updatedAt: 900, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        const rowMiddle = { session: { sessionId: 'mid-s', title: 'Mid', displayTitle: 'Mid', directory: '/p-goal', updatedAt: 400, executed: true, status: 'idle' as const }, scope: goalGroup.projectScope };
        expect(filterNestedProjectFlatSessions([rowNan, rowMiddle, rowHistParent, rowHistChild], {
            'hist-p': [{ id: 'session:hist-c', sessionId: 'hist-c', title: 'HistChild', status: 'idle', updatedAt: 0, kind: 'delegated' }],
        }).map(item => item.session.sessionId)).toEqual(['hist-p', 'mid-s', 'nan-s']);
    });

    it('matches GFT task IDs, legacyIds, and child agent/role labels in taskMatchesFilter and childMatchesQuery', () => {
        const task: GoalTask = {
            id: 'GFT-sf7e23ed',
            legacyIds: ['legacy-img-03'],
            code: '03',
            title: '03 · Image OPS 讨论',
            status: 'review',
            goal: '讨论生图选路与复用',
            indexPath: '/projects/jacky-skills/features/image-effect-exploration/tasks/03/index.md',
            dependencies: [],
            expectedDeliverables: [],
            artifacts: [],
            execution: { state: 'submitted' },
        };
        expect(taskMatchesFilter(task, [], 'gft-sf7e23ed', 'all', false)).toBe(true);
        expect(taskMatchesFilter(task, [], 'legacy-img-03', 'all', false)).toBe(true);
        expect(taskMatchesFilter(task, [], 'GFT-00000000', 'all', false)).toBe(false);

        const child = {
            id: 'session:c1',
            sessionId: 'c1',
            title: '选路边界复核',
            roleName: '只读审查员',
            agent: 'Codex',
            status: 'running' as const,
            updatedAt: 100,
            kind: 'delegated' as const,
            directGoalScope: { projectPath: '/projects/jacky-skills', featurePath: '/projects/jacky-skills/features/image-effect-exploration', taskId: 'GFT-sf7e23ed' },
        };
        expect(childMatchesQuery(child, 'codex')).toBe(true);
        expect(childMatchesQuery(child, '只读审查')).toBe(true);
        expect(childMatchesQuery(child, '选路边界')).toBe(true);
        expect(childMatchesQuery(child, 'gft-sf7e23ed')).toBe(true);
        expect(childMatchesQuery(child, '无关词')).toBe(false);
    });

    it('searches unpinned projects, subprojects, GFT tasks, and Goal-scoped live & child sessions without duplicating visible items or leaking independent sessions', () => {
        const now = Date.now();
        const projects: GoalProject[] = [
            {
                projectPath: '/projects/pinned',
                title: 'Pinned Project',
                direct: { featurePath: '/projects/pinned', title: 'Pinned Project' },
                features: [],
            },
            {
                projectPath: '/projects/jacky-skills',
                title: 'jacky-skills',
                features: [
                    { featurePath: '/projects/jacky-skills/features/android-ops', title: 'Android OPS' },
                    { featurePath: '/projects/jacky-skills/features/image-effect-exploration', title: '图片效果探索' },
                ],
            },
            {
                projectPath: '/projects/archived-one',
                title: 'Archived Image Lab',
                direct: { featurePath: '/projects/archived-one', title: 'Archived Image Lab' },
                features: [],
            },
        ];
        const liveSessions: Record<string, any> = {
            'sess-pinned': {
                id: 'sess-pinned',
                active: true,
                thinking: false,
                updatedAt: now - 10,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/pinned',
                    goalBoard: { featurePath: '/projects/pinned' },
                    summary: { text: 'Image OPS 置顶已有会话' },
                },
            },
            'sess-img-parent': {
                id: 'sess-img-parent',
                active: true,
                thinking: false,
                updatedAt: now - 50,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/projects/jacky-skills/features/image-effect-exploration/tasks/03',
                    flavor: 'antigravity',
                    goalBoard: {
                        featurePath: '/projects/jacky-skills/features/image-effect-exploration',
                        taskId: 'GFT-sf7e23ed',
                    },
                    summary: { text: '认可入口，分两阶段推进' },
                    delegationV2: {
                        tasks: [
                            {
                                id: 'dt-1',
                                parentSessionId: 'sess-img-parent',
                                childSessionId: 'child-img-review',
                                title: 'Codex 审查：Image OPS 选路边界',
                                roleName: '只读复核',
                                status: 'running',
                                agent: 'codex',
                                updatedAt: now - 20,
                            },
                            {
                                id: 'dt-2',
                                parentSessionId: 'sess-img-parent',
                                childSessionId: 'child-unrelated',
                                title: '图库样式微调',
                                status: 'completed',
                                agent: 'antigravity',
                                updatedAt: now - 30,
                            },
                        ],
                    },
                },
                agentState: {
                    requests: { r1: { tool: 'bash', arguments: {}, createdAt: now - 40 } },
                },
            },
            'child-img-review': {
                id: 'child-img-review',
                active: true,
                thinking: true,
                updatedAt: now - 20,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/repos/worktree-img',
                    flavor: 'codex',
                    parentSessionId: 'sess-img-parent',
                    linkedChildSession: true,
                    summary: { text: 'Codex 审查：Image OPS 选路边界' },
                },
            },
            'child-unrelated': {
                id: 'child-unrelated',
                active: false,
                thinking: false,
                updatedAt: now - 30,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/repos/worktree-other',
                    flavor: 'antigravity',
                    parentSessionId: 'sess-img-parent',
                    linkedChildSession: true,
                    summary: { text: '图库样式微调' },
                },
            },
            'sess-independent': {
                id: 'sess-independent',
                active: true,
                thinking: true,
                updatedAt: now - 5,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/Users/jacky/scratch',
                    summary: { text: 'Image OPS 独立闲聊' },
                },
            },
        };
        const availableScopePaths = new Set([
            '/projects/pinned',
            '/projects/jacky-skills',
            '/projects/jacky-skills/features/android-ops',
            '/projects/jacky-skills/features/image-effect-exploration',
        ]);
        const childrenByParent = buildChildrenByParent({
            liveSessions,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
            projects,
            availableScopePaths,
        });
        const catalogTargets = [
            {
                kind: 'task' as const,
                projectPath: '/projects/jacky-skills',
                featurePath: '/projects/jacky-skills/features/image-effect-exploration',
                taskId: 'GFT-sf7e23ed',
                title: '03 · Image OPS 讨论',
                projectTitle: 'jacky-skills',
                featureTitle: '图片效果探索',
            },
            {
                kind: 'project' as const,
                projectPath: '/projects/archived-one',
                featurePath: '/projects/archived-one',
                title: 'Archived Image Lab',
                projectTitle: 'Archived Image Lab',
            },
        ];

        // Even when jacky-skills is ephemerally mounted with android-ops only, image-effect-exploration is NOT visible yet and must surface.
        const hits = buildExternalWorkspaceSearchHits({
            query: 'Image OPS',
            filter: 'all',
            projects,
            catalogTargets,
            visibleProjectPaths: new Set(['/projects/pinned', '/projects/jacky-skills']),
            visibleFeaturePaths: new Set(['/projects/pinned', '/projects/jacky-skills/features/android-ops']),
            visibleSessionIds: new Set(['sess-pinned']),
            availableScopePaths,
            liveSessions,
            childrenByParent,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
        });

        expect(hits.map(h => h.id)).toEqual([
            'task:/projects/jacky-skills/features/image-effect-exploration:GFT-sf7e23ed',
            'session:sess-img-parent',
            'child:child-img-review',
        ]);
        const parentHit = hits.find(h => h.id === 'session:sess-img-parent');
        expect(parentHit?.kind === 'session' && parentHit.directGoalScope).toEqual({
            projectPath: '/projects/jacky-skills',
            featurePath: '/projects/jacky-skills/features/image-effect-exploration',
            taskId: 'GFT-sf7e23ed',
        });
        const childHit = hits.find(h => h.id === 'child:child-img-review');
        expect(childHit?.kind === 'child' && childHit.directGoalScope).toBeUndefined();
        expect(childHit?.subtitle).toContain('jacky-skills / 图片效果探索 / 03 · Image OPS 讨论');
        expect(childHit?.subtitle).toContain('父：认可入口，分两阶段推进');

        // Running filter omits static Goal targets and surfaces only the running child session.
        const runningHits = buildExternalWorkspaceSearchHits({
            query: 'Image OPS',
            filter: 'running',
            projects,
            catalogTargets,
            visibleProjectPaths: new Set(['/projects/pinned']),
            visibleFeaturePaths: new Set(['/projects/pinned']),
            visibleSessionIds: new Set(['sess-pinned']),
            availableScopePaths,
            liveSessions,
            childrenByParent,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
        });
        expect(runningHits.map(h => h.id)).toEqual(['child:child-img-review']);
    });

    it('matches subprojects and GFT tasks under their owning project in buildLibraryProjectMatches without flooding top-level matches', () => {
        const projects: GoalProject[] = [
            {
                projectPath: '/projects/jacky-skills',
                title: 'jacky-skills',
                features: [
                    { featurePath: '/projects/jacky-skills/features/image-effect-exploration', title: '图片效果探索' },
                    { featurePath: '/projects/jacky-skills/features/android-ops', title: 'Android OPS' },
                ],
            },
            {
                projectPath: '/projects/other',
                title: 'Other Project',
                features: [],
            },
        ];
        const catalogTargets = [
            {
                kind: 'feature' as const,
                projectPath: '/projects/jacky-skills',
                featurePath: '/projects/jacky-skills/features/image-effect-exploration',
                title: '图片效果探索',
                projectTitle: 'jacky-skills',
                featureTitle: '图片效果探索',
            },
            {
                kind: 'task' as const,
                projectPath: '/projects/jacky-skills',
                featurePath: '/projects/jacky-skills/features/image-effect-exploration',
                taskId: 'GFT-sf7e23ed',
                title: '03 · Image OPS 讨论',
                projectTitle: 'jacky-skills',
                featureTitle: '图片效果探索',
            },
        ];

        // Searching subproject name returns jacky-skills with deduplicated feature + task subMatches.
        const byFeature = buildLibraryProjectMatches({ projects, query: '图片效果探索', catalogTargets });
        expect(byFeature).toHaveLength(1);
        expect(byFeature[0].project.projectPath).toBe('/projects/jacky-skills');
        expect(byFeature[0].projectMatched).toBe(false);
        expect(byFeature[0].subMatches.map(s => s.id)).toEqual([
            'feature:/projects/jacky-skills/features/image-effect-exploration',
            'task:/projects/jacky-skills/features/image-effect-exploration:GFT-sf7e23ed',
        ]);

        // Searching GFT ID returns the exact task subMatch.
        const byGft = buildLibraryProjectMatches({ projects, query: 'GFT-sf7e23ed', catalogTargets });
        expect(byGft).toHaveLength(1);
        expect(byGft[0].subMatches).toEqual([
            expect.objectContaining({
                kind: 'task',
                featurePath: '/projects/jacky-skills/features/image-effect-exploration',
                taskId: 'GFT-sf7e23ed',
            }),
        ]);

        // Searching top-level project name matches the project without expanding unrelated subMatches.
        const byProject = buildLibraryProjectMatches({ projects, query: 'jacky-skills', catalogTargets });
        expect(byProject).toHaveLength(1);
        expect(byProject[0].projectMatched).toBe(true);
        expect(byProject[0].subMatches).toHaveLength(0);

        // Archived sibling feature is excluded even when its parent project remains active in availableScopePaths.
        const activeOnlyScope = new Set(['/projects/jacky-skills', '/projects/jacky-skills/features/android-ops']);
        const archivedFeatureHits = buildExternalWorkspaceSearchHits({
            query: '图片效果探索',
            filter: 'all',
            projects,
            catalogTargets,
            visibleProjectPaths: new Set(),
            visibleFeaturePaths: new Set(),
            visibleSessionIds: new Set(),
            availableScopePaths: activeOnlyScope,
            liveSessions: {},
            childrenByParent: {},
            unread: new Set(),
            connected: true,
            machineId: 'm1',
        });
        expect(archivedFeatureHits).toHaveLength(0);

        const libraryArchivedFiltered = buildLibraryProjectMatches({
            projects,
            query: '图片效果探索',
            catalogTargets,
            availableScopePaths: activeOnlyScope,
        });
        expect(libraryArchivedFiltered).toHaveLength(0);
    });

    it('enforces archived/deleted scope boundaries, slug-only path matching, feature-only project roots, and per-project library subMatch cap', () => {
        const now = Date.now();
        const mixedProject: GoalProject = {
            projectPath: '/Users/demo/projects/mixed-proj',
            title: 'Mixed Project',
            direct: { featurePath: '/Users/demo/projects/mixed-proj', title: 'Mixed Project' },
            features: [
                { featurePath: '/Users/demo/projects/mixed-proj/features/active-sub', title: 'Active Sub' },
            ],
        };
        const featureOnlyProject: GoalProject = {
            projectPath: '/Users/demo/projects/feat-only',
            title: 'Feature Only',
            features: [
                { featurePath: '/Users/demo/projects/feat-only/features/sub-a', title: 'Sub A' },
            ],
        };
        const archivedProject: GoalProject = {
            projectPath: '/Users/demo/projects/archived-proj',
            title: 'Archived Proj',
            direct: { featurePath: '/Users/demo/projects/archived-proj', title: 'Archived Proj' },
            features: [],
        };
        const allProjects = [mixedProject, featureOnlyProject, archivedProject];

        // mixedProject.direct is archived, while active-sub is active; archivedProject is completely archived.
        const availableFeaturePaths = new Set([
            '/Users/demo/projects/mixed-proj/features/active-sub',
            '/Users/demo/projects/feat-only/features/sub-a',
        ]);
        const availableProjectPaths = new Set([
            '/Users/demo/projects/mixed-proj',
            '/Users/demo/projects/feat-only',
        ]);

        const liveSessions: Record<string, any> = {
            'sess-archived-goal': {
                id: 'sess-archived-goal',
                active: true,
                thinking: false,
                updatedAt: now - 10,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/Users/demo/projects/archived-proj',
                    goalBoard: { featurePath: '/Users/demo/projects/archived-proj' },
                    summary: { text: 'Secret Archived Keyword' },
                },
            },
            'sess-active-parent': {
                id: 'sess-active-parent',
                active: true,
                thinking: false,
                updatedAt: now - 20,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/Users/demo/projects/feat-only',
                    goalBoard: { featurePath: '/Users/demo/projects/feat-only' },
                    summary: { text: 'Feature Only Root Chat' },
                    delegationV2: {
                        tasks: [
                            {
                                id: 'dt-arch-child',
                                parentSessionId: 'sess-active-parent',
                                childSessionId: 'child-pointing-archived',
                                title: 'Archived Scope Child Keyword',
                                status: 'running',
                                agent: 'codex',
                                updatedAt: now - 5,
                            },
                        ],
                    },
                },
            },
            'child-pointing-archived': {
                id: 'child-pointing-archived',
                active: true,
                thinking: true,
                updatedAt: now - 5,
                seq: 2,
                metadata: {
                    machineId: 'm1',
                    path: '/Users/demo/projects/archived-proj',
                    goalBoard: { featurePath: '/Users/demo/projects/archived-proj' },
                    parentSessionId: 'sess-active-parent',
                    linkedChildSession: true,
                    summary: { text: 'Archived Scope Child Keyword' },
                },
            },
        };

        // 1) Feature-only project root session still resolves directGoalScope using active sub-feature availability.
        const rootResolved = resolveSessionGoalScope(
            liveSessions['sess-active-parent'],
            allProjects,
            undefined,
            undefined,
            availableFeaturePaths,
        );
        expect(rootResolved.directGoalScope).toEqual({
            projectPath: '/Users/demo/projects/feat-only',
            featurePath: undefined,
            taskId: undefined,
        });

        // 2) Archived project live session is excluded from external search.
        const childrenByParent = buildChildrenByParent({
            liveSessions,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
            projects: allProjects,
            availableScopePaths: availableFeaturePaths,
        });
        const archivedHits = buildExternalWorkspaceSearchHits({
            query: 'Secret Archived Keyword',
            filter: 'all',
            projects: allProjects,
            catalogTargets: [],
            visibleProjectPaths: new Set(),
            visibleFeaturePaths: new Set(),
            visibleSessionIds: new Set(),
            availableScopePaths: availableFeaturePaths,
            availableProjectPaths,
            liveSessions,
            childrenByParent,
            unread: new Set(),
            connected: true,
            machineId: 'm1',
        });
        expect(archivedHits).toHaveLength(0);

        // Child session whose own directGoalScope points to an archived scope is excluded even when its parent is active.
        const staleChildRes = buildExternalWorkspaceSearchHits({
            query: 'Archived Scope Child Keyword',
            filter: 'all',
            projects: allProjects,
            catalogTargets: [],
            visibleProjectPaths: new Set(),
            visibleFeaturePaths: new Set(),
            visibleSessionIds: new Set(),
            availableScopePaths: availableFeaturePaths,
            availableProjectPaths,
            liveSessions,
            childrenByParent: {
                'sess-active-parent': [
                    {
                        id: 'session:child-pointing-archived',
                        sessionId: 'child-pointing-archived',
                        title: 'Archived Scope Child Keyword',
                        status: 'running',
                        updatedAt: now - 5,
                        kind: 'delegated',
                        directGoalScope: {
                            projectPath: '/Users/demo/projects/archived-proj',
                            featurePath: '/Users/demo/projects/archived-proj',
                        },
                    },
                ],
            },
            unread: new Set(),
            connected: true,
            machineId: 'm1',
        });
        expect(staleChildRes).toHaveLength(0);

        // 3) Archived project.direct tasks are excluded while active sibling feature tasks stay searchable.
        const mixedCatalogTargets = [
            {
                kind: 'task' as const,
                projectPath: '/Users/demo/projects/mixed-proj',
                featurePath: '/Users/demo/projects/mixed-proj',
                taskId: 'GFT-direct01',
                title: 'Direct Archived Task',
                projectTitle: 'Mixed Project',
            },
            {
                kind: 'task' as const,
                projectPath: '/Users/demo/projects/mixed-proj',
                featurePath: '/Users/demo/projects/mixed-proj/features/active-sub',
                taskId: 'GFT-active01',
                title: 'Active Feature Task',
                projectTitle: 'Mixed Project',
                featureTitle: 'Active Sub',
            },
        ];
        const mixedHits = buildExternalWorkspaceSearchHits({
            query: 'Task',
            filter: 'all',
            projects: allProjects,
            catalogTargets: mixedCatalogTargets,
            visibleProjectPaths: new Set(),
            visibleFeaturePaths: new Set(),
            visibleSessionIds: new Set(),
            availableScopePaths: availableFeaturePaths,
            availableProjectPaths,
            liveSessions: {},
            childrenByParent: {},
            unread: new Set(),
            connected: true,
            machineId: 'm1',
        });
        expect(mixedHits.map(h => h.id)).toEqual([
            'task:/Users/demo/projects/mixed-proj/features/active-sub:GFT-active01',
        ]);

        // 4) Slug-only matching: ancestor directories ("demo", "projects") do NOT falsely match unrelated projects/features.
        const ancestorNoiseHits = buildExternalWorkspaceSearchHits({
            query: 'projects',
            filter: 'all',
            projects: allProjects,
            catalogTargets: mixedCatalogTargets,
            visibleProjectPaths: new Set(),
            visibleFeaturePaths: new Set(),
            visibleSessionIds: new Set(),
            availableScopePaths: availableFeaturePaths,
            availableProjectPaths,
            liveSessions: {},
            childrenByParent: {},
            unread: new Set(),
            connected: true,
            machineId: 'm1',
        });
        expect(ancestorNoiseHits).toHaveLength(0);

        // 5) buildLibraryProjectMatches caps subMatches at 12 per project.
        const manyCatalogTargets = Array.from({ length: 20 }, (_, i) => ({
            kind: 'task' as const,
            projectPath: '/Users/demo/projects/feat-only',
            featurePath: '/Users/demo/projects/feat-only/features/sub-a',
            taskId: `GFT-cap${String(i).padStart(5, '0')}`,
            title: `Batch Match Item ${i}`,
            projectTitle: 'Feature Only',
            featureTitle: 'Sub A',
        }));
        const capped = buildLibraryProjectMatches({
            projects: [featureOnlyProject],
            query: 'Batch Match',
            catalogTargets: manyCatalogTargets,
            availableScopePaths: availableFeaturePaths,
        });
        expect(capped).toHaveLength(1);
        expect(capped[0].subMatches).toHaveLength(12);
    });
});
