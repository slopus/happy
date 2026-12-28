import { z } from 'zod';
import { BotMilestoneMetaSchema, SessionMailMetaSchema } from '@slopus/happy-wire';
import { AnnotationReviewSchema } from '@/components/annotations/annotationMessage';

// Shared message metadata schema
export const MessageMetaSchema = z.object({
    continuationContextSourceId: z.string().optional(),
    sentFrom: z.string().optional(), // Source identifier
    sessionMail: SessionMailMetaSchema.optional(), // Structured inter-session async mail metadata (Milestone 2 UI card)
    botMilestone: BotMilestoneMetaSchema.optional(), // Non-blocking background worker milestone card pushed to Bot main chat
    userSentAt: z.number().finite().positive().optional(), // Explicit user submission, inside ciphertext.
    permissionMode: z.string().optional(), // Permission mode key for this message
    permissionModeExplicit: z.boolean().optional(), // True when the user selected a per-session mode
    model: z.string().nullable().optional(), // Model name for this message (null = reset)
    fallbackModel: z.string().nullable().optional(), // Fallback model for this message (null = reset)
    customSystemPrompt: z.string().nullable().optional(), // Custom system prompt for this message (null = reset)
    appendSystemPrompt: z.string().nullable().optional(), // Append to system prompt for this message (null = reset)
    allowedTools: z.array(z.string()).nullable().optional(), // Allowed tools for this message (null = reset)
    disallowedTools: z.array(z.string()).nullable().optional(), // Disallowed tools for this message (null = reset)
    effort: z.string().nullable().optional(), // Reasoning / thinking effort for this message (null = reset)
    displayText: z.string().optional(), // Optional text to display in UI instead of actual message text
    annotationReview: AnnotationReviewSchema.optional(), // Structured UI presentation, separate from the model prompt
    editedFromMessageId: z.string().optional() // User message superseded by this edited resend
});

export type MessageMeta = z.infer<typeof MessageMetaSchema>;
