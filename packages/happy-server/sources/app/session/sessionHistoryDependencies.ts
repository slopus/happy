import type { SessionHistoryDependencyEdge } from '@slopus/happy-wire';
import type { Tx } from '@/storage/inTx';
import { Prisma } from '@prisma/client';

export class SessionDeleteBlockedError extends Error {
    constructor(
        readonly code: 'dependency-index-stale' | 'session-has-dependents',
        readonly dependentSessionIds: string[] = [],
    ) {
        super(code);
        this.name = 'SessionDeleteBlockedError';
    }
}

export function normalizeDependencyEdges(
    dependentSessionId: string,
    existingSourceIds: ReadonlySet<string>,
    edges: readonly SessionHistoryDependencyEdge[],
): SessionHistoryDependencyEdge[] {
    const seen = new Set<string>();
    const normalized: SessionHistoryDependencyEdge[] = [];
    for (const edge of edges) {
        if (edge.sourceSessionId === dependentSessionId || !existingSourceIds.has(edge.sourceSessionId)) continue;
        const key = `${edge.sourceSessionId}\0${edge.kind}`;
        if (seen.has(key)) continue;
        seen.add(key);
        normalized.push(edge);
    }
    return normalized;
}

/**
 * Replace all outgoing dependency rows for one dependent session inside an active transaction.
 * Caller must already hold sorted FOR UPDATE row locks on dependentSessionId and every
 * existing sourceSessionId to keep lock order deadlock-free and serialize with DELETE.
 */
export async function replaceSessionHistoryDependencies(
    tx: Tx,
    accountId: string,
    dependentSessionId: string,
    existingSourceIds: ReadonlySet<string>,
    edges: readonly SessionHistoryDependencyEdge[],
): Promise<void> {
    const normalized = normalizeDependencyEdges(dependentSessionId, existingSourceIds, edges);
    await tx.sessionHistoryDependency.deleteMany({
        where: { accountId, dependentSessionId },
    });
    if (normalized.length > 0) {
        await tx.sessionHistoryDependency.createMany({
            data: normalized.map(edge => ({
                accountId,
                dependentSessionId,
                sourceSessionId: edge.sourceSessionId,
                kind: edge.kind,
            })),
            skipDuplicates: true,
        });
    }
}

/**
 * Enforce the server-side atomic deletion fence.
 *
 * Precondition: caller already holds FOR UPDATE locks on all existing target rows in
 * `deletingIds` (sorted ascending by id). Acquiring `SessionChangeCounter` FOR UPDATE
 * next strictly follows the global lock hierarchy `Session(id ASC) < SessionChangeCounter`
 * and serializes against concurrent metadata/session mutations from older clients.
 */
export async function assertSessionDeletionSafe(
    tx: Tx,
    accountId: string,
    deletingIds: readonly string[],
): Promise<void> {
    if (deletingIds.length === 0) return;

    await tx.$queryRaw`
        SELECT "revision" FROM "SessionChangeCounter"
        WHERE "accountId" = ${accountId}
        FOR UPDATE
    `;

    const idList = Prisma.join(deletingIds);
    const unindexed = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "Session"
        WHERE "accountId" = ${accountId}
          AND "id" NOT IN (${idList})
          AND ("dependencyIndexedMetadataVersion" IS NULL
               OR "dependencyIndexedMetadataVersion" <> "metadataVersion")
        LIMIT 1
    `);
    if (unindexed.length > 0) {
        throw new SessionDeleteBlockedError('dependency-index-stale');
    }

    const dependents = await tx.$queryRaw<Array<{ dependentSessionId: string }>>(Prisma.sql`
        SELECT DISTINCT "dependentSessionId" FROM "SessionHistoryDependency"
        WHERE "accountId" = ${accountId}
          AND "sourceSessionId" IN (${idList})
          AND "dependentSessionId" NOT IN (${idList})
        ORDER BY "dependentSessionId" ASC
        LIMIT 20
    `);
    if (dependents.length > 0) {
        throw new SessionDeleteBlockedError(
            'session-has-dependents',
            dependents.map(row => row.dependentSessionId),
        );
    }
}
