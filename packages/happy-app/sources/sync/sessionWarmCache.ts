import { MMKV } from '@/persistence/deviceStorage';
import { accountStorageId } from '@/auth/accountRuntime';
import { z } from 'zod';
import { ApiMessageSchema, ApiSessionSnapshotSchema, type ApiMessage, type ApiSessionSnapshot } from './apiTypes';
import { sessionHistoryPageCache } from './sessionHistoryPageCache';
import { mergeLastMessageAt } from '@/utils/sessionActivity';

const cacheStorage = new MMKV({ id: accountStorageId('session-warm-cache')! });
const CACHE_KEY = 'encrypted-wire-v1';
const MAX_SNAPSHOTS = 150;
const MAX_LATEST_PAGES = 3;

export function createSessionWarmCacheAccountKey(serverUrl: string, accountId: string): string {
    let serverOrigin: string;
    try {
        serverOrigin = new URL(serverUrl).origin;
    } catch {
        serverOrigin = serverUrl.trim().replace(/\/+$/, '');
    }
    return `${serverOrigin}|${accountId}`;
}

const latestPageSchema = z.object({
    messages: z.array(ApiMessageSchema),
    hasMore: z.boolean(),
});

const warmCacheSchema = z.object({
    version: z.literal(1),
    accountId: z.string(),
    snapshots: z.array(ApiSessionSnapshotSchema),
    latestPages: z.record(z.string(), latestPageSchema),
    latestOrder: z.array(z.string()),
});

type LatestPage = { messages: ApiMessage[]; hasMore: boolean };
type WarmCache = z.infer<typeof warmCacheSchema>;

const emptyCache = (accountId: string): WarmCache => ({
    version: 1,
    accountId,
    snapshots: [],
    latestPages: {},
    latestOrder: [],
});

let decoded: { encoded: string; cache: WarmCache } | undefined;

function read(accountId: string): WarmCache {
    try {
        const encoded = cacheStorage.getString(CACHE_KEY);
        if (!encoded) { decoded = undefined; return emptyCache(accountId); }
        if (decoded?.encoded === encoded && decoded.cache.accountId === accountId) return decoded.cache;
        const parsed = warmCacheSchema.safeParse(JSON.parse(encoded));
        if (!parsed.success || parsed.data.accountId !== accountId) {
            clearSessionWarmCache();
            return emptyCache(accountId);
        }
        decoded = { encoded, cache: parsed.data };
        return parsed.data;
    } catch {
        return emptyCache(accountId);
    }
}

function write(cache: WarmCache): void {
    // Disk quota/private browsing failures must never interrupt live sync.
    try {
        const encoded = JSON.stringify(cache);
        cacheStorage.set(CACHE_KEY, encoded);
        decoded = { encoded, cache };
    } catch { /* optional cache */ }
}

export function loadSessionWarmCache(accountId: string): {
    snapshots: ApiSessionSnapshot[];
    latestPages: Record<string, LatestPage>;
} {
    const cache = read(accountId);
    return { snapshots: cache.snapshots, latestPages: cache.latestPages };
}

export function saveSessionWarmSnapshots(accountId: string, snapshots: ApiSessionSnapshot[]): void {
    const cache = read(accountId);
    const byId = new Map(cache.snapshots.map((snapshot) => [snapshot.id, snapshot]));
    for (const snapshot of snapshots) {
        const existing = byId.get(snapshot.id);
        if (!existing || snapshot.seq > existing.seq
            || (snapshot.seq === existing.seq && snapshot.updatedAt >= existing.updatedAt)) {
            byId.set(snapshot.id, { ...snapshot, lastMessageAt: mergeLastMessageAt(existing?.lastMessageAt, snapshot.lastMessageAt),
                lastUserMessageAt: mergeLastMessageAt(existing?.lastUserMessageAt, snapshot.lastUserMessageAt),
                lastMessage: (existing?.lastMessage?.seq ?? -1) > (snapshot.lastMessage?.seq ?? -1) ? existing?.lastMessage : snapshot.lastMessage });
        } else {
            byId.set(snapshot.id, { ...existing, lastMessageAt: mergeLastMessageAt(existing.lastMessageAt, snapshot.lastMessageAt),
                lastUserMessageAt: mergeLastMessageAt(existing.lastUserMessageAt, snapshot.lastUserMessageAt) });
        }
    }
    const nextSnapshots = [...byId.values()]
        .sort((a, b) => b.activeAt - a.activeAt)
        .slice(0, MAX_SNAPSHOTS);
    write({ ...cache, snapshots: nextSnapshots });
}

export type SessionMessageTimes = { lastMessageAt?: number; lastUserMessageAt?: number };

// Merge verified clocks and ciphertext together so a page never serializes
// the entire warm cache separately for each clock and again for the page.
function advanceSnapshotMessageTime(
    cache: WarmCache,
    sessionId: string,
    messages: readonly ApiMessage[],
    times?: SessionMessageTimes,
): WarmCache {
    const snapshot = cache.snapshots.find(item => item.id === sessionId);
    if (!snapshot) return cache;
    let next = snapshot;
    for (const field of ['lastMessageAt', 'lastUserMessageAt'] as const) {
        const at = times?.[field];
        if (at !== undefined && at > (snapshot[field] ?? -1)) next = { ...next, [field]: at };
    }
    for (const message of messages) {
        if (message.seq > (next.lastMessage?.seq ?? -1)) {
            next = { ...next, lastMessage: message, seq: Math.max(next.seq, message.seq) };
        }
    }
    return next === snapshot ? cache : { ...cache, snapshots: cache.snapshots.map(item => item === snapshot ? next : item) };
}

export function saveSessionWarmMessageTimes(accountId: string, sessionId: string, times: SessionMessageTimes): void {
    if (times.lastMessageAt === undefined && times.lastUserMessageAt === undefined) return;
    const cache = read(accountId);
    const next = advanceSnapshotMessageTime(cache, sessionId, [], times);
    if (next !== cache) write(next);
}

export function saveSessionWarmLatestPage(
    accountId: string,
    sessionId: string,
    page: LatestPage,
    times?: SessionMessageTimes,
): void {
    const cache = advanceSnapshotMessageTime(read(accountId), sessionId, page.messages, times);
    const latestPages = { ...cache.latestPages, [sessionId]: {
        messages: [...page.messages].sort((a, b) => a.seq - b.seq).slice(-100),
        hasMore: page.hasMore || page.messages.length > 100,
    } };
    const latestOrder = [...cache.latestOrder.filter((id) => id !== sessionId), sessionId];
    while (latestOrder.length > MAX_LATEST_PAGES) {
        const evicted = latestOrder.shift();
        if (evicted) delete latestPages[evicted];
    }
    write({ ...cache, latestPages, latestOrder });
}

export function appendSessionWarmMessages(accountId: string, sessionId: string, messages: ApiMessage[], times?: SessionMessageTimes): void {
    const previous = read(accountId);
    const cache = advanceSnapshotMessageTime(previous, sessionId, messages, times);
    const existing = cache.latestPages[sessionId];
    if (!existing) { if (cache !== previous) write(cache); return; }
    const bySeq = new Map(existing.messages.map((message) => [message.seq, message]));
    for (const message of messages) bySeq.set(message.seq, message);
    const page = {
        messages: [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-100),
        hasMore: existing.hasMore || bySeq.size > 100,
    };
    write({ ...cache, latestPages: { ...cache.latestPages, [sessionId]: page },
        latestOrder: [...cache.latestOrder.filter((id) => id !== sessionId), sessionId] });
}

export function touchSessionWarmLatestPage(accountId: string, sessionId: string): void {
    const cache = read(accountId);
    if (!cache.latestPages[sessionId]) return;
    if (cache.latestOrder.at(-1) === sessionId) return;
    write({ ...cache, latestOrder: [...cache.latestOrder.filter((id) => id !== sessionId), sessionId] });
}

export function removeSessionFromWarmCache(accountId: string, sessionId: string): void {
    removeSessionsFromWarmCache(accountId, [sessionId]);
}

/** One read/filter/write for an entire authoritative tombstone batch. */
export function removeSessionsFromWarmCache(accountId: string, sessionIds: readonly string[]): void {
    if (!sessionIds.length) return;
    const ids = new Set(sessionIds);
    for (const id of ids) sessionHistoryPageCache.remove(accountId, id);
    const cache = read(accountId);
    const snapshots = cache.snapshots.filter(snapshot => !ids.has(snapshot.id));
    const latestOrder = cache.latestOrder.filter(id => !ids.has(id));
    const pagesRemoved = Object.keys(cache.latestPages).filter(id => ids.has(id));
    if (snapshots.length === cache.snapshots.length && latestOrder.length === cache.latestOrder.length && !pagesRemoved.length) return;
    const latestPages = { ...cache.latestPages };
    for (const id of pagesRemoved) delete latestPages[id];
    // Keep the committed decode and previously returned readers untouched if
    // persistence fails; a repeated tombstone must still retry its disk write.
    write({ ...cache, snapshots, latestOrder, latestPages });
}

export function clearSessionWarmCache(): void {
    decoded = undefined;
    sessionHistoryPageCache.clear();
    try { cacheStorage.delete(CACHE_KEY); } catch { /* optional cache */ }
}
