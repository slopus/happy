import * as React from 'react';
import { act } from 'react';
// @ts-expect-error renderer declarations are not installed
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { Session } from '@/sync/storageTypes';
import {
    COMPLETED_WATCH_DELAY_MS,
    URGENT_WATCH_DELAY_MS,
    buildPeerSessionDigests,
    evaluateStewardWindowWatch,
} from '@/hooks/useStewardWindowWatch';
import { StewardWindowWatchCapsule } from './StewardWindowWatchCapsule';

vi.mock('react-native', () => ({
    Platform: { OS: 'web' },
    View: (props: any) => React.createElement('View', props, props.children),
    Text: (props: any) => React.createElement('Text', props, props.children),
    Pressable: (props: any) => React.createElement('Pressable', props, typeof props.children === 'function' ? props.children({ pressed: false }) : props.children),
}));

vi.mock('@/sync/storage', () => ({
    storage: {
        getState: () => ({ sessions: {}, unreadSessionIds: new Set() }),
        subscribe: () => () => {},
    },
}));

vi.mock('@expo/vector-icons', () => ({
    Ionicons: (props: any) => React.createElement('Ionicons', props),
}));

vi.mock('@/constants/Typography', () => ({
    Typography: { default: () => ({}), mono: () => ({}) },
}));

vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
}));

vi.mock('react-native-unistyles', () => {
    const theme = {
        colors: {
            surface: '#fff',
            surfaceHigh: '#f8fafc',
            surfacePressed: '#e2e8f0',
            divider: '#cbd5e1',
            accent: '#2563eb',
            warning: '#d97706',
            text: '#0f172a',
            textSecondary: '#475569',
            shadow: { color: '#000', opacity: 0.1 },
        },
    };
    return {
        useUnistyles: () => ({ theme }),
        StyleSheet: { create: (fn: any) => (typeof fn === 'function' ? fn(theme) : fn) },
    };
});

function makeSession(id: string, overrides: Partial<Session> = {}): Session {
    const now = 1_700_000_000_000;
    return {
        id,
        seq: 1,
        createdAt: now - 600_000,
        updatedAt: now - 60_000,
        active: true,
        activeAt: now - 60_000,
        metadata: {
            path: '/repo/happy',
            host: 'mac',
            name: `Session ${id}`,
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
        ...overrides,
    };
}

describe('Steward zero-pollution window watch (Phase B)', () => {
    const nowMs = 1_700_000_000_000;

    it('fires urgent alerts after 30s, unread completions after 2m, schedules exact nextWakeAtMs, and respects acknowledgments', () => {
        const sessions: Record<string, Session> = {
            current: makeSession('current'),
            permEarly: makeSession('permEarly', {
                agentState: { requests: { r1: { tool: 'bash', arguments: {}, createdAt: nowMs - 10_000 } } },
            }),
            permReady: makeSession('permReady', {
                agentState: { requests: { r2: { tool: 'bash', arguments: {}, createdAt: nowMs - 40_000 } } },
            }),
            doneEarly: makeSession('doneEarly', {
                agentState: { turnStatus: { status: 'completed', updatedAt: nowMs - 50_000, turnId: 't-early' } },
            }),
            doneReady: makeSession('doneReady', {
                metadata: { path: '/repo/other', host: 'mac', name: 'Other Done' },
                agentState: { turnStatus: { status: 'completed', updatedAt: nowMs - 180_000, turnId: 't-done' } },
            }),
            delegatedChild: makeSession('delegatedChild', {
                metadata: {
                    path: '/repo/happy',
                    host: 'mac',
                    name: 'Worker',
                    delegatedTask: { taskId: 't1', version: 1, parentSessionId: 'current', roleId: 'r1', roleName: 'r1' },
                } as any,
                agentState: { turnStatus: { status: 'completed', updatedAt: nowMs - 240_000, turnId: 't-child' } },
            }),
        };

        const unread = new Set(['doneEarly', 'doneReady', 'delegatedChild']);
        const exclude = new Set(['current']);
        const res = evaluateStewardWindowWatch({
            sessions,
            unreadSessionIds: unread,
            excludeSessionIds: exclude,
            currentProjectPath: '/repo/happy',
            acknowledgedEventKeys: new Set(),
            nowMs,
        });

        // Urgent permReady comes first, then doneReady; permEarly (10s < 30s), doneEarly (50s < 2m), delegatedChild are excluded.
        expect(res.ready.map(item => [item.sessionId, item.reason])).toEqual([
            ['permReady', 'permission'],
            ['doneReady', 'completed_unread'],
        ]);
        // Earliest future wake is permEarly at (nowMs - 10s + 30s) = nowMs + 20s.
        expect(res.nextWakeAtMs).toBe(nowMs - 10_000 + URGENT_WATCH_DELAY_MS);

        // Acknowledge permReady -> only doneReady remains.
        const afterAck = evaluateStewardWindowWatch({
            sessions,
            unreadSessionIds: unread,
            excludeSessionIds: exclude,
            currentProjectPath: '/repo/happy',
            acknowledgedEventKeys: new Set([res.ready[0].eventKey]),
            nowMs: nowMs + COMPLETED_WATCH_DELAY_MS,
        });
        expect(afterAck.ready.some(i => i.sessionId === 'permReady')).toBe(false);
        expect(afterAck.ready.some(i => i.sessionId === 'doneEarly')).toBe(true);
    });

    it('evaluates multiple permissions and decision gates without masking, uses gateId/task.updatedAt, and ignores cancelled, queued, delegating, or snoozed sessions', () => {
        const sessions: Record<string, Session> = {
            current: makeSession('current'),
            multi: makeSession('multi', {
                updatedAt: nowMs - 5_000, // volatile recent session clock must NOT delay older gate/permission
                agentState: {
                    requests: {
                        req1: { tool: 'bash', arguments: {}, createdAt: nowMs - 45_000 },
                        req2: { tool: 'bash', arguments: {}, createdAt: nowMs - 40_000 },
                    },
                },
                metadata: {
                    path: '/repo/happy',
                    host: 'mac',
                    delegationGovernanceV1: {
                        tasks: [{
                            taskId: 'task-1',
                            version: 2,
                            awaitingDecision: true,
                            gateId: 'gate-abc',
                            updatedAt: nowMs - 50_000,
                        }],
                    },
                } as any,
            }),
            cancelled: makeSession('cancelled', {
                agentState: { turnStatus: { status: 'cancelled', updatedAt: nowMs - 240_000, turnId: 't-cancel' } },
            }),
            queued: makeSession('queued', {
                agentState: {
                    queuedMessages: 1,
                    turnStatus: { status: 'completed', updatedAt: nowMs - 240_000, turnId: 't-q' },
                },
            }),
            snoozedDone: makeSession('snoozedDone', {
                metadata: {
                    path: '/repo/happy',
                    host: 'mac',
                    sessionSnooze: { at: nowMs - 300_000, until: nowMs + 600_000 },
                } as any,
                agentState: { turnStatus: { status: 'completed', updatedAt: nowMs - 180_000, turnId: 't-snz' } },
            }),
        };
        const unread = new Set(['cancelled', 'queued', 'snoozedDone']);
        const base = {
            sessions,
            unreadSessionIds: unread,
            excludeSessionIds: new Set(['current']),
            currentProjectPath: '/repo/happy',
            nowMs,
        };

        // Cancelled, queued, and snoozed sessions must NOT be misreported as completed_unread.
        const first = evaluateStewardWindowWatch({ ...base, acknowledgedEventKeys: new Set() });
        expect(first.ready.map(i => i.eventKey)).toEqual(['multi:permission:req2']);
        expect(first.nextWakeAtMs).toBe(nowMs + 600_000);

        // Acking req2 immediately reveals req1 on the SAME session (no masking!).
        const second = evaluateStewardWindowWatch({ ...base, acknowledgedEventKeys: new Set(['multi:permission:req2']) });
        expect(second.ready.map(i => i.eventKey)).toEqual(['multi:permission:req1']);

        // Acking both permissions immediately reveals the decision gate keyed by gateId and timed by task.updatedAt!
        const third = evaluateStewardWindowWatch({
            ...base,
            acknowledgedEventKeys: new Set(['multi:permission:req2', 'multi:permission:req1']),
        });
        expect(third.ready.map(i => [i.reason, i.eventKey])).toEqual([['decision_gate', 'multi:decision_gate:gate-abc']]);
    });

    it('builds bounded L2 peer session metadata digests with ephemeral labels and safe project basenames only (never raw message titles or real IDs)', () => {
        const sessions: Record<string, Session> = {
            current: makeSession('current'),
            s1: makeSession('s1', {
                metadata: { path: '/repo/happy', host: 'mac', summary: { text: 'SECRET first user message payload', updatedAt: nowMs - 60_000 } },
                thinking: true,
                updatedAt: nowMs - 60_000,
            }),
            s2: makeSession('s2', {
                metadata: { path: '/repo/other-app', host: 'mac', name: 'Private attachment.pdf' },
                agentState: { turnStatus: { status: 'completed', updatedAt: nowMs - 120_000, turnId: 't2' } },
            }),
            sCancelled: makeSession('sCancelled', {
                metadata: { path: '/repo/other-app', host: 'mac' },
                agentState: { turnStatus: { status: 'cancelled', updatedAt: nowMs - 180_000, turnId: 't3' } },
            }),
        };
        const digests = buildPeerSessionDigests({
            sessions,
            unreadSessionIds: new Set(['s2', 'sCancelled']),
            excludeSessionIds: new Set(['current']),
            currentProjectPath: '/repo/happy',
            nowMs,
        });
        expect(digests).toEqual([
            { label: 'peer-1', project: 'happy', sameProject: true, status: 'running', ageMinutes: 1 },
            { label: 'peer-2', project: 'other-app', sameProject: false, status: 'completed_unread', ageMinutes: 2 },
        ]);
        expect(JSON.stringify(digests)).not.toContain('SECRET');
        expect(JSON.stringify(digests)).not.toContain('attachment.pdf');
        expect(JSON.stringify(digests)).not.toContain('s1');
        expect(JSON.stringify(digests)).not.toContain('s2');
    });

    it('renders StewardWindowWatchCapsule and opens in right split pane on PC or switches on mobile', () => {
        const onOpenSplit = vi.fn();
        const onSwitchMain = vi.fn();
        const onAck = vi.fn();
        const alerts = [
            {
                sessionId: 's1',
                eventKey: 's1:permission:r1',
                title: 'PR #1120 审稿',
                reason: 'permission' as const,
                urgent: true,
                sinceMs: nowMs - 45_000,
                ageMinutes: 0,
                sameProject: true,
            },
            {
                sessionId: 's2',
                eventKey: 's2:completed_unread:t2',
                title: '前端重构',
                reason: 'completed_unread' as const,
                urgent: false,
                sinceMs: nowMs - 180_000,
                ageMinutes: 3,
                sameProject: false,
            },
        ];

        let tree: any;
        act(() => {
            tree = TestRenderer.create(
                <StewardWindowWatchCapsule
                    alerts={alerts}
                    canOpenInSplit={true}
                    onOpenSplit={onOpenSplit}
                    onSwitchMain={onSwitchMain}
                    onAcknowledge={onAck}
                />,
            );
        });
        act(() => {
            tree.root.findByProps({ testID: 'steward-watch-open-primary' }).props.onPress();
        });
        expect(onOpenSplit).toHaveBeenCalledWith('s1');
        expect(onSwitchMain).not.toHaveBeenCalled();

        // Expand shows second window; acknowledge fires exact eventKey.
        act(() => {
            tree.root.findByProps({ testID: 'steward-watch-expand' }).props.onPress();
        });
        expect(tree.root.findByProps({ testID: 'steward-watch-row-s2' })).toBeTruthy();
        act(() => {
            tree.root.findByProps({ testID: 'steward-watch-ack-s2' }).props.onPress();
        });
        expect(onAck).toHaveBeenCalledWith('s2:completed_unread:t2');

        // Narrow/mobile falls back to direct switch.
        act(() => {
            tree.update(
                <StewardWindowWatchCapsule
                    alerts={[alerts[0]]}
                    canOpenInSplit={false}
                    onOpenSplit={onOpenSplit}
                    onSwitchMain={onSwitchMain}
                    onAcknowledge={onAck}
                />,
            );
        });
        act(() => {
            tree.root.findByProps({ testID: 'steward-watch-open-primary' }).props.onPress();
        });
        expect(onSwitchMain).toHaveBeenCalledWith('s1');
        act(() => { tree.unmount(); });
    });

    it('suppresses failed alerts while P0 auto-resume is active and surfaces P1 PR Watch ready/conflict/exhausted urgent alerts', () => {
        const machines: Record<string, any> = {
            m1: {
                id: 'm1',
                active: true,
                activeAt: nowMs,
                metadata: { host: 'mac', prWatch: 1, sessionAutoResume: 1 },
                daemonState: {
                    status: 'running',
                    sessionAutoResume: {
                        retrying: { state: 'resuming', turnKey: 't-fail:1699999800000', attempt: 1, maxAttempts: 2, updatedAt: nowMs - 150_000 },
                        exhausted: { state: 'exhausted', turnKey: 't-exh:1699999800000', attempt: 2, maxAttempts: 2, updatedAt: nowMs - 150_000 },
                    },
                    prWatches: {
                        prReady: {
                            sessionId: 'prReady',
                            repo: 'wangjs-jacky/happy',
                            prNumber: 1163,
                            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1163',
                            title: 'PR ready',
                            headSha: 'abcdef123456',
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
                            updatedAt: nowMs - 45_000,
                        },
                    },
                },
            },
        };
        const sessions: Record<string, Session> = {
            current: makeSession('current'),
            retrying: makeSession('retrying', {
                metadata: { machineId: 'm1', path: '/repo/happy', host: 'mac', name: 'Retrying' },
                agentState: { turnStatus: { status: 'failed', updatedAt: nowMs - 200_000, turnId: 't-fail' } },
            }),
            exhausted: makeSession('exhausted', {
                metadata: { machineId: 'm1', path: '/repo/happy', host: 'mac', name: 'Exhausted' },
                agentState: { turnStatus: { status: 'failed', updatedAt: nowMs - 200_000, turnId: 't-exh' } },
            }),
            prReady: makeSession('prReady', {
                metadata: { machineId: 'm1', path: '/repo/happy', host: 'mac', name: 'P1 Watch' },
            }),
        };

        const res = evaluateStewardWindowWatch({
            sessions,
            machines,
            unreadSessionIds: new Set(['retrying', 'exhausted']),
            excludeSessionIds: new Set(['current']),
            currentProjectPath: '/repo/happy',
            acknowledgedEventKeys: new Set(),
            nowMs,
        });

        expect(res.ready.map(i => [i.sessionId, i.reason, i.prNumber])).toEqual([
            ['prReady', 'pr_ready_to_merge', 1163],
            ['exhausted', 'failed', undefined],
        ]);
        expect(res.ready.some(i => i.sessionId === 'retrying')).toBe(false);

        const digests = buildPeerSessionDigests({
            sessions,
            machines,
            unreadSessionIds: new Set(['retrying']),
            excludeSessionIds: new Set(['current']),
            currentProjectPath: '/repo/happy',
            nowMs,
        });
        expect(digests.some(d => d.status === 'running')).toBe(true);
        expect(digests.some(d => d.status === 'failed')).toBe(false);

        // When machine goes offline, stale auto-resume must NOT suppress failed alerts or report running.
        const offlineMachines = { m1: { ...machines.m1, active: false } };
        const offlineRes = evaluateStewardWindowWatch({
            sessions,
            machines: offlineMachines,
            unreadSessionIds: new Set(['retrying']),
            excludeSessionIds: new Set(['current']),
            currentProjectPath: '/repo/happy',
            acknowledgedEventKeys: new Set(),
            nowMs,
        });
        expect(offlineRes.ready.some(i => i.sessionId === 'retrying' && i.reason === 'failed')).toBe(true);

        // Capsule routes PR Watch alerts directly via onSwitchMain with honest switch CTA even when split is available.
        const onOpenSplit = vi.fn();
        const onSwitchMain = vi.fn();
        let prTree: any;
        act(() => {
            prTree = TestRenderer.create(
                <StewardWindowWatchCapsule
                    alerts={[res.ready[0]]}
                    canOpenInSplit={true}
                    onOpenSplit={onOpenSplit}
                    onSwitchMain={onSwitchMain}
                    onAcknowledge={vi.fn()}
                />,
            );
        });
        const primaryBtn = prTree.root.findByProps({ testID: 'steward-watch-open-primary' });
        expect(primaryBtn.props.accessibilityLabel).toBe('steward.watchSwitch');
        act(() => primaryBtn.props.onPress());
        expect(onSwitchMain).toHaveBeenCalledWith('prReady');
        expect(onOpenSplit).not.toHaveBeenCalled();
        act(() => { prTree.unmount(); });
    });
});
