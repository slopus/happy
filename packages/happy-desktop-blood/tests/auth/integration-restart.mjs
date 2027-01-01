import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessions } from './fixtures/sessions.mjs';

// Keep opaque handles in memory. Assert only public state and cookie attributes.
function browser(options = {}) {
    const service = createSessions({ webServer: 'studio', sharedStudio: true, ...options });
    const origin = 'http://127.0.0.1';
    function request(op, path, cookie = '') {
        return service.respond(op, new URL(path, origin), { cookie }, {});
    }
    function issue(reply) {
        const result = reply.headers['Set-Cookie'];
        const [cookie, ...attributes] = (Array.isArray(result) ? result[0] : result).split('; ');
        const flags = ['HttpOnly', 'SameSite=Strict', 'Path=/'];
        if (options.persistentSession) flags.push('Max-Age=600');
        assert.deepEqual(attributes, flags);
        assert.ok(cookie.startsWith('fixture_session=') && cookie.length > 20);
        return cookie;
    }
    function login(previous = '') {
        const { headers } = request('login', '/auth/login');
        const nonce = headers['Set-Cookie'].split(';')[0];
        return issue(request('handoff', headers.Location, `${previous}; ${nonce}`));
    }
    return {
        service, login, issue,
        session: cookie => request('webSession', '/auth/session', cookie).body,
        scope: cookie => service.scope('/v0/bootstrap/desktop', { cookie }),
        renew: cookie => request('webRefresh', '/auth/refresh', cookie),
        logout: cookie => request('logout', '/auth/logout', cookie),
    };
}

function refused(reply) {
    assert.equal(reply.status, 401);
    assert.equal(reply.body.code, 'unauthorized');
    assert.ok(reply.headers['Set-Cookie'].endsWith('; Max-Age=0'));
}

test('workspace cookie persistence requires an explicit test option', () => {
    const web = browser();
    assert.ok(web.session(web.login()).signedIn);
    assert.throws(() => browser({ picker: true, persistentSession: true }));
    assert.throws(() => browser({ persistentSession: 'true' }));
});

test('expired access can rotate once and only a new session read confirms the account', () => {
    const web = browser({ persistentSession: true });
    const first = web.login();
    const scope = web.scope(first);
    assert.ok(scope?.accountId);
    web.service.expire('access');
    assert.equal(web.session(first).signedIn, false);
    assert.equal(web.scope(first), undefined);
    const renewal = web.renew(first);
    assert.deepEqual(Object.keys(renewal.body), ['expiresAt']);
    const current = web.issue(renewal);
    assert.ok(current !== first);
    refused(web.renew(first));
    assert.equal(web.session(first).signedIn, false);
    assert.equal(web.scope(first), undefined);
    assert.equal(web.session(current).account.id, scope.accountId);
    assert.deepEqual(web.scope(current), scope);
    assert.ok(web.logout(current).headers['Set-Cookie'].endsWith('; Max-Age=0'));
    refused(web.renew(current));
    assert.equal(web.scope(current), undefined);
});

test('missing and revoked sessions require a new login even for the same owner', () => {
    const web = browser({ persistentSession: true });
    const first = web.login();
    const account = web.scope(first).accountId;
    assert.equal(web.session('').signedIn, false);
    refused(web.renew(''));
    web.service.expire('all');
    refused(web.renew(first));
    assert.equal(web.session(first).signedIn, false);
    assert.equal(web.scope(first), undefined);
    const second = web.login();
    assert.ok(first !== second);
    assert.equal(web.session(second).account.id, account);
    assert.equal(web.scope(first), undefined);
});

test('the same Studio host cannot retain Avery’s scope across a Mina login', () => {
    const web = browser({ persistentSession: true });
    const first = web.login();
    const avery = web.scope(first);
    web.service.select('harbor');
    assert.deepEqual(web.scope(first), avery);
    const second = web.login(first);
    const mina = web.scope(second);
    assert.notEqual(mina.accountId, avery.accountId);
    assert.notEqual(mina.userId, avery.userId);
    assert.equal(mina.serverId, avery.serverId);
    assert.equal(web.scope(first), undefined);
    refused(web.renew(first));
    assert.equal(web.session(second).account.id, mina.accountId);
});
