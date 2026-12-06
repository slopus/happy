import { z } from 'zod';

export const ANTIGRAVITY_MODEL_CATALOG_MAX_AGE_MS = 5 * 60_000;
export const AntigravityModelCatalogRequestSchema = z.object({
    directory: z.string().min(1).max(4096),
    refresh: z.boolean().optional(),
    expectedObservedAt: z.number().finite().positive().optional(),
}).strict().refine(request => request.expectedObservedAt === undefined || request.refresh === true, {
    message: 'An observed snapshot requires a refresh request',
});
const option = z.object({
    code: z.string().min(1).max(512),
    value: z.string().min(1).max(1024),
    description: z.string().max(4096).nullable().optional(),
});
export const AntigravityModelCatalogSchema = z
    .object({
        source: z.literal('antigravity-native'),
        observedAt: z.number().finite().positive(),
        /** Native launch directory; a different directory is an optimistic snapshot. */
        directory: z.string().min(1).max(4096).optional(),
        models: z
            .array(option.extend({ supportedEffortLevels: z.array(z.string().min(1).max(64)).max(32).optional() }))
            .max(1024),
        currentModelCode: z.string().min(1).max(512).optional(),
        thoughtLevels: z.array(option).max(32).optional(),
        currentThoughtLevelCode: z.string().min(1).max(64).optional(),
    })
    .superRefine((catalog, ctx) => {
        if (new Set(catalog.models.map((model) => model.code)).size !== catalog.models.length)
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Duplicate Antigravity model identifier' });
    });
export type AntigravityModelCatalog = z.infer<typeof AntigravityModelCatalogSchema>;
