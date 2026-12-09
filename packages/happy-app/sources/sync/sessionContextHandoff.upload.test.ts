import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { digestStringAsync } from 'expo-crypto';
import { gunzipSync } from 'node:zlib';
import type { PreparedSessionContinuationContext } from './sessionContextHandoff';

const mock = vi.hoisted(() => ({ sessions: {} as Record<string, any>, rpc: vi.fn(), update: vi.fn(), request: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: vi.fn(), CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: vi.fn() }));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: () => {} }));
vi.mock('./storage', () => ({ storage: { getState: () => ({ sessions: mock.sessions,
    applySessions: (sessions: any[]) => sessions.forEach(session => { mock.sessions[session.id] = session; }),
}), subscribe: vi.fn() } }));
vi.mock('./sync', () => ({ sync: {} }));
vi.mock('./apiSocket', () => ({ apiSocket: { sessionRPC: mock.rpc, request: mock.request } }));
vi.mock('./ops', () => ({ sessionUpdateMetadata: mock.update }));
vi.mock('./portableContextEncoding', async () => import('./portableContextEncoding.web'));
import { attachSessionContinuationContext } from './sessionContextHandoff';

const id = '834636a4-53dd-4768-94ca-45cde64239ec';
const chunks = new Map<number, string>();
let prepared: PreparedSessionContinuationContext;
let raw: string;
beforeEach(() => {
    vi.resetAllMocks(); chunks.clear();
    vi.mocked(digestStringAsync).mockImplementation(async (_algorithm, text) => createHash('sha256').update(text).digest('hex'));
    mock.sessions = { target: { id: 'target', metadataVersion: 2, metadata: {
        machineId: 'machine', path: '/project', hostPid: 123, portableContextProtocol: 1,
        portableContextCompression: { gzip: true, hostPid: 123 },
    } } };
    const archive = { snapshot: { version: 1 as const, id, rootSessionId: 'source', sourceSessionId: 'source',
        heads: [{ sessionId: 'source', afterSeq: 0, throughSeq: 1 }],
        items: [{ id: 'message', sourceSessionId: 'source', seq: 1, role: 'user' as const, text: '完整历史🙂'.repeat(70_000) }] }, blobKeys: {} };
    raw = JSON.stringify(archive);
    prepared = { context: 'complete history preview', archive, sha256: createHash('sha256').update(raw).digest('hex'),
        assertCurrent: vi.fn(), assertIdentityCurrent: vi.fn(), verifyCurrent: vi.fn(async () => {}) };
    mock.rpc.mockImplementation(async (_target, _method, request) => {
        if (request.action === 'append') { chunks.set(request.index, request.chunk); return { success: true }; }
        return { success: true, descriptor: { version: 1, id, sha256: prepared.sha256,
            rootSessionId: 'source', sourceSessionId: 'source', heads: archive.snapshot.heads } };
    });
    mock.update.mockImplementation(async (_id, metadata, version, update) => ({ metadata: update(metadata), version: version + 1 }));
});

describe('worker-bound portable history upload', () => {
    it('negotiates gzip only with the actual receiving worker and verifies the original archive digest', async () => {
        await attachSessionContinuationContext('target', 'source', prepared);
        expect(mock.rpc).toHaveBeenCalledTimes(2);
        const commit = mock.rpc.mock.calls.at(-1)![2];
        expect(commit).toMatchObject({ action: 'commit', chunks: 1, encoding: 'gzip-base64', sha256: prepared.sha256 });
        expect(gunzipSync(Buffer.from(chunks.get(0)!, 'base64')).toString('utf8')).toBe(raw);
        expect(mock.sessions.target.metadata.portableContext.sha256).toBe(prepared.sha256);
    });

    it.each(['missing', 'old-worker'])('keeps v1 compatibility when compression support is %s', async kind => {
        if (kind === 'missing') delete mock.sessions.target.metadata.portableContextCompression;
        else mock.sessions.target.metadata.portableContextCompression.hostPid = 122;
        await attachSessionContinuationContext('target', 'source', prepared);
        expect(mock.rpc.mock.calls.at(-1)![2].encoding).toBeUndefined();
        expect([...chunks].sort(([a], [b]) => a - b).map(([, text]) => text).join('')).toBe(raw);
    });

    it('never commits history or binds its descriptor after the receiving worker is replaced', async () => {
        mock.rpc.mockImplementationOnce(async () => {
            mock.sessions.target = { ...mock.sessions.target, metadata: { ...mock.sessions.target.metadata, hostPid: 124 } };
            return { success: true };
        });
        await expect(attachSessionContinuationContext('target', 'source', prepared)).rejects.toThrow('target-changed');
        expect(mock.rpc).toHaveBeenCalledTimes(1);
        expect(mock.update).not.toHaveBeenCalled();
    });
});

it('requires the receiving worker to understand retained attachment locators before copying', async () => {
    prepared.archive.snapshot.items[0].attachments = [{ id: 'pdf', sourceSessionId: 'source', ref: 'sessions/source/attachments/a.enc', name: 'a.pdf', kind: 'file', size: 1, encrypted: false }];
    await expect(attachSessionContinuationContext('target', 'source', prepared)).rejects.toThrow('worker-upgrade-required');
    expect(mock.request).not.toHaveBeenCalled(); expect(mock.rpc).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
});
it('binds the digest of the copied attachment archive only after retention succeeds', async () => {
    mock.sessions.target.metadata.portableContextAttachmentStorage = { version: 1, hostPid: 123 };
    const ref = 'sessions/source/attachments/a.enc';
    prepared.archive.snapshot.items[0].attachments = [{ id: 'pdf', sourceSessionId: 'source', ref, name: 'a.pdf', kind: 'file', size: 1, encrypted: false }];
    mock.request.mockResolvedValue(new Response(JSON.stringify({ attachments: [{ sourceSessionId: 'source', ref,
        retainedRef: `sessions/target/attachments/retained-${createHash('sha256').update('source' + String.fromCharCode(0) + ref).digest('hex')}` }] })));
    mock.rpc.mockImplementation(async (_target, _method, request) => {
        if (request.action === 'append') { chunks.set(request.index, request.chunk); return { success: true }; }
        return { success: true, descriptor: { version: 1, id, sha256: request.sha256, rootSessionId: 'source', sourceSessionId: 'source', heads: prepared.archive.snapshot.heads } };
    });
    await attachSessionContinuationContext('target', 'source', prepared);
    const decoded = gunzipSync(Buffer.from(chunks.get(0)!, 'base64')).toString('utf8');
    expect(JSON.parse(decoded).snapshot.items[0].attachments[0].storage.sessionId).toBe('target');
    expect(mock.sessions.target.metadata.portableContext.sha256).toBe(createHash('sha256').update(decoded).digest('hex'));
    expect(prepared.archive.snapshot.items[0].attachments![0]).not.toHaveProperty('storage');
});
