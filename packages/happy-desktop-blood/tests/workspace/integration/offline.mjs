import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { entered, verifyProjection } from './recovery.mjs';

const requests = server => Object.values(server.metrics().endpoints).reduce((n, endpoint) => n + endpoint.requests, 0);
const boots = server => server.metrics().endpoints['GET /v0/bootstrap/desktop']?.requests ?? 0;

export async function restart(client, server) {
  const before = requests(server);
  const at = performance.now();
  const loading = await client.relaunch({ paused: true });
  assert.equal(loading.rowCount, 0);
  await client.restored();
  const first = await client.command('first');
  assert.equal(first.checked, true);
  assert.equal(first.localError, false);
  assert.equal(first.phase, 'Reconnecting');
  assert.equal(requests(server), before, 'no workspace response or timeout before local readiness');
  return { first, restoreMs: performance.now() - at };
}

export async function checkpoint({ client, studio }) {
  const ready = await client.committed();
  assert.ok(ready.generation && ready.generation !== '0');
  const original = await client.projection();
  studio.offline();
  const { first, restoreMs } = await restart(client, studio);
  assert.equal(first.generation, ready.generation);
  assert.equal(first.theme, 'dark');
  assert.equal(first.rowCount, 1000);
  assert.equal(first.cursor, ready.cursor);
  assert.deepEqual((await client.projection()).rows, original.rows);
  assert.equal(boots(studio), 1);
  console.log(JSON.stringify({ localRows: first.rowCount, restoreMs, workspaceRequestsBeforeRestore: 0,
    sameGeneration: first.generation === ready.generation, cursor: first.cursor, theme: first.theme }));
  const tail = original.rows.at(-1);
  // The search overlay filters the saved rows locally. This field holds remote hits only.
  const query = await client.command('search', tail.title);
  assert.equal(query.query, tail.title);
  await delay(180);
  assert.equal((await client.projection()).rows.at(-1).id, tail.id);
  assert.equal(studio.metrics().endpoints['POST /v0/search'], undefined);
  await client.command('cancel');
  studio.offline(false);
  await client.command('resume');
  await client.until(s => s.phase === 'Ready' && studio.metrics().activeStreams === 1, 'online after restart');
  assert.equal(boots(studio), 1);
  verifyProjection(await client.projection(), studio);
  console.log(JSON.stringify({ afterReconnect: studio.metrics().endpoints, sameRows: true }));
}

export async function journal({ client, studio }) {
  const before = await client.committed();
  const pin = studio.orderedTasks()[3];
  await client.command('pause');
  studio.offline();
  const attempts = requests(studio);
  await client.command('hide', true);
  await client.command('status', 'At a review');
  await client.command('pin', `task:${pin.taskId}`);
  const saved = await client.committed();
  assert.notEqual(saved.generation, before.generation);
  assert.ok(saved.hideSubtasks && saved.pendingSync && saved.sidebarPending && saved.statusSaving);
  assert.equal(requests(studio), attempts);
  const { first } = await restart(client, studio);
  assert.equal(first.hideSubtasks, true);
  assert.equal(first.pendingSync, true);
  assert.equal(first.sidebarPending, true);
  assert.equal(first.statusSaving, true);
  assert.equal(first.statusText, 'At a review');
  studio.offline(false);
  await client.command('resume');
  const synced = await client.until(s => s.phase === 'Ready' && !s.saving && !s.statusSaving && !s.sidebarSaving && s.committed,
    'durable edits acknowledged');
  assert.ok(!synced.sidebarError && !synced.saveError && !synced.statusError);
  const result = studio.snapshot();
  assert.equal(result.profile.status.text, 'At a review');
  assert.equal(result.userSettings.find(x => x.key === 'sidebar.hideSubtasks').value, true);
  assert.equal(result.sidebar.entries[0].item, `task:${pin.taskId}`);
  for (const op of ['status', 'write', 'layout']) assert.equal(studio.metrics().operations[op].commits, 1);
  console.log(JSON.stringify({ journalCommits: studio.metrics().operations, persisted: saved.pendingSync }));
  const projection = await client.projection();
  assert.equal(projection.rows[0].id, pin.taskId);
  studio.offline();
  const last = await restart(client, studio);
  assert.equal(last.first.pendingSync, false);
  assert.equal(last.first.sidebarPending, false);
  assert.deepEqual((await client.projection()).rows, projection.rows);
}

export async function remoteChanges({ client, studio }) {
  await client.committed();
  await client.command('pause');
  studio.offline();
  await client.command('hide', true);
  await client.committed();
  const delta = studio.offlineChanges({ value: false });
  const { first } = await restart(client, studio);
  assert.equal(first.hideSubtasks, true);
  assert.equal(first.sendReceipts, true);
  assert.equal(first.cursor, delta.before);
  const pending = studio.holdNext('events');
  studio.offline(false);
  await client.command('resume');
  await entered(pending, 'background reconciliation');
  assert.equal(studio.metrics().operations.write, undefined, 'no premature upload');
  pending.release();
  await client.until(s => s.phase === 'Ready' && s.cursor === studio.metrics().cursor && !s.pendingSync && !s.saving && s.committed,
    'post-conflict position');
  const deadline = performance.now() + 5000;
  while (!(await client.projection()).rows.some(r => r.id === delta.insertedId) && performance.now() < deadline) await delay(25);
  const current = await client.committed();
  assert.equal(current.sendReceipts, false);
  assert.equal(current.hideSubtasks, studio.snapshot().userSettings.find(x => x.key === 'sidebar.hideSubtasks').value);
  assert.ok((studio.metrics().operations.write?.commits ?? 0) <= 1);
  const projection = await client.projection();
  assert.ok(projection.rows.some(r => r.id === delta.insertedId));
  assert.ok(!projection.rows.some(r => r.id === delta.removedId));
  verifyProjection(projection, studio);
}

export async function switches({ client, studio, fixture }) {
  const orbit = fixture.server('Orbit');
  const a = await client.prepare('Studio');
  const b = await client.prepare('Orbit');
  await client.committed();
  await b();
  await client.until(s => s.restored && s.server === 'Orbit' && s.committed, 'saved Orbit');
  studio.offline();
  orbit.offline();
  const starts = [requests(studio), requests(orbit)];
  for (const [activate, server, label] of [[a, studio, 'Studio'], [b, orbit, 'Orbit'], [a, studio, 'Studio']]) {
    const empty = await activate({ paused: true });
    assert.equal(empty.rowCount, 0);
    const first = await client.restored();
    assert.equal(first.server, label);
    assert.equal(first.theme, label === 'Studio' ? 'dark' : 'system');
    verifyProjection(await client.projection(), server);
  }
  assert.deepEqual([requests(studio), requests(orbit)], starts);
}
