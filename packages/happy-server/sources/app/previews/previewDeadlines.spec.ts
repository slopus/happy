import { it, expect, vi } from 'vitest';
import { setPreviewDeadline, subscribeToPreviewDeadlines } from './previewDeadlines';

it('fires once at the published deadline and never rechecks the draft or completed job', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const stop = subscribeToPreviewDeadlines(run);
    try {
        setPreviewDeadline('a', new Date(Date.now() + 1000));
        setPreviewDeadline('a', new Date(Date.now() + 9000));
        setPreviewDeadline('a', new Date(Date.now() + 2000), true);
        vi.advanceTimersByTime(8999);
        expect(run).not.toHaveBeenCalled();
        vi.advanceTimersByTime(3600_000);
        expect(run).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
        setPreviewDeadline('b', new Date(Date.now() + 1000));
        stop();
        expect(vi.getTimerCount()).toBe(0);
    } finally { stop(); vi.useRealTimers(); }
});
