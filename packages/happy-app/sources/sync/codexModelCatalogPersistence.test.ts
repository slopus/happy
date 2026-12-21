import { beforeEach, describe, expect, it, vi } from 'vitest';

const persistedValues = vi.hoisted(() => new Map<string, string>());
vi.mock('@/persistence/deviceStorage', () => ({
    MMKV: class {
        getString(key: string) { return persistedValues.get(key); }
        set(key: string, value: string) { persistedValues.set(key, value); }
        delete(key: string) { persistedValues.delete(key); }
    },
}));
vi.mock('@/auth/accountRuntime', () => ({ accountStorageId: (base: string) => base }));

import {
    clearCodexModelCatalogCache,
    readCodexModelCatalogCache,
    saveCodexModelCatalogCache,
} from './codexModelCatalogPersistence';

const nativeScope = {
    machineId: 'machine-a',
    directory: '/work',
    accountScopeKey: null,
    expectedCodexAccountProfileId: null,
};
const accountScope = {
    machineId: 'machine-a',
    directory: '/work',
    accountScopeKey: 'profile-a',
    expectedCodexAccountProfileId: 'profile-a',
};

beforeEach(() => clearCodexModelCatalogCache());

describe('Codex model catalog persistence', () => {
    it('keeps a native snapshot scoped to machine, directory, and account constraint', () => {
        const catalog = {
            source: 'codex-native' as const,
            observedAt: 10,
            models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3-Astra' }],
        };
        saveCodexModelCatalogCache(nativeScope, catalog);

        expect(readCodexModelCatalogCache(nativeScope)).toEqual(catalog);
        expect(readCodexModelCatalogCache({ ...nativeScope, machineId: 'machine-b' })).toBeNull();
        expect(readCodexModelCatalogCache({ ...nativeScope, directory: '/other' })).toBeNull();
        expect(readCodexModelCatalogCache({ ...nativeScope, expectedCodexAccountProfileId: undefined })).toBeNull();
    });

    it('does not save an account snapshot under another profile scope', () => {
        const catalog = {
            source: 'codex-account' as const,
            profileId: 'profile-a',
            observedAt: 10,
            models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3-Astra' }],
        };
        saveCodexModelCatalogCache(accountScope, catalog);

        expect(readCodexModelCatalogCache(accountScope)).toEqual(catalog);
        expect(readCodexModelCatalogCache({ ...accountScope, accountScopeKey: 'profile-b', expectedCodexAccountProfileId: 'profile-b' })).toBeNull();
        expect(readCodexModelCatalogCache({ ...accountScope, accountScopeKey: null, expectedCodexAccountProfileId: null })).toBeNull();
        saveCodexModelCatalogCache(accountScope, { ...catalog, profileId: 'profile-b' });
        expect(readCodexModelCatalogCache(accountScope)).toEqual(catalog);
    });

    it('drops corrupt and unknown cache structures before the next read', () => {
        persistedValues.set('snapshots', '{broken-json');
        expect(readCodexModelCatalogCache(nativeScope)).toBeNull();
        expect(persistedValues.has('snapshots')).toBe(false);

        persistedValues.set('snapshots', JSON.stringify({ version: 99, entries: [] }));
        expect(readCodexModelCatalogCache(nativeScope)).toBeNull();
        expect(persistedValues.has('snapshots')).toBe(false);

        persistedValues.set('snapshots', JSON.stringify({
            version: 1,
            entries: [{ scopeKey: 'bad-entry', catalog: { source: 'codex-native' }, savedAt: 1 }],
        }));
        expect(readCodexModelCatalogCache(nativeScope)).toBeNull();
        expect(persistedValues.has('snapshots')).toBe(false);
    });
});
