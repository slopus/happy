import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const accounts = JSON.parse(readFileSync(new URL('./accounts.json', import.meta.url)));
const callback = 'happy://oauth/callback';
const api = 'https://api.happy-clusters.com/';
const ttl = 3600;
const now = () => Math.floor(Date.now() / 1000);
const nonce = () => randomBytes(32).toString('base64url');
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const invalid = { status: 400, body: { error: 'invalid_grant' } };
const unauthorized = { status: 401, body: { code: 'invalid_token' } };
const who = ({ accountId: id, name, email }) => ({ id, name, email });
const slug = (server) => server.key ?? server.name.toLowerCase();
const resource = (server) => server ? `https://${slug(server)}.happy-clusters.com/` : api;

// Tokens are local handles, recognized only by the exact value in this run's
// grant table. The JWT shape lets the real client check subject and audience.
function token(account, audience, extra) {
    const claims = { sub: account.accountId, aud: audience, exp: now() + ttl, ...extra };
    return `${encode({ alg: 'fixture' })}.${encode(claims)}.${nonce()}`;
}

function membership(name, accounts) {
    for (const account of accounts) {
        const server = account.servers.find((item) => slug(item) === name);
        if (server) return { account, server };
    }
    throw new Error('Unknown fixture server');
}

function cookie(headers, name = 'fixture_session') {
    return headers.cookie?.split(';').map((item) => item.trim()).find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1);
}

// No Secure flag on the ephemeral plain-HTTP listener. The cookie stays
// host-only. Each test must use a clean browser context (ports share cookies).
function sessionCookie(id = '', persistent = false) {
    const age = !id ? '; Max-Age=0' : persistent ? '; Max-Age=600' : '';
    return `fixture_session=${id}; HttpOnly; SameSite=Strict; Path=/${age}`;
}

function scaleAccount(scale) {
    if (scale.length !== 50 || new Set(scale.map(s => s.serverId)).size !== 50 ||
        new Set(scale.map(s => s.userId)).size !== 50 || scale.some((s, i) =>
            s.key !== `scale${String(i + 1).padStart(2, '0')}` || !s.name || !s.userId || !s.serverId ||
            s.accountId !== accounts[0].accountId)) throw new Error('Invalid scale roster');
    return { ...accounts[0], servers: structuredClone(scale) };
}

// Directory visibility, linked order and grant eligibility are different.
// The server supplies the directory. Only explicit selections create links.
function makeRail(rail) {
    const { servers, initial, linked, active, added, removed } = structuredClone(rail);
    const all = new Map(servers.map(s => [s.key, s]));
    const accountId = accounts[0].accountId;
    if (all.size !== 19 || servers.length !== 19 || new Set(servers.map(s => s.serverId)).size !== 19 ||
        new Set(servers.map(s => s.userId)).size !== 19 || initial.length !== 18 || new Set(initial).size !== 18 ||
        initial.some(key => !all.has(key)) || !all.has(added) || initial.includes(added) || !initial.includes(removed) ||
        linked.length !== 7 || new Set(linked).size !== 7 || !linked.includes(active) ||
        linked.some(key => !initial.includes(key) || all.get(key).onboarding_chat_open) ||
        servers.some(s => s.accountId !== accountId || !/^(studio|orbit|scale0[3-9]|scale1[0-9])$/.test(s.key) ||
            s.slug !== s.key || s.url !== resource(s) || s.webUrl !== `https://${s.key}.happybases.com/` ||
            !s.userId || !s.serverId || !s.displayName) || initial.filter(k => !all.get(k).onboarding_chat_open).length !== 17) {
        throw new Error('Invalid populated account fixture');
    }
    let visible = new Set(initial);
    const eligible = server => visible.has(slug(server)) && !server.onboarding_chat_open;
    return {
        all, eligible,
        account: { ...accounts[0], servers },
        roster: () => servers.filter(server => visible.has(slug(server))),
        change(mode) {
            if (!['initial', 'added', 'removed', 'changed'].includes(mode)) throw new Error('Invalid roster change');
            visible = new Set(initial);
            if (mode === 'added' || mode === 'changed') visible.add(added);
            if (mode === 'removed' || mode === 'changed') visible.delete(removed);
        },
    };
}

export function createSessions({ picker, webServer, sharedStudio = false, avatars = false, scale, rail,
    persistentSession = false, thirdStudio = false }) {
    if (typeof persistentSession !== 'boolean' || (picker && persistentSession)) {
        throw new Error('Persistent sessions are for workspace restart checks only');
    }
    if (rail && (scale || sharedStudio)) throw new Error('Choose a single fixture account');
    const group = rail ? makeRail(rail) : null;
    const directory = group ? [group.account] : scale ? [scaleAccount(scale)] : accounts;
    const find = name => membership(name, directory);
    const pictures = new Map();
    const meta = avatars ? JSON.parse(readFileSync(new URL('./avatars/metadata.json', import.meta.url))) : {};
    const source = name => group ? group.all.get(name)?.picture : name === 'scale01' ? 'studio' : name === 'scale02' ? 'orbit' : name;
    const picture = name => {
        const mode = pictures.get(name);
        if (mode === 'missing') return null;
        const key = mode === 'replacement' ? mode : source(name);
        return Object.hasOwn(meta, key) ? key : null;
    };
    function description(server) {
        const key = picture(slug(server));
        if (!key) return null;
        const { digest, ...info } = meta[key];
        const base = picker ? 'https://happybases.com/' : api;
        return { ...info, url: `${base}v1/servers/${server.serverId}/image?v=${digest}` };
    }
    const codes = new Map();
    const identities = new Map();
    const access = new Map();
    const refresh = new Map();
    const handoffs = new Map();
    const browsers = new Map();
    // A login chooses an account, never the host that accepted the browser request.
    // A separate listener and browser context represent a different web origin.
    const host = find(webServer ?? (scale ? 'scale01' : 'studio'));
    const members = new Map([[host.account.accountId, host.server]]);
    if (sharedStudio && slug(host.server) === 'studio') {
        members.set(find('harbor').account.accountId, { ...host.server, userId: 'u55555555555555555555555' });
    }
    // A third hosted member is opt-in for the in-memory three-owner race.
    // Neither the HTTP fixture nor the ordinary Studio pair enables it.
    const guest = { accountId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Casey Example',
        email: 'casey@example.test', servers: [] };
    if (thirdStudio) {
        if (!sharedStudio || picker || slug(host.server) !== 'studio') throw new Error('Expected shared Studio');
        members.set(guest.accountId, { ...host.server, userId: 'u66666666666666666666666' });
    }
    let selected = host;
    let outcome = 'allow';
    let listing = 'ready';

    function issue(account, server) {
        const aud = server ? [resource(server), 'https://happy-clusters.com/'] : api;
        const bearer = token(account, aud, server ? { happy_server: resource(server) } : {});
        const renewal = nonce();
        const session = { account, server, bearer, expires: now() + ttl };
        access.set(bearer, session);
        refresh.set(renewal, session);
        return { body: { access_token: bearer, refresh_token: renewal, token_type: 'Bearer', expires_in: ttl } };
    }

    function bearer(headers) {
        const value = headers.authorization?.match(/^Bearer ([\w.\-]+)$/)?.[1];
        const session = access.get(value);
        return session?.expires > now() ? session : undefined;
    }

    function authorize({ url, callback: target }) {
        const auth = new URL(url);
        const params = auth.searchParams;
        const state = params.get('state');
        const challenge = params.get('code_challenge');
        if (target !== callback || auth.origin + auth.pathname !== 'https://auth.happy.engineering/authorize' ||
            auth.username || auth.password || auth.hash || params.get('redirect_uri') !== callback ||
            params.get('client_id') !== 'happy' || params.get('response_type') !== 'code' ||
            params.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge ?? '') ||
            params.has('resource') || !state || params.size !== new Set(params.keys()).size) return invalid;
        if (outcome === 'cancel') return { status: 204 };
        const code = nonce();
        const query = new URLSearchParams();
        if (outcome === 'deny') query.set('error', 'access_denied');
        else {
            query.set('code', code);
            if (outcome !== 'expired') codes.set(code, { account: selected.account, challenge, expires: now() + 120 });
        }
        query.set('state', outcome === 'mismatch' ? nonce() : state);
        if (outcome === 'duplicate') query.append('state', state);
        if (outcome === 'duplicateCode') query.append('code', code);
        if (outcome === 'wrongHost') return { body: `happy://other/callback?${query}` };
        if (outcome === 'wrongPath') return { body: `happy://oauth/other?${query}` };
        return { body: `${callback}?${query}${outcome === 'fragment' ? '#extra' : ''}` };
    }

    function offered(account) {
        if (listing === 'empty') return [];
        const list = group ? group.roster() : listing === 'studioOnly' ? account.servers.filter(server => slug(server) === 'studio') : account.servers;
        return list.map((server, index) => ({
            id: server.serverId,
            name: slug(server),
            displayName: group ? server.displayName : avatars && !scale && listing !== 'studioOnly' ? { studio: 'Creative Studio', orbit: 'Research Orbit', harbor: 'Quiet Harbor' }[slug(server)] : server.name,
            url: resource(server),
            webUrl: `https://${slug(server)}.happybases.com/`,
            image: description(server),
            createdAt: 1700000000000,
            onboarding_chat_open: group ? server.onboarding_chat_open : listing === 'ineligible' || (listing === 'mixed' && index === 0),
        }));
    }

    function native(op, url, headers, body) {
        if (op === 'authorize') return authorize(body);
        if (op === 'identity') {
            const pending = codes.get(body.code);
            codes.delete(body.code);
            if (!pending || pending.expires <= now() || body.grant_type !== 'authorization_code' ||
                body.client_id !== 'happy' || body.redirect_uri !== callback || body.resource !== undefined ||
                !/^[\w.~\-]{43,128}$/.test(body.code_verifier ?? '') ||
                createHash('sha256').update(body.code_verifier).digest('base64url') !== pending.challenge) return invalid;
            const identity = token(pending.account, 'happy');
            identities.set(identity, pending.account);
            return { body: { id_token: identity, token_type: 'Bearer', expires_in: ttl } };
        }
        if (op === 'session') {
            const account = identities.get(body.id_token);
            identities.delete(body.id_token);
            return account ? issue(account) : unauthorized;
        }
        if (op === 'revoke') {
            if (body.client_id !== 'happy' || !body.token) return invalid;
            const previous = refresh.get(body.token);
            if (previous) access.delete(previous.bearer);
            refresh.delete(body.token);
            return { status: 200 };
        }
        if (op === 'refresh') {
            const previous = refresh.get(body.refresh_token);
            if (!previous || body.client_id !== 'happy' || body.grant_type !== 'refresh_token' ||
                body.resource !== resource(previous.server)) return invalid;
            refresh.delete(body.refresh_token);
            access.delete(previous.bearer);
            return issue(previous.account, previous.server);
        }
        const session = (op === 'servers' || op === 'image') && picker && !headers.authorization
            ? browsers.get(cookie(headers)) : bearer(headers);
        if (!session || session.server) return unauthorized;
        if (session.expires <= now()) return unauthorized;
        const { account } = session;
        const servers = offered(account);
        if (op === 'servers') return { body: { account: who(account), servers, server_waitlist: false, onboarding_chat: false } };
        const id = url.pathname.split('/')[3];
        const server = account.servers.find((item) => item.serverId === id);
        if (!server || !servers.some((item) => item.id === id && !item.onboarding_chat_open)) return { status: 404 };
        if (op === 'image') {
            const name = slug(server);
            const key = picture(name);
            if (!key || url.search !== `?v=${meta[key].digest}`) return { status: 404 };
            if (pictures.get(name) === 'error') return { status: 503 };
            return { headers: { 'Content-Type': 'image/png' }, body: readFileSync(new URL(`./avatars/${key}.png`, import.meta.url)) };
        }
        return issue(account, server);
    }

    // One local origin stands in for the hosting server. No request ever goes
    // to the apex or IdP. The opaque handoff is consumed exactly once.
    function hosted(op, url, headers) {
        if (headers.authorization) return unauthorized;
        const id = cookie(headers);
        const session = browsers.get(id);
        if (op === 'login') {
            if (outcome !== 'allow') return { status: 302, headers: { Location: '/' } };
            const ticket = nonce();
            const proof = nonce();
            handoffs.set(ticket, { account: selected.account, proof, expires: now() + 60 });
            return { status: 302, headers: {
                Location: `/auth/handoff?ticket=${ticket}`,
                'Set-Cookie': `fixture_nonce=${proof}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`,
            } };
        }
        if (op === 'handoff') {
            const ticket = url.searchParams.get('ticket');
            const pending = handoffs.get(ticket);
            handoffs.delete(ticket);
            if (!pending || pending.expires <= now() || cookie(headers, 'fixture_nonce') !== pending.proof) return unauthorized;
            browsers.delete(id);
            const member = members.get(pending.account.accountId);
            if (!picker && (!member || (group && !group.eligible(member)))) {
                return { status: 403, headers: { 'Set-Cookie': sessionCookie() }, body: { code: 'not_a_member' } };
            }
            const next = nonce();
            browsers.set(next, { account: pending.account, server: picker ? undefined : member, expires: now() + ttl });
            return { status: 302, headers: {
                'Set-Cookie': [sessionCookie(next, persistentSession), 'fixture_nonce=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'],
                Location: '/',
            } };
        }
        if (op === 'logout') {
            browsers.delete(id);
            return { headers: { 'Set-Cookie': sessionCookie() }, body: { next: '/' } };
        }
        if (op === 'webRefresh') {
            if (!session || picker) {
                return { status: 401, headers: { 'Set-Cookie': sessionCookie() }, body: { code: 'unauthorized' } };
            }
            const next = nonce();
            browsers.delete(id);
            const expiresAt = now() + ttl;
            browsers.set(next, { ...session, expires: expiresAt });
            return { headers: { 'Set-Cookie': sessionCookie(next, persistentSession) }, body: { expiresAt } };
        }
        if (!session || session.expires <= now()) return { body: { signedIn: false } };
        return { body: { signedIn: true, account: who(session.account), expiresAt: session.expires } };
    }

    return {
        select(name) { selected = thirdStudio && name === 'casey' ? { account: guest } : find(name); },
        roster(mode) {
            if (!group) throw new Error('No populated fixture');
            group.change(mode);
            // Removing access invalidates existing capabilities irreversibly.
            // Rejoining the directory must not revive an old grant.
            for (const table of [access, refresh, browsers]) {
                for (const [key, session] of table) {
                    if (session.server && !group.eligible(session.server)) table.delete(key);
                }
            }
        },
        member(name) {
            const { account, server } = find(name);
            return { accountId: account.accountId, serverId: server.serverId, userId: server.userId };
        },
        avatar(name, mode) {
            find(name);
            if (!avatars || !['missing', 'replacement', 'error', 'original'].includes(mode)) throw new Error('Invalid avatar control');
            pictures.set(name, mode);
        },
        servers(mode) {
            if (!['ready', 'empty', 'ineligible', 'mixed', 'studioOnly'].includes(mode)) throw new Error('Invalid listing');
            listing = mode;
        },
        authorize(mode) {
            if (!['allow', 'deny', 'cancel', 'expired', 'mismatch', 'duplicate', 'duplicateCode',
                'wrongHost', 'wrongPath', 'fragment'].includes(mode)) throw new Error('Invalid outcome');
            outcome = mode;
        },
        expire(mode = 'all') {
            if (!['all', 'access', 'server'].includes(mode)) throw new Error('Invalid expiration');
            for (const [id, session] of access) if (mode !== 'server' || session.server) access.delete(id);
            for (const session of browsers.values()) session.expires = now() - 1;
            if (mode === 'all') {
                refresh.clear();
                browsers.clear();
                codes.clear();
                identities.clear();
                handoffs.clear();
            }
        },
        respond(op, url, headers, body) {
            if (url.pathname.startsWith('/auth/')) return hosted(op, url, headers);
            return native(op, url, headers, body);
        },
        scope(path, headers) {
            const nativeHost = path.match(/^\/s\/([a-z][a-z0-9-]*)\/v0\//)?.[1];
            const session = nativeHost ? bearer(headers) : browsers.get(cookie(headers));
            if (!session?.server || session.expires <= now()) return;
            if (nativeHost ? slug(session.server) !== nativeHost : !path.startsWith('/v0/') || headers.authorization) return;
            const { serverId, userId } = session.server;
            return { accountId: session.account.accountId, serverId, userId };
        },
    };
}
