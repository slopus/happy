// Run from run.sh --avatars during a reserved loopback test window.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';

const {chromium} = createRequire(import.meta.url)('playwright');
const root = new URL('../../../platform/web/', import.meta.url);
const fixture = readFileSync(join(process.env.TMPDIR, 'avatar.png'));
const imagePath = '/v0/node/avatar?size=64&theme=';
const accountPath = '/v1/servers/11111111-1111-4111-8111-111111111111/image?v=' + 'a'.repeat(64);
let redirects = 0, leaked = 0, browserImages = 0, nativeImages = 0, external = 0;
const browserRedirect = Promise.withResolvers();
const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'");
    if (req.method !== 'GET' || `http://${req.headers.host}` !== origin) return res.writeHead(400).end();
    if (req.url === '/') {
        return res.writeHead(200, {'Content-Type':'text/html', 'Set-Cookie':'avatar_test=yes; HttpOnly; SameSite=Strict; Path=/'}).end('<canvas width="108" height="108"></canvas>');
    }
    if (['/io.mjs', '/local.mjs', '/local-worker.mjs', '/avatar.mjs', '/avatar-worker.mjs'].includes(req.url)) {
        return res.writeHead(200, {'Content-Type':'text/javascript'}).end(readFileSync(new URL(req.url.slice(1), root)));
    }
    if (req.url === '/forbidden') { leaked++; return res.writeHead(403).end(); }
    const node = req.url.startsWith('/s/studio' + imagePath);
    const directory = req.url === accountPath;
    const web = req.url.startsWith(imagePath);
    const tokenOK = !req.headers.cookie && req.headers.authorization === 'Bearer fixture';
    const cookieOK = req.headers.cookie === 'avatar_test=yes' && !req.headers.authorization;
    if (!(web && cookieOK || (node || directory) && tokenOK)) return res.writeHead(403).end();
    if (req.url.endsWith('theme=dark')) {
        redirects++;
        if (web) browserRedirect.resolve();
        return res.writeHead(307, {Location:'/forbidden'}).end();
    }
    if (web) browserImages++;
    else nativeImages++;
    res.writeHead(200, {'Content-Type':'image/png'}).end(fixture);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
    const native = spawn(join(process.env.TMPDIR, 'avatar'), ['loopback'], {
        env: {...process.env, HAPPY_BLOOD_QA_ORIGIN: origin}, stdio: 'inherit',
    });
    assert.equal((await once(native, 'exit'))[0], 0);
    assert.ok(nativeImages >= 2 && nativeImages <= 3);
    assert.equal(redirects, 1);
    assert.equal(leaked, 0);
    browser = await chromium.launch({headless: true, executablePath: process.env.PW_PREINSTALLED, args: [
        '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-default-apps',
        '--disable-breakpad', '--disable-component-update', '--disable-domain-reliability', '--disable-client-side-phishing-detection',
    ]});
    const context = await browser.newContext({acceptDownloads: false, serviceWorkers: 'block'});
    await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external++;
        return route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', socket => { external++; socket.close(); });
    const page = await context.newPage();
    await page.goto(origin);
    const status = await page.evaluate(async () => {
        const {createIO} = await import('./io.mjs');
        const ctx = document.querySelector('canvas').getContext('2d');
        const memory = new WebAssembly.Memory({initial: 1});
        let count = 0, resolve;
        const ready = new Promise(r => { resolve = r; });
        const io = createIO({memory: () => memory, context: () => ctx, invalidate: () => { count++; if (count === 2) resolve(); }});
        localStorage.setItem('engineering.happy.desktop.blood.signal.session', 'a'.repeat(32));
        new Uint8Array(memory.buffer).fill(97, 0, 32);
        if (!io.hb_bind_signal(0, 32)) throw Error('Synthetic session binding failed');
        const prepare = (theme, token = 0) => {
            const data = new TextEncoder().encode(location.origin + `/v0/node/avatar?size=64&theme=${theme}`);
            new Uint8Array(memory.buffer).set(data, 0);
            return io.hb_avatar_prepare(0, data.length, 0, token);
        };
        if (prepare('light', 1) !== 0) throw Error('unexpected web authorization');
        const canceled = prepare('light');
        io.hb_avatar_release(canceled);
        const request = prepare('light');
        const rejected = prepare('dark');
        if (!request || !rejected || io.hb_avatar(request, 0, 0, 108, 28)) throw Error('missing initial fallback');
        await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(Error('avatar timeout')), 5000))]);
        if (!io.hb_avatar(request, 0, 0, 108, 28)) throw Error('missing prepared image');
        const sample = (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
        const corner = sample(0, 0), inner = sample(10, 54);
        io.hb_avatar_release(request);
        const fallback = io.hb_avatar(request, 0, 0, 108, 28) === 0 && io.hb_avatar(rejected, 0, 0, 108, 28) === 0;
        window.releaseRejected = () => io.hb_avatar_release(rejected);
        return {count, corner, inner, fallback};
    });
    const timeout = setTimeout(() => browserRedirect.reject(Error('Missing avatar redirect')), 5000);
    await browserRedirect.promise;
    clearTimeout(timeout);
    await page.evaluate(() => window.releaseRejected());
    assert.equal(status.count, 2);
    assert.equal(status.corner[3], 0);
    assert.ok(status.inner[1] > 240 && status.inner[0] < 15 && status.inner[3] === 255);
    assert.ok(status.fallback);
    assert.equal(browserImages, 1);
    assert.equal(redirects, 2);
    assert.equal(leaked + external, 0);
    console.log(JSON.stringify({chromium: browser.version(), browserImages, nativeImages, redirects, leaked, external, status}));
} finally {
    await browser?.close();
    server.close();
    server.closeAllConnections();
}
