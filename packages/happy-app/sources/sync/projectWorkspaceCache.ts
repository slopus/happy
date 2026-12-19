import { z } from 'zod';
import { GoalProjectSchema, GoalBoardSnapshotSchema, GoalTaskSessionSchema } from '@slopus/happy-wire';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { configureProjectSessionDeletionPersistence, isProjectSessionDeleted, markProjectSessionsDeleted } from './projectSessionLinks';
export { isProjectSessionDeleted, subscribeProjectSessionDeletions, getProjectSessionDeletionRevision } from './projectSessionLinks';
import { loadProjectWorkspaceCache, saveProjectWorkspaceCache, loadProjectSessionDeleted, saveProjectSessionDeleted } from './persistence';

configureProjectSessionDeletionPersistence({
    has: key => accountRuntimeCurrent() && loadProjectSessionDeleted(key),
    mark: key => { if (accountRuntimeCurrent()) saveProjectSessionDeleted(key); },
});

export const projectCatalogSchema = z.array(GoalProjectSchema).max(1000);
export const projectBoardSchema = z.object({ snapshot: GoalBoardSnapshotSchema, sessions: z.record(z.string(), z.array(GoalTaskSessionSchema).max(1000)) });
export const projectHistorySchema = z.object({ sessions: z.array(GoalTaskSessionSchema).max(1000), nextCursor: z.object({ sessionId: z.string(), updatedAt: z.number() }).optional() });
const entriesSchema = z.array(z.object({ key: z.string(), savedAt: z.number(), revision: z.string().optional(), value: z.unknown() })).max(40);
type CacheEntry = z.infer<typeof entriesSchema>[number];
const maxAge = 7 * 24 * 60 * 60 * 1000;
const maxCharacters = 1024 * 1024;

// In-memory parsed view of the persisted JSON blob, invalidated automatically whenever the raw
// storage string changes. Prevents synchronous loops (e.g. workspace hydration) from repeatedly
// JSON.parse()-ing and Zod-validating up to 1 MB on every readProjectCache/writeProjectCache call.
let parsedRawCache: string | undefined;
let parsedEntriesCache: CacheEntry[] = [];
let parsedEntriesByKey = new Map<string, CacheEntry>();

function resetParsedCache() {
    parsedRawCache = undefined;
    parsedEntriesCache = [];
    parsedEntriesByKey = new Map();
}

function indexEntriesByKey(list: CacheEntry[]): Map<string, CacheEntry> {
    const map = new Map<string, CacheEntry>();
    for (const entry of list) {
        if (!map.has(entry.key)) map.set(entry.key, entry);
    }
    return map;
}

function loadParsedCache(): { list: CacheEntry[]; byKey: Map<string, CacheEntry> } {
    if (!accountRuntimeCurrent()) {
        resetParsedCache();
        return { list: parsedEntriesCache, byKey: parsedEntriesByKey };
    }
    const raw = loadProjectWorkspaceCache();
    if (!raw || raw.length > maxCharacters) {
        resetParsedCache();
        return { list: parsedEntriesCache, byKey: parsedEntriesByKey };
    }
    if (raw === parsedRawCache) {
        return { list: parsedEntriesCache, byKey: parsedEntriesByKey };
    }
    try {
        const parsed = entriesSchema.parse(JSON.parse(raw));
        parsedRawCache = raw;
        parsedEntriesCache = parsed;
        parsedEntriesByKey = indexEntriesByKey(parsed);
        return { list: parsedEntriesCache, byKey: parsedEntriesByKey };
    } catch {
        resetParsedCache();
        return { list: parsedEntriesCache, byKey: parsedEntriesByKey };
    }
}

function isFresh(entry: CacheEntry, now: number): boolean {
    return entry.savedAt <= now && now - entry.savedAt < maxAge;
}

/** Called only by the existing authoritative deletion/404 path, never by list absence. */
export function removeProjectSessionFromCache(sessionId: string) {
    removeProjectSessionsFromCache([sessionId]);
}
export function removeProjectSessionsFromCache(sessionIds: readonly string[]) {
    if (!accountRuntimeCurrent() || !sessionIds.length) return;
    const ids = new Set(sessionIds);
    try {
        let changed = false;
        const next = entries().map(entry => {
            const history = projectHistorySchema.safeParse(entry.value);
            if (!history.success) return entry;
            const sessions = history.data.sessions.filter(session => !ids.has(session.sessionId));
            if (sessions.length === history.data.sessions.length) return entry;
            changed = true;
            return { ...entry, value: { ...history.data, sessions } };
        });
        if (changed) {
            const serialized = JSON.stringify(next);
            saveProjectWorkspaceCache(serialized);
            parsedRawCache = serialized;
            parsedEntriesCache = next;
            parsedEntriesByKey = indexEntriesByKey(next);
        }
    } catch { /* Optional cache. */ }
    markProjectSessionsDeleted(sessionIds);
}

export function projectCacheKey(kind: 'catalog' | 'board' | 'history' | 'overview', machineId: string, featurePath?: string, taskId?: string) {
    const account = getRuntimeAccountSelection();
    const preview = (globalThis as typeof globalThis & { __HAPPY_CONFIG__?: { goalProjectReadOnly?: boolean } }).__HAPPY_CONFIG__?.goalProjectReadOnly === true;
    // Generation fences in-flight work; stable account/server/scope survive reloads.
    return JSON.stringify([account?.key, account?.scope, account?.serverUrl, preview, machineId, kind, featurePath, taskId]);
}
function entries() {
    const now = Date.now();
    return loadParsedCache().list.filter(entry => isFresh(entry, now));
}
export function readProjectCache<T>(key: string, schema: z.ZodType<T>): { value: T; savedAt: number; revision?: string } | null {
    const cache = loadParsedCache();
    const now = Date.now();
    let entry = cache.byKey.get(key);
    if (!entry) return null;
    if (!isFresh(entry, now)) {
        // Fallback preserves legacy behavior if raw storage contains duplicate keys `[expired, fresh]`.
        entry = cache.list.find(candidate => candidate.key === key && isFresh(candidate, now));
        if (!entry) return null;
    }
    const parsed = schema.safeParse(entry.value);
    return parsed.success ? { value: parsed.data, savedAt: entry.savedAt, revision: entry.revision } : null;
}
export function writeProjectCache<T>(key: string, value: T, revision?: string) {
    if (!accountRuntimeCurrent()) return;
    try {
        const history = projectHistorySchema.safeParse(value);
        const filteredValue = history.success
            ? { ...history.data, sessions: history.data.sessions.filter(session => !isProjectSessionDeleted(session.sessionId)) }
            : value;
        const normalizedJson = JSON.stringify(filteredValue);
        const normalizedValue = normalizedJson === undefined ? undefined : JSON.parse(normalizedJson);
        const next: CacheEntry[] = [
            ...entries().filter(entry => entry.key !== key),
            { key, value: normalizedValue, ...(revision !== undefined ? { revision } : {}), savedAt: Date.now() },
        ].slice(-40);
        let serialized = JSON.stringify(next);
        while (next.length && serialized.length > maxCharacters) { next.shift(); serialized = JSON.stringify(next); }
        saveProjectWorkspaceCache(serialized);
        parsedRawCache = serialized;
        parsedEntriesCache = next;
        parsedEntriesByKey = indexEntriesByKey(next);
    } catch { /* Storage quota/private mode must not turn a successful RPC into a failed read. */ }
}
