import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { restart } from './offline.mjs';
import { entered } from './recovery.mjs';

export async function revoked({ client, studio }) {
  await client.committed();
  // A resource-specific 403 must not clear this member's entire local workspace.
  studio.failNext('devices', 403, 'forbidden');
  await client.command('devices', true);
  const denied = await client.until(s => s.devicesFailed, 'ordinary device refusal');
  assert.ok(denied.restored && denied.rowCount > 0);
  await client.command('devices', false);
  const stale = studio.holdNext('search');
  try {
    await client.command('search', 'design');
    await entered(stale, 'search before revocation');
    studio.failNext('devices', 403, 'server_banned');
    await client.command('devices', true);
    const cleared = await client.until(s => s.phase === 'Failed' && !s.restored, 'server admission withdrawn', 2500);
    assert.equal(cleared.rowCount, 0);
    assert.equal(cleared.theme, 'system');
    assert.equal(await client.command('access'), 'unavailable');
  } finally { stale.release(); }
  await delay(50);
  const after = await client.state();
  assert.deepEqual(after.hits, []);
  assert.equal(after.rowCount, 0);
  studio.offline();
  const attempts = studio.metrics().operations;
  await client.relaunch({ paused: true });
  const cold = await client.until(s => s.checked, 'revoked checkpoint missing', 3000);
  assert.equal(cold.restored, false);
  assert.equal(cold.rowCount, 0);
  assert.deepEqual(await client.command('first'), {});
  assert.deepEqual(studio.metrics().operations, attempts, 'no restore requests on a paused scope');
}

export async function portraits({ client, studio }) {
  const saved = await client.committed();
  const { tasks, teammates } = studio.snapshot();
  const rows = await client.command('rows');
  const task = ordinal => rows.find(row => row.id === tasks[ordinal - 1].id);
  assert.equal(rows.length, 13);
  for (let i = 1; i <= tasks.length; i++) {
    const owner = teammates[(i - 1) % 2];
    assert.equal(task(i).owner_id, owner.id);
    assert.equal(task(i).owner_name, owner.name);
  }
  assert.equal(task(5).emoji, tasks[4].avatar.emoji);
  assert.equal(task(6).avatar, tasks[5].avatar.thumbhash);
  const depths = rows.filter(row => row.depth > 0).map(row => row.depth);
  assert.deepEqual(depths, [1, 2, 2, 1, 1]);
  studio.offline();
  const { first } = await restart(client, studio);
  assert.equal(first.generation, saved.generation);
  assert.deepEqual(await client.command('rows'), rows);
}
