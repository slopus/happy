import { z } from 'zod';

const SAFE_SESSION_ID = /^[a-zA-Z0-9_-]+$/;
const sessionIdSchema = z.string().min(1).max(256).regex(SAFE_SESSION_ID);
const versionSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const SessionHistoryDependencyKindSchema = z.enum([
    'live_continuation',
    'conversation_segment',
    'portable_attachments',
]);
export type SessionHistoryDependencyKind = z.infer<typeof SessionHistoryDependencyKindSchema>;

export const SessionHistoryDependencyEdgeSchema = z.object({
    sourceSessionId: sessionIdSchema,
    kind: SessionHistoryDependencyKindSchema,
}).strict();
export type SessionHistoryDependencyEdge = z.infer<typeof SessionHistoryDependencyEdgeSchema>;

export const SessionHistoryDependenciesSchema = z.array(SessionHistoryDependencyEdgeSchema).max(1000);

export const SessionDependencyIndexEntrySchema = z.object({
    sessionId: sessionIdSchema,
    metadataVersion: versionSchema,
    dependencies: SessionHistoryDependenciesSchema,
}).strict();
export type SessionDependencyIndexEntry = z.infer<typeof SessionDependencyIndexEntrySchema>;

export const SessionDependencyIndexBatchSchema = z.object({
    entries: z.array(SessionDependencyIndexEntrySchema).min(1).max(200),
}).strict().refine(
    value => new Set(value.entries.map(entry => entry.sessionId)).size === value.entries.length,
    'Session dependency index entries must be unique',
).refine(
    value => value.entries.reduce((sum, entry) => sum + entry.dependencies.length, 0) <= 5000,
    'Session dependency index batch exceeds maximum total edge count',
);
export type SessionDependencyIndexBatch = z.infer<typeof SessionDependencyIndexBatchSchema>;

export const SessionDependencyIndexBatchResponseSchema = z.object({
    indexedSessionIds: z.array(sessionIdSchema),
    staleSessionIds: z.array(sessionIdSchema),
}).strict();
export type SessionDependencyIndexBatchResponse = z.infer<typeof SessionDependencyIndexBatchResponseSchema>;

export const SessionDependencyPendingRowSchema = z.object({
    id: sessionIdSchema,
    metadata: z.string(),
    metadataVersion: versionSchema,
    dataEncryptionKey: z.string().nullable(),
    active: z.boolean(),
}).strict();
export type SessionDependencyPendingRow = z.infer<typeof SessionDependencyPendingRowSchema>;

export const SessionDependencyPendingPageSchema = z.object({
    sessions: z.array(SessionDependencyPendingRowSchema),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
}).strict();
export type SessionDependencyPendingPage = z.infer<typeof SessionDependencyPendingPageSchema>;

export const SessionDeletionPreflightRequestSchema = z.object({
    deletingSessionIds: z.array(sessionIdSchema).min(1).max(1000),
}).strict().refine(
    value => new Set(value.deletingSessionIds).size === value.deletingSessionIds.length,
    'Deleting session IDs must be unique',
);
export type SessionDeletionPreflightRequest = z.infer<typeof SessionDeletionPreflightRequestSchema>;

export const SessionDeletionPreflightDependentSchema = z.object({
    dependentSessionId: sessionIdSchema,
    sourceSessionId: sessionIdSchema,
    kind: SessionHistoryDependencyKindSchema,
    dependentMetadataVersion: versionSchema,
    dependentActive: z.boolean(),
}).strict();
export type SessionDeletionPreflightDependent = z.infer<typeof SessionDeletionPreflightDependentSchema>;

export const SessionDeletionPreflightResponseSchema = z.object({
    hasPendingIndex: z.boolean(),
    dependents: z.array(SessionDeletionPreflightDependentSchema),
}).strict();
export type SessionDeletionPreflightResponse = z.infer<typeof SessionDeletionPreflightResponseSchema>;

export const SessionDependencyResolveRequestSchema = z.object({
    dependentSessionId: sessionIdSchema,
    expectedMetadataVersion: versionSchema,
    sourceSessionIds: z.array(sessionIdSchema).min(1).max(1000),
}).strict().refine(
    value => new Set(value.sourceSessionIds).size === value.sourceSessionIds.length,
    'Source session IDs must be unique',
);
export type SessionDependencyResolveRequest = z.infer<typeof SessionDependencyResolveRequestSchema>;

export const SessionDeletePlanReleaseRequestSchema = z.object({
    expectedRootMetadataVersion: versionSchema,
    sessionIds: z.array(sessionIdSchema).min(1).max(1000),
}).strict().refine(
    value => new Set(value.sessionIds).size === value.sessionIds.length,
    'Delete plan session IDs must be unique',
);
export type SessionDeletePlanReleaseRequest = z.infer<typeof SessionDeletePlanReleaseRequestSchema>;

export type SessionHistoryDependencyMetadata = {
    continuationOfSessionId?: string;
    conversationRootSessionId?: string;
    conversationActiveSessionId?: string;
    conversationSwitch?: { id: string; sourceSessionId: string; targetSessionId?: string };
    conversationDeletePlan?: { sessionIds: string[]; completedSessionIds: string[]; activeSessionId: string };
    portableContextBoundary?: { id: string; afterSeq: number };
    portableContext?: { id: string; sha256: string; sourceSessionId: string; heads: Array<{ sessionId: string }> };
    portableContextAttachmentsRetained?: { snapshotId: string; sha256: string };
};

/**
 * Derive the server-indexable history dependency edges from decrypted session metadata.
 * Pure, deterministic, and shared across App and CLI metadata writers as well as
 * one-time legacy backfill indexing.
 */
export function extractSessionHistoryDependencies(
    sessionId: string,
    metadata: SessionHistoryDependencyMetadata | null | undefined,
): SessionHistoryDependencyEdge[] {
    if (!metadata) return [];
    const edges = new Map<string, SessionHistoryDependencyEdge>();
    const add = (sourceSessionId: string | undefined, kind: SessionHistoryDependencyKind) => {
        if (!sourceSessionId || sourceSessionId === sessionId || !SAFE_SESSION_ID.test(sourceSessionId)) return;
        const key = `${sourceSessionId}\0${kind}`;
        if (!edges.has(key)) edges.set(key, { sourceSessionId, kind });
    };

    const deletePlanIds = new Set(metadata.conversationDeletePlan?.sessionIds ?? []);
    const isNonRootGroupMember = Boolean(
        metadata.conversationRootSessionId && metadata.conversationRootSessionId !== sessionId,
    );

    if (isNonRootGroupMember) {
        add(metadata.conversationRootSessionId, 'conversation_segment');
        add(metadata.continuationOfSessionId, 'conversation_segment');
    }
    if (metadata.conversationActiveSessionId && !deletePlanIds.has(metadata.conversationActiveSessionId)) {
        add(metadata.conversationActiveSessionId, 'conversation_segment');
    }
    if (metadata.conversationSwitch) {
        if (!deletePlanIds.has(metadata.conversationSwitch.sourceSessionId)) {
            add(metadata.conversationSwitch.sourceSessionId, 'conversation_segment');
        }
        if (metadata.conversationSwitch.targetSessionId && !deletePlanIds.has(metadata.conversationSwitch.targetSessionId)) {
            add(metadata.conversationSwitch.targetSessionId, 'conversation_segment');
        }
    }

    if (!metadata.portableContextBoundary) {
        if (metadata.portableContext) {
            const descriptor = metadata.portableContext;
            const attachmentsAlreadyRetained =
                metadata.portableContextAttachmentsRetained?.snapshotId === descriptor.id
                && metadata.portableContextAttachmentsRetained?.sha256 === descriptor.sha256;
            if (!attachmentsAlreadyRetained) {
                for (const head of descriptor.heads) add(head.sessionId, 'portable_attachments');
                add(descriptor.sourceSessionId, 'portable_attachments');
            }
        } else if (!isNonRootGroupMember && metadata.continuationOfSessionId) {
            add(metadata.continuationOfSessionId, 'live_continuation');
        }
    }

    return [...edges.values()].sort((a, b) =>
        a.sourceSessionId === b.sourceSessionId
            ? a.kind.localeCompare(b.kind)
            : a.sourceSessionId.localeCompare(b.sourceSessionId),
    );
}
