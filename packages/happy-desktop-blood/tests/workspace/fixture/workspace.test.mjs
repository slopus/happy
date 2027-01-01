import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createWorkspace, cursor, envelope, scopes } from './workspace.mjs';

// Independent of the sign-in tests. Mint synthetic credentials for this listener only.
async function listen(t, options) {
  const fixture = createWorkspace(options);
  const auth = new Map(Object.keys(scopes).map(name => [name, `Bearer ${randomUUID()}`]));
  const members = new Map([...auth].map(([name, token]) => [token, scopes[name]]));
  const server = createServer((req, res) => {
    fixture.workspace(req, res, members.get(req.headers.authorization)).catch(() => res.destroy());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    fixture.close();
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  function request(path, { name = 'Studio', method = 'GET', body } = {}) {
    return fetch(`${origin}/v0/${path}`, { method, body: JSON.stringify(body), redirect: 'error',
      headers: { authorization: auth.get(name) ?? '', 'content-type': 'application/json' },
      signal: AbortSignal.timeout(5000) });
  }
  async function json(path, options) {
    const response = await request(path, options);
    assert.equal(response.status, 200);
    return response.json();
  }
  return { studio: fixture.server('Studio'), request, json };
}

const bootstrap = 'bootstrap/desktop?view=sidebar';
const write = { method: 'PUT', body: { value: true } };
const search = (q, limit = 50) => ({ method: 'POST', body: { q, types: ['task'], limit } });
const feed = n => envelope(n, 'feed.highlights.updated', { highlightsUnread: n });

test('health and member identity agree across reads and one-shot mismatches are isolated', async t => {
  const { json, studio } = await listen(t, { sharedStudio: true });
  const health = await json('health');
  assert.equal(health.webOrigin, 'https://studio.happybases.com');
  assert.notEqual(health.instanceId, scopes.Studio.serverId);
  assert.deepEqual((await json(bootstrap)).health, health);
  assert.deepEqual(await json('health', { name: 'MinaStudio' }), health);
  const other = await json('health', { name: 'Harbor' });
  assert.notEqual(other.instanceId, health.instanceId);
  studio.mismatchNext('health');
  assert.deepEqual(await json('health'), other);
  assert.deepEqual(await json('health'), health);
  studio.mismatchNext('instance');
  assert.deepEqual((await json(bootstrap)).health, other);
  studio.mismatchNext('member');
  assert.equal((await json(bootstrap)).profile.userId, scopes.Harbor.userId);
  assert.deepEqual(await json(bootstrap), studio.snapshot());
});

test('paginated mentions and ranked task search use different continuation rules', async t => {
  const { json, request, studio } = await listen(t, { rows: 80, extraMentions: 5, mentionPageSize: 2 });
  assert.equal((await request(bootstrap, { name: 'unknown' })).status, 401);
  const first = await json(bootstrap);
  assert.equal(first.conversationMentionsComplete, false);
  const ids = first.conversationMentions.map(read => read.agentId);
  for (const complete of [false, true]) {
    const next = await json(`conversation-reads?mentionsOnly=true&after=${ids.at(-1)}`);
    assert.equal(next.complete, complete);
    ids.push(...next.reads.map(read => read.agentId));
  }
  assert.deepEqual(ids, first.tasks.slice(0, 5).map(task => task.agent.id));
  const page = await json('search', search('workspace'));
  const more = await json('search', search('workspace', 100));
  assert.equal(page.truncated, true);
  assert.equal(more.truncated, false);
  assert.equal(more.results.length, 75);
  assert.deepEqual(page.results, more.results.slice(0, 50));
  assert.equal(studio.metrics().endpoints['GET /v0/bootstrap/desktop'].requests, 1);
});

test('late Studio search and preference replies retain their original scope', { timeout: 8000 }, async t => {
  const { studio, json, request } = await listen(t);
  const key = 'user-settings/sidebar.hideSubtasks';
  studio.failNext('write');
  assert.equal((await request(key, write)).status, 503);
  assert.deepEqual((await json(bootstrap)).userSettings, []);
  const lookup = studio.holdNext('search');
  const save = studio.holdNext('write');
  const response = json('search', search('design'));
  const saved = json(key, write);
  await Promise.all([lookup.entered, save.entered]);
  const current = await json('search', search('xyzzy'));
  assert.deepEqual(current.results, []);
  for (const name of ['Orbit', 'Harbor']) {
    const other = await json(bootstrap, { name });
    assert.deepEqual(other.userSettings, []);
    assert.equal(other.tasks.length, 1);
    assert.deepEqual((await json('search', { ...search('design'), name })).results, []);
  }
  save.release();
  lookup.release();
  assert.equal((await response).results.length, 2);
  assert.deepEqual((await json(bootstrap)).userSettings, [(await saved).setting]);
  const { requests, errors, requestBytes } = studio.metrics().endpoints[`PUT /v0/${key}`];
  assert.deepEqual([requests, errors, requestBytes], [2, 1, 2 * Buffer.byteLength(JSON.stringify(write.body))]);
  assert.equal(JSON.stringify(studio.metrics()).includes('xyzzy'), false);
});

test('device availability, theme persistence and a bootstrap denial are explicit', async t => {
  const { studio, json, request } = await listen(t);
  const value = { version: 1, devices: {}, platforms: { desktop: 'dark' } };
  await json('user-settings/ui.theme.overrides', { method: 'PUT', body: { value } });
  assert.deepEqual((await json(bootstrap)).userSettings[0].value, value);
  assert.equal((await json('me/devices')).devices[0].current, true);
  studio.failNext('bootstrap', 403, 'server_waitlisted');
  const refused = await request(bootstrap);
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).code, 'server_waitlisted');
  assert.equal((await json(bootstrap)).health.capabilities.accountDevices, true);
  const empty = await listen(t, { accountDevices: 'empty' });
  assert.deepEqual((await empty.json('me/devices')).devices, []);
  const older = await listen(t, { accountDevices: false });
  assert.equal((await older.json(bootstrap)).health.capabilities.accountDevices, false);
});

test('SSE delivery, duplicate hints, missed events and exact payload bytes', async t => {
  const { studio, request } = await listen(t);
  const start = studio.sequence();
  const response = await request(`events/stream?after=${cursor(start)}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  studio.publish([feed(start + 1), feed(start + 2)]);
  studio.replay([feed(start + 2), feed(start + 1)]);
  studio.heartbeat();
  studio.publish([feed(start + 3)], { deliver: false });
  studio.disconnect();
  const text = await response.text();
  assert.match(text, /^event: hello\ndata: .*"resumed":true/);
  assert.deepEqual(Array.from(text.matchAll(/^id: (.+)$/gm), m => m[1]), [1, 2, 2, 1].map(i => cursor(start + i)));
  assert.match(text, /: keepalive\n\n$/);
  assert.equal(studio.snapshot().feedHighlightsUnread, start + 3);
  const stats = studio.metrics();
  assert.deepEqual([stats.streams, stats.activeStreams, stats.closedStreams, stats.frames], [1, 0, 1, 4]);
  assert.equal(stats.endpoints['GET /v0/events/stream'].responseBytes, Buffer.byteLength(text));
  const resumed = await request(`events/stream?after=${cursor(start + 2)}`);
  studio.disconnect();
  assert.ok((await resumed.text()).includes(`id: ${cursor(start + 3)}`));
});

test('catch-up honors a fixed end, filtered pages advance, an expired cursor causes a gap', async t => {
  const { studio, json, request } = await listen(t);
  const start = studio.sequence();
  studio.publish([feed(start + 1), feed(start + 2)], { filtered: true });
  studio.publish([feed(start + 3), feed(start + 4)]);
  const first = await json(`events?after=${cursor(start)}&limit=2`);
  assert.deepEqual(first.events, []);
  assert.equal(first.cursor, cursor(start + 2));
  studio.publish([feed(start + 5)]);
  const page = await json(`events?after=${first.cursor}&until=${first.latestCursor}&limit=100`);
  assert.deepEqual(page.events, [feed(start + 3), feed(start + 4)]);
  assert.equal(studio.metrics().fetched, 2);
  studio.gap([feed(start + 6)]);
  assert.equal((await request(`events?after=${page.cursor}`)).status, 409);
  const stream = await request(`events/stream?after=${page.cursor}`);
  studio.disconnect();
  assert.match(await stream.text(), /"gap":true,"resumed":false/);
  assert.equal((await json(bootstrap)).feedHighlightsUnread, start + 6);
});

test('profile status belongs to one workspace member and can be cleared', async t => {
  const { request, json, studio } = await listen(t);
  const update = body => ({ method: 'PUT', body });
  const path = 'profile/status';
  for (const invalid of [{ text: 'a\nb' }, { text: 'a'.repeat(101) }, { emoji: '📎📎' }]) {
    assert.equal((await request(path, update(invalid))).status, 400);
  }
  const initial = studio.sequence();
  const { status } = await json(path, update({ text: ' Away ', emoji: '📎', mutationId: 'one' }));
  assert.equal(status.text, 'Away');
  assert.deepEqual((await json(bootstrap)).profile.status, status);
  assert.equal((await json(bootstrap, { name: 'Orbit' })).profile.status, null);
  const delta = (await json(`events?after=${cursor(initial)}`)).events[0];
  assert.equal(delta.type, 'profile.updated');
  assert.equal(delta.payload.mutationId, 'one');
  assert.equal((await json(path, update({ text: 'Available' }))).status.emoji, null);
  assert.equal((await json(path, { method: 'DELETE' })).status, null);
  assert.equal(studio.snapshot().profile.status, null);
});
