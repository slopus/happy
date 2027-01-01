const MiB = 1024 * 1024;
const rowPath = /^\/v0\/(?:node|(?:tasks|bots|sidebar\/folders|messaging\/channels)\/[a-z][a-z0-9]{1,95})\/avatar\?size=64&theme=(?:light|dark)$/;
const memberPath = /^\/v0\/users\/(?:[a-z][a-z0-9]{1,95}|ext_[a-z0-9]{1,64})\/photo$/;

export function isServerPicture(path, name) {
    return !!name && name[2] === path && rowPath.test(path) && path.startsWith('/v0/node/');
}

export async function downloadAvatar(path, signal, name) {
    if (typeof path !== 'string' || !(rowPath.test(path) || memberPath.test(path))) throw Error();
    const server = isServerPicture(path, name);
    const limit = server ? 8 * MiB : MiB;
    const response = await fetch(path, {
        method: 'GET', signal, mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: {Accept: server ? 'image/png,image/jpeg,image/webp,image/gif' : 'image/png,image/jpeg,image/webp'}, referrerPolicy: 'no-referrer',
    });
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const length = Number(response.headers.get('content-length'));
    if (response.status !== 200 || response.redirected || length > limit ||
        !(['image/png', 'image/jpeg', 'image/webp'].includes(mime) || server && mime === 'image/gif')) throw Error();
    const reader = response.body.getReader();
    let data = new Uint8Array(Math.min(length > 0 ? length : 16384, 65536));
    let count = 0;
    for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        if (count + value.length > limit) { await reader.cancel(); throw Error(); }
        if (count + value.length > data.length) {
            const larger = new Uint8Array(Math.min(limit, Math.max(count + value.length, data.length * 2)));
            larger.set(data);
            data = larger;
        }
        data.set(value, count);
        count += value.length;
    }
    return {bytes:data.subarray(0, count), mime};
}

// Validate the complete coefficient stream before scheduling a preview.
export function thumbInfo(value) {
    if (!value || value.length > 36 || !/^[A-Za-z0-9_+/-]+={0,2}$/.test(value)) return null;
    let normalized = value.replaceAll('-', '+').replaceAll('_', '/');
    if (normalized.length % 4 && normalized.includes('=')) return null;
    normalized += '='.repeat((4 - normalized.length % 4) % 4);
    let raw;
    try { raw = atob(normalized); } catch { return null; }
    if (raw.length < 6 || btoa(raw) !== normalized) return null;
    const b = Uint8Array.from(raw, ch => ch.charCodeAt(0));
    const alpha = !!(b[2] & 128), landscape = !!(b[4] & 128);
    const long = alpha ? 5 : 7, short = b[3] & 7;
    if (!short || short > long) return null;
    const w = landscape ? long : short, h = landscape ? short : long;
    const nx = Math.max(w, 3), ny = Math.max(h, 3);
    let terms = 10 + (alpha ? 14 : 0);
    for (let y = 0; y < ny; y++) for (let x = +!y; x * ny < nx * (ny - y); x++) terms++;
    if (b.length !== 5 + Number(alpha) + Math.ceil(terms / 2)) return null;
    return {b, alpha, nx, ny, width:Math.round(32 * w / long), height:Math.round(32 * h / long)};
}

export function decodeThumb({b, alpha, nx, ny, width, height}) {
    const head = b[0] | b[1] << 8 | b[2] << 16, color = b[3] | b[4] << 8;
    const dc = [(head & 63) / 63, (head >> 6 & 63) / 31.5 - 1, (head >> 12 & 63) / 31.5 - 1,
        alpha ? (b[5] & 15) / 15 : 1];
    const ac = [];
    function channel(index, columns, rows, scale) {
        for (let y = 0; y < rows; y++) for (let x = +!y; x * rows < columns * (rows - y); x++) {
            const value = b[5 + Number(alpha) + (ac.length >> 1)] >> ((ac.length & 1) * 4) & 15;
            ac.push({index, x, y, amplitude:(value / 7.5 - 1) * scale});
        }
    }
    channel(0, nx, ny, (head >> 18 & 31) / 31);
    channel(1, 3, 3, (color >> 3 & 63) / 63 * 1.25);
    channel(2, 3, 3, (color >> 9 & 63) / 63 * 1.25);
    if (alpha) channel(3, 5, 5, (b[5] >> 4) / 15);
    const wave = (size, scale) => Array.from({length:size}, (_, n) =>
        Array.from({length:7}, (_, i) => scale * Math.cos(Math.PI / size * (n + 0.5) * i)));
    const fx = wave(width, 1), fy = wave(height, 2);
    const data = new Uint8Array(4 * width * height), rgba = [...dc];
    let offset = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        for (let c = 0; c < 4; c++) rgba[c] = dc[c];
        for (const term of ac) rgba[term.index] += term.amplitude * fx[x][term.x] * fy[y][term.y];
        const blue = rgba[0] - 2 / 3 * rgba[1], red = (3 * rgba[0] - blue + rgba[2]) / 2;
        rgba[1] = red - rgba[2];
        rgba[0] = red;
        rgba[2] = blue;
        for (let c = 0; c < 4; c++) data[offset++] = 255 * Math.min(1, Math.max(0, rgba[c]));
    }
    return data;
}

export function createAvatars({context, invalidate, capture, current}, read) {
    const entries = new Map();
    const idle = [];
    let sequence = 0, loading = 0, scheduled = false;

    let previewWorker, previewToken = 0;
    const previews = new Map();
    function discardPreview(entry) {
        entry.preview?.close();
        entry.preview = undefined;
        if (entry.previewToken) previews.delete(entry.previewToken);
        if (previewWorker && !previews.size) {
            previewWorker.terminate();
            previewWorker = undefined;
        }
    }
    function attachThumb(handle, p, n) {
        const entry = entries.get(handle >>> 0);
        if (!entry?.name || entry.complete || entry.previewToken) return 0;
        try {
            const info = thumbInfo(read(p, n, 36));
            if (!info) return 0;
            if (!previewWorker) {
                const worker = new Worker(new URL('./avatar-worker.mjs', import.meta.url), {type:'module'});
                previewWorker = worker;
                worker.onmessage = ({data:{token, bitmap}}) => {
                    const target = previews.get(token);
                    previews.delete(token);
                    if (!previews.size && previewWorker === worker) {
                        worker.terminate();
                        previewWorker = undefined;
                    }
                    if (target && bitmap && !target.complete && current(target.permission)) {
                        target.preview = bitmap;
                        invalidate();
                    } else bitmap?.close();
                };
                worker.onerror = worker.onmessageerror = () => {
                    if (previewWorker !== worker) return;
                    worker.terminate();
                    previewWorker = undefined;
                    previews.clear();
                };
            }
            entry.previewToken = ++previewToken;
            previews.set(entry.previewToken, entry);
            previewWorker.postMessage({thumb:info, token:entry.previewToken}, [info.b.buffer]);
            return 1;
        } catch { discardPreview(entry); return 0; }
    }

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
                    discardPreview(entry);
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
                            const fresh = await downloadAvatar(entry.path, entry.control.signal, entry.name);
                            if (valid()) worker.postMessage(fresh, [fresh.bytes.buffer]);
                        } else if (data?.step === 'store') {
                            if (!entry.control || entry.onlyLocal) { finish(); return; }
                            worker.postMessage(true);
                        } else finish(data);
                    } catch { finish(); }
                };
                worker.onerror = worker.onmessageerror = () => finish();
                entry.timer = setTimeout(() => finish(), 20000);
                worker.postMessage(entry.name ? {path:entry.path, name:entry.name, onlyLocal:entry.onlyLocal,
                    marker:entry.permission.marker} : entry.path);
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
        if (entry) discardPreview(entry);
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
        hb_avatar_thumb:attachThumb,
        hb_avatar_state(handle) {
            const entry = entries.get(handle >>> 0);
            return entry?.bitmap ? 2 : entry && !entry.complete ? 1 : 0;
        },
        hb_avatar(handle, x, y, size, radius) {
            const entry = entries.get(handle >>> 0);
            const bitmap = entry?.bitmap ?? entry?.preview;
            if (!bitmap || !Number.isFinite(size) || size <= 0 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) return 0;
            const ctx = context();
            if (!ctx) return 0;
            ctx.save();
            try {
                const mask = new Path2D();
                mask.roundRect(x, y, size, size, Math.max(0, Math.min(size / 2, radius)));
                ctx.clip(mask);
                const edge = Math.min(bitmap.width, bitmap.height);
                ctx.drawImage(bitmap, (bitmap.width - edge) / 2, (bitmap.height - edge) / 2, edge, edge, x, y, size, size);
                return 1;
            } catch { return 0; }
            finally { ctx.restore(); }
        },
    };
}
