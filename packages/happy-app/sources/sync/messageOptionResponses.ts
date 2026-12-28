import { z } from 'zod';
import type { Message } from './typesMessage';

const OPTIONS_TAG_PATTERN = /<options(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?>/i;
export const MAX_SELECTED_OPTION_ANSWERS = 32;

export const messageOptionResponseSchema = z.object({
    status: z.enum(['answered', 'dismissed']),
    answer: z.string().optional(),
    selectedAnswers: z.array(z.string()).max(MAX_SELECTED_OPTION_ANSWERS).optional(),
    updatedAt: z.number().finite(),
});
export type MessageOptionResponse = z.infer<typeof messageOptionResponseSchema>;

export const stewardBotOnboardingReceiptSchema = z.object({
    botId: z.string().trim().min(1).max(64),
    version: z.number().int().positive().max(1000),
    status: z.enum(['triggered', 'completed']),
    triggeredAt: z.number().finite(),
});
export type StewardBotOnboardingReceipt = z.infer<typeof stewardBotOnboardingReceiptSchema>;

/** Prefer wire/block identity; legacy unindexed text still needs a replay-stable key. */
export function messageOptionKey(message: { text: string; createdAt: number }, wire?: string | null, block?: string | null) {
    if (wire) return JSON.stringify([wire, block ?? 'text:0']);
    let hash = 2166136261;
    for (let i = 0; i < message.text.length; i++) hash = Math.imul(hash ^ message.text.charCodeAt(i), 16777619);
    return JSON.stringify(['legacy', message.createdAt, hash >>> 0]);
}

/** Legacy cards have no receipt. A subsequent user reply closes the earlier
 * question, including replies sent through the normal composer or another device. */
export function inferMessageOptionResponses(messages: readonly Message[]) {
    const responses = new Map<string, MessageOptionResponse>();
    let reply: Extract<Message, { kind: 'user-text' }> | undefined;
    for (const message of [...messages].sort((a, b) => b.createdAt - a.createdAt)) {
        if (message.kind === 'user-text') reply = message;
        else if (reply && message.kind === 'agent-text' && OPTIONS_TAG_PATTERN.test(message.text)) {
            responses.set(message.id, { status: 'answered', answer: reply.displayText ?? reply.text, updatedAt: reply.createdAt });
        }
    }
    return responses;
}

export function withMessageOptionResponse<T extends { messageOptionResponses?: Record<string, MessageOptionResponse> }>(metadata: T, key: string, response: MessageOptionResponse): T {
    if (metadata.messageOptionResponses?.[key]) return metadata;
    // Never exceed schema max(32) for selectedAnswers; when >32 items are selected, omit selectedAnswers
    // so MetadataSchema remains valid on reload (resolved UI falls back to parsing `answer` lines).
    const sanitized = response.selectedAnswers && response.selectedAnswers.length > MAX_SELECTED_OPTION_ANSWERS
        ? (() => {
            const { selectedAnswers: _omitted, ...rest } = response;
            return rest;
        })()
        : response;
    const parsed = messageOptionResponseSchema.safeParse(sanitized);
    if (!parsed.success) return metadata;
    return { ...metadata, messageOptionResponses: { ...metadata.messageOptionResponses, [key]: parsed.data } };
}

/**
 * Idempotent CAS reducer for Steward Bot first-run onboarding receipts.
 * Never overwrites an already-recorded receipt for the same botId + version so reconnects/reloads cannot replay onboarding.
 */
export function withStewardBotOnboardingReceipt<T extends { stewardBotOnboarding?: StewardBotOnboardingReceipt }>(
    metadata: T,
    receipt: StewardBotOnboardingReceipt,
): T {
    const parsed = stewardBotOnboardingReceiptSchema.safeParse(receipt);
    if (!parsed.success) return metadata;
    const next = parsed.data;
    const existing = metadata.stewardBotOnboarding;
    if (existing && existing.botId === next.botId && existing.version >= next.version) {
        if (existing.status === 'completed' || next.status !== 'completed') {
            return metadata;
        }
    }
    return { ...metadata, stewardBotOnboarding: next };
}
