import { z } from 'zod';

const sessionId = z.string().min(1).max(256);
const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** Fixed when bytes enter the outbox; never refreshed by a transport retry. */
export const ConversationWriteFenceReceiptSchema = z.object({
    rootSessionId: sessionId,
    rootMetadataVersion: version,
}).strict();
export const ConversationWriteGuardSchema = ConversationWriteFenceReceiptSchema.extend({ targetMetadataVersion: version }).strict();
export type ConversationWriteGuard = z.infer<typeof ConversationWriteGuardSchema>;

export const ConversationWriteFenceRegistrationSchema = z.object({
    expectedMetadataVersion: version,
    members: z.array(z.object({ sessionId, metadataVersion: version }).strict()).min(1).max(100),
}).strict().refine(value => new Set(value.members.map(member => member.sessionId)).size === value.members.length,
    'Conversation members must be unique');

export const ConversationSourceGuardSchema = z.object({ sessionId, seq: version }).strict();
export type ConversationSourceGuard = z.infer<typeof ConversationSourceGuardSchema>;
