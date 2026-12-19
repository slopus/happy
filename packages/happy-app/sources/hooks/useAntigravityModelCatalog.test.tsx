import React from 'react';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAntigravityModelCatalog } from './useAntigravityModelCatalog';
import { setFirstSubmissionScope, clearFirstSubmissionScope } from '@/sync/firstSubmissionScope';
const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/sync/ops', () => ({ machineGetAntigravityModelCatalog: mocks.read }));
let renderer: any, result: ReturnType<typeof useAntigravityModelCatalog>;
function Harness(props: { machineId: string; directory: string; enabled: boolean }) {
    result = useAntigravityModelCatalog(props);
    return null;
}
function deferred() {
    let resolve!: (v: any) => void;
    let reject!: (e: any) => void;
    const promise = new Promise<any>((a, b) => {
        resolve = a;
        reject = b;
    });
    return { promise, resolve, reject };
}
const catalog = (id: string) => ({ source: 'antigravity-native', observedAt: Date.now(), models: [{ code: id, value: id }] });
beforeEach(() => {
    mocks.read.mockReset();
    setFirstSubmissionScope('one', 'https://one');
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
    act(() => renderer?.unmount());
    clearFirstSubmissionScope();
});
it('discovers on selection once, coalesces an open menu, then refreshes only on another user action', async () => {
    const first = deferred();
    mocks.read.mockReturnValueOnce(first.promise).mockResolvedValueOnce(catalog('future'));
    await act(async () => {
        renderer = TestRenderer.create(<Harness machineId="m" directory="/work" enabled />);
    });
    expect(result.loading).toBe(true);
    let open!: Promise<void>;
    act(() => {
        open = result.refresh();
    });
    expect(mocks.read).toHaveBeenCalledTimes(1);
    await act(async () => {
        first.resolve(catalog('current'));
        await open;
    });
    expect(result.catalog?.models[0].code).toBe('current');
    expect(result.loading).toBe(false);
    await act(async () => {
        await result.refresh();
    });
    expect(result.catalog?.models[0].code).toBe('future');
});
it('ignores late machine/directory replies and new accounts cannot reuse a prior catalog', async () => {
    const old = deferred(),
        next = deferred(),
        account = deferred();
    mocks.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise).mockReturnValueOnce(account.promise);
    await act(async () => {
        renderer = TestRenderer.create(<Harness machineId="one" directory="/a" enabled />);
    });
    await act(async () => {
        renderer.update(<Harness machineId="two" directory="/b" enabled />);
    });
    expect(result.catalog).toBeNull();
    await act(async () => {
        next.resolve(catalog('two'));
        old.resolve(catalog('one'));
    });
    expect(result.catalog?.models[0].code).toBe('two');
    await act(async () => {
        setFirstSubmissionScope('new', 'https://two');
    });
    expect(result.catalog).toBeNull();
    expect(result.loading).toBe(true);
    await act(async () => {
        account.resolve(catalog('new'));
    });
    expect(result.catalog?.models[0].code).toBe('new');
});
it('exposes failure without erasing the last valid snapshot and permits explicit retry', async () => {
    mocks.read
        .mockResolvedValueOnce(catalog('old'))
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockResolvedValueOnce(catalog('new'));
    await act(async () => {
        renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />);
    });
    await act(async () => {
        await expect(result.refresh()).rejects.toThrow('unavailable');
    });
    expect(result.catalog?.models[0].code).toBe('old');
    expect(result.error).toBe(true);
    expect(result.loading).toBe(false);
    await act(async () => {
        await result.refresh();
    });
    expect(result.error).toBe(false);
    expect(result.catalog?.models[0].code).toBe('new');
});

it('keeps a same-machine snapshot across directories without waiting for discovery', async () => {
    const next = deferred();
    mocks.read.mockResolvedValueOnce(catalog('old')).mockReturnValueOnce(next.promise);
    await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />); });
    await act(async () => { renderer.update(<Harness machineId="m" directory="/b" enabled />); });
    expect(result.catalog?.models[0].code).toBe('old');
    expect(result.loading).toBe(false);
});
it('validates cached identity on menu actions without forcing native discovery', async () => {
    mocks.read.mockResolvedValue(catalog('current'));
    await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />); });
    await act(async () => { await result.ensureFresh(); await result.ensureFresh(); });
    expect(mocks.read.mock.calls).toEqual([['m', '/a'], ['m', '/a'], ['m', '/a']]);
});
it('shows an expired snapshot immediately and receives the fresh catalog from one follow-up', async () => {
    const fresh = deferred();
    mocks.read.mockResolvedValueOnce({ ...catalog('old'), directory: '/a', observedAt: Date.now() - 600_000 }).mockReturnValueOnce(fresh.promise);
    await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />); });
    expect(result.catalog?.models[0].code).toBe('old');
    expect(result.loading).toBe(false);
    expect(mocks.read).toHaveBeenLastCalledWith('m', '/a', { refresh: true, expectedObservedAt: expect.any(Number) });
    await act(async () => { fresh.resolve(catalog('new')); });
    expect(result.catalog?.models[0].code).toBe('new');
    expect(mocks.read).toHaveBeenCalledTimes(2);
});

it('treats a prewarmed snapshot from another directory as optimistic until one fresh read completes', async () => {
    const actual = deferred();
    mocks.read.mockResolvedValueOnce({ ...catalog('home'), directory: '/home' }).mockReturnValueOnce(actual.promise);
    await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/project" enabled />); });
    expect(result.catalog?.models[0].code).toBe('home');
    expect(result.verified).toBe(false);
    await act(async () => { actual.resolve({ ...catalog('project'), directory: '/project' }); });
    expect(result.catalog?.models[0].code).toBe('project');
    expect(result.verified).toBe(true);
    expect(mocks.read).toHaveBeenCalledTimes(2);
});
it('coalesces rapid directory edits and ignores the prior directory reply', async () => {
    vi.useFakeTimers();
    try {
        const old = deferred();
        mocks.read.mockReturnValueOnce(old.promise).mockResolvedValue(catalog('latest'));
        await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />); });
        await act(async () => { renderer.update(<Harness machineId="m" directory="/b" enabled />); });
        await act(async () => { renderer.update(<Harness machineId="m" directory="/c" enabled />); });
        expect(mocks.read).toHaveBeenCalledTimes(1);
        await act(async () => { await vi.advanceTimersByTimeAsync(200); });
        expect(mocks.read).toHaveBeenLastCalledWith('m', '/c');
        await act(async () => { old.resolve(catalog('old')); });
        expect(result.catalog?.models[0].code).toBe('latest');
        expect(mocks.read).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
});
it('retains the expired snapshot when its automatic refresh fails', async () => {
    mocks.read.mockResolvedValueOnce({ ...catalog('old'), directory: '/a', observedAt: Date.now() - 600_000 })
        .mockRejectedValueOnce(new Error('offline'));
    await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />); });
    expect(result.catalog?.models[0].code).toBe('old');
    expect(result.error).toBe(true);
    expect(result.loading).toBe(false);
});

it('validates a remounted cached snapshot through the daemon before trusting its native identity', async () => {
    const recheck = deferred();
    mocks.read.mockResolvedValueOnce({ ...catalog('account-old'), directory: '/a' }).mockReturnValueOnce(recheck.promise);
    await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />); });
    act(() => renderer.unmount());
    await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />); });
    expect(result.catalog?.models[0].code).toBe('account-old');
    expect(result.verified).toBe(false);
    expect(mocks.read.mock.calls).toEqual([['m', '/a'], ['m', '/a']]);
    await act(async () => { recheck.resolve({ ...catalog('account-new'), directory: '/a' }); });
    expect(result.catalog?.models[0].code).toBe('account-new');
    expect(result.verified).toBe(true);
});
it('uses the legacy discovery request for manual refresh on an older daemon', async () => {
    mocks.read.mockResolvedValueOnce(catalog('old')).mockResolvedValueOnce(catalog('new'));
    await act(async () => { renderer = TestRenderer.create(<Harness machineId="m" directory="/a" enabled />); });
    await act(async () => { await result.refresh(); });
    expect(mocks.read.mock.calls).toEqual([['m', '/a'], ['m', '/a']]);
    expect(result.catalog?.models[0].code).toBe('new');
});

it('deduplicates concurrent in-flight initial and follow-up refresh RPCs across mounted consumers', async () => {
    const initial = deferred();
    const refresh = deferred();
    mocks.read.mockReturnValueOnce(initial.promise).mockReturnValueOnce(refresh.promise);
    let r1!: ReturnType<typeof useAntigravityModelCatalog>;
    let r2!: ReturnType<typeof useAntigravityModelCatalog>;
    function DualHarness() {
        r1 = useAntigravityModelCatalog({ machineId: 'm', directory: '/shared', enabled: true });
        r2 = useAntigravityModelCatalog({ machineId: 'm', directory: '/shared', enabled: true });
        return null;
    }
    await act(async () => { renderer = TestRenderer.create(<DualHarness />); });
    expect(mocks.read).toHaveBeenCalledTimes(1);
    await act(async () => {
        initial.resolve({ ...catalog('stale'), directory: '/shared', observedAt: Date.now() - 600_000 });
    });
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(r1.catalog?.models[0].code).toBe('stale');
    expect(r2.catalog?.models[0].code).toBe('stale');
    await act(async () => {
        refresh.resolve({ ...catalog('fresh'), directory: '/shared' });
    });
    expect(r1.catalog?.models[0].code).toBe('fresh');
    expect(r2.catalog?.models[0].code).toBe('fresh');
});
