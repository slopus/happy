import type { ConversationWriteGuard } from '@slopus/happy-wire';
import type { Tx } from '@/storage/inTx';
import { Prisma } from '@prisma/client';

export class ConversationWriteError extends Error {
    constructor(readonly status: 404 | 409 | 428, message: string) { super(message); }
}

const fenceSelect = { id: true, accountId: true, metadataVersion: true, metadata: true, seq: true, conversationWriteRootSessionId: true } as const;

/** Every conversation mutation uses the same sorted row-lock order. Bindings
 * are re-read under lock. A newly discovered root is never locked out of order:
 * write validation fails closed and serializable retries handle enrollment races.
 * Missing referenced roots remain absent so old receipts can still be recovered. */
export async function lockConversationRows(
    tx: Tx,
    accountId: string,
    sessionIds: string[],
    optionalSessionIds: readonly string[] = [],
) {
    const requestedIds = new Set(sessionIds);
    const ids = new Set(sessionIds);
    const existingIds = new Set<string>();
    for (const id of ids) {
        const session = await tx.session.findFirst({ where: { id, accountId }, select: fenceSelect });
        if (!session) {
            if (requestedIds.has(id)) throw new ConversationWriteError(404, 'Session not found');
            continue;
        }
        existingIds.add(id);
        if (session.conversationWriteRootSessionId) ids.add(session.conversationWriteRootSessionId);
    }
    const extraIds = [...new Set(optionalSessionIds)].filter(id => !existingIds.has(id) && !ids.has(id));
    if (extraIds.length > 0) {
        const extraRows = await tx.session.findMany({
            where: { accountId, id: { in: extraIds } },
            select: { id: true },
        });
        for (const row of extraRows) existingIds.add(row.id);
    }
    const rows = new Map<string, Prisma.SessionGetPayload<{ select: typeof fenceSelect }>>();
    const lockIds = [...existingIds].sort();
    if (lockIds.length > 0) {
        const locked = await tx.$queryRaw<Prisma.SessionGetPayload<{ select: typeof fenceSelect }>[]>(Prisma.sql`
            SELECT "id", "accountId", "metadataVersion", "metadata", "seq", "conversationWriteRootSessionId"
            FROM "Session"
            WHERE "id" IN (${Prisma.join(lockIds)})
              AND "accountId" = ${accountId}
            ORDER BY "id" COLLATE "C" ASC
            FOR UPDATE
        `);
        for (const row of locked) rows.set(row.id, row);
    }
    for (const id of requestedIds) {
        if (!rows.has(id)) throw new ConversationWriteError(404, 'Session not found');
    }
    return rows;
}

export function checkConversationWrite(
    rows: Awaited<ReturnType<typeof lockConversationRows>>, sessionId: string, guard?: ConversationWriteGuard,
) {
    const session = rows.get(sessionId)!;
    const rootId = session.conversationWriteRootSessionId;
    if (rootId && !guard) throw new ConversationWriteError(428, 'conversation-write-fence-required');
    if (!guard) return;
    const expectedRoot = rootId ?? sessionId;
    const root = rows.get(expectedRoot);
    if (session.metadataVersion !== guard.targetMetadataVersion || guard.rootSessionId !== expectedRoot || !root || root.metadataVersion !== guard.rootMetadataVersion ||
        (rootId && root.conversationWriteRootSessionId !== expectedRoot)) {
        throw new ConversationWriteError(409, 'conversation-write-fence-stale');
    }
}

export function sameEncryptedContent(content: unknown, ciphertext: string) {
    const value = content as { t?: unknown; c?: unknown } | null;
    return value?.t === 'encrypted' && value.c === ciphertext;
}
