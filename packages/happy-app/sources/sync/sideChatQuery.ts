import { getSideChatMetadata } from '@slopus/happy-wire';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import {
    createConversationSessionResolver,
    getConversationSessionChain,
} from './conversationSession';
import type { Session } from './storageTypes';

/**
 * Lists all non-archived side chats belonging to a logical parent conversation.
 * Builds a single conversation index per snapshot (O(N)) and verifies complete
 * chains for matched children so conflicting active pointers are never projected.
 */
export function listSessionSideChats(
    sessions: Record<string, Session>,
    parentRootOrExecutionId: string,
    parentConversationIds?: readonly string[],
    options?: {
        includePreparing?: boolean;
        resolver?: ReturnType<typeof createConversationSessionResolver>;
    },
): Session[] {
    const values = Object.values(sessions);
    const resolver = options?.resolver ?? createConversationSessionResolver(sessions, values);
    const resolvedParentRoot = resolver.resolveRoot(parentRootOrExecutionId) ?? parentRootOrExecutionId;
    const parentIds = new Set<string>([resolvedParentRoot, parentRootOrExecutionId, ...(parentConversationIds ?? [])]);
    const byChildRoot = new Map<string, Session>();

    for (const session of values) {
        if (!session || isSessionArchived(session)) continue;
        const verifiedRootId = resolver.resolveRoot(session.id);
        // Conflicting/unverified chain pointers must not project arbitrary active sessions.
        if (!verifiedRootId) continue;
        const childRoot = sessions[verifiedRootId];
        if (!childRoot || isSessionArchived(childRoot)) continue;
        const sideChat = getSideChatMetadata(childRoot.metadata);
        if (!sideChat) continue;
        // Hide unready/preparing side chats from other tabs until context & permission commit (R3-P0-4).
        if (sideChat.preparing === true && !options?.includePreparing) continue;
        const linkedParentRoot = resolver.resolveRoot(sideChat.parentSessionId) ?? sideChat.parentSessionId;
        if (!parentIds.has(sideChat.parentSessionId) && !parentIds.has(linkedParentRoot)) continue;

        const activeId = resolver.resolveActive(childRoot.id);
        if (!activeId) continue;
        // Verify complete chain only for the few matched side chats of this parent (keeps O(N) scaling).
        const chain = getConversationSessionChain(sessions, childRoot.id);
        if (!chain || !chain.includes(childRoot.id) || !chain.includes(activeId)) continue;
        const activeSession = sessions[activeId];
        if (!activeSession || isSessionArchived(activeSession)) continue;
        const projected: Session = activeSession.id === childRoot.id
            ? childRoot
            : {
                ...activeSession,
                id: childRoot.id,
                createdAt: childRoot.createdAt,
                metadata: activeSession.metadata
                    ? { ...activeSession.metadata, summary: childRoot.metadata?.summary, sideChat }
                    : childRoot.metadata,
            };
        byChildRoot.set(childRoot.id, projected);
    }

    return [...byChildRoot.values()].sort((a, b) => a.createdAt - b.createdAt);
}
