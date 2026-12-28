import { describe, expect, it } from 'vitest';
import { buildAgentForSave, validateAgentSave } from './agentEditorModel';
import type { AgentLauncher } from './launchAgent';

function makeAgent(overrides: Partial<AgentLauncher> = {}): AgentLauncher {
    return {
        id: 'agent-1',
        name: 'Agent',
        glyph: 'A',
        color: '#5e5791',
        machineId: 'machine-1',
        path: '~/work',
        kind: 'standard',
        spaceType: 'default',
        imageStyleIds: [],
        imageVariantsPerStyle: 1,
        presets: [],
        ...overrides,
    };
}

describe('buildAgentForSave', () => {
    it('always saves spaces with default spaceType after retiring health check-in', () => {
        const existingHealth = makeAgent({ spaceType: 'health', path: '~/健康打卡' });
        const newHealthPath = makeAgent({ path: '~/健康打卡' });
        const workAgent = makeAgent({ id: 'agent-2', path: '~/work' });

        expect(buildAgentForSave({ existing: existingHealth, agent: existingHealth }).spaceType).toBe('default');
        expect(buildAgentForSave({ existing: null, agent: newHealthPath }).spaceType).toBe('default');
        expect(buildAgentForSave({ existing: null, agent: workAgent }).spaceType).toBe('default');
    });
});

describe('validateAgentSave', () => {
    it('rejects a duplicate canonical machine and path on save', () => {
        const result = validateAgentSave({
            agents: [makeAgent({ id: 'existing', machineId: 'm1', path: '~/work' })],
            editingId: null,
            machineId: 'm1',
            path: '/Users/jacky/work/',
            homeDir: '/Users/jacky',
        });

        expect(result).toEqual({ ok: false, reason: 'duplicate-path' });
    });

    it('excludes the Agent currently being edited from duplicate detection', () => {
        const result = validateAgentSave({
            agents: [makeAgent({ id: 'editing', machineId: 'm1', path: '~/work' })],
            editingId: 'editing',
            machineId: 'm1',
            path: '/Users/jacky/work/',
            homeDir: '/Users/jacky',
        });

        expect(result).toEqual({ ok: true });
    });
});
