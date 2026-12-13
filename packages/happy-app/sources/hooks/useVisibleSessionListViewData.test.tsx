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
        act(() => renderer.unmount());
    });
});
