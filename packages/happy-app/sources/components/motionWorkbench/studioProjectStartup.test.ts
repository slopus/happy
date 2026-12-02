import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MotionWorkbenchRequests } from '@slopus/happy-wire';
import { studioResourceCache } from './studioResourceCache.web';

const state = vi.hoisted(() => ({ rpc: vi.fn(), sessions: {} as Record<string, { metadata: { machineId: string; path: string } }> }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => true, getRuntimeAccountSelection: () => ({ key: 'account', scope: 'private', generation: 'generation' }) }));
vi.mock('@/sync/serverConfig', () => ({ getServerUrl: () => 'https://paws.invalid' }));
vi.mock('@/sync/storage', () => ({ storage: { getState: () => ({ sessions: state.sessions }) } }));
vi.mock('@/sync/motionWorkbench.web', () => ({ motionWorkbenchRequest: state.rpc }));
import { attachMotionProjectStartup, warmMotionProject } from './studioProjectStartup.web';

const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const projectPath = '/owned/movie';
const bundle = gzipSync(JSON.stringify({ script: 'const studio = true;', css: '', licenseText: 'GPL', runtimeVersion: '0.1.8' }));
const picture = Buffer.from('immutable picture'), assetId = digest(picture);
beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
        getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) });
    state.rpc.mockReset(); studioResourceCache.clear();
    state.sessions = { session: { metadata: { machineId: 'machine', path: '/owned' } },
        another: { metadata: { machineId: 'machine', path: '/another-workspace' } }, third: { metadata: { machineId: 'machine', path: '/third-workspace' } } };
});
afterEach(() => { studioResourceCache.clear(); vi.unstubAllGlobals(); });
function transport() {
    let release!: () => void, entered!: () => void, closed!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    const cleanup = new Promise<void>(resolve => { closed = resolve; });
    const calls = { opens: [] as string[], openSessions: [] as string[], resources: [] as string[], closes: [] as string[], revision: 1, failCloses: 0 };
    state.rpc.mockImplementation(async (_session, method, input) => {
        if (method === 'motionWorkbenchOpen') {
            const { bindingId } = MotionWorkbenchRequests.motionWorkbenchOpen.parse(input);
            calls.opens.push(bindingId!);
            calls.openSessions.push(_session);
            return { bindingId, projectId: digest(JSON.stringify(['motionharness', projectPath])), projectPath, runtimeVersion: '0.1.8',
                state: { document: { revision: calls.revision } }, assets: [{ id: assetId, mime: 'image/png', bytes: picture.length }],
                bundle: { bytes: bundle.length, encoding: 'gzip', sha256: digest(bundle) } };
        }
        if (method === 'motionWorkbenchResource') {
            const request = MotionWorkbenchRequests.motionWorkbenchResource.parse(input);
            calls.resources.push(request.resourceId);
            const bytes = request.resourceId === 'bundle' ? bundle : picture;
            if (request.resourceId !== 'bundle') { entered(); await blocked; }
            return { offset: request.offset, totalBytes: bytes.length, dataBase64: bytes.subarray(request.offset, request.offset + 256 * 1024).toString('base64'), done: request.offset + 256 * 1024 >= bytes.length };
        }
        if (method === 'motionWorkbenchClose') {
            calls.closes.push(input.bindingId);
            if (calls.failCloses-- > 0) throw new Error('Execution service temporarily unavailable');
            closed(); return { closed: true };
        }
        throw new Error('Unexpected editor request');
    });
    return { calls, release, started, cleanup };
}

it('shares an authorized background transfer with the attached editor without a duplicate binding or asset read', async () => {
    const f = transport(), preparing = warmMotionProject('session', projectPath);
    await f.started;
    const editor = attachMotionProjectStartup('session', projectPath);
    f.release();
    const result = await editor.result; await preparing;
    expect(f.calls.opens).toHaveLength(1);
    expect(f.calls.resources).toEqual(['bundle', 'asset:' + assetId]);
    expect(Buffer.from(result.assets[0].bytes)).toEqual(picture);
    expect(f.calls.closes).toHaveLength(0);
    await editor.cancel(); editor.detach();
});

it('closes a completed background binding and reopens fresh state using the verified warm resources', async () => {
    const f = transport(), preparing = warmMotionProject('session', projectPath);
    await f.started; f.release(); await preparing; await f.cleanup;
    expect(f.calls.closes).toEqual([f.calls.opens[0]]);
    f.calls.revision = 2;
    const editor = attachMotionProjectStartup('session', projectPath), result = await editor.result;
    expect(f.calls.opens).toHaveLength(2); expect(f.calls.opens[1]).not.toBe(f.calls.opens[0]);
    expect(result.descriptor.state).toEqual({ document: { revision: 2 } });
    expect(f.calls.resources).toEqual(['bundle', 'asset:' + assetId]);
    expect(Buffer.from(result.assets[0].bytes)).toEqual(picture);
    await editor.cancel(); editor.detach();
});

it('lets an explicitly cancelled editor leave and revalidates failed remote cleanup before a fresh open', async () => {
    const f = transport(), editor = attachMotionProjectStartup('session', projectPath);
    await f.started; f.release(); await editor.result;
    f.calls.failCloses = 1;
    await expect(editor.cancel()).resolves.toBeUndefined(); editor.detach();
    const returned = attachMotionProjectStartup('session', projectPath);
    await returned.result;
    expect(f.calls.opens).toHaveLength(2);
    expect(f.calls.closes).toEqual([f.calls.opens[0], f.calls.opens[0]]);
    await returned.cancel(); returned.detach();
});

it('keeps bindings session-owned while other authorized workspaces reuse the same project resources', async () => {
    const f = transport(), first = attachMotionProjectStartup('session', projectPath);
    await f.started; f.release(); await first.result;
    f.calls.revision = 2;
    const second = attachMotionProjectStartup('another', '/alias-to-movie'), opened = await second.result;
    expect(f.calls.opens).toHaveLength(2); expect(f.calls.opens[0]).not.toBe(f.calls.opens[1]);
    expect(f.calls.openSessions).toEqual(['session', 'another']);
    expect(opened.descriptor.state).toEqual({ document: { revision: 2 } });
    expect(f.calls.resources).toEqual(['bundle', 'asset:' + assetId]);
    state.sessions.session.metadata.path = '/changed-workspace';
    await first.cancel(); first.detach();
    const third = attachMotionProjectStartup('third', projectPath); await third.result;
    expect(f.calls.resources).toEqual(['bundle', 'asset:' + assetId]);
    await second.cancel(); second.detach(); await third.cancel(); third.detach();
});
