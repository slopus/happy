import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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
    if (workspace.detached) {
        if (!(await isDetachedHeadStrict(canonicalActual))) {
            throw new Error('Delegated detached worktree switched to a named branch');
        }
        if (workspace.expectedCommit) {
            const currentHead = await runGit(canonicalActual, ['rev-parse', '--verify', 'HEAD']);
            if (currentHead !== workspace.expectedCommit) {
                throw new Error(`Delegated detached worktree HEAD mismatch: expected ${workspace.expectedCommit}, observed ${currentHead}`);
            }
        }
    } else if (expectBranch && workspace.branch) {
        const currentBranch = await runGit(canonicalActual, ['rev-parse', '--abbrev-ref', 'HEAD']);
        if (currentBranch !== workspace.branch) {
            throw new Error(`Delegated worktree branch mismatch: expected ${workspace.branch}, observed ${currentBranch}`);
        }
    }
}

const MAX_BLIND_PATCH_BYTES = 4 * 1024 * 1024;
const MAX_BLIND_UNTRACKED_FILES = 200;
const MAX_BLIND_UNTRACKED_TOTAL_BYTES = 2 * 1024 * 1024;

/**
 * Strict fail-closed detached HEAD check: returns true ONLY when `git rev-parse --symbolic-full-name HEAD`
 * succeeds and outputs literal `"HEAD"`. Named branches (`refs/heads/...`) return false; git errors throw.
 */
async function isDetachedHeadStrict(cwd: string): Promise<boolean> {
    const symbolic = await runGit(cwd, ['rev-parse', '--symbolic-full-name', 'HEAD'], 10_000);
    if (symbolic === 'HEAD') return true;
    if (symbolic.startsWith('refs/')) return false;
    throw new Error(`Unexpected git HEAD symbolic ref: ${symbolic || '(empty)'}`);
}

/**
 * Exhaustively walks a worktree directory (excluding the root `.git` metadata pointer) to detect
 * drift invisible to `git diff` / `git ls-files --others`: empty directories, nested `.git` repos,
 * untracked symlinks/special files, or any entry outside `allowedRelativeFiles`.
 */
function hasUnexpectedWorktreeEntries(worktreeRoot: string, allowedRelativeFiles: ReadonlySet<string>): boolean {
    const walk = (dir: string, relPrefix: string): boolean => {
        const entries = readdirSync(dir, { withFileTypes: true });
        let visibleEntries = 0;
        for (const entry of entries) {
            if (!relPrefix && entry.name === '.git') continue;
            visibleEntries += 1;
            const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
            if (entry.name === '.git') {
                // Nested git repository inside the worktree!
                return true;
            }
            const fullPath = join(dir, entry.name);
            const st = lstatSync(fullPath);
            if (st.isDirectory()) {
                if (walk(fullPath, relPath)) return true;
                continue;
            }
            if (!allowedRelativeFiles.has(relPath)) {
                return true;
            }
        }
        // Empty non-root directories are ignored by git ls-files; treat them as local drift.
        if (relPrefix && visibleEntries === 0) {
            return true;
        }
        return false;
    };
    return walk(worktreeRoot, '');
}

async function runGitBuffer(cwd: string, args: string[], timeoutMs = 20_000): Promise<Buffer> {
    const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
        timeout: timeoutMs,
        maxBuffer: MAX_BLIND_PATCH_BYTES + 1024 * 1024,
        encoding: 'buffer',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
}

/**
 * Compute canonical digest of tracked diff + sorted non-ignored untracked files relative to baseCommit.
 * Shared across freeze, post-materialization verification, and pre-cleanup drift detection.
 */
export async function computeWorkingTreePatchDigest(options: {
    repoRoot: string;
    baseCommit: string;
    includeUntracked?: boolean;
}): Promise<{
    patchSha256: string;
    diffBuf: Buffer;
    untrackedFiles: FrozenUntrackedFile[];
    changedFiles: string[];
}> {
    const { repoRoot, baseCommit } = options;
    const realRoot = realpathSync(repoRoot);
    const diffBuf = await runGitBuffer(realRoot, ['diff', '--binary', '--no-ext-diff', baseCommit]);
    if (diffBuf.length > MAX_BLIND_PATCH_BYTES) {
        throw new Error(`Frozen git patch exceeds ${MAX_BLIND_PATCH_BYTES} byte limit (${diffBuf.length} bytes)`);
    }
    const changedRaw = await runGit(realRoot, ['diff', '--name-only', baseCommit]);
    const changedFiles = changedRaw ? changedRaw.split(/\r?\n/).filter(Boolean) : [];
    const untrackedFiles: FrozenUntrackedFile[] = [];
    if (options.includeUntracked !== false) {
        const untrackedBuf = await runGitBuffer(realRoot, ['ls-files', '--others', '--exclude-standard', '-z']);
        const paths = untrackedBuf.toString('utf8').split('\0').filter(Boolean).sort();
        if (paths.length > MAX_BLIND_UNTRACKED_FILES) {
            throw new Error(`Too many untracked files to freeze (${paths.length} > ${MAX_BLIND_UNTRACKED_FILES})`);
        }
        let totalUntrackedBytes = 0;
        for (const relPath of paths) {
            const absPath = resolve(realRoot, relPath);
            const relCheck = relative(realRoot, absPath);
            if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) {
                throw new Error(`Untracked path escapes repository root: ${relPath}`);
            }
            // Reject symlinks on any ancestor segment as well as the leaf file itself.
            assertNoSymlinkSegments(realRoot, relCheck, false);
            const st = lstatSync(absPath);
            if (st.isSymbolicLink() || !st.isFile()) {
                throw new Error(`Unsupported symlink or non-file untracked entry in git-patch freeze: ${relPath}`);
            }
            totalUntrackedBytes += st.size;
            if (totalUntrackedBytes > MAX_BLIND_UNTRACKED_TOTAL_BYTES) {
                throw new Error(`Untracked files exceed ${MAX_BLIND_UNTRACKED_TOTAL_BYTES} byte freeze limit`);
            }
            const bytes = readFileSync(absPath);
            untrackedFiles.push({ relativePath: relPath, contentBase64: bytes.toString('base64') });
            changedFiles.push(relPath);
        }
    }
    const patchBase64 = diffBuf.toString('base64');
    const patchSha256 = createHash('sha256')
        .update(JSON.stringify({ baseCommit, patchBase64, untrackedFiles }))
        .digest('hex');
    return {
        patchSha256,
        diffBuf,
        untrackedFiles,
        changedFiles: [...new Set(changedFiles)].sort(),
    };
}

/**
 * Walk every path segment under canonicalRoot, rejecting any symlink ancestor.
 * When createMissingDirs is true, creates missing parent directories safely without following symlinks.
 */
function assertNoSymlinkSegments(canonicalRoot: string, relPath: string, createMissingDirs: boolean): string {
    const normalized = relPath.split(/[\\/]+/).filter(Boolean);
    if (!normalized.length || normalized.some(part => part === '.' || part === '..')) {
        throw new Error(`Unsafe relative path inside worktree: ${relPath}`);
    }
    let current = canonicalRoot;
    for (let i = 0; i < normalized.length - 1; i += 1) {
        current = join(current, normalized[i]);
        if (existsSync(current)) {
            const st = lstatSync(current);
            if (st.isSymbolicLink() || !st.isDirectory()) {
                throw new Error(`Ancestor path is a symlink or non-directory inside worktree: ${relPath}`);
            }
        } else if (createMissingDirs) {
            mkdirSync(current);
        } else {
            throw new Error(`Expected ancestor directory does not exist: ${relPath}`);
        }
    }
    const canonicalParent = realpathSync(current);
    const parentRel = relative(canonicalRoot, canonicalParent);
    if (parentRel.startsWith('..') || isAbsolute(parentRel)) {
        throw new Error(`Resolved parent directory escapes worktree root: ${relPath}`);
    }
    const dest = join(canonicalParent, normalized[normalized.length - 1]);
    const destRel = relative(canonicalRoot, dest);
    if (!destRel || destRel.startsWith('..') || isAbsolute(destRel) || destRel.split(sep).includes('..')) {
        throw new Error(`Resolved target escapes worktree root: ${relPath}`);
    }
    if (existsSync(dest)) {
        const st = lstatSync(dest);
        if (st.isSymbolicLink()) {
            throw new Error(`Target file is a symlink inside worktree: ${relPath}`);
        }
    }
    return dest;
}

function runGitWithStdin(cwd: string, args: string[], stdin: Buffer, timeoutMs = 20_000): Promise<void> {
    return new Promise((resolvePromise, reject) => {
        const child = spawn('git', ['-C', cwd, ...args], {
            stdio: ['pipe', 'pipe', 'pipe'],
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        });
        let stderr = '';
        const timer = setTimeout(() => {
            child.kill('SIGTERM');
            reject(new Error(`git ${args[0] ?? ''} timed out`));
        }, timeoutMs);
        child.stderr.on('data', chunk => { stderr += String(chunk); });
        child.on('error', err => { clearTimeout(timer); reject(err); });
        child.on('close', code => {
            clearTimeout(timer);
            if (code === 0) resolvePromise();
            else reject(new Error(`git ${args.join(' ')} failed (${code}): ${stderr.trim() || 'unknown error'}`));
        });
        child.stdin.end(stdin);
    });
}

export interface FrozenUntrackedFile {
    relativePath: string;
    contentBase64: string;
}

/**
 * Create an isolated detached Git worktree pinned to an exact commit SHA for blind review / judge.
 * Optionally applies a frozen patch buffer and untracked file snapshots, verifying every path segment
 * against symlink escapes and confirming the materialized digest matches expectedPatchSha256.
 */
export async function provisionDetachedBlindWorktree(options: {
    slotToken: string;
    sourceDirectory: string;
    commitSha: string;
    baseCommit?: string;
    patchBytes?: Buffer;
    patchSha256?: string;
    untrackedFiles?: readonly FrozenUntrackedFile[];
}): Promise<ProvisionedDelegatedWorkspace> {
    const { slotToken, sourceDirectory, commitSha, baseCommit, patchBytes, patchSha256, untrackedFiles } = options;
    if (!isAbsolute(sourceDirectory)) {
        throw new Error('Blind review source directory must be an absolute path');
    }
    if (!/^[a-f0-9]{40}$/.test(commitSha)) {
        throw new Error('Blind review detached worktree requires a resolved 40-char commit SHA');
    }

    const repoRoot = await runGit(sourceDirectory, ['rev-parse', '--show-toplevel']);
    const realRepoRoot = realpathSync(repoRoot);
    const realSourceDir = realpathSync(sourceDirectory);
    const gitCommonDir = await resolveGitCommonDir(realRepoRoot);
    const subdir = relative(realRepoRoot, realSourceDir);
    if (subdir.startsWith('..') || isAbsolute(subdir)) {
        throw new Error('Cannot resolve subdirectory relative to Git repository root');
    }
    if (subdir) {
        const gitSubdir = subdir.split('\\').join('/');
        let objectType = '';
        try {
            objectType = await runGit(realRepoRoot, ['cat-file', '-t', `${commitSha}:${gitSubdir}`]);
        } catch {
            objectType = '';
        }
        if (objectType !== 'tree') {
            throw new Error(`Cannot create blind review worktree: subdirectory "${subdir}" does not exist at commit ${commitSha.slice(0, 12)}`);
        }
    }

    const repoName = basename(realRepoRoot).replace(/[^a-zA-Z0-9._-]/g, '-') || 'repo';
    const parentOfRepo = dirname(realRepoRoot);
    const baseToken = safeShortToken(slotToken);
    let worktreeRoot = '';
    for (let attempt = 0; attempt < 8; attempt += 1) {
        const suffix = attempt === 0 ? baseToken : `${baseToken}-${randomBytes(2).toString('hex')}`;
        const candidatePath = join(parentOfRepo, `${repoName}--paws-blind-${suffix}`);
        if (existsSync(candidatePath)) continue;
        worktreeRoot = candidatePath;
        break;
    }
    if (!worktreeRoot) {
        throw new Error('Could not allocate a unique blind review worktree path');
    }

    await runGit(realRepoRoot, ['worktree', 'add', '--detach', worktreeRoot, commitSha], 30_000);
    const canonicalWorktreeRoot = realpathSync(worktreeRoot);
    const targetDirectory = subdir ? join(canonicalWorktreeRoot, subdir) : canonicalWorktreeRoot;
    const workspace: DelegatedTaskWorkspace = {
        mode: 'worktree',
        directory: targetDirectory,
        sourceDirectory: realSourceDir,
        worktreeRoot: canonicalWorktreeRoot,
        gitCommonDir,
        baseCommit: baseCommit ?? commitSha,
        detached: true,
        expectedCommit: commitSha,
        ...(patchSha256 ? { expectedPatchSha256: patchSha256 } : {}),
    };

    const writtenUntrackedDigests = new Map<string, string>();
    let patchApplySucceeded = false;
    try {
        if (!existsSync(targetDirectory) || realpathSync(targetDirectory) !== targetDirectory) {
            throw new Error('Blind review worktree target directory is missing or non-canonical');
        }
        if (patchBytes && patchBytes.length > 0) {
            await runGitWithStdin(canonicalWorktreeRoot, ['apply', '--whitespace=nowarn', '-'], patchBytes, 20_000);
            patchApplySucceeded = true;
        }
        if (untrackedFiles?.length) {
            for (const file of untrackedFiles) {
                if (!file.relativePath || isAbsolute(file.relativePath)) {
                    throw new Error(`Invalid frozen untracked path: ${file.relativePath}`);
                }
                const dest = assertNoSymlinkSegments(canonicalWorktreeRoot, file.relativePath, true);
                const bytes = Buffer.from(file.contentBase64, 'base64');
                writeFileSync(dest, bytes, { flag: 'wx' });
                writtenUntrackedDigests.set(
                    relative(canonicalWorktreeRoot, dest).split(sep).join('/'),
                    createHash('sha256').update(bytes).digest('hex'),
                );
            }
        }
        if (patchSha256) {
            const materialized = await computeWorkingTreePatchDigest({
                repoRoot: canonicalWorktreeRoot,
                baseCommit: commitSha,
                includeUntracked: true,
            });
            if (materialized.patchSha256 !== patchSha256) {
                throw new Error('Materialized blind review worktree digest does not match frozen patchSha256');
            }
        }
    } catch (error) {
        // Only during failed initial provisioning (before any worker existed), clean up the worktree we just created
        // AFTER verifying detached HEAD at commitSha, clean index flags, zero ignored files, zero unexpected entries,
        // exact tracked diff bytes (empty if patch did not succeed, or byte-for-byte identical to patchBytes if it did),
        // and exact SHA-256 match on every untracked file we wrote. Any drift fails closed and preserves the worktree.
        try {
            if (existsSync(canonicalWorktreeRoot) && realpathSync(canonicalWorktreeRoot) === canonicalWorktreeRoot && await isDetachedHeadStrict(canonicalWorktreeRoot)) {
                const headNow = await runGit(canonicalWorktreeRoot, ['rev-parse', '--verify', 'HEAD'], 10_000);
                const ignoredNow = await runGitBuffer(canonicalWorktreeRoot, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], 10_000);
                const headTree = await runGitBuffer(canonicalWorktreeRoot, ['ls-tree', '-r', '-z', '--name-only', commitSha], 10_000);
                const indexFlags = await runGitBuffer(canonicalWorktreeRoot, ['ls-files', '-v', '-z'], 10_000);
                const indexEntries = indexFlags.toString('utf8').split('\0').filter(Boolean);
                const headSet = new Set(headTree.toString('utf8').split('\0').filter(Boolean));
                const stagedNow = await runGit(canonicalWorktreeRoot, ['diff', '--cached', '--raw', commitSha], 10_000);
                const actualDiffNow = await runGitBuffer(canonicalWorktreeRoot, ['diff', '--binary', '--no-ext-diff', commitSha], 10_000);
                const diffMatches = patchApplySucceeded
                    ? Boolean(patchBytes && actualDiffNow.equals(patchBytes))
                    : actualDiffNow.length === 0;
                let untrackedMatches = true;
                for (const [relPath, expectedDigest] of writtenUntrackedDigests.entries()) {
                    const absPath = assertNoSymlinkSegments(canonicalWorktreeRoot, relPath, false);
                    const st = lstatSync(absPath);
                    if (st.isSymbolicLink() || !st.isFile()) {
                        untrackedMatches = false;
                        break;
                    }
                    const actualDigest = createHash('sha256').update(readFileSync(absPath)).digest('hex');
                    if (actualDigest !== expectedDigest) {
                        untrackedMatches = false;
                        break;
                    }
                }
                const cleanIndex = stagedNow.length === 0
                    && diffMatches
                    && untrackedMatches
                    && indexEntries.every(e => e.startsWith('H '))
                    && indexEntries.length === headSet.size
                    && indexEntries.every(e => headSet.has(e.slice(2)));
                const allowed = new Set<string>([...headSet, ...writtenUntrackedDigests.keys()]);
                if (
                    headNow === commitSha
                    && ignoredNow.length === 0
                    && cleanIndex
                    && !hasUnexpectedWorktreeEntries(canonicalWorktreeRoot, allowed)
                ) {
                    await runGit(realRepoRoot, ['worktree', 'remove', '--force', canonicalWorktreeRoot], 15_000);
                }
            }
        } catch { /* preserve worktree on any rollback verification failure */ }
        throw error;
    }

    return { workspace, createdWorktreeRoot: canonicalWorktreeRoot };
}

/**
 * Safely remove a batch-owned detached blind review worktree ONLY after verifying:
 * 1. Canonical path & gitCommonDir ownership match the pinned metadata,
 * 2. HEAD is still detached (never switched to a branch) at exact expectedCommit,
 * 3. Complete working tree state is either completely clean (git-commit) or byte-for-byte
 *    identical to expectedPatchSha256 with zero extra untracked or ignored files (git-patch).
 * Any local drift or extra files preserves the worktree with reason='dirty'.
 */
export async function cleanupDetachedBlindWorktree(options: {
    workspace: DelegatedTaskWorkspace;
}): Promise<CleanupDelegatedWorktreeResult> {
    const { workspace } = options;
    if (workspace.mode !== 'worktree' || !workspace.detached || !workspace.worktreeRoot || !workspace.gitCommonDir || !workspace.expectedCommit) {
        return { removed: false, reason: 'not-worktree' };
    }
    if (!existsSync(workspace.worktreeRoot)) {
        return { removed: false, reason: 'missing' };
    }
    try {
        if (realpathSync(workspace.worktreeRoot) !== workspace.worktreeRoot) {
            return { removed: false, reason: 'error' };
        }
        const actualCommonDir = await resolveGitCommonDir(workspace.worktreeRoot);
        if (!existsSync(workspace.gitCommonDir) || realpathSync(workspace.gitCommonDir) !== workspace.gitCommonDir || actualCommonDir !== workspace.gitCommonDir) {
            return { removed: false, reason: 'error' };
        }
        if (!(await isDetachedHeadStrict(workspace.worktreeRoot))) {
            return { removed: false, reason: 'has-commits' };
        }
        const currentHead = await runGit(workspace.worktreeRoot, ['rev-parse', '--verify', 'HEAD'], 10_000);
        if (currentHead !== workspace.expectedCommit) {
            return { removed: false, reason: 'has-commits' };
        }
        const ignoredBuf = await runGitBuffer(workspace.worktreeRoot, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], 10_000);
        if (ignoredBuf.length > 0) {
            return { removed: false, reason: 'dirty' };
        }
        // Derive tracked paths from the immutable commit tree (NEVER trust mutable .git/index),
        // and verify .git/index has zero assume-unchanged/skip-worktree/intent-to-add/staged drift.
        const headTreeBuf = await runGitBuffer(workspace.worktreeRoot, ['ls-tree', '-r', '-z', '--name-only', workspace.expectedCommit], 10_000);
        const headFiles = headTreeBuf.toString('utf8').split('\0').filter(Boolean);
        const headFileSet = new Set(headFiles);
        const indexVerboseBuf = await runGitBuffer(workspace.worktreeRoot, ['ls-files', '-v', '-z'], 10_000);
        const indexEntries = indexVerboseBuf.toString('utf8').split('\0').filter(Boolean);
        if (
            !indexEntries.every(entry => entry.startsWith('H '))
            || indexEntries.length !== headFileSet.size
            || !indexEntries.every(entry => headFileSet.has(entry.slice(2)))
        ) {
            return { removed: false, reason: 'dirty' };
        }
        const staged = await runGit(workspace.worktreeRoot, ['diff', '--cached', '--raw', workspace.expectedCommit], 10_000);
        if (staged.length > 0) {
            return { removed: false, reason: 'dirty' };
        }

        if (workspace.expectedPatchSha256) {
            const actual = await computeWorkingTreePatchDigest({
                repoRoot: workspace.worktreeRoot,
                baseCommit: workspace.expectedCommit,
                includeUntracked: true,
            });
            if (actual.patchSha256 !== workspace.expectedPatchSha256) {
                return { removed: false, reason: 'dirty' };
            }
            const allowedFiles = new Set<string>([
                ...headFiles,
                ...actual.untrackedFiles.map(file => file.relativePath),
            ]);
            if (hasUnexpectedWorktreeEntries(workspace.worktreeRoot, allowedFiles)) {
                return { removed: false, reason: 'dirty' };
            }
            await runGit(workspace.sourceDirectory, ['worktree', 'remove', '--force', workspace.worktreeRoot], 15_000);
            return { removed: true };
        }

        const porcelain = await runGit(workspace.worktreeRoot, ['status', '--porcelain', '--untracked-files=all'], 10_000);
        if (porcelain.length > 0) {
            return { removed: false, reason: 'dirty' };
        }
        if (hasUnexpectedWorktreeEntries(workspace.worktreeRoot, headFileSet)) {
            return { removed: false, reason: 'dirty' };
        }
        await runGit(workspace.sourceDirectory, ['worktree', 'remove', workspace.worktreeRoot], 15_000);
        return { removed: true };
    } catch {
        return { removed: false, reason: 'error' };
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
