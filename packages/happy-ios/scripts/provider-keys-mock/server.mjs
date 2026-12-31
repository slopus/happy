// Run with `scripts/run-mock-test.sh provider-keys-mock`. A Happy Cloud
// server for ProviderKeysUITests: it takes a key for any vendor and
// remembers what each request said. A key itself is never kept or printed,
// only whether it was the test's own made-up one. `POST /state` sets what
// it says of Gemini, which Gemini keys it has saved, and what a removal
// answers.
import { createServer } from 'node:http';

const { TEST_RUNNER_AGENT_TOKEN: token, TEST_RUNNER_PROVIDER_KEY: key } = process.env;
if (!token || !key) throw new Error('Start this fixture through run-mock-test.sh');

const health = { ready: true, capabilities: { vaults: true, vaultsApi: true, vaultLinks: true } };
const granted = ['content.write', 'providers.manage', 'providers.own'];
const captured = [];
// `gemini`: true, false, 'missing' (capabilities without it) or 'none' (no
// capabilities); `saved`: whose Gemini keys there are; `removal`: 'ok',
// 'refused' or 'gone' (someone else removed it first).
const initial = { gemini: true, saved: [], removal: 'ok' };
let state = initial;
const keyIds = { gemini: 'default', private: 'mine' };
const providers = () => ({
    // As a server with Gemini off lists its keys: they serve nothing.
    providers: state.saved.map(id => ({
        id, name: id === 'gemini' ? 'Google Gemini' : 'My account', scope: id === 'gemini' ? 'team' : 'private', source: 'tenant',
        vendors: state.gemini === true ? ['gemini'] : [], models: [], enabled: state.gemini === true, credentialCount: 1,
        credentials: [{ id: keyIds[id], label: 'Google Gemini key', vendor: 'gemini', kind: 'api_key', type: 'api_key', enabled: true, state: 'ready' }],
    })),
    ...(state.gemini === 'none' ? {} : {
        capabilities: {
            apiKeys: true, claudeSetupToken: false, codexSignIn: false, claudeSignIn: false,
            ...(state.gemini === 'missing' ? {} : { geminiApiKey: state.gemini }),
        },
    }),
});
const replies = new Map([
    ['/v0/health', health],
    ['/v0/config', { config: { defaults: {}, models: {}, providers: {} } }],
    ['/v0/permissions', { owner: true, teams: ['owners'], granted, permissions: granted.map(id => ({ id, description: '' })) }],
    ['/v0/onboarding', { finished: true, completed: true, owners: [], blocking: [], gates: [] }],
    ['/v0/profile', { profile: { email: null, name: 'Steve', photo: null, userId: 'steve', updatedAt: 0, version: 'v1' } }],
    ['/v0/bootstrap/desktop', {
        cursor: 'c1', health, profile: { userId: 'steve', name: 'Steve', photo: null }, userSettings: [],
        projects: [], workspaces: [], bots: [], tasks: [], taskMemberships: [], surfaces: [],
    }],
    ['/v0/provider-clis', { providerClis: [] }],
    ['/v0/usage', { providers: [] }],
    ['/captured', { captured }],
]);

const server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${token}`) return response.writeHead(403).end();
    const path = request.url.split('?')[0];
    if (path === '/v0/events/stream') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.write('event: hello\ndata: {"cursor":"c1","resumed":true}\n\n');
        const heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 3000);
        response.on('close', () => clearInterval(heartbeat));
        return;
    }
    const json = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (request.method === 'GET' && path === '/v0/cloud/providers') return json(200, providers());
    if (request.method === 'POST' && path === '/state') {
        let text = '';
        for await (const chunk of request) text += chunk;
        state = { ...initial, ...JSON.parse(text) };
        return json(200, {});
    }
    const removed = request.method === 'DELETE' && path.match(/^\/v0\/cloud\/providers\/([^/]+)\/credentials\/([^/]+)$/);
    if (removed) {
        captured.push({ method: 'DELETE', path });
        const [, connection, credential] = removed;
        if (state.removal === 'refused') return json(500, { code: 'internal', error: 'The server could not remove it.' });
        const had = state.saved.includes(connection) && keyIds[connection] === credential;
        state = { ...state, saved: state.saved.filter(id => id !== connection || !had) };
        if (!had || state.removal === 'gone') return json(404, { code: 'not_found', error: 'No such credential.' });
        return json(200, { providerId: connection, credentialId: credential, removed: true });
    }
    if (request.method === 'GET' && replies.has(path)) return json(200, replies.get(path));
    if (request.method === 'POST' && /^\/v0\/cloud\/providers\/[^/]+\/credentials$/.test(path)) {
        try {
            let text = '';
            for await (const chunk of request) text += chunk;
            const { secret, ...body } = JSON.parse(text);
            captured.push({ method: 'POST', path, body, secretIsTheTestKey: secret === key });
            return json(201, { credential: { id: `k${captured.length}` } });
        } catch { return json(400, { code: 'invalid', error: 'Not JSON.' }); }
    }
    return json(404, { code: 'not_found', error: 'Not found.' });
});
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: server.address().port })));
