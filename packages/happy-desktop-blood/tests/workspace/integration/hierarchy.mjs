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
  const gate = fixture.holdAll();
  try {
    await client.relaunch();
    await client.restored();
    const first = await client.command('first');
    assert.equal(first.generation, before.generation);
    assert.equal(first.cursor, change[0].cursor);
    assert.equal(first.theme, 'dark');
    await projection(310, 97);
    assert.equal(studio.metrics().operations.repositories.requests, 1);
  } finally { gate.release(); }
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
  async function set(target, mark, expected) {
    const batch = studio.readState(target, mark);
    assert.ok(batch.length, `${target} ${mark} must cause a transition`);
    await client.until(s => s.cursor === studio.metrics().cursor && s.serverUnread === expected && s.committed,
      `${target} ${mark} server unread ${expected}`, 4000);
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
    channelMarkMuted: true, endpoints: studio.metrics().endpoints }));
}
