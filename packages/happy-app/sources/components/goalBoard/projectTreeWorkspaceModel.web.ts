import type { GoalProject, GoalTask, GoalTaskSession } from '@slopus/happy-wire';
import type { ProjectLibraryEntry } from '@/sync/projectLibrary';
import { libraryItemAvailable } from '@/sync/projectLibrary';
import type { Session } from '@/sync/storageTypes';
import { mergeProjectTaskHistory } from '@/sync/mergeProjectTaskHistory';
import { isProjectConversationArchived } from '@/sync/projectConversationLifecycle';
import { isProjectSessionDeleted } from '@/sync/projectWorkspaceCache';
import { buildSessionActivity } from '@/components/sessionActivity/sessionActivity';
import { getSessionName, resolveSessionState } from '@/utils/sessionUtils';
import { getCurrentLanguage } from '@/text';

export type WorkspaceStatusFilter = 'all' | 'running' | 'attention';
export type TreeSessionStatus = 'running' | 'attention' | 'failed' | 'unread' | 'completed' | 'idle' | 'history';
export type RightInspectorTab = 'task' | 'steward' | 'files';
export type FileTreeScope = 'task' | 'project';
export type SplitPreference = 'split' | 'tabs';
export type WorkspaceLibraryTab = 'all' | 'hidden' | 'archived' | 'trash';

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
    ephemeral: boolean;
};

export type TreeSessionRow = GoalTaskSession & {
    displayTitle: string;
    status: TreeSessionStatus;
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
    const stripped = trimmed.replace(new RegExp(`^(?:TASK\\s*)?${numeric}(?:\\s*[·\\-—:：.、]\\s*|\\s+)`, 'i'), '');
    return stripped || trimmed;
}

export function treeWorkspaceCopy() {
    if (getCurrentLanguage().startsWith('zh')) {
        return {
            activeWorkspace: '活跃工作台',
            manage: '管理',
            searchPlaceholder: '搜索活跃项目、Task 或会话…',
            all: '全部',
            running: '执行中',
            attention: '待处理',
            projectChat: '项目全局对话',
            featureChat: '子目标全局对话',
            noSessions: '暂无会话',
            newSession: '新建会话',
            newShort: '新建',
            execute: '一键执行',
            runShort: '启动',
            allLibrary: '全部项目库',
            libraryTitle: '全部项目库（管理活跃工作台）',
            librarySubtitle: '只把当前推进的 3~5 个项目置顶到左侧工作台，其余沉淀在这里随搜随取',
            librarySearch: '搜索全部项目或子项目…',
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
            taskStatusPending: '未开始',
            taskStatusRunning: '执行中',
            taskStatusReview: '待审核',
            taskStatusDone: '已完成',
            taskStatusBlocked: '已阻塞',
        };
    }
    return {
        activeWorkspace: 'Active Workspace',
        manage: 'Manage',
        searchPlaceholder: 'Search active projects, tasks, or sessions…',
        all: 'All',
        running: 'Running',
        attention: 'Needs action',
        projectChat: 'Project-wide chat',
        featureChat: 'Feature-wide chat',
        noSessions: 'No sessions yet',
        newSession: 'New session',
        newShort: 'New',
        execute: 'Run Task',
        runShort: 'Run',
        allLibrary: 'Project Library',
        libraryTitle: 'Project Library (Manage Active Workspace)',
        librarySubtitle: 'Pin 3–5 concurrent projects to the left workspace tree; keep the rest archived here.',
        librarySearch: 'Search all projects or subprojects…',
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
            pinned: false, archived: item.archived, ephemeral,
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
                ephemeral: scope.ephemeral,
            };
            groups.set(projNorm, group);
            order.push(projNorm);
        }
        if (scope.isDirect) {
            group.projectScope = scope;
            group.pinned = group.pinned || scope.pinned;
            group.ephemeral = group.ephemeral && scope.ephemeral;
        } else if (!group.features.some(f => normalizeArchivePath(f.featurePath) === normalizeArchivePath(scope.featurePath))) {
            group.features.push(scope);
            group.pinned = group.pinned || scope.pinned;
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
): FeatureLiveCounts {
    let running = 0;
    let attention = 0;
    let totalSessions = 0;
    const all = [...globalSessions, ...Object.values(taskSessionsMap).flat()];
    for (const s of all) {
        totalSessions++;
        if (s.status === 'running') running++;
        else if (s.status === 'attention' || s.status === 'failed') attention++;
    }
    return { running, attention, totalSessions };
}

export function sessionMatchesStatusFilter(status: TreeSessionStatus, filter: WorkspaceStatusFilter): boolean {
    if (filter === 'all') return true;
    if (filter === 'running') return status === 'running';
    return status === 'attention' || status === 'failed';
}

export function taskMatchesFilter(
    task: GoalTask,
    sessions: TreeSessionRow[],
    query: string,
    filter: WorkspaceStatusFilter,
    parentMatchedQuery: boolean,
): boolean {
    const q = query.trim().toLowerCase();
    const textMatch = !q || parentMatchedQuery
        || `${task.code ?? ''} ${task.title} ${task.goal}`.toLowerCase().includes(q)
        || sessions.some(s => s.displayTitle.toLowerCase().includes(q));
    if (!textMatch) return false;
    if (filter === 'all') return true;
    if (filter === 'running') return task.status === 'running' || sessions.some(s => s.status === 'running');
    return task.status === 'blocked' || task.status === 'review' || sessions.some(s => s.status === 'attention' || s.status === 'failed');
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
