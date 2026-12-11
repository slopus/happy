import * as z from 'zod';

export const AgentUsageProviderIdSchema = z.enum(['codex', 'antigravity', 'claude']);
export type AgentUsageProviderId = z.infer<typeof AgentUsageProviderIdSchema>;

export const AgentUsageStatusSchema = z.enum(['ok', 'unauthenticated', 'unavailable', 'error']);
export type AgentUsageStatus = z.infer<typeof AgentUsageStatusSchema>;

export const AgentUsageErrorCodeSchema = z.enum([
    'not-installed',
    'not-signed-in',
    'api-key-mode',
    'rate-limited',
    'forbidden',
    'keychain-locked',
    'keychain-deferred',
    'proxy-error',
    'empty-quota',
    'unsupported-version',
    'network',
    'probe-failed',
    'timeout',
]);
export type AgentUsageErrorCode = z.infer<typeof AgentUsageErrorCodeSchema>;

export const AgentUsageWindowSchema = z.object({
    id: z.string().min(1).max(120),
    label: z.string().max(120).optional(),
    group: z.string().max(120).optional(),
    windowMinutes: z.number().nonnegative(),
    usedPercent: z.number().min(0).max(100),
    resetsAt: z.number().finite().nullable(),
    observedAt: z.number().finite().optional(),
});
export type AgentUsageWindow = z.infer<typeof AgentUsageWindowSchema>;

export const AgentUsageProviderSnapshotSchema = z.object({
    provider: AgentUsageProviderIdSchema,
    status: AgentUsageStatusSchema,
    source: z.enum(['local', 'managed-profile', 'cli', 'oauth']).optional(),
    accountFingerprint: z.string().max(64).nullable().optional(),
    planType: z.string().max(80).nullable().optional(),
    updatedAt: z.number().finite(),
    checkedAt: z.number().finite().optional(),
    windows: z.array(AgentUsageWindowSchema).max(24),
    accountLabel: z.string().max(120).nullable().optional(),
    stale: z.boolean().optional(),
    retryAt: z.number().finite().nullable().optional(),
    errorCode: AgentUsageErrorCodeSchema.nullable().optional(),
    errorMessage: z.string().max(240).nullable().optional(),
});
export type AgentUsageProviderSnapshot = z.infer<typeof AgentUsageProviderSnapshotSchema>;

export const CodexAccountWindowSnapshotSchema = z.object({
    profileId: z.string().min(1).max(120),
    planType: z.string().max(80).nullable().optional(),
    updatedAt: z.number().finite(),
    weeklyObservedAt: z.number().finite().nullable().optional(),
    sessionObservedAt: z.number().finite().nullable().optional(),
    sourceMachineId: z.string().max(256).nullable().optional(),
    windows: z.array(AgentUsageWindowSchema).max(12),
});
export type CodexAccountWindowSnapshot = z.infer<typeof CodexAccountWindowSnapshotSchema>;

export const AgentUsageSnapshotSchema = z.object({
    version: z.literal(1),
    scannedAt: z.number().finite(),
    providers: z.object({
        codex: AgentUsageProviderSnapshotSchema.optional(),
        antigravity: AgentUsageProviderSnapshotSchema.optional(),
        claude: AgentUsageProviderSnapshotSchema.optional(),
    }),
    codexAccountWindows: z.record(z.string(), CodexAccountWindowSnapshotSchema).optional(),
});
export type AgentUsageSnapshot = z.infer<typeof AgentUsageSnapshotSchema>;

export const ALL_AGENT_USAGE_PROVIDERS: readonly AgentUsageProviderId[] = [
    'codex',
    'antigravity',
    'claude',
] as const;

export function clampPercent(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(100, Math.max(0, Math.round(value)));
}

export function normalizePlanLabel(raw: string | null | undefined): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    if (lower === 'pro') return 'Pro';
    if (lower === 'plus') return 'Plus';
    if (lower === 'team') return 'Team';
    if (lower === 'enterprise') return 'Enterprise';
    if (lower === 'free') return 'Free';
    if (lower === 'max') return 'Max';
    const maxMatch = /^max[_ -]?(\d+x)$/i.exec(trimmed);
    if (maxMatch) return `Max ${maxMatch[1].toLowerCase()}`;
    return trimmed.slice(0, 40);
}
