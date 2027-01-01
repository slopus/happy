import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { get as getLocal } from 'node:http';
import test from 'node:test';
import { startCloud } from './fixtures/cloud.mjs';
import { authorize, request, signIn, signInAccount } from './fixtures/sign-in.mjs';

const [avery, mina] = JSON.parse(readFileSync(new URL('./fixtures/accounts.json', import.meta.url)));

async function local(t, options = {}) {
    const cloud = await startCloud({
        workspace(req, res, scope) {
            assert.equal(req.headers.cookie, undefined);
            assert.equal(req.headers.authorization, undefined);
            assert.equal(req.url, '/v0/bootstrap/desktop');
            res.end(JSON.stringify(scope));
        },
        ...options,
    });
    t.after(() => cloud.close());
    return cloud;
}

function member(account, index = 0) {
    const { serverId, userId } = account.servers[index];
    return { accountId: account.accountId, serverId, userId };
}

const read = (cloud, slug, token) => request(cloud, `/s/${slug}/v0/bootstrap/desktop`, { token });

test('only this run, selected server and issued workspace bearer reach the responder', async (t) => {
    const cloud = await local(t);
    const studio = await signIn(cloud);
    assert.deepEqual(await (await read(cloud, 'studio', studio.token)).json(), member(avery));
    assert.equal((await read(cloud, 'orbit', studio.token)).status, 401);
    assert.equal((await read(cloud, 'studio')).status, 401);
    const stats = cloud.stats();
    assert.deepEqual(Object.keys(stats), ['authorize', 'identity', 'session', 'servers', 'grant']);
    assert.ok(Object.values(stats).every((entry) => entry.calls === 1 && entry.responseBytes > 0));
    assert.equal(JSON.stringify(stats).includes(studio.token), false);
    assert.equal((await request(cloud, '/v1/servers', { token: studio.token })).status, 401);
    const orbit = await signIn(cloud, 'orbit');
    const harbor = await signIn(cloud, 'harbor');
    assert.deepEqual(await (await read(cloud, 'orbit', orbit.token)).json(), member(avery, 1));
    assert.deepEqual(await (await read(cloud, 'harbor', harbor.token)).json(), member(mina));
    assert.equal((await read(cloud, 'harbor', studio.token)).status, 401);
    assert.equal((await read(cloud, 'studio', harbor.token)).status, 401);
    await cloud.close();
    const other = await local(t);
    assert.equal((await read(other, 'studio', studio.token)).status, 401);
});

test('code, verifier and identity exchange are single-use', async (t) => {
    const cloud = await local(t);
    const wrong = await authorize(cloud);
    const exchange = (form) => request(cloud, '/idp/token', { form });
    assert.equal((await exchange({ ...wrong, code_verifier: 'x'.repeat(64) })).status, 400);
    assert.equal((await exchange(wrong)).status, 400);
    const valid = await authorize(cloud);
    const { id_token } = await (await exchange(valid)).json();
    assert.equal((await exchange(valid)).status, 400);
    const create = () => request(cloud, '/v1/session', { json: { id_token } });
    assert.equal((await create()).status, 200);
    assert.equal((await create()).status, 401);
    cloud.authorize('expired');
    assert.equal((await exchange(await authorize(cloud))).status, 400);
});

test('cancellation, denial and malformed callbacks stop before exchange', async (t) => {
    const cloud = await local(t);
    for (const mode of ['cancel', 'deny', 'mismatch', 'duplicate', 'duplicateCode', 'wrongHost', 'wrongPath', 'fragment']) {
        cloud.authorize(mode);
        await assert.rejects(signInAccount(cloud), /Authorization status 204|Invalid callback/);
    }
    assert.equal(cloud.stats().identity, undefined);
    cloud.authorize('allow');
    await signIn(cloud);
    assert.equal(cloud.stats().grant.calls, 1);
});

test('a delayed reply retains its original scope even when another account signs in', async (t) => {
    const cloud = await local(t);
    const hold = cloud.hold('grant');
    const first = signIn(cloud);
    await hold.reached;
    const second = await signIn(cloud, 'harbor');
    hold.release();
    const earlier = await first;
    assert.equal(earlier.accountId, avery.accountId);
    assert.equal(second.accountId, mina.accountId);
    assert.equal((await read(cloud, 'harbor', earlier.token)).status, 401);
});

test('empty, ineligible and mixed rosters do not mint an unavailable grant', async (t) => {
    const cloud = await local(t);
    const { access_token: token } = await signInAccount(cloud);
    const list = () => request(cloud, '/v1/servers', { token });
    const mint = (id) => request(cloud, `/v1/servers/${id}/token`, { token, method: 'POST' });
    assert.equal((await read(cloud, 'studio', token)).status, 401);
    cloud.failNext('servers');
    assert.equal((await list()).status, 503);
    for (const [mode, eligible] of [['empty', []], ['ineligible', []], ['mixed', ['orbit']]]) {
        cloud.servers(mode);
        const { servers } = await (await list()).json();
        assert.deepEqual(servers.filter((s) => !s.onboarding_chat_open).map((s) => s.name), eligible);
        assert.equal((await mint(avery.servers[0].serverId)).status, 404);
    }
    assert.equal((await mint(avery.servers[1].serverId)).status, 200);
    assert.equal((await mint(mina.servers[0].serverId)).status, 404);
});

test('refresh rotates in the correct family and revocation stops future restore', async (t) => {
    const cloud = await local(t);
    const account = await signInAccount(cloud);
    const mintPath = `/v1/servers/${avery.servers[0].serverId}/token`;
    const server = await (await request(cloud, mintPath, { token: account.access_token, method: 'POST' })).json();
    const refresh = (grant, resource) => request(cloud, '/token', {
        form: { grant_type: 'refresh_token', client_id: 'happy', refresh_token: grant.refresh_token, resource },
    });
    const api = 'https://api.happy-clusters.com/';
    const studio = 'https://studio.happy-clusters.com/';
    cloud.expire('server');
    assert.equal((await read(cloud, 'studio', server.access_token)).status, 401);
    assert.equal((await refresh(server, api)).status, 400);
    assert.equal((await refresh(account, studio)).status, 400);
    const responses = await Promise.all([refresh(server, studio), refresh(server, studio)]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 400]);
    const rotated = await responses.find((r) => r.ok).json();
    assert.equal((await read(cloud, 'studio', rotated.access_token)).status, 200);
    const form = { client_id: 'happy', token: rotated.refresh_token };
    assert.equal((await request(cloud, '/revoke', { form })).status, 200);
    assert.equal((await refresh(rotated, studio)).status, 400);
    assert.equal((await read(cloud, 'studio', rotated.access_token)).status, 401);
    assert.equal((await refresh(account, api)).status, 200);
});

function browser(cloud, cookie = '') {
    return (path, method = 'GET') => request(cloud, path, {
        method, headers: { cookie, origin: cloud.origin },
    });
}

const firstCookie = (reply) => reply.headers.getSetCookie()[0].split(';')[0];

async function hostedLogin(cloud) {
    const login = await browser(cloud)('/auth/login?provider=github&return=%2F&prompt=login');
    assert.equal(login.status, 302);
    const handoff = login.headers.get('location');
    assert.ok(handoff.startsWith('/auth/handoff?'));
    const complete = browser(cloud, firstCookie(login));
    const session = await complete(handoff);
    assert.equal(session.headers.get('location'), '/');
    assert.ok(session.headers.getSetCookie()[0].includes('HttpOnly; SameSite=Strict'));
    assert.equal((await complete(handoff)).status, 401);
    return browser(cloud, firstCookie(session));
}

test('hosted web requires a browser-bound handoff and rotates cookies on refresh', async (t) => {
    const cloud = await local(t);
    const anonymous = browser(cloud);
    const login = await anonymous('/auth/login');
    assert.equal((await anonymous(login.headers.get('location'))).status, 401);
    assert.deepEqual(await (await anonymous('/auth/session')).json(), { signedIn: false });
    const web = await hostedLogin(cloud);
    const session = await (await web('/auth/session')).json();
    assert.equal(session.account.name, avery.name);
    assert.ok(session.expiresAt > Date.now() / 1000);
    assert.equal((await web('/v1/servers')).status, 401);
    assert.deepEqual(await (await web('/v0/bootstrap/desktop')).json(), member(avery));
    for (const op of ['authorize', 'identity', 'session', 'grant']) assert.equal(cloud.stats()[op], undefined);
    cloud.expire('access');
    assert.equal((await web('/v0/bootstrap/desktop')).status, 401);
    const rotated = await web('/auth/refresh', 'POST');
    assert.equal(rotated.status, 200);
    const restored = browser(cloud, firstCookie(rotated));
    assert.equal((await web('/auth/refresh', 'POST')).status, 401);
    assert.equal((await restored('/v0/bootstrap/desktop')).status, 200);
    const logout = await restored('/auth/logout', 'POST');
    assert.deepEqual(await logout.json(), { next: '/' });
    assert.ok(logout.headers.get('set-cookie').includes('Max-Age=0'));
    assert.equal((await restored('/v0/bootstrap/desktop')).status, 401);
    await cloud.close();
    const harbor = await local(t, { webServer: 'harbor' });
    const second = await hostedLogin(harbor);
    assert.deepEqual(await (await second('/v0/bootstrap/desktop')).json(), member(mina));
    harbor.expire();
    assert.equal((await second('/auth/refresh', 'POST')).status, 401);
});

test('a hosted login cannot choose a different workspace or admit a nonmember', async (t) => {
    const studio = await local(t);
    studio.select('orbit');
    const web = await hostedLogin(studio);
    assert.deepEqual(await (await web('/v0/bootstrap/desktop')).json(), member(avery));
    studio.select('harbor');
    const login = await web('/auth/login');
    const refusal = await browser(studio, firstCookie(login))(login.headers.get('location'));
    assert.equal(refusal.status, 403);
    assert.ok(refusal.headers.get('set-cookie').includes('Max-Age=0'));
    const refused = browser(studio, firstCookie(refusal));
    assert.equal((await refused('/v0/bootstrap/desktop')).status, 401);
    assert.equal((await refused('/auth/refresh', 'POST')).status, 401);
    await studio.close();
    const orbit = await local(t, { webServer: 'orbit' });
    const other = await hostedLogin(orbit);
    assert.deepEqual(await (await other('/v0/bootstrap/desktop')).json(), member(avery, 1));
});

test('the web picker lists servers without gaining workspace access', async (t) => {
    const cloud = await local(t, { picker: true });
    const web = await hostedLogin(cloud);
    assert.equal((await web('/v1/servers')).status, 200);
    assert.equal((await web('/auth/refresh', 'POST')).status, 401);
    assert.equal((await web('/v0/bootstrap/desktop')).status, 401);
});

test('two tabs sharing one origin move to the new membership and retire the old cookie', async (t) => {
    const cloud = await local(t, { sharedStudio: true });
    let cookie = '';
    const tab = (path, method) => browser(cloud, cookie)(path, method);
    async function signInTab() {
        const login = await tab('/auth/login');
        const handoff = browser(cloud, `${cookie}; ${firstCookie(login)}`);
        const reply = await handoff(login.headers.get('location'));
        assert.equal(reply.status, 302);
        cookie = firstCookie(reply);
    }
    await signInTab();
    const initial = browser(cloud, cookie);
    assert.deepEqual(await (await tab('/v0/bootstrap/desktop')).json(), member(avery));
    cloud.select('harbor');
    assert.deepEqual(await (await tab('/v0/bootstrap/desktop')).json(), member(avery));
    await signInTab();
    assert.equal((await initial('/v0/bootstrap/desktop')).status, 401);
    assert.equal((await initial('/auth/refresh', 'POST')).status, 401);
    assert.deepEqual(await (await tab('/v0/bootstrap/desktop')).json(), {
        accountId: mina.accountId, serverId: avery.servers[0].serverId, userId: 'u55555555555555555555555',
    });
    assert.equal((await tab('/auth/logout', 'POST')).status, 200);
    assert.equal((await tab('/v0/bootstrap/desktop')).status, 401);
});

test('unknown destinations, foreign origins and writes without Origin fail closed', async (t) => {
    const cloud = await local(t);
    assert.throws(() => request(cloud, 'https://example.invalid'), /loopback/);
    assert.throws(() => request(cloud, '//127.0.0.1:1'), /loopback/);
    const headers = { Origin: 'https://example.invalid' };
    assert.equal((await request(cloud, '/auth/session', { headers })).status, 403);
    assert.equal((await request(cloud, '/auth/logout', { method: 'POST' })).status, 403);
    assert.equal((await request(cloud, '/auth/missing')).status, 404);
    assert.equal((await request(cloud, '/v1/servers', { method: 'POST' })).status, 404);
});

test('the directory serves the correct pictures in Studio, Orbit and Studio again', async (t) => {
    const cloud = await local(t, { avatars: true });
    const { access_token: token } = await signInAccount(cloud);
    const directory = async () => (await (await request(cloud, '/v1/servers', { token })).json()).servers;
    const [studio, orbit] = await directory();
    const imagePath = (row) => {
        const url = new URL(row.image.url);
        assert.equal(url.origin, 'https://api.happy-clusters.com');
        assert.equal(url.pathname, `/v1/servers/${row.id}/image`);
        assert.match(url.search, /^\?v=[a-f0-9]{64}$/);
        return url.pathname + url.search;
    };
    const pixels = async (row, key = row.name) => {
        const path = imagePath(row);
        const response = await request(cloud, path, { token });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'image/png');
        const data = Buffer.from(await response.arrayBuffer());
        assert.deepEqual(data, readFileSync(new URL(`./fixtures/avatars/${key}.png`, import.meta.url)));
        assert.equal(row.image.width, data.readUInt32BE(16));
        assert.equal(row.image.height, data.readUInt32BE(20));
        assert.equal(createHash('sha256').update(data).digest('hex'), path.split('=')[1]);
    };
    assert.notEqual(studio.image.thumbhash, orbit.image.thumbhash);
    for (const row of [studio, orbit, studio]) await pixels(row);
    assert.equal(cloud.stats().grant, undefined, 'Directory picture requested workspace access');
    const grant = await request(cloud, `/v1/servers/${studio.id}/token`, { token, method: 'POST' });
    const { access_token: scoped } = await grant.json();
    assert.equal((await request(cloud, imagePath(studio), { token: scoped })).status, 401);
    assert.equal((await request(cloud, imagePath(studio))).status, 401);
    cloud.avatar('studio', 'error');
    assert.equal((await request(cloud, imagePath(studio), { token })).status, 503);
    cloud.avatar('studio', 'replacement');
    const [updated] = await directory();
    assert.notEqual(updated.image.thumbhash, studio.image.thumbhash);
    assert.equal((await request(cloud, imagePath(studio), { token })).status, 404);
    await pixels(updated, 'replacement');
    cloud.avatar('studio', 'missing');
    assert.equal((await directory())[0].image, null);
    cloud.avatar('studio', 'original');
    await pixels((await directory())[0]);
    cloud.select('harbor');
    const { access_token: second } = await signInAccount(cloud);
    const other = await (await request(cloud, '/v1/servers', { token: second })).json();
    assert.equal(other.servers[0].image, null);
    assert.notEqual(other.servers[0].name[0], other.servers[0].displayName.toLowerCase()[0]);
    assert.equal((await request(cloud, imagePath(studio), { token: second })).status, 404);
});

test('global Cloud delay and response hold keep workspace requests observable', async (t) => {
    const cloud = await local(t, { delayMs: 15 });
    const connection = await signIn(cloud);
    const gate = cloud.holdAll();
    const pending = request(cloud, '/auth/session');
    try {
        await gate.reached;
        assert.equal(cloud.stats().webSession.calls, 1);
        assert.equal(cloud.timings().at(-1).sentMs, undefined);
        assert.equal((await read(cloud, 'studio', connection.token)).status, 200);
    } finally { gate.release(); }
    assert.equal((await pending).status, 200);
    assert.equal(cloud.timings().length, 7);
    for (const row of cloud.timings()) {
        assert.ok(row.dispatchedMs - row.startedMs >= 12);
        assert.equal(row.status, 200);
        assert.ok(row.doneMs >= row.dispatchedMs);
    }
});

test('one populated Studio keeps its original green picture and denies the absent Orbit server', async (t) => {
    const cloud = await local(t, { avatars: true });
    cloud.servers('studioOnly');
    const { access_token: token } = await signInAccount(cloud);
    const { servers } = await (await request(cloud, '/v1/servers', { token })).json();
    assert.deepEqual(servers.map(server => server.displayName), ['Studio']);
    const image = new URL(servers[0].image.url);
    const result = await request(cloud, image.pathname + image.search, { token });
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), readFileSync(new URL('./fixtures/avatars/studio.png', import.meta.url)));
    const path = `/v1/servers/${avery.servers[1].serverId}/token`;
    assert.equal((await request(cloud, path, { method: 'POST', token })).status, 404);
});

test('only the chosen local picker may send a cross-site root document navigation', async (t) => {
    const serve = (_, res) => res.end('fixture page');
    const picker = await local(t, { serve, picker: true, localhostPicker: true });
    const endpoint = new URL(picker.origin);
    assert.equal(endpoint.hostname, 'localhost');
    const checkHost = host => new Promise((resolve, reject) => {
        getLocal({ host: '127.0.0.1', port: endpoint.port, path: '/', headers: { Host: host } }, res => {
            res.resume();
            resolve(res.statusCode);
        }).on('error', reject);
    });
    assert.equal(await checkHost(endpoint.host), 200);
    assert.equal(await checkHost(`127.0.0.1:${endpoint.port}`), 403);
    await picker.close();
    const workspace = await local(t, { serve, pickerOrigin: picker.origin });
    const headers = {
        'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document',
        referer: picker.origin + '/',
    };
    const load = (path, extra = {}) => new Promise((resolve, reject) => {
        getLocal(new URL(path, workspace.origin), { headers: { ...headers, ...extra } }, res => {
            res.resume();
            resolve(res.statusCode);
        }).on('error', reject);
    });
    assert.equal(await load('/'), 200);
    assert.equal(await load('/', { referer: 'https://example.invalid/' }), 403);
    assert.equal(await load('/', { 'sec-fetch-mode': 'cors' }), 403);
    for (const path of ['/auth/session', '/auth/login', '/v0/bootstrap/desktop', '/v1/servers', '/?token=x']) {
        assert.equal(await load(path), 403);
    }
});
