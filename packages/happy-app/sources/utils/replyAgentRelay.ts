import type { AgentTextMessage, Message } from '@/sync/typesMessage';

export type ReplyAgentRelay = {
    messageId: string;
    agents: { key: string; label: string; available: boolean }[];
    busyAgent: string | null;
    onRelay: (agent: string) => Promise<boolean>;
};

/** Histories are newest first. A new user turn or question supersedes the old answer. */
export function latestRelayReply(messages: readonly Message[]): AgentTextMessage | undefined {
    for (const message of messages) {
        if (message.kind === 'user-text') return undefined;
        if (message.kind !== 'agent-text' || message.isThinking) continue;
        return message.asyncQuestion || !message.text.trim() ? undefined : message;
    }
}

export function replyRelayInstruction(reply: AgentTextMessage): string {
    return `Continue the conversation by responding to the preceding assistant answer. Use the full conversation context and the answer quoted below. Add useful new perspectives, identify blind spots, or develop the ideas further; avoid repeating the answer or opening with generic agreement. This is a request for further thinking, not permission to implement, publish, or take new external actions. Follow the user's existing constraints. Reply in the user's language.\n\n<preceding-answer>\n${reply.text}\n</preceding-answer>`;
}
