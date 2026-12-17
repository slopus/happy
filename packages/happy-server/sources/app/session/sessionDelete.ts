import { previewCleanupRequested } from '@/app/previews/previewDeadlines';
import { Context } from "@/context";
import { inTx, afterTx } from "@/storage/inTx";
import { eventRouter, buildDeleteSessionUpdate } from "@/app/events/eventRouter";
import { allocateUserSeq } from "@/storage/seq";
import { randomKeyNaked } from "@/utils/randomKeyNaked";
import { log } from "@/utils/log";
import { deleteSessionAttachments } from "@/storage/files";
import { assertSessionDeletionSafe } from "@/app/session/sessionHistoryDependencies";

export async function fenceSessionInteractivePreviews(
    tx: { interactivePreview: { updateMany(input: unknown): Promise<unknown> } },
    accountId: string,
    sessionId: string,
): Promise<void> {
    await tx.interactivePreview.updateMany({
        where: {
            accountId,
            sessionId,
            status: { in: ['draft', 'uploading', 'publishing', 'failed', 'ready'] },
        },
        data: {
            status: 'deleting',
            url: null,
            errorCode: 'SESSION_DELETED_CLEANUP_PENDING',
            publicationGeneration: { increment: 1 },
            connectionGeneration: { increment: 1 },
            publicationReconcileNextAttemptAt: new Date(),
        },
    });
}

/**
 * Delete a session and all its related data.
 * Handles:
 * - Deleting all session messages
 * - Deleting all usage reports for the session
 * - Deleting all access keys for the session
 * - Deleting the session itself
 * - Sending socket notification to all connected clients
 * 
 * @param ctx - Context with user information
 * @param sessionId - ID of the session to delete
 * @returns true if deletion was successful, false if session not found or not owned by user
 */
export async function sessionDelete(ctx: Context, sessionId: string): Promise<boolean> {
    return await inTx(async (tx) => {
        // Lock the target session row before checking SessionChangeCounter and
        // surviving dependencies so concurrent registrations serialize cleanly.
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "Session"
            WHERE "id" = ${sessionId} AND "accountId" = ${ctx.uid}
            FOR UPDATE
        `;

        if (locked.length === 0) {
            log({ 
                module: 'session-delete', 
                userId: ctx.uid, 
                sessionId 
            }, `Session not found or not owned by user`);
            return false;
        }

        await assertSessionDeletionSafe(tx, ctx.uid, [sessionId]);

        // Delete all related data
        // Note: Order matters to avoid foreign key constraint violations
        
        // 1. Delete session messages
        const deletedMessages = await tx.sessionMessage.deleteMany({
            where: { sessionId }
        });
        log({ 
            module: 'session-delete', 
            userId: ctx.uid, 
            sessionId,
            deletedCount: deletedMessages.count
        }, `Deleted ${deletedMessages.count} session messages`);

        // 2. Delete usage reports
        const deletedReports = await tx.usageReport.deleteMany({
            where: { sessionId }
        });
        log({ 
            module: 'session-delete', 
            userId: ctx.uid, 
            sessionId,
            deletedCount: deletedReports.count
        }, `Deleted ${deletedReports.count} usage reports`);

        // 3. Delete access keys
        const deletedAccessKeys = await tx.accessKey.deleteMany({
            where: { sessionId }
        });
        log({ 
            module: 'session-delete', 
            userId: ctx.uid, 
            sessionId,
            deletedCount: deletedAccessKeys.count
        }, `Deleted ${deletedAccessKeys.count} access keys`);

        // 4. Fence externally-backed previews before `Session` sets their relation
        // to null. The cleanup worker owns Cloudflare/OSS deletion after the transaction.
        await fenceSessionInteractivePreviews(tx, ctx.uid, sessionId);

        // 5. Delete the session itself
        await tx.session.delete({
            where: { id: sessionId }
        });
        log({ 
            module: 'session-delete', 
            userId: ctx.uid, 
            sessionId 
        }, `Session deleted successfully`);

        // Send notification and clean up storage after transaction commits
        afterTx(tx, async () => {
            previewCleanupRequested();
            const updSeq = await allocateUserSeq(ctx.uid);
            const updatePayload = buildDeleteSessionUpdate(sessionId, updSeq, randomKeyNaked(12));

            log({
                module: 'session-delete',
                userId: ctx.uid,
                sessionId,
                updateType: 'delete-session',
                updatePayload: JSON.stringify(updatePayload)
            }, `Emitting delete-session update to user-scoped connections`);

            eventRouter.emitUpdate({
                userId: ctx.uid,
                payload: updatePayload,
                recipientFilter: { type: 'user-scoped-only' }
            });

            // Delete attachment blobs (local dir or S3 prefix)
            try {
                await deleteSessionAttachments(sessionId);
                log({ module: 'session-delete', userId: ctx.uid, sessionId }, `Attachment blobs deleted`);
            } catch (err) {
                log({ module: 'session-delete', userId: ctx.uid, sessionId, err }, `Failed to delete attachment blobs (non-fatal)`);
            }
        });

        return true;
    });
}
