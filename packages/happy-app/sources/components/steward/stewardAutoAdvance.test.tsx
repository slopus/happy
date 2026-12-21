import * as React from 'react';
import { act } from 'react';
// @ts-expect-error renderer declarations are not installed
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_STEWARD_CONFIG,
    type StewardAutoAdvanceStatus,
} from '@slopus/happy-wire';
import {
    isStewardAutoAdvanceAttentionStatus,
    isStewardAutoAdvanceEligibleSession,
    readSessionStewardAutoAdvance,
} from '@/sync/stewardAutoAdvanceStatus';
import {
    applyStewardSnapshot,
    createDefaultStewardSnapshot,
    getStewardMachineCache,
    resetStewardStore,
} from '@/sync/stewardStore';

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (map: Record<string, unknown>) => map.web ?? map.default },
    Pressable: (props: any) => React.createElement('Pressable', props, props.children),
    Text: (props: any) => React.createElement('Text', props, props.children),
    TextInput: (props: any) => React.createElement('TextInput', props),
    View: (props: any) => React.createElement('View', props, props.children),
}));

vi.mock('@expo/vector-icons', () => ({
    Ionicons: (props: any) => React.createElement('Ionicons', props),
}));

vi.mock('react-native-unistyles', () => {
    const theme = {
        colors: {
            accent: '#6ea8fe',
            surface: '#1c1c1e',
            surfaceHigh: '#242428',
            surfacePressed: '#2c2c30',
            surfaceSelected: '#203048',
            divider: '#333338',
            text: '#f5f5f7',
            textSecondary: '#9a9aa0',
            textDestructive: '#f87171',
            box: { warning: { text: '#f59e0b' } },
            shadow: { color: '#000', opacity: 0.2 },
        },
    };
    return {
        useUnistyles: () => ({ theme }),
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: any) => (typeof factory === 'function' ? factory(theme) : factory),
        },
    };
});

vi.mock('@/constants/Typography', () => ({
    Typography: { default: () => ({}) },
}));

vi.mock('@/components/DesktopSettingsModal', () => ({
    useDesktopSettingsModal: () => ({ isDesktop: true, openRoute: vi.fn() }),
}));

vi.mock('@/components/Switch', () => ({
    Switch: (props: any) => React.createElement('Switch', props),
}));

vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string, params?: Record<string, unknown>) => {
        if (!params) return key;
        return `${key}:${JSON.stringify(params)}`;
    },
}));

import { StewardAutoAdvanceHeaderPill } from './StewardAutoAdvanceHeaderPill';
import { StewardAutoAdvanceCountdownCapsule } from './StewardAutoAdvanceCountdownCapsule';
import { StewardContextMenuSection } from './StewardContextMenuSection';

function makeStatus(overrides: Partial<StewardAutoAdvanceStatus> = {}): StewardAutoAdvanceStatus {
    return {
        sessionId: 'sess-1',
        enabled: true,
        phase: 'armed',
        stepCount: 1,
        maxSteps: 8,
        pending: null,
        lastActionSummary: null,
        stopReason: null,
        stopSummary: null,
        updatedAt: 1_000_000,
        ...overrides,
    };
}

describe('stewardAutoAdvance selectors & components', () => {
    it('safely parses daemonState.stewardAutoAdvance and enforces session eligibility', () => {
        const status = makeStatus({ phase: 'countdown' });
        const machine = { daemonState: { stewardAutoAdvance: { 'sess-1': status, broken: { bad: true } } } };
        expect(readSessionStewardAutoAdvance(machine, 'sess-1')).toEqual(status);
        expect(readSessionStewardAutoAdvance(machine, 'broken')).toBeNull();
        expect(readSessionStewardAutoAdvance(machine, '__proto__')).toBeNull();

        expect(isStewardAutoAdvanceEligibleSession({
            id: 'sess-1',
            metadata: { path: '/repo/happy', host: 'mac' },
        } as any)).toBe(true);
        expect(isStewardAutoAdvanceEligibleSession({
            id: 'sess-child',
            metadata: { path: '/repo/happy', host: 'mac', delegatedTask: { taskId: 't1' } },
        } as any)).toBe(false);
        expect(isStewardAutoAdvanceEligibleSession({
            id: 'sess-archived',
            metadata: { path: '/repo/happy', host: 'mac', lifecycleState: 'archived' },
        } as any)).toBe(false);

        expect(isStewardAutoAdvanceAttentionStatus(makeStatus({
            enabled: false,
            phase: 'paused',
            stopReason: 'safety_block',
        }))).toBe(true);
        expect(isStewardAutoAdvanceAttentionStatus(makeStatus({
            enabled: false,
            phase: 'paused',
            stopReason: 'user_stopped',
        }))).toBe(false);
    });

    it('renders header pill ONLY when active or paused on alert (Scheme 1 zero-clutter)', () => {
        let tree: any;
        act(() => {
            tree = TestRenderer.create(
                <StewardAutoAdvanceHeaderPill status={null} onPress={vi.fn()} />,
            );
        });
        expect(tree.toJSON()).toBeNull();

        act(() => {
            tree.update(
                <StewardAutoAdvanceHeaderPill
                    status={makeStatus({ enabled: false, phase: 'paused', stopReason: 'user_stopped' })}
                    onPress={vi.fn()}
                />,
            );
        });
        expect(tree.toJSON()).toBeNull();

        const onPress = vi.fn();
        act(() => {
            tree.update(
                <StewardAutoAdvanceHeaderPill
                    status={makeStatus({ enabled: true, phase: 'armed' })}
                    onPress={onPress}
                />,
            );
        });
        const pill = tree.root.findByProps({ testID: 'steward-auto-advance-header-pill' });
        act(() => pill.props.onPress());
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('renders 5-second countdown actions and paused alert capsule cleanly', () => {
        const onSendNow = vi.fn();
        const onEditInstead = vi.fn();
        const onCancelOnce = vi.fn();
        const onDisable = vi.fn();
        const onReenable = vi.fn();
        const onDismissPaused = vi.fn();

        let tree: any;
        act(() => {
            tree = TestRenderer.create(
                <StewardAutoAdvanceCountdownCapsule
                    status={makeStatus({ enabled: true, phase: 'armed' })}
                    onSendNow={onSendNow}
                    onEditInstead={onEditInstead}
                    onCancelOnce={onCancelOnce}
                    onDisable={onDisable}
                    onReenable={onReenable}
                    onDismissPaused={onDismissPaused}
                />,
            );
        });
        // Zero height when armed with no countdown.
        expect(tree.toJSON()).toBeNull();

        act(() => {
            tree.update(
                <StewardAutoAdvanceCountdownCapsule
                    status={makeStatus({
                        enabled: true,
                        phase: 'countdown',
                        stepCount: 1,
                        maxSteps: 8,
                        pending: {
                            decisionId: 'dec-1',
                            turnKey: 't1:1',
                            promptText: '派 Codex 审查并提 PR',
                            reason: '单测全绿',
                            sendAt: Date.now() + 4500,
                            totalMs: 5000,
                        },
                    })}
                    onSendNow={onSendNow}
                    onEditInstead={onEditInstead}
                    onCancelOnce={onCancelOnce}
                    onDisable={onDisable}
                    onReenable={onReenable}
                    onDismissPaused={onDismissPaused}
                />,
            );
        });
        expect(tree.root.findByProps({ testID: 'steward-auto-advance-countdown-capsule' })).toBeTruthy();
        act(() => tree.root.findByProps({ testID: 'steward-auto-advance-send-now' }).props.onPress());
        expect(onSendNow).toHaveBeenCalledWith('dec-1');
        act(() => tree.root.findByProps({ testID: 'steward-auto-advance-edit' }).props.onPress());
        expect(onEditInstead).toHaveBeenCalledWith('dec-1', '派 Codex 审查并提 PR');
        act(() => tree.root.findByProps({ testID: 'steward-auto-advance-cancel-once' }).props.onPress());
        expect(onCancelOnce).toHaveBeenCalledWith('dec-1');
        act(() => tree.root.findByProps({ testID: 'steward-auto-advance-disable' }).props.onPress());
        expect(onDisable).toHaveBeenCalledTimes(1);

        // Paused alert banner
        act(() => {
            tree.update(
                <StewardAutoAdvanceCountdownCapsule
                    status={makeStatus({
                        enabled: false,
                        phase: 'paused',
                        stopReason: 'needs_human',
                        stopSummary: '有两个方案方向需要你定',
                        updatedAt: 2222,
                    })}
                    onSendNow={onSendNow}
                    onEditInstead={onEditInstead}
                    onCancelOnce={onCancelOnce}
                    onDisable={onDisable}
                    onReenable={onReenable}
                    onDismissPaused={onDismissPaused}
                />,
            );
        });
        expect(tree.root.findByProps({ testID: 'steward-auto-advance-paused-capsule' })).toBeTruthy();
        act(() => tree.root.findByProps({ testID: 'steward-auto-advance-reenable' }).props.onPress());
        expect(onReenable).toHaveBeenCalledTimes(1);
        act(() => tree.root.findByProps({ testID: 'steward-auto-advance-dismiss-paused' }).props.onPress());
        expect(onDismissPaused).toHaveBeenCalledWith(2222);
    });

    it('renders the Auto-Advance toggle inside StewardContextMenuSection (+ menu) when supported & eligible', () => {
        const onToggleAutoAdvance = vi.fn();
        let tree: any;
        act(() => {
            tree = TestRenderer.create(
                <StewardContextMenuSection
                    config={DEFAULT_STEWARD_CONFIG}
                    sessionMuted={false}
                    checking={false}
                    recentLogs={[]}
                    onToggleSessionMute={vi.fn()}
                    onRateLog={vi.fn()}
                    autoAdvanceSupported={true}
                    autoAdvanceEligible={true}
                    autoAdvanceStatus={makeStatus({ enabled: false, phase: 'paused', stopReason: 'user_stopped' })}
                    onToggleAutoAdvance={onToggleAutoAdvance}
                />,
            );
        });
        const sw = tree.root.findByProps({ testID: 'steward-auto-advance-switch' });
        expect(sw.props.value).toBe(false);
        act(() => sw.props.onValueChange(true));
        expect(onToggleAutoAdvance).toHaveBeenCalledTimes(1);

        // Hidden on unsupported daemons.
        act(() => {
            tree.update(
                <StewardContextMenuSection
                    config={DEFAULT_STEWARD_CONFIG}
                    sessionMuted={false}
                    checking={false}
                    recentLogs={[]}
                    onToggleSessionMute={vi.fn()}
                    onRateLog={vi.fn()}
                    autoAdvanceSupported={false}
                    autoAdvanceEligible={true}
                    onToggleAutoAdvance={onToggleAutoAdvance}
                />,
            );
        });
        expect(tree.root.findAllByProps({ testID: 'steward-auto-advance-menu-row' })).toHaveLength(0);
    });

    it('rejects ineligible goalBoard/delegatedReadOnly/inactive-chain/root sessions and isolates stewardStore auto-advance snapshots (P0-2, P1-2, P1-6)', () => {
        expect(isStewardAutoAdvanceEligibleSession({
            id: 'sess-bot',
            metadata: { path: '/repo/happy', host: 'mac', goalBoard: { stewardBot: true } },
        } as any)).toBe(false);
        expect(isStewardAutoAdvanceEligibleSession({
            id: 'sess-ro',
            metadata: { path: '/repo/happy', host: 'mac', delegatedReadOnly: true },
        } as any)).toBe(false);
        expect(isStewardAutoAdvanceEligibleSession({
            id: 'sess-old',
            metadata: { path: '/repo/happy', host: 'mac', conversationActiveSessionId: 'sess-new' },
        } as any)).toBe(false);
        expect(isStewardAutoAdvanceEligibleSession(
            { id: 'sess-child', metadata: { path: '/repo/happy', host: 'mac' } } as any,
            { id: 'sess-root', metadata: { path: '/repo/happy', host: 'mac', stewardBot: { enabled: true } } } as any,
        )).toBe(false);

        resetStewardStore();
        const base = createDefaultStewardSnapshot();
        const activeS1 = makeStatus({ sessionId: 'sess-1', enabled: true, updatedAt: 2000 });
        applyStewardSnapshot('m-1', { ...base, revision: 5, autoAdvanceSupported: true, sessionAutoAdvance: activeS1 }, 'sess-1');
        // Fetching another session's snapshot must not clobber sess-1 or autoAdvanceSupported.
        applyStewardSnapshot('m-1', { ...base, revision: 4, autoAdvanceSupported: undefined, sessionAutoAdvance: null }, 'sess-2');
        expect(getStewardMachineCache('m-1')?.snapshot.autoAdvanceSupported).toBe(true);
        expect(getStewardMachineCache('m-1')?.sessionAutoAdvanceById['sess-1']).toEqual(activeS1);

        // Stale pre-enable null snapshot for sess-1 must not clobber active status.
        applyStewardSnapshot('m-1', { ...base, revision: 5, autoAdvanceSupported: true, sessionAutoAdvance: null }, 'sess-1');
        expect(getStewardMachineCache('m-1')?.sessionAutoAdvanceById['sess-1']).toEqual(activeS1);

        // Newer user_stopped tombstone cleanly overrides active status.
        const stoppedS1 = makeStatus({
            sessionId: 'sess-1',
            enabled: false,
            phase: 'paused',
            stopReason: 'user_stopped',
            updatedAt: 2500,
        });
        applyStewardSnapshot('m-1', { ...base, revision: 5, autoAdvanceSupported: true, sessionAutoAdvance: stoppedS1 }, 'sess-1');
        expect(getStewardMachineCache('m-1')?.sessionAutoAdvanceById['sess-1']).toEqual(stoppedS1);
        resetStewardStore();
    });
});
