import {createLocal} from './local.mjs';
import {createAvatars} from './avatar.mjs';

const MiB = 1024 * 1024;
const maxValue = MiB, maxBody = 16 * MiB, maxFrame = 2 * MiB;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const prefix = 'engineering.happy.desktop.blood.';
const sessionSignalKey = prefix + 'signal.session';
const renewalKey = prefix + 'signal.renewal';
const logoutKey = prefix + 'cloud.logout';
const layoutPrefix = prefix + 'shell.v1.';
const maxPreferences = 256, maxPreferenceBytes = 4 * MiB;

// Load our namespace once before the first Wasm event. The Web Storage API is
// synchronous, so defer writes until after input and coalesce by changed key.
function createPreferences(storageName, valueCap, countCap, byteCap, permission) {
    const cache = new Map(), saved = new Map(), dirty = new Set();
    const scopes = new Map();
    const immediate = key => storageName === 'localStorage' &&
        (key === sessionSignalKey || key === logoutKey || key === renewalKey);
    let store, timer, size = 0;

    function accept(key, value) {
        if (immediate(key)) return;
        if (dirty.has(key)) return;
        const old = cache.get(key);
        if (old) {
            size -= old.data.length;
            cache.delete(key);
            saved.delete(key);
        }
        if (value === null || value.length > valueCap || cache.size >= countCap) return;
        const data = encoder.encode(value);
        if (data.length > valueCap || size + data.length > byteCap) return;
        cache.set(key, {value, data});
        saved.set(key, value);
        size += data.length;
    }
    function reload() {
        for (const key of cache.keys()) accept(key, null);
        try {
            store = globalThis[storageName];
            if (storageName === 'sessionStorage') {
                // Pending login or picker state must survive a crowded tab.
                for (const key of [arrivalKey, returnKey, prefix + 'cloud.login', prefix + 'cloud.switch']) {
                    const value = store.getItem(key);
                    if (value != null) accept(key, value);
                }
            }
            const count = Math.min(1024, store.length);
            for (let i = 0; i < count && cache.size < countCap; i++) {
                const key = store.key(i);
                if (!key?.startsWith(prefix) || immediate(key) || key.length > prefix.length + 1024) continue;
                accept(key, store.getItem(key));
            }
        } catch { store = null; }
    }
    reload();

    function peerChange(event) {
        if (!store || event.storageArea !== store) return '';
        const key = event.key;
        if (key === null) { reload(); return ''; }
        if (!key.startsWith(prefix) || key.length > prefix.length + 1024) return '';
        const name = key.slice(prefix.length);
        if (!name || encoder.encode(name).length > 1024) return '';
        accept(key, event.newValue);
        return key === sessionSignalKey ? name : '';
    }

    function flush() {
        if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
        let live;
        for (const key of dirty) {
            const entry = cache.get(key);
            try {
                if (scopes.has(key)) {
                    live ??= {marker:store.getItem(sessionSignalKey), logout:store.getItem(logoutKey)};
                    const stale = scopes.get(key) !== live.marker;
                    if (entry ? stale || !live.marker || live.logout : stale && live.marker) {
                        dirty.delete(key);
                        scopes.delete(key);
                        accept(key, null);
                        continue;
                    }
                }
                if (entry) {
                    store.setItem(key, entry.value);
                    saved.set(key, entry.value);
                } else {
                    store.removeItem(key);
                    saved.delete(key);
                }
                dirty.delete(key);
                scopes.delete(key);
            } catch { /* Retry unsaved keys on a later change or page hide. */ }
        }
        return Number(!dirty.size);
    }

    function update(key, value) {
        if (!store) return 0;
        // Marker writes occur only at a session boundary. Persist before navigation
        // or return to the caller, without draining or delaying ordinary layout work.
        if (storageName === 'sessionStorage' || immediate(key)) {
            if (value !== undefined && (value.length > 1024 || encoder.encode(value).length > 1024)) return 0;
            if (storageName === 'sessionStorage' && value !== undefined && !cache.has(key) && cache.size >= countCap) return 0;
            if (value === undefined) store.removeItem(key);
            else store.setItem(key, value);
            accept(key, value ?? null);
            return 1;
        }
        const old = cache.get(key);
        if (old?.value === value) return 1;
        const scoped = permission && key.startsWith(layoutPrefix);
        const marker = scoped && permission(value === undefined);
        if (scoped && value !== undefined && !marker) return 0;
        if (value === undefined) {
            cache.delete(key);
            size -= old.data.length;
        } else {
            if (!old && cache.size >= countCap) return 0;
            const data = encoder.encode(value);
            const total = size - (old?.data.length ?? 0) + data.length;
            if (data.length > valueCap || total > byteCap) return 0;
            cache.set(key, {value, data});
            size = total;
        }
        if (saved.get(key) === value) dirty.delete(key);
        else dirty.add(key);
        if (dirty.has(key) && scoped) scopes.set(key, marker);
        else scopes.delete(key);
        if (timer === undefined && dirty.size) timer = setTimeout(flush, 100);
        return 1;
    }
    function removePrefix(match) {
        if (!store || match.length <= prefix.length) return 0;
        for (const key of cache.keys()) {
            if (key.startsWith(match)) update(key, undefined);
        }
        return 1;
    }
    function adopt(account, active) {
        if (!store || !account || !active()) return false;
        const keep = `${layoutPrefix}${encoder.encode(account).length}.${account}.`;
        const stale = key => key?.startsWith(layoutPrefix) && !key.startsWith(keep);
        // Only explicit, confirmed sign-ins inspect the layout namespace.
        // Enumerate keys only, including any beyond the bounded startup cache.
        if (store.length > 4096) return false;
        const remove = new Set();
        for (let i = 0; i < store.length; ++i) {
            const key = store.key(i);
            if (stale(key)) remove.add(key);
        }
        for (const key of cache.keys()) if (stale(key)) remove.add(key);
        for (const key of dirty) if (stale(key)) remove.add(key);
        for (const key of remove) {
            if (!active()) return false;
            store.removeItem(key);
            dirty.delete(key);
            scopes.delete(key);
            accept(key, null);
        }
        return active();
    }
    function read(key) {
        if (!immediate(key)) return cache.get(key)?.data;
        // A different tab may already have committed a newer session while its
        // storage event is still queued. Read session boundary markers live.
        try {
            const value = store.getItem(key);
            if (value === null) return undefined;
            const data = value.length <= 1024 ? encoder.encode(value) : null;
            if (data && data.length <= 1024) return data;
        } catch { /* Denied storage must never reuse a previous identity. */ }
        return encoder.encode('invalid');
    }
    return {read, available:() => !!store, update, flush, reload, peerChange, removePrefix, adopt};
}

function hostedURL(input) {
    if (!input || /[\x00-\x20\\]/.test(input)) throw Error();
    const url = new URL(input, location.origin);
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !local) || url.origin !== location.origin || url.username || url.password) throw Error();
    return url;
}

// Hold the exclusive origin lock until the synchronous Http callback returns.
// That callback publishes the renewal marker before another tab can run.
let localMutations = Promise.resolve();
function sessionMutation(control, run) {
    const locks = globalThis.navigator?.locks;
    if (locks?.request) return locks.request(prefix + 'cookie', {mode:'exclusive', signal:control.signal}, run);
    // Hosts without Web Locks can still order requests from this JS realm.
    const next = localMutations.then(run);
    localMutations = next.catch(() => {});
    return next;
}

// Normalize line endings only. Event fields and application payloads belong to Blood.
async function stream(reader, activity, emit, signal, valid) {
    let frame = new Uint8Array(1024), used = 0, line = 0, cr = false, first = true;
    let count = 0, start = performance.now();
    for (;;) {
        const {done, value} = await reader.read();
        if (done || signal.aborted || !valid()) return;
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
                            if (!valid()) return;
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

const arrivalKey = prefix + 'cloud.pick.arrival';
const returnKey = prefix + 'cloud.return';
const workspaceRoot = /^https:\/\/([a-z0-9][a-z0-9-]{1,30}[a-z0-9])\.happybases\.com\/$/;
const pickerFragment = /^#pick=\d{13}\.[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/;

export function pickerDestination(origin, dest) {
    if (origin !== 'https://happybases.com') return null;
    const i = dest.indexOf('#');
    if (i < 0) return null;
    const hash = dest.slice(i);
    if (!pickerFragment.test(hash)) return null;
    const root = workspaceRoot.exec(dest.slice(0, i));
    return root && {slug:root[1], hash};
}

// Keep an interrupted selection quarantined before the first session read.
// Blood verifies expiry and the account binding, then removes the marker.
function capturePicker(tab, origin) {
    if (!workspaceRoot.test(origin + '/')) return false;
    if (!tab.available()) return true;
    if (!location.hash?.startsWith('#pick')) return false;
    const marker = location.pathname === '/' && !location.search && pickerFragment.test(location.hash)
        ? location.hash.slice(6) : 'invalid';
    try {
        if (!tab.update(arrivalKey, marker) || sessionStorage.getItem(arrivalKey) !== marker) return true;
        history.replaceState(history.state, '', location.pathname + location.search);
        return false;
    } catch { return true; }
}

// A referrer is a display hint for the picker. It never authorizes a session.
function captureSwitch(tab) {
    if (globalThis.location?.href !== 'https://happybases.com/' || globalThis.top !== globalThis.self) return;
    try {
        const source = new URL(document.referrer);
        if (!source.username && !source.password && workspaceRoot.test(source.origin + '/')) {
            tab.update(prefix + 'cloud.switch', '1');
        }
    } catch { /* Referrer policy or session storage may suppress this hint. */ }
}

// External login can replace the HttpOnly cookie without an app-owned intent.
// Navigation evidence can only postpone restore until Blood verifies the session.
function captureReturn(origin) {
    if (!workspaceRoot.test(origin + '/') || globalThis.top !== globalThis.self || location.pathname !== '/') return false;
    let redirect = false;
    try { redirect = performance.getEntriesByType('navigation')[0]?.redirectCount > 0; }
    catch { /* The browser may not expose navigation timing. */ }
    if (!redirect) {
        try {
            if (!document.referrer) return false;
            const source = new URL(document.referrer);
            if (source.origin !== location.origin || source.username || source.password ||
                (source.pathname !== '/auth/login' && source.pathname !== '/auth/handoff')) return false;
        } catch { return false; }
    }
    // Set this before the bounded tab preload so a full cache cannot hide it.
    // Retain the pending indication in memory even if persistence is denied.
    try { sessionStorage.setItem(returnKey, 'pending'); } catch { /* Memory only. */ }
    return true;
}

export function createIO({memory, receive, context, invalidate, storageWorker}, hostOrigin = globalThis.location?.origin) {
    const pending = new Map();
    let binding, announced, queuedRecheck, lastMarker;
    const {revoke, ...avatars} = createAvatars({context, invalidate, capture, current}, text);
    const preferences = createPreferences('localStorage', maxValue, maxPreferences, maxPreferenceBytes,
        removing => binding?.marker ?? (removing ? lastMarker : undefined));
    let pendingReturn = captureReturn(hostOrigin);
    const tab = createPreferences('sessionStorage', 1024, 16, 16 * 1024);
    captureSwitch(tab);
    let blockedArrival = capturePicker(tab, hostOrigin);
    // Only Blood can authorize a session. The stored signal can invalidate a
    // permission, but reading a new value must never grant it to this instance.
    function liveSignal() {
        try {
            const store = globalThis.localStorage;
            const marker = store.getItem(sessionSignalKey);
            return marker && /^[a-f0-9]{32}$/.test(marker) && !store.getItem(logoutKey) ? marker : '';
        } catch { return ''; }
    }
    function unbind() {
        binding = undefined;
        for (const [id, control] of pending) if (control.permission) cancel(id);
        revoke();
    }
    function mismatch() {
        unbind();
        if (queuedRecheck) return;
        const ticket = queuedRecheck = {};
        queueMicrotask(() => {
            if (ticket !== queuedRecheck) return;
            queuedRecheck = undefined;
            announced = liveSignal();
            receive(16, 0, 0, 'signal.session');
        });
    }
    function capture(onlyLocal) {
        return binding && (binding.online || onlyLocal) ? binding : null;
    }
    function current(permission) {
        if (!permission || binding !== permission) return false;
        if (permission.marker === liveSignal()) return true;
        mismatch();
        return false;
    }
    function bind(value) {
        if (!value) { unbind(); return 1; }
        const online = !value.startsWith('local:');
        const marker = online ? value : value.slice(6);
        if (!/^[a-f0-9]{32}$/.test(marker) || marker !== liveSignal()) { mismatch(); return 0; }
        if (binding?.marker !== marker || binding.online && !online) unbind();
        if (binding) binding.online = online;
        else binding = {marker, online};
        lastMarker = marker;
        queuedRecheck = undefined;
        announced = undefined;
        return 1;
    }
    globalThis.addEventListener?.('storage', event => {
        const key = preferences.peerChange(event);
        if (key) {
            if (binding && current(binding)) return;
            if (queuedRecheck || announced !== undefined && announced === liveSignal()) return;
            unbind();
            receive(16, 0, 0, key);
        } else if (binding && (event.key === null || event.key === logoutKey)) current(binding);
    });
    globalThis.addEventListener?.('pageshow', event => {
        if (!event.persisted) return;
        if (binding) current(binding);
        preferences.reload();
        tab.reload();
        blockedArrival = capturePicker(tab, hostOrigin);
        receive(17, 0, 0, '');
    });
    let sequence = 0;
    function bytes(p, n) { return new Uint8Array(memory().buffer, p >>> 0, n >>> 0); }
    function text(p, n, limit) {
        if ((n >>> 0) > limit) throw Error();
        return decoder.decode(bytes(p, n));
    }
    function preferenceStore(mode) {
        if (mode === 0) return preferences;
        if (mode === 2) return tab;
        throw Error(); // Browser credentials live only in an HttpOnly cookie.
    }
    function preferenceKey(p, n) {
        if (!n) throw Error();
        return prefix + text(p, n, 1024);
    }
    function cancel(id) {
        const current = pending.get(id >>> 0);
        pending.delete(id >>> 0);
        current?.abort();
    }
    function begin(kind, perform, permission, exclusive = false) {
        if (pending.size >= 32) return 0;
        do { sequence = (sequence + 1) >>> 0; } while (!sequence || pending.has(sequence));
        const id = sequence, control = new AbortController();
        control.permission = permission;
        pending.set(id, control);
        function emit(status, body = '') {
            if (pending.get(id) === control) receive(kind, id, status, body);
        }
        function finish(result) {
            if (pending.get(id) !== control || (permission && !current(permission))) return;
            cancel(id);
            receive(kind, id, result[0], result[1] ?? '');
        }
        async function run() {
            if (control.signal.aborted) return;
            let result;
            try { result = await perform(control, emit); }
            catch { result = [0]; }
            finish(result);
        }
        // Even synchronous failures must return to the caller before entering Wasm again.
        Promise.resolve().then(async () => {
            if (control.signal.aborted) return;
            if (!exclusive) return run();
            const waiting = setTimeout(() => finish([0]), 30000);
            try { await sessionMutation(control, () => { clearTimeout(waiting); return run(); }); }
            catch { finish([0]); }
            finally { clearTimeout(waiting); }
        });
        return id;
    }
    function send(method, url, headers, body, sse) {
        const protectedRoute = /^\/v0(?:\/|$)/.test(url.pathname);
        const permission = protectedRoute ? capture(false) : null;
        if (protectedRoute && !permission) return 0;
        const valid = () => !protectedRoute || current(permission);
        const refresh = method === 'POST' && url.pathname === '/auth/refresh';
        const exclusive = refresh || method === 'POST' && url.pathname === '/auth/logout';
        const marker = key => decoder.decode(preferences.read(key));
        const session = exclusive && marker(sessionSignalKey);
        const logout = exclusive && marker(logoutKey);
        const renewal = refresh && marker(renewalKey);
        return begin(sse ? 13 : 9, async (control, emit) => {
            const {signal} = control;
            let timer;
            function activity() {
                clearTimeout(timer);
                timer = setTimeout(() => control.abort(), sse ? 45000 : 30000);
            }
            activity();
            try {
                if (!valid()) return [0];
                if (exclusive && (session !== marker(sessionSignalKey) || logout !== marker(logoutKey))) return [0];
                if (refresh) {
                    const latest = marker(renewalKey);
                    if (logout || (latest !== renewal && /^[a-f0-9]{32}$/.test(latest))) return [0];
                }
                const res = await fetch(url, {method, headers, body: body || undefined, signal, mode: 'same-origin',
                    cache: 'no-store', redirect: 'error', credentials: 'same-origin', referrerPolicy: 'same-origin'});
                if (signal.aborted || !valid() || res.redirected || (res.status >= 300 && res.status < 400)) return [0];
                if (!sse) return [res.status, await readBody(res.body?.getReader())];
                if (res.status >= 400) return [res.status];
                if (res.status !== 200 || !/^text\/event-stream(?:;|$)/i.test(res.headers.get('Content-Type'))) return [0];
                emit(200);
                await stream(res.body.getReader(), activity, emit, signal, valid);
                return [0];
            } finally { clearTimeout(timer); }
        }, permission, exclusive);
    }
    function authority(op, scope, key) {
        const origin = hostOrigin;
        if (op < 3 && (scope !== 'auth' || key !== 'profile')) return {};
        if (op === 0) {
            const marker = liveSignal();
            return {marker, origin, read:() => {
                if (!lastMarker && marker && marker === liveSignal()) lastMarker = marker;
            }};
        }
        if (op === 2 || op === 5 || op === 6) {
            // Logout may have already removed both the binding and the live
            // marker. A former tab may only retire its own committed signal.
            return {marker:lastMarker, origin};
        }
        const permission = capture(true);
        if (!permission || !current(permission)) throw Error();
        const marker = permission.marker;
        if (op !== 7) return {marker, origin};
        if (permission.online || marker !== key || !workspaceRoot.test(origin + '/')) throw Error();
        return {marker, origin, valid:() => !permission.online && current(permission)};
    }
    const {hb_local, cancelLocal} = createLocal({begin, bytes, text, storageWorker, onClear:revoke,
        authority, onAdopt:preferences.adopt});
    return {
        hb_local,
        ...avatars,
        hb_bind_signal(p, n) {
            try { return bind(text(p, n, 38)); }
            catch { unbind(); return 0; }
        },
        hb_cancel(id) { cancelLocal(id >>> 0); cancel(id); },
        hb_flush_preferences() {
            const local = preferences.flush();
            const session = tab.flush();
            return local && session;
        },
        hb_load(mode, p, n, out, capacity) {
            try {
                const key = preferenceKey(p, n);
                let data = preferenceStore(mode).read(key);
                if (mode === 2 && key === arrivalKey && blockedArrival) data = encoder.encode('invalid');
                if (mode === 2 && key === returnKey && pendingReturn) data = encoder.encode('pending');
                if (!data) return 0;
                if (data.length <= capacity) bytes(out, data.length).set(data);
                return data.length;
            } catch { return 0; }
        },
        hb_store(mode, p, n, vp, vn) {
            try {
                return preferenceStore(mode).update(preferenceKey(p, n), text(vp, vn, mode === 2 ? 1024 : maxValue));
            } catch { return 0; }
        },
        hb_remove(mode, p, n) {
            try {
                if (mode === 3) return preferences.removePrefix(preferenceKey(p, n));
                const key = preferenceKey(p, n);
                const removed = preferenceStore(mode).update(key, undefined);
                if (removed && mode === 2 && key === returnKey) pendingReturn = false;
                return removed;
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
                const server = pickerDestination(location.origin, dest);
                const picker = workspaceRoot.test(location.origin + '/') && dest === 'https://happybases.com/';
                const target = server || picker ? dest : hostedURL(dest).href;
                if (server || picker) unbind();
                location.assign(target);
                return 1;
            } catch { return 0; }
        },
        hb_profile_patch(up, un, tp, tn, vp, vn, bp, bn) {
            try {
                const path = '/v0/profile', input = text(up, un, 1024), version = text(vp, vn, 36);
                if (tn || input !== path && input !== location.origin + path || !workspaceRoot.test(hostOrigin + '/') ||
                    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(version)) return 0;
                const body = text(bp, bn, 65536);
                const value = JSON.parse(body);
                if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) return 0;
                return send('PATCH', hostedURL(path), {Accept:'application/json', 'Content-Type':'application/json',
                    'If-Match':version}, body, false);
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
                return send(method, url, headers, body, sse);
            } catch { return 0; }
        },
    };
}
