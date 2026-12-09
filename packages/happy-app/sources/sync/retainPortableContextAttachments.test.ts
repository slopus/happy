import { beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { PortableContextArchive } from '@slopus/happy-wire';
const mock = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./apiSocket', () => ({ apiSocket: mock }));
vi.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: async (_: string, value: string) => createHash('sha256').update(value).digest('hex') }));
import { retainPortableContextAttachments } from './retainPortableContextAttachments';
const retainedRef = (source: string, ref: string) => `sessions/target/attachments/retained-${createHash('sha256').update(source + String.fromCharCode(0) + ref).digest('hex')}`;
function archive(count = 1): PortableContextArchive {
    return { snapshot: { version: 1, id: '64b1e5fb-9095-42f3-a5cf-6dcc6f17279a', rootSessionId: 'source', sourceSessionId: 'source',
        heads: [{ sessionId: 'source', afterSeq: 0, throughSeq: 1 }], items: [{ id: 'source/1', sourceSessionId: 'source', seq: 1, role: 'user', text: 'Original',
            attachments: Array.from({ length: count }, (_, i) => ({ id: `a${i}`, sourceSessionId: 'source', ref: `sessions/source/attachments/a${i}.enc`,
                name: 'paper.pdf', size: 12, kind: 'file' as const, encrypted: true })) }] }, blobKeys: { source: 'source-key' } };
}
beforeEach(() => { vi.clearAllMocks(); mock.request.mockImplementation(async (_url, options) => {
    const inputs = JSON.parse(options.body).attachments;
    return new Response(JSON.stringify({ attachments: inputs.map((a: any) => ({ ...a, retainedRef: retainedRef(a.sourceSessionId, a.ref) })) }));
}); });
it('keeps provenance and key; confirms every bounded batch before binding storage', async () => {
    const value = archive(101), result = await retainPortableContextAttachments('target', value, () => {});
    expect(mock.request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(mock.request.mock.calls[0][1].body).attachments).toHaveLength(100);
    expect(value.snapshot.items[0].attachments![0]).not.toHaveProperty('storage');
    expect(result.blobKeys).toEqual(value.blobKeys);
    expect(result.snapshot.items[0].attachments![0]).toMatchObject({ sourceSessionId: 'source', ref: 'sessions/source/attachments/a0.enc',
        storage: { sessionId: 'target', ref: retainedRef('source', 'sessions/source/attachments/a0.enc') } });
});
it('copies inherited bytes from their retained owner after original deletion', async () => {
    const value = archive(), attachment = value.snapshot.items[0].attachments![0];
    attachment.storage = { sessionId: 'previous', ref: 'sessions/previous/attachments/retained-' + 'a'.repeat(64) };
    const result = await retainPortableContextAttachments('target', value, () => {});
    expect(JSON.parse(mock.request.mock.calls[0][1].body).attachments).toEqual([{ sourceSessionId: 'previous', ref: attachment.storage.ref }]);
    expect(result.snapshot.items[0].attachments![0].sourceSessionId).toBe('source');
});
it.each(['failed', 'unconfirmed', 'outside-target'])('fails closed on %s retention', async kind => {
    const value = archive();
    mock.request.mockResolvedValue(kind === 'failed' ? new Response('', { status: 404 }) : new Response(JSON.stringify({ attachments: kind === 'unconfirmed' ? []
        : [{ sourceSessionId: 'source', ref: value.snapshot.items[0].attachments![0].ref, retainedRef: 'sessions/other/attachments/wrong' }] })));
    await expect(retainPortableContextAttachments('target', value, () => {})).rejects.toThrow('retention');
    expect(value.snapshot.items[0].attachments![0]).not.toHaveProperty('storage');
});
it('rejects results after owner change', async () => {
    let current = true;
    mock.request.mockImplementation(async () => { current = false; return new Response('{}'); });
    await expect(retainPortableContextAttachments('target', archive(), () => { if (!current) throw new Error('owner-changed'); })).rejects.toThrow('owner-changed');
});
