// Optional fixture contract. Run only in a disposable Playwright workspace.
// The caller supplies a verified Chromium installation and fresh scratch home.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { startCloud } from './fixtures/cloud.mjs';

export async function checkBrowserRestart(chromium, executablePath) {
    const root = process.env.TMPDIR;
    assert.ok(root && isAbsolute(root) && root.includes('/.context/') && process.env.HOME.startsWith(`${root}/`));
    const scratch = await mkdtemp(join(root, 'profiles-'));
    const report = { launches: 0, unexpected: 0, verified: [] };
    const started = performance.now();
    async function scenario(persistentSession) {
        const cloud = await startCloud({
            persistentSession, sharedStudio: true, webServer: 'studio',
            serve(req, res) {
                if (req.url !== '/') return res.writeHead(404).end();
                res.writeHead(200, { 'Content-Type': 'text/html',
                    'Content-Security-Policy': "default-src 'none'; connect-src 'self'" });
                res.end('<!doctype html><title>Local browser contract</title>');
            },
            workspace(req, res, scope) {
                if (req.url !== '/v0/bootstrap/desktop' || req.method !== 'GET') return res.writeHead(404).end();
                assert.ok(!req.headers.authorization && !req.headers.cookie);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(scope));
            },
        });
        const { origin } = cloud;
        assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
        const directory = join(scratch, persistentSession ? 'restart' : 'session-only');
        const avery = cloud.member('studio');
        const mina = cloud.member('harbor');
        async function launch(steps) {
            const context = await chromium.launchPersistentContext(directory, {
                executablePath, headless: true, serviceWorkers: 'block', timeout: 7000,
                args: ['--use-mock-keychain', '--password-store=basic', '--disable-background-networking',
                    '--disable-sync', '--no-first-run', '--disable-default-apps', '--disable-breakpad',
                    '--disable-component-update', '--disable-domain-reliability', '--disable-client-side-phishing-detection',
                    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
            });
            try {
                report.launches++;
                report.browser = context.browser()?.version() ?? 'Chromium';
                await context.route('**/*', route => {
                    const request = route.request();
                    const { origin: to, pathname } = new URL(request.url());
                    const allowed = request.method() === 'GET'
                        ? ['/', '/auth/login', '/auth/handoff', '/auth/session', '/v0/bootstrap/desktop']
                        : request.method() === 'POST' ? ['/auth/refresh', '/auth/logout'] : [];
                    if (to === origin && allowed.includes(pathname)) return route.continue();
                    report.unexpected++;
                    return route.abort();
                });
                await context.routeWebSocket('**/*', socket => { report.unexpected++; socket.close(); });
                const page = context.pages()[0];
                page.setDefaultTimeout(4000);
                await page.goto(origin);
                const api = (path, method = 'GET') => page.evaluate(async ([path, method]) => {
                    const response = await fetch(path, { method, credentials: 'same-origin', redirect: 'error' });
                    return { status: response.status, body: await response.json().catch(() => null) };
                }, [path, method]);
                const session = async account => {
                    const result = await api('/auth/session');
                    assert.equal(result.status, 200);
                    assert.equal(result.body.signedIn, !!account);
                    assert.equal(result.body.account?.id, account?.accountId);
                    assert.ok(await page.evaluate(() => document.cookie === ''));
                };
                const workspace = async account => {
                    const response = await api('/v0/bootstrap/desktop');
                    assert.equal(response.status, account ? 200 : 401);
                    if (!account) return;
                    assert.equal(response.body.accountId, account.accountId);
                    assert.equal(response.body.serverId, avery.serverId);
                    if (account === avery) assert.equal(response.body.userId, avery.userId);
                    else assert.notEqual(response.body.userId, avery.userId);
                };
                await steps({ session, workspace, api, login: () => page.goto(`${origin}/auth/login?return=%2F`),
                    clear: () => context.clearCookies() });
            } finally { await context.close(); }
        }
        try {
            await launch(async ({ session, login, workspace }) => {
                await session();
                await login();
                await session(avery);
                await workspace(avery);
            });
            if (!persistentSession) {
                await launch(async ({ session, workspace }) => { await session(); await workspace(); });
                report.verified.push('Session-only control signed out after process exit');
                return;
            }
            await launch(async ({ session, workspace }) => { await session(avery); await workspace(avery); });
            report.verified.push('Studio restored after a normal browser exit');
            cloud.expire('access');
            await launch(async ({ session, workspace, api }) => {
                await session();
                await workspace();
                const result = await api('/auth/refresh', 'POST');
                assert.equal(result.status, 200);
                assert.deepEqual(Object.keys(result.body), ['expiresAt']);
                await session(avery);
                await workspace(avery);
                assert.equal(cloud.stats().webRefresh.calls, 1);
            });
            report.verified.push('Access expiry between launches required one renewal and a new identity check');
            await launch(async ({ session, workspace, clear, api, login }) => {
                await session(avery);
                await workspace(avery);
                report.verified.push('Rotated session survived a further process exit');
                await clear();
                await session();
                assert.equal((await api('/auth/refresh', 'POST')).status, 401);
                await workspace();
                await login();
                await session(avery);
                cloud.expire('all');
                await session();
                assert.equal((await api('/auth/refresh', 'POST')).status, 401);
                await workspace();
                await login();
                await session(avery);
                report.verified.push('Missing cookies and confirmed revocation needed separate fresh logins');
                cloud.select('harbor');
                await session(avery);
                await login();
                await session(mina);
                await workspace(mina);
                assert.equal((await api('/auth/logout', 'POST')).status, 200);
                await session();
                await workspace();
                report.verified.push('Second owner received a distinct Studio scope before sign-out');
            });
            report.calls = cloud.stats();
        } finally { await cloud.close(); }
    }
    try {
        await scenario(true);
        await scenario(false);
        assert.equal(report.unexpected, 0);
        report.durationMs = Math.round(performance.now() - started);
        return report;
    } finally { await rm(scratch, { recursive: true, force: true }); }
}
