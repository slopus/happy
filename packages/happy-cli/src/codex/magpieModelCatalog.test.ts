import { describe, expect, it, vi } from 'vitest';
import { readMagpieModelCatalog } from './magpieModelCatalog';

vi.mock('./codexAppServerClient', () => ({
    resolveCodexAppServerConnection: () => ({ type: 'spawn' }),
    CodexAppServerClient: class {
        async connect() {}
        async disconnect() {}
        async readEffectiveModelConfiguration() {
            return { model_provider: 'magpie', model_catalog_json: 'magpie-models.json',
                model_providers: { magpie: { base_url: 'http://localhost:1234' } } };
        }
        async listModels({ cursor }: { cursor: string | null }) {
            const code = cursor ? 'gpt-6.3-astra' : 'deepseek/DeepSeek-V4.1-Flash';
            return { data: [{ model: code, displayName: code, supportedReasoningEfforts: [], isDefault: !!cursor }],
                nextCursor: cursor ? null : 'second' };
        }
    },
}));

describe('Magpie catalog', () => {
    it('preserves the advertised default through pagination and wire parsing', async () => {
        vi.stubEnv('HAPPY_CODEX_ACCOUNT_PROFILE_ID', '');
        try {
            const catalog = await readMagpieModelCatalog('/project');
            expect(catalog?.models.map(m => [m.code, m.isDefault])).toEqual([
                ['deepseek/DeepSeek-V4.1-Flash', undefined], ['gpt-6.3-astra', true],
            ]);
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
