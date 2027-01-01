import assert from 'node:assert/strict';
import test from 'node:test';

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
        login.sessions.select(account === avery ? 'studio' : 'harbor');
        const auth = open(login);
        auth.settle();
        auth.action('begin');
        saved.cookie = login.cookie;
        const app = open(saved, new Map([['cloud.return', 'pending']]));
        assert.deepEqual(app.calls, ['webSession']);
        closed(app);
        return app;
    }
    function firstVisit() {
        const saved = profile(true);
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
        test(`a third principal supersedes a held owner ${committed ? 'callback' : 'write'}`, () => {
            const { saved } = firstVisit();
            const middle = returning(saved, mina);
            confirm(middle);
            closed(middle);
            const item = middle.queue.find(request => request.name === 'localAdopt');
            if (committed) item.commitOwner();
            closed(middle);
            // A third synthetic session payload exercises ordering only. The
            // fixture never sends these account details to a workspace API.
            const third = { accountId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
            const newest = returning(saved);
            const result = newest.queue.find(request => request.name === 'webSession');
            const body = JSON.parse(result.body);
            body.account = { id: third.accountId, name: 'Casey Example', email: 'casey@example.test' };
            result.body = JSON.stringify(body);
            confirm(newest);
            closed(newest);
            newest.deliver('localAdopt');
            newest.ready(third);
            const { signal, descriptor } = saved;
            assert.equal(saved.owner, third.accountId);
            assert.ok(!saved.edits.has(avery.accountId));
            middle.deliver('localAdopt');
            closed(middle);
            assert.ok(saved.signal === signal && saved.descriptor === descriptor);
            assert.equal(saved.owner, third.accountId);
            assert.equal(newest.binding(), 'online');
            const restart = open(saved);
            restart.deliver('localRead');
            assert.equal(restart.observe(4, third.accountId), 1n);
            assert.equal(restart.observe(3), 1n);
        });
    }
}
