// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer lacks bundled TS declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import type { PrWatchSnapshot } from '@slopus/happy-wire';
import type { Machine, Session } from '@/sync/storageTypes';

const mockBind = vi.hoisted(() => vi.fn());
const mockUnbind = vi.hoisted(() => vi.fn());
const mockRefresh = vi.hoisted(() => vi.fn());
const mockMerge = vi.hoisted(() => vi.fn());
const mockConfirm = vi.hoisted(() => vi.fn(async () => true));

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Linking: { openURL: vi.fn() },
    Platform: { OS: 'web', select: (spec: Record<string, unknown>) => spec.web ?? spec.default },
    Pressable: 'Pressable',
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View',
}));

vi.mock('react-native-unistyles', () => {
    const theme = {
        dark: true,
        colors: {
            text: 'dark-text',
            textSecondary: 'dark-muted',
            textLink: 'dark-link',
            textDestructive: 'dark-danger',
            divider: 'dark-divider',
            surface: 'dark-surface',
            surfaceHigh: 'dark-surface-high',
            surfacePressed: 'dark-pressed',
            success: 'dark-success',
            warning: 'dark-warning',
            box: {
                warning: { background: 'dark-warn-bg', border: 'dark-warn-border', text: 'dark-warn-text' },
                error: { background: 'dark-err-bg', border: 'dark-err-border', text: 'dark-err-text' },
            },
            input: { background: 'dark-input-bg', text: 'dark-input-text', placeholder: 'dark-input-ph' },
            button: { primary: { background: 'dark-btn-bg', tint: 'dark-btn-tint', disabled: 'dark-btn-dis' } },
        },
    };
    return {
        StyleSheet: { create: (factory: (t: unknown) => unknown) => factory(theme), hairlineWidth: 1 },
        useUnistyles: () => ({ theme }),
    };
});

vi.mock('@/sync/ops', () => ({
    machinePrWatchBind: mockBind,
    machinePrWatchUnbind: mockUnbind,
    machinePrWatchRefresh: mockRefresh,
    machinePrWatchMerge: mockMerge,
}));

vi.mock('@/modal', () => ({
    Modal: {
        confirm: mockConfirm,
        alert: vi.fn(),
    },
}));

vi.mock('@expo/vector-icons', () => ({
    Ionicons: 'Ionicons',
}));

vi.mock('@/components/Switch', () => ({
    Switch: (props: Record<string, unknown>) => React.createElement('Switch', props),
}));

vi.mock('@/text', () => ({
    t: (key: string) => key,
}));

import { SessionPrWatchSection } from './SessionPrWatchSection';
import { SessionPrWatchHeaderPill } from './SessionPrWatchHeaderPill';

function makeSession(overrides: Partial<Session> = {}): Session {
    return {
        id: 'sess-1',
        seq: 10,
        createdAt: 1,
        updatedAt: 1,
        active: true,
        activeAt: 1,
        metadata: {
            path: '/repo/happy',
            host: 'mac-mini',
            machineId: 'machine-1',
            flavor: 'codex',
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
        ...overrides,
    } as Session;
}

function makeWatch(overrides: Partial<PrWatchSnapshot> = {}): PrWatchSnapshot {
    return {
        sessionId: 'sess-1',
        repo: 'wangjs-jacky/happy',
        prNumber: 1200,
        prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        title: 'feat(pr): add PR watch loop',
        headSha: 'abc1234567890def',
        baseRef: 'main',
        isDraft: false,
        mergeable: 'MERGEABLE',
        state: 'ready_to_merge',
        watchMode: 'event-stream',
        checks: { total: 4, passed: 4, failed: 0, pending: 0, cancelled: 0 },
        failedChecks: [],
        fixRound: 0,
        maxFixRounds: 2,
        autoFixCi: true,
        updatedAt: 1_797_830_000_000,
        ...overrides,
    };
}

function makeMachine(watch?: PrWatchSnapshot, supported = true): Machine {
    return {
        id: 'machine-1',
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: true,
        activeAt: 1,
        metadata: {
            host: 'mac-mini',
            platform: 'darwin',
            happyCliVersion: '1.3.20',
            happyHomeDir: '/Users/jacky/.happy',
            homeDir: '/Users/jacky',
            ...(supported ? { prWatch: 1 as const } : {}),
        },
        metadataVersion: 1,
        daemonState: watch ? { status: 'running', prWatches: { [watch.sessionId]: watch } } : { status: 'running' },
        daemonStateVersion: 1,
    } as Machine;
}

describe('SessionPrWatchSection & SessionPrWatchHeaderPill', () => {
    let renderer: TestRenderer.ReactTestRenderer | null = null;

    beforeEach(() => {
        mockBind.mockReset();
        mockUnbind.mockReset();
        mockRefresh.mockReset();
        mockMerge.mockReset();
        mockConfirm.mockReset();
        mockConfirm.mockResolvedValue(true);
    });

    afterEach(() => {
        if (renderer) {
            act(() => { renderer!.unmount(); });
            renderer = null;
        }
    });

    it('hides section on unsupported legacy machines when no PR is bound', () => {
        act(() => {
            renderer = TestRenderer.create(
                <SessionPrWatchSection machine={makeMachine(undefined, false)} session={makeSession()} />,
            );
        });
        expect(renderer!.toJSON()).toBeNull();
    });

    it('allows manually binding a PR URL from the right panel', async () => {
        const bound = makeWatch({ state: 'watching', checks: { total: 3, passed: 2, failed: 0, pending: 1, cancelled: 0 } });
        mockBind.mockResolvedValue({ success: true, snapshot: bound });

        act(() => {
            renderer = TestRenderer.create(
                <SessionPrWatchSection machine={makeMachine(undefined, true)} session={makeSession()} />,
            );
        });

        const openBtn = renderer!.root.findByProps({ testID: 'session-pr-watch-open-bind' });
        act(() => { openBtn.props.onPress(); });

        const input = renderer!.root.findByProps({ testID: 'session-pr-watch-url-input' });
        act(() => { input.props.onChangeText('https://github.com/wangjs-jacky/happy/pull/1200'); });

        const submitBtn = renderer!.root.findByProps({ testID: 'session-pr-watch-bind-submit' });
        await act(async () => { await submitBtn.props.onPress(); });

        expect(mockBind).toHaveBeenCalledWith('machine-1', {
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
    });

    it('shows Squash merge preview on ready_to_merge and submits locked expectedHeadSha', async () => {
        const ready = makeWatch({ state: 'ready_to_merge' });
        mockMerge.mockResolvedValue({
            success: true,
            snapshot: { ...ready, state: 'merged', mergeCommitOid: 'deadbeef1234', updatedAt: ready.updatedAt + 1000 },
            mergeCommitOid: 'deadbeef1234',
        });

        act(() => {
            renderer = TestRenderer.create(
                <SessionPrWatchSection machine={makeMachine(ready, true)} session={makeSession()} />,
            );
        });

        const subjectInput = renderer!.root.findByProps({ testID: 'session-pr-watch-merge-subject' });
        expect(subjectInput.props.value).toBe('feat(pr): add PR watch loop (#1200)');

        const mergeFollowUpBtn = renderer!.root.findByProps({ testID: 'session-pr-watch-merge-followup' });
        await act(async () => { await mergeFollowUpBtn.props.onPress(); });

        expect(mockConfirm).toHaveBeenCalledTimes(1);
        expect(mockMerge).toHaveBeenCalledWith('machine-1', {
            sessionId: 'sess-1',
            expectedHeadSha: 'abc1234567890def',
            commitSubject: 'feat(pr): add PR watch loop (#1200)',
            followUpInSession: true,
        });
    });

    it('renders chat header pill for live watch states, hides for merged/closed, and offers 1-click suggested PR bind + dismiss', () => {
        const onPress = vi.fn();
        const onBindSuggested = vi.fn();
        const onDismissSuggested = vi.fn();
        const suggested = {
            owner: 'wangjs-jacky',
            repo: 'happy',
            fullRepo: 'wangjs-jacky/happy',
            prNumber: 1201,
            canonicalUrl: 'https://github.com/wangjs-jacky/happy/pull/1201',
        };

        act(() => {
            renderer = TestRenderer.create(
                <SessionPrWatchHeaderPill onPress={onPress} watch={makeWatch({ state: 'watching' })} />,
            );
        });
        const watchingPill = renderer!.root.findByProps({ testID: 'session-pr-watch-header-pill' });
        act(() => { watchingPill.props.onPress(); });
        expect(onPress).toHaveBeenCalledTimes(1);

        act(() => {
            renderer!.update(
                <SessionPrWatchHeaderPill onPress={onPress} watch={makeWatch({ state: 'merged' })} />,
            );
        });
        expect(renderer!.toJSON()).toBeNull();

        act(() => {
            renderer!.update(
                <SessionPrWatchHeaderPill
                    onBindSuggested={onBindSuggested}
                    onDismissSuggested={onDismissSuggested}
                    onPress={onPress}
                    suggestedPr={suggested}
                    watch={makeWatch({ state: 'merged' })}
                />,
            );
        });
        const bindBtn = renderer!.root.findByProps({ testID: 'session-pr-watch-suggest-bind' });
        act(() => { bindBtn.props.onPress(); });
        expect(onBindSuggested).toHaveBeenCalledWith(suggested);

        const dismissBtn = renderer!.root.findByProps({ testID: 'session-pr-watch-suggest-dismiss' });
        act(() => { dismissBtn.props.onPress(); });
        expect(onDismissSuggested).toHaveBeenCalledWith(suggested);
    });

    it('offers 1-click quick bind in SessionPrWatchSection for detected PRs and after an older PR merges', async () => {
        const suggested = {
            owner: 'wangjs-jacky',
            repo: 'happy',
            fullRepo: 'wangjs-jacky/happy',
            prNumber: 1205,
            canonicalUrl: 'https://github.com/wangjs-jacky/happy/pull/1205',
        };
        mockBind.mockResolvedValue({ success: true, snapshot: makeWatch({ prNumber: 1205, prUrl: suggested.canonicalUrl, state: 'watching' }) });

        act(() => {
            renderer = TestRenderer.create(
                <SessionPrWatchSection
                    machine={makeMachine(undefined, true)}
                    session={makeSession()}
                    suggestedPr={suggested}
                />,
            );
        });
        const quickBind = renderer!.root.findByProps({ testID: 'session-pr-watch-quick-bind' });
        await act(async () => { await quickBind.props.onPress(); });
        expect(mockBind).toHaveBeenCalledWith('machine-1', {
            sessionId: 'sess-1',
            prUrl: suggested.canonicalUrl,
        });

        // After PR #1200 merges, a newer detected PR #1205 shows a 1-click next bind button.
        mockBind.mockClear();
        act(() => {
            renderer!.update(
                <SessionPrWatchSection
                    machine={makeMachine(makeWatch({ prNumber: 1200, state: 'merged' }), true)}
                    session={makeSession()}
                    suggestedPr={suggested}
                />,
            );
        });
        const quickBindNext = renderer!.root.findByProps({ testID: 'session-pr-watch-quick-bind-next' });
        await act(async () => { await quickBindNext.props.onPress(); });
        expect(mockBind).toHaveBeenCalledWith('machine-1', {
            sessionId: 'sess-1',
            prUrl: suggested.canonicalUrl,
        });
    });

    it('applies optimistic unbind immediately and does not resurrect remotely unbound PRs', async () => {
        const bound = makeWatch({ state: 'watching', updatedAt: 1000 });
        mockUnbind.mockResolvedValue({ success: true, snapshot: null });
        mockRefresh.mockResolvedValue({ success: true, snapshot: { ...bound, updatedAt: 2000 } });

        act(() => {
            renderer = TestRenderer.create(
                <SessionPrWatchSection machine={makeMachine(bound, true)} session={makeSession()} />,
            );
        });

        // Optimistic unbind hides PR card immediately even while daemonState still has old snapshot.
        const unbindBtn = renderer!.root.findByProps({ testID: 'session-pr-watch-unbind' });
        await act(async () => { await unbindBtn.props.onPress(); });
        expect(renderer!.root.findAllByProps({ testID: 'session-pr-watch-open-bind' })).toHaveLength(1);

        // Re-mount with refresh -> once daemon catches up and later remotely unbinds (daemonWatch becomes null),
        // the old optimistic snapshot must NOT resurrect.
        act(() => {
            renderer!.update(
                <SessionPrWatchSection machine={makeMachine(bound, true)} session={makeSession({ id: 'sess-2' })} />,
            );
        });
        const bound2 = makeWatch({ sessionId: 'sess-2', state: 'watching', updatedAt: 1000 });
        mockRefresh.mockResolvedValue({ success: true, snapshot: { ...bound2, updatedAt: 2000 } });
        act(() => {
            renderer!.update(
                <SessionPrWatchSection machine={makeMachine(bound2, true)} session={makeSession({ id: 'sess-2' })} />,
            );
        });
        const refreshBtn = renderer!.root.findByProps({ testID: 'session-pr-watch-refresh' });
        await act(async () => { await refreshBtn.props.onPress(); });

        // Daemon catches up to updatedAt=2000, then remotely unbinds -> undefined watch.
        act(() => {
            renderer!.update(
                <SessionPrWatchSection machine={makeMachine({ ...bound2, updatedAt: 2000 }, true)} session={makeSession({ id: 'sess-2' })} />,
            );
        });
        act(() => {
            renderer!.update(
                <SessionPrWatchSection machine={makeMachine(undefined, true)} session={makeSession({ id: 'sess-2' })} />,
            );
        });
        expect(renderer!.root.findAllByProps({ testID: 'session-pr-watch-open-bind' })).toHaveLength(1);
    });
});
