import { z } from 'zod';
import { GoalReviewSchema } from './goalReview';

// Keep encrypted RPC frames below Socket.IO's 1 MB default. Larger originals
// use the existing authenticated, encrypted HTTP attachment lane.
export const GOAL_ARTIFACT_MAX_INLINE_TEXT_BYTES = 64 * 1024;
export const GOAL_ARTIFACT_MAX_TEXT_BYTES = 16 * 1024 * 1024;

const label = z.string().max(2048);
const path = z.string().max(8192);
export const GoalTaskStatusSchema = z.enum(['pending', 'running', 'review', 'done', 'blocked', 'unknown']).catch('unknown');
export type GoalTaskStatus = z.infer<typeof GoalTaskStatusSchema>;
export const GoalArtifactKindSchema = z.enum(['text', 'image', 'audio', 'video', 'pdf', 'commit', 'url', 'unsupported']);
export type GoalArtifactKind = z.infer<typeof GoalArtifactKindSchema>;
export const GoalArtifactSchema = z.object({
    id: label, kind: GoalArtifactKindSchema, name: label, path: path.optional(), url: path.optional(),
    description: label.optional(), relation: z.enum(['output', 'reference']),
    size: z.number().nonnegative().optional(), modifiedAt: z.number().nonnegative().optional(), available: z.boolean(),
    revision: z.string().max(128).optional(),
    approval: z.object({ status: z.enum(['unreviewed', 'accepted', 'changed']), reviewedAt: z.number().optional() }).optional(),
});
export type GoalArtifact = z.infer<typeof GoalArtifactSchema>;
export const GoalTaskSchema = z.object({
    id: label, legacyIds: z.array(label).max(32).optional(), code: label.optional(), title: label, indexPath: path, promptPath: path.optional(),
    status: GoalTaskStatusSchema, goal: label, problem: label.optional(), stage: label.optional(),
    progress: label.optional(), nextStep: label.optional(), dependencies: z.array(label).max(30),
    expectedDeliverables: z.array(label).max(30), artifacts: z.array(GoalArtifactSchema).max(50), batch: label.optional(),
    acceptanceCriteria: z.array(label).max(30).optional(),
    review: GoalReviewSchema.optional(),
    execution: z.object({ state: z.enum(['never', 'starting', 'submitted', 'historical', 'uncertain']), sessionId: label.optional() }).optional(),
});
export type GoalTask = z.infer<typeof GoalTaskSchema>;
export const GoalBoardSnapshotSchema = z.object({
    featurePath: path, title: label, projectTitle: label.optional(), revision: label, updatedAt: z.number(),
    tasks: z.array(GoalTaskSchema).max(200), ambiguousTaskIds: z.array(label).max(200).optional(), warnings: z.array(label).max(50),
});
export type GoalBoardSnapshot = z.infer<typeof GoalBoardSnapshotSchema>;
export const GoalBoardCatalogEntrySchema = z.object({ featurePath: path, title: label, summary: label.optional(), projectTitle: label.optional(), projectPath: path.optional() });
export type GoalBoardCatalogEntry = z.infer<typeof GoalBoardCatalogEntrySchema>;
/** Public GitHub repository location, never credentials, query strings or arbitrary URLs. */
export const GoalGithubUrlSchema = z.string().max(2048)
    .regex(/^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+\/?$/)
    .refine(value => !['.', '..', '.git'].includes(value.replace(/\/$/, '').split('/').pop()!), 'Expected a GitHub repository');
export const GoalProjectSchema = z.object({
    projectPath: path, title: label, summary: label.optional(), features: z.array(GoalBoardCatalogEntrySchema).max(100),
    direct: GoalBoardCatalogEntrySchema.optional(), githubUrl: GoalGithubUrlSchema.optional().catch(undefined),
    engineeringPath: path.optional(),
});
export type GoalProject = z.infer<typeof GoalProjectSchema>;
export const GoalTaskSessionSchema = z.object({
    sessionId: label, title: label, directory: path, updatedAt: z.number(), executed: z.boolean(), active: z.boolean().optional(), lifecycleState: z.string().max(64).optional(),
});
export type GoalTaskSession = z.infer<typeof GoalTaskSessionSchema>;
/** Compact metadata supplied only by the authenticated owner's fully read catalog.
 * Session/account existence and metadataVersion are verified again by the daemon. */
export const GoalProjectConversationCandidateSchema = z.object({
    sessionId: label, metadataVersion: z.number().int().nonnegative(), directory: path, title: label,
    featurePath: path.optional(), taskId: label.optional(), lifecycleState: z.string().max(64).optional(),
}).refine(value => !value.taskId || !!value.featurePath, 'A task candidate needs its feature path');
export type GoalProjectConversationCandidate = z.infer<typeof GoalProjectConversationCandidateSchema>;
/** Ciphertext-only projection of a finite, immutable daemon catalog. */
export const GoalProjectConversationCatalogHeaderSchema = z.object({
    id: label.min(1), metadataVersion: z.number().int().nonnegative(), metadata: z.string().min(1).base64(),
    dataEncryptionKey: z.string().min(1).base64().nullable(),
});
export const GoalProjectConversationCatalogPageSchema = z.object({
    projectPath: path, snapshotId: z.string().min(1).max(128), catalogFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    total: z.number().int().nonnegative().max(20000), sessions: z.array(GoalProjectConversationCatalogHeaderSchema).max(20000),
    nextCursor: z.string().max(32).nullable(), hasNext: z.boolean(), expiresAt: z.number().int().nonnegative(),
});
export type GoalProjectConversationCatalogPage = z.infer<typeof GoalProjectConversationCatalogPageSchema>;
/** Complete version manifest for skipping unchanged detached metadata decrypts.
 * This is a separate projection: raw ciphertext pages keep their old contract. */
const compactIdentity = { id: label.min(1), metadataVersion: z.number().int().nonnegative() };
const classificationMatches = (value: { id: string; metadataVersion: number; candidate?: GoalProjectConversationCandidate | null }) =>
    value.candidate == null || value.candidate.sessionId === value.id && value.candidate.metadataVersion === value.metadataVersion;
/** Only explicit, version-bound proof may classify a session as excluded. */
export const GoalProjectConversationIndexEntrySchema = z.object({ ...compactIdentity, candidate: GoalProjectConversationCandidateSchema.nullable() })
    .refine(classificationMatches, 'Conversation classification identity does not match');
export type GoalProjectConversationIndexEntry = z.infer<typeof GoalProjectConversationIndexEntrySchema>;
export const GoalProjectConversationCatalogManifestEntrySchema = z.object({ ...compactIdentity, candidate: GoalProjectConversationCandidateSchema.nullable().optional() })
    .refine(classificationMatches, 'Conversation classification identity does not match');
export const GoalProjectConversationCatalogManifestPageSchema = GoalProjectConversationCatalogPageSchema.extend({
    format: z.literal('manifest'), indexSupported: z.literal(true).optional(),
    sessions: z.array(GoalProjectConversationCatalogManifestEntrySchema).max(20000),
});
export type GoalProjectConversationCatalogManifestPage = z.infer<typeof GoalProjectConversationCatalogManifestPageSchema>;

/** Complete group totals accompany bounded, independently paginated session headers. */
export const GoalProjectConversationSchema = GoalTaskSessionSchema.extend({ taskId: label.optional() });
export type GoalProjectConversation = z.infer<typeof GoalProjectConversationSchema>;
export const GoalProjectConversationGroupSchema = z.object({
    scopePath: path, title: label, total: z.number().int().nonnegative(),
    sessions: z.array(GoalProjectConversationSchema).max(25),
    nextCursor: z.object({ updatedAt: z.number(), sessionId: label }).optional(),
});
export type GoalProjectConversationGroup = z.infer<typeof GoalProjectConversationGroupSchema>;
export const GoalProjectConversationsSchema = z.object({
    success: z.literal(true), projectPath: path, groups: z.array(GoalProjectConversationGroupSchema).max(101),
});
export type GoalProjectConversations = z.infer<typeof GoalProjectConversationsSchema>;
export const GoalBoardBindingSchema = z.object({ featurePath: path, taskId: label.optional(), parentSessionId: label.optional(), stewardBot: z.boolean().optional() });
export type GoalBoardBinding = z.infer<typeof GoalBoardBindingSchema>;
export const GoalBoardAttachmentSchema = z.object({
    ref: path.min(1), name: label.min(1), size: z.number().int().nonnegative().max(500 * 1024 * 1024), mimeType: z.string().max(256).regex(/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i),
    kind: z.enum(['image', 'audio', 'video', 'file']), encrypted: z.boolean(),
});
export type GoalBoardAttachment = z.infer<typeof GoalBoardAttachmentSchema>;
export const GoalBoardArtifactResponseSchema = z.union([
    z.object({ success: z.literal(false), error: label }),
    z.object({ success: z.literal(true), kind: z.literal('text'), content: z.string().max(2 * 1024 * 1024), revision: label, name: label }),
    z.object({ success: z.literal(true), kind: z.literal('attachment'), attachment: GoalBoardAttachmentSchema }),
]);
export type GoalBoardArtifactResponse = z.infer<typeof GoalBoardArtifactResponseSchema>;

/** The selected project/feature archive, never an account-wide aggregation. */
export const GoalScopeOverviewSchema = z.object({
    scopePath: path, indexPath: path, title: label, goal: label,
    fileCount: z.number().int().nonnegative(), countComplete: z.boolean(), revision: label,
});
export type GoalScopeOverview = z.infer<typeof GoalScopeOverviewSchema>;

/** Exact archive identity. Project-level associations use their project path as featurePath. */
export const GoalAssociationTargetIdentitySchema = z.object({
    kind: z.enum(['project', 'feature', 'task']), projectPath: path.min(1), featurePath: path.min(1), taskId: label.min(1).optional(),
}).strict().superRefine((value, ctx) => {
    if ((value.kind === 'task') !== (value.taskId !== undefined)) ctx.addIssue({ code: 'custom', message: 'Only task targets require taskId' });
    if (value.kind === 'project' && value.featurePath !== value.projectPath) ctx.addIssue({ code: 'custom', message: 'Project scope must use its project path' });
});
export type GoalAssociationTargetIdentity = z.infer<typeof GoalAssociationTargetIdentitySchema>;
export const GoalAssociationTargetSchema = GoalAssociationTargetIdentitySchema.safeExtend({ title: label, projectTitle: label, featureTitle: label.optional() });
export type GoalAssociationTarget = z.infer<typeof GoalAssociationTargetSchema>;
export const GoalAssociationStateSchema = z.object({
    sessionId: label.min(1), revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1), target: GoalAssociationTargetSchema.nullable(),
    source: z.enum(['manual', 'automatic', 'legacy', 'none']), suppressAutomatic: z.boolean(),
    available: z.boolean().optional(), unavailableReason: label.optional(),
    metadataBinding: GoalBoardBindingSchema.nullable(), updatedAt: z.number().int().nonnegative(),
}).strict();
export type GoalAssociationState = z.infer<typeof GoalAssociationStateSchema>;
export const GoalAssociationCatalogRequestSchema = z.object({ query: z.string().max(2048).optional(), projectPath: path.optional(), featurePath: path.optional(),
    limit: z.number().int().positive().max(100).default(50), cursor: z.string().max(1024).optional() }).strict();
export const GoalAssociationReadRequestSchema = z.object({ sessionId: label.min(1) }).strict();
export const GoalAssociationChangeRequestSchema = z.object({ sessionId: label.min(1), requestId: z.string().min(1).max(128),
    expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 2), target: GoalAssociationTargetIdentitySchema.nullable(), mode: z.enum(['manual', 'automatic']).default('manual') }).strict();
export const GoalAssociationErrorSchema = z.object({ success: z.literal(false), error: label,
    code: z.enum(['CONFLICT', 'REQUEST_REUSED', 'UNAVAILABLE', 'FORBIDDEN']).optional(), association: GoalAssociationStateSchema.optional() });
export const GoalAssociationCatalogResponseSchema = z.union([GoalAssociationErrorSchema, z.object({ success: z.literal(true), items: z.array(GoalAssociationTargetSchema).max(100), revision: label,
    nextCursor: z.string().max(1024).optional(), complete: z.boolean(), warnings: z.array(label).max(50) })]);
export const GoalAssociationReadResponseSchema = z.union([GoalAssociationErrorSchema, z.object({ success: z.literal(true), association: GoalAssociationStateSchema })]);
export const GoalAssociationChangeResponseSchema = z.union([GoalAssociationErrorSchema, z.object({ success: z.literal(true), association: GoalAssociationStateSchema,
    appliedRevision: z.number().int().positive(), replayed: z.boolean() })]);
export type GoalAssociationCatalogResponse = z.infer<typeof GoalAssociationCatalogResponseSchema>;
export type GoalAssociationReadResponse = z.infer<typeof GoalAssociationReadResponseSchema>;
export type GoalAssociationChangeResponse = z.infer<typeof GoalAssociationChangeResponseSchema>;

export const GOAL_TRASH_RETENTION_DAYS = 30;
export const GOAL_TRASH_RETENTION_MS = GOAL_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const GoalManagedKindSchema = z.enum(['project', 'feature', 'task']);
export type GoalManagedKind = z.infer<typeof GoalManagedKindSchema>;

export const GoalManagedCountsSchema = z.object({
    features: z.number().int().nonnegative().optional(),
    tasks: z.number().int().nonnegative().optional(),
});
export type GoalManagedCounts = z.infer<typeof GoalManagedCountsSchema>;

export const GoalArchiveEntrySchema = z.object({
    id: z.string().min(1).max(128),
    kind: GoalManagedKindSchema,
    title: label,
    originalPath: path,
    originalParentPath: path,
    parentTitle: label.optional(),
    archivedAt: z.number().int().nonnegative(),
    restoreBlocked: z.boolean().optional(),
    summary: GoalManagedCountsSchema.optional(),
});
export type GoalArchiveEntry = z.infer<typeof GoalArchiveEntrySchema>;

export const GoalTrashEntrySchema = z.object({
    id: z.string().min(1).max(128),
    kind: GoalManagedKindSchema,
    title: label,
    originalPath: path,
    originalParentPath: path,
    parentTitle: label.optional(),
    trashedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().nonnegative(),
    restoreBlocked: z.boolean().optional(),
    summary: GoalManagedCountsSchema.optional(),
});
export type GoalTrashEntry = z.infer<typeof GoalTrashEntrySchema>;

export const GoalArchiveStateResponseSchema = z.object({
    success: z.literal(true),
    archived: z.array(GoalArchiveEntrySchema).max(500),
    trashed: z.array(GoalTrashEntrySchema).max(500),
});
export type GoalArchiveStateResponse = z.infer<typeof GoalArchiveStateResponseSchema>;

export const GoalManageCreateRequestSchema = z.object({
    kind: GoalManagedKindSchema,
    parentPath: path.optional(),
    title: z.string().trim().min(1).max(120),
    summary: z.string().max(1000).optional(),
    status: z.enum(['pending', 'running', 'review', 'done', 'blocked']).optional(),
}).strict();
export type GoalManageCreateRequest = z.infer<typeof GoalManageCreateRequestSchema>;

export const GoalManageCreateResponseSchema = z.object({
    success: z.literal(true),
    kind: GoalManagedKindSchema,
    path,
    projectPath: path,
    featurePath: path.optional(),
    taskId: label.optional(),
    title: label,
});
export type GoalManageCreateResponse = z.infer<typeof GoalManageCreateResponseSchema>;

export const GoalManageRenameRequestSchema = z.object({
    kind: GoalManagedKindSchema,
    targetPath: path.min(1),
    taskId: label.optional(),
    title: z.string().trim().min(1).max(120),
    summary: z.string().max(1000).optional(),
    status: z.enum(['pending', 'running', 'review', 'done', 'blocked']).optional(),
}).strict();
export type GoalManageRenameRequest = z.infer<typeof GoalManageRenameRequestSchema>;

export const GoalManageRenameResponseSchema = z.object({
    success: z.literal(true),
    path,
    title: label,
});
export type GoalManageRenameResponse = z.infer<typeof GoalManageRenameResponseSchema>;

export const GoalManageMoveRequestSchema = z.object({
    kind: z.enum(['feature', 'task']),
    targetPath: path.min(1),
    taskId: label.optional(),
    destinationParentPath: path.min(1),
}).strict();
export type GoalManageMoveRequest = z.infer<typeof GoalManageMoveRequestSchema>;

export const GoalManageMoveResponseSchema = z.object({
    success: z.literal(true),
    oldPath: path,
    newPath: path,
    projectPath: path,
    featurePath: path,
    taskId: label.optional(),
});
export type GoalManageMoveResponse = z.infer<typeof GoalManageMoveResponseSchema>;

export const GoalManageArchiveRequestSchema = z.object({
    kind: GoalManagedKindSchema,
    targetPath: path.min(1),
    taskId: label.optional(),
}).strict();
export type GoalManageArchiveRequest = z.infer<typeof GoalManageArchiveRequestSchema>;

export const GoalManageArchiveResponseSchema = z.object({
    success: z.literal(true),
    entry: GoalArchiveEntrySchema,
});
export type GoalManageArchiveResponse = z.infer<typeof GoalManageArchiveResponseSchema>;

export const GoalManageTrashRequestSchema = z.object({
    kind: GoalManagedKindSchema.optional(),
    targetPath: path.min(1).optional(),
    taskId: label.optional(),
    archiveId: z.string().min(1).max(128).optional(),
}).strict().refine(
    value => (value.archiveId !== undefined) !== (value.targetPath !== undefined && value.kind !== undefined),
    'Specify either archiveId or (kind + targetPath)',
);
export type GoalManageTrashRequest = z.infer<typeof GoalManageTrashRequestSchema>;

export const GoalManageTrashResponseSchema = z.object({
    success: z.literal(true),
    entry: GoalTrashEntrySchema,
});
export type GoalManageTrashResponse = z.infer<typeof GoalManageTrashResponseSchema>;

export const GoalManageRestoreRequestSchema = z.object({
    source: z.enum(['archive', 'trash']),
    entryId: z.string().min(1).max(128),
}).strict();
export type GoalManageRestoreRequest = z.infer<typeof GoalManageRestoreRequestSchema>;

export const GoalManageRestoreResponseSchema = z.object({
    success: z.literal(true),
    kind: GoalManagedKindSchema,
    restoredPath: path,
    projectPath: path,
    featurePath: path.optional(),
    taskId: label.optional(),
    title: label,
    renamed: z.boolean().optional(),
});
export type GoalManageRestoreResponse = z.infer<typeof GoalManageRestoreResponseSchema>;

export const GoalManagePurgeRequestSchema = z.object({
    entryId: z.string().min(1).max(128),
}).strict();
export type GoalManagePurgeRequest = z.infer<typeof GoalManagePurgeRequestSchema>;

export const GoalManagePurgeResponseSchema = z.object({
    success: z.literal(true),
    entryId: z.string().min(1).max(128),
});
export type GoalManagePurgeResponse = z.infer<typeof GoalManagePurgeResponseSchema>;

export const GoalManageEmptyTrashResponseSchema = z.object({
    success: z.literal(true),
    purgedCount: z.number().int().nonnegative(),
});
export type GoalManageEmptyTrashResponse = z.infer<typeof GoalManageEmptyTrashResponseSchema>;
