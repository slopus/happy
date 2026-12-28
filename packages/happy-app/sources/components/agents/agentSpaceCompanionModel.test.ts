import { describe, expect, it, vi } from 'vitest';
import type { AgentLauncher } from './launchAgent';

vi.mock('@/text', () => ({
    t: (key: string) => ({
        'agentSpace.companion.panelTitle': 'Daily companion',
        'agentSpace.companion.panelSubtitle': 'Small steps for a steadier rhythm',
    } as Record<string, string>)[key] ?? key,
}));

import { buildAgentSpaceCompanionModel } from './agentSpaceCompanionModel';

function makeAgent(overrides: Partial<AgentLauncher> = {}): AgentLauncher {
    return {
        id: 'agent-1',
        name: 'Agent',
        glyph: 'A',
        color: '#5e5791',
        machineId: 'machine-1',
        path: '~/work',
        presets: [],
        kind: 'standard',
        spaceType: 'default',
        imageStyleIds: [],
        imageVariantsPerStyle: 1,
        ...overrides,
    };
}

describe('buildAgentSpaceCompanionModel', () => {
    it('maps presets to actions without changing prompt text and keeps duplicate-label IDs stable', () => {
        const presets = [
            { label: 'Check in', prompt: 'First prompt, unchanged.' },
            { label: 'Check in', prompt: 'Second prompt, also unchanged.' },
        ];
        const first = buildAgentSpaceCompanionModel(makeAgent({ presets }));
        const second = buildAgentSpaceCompanionModel(makeAgent({ presets }));

        expect(first.tips).toEqual([]);
        expect(first.actions.map(({ id, title, prompt }) => ({ id, title, prompt }))).toEqual([
            { id: 'preset-0', title: 'Check in', prompt: 'First prompt, unchanged.' },
            { id: 'preset-1', title: 'Check in', prompt: 'Second prompt, also unchanged.' },
        ]);
        expect(second.actions.map((action) => action.id)).toEqual(first.actions.map((action) => action.id));
    });

    it('retires built-in health tips and actions even for legacy health-typed spaces', () => {
        const legacyHealth = buildAgentSpaceCompanionModel(makeAgent({
            name: 'Health Check-in',
            path: '~/人生辅助系统/健康打卡',
            spaceType: 'health',
            presets: [{ label: 'Custom prompt', prompt: 'Keep custom prompt.' }],
        }));

        expect(legacyHealth.tips).toEqual([]);
        expect(legacyHealth.actions.map((action) => action.prompt)).toEqual(['Keep custom prompt.']);
    });
});
