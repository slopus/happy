import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    COUNCIL_NODE_IDS,
    GOAL_NODE_IDS,
    goalTaskNodeId,
    HANDOFF_NODE_IDS,
    WORKFLOW_MCP_BRIEF_MAX_CHARS,
    WorkflowMcpResponseSchema,
    type DelegatedTask,
    type DelegationBatch,
    type WorkflowRunV1,
} from '@slopus/happy-wire';
import { createWorkflowGoalBridge } from './workflowGoalBridge';
import {
    createWorkflowControlHandler,
    createWorkflowCoordinator,
    workflowSessionControlProof,
} from './workflowService';

describe('workflowService', () => {
    let dir: string;

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'paws-workflow-test-'));
    });

    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
    });

    it('authenticates HMAC control proofs and rejects ineligible or child callers', async () => {
        const token = 'daemon-token-secret';
        const encKey = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
        const handle = vi.fn(async () => ({ success: true }));

        const handler = createWorkflowControlHandler({
            token,
            resolveSessionAuth: sessionId => {
                if (sessionId === 'child-session') {
                    return { encryptionKey: encKey, encryptionVariant: 'dataKey', ineligible: true };
                }
                if (sessionId === 'parent-session') {
                    return { encryptionKey: encKey, encryptionVariant: 'dataKey', ineligible: false };
                }
                return null;
            },
            handle,
        });

        const proof = workflowSessionControlProof({
            token,
            sessionId: 'parent-session',
            encryptionVariant: 'dataKey',
            sessionEncryptionKey: encKey,
        });
        expect(proof).toMatch(/^[a-f0-9]{64}$/);

        const unauth = await handler(undefined, { action: 'status', sessionId: 'parent-session' });
        expect(unauth.status).toBe(401);

        const childProof = workflowSessionControlProof({
            token,
            sessionId: 'child-session',
            encryptionVariant: 'dataKey',
            sessionEncryptionKey: encKey,
        });
        const childDenied = await handler(`PawsWorkflow ${childProof}`, { action: 'status', sessionId: 'child-session' });
        expect(childDenied.status).toBe(401);

        const ok = await handler(`PawsWorkflow ${proof}`, { action: 'status', sessionId: 'parent-session' });
        expect(ok.status).toBe(200);
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('runs full handoff lifecycle: start -> bound task auto-update -> gate -> revise -> approve -> final confirm', async () => {
        const published: WorkflowRunV1[] = [];
        const delivered: Array<{ sessionId: string; localId: string; text: string; displayText: string }> = [];
        const pushed: string[] = [];
        let clock = 1_000;

        const stateFilePath = join(dir, 'state.json');
        const coordinator = createWorkflowCoordinator({
            stateFilePath,
            now: () => (clock += 100),
            resolveSessionFlavor: () => 'antigravity',
            publishWorkflowRun: async (_sessionId, run) => { published.push(run); },
            deliverSessionMessage: async msg => { delivered.push(msg); return true; },
            onGateWaitingPush: ({ node }) => { pushed.push(node.id); },
        });
        await coordinator.load();

        // 1. Start workflow and bind peer_review task
        const started = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-1',
            mode: 'handoff',
            title: '优化下单链路',
            initialSummary: '已整理 3 项痛点与初稿',
            peerTaskId: 'task-codex-review-1',
        });
        expect(started.success).toBe(true);
        expect(started.run?.nodes).toHaveLength(7);
        expect(started.run?.nodes[1].delegatedTaskId).toBe('task-codex-review-1');

        // 2. Delegated peer review completes -> node auto-updates without polling
        const mockTask = {
            id: 'task-codex-review-1',
            parentSessionId: 'sess-1',
            status: 'completed',
            result: { text: '抓出 2 个 P1 风险：优惠券漂移 + 弱网重复提交\n详细分析如下...' },
        } as unknown as DelegatedTask;

        await coordinator.onDelegatedTaskEvent({
            task: mockTask,
            version: 1,
            status: 'completed',
            resultText: '抓出 2 个 P1 风险：优惠券漂移 + 弱网重复提交\n详细分析如下...',
        });

        const afterPeer = coordinator.getRun('sess-1')!;
        expect(afterPeer.nodes[1].status).toBe('done');
        expect(afterPeer.nodes[1].summary).toContain('抓出 2 个 P1 风险');
        expect(afterPeer.nodes[1].output).toContain('详细分析如下');

        // 3. Gemini updates final plan and pauses at human gate
        await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-1',
            nodeId: HANDOFF_NODE_IDS.MASTER_FINAL,
            status: 'done',
            summary: '已吸收 2 个 P1 修正，输出终稿 v1',
            output: '完整终稿方案 v1',
        });

        const gated = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-1',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '请拍板终稿方案',
        });
        expect(gated.success).toBe(true);
        expect(gated.run?.status).toBe('awaiting-human');
        expect(pushed).toEqual([HANDOFF_NODE_IDS.GATE_PLAN]);

        // 4. Security check: agent CANNOT bypass or self-approve the active human gate
        const selfApprove = await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-1',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            status: 'done',
        });
        expect(selfApprove.success).toBe(false);

        const selfComplete = await coordinator.handleMcp({
            action: 'complete',
            sessionId: 'sess-1',
            status: 'completed',
        });
        expect(selfComplete.success).toBe(false);

        const gateId1 = gated.run!.nodes[3].gate!.gateId;

        // 5. Human clicks Revise (round 1 -> round 2)
        const revised = await coordinator.resolveGate({
            sessionId: 'sess-1',
            runId: gated.run!.runId,
            gateId: gateId1,
            decision: 'revise',
            note: '加上库存不足回滚提示',
        });
        expect(revised.success).toBe(true);
        expect(revised.wokeSession).toBe(true);
        expect(revised.run?.round).toBe(2);
        expect(revised.run?.nodes[1].status).toBe('running');
        expect(delivered.at(-1)?.text).toContain('加上库存不足回滚提示');

        // 6. Round 2 gate activated -> another revise must be blocked by maxRounds=2 hard cap
        const gated2 = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-1',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '请拍板第 2 轮终稿方案',
        });
        const gateId2 = gated2.run!.nodes[3].gate!.gateId;
        const blockedRevise = await coordinator.resolveGate({
            sessionId: 'sess-1',
            runId: gated2.run!.runId,
            gateId: gateId2,
            decision: 'revise',
        });
        expect(blockedRevise.success).toBe(false);
        expect(blockedRevise.error).toContain('2/2');

        // 7. Human approves plan -> advances to dev_relay and wakes parent
        const approved = await coordinator.resolveGate({
            sessionId: 'sess-1',
            runId: gated2.run!.runId,
            gateId: gateId2,
            decision: 'approve',
            note: '可以开干',
        });
        expect(approved.success).toBe(true);
        expect(approved.wokeSession).toBe(true);
        expect(approved.run?.nodes[3].status).toBe('done');
        expect(approved.run?.nodes[4].status).toBe('running');

        // 8. Code review verdict auto-propagates and final gate completes cleanly
        await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-1',
            nodeId: HANDOFF_NODE_IDS.DEV_RELAY,
            status: 'done',
            summary: '前后端实现与测试完成',
        });
        await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-1',
            nodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
            status: 'running',
            delegatedTaskId: 'task-blind-review-1',
        });
        await coordinator.onDelegatedTaskEvent({
            task: {
                id: 'task-blind-review-1',
                parentSessionId: 'sess-1',
                status: 'completed',
                result: { text: '盲审通过' },
                verdict: {
                    decision: 'approve-with-notes',
                    summary: '类型与测试全绿',
                    findings: [{ id: 'f1', severity: 'P2', title: '命名小建议', impact: '低' }],
                    p2OnlyAutoApproved: true,
                },
            } as unknown as DelegatedTask,
            version: 1,
            status: 'completed',
            resultText: '盲审通过',
        });
        const afterBlind = coordinator.getRun('sess-1')!;
        expect(afterBlind.nodes[5].status).toBe('done');
        expect(afterBlind.nodes[5].summary).toContain('P0=0 · P1=0 · P2=1（已自动放行）');

        const finalGate = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-1',
            nodeId: HANDOFF_NODE_IDS.GATE_FINAL,
            kind: 'final',
            prompt: '确认验收收口？',
        });
        const finalApproved = await coordinator.resolveGate({
            sessionId: 'sess-1',
            runId: finalGate.run!.runId,
            gateId: finalGate.run!.nodes[6].gate!.gateId,
            decision: 'approve',
        });
        expect(finalApproved.success).toBe(true);
        expect(finalApproved.run?.status).toBe('completed');
        expect(finalApproved.wokeSession).toBe(false);

        // 9. Persisted state survives coordinator restart
        const reloaded = createWorkflowCoordinator({
            stateFilePath,
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => true,
        });
        await reloaded.load();
        expect(reloaded.getRun('sess-1')?.status).toBe('completed');
        expect(published.length).toBeGreaterThanOrEqual(6);
    });

    it('blocks all P0 agent-side gate bypasses, unsealed batch leaks, and terminal-run tampering', async () => {
        const stateFilePath = join(dir, 'security-state.json');
        let clock = 10_000;
        const coordinator = createWorkflowCoordinator({
            stateFilePath,
            now: () => (clock += 50),
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => true,
        });
        await coordinator.load();

        const started = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-sec',
            mode: 'handoff',
            title: '安全回归测试',
            peerTaskId: 'batch-member-task-1',
        });
        expect(started.success).toBe(true);

        // P0-2: unsealed blind-review batch member event MUST NOT leak into workflow node
        await coordinator.onDelegatedTaskEvent({
            task: {
                id: 'batch-member-task-1',
                parentSessionId: 'sess-sec',
                status: 'completed',
                result: { text: 'SECRET UNSEALED REVIEW' },
            } as unknown as DelegatedTask,
            version: 1,
            status: 'completed',
            resultText: 'SECRET UNSEALED REVIEW',
            batchId: 'batch-1',
            suppressParentMail: true,
        });
        expect(coordinator.getRun('sess-sec')?.nodes[1].status).toBe('running');
        expect(coordinator.getRun('sess-sec')?.nodes[1].output).toBeUndefined();

        // P0-1a: cannot overwrite an active running workflow via action="start"
        const overwriteWhileRunning = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-sec',
            mode: 'handoff',
            title: '试图覆盖',
        });
        expect(overwriteWhileRunning.success).toBe(false);

        // P0-1b: cannot skip human-gate nodes or jump ahead to dev_relay or gate_final before gate_plan approval
        expect((await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-sec',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            status: 'skipped',
        })).success).toBe(false);

        expect((await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-sec',
            nodeId: HANDOFF_NODE_IDS.DEV_RELAY,
            status: 'running',
        })).success).toBe(false);

        expect((await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-sec',
            nodeId: HANDOFF_NODE_IDS.GATE_FINAL,
            kind: 'final',
            prompt: '试图跳过前置门禁',
        })).success).toBe(false);

        // P0-1c: cannot mark workflow completed while human gates are still pending
        expect((await coordinator.handleMcp({
            action: 'complete',
            sessionId: 'sess-sec',
            status: 'completed',
        })).success).toBe(false);

        // Activate gate_plan
        const gated = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-sec',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '请拍板',
        });
        expect(gated.success).toBe(true);
        const gateId = gated.run!.nodes[3].gate!.gateId;

        // P0-1d: while awaiting human, cannot re-gate (rotate gateId), mutate steps, restart, or terminate
        expect((await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-sec',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '试图重置 gateId',
        })).success).toBe(false);
        expect(coordinator.getRun('sess-sec')?.nodes[3].gate?.gateId).toBe(gateId);

        expect((await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-sec',
            nodeId: HANDOFF_NODE_IDS.MASTER_FINAL,
            status: 'done',
        })).success).toBe(false);

        expect((await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-sec',
            mode: 'handoff',
            title: '试图清空门禁',
        })).success).toBe(false);

        expect((await coordinator.handleMcp({
            action: 'complete',
            sessionId: 'sess-sec',
            status: 'stopped',
        })).success).toBe(false);

        // Human clicks Stop -> run becomes terminal 'stopped'; agent CANNOT resurrect or flip it to completed
        const stopped = await coordinator.resolveGate({
            sessionId: 'sess-sec',
            runId: gated.run!.runId,
            gateId,
            decision: 'stop',
        });
        expect(stopped.success).toBe(true);
        expect(stopped.run?.status).toBe('stopped');

        expect((await coordinator.handleMcp({
            action: 'complete',
            sessionId: 'sess-sec',
            status: 'completed',
        })).success).toBe(false);
        expect((await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-sec',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '试图复活',
        })).success).toBe(false);

        // After human stopped the run, starting a fresh run is allowed
        const restarted = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-sec',
            mode: 'handoff',
            title: '新一轮需求',
        });
        expect(restarted.success).toBe(true);
    });

    it('never burns a round when worker is offline or wake delivery fails (P1-1 rollback)', async () => {
        const stateFilePath = join(dir, 'rollback-state.json');
        let clock = 20_000;
        let workerAlive = false;
        let deliverSucceeds = true;

        const coordinator = createWorkflowCoordinator({
            stateFilePath,
            now: () => (clock += 50),
            isWorkerAlive: () => workerAlive,
            resumeSession: async () => false,
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => deliverSucceeds,
        });
        await coordinator.load();

        await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-offline',
            mode: 'handoff',
            title: '离线安全测试',
        });
        const gated = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-offline',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '请拍板',
        });
        const gateId = gated.run!.nodes[3].gate!.gateId;

        // 1. Offline antigravity worker -> preflight rejects without burning round or leaving gate
        const offlineRevise = await coordinator.resolveGate({
            sessionId: 'sess-offline',
            runId: gated.run!.runId,
            gateId,
            decision: 'revise',
            note: '补充边界',
        });
        expect(offlineRevise.success).toBe(false);
        expect(offlineRevise.wokeSession).toBe(false);
        expect(coordinator.getRun('sess-offline')?.round).toBe(1);
        expect(coordinator.getRun('sess-offline')?.status).toBe('awaiting-human');

        // 2. Worker alive but message delivery fails -> state & round roll back cleanly
        workerAlive = true;
        deliverSucceeds = false;
        const failedDeliver = await coordinator.resolveGate({
            sessionId: 'sess-offline',
            runId: gated.run!.runId,
            gateId,
            decision: 'revise',
            note: '补充边界',
        });
        expect(failedDeliver.success).toBe(false);
        expect(failedDeliver.wokeSession).toBe(false);
        expect(failedDeliver.run?.round).toBe(1);
        expect(failedDeliver.run?.status).toBe('awaiting-human');
        expect(coordinator.getRun('sess-offline')?.nodes[3].gate?.gateId).toBe(gateId);
    });

    it('runs Phase 1B council workflow with blind-lock anti-anchoring, atomic seal unlock, judge, and round-2 reset', async () => {
        const stateFilePath = join(dir, 'council-state.json');
        let clock = 30_000;
        const published: WorkflowRunV1[] = [];
        const delivered: Array<{ text: string; displayText: string }> = [];

        const makeBatch = (overrides?: Partial<DelegationBatch>): DelegationBatch => ({
            id: 'batch-council-1',
            parentSessionId: 'sess-council',
            title: '会员页多视角盲评',
            mode: 'parallel-proposals',
            status: 'running',
            round: 1,
            artifact: {
                kind: 'document',
                bundleId: '11111111-1111-4111-8111-111111111111',
                sha256: 'a'.repeat(64),
            },
            deadlineAt: 90_000,
            minCompleted: 2,
            sealedRevision: 0,
            createdAt: 30_000,
            updatedAt: 30_000,
            members: [
                {
                    slotId: 'reviewer-A',
                    anonymousLabel: 'Reviewer A',
                    taskId: 't-a',
                    version: 1,
                    roleName: 'Gemini 产品视角',
                    agent: 'antigravity',
                    label: '视角 A · 产品体验',
                    status: 'completed',
                    startedAt: 30_000,
                    updatedAt: 30_100,
                    includedInSeal: false,
                    // Even if raw result text somehow existed pre-seal, coordinator MUST strip it!
                    result: { text: 'SECRET PRE-SEAL PROPOSAL A' },
                },
                {
                    slotId: 'reviewer-B',
                    anonymousLabel: 'Reviewer B',
                    taskId: 't-b',
                    version: 1,
                    roleName: 'Codex 架构视角',
                    agent: 'codex',
                    label: '视角 B · 工程架构',
                    status: 'running',
                    startedAt: 30_000,
                    updatedAt: 30_100,
                    includedInSeal: false,
                },
            ],
            sealedMemberSlots: [],
            lateArrivalSlots: [],
            ...overrides,
        });

        let activeBatch: DelegationBatch | undefined = makeBatch();
        const coordinator = createWorkflowCoordinator({
            stateFilePath,
            now: () => (clock += 50),
            resolveSessionFlavor: () => 'antigravity',
            readBatchView: (sid, bid) => (sid === 'sess-council' && bid === activeBatch?.id ? activeBatch : undefined),
            publishWorkflowRun: async (_sid, run) => { published.push(run); },
            deliverSessionMessage: async msg => { delivered.push({ text: msg.text, displayText: msg.displayText }); return true; },
        });
        await coordinator.load();

        // 1. Unknown/cross-session batchId is rejected on start
        const badStart = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-council',
            mode: 'council',
            title: '会员页重构讨论',
            batchId: 'other-session-batch',
        });
        expect(badStart.success).toBe(false);

        // 2. Valid council start immediately hydrates parallel lanes while keeping outputs BLIND-LOCKED
        const started = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-council',
            mode: 'council',
            title: '会员页重构讨论',
            batchId: 'batch-council-1',
        });
        expect(started.success).toBe(true);
        expect(started.run?.mode).toBe('council');
        expect(started.run?.nodes[1].id).toBe(COUNCIL_NODE_IDS.COUNCIL_PARALLEL);
        expect(started.run?.nodes[1].status).toBe('running');
        expect(started.run?.nodes[1].council?.sealed).toBe(false);
        expect(started.run?.nodes[1].council?.lanes).toHaveLength(2);
        // Critical anti-anchoring check: completed member output MUST NOT leak pre-seal!
        expect(started.run?.nodes[1].council?.lanes[0].output).toBeUndefined();
        expect(coordinator.getBoundBatchIds('sess-council')).toEqual(['batch-council-1']);

        // 3. Agent cannot prematurely force council_parallel to done while batch is unsealed
        const forcedDone = await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-council',
            nodeId: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
            status: 'done',
        });
        expect(forcedDone.success).toBe(false);

        // 4. Duplicate unsealed update is an idempotent no-op (zero extra publishes)
        const pubCountBeforeDup = published.length;
        await coordinator.onDelegationBatchUpdated(activeBatch!);
        expect(published.length).toBe(pubCountBeforeDup);

        // 5. Atomic seal + anonymous judge completion unlocks all lane outputs and completes step 2
        activeBatch = makeBatch({
            status: 'completed',
            sealedRevision: 1,
            sealedAt: 31_000,
            members: [
                {
                    slotId: 'reviewer-A',
                    anonymousLabel: 'Reviewer A',
                    taskId: 't-a',
                    version: 1,
                    roleName: 'Gemini 产品视角',
                    agent: 'antigravity',
                    label: '视角 A · 产品体验',
                    status: 'completed',
                    startedAt: 30_000,
                    updatedAt: 31_000,
                    finishedAt: 30_800,
                    includedInSeal: true,
                    result: { text: '方案 A：首屏月/年双卡' },
                },
                {
                    slotId: 'reviewer-B',
                    anonymousLabel: 'Reviewer B',
                    taskId: 't-b',
                    version: 1,
                    roleName: 'Codex 架构视角',
                    agent: 'codex',
                    label: '视角 B · 工程架构',
                    status: 'completed',
                    startedAt: 30_000,
                    updatedAt: 31_000,
                    finishedAt: 30_900,
                    includedInSeal: true,
                    result: { text: '方案 B：服务端单源配置化权益表' },
                },
            ],
            judge: {
                taskId: 't-judge',
                version: 1,
                roleName: '匿名裁判',
                agent: 'codex',
                status: 'completed',
                sealedRevision: 1,
                startedAt: 31_000,
                updatedAt: 31_500,
                finishedAt: 31_500,
                resultAvailable: true,
                result: { text: '裁判裁决：采纳 A 交互 + B 单源计费' },
            },
            sealedMemberSlots: ['reviewer-A', 'reviewer-B'],
        });
        await coordinator.onDelegationBatchUpdated(activeBatch);

        const afterSeal = coordinator.getRun('sess-council')!;
        expect(afterSeal.nodes[1].status).toBe('done');
        expect(afterSeal.nodes[1].council?.sealed).toBe(true);
        expect(afterSeal.nodes[1].council?.lanes[0].output).toContain('方案 A');
        expect(afterSeal.nodes[1].council?.lanes[1].output).toContain('方案 B');
        expect(afterSeal.nodes[1].council?.judge?.output).toContain('裁判裁决');
        expect(afterSeal.activeNodeId).toBe(COUNCIL_NODE_IDS.MASTER_FINAL);

        // 6. Human revises at gate_plan -> clears old batch snapshot & stale Round-1 outputs, wakes with council delegation_batch prompt
        await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-council',
            nodeId: COUNCIL_NODE_IDS.MASTER_FINAL,
            status: 'done',
            summary: '综合终稿 v1',
            output: 'ROUND1_MASTER_OUTPUT',
        });
        const gated = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-council',
            nodeId: COUNCIL_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '请拍板多视角终稿',
            output: 'ROUND1_GATE_OUTPUT',
        });
        const revised = await coordinator.resolveGate({
            sessionId: 'sess-council',
            runId: gated.run!.runId,
            gateId: gated.run!.nodes[3].gate!.gateId,
            decision: 'revise',
            note: '补充降级退款规则',
        });
        expect(revised.success).toBe(true);
        expect(revised.run?.round).toBe(2);
        expect(revised.run?.nodes[1].status).toBe('running');
        expect(revised.run?.nodes[1].delegationBatchId).toBeUndefined();
        expect(revised.run?.nodes[1].council).toBeUndefined();
        expect(revised.run?.nodes[2].output).toBeUndefined();
        expect(revised.run?.nodes[3].output).toBeUndefined();
        expect(delivered.at(-1)?.text).toContain('delegation_batch');
    });

    it('enforces P1 council guards: blocks gate/step while judging, refreshes sealed outputs on gate race, and ignores stale post-gate batch updates', async () => {
        const stateFilePath = join(dir, 'council-guards.json');
        let clock = 40_000;
        let currentBatch: DelegationBatch = {
            id: 'batch-guard-1',
            parentSessionId: 'sess-guard',
            title: '并发守卫回归',
            mode: 'parallel-proposals',
            status: 'running',
            round: 1,
            artifact: {
                kind: 'document',
                bundleId: '22222222-2222-4222-8222-222222222222',
                sha256: 'b'.repeat(64),
            },
            deadlineAt: 90_000,
            minCompleted: 2,
            sealedRevision: 0,
            createdAt: 40_000,
            updatedAt: 40_000,
            members: [
                {
                    slotId: 'reviewer-A',
                    anonymousLabel: 'Reviewer A',
                    taskId: 'tg-a',
                    version: 1,
                    roleName: 'A',
                    agent: 'antigravity',
                    status: 'running',
                    startedAt: 40_000,
                    updatedAt: 40_000,
                    includedInSeal: false,
                },
                {
                    slotId: 'reviewer-B',
                    anonymousLabel: 'Reviewer B',
                    taskId: 'tg-b',
                    version: 1,
                    roleName: 'B',
                    agent: 'codex',
                    status: 'running',
                    startedAt: 40_000,
                    updatedAt: 40_000,
                    includedInSeal: false,
                },
            ],
            sealedMemberSlots: [],
            lateArrivalSlots: [],
        };

        const coordinator = createWorkflowCoordinator({
            stateFilePath,
            now: () => (clock += 50),
            resolveSessionFlavor: () => 'antigravity',
            readBatchView: (sid, bid) => (sid === 'sess-guard' && bid === currentBatch.id ? currentBatch : undefined),
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => true,
        });
        await coordinator.load();

        // Reject simultaneous peerTaskId + batchId on start
        const conflictStart = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-guard',
            mode: 'council',
            title: '冲突测试',
            peerTaskId: 't-1',
            batchId: 'batch-guard-1',
        });
        expect(conflictStart.success).toBe(false);

        const started = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-guard',
            mode: 'council',
            title: '并发守卫回归',
            batchId: 'batch-guard-1',
        });
        expect(started.success).toBe(true);

        // 1. Pre-seal: step(skipped) AND gate(gate_plan) are BOTH blocked
        const skipRunning = await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-guard',
            nodeId: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
            status: 'skipped',
        });
        expect(skipRunning.success).toBe(false);

        const gateRunning = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-guard',
            nodeId: COUNCIL_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '试图绕过盲锁',
        });
        expect(gateRunning.success).toBe(false);

        // 2. While batch is sealed & judging: step(done), step(skipped), and gate(gate_plan) stay blocked
        currentBatch = {
            ...currentBatch,
            status: 'judging',
            sealedRevision: 1,
            sealedAt: 41_000,
            members: currentBatch.members.map(m => ({
                ...m,
                status: 'completed',
                includedInSeal: true,
                result: { text: `PROPOSAL_${m.slotId}` },
            })),
            sealedMemberSlots: ['reviewer-A', 'reviewer-B'],
            judge: {
                taskId: 'tg-judge',
                version: 1,
                roleName: '匿名裁判',
                agent: 'codex',
                status: 'running',
                sealedRevision: 1,
                startedAt: 41_000,
                updatedAt: 41_000,
                resultAvailable: false,
            },
        };
        await coordinator.onDelegationBatchUpdated(currentBatch);

        const doneJudging = await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-guard',
            nodeId: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
            status: 'done',
        });
        expect(doneJudging.success).toBe(false);

        const gateJudging = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-guard',
            nodeId: COUNCIL_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '试图跳过正在运行的裁判',
        });
        expect(gateJudging.success).toBe(false);

        // 3. Async race test: batch completes in readBatchView BEFORE onDelegationBatchUpdated arrives;
        // calling gate() must synchronously refresh council_parallel so sealed outputs & judge synthesis are NEVER dropped!
        currentBatch = {
            ...currentBatch,
            status: 'completed',
            judge: {
                ...currentBatch.judge!,
                status: 'completed',
                resultAvailable: true,
                result: { text: 'FINAL_JUDGE_SYNTHESIS' },
            },
        };
        const gateAfterRace = await coordinator.handleMcp({
            action: 'gate',
            sessionId: 'sess-guard',
            nodeId: COUNCIL_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '请拍板',
        });
        expect(gateAfterRace.success).toBe(true);
        expect(gateAfterRace.run?.nodes[1].status).toBe('done');
        expect(gateAfterRace.run?.nodes[1].council?.lanes[0].output).toBe('PROPOSAL_reviewer-A');
        expect(gateAfterRace.run?.nodes[1].council?.judge?.output).toBe('FINAL_JUDGE_SYNTHESIS');

        // 4. After human approves gate_plan and workflow advances, a stale/late failed batch event MUST NOT revert council_parallel
        const approved = await coordinator.resolveGate({
            sessionId: 'sess-guard',
            runId: gateAfterRace.run!.runId,
            gateId: gateAfterRace.run!.nodes[3].gate!.gateId,
            decision: 'approve',
        });
        expect(approved.success).toBe(true);
        expect(coordinator.getBoundBatchIds('sess-guard')).toEqual([]);

        await coordinator.onDelegationBatchUpdated({
            ...currentBatch,
            status: 'failed',
            error: 'stale replay failure',
        });
        const afterLateFail = coordinator.getRun('sess-guard')!;
        expect(afterLateFail.status).toBe('running');
        expect(afterLateFail.nodes[1].status).toBe('done');
        expect(afterLateFail.activeNodeId).toBe(COUNCIL_NODE_IDS.DEV_RELAY);
        coordinator.dispose();
    });

    it('runs Phase 2 goal-first-ops workflow: breakdown gate, revise+sync, disk sync, immutable rollover checkpoint, and clean-session resume', async () => {
        const homeDir = join(dir, 'goal-home');
        const projectDir = join(homeDir, '.agents', 'skills', 'goal-first-ops', 'projects', 'paws-demo');
        const featurePath = join(projectDir, 'features', 'phase2-demo');
        const task1Dir = join(featurePath, 'tasks', '01-核心后端');
        const task2Dir = join(featurePath, 'tasks', '02-验收交付');
        await mkdir(task1Dir, { recursive: true });
        await mkdir(task2Dir, { recursive: true });

        await writeFile(join(projectDir, 'index.md'), '# Paws Demo\n\n演示目标。\n', 'utf8');
        await writeFile(
            join(featurePath, 'index.md'),
            '# Phase 2 目标拆解\n\n- [01 · 核心后端](tasks/01-核心后端/index.md)\n- [02 · 验收交付](tasks/02-验收交付/index.md)\n',
            'utf8',
        );
        await writeFile(join(featurePath, 'problem.md'), '# 问题确认\n\n大需求拆解与文件记忆接力。\n', 'utf8');
        await writeFile(join(task1Dir, 'index.md'), '---\ntask_id: GFT-aaa11111\nstatus: pending\n---\n# 01 · 核心后端\n\n目标：落地后端。\n', 'utf8');
        await writeFile(join(task1Dir, 'PROMPT.md'), '# 01 · 核心后端\n\n完整契约。\n', 'utf8');
        await writeFile(join(task2Dir, 'index.md'), '---\ntask_id: GFT-bbb22222\nstatus: pending\n---\n# 02 · 验收交付\n\n目标：完成验收。\n', 'utf8');
        await writeFile(join(task2Dir, 'PROMPT.md'), '# 02 · 验收交付\n\n验收契约。\n', 'utf8');

        const stateFilePath = join(dir, 'goal-state.json');
        let clock = 50_000;
        const delivered: Array<{ text: string; displayText: string }> = [];
        const coordinator = createWorkflowCoordinator({
            stateFilePath,
            now: () => (clock += 50),
            resolveSessionFlavor: () => 'antigravity',
            resolveSessionDirectory: () => dir,
            goalBridge: createWorkflowGoalBridge({ homeDirectory: homeDir }),
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async msg => { delivered.push({ text: msg.text, displayText: msg.displayText }); return true; },
        });
        await coordinator.load();

        try {
            // 1. Reject resumeTaskId on an unstarted feature (cannot bypass gate_breakdown!)
            const bypassAttempt = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-goal-1',
                mode: 'goal',
                title: '试图跳过拆解门禁',
                featurePath,
                resumeTaskId: 'GFT-aaa11111',
            });
            expect(bypassAttempt.success).toBe(false);
            expect(bypassAttempt.error).toContain('gate_breakdown');

            // 2. Start goal workflow normally -> projects disk GFT tasks behind gate_breakdown
            const started = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-goal-1',
                mode: 'goal',
                title: 'Phase 2 目标拆解',
                featurePath,
            });
            expect(started.success).toBe(true);
            expect(started.run?.mode).toBe('goal');
            expect(started.run?.goal?.featurePath).toBeTruthy();
            expect(started.run?.nodes.map(n => n.id)).toEqual([
                GOAL_NODE_IDS.BREAKDOWN,
                GOAL_NODE_IDS.GATE_BREAKDOWN,
                goalTaskNodeId('GFT-aaa11111'),
                goalTaskNodeId('GFT-bbb22222'),
                GOAL_NODE_IDS.GATE_FINAL,
            ]);

            // 3. Before gate_breakdown is approved, step & checkpoint on GFT tasks are hard-blocked
            const blockedStep = await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-goal-1',
                nodeId: goalTaskNodeId('GFT-aaa11111'),
                status: 'running',
            });
            expect(blockedStep.success).toBe(false);

            const blockedCheckpoint = await coordinator.handleMcp({
                action: 'checkpoint',
                sessionId: 'sess-goal-1',
                goalTaskId: 'GFT-aaa11111',
                checkpoint: { reason: '偷跑沉淀', remaining: ['step 1'] },
            });
            expect(blockedCheckpoint.success).toBe(false);

            // 4. Activate gate_breakdown -> human clicks revise -> agent adds a 3rd task on disk -> sync refreshes flowchart
            const gate1 = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-goal-1',
                nodeId: GOAL_NODE_IDS.GATE_BREAKDOWN,
                prompt: '请确认这 2 项任务拆解方向',
            });
            expect(gate1.success).toBe(true);
            expect(gate1.run?.nodes[1].gate?.kind).toBe('plan');

            const revised = await coordinator.resolveGate({
                sessionId: 'sess-goal-1',
                runId: gate1.run!.runId,
                gateId: gate1.run!.nodes[1].gate!.gateId,
                decision: 'revise',
                note: '把回归测试拆成独立第 3 项',
            });
            expect(revised.success).toBe(true);
            expect(revised.run?.round).toBe(2);
            expect(revised.run?.nodes[0].status).toBe('running');
            expect(delivered.at(-1)?.text).toContain('workflow_run(action="sync")');

            const task3Dir = join(featurePath, 'tasks', '03-回归测试');
            await mkdir(task3Dir, { recursive: true });
            await writeFile(join(task3Dir, 'index.md'), '---\ntask_id: GFT-ccc33333\nstatus: pending\n---\n# 03 · 回归测试\n\n目标：独立回归。\n', 'utf8');
            await writeFile(join(task3Dir, 'PROMPT.md'), '# 03 · 回归测试\n\n测试契约。\n', 'utf8');
            await writeFile(
                join(featurePath, 'index.md'),
                '# Phase 2 目标拆解\n\n- [01 · 核心后端](tasks/01-核心后端/index.md)\n- [02 · 验收交付](tasks/02-验收交付/index.md)\n- [03 · 回归测试](tasks/03-回归测试/index.md)\n',
                'utf8',
            );

            const syncedBreakdown = await coordinator.handleMcp({
                action: 'sync',
                sessionId: 'sess-goal-1',
            });
            expect(syncedBreakdown.success).toBe(true);
            expect(syncedBreakdown.run?.nodes.map(n => n.id)).toEqual([
                GOAL_NODE_IDS.BREAKDOWN,
                GOAL_NODE_IDS.GATE_BREAKDOWN,
                goalTaskNodeId('GFT-aaa11111'),
                goalTaskNodeId('GFT-bbb22222'),
                goalTaskNodeId('GFT-ccc33333'),
                GOAL_NODE_IDS.GATE_FINAL,
            ]);

            // 5. Re-open gate_breakdown -> human approves -> advances to first GFT task
            const gate2 = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-goal-1',
                nodeId: GOAL_NODE_IDS.GATE_BREAKDOWN,
                prompt: '已拆成 3 项任务，请确认',
            });
            expect(gate2.success).toBe(true);

            const approved = await coordinator.resolveGate({
                sessionId: 'sess-goal-1',
                runId: gate2.run!.runId,
                gateId: gate2.run!.nodes[1].gate!.gateId,
                decision: 'approve',
            });
            expect(approved.success).toBe(true);
            expect(approved.run?.activeNodeId).toBe(goalTaskNodeId('GFT-aaa11111'));
            expect(approved.run?.nodes[2].status).toBe('running');

            // 6. Task 1 completes on disk -> sync projects status='done' automatically
            await writeFile(join(task1Dir, 'index.md'), '---\ntask_id: GFT-aaa11111\nstatus: done\n---\n# 01 · 核心后端\n\n已完成。\n', 'utf8');
            const syncedDone = await coordinator.handleMcp({
                action: 'sync',
                sessionId: 'sess-goal-1',
            });
            expect(syncedDone.success).toBe(true);
            expect(syncedDone.run?.nodes[2].status).toBe('done');
            expect(syncedDone.run?.nodes[2].goalTaskStatus).toBe('done');

            // 7. Write immutable file-memory rollover checkpoint on Task 2 (index.md untouched!)
            const origTask2Index = await readFile(join(task2Dir, 'index.md'), 'utf8');
            const cp = await coordinator.handleMcp({
                action: 'checkpoint',
                sessionId: 'sess-goal-1',
                goalTaskId: 'GFT-bbb22222',
                checkpoint: {
                    reason: '上下文达到 75%，换干净会话继续验收',
                    completed: ['核对 01 后端输出'],
                    remaining: ['执行端到端验收测试', '补充 03 回归'],
                    checkpointId: 'cp-handover-1',
                },
            });
            expect(cp.success).toBe(true);
            expect(cp.replayed).toBe(false);
            expect(cp.readyForContinuation).toBe(true);
            expect(cp.brief).toContain('GFT-bbb22222');
            expect(cp.brief).toContain('执行端到端验收测试');
            expect(cp.run?.nodes[3].goalRolloverCount).toBe(1);
            expect(cp.run?.nodes[3].output).toContain('执行端到端验收测试');
            expect(await readFile(join(task2Dir, 'index.md'), 'utf8')).toBe(origTask2Index);

            // 8. Brand new clean session resumes directly from GFT-bbb22222 using disk file memory (no chat history needed!)
            const resumed = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-fresh-clean',
                mode: 'goal',
                title: '接力完成 Phase 2',
                featurePath,
                resumeTaskId: 'GFT-bbb22222',
            });
            expect(resumed.success).toBe(true);
            expect(resumed.run?.goal?.resumedFromTaskId).toBe('GFT-bbb22222');
            expect(resumed.run?.nodes.map(n => n.id)).toEqual([
                GOAL_NODE_IDS.BREAKDOWN,
                goalTaskNodeId('GFT-aaa11111'),
                goalTaskNodeId('GFT-bbb22222'),
                goalTaskNodeId('GFT-ccc33333'),
                GOAL_NODE_IDS.GATE_FINAL,
            ]);
            expect(resumed.run?.nodes[1].status).toBe('done');
            expect(resumed.brief).toContain('执行端到端验收测试');

            // 9. Read-only brief remains accessible via action="brief"
            const readBrief = await coordinator.handleMcp({
                action: 'brief',
                sessionId: 'sess-fresh-clean',
                nodeId: goalTaskNodeId('GFT-bbb22222'),
            });
            expect(readBrief.success).toBe(true);
            expect(readBrief.readyForContinuation).toBe(true);
            expect(readBrief.brief).toContain('cp-handover-1.md');
        } finally {
            coordinator.dispose();
        }
    });

    it('enforces Phase 2 P0/P1 invariants: unsynced checkpoint gate block, active-gate checkpoint block, unknown status resume block, bounded brief, no fake gate_final done, skipped recovery, and failed cleanup', async () => {
        const homeDir = join(dir, 'goal-p0p1-home');
        const projectDir = join(homeDir, '.agents', 'skills', 'goal-first-ops', 'projects', 'p0-proj');
        const featurePath = join(projectDir, 'features', 'p0-feat');
        const task1Dir = join(featurePath, 'tasks', '01-草案任务');
        const task2Dir = join(featurePath, 'tasks', '02-执行任务');
        await mkdir(task1Dir, { recursive: true });
        await mkdir(task2Dir, { recursive: true });

        await writeFile(join(projectDir, 'index.md'), '# P0 Proj\n\n安全验证。\n', 'utf8');
        await writeFile(join(featurePath, 'index.md'), '# P0 Feature\n\n- [01 · 草案任务](tasks/01-草案任务/index.md)\n- [02 · 执行任务](tasks/02-执行任务/index.md)\n', 'utf8');
        await writeFile(join(featurePath, 'problem.md'), '# Problem\n\n守卫验证。\n', 'utf8');
        // Missing status -> parses as 'unknown' (must NOT count as prior progress for resumeTaskId!)
        await writeFile(join(task1Dir, 'index.md'), '---\ntask_id: GFT-unk11111\n---\n# 01 · 草案任务\n\n目标：验证未知状态。\n', 'utf8');
        await writeFile(join(task1Dir, 'PROMPT.md'), '# 01 · 草案任务\n\n契约。\n', 'utf8');
        await writeFile(join(task2Dir, 'index.md'), '---\ntask_id: GFT-run22222\nstatus: pending\n---\n# 02 · 执行任务\n\n目标：验证守卫。\n', 'utf8');
        await writeFile(join(task2Dir, 'PROMPT.md'), '# 02 · 执行任务\n\n契约。\n', 'utf8');

        const coordinator = createWorkflowCoordinator({
            stateFilePath: join(dir, 'goal-p0p1-state.json'),
            now: () => 60_000,
            resolveSessionFlavor: () => 'antigravity',
            resolveSessionDirectory: () => dir,
            goalBridge: createWorkflowGoalBridge({ homeDirectory: homeDir }),
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => true,
        });
        await coordinator.load();

        try {
            // P1 #3: status='unknown' must NEVER bypass gate_breakdown via resumeTaskId
            const unknownResume = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-p0',
                mode: 'goal',
                title: 'P0 验证',
                featurePath,
                resumeTaskId: 'GFT-unk11111',
            });
            expect(unknownResume.success).toBe(false);

            // Start normally
            const started = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-p0',
                mode: 'goal',
                title: 'P0 验证',
                featurePath,
            });
            expect(started.success).toBe(true);

            // P0 #1: creating a new unsynced task on disk BEFORE gate_breakdown approval and calling checkpoint(goalTaskId) MUST fail
            const unsyncedTaskDir = join(featurePath, 'tasks', '03-未同步偷跑任务');
            await mkdir(unsyncedTaskDir, { recursive: true });
            await writeFile(join(unsyncedTaskDir, 'index.md'), '---\ntask_id: GFT-new99999\nstatus: pending\n---\n# 03 · 偷跑\n', 'utf8');
            await writeFile(join(unsyncedTaskDir, 'PROMPT.md'), '# 03 · 偷跑\n\n契约。\n', 'utf8');
            const bypassCp = await coordinator.handleMcp({
                action: 'checkpoint',
                sessionId: 'sess-p0',
                goalTaskId: 'GFT-new99999',
                checkpoint: { reason: '试图绕过 gate_breakdown', remaining: ['step 1'] },
            });
            expect(bypassCp.success).toBe(false);
            expect(bypassCp.error).toContain('gate_breakdown');

            // Approve gate_breakdown
            const bdGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-p0',
                nodeId: GOAL_NODE_IDS.GATE_BREAKDOWN,
                prompt: '请确认拆解',
            });
            expect(bdGate.success).toBe(true);
            const approved = await coordinator.resolveGate({
                sessionId: 'sess-p0',
                runId: bdGate.run!.runId,
                gateId: bdGate.run!.nodes[1].gate!.gateId,
                decision: 'approve',
            });
            expect(approved.success).toBe(true);

            // P1 #4: oversized checkpoint brief (> 16,000 chars) is bounded and passes WorkflowMcpResponseSchema
            const hugeSteps = Array.from({ length: 30 }, (_, idx) => `步骤 ${idx + 1}：` + '详'.repeat(450));
            const hugeCp = await coordinator.handleMcp({
                action: 'checkpoint',
                sessionId: 'sess-p0',
                goalTaskId: 'GFT-run22222',
                checkpoint: {
                    reason: '超大交接记录截断验证',
                    completed: hugeSteps,
                    remaining: hugeSteps,
                    checkpointId: 'cp-huge',
                },
            });
            expect(hugeCp.success).toBe(true);
            expect(hugeCp.brief).toBeTruthy();
            expect(hugeCp.brief!.length).toBeLessThanOrEqual(WORKFLOW_MCP_BRIEF_MAX_CHARS);
            expect(WorkflowMcpResponseSchema.safeParse(hugeCp).success).toBe(true);

            // P1 #6: transiently hiding a task marks it skipped, and restoring it recovers status on next sync
            await writeFile(join(task2Dir, 'index.md'), '---\ntask_id: GFT-run22222\nstatus: running\n---\n# 02 · 执行任务\n', 'utf8');
            await coordinator.handleMcp({ action: 'sync', sessionId: 'sess-p0' });
            const hiddenIndex = join(task2Dir, 'index.md');
            const savedTask2 = await readFile(hiddenIndex, 'utf8');
            await rm(hiddenIndex);
            const afterHide = await coordinator.handleMcp({ action: 'sync', sessionId: 'sess-p0' });
            expect(afterHide.run?.nodes.find(n => n.goalTaskId === 'GFT-run22222')?.status).toBe('skipped');
            await writeFile(hiddenIndex, savedTask2, 'utf8');
            const afterRestore = await coordinator.handleMcp({ action: 'sync', sessionId: 'sess-p0' });
            expect(afterRestore.run?.nodes.find(n => n.goalTaskId === 'GFT-run22222')?.status).toBe('running');

            // P1 #5: activating gate_final while GFT-run22222 is still running on disk MUST NOT fake it as 'done'
            const finalGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-p0',
                nodeId: GOAL_NODE_IDS.GATE_FINAL,
                prompt: '请最终确认',
            });
            expect(finalGate.success).toBe(true);
            expect(finalGate.run?.nodes.find(n => n.goalTaskId === 'GFT-run22222')?.status).toBe('running');

            // P1 #2: calling checkpoint while gate_final is awaiting-human MUST be blocked
            const cpDuringGate = await coordinator.handleMcp({
                action: 'checkpoint',
                sessionId: 'sess-p0',
                goalTaskId: 'GFT-run22222',
                checkpoint: { reason: '门禁等待期间写沉淀', remaining: ['step 1'], checkpointId: 'cp-during-gate' },
            });
            expect(cpDuringGate.success).toBe(false);
            expect(cpDuringGate.error).toContain('awaiting confirmation');
        } finally {
            coordinator.dispose();
        }
    });
});
