import { describe, expect, it } from 'vitest';
import type { AgentLauncher } from './launchAgent';
import { matchAgentForSession } from '@/utils/agentSpaceIdentity';
import { resolveSessionRightPanel } from './agentSpacePanelRouting';

function makeAgent(overrides: Partial<AgentLauncher> = {}): AgentLauncher {
    return {
        id: 'agent-1',
        name: 'Agent',
        glyph: 'A',
        color: '#5e5791',
        machineId: 'm1',
        path: '~/work',
        presets: [{ label: 'Quick review', prompt: 'Review latest changes.' }],
        kind: 'standard',
        spaceType: 'default',
        imageStyleIds: [],
        imageVariantsPerStyle: 1,
        ...overrides,
    };
}

describe('resolveSessionRightPanel', () => {
    it('keeps the capability hub for an unmatched session', () => {
        expect(resolveSessionRightPanel({ spaceAgent: null })).toEqual({ type: 'capability-hub' });
    });

    it('falls back to the capability hub when an Agent space (such as a retired health space) has no presets', () => {
        const legacyHealth = makeAgent({ spaceType: 'health', path: '~/健康打卡', presets: [] });

        expect(resolveSessionRightPanel({ spaceAgent: legacyHealth })).toEqual({ type: 'capability-hub' });
    });

    it('uses the companion panel when an Agent space defines custom presets', () => {
        const agent = makeAgent({ spaceType: 'default' });

        expect(resolveSessionRightPanel({ spaceAgent: agent })).toEqual({ type: 'companion', agent });
    });

    it('routes a tilde Agent with presets after canonical matching finds its absolute session cwd', () => {
        const spaceAgent = matchAgentForSession({
            agents: [makeAgent()],
            agentSpaceId: null,
            machineId: 'm1',
            sessionPath: '/Users/jacky/work',
            homeDir: '/Users/jacky',
        });

        expect(resolveSessionRightPanel({ spaceAgent })).toEqual({ type: 'companion', agent: spaceAgent });
    });
});
