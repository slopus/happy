import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import sodium from 'libsodium-wrappers';
import { encryptBlob } from '@/encryption/blob';
import { loadToolPayload } from './loadToolPayload';
const mocks = vi.hoisted(() => ({ download: vi.fn(), current: true, token: 'a', key: new Uint8Array(32) }));
vi.mock('./sync', () => ({ sync: { getCredentials: () => ({ token: mocks.token }), encryption: { getSessionBlobKey: () => mocks.key } } }));
vi.mock('./apiAttachments', () => ({ downloadEncryptedAttachment: mocks.download }));
vi.mock('./attachmentCacheContext', () => ({ captureAttachmentContext: () => ({ isCurrent: () => mocks.current, assertCurrent: async () => { if (!mocks.current) throw new Error('expired'); } }) }));
vi.mock('@/encryption/libsodium.lib', async () => {
    const mod = await import('libsodium-wrappers');
    const s = mod.default ?? mod;
    await s.ready;
    return { default: s };
});
vi.mock('expo-crypto', async () => {
    const { createHash } = await import('node:crypto');
    return { CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, getRandomBytes: (n: number) => new Uint8Array(require('node:crypto').randomBytes(n)), digest: async (_algorithm: string, bytes: Uint8Array) => new Uint8Array(createHash('sha256').update(bytes).digest()).buffer };
});
const bytes = new TextEncoder().encode(JSON.stringify({ stdout: '完整原文'.repeat(3000), code: 0 }));
const descriptor = () => ({ version: 1 as const, encoding: 'json' as const, ref: 'sessions/s1/attachments/tool.enc', byteLength: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') });
beforeAll(async () => { await sodium.ready; });
beforeEach(() => { vi.clearAllMocks(); mocks.current = true; mocks.token = 'a'; mocks.download.mockResolvedValue(encryptBlob(bytes, mocks.key)); });
describe('on-demand encrypted tool originals', () => {
    it('restores complete UTF8 JSON including content absent from the preview', async () => {
        expect(await loadToolPayload('s1', descriptor())).toEqual(JSON.parse(new TextDecoder().decode(bytes)));
        expect(mocks.download).toHaveBeenCalledOnce();
    });
    it.each(['length', 'digest'] as const)('rejects a mismatched %s', async kind => {
        const ref = descriptor();
        if (kind === 'length') ref.byteLength++; else ref.sha256 = '0'.repeat(64);
        await expect(loadToolPayload('s1', ref)).rejects.toThrow(/mismatch/);
    });
    it('rejects foreign and malformed references before fetching', async () => {
        await expect(loadToolPayload('other', descriptor())).rejects.toThrow();
        await expect(loadToolPayload('s1', { ...descriptor(), ref: 'sessions/s1/attachments/../secret' })).rejects.toThrow();
        expect(mocks.download).not.toHaveBeenCalled();
    });
    it('rejects a late download after account/session invalidation', async () => {
        mocks.download.mockImplementation(async () => { mocks.current = false; return encryptBlob(bytes, mocks.key); });
        await expect(loadToolPayload('s1', descriptor())).rejects.toThrow('expired');
    });
    it('rejects a late download after credential rotation', async () => {
        mocks.download.mockImplementation(async () => { mocks.token = 'b'; return encryptBlob(bytes, mocks.key); });
        await expect(loadToolPayload('s1', descriptor())).rejects.toThrow(/expired/);
    });
    it('does not start after cancellation and permits an explicit fresh retry', async () => {
        const controller = new AbortController(); controller.abort();
        await expect(loadToolPayload('s1', descriptor(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
        expect(mocks.download).not.toHaveBeenCalled();
        await expect(loadToolPayload('s1', descriptor())).resolves.toBeDefined();
    });
});

it('rejects the wrong session key without showing corrupt content', async () => {
    mocks.download.mockResolvedValue(encryptBlob(bytes, new Uint8Array(32).fill(7)));
    await expect(loadToolPayload('s1', descriptor())).rejects.toThrow('decryption failed');
});

it('discards a transfer cancelled while its bytes are in flight', async () => {
    const controller = new AbortController();
    mocks.download.mockImplementation(async () => { controller.abort(); return encryptBlob(bytes, mocks.key); });
    await expect(loadToolPayload('s1', descriptor(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});
