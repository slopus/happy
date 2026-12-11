export interface UsageDataPoint {
    timestamp: number;
    tokens: Record<string, number>;
    cost: Record<string, number>;
    reportCount: number;
}

/**
 * Known breakdown keys emitted by CLI `usage-report` alongside `total`.
 * These describe token/cost categories, NOT AI model identifiers.
 */
const AGGREGATE_BREAKDOWN_KEYS = new Set([
    'total',
    'input',
    'output',
    'cache_creation',
    'cache_read',
    'cached_input',
    'reasoning_output',
]);

/**
 * Extracts a single non-double-counted total from a server usage bucket.
 * Server `usage-report` payloads store both `total` and component breakdowns
 * (`input`, `output`, `cache_creation`, `cache_read`). Summing all keys would
 * count every token and dollar twice; prefer `total` when present.
 */
export function getUsageBucketTotal(record: Record<string, number> | undefined | null): number {
    if (!record || typeof record !== 'object') return 0;
    if (typeof record.total === 'number' && Number.isFinite(record.total)) {
        return record.total;
    }
    let sum = 0;
    for (const [key, value] of Object.entries(record)) {
        if (key === 'total') continue;
        if (typeof value === 'number' && Number.isFinite(value)) {
            sum += value;
        }
    }
    return sum;
}

/**
 * Extracts genuine per-model entries from a usage bucket, excluding
 * aggregate breakdown field names (`total`, `input`, `output`, `cache_*`).
 */
export function extractModelBreakdown(record: Record<string, number> | undefined | null): Record<string, number> {
    const models: Record<string, number> = {};
    if (!record || typeof record !== 'object') return models;
    for (const [key, value] of Object.entries(record)) {
        if (AGGREGATE_BREAKDOWN_KEYS.has(key)) continue;
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
            models[key] = value;
        }
    }
    return models;
}

/**
 * Calculate total tokens and cost from usage data without double-counting
 * `total` alongside breakdown components (`input`, `output`, `cache_*`).
 */
export function calculateTotals(usage: UsageDataPoint[]): {
    totalTokens: number;
    totalCost: number;
    tokensByModel: Record<string, number>;
    costByModel: Record<string, number>;
} {
    const result = {
        totalTokens: 0,
        totalCost: 0,
        tokensByModel: {} as Record<string, number>,
        costByModel: {} as Record<string, number>,
    };

    for (const dataPoint of usage) {
        result.totalTokens += getUsageBucketTotal(dataPoint.tokens);
        result.totalCost += getUsageBucketTotal(dataPoint.cost);

        for (const [model, tokens] of Object.entries(extractModelBreakdown(dataPoint.tokens))) {
            result.tokensByModel[model] = (result.tokensByModel[model] || 0) + tokens;
        }

        for (const [model, cost] of Object.entries(extractModelBreakdown(dataPoint.cost))) {
            result.costByModel[model] = (result.costByModel[model] || 0) + cost;
        }
    }

    return result;
}
