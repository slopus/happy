import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { PortableArchiveReadSchema } from '@slopus/happy-wire';
import { retainDependentHistory } from './retainDependentHistory';

const mock = vi.hoisted(() => ({
    account: {}, sessions: {} as Record<string, any>, row: vi.fn(), rpc: vi.fn(),
    metadata: vi.fn(), key: vi.fn(), retain: vi.fn(), resolve: vi.fn(), preflight: vi.fn(),
}));
vi.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'sha256', SHA512: 'sha512' },
    digest: (algorithm: string, bytes: Uint8Array) => createHash(algorithm).update(bytes).digest(),
    digestStringAsync: (algorithm: string, text: string) => createHash(algorithm).update(text).digest('hex'),
}));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: () => {}, getRuntimeAccountSelection: () => mock.account }));
vi.mock('./storage', () => ({ storage: { getState: () => mock } }));
vi.mock('./sync', () => ({ sync: {
    encryption: { decryptEncryptionKey: mock.key, openEncryption: async () => ({ decrypt: mock.metadata }) },
    getCredentials: () => ({}), refreshConversationSession: async () => true,
} }));
vi.mock('./apiSessions', () => ({ fetchSessionSnapshot: mock.row }));
vi.mock('./apiSocket', () => ({ apiSocket: { machineRPC: mock.rpc } }));
vi.mock('./ops', () => ({ sessionUpdateMetadata: vi.fn() }));
vi.mock('./apiSessionDependencies', () => ({
    fetchDeletionPreflight: mock.preflight, resolvePortableAttachmentDependencies: mock.resolve,
}));
vi.mock('./retainPortableContextAttachments', () => ({ retainPortableContextAttachments: mock.retain }));

const scope = 'http://127.0.0.1:3305';
const miss = { success: false, archiveStorageScope: scope };
const attachment = { id: 'att', sourceSessionId: 'source', name: 'image', kind: 'image',
    ref: 'sessions/source/attachments/image.enc', size: 42, encrypted: true };
const snapshot = { version: 1, id: randomUUID(), rootSessionId: 'source', sourceSessionId: 'source',
    heads: [{ sessionId: 'source', afterSeq: 0, throughSeq: 1 }],
    items: [{ sourceSessionId: 'source', id: 'item', seq: 1, role: 'tool', text: 'history', attachments: [attachment] }] };
const raw = JSON.stringify({ snapshot, blobKeys: { source: randomBytes(32).toString('base64') } });
const descriptor = { version: 1, id: snapshot.id, rootSessionId: 'source', sourceSessionId: 'source',
    heads: snapshot.heads, sha256: createHash('sha256').update(raw).digest('hex') };
const metadata = { machineId: 'machine', path: '/repo', host: 'host', portableContext: descriptor, continuationOfSessionId: 'source' };
const row = { id: 'branch', metadataVersion: 23, metadata: 'AQ==', dataEncryptionKey: 'sealed' };
const dataKey = new Uint8Array(randomBytes(32));

beforeEach(() => {
    vi.resetAllMocks();
    mock.account = {};
    mock.sessions = { branch: { id: 'branch', metadataVersion: 23, metadata } };
    mock.preflight.mockResolvedValue({ kind: 'supported', hasPendingIndex: false, dependents: [
        { dependentSessionId: 'branch', sourceSessionId: 'source', kind: 'portable_attachments',
            dependentMetadataVersion: 23, dependentActive: false },
    ] });
    mock.row.mockResolvedValue(row);
    mock.key.mockResolvedValue(dataKey);
    mock.metadata.mockResolvedValue([metadata]);
    mock.rpc.mockImplementation(async (_machine, _method, args) => !args.archiveRead ? miss
        : { success: true, descriptor, chunk: args.textOffset ? raw.slice(42) : raw.slice(0, 42),
            nextTextOffset: args.textOffset ? null : 42 });
    mock.resolve.mockResolvedValue({ kind: 'resolved', resolvedCount: 1 });
});

it('uses a scoped read across pages and retains the original before releasing its versioned edge', async () => {
    await retainDependentHistory(['source']);
    expect(mock.rpc).toHaveBeenCalledTimes(3);
    expect(mock.row).toHaveBeenCalledExactlyOnceWith({}, 'branch');
    const grant = PortableArchiveReadSchema.parse(mock.rpc.mock.calls[1][2].archiveRead);
    expect(grant.storageKey).not.toEqual(Buffer.from(dataKey).toString('base64'));
    expect(grant).toMatchObject({ metadataVersion: 23, snapshotId: snapshot.id, sha256: descriptor.sha256 });
    expect(mock.rpc).toHaveBeenLastCalledWith('machine', 'read-conversation-context',
        { sourceSessionId: 'branch', textOffset: 42, archiveRead: grant });
    expect(mock.retain).toHaveBeenCalledWith('branch', expect.objectContaining({ snapshot }), expect.any(Function));
    expect(mock.resolve).toHaveBeenCalledExactlyOnceWith({ dependentSessionId: 'branch', expectedMetadataVersion: 23, sourceSessionIds: ['source'] });
    expect(mock.retain.mock.invocationCallOrder[0]).toBeLessThan(mock.resolve.mock.invocationCallOrder[0]);
});

it.each([
    { machineId: 'other' }, { portableContextBoundary: { id: randomUUID(), afterSeq: 1 } },
    { portableContext: { ...descriptor, sha256: '0'.repeat(64) } }, { continuationOfSessionId: 'other' },
    { conversationDeletePlan: { activeSessionId: 'branch', sessionIds: ['branch'], completedSessionIds: [] } },
])('refuses to grant an archive read after %j', async change => {
    mock.metadata.mockResolvedValue([{ ...metadata, ...change }]);
    await expect(retainDependentHistory(['source'])).rejects.toThrow();
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.resolve).not.toHaveBeenCalled();
});

it.each(['account', 'session', 'version', 'legacy', 'old-daemon', 'second-miss', 'tampered', 'copy'])(
    'does not release the edge on %s failure', async failure => {
        if (failure === 'account') mock.key.mockImplementation(() => { mock.account = {}; return dataKey; });
        if (failure === 'session') mock.row.mockResolvedValue({ ...row, id: 'other' });
        if (failure === 'version') mock.row.mockResolvedValue({ ...row, metadataVersion: 24 });
        if (failure === 'legacy') mock.row.mockResolvedValue({ ...row, dataEncryptionKey: null });
        if (failure === 'old-daemon') mock.rpc.mockResolvedValue({ success: false });
        if (failure === 'second-miss') mock.rpc.mockResolvedValue(miss);
        if (failure === 'tampered') mock.rpc.mockResolvedValueOnce(miss).mockResolvedValueOnce({
            success: true, descriptor, chunk: raw + ' ', nextTextOffset: null,
        });
        if (failure === 'copy') mock.retain.mockRejectedValue(new Error('copy failed'));
        await expect(retainDependentHistory(['source'])).rejects.toThrow();
        expect(mock.rpc).toHaveBeenCalledTimes(failure === 'copy' ? 3 : ['second-miss', 'tampered'].includes(failure) ? 2 : 1);
        if (failure !== 'copy') expect(mock.retain).not.toHaveBeenCalled();
        expect(mock.resolve).not.toHaveBeenCalled();
    },
);
