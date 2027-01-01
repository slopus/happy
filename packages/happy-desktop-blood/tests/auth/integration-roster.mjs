import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createSessions } from './fixtures/sessions.mjs';

const rail = JSON.parse(readFileSync(new URL('./fixtures/rail/manifest.json', import.meta.url)));
const badges = JSON.parse(readFileSync(new URL('./fixtures/avatars/metadata.json', import.meta.url)));
const [studio, orbit, atlas, art, emoji, blank, beacon] = rail.servers;

export function checkRoster({ controller, profile, avery, awaitingDirectory, chooseFirst, select }) {
    function firstVisit() {
        const saved = profile();
        saved.directory = rail.servers;
        saved.sessions = createSessions({ rail, avatars: true });
        const app = awaitingDirectory(saved);
        app.settle();
        assert.equal(app.observe(14), 1n);
        assert.equal(app.observe(8), 0n);
        assert.deepEqual(app.avatars.map(item => item.id), [studio, orbit, beacon].map(item => item.serverId));
        assert.ok(!app.calls.includes('grant'));
        app.advance(1000);
        assert.ok(chooseFirst(app));
        app.settle();
        app.ready();
        assert.equal(app.observe(9), 17n);
        assert.equal(app.observe(15), 1n);
        assert.equal(app.observe(16, studio.serverId), 1n);
        return app;
    }
    function ordered(app, list) {
        assert.equal(app.observe(15), BigInt(list.length));
        for (const server of rail.servers) {
            const rank = list.indexOf(server) + 1;
            assert.equal(app.observe(16, server.serverId), BigInt(rank), `Wrong rank for ${server.key}`);
        }
    }
    function open(app, server, active, timings) {
        const before = app.observe(1);
        const id = server.serverId;
        const calls = app.calls.length;
        const started = performance.now();
        app.action('switch', id);
        assert.equal(app.observe(17, id), 1n);
        const pendingMs = performance.now() - started;
        app.ready(avery, active);
        assert.deepEqual(app.calls.slice(calls), ['grant']);
        assert.equal(app.observe(1), before);
        assert.equal(app.observe(16, id), 0n);
        app.advance(150);
        app.ready(avery, active);
        assert.equal(app.observe(17, id), 1n);
        const received = performance.now();
        app.deliver('grant');
        app.settle();
        app.ready(avery, server);
        const completedMs = performance.now() - received;
        assert.equal(app.calls.slice(calls).filter(op => op === 'grant').length, 1);
        app.verifyGrant(server);
        if (timings) timings.push({ server: server.key, pendingMs, completedMs });
    }
    function pictures(app, local) {
        const before = app.avatars.length;
        for (const server of [studio, orbit, atlas, art, emoji, blank, beacon]) {
            const result = app.observe(12, server.serverId);
            if (!server.picture) {
                assert.equal(result, 0n);
                continue;
            }
            assert.ok(result > 0n);
            const image = app.avatars.at(-1);
            assert.equal(image.id, server.serverId);
            assert.equal(!!image.local, local);
            assert.equal(image.digest, badges[server.picture].digest);
        }
        assert.equal(app.avatars.length - before, 3);
    }
    function originalDirectory(app, list = rail.servers.slice(0, 17)) {
        assert.equal(app.observe(9), BigInt(list.length));
        const { local } = JSON.parse([...app.saved.secrets.values()][0]);
        assert.deepEqual(local.servers.map(item => item.id), list.map(item => item.serverId));
    }
    function openSeven(timings) {
        const app = firstVisit();
        const linked = rail.servers.slice(0, 7);
        for (let index = 1; index < linked.length; index++) {
            open(app, linked[index], linked[index - 1], timings);
            // The chooser stays in directory order. Desktop sorts these linked
            // servers by their handles, placing Studio after all scale rows.
            ordered(app, [...linked.slice(1, index + 1), studio]);
            originalDirectory(app);
        }
        app.ready(avery, beacon);
        return app;
    }
    test('the seven Desktop links restore in handle order with Beacon active and unchanged picker order', t => {
        const timings = [];
        const app = openSeven(timings);
        assert.equal(timings.length, 6);
        // Record only the in-memory controller and host work. The simulated
        // response delay is separate from CPU time and native presentation.
        for (const { server, pendingMs, completedMs } of timings) {
            t.diagnostic(`${server} pending ${pendingMs.toFixed(3)} ms, held 150 ms simulated, completion ${completedMs.toFixed(3)} ms, one grant`);
        }
        const order = [orbit, atlas, art, emoji, blank, beacon, studio];
        const reload = controller({ saved: app.saved });
        reload.settle();
        reload.advance(120000);
        assert.deepEqual(reload.calls, ['load']);
        assert.equal(reload.observe(3), 1n);
        assert.equal(reload.observe(5, beacon.serverId), 1n);
        assert.equal(reload.observe(6), 1n);
        ordered(reload, order);
        originalDirectory(reload);
        reload.action('reconcile');
        ordered(reload, order);
        originalDirectory(reload);
        reload.settle();
        reload.ready(avery, beacon);
        ordered(reload, order);
        originalDirectory(reload);
        assert.equal(reload.calls.filter(op => op === 'servers').length, 1);
        assert.ok(!reload.calls.includes('grant'));
    });
    test('a 17-server directory opens one membership at a time, persists order and scopes pictures', () => {
        const app = openSeven();
        assert.equal(app.calls.filter(c => c === 'grant').length, 7);
        assert.equal(app.calls.filter(c => c === 'servers').length, 1);
        assert.equal(app.avatars.length, 3);
        assert.equal(app.released.size, 3);
        pictures(app, false);
        const revision = app.observe(19);
        app.reorder(beacon.serverId, studio.serverId);
        app.settle();
        const order = [orbit, atlas, art, emoji, blank, studio, beacon];
        ordered(app, order);
        originalDirectory(app);
        assert.ok(app.observe(19) > revision);
        const reload = controller({ saved: app.saved });
        reload.settle();
        assert.deepEqual(reload.calls, ['load']);
        assert.equal(reload.observe(14), 0n);
        assert.equal(reload.observe(3), 1n);
        assert.equal(reload.observe(5, beacon.serverId), 1n);
        assert.equal(reload.observe(9), 17n);
        ordered(reload, order);
        pictures(reload, true);
        reload.action('reconcile');
        reload.settle();
        reload.ready(avery, beacon);
        ordered(reload, order);
        pictures(reload, false);
        assert.equal(reload.calls.filter(c => c === 'servers').length, 1);
        assert.equal(reload.calls.filter(c => c === 'grant').length, 0);
        const calls = reload.calls.length;
        reload.advance(300000);
        assert.equal(reload.calls.length, calls);
    });
    test('a drag pins the existing links while later additions sort by handle and removed entries disappear', () => {
        const app = openSeven();
        const before = app.calls.length;
        app.reorder(studio.serverId, orbit.serverId);
        app.settle();
        const fixed = [orbit, studio, atlas, art, emoji, blank, beacon];
        ordered(app, fixed);
        originalDirectory(app);
        assert.deepEqual(app.calls.slice(before), ['save']);
        const [eight, nine] = rail.servers.slice(7, 9);
        open(app, nine, beacon);
        ordered(app, [...fixed, nine]);
        open(app, eight, nine);
        ordered(app, [...fixed, eight, nine]);
        originalDirectory(app);
        const reload = controller({ saved: app.saved });
        reload.settle();
        ordered(reload, [...fixed, eight, nine]);
        originalDirectory(reload);
        assert.deepEqual(reload.calls, ['load']);
        assert.equal(reload.observe(5, eight.serverId), 1n);
        app.saved.sessions.roster('removed');
        reload.action('reconcile');
        reload.settle();
        reload.ready(avery, eight);
        ordered(reload, [...fixed.slice(1), eight, nine]);
        originalDirectory(reload, rail.servers.slice(0, 17).filter(item => item !== orbit));
        assert.ok(!reload.calls.includes('grant'));
        assert.ok(app.saved.purges.some(p => p.scope.includes(orbit.serverId)));
        const final = controller({ saved: app.saved });
        final.settle();
        ordered(final, [...fixed.slice(1), eight, nine]);
        assert.equal(final.observe(5, eight.serverId), 1n);
        originalDirectory(final, rail.servers.slice(0, 17).filter(item => item !== orbit));
        assert.deepEqual(final.calls, ['load']);
    });
    test('changed directory removes a linked workspace and leaves added and onboarding entries unlinked', () => {
        const app = firstVisit();
        open(app, orbit, studio);
        open(app, atlas, orbit);
        app.saved.sessions.roster('changed');
        const reload = controller({ saved: app.saved });
        reload.settle();
        ordered(reload, [orbit, atlas, studio]);
        reload.action('reconcile');
        reload.settle();
        reload.ready(avery, atlas);
        assert.equal(reload.observe(9), 17n);
        ordered(reload, [atlas, studio]);
        assert.ok(app.saved.purges.some(p => p.scope.includes(orbit.serverId)));
        const before = reload.calls.length;
        for (const server of [orbit, rail.servers[17]]) reload.action('switch', server.serverId);
        assert.equal(reload.calls.length, before);
        open(reload, rail.servers[18], atlas);
        ordered(reload, [atlas, rail.servers[18], studio]);
    });
    test('retargeting a pending addition keeps one active grant and opens only the final destination', () => {
        const app = firstVisit();
        for (let i = 0; i < 100; i++) app.action('switch', orbit.serverId);
        app.action('switch', atlas.serverId);
        app.action('switch', beacon.serverId);
        app.ready();
        assert.equal(app.calls.filter(c => c === 'grant').length, 2);
        app.deliver('grant');
        app.ready();
        app.settle();
        app.ready(avery, beacon);
        assert.ok(app.revocations.includes(orbit.serverId));
        assert.equal(app.calls.filter(c => c === 'grant').length, 3);
        ordered(app, [beacon, studio]);
    });
    test('only a deliberate directory opening after one minute rechecks the current account', () => {
        const app = firstVisit();
        const before = app.calls.length;
        const epoch = app.observe(1);
        const credential = app.observe(2);
        const revision = app.observe(19);
        app.action('directory');
        app.advance(58999); // firstVisit spent one second in the chooser.
        app.action('directory');
        assert.equal(app.calls.length, before);
        app.advance(1);
        assert.equal(app.calls.length, before);
        for (let i = 0; i < 100; i++) app.action('directory');
        assert.deepEqual(app.calls.slice(before), ['servers']);
        app.ready();
        app.deliver('servers');
        app.ready();
        assert.equal(app.observe(1), epoch);
        assert.equal(app.observe(2), credential);
        assert.equal(app.observe(19), revision);
        app.advance(300000);
        assert.deepEqual(app.calls.slice(before), ['servers']);
        app.action('directory');
        app.deliver('servers', 503);
        app.ready();
        assert.deepEqual(app.calls.slice(before), ['servers', 'servers']);
        assert.equal(app.observe(2), credential);
        const reload = controller({ saved: app.saved });
        reload.settle();
        reload.advance(120000);
        reload.action('directory');
        assert.deepEqual(reload.calls, ['load']);
        assert.equal(reload.observe(3), 1n);
    });
    for (const operation of ['switch', 'signOut']) {
        test(`held menu directory does not replace a later ${operation}`, () => {
            const app = firstVisit();
            open(app, orbit, studio);
            app.advance(61000);
            app.action('directory');
            const held = app.queue.find(item => item.name === 'servers');
            assert.ok(held);
            if (operation === 'switch') select(app, studio.serverId);
            else app.action('signOut');
            assert.ok(held.canceled);
            app.deliver('servers');
            app.settle();
            if (operation === 'switch') {
                app.ready();
                ordered(app, [orbit, studio]);
            } else {
                assert.equal(app.snapshot(), 'signedOut');
                assert.equal(app.saved.secrets.size, 0);
            }
        });
    }
    for (const active of [false, true]) {
        test(`menu handles a replacement membership without exposing the removed one (active ${active})`, () => {
            const app = firstVisit();
            open(app, orbit, studio);
            if (!active) {
                select(app, studio.serverId);
                app.settle();
            }
            const epoch = app.observe(1);
            const credential = app.observe(2);
            app.saved.sessions.roster('changed');
            app.advance(61000);
            const before = app.calls.length;
            app.action('directory');
            assert.deepEqual(app.calls.slice(before), ['servers']);
            app.deliver('servers');
            assert.equal(app.observe(5, orbit.serverId), 0n);
            app.settle();
            app.ready();
            assert.equal(app.observe(9), 17n);
            ordered(app, [studio]);
            if (!active) {
                assert.equal(app.observe(1), epoch);
                assert.equal(app.observe(2), credential);
                assert.ok(!app.calls.slice(before).includes('grant'));
            }
            assert.ok(app.saved.purges.some(p => p.scope.includes(orbit.serverId)));
            app.action('switch', orbit.serverId);
            app.ready();
            open(app, rail.servers[18], studio);
            ordered(app, [rail.servers[18], studio]);
        });
    }
    for (const goal of ['cancel', 'current', 'retarget']) {
        test(`a held account renewal preserves the verified active membership during ${goal}`, () => {
            const app = firstVisit();
            const count = name => app.calls.filter(c => c === name).length;
            const epoch = app.observe(1);
            app.action('switch', orbit.serverId);
            app.deliver('grant', 401);
            assert.equal(count('refresh'), 1);
            assert.equal(count('grant'), 2);
            app.ready();
            if (goal === 'retarget') {
                app.action('switch', atlas.serverId);
                app.action('switch', beacon.serverId);
            } else if (goal === 'cancel') app.action('cancelAdd');
            else app.action('switch', studio.serverId);
            app.advance(2000);
            app.ready();
            ordered(app, [studio]);
            assert.equal(count('grant'), 2);
            assert.equal(app.observe(1), epoch);
            app.deliver('refresh');
            app.ready();
            ordered(app, [studio]);
            assert.equal(app.observe(1), epoch);
            if (goal !== 'retarget') {
                app.settle();
                app.ready();
                assert.equal(count('grant'), 2);
                assert.equal(app.observe(17, ''), 1n);
                const reopened = controller({ saved: app.saved });
                reopened.settle();
                ordered(reopened, [studio]);
                assert.equal(reopened.observe(5, studio.serverId), 1n);
                reopened.action('reconcile');
                reopened.settle();
                reopened.ready();
                assert.equal(reopened.calls.filter(c => c === 'refresh').length, 0);
                app.action('switch', beacon.serverId);
            }
            assert.equal(count('grant'), 3);
            app.settle();
            app.ready(avery, beacon);
            app.verifyGrant(beacon);
            ordered(app, [beacon, studio]);
            assert.equal(count('refresh'), 1);
            assert.equal(count('grant'), 3);
        });
    }
    for (const cancel of ['cancelAdd', 'switch', 'unreachable']) {
        test(`an interrupted first addition keeps the original workspace and offline choice (${cancel})`, () => {
            const app = firstVisit();
            app.action('switch', orbit.serverId);
            if (cancel === 'unreachable') {
                app.deliver('grant', 0);
                assert.equal(app.observe(18), 1n);
                app.action('cancelAdd');
                assert.equal(app.observe(18), 0n);
            } else app.action(cancel, studio.serverId);
            app.settle();
            app.ready();
            ordered(app, [studio]);
            const reload = controller({ saved: app.saved });
            reload.settle();
            assert.equal(reload.observe(5, studio.serverId), 1n);
            ordered(reload, [studio]);
            assert.deepEqual(reload.calls, ['load']);
        });
    }
}
