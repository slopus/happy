import { describe, expect, it, vi } from 'vitest';
import type { PrWatchSnapshot, SessionAutoResumeStatus } from '@slopus/happy-wire';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import type { Machine, Session } from '@/sync/storageTypes';
import {
    buildSessionActivity,
    countSessionActivity,
    evaluateSessionActivity,
    matchesActivityScope,
} from './sessionActivity';

vi.mock('react-native-unistyles', () => ({ useUnistyles: () => ({ theme: { colors: {} } }) }));
vi.mock('@/text', () => ({ t: (key: string) => key }));

function session(id: string, options: Partial<Session> = {}): Session {
    return {
        id,
        updatedAt: 100,
        active: true,
        activeAt: 100,
        presence: 'online',
        thinking: false,
        metadata: { machineId: 'm1', path: '/work/project/task', host: 'mac' },
        agentState: {},
        ...options,
    } as Session;
}

function makeMachine(
    id: string,
    options: {
        active?: boolean;
        prWatches?: Record<string, PrWatchSnapshot>;
        sessionAutoResume?: Record<string, SessionAutoResumeStatus>;
    } = {},
): Machine {
    return {
        id,
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: options.active ?? true,
        activeAt: 1000,
        metadata: {
            host: 'mac-mini',
            platform: 'darwin',
            happyCliVersion: '1.0.0',
            happyHomeDir: '/Users/test/.happy',
            homeDir: '/Users/test',
            prWatch: 1,
            sessionAutoResume: 1,
        },
        metadataVersion: 1,
        daemonState: {
            status: 'running',
            ...(options.prWatches ? { prWatches: options.prWatches } : {}),
            ...(options.sessionAutoResume ? { sessionAutoResume: options.sessionAutoResume } : {}),
        },
        daemonStateVersion: 1,
    };
}

function makePrWatch(sessionId: string, overrides: Partial<PrWatchSnapshot> = {}): PrWatchSnapshot {
    return {
        sessionId,
        repo: 'wangjs-jacky/happy',
        prNumber: 1163,
        prUrl: 'https://github.com/wangjs-jacky/happy/pull/1163',
        title: 'feat(pr-watch): test',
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

const pending = { requests: { question: { tool: 'AskUserQuestion', arguments: {}, createdAt: 1 } } } as Session['agentState'];

describe('real session activity', () => {
    it('counts a waiting parent once ahead of unread and treats disconnect as unknown', () => {
        const parent = session('parent', {
            metadata: {
                path: '/',
                host: 'mac',
                delegationV2: {
                    version: 2,
                    roles: [],
                    tasks: [{
                        id: 'r',
                        version: 1,
                        parentSessionId: 'parent',
                        title: 'Review',
                        roleName: 'Reviewer',
                        status: 'running',
                        startedAt: 1,
                        updatedAt: 2,
                        resultAvailable: false,
                        agent: 'codex',
                    }],
                },
            },
            agentState: { turnStatus: { status: 'completed', updatedAt: 3 } },
        });
        expect(buildSessionActivity([parent], new Set(['parent']), true)).toMatchObject([{ category: 'running', state: 'waiting_review' }]);
        expect(buildSessionActivity([parent], new Set(), false)[0].category).toBe('unknown');
    });

    it('counts mutually exclusive permission, failure, running and unread outcomes, not task acceptance', () => {
        const rows = buildSessionActivity([
            session('question', { thinking: true, agentState: pending }),
            session('failed', { agentState: { turnStatus: { status: 'failed', updatedAt: 1 } } }),
            session('running', { thinking: true }),
            session('queued', { agentState: { queuedMessages: 1 } }),
            session('done', { agentState: { turnStatus: { status: 'completed', updatedAt: 1 } } }),
            session('legacy'),
            session('idle'),
        ], new Set(['question', 'running', 'done', 'legacy']), true);
        expect(countSessionActivity(rows)).toEqual({ attention: 2, running: 2, unread: 2, unknown: 0 });
        expect(rows.find(row => row.session.id === 'question')?.category).toBe('attention');
        expect(rows.some(row => row.session.id === 'idle')).toBe(false);
    });

    it('does not advertise disconnected work as running, including a stale online header after socket loss', () => {
        const sessions = [
            session('offline', { presence: 1, agentState: { turnStatus: { status: 'running', updatedAt: 1 } } }),
            session('stale', { thinking: true }),
        ];
        expect(countSessionActivity(buildSessionActivity(sessions, new Set(), false))).toEqual({ attention: 0, running: 0, unread: 0, unknown: 2 });
        expect(countSessionActivity(buildSessionActivity(sessions, new Set(), true))).toEqual({ attention: 0, running: 1, unread: 0, unknown: 1 });
    });

    it('excludes explicit archives, retired workers, and internal delegatedTask children, while keeping unread auto-archived results', () => {
        const application = session('app-result', {
            metadata: { path: '/work', application: { appId: 'test', bindingId: 'binding' } } as any,
            agentState: { turnStatus: { status: 'completed', updatedAt: 1 } },
        });
        expect(isSessionArchived(application)).toBe(true);
        const rows = buildSessionActivity([
            session('archived', { thinking: true, metadata: { path: '/work', lifecycleState: 'archived' } as any }),
            session('retired', { thinking: true, metadata: { path: '/work', flavor: 'personal' } as any }),
            session('subagent-worker', {
                thinking: true,
                metadata: { path: '/work', host: 'mac', delegatedTask: { taskId: 't1', version: 1, parentSessionId: 'p1', roleId: 'r', roleName: 'r' } } as any,
            }),
            session('dup', { thinking: true }),
            session('dup', { thinking: true }),
            application,
        ], new Set(['archived', 'app-result']), true);
        expect(rows.map(row => row.session.id).sort()).toEqual(['app-result', 'dup']);
    });

    it('uses machine + explicit binding first, and bounded legacy paths second', () => {
        const scope = { machineId: 'm1', path: '/work/project', title: 'Project' };
        const match = (s: Session) => matchesActivityScope({ session: s } as any, scope);
        expect(match(session('legacy'))).toBe(true);
        expect(match(session('prefix', { metadata: { machineId: 'm1', path: '/work/project-other' } as any }))).toBe(false);
        expect(match(session('other-machine', { metadata: { machineId: 'm2', path: '/work/project' } as any }))).toBe(false);
        expect(match(session('bound-elsewhere', { metadata: { machineId: 'm1', path: '/work/project', goalBoard: { featurePath: '/elsewhere', taskId: 't1' } } as any }))).toBe(false);
        const bound = session('bound', { metadata: { machineId: 'm1', path: '/elsewhere', goalBoard: { featurePath: '/work/project', taskId: 't1' } } as any });
        expect(match(bound)).toBe(true);
        expect(matchesActivityScope({ session: bound } as any, { ...scope, taskId: 't2', directory: '/elsewhere' })).toBe(false);
        expect(matchesActivityScope({ session: bound } as any, { ...scope, taskId: 't1' })).toBe(true);
        expect(matchesActivityScope({ session: session('legacy') } as any, { ...scope, taskId: 't1', directory: '/work/project/task' })).toBe(true);
    });

    it('integrates P0 auto-resume: suppresses false failure alarms while resuming and flags exhausted/skipped with exact reason', () => {
        const turnFailed = { status: 'failed' as const, turnId: 'turn-1', updatedAt: 400 };
        const m1 = makeMachine('m1', {
            sessionAutoResume: {
                retrying: { state: 'resuming', turnKey: 'turn-1:400', attempt: 1, maxAttempts: 2, updatedAt: 450 },
                exhausted: { state: 'exhausted', turnKey: 'turn-1:400', attempt: 2, maxAttempts: 2, updatedAt: 460 },
                skipped: { state: 'skipped', turnKey: 'turn-1:400', attempt: 0, maxAttempts: 2, updatedAt: 470, errorCode: 'quota' },
            },
        });
        const rows = buildSessionActivity([
            session('retrying', { agentState: { turnStatus: turnFailed } }),
            session('exhausted', { agentState: { turnStatus: turnFailed } }),
            session('skipped', { agentState: { turnStatus: turnFailed } }),
        ], new Set(), true, { machines: { m1 }, nowMs: 1000 });

        expect(rows.find(r => r.session.id === 'retrying')).toMatchObject({ category: 'running', runningReason: 'auto_resuming', connected: true });
        expect(rows.find(r => r.session.id === 'exhausted')).toMatchObject({ category: 'attention', attentionReason: 'auto_resume_exhausted' });
        expect(rows.find(r => r.session.id === 'skipped')).toMatchObject({ category: 'attention', attentionReason: 'auto_resume_skipped' });

        // Offline machine turns active auto-resume into unknown rather than false running.
        const m1Offline = makeMachine('m1', { active: false, sessionAutoResume: m1.daemonState.sessionAutoResume });
        const offlineRows = buildSessionActivity([session('retrying', { agentState: { turnStatus: turnFailed } })], new Set(), true, {
            machines: { m1: m1Offline },
            nowMs: 1000,
        });
        expect(offlineRows[0]).toMatchObject({ category: 'unknown', runningReason: 'auto_resuming', connected: false });
    });

    it('integrates P1 PR Watch across attention and daemon-driven running states with strict priority order', () => {
        const m1 = makeMachine('m1', {
            prWatches: {
                prReady: makePrWatch('prReady', { prNumber: 1163, state: 'ready_to_merge', updatedAt: 500 }),
                prConflict: makePrWatch('prConflict', { prNumber: 1164, state: 'conflict', updatedAt: 520 }),
                prExhausted: makePrWatch('prExhausted', { prNumber: 1165, state: 'exhausted', updatedAt: 510 }),
                prWatching: makePrWatch('prWatching', { prNumber: 1166, state: 'watching', checks: { total: 13, passed: 9, failed: 0, pending: 4, cancelled: 0 }, updatedAt: 530 }),
                prFixing: makePrWatch('prFixing', { prNumber: 1167, state: 'fixing', fixRound: 1, updatedAt: 540 }),
            },
        });
        const sessions = [
            session('perm', { agentState: { requests: { r1: { tool: 'Bash', arguments: {}, createdAt: 400 } } } }),
            session('prReady', { presence: 1 }), // worker offline, daemon online -> still surfaces ready_to_merge!
            session('gate', { metadata: { machineId: 'm1', path: '/work', host: 'mac', delegationGovernanceV1: { version: 1, tasks: [{ taskId: 't1', version: 1, awaitingDecision: true, gateId: 'g1', updatedAt: 490 }] } } as any }),
            session('prConflict'),
            session('prExhausted'),
            session('failed', { agentState: { turnStatus: { status: 'failed', updatedAt: 590 } } }),
            session('due', { metadata: { machineId: 'm1', path: '/work', host: 'mac', sessionSnooze: { at: 100, until: 900 } } as any }),
            session('prWatching', { presence: 1 }), // daemon online -> watching stays running even if worker offline
            session('prFixing', { presence: 1 }),
        ];

        const { rows } = evaluateSessionActivity(sessions, new Set(), true, { machines: { m1 }, nowMs: 1000 });
        const attentionOrder = rows.filter(r => r.category === 'attention').map(r => [r.session.id, r.attentionReason]);
        expect(attentionOrder).toEqual([
            ['perm', 'permission_approval'],
            ['prReady', 'pr_ready_to_merge'],
            ['gate', 'decision_gate'],
            ['prConflict', 'pr_conflict'],
            ['prExhausted', 'pr_exhausted'],
            ['failed', 'failed'],
            ['due', 'snooze_due'],
        ]);
        expect(rows.find(r => r.session.id === 'prWatching')).toMatchObject({ category: 'running', runningReason: 'pr_watching', connected: true });
        expect(rows.find(r => r.session.id === 'prFixing')).toMatchObject({ category: 'running', runningReason: 'pr_fixing', connected: true });
    });

    it('projects cross-agent switched conversations once, binds root snooze + execution PR watch, and tracks earliest nextWakeAtMs', () => {
        const nowMs = 10_000;
        const m1 = makeMachine('m1', {
            prWatches: {
                'exec-1': makePrWatch('exec-1', { prNumber: 1200, state: 'ready_to_merge', updatedAt: 12_000 }),
            },
        });
        const root = session('root-1', {
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                summary: { text: 'Switched Thread', updatedAt: 100 },
                conversationActiveSessionId: 'exec-1',
                sessionSnooze: { at: 5_000, until: 20_000 },
            } as any,
        });
        const exec = session('exec-1', {
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                conversationRootSessionId: 'root-1',
                continuationOfSessionId: 'root-1',
            } as any,
        });
        const snoozedQuiet = session('snoozed-quiet', {
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                sessionSnooze: { at: 5_000, until: 15_000 },
            } as any,
            agentState: { turnStatus: { status: 'completed', updatedAt: 4_000 } },
        });

        // PR update (12_000) occurred AFTER root snooze (5_000), so root-1 breaks snooze into attention;
        // snoozed-quiet stays in snoozed with nextWakeAtMs = 15_000.
        const snapshot = evaluateSessionActivity(
            { 'root-1': root, 'exec-1': exec, 'snoozed-quiet': snoozedQuiet },
            new Set(['exec-1', 'snoozed-quiet']),
            true,
            { machines: { m1 }, nowMs },
        );
        expect(snapshot.rows.map(r => [r.session.id, r.executionSessionId, r.attentionReason])).toEqual([
            ['root-1', 'exec-1', 'pr_ready_to_merge'],
        ]);
        expect(snapshot.snoozed.map(s => s.session.id)).toEqual(['snoozed-quiet']);
        expect(snapshot.nextWakeAtMs).toBe(15_000);
    });

    it('preserves root goalBoard/name on switched conversations, ignores stale root PR watch, and breaks snooze when P0 exhausts', () => {
        const nowMs = 20_000;
        const m1 = makeMachine('m1', {
            prWatches: {
                // Stale PR watch left on superseded root-2 while active worker is exec-2 -> must NOT surface dead-end PR action.
                'root-2': makePrWatch('root-2', { prNumber: 999, state: 'ready_to_merge', updatedAt: 18_000 }),
            },
            sessionAutoResume: {
                'exec-3': {
                    state: 'exhausted',
                    turnKey: 't-fail:4000',
                    attempt: 2,
                    maxAttempts: 2,
                    updatedAt: 15_000, // exhausted AFTER snooze.at (10_000)
                },
            },
        });
        const root2 = session('root-2', {
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                name: 'Goal Task Title',
                goalBoard: { featurePath: '/archive/proj/features/f1', taskId: 'GFT-12345678' },
                conversationActiveSessionId: 'exec-2',
            } as any,
        });
        const exec2 = session('exec-2', {
            thinking: true,
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                conversationRootSessionId: 'root-2',
                continuationOfSessionId: 'root-2',
            } as any,
        });
        const exec3 = session('exec-3', {
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                sessionSnooze: { at: 10_000, until: 60_000 },
            } as any,
            agentState: { turnStatus: { status: 'failed', turnId: 't-fail', updatedAt: 4_000 } },
        });

        const snapshot = evaluateSessionActivity(
            { 'root-2': root2, 'exec-2': exec2, 'exec-3': exec3 },
            new Set(),
            true,
            { machines: { m1 }, nowMs },
        );
        const switchedRow = snapshot.rows.find(r => r.session.id === 'root-2');
        expect(switchedRow).toMatchObject({ category: 'running', runningReason: 'turn_running' });
        expect(switchedRow?.prWatch).toBeUndefined();
        expect(switchedRow?.session.metadata?.name).toBe('Goal Task Title');
        expect(matchesActivityScope(switchedRow!, { machineId: 'm1', path: '/archive/proj', title: 'Proj' })).toBe(true);

        const exhaustedRow = snapshot.rows.find(r => r.session.id === 'exec-3');
        expect(exhaustedRow).toMatchObject({ category: 'attention', attentionReason: 'auto_resume_exhausted' });
    });

    it('dismisses stale failed and disconnected unknown sessions while resurfacing fresh failures, reconnects, and live permissions', () => {
        const dismissedFailed = session('stale-fail', {
            presence: 100,
            updatedAt: 1000,
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                sessionActivityDismissed: { at: 2000 },
            } as any,
            agentState: { turnStatus: { status: 'failed', updatedAt: 1000 } },
        });
        const resurfacedFailed = session('fresh-fail', {
            presence: 100,
            updatedAt: 3000,
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                sessionActivityDismissed: { at: 2000 },
            } as any,
            agentState: { turnStatus: { status: 'failed', updatedAt: 3000 } },
        });
        const dismissedUnknown = session('stale-unknown', {
            presence: 100,
            thinking: true,
            updatedAt: 1000,
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                sessionActivityDismissed: { at: 2000 },
            } as any,
        });
        const reconnectedRunning = session('reconnected', {
            presence: 'online',
            thinking: true,
            updatedAt: 1000,
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                sessionActivityDismissed: { at: 2000 },
            } as any,
        });
        const livePerm = session('live-perm', {
            presence: 'online',
            updatedAt: 1000,
            metadata: {
                machineId: 'm1',
                path: '/repo/app',
                host: 'mac',
                sessionActivityDismissed: { at: 2000 },
            } as any,
            agentState: { requests: { r1: { tool: 'Bash', arguments: {}, createdAt: 1000 } } },
        });

        const snapshot = evaluateSessionActivity(
            [dismissedFailed, resurfacedFailed, dismissedUnknown, reconnectedRunning, livePerm],
            new Set(),
            true,
            { nowMs: 5000 },
        );
        expect(snapshot.rows.map(r => [r.session.id, r.category])).toEqual([
            ['live-perm', 'attention'],
            ['fresh-fail', 'attention'],
            ['reconnected', 'running'],
        ]);

        // Browser socket loss (transportConnected=false) must NOT hide active running sessions even with an older dismiss watermark.
        const offlineSnapshot = evaluateSessionActivity([reconnectedRunning], new Set(), false, { nowMs: 5000 });
        expect(offlineSnapshot.rows.map(r => [r.session.id, r.category])).toEqual([['reconnected', 'unknown']]);

        // Dismissing a stale disconnected turn must still fall through to live daemon PR Watch and unread results.
        const m1 = makeMachine('m1', {
            prWatches: {
                'stale-turn-live-pr': makePrWatch('stale-turn-live-pr', { state: 'watching', prNumber: 1171, updatedAt: 4000 }),
            },
        });
        const staleTurnWithLivePr = session('stale-turn-live-pr', {
            presence: 100,
            thinking: true,
            updatedAt: 1000,
            metadata: { machineId: 'm1', path: '/repo/app', host: 'mac', sessionActivityDismissed: { at: 2000 } } as any,
        });
        const fallthroughSnapshot = evaluateSessionActivity([staleTurnWithLivePr], new Set(), true, { machines: { m1 }, nowMs: 5000 });
        expect(fallthroughSnapshot.rows.map(r => [r.session.id, r.category, r.runningReason])).toEqual([
            ['stale-turn-live-pr', 'running', 'pr_watching'],
        ]);

        // Metadata-only updatedAt bump must NOT un-dismiss a stale unknown session,
        // while newer real execution activity (lastMessageAt / thinkingAt / activeAt) resurfaces cleanly.
        const metadataBumpedUnknown = session('metadata-bumped', {
            presence: 100,
            thinking: true,
            activeAt: 1000,
            updatedAt: 4900,
            metadata: { machineId: 'm1', path: '/repo/app', host: 'mac', sessionActivityDismissed: { at: 2000 } } as any,
            agentState: { turnStatus: { status: 'running', updatedAt: 1000 } },
        });
        const restartedUnknown = session('restarted-unknown', {
            presence: 100,
            thinking: true,
            activeAt: 1000,
            lastMessageAt: 4500,
            updatedAt: 4500,
            metadata: { machineId: 'm1', path: '/repo/app', host: 'mac', sessionActivityDismissed: { at: 2000 } } as any,
            agentState: { turnStatus: { status: 'running', updatedAt: 1000 } },
        });
        const resurfacedUnknown = evaluateSessionActivity([metadataBumpedUnknown, restartedUnknown], new Set(), true, { nowMs: 5000 });
        expect(resurfacedUnknown.rows.map(r => [r.session.id, r.category])).toEqual([['restarted-unknown', 'unknown']]);
    });

    it('surfaces paused per-session Auto-Advance alerts in attention and active countdowns in running', () => {
        const m1 = makeMachine('m1', {});
        (m1.daemonState as any).stewardAutoAdvance = {
            'aa-blocked': {
                sessionId: 'aa-blocked',
                enabled: false,
                phase: 'paused',
                stepCount: 2,
                maxSteps: 8,
                stopReason: 'safety_block',
                stopSummary: '涉及删除生产库，已拦截',
                updatedAt: 4200,
            },
            'aa-countdown': {
                sessionId: 'aa-countdown',
                enabled: true,
                phase: 'countdown',
                stepCount: 1,
                maxSteps: 8,
                pending: {
                    decisionId: 'd1',
                    turnKey: 't1:1',
                    promptText: '派 Codex 审稿',
                    reason: '单测全绿',
                    sendAt: 9000,
                    totalMs: 5000,
                },
                updatedAt: 4500,
            },
        };
        const blockedSession = session('aa-blocked', { presence: 'online', metadata: { machineId: 'm1', path: '/repo/app', host: 'mac' } as any });
        const runningSession = session('aa-countdown', { presence: 'online', metadata: { machineId: 'm1', path: '/repo/app', host: 'mac' } as any });

        const snap = evaluateSessionActivity([blockedSession, runningSession], new Set(), true, { machines: { m1 }, nowMs: 5000 });
        expect(snap.rows.map(r => [r.session.id, r.category, r.attentionReason ?? r.runningReason])).toEqual([
            ['aa-countdown', 'running', 'auto_advancing'],
            ['aa-blocked', 'attention', 'auto_advance_safety_block'],
        ]);
    });
});
