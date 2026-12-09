import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ request: vi.fn(), account: {} }));
vi.mock('@/auth/accountRuntime', () => ({
    assertAccountRuntime: () => {},
    getRuntimeAccountSelection: () => mock.account,
}));
vi.mock('./apiSocket', () => ({ apiSocket: { request: mock.request } }));

import {
    fetchDeletionPreflight,
    fetchPendingDependencyIndexPage,
    releaseDeletePlanDependencies,
    resolvePortableAttachmentDependencies,
    submitSessionDependencyIndex,
} from './apiSessionDependencies';

const jsonResponse = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
});

describe('apiSessionDependencies', () => {
    beforeEach(() => vi.clearAllMocks());

    it('treats 404/501 on v3 preflight and pending routes as unsupported old server', async () => {
        mock.request.mockResolvedValueOnce(jsonResponse(404, { error: 'Not Found' }));
        expect(await fetchDeletionPreflight(['s1'])).toEqual({ kind: 'unsupported' });

        mock.request.mockResolvedValueOnce(jsonResponse(501, { error: 'Not Implemented' }));
        expect(await fetchPendingDependencyIndexPage()).toEqual({ kind: 'unsupported' });
    });

    it('parses pending pages, batch index responses, preflight dependents, and resolve counts', async () => {
        mock.request.mockResolvedValueOnce(jsonResponse(200, {
            sessions: [{ id: 's1', metadata: 'enc', metadataVersion: 2, dataEncryptionKey: null, active: false }],
            nextCursor: 'dep_v1_s1',
            hasMore: true,
        }));
        expect(await fetchPendingDependencyIndexPage({ limit: 50 })).toEqual({
            kind: 'page',
            sessions: [{ id: 's1', metadata: 'enc', metadataVersion: 2, dataEncryptionKey: null, active: false }],
            nextCursor: 'dep_v1_s1',
            hasMore: true,
        });

        mock.request.mockResolvedValueOnce(jsonResponse(200, { indexedSessionIds: ['s1'], staleSessionIds: [] }));
        expect(await submitSessionDependencyIndex([{ sessionId: 's1', metadataVersion: 2, dependencies: [] }])).toEqual({
            indexedSessionIds: ['s1'],
            staleSessionIds: [],
        });

        mock.request.mockResolvedValueOnce(jsonResponse(200, { hasPendingIndex: false, dependents: [] }));
        expect(await fetchDeletionPreflight(['s1'])).toEqual({ kind: 'supported', hasPendingIndex: false, dependents: [] });

        mock.request.mockResolvedValueOnce(jsonResponse(200, { resolvedCount: 2 }));
        expect(await resolvePortableAttachmentDependencies({
            dependentSessionId: 'd1', expectedMetadataVersion: 2, sourceSessionIds: ['s1', 's2'],
        })).toEqual({ kind: 'resolved', resolvedCount: 2 });

        mock.request.mockResolvedValueOnce(jsonResponse(409, { error: 'dependency-index-stale' }));
        expect(await resolvePortableAttachmentDependencies({
            dependentSessionId: 'd1', expectedMetadataVersion: 2, sourceSessionIds: ['s1'],
        })).toEqual({ kind: 'stale' });

        mock.request.mockResolvedValueOnce(jsonResponse(404, { error: 'Session not found' }));
        expect(await resolvePortableAttachmentDependencies({
            dependentSessionId: 'd1', expectedMetadataVersion: 2, sourceSessionIds: ['s1'],
        })).toEqual({ kind: 'stale' });
    });

    it('distinguishes old-server 404 from Session not found 404 and parses 409 conflicts on delete-plan-release', async () => {
        mock.request.mockResolvedValueOnce(jsonResponse(404, { message: 'Route POST:/v3/sessions/r/delete-plan-release not found', error: 'Not Found' }));
        expect(await releaseDeletePlanDependencies('r', { expectedRootMetadataVersion: 1, sessionIds: ['r'] })).toEqual({ kind: 'unsupported' });

        mock.request.mockResolvedValueOnce(jsonResponse(404, { error: 'Session not found' }));
        await expect(releaseDeletePlanDependencies('r', { expectedRootMetadataVersion: 1, sessionIds: ['r'] })).rejects.toThrow('http (404)');

        mock.request.mockResolvedValueOnce(jsonResponse(409, { error: 'session-has-dependents', dependentSessionIds: ['ext'] }));
        expect(await releaseDeletePlanDependencies('r', { expectedRootMetadataVersion: 1, sessionIds: ['r'] })).toEqual({
            kind: 'conflict',
            errorCode: 'session-has-dependents',
            dependentSessionIds: ['ext'],
        });
    });
});
