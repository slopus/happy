import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    buildAnonymousJudgePrompt,
    buildBlindReviewerPrompt,
    freezeBatchArtifact,
    loadFrozenBatchArtifact,
} from './batchArtifact';
import {
    cleanupDetachedBlindWorktree,
    provisionDetachedBlindWorktree,
    verifyDelegatedWorkspaceBinding,
} from './worktree';

const tempDirs: string[] = [];
afterEach(() => {
    while (tempDirs.length) {
        const dir = tempDirs.pop()!;
        rmSync(dir, { recursive: true, force: true });
    }
});

function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', ['-C', cwd, ...args], {
        encoding: 'utf8',
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'Test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
            GIT_TERMINAL_PROMPT: '0',
        },
    }).trim();
}

function makeTempGitRepo(): { root: string; repo: string; artifactsRoot: string; c1: string; c2: string } {
    const root = mkdtempSync(join(tmpdir(), 'paws-batch-art-'));
    tempDirs.push(root);
    const repo = join(root, 'repo');
    const artifactsRoot = join(root, 'artifacts');
    mkdirSync(repo, { recursive: true });
    mkdirSync(artifactsRoot, { recursive: true });
    git(repo, 'init', '-b', 'main');
    writeFileSync(join(repo, 'app.ts'), 'export const value = 1;\n');
    git(repo, 'add', 'app.ts');
    git(repo, 'commit', '-m', 'init');
    const c1 = git(repo, 'rev-parse', 'HEAD');
    writeFileSync(join(repo, 'app.ts'), 'export const value = 2;\n');
    git(repo, 'add', 'app.ts');
    git(repo, 'commit', '-m', 'update');
    const c2 = git(repo, 'rev-parse', 'HEAD');
    return { root, repo, artifactsRoot, c1, c2 };
}

describe('batchArtifact freezing and detached blind worktrees', () => {
    it('freezes git-commit into immutable bundle and isolates detached reviewer worktrees from concurrent parent edits', async () => {
        const { repo, artifactsRoot, c1, c2 } = makeTempGitRepo();
        const frozen = await freezeBatchArtifact({
            parentDirectory: repo,
            artifact: { kind: 'git-commit', baseCommit: c1, targetCommit: c2, rubric: 'Check off-by-one risks' },
            artifactsRoot,
        });
        expect(frozen.bundle.summary.kind).toBe('git-commit');
        expect(frozen.bundle.summary.baseCommit).toBe(c1);
        expect(frozen.bundle.summary.targetCommit).toBe(c2);
        expect(frozen.bundle.changedFiles).toEqual(['app.ts']);
        expect(loadFrozenBatchArtifact(frozen.bundleDirectory)?.summary.sha256).toBe(frozen.bundle.summary.sha256);

        const wtA = await provisionDetachedBlindWorktree({
            slotToken: 'batch1-reviewer-A',
            sourceDirectory: repo,
            commitSha: c2,
            baseCommit: c1,
        });
        const wtB = await provisionDetachedBlindWorktree({
            slotToken: 'batch1-reviewer-B',
            sourceDirectory: repo,
            commitSha: c2,
            baseCommit: c1,
        });

        // Mutate parent repo after freeze — both detached snapshots stay byte-identical at c2.
        writeFileSync(join(repo, 'app.ts'), 'export const value = 999;\n');
        expect(readFileSync(join(wtA.workspace.directory, 'app.ts'), 'utf8')).toBe('export const value = 2;\n');
        expect(readFileSync(join(wtB.workspace.directory, 'app.ts'), 'utf8')).toBe('export const value = 2;\n');

        await verifyDelegatedWorkspaceBinding({ workspace: wtA.workspace, actualDirectory: wtA.workspace.directory, expectBranch: false });

        // HEAD drift on detached worktree must be caught!
        git(wtA.workspace.directory, 'checkout', '--detach', c1);
        await expect(verifyDelegatedWorkspaceBinding({
            workspace: wtA.workspace,
            actualDirectory: wtA.workspace.directory,
            expectBranch: false,
        })).rejects.toThrow(/HEAD mismatch/i);
        git(wtA.workspace.directory, 'checkout', '--detach', c2);

        expect((await cleanupDetachedBlindWorktree({ workspace: wtA.workspace })).removed).toBe(true);
        expect((await cleanupDetachedBlindWorktree({ workspace: wtB.workspace })).removed).toBe(true);
        expect(existsSync(wtA.workspace.directory)).toBe(false);
        expect(existsSync(wtB.workspace.directory)).toBe(false);
        // Parent uncommitted edit was never touched!
        expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toBe('export const value = 999;\n');
    });

    it('freezes git-patch (tracked diff + untracked files) and materializes identical isolated worktrees', async () => {
        const { repo, artifactsRoot, c2 } = makeTempGitRepo();
        // Clean tree must fail loudly for git-patch.
        await expect(freezeBatchArtifact({
            parentDirectory: repo,
            artifact: { kind: 'git-patch' },
            artifactsRoot,
        })).rejects.toThrow(/No uncommitted changes/i);

        writeFileSync(join(repo, 'app.ts'), 'export const value = 42;\n');
        writeFileSync(join(repo, 'new-helper.ts'), 'export const helper = true;\n');

        const frozen = await freezeBatchArtifact({
            parentDirectory: repo,
            artifact: { kind: 'git-patch', rubric: 'Verify patch safety' },
            artifactsRoot,
        });
        expect(frozen.bundle.summary.kind).toBe('git-patch');
        expect(frozen.bundle.summary.baseCommit).toBe(c2);
        expect(frozen.bundle.summary.patchSha256).toMatch(/^[a-f0-9]{64}$/);
        expect(frozen.bundle.untrackedFiles?.map(f => f.relativePath)).toEqual(['new-helper.ts']);

        const wt = await provisionDetachedBlindWorktree({
            slotToken: 'patch-reviewer-A',
            sourceDirectory: repo,
            commitSha: c2,
            baseCommit: c2,
            patchBytes: Buffer.from(frozen.bundle.patchBase64!, 'base64'),
            patchSha256: frozen.bundle.summary.patchSha256,
            untrackedFiles: frozen.bundle.untrackedFiles,
        });

        // Mutate parent again after materialization — snapshot retains exact frozen bytes.
        writeFileSync(join(repo, 'app.ts'), 'export const value = 1000;\n');
        writeFileSync(join(repo, 'new-helper.ts'), 'export const helper = false;\n');
        expect(readFileSync(join(wt.workspace.directory, 'app.ts'), 'utf8')).toBe('export const value = 42;\n');
        expect(readFileSync(join(wt.workspace.directory, 'new-helper.ts'), 'utf8')).toBe('export const helper = true;\n');

        const cleaned = await cleanupDetachedBlindWorktree({ workspace: wt.workspace });
        expect(cleaned.removed).toBe(true);
        expect(existsSync(wt.workspace.directory)).toBe(false);
    });

    it('freezes document artifacts with safe reference snapshots and rejects path/symlink escapes', async () => {
        const root = mkdtempSync(join(tmpdir(), 'paws-batch-doc-'));
        tempDirs.push(root);
        const workdir = join(root, 'work');
        const outside = join(root, 'secret.txt');
        const artifactsRoot = join(root, 'artifacts');
        mkdirSync(workdir, { recursive: true });
        writeFileSync(join(workdir, 'spec.md'), '# Spec\nUse atomic seal.\n');
        writeFileSync(outside, 'TOP SECRET');
        symlinkSync(outside, join(workdir, 'escape-link.txt'));

        const frozen = await freezeBatchArtifact({
            parentDirectory: workdir,
            artifact: { kind: 'document', subject: 'Compare Option A vs B', referenceFiles: ['spec.md'], rubric: 'Evidence only' },
            artifactsRoot,
        });
        expect(frozen.bundle.summary.kind).toBe('document');
        expect(frozen.bundle.references).toHaveLength(1);
        expect(frozen.bundle.references![0].content).toContain('Use atomic seal.');

        await expect(freezeBatchArtifact({
            parentDirectory: workdir,
            artifact: { kind: 'document', subject: 'x', referenceFiles: ['../secret.txt'] },
            artifactsRoot,
        })).rejects.toThrow(/escapes parent workspace/i);

        await expect(freezeBatchArtifact({
            parentDirectory: workdir,
            artifact: { kind: 'document', subject: 'x', referenceFiles: ['escape-link.txt'] },
            artifactsRoot,
        })).rejects.toThrow(/non-symlink/i);

        const reviewerPrompt = buildBlindReviewerPrompt({
            mode: 'blind-review',
            title: 'Architecture Review',
            anonymousLabel: 'Reviewer A',
            bundle: frozen.bundle,
        });
        expect(reviewerPrompt).toContain('Reviewer A');
        expect(reviewerPrompt).toContain('Do NOT modify files');
        expect(reviewerPrompt).not.toContain('parentSessionId');

        const judgePrompt = buildAnonymousJudgePrompt({
            mode: 'blind-review',
            title: 'Architecture Review',
            bundle: frozen.bundle,
            totalReviewers: 3,
            sealedSubmissions: [
                { anonymousLabel: 'Reviewer A', text: 'P1 at spec.md:2' },
                { anonymousLabel: 'Reviewer B', text: 'P2 at spec.md:2' },
            ],
            excludedReviewers: [{ anonymousLabel: 'Reviewer C', status: 'timed-out' }],
        });
        expect(judgePrompt).toContain('2 of 3 blind reviewers completed before seal');
        expect(judgePrompt).toContain('Reviewer C: excluded (timed-out)');
        expect(judgePrompt).toContain('Do NOT guess models or decide by vote count');
    });

    it('P0-1: refuses to force-delete a git-patch worktree if local files, ignored files, or a named branch drift occur', async () => {
        const { repo, artifactsRoot, c2 } = makeTempGitRepo();
        writeFileSync(join(repo, '.gitignore'), 'ignored.log\n');
        git(repo, 'add', '.gitignore');
        git(repo, 'commit', '-m', 'add gitignore');
        const c3 = git(repo, 'rev-parse', 'HEAD');

        writeFileSync(join(repo, 'app.ts'), 'export const value = 77;\n');
        const frozen = await freezeBatchArtifact({
            parentDirectory: repo,
            artifact: { kind: 'git-patch' },
            artifactsRoot,
        });
        const wt = await provisionDetachedBlindWorktree({
            slotToken: 'p0-drift-check',
            sourceDirectory: repo,
            commitSha: c3,
            baseCommit: c3,
            patchBytes: Buffer.from(frozen.bundle.patchBase64!, 'base64'),
            patchSha256: frozen.bundle.summary.patchSha256,
            untrackedFiles: frozen.bundle.untrackedFiles,
        });
        expect(wt.workspace.baseCommit).toBe(c3);
        expect(c2).not.toBe(c3);

        // 1. Extra local untracked file added after provisioning -> refuse cleanup and preserve file!
        const extraFile = join(wt.workspace.directory, 'user-notes.txt');
        writeFileSync(extraFile, 'do not delete me');
        expect(await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).toMatchObject({ removed: false, reason: 'dirty' });
        expect(readFileSync(extraFile, 'utf8')).toBe('do not delete me');
        rmSync(extraFile);

        // 2. Ignored file added inside worktree -> refuse cleanup and preserve file!
        const ignoredFile = join(wt.workspace.directory, 'ignored.log');
        writeFileSync(ignoredFile, 'precious log');
        expect(await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).toMatchObject({ removed: false, reason: 'dirty' });
        expect(readFileSync(ignoredFile, 'utf8')).toBe('precious log');
        rmSync(ignoredFile);

        // 2b. Empty directory or nested .git repository added inside worktree -> refuse cleanup!
        const emptyDir = join(wt.workspace.directory, 'empty-scratch-dir');
        mkdirSync(emptyDir);
        expect(await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).toMatchObject({ removed: false, reason: 'dirty' });
        expect(existsSync(emptyDir)).toBe(true);
        rmSync(emptyDir, { recursive: true, force: true });

        const nestedRepo = join(wt.workspace.directory, 'nested-subrepo');
        mkdirSync(join(nestedRepo, '.git'), { recursive: true });
        expect(await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).toMatchObject({ removed: false, reason: 'dirty' });
        expect(existsSync(nestedRepo)).toBe(true);
        rmSync(nestedRepo, { recursive: true, force: true });

        // 2c. P0-1 Round 3: assume-unchanged hidden edit on tracked file AND git add -N intent-to-add -> refuse cleanup!
        const originalApp = readFileSync(join(wt.workspace.directory, 'app.ts'), 'utf8');
        git(wt.workspace.directory, 'update-index', '--assume-unchanged', 'app.ts');
        writeFileSync(join(wt.workspace.directory, 'app.ts'), `${originalApp}// hidden local edit\n`);
        expect(await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).toMatchObject({ removed: false, reason: 'dirty' });
        expect(readFileSync(join(wt.workspace.directory, 'app.ts'), 'utf8')).toContain('hidden local edit');
        git(wt.workspace.directory, 'update-index', '--no-assume-unchanged', 'app.ts');
        writeFileSync(join(wt.workspace.directory, 'app.ts'), originalApp);

        writeFileSync(join(wt.workspace.directory, 'intent-file.ts'), 'export const intent = 1;\n');
        git(wt.workspace.directory, 'add', '-N', 'intent-file.ts');
        expect(await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).toMatchObject({ removed: false, reason: 'dirty' });
        expect(existsSync(join(wt.workspace.directory, 'intent-file.ts'))).toBe(true);
        git(wt.workspace.directory, 'reset', '--', 'intent-file.ts');
        rmSync(join(wt.workspace.directory, 'intent-file.ts'));

        // 3. Switching onto a named branch at the SAME commit SHA -> verify rejects AND cleanup refuses!
        git(wt.workspace.directory, 'checkout', '-b', 'accidental-branch');
        await expect(verifyDelegatedWorkspaceBinding({
            workspace: wt.workspace,
            actualDirectory: wt.workspace.directory,
            expectBranch: false,
        })).rejects.toThrow(/detached/i);
        expect(await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).toMatchObject({ removed: false, reason: 'has-commits' });

        // 4. Restore exact detached state -> cleanup now succeeds!
        git(wt.workspace.directory, 'checkout', '--detach', c3);
        git(wt.workspace.directory, 'branch', '-D', 'accidental-branch');
        expect((await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).removed).toBe(true);
        expect(existsSync(wt.workspace.directory)).toBe(false);
    });

    it('P1-4 & P1-5 & P1-6: supports untracked-only git-patch, verifies integrity on reload, blocks symlink writes, and clamps oversized prompts', async () => {
        const { root, repo, artifactsRoot, c2 } = makeTempGitRepo();
        // P1-4: untracked-only workspace change (empty tracked diff).
        writeFileSync(join(repo, 'only-untracked.ts'), 'export const fresh = 123;\n');
        const frozen = await freezeBatchArtifact({
            parentDirectory: repo,
            artifact: { kind: 'git-patch' },
            artifactsRoot,
        });
        expect(frozen.bundle.patchBase64).toBe('');
        expect(frozen.bundle.untrackedFiles?.map(f => f.relativePath)).toEqual(['only-untracked.ts']);
        expect(loadFrozenBatchArtifact(frozen.bundleDirectory, frozen.bundle.summary)?.summary.sha256).toBe(frozen.bundle.summary.sha256);

        const wt = await provisionDetachedBlindWorktree({
            slotToken: 'untracked-only-A',
            sourceDirectory: repo,
            commitSha: c2,
            baseCommit: c2,
            patchBytes: Buffer.alloc(0),
            patchSha256: frozen.bundle.summary.patchSha256,
            untrackedFiles: frozen.bundle.untrackedFiles,
        });
        expect(readFileSync(join(wt.workspace.directory, 'only-untracked.ts'), 'utf8')).toBe('export const fresh = 123;\n');
        expect((await cleanupDetachedBlindWorktree({ workspace: wt.workspace })).removed).toBe(true);

        // P1-5a: Tampering with diffPreview or untrackedFiles invalidates reload integrity verification.
        const artifactJsonPath = join(frozen.bundleDirectory, 'artifact.json');
        const originalJson = readFileSync(artifactJsonPath, 'utf8');
        const parsedPreviewTamper = JSON.parse(originalJson);
        parsedPreviewTamper.diffPreview = 'INJECTED FAKE DIFF';
        writeFileSync(artifactJsonPath, JSON.stringify(parsedPreviewTamper, null, 2));
        expect(() => loadFrozenBatchArtifact(frozen.bundleDirectory, frozen.bundle.summary)).toThrow(/SHA-256 verification failed|digest mismatch|tampered/i);

        const parsed = JSON.parse(originalJson);
        parsed.untrackedFiles[0].contentBase64 = Buffer.from('export const tampered = true;\n').toString('base64');
        writeFileSync(artifactJsonPath, JSON.stringify(parsed, null, 2));
        expect(() => loadFrozenBatchArtifact(frozen.bundleDirectory, frozen.bundle.summary)).toThrow(/SHA-256 verification failed|digest mismatch|tampered/i);

        // P1-5b: Symlink inside base commit cannot be traversed when materializing untracked files.
        const outsideDir = join(root, 'outside-target');
        mkdirSync(outsideDir, { recursive: true });
        symlinkSync(outsideDir, join(repo, 'linked-dir'));
        git(repo, 'add', 'linked-dir');
        git(repo, 'commit', '-m', 'add symlink dir');
        const cSymlink = git(repo, 'rev-parse', 'HEAD');
        await expect(provisionDetachedBlindWorktree({
            slotToken: 'symlink-escape',
            sourceDirectory: repo,
            commitSha: cSymlink,
            baseCommit: cSymlink,
            patchBytes: Buffer.alloc(0),
            untrackedFiles: [{
                relativePath: 'linked-dir/pwned.txt',
                contentBase64: Buffer.from('escaped').toString('base64'),
            }],
        })).rejects.toThrow(/symlink/i);
        expect(existsSync(join(outsideDir, 'pwned.txt'))).toBe(false);

        // P1-6: Maximum-sized 100k document subject + 2x60k reviewer submissions stay strictly within wire prompt limit (< 100_000).
        const docWorkdir = join(root, 'big-doc');
        mkdirSync(docWorkdir, { recursive: true });
        const bigFrozen = await freezeBatchArtifact({
            parentDirectory: docWorkdir,
            artifact: { kind: 'document', subject: 'S'.repeat(100_000) },
            artifactsRoot,
        });
        const reviewerPrompt = buildBlindReviewerPrompt({
            mode: 'blind-review',
            title: 'Huge document review',
            anonymousLabel: 'Reviewer A',
            bundle: bigFrozen.bundle,
        });
        expect(reviewerPrompt.length).toBeLessThanOrEqual(92_000);

        const judgePrompt = buildAnonymousJudgePrompt({
            mode: 'blind-review',
            title: 'Huge judge review',
            bundle: bigFrozen.bundle,
            totalReviewers: 2,
            sealedSubmissions: [
                { anonymousLabel: 'Reviewer A', text: 'A'.repeat(60_000) },
                { anonymousLabel: 'Reviewer B', text: 'B'.repeat(60_000) },
            ],
            excludedReviewers: [],
        });
        expect(judgePrompt.length).toBeLessThanOrEqual(92_000);
        expect(judgePrompt).toContain('Reviewer A');
        expect(judgePrompt).toContain('Reviewer B');

        // P2-B & Round 3/4 P2-1: Reviewer self-claimed model identity (including bold self-claims and standalone headings) is redacted while preserving technical finding lines!
        const sanitizedJudgePrompt = buildAnonymousJudgePrompt({
            mode: 'blind-review',
            title: 'Anonymization check',
            bundle: bigFrozen.bundle,
            totalReviewers: 2,
            sealedSubmissions: [
                {
                    anonymousLabel: 'Reviewer A',
                    text: [
                        'Model: GPT-6.3 Astra',
                        '### Review — GPT-5',
                        '### Review by GPT-5',
                        'By Claude Opus 4.6.',
                        '**Reviewer (Claude Opus 4.6)**',
                        'I am **OpenAI GPT-5** and **I am OpenAI GPT-5** and as Claude Opus 4.6, I spotted P1 at src/app.ts:10.',
                        '- Review codex/runCodex.ts:860: permission mode leak',
                        '- Reviewer A verified gemini/runGemini.ts:12 works',
                        '```ts',
                        'const model = "gpt-6.3";',
                        '```',
                    ].join('\n'),
                },
                {
                    anonymousLabel: 'Reviewer B',
                    text: '**模型**: Gemini 4 Neon\n我是 **Claude Opus 4.6**，作为 Google Gemini 2.5 Pro，我认为 src/app.ts:12 存在空指针。',
                },
            ],
            excludedReviewers: [],
        });
        expect(sanitizedJudgePrompt).not.toContain('GPT-6.3 Astra');
        expect(sanitizedJudgePrompt).not.toContain('GPT-5');
        expect(sanitizedJudgePrompt).not.toContain('Claude Opus');
        expect(sanitizedJudgePrompt).not.toContain('Gemini 4 Neon');
        expect(sanitizedJudgePrompt).not.toContain('Gemini 2.5 Pro');
        expect(sanitizedJudgePrompt).toContain('[redacted self-reported model metadata]');
        expect(sanitizedJudgePrompt).toContain('- Review codex/runCodex.ts:860: permission mode leak');
        expect(sanitizedJudgePrompt).toContain('- Reviewer A verified gemini/runGemini.ts:12 works');
        expect(sanitizedJudgePrompt).toContain('const model = "gpt-6.3";');

        // Round 4 P1-5: Tampering unsigned reference `bytes` in a frozen document artifact MUST fail verification!
        writeFileSync(join(docWorkdir, 'ref.md'), 'hello ref\n');
        const refFrozen = await freezeBatchArtifact({
            parentDirectory: docWorkdir,
            artifact: { kind: 'document', subject: 'Doc with ref', referenceFiles: ['ref.md'] },
            artifactsRoot,
        });
        const refArtifactPath = join(refFrozen.bundleDirectory, 'artifact.json');
        const tamperedRef = JSON.parse(readFileSync(refArtifactPath, 'utf8'));
        tamperedRef.references[0].bytes = 999_999;
        writeFileSync(refArtifactPath, JSON.stringify(tamperedRef, null, 2));
        expect(() => loadFrozenBatchArtifact(refFrozen.bundleDirectory, refFrozen.bundle.summary)).toThrow(/byte count mismatch/i);

        // Round 3 P1-5 & P2-1: Cross-kind unsigned field injection fails verification, and legacy v1 digest strips unverified diffPreview!
        const docArtifactPath = join(bigFrozen.bundleDirectory, 'artifact.json');
        const origDocJson = readFileSync(docArtifactPath, 'utf8');
        const injectedDoc = JSON.parse(origDocJson);
        injectedDoc.changedFiles = ['fake-injected.ts'];
        writeFileSync(docArtifactPath, JSON.stringify(injectedDoc, null, 2));
        expect(() => loadFrozenBatchArtifact(bigFrozen.bundleDirectory, bigFrozen.bundle.summary)).toThrow(/disallowed git fields/i);
        writeFileSync(docArtifactPath, origDocJson);

        const commitFrozen = await freezeBatchArtifact({
            parentDirectory: repo,
            artifact: { kind: 'git-commit', targetCommit: c2 },
            artifactsRoot,
        });
        const commitArtifactPath = join(commitFrozen.bundleDirectory, 'artifact.json');
        const origCommitJson = readFileSync(commitArtifactPath, 'utf8');
        const injectedCommit = JSON.parse(origCommitJson);
        injectedCommit.untrackedFiles = [{ relativePath: 'evil.ts', contentBase64: Buffer.from('x').toString('base64') }];
        writeFileSync(commitArtifactPath, JSON.stringify(injectedCommit, null, 2));
        expect(() => loadFrozenBatchArtifact(commitFrozen.bundleDirectory, commitFrozen.bundle.summary)).toThrow(/disallowed patch or document fields/i);

        // Legacy v1 git-commit bundle (no digestVersion, hash computed without diffPreview/diffStat) loads safely while stripping unauthenticated diffPreview!
        const { createHash } = await import('node:crypto');
        const legacyCommit = JSON.parse(origCommitJson);
        delete legacyCommit.digestVersion;
        legacyCommit.diffPreview = 'UNAUTHENTICATED LEGACY PREVIEW';
        legacyCommit.diffStat = 'UNAUTHENTICATED LEGACY STAT';
        legacyCommit.summary.sha256 = createHash('sha256').update(JSON.stringify({
            kind: 'git-commit',
            baseCommit: legacyCommit.summary.baseCommit ?? null,
            targetCommit: legacyCommit.summary.targetCommit,
            rubric: legacyCommit.rubric ?? null,
            changedFiles: legacyCommit.changedFiles ?? [],
        })).digest('hex');
        writeFileSync(commitArtifactPath, JSON.stringify(legacyCommit, null, 2));
        const loadedLegacy = loadFrozenBatchArtifact(commitFrozen.bundleDirectory, legacyCommit.summary);
        expect(loadedLegacy?.summary.sha256).toBe(legacyCommit.summary.sha256);
        expect(loadedLegacy?.diffPreview).toBeUndefined();
        expect(loadedLegacy?.diffStat).toBeUndefined();
    });
});
