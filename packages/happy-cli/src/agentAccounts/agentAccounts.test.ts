import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    publishAgentAccounts,
    readAgentAccounts,
    resolveAgentAccount,
    takeAccountFlag,
    writeAgentAccounts,
    type AgentAccountRegistry,
} from './agentAccounts';

const registry: AgentAccountRegistry = {
    version: 1,
    defaultLabels: { claude: 'Personal' },
    accounts: [
        { agent: 'claude', id: 'work', label: 'Work', env: { CLAUDE_CONFIG_DIR: '~/.claude-work' } },
        { agent: 'codex', id: 'team', label: 'Team', env: { OPENAI_API_KEY: '${TEAM_OPENAI_KEY}' } },
    ],
};

describe('agent accounts registry', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'happy-accounts-')); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

    it('reads a missing file as no accounts', () => {
        expect(readAgentAccounts(join(dir, 'none.json'))).toEqual({ version: 1, accounts: [] });
    });

    it('round-trips through a file only the user can read', () => {
        const file = join(dir, 'agent-accounts.json');
        writeAgentAccounts(registry, file);
        expect(readAgentAccounts(file)).toEqual(registry);
        expect(statSync(file).mode & 0o077).toBe(0);
    });

    it('refuses a file that does not match the format', () => {
        const file = join(dir, 'agent-accounts.json');
        writeFileSync(file, JSON.stringify({ version: 1, accounts: [{ agent: 'gemini', id: 'x', label: 'X', env: {} }] }));
        expect(() => readAgentAccounts(file)).toThrow('not a valid agent accounts file');
        expect(readFileSync(file, 'utf8')).toContain('gemini');
    });
});

describe('publishAgentAccounts', () => {
    it('lists only agents with a choice, default first, without their variables', () => {
        expect(publishAgentAccounts(registry)).toEqual({
            claude: [{ id: 'default', label: 'Personal' }, { id: 'work', label: 'Work' }],
            codex: [{ id: 'default', label: 'Default' }, { id: 'team', label: 'Team' }],
        });
    });

    it('publishes nothing when there are no extra accounts', () => {
        expect(publishAgentAccounts({ version: 1, accounts: [] })).toBeUndefined();
    });
});

describe('resolveAgentAccount', () => {
    const env = { HOME: '/home/me', TEAM_OPENAI_KEY: 'k-123' };

    it('expands ~ against the machine HOME and ${VAR} against its environment', () => {
        expect(resolveAgentAccount('claude', 'work', registry, env)).toEqual({
            id: 'work', label: 'Work', env: { CLAUDE_CONFIG_DIR: '/home/me/.claude-work' },
        });
        expect(resolveAgentAccount('codex', 'team', registry, env).env).toEqual({ OPENAI_API_KEY: 'k-123' });
    });

    it('resolves default to no variables', () => {
        expect(resolveAgentAccount('claude', 'default', registry, env)).toEqual({ id: 'default', label: 'Personal', env: {} });
    });

    it('does not lend one agent another agent\'s account', () => {
        expect(() => resolveAgentAccount('codex', 'work', registry, env)).toThrow('No codex account "work"');
    });
});

describe('takeAccountFlag', () => {
    it('removes the flag and its value from the arguments', () => {
        const args = ['codex', '--resume', 't1', '--account', 'work', '--started-by', 'daemon'];
        expect(takeAccountFlag(args)).toBeUndefined();
        expect(args).toEqual(['codex', '--resume', 't1', '--started-by', 'daemon']);
    });

    it('reports a missing or malformed id', () => {
        expect(takeAccountFlag(['--account'])).toContain('got nothing');
        expect(takeAccountFlag(['--account', 'Work Account'])).toContain('"Work Account"');
    });
});
