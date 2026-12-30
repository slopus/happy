import { timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { Metadata } from '@/api/types';
import type { ScheduledWorkerRuntimeClaim, SessionEncryptionData, TrackedSession } from '@/daemon/types';
import { scheduledTaskControlProof } from './mcpControlHandler';
import { SCHEDULED_INITIAL_TITLE_ENV } from './permissions';
import { readProcessStartTime, scheduledWorkerPresence } from './workerPresence';

export const SCHEDULED_ATTESTATION_ENV = 'HAPPY_SCHEDULED_ATTESTATION_TOKEN';
export const SESSION_CONTROL_SECRET_ENV = 'HAPPY_DAEMON_CONTROL_SECRET';
const DAEMON_INITIAL_CWD = process.cwd();

export const UNTRUSTED_PROCESS_INJECTION_ENV_KEYS = [
    'NODE_OPTIONS',
    'NODE_PATH',
    'NODE_EXTRA_CA_CERTS',
    'NODE_REPL_EXTERNAL_MODULE',
    'NODE_REDIRECT_WARNINGS',
    'LD_PRELOAD',
    'LD_LIBRARY_PATH',
    'LD_AUDIT',
    'LD_TRACE_LOADED_OBJECTS',
    'DYLD_INSERT_LIBRARIES',
    'DYLD_LIBRARY_PATH',
    'DYLD_FRAMEWORK_PATH',
    'DYLD_FALLBACK_LIBRARY_PATH',
    'BASH_ENV',
    'ENV',
    'ZDOTDIR',
    'PYTHONSTARTUP',
    'HAPPY_LAUNCH_ENV_FILE',
    SCHEDULED_ATTESTATION_ENV,
    SESSION_CONTROL_SECRET_ENV,
    SCHEDULED_INITIAL_TITLE_ENV,
] as const;

const UNTRUSTED_PROCESS_INJECTION_ENV_RE = /^(NODE_|LD_|DYLD_|GLIBC_|GCONV_|MALLOC_|BASH_ENV$|ENV$|ZDOTDIR$|PYTHONSTARTUP$|HAPPY_LAUNCH_ENV_FILE$|HAPPY_SCHEDULED_ATTESTATION_TOKEN$|HAPPY_DAEMON_CONTROL_SECRET$|HAPPY_SCHEDULED_INITIAL_TITLE$|HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY$)/i;
const CALLER_RESERVED_SPAWN_ENV_RE = /^(NODE_|LD_|DYLD_|GLIBC_|GCONV_|MALLOC_|BASH_ENV$|ENV$|ZDOTDIR$|PYTHONSTARTUP$|HAPPY_LAUNCH_ENV_FILE$|HAPPY_SCHEDULED_ATTESTATION_TOKEN$|HAPPY_DAEMON_CONTROL_SECRET$|HAPPY_SCHEDULED_INITIAL_TITLE$|HAPPY_CODEX_SKIP_HOST_SKILL_DISCOVERY$|HAPPY_RECONNECT_)/i;

/** Returns true when caller-supplied spawn env vars could inject code, hijack startup, or forge internal daemon reconnect identity. */
export function hasUntrustedProcessInjectionEnv(env?: Record<string, string | undefined>): boolean {
    if (!env) return false;
    return Object.keys(env).some(key => CALLER_RESERVED_SPAWN_ENV_RE.test(key));
}

/**
 * Remove process-injection / attestation env vars from any launch environment before spawning a worker.
 * Preserves the daemon's own trusted `NODE_EXTRA_CA_CERTS` (resolved to an absolute path from the daemon's
 * startup working directory so project-directory workers never lose or misresolve a relative CA path).
 */
export function stripUntrustedProcessInjectionEnv(
    env: Record<string, string | undefined>,
    trustedDaemonEnv?: NodeJS.ProcessEnv,
    daemonCwd: string = DAEMON_INITIAL_CWD,
): void {
    for (const key of Object.keys(env)) {
        if (UNTRUSTED_PROCESS_INJECTION_ENV_RE.test(key)) {
            delete env[key];
        }
    }
    const trustedCa = trustedDaemonEnv?.NODE_EXTRA_CA_CERTS;
    if (typeof trustedCa === 'string' && trustedCa.trim().length > 0) {
        env.NODE_EXTRA_CA_CERTS = resolve(daemonCwd, trustedCa.trim());
    }
}

export const ScheduledRuntimeIpcSchema = z.object({
    perTurnPermissions: z.literal(1),
    instanceId: z.string().min(1).max(128),
    sandboxEnabled: z.boolean(),
    metadataSynced: z.boolean().optional(),
    startupError: z.string().trim().min(1).max(500).optional(),
    attestationToken: z.string().min(32).max(256).optional(),
    controlProof: z.string().min(32).max(256).optional(),
}).strict();

export type ScheduledRuntimeIpcPayload = z.infer<typeof ScheduledRuntimeIpcSchema>;

function timingSafeStringEqual(left: string, right: string): boolean {
    const a = Buffer.from(left, 'utf8');
    const b = Buffer.from(right, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Cryptographically verify the sender of /session-started before recording daemon-memory-only
 * scheduled runtime capabilities. Only consumes a daemon child's one-time token on valid match
 * so unauthenticated spoof attempts cannot burn a live child's pending token.
 *
 * When a genuine daemon child authenticates with its one-time token but reports `metadataSynced === false`
 * (e.g. server returned an error ACK during reconnect), `authenticated` is true so startup registration
 * completes immediately without a 90s timeout, while `claim` stays undefined so scheduled delivery fails closed.
 */
export function verifyScheduledRuntimeAttestation(params: {
    existingSession?: TrackedSession;
    pid: number;
    daemonToken: string;
    scheduledRuntime?: ScheduledRuntimeIpcPayload;
    probeStartTime?: (pid: number) => string | null;
}): { authenticated: boolean; claim?: ScheduledWorkerRuntimeClaim } {
    const { existingSession, pid, daemonToken, scheduledRuntime } = params;
    const probeStartTime = params.probeStartTime ?? readProcessStartTime;

    if (existingSession && existingSession.startedBy === 'daemon') {
        const expected = existingSession.expectedAttestationToken;
        if (!expected || !scheduledRuntime?.attestationToken) {
            return { authenticated: false };
        }
        if (!timingSafeStringEqual(scheduledRuntime.attestationToken, expected)) {
            return { authenticated: false };
        }
        // Consume one-time token strictly on valid match.
        existingSession.expectedAttestationToken = undefined;
        if (scheduledRuntime.startupError || scheduledRuntime.metadataSynced === false) {
            return { authenticated: true, claim: undefined };
        }
        const processStartTime = probeStartTime(pid);
        // Daemon sessions without a ChildProcess handle (e.g. tmux panes) require an OS start-time baseline
        // so subsequent owner/PID-reuse checks never fail open on an empty baseline.
        if (!existingSession.childProcess && !processStartTime) {
            return { authenticated: true, claim: undefined };
        }
        return {
            authenticated: true,
            claim: {
                perTurnPermissions: 1,
                instanceId: scheduledRuntime.instanceId,
                sandboxEnabled: scheduledRuntime.sandboxEnabled,
                processStartTime,
            },
        };
    }

    // `startupError` is strictly for daemon-spawned children notifying their spawn awaiter; never register
    // a failed daemon child as an external session if an HTTP retry arrives after the tracked child was cleared.
    if (scheduledRuntime?.startupError) {
        return { authenticated: false };
    }
    if (!scheduledRuntime?.controlProof || !daemonToken) {
        return { authenticated: false };
    }
    const expectedProof = scheduledTaskControlProof(daemonToken);
    if (!timingSafeStringEqual(scheduledRuntime.controlProof, expectedProof)) {
        return { authenticated: false };
    }
    if (scheduledRuntime.metadataSynced === false) {
        return { authenticated: true, claim: undefined };
    }
    const processStartTime = probeStartTime(pid);
    if (!processStartTime) {
        // Allow authenticated external sessions (e.g. native Windows without POSIX `ps`, or transient `ps` failure)
        // to complete normal registration while leaving scheduledRuntime undefined (fail closed for scheduled delivery).
        return { authenticated: true, claim: undefined };
    }
    return {
        authenticated: true,
        claim: {
            perTurnPermissions: 1,
            instanceId: scheduledRuntime.instanceId,
            sandboxEnabled: scheduledRuntime.sandboxEnabled,
            processStartTime,
        },
    };
}

/** Fail closed on `ps` failure/timeout: treat a verified worker as alive unless proven exited or PID-reused. */
function isStartTimeBaselineAliveOrUnknown(
    trackedPid: number,
    recordedStartTime: string | null | undefined,
    probeStartTime: (pid: number) => string | null,
    probePresence: (pid: number) => 'running' | 'stopped' | 'unknown',
): boolean {
    if (recordedStartTime) {
        const currentStart = probeStartTime(trackedPid);
        if (currentStart !== null) {
            return currentStart === recordedStartTime;
        }
        // `ps` failed or timed out: only consider the worker gone if OS explicitly reports ESRCH ('stopped').
        return probePresence(trackedPid) !== 'stopped';
    }
    return probePresence(trackedPid) !== 'stopped';
}

function isProtectedLiveSessionOwner(
    trackedPid: number,
    tracked: TrackedSession,
    probeStartTime: (pid: number) => string | null,
    probePresence: (pid: number) => 'running' | 'stopped' | 'unknown',
): boolean {
    if (tracked.startedBy === 'daemon') {
        if (tracked.childProcess) {
            return tracked.childProcess.exitCode === null && tracked.childProcess.signalCode === null && tracked.childProcess.pid === trackedPid;
        }
        return isStartTimeBaselineAliveOrUnknown(trackedPid, tracked.scheduledRuntime?.processStartTime, probeStartTime, probePresence);
    }
    if (tracked.scheduledRuntime) {
        return isStartTimeBaselineAliveOrUnknown(trackedPid, tracked.scheduledRuntime.processStartTime, probeStartTime, probePresence);
    }
    if (tracked.verifiedOwner) {
        return isStartTimeBaselineAliveOrUnknown(trackedPid, tracked.verifiedOwner.processStartTime, probeStartTime, probePresence);
    }
    return false;
}

/**
 * Production /session-started state transition for pidToTrackedSession.
 * Enforces strict positive integer PIDs, daemon handover authorization (`expectedSessionId`),
 * and prevents unauthenticated/spoofed /session-started probes from burning pending daemon tokens,
 * preempting persisted post-restart sessions, or overwriting/evicting any live verified session owner.
 */
export function applySessionStartedWebhook(params: {
    pidToTrackedSession: Map<number, TrackedSession>;
    persistedSessions?: ReadonlyMap<string, TrackedSession>;
    sessionId: string;
    sessionMetadata: Metadata;
    encryption?: SessionEncryptionData;
    scheduledRuntime?: ScheduledRuntimeIpcPayload;
    daemonToken: string;
    probeStartTime?: (pid: number) => string | null;
    probePresence?: (pid: number) => 'running' | 'stopped' | 'unknown';
}): { accepted: boolean; authenticated?: boolean; trackedSession?: TrackedSession; isDaemonSpawned: boolean } {
    const { pidToTrackedSession, persistedSessions, sessionId, sessionMetadata, encryption, scheduledRuntime, daemonToken } = params;
    const probeStartTime = params.probeStartTime ?? readProcessStartTime;
    const probePresence = params.probePresence ?? scheduledWorkerPresence;
    const pid = sessionMetadata.hostPid;
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
        return { accepted: false, isDaemonSpawned: false };
    }
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) {
        return { accepted: false, isDaemonSpawned: false };
    }

    const hasOtherProtectedLiveOwner = (): boolean => {
        for (const [trackedPid, tracked] of pidToTrackedSession.entries()) {
            if (trackedPid !== pid && tracked.happySessionId === sessionId
                && isProtectedLiveSessionOwner(trackedPid, tracked, probeStartTime, probePresence)) {
                return true;
            }
        }
        return false;
    };

    const hasLiveOrUnverifiedPersistedOwner = (): boolean => {
        const persisted = persistedSessions?.get(sessionId);
        if (!persisted) return false;
        const persistedPid = persisted.happySessionMetadataFromLocalWebhook?.hostPid;
        if (typeof persistedPid !== 'number' || !Number.isSafeInteger(persistedPid) || persistedPid <= 0) {
            return true;
        }
        return probePresence(persistedPid) !== 'stopped';
    };

    const isPidReservedByPersistedOwner = (): boolean => {
        if (!persistedSessions) return false;
        for (const [persistedId, persisted] of persistedSessions.entries()) {
            if (persistedId === sessionId) continue;
            const persistedPid = persisted.happySessionMetadataFromLocalWebhook?.hostPid;
            if (persistedPid === pid && probePresence(persistedPid) !== 'stopped') {
                return true;
            }
        }
        return false;
    };

    const existingSession = pidToTrackedSession.get(pid);

    // Verify daemon handover authorization BEFORE consuming a daemon child's one-time attestation token.
    if (existingSession && existingSession.startedBy === 'daemon') {
        if (existingSession.expectedSessionId) {
            if (existingSession.expectedSessionId !== sessionId) {
                return { accepted: false, trackedSession: existingSession, isDaemonSpawned: true };
            }
        } else {
            // Fresh daemon spawn (not an authorized reconnect): never allow it to take over an existing
            // live protected session or a persisted pre-restart session.
            if (hasOtherProtectedLiveOwner() || persistedSessions?.has(sessionId)) {
                return { accepted: false, trackedSession: existingSession, isDaemonSpawned: true };
            }
        }
    }

    const { authenticated, claim: liveScheduledRuntime } = verifyScheduledRuntimeAttestation({
        existingSession,
        pid,
        daemonToken,
        scheduledRuntime,
        probeStartTime,
    });

    if (existingSession && existingSession.startedBy === 'daemon') {
        // Reject failed attestation attempts AND unauthenticated calls against any daemon child
        // expecting a one-time attestation token or already registered, without burning its pending token.
        if (scheduledRuntime && !authenticated) {
            return { accepted: false, trackedSession: existingSession, isDaemonSpawned: true };
        }
        if ((existingSession.expectedAttestationToken || existingSession.happySessionId) && !authenticated) {
            return { accepted: false, trackedSession: existingSession, isDaemonSpawned: true };
        }
        // Unauthenticated non-attested daemon children (e.g. non-Claude/Codex agents) must never duplicate or evict
        // an already-live verified owner or a live/unverified post-restart persisted session.
        if (!authenticated && (hasOtherProtectedLiveOwner() || hasLiveOrUnverifiedPersistedOwner())) {
            return { accepted: false, trackedSession: existingSession, isDaemonSpawned: true };
        }
        for (const [trackedPid, tracked] of pidToTrackedSession.entries()) {
            if (trackedPid !== pid && tracked.happySessionId === sessionId && tracked.startedBy !== 'daemon') {
                if (!authenticated && isProtectedLiveSessionOwner(trackedPid, tracked, probeStartTime, probePresence)) {
                    continue;
                }
                pidToTrackedSession.delete(trackedPid);
            }
        }
        existingSession.happySessionId = sessionId;
        existingSession.happySessionMetadataFromLocalWebhook = sessionMetadata;
        existingSession.encryption = encryption;
        existingSession.scheduledRuntime = liveScheduledRuntime;
        return { accepted: true, authenticated, trackedSession: existingSession, isDaemonSpawned: true };
    }

    // Reject spoofed scheduledRuntime claims on external PIDs. Because external `controlProof` is account-level
    // (not session-bound), NEVER let ANY external caller — even with a valid account-level controlProof —
    // overwrite a live protected owner on the same PID (preventing same-PID/same-session key replacement),
    // nor cross-PID evict, duplicate, or preempt a still-live (or unprovably-dead) protected/persisted owner.
    if (scheduledRuntime && !authenticated) {
        return { accepted: false, trackedSession: existingSession, isDaemonSpawned: false };
    }
    if (existingSession && isProtectedLiveSessionOwner(pid, existingSession, probeStartTime, probePresence)) {
        return { accepted: false, trackedSession: existingSession, isDaemonSpawned: false };
    }
    if (hasOtherProtectedLiveOwner() || hasLiveOrUnverifiedPersistedOwner() || isPidReservedByPersistedOwner()) {
        return { accepted: false, trackedSession: existingSession, isDaemonSpawned: false };
    }

    for (const [trackedPid, tracked] of pidToTrackedSession.entries()) {
        if (trackedPid !== pid && tracked.happySessionId === sessionId && tracked.startedBy !== 'daemon') {
            pidToTrackedSession.delete(trackedPid);
        }
    }
    const trackedSession: TrackedSession = {
        startedBy: 'happy directly - likely by user from terminal',
        happySessionId: sessionId,
        happySessionMetadataFromLocalWebhook: sessionMetadata,
        encryption,
        scheduledRuntime: liveScheduledRuntime,
        ...(authenticated ? { verifiedOwner: { processStartTime: liveScheduledRuntime?.processStartTime ?? null } } : {}),
        pid,
    };
    pidToTrackedSession.set(pid, trackedSession);
    return { accepted: true, authenticated, trackedSession, isDaemonSpawned: false };
}
