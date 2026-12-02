import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MachineMetadataSchema } from './storageTypes';

const state = vi.hoisted(() => ({ current: true, server: 'https://paws.test', generation: 'generation-1',
    sessions: {} as Record<string, any>, machines: {} as Record<string, any>, sessionRPC: vi.fn(), machineRPC: vi.fn() }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => state.current,
    getRuntimeAccountSelection: () => ({ key: 'account', scope: 'account-scope', generation: state.generation }) }));
vi.mock('./serverConfig', () => ({ getServerUrl: () => state.server }));
vi.mock('./storage', () => ({ storage: { getState: () => ({ sessions: state.sessions, machines: state.machines }) } }));
vi.mock('./apiSocket', () => ({ apiSocket: { sessionRPC: state.sessionRPC, machineRPC: state.machineRPC } }));

let rpc: typeof import('./motionWorkbench.web').motionWorkbenchRequest;
let bindingMachine: typeof import('./motionWorkbench.web').getMotionWorkbenchBindingMachine;
const bindingId = '00000000-0000-4000-8000-000000000001';
const opened = (id = bindingId) => ({ bindingId: id, projectId: 'a'.repeat(64), projectPath: '/work/film', runtimeVersion: '0.1.8',
    state: {}, bundle: { bytes: 1, sha256: 'b'.repeat(64), encoding: 'gzip' }, assets: [] });
const answer = (method: string, input: any) => ({ ok: true, value: method === 'motionWorkbenchOpen' ? opened(input.bindingId)
    : method === 'motionWorkbenchList' ? { projects: [], truncated: false }
        : method === 'motionWorkbenchClose' ? { closed: true } : {} });
const support = (epoch = 10) => {
    state.machines.machine.metadata.motionWorkbench = { version: 1, daemonStartedAt: epoch };
    state.machines.machine.daemonState = { ...state.machines.machine.daemonState, status: 'running', startedAt: epoch };
};
const open = () => rpc('session', 'motionWorkbenchOpen', { projectPath: '/work/film', bindingId });
beforeEach(async () => {
    vi.resetModules();
    state.current = true; state.server = 'https://paws.test'; state.generation = 'generation-1';
    state.sessions = { session: { id: 'session', active: true, metadata: { path: '/work', machineId: 'machine' } } };
    state.machines = { machine: { active: true, metadata: {}, daemonState: {} } };
    const saved = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key) });
    state.sessionRPC.mockReset().mockImplementation(async (_session, method, input) => answer(method, input));
    state.machineRPC.mockReset().mockImplementation(async (_machine, _method, envelope) => answer(envelope.method, envelope.input));
    ({ motionWorkbenchRequest: rpc, getMotionWorkbenchBindingMachine: bindingMachine } = await import('./motionWorkbench.web'));
});
afterEach(() => vi.unstubAllGlobals());

it('preserves and validates the explicit machine motion capability', () => {
    const metadata = { host: 'host', platform: 'darwin', happyCliVersion: 'test', happyHomeDir: '/home', homeDir: '/home', motionWorkbench: { version: 1, daemonStartedAt: 10 } };
    expect(MachineMetadataSchema.parse(metadata).motionWorkbench).toEqual({ version: 1, daemonStartedAt: 10 });
    expect(MachineMetadataSchema.safeParse({ ...metadata, motionWorkbench: { version: 2, daemonStartedAt: 10 } }).success).toBe(false);
});
it('uses the existing session transport when machine support is absent or unrecognized', async () => {
    await rpc('session', 'motionWorkbenchList', {});
    expect(state.sessionRPC).toHaveBeenCalledExactlyOnceWith('session', 'motionWorkbenchList', {}, { timeoutMs: 40_000 });
    expect(state.machineRPC).not.toHaveBeenCalled();
    state.machines.machine.metadata.motionWorkbench = { version: 2, daemonStartedAt: 10 };
    await rpc('session', 'motionWorkbenchList', {});
    expect(state.sessionRPC).toHaveBeenCalledTimes(2); expect(state.machineRPC).not.toHaveBeenCalled();
});
it('routes a supported request once through the machine without supplying a client directory', async () => {
    support(); await rpc('session', 'motionWorkbenchList', {});
    expect(state.machineRPC).toHaveBeenCalledExactlyOnceWith('machine', 'motion-workbench', { sessionId: 'session', method: 'motionWorkbenchList', input: {} }, { timeoutMs: 40_000 });
    expect(state.sessionRPC).not.toHaveBeenCalled();
});
it.each(['generation', 'status'])('does not trust a retained machine capability with a stale daemon %s', async mismatch => {
    support();
    if (mismatch === 'generation') state.machines.machine.daemonState.startedAt = 20;
    else state.machines.machine.daemonState.status = 'shutting-down';
    await expect(rpc('session', 'motionWorkbenchList', {})).rejects.toThrow('not ready');
    expect(state.machineRPC).not.toHaveBeenCalled(); expect(state.sessionRPC).not.toHaveBeenCalled();
});
it('keeps a session binding on its original transport after the machine gains support', async () => {
    await open(); support();
    await rpc('session', 'motionWorkbenchOperation', { bindingId, route: 'rename', body: { title: 'keep transport' } });
    expect(state.sessionRPC.mock.calls.map(([, method]) => method)).toEqual(['motionWorkbenchOpen', 'motionWorkbenchOperation']);
    expect(state.machineRPC).not.toHaveBeenCalled(); expect(bindingMachine('session', bindingId)).toBeNull();
});
it.each(['session', 'machine'])('restores the pinned %s transport after a browser module reload', async transport => {
    if (transport === 'machine') support();
    await open(); support();
    vi.resetModules();
    ({ motionWorkbenchRequest: rpc } = await import('./motionWorkbench.web'));
    state.sessionRPC.mockClear(); state.machineRPC.mockClear();
    await rpc('session', 'motionWorkbenchClose', { bindingId });
    expect(transport === 'machine' ? state.machineRPC : state.sessionRPC).toHaveBeenCalledOnce();
    expect(transport === 'machine' ? state.sessionRPC : state.machineRPC).not.toHaveBeenCalled();
});
it('cleans up an older UUID-only binding through its original worker even when the daemon now supports Motion', async () => {
    support(); await rpc('session', 'motionWorkbenchClose', { bindingId });
    expect(state.sessionRPC).toHaveBeenCalledExactlyOnceWith('session', 'motionWorkbenchClose', { bindingId }, { timeoutMs: 90_000 });
    expect(state.machineRPC).not.toHaveBeenCalled();
});
it('pins a machine binding and rejects reads or edits after a daemon generation change while allowing one cleanup', async () => {
    support(); await open();
    expect(bindingMachine('session', bindingId)).toEqual({ machineId: 'machine', daemonStartedAt: 10 });
    support(20);
    await expect(rpc('session', 'motionWorkbenchState', { bindingId })).rejects.toThrow('Reopen');
    await expect(rpc('session', 'motionWorkbenchOperation', { bindingId, route: 'rename' })).rejects.toThrow('Reopen');
    expect(state.machineRPC).toHaveBeenCalledTimes(1); expect(state.sessionRPC).not.toHaveBeenCalled();
    await rpc('session', 'motionWorkbenchClose', { bindingId });
    expect(state.machineRPC).toHaveBeenLastCalledWith('machine', 'motion-workbench', { sessionId: 'session', method: 'motionWorkbenchClose', input: { bindingId } }, { timeoutMs: 90_000 });
    expect(bindingMachine('session', bindingId)).toBeNull(); expect(state.sessionRPC).not.toHaveBeenCalled();
});
it('does not move a machine binding to a worker when machine support disappears', async () => {
    support(); await open(); delete state.machines.machine.metadata.motionWorkbench;
    await expect(rpc('session', 'motionWorkbenchState', { bindingId })).rejects.toThrow('Reopen');
    await rpc('session', 'motionWorkbenchClose', { bindingId });
    expect(state.machineRPC).toHaveBeenCalledTimes(2); expect(state.sessionRPC).not.toHaveBeenCalled();
});
it.each(['timeout', 'denial'])('never falls back or repeats an operation after a machine %s', async reason => {
    support(); await open();
    if (reason === 'timeout') state.machineRPC.mockRejectedValueOnce(new Error('timeout'));
    else state.machineRPC.mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'Changed' } });
    await expect(rpc('session', 'motionWorkbenchOperation', { bindingId, route: 'rename', body: { title: 'only once' } })).rejects.toThrow();
    expect(state.machineRPC.mock.calls.filter(([, , request]) => request.method === 'motionWorkbenchOperation')).toHaveLength(1);
    expect(state.sessionRPC).not.toHaveBeenCalled();
});
it('keeps uncertain open cleanup on the original transport and rejects duplicate open dispatch', async () => {
    state.sessionRPC.mockRejectedValueOnce(new Error('timeout'));
    await expect(open()).rejects.toThrow(); support();
    await expect(open()).rejects.toMatchObject({ code: 'BUSY' });
    await rpc('session', 'motionWorkbenchClose', { bindingId });
    expect(state.sessionRPC.mock.calls.map(([, method]) => method)).toEqual(['motionWorkbenchOpen', 'motionWorkbenchClose']);
    expect(state.machineRPC).not.toHaveBeenCalled();
});
it.each(['account', 'server', 'path', 'machine', 'session-active', 'machine-active'])('rejects a late response after %s ownership changes', async reason => {
    support(); let finish!: (response: unknown) => void;
    state.machineRPC.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const pending = rpc('session', 'motionWorkbenchList', {});
    if (reason === 'account') state.generation = 'generation-2';
    if (reason === 'server') state.server = 'https://another.test';
    if (reason === 'path') state.sessions.session.metadata.path = '/elsewhere';
    if (reason === 'machine') state.sessions.session.metadata.machineId = 'another';
    if (reason === 'session-active') state.sessions.session.active = false;
    if (reason === 'machine-active') state.machines.machine.active = false;
    finish({ ok: true, value: { projects: [], truncated: false } });
    await expect(pending).rejects.toThrow(); expect(state.sessionRPC).not.toHaveBeenCalled();
});
it('allows exact binding cleanup after a directory or lifecycle change without accepting further edits', async () => {
    support(); await open(); state.sessions.session.metadata.path = '/changed'; state.sessions.session.active = false;
    await expect(rpc('session', 'motionWorkbenchState', { bindingId })).rejects.toThrow();
    await rpc('session', 'motionWorkbenchClose', { bindingId });
    expect(state.machineRPC).toHaveBeenCalledTimes(2); expect(state.sessionRPC).not.toHaveBeenCalled();
});
it('bounds retained binding routes and releases capacity only after a confirmed close', async () => {
    for (let index = 0; index < 64; index++) await rpc('session', 'motionWorkbenchOpen', { projectPath: '/work/film', bindingId: `00000000-0000-4000-8000-${index.toString().padStart(12, '0')}` });
    await expect(rpc('session', 'motionWorkbenchOpen', { projectPath: '/work/film', bindingId: '00000000-0000-4000-8000-999999999999' })).rejects.toMatchObject({ code: 'BUSY' });
    expect(state.sessionRPC).toHaveBeenCalledTimes(64);
    await rpc('session', 'motionWorkbenchClose', { bindingId });
    await rpc('session', 'motionWorkbenchOpen', { projectPath: '/work/film', bindingId: '00000000-0000-4000-8000-999999999999' });
    expect(state.sessionRPC).toHaveBeenCalledTimes(66);
});
