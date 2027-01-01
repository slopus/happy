import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer } from 'node:http';
import { createSessions } from './sessions.mjs';

// Keep the request vocabulary closed. Metrics never contain query strings,
// request bodies, callback values, credentials or unbounded labels.
const routes = new Map([
    ['POST /qa/authorize', 'authorize'],
    ['POST /idp/token', 'identity'],
    ['POST /v1/session', 'session'],
    ['GET /v1/servers', 'servers'],
    ['POST /token', 'refresh'],
    ['POST /revoke', 'revoke'],
    ['GET /auth/login', 'login'],
    ['GET /auth/handoff', 'handoff'],
    ['GET /auth/session', 'webSession'],
    ['POST /auth/refresh', 'webRefresh'],
    ['POST /auth/logout', 'logout'],
]);

function routeOf(req, path) {
    if (req.method === 'GET' && /^\/v1\/servers\/[^/]+\/image$/.test(path)) return 'image';
    if (req.method === 'POST' && /^\/v1\/servers\/[^/]+\/token$/.test(path)) return 'grant';
    if (path.startsWith('/s/') || path.startsWith('/v0/')) return 'workspace';
    return routes.get(`${req.method} ${path}`);
}

async function readBody(req) {
    const parts = [];
    let bytes = 0;
    for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 16384) throw new RangeError();
        parts.push(chunk);
    }
    if (!bytes) return { bytes, body: {} };
    const text = Buffer.concat(parts).toString();
    const type = req.headers['content-type']?.split(';')[0];
    if (type === 'application/json') return { bytes, body: JSON.parse(text) };
    if (type === 'application/x-www-form-urlencoded') {
        const form = new URLSearchParams(text);
        if (form.size === new Set(form.keys()).size) return { bytes, body: Object.fromEntries(form) };
    }
    throw new TypeError();
}

// Holds block only the next matching response and release on shutdown, even
// when the app has canceled the request and disconnected in the meantime.
function barrier() {
    const arrived = Promise.withResolvers();
    const released = Promise.withResolvers();
    return {
        reached: arrived.promise,
        release: released.resolve,
        wait() {
            arrived.resolve();
            return released.promise;
        },
    };
}

export async function startCloud({ workspace, serve, picker = false, webServer, scale, rail,
    sharedStudio = false, persistentSession = false, delayMs = 0, avatars = false, localhostPicker = false, pickerOrigin = '' } = {}) {
    if (localhostPicker && !picker) throw new Error('Use localhost only for the isolated picker');
    if (pickerOrigin && (picker || !/^http:\/\/localhost:[1-9][0-9]{0,4}$/.test(pickerOrigin) ||
        Number(pickerOrigin.split(':').at(-1)) > 65535)) throw new Error('Invalid picker origin');
    if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 30000) throw new Error('Invalid delay');
    const latencies = [];
    const stop = new AbortController();
    const sessions = createSessions({ picker, webServer, sharedStudio, avatars, scale, rail, persistentSession });
    const metrics = {};
    const holds = new Map();
    const pending = new Set();
    const failures = new Map();
    const operations = new Set([...routes.values(), 'grant', 'image']);
    let origin, paused;

    async function dispatch(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', localhostPicker ? 'origin' : 'no-referrer');
        // Different cookie hosts are required for this navigation. Only the
        // initial root document may come from the selected, local picker.
        const arrival = pickerOrigin && req.method === 'GET' && req.url === '/' &&
            req.headers.referer === `${pickerOrigin}/` && req.headers['sec-fetch-mode'] === 'navigate' &&
            req.headers['sec-fetch-dest'] === 'document';
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const reject = (status) => res.writeHead(status).end();
        if (`http://${req.headers.host}` !== origin ||
            (req.headers.origin !== undefined && req.headers.origin !== origin) ||
            (req.headers['sec-fetch-site'] === 'cross-site' && !arrival)) return reject(403);
        if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) return reject(400);
        const url = new URL(req.url, origin);
        if (url.origin !== origin || url.pathname !== req.url.split('?')[0]) return reject(400);
        if (req.method === 'OPTIONS') return reject(204);
        if (url.pathname.startsWith('/v0/') || url.pathname.startsWith('/auth/')) {
            if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== origin) return reject(403);
        }
        const op = routeOf(req, url.pathname);
        if (!op) {
            if (/^\/(auth|qa|idp|v1|token|revoke)(\/|$)/.test(url.pathname)) return reject(404);
            if (serve && ['GET', 'HEAD'].includes(req.method)) return serve(req, res);
            return reject(404);
        }
        // Record only bounded operation names, no URLs or response bodies.
        const timing = { op, startedMs: performance.now() };
        if (latencies.length < 4096) latencies.push(timing);
        res.once('close', () => {
            timing.doneMs = performance.now();
            timing.status = res.writableFinished ? res.statusCode : 0;
        });
        if (delayMs) {
            try { await wait(delayMs, undefined, { signal: stop.signal }); }
            catch (error) { if (stop.signal.aborted) return; throw error; }
            if (res.destroyed) return;
        }
        timing.dispatchedMs = performance.now();
        if (op === 'workspace') {
            const scope = sessions.scope(url.pathname, req.headers);
            if (!scope) return reject(401);
            if (!workspace) return reject(404);
            req.url = req.url.replace(/^\/s\/[^/]+\//, '/');
            delete req.headers.authorization;
            delete req.headers.cookie;
            return workspace(req, res, scope);
        }

        const entry = metrics[op] ??= { calls: 0, requestBytes: 0, responseBytes: 0, statuses: {} };
        entry.calls++;
        const { bytes, body } = await readBody(req);
        const type = req.headers['content-type']?.split(';')[0];
        if (['identity', 'refresh', 'revoke'].includes(op) && type !== 'application/x-www-form-urlencoded') return reject(415);
        if (['authorize', 'session'].includes(op) && type !== 'application/json') return reject(415);
        entry.requestBytes += bytes;
        const failure = failures.get(op);
        failures.delete(op);
        const reply = failure ? { status: failure, body: { error: 'unavailable' } }
            : sessions.respond(op, url, req.headers, body);
        timing.readyMs = performance.now();
        const hold = holds.get(op);
        if (hold) {
            holds.delete(op);
            await hold.wait();
            pending.delete(hold);
        }
        if (paused) await paused.wait();
        if (res.destroyed) return;
        const { status = 200, headers = {} } = reply;
        const text = typeof reply.body === 'string';
        const data = text || Buffer.isBuffer(reply.body) ? reply.body : JSON.stringify(reply.body) ?? '';
        entry.responseBytes += Buffer.byteLength(data);
        entry.statuses[status] = (entry.statuses[status] ?? 0) + 1;
        timing.sentMs = performance.now();
        res.writeHead(status, { 'Content-Type': text ? 'text/plain' : 'application/json', ...headers });
        res.end(data);
    }

    const server = createServer((req, res) => {
        dispatch(req, res).catch((error) => {
            if (res.headersSent) return res.destroy();
            const invalid = error instanceof RangeError || error instanceof SyntaxError || error instanceof TypeError;
            res.writeHead(invalid ? 400 : 500).end();
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://${localhostPicker ? 'localhost' : '127.0.0.1'}:${server.address().port}`;
    return {
        origin, select: sessions.select, member: sessions.member, authorize: sessions.authorize,
        expire: sessions.expire, servers: sessions.servers, roster: sessions.roster,
        stats: () => structuredClone(metrics),
        timings: () => structuredClone(latencies),
        avatar: sessions.avatar,
        failNext(op, status = 503) {
            if (!operations.has(op) || !(status >= 400 && status < 600)) throw new Error('Invalid failure');
            failures.set(op, status);
        },
        holdAll() {
            if (paused) throw new Error('Already holding Cloud responses');
            const gate = paused = barrier();
            return {
                reached: gate.reached,
                release() {
                    if (paused === gate) paused = undefined;
                    gate.release();
                },
            };
        },
        hold(op) {
            if (!operations.has(op) || holds.has(op)) throw new Error('Invalid hold');
            const hold = barrier();
            holds.set(op, hold);
            pending.add(hold);
            return hold;
        },
        async close() {
            stop.abort();
            paused?.release();
            for (const hold of pending) hold.release();
            if (!server.listening) return;
            const closed = once(server, 'close');
            server.close();
            server.closeAllConnections();
            await closed;
        },
    };
}
