import { describe, expect, it } from 'vitest';
import { CodexModelCatalogSchema } from '@slopus/happy-wire';
import type { Session } from '@/sync/storageTypes';
import { buildCodexCatalogMetadata, getLatestSessionModelMetadata } from './newSessionModelMetadata';
import { supportsCodexFast } from './codexFast';

function session(args: {
    id: string;
    machineId?: string;
    flavor?: string | null;
    activeAt: number;
    models?: Array<{ code: string; value: string; description?: string | null }>;
    codexAccountProfileId?: string;
}): Session {
    return {
        id: args.id,
        seq: 1,
        createdAt: args.activeAt,
        updatedAt: args.activeAt,
        active: false,
        activeAt: args.activeAt,
        metadata: {
            path: '/repo',
            host: 'machine',
            machineId: args.machineId,
            flavor: args.flavor,
            models: args.models,
            codexAccountProfileId: args.codexAccountProfileId,
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 0,
        thinking: false,
        thinkingAt: 0,
        presence: args.activeAt,
    };
}

describe('getLatestSessionModelMetadata', () => {
    it('does not borrow historical Claude catalogs from another project or login', () => {
        expect(getLatestSessionModelMetadata({ sessions: [session({ id: 'old', machineId: 'mac', flavor: 'claude', activeAt: 1,
            models: [{ code: 'private/other-account', value: 'Other connection' }] })], selectedMachineId: 'mac', agent: 'claude' })).toBeNull();
    });
    it('uses catalog observation instead of conversation activity', () => {
        const old = session({ id: 'old', machineId: 'mac', flavor: 'codex', activeAt: 1,
            models: [{ code: 'gpt-6.1-sol', value: 'Sol 6.1' }] });
        const fresh = session({ id: 'fresh', machineId: 'mac', flavor: 'codex', activeAt: 2,
            models: [{ code: 'gpt-6.2-sol', value: 'Sol 6.2' }] });
        fresh.metadata!.modelsUpdatedAt = 3;
        expect(getLatestSessionModelMetadata({
            sessions: [{ ...old, activeAt: 10 }, fresh], selectedMachineId: 'mac', agent: 'codex', codexAccountProfileId: null,
        })).toBe(fresh.metadata);
    });

    it('returns the newest model metadata for the selected machine and agent', () => {
        const latest = getLatestSessionModelMetadata({
            sessions: [
                'loading',
                session({
                    id: 'old-codex',
                    machineId: 'mac',
                    flavor: 'codex',
                    activeAt: 10,
                    models: [{ code: 'gpt-old', value: 'gpt-old' }],
                }),
                session({
                    id: 'new-claude',
                    machineId: 'mac',
                    flavor: 'claude',
                    activeAt: 40,
                    models: [{ code: 'claude-new', value: 'claude-new' }],
                }),
                session({
                    id: 'other-machine-codex',
                    machineId: 'linux',
                    flavor: 'codex',
                    activeAt: 50,
                    models: [{ code: 'gpt-linux', value: 'gpt-linux' }],
                }),
                session({
                    id: 'new-codex',
                    machineId: 'mac',
                    flavor: 'codex',
                    activeAt: 30,
                    models: [{ code: 'gpt-5.6-sol', value: 'gpt-5.6-sol' }],
                }),
            ],
            selectedMachineId: 'mac',
            agent: 'codex',
            codexAccountProfileId: null,
        });

        expect(latest?.models?.map((model) => model.code)).toEqual(['gpt-5.6-sol']);
    });

    it('ignores sessions without model metadata', () => {
        expect(getLatestSessionModelMetadata({
            sessions: [
                session({ id: 'empty', machineId: 'mac', flavor: 'codex', activeAt: 20 }),
            ],
            selectedMachineId: 'mac',
            agent: 'codex',
        })).toBeNull();
    });

    it('does not borrow a newer Magpie catalog for a bound ChatGPT account', () => {
        const latest = getLatestSessionModelMetadata({
            sessions: [
                session({ id: 'account', machineId: 'mac', flavor: 'codex', activeAt: 10,
                    codexAccountProfileId: 'account-a', models: [{ code: 'gpt-6.1-sol', value: 'Sol' }] }),
                session({ id: 'native', machineId: 'mac', flavor: 'codex', activeAt: 20,
                    models: [{ code: 'deepseek/DeepSeek-V4.1-Flash', value: 'DeepSeek' }] }),
                session({ id: 'other-account', machineId: 'mac', flavor: 'codex', activeAt: 30,
                    codexAccountProfileId: 'account-b', models: [{ code: 'gpt-other', value: 'Other' }] }),
            ],
            selectedMachineId: 'mac', agent: 'codex', codexAccountProfileId: 'account-a',
        });
        expect(latest?.models?.map(model => model.code)).toEqual(['gpt-6.1-sol']);
    });

    it('keeps native Magpie catalogs separate from bound account catalogs', () => {
        const latest = getLatestSessionModelMetadata({
            sessions: [
                session({ id: 'native', machineId: 'mac', flavor: 'codex', activeAt: 10,
                    models: [{ code: 'group/daily-auto', value: 'Daily' }] }),
                session({ id: 'account', machineId: 'mac', flavor: 'codex', activeAt: 20,
                    codexAccountProfileId: 'account-a', models: [{ code: 'gpt-6.1-sol', value: 'Sol' }] }),
            ],
            selectedMachineId: 'mac', agent: 'codex', codexAccountProfileId: null,
        });
        expect(latest?.models?.map(model => model.code)).toEqual(['group/daily-auto']);
    });

    it('waits for a known machine connection instead of borrowing any Codex catalog', () => {
        const sessions = [session({ id: 'native', machineId: 'mac', flavor: 'codex', activeAt: 10,
            models: [{ code: 'group/daily-auto', value: 'Daily' }] })];
        expect(getLatestSessionModelMetadata({ sessions, selectedMachineId: 'mac', agent: 'codex' })).toBeNull();
        expect(getLatestSessionModelMetadata({ sessions, selectedMachineId: null, agent: 'codex', codexAccountProfileId: null })).toBeNull();
        expect(getLatestSessionModelMetadata({ sessions, selectedMachineId: 'mac', agent: 'codex', codexAccountProfileId: 'new-account' })).toBeNull();
    });

    it('never leaks codexMagpieConnection gateway models into native Codex catalogs (V2R1-P2-2)', () => {
        const native = session({
            id: 'native',
            machineId: 'mac',
            flavor: 'codex',
            activeAt: 10,
            models: [{ code: 'gpt-6.1-sol', value: 'Sol' }],
        });
        const magpie = session({
            id: 'magpie',
            machineId: 'mac',
            flavor: 'codex',
            activeAt: 50,
            models: [{ code: 'magpie-only/gateway-model', value: 'Gateway' }],
        });
        magpie.metadata!.codexMagpieConnection = true;

        const latest = getLatestSessionModelMetadata({
            sessions: [native, magpie],
            selectedMachineId: 'mac',
            agent: 'codex',
            codexAccountProfileId: null,
        });
        expect(latest?.models?.map(model => model.code)).toEqual(['gpt-6.1-sol']);
    });
});

it('requires an identified machine before borrowing Antigravity history', () => {
    const sessions = [session({ id: 'old', machineId: 'mac', flavor: 'antigravity', activeAt: 1,
        models: [{ code: 'neon', value: 'Neon' }] })];
    expect(getLatestSessionModelMetadata({ sessions, selectedMachineId: null, agent: 'antigravity' })).toBeNull();
});

describe('buildCodexCatalogMetadata', () => {
    it('preserves live serviceTiers across wire parsing and lets empty live serviceTiers override stale history', () => {
        const parsed = CodexModelCatalogSchema.parse({
            source: 'codex-account',
            observedAt: 1700000001000,
            profileId: 'prof-1',
            models: [
                {
                    code: 'gpt-6.3-astra',
                    value: 'GPT-6.3 Astra',
                    isDefault: true,
                    supportedEffortLevels: ['low', 'high'],
                    serviceTiers: [{ id: 'priority', name: 'Fast' }],
                },
                {
                    code: 'gpt-6.2-sol',
                    value: 'GPT-6.2 Sol',
                    serviceTiers: [],
                },
            ],
        });
        const fallback = {
            host: 'mac',
            path: '/repo',
            flavor: 'codex',
            models: [
                { code: 'gpt-6.2-sol', value: 'GPT-6.2 Sol', serviceTiers: [{ id: 'priority', name: 'Fast' }] },
                { code: 'stale-removed', value: 'Stale', serviceTiers: [{ id: 'priority', name: 'Fast' }] },
            ],
        };
        const metadata = buildCodexCatalogMetadata({
            catalog: parsed,
            fallbackMetadata: fallback,
            host: 'mac',
            path: '/repo',
            machineId: 'm1',
            codexAccountProfileId: 'prof-1',
        });

        expect(metadata.models?.map((m) => m.code)).toEqual(['gpt-6.3-astra', 'gpt-6.2-sol']);
        expect(supportsCodexFast(metadata, 'gpt-6.3-astra')).toBe(true);
        expect(supportsCodexFast(metadata, 'default')).toBe(true);
        expect(supportsCodexFast(metadata, 'gpt-6.2-sol')).toBe(false);
    });

    it('falls back per-model serviceTiers only when an older daemon omits serviceTiers without concatenating stale models', () => {
        const olderDaemonCatalog = CodexModelCatalogSchema.parse({
            source: 'codex-account',
            observedAt: 1700000002000,
            profileId: 'prof-1',
            models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3 Astra', isDefault: true }],
        });
        const fallback = {
            host: 'mac',
            path: '/repo',
            flavor: 'codex',
            models: [
                { code: 'gpt-6.3-astra', value: 'GPT-6.3 Astra', serviceTiers: [{ id: 'priority', name: 'Fast' }] },
                { code: 'stale-only', value: 'Stale Only', serviceTiers: [{ id: 'priority', name: 'Fast' }] },
            ],
        };
        const metadata = buildCodexCatalogMetadata({
            catalog: olderDaemonCatalog,
            fallbackMetadata: fallback,
            host: 'mac',
            path: '/repo',
            machineId: 'm1',
            codexAccountProfileId: 'prof-1',
        });

        expect(metadata.models?.map((m) => m.code)).toEqual(['gpt-6.3-astra']);
        expect(supportsCodexFast(metadata, 'gpt-6.3-astra')).toBe(true);
    });
});
