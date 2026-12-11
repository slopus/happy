import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createWorkspaceFileHandlers, createMachineWorkspaceFileHandlers } from './workspaceFiles';
const fixtures: string[] = [];
afterEach(async () => { await Promise.all(fixtures.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function setup() {
    const base = await mkdtemp(join(tmpdir(), 'paws-workspace-')); fixtures.push(base);
    const root = join(base, 'project'); await mkdir(root);
    await writeFile(join(root, '方案.md'), '# 你好'); await writeFile(join(base, 'private'), 'PRIVATE');
    await symlink(join(base, 'private'), join(root, 'escape'));
    return { root, base, handlers: createWorkspaceFileHandlers(root) };
}
describe('workspace-only file RPC', () => {
    it('lists real Unicode names and returns read bytes and their baseline hash', async () => {
        const { root, handlers } = await setup();
        expect(await handlers.list({ path: root })).toMatchObject({ success: true, entries: expect.arrayContaining([{ name: '方案.md', type: 'file' }]) });
        const result = await handlers.read({ path: '方案.md' });
        expect(result).toMatchObject({ success: true, content: Buffer.from('# 你好').toString('base64'), hash: createHash('sha256').update('# 你好').digest('hex') });
    });
    it('rejects parent traversal and an in-root symlink to outside before reading or writing', async () => {
        const { handlers, base } = await setup();
        for (const path of ['../private', 'escape', join(base, 'private')]) {
            expect(await handlers.read({ path })).toMatchObject({ success: false });
            expect(await handlers.write({ path, content: Buffer.from('bad').toString('base64'), expectedHash: createHash('sha256').update('PRIVATE').digest('hex') })).toMatchObject({ success: false });
        }
        expect(await readFile(join(base, 'private'), 'utf8')).toBe('PRIVATE');
    });
    it('persists a hashed edit but rejects a stale baseline and missing hash', async () => {
        const { root, handlers } = await setup();
        const first = await handlers.read({ path: '方案.md' });
        if (!first.success) throw new Error(first.error);
        expect(await handlers.write({ path: '方案.md', content: Buffer.from('# Saved').toString('base64'), expectedHash: first.hash })).toMatchObject({ success: true });
        expect(await readFile(join(root, '方案.md'), 'utf8')).toBe('# Saved');
        expect(await handlers.write({ path: '方案.md', content: '', expectedHash: first.hash })).toMatchObject({ success: false, error: expect.stringContaining('hash') });
        expect(await handlers.write({ path: '方案.md', content: '' })).toMatchObject({ success: false });
    });
});

describe('machine-scoped workspace file RPC', () => {
    it('reads, lists, writes, and runs ripgrep inside a mounted-volume workspace root unrelated to daemon cwd', async () => {
        const base = await mkdtemp(join(tmpdir(), 'paws-machine-ws-'));
        fixtures.push(base);
        const daemonCwd = join(base, 'daemon-cwd');
        const home = join(base, 'home');
        const volume = join(base, 'mounted-volume');
        const workspaceRoot = join(volume, 'session-project');
        const nestedDir = join(workspaceRoot, 'src');
        await mkdir(daemonCwd, { recursive: true });
        await mkdir(home, { recursive: true });
        await mkdir(nestedDir, { recursive: true });
        await writeFile(join(workspaceRoot, 'README.md'), '# Mounted');
        await writeFile(join(nestedDir, 'index.ts'), 'export const value = 1;\n');
        await writeFile(join(volume, 'outside.txt'), 'OUTSIDE');
        await symlink(join(volume, 'outside.txt'), join(workspaceRoot, 'escape-link'));

        const handlers = createMachineWorkspaceFileHandlers(daemonCwd, home, undefined, [volume]);

        const listed = await handlers.list({ workspaceRoot, path: '.' });
        expect(listed).toMatchObject({
            success: true,
            entries: expect.arrayContaining([
                { name: 'README.md', type: 'file' },
                { name: 'src', type: 'directory' },
            ]),
        });

        const read = await handlers.read({ workspaceRoot, path: 'src/index.ts' });
        expect(read).toMatchObject({
            success: true,
            content: Buffer.from('export const value = 1;\n').toString('base64'),
            hash: createHash('sha256').update('export const value = 1;\n').digest('hex'),
        });
        if (!read.success) throw new Error(read.error);

        const written = await handlers.write({
            workspaceRoot,
            path: 'src/index.ts',
            content: Buffer.from('export const value = 2;\n').toString('base64'),
            expectedHash: read.hash,
        });
        expect(written).toMatchObject({ success: true });
        expect(await readFile(join(nestedDir, 'index.ts'), 'utf8')).toBe('export const value = 2;\n');

        // Rejects traversal and symlinks escaping the declared workspaceRoot,
        // even though the target sits inside the same mounted volume.
        for (const badPath of ['../outside.txt', 'escape-link', join(volume, 'outside.txt')]) {
            expect(await handlers.read({ workspaceRoot, path: badPath })).toMatchObject({ success: false });
            expect(await handlers.list({ workspaceRoot, path: badPath })).toMatchObject({ success: false });
            expect(await handlers.write({
                workspaceRoot,
                path: badPath,
                content: Buffer.from('tamper').toString('base64'),
                expectedHash: createHash('sha256').update('OUTSIDE').digest('hex'),
            })).toMatchObject({ success: false });
        }
        expect(await readFile(join(volume, 'outside.txt'), 'utf8')).toBe('OUTSIDE');

        const rg = await handlers.ripgrep({ workspaceRoot, args: ['--files'] });
        expect(rg.success).toBe(true);
        if (rg.success) {
            expect(rg.stdout).toContain('README.md');
            expect(rg.stdout).toContain('src/index.ts');
            expect(rg.stdout).not.toContain('outside.txt');
        }
        expect(await handlers.ripgrep({ workspaceRoot, args: ['--files'], cwd: '../' })).toMatchObject({ success: false });
    });

    it('rejects relative, non-directory, or unauthorized workspace roots', async () => {
        const base = await mkdtemp(join(tmpdir(), 'paws-machine-ws-auth-'));
        fixtures.push(base);
        const daemonCwd = join(base, 'daemon-cwd');
        const home = join(base, 'home');
        const unauthorized = join(base, 'unauthorized');
        await mkdir(daemonCwd, { recursive: true });
        await mkdir(home, { recursive: true });
        await mkdir(unauthorized, { recursive: true });
        await writeFile(join(home, 'file.txt'), 'not a dir');
        await writeFile(join(unauthorized, 'secret.txt'), 'SECRET');

        const handlers = createMachineWorkspaceFileHandlers(daemonCwd, home, undefined, []);

        expect(await handlers.read({ workspaceRoot: 'relative/path', path: 'file.txt' })).toMatchObject({ success: false });
        expect(await handlers.read({ workspaceRoot: join(home, 'file.txt'), path: '.' })).toMatchObject({ success: false });
        expect(await handlers.read({ workspaceRoot: unauthorized, path: 'secret.txt' })).toMatchObject({ success: false });
        expect(await handlers.list({ workspaceRoot: unauthorized, path: '.' })).toMatchObject({ success: false });
    });

    it('supports symlinked workspace roots (e.g. ~/repo -> /Volumes/SSD/repo) with both symlinked and canonical absolute paths', async () => {
        const base = await mkdtemp(join(tmpdir(), 'paws-machine-ws-sym-'));
        fixtures.push(base);
        const home = join(base, 'home');
        const volume = join(base, 'volume');
        const realWorkspace = join(volume, 'repo');
        const symlinkWorkspace = join(home, 'repo-link');
        await mkdir(home, { recursive: true });
        await mkdir(realWorkspace, { recursive: true });
        await writeFile(join(realWorkspace, 'doc.md'), '# Symlink Root');
        await writeFile(join(home, 'secret.txt'), 'HOME_SECRET');
        await symlink(realWorkspace, symlinkWorkspace);
        await symlink(join(home, 'secret.txt'), join(realWorkspace, 'escape'));

        const handlers = createMachineWorkspaceFileHandlers(home, home, undefined, [volume]);

        // Absolute path through the symlinked root (matches session.metadata.path on macOS)
        const bySymlinkPath = await handlers.read({
            workspaceRoot: symlinkWorkspace,
            path: join(symlinkWorkspace, 'doc.md'),
        });
        expect(bySymlinkPath).toMatchObject({
            success: true,
            content: Buffer.from('# Symlink Root').toString('base64'),
        });

        // Absolute path through the canonical root
        const byCanonicalPath = await handlers.read({
            workspaceRoot: symlinkWorkspace,
            path: join(realWorkspace, 'doc.md'),
        });
        expect(byCanonicalPath).toMatchObject({
            success: true,
            content: Buffer.from('# Symlink Root').toString('base64'),
        });

        // Directory listing via symlinked absolute path
        expect(await handlers.list({ workspaceRoot: symlinkWorkspace, path: symlinkWorkspace })).toMatchObject({
            success: true,
            entries: expect.arrayContaining([{ name: 'doc.md', type: 'file' }]),
        });

        // Still blocks symlink escape, parent traversal, and does not leak ENOENT outside workspaceRoot
        expect(await handlers.read({ workspaceRoot: symlinkWorkspace, path: 'escape' })).toMatchObject({ success: false });
        expect(await handlers.read({ workspaceRoot: symlinkWorkspace, path: join(home, 'secret.txt') })).toMatchObject({ success: false, error: expect.stringContaining('Access denied') });
        expect(await handlers.read({ workspaceRoot: symlinkWorkspace, path: join(home, 'does-not-exist.txt') })).toMatchObject({ success: false, error: 'Access denied: outside workspace' });
    });
});
