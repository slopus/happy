import * as z from 'zod';
import { ScheduledPromptSchema } from './scheduledTasks';
import { BotMilestoneMetaSchema, SessionMailMetaSchema } from './sessionMail';

export const MessageMetaSchema = z.object({
  scheduledRun: ScheduledPromptSchema.optional(),
  sessionMail: SessionMailMetaSchema.optional(),
  botMilestone: BotMilestoneMetaSchema.optional(),
  sentFrom: z.string().optional(),
  permissionMode: z.enum(['default', 'acceptEdits', 'bypassPermissions', 'plan', 'read-only', 'safe-yolo', 'yolo']).optional(),
  model: z.string().nullable().optional(),
  fallbackModel: z.string().nullable().optional(),
  customSystemPrompt: z.string().nullable().optional(),
  appendSystemPrompt: z.string().nullable().optional(),
  allowedTools: z.array(z.string()).nullable().optional(),
  disallowedTools: z.array(z.string()).nullable().optional(),
  displayText: z.string().optional(),
  editedFromMessageId: z.string().optional(),
});
export type MessageMeta = z.infer<typeof MessageMetaSchema>;
