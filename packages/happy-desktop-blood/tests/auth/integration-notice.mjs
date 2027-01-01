import assert from 'node:assert/strict';
import test from 'node:test';

export function checkNotice({ controller, profile, signedIn, mina, orbit }) {
    const open = (saved, tab) => controller({ saved, tab, native: false });
    const seen = app => app.observe(20) === 1n;
    function clean(app, epoch) {
        app.noteDiscarded(epoch, true);
        assert.equal(seen(app), false);
    }
    for (const pending of [true, false]) {
        test(`native refusal waits for secure erasure before showing a notice (pending ${pending})`, () => {
            const app = signedIn();
            const epoch = app.observe(1);
            app.action('switch', orbit.serverId);
            app.deliver('grant', 401);
            app.deliver('refresh', 401);
            app.noteDiscarded(epoch, pending);
            assert.ok(app.queue.some(item => item.name === 'erase'));
            assert.equal(seen(app), false);
            app.advance(300);
            assert.equal(seen(app), false);
            app.deliver('erase');
            assert.equal(app.snapshot(), 'signedOut');
            assert.equal(seen(app), pending);
            app.settle();
            app.action('begin');
            assert.equal(seen(app), false);
        });
    }
    for (const kind of ['pending', 'clean', 'stale epoch']) {
        test(`a current 401 only explains discarded changes from the lost session (${kind})`, () => {
            const app = signedIn(false);
            const epoch = app.observe(1);
            assert.equal(seen(app), false);
            app.saved.sessions.expire('all');
            app.action('unauthorized');
            assert.equal(app.queue[0].status, 401);
            app.deliver('webRefresh');
            app.noteDiscarded(kind === 'stale epoch' ? epoch + 1n : epoch, kind !== 'clean');
            assert.equal(app.snapshot(), 'signedOut');
            assert.equal(seen(app), kind === 'pending');
            app.settle();
            assert.equal(seen(app), kind === 'pending');
            app.action('begin');
            assert.equal(seen(app), false);
        });
    }
    test('a 503 and a successful retry never announce loss of pending edits', () => {
        const app = signedIn(false);
        const epoch = app.observe(1);
        app.action('unauthorized');
        app.deliver('webRefresh', 503);
        clean(app, epoch);
        assert.equal(app.observe(3), 1n);
        app.advance(1000);
        app.settle();
        app.ready();
        assert.equal(seen(app), false);
    });
    for (const action of ['signOut', 'unavailable']) {
        test(`${action} never reports a discarded edit from an expired session`, () => {
            const app = signedIn(false);
            const epoch = app.observe(1);
            app.action(action);
            clean(app, epoch);
            app.settle();
            clean(app, epoch);
        });
    }
    test('a stale denial behind a peer sign-out cannot claim loss in the local tab', () => {
        const app = signedIn(false);
        const epoch = app.observe(1);
        const peer = open(app.saved);
        peer.settle();
        peer.action('reconcile');
        peer.settle();
        peer.ready();
        app.saved.rejectOnce = true;
        app.action('unauthorized');
        peer.action('signOut');
        app.event({ kind: 16, body: 'signal.session' });
        clean(app, epoch);
        assert.equal(app.snapshot(), 'signedOut');
        app.deliver('webRefresh');
        clean(app, epoch);
        peer.settle();
        app.settle();
        assert.equal(seen(app), false);
    });
    test('a replacement account never inherits a previous session’s discard notice', () => {
        const saved = profile(true);
        const first = open(saved);
        first.settle();
        first.action('begin');
        const app = open(saved, first.tab);
        app.settle();
        app.ready();
        const epoch = app.observe(1);
        const silent = { ...profile(true), sessions: saved.sessions };
        silent.sessions.select('harbor');
        const login = open(silent);
        login.settle();
        login.action('begin');
        saved.cookie = silent.cookie;
        app.event({ kind: 17 });
        app.deliver('webSession');
        clean(app, epoch);
        app.settle();
        app.ready(mina);
        assert.equal(seen(app), false);
    });
}
