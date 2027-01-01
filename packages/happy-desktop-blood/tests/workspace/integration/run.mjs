import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { startCloud } from '../../auth/fixtures/cloud.mjs';
import { signIn } from '../../auth/fixtures/sign-in.mjs';
import { createWorkspace, scopes } from '../fixture/workspace.mjs';

// Run inside the test build script's disposable directory. No app/service configuration is read.
const build = process.env.WORKSPACE_TEST_BUILD;

function serve(req, res, initial) {
  const logical = initial.toLowerCase();
  assert.ok(['studio', 'orbit', 'harbor'].includes(logical));
  const file = new Map([
    ['/', ['text/html', `<!doctype html><html data-logical="${logical}"><script type="module" src="/web.mjs"></script></html>`]],
    ['/web.mjs', ['text/javascript', new URL('./web.mjs', import.meta.url)]],
    ['/io.mjs', ['text/javascript', new URL('../../platform/io/qa.mjs', import.meta.url)]],
    ['/io-base.mjs', ['text/javascript', new URL('../../../platform/web/io.mjs', import.meta.url)]],
    ...['local.mjs', 'local-worker.mjs', 'avatar.mjs', 'avatar-worker.mjs'].map(file =>
      [`/${file}`, ['text/javascript', new URL(`../../../platform/web/${file}`, import.meta.url)]]),
    ['/store.wasm', ['application/wasm', join(build, 'store.wasm')]],
  ]).get(req.url);
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, {
    'Content-Type': file[0], 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'",
  }).end(req.url === '/' ? file[1] : readFileSync(file[1]));
}

async function nativeHost(cloud, profile) {
  const proc = spawn(join(build, 'store'), [], {
    env: { ...process.env, HAPPY_BLOOD_PROFILE: profile, HAPPY_BLOOD_QA_ORIGIN: cloud.origin },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  await once(proc, 'spawn');
  const lines = createInterface({ input: proc.stdout });
  const pending = [];
  // The driver observes the whole pipe round trip, including any time spent
  // queued ahead of the native main thread. It cannot observe presentation.
  const responses = process.env.WORKSPACE_TEST_TIMINGS === '1' ? [] : undefined;
  let submitted = 0;
  const stopped = once(proc, 'exit').then(([status]) => {
    for (const waiter of pending.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(Error(`Test host exited (${status})`));
    }
  });
  lines.on('line', line => {
    const waiter = pending.shift();
    if (!waiter) return;
    clearTimeout(waiter.timer);
    try {
      const result = JSON.parse(line);
      if (result === null) throw Error();
      if (responses && waiter.op && responses.length < 20000) {
        responses.push({ op: waiter.op, queued: waiter.queued, ms: performance.now() - waiter.start });
      }
      waiter.resolve(result);
    } catch { waiter.reject(Error('Invalid workspace response')); }
  });
  return {
    pid: proc.pid,
    invoke(input) {
      if (proc.exitCode !== null || proc.signalCode) throw Error('Test host stopped');
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { reject(Error('Workspace command timed out')); proc.kill(); }, 10000);
        const waiter = { resolve, reject, timer };
        if (responses && input.op) {
          submitted++;
          Object.assign(waiter, { op: input.op, queued: pending.length, start: performance.now() });
        }
        pending.push(waiter);
        proc.stdin.write((input === 'metrics' ? input : JSON.stringify(input)) + '\n');
      });
    },
    async connect(name) {
      const grant = await signIn(cloud, name);
      // Session resource identifiers end in '/', while the workspace takes an origin.
      const baseUrl = new URL(grant.baseUrl).origin;
      assert.equal(baseUrl, `https://${name}.happy-clusters.com`);
      return { baseUrl, token: grant.token };
    },
    async close() {
      try {
        if (responses?.length && proc.exitCode === null && !proc.signalCode) {
          const host = await this.invoke('metrics');
          console.log(JSON.stringify({ nativeCommands: responses, submitted, host }));
        }
      } finally {
        proc.stdin.end();
        const timeout = setTimeout(() => proc.kill(), 3000);
        try { await stopped; } finally { clearTimeout(timeout); }
      }
    },
  };
}

async function browserHost(cloud, initial) {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_ROOT ?? 'playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_PREINSTALLED,
    args: ['--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-default-apps',
      '--disable-breakpad', '--disable-component-update', '--disable-domain-reliability', '--enable-precise-memory-info'] });
  try {
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block' });
    let failed = false;
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === cloud.origin) return route.continue();
      failed = true;
      return route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', socket => { failed = true; return socket.close(); });
    const page = await context.newPage();
    const draftFetches = [];
    page.on('request', request => {
      if (request.method() === 'POST' && request.url() === `${cloud.origin}/v0/tasks`) draftFetches.push(performance.now());
    });
    page.on('pageerror', () => { failed = true; });
    page.on('popup', popup => { failed = true; void popup.close(); });
    page.setDefaultTimeout(5000);
    async function invoke(input) {
      if (failed) throw Error('Unexpected browser request or runtime error');
      return page.evaluate(value => window.command(value), input);
    }
    async function authorization() {
      await page.waitForFunction(() => typeof window.command === 'function' && window.command({ op: 'authorization' }) !== 'checking');
      return invoke({ op: 'authorization' });
    }
    async function load() {
      await page.goto(cloud.origin);
      return authorization();
    }
    assert.equal(await load(), 'signedOut');
    let signedIn = false;
    async function logout() {
      if (!signedIn) return;
      assert.ok(await invoke({ op: 'logout' }));
      await page.waitForFunction(() => window.command({ op: 'authorization' }) === 'signedOut');
      signedIn = false;
    }
    return {
      invoke,
      draftFetches: () => draftFetches.slice(),
      async connect(name) {
        await logout();
        cloud.select(name);
        const [response] = await Promise.all([
          page.waitForNavigation({ waitUntil: 'load' }), invoke({ op: 'login' }),
        ]);
        assert.equal(response?.status(), 200);
        assert.equal(response.url(), `${cloud.origin}/`);
        assert.equal(await authorization(), 'online', 'controller must confirm the hosted session before bootstrap');
        signedIn = true;
        return { baseUrl: `https://${initial.toLowerCase()}.happybases.com`, token: '' };
      },
      logout,
      load,
      async close() { await browser.close(); },
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function runStore({ target, initial = 'Studio', holdInitialMentions = false, holdRepositories = false, ...options }, run) {
  assert.ok(target === 'mac' || target === 'web');
  assert.ok(build, 'Use the integration build script');
  const profile = mkdtempSync(join(build, 'profile-'));
  const fixture = createWorkspace(options);
  const studio = fixture.server('Studio');
  const cloud = await startCloud({ workspace: fixture.workspace, webServer: initial.toLowerCase(), sharedStudio: options.sharedStudio, persistentSession: true,
    serve: (req, res) => serve(req, res, initial) });
  let host;
  try {
    assert.match(cloud.origin, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
    host = target === 'mac' ? await nativeHost(cloud, profile) : await browserHost(cloud, initial);
    let epoch = 0, active;
    const command = (op, value = '') => host.invoke({ op, value: String(value) });
    const state = () => command('state');
    const restored = () => until(s => s.restored, 'first restored workspace');
    const committed = () => until(s => s.committed, 'latest local checkpoint');
    async function until(predicate, label, timeout = 10000) {
      const deadline = performance.now() + timeout;
      let last;
      do {
        last = await state();
        if (predicate(last)) return last;
        await delay(15);
      } while (performance.now() < deadline);
      throw Error(`Timed out waiting for ${label} (phase ${last.phase}, rows ${last.rowCount}, rev ${last.revision}, localError ${last.localError}, committed ${last.committed})`);
    }
    async function prepare(label) {
      const shared = target === 'web' && options.sharedStudio && label === 'MinaStudio';
      if (target === 'web') assert.equal(shared ? 'Studio' : label, initial, 'Hosted servers require separate browser origins');
      const { baseUrl, token } = await host.connect(shared ? 'harbor' : label.toLowerCase());
      // The Cloud roster and hosted cookie session do not carry the member ID.
      const { accountId, serverId, name, email } = scopes[label];
      // The profile never stores the synthetic grant. Only this driver retains
      // the activation between restarts, exactly as a session owner would.
      async function activate({ paused = false } = {}) {
        active = activate;
        const result = await host.invoke({ op: 'connect', paused, account: accountId, server: serverId, user: '',
          label: shared ? 'Studio' : label, name, email, token, base: baseUrl, epoch: ++epoch });
        assert.ok(result, 'controller must authorize the requested account and server');
        return result;
      }
      return activate;
    }
    async function connect(label) { return (await prepare(label))(); }
    async function reset() {
      active = undefined;
      const empty = await command('reset');
      await host.logout?.();
      return empty;
    }
    async function relaunch(options) {
      assert.ok(active, 'A saved scope is required for relaunch');
      if (target === 'web') await host.load();
      else {
        await host.close();
        host = await nativeHost(cloud, profile);
      }
      return active(options);
    }
    const client = { command, state, connect, reset, until, relaunch, restored, committed,
      draftFetches: host.draftFetches,
      holdSession: target === 'web' ? () => {
        const { reached, release } = cloud.hold('webSession');
        return { entered: reached, release };
      } : undefined,
      prepare: target === 'mac' ? prepare : undefined, get pid() { return host.pid; },
      projection: () => command('projection'), metrics: () => host.invoke('metrics') };
    const server = fixture.server(initial);
    const initialMentions = holdInitialMentions ? server.holdNext('mentions') : undefined;
    const repositories = holdRepositories ? server.holdNext('repositories') : undefined;
    const stream = holdRepositories ? server.holdNext('stream') : undefined;
    await connect(initial);
    if (stream) {
      try {
        await until(s => s.restored && server.timings().some(t => t.op === 'stream' && t.readyMs !== null),
          'stream request before first hello', 4000);
        assert.equal((await state()).activityCurrent, false);
        assert.equal(server.metrics().operations.repositories, undefined, 'batch started before stream hello');
      } finally { stream.release(); }
    }
    await until(s => s.restored && s.phase === 'Ready' && s.cursor === server.metrics().cursor && server.metrics().activeStreams === 1,
      'initial workspace stream');
    return await run({ studio, fixture, client, initialMentions, repositories });
  } finally {
    try { await host?.close(); } finally {
      fixture.close();
      await cloud.close();
      rmSync(profile, { recursive: true, force: true });
    }
  }
}
