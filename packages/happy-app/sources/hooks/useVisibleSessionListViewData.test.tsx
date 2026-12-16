import * as React from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import { useVisibleSessionListViewData } from './useVisibleSessionListViewData';

const fixtures = vi.hoisted(() => ({
    data: null as any,
}));

vi.mock('@/sync/storage', () => ({
    useSessionListViewData: () => fixtures.data,
    useSetting: () => false,
}));

function Result({ value }: { value: unknown }) {
    return <View value={value} />;
}

function View(_props: { value: unknown }) {
    return null;
}

function renderVisibleRows() {
    let renderer: TestRenderer.ReactTestRenderer;
    function Subject() {
        return <Result value={useVisibleSessionListViewData()} />;
    }
    act(() => { renderer = TestRenderer.create(<Subject />); });
    return renderer!;
}

describe('useVisibleSessionListViewData', () => {
    it('shares one projection per snapshot and invalidates it when a side chat appears', () => {
        const parent = { id: 'parent', active: true };
        const group = { type: 'active-sessions', sessions: [parent] };
        fixtures.data = [group, { type: 'session', session: { id: 'archived' } }];
        const first = renderVisibleRows();
        const other = renderVisibleRows();
        const rows = first.root.findByType(View).props.value;
        expect(rows).toEqual([group]);
        expect(rows[0]).toBe(group);
        expect(other.root.findByType(View).props.value).toBe(rows);
        fixtures.data = [{ ...group, sessions: [parent, {
            id: 'child', sideChat: { version: 1, parentSessionId: 'parent' },
        }] }];
        const next = renderVisibleRows();
        expect(next.root.findByType(View).props.value[0].sessions[0].sideChatCount).toBe(1);
        expect(rows[0].sessions[0]).toBe(parent);
        act(() => { first.unmount(); other.unmount(); next.unmount(); });
    });

    it('keeps lifecycle-archived sessions out of the shared Projects, Lists, and Timeline source', () => {
        fixtures.data = [
            { type: 'active-sessions', sessions: [
                { id: 'online', active: true, archived: false },
                { id: 'disconnected', active: false, archived: false },
                { id: 'app', application: { appId: 'advisor', bindingId: 'binding' } },
            ] },
            { type: 'project-group', displayPath: '~/paws', machine: { id: 'mac' } },
            { type: 'session', session: { id: 'archived', archived: true } },
        ];

        const renderer = renderVisibleRows();

        expect(renderer.root.findByType(View).props.value).toEqual([
            { type: 'active-sessions', sessions: [
                { id: 'online', active: true, archived: false },
                { id: 'disconnected', active: false, archived: false },
            ] },
        ]);
        act(() => renderer.unmount());
    });

    it('hides unpromoted side chats while projecting sideChatCount onto parent and reveals promoted side chats', () => {
        fixtures.data = [
            { type: 'active-sessions', sessions: [
                { id: 'parent-1', active: true, archived: false },
                { id: 'sc-1', active: true, archived: false, sideChat: { version: 1, parentSessionId: 'parent-1' } },
                { id: 'sc-2', active: true, archived: false, sideChat: { version: 1, parentSessionId: 'parent-1' } },
                { id: 'sc-promoted', active: true, archived: false, sideChat: { version: 1, parentSessionId: 'parent-1', promotedAt: 1797000000000 } },
            ] },
        ];

        const renderer = renderVisibleRows();
        const rows = (renderer.root.findByType(View).props.value as any)[0].sessions;
        expect(rows.map((r: any) => r.id)).toEqual(['parent-1', 'sc-promoted']);
        expect(rows[0].sideChatCount).toBe(2);
        expect(rows[1].sideChatCount).toBeUndefined();
        act(() => renderer.unmount());
    });

    it('counts side chats across all execution IDs of a switched parent and preserves root sideChat on switched child (R1-P1-8, R1-P1-12)', async () => {
        const { projectConversationSessions } = await import('@/sync/conversationSession');
        const rootSide: any = {
            id: 'sc-root',
            seq: 1,
            createdAt: 1000,
            updatedAt: 1000,
            active: false,
            activeAt: 1000,
            metadata: {
                path: '/repo',
                host: 'mac',
                flavor: 'antigravity',
                conversationActiveSessionId: 'sc-exec-2',
                sideChat: { version: 1, parentSessionId: 'parent-exec-1' },
            },
            metadataVersion: 2,
        };
        const switchedSide: any = {
            id: 'sc-exec-2',
            seq: 2,
            createdAt: 2000,
            updatedAt: 2000,
            active: true,
            activeAt: 2000,
            metadata: {
                path: '/repo',
                host: 'mac',
                flavor: 'codex',
                conversationRootSessionId: 'sc-root',
                continuationOfSessionId: 'sc-root',
            },
            metadataVersion: 1,
        };
        const projected = projectConversationSessions({ 'sc-root': rootSide, 'sc-exec-2': switchedSide });
        expect(projected).toHaveLength(1);
        expect(projected[0].id).toBe('sc-root');
        expect(projected[0].metadata?.sideChat).toEqual({ version: 1, parentSessionId: 'parent-exec-1' });

        fixtures.data = [
            {
                type: 'active-sessions',
                sessions: [
                    { id: 'parent-root', conversationSessionIds: ['parent-root', 'parent-exec-1', 'parent-exec-2'], active: true, archived: false },
                    { id: 'sc-root', active: true, archived: false, sideChat: projected[0].metadata?.sideChat },
                ],
            },
        ];
        const renderer = renderVisibleRows();
        const rows = (renderer.root.findByType(View).props.value as any)[0].sessions;
        expect(rows.map((r: any) => r.id)).toEqual(['parent-root']);
        expect(rows[0].sideChatCount).toBe(1);
        expect(rows[0].sideChats).toHaveLength(1);
        expect(rows[0].sideChats[0].id).toBe('sc-root');
        act(() => renderer.unmount());
    });

    it('projects sorted unpromoted sideChats excluding preparing drafts and attaches parent origin onto promoted side chats', () => {
        fixtures.data = [
            {
                type: 'active-sessions',
                sessions: [
                    {
                        id: 'parent-1',
                        name: 'GPT + Blender 主对话',
                        conversationSessionIds: ['parent-1', 'parent-exec-2'],
                        active: true,
                        archived: false,
                        state: 'completed',
                        isConnected: true,
                        hasUnread: false,
                    },
                    {
                        id: 'sc-later',
                        name: 'Blender 测试',
                        createdAt: 2000,
                        active: true,
                        archived: false,
                        state: 'running',
                        isConnected: true,
                        hasUnread: false,
                        sideChat: { version: 1, parentSessionId: 'parent-exec-2' },
                    },
                    {
                        id: 'sc-earlier',
                        name: 'HotRepo 讨论',
                        createdAt: 1000,
                        active: true,
                        archived: false,
                        state: 'completed',
                        isConnected: true,
                        hasUnread: true,
                        sideChat: { version: 1, parentSessionId: 'parent-1' },
                    },
                    {
                        id: 'sc-preparing',
                        name: 'Draft',
                        createdAt: 3000,
                        active: true,
                        archived: false,
                        state: 'idle',
                        isConnected: true,
                        hasUnread: false,
                        sideChat: { version: 1, parentSessionId: 'parent-1', preparing: true },
                    },
                    {
                        id: 'sc-promoted-live',
                        name: '独立子会话',
                        createdAt: 4000,
                        active: true,
                        archived: false,
                        state: 'completed',
                        isConnected: true,
                        hasUnread: false,
                        sideChat: { version: 1, parentSessionId: 'parent-exec-2', promotedAt: 1797000000000 },
                    },
                    {
                        id: 'sc-promoted-orphan',
                        name: '已归档主对话的子会话',
                        createdAt: 5000,
                        active: true,
                        archived: false,
                        state: 'idle',
                        isConnected: false,
                        hasUnread: false,
                        sideChat: { version: 1, parentSessionId: 'missing-parent', originTitle: '旧主对话', promotedAt: 1797000001000 },
                    },
                ],
            },
        ];

        const renderer = renderVisibleRows();
        const rows = (renderer.root.findByType(View).props.value as any)[0].sessions;
        expect(rows.map((r: any) => r.id)).toEqual(['parent-1', 'sc-promoted-live', 'sc-promoted-orphan']);
        expect(rows[0].sideChatCount).toBe(2);
        expect(rows[0].sideChats).toEqual([
            { id: 'sc-earlier', name: 'HotRepo 讨论', state: 'completed', isConnected: true, hasUnread: true, createdAt: 1000 },
            { id: 'sc-later', name: 'Blender 测试', state: 'running', isConnected: true, hasUnread: false, createdAt: 2000 },
        ]);
        expect(rows[1].sideChatParentId).toBe('parent-1');
        expect(rows[1].sideChatParentName).toBe('GPT + Blender 主对话');
        expect(rows[2].sideChatParentId).toBe('missing-parent');
        expect(rows[2].sideChatParentName).toBe('旧主对话');
        act(() => renderer.unmount());
    });
});
