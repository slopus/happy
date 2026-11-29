import { z } from 'zod';
import { ConversationWriteGuardSchema } from '@slopus/happy-wire';

/** Stored only inside ciphertext sealed by the target session's encryption identity. */
export const StagedOutboxTransportSchema = z.object({
    version: z.literal(1), sessionId: z.string().min(1),
    messages: z.array(z.object({
        localId: z.string().min(1), content: z.string().min(1),
        conversationGuard: ConversationWriteGuardSchema,
        userSentAt: z.number().finite().nonnegative().optional(),
        fallbackTitle: z.string().optional(),
    }).strict()).min(1).max(100),
}).strict().refine(value => new Set(value.messages.map(message => message.localId)).size === value.messages.length);
