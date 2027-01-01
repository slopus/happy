// Run against integration.blood compiled with the production auth module.
// Delivery is explicit so a test can roll time forward between any two events.
import assert from 'node:assert/strict';
import { createHash, randomFillSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { before, after } from 'node:test';
import { createSessions } from './fixtures/sessions.mjs';
import { checkRoster } from './integration-roster.mjs';
import { checkProfiles } from './integration-profiles.mjs';
import { checkNotice } from './integration-notice.mjs';
import { checkAdoption } from './integration-adoption.mjs';
import { checkPicker } from './integration-picker.mjs';

const wasm = new WebAssembly.Module(readFileSync(process.argv[2]));
const [avery, mina] = JSON.parse(readFileSync(new URL('./fixtures/accounts.json', import.meta.url)));
const [studio, orbit] = avery.servers;
const studioOrigin = 'https://studio.happybases.com';
const pickerOrigin = 'https://happybases.com';
const api = 'https://api.happy-clusters.com';
const phases = ['boot', 'signedOut', 'authorizing', 'connecting', 'noServer', 'failed', 'ready'];
const actions = ['none', 'begin', 'cancel', 'retry', 'signOut', 'switch', 'unauthorized', 'unavailable', 'reconcile', 'picker', 'cancelAdd', 'directory'];
const utf8 = new TextDecoder('utf-8', { fatal: true });
const clock = Date.now;
before(() => { Date.now = () => 1700000000000; });
after(() => { Date.now = clock; });

function profile(sharedStudio = false) {
    return { sessions: createSessions({ webServer: 'studio', sharedStudio }), secrets: new Map(), cookie: '', signals: 0, removals: 0, signal: '', renewal: '', owner: '', retired: [], edits: new Set(), descriptor: '', logout: '', purges: [], layouts: new Set(), removedPrefixes: [] };
}

function controller({ saved = profile(), native = true, tab = new Map() } = {}) {
    const { sessions, secrets } = saved;
    const origin = saved.origin ?? studioOrigin;
    const queue = [], calls = [], history = [], avatars = [], released = new Set();
    const revoked = new Set(), revocations = [], issued = new Map(), access = new Map();
    let binding = '';
    let exports, slot = 0n, sequence = 0, now = 1, alarm = Infinity;
    const started = Date.now();
    const bytes = (p, n) => new Uint8Array(exports.memory.buffer, p >>> 0, n);
    const text = (p, n) => utf8.decode(bytes(p, n));
    const withText = (value, fn) => {
        if (!value) return fn(0, 0);
        const data = Buffer.from(value);
        const p = exports.blood_alloc(data.length, 16) >>> 0;
        try {
            bytes(p, data.length).set(data);
            return fn(p, data.length);
        } finally { exports.blood_free(p, data.length); }
    };

    function enqueue(name, kind, status, body = '') {
        const id = ++sequence;
        calls.push(name);
        queue.push({ id, name, kind, status, body });
        return id;
    }

    function http(mode, mp, mn, up, un, tp, tn, bp, bn) {
        const method = text(mp, mn);
        const url = new URL(text(up, un));
        const key = `${method} ${url.origin}${url.pathname}`;
        const routes = native ? {
            'POST https://auth.happy.engineering/token': 'identity',
            [`POST ${api}/v1/session`]: 'session',
            [`GET ${api}/v1/servers`]: 'servers',
            [`POST ${api}/token`]: 'refresh',
            [`POST ${api}/revoke`]: 'revoke',
        } : {
            [`GET ${pickerOrigin}/v1/servers`]: 'servers',
            [`GET ${origin}/auth/session`]: 'webSession',
            [`POST ${origin}/auth/refresh`]: 'webRefresh',
            [`POST ${origin}/auth/logout`]: 'logout',
        };
        const grant = native && url.origin === api && method === 'POST' && /^\/v1\/servers\/[^/]+\/token$/.test(url.pathname);
        const name = grant ? 'grant' : routes[key];
        assert.ok(name && !url.search && !url.hash && !url.username && !url.password, 'Unexpected auth destination');
        assert.equal(tn > 0, native && (name === 'servers' || name === 'grant'));
        assert.equal(mode, ['identity', 'refresh', 'revoke'].includes(name) ? 1 : 0);
        const headers = tn ? { authorization: `Bearer ${text(tp, tn)}` } : { cookie: saved.cookie };
        const body = mode ? Object.fromEntries(new URLSearchParams(text(bp, bn))) : JSON.parse(text(bp, bn) || '{}');
        if (name === 'revoke') {
            revoked.add(body.token);
            revocations.push(issued.get(body.token) ?? 'other');
        }
        // An offline logout must also be safe when the server never saw it.
        if (name === 'logout' && saved.offlineLogout) return enqueue(name, 9, 0);
        // An old network denial can arrive after a different tab has valid cookies.
        // Delay the completion only. Never erase the newer cookie here.
        if (name === 'webRefresh' && saved.rejectOnce) {
            saved.rejectOnce = false;
            return enqueue(name, 9, 401);
        }
        if (name === 'webSession' && tab.has('cloud.return') && !calls.includes('localAdopt')) assert.ok(!saved.signal);
        const reply = sessions.respond(name, url, headers, body);
        if (grant && reply.body?.refresh_token) {
            const server = url.pathname.split('/')[3];
            issued.set(reply.body.refresh_token, server);
            access.set(server, reply.body.access_token);
        }
        const cookie = reply.headers?.['Set-Cookie'];
        if (cookie) saved.cookie = cookie.split(';')[0];
        return enqueue(name, 9, reply.status ?? 200, JSON.stringify(reply.body) ?? '');
    }

    const env = {
        hb_slot(id) { if (id) slot = id; return slot; },
        hb_invalidate() {},
        hb_frame_next() {},
        hb_damage() {},
        hb_drag() { assert.fail('Unexpected window drag'); },
        hb_wake(delay) { alarm = Math.min(alarm, now + delay); },
        hb_wall_ms() { return started + now - 1; },
        hb_origin(p, n) {
            const address = Buffer.from(origin);
            if (address.length <= n) bytes(p, address.length).set(address);
            return address.length;
        },
        hb_cancel(id) {
            const request = queue.find((item) => item.id === id);
            if (request) request.canceled = true;
        },
        hb_request: http,
        hb_bind_signal(p, n) {
            binding = '';
            const value = text(p, n);
            if (!value) return 1;
            assert.ok(!native && /^(?:local:)?[0-9a-f]{32}$/.test(value), 'Unexpected browser binding');
            if (saved.logout || value.replace(/^local:/, '') !== saved.signal) return 0;
            binding = value;
            return 1;
        },
        hb_avatar_release(handle) {
            assert.ok(handle > 0 && handle <= avatars.length && !released.has(handle));
            released.add(handle);
        },
        hb_avatar_prepare_scoped(p, n, tp, tn, ap, an, sp, sn, vp, vn, onlyLocal) {
            const url = new URL(text(p, n));
            const id = url.pathname.split('/')[3];
            const server = (saved.directory ?? avery.servers).find(value => value.serverId === id);
            const origin = `https://${server.key ?? server.name.toLowerCase()}.happy-clusters.com`;
            assert.equal(text(ap, an), avery.accountId);
            assert.equal(text(sp, sn), `${id.length}:${id}${origin}`);
            const digest = text(vp, vn);
            assert.equal(url.search, `?v=${digest}`);
            if (onlyLocal) {
                assert.equal(tn, 0, 'Local picture used a bearer before reconciliation');
                avatars.push({ id, digest, local: true });
                return avatars.length;
            }
            return env.hb_avatar_prepare(p, n, tp, tn);
        },
        hb_avatar_prepare(p, n, tp, tn) {
            assert.ok(native && tn, 'Directory image has no account credential');
            const url = new URL(text(p, n));
            assert.equal(url.origin, api);
            assert.match(url.pathname, /^\/v1\/servers\/[0-9a-f-]+\/image$/);
            const reply = sessions.respond('image', url, { authorization: `Bearer ${text(tp, tn)}` }, {});
            assert.ok(Buffer.isBuffer(reply.body), 'Wrong image or authorization');
            const digest = createHash('sha256').update(reply.body).digest('hex');
            assert.equal(url.search, `?v=${digest}`);
            avatars.push({ id: url.pathname.split('/')[3], digest });
            return avatars.length;
        },
        hb_load(mode, kp, kn, out, cap) {
            const key = text(kp, kn);
            if (mode === 2) assert.ok(key.startsWith('cloud.'));
            else assert.ok(mode === 0 && ['signal.session', 'signal.renewal', 'cloud.logout'].includes(key));
            const value = Buffer.from(mode === 2 ? tab.get(key) ?? '' : key === 'cloud.logout' ? saved.logout
                : key === 'signal.renewal' ? saved.renewal : saved.signal);
            if (value.length <= cap) bytes(out, value.length).set(value);
            return value.length;
        },
        hb_store(mode, kp, kn, vp, vn) {
            assert.ok(!native);
            const key = text(kp, kn);
            if (mode === 2) {
                assert.ok(key.startsWith('cloud.'));
                tab.set(key, text(vp, vn));
            } else {
                assert.equal(mode, 0);
                if (key === 'cloud.logout') { saved.logout = text(vp, vn); return 1; }
                if (key === 'signal.renewal') {
                    assert.ok(/^[0-9a-f]{32}$/.test(text(vp, vn)));
                    saved.renewal = text(vp, vn);
                    return 1;
                }
                assert.equal(key, 'signal.session');
                assert.ok(/^[\da-f]{32}$/.test(text(vp, vn)));
                saved.signal = text(vp, vn);
                saved.logoutAtSignal = !!saved.logout;
                saved.signals++;
            }
            return 1;
        },
        hb_remove(mode, kp, kn) {
            if (mode === 0 && text(kp, kn) === 'cloud.logout') { saved.logout = ''; return 1; }
            if (mode === 0 && text(kp, kn) === 'signal.renewal') { saved.renewal = ''; return 1; }
            if (mode === 0 && text(kp, kn) === 'signal.session') {
                if (saved.retireFailure) return saved.retireFailure === 'ignored' ? 1 : 0;
                if (saved.signal) saved.removals++;
                saved.signal = '';
                return 1;
            }
            if (mode === 3) {
                const prefix = text(kp, kn);
                assert.ok(prefix.startsWith('shell.v1.') && prefix.endsWith('.'));
                saved.removedPrefixes.push(prefix);
                for (const key of saved.layouts) if (key.startsWith(prefix)) saved.layouts.delete(key);
                return 1;
            }
            assert.equal(mode, 2);
            tab.delete(text(kp, kn));
            return 1;
        },
        hb_local(op, ap, an, sp, sn, kp, kn, vp, vn) {
            const account = text(ap, an), scope = text(sp, sn);
            if (op === 7) {
                const key = text(kp, kn), descriptor = text(vp, vn);
                assert.ok(!native && account && scope === 'auth' && /^[0-9a-f]{32}$/.test(key));
                assert.ok(vn <= 65536 && !/(?:access_token|refresh_token|id_token|bearer |fixture_session|authorization)/i.test(descriptor));
                assert.ok(!saved.cookie || !descriptor.includes(saved.cookie));
                const profile = JSON.parse(descriptor);
                assert.ok(profile.account.id === account && profile.signal === key && profile.origin === origin);
                if (saved.adoptMode === 'blocked') {
                    calls.push('localAdopt');
                    return 0;
                }
                const id = enqueue('localAdopt', 18, saved.adoptMode === 'fail' ? 0 : 1);
                const item = queue.at(-1);
                // Test the controller against a guarded atomic ownership change.
                // A committed transaction can still have a delayed callback.
                item.commitOwner = () => {
                    if (item.committed) return;
                    if (!item.status || item.canceled || saved.signal !== key || saved.logout) {
                        item.status = 0;
                        return;
                    }
                    if (saved.owner && saved.owner !== account) {
                        saved.retired.push(saved.owner);
                        saved.edits.delete(saved.owner);
                    }
                    saved.owner = account;
                    saved.descriptor = descriptor;
                    item.committed = true;
                };
                return id;
            }
            if (op === 5 || op === 6) {
                assert.ok(account === avery.accountId || account === mina.accountId);
                assert.equal(!!scope, op === 5);
                assert.ok(!kn && !vn);
                saved.purges.push({ account, scope });
                if (!scope) saved.edits.delete(account);
                return enqueue(op === 5 ? 'clearServer' : 'clearAccount', 18, 1);
            }
            assert.ok(!native && !account && scope === 'auth' && text(kp, kn) === 'profile');
            if (op === 0) return enqueue('localRead', 18, saved.descriptor ? 1 : 2, saved.descriptor);
            if (op !== 2) {
                assert.equal(op, 1);
                const value = text(vp, vn);
                assert.ok(vn <= 65536 && !/(?:access_token|refresh_token|id_token|bearer |fixture_session|authorization)/i.test(value));
                assert.ok(!saved.cookie || !value.includes(saved.cookie));
                const profile = JSON.parse(value);
                assert.equal(profile.origin, origin);
                assert.ok(profile.signal === saved.signal);
            }
            // Commit in request order by default. A delayed callback and a very
            // late physical write from a different tab are distinct tests.
            const previous = saved.descriptor;
            saved.descriptor = op === 1 ? text(vp, vn) : '';
            const id = enqueue(op === 1 ? 'localWrite' : 'localRemove', 18, 1);
            queue.at(-1).commit = saved.descriptor;
            queue.at(-1).previous = previous;
            return id;
        },
        hb_secret(op, kp, kn, vp, vn) {
            assert.ok(native, 'Browser attempted secret storage');
            const key = text(kp, kn);
            if (op === 0) return enqueue('load', 15, secrets.has(key) ? 1 : 2, secrets.get(key));
            if (op === 1) secrets.set(key, text(vp, vn));
            else if (op === 2) secrets.delete(key);
            else assert.fail('Unexpected storage operation');
            return enqueue(op === 1 ? 'save' : 'erase', 15, 1);
        },
        hb_random(p, n) { randomFillSync(bytes(p, n)); return 1; },
        hb_digest(p, n) { return enqueue('digest', 14, 1, createHash('sha256').update(bytes(p, n)).digest('base64url')); },
        hb_authorize(p, n, cp, cn) {
            assert.ok(native);
            const reply = sessions.respond('authorize', new URL('http://127.0.0.1/qa/authorize'), {}, {
                url: text(p, n), callback: text(cp, cn),
            });
            assert.ok(!reply.status || reply.status === 204);
            return enqueue('authorize', 12, reply.status === 204 ? 0 : 1, reply.body);
        },
        hb_navigate(p, n) {
            assert.ok(!native);
            const url = new URL(text(p, n));
            if (origin === studioOrigin && url.origin === pickerOrigin) {
                assert.ok(text(p, n) === `${pickerOrigin}/`, 'Unexpected apex navigation');
                calls.push('returnPicker');
                return 1;
            }
            if (origin === pickerOrigin && url.origin === (saved.destination ?? studioOrigin)) {
                assert.ok(url.pathname === '/' && !url.search && url.hash.startsWith('#pick='));
                saved.intent = url.hash.slice(6);
                calls.push('pick');
                return 1;
            }
            assert.equal(url.origin, origin);
            assert.equal(url.pathname, '/auth/login');
            assert.equal(url.searchParams.get('return'), '/');
            if (tab.has('cloud.pick.arrival')) {
                assert.ok(['?return=%2F', '?return=%2F&prompt=login'].includes(url.search));
                assert.equal(saved.signal, '', 'Old identity survived until the login redirect');
                calls.push(url.searchParams.has('prompt') ? 'pickRetry' : 'pickLogin');
            } else {
                assert.equal(url.searchParams.get('provider'), 'github');
                calls.push('login');
            }
            const login = sessions.respond('login', url, {}, {});
            if (login.headers.Location === '/') return 1;
            const proof = `${saved.cookie}; ${login.headers['Set-Cookie'].split(';')[0]}`;
            const handoff = sessions.respond('handoff', new URL(login.headers.Location, origin), { cookie: proof }, {});
            saved.cookie = handoff.headers['Set-Cookie'][0].split(';')[0];
            return 1;
        },
    };
    exports = new WebAssembly.Instance(wasm, { env }).exports;
    exports.__wasm_call_ctors();
    const observe = (field, value) => withText(value, (p, n) => exports.hb_auth_observe(field, p, n));
    function snapshot() {
        const phase = phases[Number(observe(0))];
        if (history.at(-1) !== phase) history.push(phase);
        if (phase !== 'ready') {
            assert.equal(observe(1), 0n);
            assert.equal(observe(6), 1n);
        }
        return phase;
    }
    function event({ kind = 0, id = 0, status = 0, body = '' } = {}) {
        withText(body, (p, n) => exports.hb_auth_event(kind, Number(native), now, id, status, p, n));
        return snapshot();
    }
    function action(name, value = '', epoch = observe(1)) {
        // Production input goes through update before an action reads the event time.
        event({ kind: 1 });
        assert.ok(actions.includes(name));
        withText(value, (p, n) => exports.hb_auth_action(actions.indexOf(name), epoch, p, n));
        return snapshot();
    }
    function deliver(name = queue[0]?.name, status) {
        const index = queue.findIndex((item) => item.name === name);
        assert.ok(index >= 0, `Missing ${name} response`);
        const [item] = queue.splice(index, 1);
        if (item.commitOwner && (status === undefined || status === 1)) item.commitOwner();
        return event(status === undefined ? item : { ...item, status, body: '' });
    }
    function settle() {
        for (let i = 0; queue.length && i < 32; i++) deliver();
        assert.equal(queue.length, 0, 'Unbounded response loop');
        return snapshot();
    }
    function advance(ms) {
        const until = now + ms;
        for (let i = 0; alarm <= until; i++) {
            assert.ok(i < 20, 'Unbounded wake loop');
            now = alarm;
            alarm = Infinity;
            event();
        }
        now = until;
    }
    function ready(account = avery, server = studio) {
        assert.equal(snapshot(), 'ready');
        assert.equal(observe(4, account.accountId), 1n, 'Wrong account');
        assert.equal(observe(5, native ? server.serverId : origin), 1n, 'Wrong server');
        assert.equal(observe(6), native ? 0n : 1n, 'Incorrect bearer scope');
        assert.equal(observe(3), 0n, 'Workspace remained paused');
    }
    event();
    return {
        queue, calls, history, saved, tab, action, deliver, event, settle, advance, observe, ready, snapshot,
        // Match the app's post-update notification. Do not inject the ordinary
        // pre-action pointer event between a denial and its old epoch.
        noteDiscarded(epoch, pending) {
            withText(pending ? 'pending' : '', (p, n) => exports.hb_auth_action(12, epoch, p, n));
            return snapshot();
        },
        reorder(id, after) {
            withText(id, (p, n) => withText(after, (q, k) => exports.hb_auth_reorder(p, n, q, k)));
            return snapshot();
        },
        binding: () => binding && !saved.logout && binding.replace(/^local:/, '') === saved.signal
            ? binding.startsWith('local:') ? 'local' : 'online'
            : 'none',
        avatars, released, revocations, revokedCount: () => revoked.size,
        verifyGrant(server) {
            const token = access.get(server.serverId);
            assert.equal(observe(13, token), 1n, 'Active grant does not match the selected resource');
            const scope = sessions.scope(`/s/${server.key}/v0/bootstrap/desktop`, { authorization: `Bearer ${token}` });
            assert.equal(scope?.serverId, server.serverId);
            assert.equal(scope?.userId, server.userId);
        },
    };
}

// First native sign-in with multiple eligible memberships requires a user action.
// Keep it visible to the caller and never apply it implicitly to a restore.
function chooseFirst(app, id = studio.serverId) {
    if (app.observe(14) === 0n) return false;
    assert.equal(app.observe(8), 0n);
    assert.ok(!app.calls.includes('grant'));
    app.action('switch', id);
    return true;
}

function signedIn(native = true) {
    const login = controller({ native });
    assert.equal(login.settle(), 'signedOut');
    for (let i = 0; i < 100; i++) login.action('begin');
    if (native) {
        login.settle();
        assert.ok(chooseFirst(login));
        assert.equal(login.settle(), 'ready');
        assert.deepEqual(login.calls, ['load', 'digest', 'authorize', 'identity', 'session', 'servers', 'save', 'grant', 'save']);
        login.ready();
        return login;
    }
    assert.deepEqual(login.calls.filter(op => !op.startsWith('local')), ['webSession', 'login']);
    const hosted = controller({ native, saved: login.saved, tab: login.tab });
    hosted.settle();
    hosted.ready();
    assert.deepEqual(hosted.calls, ['webSession', 'localAdopt']);
    assert.equal(hosted.saved.signals, 1);
    assert.equal(hosted.tab.size, 0);
    return hosted;
}

for (const native of [true, false]) {
    const target = native ? 'native flow' : 'hosted flow';
    test(`${target}: delayed restore is silent, logout survives relaunch`, () => {
        const first = signedIn(native);
        const app = controller({ native, saved: first.saved });
        app.advance(2000);
        assert.equal(app.snapshot(), 'boot');
        app.deliver(native ? 'load' : 'localRead');
        assert.equal(app.snapshot(), 'ready');
        const epoch = app.observe(1);
        assert.equal(app.observe(3), 1n);
        assert.equal(app.observe(6), 1n);
        assert.equal(app.observe(4, avery.accountId), 1n);
        app.action('reconcile', '', epoch + 1n);
        app.advance(60000);
        assert.deepEqual(app.calls, [native ? 'load' : 'localRead']);
        assert.equal(app.queue.length, 0);
        app.action('reconcile');
        app.action('reconcile');
        app.advance(2000);
        assert.equal(app.observe(3), 1n);
        assert.equal(app.observe(6), 1n);
        assert.equal(app.observe(1), epoch);
        assert.deepEqual(app.calls, native ? ['load', 'servers'] : ['localRead', 'webSession']);
        app.settle();
        app.ready();
        assert.equal(app.observe(1), epoch);
        assert.deepEqual(app.history, ['boot', 'ready']);
        app.action('signOut');
        assert.equal(app.settle(), 'signedOut');
        assert.equal(app.saved.secrets.size, 0);
        assert.equal(controller({ native, saved: app.saved }).settle(), 'signedOut');
    });

    test(`${target}: the renewal deadline keeps the workspace and changes only the credential`, () => {
        const app = signedIn(native);
        const epoch = app.observe(1);
        const count = app.calls.length;
        app.advance(3569000);
        app.ready();
        assert.equal(app.calls.length, count);
        app.advance(1000);
        assert.deepEqual(app.calls.slice(count), [native ? 'refresh' : 'webRefresh']);
        if (native) app.ready();
        else {
            assert.equal(app.observe(3), 1n);
            assert.notEqual(app.binding(), 'online');
        }
        assert.equal(app.observe(2), 1n);
        app.settle();
        app.ready();
        assert.equal(app.observe(1), epoch);
        assert.equal(app.observe(2), 2n);
    });

    test(`${target}: simultaneous unauthorized responses share one refresh`, () => {
        const app = signedIn(native);
        const epoch = app.observe(1);
        app.saved.sessions.expire('server');
        for (let i = 0; i < 100; i++) app.action('unauthorized', '', epoch);
        assert.equal(app.observe(3), 1n);
        assert.equal(app.queue.length, 1);
        app.settle();
        app.ready();
        assert.equal(app.observe(1), epoch);
        assert.equal(app.observe(2), 2n);
    });
}

test('cancel before or after browser completion ignores the queued response and its timer', () => {
    for (const pending of ['digest', 'authorize', 'identity', 'session']) {
        const app = controller();
        app.settle();
        app.action('begin');
        while (app.queue[0]?.name !== pending) app.deliver();
        const requests = app.calls.length;
        app.action('cancel');
        assert.equal(app.queue[0].canceled, true);
        // Deliver despite cancellation to cover callbacks already queued by a platform.
        app.settle();
        app.advance(700000);
        assert.equal(app.snapshot(), 'signedOut');
        assert.equal(app.calls.length, requests);
        assert.equal(app.saved.secrets.size, 0);
    }
});

test('malformed and denied browser returns never reach the token endpoint', () => {
    for (const mode of ['cancel', 'deny', 'mismatch', 'duplicate', 'duplicateCode', 'wrongHost', 'wrongPath', 'fragment']) {
        const app = controller();
        app.settle();
        app.saved.sessions.authorize(mode);
        app.action('begin');
        assert.equal(app.settle(), mode === 'cancel' ? 'signedOut' : 'failed');
        assert.deepEqual(app.calls, ['load', 'digest', 'authorize']);
        assert.equal(app.saved.secrets.size, 0);
    }
});

test('timeout and expired codes require a fresh browser attempt', () => {
    const app = controller();
    app.settle();
    app.action('begin');
    app.deliver('digest');
    app.advance(600000);
    assert.equal(app.snapshot(), 'failed');
    app.saved.sessions.authorize('expired');
    app.action('retry');
    app.deliver('authorize');
    assert.equal(app.snapshot(), 'authorizing');
    assert.equal(app.settle(), 'failed');
    assert.equal(app.calls.includes('session'), false);
    app.saved.sessions.authorize('allow');
    app.action('retry');
    app.settle();
    assert.ok(chooseFirst(app));
    app.settle();
    app.ready();
});

test('empty and ineligible rosters stay idle until retry, then skip the unavailable server', () => {
    for (const mode of ['empty', 'ineligible']) {
        const app = controller();
        app.settle();
        app.saved.sessions.servers(mode);
        app.action('begin');
        assert.equal(app.settle(), 'noServer');
        app.advance(3600000);
        assert.equal(app.calls.includes('grant'), false);
        assert.equal(app.calls.filter((op) => op === 'servers').length, 1);
        app.saved.sessions.servers('mixed');
        app.action('retry');
        app.settle();
        app.ready(avery, orbit);
    }
});

test('three unavailable directory replies stop automatic retries', () => {
    const app = controller();
    app.settle();
    app.action('begin');
    for (const name of ['digest', 'authorize', 'identity', 'session']) app.deliver(name);
    app.deliver('servers', 503);
    app.advance(999);
    assert.equal(app.queue.length, 0);
    app.advance(1);
    app.deliver('servers', 503);
    app.advance(3999);
    assert.equal(app.queue.length, 0);
    app.advance(1);
    app.deliver('servers', 503);
    app.advance(60000);
    assert.equal(app.snapshot(), 'failed');
    assert.equal(app.calls.filter((name) => name === 'servers').length, 3);
    app.action('retry');
    app.settle();
    assert.ok(chooseFirst(app));
    app.settle();
    app.ready();
});

test('a delayed old refresh cannot replace a newer server or reopen it after logout', () => {
    const app = signedIn();
    select(app, orbit.serverId);
    app.settle();
    select(app, studio.serverId);
    app.settle();
    const epoch = app.observe(1);
    app.action('unauthorized');
    select(app, orbit.serverId);
    assert.equal(app.snapshot(), 'ready');
    assert.equal(app.observe(5, orbit.serverId), 1n);
    if (app.queue.some(item => item.name === 'grant')) app.deliver('grant');
    while (app.queue.some(item => item.name === 'save')) app.deliver('save');
    app.ready(avery, orbit);
    app.deliver('refresh');
    app.settle();
    app.ready(avery, orbit);
    const count = app.calls.length;
    app.action('unauthorized', '', epoch);
    assert.equal(app.calls.length, count);
    app.action('unauthorized');
    app.action('signOut');
    app.deliver('erase');
    app.settle();
    app.advance(3600000);
    assert.equal(app.snapshot(), 'signedOut');
    assert.equal(app.saved.secrets.size, 0);
    app.saved.sessions.select('harbor');
    app.action('begin');
    app.settle();
    app.ready(mina, mina.servers[0]);
});

test('the previous server never becomes ready during a slow selected-server restore', () => {
    const first = signedIn();
    select(first, orbit.serverId);
    first.settle();
    first.ready(avery, orbit);
    const app = controller({ saved: first.saved });
    app.advance(9000);
    app.deliver('load');
    assert.equal(app.observe(5, orbit.serverId), 1n);
    app.action('reconcile');
    app.advance(9000);
    app.deliver('servers');
    assert.deepEqual(app.history, ['boot', 'ready']);
    app.ready(avery, orbit);
});

test('two tabs recheck the shared cookie before showing any old or replacement workspace', () => {
    const saved = profile(true);
    const load = (tab) => controller({ native: false, saved, tab });
    const signal = { kind: 16, body: 'signal.session' };
    const first = load();
    const second = load();
    first.settle();
    second.settle();
    first.action('begin');
    const averyPage = load(first.tab);
    averyPage.settle();
    averyPage.ready();
    const epoch = averyPage.observe(1);
    const reloaded = load(first.tab);
    reloaded.settle();
    reloaded.action('reconcile');
    reloaded.settle();
    reloaded.ready();
    assert.equal(saved.signals, 1, 'Same-account reload announced a session change');
    averyPage.event({ kind: 16, body: 'unrelated' });
    assert.equal(averyPage.queue.length, 0);
    // Simulate an old page being resumed before the new identity returns.
    averyPage.event({ kind: 17 });
    assert.equal(averyPage.observe(7), 1n);
    assert.equal(averyPage.observe(8), 0n);
    saved.sessions.select('harbor');
    second.action('begin');
    const minaPage = load(second.tab);
    minaPage.settle();
    minaPage.ready(mina);
    assert.equal(saved.signals, 2);
    for (let i = 0; i < 100; i++) averyPage.event(signal);
    assert.equal(averyPage.queue.length, 1);
    averyPage.advance(5000);
    averyPage.deliver('webSession'); // superseded Avery reply
    assert.equal(averyPage.observe(7), 1n);
    assert.equal(averyPage.observe(8), 0n);
    assert.equal(averyPage.queue.length, 1);
    averyPage.deliver('webSession');
    averyPage.settle();
    averyPage.ready(mina);
    assert.ok(averyPage.observe(1) > epoch);
    assert.equal(averyPage.observe(7), 0n);
    assert.equal(averyPage.observe(8), 1n);
    assert.equal(saved.signals, 2, 'Storage notification created a feedback loop');
    const switched = averyPage.observe(1);
    averyPage.event({ kind: 17 });
    averyPage.settle();
    assert.equal(averyPage.observe(1), switched, 'Same account resumed with a different epoch');
    minaPage.action('signOut');
    minaPage.settle();
    assert.equal(saved.signals, 3);
    averyPage.event(signal);
    assert.equal(averyPage.observe(8), 0n);
    assert.equal(averyPage.settle(), 'signedOut');
    averyPage.advance(3600000);
    assert.equal(averyPage.queue.length, 0);
    assert.equal(saved.signals, 3);
});

function select(app, id) {
    const previous = app.observe(1);
    const before = app.calls.filter(op => op === 'grant').length;
    app.action('switch', id);
    if (previous === app.observe(1)) return;
    assert.equal(app.snapshot(), 'ready');
    assert.equal(app.observe(3), 1n);
    assert.equal(app.observe(6), 1n);
    assert.equal(app.observe(5, id), 1n);
    app.action('reconcile', '', previous);
    assert.equal(app.calls.filter(op => op === 'grant').length, before, 'Wrong epoch opened a transport');
    app.action('reconcile');
}

function awaitingDirectory(saved = profile()) {
    const app = controller({ saved });
    assert.equal(app.settle(), 'signedOut');
    app.action('begin');
    for (const op of ['digest', 'authorize', 'identity', 'session']) app.deliver(op);
    assert.equal(app.queue[0].name, 'servers');
    return app;
}

// The verified account can outlive an unselected native chooser. An account
// record alone must never grant access to a server or its pending edits.
function accountOnly(app) {
    assert.equal(app.saved.secrets.size, 1);
    const saved = JSON.parse([...app.saved.secrets.values()][0]);
    assert.equal(saved.account_id, avery.accountId);
    assert.ok(saved.account.access_token && saved.account.refresh_token);
    assert.ok(!saved.server_id && !saved.server_name && !saved.server_expires);
    assert.ok(!saved.server?.access_token && !saved.server?.refresh_token);
    assert.equal(saved.local.account.id, avery.accountId);
    assert.equal(saved.local.servers.length, 2);
    assert.ok(!saved.local.target && !saved.local.opened?.length);
    assert.equal(app.observe(8), 0n);
}

test('a restart before the first choice restores the account without opening a server', () => {
    const saved = profile();
    saved.sessions = createSessions({ avatars: true });
    const first = awaitingDirectory(saved);
    first.settle();
    accountOnly(first);
    assert.deepEqual(first.calls.slice(-2), ['servers', 'save']);
    const app = controller({ saved });
    app.settle();
    app.advance(120000);
    accountOnly(app);
    assert.deepEqual(app.calls, ['load']);
    assert.equal(app.observe(14), 1n);
    assert.equal(app.avatars.length, 2);
    assert.ok(app.avatars.every(item => item.local));
    assert.ok(chooseFirst(app, orbit.serverId));
    assert.equal(app.released.size, 2);
    app.deliver('grant');
    assert.equal(app.observe(8), 0n);
    assert.equal(app.queue[0].name, 'save');
    app.advance(300);
    assert.ok(!app.history.includes('ready'));
    app.deliver('save');
    app.ready(avery, orbit);
    assert.deepEqual(app.calls, ['load', 'grant', 'save']);
    const linked = JSON.parse([...saved.secrets.values()][0]);
    assert.equal(linked.server_id, orbit.serverId);
    assert.ok(linked.server.access_token && linked.server.refresh_token);
    assert.deepEqual(linked.local.opened, [orbit.serverId]);
});

test('a delayed account save cannot complete the later server save', () => {
    const app = awaitingDirectory();
    app.deliver('servers');
    accountOnly(app);
    const earlier = app.queue[0];
    assert.equal(earlier.name, 'save');
    assert.ok(chooseFirst(app));
    app.deliver('grant');
    assert.ok(earlier.canceled);
    assert.deepEqual(app.queue.map(item => item.name), ['save', 'save']);
    app.deliver('save');
    assert.equal(app.observe(8), 0n);
    assert.ok(!app.history.includes('ready'));
    app.deliver('save');
    app.ready();
});

test('the first server cannot mount after a failed secure save', () => {
    const app = awaitingDirectory();
    app.settle();
    accountOnly(app);
    assert.ok(chooseFirst(app));
    app.deliver('grant');
    app.deliver('save', 0);
    assert.ok(!app.history.includes('ready'));
    assert.equal(app.observe(8), 0n);
    assert.equal(app.snapshot(), 'failed');
});

test('another account in the directory cannot receive a workspace grant', () => {
    const app = awaitingDirectory();
    const directory = JSON.parse(app.queue[0].body);
    directory.account.id = mina.accountId;
    app.queue[0].body = JSON.stringify(directory);
    app.settle();
    assert.ok(!app.calls.includes('grant'));
    assert.ok(!app.history.includes('ready'));
    assert.equal(app.saved.secrets.size, 0);
    assert.equal(app.observe(8), 0n);
});

for (const change of ['opaque', 'account', 'audience', 'resource']) {
    test(`refuse a mismatched server grant before saving or mounting it (${change})`, () => {
        const app = awaitingDirectory();
        app.deliver('servers');
        app.deliver('save');
        accountOnly(app);
        assert.ok(chooseFirst(app));
        assert.equal(app.queue[0].name, 'grant');
        const grant = JSON.parse(app.queue[0].body);
        // The first Desktop QA failure used an opaque server grant. The other
        // variants isolate individual fields on our response-only fixture handle.
        const token = grant.access_token.split('.');
        const claims = JSON.parse(Buffer.from(token[1], 'base64url'));
        if (change === 'account') claims.sub = mina.accountId;
        if (change === 'audience') claims.aud[0] = 'https://orbit.happy-clusters.com/';
        if (change === 'resource') claims.happy_server = 'https://orbit.happy-clusters.com/';
        token[1] = Buffer.from(JSON.stringify(claims)).toString('base64url');
        grant.access_token = change === 'opaque' ? 'opaque-fixture' : token.join('.');
        app.queue[0].body = JSON.stringify(grant);
        app.settle();
        assert.equal(app.calls.filter(op => op === 'save').length, 1);
        assert.ok(!app.history.includes('ready'));
        accountOnly(app);
        assert.equal(app.observe(8), 0n);
    });
}

test('failed peer validation hides the former account through bounded retries', () => {
    const saved = profile(true);
    const login = controller({ saved, native: false });
    login.settle();
    login.action('begin');
    const first = controller({ saved, native: false, tab: login.tab });
    first.settle();
    first.ready();
    const second = controller({ saved, native: false });
    second.settle();
    second.action('reconcile');
    second.settle();
    second.ready();
    const count = first.calls.length + second.calls.length;
    // No idle reads in either tab between readiness and scheduled renewal.
    for (const app of [first, second]) app.advance(3500000);
    assert.equal(first.calls.length + second.calls.length, count);
    first.event({ kind: 16, body: 'signal.session' });
    first.advance(2500);
    for (const delay of [1000, 4000]) {
        first.deliver('webSession', 503);
        assert.equal(first.observe(8), 0n);
        first.advance(delay - 1);
        assert.equal(first.queue.length, 0);
        first.advance(1);
        assert.equal(first.queue.length, 1);
    }
    assert.equal(first.deliver('webSession', 503), 'failed');
    assert.equal(first.observe(8), 0n);
    first.advance(60000);
    assert.equal(first.queue.length, 0);
    second.action('signOut');
    second.settle();
    second.saved.sessions.select('harbor');
    second.action('begin');
    first.action('retry');
    first.settle();
    first.ready(mina);
});

test('a held cold switch keeps only the final choice and reuses grants on return', () => {
    const app = signedIn();
    const principal = app.observe(11);
    const grantCount = () => app.calls.filter(name => name === 'grant').length;
    select(app, orbit.serverId);
    app.ready();
    app.advance(100);
    for (let i = 0; i < 100; i++) app.action('switch', orbit.serverId);
    assert.equal(grantCount(), 2);
    app.action('switch', studio.serverId);
    app.ready();
    app.advance(50);
    app.deliver('grant');
    app.ready();
    assert.equal(app.observe(11), principal);
    select(app, orbit.serverId);
    // The first Orbit request was superseded. Its completion must not be
    // treated as a credential for the newly selected workspace.
    assert.equal(grantCount(), 3);
    app.advance(150);
    app.settle();
    app.ready(avery, orbit);
    assert.equal(app.observe(10), 0n);
    assert.equal(app.observe(11), principal);
    assert.equal(grantCount(), 3);
    app.advance(35);
    app.settle();
    select(app, studio.serverId);
    app.ready();
    assert.equal(app.observe(10), 1n);
    assert.equal(grantCount(), 3);
    app.advance(35);
    app.settle();
    assert.equal(app.calls.filter(name => name === 'servers').length, 1);
    assert.equal(app.calls.includes('revoke'), false);
    app.action('signOut');
    app.advance(150);
    app.settle();
    assert.equal(app.revokedCount(), 3);
    assert.equal(app.saved.secrets.size, 0);
    app.advance(3600000);
    assert.equal(app.queue.length, 0);
});

test('chooser releases its pictures and visible workspace requests match their servers', () => {
    const saved = profile();
    saved.sessions = createSessions({ avatars: true });
    const app = awaitingDirectory(saved);
    app.settle();
    assert.ok(chooseFirst(app));
    app.settle();
    app.ready();
    assert.equal(app.avatars.length, 2);
    assert.equal(app.released.size, 2);
    const pictures = JSON.parse(readFileSync(new URL('./fixtures/avatars/metadata.json', import.meta.url)));
    for (const server of [studio, orbit, studio]) {
        select(app, server.serverId);
        app.settle();
        app.ready(avery, server);
        assert.ok(app.observe(12, server.serverId) > 0n);
        assert.deepEqual(app.avatars.at(-1), { id: server.serverId, digest: pictures[server.name.toLowerCase()].digest });
    }
    assert.equal(app.avatars.length, 5);
    assert.equal(app.observe(12, mina.servers[0].serverId), 0n);
    app.action('signOut');
    app.settle();
    assert.equal(app.observe(12, studio.serverId), 0n);
});

// The shared workspace manifest is supplied by the scale harness. Keep this
// test runnable in a controller-only checkout without loading any task rows.
if (process.env.HAPPY_BLOOD_TEST_SCALE) {
    const { servers: scale } = JSON.parse(readFileSync(process.env.HAPPY_BLOOD_TEST_SCALE));
    test('a fully pictured 50-server chooser requests only its seven visible rows and releases each handle once', () => {
        const saved = profile();
        saved.directory = scale;
        saved.sessions = createSessions({ scale, avatars: true });
        for (const server of scale) saved.sessions.avatar(server.key, 'replacement');
        const app = awaitingDirectory(saved);
        app.settle();
        const ids = list => list.map(server => server.serverId);
        assert.equal(app.observe(14), 1n);
        assert.deepEqual(app.avatars.map(item => item.id), ids(scale.slice(0, 7)));
        for (let i = 0; i < 100; i++) app.event({ kind: 1 });
        assert.equal(app.avatars.length, 7);
        app.event({ kind: 5, body: 'End' });
        assert.deepEqual(app.avatars.slice(7).map(item => item.id), ids(scale.slice(-7)));
        assert.equal(app.released.size, 7);
        app.event({ kind: 5, body: 'ArrowUp' });
        assert.equal(app.avatars.length, 14);
        // Moving focus up six more rows reveals one entry above the viewport.
        for (let i = 0; i < 6; i++) app.event({ kind: 5, body: 'ArrowUp' });
        assert.deepEqual(app.avatars.slice(14).map(item => item.id), [scale[42].serverId]);
        assert.equal(app.released.size, 8);
        app.event({ kind: 5, body: 'Home' });
        assert.deepEqual(app.avatars.slice(15).map(item => item.id), ids(scale.slice(0, 7)));
        assert.equal(app.released.size, 15);
        assert.ok(chooseFirst(app, scale[0].serverId));
        app.settle();
        app.ready(avery, scale[0]);
        assert.equal(app.avatars.length, 22);
        assert.equal(app.released.size, 22);
        assert.equal(app.calls.filter(op => op === 'grant').length, 1);
    });
    test('all 50 selections bind their grants, evict the ninth inactive server and restore the last choice', () => {
        const saved = profile();
        saved.directory = scale;
        saved.sessions = createSessions({ scale, avatars: true });
        const app = awaitingDirectory(saved);
        app.settle();
        assert.ok(chooseFirst(app, scale[0].serverId));
        app.settle();
        assert.equal(app.observe(9), 50n);
        const grantCount = () => app.calls.filter(name => name === 'grant').length;
        for (const [index, server] of scale.entries()) {
            if (index) {
                select(app, server.serverId);
                app.advance(150);
                app.deliver('grant');
                app.advance(35);
                app.settle();
            }
            app.ready(avery, server);
            app.verifyGrant(server);
            assert.equal(grantCount(), index + 1);
            assert.equal(app.revocations.length, Math.max(0, index - 8));
            if (index >= 9) assert.equal(app.revocations.at(-1), scale[index - 9].serverId);
        }
        assert.deepEqual(app.avatars.map(picture => picture.id), scale.slice(0, 2).map(server => server.serverId));
        assert.equal(app.calls.filter(op => op === 'servers').length, 1);
        assert.equal(app.calls.filter(op => op === 'refresh').length, 0);
        assert.equal(app.revokedCount(), 41);
        const restored = controller({ saved: { ...saved, secrets: new Map(saved.secrets) } });
        restored.settle();
        assert.equal(restored.observe(5, scale.at(-1).serverId), 1n);
        assert.equal(restored.observe(6), 1n);
        restored.action('reconcile');
        restored.settle();
        restored.ready(avery, scale.at(-1));
        assert.deepEqual(restored.calls, ['load', 'servers']);
        select(app, scale[0].serverId);
        assert.equal(grantCount(), 51, 'Evicted server reused an old grant');
        app.settle();
        app.ready(avery, scale[0]);
        app.verifyGrant(scale[0]);
        assert.equal(app.revocations.at(-1), scale[41].serverId);
        select(app, scale.at(-1).serverId);
        app.settle();
        app.ready(avery, scale.at(-1));
        app.verifyGrant(scale.at(-1));
        assert.equal(grantCount(), 51, 'A recent visit requested a grant again');
        assert.deepEqual(app.avatars.map(picture => picture.id), scale.slice(0, 2).map(server => server.serverId));
        app.action('signOut');
        app.settle();
        assert.equal(app.revokedCount(), 52, 'Expected all 51 server grants and one account grant revoked');
        assert.equal(app.saved.secrets.size, 0);
        assert.equal(app.observe(8), 0n);
    });
}

test('a stale inactive grant is revoked before revisiting the former server', () => {
    const app = awaitingDirectory();
    app.deliver('servers');
    app.deliver('save');
    assert.ok(chooseFirst(app));
    const grant = JSON.parse(app.queue[0].body);
    grant.expires_in = 60;
    app.queue[0].body = JSON.stringify(grant);
    app.settle();
    app.ready();
    select(app, orbit.serverId);
    app.settle();
    app.ready(avery, orbit);
    app.advance(61000);
    select(app, studio.serverId);
    assert.deepEqual(app.revocations, [studio.serverId]);
    app.settle();
    app.ready();
    assert.equal(app.observe(10), 0n);
    assert.equal(app.calls.filter(op => op === 'grant').length, 3);
});

test('offline pictures stay local until account revalidation finishes', () => {
    const saved = profile();
    saved.sessions = createSessions({ avatars: true });
    const app = awaitingDirectory(saved);
    app.settle();
    assert.ok(chooseFirst(app));
    app.settle();
    const reloaded = controller({ saved });
    reloaded.deliver('load');
    for (const stage of ['offline', 'reconciling', 'verified']) {
        if (stage === 'reconciling') reloaded.action('reconcile');
        if (stage === 'verified') reloaded.settle();
        for (const server of [studio, orbit]) {
            assert.ok(reloaded.observe(12, server.serverId) > 0n);
            const image = reloaded.avatars.at(-1);
            assert.equal(image.id, server.serverId);
            assert.equal(!!image.local, stage !== 'verified');
        }
    }
    reloaded.action('signOut');
    assert.equal(reloaded.observe(12, orbit.serverId), 0n);
});

checkPicker({ controller, profile, avery, mina, pickerOrigin, studioOrigin });
checkProfiles({ controller, profile, avery, mina, studio, orbit, signedIn, select });

checkRoster({ controller, profile, avery, awaitingDirectory, chooseFirst, select });
checkNotice({ controller, profile, signedIn, mina, orbit });
checkAdoption({ controller, profile, avery, mina });
