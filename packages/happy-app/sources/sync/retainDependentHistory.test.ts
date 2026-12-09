import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerPendingPortableFork, resetPortableForkRuntime } from './portableForkRuntime';

const mock = vi.hoisted(() => ({
    sessions: {} as Record<string, any>,
    catalog: vi.fn(),
    refreshSession: vi.fn(),
    read: vi.fn(),
    retain: vi.fn(),
    preflight: vi.fn(),
    pendingPage: vi.fn(),
    submitIndex: vi.fn(),
    resolveAttachments: vi.fn(),
    releasePlan: vi.fn(),
    encryption: {} as any,
    account: {},
}));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: () => {}, getRuntimeAccountSelection: () => mock.account }));
vi.mock('./storage', () => ({ storage: { getState: () => mock } }));
vi.mock('./sync', () => ({
    sync: {
        get encryption() { return mock.encryption; },
        refreshSessionCatalogForDeletion: mock.catalog,
        refreshConversationSession: mock.refreshSession,
    },
}));
vi.mock('./sessionContextHandoff', () => ({ readFrozenPrefix: mock.read }));
vi.mock('./retainPortableContextAttachments', () => ({ retainPortableContextAttachments: mock.retain }));
vi.mock('./apiSessionDependencies', () => ({
    fetchDeletionPreflight: mock.preflight,
    fetchPendingDependencyIndexPage: mock.pendingPage,
    submitSessionDependencyIndex: mock.submitIndex,
    resolvePortableAttachmentDependencies: mock.resolveAttachments,
    releaseDeletePlanDependencies: mock.releasePlan,
}));
import { releaseGroupedDeletePlan, retainDependentHistory } from './retainDependentHistory';

function source(id: string, metadata: any = {}) {
    mock.sessions[id] = { id, metadata: { machineId: 'machine', path: '/project', ...metadata } };
}
function dependent(id = 'branch', heads = ['original'], metadata: any = {}) {
    source(id, { continuationOfSessionId: 'original', portableContext: { id: `snapshot-${id}`, sourceSessionId: 'original',
        sha256: 'a'.repeat(64), heads: heads.map(sessionId => ({ sessionId, afterSeq: 0, throughSeq: 1 })) }, ...metadata });
}
const attachment = (sourceSessionId = 'original', extra: any = {}) => ({ id: `attachment-${sourceSessionId}`, sourceSessionId,
    ref: `sessions/${sourceSessionId}/attachments/file.enc`, name: 'image.png', size: 4, kind: 'image', encrypted: true, ...extra });
function archive(attachments = [attachment()]) {
    return { snapshot: { items: [{ id: 'original/1', sourceSessionId: 'original', role: 'user', text: 'history', attachments }] }, blobKeys: {} };
}
beforeEach(() => {
    vi.clearAllMocks(); mock.sessions = {}; mock.encryption = {}; mock.account = {};
    mock.preflight.mockResolvedValue({ kind: 'unsupported' });
    mock.pendingPage.mockResolvedValue({ kind: 'unsupported' });
    mock.submitIndex.mockResolvedValue({ indexedSessionIds: [], staleSessionIds: [] });
    mock.resolveAttachments.mockResolvedValue({ kind: 'resolved', resolvedCount: 1 });
    mock.releasePlan.mockResolvedValue({ kind: 'released', releasedCount: 0 });
    mock.refreshSession.mockImplementation(async (id: string) => Boolean(mock.sessions[id]));
    mock.catalog.mockImplementation(async () => Object.keys(mock.sessions));
    mock.read.mockResolvedValue(archive()); mock.retain.mockImplementation(async (_id, value) => value);
    source('original'); dependent();
});
describe('preserving dependent history before deletion', () => {
    it('reads a frozen target and copies only originals depending on sources to be deleted', async () => {
        mock.read.mockResolvedValue(archive([attachment(), attachment('unrelated')]));
        await retainDependentHistory(['original']);
        expect(mock.read).toHaveBeenCalledWith('machine', 'branch', 'original', expect.any(Function), mock.sessions.branch.metadata.portableContext);
        expect(mock.retain).toHaveBeenCalledWith('branch', expect.objectContaining({ snapshot: expect.objectContaining({ items: [expect.objectContaining({
            attachments: [attachment()],
        })] }) }), expect.any(Function));
        expect(mock.catalog).toHaveBeenCalledTimes(2);
    });
    it('excludes targets in the same delete batch and cleared prefixes', async () => {
        dependent('cleared', ['original'], { portableContextBoundary: { id: 'clear', afterSeq: 0 } });
        await retainDependentHistory(['original', 'branch']);
        expect(mock.read).not.toHaveBeenCalled(); expect(mock.retain).not.toHaveBeenCalled();
    });
    it('scans a dependent hydrated from the complete catalog, not the initial cache', async () => {
        delete mock.sessions.branch;
        mock.catalog.mockImplementation(async () => { dependent('old-archived-target'); return Object.keys(mock.sessions); });
        await retainDependentHistory(['original']);
        expect(mock.retain.mock.calls[0][0]).toBe('old-archived-target');
    });
    it('preflights each target once across multiple deleted source heads', async () => {
        source('middle'); dependent('branch', ['original', 'middle']);
        await retainDependentHistory(['original', 'middle', 'original']);
        expect(mock.read).toHaveBeenCalledTimes(1); expect(mock.retain).toHaveBeenCalledTimes(1);
    });
    it('stops on missing archive, unavailable copy, or an unretained legacy text dependency', async () => {
        mock.read.mockRejectedValueOnce(new Error('archive unavailable'));
        await expect(retainDependentHistory(['original'])).rejects.toThrow('archive unavailable');
        mock.retain.mockRejectedValueOnce(new Error('copy unavailable'));
        await expect(retainDependentHistory(['original'])).rejects.toThrow('copy unavailable');
        delete mock.sessions.branch.metadata.portableContext;
        await expect(retainDependentHistory(['original'])).rejects.toThrow('snapshot-required');
    });
    it('does not block native forks which own independent replayed messages', async () => {
        delete mock.sessions.branch; source('native-fork', { parentSessionId: 'original' });
        await retainDependentHistory(['original']);
        expect(mock.read).not.toHaveBeenCalled();
    });
    it('ignores attachments already owned by the target and fails closed for external explicit locators', async () => {
        mock.read.mockResolvedValue(archive([attachment('original', { storage: { sessionId: 'branch', ref: 'sessions/branch/attachments/retained-copy' } })]));
        await retainDependentHistory(['original']);
        expect(mock.retain.mock.calls[0][1].snapshot.items[0].attachments).toEqual([]);
        mock.read.mockResolvedValue(archive([attachment('original', { storage: { sessionId: 'original', ref: 'sessions/original/attachments/file.enc' } })]));
        await expect(retainDependentHistory(['original'])).rejects.toThrow('external-storage');
    });
    it('rejects owner or target changes during archive reads before copying bytes', async () => {
        mock.read.mockImplementationOnce(async () => { mock.sessions.branch.metadata.portableContextBoundary = { id: 'clear' }; return archive(); });
        await expect(retainDependentHistory(['original'])).rejects.toThrow('target-changed');
        expect(mock.retain).not.toHaveBeenCalled();
        dependent();
        mock.read.mockImplementationOnce(async () => { mock.account = {}; return archive(); });
        await expect(retainDependentHistory(['original'])).rejects.toThrow('owner-changed');
    });
    it('requires a new preflight when a new dependency appears while copying', async () => {
        mock.retain.mockImplementationOnce(async () => { dependent('new-branch'); return archive(); });
        await expect(retainDependentHistory(['original'])).rejects.toThrow('catalog-changed');
    });
    it.each(['active', 'online'] as const)('blocks a live legacy %s receiver before deleting its attachment source', async mode => {
        if (mode === 'active') mock.sessions.branch.active = true;
        else mock.sessions.branch.presence = 'online';
        mock.sessions.branch.metadata.hostPid = 200;
        await expect(retainDependentHistory(['original'])).rejects.toThrow('worker-upgrade-required');
        expect(mock.retain).not.toHaveBeenCalled();
    });
    it('allows a live upgraded receiver only when the capability matches its current process', async () => {
        mock.sessions.branch.active = true;
        Object.assign(mock.sessions.branch.metadata, { hostPid: 200, portableContextAttachmentStorage: { version: 1, hostPid: 200 } });
        await retainDependentHistory(['original']);
        expect(mock.retain).toHaveBeenCalledTimes(1);
        mock.retain.mockClear();
        mock.sessions.branch.metadata.portableContextAttachmentStorage.hostPid = 199;
        await expect(retainDependentHistory(['original'])).rejects.toThrow('worker-upgrade-required');
        expect(mock.retain).not.toHaveBeenCalled();
    });
    it('preserves a stopped legacy receiver for a later resume with the updated CLI', async () => {
        mock.sessions.branch.active = false;
        mock.sessions.branch.presence = 1;
        Object.assign(mock.sessions.branch.metadata, { lifecycleState: 'archived', hostPid: 100 });
        await retainDependentHistory(['original']);
        expect(mock.retain).toHaveBeenCalledTimes(1);
    });
    it('does not require an upgraded attachment receiver for a text-only archive', async () => {
        mock.sessions.branch.active = true; mock.read.mockResolvedValue(archive([]));
        await retainDependentHistory(['original']);
        expect(mock.retain).toHaveBeenCalledTimes(1);
    });
    it('stops if the receiving process changes while preserving files', async () => {
        mock.sessions.branch.active = true;
        Object.assign(mock.sessions.branch.metadata, { hostPid: 200, portableContextAttachmentStorage: { version: 1, hostPid: 200 } });
        mock.retain.mockImplementationOnce(async () => { mock.sessions.branch.metadata.hostPid = 201; return archive(); });
        await expect(retainDependentHistory(['original'])).rejects.toThrow('target-changed');
    });

    it('skips archive RPC when portableContextAttachmentsRetained matches the active descriptor', async () => {
        const descriptor = mock.sessions.branch.metadata.portableContext;
        mock.sessions.branch.metadata.portableContextAttachmentsRetained = { snapshotId: descriptor.id, sha256: descriptor.sha256 };
        await retainDependentHistory(['original']);
        expect(mock.read).not.toHaveBeenCalled();
        expect(mock.retain).not.toHaveBeenCalled();
    });
});

describe('server-indexed fast deletion preflight and detached metadata backfill', () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    const sha = 'a'.repeat(64);

    it('completes in O(1) without scanning the catalog when the server index is fresh and has no dependents', async () => {
        mock.preflight.mockResolvedValueOnce({ kind: 'supported', hasPendingIndex: false, dependents: [] });
        await retainDependentHistory(['original']);
        expect(mock.preflight).toHaveBeenCalledExactlyOnceWith(['original']);
        expect(mock.catalog).not.toHaveBeenCalled();
        expect(mock.pendingPage).not.toHaveBeenCalled();
        expect(mock.read).not.toHaveBeenCalled();
        expect(mock.retain).not.toHaveBeenCalled();
    });

    it('backfills pending sessions using detached metadata decryption, skips deleting targets, and submits extracted edges', async () => {
        mock.preflight
            .mockResolvedValueOnce({ kind: 'supported', hasPendingIndex: true, dependents: [] })
            .mockResolvedValueOnce({ kind: 'supported', hasPendingIndex: false, dependents: [] });
        const decryptedByCipher: Record<string, any> = {
            'cipher-surviving': {
                path: '/repo', host: 'h', continuationOfSessionId: 'other-parent',
                portableContext: { version: 1, id: uuid, sha256: sha, rootSessionId: 'other-parent', sourceSessionId: 'other-parent', heads: [{ sessionId: 'other-parent', afterSeq: 0, throughSeq: 1 }] },
            },
            'cipher-retained': {
                path: '/repo', host: 'h', continuationOfSessionId: 'original',
                portableContext: { version: 1, id: uuid, sha256: sha, rootSessionId: 'original', sourceSessionId: 'original', heads: [{ sessionId: 'original', afterSeq: 0, throughSeq: 1 }] },
                portableContextAttachmentsRetained: { snapshotId: uuid, sha256: sha },
            },
        };
        mock.encryption = {
            getSessionEncryption: (id: string) => id === 'surviving-1'
                ? { createDetached: () => ({ decryptMetadata: async (_v: number, cipher: string) => decryptedByCipher[cipher] ?? null }) }
                : null,
            decryptEncryptionKey: vi.fn(async () => new Uint8Array(32)),
            openEncryption: vi.fn(async () => ({
                decrypt: async (blobs: Uint8Array[]) => blobs.map(blob => {
                    const text = new TextDecoder().decode(blob);
                    return decryptedByCipher[text] ?? null;
                }),
            })),
        };
        const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64');
        mock.pendingPage
            .mockResolvedValueOnce({
                kind: 'page',
                sessions: [
                    { id: 'original', metadata: 'corrupt-on-deleting-target', metadataVersion: 3, dataEncryptionKey: 'bad-key', active: false },
                    { id: 'surviving-1', metadata: 'cipher-surviving', metadataVersion: 4, dataEncryptionKey: null, active: false },
                ],
                nextCursor: 'dep_v1_surviving-1',
                hasMore: true,
            })
            .mockResolvedValueOnce({
                kind: 'page',
                sessions: [
                    { id: 'surviving-2', metadata: b64('cipher-retained'), metadataVersion: 2, dataEncryptionKey: 'enc-key', active: false },
                ],
                nextCursor: null,
                hasMore: false,
            });

        await retainDependentHistory(['original']);

        expect(mock.catalog).not.toHaveBeenCalled();
        expect(mock.submitIndex).toHaveBeenCalledTimes(2);
        expect(mock.submitIndex).toHaveBeenNthCalledWith(1, [{
            sessionId: 'surviving-1',
            metadataVersion: 4,
            dependencies: [{ sourceSessionId: 'other-parent', kind: 'portable_attachments' }],
        }]);
        expect(mock.submitIndex).toHaveBeenNthCalledWith(2, [{
            sessionId: 'surviving-2',
            metadataVersion: 2,
            dependencies: [],
        }]);
    });

    it('fails closed when a pending surviving session cannot be decrypted', async () => {
        mock.preflight.mockResolvedValueOnce({ kind: 'supported', hasPendingIndex: true, dependents: [] });
        mock.encryption = {
            getSessionEncryption: () => null,
            decryptEncryptionKey: vi.fn(async () => null),
        };
        mock.pendingPage.mockResolvedValueOnce({
            kind: 'page',
            sessions: [{ id: 'broken-surviving', metadata: 'x', metadataVersion: 1, dataEncryptionKey: 'corrupt', active: false }],
            nextCursor: null,
            hasMore: false,
        });
        await expect(retainDependentHistory(['original'])).rejects.toThrow('catalog-unreadable');
        expect(mock.submitIndex).not.toHaveBeenCalled();
    });

    it('immediately blocks live_continuation and conversation_segment dependents without reading archives', async () => {
        mock.preflight.mockResolvedValueOnce({
            kind: 'supported',
            hasPendingIndex: false,
            dependents: [{
                dependentSessionId: 'child-1', sourceSessionId: 'original',
                kind: 'live_continuation', dependentMetadataVersion: 2, dependentActive: false,
            }],
        });
        await expect(retainDependentHistory(['original'])).rejects.toThrow('snapshot-required');
        expect(mock.read).not.toHaveBeenCalled();

        mock.preflight.mockResolvedValueOnce({
            kind: 'supported',
            hasPendingIndex: false,
            dependents: [{
                dependentSessionId: 'seg-2', sourceSessionId: 'original',
                kind: 'conversation_segment', dependentMetadataVersion: 2, dependentActive: true,
            }],
        });
        await expect(retainDependentHistory(['original'])).rejects.toThrow('snapshot-required');
    });

    it('hydrates only reported portable_attachments dependents, copies attachments, and resolves edges with CAS', async () => {
        mock.sessions.branch.metadataVersion = 7;
        mock.preflight.mockResolvedValueOnce({
            kind: 'supported',
            hasPendingIndex: false,
            dependents: [{
                dependentSessionId: 'branch', sourceSessionId: 'original',
                kind: 'portable_attachments', dependentMetadataVersion: 7, dependentActive: false,
            }],
        });

        await retainDependentHistory(['original']);

        expect(mock.catalog).not.toHaveBeenCalled();
        expect(mock.refreshSession).toHaveBeenCalledExactlyOnceWith('branch');
        expect(mock.read).toHaveBeenCalledTimes(1);
        expect(mock.retain).toHaveBeenCalledTimes(1);
        expect(mock.resolveAttachments).toHaveBeenCalledExactlyOnceWith({
            dependentSessionId: 'branch',
            expectedMetadataVersion: 7,
            sourceSessionIds: ['original'],
        });
    });

    it('forwards grouped delete-plan release requests', async () => {
        mock.releasePlan.mockResolvedValueOnce({ kind: 'released', releasedCount: 3 });
        const res = await releaseGroupedDeletePlan('root', ['old', 'cur', 'root'], 5);
        expect(res).toEqual({ kind: 'released', releasedCount: 3 });
        expect(mock.releasePlan).toHaveBeenCalledWith('root', {
            expectedRootMetadataVersion: 5,
            sessionIds: ['old', 'cur', 'root'],
        });
    });

    it('indexes deleting siblings during multi-session preflight so sequential DELETEs do not hit 409 dependency-index-stale', async () => {
        mock.preflight
            .mockResolvedValueOnce({ kind: 'supported', hasPendingIndex: true, dependents: [] })
            .mockResolvedValueOnce({ kind: 'supported', hasPendingIndex: false, dependents: [] });
        mock.encryption = {
            getSessionEncryption: () => ({
                createDetached: () => ({ decryptMetadata: async () => ({ path: '/repo', host: 'h' }) }),
            }),
        };
        mock.pendingPage.mockResolvedValueOnce({
            kind: 'page',
            sessions: [
                { id: 'old', metadata: 'enc-old', metadataVersion: 1, dataEncryptionKey: null, active: false },
                { id: 'cur', metadata: 'enc-cur', metadataVersion: 2, dataEncryptionKey: null, active: false },
                { id: 'root', metadata: 'enc-root', metadataVersion: 3, dataEncryptionKey: null, active: false },
            ],
            nextCursor: null,
            hasMore: false,
        });

        await retainDependentHistory(['old', 'cur', 'root']);

        expect(mock.submitIndex).toHaveBeenCalledExactlyOnceWith([
            { sessionId: 'old', metadataVersion: 1, dependencies: [] },
            { sessionId: 'cur', metadataVersion: 2, dependencies: [] },
            { sessionId: 'root', metadataVersion: 3, dependencies: [] },
        ]);
    });

    it('normalizes detached decrypt errors on existing session encryption to catalog-unreadable', async () => {
        mock.preflight.mockResolvedValueOnce({ kind: 'supported', hasPendingIndex: true, dependents: [] });
        mock.encryption = {
            getSessionEncryption: () => ({
                createDetached: () => ({ decryptMetadata: async () => { throw new Error('invalid base64'); } }),
            }),
        };
        mock.pendingPage.mockResolvedValueOnce({
            kind: 'page',
            sessions: [{ id: 'surviving', metadata: '!!!', metadataVersion: 1, dataEncryptionKey: null, active: false }],
            nextCursor: null,
            hasMore: false,
        });
        await expect(retainDependentHistory(['original'])).rejects.toThrow('dependent-history-catalog-unreadable');
    });

    it('drains in-flight instant portable forks before server-indexed preflight and re-runs if a fork starts mid-pass', async () => {
        let finishFirstFork!: () => void;
        registerPendingPortableFork({
            targetSessionId: 'instant-branch',
            sourceSessionId: 'original',
            sourceLineageIds: ['original'],
            agent: 'antigravity',
            previewMessages: [],
            isCurrent: () => true,
            runAttempt: () => new Promise<void>(resolve => { finishFirstFork = resolve; }),
        });

        let finishMidPassFork!: () => void;
        mock.preflight
            .mockImplementationOnce(async () => {
                // Start a second instant fork while pass 0 preflight is in flight.
                registerPendingPortableFork({
                    targetSessionId: 'late-branch',
                    sourceSessionId: 'original',
                    sourceLineageIds: ['original'],
                    agent: 'gemini',
                    previewMessages: [],
                    isCurrent: () => true,
                    runAttempt: () => new Promise<void>(resolve => { finishMidPassFork = resolve; }),
                });
                return { kind: 'supported', hasPendingIndex: false, dependents: [] };
            })
            .mockResolvedValueOnce({ kind: 'supported', hasPendingIndex: false, dependents: [] });

        const deletion = retainDependentHistory(['original']);
        await Promise.resolve();
        // Server preflight must not start until the first in-flight instant fork drains.
        expect(mock.preflight).not.toHaveBeenCalled();

        finishFirstFork();
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(mock.preflight).toHaveBeenCalledTimes(1);

        finishMidPassFork();
        await deletion;
        expect(mock.preflight).toHaveBeenCalledTimes(2);
    });

    it('drains in-flight instant portable forks and rejects late forks on legacy fallback path', async () => {
        mock.preflight.mockResolvedValue({ kind: 'unsupported' });
        delete mock.sessions.branch;
        let finishFork!: () => void;
        registerPendingPortableFork({
            targetSessionId: 'legacy-instant-branch',
            sourceSessionId: 'original',
            sourceLineageIds: ['original'],
            agent: 'antigravity',
            previewMessages: [],
            isCurrent: () => true,
            runAttempt: async () => {
                await new Promise<void>(resolve => { finishFork = resolve; });
                dependent('legacy-instant-branch');
            },
        });
        const pendingDelete = retainDependentHistory(['original']);
        await Promise.resolve();
        expect(mock.catalog).not.toHaveBeenCalled();
        finishFork();
        await pendingDelete;
        expect(mock.retain).toHaveBeenCalledWith('legacy-instant-branch', expect.anything(), expect.any(Function));
    });
});
afterEach(() => {
    resetPortableForkRuntime();
});
