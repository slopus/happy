import { describe, expect, it, vi } from 'vitest';
import { uploadPortableContextChunks } from './uploadPortableContextChunks';

function deferred() {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

describe('portable history transfer', () => {
    it('overlaps latency with at most eight writes and reassembles Unicode history exactly despite out-of-order completion', async () => {
        const text = '中🙂'.repeat(180_000);
        const gate = deferred();
        const received = new Map<number, string>();
        let active = 0, peak = 0;
        const operation = uploadPortableContextChunks(text, async (index, chunk) => {
            peak = Math.max(peak, ++active);
            await gate.promise;
            if (index % 2 === 0) await Promise.resolve();
            received.set(index, chunk);
            active--;
        }, () => {});
        expect(peak).toBe(8);
        gate.resolve();
        expect(await operation).toBe(Math.ceil(text.length / 48_000));
        expect(peak).toBe(8);
        expect([...received.entries()].sort(([a], [b]) => a - b).map(([, chunk]) => chunk).join('')).toBe(text);
        expect([...received.values()].every(chunk => chunk.length <= 48_000)).toBe(true);
    });

    it('drains all in-flight writes and stops issuing chunks after a failed acknowledgement', async () => {
        const first = deferred(), rest = deferred();
        let active = 0;
        const append = vi.fn(async (index: number) => {
            active++;
            try { await (index === 0 ? first.promise : rest.promise); } finally { active--; }
        });
        let settled = false;
        const result = uploadPortableContextChunks('x'.repeat(48_000 * 20), append, () => {})
            .then(() => undefined, error => error).finally(() => { settled = true; });
        first.reject(new Error('write-ack-failed'));
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        expect(settled).toBe(false);
        expect(active).toBe(7);
        rest.resolve();
        expect((await result)?.message).toBe('write-ack-failed');
        expect(active).toBe(0);
        expect(append).toHaveBeenCalledTimes(8);
    });

    it('stops transfer when the source scope changes before a chunk acknowledgement', async () => {
        const gate = deferred();
        let current = true;
        const append = vi.fn(() => gate.promise);
        const result = uploadPortableContextChunks('x'.repeat(48_000 * 20), append,
            () => { if (!current) throw new Error('source-changed'); });
        current = false; gate.resolve();
        await expect(result).rejects.toThrow('source-changed');
        expect(append).toHaveBeenCalledTimes(8);
    });
});
