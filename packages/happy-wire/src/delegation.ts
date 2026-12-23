import { StewardConnectionSchema, StewardWorkSchema } from './stewardRouting';
/** Parent-scoped, locally executed cross-agent delegations. No credentials or shell configuration. */
import { z } from 'zod';

const id = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const modelCode = z.string().trim().min(1).max(256).refine(value => !/[\u0000-\u001f]/.test(value), 'Expected a model code');
const prompt = z.string().trim().min(1).max(100_000);
const context = z.string().max(100_000);

export const DELEGATION_DEFAULT_MAX_REVISIONS = 2;
export const DELEGATION_MAX_CONFIGURABLE_REVISIONS = 5;
export const DELEGATION_ABSOLUTE_MAX_VERSIONS = 8;

export const DelegationAgentSchema = z.enum(['codex', 'antigravity']);
export type DelegationAgent = z.infer<typeof DelegationAgentSchema>;
const effortCode = z.string().trim().min(1).max(100);
/** Omission means the target executor's observed native default, never the parent's route. */
export const DelegationRouteSchema = z.object({
    agent: DelegationAgentSchema,
    model: modelCode.optional(),
    effort: effortCode.optional(),
}).strict();
export type DelegationRoute = z.infer<typeof DelegationRouteSchema>;
export const DelegationIntentSchema = z.enum(['explicit', 'automatic']);
export const DelegationWorkspaceIsolationSchema = z.enum(['shared', 'worktree', 'auto']);
export type DelegationWorkspaceIsolation = z.infer<typeof DelegationWorkspaceIsolationSchema>;

export const DelegationSeverityGateSchema = z.enum(['p0-p1-block', 'p0-only', 'advisory-only']);
export type DelegationSeverityGate = z.infer<typeof DelegationSeverityGateSchema>;

export const DelegatedTaskBudgetSchema = z.object({
    maxRevisions: z.number().int().min(0).max(DELEGATION_MAX_CONFIGURABLE_REVISIONS),
    approvedExtraRevisions: z.number().int().min(0).max(DELEGATION_ABSOLUTE_MAX_VERSIONS - 1),
    severityGate: DelegationSeverityGateSchema,
}).strict();
export type DelegatedTaskBudget = z.infer<typeof DelegatedTaskBudgetSchema>;

export function effectiveDelegatedTaskMaxVersions(budget?: Partial<DelegatedTaskBudget>): number {
    const maxRevisions = budget?.maxRevisions ?? DELEGATION_DEFAULT_MAX_REVISIONS;
    const approvedExtra = budget?.approvedExtraRevisions ?? 0;
    return Math.max(1, Math.min(DELEGATION_ABSOLUTE_MAX_VERSIONS, 1 + maxRevisions + approvedExtra));
}

export const ReviewVerdictSeveritySchema = z.enum(['P0', 'P1', 'P2']);
export type ReviewVerdictSeverity = z.infer<typeof ReviewVerdictSeveritySchema>;

export const ReviewVerdictDecisionSchema = z.enum(['approve', 'approve-with-notes', 'request-changes', 'blocked']);
export type ReviewVerdictDecision = z.infer<typeof ReviewVerdictDecisionSchema>;

export const ReviewVerdictCheckStatusSchema = z.enum(['pass', 'fail', 'skipped']);
export type ReviewVerdictCheckStatus = z.infer<typeof ReviewVerdictCheckStatusSchema>;

export const ReviewVerdictChecksSchema = z.object({
    build: ReviewVerdictCheckStatusSchema.optional(),
    typecheck: ReviewVerdictCheckStatusSchema.optional(),
    tests: ReviewVerdictCheckStatusSchema.optional(),
    testSummary: z.string().trim().max(200).optional(),
}).strict();
export type ReviewVerdictChecks = z.infer<typeof ReviewVerdictChecksSchema>;

export const ReviewVerdictFindingSchema = z.object({
    id: z.string().trim().min(1).max(64),
    severity: ReviewVerdictSeveritySchema,
    title: z.string().trim().min(1).max(200),
    impact: z.string().trim().min(1).max(600),
    evidence: z.string().trim().max(600).optional(),
    suggestedFix: z.string().trim().max(600).optional(),
    builderPosition: z.string().trim().max(600).optional(),
}).strict();
export type ReviewVerdictFinding = z.infer<typeof ReviewVerdictFindingSchema>;

export const ReviewVerdictSchema = z.object({
    decision: ReviewVerdictDecisionSchema,
    summary: z.string().trim().min(1).max(1500),
    checks: ReviewVerdictChecksSchema.optional(),
    findings: z.array(ReviewVerdictFindingSchema).max(30),
    effectiveDecision: ReviewVerdictDecisionSchema.optional(),
    p2OnlyAutoApproved: z.boolean().optional(),
}).strict();
export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

export const DelegatedDiffStatsSchema = z.object({
    filesChanged: z.number().int().nonnegative(),
    insertions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    maxSingleFileNetGrowth: z.number().int().optional(),
    testInsertions: z.number().int().nonnegative().optional(),
    nonTestInsertions: z.number().int().nonnegative().optional(),
    bloatWarning: z.string().trim().max(400).optional(),
}).strict();
export type DelegatedDiffStats = z.infer<typeof DelegatedDiffStatsSchema>;

export const DecisionGateReasonSchema = z.enum([
    'revision-limit-reached',
    'oscillation-detected',
    'bloat-warning',
    'worker-blocked',
]);
export type DecisionGateReason = z.infer<typeof DecisionGateReasonSchema>;

export const DecisionGateActionSchema = z.enum(['accept', 'grant-revision', 'cancel']);
export type DecisionGateAction = z.infer<typeof DecisionGateActionSchema>;

export const DelegatedDecisionGateSchema = z.object({
    gateId: id,
    reason: DecisionGateReasonSchema,
    headline: z.string().trim().min(1).max(400),
    checks: ReviewVerdictChecksSchema.optional(),
    diffStats: DelegatedDiffStatsSchema.optional(),
    blockingFindings: z.array(ReviewVerdictFindingSchema).max(10),
    advisoryFindings: z.array(ReviewVerdictFindingSchema).max(20).optional(),
    recommendedAction: DecisionGateActionSchema,
    createdAt: timestamp,
    resolvedAt: timestamp.optional(),
    resolution: z.object({
        action: DecisionGateActionSchema,
        note: z.string().trim().max(2000).optional(),
        resolvedBy: z.literal('human-app'),
    }).strict().optional(),
}).strict();
export type DelegatedDecisionGate = z.infer<typeof DelegatedDecisionGateSchema>;

export const DelegationErrorCodeSchema = z.enum([
    'REVISION_LIMIT_REACHED',
    'AWAITING_DECISION',
    'ABSOLUTE_REVISION_CEILING',
    'HUMAN_AUTHORITY_REQUIRED',
]);
export type DelegationErrorCode = z.infer<typeof DelegationErrorCodeSchema>;

export const DelegationTaskGovernanceSummarySchema = z.object({
    taskId: id,
    parentSessionId: id,
    version: z.number().int().positive(),
    maxVersions: z.number().int().positive().max(DELEGATION_ABSOLUTE_MAX_VERSIONS),
    maxRevisions: z.number().int().min(0).max(DELEGATION_MAX_CONFIGURABLE_REVISIONS),
    approvedExtraRevisions: z.number().int().min(0).max(DELEGATION_ABSOLUTE_MAX_VERSIONS - 1),
    severityGate: DelegationSeverityGateSchema,
    awaitingDecision: z.boolean(),
    gateId: id.optional(),
    gateReason: DecisionGateReasonSchema.optional(),
    gateHeadline: z.string().trim().max(400).optional(),
    recommendedAction: DecisionGateActionSchema.optional(),
    verdictCounts: z.object({
        p0: z.number().int().nonnegative(),
        p1: z.number().int().nonnegative(),
        p2: z.number().int().nonnegative(),
    }).strict().optional(),
    p2OnlyAutoApproved: z.boolean().optional(),
    bloatWarning: z.string().trim().max(400).optional(),
    updatedAt: timestamp,
}).strict();
export type DelegationTaskGovernanceSummary = z.infer<typeof DelegationTaskGovernanceSummarySchema>;

export const DelegationGovernanceSnapshotV1Schema = z.object({
    version: z.literal(1),
    tasks: z.array(DelegationTaskGovernanceSummarySchema).max(100),
}).strict();
export type DelegationGovernanceSnapshotV1 = z.infer<typeof DelegationGovernanceSnapshotV1Schema>;

export const DelegatedTaskWorkspaceSchema = z.object({
    mode: z.enum(['shared', 'worktree']),
    directory: z.string().trim().min(1).max(4096),
    sourceDirectory: z.string().trim().min(1).max(4096),
    worktreeRoot: z.string().trim().min(1).max(4096).optional(),
    gitCommonDir: z.string().trim().min(1).max(4096).optional(),
    branch: z.string().trim().min(1).max(256).optional(),
    baseCommit: z.string().regex(/^[a-f0-9]{7,64}$/).optional(),
    detached: z.literal(true).optional(),
    expectedCommit: z.string().regex(/^[a-f0-9]{7,64}$/).optional(),
    expectedPatchSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    reusedFromTaskId: id.optional(),
}).strict();
export type DelegatedTaskWorkspace = z.infer<typeof DelegatedTaskWorkspaceSchema>;

export const DelegatedTaskAttachedHistorySchema = z.object({
    snapshotId: z.string().uuid(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    sourceSessionId: id,
    itemCount: z.number().int().nonnegative(),
    attachmentCount: z.number().int().nonnegative(),
}).strict();
export type DelegatedTaskAttachedHistory = z.infer<typeof DelegatedTaskAttachedHistorySchema>;

export const DelegationRoleInputSchema = z.object({
    id,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(10_000),
    agent: DelegationAgentSchema,
    model: modelCode.optional(),
    effort: effortCode.optional(),
    autoDelegate: z.boolean(),
}).strict();
export type DelegationRoleInput = z.infer<typeof DelegationRoleInputSchema>;
export const DelegationRoleSchema = DelegationRoleInputSchema.extend({ createdAt: timestamp, updatedAt: timestamp });
export type DelegationRole = z.infer<typeof DelegationRoleSchema>;
export const DelegationRoleCreateInputSchema = DelegationRoleInputSchema.extend({
    id: id.optional(),
    autoDelegate: z.boolean().default(false),
});
export type DelegationRoleCreateInput = z.input<typeof DelegationRoleCreateInputSchema>;
export const DelegationRolePatchSchema = DelegationRoleInputSchema.omit({ id: true }).partial().extend({
    model: modelCode.nullable().optional(),
    effort: effortCode.nullable().optional(),
}).strict().refine(value => Object.keys(value).length > 0, 'Supply at least one role field to update');
export type DelegationRolePatch = z.infer<typeof DelegationRolePatchSchema>;

/** Machine-scoped role configuration, authenticated by the machine RPC transport. It never dispatches work. */
export const MachineDelegationRolesRequestSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('list') }).strict(),
    z.object({ action: z.literal('create'), role: DelegationRoleCreateInputSchema }).strict(),
    z.object({ action: z.literal('update'), roleId: id, patch: DelegationRolePatchSchema }).strict(),
    z.object({ action: z.literal('delete'), roleId: id }).strict(),
]);
export type MachineDelegationRolesRequest = z.input<typeof MachineDelegationRolesRequestSchema>;

export const DelegatedTaskStatusSchema = z.enum([
    'starting', 'running', 'waiting-for-input', 'completed', 'failed', 'cancelled', 'interrupted',
]);
export type DelegatedTaskStatus = z.infer<typeof DelegatedTaskStatusSchema>;
export const DelegatedTaskResultSchema = z.object({
    text: z.string().max(200_000),
    truncated: z.boolean().optional(),
    turnId: modelCode.optional(),
}).strict();
export type DelegatedTaskResult = z.infer<typeof DelegatedTaskResultSchema>;

export const DelegatedTaskSummarySchema = z.object({
    id,
    parentSessionId: id,
    childSessionId: id.optional(),
    title: z.string().trim().min(1).max(200),
    roleId: id.optional(),
    botId: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]{0,63}$/).optional(),
    roleName: z.string().trim().min(1).max(100),
    agent: DelegationAgentSchema,
    model: modelCode.optional(),
    effort: z.string().trim().min(1).max(100).optional(),
    version: z.number().int().positive(),
    status: DelegatedTaskStatusSchema,
    startedAt: timestamp,
    updatedAt: timestamp,
    finishedAt: timestamp.optional(),
    error: z.string().max(4_000).optional(),
    resultAvailable: z.boolean(),
    cancelRequested: z.boolean().optional(),
}).strict();
export type DelegatedTaskSummary = z.infer<typeof DelegatedTaskSummarySchema>;
/** Keep legacy metadata envelopes readable by clients whose known fields require these values. */
export const DelegationRoleV1Schema = DelegationRoleSchema.extend({ model: modelCode });
export const DelegatedTaskSummaryV1Schema = DelegatedTaskSummarySchema.extend({ roleId: id, model: modelCode });
export const DelegationSnapshotV2Schema = z.object({
    version: z.literal(2),
    roles: z.array(DelegationRoleSchema).max(100),
    tasks: z.array(DelegatedTaskSummarySchema).max(100),
}).strict();
export type DelegationSnapshotV2 = z.infer<typeof DelegationSnapshotV2Schema>;

/** A version keeps its actual instruction and result; array position is never a version identifier. */
export const DelegatedTaskVersionSchema = z.object({
    version: z.number().int().positive(),
    requestId: id.optional(),
    intent: z.enum(['explicit', 'automatic', 'legacy-explicit']).optional(),
    prompt,
    context: context.optional(),
    status: DelegatedTaskStatusSchema,
    startedAt: timestamp,
    updatedAt: timestamp,
    finishedAt: timestamp.optional(),
    error: z.string().max(4_000).optional(),
    result: DelegatedTaskResultSchema.optional(),
    attachedHistory: DelegatedTaskAttachedHistorySchema.optional(),
    verdict: ReviewVerdictSchema.optional(),
    diffStats: DelegatedDiffStatsSchema.optional(),
}).strict();
export type DelegatedTaskVersion = z.infer<typeof DelegatedTaskVersionSchema>;
export const DelegatedTaskSchema = DelegatedTaskSummarySchema.extend({
    prompt,
    context: context.optional(),
    workspace: DelegatedTaskWorkspaceSchema.optional(),
    attachedHistory: DelegatedTaskAttachedHistorySchema.optional(),
    budget: DelegatedTaskBudgetSchema.optional(),
    effectiveMaxVersions: z.number().int().positive().max(DELEGATION_ABSOLUTE_MAX_VERSIONS).optional(),
    verdict: ReviewVerdictSchema.optional(),
    diffStats: DelegatedDiffStatsSchema.optional(),
    decisionGate: DelegatedDecisionGateSchema.optional(),
    gateHistory: z.array(DelegatedDecisionGateSchema).max(20).optional(),
    history: z.array(DelegatedTaskVersionSchema).max(100),
    result: DelegatedTaskResultSchema.optional(),
});
export type DelegatedTask = z.infer<typeof DelegatedTaskSchema>;

/** Public tool inputs intentionally omit parentSessionId; the authenticated session supplies it. */
export const AgentRolesInputSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('list') }).strict(),
    z.object({ action: z.literal('create'), role: DelegationRoleCreateInputSchema }).strict(),
    z.object({ action: z.literal('update'), roleId: id, patch: DelegationRolePatchSchema }).strict(),
    // Compatibility only: new callers use create/update so an absent ID cannot silently become an upsert.
    z.object({ action: z.literal('save'), role: DelegationRoleInputSchema }).strict(),
    z.object({ action: z.literal('delete'), roleId: id }).strict(),
]);
export type AgentRolesInput = z.infer<typeof AgentRolesInputSchema>;
export const DelegateTaskInputSchema = z.object({
    requestId: id,
    title: z.string().trim().min(1).max(200).optional(),
    roleId: id.optional(),
    botId: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]{0,63}$/).optional(),
    taskId: id.optional(),
    route: DelegationRouteSchema.optional(),
    // Legacy API requests omit intent. New MCP tools require this classification explicitly.
    intent: DelegationIntentSchema.optional(),
    prompt,
    context: context.optional(),
    attachParentHistory: z.boolean().optional(),
    pinnedItemIds: z.array(z.string().trim().min(1).max(1024)).max(20).optional(),
    workspaceIsolation: DelegationWorkspaceIsolationSchema.optional(),
    reuseWorkspaceFromTaskId: id.optional(),
    maxRevisions: z.number().int().min(0).max(DELEGATION_MAX_CONFIGURABLE_REVISIONS).optional(),
    severityGate: DelegationSeverityGateSchema.optional(),
}).strict().refine(value => [value.roleId, value.botId, value.taskId, value.route].filter(Boolean).length === 1, {
    message: 'Supply exactly one of roleId, botId, taskId, or a temporary route',
}).refine(value => !value.pinnedItemIds?.length || value.attachParentHistory === true, {
    message: 'pinnedItemIds requires attachParentHistory: true',
}).refine(value => !value.taskId || value.workspaceIsolation === undefined, {
    message: 'workspaceIsolation cannot be changed on a task revision',
}).refine(value => !value.taskId || value.reuseWorkspaceFromTaskId === undefined, {
    message: 'reuseWorkspaceFromTaskId cannot be used on a task revision',
}).refine(value => !value.reuseWorkspaceFromTaskId || value.workspaceIsolation === undefined, {
    message: 'reuseWorkspaceFromTaskId cannot be combined with workspaceIsolation',
}).refine(value => !value.taskId || (value.maxRevisions === undefined && value.severityGate === undefined), {
    message: 'maxRevisions and severityGate cannot be changed on a task revision',
});
export type DelegateTaskInput = z.infer<typeof DelegateTaskInputSchema>;
/** explicit is the caller's intent classification, not a claim of separately collected human approval. */
export const DelegateTaskToolInputSchema = DelegateTaskInputSchema.safeExtend({ intent: DelegationIntentSchema })
    .refine(value => value.intent !== 'automatic' || Boolean(value.roleId || value.botId), 'Automatic delegation requires a saved role or delegatable bot; temporary routes and revisions require explicit intent')
    .refine(value => value.intent !== 'automatic' || (value.attachParentHistory !== true && !value.reuseWorkspaceFromTaskId && (value.workspaceIsolation === undefined || value.workspaceIsolation === 'shared')),
        'Parent history attachment and isolated worktrees require explicit delegation intent');
export const DelegatedTaskTargetInputSchema = z.object({ taskId: id }).strict();
export type DelegatedTaskTargetInput = z.infer<typeof DelegatedTaskTargetInputSchema>;

/** Client response version is independent from a live worker's execution capabilities. Omission remains V1; V3 uses async mailbox dispatch; V4 includes governance & decision gates. */
const delegationRequestScope = { parentSessionId: id, protocolVersion: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional() };
export const DelegationRequestSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('roles-list'), ...delegationRequestScope, includeBots: z.boolean().optional() }).strict(),
    z.object({ action: z.literal('roles-create'), ...delegationRequestScope, role: DelegationRoleCreateInputSchema }).strict(),
    z.object({ action: z.literal('roles-update'), ...delegationRequestScope, roleId: id, patch: DelegationRolePatchSchema }).strict(),
    z.object({ action: z.literal('roles-save'), ...delegationRequestScope, role: DelegationRoleInputSchema }).strict(),
    z.object({ action: z.literal('roles-delete'), ...delegationRequestScope, roleId: id }).strict(),
    DelegateTaskInputSchema.safeExtend({ action: z.literal('start'), ...delegationRequestScope, wait: z.boolean().optional(),
        // Only the authenticated App confirmation dialog supplies this. Never expose it as MCP input.
        steward: z.object({ work: StewardWorkSchema, connection: StewardConnectionSchema,
            project: z.string().min(1).max(512), profileId: id.nullable() }).strict().optional() }),
    z.object({ action: z.literal('read'), ...delegationRequestScope, taskId: id }).strict(),
    z.object({ action: z.literal('cancel'), ...delegationRequestScope, taskId: id }).strict(),
    z.object({
        action: z.literal('resolve-gate'),
        ...delegationRequestScope,
        taskId: id,
        gateId: id,
        decision: DecisionGateActionSchema,
        note: z.string().trim().max(2000).optional(),
    }).strict(),
]);
export type DelegationRequest = z.infer<typeof DelegationRequestSchema>;
export type DelegationAction = DelegationRequest extends infer Request
    ? Request extends { parentSessionId: string } ? Omit<Request, 'parentSessionId'> : never
    : never;
export const DelegatableBotSummarySchema = z.object({
    botId: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
    name: z.string().trim().min(1).max(120),
    agent: DelegationAgentSchema,
    model: modelCode.optional(),
    effort: effortCode.optional(),
    memoryEnabled: z.boolean().optional(),
    skillScopeMode: z.enum(['inherit', 'only', 'none']).optional(),
    skills: z.array(z.string().trim().min(1).max(128)).max(100).optional(),
    summary: z.string().trim().max(400).optional(),
}).strict();
export type DelegatableBotSummary = z.infer<typeof DelegatableBotSummarySchema>;

export const DelegationResponseSchema = z.object({
    success: z.boolean(),
    roles: z.array(DelegationRoleSchema).max(100).optional(),
    bots: z.array(DelegatableBotSummarySchema).max(100).optional(),
    role: DelegationRoleSchema.optional(),
    task: DelegatedTaskSchema.optional(),
    taskId: id.optional(),
    error: z.string().max(4_000).optional(),
    errorCode: DelegationErrorCodeSchema.optional(),
    decisionGateId: id.optional(),
    nextAction: z.enum(['yield_to_user']).optional(),
    waitTimedOut: z.boolean().optional(),
}).strict();
export type DelegationResponse = z.infer<typeof DelegationResponseSchema>;
export const MachineDelegationRolesResponseSchema = DelegationResponseSchema;
export type MachineDelegationRolesResponse = DelegationResponse;

/** Waiting for input is recoverable and returns control to the parent instead of keeping an MCP call open. */
export function isDelegatedTaskSettled(status: DelegatedTaskStatus): boolean {
    return !['starting', 'running'].includes(status);
}
