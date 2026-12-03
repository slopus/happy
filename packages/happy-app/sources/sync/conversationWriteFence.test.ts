import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from './storageTypes';
const mock = vi.hoisted(() => ({ sessions: {} as Record<string, Session>, refresh: vi.fn(), request: vi.fn(), assert: vi.fn(),
    account: {} as object | null, serverId: 'server', keys: new Map<string, object>(),
    encryption: {} as { getSessionEncryption: (id: string) => object | undefined } }));
vi.mock('./storage', () => ({ storage: { getState: () => ({ sessions: mock.sessions }) } }));
vi.mock('./sync', () => ({ sync: { refreshConversationSession: mock.refresh,
    get encryption() { return mock.encryption; }, get serverID() { return mock.serverId; } } }));
vi.mock('./apiSocket', () => ({ apiSocket: { request: mock.request } }));
vi.mock('@/auth/accountRuntime', () => ({ assertAccountRuntime: mock.assert, getRuntimeAccountSelection: () => mock.account }));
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
    mock.account = {};
    mock.serverId = 'server';
    mock.keys = new Map(Object.keys(mock.sessions).map(id => [id, {}]));
    mock.encryption = { getSessionEncryption: id => mock.keys.get(id) };
    mock.refresh.mockResolvedValue(true);
    mock.request.mockResolvedValue({ ok: true, json: async () => ({ rootSessionId: 'root', rootMetadataVersion: 4 }) });
});
describe('persistent conversation write enrollment', () => {
    it('keeps ordinary enrollment available while the active model streams during predecessor reads', async () => {
        mock.sessions.active.thinking = true;
        mock.refresh.mockImplementation(async (id: string) => {
            if (id === 'old') { mock.sessions.active.seq = 1; mock.sessions.active.lastMessageAt = 10; }
            return true;
        });
        await expect(enrollConversationWriteFence('root')).resolves.toBeUndefined();
        expect(mock.request).toHaveBeenCalledTimes(1);
        expect(mock.sessions.active.seq).toBe(1); expect(mock.sessions.root.metadata!.conversationSwitch).toBeUndefined();
    });
    describe('one-shot recovery from an explicit stale registration', () => {
        beforeEach(() => {
            mock.sessions.root.metadata!.conversationSwitch = { id: 'same-request', sourceSessionId: 'active' };
            Object.assign(mock.sessions.candidate.metadata!, { parentSessionId: 'active', crossAgentRequestId: 'same-request', hostPid: 123 });
        });
        const stale = () => ({ ok: false, status: 409, json: async () => ({ error: 'conversation-write-fence-stale' }) });

        it('refreshes the same complete scope once and registers its current versions without creating another request', async () => {
            let conflicted = false;
            mock.request.mockImplementation(async () => {
                if (!conflicted) { conflicted = true; return stale(); }
                return { ok: true, json: async () => ({ rootSessionId: 'root', rootMetadataVersion: 5 }) };
            });
            mock.refresh.mockImplementation(async (id: string) => {
                if (conflicted && id === 'root') mock.sessions.root.metadataVersion = 5;
                if (conflicted && id === 'candidate') mock.sessions.candidate.metadataVersion = 2;
                return true;
            });
            await expect(enrollConversationWriteFence('root', 'candidate')).resolves.toBeUndefined();
            expect(mock.request).toHaveBeenCalledTimes(2);
            expect(JSON.parse(mock.request.mock.calls[1][1].body)).toEqual({ expectedMetadataVersion: 5, members: [
                { sessionId: 'active', metadataVersion: 3 }, { sessionId: 'old', metadataVersion: 2 },
                { sessionId: 'root', metadataVersion: 5 }, { sessionId: 'candidate', metadataVersion: 2 },
            ] });
            for (const id of ['root', 'active', 'old', 'candidate']) expect(mock.refresh.mock.calls.filter(([value]) => value === id)).toHaveLength(2);
            expect(mock.request.mock.calls.map(([url]) => url)).toEqual(['/v3/sessions/root/conversation-write-fence', '/v3/sessions/root/conversation-write-fence']);
            expect(mock.sessions.root.metadata!.conversationSwitch?.id).toBe('same-request');
        });

        it('ends the same operation after a second explicit stale conflict without looping', async () => {
            mock.request.mockImplementation(async () => stale());
            await expect(enrollConversationWriteFence('root', 'candidate')).rejects.toThrow('session.agentSwitchChanged');
            expect(mock.request).toHaveBeenCalledTimes(2);
        });

        it('revalidates cached source bindings but re-registers only the new candidate after normal startup updates', async () => {
            await enrollConversationWriteFence('root'); mock.refresh.mockClear();
            let conflicted = false;
            mock.request.mockImplementation(async () => {
                if (!conflicted) { conflicted = true; return stale(); }
                return { ok: true, json: async () => ({ rootSessionId: 'root', rootMetadataVersion: 4 }) };
            });
            mock.refresh.mockImplementation(async (id: string) => {
                if (conflicted && id === 'candidate') {
                    mock.sessions.candidate.metadataVersion = 2;
                    Object.assign(mock.sessions.candidate.metadata!, { currentModelCode: 'startup-ready-model', modelsUpdatedAt: 10 });
                }
                return true;
            });
            await expect(enrollConversationWriteFence('root', 'candidate')).resolves.toBeUndefined();
            expect(mock.request).toHaveBeenCalledTimes(3);
            expect(JSON.parse(mock.request.mock.calls[1][1].body).members).toEqual([{ sessionId: 'candidate', metadataVersion: 1 }]);
            expect(JSON.parse(mock.request.mock.calls[2][1].body)).toEqual({ expectedMetadataVersion: 4, members: [{ sessionId: 'candidate', metadataVersion: 2 }] });
            expect(mock.refresh.mock.calls.map(([id]) => id)).toEqual(['root', 'candidate', 'root', 'active', 'old', 'candidate']);
        });

        it('rechecks already read member identities after the last fresh candidate read', async () => {
            let conflicted = false;
            mock.request.mockImplementation(async () => { conflicted = true; return stale(); });
            mock.refresh.mockImplementation(async (id: string) => {
                if (conflicted && id === 'candidate') mock.sessions.old.metadata!.codexThreadId = 'changed-after-member-read';
                return true;
            });
            await expect(enrollConversationWriteFence('root', 'candidate')).rejects.toThrow('session.agentSwitchChanged');
            expect(mock.request).toHaveBeenCalledTimes(1);
        });

        it.each(['conversation-write-fence-bound', 'conversation-write-fence-scheduled-task-bound', 'conflict', undefined])(
            'does not retry a different registration error (%s)', async error => {
                mock.request.mockResolvedValue({ ok: false, status: 409, json: async () => ({ error }) });
                await expect(enrollConversationWriteFence('root', 'candidate')).rejects.toThrow();
                expect(mock.request).toHaveBeenCalledTimes(1);
            });

        it.each(['account', 'server', 'encryption-owner', 'root-key', 'member-key'])(
            'does not retry an old registration after its %s owner changes', async kind => {
                mock.request.mockImplementation(async () => {
                    if (kind === 'account') mock.account = {};
                    if (kind === 'server') mock.serverId = 'other-server';
                    if (kind === 'encryption-owner') mock.encryption = { getSessionEncryption: id => mock.keys.get(id) };
                    if (kind === 'root-key') mock.keys.set('root', {});
                    if (kind === 'member-key') mock.keys.set('old', {});
                    return stale();
                });
                await expect(enrollConversationWriteFence('root', 'candidate')).rejects.toThrow('session.agentSwitchChanged');
                expect(mock.request).toHaveBeenCalledTimes(1);
            });

        it.each(['root', 'source', 'request', 'candidate', 'candidate-parent', 'candidate-request', 'candidate-context', 'middle-native', 'middle-clear'])(
            'rejects a changed %s identity during the one fresh recovery pass', async kind => {
                let conflicted = false;
                mock.request.mockImplementation(async () => { conflicted = true; return stale(); });
                mock.refresh.mockImplementation(async () => {
                    if (conflicted) {
                        if (kind === 'root') mock.sessions.root.metadata!.conversationRootSessionId = 'other-root';
                        if (kind === 'source') mock.sessions.active.seq = 1;
                        if (kind === 'request') mock.sessions.root.metadata!.conversationSwitch!.id = 'other-request';
                        if (kind === 'candidate') mock.sessions.candidate.metadata!.hostPid = 124;
                        if (kind === 'candidate-parent') mock.sessions.candidate.metadata!.parentSessionId = 'other-source';
                        if (kind === 'candidate-request') mock.sessions.candidate.metadata!.crossAgentRequestId = 'other-request';
                        if (kind === 'candidate-context') mock.sessions.candidate.metadata!.portableContext = { id: 'changed-context' } as any;
                        if (kind === 'middle-native') mock.sessions.old.metadata!.codexThreadId = 'changed-native-thread';
                        if (kind === 'middle-clear') mock.sessions.old.metadata!.portableContextBoundary = { id: 'changed-clear', afterSeq: 0 };
                    }
                    return true;
                });
                await expect(enrollConversationWriteFence('root', 'candidate')).rejects.toThrow('session.agentSwitchChanged');
                expect(mock.request).toHaveBeenCalledTimes(1);
            });
    });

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

    it('reuses immutable bindings while registering only a new candidate and still refreshing root authority', async () => {
        await enrollConversationWriteFence('root');
        mock.refresh.mockClear();
        await enrollConversationWriteFence('root', 'candidate');
        expect(mock.refresh.mock.calls).toEqual([['root'], ['candidate']]);
        expect(JSON.parse(mock.request.mock.calls[1][1].body)).toEqual({ expectedMetadataVersion: 4,
            members: [{ sessionId: 'candidate', metadataVersion: 1 }] });
        mock.refresh.mockClear();
        await enrollConversationWriteFence('root', 'candidate');
        expect(mock.refresh.mock.calls).toEqual([['root']]);
        expect(mock.request).toHaveBeenCalledTimes(2);
    });

    it('does not cache metadata versions or the active pointer as authority', async () => {
        await enrollConversationWriteFence('root', 'candidate');
        mock.sessions.root.metadata!.conversationActiveSessionId = 'candidate';
        mock.sessions.candidate.metadata!.conversationRootSessionId = 'root';
        mock.sessions.root.metadataVersion = 5;
        mock.refresh.mockClear();
        await enrollConversationWriteFence('root');
        expect(mock.refresh.mock.calls).toEqual([['root']]);
        expect(mock.request).toHaveBeenCalledTimes(1);
        // A different device can move authority to an unknown/invalid session.
        mock.refresh.mockImplementation(async () => { mock.sessions.root.metadata!.conversationActiveSessionId = 'missing'; return true; });
        await expect(enrollConversationWriteFence('root')).rejects.toThrow('session.agentSwitchChanged');
        expect(mock.request).toHaveBeenCalledTimes(1);
    });

    it.each(['foreign-path', 'cycle', 'foreign-root', 'wrong-candidate-source'])('still rejects a cached %s lineage', async kind => {
        await enrollConversationWriteFence('root', 'candidate');
        if (kind === 'foreign-path') mock.sessions.old.metadata!.path = '/other';
        if (kind === 'cycle') mock.sessions.old.metadata!.continuationOfSessionId = 'active';
        if (kind === 'foreign-root') mock.sessions.active.metadata!.conversationRootSessionId = 'other';
        if (kind === 'wrong-candidate-source') mock.sessions.candidate.metadata!.continuationOfSessionId = 'root';
        await expect(enrollConversationWriteFence('root', 'candidate')).rejects.toThrow('session.agentSwitchChanged');
        expect(mock.request).toHaveBeenCalledTimes(1);
    });

    it('never reuses a known immutable binding for another root after metadata detaches', async () => {
        await enrollConversationWriteFence('root', 'candidate');
        mock.sessions.other = session('other', {}, 1);
        mock.keys.set('other', {});
        mock.sessions.candidate.metadata!.continuationOfSessionId = 'other';
        await expect(enrollConversationWriteFence('other', 'candidate')).rejects.toThrow('session.agentSwitchChanged');
        expect(mock.request).toHaveBeenCalledTimes(1);
    });

    it.each(['account', 'server', 'encryption-owner', 'root-key', 'member-key'])('requires registration again after %s changes', async kind => {
        await enrollConversationWriteFence('root', 'candidate');
        if (kind === 'account') mock.account = {};
        if (kind === 'server') mock.serverId = 'other-server';
        if (kind === 'encryption-owner') mock.encryption = { getSessionEncryption: id => mock.keys.get(id) };
        if (kind === 'root-key') mock.keys.set('root', {});
        if (kind === 'member-key') mock.keys.set('old', {});
        await enrollConversationWriteFence('root', 'candidate');
        expect(mock.request).toHaveBeenCalledTimes(2);
        const body = JSON.parse(mock.request.mock.calls[1][1].body);
        if (kind === 'root-key') expect(body.members).toEqual([{ sessionId: 'root', metadataVersion: 4 }]);
        else if (kind === 'member-key') expect(body.members).toEqual([{ sessionId: 'old', metadataVersion: 2 }]);
        else expect(body.members).toHaveLength(4);
    });

    it.each(['account', 'server', 'encryption-owner', 'root-key', 'member-key'])('rejects a late successful ACK after %s changes', async kind => {
        const originalRequest = mock.request.getMockImplementation()!;
        mock.request.mockImplementationOnce(async () => {
            if (kind === 'account') mock.account = {};
            if (kind === 'server') mock.serverId = 'other-server';
            if (kind === 'encryption-owner') mock.encryption = { getSessionEncryption: id => mock.keys.get(id) };
            if (kind === 'root-key') mock.keys.set('root', {});
            if (kind === 'member-key') mock.keys.set('old', {});
            return originalRequest();
        });
        await expect(enrollConversationWriteFence('root', 'candidate')).rejects.toThrow('session.agentSwitchChanged');
        await enrollConversationWriteFence('root', 'candidate');
        expect(mock.request).toHaveBeenCalledTimes(2);
        expect(JSON.parse(mock.request.mock.calls[1][1].body).members).toHaveLength(4);
    });

    it.each(['http-error', 'bad-receipt', 'lost-ack'])('does not establish cache facts after %s', async kind => {
        if (kind === 'http-error') mock.request.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'conflict' }) });
        if (kind === 'bad-receipt') mock.request.mockResolvedValueOnce({ ok: true, json: async () => ({ rootSessionId: 'wrong-root', rootMetadataVersion: 4 }) });
        if (kind === 'lost-ack') mock.request.mockRejectedValueOnce(new Error('network-lost'));
        await expect(enrollConversationWriteFence('root', 'candidate')).rejects.toThrow();
        await enrollConversationWriteFence('root', 'candidate');
        expect(mock.request).toHaveBeenCalledTimes(2);
        expect(JSON.parse(mock.request.mock.calls[1][1].body).members).toHaveLength(4);
    });

    it('bounds long-lived receipt memory and safely re-registers an evicted conversation', async () => {
        mock.sessions = {};
        mock.request.mockImplementation(async (url: string) => ({ ok: true,
            json: async () => ({ rootSessionId: url.split('/')[3], rootMetadataVersion: 1 }) }));
        for (let index = 0; index < 4096; index++) {
            const id = `root-${index}`;
            mock.sessions[id] = session(id, {}, 1);
            mock.keys.set(id, {});
            await enrollConversationWriteFence(id);
        }
        await enrollConversationWriteFence('root-0');
        expect(mock.request).toHaveBeenCalledTimes(4096);
        mock.sessions.extra = session('extra', {}, 1);
        mock.keys.set('extra', {});
        await enrollConversationWriteFence('extra');
        await enrollConversationWriteFence('extra');
        expect(mock.request).toHaveBeenCalledTimes(4097);
        await enrollConversationWriteFence('root-0');
        expect(mock.request).toHaveBeenCalledTimes(4098);
        expect(JSON.parse(mock.request.mock.calls.at(-1)![1].body)).toEqual({ expectedMetadataVersion: 1,
            members: [{ sessionId: 'root-0', metadataVersion: 1 }] });
    });
});
