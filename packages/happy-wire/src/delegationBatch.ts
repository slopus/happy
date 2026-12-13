/** Fixed-artifact parallel blind review & batch convergence wire contracts. */
import { z } from 'zod';
import {
    DelegationAgentSchema,
    DelegationRouteSchema,
    DelegatedTaskResultSchema,
    DelegatedTaskStatusSchema,
} from './delegation';

const id = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/);
const gitSha = z.string().regex(/^[a-f0-9]{7,64}$/);
const gitRev = z.string().trim().min(1).max(256).refine(
    value => !/[\u0000-\u001f\s]/.test(value) && !value.startsWith('-'),
    'Expected a valid git revision',
);
const modelCode = z.string().trim().min(1).max(256).refine(
    value => !/[\u0000-\u001f]/.test(value),
    'Expected a model code',
);
const slotIdSchema = z.string().regex(/^reviewer-[A-E]$/);

export const DELEGATION_BATCH_DEFAULT_DEADLINE_MS = 10 * 60_000;
export const DELEGATION_BATCH_MIN_DEADLINE_MS = 30_000;
export const DELEGATION_BATCH_MAX_DEADLINE_MS = 30 * 60_000;
export const DELEGATION_BATCH_MIN_REVIEWERS = 2;
export const DELEGATION_BATCH_MAX_REVIEWERS = 5;

export const DelegationBatchModeSchema = z.enum(['blind-review', 'parallel-proposals']);
export type DelegationBatchMode = z.infer<typeof DelegationBatchModeSchema>;

export const DelegationBatchArtifactInputSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('git-commit'),
        baseCommit: gitRev.optional(),
        targetCommit: gitRev.optional(),
        rubric: z.string().trim().min(1).max(50_000).optional(),
    }).strict(),
    z.object({
        kind: z.literal('git-patch'),
        baseCommit: gitRev.optional(),
        includeUntracked: z.boolean().optional(),
        rubric: z.string().trim().min(1).max(50_000).optional(),
    }).strict(),
    z.object({
        kind: z.literal('document'),
        subject: z.string().trim().min(1).max(100_000),
        rubric: z.string().trim().min(1).max(50_000).optional(),
        referenceFiles: z.array(z.string().trim().min(1).max(1024)).max(20).optional(),
    }).strict(),
]);
export type DelegationBatchArtifactInput = z.infer<typeof DelegationBatchArtifactInputSchema>;

export const FrozenBatchArtifactSummarySchema = z.object({
    kind: z.enum(['git-commit', 'git-patch', 'document']),
    bundleId: z.string().uuid(),
    sha256: sha256Hex,
    baseCommit: gitSha.optional(),
    targetCommit: gitSha.optional(),
    patchSha256: sha256Hex.optional(),
    patchBytes: z.number().int().nonnegative().optional(),
    fileCount: z.number().int().nonnegative().optional(),
    subjectPreview: z.string().max(400).optional(),
}).strict();
export type FrozenBatchArtifactSummary = z.infer<typeof FrozenBatchArtifactSummarySchema>;

export const DelegationBatchReviewerSpecSchema = z.object({
    roleId: id.optional(),
    route: DelegationRouteSchema.optional(),
    label: z.string().trim().min(1).max(100).optional(),
    focus: z.string().trim().min(1).max(4_000).optional(),
}).strict().refine(
    value => [value.roleId, value.route].filter(Boolean).length === 1,
    { message: 'Each reviewer must supply exactly one of roleId or route' },
);
export type DelegationBatchReviewerSpec = z.infer<typeof DelegationBatchReviewerSpecSchema>;

export const DelegationBatchJudgeSpecSchema = z.union([
    z.literal('none'),
    z.object({
        roleId: id.optional(),
        route: DelegationRouteSchema.optional(),
        instructions: z.string().trim().min(1).max(20_000).optional(),
    }).strict().refine(
        value => !(value.roleId && value.route),
        { message: 'Judge configuration accepts at most one of roleId or route' },
    ),
]);
export type DelegationBatchJudgeSpec = z.infer<typeof DelegationBatchJudgeSpecSchema>;

/** Batch members distinguish waiting-for-input and timed-out explicitly from completed. */
export const DelegationBatchMemberStatusSchema = z.enum([
    'starting',
    'running',
    'completed',
    'waiting-for-input',
    'failed',
    'cancelled',
    'timed-out',
]);
export type DelegationBatchMemberStatus = z.infer<typeof DelegationBatchMemberStatusSchema>;

export const DelegationBatchStatusSchema = z.enum([
    'running',
    'sealed',
    'judging',
    'completed',
    'sealed-no-judge',
    'failed',
    'cancelled',
]);
export type DelegationBatchStatus = z.infer<typeof DelegationBatchStatusSchema>;

export const DelegationBatchMemberSummarySchema = z.object({
    slotId: slotIdSchema,
    anonymousLabel: z.string().trim().min(1).max(40),
    taskId: id,
    version: z.number().int().positive(),
    childSessionId: id.optional(),
    roleId: id.optional(),
    roleName: z.string().trim().min(1).max(100),
    agent: DelegationAgentSchema,
    model: modelCode.optional(),
    effort: z.string().trim().min(1).max(100).optional(),
    label: z.string().trim().min(1).max(100).optional(),
    status: DelegationBatchMemberStatusSchema,
    startedAt: timestamp,
    updatedAt: timestamp,
    finishedAt: timestamp.optional(),
    resultSha256: sha256Hex.optional(),
    includedInSeal: z.boolean(),
    arrivedAfterSeal: z.boolean().optional(),
    cancelRequested: z.boolean().optional(),
    error: z.string().max(4_000).optional(),
}).strict();
export type DelegationBatchMemberSummary = z.infer<typeof DelegationBatchMemberSummarySchema>;

export const DelegationBatchMemberSchema = DelegationBatchMemberSummarySchema.extend({
    result: DelegatedTaskResultSchema.optional(),
    lateResult: DelegatedTaskResultSchema.optional(),
}).strict();
export type DelegationBatchMember = z.infer<typeof DelegationBatchMemberSchema>;

export const DelegationBatchJudgeSummarySchema = z.object({
    taskId: id,
    version: z.number().int().positive(),
    childSessionId: id.optional(),
    roleId: id.optional(),
    roleName: z.string().trim().min(1).max(100),
    agent: DelegationAgentSchema,
    model: modelCode.optional(),
    effort: z.string().trim().min(1).max(100).optional(),
    status: DelegatedTaskStatusSchema,
    sealedRevision: z.number().int().positive(),
    startedAt: timestamp,
    updatedAt: timestamp,
    finishedAt: timestamp.optional(),
    error: z.string().max(4_000).optional(),
    resultAvailable: z.boolean(),
}).strict();
export type DelegationBatchJudgeSummary = z.infer<typeof DelegationBatchJudgeSummarySchema>;

export const DelegationBatchJudgeSchema = DelegationBatchJudgeSummarySchema.extend({
    result: DelegatedTaskResultSchema.optional(),
}).strict();
export type DelegationBatchJudge = z.infer<typeof DelegationBatchJudgeSchema>;

export const DelegationBatchSummarySchema = z.object({
    id,
    parentSessionId: id,
    title: z.string().trim().min(1).max(200),
    mode: DelegationBatchModeSchema,
    status: DelegationBatchStatusSchema,
    round: z.number().int().positive(),
    artifact: FrozenBatchArtifactSummarySchema,
    deadlineAt: timestamp,
    minCompleted: z.number().int().min(1).max(DELEGATION_BATCH_MAX_REVIEWERS),
    sealedAt: timestamp.optional(),
    sealedRevision: z.number().int().nonnegative(),
    createdAt: timestamp,
    updatedAt: timestamp,
    finishedAt: timestamp.optional(),
    cancelRequested: z.boolean().optional(),
    error: z.string().max(4_000).optional(),
    members: z.array(DelegationBatchMemberSummarySchema).min(DELEGATION_BATCH_MIN_REVIEWERS).max(DELEGATION_BATCH_MAX_REVIEWERS),
    judge: DelegationBatchJudgeSummarySchema.optional(),
}).strict();
export type DelegationBatchSummary = z.infer<typeof DelegationBatchSummarySchema>;

export const DelegationBatchSchema = DelegationBatchSummarySchema.extend({
    members: z.array(DelegationBatchMemberSchema).min(DELEGATION_BATCH_MIN_REVIEWERS).max(DELEGATION_BATCH_MAX_REVIEWERS),
    judge: DelegationBatchJudgeSchema.optional(),
    sealedMemberSlots: z.array(slotIdSchema).max(DELEGATION_BATCH_MAX_REVIEWERS),
    lateArrivalSlots: z.array(slotIdSchema).max(DELEGATION_BATCH_MAX_REVIEWERS),
}).strict();
export type DelegationBatch = z.infer<typeof DelegationBatchSchema>;

/** Additive top-level metadata envelope ignored safely by older clients. */
export const DelegationBatchesSnapshotV1Schema = z.object({
    version: z.literal(1),
    batches: z.array(DelegationBatchSummarySchema).max(20),
}).strict();
export type DelegationBatchesSnapshotV1 = z.infer<typeof DelegationBatchesSnapshotV1Schema>;

/** Public MCP tool inputs (parentSessionId is injected by the authenticated local MCP server). */
export const DelegateBatchToolInputSchema = z.object({
    requestId: id,
    intent: z.literal('explicit'),
    title: z.string().trim().min(1).max(200),
    mode: DelegationBatchModeSchema.default('blind-review'),
    artifact: DelegationBatchArtifactInputSchema,
    reviewers: z.array(DelegationBatchReviewerSpecSchema)
        .min(DELEGATION_BATCH_MIN_REVIEWERS)
        .max(DELEGATION_BATCH_MAX_REVIEWERS),
    judge: DelegationBatchJudgeSpecSchema.optional(),
    deadlineMs: z.number().int().min(DELEGATION_BATCH_MIN_DEADLINE_MS).max(DELEGATION_BATCH_MAX_DEADLINE_MS).optional(),
    minCompleted: z.number().int().min(1).max(DELEGATION_BATCH_MAX_REVIEWERS).optional(),
}).strict().refine(
    value => value.minCompleted === undefined || value.minCompleted <= value.reviewers.length,
    { message: 'minCompleted cannot exceed the number of reviewers' },
);
export type DelegateBatchToolInput = z.input<typeof DelegateBatchToolInputSchema>;
export type ParsedDelegateBatchToolInput = z.infer<typeof DelegateBatchToolInputSchema>;

export const ManageDelegationBatchToolInputSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('read'), batchId: id }).strict(),
    z.object({ action: z.literal('seal'), batchId: id }).strict(),
    z.object({ action: z.literal('cancel'), batchId: id, slotId: slotIdSchema.optional() }).strict(),
]);
export type ManageDelegationBatchToolInput = z.infer<typeof ManageDelegationBatchToolInputSchema>;

/** Unified single MCP tool input (like agent_roles) to stay well within AGY's eager tool schema budget. */
export const DelegationBatchToolInputSchema = z.discriminatedUnion('action', [
    DelegateBatchToolInputSchema.safeExtend({ action: z.literal('start') }),
    z.object({ action: z.literal('read'), batchId: id }).strict(),
    z.object({ action: z.literal('seal'), batchId: id }).strict(),
    z.object({ action: z.literal('cancel'), batchId: id, slotId: slotIdSchema.optional() }).strict(),
]);
export type DelegationBatchToolInput = z.input<typeof DelegationBatchToolInputSchema>;
export type ParsedDelegationBatchToolInput = z.infer<typeof DelegationBatchToolInputSchema>;

const batchRequestScope = { parentSessionId: id };
export const DelegationBatchRequestSchema = z.discriminatedUnion('action', [
    DelegateBatchToolInputSchema.safeExtend({ action: z.literal('start'), ...batchRequestScope }),
    z.object({ action: z.literal('read'), ...batchRequestScope, batchId: id }).strict(),
    z.object({ action: z.literal('list'), ...batchRequestScope }).strict(),
    z.object({ action: z.literal('seal'), ...batchRequestScope, batchId: id }).strict(),
    z.object({ action: z.literal('cancel'), ...batchRequestScope, batchId: id, slotId: slotIdSchema.optional() }).strict(),
]);
export type DelegationBatchRequest = z.input<typeof DelegationBatchRequestSchema>;
export type ParsedDelegationBatchRequest = z.infer<typeof DelegationBatchRequestSchema>;

export const DelegationBatchResponseSchema = z.object({
    success: z.boolean(),
    batchId: id.optional(),
    batch: DelegationBatchSchema.optional(),
    batches: z.array(DelegationBatchSummarySchema).max(20).optional(),
    error: z.string().max(4_000).optional(),
}).strict();
export type DelegationBatchResponse = z.infer<typeof DelegationBatchResponseSchema>;

export function isDelegationBatchFinal(status: DelegationBatchStatus): boolean {
    return ['completed', 'sealed-no-judge', 'failed', 'cancelled'].includes(status);
}

export function isDelegationBatchMemberTerminal(status: DelegationBatchMemberStatus): boolean {
    return ['completed', 'failed', 'cancelled', 'timed-out'].includes(status);
}
