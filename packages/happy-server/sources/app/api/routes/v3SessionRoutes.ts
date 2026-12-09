import { buildNewMessageUpdate, eventRouter } from "@/app/events/eventRouter";
import { db } from "@/storage/db";
import { afterTx, inTx } from "@/storage/inTx";
import { allocateSessionSeqBatch, allocateUserSeqBatch } from "@/storage/seq";
import { randomKeyNaked } from "@/utils/randomKeyNaked";
import { z } from "zod";
import { ConversationWriteFenceRegistrationSchema, ConversationWriteGuardSchema } from '@slopus/happy-wire';
import { checkConversationWrite, ConversationWriteError, lockConversationRows, sameEncryptedContent } from '@/app/session/conversationWriteFence';
import { type Fastify } from "../types";
import { sessionChangesRoutes } from './sessionChangesRoutes';
import { sessionDependencyRoutes } from './sessionDependencyRoutes';
import { assertConversationFenceScheduleCompatible } from '@/app/scheduledTasks/store';
import * as semver from 'semver';

// Pagination contract:
//   - after_seq=N  → forward sync: messages with seq > N, ordered ASC.
//                    Used by the client to pull anything new since the highest
//                    seq it has already seen.
//   - before_seq=N → backward paging: messages with seq < N, ordered DESC.
//                    Used by the client to lazy-load older history when the
//                    user scrolls up, so opening a long session does not block
//                    on fetching the entire history first.
// The two are mutually exclusive. With neither, the route defaults to
// `after_seq=0` (forward from the start) for backward compatibility.
const getMessagesQuerySchema = z.object({
    after_seq: z.coerce.number().int().min(0).optional(),
    before_seq: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100)
}).refine(
    (data) => !(data.after_seq !== undefined && data.before_seq !== undefined),
    { message: "after_seq and before_seq are mutually exclusive" }
);

const sendMessagesBodySchema = z.object({
    messages: z.array(z.object({
        content: z.string(),
        localId: z.string().min(1),
        conversationGuard: ConversationWriteGuardSchema.optional()
    })).min(1).max(100)
});

type SelectedMessage = {
    id: string;
    seq: number;
    content: unknown;
    localId: string | null;
    createdAt: Date;
    updatedAt: Date;
};

function toResponseMessage(message: SelectedMessage) {
    return {
        id: message.id,
        seq: message.seq,
        content: message.content,
        localId: message.localId,
        createdAt: message.createdAt.getTime(),
        updatedAt: message.updatedAt.getTime()
    };
}

function toSendResponseMessage(message: Omit<SelectedMessage, "content">) {
    return {
        id: message.id,
        seq: message.seq,
        localId: message.localId,
        createdAt: message.createdAt.getTime(),
        updatedAt: message.updatedAt.getTime()
    };
}

export function v3SessionRoutes(app: Fastify) {
    sessionChangesRoutes(app);
    sessionDependencyRoutes(app);
    app.get('/v3/sessions/:sessionId/messages', {
        preHandler: app.authenticate,
        schema: {
            params: z.object({
                sessionId: z.string()
            }),
            querystring: getMessagesQuerySchema
        }
    }, async (request, reply) => {
        const userId = request.userId;
        const { sessionId } = request.params;
        const { after_seq, before_seq, limit } = request.query;

        const session = await db.session.findFirst({
            where: {
                id: sessionId,
                accountId: userId
            },
            select: { id: true }
        });

        if (!session) {
            return reply.code(404).send({ error: 'Session not found' });
        }

        // Backward direction is opt-in via `before_seq`; everything else (no
        // params, or explicit `after_seq`) keeps the legacy forward semantics.
        const isBackward = before_seq !== undefined;
        const where = isBackward
            ? { sessionId, seq: { lt: before_seq } }
            : { sessionId, seq: { gt: after_seq ?? 0 } };
        const orderBy = isBackward
            ? { seq: 'desc' as const }
            : { seq: 'asc' as const };

        const messages = await db.sessionMessage.findMany({
            where,
            orderBy,
            take: limit + 1,
            select: {
                id: true,
                seq: true,
                content: true,
                localId: true,
                createdAt: true,
                updatedAt: true
            }
        });

        const hasMore = messages.length > limit;
        const page = hasMore ? messages.slice(0, limit) : messages;

        return reply.send({
            messages: page.map(toResponseMessage),
            hasMore
        });
    });

    app.post('/v3/sessions/:rootSessionId/conversation-write-fence', {
        preHandler: app.authenticate,
        schema: { params: z.object({ rootSessionId: z.string() }), body: ConversationWriteFenceRegistrationSchema }
    }, async (request, reply) => {
        const { rootSessionId } = request.params;
        const { members, expectedMetadataVersion } = request.body;
        try {
            const response = await inTx(async tx => {
                const rows = await lockConversationRows(tx, request.userId, [rootSessionId, ...members.map(member => member.sessionId)]);
                const root = rows.get(rootSessionId)!;
                if (root.metadataVersion !== expectedMetadataVersion) throw new ConversationWriteError(409, 'conversation-write-fence-stale');
                // An enrolled member can never become the root of a different
                // conversation, including after its encrypted metadata detaches.
                for (const id of [rootSessionId, ...members.map(member => member.sessionId)]) {
                    const binding = rows.get(id)!.conversationWriteRootSessionId;
                    if (binding && binding !== rootSessionId) throw new ConversationWriteError(409, 'conversation-write-fence-bound');
                }
                for (const member of members) {
                    if (rows.get(member.sessionId)!.metadataVersion !== member.metadataVersion) throw new ConversationWriteError(409, 'conversation-write-fence-stale');
                }
                await assertConversationFenceScheduleCompatible(tx, request.userId, new Set([rootSessionId, ...members.map(member => member.sessionId)]));
                for (const id of new Set([rootSessionId, ...members.map(member => member.sessionId)])) {
                    if (rows.get(id)!.conversationWriteRootSessionId === rootSessionId) continue;
                    await tx.session.update({ where: { id }, data: { conversationWriteRootSessionId: rootSessionId }, select: { id: true } });
                }
                return { rootSessionId, rootMetadataVersion: root.metadataVersion };
            });
            return reply.send(response);
        } catch (error) {
            if (error instanceof ConversationWriteError) return reply.code(error.status).send({ error: error.message });
            throw error;
        }
    });

    app.post('/v3/sessions/:sessionId/messages', {
        preHandler: app.authenticate,
        schema: {
            params: z.object({
                sessionId: z.string()
            }),
            body: sendMessagesBodySchema
        }
    }, async (request, reply) => {
        const userId = request.userId;
        const { sessionId } = request.params;
        const { messages } = request.body;

        const session = await db.session.findFirst({
            where: {
                id: sessionId,
                accountId: userId
            },
            select: { id: true }
        });

        if (!session) {
            return reply.code(404).send({ error: 'Session not found' });
        }

        // The existing coding-session HTTP writer publishes opaque native
        // output with the same owner-declared producer role as its socket.
        // This role is not stronger authentication; ownership above still applies.
        const client = request.headers['x-happy-client'];
        const producerVersion = typeof client === 'string' ? /^cli-coding-session\/([0-9][^\s/]*)$/.exec(client)?.[1] : undefined;
        const nativeProducer = producerVersion !== undefined && semver.valid(producerVersion) !== null;

        const firstMessageByLocalId = new Map<string, (typeof messages)[number]>();
        let hasConflictingDuplicates = false;
        for (const message of messages) {
            const previous = firstMessageByLocalId.get(message.localId);
            if (previous && (previous.content !== message.content || JSON.stringify(previous.conversationGuard) !== JSON.stringify(message.conversationGuard))) {
                hasConflictingDuplicates = true;
            }
            if (!firstMessageByLocalId.has(message.localId)) {
                firstMessageByLocalId.set(message.localId, message);
            }
        }

        const uniqueMessages = Array.from(firstMessageByLocalId.values());
        const contentByLocalId = new Map(uniqueMessages.map((message) => [message.localId, message.content]));

        const responseMessages = await inTx(async (tx) => {
            const rows = await lockConversationRows(tx, userId, [sessionId]);
            // Older SDKs re-encrypt retries. Preserve their first-localId ACK
            // contract only on unregistered lanes without any explicit guard.
            // Membership must be read under the same lock as message admission.
            const exactContentRequired = nativeProducer || Boolean(rows.get(sessionId)!.conversationWriteRootSessionId)
                || messages.some(message => message.conversationGuard !== undefined);
            if (exactContentRequired && hasConflictingDuplicates) {
                return { status: 409, error: 'message-local-id-conflict', messages: [] };
            }

            const localIds = uniqueMessages.map((message) => message.localId);
            const existing = await tx.sessionMessage.findMany({
                where: {
                    sessionId,
                    localId: { in: localIds }
                },
                select: {
                    id: true,
                    seq: true,
                    localId: true,
                    content: true,
                    createdAt: true,
                    updatedAt: true
                }
            });

            const existingByLocalId = new Map<string, Omit<SelectedMessage, 'content'>>();
            for (const message of existing) {
                if (message.localId) {
                    existingByLocalId.set(message.localId, message);
                }
            }

            for (const message of existing) {
                if (exactContentRequired && message.localId && !sameEncryptedContent(message.content, contentByLocalId.get(message.localId)!)) {
                    return { status: 409, error: 'message-local-id-conflict', messages: [] };
                }
            }
            const newMessages = uniqueMessages.filter((message) => !existingByLocalId.has(message.localId));
            // Identical committed receipts survive epoch changes. A mixed stale
            // batch returns those receipts while admitting none of its new rows.
            try {
                for (const message of newMessages) {
                    if (!nativeProducer || message.conversationGuard !== undefined) checkConversationWrite(rows, sessionId, message.conversationGuard);
                }
            } catch (error) {
                if (error instanceof ConversationWriteError) return { status: error.status, error: error.message, messages: existing };
                throw error;
            }
            const seqs = await allocateSessionSeqBatch(sessionId, newMessages.length, tx);

            const createdMessages = newMessages.length > 0
                ? await tx.sessionMessage.createManyAndReturn({
                    data: newMessages.map((message, index) => ({
                        sessionId,
                        seq: seqs[index],
                        content: {
                            t: 'encrypted',
                            c: message.content
                        },
                        localId: message.localId
                    })),
                    skipDuplicates: true,
                    select: {
                        id: true,
                        seq: true,
                        localId: true,
                        createdAt: true,
                        updatedAt: true
                    }
                })
                : [];
            createdMessages.sort((a, b) => a.seq - b.seq);

            // Re-read every requested localId so a concurrent retry returns the
            // same idempotent acknowledgement even if skipDuplicates handled a
            // uniqueness race inside createManyAndReturn.
            const acknowledgedMessages = await tx.sessionMessage.findMany({
                where: {
                    sessionId,
                    localId: { in: localIds }
                },
                select: {
                    id: true,
                    seq: true,
                    localId: true,
                    createdAt: true,
                    updatedAt: true
                }
            });
            acknowledgedMessages.sort((a, b) => a.seq - b.seq);

            // Allocate the account update seq inside the same transaction as
            // the message rows. Only the non-transactional socket delivery is
            // deferred through afterTx.
            const newestCreatedMessage = createdMessages.at(-1);
            if (newestCreatedMessage) {
                const content = newestCreatedMessage.localId
                    ? contentByLocalId.get(newestCreatedMessage.localId)
                    : null;
                if (content) {
                    const [updateSeq] = await allocateUserSeqBatch(userId, 1, tx);
                    const updatePayload = buildNewMessageUpdate({
                        ...newestCreatedMessage,
                        content: {
                            t: 'encrypted',
                            c: content
                        }
                    }, sessionId, updateSeq, randomKeyNaked(12));

                    afterTx(tx, () => {
                        eventRouter.emitUpdate({
                            userId,
                            payload: updatePayload,
                            recipientFilter: { type: 'all-interested-in-session', sessionId }
                        });
                    });
                }
            }

            return { status: 200, messages: acknowledgedMessages };
        }).catch(error => {
            if (error instanceof ConversationWriteError) return { status: error.status, error: error.message, messages: [] };
            throw error;
        });

        return reply.code(responseMessages.status).send({
            ...('error' in responseMessages ? { error: responseMessages.error } : {}),
            messages: responseMessages.messages.map(toSendResponseMessage)
        });
    });
}
