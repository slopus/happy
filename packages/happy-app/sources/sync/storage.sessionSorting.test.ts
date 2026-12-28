import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});

vi.mock('react-native', () => ({
    Platform: { OS: 'web' },
}));

vi.mock('expo-modules-core', () => ({
    Platform: { OS: 'web' },
    requireNativeModule: () => ({}),
    requireOptionalNativeModule: () => ({}),
}));

vi.mock('expo-constants', () => ({
    default: { expoConfig: { extra: {} } },
}));

vi.mock('expo', () => ({}));

vi.mock('expo-secure-store', () => ({
    getItemAsync: vi.fn(),
    setItemAsync: vi.fn(),
    deleteItemAsync: vi.fn(),
}));

vi.mock('./sync', () => ({
    sync: {},
}));

vi.mock('@/modal', () => ({
    Modal: {},
}));

vi.mock('@/realtime/RealtimeSession', () => ({
    getCurrentRealtimeSessionId: () => null,
    getVoiceSession: () => null,
}));

vi.mock('@/components/tools/knownTools', () => ({
    isMutableTool: () => false,
}));

import { storage } from './storage';
import type { Session } from './storageTypes';
import { projectVisibleSessionListViewData } from '@/hooks/useVisibleSessionListViewData';

function session(id: string, createdAt: number, updatedAt: number, activeAt = updatedAt): Session {
    return {
        id,
        seq: 1,
        createdAt,
        updatedAt,
        lastMessageAt: updatedAt,
        lastUserMessageAt: updatedAt,
        active: false,
        activeAt,
        metadata: null,
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: updatedAt,
        presence: updatedAt,
    };
}

describe('storage session ordering', () => {
    beforeEach(() => {
        storage.setState({
            sessions: {},
            sessionsData: null,
            sessionListViewData: null,
            sessionMessages: {},
        });
    });

    it('orders legacy session data by latest activity instead of creation time', () => {
        storage.getState().applySessions([
            session('created-today', 200, 100),
            session('continued-today', 100, 200),
        ], { replace: true });

        const sessionIds = storage.getState().sessionsData
            ?.filter((item): item is Session => typeof item !== 'string')
            .map((item) => item.id);

        expect(sessionIds).toEqual(['continued-today', 'created-today']);
    });

    it('keeps a warm yesterday conversation in yesterday despite today heartbeats and metadata', () => {
        const yesterday = new Date(2026, 7, 5, 20).getTime();
        const today = new Date(2026, 7, 6, 10).getTime();
        const warm = { ...session('warm', yesterday - 100, today, today), lastMessageAt: yesterday, active: true };
        storage.getState().applySessions([warm], { replace: true });
        const row = () => storage.getState().sessionListViewData?.find(item => item.type === 'active-sessions');
        expect(row()).toMatchObject({ sessions: [{ activityAt: yesterday }] });
        storage.getState().applySessions([{ ...warm, activeAt: today + 1000, updatedAt: today + 1000 }]);
        expect(row()).toMatchObject({ sessions: [{ activityAt: yesterday }] });
        storage.getState().applySessions([{ ...warm, active: false }]);
        expect(row()).toMatchObject({ sessions: [{ activityAt: yesterday }] });
    });

    it('promotes a continued conversation once and ignores older snapshots and later heartbeats', () => {
        const old = session('continued', 10, 20);
        const recent = session('recent', 25, 30);
        storage.getState().applySessions([old, recent]);
        const order = () => storage.getState().sessionListViewData?.find(item => item.type === 'active-sessions');
        expect(order()).toMatchObject({ sessions: [{ id: 'recent' }, { id: 'continued' }] });
        storage.getState().applySessions([{ ...old, lastMessageAt: 40, lastUserMessageAt: 40 }]);
        expect(order()).toMatchObject({ sessions: [{ id: 'continued' }, { id: 'recent' }] });
        storage.getState().applySessions([{ ...old, activeAt: 1000, updatedAt: 1000 }]);
        expect(order()).toMatchObject({ sessions: [{ id: 'continued', activityAt: 40 }, { id: 'recent' }] });
        expect(storage.getState().sessions.continued.lastMessageAt).toBe(40);
    });
    it('replaces an empty new shell fallback with the older imported conversation clock', () => {
        const shell = { ...session('imported', 1000, 1000), lastMessageAt: null };
        storage.getState().applySessions([shell]);
        storage.getState().applySessions([{ ...shell, lastMessageAt: 20 }]);
        expect(storage.getState().sessions.imported.lastMessageAt).toBe(20);
        expect(storage.getState().sessionListViewData).toMatchObject([{ sessions: [{ activityAt: 20 }] }]);
    });

});


describe('sidebar status priority and durable user recency', () => {
    beforeEach(() => storage.setState({ sessions: {}, sessionsData: null, sessionListViewData: null, sessionMessages: {} }));
    const ids = () => (storage.getState().sessionListViewData?.find(row => row.type === 'active-sessions') as any)?.sessions.map((row: any) => row.id);
    it('does not swap running rows when Agent messages, heartbeats, and metadata alternate', () => {
        const a = { ...session('a', 1, 100), lastUserMessageAt: 10, active: true,
            agentState: { turnStatus: { status: 'running' as const, updatedAt: 100 } } };
        const b = { ...session('b', 2, 200), lastUserMessageAt: 9, active: true,
            agentState: { turnStatus: { status: 'running' as const, updatedAt: 200 } } };
        storage.getState().applySessions([a, b]);expect(ids()).toEqual(['a', 'b']);
        storage.getState().applySessions([{ ...b, lastMessageAt: 300, activeAt: 300 }]);expect(ids()).toEqual(['a', 'b']);
        storage.getState().applySessions([{ ...a, lastMessageAt: 400, updatedAt: 400 }]);expect(ids()).toEqual(['a', 'b']);
        storage.getState().applySessions([{ ...b, lastUserMessageAt: 11 }]);expect(ids()).toEqual(['b', 'a']);
        storage.getState().applySessions([{ ...b, lastUserMessageAt: 8 }]);expect(ids()).toEqual(['b', 'a']);
    });
    it('keeps execution priority independent of reconnection and settles completion once', () => {
        const running = { ...session('running', 1, 100), active: true, lastUserMessageAt: 10,
            agentState: { turnStatus: { status: 'running' as const, updatedAt: 100 } } };
        const done = { ...session('done', 2, 200), lastUserMessageAt: 20,
            agentState: { turnStatus: { status: 'completed' as const, updatedAt: 200 } } };
        storage.getState().applySessions([done, running]);expect(ids()).toEqual(['running', 'done']);
        storage.getState().applySessions([{ ...running, active: false, presence: 900 }]);expect(ids()).toEqual(['running', 'done']);
        storage.getState().applySessions([{ ...running, agentState: { turnStatus: { status: 'completed', updatedAt: 1000 } } }]);expect(ids()).toEqual(['done', 'running']);
        storage.getState().applySessions([{ ...done, lastMessageAt: 2000 }]);expect(ids()).toEqual(['done', 'running']);
    });
    it('merges the encrypted metadata clock while retaining a newer local verified send', () => {
        const a = { ...session('a', 1, 1000), lastUserMessageAt: 100, metadata: { path: '/r', host: 'h', lastUserMessageAt: 120 } };
        storage.getState().applySessions([a]);expect(storage.getState().sessions.a.lastUserMessageAt).toBe(120);
        storage.getState().applySessions([{ ...a, lastUserMessageAt: 90, metadata: { ...a.metadata, lastUserMessageAt: 80 } }]);
        expect(storage.getState().sessions.a.lastUserMessageAt).toBe(120);
    });
});

describe('logical conversation sidebar projection', () => {
    beforeEach(() => storage.setState({ sessions: {}, sessionsData: null, sessionListViewData: null, sessionMessages: {}, unreadSessionIds: new Set(), currentViewingSessionId: null }));
    const rows = () => storage.getState().sessionListViewData?.flatMap(item => item.type === 'active-sessions' ? item.sessions : item.type === 'session' ? [item.session] : []) ?? [];
    const metadata = { path: '/repo', host: 'mac', machineId: 'machine' };

    it('keeps a projected parent in priority until its active worker finishes the review', () => {
        const root = { ...session('root', 1, 10), metadata: { ...metadata, conversationActiveSessionId: 'target' } };
        const review = { id: 'r', version: 2, parentSessionId: 'target', title: '评审', roleName: 'Codex',
            status: 'running', startedAt: 5, updatedAt: 6, resultAvailable: false, agent: 'codex' } as const;
        const target = { ...session('target', 2, 30), active: true, presence: 'online' as const,
            metadata: { ...metadata, conversationRootSessionId: 'root', delegationV2: { version: 2 as const, tasks: [review], roles: [] } },
            agentState: { turnStatus: { status: 'completed' as const, updatedAt: 30 } } };
        storage.getState().applySessions([root, target, session('newer', 100, 100)]);
        expect(rows()[0]).toMatchObject({ id: 'root', state: 'waiting_review', executionPriority: 0 });
        const done = { ...target, metadataVersion: 2, metadata: { ...target.metadata,
            delegationV2: { ...target.metadata.delegationV2, tasks: [{ ...review, status: 'completed' as const, finishedAt: 40 }] } } };
        storage.getState().applySessions([done]);
        expect(rows()[0].state).toBe('waiting_review');
        storage.getState().applySessions([{ ...done, agentStateVersion: 3, agentState: { turnStatus: { status: 'completed', updatedAt: 50 } } }]);
        expect(rows().find(row => row.id === 'root')).toMatchObject({ state: 'completed', executionPriority: 1 });
    });

    it('shows one stable row with the active worker status, root title, and real action identity', () => {
        const root = { ...session('root', 1, 10), metadata: { ...metadata, conversationActiveSessionId: 'target', summary: { text: 'Kept title', updatedAt: 1 } } };
        const target = { ...session('target', 20, 30), active: true, presence: 'online' as const,
            metadata: { ...metadata, conversationRootSessionId: 'root', flavor: 'antigravity', summary: { text: 'Worker title', updatedAt: 30 } },
            agentState: { turnStatus: { status: 'running' as const, updatedAt: 30 } } };
        storage.getState().applySessions([root, target, session('other-chat', 3, 25)]);
        expect(rows().map(row => row.id)).toEqual(['root', 'other-chat']);
        expect(rows()[0]).toMatchObject({ id: 'root', executionSessionId: 'target', name: 'Kept title', flavor: 'antigravity', state: 'running', createdAt: 1, lastUserMessageAt: 30 });
        expect(storage.getState().sessions.root.metadata?.flavor).toBeUndefined();
        expect(storage.getState().sessions.target.id).toBe('target');
        storage.getState().updateSessionDraft('target', 'next request');
        expect(rows()[0].hasDraft).toBe(true);
        storage.getState().updateSessionDraft('target', null);
        expect(rows()[0].hasDraft).toBe(false);
    });

    it('aggregates unread work across segments and clears it by viewing the active worker', () => {
        storage.getState().applySessions([
            { ...session('root', 1, 10), metadata: { ...metadata, conversationActiveSessionId: 'target' } },
            { ...session('previous', 2, 20), metadata: { ...metadata, conversationRootSessionId: 'root' } },
            { ...session('target', 3, 30), metadata: { ...metadata, conversationRootSessionId: 'root' } },
        ]);
        storage.getState().markSessionUnread('previous');
        storage.getState().markSessionUnread('target');
        expect(rows()).toMatchObject([{ id: 'root', hasUnread: true }]);
        storage.getState().setCurrentViewingSession('target');
        expect(storage.getState().currentViewingSessionId).toBe('target');
        expect(rows()[0].hasUnread).toBe(false);
        expect(storage.getState().unreadSessionIds.size).toBe(0);
        storage.getState().markSessionUnread('root');
        storage.getState().markSessionRead('target');
        expect(rows()[0].hasUnread).toBe(false);
    });

    it('marks completions unread while the primary route pane is visually hidden by split maximize and clears unread on restore (V3R2-P2-7)', () => {
        storage.getState().applySessions([
            { ...session('main-1', 1, 10), active: true, presence: 'online', thinking: true },
        ]);
        storage.getState().setCurrentViewingSession('main-1');
        storage.getState().setViewingSessionVisible('main-1', false);
        // Primary navigation route stays owned while visual visibility is false
        expect(storage.getState().currentViewingSessionId).toBe('main-1');
        expect(storage.getState().hiddenViewingSessionId).toBe('main-1');

        // Session completes while Main is obscured by a maximized side pane -> marked unread!
        storage.getState().applySessions([
            { ...session('main-1', 1, 20), active: true, presence: 'online', thinking: false },
        ]);
        expect(storage.getState().unreadSessionIds.has('main-1')).toBe(true);
        expect(rows()[0].hasUnread).toBe(true);

        // Restoring Main pane visibility clears unread cleanly
        storage.getState().setViewingSessionVisible('main-1', true);
        expect(storage.getState().hiddenViewingSessionId).toBeNull();
        expect(storage.getState().unreadSessionIds.has('main-1')).toBe(false);
        expect(rows()[0].hasUnread).toBe(false);
    });

    it('lights unread on realtime Bot milestones for unopened sessions and suppresses only silent-noop turns without erasing pre-existing unread', () => {
        storage.setState({ suppressNextIdleUnreadSessionIds: new Set() });
        storage.getState().applySessions([
            { ...session('bot-1', 1, 10), active: true, presence: 'online', thinking: false },
        ]);

        // Unopened Bot receives realtime milestone while user views another session -> lights unread
        storage.getState().setCurrentViewingSession('other-session');
        storage.getState().markRealtimeBotMilestoneUnread('bot-1');
        expect(storage.getState().unreadSessionIds.has('bot-1')).toBe(true);

        // A later silent-noop scheduled run starts and completes -> MUST NOT erase pre-existing unread!
        storage.getState().applySessions([
            { ...session('bot-1', 1, 20), active: true, presence: 'online', thinking: true },
        ]);
        storage.getState().setSessionSuppressNextIdleUnread('bot-1', true);
        storage.getState().applySessions([
            { ...session('bot-1', 1, 30), active: true, presence: 'online', thinking: false },
        ]);
        expect(storage.getState().unreadSessionIds.has('bot-1')).toBe(true);
        expect(storage.getState().suppressNextIdleUnreadSessionIds.has('bot-1')).toBe(false);

        // User reads the Bot, then a quiet silent-noop scheduled check completes -> stays read (no noise)
        storage.getState().markSessionRead('bot-1');
        expect(storage.getState().unreadSessionIds.has('bot-1')).toBe(false);
        storage.getState().applySessions([
            { ...session('bot-1', 1, 40), active: true, presence: 'online', thinking: true },
        ]);
        storage.getState().setSessionSuppressNextIdleUnread('bot-1', true);
        storage.getState().applySessions([
            { ...session('bot-1', 1, 50), active: true, presence: 'online', thinking: false },
        ]);
        expect(storage.getState().unreadSessionIds.has('bot-1')).toBe(false);

        // Next real (non-noop) turn completes -> suppression was already consumed, so unread lights cleanly
        storage.getState().applySessions([
            { ...session('bot-1', 1, 60), active: true, presence: 'online', thinking: true },
        ]);
        storage.getState().applySessions([
            { ...session('bot-1', 1, 70), active: true, presence: 'online', thinking: false },
        ]);
        expect(storage.getState().unreadSessionIds.has('bot-1')).toBe(true);

        // Actively viewing the Bot suppresses realtime milestone unread
        storage.getState().setCurrentViewingSession('bot-1');
        expect(storage.getState().unreadSessionIds.has('bot-1')).toBe(false);
        storage.getState().markRealtimeBotMilestoneUnread('bot-1');
        expect(storage.getState().unreadSessionIds.has('bot-1')).toBe(false);
    });

    it('keeps a separately requested continuation visible and never hides an inconsistent target', () => {
        storage.getState().applySessions([
            { ...session('root', 1, 10), metadata: { ...metadata, conversationActiveSessionId: 'wrong' } },
            { ...session('wrong', 2, 20), metadata: { ...metadata, conversationRootSessionId: 'elsewhere' } },
            { ...session('separate', 3, 30), metadata: { ...metadata, continuationOfSessionId: 'root' } },
        ]);
        expect(new Set(rows().map(row => row.id))).toEqual(new Set(['root', 'wrong', 'separate']));
    });

    it('hides healthy delegated workers from the visible sidebar while preserving priority order, linked children, orphan fallback, and attention surfacing', () => {
        const visibleRows = () => projectVisibleSessionListViewData(storage.getState().sessionListViewData)
            ?.flatMap(item => item.type === 'active-sessions' ? item.sessions : []) ?? [];

        const reviewTask = {
            id: 'task-review',
            version: 1,
            parentSessionId: 'parent-exec-2',
            childSessionId: 'delegated-review',
            title: '只读审查',
            roleName: 'Reviewer',
            status: 'running',
            startedAt: 50,
            updatedAt: 50,
            resultAvailable: false,
            agent: 'codex',
        } as const;
        const parentRoot: Session = {
            ...session('parent-root', 10, 10),
            lastUserMessageAt: 10,
            metadata: { ...metadata, conversationActiveSessionId: 'parent-exec-2' },
        };
        const parentExec1: Session = {
            ...session('parent-exec-1', 15, 15),
            lastUserMessageAt: 15,
            metadata: { ...metadata, conversationRootSessionId: 'parent-root', continuationOfSessionId: 'parent-root' },
        };
        const parentExec2: Session = {
            ...session('parent-exec-2', 20, 40),
            lastUserMessageAt: 20,
            active: true,
            presence: 'online',
            metadata: {
                ...metadata,
                conversationRootSessionId: 'parent-root',
                continuationOfSessionId: 'parent-exec-1',
                delegationV2: { version: 2, roles: [], tasks: [reviewTask] },
            },
            agentState: { turnStatus: { status: 'completed', updatedAt: 40 } },
        };
        const delegatedChild: Session = {
            ...session('delegated-review', 50, 60),
            lastUserMessageAt: 60,
            active: true,
            presence: 'online',
            thinking: true,
            metadata: {
                ...metadata,
                parentSessionId: 'parent-exec-2',
                delegatedTask: { taskId: 'task-review', parentSessionId: 'parent-exec-2' },
            } as Session['metadata'],
            agentState: { turnStatus: { status: 'running', updatedAt: 60 } },
        };
        const delegatedFromPrevSegment: Session = {
            ...session('delegated-prev-segment', 18, 19),
            lastUserMessageAt: 19,
            active: true,
            presence: 'online',
            metadata: {
                ...metadata,
                parentSessionId: 'parent-exec-1',
                delegatedTask: { taskId: 'task-old' },
            } as Session['metadata'],
            agentState: { turnStatus: { status: 'completed', updatedAt: 19 } },
        };
        const linkedChild: Session = {
            ...session('linked-child', 30, 35),
            lastUserMessageAt: 35,
            active: true,
            presence: 'online',
            metadata: { ...metadata, parentSessionId: 'parent-root', linkedChildSession: true },
            agentState: { turnStatus: { status: 'completed', updatedAt: 35 } },
        };
        const olderDone: Session = {
            ...session('older-done', 5, 100),
            lastUserMessageAt: 5,
            agentState: { turnStatus: { status: 'completed', updatedAt: 100 } },
        };

        storage.getState().applySessions(
            [parentRoot, parentExec1, parentExec2, delegatedChild, delegatedFromPrevSegment, linkedChild, olderDone],
            { replace: true },
        );

        // Healthy delegated workers (including across switched parent segments) are hidden; waiting parent stays first in priority order; linked child stays visible.
        expect(visibleRows().map(row => row.id)).toEqual(['parent-root', 'linked-child', 'older-done']);
        expect(visibleRows()[0]).toMatchObject({ id: 'parent-root', state: 'waiting_review', executionPriority: 0 });

        // Permission approval on delegated worker surfaces it immediately ahead of completed sessions.
        storage.getState().applySessions([{
            ...delegatedChild,
            thinking: false,
            agentState: {
                turnStatus: { status: 'running', updatedAt: 70 },
                requests: { perm1: { tool: 'Bash', arguments: {}, createdAt: 70 } },
            },
        }]);
        expect(visibleRows().map(row => row.id)).toEqual(['delegated-review', 'parent-root', 'linked-child', 'older-done']);
        expect(visibleRows()[0]).toMatchObject({ id: 'delegated-review', state: 'permission_required', executionPriority: 0 });

        // Disconnecting mid-turn also keeps the delegated worker surfaced as abnormal.
        storage.getState().applySessions([{
            ...delegatedChild,
            active: false,
            presence: 80,
            thinking: false,
            agentState: { turnStatus: { status: 'running', updatedAt: 75 } },
        }]);
        expect(visibleRows().map(row => row.id)).toEqual(['delegated-review', 'parent-root', 'linked-child', 'older-done']);
        expect(visibleRows()[0]).toMatchObject({ id: 'delegated-review', isConnected: false, executionPriority: 0 });

        // Recovering to normal running hides it again while parent remains active.
        storage.getState().applySessions([delegatedChild]);
        expect(visibleRows().map(row => row.id)).toEqual(['parent-root', 'linked-child', 'older-done']);

        // Archiving the parent triggers orphan fallback so live delegated workers are never invisible.
        storage.getState().applySessions([{
            ...parentExec2,
            metadataVersion: 2,
            metadata: { ...parentExec2.metadata!, lifecycleState: 'archived' },
        }]);
        expect(visibleRows().map(row => row.id)).toEqual(['delegated-review', 'linked-child', 'delegated-prev-segment', 'older-done']);
        expect(visibleRows()[0]).toMatchObject({ id: 'delegated-review', state: 'running', executionPriority: 0 });
    });
});
