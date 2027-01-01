const limit = 1024 * 1024;
const rowPath = /^\/v0\/(?:node|(?:tasks|bots|sidebar\/folders|messaging\/channels)\/[a-z][a-z0-9]{1,95})\/avatar\?size=64&theme=(?:light|dark)$/;
const memberPath = /^\/v0\/users\/(?:[a-z][a-z0-9]{1,95}|ext_[a-z0-9]{1,64})\/photo$/;

export async function downloadAvatar(path, signal) {
    if (typeof path !== 'string' || !(rowPath.test(path) || memberPath.test(path))) throw Error();
    const response = await fetch(path, {
        method: 'GET', signal, mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: {Accept: 'image/png,image/jpeg,image/webp'}, referrerPolicy: 'no-referrer',
    });
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (response.status !== 200 || response.redirected || Number(response.headers.get('content-length')) > limit ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(mime)) throw Error();
    const reader = response.body.getReader();
    const data = new Uint8Array(limit);
    let count = 0;
    for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        if (count + value.length > limit) { await reader.cancel(); throw Error(); }
        data.set(value, count);
        count += value.length;
    }
    return {bytes:data.slice(0, count), mime};
}

export function createAvatars({context, invalidate, capture, current}, read) {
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
            if (!current(entry.permission)) return;
            entry.queued = false;
            loading++;
            let finished = false;
            entry.finish = bitmap => {
                if (finished) { bitmap?.close(); return; }
                finished = true;
                clearTimeout(entry.timer);
                entry.control?.abort();
                const worker = entry.worker;
                if (worker && bitmap && entries.get(handle) === entry) {
                    worker.onmessage = worker.onerror = worker.onmessageerror = null;
                    idle.push(worker);
                } else worker?.terminate();
                entry.worker = entry.finish = null;
                loading--;
                if (entries.get(handle) === entry) {
                    entry.complete = true;
                    entry.bitmap = bitmap;
                    invalidate();
                } else bitmap?.close();
                schedule();
            };
            try {
                const worker = idle.pop() ?? new Worker(new URL('./avatar-worker.mjs', import.meta.url), {type: 'module'});
                entry.worker = worker;
                const finish = entry.finish;
                worker.onmessage = async ({data}) => {
                    const valid = () => !finished && current(entry.permission);
                    if (!valid()) { data?.close?.(); return; }
                    try {
                        if (data?.step === 'download') {
                            if (entry.onlyLocal || entry.control) { finish(); return; }
                            entry.control = new AbortController();
                            const fresh = await downloadAvatar(entry.path, entry.control.signal);
                            if (valid()) worker.postMessage(fresh, [fresh.bytes.buffer]);
                        } else if (data?.step === 'store') {
                            if (!entry.control || entry.onlyLocal) { finish(); return; }
                            worker.postMessage(true);
                        } else finish(data);
                    } catch { finish(); }
                };
                worker.onerror = worker.onmessageerror = () => finish();
                entry.timer = setTimeout(() => finish(), 20000);
                worker.postMessage(entry.name ? {path:entry.path, name:entry.name, onlyLocal:entry.onlyLocal} : entry.path);
            } catch { entry.finish(); }
        }
        // Reuse at most two workers during a burst and keep none after it settles.
        while (idle.length) idle.pop().terminate();
    }

    function prepare(p, n, tp, tn, scope, onlyLocal) {
        if (tn || !context || !invalidate || entries.size >= 192) return 0;
        const permission = capture(onlyLocal);
        if (!permission) return 0;
        let path;
        try {
            const input = read(p, n, 1024);
            const value = input.startsWith(location.origin + '/') ? input.slice(location.origin.length) : input;
            if (location.protocol !== 'https:' && !(location.protocol === 'http:' && location.hostname === '127.0.0.1')) return 0;
            if (!rowPath.test(value) && !(scope && memberPath.test(value))) return 0;
            path = value;
        } catch { return 0; }
        do { sequence = (sequence + 1) >>> 0; } while (!sequence || entries.has(sequence));
        const name = scope && [scope.a, scope.s, path, scope.revision];
        entries.set(sequence, {path, name, onlyLocal, permission, queued:true});
        schedule();
        return sequence;
    }
    function release(handle) {
        const entry = entries.get(handle >>> 0);
        entries.delete(handle >>> 0);
        entry?.finish?.();
        entry?.bitmap?.close();
    }
    function revoke(a, s) {
        for (const [handle, {name}] of entries) {
            if (!a || name && name[0] === a && (!s || name[1] === s)) release(handle);
        }
    }
    return {
        revoke,
        hb_avatar_prepare(p, n, tp, tn) { return prepare(p, n, tp, tn); },
        hb_avatar_prepare_scoped(p, n, tp, tn, ap, an, sp, sn, rp, rn, onlyLocal) {
            try {
                const a = read(ap, an, 256), s = read(sp, sn, 2048), revision = read(rp, rn, 1024);
                if (!a || !s || !revision || a.includes('\0') || s.includes('\0') || revision.includes('\0') ||
                    (onlyLocal !== 0 && onlyLocal !== 1)) return 0;
                return prepare(p, n, tp, tn, {a, s, revision}, !!onlyLocal);
            } catch { return 0; }
        },
        hb_avatar_release:release,
        hb_avatar_state(handle) {
            const entry = entries.get(handle >>> 0);
            return entry?.bitmap ? 2 : entry && !entry.complete ? 1 : 0;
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
