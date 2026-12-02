import { mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createMotionMachineHost, type MotionMachineSession } from './machineHost';
import type { createMotionEditor } from './editor';
import type { createMotionWorkbenchHandlers } from './bridge';

const directories: string[] = [];
const hosts: ReturnType<typeof createMotionMachineHost>[] = [];
afterEach(async () => { for (const host of hosts.splice(0)) host.dispose(); await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
const binding = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (value: unknown = {}) => ({ ok: true as const, value });
async function fixture(limits?: { sessions?: number; bindings?: number }) {
    const base = await realpath(await mkdtemp(join(tmpdir(), 'paws-machine-motion-'))); directories.push(base);
    const root = join(base, 'workspace'), next = join(base, 'next'); await mkdir(root); await mkdir(next);
    const sessions: Record<string, MotionMachineSession> = Object.fromEntries(['one', 'two', 'three'].map(id => [id, { id, authority: 'retained-key', metadata: { machineId: 'machine', path: root } }]));
    const resolve = vi.fn(async (id: string) => sessions[id]);
    const changed = vi.fn();
    const retained: Record<string, string | undefined> = { one: 'retained-key', two: 'retained-key', three: 'retained-key' };
    const editors: Array<ReturnType<typeof createMotionEditor> & { changed: NonNullable<Parameters<typeof createMotionEditor>[1]>['onChange']; root: string }> = [];
    const catalogs: string[] = [];
    let open: ((input: { bindingId: string }) => Promise<any>) | undefined;
    const factories = {
        createHandlers: vi.fn((_root: string, _executable?: string, storage?: string) => {
            catalogs.push(storage!);
            return { list: vi.fn(async () => ok({ projects: [], truncated: false })), register: vi.fn(async () => ok()), inspect: vi.fn(async () => ok()), prepareReview: vi.fn(async () => ok()) };
        }) as unknown as typeof createMotionWorkbenchHandlers,
        createEditor: vi.fn((directory: string, options: Parameters<typeof createMotionEditor>[1]) => {
            const editor = { root: directory, changed: options?.onChange,
                open: vi.fn(async (input: { bindingId: string }) => open ? open(input) : ok({ bindingId: input.bindingId })),
                retain: vi.fn(async () => ok({ retained: true })), close: vi.fn(async () => ok({ closed: true })), state: vi.fn(async () => ok({ document: 'saved' })),
                resource: vi.fn(async () => ok({ dataBase64: 'YQ==', offset: 0, totalBytes: 1, done: true })),
                operation: vi.fn(async () => ok({ document: 'edited' })), activity: vi.fn(async () => ok({ updated: true })), dispose: vi.fn(),
            } as unknown as (typeof editors)[number];
            editors.push(editor); return editor;
        }) as unknown as typeof createMotionEditor,
    };
    const host = createMotionMachineHost({ machineId: 'machine', catalogDirectory: join(base, 'account-scope'), resolveSession: resolve, currentAuthority: id => retained[id], onChange: changed, limits, ...factories }); hosts.push(host);
    const call = (sessionId: string, method: string, input: unknown = {}) => host.handle({ sessionId, method, input });
    const openProject = (sessionId = 'one', id = binding(1)) => call(sessionId, 'motionWorkbenchOpen', { projectPath: '/external/project', bindingId: id });
    return { base, root, next, sessions, retained, host, call, openProject, resolve, changed, editors, catalogs, factories, setOpen: (value: typeof open) => { open = value; } };
}

it('rejects caller roots and unsupported methods before resolving a session or constructing an editor', async () => {
    const f = await fixture();
    for (const input of [
        { sessionId: 'one', method: 'motionWorkbenchList', input: {}, cwd: f.next },
        { sessionId: 'one', method: 'spawnSession', input: {} },
        { sessionId: 'one', method: 'motionWorkbenchRegister', input: { projectPath: '/external', allowExternal: true, cwd: f.next } },
    ]) expect(await f.host.handle(input)).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
    expect(f.resolve).not.toHaveBeenCalled(); expect(f.factories.createEditor).not.toHaveBeenCalled();
});

it.each(['foreign-machine', 'wrong-id', 'archived', 'delete', 'relative', 'no-authority'])('fails closed for an invalid retained owner: %s', async kind => {
    const f = await fixture(), session = f.sessions.one;
    if (kind === 'foreign-machine') session.metadata.machineId = 'foreign';
    if (kind === 'wrong-id') session.id = 'another';
    if (kind === 'archived') session.metadata.lifecycleState = 'archived';
    if (kind === 'delete') session.metadata.conversationDeletePlan = { pending: true };
    if (kind === 'relative') session.metadata.path = '../outside';
    if (kind === 'no-authority') session.authority = '';
    expect(await f.openProject()).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    expect(f.editors).toHaveLength(0);
});

it('pins an owned binding without an HTTP session read per resource/state request and fresh-checks modifications', async () => {
    const f = await fixture();
    expect(await f.openProject()).toMatchObject({ ok: true });
    expect(f.resolve).toHaveBeenCalledTimes(2); // Fresh before and after the potentially long open.
    for (let n = 0; n < 3; n++) expect(await f.call('one', 'motionWorkbenchResource', { bindingId: binding(1), resourceId: 'bundle', offset: 0 })).toMatchObject({ ok: true });
    expect(await f.call('one', 'motionWorkbenchState', { bindingId: binding(1) })).toMatchObject({ ok: true });
    expect(await f.call('one', 'motionWorkbenchOperation', { bindingId: binding(1), route: 'state' })).toMatchObject({ ok: true });
    expect(f.resolve).toHaveBeenCalledTimes(2);
    expect(await f.call('one', 'motionWorkbenchOperation', { bindingId: binding(1), route: 'rename', body: { title: 'An explicit edit' } })).toMatchObject({ ok: true });
    expect(f.resolve).toHaveBeenCalledTimes(4);
});

it('isolates grants and bindings of two conversations with the same cwd and retained key', async () => {
    const f = await fixture(); await f.openProject('one', binding(1)); await f.openProject('two', binding(2));
    expect(f.catalogs[0]).not.toBe(f.catalogs[1]);
    for (const [method, input] of [
        ['motionWorkbenchState', {}], ['motionWorkbenchResource', { resourceId: 'bundle', offset: 0 }],
        ['motionWorkbenchOperation', { route: 'rename', body: { title: 'foreign edit' } }], ['motionWorkbenchClose', {}],
    ] as const) expect(await f.call('two', method, { ...input, bindingId: binding(1) })).toMatchObject({ ok: false, error: { code: 'BINDING_NOT_FOUND' } });
    expect(f.editors[0].operation).not.toHaveBeenCalled(); expect(f.editors[0].close).not.toHaveBeenCalled();
    expect(await f.call('one', 'motionWorkbenchState', { bindingId: binding(1) })).toMatchObject({ ok: true });
});

it.each(['cwd', 'key', 'archive', 'resolver-failure'])('invalidates an old scope before a modification when its %s changes', async kind => {
    const f = await fixture(); await f.openProject();
    if (kind === 'cwd') f.sessions.one.metadata.path = f.next;
    if (kind === 'key') { f.sessions.one.authority = 'new-retained-key'; f.retained.one = 'new-retained-key'; }
    if (kind === 'archive') f.sessions.one.metadata.lifecycleState = 'archiveRequested';
    if (kind === 'resolver-failure') f.resolve.mockRejectedValueOnce(new Error('Cannot decrypt this session'));
    expect(await f.call('one', 'motionWorkbenchOperation', { bindingId: binding(1), route: 'rename', body: { title: 'must not apply' } })).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    expect(f.editors[0].operation).not.toHaveBeenCalled(); expect(f.editors[0].dispose).toHaveBeenCalledOnce();
    expect(await f.call('one', 'motionWorkbenchState', { bindingId: binding(1) })).toMatchObject({ ok: false, error: { code: 'BINDING_NOT_FOUND' } });
    expect(await f.call('one', 'motionWorkbenchClose', { bindingId: binding(1) })).toEqual(ok({ closed: true }));
});

it('allows cleanup of its old binding while the current metadata is archived or the server cannot be read', async () => {
    const f = await fixture(); await f.openProject();
    f.sessions.one.metadata.lifecycleState = 'archived'; f.resolve.mockRejectedValue(new Error('Server is offline'));
    expect(await f.call('one', 'motionWorkbenchClose', { bindingId: binding(1) })).toEqual(ok({ closed: true }));
    expect(f.resolve).toHaveBeenCalledTimes(2); expect(f.editors[0].close).toHaveBeenCalledOnce();
});

it('rejects directory replacement on an existing binding without consulting remote session metadata', async () => {
    const f = await fixture(); await f.openProject();
    await rename(f.root, f.root + '-old'); await mkdir(f.root);
    expect(await f.call('one', 'motionWorkbenchState', { bindingId: binding(1) })).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    expect(f.resolve).toHaveBeenCalledTimes(2); expect(f.editors[0].state).not.toHaveBeenCalled(); expect(f.editors[0].dispose).toHaveBeenCalledOnce();
});

it('does not retain a late opening result after the authority changes and returns its budget', async () => {
    const f = await fixture({ bindings: 1 });
    let finish!: (value: unknown) => void, started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    f.setOpen(async () => { started(); return new Promise(resolve => { finish = resolve; }); });
    const pending = f.openProject(); await entered;
    f.sessions.one.authority = 'replacement-key'; f.retained.one = 'replacement-key'; finish(ok({ bindingId: binding(1) }));
    expect(await pending).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    expect(f.editors[0].dispose).toHaveBeenCalledOnce();
    f.setOpen(undefined);
    expect(await f.openProject('one', binding(2))).toMatchObject({ ok: true });
});

it('bounds retained session scopes, reclaims only idle scopes and never evicts an active editor', async () => {
    const f = await fixture({ sessions: 1, bindings: 1 });
    await f.call('one', 'motionWorkbenchList'); await f.call('two', 'motionWorkbenchList');
    expect(f.editors[0].dispose).toHaveBeenCalledOnce();
    await f.openProject('two', binding(1));
    expect(await f.openProject('one', binding(2))).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect(f.editors[1].dispose).not.toHaveBeenCalled();
    await f.call('two', 'motionWorkbenchClose', { bindingId: binding(1) });
    expect(await f.openProject('one', binding(2))).toMatchObject({ ok: true });
});

it('reserves the machine binding budget before native opening finishes', async () => {
    const f = await fixture({ bindings: 1 }); let finish!: (value: unknown) => void, entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    f.setOpen(async () => { entered(); return new Promise(resolve => { finish = resolve; }); });
    const pending = f.openProject('one', binding(1)); await started;
    expect(await f.openProject('two', binding(2))).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    finish(ok({ bindingId: binding(1) })); expect(await pending).toMatchObject({ ok: true });
});

it('publishes only a ready binding owned by that conversation and suppresses events after close/dispose', async () => {
    const f = await fixture(); await f.openProject();
    f.editors[0].changed?.(binding(2), 1); expect(f.changed).not.toHaveBeenCalled();
    f.editors[0].changed?.(binding(1), 2); expect(f.changed).toHaveBeenCalledExactlyOnceWith({ sessionId: 'one', bindingId: binding(1), sequence: 2 });
    await f.call('one', 'motionWorkbenchClose', { bindingId: binding(1) });
    f.editors[0].changed?.(binding(1), 3); expect(f.changed).toHaveBeenCalledOnce();
    f.host.dispose(); f.editors[0].changed?.(binding(1), 4); expect(f.changed).toHaveBeenCalledOnce();
    expect(f.editors[0].dispose).toHaveBeenCalledOnce();
    expect(await f.openProject()).toMatchObject({ ok: false, error: { code: 'BINDING_NOT_FOUND' } });
});

it.each(['changed', 'missing'])('rejects a cached resource binding immediately when retained authority is %s without HTTP', async kind => {
    const f = await fixture(); await f.openProject();
    f.retained.one = kind === 'missing' ? undefined : 'replaced-key';
    expect(await f.call('one', 'motionWorkbenchResource', { bindingId: binding(1), resourceId: 'bundle', offset: 0 })).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    expect(f.resolve).toHaveBeenCalledTimes(2); expect(f.editors[0].resource).not.toHaveBeenCalled(); expect(f.editors[0].dispose).toHaveBeenCalledOnce();
});
it.each(['success', 'failure'])('does not let a late old authority %s dispose a replacement runtime', async kind => {
    const f = await fixture(); await f.openProject();
    const old = { ...f.sessions.one, metadata: { ...f.sessions.one.metadata } };
    let finish!: (value: MotionMachineSession) => void, reject!: (error: Error) => void, entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    f.resolve.mockImplementationOnce(async () => { entered(); return new Promise((resolve, fail) => { finish = resolve; reject = fail; }); });
    const stale = f.call('one', 'motionWorkbenchOperation', { bindingId: binding(1), route: 'rename', body: { title: 'stale' } });
    await started; f.sessions.one.authority = 'new-owner'; f.retained.one = 'new-owner';
    expect(await f.call('one', 'motionWorkbenchList')).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    expect(await f.openProject('one', binding(2))).toMatchObject({ ok: true });
    kind === 'success' ? finish(old) : reject(new Error('Old key lookup failed'));
    expect(await stale).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    expect(f.editors[1].dispose).not.toHaveBeenCalled(); expect(f.editors[0].operation).not.toHaveBeenCalled();
    expect(await f.call('one', 'motionWorkbenchState', { bindingId: binding(2) })).toMatchObject({ ok: true });
});

it('does not return delayed resource bytes after the retained owner is revoked', async () => {
    const f = await fixture(); await f.openProject();
    let finish!: (value: any) => void, entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.editors[0].resource).mockImplementationOnce(async () => { entered(); return new Promise(resolve => { finish = resolve; }); });
    const pending = f.call('one', 'motionWorkbenchResource', { bindingId: binding(1), resourceId: 'bundle', offset: 0 });
    await started; f.retained.one = undefined; finish(ok({ dataBase64: 'private bytes' }));
    expect(await pending).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
    expect(f.resolve).toHaveBeenCalledTimes(2); expect(f.editors[0].dispose).toHaveBeenCalledOnce();
});

it('accepts task activity only from the current worker and releases that owner after archival', async () => {
 const f = await fixture(); f.sessions.one.metadata.hostPid = 123;
 expect(await f.host.activity({ sessionId: 'one', busy: true, workerPid: 999 })).toMatchObject({ ok: false });
 expect(f.editors).toHaveLength(0);
 expect(await f.host.activity({ sessionId: 'one', busy: true, workerPid: 123 })).toMatchObject({ ok: true });
 expect(f.editors[0].activity).toHaveBeenCalledWith(true, []);
 f.sessions.one.metadata.lifecycleState = 'archived';
 expect(await f.host.activity({ sessionId: 'one', busy: false, workerPid: 123 })).toMatchObject({ ok: true });
 expect(f.editors[0].activity).toHaveBeenLastCalledWith(false);
});
it('does not release new worker activity when an old worker sends its late completion', async () => {
 const f = await fixture(); f.sessions.one.metadata.hostPid = 123;
 await f.host.activity({ sessionId: 'one', busy: true, workerPid: 123 });
 f.sessions.one.metadata.hostPid = 456;
 await f.host.activity({ sessionId: 'one', busy: true, workerPid: 456 });
 expect(await f.host.activity({ sessionId: 'one', busy: false, workerPid: 123 })).toMatchObject({ ok: false });
 expect(f.editors[0].activity).not.toHaveBeenCalledWith(false);
});

it('does not evict a task lease after its last viewer closes when the runtime cache fills', async () => {
 const f = await fixture({ sessions: 1 }); f.sessions.one.metadata.hostPid = 123;
 await f.openProject(); await f.host.activity({ sessionId: 'one', busy: true, workerPid: 123 });
 await f.call('one', 'motionWorkbenchClose', { bindingId: binding(1) });
 expect(await f.call('two', 'motionWorkbenchList')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
 expect(f.editors[0].dispose).not.toHaveBeenCalled();
 await f.host.activity({ sessionId: 'one', busy: false, workerPid: 123 });
 expect(await f.call('two', 'motionWorkbenchList')).toMatchObject({ ok: true });
 expect(f.editors[0].dispose).toHaveBeenCalledOnce();
});

it('renews only the retained in-memory owner without filesystem checks', async () => {
 const f = await fixture(); await f.openProject();
 await rename(f.root, f.root + '-moved');
 const reads = f.resolve.mock.calls.length;
 for (let index = 0; index < 3; index++) expect(await f.call('one', 'motionWorkbenchRetain', { bindingId: binding(1) })).toMatchObject({ ok: true });
 expect(f.resolve).toHaveBeenCalledTimes(reads);
 expect(await f.call('one', 'motionWorkbenchState', { bindingId: binding(1) })).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_ALLOWED' } });
});
it('cannot make a replacement worker evictable when an earlier idle release finishes late', async () => {
 const f = await fixture({ sessions: 1 }); f.sessions.one.metadata.hostPid = 123;
 await f.openProject(); await f.host.activity({ sessionId: 'one', busy: true, workerPid: 123 });
 await f.call('one', 'motionWorkbenchClose', { bindingId: binding(1) });
 let finish!: () => void, started!: () => void; const began = new Promise<void>(done => { started = done; });
 f.editors[0].activity = vi.fn(async (active: boolean) => { if (!active) { started(); await new Promise<void>(done => { finish = done; }); } return { ok: true as const, value: { updated: true as const } }; });
 const idle = f.host.activity({ sessionId: 'one', busy: false, workerPid: 123 }); await began;
 f.sessions.one.metadata.hostPid = 456;
 expect(await f.host.activity({ sessionId: 'one', busy: true, workerPid: 456 })).toMatchObject({ ok: true });
 finish(); await idle;
 expect(await f.call('two', 'motionWorkbenchList')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
 expect(f.editors[0].dispose).not.toHaveBeenCalled();
});
