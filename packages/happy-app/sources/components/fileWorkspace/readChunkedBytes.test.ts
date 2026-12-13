import { afterEach, expect, it, vi } from 'vitest';
import { readChunkedBytes } from './readChunkedBytes';

afterEach(() => vi.restoreAllMocks());

it('assembles legacy Base64 media bytes through bounded ranges without a whole-file response', async () => {
    const source = new Uint8Array(700000).fill(37);
    const read = vi.fn(async (offset: number, length: number) => ({
        success: true,
        content: Buffer.from(source.subarray(offset, offset + length)).toString('base64'),
        offset,
        totalSize: source.length,
        revision: 'same',
    }));
    expect(await readChunkedBytes(read)).toEqual(source);
    expect(read).toHaveBeenCalledTimes(3);
    expect(read.mock.calls.every(([, length]) => length <= 256 * 1024)).toBe(true);
});

it('assembles zero-Base64 binary chunks directly without calling atob and supports empty files', async () => {
    const atobSpy = vi.spyOn(globalThis, 'atob');
    const source = new Uint8Array(1536 * 1024); // 1.5 MB = 6 chunks of 256 KB
    for (let i = 0; i < source.length; i++) source[i] = i & 0xff;
    const read = vi.fn(async (offset: number, length: number) => ({
        success: true,
        bytes: source.subarray(offset, offset + length),
        offset,
        totalSize: source.length,
        revision: 'rev-bin',
    }));
    const assembled = await readChunkedBytes(read, { maxBytes: 2 * 1024 * 1024 });
    expect(Buffer.from(assembled).equals(Buffer.from(source))).toBe(true);
    expect(read).toHaveBeenCalledTimes(6);
    expect(atobSpy).not.toHaveBeenCalled();

    const emptyRead = vi.fn(async () => ({
        success: true,
        bytes: new Uint8Array(0),
        offset: 0,
        totalSize: 0,
        revision: 'rev-empty',
    }));
    expect(await readChunkedBytes(emptyRead)).toEqual(new Uint8Array(0));
    expect(emptyRead).toHaveBeenCalledTimes(1);
});

it('rejects changed files, oversized files on chunk 0, and cancellation before dispatch', async () => {
    const huge = vi.fn(async () => ({ success: true, bytes: new Uint8Array(0), offset: 0, totalSize: 20 * 1024 * 1024, revision: 'same' }));
    await expect(readChunkedBytes(huge)).rejects.toThrow('File exceeds size limit');
    expect(huge).toHaveBeenCalledTimes(1);

    const overTextLimit = vi.fn(async () => ({ success: true, bytes: new Uint8Array(256 * 1024), offset: 0, totalSize: 2 * 1024 * 1024 + 1, revision: 'same' }));
    await expect(readChunkedBytes(overTextLimit, { maxBytes: 2 * 1024 * 1024 })).rejects.toThrow('File exceeds size limit');
    expect(overTextLimit).toHaveBeenCalledTimes(1);

    const changed = vi.fn(async (offset: number) => ({
        success: true,
        content: Buffer.alloc(256 * 1024).toString('base64'),
        offset,
        totalSize: 700000,
        revision: offset ? 'changed' : 'same',
    }));
    await expect(readChunkedBytes(changed)).rejects.toThrow('File changed during read');

    const abort = new AbortController();
    abort.abort();
    const read = vi.fn();
    await expect(readChunkedBytes(read, abort.signal)).rejects.toThrow('Read aborted');
    expect(read).not.toHaveBeenCalled();
});
