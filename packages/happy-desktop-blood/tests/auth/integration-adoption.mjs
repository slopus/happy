import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessions } from './fixtures/sessions.mjs';

// No browser storage or real accounts. Observe the controller while the test
// store can hold a commit, hold its callback, reject it or never respond.
export function checkAdoption({ controller, profile, avery, mina }) {
    const open = (saved, tab) => controller({ saved, tab, native: false });
    const confirm = app => app.deliver('webSession');
    function closed(app) {
        assert.equal(app.observe(8), 0n);
        assert.notEqual(app.binding(), 'online');
        assert.equal(app.avatars.length, 0);
        assert.ok(!app.history.includes('ready'));
    }
    function returning(saved, account = avery) {
        const login = { ...profile(true), sessions: saved.sessions };
        login.sessions.select(account === avery ? 'studio' : account === mina ? 'harbor' : 'casey');
        const auth = open(login);
        auth.settle();
        auth.action('begin');
        saved.cookie = login.cookie;
        const app = open(saved, new Map([['cloud.return', 'pending']]));
        assert.deepEqual(app.calls, ['webSession']);
        closed(app);
        return app;
    }
    function firstVisit(thirdStudio = false) {
        const saved = profile(true);
        if (thirdStudio) saved.sessions = createSessions({ webServer: 'studio', sharedStudio: true, thirdStudio });
        const app = returning(saved);
        confirm(app);
        closed(app);
        assert.deepEqual(app.calls, ['webSession', 'localAdopt']);
        assert.equal(app.binding(), 'local');
        assert.equal(app.tab.get('cloud.return'), 'pending');
        app.advance(1200);
        closed(app);
        assert.equal(saved.descriptor, '');
        app.deliver('localAdopt');
        app.ready();
        assert.equal(saved.owner, avery.accountId);
        assert.ok(!app.tab.has('cloud.return'));
        assert.equal(JSON.parse(saved.descriptor).account.id, avery.accountId);
        assert.equal(app.queue.length, 0);
        saved.edits.add(avery.accountId);
        return app;
    }
    test('a matching saved profile and a same-owner renewal need no additional owner commit', () => {
        const { saved } = firstVisit();
        const app = open(saved);
        app.deliver('localRead');
        assert.equal(app.binding(), 'local');
        app.action('reconcile');
        app.settle();
        app.ready();
        app.action('unauthorized');
        app.settle();
        app.ready();
        assert.ok(!app.calls.includes('localAdopt'));
        assert.ok(saved.edits.has(avery.accountId));
    });
    for (const owner of ['same', 'changed']) {
        test(`a ${owner} owner return waits for durable adoption before access`, () => {
            const { saved } = firstVisit();
            const account = owner === 'same' ? avery : mina;
            const app = returning(saved, account);
            confirm(app);
            closed(app);
            assert.equal(app.queue[0].name, 'localAdopt');
            app.advance(1500);
            closed(app);
            app.deliver('localAdopt');
            app.settle();
            app.ready(account);
            assert.equal(saved.owner, account.accountId);
            assert.equal(saved.edits.has(avery.accountId), owner === 'same');
            assert.equal(saved.retired.length, owner === 'same' ? 0 : 1);
            assert.equal(app.calls.filter(op => op === 'localAdopt').length, 1);
            assert.ok(!app.calls.includes('localWrite'));
            const next = open(saved);
            next.deliver('localRead');
            assert.equal(next.observe(4, account.accountId), 1n);
            assert.equal(next.observe(3), 1n);
        });
    }
    for (const mode of ['blocked', 'fail', 'timeout']) {
        test(`owner commit ${mode} keeps the browser closed and Retry rechecks the cookie`, () => {
            const saved = profile(true);
            saved.adoptMode = mode;
            const app = returning(saved);
            confirm(app);
            closed(app);
            if (mode === 'fail') app.deliver('localAdopt');
            if (mode === 'timeout') app.advance(20001);
            closed(app);
            assert.equal(app.snapshot(), 'failed');
            assert.equal(app.tab.get('cloud.return'), 'pending');
            assert.equal(saved.descriptor, '');
            saved.adoptMode = '';
            app.action('retry');
            closed(app);
            assert.equal(app.calls.at(-1), 'webSession');
            if (mode === 'timeout') {
                app.deliver('localAdopt');
                closed(app);
            }
            confirm(app);
            closed(app);
            app.deliver('localAdopt');
            app.settle();
            app.ready();
            assert.equal(app.calls.filter(op => op === 'webSession').length, 2);
            assert.equal(saved.owner, avery.accountId);
        });
    }
    test('a temporary owner lookup failure leaves the saved edit untouched', () => {
        const { saved } = firstVisit();
        const app = returning(saved, mina);
        app.deliver('webSession', 503);
        app.advance(999);
        closed(app);
        assert.ok(saved.edits.has(avery.accountId));
        assert.ok(!app.calls.includes('localAdopt'));
        app.advance(1);
        confirm(app);
        closed(app);
        app.deliver('localAdopt');
        app.ready(mina);
        assert.ok(!saved.edits.has(avery.accountId));
    });
    for (const committed of [false, true]) {
        test(`a third principal supersedes a held owner ${committed ? 'callback' : 'write'}`, t => {
            const first = firstVisit(true);
            const { saved } = first;
            const middle = returning(saved, mina);
            confirm(middle);
            closed(middle);
            const item = middle.queue.find(request => request.name === 'localAdopt');
            if (committed) item.commitOwner();
            closed(middle);
            const third = { accountId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
            const newest = returning(saved, third);
            confirm(newest);
            closed(newest);
            newest.deliver('localAdopt');
            newest.ready(third);
            const { signal, signals, descriptor, cookie, removals } = saved;
            const scope = saved.sessions.scope('/v0/bootstrap/desktop', { cookie });
            assert.equal(scope.accountId, third.accountId);
            assert.equal(scope.userId, 'u66666666666666666666666');
            assert.equal(signals, 3);
            assert.ok(!saved.edits.has(avery.accountId));
            saved.edits.add(third.accountId);
            function unchanged() {
                assert.ok(saved.signal === signal && saved.descriptor === descriptor && saved.cookie === cookie);
                assert.equal(saved.signals, signals, 'A settled owner was announced again');
                assert.equal(saved.removals, removals, 'A stale tab removed the new marker');
                assert.equal(saved.owner, third.accountId);
                assert.ok(saved.edits.has(third.accountId));
                assert.equal(newest.binding(), 'online');
                newest.ready(third);
            }
            const before = middle.calls.length;
            middle.deliver('localAdopt');
            closed(middle);
            unchanged();
            assert.equal(middle.tab.get('cloud.return'), 'pending');
            assert.deepEqual(middle.calls.slice(before), ['webSession']);
            middle.advance(500);
            confirm(middle);
            unchanged();
            closed(middle);
            assert.equal(middle.tab.get('cloud.return'), 'pending');
            middle.deliver('localAdopt');
            middle.ready(third);
            assert.ok(!middle.tab.has('cloud.return'));
            assert.equal(middle.queue.length, 0);
            unchanged();
            // Let the queued peer signal arrive after the late commit settles.
            const changed = { kind: 16, body: 'signal.session' };
            middle.event(changed);
            first.event(changed);
            for (const page of [middle, first]) {
                for (let i = 0; page.queue.length && i < 4; i++) {
                    page.deliver();
                    unchanged();
                    if (page.observe(8)) page.ready(third);
                }
                page.ready(third);
                assert.ok(!page.tab.has('cloud.return'));
                assert.equal(page.queue.length, 0);
            }
            const count = middle.calls.length;
            for (const page of [first, middle, newest]) {
                const previous = page.calls.length;
                page.advance(60000);
                assert.equal(page.calls.length, previous);
                page.ready(third);
            }
            unchanged();
            const restart = open(saved);
            restart.deliver('localRead');
            assert.equal(restart.observe(4, third.accountId), 1n);
            assert.equal(restart.observe(3), 1n);
            assert.deepEqual(restart.calls, ['localRead']);
            t.diagnostic(`Held ${committed ? 'callback' : 'write'} settled with ${count - before} operations including the trailing peer signal, zero extra owner notifications and no return marker`);
        });
    }
}
