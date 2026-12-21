import * as React from 'react';
import { act } from 'react';
// @ts-expect-error no renderer declarations
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrWatchSnapshot } from '@slopus/happy-wire';
import {
    GlobalSessionMobileHeaderEntry,
    GlobalSessionMonitor,
    GlobalSessionRailEntry,
} from './GlobalSessionMonitor';
import { useSessionActivityNavigationIntentStore } from './sessionActivityNavigationIntent';

const mocks = vi.hoisted(() => ({
    state: {} as any,
    navigateToSession: vi.fn(),
    markSessionRead: vi.fn(),
    deleted: new Set<string>(),
}));

vi.mock('react-native', () => ({
    AppState: { addEventListener: () => ({ remove: vi.fn() }) },
    Platform: { OS: 'ios' },
    Modal: 'Modal',
    Pressable: (props: any) => React.createElement('Pressable', props, typeof props.children === 'function' ? props.children({ pressed: false }) : props.children),
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ navigate: vi.fn(), push: vi.fn() }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 20, bottom: 16, left: 0, right: 0 }) }));
vi.mock('@/hooks/useNavigateToSession', () => ({
    navigateToSession: (...args: any[]) => mocks.navigateToSession(...args),
}));
vi.mock('@/text', () => ({ t: (k: string) => k, getCurrentLanguage: () => 'zh-Hans' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/sync/storage', () => ({
    storage: Object.assign(
        (selector: any) => selector(mocks.state),
        { getState: () => ({ ...mocks.state, markSessionRead: mocks.markSessionRead }) },
    ),
}));
vi.mock('@/sync/projectSessionLinks', () => ({
    subscribeProjectSessionDeletions: () => () => {},
    getProjectSessionDeletionRevision: () => 0,
    isProjectSessionDeleted: (id: string) => mocks.deleted.has(id),
}));
vi.mock('react-native-unistyles', () => {
    const colors = {
        surface: 'surface',
        surfaceHigh: 'surfaceHigh',
        surfacePressed: 'surfacePressed',
        divider: 'divider',
        text: 'text',
        textSecondary: 'textSecondary',
        textLink: 'textLink',
        accent: 'accent',
        success: 'success',
        warningCritical: 'warningCritical',
        header: { tint: 'headerTint' },
        status: { error: 'statusError', connected: 'statusConnected' },
        permission: { bypass: 'permissionBypass' },
        activityBadge: {
            runningBackground: 'runningBg',
            runningText: 'runningText',
            notificationBackground: 'notifBg',
            notificationText: 'notifText',
        },
    };
    const theme = { colors };
    return {
        useUnistyles: () => ({ theme }),
        StyleSheet: { hairlineWidth: 1, create: (fn: any) => fn(theme) },
    };
});

function makePrWatch(sessionId: string, overrides: Partial<PrWatchSnapshot> = {}): PrWatchSnapshot {
    return {
        sessionId,
        repo: 'wangjs-jacky/happy',
        prNumber: 1163,
        prUrl: 'https://github.com/wangjs-jacky/happy/pull/1163',
        title: 'feat(pr-watch): loop',
        headSha: 'abcdef1234567890',
        baseRef: 'main',
        isDraft: false,
        mergeable: 'MERGEABLE',
        state: 'ready_to_merge',
        watchMode: 'event-stream',
        checks: { total: 13, passed: 13, failed: 0, pending: 0, cancelled: 0 },
        failedChecks: [],
        fixRound: 0,
        maxFixRounds: 2,
        autoFixCi: true,
        updatedAt: 500,
        ...overrides,
    };
}

describe('GlobalSessionMonitor (native iOS/Android)', () => {
    let renderer: any;

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.navigateToSession.mockClear();
        mocks.markSessionRead.mockClear();
        mocks.deleted.clear();
        useSessionActivityNavigationIntentStore.getState().resetForTest();
        mocks.state = {
            socketStatus: 'connected',
            unreadSessionIds: new Set(['done-1']),
            machines: {
                m1: {
                    id: 'm1',
                    active: true,
                    activeAt: 1000,
                    metadata: { host: 'mac-mini', displayName: 'Mac mini', prWatch: 1, sessionAutoResume: 1 },
                    daemonState: {
                        status: 'running',
                        prWatches: {
                            'pr-1': makePrWatch('pr-1', { prNumber: 1163, state: 'ready_to_merge' }),
                        },
                    },
                },
            },
            sessions: {
                'pr-1': {
                    id: 'pr-1',
                    updatedAt: 500,
                    active: true,
                    activeAt: 500,
                    presence: 'online',
                    thinking: false,
                    metadata: { machineId: 'm1', path: '/repo/happy', host: 'mac-mini', name: 'P1 收口任务' },
                    agentState: {},
                },
                'run-1': {
                    id: 'run-1',
                    updatedAt: 400,
                    active: true,
                    activeAt: 400,
                    presence: 'online',
                    thinking: true,
                    metadata: { machineId: 'm1', path: '/repo/happy', host: 'mac-mini', name: '后台编译' },
                    agentState: {},
                },
                'done-1': {
                    id: 'done-1',
                    updatedAt: 300,
                    active: true,
                    activeAt: 300,
                    presence: 'online',
                    thinking: false,
                    metadata: { machineId: 'm1', path: '/repo/happy', host: 'mac-mini', name: '普通问答' },
                    agentState: { turnStatus: { status: 'completed', updatedAt: 300 } },
                },
            },
        };
    });

    afterEach(() => {
        if (renderer) {
            act(() => renderer.unmount());
            renderer = null;
        }
    });

    it('shows attention count badge on mobile header, stamps accountKey on cold start, and routes PR ready items straight to PR Watch intent with directSessionRoute', async () => {
        act(() => {
            renderer = TestRenderer.create(
                <GlobalSessionMonitor accountKey="acct-1">
                    <GlobalSessionMobileHeaderEntry />
                </GlobalSessionMonitor>,
            );
        });

        const badge = renderer.root.findByProps({ testID: 'compose-home-global-sessions-badge' });
        expect(badge.findByType('Text').props.children).toBe(1);

        // Tap header button to open native modal
        act(() => {
            renderer.root.findByProps({ testID: 'compose-home-global-sessions-button' }).props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'mobile-session-activity-modal' })).toHaveLength(1);
        expect(renderer.root.findByProps({ testID: 'session-activity-row-pr-1' })).toBeTruthy();

        // Tap PR ready card -> closes modal, stamps accountKey on PR Watch intent so SessionView ensureAccount preserves it, and navigates directly
        await act(async () => {
            renderer.root.findByProps({ testID: 'session-activity-open-pr-1' }).props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findAllByProps({ testID: 'mobile-session-activity-modal' })).toHaveLength(0);
        useSessionActivityNavigationIntentStore.getState().ensureAccount('acct-1');
        expect(useSessionActivityNavigationIntentStore.getState().pendingPrWatchIntent).toMatchObject({
            sessionId: 'pr-1',
            accountKey: 'acct-1',
        });
        expect(mocks.navigateToSession).toHaveBeenCalledWith(expect.anything(), 'pr-1', { directSessionRoute: true });

        // Account switch closes any open modal and clears prior account intents
        act(() => {
            renderer.root.findByProps({ testID: 'compose-home-global-sessions-button' }).props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'mobile-session-activity-modal' })).toHaveLength(1);
        act(() => {
            renderer.update(
                <GlobalSessionMonitor accountKey="acct-2">
                    <GlobalSessionMobileHeaderEntry />
                </GlobalSessionMonitor>,
            );
        });
        expect(renderer.root.findAllByProps({ testID: 'mobile-session-activity-modal' })).toHaveLength(0);
        expect(useSessionActivityNavigationIntentStore.getState().pendingPrWatchIntent).toBeNull();
    });

    it('invokes onBeforeOpen from mobile drawer rail, provides concise shortLabel, supports mark-read in Unviewed tab, and closes on hardware back', () => {
        const onBeforeOpen = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <GlobalSessionMonitor accountKey="acct-1">
                    <GlobalSessionRailEntry
                        onBeforeOpen={onBeforeOpen}
                        render={props => React.createElement('Pressable', { ...props, testID: 'mobile-rail-global' })}
                    />
                </GlobalSessionMonitor>,
            );
        });

        const rail = renderer.root.findByProps({ testID: 'mobile-rail-global' });
        expect(rail.props.notificationCount).toBe(1);
        expect(rail.props.runningCount).toBe(1);
        expect(rail.props.shortLabel).toBe('需处理');
        expect(rail.props.label).toContain('需处理 1');

        act(() => rail.props.onPress());
        expect(onBeforeOpen).toHaveBeenCalledTimes(1);

        // Switch to Unviewed tab and mark read in 1 tap without leaving modal
        act(() => {
            renderer.root.findByProps({ testID: 'session-activity-tab-unread' }).props.onPress();
        });
        act(() => {
            renderer.root.findByProps({ testID: 'session-activity-mark-read-done-1' }).props.onPress();
        });
        expect(mocks.markSessionRead).toHaveBeenCalledWith('done-1');

        // Android hardware back (onRequestClose) closes modal cleanly
        act(() => {
            renderer.root.findByProps({ testID: 'mobile-session-activity-modal' }).props.onRequestClose();
        });
        expect(renderer.root.findAllByProps({ testID: 'mobile-session-activity-modal' })).toHaveLength(0);
    });
});
