import * as accountRuntime from '@/auth/accountRuntime';

export type BringBackRetirementEntry = {
    id: string;
    revision: number;
};

const STORAGE_KEY_BASE = 'paws-bring-back-retired-v1';

function isRuntimeCurrent(): boolean {
    try {
        const fn = (accountRuntime as Record<string, unknown>).accountRuntimeCurrent;
        if (typeof fn === 'function') return Boolean((fn as () => boolean)());
    } catch {
        // Partial test mocks may omit accountRuntimeCurrent.
    }
    return true;
}

function resolveStorageKey(allowFrozen = false): string | null {
    if (!allowFrozen && !isRuntimeCurrent()) return null;
    try {
        const fn = (accountRuntime as Record<string, unknown>).accountStorageId;
        if (typeof fn === 'function') {
            const scoped = (fn as (base: string) => string)(STORAGE_KEY_BASE);
            if (typeof scoped === 'string' && scoped.length > 0) return scoped;
        }
    } catch {
        // Partial test mocks may omit accountStorageId.
    }
    try {
        const fn = (accountRuntime as Record<string, unknown>).getActiveAccountKey;
        if (typeof fn === 'function') {
            const key = (fn as () => string | null)();
            if (typeof key === 'string' && key.length > 0) return `${STORAGE_KEY_BASE}:${key}`;
        }
    } catch {
        // Partial test mocks may omit getActiveAccountKey.
    }
    return `${STORAGE_KEY_BASE}:default`;
}

function getWebStorage(): Storage | null {
    try {
        if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
            return globalThis.localStorage;
        }
    } catch {
        // Sandboxed or unavailable storage.
    }
    return null;
}

const memoryReceipts = new Map<string, BringBackRetirementEntry[]>();

function readRawList(key: string): BringBackRetirementEntry[] {
    const web = getWebStorage();
    if (web) {
        try {
            const raw = web.getItem(key);
            if (!raw) return memoryReceipts.get(key) ?? [];
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                const valid = parsed.filter(
                    (entry): entry is BringBackRetirementEntry =>
                        Boolean(entry)
                        && typeof entry.id === 'string' && entry.id.length > 0
                        && typeof entry.revision === 'number' && Number.isInteger(entry.revision) && entry.revision >= 0,
                );
                memoryReceipts.set(key, valid);
                return valid;
            }
        } catch {
            // Fall through to memory fallback.
        }
    }
    return memoryReceipts.get(key) ?? [];
}

/**
 * Persists all unconfirmed retirement receipts without silently evicting them (R3-P1-8).
 * Returns `false` if durable Web storage rejected the write so callers can surface failure.
 */
function writeRawList(key: string, entries: BringBackRetirementEntry[]): boolean {
    memoryReceipts.set(key, entries);
    const web = getWebStorage();
    if (!web) return true;
    try {
        if (entries.length === 0) web.removeItem(key);
        else web.setItem(key, JSON.stringify(entries));
        return true;
    } catch {
        return false;
    }
}

export function readBringBackRetiredReceipts(): readonly BringBackRetirementEntry[] {
    const key = resolveStorageKey();
    if (!key) return [];
    return readRawList(key);
}

export function recordBringBackRetiredReceipts(entries: ReadonlyArray<BringBackRetirementEntry>): boolean {
    const key = resolveStorageKey();
    if (!key) return false;
    if (entries.length === 0) return true;
    const current = readRawList(key);
    const seen = new Set(current.map(e => `${e.id}:${e.revision}`));
    const next = [...current];
    let changed = false;
    for (const entry of entries) {
        const token = `${entry.id}:${entry.revision}`;
        if (seen.has(token)) continue;
        seen.add(token);
        next.push({ id: entry.id, revision: entry.revision });
        changed = true;
    }
    if (!changed) return true;
    return writeRawList(key, next);
}

/** Removes retirement receipts ONLY after primary draft storage has durably confirmed cleanup (R3-P1-8). */
export function confirmBringBackRetiredReceipts(entries: ReadonlyArray<BringBackRetirementEntry>): void {
    const key = resolveStorageKey();
    if (!key || entries.length === 0) return;
    const confirmed = new Set(entries.map(entry => `${entry.id}:${entry.revision}`));
    const current = readRawList(key);
    const next = current.filter(entry => !confirmed.has(`${entry.id}:${entry.revision}`));
    if (next.length !== current.length) {
        writeRawList(key, next);
    }
}

export function clearBringBackRetiredReceipts(ids: readonly string[]): void {
    const key = resolveStorageKey();
    if (!key || ids.length === 0) return;
    const idSet = new Set(ids);
    const current = readRawList(key);
    const next = current.filter(entry => !idSet.has(entry.id));
    if (next.length !== current.length) {
        writeRawList(key, next);
    }
}

/**
 * Purges durable retirement receipts for the current account scope, including
 * during logout after `freezeAccountRuntime()` has frozen the runtime (R3-P2-5).
 */
export function purgeBringBackRetiredReceipts(): void {
    const key = resolveStorageKey(true);
    if (!key) return;
    memoryReceipts.delete(key);
    const web = getWebStorage();
    if (web) {
        try { web.removeItem(key); } catch { /* ignore */ }
    }
}
