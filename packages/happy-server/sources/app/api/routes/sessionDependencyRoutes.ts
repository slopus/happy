import { db } from '@/storage/db';
import { inTx } from '@/storage/inTx';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
    SessionDeletionPreflightRequestSchema,
    SessionDeletePlanReleaseRequestSchema,
    SessionDependencyIndexBatchSchema,
    SessionDependencyResolveRequestSchema,
} from '@slopus/happy-wire';
import {
    assertSessionDeletionSafe,
    normalizeDependencyEdges,
    SessionDeleteBlockedError,
} from '@/app/session/sessionHistoryDependencies';
import type { Fastify } from '../types';

const PENDING_CURSOR_PREFIX = 'dep_v1_';
const DEFAULT_PENDING_LIMIT = 100;
const DEFAULT_PENDING_MAX_BYTES = 1_500_000;
const MIN_PENDING_MAX_BYTES = 64 * 1024;
const MAX_PENDING_MAX_BYTES = 4 * 1024 * 1024;
const SAFE_SESSION_ID = /^[a-zA-Z0-9_-]+$/;

type PendingRow = {
    id: string;
    metadata: string;
    metadataVersion: number;
    dataEncryptionKey: Uint8Array | Buffer | null;
    active: boolean;
    total_candidates: number;
};

type LockedSessionVersionRow = {
    id: string;
    metadataVersion: number;
    dependencyIndexedMetadataVersion: number | null;
};

export function sessionDependencyRoutes(app: Fastify) {
    /**
     * Metadata-only byte-budgeted keyset pagination over sessions whose current
     * metadataVersion has not been indexed into SessionHistoryDependency yet.
     * Excludes agentState and lastMessage and bounds payload inside SQL so
     * zero-knowledge backfill avoids over-fetching large metadata blobs.
     */
    app.get('/v3/sessions/dependency-index/pending', {
        preHandler: app.authenticate,
        schema: {
            querystring: z.object({
                cursor: z.string().max(300).optional(),
                limit: z.coerce.number().int().min(1).max(200).default(DEFAULT_PENDING_LIMIT),
                maxBytes: z.coerce.number().int().min(MIN_PENDING_MAX_BYTES).max(MAX_PENDING_MAX_BYTES).default(DEFAULT_PENDING_MAX_BYTES),
            }).optional(),
        },
    }, async (request, reply) => {
        const accountId = request.userId;
        const { cursor, limit = DEFAULT_PENDING_LIMIT, maxBytes = DEFAULT_PENDING_MAX_BYTES } = request.query ?? {};

        let cursorId: string | undefined;
        if (cursor !== undefined) {
            if (!cursor.startsWith(PENDING_CURSOR_PREFIX)) {
                return reply.code(400).send({ error: 'Invalid cursor format' });
            }
            const decoded = cursor.slice(PENDING_CURSOR_PREFIX.length);
            if (!decoded || !SAFE_SESSION_ID.test(decoded)) {
                return reply.code(400).send({ error: 'Invalid cursor format' });
            }
            cursorId = decoded;
        }

        const cursorClause = cursorId ? Prisma.sql`AND "id" > ${cursorId}` : Prisma.empty;
        const page = await db.$queryRaw<PendingRow[]>(Prisma.sql`
            WITH candidates AS (
                SELECT "id", "metadata", "metadataVersion", "dataEncryptionKey", "active",
                       ROW_NUMBER() OVER (ORDER BY "id" ASC) AS rn,
                       SUM(octet_length("metadata") + COALESCE(octet_length("dataEncryptionKey"), 0) * 2 + 256)
                           OVER (ORDER BY "id" ASC) AS running_bytes
                FROM (
                    SELECT "id", "metadata", "metadataVersion", "dataEncryptionKey", "active"
                    FROM "Session"
                    WHERE "accountId" = ${accountId}
                      AND ("dependencyIndexedMetadataVersion" IS NULL
                           OR "dependencyIndexedMetadataVersion" <> "metadataVersion")
                      ${cursorClause}
                    ORDER BY "id" ASC
                    LIMIT ${limit + 1}
                ) bounded
            )
            SELECT "id", "metadata", "metadataVersion", "dataEncryptionKey", "active",
                   (SELECT COUNT(*) FROM candidates)::int AS total_candidates
            FROM candidates
            WHERE rn = 1 OR (rn <= ${limit} AND running_bytes <= ${maxBytes})
            ORDER BY "id" ASC
        `);

        const totalCandidates = page[0]?.total_candidates ?? 0;
        const hasMore = totalCandidates > page.length;
        const nextCursor = hasMore && page.length > 0
            ? `${PENDING_CURSOR_PREFIX}${page[page.length - 1].id}`
            : null;

        return reply.send({
            sessions: page.map(row => ({
                id: row.id,
                metadata: row.metadata,
                metadataVersion: row.metadataVersion,
                dataEncryptionKey: row.dataEncryptionKey ? Buffer.from(row.dataEncryptionKey).toString('base64') : null,
                active: row.active,
            })),
            nextCursor,
            hasMore,
        });
    });

    /**
     * Persist client-extracted dependency edges with exact metadataVersion CAS.
     * Batches deletes, inserts, and raw-SQL version updates into 4 queries so a
     * 100-200 entry backfill completes well within the transaction deadline without
     * mutating archived sessions' `updatedAt`.
     */
    app.post('/v3/sessions/dependency-index', {
        preHandler: app.authenticate,
        schema: {
            body: SessionDependencyIndexBatchSchema,
        },
    }, async (request, reply) => {
        const accountId = request.userId;
        const { entries } = request.body;

        const allIds = new Set<string>();
        for (const entry of entries) {
            allIds.add(entry.sessionId);
            for (const dep of entry.dependencies) allIds.add(dep.sourceSessionId);
        }
        const sortedIds = [...allIds].sort();

        const result = await inTx(async tx => {
            const locked = new Map<string, LockedSessionVersionRow>();
            if (sortedIds.length > 0) {
                const rows = await tx.$queryRaw<LockedSessionVersionRow[]>(Prisma.sql`
                    SELECT "id", "metadataVersion", "dependencyIndexedMetadataVersion"
                    FROM "Session"
                    WHERE "accountId" = ${accountId}
                      AND "id" IN (${Prisma.join(sortedIds)})
                    ORDER BY "id" COLLATE "C" ASC
                    FOR UPDATE
                `);
                for (const row of rows) locked.set(row.id, row);
            }

            const existingIds = new Set(locked.keys());
            const indexedSessionIds: string[] = [];
            const staleSessionIds: string[] = [];
            const toWrite: Array<{ sessionId: string; metadataVersion: number }> = [];
            const newEdges: Array<{ accountId: string; dependentSessionId: string; sourceSessionId: string; kind: string }> = [];

            for (const entry of entries) {
                const row = locked.get(entry.sessionId);
                if (!row || row.metadataVersion !== entry.metadataVersion) {
                    staleSessionIds.push(entry.sessionId);
                    continue;
                }
                // Idempotent at the same metadataVersion: do not overwrite already-resolved
                // portable_attachments edges if a concurrent client re-submits this version.
                if (row.dependencyIndexedMetadataVersion === entry.metadataVersion) {
                    indexedSessionIds.push(entry.sessionId);
                    continue;
                }
                toWrite.push({ sessionId: entry.sessionId, metadataVersion: entry.metadataVersion });
                for (const edge of normalizeDependencyEdges(entry.sessionId, existingIds, entry.dependencies)) {
                    newEdges.push({
                        accountId,
                        dependentSessionId: entry.sessionId,
                        sourceSessionId: edge.sourceSessionId,
                        kind: edge.kind,
                    });
                }
                row.dependencyIndexedMetadataVersion = entry.metadataVersion;
                indexedSessionIds.push(entry.sessionId);
            }

            if (toWrite.length > 0) {
                await tx.sessionHistoryDependency.deleteMany({
                    where: {
                        accountId,
                        dependentSessionId: { in: toWrite.map(item => item.sessionId) },
                    },
                });
                if (newEdges.length > 0) {
                    await tx.sessionHistoryDependency.createMany({
                        data: newEdges,
                        skipDuplicates: true,
                    });
                }
                const values = Prisma.join(
                    toWrite.map(item => Prisma.sql`(${item.sessionId}, ${item.metadataVersion})`),
                );
                await tx.$executeRaw(Prisma.sql`
                    UPDATE "Session" AS s
                    SET "dependencyIndexedMetadataVersion" = v."version"::integer
                    FROM (VALUES ${values}) AS v("id", "version")
                    WHERE s."id" = v."id"
                      AND s."accountId" = ${accountId}
                      AND s."metadataVersion" = v."version"::integer
                `);
            }

            return { indexedSessionIds, staleSessionIds };
        });

        return reply.send(result);
    });

    /**
     * O(1) deletion preflight backed by the partial unindexed index and
     * SessionHistoryDependency(accountId, sourceSessionId).
     *
     * When deleting a single session, that target itself is excluded from the
     * unindexed check (matching DELETE /v1/sessions/:id). When deleting 2+
     * sessions sequentially, every target will still exist when earlier targets
     * are deleted, so all account sessions must be indexed before starting.
     */
    app.post('/v3/sessions/deletion-preflight', {
        preHandler: app.authenticate,
        schema: {
            body: SessionDeletionPreflightRequestSchema,
        },
    }, async (request, reply) => {
        const accountId = request.userId;
        const { deletingSessionIds } = request.body;
        const idList = Prisma.join(deletingSessionIds);
        const pendingExclusion = deletingSessionIds.length === 1
            ? Prisma.sql`AND "id" <> ${deletingSessionIds[0]}`
            : Prisma.empty;

        const [unindexed, dependents] = await Promise.all([
            db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
                SELECT "id" FROM "Session"
                WHERE "accountId" = ${accountId}
                  ${pendingExclusion}
                  AND ("dependencyIndexedMetadataVersion" IS NULL
                       OR "dependencyIndexedMetadataVersion" <> "metadataVersion")
                LIMIT 1
            `),
            db.$queryRaw<Array<{
                dependentSessionId: string;
                sourceSessionId: string;
                kind: 'live_continuation' | 'conversation_segment' | 'portable_attachments';
                dependentMetadataVersion: number;
                dependentActive: boolean;
            }>>(Prisma.sql`
                SELECT d."dependentSessionId",
                       d."sourceSessionId",
                       d."kind",
                       s."metadataVersion" AS "dependentMetadataVersion",
                       s."active" AS "dependentActive"
                FROM "SessionHistoryDependency" d
                JOIN "Session" s
                  ON s."id" = d."dependentSessionId"
                 AND s."accountId" = d."accountId"
                WHERE d."accountId" = ${accountId}
                  AND d."sourceSessionId" IN (${idList})
                  AND d."dependentSessionId" NOT IN (${idList})
                ORDER BY d."dependentSessionId" ASC, d."sourceSessionId" ASC, d."kind" ASC
            `),
        ]);

        return reply.send({
            hasPendingIndex: unindexed.length > 0,
            dependents,
        });
    });

    /**
     * Resolve `portable_attachments` edges after the client confirms target-owned
     * retained attachment copies. Never removes `live_continuation` or `conversation_segment`.
     */
    app.post('/v3/sessions/dependency-index/resolve', {
        preHandler: app.authenticate,
        schema: {
            body: SessionDependencyResolveRequestSchema,
        },
    }, async (request, reply) => {
        const accountId = request.userId;
        const { dependentSessionId, expectedMetadataVersion, sourceSessionIds } = request.body;

        const outcome = await inTx(async tx => {
            const [row] = await tx.$queryRaw<Array<{ id: string; metadataVersion: number }>>(Prisma.sql`
                SELECT "id", "metadataVersion"
                FROM "Session"
                WHERE "id" = ${dependentSessionId} AND "accountId" = ${accountId}
                FOR UPDATE
            `);
            if (!row) return { status: 404 as const, body: { error: 'Session not found' } };
            if (row.metadataVersion !== expectedMetadataVersion) {
                return { status: 409 as const, body: { error: 'dependency-index-stale' } };
            }
            const deleted = await tx.sessionHistoryDependency.deleteMany({
                where: {
                    accountId,
                    dependentSessionId,
                    sourceSessionId: { in: sourceSessionIds },
                    kind: 'portable_attachments',
                },
            });
            return { status: 200 as const, body: { resolvedCount: deleted.count } };
        });

        return reply.code(outcome.status).send(outcome.body);
    });

    /**
     * Release intra-group edges for a committed grouped-conversation delete plan
     * after atomically proving under lock that no unindexed external session or
     * external surviving dependent exists.
     */
    app.post('/v3/sessions/:rootSessionId/delete-plan-release', {
        preHandler: app.authenticate,
        schema: {
            params: z.object({ rootSessionId: z.string().min(1).max(256).regex(SAFE_SESSION_ID) }),
            body: SessionDeletePlanReleaseRequestSchema,
        },
    }, async (request, reply) => {
        const accountId = request.userId;
        const { rootSessionId } = request.params;
        const { expectedRootMetadataVersion, sessionIds } = request.body;
        if (!sessionIds.includes(rootSessionId)) {
            return reply.code(400).send({ error: 'Delete plan must include rootSessionId' });
        }

        const sortedIds = [...sessionIds].sort();
        try {
            const outcome = await inTx(async tx => {
                const rows = await tx.$queryRaw<Array<{ id: string; metadataVersion: number }>>(Prisma.sql`
                    SELECT "id", "metadataVersion"
                    FROM "Session"
                    WHERE "accountId" = ${accountId}
                      AND "id" IN (${Prisma.join(sortedIds)})
                    ORDER BY "id" COLLATE "C" ASC
                    FOR UPDATE
                `);
                const root = rows.find(row => row.id === rootSessionId);
                if (!root) return { status: 404 as const, body: { error: 'Session not found' } };
                if (root.metadataVersion !== expectedRootMetadataVersion) {
                    return { status: 409 as const, body: { error: 'delete-plan-stale' } };
                }

                await assertSessionDeletionSafe(tx, accountId, sessionIds);

                const deleted = await tx.sessionHistoryDependency.deleteMany({
                    where: {
                        accountId,
                        dependentSessionId: { in: sessionIds },
                        sourceSessionId: { in: sessionIds },
                    },
                });
                return { status: 200 as const, body: { releasedCount: deleted.count } };
            });
            return reply.code(outcome.status).send(outcome.body);
        } catch (error) {
            if (error instanceof SessionDeleteBlockedError) {
                return reply.code(409).send({
                    error: error.code,
                    ...(error.dependentSessionIds.length ? { dependentSessionIds: error.dependentSessionIds } : {}),
                });
            }
            throw error;
        }
    });
}
