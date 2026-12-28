import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Metadata } from '@/api/types';
import {
    createPrWatchControlHandler,
    createPrWatchCoordinator,
    isPositiveStreamAttachStderr,
    prWatchSessionControlProof,
    type PrWatchAlertPush,
    type PrWatchEventStreamCallbacks,
    type PrWatchGithubDriver,
    type PrWatchGithubView,
    type PrWatchServerSnapshot,
} from './prWatch';
import type { TrackedSession } from './types';

function makeMetadata(overrides: Partial<Metadata> = {}): Metadata {
    return {
        path: '/repo/happy',
        host: 'mac-mini',
        homeDir: '/Users/jacky',
        happyHomeDir: '/Users/jacky/.happy',
        happyLibDir: '/repo/happy/packages/happy-cli',
        happyToolsDir: '/repo/happy/packages/happy-cli/tools',
        machineId: 'machine-1',
        flavor: 'codex',
        codexThreadId: 'thread-1',
        ...overrides,
    };
}

function makeTracked(sessionId: string, pid = 4242, overrides: Partial<Metadata> = {}): TrackedSession {
    return {
        startedBy: 'daemon',
        happySessionId: sessionId,
        pid,
        happySessionMetadataFromLocalWebhook: makeMetadata(overrides),
        encryption: {
            encryptionKey: new Uint8Array(32).fill(7),
            encryptionVariant: 'dataKey',
            seq: 1,
            metadataVersion: 1,
            agentStateVersion: 1,
        },
    };
}

function makeView(overrides: Partial<PrWatchGithubView> = {}): PrWatchGithubView {
    return {
        prState: 'OPEN',
        isDraft: false,
        mergeable: 'MERGEABLE',
        headSha: 'aaaa111122223333',
        baseRef: 'main',
        title: 'feat(pr): add PR watch loop',
        url: 'https://github.com/wangjs-jacky/happy/pull/1200',
        checks: { total: 3, passed: 2, failed: 0, pending: 1, cancelled: 0 },
        failedChecks: [],
        ...overrides,
    };
}

describe('prWatch coordinator', () => {
    const tempDirs: string[] = [];

    function createHarness(opts: {
        initialView?: PrWatchGithubView;
        subscriptionSupported?: boolean;
        turnStatus?: 'completed' | 'running' | 'failed';
        workerAlive?: boolean;
        hasNewHumanMessage?: () => Promise<boolean>;
        metadataOverrides?: Partial<Metadata>;
        maxConcurrentWatches?: number;
        coalesceMs?: number;
        debounceMs?: number;
    } = {}) {
        const dir = mkdtempSync(join(tmpdir(), 'paws-pr-watch-test-'));
        tempDirs.push(dir);
        let currentView = opts.initialView ?? makeView();
        let currentSeq = 10;
        let currentTurnStatus = opts.turnStatus ?? 'completed';
        let workerAlive = opts.workerAlive ?? true;
        let logOutput = '2026-12-21T10:00:00Z FAIL src/demo.test.ts\nAssertionError: expected 1 to be 2\nAuthorization: Bearer secret_token_1234567890';
        const streams: Array<{ input: { prUrl: string; subscriptionId?: string }; callbacks: PrWatchEventStreamCallbacks; closed: boolean }> = [];
        const deletedSubs: string[] = [];
        const delivered: Array<{ sessionId: string; localId: string; text: string; displayText: string }> = [];
        const alerts: PrWatchAlertPush[] = [];
        const statusSnapshots: Array<Record<string, unknown>> = [];
        const trackedMap = new Map<string, TrackedSession>([
            ['sess-1', makeTracked('sess-1', 4242, opts.metadataOverrides)],
            ['sess-2', makeTracked('sess-2', 4243, opts.metadataOverrides)],
        ]);

        const driver: PrWatchGithubDriver = {
            viewPr: vi.fn(async () => currentView),
            fetchFailedRunLog: vi.fn(async () => logOutput),
            createSubscription: vi.fn(async () => opts.subscriptionSupported === false
                ? { supported: false as const, reason: 'unknown command "event"' }
                : { supported: true as const, subscriptionId: `sub_${streams.length + 1}` }),
            deleteSubscription: vi.fn(async (id: string) => { deletedSubs.push(id); }),
            openEventStream: vi.fn((input, callbacks) => {
                const entry = { input, callbacks, closed: false };
                streams.push(entry);
                return { close: () => { entry.closed = true; } };
            }),
            mergePr: vi.fn(async () => ({ mergeCommitOid: 'deadbeef12345678' })),
        };

        const resumeSession = vi.fn(async (sessionId: string) => {
            workerAlive = true;
            return { type: 'success' as const, sessionId };
        });

        const coordinator = createPrWatchCoordinator({
            stateFilePath: join(dir, 'state.json'),
            machineId: 'machine-1',
            driver,
            coalesceMs: opts.coalesceMs ?? 20,
            debounceMs: opts.debounceMs ?? 5,
            reconnectBackoffMs: [10, 20],
            maxConcurrentWatches: opts.maxConcurrentWatches ?? 5,
            findSession: id => trackedMap.get(id),
            isWorkerAlive: () => workerAlive,
            fetchSnapshot: async (id): Promise<PrWatchServerSnapshot | null> => {
                const t = trackedMap.get(id);
                if (!t) return null;
                return {
                    metadata: t.happySessionMetadataFromLocalWebhook!,
                    seq: currentSeq,
                    metadataVersion: 1,
                    active: workerAlive,
                    agentState: {
                        turnStatus: { status: currentTurnStatus, updatedAt: Date.now() },
                    },
                };
            },
            hasNewHumanMessageAfterSeq: opts.hasNewHumanMessage ?? (async () => false),
            resumeSession,
            deliverSessionMessage: async msg => { delivered.push(msg); },
            onStatusMapChange: map => { statusSnapshots.push(map); },
            onAlertPush: alert => { alerts.push(alert); },
        });

        return {
            coordinator,
            driver,
            streams,
            deletedSubs,
            delivered,
            alerts,
            statusSnapshots,
            resumeSession,
            trackedMap,
            setView: (v: PrWatchGithubView) => { currentView = v; },
            setLog: (l: string) => { logOutput = l; },
            setSeq: (s: number) => { currentSeq = s; },
            setTurnStatus: (s: 'completed' | 'running' | 'failed') => { currentTurnStatus = s; },
            setWorkerAlive: (a: boolean) => { workerAlive = a; },
        };
    }

    afterEach(() => {
        for (const dir of tempDirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('enforces per-session HMAC proof and blocks cross-session or delegated spoofing on /pr-watch', async () => {
        const keyA = new Uint8Array(32).fill(1);
        const keyB = new Uint8Array(32).fill(2);
        const proofA = prWatchSessionControlProof({
            token: 'tok-secret',
            sessionId: 'sess-a',
            encryptionVariant: 'dataKey',
            sessionEncryptionKey: keyA,
        })!;
        const proofB = prWatchSessionControlProof({
            token: 'tok-secret',
            sessionId: 'sess-b',
            encryptionVariant: 'dataKey',
            sessionEncryptionKey: keyB,
        })!;

        const handle = vi.fn(async () => ({ success: true as const, snapshot: null }));
        const control = createPrWatchControlHandler({
            token: 'tok-secret',
            resolveSessionAuth: sid => sid === 'sess-a'
                ? { encryptionKey: keyA, encryptionVariant: 'dataKey', ineligible: false }
                : sid === 'sess-child'
                    ? { encryptionKey: keyB, encryptionVariant: 'dataKey', ineligible: true }
                    : null,
            handle,
        });

        // Session B's proof cannot spoof Session A.
        const spoofed = await control(`PawsPrWatch ${proofB}`, { action: 'status', sessionId: 'sess-a', workerPid: 100 });
        expect(spoofed.status).toBe(401);
        expect(handle).not.toHaveBeenCalled();

        // Delegated child session is rejected even with valid proof.
        const childProof = prWatchSessionControlProof({
            token: 'tok-secret',
            sessionId: 'sess-child',
            encryptionVariant: 'dataKey',
            sessionEncryptionKey: keyB,
        })!;
        const childResp = await control(`PawsPrWatch ${childProof}`, { action: 'status', sessionId: 'sess-child', workerPid: 101 });
        expect(childResp.status).toBe(401);

        // Legacy session without daemon RAM controlSecret is rejected.
        expect(prWatchSessionControlProof({
            token: 'tok-secret',
            sessionId: 'sess-legacy',
            encryptionVariant: 'legacy',
            sessionEncryptionKey: keyA,
        })).toBeUndefined();

        // Valid per-session proof succeeds.
        const ok = await control(`PawsPrWatch ${proofA}`, { action: 'status', sessionId: 'sess-a', workerPid: 100 });
        expect(ok.status).toBe(200);
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('classifies positive gh event attach stderr strictly and ignores connection error messages', () => {
        expect(isPositiveStreamAttachStderr('Listening for events on subscription sub_123...')).toBe(true);
        expect(isPositiveStreamAttachStderr('Attached to event stream')).toBe(true);
        expect(isPositiveStreamAttachStderr('dial tcp: connection refused')).toBe(false);
        expect(isPositiveStreamAttachStderr('failed to connect to GitHub events')).toBe(false);
        expect(isPositiveStreamAttachStderr('unable to listen: HTTP 503')).toBe(false);
    });

    it('binds a PR, streams events, and sends ready_to_merge push alert once per headSha', async () => {
        const h = createHarness();
        const res = await h.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        expect(res.success).toBe(true);
        if (!res.success) return;
        expect(res.snapshot?.state).toBe('watching');
        expect(res.snapshot?.watchMode).toBe('event-stream');
        expect(h.streams).toHaveLength(1);

        // Transition all checks to green and fire CloudEvent twice.
        h.setView(makeView({
            checks: { total: 3, passed: 3, failed: 0, pending: 0, cancelled: 0 },
        }));
        h.streams[0].callbacks.onEvent('com.github.pull_request.check_suite.status.changed.v1');
        await new Promise(r => setTimeout(r, 30));
        await h.coordinator.flush();

        expect(h.coordinator.getSnapshot('sess-1')?.state).toBe('ready_to_merge');
        expect(h.alerts).toHaveLength(1);
        expect(h.alerts[0].kind).toBe('ready_to_merge');

        // Repeat refresh on the same SHA must NOT send duplicate ready push.
        await h.coordinator.refreshPr({ sessionId: 'sess-1' });
        expect(h.alerts).toHaveLength(1);

        h.coordinator.dispose();
    });

    it('coalesces CI failure, frames redacted log, enforces max 2 rounds, and early-stops on identical error fingerprint', async () => {
        const h = createHarness({
            initialView: makeView({
                headSha: '1111aaaa1111aaaa',
                checks: { total: 3, passed: 2, failed: 1, pending: 0, cancelled: 0 },
                failedChecks: [{ name: 'CI / test-cli', runId: '9001', conclusion: 'FAILURE' }],
            }),
        });

        const bound = await h.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        expect(bound.success).toBe(true);
        if (bound.success) {
            expect(bound.snapshot?.state).toBe('ci_failing_coalescing');
        }

        // Wait past coalesceMs (20ms).
        await new Promise(r => setTimeout(r, 50));
        await h.coordinator.flush();

        expect(h.delivered).toHaveLength(1);
        expect(h.delivered[0].text).toContain('<paws-pr-ci-log nonce="');
        // Untrusted failed check name must reside inside the nonce frame, not outside it.
        const frameStart = h.delivered[0].text.indexOf('<paws-pr-ci-log nonce="');
        const frameEnd = h.delivered[0].text.indexOf('</paws-pr-ci-log>');
        expect(h.delivered[0].text.slice(frameStart, frameEnd)).toContain('CI / test-cli');
        expect(h.delivered[0].text.slice(0, frameStart)).not.toContain('CI / test-cli');
        expect(h.delivered[0].text).toContain('[REDACTED_TOKEN]');
        expect(h.delivered[0].text).not.toContain('secret_token_1234567890');
        expect(h.coordinator.getSnapshot('sess-1')?.fixRound).toBe(1);
        expect(h.coordinator.getSnapshot('sess-1')?.state).toBe('fixing');

        // Push a new SHA that fails with the EXACT same underlying error (different timestamp).
        h.setLog('2026-12-21T10:05:12Z FAIL src/demo.test.ts\nAssertionError: expected 1 to be 2\nAuthorization: Bearer other_token_9999999999');
        h.setView(makeView({
            headSha: '2222bbbb2222bbbb',
            checks: { total: 3, passed: 2, failed: 1, pending: 0, cancelled: 0 },
            failedChecks: [{ name: 'CI / test-cli', runId: '9002', conclusion: 'FAILURE' }],
        }));
        await h.coordinator.refreshPr({ sessionId: 'sess-1' });
        await new Promise(r => setTimeout(r, 50));
        await h.coordinator.flush();

        // Same fingerprint early stop: must NOT deliver a second wake and must transition to exhausted!
        expect(h.delivered).toHaveLength(1);
        expect(h.coordinator.getSnapshot('sess-1')?.state).toBe('exhausted');
        expect(h.alerts.some(a => a.kind === 'exhausted')).toBe(true);

        h.coordinator.dispose();
    });

    it('defers CI auto-fix when worker is busy and delivers upon onSessionTurnCompleted', async () => {
        const h = createHarness({
            turnStatus: 'running',
            initialView: makeView({
                headSha: '3333cccc3333cccc',
                checks: { total: 2, passed: 1, failed: 1, pending: 0, cancelled: 0 },
                failedChecks: [{ name: 'CI / typecheck', runId: '9100', conclusion: 'FAILURE' }],
            }),
        });

        await h.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        await new Promise(r => setTimeout(r, 50));
        await h.coordinator.flush();

        // Worker is running -> must defer instead of injecting mid-turn.
        expect(h.delivered).toHaveLength(0);

        // Unauthorized PID cannot flush deferred fix.
        h.setTurnStatus('completed');
        await h.coordinator.onSessionTurnCompleted('sess-1', 9999);
        expect(h.delivered).toHaveLength(0);

        // Authorized worker PID completes turn -> deferred fix delivers cleanly.
        await h.coordinator.onSessionTurnCompleted('sess-1', 4242);
        expect(h.delivered).toHaveLength(1);
        expect(h.coordinator.getSnapshot('sess-1')?.state).toBe('fixing');

        h.coordinator.dispose();
    });

    it('cancels auto-fix when human intervenes during coalesce window', async () => {
        let humanIntervened = false;
        const h = createHarness({
            hasNewHumanMessage: async () => humanIntervened,
            initialView: makeView({
                headSha: '4444dddd4444dddd',
                checks: { total: 2, passed: 1, failed: 1, pending: 0, cancelled: 0 },
                failedChecks: [{ name: 'CI / lint', runId: '9200', conclusion: 'FAILURE' }],
            }),
        });

        await h.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        h.setSeq(11);
        humanIntervened = true;
        await new Promise(r => setTimeout(r, 50));
        await h.coordinator.flush();

        expect(h.delivered).toHaveLength(0);
        expect(h.coordinator.getSnapshot('sess-1')?.fixRound).toBe(0);

        h.coordinator.dispose();
    });

    it('enforces strict SHA and green-check preconditions on mergePr, cleans up subscription, and optionally wakes session', async () => {
        const h = createHarness({
            initialView: makeView({
                headSha: '5555eeee5555eeee',
                checks: { total: 4, passed: 4, failed: 0, pending: 0, cancelled: 0 },
            }),
        });

        await h.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });

        // Stale SHA must be rejected.
        const stale = await h.coordinator.mergePr({
            sessionId: 'sess-1',
            expectedHeadSha: '9999ffff9999ffff',
            commitSubject: 'feat(pr): add PR watch loop (#1200)',
        });
        expect(stale.success).toBe(false);
        expect(h.driver.mergePr).not.toHaveBeenCalled();

        // Matching SHA + green checks merges cleanly and deletes subscription.
        const merged = await h.coordinator.mergePr({
            sessionId: 'sess-1',
            expectedHeadSha: '5555eeee5555eeee',
            commitSubject: 'feat(pr): add PR watch loop (#1200)',
            commitBody: 'Shipped PR watch loop.',
            followUpInSession: true,
        });
        expect(merged.success).toBe(true);
        if (!merged.success) return;
        expect(merged.snapshot?.state).toBe('merged');
        expect(merged.mergeCommitOid).toBe('deadbeef12345678');
        expect(h.deletedSubs).toEqual(['sub_1']);
        expect(h.streams[0].closed).toBe(true);
        expect(h.delivered).toHaveLength(1);
        expect(h.delivered[0].text).toContain('squash-merged');

        h.coordinator.dispose();
    });

    it('does not wake or notify an Antigravity session archived during merge', async () => {
        const h = createHarness({ workerAlive: false, metadataOverrides: {
            flavor: 'antigravity', codexThreadId: undefined, antigravitySessionId: '11437e01-a249-44aa-8b99-2c351f042379',
        }, initialView: makeView({ headSha: '5555eeee5555eeee',
            checks: { total: 4, passed: 4, failed: 0, pending: 0, cancelled: 0 } }) });
        try {
            await h.coordinator.bindPr({ sessionId: 'sess-1', prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200' });
            vi.mocked(h.driver.mergePr).mockImplementationOnce(async () => {
                h.trackedMap.get('sess-1')!.happySessionMetadataFromLocalWebhook!.lifecycleState = 'archiveRequested';
                return { mergeCommitOid: 'deadbeef12345678' };
            });
            const merged = await h.coordinator.mergePr({ sessionId: 'sess-1', expectedHeadSha: '5555eeee5555eeee',
                commitSubject: 'feat(pr): test follow-up', followUpInSession: true });
            expect(merged.success).toBe(true);
            expect(h.resumeSession).not.toHaveBeenCalled();
            expect(h.delivered).toHaveLength(0);
        } finally { h.coordinator.dispose(); }
    });

    it('falls back cleanly to manual-refresh when gh event subscription is unsupported', async () => {
        const h = createHarness({ subscriptionSupported: false });
        const bound = await h.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        expect(bound.success).toBe(true);
        if (!bound.success) return;
        expect(bound.snapshot?.watchMode).toBe('manual-refresh');
        expect(bound.snapshot?.state).toBe('manual_refresh');
        expect(h.streams).toHaveLength(0);

        // Manual refresh transitions to ready_to_merge once checks pass.
        h.setView(makeView({
            checks: { total: 2, passed: 2, failed: 0, pending: 0, cancelled: 0 },
        }));
        const refreshed = await h.coordinator.refreshPr({ sessionId: 'sess-1' });
        expect(refreshed.success).toBe(true);
        if (refreshed.success) {
            expect(refreshed.snapshot?.state).toBe('ready_to_merge');
            expect(refreshed.snapshot?.watchMode).toBe('manual-refresh');
        }

        h.coordinator.dispose();
    });

    it('rejects unauthorized MCP workerPid and delegated child sessions', async () => {
        const h = createHarness();
        const spoofed = await h.coordinator.handleMcp({
            action: 'bind',
            sessionId: 'sess-1',
            workerPid: 9999,
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        expect(spoofed.success).toBe(false);

        const authorized = await h.coordinator.handleMcp({
            action: 'bind',
            sessionId: 'sess-1',
            workerPid: 4242,
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        expect(authorized.success).toBe(true);

        // Delegated child session must be rejected.
        const childHarness = createHarness({
            metadataOverrides: {
                delegatedTask: {
                    taskId: 't1',
                    parentSessionId: 'parent-1',
                    requestId: 'req-1',
                    roleId: 'reviewer',
                    title: 'Review',
                    revision: 1,
                } as unknown as Metadata['delegatedTask'],
            },
        });
        const childRes = await childHarness.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        expect(childRes.success).toBe(false);

        h.coordinator.dispose();
        childHarness.coordinator.dispose();
    });

    it('resets coalescing state cleanly on onSessionUserStop and flushes deferred fix on onWorkerExited', async () => {
        const h1 = createHarness({
            initialView: makeView({
                headSha: '6666ffff6666ffff',
                checks: { total: 2, passed: 1, failed: 1, pending: 0, cancelled: 0 },
                failedChecks: [{ name: 'CI / unit', runId: '9300', conclusion: 'FAILURE' }],
            }),
            coalesceMs: 200,
        });
        await h1.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        expect(h1.coordinator.getSnapshot('sess-1')?.state).toBe('ci_failing_coalescing');
        h1.coordinator.onSessionUserStop('sess-1');
        await h1.coordinator.flush();
        expect(h1.coordinator.getSnapshot('sess-1')?.state).toBe('watching');
        h1.coordinator.dispose();

        const h2 = createHarness({
            turnStatus: 'running',
            initialView: makeView({
                headSha: '7777aaaa7777aaaa',
                checks: { total: 2, passed: 1, failed: 1, pending: 0, cancelled: 0 },
                failedChecks: [{ name: 'CI / unit', runId: '9301', conclusion: 'FAILURE' }],
            }),
        });
        await h2.coordinator.bindPr({
            sessionId: 'sess-1',
            prUrl: 'https://github.com/wangjs-jacky/happy/pull/1200',
        });
        await new Promise(r => setTimeout(r, 50));
        await h2.coordinator.flush();
        expect(h2.delivered).toHaveLength(0);

        // Busy worker exits -> onWorkerExited resumes and delivers deferred fix.
        h2.setWorkerAlive(false);
        h2.setTurnStatus('completed');
        await h2.coordinator.onWorkerExited('sess-1');
        expect(h2.resumeSession).toHaveBeenCalledTimes(1);
        expect(h2.delivered).toHaveLength(1);
        h2.coordinator.dispose();
    });
});
