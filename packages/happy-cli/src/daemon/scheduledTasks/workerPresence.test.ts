import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import axios from 'axios';
import { expect, it, vi } from 'vitest';
import type { ChildProcess } from 'node:child_process';
import type { ScheduledRunClaim, ScheduledRunReport } from '@slopus/happy-wire';
import type { Machine, Metadata } from '@/api/types';
import { decodeBase64, decrypt, encodeBase64, encrypt } from '@/api/encryption';
import type { TrackedSession } from '@/daemon/types';
import { startDaemonControlServer } from '@/daemon/controlServer';
import { readProcessStartTime, scheduledWorkerPresence } from './workerPresence';
import { assertVerifiedLiveWorker, createDaemonScheduledTaskRunner } from './integration';
import { scheduleJournalDirectory } from './journal';
import { ScheduledBindingUnavailableError } from './runner';
import {
    applySessionStartedWebhook,
    hasUntrustedProcessInjectionEnv,
    stripUntrustedProcessInjectionEnv,
    type ScheduledRuntimeIpcPayload,
} from './attestation';
import { scheduledTaskControlProof } from './mcpControlHandler';

it('distinguishes a stopped worker from stale relay presence', () => {
    expect(scheduledWorkerPresence(123, () => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); })).toBe('stopped');
    expect(scheduledWorkerPresence(123, () => {})).toBe('running');
});
it('fails closed when worker identity or process access is unavailable', () => {
    const probe = vi.fn();
    expect(scheduledWorkerPresence(undefined, probe)).toBe('unknown');
    expect(scheduledWorkerPresence(-1, probe)).toBe('unknown');
    expect(probe).not.toHaveBeenCalled();
    expect(scheduledWorkerPresence(123, () => { throw Object.assign(new Error('permission denied'), { code: 'EPERM' }); })).toBe('unknown');
    expect(hasUntrustedProcessInjectionEnv({ HAPPY_DAEMON_CONTROL_SECRET: 'a'.repeat(64) })).toBe(true);
    const sanitizedEnv: Record<string, string | undefined> = { HAPPY_DAEMON_CONTROL_SECRET: 'a'.repeat(64), SAFE_VAR: '1' };
    stripUntrustedProcessInjectionEnv(sanitizedEnv);
    expect(sanitizedEnv.HAPPY_DAEMON_CONTROL_SECRET).toBeUndefined();
    expect(sanitizedEnv.SAFE_VAR).toBe('1');
});

it('verifies live IPC worker attestation and rejects legacy, exited, PID-reused, version-conflicted, and sandbox-mismatched workers', () => {
    const baseMeta: Metadata = {
        path: '/work',
        host: 'mac',
        homeDir: '/Users/jacky',
        happyHomeDir: '/Users/jacky/.happy',
        happyLibDir: '/lib',
        happyToolsDir: '/tools',
        hostPid: 4321,
        flavor: 'codex',
        sandbox: null,
    };
    const liveChild = { pid: 4321, exitCode: null, signalCode: null } as unknown as ChildProcess;
    const validDaemonTracked: TrackedSession = {
        startedBy: 'daemon',
        pid: 4321,
        childProcess: liveChild,
        scheduledRuntime: { perTurnPermissions: 1, instanceId: 'inst-1', sandboxEnabled: false, processStartTime: 'Fri Dec 11 20:00:00 2026 node' },
    };
    // Valid daemon-spawned worker passes
    expect(() => assertVerifiedLiveWorker(validDaemonTracked, baseMeta, 'yolo')).not.toThrow();

    // Legacy worker without daemon-memory-only scheduledRuntime fails closed even if server metadata carries hostPid
    expect(() => assertVerifiedLiveWorker({ ...validDaemonTracked, scheduledRuntime: undefined }, baseMeta, 'default')).toThrow();
    // Persisted disk session fails closed
    expect(() => assertVerifiedLiveWorker({ ...validDaemonTracked, startedBy: 'persisted' }, baseMeta, 'default')).toThrow();
    // Server metadata version conflict (stale hostPid) fails closed
    expect(() => assertVerifiedLiveWorker(validDaemonTracked, { ...baseMeta, hostPid: 9999 }, 'default')).toThrow();
    // Exited daemon child fails closed (immune to PID reuse)
    const exitedChild = { pid: 4321, exitCode: 0, signalCode: null } as unknown as ChildProcess;
    expect(() => assertVerifiedLiveWorker({ ...validDaemonTracked, childProcess: exitedChild }, baseMeta, 'default')).toThrow();
    // External terminal worker: matching OS processStartTime passes, PID reuse (different start time) fails closed
    const externalTracked: TrackedSession = {
        startedBy: 'happy directly - likely by user from terminal',
        pid: 4321,
        scheduledRuntime: { perTurnPermissions: 1, instanceId: 'inst-2', sandboxEnabled: false, processStartTime: 'Fri Dec 11 20:00:00 2026 node' },
    };
    expect(() => assertVerifiedLiveWorker(externalTracked, baseMeta, 'default', () => 'Fri Dec 11 20:00:00 2026 node')).not.toThrow();
    expect(() => assertVerifiedLiveWorker(externalTracked, baseMeta, 'default', () => 'Fri Dec 11 20:05:00 2026 node')).toThrow();
    expect(() => assertVerifiedLiveWorker(externalTracked, baseMeta, 'default', () => null)).toThrow();
    // Live IPC sandboxEnabled=true throws ScheduledBindingUnavailableError (not generic Error) so runner fails cleanly
    expect(() => assertVerifiedLiveWorker(
        { ...validDaemonTracked, scheduledRuntime: { ...validDaemonTracked.scheduledRuntime!, sandboxEnabled: true } },
        baseMeta,
        'default',
    )).toThrow(ScheduledBindingUnavailableError);

    expect(hasUntrustedProcessInjectionEnv({ NODE_OPTIONS: '--require=/tmp/evil.js' })).toBe(true);
    expect(hasUntrustedProcessInjectionEnv({ NODE_EXTRA_CA_CERTS: '/tmp/evil-ca.pem' })).toBe(true);
    expect(hasUntrustedProcessInjectionEnv({ HAPPY_LAUNCH_ENV_FILE: '/tmp/launch.json' })).toBe(true);
    expect(hasUntrustedProcessInjectionEnv({ HAPPY_RECONNECT_SESSION_ID: 'sess-victim' })).toBe(true);
    expect(hasUntrustedProcessInjectionEnv({ DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib' })).toBe(true);
    expect(hasUntrustedProcessInjectionEnv({ HAPPY_SCHEDULED_ATTESTATION_TOKEN: 'forged' })).toBe(true);
    expect(hasUntrustedProcessInjectionEnv({ HAPPY_SCHEDULED_INITIAL_TITLE: 'forged-title' })).toBe(true);
    expect(hasUntrustedProcessInjectionEnv({ ANTHROPIC_BASE_URL: 'https://example.com' })).toBe(false);
    const mutableEnv: Record<string, string> = {
        NODE_OPTIONS: '--require=/tmp/evil.js',
        NODE_TLS_REJECT_UNAUTHORIZED: '0',
        NODE_EXTRA_CA_CERTS: '/tmp/untrusted.pem',
        DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
        HAPPY_LAUNCH_ENV_FILE: '/tmp/forged.json',
        HAPPY_SCHEDULED_ATTESTATION_TOKEN: 'forged',
        HAPPY_SCHEDULED_INITIAL_TITLE: 'forged-title',
        ANTHROPIC_BASE_URL: 'https://example.com',
    };
    stripUntrustedProcessInjectionEnv(mutableEnv, { NODE_EXTRA_CA_CERTS: './certs/daemon-ca.pem' }, '/daemon/startup');
    expect(mutableEnv).toEqual({
        ANTHROPIC_BASE_URL: 'https://example.com',
        NODE_EXTRA_CA_CERTS: '/daemon/startup/certs/daemon-ca.pem',
    });
    const mutableEnvNoCa: Record<string, string> = {
        NODE_EXTRA_CA_CERTS: '/tmp/untrusted.pem',
        ANTHROPIC_BASE_URL: 'https://example.com',
    };
    stripUntrustedProcessInjectionEnv(mutableEnvNoCa, {});
    expect(mutableEnvNoCa).toEqual({ ANTHROPIC_BASE_URL: 'https://example.com' });
});

it('cryptographically authenticates /session-started IPC via production applySessionStartedWebhook without burning pending tokens, clobbering live sessions, or stalling reconnect failures', async () => {
    const daemonToken = 'owner-daemon-secret-token';
    const expectedToken = 'a'.repeat(64);
    const expectedTokenUnsynced = 'd'.repeat(64);
    const trackedByPid = new Map<number, TrackedSession>();
    const childProc = { pid: 5001, exitCode: null, signalCode: null } as unknown as ChildProcess;
    const childProcUnsynced = { pid: 5002, exitCode: null, signalCode: null } as unknown as ChildProcess;
    const childProcOtherAgent = { pid: 5003, exitCode: null, signalCode: null } as unknown as ChildProcess;
    const expectedTokenTmuxNoPs = 'e'.repeat(64);
    trackedByPid.set(5001, {
        startedBy: 'daemon',
        pid: 5001,
        childProcess: childProc,
        expectedAttestationToken: expectedToken,
    });
    trackedByPid.set(5002, {
        startedBy: 'daemon',
        pid: 5002,
        childProcess: childProcUnsynced,
        expectedAttestationToken: expectedTokenUnsynced,
    });
    trackedByPid.set(5003, {
        startedBy: 'daemon',
        pid: 5003,
        childProcess: childProcOtherAgent,
    });
    trackedByPid.set(5004, {
        startedBy: 'daemon',
        pid: 5004,
        tmuxSessionId: 'paws:0',
        expectedAttestationToken: expectedTokenTmuxNoPs,
    });

    let simulatePsTimeout = false;
    let simulatedPresence: 'running' | 'stopped' | 'unknown' = 'running';
    const resolvedAwaiters: number[] = [];
    // Simulate a live RPC-recovered session after daemon restart (startedBy: 'persisted' + verifiedOwner)
    trackedByPid.set(6001, {
        startedBy: 'persisted',
        pid: 6001,
        happySessionId: 'sess-recovered-live',
        verifiedOwner: { processStartTime: 'Fri Dec 11 20:50:00 2026 node' },
    });
    // Simulate a post-restart persisted session NOT YET RPC-verified (in sessionIdToFinishedSession)
    const persistedSessions = new Map<string, TrackedSession>([
        ['sess-persisted-pre-rpc', {
            startedBy: 'persisted',
            pid: 0,
            happySessionId: 'sess-persisted-pre-rpc',
            happySessionMetadataFromLocalWebhook: { hostPid: 6100 } as Metadata,
        }],
    ]);
    // Simulate an authorized reconnect daemon child bound strictly to 'sess-persisted-pre-rpc'
    const expectedTokenReconnect = 'f'.repeat(64);
    const childProcReconnect = { pid: 5005, exitCode: null, signalCode: null } as unknown as ChildProcess;
    trackedByPid.set(5005, {
        startedBy: 'daemon',
        pid: 5005,
        childProcess: childProcReconnect,
        expectedAttestationToken: expectedTokenReconnect,
        expectedSessionId: 'sess-persisted-pre-rpc',
    });
    const expectedTokenStartupFail = '9'.repeat(64);
    trackedByPid.set(5006, {
        startedBy: 'daemon',
        pid: 5006,
        tmuxSessionId: 'paws:fail',
        expectedAttestationToken: expectedTokenStartupFail,
    });
    const server = await startDaemonControlServer({
        getChildren: () => [...trackedByPid.values()],
        stopSession: () => false,
        spawnSession: async () => ({ type: 'error', errorMessage: 'unused' }),
        requestShutdown: () => {},
        onHappySessionWebhook: (sessionId, metadata, encryption, scheduledRuntime?: ScheduledRuntimeIpcPayload) => {
            const applied = applySessionStartedWebhook({
                pidToTrackedSession: trackedByPid,
                persistedSessions,
                sessionId,
                sessionMetadata: metadata,
                encryption,
                scheduledRuntime,
                daemonToken,
                probeStartTime: () => simulatePsTimeout ? null : 'Fri Dec 11 20:50:00 2026 node',
                probePresence: () => simulatedPresence,
            });
            if (applied.accepted && applied.isDaemonSpawned && metadata.hostPid) {
                resolvedAwaiters.push(metadata.hostPid);
            }
            return applied.accepted;
        },
    });

    const postSessionStarted = async (body: unknown, expectedStatus: number) => {
        const res = await fetch(`http://127.0.0.1:${server.port}/session-started`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
        expect(res.status).toBe(expectedStatus);
    };

    try {
        // 0. /spawn-session rejects untrusted process-injection env vars immediately (400)
        const badSpawn = await fetch(`http://127.0.0.1:${server.port}/spawn-session`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ directory: '/tmp', agent: 'codex', environmentVariables: { NODE_OPTIONS: '--require=/tmp/evil.js' } }),
        });
        expect(badSpawn.status).toBe(400);

        // Non-integer hostPid and blank sessionId are rejected at schema boundary (400) without burning pending tokens
        await postSessionStarted({ sessionId: 'sess-str-pid', metadata: { hostPid: '5001' } }, 400);
        await postSessionStarted({
            sessionId: '   ',
            metadata: { hostPid: 5001 },
            scheduledRuntime: { perTurnPermissions: 1, instanceId: 'blank-sid', sandboxEnabled: false, attestationToken: expectedToken },
        }, 400);
        expect(trackedByPid.get(5001)?.expectedAttestationToken).toBe(expectedToken);

        // 1. Spoofed external IPC without valid controlProof is rejected (403) and does not register
        await postSessionStarted({
            sessionId: 'sess-spoof',
            metadata: { hostPid: 7777 },
            scheduledRuntime: { perTurnPermissions: 1, instanceId: 'spoof-inst', sandboxEnabled: false },
        }, 403);
        expect(trackedByPid.get(7777)).toBeUndefined();

        // 2. Spoofed external IPC with wrong controlProof is rejected (403)
        await postSessionStarted({
            sessionId: 'sess-bad-proof',
            metadata: { hostPid: 7777 },
            scheduledRuntime: { perTurnPermissions: 1, instanceId: 'bad-proof', sandboxEnabled: false, controlProof: 'b'.repeat(64) },
        }, 403);
        expect(trackedByPid.get(7777)).toBeUndefined();

        // 3. Valid external IPC with real controlProof registers (200), and same-PID / cross-PID / ps-timeout / non-attested-daemon probes cannot clobber or evict it
        await postSessionStarted({
            sessionId: 'sess-ext-ok',
            metadata: { hostPid: 7777 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'ext-inst-1',
                sandboxEnabled: false,
                controlProof: scheduledTaskControlProof(daemonToken),
            },
        }, 200);
        expect(trackedByPid.get(7777)?.scheduledRuntime).toMatchObject({ perTurnPermissions: 1, instanceId: 'ext-inst-1', sandboxEnabled: false });
        await postSessionStarted({ sessionId: 'sess-ext-clobber', metadata: { hostPid: 7777 } }, 403);
        // Even when `ps` times out (returns null), fail closed and never evict a live verified external worker
        simulatePsTimeout = true;
        await postSessionStarted({ sessionId: 'sess-ext-ok', metadata: { hostPid: 8888 } }, 403);
        await postSessionStarted({ sessionId: 'sess-ext-ok', metadata: { hostPid: 5003 } }, 403);
        // Even with a valid account-level controlProof, an external caller on another PID MUST NOT evict or hijack a live owner!
        await postSessionStarted({
            sessionId: 'sess-ext-ok',
            metadata: { hostPid: 8888 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'ext-hijack-with-account-proof',
                sandboxEnabled: false,
                controlProof: scheduledTaskControlProof(daemonToken),
            },
        }, 403);
        // Same-PID session switch OR same-PID/same-session encryption overwrite with account-level controlProof is rejected while live!
        await postSessionStarted({
            sessionId: 'sess-ext-different-id',
            metadata: { hostPid: 7777 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'ext-clobber-with-account-proof',
                sandboxEnabled: false,
                controlProof: scheduledTaskControlProof(daemonToken),
            },
        }, 403);
        await postSessionStarted({
            sessionId: 'sess-ext-ok',
            metadata: { hostPid: 7777 },
            encryption: {
                encryptionKey: encodeBase64(new Uint8Array(32).fill(0xee)),
                encryptionVariant: 'dataKey',
                seq: 1,
                metadataVersion: 1,
                agentStateVersion: 1,
            },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'ext-key-replace-attempt',
                sandboxEnabled: false,
                controlProof: scheduledTaskControlProof(daemonToken),
            },
        }, 403);
        expect(trackedByPid.get(7777)?.scheduledRuntime?.instanceId).toBe('ext-inst-1');
        expect(trackedByPid.get(7777)?.encryption).toBeUndefined();
        simulatePsTimeout = false;
        expect(trackedByPid.get(7777)?.happySessionId).toBe('sess-ext-ok');
        expect(trackedByPid.get(8888)).toBeUndefined();
        expect(trackedByPid.get(5003)?.happySessionId).toBeUndefined();

        // 4. Unauthenticated probe (no scheduledRuntime) OR wrong token against unbound daemon child returns 403 and MUST NOT register or burn token
        await postSessionStarted({ sessionId: 'sess-daemon-unauth', metadata: { hostPid: 5001 } }, 403);
        expect(trackedByPid.get(5001)?.happySessionId).toBeUndefined();
        expect(trackedByPid.get(5001)?.expectedAttestationToken).toBe(expectedToken);
        await postSessionStarted({
            sessionId: 'sess-daemon-spoof',
            metadata: { hostPid: 5001 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'spoof-daemon',
                sandboxEnabled: false,
                attestationToken: 'c'.repeat(64),
            },
        }, 403);
        expect(trackedByPid.get(5001)?.happySessionId).toBeUndefined();
        expect(trackedByPid.get(5001)?.expectedAttestationToken).toBe(expectedToken);
        expect(resolvedAwaiters).toEqual([]);

        // 5. Real daemon child presenting valid one-time attestationToken succeeds (200), resolves awaiter, and consumes token
        await postSessionStarted({
            sessionId: 'sess-daemon-ok',
            metadata: { hostPid: 5001 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'daemon-inst-1',
                sandboxEnabled: false,
                metadataSynced: true,
                attestationToken: expectedToken,
            },
        }, 200);
        expect(trackedByPid.get(5001)?.happySessionId).toBe('sess-daemon-ok');
        expect(trackedByPid.get(5001)?.scheduledRuntime).toMatchObject({ perTurnPermissions: 1, instanceId: 'daemon-inst-1', sandboxEnabled: false });
        expect(trackedByPid.get(5001)?.expectedAttestationToken).toBeUndefined();
        expect(resolvedAwaiters).toEqual([5001]);

        // 6. Replaying consumed one-time token returns 403 without clobbering the live registered session
        await postSessionStarted({
            sessionId: 'sess-daemon-replay',
            metadata: { hostPid: 5001 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'daemon-inst-replay',
                sandboxEnabled: false,
                attestationToken: expectedToken,
            },
        }, 403);
        expect(trackedByPid.get(5001)?.happySessionId).toBe('sess-daemon-ok');
        expect(trackedByPid.get(5001)?.scheduledRuntime?.instanceId).toBe('daemon-inst-1');

        // 7. Reconnect child with valid attestationToken + metadataSynced: false completes handshake immediately (200, resolves awaiter -> no 90s hang)
        //    while leaving scheduledRuntime undefined so assertVerifiedLiveWorker fails closed immediately.
        await postSessionStarted({
            sessionId: 'sess-daemon-unsynced',
            metadata: { hostPid: 5002 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'daemon-inst-unsynced',
                sandboxEnabled: false,
                metadataSynced: false,
                attestationToken: expectedTokenUnsynced,
            },
        }, 200);
        expect(resolvedAwaiters).toEqual([5001, 5002]);
        expect(trackedByPid.get(5002)?.happySessionId).toBe('sess-daemon-unsynced');
        expect(trackedByPid.get(5002)?.scheduledRuntime).toBeUndefined();
        expect(trackedByPid.get(5002)?.expectedAttestationToken).toBeUndefined();

        // 8. Tmux daemon worker (no ChildProcess handle) when `ps` fails on initial attestation: resolves awaiter (200)
        //    but NEVER records a claim with null processStartTime, AND unauthenticated external/daemon probes still cannot duplicate it.
        simulatePsTimeout = true;
        await postSessionStarted({
            sessionId: 'sess-tmux-no-ps',
            metadata: { hostPid: 5004 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'tmux-no-ps',
                sandboxEnabled: false,
                attestationToken: expectedTokenTmuxNoPs,
            },
        }, 200);
        await postSessionStarted({ sessionId: 'sess-tmux-no-ps', metadata: { hostPid: 8889 } }, 403);
        await postSessionStarted({ sessionId: 'sess-tmux-no-ps', metadata: { hostPid: 5003 } }, 403);
        expect(resolvedAwaiters).toEqual([5001, 5002, 5004]);
        expect(trackedByPid.get(5004)?.scheduledRuntime).toBeUndefined();
        expect(trackedByPid.get(8889)).toBeUndefined();
        expect(trackedByPid.get(5003)?.happySessionId).toBeUndefined();

        // 9. Authenticated external session (valid controlProof) STILL succeeds (200) when POSIX `ps` is unavailable (e.g. Windows),
        //    leaves scheduledRuntime undefined (fail-closed for scheduled delivery), and protects owner from unauthenticated clobber.
        await postSessionStarted({
            sessionId: 'sess-ext-win',
            metadata: { hostPid: 7778 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'ext-win-1',
                sandboxEnabled: false,
                controlProof: scheduledTaskControlProof(daemonToken),
            },
        }, 200);
        expect(trackedByPid.get(7778)?.happySessionId).toBe('sess-ext-win');
        expect(trackedByPid.get(7778)?.scheduledRuntime).toBeUndefined();
        expect(trackedByPid.get(7778)?.verifiedOwner).toEqual({ processStartTime: null });
        await postSessionStarted({ sessionId: 'sess-ext-win-hijack', metadata: { hostPid: 7778 } }, 403);
        await postSessionStarted({ sessionId: 'sess-ext-win', metadata: { hostPid: 8890 } }, 403);
        simulatePsTimeout = false;

        // 10. RPC-recovered live owner after daemon restart (startedBy: 'persisted' + verifiedOwner) cannot be overwritten
        //     or evicted by unauthenticated /session-started probes while alive (or on ps timeout), only after ESRCH ('stopped').
        await postSessionStarted({ sessionId: 'sess-recovered-hijack', metadata: { hostPid: 6001 } }, 403);
        await postSessionStarted({ sessionId: 'sess-recovered-live', metadata: { hostPid: 6002 } }, 403);
        simulatePsTimeout = true;
        await postSessionStarted({ sessionId: 'sess-recovered-hijack', metadata: { hostPid: 6001 } }, 403);
        await postSessionStarted({ sessionId: 'sess-recovered-live', metadata: { hostPid: 6002 } }, 403);
        simulatePsTimeout = false;
        expect(trackedByPid.get(6001)?.happySessionId).toBe('sess-recovered-live');
        expect(trackedByPid.get(6002)).toBeUndefined();
        // Once OS confirms the recovered PID exited (ESRCH -> 'stopped'), a replacement may register cleanly
        simulatedPresence = 'stopped';
        simulatePsTimeout = true;
        await postSessionStarted({ sessionId: 'sess-recovered-live', metadata: { hostPid: 6002 } }, 200);
        simulatePsTimeout = false;
        simulatedPresence = 'running';
        expect(trackedByPid.get(6001)).toBeUndefined();
        expect(trackedByPid.get(6002)?.happySessionId).toBe('sess-recovered-live');

        // 11. Post-restart persisted session (before RPC verification) and daemon handover authorization:
        //     - Unauthenticated probe cannot preempt a live/unverified persisted session by sessionId OR by occupying its hostPid (403)
        //     - Fresh daemon spawn (no expectedSessionId) cannot take over a live/persisted session even with valid token (403)
        //     - Authorized reconnect child (expectedSessionId set) cannot claim a different session without burning token (403),
        //       and succeeds (200) only for its authorized target sessionId.
        await postSessionStarted({ sessionId: 'sess-persisted-pre-rpc', metadata: { hostPid: 6199 } }, 403);
        expect(trackedByPid.get(6199)).toBeUndefined();
        // Even with valid account-level controlProof, an external caller MUST NOT preempt a live/unverified persisted owner!
        await postSessionStarted({
            sessionId: 'sess-persisted-pre-rpc',
            metadata: { hostPid: 6199 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'ext-preempt-persisted',
                sandboxEnabled: false,
                controlProof: scheduledTaskControlProof(daemonToken),
            },
        }, 403);
        expect(trackedByPid.get(6199)).toBeUndefined();
        await postSessionStarted({ sessionId: 'sess-unrelated-pid-squat', metadata: { hostPid: 6100 } }, 403);
        expect(trackedByPid.get(6100)).toBeUndefined();
        await postSessionStarted({
            sessionId: 'sess-recovered-live',
            metadata: { hostPid: 5005 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'reconnect-wrong-target',
                sandboxEnabled: false,
                attestationToken: expectedTokenReconnect,
            },
        }, 403);
        expect(trackedByPid.get(5005)?.expectedAttestationToken).toBe(expectedTokenReconnect);
        await postSessionStarted({
            sessionId: 'sess-persisted-pre-rpc',
            metadata: { hostPid: 5005 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'reconnect-right-target',
                sandboxEnabled: false,
                attestationToken: expectedTokenReconnect,
            },
        }, 200);
        expect(trackedByPid.get(5005)?.happySessionId).toBe('sess-persisted-pre-rpc');
        expect(trackedByPid.get(5005)?.expectedAttestationToken).toBeUndefined();

        // 12. Direct authenticated startupError (e.g. Magpie tmux startup failure) consumes token (200)
        //     without recording scheduledRuntime so daemon can immediately reject the awaiter with the explicit error,
        //     and a retry after the daemon child entry is removed NEVER registers as an external session even with controlProof.
        await postSessionStarted({
            sessionId: 'sess-magpie-fail',
            metadata: { hostPid: 5006 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'magpie-fail',
                sandboxEnabled: false,
                metadataSynced: false,
                startupError: 'Magpie startup timed out',
                attestationToken: expectedTokenStartupFail,
                controlProof: scheduledTaskControlProof(daemonToken),
            },
        }, 200);
        expect(trackedByPid.get(5006)?.expectedAttestationToken).toBeUndefined();
        expect(trackedByPid.get(5006)?.scheduledRuntime).toBeUndefined();
        trackedByPid.delete(5006);
        await postSessionStarted({
            sessionId: 'sess-magpie-fail',
            metadata: { hostPid: 5006 },
            scheduledRuntime: {
                perTurnPermissions: 1,
                instanceId: 'magpie-fail',
                sandboxEnabled: false,
                metadataSynced: false,
                startupError: 'Magpie startup timed out',
                attestationToken: expectedTokenStartupFail,
                controlProof: scheduledTaskControlProof(daemonToken),
            },
        }, 403);
        expect(trackedByPid.get(5006)).toBeUndefined();
    } finally {
        await server.stop();
    }
});

it('fails cleanly with binding-unavailable (never uncertain) across reconnect metadata-sync failure and subsequent queued runs', async () => {
    const token = `test-token-${randomUUID()}`;
    const accountIdentity = randomBytes(32);
    const machineKey = randomBytes(32);
    const sessionKey = randomBytes(32);
    const taskId = randomUUID();
    const sessionId = `sess-bound-${randomUUID()}`;
    const staleDeadPid = 999_999; // ESRCH
    const config = {
        title: 'Bound cron task',
        prompt: 'Check status',
        directory: tmpdir(),
        agent: 'codex' as const,
        permissionMode: 'yolo' as const,
    };
    const encryptedConfig = encodeBase64(encrypt(machineKey, 'dataKey', config));
    const staleServerMetadata: Metadata = {
        path: tmpdir(),
        host: 'mac',
        homeDir: tmpdir(),
        happyHomeDir: tmpdir(),
        happyLibDir: tmpdir(),
        happyToolsDir: tmpdir(),
        hostPid: staleDeadPid,
        flavor: 'codex',
        sandbox: null,
        lifecycleState: 'running',
    };
    const encryptedStaleMetadata = encodeBase64(encrypt(sessionKey, 'dataKey', staleServerMetadata));

    let tracked: TrackedSession | undefined = {
        startedBy: 'persisted',
        pid: 0,
        happySessionId: sessionId,
        happySessionMetadataFromLocalWebhook: staleServerMetadata,
        encryption: {
            encryptionKey: sessionKey,
            encryptionVariant: 'dataKey',
            seq: 5,
            metadataVersion: 3,
            agentStateVersion: 1,
        },
    };

    const makeClaim = (): ScheduledRunClaim => ({
        id: randomUUID(),
        taskId,
        machineId: 'machine-1',
        scheduledAt: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'claimed',
        encryptedConfig,
        newChatEachRun: false,
        bindingVersion: 0,
        notificationPolicy: 'important',
        claimId: randomUUID(),
        sessionId: null,
        turnId: null,
        startedAt: null,
        finishedAt: null,
        reason: null,
        missedUntil: null,
        deadlineAt: Date.now() + 60_000,
        conversationSessionId: sessionId,
        explicitConversationBinding: true,
        reportSequence: 0,
        deliveryAuthorized: true,
    });

    const run1 = makeClaim();
    const run2 = makeClaim();
    const run3 = makeClaim();
    const run4 = makeClaim();
    const run5 = makeClaim();
    const run6 = { ...makeClaim(), bindingVersion: 1 };
    // drainClaims drains until an empty claim response, so separate each wake() wave with [].
    const claimQueue: ScheduledRunClaim[][] = [[run1], [], [run2], [], [run3], [], [run4], [], [run5], [], [run6], []];
    const reports: Array<{ runId: string; report: ScheduledRunReport }> = [];

    const getSpy = vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
        if (url.includes(`/v2/sessions/${encodeURIComponent(sessionId)}`)) {
            return {
                data: {
                    session: {
                        id: sessionId,
                        seq: 5,
                        metadata: encryptedStaleMetadata,
                        metadataVersion: 3,
                        agentState: null,
                        agentStateVersion: 1,
                        active: false,
                    },
                },
            } as any;
        }
        throw new Error(`Unexpected GET ${url}`);
    });
    const postSpy = vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
        if (url.endsWith('/claim')) {
            return { data: { runs: claimQueue.shift() ?? [] } } as any;
        }
        if (url.endsWith('/report')) {
            const match = url.match(/\/runs\/([^/]+)\/report$/);
            const runId = match?.[1] ?? 'unknown';
            reports.push({ runId, report: body });
            return { data: { run: { ...run1, id: runId, status: body.status, reason: body.reason ?? null } } } as any;
        }
        throw new Error(`Unexpected POST ${url}`);
    });

    let grantCalls = 0;
    let resumeCount = 0;
    const journalDir = scheduleJournalDirectory(token, accountIdentity);
    try {
        const runner = createDaemonScheduledTaskRunner({
            token,
            accountIdentity,
            machine: { id: 'machine-1', encryptionKey: machineKey, encryptionVariant: 'dataKey' } as unknown as Machine,
            api: {
                createCodexSessionGrant: vi.fn(async () => {
                    grantCalls++;
                    throw new Error('codex-account-unavailable');
                }),
            } as any,
            spawn: vi.fn(async () => ({ type: 'error' as const, errorMessage: 'unused' })),
            resume: vi.fn(async () => {
                resumeCount++;
                if (resumeCount === 1) {
                    // Run 1: reconnect worker comes up live with process.pid, but its server metadata sync failed (`scheduledRuntime: undefined`).
                    tracked = {
                        ...tracked!,
                        startedBy: 'daemon',
                        pid: process.pid,
                        scheduledRuntime: undefined,
                    };
                    return { type: 'success' as const, sessionId };
                }
                if (resumeCount === 2) {
                    // Run 3: simulate daemon's preventLiveRestart refusal directly.
                    return { type: 'error' as const, errorMessage: 'A scheduled task cannot restart an existing worker.' };
                }
                if (resumeCount === 3) {
                    // Run 4: simulate Magpie startupError returned from daemon awaiter on reconnect failure.
                    return { type: 'error' as const, errorMessage: 'Magpie reconnect metadata sync failed or timed out' };
                }
                // Run 5: simulate Codex preflight startupError returned verbatim from daemon awaiter.
                return { type: 'error' as const, errorMessage: 'Codex app-server is unavailable or unsupported' };
            }),
            find: (id) => (id === sessionId ? tracked : undefined),
            restore: () => {},
        });

        // Run 1: reconnect succeeds, metadataSynced=false -> assertVerifiedLiveWorker throws ScheduledBindingUnavailableError -> terminal failed/binding-unavailable
        await runner.wake();
        // Run 2: live unattested worker already in deps.find -> resumeIfNotAlreadyLive immediately throws ScheduledBindingUnavailableError (no duplicate resume)
        await runner.wake();
        // Run 3: simulate race where deps.find was persisted/cleared, daemon preventLiveRestart refuses -> ALSO maps to terminal failed/binding-unavailable
        tracked = { ...tracked!, startedBy: 'persisted', pid: 0 };
        await runner.wake();
        // Run 4: Magpie reconnect startupError -> ALSO maps to terminal failed/binding-unavailable so queue advances cleanly
        await runner.wake();
        // Run 5: Codex preflight startupError -> ALSO maps to terminal failed/binding-unavailable so queue advances cleanly
        await runner.wake();
        // Run 6: Codex account grant rejection (409/error before resume) -> ALSO maps to terminal failed/binding-unavailable without invoking resume
        tracked = {
            ...tracked!,
            startedBy: 'persisted',
            pid: 0,
            happySessionMetadataFromLocalWebhook: { ...staleServerMetadata, codexAccountProfileId: 'original-account' },
        };
        await runner.wake();

        expect(grantCalls).toBe(1);
        expect(resumeCount).toBe(4);
        const terminalByRun = new Map(reports.map(r => [r.runId, r.report]));
        expect(terminalByRun.get(run1.id)).toMatchObject({ status: 'failed', reason: 'binding-unavailable' });
        expect(terminalByRun.get(run2.id)).toMatchObject({ status: 'failed', reason: 'binding-unavailable' });
        expect(terminalByRun.get(run3.id)).toMatchObject({ status: 'failed', reason: 'binding-unavailable' });
        expect(terminalByRun.get(run4.id)).toMatchObject({ status: 'failed', reason: 'binding-unavailable' });
        expect(terminalByRun.get(run5.id)).toMatchObject({ status: 'failed', reason: 'binding-unavailable' });
        expect(terminalByRun.get(run6.id)).toMatchObject({ status: 'failed', reason: 'binding-unavailable' });
    } finally {
        getSpy.mockRestore();
        postSpy.mockRestore();
        rmSync(journalDir, { recursive: true, force: true });
    }
});

it.each([false, true])('auto-exits new-chat Antigravity and only resumes stopped bindings with a native ID (has ID: %s)', async resumable => {
    const workDir = mkdtempSync(join(tmpdir(), 'happy-agy-work-'));
    const token = `tok-${randomUUID()}`;
    const accountIdentity = randomBytes(32);
    const journalDir = scheduleJournalDirectory(token, accountIdentity);
    const key = new Uint8Array(32).fill(9);
    const machineId = 'machine-agy';
    const taskId = '00000000-0000-4000-8000-000000000777';
    const now = Date.now();
    const runEphemeral: ScheduledRunClaim = {
        id: '00000000-0000-4000-8000-000000000778',
        taskId,
        machineId,
        claimId: '00000000-0000-4000-8000-000000000779',
        deliveryAuthorized: true,
        status: 'claimed',
        encryptedConfig: encodeBase64(encrypt(key, 'legacy', {
            title: 'AGY new chat',
            prompt: 'Summarize changes',
            directory: workDir,
            agent: 'antigravity',
            model: 'gemini-4-neon',
            effort: 'high',
            permissionMode: 'read-only',
        })),
        newChatEachRun: true,
        bindingVersion: 0,
        conversationSessionId: null,
        explicitConversationBinding: false,
        notificationPolicy: 'none',
        scheduledAt: now,
        createdAt: now,
        updatedAt: now,
        sessionId: null,
        turnId: null,
        startedAt: null,
        finishedAt: null,
        reason: null,
        missedUntil: null,
        deadlineAt: now + 60_000,
        reportSequence: 0,
    };
    const stoppedSessionId = 'agy-stopped-session';
    const runStoppedBound: ScheduledRunClaim = {
        ...runEphemeral,
        id: '00000000-0000-4000-8000-000000000780',
        claimId: '00000000-0000-4000-8000-000000000781',
        newChatEachRun: false,
        conversationSessionId: stoppedSessionId,
        explicitConversationBinding: true,
    };
    const spawnedSessionId = 'agy-spawned-session';
    const spawnedMeta: Metadata = {
        path: workDir,
        host: 'test',
        homeDir: workDir,
        happyHomeDir: journalDir,
        happyLibDir: workDir,
        happyToolsDir: workDir,
        hostPid: process.pid,
        flavor: 'antigravity',
    };
    const stoppedMeta = { ...spawnedMeta, hostPid: 999999, machineId,
        ...(resumable ? { antigravitySessionId: randomUUID() } : {}) };
    const deliveries: any[] = [];
    const reports: Array<{ runId: string; report: any }> = [];
    const spawnCalls: any[] = [];
    const resumeSpy = vi.fn();
    const claimQueue: ScheduledRunClaim[][] = [[runEphemeral], [], [runStoppedBound], []];

    const getSpy = vi.spyOn(axios, 'get').mockImplementation(async (url) => {
        if (String(url).includes(spawnedSessionId)) {
            return { data: { session: { id: spawnedSessionId, active: true, seq: 1, metadataVersion: 1, agentStateVersion: 1, metadata: encodeBase64(encrypt(key, 'legacy', spawnedMeta)), agentState: null } } } as any;
        }
        return { data: { session: { id: stoppedSessionId, active: stoppedMeta.hostPid === process.pid, seq: 2, metadataVersion: 1, agentStateVersion: 1, metadata: encodeBase64(encrypt(key, 'legacy', stoppedMeta)), agentState: null } } } as any;
    });
    const postSpy = vi.spyOn(axios, 'post').mockImplementation(async (url, body: any) => {
        if (String(url).endsWith('/claim')) {
            return { data: { runs: claimQueue.shift() ?? [] } } as any;
        }
        if (String(url).endsWith('/deliver')) deliveries.push(decrypt(key, 'legacy', decodeBase64(body.content)));
        if (String(url).includes('/report')) {
            const match = /\/runs\/([^/]+)\/report$/.exec(String(url));
            reports.push({ runId: match![1]!, report: body });
            return { data: { run: { ...runEphemeral, id: match![1]!, status: body.status } } } as any;
        }
        return { data: { ok: true } } as any;
    });

    try {
        const trackedById = new Map<string, any>([
            [stoppedSessionId, {
                startedBy: 'daemon',
                happySessionId: stoppedSessionId,
                pid: 999999,
                happySessionMetadataFromLocalWebhook: stoppedMeta,
                encryption: { encryptionKey: key, encryptionVariant: 'legacy', seq: 2, metadataVersion: 1, agentStateVersion: 1 },
            }],
        ]);
        resumeSpy.mockImplementation(async (id: string) => {
            stoppedMeta.hostPid = process.pid;
            trackedById.set(id, { ...trackedById.get(id), pid: process.pid,
                childProcess: { pid: process.pid, exitCode: null, signalCode: null },
                scheduledRuntime: { perTurnPermissions: 1, instanceId: 'resumed', sandboxEnabled: false } });
            return { type: 'success', sessionId: id };
        });
        const runner = createDaemonScheduledTaskRunner({
            token,
            machine: { id: machineId, encryptionKey: key, encryptionVariant: 'legacy', metadata: null, metadataVersion: 0, daemonState: null, daemonStateVersion: 0 } as any,
            api: {} as any,
            accountIdentity,
            spawn: async (options) => {
                spawnCalls.push(options);
                trackedById.set(spawnedSessionId, {
                    startedBy: 'daemon',
                    happySessionId: spawnedSessionId,
                    pid: process.pid,
                    happySessionMetadataFromLocalWebhook: spawnedMeta,
                    scheduledRuntime: { perTurnPermissions: 1, instanceId: 'agy-inst-1', sandboxEnabled: false, processStartTime: readProcessStartTime(process.pid)! },
                    encryption: { encryptionKey: key, encryptionVariant: 'legacy', seq: 1, metadataVersion: 1, agentStateVersion: 1 },
                });
                return { type: 'success', sessionId: spawnedSessionId };
            },
            resume: resumeSpy,
            find: (id) => trackedById.get(id),
            restore: () => {},
        });

        await runner.wake();
        await runner.wake();

        expect(spawnCalls).toHaveLength(1);
        expect(spawnCalls[0]).toMatchObject({
            agent: 'antigravity',
            directory: workDir,
            scheduledInitialTitle: 'AGY new chat',
            environmentVariables: {
                HAPPY_SCHEDULED_PERMISSION_MODE: 'read-only',
                HAPPY_SCHEDULED_EPHEMERAL_RUN: '1',
            },
        });
        expect(spawnCalls[0].environmentVariables).not.toHaveProperty('HAPPY_SCHEDULED_INITIAL_TITLE');
        if (resumable) {
            expect(resumeSpy).toHaveBeenCalledOnce();
            expect(resumeSpy).toHaveBeenCalledWith(stoppedSessionId, expect.objectContaining({
                preventLiveRestart: true, permissionMode: 'default',
            }));
            expect(deliveries).toHaveLength(2);
            expect(deliveries[1].meta).toMatchObject({ permissionMode: 'read-only',
                scheduledRun: { workerInstanceId: 'resumed', runId: runStoppedBound.id } });
        } else {
            expect(resumeSpy).not.toHaveBeenCalled();
            expect(deliveries).toHaveLength(1);
            expect(reports.some(r => r.runId === runStoppedBound.id && r.report.status === 'failed' && r.report.reason === 'binding-unavailable')).toBe(true);
        }
    } finally {
        getSpy.mockRestore();
        postSpy.mockRestore();
        rmSync(journalDir, { recursive: true, force: true });
        rmSync(workDir, { recursive: true, force: true });
    }
});

it('retries a transient 409 conversation-changed metadataVersion bump on an explicitly-bound active Bot session and preserves clean displayText for silentWhenNoop', async () => {
    const token = `test-token-${randomUUID()}`;
    const accountIdentity = randomBytes(32);
    const machineKey = randomBytes(32);
    const sessionKey = randomBytes(32);
    const taskId = randomUUID();
    const sessionId = `sess-bot-active-${randomUUID()}`;
    const workDir = mkdtempSync(join(tmpdir(), 'paws-sched-409-work-'));
    const journalDir = scheduleJournalDirectory(token, accountIdentity);
    const config = {
        title: '每日巡检',
        prompt: '检查状态，无事静默。',
        directory: workDir,
        agent: 'antigravity' as const,
        permissionMode: 'read-only' as const,
        silentWhenNoop: true,
    };
    const encryptedConfig = encodeBase64(encrypt(machineKey, 'dataKey', config));
    const liveMeta: Metadata = {
        path: workDir,
        host: 'mac',
        homeDir: tmpdir(),
        happyHomeDir: tmpdir(),
        happyLibDir: tmpdir(),
        happyToolsDir: tmpdir(),
        hostPid: process.pid,
        flavor: 'antigravity',
        sandbox: null,
        lifecycleState: 'running',
    };
    const encryptedMeta = encodeBase64(encrypt(sessionKey, 'dataKey', liveMeta));
    const liveChild = { pid: process.pid, exitCode: null, signalCode: null } as unknown as ChildProcess;
    const tracked: TrackedSession = {
        startedBy: 'daemon',
        pid: process.pid,
        childProcess: liveChild,
        happySessionId: sessionId,
        happySessionMetadataFromLocalWebhook: liveMeta,
        scheduledRuntime: { perTurnPermissions: 1, instanceId: 'inst-active-1', sandboxEnabled: false, processStartTime: readProcessStartTime(process.pid)! },
        encryption: { encryptionKey: sessionKey, encryptionVariant: 'dataKey', seq: 10, metadataVersion: 5, agentStateVersion: 1 },
    };
    let currentMetaVersion = 5;
    let deliverAttempts = 0;
    const deliveredPayloads: any[] = [];
    const claim: ScheduledRunClaim = {
        id: randomUUID(),
        taskId,
        machineId: 'machine-1',
        scheduledAt: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'claimed',
        encryptedConfig,
        newChatEachRun: false,
        bindingVersion: 0,
        notificationPolicy: 'important',
        claimId: randomUUID(),
        sessionId: null,
        turnId: null,
        startedAt: null,
        finishedAt: null,
        reason: null,
        missedUntil: null,
        deadlineAt: Date.now() + 60_000,
        conversationSessionId: sessionId,
        explicitConversationBinding: true,
        reportSequence: 0,
        deliveryAuthorized: true,
    };
    const claims: ScheduledRunClaim[][] = [[claim], []];

    const getSpy = vi.spyOn(axios, 'get').mockImplementation(async () => ({
        data: {
            session: {
                id: sessionId,
                active: true,
                seq: 10,
                metadataVersion: currentMetaVersion,
                agentStateVersion: 1,
                metadata: encryptedMeta,
                agentState: null,
            },
        },
    }) as any);
    const postSpy = vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
        if (url.includes('/claim')) return { data: { runs: claims.shift() ?? [] } } as any;
        if (url.includes('/report')) return { data: { run: { ...claim, status: body.status } } } as any;
        if (url.includes('/deliver')) {
            deliverAttempts += 1;
            if (deliverAttempts === 1) {
                currentMetaVersion = 6;
                const err: any = new Error('conflict');
                err.response = { status: 409, data: { error: 'conversation-changed' } };
                throw err;
            }
            expect(body.expectedMetadataVersion).toBe(6);
            deliveredPayloads.push(decrypt(sessionKey, 'dataKey', decodeBase64(body.content)));
            return { data: { ok: true } } as any;
        }
        throw new Error(`Unexpected POST ${url}`);
    });

    try {
        const runner = createDaemonScheduledTaskRunner({
            token,
            machine: { id: 'machine-1', encryptionKey: machineKey, encryptionVariant: 'dataKey' } as unknown as Machine,
            api: {} as any,
            accountIdentity,
            spawn: vi.fn(),
            resume: vi.fn(),
            find: id => (id === sessionId ? tracked : undefined),
            restore: () => {},
        });
        await runner.wake();
        expect(deliverAttempts).toBe(2);
        expect(deliveredPayloads).toHaveLength(1);
        expect(deliveredPayloads[0].content.text).toContain('[PAWS_SILENT_NOOP]');
        // User-facing displayText must omit the internal [Silent-noop mode] prompt note.
        expect(deliveredPayloads[0].meta.displayText).toBe('每日巡检\n\n检查状态，无事静默。');
        expect(deliveredPayloads[0].meta.displayText).not.toContain('[PAWS_SILENT_NOOP]');
    } finally {
        getSpy.mockRestore();
        postSpy.mockRestore();
        rmSync(journalDir, { recursive: true, force: true });
        rmSync(workDir, { recursive: true, force: true });
    }
});
