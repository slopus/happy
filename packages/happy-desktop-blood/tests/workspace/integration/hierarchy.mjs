import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { entered } from './recovery.mjs';
import { restart } from './offline.mjs';

async function row(client, id, expected) {
  const end = performance.now() + 2500;
  let result;
  do {
    result = (await client.command('rows')).find(r => r.id === id || r.agent_id === id);
    if (result && Object.entries(expected).every(([key, value]) => result[key] === value)) return result;
    await delay(12);
  } while (performance.now() < end);
  assert.ok(result, 'missing typed row');
  for (const [key, value] of Object.entries(expected)) assert.equal(result[key], value, `${result.title} ${key}`);
}

const synced = (client, studio) => client.until(s => s.cursor === studio.metrics().cursor && s.committed,
  'saved changes through latest event', 4500);

function counts(studio) {
  const { operations } = studio.metrics();
  return Object.fromEntries(['bootstrap', 'events', 'repositories', 'health', 'profile', 'write'].map(op =>
    [op, operations[op]?.requests ?? 0]));
}

function oneBatch(studio) {
  const calls = studio.timings();
  const stream = calls.find(call => call.op === 'stream');
  const batch = calls.filter(call => call.op === 'repositories');
  assert.equal(batch.length, 1);
  assert.ok(stream.sentMs !== null && batch[0].startedMs >= stream.sentMs, 'aggregate precedes stream handshake');
  assert.equal(studio.metrics().operations.bootstrap.requests, 1);
  assert.equal(studio.metrics().endpoints.unknown, undefined);
}

export async function lineRestore({ client, studio, fixture }) {
  const { tasks } = studio.snapshot();
  const quest = tasks[1], mixed = tasks[2];
  const projection = async (insertions, deletions) => {
    await row(client, quest.id, { content_kind: 'quest', insertions: 110000, deletions: 0 });
    await row(client, mixed.id, { insertions, deletions });
    assert.equal(await client.command('privacy', tasks[8].id), 'shared');
    assert.equal(await client.command('privacy', tasks[10].id), 'private');
  };
  await projection(249, 88);
  oneBatch(studio);
  const change = studio.lines(3, 310, 97);
  await projection(310, 97);
  const before = await synced(client, studio);
  oneBatch(studio);
  const session = client.holdSession?.();
  const gate = fixture.holdAll();
  try {
    await client.relaunch();
    await client.restored();
    if (session) await entered(session, 'hosted session recheck');
    const first = await client.command('first');
    assert.equal(first.generation, before.generation);
    assert.equal(first.cursor, change[0].cursor);
    assert.equal(first.theme, 'dark');
    assert.equal(first.activityCurrent, false);
    await projection(310, 97);
    assert.equal(studio.metrics().operations.repositories.requests, 1);
    if (session) assert.equal(counts(studio).events, 0);
  } finally { session?.release(); gate.release(); }
  await client.until(s => s.phase === 'Ready' && s.activityCurrent && studio.metrics().activeStreams === 1,
    'live stream on saved workspace');
  await projection(310, 97);
  studio.lines(3, null);
  await synced(client, studio);
  await projection(0, 0);
  await synced(client, studio);
  studio.offline();
  await restart(client, studio);
  await projection(0, 0);
  assert.equal(studio.metrics().operations.bootstrap.requests, 1);
  assert.equal(studio.metrics().operations.repositories.requests, 2);
  assert.equal(counts(studio).health + counts(studio).profile, 0, 'passive restore needs no write proof');
  console.log(JSON.stringify({ mixedLines: [249, 88], restoredWithHttpHeld: [310, 97], deletedAfterRestart: true,
    endpoints: studio.metrics().endpoints }));
}

export async function staleLines({ client, studio, repositories }) {
  const { tasks } = studio.snapshot();
  try {
    await entered(repositories, 'aggregate checkout snapshot');
    oneBatch(studio);
    const ready = await client.state();
    assert.ok(ready.restored && ready.activityCurrent);
    const old = studio.lines(3, 310, 97);
    await synced(client, studio);
    studio.lines(3, null);
    await synced(client, studio);
    studio.replay(old);
  } finally { repositories.release(); }
  await row(client, tasks[1].id, { insertions: 110000, deletions: 0 });
  await row(client, tasks[2].id, { insertions: 0, deletions: 0 });
  await synced(client, studio);
  oneBatch(studio);
  const times = studio.timings();
  const aggregate = times.find(t => t.op === 'repositories');
  assert.ok(aggregate.sentMs > aggregate.readyMs);
  console.log(JSON.stringify({ deletedBeforeOldReply: true, initialAggregateRequests: 1, staleBatchMs: aggregate.sentMs - aggregate.readyMs }));
}

export async function readMatrix({ client, studio }) {
  const { tasks, messagingChannels } = studio.snapshot();
  const quest = tasks[1], child = quest.agent.subtasks[0], deep = child.subtasks[1];
  const channel = messagingChannels[0].channel.id;
  const indicators = id => client.command('indicators', id);
  const changes = [];
  async function set(target, mark, expected) {
    const batch = studio.readState(target, mark);
    assert.ok(batch.length, `${target} ${mark} must cause a transition`);
    await client.until(s => s.cursor === studio.metrics().cursor && s.serverUnread === expected && s.committed,
      `${target} ${mark} server unread ${expected}`, 4000);
    const { bootstrap, repositories } = counts(studio);
    changes.push({ target, mark, events: batch.map(event => event.type), bootstrap, repositories });
  }
  const ready = await client.committed();
  assert.ok(!ready.subtaskUnread && !ready.serverUnread);
  await row(client, deep.id, { depth: 2, unread: 0 });
  await set('quest', 'new_messages', true);
  await row(client, quest.id, { unread: 1 });
  await set('quest', 'read', false);
  await set('child', 'turn_finished', false);
  await row(client, child.id, { unread: 1 });
  await client.command('subtaskUnread', true);
  await client.until(s => s.subtaskUnread && s.serverUnread && s.committed, 'locally enabled subtask unread');
  await set('deep', 'turn_finished', true);
  await set('child', 'read', true);
  await row(client, deep.id, { depth: 2, unread: 1 });
  assert.deepEqual(await indicators(deep.id), [false, false]);
  await set('deep', 'read', false);
  await set('deep', 'mention', true);
  await row(client, deep.id, { unread: 1 });
  assert.deepEqual(await indicators(deep.id), [true, false]);
  await row(client, quest.id, { unread: 1, unread_mentioned: true });
  studio.offline();
  const { first } = await restart(client, studio);
  assert.ok(first.subtaskUnread && first.serverUnread);
  assert.deepEqual(await indicators(deep.id), [true, false]);
  studio.offline(false);
  await client.command('resume');
  await client.until(s => s.activityCurrent && s.phase === 'Ready', 'return from saved mention');
  await set('quest', 'read', false);
  assert.deepEqual(await indicators(deep.id), [false, false]);
  await set('channel', 'manual', true);
  await set('channel', 'mute', false);
  assert.deepEqual(await indicators(channel), [false, true]);
  await set('channel', 'unmute', true);
  await set('channel', 'read', false);
  assert.equal(studio.metrics().operations.write, undefined);
  console.log(JSON.stringify({ restoredMention: true, depth: 2, subtaskSettingWrites: 0,
    channelMarkMuted: true, changes, endpoints: studio.metrics().endpoints }));
  assert.equal(counts(studio).bootstrap, 1, 'read and mute notifications do not require a new snapshot');
  assert.equal(counts(studio).repositories, 2, 'one checkout batch per connection');
}

export async function pendingProof({ client, studio }, mismatch) {
  await client.committed();
  await client.command('pause');
  await client.command('hide', true);
  const saved = await client.committed();
  assert.ok(saved.pendingSync && saved.hideSubtasks);
  if (mismatch) studio.mismatchNext(mismatch);
  const session = client.holdSession?.();
  const events = studio.holdNext('events');
  const health = studio.holdNext('health');
  const profile = studio.holdNext('profile');
  const before = counts(studio);
  assert.equal(before.health + before.profile + before.write, 0);
  try {
    await client.relaunch();
    await client.restored();
    const first = await client.command('first');
    assert.ok(first.hideSubtasks && first.pendingSync && !first.activityCurrent);
    if (session) {
      await entered(session, 'hosted account verification');
      assert.deepEqual(counts(studio), before);
      session.release();
    }
    await entered(events, 'event catch-up');
    const held = counts(studio);
    assert.equal(held.write + held.profile + held.health, 0);
    events.release();
    // The two calls must be concurrent. Neither answer alone authorizes a write.
    await Promise.all([entered(health, 'server identity'), entered(profile, 'membership')]);
    assert.equal(counts(studio).write, 0);
    const firstReply = mismatch === 'health' ? 'profile' : 'health';
    (firstReply === 'profile' ? profile : health).release();
    await client.until(() => studio.timings().some(t => t.op === firstReply && t.doneMs !== null), 'first proof response');
    assert.equal(counts(studio).write, 0);
  } finally {
    session?.release(); events.release(); health.release(); profile.release();
  }
  if (mismatch) {
    const denied = await client.until(s => s.phase === 'Failed' && !s.restored, 'identity mismatch clears the saved scope');
    assert.equal(denied.rowCount, 0);
    assert.equal(denied.pendingSync, false);
    assert.equal(await client.command('access'), 'unavailable');
    assert.equal(counts(studio).write, 0);
    console.log(JSON.stringify({ mismatch, suppressedWrite: true, requests: counts(studio) }));
    return;
  }
  await client.until(s => s.phase === 'Ready' && s.committed && !s.pendingSync && !s.saving && s.hideSubtasks,
    'one confirmed saved preference after identity checks');
  const result = counts(studio);
  console.log(JSON.stringify({ pendingProof: result, hostedSessionHeld: !!session, endpoints: studio.metrics().endpoints }));
  for (const key of ['bootstrap', 'events', 'health', 'profile', 'write']) assert.equal(result[key], 1, key);
  assert.equal(studio.snapshot().userSettings.find(x => x.key === 'sidebar.hideSubtasks')?.value, true);
}
