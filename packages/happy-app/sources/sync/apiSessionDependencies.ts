import {
    SessionDeletionPreflightResponseSchema,
    SessionDependencyIndexBatchResponseSchema,
    SessionDependencyPendingPageSchema,
    type SessionDeletionPreflightResponse,
    type SessionDependencyIndexBatchResponse,
    type SessionDependencyIndexEntry,
    type SessionDependencyPendingPage,
    type SessionDependencyResolveRequest,
    type SessionDeletePlanReleaseRequest,
} from '@slopus/happy-wire';
import { z } from 'zod';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { apiSocket } from './apiSocket';
import { SessionRequestError } from './sessionRequestError';

const DEPENDENCY_REQUEST_TIMEOUT_MS = 20_000;

const resolveResponseSchema = z.object({
    resolvedCount: z.number().int().nonnegative(),
});

const releaseResponseSchema = z.object({
    releasedCount: z.number().int().nonnegative(),
});

async function runBoundedRequest<T>(
    path: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
): Promise<T> {
    assertAccountRuntime();
    const account = getRuntimeAccountSelection();
    const assertSameOwner = () => {
        assertAccountRuntime();
        if (getRuntimeAccountSelection() !== account) {
            throw new Error('dependent-history-owner-changed');
        }
    };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            reject(new SessionRequestError('timeout'));
            controller.abort();
        }, DEPENDENCY_REQUEST_TIMEOUT_MS);
    });
    try {
        return await Promise.race([
            (async () => {
                assertSameOwner();
                let response: Response;
                try {
                    response = await apiSocket.request(path, { ...init, signal: controller.signal });
                } catch {
                    throw new SessionRequestError('network');
                }
                assertSameOwner();
                let value: T;
                try {
                    value = await read(response);
                } catch (error) {
                    if (error instanceof SessionRequestError) throw error;
                    throw new SessionRequestError(error instanceof TypeError ? 'network' : 'invalid-response');
                }
                assertSameOwner();
                return value;
            })(),
            deadline,
        ]);
    } finally {
        clearTimeout(timer!);
        controller.abort();
    }
}

export async function fetchPendingDependencyIndexPage(options: {
    cursor?: string;
    limit?: number;
    maxBytes?: number;
} = {}): Promise<{ kind: 'unsupported' } | ({ kind: 'page' } & SessionDependencyPendingPage)> {
    const query = new URLSearchParams();
    if (options.cursor !== undefined) query.set('cursor', options.cursor);
    if (options.limit !== undefined) query.set('limit', String(options.limit));
    if (options.maxBytes !== undefined) query.set('maxBytes', String(options.maxBytes));
    const qs = query.toString();
    return runBoundedRequest(
        `/v3/sessions/dependency-index/pending${qs ? `?${qs}` : ''}`,
        { method: 'GET' },
        async response => {
            if (response.status === 404 || response.status === 501) return { kind: 'unsupported' as const };
            if (!response.ok) throw new SessionRequestError('http', response.status);
            return { kind: 'page' as const, ...SessionDependencyPendingPageSchema.parse(await response.json()) };
        },
    );
}

export async function submitSessionDependencyIndex(
    entries: readonly SessionDependencyIndexEntry[],
): Promise<SessionDependencyIndexBatchResponse> {
    return runBoundedRequest(
        '/v3/sessions/dependency-index',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ entries }),
        },
        async response => {
            if (!response.ok) throw new SessionRequestError('http', response.status);
            return SessionDependencyIndexBatchResponseSchema.parse(await response.json());
        },
    );
}

export async function fetchDeletionPreflight(
    deletingSessionIds: readonly string[],
): Promise<{ kind: 'unsupported' } | ({ kind: 'supported' } & SessionDeletionPreflightResponse)> {
    return runBoundedRequest(
        '/v3/sessions/deletion-preflight',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deletingSessionIds: [...deletingSessionIds] }),
        },
        async response => {
            if (response.status === 404 || response.status === 501) return { kind: 'unsupported' as const };
            if (!response.ok) throw new SessionRequestError('http', response.status);
            return { kind: 'supported' as const, ...SessionDeletionPreflightResponseSchema.parse(await response.json()) };
        },
    );
}

export async function resolvePortableAttachmentDependencies(
    input: SessionDependencyResolveRequest,
): Promise<{ kind: 'resolved'; resolvedCount: number } | { kind: 'stale' }> {
    return runBoundedRequest(
        '/v3/sessions/dependency-index/resolve',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
        },
        async response => {
            if (response.status === 409) return { kind: 'stale' as const };
            if (response.status === 404) {
                const body = await response.json().catch(() => null) as { error?: unknown } | null;
                if (body?.error === 'Session not found') return { kind: 'stale' as const };
                throw new SessionRequestError('http', 404);
            }
            if (!response.ok) throw new SessionRequestError('http', response.status);
            const parsed = resolveResponseSchema.parse(await response.json());
            return { kind: 'resolved' as const, resolvedCount: parsed.resolvedCount };
        },
    );
}

export async function releaseDeletePlanDependencies(
    rootSessionId: string,
    input: SessionDeletePlanReleaseRequest,
): Promise<
    | { kind: 'unsupported' }
    | { kind: 'released'; releasedCount: number }
    | { kind: 'conflict'; errorCode: string; dependentSessionIds?: string[] }
> {
    return runBoundedRequest(
        `/v3/sessions/${encodeURIComponent(rootSessionId)}/delete-plan-release`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
        },
        async response => {
            if (response.status === 404) {
                const body = await response.json().catch(() => null) as { error?: unknown } | null;
                if (body?.error === 'Session not found') throw new SessionRequestError('http', 404);
                return { kind: 'unsupported' as const };
            }
            if (response.status === 501) return { kind: 'unsupported' as const };
            if (response.status === 409) {
                const body = await response.json().catch(() => null) as { error?: unknown; dependentSessionIds?: unknown } | null;
                const errorCode = typeof body?.error === 'string' ? body.error : 'conflict';
                const dependentSessionIds = Array.isArray(body?.dependentSessionIds)
                    ? body.dependentSessionIds.filter((value): value is string => typeof value === 'string')
                    : undefined;
                return { kind: 'conflict' as const, errorCode, ...(dependentSessionIds?.length ? { dependentSessionIds } : {}) };
            }
            if (!response.ok) throw new SessionRequestError('http', response.status);
            const parsed = releaseResponseSchema.parse(await response.json());
            return { kind: 'released' as const, releasedCount: parsed.releasedCount };
        },
    );
}
