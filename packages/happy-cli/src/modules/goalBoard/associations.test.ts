import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, readdir, realpath, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Metadata } from '@/api/types';
import { GoalAssociationCatalogResponseSchema, GoalAssociationChangeResponseSchema } from '@slopus/happy-wire';
import { createGoalAssociationService } from './associations';
import { clearAssociationCatalogCache, readAssociationCatalog } from './associationCatalog';
import { createGoalAssociationStore } from './associationStore';
import { createTaskIdentityStore } from './taskIdentity';
import { createProjectGoalService } from './projectService';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(p => rm(p, { recursive: true, force: true }))); });
async function fixture() {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'goal-associations-'))); roots.push(home);
    const project = join(home, '.codex/skills/goal-first-ops/projects/project'), feature = join(project, 'features/feature'), task = join(feature, 'tasks/01-first'), second = join(feature, 'tasks/02-second');
    await mkdir(task, { recursive: true }); await mkdir(second, { recursive: true });
    await writeFile(join(project, 'index.md'), '# Project\n'); await writeFile(join(feature, 'index.md'), '# Feature\n');
    await writeFile(join(task, 'index.md'), '---\ntask_id: GFT-aaaaaaaa\nstatus: running\n---\n# 01 · First target\n');
    await writeFile(join(second, 'index.md'), '---\ntask_id: GFT-bbbbbbbb\nstatus: pending\n---\n# 02 · Second target\n');
    const storage = join(home, 'state'), metadata = { machineId: 'machine', path: task } as Metadata;
    const readSession = vi.fn(async (id: string) => { if (id !== 'session') throw new Error('Not owned'); return metadata; }), changed = vi.fn();
    const deps = { homeDirectory: home, workingDirectory: home, storageDirectory: storage, machineId: 'machine', readSession, changed };
    return { ...deps, home, project, feature, task, second, storage, metadata, service: createGoalAssociationService(deps),
        firstTarget: { kind: 'task' as const, projectPath: project, featurePath: feature, taskId: 'GFT-aaaaaaaa' }, secondTarget: { kind: 'task' as const, projectPath: project, featurePath: feature, taskId: 'GFT-bbbbbbbb' } };
}
describe('Goal associations', () => {
    it('searches precise scopes and task IDs without creating an identity store, and paginates all layers', async () => {
        const f = await fixture();
        const top: any = await f.service.catalog({}); expect(top.items.map((x: any) => x.kind)).toEqual(['project']);
        const features: any = await f.service.catalog({ projectPath: f.project }); expect(features.items[0].kind).toBe('feature');
        const tasks: any = await f.service.catalog({ featurePath: f.feature }); expect(tasks.items).toHaveLength(2);
        const search: any = await f.service.catalog({ query: 'GFT-bbbbbbbb' }); expect(search.items[0]).toMatchObject(f.secondTarget);
        const page: any = await f.service.catalog({ query: 'target', limit: 1 }); expect(page.nextCursor).toBeTruthy();
        const next: any = await f.service.catalog({ query: 'target', limit: 1, cursor: page.nextCursor }); expect(next.items[0].taskId).not.toBe(page.items[0].taskId);
        expect((await f.service.catalog({ query: 'different', cursor: page.nextCursor }) as any).success).toBe(false);
        expect(await readdir(f.storage).catch(() => [])).toEqual([]); expect(GoalAssociationCatalogResponseSchema.safeParse(search).success).toBe(true);
    });
    it('does not silently truncate the legacy 100-project or 200-task catalog boundaries', async () => {
        const f = await fixture(), base = join(f.project, '..');
        await Promise.all(Array.from({ length: 101 }, async (_, i) => { const p = join(base, 'extra-' + i); await mkdir(p); await writeFile(join(p, 'index.md'), '# Project ' + i); }));
        let cursor: string | undefined, projects = 0;
        do { const page: any = await f.service.catalog({ limit: 100, ...(cursor ? { cursor } : {}) }); expect(page.success).toBe(true); projects += page.items.length; cursor = page.nextCursor; } while (cursor);
        expect(projects).toBe(102);
        await Promise.all(Array.from({ length: 203 }, async (_, i) => { const p = join(f.feature, 'tasks', 'extra-' + i); await mkdir(p); await writeFile(join(p, 'index.md'), '# Extra task ' + i); }));
        cursor = undefined; let tasks = 0;
        do { const page: any = await f.service.catalog({ featurePath: f.feature, limit: 100, ...(cursor ? { cursor } : {}) }); expect(page.success).toBe(true); tasks += page.items.length; cursor = page.nextCursor; } while (cursor);
        expect(tasks).toBe(205);
        expect(await readdir(f.storage).catch(() => [])).toEqual([]);
    });
    it('moves a legacy write-once task binding, retains history and makes unlink authoritative over cwd', async () => {
        const f = await fixture(), identities = createTaskIdentityStore(f.storage);
        await identities.bind('session', f.firstTarget.taskId);
        const read: any = await f.service.read({ sessionId: 'session' }); expect(read.association).toMatchObject({ revision: 0, source: 'legacy', target: f.firstTarget });
        const move: any = await f.service.change({ sessionId: 'session', requestId: 'move', expectedRevision: 0, target: f.secondTarget });
        expect(GoalAssociationChangeResponseSchema.safeParse(move).success).toBe(true); expect(await identities.session('session')).toBe('GFT-bbbbbbbb');
        expect(await identities.sessions('GFT-aaaaaaaa')).toEqual([]); expect(await identities.sessions('GFT-bbbbbbbb')).toEqual(['session']);
        const unlinked: any = await f.service.change({ sessionId: 'session', requestId: 'unlink', expectedRevision: 1, target: null }); expect(unlinked.association.suppressAutomatic).toBe(true);
        const oldRetry: any = await f.service.change({ sessionId: 'session', requestId: 'move', expectedRevision: 0, target: f.secondTarget });
        expect(oldRetry).toMatchObject({ replayed: true, appliedRevision: 1, association: { revision: 2, target: null } });
        const service = createProjectGoalService({ ...f, observe: false, spawn: vi.fn(), send: vi.fn(), history: vi.fn(async () => []) });
        expect(await service.resolveWorkspace({ sessionId: 'session', path: f.task })).toMatchObject({ workspace: null }); service.dispose();
        expect((await readdir(join(f.storage, 'associations-v1'))).length).toBe(1);
    });
    it('keeps current task history unique when metadata projection is stale and leaves prior receipt files intact', async () => {
        const f = await fixture();
        const history = vi.fn(async () => [{ sessionId: 'session', directory: f.task, title: 'Conversation', updatedAt: 1, executed: false, metadata: { ...f.metadata, goalBoard: { featurePath: f.feature, taskId: f.firstTarget.taskId } } }]);
        const service = createProjectGoalService({ ...f, observe: false, spawn: vi.fn(), send: vi.fn(), history });
        const identities = createTaskIdentityStore(f.storage);
        await identities.bind('session', f.firstTarget.taskId);
        const legacyState = await identities.state({ id: f.firstTarget.taskId, indexPath: join(f.task, 'index.md') } as any);
        await mkdir(join(legacyState, 'sessions'), { recursive: true });
        const receipt = join(legacyState, 'sessions', 'a'.repeat(24) + '.json');
        await writeFile(receipt, JSON.stringify({ sessionId: 'session', title: 'Conversation', directory: f.task, updatedAt: 1, executed: false }));
        await f.service.change({ sessionId: 'session', requestId: 'move', expectedRevision: 0, target: f.secondTarget });
        expect((await service.historyPage({ featurePath: f.feature, taskId: f.firstTarget.taskId })).sessions).toEqual([]);
        expect((await service.historyPage({ featurePath: f.feature, taskId: f.secondTarget.taskId })).sessions.map(x => x.sessionId)).toEqual(['session']);
        expect((await readdir(join(legacyState, 'sessions')))).toHaveLength(1);
        await f.service.change({ sessionId: 'session', requestId: 'unlink', expectedRevision: 1, target: null });
        expect((await service.historyPage({ featurePath: f.feature, taskId: f.secondTarget.taskId })).sessions).toEqual([]);
        service.dispose();
    });
    it('re-resolves manually bound stable tasks after feature moves without changing the relation revision', async () => {
        const f = await fixture();
        await f.service.change({ sessionId: 'session', requestId: 'manual', expectedRevision: 0, target: f.firstTarget });
        const moved = join(f.project, 'features/moved'); await rename(f.feature, moved);
        const current: any = await f.service.read({ sessionId: 'session' });
        expect(current.association).toMatchObject({ revision: 1, source: 'manual', available: true,
            target: { taskId: f.firstTarget.taskId, featurePath: moved }, metadataBinding: { featurePath: moved, taskId: f.firstTarget.taskId } });
        const replay: any = await f.service.change({ sessionId: 'session', requestId: 'manual', expectedRevision: 0, target: f.firstTarget });
        expect(replay.association.metadataBinding.featurePath).toBe(moved); expect(replay.appliedRevision).toBe(1);
        const service = createProjectGoalService({ ...f, observe: false, spawn: vi.fn(), send: vi.fn(), history: vi.fn(async () => [{ sessionId: 'session', directory: f.task, title: 'Conversation', updatedAt: 1, executed: false, metadata: { ...f.metadata, goalBoard: { featurePath: f.feature, taskId: f.firstTarget.taskId } } }]) });
        expect(await service.resolveWorkspace({ sessionId: 'session', path: f.task, goalBoard: { featurePath: f.feature, taskId: f.firstTarget.taskId } })).toMatchObject({ workspace: { featurePath: moved } });
        expect((await service.historyPage({ featurePath: moved, taskId: f.firstTarget.taskId })).sessions.map(x => x.sessionId)).toEqual(['session']);
        service.dispose();
    });
    it('preserves invalid project/feature associations as unavailable history without guessing another target', async () => {
        const f = await fixture();
        const target = { kind: 'feature', projectPath: f.project, featurePath: f.feature };
        await f.service.change({ sessionId: 'session', requestId: 'manual', expectedRevision: 0, target });
        await rename(f.feature, join(f.project, 'features/moved'));
        const current: any = await f.service.read({ sessionId: 'session' });
        expect(current.association).toMatchObject({ revision: 1, target, available: false }); expect(current.association.unavailableReason).toBeTruthy();
    });
    it('rejects archived owners and rechecks lifecycle and disposal after a slow read', async () => {
        const f = await fixture();
        for (const lifecycleState of ['archived', 'archiveRequested'] as const) { f.metadata.lifecycleState = lifecycleState; expect((await f.service.read({ sessionId: 'session' }) as any).code).toBe('FORBIDDEN'); }
        f.metadata.lifecycleState = 'running';
        f.readSession.mockResolvedValueOnce({ ...f.metadata }).mockResolvedValueOnce({ ...f.metadata, lifecycleState: 'archived' });
        expect((await f.service.read({ sessionId: 'session' }) as any).code).toBe('FORBIDDEN');
        let release!: (metadata: Metadata) => void;
        f.readSession.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
        const pending = f.service.read({ sessionId: 'session' }); f.service.dispose(); release(f.metadata);
        expect((await pending as any).code).toBe('UNAVAILABLE');
    });
    it('rejects ownership, unsafe targets, stale versions and reused request IDs', async () => {
        const f = await fixture();
        expect((await f.service.change({ sessionId: 'other', requestId: 'one', expectedRevision: 0, target: f.firstTarget }) as any).success).toBe(false);
        f.metadata.machineId = 'foreign'; expect((await f.service.read({ sessionId: 'session' }) as any).code).toBe('FORBIDDEN'); f.metadata.machineId = 'machine';
        expect((await f.service.change({ sessionId: 'session', requestId: 'one', expectedRevision: 0, target: { ...f.firstTarget, featurePath: f.home } }) as any).code).toBe('UNAVAILABLE');
        await f.service.change({ sessionId: 'session', requestId: 'one', expectedRevision: 0, target: f.firstTarget });
        expect((await f.service.change({ sessionId: 'session', requestId: 'two', expectedRevision: 0, target: null }) as any).code).toBe('CONFLICT');
        expect((await f.service.change({ sessionId: 'session', requestId: 'one', expectedRevision: 0, target: null }) as any).code).toBe('REQUEST_REUSED');
    });
    it('permits only exact unique directory auto-discovery and never overwrites explicit unlink', async () => {
        const f = await fixture();
        expect((await f.service.read({ sessionId: 'session' }) as any).association).toMatchObject({ revision: 0, source: 'automatic', target: f.firstTarget });
        expect(await readdir(f.storage).catch(() => [])).toEqual([]);
        const auto: any = await f.service.change({ sessionId: 'session', requestId: 'auto', expectedRevision: 0, target: f.firstTarget, mode: 'automatic' }); expect(auto.success).toBe(true);
        await f.service.change({ sessionId: 'session', requestId: 'unlink', expectedRevision: 1, target: null });
        expect((await f.service.change({ sessionId: 'session', requestId: 'auto-again', expectedRevision: 2, target: f.firstTarget, mode: 'automatic' }) as any).code).toBe('FORBIDDEN');
    });
    it('commits and replays the first Windows association without attempting a directory sync', async () => {
        const f = await fixture(), syncDirectory = vi.fn(async () => { throw new Error('Windows directory flush is unsupported'); });
        const store = createGoalAssociationStore(f.storage, { platform: 'win32', syncDirectory });
        const target = { ...f.firstTarget, title: 'First target', projectTitle: 'Project', featureTitle: 'Feature' };
        const next = { sessionId: 'session', target, source: 'manual' as const, suppressAutomatic: false,
            metadataBinding: { featurePath: f.feature, taskId: f.firstTarget.taskId }, updatedAt: 1 };
        const input = { sessionId: 'session', requestId: 'windows-first', expectedRevision: 0, inputHash: 'windows-first' };
        expect(await store.change(input, next)).toMatchObject({ replayed: false, appliedRevision: 1, association: { revision: 1, target } });
        expect(syncDirectory).not.toHaveBeenCalled();
        const restarted = createGoalAssociationStore(f.storage, { platform: 'win32', syncDirectory });
        expect(await restarted.read('session')).toMatchObject({ revision: 1, target });
        expect(await restarted.change(input, next)).toMatchObject({ replayed: true, appliedRevision: 1, association: { revision: 1, target } });
        expect(syncDirectory).not.toHaveBeenCalled();
        expect(await readdir(f.storage)).toEqual(['associations-v1']);
    });
    it('propagates POSIX directory-sync I/O failures after the exclusive revision commit', async () => {
        const f = await fixture(), ioError = Object.assign(new Error('Directory I/O failure'), { code: 'EIO' });
        const syncDirectory = vi.fn(async () => { throw ioError; });
        const store = createGoalAssociationStore(f.storage, { platform: 'linux', syncDirectory });
        const input = { sessionId: 'session', requestId: 'posix-first', expectedRevision: 0, inputHash: 'posix-first' };
        const next = { sessionId: 'session', target: null, source: 'manual' as const, suppressAutomatic: true, metadataBinding: null, updatedAt: 1 };
        await expect(store.change(input, next)).rejects.toBe(ioError);
        expect(syncDirectory).toHaveBeenCalledTimes(1);
        // The uncertain response is recoverable with the same request; the synced file is retained.
        const restarted = createGoalAssociationStore(f.storage, { platform: 'linux', syncDirectory });
        expect(await restarted.read('session')).toMatchObject({ revision: 1, target: null });
        expect(await restarted.change(input, next)).toMatchObject({ replayed: true, appliedRevision: 1 });
        expect(syncDirectory).toHaveBeenCalledTimes(1);
    });
    it('arbitrates concurrent cross-instance changes by exclusive revision commit', async () => {
        const f = await fixture(), other = createGoalAssociationService(f);
        const answers: any[] = await Promise.all([f.service, other].map((service, i) => service.change({ sessionId: 'session', requestId: 'change-' + i, expectedRevision: 0, target: i ? f.secondTarget : f.firstTarget })));
        expect(answers.filter(x => x.success)).toHaveLength(1); expect(answers.find(x => !x.success).code).toBe('CONFLICT');
        const restarted = createGoalAssociationStore(f.storage); expect((await restarted.read('session'))?.revision).toBe(1);
    });
    it('returns project and feature associations without inventing task ownership', async () => {
        const f = await fixture();
        for (const [revision, target] of [[0, { kind: 'project', projectPath: f.project, featurePath: f.project }], [1, { kind: 'feature', projectPath: f.project, featurePath: f.feature }]] as const) {
            const result: any = await f.service.change({ sessionId: 'session', requestId: 'scope-' + revision, expectedRevision: revision, target });
            expect(result.success).toBe(true); expect(result.association.metadataBinding.taskId).toBeUndefined();
        }
    });
    it('caches association catalog snapshots across unchanged reads and invalidates immediately on archive edits', async () => {
        clearAssociationCatalogCache();
        const f = await fixture();
        const first = await readAssociationCatalog(f.home, f.home);
        const second = await readAssociationCatalog(f.home, f.home);
        expect(second).toBe(first);

        await writeFile(join(f.task, 'index.md'), '---\ntask_id: GFT-aaaaaaaa\nstatus: done\n---\n# 01 · Renamed target\n');
        const updated = await readAssociationCatalog(f.home, f.home);
        expect(updated).not.toBe(first);
        expect(updated.items.find(item => item.taskId === 'GFT-aaaaaaaa')?.title).toBe('01 · Renamed target');

        // Archives with static warnings (e.g. a feature folder missing index.md) still cache safely and invalidate once repaired.
        const brokenFeature = join(f.project, 'features/broken');
        await mkdir(brokenFeature, { recursive: true });
        const withWarning = await readAssociationCatalog(f.home, f.home);
        expect(withWarning.warnings.length).toBeGreaterThan(0);
        expect(await readAssociationCatalog(f.home, f.home)).toBe(withWarning);
        await writeFile(join(brokenFeature, 'index.md'), '# Repaired feature\n');
        const repaired = await readAssociationCatalog(f.home, f.home);
        expect(repaired).not.toBe(withWarning);
        expect(repaired.warnings).toEqual([]);
    });
});
