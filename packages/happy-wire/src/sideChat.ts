import { z } from 'zod';

const identifier = z.string().min(1).max(256).refine(value => value.trim().length > 0);

/**
 * Ephemeral side-chat session metadata linked to a parent conversation.
 * When `promotedAt` is absent, the side chat stays tucked under its parent's
 * right-side panel instead of crowding the top-level session sidebar.
 */
export const SideChatMetadataSchema = z.object({
    version: z.literal(1),
    parentSessionId: identifier,
    originTitle: z.string().max(200).optional(),
    originMessageId: identifier.optional(),
    launchRequestId: identifier.optional(),
    /** Present while context attachment & permission confirmation are still in progress. */
    preparing: z.boolean().optional(),
    promotedAt: z.number().int().positive().optional(),
}).strict();

export type SideChatMetadata = z.infer<typeof SideChatMetadataSchema>;

function extractSideChatCandidate(value: unknown): unknown {
    if (!value || typeof value !== 'object') return undefined;
    const record = value as Record<string, unknown>;
    if ('sideChat' in record) return record.sideChat;
    if (record.metadata && typeof record.metadata === 'object' && 'sideChat' in (record.metadata as Record<string, unknown>)) {
        return (record.metadata as Record<string, unknown>).sideChat;
    }
    return undefined;
}

export function getSideChatMetadata(value: unknown): SideChatMetadata | null {
    const candidate = extractSideChatCandidate(value);
    if (candidate == null) return null;
    const parsed = SideChatMetadataSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
}

export function isSideChatSession(value: unknown): boolean {
    return getSideChatMetadata(value) !== null;
}

export function isUnpromotedSideChat(value: unknown): boolean {
    const sideChat = getSideChatMetadata(value);
    return sideChat !== null && sideChat.promotedAt === undefined;
}
