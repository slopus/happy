import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { cursor, envelope } from '../fixture/workspace.mjs';

const bootstrap = 'GET /v0/bootstrap/desktop';
const mentions = 'GET /v0/conversation-reads';
const events = 'GET /v0/events';
const requests = (server, path) => server.metrics().endpoints[path]?.requests ?? 0;
const feed = n => envelope(n, 'feed.highlights.updated', { highlightsUnread: n });
const series = (server, count, make) => Array.from({ length: count }, (_, i) => make(server.sequence() + i + 1));

export async function entered(gate, label) {
  let timer;
  try {
    await Promise.race([gate.entered, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(`No ${label} request arrived`)), 10000);
    })]);
  } finally { clearTimeout(timer); }
}

export function verifyProjection(actual, server) {
  const expected = server.orderedTasks().map(row => ({
    id: row.taskId, title: row.name, running: row.status === 'running', unread: row.unread,
  }));
  assert.equal(actual.cursor, server.metrics().cursor);
  assert.equal(actual.feedUnread, server.snapshot().feedHighlightsUnread);
  assert.equal(actual.rows.length, expected.length);
  for (let i = 0; i < expected.length; i++) assert.deepEqual(actual.rows[i], expected[i], `row ${i}`);
}

export async function recovery({ client, studio }) {
  const first = await client.state();
  assert.equal(first.rowCount, 80);
  assert.equal(requests(studio, bootstrap), 1);
  assert.equal(requests(studio, mentions), 2);
  assert.equal(studio.metrics().streams, 1);
  verifyProjection(await client.projection(), studio);

  const unrelated = series(studio, 128, n => envelope(n, 'files.updated', { path: 'test' }));
  studio.publish(unrelated);
  studio.heartbeat();
  studio.replay([unrelated.at(-1), unrelated[0]]);
  await client.until(s => s.cursor === unrelated.at(-1).cursor, 'irrelevant notifications');
  await delay(50);
  assert.equal((await client.state()).revision, first.revision);

  const task = studio.orderedTasks().at(-1);
  const burst = series(studio, 256, n => envelope(n, 'task.updated', {
    taskId: task.taskId, previousVersion: n === studio.sequence() + 1 ? task.version : cursor(n - 1),
    version: cursor(n), changes: { name: `Workspace item ${n}`, updatedAt: Date.UTC(2027, 0, 1) + n },
  }));
  studio.publish(burst);
  studio.replay([burst.at(-1), burst[2]]);
  const changed = await client.until(s => s.cursor === burst.at(-1).cursor && s.revision > first.revision, 'coalesced titles');
  verifyProjection(await client.projection(), studio);
  assert.ok(changed.revision - first.revision < burst.length);
  assert.equal(changed.rowsRevision, first.rowsRevision);
  assert.equal(requests(studio, bootstrap), 1);
  assert.equal(requests(studio, events), 0);

  // An empty filtered page must still advance. Force a transient failure first.
  studio.failNext('events');
  studio.disconnect();
  studio.publish(series(studio, 100, feed), { filtered: true });
  studio.publish(series(studio, 120, feed));
  const resumed = await client.until(s => s.phase === 'Ready' && s.cursor === studio.metrics().cursor && studio.metrics().streams === 2,
    'retry and three catch-up pages');
  assert.equal(resumed.feedUnread, studio.sequence());
  const { pages } = studio.metrics();
  assert.deepEqual(pages.map(page => page.count), [0, 100, 20]);
  assert.deepEqual(pages.map(page => page.limit), [100, 100, 100]);
  assert.deepEqual(pages.map(page => page.until), [null, resumed.cursor, resumed.cursor]);
  assert.deepEqual(pages.slice(1).map(page => page.after), pages.slice(0, -1).map(page => page.cursor));
  assert.equal(requests(studio, events), 4);
  assert.equal(requests(studio, bootstrap), 1);

  // Expire the resumed cursor after catch-up, just before the SSE hello.
  const held = studio.holdNext('stream');
  studio.disconnect();
  await entered(held, 'stream');
  studio.gap([feed(studio.sequence() + 1)]);
  held.release();
  await client.until(s => s.phase === 'Ready' && s.cursor === studio.metrics().cursor && studio.metrics().activeStreams === 1,
    'fresh snapshot on SSE gap', 25000);
  verifyProjection(await client.projection(), studio);
  assert.equal(requests(studio, bootstrap), 2);

  // The next invalidation burst should queue one authoritative snapshot.
  const refresh = studio.holdNext('sidebar');
  studio.publish(series(studio, 40, n => envelope(n, 'sidebar.updated', { revision: n })));
  await entered(refresh, 'layout refresh');
  studio.publish([feed(studio.sequence() + 1)]);
  await client.until(s => s.feedUnread === studio.sequence(), 'live change during refresh');
  refresh.release();
  await client.until(s => s.sidebarRevision === studio.sequence() - 1, 'reconciled sidebar');
  await delay(350);
  assert.equal(requests(studio, 'GET /v0/sidebar'), 1);
  assert.equal(requests(studio, bootstrap), 2);
  verifyProjection(await client.projection(), studio);
  return { burstRevisions: changed.revision - first.revision, requests: studio.metrics().endpoints };
}

export async function search({ client, studio }) {
  const find = async query => {
    await client.command('search', query);
    return client.until(s => s.searchPhase === 'Ready' && s.query === query, 'search results');
  };
  const partial = await find('workspace');
  assert.equal(partial.hits.length, 50);
  assert.equal(partial.truncated, true);
  await client.command('more');
  const complete = await client.until(s => s.searchPhase === 'Ready', 'expanded search');
  assert.equal(complete.hits.length, 75);
  assert.equal(complete.truncated, false);
  assert.deepEqual(complete.hits.slice(0, 50), partial.hits);
  assert.deepEqual((await find('design')).hits, ['Design review', 'Update design tokens']);
  const held = studio.holdNext('search');
  await client.command('search', 'token');
  await entered(held, 'older search');
  assert.deepEqual((await find('xyzzy')).hits, []);
  held.release();
  await delay(50);
  assert.deepEqual((await client.state()).hits, []);
  assert.equal(requests(studio, 'POST /v0/search'), 5);
  await client.command('cancel');
}
