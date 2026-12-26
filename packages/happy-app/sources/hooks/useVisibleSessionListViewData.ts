import * as React from 'react';
import { getSideChatMetadata, isApplicationSession, isUnpromotedSideChat } from '@slopus/happy-wire';
import {
    SessionListViewItem,
    type SessionRowData,
    type SessionSideChatSummary,
    useSessionListViewData,
} from '@/sync/storage';
import {
    delegatedTaskNeedsSidebarAttention,
    getDelegatedTaskMetadata,
    isDelegatedTaskSession,
} from '@/utils/sessionDelegation';

// The drawer, empty state and list tabs can observe the same immutable
// snapshot. Share the projection, without retaining old accounts or pages.
const visibleLists = new WeakMap<SessionListViewItem[], SessionListViewItem[]>();

function collectRowMemberIds(row: Pick<SessionRowData, 'id' | 'executionSessionId' | 'conversationSessionIds'>): string[] {
    const ids = new Set<string>([row.id]);
    if (row.executionSessionId) ids.add(row.executionSessionId);
    if (row.conversationSessionIds) {
        for (const memberId of row.conversationSessionIds) {
            if (memberId) ids.add(memberId);
        }
    }
    return [...ids];
}

export function projectVisibleSessionListViewData(data: SessionListViewItem[] | null): SessionListViewItem[] | null {
    // Projects, Lists, and Timeline are all driven from this shared source.
    // Lifecycle archives belong exclusively to SessionHistoryList, so do not
    // expose archive rows, their date headers, or their visibility toggle here.
    if (!data) return data;
    const cached = visibleLists.get(data);
    if (cached) return cached;

    // No child or application metadata means no member lookup tables,
    // child sorting or per-row copying. Archive items are always omitted.
    if (data.every(item => item.type !== 'active-sessions'
        || item.sessions.every(row => !row.sideChat && !row.application && !row.delegatedTask))) {
        const result = data.filter(item => item.type === 'active-sessions' && item.sessions.length);
        visibleLists.set(data, result);
        return result;
    }

    const sideChatsByParent = new Map<string, SessionSideChatSummary[]>();
    const parentInfoByMemberId = new Map<string, { id: string; name: string }>();
    const activeRowByMemberId = new Map<string, SessionRowData>();
    const declaredParentByChildId = new Map<string, string>();
    const parentAttentionByChildId = new Map<string, 'input' | 'interrupted'>();

    for (const item of data) {
        if (item.type !== 'active-sessions') continue;
        for (const row of item.sessions) {
            if (isApplicationSession(row)) continue;
            const memberIds = collectRowMemberIds(row);
            for (const memberId of memberIds) {
                activeRowByMemberId.set(memberId, row);
            }
            if (row.delegatedChildSessionIds) {
                for (const childId of row.delegatedChildSessionIds) {
                    if (childId && childId !== row.id && !declaredParentByChildId.has(childId)) {
                        declaredParentByChildId.set(childId, row.id);
                    }
                }
            }
            if (row.delegatedInputChildSessionIds) {
                for (const childId of row.delegatedInputChildSessionIds) {
                    if (childId && childId !== row.id) {
                        parentAttentionByChildId.set(childId, 'input');
                    }
                }
            }
            if (row.delegatedInterruptedChildSessionIds) {
                for (const childId of row.delegatedInterruptedChildSessionIds) {
                    if (childId && childId !== row.id && parentAttentionByChildId.get(childId) !== 'input') {
                        parentAttentionByChildId.set(childId, 'interrupted');
                    }
                }
            }
            if (isUnpromotedSideChat(row)) {
                const sideChat = getSideChatMetadata(row);
                if (!sideChat || sideChat.preparing === true) continue;
                const list = sideChatsByParent.get(sideChat.parentSessionId);
                const summary: SessionSideChatSummary = {
                    id: row.id,
                    name: row.name,
                    state: row.state,
                    isConnected: row.isConnected,
                    hasUnread: row.hasUnread,
                    createdAt: row.createdAt,
                };
                if (list) list.push(summary);
                else sideChatsByParent.set(sideChat.parentSessionId, [summary]);
                continue;
            }
            const info = { id: row.id, name: row.name };
            for (const memberId of memberIds) {
                parentInfoByMemberId.set(memberId, info);
            }
        }
    }

    const getParentMemberId = (candidate: SessionRowData): string | undefined => {
        const delegated = getDelegatedTaskMetadata(candidate);
        if (delegated) {
            if (delegated.parentSessionId) return delegated.parentSessionId;
            for (const memberId of collectRowMemberIds(candidate)) {
                const declaredParentId = declaredParentByChildId.get(memberId);
                if (declaredParentId) return declaredParentId;
            }
            return undefined;
        }
        if (isUnpromotedSideChat(candidate)) {
            const sideChat = getSideChatMetadata(candidate);
            if (!sideChat || sideChat.preparing === true) return undefined;
            return sideChat.parentSessionId;
        }
        return undefined;
    };

    const hasVisibleDelegationOwner = (startRow: SessionRowData): boolean => {
        const visited = new Set<string>([startRow.id]);
        let parentMemberId = getParentMemberId(startRow);
        while (parentMemberId) {
            const parentRow = activeRowByMemberId.get(parentMemberId);
            if (!parentRow) return false;
            if (visited.has(parentRow.id)) return false;
            visited.add(parentRow.id);
            if (!isDelegatedTaskSession(parentRow) && !isUnpromotedSideChat(parentRow)) {
                return true;
            }
            parentMemberId = getParentMemberId(parentRow);
        }
        return false;
    };

    const shouldHideDelegatedTask = (row: SessionRowData): boolean => {
        if (!isDelegatedTaskSession(row)) return false;
        if (delegatedTaskNeedsSidebarAttention(row)) return false;
        const memberIds = collectRowMemberIds(row);
        for (const memberId of memberIds) {
            if (sideChatsByParent.get(memberId)?.length) return false;
            const parentAttention = parentAttentionByChildId.get(memberId);
            if (parentAttention === 'input') return false;
            if (parentAttention === 'interrupted' && !row.failedDismissed && !row.disconnectedDismissed) {
                return false;
            }
        }
        return hasVisibleDelegationOwner(row);
    };

    const result = data.flatMap((item) => {
        if (item.type !== 'active-sessions') return [];
        const sessions = item.sessions
            .filter(row => !isApplicationSession(row) && !isUnpromotedSideChat(row) && !shouldHideDelegatedTask(row))
            .map(row => {
                const memberIds = collectRowMemberIds(row);
                const byChildId = new Map<string, SessionSideChatSummary>();
                for (const memberId of memberIds) {
                    const children = sideChatsByParent.get(memberId);
                    if (!children) continue;
                    for (const child of children) {
                        if (!byChildId.has(child.id)) byChildId.set(child.id, child);
                    }
                }
                const sideChats = byChildId.size > 0
                    ? [...byChildId.values()].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
                    : undefined;

                const ownSideChat = getSideChatMetadata(row);
                let sideChatParentId: string | undefined;
                let sideChatParentName: string | undefined;
                if (ownSideChat && ownSideChat.promotedAt !== undefined) {
                    const parentInfo = parentInfoByMemberId.get(ownSideChat.parentSessionId);
                    sideChatParentId = parentInfo?.id ?? ownSideChat.parentSessionId;
                    const resolvedName = parentInfo?.name?.trim() || ownSideChat.originTitle?.trim();
                    if (resolvedName) sideChatParentName = resolvedName;
                }

                if (!sideChats && !sideChatParentId) return row;
                return {
                    ...row,
                    ...(sideChats ? { sideChatCount: sideChats.length, sideChats } : {}),
                    ...(sideChatParentId ? { sideChatParentId } : {}),
                    ...(sideChatParentName ? { sideChatParentName } : {}),
                };
            });
        return sessions.length ? [{ ...item, sessions }] : [];
    });
    visibleLists.set(data, result);
    return result;
}

export function useVisibleSessionListViewData(): SessionListViewItem[] | null {
    const data = useSessionListViewData();

    return React.useMemo(() => projectVisibleSessionListViewData(data), [data]);
}
