import { beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { PortableContextArchive } from '@slopus/happy-wire';
const mock = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./apiSocket', () => ({ apiSocket: mock }));
// Exercise the native adapter. Android's NewStringUTF drops everything after a raw NUL.
vi.mock('./projectFileHash', () => import('./projectFileHash.native'));
vi.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA256' },
    digestStringAsync: async (_: string, value: string) => createHash('sha256').update(value.split('\0')[0]).digest('hex'),
    digest: async (_: string, bytes: ArrayBufferView) => createHash('sha256').update(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)).digest(),
}));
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
it('binds the entire attachment path past the native string boundary and rejects a truncated receipt', async () => {
    const result = await retainPortableContextAttachments('target', archive(2), () => {});
    const [a, b] = result.snapshot.items[0].attachments!;
    expect(a.storage?.ref).toBe(retainedRef('source', a.ref));
    expect(b.storage?.ref).toBe(retainedRef('source', b.ref));
    expect(a.storage?.ref).not.toBe(b.storage?.ref);
    const truncated = 'sessions/target/attachments/retained-' + createHash('sha256').update('source').digest('hex');
    mock.request.mockResolvedValueOnce(Response.json({ attachments: [{ sourceSessionId: 'source', ref: a.ref, retainedRef: truncated }] }));
    await expect(retainPortableContextAttachments('target', archive(), () => {})).rejects.toThrow('retention-unconfirmed');
});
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
it('groups by source session and skips only confirmed deleted legacy sources while preserving live sources', async () => {
    const value = archive(1);
    value.snapshot.items.push({
        id: 'dead/1', sourceSessionId: 'dead-ancestor', seq: 1, role: 'tool', text: 'Legacy',
        attachments: [
            { id: 'dead-0', sourceSessionId: 'dead-ancestor', ref: 'sessions/dead-ancestor/attachments/d0.enc', name: 'old.png', size: 8, kind: 'image', encrypted: true },
            { id: 'dead-1', sourceSessionId: 'dead-ancestor', ref: 'sessions/dead-ancestor/attachments/d1.enc', name: 'old2.png', size: 8, kind: 'image', encrypted: true },
        ],
    });
    mock.request.mockImplementation(async (_url, options) => {
        const inputs = JSON.parse(options.body).attachments;
        if (inputs[0].sourceSessionId === 'dead-ancestor') {
            return new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 });
        }
        return new Response(JSON.stringify({ attachments: inputs.map((a: any) => ({ ...a, retainedRef: retainedRef(a.sourceSessionId, a.ref) })) }));
    });
    const unavailable = new Set<string>();
    const result = await retainPortableContextAttachments('target', value, () => {}, {
        unavailableKeys: unavailable,
        onMissingLegacySource: async (sourceSessionId, err) => sourceSessionId === 'dead-ancestor' && err === 'Session not found',
    });
    expect(mock.request).toHaveBeenCalledTimes(2);
    expect(result.snapshot.items[0].attachments![0].storage).toEqual({ sessionId: 'target', ref: retainedRef('source', 'sessions/source/attachments/a0.enc') });
    expect(result.snapshot.items[1].attachments![0]).not.toHaveProperty('storage');
    expect(result.snapshot.items[1].attachments![1]).not.toHaveProperty('storage');
    expect(unavailable.size).toBe(2);
    // Passing skipKeys avoids re-requesting already-confirmed unavailable legacy attachments.
    mock.request.mockClear();
    await retainPortableContextAttachments('target', result, () => {}, { skipKeys: unavailable });
    expect(mock.request).not.toHaveBeenCalled();
});
it('fails closed when onMissingLegacySource rejects or error status is non-404', async () => {
    const value = archive(1);
    mock.request.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 }));
    await expect(retainPortableContextAttachments('target', value, () => {}, {
        onMissingLegacySource: async () => false,
    })).rejects.toThrow('portable-context-attachment-retention-failed');
    mock.request.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Attachment retention failed' }), { status: 503 }));
    const onMissing = vi.fn(async () => true);
    await expect(retainPortableContextAttachments('target', value, () => {}, {
        onMissingLegacySource: onMissing,
    })).rejects.toThrow('portable-context-attachment-retention-failed');
    expect(onMissing).not.toHaveBeenCalled();
});
it('preserves partially retained items returned on 404 and never degrades explicit storage locators', async () => {
    const value = archive(2);
    const keepRef = value.snapshot.items[0].attachments![0].ref;
    const expectedKeep = retainedRef('source', keepRef);
    mock.request.mockResolvedValueOnce(new Response(JSON.stringify({
        error: 'Session not found',
        retained: [{ sourceSessionId: 'source', ref: keepRef, retainedRef: expectedKeep }],
    }), { status: 404 }));
    const unavailable = new Set<string>();
    const result = await retainPortableContextAttachments('target', value, () => {}, {
        unavailableKeys: unavailable,
        onMissingLegacySource: async () => true,
    });
    expect(result.snapshot.items[0].attachments![0].storage).toEqual({ sessionId: 'target', ref: expectedKeep });
    expect(result.snapshot.items[0].attachments![1]).not.toHaveProperty('storage');
    expect(unavailable.size).toBe(1);

    // Explicit attachment.storage must still fail closed and never invoke onMissingLegacySource.
    const explicit = archive(1);
    explicit.snapshot.items[0].attachments![0].storage = { sessionId: 'ext', ref: 'sessions/ext/attachments/retained-' + 'a'.repeat(64) };
    mock.request.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 }));
    const onMissing = vi.fn(async () => true);
    await expect(retainPortableContextAttachments('target', explicit, () => {}, {
        onMissingLegacySource: onMissing,
    })).rejects.toThrow('portable-context-attachment-retention-failed');
    expect(onMissing).not.toHaveBeenCalled();
});
it('keeps multi-source batches flat when no legacy missing-source policy is provided', async () => {
    const value = archive(1);
    value.snapshot.items.push({
        id: 'other/1', sourceSessionId: 'other', seq: 1, role: 'tool', text: 'Other',
        attachments: [{ id: 'b0', sourceSessionId: 'other', ref: 'sessions/other/attachments/b0.enc', name: 'b.png', size: 4, kind: 'image', encrypted: true }],
    });
    await retainPortableContextAttachments('target', value, () => {});
    expect(mock.request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mock.request.mock.calls[0][1].body).attachments).toHaveLength(2);
});
