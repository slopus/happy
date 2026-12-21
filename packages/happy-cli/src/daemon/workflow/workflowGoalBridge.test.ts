import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkflowGoalBridge, parseVerifiedRolloverRecord } from './workflowGoalBridge';

async function setupGoalArchive(homeDir: string): Promise<{ featurePath: string; task1Path: string; task2Path: string }> {
    const projectDir = join(homeDir, '.agents', 'skills', 'goal-first-ops', 'projects', 'demo-proj');
    const featurePath = join(projectDir, 'features', 'big-refactor');
    const task1Path = join(featurePath, 'tasks', '01-后端协议');
    const task2Path = join(featurePath, 'tasks', '02-前端联调');

    await mkdir(task1Path, { recursive: true });
    await mkdir(task2Path, { recursive: true });

    await writeFile(join(projectDir, 'index.md'), '# Demo Project\n\n目标演示项目。\n', 'utf8');
    await writeFile(join(featurePath, 'index.md'), '# 大需求重构\n\n- [01 · 后端协议](tasks/01-后端协议/index.md)\n- [02 · 前端联调](tasks/02-前端联调/index.md)\n', 'utf8');
    await writeFile(join(featurePath, 'problem.md'), '# 问题确认\n\n将大需求按 GFT 任务拆解并通过文件记忆接力。\n', 'utf8');

    await writeFile(
        join(task1Path, 'index.md'),
        '---\ntask_id: GFT-aaa11111\nstatus: running\n---\n# 01 · 后端协议\n\n目标：落地核心协议。\n下一步：补齐单测\n',
        'utf8',
    );
    await writeFile(join(task1Path, 'PROMPT.md'), '# 01 · 后端协议\n\n独立工程路径与验收标准。\n', 'utf8');

    await writeFile(
        join(task2Path, 'index.md'),
        '---\ntask_id: GFT-bbb22222\nstatus: pending\n---\n# 02 · 前端联调\n\n目标：完成联调验收。\n',
        'utf8',
    );
    await writeFile(join(task2Path, 'PROMPT.md'), '# 02 · 前端联调\n\n联调契约。\n', 'utf8');

    return { featurePath, task1Path, task2Path };
}

describe('workflowGoalBridge', () => {
    let dir: string;

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'paws-wf-goal-bridge-'));
    });

    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
    });

    it('reads authorized goal-first-ops feature, writes SHA-256 signed immutable rollover checkpoint, replays idempotently, and reads continuation brief', async () => {
        const homeDir = join(dir, 'home');
        const { featurePath, task1Path } = await setupGoalArchive(homeDir);
        const bridge = createWorkflowGoalBridge({ homeDirectory: homeDir });

        const initial = await bridge.readFeature({ featurePath, workingDirectory: dir });
        expect(initial.projectTitle).toBe('Demo Project');
        expect(initial.featureTitle).toBe('大需求重构');
        expect(initial.tasks.map(t => [t.taskId, t.status, t.rolloverCount])).toEqual([
            ['GFT-aaa11111', 'running', 0],
            ['GFT-bbb22222', 'pending', 0],
        ]);

        const originalIndex = await readFile(join(task1Path, 'index.md'), 'utf8');

        // Write immutable checkpoint
        const written = await bridge.writeCheckpoint({
            featurePath,
            taskId: 'GFT-aaa11111',
            workingDirectory: dir,
            nowIso: '2026-12-22T04:00:00.000Z',
            checkpoint: {
                reason: '上下文接近上限，准备换干净会话收尾',
                branch: 'phase2-goal-workflow',
                completed: ['完成协议扩展'],
                artifacts: ['packages/happy-wire/src/workflowRun.ts'],
                pitfalls: ['绝不改写 index.md 或 status'],
                remaining: ['补齐单测并跑通 CI'],
                checkpointId: 'cp-01',
            },
        });
        expect(written.replayed).toBe(false);
        expect(written.rolloverKey).toBe('cp-01');
        expect(written.rolloverCount).toBe(1);
        expect(written.readyForContinuation).toBe(true);
        expect(written.brief).toContain('GFT-aaa11111');
        expect(written.brief).toContain('补齐单测并跑通 CI');

        // Security invariant: index.md MUST NOT be touched
        expect(await readFile(join(task1Path, 'index.md'), 'utf8')).toBe(originalIndex);

        // Verify top-of-file SHA-256 record integrity compatible with goal-first-ops/scripts/rollover.mjs
        const rawRecord = await readFile(written.checkpointPath, 'utf8');
        const verified = parseVerifiedRolloverRecord(rawRecord, written.checkpointPath);
        expect(verified.key).toBe('cp-01');
        expect(verified.section).toContain('### 剩余精确步骤');

        // Idempotent replay with exact same payload & checkpointId succeeds cleanly
        const replayed = await bridge.writeCheckpoint({
            featurePath,
            taskId: 'GFT-aaa11111',
            workingDirectory: dir,
            checkpoint: {
                reason: '上下文接近上限，准备换干净会话收尾',
                branch: 'phase2-goal-workflow',
                completed: ['完成协议扩展'],
                artifacts: ['packages/happy-wire/src/workflowRun.ts'],
                pitfalls: ['绝不改写 index.md 或 status'],
                remaining: ['补齐单测并跑通 CI'],
                checkpointId: 'cp-01',
            },
        });
        expect(replayed.replayed).toBe(true);

        // Conflicting payload with reused checkpointId fails closed
        await expect(bridge.writeCheckpoint({
            featurePath,
            taskId: 'GFT-aaa11111',
            workingDirectory: dir,
            checkpoint: {
                reason: '不同原因覆盖同一 checkpointId',
                remaining: ['另一个步骤'],
                checkpointId: 'cp-01',
            },
        })).rejects.toThrow(/already used with different checkpoint payload/);

        // Read brief back from disk
        const brief = await bridge.readBrief({
            featurePath,
            taskId: 'GFT-aaa11111',
            workingDirectory: dir,
        });
        expect(brief.readyForContinuation).toBe(true);
        expect(brief.rolloverCount).toBe(1);
        expect(brief.brief).toContain('cp-01.md');
    });

    it('rejects unauthorized featurePath outside catalog, tampered rollover hash, and symlinked rollovers directory', async () => {
        const homeDir = join(dir, 'home');
        const { featurePath, task1Path, task2Path } = await setupGoalArchive(homeDir);
        const bridge = createWorkflowGoalBridge({ homeDirectory: homeDir });

        // 1. Unauthorized path outside goal-first-ops catalog
        const rogueDir = join(dir, 'rogue-feature');
        await mkdir(rogueDir, { recursive: true });
        await writeFile(join(rogueDir, 'index.md'), '# Rogue\n', 'utf8');
        await writeFile(join(rogueDir, 'problem.md'), '# Rogue\n', 'utf8');
        await expect(bridge.readFeature({ featurePath: rogueDir, workingDirectory: dir }))
            .rejects.toThrow(/outside the authorized goal-first-ops catalog/);

        // 2. Tampered rollover file fails closed on readBrief
        const written = await bridge.writeCheckpoint({
            featurePath,
            taskId: 'GFT-aaa11111',
            workingDirectory: dir,
            checkpoint: {
                reason: '第一轮交接',
                remaining: ['继续完成验收'],
                checkpointId: 'tamper-test',
            },
        });
        const original = await readFile(written.checkpointPath, 'utf8');
        await writeFile(written.checkpointPath, original.replace('继续完成验收', '伪造已上线'), 'utf8');
        await expect(bridge.readBrief({ featurePath, taskId: 'GFT-aaa11111', workingDirectory: dir }))
            .rejects.toThrow(/integrity check failed/);

        // 3. Symlinked rollovers directory is rejected on writeCheckpoint
        const outsideTarget = join(dir, 'outside-rollovers');
        await mkdir(outsideTarget, { recursive: true });
        await symlink(outsideTarget, join(task2Path, 'rollovers'));
        await expect(bridge.writeCheckpoint({
            featurePath,
            taskId: 'GFT-bbb22222',
            workingDirectory: dir,
            checkpoint: {
                reason: '尝试穿透软链',
                remaining: ['step 1'],
            },
        })).rejects.toThrow(/symbolic link/);
    });
});
