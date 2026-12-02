import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { configuration } from '@/configuration';
import { createMotionProjectCatalog } from './catalog';
import { resolveMotionProject } from './bridge';

const fixtures: string[] = [];
afterEach(async () => { await Promise.all(fixtures.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function fixture() {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'paws-motion-catalog-'))); fixtures.push(base);
    const root = join(base, 'workspace'), storage = join(base, 'private-index'); await mkdir(root);
    return { base, root, storage, catalog: createMotionProjectCatalog(root, resolveMotionProject, storage) };
}
async function movie(path: string, title: string) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'mh.json'), JSON.stringify({ version: 3, projectType: 'pro', entry: 'src/project.ts' }));
    await writeFile(join(path, 'document.json'), JSON.stringify({ title, instances: { untouched: true }, revision: 1 }));
}
it('discovers and registers new/imported projects by their saved names without an engine', async () => {
    const { root, storage, catalog } = await fixture();
    await movie(join(root, 'films', 'one'), '宣传片一');
    const before = await readFile(join(root, 'films/one/document.json'), 'utf8');
    expect(await catalog.list()).toMatchObject({ truncated: false, projects: [{ title: '宣传片一', projectPath: join(root, 'films/one') }] });
    const index = join(storage, (await readdir(storage))[0]); expect(await readdir(index)).toHaveLength(1);
    await movie(join(root, 'imported'), '新导入影片');
    const reopened = createMotionProjectCatalog(root, resolveMotionProject, storage);
    expect((await reopened.list()).projects.map(project => project.title).sort()).toEqual(['宣传片一', '新导入影片'].sort());
    expect(await readFile(join(root, 'films/one/document.json'), 'utf8')).toBe(before);
});
it('remembers a deliberately added deep project and refreshes its title from the real document', async () => {
    const { root, catalog } = await fixture(); const deep = join(root, 'a/b/c/d/e/f/g/movie'); await movie(deep, '旧标题');
    expect((await catalog.list()).projects).toHaveLength(0);
    await catalog.register(deep, true);
    await writeFile(join(deep, 'document.json'), '{"title":"界面保存的新标题"}');
    expect((await catalog.list()).projects).toEqual([expect.objectContaining({ title: '界面保存的新标题', lastOpenedAt: expect.any(Number) })]);
    await rm(deep, { recursive: true }); expect((await catalog.list()).projects).toEqual([]);
});
it('does not follow dependency folders, symlink escapes, unsupported projects or malicious registrations', async () => {
    const { base, root, storage, catalog } = await fixture(); const outside = join(base, 'outside'); await movie(outside, '私有工程');
    await symlink(outside, join(root, 'escape'));
    await movie(join(root, 'node_modules/hidden'), '依赖中的工程');
    await movie(join(root, 'wrong'), '不支持'); await writeFile(join(root, 'wrong/mh.json'), '{"version":3,"projectType":"standard"}');
    await movie(join(root, 'valid'), '可用工程'); await catalog.list();
    const folder = join(storage, (await readdir(storage))[0]);
    await writeFile(join(folder, 'f'.repeat(64) + '.json'), JSON.stringify({ projectPath: outside }));
    await expect(catalog.register(outside)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    expect((await catalog.list()).projects.map(project => project.title)).toEqual(['可用工程']);
});
it('caps discovery and explicitly reports a partial list', async () => {
    const { root, catalog } = await fixture();
    for (let n = 0; n < 101; n++) await movie(join(root, String(n)), `影片 ${n}`);
    const result = await catalog.list(); expect(result.projects).toHaveLength(100); expect(result.truncated).toBe(true);
});

it('persists an explicit external project grant without granting its siblings or children', async () => {
    const { base, root, storage, catalog } = await fixture();
    const outside = join(base, 'external'), sibling = join(base, 'another'), child = join(outside, 'child');
    await movie(outside, '外部影片'); await movie(sibling, '另一个影片'); await movie(child, '子工程');
    await expect(catalog.resolve(outside)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    const before = await readFile(join(outside, 'document.json'), 'utf8');
    expect(await catalog.register(outside, false, true)).toMatchObject({ projectPath: outside, title: '外部影片' });
    const reopened = createMotionProjectCatalog(root, resolveMotionProject, storage);
    expect(await reopened.resolve(outside)).toBe(outside);
    expect((await reopened.list()).projects).toEqual([expect.objectContaining({ projectPath: outside })]);
    for (const path of [sibling, child]) await expect(reopened.resolve(path)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    const otherRoot = join(base, 'different-workspace'); await mkdir(otherRoot);
    await expect(createMotionProjectCatalog(otherRoot, resolveMotionProject, storage).resolve(outside)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    expect(await readFile(join(outside, 'document.json'), 'utf8')).toBe(before);
});
it('rejects linked paths, a retargeted external directory and replacement directory identities', async () => {
    const { base, catalog } = await fixture();
    const outside = join(base, 'external'), other = join(base, 'other'), alias = join(base, 'linked');
    await movie(outside, '原影片'); await movie(other, '另一个影片');
    await symlink(outside, alias);
    await expect(catalog.register(alias, false, true)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    await catalog.register(outside, false, true);
    await rename(outside, outside + '-old'); await symlink(other, outside);
    await expect(catalog.resolve(outside)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    await rm(outside); await movie(outside, '替换工程');
    await expect(catalog.resolve(outside)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    expect((await catalog.list()).projects).toEqual([]);
    // A new explicit selection may authorize the replacement, never an automatic read.
    await catalog.register(outside, false, true);
    expect(await catalog.resolve(outside)).toBe(outside);
});
it('does not authorize unsupported external projects or accept an ordinary index row as a grant', async () => {
    const { base, storage, catalog } = await fixture();
    const outside = join(base, 'external'); await movie(outside, '错误类型');
    await writeFile(join(outside, 'mh.json'), '{"version":3,"projectType":"standard"}');
    await expect(catalog.register(outside, false, true)).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });
    await writeFile(join(outside, 'mh.json'), '{"version":3,"projectType":"pro"}');
    await catalog.list();
    await expect(catalog.resolve(outside)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    // No grant was persisted by the failed validation.
    expect(await readdir(storage).catch(() => [])).toEqual([]);
});

it('keeps external grants in the exact server namespace', async () => {
    const { base, catalog } = await fixture(), outside = join(base, 'external');
    await movie(outside, '跨服务器测试'); await catalog.register(outside, false, true);
    const original = Object.getOwnPropertyDescriptor(configuration, 'serverUrl')!;
    try {
        Object.defineProperty(configuration, 'serverUrl', { ...original, value: 'https://another-server.invalid' });
        await expect(catalog.resolve(outside)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    } finally { Object.defineProperty(configuration, 'serverUrl', original); }
    expect(await catalog.resolve(outside)).toBe(outside);
});
it('bounds external grants and allows refreshing an already granted project at capacity', async () => {
    const { base, storage, catalog } = await fixture(), external = join(base, 'external');
    await movie(external, '第一个工程'); await catalog.register(external, false, true);
    const folder = join(storage, (await readdir(storage))[0], 'grants');
    // Fill the bounded namespace without creating or opening unrelated engines.
    for (let index = 0; index < 99; index++) await writeFile(join(folder, index.toString(16).padStart(64, '0') + '.json'), '{}');
    const extra = join(base, 'extra'); await movie(extra, '超出上限');
    await expect(catalog.register(extra, false, true)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    expect(await catalog.register(external, false, true)).toMatchObject({ projectPath: external });
    expect((await readdir(folder)).filter(name => /^[a-f0-9]{64}\.json$/.test(name))).toHaveLength(100);
});
