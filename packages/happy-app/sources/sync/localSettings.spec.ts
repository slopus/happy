import { describe, expect, it } from 'vitest';
import { localSettingsParse } from './localSettings';

function makeAgent(overrides: Record<string, unknown> = {}) {
    return {
        id: 'agent-1',
        name: 'Agent',
        glyph: 'A',
        color: '#5e5791',
        machineId: 'machine-1',
        path: '~/work',
        kind: 'standard',
        imageStyleIds: [],
        imageVariantsPerStyle: 1,
        presets: [],
        ...overrides,
    };
}

describe('localSettingsParse agents migration', () => {
    it('normalizes legacy and retired health spaces to default without losing agents', () => {
        const result = localSettingsParse({
            agents: [
                makeAgent({ id: 'health-path', path: '~/人生辅助系统/健康打卡' }),
                makeAgent({ id: 'health-typed', path: '~/health', spaceType: 'health' }),
                makeAgent({ id: 'work', path: '~/work', spaceType: 'default' }),
            ],
        });

        expect(result.agents.map((agent) => agent.spaceType)).toEqual(['default', 'default', 'default']);
    });

    it('does not mutate the caller input while normalizing legacy agents', () => {
        const legacyAgent = makeAgent({ path: '~/健康打卡' });
        const input = { agents: [legacyAgent] };

        const result = localSettingsParse(input);

        expect(result.agents[0]?.spaceType).toBe('default');
        expect(input.agents[0]).toBe(legacyAgent);
        expect(input.agents[0]).not.toHaveProperty('spaceType');
    });
});
