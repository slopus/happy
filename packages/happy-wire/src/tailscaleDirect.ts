import * as z from 'zod';

export const TAILSCALE_DIRECT_PROTOCOL_VERSION = 1 as const;

export const TAILSCALE_DIRECT_RPC_METHODS = {
    status: 'tailscale-status',
    configure: 'tailscale-configure',
    issueFileGrant: 'tailscale-issue-file-grant',
    listLocalPreviews: 'tailscale-local-preview-list',
    openLocalPreview: 'tailscale-local-preview-open',
    closeLocalPreview: 'tailscale-local-preview-close',
} as const;

export const TailscaleDirectStatusSchema = z.enum([
    'disabled',
    'unavailable',
    'needs-https',
    'starting',
    'ready',
    'error',
]);
export type TailscaleDirectStatus = z.infer<typeof TailscaleDirectStatusSchema>;

export const TailscaleDirectReasonCodeSchema = z.enum([
    'cli-not-found',
    'not-running',
    'no-dns-name',
    'https-cert-disabled',
    'port-conflict',
    'serve-failed',
    'gateway-failed',
]);
export type TailscaleDirectReasonCode = z.infer<typeof TailscaleDirectReasonCodeSchema>;

export const TailscalePeerLinkHintSchema = z.object({
    directPeers: z.number().int().nonnegative(),
    relayPeers: z.number().int().nonnegative(),
    selfRelay: z.string().min(1).optional(),
});
export type TailscalePeerLinkHint = z.infer<typeof TailscalePeerLinkHintSchema>;

export const TailscaleLocalPreviewSchema = z.object({
    id: z.string().min(1),
    targetPort: z.number().int().min(1).max(65535),
    servePort: z.number().int().min(1024).max(65535),
    url: z.string().url(),
    label: z.string().max(120).optional(),
    createdAt: z.number().int().nonnegative(),
});
export type TailscaleLocalPreview = z.infer<typeof TailscaleLocalPreviewSchema>;

export const TailscaleListeningPortSchema = z.object({
    port: z.number().int().min(1).max(65535),
    processName: z.string().min(1).max(120),
    address: z.string().min(1).max(120),
});
export type TailscaleListeningPort = z.infer<typeof TailscaleListeningPortSchema>;

export const TailscaleDirectDaemonSnapshotSchema = z.object({
    version: z.literal(TAILSCALE_DIRECT_PROTOCOL_VERSION),
    enabled: z.boolean(),
    status: TailscaleDirectStatusSchema,
    reasonCode: TailscaleDirectReasonCodeSchema.optional(),
    errorMessage: z.string().max(500).optional(),
    dnsName: z.string().min(1).optional(),
    gatewayOrigin: z.string().url().optional(),
    gatewayPort: z.number().int().min(1024).max(65535).optional(),
    localPort: z.number().int().min(1024).max(65535).optional(),
    certReady: z.boolean().optional(),
    serveManagedByPaws: z.boolean().optional(),
    peerLinkHint: TailscalePeerLinkHintSchema.optional(),
    localPreviews: z.array(TailscaleLocalPreviewSchema).max(16).default([]),
    updatedAt: z.number().int().nonnegative(),
});
export type TailscaleDirectDaemonSnapshot = z.infer<typeof TailscaleDirectDaemonSnapshotSchema>;

export const TailscaleStatusRequestSchema = z.object({
    refresh: z.boolean().optional(),
}).optional();
export type TailscaleStatusRequest = z.infer<typeof TailscaleStatusRequestSchema>;

export const TailscaleStatusResponseSchema = z.object({
    success: z.boolean(),
    snapshot: TailscaleDirectDaemonSnapshotSchema,
    error: z.string().optional(),
});
export type TailscaleStatusResponse = z.infer<typeof TailscaleStatusResponseSchema>;

export const TailscaleConfigureRequestSchema = z.object({
    enabled: z.boolean(),
    preferredPort: z.number().int().min(1024).max(65535).optional(),
});
export type TailscaleConfigureRequest = z.infer<typeof TailscaleConfigureRequestSchema>;

export const TailscaleConfigureResponseSchema = z.object({
    success: z.boolean(),
    snapshot: TailscaleDirectDaemonSnapshotSchema,
    error: z.string().optional(),
});
export type TailscaleConfigureResponse = z.infer<typeof TailscaleConfigureResponseSchema>;

export const TailscaleIssueFileGrantRequestSchema = z.object({
    sessionId: z.string().min(1).optional(),
    path: z.string().min(1),
    workingDirectory: z.string().min(1).optional(),
    scopeRoot: z.string().min(1).optional(),
    download: z.boolean().optional(),
});
export type TailscaleIssueFileGrantRequest = z.infer<typeof TailscaleIssueFileGrantRequestSchema>;

export const TailscaleIssueFileGrantResponseSchema = z.discriminatedUnion('success', [
    z.object({
        success: z.literal(true),
        url: z.string().url(),
        downloadUrl: z.string().url(),
        size: z.number().int().nonnegative(),
        mime: z.string().min(1),
        revision: z.string().min(1),
        filename: z.string().min(1),
        expiresAt: z.number().int().positive(),
    }),
    z.object({
        success: z.literal(false),
        error: z.string().min(1),
        reasonCode: z.enum([
            'disabled',
            'not-ready',
            'invalid-path',
            'not-file',
            'outside-scope',
            'internal',
        ]).optional(),
    }),
]);
export type TailscaleIssueFileGrantResponse = z.infer<typeof TailscaleIssueFileGrantResponseSchema>;

export const TailscaleLocalPreviewListResponseSchema = z.object({
    success: z.boolean(),
    previews: z.array(TailscaleLocalPreviewSchema),
    listeningPorts: z.array(TailscaleListeningPortSchema),
    error: z.string().optional(),
});
export type TailscaleLocalPreviewListResponse = z.infer<typeof TailscaleLocalPreviewListResponseSchema>;

export const TailscaleLocalPreviewOpenRequestSchema = z.object({
    targetPort: z.number().int().min(1).max(65535),
    label: z.string().trim().max(120).optional(),
    preferredServePort: z.number().int().min(1024).max(65535).optional(),
});
export type TailscaleLocalPreviewOpenRequest = z.infer<typeof TailscaleLocalPreviewOpenRequestSchema>;

export const TailscaleLocalPreviewOpenResponseSchema = z.discriminatedUnion('success', [
    z.object({
        success: z.literal(true),
        preview: TailscaleLocalPreviewSchema,
        snapshot: TailscaleDirectDaemonSnapshotSchema,
    }),
    z.object({
        success: z.literal(false),
        error: z.string().min(1),
        reasonCode: z.enum([
            'disabled',
            'not-ready',
            'invalid-port',
            'target-unreachable',
            'limit-reached',
            'port-conflict',
            'serve-failed',
        ]).optional(),
    }),
]);
export type TailscaleLocalPreviewOpenResponse = z.infer<typeof TailscaleLocalPreviewOpenResponseSchema>;

export const TailscaleLocalPreviewCloseRequestSchema = z.object({
    id: z.string().min(1).optional(),
    targetPort: z.number().int().min(1).max(65535).optional(),
    servePort: z.number().int().min(1024).max(65535).optional(),
});
export type TailscaleLocalPreviewCloseRequest = z.infer<typeof TailscaleLocalPreviewCloseRequestSchema>;

export const TailscaleLocalPreviewCloseResponseSchema = z.discriminatedUnion('success', [
    z.object({
        success: z.literal(true),
        closed: z.boolean(),
        snapshot: TailscaleDirectDaemonSnapshotSchema,
    }),
    z.object({
        success: z.literal(false),
        error: z.string().min(1),
    }),
]);
export type TailscaleLocalPreviewCloseResponse = z.infer<typeof TailscaleLocalPreviewCloseResponseSchema>;

export function parseTailscaleDirectDaemonSnapshot(value: unknown): TailscaleDirectDaemonSnapshot | null {
    const parsed = TailscaleDirectDaemonSnapshotSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
}
