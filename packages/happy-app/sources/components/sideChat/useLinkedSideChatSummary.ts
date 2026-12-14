import * as React from 'react';
import type { SideChatMetadata } from '@slopus/happy-wire';
import { storage } from '@/sync/storage';
import { listSessionSideChats } from '@/sync/sideChatQuery';
import { resolveConversationRootSessionId } from '@/sync/conversationSession';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import { isSessionInProgress } from '@/utils/sessionDelegation';
import { getSessionName, resolveSessionState } from '@/utils/sessionUtils';
import type { Session } from '@/sync/storageTypes';

export type LinkedSideChatSummary = {
    count: number;
    hasActive: boolean;
};

export type SideChatParentInfo = {
    parentId: string;
    parentTitle?: string;
};

const EMPTY_SUMMARY: LinkedSideChatSummary = { count: 0, hasActive: false };
const EMPTY_SESSIONS: Record<string, Session> = {};

function subscribeStorage(listener: () => void): () => void {
    const sub = (storage as { subscribe?: (cb: () => void) => () => void }).subscribe;
    return typeof sub === 'function' ? sub(listener) : () => {};
}

function getStorageSessions(): Record<string, Session> {
    return (storage.getState()?.sessions as Record<string, Session> | undefined) ?? EMPTY_SESSIONS;
}

export function useLinkedSideChatSummary(
    parentRootId: string,
    conversationSessionIds: readonly string[],
    enabled: boolean,
): LinkedSideChatSummary {
    const convKey = conversationSessionIds.join('\0');
    const conversationIdsRef = React.useRef(conversationSessionIds);
    conversationIdsRef.current = conversationSessionIds;

    const cacheRef = React.useRef<{
        sessions: Record<string, Session> | null;
        parentRootId: string;
        convKey: string;
        enabled: boolean;
        value: LinkedSideChatSummary;
    }>({
        sessions: null,
        parentRootId: '',
        convKey: '',
        enabled: false,
        value: EMPTY_SUMMARY,
    });

    const getSnapshot = React.useCallback((): LinkedSideChatSummary => {
        if (!enabled) return EMPTY_SUMMARY;
        const sessions = getStorageSessions();
        const cache = cacheRef.current;
        if (
            cache.enabled === enabled
            && cache.sessions === sessions
            && cache.parentRootId === parentRootId
            && cache.convKey === convKey
        ) {
            return cache.value;
        }
        const linked = listSessionSideChats(sessions, parentRootId, conversationIdsRef.current);
        const count = linked.length;
        const hasActive = linked.some((child) => {
            const state = resolveSessionState(child).state;
            return isSessionInProgress(state) || state === 'permission_required';
        });
        const nextValue = (cache.value.count === count && cache.value.hasActive === hasActive)
            ? cache.value
            : (count === 0 && !hasActive ? EMPTY_SUMMARY : { count, hasActive });
        cacheRef.current = { sessions, parentRootId, convKey, enabled, value: nextValue };
        return nextValue;
    }, [convKey, enabled, parentRootId]);

    return React.useSyncExternalStore(subscribeStorage, getSnapshot, getSnapshot);
}

export function useSideChatParentInfo(
    sideChatMeta: SideChatMetadata | null,
    enabled: boolean,
): SideChatParentInfo | null {
    const parentSessionId = sideChatMeta?.parentSessionId ?? '';
    const originTitle = sideChatMeta?.originTitle?.trim() || undefined;
    const cacheRef = React.useRef<{
        sessions: Record<string, Session> | null;
        parentSessionId: string;
        originTitle?: string;
        enabled: boolean;
        value: SideChatParentInfo | null;
    }>({
        sessions: null,
        parentSessionId: '',
        originTitle: undefined,
        enabled: false,
        value: null,
    });

    const getSnapshot = React.useCallback((): SideChatParentInfo | null => {
        if (!enabled || !parentSessionId) return null;
        const sessions = getStorageSessions();
        const cache = cacheRef.current;
        if (
            cache.enabled === enabled
            && cache.sessions === sessions
            && cache.parentSessionId === parentSessionId
            && cache.originTitle === originTitle
        ) {
            return cache.value;
        }
        const resolvedRootId = resolveConversationRootSessionId(sessions, parentSessionId) ?? parentSessionId;
        const parentSession = sessions[resolvedRootId] ?? sessions[parentSessionId];
        const liveTitle = parentSession && !isSessionArchived(parentSession)
            ? getSessionName(parentSession)?.trim() || undefined
            : undefined;
        const nextTitle = liveTitle || originTitle;
        const nextValue = (
            cache.value !== null
            && cache.value.parentId === resolvedRootId
            && cache.value.parentTitle === nextTitle
        )
            ? cache.value
            : { parentId: resolvedRootId, ...(nextTitle ? { parentTitle: nextTitle } : {}) };
        cacheRef.current = { sessions, parentSessionId, originTitle, enabled, value: nextValue };
        return nextValue;
    }, [enabled, originTitle, parentSessionId]);

    return React.useSyncExternalStore(subscribeStorage, getSnapshot, getSnapshot);
}
