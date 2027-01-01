// Run with the project Cloud fixture path as the first argument and Playwright on
// NODE_PATH. This exercises the actual browser imports with synthetic Wasm memory.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const {chromium} = createRequire(import.meta.url)('playwright');
const {startCloud} = await import(pathToFileURL(resolve(process.argv[2])));
const host = readFileSync(new URL('../../../platform/web/io.mjs', import.meta.url));
const adapter = readFileSync(new URL('./qa.mjs', import.meta.url));
const avatar = readFileSync(new URL('../../../platform/web/avatar.mjs', import.meta.url));
const worker = readFileSync(new URL('../../../platform/web/avatar-worker.mjs', import.meta.url));
const frames = Array.from({length: 10000}, (_, i) => `data: ${i}\n\n`).join('');
let unexpected = 0;
const cloud = await startCloud({
    serve(req, res) {
        if (req.url === '/') return res.writeHead(200, {'Content-Type': 'text/html'}).end('<title>Private I/O check</title>');
        if (req.url === '/local.mjs' || req.url === '/local-worker.mjs') {
            return res.writeHead(200, {'Content-Type':'text/javascript'}).end(readFileSync(new URL('../../../platform/web' + req.url, import.meta.url)));
        }
        if (req.url === '/avatar.mjs' || req.url === '/avatar-worker.mjs') {
            return res.writeHead(200, {'Content-Type': 'text/javascript'}).end(req.url === '/avatar.mjs' ? avatar : worker);
        }
        if (req.url === '/io.mjs' || req.url === '/io-base.mjs') {
            return res.writeHead(200, {'Content-Type': 'text/javascript'}).end(req.url === '/io.mjs' ? adapter : host);
        }
        return res.writeHead(404).end();
    },
    workspace(req, res) {
        if (req.url === '/v0/events' && req.headers['x-happy-image-refs'] === '1') {
            return res.writeHead(200, {'Content-Type': 'text/event-stream'}).end(frames);
        }
        return res.writeHead(404).end();
    },
});
let browser;
try {
    browser = await chromium.launch({headless: true, executablePath: process.env.PW_PREINSTALLED, args: [
        '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-default-apps',
        '--disable-breakpad', '--disable-component-update', '--disable-domain-reliability', '--disable-client-side-phishing-detection',
    ]});
    const context = await browser.newContext({acceptDownloads: false, serviceWorkers: 'block'});
    await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === cloud.origin) return route.continue();
        unexpected++;
        return route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', socket => { unexpected++; socket.close(); });
    const page = await context.newPage();
    await page.goto(cloud.origin);
    async function install(qa) {
        return page.evaluate(async useQA => {
            const {createIO} = await import(useQA ? '/io.mjs' : '/io-base.mjs');
            const memory = new WebAssembly.Memory({initial: 1});
            const buffer = new Uint8Array(memory.buffer);
            let next = 512, progress;
            function input(value) {
                const data = new TextEncoder().encode(value);
                const p = next;
                next += data.length;
                buffer.set(data, p);
                return [p, data.length];
            }
            const io = createIO({memory: () => memory, receive: (...args) => progress(...args)});
            localStorage.setItem('engineering.happy.desktop.blood.signal.session', 'a'.repeat(32));
            if (!io.hb_bind_signal(...input('a'.repeat(32)))) throw Error('Synthetic session binding failed');
            const origin = new TextDecoder().decode(buffer.subarray(0, io.hb_origin(0, 512)));
            const url = (path) => input(origin + path);
            window.login = () => io.hb_navigate(...url('/auth/login?provider=google&return=%2F&prompt=login'));
            window.request = (path, method = 'GET', stream = false) => new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(Error('Event timeout')), 10000);
                const start = performance.now();
                const id = io.hb_request(stream ? 10 : 0, ...input(method), ...url(path), 0, 0, 0, 0);
                let count = 0, opens = 0, frames = 0, finished = false;
                let last = start, gaps = 0, waitMs = 0;
                function frame() { frames++; if (!finished) requestAnimationFrame(frame); }
                if (stream) requestAnimationFrame(frame);
                progress = (kind, eventId, status, value) => {
                    if (eventId !== id || kind !== (stream ? 13 : 9)) return reject(Error('Event misrouted'));
                    if (stream && status === 200) { opens++; return; }
                    if (stream && status === 1) {
                        const now = performance.now();
                        if (count && now - last >= 1) { gaps++; waitMs += now - last; }
                        last = now;
                        if (value !== `data: ${count++}`) reject(Error('Out-of-order frame'));
                        return;
                    }
                    clearTimeout(timer);
                    finished = true;
                    const signedIn = path === '/auth/session' && status === 200 && JSON.parse(value).signedIn;
                    resolve({status, signedIn, count, opens, frames, gaps, waitMs: Math.round(waitMs), ms: Math.round(performance.now() - start)});
                };
            });
            return {
                identity: origin === (useQA ? 'https://studio.happybases.com' : location.origin),
                blocked: !io.hb_navigate(...input('https://example.invalid/')) &&
                    !io.hb_request(0, ...input('GET'), ...input('https://example.invalid/'), 0, 0, 0, 0),
                private: !document.cookie && !localStorage.length && !sessionStorage.length,
            };
        }, qa);
    }
    const expected = {identity: true, blocked: true, private: true};
    assert.deepEqual(await install(false), expected);
    assert.equal((await page.evaluate(() => window.request('/auth/session'))).signedIn, false);
    assert.deepEqual(await install(true), expected);
    await Promise.all([page.waitForEvent('load'), page.evaluate(() => window.login())]);
    assert.deepEqual(await install(true), expected);
    assert.equal((await page.evaluate(() => window.request('/auth/session'))).signedIn, true);
    assert.equal((await page.evaluate(() => window.request('/auth/refresh', 'POST'))).status, 200);
    const streams = [];
    for (let run = 0; run < (Number(process.env.HB_REPEAT) || 1); run++) {
        const stream = await page.evaluate(() => window.request('/v0/events', 'GET', true));
        assert.equal(stream.opens, 1);
        assert.equal(stream.count, 10000);
        assert.equal(stream.status, 0);
        streams.push(stream);
    }
    await page.reload();
    assert.deepEqual(await install(false), expected);
    assert.equal((await page.evaluate(() => window.request('/auth/session'))).signedIn, true);
    assert.equal((await page.evaluate(() => window.request('/auth/logout', 'POST'))).status, 200);
    assert.equal((await page.evaluate(() => window.request('/auth/session'))).signedIn, false);
    assert.equal(unexpected, 0);
    console.log(JSON.stringify({browser: browser.version(), streams, externalRequests: unexpected, stats: cloud.stats()}));
    await context.close();
} finally {
    await browser?.close();
    await cloud.close();
}
