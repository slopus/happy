import { describe, expect, it, vi } from 'vitest';
import { readSessionDeletionCatalog } from './sessionDeletionCatalog';

const row = (id: string) => ({ id }) as any;
describe('complete deletion catalog', () => {
    it('reads every keyset page including archived sessions beyond 150 initial entries', async () => {
        const first = Array.from({ length: 200 }, (_, i) => row(`session-${i}`));
        const read = vi.fn().mockResolvedValueOnce({ sessions: first, hasNext: true, nextCursor: 'cursor-old' })
            .mockResolvedValueOnce({ sessions: [row('archived-dependent')], hasNext: false, nextCursor: null });
        const hydrate = vi.fn(async rows => rows.map((value: any) => ({ ...value, metadata: { path: '/project' } })));
        const ids = await readSessionDeletionCatalog(read, hydrate, () => {});
        expect(ids).toHaveLength(201);
        expect(ids.at(-1)).toBe('archived-dependent');
        expect(read.mock.calls).toEqual([[undefined], ['cursor-old']]);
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
