import * as React from 'react';
import { getSideChatMetadata, isApplicationSession, isUnpromotedSideChat } from '@slopus/happy-wire';
import { SessionListViewItem, type SessionSideChatSummary, useSessionListViewData } from '@/sync/storage';

// The drawer, empty state and list tabs can observe the same immutable
// snapshot. Share the projection, without retaining old accounts or pages.
const visibleLists = new WeakMap<SessionListViewItem[], SessionListViewItem[]>();

export function useVisibleSessionListViewData(): SessionListViewItem[] | null {
    const data = useSessionListViewData();

    return React.useMemo(() => {
        // Projects, Lists, and Timeline are all driven from this shared source.
        // Lifecycle archives belong exclusively to SessionHistoryList, so do not
        // expose archive rows, their date headers, or their visibility toggle here.
        if (!data) return data;
        const cached = visibleLists.get(data);
        if (cached) return cached;

        // No child or application metadata means no member lookup tables,
        // child sorting or per-row copying. Archive items are always omitted.
        if (data.every(item => item.type !== 'active-sessions'
            || item.sessions.every(row => !row.sideChat && !row.application))) {
            const result = data.filter(item => item.type === 'active-sessions' && item.sessions.length);
            visibleLists.set(data, result);
            return result;
        }

        const sideChatsByParent = new Map<string, SessionSideChatSummary[]>();
        const parentInfoByMemberId = new Map<string, { id: string; name: string }>();

        for (const item of data) {
            if (item.type !== 'active-sessions') continue;
            for (const row of item.sessions) {
                if (isApplicationSession(row)) continue;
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
                parentInfoByMemberId.set(row.id, info);
                if (row.executionSessionId) parentInfoByMemberId.set(row.executionSessionId, info);
                if (row.conversationSessionIds) {
                    for (const memberId of row.conversationSessionIds) {
                        parentInfoByMemberId.set(memberId, info);
                    }
                }
            }
        }

        const result = data.flatMap((item) => {
            if (item.type !== 'active-sessions') return [];
            const sessions = item.sessions
                .filter(row => !isApplicationSession(row) && !isUnpromotedSideChat(row))
                .map(row => {
                    const memberIds = new Set<string>([
                        row.id,
                        ...(row.executionSessionId ? [row.executionSessionId] : []),
                        ...(row.conversationSessionIds ?? []),
                    ]);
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
    }, [data]);
}
