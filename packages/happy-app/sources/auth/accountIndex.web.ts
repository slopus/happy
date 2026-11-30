import { isPublicStorage } from '@/persistence/publicStorageMode';

// Unlike an in-memory fallback, failed durable writes must stop account switching.
export const accountIndex = {
    getString(key: string): string | undefined {
        if (isPublicStorage()) return undefined;
        return typeof localStorage === 'undefined' ? undefined : localStorage.getItem(`paws.accounts.${key}`) ?? undefined;
    },
    set(key: string, value: string): void {
        if (isPublicStorage()) throw new Error('A public document cannot change the account index');
        localStorage.setItem(`paws.accounts.${key}`, value);
    },
    delete(key: string): void {
        if (isPublicStorage()) throw new Error('A public document cannot change the account index');
        localStorage.removeItem(`paws.accounts.${key}`);
    },
};
