// The same synthetic session can have several windows. Each owns its own
// controller and tab storage. Browser cookies and descriptors are shared.
import assert from 'node:assert/strict';
import test from 'node:test';

export function checkProfiles({ controller, profile, avery, mina, studio, orbit, signedIn, select }) {
    const open = (saved, tab) => controller({ native: false, saved, tab });
    const change = { kind: 16, body: 'signal.session' };
    function initial() {
        const saved = profile(true);
        const login = open(saved);
        login.settle();
        login.action('begin');
        const page = open(saved, login.tab);
        page.deliver('webSession');
        assert.equal(page.observe(8), 0n);
        page.deliver('localAdopt');
        page.ready();
        return page;
    }
    function replace(page) {
        const { saved } = page;
        page.action('signOut');
        assert.equal(page.settle(), 'signedOut');
        assert.ok(saved.purges.some(p => p.account === avery.accountId && !p.scope));
        saved.sessions.select('harbor');
        page.action('begin');
        const replacement = open(saved, page.tab);
        replacement.settle();
        replacement.ready(mina);
        assert.equal(JSON.parse(saved.descriptor).account.id, mina.accountId);
        return replacement;
    }
    for (const notify of [true, false]) {
        test(`a delayed browser profile read cannot reopen Avery after Mina signs in (signal ${notify})`, () => {
            const page = initial();
            page.settle();
            const reader = open(page.saved);
            assert.deepEqual(reader.calls, ['localRead']);
            replace(page);
            if (notify) reader.event(change);
            reader.deliver('localRead');
            assert.equal(reader.observe(8), 0n);
            assert.ok(!reader.history.includes('ready'));
            reader.settle();
            reader.ready(mina);
        });
    }
    test('a late write from another tab cannot displace a newer verified identity', () => {
        const writer = initial();
        const { saved } = writer;
        const stale = saved.descriptor;
        const peer = open(saved);
        peer.settle();
        peer.action('reconcile');
        peer.settle();
        peer.ready();
        replace(peer);
        writer.event(change);
        saved.descriptor = stale;
        assert.equal(writer.observe(8), 0n);
        const reopened = open(saved);
        reopened.deliver('localRead');
        assert.ok(!reopened.history.includes('ready'));
        reopened.settle();
        reopened.ready(mina);
        writer.settle();
        writer.ready(mina);
    });
    for (const stage of ['local', 'fresh', 'denied', 'logout']) {
        test(`a late ${stage} session reply sees the new shared marker before its queued storage event`, () => {
            const first = initial();
            first.settle();
            const { saved } = first;
            const active = saved.descriptor;
            if (stage === 'fresh') saved.descriptor = '';
            const other = open(saved);
            other.deliver('localRead');
            saved.descriptor = active;
            if (stage !== 'fresh') other.action('reconcile');
            assert.equal(other.queue[0].name, 'webSession');
            if (stage === 'logout') {
                saved.offlineLogout = true;
                first.action('signOut');
            } else {
                replace(first);
            }
            const current = saved.signal;
            const descriptor = saved.descriptor;
            other.deliver('webSession', stage === 'denied' ? 401 : undefined);
            assert.ok(saved.signal === current, 'Stale reply invalidated a newer login');
            assert.ok(saved.descriptor === descriptor, 'Stale reply overwrote the verified descriptor');
            assert.equal(other.calls.filter(c => c === 'webRefresh').length, 0, 'Stale denial rotated a newer cookie');
            assert.ok(!other.observe(8) || other.observe(3) || other.observe(4, mina.accountId), 'Avery became available under a changed cookie');
            other.event(change);
            other.settle();
            if (stage === 'logout') assert.equal(other.snapshot(), 'signedOut');
            else other.ready(mina);
        });
    }
    for (const changeTo of ['Mina', 'pending logout']) {
        for (const trigger of ['unauthorized', 'unavailable', 'renewal', 'reconcile', 'signOut']) {
            test(`${trigger} on a stale browser tab cannot change ${changeTo} before notification`, () => {
                const first = initial();
                first.settle();
                const { saved } = first;
                const old = open(saved);
                old.deliver('localRead');
                if (trigger !== 'reconcile') {
                    old.action('reconcile');
                    old.settle();
                    old.ready();
                }
                if (changeTo === 'Mina') replace(first);
                else {
                    saved.offlineLogout = true;
                    first.action('signOut');
                }
                const { descriptor, cookie, signal, signals, logout, removals } = saved;
                const purgeCount = saved.purges.length;
                const before = old.calls.length;
                assert.equal(old.binding(), 'none');
                if (trigger === 'renewal') old.advance(3570000);
                else old.action(trigger);
                function checkOwner() {
                    assert.ok(saved.cookie === cookie, 'Stale action used the new cookie');
                    assert.ok(saved.descriptor === descriptor, 'Stale action changed the new cached profile');
                    assert.ok(saved.signal === signal && saved.logout === logout, 'Stale action changed the shared session');
                    assert.equal(saved.signals, signals);
                    assert.equal(saved.removals, removals);
                    assert.equal(saved.purges.length, purgeCount);
                    assert.ok(old.calls.slice(before).every(op => op === 'webSession' || op === 'localAdopt'), 'Old tab dispatched an unsafe operation');
                    assert.ok(!old.observe(8) || old.observe(3) || old.observe(4, mina.accountId), 'Old owner remained connected');
                }
                checkOwner();
                old.settle();
                checkOwner();
                if (changeTo === 'pending logout') {
                    assert.equal(old.snapshot(), 'signedOut');
                    assert.equal(old.calls.length, before);
                } else {
                    assert.deepEqual(old.calls.slice(before), ['webSession', 'localAdopt']);
                    old.ready(mina);
                    assert.equal(old.binding(), 'online');
                }
            });
        }
    }
    for (const stale of ['refresh denial', 'signed out', 'signed out after rotation']) {
        test(`a newer sibling renewal retires a delayed ${stale} before any storage event`, () => {
            const earlier = initial();
            earlier.settle();
            const { saved } = earlier;
            const newer = open(saved);
            newer.deliver('localRead');
            newer.action('reconcile');
            newer.settle();
            newer.ready();
            const signal = saved.signal;
            const epoch = earlier.observe(1);
            const pending = `shell.v1.${avery.accountId.length}.${avery.accountId}.studio`;
            saved.layouts.add(pending);
            if (stale === 'refresh denial') {
                saved.rejectOnce = true;
                earlier.action('unauthorized');
                assert.equal(earlier.queue[0].status, 401);
            } else if (stale === 'signed out after rotation') {
                earlier.action('unauthorized');
                earlier.deliver('webRefresh');
                earlier.queue[0].body = JSON.stringify({ signedIn: false });
            } else {
                saved.sessions.expire('access');
                earlier.event({ kind: 17 });
                assert.equal(JSON.parse(earlier.queue[0].body).signedIn, false);
            }
            const original = saved.renewal;
            const before = newer.calls.length;
            newer.action('unauthorized');
            newer.deliver('webRefresh');
            const published = saved.renewal;
            assert.notEqual(newer.binding(), 'online');
            newer.deliver('webSession');
            newer.settle();
            newer.ready();
            assert.deepEqual(newer.calls.slice(before).filter(op => op.startsWith('web')), ['webRefresh', 'webSession']);
            const { descriptor, renewal, cookie } = saved;
            const offset = earlier.calls.length;
            earlier.deliver(stale === 'refresh denial' ? 'webRefresh' : 'webSession');
            function unchanged() {
                assert.equal(saved.purges.length, 0, 'Stale response purged the current owner');
                assert.ok(saved.signal === signal && saved.renewal === renewal && saved.cookie === cookie, 'Stale response displaced current owner');
                assert.ok(saved.descriptor === descriptor && saved.layouts.has(pending));
                assert.equal(saved.removals, 0);
                assert.equal(saved.signals, 1);
                assert.equal(newer.binding(), 'online');
            }
            unchanged();
            assert.deepEqual(earlier.calls.slice(offset), ['webSession']);
            assert.ok(published && published !== original && published === renewal);
            assert.notEqual(earlier.binding(), 'online');
            earlier.deliver('webSession');
            earlier.settle();
            earlier.ready();
            assert.equal(earlier.observe(1), epoch);
            assert.equal(earlier.binding(), 'online');
            earlier.advance(60000);
            newer.advance(60000);
            unchanged();
            assert.deepEqual(earlier.calls.slice(offset).filter(op => op.startsWith('web')), ['webSession']);
        });
    }
    for (const [status, delay] of [[503, 1000], [403, 60000]]) {
        test(`a sibling renewal during a ${status} retry delay needs only a session check`, () => {
            const waiting = initial();
            const { saved } = waiting;
            const epoch = waiting.observe(1);
            const peer = open(saved);
            peer.settle();
            peer.action('reconcile');
            peer.settle();
            peer.ready();
            // The first request doesn't change the shared cookie.
            saved.rejectOnce = true;
            waiting.action('unauthorized');
            waiting.deliver('webRefresh', status);
            const offset = waiting.calls.length;
            waiting.advance(delay - 1);
            assert.equal(waiting.calls.length, offset);
            assert.notEqual(waiting.binding(), 'online');
            peer.action('unauthorized');
            peer.settle();
            peer.ready();
            const { signal, renewal, cookie } = saved;
            waiting.advance(1);
            assert.deepEqual(waiting.calls.slice(offset), ['webSession']);
            assert.notEqual(waiting.binding(), 'online');
            waiting.settle();
            waiting.ready();
            assert.equal(waiting.observe(1), epoch);
            assert.equal(saved.purges.length, 0);
            assert.ok(saved.signal === signal && saved.renewal === renewal && saved.cookie === cookie);
        });
    }
    for (const stage of ['restore', 'after renewal']) {
        test(`missing expiry during ${stage} cannot authorize or retire saved access`, () => {
            const first = initial();
            const { saved } = first;
            const page = open(saved);
            page.settle();
            page.action('reconcile');
            if (stage === 'after renewal') {
                page.settle();
                page.ready();
                page.action('unauthorized');
                page.deliver('webRefresh');
            }
            const reply = page.queue.find(item => item.name === 'webSession');
            const { signedIn, account } = JSON.parse(reply.body);
            assert.equal(signedIn, true);
            reply.body = JSON.stringify({ signedIn, account });
            const { signal, descriptor } = saved;
            page.deliver('webSession');
            assert.equal(page.snapshot(), 'failed');
            assert.equal(page.binding(), 'none');
            assert.equal(saved.purges.length, 0);
            assert.ok(descriptor && saved.descriptor === descriptor && saved.signal === signal);
            page.action('retry');
            page.settle();
            page.ready();
            assert.equal(saved.purges.length, 0);
        });
    }
    function pendingRotation(trigger) {
        const page = initial();
        page.settle();
        page.ready();
        const { saved } = page;
        const epoch = page.observe(1);
        const revision = page.observe(2);
        const marker = saved.signal;
        const before = page.calls.length;
        if (trigger === 'scheduled') page.advance(3570000);
        else for (let i = 0; i < 100; i++) page.action('unauthorized', '', epoch);
        function paused() {
            assert.equal(page.observe(1), epoch);
            assert.equal(page.observe(2), revision);
            assert.equal(page.observe(3), 1n);
            assert.equal(page.observe(4, avery.accountId), 1n);
            assert.notEqual(page.binding(), 'online');
            assert.ok(saved.signal === marker);
        }
        paused();
        assert.deepEqual(page.calls.slice(before), ['webRefresh']);
        return { page, saved, epoch, revision, before, paused };
    }
    for (const trigger of ['scheduled', 'unauthorized']) {
        for (const owner of ['same', 'replaced', 'missing', 'denied', 'expired']) {
            test(`${trigger} rotation waits for a verified browser owner (${owner})`, () => {
                const { page, saved, epoch, revision, before, paused } = pendingRotation(trigger);
                if (owner === 'replaced') {
                    // Another login finishes after the response sets its cookie but
                    // before this tab processes the completion. No storage notification.
                    const silent = { ...profile(true), sessions: saved.sessions };
                    silent.sessions.select('harbor');
                    const login = open(silent);
                    login.settle();
                    login.action('begin');
                    saved.cookie = silent.cookie;
                } else if (owner === 'missing') saved.sessions.expire('all');
                page.advance(300);
                paused();
                page.deliver('webRefresh');
                assert.deepEqual(page.calls.slice(before), ['webRefresh', 'webSession']);
                page.advance(300);
                paused();
                if (owner === 'expired') {
                    const item = page.queue.find(request => request.name === 'webSession');
                    item.body = JSON.stringify({ ...JSON.parse(item.body), expiresAt: 1 });
                }
                page.deliver('webSession', owner === 'denied' ? 401 : undefined);
                page.settle();
                assert.equal(page.calls.slice(before).filter(op => op === 'webRefresh').length, 1);
                assert.equal(page.calls.slice(before).filter(op => op === 'webSession').length, 1);
                if (owner === 'same') {
                    page.ready();
                    assert.equal(page.observe(1), epoch);
                    assert.equal(page.observe(2), revision + 1n);
                    assert.equal(page.binding(), 'online');
                    assert.equal(saved.signals, 1);
                    assert.equal(saved.purges.length, 0);
                } else if (owner === 'replaced') {
                    page.ready(mina);
                    assert.notEqual(page.observe(1), epoch);
                    assert.equal(page.binding(), 'online');
                    assert.equal(saved.signals, 2);
                    assert.equal(JSON.parse(saved.descriptor).account.id, mina.accountId);
                    assert.ok(saved.retired.includes(avery.accountId));
                } else {
                    assert.equal(page.observe(8), 0n);
                    assert.equal(page.binding(), 'none');
                    assert.equal(saved.signal, '');
                    assert.equal(saved.descriptor, '');
                    assert.ok(saved.purges.some(p => p.account === avery.accountId && !p.scope));
                }
            });
        }
    }
    test('a rejected origin keeps private changes paused and retries after one minute', () => {
        const { page, saved, before, paused } = pendingRotation('unauthorized');
        page.deliver('webRefresh', 403);
        page.advance(59999);
        paused();
        assert.equal(saved.purges.length, 0);
        assert.deepEqual(page.calls.slice(before), ['webRefresh']);
        page.advance(1);
        paused();
        page.deliver('webRefresh');
        paused();
        page.deliver('webSession');
        page.settle();
        page.ready();
        assert.deepEqual(page.calls.slice(before).filter(op => op.startsWith('web')), ['webRefresh', 'webRefresh', 'webSession']);
    });
    test('a transient post-rotation session error never releases a workspace before retry', () => {
        const { page, before, paused } = pendingRotation('unauthorized');
        page.deliver('webRefresh');
        page.deliver('webSession', 503);
        page.advance(999);
        paused();
        assert.deepEqual(page.calls.slice(before), ['webRefresh', 'webSession']);
        page.advance(1);
        paused();
        page.deliver('webSession');
        page.settle();
        page.ready();
        assert.deepEqual(page.calls.slice(before).filter(op => op.startsWith('web')), ['webRefresh', 'webSession', 'webSession']);
    });
    for (const trigger of ['resume', 'reconcile', 'recovery']) {
        test(`an unannounced cookie change publishes only the verified account on ${trigger}`, () => {
            const writer = initial();
            const { saved } = writer;
            const stale = saved.descriptor;
            const page = open(saved);
            page.deliver('localRead');
            if (trigger === 'resume') {
                page.action('reconcile');
                page.settle();
                page.ready();
            }
            // A different host login installed a cookie without broadcasting.
            const silent = { ...profile(true), sessions: saved.sessions };
            silent.sessions.select('harbor');
            const login = open(silent);
            login.settle();
            login.action('begin');
            saved.cookie = silent.cookie;
            if (trigger === 'recovery') saved.sessions.expire('access');
            if (trigger === 'resume') page.event({ kind: 17 });
            else page.action('reconcile');
            page.settle();
            page.ready(mina);
            assert.equal(saved.signals, 2);
            assert.ok(saved.descriptor && JSON.parse(saved.descriptor).account.id === mina.accountId, 'Missing verified replacement after cookie change');
            const next = open(saved);
            next.deliver('localRead');
            assert.equal(next.observe(4, mina.accountId), 1n);
            saved.descriptor = stale;
            const reopened = open(saved);
            reopened.deliver('localRead');
            assert.equal(reopened.observe(8), 0n);
            reopened.settle();
            reopened.ready(mina);
            const count = reopened.calls.length;
            reopened.advance(500000);
            assert.equal(reopened.calls.length, count);
            assert.equal(saved.signals, 2);
        });
    }
    test('a pending browser logout prevents a stale profile from opening on restart', () => {
        const page = initial();
        const { saved } = page;
        const stale = saved.descriptor;
        page.action('signOut');
        assert.equal(page.observe(8), 0n);
        assert.ok(saved.logout);
        saved.descriptor = stale;
        const restarted = open(saved);
        assert.ok(!restarted.calls.includes('localRead'));
        assert.equal(restarted.settle(), 'signedOut');
        page.settle();
        const again = open(saved);
        assert.equal(again.settle(), 'signedOut');
        assert.ok(!again.history.includes('ready'));
    });
    test('a confirmed expired login clears the local identity even after a late descriptor write', () => {
        const writer = initial();
        const { saved } = writer;
        const stale = saved.descriptor;
        const peer = open(saved);
        peer.deliver('localRead');
        saved.sessions.expire();
        peer.action('reconcile');
        assert.equal(peer.settle(), 'signedOut');
        assert.ok(saved.purges.some(p => p.account === avery.accountId && !p.scope));
        assert.equal(saved.descriptor, '');
        assert.equal(saved.signal, '');
        assert.equal(saved.removals, 1);
        saved.descriptor = stale;
        const restarted = open(saved);
        if (restarted.queue[0]?.name === 'localRead') restarted.deliver('localRead');
        assert.equal(restarted.observe(8), 0n, 'Expired account returned on a stale local write');
        assert.ok(!restarted.history.includes('ready'));
        assert.equal(restarted.settle(), 'signedOut');
    });
    for (const status of [200, 401]) {
        test(`a saved ${status} expired session waits for one renewal and a verified account`, () => {
            const writer = initial();
            const { saved } = writer;
            const stale = saved.descriptor;
            const page = open(saved);
            page.deliver('localRead');
            assert.equal(page.binding(), 'local');
            const epoch = page.observe(1);
            saved.sessions.expire('access');
            page.action('reconcile');
            function paused() {
                assert.equal(page.observe(1), epoch);
                assert.equal(page.observe(3), 1n);
                assert.equal(page.observe(4, avery.accountId), 1n);
                assert.equal(page.observe(6), 1n);
                assert.equal(page.snapshot(), 'ready');
            }
            paused();
            page.deliver('webSession', status === 401 ? 401 : undefined);
            paused();
            page.advance(500);
            paused();
            page.deliver('webRefresh');
            paused();
            assert.deepEqual(page.calls, ['localRead', 'webSession', 'webRefresh', 'webSession']);
            page.advance(500);
            paused();
            page.deliver('webSession');
            page.ready();
            page.settle();
            assert.equal(page.observe(1), epoch);
            assert.equal(page.binding(), 'online');
            assert.equal(saved.removals, 0);
            assert.equal(saved.signals, 1);
            assert.equal(saved.purges.length, 0);
            saved.descriptor = stale;
            const reopened = open(saved);
            reopened.deliver('localRead');
            assert.equal(reopened.observe(3), 1n);
            assert.equal(reopened.observe(4, avery.accountId), 1n);
            assert.deepEqual(reopened.calls, ['localRead']);
        });
    }
    for (const offline of [false, true]) {
        test(`peer immediately drops an active account and an in-flight read before logout replies (offline ${offline})`, () => {
            const page = initial();
            const { saved } = page;
            page.settle();
            const peer = open(saved);
            peer.deliver('localRead');
            peer.action('reconcile');
            peer.settle();
            peer.ready();
            peer.event({ kind: 17 });
            const held = peer.queue.find(item => item.name === 'webSession');
            assert.ok(JSON.parse(held.body).signedIn);
            const count = peer.calls.length;
            saved.offlineLogout = offline;
            page.action('signOut');
            assert.ok(page.queue.some(item => item.name === 'logout'));
            assert.ok(saved.logout && saved.logoutAtSignal);
            assert.equal(saved.signals, 2);
            assert.equal(peer.event(change), 'signedOut');
            assert.ok(held.canceled);
            assert.equal(peer.observe(8), 0n);
            assert.equal(peer.deliver('webSession'), 'signedOut');
            peer.advance(offline ? 3600000 : 1500);
            assert.equal(peer.calls.length, count);
            assert.equal(saved.signals, 2);
            page.settle();
            if (offline) {
                assert.ok(saved.logout);
                const restarted = open(saved);
                assert.ok(!restarted.calls.includes('localRead'));
                assert.ok(!restarted.calls.includes('webSession'));
                assert.equal(restarted.observe(8), 0n);
                restarted.settle();
                assert.equal(saved.signals, 2);
                return;
            }
            assert.equal(saved.logout, '');
            assert.equal(saved.signals, 2);
            saved.sessions.select('harbor');
            page.action('begin');
            const minaPage = open(saved, page.tab);
            minaPage.settle();
            minaPage.ready(mina);
            peer.event(change);
            peer.settle();
            peer.ready(mina);
            // A delayed event only contains the key. Its old value is stale.
            peer.event(change);
            peer.settle();
            peer.ready(mina);
            assert.equal(saved.signals, 3);
        });
    }
    test('a saved browser descriptor from another host or schema cannot select an offline scope', () => {
        const page = initial();
        const { saved } = page;
        page.settle();
        const descriptor = JSON.parse(saved.descriptor);
        for (const patch of [{ version: 99 }, { origin: 'https://orbit.happybases.com' }, { signal: '0'.repeat(32) }, { target: '' }]) {
            saved.descriptor = JSON.stringify({ ...descriptor, ...patch });
            const reopened = open(saved);
            reopened.deliver('localRead');
            assert.equal(reopened.observe(8), 0n);
            assert.deepEqual(reopened.calls, ['localRead', 'webSession']);
            reopened.settle();
            reopened.ready();
        }
    });
    test('a valid cookie cannot reopen a revoked membership using a late local profile', () => {
        const page = initial();
        const { saved } = page;
        const stale = saved.descriptor;
        const peer = open(saved);
        peer.deliver('localRead');
        peer.action('reconcile');
        peer.settle();
        peer.ready();
        assert.equal(peer.action('unavailable'), 'noServer');
        assert.equal(peer.observe(8), 0n);
        assert.equal(saved.signal, '');
        assert.equal(saved.removals, 1);
        assert.equal(saved.purges.length, 1);
        assert.equal(saved.purges[0].account, avery.accountId);
        assert.ok(saved.purges[0].scope.includes('https://studio.happybases.com'));
        assert.equal(page.event(change), 'signedOut');
        saved.descriptor = stale;
        assert.equal(page.observe(8), 0n);
        const reopened = open(saved);
        assert.deepEqual(reopened.calls, ['webSession']);
        assert.equal(reopened.observe(8), 0n);
        assert.equal(saved.removals, 1);
    });
    for (const holdSave of [false, true]) {
        test(`a first grant denial must remove the offline target before fallback returns (held choice save ${holdSave})`, () => {
            const app = signedIn();
            const { saved } = app;
            select(app, orbit.serverId);
            assert.ok(app.queue.some(item => item.name === 'grant'));
            if (!holdSave && app.queue.some(item => item.name === 'save')) app.deliver('save');
            app.deliver('grant', 403);
            assert.ok(saved.purges.some(p => p.account === avery.accountId && p.scope.includes(orbit.serverId)));
            // Let durable cleanup finish. Never release a fallback network reply.
            for (let i = 0; i < 8; i++) {
                const item = app.queue.find(x => ['save', 'erase', 'clearServer'].includes(x.name));
                if (!item) break;
                app.deliver(item.name);
            }
            const restarted = controller({ saved });
            restarted.deliver('load');
            assert.equal(restarted.observe(5, orbit.serverId), 0n, 'Denied first server returned before replacement grant');
            assert.ok(restarted.observe(9) < 2n, 'Denied first server survived in offline roster');
            saved.sessions.servers('studioOnly');
            restarted.action('reconcile');
            restarted.settle();
            restarted.ready();
            assert.equal(restarted.observe(9), 1n);
        });
    }
    for (const fault of ['refused', 'ignored']) {
        test(`Retry blocks all access if direct return marker retirement is ${fault}`, () => {
            const prior = initial();
            prior.settle();
            const { saved } = prior;
            const other = { ...profile(true), sessions: saved.sessions };
            other.sessions.select('harbor');
            const login = open(other);
            login.settle();
            login.action('begin');
            saved.cookie = other.cookie;
            const { signal, descriptor, cookie, signals } = saved;
            const tab = new Map([['cloud.return', 'pending']]);
            saved.retireFailure = fault;
            const page = open(saved, tab);
            function closed() {
                assert.equal(page.snapshot(), 'failed');
                assert.equal(page.observe(8), 0n);
                assert.equal(page.binding(), 'none');
                assert.ok(!page.history.includes('ready'));
                assert.deepEqual(page.calls, []);
                assert.equal(page.avatars.length, 0);
                assert.ok(saved.signal === signal && saved.descriptor === descriptor && saved.cookie === cookie);
                assert.equal(saved.signals, signals);
                assert.equal(tab.get('cloud.return'), 'pending');
            }
            closed();
            for (let i = 0; i < 3; i++) {
                page.action('retry');
                page.advance(5000);
                closed();
            }
            saved.retireFailure = '';
            page.action('retry');
            assert.deepEqual(page.calls, ['webSession']);
            assert.equal(saved.signal, '');
            assert.equal(page.observe(8), 0n);
            page.settle();
            page.ready(mina);
            assert.equal(page.binding(), 'online');
            assert.ok(!tab.has('cloud.return'));
            assert.deepEqual(page.calls, ['webSession', 'localAdopt']);
            assert.equal(JSON.parse(saved.descriptor).account.id, mina.accountId);
            assert.equal(saved.signals, signals + 1);
        });
    }
    for (const marker of ['pending', 'invalid']) {
        test(`a ${marker} hosted return blocks local restore across interrupted verification`, () => {
            const first = initial();
            first.settle();
            const { saved } = first;
            const other = { ...profile(true), sessions: saved.sessions };
            other.sessions.select('harbor');
            const login = open(other);
            login.settle();
            login.action('begin');
            saved.cookie = other.cookie;
            const tab = new Map([['cloud.return', marker]]);
            function blocked() {
                const page = open(saved, tab);
                assert.equal(saved.signal, '');
                assert.deepEqual(page.calls, ['webSession']);
                page.advance(2200);
                assert.equal(page.observe(8), 0n);
                assert.equal(page.binding(), 'none');
                assert.equal(page.avatars.length, 0);
                assert.ok(!page.history.includes('ready'));
                assert.ok(tab.has('cloud.return'));
                return page;
            }
            blocked(); // This document was replaced before its session replied.
            const verified = blocked();
            verified.settle();
            verified.ready(mina);
            assert.ok(!tab.has('cloud.return'));
            assert.equal(verified.binding(), 'online');
            assert.ok(!verified.calls.includes('localRead'));
            assert.equal(JSON.parse(saved.descriptor).account.id, mina.accountId);
            const restored = open(saved, tab);
            assert.deepEqual(restored.calls, ['localRead']);
            restored.deliver('localRead');
            assert.equal(restored.binding(), 'local');
            assert.equal(restored.observe(4, mina.accountId), 1n);
            assert.equal(restored.observe(3), 1n);
        });
    }
    for (const marker of ['', 'pending', 'invalid']) {
        test(`a ${marker || 'missing'} return marker alone confers no access`, () => {
            const saved = profile(true);
            const page = open(saved, new Map(marker ? [['cloud.return', marker]] : []));
            assert.equal(page.settle(), 'signedOut');
            assert.deepEqual(page.calls, ['webSession']);
            assert.equal(page.binding(), 'none');
            assert.equal(page.avatars.length, 0);
            assert.ok(!page.history.includes('ready'));
            assert.equal(saved.signal, '');
        });
    }
    for (const mode of ['native', 'hosted']) {
        for (const reason of ['logout', 'member loss']) {
            test(`${mode} ${reason} removes only the matching saved layouts`, () => {
                const app = mode === 'native' ? signedIn() : initial();
                app.settle();
                const { saved } = app;
                const first = mode === 'native' ? studio.serverId : 'https://studio.happybases.com';
                const second = mode === 'native' ? orbit.serverId : 'https://orbit.happybases.com';
                const prefix = (account, server) => `shell.v1.${account.length}.${account}.` +
                    (server ? `${server.length}.${server}.` : '');
                const current = prefix(avery.accountId, first);
                const sibling = prefix(avery.accountId, second);
                const distant = prefix(mina.accountId, first);
                const similar = prefix(avery.accountId + 'x', first);
                const group = [current + 'tabs', current + 'scroll'];
                const other = [sibling + 'tabs', sibling + 'scroll'];
                const preserved = [distant + 'tabs', similar + 'tabs', 'theme', 'shell.v2.shared'];
                saved.layouts = new Set([...group, ...other, ...preserved]);
                const before = saved.removedPrefixes.length;
                app.action(reason === 'logout' ? 'signOut' : 'unavailable');
                // Check synchronously, before either network or cleanup acknowledgments.
                const scope = reason === 'logout' ? prefix(avery.accountId) : current;
                assert.deepEqual(saved.removedPrefixes.slice(before), [scope]);
                const expected = reason === 'logout' ? preserved : [...other, ...preserved];
                assert.deepEqual([...saved.layouts], expected);
                app.settle();
                assert.deepEqual([...saved.layouts], expected);
            });
        }
    }
    test('a removed native membership is purged on reconciliation and cannot be selected', () => {
        const app = signedIn();
        const { saved } = app;
        saved.sessions.servers('studioOnly');
        const restarted = controller({ saved });
        restarted.deliver('load');
        assert.equal(restarted.observe(9), 2n);
        restarted.action('reconcile');
        restarted.settle();
        restarted.ready();
        assert.equal(restarted.observe(9), 1n);
        assert.ok(saved.purges.some(p => p.account === avery.accountId && p.scope.includes(orbit.serverId)));
        const count = restarted.calls.length;
        restarted.action('switch', orbit.serverId);
        assert.equal(restarted.calls.length, count);
        restarted.ready();
    });
}
