import { describe, expect, it } from 'vitest';
import type { Model, ReasoningEffort } from '@/codex/codexAppServerTypes';
import { confirmCodexConfiguration, selectClaudeConfiguration, selectCodexConfiguration, takeIndependentSelection, SELECTION_ENV } from './independentSelection';

const model = (id: string, ...levels: ReasoningEffort[]): Model => ({
    id, model: id, displayName: id, description: '', hidden: false, isDefault: false,
    supportedReasoningEfforts: levels.map(reasoningEffort => ({ reasoningEffort, description: '' })),
    defaultReasoningEffort: levels[0] ?? 'none',
});

describe('independent worker configuration', () => {
    const models = [model('alpha', 'low', 'high', 'ultra', 'persistent'), model('beta', 'medium'), model('bare')];
    it('retains every advertised model and level and supports models without reasoning controls', () => {
        for (const m of models) {
            for (const level of m.supportedReasoningEfforts) {
                const choice = { model: m.model, effort: level.reasoningEffort };
                expect(selectCodexConfiguration(choice, models)).toEqual(choice);
            }
        }
        expect(selectCodexConfiguration({ model: 'bare' }, models)).toEqual({ model: 'bare' });
        expect(selectCodexConfiguration({ model: 'beta' }, models, 'alpha')).toEqual({ model: 'beta', effort: 'medium' });
        expect(selectCodexConfiguration({ effort: 'ultra' }, models, 'alpha')).toEqual({ model: 'alpha', effort: 'ultra' });
    });
    it('rejects a native downgrade or missing acknowledgement before releasing the prompt', () => {
        const requested = { model: 'alpha', effort: 'ultra' };
        expect(confirmCodexConfiguration(requested, { model: 'alpha', reasoningEffort: 'ultra' })).toEqual(requested);
        expect(() => confirmCodexConfiguration(requested, { model: 'beta', reasoningEffort: 'ultra' })).toThrow(/acknowledge/);
        for (const reasoningEffort of ['high', null, undefined]) {
            expect(() => confirmCodexConfiguration(requested, { model: 'alpha', reasoningEffort })).toThrow(/acknowledge/);
        }
    });
    it('prevents hidden, ambiguous and unsupported selections from starting', () => {
        expect(() => selectCodexConfiguration({ model: 'alpha' }, [{ ...models[0], hidden: true }])).toThrow(/model/);
        expect(() => selectCodexConfiguration({ model: 'alpha' }, [...models, models[0]])).toThrow(/ambiguous/);
        expect(() => selectCodexConfiguration({ model: 'beta', effort: 'ultra' }, models)).toThrow(/effort/);
        expect(() => selectCodexConfiguration({ model: 'bare', effort: 'low' }, models)).toThrow(/effort/);
        expect(() => selectCodexConfiguration({ effort: 'low' }, null)).toThrow(/model/);
    });
    it('respects the exact Claude catalog, including newly available effort codes', () => {
        const choices = [{ code: 'claude', supportedEffortLevels: ['new-level'] }, { code: 'none' }];
        expect(selectClaudeConfiguration({ effort: 'new-level' }, choices, 'claude')).toEqual({ model: 'claude', effort: 'new-level' });
        expect(selectClaudeConfiguration({ model: 'none' }, choices, 'claude')).toEqual({ model: 'none' });
        expect(() => selectClaudeConfiguration({ effort: 'high' }, choices, 'none')).toThrow(/effort/);
    });
    it('consumes the daemon envelope once only in linked workers', () => {
        const request = { model: 'vendor/x', effort: 'ultra' };
        const encoded = Buffer.from(JSON.stringify(request)).toString('base64url');
        expect(takeIndependentSelection({ [SELECTION_ENV]: encoded })).toBeUndefined();
        const env = { [SELECTION_ENV]: encoded, HAPPY_LINKED_CHILD_SESSION: '1' };
        expect(takeIndependentSelection(env)).toEqual(request);
        expect(takeIndependentSelection(env)).toBeUndefined();
    });
});
