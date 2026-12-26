import { Usage } from '../api/types';

/**
 * Pricing in USD per million tokens, keyed by Claude wire ID.
 */
const RATES = {
    // --- Claude 5 and Fable 5.1 (#1909) ---
    'claude-opus-5-5': {
        input: 4.0,
        output: 20.0,
        cache_write: 5.0,
        cache_read: 0.40
    },
    'claude-opus-5': {
        input: 5.0,
        output: 25.0,
        cache_write: 6.25,
        cache_read: 0.50
    },
    'claude-sonnet-5-5': {
        input: 2.0,
        output: 10.0,
        cache_write: 2.50,
        cache_read: 0.20
    },
    'claude-sonnet-5': {
        input: 2.0,
        output: 10.0,
        cache_write: 2.50,
        cache_read: 0.20
    },
    // Prompts up to 100K tokens. Above that the whole call is billed at 5x
    // (0.50 / 2.50 / 0.625 / 0.05), which this flat table cannot express.
    // Source: https://platform.claude.com/docs/en/about-claude/pricing
    'claude-haiku-5-5': {
        input: 0.10,
        output: 0.50,
        cache_write: 0.125,
        cache_read: 0.01
    },
    'claude-fable-5-1': {
        input: 10.0,
        output: 50.0,
        cache_write: 12.50,
        cache_read: 1.0
    },

    // --- Claude 4 ---
    'claude-opus-4-5': {
        input: 5.0,
        output: 25.0,
        cache_write: 6.25,
        cache_read: 0.50
    },
    'claude-opus-4-1': {
        input: 15.0,
        output: 75.0,
        cache_write: 18.75,
        cache_read: 1.50
    },
    'claude-opus-4': {
        input: 15.0,
        output: 75.0,
        cache_write: 18.75,
        cache_read: 1.50
    },
    'claude-sonnet-4-5': {
        input: 3.0,
        output: 15.0,
        cache_write: 3.75,
        cache_read: 0.30
    },
    'claude-sonnet-4': {
        input: 3.0,
        output: 15.0,
        cache_write: 3.75,
        cache_read: 0.30
    },
    'claude-haiku-4-5': {
        input: 1.0,
        output: 5.0,
        cache_write: 1.25,
        cache_read: 0.10
    },

    // --- Legacy / Claude 3 ---
    'claude-3-opus-20240229': {
        input: 15.0,
        output: 75.0,
        cache_write: 18.75,
        cache_read: 1.5
    },
    'claude-3-sonnet-20240229': {
        input: 3.0,
        output: 15.0,
        cache_write: 3.75,
        cache_read: 0.3
    },
    'claude-3-5-sonnet-20240620': {
        input: 3.0,
        output: 15.0,
        cache_write: 3.75,
        cache_read: 0.3
    },
    // New Sonnet 3.5 updated model
    'claude-3-5-sonnet-20241022': {
        input: 3.0,
        output: 15.0,
        cache_write: 3.75,
        cache_read: 0.3
    },
    'claude-3-haiku-20240307': {
        input: 0.25,
        output: 1.25,
        cache_write: 0.3125,
        cache_read: 0.025
    },
    'claude-3-5-haiku-20241022': {
        input: 0.8,
        output: 4.0,
        cache_write: 1.0,  // Approx based on 1.25x rule usually or custom
        cache_read: 0.08
    }
} as const;

export const PRICING = {
    ...RATES,
    'claude-opus-4-0': RATES['claude-opus-4'],
    'claude-sonnet-4-0': RATES['claude-sonnet-4'],

    // Keep the original Claude 4 keys as aliases for existing callers.
    'claude-4.5-opus': RATES['claude-opus-4-5'],
    'claude-4.1-opus': RATES['claude-opus-4-1'],
    'claude-4-opus': RATES['claude-opus-4'],
    'claude-4.5-sonnet': RATES['claude-sonnet-4-5'],
    'claude-4-sonnet': RATES['claude-sonnet-4'],
    'claude-4.5-haiku': RATES['claude-haiku-4-5'],
} as const;

export type ModelId = keyof typeof PRICING;

// Default to Sonnet 3.5 if unknown
const DEFAULT_MODEL = 'claude-3-5-sonnet-20241022';

function isModelId(id: string): id is ModelId {
    return Object.hasOwn(PRICING, id);
}

function resolveModelId(modelId?: string): ModelId {
    if (typeof modelId !== 'string') return DEFAULT_MODEL;

    const id = modelId.trim().toLowerCase()
        .replace(/^(?:[\w.-]+\/)+/, '')             // Provider path, e.g. anthropic/
        .replace(/^(?:[\w-]+\.)?anthropic[.:]/, '') // Bedrock, e.g. us.anthropic.
        .replace(/\[\d+[km]\]$/, '')                // Context window, e.g. [1m]
        .replace(/-v\d+:\d+$/, '')                  // Bedrock revision, e.g. -v1:0
        .replace(/@(\d{8})$/, '-$1');               // Vertex release date

    // Claude 3 keys include their release date. Prefer them before stripping it.
    if (isModelId(id)) return id;
    const base = id.replace(/-\d{8}$/, '').replace(/-(\d+)\.(\d+)$/, '-$1-$2');
    return isModelId(base) ? base : DEFAULT_MODEL;
}

/**
 * Calculate cost for usage
 * @param usage - Usage stats
 * @param modelId - Model ID (optional, defaults to Sonnet 3.5)
 */
export function calculateCost(usage: Usage, modelId?: string): { total: number, input: number, output: number } {
    const pricing = PRICING[resolveModelId(modelId)];

    const inputCost = (usage.input_tokens / 1_000_000) * pricing.input;
    const outputCost = (usage.output_tokens / 1_000_000) * pricing.output;

    // Cache costs
    const cacheWriteCost = ((usage.cache_creation_input_tokens || 0) / 1_000_000) * pricing.cache_write;
    const cacheReadCost = ((usage.cache_read_input_tokens || 0) / 1_000_000) * pricing.cache_read;

    const totalInputCost = inputCost + cacheWriteCost + cacheReadCost;

    return {
        total: totalInputCost + outputCost,
        input: totalInputCost,
        output: outputCost
    };
}
