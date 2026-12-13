import { afterEach, expect, it } from 'vitest';
import { mkdtemp, writeFile, mkdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decryptBlob, encodeBase64, encrypt } from '@/api/encryption';
import { RpcHandlerManager } from '@/api/rpc/RpcHandlerManager';
import { decodeBinaryRpcFrame } from '@/api/rpc/binaryRpcFrame';
import { createReadFileChunkHandler } from './readFileChunk';

let root: string;
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });

it('bounds each response, preserves bytes and rejects stale revisions or invalid ranges', async () => {
    root = await mkdtemp(join(tmpdir(), 'read-chunk-'));
    const path = join(root, 'film.mp4');
    const data = Buffer.alloc(700000, 37);
    await writeFile(path, data);
    const read = createReadFileChunkHandler(root, root);
    const first = await read({ path, offset: 0, length: 256 * 1024 });
    expect(first).toHaveProperty('success', true);
    if (!('success' in first) || !first.success) throw Error('expected legacy chunk');
    expect(first.totalSize).toBe(data.length);
    expect(Buffer.from(first.content, 'base64')).toEqual(data.subarray(0, 256 * 1024));
    expect(await read({ path, offset: -1, length: 1 })).toMatchObject({ success: false });
    expect(await read({ path, offset: 0, length: 256 * 1024 + 1 })).toMatchObject({ success: false });
    await writeFile(path, Buffer.alloc(10));
    expect(await read({ path, offset: 0, length: 10, revision: first.revision })).toMatchObject({ success: false });
    const scope = join(root, 'scope');
    await mkdir(scope);
    await symlink(path, join(scope, 'escape.mp4'));
    expect(await read({ path: join(scope, 'escape.mp4'), scopeRoot: scope, offset: 0, length: 10 })).toMatchObject({ success: false });
    expect(await read({ path: '/etc/passwd', offset: 0, length: 10 })).toMatchObject({ success: false });
});

it('streams zero-Base64 binary frames through RpcHandlerManager with ~1.0x wire size, maxBytes guard, empty files, and directory detection', async () => {
    root = await mkdtemp(join(tmpdir(), 'read-chunk-bin-'));
    const largePath = join(root, 'pnpm-lock.yaml');
    const emptyPath = join(root, 'empty.txt');
    const dirPath = join(root, 'folder');
    const chunkPayload = Buffer.alloc(256 * 1024);
    for (let i = 0; i < chunkPayload.length; i++) chunkPayload[i] = i % 251;
    await writeFile(largePath, Buffer.concat([chunkPayload, Buffer.from('tail-bytes')]));
    await writeFile(emptyPath, Buffer.alloc(0));
    await mkdir(dirPath);

    const key = new Uint8Array(32);
    for (let i = 0; i < 32; i++) key[i] = (i * 7 + 3) & 0xff;

    const manager = new RpcHandlerManager({
        scopePrefix: 'machine-1',
        encryptionKey: key,
        encryptionVariant: 'dataKey',
    });
    manager.registerHandler('readFileChunk', createReadFileChunkHandler(root, root));

    const requestParams = encodeBase64(encrypt(key, 'dataKey', {
        path: largePath,
        scopeRoot: root,
        offset: 0,
        length: 256 * 1024,
        maxBytes: 2 * 1024 * 1024,
        binary: true,
    }));
    const rawWire = await manager.handleRequest({ method: 'machine-1:readFileChunk', params: requestParams });
    expect(Buffer.isBuffer(rawWire)).toBe(true);
    // Encrypted binary chunk overhead must be tiny (header + 40-byte secretbox, zero Base64 inflation)
    expect((rawWire as Buffer).byteLength).toBeLessThan(256 * 1024 + 512);

    const decrypted = decryptBlob(rawWire as Buffer, key);
    expect(decrypted).not.toBeNull();
    const frame = decodeBinaryRpcFrame<{ success: boolean; offset: number; totalSize: number; revision: string }>(decrypted!);
    expect(frame).not.toBeNull();
    expect(frame!.success).toBe(true);
    expect(frame!.offset).toBe(0);
    expect(frame!.totalSize).toBe(256 * 1024 + 10);
    expect(Buffer.from(frame!.bytes)).toEqual(chunkPayload);

    // Empty 0-byte file succeeds cleanly in binary mode
    const emptyWire = await manager.handleRequest({
        method: 'machine-1:readFileChunk',
        params: encodeBase64(encrypt(key, 'dataKey', { path: emptyPath, offset: 0, length: 256 * 1024, binary: true })),
    });
    expect(Buffer.isBuffer(emptyWire)).toBe(true);
    const emptyFrame = decodeBinaryRpcFrame<{ success: boolean; totalSize: number }>(decryptBlob(emptyWire as Buffer, key)!);
    expect(emptyFrame?.success).toBe(true);
    expect(emptyFrame?.totalSize).toBe(0);
    expect(emptyFrame?.bytes.byteLength).toBe(0);

    // maxBytes rejects oversized files immediately as standard JSON error
    const read = createReadFileChunkHandler(root, root);
    expect(await read({ path: largePath, offset: 0, length: 1024, maxBytes: 1024, binary: true })).toEqual({
        success: false,
        error: 'File exceeds size limit',
    });

    // Directories return 'Not a regular file' so workspace readers route cleanly to listDirectory
    expect(await read({ path: dirPath, offset: 0, length: 1024, binary: true })).toEqual({
        success: false,
        error: 'Not a regular file',
    });
});
