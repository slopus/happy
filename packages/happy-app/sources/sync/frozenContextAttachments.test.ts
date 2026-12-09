import { beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { PortableContextArchive } from '@slopus/happy-wire';
import { createFrozenAttachmentReader } from './frozenContextAttachments';
import { downloadEncryptedAttachment } from './apiAttachments';
import { decryptBlob } from '@/encryption/blob';
import { createMediaPlaybackSource } from './createMediaPlaybackSource';
import { resolveMediaAttachmentSource } from './resolveMediaAttachmentSource';
const runtime = vi.hoisted(() => ({ credentials: { token: 'account-token' }, encryption: {}, valid: true, contextValid: true }));
vi.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: async (_algorithm: unknown, text: string) => createHash('sha256').update(text).digest('hex') }));
vi.mock('./sync', () => ({ sync: { getCredentials: () => runtime.credentials, get encryption() { return runtime.encryption; } } }));
vi.mock('./apiAttachments', () => ({ downloadEncryptedAttachment: vi.fn() }));
vi.mock('@/encryption/blob', () => ({ decryptBlob: vi.fn() }));
vi.mock('./createMediaPlaybackSource', () => ({ createMediaPlaybackSource: vi.fn() }));
vi.mock('./resolveMediaAttachmentSource', () => ({ resolveMediaAttachmentSource: vi.fn() }));
vi.mock('./attachmentCacheContext', () => ({ captureAttachmentContext: () => ({ token: runtime.credentials.token,
    isCurrent: () => runtime.contextValid, assertCurrent: async () => { if (!runtime.contextValid) throw new Error('owner changed'); } }) }));
const sourceKey = Buffer.alloc(32, 9);
const release = vi.fn();
function archive(): PortableContextArchive {
    return { snapshot: { version: 1, id: 'snapshot', sourceSessionId: 'parent', rootSessionId: 'parent', heads: [], items: [
        { id: 'parent/1/0', sourceSessionId: 'parent', seq: 1, role: 'assistant', text: 'Saved image', attachments: [
            { id: 'image-1', sourceSessionId: 'parent', ref: 'sessions/parent/attachments/original.png', name: 'reference.png',
                size: 3, kind: 'image', mimeType: 'image/png', encrypted: true,
                storage: { sessionId: 'target', ref: 'sessions/target/attachments/copied-image' } },
        ] },
    ] }, blobKeys: { parent: sourceKey.toString('base64') } };
}
const reader = (value = archive()) => createFrozenAttachmentReader('target', value, () => { if (!runtime.valid) throw new Error('archive changed'); });
beforeEach(() => {
    vi.clearAllMocks(); runtime.credentials = { token: 'account-token' }; runtime.encryption = {}; runtime.valid = true; runtime.contextValid = true;
    vi.mocked(downloadEncryptedAttachment).mockResolvedValue(Buffer.alloc(43));
    vi.mocked(decryptBlob).mockReturnValue(Buffer.from([1, 2, 3]));
    vi.mocked(createMediaPlaybackSource).mockResolvedValue({ uri: 'blob:private-image', headers: {}, release });
    vi.mocked(resolveMediaAttachmentSource).mockResolvedValue({ uri: 'https://private-stream', headers: {}, release });
});
it('lists names without exposing keys or fetching bytes until explicitly opened', () => {
    const value = reader();
    expect(value.list('frozen:snapshot:parent/1/0')).toEqual([{ id: 'image-1', name: 'reference.png', size: 3, kind: 'image', mimeType: 'image/png' }]);
    expect(JSON.stringify(value.list('frozen:snapshot:parent/1/0'))).not.toContain(sourceKey.toString('base64'));
    expect(downloadEncryptedAttachment).not.toHaveBeenCalled();
    runtime.valid = false;
    expect(value.list('frozen:snapshot:parent/1/0')).toEqual([]);
});
it('loads retained target bytes while decrypting with the original source key', async () => {
    const source = await reader().resolve('image-1');
    expect(downloadEncryptedAttachment).toHaveBeenCalledWith(runtime.credentials, 'target', 'sessions/target/attachments/copied-image', { maxBytes: 43, timeoutMs: 120000 });
    expect(Array.from(vi.mocked(decryptBlob).mock.calls[0][1])).toEqual(Array.from(sourceKey));
    expect(createMediaPlaybackSource).toHaveBeenCalledWith(Buffer.from([1, 2, 3]), 'image/png', 'reference.png');
    expect(source.uri).toBe('blob:private-image');
    runtime.valid = false;
    expect(source.isCurrent?.()).toBe(false);
});
it('reads legacy retained copies first and falls back once only for a missing copy', async () => {
    const original = archive(); delete original.snapshot.items[0].attachments![0].storage;
    vi.mocked(downloadEncryptedAttachment).mockRejectedValueOnce(new Error('Attachment download failed: 404'));
    await reader(original).resolve('image-1');
    const hash = createHash('sha256').update('parent\0sessions/parent/attachments/original.png').digest('hex');
    expect(downloadEncryptedAttachment).toHaveBeenNthCalledWith(1, runtime.credentials, 'target', `sessions/target/attachments/retained-${hash}`, { maxBytes: 43, timeoutMs: 120000 });
    expect(downloadEncryptedAttachment).toHaveBeenNthCalledWith(2, runtime.credentials, 'parent', 'sessions/parent/attachments/original.png', { maxBytes: 43, timeoutMs: 120000 });
});
it.each(['request-download failed: 401', 'Attachment download network error'])('does not fall back on %s', async message => {
    const original = archive(); delete original.snapshot.items[0].attachments![0].storage;
    vi.mocked(downloadEncryptedAttachment).mockRejectedValueOnce(new Error(message));
    await expect(reader(original).resolve('image-1')).rejects.toThrow(message);
    expect(downloadEncryptedAttachment).toHaveBeenCalledTimes(1);
});
it('rejects unknown manifest ids and invalid storage paths before downloading', async () => {
    await expect(reader().resolve('untrusted-id')).rejects.toThrow('manifest');
    const bad = archive(); bad.snapshot.items[0].attachments![0].storage!.ref = 'sessions/other/attachments/copied-image';
    await expect(reader(bad).resolve('image-1')).rejects.toThrow('locator');
    expect(downloadEncryptedAttachment).not.toHaveBeenCalled();
});
it('rejects size or authentication failures without producing a preview', async () => {
    vi.mocked(downloadEncryptedAttachment).mockResolvedValueOnce(Buffer.alloc(44));
    await expect(reader().resolve('image-1')).rejects.toThrow('size mismatch');
    vi.mocked(decryptBlob).mockReturnValueOnce(null);
    await expect(reader().resolve('image-1')).rejects.toThrow('authentication failed');
    expect(createMediaPlaybackSource).not.toHaveBeenCalled();
});
it('never publishes bytes after the account or immutable archive changes', async () => {
    vi.mocked(downloadEncryptedAttachment).mockImplementationOnce(async () => { runtime.credentials = { token: 'other-account' }; return Buffer.alloc(43); });
    await expect(reader().resolve('image-1')).rejects.toThrow('owner changed');
    expect(createMediaPlaybackSource).not.toHaveBeenCalled();
});
it('releases a staged source if ownership expires during materialization', async () => {
    vi.mocked(createMediaPlaybackSource).mockImplementationOnce(async () => { runtime.valid = false; return { uri: 'blob:stale', headers: {}, release }; });
    await expect(reader().resolve('image-1')).rejects.toThrow('archive changed');
    expect(release).toHaveBeenCalledTimes(1);
});
it('streams retained plaintext media through the existing guarded resolver', async () => {
    const media = archive(); Object.assign(media.snapshot.items[0].attachments![0], { kind: 'video', mimeType: 'video/mp4', encrypted: false, size: 400 * 1024 * 1024 });
    const source = await reader(media).resolve('image-1');
    expect(resolveMediaAttachmentSource).toHaveBeenCalledWith({ sessionId: 'target', ref: 'sessions/target/attachments/copied-image', mimeType: 'video/mp4', encrypted: false });
    expect(downloadEncryptedAttachment).not.toHaveBeenCalled();
    expect(source.isCurrent?.()).toBe(true);
});
it('rejects retained storage owned by another session even with a matching prefix', async () => {
    const original = archive(); original.snapshot.items[0].attachments![0].storage = { sessionId: 'unrelated', ref: 'sessions/unrelated/attachments/private' };
    await expect(reader(original).resolve('image-1')).rejects.toThrow('storage owner mismatch');
    expect(downloadEncryptedAttachment).not.toHaveBeenCalled();
});
it('composes the underlying playback lease validity with immutable archive ownership', async () => {
    let leaseValid = true;
    vi.mocked(resolveMediaAttachmentSource).mockResolvedValueOnce({ uri: 'https://private-stream', headers: {}, isCurrent: () => leaseValid });
    const original = archive(); Object.assign(original.snapshot.items[0].attachments![0], { encrypted: false, kind: 'video' });
    const source = await reader(original).resolve('image-1');
    expect(source.isCurrent?.()).toBe(true);
    leaseValid = false;
    expect(source.isCurrent?.()).toBe(false);
});
