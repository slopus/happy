import * as React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer lacks bundled TS declarations in this workspace.
import renderer from 'react-test-renderer';
import {
    buildDefaultCouncilNodes,
    buildDefaultHandoffNodes,
    COUNCIL_NODE_IDS,
    HANDOFF_NODE_IDS,
    type WorkflowRunV1,
} from '@slopus/happy-wire';
import { appThemes } from '@/themePacks';

const mocks = vi.hoisted(() => ({
    theme: null as any,
    machineActive: true,
    resolveGate: vi.fn(),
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
});
