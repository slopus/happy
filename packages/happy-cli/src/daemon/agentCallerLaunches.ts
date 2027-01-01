/** Daemon-vouched caller bindings for hosts this daemon launched (Desktop P0a §4.4 step 1-2).
 * The host contributes only its actual runtimeId and public key, authenticated by a one-time launch
 * capability on a private pipe. Scope, depth and identity come from the daemon's own launch state,
 * never from the report, the requested/provider env or a workspace ledger. */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import type { ChildProcess, StdioOptions } from 'node:child_process';
import type { Writable } from 'node:stream';
import { z } from 'zod';
import { OwnershipCallerBindingSchema, ownershipId } from '@slopus/happy-wire';
import type { TrackedSession } from './types';
import { readTrustedStudioOrigin } from './setupTokenBindingProof';
import { DAEMON_AGENT_GRANT_STATE_ENV } from './sessionEnv';
import type { AgentCallerBindingStore } from './agentCallerBindingStore';

type Caller = z.infer<typeof OwnershipCallerBindingSchema>;
type Identity = { machineId: string; happyAccountId: string; epoch: string };
export interface OwnerContactTrust {
    issuer: string; audience: string; publicKeys: Record<string, string>;
    /** The daemon's trusted Studio origin; the only lookup destination a host may use. */
    lookupOrigin: string;
}
const key32 = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const reportSchema = z.object({ sessionId: ownershipId, runtimeId: ownershipId, hostPid: z.number().int().positive(),
    callerPublicKey: key32, capability: key32 }).strict();
/** Names the inherited pipe that carries the launch capability; the value is only a descriptor number. */
export const OWNER_CONTACT_FD = 'HAPPY_OWNER_CONTACT_FD';
/** Rollout switch of the daemon and host. Default ON since rollout stage 0 (Windows: opt-in); '0' turns it off. It never supplies source, owner or scope. */
export const OWNER_CONTACT_SWITCH = 'HAPPY_OWNER_CONTACT_V1';
/** On unless this machine opted out: the daemon only vouches for its own launches and grants no authority by itself,
 * while an env-only opt-in was lost on every manual or update restart (2026-12-05 real-device test). Windows stays opt-in
 * ('1') until its launcher's owner-contact pipe (native()) is accepted on a real PC (Desktop specs/windows-owner-contact-pipe). '0' is env-only, so it holds
 * only while the daemon is started from an environment that sets it. */
export function ownerContactSwitchOn(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): boolean {
    const value = env[OWNER_CONTACT_SWITCH];
    return value === '1' || value !== '0' && platform !== 'win32';
}
/** A binding an earlier daemon run issued that this run cannot vouch for again; named so the user learns why (Desktop #3924). */
export const CALLER_LOST_ON_RESTART = 'caller-lost-on-restart';
/** The host's reading of a `/caller-binding/current` answer: true only when vouched for; any other reply is false. */
export function callerBindingCurrentAnswer(result: unknown): boolean | typeof CALLER_LOST_ON_RESTART {
    const answer = result as { current?: unknown; reason?: unknown } | null | undefined;
    return answer?.current === true || (answer?.current === false && answer.reason === CALLER_LOST_ON_RESTART ? CALLER_LOST_ON_RESTART : false);
}

/** The daemon's existing ownership trust (as ownedSpawnRuntime verifies proofs) and its trusted Studio origin. */
export function readOwnerContactTrust(env: Record<string, string | undefined>, happyOrigin: string): OwnerContactTrust | null {
    const lookupOrigin = readTrustedStudioOrigin(env), issuer = env.HAPPY_SESSION_OWNERSHIP_ISSUER;
    if (env.HAPPY_SESSION_OWNERSHIP_ENABLED !== '1' || !issuer || env.HAPPY_SESSION_OWNERSHIP_AUDIENCE !== happyOrigin || !lookupOrigin) return null;
    try {
        const publicKeys = z.record(z.string(), z.string()).parse(JSON.parse(env.HAPPY_SESSION_OWNERSHIP_PUBLIC_KEYS ?? ''));
        return { issuer, audience: happyOrigin, publicKeys, lookupOrigin };
    } catch { return null; }
}

/** An owned child's lineage, fixed by the daemon from its owned-spawn journal before the launch (T1c-b2 H3).
 * 'unknown' marks an owned session whose lineage could not be read: it gets no binding, never depth 0. */
export type OwnedLaunchLineage = { sessionId: string; scope: string; depth: number; parentCallerPublicKey?: string };

const sameIdentity = (current: Identity | null, issued: Identity) => current?.epoch === issued.epoch
    && current.machineId === issued.machineId && current.happyAccountId === issued.happyAccountId;

export function createAgentCallerLaunches(deps: {
    /** Rollout switch (HAPPY_OWNER_CONTACT_V1, ownerContactSwitchOn). Enabling grants no authority by itself. */
    enabled: boolean;
    identity(): Promise<Identity | null>;
    trust(): OwnerContactTrust | null;
    /** The daemon's own launch record for a host process (pidToTrackedSession). */
    trackedByPid(pid: number): TrackedSession | undefined;
    live(session: TrackedSession): boolean;
    realpath?(path: string): string;
    /** Bindings kept across a restart (Desktop #3924). Absent: a restart forgets every binding. */
    store?: AgentCallerBindingStore;
    /** OS start time of a process (getProcessStartedAt); undefined cannot tell the host from a process reusing its pid. */
    processStartedAt?(pid: number): number | undefined | Promise<number | undefined>;
}) {
    type Bound = { pid: number; caller: Caller; identity: Identity; processStartedAt?: number; restored?: true };
    const bound = new Map<string, Bound>();
    /** Every binding this daemon run issued. Only a reason label: an id outside it was issued before a restart. */
    const issuedIds = new Set<string>();
    /** A restart vouches again only for the very host process a binding was issued to (same pid and start time);
     * vouched() and current() still require its live daemon launch of the same session under the same identity. */
    /** A live daemon launch of this session; unconfirmed also accepts one still waiting for its session-started webhook. */
    function running(pid: number, sessionId: string, confirmed: boolean) {
        try { launch(sessionId, pid, confirmed); return true; } catch { return false; }
    }
    const restored = (async () => {
        if (!deps.enabled || !deps.store || !deps.processStartedAt) return;
        for (const record of await deps.store.load()) {
            // Only a launch the daemon already recovered as running is worth a `ps` (run.ts recovers them first).
            if (bound.has(record.caller.sessionId) || !running(record.pid, record.caller.sessionId, true)
                || await deps.processStartedAt(record.pid) !== record.processStartedAt) continue;
            bound.set(record.caller.sessionId, { pid: record.pid, caller: record.caller, identity: record.identity,
                processStartedAt: record.processStartedAt, restored: true });
        }
    })().catch(() => undefined);
    let saving: Promise<void> = Promise.resolve();
    /** Records the bindings of running launches whose host it can recognise again; a failed write only loses them on the next restart. */
    function persist(): Promise<void> {
        const store = deps.store;
        if (!store) return saving;
        const records = [...bound.values()].flatMap(entry => entry.processStartedAt === undefined || !running(entry.pid, entry.caller.sessionId, false) ? []
            : [{ pid: entry.pid, processStartedAt: entry.processStartedAt, caller: entry.caller, identity: entry.identity }]);
        saving = saving.then(() => store.save(records)).catch(() => undefined);
        return saving;
    }
    function revoke(sessionId: string) { bound.delete(sessionId); void persist(); }
    /** The identity epoch is the daemon's own pid, so a restored binding carries the earlier run's. It takes this run's
     * once machine and account match, and from then on is held to it like any binding this run issued. */
    function sameOwner(entry: Bound, identity: Identity | null) {
        if (!entry.restored) return sameIdentity(identity, entry.identity);
        if (identity?.machineId !== entry.identity.machineId || identity.happyAccountId !== entry.identity.happyAccountId) return false;
        entry.identity = identity; delete entry.restored;
        return true;
    }
    /** In memory only: a daemon restart forgets them, so a recovered host gets no new binding. */
    const launches = new Map<number, { capability: Buffer; cwd: string; depth: number | null; owned?: OwnedLaunchLineage }>();
    const realpath = deps.realpath ?? realpathSync;
    /** Before the session-started webhook the launch may not know its session yet; it must never name another one. */
    function launch(sessionId: string, pid: number, confirmed: boolean) {
        const session = deps.trackedByPid(pid);
        if (!session || session.startedBy !== 'daemon' || session.pid !== pid || !deps.live(session)
            || (confirmed || session.happySessionId !== undefined ? session.happySessionId !== sessionId : false)) throw new Error('caller-not-running');
        return session;
    }
    function unique(report: z.infer<typeof reportSchema>, owned?: OwnedLaunchLineage) {
        if (report.callerPublicKey === owned?.parentCallerPublicKey
            || [...bound.values()].some(entry => entry.caller.callerPublicKey === report.callerPublicKey)) throw new Error('caller-key-reused');
        // One live host per session: a second start of the same session gets no binding.
        const prior = bound.get(report.sessionId), priorLaunch = prior && deps.trackedByPid(prior.pid);
        if (prior && prior.pid !== report.hostPid && priorLaunch?.pid === prior.pid && priorLaunch.startedBy === 'daemon'
            && deps.live(priorLaunch)) throw new Error('caller-duplicate-launch');
    }
    /** The binding the daemon still vouches for: a confirmed live launch under the identity it was issued to. */
    async function vouched(sessionId: string): Promise<Caller> {
        await restored;
        const entry = bound.get(sessionId);
        if (!deps.enabled || !entry) throw new Error('caller-unavailable');
        // Main may ask before the session-started webhook; that is pending, not a stale launch.
        const pending = deps.trackedByPid(entry.pid);
        if (pending?.pid === entry.pid && pending.happySessionId === undefined && deps.live(pending)) throw new Error('caller-pending');
        try { launch(sessionId, entry.pid, true); } catch (error) { revoke(sessionId); throw error; }
        const identity = await deps.identity().catch(() => null);
        if (bound.get(sessionId) !== entry) throw new Error('caller-changed');
        if (!sameOwner(entry, identity)) { revoke(sessionId); throw new Error('identity-changed'); }
        return { ...entry.caller };
    }
    return {
        /** At spawn: one capability per launch, written once to an extra stdio pipe the host closes before its provider starts. */
        prepareLaunch(input: { cwd: string; agentEnvironment?: TrackedSession['agentEnvironment']; owned?: OwnedLaunchLineage | 'unknown' | null }) {
            if (!deps.enabled) return null;
            const capability = randomBytes(32);
            const owned = input.owned && input.owned !== 'unknown' ? input.owned : undefined;
            // An agent grant's scope and depth come from the spawn request; the daemon has no lineage for them.
            // An owned child's come from the daemon's own journal, so they replace both (H3).
            // Only a daemon-seeded root retains the original top-level launch provenance across resume.
            const requestedGrant = input.agentEnvironment?.SAYCODE_AGENT_ENV === '1'
                && input.agentEnvironment[DAEMON_AGENT_GRANT_STATE_ENV] !== 'root';
            const depth = owned ? owned.depth : input.owned === 'unknown' || requestedGrant ? null : 0;
            /** Keeps the capability for the host pid it was handed to; the returned forget ends it with that process. */
            const remember = (pid: number) => {
                launches.set(pid, { capability, cwd: owned?.scope ?? input.cwd, depth, ...(owned ? { owned } : {}) });
                return () => { if (launches.get(pid)?.capability === capability) launches.delete(pid); };
            };
            let index = -1;
            return {
                stdio(base: StdioOptions) {
                    const list = Array.isArray(base) ? [...base] : [base, base, base];
                    while (list.length < 3) list.push('ignore');
                    index = list.length; list.push('pipe');
                    return { stdio: list, environment: { [OWNER_CONTACT_FD]: String(index) } };
                },
                attach(child: ChildProcess) {
                    const pipe = child.stdio[index] as Writable | null | undefined, pid = child.pid;
                    if (!pid || index < 3 || !pipe) return;
                    const forget = remember(pid);
                    child.once('exit', forget); child.once('error', forget); pipe.on('error', forget);
                    pipe.end(JSON.stringify({ capability: capability.toString('base64url') }));
                },
                /** The Windows launcher instead: it gets the frame on its private stdin and hands the root an anonymous
                 * pipe as CRT fd 3 (specs/windows-owner-contact-pipe). Bind only a root it reported that pipe for. */
                native() {
                    return {
                        environment: { [OWNER_CONTACT_FD]: '3' },
                        frame: JSON.stringify({ capability: capability.toString('base64url') }),
                        bind(pid: number, exited: Promise<unknown>) { const forget = remember(pid); void exited.then(forget, forget); },
                    };
                },
            };
        },
        /** Host bootstrap before provider start. The capability is single-use and bound to its launch pid. */
        async issue(raw: unknown): Promise<{ caller: Caller; trust: OwnerContactTrust }> {
            if (!deps.enabled) throw new Error('owner-contact-disabled');
            await restored;
            const report = reportSchema.parse(raw);
            const record = launches.get(report.hostPid), offered = Buffer.from(report.capability, 'base64url');
            if (!record || offered.length !== record.capability.length || !timingSafeEqual(offered, record.capability)) throw new Error('caller-capability-invalid');
            launches.delete(report.hostPid);
            const trust = deps.trust();
            if (!trust) throw new Error('owner-contact-unconfigured');
            launch(report.sessionId, report.hostPid, false);
            if (record.depth === null) throw new Error('caller-lineage-unknown');
            // An owned child binds only itself, with its own key: never its parent's session or contact key.
            if (record.owned && report.sessionId !== record.owned.sessionId) throw new Error('caller-not-running');
            unique(report, record.owned);
            // Read before the identity and the checks below: the launch may end while `ps` runs.
            const processStartedAt = await deps.processStartedAt?.(report.hostPid);
            const identity = await deps.identity();
            if (!identity) throw new Error('identity-unknown');
            launch(report.sessionId, report.hostPid, false);
            unique(report, record.owned);
            const caller = OwnershipCallerBindingSchema.parse({ callerBindingId: randomUUID(), sessionId: report.sessionId,
                runtimeId: report.runtimeId, machineId: identity.machineId, happyAccountId: identity.happyAccountId,
                scope: realpath(record.cwd), depth: record.depth, hostEpoch: randomUUID(), callerPublicKey: report.callerPublicKey });
            bound.set(report.sessionId, { pid: report.hostPid, caller, identity, ...(processStartedAt === undefined ? {} : { processStartedAt }) });
            issuedIds.add(caller.callerBindingId);
            await persist();
            return { caller: { ...caller }, trust };
        },
        /** Lets a host check, before each signature and reply, that the daemon still vouches for its binding.
         * Same fences as query(): an ended launch or a changed/unknown identity revokes the binding. */
        async current(raw: unknown): Promise<{ current: boolean; reason?: typeof CALLER_LOST_ON_RESTART }> {
            const input = z.object({ sessionId: ownershipId, callerBindingId: ownershipId }).strict().parse(raw);
            if (!deps.enabled) return { current: false };
            await restored;
            const entry = bound.get(input.sessionId);
            // Not vouched for (again); the reason only tells the host why (Desktop #3924).
            const refused = (): { current: false; reason?: typeof CALLER_LOST_ON_RESTART } =>
                issuedIds.has(input.callerBindingId) ? { current: false } : { current: false, reason: CALLER_LOST_ON_RESTART };
            if (!entry || entry.caller.callerBindingId !== input.callerBindingId) return refused();
            const session = deps.trackedByPid(entry.pid);
            if (!session || session.pid !== entry.pid || session.startedBy !== 'daemon' || !deps.live(session)
                || (session.happySessionId !== undefined && session.happySessionId !== input.sessionId)) {
                revoke(input.sessionId); return refused();
            }
            const identity = await deps.identity().catch(() => null);
            if (bound.get(input.sessionId) !== entry) return refused();
            if (!sameOwner(entry, identity)) { revoke(input.sessionId); return refused(); }
            return { current: true };
        },
        /** Owner contact is served only with the switch on and the daemon's trust configured. */
        available() { return deps.enabled && deps.trust() !== null; },
        /** The child binding an owned start waits for; null unless the daemon still vouches for it. */
        async currentCaller(sessionId: string): Promise<Caller | null> {
            try { return await vouched(sessionId); } catch { return null; }
        },
        /** agent-caller-binding for non-journal sources. Never reconstructs a binding. */
        async query(raw: unknown) {
            const input = z.object({ sessionId: ownershipId, nonce: z.string().min(16).max(256) }).strict().parse(raw);
            return { version: 1 as const, nonce: input.nonce, caller: await vouched(input.sessionId) };
        },
    };
}
