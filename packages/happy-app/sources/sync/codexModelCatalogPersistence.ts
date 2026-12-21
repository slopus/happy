import { CodexModelCatalogSchema, type CodexModelCatalog } from '@slopus/happy-wire';
import { accountStorageId } from '@/auth/accountRuntime';
import { MMKV } from '@/persistence/deviceStorage';
import { z } from 'zod';

export type CodexModelCatalogCacheScope = {
    machineId: string;
    directory: string;
    accountScopeKey: string | null;
    expectedCodexAccountProfileId?: string | null;
};

const CACHE_KEY = 'snapshots';
const MAX_ENTRIES = 32;
const storageId = accountStorageId('codex-model-catalog-v1');
const disk = storageId ? new MMKV({ id: storageId }) : new MMKV();

const cacheEntrySchema = z.object({
    scopeKey: z.string().min(1),
    catalog: CodexModelCatalogSchema,
    savedAt: z.number().finite().nonnegative(),
});
const cacheSchema = z.object({
    version: z.literal(1),
    entries: z.array(cacheEntrySchema).max(MAX_ENTRIES),
});
type CacheEntry = z.infer<typeof cacheEntrySchema>;
type Cache = z.infer<typeof cacheSchema>;

let decoded: { encoded: string; cache: Cache } | undefined;

function scopeKey(scope: CodexModelCatalogCacheScope): string {
    const expected = scope.expectedCodexAccountProfileId === undefined
        ? 'any'
        : `pin:${scope.expectedCodexAccountProfileId ?? 'unbound'}`;
    return JSON.stringify([scope.machineId, scope.directory, scope.accountScopeKey, expected]);
}

function emptyCache(): Cache {
    return { version: 1, entries: [] };
}

function readCache(): Cache {
    try {
        const encoded = disk.getString(CACHE_KEY);
        if (!encoded) {
            decoded = undefined;
            return emptyCache();
        }
        if (decoded?.encoded === encoded) return decoded.cache;
        const parsed = cacheSchema.safeParse(JSON.parse(encoded));
        if (!parsed.success) {
            disk.delete(CACHE_KEY);
            decoded = undefined;
            return emptyCache();
        }
        decoded = { encoded, cache: parsed.data };
        return parsed.data;
    } catch {
        // A truncated or otherwise unreadable value must not poison every future read.
        // The cache is optional, so clear it and let the live catalog path continue.
        try { disk.delete(CACHE_KEY); } catch { /* optional cache */ }
        decoded = undefined;
        return emptyCache();
    }
}

function writeCache(cache: Cache): void {
    try {
        const encoded = JSON.stringify(cache);
        disk.set(CACHE_KEY, encoded);
        decoded = { encoded, cache };
    } catch {
        // Model discovery remains usable when optional local persistence fails.
    }
}

function catalogMatchesScope(scope: CodexModelCatalogCacheScope, catalog: CodexModelCatalog): boolean {
    if (scope.accountScopeKey) return catalog.profileId === scope.accountScopeKey;
    return !catalog.profileId;
}

export function readCodexModelCatalogCache(scope: CodexModelCatalogCacheScope): CodexModelCatalog | null {
    const key = scopeKey(scope);
    const entry = readCache().entries.find(item => item.scopeKey === key);
    return entry && catalogMatchesScope(scope, entry.catalog) ? entry.catalog : null;
}

export function saveCodexModelCatalogCache(
    scope: CodexModelCatalogCacheScope,
    catalog: CodexModelCatalog,
): void {
    if (!catalogMatchesScope(scope, catalog)) return;
    const key = scopeKey(scope);
    const cache = readCache();
    const entry: CacheEntry = { scopeKey: key, catalog, savedAt: Date.now() };
    const entries = [entry, ...cache.entries.filter(item => item.scopeKey !== key)].slice(0, MAX_ENTRIES);
    writeCache({ version: 1, entries });
}

export function clearCodexModelCatalogCache(): void {
    decoded = undefined;
    try { disk.delete(CACHE_KEY); } catch { /* optional cache */ }
}
