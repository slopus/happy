import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from './storageTypes';

const mocks = vi.hoisted(() => ({
    sessions: {} as Record<string, Session>,
    requestArchive: vi.fn(),
    kill: vi.fn(),
    archive: vi.fn(),
    updateMetadata: vi.fn(),
}));

vi.mock('@/auth/accountRuntime', () => ({
    assertAccountRuntime: () => {},
}));
vi.mock('@/utils/sessionUtils', () => ({
    getSessionName: (session: Session) => session.metadata?.summary?.text ?? session.id,
}));
vi.mock('./storage', () => ({
    storage: {
        getState: () => ({
            sessions: mocks.sessions,
            applySessions: (rows: Session[]) => {
                for (const row of rows) mocks.sessions[row.id] = row;
            },
        }),
    },
}));
vi.mock('./ops', () => ({
    sessionRequestArchiveMetadata: (...args: unknown[]) => mocks.requestArchive(...args),
    sessionKill: (...args: unknown[]) => mocks.kill(...args),
    sessionArchive: (...args: unknown[]) => mocks.archive(...args),
    sessionUpdateMetadata: (...args: unknown[]) => mocks.updateMetadata(...args),
}));
vi.mock('./portableSessionFork', () => ({
    forkPortableSession: vi.fn(),
}));

import { archiveSideChatSession, listSessionSideChats, promoteSideChatSession } from './sideChatSession';

function makeSession(
    id: string,
    overrides: Omit<Partial<Session>, 'metadata'> & { metadata?: Partial<NonNullable<Session['metadata']>> } = {},
): Session {
    const { metadata, ...rest } = overrides;
    return {
        id,
        seq: 1,
        createdAt: 1000,
        updatedAt: 1000,
        active: true,
        activeAt: 1000,
        metadata: {
            path: '/repo',
            host: 'mac',
            machineId: 'm-1',
            flavor: 'codex',
            ...metadata,
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
        ...rest,
    };
}

describe('sideChatSession lifecycle safety and scaling', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.sessions = {};
        mocks.requestArchive.mockResolvedValue(undefined);
        mocks.kill.mockResolvedValue({ success: true });
        mocks.archive.mockResolvedValue({ success: true });
    });

    it('fails closed on archive and promote when conversationActiveSessionId conflicts with an unrelated session (R2-P0-7)', async () => {
        mocks.sessions = {
            'side-root': makeSession('side-root', {
                metadata: {
                    conversationActiveSessionId: 'unrelated-victim',
                    sideChat: { version: 1, parentSessionId: 'parent-1' },
                },
            }),
            // Unrelated session on a different path / without conversationRootSessionId pointing to side-root
            'unrelated-victim': makeSession('unrelated-victim', {
                metadata: { path: '/other-repo', flavor: 'claude' },
            }),
            'ordinary-chat': makeSession('ordinary-chat'),
        };

        await expect(archiveSideChatSession('side-root')).rejects.toThrow('side-chat-chain-unverified');
        await expect(promoteSideChatSession('side-root')).rejects.toThrow('side-chat-chain-unverified');
        await expect(archiveSideChatSession('ordinary-chat')).rejects.toThrow('not-a-side-chat');
        expect(mocks.requestArchive).not.toHaveBeenCalled();
        expect(mocks.kill).not.toHaveBeenCalled();
        expect(mocks.archive).not.toHaveBeenCalled();
    });

    it('archives only verified chain members for a valid switched side chat (R2-P0-7)', async () => {
        mocks.sessions = {
            'side-root': makeSession('side-root', {
                metadata: {
                    conversationActiveSessionId: 'side-exec-2',
                    sideChat: { version: 1, parentSessionId: 'parent-1' },
                },
            }),
            'side-exec-2': makeSession('side-exec-2', {
                metadata: {
                    conversationRootSessionId: 'side-root',
                    continuationOfSessionId: 'side-root',
                },
            }),
            'unrelated-chat': makeSession('unrelated-chat'),
        };

        await archiveSideChatSession('side-root');
        expect(mocks.kill.mock.calls.map(c => c[0])).toEqual(['side-exec-2', 'side-root']);
    });

    it('lists side chats across 2000 sessions in linear time using a single snapshot index (R2-P2-3)', () => {
        const sessions: Record<string, Session> = {
            'parent-1': makeSession('parent-1'),
            'side-match': makeSession('side-match', {
                metadata: { sideChat: { version: 1, parentSessionId: 'parent-1' } },
            }),
        };
        for (let i = 0; i < 2000; i++) {
            sessions[`ordinary-${i}`] = makeSession(`ordinary-${i}`, { createdAt: 2000 + i });
        }

        const start = performance.now();
        const found = listSessionSideChats(sessions, 'parent-1');
        const elapsedMs = performance.now() - start;

        expect(found.map(s => s.id)).toEqual(['side-match']);
        expect(elapsedMs).toBeLessThan(150);
    });

    it('hides preparing side chats by default, rejects promote on incomplete chain, and retries archive after archiveRequested (R3-P0-4, R3-P1-6, R3-P1-7)', async () => {
        mocks.sessions = {
            'parent-1': makeSession('parent-1'),
            'side-preparing': makeSession('side-preparing', {
                metadata: { sideChat: { version: 1, parentSessionId: 'parent-1', preparing: true, launchRequestId: 'l1' } },
            }),
            'side-ready': makeSession('side-ready', {
                metadata: { sideChat: { version: 1, parentSessionId: 'parent-1' } },
            }),
            // Incomplete chain: root points to missing intermediate, yet exec claims root
            'broken-root': makeSession('broken-root', {
                metadata: {
                    conversationActiveSessionId: 'broken-leaf',
                    sideChat: { version: 1, parentSessionId: 'parent-1' },
                },
            }),
            'broken-leaf': makeSession('broken-leaf', {
                metadata: {
                    conversationRootSessionId: 'broken-root',
                    continuationOfSessionId: 'missing-middle',
                },
            }),
            // Retryable archive: lifecycleState already 'archiveRequested' after prior failed kill/archive RPC
            'retry-archive': makeSession('retry-archive', {
                metadata: {
                    lifecycleState: 'archiveRequested',
                    sideChat: { version: 1, parentSessionId: 'parent-1' },
                },
            }),
        };

        // R3-P0-4: preparing child hidden by default, visible only when includePreparing=true
        expect(listSessionSideChats(mocks.sessions, 'parent-1').map(s => s.id)).toEqual(['side-ready']);
        expect(listSessionSideChats(mocks.sessions, 'parent-1', undefined, { includePreparing: true }).map(s => s.id))
            .toEqual(['side-preparing', 'side-ready']);

        // R3-P1-7: promoteSideChatSession rejects incomplete chain AND preparing child
        await expect(promoteSideChatSession('broken-root')).rejects.toThrow('side-chat-chain-unverified');
        await expect(promoteSideChatSession('side-preparing')).rejects.toThrow('side-chat-preparing');

        // R3-P1-6: archiveSideChatSession retries kill/archive on an archiveRequested session without re-requesting metadata
        await archiveSideChatSession('retry-archive');
        expect(mocks.requestArchive).not.toHaveBeenCalled();
        expect(mocks.kill).toHaveBeenCalledWith('retry-archive');
    });
});
