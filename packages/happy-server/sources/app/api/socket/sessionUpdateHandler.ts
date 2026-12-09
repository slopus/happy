import { getMetricsLabelsFromSocket, sessionAliveEventsCounter, websocketEventsCounter } from "@/app/monitoring/metrics2";
import { activityCache } from "@/app/presence/sessionCache";
import { buildNewMessageUpdate, buildSessionActivityEphemeral, buildUpdateSessionUpdate, ClientConnection, eventRouter } from "@/app/events/eventRouter";
import { db } from "@/storage/db";
import { allocateSessionSeqBatch, allocateUserSeq, allocateUserSeqBatch } from "@/storage/seq";
import { afterTx, inTx } from "@/storage/inTx";
import { ConversationSourceGuardSchema, ConversationWriteGuardSchema, SessionHistoryDependenciesSchema } from '@slopus/happy-wire';
import { checkConversationWrite, ConversationWriteError, lockConversationRows, sameEncryptedContent } from '@/app/session/conversationWriteFence';
import { replaceSessionHistoryDependencies } from '@/app/session/sessionHistoryDependencies';
import { z } from 'zod';
import { AsyncLock } from "@/utils/lock";
import { log } from "@/utils/log";
import { randomKeyNaked } from "@/utils/randomKeyNaked";
import { Socket } from "socket.io";

export function sessionUpdateHandler(userId: string, socket: Socket, connection: ClientConnection) {
    const labels = getMetricsLabelsFromSocket(socket);
    socket.on('update-metadata', async (data: any, callback?: (response: any) => void) => {
        try {
            const { sid, metadata, expectedVersion, fenceProtocolVersion } = data ?? {};
            if (typeof sid !== 'string' || !sid || typeof metadata !== 'string' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
                (connection.connectionType === 'session-scoped' && connection.sessionId !== sid)) {
                callback?.({ result: 'error' });
                return;
            }
            const source = data.conversationSource === undefined ? undefined : ConversationSourceGuardSchema.safeParse(data.conversationSource);
            if (source && !source.success) { callback?.({ result: 'error', message: 'invalid-conversation-source' }); return; }
            const conversationSource = source?.data;
            const parsedDeps = data.historyDependencies === undefined ? undefined : SessionHistoryDependenciesSchema.safeParse(data.historyDependencies);
            if (parsedDeps && !parsedDeps.success) { callback?.({ result: 'error', message: 'invalid-history-dependencies' }); return; }
            const historyDependencies = parsedDeps?.data;
            const parsedRequiredSources = data.requiredDependencySourceIds === undefined
                ? undefined
                : z.array(z.string().min(1).max(256).regex(/^[a-zA-Z0-9_-]+$/)).max(1000).safeParse(data.requiredDependencySourceIds);
            if (parsedRequiredSources && !parsedRequiredSources.success) { callback?.({ result: 'error', message: 'invalid-history-dependencies' }); return; }
            const requiredDependencySourceIds = parsedRequiredSources?.data;
            const result = await inTx(async tx => {
                const optionalSourceIds = historyDependencies
                    ? historyDependencies.map(edge => edge.sourceSessionId).filter(id => id !== sid)
                    : [];
                const extraOptionalIds = requiredDependencySourceIds
                    ? [...optionalSourceIds, ...requiredDependencySourceIds.filter(id => id !== sid)]
                    : optionalSourceIds;
                const rows = await lockConversationRows(
                    tx,
                    userId,
                    [sid, ...(conversationSource ? [conversationSource.sessionId] : [])],
                    extraOptionalIds,
                );
                const session = rows.get(sid)!;
                if (connection.connectionType !== 'session-scoped' && session.conversationWriteRootSessionId === sid && fenceProtocolVersion !== 1) {
                    return { result: 'error', message: 'conversation-fence-upgrade-required' };
                }
                if (conversationSource) {
                    const currentSource = rows.get(conversationSource.sessionId)!;
                    if ((conversationSource.sessionId !== sid && currentSource.conversationWriteRootSessionId !== sid) || currentSource.seq !== conversationSource.seq) {
                        return { result: 'error', message: 'conversation-source-changed' };
                    }
                }
                if (requiredDependencySourceIds?.some(id => id !== sid && !rows.has(id))) {
                    return { result: 'error', message: 'dependency-source-not-found' };
                }
                if (session.metadataVersion !== expectedVersion) return { result: 'version-mismatch', version: session.metadataVersion, metadata: session.metadata };
                const nextVersion = expectedVersion + 1;
                await tx.session.update({
                    where: { id: sid },
                    data: {
                        metadata,
                        metadataVersion: { increment: 1 },
                        ...(historyDependencies !== undefined ? { dependencyIndexedMetadataVersion: nextVersion } : {}),
                    },
                    select: { id: true },
                });
                if (historyDependencies !== undefined) {
                    await replaceSessionHistoryDependencies(tx, userId, sid, new Set(rows.keys()), historyDependencies);
                }
                const [updSeq] = await allocateUserSeqBatch(userId, 1, tx);
                const updatePayload = buildUpdateSessionUpdate(sid, updSeq, randomKeyNaked(12), { value: metadata, version: nextVersion });
                afterTx(tx, () => eventRouter.emitUpdate({ userId, payload: updatePayload, recipientFilter: { type: 'all-interested-in-session', sessionId: sid } }));
                return { result: 'success', version: nextVersion, metadata };
            });
            callback?.(result);
        } catch (error) {
            log({ module: 'websocket', level: 'error' }, `Error in update-metadata: ${error}`);
            callback?.({ result: 'error', ...(error instanceof ConversationWriteError ? { message: error.message } : {}) });
        }
    });

    socket.on('update-state', async (data: any, callback: (response: any) => void) => {
        try {
            const { sid, agentState, expectedVersion } = data;
            if (connection.connectionType === 'session-scoped' && connection.sessionId !== sid) { callback?.({ result: 'error' }); return; }

            // Validate input
            if (!sid || (typeof agentState !== 'string' && agentState !== null) || typeof expectedVersion !== 'number') {
                if (callback) {
                    callback({ result: 'error' });
                }
                return;
            }

            // Resolve session
            const session = await db.session.findUnique({
                where: {
                    id: sid,
                    accountId: userId
                }
            });
            if (!session) {
                callback({ result: 'error' });
                return null;
            }

            // Check version
            if (session.agentStateVersion !== expectedVersion) {
                callback({ result: 'version-mismatch', version: session.agentStateVersion, agentState: session.agentState });
                return null;
            }

            // Update agent state
            const { count } = await db.session.updateMany({
                where: { id: sid, agentStateVersion: expectedVersion },
                data: {
                    agentState: agentState,
                    agentStateVersion: expectedVersion + 1
                }
            });
            if (count === 0) {
                callback({ result: 'version-mismatch', version: session.agentStateVersion, agentState: session.agentState });
                return null;
            }

            // Generate session agent state update
            const updSeq = await allocateUserSeq(userId);
            const agentStateUpdate = {
                value: agentState,
                version: expectedVersion + 1
            };
            const updatePayload = buildUpdateSessionUpdate(sid, updSeq, randomKeyNaked(12), undefined, agentStateUpdate);
            eventRouter.emitUpdate({
                userId,
                payload: updatePayload,
                recipientFilter: { type: 'all-interested-in-session', sessionId: sid }
            });

            // Send success response with new version via callback
            callback({ result: 'success', version: expectedVersion + 1, agentState: agentState });
        } catch (error) {
            log({ module: 'websocket', level: 'error' }, `Error in update-state: ${error}`);
            if (callback) {
                callback({ result: 'error' });
            }
        }
    });
    socket.on('session-alive', async (data: {
        sid: string;
        time: number;
        thinking?: boolean;
    }) => {
        try {
            // Track metrics
            websocketEventsCounter.inc({ event_type: 'session-alive', ...labels });
            sessionAliveEventsCounter.inc();

            // Basic validation
            if (!data || typeof data.time !== 'number' || !data.sid) {
                return;
            }

            let t = data.time;
            if (t > Date.now()) {
                t = Date.now();
            }
            if (t < Date.now() - 1000 * 60 * 10) {
                return;
            }

            const { sid, thinking } = data;
            if (connection.connectionType === 'session-scoped' && connection.sessionId !== sid) return;

            // Check session validity using cache
            const isValid = await activityCache.isSessionValid(sid, userId);
            if (!isValid) {
                return;
            }

            // Queue database update (will only update if time difference is significant)
            activityCache.queueSessionUpdate(sid, t);

            // Emit session activity update
            const sessionActivity = buildSessionActivityEphemeral(sid, true, t, thinking || false);
            eventRouter.emitEphemeral({
                userId,
                payload: sessionActivity,
                recipientFilter: { type: 'user-scoped-only' }
            });
        } catch (error) {
            log({ module: 'websocket', level: 'error' }, `Error in session-alive: ${error}`);
        }
    });

    const receiveMessageLock = new AsyncLock();
    socket.on('message', async (data: any, callback?: (response: any) => void) => {
        await receiveMessageLock.inLock(async () => {
            try {
                websocketEventsCounter.inc({ event_type: 'message', ...labels });
                const { sid, message, localId } = data ?? {};
                if (typeof sid !== 'string' || !sid || typeof message !== 'string') { callback?.({ result: 'error', status: 400 }); return; }
                const nativeProducer = connection.connectionType === 'session-scoped';
                if (nativeProducer && connection.sessionId !== sid) { callback?.({ result: 'error', status: 403 }); return; }
                const parsedGuard = data.conversationGuard === undefined ? undefined : ConversationWriteGuardSchema.safeParse(data.conversationGuard);
                if (parsedGuard && !parsedGuard.success) { callback?.({ result: 'error', status: 400 }); return; }
                const guard = parsedGuard?.data;
                const useLocalId = typeof localId === 'string' && localId.length > 0 ? localId : null;
                const committed = await inTx(async tx => {
                    const rows = await lockConversationRows(tx, userId, [sid]);
                    if (useLocalId) {
                        const existing = await tx.sessionMessage.findFirst({ where: { sessionId: sid, localId: useLocalId } });
                        if (existing) {
                            const exactContentRequired = nativeProducer || Boolean(rows.get(sid)!.conversationWriteRootSessionId) || guard !== undefined;
                            if (exactContentRequired && !sameEncryptedContent(existing.content, message)) throw new ConversationWriteError(409, 'message-local-id-conflict');
                            return { msg: existing, created: false };
                        }
                    }
                    // Native producers are authenticated to their own session;
                    // their opaque output never inherits account outbox authority.
                    if (!nativeProducer) checkConversationWrite(rows, sid, guard);
                    const [msgSeq] = await allocateSessionSeqBatch(sid, 1, tx);
                    const msg = await tx.sessionMessage.create({ data: { sessionId: sid, seq: msgSeq, content: { t: 'encrypted', c: message }, localId: useLocalId } });
                    const [updSeq] = await allocateUserSeqBatch(userId, 1, tx);
                    afterTx(tx, () => eventRouter.emitUpdate({ userId, payload: buildNewMessageUpdate(msg, sid, updSeq, randomKeyNaked(12)), recipientFilter: { type: 'all-interested-in-session', sessionId: sid }, skipSenderConnection: connection }));
                    return { msg, created: true };
                });
                callback?.({ result: 'success', id: committed.msg.id, seq: committed.msg.seq, localId: committed.msg.localId });
            } catch (error) {
                log({ module: 'websocket', level: 'error' }, `Error in message handler: ${error}`);
                callback?.({ result: 'error', status: error instanceof ConversationWriteError ? error.status : 500, ...(error instanceof ConversationWriteError ? { message: error.message } : {}) });
            }
        });
    });

    socket.on('session-end', async (data: {
        sid: string;
        time: number;
    }) => {
        try {
            const { sid, time } = data;
            if (connection.connectionType === 'session-scoped' && connection.sessionId !== sid) return;
            let t = time;
            if (typeof t !== 'number') {
                return;
            }
            if (t > Date.now()) {
                t = Date.now();
            }
            if (t < Date.now() - 1000 * 60 * 10) { // Ignore if time is in the past 10 minutes
                return;
            }

            // Resolve session
            const session = await db.session.findUnique({
                where: { id: sid, accountId: userId }
            });
            if (!session) {
                return;
            }

            // Update last active at
            await db.session.update({
                where: { id: sid },
                data: { lastActiveAt: new Date(t), active: false }
            });

            // Emit session activity update
            const sessionActivity = buildSessionActivityEphemeral(sid, false, t, false);
            eventRouter.emitEphemeral({
                userId,
                payload: sessionActivity,
                recipientFilter: { type: 'user-scoped-only' }
            });
        } catch (error) {
            log({ module: 'websocket', level: 'error' }, `Error in session-end: ${error}`);
        }
    });

}
