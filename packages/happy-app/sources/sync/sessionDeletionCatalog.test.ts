import { describe, expect, it, vi } from 'vitest';
import { readSessionDeletionCatalog } from './sessionDeletionCatalog';

const row = (id: string) => ({ id }) as any;
describe('complete deletion catalog', () => {
    it('reads every keyset page including archived sessions beyond 150 initial entries', async () => {
        const catalog = [...Array.from({ length: 200 }, (_, i) => row(`session-${i}`)), row('archived-dependent')];
        const read = vi.fn(async ({ cursor, limit }: { cursor?: string; limit: number }) => {
            // Model the server's keyset contract: it returns at most the
            // requested page, including the archived tail on a later page.
            const start = cursor ? catalog.findIndex(value => value.id === cursor) + 1 : 0;
            const sessions = catalog.slice(start, start + limit);
            const hasNext = start + sessions.length < catalog.length;
            return { sessions, hasNext, nextCursor: hasNext ? sessions.at(-1)!.id : null };
        });
        const hydrate = vi.fn(async rows => rows.map((value: any) => ({ ...value, metadata: { path: '/project' } })));
        const ids = await readSessionDeletionCatalog(read, hydrate, () => {});
        expect(ids).toHaveLength(201);
        expect(ids.at(-1)).toBe('archived-dependent');
        expect(read).toHaveBeenCalledTimes(21);
        expect(read.mock.calls.every(([options]) => options.limit <= 10)).toBe(true);
        expect(read.mock.calls[0][0]).toEqual({ limit: 10 });
        expect(read.mock.calls[1][0]).toEqual({ limit: 10, cursor: 'session-9' });
    });
    it('does not treat a skipped encrypted row as a complete catalog', async () => {
        await expect(readSessionDeletionCatalog(async () => ({ sessions: [row('corrupt')], hasNext: false, nextCursor: null }),
            async () => [], () => {})).rejects.toThrow('catalog-unreadable');
    });
    it('fails closed if paging is unsupported or its cursor repeats', async () => {
        await expect(readSessionDeletionCatalog(async () => { throw new Error('HTTP 404'); }, async () => [], () => {}))
            .rejects.toThrow('HTTP 404');
        let page = 0;
        await expect(readSessionDeletionCatalog(async () => ({ sessions: [row(`row-${page++}`)], hasNext: true, nextCursor: 'same' }),
            async rows => rows.map(value => ({ ...value, metadata: {} })), () => {})).rejects.toThrow('invalid-cursor');
    });
    it('checks account ownership after the page response before hydration', async () => {
        let valid = true;
        const hydrate = vi.fn();
        await expect(readSessionDeletionCatalog(async () => { valid = false; return { sessions: [], hasNext: false, nextCursor: null }; },
            hydrate, () => { if (!valid) throw new Error('changed account'); })).rejects.toThrow('changed account');
        expect(hydrate).not.toHaveBeenCalled();
    });
});
