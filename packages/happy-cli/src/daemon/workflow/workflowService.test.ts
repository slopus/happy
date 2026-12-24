import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    buildDefaultHandoffNodes,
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

    it('projects handoff-context vs mailbox-blind dispatch bars, Code Review round-1 block -> round-2 pass, and rejects cross-session/batch tasks (Phase 2B)', async () => {
        const tasksById = new Map<string, { task: DelegatedTask; attachParentHistory: boolean }>();
        const makeMockTask = (overrides: Partial<DelegatedTask> & { id: string }): DelegatedTask => ({
            parentSessionId: 'sess-2b',
            title: 'Mock delegated task',
            roleName: 'Codex 后端',
            agent: 'codex',
            version: 1,
            status: 'running',
            startedAt: 1_000,
            updatedAt: 1_000,
            resultAvailable: false,
            effectiveMaxVersions: 3,
            budget: { maxRevisions: 2, approvedExtraRevisions: 0, severityGate: 'p0-p1-block' },
            prompt: 'do work',
            history: [],
            ...overrides,
        });

        // 1. Hot-handoff peer review task (attachParentHistory=true, even before attachedHistory finishes uploading)
        tasksById.set('task-handoff-1', {
            task: makeMockTask({
                id: 'task-handoff-1',
                roleName: 'Codex 架构审校',
                agent: 'codex',
                status: 'starting',
                version: 1,
                effectiveMaxVersions: 2,
            }),
            attachParentHistory: true,
        });

        // 2. Mailbox-blind Code Review task (attachParentHistory=false)
        tasksById.set('task-review-1', {
            task: makeMockTask({
                id: 'task-review-1',
                roleName: 'Codex 独立只读审查',
                agent: 'codex',
                status: 'running',
                version: 1,
                effectiveMaxVersions: 3,
            }),
            attachParentHistory: false,
        });

        const coordinator = createWorkflowCoordinator({
            stateFilePath: join(dir, 'phase2b-state.json'),
            now: () => 50_000,
            resolveSessionFlavor: () => 'antigravity',
            readTaskView: (parentSessionId, taskId) => {
                const entry = tasksById.get(taskId);
                if (!entry || entry.task.parentSessionId !== parentSessionId) return undefined;
                return entry;
            },
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => true,
        });
        await coordinator.load();

        // Cross-session or batch-owned taskId (readTaskView returns undefined) MUST be rejected on start
        const rejectedStart = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-2b',
            mode: 'handoff',
            title: 'Phase 2B 派发投影验证',
            peerTaskId: 'task-foreign-or-batch',
        });
        expect(rejectedStart.success).toBe(false);
        expect(rejectedStart.error).toContain('was not found');

        // Start with valid hot-handoff task -> immediately projects handoff-context dispatch
        const started = await coordinator.handleMcp({
            action: 'start',
            sessionId: 'sess-2b',
            mode: 'handoff',
            title: 'Phase 2B 派发投影验证',
            peerTaskId: 'task-handoff-1',
        });
        expect(started.success).toBe(true);
        const peerNode = started.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW)!;
        expect(peerNode.dispatch).toEqual({
            taskId: 'task-handoff-1',
            channel: 'handoff-context',
            agent: 'codex',
            roleName: 'Codex 架构审校',
            status: 'starting',
            round: 1,
            maxRounds: 2,
        });

        // Complete peer review, pass gate_plan
        await coordinator.onDelegatedTaskEvent({
            task: { ...tasksById.get('task-handoff-1')!.task, status: 'completed', result: { text: '方案已审校' } },
            version: 1,
            status: 'completed',
            attachParentHistory: true,
            resultText: '方案已审校',
        });
        expect(coordinator.getRun('sess-2b')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW)!.dispatch?.status).toBe('completed');

        await coordinator.handleMcp({ action: 'step', sessionId: 'sess-2b', nodeId: HANDOFF_NODE_IDS.MASTER_FINAL, status: 'done' });
        const planGate = await coordinator.handleMcp({ action: 'gate', sessionId: 'sess-2b', nodeId: HANDOFF_NODE_IDS.GATE_PLAN, prompt: '拍板' });
        await coordinator.resolveGate({
            sessionId: 'sess-2b',
            runId: planGate.run!.runId,
            gateId: planGate.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_PLAN)!.gate!.gateId,
            decision: 'approve',
        });

        // Cross-session or batch-owned taskId MUST be rejected on step
        const rejectedStep = await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-2b',
            nodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
            status: 'running',
            delegatedTaskId: 'task-missing',
        });
        expect(rejectedStep.success).toBe(false);

        // Bind mailbox-blind Code Review task
        const boundReview = await coordinator.handleMcp({
            action: 'step',
            sessionId: 'sess-2b',
            nodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
            status: 'running',
            delegatedTaskId: 'task-review-1',
        });
        expect(boundReview.success).toBe(true);
        expect(boundReview.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.dispatch).toEqual({
            taskId: 'task-review-1',
            channel: 'mailbox-blind',
            agent: 'codex',
            roleName: 'Codex 独立只读审查',
            status: 'running',
            round: 1,
            maxRounds: 3,
        });

        // Round 1 blocking verdict (P0=1) -> status becomes 'failed', verdict.passed=false
        const round1BlockedTask = makeMockTask({
            id: 'task-review-1',
            roleName: 'Codex 独立只读审查',
            status: 'completed',
            version: 1,
            effectiveMaxVersions: 3,
            result: { text: '发现 1 个 P0 安全边界漏洞' },
            verdict: {
                decision: 'request-changes',
                effectiveDecision: 'request-changes',
                summary: '发现 1 个 P0 跨会话越权问题',
                findings: [{ id: 'f0', severity: 'P0', title: '越权读取', impact: '高' }],
            },
        });
        await coordinator.onDelegatedTaskEvent({
            task: round1BlockedTask,
            version: 1,
            status: 'completed',
            attachParentHistory: false,
            resultText: '发现 1 个 P0 安全边界漏洞',
        });
        const afterR1 = coordinator.getRun('sess-2b')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
        expect(afterR1.status).toBe('failed');
        expect(afterR1.dispatch?.verdict).toEqual({
            p0: 1,
            p1: 0,
            p2: 0,
            passed: false,
        });

        // Round 2 revision starts on same taskId -> clears stale verdict and returns to 'running'
        const round2RunningTask = makeMockTask({
            id: 'task-review-1',
            roleName: 'Codex 独立只读审查',
            status: 'running',
            version: 2,
            effectiveMaxVersions: 3,
        });
        await coordinator.onDelegatedTaskEvent({
            task: round2RunningTask,
            version: 2,
            status: 'running',
            attachParentHistory: false,
        });
        const afterR2Start = coordinator.getRun('sess-2b')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
        expect(afterR2Start.status).toBe('running');
        expect(afterR2Start.error).toBeUndefined();
        expect(afterR2Start.dispatch?.round).toBe(2);
        expect(afterR2Start.dispatch?.verdict).toBeUndefined();

        // Round 2 passes with P2-only auto-approval -> status 'done', verdict.passed=true, autoApproved=true
        const round2PassTask = makeMockTask({
            id: 'task-review-1',
            roleName: 'Codex 独立只读审查',
            status: 'completed',
            version: 2,
            effectiveMaxVersions: 3,
            result: { text: '复审通过，仅 2 条 P2 建议' },
            verdict: {
                decision: 'request-changes',
                effectiveDecision: 'approve-with-notes',
                p2OnlyAutoApproved: true,
                summary: 'P0 已修净，仅 2 条 P2 建议自动放行',
                findings: [
                    { id: 'f2a', severity: 'P2', title: '文案微调', impact: '低' },
                    { id: 'f2b', severity: 'P2', title: '注释补充', impact: '低' },
                ],
            },
        });
        await coordinator.onDelegatedTaskEvent({
            task: round2PassTask,
            version: 2,
            status: 'completed',
            attachParentHistory: false,
            resultText: '复审通过，仅 2 条 P2 建议',
        });
        const afterR2Pass = coordinator.getRun('sess-2b')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
        expect(afterR2Pass.status).toBe('done');
        expect(afterR2Pass.error).toBeUndefined();
        expect(afterR2Pass.dispatch?.round).toBe(2);
        expect(afterR2Pass.dispatch?.verdict).toEqual({
            p0: 0,
            p1: 0,
            p2: 2,
            passed: true,
            autoApproved: true,
        });

        // Out-of-order stale Round 1 event MUST be ignored once Round 2 is recorded
        await coordinator.onDelegatedTaskEvent({
            task: round1BlockedTask,
            version: 1,
            status: 'completed',
            attachParentHistory: false,
        });
        expect(coordinator.getRun('sess-2b')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.status).toBe('done');

        // Final gate revise clears stale dispatch along with delegatedTaskId
        const finalGate = await coordinator.handleMcp({ action: 'gate', sessionId: 'sess-2b', nodeId: HANDOFF_NODE_IDS.GATE_FINAL, prompt: '最终确认' });
        const revised = await coordinator.resolveGate({
            sessionId: 'sess-2b',
            runId: finalGate.run!.runId,
            gateId: finalGate.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_FINAL)!.gate!.gateId,
            decision: 'revise',
            note: '再补一个边界用例',
        });
        expect(revised.success).toBe(true);
        const resetReview = revised.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
        expect(resetReview.delegatedTaskId).toBeUndefined();
        expect(resetReview.dispatch).toBeUndefined();
    });

    it('preserves goal-first-ops disk status and rollover count when binding inner handoff/review dispatches (Phase 2B)', async () => {
        const homeDir = join(dir, 'home-2b-goal');
        const projectDir = join(homeDir, '.agents', 'skills', 'goal-first-ops', 'projects', 'unified-proj');
        const featurePath = join(projectDir, 'features', 'unified-feat');
        const taskDir = join(featurePath, 'tasks', '01-核心实现');
        await mkdir(taskDir, { recursive: true });
        await writeFile(join(projectDir, 'index.md'), '# Unified Proj\n', 'utf8');
        await writeFile(join(featurePath, 'index.md'), '# Unified Feat\n\n- [01 · 核心实现](tasks/01-核心实现/index.md)\n', 'utf8');
        await writeFile(join(featurePath, 'problem.md'), '# Problem\n\n共存验证。\n', 'utf8');
        await writeFile(join(taskDir, 'index.md'), '---\ntask_id: GFT-abc12345\nstatus: running\n---\n# 01 · 核心实现\n\n目标：验证磁盘记忆与内部派发共存。\n', 'utf8');
        await writeFile(join(taskDir, 'PROMPT.md'), '# 01 · 核心实现\n\n契约。\n', 'utf8');

        const tasksById = new Map<string, { task: DelegatedTask; attachParentHistory: boolean }>([
            ['task-goal-backend', {
                task: {
                    id: 'task-goal-backend',
                    parentSessionId: 'sess-2b-goal',
                    title: 'Backend implementation',
                    roleName: 'Codex 后端实现',
                    agent: 'codex',
                    version: 1,
                    status: 'running',
                    startedAt: 1_000,
                    updatedAt: 1_000,
                    resultAvailable: false,
                    effectiveMaxVersions: 2,
                    budget: { maxRevisions: 1, approvedExtraRevisions: 0, severityGate: 'p0-p1-block' },
                    prompt: 'implement backend',
                    history: [],
                },
                attachParentHistory: true,
            }],
        ]);

        const coordinator = createWorkflowCoordinator({
            stateFilePath: join(dir, 'phase2b-goal-state.json'),
            now: () => 70_000,
            resolveSessionFlavor: () => 'antigravity',
            resolveSessionDirectory: () => dir,
            goalBridge: createWorkflowGoalBridge({ homeDirectory: homeDir }),
            readTaskView: (parentSessionId, taskId) => {
                const entry = tasksById.get(taskId);
                if (!entry || entry.task.parentSessionId !== parentSessionId) return undefined;
                return entry;
            },
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => true,
        });
        await coordinator.load();

        try {
            const started = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-2b-goal',
                mode: 'goal',
                title: '目标拆解 + 内部交接棒共存',
                featurePath,
            });
            expect(started.success).toBe(true);

            // Approve gate_breakdown
            const bdGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-2b-goal',
                nodeId: GOAL_NODE_IDS.GATE_BREAKDOWN,
                prompt: '确认拆解',
            });
            await coordinator.resolveGate({
                sessionId: 'sess-2b-goal',
                runId: bdGate.run!.runId,
                gateId: bdGate.run!.nodes[1].gate!.gateId,
                decision: 'approve',
            });

            // Write 1 file-memory checkpoint so goalRolloverCount becomes 1
            const cp = await coordinator.handleMcp({
                action: 'checkpoint',
                sessionId: 'sess-2b-goal',
                goalTaskId: 'GFT-abc12345',
                checkpoint: { reason: '阶段沉淀', remaining: ['前端联调'], checkpointId: 'cp-1' },
            });
            expect(cp.success).toBe(true);

            // Bind an inner hot-handoff task to the GFT node
            const gftNodeId = goalTaskNodeId('GFT-abc12345');
            const bound = await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-2b-goal',
                nodeId: gftNodeId,
                status: 'running',
                delegatedTaskId: 'task-goal-backend',
            });
            expect(bound.success).toBe(true);
            const gftNode = bound.run!.nodes.find(n => n.id === gftNodeId)!;
            expect(gftNode.goalTaskId).toBe('GFT-abc12345');
            expect(gftNode.goalRolloverCount).toBe(1);
            expect(gftNode.dispatch?.channel).toBe('handoff-context');

            // When inner handoff task finishes while disk status is still 'running',
            // GFT node keeps status='running' (does not prematurely mark disk task done) while showing dispatch.status='completed'.
            await coordinator.onDelegatedTaskEvent({
                task: {
                    ...tasksById.get('task-goal-backend')!.task,
                    status: 'completed',
                    result: { text: '后端 API 已完成并通过单测' },
                },
                version: 1,
                status: 'completed',
                attachParentHistory: true,
                resultText: '后端 API 已完成并通过单测',
            });
            const afterBackend = coordinator.getRun('sess-2b-goal')!.nodes.find(n => n.id === gftNodeId)!;
            expect(afterBackend.status).toBe('running');
            expect(afterBackend.goalRolloverCount).toBe(1);
            expect(afterBackend.dispatch?.status).toBe('completed');
            expect(afterBackend.dispatch?.channel).toBe('handoff-context');

            // P1-5: delayed same-version 'running' event MUST NOT regress completed dispatch on a running goal node
            await coordinator.onDelegatedTaskEvent({
                task: { ...tasksById.get('task-goal-backend')!.task, status: 'running' },
                version: 1,
                status: 'running',
                attachParentHistory: true,
            });
            expect(coordinator.getRun('sess-2b-goal')!.nodes.find(n => n.id === gftNodeId)!.dispatch?.status).toBe('completed');
        } finally {
            coordinator.dispose();
        }
    });

    it('enforces P0/P1 review invariants: council overwrite guard, gate cancel/cross-round scoping, interrupted recovery, goal inner council, and pre-gate isolation', async () => {
        const homeDir = join(dir, 'home-2b-p0p1');
        const projectDir = join(homeDir, '.agents', 'skills', 'goal-first-ops', 'projects', 'p0p1-proj');
        const featurePath = join(projectDir, 'features', 'p0p1-feat');
        const task1Dir = join(featurePath, 'tasks', '01-任务一');
        const task2Dir = join(featurePath, 'tasks', '02-任务二');
        await mkdir(task1Dir, { recursive: true });
        await mkdir(task2Dir, { recursive: true });
        await writeFile(join(projectDir, 'index.md'), '# Proj\n', 'utf8');
        await writeFile(join(featurePath, 'index.md'), '# Feat\n\n- [01](tasks/01-任务一/index.md)\n- [02](tasks/02-任务二/index.md)\n', 'utf8');
        await writeFile(join(featurePath, 'problem.md'), '# Problem\n\n回归。\n', 'utf8');
        await writeFile(join(task1Dir, 'index.md'), '---\ntask_id: GFT-one11111\nstatus: running\n---\n# 01\n', 'utf8');
        await writeFile(join(task1Dir, 'PROMPT.md'), '# 01\n', 'utf8');
        await writeFile(join(task2Dir, 'index.md'), '---\ntask_id: GFT-two22222\nstatus: pending\n---\n# 02\n', 'utf8');
        await writeFile(join(task2Dir, 'PROMPT.md'), '# 02\n', 'utf8');

        const liveTasks = new Map<string, { task: DelegatedTask; attachParentHistory: boolean }>();
        const liveBatches = new Map<string, DelegationBatch>();

        const makeTask = (overrides: Partial<DelegatedTask> & { id: string; parentSessionId: string }): DelegatedTask => ({
            title: 'Task',
            roleName: 'Codex',
            agent: 'codex',
            version: 1,
            status: 'running',
            startedAt: 1_000,
            updatedAt: 1_000,
            resultAvailable: false,
            effectiveMaxVersions: 3,
            budget: { maxRevisions: 2, approvedExtraRevisions: 0, severityGate: 'p0-p1-block' },
            prompt: 'review',
            history: [],
            ...overrides,
        });

        // Unsealed running council batch for P0-1
        const runningBatch: DelegationBatch = {
            id: 'batch-live',
            parentSessionId: 'sess-p0p1',
            title: 'Parallel design',
            mode: 'parallel-proposals',
            status: 'running',
            round: 1,
            artifact: {
                kind: 'document',
                bundleId: '22222222-2222-4222-8222-222222222222',
                sha256: 'b'.repeat(64),
            },
            sealedRevision: 0,
            minCompleted: 2,
            deadlineAt: 999_999,
            createdAt: 1_000,
            updatedAt: 1_000,
            members: [
                { slotId: 'a', anonymousLabel: 'Reviewer A', taskId: 'batch-task-a', version: 1, roleName: 'A', agent: 'codex', status: 'running', startedAt: 1_000, updatedAt: 1_000, includedInSeal: false },
                { slotId: 'b', anonymousLabel: 'Reviewer B', taskId: 'batch-task-b', version: 1, roleName: 'B', agent: 'antigravity', status: 'running', startedAt: 1_000, updatedAt: 1_000, includedInSeal: false },
            ],
            sealedMemberSlots: [],
            lateArrivalSlots: [],
        };
        liveBatches.set('batch-live', runningBatch);
        liveTasks.set('task-done-decoy', {
            task: makeTask({ id: 'task-done-decoy', parentSessionId: 'sess-p0p1', status: 'completed', result: { text: 'done' } }),
            attachParentHistory: false,
        });
        liveTasks.set('task-peer-history', {
            task: makeTask({ id: 'task-peer-history', parentSessionId: 'sess-p0p1', status: 'completed', result: { text: 'peer ok' } }),
            attachParentHistory: true,
        });
        liveTasks.set('task-gate-check', {
            task: makeTask({ id: 'task-gate-check', parentSessionId: 'sess-p0p1', status: 'running', startedAt: 1_000 }),
            attachParentHistory: false,
        });

        const coordinator = createWorkflowCoordinator({
            stateFilePath: join(dir, 'p0p1-regressions.json'),
            now: () => 80_000,
            resolveSessionFlavor: () => 'antigravity',
            resolveSessionDirectory: () => dir,
            goalBridge: createWorkflowGoalBridge({ homeDirectory: homeDir }),
            readTaskView: (parentId, taskId) => {
                const hit = liveTasks.get(taskId);
                return hit && hit.task.parentSessionId === parentId ? hit : undefined;
            },
            readBatchView: (parentId, batchId) => {
                const hit = liveBatches.get(batchId);
                return hit && hit.parentSessionId === parentId ? hit : undefined;
            },
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => true,
        });
        await coordinator.load();

        try {
            // P0-1: cannot overwrite an in-flight/unsealed council step by binding delegatedTaskId
            const startedCouncil = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-p0p1',
                mode: 'council',
                title: 'P0-1 盲评防绕过',
                batchId: 'batch-live',
            });
            expect(startedCouncil.success).toBe(true);
            const hijackAttempt = await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-p0p1',
                nodeId: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
                status: 'running',
                delegatedTaskId: 'task-done-decoy',
            });
            expect(hijackAttempt.success).toBe(false);
            expect(hijackAttempt.error).toContain('running, judging, or unsealed');
            expect(coordinator.getRun('sess-p0p1')!.nodes[1].delegationBatchId).toBe('batch-live');

            // Seal & complete council so we can proceed past gate_plan
            const sealedBatch: DelegationBatch = {
                ...runningBatch,
                status: 'sealed-no-judge',
                sealedRevision: 1,
                members: runningBatch.members.map(m => ({ ...m, status: 'completed', includedInSeal: true, result: { text: 'ok' } })),
            };
            liveBatches.set('batch-live', sealedBatch);
            await coordinator.onDelegationBatchUpdated(sealedBatch);

            // Bind peer_history on master_final before gate_plan, then approve gate_plan
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-p0p1',
                nodeId: COUNCIL_NODE_IDS.MASTER_FINAL,
                status: 'done',
                delegatedTaskId: 'task-peer-history',
            });
            const gatePlan = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-p0p1',
                nodeId: COUNCIL_NODE_IDS.GATE_PLAN,
                prompt: '确认',
            });
            await coordinator.resolveGate({
                sessionId: 'sess-p0p1',
                runId: gatePlan.run!.runId,
                gateId: gatePlan.run!.nodes.find(n => n.id === COUNCIL_NODE_IDS.GATE_PLAN)!.gate!.gateId,
                decision: 'approve',
            });

            // Bind task-gate-check on code_review
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-p0p1',
                nodeId: COUNCIL_NODE_IDS.CODE_REVIEW,
                status: 'running',
                delegatedTaskId: 'task-gate-check',
            });

            // P1-5: same-version 'interrupted' -> 'completed' recovery MUST succeed
            await coordinator.onDelegatedTaskEvent({
                task: makeTask({ id: 'task-gate-check', parentSessionId: 'sess-p0p1', status: 'interrupted', error: 'worker restarted' }),
                version: 1,
                status: 'interrupted',
                attachParentHistory: false,
                error: 'worker restarted',
            });
            expect(coordinator.getRun('sess-p0p1')!.nodes.find(n => n.id === COUNCIL_NODE_IDS.CODE_REVIEW)!.status).toBe('failed');

            // P1-1: bloat-warning gate on an 'approve' verdict resolved with 'cancel' or 'grant-revision' MUST stay blocked (passed=false)
            const bloatApproveTask = makeTask({
                id: 'task-gate-check',
                parentSessionId: 'sess-p0p1',
                status: 'completed',
                version: 1,
                startedAt: 1_000,
                result: { text: 'approved with bloat' },
                verdict: { decision: 'approve', effectiveDecision: 'approve', summary: 'looks ok', findings: [] },
                decisionGate: {
                    gateId: 'dg-1',
                    reason: 'bloat-warning',
                    headline: 'Diff grew abnormally',
                    blockingFindings: [],
                    recommendedAction: 'accept',
                    createdAt: 1_200,
                },
            });
            await coordinator.onDelegatedTaskEvent({
                task: bloatApproveTask,
                version: 1,
                status: 'completed',
                attachParentHistory: false,
            });
            const afterBloat = coordinator.getRun('sess-p0p1')!.nodes.find(n => n.id === COUNCIL_NODE_IDS.CODE_REVIEW)!;
            expect(afterBloat.status).toBe('failed');
            expect(afterBloat.dispatch?.verdict?.passed).toBe(false);
            expect(afterBloat.dispatch?.awaitingDecision).toBe(true);

            // Human resolves with 'grant-revision' -> MUST NOT falsely flip to passed=true / done!
            await coordinator.onDelegatedTaskEvent({
                task: {
                    ...bloatApproveTask,
                    decisionGate: {
                        ...bloatApproveTask.decisionGate!,
                        resolvedAt: 1_300,
                        resolution: { action: 'grant-revision', resolvedBy: 'human-app' },
                    },
                },
                version: 1,
                status: 'completed',
                attachParentHistory: false,
            });
            const afterGrant = coordinator.getRun('sess-p0p1')!.nodes.find(n => n.id === COUNCIL_NODE_IDS.CODE_REVIEW)!;
            expect(afterGrant.status).toBe('failed');
            expect(afterGrant.dispatch?.verdict?.passed).toBe(false);

            // Human accepts Round 1 gate -> now passes
            const acceptedRound1Gate = {
                ...bloatApproveTask.decisionGate!,
                resolvedAt: 1_350,
                resolution: { action: 'accept' as const, resolvedBy: 'human-app' as const },
            };
            await coordinator.onDelegatedTaskEvent({
                task: { ...bloatApproveTask, decisionGate: acceptedRound1Gate },
                version: 1,
                status: 'completed',
                attachParentHistory: false,
            });
            expect(coordinator.getRun('sess-p0p1')!.nodes.find(n => n.id === COUNCIL_NODE_IDS.CODE_REVIEW)!.status).toBe('done');

            // P1-2: Round 2 starts at startedAt=2000 with blocking P0=1 while task.decisionGate still carries Round 1's accepted gate (createdAt=1200) -> MUST NOT force passed=true!
            await coordinator.onDelegatedTaskEvent({
                task: makeTask({
                    id: 'task-gate-check',
                    parentSessionId: 'sess-p0p1',
                    status: 'completed',
                    version: 2,
                    startedAt: 2_000,
                    verdict: {
                        decision: 'request-changes',
                        effectiveDecision: 'request-changes',
                        summary: 'P0 found in round 2',
                        findings: [{ id: 'p0', severity: 'P0', title: 'bug', impact: 'high' }],
                    },
                    decisionGate: acceptedRound1Gate,
                }),
                version: 2,
                status: 'completed',
                attachParentHistory: false,
            });
            const afterR2 = coordinator.getRun('sess-p0p1')!.nodes.find(n => n.id === COUNCIL_NODE_IDS.CODE_REVIEW)!;
            expect(afterR2.status).toBe('failed');
            expect(afterR2.dispatch?.round).toBe(2);
            expect(afterR2.dispatch?.verdict?.passed).toBe(false);

            // P1-6: Mutating pre-gate_plan task in liveTasks MUST NOT mutate master_final when activating gate_final
            liveTasks.set('task-peer-history', {
                task: makeTask({ id: 'task-peer-history', parentSessionId: 'sess-p0p1', version: 2, status: 'failed', error: 'late failure' }),
                attachParentHistory: true,
            });
            const finalGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-p0p1',
                nodeId: COUNCIL_NODE_IDS.GATE_FINAL,
                prompt: '最终确认',
            });
            expect(finalGate.success).toBe(true);
            expect(finalGate.run!.nodes.find(n => n.id === COUNCIL_NODE_IDS.MASTER_FINAL)!.status).toBe('done');
            expect(finalGate.run!.nodes.find(n => n.id === COUNCIL_NODE_IDS.MASTER_FINAL)!.dispatch?.round).toBe(1);

            // P1-4: Inner parallel blind council completing on a mode="goal" running GFT node MUST keep it running (not premature done)
            const goalBatch: DelegationBatch = {
                ...sealedBatch,
                id: 'batch-goal-inner',
                parentSessionId: 'sess-goal-inner',
            };
            liveBatches.set('batch-goal-inner', goalBatch);
            const goalStart = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-goal-inner',
                mode: 'goal',
                title: 'P1-4 Goal Inner Council',
                featurePath,
            });
            expect(goalStart.success).toBe(true);
            const gBdGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-goal-inner',
                nodeId: GOAL_NODE_IDS.GATE_BREAKDOWN,
                prompt: '确认拆解',
            });
            await coordinator.resolveGate({
                sessionId: 'sess-goal-inner',
                runId: gBdGate.run!.runId,
                gateId: gBdGate.run!.nodes[1].gate!.gateId,
                decision: 'approve',
            });
            const task1NodeId = goalTaskNodeId('GFT-one11111');
            const boundGoalCouncil = await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-goal-inner',
                nodeId: task1NodeId,
                status: 'running',
                delegationBatchId: 'batch-goal-inner',
            });
            expect(boundGoalCouncil.success).toBe(true);
            const goalTask1AfterCouncil = boundGoalCouncil.run!.nodes.find(n => n.id === task1NodeId)!;
            expect(goalTask1AfterCouncil.status).toBe('running');
            expect(goalTask1AfterCouncil.council?.sealed).toBe(true);
            expect(boundGoalCouncil.run!.activeNodeId).toBe(task1NodeId);
            expect(coordinator.getBoundBatchIds('sess-goal-inner')).toEqual([]);
        } finally {
            coordinator.dispose();
        }
    });

    it('refreshes bound code_review node when human resolves its Decision Gate while gate_final is awaiting-human without clobbering gate_final or curated summary', async () => {
        let clock = 100_000;
        const published: WorkflowRunV1[] = [];
        const liveTasks = new Map<string, { task: DelegatedTask; attachParentHistory?: boolean }>();

        const coordinator = createWorkflowCoordinator({
            stateFilePath: join(dir, 'workflow-gate-sync.json'),
            now: () => (clock += 100),
            publishWorkflowRun: async (_sid, run) => { published.push(structuredClone(run)); },
            deliverSessionMessage: async () => true,
            isWorkerAlive: () => true,
            readTaskView: (_sid, taskId) => liveTasks.get(taskId),
        });
        await coordinator.load();
        try {
            const started = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-dg-sync',
                mode: 'handoff',
                title: 'Code Review Decision Gate Sync',
            });
            expect(started.success).toBe(true);

            // Advance past gate_plan
            const planGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-dg-sync',
                nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
                prompt: '确认方案',
            });
            await coordinator.resolveGate({
                sessionId: 'sess-dg-sync',
                runId: planGate.run!.runId,
                gateId: planGate.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_PLAN)!.gate!.gateId,
                decision: 'approve',
            });

            // Bind code_review to a delegated task that hits a worker-blocked malformed-verdict Decision Gate
            const blockedTask: DelegatedTask = {
                id: 'task-cr-malformed',
                parentSessionId: 'sess-dg-sync',
                roleId: 'route:codex',
                roleName: 'codex',
                agent: 'codex',
                title: 'Code Review',
                status: 'completed',
                version: 1,
                startedAt: 100_200,
                updatedAt: 100_500,
                finishedAt: 100_500,
                resultAvailable: true,
                prompt: 'Read-only review',
                history: [],
                result: { text: 'Raw first line of codex output\nDetails...' },
                decisionGate: {
                    gateId: 'dg-malformed-1',
                    reason: 'worker-blocked',
                    headline: 'Worker reported blocked: Malformed paws-verdict block (checks must be an object)',
                    blockingFindings: [],
                    recommendedAction: 'grant-revision',
                    createdAt: 100_500,
                },
            };
            liveTasks.set('task-cr-malformed', { task: blockedTask, attachParentHistory: false });

            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-dg-sync',
                nodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
                status: 'running',
                delegatedTaskId: 'task-cr-malformed',
                summary: '盲审完成，待确认格式告警',
            });
            const beforeGateFinal = coordinator.getRun('sess-dg-sync')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(beforeGateFinal.status).toBe('failed');
            expect(beforeGateFinal.dispatch?.awaitingDecision).toBe(true);
            expect(beforeGateFinal.error).toContain('Malformed paws-verdict');

            // Agent updates curated summary and opens gate_final -> run.status becomes 'awaiting-human'
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-dg-sync',
                nodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
                status: 'failed',
                summary: '实质结论 approve（0 P0/P1，1 P2），仅格式告警待拍板',
                error: 'Worker reported blocked: Malformed paws-verdict block (checks must be an object)',
            });
            const finalGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-dg-sync',
                nodeId: HANDOFF_NODE_IDS.GATE_FINAL,
                prompt: '请最终确认收口',
            });
            expect(finalGate.success).toBe(true);
            expect(finalGate.run!.status).toBe('awaiting-human');
            // Activating gate_final MUST preserve curated summary on the already-completed code_review node
            const crDuringGate = finalGate.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(crDuringGate.summary).toBe('实质结论 approve（0 P0/P1，1 P2），仅格式告警待拍板');
            expect(crDuringGate.status).toBe('failed');
            expect(crDuringGate.dispatch?.awaitingDecision).toBe(true);

            // Unrelated non-gate revision event during awaiting-human MUST still be ignored
            await coordinator.onDelegatedTaskEvent({
                task: { ...blockedTask, version: 2, status: 'running' },
                version: 2,
                status: 'running',
                attachParentHistory: false,
            });
            expect(coordinator.getRun('sess-dg-sync')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.dispatch?.round).toBe(1);

            // Human clicks Accept on code_review Decision Gate while gate_final is awaiting-human
            const acceptedTask: DelegatedTask = {
                ...blockedTask,
                decisionGate: {
                    ...blockedTask.decisionGate!,
                    resolvedAt: 101_000,
                    resolution: { action: 'accept', resolvedBy: 'human-app' },
                },
            };
            liveTasks.set('task-cr-malformed', { task: acceptedTask, attachParentHistory: false });
            await coordinator.onDelegatedTaskEvent({
                task: acceptedTask,
                version: 1,
                status: 'completed',
                attachParentHistory: false,
            });

            const afterAcceptRun = coordinator.getRun('sess-dg-sync')!;
            const crAfterAccept = afterAcceptRun.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(crAfterAccept.status).toBe('done');
            expect(crAfterAccept.error).toBeUndefined();
            expect(crAfterAccept.dispatch?.awaitingDecision).toBeUndefined();
            expect(crAfterAccept.summary).toBe('实质结论 approve（0 P0/P1，1 P2），仅格式告警待拍板');
            // Workflow run MUST stay awaiting-human on gate_final
            expect(afterAcceptRun.status).toBe('awaiting-human');
            expect(afterAcceptRun.activeNodeId).toBe(HANDOFF_NODE_IDS.GATE_FINAL);

            // P2-2: Async bloat-warning arriving on an already-done node during awaiting-human flips it back to failed without clobbering curated summary
            const bloatTask: DelegatedTask = {
                ...blockedTask,
                verdict: { decision: 'approve', effectiveDecision: 'approve', summary: 'Clean', findings: [] },
                decisionGate: {
                    gateId: 'dg-bloat-2',
                    reason: 'bloat-warning',
                    headline: 'Code growth alert: +600 net lines',
                    blockingFindings: [],
                    recommendedAction: 'accept',
                    createdAt: 101_500,
                },
            };
            liveTasks.set('task-cr-malformed', { task: bloatTask, attachParentHistory: false });
            await coordinator.onDelegatedTaskEvent({
                task: bloatTask,
                version: 1,
                status: 'completed',
                attachParentHistory: false,
            });
            const afterBloat = coordinator.getRun('sess-dg-sync')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(afterBloat.status).toBe('failed');
            expect(afterBloat.error).toContain('Code growth alert');
            expect(afterBloat.dispatch?.awaitingDecision).toBe(true);
            expect(afterBloat.dispatch?.verdict?.passed).toBe(false);
            expect(afterBloat.summary).toBe('实质结论 approve（0 P0/P1，1 P2），仅格式告警待拍板');
            expect(coordinator.getRun('sess-dg-sync')!.status).toBe('awaiting-human');

            // P2-2: grant-revision during awaiting-human clears awaitingDecision & bumps maxRounds while staying failed
            const grantedTask: DelegatedTask = {
                ...bloatTask,
                effectiveMaxVersions: 4,
                decisionGate: {
                    ...bloatTask.decisionGate!,
                    resolvedAt: 101_600,
                    resolution: { action: 'grant-revision', resolvedBy: 'human-app' },
                },
            };
            liveTasks.set('task-cr-malformed', { task: grantedTask, attachParentHistory: false });
            await coordinator.onDelegatedTaskEvent({
                task: grantedTask,
                version: 1,
                status: 'completed',
                attachParentHistory: false,
            });
            const afterGrant = coordinator.getRun('sess-dg-sync')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(afterGrant.status).toBe('failed');
            expect(afterGrant.dispatch?.awaitingDecision).toBeUndefined();
            expect(afterGrant.dispatch?.maxRounds).toBe(4);
            expect(afterGrant.dispatch?.verdict?.passed).toBe(false);

            // P2-2: republishSession reconciles a missed Decision Gate acceptance during awaiting-human,
            // AND P2-1: resolveGate('approve') reconciles an already-accepted Decision Gate before locking the run
            const reblockedTask: DelegatedTask = {
                ...bloatTask,
                decisionGate: { ...bloatTask.decisionGate!, gateId: 'dg-bloat-3', createdAt: 101_700 },
            };
            liveTasks.set('task-cr-malformed', { task: reblockedTask, attachParentHistory: false });
            await coordinator.onDelegatedTaskEvent({
                task: reblockedTask,
                version: 1,
                status: 'completed',
                attachParentHistory: false,
            });
            expect(coordinator.getRun('sess-dg-sync')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.dispatch?.awaitingDecision).toBe(true);

            // Update liveTasks to accepted WITHOUT firing onDelegatedTaskEvent -> republishSession catches it
            liveTasks.set('task-cr-malformed', {
                task: {
                    ...reblockedTask,
                    decisionGate: {
                        ...reblockedTask.decisionGate!,
                        resolvedAt: 101_800,
                        resolution: { action: 'accept', resolvedBy: 'human-app' },
                    },
                },
                attachParentHistory: false,
            });
            await coordinator.republishSession('sess-dg-sync');
            const afterRepublish = coordinator.getRun('sess-dg-sync')!;
            expect(afterRepublish.status).toBe('awaiting-human');
            expect(afterRepublish.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.status).toBe('done');
            expect(afterRepublish.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.dispatch?.verdict?.passed).toBe(true);

            // P2-1: Simulate bloat-warning + accept right before resolveGate('approve') without any intermediate event/republish
            const raceBlockedTask: DelegatedTask = {
                ...bloatTask,
                decisionGate: { ...bloatTask.decisionGate!, gateId: 'dg-bloat-4', createdAt: 101_900 },
            };
            liveTasks.set('task-cr-malformed', { task: raceBlockedTask, attachParentHistory: false });
            await coordinator.onDelegatedTaskEvent({
                task: raceBlockedTask,
                version: 1,
                status: 'completed',
                attachParentHistory: false,
            });
            expect(coordinator.getRun('sess-dg-sync')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.status).toBe('failed');
            liveTasks.set('task-cr-malformed', {
                task: {
                    ...raceBlockedTask,
                    decisionGate: {
                        ...raceBlockedTask.decisionGate!,
                        resolvedAt: 102_000,
                        resolution: { action: 'accept', resolvedBy: 'human-app' },
                    },
                },
                attachParentHistory: false,
            });
            const approvedFinal = await coordinator.resolveGate({
                sessionId: 'sess-dg-sync',
                runId: finalGate.run!.runId,
                gateId: finalGate.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_FINAL)!.gate!.gateId,
                decision: 'approve',
            });
            expect(approvedFinal.success).toBe(true);
            expect(approvedFinal.run!.status).toBe('completed');
            const crFinal = approvedFinal.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(crFinal.status).toBe('done');
            expect(crFinal.dispatch?.awaitingDecision).toBeUndefined();

            // P1-1: Trailing non-gate completed -> completed event (e.g. async diffStats) MUST NOT clobber curated summary
            await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-p1-summary',
                mode: 'handoff',
                title: 'Preserve Summary On DiffStats Event',
            });
            const diffTask: DelegatedTask = {
                id: 'task-diff-only',
                parentSessionId: 'sess-p1-summary',
                roleId: 'route:codex',
                roleName: 'codex',
                agent: 'codex',
                title: 'Implement',
                status: 'completed',
                version: 1,
                startedAt: 103_000,
                updatedAt: 103_200,
                finishedAt: 103_200,
                resultAvailable: true,
                prompt: 'Implement',
                history: [],
                result: { text: 'Raw worker line that should not overwrite curated summary' },
            };
            liveTasks.set('task-diff-only', { task: diffTask, attachParentHistory: true });
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-p1-summary',
                nodeId: HANDOFF_NODE_IDS.PEER_REVIEW,
                status: 'running',
                delegatedTaskId: 'task-diff-only',
            });
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-p1-summary',
                nodeId: HANDOFF_NODE_IDS.PEER_REVIEW,
                status: 'done',
                summary: '主控整理后的精简摘要',
            });
            // Async diffStats arrives as a second completed -> completed event with no decisionGate
            await coordinator.onDelegatedTaskEvent({
                task: { ...diffTask, diffStats: { filesChanged: 2, insertions: 20, deletions: 3, maxSingleFileNetGrowth: 15 } },
                version: 1,
                status: 'completed',
                attachParentHistory: true,
            });
            expect(coordinator.getRun('sess-p1-summary')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW)!.summary).toBe('主控整理后的精简摘要');

            // P2-2: Pre-resolved-gate node (peer_review before approved gate_plan) MUST NOT be mutated during gate_final awaiting-human
            const preGatePlanGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-p1-summary',
                nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
                prompt: '拍板方案',
            });
            await coordinator.resolveGate({
                sessionId: 'sess-p1-summary',
                runId: preGatePlanGate.run!.runId,
                gateId: preGatePlanGate.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_PLAN)!.gate!.gateId,
                decision: 'approve',
            });
            await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-p1-summary',
                nodeId: HANDOFF_NODE_IDS.GATE_FINAL,
                prompt: '终审',
            });
            await coordinator.onDelegatedTaskEvent({
                task: {
                    ...diffTask,
                    decisionGate: {
                        gateId: 'dg-pre-gate-plan',
                        reason: 'bloat-warning',
                        headline: 'Should be ignored behind resolved gate_plan',
                        blockingFindings: [],
                        recommendedAction: 'accept',
                        createdAt: 103_500,
                    },
                },
                version: 1,
                status: 'completed',
                attachParentHistory: true,
            });
            expect(coordinator.getRun('sess-p1-summary')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW)!.status).toBe('done');
        } finally {
            coordinator.dispose();
        }
    });

    it('tracks plan and delivery rounds independently, archives node round history, and supports mid-flow extra review insert + secondary loop', async () => {
        let nowMs = 200_000;
        const delivered: Array<{ sessionId: string; localId: string; text: string; displayText: string }> = [];
        const liveTasks = new Map<string, { task: DelegatedTask; attachParentHistory?: boolean }>();
        let workerAlive = true;
        let deliverShouldSucceed = true;

        const coordinator = createWorkflowCoordinator({
            stateFilePath: join(dir, 'workflow-loop-insert-state.json'),
            now: () => { nowMs += 100; return nowMs; },
            resolveSessionFlavor: () => 'antigravity',
            isWorkerAlive: () => workerAlive,
            readTaskView: (_sessionId, taskId) => liveTasks.get(taskId),
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async msg => {
                if (!deliverShouldSucceed) return false;
                delivered.push(msg);
                return true;
            },
        });
        await coordinator.load();

        try {
            const started = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-loop',
                mode: 'handoff',
                title: '抽屉交互改版',
            });
            expect(started.success).toBe(true);
            expect(started.run!.planRound).toBe(1);
            expect(started.run!.deliveryRound).toBe(1);

            // Revise once at gate_plan -> planRound becomes 2/2, deliveryRound stays 1/2
            const planGate1 = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
                prompt: '请拍板终稿 v1',
            });
            expect(planGate1.success).toBe(true);
            const planRevise1 = await coordinator.resolveGate({
                sessionId: 'sess-loop',
                runId: planGate1.run!.runId,
                gateId: planGate1.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_PLAN)!.gate!.gateId,
                decision: 'revise',
                note: '补充窄屏断点',
            });
            expect(planRevise1.success).toBe(true);
            expect(planRevise1.run!.planRound).toBe(2);
            expect(planRevise1.run!.deliveryRound).toBe(1);
            // peer_review should have archived round 1 into history when gate_plan revised
            const peerAfterRevise = planRevise1.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW)!;
            expect(peerAfterRevise.history).toHaveLength(1);

            // Second revise at gate_plan is blocked because planRound reached 2/2
            const planGate2 = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
                prompt: '请拍板终稿 v2',
            });
            const planReviseBlocked = await coordinator.resolveGate({
                sessionId: 'sess-loop',
                runId: planGate2.run!.runId,
                gateId: planGate2.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_PLAN)!.gate!.gateId,
                decision: 'revise',
            });
            expect(planReviseBlocked.success).toBe(false);
            expect(planReviseBlocked.error).toContain('2/2');

            // Approve gate_plan -> enters delivery phase (deliveryRound is still 1/2)
            const planApproved = await coordinator.resolveGate({
                sessionId: 'sess-loop',
                runId: planGate2.run!.runId,
                gateId: planGate2.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_PLAN)!.gate!.gateId,
                decision: 'approve',
            });
            expect(planApproved.success).toBe(true);
            expect(planApproved.run!.planRound).toBe(2);
            expect(planApproved.run!.deliveryRound).toBe(1);
            expect(planApproved.run!.round).toBe(1);

            // Dev round 1 completes -> Code Review round 1 fails with P1 -> Dev reopens (round 2) -> Code Review v2 passes
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.DEV_RELAY,
                status: 'done',
                summary: '第 1 轮前端实现完成',
                output: '初版抽屉组件',
            });
            const reviewTaskV1: DelegatedTask = {
                id: 'task-cr-loop',
                parentSessionId: 'sess-loop',
                title: 'Blind review',
                agent: 'codex',
                roleName: '只读盲审',
                status: 'completed',
                version: 1,
                startedAt: 201_100,
                finishedAt: 201_500,
                updatedAt: 201_500,
                resultAvailable: true,
                prompt: 'Blind review',
                history: [],
                result: { text: '[P1-1] 窄屏遮挡底栏' },
                verdict: {
                    decision: 'request-changes',
                    summary: '发现 1 个 P1 窄屏遮挡',
                    findings: [{ id: 'P1-1', severity: 'P1', title: '窄屏遮挡', impact: '按钮不可点', evidence: 'Drawer.tsx:42', suggestedFix: '增加底部留白' }],
                },
            };
            liveTasks.set('task-cr-loop', { task: reviewTaskV1, attachParentHistory: false });
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
                status: 'running',
                delegatedTaskId: 'task-cr-loop',
            });
            const crAfterV1 = coordinator.getRun('sess-loop')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(crAfterV1.status).toBe('failed');
            expect(crAfterV1.history).toBeUndefined();

            // Rebinding the exact same completed version should NOT create duplicate archived history
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
                status: 'running',
                delegatedTaskId: 'task-cr-loop',
            });
            expect(coordinator.getRun('sess-loop')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.history).toBeUndefined();

            // Developer reopens dev_relay to fix P1 -> round 1 is archived into dev_relay.history
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.DEV_RELAY,
                status: 'running',
                summary: '修复 P1 窄屏遮挡中',
            });
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.DEV_RELAY,
                status: 'done',
                summary: 'P1 已修复并补回归测试',
                output: '修复后 14/14 通过',
            });
            const devAfterFix = coordinator.getRun('sess-loop')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY)!;
            expect(devAfterFix.history).toHaveLength(1);
            expect(devAfterFix.history![0].round).toBe(1);
            expect(devAfterFix.history![0].summary).toBe('第 1 轮前端实现完成');

            // Code Review revision 2 passes -> round 1 P1 block is archived in code_review.history
            const reviewTaskV2: DelegatedTask = {
                ...reviewTaskV1,
                version: 2,
                startedAt: 202_000,
                finishedAt: 202_500,
                updatedAt: 202_500,
                result: { text: 'P1 已闭环，P2-1 样式建议自动放行' },
                verdict: {
                    decision: 'approve-with-notes',
                    effectiveDecision: 'approve-with-notes',
                    summary: 'P1 已闭环，自动放行',
                    findings: [{ id: 'P2-1', severity: 'P2', title: '样式 token', impact: '低', evidence: 'Drawer.tsx:10', suggestedFix: '复用 token' }],
                    p2OnlyAutoApproved: true,
                },
            };
            liveTasks.set('task-cr-loop', { task: reviewTaskV2, attachParentHistory: false });
            await coordinator.onDelegatedTaskEvent({
                task: reviewTaskV2,
                version: 2,
                status: 'completed',
                attachParentHistory: false,
            });
            const crAfterV2 = coordinator.getRun('sess-loop')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(crAfterV2.status).toBe('done');
            expect(crAfterV2.history).toHaveLength(1);
            expect(crAfterV2.history![0].status).toBe('failed');
            expect(crAfterV2.history![0].dispatch?.verdict?.p1).toBe(1);
            expect(crAfterV2.dispatch?.verdict?.passed).toBe(true);

            // Pause at gate_final: agent MCP insert MUST be rejected while awaiting human confirmation
            const finalGate1 = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.GATE_FINAL,
                prompt: '请确认交付结果',
            });
            expect(finalGate1.success).toBe(true);
            const agentInsertWhileGate = await coordinator.handleMcp({
                action: 'insert',
                sessionId: 'sess-loop',
                title: '试图绕过门禁',
                engine: 'claude',
            });
            expect(agentInsertWhileGate.success).toBe(false);

            // Human RPC insert fails cleanly and rolls back when wake fails
            deliverShouldSucceed = false;
            const failedWakeInsert = await coordinator.insertNode({
                sessionId: 'sess-loop',
                runId: finalGate1.run!.runId,
                title: '前端交互复核',
                engine: 'claude',
                contextMode: 'isolated-blind',
                note: '检查 Esc 焦点恢复',
            });
            expect(failedWakeInsert.success).toBe(false);
            expect(failedWakeInsert.wokeSession).toBe(false);
            expect(coordinator.getRun('sess-loop')!.nodes).toHaveLength(7);
            expect(coordinator.getRun('sess-loop')!.status).toBe('awaiting-human');

            // Human RPC insert succeeds when online -> inserts 6b before gate_final, clears gate_final, wakes parent
            deliverShouldSucceed = true;
            const humanInsert = await coordinator.insertNode({
                sessionId: 'sess-loop',
                runId: finalGate1.run!.runId,
                title: '前端交互复核',
                engine: 'claude',
                contextMode: 'isolated-blind',
                afterNodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
                note: '检查 Esc 焦点恢复',
            });
            expect(humanInsert.success).toBe(true);
            expect(humanInsert.wokeSession).toBe(true);
            expect(humanInsert.insertedNodeId).toBe('extra_review_1');
            expect(humanInsert.run!.nodes).toHaveLength(8);
            const insertedIdx = humanInsert.run!.nodes.findIndex(n => n.id === 'extra_review_1');
            const finalIdx = humanInsert.run!.nodes.findIndex(n => n.id === HANDOFF_NODE_IDS.GATE_FINAL);
            expect(insertedIdx).toBe(6);
            expect(finalIdx).toBe(7);
            expect(humanInsert.run!.nodes[insertedIdx].title).toBe('6b. 前端交互复核');
            expect(humanInsert.run!.nodes[insertedIdx].insertedBy).toBe('human-app');
            expect(humanInsert.run!.nodes[finalIdx].status).toBe('pending');
            expect(humanInsert.run!.nodes[finalIdx].gate).toBeUndefined();
            // Original code_review + its history stayed 100% intact
            expect(humanInsert.run!.nodes[5].history).toHaveLength(1);
            expect(delivered.at(-1)?.text).toContain('extra_review_1');
            expect(delivered.at(-1)?.text).toContain('检查 Esc 焦点恢复');

            // Agent can also insert another review step (6c) while workflow is running (not paused at a gate)
            const agentInsert = await coordinator.handleMcp({
                action: 'insert',
                sessionId: 'sess-loop',
                title: '无障碍专项检查',
                engine: 'antigravity',
                contextMode: 'isolated-blind',
                afterNodeId: 'extra_review_1',
            });
            expect(agentInsert.success).toBe(true);
            expect(agentInsert.insertedNodeId).toBe('extra_review_2');
            expect(agentInsert.run!.nodes.find(n => n.id === 'extra_review_2')!.title).toBe('6c. 无障碍专项检查');

            // Complete extra reviews, re-open gate_final, and verify delivery revise STILL works (deliveryRound 1 -> 2)
            await coordinator.handleMcp({ action: 'step', sessionId: 'sess-loop', nodeId: 'extra_review_1', status: 'done', summary: '6b 通过' });
            await coordinator.handleMcp({ action: 'step', sessionId: 'sess-loop', nodeId: 'extra_review_2', status: 'done', summary: '6c 通过' });
            const finalGate2 = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-loop',
                nodeId: HANDOFF_NODE_IDS.GATE_FINAL,
                prompt: '全部评审通过，请最终确认',
            });
            expect(finalGate2.success).toBe(true);
            const finalRevise = await coordinator.resolveGate({
                sessionId: 'sess-loop',
                runId: finalGate2.run!.runId,
                gateId: finalGate2.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_FINAL)!.gate!.gateId,
                decision: 'revise',
                note: '再微调下过渡时长',
            });
            expect(finalRevise.success).toBe(true);
            expect(finalRevise.run!.planRound).toBe(2);
            expect(finalRevise.run!.deliveryRound).toBe(2);
            // All review nodes between dev_relay and gate_final (code_review, extra_review_1, extra_review_2) archived & reset!
            expect(finalRevise.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.status).toBe('pending');
            expect(finalRevise.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.history).toHaveLength(2);
            expect(finalRevise.run!.nodes.find(n => n.id === 'extra_review_1')!.status).toBe('pending');
            expect(finalRevise.run!.nodes.find(n => n.id === 'extra_review_1')!.history).toHaveLength(1);
            expect(finalRevise.run!.nodes.find(n => n.id === 'extra_review_2')!.status).toBe('pending');
            expect(finalRevise.run!.nodes.find(n => n.id === 'extra_review_2')!.history).toHaveLength(1);
            expect(delivered.at(-1)?.text).toContain('extra_review_1');

            // Offline worker preflight rejects human insert without mutating state
            workerAlive = false;
            const offlineInsert = await coordinator.insertNode({
                sessionId: 'sess-loop',
                runId: finalRevise.run!.runId,
                title: '离线测试',
                engine: 'codex',
                contextMode: 'isolated-blind',
            });
            expect(offlineInsert.success).toBe(false);
            expect(offlineInsert.wokeSession).toBe(false);
        } finally {
            coordinator.dispose();
        }
    });

    it('covers P1/P2 invariants: no phantom archive on terminal step bind, human-inserted gate guard, legacy revise phase migration, concurrent RPC guard, and 64-char engine cap', async () => {
        let nowMs = 300_000;
        const liveTasks = new Map<string, { task: DelegatedTask; attachParentHistory?: boolean }>();
        let releaseWake: (() => void) | undefined;
        let onWakeEntered: (() => void) | undefined;
        let holdNextWake = false;

        const stateFilePath = join(dir, 'workflow-p1p2-invariants.json');
        // Seed a legacy persisted run (without planRound/deliveryRound) to verify P1-3 migration
        const legacyNodes = buildDefaultHandoffNodes({ primaryAgent: 'antigravity', now: 299_000 });
        legacyNodes[1] = { ...legacyNodes[1], status: 'done', summary: 'legacy peer done' };
        legacyNodes[2] = { ...legacyNodes[2], status: 'done', summary: 'legacy master done' };
        legacyNodes[3] = {
            ...legacyNodes[3],
            status: 'awaiting-human',
            gate: {
                gateId: 'legacy-gate-plan',
                kind: 'plan',
                prompt: '请拍板旧版流程',
                round: 1,
                maxRounds: 2,
                createdAt: 299_500,
            },
        };
        await writeFile(stateFilePath, JSON.stringify({
            version: 1,
            runs: {
                'sess-legacy': {
                    version: 1,
                    runId: 'wf-legacy',
                    sessionId: 'sess-legacy',
                    mode: 'handoff',
                    title: '旧版持久化流程',
                    status: 'awaiting-human',
                    round: 1,
                    maxRounds: 2,
                    activeNodeId: HANDOFF_NODE_IDS.GATE_PLAN,
                    nodes: legacyNodes,
                    createdAt: 299_000,
                    updatedAt: 299_500,
                },
            },
        }));

        const coordinator = createWorkflowCoordinator({
            stateFilePath,
            now: () => { nowMs += 100; return nowMs; },
            resolveSessionFlavor: () => 'antigravity',
            isWorkerAlive: () => true,
            readTaskView: (_sessionId, taskId) => liveTasks.get(taskId),
            publishWorkflowRun: async () => {},
            deliverSessionMessage: async () => {
                if (holdNextWake) {
                    holdNextWake = false;
                    await new Promise<void>(resolve => {
                        releaseWake = resolve;
                        onWakeEntered?.();
                    });
                }
                return true;
            },
        });
        await coordinator.load();

        try {
            // P1-3: Revising gate_plan on a legacy run populates BOTH planRound=2 AND deliveryRound=1
            const legacyRevise = await coordinator.resolveGate({
                sessionId: 'sess-legacy',
                runId: 'wf-legacy',
                gateId: 'legacy-gate-plan',
                decision: 'revise',
                note: '补充边界',
            });
            expect(legacyRevise.success).toBe(true);
            expect(legacyRevise.run!.planRound).toBe(2);
            expect(legacyRevise.run!.deliveryRound).toBe(1);

            // P1-1: First-time step(status="done", delegatedTaskId="t1") must NOT fabricate phantom history
            const started = await coordinator.handleMcp({
                action: 'start',
                sessionId: 'sess-invariants',
                mode: 'handoff',
                title: 'P1 回归验证',
            });
            const gatePlan = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-invariants',
                nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
                prompt: '拍板方案',
            });
            await coordinator.resolveGate({
                sessionId: 'sess-invariants',
                runId: gatePlan.run!.runId,
                gateId: gatePlan.run!.nodes.find(n => n.id === HANDOFF_NODE_IDS.GATE_PLAN)!.gate!.gateId,
                decision: 'approve',
            });
            const t1: DelegatedTask = {
                id: 't-first-done',
                parentSessionId: 'sess-invariants',
                title: 'Dev task 1',
                agent: 'codex',
                roleName: '后端',
                status: 'completed',
                version: 1,
                startedAt: 300_500,
                finishedAt: 300_900,
                updatedAt: 300_900,
                resultAvailable: true,
                prompt: 'Implement backend',
                history: [],
                result: { text: 'Backend complete' },
            };
            const t2: DelegatedTask = {
                ...t1,
                id: 't-second-done',
                title: 'Dev task 2',
                result: { text: 'Backend round 2 complete' },
            };
            liveTasks.set('t-first-done', { task: t1, attachParentHistory: true });
            liveTasks.set('t-second-done', { task: t2, attachParentHistory: true });

            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-invariants',
                nodeId: HANDOFF_NODE_IDS.DEV_RELAY,
                status: 'done',
                summary: '首轮完成',
                delegatedTaskId: 't-first-done',
            });
            expect(coordinator.getRun('sess-invariants')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY)!.history).toBeUndefined();

            // Switching to t2 with status="done" archives t1 EXACTLY ONCE (not twice!)
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-invariants',
                nodeId: HANDOFF_NODE_IDS.DEV_RELAY,
                status: 'done',
                summary: '二轮完成',
                delegatedTaskId: 't-second-done',
            });
            const devAfterSwitch = coordinator.getRun('sess-invariants')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY)!;
            expect(devAfterSwitch.history).toHaveLength(1);
            expect(devAfterSwitch.history![0].dispatch?.taskId).toBe('t-first-done');

            // P2-1: New revision in-flight clears stale output & updates summary
            const crFailV1: DelegatedTask = {
                ...t1,
                id: 't-cr-clear',
                result: { text: '[P1-1] Old blocked output' },
                verdict: {
                    decision: 'request-changes',
                    summary: '旧 P1 阻断',
                    findings: [{ id: 'P1-1', severity: 'P1', title: 'bug', impact: 'high', evidence: 'a.ts:1', suggestedFix: 'fix' }],
                },
            };
            liveTasks.set('t-cr-clear', { task: crFailV1, attachParentHistory: false });
            await coordinator.handleMcp({
                action: 'step',
                sessionId: 'sess-invariants',
                nodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
                status: 'running',
                delegatedTaskId: 't-cr-clear',
            });
            expect(coordinator.getRun('sess-invariants')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!.output).toContain('Old blocked output');

            await coordinator.onDelegatedTaskEvent({
                task: { ...crFailV1, version: 2, status: 'running', verdict: undefined, result: undefined },
                version: 2,
                status: 'running',
                attachParentHistory: false,
            });
            const crInFlightV2 = coordinator.getRun('sess-invariants')!.nodes.find(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)!;
            expect(crInFlightV2.output).toBeUndefined();
            expect(crInFlightV2.history).toHaveLength(1);
            expect(crInFlightV2.history![0].output).toContain('Old blocked output');

            // P2-2: 64-char engine on insert stays <= 64 chars and passes WorkflowRunV1Schema
            const longEngineInsert = await coordinator.handleMcp({
                action: 'insert',
                sessionId: 'sess-invariants',
                title: '长引擎名测试',
                engine: 'x'.repeat(64),
                contextMode: 'isolated-blind',
            });
            expect(longEngineInsert.success).toBe(true);
            const insertedLong = longEngineInsert.run!.nodes.find(n => n.id === longEngineInsert.insertedNodeId)!;
            expect(insertedLong.engine!.length).toBeLessThanOrEqual(64);

            // P1-6 + P1-7: Concurrent human insert is rejected while wake is in flight,
            // AND agent calling action="gate" cannot auto-stamp an unexecuted human-app review as done
            await coordinator.handleMcp({ action: 'step', sessionId: 'sess-invariants', nodeId: HANDOFF_NODE_IDS.CODE_REVIEW, status: 'done' });
            await coordinator.handleMcp({ action: 'step', sessionId: 'sess-invariants', nodeId: longEngineInsert.insertedNodeId!, status: 'done' });
            const fg = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-invariants',
                nodeId: HANDOFF_NODE_IDS.GATE_FINAL,
                prompt: '准备终审',
            });
            holdNextWake = true;
            const wakeEntered = new Promise<void>(resolve => { onWakeEntered = resolve; });
            const firstInsertPromise = coordinator.insertNode({
                sessionId: 'sess-invariants',
                runId: fg.run!.runId,
                title: '人工追加盲审',
                engine: 'claude',
                contextMode: 'isolated-blind',
            });
            await wakeEntered;
            const overlappingInsert = await coordinator.insertNode({
                sessionId: 'sess-invariants',
                runId: fg.run!.runId,
                title: '并发重复插入',
                engine: 'codex',
                contextMode: 'isolated-blind',
            });
            expect(overlappingInsert.success).toBe(false);
            expect(overlappingInsert.error).toContain('进行中');
            releaseWake?.();
            const firstInsert = await firstInsertPromise;
            expect(firstInsert.success).toBe(true);

            // P1-7: Agent tries to immediately re-open gate_final without finishing the human-inserted step -> MUST fail!
            const prematureGate = await coordinator.handleMcp({
                action: 'gate',
                sessionId: 'sess-invariants',
                nodeId: HANDOFF_NODE_IDS.GATE_FINAL,
                prompt: '试图跳过人工追加评审',
            });
            expect(prematureGate.success).toBe(false);
            expect(prematureGate.error).toContain(firstInsert.insertedNodeId!);
            expect(coordinator.getRun('sess-invariants')!.nodes.find(n => n.id === firstInsert.insertedNodeId!)!.status).toBe('running');
        } finally {
            coordinator.dispose();
        }
    });
});
