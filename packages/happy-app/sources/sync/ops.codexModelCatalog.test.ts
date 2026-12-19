import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    machineRPC: vi.fn(),
    getCredentials: vi.fn(),
    createCodexSessionGrant: vi.fn(),
}));

vi.mock('./apiSocket', () => ({
    apiSocket: { machineRPC: mocks.machineRPC },
    getHappyClientId: () => 'web',
}));
vi.mock('./serverConfig', () => ({ getServerUrl: () => 'https://test' }));
vi.mock('./sync', () => ({ sync: {} }));
vi.mock('@/auth/tokenStorage', () => ({
    TokenStorage: { getCredentials: mocks.getCredentials },
}));
vi.mock('./apiCodexAccounts', async () => {
    const actual = await vi.importActual<typeof import('./apiCodexAccounts')>('./apiCodexAccounts');
    return {
        ...actual,
        createCodexSessionGrant: mocks.createCodexSessionGrant,
    };
});

import { CodexAccountError } from './apiCodexAccounts';
import { machineGetCodexModelCatalog } from './ops';

beforeEach(() => {
    mocks.machineRPC.mockReset();
    mocks.getCredentials.mockReset().mockResolvedValue({ token: 'tok', secret: 'sec' });
    mocks.createCodexSessionGrant.mockReset();
});

describe('machineGetCodexModelCatalog', () => {
    it('passes a fresh codexSessionGrant when the machine has a bound managed account', async () => {
        const grant = 'a'.repeat(43);
        mocks.createCodexSessionGrant.mockResolvedValue({
            grant,
            expiresAt: '2026-12-18T18:00:00Z',
            profile: { id: 'profile-1' },
        });
        mocks.machineRPC.mockResolvedValue({
            source: 'codex-account',
            observedAt: 123,
            profileId: 'profile-1',
            models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3-Astra', supportedEffortLevels: ['low', 'high', 'max'] }],
        });

        const catalog = await machineGetCodexModelCatalog('machine-1', '/work', {
            expectedCodexAccountProfileId: 'profile-1',
        });

        expect(mocks.machineRPC).toHaveBeenCalledWith(
            'machine-1',
            'codex-model-catalog',
            { directory: '/work', codexSessionGrant: grant },
            { timeoutMs: 30_000, overallTimeoutMs: 35_000 },
        );
        expect(catalog.models[0]?.code).toBe('gpt-6.3-astra');
    });

    it('falls through to native codex-model-catalog when the machine has no bound Codex account', async () => {
        mocks.createCodexSessionGrant.mockRejectedValue(new CodexAccountError('codex-account-unbound'));
        mocks.machineRPC.mockResolvedValue({
            source: 'codex-native',
            observedAt: 456,
            models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3-Astra' }],
        });

        const catalog = await machineGetCodexModelCatalog('machine-1', '/work');
        expect(mocks.machineRPC).toHaveBeenCalledWith(
            'machine-1',
            'codex-model-catalog',
            { directory: '/work' },
            { timeoutMs: 30_000, overallTimeoutMs: 35_000 },
        );
        expect(catalog.source).toBe('codex-native');
    });

    it('rejects binding mismatch without dispatching RPC', async () => {
        mocks.createCodexSessionGrant.mockResolvedValue({
            grant: 'a'.repeat(43),
            expiresAt: '2026-12-18T18:00:00Z',
            profile: { id: 'profile-other' },
        });

        await expect(machineGetCodexModelCatalog('machine-1', '/work', {
            expectedCodexAccountProfileId: 'profile-pinned',
        })).rejects.toMatchObject({ code: 'binding-version-conflict' });
        expect(mocks.machineRPC).not.toHaveBeenCalled();
    });
});
