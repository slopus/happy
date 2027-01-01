// Workers receive a validated relative route. Handles and decoded bitmaps are
// scoped to this app, and the worker never receives an origin or credential.
export function createAvatars({context, invalidate}, read) {
    const entries = new Map();
    const idle = [];
    let sequence = 0, loading = 0, scheduled = false;

    function schedule() {
        if (scheduled) return;
        scheduled = true;
        queueMicrotask(pump);
    }

    function pump() {
        scheduled = false;
        for (const [handle, entry] of entries) {
            if (loading >= 2) return;
            if (!entry.queued) continue;
            entry.queued = false;
            loading++;
            let finished = false;
            entry.finish = bitmap => {
                if (finished) { bitmap?.close(); return; }
                finished = true;
                clearTimeout(entry.timer);
                const worker = entry.worker;
                if (worker && bitmap && entries.get(handle) === entry) {
                    worker.onmessage = worker.onerror = worker.onmessageerror = null;
                    idle.push(worker);
                } else worker?.terminate();
                entry.worker = entry.finish = null;
                loading--;
                if (bitmap && entries.get(handle) === entry) {
                    entry.bitmap = bitmap;
                    invalidate();
                } else bitmap?.close();
                schedule();
            };
            try {
                const worker = idle.pop() ?? new Worker(new URL('./avatar-worker.mjs', import.meta.url), {type: 'module'});
                entry.worker = worker;
                const finish = entry.finish;
                worker.onmessage = ({data}) => finish(data);
                worker.onerror = worker.onmessageerror = () => finish();
                entry.timer = setTimeout(() => finish(), 20000);
                worker.postMessage(entry.path);
            } catch { entry.finish(); }
        }
        // Reuse at most two workers during a burst and keep none after it settles.
        while (idle.length) idle.pop().terminate();
    }

    return {
        hb_avatar_prepare(p, n, tp, tn) {
            if (tn || !context || !invalidate || entries.size >= 192) return 0;
            let path;
            try {
                const input = read(p, n, 1024);
                const value = input.startsWith(location.origin + '/') ? input.slice(location.origin.length) : input;
                if (location.protocol !== 'https:' && !(location.protocol === 'http:' && location.hostname === '127.0.0.1')) return 0;
                if (!/^\/v0\/(?:node|(?:tasks|bots|sidebar\/folders|messaging\/channels)\/[a-z][a-z0-9]{1,95})\/avatar\?size=64&theme=(?:light|dark)$/.test(value)) return 0;
                path = value;
            } catch { return 0; }
            do { sequence = (sequence + 1) >>> 0; } while (!sequence || entries.has(sequence));
            entries.set(sequence, {path, queued: true});
            schedule();
            return sequence;
        },
        hb_avatar_release(handle) {
            const entry = entries.get(handle >>> 0);
            entries.delete(handle >>> 0);
            entry?.finish?.();
            entry?.bitmap?.close();
        },
        hb_avatar(handle, x, y, size, radius) {
            const bitmap = entries.get(handle >>> 0)?.bitmap;
            if (!bitmap || !Number.isFinite(size) || size <= 0 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) return 0;
            const ctx = context();
            if (!ctx) return 0;
            ctx.save();
            try {
                const mask = new Path2D();
                mask.roundRect(x, y, size, size, Math.max(0, Math.min(size / 2, radius)));
                ctx.clip(mask);
                ctx.drawImage(bitmap, x, y, size, size);
                return 1;
            } catch { return 0; }
            finally { ctx.restore(); }
        },
    };
}
