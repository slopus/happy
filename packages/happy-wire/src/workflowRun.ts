import { z } from 'zod';
import { supportedCodingAgentIds } from './codingAgents';

export const WORKFLOW_RUN_VERSION = 1 as const;
export const WORKFLOW_DEFAULT_MAX_ROUNDS = 2;
export const WORKFLOW_MAX_ROUNDS_HARD_CAP = 2;
export const WORKFLOW_MAX_NODES = 24;
export const WORKFLOW_GOAL_MAX_TASKS = 20;
export const WORKFLOW_NODE_HISTORY_MAX_ITEMS = 6;
export const WORKFLOW_NODE_TITLE_MAX_CHARS = 120;
export const WORKFLOW_NODE_SUMMARY_MAX_CHARS = 240;
export const WORKFLOW_NODE_OUTPUT_MAX_CHARS = 4_000;
export const WORKFLOW_COUNCIL_LANE_OUTPUT_MAX_CHARS = 2_000;
export const WORKFLOW_MCP_BRIEF_MAX_CHARS = 16_000;
export const WORKFLOW_GATE_PROMPT_MAX_CHARS = 400;
export const WORKFLOW_GATE_NOTE_MAX_CHARS = 2_000;

export const WorkflowModeSchema = z.enum(['handoff', 'council', 'goal']);
export type WorkflowMode = z.infer<typeof WorkflowModeSchema>;

export const WorkflowGoalTaskStatusSchema = z.enum([
    'pending',
    'running',
    'review',
    'done',
    'blocked',
    'unknown',
]);
export type WorkflowGoalTaskStatus = z.infer<typeof WorkflowGoalTaskStatusSchema>;

export const WorkflowGoalBindingV1Schema = z.object({
    featurePath: z.string().trim().min(1).max(2_048),
    projectTitle: z.string().trim().min(1).max(160).optional(),
    featureTitle: z.string().trim().min(1).max(160).optional(),
    resumedFromTaskId: z.string().trim().min(1).max(64).optional(),
    truncatedTaskCount: z.number().int().nonnegative().optional(),
    lastSyncedAt: z.number().int().nonnegative(),
}).strict();
export type WorkflowGoalBindingV1 = z.infer<typeof WorkflowGoalBindingV1Schema>;

export const WorkflowRolloverCheckpointInputSchema = z.object({
    reason: z.string().trim().min(1).max(400),
    remaining: z.array(z.string().trim().min(1).max(500)).min(1).max(30),
    completed: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
    artifacts: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
    pitfalls: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
    branch: z.string().trim().min(1).max(200).optional(),
    nextModel: z.string().trim().min(1).max(120).optional(),
    authorizationRef: z.string().trim().min(1).max(400).optional(),
    checkpointId: z.string().trim()
        .regex(/^[A-Za-z0-9._-]{1,128}$/, 'checkpointId must be 1-128 safe filename characters')
        .refine(v => !/^\.+$/.test(v), { message: 'checkpointId cannot be only dots' })
        .optional(),
}).strict();
export type WorkflowRolloverCheckpointInput = z.infer<typeof WorkflowRolloverCheckpointInputSchema>;

export const WorkflowCouncilLaneStatusSchema = z.enum([
    'starting',
    'running',
    'completed',
    'waiting-for-input',
    'failed',
    'cancelled',
    'timed-out',
]);
export type WorkflowCouncilLaneStatus = z.infer<typeof WorkflowCouncilLaneStatusSchema>;

export const WorkflowCouncilLaneV1Schema = z.object({
    slotId: z.string().trim().min(1).max(32),
    label: z.string().trim().min(1).max(120),
    agent: z.string().trim().min(1).max(64),
    status: WorkflowCouncilLaneStatusSchema,
    includedInSeal: z.boolean().optional(),
    output: z.string().max(WORKFLOW_COUNCIL_LANE_OUTPUT_MAX_CHARS).optional(),
    error: z.string().trim().max(400).optional(),
}).strict();
export type WorkflowCouncilLaneV1 = z.infer<typeof WorkflowCouncilLaneV1Schema>;

export const WorkflowCouncilJudgeV1Schema = z.object({
    label: z.string().trim().min(1).max(120),
    agent: z.string().trim().min(1).max(64),
    status: z.enum([
        'starting',
        'running',
        'waiting-for-input',
        'completed',
        'failed',
        'cancelled',
        'interrupted',
    ]),
    output: z.string().max(WORKFLOW_COUNCIL_LANE_OUTPUT_MAX_CHARS).optional(),
    error: z.string().trim().max(400).optional(),
}).strict();
export type WorkflowCouncilJudgeV1 = z.infer<typeof WorkflowCouncilJudgeV1Schema>;

export const WorkflowCouncilBatchV1Schema = z.object({
    batchId: z.string().trim().min(1).max(128),
    batchMode: z.enum(['blind-review', 'parallel-proposals']),
    batchStatus: z.enum([
        'running',
        'sealed',
        'judging',
        'completed',
        'sealed-no-judge',
        'failed',
        'cancelled',
    ]),
    sealed: z.boolean(),
    sealedRevision: z.number().int().nonnegative(),
    lanes: z.array(WorkflowCouncilLaneV1Schema).min(1).max(5),
    judge: WorkflowCouncilJudgeV1Schema.optional(),
}).strict();
export type WorkflowCouncilBatchV1 = z.infer<typeof WorkflowCouncilBatchV1Schema>;

export const WorkflowDispatchChannelSchema = z.enum([
    'handoff-context',
    'mailbox-blind',
]);
export type WorkflowDispatchChannel = z.infer<typeof WorkflowDispatchChannelSchema>;

export const WorkflowDispatchStatusSchema = z.enum([
    'starting',
    'running',
    'waiting-for-input',
    'completed',
    'failed',
    'cancelled',
    'interrupted',
]);
export type WorkflowDispatchStatus = z.infer<typeof WorkflowDispatchStatusSchema>;

export const WorkflowDispatchVerdictV1Schema = z.object({
    p0: z.number().int().nonnegative(),
    p1: z.number().int().nonnegative(),
    p2: z.number().int().nonnegative(),
    passed: z.boolean(),
    autoApproved: z.boolean().optional(),
    awaitingDecision: z.boolean().optional(),
}).strict();
export type WorkflowDispatchVerdictV1 = z.infer<typeof WorkflowDispatchVerdictV1Schema>;

export const WorkflowNodeDispatchV1Schema = z.object({
    taskId: z.string().trim().min(1).max(128),
    channel: WorkflowDispatchChannelSchema,
    agent: z.string().trim().min(1).max(64),
    roleName: z.string().trim().min(1).max(120).optional(),
    status: WorkflowDispatchStatusSchema,
    round: z.number().int().positive(),
    maxRounds: z.number().int().positive().optional(),
    awaitingDecision: z.boolean().optional(),
    verdict: WorkflowDispatchVerdictV1Schema.optional(),
}).strict();
export type WorkflowNodeDispatchV1 = z.infer<typeof WorkflowNodeDispatchV1Schema>;

export const WorkflowNodeContextModeSchema = z.enum([
    'hot-handoff',
    'isolated-blind',
    'human-gate',
]);
export type WorkflowNodeContextMode = z.infer<typeof WorkflowNodeContextModeSchema>;

export const WorkflowNodeStatusSchema = z.enum([
    'pending',
    'running',
    'awaiting-human',
    'done',
    'failed',
    'skipped',
]);
export type WorkflowNodeStatus = z.infer<typeof WorkflowNodeStatusSchema>;

export const WorkflowRunStatusSchema = z.enum([
    'running',
    'awaiting-human',
    'completed',
    'stopped',
    'failed',
]);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>;

export const WorkflowGateKindSchema = z.enum(['plan', 'final', 'custom']);
export type WorkflowGateKind = z.infer<typeof WorkflowGateKindSchema>;

export const WorkflowGateDecisionSchema = z.enum(['approve', 'revise', 'stop']);
export type WorkflowGateDecision = z.infer<typeof WorkflowGateDecisionSchema>;

const workflowNodeIdSchema = z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/);

export const WorkflowGateResolutionSchema = z.object({
    decision: WorkflowGateDecisionSchema,
    note: z.string().trim().min(1).max(WORKFLOW_GATE_NOTE_MAX_CHARS).optional(),
    resolvedBy: z.literal('human-app'),
    resolvedAt: z.number().int().nonnegative(),
}).strict();
export type WorkflowGateResolution = z.infer<typeof WorkflowGateResolutionSchema>;

export const WorkflowHumanGateV1Schema = z.object({
    gateId: z.string().trim().min(1).max(128),
    kind: WorkflowGateKindSchema,
    prompt: z.string().trim().min(1).max(WORKFLOW_GATE_PROMPT_MAX_CHARS),
    round: z.number().int().min(1).max(WORKFLOW_MAX_ROUNDS_HARD_CAP),
    maxRounds: z.number().int().min(1).max(WORKFLOW_MAX_ROUNDS_HARD_CAP),
    createdAt: z.number().int().nonnegative(),
    resolution: WorkflowGateResolutionSchema.optional(),
}).strict();
export type WorkflowHumanGateV1 = z.infer<typeof WorkflowHumanGateV1Schema>;

export const WorkflowNodeRoundRecordV1Schema = z.object({
    round: z.number().int().positive(),
    status: z.enum(['done', 'failed', 'skipped']),
    summary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional(),
    output: z.string().max(WORKFLOW_NODE_OUTPUT_MAX_CHARS).optional(),
    error: z.string().trim().max(500).optional(),
    dispatch: WorkflowNodeDispatchV1Schema.optional(),
    recordedAt: z.number().int().nonnegative(),
}).strict();
export type WorkflowNodeRoundRecordV1 = z.infer<typeof WorkflowNodeRoundRecordV1Schema>;

export const WorkflowNodeV1Schema = z.object({
    id: workflowNodeIdSchema,
    title: z.string().trim().min(1).max(WORKFLOW_NODE_TITLE_MAX_CHARS),
    engine: z.string().trim().min(1).max(64).optional(),
    contextMode: WorkflowNodeContextModeSchema,
    status: WorkflowNodeStatusSchema,
    summary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional(),
    output: z.string().max(WORKFLOW_NODE_OUTPUT_MAX_CHARS).optional(),
    delegatedTaskId: z.string().trim().min(1).max(128).optional(),
    dispatch: WorkflowNodeDispatchV1Schema.optional(),
    delegationBatchId: z.string().trim().min(1).max(128).optional(),
    council: WorkflowCouncilBatchV1Schema.optional(),
    goalTaskId: z.string().trim().min(1).max(64).optional(),
    goalTaskStatus: WorkflowGoalTaskStatusSchema.optional(),
    goalRolloverCount: z.number().int().nonnegative().optional(),
    history: z.array(WorkflowNodeRoundRecordV1Schema).max(WORKFLOW_NODE_HISTORY_MAX_ITEMS).optional(),
    insertedAt: z.number().int().nonnegative().optional(),
    insertedBy: z.enum(['agent', 'human-app']).optional(),
    error: z.string().trim().max(500).optional(),
    startedAt: z.number().int().nonnegative().optional(),
    finishedAt: z.number().int().nonnegative().optional(),
    gate: WorkflowHumanGateV1Schema.optional(),
}).strict();
export type WorkflowNodeV1 = z.infer<typeof WorkflowNodeV1Schema>;

export const WorkflowRunV1Schema = z.object({
    version: z.literal(WORKFLOW_RUN_VERSION),
    runId: z.string().trim().min(1).max(128),
    sessionId: z.string().trim().min(1).max(128),
    mode: WorkflowModeSchema,
    title: z.string().trim().min(1).max(160),
    status: WorkflowRunStatusSchema,
    round: z.number().int().min(1).max(WORKFLOW_MAX_ROUNDS_HARD_CAP),
    maxRounds: z.number().int().min(1).max(WORKFLOW_MAX_ROUNDS_HARD_CAP),
    planRound: z.number().int().min(1).max(WORKFLOW_MAX_ROUNDS_HARD_CAP).optional(),
    deliveryRound: z.number().int().min(1).max(WORKFLOW_MAX_ROUNDS_HARD_CAP).optional(),
    primaryAgent: z.string().trim().min(1).max(64).optional(),
    peerAgent: z.string().trim().min(1).max(64).optional(),
    activeNodeId: workflowNodeIdSchema.optional(),
    goal: WorkflowGoalBindingV1Schema.optional(),
    nodes: z.array(WorkflowNodeV1Schema).min(1).max(WORKFLOW_MAX_NODES),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
}).strict();
export type WorkflowRunV1 = z.infer<typeof WorkflowRunV1Schema>;

export const WorkflowCustomNodeInputSchema = z.object({
    id: workflowNodeIdSchema,
    title: z.string().trim().min(1).max(WORKFLOW_NODE_TITLE_MAX_CHARS),
    engine: z.string().trim().min(1).max(64).optional(),
    contextMode: WorkflowNodeContextModeSchema,
    summary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional(),
}).strict();
export type WorkflowCustomNodeInput = z.infer<typeof WorkflowCustomNodeInputSchema>;

/** Local control request issued by the owning parent session MCP server (never contains resolve-gate). */
export const WorkflowMcpRequestSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('start'),
        sessionId: z.string().trim().min(1).max(128),
        mode: WorkflowModeSchema.default('handoff'),
        title: z.string().trim().min(1).max(160),
        maxRounds: z.number().int().min(1).max(WORKFLOW_MAX_ROUNDS_HARD_CAP).optional(),
        primaryAgent: z.string().trim().min(1).max(64).optional(),
        peerAgent: z.string().trim().min(1).max(64).optional(),
        initialSummary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional(),
        initialOutput: z.string().max(WORKFLOW_NODE_OUTPUT_MAX_CHARS).optional(),
        peerTaskId: z.string().trim().min(1).max(128).optional(),
        batchId: z.string().trim().min(1).max(128).optional(),
        featurePath: z.string().trim().min(1).max(2_048).optional(),
        resumeTaskId: z.string().trim().min(1).max(64).optional(),
        nodes: z.array(WorkflowCustomNodeInputSchema)
            .min(2)
            .max(WORKFLOW_MAX_NODES)
            .refine(nodes => new Set(nodes.map(n => n.id)).size === nodes.length, {
                message: 'Workflow custom node ids must be unique',
            })
            .optional(),
    }).strict(),
    z.object({
        action: z.literal('step'),
        sessionId: z.string().trim().min(1).max(128),
        nodeId: workflowNodeIdSchema,
        status: z.enum(['pending', 'running', 'done', 'failed', 'skipped']),
        summary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional(),
        output: z.string().max(WORKFLOW_NODE_OUTPUT_MAX_CHARS).optional(),
        delegatedTaskId: z.string().trim().min(1).max(128).optional(),
        delegationBatchId: z.string().trim().min(1).max(128).optional(),
        error: z.string().trim().max(500).optional(),
    }).strict(),
    z.object({
        action: z.literal('gate'),
        sessionId: z.string().trim().min(1).max(128),
        nodeId: workflowNodeIdSchema,
        kind: WorkflowGateKindSchema.optional(),
        prompt: z.string().trim().min(1).max(WORKFLOW_GATE_PROMPT_MAX_CHARS),
        summary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional(),
        output: z.string().max(WORKFLOW_NODE_OUTPUT_MAX_CHARS).optional(),
    }).strict(),
    z.object({
        action: z.literal('sync'),
        sessionId: z.string().trim().min(1).max(128),
    }).strict(),
    z.object({
        action: z.literal('checkpoint'),
        sessionId: z.string().trim().min(1).max(128),
        nodeId: workflowNodeIdSchema.optional(),
        goalTaskId: z.string().trim().min(1).max(64).optional(),
        checkpoint: WorkflowRolloverCheckpointInputSchema,
    }).strict(),
    z.object({
        action: z.literal('brief'),
        sessionId: z.string().trim().min(1).max(128),
        nodeId: workflowNodeIdSchema.optional(),
        goalTaskId: z.string().trim().min(1).max(64).optional(),
    }).strict(),
    z.object({
        action: z.literal('insert'),
        sessionId: z.string().trim().min(1).max(128),
        nodeId: workflowNodeIdSchema.optional(),
        afterNodeId: workflowNodeIdSchema.optional(),
        title: z.string().trim().min(1).max(WORKFLOW_NODE_TITLE_MAX_CHARS),
        engine: z.string().trim().min(1).max(64).optional(),
        contextMode: z.enum(['hot-handoff', 'isolated-blind']).default('isolated-blind'),
        summary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional(),
        delegatedTaskId: z.string().trim().min(1).max(128).optional(),
        delegationBatchId: z.string().trim().min(1).max(128).optional(),
    }).strict(),
    z.object({
        action: z.literal('complete'),
        sessionId: z.string().trim().min(1).max(128),
        status: z.enum(['completed', 'stopped', 'failed']).default('completed'),
        summary: z.string().trim().max(WORKFLOW_NODE_SUMMARY_MAX_CHARS).optional(),
    }).strict(),
    z.object({
        action: z.literal('status'),
        sessionId: z.string().trim().min(1).max(128),
    }).strict(),
]);
export type WorkflowMcpRequest = z.infer<typeof WorkflowMcpRequestSchema>;

export const WorkflowMcpResponseSchema = z.object({
    success: z.boolean(),
    run: WorkflowRunV1Schema.nullable().optional(),
    insertedNodeId: workflowNodeIdSchema.optional(),
    message: z.string().max(1_000).optional(),
    error: z.string().max(1_000).optional(),
    brief: z.string().max(WORKFLOW_MCP_BRIEF_MAX_CHARS).optional(),
    checkpointPath: z.string().max(4_096).nullable().optional(),
    rolloverKey: z.string().max(128).optional(),
    replayed: z.boolean().optional(),
    readyForContinuation: z.boolean().optional(),
    missingRequirements: z.array(z.string().max(128)).max(10).optional(),
}).strict();
export type WorkflowMcpResponse = z.infer<typeof WorkflowMcpResponseSchema>;

/** Authenticated human-only Machine RPC request from Paws App/Web. */
export const WorkflowResolveGateRpcRequestSchema = z.object({
    sessionId: z.string().trim().min(1).max(128),
    runId: z.string().trim().min(1).max(128),
    gateId: z.string().trim().min(1).max(128),
    decision: WorkflowGateDecisionSchema,
    note: z.string().trim().max(WORKFLOW_GATE_NOTE_MAX_CHARS).optional(),
}).strict();
export type WorkflowResolveGateRpcRequest = z.infer<typeof WorkflowResolveGateRpcRequestSchema>;

export const WorkflowResolveGateRpcResponseSchema = z.object({
    success: z.boolean(),
    run: WorkflowRunV1Schema.optional(),
    wokeSession: z.boolean().optional(),
    error: z.string().max(1_000).optional(),
}).strict();
export type WorkflowResolveGateRpcResponse = z.infer<typeof WorkflowResolveGateRpcResponseSchema>;

/** Authenticated human-only Machine RPC to insert an extra review step mid-workflow. */
export const WorkflowInsertNodeRpcRequestSchema = z.object({
    sessionId: z.string().trim().min(1).max(128),
    runId: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(WORKFLOW_NODE_TITLE_MAX_CHARS),
    engine: z.enum(supportedCodingAgentIds),
    contextMode: z.enum(['isolated-blind', 'hot-handoff']).default('isolated-blind'),
    afterNodeId: workflowNodeIdSchema.optional(),
    note: z.string().trim().max(WORKFLOW_GATE_NOTE_MAX_CHARS).optional(),
}).strict();
export type WorkflowInsertNodeRpcRequest = z.infer<typeof WorkflowInsertNodeRpcRequestSchema>;

export const WorkflowInsertNodeRpcResponseSchema = z.object({
    success: z.boolean(),
    run: WorkflowRunV1Schema.optional(),
    insertedNodeId: workflowNodeIdSchema.optional(),
    wokeSession: z.boolean().optional(),
    error: z.string().max(1_000).optional(),
}).strict();
export type WorkflowInsertNodeRpcResponse = z.infer<typeof WorkflowInsertNodeRpcResponseSchema>;

export const HANDOFF_NODE_IDS = {
    CLARIFY: 'clarify',
    PEER_REVIEW: 'peer_review',
    MASTER_FINAL: 'master_final',
    GATE_PLAN: 'gate_plan',
    DEV_RELAY: 'dev_relay',
    CODE_REVIEW: 'code_review',
    GATE_FINAL: 'gate_final',
} as const;

export const COUNCIL_NODE_IDS = {
    CLARIFY: HANDOFF_NODE_IDS.CLARIFY,
    COUNCIL_PARALLEL: 'council_parallel',
    MASTER_FINAL: HANDOFF_NODE_IDS.MASTER_FINAL,
    GATE_PLAN: HANDOFF_NODE_IDS.GATE_PLAN,
    DEV_RELAY: HANDOFF_NODE_IDS.DEV_RELAY,
    CODE_REVIEW: HANDOFF_NODE_IDS.CODE_REVIEW,
    GATE_FINAL: HANDOFF_NODE_IDS.GATE_FINAL,
} as const;

export const GOAL_NODE_IDS = {
    BREAKDOWN: 'goal_breakdown',
    GATE_BREAKDOWN: 'gate_breakdown',
    GATE_FINAL: HANDOFF_NODE_IDS.GATE_FINAL,
} as const;

export function goalTaskNodeId(taskId: string): string {
    const clean = taskId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const prefixed = clean.startsWith('gft-')
        ? `gft_${clean.slice(4)}`
        : clean.startsWith('gft_')
            ? clean
            : `goal_${clean || 'task'}`;
    return prefixed.slice(0, 64);
}

export function mapGoalTaskStatusToWorkflowNodeStatus(status: WorkflowGoalTaskStatus): WorkflowNodeStatus {
    switch (status) {
        case 'done':
            return 'done';
        case 'running':
        case 'review':
            return 'running';
        case 'blocked':
            return 'failed';
        case 'pending':
        case 'unknown':
        default:
            return 'pending';
    }
}

export interface GoalWorkflowTaskProjection {
    taskId: string;
    title: string;
    status: WorkflowGoalTaskStatus;
    summary?: string;
    output?: string;
    rolloverCount: number;
    error?: string;
}

export function buildGoalWorkflowNodes(input: {
    primaryAgent?: string;
    tasks: GoalWorkflowTaskProjection[];
    initialSummary?: string;
    initialOutput?: string;
    resumedFromTaskId?: string;
    totalTaskCount?: number;
    now?: number;
}): WorkflowNodeV1[] {
    const now = input.now ?? Date.now();
    const { primaryLabel } = resolveHandoffEngineLabels(input.primaryAgent);
    const totalCount = input.totalTaskCount ?? input.tasks.length;
    const isResumed = Boolean(input.resumedFromTaskId);
    const truncatedNotice = totalCount > input.tasks.length
        ? `（仅展示前 ${input.tasks.length}/${totalCount} 项）`
        : '';

    const nodes: WorkflowNodeV1[] = [
        {
            id: GOAL_NODE_IDS.BREAKDOWN,
            title: isResumed ? '1. 从文件记忆恢复任务链' : '1. 目标拆解与 GFT 建档',
            engine: primaryLabel,
            contextMode: 'hot-handoff',
            status: 'done',
            summary: truncateWorkflowText(
                input.initialSummary
                    || (isResumed
                        ? `已从磁盘恢复 ${totalCount} 项 GFT 任务，接续 ${input.resumedFromTaskId}${truncatedNotice}`
                        : `已落盘 ${totalCount} 项 GFT 任务（problem.md + PROMPT.md）${truncatedNotice}`),
                WORKFLOW_NODE_SUMMARY_MAX_CHARS,
            ),
            ...(input.initialOutput ? { output: input.initialOutput.slice(0, WORKFLOW_NODE_OUTPUT_MAX_CHARS) } : {}),
            startedAt: now,
            finishedAt: now,
        },
    ];

    if (!isResumed) {
        nodes.push({
            id: GOAL_NODE_IDS.GATE_BREAKDOWN,
            title: '2. 拆解方向拍板',
            engine: '你',
            contextMode: 'human-gate',
            status: 'pending',
            summary: `确认这 ${totalCount} 项任务拆解无偏后，再逐项推进`,
        });
    }

    const baseStep = nodes.length + 1;
    input.tasks.slice(0, WORKFLOW_GOAL_MAX_TASKS).forEach((task, idx) => {
        const nodeStatus = mapGoalTaskStatusToWorkflowNodeStatus(task.status);
        const idTag = /^GFT-[a-z0-9]{8}$/.test(task.taskId) ? ` [${task.taskId}]` : '';
        const stepTitle = truncateWorkflowText(`${baseStep + idx}. ${task.title}${idTag}`, WORKFLOW_NODE_TITLE_MAX_CHARS)!;
        const statusPrefix = task.status === 'review'
            ? '待验收 · '
            : task.status === 'blocked'
                ? '已阻塞 · '
                : '';
        const rolloverPrefix = task.rolloverCount > 0 ? `文件记忆 ${task.rolloverCount} 次沉淀 · ` : '';
        const fallbackSummary = task.status === 'done'
            ? '磁盘档案已标记完成'
            : task.status === 'running'
                ? '进行中（磁盘档案驱动）'
                : task.status === 'review'
                    ? '待核验交付物'
                    : task.status === 'blocked'
                        ? '任务在磁盘档案中标记为 blocked'
                        : '待推进（靠文件记忆轻装接续）';
        nodes.push({
            id: goalTaskNodeId(task.taskId),
            title: stepTitle,
            engine: '文件记忆',
            contextMode: 'isolated-blind',
            status: nodeStatus,
            summary: truncateWorkflowText(`${statusPrefix}${rolloverPrefix}${task.summary || fallbackSummary}`, WORKFLOW_NODE_SUMMARY_MAX_CHARS),
            ...(task.output ? { output: task.output.slice(0, WORKFLOW_NODE_OUTPUT_MAX_CHARS) } : {}),
            goalTaskId: task.taskId,
            goalTaskStatus: task.status,
            ...(task.rolloverCount > 0 ? { goalRolloverCount: task.rolloverCount } : {}),
            ...(task.error ? { error: truncateWorkflowText(task.error, 500) } : {}),
            ...(nodeStatus === 'running' ? { startedAt: now } : nodeStatus === 'done' ? { startedAt: now, finishedAt: now } : {}),
        });
    });

    nodes.push({
        id: GOAL_NODE_IDS.GATE_FINAL,
        title: `${nodes.length + 1}. 最终验收确认`,
        engine: '你',
        contextMode: 'human-gate',
        status: 'pending',
        summary: '核对全部 GFT 任务产物与文件记忆后由你确认收口',
    });

    return nodes;
}

export function resolveHandoffEngineLabels(primaryAgent?: string, peerAgent?: string): {
    primaryLabel: string;
    peerLabel: string;
    primaryKey: string;
    peerKey: string;
} {
    const normalizedPrimary = (primaryAgent ?? 'antigravity').trim().toLowerCase();
    const isCodexPrimary = normalizedPrimary === 'codex' || normalizedPrimary === 'openai' || normalizedPrimary === 'gpt';
    const isClaudePrimary = normalizedPrimary === 'claude';

    const primaryKey = isCodexPrimary ? 'codex' : isClaudePrimary ? 'claude' : 'antigravity';
    const primaryLabel = isCodexPrimary ? 'Codex' : isClaudePrimary ? 'Claude' : 'Gemini';

    const normalizedPeer = peerAgent?.trim().toLowerCase();
    const peerKey = normalizedPeer
        ? normalizedPeer
        : isCodexPrimary
            ? 'antigravity'
            : 'codex';
    const peerLabel = peerKey === 'codex'
        ? 'Codex'
        : peerKey === 'antigravity' || peerKey === 'gemini'
            ? 'Gemini'
            : peerKey === 'claude'
                ? 'Claude'
                : peerAgent!.trim();

    return { primaryLabel, peerLabel, primaryKey, peerKey };
}

export function buildDefaultHandoffNodes(input?: {
    primaryAgent?: string;
    peerAgent?: string;
    initialSummary?: string;
    initialOutput?: string;
    now?: number;
}): WorkflowNodeV1[] {
    const now = input?.now ?? Date.now();
    const { primaryLabel, peerLabel } = resolveHandoffEngineLabels(input?.primaryAgent, input?.peerAgent);
    const relayLabel = primaryLabel === 'Codex'
        ? `${primaryLabel} 后端 → ${peerLabel} 前端`
        : `${peerLabel} 后端 → ${primaryLabel} 前端`;

    return [
        {
            id: HANDOFF_NODE_IDS.CLARIFY,
            title: '1. 需求澄清与初稿设计',
            engine: primaryLabel,
            contextMode: 'hot-handoff',
            status: 'done',
            summary: input?.initialSummary?.trim() || `${primaryLabel} 已整理需求并产出方案初稿`,
            ...(input?.initialOutput ? { output: input.initialOutput.slice(0, WORKFLOW_NODE_OUTPUT_MAX_CHARS) } : {}),
            startedAt: now,
            finishedAt: now,
        },
        {
            id: HANDOFF_NODE_IDS.PEER_REVIEW,
            title: `2. ${peerLabel} 工程与边界审校`,
            engine: peerLabel,
            contextMode: 'hot-handoff',
            status: 'running',
            summary: `等待 ${peerLabel} 在同上下文无损复核方案边界`,
            startedAt: now,
        },
        {
            id: HANDOFF_NODE_IDS.MASTER_FINAL,
            title: `3. ${primaryLabel} 吸收意见出终稿`,
            engine: primaryLabel,
            contextMode: 'hot-handoff',
            status: 'pending',
            summary: '汇总审校意见并输出可拍板终稿',
        },
        {
            id: HANDOFF_NODE_IDS.GATE_PLAN,
            title: '4. 方案拍板',
            engine: '你',
            contextMode: 'human-gate',
            status: 'pending',
            summary: '确认终稿方案后才启动开发实施',
        },
        {
            id: HANDOFF_NODE_IDS.DEV_RELAY,
            title: `5. 开发接力 · ${relayLabel}`,
            engine: `${peerLabel} → ${primaryLabel}`,
            contextMode: 'hot-handoff',
            status: 'pending',
            summary: '拍板后按分工接力实现并跑通测试',
        },
        {
            id: HANDOFF_NODE_IDS.CODE_REVIEW,
            title: '6. 独立只读 Code Review',
            engine: `${peerLabel} 只读`,
            contextMode: 'isolated-blind',
            status: 'pending',
            summary: '空白视角只读审查 Diff 与测试，防开发偏见',
        },
        {
            id: HANDOFF_NODE_IDS.GATE_FINAL,
            title: '7. 最终交付确认',
            engine: '你',
            contextMode: 'human-gate',
            status: 'pending',
            summary: '核对盲审结果后由你确认收口',
        },
    ];
}

export function buildDefaultCouncilNodes(input?: {
    primaryAgent?: string;
    peerAgent?: string;
    initialSummary?: string;
    initialOutput?: string;
    now?: number;
}): WorkflowNodeV1[] {
    const now = input?.now ?? Date.now();
    const { primaryLabel, peerLabel } = resolveHandoffEngineLabels(input?.primaryAgent, input?.peerAgent);
    const relayLabel = primaryLabel === 'Codex'
        ? `${primaryLabel} 后端 → ${peerLabel} 前端`
        : `${peerLabel} 后端 → ${primaryLabel} 前端`;

    return [
        {
            id: COUNCIL_NODE_IDS.CLARIFY,
            title: '1. 议题拆解与文档冻结',
            engine: primaryLabel,
            contextMode: 'hot-handoff',
            status: 'done',
            summary: input?.initialSummary?.trim() || `${primaryLabel} 已冻结统一议题文档与多路盲评焦点`,
            ...(input?.initialOutput ? { output: input.initialOutput.slice(0, WORKFLOW_NODE_OUTPUT_MAX_CHARS) } : {}),
            startedAt: now,
            finishedAt: now,
        },
        {
            id: COUNCIL_NODE_IDS.COUNCIL_PARALLEL,
            title: '2. 多视角并发盲评讨论',
            engine: '多路并行',
            contextMode: 'isolated-blind',
            status: 'running',
            summary: '多路视角正在空白沙箱并行思考（封口前互不可见）',
            startedAt: now,
        },
        {
            id: COUNCIL_NODE_IDS.MASTER_FINAL,
            title: `3. ${primaryLabel} 汇总分歧出终稿`,
            engine: primaryLabel,
            contextMode: 'hot-handoff',
            status: 'pending',
            summary: '等待各路原子封口后自动汇总共识、分歧与终稿',
        },
        {
            id: COUNCIL_NODE_IDS.GATE_PLAN,
            title: '4. 方案拍板',
            engine: '你',
            contextMode: 'human-gate',
            status: 'pending',
            summary: '确认综合终稿后才启动开发实施',
        },
        {
            id: COUNCIL_NODE_IDS.DEV_RELAY,
            title: `5. 开发接力 · ${relayLabel}`,
            engine: `${peerLabel} → ${primaryLabel}`,
            contextMode: 'hot-handoff',
            status: 'pending',
            summary: '拍板后按分工接力实现并跑通测试',
        },
        {
            id: COUNCIL_NODE_IDS.CODE_REVIEW,
            title: '6. 独立只读 Code Review',
            engine: `${peerLabel} 只读`,
            contextMode: 'isolated-blind',
            status: 'pending',
            summary: '空白视角只读审查 Diff 与测试，防开发偏见',
        },
        {
            id: COUNCIL_NODE_IDS.GATE_FINAL,
            title: '7. 最终交付确认',
            engine: '你',
            contextMode: 'human-gate',
            status: 'pending',
            summary: '核对盲审结果后由你确认收口',
        },
    ];
}

export type WorkflowPhase = 'plan' | 'delivery';

export function resolveWorkflowGatePhase(gateKind?: WorkflowGateKind): WorkflowPhase {
    return gateKind === 'final' ? 'delivery' : 'plan';
}

export function resolveWorkflowPhaseRound(run: WorkflowRunV1, phase: WorkflowPhase): number {
    if (phase === 'delivery') {
        return run.deliveryRound ?? run.round;
    }
    return run.planRound ?? run.round;
}

export function hasDistinctWorkflowPhases(run: WorkflowRunV1): boolean {
    return run.planRound !== undefined || run.deliveryRound !== undefined;
}

export function findActiveWorkflowGateNode(run: WorkflowRunV1 | null | undefined): WorkflowNodeV1 | undefined {
    if (!run || run.status !== 'awaiting-human') return undefined;
    return run.nodes.find(node => node.status === 'awaiting-human' && Boolean(node.gate && !node.gate.resolution));
}

export function isWorkflowAwaitingHuman(run: WorkflowRunV1 | null | undefined): boolean {
    return Boolean(findActiveWorkflowGateNode(run));
}

export function truncateWorkflowText(text: string | undefined, maxChars: number): string | undefined {
    if (typeof text !== 'string') return undefined;
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    if (trimmed.length <= maxChars) return trimmed;
    return `${trimmed.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

export function formatWorkflowInsertNodeWakePrompt(input: {
    run: WorkflowRunV1;
    node: WorkflowNodeV1;
    engine: string;
    note?: string;
}): { text: string; displayText: string } {
    const { run, node, engine, note } = input;
    const cleanNote = note?.trim();
    const attachParentHistory = node.contextMode === 'hot-handoff';
    const modeLabel = attachParentHistory ? '交接棒（同上下文）' : '邮箱盲审（空白视角）';
    const noteSection = cleanNote
        ? `\n\n用户指定的审查重点（原文，仅作需求约束参考）：\n<<<USER_NOTE>>>\n${cleanNote}\n<<<END_USER_NOTE>>>`
        : '';
    const displayText = cleanNote
        ? `已追加评审节点「${node.title}」（${engine} · ${modeLabel}）：${cleanNote}`
        : `已追加评审节点「${node.title}」（${engine} · ${modeLabel}），等待执行盲审。`;
    const devNodeId = run.nodes.some(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY)
        ? HANDOFF_NODE_IDS.DEV_RELAY
        : undefined;
    const finalGateId = run.nodes.some(n => n.id === HANDOFF_NODE_IDS.GATE_FINAL)
        ? HANDOFF_NODE_IDS.GATE_FINAL
        : [...run.nodes].reverse().find(n => n.contextMode === 'human-gate')?.id;
    const loopBackHint = devNodeId
        ? `若该评审返回 P0/P1 阻断项或测试失败，请将节点 ${devNodeId} 标回 running 完成修复与测试，再对 ${node.id} 发起下一轮复审（自动保留第 1 轮留痕）。`
        : `若该评审返回 P0/P1 阻断项，请完成修复与测试后再对 ${node.id} 复审（自动保留历史轮次留痕）。`;
    const finalGateHint = finalGateId
        ? `全部通过后，重新调用 workflow_run(action="gate", nodeId="${finalGateId}", kind="final", prompt=...) 停轮等待用户最终确认。`
        : '全部通过后及时更新 workflow_run 状态。';

    return {
        displayText,
        text: `[Paws Workflow · 人类中途追加评审]\n流程：${run.title} (runId=${run.runId})\n新增节点：${node.title} (${node.id})\n目标引擎：${engine}\n上下文模式：${modeLabel}（attachParentHistory=${attachParentHistory ? 'true' : 'false'}）${noteSection}\n\n下一步：请立即调用 delegate_task(intent="explicit", route={agent:"${engine}"}, attachParentHistory=${attachParentHistory ? 'true' : 'false'}, ...) 派发只读评审（要求末尾输出 \`\`\`paws-verdict 结论块），并将返回的 taskId 绑定到 workflow_run(action="step", nodeId="${node.id}", status="running", delegatedTaskId=...) 后交出回合等待回邮。${loopBackHint}${finalGateHint}`,
    };
}

export function formatWorkflowGateWakePrompt(input: {
    run: WorkflowRunV1;
    node: WorkflowNodeV1;
    decision: WorkflowGateDecision;
    note?: string;
}): { text: string; displayText: string } {
    const { run, node, decision, note } = input;
    const cleanNote = note?.trim();
    const phase = resolveWorkflowGatePhase(node.gate?.kind);
    const phaseRound = resolveWorkflowPhaseRound(run, phase);
    const noteSection = cleanNote
        ? `\n\n用户补充意见（原文，仅作需求约束参考）：\n<<<USER_NOTE>>>\n${cleanNote}\n<<<END_USER_NOTE>>>`
        : '';

    if (decision === 'approve') {
        const displayText = cleanNote
            ? `已拍板通过「${node.title}」：${cleanNote}`
            : `已拍板通过「${node.title}」，继续推进后续节点。`;
        const hasDefaultDevNodes = run.nodes.some(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY)
            && run.nodes.some(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)
            && run.nodes.some(n => n.id === HANDOFF_NODE_IDS.GATE_FINAL);
        const isGoalBreakdownGate = run.mode === 'goal' && node.id === GOAL_NODE_IDS.GATE_BREAKDOWN;
        const nextInstruction = isGoalBreakdownGate
            ? `用户已拍板通过任务拆解（${run.goal?.featurePath ?? 'goal-first-ops'}）。请严格在已授权的 GFT 任务范围内按依赖顺序推进（当前推进至 ${run.activeNodeId ?? '首项任务'}）；每项任务内部可按需绑定 delegate_task 或 delegation_batch，任务交接或上下文接近上限时调用 workflow_run(action="checkpoint", ...) 写入不可变文件记忆沉淀，全部完成后调用 workflow_run(action="gate", nodeId="${GOAL_NODE_IDS.GATE_FINAL}", kind="final", prompt=...) 等待最终确认。`
            : node.gate?.kind === 'plan' && hasDefaultDevNodes
                ? `请按已拍板终稿开始执行「开发接力」（节点 ${HANDOFF_NODE_IDS.DEV_RELAY}）：如需搭档引擎写后端或协作，调用 delegate_task(..., attachParentHistory=true) 并把 taskId 绑定到 workflow_run(action="step", nodeId="${HANDOFF_NODE_IDS.DEV_RELAY}", status="running", delegatedTaskId=...)；开发与测试完成后，派发独立只读 Code Review（delegate_task(..., attachParentHistory=false) 并绑定到 nodeId="${HANDOFF_NODE_IDS.CODE_REVIEW}"）；审稿通过后调用 workflow_run(action="gate", nodeId="${HANDOFF_NODE_IDS.GATE_FINAL}", kind="final", prompt=...) 停下来等用户最终确认。`
                : `用户已通过门禁「${node.title}」。请按当前工作流剩余节点（当前推进至 ${run.activeNodeId ?? '下一节点'}）继续执行，并及时调用 workflow_run 更新状态。`;
        return {
            displayText,
            text: `[Paws Workflow · 人类拍板通过]\n流程：${run.title} (runId=${run.runId}，第 ${phaseRound}/${run.maxRounds} 轮)\n门禁节点：${node.title} (${node.id})\n决策：approve（确认推进）${noteSection}\n\n下一步：${nextInstruction}`,
        };
    }

    if (decision === 'revise') {
        const displayText = cleanNote
            ? `打回「${node.title}」进入第 ${phaseRound}/${run.maxRounds} 轮复审：${cleanNote}`
            : `打回「${node.title}」，进入第 ${phaseRound}/${run.maxRounds} 轮复审。`;
        const isGoalBreakdownGate = run.mode === 'goal' && node.id === GOAL_NODE_IDS.GATE_BREAKDOWN;
        const hasDefaultCouncilNodes = run.nodes.some(n => n.id === COUNCIL_NODE_IDS.COUNCIL_PARALLEL)
            && run.nodes.some(n => n.id === COUNCIL_NODE_IDS.MASTER_FINAL)
            && run.nodes.some(n => n.id === COUNCIL_NODE_IDS.GATE_PLAN);
        const hasDefaultPlanNodes = run.nodes.some(n => n.id === HANDOFF_NODE_IDS.PEER_REVIEW)
            && run.nodes.some(n => n.id === HANDOFF_NODE_IDS.MASTER_FINAL)
            && run.nodes.some(n => n.id === HANDOFF_NODE_IDS.GATE_PLAN);
        const hasDefaultFinalNodes = run.nodes.some(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY)
            && run.nodes.some(n => n.id === HANDOFF_NODE_IDS.CODE_REVIEW)
            && run.nodes.some(n => n.id === HANDOFF_NODE_IDS.GATE_FINAL);
        const devIdx = run.nodes.findIndex(n => n.id === HANDOFF_NODE_IDS.DEV_RELAY);
        const finalIdx = run.nodes.findIndex(n => n.id === node.id);
        const reviewNodesInLoop = devIdx >= 0 && finalIdx > devIdx
            ? run.nodes.slice(devIdx + 1, finalIdx).filter(n => n.contextMode !== 'human-gate' && n.status !== 'skipped')
            : [];
        const reviewNodeIdsText = reviewNodesInLoop.length > 0
            ? reviewNodesInLoop.map(n => n.id).join('、')
            : HANDOFF_NODE_IDS.CODE_REVIEW;
        const nextInstruction = isGoalBreakdownGate
            ? `用户要求调整任务拆解方向（当前第 ${phaseRound}/${run.maxRounds} 轮）。请结合用户意见更新 goal-first-ops 中的任务草案与 PROMPT.md（${run.goal?.featurePath ?? ''}），完成后调用 workflow_run(action="sync") 从磁盘刷新右侧流程图，再调用 workflow_run(action="gate", nodeId="${GOAL_NODE_IDS.GATE_BREAKDOWN}", kind="plan", prompt=...) 停轮等待用户重新拍板。`
            : node.gate?.kind === 'final' && hasDefaultFinalNodes
                ? `用户要求针对最终结果再补改一轮（当前验收第 ${phaseRound}/${run.maxRounds} 轮）。请结合用户意见在节点 ${HANDOFF_NODE_IDS.DEV_RELAY} 完成修正并重跑测试与独立只读 Review（${reviewNodeIdsText}），完成后再次调用 workflow_run(action="gate", nodeId="${HANDOFF_NODE_IDS.GATE_FINAL}", kind="final", prompt=...) 等待用户确认。`
                : node.gate?.kind !== 'final' && hasDefaultCouncilNodes
                    ? `用户要求针对多视角方案再议一轮（当前方案第 ${phaseRound}/${run.maxRounds} 轮）。请把用户意见写入新冻结文档，调用 delegation_batch(action="start", mode="parallel-proposals", ...) 发起新一轮并发盲评并绑定到 workflow_run(action="step", nodeId="${COUNCIL_NODE_IDS.COUNCIL_PARALLEL}", status="running", delegationBatchId=...)；原子封口并收到汇总回执后更新 nodeId="${COUNCIL_NODE_IDS.MASTER_FINAL}" 为 done，再调用 workflow_run(action="gate", nodeId="${COUNCIL_NODE_IDS.GATE_PLAN}", kind="plan", prompt=...) 停轮等待用户拍板。`
                    : node.gate?.kind !== 'final' && hasDefaultPlanNodes
                        ? `用户要求针对方案再审一轮（当前方案第 ${phaseRound}/${run.maxRounds} 轮）。请把用户意见带入同一上下文，调用 delegate_task(..., attachParentHistory=true) 交棒给搭档引擎复审并绑定到 nodeId="${HANDOFF_NODE_IDS.PEER_REVIEW}"；收到回执后更新 nodeId="${HANDOFF_NODE_IDS.MASTER_FINAL}" 为 done，再调用 workflow_run(action="gate", nodeId="${HANDOFF_NODE_IDS.GATE_PLAN}", kind="plan", prompt=...) 停轮等待用户拍板。`
                        : `用户要求针对门禁「${node.title}」再补改一轮（当前第 ${phaseRound}/${run.maxRounds} 轮）。请结合用户意见在节点 ${run.activeNodeId ?? node.id} 完成修正并更新 workflow_run 状态，完成后再次调用 workflow_run(action="gate", nodeId="${node.id}", kind="${node.gate?.kind ?? 'custom'}", prompt=...) 等待用户确认。`;
        return {
            displayText,
            text: `[Paws Workflow · 人类要求复审/补改]\n流程：${run.title} (runId=${run.runId}，已进入第 ${phaseRound}/${run.maxRounds} 轮)\n门禁节点：${node.title} (${node.id})\n决策：revise（退回修改）${noteSection}\n\n下一步：${nextInstruction}`,
        };
    }

    return {
        displayText: `已在「${node.title}」停止工作流。`,
        text: `[Paws Workflow · 人类停止流程]\n流程：${run.title} (runId=${run.runId})\n门禁节点：${node.title} (${node.id})\n决策：stop（停在当前节点，不继续执行代码改动）。`,
    };
}
