import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { envelope } from '../fixture/workspace.mjs';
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
  await client.committed();
  const held = studio.holdNext('events');
  assertEmpty(await client.relaunch());
  await entered(held, 'background catch-up');
  const first = await client.command('first');
  assert.equal(first.phase, 'Reconnecting');
  assert.equal(first.theme, 'light');
  assert.equal(first.rowCount, initial.rowCount + 1);
  held.release();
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
    const activate = await client.prepare('Orbit');
    const switching = await activate();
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

  // A native server switch retains the checkpoint. Explicit hosted logout
  // revokes it, so a new hosted login must start with a fresh bootstrap.
  const operation = target === 'mac' ? 'events' : 'bootstrap';
  const read = studio.holdNext(operation);
  await client.connect('Studio');
  await entered(read, `delayed ${operation}`);
  if (target === 'web') assertEmpty(await client.state());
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

export async function preload({ studio, client, initialMentions: next }) {
  const pages = () => studio.metrics().endpoints['GET /v0/conversation-reads']?.requests ?? 0;
  await entered(next, 'optional mention page');
  const first = await client.command('first');
  assert.equal(first.restored, true);
  assert.equal(first.phase, 'Ready');
  assert.equal(first.theme, 'dark');
  assert.equal(first.hideSubtasks, true);
  assert.equal(first.rowCount, 83);
  assert.equal(first.account, 'Avery Chen');
  assert.equal(first.server, client.holdSession ? 'studio' : 'Studio');
  assert.equal(first.space, 'home');
  assert.equal(first.devicesAvailable, true);
  assert.equal(studio.metrics().endpoints['GET /v0/me/devices'], undefined);
  assert.equal((await client.projection()).rows.length, 80);

  // The delayed page has one mention. Deliver a newer count over the stream first.
  const item = studio.orderedTasks()[2];
  const agentId = item.agentId;
  const read = { agentId, taskId: item.taskId, userId: studio.snapshot().profile.userId,
    readAt: null, seenAt: null, readMessageId: null, firstMentionId: 'm10000000000000000000003', mentions: 7 };
  await client.until(() => studio.metrics().activeStreams === 1, 'live updates before optional mentions');
  studio.publish([envelope(studio.sequence() + 1, 'conversation.read.updated', { agentId, read })]);
  await client.until(s => s.cursor === studio.metrics().cursor, 'newer mention count');
  assert.equal((await client.projection()).rows[2].unread, 7);
  next.release();
  await client.until(() => pages() === 2, 'remaining optional mentions');
  // The listener can count a request before the store receives its response.
  const deadline = performance.now() + 5000;
  while ((await client.projection()).rows[4].unread !== 1 && performance.now() < deadline) await delay(15);
  verifyProjection(await client.projection(), studio);
  assert.deepEqual(await client.command('first'), first);
}

export async function devices({ client, studio }) {
  const count = () => studio.metrics().endpoints['GET /v0/me/devices']?.requests ?? 0;
  assert.equal(count(), 0);
  studio.failNext('devices');
  await client.command('devices', true);
  await client.until(s => s.devicesFailed, 'device failure');
  assert.equal(count(), 1);
  await client.command('devices', false);
  const gate = studio.holdNext('devices');
  await client.command('devices', true);
  await entered(gate, 'devices');
  await client.command('devices', true);
  assert.equal(count(), 2);
  await client.command('devices', false);
  gate.release();
  await delay(50);
  assert.equal((await client.state()).devices, 0);
  await client.command('devices', true);
  await client.until(s => s.devices === 1, 'retry device page');
  assert.equal(count(), 3);
  assert.equal((await client.command('devices', false)).devices, 0);
  assert.equal((await client.command('devices', true)).devices, 1);
  assert.equal(count(), 3);
  await client.command('devices', false);
}

export async function sharedOrigin({ client, fixture, studio }) {
  assert.equal((await client.command('first')).theme, 'dark');
  const late = studio.holdNext('search');
  await client.command('search', 'design');
  await entered(late, 'Avery search');
  assertEmpty(await client.reset());
  const mine = fixture.server('MinaStudio');
  const boot = mine.holdNext('bootstrap');
  assertEmpty(await client.connect('MinaStudio'));
  await entered(boot, 'second Studio membership');
  late.release();
  assertEmpty(await client.state());
  boot.release();
  await client.until(s => s.restored, 'Mina on the same host');
  const first = await client.command('first');
  assert.equal(first.account, 'Mina Park');
  // The hosted controller identifies a server by its origin's lower-case handle.
  assert.equal(first.server, 'studio');
  assert.equal(first.theme, 'system');
  assert.deepEqual(first.hits, []);
  verifyProjection(await client.projection(), mine);
  await client.reset();
}

export async function profile({ client, studio }) {
  const bootstrap = () => studio.metrics().endpoints['GET /v0/bootstrap/desktop'].requests;
  const initial = await client.state();
  assert.equal(initial.avatarRevision, studio.snapshot().config.node.avatar.thumbhash);
  for (const mode of ['replacement', 'missing', 'original']) {
    studio.avatar(mode);
    const expected = studio.snapshot().config.node.avatar?.thumbhash ?? '';
    await client.until(s => s.avatarRevision === expected, `server picture ${mode}`);
  }
  assert.equal(studio.metrics().endpoints['GET /v0/config'].requests, 3);
  assert.equal(bootstrap(), 1);
  await client.command('status', 'Preparing a review');
  await client.until(s => !s.statusSaving && !s.statusError && s.statusText === 'Preparing a review', 'status save');
  await delay(350);
  assert.equal(bootstrap(), 1, 'no refresh for a matching status mutation');
  await client.command('status', '');
  await client.until(s => !s.statusSaving && !s.statusError && s.statusText === '', 'status cleared');
  assert.equal(studio.snapshot().profile.status, null);
}

export async function continuity({ client, studio }) {
  for (const mismatch of ['instance', 'member']) {
    const prior = await client.state();
    const start = studio.metrics().endpoints['GET /v0/bootstrap/desktop'].requests;
    studio.mismatchNext(mismatch);
    const held = studio.holdNext('bootstrap');
    const inserted = studio.insertActivity(`New item ${mismatch}`);
    await entered(held, mismatch);
    const retry = studio.holdNext('bootstrap');
    held.release();
    await entered(retry, `${mismatch} retry`);
    const blocked = await client.state();
    assert.equal(blocked.account, prior.account);
    assert.equal(blocked.rowCount, prior.rowCount);
    assert.ok(!(await client.projection()).rows.some(r => r.id === inserted));
    retry.release();
    await client.until(s => s.phase === 'Ready' && s.rowCount === prior.rowCount + 1 && studio.metrics().activeStreams === 1,
      `${mismatch} recovery`);
    assert.equal(studio.metrics().endpoints['GET /v0/bootstrap/desktop'].requests, start + 2);
    verifyProjection(await client.projection(), studio);
  }
}
