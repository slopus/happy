import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionAutoResumeStatus } from '@slopus/happy-wire';
import {
    createSessionAutoResumeCoordinator,
    sessionAutoResumeControlProof,
    verifySessionAutoResumeControlProof,
    type AutoResumeServerSnapshot,
} from './sessionAutoResume';

const tempDirs: string[] = [];

async function makeTempStateFile(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'paws-auto-resume-'));
    tempDirs.push(dir);
    return join(dir, 'session-auto-resume.json');
}

afterEach(async () => {
    vi.useRealTimers();
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!;
        await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
});

function makeTrackedSession(sessionId = 'sess-1', pid = 1001) {
    return {
        startedBy: 'daemon' as const,
        pid,
        happySessionId: sessionId,
        encryption: {
            encryptionKey: new Uint8Array(32).fill(7),
            encryptionVariant: 'dataKey' as const,
            seq: 10,
            metadataVersion: 2,
            agentStateVersion: 3,
        },
    };
}

function makeSnapshot(overrides: Partial<AutoResumeServerSnapshot> = {}): AutoResumeServerSnapshot {
    return {
        metadata: {
            machineId: 'machine-1',
            path: '/repo',
            host: 'mac',
            flavor: 'codex',
            codexThreadId: 'thread-1',
            hostPid: 1001,
        } as any,
        seq: 10,
        metadataVersion: 2,
        active: false,
        agentState: {
            turnStatus: {
                status: 'failed',
                turnId: 'turn-1',
                updatedAt: 1_700_000_000,
            },
        },
        agentStateVersion: 3,
        ...overrides,
    };
}

describe('sessionAutoResume', () => {
    it('verifies HMAC control proof strictly', () => {
        const proof = sessionAutoResumeControlProof('secret-token');
        expect(verifySessionAutoResumeControlProof('secret-token', `PawsAutoResume ${proof}`)).toBe(true);
        expect(verifySessionAutoResumeControlProof('secret-token', `PawsAutoResume wrong`)).toBe(false);
        expect(verifySessionAutoResumeControlProof('other-token', `PawsAutoResume ${proof}`)).toBe(false);
        expect(verifySessionAutoResumeControlProof('secret-token', undefined)).toBe(false);
    });

    it('auto-resumes crashed worker twice with backoff, then trips circuit breaker on 3rd failure', async () => {
        vi.useFakeTimers();
        const stateFilePath = await makeTempStateFile();
        let currentNow = 1_700_000_100;
        let alive = false;
        let snapshot = makeSnapshot();
        const statuses: Array<Record<string, SessionAutoResumeStatus>> = [];
        const alerts: Array<{ state: string; attempt: number }> = [];
        const resumeSession = vi.fn(async () => {
            alive = true;
            return { type: 'success' as const, sessionId: 'sess-1' };
        });
        const deliverContinueMessage = vi.fn(async () => {});

        const coord = createSessionAutoResumeCoordinator({
            stateFilePath,
            machineId: 'machine-1',
            backoffMs: [15_000, 45_000],
            now: () => currentNow,
            findSession: () => makeTrackedSession('sess-1', 1001),
            isWorkerAlive: () => alive,
            fetchSnapshot: async () => snapshot,
            resumeSession,
            deliverContinueMessage,
            onStatusMapChange: map => { statuses.push(map); },
            onAlertPush: alert => { alerts.push({ state: alert.state, attempt: alert.attempt }); },
        });
        await coord.load();

        // Failure #1 -> scheduled with 15s backoff
        await coord.onWorkerExited({ sessionId: 'sess-1', pid: 1001 });
        expect(statuses.at(-1)?.['sess-1']).toMatchObject({
            state: 'scheduled',
            attempt: 1,
            maxAttempts: 2,
            nextAttemptAt: currentNow + 15_000,
        });

        currentNow += 15_000;
        await vi.advanceTimersByTimeAsync(15_000);
        await coord.flush();
        expect(resumeSession).toHaveBeenCalledTimes(1);
        expect(deliverContinueMessage).toHaveBeenCalledTimes(1);
        expect(deliverContinueMessage).toHaveBeenCalledWith(expect.objectContaining({
            sessionId: 'sess-1',
            localId: 'auto-resume:turn-1:1700000000',
        }));

        // Failure #2 (new turn) -> scheduled with 45s backoff
        alive = false;
        snapshot = makeSnapshot({
            seq: 12,
            agentState: { turnStatus: { status: 'failed', turnId: 'turn-2', updatedAt: 1_700_020_000 } },
        });
        await coord.onWorkerExited({ sessionId: 'sess-1', pid: 1002 });
        expect(statuses.at(-1)?.['sess-1']).toMatchObject({
            state: 'scheduled',
            attempt: 2,
            maxAttempts: 2,
            nextAttemptAt: currentNow + 45_000,
        });

        currentNow += 45_000;
        await vi.advanceTimersByTimeAsync(45_000);
        await coord.flush();
        expect(resumeSession).toHaveBeenCalledTimes(2);
        expect(deliverContinueMessage).toHaveBeenCalledTimes(2);

        // Failure #3 -> circuit breaker trips immediately without spawning
        alive = false;
        snapshot = makeSnapshot({
            seq: 14,
            agentState: { turnStatus: { status: 'failed', turnId: 'turn-3', updatedAt: 1_700_070_000 } },
        });
        await coord.onWorkerExited({ sessionId: 'sess-1', pid: 1003 });
        expect(resumeSession).toHaveBeenCalledTimes(2);
        expect(statuses.at(-1)?.['sess-1']).toMatchObject({
            state: 'exhausted',
            attempt: 2,
            maxAttempts: 2,
        });
        expect(alerts).toEqual([{ state: 'exhausted', attempt: 2 }]);
        coord.dispose();
    });

    it('cancels immediately if human sends a newer message during backoff', async () => {
        vi.useFakeTimers();
        const stateFilePath = await makeTempStateFile();
        let snapshot = makeSnapshot({ seq: 10 });
        const resumeSession = vi.fn(async () => ({ type: 'success' as const, sessionId: 'sess-1' }));
        const deliverContinueMessage = vi.fn(async () => {});

        const coord = createSessionAutoResumeCoordinator({
            stateFilePath,
            machineId: 'machine-1',
            backoffMs: [15_000],
            findSession: () => makeTrackedSession(),
            isWorkerAlive: () => false,
            fetchSnapshot: async () => snapshot,
            resumeSession,
            deliverContinueMessage,
        });
        await coord.load();

        await coord.onWorkerExited({ sessionId: 'sess-1', pid: 1001 });
        // Human sends a message while waiting -> seq advances
        snapshot = makeSnapshot({ seq: 11 });
        await vi.advanceTimersByTimeAsync(15_000);

        expect(resumeSession).not.toHaveBeenCalled();
        expect(deliverContinueMessage).not.toHaveBeenCalled();
        coord.dispose();
    });

    it('never auto-resumes explicit stop, cancelled turn, delegated child, or non-retryable auth/quota errors', async () => {
        vi.useFakeTimers();
        const stateFilePath = await makeTempStateFile();
        const resumeSession = vi.fn(async () => ({ type: 'success' as const, sessionId: 'sess-1' }));
        const deliverContinueMessage = vi.fn(async () => {});
        const alerts: string[] = [];
        let snapshot = makeSnapshot();

        const coord = createSessionAutoResumeCoordinator({
            stateFilePath,
            machineId: 'machine-1',
            backoffMs: [1_000],
            findSession: sid => makeTrackedSession(sid, sid === 'sess-4' ? 4004 : 1001),
            isWorkerAlive: () => false,
            fetchSnapshot: async () => snapshot,
            resumeSession,
            deliverContinueMessage,
            onAlertPush: alert => { alerts.push(`${alert.state}:${alert.errorCode}`); },
        });
        await coord.load();

        // Explicit stop
        coord.markExplicitStop({ sessionId: 'sess-1', pid: 1001 });
        await coord.onWorkerExited({ sessionId: 'sess-1', pid: 1001 });
        await vi.advanceTimersByTimeAsync(2_000);
        expect(resumeSession).not.toHaveBeenCalled();

        // Cancelled turn on another session
        snapshot = makeSnapshot({ agentState: { turnStatus: { status: 'cancelled', turnId: 't-c', updatedAt: 200 } } });
        await coord.onWorkerExited({ sessionId: 'sess-2', pid: 2002 });
        await vi.advanceTimersByTimeAsync(2_000);
        expect(resumeSession).not.toHaveBeenCalled();

        // Delegated child session
        snapshot = makeSnapshot({
            metadata: { machineId: 'machine-1', path: '/repo', delegatedTask: { taskId: 'd1' } } as any,
        });
        await coord.onWorkerExited({ sessionId: 'sess-3', pid: 3003 });
        await vi.advanceTimersByTimeAsync(2_000);
        expect(resumeSession).not.toHaveBeenCalled();

        // Non-retryable quota error via onTurnFailed
        snapshot = makeSnapshot({
            agentState: { turnStatus: { status: 'failed', turnId: 'turn-q', updatedAt: 1_700_000_999 } },
        });
        await coord.onTurnFailed({
            sessionId: 'sess-4',
            workerPid: 4004,
            turnId: 'turn-q',
            updatedAt: 1_700_000_999,
            retryable: false,
            errorCode: 'quota',
            reason: 'RESOURCE_EXHAUSTED',
        });
        await vi.advanceTimersByTimeAsync(2_000);
        expect(resumeSession).not.toHaveBeenCalled();
        expect(alerts).toEqual(['skipped:quota']);
        coord.dispose();
    });

    it('deduplicates onTurnFailed followed immediately by onWorkerExited and resets consecutive count on turn completed', async () => {
        vi.useFakeTimers();
        const stateFilePath = await makeTempStateFile();
        let alive = true;
        let snapshot = makeSnapshot();
        let currentPid = 1001;
        const resumeSession = vi.fn(async () => {
            alive = true;
            currentPid += 1;
            return { type: 'success' as const, sessionId: 'sess-1' };
        });
        const deliverContinueMessage = vi.fn(async () => {});

        const coord = createSessionAutoResumeCoordinator({
            stateFilePath,
            machineId: 'machine-1',
            backoffMs: [1_000, 2_000],
            findSession: () => makeTrackedSession('sess-1', currentPid),
            isWorkerAlive: () => alive,
            fetchSnapshot: async () => snapshot,
            resumeSession,
            deliverContinueMessage,
        });
        await coord.load();

        // Concurrent onTurnFailed + onWorkerExited should serialize and schedule only once
        await Promise.all([
            coord.onTurnFailed({
                sessionId: 'sess-1',
                workerPid: 1001,
                turnId: 'turn-1',
                updatedAt: 1_700_000_000,
                retryable: true,
                errorCode: 'network-reset',
                reason: 'ECONNRESET',
            }),
            (() => {
                alive = false;
                return coord.onWorkerExited({ sessionId: 'sess-1', pid: 1001 });
            })(),
        ]);

        await vi.advanceTimersByTimeAsync(1_500);
        await coord.flush();
        expect(resumeSession).toHaveBeenCalledTimes(1);
        expect(deliverContinueMessage).toHaveBeenCalledTimes(1);

        // Next turn succeeds (matching resumed workerPid 1002) -> resets consecutive counter back to 0!
        await coord.onTurnCompleted({
            sessionId: 'sess-1',
            workerPid: 1002,
            turnId: 'turn-ok',
            updatedAt: 1_700_005_000,
        });

        // Forged notification from mismatched workerPid is ignored
        await coord.onTurnFailed({
            sessionId: 'sess-1',
            workerPid: 99999,
            turnId: 'turn-forged',
            updatedAt: 1_700_006_000,
            retryable: false,
            errorCode: 'quota',
            reason: 'forged',
        });

        // Two more fresh failures should BOTH retry (proving counter reset and forged PID was ignored!)
        for (const [idx, turnId] of ['turn-a', 'turn-b'].entries()) {
            alive = false;
            snapshot = makeSnapshot({
                seq: 20 + idx,
                agentState: { turnStatus: { status: 'failed', turnId, updatedAt: 1_700_010_000 + idx * 5_000 } },
            });
            await coord.onWorkerExited({ sessionId: 'sess-1', pid: currentPid });
            await vi.advanceTimersByTimeAsync(2_500);
            await coord.flush();
        }
        expect(resumeSession).toHaveBeenCalledTimes(3);
        expect(deliverContinueMessage).toHaveBeenCalledTimes(3);
        coord.dispose();
    });

    it('does not false-cancel on trailing agent-only seq bumps, aborts when resumeSession is superseded, and handles live vs exited ACP workers cleanly', async () => {
        vi.useFakeTimers();
        const stateFilePath = await makeTempStateFile();
        let alive = true;
        let snapshot = makeSnapshot({
            metadata: {
                machineId: 'machine-1',
                path: '/repo',
                host: 'mac',
                flavor: 'antigravity',
                parentSessionId: 'forked-from-parent',
                hostPid: 1001,
            } as any,
            seq: 10,
        });
        const deliverContinueMessage = vi.fn(async () => {});
        const resumeSession = vi.fn(async () => ({ type: 'success' as const, sessionId: 'sess-2', superseded: true }));
        const alerts: string[] = [];

        const coord = createSessionAutoResumeCoordinator({
            stateFilePath,
            machineId: 'machine-1',
            backoffMs: [1_000],
            findSession: sid => makeTrackedSession(sid, 1001),
            isWorkerAlive: () => alive,
            fetchSnapshot: async () => snapshot,
            hasNewHumanMessageAfterSeq: async () => false, // trailing worker ready/turn-end event only
            resumeSession,
            deliverContinueMessage,
            onAlertPush: alert => { alerts.push(`${alert.state}:${alert.errorCode}`); },
        });
        await coord.load();

        // Live Antigravity worker (even with parentSessionId fork) auto-resumes despite agent seq bump
        await coord.onTurnFailed({
            sessionId: 'sess-1',
            workerPid: 1001,
            turnId: 'turn-1',
            updatedAt: 1_700_000_000,
            retryable: true,
            errorCode: 'stall-timeout',
            reason: 'ACP worker unresponsive',
        });
        snapshot = { ...snapshot, seq: 12 }; // trailing agent events bumped seq
        await vi.advanceTimersByTimeAsync(1_500);
        await coord.flush();
        expect(deliverContinueMessage).toHaveBeenCalledTimes(1);

        // An old worker without a native binding cannot resume.
        alive = false;
        snapshot = {
            ...snapshot,
            seq: 13,
            agentState: { turnStatus: { status: 'failed', turnId: 'turn-dead', updatedAt: 1_700_002_000 } },
        };
        await coord.onWorkerExited({ sessionId: 'sess-1', pid: 1001 });
        expect(alerts).toContain('skipped:worker-resume-unsupported');
        expect(resumeSession).not.toHaveBeenCalled();

        // A failed native-bound worker can be recovered after exit. Another
        // client winning the race must not lead to an extra continue prompt.
        snapshot = { ...snapshot, metadata: { ...snapshot.metadata, antigravitySessionId: 'dd6bca74-8d14-4888-a050-9297a468d928' },
            agentState: { turnStatus: { status: 'failed', turnId: 'turn-bound', updatedAt: 1_700_004_000 } } };
        await coord.onWorkerExited({ sessionId: 'sess-1', pid: 1001 });
        await vi.advanceTimersByTimeAsync(1_500);
        await coord.flush();
        expect(resumeSession).toHaveBeenCalledTimes(1);
        expect(deliverContinueMessage).toHaveBeenCalledTimes(1);
        resumeSession.mockClear();

        // Superseded Codex resume aborts cleanly without injecting continue prompt
        snapshot = makeSnapshot({
            seq: 20,
            agentState: { turnStatus: { status: 'failed', turnId: 'turn-sup', updatedAt: 1_700_009_000 } },
        });
        await coord.onWorkerExited({ sessionId: 'sess-2', pid: 1001 });
        await vi.advanceTimersByTimeAsync(1_500);
        await coord.flush();
        expect(resumeSession).toHaveBeenCalledTimes(1);
        expect(deliverContinueMessage).toHaveBeenCalledTimes(1); // NOT incremented!
        coord.dispose();
    });

    it('suppresses auto-resume and skipped alerts when TrackedSession sets suppressAutoResume (ephemeral or dedicated scheduled Antigravity workers)', async () => {
        const stateFilePath = await makeTempStateFile();
        const deliverContinueMessage = vi.fn(async () => {});
        const resumeSession = vi.fn(async () => ({ type: 'success' as const, sessionId: 'sess-ephem' }));
        const alerts: string[] = [];
        const snapshot = makeSnapshot({
            metadata: {
                machineId: 'machine-1',
                path: '/repo',
                host: 'mac',
                flavor: 'antigravity',
                hostPid: 2002,
            } as any,
            seq: 5,
            agentState: { turnStatus: { status: 'failed', turnId: 'turn-sched-fail', updatedAt: 1_700_005_000 } },
        });
        const suppressedTracked = {
            ...makeTrackedSession('sess-ephem', 2002),
            suppressAutoResume: true,
        };

        const coord = createSessionAutoResumeCoordinator({
            stateFilePath,
            machineId: 'machine-1',
            backoffMs: [10],
            findSession: () => suppressedTracked,
            isWorkerAlive: () => false,
            fetchSnapshot: async () => snapshot,
            resumeSession,
            deliverContinueMessage,
            onAlertPush: alert => { alerts.push(`${alert.state}:${alert.errorCode}`); },
        });
        await coord.load();

        await coord.onTurnFailed({
            sessionId: 'sess-ephem',
            workerPid: 2002,
            turnId: 'turn-sched-fail',
            updatedAt: 1_700_005_000,
            retryable: true,
            errorCode: 'stall-timeout',
            reason: 'ACP worker unresponsive',
        });
        await coord.onWorkerExited({ sessionId: 'sess-ephem', pid: 2002 });
        await coord.flush();

        expect(alerts).toEqual([]);
        expect(resumeSession).not.toHaveBeenCalled();
        expect(deliverContinueMessage).not.toHaveBeenCalled();
        expect(coord.getActiveStatuses()).toEqual({});
        coord.dispose();
    });
});
