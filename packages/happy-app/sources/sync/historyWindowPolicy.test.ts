import { describe, expect, it } from 'vitest';
import { boundHistoryWindow, historyWindowBytes } from './historyWindowPolicy';
import type { HistoryWindow } from './localHistoryStore';

const fixture = (count: number, size = 0): HistoryWindow => ({
    messages: Array.from({ length: count }, (_, index) => ({ id: String(index + 1), seq: index + 1,
        content: { t: 'encrypted', c: 'x'.repeat(size) }, createdAt: index, updatedAt: index })),
    oldestSeq: 1, newestSeq: count, hasMoreOlder: false, hasMoreNewer: false, isAtLatest: true,
});

describe('Web history window policy', () => {
    it('retains a contiguous interval around the anchor with truthful reload flags', () => {
        const bounded = boundHistoryWindow(fixture(2000), { anchorSeq: 700 });
        expect(bounded.messages).toHaveLength(500);
        expect(bounded.messages.some(message => message.seq === 700)).toBe(true);
        expect(bounded.newestSeq! - bounded.oldestSeq!).toBe(499);
        expect(bounded).toMatchObject({ hasMoreOlder: true, hasMoreNewer: true, isAtLatest: false });
    });

    it('caps encrypted bytes even when the row count is small', () => {
        const bounded = boundHistoryWindow(fixture(20, 1024 * 1024));
        expect(bounded.messages).toHaveLength(3);
        expect(historyWindowBytes(bounded)).toBeLessThanOrEqual(8 * 1024 * 1024);
        expect(bounded).toMatchObject({ oldestSeq: 18, newestSeq: 20, hasMoreOlder: true, isAtLatest: true });
    });

    it('keeps one oversized reading anchor and does not hide either omitted side', () => {
        const window = fixture(3);
        window.messages[1].content.c = 'x'.repeat(5 * 1024 * 1024);
        const bounded = boundHistoryWindow(window, { anchorSeq: 2 });
        expect(bounded.messages).toEqual([window.messages[1]]);
        expect(bounded).toMatchObject({ oldestSeq: 2, newestSeq: 2, hasMoreOlder: true, hasMoreNewer: true, isAtLatest: false });
    });

    it('leaves slack after compaction so ordinary live appends need no replay', () => {
        const bounded = boundHistoryWindow(fixture(501), { compact: true });
        expect(bounded.messages).toHaveLength(400);
        expect(bounded).toMatchObject({ oldestSeq: 102, newestSeq: 501, isAtLatest: true });
    });

    it('keeps the visible live suffix across compaction and the final forward projection', () => {
        const readLiveStart = () => 35;
        const compacted = boundHistoryWindow(fixture(601), { compact: true, readLiveStart });
        expect(compacted).toMatchObject({ oldestSeq: 35, newestSeq: 601, hasMoreOlder: true, isAtLatest: true });
        expect(boundHistoryWindow(compacted, { readLiveStart })).toBe(compacted);
        expect(boundHistoryWindow(compacted, { compact: true, readLiveStart: () => 580 }).messages).toHaveLength(400);
    });

    it('keeps manual reading and explicit paging authoritative over live retention', () => {
        const readLiveStart = () => 1;
        const reading = boundHistoryWindow(fixture(700), { compact: true, anchorSeq: 20, readLiveStart });
        expect(reading).toMatchObject({ oldestSeq: 1, newestSeq: 400, isAtLatest: false, hasMoreNewer: true });
        const paging = boundHistoryWindow(fixture(700), { direction: 'older', anchorSeq: 150, readLiveStart });
        expect(paging).toMatchObject({ oldestSeq: 1, newestSeq: 500, isAtLatest: false });
    });

    it('respects the hard count and passive byte budgets even with a pinned live row', () => {
        const readLiveStart = () => 1;
        const long = boundHistoryWindow(fixture(5001), { compact: true, readLiveStart });
        expect(long).toMatchObject({ oldestSeq: 4602, newestSeq: 5001, isAtLatest: true });
        const heavy = boundHistoryWindow(fixture(600, 8192), { compact: true, readLiveStart });
        expect(historyWindowBytes(heavy)).toBeLessThanOrEqual(6 * 1024 * 1024);
        expect(heavy).toMatchObject({ newestSeq: 600, hasMoreOlder: true, isAtLatest: true });
    });

    it.each(['older', 'newer'] as const)('makes an oversized adjacent %s row reachable during explicit navigation', direction => {
        const window = fixture(3);
        const oversizedIndex = direction === 'older' ? 0 : 2;
        window.messages[oversizedIndex].content.c = 'x'.repeat(5 * 1024 * 1024);
        const bounded = boundHistoryWindow(window, { anchorSeq: 2, direction });
        expect(bounded.messages.map(message => message.id)).toEqual([String(oversizedIndex + 1)]);
        expect(bounded.messages[0]).toBe(window.messages[oversizedIndex]);
        expect(direction === 'older' ? bounded.hasMoreNewer : bounded.hasMoreOlder).toBe(true);
    });
});
