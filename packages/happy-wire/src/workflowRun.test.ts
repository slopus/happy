import { describe, expect, it } from 'vitest';
import {
    buildDefaultCouncilNodes,
    buildDefaultHandoffNodes,
    buildGoalWorkflowNodes,
    COUNCIL_NODE_IDS,
    findActiveWorkflowGateNode,
    formatWorkflowGateWakePrompt,
    formatWorkflowInsertNodeWakePrompt,
    GOAL_NODE_IDS,
    goalTaskNodeId,
    HANDOFF_NODE_IDS,
    hasDistinctWorkflowPhases,
    isWorkflowAwaitingHuman,
    resolveHandoffEngineLabels,
    resolveWorkflowGatePhase,
    resolveWorkflowPhaseRound,
    WORKFLOW_MAX_ROUNDS_HARD_CAP,
    WorkflowInsertNodeRpcRequestSchema,
    WorkflowMcpRequestSchema,
    WorkflowResolveGateRpcRequestSchema,
    WorkflowRunV1Schema,
} from './workflowRun';

describe('workflowRun wire protocol', () => {
    it('builds symmetric 7-step default handoff nodes for Gemini and Codex primaries', () => {
        const geminiNodes = buildDefaultHandoffNodes({ primaryAgent: 'antigravity', now: 1_000 });
        expect(geminiNodes).toHaveLength(7);
        expect(geminiNodes.map(n => n.id)).toEqual([
            HANDOFF_NODE_IDS.CLARIFY,
            HANDOFF_NODE_IDS.PEER_REVIEW,
            HANDOFF_NODE_IDS.MASTER_FINAL,
            HANDOFF_NODE_IDS.GATE_PLAN,
            HANDOFF_NODE_IDS.DEV_RELAY,
            HANDOFF_NODE_IDS.CODE_REVIEW,
            HANDOFF_NODE_IDS.GATE_FINAL,
        ]);
        expect(geminiNodes[0].status).toBe('done');
        expect(geminiNodes[1].status).toBe('running');
        expect(geminiNodes[1].engine).toBe('Codex');
        expect(geminiNodes[1].contextMode).toBe('hot-handoff');
        expect(geminiNodes[5].contextMode).toBe('isolated-blind');
        expect(geminiNodes[3].contextMode).toBe('human-gate');

        const codexNodes = buildDefaultHandoffNodes({ primaryAgent: 'codex', now: 2_000 });
        expect(codexNodes[0].engine).toBe('Codex');
        expect(codexNodes[1].engine).toBe('Gemini');
        expect(codexNodes[4].title).toContain('Codex 后端 → Gemini 前端');
    });

    it('resolves custom peer agent labels cleanly', () => {
        expect(resolveHandoffEngineLabels('claude', 'codex')).toEqual({
            primaryLabel: 'Claude',
            peerLabel: 'Codex',
            primaryKey: 'claude',
            peerKey: 'codex',
        });
    });

    it('strictly separates MCP actions from human-only resolve-gate RPC', () => {
        const mcpParsed = WorkflowMcpRequestSchema.safeParse({
            action: 'resolve-gate',
            sessionId: 'sess-1',
        });
        expect(mcpParsed.success).toBe(false);

        const validGate = WorkflowMcpRequestSchema.safeParse({
            action: 'gate',
            sessionId: 'sess-1',
            nodeId: HANDOFF_NODE_IDS.GATE_PLAN,
            kind: 'plan',
            prompt: '请确认终稿方案',
        });
        expect(validGate.success).toBe(true);

        const humanRpc = WorkflowResolveGateRpcRequestSchema.safeParse({
            sessionId: 'sess-1',
            runId: 'run-1',
            gateId: 'gate-1',
            decision: 'approve',
            note: '按此实施',
        });
        expect(humanRpc.success).toBe(true);
    });

    it('enforces maxRounds hard cap and validates awaiting-human state helpers', () => {
        const nodes = buildDefaultHandoffNodes({ now: 100 });
        nodes[3] = {
            ...nodes[3],
            status: 'awaiting-human',
            gate: {
                gateId: 'gate-plan-1',
                kind: 'plan',
                prompt: '请拍板确认方案',
                round: 1,
                maxRounds: WORKFLOW_MAX_ROUNDS_HARD_CAP,
                createdAt: 200,
            },
        };
        const run = WorkflowRunV1Schema.parse({
            version: 1,
            runId: 'wf-1',
            sessionId: 'sess-1',
            mode: 'handoff',
            title: '优化下单链路',
            status: 'awaiting-human',
            round: 1,
            maxRounds: 2,
            nodes,
            createdAt: 100,
            updatedAt: 200,
        });

        expect(isWorkflowAwaitingHuman(run)).toBe(true);
        expect(findActiveWorkflowGateNode(run)?.id).toBe(HANDOFF_NODE_IDS.GATE_PLAN);

        const overflow = WorkflowRunV1Schema.safeParse({ ...run, maxRounds: 3 });
        expect(overflow.success).toBe(false);

        const wake = formatWorkflowGateWakePrompt({
            run,
            node: nodes[3],
            decision: 'revise',
            note: '请补充库存回滚逻辑',
        });
        expect(wake.displayText).toContain('请补充库存回滚逻辑');
        expect(wake.text).toContain('<<<USER_NOTE>>>');
        expect(wake.text).toContain(HANDOFF_NODE_IDS.PEER_REVIEW);
    });

    it('builds council 7-step template, validates council batch snapshot & council revise wake prompt', () => {
        const nodes = buildDefaultCouncilNodes({ primaryAgent: 'antigravity', now: 500 });
        expect(nodes).toHaveLength(7);
        expect(nodes[1].id).toBe(COUNCIL_NODE_IDS.COUNCIL_PARALLEL);
        expect(nodes[1].contextMode).toBe('isolated-blind');
        expect(nodes[1].status).toBe('running');

        nodes[1] = {
            ...nodes[1],
            delegationBatchId: 'batch-1',
            council: {
                batchId: 'batch-1',
                batchMode: 'parallel-proposals',
                batchStatus: 'running',
                sealed: false,
                sealedRevision: 0,
                lanes: [
                    { slotId: 'reviewer-A', label: '视角 A · 产品', agent: 'antigravity', status: 'completed' },
                    { slotId: 'reviewer-B', label: '视角 B · 架构', agent: 'codex', status: 'running' },
                ],
            },
        };
        nodes[3] = {
            ...nodes[3],
            status: 'awaiting-human',
            gate: {
                gateId: 'gate-c1',
                kind: 'plan',
                prompt: '请确认 3 路盲评综合终稿',
                round: 1,
                maxRounds: 2,
                createdAt: 600,
            },
        };

        const run = WorkflowRunV1Schema.parse({
            version: 1,
            runId: 'wf-council-1',
            sessionId: 'sess-1',
            mode: 'council',
            title: '会员页多视角讨论',
            status: 'awaiting-human',
            round: 1,
            maxRounds: 2,
            nodes,
            createdAt: 500,
            updatedAt: 600,
        });

        expect(run.mode).toBe('council');
        expect(run.nodes[1].council?.lanes).toHaveLength(2);
        expect(run.nodes[1].council?.sealed).toBe(false);

        const wake = formatWorkflowGateWakePrompt({
            run,
            node: nodes[3],
            decision: 'revise',
            note: '加上降级边界讨论',
        });
        expect(wake.text).toContain('delegation_batch');
        expect(wake.text).toContain(COUNCIL_NODE_IDS.COUNCIL_PARALLEL);

        const startReq = WorkflowMcpRequestSchema.safeParse({
            action: 'start',
            sessionId: 'sess-1',
            mode: 'council',
            title: '会员页改版',
            batchId: 'batch-1',
        });
        expect(startReq.success).toBe(true);

        const stepReq = WorkflowMcpRequestSchema.safeParse({
            action: 'step',
            sessionId: 'sess-1',
            nodeId: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
            status: 'running',
            delegationBatchId: 'batch-2',
        });
        expect(stepReq.success).toBe(true);
    });

    it('builds Phase 2 goal-first-ops workflow nodes, validates sync/checkpoint/brief schemas, and formats breakdown wake prompts', () => {
        const nodes = buildGoalWorkflowNodes({
            primaryAgent: 'antigravity',
            now: 900,
            tasks: [
                { taskId: 'GFT-aaa11111', title: '01 · 后端协议', status: 'pending', rolloverCount: 0 },
                { taskId: 'GFT-bbb22222', title: '02 · 前端验证', status: 'running', summary: '推进中', rolloverCount: 2 },
            ],
        });
        expect(nodes.map(n => n.id)).toEqual([
            GOAL_NODE_IDS.BREAKDOWN,
            GOAL_NODE_IDS.GATE_BREAKDOWN,
            goalTaskNodeId('GFT-aaa11111'),
            goalTaskNodeId('GFT-bbb22222'),
            GOAL_NODE_IDS.GATE_FINAL,
        ]);
        expect(nodes[1].contextMode).toBe('human-gate');
        expect(nodes[2].goalTaskId).toBe('GFT-aaa11111');
        expect(nodes[3].status).toBe('running');
        expect(nodes[3].goalRolloverCount).toBe(2);

        // Resumed goal workflow omits breakdown gate and keeps final gate
        const resumedNodes = buildGoalWorkflowNodes({
            primaryAgent: 'codex',
            now: 950,
            resumedFromTaskId: 'GFT-bbb22222',
            tasks: [
                { taskId: 'GFT-aaa11111', title: '01 · 后端协议', status: 'done', rolloverCount: 1 },
                { taskId: 'GFT-bbb22222', title: '02 · 前端验证', status: 'running', rolloverCount: 2 },
            ],
        });
        expect(resumedNodes.map(n => n.id)).toEqual([
            GOAL_NODE_IDS.BREAKDOWN,
            'gft_aaa11111',
            'gft_bbb22222',
            GOAL_NODE_IDS.GATE_FINAL,
        ]);

        nodes[1] = {
            ...nodes[1],
            status: 'awaiting-human',
            gate: {
                gateId: 'gate-bd-1',
                kind: 'plan',
                prompt: '请确认这 2 项任务拆解',
                round: 1,
                maxRounds: 2,
                createdAt: 1_000,
            },
        };
        const run = WorkflowRunV1Schema.parse({
            version: 1,
            runId: 'wf-goal-1',
            sessionId: 'sess-1',
            mode: 'goal',
            title: '支付模块大重构',
            status: 'awaiting-human',
            round: 1,
            maxRounds: 2,
            goal: {
                featurePath: '/tmp/goal/projects/p/features/pay',
                projectTitle: 'Paws',
                featureTitle: '支付模块大重构',
                lastSyncedAt: 1_000,
            },
            nodes,
            createdAt: 900,
            updatedAt: 1_000,
        });

        const reviseWake = formatWorkflowGateWakePrompt({
            run,
            node: nodes[1],
            decision: 'revise',
            note: '把联调拆成独立任务',
        });
        expect(reviseWake.text).toContain('workflow_run(action="sync")');
        expect(reviseWake.text).toContain(GOAL_NODE_IDS.GATE_BREAKDOWN);

        const approveWake = formatWorkflowGateWakePrompt({
            run: { ...run, activeNodeId: 'gft_aaa11111' },
            node: nodes[1],
            decision: 'approve',
        });
        expect(approveWake.text).toContain('action="checkpoint"');

        expect(WorkflowMcpRequestSchema.safeParse({
            action: 'sync',
            sessionId: 'sess-1',
        }).success).toBe(true);
        expect(WorkflowMcpRequestSchema.safeParse({
            action: 'checkpoint',
            sessionId: 'sess-1',
            goalTaskId: 'GFT-aaa11111',
            checkpoint: {
                reason: '上下文接近上限，切新会话收尾',
                remaining: ['补齐单测', '跑 typecheck'],
                completed: ['完成核心接口'],
                checkpointId: 'cp-round-1',
            },
        }).success).toBe(true);
        expect(WorkflowMcpRequestSchema.safeParse({
            action: 'checkpoint',
            sessionId: 'sess-1',
            checkpoint: {
                reason: 'bad checkpointId',
                remaining: ['step 1'],
                checkpointId: '..',
            },
        }).success).toBe(false);
        expect(WorkflowMcpRequestSchema.safeParse({
            action: 'brief',
            sessionId: 'sess-1',
            goalTaskId: 'GFT-aaa11111',
        }).success).toBe(true);

        // Phase 2B node.dispatch projection validates handoff-context & mailbox-blind with Code Review verdict
        const withDispatch = WorkflowRunV1Schema.parse({
            ...run,
            nodes: run.nodes.map((node, idx) => (idx === 2
                ? {
                    ...node,
                    delegatedTaskId: 'task-review-1',
                    dispatch: {
                        taskId: 'task-review-1',
                        channel: 'mailbox-blind' as const,
                        agent: 'codex',
                        roleName: '只读审稿',
                        status: 'completed' as const,
                        round: 1,
                        maxRounds: 2,
                        verdict: {
                            p0: 0,
                            p1: 0,
                            p2: 2,
                            passed: true,
                            autoApproved: true,
                        },
                    },
                }
                : node)),
        });
        expect(withDispatch.nodes[2].dispatch?.channel).toBe('mailbox-blind');
        expect(withDispatch.nodes[2].dispatch?.verdict?.passed).toBe(true);
    });

    it('validates phase-split rounds, node round history, dynamic insert schemas, and insert wake prompt', () => {
        const nodes = buildDefaultHandoffNodes({ primaryAgent: 'antigravity', now: 1_000 });
        nodes[5] = {
            ...nodes[5],
            status: 'done',
            summary: 'P1 已闭环，自动放行',
            history: [
                {
                    round: 1,
                    status: 'failed',
                    summary: 'P0=0 · P1=1 · 窄屏抽屉遮挡',
                    output: '[P1-1] 窄屏遮挡底栏',
                    error: '窄屏遮挡底栏',
                    recordedAt: 1_500,
                },
            ],
        };
        const run = WorkflowRunV1Schema.parse({
            version: 1,
            runId: 'wf-loop-1',
            sessionId: 'sess-1',
            mode: 'handoff',
            title: '抽屉改版',
            status: 'running',
            round: 1,
            maxRounds: 2,
            planRound: 2,
            deliveryRound: 1,
            nodes,
            createdAt: 1_000,
            updatedAt: 2_000,
        });

        expect(hasDistinctWorkflowPhases(run)).toBe(true);
        expect(resolveWorkflowGatePhase('plan')).toBe('plan');
        expect(resolveWorkflowGatePhase('final')).toBe('delivery');
        expect(resolveWorkflowPhaseRound(run, 'plan')).toBe(2);
        expect(resolveWorkflowPhaseRound(run, 'delivery')).toBe(1);
        expect(run.nodes[5].history).toHaveLength(1);

        // MCP insert forbids human-gate spoofing and accepts isolated-blind/hot-handoff
        expect(WorkflowMcpRequestSchema.safeParse({
            action: 'insert',
            sessionId: 'sess-1',
            title: '前端视觉复核',
            engine: 'claude',
            contextMode: 'isolated-blind',
            afterNodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
        }).success).toBe(true);
        expect(WorkflowMcpRequestSchema.safeParse({
            action: 'insert',
            sessionId: 'sess-1',
            title: 'Fake Gate',
            contextMode: 'human-gate',
        }).success).toBe(false);

        // Human RPC insert validates supported coding agents including antigravity and codex
        expect(WorkflowInsertNodeRpcRequestSchema.safeParse({
            sessionId: 'sess-1',
            runId: 'wf-loop-1',
            title: '前端交互复核',
            engine: 'antigravity',
            contextMode: 'isolated-blind',
            note: '重点检查键盘焦点',
        }).success).toBe(true);
        expect(WorkflowInsertNodeRpcRequestSchema.safeParse({
            sessionId: 'sess-1',
            runId: 'wf-loop-1',
            title: '未知引擎',
            engine: 'unknown-bot',
        }).success).toBe(false);

        const wake = formatWorkflowInsertNodeWakePrompt({
            run,
            node: {
                id: 'extra_review_1',
                title: '6b. 前端交互复核',
                engine: 'Claude 只读',
                contextMode: 'isolated-blind',
                status: 'running',
                insertedAt: 2_500,
                insertedBy: 'human-app',
            },
            engine: 'claude',
            note: '重点检查 Esc 焦点恢复',
        });
        expect(wake.displayText).toContain('6b. 前端交互复核');
        expect(wake.text).toContain('<<<USER_NOTE>>>');
        expect(wake.text).toContain('attachParentHistory=false');
        expect(wake.text).toContain('extra_review_1');
        expect(wake.text).toContain('paws-verdict');
    });
});
