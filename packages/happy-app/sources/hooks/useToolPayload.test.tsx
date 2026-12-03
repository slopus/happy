import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no local declarations.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToolPayload } from './useToolPayload';
import type { ToolCall } from '@/sync/typesMessage';
const mocks = vi.hoisted(() => ({ load: vi.fn(), generation: 0, listeners: new Set<() => void>() }));
vi.mock('@/sync/sync', () => ({ sync: { getCredentials: () => ({ token: 'a' }) } }));
vi.mock('@/sync/loadToolPayload', () => ({ loadToolPayload: mocks.load }));
vi.mock('@/sync/attachmentCacheContext', () => ({ attachmentCacheGeneration: () => mocks.generation,
    subscribeAttachmentCache: (fn: () => void) => { mocks.listeners.add(fn); return () => mocks.listeners.delete(fn); } }));
const blob = { version: 1 as const, encoding: 'json' as const, ref: 'sessions/s1/attachments/x.enc', sha256: 'a'.repeat(64), byteLength: 10000 };
const source: ToolCall = { callId: 'call', name: 'Bash', state: 'completed', input: { command: 'preview' }, result: 'preview', createdAt: 1, startedAt: 1, completedAt: 2, description: null };
let latest: ReturnType<typeof useToolPayload>;
function Probe({ tool = source, id = 's1' }: { tool?: ToolCall; id?: string }) { latest = useToolPayload(id, tool); return null; }
let renderer: any;
beforeEach(() => { vi.clearAllMocks(); mocks.generation = 0; (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(() => { act(() => renderer?.unmount()); renderer = null; });
describe('tool detail hydration lifecycle', () => {
    it('keeps old inline tools on the existing path with zero downloads', async () => {
        await act(async () => { renderer = TestRenderer.create(<Probe />); });
        expect(mocks.load).not.toHaveBeenCalled(); expect(latest.tool).toBe(source); expect(latest.loading).toBe(false);
    });
    it('shows the preview during download, then replaces both fields without mutating source', async () => {
        let resolveInput!: (value: unknown) => void;
        let resolveOutput!: (value: unknown) => void;
        mocks.load.mockReturnValueOnce(new Promise(resolve => { resolveInput = resolve; })).mockReturnValueOnce(new Promise(resolve => { resolveOutput = resolve; }));
        const tool = { ...source, inputBlob: blob, outputBlob: blob };
        await act(async () => { renderer = TestRenderer.create(<Probe tool={tool} />); });
        expect(latest.loading).toBe(true); expect(latest.tool).toBe(tool);
        await act(async () => { resolveInput({ command: 'original' }); resolveOutput('original output'); });
        expect(latest.tool).toMatchObject({ input: { command: 'original' }, result: 'original output' });
        expect(tool.result).toBe('preview');
    });
    it('keeps the preview on failure and loads originals only after explicit retry', async () => {
        mocks.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('full');
        await act(async () => { renderer = TestRenderer.create(<Probe tool={{ ...source, outputBlob: blob }} />); });
        expect(latest.error).toBe(true); expect(latest.tool.result).toBe('preview'); expect(mocks.load).toHaveBeenCalledOnce();
        await act(async () => { latest.retry(); });
        expect(latest.error).toBe(false); expect(latest.tool.result).toBe('full');
    });
    it('discards a late previous detail result and aborts its waiter when switching tools', async () => {
        let resolve!: (value: unknown) => void;
        mocks.load.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        await act(async () => { renderer = TestRenderer.create(<Probe tool={{ ...source, outputBlob: blob }} />); });
        const signal = mocks.load.mock.calls[0][2] as AbortSignal;
        await act(async () => { renderer.update(<Probe tool={source} />); });
        expect(signal.aborted).toBe(true);
        await act(async () => { resolve('stale full original'); });
        expect(latest.tool.result).toBe('preview');
    });
    it('clears plaintext after attachment/account generation changes', async () => {
        mocks.load.mockResolvedValueOnce('full').mockRejectedValueOnce(new Error('expired'));
        await act(async () => { renderer = TestRenderer.create(<Probe tool={{ ...source, outputBlob: blob }} />); });
        expect(latest.tool.result).toBe('full');
        await act(async () => { mocks.generation++; for (const fn of mocks.listeners) fn(); });
        expect(latest.tool.result).toBe('preview'); expect(latest.error).toBe(true);
    });
});
