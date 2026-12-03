import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { createMotionAssociationCatalog } from './associationCatalog';
import { createMotionProjectCatalog } from './catalog';
import { resolveMotionProject } from './bridge';

const fixtures: string[] = [];
afterEach(async () => { await Promise.all(fixtures.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function fixture() {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'paws-film-association-'))); fixtures.push(base);
    const root = join(base, 'workspace'), storage = join(base, 'private'); await mkdir(root);
    const movie = async (path: string) => {
        await mkdir(path, { recursive: true });
        await writeFile(join(path, 'mh.json'), '{"version":3,"projectType":"pro"}');
        await writeFile(join(path, 'document.json'), '{"title":"影片"}');
    };
    return { base, root, storage, movie, handle: createMotionAssociationCatalog(storage) };
}
it('discovers and validates before session creation without writing indexes, grants or documents', async () => {
    const { root, storage, movie, handle } = await fixture(), film = join(root, 'films', 'one');
    await movie(film);
    const before = await readFile(join(film, 'document.json'), 'utf8');
    expect(await handle({ action: 'list', workspacePath: root })).toMatchObject({ ok: true, value: { projects: [{ projectPath: film, title: '影片' }], truncated: false } });
    expect(await handle({ action: 'validate', workspacePath: root, projectPath: film })).toMatchObject({ ok: true, value: { projectPath: film } });
    expect(await readdir(storage).catch(() => [])).toEqual([]);
    expect(await readFile(join(film, 'document.json'), 'utf8')).toBe(before);
});
it('validates one explicit external project without granting editor access or discovering its siblings', async () => {
    const { base, root, storage, movie, handle } = await fixture(), external = join(base, 'external');
    await movie(external); await movie(join(base, 'sibling'));
    expect(await handle({ action: 'validate', workspacePath: root, projectPath: external })).toMatchObject({ ok: true, value: { projectPath: external } });
    expect(await handle({ action: 'list', workspacePath: root })).toMatchObject({ ok: true, value: { projects: [] } });
    await expect(createMotionProjectCatalog(root, resolveMotionProject, join(storage, 'discovery')).resolve(external)).rejects.toMatchObject({ code: 'PROJECT_NOT_ALLOWED' });
    expect(await readdir(storage).catch(() => [])).toEqual([]);
});
it('rejects unsupported, linked, missing and malformed picker targets', async () => {
    const { base, root, movie, handle } = await fixture(), external = join(base, 'external');
    await movie(external); await symlink(external, join(root, 'alias'));
    expect(await handle({ action: 'validate', workspacePath: root, projectPath: join(root, 'alias') })).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    await writeFile(join(external, 'mh.json'), '{"version":2}');
    expect(await handle({ action: 'validate', workspacePath: root, projectPath: external })).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_FOUND' } });
    expect(await handle({ action: 'list', workspacePath: '.' })).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
    expect(await handle({ action: 'list', workspacePath: root, sessionId: 'fake' })).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
    expect(await handle({ action: 'list', workspacePath: join(root, 'missing') })).toMatchObject({ ok: false });
});
