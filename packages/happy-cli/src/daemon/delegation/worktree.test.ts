import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    cleanupUnusedDelegatedWorktree,
    provisionDelegatedWorkspace,
    verifyDelegatedWorkspaceBinding,
} from './worktree';

const tempDirs: string[] = [];
afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

function createTempGitRepo(name = 'demo-repo'): { baseDir: string; repoDir: string; subdir: string; headCommit: string } {
    const baseDir = mkdtempSync(join(tmpdir(), 'paws-wt-test-'));
    tempDirs.push(baseDir);
    const repoDir = join(baseDir, name);
    const subdir = join(repoDir, 'packages', 'app');
    mkdirSync(subdir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
    writeFileSync(join(repoDir, 'README.md'), 'root\n');
    writeFileSync(join(subdir, 'index.ts'), 'export const v = 1;\n');
    execFileSync('git', ['add', '.'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });
    const headCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
    return { baseDir, repoDir, subdir, headCommit };
}

describe('delegated workspace isolation (Git worktree + auto detection)', () => {
    it('creates an isolated sibling Git worktree, verifies binding, protects dirty worktrees on cleanup, and safely reclaims clean ones', async () => {
        const { subdir, headCommit } = createTempGitRepo();
        const provisioned = await provisionDelegatedWorkspace({
            taskId: '1234abcd-0000-4000-8000-000000000001',
            sourceDirectory: subdir,
            isolation: 'worktree',
        });

        expect(provisioned.workspace.mode).toBe('worktree');
        expect(provisioned.workspace.baseCommit).toBe(headCommit);
        expect(provisioned.workspace.branch).toBe('paws/task-1234abcd');
        expect(provisioned.workspace.worktreeRoot).toBeTruthy();
        expect(provisioned.workspace.gitCommonDir).toBeTruthy();
        expect(realpathSync(provisioned.workspace.gitCommonDir!)).toBe(provisioned.workspace.gitCommonDir);
        expect(provisioned.workspace.directory).toBe(join(provisioned.workspace.worktreeRoot!, 'packages', 'app'));
        expect(existsSync(join(provisioned.workspace.directory, 'index.ts'))).toBe(true);

        // Verify canonical path + pinned Git repository + branch binding (expectBranch defaults to true).
        await expect(verifyDelegatedWorkspaceBinding({
            workspace: provisioned.workspace,
            actualDirectory: provisioned.workspace.directory,
        })).resolves.toBeUndefined();

        // Switching to a different branch inside the worktree must be rejected (covers revisions too).
        execFileSync('git', ['checkout', '-b', 'sneaky-branch'], { cwd: provisioned.workspace.worktreeRoot! });
        await expect(verifyDelegatedWorkspaceBinding({
            workspace: provisioned.workspace,
            actualDirectory: provisioned.workspace.directory,
        })).rejects.toThrow(/branch mismatch/);
        execFileSync('git', ['checkout', provisioned.workspace.branch!], { cwd: provisioned.workspace.worktreeRoot! });
        execFileSync('git', ['branch', '-D', 'sneaky-branch'], { cwd: provisioned.workspace.worktreeRoot! });

        // Replacing the bound worktree path with a symlink to another repo must be rejected (no dynamic realpath drift).
        const other = createTempGitRepo('other-repo');
        const symlinkPath = join(other.baseDir, 'symlink-wt');
        symlinkSync(other.repoDir, symlinkPath);
        await expect(verifyDelegatedWorkspaceBinding({
            workspace: {
                ...provisioned.workspace,
                directory: symlinkPath,
                worktreeRoot: symlinkPath,
            },
            actualDirectory: symlinkPath,
        })).rejects.toThrow(/not canonical or was replaced by a symlink/);

        // Pinning mismatch against another repo's gitCommonDir must be rejected even if sourceDirectory matches.
        await expect(verifyDelegatedWorkspaceBinding({
            workspace: {
                ...provisioned.workspace,
                gitCommonDir: realpathSync(join(other.repoDir, '.git')),
            },
            actualDirectory: provisioned.workspace.directory,
        })).rejects.toThrow(/does not belong to the pinned Git repository/);

        // Spoofed/mismatched directory must be rejected.
        await expect(verifyDelegatedWorkspaceBinding({
            workspace: provisioned.workspace,
            actualDirectory: subdir,
            expectBranch: true,
        })).rejects.toThrow(/canonical directory does not match/);

        // Editing inside the isolated worktree leaves parent untouched AND blocks unsafe cleanup.
        writeFileSync(join(provisioned.workspace.directory, 'index.ts'), 'export const v = 2;\n');
        expect(readFileSync(join(subdir, 'index.ts'), 'utf8')).toBe('export const v = 1;\n');
        expect(await cleanupUnusedDelegatedWorktree({ workspace: provisioned.workspace })).toEqual({ removed: false, reason: 'dirty' });
        expect(existsSync(provisioned.workspace.worktreeRoot!)).toBe(true);

        // Committing inside the worktree also blocks unsafe cleanup.
        execFileSync('git', ['add', '.'], { cwd: provisioned.workspace.worktreeRoot! });
        execFileSync('git', ['commit', '-m', 'child edit'], { cwd: provisioned.workspace.worktreeRoot! });
        expect(await cleanupUnusedDelegatedWorktree({ workspace: provisioned.workspace })).toEqual({ removed: false, reason: 'has-commits' });
        expect(existsSync(provisioned.workspace.worktreeRoot!)).toBe(true);

        // Resetting back to baseCommit makes safe cleanup succeed without --force/-D.
        execFileSync('git', ['reset', '--hard', headCommit], { cwd: provisioned.workspace.worktreeRoot! });
        expect(await cleanupUnusedDelegatedWorktree({ workspace: provisioned.workspace })).toEqual({ removed: true });
        expect(existsSync(provisioned.workspace.worktreeRoot!)).toBe(false);
    });

    it('resolves isolation="auto" to worktree inside a Git repo and to shared inside a confirmed non-Git directory, while failing on real git/path errors', async () => {
        const { repoDir } = createTempGitRepo();
        const gitResult = await provisionDelegatedWorkspace({
            taskId: 'aaaa1111-0000-4000-8000-000000000002',
            sourceDirectory: repoDir,
            isolation: 'auto',
        });
        expect(gitResult.workspace.mode).toBe('worktree');
        expect(gitResult.createdWorktreeRoot).toBeTruthy();
        expect(await cleanupUnusedDelegatedWorktree({ workspace: gitResult.workspace })).toEqual({ removed: true });

        const plainDir = mkdtempSync(join(tmpdir(), 'paws-plain-dir-'));
        tempDirs.push(plainDir);
        const plainResult = await provisionDelegatedWorkspace({
            taskId: 'bbbb2222-0000-4000-8000-000000000003',
            sourceDirectory: plainDir,
            isolation: 'auto',
        });
        expect(plainResult.workspace).toEqual({
            mode: 'shared',
            directory: plainDir,
            sourceDirectory: plainDir,
        });
        expect(plainResult.createdWorktreeRoot).toBeUndefined();

        // Missing directory produces a non-"not a git repository" error and must NOT silently fall back to shared.
        await expect(provisionDelegatedWorkspace({
            taskId: 'eeee5555-0000-4000-8000-000000000006',
            sourceDirectory: join(plainDir, 'does-not-exist'),
            isolation: 'auto',
        })).rejects.toThrow(/Failed to inspect Git repository/);
    });

    it('fails explicitly when isolation="worktree" is requested on a non-Git directory or empty unborn repo', async () => {
        const plainDir = mkdtempSync(join(tmpdir(), 'paws-nogit-'));
        tempDirs.push(plainDir);
        await expect(provisionDelegatedWorkspace({
            taskId: 'cccc3333-0000-4000-8000-000000000004',
            sourceDirectory: plainDir,
            isolation: 'worktree',
        })).rejects.toThrow(/not inside a Git repository/i);

        const emptyGit = mkdtempSync(join(tmpdir(), 'paws-emptygit-'));
        tempDirs.push(emptyGit);
        execFileSync('git', ['init'], { cwd: emptyGit });
        await expect(provisionDelegatedWorkspace({
            taskId: 'dddd4444-0000-4000-8000-000000000005',
            sourceDirectory: emptyGit,
            isolation: 'worktree',
        })).rejects.toThrow(/no commits on HEAD/i);

        // Uncommitted subdirectory must fail BEFORE running `git worktree add`, leaving zero sibling worktrees or branches.
        const { baseDir, repoDir } = createTempGitRepo('uncommitted-sub-repo');
        const untrackedSubdir = join(repoDir, 'uncommitted-subdir');
        mkdirSync(untrackedSubdir, { recursive: true });
        await expect(provisionDelegatedWorkspace({
            taskId: 'ffff6666-0000-4000-8000-000000000007',
            sourceDirectory: untrackedSubdir,
            isolation: 'worktree',
        })).rejects.toThrow(/does not exist at HEAD/);
        expect(existsSync(join(baseDir, 'uncommitted-sub-repo--paws-ffff6666'))).toBe(false);
    });
});
