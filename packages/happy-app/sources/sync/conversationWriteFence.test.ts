import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from './storageTypes';
const mock = vi.hoisted(() => ({ sessions: {} as Record<string, Session>, refresh: vi.fn(), request: vi.fn(), assert: vi.fn() }));
vi.mock('./storage', () => ({ storage: { getState: () => ({ sessions: mock.sessions }) } }));
vi.mock('./sync', () => ({ sync: { refreshConversationSession: mock.refresh } }));
vi.mock('./apiSocket', () => ({ apiSocket: { request: mock.request } }));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: mock.assert }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
import { enrollConversationWriteFence } from './conversationWriteFence';
const session = (id: string, metadata: object, metadataVersion: number): Session => ({ id, seq: 0, metadataVersion,
    metadata: { path: '/project', machineId: 'machine', host: 'host', ...metadata } } as Session);
beforeEach(() => {
    vi.resetAllMocks();
    mock.sessions = {
        root: session('root', { conversationActiveSessionId: 'active' }, 4),
        old: session('old', { continuationOfSessionId: 'root' }, 2),
        active: session('active', { conversationRootSessionId: 'root', continuationOfSessionId: 'old' }, 3),
        candidate: session('candidate', { continuationOfSessionId: 'active' }, 1),
    };
    mock.refresh.mockResolvedValue(true);
    mock.request.mockResolvedValue({ ok: true, json: async () => ({ rootSessionId: 'root', rootMetadataVersion: 4 }) });
});
describe('persistent conversation write enrollment', () => {
    it('registers every committed predecessor and the candidate before allowing a handoff', async () => {
        await enrollConversationWriteFence('root', 'candidate');
        const [url, options] = mock.request.mock.calls[0];
        expect(url).toBe('/v3/sessions/root/conversation-write-fence');
        expect(JSON.parse(options.body)).toEqual({ expectedMetadataVersion: 4, members: [
            { sessionId: 'active', metadataVersion: 3 }, { sessionId: 'old', metadataVersion: 2 },
            { sessionId: 'root', metadataVersion: 4 }, { sessionId: 'candidate', metadataVersion: 1 },
        ] });
    });
    it('fails closed when an old server cannot enroll instead of silently using an unguarded lane', async () => {
        mock.request.mockResolvedValue({ ok: false, status: 404 });
        await expect(enrollConversationWriteFence('root')).rejects.toThrow('session.agentSwitchUpgradeRequired');
    });
    it('rejects a changed root after the registration response and never treats it as current authority', async () => {
        mock.request.mockImplementation(async () => { mock.sessions.root.metadataVersion = 5; return { ok: true,
            json: async () => ({ rootSessionId: 'root', rootMetadataVersion: 4 }) }; });
        await expect(enrollConversationWriteFence('root')).rejects.toThrow('session.agentSwitchChanged');
    });
    it.each(['foreign-path', 'cycle', 'foreign-root'])('rejects %s before registering any member', async kind => {
        if (kind === 'foreign-path') mock.sessions.old.metadata!.path = '/other';
        if (kind === 'cycle') mock.sessions.old.metadata!.continuationOfSessionId = 'active';
        if (kind === 'foreign-root') mock.sessions.active.metadata!.conversationRootSessionId = 'other';
        await expect(enrollConversationWriteFence('root')).rejects.toThrow('session.agentSwitchChanged');
        expect(mock.request).not.toHaveBeenCalled();
    });
});
