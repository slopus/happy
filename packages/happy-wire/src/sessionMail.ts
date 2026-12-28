/** Linked-session async mailbox protocol: envelopes, MCP tool contracts, and daemon local endpoints. */
import { z } from 'zod';

const id = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);

export const SESSION_MAIL_MAX_AUTO_HOPS = 3;

export const SessionMailKindSchema = z.enum(['task_done', 'message', 'reply', 'question', 'milestone']);
export type SessionMailKind = z.infer<typeof SessionMailKindSchema>;

export const BotMilestoneStatusSchema = z.enum(['running', 'done', 'blocked']);
export type BotMilestoneStatus = z.infer<typeof BotMilestoneStatusSchema>;

export const BotMilestoneMetaSchema = z.object({
    milestoneId: id,
    stage: z.string().trim().min(1).max(80),
    summary: z.string().trim().min(1).max(4_000),
    details: z.string().trim().max(16_000).optional(),
    status: BotMilestoneStatusSchema,
    fromSessionId: id,
    fromTitle: z.string().max(200).optional(),
    fromAgent: z.string().max(64).optional(),
    taskId: id.optional(),
    notify: z.boolean().optional(),
    createdAt: z.number().int().nonnegative().max(8_640_000_000_000_000),
}).strict();
export type BotMilestoneMeta = z.infer<typeof BotMilestoneMetaSchema>;

export const SessionMailMetaSchema = z.object({
    mailId: id,
    kind: SessionMailKindSchema,
    fromSessionId: id,
    fromTitle: z.string().max(200).optional(),
    fromAgent: z.string().max(64).optional(),
    toSessionId: id,
    taskId: id.optional(),
    replyToMailId: id.optional(),
    subject: z.string().trim().min(1).max(200),
    autoFallback: z.boolean().optional(),
    hopCount: z.number().int().nonnegative().max(10),
}).strict();
export type SessionMailMeta = z.infer<typeof SessionMailMetaSchema>;

/** Public MCP tool inputs intentionally omit fromSessionId; the per-session server injects it. */
export const ListLinkedSessionsInputSchema = z.object({}).strict();
export type ListLinkedSessionsInput = z.infer<typeof ListLinkedSessionsInputSchema>;

export const ReportTaskDoneStatusSchema = z.enum(['succeeded', 'failed', 'blocked']);
export type ReportTaskDoneStatus = z.infer<typeof ReportTaskDoneStatusSchema>;

export const ReportTaskDoneInputSchema = z.object({
    requestId: id,
    status: ReportTaskDoneStatusSchema,
    summary: z.string().trim().min(1).max(16_000),
    details: z.string().max(64_000).optional(),
}).strict();
export type ReportTaskDoneInput = z.infer<typeof ReportTaskDoneInputSchema>;

export const SendSessionMessageKindSchema = z.enum(['message', 'reply', 'question']);
export type SendSessionMessageKind = z.infer<typeof SendSessionMessageKindSchema>;

export const SendSessionMessageInputSchema = z.object({
    requestId: id,
    toSessionId: id,
    kind: SendSessionMessageKindSchema.optional(),
    subject: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(32_000),
    replyToMailId: id.optional(),
}).strict();
export type SendSessionMessageInput = z.infer<typeof SendSessionMessageInputSchema>;

export const ReportBotMilestoneInputSchema = z.object({
    requestId: id,
    stage: z.string().trim().min(1).max(80),
    summary: z.string().trim().min(1).max(4_000),
    details: z.string().trim().max(16_000).optional(),
    status: BotMilestoneStatusSchema.optional(),
    notify: z.boolean().optional(),
    toSessionId: id.optional(),
}).strict();
export type ReportBotMilestoneInput = z.infer<typeof ReportBotMilestoneInputSchema>;

export const LinkedSessionRelationSchema = z.enum(['parent', 'child', 'sibling']);
export type LinkedSessionRelation = z.infer<typeof LinkedSessionRelationSchema>;

export const LinkedSessionStatusSchema = z.enum(['active', 'idle', 'archived', 'unknown']);
export type LinkedSessionStatus = z.infer<typeof LinkedSessionStatusSchema>;

export const LinkedSessionEntrySchema = z.object({
    sessionId: id,
    relation: LinkedSessionRelationSchema,
    title: z.string().max(200).optional(),
    agent: z.string().max(64).optional(),
    taskId: id.optional(),
    status: LinkedSessionStatusSchema,
    keepOpen: z.boolean().optional(),
}).strict();
export type LinkedSessionEntry = z.infer<typeof LinkedSessionEntrySchema>;

export const ListLinkedSessionsResponseSchema = z.object({
    success: z.boolean(),
    sessionId: id.optional(),
    sessions: z.array(LinkedSessionEntrySchema).max(200).optional(),
    error: z.string().max(4_000).optional(),
}).strict();
export type ListLinkedSessionsResponse = z.infer<typeof ListLinkedSessionsResponseSchema>;

export const SessionMailDeliveryFailureReasonSchema = z.enum([
    'target_archived',
    'target_unavailable',
    'not_linked',
    'hop_limit_reached',
    'invalid_request',
    'delivery_failed',
]);
export type SessionMailDeliveryFailureReason = z.infer<typeof SessionMailDeliveryFailureReasonSchema>;

export const SessionMailSendResponseSchema = z.object({
    success: z.boolean(),
    delivered: z.boolean(),
    mailId: id.optional(),
    toSessionId: id.optional(),
    hopCount: z.number().int().nonnegative().max(10).optional(),
    duplicate: z.boolean().optional(),
    reason: SessionMailDeliveryFailureReasonSchema.optional(),
    error: z.string().max(4_000).optional(),
}).strict();
export type SessionMailSendResponse = z.infer<typeof SessionMailSendResponseSchema>;

/** Local daemon control requests — authenticated by trusted per-session MCP server. */
export const SessionMailListRequestSchema = z.object({
    sessionId: id,
}).strict();
export type SessionMailListRequest = z.infer<typeof SessionMailListRequestSchema>;

export const SessionMailSendRequestSchema = SendSessionMessageInputSchema.extend({
    fromSessionId: id,
}).strict();
export type SessionMailSendRequest = z.infer<typeof SessionMailSendRequestSchema>;

export const SessionMailReportDoneRequestSchema = ReportTaskDoneInputSchema.extend({
    fromSessionId: id,
}).strict();
export type SessionMailReportDoneRequest = z.infer<typeof SessionMailReportDoneRequestSchema>;

export const SessionMailReportMilestoneRequestSchema = ReportBotMilestoneInputSchema.extend({
    fromSessionId: id,
}).strict();
export type SessionMailReportMilestoneRequest = z.infer<typeof SessionMailReportMilestoneRequestSchema>;

export const SessionMailKeepOpenRequestSchema = z.object({
    sessionId: id,
    keepOpen: z.boolean(),
}).strict();
export type SessionMailKeepOpenRequest = z.infer<typeof SessionMailKeepOpenRequestSchema>;

export const SessionMailKeepOpenResponseSchema = z.object({
    success: z.boolean(),
    sessionId: id.optional(),
    keepOpen: z.boolean().optional(),
    error: z.string().max(4_000).optional(),
}).strict();
export type SessionMailKeepOpenResponse = z.infer<typeof SessionMailKeepOpenResponseSchema>;

export const SessionMailActivityRequestSchema = z.object({
    sessionId: id,
    source: z.enum(['human', 'mail']),
    mailId: id.optional(),
    hopCount: z.number().int().nonnegative().max(10).optional(),
    occurredAt: z.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
}).strict();
export type SessionMailActivityRequest = z.infer<typeof SessionMailActivityRequestSchema>;
