import type { GoalAssociationTarget, GoalProject, GoalTask, GoalTaskSession } from '@slopus/happy-wire';
import type { ProjectLibraryEntry } from '@/sync/projectLibrary';
import { libraryItemAvailable } from '@/sync/projectLibrary';
import type { Session } from '@/sync/storageTypes';
import { mergeProjectTaskHistory } from '@/sync/mergeProjectTaskHistory';
import { isProjectConversationArchived } from '@/sync/projectConversationLifecycle';
import { isProjectSessionDeleted } from '@/sync/projectWorkspaceCache';
import { isRetiredSession } from '@/sync/retiredSessions';
import { buildSessionActivity } from '@/components/sessionActivity/sessionActivity';
import { isArchivedLifecycleState } from '@/utils/sessionLifecycle';
import { getSessionName, resolveSessionState } from '@/utils/sessionUtils';
import { getCurrentLanguage } from '@/text';

export type WorkspaceStatusFilter = 'all' | 'running' | 'attention';
export type TreeSessionStatus = 'running' | 'attention' | 'failed' | 'unread' | 'completed' | 'idle' | 'history';
export type RightInspectorTab = 'task' | 'steward' | 'files';
export type FileTreeScope = 'task' | 'project';
export type SplitPreference = 'split' | 'tabs';
export type WorkspaceLibraryTab = 'all' | 'hidden' | 'archived' | 'trash';

export type SessionGoalScopeRef = {
    projectPath: string;
    featurePath?: string;
    taskId?: string;
};

export type ActiveChildSessionRow = {
    id: string;
    sessionId?: string;
    title: string;
    status: TreeSessionStatus;
    agent?: string;
    roleName?: string;
    updatedAt: number;
    kind: 'delegated' | 'linked' | 'sideChat' | 'goalChild';
    directGoalScope?: SessionGoalScopeRef;
};

export type ActiveParentSessionRow = {
    sessionId: string;
    displayTitle: string;
    status: TreeSessionStatus;
    agent?: string;
    updatedAt: number;
    latestActivityAt: number;
    projectTitle: string | null;
    taskCode?: string;
    isIndependent: boolean;
    directGoalScope?: SessionGoalScopeRef;
    children: ActiveChildSessionRow[];
    runningChildCount: number;
    attentionChildCount: number;
};

export type ActiveSessionForestResult = {
    items: ActiveParentSessionRow[];
    counts: {
        total: number;
        running: number;
        attention: number;
        unread: number;
        independentHidden: number;
    };
    childrenByParent: Record<string, ActiveChildSessionRow[]>;
};

export type WorkspaceProjectGroup = {
    projectPath: string;
    title: string;
    summary?: string;
    githubUrl?: string;
    engineeringPath?: string;
    /** Project-level scope owning 项目全局对话 (and direct tasks if projectChatOnly is false). */
    projectScope: ActiveWorkspaceFeature;
    /** Sub-features nested cleanly inside this project row. */
    features: ActiveWorkspaceFeature[];
    pinned: boolean;
    /** Whether goal-first-ops subprojects/tasks are explicitly expanded in the left sidebar. Defaults to false (flat session list). */
    showGoalTree: boolean;
    ephemeral: boolean;
};

export type ActiveWorkspaceFeature = {
    projectPath: string;
    projectTitle: string;
    featurePath: string;
    title: string;
    summary?: string;
    githubUrl?: string;
    engineeringPath?: string;
    isDirect: boolean;
    /** A project root without a visible direct board. Never fetch a task board for this row. */
    projectChatOnly?: boolean;
    libraryKind: 'project' | 'feature';
    pinned: boolean;
    archived: boolean;
    hiddenFromWorkspace?: boolean;
    showGoalTree?: boolean;
    ephemeral: boolean;
};

export type TreeSessionRow = GoalTaskSession & {
    displayTitle: string;
    status: TreeSessionStatus;
};

export type ProjectFlatSessionItem = {
    session: TreeSessionRow;
    scope: ActiveWorkspaceFeature;
    task?: GoalTask;
    /** Compact origin label when the session belongs to a sub-feature or task. */
    contextLabel?: string;
};

export type WorkspaceExternalGoalHit = {
    id: string;
    kind: 'project' | 'feature' | 'task';
    title: string;
    projectPath: string;
    projectTitle: string;
    featurePath: string;
    featureTitle?: string;
    taskId?: string;
    subtitle: string;
};

export type WorkspaceExternalSessionHit = {
    id: string;
    kind: 'session' | 'child';
    title: string;
    sessionId: string;
    status: TreeSessionStatus;
    agent?: string;
    roleName?: string;
    parentTitle?: string;
    subtitle: string;
    directGoalScope?: SessionGoalScopeRef;
    updatedAt: number;
};

export type WorkspaceExternalSearchHit = WorkspaceExternalGoalHit | WorkspaceExternalSessionHit;

export type LibraryProjectSubMatch = {
    id: string;
    kind: 'feature' | 'task';
    projectPath: string;
    featurePath: string;
    taskId?: string;
    label: string;
};

export type FeatureLiveCounts = {
    running: number;
    attention: number;
    totalSessions: number;
};

export type CenterLayoutPlan = {
    splitActive: boolean;
    showChat: boolean;
    showDoc: boolean;
    showLeftTree: boolean;
    showRightPanel: boolean;
    autoFoldLeft: boolean;
};

export const TREE_ULTRA_WIDE_MIN_WIDTH = 1840;
export const TREE_DEFAULT_FALLBACK_ACTIVE_COUNT = 4;

export function stripLeadingTaskCode(title: string, compactCode: string): string {
    const trimmed = title.trim();
    const code = compactCode.trim();
    if (!code) return trimmed;
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const numeric = /^\d+$/.test(code) ? `0*${Number(code)}` : escaped;
    let stripped = trimmed.replace(
        new RegExp(`^(?:TASK\\s*)?${numeric}(?:\\s*[·—：、]\\s*|\\s*[:.\\-](?!\\d)\\s*|\\s+)`, 'i'),
        '',
    );
    if (stripped === trimmed) {
        // Also strip a mismatched explicit task-code prefix (e.g. "09 · Title" shown under sequential code "03")
        // without corrupting version numbers ("2.0 ..."), aspect ratios ("16:9 ..."), or numeric ranges ("1-3 ...").
        stripped = trimmed.replace(
            /^(?:TASK\s*\d{1,3}\s*(?:[·—：、]|[:.\-](?!\d))\s*|\d{1,3}(?:\s*[·—：、]\s*|\s*[:.\-](?!\d)\s*))/i,
            '',
        );
    }
    return stripped || trimmed;
}

export function treeWorkspaceCopy() {
    if (getCurrentLanguage().startsWith('zh')) {
        return {
            activeWorkspace: '活跃工作台',
            manage: '管理',
            searchPlaceholder: '搜索项目、会话或目标任务…',
            all: '全部',
            running: '执行中',
            attention: '待处理',
            projectChat: '项目全局对话',
            featureChat: '子目标全局对话',
            newSessionInProject: '在此项目中新建会话',
            draftSessionChip: '新会话 · 草稿',
            flatEmptySessions: '这个项目还没有会话',
            boardUnavailableRetry: '部分项目会话加载失败 · 点击重试',
            goalBadge: 'Goal',
            goalSectionLabel: '目标任务',
            emptyGoalTasks: '暂无目标任务',
            showGoalTasksShort: '目标任务',
            goalTasksToggleOn: '显示 goal-first-ops 目标任务',
            goalTasksToggleOff: '隐藏 goal-first-ops 目标任务',
            goalConfiguredTag: '已显示目标任务',
            noSessions: '暂无会话',
            newSession: '新建会话',
            newShort: '新建',
            execute: '一键执行',
            runShort: '启动',
            allLibrary: '全部项目库',
            libraryTitle: '全部项目库（管理活跃工作台）',
            librarySubtitle: '只把当前推进的 3~5 个项目置顶到左侧工作台，其余沉淀在这里随搜随取',
            librarySearch: '搜索全部项目、子目标或任务…',
            otherProjectsMatches: '其他项目中的匹配',
            searchingAllProjects: '正在检索全部项目…',
            jumpDirect: '直达',
            childSessionBadge: '子会话',
            parentPrefix: (title: string) => `父：${title}`,
            notInWorkspaceTag: '未加入工作台',
            subMatchesCount: (n: number) => `命中 ${n} 项子内容`,
            libraryAll: '全部',
            libraryPinned: '已在工作台',
            libraryArchived: '已归档',
            pinToWorkspace: '加入工作台',
            pinnedInWorkspace: '已在工作台',
            unpinFromWorkspace: '移出工作台',
            createProject: '新建项目',
            emptyActive: '活跃工作台暂无项目，点下方从项目库添加或新建项目。',
            emptyFilter: '没有匹配当前筛选的项目、任务或会话',
            loadingTasks: '正在读取任务…',
            taskTab: '任务',
            stewardTab: '小总管',
            filesTab: '文件',
            overviewTab: '总览',
            scopeTask: '本 Task',
            scopeProject: '整个项目',
            splitOn: '分屏中（左聊·中文档）',
            splitOff: '开启分屏',
            showChatOnly: '对话',
            showDocOnly: '文档',
            chatPaneLabel: '左栏对话',
            currentSession: '当前会话',
            expandLeftTree: '展开活跃工作台',
            collapseLeftTree: '收起活跃工作台',
            toggleRightPanel: '展开或收起右侧面板',
            openPromptFile: '查看 / 编辑 Prompt',
            taskProgress: '当前进展',
            taskNextStep: '下一步',
            openFilesHint: '在右侧「文件」浏览目录树，点击文档将默认在中间分屏打开。',
            noFeatureSelected: '从左侧活跃工作台或「全部项目库」选择一个 Goal 项目开始。',
            clearSearch: '清除搜索',
            expandLabel: '展开',
            collapseLabel: '收起',
            loadingHistory: '正在读取历史会话…',
            historyUnavailable: '历史会话读取失败，点击重试',
            statusRunning: '执行中',
            statusAttention: '待处理',
            statusFailed: '失败',
            statusUnread: '待查看',
            statusCompleted: '已完成',
            statusIdle: '空闲',
            statusHistory: '历史会话',
            stewardTemplates: '小总管模板',
            rolloverContext: '沉淀并续跑',
            overviewItemsTitle: '当前事项',
            overviewItemsEmpty: '暂无进行中或待处理事项；可通过「小总管模板」先给 3 行计划并拆解任务。',
            trash: '回收站',
            libraryModalTitle: '管理工作台',
            libraryTabAll: '全部项目',
            libraryTabHidden: '已移出',
            libraryTabArchived: '已归档',
            libraryTabTrash: '回收站',
            libraryExplainAll: '移出只隐藏工作台入口，项目目录保留在 projects/，随时可重新加入。',
            libraryExplainHidden: '已移出的项目仍保留在活跃目录中，可随时重新加入工作台。',
            libraryExplainArchived: '已归档内容存放在 .archive，Agent 默认不读取；恢复后移回原位置。',
            libraryEmptyAll: '还没有项目',
            libraryEmptyHidden: '暂时没有移出的项目',
            libraryEmptyArchived: '暂时没有归档',
            libraryEmptyTrash: '回收站是空的',
            libraryInWorkspace: '在工作台',
            libraryRemovedFromWorkspace: '已移出工作台',
            topLevelProject: '顶层项目',
            done: '完成',
            cancel: '取消',
            save: '保存',
            confirmMove: '确认移动',
            restore: '恢复',
            purgeAction: '彻底删除…',
            purgeConfirm: '彻底删除',
            emptyTrash: '清空回收站',
            moveToTrashAction: '移入回收站…',
            moveToTrashConfirm: '移入回收站',
            archiveAction: '归档',
            moreActions: '更多操作',
            kindProject: '项目',
            kindFeature: '子目标',
            kindTask: '任务',
            kindSession: '会话',
            newProject: '新建项目',
            newFeature: '新建子目标',
            newTask: '新建任务',
            rename: '重命名',
            editTask: '编辑任务',
            moveToProject: '移动到其他项目…',
            moveToFeature: '移动到其他子目标…',
            archiveProject: '归档项目…',
            archiveFeature: '归档子目标…',
            archiveTask: '归档任务…',
            archiveSession: '归档会话',
            deleteProject: '删除项目…',
            deleteFeature: '删除子目标…',
            deleteTask: '删除任务…',
            deleteSession: '删除会话…',
            saveLocation: '保存位置',
            nameLabel: '名称',
            summaryLabel: '说明（可选）',
            summaryPlaceholder: '希望完成什么？',
            statusLabel: '任务状态',
            parentProjectLabel: '所属项目',
            parentFeatureLabel: '所属子目标',
            moveTargetProjectLabel: '移动到项目',
            moveTargetFeatureLabel: '移动到子目标',
            currentLocation: '当前位置',
            createProjectNote: '仅创建一个顶层项目。之后可以从该项目的「···」添加子目标。',
            moveNote: '会同步调整目录位置和索引，保留已有会话、文档与记录。',
            noOtherMoveTarget: '没有其他可选位置，请先创建新的目标位置。',
            archiveConfirmNote: '目录将移入 .archive 并更新索引，Agent 默认不再读取。随时可从「管理 → 已归档」恢复。',
            deleteConfirmNote: '目录将从活跃项目移入 .trash 并更新索引，Agent 不再读取；可从回收站恢复。关联工程源码不受影响。',
            purgeConfirmNote: '将从 .trash 永久删除真实目录与记录，无法恢复。所属项目与关联工程源码不受影响。',
            emptyTrashConfirmNote: '将永久删除 .trash 中的全部内容，无法恢复。活跃项目与关联工程源码不受影响。',
            restoreBlockedHint: '请先恢复所属上级项目或子目标',
            duplicateNameError: (kind: string) => `此位置已有同名${kind}，请换个名字。`,
            confirmDeleteTitle: (kind: string) => `删除${kind}？`,
            confirmArchiveTitle: (kind: string) => `归档${kind}？`,
            confirmPurgeTitle: (kind: string) => `彻底删除${kind}？`,
            confirmEmptyTrashTitle: '清空回收站？',
            emptyTrashCountText: (count: number) => `共 ${count} 项内容`,
            formatCounts: (features: number, tasks: number) => [
                features ? `${features} 个子目标` : '',
                tasks ? `${tasks} 个任务` : '',
            ].filter(Boolean).join('、'),
            impactPurgeDesc: (counts: string) => `将同时永久删除下方的 ${counts}。`,
            impactEmptyTrashDesc: (counts: string) => `其中包含下方的 ${counts}。`,
            impactActionDesc: (verb: string, counts: string) => `一并${verb}的内容包括 ${counts}。`,
            taskStatusPending: '待开始',
            taskStatusRunning: '进行中',
            taskStatusReview: '待验收',
            taskStatusDone: '已完成',
            taskStatusBlocked: '受阻',
            workspaceBrand: '工作台',
            activeCountSuffix: (n: number) => `${n} 活跃`,
            childSessionsCount: (n: number) => `${n} 子会话`,
            workspaceSettings: '工作区环境',
            defaultEngineSection: '默认引擎',
            defaultEngineLabel: (agent: string) => `默认引擎：${agent}`,
            refreshWorkspace: '刷新工作区',
            switchMachine: '切换执行机',
            machineOfflineSuffix: '离线',
            retrospective: '复盘整理',
            projectCanvas: '项目画布',
        };
    }
    return {
        activeWorkspace: 'Active Workspace',
        manage: 'Manage',
        searchPlaceholder: 'Search projects, sessions, or goal tasks…',
        all: 'All',
        running: 'Running',
        attention: 'Needs action',
        projectChat: 'Project-wide chat',
        featureChat: 'Feature-wide chat',
        newSessionInProject: 'New session in project',
        draftSessionChip: 'New session · Draft',
        flatEmptySessions: 'No sessions in this project yet',
        boardUnavailableRetry: 'Some project sessions failed to load · Retry',
        goalBadge: 'Goal',
        goalSectionLabel: 'Goal tasks',
        emptyGoalTasks: 'No goal tasks yet',
        showGoalTasksShort: 'Goal tasks',
        goalTasksToggleOn: 'Show goal-first-ops tasks',
        goalTasksToggleOff: 'Hide goal-first-ops tasks',
        goalConfiguredTag: 'Goal tasks shown',
        noSessions: 'No sessions yet',
        newSession: 'New session',
        newShort: 'New',
        execute: 'Run Task',
        runShort: 'Run',
        allLibrary: 'Project Library',
        libraryTitle: 'Project Library (Manage Active Workspace)',
        librarySubtitle: 'Pin 3–5 concurrent projects to the left workspace tree; keep the rest archived here.',
        librarySearch: 'Search all projects, subprojects, or tasks…',
        otherProjectsMatches: 'Matches in other projects',
        searchingAllProjects: 'Searching all projects…',
        jumpDirect: 'Open',
        childSessionBadge: 'Child',
        parentPrefix: (title: string) => `Parent: ${title}`,
        notInWorkspaceTag: 'Not in workspace',
        subMatchesCount: (n: number) => `${n} sub-match${n === 1 ? '' : 'es'}`,
        libraryAll: 'All',
        libraryPinned: 'In Workspace',
        libraryArchived: 'Archived',
        pinToWorkspace: 'Add to Workspace',
        pinnedInWorkspace: 'In Workspace',
        unpinFromWorkspace: 'Remove',
        createProject: 'New Project',
        emptyActive: 'No active projects yet. Add one from Project Library below.',
        emptyFilter: 'No projects, tasks, or sessions match the current filter.',
        loadingTasks: 'Loading tasks…',
        taskTab: 'Task',
        stewardTab: 'Steward',
        filesTab: 'Files',
        overviewTab: 'Overview',
        scopeTask: 'This Task',
        scopeProject: 'Whole Project',
        splitOn: 'Split (Chat · Doc)',
        splitOff: 'Split View',
        showChatOnly: 'Chat',
        showDocOnly: 'Document',
        chatPaneLabel: 'Chat',
        currentSession: 'Session',
        expandLeftTree: 'Show Active Workspace',
        collapseLeftTree: 'Hide Active Workspace',
        toggleRightPanel: 'Toggle Right Panel',
        openPromptFile: 'View / Edit Prompt',
        taskProgress: 'Progress',
        taskNextStep: 'Next Step',
        openFilesHint: 'Open any file from the right Files tree to view it centered beside chat.',
        noFeatureSelected: 'Pick a Goal project from Active Workspace or Project Library to start.',
        clearSearch: 'Clear search',
        expandLabel: 'Expand',
        collapseLabel: 'Collapse',
        loadingHistory: 'Loading history…',
        historyUnavailable: 'Could not load history. Retry',
        statusRunning: 'Running',
        statusAttention: 'Needs action',
        statusFailed: 'Failed',
        statusUnread: 'Unviewed',
        statusCompleted: 'Completed',
        statusIdle: 'Idle',
        statusHistory: 'History',
        stewardTemplates: 'Steward templates',
        rolloverContext: 'Checkpoint & continue',
        overviewItemsTitle: 'Active items',
        overviewItemsEmpty: 'No running or attention items yet. Launch a Project Small Steward template to plan and break down tasks.',
        trash: 'Trash',
        libraryModalTitle: 'Manage Workspace',
        libraryTabAll: 'All Projects',
        libraryTabHidden: 'Removed',
        libraryTabArchived: 'Archived',
        libraryTabTrash: 'Trash',
        libraryExplainAll: 'Removing hides the project from the active sidebar while keeping its directory in projects/.',
        libraryExplainHidden: 'Removed projects remain in projects/ and can be added back anytime.',
        libraryExplainArchived: 'Archived items live in .archive and are excluded from default Agent scans.',
        libraryEmptyAll: 'No projects yet',
        libraryEmptyHidden: 'No removed projects',
        libraryEmptyArchived: 'Nothing archived yet',
        libraryEmptyTrash: 'Trash is empty',
        libraryInWorkspace: 'In workspace',
        libraryRemovedFromWorkspace: 'Removed from workspace',
        topLevelProject: 'Top-level project',
        done: 'Done',
        cancel: 'Cancel',
        save: 'Save',
        confirmMove: 'Move',
        restore: 'Restore',
        purgeAction: 'Delete permanently…',
        purgeConfirm: 'Delete permanently',
        emptyTrash: 'Empty Trash',
        moveToTrashAction: 'Move to Trash…',
        moveToTrashConfirm: 'Move to Trash',
        archiveAction: 'Archive',
        moreActions: 'More actions',
        kindProject: 'Project',
        kindFeature: 'Subproject',
        kindTask: 'Task',
        kindSession: 'Session',
        newProject: 'New Project',
        newFeature: 'New Subproject',
        newTask: 'New Task',
        rename: 'Rename',
        editTask: 'Edit Task',
        moveToProject: 'Move to another project…',
        moveToFeature: 'Move to another subproject…',
        archiveProject: 'Archive project…',
        archiveFeature: 'Archive subproject…',
        archiveTask: 'Archive task…',
        archiveSession: 'Archive session',
        deleteProject: 'Delete project…',
        deleteFeature: 'Delete subproject…',
        deleteTask: 'Delete task…',
        deleteSession: 'Delete session…',
        saveLocation: 'Save location',
        nameLabel: 'Name',
        summaryLabel: 'Summary (optional)',
        summaryPlaceholder: 'What should this accomplish?',
        statusLabel: 'Status',
        parentProjectLabel: 'Project',
        parentFeatureLabel: 'Subproject',
        moveTargetProjectLabel: 'Move to project',
        moveTargetFeatureLabel: 'Move to subproject',
        currentLocation: 'Current location',
        createProjectNote: 'Creates only a top-level project. Add subprojects later from its menu.',
        moveNote: 'Updates directory location and index links while keeping existing sessions and files.',
        noOtherMoveTarget: 'No other destination available. Create another target first.',
        archiveConfirmNote: 'Moves directory to .archive and updates index links. Excluded from default Agent reads.',
        deleteConfirmNote: 'Moves directory from projects/ to .trash and updates index links. Restore from Trash anytime. Linked source repos are untouched.',
        purgeConfirmNote: 'Permanently removes files from .trash and cannot be undone. Parent project and linked source repos are untouched.',
        emptyTrashConfirmNote: 'Permanently deletes all items in .trash and cannot be undone. Active projects and source repos are untouched.',
        restoreBlockedHint: 'Restore the parent project or subproject first',
        duplicateNameError: (kind: string) => `A ${kind.toLowerCase()} with this name already exists here.`,
        confirmDeleteTitle: (kind: string) => `Delete ${kind}?`,
        confirmArchiveTitle: (kind: string) => `Archive ${kind}?`,
        confirmPurgeTitle: (kind: string) => `Delete ${kind} permanently?`,
        confirmEmptyTrashTitle: 'Empty Trash?',
        emptyTrashCountText: (count: number) => `${count} item${count === 1 ? '' : 's'} total`,
        formatCounts: (features: number, tasks: number) => [
            features ? `${features} subproject${features === 1 ? '' : 's'}` : '',
            tasks ? `${tasks} task${tasks === 1 ? '' : 's'}` : '',
        ].filter(Boolean).join(', '),
        impactPurgeDesc: (counts: string) => `Also permanently deletes ${counts} underneath.`,
        impactEmptyTrashDesc: (counts: string) => `Includes ${counts} underneath.`,
        impactActionDesc: (verb: string, counts: string) => `Also affects ${counts} (${verb.toLowerCase()}).`,
        taskStatusPending: 'Pending',
        taskStatusRunning: 'Running',
        taskStatusReview: 'In review',
        taskStatusDone: 'Done',
        taskStatusBlocked: 'Blocked',
        workspaceBrand: 'Workspace',
        activeCountSuffix: (n: number) => `${n} active`,
        childSessionsCount: (n: number) => `${n} child${n === 1 ? '' : 'ren'}`,
        workspaceSettings: 'Workspace settings',
        defaultEngineSection: 'Default engine',
        defaultEngineLabel: (agent: string) => `Default engine: ${agent}`,
        refreshWorkspace: 'Refresh workspace',
        switchMachine: 'Switch machine',
        machineOfflineSuffix: 'offline',
        retrospective: 'Retrospective',
        projectCanvas: 'Canvas',
    };
}

export function normalizeArchivePath(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function taskDirectoryPath(task: Pick<GoalTask, 'indexPath'>): string {
    return task.indexPath.replace(/[\\/][^\\/]+$/, '');
}

/**
 * Flatten all GoalProject -> (direct / features) entries and resolve which ones
 * belong in the left Active Workspace tree vs the full Project Library.
 */
export function collectAllWorkspaceFeatures(
    projects: GoalProject[],
    libraryItems: ProjectLibraryEntry[],
): ActiveWorkspaceFeature[] {
    const byKindPath = new Map<string, ProjectLibraryEntry>();
    for (const item of libraryItems) {
        if (item.kind === 'project' || item.kind === 'feature') {
            byKindPath.set(`${item.kind}:${normalizeArchivePath(item.projectPath)}`, item);
        }
    }

    const result: ActiveWorkspaceFeature[] = [];
    const seenFeaturePaths = new Set<string>();

    for (const project of projects) {
        const projKey = `project:${normalizeArchivePath(project.projectPath)}`;
        const projEntry = byKindPath.get(projKey);
        const projDeleted = projEntry?.state === 'deleted';
        const projArchived = projEntry?.state === 'archived';
        const projHidden = !!projEntry?.hiddenFromWorkspace;
        const projShowGoalTree = !!projEntry?.showGoalTree;
        if (projDeleted) continue;

        const subEntries: Array<{
            featurePath: string;
            title: string;
            summary?: string;
            isDirect: boolean;
            libraryKind: 'project' | 'feature';
        }> = [];

        if (project.direct) {
            subEntries.push({
                featurePath: project.direct.featurePath,
                title: project.direct.title || project.title,
                summary: project.direct.summary ?? project.summary,
                isDirect: true,
                libraryKind: project.features.length === 0 ? 'project' : 'feature',
            });
        }
        for (const feature of project.features) {
            subEntries.push({
                featurePath: feature.featurePath,
                title: feature.title,
                summary: feature.summary,
                isDirect: false,
                libraryKind: 'feature',
            });
        }

        for (const sub of subEntries) {
            const normFeature = normalizeArchivePath(sub.featurePath);
            if (seenFeaturePaths.has(normFeature)) continue;
            seenFeaturePaths.add(normFeature);

            const featEntry = byKindPath.get(`feature:${normFeature}`);
            if (featEntry?.state === 'deleted') continue;

            const archived = projArchived || featEntry?.state === 'archived';
            const parentPinned = !!projEntry?.favorite && libraryItemAvailable(projEntry, libraryItems);
            const featurePinned = !!featEntry?.favorite && libraryItemAvailable(featEntry, libraryItems);
            const featureExplicitlyUnpinned = featEntry?.favorite === false;

            result.push({
                projectPath: project.projectPath,
                projectTitle: project.title,
                featurePath: sub.featurePath,
                title: sub.title,
                summary: sub.summary,
                githubUrl: project.githubUrl,
                engineeringPath: project.engineeringPath,
                isDirect: sub.isDirect,
                libraryKind: sub.libraryKind,
                pinned: !archived && !projHidden && (featurePinned || (parentPinned && !featureExplicitlyUnpinned)),
                archived,
                hiddenFromWorkspace: projHidden,
                showGoalTree: projShowGoalTree,
                ephemeral: false,
            });
        }
    }

    return result;
}

export function resolveActiveWorkspaceFeatures(
    projects: GoalProject[],
    libraryItems: ProjectLibraryEntry[],
    currentFeaturePath?: string,
): { all: ActiveWorkspaceFeature[]; active: ActiveWorkspaceFeature[] } {
    const all = collectAllWorkspaceFeatures(projects, libraryItems);
    const pinned = all.filter(item => item.pinned && !item.archived);

    let active: ActiveWorkspaceFeature[];
    if (pinned.length > 0) {
        active = [...pinned];
    } else {
        // First-time experience before any favorites are pinned: show top N non-archived, non-hidden PROJECTS (with all their features).
        const allowedProjects = new Set<string>();
        active = [];
        for (const item of all) {
            if (item.archived || item.hiddenFromWorkspace) continue;
            const normProj = normalizeArchivePath(item.projectPath);
            if (!allowedProjects.has(normProj)) {
                if (allowedProjects.size >= TREE_DEFAULT_FALLBACK_ACTIVE_COUNT) continue;
                allowedProjects.add(normProj);
            }
            active.push(item);
        }
    }

    if (currentFeaturePath) {
        const normCurrent = normalizeArchivePath(currentFeaturePath);
        if (!active.some(item => normalizeArchivePath(item.featurePath) === normCurrent)) {
            const matched = all.find(item => normalizeArchivePath(item.featurePath) === normCurrent);
            if (matched) {
                active = [{ ...matched, ephemeral: !matched.pinned }, ...active];
            }
        }
    }

    return { all, active };
}

/** Keep favorites and the library feature-based. A root has one chat even if
 * several children are pinned, and an existing direct board already owns it. */
export function workspaceChatScopes(
    active: ActiveWorkspaceFeature[],
    all: ActiveWorkspaceFeature[],
    selectedProjectPath?: string,
): ActiveWorkspaceFeature[] {
    const roots = new Set(active.map(item => normalizeArchivePath(item.featurePath)));
    const rows: ActiveWorkspaceFeature[] = [];
    function addProject(item: ActiveWorkspaceFeature, ephemeral = item.ephemeral) {
        const path = normalizeArchivePath(item.projectPath);
        if (roots.has(path)) return;
        roots.add(path);
        rows.push({
            projectPath: item.projectPath, featurePath: item.projectPath,
            projectTitle: item.projectTitle, title: item.projectTitle, githubUrl: item.githubUrl, engineeringPath: item.engineeringPath,
            isDirect: true, projectChatOnly: true, libraryKind: 'project',
            pinned: false, archived: item.archived, showGoalTree: item.showGoalTree, ephemeral,
        });
    }
    // A link from ordinary chat may point outside the current favorites.
    if (selectedProjectPath) {
        const path = normalizeArchivePath(selectedProjectPath);
        if (!active.some(item => normalizeArchivePath(item.projectPath) === path)) {
            const entry = all.find(item => normalizeArchivePath(item.projectPath) === path);
            if (entry) addProject(entry, true);
        }
    }
    for (const item of active) {
        if (!item.isDirect) addProject(item);
        rows.push(item);
    }
    return rows;
}

export function globalChatLocation(scope: ActiveWorkspaceFeature, conversation?: string) {
    return {
        project: scope.projectPath,
        feature: scope.projectChatOnly ? undefined : scope.featurePath,
        task: undefined,
        conversation,
        author: undefined,
    };
}

/**
 * Group flat ActiveWorkspaceFeature rows into a true Project -> Features hierarchy
 * so collapsing a project hides both its project-wide chat and all sub-features.
 */
export function groupActiveWorkspaceProjects(
    treeScopes: ActiveWorkspaceFeature[],
    projects: GoalProject[],
): WorkspaceProjectGroup[] {
    const projectByPath = new Map(projects.map(p => [normalizeArchivePath(p.projectPath), p]));
    const groups = new Map<string, WorkspaceProjectGroup>();
    const order: string[] = [];

    for (const scope of treeScopes) {
        const projNorm = normalizeArchivePath(scope.projectPath);
        let group = groups.get(projNorm);
        if (!group) {
            const raw = projectByPath.get(projNorm);
            const fallbackProjectScope: ActiveWorkspaceFeature = scope.isDirect
                ? scope
                : {
                    projectPath: scope.projectPath,
                    featurePath: scope.projectPath,
                    projectTitle: raw?.title ?? scope.projectTitle,
                    title: raw?.title ?? scope.projectTitle,
                    summary: raw?.summary,
                    githubUrl: raw?.githubUrl ?? scope.githubUrl,
                    engineeringPath: raw?.engineeringPath ?? scope.engineeringPath,
                    isDirect: true,
                    projectChatOnly: !raw?.direct,
                    libraryKind: 'project',
                    pinned: scope.pinned,
                    archived: scope.archived,
                    showGoalTree: scope.showGoalTree,
                    ephemeral: scope.ephemeral,
                };
            group = {
                projectPath: scope.projectPath,
                title: raw?.title ?? scope.projectTitle,
                summary: raw?.summary ?? scope.summary,
                githubUrl: raw?.githubUrl ?? scope.githubUrl,
                engineeringPath: raw?.engineeringPath ?? scope.engineeringPath,
                projectScope: fallbackProjectScope,
                features: [],
                pinned: scope.pinned,
                showGoalTree: Boolean(scope.showGoalTree),
                ephemeral: scope.ephemeral,
            };
            groups.set(projNorm, group);
            order.push(projNorm);
        }
        if (scope.isDirect) {
            group.projectScope = scope;
            group.pinned = group.pinned || scope.pinned;
            group.showGoalTree = group.showGoalTree || Boolean(scope.showGoalTree);
            group.ephemeral = group.ephemeral && scope.ephemeral;
        } else if (!group.features.some(f => normalizeArchivePath(f.featurePath) === normalizeArchivePath(scope.featurePath))) {
            group.features.push(scope);
            group.pinned = group.pinned || scope.pinned;
            group.showGoalTree = group.showGoalTree || Boolean(scope.showGoalTree);
            group.ephemeral = group.ephemeral && scope.ephemeral;
        }
    }

    return order.map(key => groups.get(key)!);
}

export function classifySessionStatus(
    sessionId: string,
    liveSessions: Record<string, Session>,
    unread: ReadonlySet<string>,
    connected: boolean,
): TreeSessionStatus {
    const live = liveSessions[sessionId];
    if (!live) return 'history';
    const activity = buildSessionActivity([live], unread, connected)[0];
    if (activity) {
        if (activity.category === 'attention') {
            return activity.state === 'failed' ? 'failed' : 'attention';
        }
        if (activity.category === 'running' || activity.category === 'unread') {
            return activity.category;
        }
    }
    const resolved = resolveSessionState(live).state;
    if (resolved === 'permission_required') return 'attention';
    if (resolved === 'running' || resolved === 'completed' || resolved === 'failed' || resolved === 'idle') {
        return resolved;
    }
    return 'history';
}

export function buildTaskTreeSessions(
    boardSessions: GoalTaskSession[],
    cachedSessions: GoalTaskSession[],
    liveSessions: Record<string, Session>,
    unread: ReadonlySet<string>,
    connected: boolean,
    scope: { machineId: string; featurePath: string; taskId: string; directory: string },
): TreeSessionRow[] {
    const merged = mergeProjectTaskHistory([...boardSessions, ...cachedSessions], Object.values(liveSessions), scope);
    return merged.map(row => {
        const live = liveSessions[row.sessionId];
        return {
            ...row,
            displayTitle: (live ? getSessionName(live) : row.title) || row.title || row.sessionId,
            updatedAt: Math.max(row.updatedAt, live?.updatedAt ?? 0),
            status: classifySessionStatus(row.sessionId, liveSessions, unread, connected),
        };
    });
}

export function buildGlobalTreeSessions(
    scopeSessions: GoalTaskSession[],
    liveSessions: Record<string, Session>,
    unread: ReadonlySet<string>,
    connected: boolean,
    machineId: string,
    featurePath: string,
): TreeSessionRow[] {
    const normFeature = normalizeArchivePath(featurePath);
    const byId = new Map<string, GoalTaskSession>();
    for (const s of scopeSessions) {
        const live = liveSessions[s.sessionId];
        if (isProjectSessionDeleted(s.sessionId) || isProjectConversationArchived(s, live)) continue;
        if (normalizeArchivePath(s.directory) !== normFeature) continue;
        const meta = live?.metadata;
        if (meta && (meta.machineId !== machineId || meta.goalAssociationSuppressed || (meta.goalBoard && (meta.goalBoard.taskId || normalizeArchivePath(meta.goalBoard.featurePath) !== normFeature)))) {
            continue;
        }
        byId.set(s.sessionId, s);
    }
    for (const live of Object.values(liveSessions)) {
        if (byId.has(live.id) || isProjectSessionDeleted(live.id)) continue;
        const meta = live.metadata;
        if (!meta || meta.machineId !== machineId || meta.goalAssociationSuppressed) continue;
        if (isProjectConversationArchived({ updatedAt: live.updatedAt }, live)) continue;
        const isGlobalMatch = meta.goalBoard
            ? !meta.goalBoard.taskId && normalizeArchivePath(meta.goalBoard.featurePath) === normFeature
            : normalizeArchivePath(meta.path) === normFeature;
        if (!isGlobalMatch) continue;
        byId.set(live.id, {
            sessionId: live.id,
            title: getSessionName(live),
            directory: meta.path,
            updatedAt: live.updatedAt,
            executed: (live.seq ?? 0) > 1,
        });
    }
    return [...byId.values()]
        .map(row => {
            const live = liveSessions[row.sessionId];
            return {
                ...row,
                displayTitle: (live ? getSessionName(live) : row.title) || row.title || row.sessionId,
                updatedAt: Math.max(row.updatedAt, live?.updatedAt ?? 0),
                status: classifySessionStatus(row.sessionId, liveSessions, unread, connected),
            };
        })
        .sort((a, b) => b.updatedAt - a.updatedAt || b.sessionId.localeCompare(a.sessionId));
}

export function computeFeatureLiveCounts(
    globalSessions: TreeSessionRow[],
    taskSessionsMap: Record<string, TreeSessionRow[]>,
    childrenByParent?: Record<string, ActiveChildSessionRow[]>,
): FeatureLiveCounts {
    let running = 0;
    let attention = 0;
    let totalSessions = 0;
    const all = [...globalSessions, ...Object.values(taskSessionsMap).flat()];
    const seenIds = new Set<string>(all.map(s => s.sessionId));
    for (const s of all) {
        totalSessions++;
        if (s.status === 'running') running++;
        else if (s.status === 'attention' || s.status === 'failed') attention++;
        if (childrenByParent) {
            for (const child of childrenByParent[s.sessionId] ?? []) {
                if (child.sessionId && seenIds.has(child.sessionId)) continue;
                if (child.sessionId) seenIds.add(child.sessionId);
                if (child.status === 'running') running++;
                else if (child.status === 'attention' || child.status === 'failed') attention++;
            }
        }
    }
    return { running, attention, totalSessions };
}

export type ProjectFlatScopeInput = {
    scope: ActiveWorkspaceFeature;
    globalRows: TreeSessionRow[];
    tasks: GoalTask[];
    taskSessionsMap: Record<string, TreeSessionRow[]>;
};

function safeSessionTimestamp(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Remove project-level flat rows that are already nested under another surviving session
 * in the same project via `childrenByParent`, preventing a child session from rendering both
 * at the project root and inline beneath its parent. Cross-project/orphan children whose parent
 * is not in `flatSessions` stay visible; keeping a root only hides children directly listed in
 * `childrenByParent[root]` so non-flattened graphs never vanish unreachable descendants; and
 * malformed cycles keep the newest surviving root regardless of input order.
 */
export function filterNestedProjectFlatSessions(
    flatSessions: ProjectFlatSessionItem[],
    childrenByParent?: Record<string, ActiveChildSessionRow[]>,
): ProjectFlatSessionItem[] {
    if (!childrenByParent || flatSessions.length === 0) return flatSessions;

    const byId = new Map<string, ProjectFlatSessionItem>();
    for (const item of flatSessions) {
        byId.set(item.session.sessionId, item);
    }

    const inProjectChildren = new Map<string, string[]>();
    const inProjectParents = new Map<string, string[]>();
    for (const item of flatSessions) {
        const parentId = item.session.sessionId;
        const children = childrenByParent[parentId];
        if (!children || children.length === 0) continue;
        const matched: string[] = [];
        for (const child of children) {
            const cid = child.sessionId;
            if (!cid || cid === parentId || !byId.has(cid)) continue;
            matched.push(cid);
            const parents = inProjectParents.get(cid) ?? [];
            parents.push(parentId);
            inProjectParents.set(cid, parents);
        }
        if (matched.length > 0) {
            inProjectChildren.set(parentId, matched);
        }
    }

    const keptRoots = new Set<string>();
    const hiddenChildIds = new Set<string>();

    if (inProjectParents.size > 0) {
        const keepRootAndHideDirectChildren = (rootId: string) => {
            keptRoots.add(rootId);
            for (const cid of inProjectChildren.get(rootId) ?? []) {
                if (cid === rootId || keptRoots.has(cid)) continue;
                hiddenChildIds.add(cid);
            }
        };

        // 1) All true roots (not listed under any other session in this project).
        for (const item of flatSessions) {
            const id = item.session.sessionId;
            if (!inProjectParents.has(id)) {
                keepRootAndHideDirectChildren(id);
            }
        }

        // 2) Remaining unhandled sessions: either descendants whose own parent was already hidden
        //    in a non-flattened graph (keep them so they stay reachable), or pure cycles (keep newest first).
        while (keptRoots.size + hiddenChildIds.size < flatSessions.length) {
            let bestOrphanId: string | null = null;
            let bestCycleId: string | null = null;
            const betterCandidate = (candidateId: string, currentBestId: string | null): boolean => {
                if (!currentBestId) return true;
                const candTime = safeSessionTimestamp(byId.get(candidateId)?.session.updatedAt);
                const bestTime = safeSessionTimestamp(byId.get(currentBestId)?.session.updatedAt);
                return candTime > bestTime || (candTime === bestTime && candidateId.localeCompare(currentBestId) > 0);
            };

            for (const item of flatSessions) {
                const id = item.session.sessionId;
                if (keptRoots.has(id) || hiddenChildIds.has(id)) continue;
                const parents = inProjectParents.get(id) ?? [];
                const allParentsHidden = parents.length > 0 && parents.every(pid => hiddenChildIds.has(pid));
                if (allParentsHidden) {
                    if (betterCandidate(id, bestOrphanId)) bestOrphanId = id;
                } else if (betterCandidate(id, bestCycleId)) {
                    bestCycleId = id;
                }
            }

            const chosen = bestOrphanId ?? bestCycleId;
            if (!chosen) break;
            keepRootAndHideDirectChildren(chosen);
        }
    }

    const effectiveUpdatedAtById = new Map<string, number>();
    for (const item of flatSessions) {
        const id = item.session.sessionId;
        if (hiddenChildIds.has(id)) continue;
        let latest = safeSessionTimestamp(item.session.updatedAt);
        for (const child of childrenByParent[id] ?? []) {
            const childTime = safeSessionTimestamp(child.updatedAt);
            const foldedTime = child.sessionId ? safeSessionTimestamp(byId.get(child.sessionId)?.session.updatedAt) : 0;
            const bestChildTime = Math.max(childTime, foldedTime);
            if (bestChildTime > latest) latest = bestChildTime;
        }
        effectiveUpdatedAtById.set(id, latest);
    }

    return flatSessions
        .filter(item => !hiddenChildIds.has(item.session.sessionId))
        .sort(
            (a, b) =>
                (effectiveUpdatedAtById.get(b.session.sessionId) ?? 0) - (effectiveUpdatedAtById.get(a.session.sessionId) ?? 0)
                || safeSessionTimestamp(b.session.updatedAt) - safeSessionTimestamp(a.session.updatedAt)
                || b.session.sessionId.localeCompare(a.session.sessionId),
        );
}

/**
 * Flatten all sessions belonging to a project (project root, sub-features, and tasks)
 * into a single chronological list sorted by most recent activity, deduplicating by sessionId
 * while preserving the most specific binding (task > sub-feature > project root).
 * When `childrenByParent` is provided, sessions already nested beneath another session in the
 * same project are folded under their parent instead of rendering twice.
 */
export function buildProjectFlatSessions(
    projectScopeInput: ProjectFlatScopeInput,
    featureInputs: ProjectFlatScopeInput[],
    childrenByParent?: Record<string, ActiveChildSessionRow[]>,
): ProjectFlatSessionItem[] {
    const byId = new Map<string, { item: ProjectFlatSessionItem; rank: number }>();

    const upsert = (candidate: ProjectFlatSessionItem, rank: number) => {
        const id = candidate.session.sessionId;
        const prev = byId.get(id);
        if (!prev) {
            byId.set(id, { item: candidate, rank });
            return;
        }
        const preferred = rank > prev.rank ? candidate : prev.item;
        const other = rank > prev.rank ? prev.item : candidate;
        const mergedStatus = preferred.session.status !== 'history' ? preferred.session.status : other.session.status;
        const mergedSession: TreeSessionRow = {
            ...preferred.session,
            displayTitle: preferred.session.displayTitle || other.session.displayTitle || id,
            updatedAt: Math.max(preferred.session.updatedAt, other.session.updatedAt),
            executed: preferred.session.executed || other.session.executed,
            status: mergedStatus,
        };
        byId.set(id, {
            item: { ...preferred, session: mergedSession },
            rank: Math.max(rank, prev.rank),
        });
    };

    for (const sess of projectScopeInput.globalRows) {
        upsert({ session: sess, scope: projectScopeInput.scope }, 0);
    }

    for (const feat of featureInputs) {
        for (const sess of feat.globalRows) {
            upsert({ session: sess, scope: feat.scope, contextLabel: feat.scope.title }, 1);
        }
    }

    const allScopes = [projectScopeInput, ...featureInputs];
    for (const scopeInput of allScopes) {
        scopeInput.tasks.forEach((task, idx) => {
            const compactCode = (task.code || String(idx + 1).padStart(2, '0')).replace(/^TASK\s*/i, '');
            const cleanTitle = stripLeadingTaskCode(task.title, compactCode);
            const contextLabel = compactCode ? `${compactCode} · ${cleanTitle}` : cleanTitle;
            for (const sess of scopeInput.taskSessionsMap[task.id] ?? []) {
                upsert({ session: sess, scope: scopeInput.scope, task, contextLabel }, 2);
            }
        });
    }

    const flat = [...byId.values()]
        .map(entry => entry.item)
        .sort((a, b) => b.session.updatedAt - a.session.updatedAt || b.session.sessionId.localeCompare(a.session.sessionId));

    return childrenByParent ? filterNestedProjectFlatSessions(flat, childrenByParent) : flat;
}

export function computeProjectFlatCounts(
    flatSessions: ProjectFlatSessionItem[],
    childrenByParent?: Record<string, ActiveChildSessionRow[]>,
): FeatureLiveCounts {
    let running = 0;
    let attention = 0;
    const seenIds = new Set<string>(flatSessions.map(item => item.session.sessionId));
    for (const item of flatSessions) {
        const s = item.session;
        if (s.status === 'running') running++;
        else if (s.status === 'attention' || s.status === 'failed') attention++;
        if (childrenByParent) {
            for (const child of childrenByParent[s.sessionId] ?? []) {
                if (child.sessionId && seenIds.has(child.sessionId)) continue;
                if (child.sessionId) seenIds.add(child.sessionId);
                if (child.status === 'running') running++;
                else if (child.status === 'attention' || child.status === 'failed') attention++;
            }
        }
    }
    return { running, attention, totalSessions: flatSessions.length };
}

export function sessionMatchesStatusFilter(status: TreeSessionStatus, filter: WorkspaceStatusFilter): boolean {
    if (filter === 'all') return true;
    if (filter === 'running') return status === 'running';
    return status === 'attention' || status === 'failed';
}

export function childMatchesQuery(child: ActiveChildSessionRow, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${child.title} ${child.roleName ?? ''} ${child.agent ?? ''} ${child.directGoalScope?.taskId ?? ''}`.toLowerCase().includes(q);
}

export function sessionRowMatchesFilter(
    session: TreeSessionRow,
    filter: WorkspaceStatusFilter,
    childrenByParent?: Record<string, ActiveChildSessionRow[]>,
): boolean {
    if (sessionMatchesStatusFilter(session.status, filter)) return true;
    const children = childrenByParent?.[session.sessionId];
    return !!children && children.some(child => sessionMatchesStatusFilter(child.status, filter));
}

export function sessionRowMatchesQuery(
    session: TreeSessionRow,
    query: string,
    childrenByParent?: Record<string, ActiveChildSessionRow[]>,
): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    if (session.displayTitle.toLowerCase().includes(q)) return true;
    const children = childrenByParent?.[session.sessionId];
    return !!children && children.some(child => childMatchesQuery(child, q));
}

export function taskMatchesFilter(
    task: GoalTask,
    sessions: TreeSessionRow[],
    query: string,
    filter: WorkspaceStatusFilter,
    parentMatchedQuery: boolean,
    childrenByParent?: Record<string, ActiveChildSessionRow[]>,
): boolean {
    const q = query.trim().toLowerCase();
    const textMatch = !q || parentMatchedQuery
        || `${task.id} ${(task.legacyIds ?? []).join(' ')} ${task.code ?? ''} ${task.title} ${task.goal}`.toLowerCase().includes(q)
        || sessions.some(s => sessionRowMatchesQuery(s, q, childrenByParent));
    if (!textMatch) return false;
    if (filter === 'all') return true;
    if (filter === 'running') {
        return task.status === 'running'
            || sessions.some(s => sessionRowMatchesFilter(s, 'running', childrenByParent));
    }
    return task.status === 'blocked'
        || task.status === 'review'
        || sessions.some(s => sessionRowMatchesFilter(s, 'attention', childrenByParent));
}

/**
 * Approved V2.1 layout contract:
 * - Opening any file enters Split View by default: [ Chat (left) | Document (middle) ] beside [ Right Panel ].
 * - On standard desktop widths (< 1840px), entering Split View auto-folds the left workspace tree;
 *   closing the last file auto-restores it.
 * - Maximizing a file hides both sidebars and chat for distraction-free reading.
 */
export function resolveCenterSplitLayout(input: {
    hasFileOpen: boolean;
    splitPreference: SplitPreference;
    activeCenterTab: 'chat' | 'file';
    maximized: boolean;
    leftSidebarOpen: boolean;
    rightPanelOpen: boolean;
    viewportWidth: number;
}): CenterLayoutPlan {
    if (input.hasFileOpen && input.maximized) {
        return {
            splitActive: false,
            showChat: false,
            showDoc: true,
            showLeftTree: false,
            showRightPanel: false,
            autoFoldLeft: false,
        };
    }

    if (!input.hasFileOpen) {
        return {
            splitActive: false,
            showChat: true,
            showDoc: false,
            showLeftTree: input.leftSidebarOpen,
            showRightPanel: input.rightPanelOpen,
            autoFoldLeft: false,
        };
    }

    const splitActive = input.splitPreference === 'split';
    if (splitActive) {
        return {
            splitActive: true,
            showChat: true,
            showDoc: true,
            showLeftTree: input.leftSidebarOpen,
            showRightPanel: input.rightPanelOpen,
            autoFoldLeft: input.viewportWidth < TREE_ULTRA_WIDE_MIN_WIDTH,
        };
    }

    return {
        splitActive: false,
        showChat: input.activeCenterTab === 'chat',
        showDoc: input.activeCenterTab === 'file',
        showLeftTree: input.leftSidebarOpen,
        showRightPanel: input.rightPanelOpen,
        autoFoldLeft: false,
    };
}

export function isLiveActiveStatus(status: TreeSessionStatus): boolean {
    return status === 'running' || status === 'attention' || status === 'failed' || status === 'unread';
}

export function compactAgentBadge(flavor?: string | null): string | undefined {
    if (!flavor) return undefined;
    const lower = flavor.toLowerCase();
    if (lower === 'antigravity') return 'AGY';
    if (lower === 'codex' || lower === 'gpt' || lower === 'openai') return 'Codex';
    if (lower === 'claude') return 'Claude';
    return flavor;
}

function mapDelegatedTaskStatus(raw?: string): TreeSessionStatus {
    if (raw === 'running' || raw === 'starting') return 'running';
    if (raw === 'waiting-for-input' || raw === 'needs-input') return 'attention';
    if (raw === 'failed' || raw === 'error') return 'failed';
    if (raw === 'completed' || raw === 'succeeded') return 'completed';
    if (raw === 'cancelled' || raw === 'canceled') return 'history';
    return 'idle';
}

function statusSortRank(status: TreeSessionStatus): number {
    if (status === 'attention') return 0;
    if (status === 'failed') return 1;
    if (status === 'running') return 2;
    if (status === 'unread') return 3;
    if (status === 'completed') return 4;
    if (status === 'idle') return 5;
    return 6;
}

function isEligibleLiveSession(session: Session, machineId: string): boolean {
    if (!session || !session.metadata) return false;
    if (session.metadata.machineId !== machineId) return false;
    if (isProjectSessionDeleted(session.id)) return false;
    if (isRetiredSession(session) || isArchivedLifecycleState(session.metadata.lifecycleState)) return false;
    if (isProjectConversationArchived({ updatedAt: session.updatedAt }, session)) return false;
    return true;
}

type ResolvedGoalMatch = {
    projectTitle: string | null;
    taskCode?: string;
    isIndependent: boolean;
    directGoalScope?: SessionGoalScopeRef;
};

export function resolveSessionGoalScope(
    session: Session,
    projects: GoalProject[],
    boards?: Record<string, { snapshot: { tasks: GoalTask[] } }>,
    uniqueEngineeringProjects?: Map<string, GoalProject>,
    availableScopePaths?: ReadonlySet<string>,
): ResolvedGoalMatch {
    const meta = session.metadata;
    if (!meta || meta.goalAssociationSuppressed) {
        return { projectTitle: null, isIndependent: true };
    }

    const scopeAvailable = (project: GoalProject, featurePath?: string): boolean => {
        if (!availableScopePaths) return true;
        if (featurePath) {
            return availableScopePaths.has(normalizeArchivePath(featurePath));
        }
        const normProj = normalizeArchivePath(project.projectPath);
        if (availableScopePaths.has(normProj)) return true;
        return project.features.some(f => availableScopePaths.has(normalizeArchivePath(f.featurePath)));
    };

    const resolveTaskBinding = (featurePath: string, taskId?: string): { taskCode?: string; taskNavigable: boolean } => {
        if (!taskId) return { taskNavigable: true };
        const board = boards?.[featurePath];
        if (!board) return { taskNavigable: true };
        const matched = board.snapshot.tasks.find(t => t.id === taskId);
        if (!matched) return { taskNavigable: false };
        const code = (matched.code || '').replace(/^TASK\s*/i, '').trim();
        return { taskCode: code || undefined, taskNavigable: true };
    };

    const matchByFeatureOrProject = (targetPath: string, taskId?: string): ResolvedGoalMatch | null => {
        const normTarget = normalizeArchivePath(targetPath);
        for (const project of projects) {
            const normProj = normalizeArchivePath(project.projectPath);
            if (project.direct && normalizeArchivePath(project.direct.featurePath) === normTarget) {
                const { taskCode, taskNavigable } = resolveTaskBinding(project.direct.featurePath, taskId);
                return {
                    projectTitle: project.title,
                    taskCode,
                    isIndependent: false,
                    directGoalScope: taskNavigable && scopeAvailable(project, project.direct.featurePath)
                        ? {
                            projectPath: project.projectPath,
                            featurePath: project.direct.featurePath,
                            taskId,
                        }
                        : undefined,
                };
            }
            for (const feature of project.features) {
                if (normalizeArchivePath(feature.featurePath) === normTarget) {
                    const { taskCode, taskNavigable } = resolveTaskBinding(feature.featurePath, taskId);
                    return {
                        projectTitle: project.title,
                        taskCode,
                        isIndependent: false,
                        directGoalScope: taskNavigable && scopeAvailable(project, feature.featurePath)
                            ? {
                                projectPath: project.projectPath,
                                featurePath: feature.featurePath,
                                taskId,
                            }
                            : undefined,
                    };
                }
            }
            if (normProj === normTarget) {
                const hasAnyScope = Boolean(project.direct || project.features.length > 0);
                const targetFeature = project.direct ? project.direct.featurePath : undefined;
                const { taskCode, taskNavigable } = resolveTaskBinding(project.projectPath, taskId);
                return {
                    projectTitle: project.title,
                    taskCode,
                    isIndependent: false,
                    directGoalScope: hasAnyScope && taskNavigable && scopeAvailable(project, targetFeature) && (!taskId || !!project.direct)
                        ? {
                            projectPath: project.projectPath,
                            featurePath: targetFeature,
                            taskId,
                        }
                        : undefined,
                };
            }
        }
        return null;
    };

    if (meta.goalBoard?.featurePath) {
        const matched = matchByFeatureOrProject(meta.goalBoard.featurePath, meta.goalBoard.taskId);
        if (matched) return matched;
        const fallbackTitle = normalizeArchivePath(meta.goalBoard.featurePath).split('/').filter(Boolean).pop() ?? null;
        return { projectTitle: fallbackTitle, isIndependent: false };
    }

    const normPath = normalizeArchivePath(meta.path || '');
    if (normPath) {
        const exact = matchByFeatureOrProject(normPath);
        if (exact) return exact;

        // Check if session path lives inside a known project/feature task directory.
        let bestProject: GoalProject | undefined;
        let bestLen = -1;
        for (const project of projects) {
            const normProj = normalizeArchivePath(project.projectPath);
            if (normProj && normPath.startsWith(`${normProj}/`) && normProj.length > bestLen) {
                bestProject = project;
                bestLen = normProj.length;
            }
        }
        if (bestProject) {
            const candidateFeatures = [
                ...(bestProject.direct ? [bestProject.direct.featurePath] : []),
                ...bestProject.features.map(f => f.featurePath),
            ];
            for (const fp of candidateFeatures) {
                const board = boards?.[fp];
                if (!board) continue;
                for (const task of board.snapshot.tasks) {
                    const normTaskDir = normalizeArchivePath(taskDirectoryPath(task));
                    if (normTaskDir && (normPath === normTaskDir || normPath.startsWith(`${normTaskDir}/`))) {
                        const code = (task.code || '').replace(/^TASK\s*/i, '').trim() || undefined;
                        // projectSessionMatchesTask requires exact directory match when metadata.goalBoard is absent.
                        const exactTaskDir = normPath === normTaskDir && scopeAvailable(bestProject, fp);
                        return {
                            projectTitle: bestProject.title,
                            taskCode: code,
                            isIndependent: false,
                            directGoalScope: exactTaskDir
                                ? {
                                    projectPath: bestProject.projectPath,
                                    featurePath: fp,
                                    taskId: task.id,
                                }
                                : undefined,
                        };
                    }
                }
            }
            return { projectTitle: bestProject.title, isIndependent: false };
        }

        // Fall back to unique engineeringPath ownership (code repo bound to exactly one Goal project).
        const engMap = uniqueEngineeringProjects ?? buildUniqueEngineeringMap(projects);
        let bestEngProject: GoalProject | undefined;
        let bestEngLen = -1;
        for (const [engPath, project] of engMap.entries()) {
            if ((normPath === engPath || normPath.startsWith(`${engPath}/`)) && engPath.length > bestEngLen) {
                bestEngProject = project;
                bestEngLen = engPath.length;
            }
        }
        if (bestEngProject) {
            return { projectTitle: bestEngProject.title, isIndependent: false };
        }
    }

    return { projectTitle: null, isIndependent: true };
}

function buildUniqueEngineeringMap(projects: GoalProject[]): Map<string, GoalProject> {
    const grouped = new Map<string, GoalProject[]>();
    for (const project of projects) {
        const raw = project.engineeringPath?.trim();
        if (!raw) continue;
        const norm = normalizeArchivePath(raw);
        if (!norm) continue;
        const list = grouped.get(norm) ?? [];
        list.push(project);
        grouped.set(norm, list);
    }
    const unique = new Map<string, GoalProject>();
    for (const [norm, list] of grouped.entries()) {
        if (list.length === 1) unique.set(norm, list[0]);
    }
    return unique;
}

type SessionChildrenInput = {
    liveSessions: Record<string, Session>;
    unread: ReadonlySet<string>;
    connected: boolean;
    machineId: string;
    projects: GoalProject[];
    boards?: Record<string, { snapshot: { tasks: GoalTask[] } }>;
    availableScopePaths?: ReadonlySet<string>;
};

function buildSessionChildrenGraph(input: SessionChildrenInput) {
    const {
        liveSessions,
        unread,
        connected,
        machineId,
        projects,
        boards,
        availableScopePaths,
    } = input;

    const eligibleById = new Map<string, Session>();
    const parentLookupByOwnerId = new Map<string, string>();
    for (const session of Object.values(liveSessions)) {
        if (isEligibleLiveSession(session, machineId)) {
            eligibleById.set(session.id, session);
            parentLookupByOwnerId.set(session.id, session.id);
            const execId = (session as Session & { executionSessionId?: string }).executionSessionId;
            if (execId) parentLookupByOwnerId.set(execId, session.id);
        }
    }

    const uniqueEngMap = buildUniqueEngineeringMap(projects);
    const statusById = new Map<string, TreeSessionStatus>();
    for (const id of eligibleById.keys()) {
        statusById.set(id, classifySessionStatus(id, liveSessions, unread, connected));
    }

    const directChildrenMap = new Map<string, ActiveChildSessionRow[]>();
    const ownedChildSessionIds = new Set<string>();
    const childParentMap = new Map<string, string>();

    const wouldCreateCycle = (parentId: string, childId: string): boolean => {
        if (parentId === childId) return true;
        let cur: string | undefined = parentId;
        const seen = new Set<string>([childId]);
        while (cur) {
            if (seen.has(cur)) return true;
            seen.add(cur);
            cur = childParentMap.get(cur);
        }
        return false;
    };

    const addChild = (parentId: string, child: ActiveChildSessionRow) => {
        if (child.sessionId) {
            if (wouldCreateCycle(parentId, child.sessionId)) return;
            if (ownedChildSessionIds.has(child.sessionId)) return;
            ownedChildSessionIds.add(child.sessionId);
            childParentMap.set(child.sessionId, parentId);
        }
        const list = directChildrenMap.get(parentId) ?? [];
        list.push(child);
        directChildrenMap.set(parentId, list);
    };

    // 1) Delegated tasks declared on parent sessions (delegationV2.tasks / delegatedTasks).
    for (const parent of eligibleById.values()) {
        const ownerId = (parent as Session & { executionSessionId?: string }).executionSessionId ?? parent.id;
        const rawTasks = parent.metadata?.delegationV2?.tasks ?? parent.metadata?.delegatedTasks ?? [];
        const seenTaskIds = new Set<string>();
        for (const item of rawTasks) {
            if (!item || (item.parentSessionId && item.parentSessionId !== ownerId && item.parentSessionId !== parent.id)) {
                continue;
            }
            if (seenTaskIds.has(item.id)) continue;
            seenTaskIds.add(item.id);
            const childId = item.childSessionId;
            if (childId && isProjectSessionDeleted(childId)) continue;
            const liveChild = childId ? liveSessions[childId] : undefined;
            if (liveChild && (isRetiredSession(liveChild) || isArchivedLifecycleState(liveChild.metadata?.lifecycleState) || isProjectConversationArchived({ updatedAt: liveChild.updatedAt }, liveChild))) {
                continue;
            }
            let status = mapDelegatedTaskStatus(item.status);
            if (childId && eligibleById.has(childId)) {
                const liveStatus = statusById.get(childId) ?? 'idle';
                // Preserve delegated starting/running/waiting-for-input when a fresh or between-turn child session classifies as idle.
                if (liveStatus !== 'idle' || (status !== 'attention' && status !== 'running')) {
                    status = liveStatus;
                }
            }
            const resolvedScope = liveChild
                ? resolveSessionGoalScope(liveChild, projects, boards, uniqueEngMap, availableScopePaths)
                : undefined;
            addChild(parent.id, {
                id: childId ? `session:${childId}` : `delegated:${item.id}`,
                sessionId: childId,
                title: item.title || (liveChild ? getSessionName(liveChild) : item.id),
                status,
                agent: compactAgentBadge(item.agent ?? liveChild?.metadata?.flavor),
                roleName: item.roleName,
                updatedAt: Math.max(item.updatedAt ?? item.startedAt ?? 0, liveChild?.updatedAt ?? 0),
                kind: 'delegated',
                directGoalScope: resolvedScope?.directGoalScope,
            });
        }
    }

    // 2) Live child sessions linked via linkedChildSession, unpromoted non-preparing sideChat, or goalBoard.parentSessionId.
    for (const candidate of eligibleById.values()) {
        if (ownedChildSessionIds.has(candidate.id)) continue;
        const meta = candidate.metadata;
        if (!meta) continue;

        let parentId: string | undefined;
        let kind: ActiveChildSessionRow['kind'] | undefined;
        if (meta.parentSessionId && meta.linkedChildSession === true) {
            parentId = parentLookupByOwnerId.get(meta.parentSessionId);
            if (parentId) kind = 'linked';
        } else if (meta.sideChat?.parentSessionId && !meta.sideChat.promotedAt && !meta.sideChat.preparing) {
            parentId = parentLookupByOwnerId.get(meta.sideChat.parentSessionId);
            if (parentId) kind = 'sideChat';
        } else if (meta.goalBoard?.parentSessionId) {
            parentId = parentLookupByOwnerId.get(meta.goalBoard.parentSessionId);
            if (parentId) kind = 'goalChild';
        }
        if (!parentId || !kind) continue;

        const resolvedScope = resolveSessionGoalScope(candidate, projects, boards, uniqueEngMap, availableScopePaths);
        addChild(parentId, {
            id: `session:${candidate.id}`,
            sessionId: candidate.id,
            title: getSessionName(candidate),
            status: statusById.get(candidate.id) ?? 'idle',
            agent: compactAgentBadge(meta.flavor),
            updatedAt: candidate.updatedAt,
            kind,
            directGoalScope: resolvedScope.directGoalScope,
        });
    }

    const collectChildrenFlat = (rootId: string): ActiveChildSessionRow[] => {
        const collected: ActiveChildSessionRow[] = [];
        const visited = new Set<string>([rootId]);
        const queue: string[] = [rootId];
        while (queue.length > 0) {
            const currentId = queue.shift()!;
            const kids = directChildrenMap.get(currentId) ?? [];
            for (const kid of kids) {
                collected.push(kid);
                if (kid.sessionId && !visited.has(kid.sessionId)) {
                    visited.add(kid.sessionId);
                    queue.push(kid.sessionId);
                }
            }
        }
        return collected.sort(
            (a, b) => statusSortRank(a.status) - statusSortRank(b.status) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
        );
    };

    const childrenByParent: Record<string, ActiveChildSessionRow[]> = {};
    for (const parentId of directChildrenMap.keys()) {
        const list = collectChildrenFlat(parentId);
        if (list.length > 0) childrenByParent[parentId] = list;
    }

    return {
        eligibleById,
        uniqueEngMap,
        statusById,
        ownedChildSessionIds,
        childrenByParent,
    };
}

export function buildChildrenByParent(input: SessionChildrenInput): Record<string, ActiveChildSessionRow[]> {
    return buildSessionChildrenGraph(input).childrenByParent;
}

export function buildActiveSessionForest(input: SessionChildrenInput & {
    includeIndependent?: boolean;
    filter?: WorkspaceStatusFilter;
    query?: string;
}): ActiveSessionForestResult {
    const {
        projects,
        boards,
        availableScopePaths,
        includeIndependent = true,
        filter = 'all',
        query = '',
    } = input;

    const {
        eligibleById,
        uniqueEngMap,
        statusById,
        ownedChildSessionIds,
        childrenByParent,
    } = buildSessionChildrenGraph(input);

    const allActiveRoots: ActiveParentSessionRow[] = [];
    for (const session of eligibleById.values()) {
        if (ownedChildSessionIds.has(session.id)) continue;
        const selfStatus = statusById.get(session.id) ?? 'idle';
        const children = childrenByParent[session.id] ?? [];
        const hasActiveChild = children.some(c => isLiveActiveStatus(c.status));
        if (!isLiveActiveStatus(selfStatus) && !hasActiveChild) continue;

        const resolved = resolveSessionGoalScope(session, projects, boards, uniqueEngMap, availableScopePaths);
        let runningChildCount = 0;
        let attentionChildCount = 0;
        let latestActivityAt = session.updatedAt;
        for (const c of children) {
            if (c.status === 'running') runningChildCount++;
            else if (c.status === 'attention' || c.status === 'failed') attentionChildCount++;
            if (c.updatedAt > latestActivityAt) latestActivityAt = c.updatedAt;
        }

        allActiveRoots.push({
            sessionId: session.id,
            displayTitle: getSessionName(session),
            status: selfStatus,
            agent: compactAgentBadge(session.metadata?.flavor),
            updatedAt: session.updatedAt,
            latestActivityAt,
            projectTitle: resolved.projectTitle,
            taskCode: resolved.taskCode,
            isIndependent: resolved.isIndependent,
            directGoalScope: resolved.directGoalScope,
            children,
            runningChildCount,
            attentionChildCount,
        });
    }

    const effectiveRank = (row: ActiveParentSessionRow): number => {
        let best = statusSortRank(row.status);
        for (const c of row.children) {
            const rank = statusSortRank(c.status);
            if (rank < best) best = rank;
        }
        return best;
    };

    allActiveRoots.sort(
        (a, b) => effectiveRank(a) - effectiveRank(b) || b.latestActivityAt - a.latestActivityAt || a.sessionId.localeCompare(b.sessionId),
    );

    const independentHidden = includeIndependent ? 0 : allActiveRoots.filter(row => row.isIndependent).length;
    const scopedRoots = includeIndependent ? allActiveRoots : allActiveRoots.filter(row => !row.isIndependent);

    let running = 0;
    let attention = 0;
    let unreadCount = 0;
    for (const row of scopedRoots) {
        if (row.status === 'running' || row.runningChildCount > 0) running++;
        if (row.status === 'attention' || row.status === 'failed' || row.attentionChildCount > 0) attention++;
        if (row.status === 'unread' || row.children.some(c => c.status === 'unread')) unreadCount++;
    }

    const q = query.trim().toLowerCase();
    const items = scopedRoots.filter(row => {
        const matchesStatus = filter === 'all'
            || (filter === 'running' && (row.status === 'running' || row.runningChildCount > 0))
            || (filter === 'attention' && (row.status === 'attention' || row.status === 'failed' || row.attentionChildCount > 0));
        if (!matchesStatus) return false;
        if (!q) return true;
        return row.displayTitle.toLowerCase().includes(q)
            || (row.projectTitle ?? '').toLowerCase().includes(q)
            || row.children.some(c => c.title.toLowerCase().includes(q) || (c.roleName ?? '').toLowerCase().includes(q));
    });

    return {
        items,
        counts: {
            total: scopedRoots.length,
            running,
            attention,
            unread: unreadCount,
            independentHidden,
        },
        childrenByParent,
    };
}

function formatTaskCompactLabel(task: GoalTask, idx: number): string {
    const compactCode = (task.code || String(idx + 1).padStart(2, '0')).replace(/^TASK\s*/i, '').trim();
    const cleanTitle = stripLeadingTaskCode(task.title, compactCode);
    return compactCode ? `${compactCode} · ${cleanTitle}` : cleanTitle;
}

/**
 * Search projects, subprojects (features), tasks (including GFT IDs), and live sessions/child sessions
 * that live outside the currently visible Active Workspace tree.
 */
export function buildExternalWorkspaceSearchHits(input: {
    query: string;
    filter: WorkspaceStatusFilter;
    projects: GoalProject[];
    catalogTargets: GoalAssociationTarget[];
    visibleProjectPaths: ReadonlySet<string>;
    visibleFeaturePaths: ReadonlySet<string>;
    loadedVisibleFeaturePaths?: ReadonlySet<string>;
    visibleSessionIds: ReadonlySet<string>;
    availableScopePaths: ReadonlySet<string>;
    availableProjectPaths?: ReadonlySet<string>;
    liveSessions: Record<string, Session>;
    childrenByParent: Record<string, ActiveChildSessionRow[]>;
    unread: ReadonlySet<string>;
    connected: boolean;
    machineId: string;
    boards?: Record<string, { snapshot: { tasks: GoalTask[] } }>;
    limit?: number;
}): WorkspaceExternalSearchHit[] {
    const q = input.query.trim().toLowerCase();
    if (!q) return [];

    const copy = treeWorkspaceCopy();
    const maxHits = input.limit ?? 40;
    const {
        filter,
        projects,
        catalogTargets,
        visibleProjectPaths,
        visibleFeaturePaths,
        loadedVisibleFeaturePaths,
        visibleSessionIds,
        availableScopePaths,
        availableProjectPaths,
        liveSessions,
        childrenByParent,
        unread,
        connected,
        machineId,
        boards,
    } = input;
    const visibleTaskFeaturePaths = loadedVisibleFeaturePaths ?? visibleFeaturePaths;

    const projectByPath = new Map<string, GoalProject>();
    const featureByPath = new Map<string, { project: GoalProject; title: string; featurePath: string; isDirect: boolean }>();
    for (const project of projects) {
        const normProj = normalizeArchivePath(project.projectPath);
        projectByPath.set(normProj, project);
        if (project.direct) {
            featureByPath.set(normalizeArchivePath(project.direct.featurePath), {
                project,
                title: project.direct.title || project.title,
                featurePath: project.direct.featurePath,
                isDirect: true,
            });
        }
        for (const feature of project.features) {
            featureByPath.set(normalizeArchivePath(feature.featurePath), {
                project,
                title: feature.title,
                featurePath: feature.featurePath,
                isDirect: false,
            });
        }
    }

    const catalogTaskByKey = new Map<string, GoalAssociationTarget>();
    const catalogTaskById = new Map<string, GoalAssociationTarget>();
    for (const target of catalogTargets) {
        if (target.kind === 'task' && target.taskId) {
            catalogTaskByKey.set(`${normalizeArchivePath(target.featurePath)}::${target.taskId}`, target);
            if (!catalogTaskById.has(target.taskId)) catalogTaskById.set(target.taskId, target);
        }
    }

    const projectIsAvailable = (projectPath: string): boolean => {
        const normProj = normalizeArchivePath(projectPath);
        if (availableProjectPaths) return availableProjectPaths.has(normProj);
        if (availableScopePaths.has(normProj)) return true;
        const proj = projectByPath.get(normProj);
        return Boolean(proj?.features.some(f => availableScopePaths.has(normalizeArchivePath(f.featurePath))));
    };

    const featureIsAvailable = (featurePath: string): boolean =>
        availableScopePaths.has(normalizeArchivePath(featurePath));

    const pathSlug = (p: string): string => normalizeArchivePath(p).split('/').pop() ?? '';

    const goalHits: WorkspaceExternalGoalHit[] = [];
    const seenGoalIds = new Set<string>();
    const pushGoalHit = (hit: WorkspaceExternalGoalHit) => {
        if (seenGoalIds.has(hit.id)) return;
        seenGoalIds.add(hit.id);
        goalHits.push(hit);
    };

    if (filter === 'all') {
        for (const target of catalogTargets) {
            const normProj = normalizeArchivePath(target.projectPath);
            const normFeat = normalizeArchivePath(target.featurePath);
            if (target.kind === 'project') {
                if (!projectIsAvailable(target.projectPath)) continue;
            } else if (!featureIsAvailable(target.featurePath)) {
                continue;
            }
            const slug = pathSlug(target.featurePath);
            const hay = `${target.title} ${target.projectTitle} ${target.featureTitle ?? ''} ${target.taskId ?? ''} ${slug}`.toLowerCase();
            if (!hay.includes(q)) continue;

            if (target.kind === 'project') {
                if (visibleProjectPaths.has(normProj)) continue;
                const raw = projectByPath.get(normProj);
                const resolvedFeaturePath = raw?.direct?.featurePath ?? raw?.features[0]?.featurePath ?? target.featurePath;
                pushGoalHit({
                    id: `project:${normProj}`,
                    kind: 'project',
                    title: target.title,
                    projectPath: target.projectPath,
                    projectTitle: target.projectTitle,
                    featurePath: resolvedFeaturePath,
                    subtitle: copy.notInWorkspaceTag,
                });
            } else if (target.kind === 'feature') {
                if (visibleFeaturePaths.has(normFeat)) continue;
                pushGoalHit({
                    id: `feature:${normFeat}`,
                    kind: 'feature',
                    title: target.title,
                    projectPath: target.projectPath,
                    projectTitle: target.projectTitle,
                    featurePath: target.featurePath,
                    featureTitle: target.featureTitle ?? target.title,
                    subtitle: visibleProjectPaths.has(normProj)
                        ? target.projectTitle
                        : `${target.projectTitle} · ${copy.notInWorkspaceTag}`,
                });
            } else if (target.kind === 'task' && target.taskId) {
                if (visibleTaskFeaturePaths.has(normFeat)) continue;
                const isDirectFeature = normFeat === normProj;
                const pathParts = isDirectFeature
                    ? [target.projectTitle]
                    : [target.projectTitle, target.featureTitle || featureByPath.get(normFeat)?.title].filter(Boolean);
                pushGoalHit({
                    id: `task:${normFeat}:${target.taskId}`,
                    kind: 'task',
                    title: target.title,
                    projectPath: target.projectPath,
                    projectTitle: target.projectTitle,
                    featurePath: target.featurePath,
                    featureTitle: isDirectFeature ? undefined : target.featureTitle,
                    taskId: target.taskId,
                    subtitle: `${pathParts.join(' / ')} · ${target.taskId}`,
                });
            }
        }

        // Synchronous client-side catalog & loaded-board fallback (works at 0ms and offline).
        for (const project of projects) {
            const normProj = normalizeArchivePath(project.projectPath);
            if (!visibleProjectPaths.has(normProj) && projectIsAvailable(project.projectPath)) {
                if (`${project.title} ${project.summary ?? ''} ${pathSlug(project.projectPath)}`.toLowerCase().includes(q)) {
                    pushGoalHit({
                        id: `project:${normProj}`,
                        kind: 'project',
                        title: project.title,
                        projectPath: project.projectPath,
                        projectTitle: project.title,
                        featurePath: project.direct?.featurePath ?? project.features[0]?.featurePath ?? project.projectPath,
                        subtitle: copy.notInWorkspaceTag,
                    });
                }
            }

            const candidateFeatures: Array<{ featurePath: string; title: string; summary?: string; isDirect: boolean }> = [
                ...(project.direct ? [{ ...project.direct, isDirect: true }] : []),
                ...project.features.map(f => ({ ...f, isDirect: false })),
            ];
            for (const feat of candidateFeatures) {
                const normFeat = normalizeArchivePath(feat.featurePath);
                if (!featureIsAvailable(feat.featurePath)) continue;
                if (!feat.isDirect && !visibleFeaturePaths.has(normFeat) && `${project.title} ${feat.title} ${feat.summary ?? ''} ${pathSlug(feat.featurePath)}`.toLowerCase().includes(q)) {
                    pushGoalHit({
                        id: `feature:${normFeat}`,
                        kind: 'feature',
                        title: feat.title,
                        projectPath: project.projectPath,
                        projectTitle: project.title,
                        featurePath: feat.featurePath,
                        featureTitle: feat.title,
                        subtitle: visibleProjectPaths.has(normProj)
                            ? project.title
                            : `${project.title} · ${copy.notInWorkspaceTag}`,
                    });
                }
                const board = boards?.[feat.featurePath];
                if (board && !visibleTaskFeaturePaths.has(normFeat)) {
                    board.snapshot.tasks.forEach((task, idx) => {
                        const hay = `${task.id} ${(task.legacyIds ?? []).join(' ')} ${task.code ?? ''} ${task.title} ${task.goal} ${feat.title} ${project.title}`.toLowerCase();
                        if (!hay.includes(q)) return;
                        const pathParts = feat.isDirect ? [project.title] : [project.title, feat.title];
                        pushGoalHit({
                            id: `task:${normFeat}:${task.id}`,
                            kind: 'task',
                            title: formatTaskCompactLabel(task, idx),
                            projectPath: project.projectPath,
                            projectTitle: project.title,
                            featurePath: feat.featurePath,
                            featureTitle: feat.isDirect ? undefined : feat.title,
                            taskId: task.id,
                            subtitle: `${pathParts.join(' / ')} · ${task.id}`,
                        });
                    });
                }
            }
        }

        const kindOrder = (kind: WorkspaceExternalGoalHit['kind']) => (kind === 'task' ? 0 : kind === 'feature' ? 1 : 2);
        const directTitleMatch = (hit: WorkspaceExternalGoalHit) =>
            hit.title.toLowerCase().includes(q) || (hit.taskId ?? '').toLowerCase().includes(q) ? 0 : 1;
        goalHits.sort(
            (a, b) =>
                directTitleMatch(a) - directTitleMatch(b)
                || kindOrder(a.kind) - kindOrder(b.kind)
                || a.title.localeCompare(b.title),
        );
    }

    // Live sessions & nested child sessions belonging to Goal projects outside visibleSessionIds.
    const uniqueEngMap = buildUniqueEngineeringMap(projects);
    const ownedChildSessionIds = new Set<string>();
    for (const children of Object.values(childrenByParent)) {
        for (const child of children) {
            if (child.sessionId) ownedChildSessionIds.add(child.sessionId);
        }
    }

    const describeScope = (
        scope?: SessionGoalScopeRef,
        fallbackProjectTitle?: string | null,
        sessionPath?: string,
    ): { pathLabel: string; searchText: string } => {
        const parts: string[] = [];
        const searchParts: string[] = [];
        let projectTitle = fallbackProjectTitle ?? undefined;
        let featureTitle: string | undefined;
        let taskLabel: string | undefined;
        let taskId = scope?.taskId;

        if (scope) {
            const proj = projectByPath.get(normalizeArchivePath(scope.projectPath));
            if (proj) projectTitle = proj.title;
            if (scope.featurePath) {
                const normFeat = normalizeArchivePath(scope.featurePath);
                const featInfo = featureByPath.get(normFeat);
                if (featInfo && !featInfo.isDirect) {
                    featureTitle = featInfo.title;
                }
                if (scope.taskId) {
                    const board = boards?.[scope.featurePath];
                    const taskIdx = board ? board.snapshot.tasks.findIndex(t => t.id === scope.taskId) : -1;
                    if (board && taskIdx >= 0) {
                        const task = board.snapshot.tasks[taskIdx];
                        taskLabel = formatTaskCompactLabel(task, taskIdx);
                        if (task.legacyIds?.length) searchParts.push(...task.legacyIds);
                    } else {
                        const catTask = catalogTaskByKey.get(`${normFeat}::${scope.taskId}`) ?? catalogTaskById.get(scope.taskId);
                        if (catTask) {
                            taskLabel = catTask.title;
                            if (!featureTitle && catTask.featureTitle && normFeat !== normalizeArchivePath(scope.projectPath)) {
                                featureTitle = catTask.featureTitle;
                            }
                        }
                    }
                }
            }
        } else if (sessionPath) {
            const normPath = normalizeArchivePath(sessionPath);
            for (const [normFeat, info] of featureByPath.entries()) {
                if (!info.isDirect && (normPath === normFeat || normPath.startsWith(`${normFeat}/`))) {
                    projectTitle = projectTitle ?? info.project.title;
                    featureTitle = info.title;
                    break;
                }
            }
        }

        if (projectTitle) {
            parts.push(projectTitle);
            searchParts.push(projectTitle);
        }
        if (featureTitle && featureTitle !== projectTitle) {
            parts.push(featureTitle);
            searchParts.push(featureTitle);
        }
        if (taskLabel) {
            parts.push(taskLabel);
            searchParts.push(taskLabel);
        }
        if (taskId) searchParts.push(taskId);

        return {
            pathLabel: parts.join(' / '),
            searchText: searchParts.join(' '),
        };
    };

    const isGoalScopeAvailable = (scope?: SessionGoalScopeRef): boolean => {
        if (!scope) return false;
        return scope.featurePath
            ? featureIsAvailable(scope.featurePath)
            : projectIsAvailable(scope.projectPath);
    };

    const sessionScopeIsAvailable = (session: Session, resolved: ResolvedGoalMatch): boolean => {
        if (resolved.isIndependent) return false;
        if (resolved.directGoalScope) {
            return isGoalScopeAvailable(resolved.directGoalScope);
        }
        const meta = session.metadata;
        if (!meta) return false;
        if (meta.goalBoard?.featurePath) {
            return featureIsAvailable(meta.goalBoard.featurePath) || projectIsAvailable(meta.goalBoard.featurePath);
        }
        const normPath = normalizeArchivePath(meta.path || '');
        if (!normPath) return false;
        // If session lives inside a known sub-feature directory, that feature must be available (not archived/deleted).
        for (const [normFeat, info] of featureByPath.entries()) {
            if (!info.isDirect && (normPath === normFeat || normPath.startsWith(`${normFeat}/`))) {
                return featureIsAvailable(normFeat);
            }
        }
        // Check if session lives under a known project root directory or unique engineering repo.
        for (const [normProj] of projectByPath.entries()) {
            if (normPath === normProj || normPath.startsWith(`${normProj}/`)) {
                return projectIsAvailable(normProj);
            }
        }
        for (const [engPath, proj] of uniqueEngMap.entries()) {
            if (normPath === engPath || normPath.startsWith(`${engPath}/`)) {
                return projectIsAvailable(proj.projectPath);
            }
        }
        return false;
    };

    const sessionHits: WorkspaceExternalSessionHit[] = [];
    const seenSessionIds = new Set<string>(visibleSessionIds);

    for (const session of Object.values(liveSessions)) {
        if (!isEligibleLiveSession(session, machineId)) continue;
        if (ownedChildSessionIds.has(session.id)) continue;

        const resolved = resolveSessionGoalScope(session, projects, boards, uniqueEngMap, availableScopePaths);
        const parentScopeAvailable = sessionScopeIsAvailable(session, resolved);
        const parentTitle = getSessionName(session);
        const parentScopeInfo = describeScope(resolved.directGoalScope, resolved.projectTitle, session.metadata?.path);

        if (parentScopeAvailable && !seenSessionIds.has(session.id)) {
            const status = classifySessionStatus(session.id, liveSessions, unread, connected);
            const matchesText = `${parentTitle} ${parentScopeInfo.searchText}`.toLowerCase().includes(q);
            if (matchesText && sessionMatchesStatusFilter(status, filter)) {
                seenSessionIds.add(session.id);
                sessionHits.push({
                    id: `session:${session.id}`,
                    kind: 'session',
                    title: parentTitle,
                    sessionId: session.id,
                    status,
                    agent: compactAgentBadge(session.metadata?.flavor),
                    subtitle: parentScopeInfo.pathLabel || resolved.projectTitle || copy.notInWorkspaceTag,
                    directGoalScope: resolved.directGoalScope,
                    updatedAt: session.updatedAt,
                });
            }
        }

        const children = childrenByParent[session.id] ?? [];
        for (const child of children) {
            if (!child.sessionId || seenSessionIds.has(child.sessionId)) continue;
            const childDirectAvailable = isGoalScopeAvailable(child.directGoalScope);
            // If child carries a directGoalScope pointing to an archived/deleted scope, reject it.
            if (child.directGoalScope && !childDirectAvailable) continue;
            if (!parentScopeAvailable && !childDirectAvailable) continue;
            const childOwnScope = childDirectAvailable ? describeScope(child.directGoalScope) : undefined;
            const matchesText = childMatchesQuery(child, q)
                || Boolean(childOwnScope && childOwnScope.searchText.toLowerCase().includes(q));
            if (!matchesText || !sessionMatchesStatusFilter(child.status, filter)) continue;

            seenSessionIds.add(child.sessionId);
            const displayPath = childOwnScope?.pathLabel || (parentScopeAvailable ? parentScopeInfo.pathLabel : '');
            const subtitle = [displayPath, copy.parentPrefix(parentTitle)].filter(Boolean).join(' · ');
            sessionHits.push({
                id: `child:${child.sessionId}`,
                kind: 'child',
                title: child.title,
                sessionId: child.sessionId,
                status: child.status,
                agent: child.agent,
                roleName: child.roleName,
                parentTitle,
                subtitle,
                directGoalScope: childDirectAvailable ? child.directGoalScope : undefined,
                updatedAt: child.updatedAt,
            });
        }
    }

    sessionHits.sort(
        (a, b) => statusSortRank(a.status) - statusSortRank(b.status) || b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId),
    );

    if (goalHits.length + sessionHits.length <= maxHits) {
        return [...goalHits, ...sessionHits];
    }
    const goalBudget = Math.min(goalHits.length, Math.max(Math.ceil(maxHits * 0.6), maxHits - sessionHits.length));
    const sessionBudget = Math.min(sessionHits.length, maxHits - goalBudget);
    return [...goalHits.slice(0, goalBudget), ...sessionHits.slice(0, sessionBudget)];
}

/**
 * Filter Manage Workspace projects while also surfacing matching subprojects (features) and tasks
 * (including GFT IDs) directly underneath their owning project.
 */
export function buildLibraryProjectMatches(input: {
    projects: GoalProject[];
    query: string;
    catalogTargets?: GoalAssociationTarget[];
    boards?: Record<string, { snapshot: { tasks: GoalTask[] } }>;
    availableScopePaths?: ReadonlySet<string>;
}): Array<{ project: GoalProject; projectMatched: boolean; subMatches: LibraryProjectSubMatch[] }> {
    const q = input.query.trim().toLowerCase();
    if (!q) {
        return input.projects.map(project => ({ project, projectMatched: true, subMatches: [] }));
    }

    const scopeAllowed = (featurePath: string): boolean =>
        !input.availableScopePaths || input.availableScopePaths.has(normalizeArchivePath(featurePath));

    const targetsByProject = new Map<string, GoalAssociationTarget[]>();
    for (const target of input.catalogTargets ?? []) {
        const key = normalizeArchivePath(target.projectPath);
        const list = targetsByProject.get(key) ?? [];
        list.push(target);
        targetsByProject.set(key, list);
    }

    const results: Array<{ project: GoalProject; projectMatched: boolean; subMatches: LibraryProjectSubMatch[] }> = [];
    for (const project of input.projects) {
        const normProj = normalizeArchivePath(project.projectPath);
        const projectMatched = `${project.title} ${project.summary ?? ''} ${project.projectPath}`.toLowerCase().includes(q);
        const subMatches: LibraryProjectSubMatch[] = [];
        const seen = new Set<string>();
        const MAX_LIBRARY_SUB_MATCHES = 12;
        const pushSub = (item: LibraryProjectSubMatch) => {
            if (subMatches.length >= MAX_LIBRARY_SUB_MATCHES) return;
            if (!scopeAllowed(item.featurePath)) return;
            if (seen.has(item.id)) return;
            seen.add(item.id);
            subMatches.push(item);
        };

        for (const feature of project.features) {
            const normFeat = normalizeArchivePath(feature.featurePath);
            const featSlug = normFeat.split('/').pop() ?? '';
            if (`${feature.title} ${feature.summary ?? ''} ${featSlug}`.toLowerCase().includes(q)) {
                pushSub({
                    id: `feature:${normFeat}`,
                    kind: 'feature',
                    projectPath: project.projectPath,
                    featurePath: feature.featurePath,
                    label: feature.title,
                });
            }
            const board = input.boards?.[feature.featurePath];
            if (board) {
                board.snapshot.tasks.forEach((task, idx) => {
                    const hay = `${task.id} ${(task.legacyIds ?? []).join(' ')} ${task.code ?? ''} ${task.title} ${task.goal}`.toLowerCase();
                    if (!hay.includes(q)) return;
                    pushSub({
                        id: `task:${normFeat}:${task.id}`,
                        kind: 'task',
                        projectPath: project.projectPath,
                        featurePath: feature.featurePath,
                        taskId: task.id,
                        label: `${feature.title} / ${formatTaskCompactLabel(task, idx)} · ${task.id}`,
                    });
                });
            }
        }

        if (project.direct) {
            const normDirect = normalizeArchivePath(project.direct.featurePath);
            const board = input.boards?.[project.direct.featurePath];
            if (board) {
                board.snapshot.tasks.forEach((task, idx) => {
                    const hay = `${task.id} ${(task.legacyIds ?? []).join(' ')} ${task.code ?? ''} ${task.title} ${task.goal}`.toLowerCase();
                    if (!hay.includes(q)) return;
                    pushSub({
                        id: `task:${normDirect}:${task.id}`,
                        kind: 'task',
                        projectPath: project.projectPath,
                        featurePath: project.direct!.featurePath,
                        taskId: task.id,
                        label: `${formatTaskCompactLabel(task, idx)} · ${task.id}`,
                    });
                });
            }
        }

        for (const target of targetsByProject.get(normProj) ?? []) {
            if (target.kind === 'project') continue;
            const normFeat = normalizeArchivePath(target.featurePath);
            const featSlug = normFeat === normProj ? '' : (normFeat.split('/').pop() ?? '');
            const ownMatch = `${target.title} ${target.featureTitle ?? ''} ${target.taskId ?? ''} ${featSlug}`.toLowerCase().includes(q);
            if (!ownMatch) continue;
            if (target.kind === 'feature') {
                pushSub({
                    id: `feature:${normFeat}`,
                    kind: 'feature',
                    projectPath: project.projectPath,
                    featurePath: target.featurePath,
                    label: target.title,
                });
            } else if (target.kind === 'task' && target.taskId) {
                const isDirect = normFeat === normProj;
                const prefix = !isDirect && target.featureTitle ? `${target.featureTitle} / ` : '';
                pushSub({
                    id: `task:${normFeat}:${target.taskId}`,
                    kind: 'task',
                    projectPath: project.projectPath,
                    featurePath: target.featurePath,
                    taskId: target.taskId,
                    label: `${prefix}${target.title} · ${target.taskId}`,
                });
            }
        }

        if (projectMatched || subMatches.length > 0) {
            results.push({ project, projectMatched, subMatches });
        }
    }

    return results;
}
