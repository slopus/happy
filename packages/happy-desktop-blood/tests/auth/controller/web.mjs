import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {startCloud} from '../fixtures/cloud.mjs';
import {action, bounded, counter, phase, studio} from './common.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const files = new Map([
    ['/', ['text/html', '<script type="module" src="/client.mjs"></script>']],
    ['/park', ['text/html', '<title>Other page</title>']],
    ['/client.mjs', ['text/javascript', readFileSync(new URL('./client.mjs', import.meta.url))]],
    ['/ports.mjs', ['text/javascript', readFileSync(new URL('./ports.mjs', import.meta.url))]],
    ['/io.mjs', ['text/javascript', readFileSync('tests/platform/io/qa.mjs')]],
    ['/io-base.mjs', ['text/javascript', readFileSync('platform/web/io.mjs')]],
    ['/happy.wasm', ['application/wasm', readFileSync(`${process.env.TMPDIR}/out/happy.wasm`)]],
]);
for (const file of ['local.mjs', 'local-worker.mjs', 'avatar.mjs', 'avatar-worker.mjs']) {
    files.set('/' + file, ['text/javascript', readFileSync(`platform/web/${file}`)]);
}
const cloud = await startCloud({sharedStudio: true, serve(req, res) {
    const file = files.get(req.url);
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type': file[0]}).end(file[1]);
}});
const check = counter(cloud);
let browser, unexpected = 0;
try {
    browser = await chromium.launch({
        headless: true, ignoreDefaultArgs: ['--disable-back-forward-cache'], executablePath: process.env.PW_PREINSTALLED,
        args: ['--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-default-apps',
            '--disable-breakpad', '--disable-component-update', '--disable-domain-reliability', '--disable-client-side-phishing-detection'],
    });
    const context = await browser.newContext({serviceWorkers: 'block'});
    await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === cloud.origin) return route.continue();
        unexpected++;
        return route.abort();
    });
    await context.routeWebSocket('**/*', socket => { unexpected++; return socket.close(); });
    const page = await context.newPage();
    const peer = await context.newPage();
    for (const tab of [page, peer]) tab.on('pageerror', error => console.error('Page error', error.name, error.message.match(/hb_[a-z_]+/)?.[0] ?? 'unknown'));
    context.on('page', other => { unexpected++; void other.close(); });
    page.setDefaultTimeout(6000);
    peer.setDefaultTimeout(6000);
    const owner = (tab, expected) => tab.waitForFunction(n => window.owner?.() === n, expected);
    const waitFor = async value => {
        try { await page.waitForFunction(n => window.qa?.(0) % 10000 === n, value); }
        catch (error) {
            const state = await page.evaluate(() => window.qa?.(0));
            throw new Error(`Expected controller state ${value}, last state ${state}`, {cause: error});
        }
    };
    await page.goto(cloud.origin);
    await waitFor(phase.signedOut);
    await peer.goto(cloud.origin);
    await peer.waitForFunction(() => window.qa?.(0) === 1);
    check('Two signed-out tabs', {webSession: 2});
    await page.keyboard.press('Enter');
    await waitFor(studio);
    assert.equal(await page.evaluate(() => document.cookie.length), 0);
    assert.equal((await context.cookies()).filter(c => c.httpOnly).length, 1);
    await owner(peer, 1);
    check('Hosted approval and one peer revalidation', {login: 1, handoff: 1, webSession: 2});
    await page.waitForFunction(() => window.localWrites > 0);
    const restore = cloud.hold('webSession');
    await page.reload();
    await waitFor(studio + 5000);
    const local = await page.evaluate(op => window.qa(op), action.staleFrame);
    assert.equal(local % 10000, studio + 5000);
    check('IndexedDB opens the saved identity before any session query', {});
    await page.evaluate(op => { window.qa(op); window.qa(op); }, action.reconcile);
    await bounded(restore.reached, 'web restore');
    assert.equal(await page.evaluate(() => window.qa(0)), local);
    restore.release();
    await waitFor(studio + 100);
    check('One background check after the restored frame', {webSession: 1});

    const previous = await page.evaluate(() => window.qa(0));
    const hold = cloud.hold('webRefresh');
    await page.evaluate(op => { for (let i = 0; i < 50; i++) window.qa(op); }, action.rejected);
    await bounded(hold.reached, 'cookie refresh');
    assert.equal(await page.evaluate(() => window.qa(0)), previous);
    hold.release();
    await waitFor(studio + 200);
    assert.equal(await page.evaluate(() => window.qa(0)), previous + 100);
    check('One cookie rotation across fifty rejected requests', {webRefresh: 1});
    await page.evaluate(() => window.advance(3571000));
    await waitFor(studio + 300);
    check('Scheduled cookie renewal', {webRefresh: 1});
    const mounted = await peer.evaluate(() => window.qa(0));
    await peer.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true})));
    await peer.waitForFunction(value => window.qa(0) === value + 100, mounted);
    assert.equal(await page.evaluate(() => window.signals), 0);
    check('Same-cookie resume retains the epoch without announcing a login', {webSession: 1});
    // Keep an old signed-in reply in flight until the peer logout is confirmed.
    assert.equal(await peer.evaluate(() => window.signals), 1);
    const old = cloud.hold('webSession');
    await peer.evaluate(() => {
        window.seen = [];
        window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
    });
    await bounded(old.reached, 'old cookie revalidation');
    await owner(peer, 3);
    const logout = cloud.hold('logout');
    await page.evaluate(op => window.qa(op), action.logout);
    await bounded(logout.reached, 'logout');
    await waitFor(phase.boot);
    await peer.waitForFunction(() => window.signals === 2);
    await peer.waitForFunction(() => window.qa(0) === 1);
    assert.equal((await context.cookies()).filter(c => c.httpOnly).length, 1);
    logout.release();
    await waitFor(phase.signedOut);
    old.release();
    await peer.waitForFunction(() => window.qa(0) === 1);
    assert(!await peer.evaluate(() => window.seen.includes(1)));
    await page.reload();
    await waitFor(phase.signedOut);
    assert.equal((await context.cookies()).length, 0);
    check('Peer signs out before the held logout reply and ignores an older read', {logout: 1, webSession: 2});

    await page.keyboard.press('Enter');
    await owner(page, 1);
    await owner(peer, 1);
    await peer.goto(`${cloud.origin}/park`);
    await page.evaluate(op => window.qa(op), action.logout);
    await waitFor(phase.signedOut);
    cloud.select('harbor');
    await page.keyboard.press('Enter');
    await owner(page, 2);
    await page.waitForFunction(() => window.localWrites > 0);
    const delayed = cloud.hold('webSession');
    await peer.goBack({waitUntil: 'commit'});
    await peer.waitForFunction(() => typeof window.qa === 'function');
    await peer.waitForFunction(() => window.resumed || window.owner() === 2 || window.owner() === 3);
    await peer.evaluate(op => window.qa(op), action.reconcile);
    await bounded(delayed.reached, 'identity on history return');
    assert([0, 2, 3].includes(await peer.evaluate(() => window.owner())));
    delayed.release();
    await owner(peer, 2);
    assert(!await peer.evaluate(() => window.seen.includes(1)));
    const persisted = await peer.evaluate(() => window.resumed);
    console.log('PASS history returned to the new owner', {persisted});

    // Exercise the persisted-pageshow signal deterministically too. Headless
    // Chromium can choose a fresh document instead of using its history cache.
    cloud.select('studio');
    await page.goto(`${cloud.origin}/auth/login?provider=apple&return=%2F`);
    await page.waitForFunction(() => !!window.owner?.());
    const directReturn = await page.evaluate(() => ({
        firstOwner: window.seen.find(n => n === 1 || n === 2) ?? 0,
        previousOwnerEvents: window.seen.filter(n => n === 2).length,
        redirectCount: performance.getEntriesByType('navigation')[0]?.redirectCount,
        hasReferrer: Boolean(document.referrer),
    }));
    console.log('Direct login return before local confirmation', directReturn);
    await page.evaluate(op => window.qa(op), action.reconcile);
    await owner(page, 1);
    await peer.evaluate(() => {
        window.seen = [];
        window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
    });
    await owner(peer, 1);
    assert(!await peer.evaluate(() => window.seen.includes(2)));
    console.log('PASS persisted-page revalidation skips the previous owner');

    // Discarded access is never resurrected by an offline sign-out, even
    // when the old HttpOnly cookie still exists on the server.
    const before = await peer.evaluate(() => window.signals);
    cloud.failNext('logout', 503);
    await page.evaluate(op => window.qa(op), action.logout);
    await waitFor(phase.failed);
    await peer.waitForFunction(() => window.qa?.(0) === 1);
    assert.equal(await peer.evaluate(() => window.signals), before + 1);
    assert.equal((await context.cookies()).filter(c => c.httpOnly).length, 1);
    const pending = cloud.hold('logout');
    await page.reload();
    await bounded(pending.reached, 'pending logout after restart');
    await waitFor(phase.boot);
    assert(!await page.evaluate(() => window.seen.some(n => n === 1 || n === 2)));
    pending.release();
    await waitFor(phase.signedOut);
    assert.equal(await peer.evaluate(() => window.signals), before + 1);
    console.log('PASS blocked logout, peer invalidation and durable retry before any saved identity');

    await page.keyboard.press('Enter');
    await waitFor(studio);
    await owner(peer, 1);
    await page.waitForFunction(() => window.localWrites > 0);
    cloud.expire('access');
    const renew = cloud.hold('webRefresh');
    await page.reload();
    await waitFor(studio + 5000);
    const warm = await page.evaluate(op => window.qa(op), action.reconcile);
    await bounded(renew.reached, 'access cookie replacement');
    const confirm = cloud.hold('webSession');
    renew.release();
    await bounded(confirm.reached, 'account after cookie replacement');
    assert.equal(await page.evaluate(() => window.qa(0)), warm);
    confirm.release();
    await waitFor(studio + 100);
    console.log('PASS renewed cookie stays paused until the account query confirms its owner');

    cloud.expire('all');
    const previousSignals = await peer.evaluate(() => window.signals);
    await page.reload();
    await waitFor(studio + 5000);
    await page.evaluate(op => window.qa(op), action.reconcile);
    await waitFor(phase.signedOut);
    await peer.waitForFunction(() => window.qa?.(0) === 1);
    await page.reload();
    await waitFor(phase.signedOut);
    assert(!await page.evaluate(() => window.seen.some(n => n === 1 || n === 2)));
    assert.equal(await peer.evaluate(() => window.signals), previousSignals + 1);
    console.log('PASS rejected session clears both tabs and survives another reload');

    await page.keyboard.press('Enter');
    await waitFor(studio);
    await owner(peer, 1);
    await page.waitForFunction(() => window.localWrites > 0);
    const removals = await peer.evaluate(() => window.signals);
    await page.evaluate(op => window.qa(op), action.removed);
    await waitFor(phase.noServer);
    await peer.waitForFunction(() => window.qa?.(0) === 1);
    assert.equal(await peer.evaluate(() => window.signals), removals + 1);
    assert.equal((await context.cookies()).filter(c => c.httpOnly).length, 1);
    const membership = cloud.hold('webSession');
    await page.reload();
    await bounded(membership.reached, 'membership removal');
    await waitFor(phase.boot);
    assert(!await page.evaluate(() => window.seen.some(n => n === 1 || n === 2)));
    membership.release();
    console.log('PASS workspace removal retires access in both tabs with a valid account cookie');
    assert.equal(unexpected, 0);
    assert.equal(directReturn.firstOwner, 1, 'Direct login selected an unexpected account first');
    assert.equal(directReturn.previousOwnerEvents, 0, 'Direct login briefly selected the previous account');
} finally {
    try { await browser?.close(); } finally { await cloud.close(); }
}
