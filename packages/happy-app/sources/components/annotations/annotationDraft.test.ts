import { describe, it, expect } from 'vitest';
import { createAnnotationDraftStore, fileAnnotationSourceId, formatAnnotatedMessage, type AnnotationSelection } from './annotationDraft';

const selection: AnnotationSelection = { messageId: 'reply-a', quote: 'same text', anchorText: 'same text', start: 0, end: 9 };
function fixture() {
    const disk = new Map<string, string>();
    let id = 0, current = true, fail = false;
    const create = () => createAnnotationDraftStore({ read: key => disk.get(key), write: (key, value) => { if (fail) throw Error('disk full'); disk.set(key, value); }, newId: () => `annotation-${++id}`, isCurrent: () => current });
    return { disk, create, stale: () => { current = false; }, fail: () => { fail = true; } };
}
describe('annotation draft ownership and submission', () => {
    it('restores saved comments per session and keeps identical passages distinct by location and message', () => {
        const f = fixture(), store = f.create();
        const first = store.add('a', selection);
        store.update('a', first.id, 'explain first');
        store.add('a', { ...selection, start: 20, end: 29 });
        store.add('a', { ...selection, messageId: 'reply-b' });
        expect(store.add('a', selection).id).toBe(first.id);
        expect(f.create().getSnapshot('a').map(a => a.comment)).toEqual(['explain first', '', '']);
        expect(store.getSnapshot('b')).toEqual([]);
        expect(fixture().create().getSnapshot('a')).toEqual([]);
    });
    it('clears only submitted versions, preserving edits and additions made during an async send', () => {
        const f = fixture(), store = f.create();
        const first = store.add('a', selection);
        store.add('a', { ...selection, messageId: 'second' });
        const snapshot = store.getSnapshot('a');
        store.update('a', first.id, 'newer comment');
        const third = store.add('a', { ...selection, messageId: 'third' });
        store.clearSubmitted('a', snapshot);
        expect(store.getSnapshot('a').map(a => [a.id, a.comment])).toEqual([[first.id, 'newer comment'], [third.id, '']]);
        expect(f.create().getSnapshot('a')).toEqual(store.getSnapshot('a'));
    });
    it('rejects stale-account writes and does not expose its cached drafts after account changes', () => {
        const f = fixture(), store = f.create();
        store.add('a', selection); f.stale();
        expect(store.getSnapshot('a')).toEqual([]);
        expect(() => store.add('a', selection)).toThrow('Account changed');
    });
    it('keeps the last saved version if persistence fails', () => {
        const f = fixture(), store = f.create(), item = store.add('a', selection);
        const before = store.getSnapshot('a'); f.fail();
        expect(() => store.update('a', item.id, 'not saved')).toThrow('disk full');
        expect(store.getSnapshot('a')).toBe(before);
        expect(f.create().getSnapshot('a')[0].comment).toBe('');
    });
    it('retires accepted versions in memory if cleanup persistence fails, retaining newer drafts', () => {
        const f = fixture(), store = f.create();
        store.add('a', selection);
        const submitted = store.getSnapshot('a');
        const newer = store.add('a', { ...selection, messageId: 'newer' });
        let notifications = 0;
        store.subscribe(() => { notifications++; });
        f.fail();
        expect(() => store.clearSubmitted('a', submitted)).toThrow('disk full');
        expect(store.getSnapshot('a').map(a => a.id)).toEqual([newer.id]);
        expect(notifications).toBe(1);
        // An entirely failing persistence layer cannot guarantee this across a
        // reload; the accepted-message warning explicitly discloses that limit.
        expect(f.create().getSnapshot('a')).toHaveLength(2);
    });
    it('treats corrupt or ambiguous persisted IDs as an empty cache', () => {
        const f = fixture(); f.disk.set('a', '{');
        expect(f.create().getSnapshot('a')).toEqual([]);
        const store = f.create(), item = store.add('b', selection);
        f.disk.set('c', JSON.stringify({ version: 1, items: [item, item] }));
        expect(f.create().getSnapshot('c')).toEqual([]);
    });
    it('keeps source/comment pairs and annotation-only payloads while preserving plain CLI commands', () => {
        const labels = { intro: 'Answer annotations', annotation: 'Annotation', quote: 'Selected text', comment: 'Comment', explain: 'Explain this passage', additional: 'Additional' };
        const store = fixture().create(), first = store.add('a', { ...selection, quote: 'line one\nline two' });
        store.update('a', first.id, 'my question');
        store.add('a', { ...selection, messageId: 'second' });
        const body = formatAnnotatedMessage('/status', store.getSnapshot('a'), labels);
        expect(body).toContain('> line one\n> line two\n\nComment\nmy question');
        expect(body).toContain('Annotation 2\nSelected text\n> same text\n\nComment\nExplain this passage');
        expect(body.startsWith('/')).toBe(false);
        expect(formatAnnotatedMessage('', store.getSnapshot('a'), labels)).not.toBe('');
        expect(formatAnnotatedMessage(' /status ', [], labels)).toBe(' /status ');
    });

    it('transfers selected annotations atomically between sessions and rolls back destination if source write fails', () => {
        const disk = new Map<string, string>();
        let id = 0;
        let failKey: string | null = null;
        const store = createAnnotationDraftStore({
            read: key => disk.get(key),
            write: (key, value) => {
                if (failKey === key) throw new Error('disk full');
                disk.set(key, value);
            },
            newId: () => `ann-${++id}`,
        });
        const a1 = store.add('main', selection, 'explain 1');
        const a2 = store.add('main', { ...selection, messageId: 'reply-b' }, 'explain 2');
        const a3 = store.add('main', { ...selection, messageId: 'reply-c' }, 'fix 3');

        const moved = store.transfer('main', 'side-1', [a1.id, a2.id]);
        expect(moved.map(item => item.id)).toEqual([a1.id, a2.id]);
        expect(store.getSnapshot('main').map(item => item.id)).toEqual([a3.id]);
        expect(store.getSnapshot('side-1').map(item => item.id)).toEqual([a1.id, a2.id]);

        // Simulate source write failure during transfer -> destination rolled back cleanly
        failKey = 'main';
        expect(() => store.transfer('main', 'side-1', [a3.id])).toThrow('disk full');
        expect(store.getSnapshot('main').map(item => item.id)).toEqual([a3.id]);
        expect(store.getSnapshot('side-1').map(item => item.id)).toEqual([a1.id, a2.id]);
        expect(JSON.parse(disk.get('side-1')!).items.map((item: any) => item.id)).toEqual([a1.id, a2.id]);
    });

    it('commits transferAtomic via a single durable writeBatch and notifies listeners only after commit resolves', async () => {
        const disk = new Map<string, string>();
        let id = 0;
        let failBatch = false;
        let releaseBatch: (() => void) | null = null;
        let batchCalls = 0;
        const store = createAnnotationDraftStore({
            read: key => disk.get(key),
            write: (key, value) => { disk.set(key, value); },
            writeBatch: async (entries) => {
                batchCalls++;
                if (releaseBatch !== null) {
                    await new Promise<void>(resolve => { releaseBatch = resolve; });
                }
                if (failBatch) throw new Error('idb transaction aborted');
                for (const entry of entries) disk.set(entry.sessionId, entry.value);
            },
            newId: () => `ann-${++id}`,
        });
        const a1 = store.add('main', selection, 'explain 1');
        const a2 = store.add('main', { ...selection, messageId: 'reply-b' }, 'explain 2');

        let listenerCalls = 0;
        store.subscribe(() => { listenerCalls++; });

        // Failed atomic batch must leave both cache and disk completely untouched and fire 0 notifications
        failBatch = true;
        await expect(store.transferAtomic('main', 'side-1', [a1.id])).rejects.toThrow('idb transaction aborted');
        expect(batchCalls).toBe(1);
        expect(listenerCalls).toBe(0);
        expect(store.getSnapshot('main').map(item => item.id)).toEqual([a1.id, a2.id]);
        expect(store.getSnapshot('side-1')).toEqual([]);
        expect(disk.get('side-1')).toBeUndefined();

        // Pending atomic batch must NOT mutate cache or fire listeners before commit resolves
        failBatch = false;
        let resolvePending!: () => void;
        releaseBatch = () => {};
        const pendingStore = createAnnotationDraftStore({
            read: key => disk.get(key),
            write: (key, value) => { disk.set(key, value); },
            writeBatch: async (entries) => {
                await new Promise<void>(resolve => { resolvePending = resolve; });
                for (const entry of entries) disk.set(entry.sessionId, entry.value);
            },
            newId: () => `ann-${++id}`,
        });
        let pendingNotifications = 0;
        pendingStore.subscribe(() => { pendingNotifications++; });
        const transferPromise = pendingStore.transferAtomic('main', 'side-1', [a1.id]);
        await Promise.resolve();
        expect(pendingNotifications).toBe(0);
        expect(pendingStore.getSnapshot('main').map(item => item.id)).toEqual([a1.id, a2.id]);
        expect(pendingStore.getSnapshot('side-1')).toEqual([]);

        resolvePending();
        const moved = await transferPromise;
        expect(moved.map(item => item.id)).toEqual([a1.id]);
        expect(pendingNotifications).toBe(1);
        expect(pendingStore.getSnapshot('main').map(item => item.id)).toEqual([a2.id]);
        expect(pendingStore.getSnapshot('side-1').map(item => item.id)).toEqual([a1.id]);
        expect(JSON.parse(disk.get('side-1')!).items.map((item: any) => item.id)).toEqual([a1.id]);
    });

    it('replays concurrent destination additions and source edits cleanly across an in-flight transferAtomic (R2-P0-3)', async () => {
        const disk = new Map<string, string>();
        let id = 0;
        let releaseBatch!: () => void;
        let abortBatch = false;
        const store = createAnnotationDraftStore({
            read: key => disk.get(key),
            write: (key, value) => { disk.set(key, value); },
            writeBatch: async (entries) => {
                await new Promise<void>(resolve => { releaseBatch = resolve; });
                if (abortBatch) throw new Error('batch aborted');
                for (const entry of entries) disk.set(entry.sessionId, entry.value);
            },
            newId: () => `ann-${++id}`,
        });
        const a1 = store.add('main', selection, 'move me');
        const a2 = store.add('main', { ...selection, messageId: 'reply-b' }, 'stay and edit');

        const inFlight = store.transferAtomic('main', 'side-1', [a1.id]);
        await Promise.resolve();

        // Concurrent mutations on BOTH destination and source while IndexedDB batch is in flight
        const destNew = store.add('side-1', { ...selection, messageId: 'reply-dest' }, 'added mid-transfer');
        store.update('main', a2.id, 'edited mid-transfer');

        releaseBatch();
        await inFlight;

        // Destination must contain BOTH the moved a1 AND the concurrently added destNew
        expect(store.getSnapshot('side-1').map(a => a.id)).toEqual([a1.id, destNew.id]);
        expect(JSON.parse(disk.get('side-1')!).items.map((a: any) => a.id)).toEqual([a1.id, destNew.id]);
        // Source must NOT duplicate a1 AND must preserve a2's mid-transfer edit
        expect(store.getSnapshot('main').map(a => [a.id, a.comment])).toEqual([[a2.id, 'edited mid-transfer']]);
        expect(JSON.parse(disk.get('main')!).items.map((a: any) => [a.id, a.comment])).toEqual([[a2.id, 'edited mid-transfer']]);

        // Now verify aborting a transfer STILL preserves a concurrent user edit without losing it
        abortBatch = true;
        const failing = store.transferAtomic('main', 'side-1', [a2.id]);
        await Promise.resolve();
        store.update('main', a2.id, 'edited during failed transfer');
        releaseBatch();
        await expect(failing).rejects.toThrow('batch aborted');
        expect(store.getSnapshot('main').map(a => [a.id, a.comment])).toEqual([[a2.id, 'edited during failed transfer']]);
        expect(store.getSnapshot('side-1').map(a => a.id)).toEqual([a1.id, destNew.id]);
    });

    it('routes mid-flight edits and removals of a moving annotation onto the destination key (R3-P0-1)', async () => {
        const disk = new Map<string, string>();
        let id = 0;
        let releaseBatch!: () => void;
        const store = createAnnotationDraftStore({
            read: key => disk.get(key),
            write: (key, value) => { disk.set(key, value); },
            writeBatch: async (entries) => {
                await new Promise<void>(resolve => { releaseBatch = resolve; });
                for (const entry of entries) disk.set(entry.sessionId, entry.value);
            },
            newId: () => `ann-${++id}`,
        });
        const a1 = store.add('main', selection, 'original comment');
        const a2 = store.add('main', { ...selection, messageId: 'reply-2' }, 'delete me mid-move');

        const inFlight = store.transferAtomic('main', 'side-1', [a1.id, a2.id]);
        await Promise.resolve();

        // Edit a1 and remove a2 on the source key while their move is awaiting IndexedDB commit
        store.update('main', a1.id, 'updated while moving');
        store.remove('main', a2.id);

        releaseBatch();
        await inFlight;

        expect(store.getSnapshot('main')).toEqual([]);
        expect(store.getSnapshot('side-1').map(a => [a.id, a.comment])).toEqual([[a1.id, 'updated while moving']]);
        expect(JSON.parse(disk.get('side-1')!).items.map((a: any) => [a.id, a.comment])).toEqual([[a1.id, 'updated while moving']]);
    });
});

describe('workspace file annotations', () => {
    const a = { path: '/work/first.md', hash: 'baseline-a' };
    const b = { path: '/work/second.md', hash: 'baseline-b' };
    const selected = (file: typeof a) => ({ ...selection, file, messageId: fileAnnotationSourceId(file) });
    it('persists multiple passages across files and keeps changed versions distinct', () => {
        const f = fixture(), store = f.create();
        const first = store.add('s', selected(a));
        store.update('s', first.id, 'Shorten this');
        store.add('s', { ...selected(a), start: 20, end: 29 });
        store.add('s', selected(b));
        store.add('s', selected({ ...a, hash: 'new-version' }));
        expect(store.add('s', selected(a)).id).toBe(first.id);
        expect(f.create().getSnapshot('s')).toHaveLength(4);
        expect(f.create().getSnapshot('s')[0]).toMatchObject({ file: a, comment: 'Shorten this' });
    });
    it('retains source identity in the payload and keeps baseline details out of display text', () => {
        const store = fixture().create();
        const first = store.add('s', selected(a));
        store.update('s', first.id, 'Shorten this');
        store.add('s', selected(b));
        const labels = { intro: 'Review annotations', annotation: 'Annotation', quote: 'Quote', comment: 'Comment', explain: 'Explain', additional: 'Additional', fileInstructions: 'Re-read the file', fileReview: 'Review this passage' };
        const payload = formatAnnotatedMessage('Apply together', store.getSnapshot('s'), labels);
        expect(payload).toContain(JSON.stringify({ ...a, renderedStart: 0, renderedEnd: 9 }));
        expect(payload).toContain('Shorten this');
        expect(payload).toContain('Review this passage');
        expect(payload).toContain('Re-read the file');
        const display = formatAnnotatedMessage('Apply together', store.getSnapshot('s'), labels, false);
        expect(display).toContain('work/first.md'); expect(display).toContain('work/second.md');
        expect(display).toContain('Shorten this'); expect(display).toContain('Apply together');
        expect(display).not.toContain('baseline-'); expect(display).not.toContain('renderedStart');
        expect(display).not.toContain('Re-read the file');
    });
    it('restores editable queued annotations without overwriting newer drafts', () => {
        const f = fixture(), store = f.create();
        const first = store.add('s', selected(a));
        store.update('s', first.id, 'Original comment');
        const submitted = store.getSnapshot('s');
        store.clearSubmitted('s', submitted);
        store.add('s', selected(b));
        store.restore('s', submitted);
        store.update('s', first.id, 'New comment');
        store.restore('s', submitted);
        expect(f.create().getSnapshot('s').map(a => a.comment)).toEqual(['', 'New comment']);
    });
    it('rejects persisted file metadata belonging to another source identity', () => {
        const f = fixture(), store = f.create();
        const item = store.add('s', selected(a));
        f.disk.set('s', JSON.stringify({ version: 1, items: [{ ...item, file: b }] }));
        expect(f.create().getSnapshot('s')).toEqual([]);
    });
});

it('saves a new file comment atomically and leaves no blank annotation if the write fails', () => {
    const f = fixture(), store = f.create();
    f.fail();
    expect(() => store.add('s', selection, 'Typed comment')).toThrow('disk full');
    expect(store.getSnapshot('s')).toEqual([]);
    expect(f.create().getSnapshot('s')).toEqual([]);
    const good = fixture().create();
    const item = good.add('s', selection, 'Typed comment');
    expect(item.comment).toBe('Typed comment');
    expect(good.getSnapshot('s')[0].comment).toBe('Typed comment');
});

describe('side-chat atomic transfer revalidation and stable annotation numbering (V2R2-P1-4, V2R2-P2-3)', () => {
    it('aborts transferAtomic without mutating either key when beforeWrite revalidation rejects at write time (V2R2-P1-4)', async () => {
        const disk = new Map<string, string>();
        let id = 0;
        let batchCalls = 0;
        const store = createAnnotationDraftStore({
            read: key => disk.get(key),
            write: (key, value) => { disk.set(key, value); },
            writeBatch: async (entries) => {
                batchCalls += 1;
                for (const entry of entries) disk.set(entry.sessionId, entry.value);
            },
            newId: () => `ann-${++id}`,
        });
        const a1 = store.add('draft-1', selection, 'keep safe');
        const moved = await store.transferAtomic('draft-1', 'retired-parent-exec', [a1.id], {
            beforeWrite: () => false,
        });
        expect(moved).toEqual([]);
        expect(batchCalls).toBe(0);
        expect(store.getSnapshot('draft-1').map(item => item.id)).toEqual([a1.id]);
        expect(store.getSnapshot('retired-parent-exec')).toEqual([]);
    });

    it('keeps #2 labeled Annotation 2 after moving #1 out and retains #1/#2 after returning #1 (V2R2-P2-3)', async () => {
        const tracker = await import('./annotationTransferTracker');
        const { createAnnotationReview } = await import('./annotationMessage');
        tracker.resetTransferredAnnotationsForTest();
        const store = fixture().create();
        const a1 = store.add('parent', { ...selection, messageId: 'm1' }, 'first');
        const a2 = store.add('parent', { ...selection, messageId: 'm2' }, 'second');

        const beforeMap = tracker.resolveMessageAnnotationNumbers(store.getSnapshot('parent'), [], 'parent');
        expect(beforeMap.get(a1.id)).toBe(1);
        expect(beforeMap.get(a2.id)).toBe(2);

        // Move #1 to Side Chat -> #2 stays #2 in both UI and outbound prompt/review
        tracker.pinAnnotationDisplayNumbers('parent', beforeMap);
        store.transfer('parent', 'side-draft', [a1.id]);
        tracker.recordTransferredAnnotations('parent', [{
            annotation: a1,
            number: 1,
            targetKey: 'side-draft',
            targetTitle: 'Side',
            tabId: 'tab-1',
        }]);
        const afterMoveMap = tracker.resolveMessageAnnotationNumbers(
            store.getSnapshot('parent'),
            tracker.getTransferredAnnotations('parent'),
            'parent',
        );
        expect(afterMoveMap.get(a2.id)).toBe(2);
        const labels = { intro: 'Intro', annotation: 'Annotation', quote: 'Quote', comment: 'Comment', explain: 'Explain', additional: 'Additional' };
        const outbound = formatAnnotatedMessage('Please explain #2', store.getSnapshot('parent'), labels, true, afterMoveMap);
        expect(outbound).toContain('Annotation 2\nQuote');
        expect(outbound).not.toContain('Annotation 1\nQuote');
        const review = createAnnotationReview('Please explain #2', store.getSnapshot('parent'), labels, afterMoveMap);
        expect(review?.items[0].number).toBe(2);

        // Returning #1 appends it after #2 in storage, yet sticky numbers keep #1 as 1 and #2 as 2
        store.transfer('side-draft', 'parent', [a1.id]);
        tracker.removeTransferredAnnotation('parent', a1.id);
        const afterReturnMap = tracker.resolveMessageAnnotationNumbers(
            store.getSnapshot('parent'),
            tracker.getTransferredAnnotations('parent'),
            'parent',
        );
        expect(afterReturnMap.get(a1.id)).toBe(1);
        expect(afterReturnMap.get(a2.id)).toBe(2);
    });

    it('uses unambiguous Annotation F1 and Annotation 1 headings for mixed file + message batches and round-trips legacy parser (V2R3-P2-4)', async () => {
        const { parseLegacyAnnotationReview } = await import('./parseLegacyAnnotationReview');
        const store = fixture().create();
        const file = { path: '/workspace/docs/plan.md', hash: 'abc123' };
        store.add('mixed', { ...selection, file, messageId: fileAnnotationSourceId(file), quote: 'File line' }, 'Check file');
        store.add('mixed', { ...selection, messageId: 'reply-1', quote: 'Message line' }, 'Check reply');

        const labels = {
            intro: 'Please answer each annotation below using its selected passage as context.',
            annotation: 'Annotation',
            quote: 'Selected text',
            comment: 'Your comment',
            explain: 'Explain',
            additional: 'Additional instructions',
        };
        const display = formatAnnotatedMessage('Summary', store.getSnapshot('mixed'), labels, false);
        expect(display).toContain('Annotation F1\n');
        expect(display).toContain('Annotation 1\n');
        expect(display.match(/^Annotation 1$/gm)).toHaveLength(1);
        expect(display.match(/^Annotation F1$/gm)).toHaveLength(1);

        const recovered = parseLegacyAnnotationReview(display);
        expect(recovered?.items).toHaveLength(2);
        expect(recovered?.items[0]).toMatchObject({ filePath: 'docs/plan.md', quote: 'File line', comment: 'Check file' });
        expect(recovered?.items[1]).toMatchObject({ quote: 'Message line', comment: 'Check reply' });
        expect(recovered?.text).toBe('Summary');
    });
});
