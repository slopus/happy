import type { StagedMessage } from './messageStagingQueue';

/** Display only: the caller supplies a verified committed chain. Preserve each
 * original source, draft, attachment and frozen transport; never retarget it. */
export function projectConversationStagedMessages(
    messages: readonly StagedMessage[], executionSessionId: string, committedSessionIds: readonly string[] = [],
): StagedMessage[] {
    const visible = new Set([executionSessionId, ...committedSessionIds]);
    return messages.filter(message => visible.has(message.sessionId) && (!message.manualRecovery
        || !message.manualRecovery.accepted && visible.has(message.manualRecovery.rootSessionId)));
}

/** Historical/frozen items can be taken back for editing or deleted, never
 * dispatched using the current target's connection and turn state. */
export function canSteerProjectedStagedMessage(message: StagedMessage, executionSessionId: string): boolean {
    return message.sessionId === executionSessionId && !message.transportEnvelope && !message.manualRecovery;
}
