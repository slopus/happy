import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createSessions } from './fixtures/sessions.mjs';

const rail = JSON.parse(readFileSync(new URL('./fixtures/rail/manifest.json', import.meta.url)));
const api = 'https://api.happy-clusters.com';
function account() {
    const service = createSessions({ rail, avatars: true });
    const callback = 'happy://oauth/callback';
    const verifier = 'a'.repeat(43);
    const url = new URL('https://auth.happy.engineering/authorize');
    url.search = new URLSearchParams({
        client_id: 'happy', redirect_uri: callback, response_type: 'code', state: 'test',
        code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    const send = (op, path, headers, body) => service.respond(op, new URL(path, api), headers, body);
    const result = send('authorize', '/qa/authorize', {}, { url: url.href, callback });
    const identity = send('identity', '/idp/token', {}, {
        client_id: 'happy', redirect_uri: callback, code: new URL(result.body).searchParams.get('code'),
        grant_type: 'authorization_code', code_verifier: verifier,
    });
    const session = send('session', '/v1/session', {}, { id_token: identity.body.id_token });
    const headers = { authorization: `Bearer ${session.body.access_token}` };
    return {
        service, send, headers,
        get: () => send('servers', '/v1/servers', headers).body.servers,
        grant: server => send('grant', `/v1/servers/${server.serverId}/token`, headers),
    };
}

test('the synthetic directory has seventeen eligible destinations and only three uploaded pictures', () => {
    const { get, grant, send, headers } = account();
    const all = get();
    assert.equal(all.length, 18);
    assert.equal(all.filter(server => !server.onboarding_chat_open).length, 17);
    assert.deepEqual(all.map(server => server.name), rail.initial);
    assert.deepEqual(all.filter(server => server.image).map(server => server.name), ['studio', 'orbit', 'scale07']);
    for (const server of all) {
        const record = rail.servers.find(entry => entry.key === server.name);
        assert.equal(server.displayName, record.displayName);
        assert.equal(server.url, record.url);
        assert.equal(server.webUrl, record.webUrl);
        assert.equal(!!server.image, !!record.picture);
        if (!record.picture) continue;
        const path = server.image.url;
        assert.equal(send('image', path, {}).status, 401);
        const { body: bytes } = send('image', path, headers);
        assert.ok(Buffer.isBuffer(bytes));
        const digest = createHash('sha256').update(bytes).digest('hex');
        assert.equal(path, `${api}/v1/servers/${record.serverId}/image?v=${digest}`);
    }
    assert.equal(grant(rail.servers[17]).status, 404);
    assert.equal(grant(rail.servers[18]).status, 404);
});

test('removal permanently retires old grants and preserves unaffected server access', () => {
    const { service, send, headers, get, grant } = account();
    const [studio, orbit] = rail.servers;
    const access = server => ({ authorization: `Bearer ${grant(server).body.access_token}` });
    const keep = access(studio);
    const lost = grant(orbit).body;
    const prior = { authorization: `Bearer ${lost.access_token}` };
    const scope = (server, auth) => service.scope(`/s/${server.key}/v0/bootstrap/desktop`, auth);
    const picture = get().find(item => item.name === 'orbit').image.url;
    assert.equal(scope(orbit, prior).serverId, orbit.serverId);
    assert.equal(scope(orbit, keep), undefined);
    service.roster('changed');
    assert.equal(get().length, 18);
    assert.equal(scope(orbit, prior), undefined);
    assert.equal(scope(studio, keep).serverId, studio.serverId);
    assert.equal(send('image', picture, headers).status, 404);
    assert.equal(grant(orbit).status, 404);
    assert.equal(scope(rail.servers[18], access(rail.servers[18])).serverId, rail.servers[18].serverId);
    service.roster('initial');
    assert.equal(scope(orbit, prior), undefined);
    assert.equal(send('refresh', '/token', {}, { client_id: 'happy', resource: orbit.url,
        grant_type: 'refresh_token', refresh_token: lost.refresh_token }).status, 400);
    assert.equal(scope(orbit, access(orbit)).userId, orbit.userId);
});
