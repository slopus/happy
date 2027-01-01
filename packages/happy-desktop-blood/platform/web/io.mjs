const MiB = 1024 * 1024;
const maxValue = MiB, maxBody = 16 * MiB, maxFrame = 2 * MiB;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const prefix = 'engineering.happy.desktop.blood.';

function hostedURL(input) {
    if (!input || /[\x00-\x20\\]/.test(input)) throw Error();
    const url = new URL(input, location.origin);
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !local) || url.origin !== location.origin || url.username || url.password) throw Error();
    return url;
}

// Normalize line endings only. Event fields and application payloads belong to Blood.
async function stream(reader, activity, emit, signal) {
    let frame = new Uint8Array(1024), used = 0, line = 0, cr = false, first = true;
    let count = 0, start = performance.now();
    for (;;) {
        const {done, value} = await reader.read();
        if (done || signal.aborted) return;
        activity();
        for (const byte of value) {
            if (cr && byte === 10) { cr = false; continue; }
            cr = byte === 13;
            if (cr || byte === 10) {
                if (used === line) {
                    if (used) {
                        let raw = decoder.decode(frame.subarray(0, used - 1));
                        if (first && raw.startsWith('\uFEFF')) raw = raw.slice(1);
                        first = false;
                        const heartbeat = raw.startsWith(':') && !/\n[^:]/.test(raw);
                        emit(heartbeat ? 2 : 1, heartbeat ? '' : raw);
                        used = line = 0;
                        if (++count >= 64 || performance.now() - start >= 4) {
                            // Pull the next bytes only as fast as the application can handle them.
                            // Nested timers can cost a frame per batch. Yield to the browser
                            // without forcing a delay when its scheduling API is available.
                            if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
                            else await new Promise(resolve => setTimeout(resolve, 0));
                            count = 0;
                            start = performance.now();
                        }
                        if (signal.aborted) return;
                    }
                    continue;
                }
                line = used + 1;
            }
            if (used === maxFrame) throw Error();
            if (used === frame.length) {
                const bigger = new Uint8Array(frame.length * 2);
                bigger.set(frame);
                frame = bigger;
            }
            frame[used++] = (cr || byte === 10) ? 10 : byte;
        }
    }
}

async function readBody(reader) {
    if (!reader) return '';
    const utf8 = new TextDecoder('utf-8', {fatal: true});
    let size = 0, body = '';
    for (;;) {
        const {value, done} = await reader.read();
        if (done) return body + utf8.decode();
        size += value.byteLength;
        if (size > maxBody) throw Error();
        body += utf8.decode(value, {stream: true});
    }
}

export function createIO({memory, receive}) {
    const pending = new Map();
    let sequence = 0;
    function bytes(p, n) { return new Uint8Array(memory().buffer, p >>> 0, n >>> 0); }
    function text(p, n, limit) {
        if ((n >>> 0) > limit) throw Error();
        return decoder.decode(bytes(p, n));
    }
    function storage(secret, p, n) {
        if (secret || !n) throw Error();
        return [localStorage, prefix + text(p, n, 1024)];
    }
    function cancel(id) {
        const current = pending.get(id >>> 0);
        pending.delete(id >>> 0);
        current?.abort();
    }
    function begin(kind, perform) {
        if (pending.size >= 32) return 0;
        do { sequence = (sequence + 1) >>> 0; } while (!sequence || pending.has(sequence));
        const id = sequence, control = new AbortController();
        pending.set(id, control);
        function emit(status, body = '') {
            if (pending.get(id) === control) receive(kind, id, status, body);
        }
        // Even synchronous failures must return to the caller before entering Wasm again.
        Promise.resolve().then(async () => {
            if (control.signal.aborted) return;
            let result;
            try { result = await perform(control, emit); }
            catch { result = [0]; }
            if (pending.get(id) !== control) return;
            cancel(id);
            receive(kind, id, result[0], result[1] ?? '');
        });
        return id;
    }
    return {
        hb_cancel: cancel,
        hb_load(secret, p, n, out, capacity) {
            try {
                const [store, key] = storage(secret, p, n);
                const value = store.getItem(key);
                if (!value || value.length > maxValue) return 0;
                const data = encoder.encode(value);
                if (data.length > maxValue) return 0;
                if (data.length <= capacity) bytes(out, data.length).set(data);
                return data.length;
            } catch { return 0; }
        },
        hb_store(secret, p, n, vp, vn) {
            try {
                const [store, key] = storage(secret, p, n);
                const value = text(vp, vn, maxValue);
                if (store.getItem(key) !== value) store.setItem(key, value);
                return 1;
            } catch { return 0; }
        },
        hb_remove(secret, p, n) {
            try {
                const [store, key] = storage(secret, p, n);
                store.removeItem(key);
                return 1;
            } catch { return 0; }
        },
        hb_random(out, capacity) {
            if (!capacity || capacity > 65536) return 0;
            try { crypto.getRandomValues(bytes(out, capacity)); return 1; }
            catch { return 0; }
        },
        hb_digest(p, n) {
            if ((n >>> 0) > 65536) return 0;
            const input = bytes(p, n).slice();
            return begin(14, async () => {
                const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
                return [1, btoa(String.fromCharCode(...digest)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')];
            });
        },
        hb_wall_ms: Date.now,
        // The hosted session lives in an HttpOnly cookie. There is no password store
        // or native OAuth callback on this target.
        hb_secret() { return 0; },
        hb_authorize() { return 0; },
        hb_origin(out, capacity) {
            try {
                const data = encoder.encode(hostedURL('/').origin);
                if (data.length <= capacity) bytes(out, data.length).set(data);
                return data.length;
            } catch { return 0; }
        },
        hb_open(p, n) {
            try {
                const url = new URL(text(p, n, 16384));
                if (url.protocol !== 'https:' || url.username || url.password) return 0;
                window.open(url.href, '_blank', 'noopener,noreferrer');
                return 1;
            } catch { return 0; }
        },
        hb_navigate(p, n) {
            try {
                const dest = text(p, n, 16384);
                // Only the hosted picker can change origins, and only to a bare server root.
                const server = location.origin === 'https://happybases.com' &&
                    /^https:\/\/[a-z0-9][a-z0-9-]{1,30}[a-z0-9]\.happybases\.com\/$/.test(dest);
                location.assign(server ? dest : hostedURL(dest).href);
                return 1;
            } catch { return 0; }
        },
        hb_request(mode, mp, mn, up, un, tp, tn, bp, bn) {
            try {
                const method = text(mp, mn, 8), url = hostedURL(text(up, un, 16384));
                const body = text(bp, bn, maxBody);
                const imageRefs = mode & 8;
                mode &= ~8;
                const sse = mode === 2;
                if (mode < 0 || mode > 2 || !/^(GET|POST|PATCH|PUT|DELETE)$/.test(method) ||
                    (sse && method !== 'GET') || (method === 'GET' && body) || tn) return 0;
                const headers = {Accept: sse ? 'text/event-stream' : 'application/json'};
                if (imageRefs) headers['X-Happy-Image-Refs'] = '1';
                if (method !== 'GET') headers['Content-Type'] = mode === 1 ? 'application/x-www-form-urlencoded' : 'application/json';
                return begin(sse ? 13 : 9, async (control, emit) => {
                    const {signal} = control;
                    let timer;
                    function activity() {
                        clearTimeout(timer);
                        timer = setTimeout(() => control.abort(), sse ? 45000 : 30000);
                    }
                    activity();
                    try {
                        const res = await fetch(url, {method, headers, body: body || undefined, signal, mode: 'same-origin',
                            cache: 'no-store', redirect: 'error', credentials: 'same-origin', referrerPolicy: 'same-origin'});
                        if (signal.aborted || res.redirected || (res.status >= 300 && res.status < 400)) return [0];
                        if (!sse) return [res.status, await readBody(res.body?.getReader())];
                        if (res.status >= 400) return [res.status];
                        if (res.status !== 200 || !/^text\/event-stream(?:;|$)/i.test(res.headers.get('Content-Type'))) return [0];
                        emit(200);
                        await stream(res.body.getReader(), activity, emit, signal);
                        return [0];
                    } finally { clearTimeout(timer); }
                });
            } catch { return 0; }
        },
    };
}
