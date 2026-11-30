import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../auth/accountRuntime', () => ({
    accountIndex: { getString: () => 'initialized' },
    assertAccountRuntime: () => {},
    readAccountSelection: () => ({ key: 'owner' }),
}));

describe('public document storage', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.stubGlobal('indexedDB', new IDBFactory());
        vi.stubGlobal('BroadcastChannel', undefined);
        vi.stubGlobal('localStorage', {
            length: 1, key: () => 'paws.accounts.active',
            getItem: vi.fn(() => 'private-account'),
            setItem: vi.fn(), removeItem: vi.fn(),
        });
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    it('serves shared renderer preferences in memory without reading or opening private storage', async () => {
        const open = vi.spyOn(indexedDB, 'open');
        const storage = await import('./deviceStorage.web');
        storage.initializePublicStorage();
        const first = new storage.MMKV({ id: 'public-transcript' });
        const same = new storage.MMKV({ id: 'public-transcript' });
        const other = new storage.MMKV({ id: 'other' });
        expect(first.getString('settings')).toBeUndefined();
        first.set('expanded', true);
        first.set('size', 3);
        expect(same.getBoolean('expanded')).toBe(true);
        expect(same.getNumber('size')).toBe(3);
        expect(other.contains('expanded')).toBe(false);
        expect(first.getAllKeys().sort()).toEqual(['expanded', 'size']);
        first.delete('size');
        expect(same.getAllKeys()).toEqual(['expanded']);
        await storage.flushDeviceStorageWrites();
        expect(storage.getWebStorageStatus()).toEqual({ pending: 0, failed: 0, conflict: false });
        first.clearAll();
        expect(same.size).toBe(0);
        expect(open).not.toHaveBeenCalled();
        expect(localStorage.getItem).not.toHaveBeenCalled();
        expect(localStorage.setItem).not.toHaveBeenCalled();
    });

    it('keeps private startup fail-fast and rejects mixing public and private storage', async () => {
        const storage = await import('./deviceStorage.web');
        expect(() => new storage.MMKV().getString('settings')).toThrow('Browser storage is not initialized');
        storage.initializePublicStorage();
        await expect(storage.initializeWebStorage()).rejects.toThrow(/public/i);
    });

    it('cannot replace an already initialized private database', async () => {
        vi.stubGlobal('localStorage', { length: 0, key: () => null, getItem: () => null, removeItem: vi.fn() });
        const storage = await import('./deviceStorage.web');
        await storage.initializeWebStorage();
        const owner = new storage.MMKV();
        await storage.writeDeviceStorage(owner, 'draft', 'keep private data');
        expect(() => storage.initializePublicStorage()).toThrow(/private/i);
        expect(owner.getString('draft')).toBe('keep private data');
    });

    it('does not load or mutate the saved account index in a public document', async () => {
        const storage = await import('./deviceStorage.web');
        storage.initializePublicStorage();
        const { accountIndex } = await import('../auth/accountIndex.web');
        expect(accountIndex.getString('active')).toBeUndefined();
        expect(() => accountIndex.set('active', 'replacement')).toThrow(/public/i);
        expect(() => accountIndex.delete('active')).toThrow(/public/i);
        expect(localStorage.getItem).not.toHaveBeenCalled();
        expect(localStorage.setItem).not.toHaveBeenCalled();
        expect(localStorage.removeItem).not.toHaveBeenCalled();
    });

    it('starts the public entry synchronously with usable empty preferences', async () => {
        const storage = await import('./deviceStorage.web');
        const { bootstrapPublicStorage } = await import('./bootstrapStorage.web');
        let started = false;
        bootstrapPublicStorage(() => {
            expect(new storage.MMKV().getString('settings')).toBeUndefined();
            started = true;
        });
        expect(started).toBe(true);
        expect(localStorage.getItem).not.toHaveBeenCalled();
    });

    it('blocks stored and previously cached credentials in a public document', async () => {
        const credentials = { token: 'synthetic-owner', secret: 'synthetic-secret' };
        vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(credentials));
        const { AccountVault, TokenStorage } = await import('../auth/tokenStorage');
        expect(await TokenStorage.getCredentials()).toEqual(credentials);
        vi.mocked(localStorage.getItem).mockClear();
        const storage = await import('./deviceStorage.web');
        storage.initializePublicStorage();
        expect(await TokenStorage.getCredentials()).toBeNull();
        expect(await AccountVault.read('owner')).toBeNull();
        await expect(AccountVault.write('owner', credentials)).rejects.toThrow(/public/i);
        await expect(TokenStorage.removeCredentials()).rejects.toThrow(/public/i);
        expect(localStorage.getItem).not.toHaveBeenCalled();
        expect(localStorage.setItem).not.toHaveBeenCalled();
        expect(localStorage.removeItem).not.toHaveBeenCalled();
    });
});
