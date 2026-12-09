import type { ApiSessionSnapshot } from './apiTypes';

// Encrypted metadata and agent state make this much larger than a sidebar
// index: 200 production rows exceeded the existing whole-response deadline.
// Keep each response bounded while walking the entire authoritative catalog.
const DELETION_CATALOG_PAGE_SIZE = 10;
type DeletionCatalogPageOptions = { cursor?: string; limit: number };

/** Deletion preflight must inspect every encrypted metadata row, including
 * archived sessions beyond the sidebar's bounded initial page. */
export async function readSessionDeletionCatalog(
    readPage: (options: DeletionCatalogPageOptions) => Promise<{ sessions: ApiSessionSnapshot[]; hasNext: boolean; nextCursor: string | null }>,
    hydrate: (rows: ApiSessionSnapshot[]) => Promise<Array<{ id: string; metadata: unknown }>>,
    assertCurrent: () => void,
): Promise<string[]> {
    const ids = new Set<string>(), cursors = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
        assertCurrent();
        const page = await readPage({ ...(cursor ? { cursor } : {}), limit: DELETION_CATALOG_PAGE_SIZE });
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
