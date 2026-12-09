import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
    sessions: {} as Record<string, any>, catalog: vi.fn(), read: vi.fn(), retain: vi.fn(), encryption: {}, account: {},
}));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: () => {}, getRuntimeAccountSelection: () => mock.account }));
vi.mock('./storage', () => ({ storage: { getState: () => mock } }));
vi.mock('./sync', () => ({ sync: { get encryption() { return mock.encryption; }, refreshSessionCatalogForDeletion: mock.catalog } }));
vi.mock('./sessionContextHandoff', () => ({ readFrozenPrefix: mock.read }));
vi.mock('./retainPortableContextAttachments', () => ({ retainPortableContextAttachments: mock.retain }));
import { retainDependentHistory } from './retainDependentHistory';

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
});
