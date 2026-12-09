import type { ApiSessionSnapshot } from './apiTypes';

/** Deletion preflight must inspect every encrypted metadata row, including
 * archived sessions beyond the sidebar's bounded initial page. */
export async function readSessionDeletionCatalog(
    readPage: (cursor?: string) => Promise<{ sessions: ApiSessionSnapshot[]; hasNext: boolean; nextCursor: string | null }>,
    hydrate: (rows: ApiSessionSnapshot[]) => Promise<Array<{ id: string; metadata: unknown }>>,
    assertCurrent: () => void,
): Promise<string[]> {
    const ids = new Set<string>(), cursors = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
        assertCurrent();
        const page = await readPage(cursor);
        assertCurrent();
        if (page.sessions.some(row => ids.has(row.id)) || new Set(page.sessions.map(row => row.id)).size !== page.sessions.length) {
            throw new Error('dependent-history-catalog-changed');
        }
        const hydrated = await hydrate(page.sessions);
        assertCurrent();
        if (page.sessions.some(row => !hydrated.some(value => value.id === row.id && value.metadata))) {
            throw new Error('dependent-history-catalog-unreadable');
        }
        for (const row of page.sessions) ids.add(row.id);
        if (!page.hasNext) return [...ids];
        if (!page.nextCursor || cursors.has(page.nextCursor) || page.sessions.length === 0) {
            throw new Error('dependent-history-catalog-invalid-cursor');
        }
        cursor = page.nextCursor; cursors.add(cursor);
    }
}
