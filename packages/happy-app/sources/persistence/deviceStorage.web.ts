import { WebStateDatabase, StorageConflictError, BatchValidationAbortedError, isRebuildableWebKey } from './webStateDatabase';
export { BatchValidationAbortedError };
import { isPublicStorage, markPublicStorage } from './publicStorageMode';
let database: WebStateDatabase | undefined;
let initializing: Promise<void> | undefined;
const publicValues = new Map<string, string>();
/** Shared transcript components may read preferences, but a public document
 * must use defaults and document-local state, never the owner's database. */
export function initializePublicStorage() {
    if (database || initializing) throw new Error('Private browser storage is already initializing or initialized');
    markPublicStorage();
}
const pending = new Map<string, Promise<void>>();
const failed = new Map<string, { value: string | null; error: unknown }>();
const optimistic = new Map<string, string | null>();
const scheduledDrafts = new Map<object, () => void>();
// Persistence state is diagnostic data, not a global page notification. Routine
// autosaves must not change the application layout or ask users to export data.
export const getWebStorageStatus = () => ({
    pending: pending.size + scheduledDrafts.size,
    failed: failed.size,
    conflict: [...failed.values()].some(e => e.error instanceof StorageConflictError),
});
export async function initializeWebStorage() {
    if (isPublicStorage()) throw new Error('A public document cannot initialize private browser storage');
    initializing ??= (async () => {
        const db = new WebStateDatabase(indexedDB, localStorage);
        try { await db.initialize(); } catch (error) { db.close(); throw error; }
        database = db;
        if (typeof window !== 'undefined') window.addEventListener('beforeunload', event => {
            if (scheduledDrafts.size || [...pending.keys()].some(key => !isRebuildableWebKey(key)) || failed.size) {
                event.preventDefault(); event.returnValue = '';
            }
        });
    })().catch(error => { initializing = undefined; throw error; });
    return initializing;
}
function currentDatabase() { if (!database) throw new Error('Browser storage is not initialized'); return database; }
function persist(key: string, value: string | null) {
    optimistic.set(key, value);
    const clearing = key.endsWith('\\@clear');
    const prefix = clearing ? key.slice(0, -'@clear'.length) : undefined;
    const storePrefix = clearing ? prefix! : `${key.slice(0, key.indexOf('\\') + 1)}`;
    const clearKey = `${storePrefix}@clear`;

    const priors: Promise<void>[] = [];
    if (clearing) {
        // Wait for ALL currently queued writes under this store prefix (plus any prior clear)
        // before running purgePrefix so an older queued write can never resurrect after clearAll (R3-P1-1).
        for (const [pendingKey, promise] of pending) {
            if (pendingKey.startsWith(storePrefix)) {
                priors.push(promise);
            }
        }
    } else {
        const priorKey = pending.get(key);
        if (priorKey) priors.push(priorKey);
        const priorClear = pending.get(clearKey);
        if (priorClear) priors.push(priorClear);
    }

    // Snapshot optimistic keys written before clearAll so later post-clear optimistic writes are preserved.
    const clearedKeysAtStart = clearing
        ? new Map([...optimistic.entries()].filter(([k]) => k.startsWith(storePrefix)))
        : null;

    const run = () => (clearing ? currentDatabase().purgePrefix(prefix!) : currentDatabase().write(key, value));
    const operation = priors.length > 0
        ? Promise.all(priors.map(p => p.catch(() => {}))).then(run)
        : run();
    pending.set(key, operation);
    void operation.then(() => {
        if (pending.get(key) === operation) {
            pending.delete(key); optimistic.delete(key); failed.delete(key);
            if (clearedKeysAtStart) {
                for (const [k, snapVal] of clearedKeysAtStart) {
                    if (!pending.has(k) && optimistic.get(k) === snapVal) {
                        optimistic.delete(k);
                        failed.delete(k);
                    }
                }
            }
        }
    }, error => {
        if (pending.get(key) === operation) {
            pending.delete(key);
            if (isRebuildableWebKey(key)) optimistic.delete(key);
            else failed.set(key, { value, error });
        }
    });
    return operation;
}
/** Synchronous hydrated reads for selectors; set is an observed draft write,
 * NOT a durable completion receipt. Network side effects must await flush. */
export class MMKV {
    readonly id: string;
    constructor(config?: { id?: string }) { this.id = config?.id ?? 'mmkv.default'; }
    private key(key: string) { if (key.includes('\\')) throw new Error('Invalid storage key'); return `${this.id}\\${key}`; }
    getString(key: string) { const full = this.key(key); if (isPublicStorage()) return publicValues.get(full); return (optimistic.has(full) ? optimistic.get(full) : currentDatabase().get(full)) ?? undefined; }
    getBoolean(key: string) { const value = this.getString(key); return value === undefined ? undefined : value === 'true'; }
    getNumber(key: string) { const value = this.getString(key); return value === undefined ? undefined : Number(value); }
    contains(key: string) { return this.getString(key) !== undefined; }
    set(key: string, value: string | number | boolean) { const full = this.key(key); if (isPublicStorage()) { publicValues.set(full, String(value)); return; } void persist(full, String(value)); }
    delete(key: string) { const full = this.key(key); if (isPublicStorage()) { publicValues.delete(full); return; } void persist(full, null); }
    getAllKeys() {
        if (isPublicStorage()) return [...publicValues.keys()].filter(key => key.startsWith(`${this.id}\\`)).map(key => key.slice(this.id.length + 1));
        return [...new Set([...currentDatabase().keys(), ...optimistic.keys()])].filter(key => key.startsWith(`${this.id}\\`) && this.getString(key.slice(this.id.length + 1)) !== undefined).map(key => key.slice(this.id.length + 1));
    }
    clearAll() {
        if (isPublicStorage()) { for (const key of this.getAllKeys()) this.delete(key); return; }
        for (const key of this.getAllKeys()) optimistic.set(this.key(key), null);
        void persist(`${this.id}\\@clear`, null);
    }
    get size() { return this.getAllKeys().reduce((sum, key) => sum + new TextEncoder().encode(this.getString(key) ?? '').length, 0); }
}
export async function flushDeviceStorageWrites(store?: MMKV) {
    if (!store) for (const flush of [...scheduledDrafts.values()]) flush();
    const matches = (key: string) => !store || key.startsWith(`${store.id}\\`);
    await Promise.all([...pending].filter(([key]) => matches(key) && !isRebuildableWebKey(key)).map(([, promise]) => promise));
    const error = [...failed].find(([key]) => matches(key)); if (error) throw error[1].error;
}
/** Awaits durability for one specific storage key without letting unrelated key conflicts fail independent writes (V2R2-P1-1). */
export async function flushDeviceStorageKey(store: MMKV, key: string): Promise<void> {
    if (isPublicStorage()) return;
    if (key.includes('\\')) throw new Error('Invalid storage key');
    const fullKey = `${store.id}\\${key}`;
    const clearKey = `${store.id}\\@clear`;
    const priorClear = pending.get(clearKey);
    if (priorClear) await priorClear;
    const op = pending.get(fullKey);
    if (op) await op;
    const error = failed.get(fullKey);
    if (error) throw error.error;
}
export async function writeDeviceStorageKey(store: MMKV, key: string, value: string | null): Promise<void> {
    if (value === null) store.delete(key);
    else store.set(key, value);
    await flushDeviceStorageKey(store, key);
}
export async function writeDeviceStorage(store: MMKV, key: string, value: string) { store.set(key, value); await flushDeviceStorageWrites(store); }
export async function writeDeviceStorageBatch(
    store: MMKV,
    entries: ReadonlyArray<{ key: string; value: string }>,
    options?: { beforeCommit?: () => boolean },
): Promise<void> {
    if (entries.length === 0) return;
    if (isPublicStorage()) {
        if (options?.beforeCommit && !options.beforeCommit()) {
            throw new BatchValidationAbortedError();
        }
        for (const entry of entries) store.set(entry.key, entry.value);
        return;
    }
    const fullEntries = entries.map(entry => {
        if (entry.key.includes('\\')) throw new Error('Invalid storage key');
        return { key: `${store.id}\\${entry.key}`, value: String(entry.value) };
    });
    const keys = new Set(fullEntries.map(entry => entry.key));
    const clearKey = `${store.id}\\@clear`;
    const priorPromises = [...pending]
        .filter(([key]) => keys.has(key) || key === clearKey)
        .map(([, promise]) => promise);
    const operation = (async () => {
        if (priorPromises.length > 0) {
            await Promise.all(priorPromises.map(p => p.catch(() => {})));
        }
        // Re-check caller validation AFTER prior per-key writes drain AND inside the IDB transaction (V2R3-P1-8).
        if (options?.beforeCommit && !options.beforeCommit()) {
            throw new BatchValidationAbortedError();
        }
        for (const key of keys) {
            const priorError = failed.get(key);
            if (priorError) throw priorError.error;
        }
        await currentDatabase().writeBatch(fullEntries, options);
    })();
    for (const key of keys) {
        pending.set(key, operation);
    }
    try {
        await operation;
        // Only clear optimistic/failed state for keys that had NO newer write queued after this batch.
        for (const key of keys) {
            if (pending.get(key) === operation) {
                pending.delete(key);
                optimistic.delete(key);
                failed.delete(key);
            }
        }
    } catch (error) {
        for (const key of keys) {
            if (pending.get(key) === operation) {
                pending.delete(key);
            }
        }
        throw error;
    }
}
export async function retryWebStorageWrites() {
    const writes = [...failed].filter(([, record]) => !(record.error instanceof StorageConflictError));
    await Promise.all(writes.map(([key, record]) => persist(key, record.value)));
}
export async function listDeviceStorageIds(prefix: string, suffix: string): Promise<string[]> {
    const keys = await currentDatabase().authoritativeKeys();
    return [...new Set(keys.map(key => key.split('\\')[0]).filter(id => id.startsWith(prefix) && (suffix ? id.endsWith(suffix) : !id.includes('-account-'))))];
}
export async function purgeAccountDeviceStorage(scope: string): Promise<void> {
    await flushDeviceStorageWrites(); await currentDatabase().purgeAccount(scope);
    for (const key of optimistic.keys()) if ((key.split('\\')[0].match(/-account-(.+)$/)?.[1] ?? 'legacy') === scope) { optimistic.delete(key); failed.delete(key); }
}

export async function eraseDeviceStorageRecord(store: MMKV, key: string): Promise<void> {
    await flushDeviceStorageWrites(store); await currentDatabase().purgeExact(`${store.id}\\${key}`);
}

export async function webStorageDiagnostics() {
    const report = await currentDatabase().exportRecovery();
    const visible = report.records.filter(row => !row.key.startsWith('@') && row.value !== null);
    let localBytes = 0;
    for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key) localBytes += new TextEncoder().encode(localStorage.getItem(key) ?? '').length; }
    return { indexedDbRecords: visible.length, indexedDbEstimatedBytes: visible.reduce((sum, row) => sum + row.bytes, 0),
        rebuildableCacheEstimatedBytes: visible.filter(row => row.cache).reduce((sum, row) => sum + row.bytes, 0),
        localStorageKeys: localStorage.length, localStorageEstimatedBytes: localBytes,
        migrationRecords: report.migrations.length, recoveryRecords: report.conflicts.length + report.legacyChanges.length,
        ...getWebStorageStatus() };
}
export async function clearWebStorageCaches() { await currentDatabase().clearOptionalCaches(); }

export async function addDeviceStorageString(store: MMKV, key: string, value: string): Promise<void> {
    await currentDatabase().write(`${store.id}\\${key}`, '[]', { addString: value });
}

export function markDeviceStorageDraftPending(owner: object, pending: boolean, flush?: () => void): void {
    if (pending && flush) scheduledDrafts.set(owner, flush);
    else scheduledDrafts.delete(owner);
}
