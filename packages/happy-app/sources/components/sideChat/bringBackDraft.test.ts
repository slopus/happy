import { describe, expect, it, vi } from 'vitest';
import { createBringBackDraftStore, formatBringBackMessage } from './bringBackDraft';

function memoryStore(account = { current: true }) {
    const db = new Map<string, string>();
    let seq = 0;
    const store = createBringBackDraftStore({
        read: id => db.get(id),
        write: (id, value) => { db.set(id, value); },
        newId: () => `bb-${++seq}`,
        now: () => 1000 + seq,
        isCurrent: () => account.current,
    });
    return { store, db };
}

describe('bringBackDraft', () => {
    it('adds, edits, switches variants, clears submitted, and restores snippets', () => {
        const { store } = memoryStore();
        const added = store.add('parent-1', {
            sourceSessionId: 'side-1',
            sourceTitle: '摘要 · Socket 排查',
            sourceAgentLabel: 'Codex',
            kind: 'summary',
            variants: {
                balanced: '• 原因：双重 Base64 膨胀\n• 方案：256KB 分片',
                compact: '双重 Base64 导致 1MB 断连，改 256KB 分片。',
                detailed: 'Q: 为什么断连\nfileIO.ts 改 256KB 分片，socket.ts 放宽 16MB',
            },
        });
        expect(store.getSnapshot('parent-1')).toHaveLength(1);
        expect(added.text).toContain('256KB');

        store.selectVariant('parent-1', added.id, 'compact');
        expect(store.getSnapshot('parent-1')[0].variant).toBe('compact');
        expect(store.getSnapshot('parent-1')[0].text).toBe('双重 Base64 导致 1MB 断连，改 256KB 分片。');

        store.updateText('parent-1', added.id, '我改过后的最终版本');
        const edited = store.getSnapshot('parent-1');
        expect(edited[0].text).toBe('我改过后的最终版本');
        expect(edited[0].revision).toBe(2);

        const formatted = formatBringBackMessage('按这个方案改吧', edited, '以下为从侧聊带回的结论背景：');
        expect(formatted.text).toContain('以下为从侧聊带回的结论背景：');
        expect(formatted.text).toContain('我改过后的最终版本');
        expect(formatted.text).toContain('按这个方案改吧');
        expect(formatted.displayText).toContain('📎 摘要 · Socket 排查');

        store.clearSubmitted('parent-1', edited);
        expect(store.getSnapshot('parent-1')).toHaveLength(0);

        store.restore('parent-1', edited);
        expect(store.getSnapshot('parent-1')).toEqual(edited);
    });

    it('isolates writes when account runtime changes', () => {
        const account = { current: true };
        const { store } = memoryStore(account);
        store.add('parent-1', {
            sourceSessionId: 'side-1',
            sourceTitle: '摘要',
            kind: 'summary',
            variants: { balanced: 'b', compact: 'c', detailed: 'd' },
        });
        account.current = false;
        expect(store.getSnapshot('parent-1')).toEqual([]);
        expect(() => store.remove('parent-1', 'bb-1')).toThrow('Account runtime changed');
    });

    it('rejects empty snippet bodies, updates text and variant atomically, and retires submitted snippets even if persistence throws', () => {
        const db = new Map<string, string>();
        let failWrite = false;
        let seq = 0;
        const store = createBringBackDraftStore({
            read: id => db.get(id),
            write: (id, value) => {
                if (failWrite) throw new Error('disk full');
                db.set(id, value);
            },
            newId: () => `bb-${++seq}`,
            now: () => 2000 + seq,
        });

        // Empty body rejected (R1-P2-4)
        expect(() => store.add('parent-1', {
            sourceSessionId: 'side-1',
            sourceTitle: '空结论',
            kind: 'single-reply',
            variants: { balanced: '   ', compact: '', detailed: '\n' },
        })).toThrow();

        // Atomic text + variant update (R1-P2-6)
        const item = store.add('parent-1', {
            sourceSessionId: 'side-1',
            sourceTitle: '摘要',
            kind: 'summary',
            variants: { balanced: 'balanced body', compact: 'compact body', detailed: 'detailed body' },
        });
        expect(item.variant).toBe('balanced');
        store.updateText('parent-1', item.id, 'custom compact edit', 'compact');
        const updated = store.getSnapshot('parent-1')[0];
        expect(updated.variant).toBe('compact');
        expect(updated.text).toBe('custom compact edit');
        expect(updated.revision).toBe(1);

        // Cleanup persistence failure still retires accepted snippets in memory and notifies listeners (R1-P1-10)
        const submitted = store.getSnapshot('parent-1');
        let notifications = 0;
        store.subscribe(() => { notifications++; });
        failWrite = true;
        expect(() => store.clearSubmitted('parent-1', submitted)).toThrow('disk full');
        expect(store.getSnapshot('parent-1')).toEqual([]);
        expect(notifications).toBe(1);
    });

    it('uses durable retirement receipts so failed primary storage never resurrects accepted pills on reload (R2-P1-9)', () => {
        const db = new Map<string, string>();
        let retired: Array<{ id: string; revision: number }> = [];
        let failWrite = false;
        let seq = 0;
        const makeStore = () => createBringBackDraftStore({
            read: id => db.get(id),
            write: (id, value) => {
                if (failWrite) throw new Error('idb failed');
                db.set(id, value);
            },
            readRetired: () => retired,
            recordRetired: entries => { retired = [...retired, ...entries]; },
            clearRetired: ids => {
                const set = new Set(ids);
                retired = retired.filter(e => !set.has(e.id));
            },
            newId: () => `bb-${++seq}`,
            now: () => 3000 + seq,
        });

        const first = makeStore();
        const item = first.add('parent-1', {
            sourceSessionId: 'side-1',
            sourceTitle: '已发送摘要',
            kind: 'summary',
            variants: { balanced: 'body', compact: 'body', detailed: 'body' },
        });
        const snapshot = first.getSnapshot('parent-1');

        // Primary write fails during clearSubmitted, leaving stale JSON in db
        failWrite = true;
        expect(() => first.clearSubmitted('parent-1', snapshot)).toThrow('idb failed');

        // Reload with fresh store instance: durable retirement receipt prevents resurrection!
        const reloaded = makeStore();
        expect(reloaded.getSnapshot('parent-1')).toEqual([]);

        // Explicit Take Back (restore) clears retired receipt so restored pill survives next reload
        failWrite = false;
        reloaded.restore('parent-1', snapshot);
        expect(makeStore().getSnapshot('parent-1').map(s => s.id)).toEqual([item.id]);
    });

    it('prunes confirmed receipts after durable commit, keeps unconfirmed receipts without eviction, and purges after auth freeze (R3-P1-8, R3-P2-5)', async () => {
        const storage = new Map<string, string>();
        let frozen = false;
        const mockLocalStorage = {
            getItem: (k: string) => storage.get(k) ?? null,
            setItem: (k: string, v: string) => { storage.set(k, v); },
            removeItem: (k: string) => { storage.delete(k); },
        };
        vi.stubGlobal('localStorage', mockLocalStorage);
        vi.doMock('@/auth/accountRuntime', () => ({
            accountRuntimeCurrent: () => !frozen,
            accountStorageId: (base: string) => `${base}-account-test`,
            getActiveAccountKey: () => 'acct-test',
        }));
        vi.resetModules();
        try {
            const receipts = await import('./bringBackReceipts');
            // Record 150 unconfirmed receipts -> NONE may be silently evicted
            const many = Array.from({ length: 150 }, (_, i) => ({ id: `bb-${i}`, revision: 0 }));
            expect(receipts.recordBringBackRetiredReceipts(many)).toBe(true);
            expect(receipts.readBringBackRetiredReceipts()).toHaveLength(150);

            // Confirming primary cleanup removes only confirmed receipts
            receipts.confirmBringBackRetiredReceipts(many.slice(0, 149));
            expect(receipts.readBringBackRetiredReceipts()).toEqual([{ id: 'bb-149', revision: 0 }]);

            // After logout auth freeze, purgeBringBackRetiredReceipts MUST still wipe localStorage (R3-P2-5)
            frozen = true;
            receipts.purgeBringBackRetiredReceipts();
            expect(storage.size).toBe(0);
        } finally {
            vi.doUnmock('@/auth/accountRuntime');
            vi.unstubAllGlobals();
        }
    });
});
