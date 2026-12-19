import React from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCodexModelCatalog } from './useCodexModelCatalog';

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/sync/ops', () => ({ machineGetCodexModelCatalog: mocks.read }));

let renderer: any;
let result: ReturnType<typeof useCodexModelCatalog>;
function Harness(props: Parameters<typeof useCodexModelCatalog>[0]) {
    result = useCodexModelCatalog(props);
    return null;
}
function deferred() {
    let resolve!: (v: any) => void;
    let reject!: (e: any) => void;
    const promise = new Promise<any>((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
}
const catalog = (id: string) => ({
    source: 'codex-native' as const,
    observedAt: Date.now(),
    models: [{ code: id, value: id, supportedEffortLevels: ['low', 'high', 'max'] }],
});

beforeEach(() => {
    mocks.read.mockReset();
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
    act(() => renderer?.unmount());
});

it('loads latest codex models, coalesces in-flight refresh, and refetches on explicit refresh', async () => {
    const first = deferred();
    mocks.read.mockReturnValueOnce(first.promise).mockResolvedValueOnce(catalog('gpt-6.3-astra'));
    await act(async () => {
        renderer = TestRenderer.create(<Harness machineId="mac" directory="/work" enabled />);
    });
    expect(result.loading).toBe(true);
    let coalesced!: Promise<void>;
    act(() => { coalesced = result.refresh(); });
    expect(mocks.read).toHaveBeenCalledTimes(1);
    await act(async () => { first.resolve(catalog('gpt-6.2-sol')); await coalesced; });
    expect(result.loading).toBe(false);
    expect(result.catalog?.models[0].code).toBe('gpt-6.2-sol');
    await act(async () => { await result.refresh(); });
    expect(result.catalog?.models[0].code).toBe('gpt-6.3-astra');
});

it('isolates catalogs across machines, accounts, and disabled states', async () => {
    const first = deferred();
    const second = deferred();
    mocks.read.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await act(async () => {
        renderer = TestRenderer.create(<Harness machineId="mac" directory="/work" accountScopeKey="acct-a" enabled />);
    });
    await act(async () => {
        renderer.update(<Harness machineId="mac" directory="/work" accountScopeKey="acct-b" expectedCodexAccountProfileId="acct-b" enabled />);
    });
    expect(result.catalog).toBeNull();
    await act(async () => { second.resolve(catalog('gpt-6.3-astra')); });
    await act(async () => { first.resolve(catalog('gpt-6.2-sol')); });
    expect(result.catalog?.models[0].code).toBe('gpt-6.3-astra');
    expect(mocks.read).toHaveBeenLastCalledWith('mac', '/work', { expectedCodexAccountProfileId: 'acct-b' });
    await act(async () => {
        renderer.update(<Harness machineId="mac" directory="/work" accountScopeKey="acct-b" enabled={false} />);
    });
    expect(result.catalog).toBeNull();
    expect(result.loading).toBe(false);
});

it('keeps previous snapshot and flags error when refresh fails', async () => {
    mocks.read.mockResolvedValueOnce(catalog('gpt-6.3-astra')).mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
        renderer = TestRenderer.create(<Harness machineId="mac" directory="/work" enabled />);
    });
    await act(async () => {
        await expect(result.refresh()).rejects.toThrow('offline');
    });
    expect(result.catalog?.models[0].code).toBe('gpt-6.3-astra');
    expect(result.loading).toBe(false);
    expect(result.error).toBe(true);
});

it('distinguishes unconstrained (undefined) from pinned-native (null) expected profile scopes', async () => {
    const first = deferred();
    const second = deferred();
    mocks.read.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await act(async () => {
        renderer = TestRenderer.create(<Harness machineId="mac" directory="/work" accountScopeKey={null} expectedCodexAccountProfileId={undefined} enabled />);
    });
    expect(mocks.read).toHaveBeenCalledTimes(1);
    await act(async () => {
        renderer.update(<Harness machineId="mac" directory="/work" accountScopeKey={null} expectedCodexAccountProfileId={null} enabled />);
    });
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(mocks.read).toHaveBeenLastCalledWith('mac', '/work', { expectedCodexAccountProfileId: null });
    await act(async () => { first.resolve(catalog('gpt-bound')); });
    expect(result.catalog).toBeNull();
    await act(async () => { second.resolve(catalog('gpt-native')); });
    expect(result.catalog?.models[0].code).toBe('gpt-native');
});
