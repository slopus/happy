import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const accounts = JSON.parse(readFileSync(new URL('./accounts.json', import.meta.url)));
const callback = 'happy://oauth/callback';

export function request(cloud, path, { json, form, token, headers = {}, ...options } = {}) {
    const url = new URL(path, cloud.origin);
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(cloud.origin) || url.origin !== cloud.origin) {
        throw new Error('Expected the current loopback server');
    }
    return fetch(url, {
        method: json || form ? 'POST' : 'GET',
        body: json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined,
        ...options,
        headers: {
            ...headers,
            ...(json && { 'Content-Type': 'application/json' }),
            ...(token && { Authorization: `Bearer ${token}` }),
        },
        redirect: 'manual',
    });
}

export async function authorize(cloud) {
    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const params = new URLSearchParams({
        response_type: 'code', client_id: 'happy', redirect_uri: callback, state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256', scope: 'openid',
    });
    const json = { callback, url: `https://auth.happy.engineering/authorize?${params}` };
    const reply = await request(cloud, '/qa/authorize', { json });
    if (reply.status !== 200) throw new Error(`Authorization status ${reply.status}`);
    const returned = new URL(await reply.text());
    const query = returned.searchParams;
    if (returned.href.split('?')[0] !== callback || returned.hash || query.size !== 2 ||
        query.get('state') !== state || !query.get('code')) throw new Error('Invalid callback');
    return {
        grant_type: 'authorization_code', client_id: 'happy', redirect_uri: callback,
        code: query.get('code'), code_verifier: verifier,
    };
}

async function payload(reply) {
    if (!reply.ok) throw new Error(`Local grant failed with status ${reply.status}`);
    return reply.json();
}

export async function signInAccount(cloud) {
    const form = await authorize(cloud);
    const { id_token } = await payload(await request(cloud, '/idp/token', { form }));
    return payload(await request(cloud, '/v1/session', { json: { id_token } }));
}

// Workspace-only clients still pass through the complete local HTTP exchange.
// The URL in the returned connection is inert data for the QA I/O mapper.
export async function signIn(cloud, name = 'studio') {
    cloud.select(name);
    const { access_token: token } = await signInAccount(cloud);
    const { account, servers } = await payload(await request(cloud, '/v1/servers', { token }));
    const server = servers.find((item) => item.name === name && !item.onboarding_chat_open);
    if (!server) throw new Error('Server is unavailable');
    const grant = await payload(await request(cloud, `/v1/servers/${server.id}/token`, { token, method: 'POST' }));
    const profile = accounts.find((item) => item.accountId === account.id);
    const member = profile.servers.find((item) => item.serverId === server.id);
    return {
        accountId: account.id, serverId: server.id, userId: member.userId,
        baseUrl: server.url, token: grant.access_token,
    };
}
