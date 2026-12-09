import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { openLocalHistory } from './localHistoryStore';
import { downloadEncryptedAttachment } from './apiAttachments';
vi.mock('./serverConfig', () => ({ getServerUrl: () => 'https://api.test' }));
vi.mock('@/utils/parseToken', () => ({ parseToken: (token: string) => token }));
vi.mock('./uploadFormFile', () => ({ appendFormFile: vi.fn() }));
const credentials = { token: 'account', secret: 'secret' };
const descriptor = () => new Response(JSON.stringify({ downloadUrl: 'https://oss.test/signed' }));
describe('encrypted attachment download persistence', () => {
    beforeEach(() => { globalThis.indexedDB = new IDBFactory(); globalThis.IDBKeyRange = IDBKeyRange; });
    afterEach(() => vi.unstubAllGlobals());
    it('coalesces byte GETs across variants and skips signature/OSS after reopening the archive', async () => {
        const h = (await openLocalHistory('https://api.test|account'))!;
        const network = vi.fn().mockImplementation(async (url: string) => url.includes('request-download') ? descriptor() : new Response(new Uint8Array([1, 2, 3])));
        vi.stubGlobal('fetch', network);
        const results = await Promise.all([downloadEncryptedAttachment(credentials, 's', 'ref'), downloadEncryptedAttachment(credentials, 's', 'ref')]);
        expect(results).toEqual([new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])]);
        expect(network).toHaveBeenCalledTimes(2);
        h.close();
        const reopened = (await openLocalHistory('https://api.test|account'))!;
        network.mockClear();
        expect(await downloadEncryptedAttachment(credentials, 's', 'ref')).toEqual(new Uint8Array([1, 2, 3]));
        expect(network).not.toHaveBeenCalled(); reopened.close();
    });
    it('does not repopulate or deliver a delayed download after another handle deletes the session', async () => {
        const h = (await openLocalHistory('https://api.test|account'))!;
        let complete!: (value: Response) => void;
        const started = new Promise<void>(resolve => {
            vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => {
                if (url.includes('request-download')) return descriptor();
                resolve(); return new Promise<Response>(r => { complete = r; });
            }));
        });
        const downloading = downloadEncryptedAttachment(credentials, 'deleted', 'ref');
        await started;
        const other = (await openLocalHistory('https://api.test|account'))!;
        await other.deleteSession('deleted');
        complete(new Response(new Uint8Array([9])));
        await expect(downloading).rejects.toThrow('Attachment context expired');
        expect(await h.readAttachment('deleted', 'ref')).toBeNull(); h.close(); other.close();
    });
});

it('bounds a requested tool download and lets explicit retry start a fresh transfer', async () => {
    vi.useFakeTimers();
    let firstSignal: AbortSignal | undefined;
    let started!: () => void;
    const pending = new Promise<void>(resolve => { started = resolve; });
    let attempts = 0;
    const network = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
        if (url.includes('request-download')) return descriptor();
        attempts++;
        if (attempts === 1) { firstSignal = options?.signal as AbortSignal; started(); return new Promise(() => {}); }
        return new Response(new Uint8Array([1, 2, 3]));
    });
    vi.stubGlobal('fetch', network);
    const result = downloadEncryptedAttachment(credentials, 'bounded-tool', 'tool-ref', { timeoutMs: 50, maxBytes: 100 });
    const rejection = expect(result).rejects.toThrow('timed out');
    await pending; await vi.advanceTimersByTimeAsync(51); await rejection;
    expect(firstSignal?.aborted).toBe(true);
    expect(await downloadEncryptedAttachment(credentials, 'bounded-tool', 'tool-ref', { timeoutMs: 50, maxBytes: 100 })).toEqual(new Uint8Array([1, 2, 3]));
    expect(attempts).toBe(2);
    vi.useRealTimers(); vi.unstubAllGlobals();
});

it.each([undefined, '1'])('cancels oversized streaming bodies before arrayBuffer allocation (Content-Length: %s)', async length => {
    const cancelled = vi.fn();
    const stream = new ReadableStream({ start(controller) {
        controller.enqueue(Buffer.alloc(2)); controller.enqueue(Buffer.alloc(3));
    }, cancel: cancelled });
    const response = new Response(stream, { headers: length ? { 'content-length': length } : {} });
    const arrayBuffer = vi.spyOn(response, 'arrayBuffer');
    const network = vi.fn().mockImplementation(async (url: string) => url.includes('request-download') ? descriptor() : response);
    vi.stubGlobal('fetch', network);
    await expect(downloadEncryptedAttachment(credentials, `stream-${length ?? 'none'}`, 'ref', { maxBytes: 4 })).rejects.toThrow('size mismatch');
    expect(cancelled).toHaveBeenCalledOnce();
    expect(arrayBuffer).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
});
it('rejects an oversized declared body and cancels it before consumption', async () => {
    const cancelled = vi.fn();
    const response = new Response(new ReadableStream({ cancel: cancelled }), { headers: { 'content-length': '999' } });
    const arrayBuffer = vi.spyOn(response, 'arrayBuffer');
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => url.includes('request-download') ? descriptor() : response));
    await expect(downloadEncryptedAttachment(credentials, 'declared-too-large', 'ref', { maxBytes: 4 })).rejects.toThrow('size mismatch');
    expect(cancelled).toHaveBeenCalledOnce(); expect(arrayBuffer).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
});
it('assembles only a bounded completed stream and persists the exact bytes', async () => {
    const response = new Response(new ReadableStream({ start(controller) {
        controller.enqueue(Buffer.from([1, 2])); controller.enqueue(Buffer.from([3, 4])); controller.close();
    } }));
    const arrayBuffer = vi.spyOn(response, 'arrayBuffer');
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => url.includes('request-download') ? descriptor() : response));
    expect(Array.from(await downloadEncryptedAttachment(credentials, 'bounded-complete', 'ref', { maxBytes: 4 }))).toEqual([1, 2, 3, 4]);
    expect(arrayBuffer).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
});
