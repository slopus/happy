// Run against integration.blood compiled with the production auth module.
// Delivery is explicit so a test can roll time forward between any two events.
import assert from 'node:assert/strict';
import { createHash, randomFillSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { before, after } from 'node:test';
import { createSessions } from './fixtures/sessions.mjs';

const wasm = new WebAssembly.Module(readFileSync(process.argv[2]));
const [avery, mina] = JSON.parse(readFileSync(new URL('./fixtures/accounts.json', import.meta.url)));
const [studio, orbit] = avery.servers;
const origin = 'https://studio.happybases.com';
const api = 'https://api.happy-clusters.com';
const phases = ['boot', 'signedOut', 'authorizing', 'connecting', 'noServer', 'failed', 'ready'];
const actions = ['none', 'begin', 'cancel', 'retry', 'signOut', 'switch', 'unauthorized', 'unavailable'];
const utf8 = new TextDecoder('utf-8', { fatal: true });
const clock = Date.now;
before(() => { Date.now = () => 1700000000000; });
after(() => { Date.now = clock; });

function profile(sharedStudio = false) {
    return { sessions: createSessions({ webServer: 'studio', sharedStudio }), secrets: new Map(), cookie: '', signals: 0 };
}

function controller({ saved = profile(), native = true, tab = new Map() } = {}) {
    const { sessions, secrets } = saved;
    const queue = [], calls = [], history = [];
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
            [`GET ${origin}/auth/session`]: 'webSession',
            [`POST ${origin}/auth/refresh`]: 'webRefresh',
            [`POST ${origin}/auth/logout`]: 'logout',
        };
        const grant = native && url.origin === api && method === 'POST' && /^\/v1\/servers\/[^/]+\/token$/.test(url.pathname);
        const name = grant ? 'grant' : routes[key];
        assert.ok(name && !url.search && !url.hash && !url.username && !url.password, 'Unexpected auth destination');
        assert.equal(tn > 0, name === 'servers' || name === 'grant');
        assert.equal(mode, ['identity', 'refresh', 'revoke'].includes(name) ? 1 : 0);
        const headers = tn ? { authorization: `Bearer ${text(tp, tn)}` } : { cookie: saved.cookie };
        const body = mode ? Object.fromEntries(new URLSearchParams(text(bp, bn))) : JSON.parse(text(bp, bn) || '{}');
        const reply = sessions.respond(name, url, headers, body);
        const cookie = reply.headers?.['Set-Cookie'];
        if (cookie) saved.cookie = cookie.split(';')[0];
        return enqueue(name, 9, reply.status ?? 200, JSON.stringify(reply.body) ?? '');
    }

    const env = {
        hb_slot(id) { if (id) slot = id; return slot; },
        hb_invalidate() {},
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
        hb_load(mode, kp, kn, out, cap) {
            assert.equal(mode, 2);
            const value = Buffer.from(tab.get(text(kp, kn)) ?? '');
            if (value.length <= cap) bytes(out, value.length).set(value);
            return value.length;
        },
        hb_store(mode, kp, kn, vp, vn) {
            assert.ok(!native);
            const key = text(kp, kn);
            if (mode === 2) {
                assert.equal(key, 'cloud.login');
                tab.set(key, text(vp, vn));
            } else {
                assert.equal(mode, 0);
                assert.equal(key, 'signal.session');
                assert.ok(/^[\da-f]{32}$/.test(text(vp, vn)));
                saved.signals++;
            }
            return 1;
        },
        hb_remove(mode, kp, kn) {
            assert.equal(mode, 2);
            tab.delete(text(kp, kn));
            return 1;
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
            assert.equal(url.origin, origin);
            assert.equal(url.pathname, '/auth/login');
            assert.equal(url.searchParams.get('provider'), 'github');
            assert.equal(url.searchParams.get('return'), '/');
            const login = sessions.respond('login', url, {}, {});
            const proof = `${saved.cookie}; ${login.headers['Set-Cookie'].split(';')[0]}`;
            const handoff = sessions.respond('handoff', new URL(login.headers.Location, origin), { cookie: proof }, {});
            saved.cookie = handoff.headers['Set-Cookie'][0].split(';')[0];
            calls.push('login');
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
    return { queue, calls, history, saved, tab, action, deliver, event, settle, advance, observe, ready, snapshot };
}

function signedIn(native = true) {
    const login = controller({ native });
    assert.equal(login.settle(), 'signedOut');
    for (let i = 0; i < 100; i++) login.action('begin');
    if (native) {
        assert.equal(login.settle(), 'ready');
        assert.deepEqual(login.calls, ['load', 'digest', 'authorize', 'identity', 'session', 'servers', 'grant', 'save']);
        login.ready();
        return login;
    }
    assert.deepEqual(login.calls, ['webSession', 'login']);
    const hosted = controller({ native, saved: login.saved, tab: login.tab });
    hosted.settle();
    hosted.ready();
    assert.deepEqual(hosted.calls, ['webSession']);
    assert.equal(hosted.saved.signals, 1);
    assert.equal(hosted.tab.size, 0);
    return hosted;
}

for (const native of [true, false]) {
    const target = native ? 'native flow' : 'hosted flow';
    test(`${target}: delayed restore is silent, logout survives relaunch`, () => {
        const first = signedIn(native);
        const app = controller({ native, saved: first.saved });
        while (app.queue.length) {
            app.advance(2000);
            assert.equal(app.snapshot(), 'boot');
            app.deliver();
        }
        app.ready();
        assert.deepEqual(app.history, ['boot', 'ready']);
        assert.deepEqual(app.calls, native ? ['load', 'servers'] : ['webSession']);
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
        app.ready();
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
    app.ready();
});

test('a delayed old refresh cannot replace a newer server or reopen it after logout', () => {
    const app = signedIn();
    const epoch = app.observe(1);
    app.action('unauthorized');
    app.action('switch', orbit.serverId);
    assert.equal(app.snapshot(), 'boot');
    app.deliver('grant');
    app.deliver('save');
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
    first.action('switch', orbit.serverId);
    first.settle();
    first.ready(avery, orbit);
    const app = controller({ saved: first.saved });
    app.advance(9000);
    app.deliver('load');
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
