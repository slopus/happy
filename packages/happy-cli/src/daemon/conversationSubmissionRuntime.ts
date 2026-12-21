import axios from 'axios';
import { ConversationSubmissionTransportSchema, ConversationPrepareResponseSchema, portableNativeSourceIdentity,
    type QueueConversationInputRequest, type ConversationSubmissionState, type ConversationPrepareResponse } from '@slopus/happy-wire';
import { FileEventMessageSchema, UserMessageSchema, type Metadata, type AgentState, type PermissionMode } from '@/api/types';
import { decodeBase64, decrypt } from '@/api/encryption';
import { isReasoningEffort } from '@/codex/reasoningEffort';
import { isRemoteCodexPermissionMode, normalizeCodexPermissionMode } from '@/codex/executionPolicy';
import { assertConversationLaunchIdle } from './conversationSessionLaunch';
import { createConversationSubmissionJournal, type ConversationSubmissionJournalEntry as Entry } from './conversationSubmissionJournal';
import { createConversationSubmissionController, ConversationSubmissionFailure } from './conversationSubmissionController';

type Encryption = { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey' };
type ConversationMetadata = Metadata & { conversationRootSessionId?: string; conversationActiveSessionId?: string;
    continuationOfSessionId?: string; conversationSwitch?: { id: string; sourceSessionId: string; targetSessionId?: string };
    conversationDeletePlan?: unknown };
export type ConversationSubmissionSnapshot = { id: string; metadata: ConversationMetadata; metadataVersion: number;
    seq: number; active: boolean; agentState: AgentState | null; agentStateVersion?: number };
const unavailable = () => new ConversationSubmissionFailure('unavailable');
const changed = () => new ConversationSubmissionFailure('changed');
const ended = (m: ConversationMetadata) => m.conversationDeletePlan || ['archived', 'archiveRequested'].includes(m.lifecycleState ?? '');
const normalizeAntigravityPermissionMode = (agent: string, mode: string | undefined): string | undefined => (
    agent === 'antigravity' && (mode === 'default' || mode === 'yolo') ? 'bypassPermissions' : mode
);
const normalizeConversationPermissionMode = (agent: string, mode: string | undefined): string | undefined => (
    agent === 'codex'
        ? normalizeCodexPermissionMode(mode as PermissionMode)
        : normalizeAntigravityPermissionMode(agent, mode)
);
const normalizeConversationRequest = (request: QueueConversationInputRequest): QueueConversationInputRequest => (
    request.configuration.agent === 'antigravity' || request.configuration.agent === 'codex'
        ? { ...request, configuration: { ...request.configuration,
            permissionMode: normalizeConversationPermissionMode(request.configuration.agent, request.configuration.permissionMode)! } }
        : request
);

/** Uses only retained session keys and ordinary guarded user-message admission. */
export async function createDaemonConversationSubmissionRuntime(input: {
    directory: string; machineId: string; serverUrl: string; token: string; encryptionKey: Uint8Array;
    retained(id: string): Encryption | undefined;
    read(id: string): Promise<ConversationSubmissionSnapshot | null>;
    verifyArchive(target: ConversationSubmissionSnapshot): Promise<void>;
    callSessionRpc(id: string, encryption: Encryption, method: string, request: unknown, timeoutMs: number): Promise<unknown>;
    compareMetadata(id: string, encryption: Encryption, expectedVersion: number, metadata: Metadata,
        guard: { fenceProtocolVersion: 1; conversationSource?: { sessionId: string; seq: number }; requiredDependencySourceIds?: readonly string[] }): Promise<void>;
    publish(states: ConversationSubmissionState[]): Promise<void>;
}) {
    const journal = await createConversationSubmissionJournal(input);
    async function verifyArchive(target: ConversationSubmissionSnapshot) {
        try { await input.verifyArchive(target); }
        catch (error) { if (error instanceof ConversationSubmissionFailure) throw error; throw unavailable(); }
    }
    function encryption(id: string): Encryption {
        const retained = input.retained(id);
        if (!retained) throw unavailable();
        return { encryptionKey: new Uint8Array(retained.encryptionKey), encryptionVariant: retained.encryptionVariant };
    }
    function decodeTransport(request: QueueConversationInputRequest) {
        const key = encryption(request.record.targetId);
        let raw: unknown;
        try { raw = decrypt(key.encryptionKey, key.encryptionVariant, decodeBase64(request.transportEnvelope)); }
        catch { throw new ConversationSubmissionFailure('invalid-request'); }
        const parsed = ConversationSubmissionTransportSchema.safeParse(raw);
        if (!parsed.success) throw new ConversationSubmissionFailure('invalid-request');
        const transport = parsed.data;
        if (transport.sessionId !== request.record.targetId || JSON.stringify(transport.messages.map(message => message.localId)) !== JSON.stringify(request.localIds)
            || transport.messages.some(message => message.conversationGuard.rootSessionId !== request.record.rootId)) throw changed();
        const config = request.configuration;
        let textCount = 0;
        for (const [index, message] of transport.messages.entries()) {
            let raw: unknown;
            try { raw = decrypt(key.encryptionKey, key.encryptionVariant, decodeBase64(message.content)); } catch { throw changed(); }
            const user = UserMessageSchema.safeParse(raw);
            if (user.success) {
                const metadata = user.data.meta;
                const messagePermissionMode = normalizeConversationPermissionMode(config.agent, metadata?.permissionMode);
                const contextSource = (raw as { meta?: { continuationContextSourceId?: unknown } }).meta?.continuationContextSourceId;
                if (++textCount !== 1 || index !== transport.messages.length - 1
                    || messagePermissionMode !== config.permissionMode
                    || metadata?.delegation || metadata?.scheduledRun
                    || (metadata?.model ?? undefined) !== config.model || (metadata?.effort ?? undefined) !== config.effort
                    || (contextSource !== undefined && contextSource !== request.record.sourceId)) throw changed();
            } else {
                const file = FileEventMessageSchema.safeParse(raw);
                if (!file.success || textCount || !file.data.content.data.ev.ref.startsWith(`sessions/${request.record.targetId}/attachments/`)) throw changed();
            }
        }
        if (textCount !== 1) throw new ConversationSubmissionFailure('invalid-request');
        return transport;
    }
    async function bundle(request: QueueConversationInputRequest) {
        const { rootId, sourceId, targetId } = request.record;
        const ids = [...new Set([rootId, sourceId, targetId, ...request.liveContextSources.map(source => source.sessionId)])];
        const read = async (id: string) => {
            encryption(id);
            let snapshot: ConversationSubmissionSnapshot | null;
            try { snapshot = await input.read(id); } catch { throw unavailable(); }
            if (!snapshot || snapshot.id !== id) throw unavailable();
            return snapshot;
        };
        const values = await Promise.all(ids.map(async id => [id, await read(id)] as const));
        const map = new Map(values);
        const chain: ConversationSubmissionSnapshot[] = [];
        const seen = new Set<string>();
        let id = sourceId;
        for (let count = 0; count < 1000; count++) {
            if (seen.has(id)) throw changed();
            seen.add(id);
            const current = map.get(id) ?? await read(id); map.set(id, current); chain.push(current);
            if (id === rootId) break;
            if (!current.metadata.continuationOfSessionId) throw changed();
            id = current.metadata.continuationOfSessionId;
        }
        if (chain.at(-1)?.id !== rootId) throw changed();
        return { root: map.get(rootId)!, source: map.get(sourceId)!, target: map.get(targetId)!, chain };
    }
    function checkTarget(request: QueueConversationInputRequest, root: ConversationSubmissionSnapshot, target: ConversationSubmissionSnapshot,
        options: { allowWorkerChange?: boolean } = {}) {
        const r = request.record, m = target.metadata, rm = root.metadata;
        if (r.targetId === r.rootId || r.targetId === r.sourceId || ended(m) || ended(rm)
            || m.machineId !== input.machineId || rm.machineId !== input.machineId || !rm.path || m.path !== rm.path
            || m.flavor !== request.configuration.agent || m.application || m.delegatedTask || m.sandbox?.enabled
            || m.conversationActiveSessionId !== undefined
            || (!options.allowWorkerChange && m.hostPid !== request.expectedWorkerPid)
            || m.parentSessionId !== r.sourceId || m.crossAgentRequestId !== r.requestId || m.continuationOfSessionId !== r.sourceId
            || (m.conversationRootSessionId !== undefined && m.conversationRootSessionId !== r.rootId)
            || m.portableContext?.id !== request.contextId || m.portableContext.sha256 !== request.contextSha256
            || m.portableContext.rootSessionId !== r.rootId || m.portableContext.sourceSessionId !== r.sourceId) throw changed();
        if (m.flavor === 'codex') {
            if ((m.codexAccountProfileId ?? null) !== (request.expectedCodexAccountProfileId ?? null)
                || (m.codexMagpieConnection === true) !== (request.expectedCodexMagpieConnection === true)) throw changed();
        } else if (request.expectedCodexAccountProfileId != null || request.expectedCodexMagpieConnection) throw changed();
    }
    function checkReservation(request: QueueConversationInputRequest, root: ConversationSubmissionSnapshot) {
        const r = request.record, m = root.metadata, pending = m.conversationSwitch;
        if (ended(m) || m.machineId !== input.machineId || !m.path
            || (m.conversationRootSessionId !== undefined && m.conversationRootSessionId !== r.rootId)
            || (m.conversationActiveSessionId ?? r.rootId) !== r.sourceId
            || pending?.id !== r.requestId || pending.sourceSessionId !== r.sourceId || pending.targetSessionId !== r.targetId) throw changed();
    }
    function checkSource(request: QueueConversationInputRequest, snapshots: Awaited<ReturnType<typeof bundle>>, expectedSeq?: number) {
        const { root, source, target } = snapshots;
        checkReservation(request, root); checkTarget(request, root, target);
        const m = source.metadata;
        if (m.machineId !== input.machineId || m.path !== root.metadata.path || ended(m)
            || (m.conversationRootSessionId !== undefined && m.conversationRootSessionId !== request.record.rootId)
            || (expectedSeq !== undefined && source.seq !== expectedSeq)) throw changed();
        const head = target.metadata.portableContext?.heads.find(head => head.sessionId === source.id);
        if (!head || head.throughSeq !== source.seq || head.afterSeq !== (m.portableContextBoundary?.afterSeq ?? 0)) throw changed();
        const heads = target.metadata.portableContext!.heads;
        const liveChain: ConversationSubmissionSnapshot[] = [];
        for (const session of snapshots.chain) {
            liveChain.push(session);
            if (session.metadata.portableContextBoundary) break;
        }
        const expectedLive = liveChain;
        if (expectedLive.length !== request.liveContextSources.length || new Set(request.liveContextSources.map(source => source.sessionId)).size !== expectedLive.length) throw changed();
        for (const session of snapshots.chain) {
            if (session.metadata.machineId !== input.machineId || session.metadata.path !== root.metadata.path
                || (session.id !== request.record.rootId && session.metadata.conversationActiveSessionId !== undefined)
                || (session.metadata.conversationRootSessionId !== undefined && session.metadata.conversationRootSessionId !== request.record.rootId)) throw changed();
        }
        for (const session of expectedLive) {
            const proof = request.liveContextSources.find(proof => proof.sessionId === session.id);
            const matches = heads.filter(head => head.sessionId === session.id);
            const head = matches[0];
            if (!proof || matches.length !== 1 || ended(session.metadata) || proof.identity !== portableNativeSourceIdentity(session.metadata)
                || proof.throughSeq !== session.seq || proof.afterSeq !== (session.metadata.portableContextBoundary?.afterSeq ?? 0)
                || proof.throughSeq !== head.throughSeq || proof.afterSeq !== head.afterSeq) throw changed();
        }
        try { assertConversationLaunchIdle(source); } catch { throw changed(); }
    }
    async function validate(request: QueueConversationInputRequest, sourceSeq?: number) {
        request = normalizeConversationRequest(request);
        const config = request.configuration;
        if (config.agent === 'codex') {
            if (!isRemoteCodexPermissionMode(config.permissionMode) || config.permissionMode === 'safe-yolo'
                || (config.effort !== undefined && !isReasoningEffort(config.effort))) throw new ConversationSubmissionFailure('unsupported');
        } else if (!['default', 'bypassPermissions'].includes(config.permissionMode)) throw new ConversationSubmissionFailure('unsupported');
        decodeTransport(request);
        const snapshots = await bundle(request);
        checkSource(request, snapshots, sourceSeq);
        await verifyArchive(snapshots.target);
        try { assertConversationLaunchIdle(snapshots.target); } catch { throw changed(); }
        return { sourceSeq: snapshots.source.seq };
    }
    async function repairTargetHint(request: QueueConversationInputRequest, snapshots: Awaited<ReturnType<typeof bundle>>, allowCommitted = false) {
        const { root, target } = snapshots;
        const committed = root.metadata.conversationActiveSessionId === target.id && !root.metadata.conversationSwitch;
        if (!committed || !allowCommitted) checkReservation(request, root);
        checkTarget(request, root, target, { allowWorkerChange: allowCommitted && committed });
        if (target.metadata.conversationRootSessionId === request.record.rootId) return snapshots;
        try {
            await input.compareMetadata(target.id, encryption(target.id), target.metadataVersion,
                { ...target.metadata, conversationRootSessionId: request.record.rootId } as Metadata,
                { fenceProtocolVersion: 1, requiredDependencySourceIds: [request.record.rootId, request.record.sourceId] });
        } catch { throw unavailable(); }
        const current = await bundle(request);
        if (!(allowCommitted && current.root.metadata.conversationActiveSessionId === target.id && !current.root.metadata.conversationSwitch)) checkReservation(request, current.root);
        checkTarget(request, current.root, current.target, { allowWorkerChange: allowCommitted && committed });
        if (current.target.metadata.conversationRootSessionId !== request.record.rootId) throw changed();
        return current;
    }
    async function prepare(entry: Entry): Promise<ConversationPrepareResponse> {
        const request = normalizeConversationRequest(entry.request);
        const snapshots = await repairTargetHint(request, await bundle(request));
        checkSource(request, snapshots, entry.sourceSeq);
        await verifyArchive(snapshots.target);
        const config = request.configuration;
        let answer: unknown;
        try {
            answer = await input.callSessionRpc(request.record.targetId, encryption(request.record.targetId), 'conversation-prepare', {
                rootSessionId: request.record.rootId, sourceSessionId: request.record.sourceId, requestId: request.record.requestId,
                expectedWorkerPid: request.expectedWorkerPid, contextId: request.contextId, contextSha256: request.contextSha256,
                permissionMode: config.permissionMode,
                ...(entry.prepared?.model ?? config.model ? { model: entry.prepared?.model ?? config.model } : {}),
                ...(entry.prepared?.effort ?? config.effort ? { effort: entry.prepared?.effort ?? config.effort } : {}),
            }, 75_000);
        } catch (error) {
            const failure = error as { rpcKind?: string; message?: string };
            if (failure.rpcKind === 'handler' && !/already.+(?:prepar|progress)|prepar.+already|timed?\s*out|timeout/i.test(failure.message ?? '')) {
                throw new ConversationSubmissionFailure('configuration-rejected');
            }
            throw new ConversationSubmissionFailure('worker-unavailable');
        }
        const parsed = ConversationPrepareResponseSchema.safeParse(answer);
        if (!parsed.success) throw new ConversationSubmissionFailure('configuration-rejected');
        const result = parsed.data;
        if (result.agent !== config.agent || result.sessionId !== request.record.targetId || result.hostPid !== request.expectedWorkerPid
            || result.rootSessionId !== request.record.rootId || result.sourceSessionId !== request.record.sourceId || result.requestId !== request.record.requestId
            || result.contextId !== request.contextId || result.contextSha256 !== request.contextSha256 || result.permissionMode !== config.permissionMode
            || ((entry.prepared?.model ?? config.model) && result.model !== (entry.prepared?.model ?? config.model))
            || ((entry.prepared?.effort ?? config.effort) && result.effort !== (entry.prepared?.effort ?? config.effort))) {
            throw new ConversationSubmissionFailure('configuration-rejected');
        }
        return result;
    }
    function transportDeliveredContinuation(request: QueueConversationInputRequest): boolean {
        try {
            const key = encryption(request.record.targetId);
            const raw = decrypt(key.encryptionKey, key.encryptionVariant, decodeBase64(request.transportEnvelope));
            const parsed = ConversationSubmissionTransportSchema.safeParse(raw);
            if (!parsed.success) return false;
            return parsed.data.messages.some(message => {
                try {
                    const content = decrypt(key.encryptionKey, key.encryptionVariant, decodeBase64(message.content));
                    return (content as { role?: unknown; meta?: { continuationContextSourceId?: unknown } })?.role === 'user'
                        && (content as { meta?: { continuationContextSourceId?: unknown } }).meta?.continuationContextSourceId === request.record.sourceId;
                } catch {
                    return false;
                }
            });
        } catch {
            return false;
        }
    }
    async function clearTargetContinuationContext(request: QueueConversationInputRequest, target: ConversationSubmissionSnapshot): Promise<void> {
        if (!target.metadata.continuationContext
            || target.metadata.continuationOfSessionId !== request.record.sourceId
            || !transportDeliveredContinuation(request)) {
            return;
        }
        const { continuationContext: _consumed, ...rest } = target.metadata;
        try {
            await input.compareMetadata(target.id, encryption(target.id), target.metadataVersion,
                rest as Metadata,
                { fenceProtocolVersion: 1, requiredDependencySourceIds: [request.record.rootId, request.record.sourceId] });
        } catch {
            // Best-effort compaction after the switch has already committed.
        }
    }
    return createConversationSubmissionController({ journal, deps: {
        validate, prepare, publish: input.publish,
        async plan(entry) {
            const request = normalizeConversationRequest(entry.request);
            const snapshots = await repairTargetHint(request, await bundle(request));
            checkSource(request, snapshots, entry.sourceSeq);
            await verifyArchive(snapshots.target);
            try { assertConversationLaunchIdle(snapshots.target); } catch { throw changed(); }
            const prepared = entry.prepared, m = snapshots.target.metadata;
            if (!prepared || m.currentModelCode !== prepared.model || m.currentThoughtLevelCode !== prepared.effort
                || (prepared.agent === 'codex' ? m.currentOperatingModeCode : m.acpPermissionMode) !== prepared.permissionMode) {
                throw new ConversationSubmissionFailure('configuration-rejected');
            }
            const transport = decodeTransport(normalizeConversationRequest(entry.request));
            return transport.messages.map(message => ({ localId: message.localId, content: message.content,
                conversationGuard: { rootSessionId: entry.state.rootId, rootMetadataVersion: snapshots.root.metadataVersion,
                    targetMetadataVersion: snapshots.target.metadataVersion } }));
        },
        async post(entry) {
            if (!entry.messages) throw new ConversationSubmissionFailure('delivery-uncertain');
            let response;
            try {
                response = await axios.post(`${input.serverUrl}/v3/sessions/${encodeURIComponent(entry.state.targetId)}/messages`,
                    { messages: entry.messages }, { headers: { Authorization: `Bearer ${input.token}`, 'Content-Type': 'application/json' },
                        timeout: 15_000, maxRedirects: 0, validateStatus: status => status < 500 });
            } catch { throw new ConversationSubmissionFailure('delivery-uncertain'); }
            const rows = response.data?.messages;
            if (response.status !== 200 || !Array.isArray(rows)) {
                const noAdmission = [409, 428].includes(response.status) && Array.isArray(rows) && !rows.length
                    && ['conversation-write-fence-stale', 'conversation-write-fence-required'].includes(response.data?.error);
                throw new ConversationSubmissionFailure(noAdmission ? 'changed' : 'delivery-uncertain', noAdmission);
            }
            return rows.map((row: any) => ({ localId: row.localId, seq: row.seq, ...(typeof row.id === 'string' ? { id: row.id } : {}) }));
        },
        async commit(entry) {
            const request = normalizeConversationRequest(entry.request);
            let snapshots = await bundle(request);
            const committed = () => snapshots.root.metadata.conversationActiveSessionId === request.record.targetId && !snapshots.root.metadata.conversationSwitch;
            checkTarget(request, snapshots.root, snapshots.target, { allowWorkerChange: committed() });
            if (committed()) {
                snapshots = await repairTargetHint(request, snapshots, true);
                await clearTargetContinuationContext(request, snapshots.target);
                return;
            }
            checkSource(request, snapshots, entry.sourceSeq);
            snapshots = await repairTargetHint(request, snapshots);
            const { conversationSwitch: _pending, ...metadata } = snapshots.root.metadata;
            try {
                await input.compareMetadata(snapshots.root.id, encryption(snapshots.root.id), snapshots.root.metadataVersion,
                    { ...metadata, conversationActiveSessionId: request.record.targetId } as Metadata,
                    { fenceProtocolVersion: 1, conversationSource: { sessionId: request.record.sourceId, seq: entry.sourceSeq }, requiredDependencySourceIds: [request.record.targetId] });
            } catch {
                snapshots = await bundle(request);
                checkTarget(request, snapshots.root, snapshots.target, { allowWorkerChange: committed() });
                if (!committed()) throw unavailable();
            }
            await clearTargetContinuationContext(request, snapshots.target);
        },
    } });
}
