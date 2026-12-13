import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DelegatedDiffStats } from '@slopus/happy-wire';

const execFileAsync = promisify(execFile);

export const BLOAT_SINGLE_FILE_NET_GROWTH_THRESHOLD = 500;
export const BLOAT_TEST_INSERTIONS_THRESHOLD = 800;
export const BLOAT_TEST_TO_CODE_RATIO = 3;
export const BLOAT_CONSECUTIVE_GROWTH_RATIO = 2;
export const BLOAT_CONSECUTIVE_INSERTIONS_FLOOR = 400;

const TEST_PATH_PATTERN = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[^./]+$/i;
const SAFE_COMMIT_PATTERN = /^[a-f0-9]{7,64}$/;

export function isTestFilePath(filePath: string): boolean {
    return TEST_PATH_PATTERN.test(filePath.replace(/\\/g, '/'));
}

export function parseGitNumstat(numstatOutput: string, previousInsertions?: number): DelegatedDiffStats | undefined {
    const lines = numstatOutput.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length === 0) return undefined;

    let filesChanged = 0;
    let insertions = 0;
    let deletions = 0;
    let maxSingleFileNetGrowth: number | undefined;
    let maxGrowthFile: string | undefined;
    let testInsertions = 0;
    let nonTestInsertions = 0;

    for (const line of lines) {
        const parts = line.split('\t');
        if (parts.length < 3) continue;
        const [rawIns, rawDel, ...pathParts] = parts;
        const filePath = pathParts.join('\t').trim();
        if (!filePath) continue;
        filesChanged += 1;
        if (rawIns === '-' || rawDel === '-') continue;
        const ins = Number.parseInt(rawIns, 10);
        const del = Number.parseInt(rawDel, 10);
        if (!Number.isFinite(ins) || !Number.isFinite(del) || ins < 0 || del < 0) continue;
        insertions += ins;
        deletions += del;
        const net = ins - del;
        if (maxSingleFileNetGrowth === undefined || net > maxSingleFileNetGrowth) {
            maxSingleFileNetGrowth = net;
            maxGrowthFile = filePath;
        }
        if (isTestFilePath(filePath)) testInsertions += ins;
        else nonTestInsertions += ins;
    }

    if (filesChanged === 0) return undefined;

    const warnings: string[] = [];
    if (maxSingleFileNetGrowth !== undefined && maxSingleFileNetGrowth > BLOAT_SINGLE_FILE_NET_GROWTH_THRESHOLD) {
        warnings.push(`single file ${maxGrowthFile ?? 'diff'} grew by +${maxSingleFileNetGrowth} net lines (>${BLOAT_SINGLE_FILE_NET_GROWTH_THRESHOLD})`);
    }
    if (
        testInsertions > BLOAT_TEST_INSERTIONS_THRESHOLD
        && testInsertions > Math.max(1, nonTestInsertions) * BLOAT_TEST_TO_CODE_RATIO
    ) {
        warnings.push(`test additions (+${testInsertions}) exceed ${BLOAT_TEST_TO_CODE_RATIO}x code additions (+${nonTestInsertions})`);
    }
    if (
        previousInsertions !== undefined
        && previousInsertions > 0
        && insertions > BLOAT_CONSECUTIVE_INSERTIONS_FLOOR
        && insertions > previousInsertions * BLOAT_CONSECUTIVE_GROWTH_RATIO
    ) {
        warnings.push(`additions spiked >${BLOAT_CONSECUTIVE_GROWTH_RATIO}x vs previous round (+${previousInsertions} → +${insertions})`);
    }

    return {
        filesChanged,
        insertions,
        deletions,
        ...(maxSingleFileNetGrowth !== undefined ? { maxSingleFileNetGrowth } : {}),
        testInsertions,
        nonTestInsertions,
        ...(warnings.length > 0 ? { bloatWarning: warnings.join('; ').slice(0, 400) } : {}),
    };
}

/**
 * Best-effort read-only Git diff stat collector. Returns undefined cleanly in non-Git
 * folders, clean worktrees, or on git timeout so task settlement is never disrupted.
 */
export async function collectDelegatedDiffStats(options: {
    directory: string;
    baseCommit?: string;
    previousInsertions?: number;
    timeoutMs?: number;
}): Promise<DelegatedDiffStats | undefined> {
    const ref = options.baseCommit && SAFE_COMMIT_PATTERN.test(options.baseCommit)
        ? options.baseCommit
        : 'HEAD';
    try {
        const { stdout } = await execFileAsync('git', ['-C', options.directory, 'diff', '--numstat', ref], {
            timeout: options.timeoutMs ?? 5_000,
            maxBuffer: 2 * 1024 * 1024,
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        });
        return parseGitNumstat(stdout, options.previousInsertions);
    } catch {
        return undefined;
    }
}
