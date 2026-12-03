import { expect, it } from 'vitest';
import { boundHistoryWindow, historyWindowBytes } from './historyWindowPolicy';
import type { HistoryWindow } from './localHistoryStore';
const window = (count: number): HistoryWindow => ({ messages: Array.from({ length: count }, (_, i) => ({
    id: String(i + 1), seq: i + 1, createdAt: i, updatedAt: i, content: { t: 'encrypted', c: '' },
})), oldestSeq: 1, newestSeq: count, hasMoreOlder: false, hasMoreNewer: false, isAtLatest: true });
it('keeps the visible response when a sparse folded window preloads newer history', () => {
    const result = boundHistoryWindow(window(1000), { anchorSeq: 748, direction: 'newer',
        protectedRange: { firstSeq: 250, lastSeq: 748 } });
    expect(result.messages.some(row => row.seq === 461)).toBe(true);
    expect(result.oldestSeq).toBeLessThanOrEqual(250);
    expect(result.newestSeq).toBeGreaterThan(748);
    expect(result.messages.length).toBeLessThanOrEqual(5000);
});
it('does not grow ordinary dense windows whose visible rows fit inside the soft limit', () => {
    const result = boundHistoryWindow(window(1000), { anchorSeq: 748, direction: 'newer',
        protectedRange: { firstSeq: 680, lastSeq: 740 } });
    expect(result.messages).toHaveLength(500);
    expect(result.oldestSeq).toBeLessThanOrEqual(680);
    expect(result.newestSeq).toBeGreaterThan(748);
});
it('protects visible newer rows while loading older sparse history', () => {
    const result = boundHistoryWindow(window(1000), { anchorSeq: 500, direction: 'older',
        protectedRange: { firstSeq: 500, lastSeq: 991 } });
    expect(result.newestSeq).toBeGreaterThanOrEqual(991);
    expect(result.oldestSeq).toBeLessThan(500);
});
it('defers automatic navigation when the visible range fills the hard budget', () => {
    expect(() => boundHistoryWindow(window(5100), { anchorSeq: 5000, direction: 'newer',
        protectedRange: { firstSeq: 1, lastSeq: 5000 } })).toThrow('history-window-capacity');
    const continued = boundHistoryWindow(window(5100), { anchorSeq: 5000, direction: 'newer' });
    expect(continued.newestSeq).toBeGreaterThan(5000);
    expect(continued.messages.length).toBeLessThanOrEqual(5000);
    expect(historyWindowBytes(continued)).toBeLessThanOrEqual(8 * 1024 * 1024);
});
it('uses the remaining capacity instead of requiring room for an entire next page', () => {
    const result = boundHistoryWindow(window(5100), { anchorSeq: 4990, direction: 'newer',
        protectedRange: { firstSeq: 1, lastSeq: 4990 } });
    expect(result.oldestSeq).toBe(1);
    expect(result.newestSeq).toBe(5000);
});

it.each(['older', 'newer'] as const)('keeps an atomic heavy visible turn and advances a %s page without retaining unrelated offscreen rows', direction => {
    const candidate = window(500);
    candidate.messages[249].content.c = 'x'.repeat(4 * 1024 * 1024);
    const result = boundHistoryWindow(candidate, { anchorSeq: direction === 'older' ? 240 : 260, direction,
        protectedRange: { firstSeq: 240, lastSeq: 260 } });
    expect(result.oldestSeq).toBe(direction === 'older' ? 140 : 240);
    expect(result.newestSeq).toBe(direction === 'older' ? 260 : 360);
    expect(result.messages.filter(row => row.seq >= 240 && row.seq <= 260)).toHaveLength(21);
    expect(result.messages).toHaveLength(121);
    expect(historyWindowBytes(result)).toBeGreaterThan(8 * 1024 * 1024);
    expect(historyWindowBytes(result)).toBeLessThanOrEqual(32 * 1024 * 1024);
    expect(result).toMatchObject({ hasMoreOlder: true, hasMoreNewer: true, isAtLatest: false });
});

it.each(['older', 'newer'] as const)('includes an oversized immediate %s neighbor without evicting the visible anchor', direction => {
    const candidate = window(5);
    candidate.messages[direction === 'older' ? 1 : 3].content.c = 'x'.repeat(5 * 1024 * 1024);
    const result = boundHistoryWindow(candidate, { anchorSeq: 3, direction,
        protectedRange: { firstSeq: 3, lastSeq: 3 } });
    expect(result.messages.map(row => row.seq)).toEqual(direction === 'older' ? [1, 2, 3] : [3, 4, 5]);
    expect(historyWindowBytes(result)).toBeLessThanOrEqual(32 * 1024 * 1024);
});

it('keeps the atomic byte ceiling as an explicit capacity deferral', () => {
    const candidate = window(5);
    candidate.messages[2].content.c = 'x'.repeat(16 * 1024 * 1024);
    expect(() => boundHistoryWindow(candidate, { anchorSeq: 3, direction: 'newer',
        protectedRange: { firstSeq: 3, lastSeq: 3 } })).toThrow('history-window-capacity');
});

it('does not apply the atomic allowance to passive compaction', () => {
    const candidate = window(5);
    candidate.messages[2].content.c = 'x'.repeat(5 * 1024 * 1024);
    const result = boundHistoryWindow(candidate, { anchorSeq: 5, compact: true,
        protectedRange: { firstSeq: 3, lastSeq: 5 } });
    expect(result.messages.map(row => row.seq)).toEqual([4, 5]);
    expect(historyWindowBytes(result)).toBeLessThanOrEqual(6 * 1024 * 1024);
});
