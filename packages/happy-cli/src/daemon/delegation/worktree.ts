import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { DelegatedTaskWorkspace, DelegationWorkspaceIsolation } from '@slopus/happy-wire';

const execFileAsync = promisify(execFile);

export interface ProvisionedDelegatedWorkspace {
    workspace: DelegatedTaskWorkspace;
    createdWorktreeRoot?: string;
}

export interface CleanupDelegatedWorktreeResult {
    removed: boolean;
    reason?: 'not-worktree' | 'missing' | 'dirty' | 'has-commits' | 'error';
}

async function runGit(cwd: string, args: string[], timeoutMs = 15_000): Promise<string> {
    const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return stdout.trim();
}

function isNotGitRepositoryError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const err = error as { code?: unknown; stderr?: unknown; message?: unknown };
    const stderr = typeof err.stderr === 'string' ? err.stderr : '';
    const message = typeof err.message === 'string' ? err.message : '';
    return err.code === 128 && /not a git repository/i.test(`${stderr}\n${message}`);
}

function safeShortToken(taskId: string): string {
    const clean = taskId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase();
    return clean || randomBytes(4).toString('hex');
}

async function branchExists(repoRoot: string, branch: string): Promise<boolean> {
    try {
        await runGit(repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
        return true;
    } catch {
        return false;
    }
}

async function resolveGitCommonDir(directory: string): Promise<string> {
    const raw = await runGit(directory, ['rev-parse', '--git-common-dir']);
    const absolute = isAbsolute(raw) ? raw : resolve(directory, raw);
    return realpathSync(absolute);
}

/**
 * Provision the working directory for a delegated task:
 * - 'shared': reuse parent directory directly.
 * - 'worktree': require a Git repository and create an isolated sibling worktree on a new branch from HEAD.
 * - 'auto': automatically create an isolated worktree if inside a Git repository, or stay 'shared' ONLY when
 *   git confirms the directory is not inside a Git repository (real git/filesystem errors fail loudly).
 */
export async function provisionDelegatedWorkspace(options: {
    taskId: string;
    sourceDirectory: string;
    isolation: DelegationWorkspaceIsolation;
}): Promise<ProvisionedDelegatedWorkspace> {
    const { taskId, sourceDirectory, isolation } = options;
    if (!isAbsolute(sourceDirectory)) {
        throw new Error('Delegated source directory must be an absolute path');
    }
    if (isolation === 'shared') {
        return {
            workspace: {
                mode: 'shared',
                directory: sourceDirectory,
                sourceDirectory,
            },
        };
    }

    let repoRoot: string | null = null;
    try {
        repoRoot = await runGit(sourceDirectory, ['rev-parse', '--show-toplevel']);
    } catch (error) {
        if (!isNotGitRepositoryError(error)) {
            const detail = error instanceof Error ? error.message : 'git probe failed';
            throw new Error(`Failed to inspect Git repository for workspace isolation: ${detail}`);
        }
        repoRoot = null;
    }

    if (!repoRoot) {
        if (isolation === 'auto') {
            return {
                workspace: {
                    mode: 'shared',
                    directory: sourceDirectory,
                    sourceDirectory,
                },
            };
        }
        throw new Error('Isolated worktree requires a Git repository; target directory is not inside a Git repository');
    }

    let baseCommit: string;
    try {
        baseCommit = await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD']);
    } catch {
        throw new Error('Cannot create isolated Git worktree: repository has no commits on HEAD');
    }
    if (!/^[a-f0-9]{7,64}$/.test(baseCommit)) {
        throw new Error('Cannot create isolated Git worktree: invalid HEAD commit');
    }

    const realRepoRoot = realpathSync(repoRoot);
    const realSourceDir = realpathSync(sourceDirectory);
    const gitCommonDir = await resolveGitCommonDir(realRepoRoot);
    const subdir = relative(realRepoRoot, realSourceDir);
    if (subdir.startsWith('..') || isAbsolute(subdir)) {
        throw new Error('Cannot resolve subdirectory relative to Git repository root');
    }
    // Pre-verify subdirectory exists as a committed tree at HEAD BEFORE running `git worktree add`
    // so an uncommitted subdir never leaves a half-provisioned worktree on disk.
    if (subdir) {
        const gitSubdir = subdir.split('\\').join('/');
        let objectType = '';
        try {
            objectType = await runGit(realRepoRoot, ['cat-file', '-t', `${baseCommit}:${gitSubdir}`]);
        } catch {
            objectType = '';
        }
        if (objectType !== 'tree') {
            throw new Error(`Cannot create isolated Git worktree: subdirectory "${subdir}" does not exist at HEAD ${baseCommit.slice(0, 12)}`);
        }
    }

    const repoName = basename(realRepoRoot).replace(/[^a-zA-Z0-9._-]/g, '-') || 'repo';
    const parentOfRepo = dirname(realRepoRoot);
    const baseToken = safeShortToken(taskId);

    let worktreeRoot = '';
    let branch = '';
    for (let attempt = 0; attempt < 8; attempt += 1) {
        const suffix = attempt === 0 ? baseToken : `${baseToken}-${randomBytes(2).toString('hex')}`;
        const candidatePath = join(parentOfRepo, `${repoName}--paws-${suffix}`);
        const candidateBranch = `paws/task-${suffix}`;
        if (existsSync(candidatePath)) continue;
        if (await branchExists(realRepoRoot, candidateBranch)) continue;
        worktreeRoot = candidatePath;
        branch = candidateBranch;
        break;
    }
    if (!worktreeRoot || !branch) {
        throw new Error('Could not allocate a unique isolated worktree path and branch');
    }

    try {
        await runGit(realRepoRoot, ['worktree', 'add', '-b', branch, worktreeRoot, baseCommit], 30_000);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'git worktree add failed';
        throw new Error(`Failed to create isolated Git worktree: ${message}`);
    }

    const canonicalWorktreeRoot = realpathSync(worktreeRoot);
    const targetDirectory = subdir ? join(canonicalWorktreeRoot, subdir) : canonicalWorktreeRoot;
    const workspace: DelegatedTaskWorkspace = {
        mode: 'worktree',
        directory: targetDirectory,
        sourceDirectory: realSourceDir,
        worktreeRoot: canonicalWorktreeRoot,
        gitCommonDir,
        branch,
        baseCommit,
    };
    const failAndReclaim = async (reason: string): Promise<never> => {
        const cleanup = await cleanupUnusedDelegatedWorktree({ workspace }).catch(() => ({ removed: false as const, reason: 'error' as const }));
        const suffix = cleanup.removed || cleanup.reason === 'missing'
            ? ''
            : ` (cleanup incomplete: ${cleanup.reason ?? 'unknown'}; worktree remains at ${canonicalWorktreeRoot})`;
        throw new Error(`${reason}${suffix}`);
    };
    if (!existsSync(targetDirectory)) {
        await failAndReclaim(`Isolated Git worktree was created, but subdirectory "${subdir}" does not exist at HEAD ${baseCommit.slice(0, 12)}`);
    }
    const canonicalTargetDirectory = realpathSync(targetDirectory);
    if (canonicalTargetDirectory !== targetDirectory) {
        await failAndReclaim('Isolated Git worktree target directory is not canonical');
    }

    return {
        workspace,
        createdWorktreeRoot: canonicalWorktreeRoot,
    };
}

/**
 * Verify that an actual child directory matches the canonical bound workspace
 * and (for worktree mode) belongs to the exact pinned Git repository, worktree root, and branch.
 */
export async function verifyDelegatedWorkspaceBinding(options: {
    workspace: DelegatedTaskWorkspace;
    actualDirectory: string;
    expectBranch?: boolean;
}): Promise<void> {
    const { workspace, actualDirectory } = options;
    const expectBranch = options.expectBranch ?? true;
    if (!isAbsolute(actualDirectory) || !existsSync(actualDirectory) || !existsSync(workspace.directory)) {
        throw new Error('Delegated workspace directory does not exist');
    }
    const canonicalActual = realpathSync(actualDirectory);
    if (workspace.mode !== 'worktree') {
        const canonicalExpected = realpathSync(workspace.directory);
        if (canonicalActual !== canonicalExpected) {
            throw new Error('Delegated worker canonical directory does not match bound workspace');
        }
        return;
    }

    // For worktree mode, workspace.directory and workspace.worktreeRoot were pinned as canonical
    // realpaths at provisioning time — never dynamically re-follow a symlink replacement.
    if (realpathSync(workspace.directory) !== workspace.directory) {
        throw new Error('Delegated worktree directory is not canonical or was replaced by a symlink');
    }
    if (canonicalActual !== workspace.directory) {
        throw new Error('Delegated worker canonical directory does not match bound workspace');
    }
    if (!workspace.worktreeRoot || !existsSync(workspace.worktreeRoot) || realpathSync(workspace.worktreeRoot) !== workspace.worktreeRoot) {
        throw new Error('Delegated Git worktree binding metadata is incomplete, non-canonical, or missing on disk');
    }
    const actualTopLevel = realpathSync(await runGit(canonicalActual, ['rev-parse', '--show-toplevel']));
    if (actualTopLevel !== workspace.worktreeRoot) {
        throw new Error('Delegated worker is not inside its bound Git worktree root');
    }
    const actualCommonDir = await resolveGitCommonDir(canonicalActual);
    if (workspace.gitCommonDir) {
        if (!existsSync(workspace.gitCommonDir) || realpathSync(workspace.gitCommonDir) !== workspace.gitCommonDir) {
            throw new Error('Delegated worktree pinned Git repository metadata is missing or non-canonical');
        }
        if (actualCommonDir !== workspace.gitCommonDir) {
            throw new Error('Delegated worktree does not belong to the pinned Git repository');
        }
    } else if (!existsSync(workspace.sourceDirectory)) {
        throw new Error('Delegated Git worktree binding metadata is incomplete or missing on disk');
    }
    if (existsSync(workspace.sourceDirectory)) {
        const sourceCommonDir = await resolveGitCommonDir(workspace.sourceDirectory);
        if (actualCommonDir !== sourceCommonDir) {
            throw new Error('Delegated worktree does not belong to the parent Git repository');
        }
    }
    if (expectBranch && workspace.branch) {
        const currentBranch = await runGit(canonicalActual, ['rev-parse', '--abbrev-ref', 'HEAD']);
        if (currentBranch !== workspace.branch) {
            throw new Error(`Delegated worktree branch mismatch: expected ${workspace.branch}, observed ${currentBranch}`);
        }
    }
}

/**
 * Safely reclaim an unused task worktree ONLY if it is completely clean (zero untracked/modified files)
 * and has no new commits beyond baseCommit. Never uses --force or branch -D so local work cannot be destroyed.
 */
export async function cleanupUnusedDelegatedWorktree(options: {
    workspace: DelegatedTaskWorkspace;
}): Promise<CleanupDelegatedWorktreeResult> {
    const { workspace } = options;
    if (workspace.mode !== 'worktree' || !workspace.worktreeRoot) {
        return { removed: false, reason: 'not-worktree' };
    }
    if (!existsSync(workspace.worktreeRoot)) {
        return { removed: false, reason: 'missing' };
    }
    try {
        const porcelain = await runGit(workspace.worktreeRoot, ['status', '--porcelain'], 10_000);
        if (porcelain.length > 0) {
            return { removed: false, reason: 'dirty' };
        }
        if (workspace.baseCommit) {
            const currentHead = await runGit(workspace.worktreeRoot, ['rev-parse', '--verify', 'HEAD'], 10_000);
            if (currentHead !== workspace.baseCommit) {
                return { removed: false, reason: 'has-commits' };
            }
        }
        await runGit(workspace.sourceDirectory, ['worktree', 'remove', workspace.worktreeRoot], 15_000);
        if (workspace.branch) {
            try {
                await runGit(workspace.sourceDirectory, ['branch', '-d', workspace.branch], 10_000);
            } catch {
                // Keep branch if git refuses safe delete.
            }
        }
        return { removed: true };
    } catch {
        return { removed: false, reason: 'error' };
    }
}
