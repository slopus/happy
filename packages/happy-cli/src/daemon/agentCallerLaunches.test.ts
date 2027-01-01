import { describe, expect, it, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import nacl from 'tweetnacl';
import { createAgentCallerLaunches, ownerContactSwitchOn, readOwnerContactTrust } from './agentCallerLaunches';
import type { StoredCallerBinding } from './agentCallerBindingStore';
import { createOwnedContactIdentity } from './ownedSpawnRuntime';
import type { TrackedSession } from './types';
import { buildSpawnRequestEnvironment, buildResumedSessionSpawnEnvironment, captureSaycodeAgentEnvironment } from './sessionEnv';

const key = () => Buffer.from(nacl.sign.keyPair().publicKey).toString('base64url');
const trust = { issuer: 'https://studio.example', audience: 'https://happy.example', publicKeys: { k1: 'x'.repeat(43) }, lookupOrigin: 'https://studio.example' };
type Launches = ReturnType<typeof createAgentCallerLaunches>;
/** Spawns a fake host through the daemon launch path and returns the capability its private pipe received. */
async function spawnHost(launches: Launches, pid: number, input: { cwd?: string; agentEnvironment?: TrackedSession['agentEnvironment'];
    owned?: Parameters<Launches['prepareLaunch']>[0]['owned'] } = {}) {
    const prepared = launches.prepareLaunch({ cwd: input.cwd ?? '/project', agentEnvironment: input.agentEnvironment, owned: input.owned });
    if (!prepared) return { capability: undefined, environment: {} as Record<string, string>, stdio: undefined };
    const { stdio, environment } = prepared.stdio(['ignore', 7, 7]);
    const pipe = new PassThrough(), chunks: Buffer[] = [];
    pipe.on('data', chunk => chunks.push(chunk));
    const child = { pid, stdio: Object.assign([], { [Number(environment.HAPPY_OWNER_CONTACT_FD)]: pipe }), once: () => child } as unknown as ChildProcess;
    prepared.attach(child);
    await new Promise(resolve => pipe.once('finish', resolve));
    return { capability: JSON.parse(Buffer.concat(chunks).toString()).capability as string, environment, stdio };
}
function harness(options: { enabled?: boolean; tracked?: Partial<TrackedSession> | null; agentEnvironment?: TrackedSession['agentEnvironment'];
    /** Gives the daemon a binding store that outlives restartDaemon(), and process start times. */
    durable?: boolean } = {}) {
    let identity: { machineId: string; happyAccountId: string; epoch: string } | null = { machineId: 'machine', happyAccountId: 'account', epoch: 'e1' };
    let alive = true;
    let session: TrackedSession | undefined = options.tracked === null ? undefined : { startedBy: 'daemon', pid: 42, directory: '/project',
        happySessionId: 'source', ...options.tracked } as TrackedSession;
    let identityFails = false;
    let stored: StoredCallerBinding[] = [];
    const startedAt = new Map<number, number | undefined>();
    const durable = options.durable ? { store: { load: async () => structuredClone(stored), save: async (records: StoredCallerBinding[]) => { stored = structuredClone(records); } },
        processStartedAt: (pid: number) => startedAt.has(pid) ? startedAt.get(pid) : 1_000 } : {};
    const build = () => createAgentCallerLaunches({ enabled: options.enabled ?? true,
        identity: async () => { if (identityFails) throw new Error('profile unavailable'); return identity; }, trust: () => trust,
        trackedByPid: pid => pid === session?.pid ? session : undefined, live: () => alive, realpath: path => path, ...durable });
    let launches = build();
    let capabilities = new Map<number, string | undefined>();
    const spawn = async (pid = 42, agentEnvironment = options.agentEnvironment) => {
        const host = await spawnHost(launches, pid, { agentEnvironment }); capabilities.set(pid, host.capability); return host;
    };
    const report = (override: Record<string, unknown> = {}) => {
        const hostPid = (override.hostPid as number | undefined) ?? 42;
        return { sessionId: 'source', runtimeId: 'actual-runtime', hostPid, callerPublicKey: key(), capability: capabilities.get(hostPid) ?? 'c'.repeat(43), ...override };
    };
    return { get launches() { return launches; }, spawn, report, stop: () => { alive = false; }, resume: (pid: number) => { session = { ...session!, pid }; },
        // The identity epoch is the daemon's own pid, so every restart changes it.
        restartDaemon: () => { identity = identity && { ...identity, epoch: `${identity.epoch}-restarted` }; launches = build(); capabilities = new Map(); },
        get stored() { return stored; }, processStartedAt: (pid: number, at: number | undefined) => { startedAt.set(pid, at); },
        webhook: (id: string | undefined) => { session = { ...session!, happySessionId: id }; },
        switchAccount: () => { identity = { ...identity!, happyAccountId: 'other' }; }, forget: () => { identity = null; },
        changeEpoch: () => { identity = { ...identity!, epoch: 'e2' }; }, failIdentity: () => { identityFails = true; },
        restoreIdentity: () => { identity = { machineId: 'machine', happyAccountId: 'account', epoch: 'e1' }; } };
}
const nonce = 'n'.repeat(32);
describe('daemon launch caller bindings', () => {
    it.each(['spawn', 'resume'])('issues depth 0 for a daemon-seeded root on %s and after persistence', async lifecycle => {
        const env = lifecycle === 'spawn'
            ? buildSpawnRequestEnvironment({}, undefined, { defaultAgentRoot: '/project' })
            : buildResumedSessionSpawnEnvironment({ inherited: {}, explicit: {}, sessionId: 'source', defaultAgentRoot: '/project' });
        expect(env.SAYCODE_AGENT_ENV).toBe('1');
        const captured = JSON.parse(JSON.stringify(captureSaycodeAgentEnvironment(env)));
        const resumed = buildResumedSessionSpawnEnvironment({ inherited: {}, explicit: {}, sessionId: 'source',
            agentEnvironment: captured, defaultAgentRoot: '/project' });
        const h = harness(); await h.spawn(42, captureSaycodeAgentEnvironment(resumed));
        await expect(h.launches.issue(h.report())).resolves.toMatchObject({ caller: { depth: 0, scope: '/project' } });
    });
    it('issues a top-level launch at depth 0 in the directory the daemon launched it', async () => {
        const h = harness(); await h.spawn();
        const report = h.report();
        const issued = await h.launches.issue(report);
        expect(issued.caller).toMatchObject({ sessionId: 'source', runtimeId: 'actual-runtime', machineId: 'machine', happyAccountId: 'account',
            scope: '/project', depth: 0, callerPublicKey: report.callerPublicKey });
        expect(issued.trust).toEqual(trust);
        expect((await h.launches.query({ sessionId: 'source', nonce })).caller).toEqual(issued.caller);
    });
    it('never turns a requested depth-0 grant into trusted root provenance', async () => {
        const env = buildSpawnRequestEnvironment({}, { SAYCODE_AGENT_ENV: '1', SAYCODE_AGENT_ROOT: '/project', SAYCODE_AGENT_DEPTH: '0',
            HAPPY_DAEMON_AGENT_GRANT_STATE: 'root' }, { defaultAgentRoot: '/project' });
        const h = harness(); await h.spawn(42, captureSaycodeAgentEnvironment(env));
        await expect(h.launches.issue(h.report())).rejects.toThrow('caller-lineage-unknown');
    });
    it('keeps owned-journal lineage ahead of default root provenance', async () => {
        const agentEnvironment = captureSaycodeAgentEnvironment(buildSpawnRequestEnvironment({}, undefined, { defaultAgentRoot: '/project' }));
        for (const owned of ['unknown', { sessionId: 'source', scope: '/trusted-scope', depth: 2 }] as const) {
            const h = harness();
            const host = await spawnHost(h.launches, 42, { agentEnvironment, owned });
            const issue = h.launches.issue(h.report({ capability: host.capability }));
            if (owned === 'unknown') await expect(issue).rejects.toThrow('caller-lineage-unknown');
            else await expect(issue).resolves.toMatchObject({ caller: { scope: '/trusted-scope', depth: 2 } });
        }
    });
    it.each([
        ['scope widening', { SAYCODE_AGENT_ENV: '1', SAYCODE_AGENT_ROOT: '/', SAYCODE_AGENT_SCOPE: '/', SAYCODE_AGENT_DEPTH: '2' }],
        ['depth lowering', { SAYCODE_AGENT_ENV: '1', SAYCODE_AGENT_ROOT: '/project', SAYCODE_AGENT_DEPTH: '0' }],
        ['an agent grant without depth', { SAYCODE_AGENT_ENV: '1', SAYCODE_AGENT_ROOT: '/project' }],
    ])('never derives scope or depth from a requested agent environment (%s) [H2-R-02]', async (_name, agentEnvironment) => {
        const h = harness({ tracked: { agentEnvironment }, agentEnvironment }); await h.spawn();
        await expect(h.launches.issue(h.report())).rejects.toThrow('caller-lineage-unknown');
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow();
    });
    it('refuses a global-secret holder without the launch capability [H2-R-01]', async () => {
        const h = harness(); const host = await h.spawn();
        expect(host.environment).toEqual({ HAPPY_OWNER_CONTACT_FD: '3' });
        expect(host.stdio).toEqual(['ignore', 7, 7, 'pipe']);
        await expect(h.launches.issue(h.report({ capability: 'f'.repeat(43) }))).rejects.toThrow('caller-capability-invalid');
        await expect(h.launches.issue(h.report({ capability: undefined }))).rejects.toThrow();
        // The capability is single-use and bound to its own launch pid.
        await h.launches.issue(h.report());
        await expect(h.launches.issue(h.report())).rejects.toThrow();
    });
    it('cannot use one launch capability for another launch [H2-R-01]', async () => {
        const h = harness(); const other = await h.spawn(99);
        await h.spawn(42);
        await expect(h.launches.issue(h.report({ capability: other.capability }))).rejects.toThrow('caller-capability-invalid');
    });
    it('gives a host recovered after daemon restart no binding [H2-R-01]', async () => {
        const h = harness(); await h.spawn();
        const capability = h.report().capability;
        h.restartDaemon();
        await expect(h.launches.issue(h.report({ capability }))).rejects.toThrow('caller-capability-invalid');
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('caller-unavailable');
    });
    it('names a binding issued before a daemon restart, still without vouching for it (Desktop #3924)', async () => {
        const h = harness(); await h.spawn();
        const issued = await h.launches.issue(h.report());
        const ask = () => h.launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId });
        h.restartDaemon();
        expect(await ask()).toEqual({ current: false, reason: 'caller-lost-on-restart' });
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('caller-unavailable');
    });
    it('keeps vouching after a daemon restart for the very host process it issued the binding to (Desktop #3924)', async () => {
        const h = harness({ durable: true }); await h.spawn();
        const issued = await h.launches.issue(h.report());
        h.restartDaemon();
        expect(await h.launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId })).toEqual({ current: true });
        expect((await h.launches.query({ sessionId: 'source', nonce })).caller).toEqual(issued.caller);
        expect(await h.launches.currentCaller('source')).toEqual(issued.caller);
        // From then on it is this run's binding: a later identity change revokes it as before.
        h.changeEpoch();
        expect(await h.launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId })).toMatchObject({ current: false });
    });
    it.each([
        ['another process now has the host pid', (h: ReturnType<typeof harness>) => h.processStartedAt(42, 2_000)],
        ['the host start time cannot be read', (h: ReturnType<typeof harness>) => h.processStartedAt(42, undefined)],
        ['the account changed', (h: ReturnType<typeof harness>) => h.switchAccount()],
        ['the host ended', (h: ReturnType<typeof harness>) => h.stop()],
    ])('does not vouch again after a restart when %s, and still names the restart', async (_, change) => {
        const h = harness({ durable: true }); await h.spawn();
        const issued = await h.launches.issue(h.report());
        h.restartDaemon(); change(h);
        const ask = () => h.launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId });
        expect(await ask()).toEqual({ current: false, reason: 'caller-lost-on-restart' });
        expect(await ask()).toEqual({ current: false, reason: 'caller-lost-on-restart' });
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('caller-unavailable');
    });
    it('issues no binding to a host that ended while its start time was being read', async () => {
        const sessions = new Map([[42, { startedBy: 'daemon', pid: 42, directory: '/project', happySessionId: 'source' } as TrackedSession]]);
        let answer!: (startedAt: number) => void;
        const save = vi.fn(async () => undefined);
        const launches = createAgentCallerLaunches({ enabled: true, trust: () => trust, realpath: path => path,
            identity: async () => ({ machineId: 'machine', happyAccountId: 'account', epoch: 'e1' }),
            trackedByPid: pid => sessions.get(pid), live: () => true, store: { load: async () => [], save },
            processStartedAt: () => new Promise<number>(resolve => { answer = resolve; }) });
        const { capability } = await spawnHost(launches, 42);
        const issued = launches.issue({ sessionId: 'source', runtimeId: 'runtime', hostPid: 42, callerPublicKey: key(), capability });
        await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
        sessions.delete(42); answer(1_000);
        await expect(issued).rejects.toThrow('caller-not-running');
        expect(save).not.toHaveBeenCalled();
    });
    it('stores no binding it could not recognise again, and forgets a revoked one', async () => {
        const unknown = harness({ durable: true }); unknown.processStartedAt(42, undefined); await unknown.spawn();
        await unknown.launches.issue(unknown.report());
        expect(unknown.stored).toEqual([]);
        const h = harness({ durable: true }); await h.spawn();
        const issued = await h.launches.issue(h.report());
        expect(h.stored).toEqual([{ pid: 42, processStartedAt: 1_000, caller: issued.caller, identity: { machineId: 'machine', happyAccountId: 'account', epoch: 'e1' } }]);
        h.stop();
        expect(await h.launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId })).toEqual({ current: false });
        await vi.waitFor(() => expect(h.stored).toEqual([]));
    });
    it('stores only bindings of running launches and probes only those on restart', async () => {
        const sessions = new Map<number, TrackedSession>(), ended = new Set<number>(), probed: number[] = [];
        let stored: StoredCallerBinding[] = [];
        const build = () => createAgentCallerLaunches({ enabled: true, trust: () => trust, realpath: path => path,
            identity: async () => ({ machineId: 'machine', happyAccountId: 'account', epoch: 'e1' }),
            trackedByPid: pid => sessions.get(pid), live: session => !ended.has(session.pid),
            store: { load: async () => stored, save: async records => { stored = records; } },
            processStartedAt: pid => { probed.push(pid); return 1_000; } });
        const launches = build();
        for (const pid of [42, 43, 44]) {
            sessions.set(pid, { startedBy: 'daemon', pid, directory: '/project', happySessionId: `s${pid}` } as TrackedSession);
            const { capability } = await spawnHost(launches, pid);
            await launches.issue({ sessionId: `s${pid}`, runtimeId: 'runtime', hostPid: pid, callerPublicKey: key(), capability });
            if (pid === 42) ended.add(42);
        }
        // The ended host's binding was never asked about again, yet it is not kept.
        expect(stored.map(record => record.caller.sessionId)).toEqual(['s43', 's44']);
        ended.add(44); probed.length = 0;
        build();
        await vi.waitFor(() => expect(probed).toEqual([43]));
    });
    it('does not call a binding this daemon revoked a restart loss', async () => {
        const h = harness(); await h.spawn();
        const issued = await h.launches.issue(h.report());
        const ask = () => h.launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId });
        h.stop();
        expect(await ask()).toEqual({ current: false });
        expect(await ask()).toEqual({ current: false });
    });
    it('is default off: no pipe, no env and nothing issued', async () => {
        const h = harness({ enabled: false });
        expect(h.launches.prepareLaunch({ cwd: '/project' })).toBeNull();
        await expect(h.launches.issue(h.report())).rejects.toThrow('owner-contact-disabled');
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow();
    });
    it.each([
        ['an untracked session', { tracked: null }, {}],
        ['a terminal-started host', { tracked: { startedBy: 'terminal' } }, {}],
        ['another process', {}, { hostPid: 43 }],
        ['scope injection', {}, { scope: '/' }],
        ['depth injection', {}, { depth: 0 }],
    ] as const)('refuses %s', async (_name, options, override) => {
        const h = harness(options as never); await h.spawn();
        await expect(h.launches.issue(h.report(override))).rejects.toThrow();
    });
    it('binds a launch before its session-started webhook but vouches only after it names the same session', async () => {
        const h = harness(); h.webhook(undefined); await h.spawn();
        const issued = await h.launches.issue(h.report());
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('caller-pending');
        h.webhook('source');
        expect((await h.launches.query({ sessionId: 'source', nonce })).caller).toEqual(issued.caller);
        const other = harness(); other.webhook(undefined); await other.spawn();
        await other.launches.issue(other.report()); other.webhook('other-session');
        await expect(other.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('caller-not-running');
    });
    it('refuses a report naming a different session than the launch', async () => {
        const h = harness(); await h.spawn();
        await expect(h.launches.issue(h.report({ sessionId: 'other-session' }))).rejects.toThrow('caller-not-running');
    });
    it('lets only the first report bind a launch', async () => {
        const h = harness(); await h.spawn();
        const first = await h.launches.issue(h.report());
        await expect(h.launches.issue(h.report())).rejects.toThrow();
        expect((await h.launches.query({ sessionId: 'source', nonce })).caller).toEqual(first.caller);
    });
    it('replaces the binding of a resumed launch and rejects the stale one', async () => {
        const h = harness(); await h.spawn();
        const old = await h.launches.issue(h.report());
        h.resume(77); await h.spawn(77);
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('caller-not-running');
        const resumed = await h.launches.issue(h.report({ hostPid: 77, runtimeId: 'resumed-runtime' }));
        expect(resumed.caller.callerBindingId).not.toBe(old.caller.callerBindingId);
        expect(resumed.caller.hostEpoch).not.toBe(old.caller.hostEpoch);
        expect((await h.launches.query({ sessionId: 'source', nonce })).caller).toEqual(resumed.caller);
    });
    it.each(['switchAccount', 'forget', 'changeEpoch'] as const)('current() revokes the binding after %s [H2-R-06]', async action => {
        const h = harness(); await h.spawn();
        const issued = await h.launches.issue(h.report());
        const ask = () => h.launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId });
        expect(await ask()).toEqual({ current: true });
        h[action]();
        expect(await ask()).toEqual({ current: false });
        h.restoreIdentity();
        expect(await ask()).toEqual({ current: false });
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('caller-unavailable');
    });
    it('query() revokes when the identity lookup fails, like current() [H2-R-06]', async () => {
        const h = harness(); await h.spawn();
        await h.launches.issue(h.report());
        h.failIdentity();
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('identity-changed');
        h.restoreIdentity();
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow('caller-unavailable');
    });
    it('current() answers false when the identity lookup fails [H2-R-06]', async () => {
        const h = harness(); await h.spawn();
        const issued = await h.launches.issue(h.report());
        h.failIdentity();
        expect(await h.launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId })).toEqual({ current: false });
    });
    it.each(['stop', 'switchAccount', 'forget'] as const)('stops vouching after %s', async action => {
        const h = harness(); await h.spawn();
        await h.launches.issue(h.report());
        h[action]();
        await expect(h.launches.query({ sessionId: 'source', nonce })).rejects.toThrow();
    });
    it('refuses without trust configuration', async () => {
        const h = harness();
        const launches = createAgentCallerLaunches({ enabled: true, identity: async () => ({ machineId: 'm', happyAccountId: 'a', epoch: 'e' }),
            trust: () => null, trackedByPid: () => ({ startedBy: 'daemon', pid: 42, directory: '/p' }) as TrackedSession, live: () => true, realpath: p => p });
        const host = await spawnHost(launches, 42);
        await expect(launches.issue(h.report({ capability: host.capability }))).rejects.toThrow('owner-contact-unconfigured');
    });
});
describe('owned child launch bindings (T1c-b2 H3)', () => {
    const grant = { SAYCODE_AGENT_ENV: '1', SAYCODE_AGENT_ROOT: '/', SAYCODE_AGENT_DEPTH: '0' };
    /** Two daemon launches: the parent host (pid 41) and its owned child (pid 42). */
    function family() {
        const sessions = new Map<number, TrackedSession>([
            [41, { startedBy: 'daemon', pid: 41, directory: '/project', happySessionId: 'parent' } as TrackedSession],
            [42, { startedBy: 'daemon', pid: 42, directory: '/project', happySessionId: 'child', agentEnvironment: grant } as TrackedSession],
        ]);
        const alive = new Set([41, 42]);
        const launches = createAgentCallerLaunches({ enabled: true, identity: async () => ({ machineId: 'machine', happyAccountId: 'account', epoch: 'e1' }),
            trust: () => trust, trackedByPid: pid => sessions.get(pid), live: s => alive.has(s.pid), realpath: path => path });
        return { launches, sessions, alive };
    }
    const report = (capability: string | undefined, override: Record<string, unknown> = {}) =>
        ({ sessionId: 'child', runtimeId: 'child-runtime', hostPid: 42, callerPublicKey: key(), capability, ...override });
    it('issues the owned lineage the daemon fixed, not depth 0 or the requested agent grant', async () => {
        const { launches } = family();
        const host = await spawnHost(launches, 42, { cwd: '/project/sub', agentEnvironment: grant, owned: { sessionId: 'child', scope: '/project', depth: 2 } });
        const issued = await launches.issue(report(host.capability));
        expect(issued.caller).toMatchObject({ sessionId: 'child', runtimeId: 'child-runtime', scope: '/project', depth: 2 });
        expect(await launches.currentCaller('child')).toEqual(issued.caller);
    });
    it('refuses an owned launch whose report names another session, such as its parent', async () => {
        const { launches, sessions } = family();
        // Before its session-started webhook the launch itself names no session; only the owned lineage does.
        sessions.set(42, { ...sessions.get(42)!, happySessionId: undefined });
        const host = await spawnHost(launches, 42, { owned: { sessionId: 'child', scope: '/project', depth: 1 } });
        await expect(launches.issue(report(host.capability, { sessionId: 'parent' }))).rejects.toThrow('caller-not-running');
        expect(await launches.currentCaller('child')).toBeNull();
    });
    it('refuses a child that presents its parent\'s key instead of its own', async () => {
        const { launches } = family();
        const parent = await spawnHost(launches, 41);
        const parentKey = key();
        await launches.issue({ sessionId: 'parent', runtimeId: 'parent-runtime', hostPid: 41, callerPublicKey: parentKey, capability: parent.capability });
        const child = await spawnHost(launches, 42, { owned: { sessionId: 'child', scope: '/project', depth: 1, parentCallerPublicKey: parentKey } });
        await expect(launches.issue(report(child.capability, { callerPublicKey: parentKey }))).rejects.toThrow('caller-key-reused');
        expect(await launches.currentCaller('child')).toBeNull();
    });
    it('refuses a key already bound to any other launch', async () => {
        const { launches } = family();
        const parent = await spawnHost(launches, 41), shared = key();
        await launches.issue({ sessionId: 'parent', runtimeId: 'parent-runtime', hostPid: 41, callerPublicKey: shared, capability: parent.capability });
        const child = await spawnHost(launches, 42);
        await expect(launches.issue(report(child.capability, { callerPublicKey: shared }))).rejects.toThrow('caller-key-reused');
    });
    it('refuses a second live host for the same session (duplicate start)', async () => {
        const { launches, sessions, alive } = family();
        const first = await spawnHost(launches, 42, { owned: { sessionId: 'child', scope: '/project', depth: 1 } });
        const issued = await launches.issue(report(first.capability));
        sessions.set(43, { startedBy: 'daemon', pid: 43, directory: '/project', happySessionId: 'child' } as TrackedSession);
        alive.add(43);
        const second = await spawnHost(launches, 43, { owned: { sessionId: 'child', scope: '/project', depth: 1 } });
        await expect(launches.issue(report(second.capability, { hostPid: 43 }))).rejects.toThrow('caller-duplicate-launch');
        expect(await launches.currentCaller('child')).toEqual(issued.caller);
    });
    it('gives an owned launch with unknown lineage no binding instead of depth 0', async () => {
        const { launches } = family();
        const host = await spawnHost(launches, 42, { owned: 'unknown' });
        await expect(launches.issue(report(host.capability))).rejects.toThrow('caller-lineage-unknown');
    });
    it('currentCaller is null for a stopped host and available() needs the switch and trust', async () => {
        const { launches, alive } = family();
        const host = await spawnHost(launches, 42, { owned: { sessionId: 'child', scope: '/project', depth: 1 } });
        await launches.issue(report(host.capability));
        alive.delete(42);
        expect(await launches.currentCaller('child')).toBeNull();
        expect(launches.available()).toBe(true);
        const base = { identity: async () => null, trackedByPid: () => undefined, live: () => true };
        expect(createAgentCallerLaunches({ ...base, enabled: false, trust: () => trust }).available()).toBe(false);
        expect(createAgentCallerLaunches({ ...base, enabled: true, trust: () => null }).available()).toBe(false);
    });
});
describe('Windows launcher hand-off (Desktop #3925)', () => {
    function nativeHost(h: ReturnType<typeof harness>) {
        const native = h.launches.prepareLaunch({ cwd: '/project' })!.native();
        let exit!: () => void;
        const exited = new Promise<void>(resolve => { exit = resolve; });
        return { native, exited, exit, capability: (JSON.parse(native.frame) as { capability: string }).capability };
    }
    it('hands the launcher a capability for CRT fd 3 that counts only once bound to the root pid', async () => {
        const h = harness(); const { native, exited, capability } = nativeHost(h);
        expect(native.environment).toEqual({ HAPPY_OWNER_CONTACT_FD: '3' });
        expect(native.frame).toMatch(/^\{"capability":"[A-Za-z0-9_-]{43}"\}$/);
        // Unbound: the launcher reported no pipe, so the capability reached no process.
        await expect(h.launches.issue(h.report({ capability }))).rejects.toThrow('caller-capability-invalid');
        native.bind(42, exited);
        await expect(h.launches.issue(h.report({ capability }))).resolves.toMatchObject({ caller: { depth: 0, scope: '/project' } });
    });
    it('forgets an unused capability once its root exits', async () => {
        const h = harness(); const { native, exited, exit, capability } = nativeHost(h);
        native.bind(42, exited); exit(); await exited;
        await expect(h.launches.issue(h.report({ capability }))).rejects.toThrow('caller-capability-invalid');
    });
});
describe('daemon owner-contact identity wiring', () => {
    it('confirms the registration with the server once, so a later server failure never revokes a live binding', async () => {
        let state = { machineId: 'machine', epoch: 'e1', credentials: { token: 'synthetic-machine-bearer',
            encryption: { type: 'legacy' as const, secret: new Uint8Array(32) } } };
        let serverUp = true, requests = 0;
        const fetcher = async (url: string | URL | Request) => {
            requests++;
            if (!serverUp) return new Response('unavailable', { status: 503 });
            return String(url).endsWith('/v1/account/profile') ? Response.json({ id: 'account' })
                : Response.json({ machine: { id: 'machine', accountId: 'account' } });
        };
        const session = { startedBy: 'daemon', pid: 42, directory: '/project', happySessionId: 'source' } as TrackedSession;
        const launches = createAgentCallerLaunches({ enabled: true, trust: () => trust, realpath: path => path,
            identity: createOwnedContactIdentity('https://happy.test', async () => state, fetcher as typeof fetch),
            trackedByPid: pid => pid === session.pid ? session : undefined, live: () => true });
        const { capability } = await spawnHost(launches, 42);
        const issued = await launches.issue({ sessionId: 'source', runtimeId: 'actual-runtime', hostPid: 42, callerPublicKey: key(), capability });
        expect(issued.caller).toMatchObject({ machineId: 'machine', happyAccountId: 'account' });
        expect(requests).toBe(2);
        const ask = () => launches.current({ sessionId: 'source', callerBindingId: issued.caller.callerBindingId });
        serverUp = false;
        expect(await ask()).toEqual({ current: true });
        serverUp = true;
        expect(await ask()).toEqual({ current: true });
        expect(requests).toBe(2);
        // The local registration is still re-read every time: a replaced credential needs its own confirmation.
        state = { ...state, credentials: { ...state.credentials, token: 'replaced' } };
        serverUp = false;
        expect(await ask()).toEqual({ current: false });
        expect(requests).toBe(4);
    });
    it('remembers only a confirmed registration', async () => {
        const state = { machineId: 'machine', epoch: 'e1', credentials: { token: 'synthetic-machine-bearer',
            encryption: { type: 'legacy' as const, secret: new Uint8Array(32) } } };
        let status = 503;
        const fetcher = async (url: string | URL | Request) => status !== 200 ? new Response('', { status })
            : String(url).endsWith('/v1/account/profile') ? Response.json({ id: 'account' }) : Response.json({ machine: { id: 'machine', accountId: 'account' } });
        const identity = createOwnedContactIdentity('https://happy.test', async () => state, fetcher as typeof fetch);
        expect(await identity()).toBeNull();
        status = 404;
        expect(await identity()).toBeNull();
        status = 200;
        expect(await identity()).toEqual({ machineId: 'machine', happyAccountId: 'account', epoch: 'e1' });
    });
});
describe('owner-contact trust configuration', () => {
    const env = { HAPPY_SESSION_OWNERSHIP_ENABLED: '1', HAPPY_SESSION_OWNERSHIP_ISSUER: 'https://studio.example',
        HAPPY_SESSION_OWNERSHIP_AUDIENCE: 'https://happy.example', HAPPY_SESSION_OWNERSHIP_PUBLIC_KEYS: JSON.stringify({ k1: 'x'.repeat(43) }),
        HAPPY_APLUS_STUDIO_ORIGIN: 'https://studio.example' };
    it('reads the daemon ownership trust and its single trusted Studio origin', () => {
        expect(readOwnerContactTrust(env, 'https://happy.example')).toEqual(trust);
    });
    it.each([
        ['ownership disabled', { HAPPY_SESSION_OWNERSHIP_ENABLED: undefined }],
        ['another audience', { HAPPY_SESSION_OWNERSHIP_AUDIENCE: 'https://other.example' }],
        ['malformed keys', { HAPPY_SESSION_OWNERSHIP_PUBLIC_KEYS: '[1]' }],
        ['an untrusted lookup origin', { HAPPY_APLUS_STUDIO_ORIGIN: 'http://studio.example' }],
    ])('is unavailable with %s', (_name, override) => {
        expect(readOwnerContactTrust({ ...env, ...override }, 'https://happy.example')).toBeNull();
    });
});

describe('owner contact rollout switch', () => {
    it('is on unless the environment turns it off with 0', () => {
        expect(ownerContactSwitchOn({}, 'linux')).toBe(true);
        expect(ownerContactSwitchOn({ HAPPY_OWNER_CONTACT_V1: '1' }, 'darwin')).toBe(true);
        expect(ownerContactSwitchOn({ HAPPY_OWNER_CONTACT_V1: '0' }, 'linux')).toBe(false);
    });
    it('stays off by default on Windows, where the extra capability pipe is unverified, until opted in', () => {
        expect(ownerContactSwitchOn({}, 'win32')).toBe(false);
        expect(ownerContactSwitchOn({ HAPPY_OWNER_CONTACT_V1: '1' }, 'win32')).toBe(true);
    });
});
