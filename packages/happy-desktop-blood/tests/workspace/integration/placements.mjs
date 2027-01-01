import assert from 'node:assert/strict';
import { entered } from './recovery.mjs';
import { restart } from './offline.mjs';

const count = server => server.metrics().operations.layout?.requests ?? 0;
const commits = server => server.metrics().operations.layout?.commits ?? 0;
const saved = server => server.snapshot().sidebar;
const task = (server, ordinal) => `task:${server.snapshot().tasks[ordinal - 1].id}`;
const send = (client, command, intent) => client.command(command, JSON.stringify(intent));

async function inspect(client, server) {
  const state = await client.state();
  const layout = saved(server);
  assert.equal(state.sidebarRevision, layout.revision);
  const space = (await client.command('spaces')).find(s => s.id === state.space);
  const widgets = layout.spaces.find(s => s.id === state.space).widgets;
  assert.deepEqual(space.widgets.map(w => [w.id, w.kind]), widgets.map(w => [w.id, w.kind]));
  const all = await client.command('rows');
  const rows = all.slice(space.row_start, space.row_end);
  const top = rows.filter(r => !r.depth && r.item);
  const visible = layout.entries.filter(e => e.spaceId === state.space);
  assert.deepEqual(top.map(r => [r.item, r.section ?? null]), visible.map(e => [e.item, e.widgetId]));
  for (const group of [...layout.folders, ...layout.splits]) {
    const children = rows.filter(r => r.parent_id === group.id && r.depth === 1);
    assert.deepEqual(children.map(r => r.item), group.items);
  }
  return rows;
}

async function capture(client, fields) {
  const { space, sidebarRevision: revision } = await client.state();
  return { space, revision, ...fields };
}

async function move(client, studio, fields, hold = false) {
  const intent = await capture(client, fields);
  const before = count(studio);
  for (let i = 0; i < 3; i++) assert.equal(await send(client, 'preview', intent), true, `preview ${fields.kind}`);
  assert.equal(count(studio), before, 'preview cannot submit an edit');
  const gate = hold && studio.holdNext('layout');
  try {
    assert.equal(await send(client, 'drop', intent), true, `drop ${fields.kind}`);
    if (gate) {
      await entered(gate, 'delayed drop');
      assert.equal(await send(client, 'drop', intent), false);
      assert.equal(count(studio), before + 1);
    }
  } finally { if (gate) gate.release(); }
  await client.until(s => !s.sidebarSaving && s.sidebarRevision > intent.revision, `applied ${fields.kind}`, 4000);
  assert.equal(count(studio), before + 1);
  assert.equal(commits(studio), before + 1);
  await inspect(client, studio);
  return intent;
}

export async function placements({ client, studio }) {
  const item = n => task(studio, n);
  await client.committed();
  const folder = saved(studio).folders[0].id;
  await inspect(client, studio);
  const unchanged = await capture(client, { kind: 'move', item: item(1), widget: 'large' });
  assert.equal(await send(client, 'preview', unchanged), false);
  assert.equal(await send(client, 'drop', unchanged), false);
  const full = await capture(client, { kind: 'move', item: item(6), widget: 'large' });
  assert.equal(await send(client, 'preview', full), false);
  assert.equal(count(studio), 0);
  const original = await move(client, studio, { kind: 'move', item: item(6), widget: 'pin' }, true);
  assert.equal(await send(client, 'drop', original), false, 'a stale pickup cannot rebase');
  await move(client, studio, { kind: 'move', item: item(5), widget: 'empty' });
  await move(client, studio, { kind: 'move', item: item(1), widget: 'large', after: item(2) });
  await move(client, studio, { kind: 'move', item: item(8), widget: 'small', after: item(10) });
  await move(client, studio, { kind: 'reorder', widget: 'small' });
  await move(client, studio, { kind: 'folder', item: item(5), target: folder });
  await move(client, studio, { kind: 'move', item: item(5), widget: 'pin' });
  await move(client, studio, { kind: 'leading', item: item(5), target: item(16) });
  await move(client, studio, { kind: 'move', item: item(16), widget: 'small' });
  await move(client, studio, { kind: 'hide', item: item(20) });
  const ordered = await inspect(client, studio);
  await client.committed();
  const before = count(studio);
  studio.offline();
  await restart(client, studio);
  assert.deepEqual(await inspect(client, studio), ordered);
  assert.equal(count(studio), before);
  console.log(JSON.stringify({ placementRequests: before, placementCommits: commits(studio), savedRows: ordered.length }));
}

export async function interrupted({ client, studio }) {
  await client.committed();
  const item = task(studio, 6);
  const intent = await capture(client, { kind: 'move', item, widget: 'pin' });
  studio.failNext('layout', 400, 'invalid_request');
  assert.equal(await send(client, 'drop', intent), true);
  await client.until(s => s.sidebarError && !s.sidebarSaving, 'explicit rejection');
  assert.equal(commits(studio), 0);
  await inspect(client, studio);
  await client.command('pause');
  studio.offline();
  assert.equal(await send(client, 'drop', intent), true);
  await client.committed();
  assert.equal(count(studio), 1);
  const pending = await restart(client, studio);
  assert.equal(pending.first.sidebarPending, true);
  studio.loseNextAck('layout');
  studio.offline(false);
  await client.command('resume');
  await client.until(s => s.phase === 'Ready' && !s.sidebarSaving && s.sidebarRevision === intent.revision + 1 && s.committed,
    'reconciliation after lost reply');
  const endpoint = studio.metrics().endpoints['POST /v0/sidebar/entries/move'];
  assert.equal(endpoint.distinctMutations, 2, 'one refused attempt, one durable intent');
  assert.equal(studio.metrics().operations.layout.lostAcks, 1);
  assert.equal(commits(studio), 1);
  const rows = await inspect(client, studio);
  assert.equal(rows.find(row => row.item === item).section, 'pin');
}
