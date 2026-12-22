import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { GOAL_TRASH_RETENTION_MS } from '@slopus/happy-wire';
import { createGoalArchiveManager } from './archiveManager';
import { createGoalTrashExpiryScheduler } from './trashExpiry';
import { readCatalog, readProjects } from './catalog';
import { registerProjectGoalHandlers } from './projectService';

const cleanups: Array<() => Promise<unknown> | void> = [];
afterEach(async () => {
    vi.useRealTimers();
    for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function makeFixture(initialNow = 1_700_000_000_000) {
    const home = await mkdtemp(join(tmpdir(), 'goal-archive-mgr-'));
    cleanups.push(() => rm(home, { recursive: true, force: true }));
    const libraryRoot = join(home, '.codex/skills/goal-first-ops');
    const projectsRoot = join(libraryRoot, 'projects');
    await mkdir(projectsRoot, { recursive: true });
    await writeFile(join(projectsRoot, 'index.md'), '# 项目索引\n');
    const realHome = await realpath(home);
    const realLibrary = await realpath(libraryRoot);
    const realProjects = await realpath(projectsRoot);
    let currentTime = initialNow;
    const changed = vi.fn();
    const onTrashChanged = vi.fn();
    const manager = createGoalArchiveManager({
        workingDirectory: realHome,
        homeDirectory: realHome,
        now: () => currentTime,
        changed,
        onTrashChanged,
    });
    return {
        home: realHome,
        libraryRoot: realLibrary,
        projectsRoot: realProjects,
        manager,
        changed,
        onTrashChanged,
        setNow: (ms: number) => { currentTime = ms; },
        getNow: () => currentTime,
    };
}

describe('Goal Archive & Trash Manager (real filesystem)', () => {
    it('creates projects, features, and tasks with parent index sync and duplicate protection', async () => {
        const f = await makeFixture();
        const proj = await f.manager.create({ kind: 'project', title: 'AI × 3D 建模与视频创作', summary: '短片创作合集' });
        expect(proj.success).toBe(true);
        expect(proj.kind).toBe('project');

        // Creating a project alone creates zero sub-features.
        let projects = await readProjects([f.projectsRoot]);
        expect(projects).toHaveLength(1);
        expect(projects[0].title).toBe('AI × 3D 建模与视频创作');
        expect(projects[0].features).toHaveLength(0);

        // Duplicate project name is rejected.
        await expect(f.manager.create({ kind: 'project', title: 'AI × 3D 建模与视频创作' })).rejects.toThrow(/同名/);

        const feat = await f.manager.create({ kind: 'feature', parentPath: proj.projectPath, title: '案例 002 · 潮汐之间', summary: '海岸短片' });
        expect(feat.featurePath).toBeTruthy();

        const task = await f.manager.create({
            kind: 'task',
            parentPath: feat.featurePath,
            title: '搭建海岸浴场与渲染短片',
            summary: '导出最终 1080p 成片',
            status: 'running',
        });
        expect(task.taskId).toMatch(/^GFT-[a-z0-9]{8}$/);

        projects = await readProjects([f.projectsRoot]);
        expect(projects[0].features.map(item => item.title)).toEqual(['案例 002 · 潮汐之间']);

        const projectIndex = await readFile(join(proj.projectPath, 'index.md'), 'utf8');
        expect(projectIndex).toContain('案例 002 · 潮汐之间');
        const featureIndex = await readFile(join(feat.featurePath!, 'index.md'), 'utf8');
        expect(featureIndex).toContain('01 · 搭建海岸浴场与渲染短片');
        const taskIndex = await readFile(join(task.path, 'index.md'), 'utf8');
        expect(taskIndex).toContain('status: running');
        expect(taskIndex).toContain(`task_id: ${task.taskId}`);
        expect(taskIndex).toContain('目标摘要：导出最终 1080p 成片');
    });

    it('renames projects/features/tasks and moves features and tasks while syncing indices', async () => {
        const f = await makeFixture();
        const p1 = await f.manager.create({ kind: 'project', title: '主项目' });
        const p2 = await f.manager.create({ kind: 'project', title: '目标项目' });
        const f1 = await f.manager.create({ kind: 'feature', parentPath: p1.projectPath, title: '原案例' });
        const f2 = await f.manager.create({ kind: 'feature', parentPath: p2.projectPath, title: '目标子目标' });
        const t1 = await f.manager.create({ kind: 'task', parentPath: f1.featurePath, title: '原始任务', summary: '旧说明', status: 'pending' });

        await f.manager.rename({
            kind: 'task',
            targetPath: t1.path,
            title: '更新后的任务',
            summary: '新说明',
            status: 'done',
        });
        const renamedTaskMd = await readFile(join(t1.path, 'index.md'), 'utf8');
        expect(renamedTaskMd).toContain('status: done');
        expect(renamedTaskMd).toContain('# 更新后的任务');
        expect(renamedTaskMd).toContain('目标摘要：新说明');
        expect(await readFile(join(f1.featurePath!, 'index.md'), 'utf8')).toContain('01 · 更新后的任务');

        // Move task from f1 to f2
        const movedTask = await f.manager.move({ kind: 'task', targetPath: t1.path, destinationParentPath: f2.featurePath! });
        expect(movedTask.taskId).toBe(t1.taskId);
        expect(await stat(t1.path).then(() => true, () => false)).toBe(false);
        expect(await stat(movedTask.newPath).then(s => s.isDirectory(), () => false)).toBe(true);
        expect(await readFile(join(f1.featurePath!, 'index.md'), 'utf8')).not.toContain('更新后的任务');
        expect(await readFile(join(f2.featurePath!, 'index.md'), 'utf8')).toContain('更新后的任务');

        // Move feature f1 from p1 to p2
        const movedFeat = await f.manager.move({ kind: 'feature', targetPath: f1.featurePath!, destinationParentPath: p2.projectPath });
        expect(movedFeat.projectPath).toBe(p2.projectPath);
        const projects = await readProjects([f.projectsRoot]);
        expect(projects.find(p => p.projectPath === p1.projectPath)?.features).toHaveLength(0);
        expect(projects.find(p => p.projectPath === p2.projectPath)?.features.map(x => x.title)).toContain('原案例');
    });

    it('archives to .archive/, moves to .trash/, restores with parent checks and duplicate renaming, and purges safely', async () => {
        const f = await makeFixture(1_700_000_000_000);
        const externalRepo = join(f.home, 'external-engineering-repo');
        await mkdir(externalRepo, { recursive: true });
        await writeFile(join(externalRepo, 'README.md'), 'keep me');

        const p1 = await f.manager.create({ kind: 'project', title: 'AI × 3D 建模与视频创作' });
        await writeFile(
            join(p1.projectPath, 'index.md'),
            `---\nengineering_path: ${externalRepo}\n---\n# AI × 3D 建模与视频创作\n`,
        );
        const case2 = await f.manager.create({ kind: 'feature', parentPath: p1.projectPath, title: '案例 002 · 潮汐之间' });
        const t1 = await f.manager.create({ kind: 'task', parentPath: case2.featurePath, title: '制作成片' });

        // Archive case2 -> disappears from active catalog, appears in .archive
        const archived = await f.manager.archive({ kind: 'feature', targetPath: case2.featurePath! });
        expect(archived.entry.kind).toBe('feature');
        expect(archived.entry.summary).toEqual({ tasks: 1 });
        expect((await readProjects([f.projectsRoot]))[0].features).toHaveLength(0);
        expect((await readCatalog([f.projectsRoot])).some(c => c.featurePath === case2.featurePath)).toBe(false);

        let st = await f.manager.state();
        expect(st.archived).toHaveLength(1);
        expect(st.trashed).toHaveLength(0);

        // Move archived item into .trash
        const trashed = await f.manager.trash({ archiveId: archived.entry.id });
        expect(trashed.entry.expiresAt).toBe(1_700_000_000_000 + GOAL_TRASH_RETENTION_MS);
        expect(f.onTrashChanged).toHaveBeenCalled();

        st = await f.manager.state();
        expect(st.archived).toHaveLength(0);
        expect(st.trashed).toHaveLength(1);
        expect(st.trashed[0].restoreBlocked).toBe(false);

        // Trash parent project p1 -> case2 becomes restoreBlocked
        const trashedParent = await f.manager.trash({ kind: 'project', targetPath: p1.projectPath });
        st = await f.manager.state();
        expect(st.trashed.find(item => item.id === trashed.entry.id)?.restoreBlocked).toBe(true);
        await expect(f.manager.restore({ source: 'trash', entryId: trashed.entry.id })).rejects.toThrow(/先恢复所属上级/);

        // Restore parent project first, then create duplicate-named feature, then restore case2 -> auto-renames
        await f.manager.restore({ source: 'trash', entryId: trashedParent.entry.id });
        await f.manager.create({ kind: 'feature', parentPath: p1.projectPath, title: '案例 002 · 潮汐之间' });
        const restoredCase2 = await f.manager.restore({ source: 'trash', entryId: trashed.entry.id });
        expect(restoredCase2.renamed).toBe(true);
        expect(restoredCase2.title).toBe('案例 002 · 潮汐之间（恢复）');
        // Restored task inside restoredCase2 still exists on disk
        expect(await stat(join(restoredCase2.restoredPath, 'tasks')).then(s => s.isDirectory(), () => false)).toBe(true);

        // Trash restoredCase2 and permanently purge it; unregistered folder inside .trash must NOT be touched
        const unregistered = join(f.libraryRoot, '.trash', 'manual-user-folder');
        await mkdir(unregistered, { recursive: true });
        await writeFile(join(unregistered, 'keep.txt'), 'untouched');

        const trashedAgain = await f.manager.trash({ kind: 'feature', targetPath: restoredCase2.restoredPath });
        await f.manager.purge({ entryId: trashedAgain.entry.id });
        expect((await f.manager.state()).trashed).toHaveLength(0);
        expect(await readFile(join(unregistered, 'keep.txt'), 'utf8')).toBe('untouched');

        // Empty trash leaves unregistered folder intact and external engineering repo untouched
        const extra = await f.manager.create({ kind: 'feature', parentPath: p1.projectPath, title: '临时草案' });
        await f.manager.trash({ kind: 'feature', targetPath: extra.featurePath! });
        const emptied = await f.manager.emptyTrash();
        expect(emptied.purgedCount).toBe(1);
        expect(await readFile(join(unregistered, 'keep.txt'), 'utf8')).toBe('untouched');
        expect(await readFile(join(externalRepo, 'README.md'), 'utf8')).toBe('keep me');
        expect(t1.taskId).toBeTruthy();
    });

    it('rejects path escapes and symlink escapes outside projects root', async () => {
        const f = await makeFixture();
        const outside = join(f.home, 'outside-secret');
        await mkdir(outside, { recursive: true });
        await writeFile(join(outside, 'index.md'), '# Secret');
        await symlink(outside, join(f.projectsRoot, 'escape-link'));

        await expect(f.manager.trash({ kind: 'project', targetPath: outside })).rejects.toThrow(/outside/i);
        await expect(f.manager.trash({ kind: 'project', targetPath: join(f.projectsRoot, 'escape-link') })).rejects.toThrow(/outside|escapes/i);
        await expect(f.manager.purge({ entryId: '../projects' })).rejects.toThrow(/Invalid entry ID/i);
        expect(await readFile(join(outside, 'index.md'), 'utf8')).toBe('# Secret');
    });

    it('silently purges expired trash on daemon startup and schedules one-shot expiry without polling', async () => {
        vi.useFakeTimers();
        const start = 1_700_000_000_000;
        const f = await makeFixture(start);
        const p1 = await f.manager.create({ kind: 'project', title: '项目 A' });
        const overdueFeat = await f.manager.create({ kind: 'feature', parentPath: p1.projectPath, title: '已过期案例' });
        const futureFeat = await f.manager.create({ kind: 'feature', parentPath: p1.projectPath, title: '稍后过期案例' });

        // Trash overdue item at t=0 (expires at t=30d)
        await f.manager.trash({ kind: 'feature', targetPath: overdueFeat.featurePath! });
        // Advance clock by 30d + 10s (simulating downtime), trash second item at t=30d+10s (expires at t=60d+10s)
        // First let's trash futureFeat at t=29d + 23h + 59m (expires 1 minute after startup at t=30d + 10s!)
        const almostDone = start + GOAL_TRASH_RETENTION_MS - 10_000;
        f.setNow(start + 60_000);
        await f.manager.trash({ kind: 'feature', targetPath: futureFeat.featurePath! });

        // Jump clock to t = 30d + 10s: overdueFeat expired 10s ago, futureFeat expires in 50s
        const bootTime = start + GOAL_TRASH_RETENTION_MS + 10_000;
        f.setNow(bootTime);
        void almostDone;

        // Also put an unregistered directory in .trash/ to prove scheduler ignores it
        const foreign = join(f.libraryRoot, '.trash', 'foreign-dir');
        await mkdir(foreign, { recursive: true });
        await writeFile(join(foreign, 'note.txt'), 'safe');

        let resolveSecondSweep!: () => void;
        let sweepCount = 0;
        const secondSweepDone = new Promise<void>(resolve => { resolveSecondSweep = resolve; });
        const scheduler = createGoalTrashExpiryScheduler({
            purgeExpired: async () => {
                const res = await f.manager.purgeExpired();
                sweepCount++;
                if (sweepCount === 2) resolveSecondSweep();
                return res;
            },
            now: f.getNow,
        });
        cleanups.push(() => scheduler.dispose());

        const bootSweep = await scheduler.sweepAndSchedule();
        expect(bootSweep.purgedCount).toBe(1);
        expect(scheduler.hasScheduledTimer()).toBe(true);
        expect((await f.manager.state()).trashed.map(x => x.title)).toEqual(['稍后过期案例']);

        // Advance time by 50s -> single-shot timer fires and cleans futureFeat, leaving zero scheduled timers
        f.setNow(bootTime + 50_000);
        await vi.advanceTimersByTimeAsync(50_000);
        await secondSweepDone;
        // Let sweepAndSchedule finish armTimer(null) after purgeExpired resolves
        await Promise.resolve();
        expect((await f.manager.state()).trashed).toHaveLength(0);
        expect(scheduler.hasScheduledTimer()).toBe(false);
        expect(await readFile(join(foreign, 'note.txt'), 'utf8')).toBe('safe');
    });

    it('wires all goalManage* RPC handlers through registerProjectGoalHandlers', async () => {
        const f = await makeFixture();
        const handlers = new Map<string, (input: any) => Promise<any>>();
        const storageDir = join(f.home, 'storage');
        await mkdir(storageDir, { recursive: true });
        const service = registerProjectGoalHandlers(
            { registerHandler: (name, fn) => handlers.set(name, fn) },
            {
                homeDirectory: f.home,
                workingDirectory: f.home,
                storageDirectory: storageDir,
                observe: false,
                enableTrashExpiry: false,
                spawn: vi.fn(),
                send: vi.fn(),
                history: vi.fn(async () => []),
                changed: vi.fn(),
            },
        );
        cleanups.push(() => service.dispose());

        for (const method of [
            'goalArchiveState',
            'goalManageCreate',
            'goalManageRename',
            'goalManageMove',
            'goalManageArchive',
            'goalManageTrash',
            'goalManageRestore',
            'goalManagePurge',
            'goalManageEmptyTrash',
        ]) {
            expect(handlers.has(method)).toBe(true);
        }

        const created = await handlers.get('goalManageCreate')!({ kind: 'project', title: 'RPC 项目' });
        expect(created).toMatchObject({ success: true, title: 'RPC 项目' });
        const trashed = await handlers.get('goalManageTrash')!({ kind: 'project', targetPath: created.path });
        expect(trashed.success).toBe(true);
        const archiveState = await handlers.get('goalArchiveState')!({});
        expect(archiveState.success).toBe(true);
        expect(archiveState.trashed).toHaveLength(1);

        // Disposed service rejects subsequent management RPCs cleanly
        service.dispose();
        const afterDispose = await handlers.get('goalManageCreate')!({ kind: 'project', title: 'Should Fail' });
        expect(afterDispose.success).toBe(false);
    });

    it('rejects symlinked containers/documents and invalid metadata dirNames', async () => {
        const f = await makeFixture();
        const outside = join(f.home, 'outside-target');
        await mkdir(outside, { recursive: true });
        await writeFile(join(outside, 'secret.txt'), 'secret');

        const p1 = await f.manager.create({ kind: 'project', title: 'Symlink Test' });
        // Replace project's features/ with a symlink escaping projectsRoot
        await rm(join(p1.path, 'features'), { recursive: true, force: true });
        await symlink(outside, join(p1.path, 'features'));
        await expect(f.manager.create({ kind: 'feature', parentPath: p1.path, title: 'Escape Feature' })).rejects.toThrow(/symbolic link|outside/i);

        // Replace .trash with a symlink pointing outside libraryRoot
        await symlink(outside, join(f.libraryRoot, '.trash'));
        await expect(f.manager.trash({ kind: 'project', targetPath: p1.path })).rejects.toThrow(/symbolic link|outside/i);
        await rm(join(f.libraryRoot, '.trash'), { force: true });

        // Replace project index.md with a symlink to outside file -> rename must reject
        await rm(join(p1.path, 'index.md'), { force: true });
        await symlink(join(outside, 'secret.txt'), join(p1.path, 'index.md'));
        await expect(f.manager.rename({ kind: 'project', targetPath: p1.path, title: 'Hijack' })).rejects.toThrow(/symlink|symbolic link|outside/i);

        // Malicious metadata.json with dirName: ".." is ignored by readStoredBucket
        const badEntry = join(f.libraryRoot, '.trash', 'bad-entry-1');
        await mkdir(join(badEntry, 'content'), { recursive: true });
        await writeFile(join(badEntry, 'metadata.json'), JSON.stringify({
            version: 1,
            id: 'bad-entry-1',
            kind: 'project',
            title: 'Bad',
            originalPath: join(f.projectsRoot, '..'),
            originalParentPath: '',
            dirName: '..',
            trashedAt: 1,
            expiresAt: 1000,
        }));
        const state = await f.manager.state();
        expect(state.trashed.some(item => item.id === 'bad-entry-1')).toBe(false);
    });

    it('syncs Markdown table rows, ./ and URL-encoded links, YAML goal:, $ tokens, and survives changed() failure during expiry', async () => {
        const f = await makeFixture();
        const p1 = await f.manager.create({ kind: 'project', title: 'Table & YAML' });
        const f1 = await f.manager.create({ kind: 'feature', parentPath: p1.path, title: 'Sub One' });
        const t1 = await f.manager.create({ kind: 'task', parentPath: f1.path, title: '初始任务' });

        // Replace feature index.md with a Markdown table using ./ prefix and URL-encoded path
        const taskDirName = basename(t1.path);
        const encodedName = encodeURIComponent(taskDirName);
        await writeFile(join(f1.path, 'index.md'), [
            '# Sub One',
            '',
            '| 编号 | 任务 |',
            '|---|---|',
            `| G01 | [01 · 初始任务](./tasks/${encodedName}/index.md) |`,
            '',
        ].join('\n'));

        // Put a YAML frontmatter comment (# comment) + goal: field in task index.md
        await writeFile(join(t1.path, 'index.md'), [
            '---',
            '# yaml comment should never be mistaken for H1',
            'status: pending',
            `task_id: ${t1.taskId}`,
            'goal: 旧目标说明',
            '---',
            '',
            '# 01 · 初始任务',
            '',
        ].join('\n'));

        // Rename with $& / $$ tokens and numeric prefix already present
        await f.manager.rename({
            kind: 'task',
            targetPath: t1.path,
            title: '01 · 价格 $& 和 $$ 测试',
            summary: '新目标 $& 说明',
            status: 'running',
        });

        const updatedTaskIndex = await readFile(join(t1.path, 'index.md'), 'utf8');
        expect(updatedTaskIndex).toContain('# yaml comment should never be mistaken for H1');
        expect(updatedTaskIndex).toContain('status: running');
        expect(updatedTaskIndex).toContain('goal: 新目标 $& 说明');
        expect(updatedTaskIndex).toContain('# 01 · 价格 $& 和 $$ 测试');

        const updatedFeatureIndex = await readFile(join(f1.path, 'index.md'), 'utf8');
        // Must NOT duplicate numeric prefix (01 · 01 · ...) and must preserve literal $& / $$
        expect(updatedFeatureIndex).toContain('[01 · 价格 $& 和 $$ 测试]');
        expect(updatedFeatureIndex).not.toContain('01 · 01 ·');

        // Trashing removes the Markdown table row cleanly
        await f.manager.trash({ kind: 'task', targetPath: t1.path });
        const afterTrashIndex = await readFile(join(f1.path, 'index.md'), 'utf8');
        expect(afterTrashIndex).not.toContain(encodedName);

        // Transient deps.changed() failure during purgeExpired still returns nextExpiresAt and keeps scheduler armed
        const futureFeat = await f.manager.create({ kind: 'feature', parentPath: p1.path, title: 'Future Item' });
        f.setNow(1_700_000_050_000);
        await f.manager.trash({ kind: 'feature', targetPath: futureFeat.path });
        f.setNow(1_700_000_000_000 + GOAL_TRASH_RETENTION_MS + 1000);
        f.changed.mockRejectedValueOnce(new Error('transient network failure'));
        const res = await f.manager.purgeExpired();
        expect(res.purgedCount).toBe(1);
        expect(res.nextExpiresAt).toBe(1_700_000_050_000 + GOAL_TRASH_RETENTION_MS);
    });

    it('validates direct and nested parent paths strictly without scanning unrelated projects on create', async () => {
        const f = await makeFixture();
        const proj = await f.manager.create({ kind: 'project', title: 'Direct Host' });
        const feat = await f.manager.create({ kind: 'feature', parentPath: proj.path, title: 'Sub Feature' });
        const directTask = await f.manager.create({ kind: 'task', parentPath: proj.path, title: 'Direct Task' });
        const nestedTask = await f.manager.create({ kind: 'task', parentPath: feat.path, title: 'Nested Task' });
        expect(directTask.projectPath).toBe(proj.path);
        expect(nestedTask.projectPath).toBe(proj.path);
        expect(directTask.taskId).not.toBe(nestedTask.taskId);

        // Creating a feature under a feature or task must be rejected with the exact error
        await expect(f.manager.create({ kind: 'feature', parentPath: feat.path, title: 'Bad Feature' }))
            .rejects.toThrow('Target parent is not a valid project');
        await expect(f.manager.create({ kind: 'task', parentPath: directTask.path, title: 'Bad Nested Task' }))
            .rejects.toThrow('Target parent is not a valid project or feature');

        // A directory without index.md cannot host tasks or features
        const unindexed = join(f.projectsRoot, 'unindexed-dir');
        await mkdir(unindexed, { recursive: true });
        await expect(f.manager.create({ kind: 'task', parentPath: unindexed, title: 'Orphan Task' }))
            .rejects.toThrow('Target parent is not a valid project or feature');
    });
});
