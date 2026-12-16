import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiMessage, ApiSessionSnapshot } from './apiTypes';
import { MMKV } from '@/persistence/deviceStorage';
import {
    appendSessionWarmMessages,
    clearSessionWarmCache,
    createSessionWarmCacheAccountKey,
    loadSessionWarmCache,
    removeSessionFromWarmCache,
    removeSessionsFromWarmCache,
    saveSessionWarmLatestPage,
    saveSessionWarmSnapshots,
    saveSessionWarmMessageTimes,
    touchSessionWarmLatestPage,
} from './sessionWarmCache';

function snapshot(id: string, updatedAt: number): ApiSessionSnapshot {
    return {
        id, seq: updatedAt, metadata: `cipher-${id}`, metadataVersion: updatedAt,
        agentState: null, agentStateVersion: 0, dataEncryptionKey: `key-${id}`,
        active: true, activeAt: updatedAt, createdAt: 1, updatedAt,
    };
}

function message(seq: number): ApiMessage {
    return {
        id: `message-${seq}`, seq, localId: null,
        content: { t: 'encrypted', c: `cipher-${seq}` },
        createdAt: seq, updatedAt: seq,
    };
}

describe('session warm cache', () => {
    beforeEach(() => clearSessionWarmCache());

    it('restores only the matching account encrypted snapshots and latest pages', () => {
        saveSessionWarmSnapshots('account-a', [snapshot('one', 10)]);
        saveSessionWarmLatestPage('account-a', 'one', { messages: [message(10)], hasMore: true });

        expect(loadSessionWarmCache('account-a')).toMatchObject({
            snapshots: [{ id: 'one', metadata: 'cipher-one' }],
            latestPages: { one: { messages: [{ id: 'message-10' }], hasMore: true } },
        });
        expect(loadSessionWarmCache('account-b')).toEqual({ snapshots: [], latestPages: {} });
    });

    it('keeps only the three most recently cached message pages', () => {
        for (let index = 1; index <= 4; index += 1) {
            saveSessionWarmLatestPage('account-a', `session-${index}`, {
                messages: [message(index)], hasMore: false,
            });
        }

        expect(Object.keys(loadSessionWarmCache('account-a').latestPages)).toEqual([
            'session-2', 'session-3', 'session-4',
        ]);
    });

    it('refreshes latest-page recency even when incremental sync has no new messages', () => {
        for (const id of ['a', 'b', 'c']) {
            saveSessionWarmLatestPage('account-a', id, {
                messages: [message(1)], hasMore: false,
            });
        }

        touchSessionWarmLatestPage('account-a', 'a');
        saveSessionWarmLatestPage('account-a', 'd', {
            messages: [message(1)], hasMore: false,
        });

        expect(Object.keys(loadSessionWarmCache('account-a').latestPages)).toEqual(['a', 'c', 'd']);
    });

    it('isolates the same account id across canonical server origins', () => {
        const cloud = createSessionWarmCacheAccountKey('https://happy.example.com/api/', 'same-account');
        const selfHosted = createSessionWarmCacheAccountKey('https://self-hosted.example.com/', 'same-account');

        expect(cloud).toBe('https://happy.example.com|same-account');
        expect(selfHosted).toBe('https://self-hosted.example.com|same-account');
        expect(cloud).not.toBe(selfHosted);

        saveSessionWarmSnapshots(cloud, [snapshot('cloud-session', 1)]);
        expect(loadSessionWarmCache(selfHosted)).toEqual({ snapshots: [], latestPages: {} });
    });

    it('does not replace a newer snapshot with a lower sequence', () => {
        saveSessionWarmSnapshots('account-a', [snapshot('one', 20)]);
        saveSessionWarmSnapshots('account-a', [{ ...snapshot('one', 30), seq: 10 }]);

        expect(loadSessionWarmCache('account-a').snapshots[0]).toMatchObject({
            id: 'one', seq: 20, metadata: 'cipher-one',
        });
    });

    it('retains verified message time and latest ciphertext across delayed snapshots and reloads', () => {
        saveSessionWarmSnapshots('a', [snapshot('one', 1)]);
        appendSessionWarmMessages('a', 'one', [message(10)]);
        saveSessionWarmMessageTimes('a', 'one', { lastMessageAt: 50 });
        saveSessionWarmSnapshots('a', [{ ...snapshot('one', 20), lastMessageAt: 20, lastMessage: message(2) }]);
        const restored = loadSessionWarmCache('a').snapshots[0];
        expect(restored.lastMessageAt).toBe(50);
        expect(restored.lastMessage?.seq).toBe(10);
    });

    it('retains independent user ordering through stale snapshots and assistant tails', () => {
        saveSessionWarmSnapshots('a', [snapshot('one', 1)]);
        saveSessionWarmMessageTimes('a', 'one', { lastUserMessageAt: 50 });
        saveSessionWarmMessageTimes('a', 'one', { lastMessageAt: 900 });
        appendSessionWarmMessages('a', 'one', [message(1000)]);
        saveSessionWarmSnapshots('a', [{ ...snapshot('one', 20), lastUserMessageAt: 20 }]);
        expect(loadSessionWarmCache('a').snapshots[0]).toMatchObject({ lastUserMessageAt: 50, lastMessageAt: 900 });
    });

    it('advances the encrypted latest window without persisting decrypted content', () => {
        saveSessionWarmLatestPage('account-a', 'one', { messages: [message(10)], hasMore: true });
        appendSessionWarmMessages('account-a', 'one', [message(11), message(12)]);

        expect(loadSessionWarmCache('account-a').latestPages.one).toMatchObject({
            messages: [{ seq: 10 }, { seq: 11 }, { seq: 12 }],
            hasMore: true,
        });
    });

    it('retains history pagination after repeated increments trim the latest window', () => {
        saveSessionWarmLatestPage('a', 'one', { messages: [message(1)], hasMore: false });
        appendSessionWarmMessages('a', 'one', Array.from({ length: 100 }, (_, i) => message(i + 2)));
        appendSessionWarmMessages('a', 'one', [message(102)]);
        const page = loadSessionWarmCache('a').latestPages.one;
        expect(page.messages).toHaveLength(100);
        expect(page.messages[0].seq).toBe(3);
        expect(page.messages.at(-1)?.seq).toBe(102);
        expect(page.hasMore).toBe(true);
    });

    it('clears the previous account on account transition and clears all data on logout', () => {
        saveSessionWarmSnapshots('a', [snapshot('one', 1)]);
        loadSessionWarmCache('b');
        expect(loadSessionWarmCache('a').snapshots).toEqual([]);
        saveSessionWarmLatestPage('b', 'two', { messages: [message(1)], hasMore: false });
        clearSessionWarmCache();
        expect(loadSessionWarmCache('b').latestPages).toEqual({});
    });

    it('touches a revisited page even when incremental sync returns no messages', () => {
        for (const id of ['a', 'b', 'c']) {
            saveSessionWarmLatestPage('account', id, { messages: [message(1)], hasMore: false });
        }
        appendSessionWarmMessages('account', 'a', []);
        saveSessionWarmLatestPage('account', 'd', { messages: [message(1)], hasMore: false });
        expect(Object.keys(loadSessionWarmCache('account').latestPages).sort()).toEqual(['a', 'c', 'd']);
    });

    it('removes both snapshot and latest page when a session is deleted', () => {
        saveSessionWarmSnapshots('a', [snapshot('one', 1)]);
        saveSessionWarmLatestPage('a', 'one', { messages: [message(1)], hasMore: false });

        removeSessionFromWarmCache('a', 'one');

        expect(loadSessionWarmCache('a')).toEqual({ snapshots: [], latestPages: {} });
    });
});


it('removes a tombstone batch in one cache pass and never rewrites absent IDs', () => {
    clearSessionWarmCache();
    saveSessionWarmSnapshots('batch', [snapshot('keep', 1), snapshot('remove', 2)]);
    saveSessionWarmLatestPage('batch', 'keep', { messages: [message(1)], hasMore: false });
    const stringify = vi.spyOn(JSON, 'stringify');
    const parse = vi.spyOn(JSON, 'parse');
    removeSessionsFromWarmCache('batch', ['remove', ...Array.from({ length: 500 }, (_, i) => `absent-${i}`)]);
    expect(stringify.mock.calls.filter(([value]) => (value as any)?.accountId === 'batch')).toHaveLength(1);
    stringify.mockClear(); parse.mockClear();
    for (let i = 0; i < 10; i++) removeSessionsFromWarmCache('batch', ['remove', 'never-present']);
    expect(stringify.mock.calls.filter(([value]) => (value as any)?.accountId === 'batch')).toHaveLength(0);
    expect(parse).not.toHaveBeenCalled();
    stringify.mockRestore(); parse.mockRestore();
    expect(loadSessionWarmCache('batch').snapshots.map(row => row.id)).toEqual(['keep']);
    expect(loadSessionWarmCache('batch').latestPages.keep.messages).toHaveLength(1);
});

it('retries a deletion after a failed disk write without poisoning the committed decode', () => {
    clearSessionWarmCache();
    saveSessionWarmSnapshots('disk-failure', [snapshot('remove', 1)]);
    const original = MMKV.prototype.set;
    let failed = false;
    const writes = vi.spyOn(MMKV.prototype, 'set').mockImplementation(function (this: MMKV, key, value) {
        if (key === 'encrypted-wire-v1' && !failed) { failed = true; throw new Error('disk unavailable'); }
        return original.call(this, key, value);
    });
    try {
        removeSessionFromWarmCache('disk-failure', 'remove');
        expect(loadSessionWarmCache('disk-failure').snapshots.map(row => row.id)).toEqual(['remove']);
        removeSessionFromWarmCache('disk-failure', 'remove');
        expect(loadSessionWarmCache('disk-failure').snapshots).toEqual([]);
        expect(writes.mock.calls.filter(([key]) => key === 'encrypted-wire-v1')).toHaveLength(2);
    } finally { writes.mockRestore(); }
});

it('keeps an already loaded snapshot stable across later cache commits', () => {
    clearSessionWarmCache();
    saveSessionWarmSnapshots('stable-reader', [snapshot('one', 1)]);
    saveSessionWarmLatestPage('stable-reader', 'one', { messages: [message(1)], hasMore: false });
    const previous = loadSessionWarmCache('stable-reader');
    saveSessionWarmMessageTimes('stable-reader', 'one', { lastMessageAt: 50 });
    appendSessionWarmMessages('stable-reader', 'one', [message(2)]);
    removeSessionFromWarmCache('stable-reader', 'one');
    expect(previous.snapshots[0]).toMatchObject({ seq: 1, lastMessage: { seq: 1 } });
    expect(previous.snapshots[0].lastMessageAt).toBeUndefined();
    expect(previous.latestPages.one.messages.map(row => row.seq)).toEqual([1]);
    expect(loadSessionWarmCache('stable-reader')).toEqual({ snapshots: [], latestPages: {} });
});

it('persists both verified clocks with their encrypted page in one write, including older pages', () => {
    clearSessionWarmCache();
    saveSessionWarmSnapshots('times', [snapshot('one', 1)]);
    const writes = vi.spyOn(MMKV.prototype, 'set');
    try {
        saveSessionWarmLatestPage('times', 'one', { messages: [message(5)], hasMore: true },
            { lastMessageAt: 50, lastUserMessageAt: 20 });
        expect(loadSessionWarmCache('times').snapshots[0]).toMatchObject({
            lastMessageAt: 50, lastUserMessageAt: 20, lastMessage: { seq: 5 },
        });
        appendSessionWarmMessages('times', 'one', [message(3)], { lastMessageAt: 30, lastUserMessageAt: 25 });
        expect(loadSessionWarmCache('times').snapshots[0]).toMatchObject({
            lastMessageAt: 50, lastUserMessageAt: 25, lastMessage: { seq: 5 },
        });
        expect(writes.mock.calls.filter(([key]) => key === 'encrypted-wire-v1')).toHaveLength(2);
    } finally {
        writes.mockRestore();
    }
});
