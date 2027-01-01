import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createIO} from '../../../platform/web/io.mjs';

const frames = Array.from({length: 10000}, (_, i) => `id: ${i}\r\ndata: café\r\n\r\n`).join('');
let followed = 0;
const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    switch (req.url) {
        case '/ok':
            assert.equal(req.headers['x-happy-image-refs'], '1');
            assert.ok(!req.headers.authorization || req.headers.authorization === 'Bearer fixture');
            res.setHeader('Set-Cookie', 'probe=1; HttpOnly; Path=/');
            return res.end('café');
        case '/delay': return setTimeout(() => res.end('late'), 100);
        case '/unauthorized': return res.writeHead(401).end('{}');
        case '/malformed': return res.end(Buffer.from([0xff, 0xfe]));
        case '/body-limit':
            return res.writeHead(200, {'Content-Encoding': 'gzip'}).end(gzipSync(Buffer.alloc(16 * 1024 * 1024 + 1, 65)));
        case '/frame-limit':
            return res.writeHead(200, {'Content-Type': 'text/event-stream'}).end('data: ' + 'x'.repeat(2 * 1024 * 1024) + '\n\n');
        case '/cancel':
            return res.writeHead(200, {'Content-Type': 'text/event-stream'}).end('data: first\n\ndata: second\n\n');
        case '/idp/token':
            assert.equal(req.method, 'POST');
            assert.equal(req.headers['content-type'], 'application/x-www-form-urlencoded');
            assert.ok(!req.headers.cookie && body === 'x=y');
            return res.writeHead(201).end();
        case '/delete':
            assert.equal(req.method, 'DELETE');
            return res.writeHead(204).end();
        case '/redirect': return res.writeHead(307, {Location: '/forbidden'}).end();
        case '/forbidden': followed++; return res.writeHead(403).end();
        case '/qa/authorize':
            assert.equal(req.method, 'POST');
            assert.ok(JSON.parse(body).callback === 'happy://oauth/callback');
            return res.writeHead(200, {'Content-Type': 'text/plain'}).end('happy://oauth/callback?state=fixture');
        case '/s/studio/v0/events':
        case '/v0/events':
            assert.equal(req.headers.accept, 'text/event-stream');
            assert.equal(req.headers['x-happy-image-refs'], '1');
            res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
            res.write(': keepalive\r');
            res.write('\n\r');
            return res.end('\n' + frames);
        default: return res.writeHead(404).end();
    }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;

async function web() {
    let navigated, writes = 0;
    const storage = new Map();
    globalThis.location = {origin, assign(url) { navigated = url; }};
    Object.defineProperty(globalThis, 'localStorage', {value: {
        getItem: key => storage.get(key) ?? null,
        setItem(key, value) { writes++; storage.set(key, value); },
        removeItem: key => storage.delete(key),
    }});
    const memory = new WebAssembly.Memory({initial: 2});
    const data = new Uint8Array(memory.buffer);
    let pos = 500, receive;
    function input(value) {
        const p = pos;
        const bytes = new TextEncoder().encode(value);
        data.set(bytes, p);
        pos += bytes.length;
        return [p, bytes.length];
    }
    const io = createIO({memory: () => memory, receive: (...args) => receive(...args)});
    storage.set('engineering.happy.desktop.blood.signal.session', 'a'.repeat(32));
    if (!io.hb_bind_signal(...input('a'.repeat(32)))) throw Error('Synthetic session binding failed');
    const request = (mode, path, method = 'GET', body = '', token = '') =>
        io.hb_request(mode, ...input(method), ...input(path), ...input(token), ...input(body));
    function next(start, kind, expected, check) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Missing host event')), 12000);
            const id = start();
            assert.ok(id);
            receive = (k, i, status, text) => {
                try {
                    assert.equal(i, id);
                    assert.equal(k, kind);
                    if (check && check(status, text)) return;
                    assert.equal(status, expected);
                    clearTimeout(timer);
                    resolve(text);
                } catch (e) { clearTimeout(timer); reject(e); }
            };
        });
    }
    assert.ok(io.hb_random(0, 32));
    assert.ok(io.hb_random(32, 32));
    assert.notDeepEqual(data.slice(0, 32), data.slice(32, 64));
    assert.equal(io.hb_origin(0, 0), origin.length);
    io.hb_origin(0, 100);
    assert.equal(new TextDecoder().decode(data.slice(0, origin.length)), origin);
    assert.equal(io.hb_navigate(...input('https://example.invalid/')), 0);
    assert.ok(io.hb_navigate(...input('/auth/login')));
    assert.equal(navigated, `${origin}/auth/login`);
    location.origin = 'https://happybases.com';
    assert.ok(io.hb_navigate(...input('https://studio.happybases.com/')));
    for (const dest of ['https://s.happybases.com/', 'https://a.test.happybases.com/',
        'https://studio.happybases.com/?x', 'https://studio.happybases.com/#', 'https://studio.happybases.com:443/']) {
        assert.equal(io.hb_navigate(...input(dest)), 0);
    }
    location.origin = origin;
    assert.equal(io.hb_store(1, ...input('key'), ...input('private')), 0);
    for (let i = 0; i < 2; i++) assert.ok(io.hb_store(0, ...input('key'), ...input('café')));
    assert.equal(writes, 0);
    assert.equal(io.hb_flush_preferences(), 1);
    assert.equal(writes, 1);
    assert.equal(io.hb_load(0, ...input('key'), 0, 0), 5);
    assert.ok(io.hb_remove(0, ...input('key')));
    assert.equal(io.hb_load(0, ...input('key'), 0, 0), 0);
    assert.equal(request(0, 'https://example.invalid/'), 0);
    assert.equal(request(0, '/ok', 'GET', '', 'fixture'), 0);
    io.hb_cancel(request(0, '/delay'));
    assert.equal(await next(() => io.hb_digest(...input('abc')), 14, 1), 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0');
    assert.equal(await next(() => request(8, '/ok'), 9, 200), 'café');
    await next(() => request(1, '/idp/token', 'POST', 'x=y'), 9, 201);
    await next(() => request(0, '/delete', 'DELETE'), 9, 204);
    await next(() => request(0, '/redirect', 'POST', '{}'), 9, 0);
    await next(() => request(0, '/malformed'), 9, 0);
    await next(() => request(0, '/body-limit'), 9, 0);
    await next(() => request(2, '/unauthorized'), 13, 401);
    let cancelId;
    const first = await next(() => (cancelId = request(2, '/cancel')), 13, 1, status => {
        if (status === 1) io.hb_cancel(cancelId);
        return status === 200;
    });
    assert.equal(first, 'data: first');
    await next(() => request(2, '/frame-limit'), 13, 0, status => status === 200);
    let count = 0, opened = 0, heartbeat = 0;
    const start = performance.now();
    await next(() => request(10, '/v0/events'), 13, 0, (status, value) => {
        if (status === 200) opened++;
        else if (status === 2) heartbeat++;
        else if (status === 1) assert.equal(value, `id: ${count++}\ndata: café`);
        else return false;
        return true;
    });
    assert.deepEqual([opened, heartbeat, count], [1, 1, 10000]);
    console.log(`Web module passed in Node, ${count} events in ${Math.round(performance.now() - start)} ms`);
}

try {
    if (process.platform === 'darwin') {
        const child = spawn(join(process.env.TMPDIR, 'mac-1'), [], {
            stdio: 'inherit', env: {...process.env, HAPPY_BLOOD_QA_ORIGIN: origin},
        });
        assert.equal((await once(child, 'exit'))[0], 0);
    }
    await web();
    assert.equal(followed, 0);
    console.log(`Redirect target received no requests. Stream payload ${Buffer.byteLength(frames)} bytes per target.`);
} finally {
    server.close();
    server.closeAllConnections();
}
