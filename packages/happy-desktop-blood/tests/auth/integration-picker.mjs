// Production controller, real fake-service responses and separate per-host
// cookie, profile and sessionStorage stores. Nothing leaves this process.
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
    }
    function start(saved, marker = intent()) {
        const tab = new Map([[arrival, marker]]);
        const page = open(saved, tab);
        covered(page);
        assert.deepEqual(page.calls, ['pickLogin']);
        assert.ok(tab.get(sent) === marker);
        return tab;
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
                const page = open(saved, new Map([[arrival, marker]]));
                assert.equal(page.settle(), 'failed');
                covered(page);
                assert.deepEqual(page.calls, []);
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
