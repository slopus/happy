import { z } from 'zod';

export const CodexModelCatalogRequestSchema = z.object({
    directory: z.string().min(1).max(4096),
    codexSessionGrant: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
}).strict();

export const CodexModelServiceTierSchema = z.object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(256),
    description: z.string().max(4096).nullish(),
});

export const CodexModelOptionSchema = z.object({
    code: z.string().min(1).max(512),
    value: z.string().min(1).max(1024),
    isDefault: z.boolean().optional(),
    description: z.string().max(4096).nullish(),
    supportedEffortLevels: z.array(z.string().min(1).max(64)).max(32).optional(),
    serviceTiers: z.array(CodexModelServiceTierSchema).max(32).optional(),
});

export const CodexModelCatalogSchema = z.object({
    source: z.enum(['codex-native', 'codex-account']),
    observedAt: z.number().finite().positive(),
    profileId: z.string().min(1).max(200).optional(),
    models: z.array(CodexModelOptionSchema).min(1).max(1024),
});

export type CodexModelCatalogRequest = z.infer<typeof CodexModelCatalogRequestSchema>;
export type CodexModelOption = z.infer<typeof CodexModelOptionSchema>;
export type CodexModelCatalog = z.infer<typeof CodexModelCatalogSchema>;
