import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readdir, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type {
    GoalWorkflowTaskProjection,
    WorkflowGoalTaskStatus,
    WorkflowRolloverCheckpointInput,
} from '@slopus/happy-wire';
import { WORKFLOW_NODE_OUTPUT_MAX_CHARS, WORKFLOW_NODE_SUMMARY_MAX_CHARS, truncateWorkflowText } from '@slopus/happy-wire';
import { discoverRoots, readCatalog, within, type CatalogRecord } from '@/modules/goalBoard/catalog';
import { parseBoard } from '@/modules/goalBoard/parser';
import { isStableTaskId } from '@/modules/goalBoard/taskIdentity';

const MAX_ROLLOVER_READ_BYTES = 2 * 1024 * 1024;
const MAX_CHECKPOINT_WRITE_BYTES = 256 * 1024;
const MAX_WATCH_DIRS = 128;
const NOFOLLOW_FLAG = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0;

// Byte-for-byte compatible with goal-first-ops/scripts/rollover.mjs
const RECORD_HASH_PREFIX_RE = /^<!-- rollover-record-hash: ([a-f0-9]{64}) -->\r?\n/;
const HEADER_META_RE = /^# [^\r\n]+\r?\n\r?\n<!-- rollover-key: ([A-Za-z0-9._-]+) -->\r?\n<!-- rollover-payload-hash: ([a-f0-9]{64}) -->\r?\n<!-- rollover-created-at: ([^\s>]+) -->\r?\n/;

function sha256(text: string): string {
    return createHash('sha256').update(text).digest('hex');
}

async function assertNotSymlinkIfExists(rootDir: string, targetPath: string) {
    if (!within(rootDir, targetPath)) {
        throw new Error(`Path escapes authorized Goal directory: ${basename(targetPath)}`);
    }
    try {
        const info = await lstat(targetPath);
        if (info.isSymbolicLink()) {
            throw new Error(`Refusing symbolic link inside Goal archive: ${basename(targetPath)}`);
        }
        return info;
    } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
        throw error;
    }
}

async function readRegularFileNoFollow(rootDir: string, filePath: string): Promise<{ content: string; size: number; mtimeMs: number }> {
    if (!within(rootDir, filePath)) {
        throw new Error(`File escapes authorized Goal directory: ${basename(filePath)}`);
    }
    const pre = await lstat(filePath);
    if (pre.isSymbolicLink() || !pre.isFile()) {
        throw new Error(`Expected regular non-symlink file inside Goal archive: ${basename(filePath)}`);
    }
    const handle = await open(filePath, constants.O_RDONLY | NOFOLLOW_FLAG);
    try {
        const info = await handle.stat();
        if (!info.isFile()) throw new Error(`Expected regular file: ${basename(filePath)}`);
        if (info.size > MAX_ROLLOVER_READ_BYTES) {
            throw new Error(`Archive file exceeds ${MAX_ROLLOVER_READ_BYTES} bytes: ${basename(filePath)}`);
        }
        const buffer = Buffer.alloc(info.size + 1);
        let bytesRead = 0;
        while (bytesRead < buffer.length) {
            const chunk = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
            if (!chunk.bytesRead) break;
            bytesRead += chunk.bytesRead;
        }
        if (bytesRead > MAX_ROLLOVER_READ_BYTES || bytesRead > info.size) {
            throw new Error(`Archive file grew while reading: ${basename(filePath)}`);
        }
        return {
            content: buffer.subarray(0, bytesRead).toString('utf8'),
            size: bytesRead,
            mtimeMs: info.mtimeMs,
        };
    } finally {
        await handle.close();
    }
}

async function readOptionalRegularFileNoFollow(rootDir: string, filePath: string): Promise<{ content: string; size: number; mtimeMs: number } | null> {
    const existing = await assertNotSymlinkIfExists(rootDir, filePath);
    if (!existing) return null;
    return readRegularFileNoFollow(rootDir, filePath);
}

/** Publish an immutable write-once record via POSIX exclusive `wx` + `link`. Never overwrites existing files. */
async function writeImmutableExclusive(rootDir: string, targetPath: string, body: string): Promise<void> {
    if (!within(rootDir, targetPath)) {
        throw new Error(`Target escapes authorized Goal directory: ${basename(targetPath)}`);
    }
    if (Buffer.byteLength(body, 'utf8') > MAX_CHECKPOINT_WRITE_BYTES) {
        throw new Error(`Checkpoint payload exceeds ${MAX_CHECKPOINT_WRITE_BYTES} bytes limit`);
    }
    const existing = await assertNotSymlinkIfExists(rootDir, targetPath);
    if (existing) {
        const err = new Error(`Checkpoint record already exists: ${basename(targetPath)}`) as NodeJS.ErrnoException;
        err.code = 'EEXIST';
        throw err;
    }
    const tempPath = `${targetPath}.${randomBytes(6).toString('hex')}.tmp`;
    const handle = await open(tempPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW_FLAG, 0o600);
    try {
        await handle.writeFile(body, 'utf8');
        await handle.sync();
        await handle.close();
        await link(tempPath, targetPath);
    } finally {
        await handle.close().catch(() => {});
        await rm(tempPath, { force: true }).catch(() => {});
    }
}

/** Fence-aware extraction of the latest `## 上下文交接沉淀` section (ignoring headings inside code fences). */
export function extractLatestRolloverSection(text: string): string | null {
    if (!text) return null;
    const lines = text.split(/\r?\n/);
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;
    let lastStart = -1;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
        if (fenceMatch) {
            const marker = fenceMatch[1];
            if (!inFence) {
                inFence = true;
                fenceChar = marker[0];
                fenceLen = marker.length;
            } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s{0,3}(`{3,}|~{3,})[ \t]*$/.test(line)) {
                inFence = false;
                fenceChar = '';
                fenceLen = 0;
            }
            continue;
        }
        if (inFence) continue;
        if (/^\s{0,3}## 上下文交接沉淀(?:$|[ \t·])/.test(line)) {
            lastStart = i;
        }
    }
    if (lastStart === -1) return null;

    inFence = false;
    fenceChar = '';
    fenceLen = 0;
    let end = lines.length;
    for (let i = lastStart + 1; i < lines.length; i++) {
        const line = lines[i];
        const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
        if (fenceMatch) {
            const marker = fenceMatch[1];
            if (!inFence) {
                inFence = true;
                fenceChar = marker[0];
                fenceLen = marker.length;
            } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s{0,3}(`{3,}|~{3,})[ \t]*$/.test(line)) {
                inFence = false;
                fenceChar = '';
                fenceLen = 0;
            }
            continue;
        }
        if (inFence) continue;
        if (/^\s{0,3}##[ \t]+/.test(line)) {
            end = i;
            break;
        }
    }
    return lines.slice(lastStart, end).join('\n').trim();
}

export function hasSubstantiveRollover(section: string | null): boolean {
    if (!section) return false;
    const lines = section.split(/\r?\n/);
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;
    let inRemaining = false;

    for (const line of lines) {
        const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
        if (fenceMatch) {
            const marker = fenceMatch[1];
            if (!inFence) {
                inFence = true;
                fenceChar = marker[0];
                fenceLen = marker.length;
            } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s{0,3}(`{3,}|~{3,})[ \t]*$/.test(line)) {
                inFence = false;
                fenceChar = '';
                fenceLen = 0;
            }
            continue;
        }
        if (inFence) continue;
        if (!inRemaining) {
            if (/^\s{0,3}### 剩余精确步骤[ \t]*$/.test(line)) {
                inRemaining = true;
            }
            continue;
        }
        if (/^\s{0,3}#{1,6}[ \t]+/.test(line)) {
            return false;
        }
        if (/^\s*1\.\s+\S/.test(line)) {
            return true;
        }
    }
    return false;
}

interface VerifiedRolloverRecord {
    key: string;
    payloadHash: string;
    recordHash: string;
    createdAt: string;
    section: string | null;
}

export function parseVerifiedRolloverRecord(content: string, sourcePath: string): VerifiedRolloverRecord {
    const hashMatch = content.match(RECORD_HASH_PREFIX_RE);
    if (!hashMatch) {
        throw new Error(`Rollover record is missing required top-of-file integrity hash: ${basename(sourcePath)}`);
    }
    const declaredRecordHash = hashMatch[1];
    const signedPayload = content.slice(hashMatch[0].length);
    if (sha256(signedPayload) !== declaredRecordHash) {
        throw new Error(`Rollover record integrity check failed (modified after creation): ${basename(sourcePath)}`);
    }
    const headerMatch = signedPayload.match(HEADER_META_RE);
    if (!headerMatch) {
        throw new Error(`Rollover record integrity metadata is malformed: ${basename(sourcePath)}`);
    }
    const [, key, payloadHash, createdAt] = headerMatch;
    const section = extractLatestRolloverSection(signedPayload.slice(headerMatch[0].length));
    return { key, payloadHash, recordHash: declaredRecordHash, createdAt, section };
}

function parseLegacyProgressMeta(content: string): { createdAt: string } {
    const createdAt = content.match(/<!-- rollover-created-at: ([^\s>]+) -->/)?.[1]
        ?? content.match(/^## 上下文交接沉淀 · (\S+)/m)?.[1]
        ?? '';
    return { createdAt };
}

interface TaskRolloverScan {
    count: number;
    latest: { sourcePath: string; section: string; createdAt: string } | null;
    rolloversDir?: string;
    integrityError?: string;
}

async function scanTaskRollovers(taskPath: string, strict: boolean): Promise<TaskRolloverScan> {
    const candidates: Array<{ sourcePath: string; section: string; createdAt: string; sortName: string }> = [];
    let verifiedRolloverCount = 0;
    let integrityError: string | undefined;
    let rolloversDirPath: string | undefined;

    const rolloversDir = join(taskPath, 'rollovers');
    let rolloversInfo: Awaited<ReturnType<typeof assertNotSymlinkIfExists>> = null;
    try {
        rolloversInfo = await assertNotSymlinkIfExists(taskPath, rolloversDir);
    } catch (error) {
        if (strict) throw error;
        integrityError = error instanceof Error ? error.message : String(error);
    }
    if (rolloversInfo) {
        if (!rolloversInfo.isDirectory() || (await realpath(rolloversDir)) !== rolloversDir) {
            const err = new Error('Rollovers directory must be a real folder inside the task archive');
            if (strict) throw err;
            integrityError = err.message;
        } else {
            rolloversDirPath = rolloversDir;
            const entries = await readdir(rolloversDir, { withFileTypes: true });
            for (const entry of entries) {
                if (!entry.name.endsWith('.md')) continue;
                const recordPath = join(rolloversDir, entry.name);
                try {
                    const record = await readRegularFileNoFollow(rolloversDir, recordPath);
                    const verified = parseVerifiedRolloverRecord(record.content, recordPath);
                    if (!verified.section) continue;
                    verifiedRolloverCount++;
                    candidates.push({
                        sourcePath: recordPath,
                        section: verified.section,
                        createdAt: verified.createdAt,
                        sortName: entry.name,
                    });
                } catch (error) {
                    if (strict) throw error;
                    integrityError = error instanceof Error ? error.message : String(error);
                }
            }
        }
    }

    const legacyProgressPath = join(taskPath, 'PROGRESS.md');
    try {
        const legacyRecord = await readOptionalRegularFileNoFollow(taskPath, legacyProgressPath);
        if (legacyRecord) {
            const section = extractLatestRolloverSection(legacyRecord.content);
            if (section) {
                const meta = parseLegacyProgressMeta(section);
                if (verifiedRolloverCount === 0) verifiedRolloverCount = 1;
                candidates.push({
                    sourcePath: legacyProgressPath,
                    section,
                    createdAt: meta.createdAt,
                    sortName: '000-legacy-progress.md',
                });
            }
        }
    } catch (error) {
        if (strict) throw error;
        integrityError = integrityError ?? (error instanceof Error ? error.message : String(error));
    }

    if (!candidates.length) {
        return { count: verifiedRolloverCount, latest: null, rolloversDir: rolloversDirPath, integrityError };
    }
    candidates.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.sortName.localeCompare(b.sortName));
    const latest = candidates[candidates.length - 1];
    return {
        count: verifiedRolloverCount,
        latest: { sourcePath: latest.sourcePath, section: latest.section, createdAt: latest.createdAt },
        rolloversDir: rolloversDirPath,
        integrityError,
    };
}

function normalizeSingleLine(value: string | undefined, fieldName: string, required: boolean): string | null {
    if (value === undefined || value === null) {
        if (required) throw new Error(`Field "${fieldName}" is required`);
        return null;
    }
    const trimmed = value.trim();
    if (!trimmed || /[\r\n]/.test(trimmed)) {
        throw new Error(`Field "${fieldName}" must be a single non-empty line`);
    }
    return trimmed;
}

function normalizeList(value: string[] | undefined, fieldName: string, required: boolean): string[] {
    if (value === undefined) {
        if (required) throw new Error(`Field "${fieldName}" must be a non-empty string array`);
        return [];
    }
    const items = value.map(item => {
        const clean = item.trim().replace(/\r\n|\r|\n/g, ' ');
        if (!clean) throw new Error(`Field "${fieldName}" contains an empty entry`);
        return clean;
    });
    if (required && items.length === 0) {
        throw new Error(`Field "${fieldName}" must contain at least one item`);
    }
    return items;
}

interface NormalizedRolloverPayload {
    reason: string;
    branch: string | null;
    nextModel: string | null;
    authorizationRef: string | null;
    completed: string[];
    artifacts: string[];
    pitfalls: string[];
    remaining: string[];
}

function formatCheckpointDocument(
    taskTitle: string,
    input: NormalizedRolloverPayload,
    isoTime: string,
    rolloverKey: string,
    payloadHash: string,
): string {
    const bodyLines = [
        `<!-- rollover-created-at: ${isoTime} -->`,
        `## 上下文交接沉淀 · ${isoTime}`,
        '',
        `- 触发原因：${input.reason}`,
    ];
    if (input.branch) bodyLines.push(`- 关联分支 / 工作区：${input.branch}`);
    if (input.nextModel) bodyLines.push(`- 建议接手模型 / 角色：${input.nextModel}`);
    if (input.authorizationRef) bodyLines.push(`- 原授权边界（未扩大）：${input.authorizationRef}`);
    bodyLines.push('');

    if (input.completed.length) {
        bodyLines.push('### 已验证进展', ...input.completed.map(item => `- ${item}`), '');
    }
    if (input.artifacts.length) {
        bodyLines.push('### 已改动文件 / 产物', ...input.artifacts.map(item => `- ${item}`), '');
    }
    if (input.pitfalls.length) {
        bodyLines.push('### 踩坑禁令（接手请勿重犯）', ...input.pitfalls.map(item => `- ${item}`), '');
    }
    bodyLines.push('### 剩余精确步骤', ...input.remaining.map((item, idx) => `${idx + 1}. ${item}`), '');

    const signedPayload = [
        `# ${taskTitle} · 上下文交接沉淀`,
        '',
        `<!-- rollover-key: ${rolloverKey} -->`,
        `<!-- rollover-payload-hash: ${payloadHash} -->`,
        `${bodyLines.join('\n').trimEnd()}`,
        '',
    ].join('\n');
    const recordHash = sha256(signedPayload);
    return `<!-- rollover-record-hash: ${recordHash} -->\n${signedPayload}`;
}

function buildContinuationBrief(input: {
    featureRoot: string;
    taskId: string;
    taskTitle: string;
    taskPath: string;
    taskStatus: WorkflowGoalTaskStatus;
    latest: { sourcePath: string; section: string } | null;
    hasPrompt: boolean;
}): {
    readyForContinuation: boolean;
    missingRequirements: string[];
    continuationBrief: string | null;
} {
    const latestRollover = input.latest?.section ?? null;
    const substantiveRollover = hasSubstantiveRollover(latestRollover);
    const missingRequirements: string[] = [];
    if (!isStableTaskId(input.taskId)) missingRequirements.push('missing_stable_task_id');
    if (!input.hasPrompt) missingRequirements.push('missing_or_empty_prompt');
    if (!substantiveRollover) missingRequirements.push('missing_substantive_rollover_checkpoint');

    if (missingRequirements.length > 0 || !input.latest) {
        return {
            readyForContinuation: false,
            missingRequirements,
            continuationBrief: null,
        };
    }

    const lines = [
        `请接续完成 Goal First 任务 [${input.taskId}] ${input.taskTitle}。`,
        '先只读定位并核对权威档案（不要猜测未记录的上下文；本接力仅沿用原任务既有授权范围，不自动扩大执行或发布授权）：',
        `- Feature 目录：${input.featureRoot}`,
        `- 任务目录：${input.taskPath}`,
        `- 任务入口：${join(input.taskPath, 'index.md')}`,
        `- 完整契约（接手必读）：${join(input.taskPath, 'PROMPT.md')}`,
        `- 最新交接沉淀文件：${input.latest.sourcePath}`,
        `- 当前唯一状态：${input.taskStatus}（接手前请先核对既有授权与前置条件）`,
        '',
        '最近一次上下文交接沉淀摘要：',
        input.latest.section,
        '',
        '核对原授权与完整 PROMPT.md 仍适用后，从上述「剩余精确步骤」继续推进；若涉及新增范围、合并 PR 或发布上线，须先单独取得用户确认。',
    ];
    return {
        readyForContinuation: true,
        missingRequirements,
        continuationBrief: lines.join('\n'),
    };
}

function buildTaskNodeOutput(input: {
    taskId: string;
    taskPath: string;
    status: WorkflowGoalTaskStatus;
    goal?: string;
    nextStep?: string;
    latestRolloverSection: string | null;
    latestCheckpointPath: string | null;
}): string | undefined {
    const parts: string[] = [];
    parts.push(`任务标识：${input.taskId} · 磁盘状态：${input.status}`);
    parts.push(`档案路径：${input.taskPath}`);
    if (input.goal) parts.push(`目标：${input.goal}`);
    if (input.nextStep) parts.push(`下一步：${input.nextStep}`);
    if (input.latestCheckpointPath) parts.push(`最新文件记忆：${basename(input.latestCheckpointPath)}`);
    if (input.latestRolloverSection) {
        parts.push('', input.latestRolloverSection);
    }
    return truncateWorkflowText(parts.join('\n'), WORKFLOW_NODE_OUTPUT_MAX_CHARS);
}

export interface GoalWorkflowFeatureTask extends GoalWorkflowTaskProjection {
    taskPath: string;
    hasPrompt: boolean;
    hasSubstantiveRollover: boolean;
    latestCheckpointPath: string | null;
}

export interface GoalWorkflowFeatureSnapshot {
    featurePath: string;
    projectTitle?: string;
    featureTitle?: string;
    tasks: GoalWorkflowFeatureTask[];
    watchDirectories: string[];
}

export interface GoalWorkflowCheckpointResult {
    taskId: string;
    taskTitle: string;
    taskStatus: WorkflowGoalTaskStatus;
    checkpointPath: string;
    rolloverKey: string;
    replayed: boolean;
    rolloverCount: number;
    readyForContinuation: boolean;
    missingRequirements: string[];
    brief: string | null;
    nodeOutput?: string;
}

export interface GoalWorkflowBriefResult {
    taskId: string;
    taskTitle: string;
    taskStatus: WorkflowGoalTaskStatus;
    checkpointPath: string | null;
    rolloverCount: number;
    readyForContinuation: boolean;
    missingRequirements: string[];
    brief: string | null;
    nodeOutput?: string;
}

export interface WorkflowGoalBridge {
    readFeature(input: { featurePath: string; workingDirectory?: string; homeDirectory?: string }): Promise<GoalWorkflowFeatureSnapshot>;
    writeCheckpoint(input: {
        featurePath: string;
        taskId: string;
        checkpoint: WorkflowRolloverCheckpointInput;
        workingDirectory?: string;
        homeDirectory?: string;
        nowIso?: string;
    }): Promise<GoalWorkflowCheckpointResult>;
    readBrief(input: {
        featurePath: string;
        taskId: string;
        workingDirectory?: string;
        homeDirectory?: string;
    }): Promise<GoalWorkflowBriefResult>;
}

async function resolveAuthorizedCatalogEntry(input: {
    featurePath: string;
    workingDirectory?: string;
    homeDirectory?: string;
}): Promise<CatalogRecord> {
    if (!input.featurePath || input.featurePath.length > 2_048) {
        throw new Error('A valid featurePath is required');
    }
    const candidatePath = await realpath(input.featurePath).catch(() => {
        throw new Error(`Goal feature path does not exist: ${input.featurePath}`);
    });
    const roots = await discoverRoots(input.workingDirectory ?? process.cwd(), input.homeDirectory);
    const catalog = await readCatalog(roots);
    const entry = catalog.find(item => item.featurePath === candidatePath);
    if (!entry) {
        throw new Error('Goal featurePath is outside the authorized goal-first-ops catalog');
    }
    return entry;
}

async function verifyFeatureCoreFiles(featureRoot: string): Promise<void> {
    await readRegularFileNoFollow(featureRoot, join(featureRoot, 'index.md'));
    await readRegularFileNoFollow(featureRoot, join(featureRoot, 'problem.md'));
}

export function createWorkflowGoalBridge(defaults?: { homeDirectory?: string }): WorkflowGoalBridge {
    return {
        async readFeature(input): Promise<GoalWorkflowFeatureSnapshot> {
            const entry = await resolveAuthorizedCatalogEntry({
                featurePath: input.featurePath,
                workingDirectory: input.workingDirectory,
                homeDirectory: input.homeDirectory ?? defaults?.homeDirectory,
            });
            const parsed = await parseBoard(entry, { featureOnly: true });
            const watchDirs = new Set<string>(parsed.watchDirectories);
            const tasks: GoalWorkflowFeatureTask[] = [];

            for (const task of parsed.snapshot.tasks) {
                const taskPath = dirname(task.indexPath);
                if (!within(entry.featurePath, taskPath) || (await realpath(taskPath).catch(() => '')) !== taskPath) {
                    continue;
                }
                const promptRecord = await readOptionalRegularFileNoFollow(taskPath, join(taskPath, 'PROMPT.md')).catch(() => null);
                const hasPrompt = Boolean(promptRecord && promptRecord.content.trim().length > 0);
                const rollovers = await scanTaskRollovers(taskPath, false);
                if (rollovers.rolloversDir) watchDirs.add(rollovers.rolloversDir);

                const rawSummary = task.nextStep || task.progress || task.goal;
                const summary = truncateWorkflowText(rawSummary, WORKFLOW_NODE_SUMMARY_MAX_CHARS);
                const output = buildTaskNodeOutput({
                    taskId: task.id,
                    taskPath,
                    status: task.status,
                    goal: task.goal,
                    nextStep: task.nextStep,
                    latestRolloverSection: rollovers.latest?.section ?? null,
                    latestCheckpointPath: rollovers.latest?.sourcePath ?? null,
                });

                tasks.push({
                    taskId: task.id,
                    taskPath,
                    title: task.title,
                    status: task.status,
                    summary,
                    output,
                    rolloverCount: rollovers.count,
                    hasPrompt,
                    hasSubstantiveRollover: hasSubstantiveRollover(rollovers.latest?.section ?? null),
                    latestCheckpointPath: rollovers.latest?.sourcePath ?? null,
                    ...(rollovers.integrityError ? { error: `文件记忆完整性异常：${rollovers.integrityError}` } : {}),
                });
            }

            return {
                featurePath: entry.featurePath,
                projectTitle: entry.projectTitle,
                featureTitle: entry.title,
                tasks,
                watchDirectories: [...watchDirs].slice(0, MAX_WATCH_DIRS),
            };
        },

        async writeCheckpoint(input): Promise<GoalWorkflowCheckpointResult> {
            const entry = await resolveAuthorizedCatalogEntry({
                featurePath: input.featurePath,
                workingDirectory: input.workingDirectory,
                homeDirectory: input.homeDirectory ?? defaults?.homeDirectory,
            });
            await verifyFeatureCoreFiles(entry.featurePath);

            const parsed = await parseBoard(entry, { featureOnly: true });
            const matches = parsed.snapshot.tasks.filter(t => t.id === input.taskId);
            if (matches.length !== 1) {
                throw new Error(`Expected exactly one active task matching "${input.taskId}", found ${matches.length}`);
            }
            const task = matches[0];
            if (!isStableTaskId(task.id)) {
                throw new Error('Task must have a stable GFT-xxxxxxxx task_id before writing a rollover checkpoint');
            }
            const taskPath = dirname(task.indexPath);
            if (!within(entry.featurePath, taskPath) || (await realpath(taskPath)) !== taskPath) {
                throw new Error('Task directory escapes authorized feature root');
            }

            const normalized: NormalizedRolloverPayload = {
                reason: normalizeSingleLine(input.checkpoint.reason, 'reason', true)!,
                branch: normalizeSingleLine(input.checkpoint.branch, 'branch', false),
                nextModel: normalizeSingleLine(input.checkpoint.nextModel, 'nextModel', false),
                authorizationRef: normalizeSingleLine(input.checkpoint.authorizationRef, 'authorizationRef', false),
                completed: normalizeList(input.checkpoint.completed, 'completed', false),
                artifacts: normalizeList(input.checkpoint.artifacts, 'artifacts', false),
                pitfalls: normalizeList(input.checkpoint.pitfalls, 'pitfalls', false),
                remaining: normalizeList(input.checkpoint.remaining, 'remaining', true),
            };
            const payloadHash = sha256(JSON.stringify(normalized));
            const rawCheckpointId = input.checkpoint.checkpointId?.trim();
            if (rawCheckpointId !== undefined && rawCheckpointId !== '') {
                if (!/^[A-Za-z0-9._-]{1,128}$/.test(rawCheckpointId) || /^\.+$/.test(rawCheckpointId)) {
                    throw new Error('Field "checkpointId" must be 1-128 safe filename characters');
                }
            }
            const rolloverKey = rawCheckpointId || payloadHash.slice(0, 24);
            const isoTime = input.nowIso ?? new Date().toISOString();
            const document = formatCheckpointDocument(task.title, normalized, isoTime, rolloverKey, payloadHash);
            if (Buffer.byteLength(document, 'utf8') > MAX_CHECKPOINT_WRITE_BYTES) {
                throw new Error(`Checkpoint payload exceeds ${MAX_CHECKPOINT_WRITE_BYTES} bytes limit`);
            }

            const rolloversDir = join(taskPath, 'rollovers');
            let dirInfo = await assertNotSymlinkIfExists(taskPath, rolloversDir);
            if (!dirInfo) {
                await mkdir(rolloversDir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
                    if (error.code !== 'EEXIST') throw error;
                });
                dirInfo = await assertNotSymlinkIfExists(taskPath, rolloversDir);
            }
            if (!dirInfo || !dirInfo.isDirectory() || (await realpath(rolloversDir)) !== rolloversDir) {
                throw new Error('Rollovers path must be a real directory inside the task archive');
            }

            const recordPath = join(rolloversDir, `${rolloverKey}.md`);
            let replayed = false;
            let finalSection = extractLatestRolloverSection(document);
            try {
                await writeImmutableExclusive(rolloversDir, recordPath, document);
            } catch (error) {
                if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') {
                    const existing = await readRegularFileNoFollow(rolloversDir, recordPath);
                    const verified = parseVerifiedRolloverRecord(existing.content, recordPath);
                    if (verified.key !== rolloverKey || verified.payloadHash !== payloadHash) {
                        throw new Error(`checkpointId "${rolloverKey}" was already used with different checkpoint payload; choose a new checkpointId`);
                    }
                    replayed = true;
                    finalSection = verified.section;
                } else {
                    throw error;
                }
            }

            const promptRecord = await readOptionalRegularFileNoFollow(taskPath, join(taskPath, 'PROMPT.md'));
            const hasPrompt = Boolean(promptRecord && promptRecord.content.trim().length > 0);
            const briefResult = buildContinuationBrief({
                featureRoot: entry.featurePath,
                taskId: task.id,
                taskTitle: task.title,
                taskPath,
                taskStatus: task.status,
                latest: finalSection ? { sourcePath: recordPath, section: finalSection } : null,
                hasPrompt,
            });
            const rollovers = await scanTaskRollovers(taskPath, false);

            return {
                taskId: task.id,
                taskTitle: task.title,
                taskStatus: task.status,
                checkpointPath: recordPath,
                rolloverKey,
                replayed,
                rolloverCount: rollovers.count,
                readyForContinuation: briefResult.readyForContinuation,
                missingRequirements: briefResult.missingRequirements,
                brief: briefResult.continuationBrief,
                nodeOutput: buildTaskNodeOutput({
                    taskId: task.id,
                    taskPath,
                    status: task.status,
                    goal: task.goal,
                    nextStep: task.nextStep,
                    latestRolloverSection: finalSection,
                    latestCheckpointPath: recordPath,
                }),
            };
        },

        async readBrief(input): Promise<GoalWorkflowBriefResult> {
            const entry = await resolveAuthorizedCatalogEntry({
                featurePath: input.featurePath,
                workingDirectory: input.workingDirectory,
                homeDirectory: input.homeDirectory ?? defaults?.homeDirectory,
            });
            await verifyFeatureCoreFiles(entry.featurePath);

            const parsed = await parseBoard(entry, { featureOnly: true });
            const matches = parsed.snapshot.tasks.filter(t => t.id === input.taskId);
            if (matches.length !== 1) {
                throw new Error(`Expected exactly one active task matching "${input.taskId}", found ${matches.length}`);
            }
            const task = matches[0];
            const taskPath = dirname(task.indexPath);
            if (!within(entry.featurePath, taskPath) || (await realpath(taskPath)) !== taskPath) {
                throw new Error('Task directory escapes authorized feature root');
            }
            const promptRecord = await readOptionalRegularFileNoFollow(taskPath, join(taskPath, 'PROMPT.md'));
            const hasPrompt = Boolean(promptRecord && promptRecord.content.trim().length > 0);
            const rollovers = await scanTaskRollovers(taskPath, true);
            const briefResult = buildContinuationBrief({
                featureRoot: entry.featurePath,
                taskId: task.id,
                taskTitle: task.title,
                taskPath,
                taskStatus: task.status,
                latest: rollovers.latest ? { sourcePath: rollovers.latest.sourcePath, section: rollovers.latest.section } : null,
                hasPrompt,
            });

            return {
                taskId: task.id,
                taskTitle: task.title,
                taskStatus: task.status,
                checkpointPath: rollovers.latest?.sourcePath ?? null,
                rolloverCount: rollovers.count,
                readyForContinuation: briefResult.readyForContinuation,
                missingRequirements: briefResult.missingRequirements,
                brief: briefResult.continuationBrief,
                nodeOutput: buildTaskNodeOutput({
                    taskId: task.id,
                    taskPath,
                    status: task.status,
                    goal: task.goal,
                    nextStep: task.nextStep,
                    latestRolloverSection: rollovers.latest?.section ?? null,
                    latestCheckpointPath: rollovers.latest?.sourcePath ?? null,
                }),
            };
        },
    };
}
