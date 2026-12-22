import { expect, it } from 'vitest';
import { CodexModelCatalogRequestSchema, CodexModelCatalogSchema } from './codexModelCatalog';

it('accepts new codex models and effort levels while stripping unrelated fields', () => {
    expect(CodexModelCatalogSchema.parse({
        source: 'codex-account',
        observedAt: 1,
        profileId: 'profile-1',
        secret: 'strip-me',
        models: [
            {
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3-Astra',
                isDefault: true,
                description: 'Latest frontier model',
                supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
                serviceTiers: [{ id: 'priority', name: 'Fast', description: 'Priority tier', extra: 1 }],
                internal: true,
            },
        ],
    })).toEqual({
        source: 'codex-account',
        observedAt: 1,
        profileId: 'profile-1',
        models: [
            {
                code: 'gpt-6.3-astra',
                value: 'GPT-6.3-Astra',
                isDefault: true,
                description: 'Latest frontier model',
                supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
                serviceTiers: [{ id: 'priority', name: 'Fast', description: 'Priority tier' }],
            },
        ],
    });
});

it('validates requests strictly and rejects malformed grants or empty catalogs', () => {
    expect(CodexModelCatalogRequestSchema.parse({ directory: '/work' })).toEqual({ directory: '/work' });
    expect(CodexModelCatalogRequestSchema.parse({ directory: '/work', codexSessionGrant: 'a'.repeat(43) }))
        .toEqual({ directory: '/work', codexSessionGrant: 'a'.repeat(43) });
    expect(() => CodexModelCatalogRequestSchema.parse({ directory: '/work', codexSessionGrant: 'short' })).toThrow();
    expect(() => CodexModelCatalogRequestSchema.parse({ directory: '/work', env: { OPENAI_API_KEY: 'x' } })).toThrow();
    expect(() => CodexModelCatalogSchema.parse({ source: 'codex-native', observedAt: 1, models: [] })).toThrow();
});
