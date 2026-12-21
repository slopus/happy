import { describe, expect, it } from 'vitest';
import type { PrWatchSnapshot } from '@slopus/happy-wire';
import type { Session } from './storageTypes';
import {
    buildDefaultSquashCommitPreview,
    isPrWatchAttentionState,
    isPrWatchEligibleSession,
    readSessionPrWatch,
} from './prWatchStatus';

function makeSnapshot(overrides: Partial<PrWatchSnapshot> = {}): PrWatchSnapshot {
    return {
        sessionId: 'sess-1',
        repo: 'wangjs-jacky/happy',
        prNumber: 1165,
        prUrl: 'https://github.com/wangjs-jacky/happy/pull/1165',
        title: 'feat(pr): add session-native PR watch loop',
        headSha: 'abc1234567890def',
        baseRef: 'main',
        isDraft: false,
        mergeable: 'MERGEABLE',
        state: 'watching',
        watchMode: 'event-stream',
        checks: { total: 4, passed: 3, failed: 0, pending: 1, cancelled: 0 },
        failedChecks: [],
        fixRound: 0,
        maxFixRounds: 2,
        autoFixCi: true,
        updatedAt: 1_797_830_000_000,
        ...overrides,
    };
}

describe('prWatchStatus helpers', () => {
    it('safely parses valid daemonState.prWatches and ignores malformed or prototype keys', () => {
        const snap = makeSnapshot();
        const machine = { daemonState: { prWatches: { 'sess-1': snap, broken: { bad: true } } } };

        expect(readSessionPrWatch(machine, 'sess-1')).toEqual(snap);
        expect(readSessionPrWatch(machine, 'broken')).toBeNull();
        expect(readSessionPrWatch(machine, 'missing')).toBeNull();
        expect(readSessionPrWatch(machine, 'toString')).toBeNull();
        expect(readSessionPrWatch(null, 'sess-1')).toBeNull();
    });

    it('flags only actionable attention states for the chat header pill', () => {
        expect(isPrWatchAttentionState(makeSnapshot({ state: 'watching' }))).toBe(false);
        expect(isPrWatchAttentionState(makeSnapshot({ state: 'ci_failing_coalescing' }))).toBe(false);
        expect(isPrWatchAttentionState(makeSnapshot({ state: 'manual_refresh' }))).toBe(false);
        expect(isPrWatchAttentionState(makeSnapshot({ state: 'merged' }))).toBe(false);
        expect(isPrWatchAttentionState(makeSnapshot({ state: 'closed' }))).toBe(false);

        expect(isPrWatchAttentionState(makeSnapshot({ state: 'ready_to_merge' }))).toBe(true);
        expect(isPrWatchAttentionState(makeSnapshot({ state: 'fixing' }))).toBe(true);
        expect(isPrWatchAttentionState(makeSnapshot({ state: 'conflict' }))).toBe(true);
        expect(isPrWatchAttentionState(makeSnapshot({ state: 'exhausted' }))).toBe(true);
    });

    it('builds default Squash commit subject without duplicating (#number)', () => {
        expect(buildDefaultSquashCommitPreview({ prNumber: 42, title: 'fix(cli): stabilize reconnect' })).toEqual({
            subject: 'fix(cli): stabilize reconnect (#42)',
            body: '',
        });
        expect(buildDefaultSquashCommitPreview({ prNumber: 42, title: 'fix(cli): stabilize reconnect (#42)' })).toEqual({
            subject: 'fix(cli): stabilize reconnect (#42)',
            body: '',
        });
        expect(buildDefaultSquashCommitPreview({ prNumber: 42, title: '   ' })).toEqual({
            subject: 'Merge PR #42',
            body: '',
        });
    });

    it('checks session eligibility for PR watch binding', () => {
        const primary = { id: 's1', metadata: { path: '/repo', host: 'mac', machineId: 'm1' } } as unknown as Session;
        const archived = { id: 's2', metadata: { path: '/repo', host: 'mac', lifecycleState: 'archived' } } as unknown as Session;
        const child = { id: 's3', metadata: { path: '/repo', host: 'mac', linkedChildSession: { parentSessionId: 's1' } } } as unknown as Session;

        expect(isPrWatchEligibleSession(primary)).toBe(true);
        expect(isPrWatchEligibleSession(archived)).toBe(false);
        expect(isPrWatchEligibleSession(child)).toBe(false);
    });
});
