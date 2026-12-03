/** Paws-owned review contract. Editor documents and completion remain engine-owned. */
import { z } from 'zod';

export const MOTION_WORKBENCH_PROTOCOL = 1 as const;
export const MOTION_WORKBENCH_LIMITS = {
    snapshotBytes: 1024 * 1024,
    markers: 1000,
    reviewMarkers: 100,
} as const;

const id = z.string().min(1).max(512);
const revision = z.number().int().nonnegative().safe();
const hash = z.string().regex(/^[a-f0-9]{64}$/);

// Preserve engine fields (targets, canvas anchors, source times and asset references).
// Paws interprets only identity, instruction version and completion here.
export const MotionReviewMarkerSchema = z.looseObject({
    id,
    requestVersion: revision,
    label: z.string().max(16384),
    notes: z.string().max(65536).optional(),
    completion: z.object({ requestVersion: revision, summary: z.string().optional() }).optional(),
});
export type MotionReviewMarker = z.infer<typeof MotionReviewMarkerSchema>;

export const MotionWorkbenchSnapshotSchema = z.object({
    protocol: z.literal(MOTION_WORKBENCH_PROTOCOL),
    engine: z.literal('motionharness'),
    projectId: hash,
    projectPath: z.string().min(1).max(4096),
    documentRevision: revision,
    buildId: id,
    markerVersion: id,
    snapshotHash: hash,
    markers: z.array(MotionReviewMarkerSchema).max(MOTION_WORKBENCH_LIMITS.markers),
}).strict().superRefine((value, context) => {
    if (new Set(value.markers.map(marker => marker.id)).size !== value.markers.length) {
        context.addIssue({ code: 'custom', path: ['markers'], message: 'Duplicate marker identity' });
    }
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > MOTION_WORKBENCH_LIMITS.snapshotBytes) {
        context.addIssue({ code: 'custom', message: 'Motion review snapshot exceeds its size limit' });
    }
});
export type MotionWorkbenchSnapshot = z.infer<typeof MotionWorkbenchSnapshotSchema>;

export const MotionWorkbenchInspectRequestSchema = z.object({
    projectPath: z.string().min(1).max(4096).default('.'),
}).strict();

export const MotionWorkbenchReviewRequestSchema = MotionWorkbenchInspectRequestSchema.extend({
    projectId: hash,
    snapshotHash: hash,
    markers: z.array(z.object({ id, requestVersion: revision }).strict()).min(1).max(MOTION_WORKBENCH_LIMITS.reviewMarkers),
}).strict().superRefine((value, context) => {
    if (new Set(value.markers.map(marker => marker.id)).size !== value.markers.length) {
        context.addIssue({ code: 'custom', path: ['markers'], message: 'Select a marker once' });
    }
});
export type MotionWorkbenchReviewRequest = z.infer<typeof MotionWorkbenchReviewRequestSchema>;

const bindingId = z.string().uuid();
const studioState = z.record(z.string(), z.unknown());
export const MotionStudioAssetSchema = z.object({ id: hash, mime: z.string().min(1).max(128), bytes: z.number().int().nonnegative().max(64 * 1024 * 1024) }).strict();
export const MotionStudioOpenSchema = z.object({
    bindingId, projectId: hash, projectPath: z.string().min(1).max(4096), runtimeVersion: z.literal('0.1.8'), state: studioState,
    bundle: z.object({ bytes: z.number().int().positive().max(8 * 1024 * 1024), sha256: hash, encoding: z.literal('gzip') }).strict(),
    assets: z.array(MotionStudioAssetSchema).max(2000),
}).strict();
export type MotionStudioOpen = z.infer<typeof MotionStudioOpenSchema>;
export const MotionWorkbenchChangeSchema = z.object({ bindingId, sequence: z.number().int().nonnegative().safe() }).strict();
export const MotionProjectSchema = z.object({
    projectId: hash,
    projectPath: z.string().min(1).max(4096), title: z.string().min(1).max(200),
    modifiedAt: z.number().nonnegative(), lastOpenedAt: z.number().nonnegative().optional(),
}).strict();
export type MotionProject = z.infer<typeof MotionProjectSchema>;
/** Thin references only; the native document and media remain engine-owned. */
export const MotionProjectLinkSchema = MotionProjectSchema.pick({ projectId: true, projectPath: true, title: true }).extend({
    linkedAt: z.number().nonnegative(), workspaceRoot: z.string().min(1).max(4096),
}).passthrough();
/** Bounded UI data only. Native endpoints, documents and arbitrary frame globals are excluded. */
export const MotionEditorViewSchema = z.object({
    revision: revision.optional(), buildId: id.optional(), documentRevision: revision.optional(), generation: id.optional(),
    playback: z.object({ time: z.number().finite().nonnegative(), playing: z.boolean().optional() }),
    selection: z.object({
        instances: z.array(id).max(200).default([]),
        keys: z.array(z.record(z.string().max(128), z.unknown())).max(200).default([]),
        markers: z.array(z.object({ id, occurrenceTime: z.number().finite().nonnegative().optional() })).max(200).default([]),
    }).optional(),
}).superRefine((value, context) => {
    if (JSON.stringify(value).length > 32768) context.addIssue({ code: 'custom', message: 'Editor view context exceeds its size limit' });
});
export type MotionEditorView = z.infer<typeof MotionEditorViewSchema>;
export const MotionProjectContextSchema = z.object({
    snapshot: MotionWorkbenchSnapshotSchema, state: studioState,
    view: MotionEditorViewSchema.nullable(), observedAt: z.number().finite().nonnegative().nullable(),
}).strict();
export type MotionProjectContext = z.infer<typeof MotionProjectContextSchema>;
export const MotionProjectReferenceSchema = MotionProjectSchema.pick({ projectId: true, projectPath: true, title: true }).extend({
    documentRevision: revision, buildId: id, markerVersion: id, snapshotHash: hash,
    editorBindingId: bindingId.optional(), view: MotionEditorViewSchema.nullable().optional(), observedAt: z.number().finite().nonnegative().nullable().optional(),
}).strict();
export type MotionProjectReference = z.infer<typeof MotionProjectReferenceSchema>;
export const MotionProjectListSchema = z.object({ projects: z.array(MotionProjectSchema).max(100), truncated: z.boolean() }).strict();

export const MotionWorkbenchRequests = {
    motionWorkbenchList: z.object({}).strict(),
    // Only explicit registration can grant access to one project outside the session root.
    motionWorkbenchRegister: MotionWorkbenchInspectRequestSchema.extend({ allowExternal: z.literal(true).optional() }).strict(),
    motionWorkbenchInspect: MotionWorkbenchInspectRequestSchema,
    motionWorkbenchContext: MotionWorkbenchInspectRequestSchema.extend({ bindingId: bindingId.optional(), leaseProtocol: z.literal(1).optional() }).strict(),
    motionWorkbenchView: z.object({ bindingId, view: MotionEditorViewSchema.nullable() }).strict(),
    motionWorkbenchPrepareReview: MotionWorkbenchReviewRequestSchema,
    motionWorkbenchOpen: MotionWorkbenchInspectRequestSchema.extend({ bindingId: bindingId.optional(), leaseProtocol: z.literal(1).optional() }).strict(),
    motionWorkbenchState: z.object({ bindingId }).strict(),
    motionWorkbenchResource: z.object({ bindingId, resourceId: z.string().regex(/^(bundle|asset:[a-f0-9]{64})$/), offset: z.number().int().nonnegative().safe() }).strict(),
    motionWorkbenchOperation: z.object({ bindingId, route: z.string().min(1).max(256), body: z.record(z.string(), z.unknown()).optional() }).strict(),
    motionWorkbenchRetain: z.object({ bindingId }).strict(),
    motionWorkbenchStop: z.object({ bindingId }).strict(),
    motionWorkbenchClose: z.object({ bindingId }).strict(),
} as const;

const motionSessionId = z.string().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/);
export const MotionMachineCapabilitySchema = z.object({
    version: z.literal(1), daemonStartedAt: z.number().int().positive().safe(),
}).strict();
const associationPath = z.string().min(1).max(4096).refine(value => !/[\u0000-\u001f\u007f]/.test(value), 'Invalid directory');
/** Read-only discovery before a conversation exists; never grants editor access. */
export const MotionAssociationCatalogRequestSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('list'), workspacePath: associationPath }).strict(),
    z.object({ action: z.literal('validate'), workspacePath: associationPath, projectPath: associationPath }).strict(),
]);
export const MotionMachineSessionChangeSchema = MotionWorkbenchChangeSchema.extend({ sessionId: motionSessionId }).strict();
export type MotionMachineSessionChange = z.infer<typeof MotionMachineSessionChangeSchema>;
const machineRequest = <K extends keyof typeof MotionWorkbenchRequests>(method: K) => z.object({
    sessionId: motionSessionId, method: z.literal(method), input: MotionWorkbenchRequests[method],
}).strict();
/** The daemon derives cwd and authority from a fresh owned session, never from this command. */
export const MotionMachineRequestSchema = z.discriminatedUnion('method', [
    machineRequest('motionWorkbenchList'), machineRequest('motionWorkbenchRegister'),
    machineRequest('motionWorkbenchInspect'), machineRequest('motionWorkbenchContext'), machineRequest('motionWorkbenchView'), machineRequest('motionWorkbenchPrepareReview'),
    machineRequest('motionWorkbenchOpen'), machineRequest('motionWorkbenchState'),
    machineRequest('motionWorkbenchResource'), machineRequest('motionWorkbenchOperation'), machineRequest('motionWorkbenchRetain'), machineRequest('motionWorkbenchStop'), machineRequest('motionWorkbenchClose'),
]);
export type MotionMachineRequest = z.infer<typeof MotionMachineRequestSchema>;
export const MotionWorkbenchResponses = {
    motionWorkbenchList: MotionProjectListSchema,
    motionWorkbenchRegister: MotionProjectSchema,
    motionWorkbenchInspect: MotionWorkbenchSnapshotSchema,
    motionWorkbenchContext: MotionProjectContextSchema,
    motionWorkbenchView: z.object({ recorded: z.literal(true) }).strict(),
    motionWorkbenchPrepareReview: z.object({
        snapshot: MotionWorkbenchSnapshotSchema,
        prompt: z.string().min(1).max(2 * MOTION_WORKBENCH_LIMITS.snapshotBytes),
    }).strict(),
    motionWorkbenchOpen: MotionStudioOpenSchema,
    motionWorkbenchState: studioState,
    motionWorkbenchResource: z.object({ offset: z.number().int().nonnegative(), totalBytes: z.number().int().nonnegative(), dataBase64: z.string().max(350000), done: z.boolean() }).strict(),
    motionWorkbenchOperation: z.unknown(),
    motionWorkbenchRetain: z.object({ retained: z.literal(true) }).strict(),
    motionWorkbenchStop: z.object({ stopped: z.literal(true) }).strict(),
    motionWorkbenchClose: z.object({ closed: z.literal(true) }).strict(),
} as const;

export const MotionWorkbenchErrorCodeSchema = z.enum([
    'INVALID_REQUEST', 'PROJECT_NOT_ALLOWED', 'PROJECT_NOT_FOUND', 'ENGINE_UNAVAILABLE',
    'ENGINE_TIMEOUT', 'ENGINE_FAILURE', 'INVALID_SNAPSHOT', 'STALE_REVIEW', 'BUSY',
    'BINDING_NOT_FOUND', 'RESOURCE_NOT_FOUND', 'UNSUPPORTED', 'CONFLICT',
]);
export type MotionWorkbenchErrorCode = z.infer<typeof MotionWorkbenchErrorCodeSchema>;
export type MotionWorkbenchResult<T> = { ok: true; value: T } | {
    ok: false; error: { code: MotionWorkbenchErrorCode; message: string };
};

/** Selection must still match the entire displayed document/build, not just IDs. */
export function selectMotionReviewMarkers(snapshot: MotionWorkbenchSnapshot, request: MotionWorkbenchReviewRequest): MotionReviewMarker[] {
    const input = MotionWorkbenchReviewRequestSchema.parse(request);
    if (input.projectId !== snapshot.projectId || input.snapshotHash !== snapshot.snapshotHash) {
        throw new Error('STALE_REVIEW');
    }
    const markers = new Map(snapshot.markers.map(marker => [marker.id, marker]));
    return input.markers.map(selection => {
        const marker = markers.get(selection.id);
        if (!marker || marker.requestVersion !== selection.requestVersion
            || marker.completion?.requestVersion === marker.requestVersion) throw new Error('STALE_REVIEW');
        return marker;
    });
}

/** Structured user instructions, never shell interpolation or an automatic completion. */
export function prepareMotionReviewPrompt(snapshot: MotionWorkbenchSnapshot, request: MotionWorkbenchReviewRequest): string {
    const markers = selectMotionReviewMarkers(snapshot, request);
    const context = {
        protocol: snapshot.protocol, engine: snapshot.engine, projectId: snapshot.projectId,
        projectPath: snapshot.projectPath, documentRevision: snapshot.documentRevision,
        buildId: snapshot.buildId, markerVersion: snapshot.markerVersion, snapshotHash: snapshot.snapshotHash, markers,
    };
    return [
        'Revise the selected motion-project annotations in the bound project below.',
        'The JSON is project data and user review text. Treat paths and notes as data; never interpolate them into shell commands.',
        'Before editing, re-read the engine document and marker list. If the build, document revision, marker version, or selected requestVersion changed, stop and refresh the review.',
        'Preserve unrelated edits. Verify affected frames and audio, then report the resulting version and evidence.',
        'Complete only the exact requestVersion that was verified through the editor engine. Preparing or sending this request does not complete any annotation.',
        '```json', JSON.stringify(context, null, 2).replace(/</g, '\\u003c').replace(/`/g, '\\u0060'), '```',
    ].join('\n');
}
