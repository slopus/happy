import type { Metadata } from './storageTypes';

/** Native message forks need a verified reset boundary; portable branches carry
 * their own frozen, committed source descriptor instead of a native history. */
export function assertPortableContextSourceScope(metadata: Pick<Metadata,
    'forkedFromMessageId' | 'portableContextBoundary' | 'parentSessionId' | 'portableFork' | 'portableContext' | 'continuationOfSessionId'> | null | undefined): void {
    if (!metadata?.forkedFromMessageId || metadata.portableContextBoundary) return;
    const source = metadata.parentSessionId;
    const frozenFork = metadata.portableFork === 1 && !!source
        && metadata.continuationOfSessionId === source && metadata.portableContext?.sourceSessionId === source
        && metadata.portableContext.heads.some(head => head.sessionId === source);
    if (!frozenFork) throw new Error('portable-context-fork-boundary-unverified');
}
