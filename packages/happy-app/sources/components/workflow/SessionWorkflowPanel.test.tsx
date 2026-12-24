import * as React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer lacks bundled TS declarations in this workspace.
import renderer from 'react-test-renderer';
import {
    buildDefaultCouncilNodes,
    buildDefaultHandoffNodes,
    buildGoalWorkflowNodes,
    COUNCIL_NODE_IDS,
    goalTaskNodeId,
    HANDOFF_NODE_IDS,
    type WorkflowRunV1,
} from '@slopus/happy-wire';
import { appThemes } from '@/themePacks';

const mocks = vi.hoisted(() => ({
    theme: null as any,
    machineActive: true,
    resolveGate: vi.fn(),
    insertNode: vi.fn(),
}));

vi.mock('react-native', () => {
    const createHost = (name: string) =>
        React.forwardRef(({ children, style, ...props }: any, ref: any) =>
            React.createElement(name, {
                ...props,
                ref,
                style: typeof style === 'function' ? style({ pressed: false }) : style,
            }, children));
    return {
        View: createHost('View'),
        Text: createHost('Text'),
        TextInput: createHost('TextInput'),
        Pressable: createHost('Pressable'),
        ScrollView: createHost('ScrollView'),
        ActivityIndicator: createHost('ActivityIndicator'),
        Platform: { OS: 'web', select: (spec: any) => spec.web ?? spec.default },
    };
});

vi.mock('@expo/vector-icons', () => ({
    Ionicons: (props: any) => React.createElement('Ionicons', props),
}));

vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: mocks.theme }),
    StyleSheet: {
        create: (factory: any) => new Proxy({}, {
            get: (_target, prop) => {
                const resolved = typeof factory === 'function' ? factory(mocks.theme) : factory;
                return resolved?.[prop as string];
            },
        }),
    },
}));

vi.mock('@/constants/Typography', () => ({
    Typography: { default: () => ({}), mono: () => ({}) },
}));

vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}:${JSON.stringify(params)}` : key,
}));

vi.mock('@/sync/storage', () => ({
    useMachine: () => (mocks.machineActive ? { active: true } : { active: false }),
}));

vi.mock('@/sync/ops', () => ({
    machineWorkflowResolveGate: (...args: any[]) => mocks.resolveGate(...args),
    machineWorkflowInsertNode: (...args: any[]) => mocks.insertNode(...args),
}));

vi.mock('../DesktopReadingWidth', () => ({
    useDesktopReadingWidth: () => 820,
}));

import { SessionWorkflowPanel } from './SessionWorkflowPanel';
import { SessionWorkflowHeaderPill } from './SessionWorkflowHeaderPill';
import { SessionWorkflowGateBanner } from './SessionWorkflowGateBanner';

function makeAwaitingPlanRun(overrides?: Partial<WorkflowRunV1>): WorkflowRunV1 {
    const nodes = buildDefaultHandoffNodes({ primaryAgent: 'antigravity', now: 1_000 });
    nodes[1] = {
        ...nodes[1],
        status: 'done',
        summary: '抓出 2 个 P1 风险',
        output: '详细审校报告内容：券版本校验与幂等键',
    };
    nodes[2] = { ...nodes[2], status: 'done', summary: '终稿 v1 已整理' };
    nodes[3] = {
        ...nodes[3],
        status: 'awaiting-human',
        summary: '请拍板终稿方案',
        gate: {
            gateId: 'gate-plan-1',
            kind: 'plan',
            prompt: '请确认是否按此终稿开干？',
            round: 1,
            maxRounds: 2,
            createdAt: 2_000,
        },
    };
    return {
        version: 1,
        runId: 'wf-1',
        sessionId: 'sess-1',
        mode: 'handoff',
        title: '优化下单链路',
        status: 'awaiting-human',
        round: 1,
        maxRounds: 2,
        activeNodeId: HANDOFF_NODE_IDS.GATE_PLAN,
        nodes,
        createdAt: 1_000,
        updatedAt: 2_000,
        ...overrides,
    };
}

describe('SessionWorkflowPanel & ginghamDark theme', () => {
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.theme = appThemes.ginghamDark;
        mocks.machineActive = true;
        mocks.resolveGate.mockReset();
        mocks.insertNode.mockReset();
    });

    it('renders all 7 handoff nodes, toggles inline node output, and submits human approval via RPC', async () => {
        const run = makeAwaitingPlanRun();
        const approvedRun: WorkflowRunV1 = {
            ...run,
            status: 'running',
            updatedAt: 3_000,
            nodes: run.nodes.map(n => (n.id === HANDOFF_NODE_IDS.GATE_PLAN ? { ...n, status: 'done' as const } : n)),
        };
        mocks.resolveGate.mockResolvedValueOnce({ success: true, run: approvedRun, wokeSession: true });

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run, machineId: 'machine-1' }),
            );
        });

        // Verify all 7 nodes exist
        for (const node of run.nodes) {
            expect(tree.root.findByProps({ testID: `workflow-node-${node.id}` })).toBeTruthy();
        }

        // Click completed peer_review node to reveal output inline
        expect(tree.root.findAllByProps({ testID: `workflow-node-output-${HANDOFF_NODE_IDS.PEER_REVIEW}` })).toHaveLength(0);
        await act(async () => {
            tree.root.findByProps({ testID: `workflow-node-toggle-${HANDOFF_NODE_IDS.PEER_REVIEW}` }).props.onPress();
        });
        const outputBox = tree.root.findByProps({ testID: `workflow-node-output-${HANDOFF_NODE_IDS.PEER_REVIEW}` });
        const outputText = outputBox.findAll((node: any) => typeof node.props?.children === 'string')
            .map((node: any) => node.props.children)
            .join('\n');
        expect(outputText).toContain('券版本校验与幂等键');

        // Enter optional note and click Approve
        await act(async () => {
            tree.root.findByProps({ testID: 'workflow-gate-note-input' }).props.onChangeText('优先做后端接口');
        });
        await act(async () => {
            await tree.root.findByProps({ testID: 'workflow-gate-approve' }).props.onPress();
        });

        expect(mocks.resolveGate).toHaveBeenCalledWith('machine-1', {
            sessionId: 'sess-1',
            runId: 'wf-1',
            gateId: 'gate-plan-1',
            decision: 'approve',
            note: '优先做后端接口',
        });
    });

    it('disables revise button when round reaches maxRounds=2 and uses ginghamDark theme tokens', async () => {
        const run = makeAwaitingPlanRun({ round: 2, maxRounds: 2 });
        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run, machineId: 'machine-1' }),
            );
        });

        const reviseBtn = tree.root.findByProps({ testID: 'workflow-gate-revise' });
        expect(reviseBtn.props.disabled).toBe(true);

        // Verify ginghamDark semantic tokens are consumed (no hardcoded default caramel background)
        const scrollView = tree.root.findByProps({ testID: 'session-workflow-scroll' });
        const flatStyle = Array.isArray(scrollView.props.style)
            ? Object.assign({}, ...scrollView.props.style.filter(Boolean))
            : scrollView.props.style;
        expect(flatStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.surface);

        // Verify transparentBackground respects host desktop skin surface
        let transparentTree!: any;
        await act(async () => {
            transparentTree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run, machineId: 'machine-1', transparentBackground: true }),
            );
        });
        const tScroll = transparentTree.root.findByProps({ testID: 'session-workflow-scroll' });
        const tStyle = Array.isArray(tScroll.props.style)
            ? Object.assign({}, ...tScroll.props.style.filter(Boolean))
            : tScroll.props.style;
        expect(tStyle.backgroundColor).toBe('transparent');
    });

    it('keeps header pill and gate banner completely hidden when no active workflow exists', async () => {
        let pillTree!: any;
        let bannerTree!: any;
        await act(async () => {
            pillTree = renderer.create(
                React.createElement(SessionWorkflowHeaderPill, { run: null, onPress: () => {} }),
            );
            bannerTree = renderer.create(
                React.createElement(SessionWorkflowGateBanner, { run: null, onOpenFlow: () => {} }),
            );
        });
        expect(pillTree.toJSON()).toBeNull();
        expect(bannerTree.toJSON()).toBeNull();

        const awaitingRun = makeAwaitingPlanRun();
        const onOpen = vi.fn();
        await act(async () => {
            bannerTree = renderer.create(
                React.createElement(SessionWorkflowGateBanner, { run: awaitingRun, onOpenFlow: onOpen }),
            );
        });
        await act(async () => {
            bannerTree.root.findByProps({ testID: 'session-workflow-gate-banner-open' }).props.onPress();
        });
        expect(onOpen).toHaveBeenCalledTimes(1);

        // Failed workflow renders dedicated failed label instead of running label
        const failedRun = makeAwaitingPlanRun({
            status: 'failed',
            nodes: makeAwaitingPlanRun().nodes.map(n => (
                n.id === HANDOFF_NODE_IDS.GATE_PLAN ? { ...n, status: 'pending' as const, gate: undefined } : n
            )),
        });
        await act(async () => {
            pillTree = renderer.create(
                React.createElement(SessionWorkflowHeaderPill, { run: failedRun, onPress: () => {} }),
            );
        });
        expect(
            pillTree.root.findByProps({ testID: 'session-workflow-header-pill' }).props.accessibilityLabel,
        ).toBe('workflow.headerPillFailed');
    });

    it('guards against rapid double-tap submission and surfaces rollback errors', async () => {
        const run = makeAwaitingPlanRun();
        let resolveRpc!: (val: any) => void;
        mocks.resolveGate.mockImplementationOnce(() => new Promise(resolve => { resolveRpc = resolve; }));

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run, machineId: 'machine-1' }),
            );
        });

        const approveBtn = tree.root.findByProps({ testID: 'workflow-gate-approve' });
        await act(async () => {
            // Fire two back-to-back taps before the first RPC resolves
            void approveBtn.props.onPress();
            void approveBtn.props.onPress();
        });
        expect(mocks.resolveGate).toHaveBeenCalledTimes(1);

        // Simulate daemon rollback error -> error alert renders and gate remains active
        await act(async () => {
            resolveRpc({
                success: false,
                run: { ...run, updatedAt: run.updatedAt + 10 },
                wokeSession: false,
                error: '主会话离线，未消耗轮次',
            });
        });
        const errorNode = tree.root.findByProps({ testID: 'workflow-gate-error' });
        expect(errorNode.props.children).toBe('主会话离线，未消耗轮次');
        expect(tree.root.findByProps({ testID: 'workflow-gate-approve' })).toBeTruthy();
    });

    it('renders unsealed Phase 1B council lanes with strict blind lock (never revealing unsealed outputs)', async () => {
        const nodes = buildDefaultCouncilNodes({ primaryAgent: 'antigravity', now: 1_000 });
        nodes[1] = {
            ...nodes[1],
            status: 'running',
            delegationBatchId: 'batch-1',
            summary: '1/3 已交卷（盲锁中）· 2 路思考中',
            council: {
                batchId: 'batch-1',
                batchMode: 'parallel-proposals',
                batchStatus: 'running',
                sealed: false,
                sealedRevision: 0,
                lanes: [
                    {
                        slotId: 'reviewer-A',
                        label: '视角 A · 架构保守派',
                        agent: 'codex',
                        status: 'completed',
                        // Even if a buggy payload included output before seal, UI must NOT display it.
                        output: 'SECRET_UNSEALED_PROPOSAL_A',
                    },
                    {
                        slotId: 'reviewer-B',
                        label: '视角 B · 体验激进派',
                        agent: 'antigravity',
                        status: 'running',
                    },
                ],
                judge: {
                    label: '匿名裁判',
                    agent: 'codex',
                    status: 'starting',
                    output: 'SECRET_UNSEALED_JUDGE',
                },
            },
        };
        const run: WorkflowRunV1 = {
            version: 1,
            runId: 'wf-council-1',
            sessionId: 'sess-1',
            mode: 'council',
            title: '并发讨论检索方案',
            status: 'running',
            round: 1,
            maxRounds: 2,
            activeNodeId: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
            nodes,
            createdAt: 1_000,
            updatedAt: 2_000,
        };

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run, machineId: 'machine-1' }),
            );
        });

        expect(tree.root.findByProps({ testID: `workflow-council-${COUNCIL_NODE_IDS.COUNCIL_PARALLEL}` })).toBeTruthy();
        expect(tree.root.findByProps({ testID: `workflow-council-seal-${COUNCIL_NODE_IDS.COUNCIL_PARALLEL}` })).toBeTruthy();

        // Clicking completed lane while unsealed must show locked tip, NEVER output
        await act(async () => {
            tree.root.findByProps({ testID: 'workflow-council-lane-reviewer-A' }).props.onPress();
        });
        const lockedBox = tree.root.findByProps({ testID: 'workflow-council-lane-locked-reviewer-A' });
        const lockedText = lockedBox.findAll((node: any) => typeof node.props?.children === 'string')
            .map((node: any) => node.props.children)
            .join('\n');
        expect(lockedText).toContain('workflow.councilLaneLockedTip');
        expect(lockedText).not.toContain('SECRET_UNSEALED_PROPOSAL_A');
        expect(tree.root.findAllByProps({ testID: 'workflow-council-lane-output-reviewer-A' })).toHaveLength(0);

        // Judge row is disabled before seal + completion and never renders secret judge text
        const judgeBtn = tree.root.findByProps({ testID: `workflow-council-judge-${COUNCIL_NODE_IDS.COUNCIL_PARALLEL}` });
        expect(judgeBtn.props.disabled).toBe(true);
        expect(JSON.stringify(tree.toJSON())).not.toContain('SECRET_UNSEALED_JUDGE');
    });

    it('unlocks sealed council lane outputs and anonymous judge synthesis under ginghamDark', async () => {
        const nodes = buildDefaultCouncilNodes({ primaryAgent: 'antigravity', now: 1_000 });
        nodes[1] = {
            ...nodes[1],
            status: 'done',
            delegationBatchId: 'batch-2',
            summary: '2/2 已原子封口 · 匿名裁判已汇合',
            council: {
                batchId: 'batch-2',
                batchMode: 'parallel-proposals',
                batchStatus: 'completed',
                sealed: true,
                sealedRevision: 1,
                lanes: [
                    {
                        slotId: 'reviewer-A',
                        label: '视角 A · 架构保守派',
                        agent: 'codex',
                        status: 'completed',
                        includedInSeal: true,
                        output: '方案 A：复用现有队列 + 最小变更',
                    },
                    {
                        slotId: 'reviewer-B',
                        label: '视角 B · 体验激进派',
                        agent: 'antigravity',
                        status: 'completed',
                        includedInSeal: true,
                        output: '方案 B：引入本地增量索引',
                    },
                ],
                judge: {
                    label: '匿名裁判',
                    agent: 'codex',
                    status: 'completed',
                    output: '裁决：A 与 B 结合，首版落 A 的稳态接口并预留 B 扩展点。',
                },
            },
        };
        const run: WorkflowRunV1 = {
            version: 1,
            runId: 'wf-council-2',
            sessionId: 'sess-1',
            mode: 'council',
            title: '并发讨论检索方案',
            status: 'running',
            round: 1,
            maxRounds: 2,
            activeNodeId: COUNCIL_NODE_IDS.MASTER_FINAL,
            nodes,
            createdAt: 1_000,
            updatedAt: 3_000,
        };

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run, machineId: 'machine-1' }),
            );
        });

        await act(async () => {
            tree.root.findByProps({ testID: 'workflow-council-lane-reviewer-B' }).props.onPress();
        });
        const laneOutput = tree.root.findByProps({ testID: 'workflow-council-lane-output-reviewer-B' });
        const laneText = laneOutput.findAll((node: any) => typeof node.props?.children === 'string')
            .map((node: any) => node.props.children)
            .join('\n');
        expect(laneText).toContain('方案 B：引入本地增量索引');

        await act(async () => {
            tree.root.findByProps({ testID: `workflow-council-judge-${COUNCIL_NODE_IDS.COUNCIL_PARALLEL}` }).props.onPress();
        });
        const judgeOutput = tree.root.findByProps({ testID: `workflow-council-judge-output-${COUNCIL_NODE_IDS.COUNCIL_PARALLEL}` });
        const judgeText = judgeOutput.findAll((node: any) => typeof node.props?.children === 'string')
            .map((node: any) => node.props.children)
            .join('\n');
        expect(judgeText).toContain('首版落 A 的稳态接口并预留 B 扩展点');

        // Confirm ginghamDark surface token is preserved on council panel
        const scrollView = tree.root.findByProps({ testID: 'session-workflow-scroll' });
        const flatStyle = Array.isArray(scrollView.props.style)
            ? Object.assign({}, ...scrollView.props.style.filter(Boolean))
            : scrollView.props.style;
        expect(flatStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.surface);
    });

    it('renders non-misleading seal banners and lane messages on failed-quorum and cancelled council batches', async () => {
        // 1. Failed quorum (sealed=true with 0 includedInSeal) must show councilSealFailed (NOT green unlocked) and hide excluded lane output
        const failedNodes = buildDefaultCouncilNodes({ primaryAgent: 'antigravity', now: 1_000 });
        failedNodes[1] = {
            ...failedNodes[1],
            status: 'failed',
            delegationBatchId: 'batch-failed',
            council: {
                batchId: 'batch-failed',
                batchMode: 'parallel-proposals',
                batchStatus: 'failed',
                sealed: true,
                sealedRevision: 1,
                lanes: [
                    {
                        slotId: 'reviewer-A',
                        label: '视角 A',
                        agent: 'codex',
                        status: 'completed',
                        includedInSeal: false,
                        output: 'EXCLUDED_SECRET_OUTPUT',
                    },
                    {
                        slotId: 'reviewer-B',
                        label: '视角 B',
                        agent: 'antigravity',
                        status: 'timed-out',
                    },
                ],
            },
        };
        const failedRun: WorkflowRunV1 = {
            version: 1,
            runId: 'wf-failed',
            sessionId: 'sess-1',
            mode: 'council',
            title: '失败批次',
            status: 'failed',
            round: 1,
            maxRounds: 2,
            activeNodeId: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
            nodes: failedNodes,
            createdAt: 1_000,
            updatedAt: 2_000,
        };

        let failedTree!: any;
        await act(async () => {
            failedTree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run: failedRun, machineId: 'machine-1' }),
            );
        });
        const failedBannerText = failedTree.root
            .findByProps({ testID: `workflow-council-seal-${COUNCIL_NODE_IDS.COUNCIL_PARALLEL}` })
            .findAll((node: any) => typeof node.props?.children === 'string')
            .map((node: any) => node.props.children)
            .join('\n');
        expect(failedBannerText).toContain('workflow.councilSealFailed');
        expect(failedBannerText).not.toContain('workflow.councilSealUnlocked');

        await act(async () => {
            failedTree.root.findByProps({ testID: 'workflow-council-lane-reviewer-A' }).props.onPress();
        });
        expect(JSON.stringify(failedTree.toJSON())).not.toContain('EXCLUDED_SECRET_OUTPUT');

        // 2. Cancelled pre-seal batch shows councilSealCancelled and cancelled lane does NOT show "Thinking…" tip
        const cancelledNodes = buildDefaultCouncilNodes({ primaryAgent: 'antigravity', now: 1_000 });
        cancelledNodes[1] = {
            ...cancelledNodes[1],
            status: 'failed',
            delegationBatchId: 'batch-cancelled',
            council: {
                batchId: 'batch-cancelled',
                batchMode: 'parallel-proposals',
                batchStatus: 'cancelled',
                sealed: false,
                sealedRevision: 0,
                lanes: [
                    {
                        slotId: 'reviewer-A',
                        label: '视角 A',
                        agent: 'codex',
                        status: 'cancelled',
                    },
                ],
            },
        };
        const cancelledRun: WorkflowRunV1 = {
            version: 1,
            runId: 'wf-cancelled',
            sessionId: 'sess-1',
            mode: 'council',
            title: '已取消批次',
            status: 'failed',
            round: 1,
            maxRounds: 2,
            activeNodeId: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
            nodes: cancelledNodes,
            createdAt: 1_000,
            updatedAt: 2_000,
        };

        let cancelledTree!: any;
        await act(async () => {
            cancelledTree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run: cancelledRun, machineId: 'machine-1' }),
            );
        });
        const cancelledBannerText = cancelledTree.root
            .findByProps({ testID: `workflow-council-seal-${COUNCIL_NODE_IDS.COUNCIL_PARALLEL}` })
            .findAll((node: any) => typeof node.props?.children === 'string')
            .map((node: any) => node.props.children)
            .join('\n');
        expect(cancelledBannerText).toContain('workflow.councilSealCancelled');

        await act(async () => {
            cancelledTree.root.findByProps({ testID: 'workflow-council-lane-reviewer-A' }).props.onPress();
        });
        const cancelledLaneText = cancelledTree.root
            .findByProps({ testID: 'workflow-council-lane-locked-reviewer-A' })
            .findAll((node: any) => typeof node.props?.children === 'string')
            .map((node: any) => node.props.children)
            .join('\n');
        expect(cancelledLaneText).toContain('workflow.councilLaneCancelled');
        expect(cancelledLaneText).not.toContain('workflow.councilLaneRunningTip');
    });

    it('renders unified Phase 2B goal header, file-memory rollover badges, handoff/mailbox dispatch bars, and Code Review verdicts (including minimal mock themes)', async () => {
        const gft1Id = goalTaskNodeId('GFT-a1b2c3d4');
        const gft2Id = goalTaskNodeId('GFT-e5f6g7h8');
        const gft3Id = goalTaskNodeId('GFT-i9j0k1l2');
        const nodes = buildGoalWorkflowNodes({
            primaryAgent: 'antigravity',
            now: 1_000,
            tasks: [
                { taskId: 'GFT-a1b2c3d4', title: '架构方案并行探讨', status: 'done', rolloverCount: 1 },
                { taskId: 'GFT-e5f6g7h8', title: '后端与前端核心实现', status: 'running', rolloverCount: 2 },
                { taskId: 'GFT-i9j0k1l2', title: '独立只读代码复核', status: 'blocked', rolloverCount: 0 },
            ],
        });
        // Task 1: file memory + Phase 1B parallel blind council coexist cleanly
        nodes[2] = {
            ...nodes[2],
            delegationBatchId: 'batch-gft-1',
            council: {
                batchId: 'batch-gft-1',
                batchMode: 'parallel-proposals',
                batchStatus: 'completed',
                sealed: true,
                sealedRevision: 1,
                lanes: [
                    { slotId: 'A', label: '视角 A', agent: 'codex', status: 'completed', includedInSeal: true, output: '方案 A' },
                    { slotId: 'B', label: '视角 B', agent: 'antigravity', status: 'completed', includedInSeal: true, output: '方案 B' },
                ],
            },
        };
        // Task 2: file memory · 2 + handoff-context dispatch returned
        nodes[3] = {
            ...nodes[3],
            delegatedTaskId: 'task-handoff-2',
            dispatch: {
                taskId: 'task-handoff-2',
                channel: 'handoff-context',
                agent: 'codex',
                roleName: '后端实现',
                status: 'completed',
                round: 1,
                maxRounds: 2,
            },
        };
        // Task 3: file memory + mailbox-blind Code Review blocking verdict
        nodes[4] = {
            ...nodes[4],
            status: 'failed',
            delegatedTaskId: 'task-review-3',
            dispatch: {
                taskId: 'task-review-3',
                channel: 'mailbox-blind',
                agent: 'codex',
                roleName: '独立只读审查',
                status: 'completed',
                round: 1,
                maxRounds: 3,
                verdict: { p0: 1, p1: 0, p2: 0, passed: false },
            },
        };

        const goalRun: WorkflowRunV1 = {
            version: 1,
            runId: 'wf-goal-2b',
            sessionId: 'sess-1',
            mode: 'goal',
            title: '多引擎统一协作视图',
            status: 'failed',
            round: 1,
            maxRounds: 2,
            activeNodeId: gft3Id,
            goal: { featurePath: '/tmp/goal/feature', lastSyncedAt: 2_000 },
            nodes,
            createdAt: 1_000,
            updatedAt: 2_000,
        };

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run: goalRun, machineId: 'machine-1' }),
            );
        });

        // Slot A: goal header subtitle
        expect(tree.root.findByProps({ testID: 'workflow-header-sub' }).props.children).toBe('workflow.goalHeaderSub');

        // Slot B: outer file-memory badge stays visible EVEN when council or dispatch is attached inside
        const textOf = (el: any) => el
            .findAll((n: any) => typeof n.type === 'string' && typeof n.props?.children === 'string')
            .map((n: any) => n.props.children)
            .join(' ');
        expect(textOf(tree.root.findByProps({ testID: `workflow-node-badge-${gft1Id}` }))).toContain('workflow.contextFileMemoryCount:{"count":1}');
        expect(textOf(tree.root.findByProps({ testID: `workflow-node-badge-${gft2Id}` }))).toContain('workflow.contextFileMemoryCount:{"count":2}');
        expect(textOf(tree.root.findByProps({ testID: `workflow-node-badge-${gft3Id}` }))).toContain('workflow.contextFileMemory');

        // Slot C: hidden when node has no dispatch (Task 1 only has council)
        expect(tree.root.findAllByProps({ testID: `workflow-dispatch-${gft1Id}` })).toHaveLength(0);
        expect(tree.root.findByProps({ testID: `workflow-council-${gft1Id}` })).toBeTruthy();

        // Task 2: handoff-context dispatch bar + reply received
        expect(textOf(tree.root.findByProps({ testID: `workflow-dispatch-channel-${gft2Id}` }))).toBe('workflow.dispatchHandoff');
        expect(textOf(tree.root.findByProps({ testID: `workflow-dispatch-verdict-${gft2Id}` }))).toBe('workflow.dispatchReturned');

        // Task 3: mailbox-blind Code Review blocking verdict
        expect(textOf(tree.root.findByProps({ testID: `workflow-dispatch-channel-${gft3Id}` }))).toBe('workflow.dispatchMailbox');
        expect(textOf(tree.root.findByProps({ testID: `workflow-dispatch-verdict-${gft3Id}` }))).toContain('workflow.dispatchVerdictBlock:{"p0":1,"p1":0}');

        // Transition Task 3 to Round 2 pass (P0=0 P1=0 P2=2) and render under a minimal mock theme (omits box/success/textLink/textDestructive/surfaceSelected)
        mocks.theme = {
            colors: {
                accent: '#000',
                divider: '#333',
                surface: '#111',
                surfaceHigh: '#222',
                surfacePressed: '#2a2a2a',
                text: '#fff',
                textSecondary: '#aaa',
                button: { primary: { background: '#444', tint: '#fff' } },
            },
        };
        const passedRun: WorkflowRunV1 = {
            ...goalRun,
            status: 'running',
            updatedAt: 3_000,
            nodes: goalRun.nodes.map(n => (
                n.id === gft3Id
                    ? {
                        ...n,
                        status: 'done' as const,
                        dispatch: {
                            ...n.dispatch!,
                            round: 2,
                            verdict: { p0: 0, p1: 0, p2: 2, passed: true, autoApproved: true },
                        },
                    }
                    : n
            )),
        };

        let minimalTree!: any;
        await act(async () => {
            minimalTree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run: passedRun, machineId: 'machine-1' }),
            );
        });
        expect(textOf(minimalTree.root.findByProps({ testID: `workflow-dispatch-verdict-${gft3Id}` }))).toContain(
            'workflow.dispatchVerdictPass:{"p0":0,"p1":0,"p2":2}',
        );

        // Verify P2-3 specialized states: waiting-for-input, awaitingDecision (without verdict), and P0=0 P1=0 checks-failed block
        const edgeRun: WorkflowRunV1 = {
            ...goalRun,
            updatedAt: 4_000,
            nodes: goalRun.nodes.map(n => {
                if (n.id === gft1Id) {
                    return {
                        ...n,
                        delegationBatchId: undefined,
                        council: undefined,
                        status: 'running' as const,
                        delegatedTaskId: 'task-wait-input',
                        dispatch: {
                            taskId: 'task-wait-input',
                            channel: 'handoff-context' as const,
                            agent: 'codex',
                            status: 'waiting-for-input' as const,
                            round: 1,
                        },
                    };
                }
                if (n.id === gft2Id) {
                    return {
                        ...n,
                        status: 'failed' as const,
                        dispatch: {
                            taskId: 'task-bloat-gate',
                            channel: 'handoff-context' as const,
                            agent: 'codex',
                            status: 'completed' as const,
                            round: 1,
                            awaitingDecision: true,
                        },
                    };
                }
                if (n.id === gft3Id) {
                    return {
                        ...n,
                        status: 'failed' as const,
                        dispatch: {
                            taskId: 'task-checks-failed',
                            channel: 'mailbox-blind' as const,
                            agent: 'codex',
                            status: 'completed' as const,
                            round: 1,
                            verdict: { p0: 0, p1: 0, p2: 0, passed: false },
                        },
                    };
                }
                return n;
            }),
        };
        let edgeTree!: any;
        await act(async () => {
            edgeTree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run: edgeRun, machineId: 'machine-1' }),
            );
        });
        expect(textOf(edgeTree.root.findByProps({ testID: `workflow-dispatch-verdict-${gft1Id}` }))).toBe('workflow.dispatchWaitingInput');
        expect(textOf(edgeTree.root.findByProps({ testID: `workflow-dispatch-verdict-${gft2Id}` }))).toBe('workflow.dispatchAwaitingDecision');
        expect(textOf(edgeTree.root.findByProps({ testID: `workflow-dispatch-verdict-${gft3Id}` }))).toBe('workflow.dispatchVerdictBlockGeneric');
    });

    it('renders phase-split rounds, revision loop zone with round history switching, and mid-flow extra review insert form', async () => {
        const textOf = (el: any): string =>
            el.findAll((node: any) => typeof node.props?.children === 'string')
                .map((node: any) => node.props.children)
                .join(' ');

        // During early plan gate, loop zone and "+ 追加评审" must stay completely hidden
        const earlyPlanRun = makeAwaitingPlanRun({ planRound: 1, deliveryRound: 1 });
        let earlyTree!: any;
        await act(async () => {
            earlyTree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run: earlyPlanRun, machineId: 'machine-1' }),
            );
        });
        expect(earlyTree.root.findAllByProps({ testID: 'workflow-loop-zone' })).toHaveLength(0);
        expect(earlyTree.root.findAllByProps({ testID: 'workflow-add-review-trigger' })).toHaveLength(0);
        expect(textOf(earlyTree.root.findByProps({ testID: 'workflow-round-pill' }))).toContain(
            'workflow.roundBadgePlanDelivery:{"planRound":1,"deliveryRound":1,"maxRounds":2}',
        );

        // Delivery phase after a P1 revision loop: planRound=2, deliveryRound=1 -> gate_final revise is STILL enabled
        const nodes = buildDefaultHandoffNodes({ primaryAgent: 'antigravity', now: 1_000 });
        nodes[1] = { ...nodes[1], status: 'done' };
        nodes[2] = { ...nodes[2], status: 'done' };
        nodes[3] = {
            ...nodes[3],
            status: 'done',
            gate: {
                gateId: 'gate-plan-1',
                kind: 'plan',
                prompt: '确认方案',
                round: 2,
                maxRounds: 2,
                createdAt: 1_200,
                resolution: { decision: 'approve', resolvedBy: 'human-app', resolvedAt: 1_300 },
            },
        };
        nodes[4] = {
            ...nodes[4],
            status: 'done',
            summary: '第 2 轮修复 P1 窄屏遮挡',
            history: [
                {
                    round: 1,
                    status: 'done',
                    summary: '第 1 轮初版实现',
                    output: '初版抽屉组件',
                    recordedAt: 1_500,
                },
            ],
        };
        nodes[5] = {
            ...nodes[5],
            status: 'done',
            summary: '第 2 轮复审放行',
            output: '第 2 轮复审正文：P1 已闭环',
            delegatedTaskId: 'task-cr-1',
            dispatch: {
                taskId: 'task-cr-1',
                channel: 'mailbox-blind',
                agent: 'codex',
                status: 'completed',
                round: 2,
                maxRounds: 2,
                verdict: { p0: 0, p1: 0, p2: 1, passed: true, autoApproved: true },
            },
            history: [
                {
                    round: 1,
                    status: 'failed',
                    summary: '第 1 轮拦回 P1=1',
                    output: '[P1-1] 窄屏抽屉遮挡底栏',
                    error: '窄屏遮挡底栏',
                    dispatch: {
                        taskId: 'task-cr-1',
                        channel: 'mailbox-blind',
                        agent: 'codex',
                        status: 'completed',
                        round: 1,
                        maxRounds: 2,
                        verdict: { p0: 0, p1: 1, p2: 0, passed: false },
                    },
                    recordedAt: 1_800,
                },
            ],
        };
        nodes[6] = {
            ...nodes[6],
            status: 'awaiting-human',
            summary: '等待最终确认',
            gate: {
                gateId: 'gate-final-1',
                kind: 'final',
                prompt: '确认收口？',
                round: 1,
                maxRounds: 2,
                createdAt: 2_500,
            },
        };
        const deliveryRun: WorkflowRunV1 = {
            version: 1,
            runId: 'wf-loop-ui',
            sessionId: 'sess-loop-ui',
            mode: 'handoff',
            title: '详情抽屉改版',
            status: 'awaiting-human',
            round: 1,
            maxRounds: 2,
            planRound: 2,
            deliveryRound: 1,
            activeNodeId: HANDOFF_NODE_IDS.GATE_FINAL,
            nodes,
            createdAt: 1_000,
            updatedAt: 2_500,
        };

        const insertedRun: WorkflowRunV1 = {
            ...deliveryRun,
            status: 'running',
            activeNodeId: 'extra_review_1',
            updatedAt: 3_000,
            nodes: [
                ...deliveryRun.nodes.slice(0, 6),
                {
                    id: 'extra_review_1',
                    title: '6b. 前端交互复核',
                    engine: 'Gemini 只读',
                    contextMode: 'isolated-blind',
                    status: 'running',
                    summary: '追加评审重点：检查 Esc 焦点',
                    insertedAt: 3_000,
                    insertedBy: 'human-app',
                    startedAt: 3_000,
                },
                { ...deliveryRun.nodes[6], status: 'pending', gate: undefined },
            ],
        };
        mocks.insertNode.mockResolvedValueOnce({
            success: true,
            run: insertedRun,
            insertedNodeId: 'extra_review_1',
            wokeSession: true,
        });

        let tree!: any;
        await act(async () => {
            tree = renderer.create(
                React.createElement(SessionWorkflowPanel, { run: deliveryRun, machineId: 'machine-1' }),
            );
        });

        // Phase-split pill & delivery revise button stays enabled even though planRound=2
        expect(textOf(tree.root.findByProps({ testID: 'workflow-round-pill' }))).toContain(
            'workflow.roundBadgePlanDelivery:{"planRound":2,"deliveryRound":1,"maxRounds":2}',
        );
        expect(tree.root.findByProps({ testID: 'workflow-gate-revise' }).props.disabled).toBe(false);

        // Loop zone + round history pills appear
        expect(tree.root.findByProps({ testID: 'workflow-loop-zone' })).toBeTruthy();
        expect(tree.root.findByProps({ testID: `workflow-node-history-${HANDOFF_NODE_IDS.CODE_REVIEW}` })).toBeTruthy();
        expect(textOf(tree.root.findByProps({ testID: `workflow-dispatch-verdict-${HANDOFF_NODE_IDS.CODE_REVIEW}` }))).toContain(
            'workflow.dispatchVerdictPass:{"p0":0,"p1":0,"p2":1}',
        );

        // Switch to archived Round 1 -> swaps verdict to blocked P1=1 and reveals Round 1 output inline
        await act(async () => {
            tree.root.findByProps({ testID: `workflow-node-round-${HANDOFF_NODE_IDS.CODE_REVIEW}-1` }).props.onPress();
        });
        expect(textOf(tree.root.findByProps({ testID: `workflow-dispatch-verdict-${HANDOFF_NODE_IDS.CODE_REVIEW}` }))).toContain(
            'workflow.dispatchVerdictBlock:{"p0":0,"p1":1}',
        );
        expect(textOf(tree.root.findByProps({ testID: `workflow-node-output-${HANDOFF_NODE_IDS.CODE_REVIEW}` }))).toContain(
            '[P1-1] 窄屏抽屉遮挡底栏',
        );

        // Open "+ 追加评审" form, verify all 4 supported coding agents (including antigravity), select antigravity & submit
        await act(async () => {
            tree.root.findByProps({ testID: 'workflow-add-review-trigger' }).props.onPress();
        });
        expect(tree.root.findByProps({ testID: 'workflow-add-review-form' })).toBeTruthy();
        for (const agentId of ['codex', 'claude', 'opencode', 'antigravity']) {
            expect(tree.root.findByProps({ testID: `workflow-add-review-engine-${agentId}` })).toBeTruthy();
        }
        await act(async () => {
            tree.root.findByProps({ testID: 'workflow-add-review-title-input' }).props.onChangeText('前端交互复核');
            tree.root.findByProps({ testID: 'workflow-add-review-engine-antigravity' }).props.onPress();
            tree.root.findByProps({ testID: 'workflow-add-review-note-input' }).props.onChangeText('检查 Esc 焦点');
        });
        await act(async () => {
            await tree.root.findByProps({ testID: 'workflow-add-review-submit' }).props.onPress();
        });

        expect(mocks.insertNode).toHaveBeenCalledWith('machine-1', {
            sessionId: 'sess-loop-ui',
            runId: 'wf-loop-ui',
            title: '前端交互复核',
            engine: 'antigravity',
            contextMode: 'isolated-blind',
            afterNodeId: HANDOFF_NODE_IDS.CODE_REVIEW,
            note: '检查 Esc 焦点',
        });
        expect(tree.root.findByProps({ testID: 'workflow-node-extra_review_1' })).toBeTruthy();
        expect(tree.root.findByProps({ testID: 'workflow-node-inserted-extra_review_1' })).toBeTruthy();

        // P1-4 + P1-5: Pending post-revise round uses roundHistoryPending (never roundHistoryDone),
        // and returning to latest round unpins selection so future Round 3 renders live automatically.
        const pendingR2Nodes = deliveryRun.nodes.map(n => (n.id === HANDOFF_NODE_IDS.CODE_REVIEW
            ? {
                ...n,
                status: 'pending' as const,
                summary: '等待补改后复审',
                dispatch: undefined,
                output: undefined,
                history: n.history,
            }
            : n));
        let pendingTree!: any;
        await act(async () => {
            pendingTree = renderer.create(
                React.createElement(SessionWorkflowPanel, {
                    run: { ...deliveryRun, runId: 'wf-pending-r2', updatedAt: 4_000, nodes: pendingR2Nodes },
                    machineId: 'machine-1',
                }),
            );
        });
        expect(textOf(pendingTree.root.findByProps({ testID: `workflow-node-round-${HANDOFF_NODE_IDS.CODE_REVIEW}-2` }))).toContain(
            'workflow.roundHistoryPending',
        );

        // Click Round 1 then click back to latest Round 2 -> should unpin so Round 3 becomes active on update
        await act(async () => {
            pendingTree.root.findByProps({ testID: `workflow-node-round-${HANDOFF_NODE_IDS.CODE_REVIEW}-1` }).props.onPress();
        });
        await act(async () => {
            pendingTree.root.findByProps({ testID: `workflow-node-round-${HANDOFF_NODE_IDS.CODE_REVIEW}-2` }).props.onPress();
        });
        const round3Nodes = pendingR2Nodes.map(n => (n.id === HANDOFF_NODE_IDS.CODE_REVIEW
            ? {
                ...n,
                status: 'done' as const,
                summary: '第 3 轮最新结果',
                history: [
                    ...(n.history ?? []),
                    { round: 2, status: 'failed' as const, summary: '第 2 轮拦回', recordedAt: 4_500 },
                ],
            }
            : n));
        await act(async () => {
            pendingTree.update(
                React.createElement(SessionWorkflowPanel, {
                    run: { ...deliveryRun, runId: 'wf-pending-r2', updatedAt: 5_000, nodes: round3Nodes },
                    machineId: 'machine-1',
                }),
            );
        });
        expect(textOf(pendingTree.root.findByProps({ testID: `workflow-node-${HANDOFF_NODE_IDS.CODE_REVIEW}` }))).toContain(
            '第 3 轮最新结果',
        );
    });
});
