import * as React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import { ActiveSessionsGroupCompact } from './ActiveSessionsGroupCompact';
import { SessionsList } from './SessionsList';
import { loadPendingPermissionMessageId } from '@/utils/pendingPermission';
import { sync } from '@/sync/sync';
import { useSideChatNavigationIntentStore } from '@/components/sideChat/sideChatNavigationIntent';

const mocks = vi.hoisted(() => {
    (globalThis as any).__DEV__ = false;
    const state = {
        onActive: undefined as undefined | ((state: string) => void),
        expansion: {} as Record<string, boolean>,
        renderExpansion: null as null | ((next: Record<string, boolean>) => void),
        setExpansion: vi.fn(),
        sessions: [] as any[],
        pinnedOrder: [] as string[],
        pathname: '/',
        windowWidth: 1024,
        routeNavigate: vi.fn(),
        navigateToSession: vi.fn(),
    };
    return Object.assign(state, {
        updateExpansion(updater: (current: Record<string, boolean>) => Record<string, boolean>) {
            const next = updater(state.expansion);
            state.expansion = next;
            state.setExpansion(next);
            state.renderExpansion?.(next);
        },
    });
});

vi.mock('react-native', async () => {
    const ReactModule = await import('react');
    return {
        AppState: { addEventListener: (_: string, listener: (state: string) => void) => {
            mocks.onActive = listener;
            return { remove: () => { mocks.onActive = undefined; } };
        } },
        Platform: { OS: 'web', select: ({ default: value }: any) => value },
        Pressable: ({ children, ...props }: any) => ReactModule.createElement(
            'Pressable',
            props,
            typeof children === 'function' ? children({ pressed: false }) : children,
        ),
        View: 'View',
        FlatList: 'FlatList',
        ActivityIndicator: 'ActivityIndicator',
        useWindowDimensions: () => ({ width: mocks.windowWidth, height: 768 }),
    };
});
vi.mock('@expo/vector-icons', () => ({ Feather: 'Feather' }));
vi.mock('expo-router', () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ canDismiss: () => false, navigate: mocks.routeNavigate }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('@/hooks/useVisibleSessionListViewData', () => ({ useVisibleSessionListViewData: () => [{ type: 'active-sessions', sessions: mocks.sessions }] }));
vi.mock('@/utils/requestReview', () => ({ requestReview: vi.fn() }));
vi.mock('./UpdateBanner', () => ({ UpdateBanner: () => null }));
vi.mock('./layout', () => ({ layout: { maxWidth: 800 } }));
vi.mock('@/modal', () => ({ Modal: {} }));
vi.mock('@/hooks/bulkSessionActions', () => ({ bulkArchiveSessions: vi.fn(), bulkDeleteSessions: vi.fn() }));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: any) => factory({ colors: {
            accent: '#08f', divider: '#333', groupped: { background: '#111', sectionTitle: '#777' },
            radio: { active: '#08f' }, shadow: { color: '#000', opacity: 0.2 },
            surface: '#222', surfaceHigh: '#333', surfacePressed: '#444', surfaceSelected: '#555',
            text: '#fff', textSecondary: '#999', textLink: '#38bdf8', success: '#0a0', header: { background: '#111' }, status: { error: '#f00' },
        } }),
    },
    useUnistyles: () => ({ theme: { colors: {
        accent: '#08f', textSecondary: '#999', textLink: '#38bdf8',
    } } }),
}));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('@/sync/storage', async () => {
    const ReactModule = await import('react');
    return {
        storage: { getState: () => ({ sessionMessages: {} }) },
        useAllMachines: () => [{ id: 'mac', active: true, lastActiveAt: 1, metadata: { displayName: 'Mac', homeDir: '/Users/test' } }],
        useLocalSettingMutable: (name: string) => {
            if (name !== 'sidebarGroupExpansion') return [{}, vi.fn()];
            const [value, setValue] = ReactModule.useState(mocks.expansion);
            mocks.renderExpansion = setValue;
            return [value, (next: Record<string, boolean>) => {
                mocks.expansion = next;
                mocks.setExpansion(next);
                setValue(next);
            }];
        },
        useLocalSettingUpdater: () => mocks.updateExpansion,
        useSetting: () => ({ lists: [], tags: [], sessions: {} }),
        useSettingMutable: () => [true, vi.fn()],
    };
});
vi.mock('@/hooks/useNavigateToSession', () => ({ useNavigateToSession: () => mocks.navigateToSession }));
vi.mock('@/hooks/useSessionManagementPreferences', () => ({
    useSessionManagementPreferences: () => ({ preferences: { pinnedOrder: mocks.pinnedOrder, focusOrder: [] } }),
}));
vi.mock('@/hooks/useLocalDayRollover', () => ({ useLocalDayRollover: () => 1 }));
vi.mock('@/utils/sessionUtils', () => ({
    formatPathRelativeToHome: (path: string) => path,
    getSessionStateLabel: (state: string) => state,
}));
vi.mock('./SessionRowChrome', () => ({
    SessionRowActions: (props: any) => React.createElement('SessionRowActions', props),
    SessionRowDetails: () => null,
    useSessionRowDisclosure: () => ({
        detailsAnchor: null,
        interactionProps: {},
        titleOverflowing: false,
        visible: false,
        wrapperRef: { current: null },
    }),
    useSessionRowPresentation: () => ({ machine: 'Mac', project: 'repo', status: 'idle' }),
}));
vi.mock('./SessionActionsPopover', () => ({}));
vi.mock('./ProjectSectionHeader', async () => {
    const ReactModule = await import('react');
    return { ProjectSectionHeader: (props: any) => ReactModule.createElement('ProjectSectionHeader', props) };
});
vi.mock('./StatusDot', () => ({ StatusDot: () => null }));
vi.mock('./haptics', () => ({ hapticsLight: vi.fn() }));
vi.mock('@/sync/sync', () => ({ sync: { ensureMessagesLoaded: vi.fn() } }));
vi.mock('@/utils/pendingPermission', () => ({ loadPendingPermissionMessageId: vi.fn() }));

const session = {
    id: 'session-1', name: 'Work', subtitle: '', avatarId: 'a', flavor: 'codex', state: 'idle' as const,
    isConnected: true, hasDraft: false, active: true, archived: false, machineId: 'mac',
    path: '/Users/test/repo', homeDir: '/Users/test', completedTodosCount: 0, totalTodosCount: 0, hasUnread: false,
};

describe('ActiveSessionsGroupCompact project expansion persistence', () => {
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        mocks.expansion = {};
        mocks.renderExpansion = null;
        mocks.sessions = [];
        mocks.pinnedOrder = [];
        mocks.pathname = '/';
        mocks.windowWidth = 1024;
        useSideChatNavigationIntentStore.getState().resetForTest();
    });

    it.each(['projects', 'time'] as const)('lets the DreamSkin sidebar show through the %s list', (layoutMode) => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionsList layoutMode={layoutMode} transparentSidebar />); });
        const list = renderer.root.findByType('FlatList');
        expect(list.parent.parent.props.style).toEqual([
            expect.objectContaining({ flex: 1 }),
            false,
        ]);
        const section: any = list.props.renderItem({ item: { type: 'header', title: 'Today' } });
        expect(section.props.style).toEqual([
            expect.objectContaining({ paddingHorizontal: 16 }),
            false,
        ]);
        act(() => renderer.unmount());

        act(() => { renderer = TestRenderer.create(<SessionsList layoutMode={layoutMode} />); });
        const regularList = renderer.root.findByType('FlatList');
        expect(regularList.parent.parent.props.style[1].backgroundColor).toBe('#111');
        act(() => renderer.unmount());
    });

    it.each(['projects', 'time'] as const)('defers even pinned rows and restores them on time in %s', layoutMode => {
        vi.useFakeTimers();
        let renderer: any;
        try {
            mocks.pinnedOrder = [session.id];
            mocks.sessions = [{ ...session, snoozeUntil: Date.now() + 1000 }, { ...session, id: 'never', snoozeUntil: null }];
            act(() => { renderer = TestRenderer.create(<SessionsList layoutMode={layoutMode} />); });
            const data = () => renderer.root.findByType('FlatList').props.data;
            const ids = () => data().filter((item: any) => item.session).map((item: any) => item.key);
            expect(ids()).toEqual([]);
            act(() => data().find((item: any) => item.key === 'later-header').element.props.toggle());
            expect(ids()).toEqual(['later-session-1', 'later-never']);
            act(() => { vi.advanceTimersByTime(1000); });
            expect(ids()).toEqual(['later-never', 'session-session-1']);
            expect(data().some((item: any) => item.key === 'due-session-1')).toBe(true);
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            act(() => renderer?.unmount());
            vi.useRealTimers();
        }
    });

    it('reconciles missed deadlines on foreground and releases the active deadline on unmount', () => {
        vi.useFakeTimers();
        let renderer: any;
        try {
            mocks.sessions = [{ ...session, snoozeUntil: Date.now() + 60_000 }, { ...session, id: 'far', snoozeUntil: Date.now() + 3e9 }];
            act(() => { renderer = TestRenderer.create(<SessionsList />); });
            expect(vi.getTimerCount()).toBe(1);
            vi.setSystemTime(Date.now() + 60_000);
            act(() => mocks.onActive?.('active'));
            expect(renderer.root.findByType('FlatList').props.data.some((item: any) => item.key === 'due-session-1')).toBe(true);
            expect(vi.getTimerCount()).toBe(1);
            act(() => renderer.unmount());
            expect(vi.getTimerCount()).toBe(0);
            expect(mocks.onActive).toBeUndefined();
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps one normal row and opens its stable conversation from the reminder shortcut', () => {
        let renderer: any;
        const name = '长标题包含一段没有空格的文字'.repeat(10);
        const rows = [{ ...session, name, snoozeUntil: Date.now() - 1 }];
        act(() => { renderer = TestRenderer.create(<ActiveSessionsGroupCompact sessions={rows} />); });
        expect(renderer.root.findAllByType('SessionRowActions')).toHaveLength(1);
        const reminder = () => renderer.root.findAllByProps({ testID: 'session-snooze-due-session-1' })[0];
        const [label, title] = reminder().findAllByType('Text');
        expect(label.props).toMatchObject({ children: 'snooze.due', numberOfLines: 1, style: { flexShrink: 0 } });
        expect(title.props).toMatchObject({ children: name, numberOfLines: 1, style: { flexShrink: 1, minWidth: 0 } });
        act(() => reminder().props.onPress());
        expect(mocks.navigateToSession).toHaveBeenCalledExactlyOnceWith(session.id);
        act(() => renderer.update(<ActiveSessionsGroupCompact sessions={rows} selectionMode />));
        expect(reminder()).toBeUndefined();
        act(() => renderer.unmount());
    });

    it('preserves pinned order, location and selected row when rendering an individual outer cell', () => {
        mocks.sessions = ['a', 'b', 'c'].map(id => ({ ...session, id }));
        mocks.pinnedOrder = ['c', 'a'];
        mocks.pathname = '/session/c';
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionsList />); });
        const list = renderer.root.findByType('FlatList');
        const rows = list.props.data.filter((item: any) => item.type === 'compact-session');
        expect(rows.map((item: any) => item.session.id)).toEqual(['c', 'a', 'b']);
        expect(rows.map((item: any) => item.showLocation)).toEqual([true, true, false]);
        let cell: any;
        act(() => { cell = TestRenderer.create(list.props.renderItem({ item: rows[0] })); });
        expect(cell.root.findAllByType('Pressable')).toHaveLength(1);
        expect(cell.root.findByProps({ testID: 'session-row-c' }).props.accessibilityState.selected).toBe(true);
        act(() => { cell.unmount(); renderer.unmount(); });
    });

    it.each(['projects', 'time'] as const)('opens the stable chat instead of permission details from the %s list', async (layoutMode) => {
        vi.mocked(loadPendingPermissionMessageId).mockImplementation(async reader => { await reader.ensureLoaded(); return 'permission-message'; });
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ActiveSessionsGroupCompact layoutMode={layoutMode} selectedSessionId="root"
            sessions={[{ ...session, id: 'root', executionSessionId: 'current', state: 'permission_required' }]} />); });
        const row = renderer.root.findByProps({ testID: 'session-row-root' });
        expect(row.props.accessibilityState.selected).toBe(true);
        await act(async () => { await row.props.onPress(); });
        expect(mocks.navigateToSession).toHaveBeenCalledExactlyOnceWith('root');
        expect(sync.ensureMessagesLoaded).not.toHaveBeenCalled();
        expect(loadPendingPermissionMessageId).not.toHaveBeenCalled();
        expect(mocks.routeNavigate).not.toHaveBeenCalled();
        expect(renderer.root.findByType('SessionRowActions').props.sessionId).toBe('root');
        act(() => renderer.unmount());
    });

    it('selects a permission-required chat without navigating in selection mode', async () => {
        const toggle = vi.fn();
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ActiveSessionsGroupCompact selectionMode onToggleSelection={toggle}
            sessions={[{ ...session, id: 'root', executionSessionId: 'current', state: 'permission_required' }]} />); });
        await act(async () => { await renderer.root.findByProps({ testID: 'session-row-root' }).props.onPress(); });
        expect(toggle).toHaveBeenCalledExactlyOnceWith('root');
        expect(mocks.navigateToSession).not.toHaveBeenCalled();
        expect(loadPendingPermissionMessageId).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it.each(['projects', 'time'] as const)('virtualizes all 1000 sessions as outer FlatList rows in %s mode', (layoutMode) => {
        mocks.sessions = Array.from({ length: 1000 }, (_, index) => ({ ...session, id: `s-${index}`, createdAt: 1 }));
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionsList layoutMode={layoutMode} />); });
        const list = renderer.root.findByType('FlatList');
        const rows = list.props.data.filter((item: any) => item.type === 'compact-session');
        expect(rows).toHaveLength(1000);
        expect(new Set(rows.map((item: any) => list.props.keyExtractor(item))).size).toBe(1000);
        expect(list.props.data.some((item: any) => item.type === 'active-sessions')).toBe(false);
        if (layoutMode === 'projects') {
            const header = list.props.data.find((item: any) => item.type === 'compact-header' && item.key.startsWith('project-'));
            act(() => header.element.props.onToggle());
            expect(renderer.root.findByType('FlatList').props.data.filter((item: any) => item.type === 'compact-session')).toHaveLength(0);
        }
        act(() => renderer.unmount());
    });

    it('shows Projects and Recent without a Pinned category and remembers collapse', () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionsList desktopSections />); });
        const list = () => renderer.root.findByType('FlatList');
        expect(list().props.data.filter((item: any) => item.key?.startsWith('section-')).map((item: any) => item.key)).toEqual(['section-projects', 'section-recent']);
        const recent = list().props.data.find((item: any) => item.key === 'section-recent');
        expect(recent.element.props.accessibilityState.expanded).toBe(true);
        act(() => recent.element.props.onPress());
        expect(list().props.data.find((item: any) => item.key === 'section-recent').element.props.accessibilityState.expanded).toBe(false);
        act(() => renderer.unmount());
    });

    it('retains pinned conversations in their project and recent lists without a Pinned category', () => {
        mocks.sessions = [{ ...session, id: 'pinned' }];
        mocks.pinnedOrder = ['pinned'];
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionsList desktopSections />); });
        const list = () => renderer.root.findByType('FlatList');
        const projects = list().props.data.find((item: any) => item.key === 'section-projects');
        expect(projects.element.props.accessibilityState.expanded).toBe(false);
        act(() => projects.element.props.onPress());
        expect(list().props.data.some((item: any) => item.key.startsWith('project-mac--'))).toBe(true);
        expect(list().props.data.filter((item: any) => item.type === 'compact-session').map((item: any) => item.key)).toEqual(['project-session-pinned', 'recent-pinned']);
        act(() => renderer.unmount());
    });

    it('places running and permission sessions only in priority and moves completed sessions to the timeline even if pinned', () => {
        const today = Date.now();
        mocks.sessions = [
            { ...session, id: 'running', state: 'running', createdAt: today },
            { ...session, id: 'waiting', state: 'permission_required', createdAt: today },
            { ...session, id: 'review', state: 'waiting_review', createdAt: today },
            { ...session, id: 'done', state: 'completed', createdAt: today },
        ];
        mocks.pinnedOrder = ['running', 'done'];
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionsList desktopSections layoutMode="time" />); });
        const items = () => renderer.root.findByType('FlatList').props.data;
        expect(items().map((item: any) => item.key)).toEqual([
            'active-start', 'priority-header', 'session-running', 'session-waiting', 'session-review',
            expect.stringMatching(/^time-/), 'session-done', 'active-end',
        ]);
        mocks.sessions = mocks.sessions.map(row => row.id === 'running' ? { ...row, state: 'completed' } : row);
        act(() => { renderer.update(<SessionsList desktopSections layoutMode="time" />); });
        const updated = items();
        const dayIndex = updated.findIndex((item: any) => item.key.startsWith('time-'));
        expect(updated.findIndex((item: any) => item.key === 'session-running')).toBeGreaterThan(dayIndex);
        expect(updated.filter((item: any) => item.key === 'session-running')).toHaveLength(1);
        act(() => renderer.unmount());
    });

    it('keeps surfaced abnormal disconnected mid-turn sessions in priority until dismissed', () => {
        const today = Date.now();
        mocks.sessions = [
            { ...session, id: 'parent-waiting', state: 'waiting_review', executionPriority: 0, createdAt: today },
            {
                ...session,
                id: 'delegated-crashed',
                state: 'idle',
                isConnected: false,
                executionPriority: 0,
                delegatedTask: { taskId: 't1', parentSessionId: 'parent-waiting' },
                createdAt: today,
            },
            {
                ...session,
                id: 'delegated-failed',
                state: 'failed',
                isConnected: true,
                executionPriority: 1,
                delegatedTask: { taskId: 't2', parentSessionId: 'parent-waiting' },
                createdAt: today,
            },
            {
                ...session,
                id: 'ordinary-disconnected-idle',
                state: 'idle',
                isConnected: false,
                executionPriority: 0,
                createdAt: today,
            },
            { ...session, id: 'done', state: 'completed', executionPriority: 1, createdAt: today },
        ];
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SessionsList desktopSections layoutMode="time" />); });
        const keys = () => renderer.root.findByType('FlatList').props.data.map((item: any) => item.key);
        expect(keys()).toEqual([
            'active-start',
            'priority-header',
            'session-parent-waiting',
            'session-delegated-crashed',
            'session-delegated-failed',
            expect.stringMatching(/^time-/),
            'session-ordinary-disconnected-idle',
            'session-done',
            'active-end',
        ]);

        mocks.sessions = mocks.sessions.map(row => (
            row.id === 'delegated-crashed'
                ? { ...row, disconnectedDismissed: true }
                : row.id === 'delegated-failed'
                    ? { ...row, failedDismissed: true }
                    : row
        ));
        act(() => { renderer.update(<SessionsList desktopSections layoutMode="time" />); });
        const afterDismiss = keys();
        const dayIndex = afterDismiss.findIndex((key: string) => key.startsWith('time-'));
        expect(afterDismiss.slice(0, dayIndex)).toEqual(['active-start', 'priority-header', 'session-parent-waiting']);
        expect(afterDismiss.indexOf('session-delegated-crashed')).toBeGreaterThan(dayIndex);
        expect(afterDismiss.indexOf('session-delegated-failed')).toBeGreaterThan(dayIndex);
        act(() => renderer.unmount());
    });

    it('keeps projects expanded by default and restores a collapsed project after remount', () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ActiveSessionsGroupCompact sessions={[session]} />); });
        const toggle = renderer.root.findByProps({ testID: 'sidebar-project-toggle-mac--%2FUsers%2Ftest%2Frepo' });
        expect(toggle.props.expanded).toBe(true);

        act(() => toggle.props.onToggle());
        expect(renderer.root.findByProps({ testID: 'sidebar-project-toggle-mac--%2FUsers%2Ftest%2Frepo' }).props.expanded).toBe(false);
        act(() => renderer.unmount());

        expect(mocks.setExpansion).toHaveBeenCalledWith({ 'projects:mac--%2FUsers%2Ftest%2Frepo': false });
        act(() => { renderer = TestRenderer.create(<ActiveSessionsGroupCompact sessions={[session]} />); });
        expect(renderer.root.findByProps({ testID: 'sidebar-project-toggle-mac--%2FUsers%2Ftest%2Frepo' }).props.expanded).toBe(false);
        act(() => renderer.root.findByProps({ testID: 'sidebar-project-toggle-mac--%2FUsers%2Ftest%2Frepo' }).props.onToggle());
        act(() => renderer.unmount());

        expect(mocks.setExpansion).toHaveBeenLastCalledWith({});
    });

    it('allows the selected project to stay collapsed after its automatic reveal', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <ActiveSessionsGroupCompact selectedSessionId="session-1" sessions={[session]} />,
            );
        });

        const testID = 'sidebar-project-toggle-mac--%2FUsers%2Ftest%2Frepo';
        expect(renderer.root.findByProps({ testID }).props.expanded).toBe(true);
        act(() => renderer.root.findByProps({ testID }).props.onToggle());

        expect(renderer.root.findByProps({ testID }).props.expanded).toBe(false);
        expect(mocks.expansion).toEqual({ 'projects:mac--%2FUsers%2Ftest%2Frepo': false });
        act(() => renderer.unmount());
    });

    it('toggles indented side-chat tree from +N badge, auto-expands selected parent, highlights active child, and dispatches direct split open on wide Web', () => {
        mocks.windowWidth = 1400;
        const parentWithChildren = {
            ...session,
            id: 'parent-1',
            name: '主对话',
            sideChatCount: 2,
            sideChats: [
                { id: 'sc-1', name: 'HotRepo 讨论', state: 'completed' as const, isConnected: true, hasUnread: false, createdAt: 1000 },
                { id: 'sc-2', name: 'Blender 测试', state: 'running' as const, isConnected: true, hasUnread: false, createdAt: 2000 },
            ],
        };
        const promotedChild = {
            ...session,
            id: 'sc-promoted',
            name: '独立子会话',
            sideChat: { version: 1 as const, parentSessionId: 'parent-1', promotedAt: 1797000000000 },
            sideChatParentId: 'parent-1',
            sideChatParentName: '主对话',
        };

        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <ActiveSessionsGroupCompact sessions={[parentWithChildren, promotedChild]} />,
            );
        });

        // Unselected parent starts collapsed with interactive +2 toggle; promoted row shows parent origin cue
        const badge = renderer.root.findByProps({ testID: 'session-row-sidechat-count-parent-1' });
        expect(badge.props.accessibilityRole).toBe('button');
        expect(badge.props.accessibilityState).toEqual({ expanded: false });
        expect(renderer.root.findAllByProps({ testID: 'session-row-sidechat-tree-parent-1' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'session-row-sidechat-parent-sc-promoted' })).toBeDefined();

        // Clicking +2 expands the indented tree without navigating away
        act(() => badge.props.onPress({ stopPropagation: vi.fn() }));
        expect(mocks.navigateToSession).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'session-row-sidechat-tree-parent-1' })).toBeDefined();

        // Clicking a child on wide desktop Web dispatches direct side-chat intent and navigates to parent
        const childTwo = renderer.root.findByProps({ testID: 'session-row-sidechat-child-sc-2' });
        act(() => childTwo.props.onPress());
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toMatchObject({
            parentRootId: 'parent-1',
            targetSessionId: 'sc-2',
        });
        expect(mocks.navigateToSession).toHaveBeenCalledWith('parent-1');

        // Narrow/mobile viewport falls back to navigating directly to the child session
        mocks.navigateToSession.mockClear();
        useSideChatNavigationIntentStore.getState().resetForTest();
        mocks.windowWidth = 800;
        act(() => {
            renderer.update(<ActiveSessionsGroupCompact selectedSessionId="parent-1" sessions={[parentWithChildren, promotedChild]} />);
        });
        act(() => renderer.root.findByProps({ testID: 'session-row-sidechat-child-sc-1' }).props.onPress());
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toBeNull();
        expect(mocks.navigateToSession).toHaveBeenCalledWith('sc-1');

        // Selecting a parent auto-expands its tree and reflects active child highlight from split workspace
        act(() => renderer.unmount());
        mocks.windowWidth = 1400;
        useSideChatNavigationIntentStore.getState().setActiveSideChat('parent-1', 'sc-2');
        act(() => {
            renderer = TestRenderer.create(
                <ActiveSessionsGroupCompact selectedSessionId="parent-1" sessions={[parentWithChildren]} />,
            );
        });
        expect(renderer.root.findByProps({ testID: 'session-row-sidechat-tree-parent-1' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'session-row-sidechat-child-sc-2' }).props.accessibilityState).toEqual({ selected: true });
        expect(renderer.root.findByProps({ testID: 'session-row-sidechat-child-sc-1' }).props.accessibilityState).toEqual({ selected: false });

        // User can explicitly collapse the selected parent's tree; switching away and returning re-auto-expands it
        act(() => renderer.root.findByProps({ testID: 'session-row-sidechat-count-parent-1' }).props.onPress({ stopPropagation: vi.fn() }));
        expect(renderer.root.findAllByProps({ testID: 'session-row-sidechat-tree-parent-1' })).toHaveLength(0);
        act(() => renderer.update(<ActiveSessionsGroupCompact selectedSessionId="other" sessions={[parentWithChildren]} />));
        act(() => renderer.update(<ActiveSessionsGroupCompact selectedSessionId="parent-1" sessions={[parentWithChildren]} />));
        expect(renderer.root.findByProps({ testID: 'session-row-sidechat-tree-parent-1' })).toBeDefined();

        // Clicking a regular row clears any stale pending side-chat open intent
        useSideChatNavigationIntentStore.getState().requestOpenSideChat('parent-1', 'sc-2');
        act(() => renderer.root.findByProps({ testID: 'session-row-parent-1' }).props.onPress());
        expect(useSideChatNavigationIntentStore.getState().pendingOpenIntent).toBeNull();
        act(() => renderer.unmount());
    });
});
