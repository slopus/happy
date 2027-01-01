import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { entered, verifyProjection } from './recovery.mjs';

function assertEmpty(state) {
  assert.equal(state.rowCount, 0);
  assert.equal(state.restored, false);
  assert.equal(state.query, '');
  assert.deepEqual(state.hits, []);
  assert.equal(state.feedUnread, 0);
  assert.equal(state.saving, false);
}

export async function settings({ studio, client }) {
  const key = 'PUT /v0/user-settings/sidebar.hideSubtasks';
  const writes = () => studio.metrics().endpoints[key]?.requests ?? 0;
  const initial = await client.state();
  assert.equal(initial.theme, 'dark');
  assert.equal(initial.hideSubtasks, false);
  await client.command('hide', false);
  assert.equal(writes(), 0);
  studio.failNext('write', 400, 'invalid_setting');
  await client.command('hide', true);
  const rolledBack = await client.until(s => !s.saving && s.saveError, 'refused preference rollback');
  assert.equal(rolledBack.hideSubtasks, false);
  assert.equal(writes(), 1);
  studio.failNext('write', 503);
  await client.command('hide', true);
  await client.until(s => s.hideSubtasks && !s.saving && !s.saveError, 'preference retry');
  assert.equal(writes(), 3);
  await client.command('hide', true);
  await delay(50);
  assert.equal(writes(), 3, 'unchanged preference');

  // The snapshot now contains the previous setting. A live update and a newer
  // local change must not be lost when the older snapshot finally arrives.
  const refresh = studio.holdNext('bootstrap');
  const inserted = studio.insertActivity();
  await entered(refresh, 'sidebar');
  await client.command('hide', false);
  await client.until(s => !s.hideSubtasks && !s.saving && !s.saveError, 'newer local preference');
  refresh.release();
  const updated = await client.until(s => s.rowCount === initial.rowCount + 1, 'new activity');
  assert.equal(updated.hideSubtasks, false);
  assert.equal((await client.projection()).rows[1].id, inserted);
  await client.command('theme', 'light');
  await client.until(s => s.theme === 'light' && !s.saving && !s.saveError, 'theme save');
  const boot = studio.holdNext('bootstrap');
  const loading = await client.relaunch();
  assertEmpty(loading);
  await entered(boot, 'restore');
  assert.notEqual((await client.state()).phase, 'Ready');
  boot.release();
  const restored = await client.until(s => s.phase === 'Ready', 'preference restore');
  assert.equal(restored.theme, 'light');
  assert.equal(restored.hideSubtasks, false);
  assert.equal(restored.rowCount, initial.rowCount + 1);
}

export async function sessions({ studio, fixture, client }, target) {
  const search = studio.holdNext('search');
  const write = studio.holdNext('write');
  await client.command('search', 'design');
  await client.command('hide', true);
  await Promise.all([entered(search, 'late search'), entered(write, 'late preference')]);
  if (target === 'mac') {
    const switching = await client.connect('Orbit');
    assertEmpty(switching);
    const orbit = await client.until(s => s.phase === 'Ready' && s.server === 'Orbit', 'Orbit');
    assert.equal(orbit.theme, 'system');
    assert.equal(orbit.hideSubtasks, false);
    verifyProjection(await client.projection(), fixture.server('Orbit'));
  } else {
    // Hosted server boundaries coincide with the lifetime of the browser page.
    assertEmpty(await client.reset());
  }
  search.release();
  write.release();
  await delay(100);
  const after = await client.state();
  assert.deepEqual(after.hits, []);
  assert.equal(after.hideSubtasks, false);
  assert.equal(after.saving, false);
  if (target === 'mac') verifyProjection(await client.projection(), fixture.server('Orbit'));
  else assertEmpty(after);

  const read = studio.holdNext('bootstrap');
  await client.connect('Studio');
  await entered(read, 'delayed snapshot');
  assertEmpty(await client.reset());
  if (target === 'mac') {
    await client.connect('Harbor');
    const mina = await client.until(s => s.phase === 'Ready' && s.server === 'Harbor', 'Mina sign-in');
    assert.equal(mina.account, 'Mina Park');
    assert.equal(mina.theme, 'system');
  }
  read.release();
  await delay(100);
  if (target === 'mac') verifyProjection(await client.projection(), fixture.server('Harbor'));
  else assertEmpty(await client.state());
  assertEmpty(await client.reset());
}
