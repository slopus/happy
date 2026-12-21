import { describe, expect, it } from 'vitest';
import {
    buildDefaultCouncilNodes,
    buildDefaultHandoffNodes,
    COUNCIL_NODE_IDS,
    findActiveWorkflowGateNode,
    formatWorkflowGateWakePrompt,
    HANDOFF_NODE_IDS,
    isWorkflowAwaitingHuman,
    resolveHandoffEngineLabels,
    WORKFLOW_MAX_ROUNDS_HARD_CAP,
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
});
