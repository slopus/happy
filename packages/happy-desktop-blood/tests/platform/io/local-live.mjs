// Run only during an approved loopback window, using the shared browser dependency.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync, existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';

const {chromium} = createRequire(import.meta.url)('playwright');
const root = new URL('../../../platform/web/', import.meta.url);
const png = join(process.env.TMPDIR, 'avatar.png');
const fixture = existsSync(png) ? readFileSync(png) : (() => {
    const {PNG} = createRequire(import.meta.url)('pngjs');
    const image = new PNG({width:160, height:80});
    for (let i = 0; i < image.data.length; i += 4) {
        image.data[i + 1] = 255;
        image.data[i + 3] = 255;
    }
    return PNG.sync.write(image);
})();
const path = '/v0/node/avatar?size=64&theme=light';
const previewOnly = process.argv.includes('--previews');
const hold = [Promise.withResolvers(), Promise.withResolvers()];
let images = 0, external = 0, blocked = 0;
const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'");
    if (req.method !== 'GET' || `http://${req.headers.host}` !== origin) return res.writeHead(400).end();
    if (previewOnly) {
        for (const [i, id] of ['u1', 'ext_a1'].entries()) {
            if (req.url === `/qa/release/${i}`) { hold[i].resolve(); return res.writeHead(204).end(); }
            if (req.url === `/v0/users/${id}/photo` && !req.headers.authorization) {
                images++;
                return hold[i].promise.then(() => i ? res.writeHead(404).end() : res.writeHead(200, {'Content-Type':'image/png'}).end(fixture));
            }
        }
    }
    if (req.url === '/v0/guard') blocked++;
    const file = req.url.split('?')[0];
    if (file === '/') return res.writeHead(200, {'Content-Type':'text/html'}).end('<canvas width="108" height="108"></canvas>');
    if (['/io.mjs','/local.mjs','/local-worker.mjs','/avatar.mjs','/avatar-worker.mjs','/local-qa-worker.mjs'].includes(file)) {
        const base = file === '/local-qa-worker.mjs' ? import.meta.url : root;
        return res.writeHead(200, {'Content-Type':'text/javascript'}).end(readFileSync(new URL(file.slice(1), base)));
    }
    if (req.url === path && !req.headers.authorization) {
        images++;
        return res.writeHead(200, {'Content-Type':'image/png'}).end(fixture);
    }
    res.writeHead(404).end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const dir = join(process.env.TMPDIR, 'browser-profile');
let context;
async function phase(action) {
    context = await chromium.launchPersistentContext(dir, {headless:true, executablePath:process.env.PW_PREINSTALLED,
        acceptDownloads:false, serviceWorkers:'block', args:[
            '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-default-apps',
            '--disable-breakpad', '--disable-component-update', '--disable-domain-reliability', '--disable-client-side-phishing-detection',
        ]});
    await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        external++;
        return route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', socket => { external++; socket.close(); });
    const page = context.pages()[0];
    await page.goto(origin);
    const evidence = await page.evaluate(async ({action, path}) => {
        const {createIO} = await import('./io.mjs');
        const {readPicture, finishPicture} = await import('./local-worker.mjs');
        const check = (condition, label) => { if (!condition) throw Error(label); };
        const memory = new WebAssembly.Memory({initial:32});
        const data = new Uint8Array(memory.buffer), encoder = new TextEncoder(), jobs = new Map();
        const ctx = document.querySelector('canvas').getContext('2d');
        let pictureReady, metrics, offset = 0;
        const input = text => {
            const bytes = encoder.encode(text), p = offset;
            data.set(bytes, p);
            offset += bytes.length;
            return [p, bytes.length];
        };
        let changes = 0;
        const options = {memory:() => memory, context:() => ctx, invalidate:() => pictureReady?.(),
            receive(kind, id, status, text) {
                if (kind === 16 && text === 'signal.session') { changes++; return; }
                const job = jobs.get(id);
                check(kind === 18 && job, 'unexpected callback');
                if (status === 4) job.rows.push(text);
                else { jobs.delete(id); job.resolve({status, text, rows:job.rows}); }
            },
        };
        if (action !== 'seed') options.storageWorker = () => {
            const worker = new Worker('./local-qa-worker.mjs?fail=' + Number(action === 'fault'), {type:'module'});
            worker.addEventListener('message', ({data}) => { if (data.metrics) metrics = data.metrics; });
            return worker;
        };
        const io = createIO(options);
        localStorage.setItem('engineering.happy.desktop.blood.signal.session', 'a'.repeat(32));
        check(io.hb_bind_signal(...input((['seed', 'previews'].includes(action) ? '' : 'local:') + 'a'.repeat(32))), 'synthetic session binding');
        if (action === 'previews') {
            const states = [];
            const hash = 'nvgJPJpwd3eAh4d3d4eAcAj4eA==';
            for (const [i, id] of ['u1', 'ext_a1'].entries()) {
                const path = `/v0/users/${id}/photo`;
                const identity = ['A', 'workspace', path, 'revision'];
                const handle = io.hb_avatar_prepare_scoped(...input(path), ...input(''), ...input('A'),
                    ...input('workspace'), ...input('revision'), 0);
                check(handle && io.hb_avatar_state(handle) === 1, 'pending photo');
                const visible = () => {
                    ctx.clearRect(0, 0, 108, 108);
                    return io.hb_avatar(handle, 0, 0, 108, 28);
                };
                const deadline = new Promise((_, reject) => setTimeout(() => reject(Error('preview timeout')), 4500));
                const waiting = Promise.withResolvers();
                pictureReady = waiting.resolve;
                check(!visible() && io.hb_avatar_thumb(handle, ...input(hash)), 'cannot set preview');
                await Promise.race([waiting.promise, deadline]);
                check(io.hb_avatar_state(handle) === 1 && visible(), 'missing loading preview');
                const preview = [...ctx.getImageData(54, 54, 1, 1).data];
                check(preview[3] === 255 && preview[1] < 240 && ctx.getImageData(0, 0, 1, 1).data[3] === 0, 'preview pixels');
                check(!(await readPicture(identity)).picture, 'preview persisted');
                const done = Promise.withResolvers();
                pictureReady = done.resolve;
                await fetch(`/qa/release/${i}`);
                await Promise.race([done.promise, deadline]);
                const state = io.hb_avatar_state(handle), painted = visible();
                const pixel = [...ctx.getImageData(54, 54, 1, 1).data];
                const stored = !!(await readPicture(identity)).picture;
                if (!i) check(state === 2 && painted && stored && pixel[1] > 240, 'confirmed photo missing');
                else check(state === 0 && !painted && !stored && pixel[3] === 0, 'failed preview visible');
                states.push({state, painted, stored, preview, pixel});
                io.hb_avatar_release(handle);
                check(!io.hb_avatar_state(handle) && !visible(), 'released photo remained');
            }
            return {phase:action, states};
        }
        const submit = (op, a, s, k = '', v = '') => {
            offset = 0;
            const id = io.hb_local(op, ...input(a), ...input(s), ...input(k), ...input(v));
            if (!id) return null;
            const pending = Promise.withResolvers();
            jobs.set(id, {...pending, rows:[]});
            return {id, result:pending.promise};
        };
        async function verify(request, status) {
            check(request, 'request rejected');
            const row = await Promise.race([request.result, new Promise((_, reject) => setTimeout(() => reject(Error('storage timeout')), 4000))]);
            check(row.status === status, `unexpected ${row.status}, expected ${status}`);
            return row;
        }
        const account = 'A', scope = 'studio', key = [account, scope, path, 'r1'];
        const batch = JSON.stringify(Array.from({length:9}, (_, i) => ({key:`k${8-i}`, value:`v${8-i}\ntext`, remove:false})));
        const edit = JSON.stringify([{key:'k0', value:'X', remove:false}, {key:'k1', value:'', remove:true}]);
        const picture = async onlyLocal => {
            offset = 0;
            const ready = Promise.withResolvers();
            pictureReady = ready.resolve;
            const id = io.hb_avatar_prepare_scoped(...input(path), ...input(''), ...input(account), ...input(scope), ...input('r1'), onlyLocal);
            check(id, 'picture rejected');
            await Promise.race([ready.promise, new Promise((_, reject) => setTimeout(() => reject(Error('picture timeout')), 5000))]);
            check(io.hb_avatar(id, 0, 0, 108, 28) && ctx.getImageData(54,54,1,1).data[1] > 240, 'picture not painted');
            return id;
        };
        if (action === 'seed') {
            const empty = await verify(submit(3, account, scope), 2);
            check(empty.text === '0', 'initial generation');
            await verify(submit(1, '', 'auth', 'profile', 'fixture'), 1);
            await verify(submit(4, account, scope, '0', batch), 1);
            const handle = await picture(0);
            offset = 0;
            const guard = io.hb_request(0, ...input('GET'), ...input('/v0/guard'), 0, 0, 0, 0);
            check(guard, 'guard request rejected before dispatch');
            localStorage.setItem('engineering.happy.desktop.blood.signal.session', 'b'.repeat(32));
            await new Promise(resolve => setTimeout(resolve, 10));
            check(changes === 1 && !io.hb_avatar(handle, 0, 0, 108, 28), 'peer change did not revoke');
            return {phase:action, picture:true, changes};
        }
        const canceled = submit(3, account, scope);
        io.hb_cancel(canceled.id);
        jobs.delete(canceled.id);
        const snapshot = await verify(submit(3, account, scope), 1);
        check(snapshot.rows.length === 9 && snapshot.rows.every((r, i) => r === `k${i}\nv${i}\ntext`), 'snapshot mismatch');
        const g = snapshot.text;
        if (action === 'fault') {
            await verify(submit(4, account, scope, g, edit), 0);
            const next = await verify(submit(3, account, scope), 1);
            check(next.text === g && next.rows.join() === snapshot.rows.join(), 'rollback mismatch');
            check(metrics.writes === 0, 'fault counted as committed');
            return {phase:action, rollback:true, metrics};
        }
        check((await verify(submit(0, '', 'auth', 'profile'), 1)).text === 'fixture', 'profile missing');
        const handle = await picture(1);
        const old = await readPicture(key);
        check(old.picture && !(await readPicture(['B', ...key.slice(1)])).picture, 'account isolation');
        check(!(await readPicture([...key.slice(0,3), 'r2'])).picture, 'revision isolation');
        check((await verify(submit(4, account, scope, g, batch), 1)).text === g && metrics.writes === 0, 'unchanged commit');
        check((await verify(submit(4, account, scope, '0', edit), 3)).text === g, 'conflict');
        await verify(submit(4, account, scope, g, '[{"key":"k0","value":"bad","remove":false},{}]'), 0);
        const committed = await verify(submit(4, account, scope, g, edit), 1);
        check(metrics.writes === 2 && metrics.bytesChanged === 8, 'changed-record counts');
        const changed = {...metrics};
        const first = submit(4, account, scope, committed.text, batch);
        const last = submit(4, account, scope, '@' + first.id, edit);
        check(!submit(4, 'B', scope, '@' + first.id, edit), 'cross-account chain');
        await verify(first, 1);
        const final = await verify(last, 1);
        check(!submit(4, account, scope, '@' + first.id, edit), 'expired predecessor');
        const race = submit(4, account, scope, final.text, batch);
        const clear = submit(5, account, scope);
        check(!io.hb_avatar(handle, 0, 0, 108, 28), 'picture visible after clear');
        const stale = submit(4, account, scope, '@' + race.id, edit);
        await verify(race, 1);
        await verify(clear, 1);
        await verify(stale, 3);
        check(!(await finishPicture(key, old.generation, old.picture)), 'stale picture persisted');
        check(!(await readPicture(key)).picture, 'picture survived logout');
        await verify(submit(6, account, ''), 1);
        await verify(submit(4, account, 'never-seen', '0', edit), 3);
        await verify(submit(2, '', 'auth', 'profile'), 1);
        const canceledWrite = submit(4, 'B', scope, '0', batch);
        io.hb_cancel(canceledWrite.id);
        jobs.delete(canceledWrite.id);
        check(!submit(4, 'B', scope, '@' + canceledWrite.id, edit), 'canceled predecessor');
        await verify(submit(3, 'B', scope), 1);
        await verify(submit(6, 'B', ''), 1);
        check(metrics.storedBytes === 0, 'data after cleanup');
        return {phase:action, picture:true, changed, metrics};
    }, {action, path});
    await context.close();
    context = undefined;
    console.log(JSON.stringify(evidence));
}
try {
    for (const step of previewOnly ? ['previews'] : ['seed', 'fault', 'restore']) await phase(step);
    assert.equal(images, previewOnly ? 2 : 1);
    assert.equal(external, 0);
    assert.equal(blocked, 0);
    if (previewOnly) console.log('Loading-only previews passed in both confirmed and failed worker paths');
    else console.log('IndexedDB process restart, forced rollback, incremental changes, scoped pictures and revocation passed with one image request');
} finally {
    await context?.close();
    server.close();
    server.closeAllConnections();
}
