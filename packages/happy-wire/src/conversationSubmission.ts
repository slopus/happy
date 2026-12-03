import { z } from 'zod';
import { ConversationWriteGuardSchema } from './conversationWriteFence';

const id = z.string().min(1).max(256);
const code = z.string().trim().min(1).max(256).refine(value => !/[\u0000-\u001f]/.test(value));
export const ConversationSubmissionRecordSchema = z.object({ rootId: id, sourceId: id, targetId: id,
    requestId: z.string().uuid() }).strict();
export const ConversationSubmissionConfigurationSchema = z.object({ agent: z.enum(['codex', 'antigravity']),
    model: code.optional(), effort: code.optional(), permissionMode: code }).strict();
/** The same target-sealed transport used by the App's staged outbox. */
export const ConversationSubmissionTransportSchema = z.object({ version: z.literal(1), sessionId: id,
    messages: z.array(z.object({ localId: id, content: z.string().min(1).max(32 * 1024 * 1024),
        conversationGuard: ConversationWriteGuardSchema, userSentAt: z.number().finite().nonnegative().optional(),
        fallbackTitle: z.string().max(4096).optional() }).strict()).min(1).max(100),
}).strict().refine(value => new Set(value.messages.map(message => message.localId)).size === value.messages.length);
export const QueueConversationInputRequestSchema = z.object({ action: z.literal('enqueue'),
    record: ConversationSubmissionRecordSchema, transportEnvelope: z.string().min(1).max(48 * 1024 * 1024),
    localIds: z.array(id).min(1).max(100), configuration: ConversationSubmissionConfigurationSchema,
    expectedWorkerPid: z.number().int().positive(), contextId: z.string().uuid(), contextSha256: z.string().regex(/^[a-f0-9]{64}$/),
    expectedCodexAccountProfileId: id.nullable().optional(), expectedCodexMagpieConnection: z.boolean().optional(),
    liveContextSources: z.array(z.object({ sessionId: id, throughSeq: z.number().int().nonnegative(),
        afterSeq: z.number().int().nonnegative(), identity: z.string().min(1).max(16_384) }).strict()).min(1).max(1000),
}).strict().refine(value => new Set(value.localIds).size === value.localIds.length);
export const ConversationSubmissionLookupSchema = z.object({ action: z.enum(['read', 'cancel']), rootId: id,
    requestId: z.string().uuid() }).strict();
export const ConversationSubmissionRequestSchema = z.union([QueueConversationInputRequestSchema, ConversationSubmissionLookupSchema]);
export const ConversationSubmissionErrorCodeSchema = z.enum(['invalid-request', 'not-found', 'unavailable', 'changed',
    'identity-mismatch', 'unsupported', 'not-cancellable', 'storage-unavailable', 'delivery-uncertain',
    'configuration-rejected', 'worker-unavailable']);
/** Safe progress only. Never include input, ciphertext, provider errors or credentials. */
export const ConversationSubmissionStateSchema = ConversationSubmissionRecordSchema.extend({
    localIds: z.array(id).min(1).max(100), status: z.enum(['accepted', 'preparing', 'delivering', 'committing', 'completed', 'cancelled', 'interrupted', 'failed']),
    revision: z.number().int().positive(), updatedAt: z.number().finite().nonnegative(), deliveryConfirmed: z.boolean(),
    errorCode: ConversationSubmissionErrorCodeSchema.optional(),
}).strict();
export const ConversationSubmissionResponseSchema = z.union([
    z.object({ success: z.literal(true), submission: ConversationSubmissionStateSchema }).strict(),
    z.object({ success: z.literal(false), errorCode: ConversationSubmissionErrorCodeSchema }).strict(),
]);
export type QueueConversationInputRequest = z.infer<typeof QueueConversationInputRequestSchema>;
export type ConversationSubmissionRequest = z.infer<typeof ConversationSubmissionRequestSchema>;
export type ConversationSubmissionState = z.infer<typeof ConversationSubmissionStateSchema>;
export type ConversationSubmissionResponse = z.infer<typeof ConversationSubmissionResponseSchema>;
export type ConversationSubmissionErrorCode = z.infer<typeof ConversationSubmissionErrorCodeSchema>;
export type ConversationSubmissionTransport = z.infer<typeof ConversationSubmissionTransportSchema>;
