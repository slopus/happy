// Production controller, real fake-service responses and separate per-host
// cookie, profile and sessionStorage stores. Nothing leaves this process.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessions } from './fixtures/sessions.mjs';

export function checkPicker({ controller, profile, avery, mina, pickerOrigin, studioOrigin }) {
    const open = (saved, tab = new Map()) => controller({ saved, tab, native: false });
    const arrival = 'cloud.pick.arrival';
    const sent = 'cloud.pick.sent';
    function intent() {
        const picker = profile();
        picker.sessions = createSessions({ picker: true });
        picker.origin = pickerOrigin;
        const login = open(picker);
        login.settle();
        login.action('begin');
        const active = open(picker, login.tab);
        active.settle();
        assert.deepEqual(active.calls, ['webSession', 'servers', 'digest', 'pick']);
        const marker = picker.intent;
        assert.ok(/^\d{13}\.[0-9a-f]{32}\.[\w-]{43}$/.test(marker));
        const input = `happy-pick-v1\n${studioOrigin}\n${marker.slice(0, 46)}\n${avery.accountId}`;
        assert.ok(marker.slice(47) === createHash('sha256').update(input).digest('base64url'));
        return marker;
    }
    function workspace(prior) {
        const saved = profile(true);
        if (prior) {
            saved.sessions.select(prior);
            const login = open(saved);
            login.settle();
            login.action('begin');
            const page = open(saved, login.tab);
            page.settle();
            page.ready(prior === 'studio' ? avery : mina);
            assert.ok(saved.descriptor);
        }
        saved.sessions.select('studio');
        return saved;
    }
    function covered(app) {
        assert.ok(!app.history.includes('ready'), 'Workspace opened before the selected account matched');
        assert.equal(app.observe(8), 0n);
        assert.equal(app.avatars.length, 0);
        assert.ok(!app.calls.includes('localRead'));
        assert.ok(!app.calls.includes('localWrite'));
        assert.ok(!app.calls.includes('localAdopt'));
    }
    function start(saved, marker = intent()) {
        const tab = new Map([[arrival, marker]]);
        const page = open(saved, tab);
        covered(page);
        assert.deepEqual(page.calls, ['pickLogin']);
        assert.ok(tab.get(sent) === marker);
        assert.equal(saved.signal, '', 'Saved marker survived the picker redirect');
        return tab;
    }
    test('Settings uses the exact picker root and direct hosted server changes are ignored', () => {
        const saved = workspace('studio');
        const studio = open(saved);
        studio.deliver('localRead');
        studio.action('reconcile');
        studio.settle();
        studio.ready(avery);
        const initial = studio.calls.length;
        studio.action('switch', avery.servers[1].serverId);
        studio.ready(avery);
        assert.equal(studio.calls.length, initial);
        assert.equal(studio.observe(14), 0n);
        studio.action('picker');
        assert.deepEqual(studio.calls.slice(initial), ['returnPicker']);
    });
    const explicit = 'cloud.switch';
    for (const size of [0, 1, 2, 50]) {
        if (size === 50 && !process.env.HAPPY_BLOOD_TEST_SCALE) continue;
        test(`explicit web picker with a fresh login and ${size} eligible servers`, () => {
            const picker = profile();
            const scale = size === 50 ? JSON.parse(readFileSync(process.env.HAPPY_BLOOD_TEST_SCALE)).servers : undefined;
            picker.sessions = createSessions({ picker: true, scale });
            picker.sessions.servers(size === 0 ? 'empty' : size === 1 ? 'studioOnly' : 'ready');
            picker.origin = pickerOrigin;
            const tab = new Map([[explicit, '1']]);
            const first = open(picker, tab);
            assert.equal(first.settle(), 'signedOut');
            first.action('begin');
            const page = open(picker, tab);
            page.settle();
            assert.deepEqual(page.calls, ['webSession', 'servers']);
            assert.equal(page.observe(8), 0n);
            assert.equal(page.avatars.length, 0);
            if (!size) {
                assert.equal(page.observe(14), 0n);
                assert.equal(page.snapshot(), 'noServer');
                return;
            }
            assert.equal(page.observe(14), 1n);
            assert.equal(tab.get(explicit), '1');
            page.advance(60000);
            page.action('switch', 'unknown');
            assert.equal(page.observe(14), 1n);
            assert.equal(page.calls.length, 2);
            const server = scale ? scale.at(-1) : avery.servers[size - 1];
            picker.destination = `https://${server.key ?? server.name.toLowerCase()}.happybases.com`;
            page.action('switch', server.serverId);
            page.settle();
            assert.deepEqual(page.calls, ['webSession', 'servers', 'digest', 'pick']);
            assert.ok(!tab.has(explicit));
            assert.ok(picker.intent);
            const input = `happy-pick-v1\n${picker.destination}\n${picker.intent.slice(0, 46)}\n${avery.accountId}`;
            assert.ok(picker.intent.slice(47) === createHash('sha256').update(input).digest('base64url'));
        });
    }
    for (const prior of [undefined, 'studio', 'harbor']) {
        test(`picker verifies Avery before any local access (prior ${prior ?? 'none'})`, () => {
            const saved = workspace(prior);
            const count = saved.signals;
            const tab = start(saved);
            const page = open(saved, tab);
            covered(page);
            assert.deepEqual(page.calls, ['webSession']);
            page.deliver('webSession');
            covered(page);
            assert.deepEqual(page.calls, ['webSession', 'digest']);
            assert.equal(saved.signals, count);
            page.advance(2500);
            page.deliver('digest');
            assert.equal(page.observe(8), 0n);
            assert.equal(page.binding(), 'local');
            assert.ok(tab.has('cloud.pick.arrival') && tab.has('cloud.pick.sent'));
            assert.equal(page.queue[0].name, 'localAdopt');
            page.settle();
            page.ready(avery);
            assert.equal(saved.signals, count + 1);
            assert.equal(tab.size, 0);
            assert.equal(JSON.parse(saved.descriptor).account.id, avery.accountId);
        });
    }
    test('picker rejects the wrong verified account, retains intent across reload and retries explicitly', () => {
        const saved = workspace('harbor');
        const count = saved.signals;
        saved.sessions.select('harbor');
        const tab = start(saved);
        const wrong = open(saved, tab);
        assert.equal(wrong.settle(), 'failed');
        covered(wrong);
        const again = open(saved, tab);
        assert.equal(again.settle(), 'failed');
        covered(again);
        assert.ok(tab.has(arrival) && tab.has(sent));
        assert.equal(saved.signals, count);
        saved.sessions.select('studio');
        again.action('retry');
        assert.equal(again.calls.at(-1), 'pickRetry');
        const fixed = open(saved, tab);
        fixed.settle();
        fixed.ready(avery);
        assert.equal(tab.size, 0);
    });
    for (const stage of ['webSession', 'digest']) {
        test(`picker rejects a ${stage} reply superseded by a second account before notification`, () => {
            const saved = workspace('harbor');
            const peer = open(saved);
            peer.deliver('localRead');
            peer.action('reconcile');
            peer.settle();
            peer.ready(mina);
            const tab = start(saved);
            const page = open(saved, tab);
            if (stage === 'digest') page.deliver('webSession');
            covered(page);
            assert.equal(page.queue[0].name, stage);
            // Simulate another tab taking ownership while this response waits.
            peer.event({ kind: 16, body: 'signal.session' });
            assert.equal(peer.settle(), 'signedOut');
            saved.sessions.select('harbor');
            peer.action('begin');
            const other = open(saved, peer.tab);
            other.settle();
            other.ready(mina);
            const count = saved.signals;
            const descriptor = saved.descriptor;
            page.deliver(stage);
            covered(page);
            page.settle();
            covered(page);
            assert.ok(tab.has(arrival) && tab.has(sent));
            assert.ok(saved.descriptor === descriptor, 'Stale picker changed the saved workspace');
            assert.equal(saved.signals, count);
            const retry = open(saved, tab);
            assert.equal(retry.settle(), 'failed');
            covered(retry);
            saved.sessions.select('studio');
            retry.action('retry');
            assert.equal(retry.calls.at(-1), 'pickRetry');
            const fresh = open(saved, tab);
            fresh.deliver('webSession');
            covered(fresh);
            fresh.deliver('digest');
            fresh.settle();
            fresh.ready(avery);
            assert.equal(tab.size, 0);
            assert.equal(saved.signals, count + 1);
            assert.equal(JSON.parse(saved.descriptor).account.id, avery.accountId);
        });
    }
    for (const failure of ['malformed', 'expired', 'future', 'wrong digest', 'replaced intent', 'expired session', 'digest failure', 'denied']) {
        test(`picker stays covered for ${failure}`, () => {
            const saved = workspace('harbor');
            const count = saved.signals;
            let marker = intent();
            if (failure === 'malformed') marker = 'invalid';
            if (failure === 'expired') marker = `${Date.now() - 600000}${marker.slice(13)}`;
            if (failure === 'future') marker = `${Date.now() + 60000}${marker.slice(13)}`;
            if (failure === 'wrong digest') marker = marker.slice(0, 47) + 'A'.repeat(43);
            if (failure === 'denied') saved.sessions.authorize('deny');
            if (['malformed', 'expired', 'future'].includes(failure)) {
                const { cookie, signal, descriptor, removals } = saved;
                const page = open(saved, new Map([[arrival, marker]]));
                assert.equal(page.settle(), 'failed');
                covered(page);
                assert.deepEqual(page.calls, []);
                assert.equal(page.binding(), 'none');
                page.action('retry');
                covered(page);
                assert.deepEqual(page.calls, ['returnPicker']);
                assert.ok(page.tab.get(arrival) === marker, 'Invalid picker marker was silently discarded');
                assert.equal(saved.signals, count);
                assert.ok(saved.descriptor === descriptor && saved.signal === signal, 'Retry changed local authority');
                assert.ok(saved.cookie === cookie, 'Retry changed the prior cookie');
                assert.equal(saved.removals, removals);
                assert.equal(page.binding(), 'none');
                const reopened = open(saved, page.tab);
                assert.equal(reopened.settle(), 'failed');
                covered(reopened);
                assert.deepEqual(reopened.calls, []);
                return;
            }
            const tab = start(saved, marker);
            if (failure === 'expired session') saved.sessions.expire();
            const page = open(saved, tab);
            page.deliver('webSession');
            if (failure === 'replaced intent') tab.set(arrival, intent());
            if (failure === 'digest failure') page.deliver('digest', 0);
            assert.equal(page.settle(), 'failed');
            covered(page);
            assert.equal(saved.signals, count);
            assert.ok(tab.has(arrival));
        });
    }
}
