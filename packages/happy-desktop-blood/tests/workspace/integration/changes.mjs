import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { restart } from './offline.mjs';
import { entered } from './recovery.mjs';

export async function conditionalProfile({ client, studio }) {
  const prior = await client.committed();
  assert.ok(prior.titleShimmer);
  assert.equal(prior.profileName, 'Avery Chen');
  assert.equal(prior.profileVersion, studio.snapshot().profile.version);
  const localName = 'Avery Studio';
  await client.command('pause');
  studio.offline();
  await client.command('shimmer', false);
  await client.command('profile', localName);
  const saved = await client.committed();
  assert.equal(saved.profileName, localName);
  assert.equal(saved.profilePending, true);
  assert.equal(saved.titleShimmer, false);
  const { first } = await restart(client, studio);
  assert.equal(first.profileName, localName);
  assert.equal(first.profileVersion, prior.profileVersion);
  assert.equal(first.profileSaving, true);
  assert.equal(first.profilePending, true);
  assert.equal(first.titleShimmer, false);
  assert.equal(studio.metrics().operations.profileWrite, undefined);
  const gate = studio.holdNext('profileWrite');
  try {
    studio.offline(false);
    await client.command('resume');
    await entered(gate, 'conditional profile save');
    assert.equal(studio.snapshot().profile.name, localName);
    assert.equal((await client.state()).titleShimmer, false);
  } finally { gate.release(); }
  const synced = await client.until(s => s.phase === 'Ready' && !s.profileSaving && !s.profilePending && s.committed,
    'conditional profile save acknowledgment');
  assert.equal(synced.profileError, false);
  assert.equal(synced.profileName, localName);
  assert.equal(synced.profileVersion, studio.snapshot().profile.version);
  assert.notEqual(synced.profileVersion, prior.profileVersion);
  const metrics = studio.metrics();
  const patch = metrics.endpoints['PATCH /v0/profile'];
  assert.equal(patch.requests, 1);
  assert.equal(patch.conditionalRequests, 1);
  assert.equal(patch.distinctMutations, 1);
  assert.equal(metrics.operations.profileWrite.commits, 1);
  assert.equal(metrics.operations.write, undefined, 'device shimmer must not create a server setting');
  studio.offline();
  const final = await restart(client, studio);
  assert.equal(final.first.titleShimmer, false);
  assert.equal(final.first.profileName, localName);
  assert.equal(final.first.profilePending, false);
  console.log(JSON.stringify({ conditionalProfile: patch, shimmerWrites: 0, offlineRestarts: 2 }));
}

async function findRow(client, title, expected) {
  const deadline = performance.now() + 2000;
  let row;
  do {
    row = (await client.command('rows')).find(r => r.title === title);
    if (row && Object.entries(expected).every(([key, value]) => row[key] === value)) return row;
    await delay(12);
  } while (performance.now() < deadline);
  assert.ok(row, 'missing activity row');
  for (const [key, value] of Object.entries(expected)) assert.equal(row[key], value, `${title} ${key}`);
}

export async function stoppedActivity({ client, studio }) {
  const title = 'Check keyboard shortcuts';
  await client.until(s => s.activityCurrent, 'authorized live activity');
  studio.activity('root', 'idle');
  const active = studio.activity('child', 'thinking');
  await findRow(client, title, { running: true, waiting: false, awaiting_input: false });
  studio.activity('child', 'running_tools', { waiting: true });
  await findRow(client, title, { running: true, waiting: true });
  studio.activity('child', 'running_tools', { waiting: false, question: true });
  await findRow(client, title, { running: true, waiting: false, awaiting_input: true });
  studio.activity('child', 'working', { question: false });
  await findRow(client, title, { running: true, awaiting_input: false });
  await client.until(s => s.committed && s.cursor === studio.metrics().cursor, 'persisted running row');
  await client.command('pause');
  studio.offline();
  const { first } = await restart(client, studio);
  assert.equal(first.activityCurrent, false, 'offline activity cannot start motion');
  studio.activity('child', 'idle');
  const gate = studio.holdNext('stream');
  try {
    studio.offline(false);
    await client.command('resume');
    await entered(gate, 'stream after offline completion');
    assert.equal((await client.state()).activityCurrent, false);
    await findRow(client, title, { running: false, waiting: false, awaiting_input: false });
  } finally { gate.release(); }
  const current = await client.until(s => s.activityCurrent && s.cursor === studio.metrics().cursor, 'stream after completion');
  await replay(client, studio, active);
  const final = await client.state();
  assert.equal(final.cursor, current.cursor);
  assert.equal(final.rowsRevision, current.rowsRevision);
  await findRow(client, title, { running: false, waiting: false, awaiting_input: false });
  assert.equal(studio.metrics().operations.bootstrap.requests, 1);
  console.log(JSON.stringify({ staleActivityFrames: active.length, resultingActivity: 'idle', activityHeldUntilHello: true }));
}

async function replay(client, studio, batch) {
  const total = (await client.metrics()).streamFrames + batch.length;
  studio.replay(batch);
  const deadline = performance.now() + 2500;
  while ((await client.metrics()).streamFrames < total && performance.now() < deadline) await delay(15);
  assert.ok((await client.metrics()).streamFrames >= total, 'old frames were delivered to the host');
  await delay(50);
}

export async function targetedPictures({ client, studio }) {
  const { tasks } = studio.snapshot();
  const visible = tasks[5], tail = tasks.at(-1);
  const image = async task => (await client.command('row', task.id))?.avatar;
  const saved = () => client.until(s => s.cursor === studio.metrics().cursor && s.committed, 'picture checkpoint');
  const before = await saved();
  assert.equal(before.rowCount, 5000);
  assert.equal(await image(visible), visible.avatar.thumbhash);
  assert.equal(await image(tail), tail.avatar.thumbhash);
  const early = studio.taskAvatar('replacement', 6);
  const updated = await saved();
  const replacement = early[0].payload.changes.avatar.thumbhash;
  assert.notEqual(replacement, visible.avatar.thumbhash);
  assert.equal(await image(visible), replacement);
  assert.equal(await image(tail), tail.avatar.thumbhash);
  await replay(client, studio, early);
  assert.equal((await client.state()).rowsRevision, updated.rowsRevision);
  studio.taskAvatar('original', 6);
  const newer = await saved();
  await replay(client, studio, early);
  assert.equal((await client.state()).rowsRevision, newer.rowsRevision);
  studio.staleTaskAvatar(early);
  const stale = await saved();
  assert.equal(await image(visible), visible.avatar.thumbhash);
  assert.equal(stale.rowsRevision, newer.rowsRevision, 'older resource version must not invalidate the latest row');
  assert.equal(studio.metrics().operations.bootstrap.requests, 1);
  studio.taskAvatar('replacement', 5000, { gap: true });
  await client.until(s => s.phase === 'Ready' && s.cursor === studio.metrics().cursor && s.committed &&
    studio.metrics().activeStreams === 1, 'picture recovery after cursor expiry');
  assert.equal(studio.metrics().operations.bootstrap.requests, 2);
  assert.equal(await image(visible), visible.avatar.thumbhash);
  assert.equal(await image(tail), replacement);
  studio.offline();
  const { first } = await restart(client, studio);
  assert.equal(first.rowCount, 5000);
  assert.equal(await image(visible), visible.avatar.thumbhash);
  assert.equal(await image(tail), replacement);
  console.log(JSON.stringify({ pictureRows: first.rowCount, initialAndRecovery: studio.metrics().operations.bootstrap.requests,
    offlineRequests: 0, pictureRevisionChanges: newer.rowsRevision - before.rowsRevision, endpoints: studio.metrics().endpoints }));
}

export async function legacyPage({ client, studio }) {
  const { tasks, messagingChannels, sidebar, config } = studio.snapshot();
  const offersLinks = config.featureFlags?.includes('links') ?? false;
  const keep = [`task:${tasks[3].id}`, `channel:${messagingChannels[0].channel.id}`, `link:${sidebar.links[0].id}`, `task:${tasks[4].id}`];
  async function check() {
    const rows = await client.command('rows');
    assert.ok(!rows.some(r => r.item === 'nav:pipelines' || r.id === 'nav:pipelines'));
    assert.deepEqual(rows.map(row => row.item).filter(item => keep.includes(item)), keep);
  }
  const synced = async () => {
    const revision = studio.snapshot().sidebar.revision;
    await client.until(s => s.sidebarRevision === revision && s.committed, 'current sidebar layout');
    await check();
  };
  await synced();
  assert.equal(sidebar.links[0].link.url, 'https://pipelines.example.invalid/');
  assert.equal(await client.command('linkReady', keep[2]), offersLinks);
  assert.equal(await client.command('linkReady', 'nav:pipelines'), false);
  studio.offline();
  studio.pipelineNav(false);
  const { first } = await restart(client, studio);
  assert.equal(first.sidebarRevision, sidebar.revision);
  await check();
  assert.equal(await client.command('linkReady', keep[2]), false);
  studio.offline(false);
  await client.command('resume');
  await client.until(s => s.phase === 'Ready' && studio.metrics().activeStreams === 1, 'stream on return');
  await synced();
  const old = studio.pipelineNav(true);
  await synced();
  studio.pipelineNav(false);
  await synced();
  await replay(client, studio, old);
  await synced();
  assert.equal(await client.command('linkReady', keep[2]), offersLinks);
  console.log(JSON.stringify({ legacyNavigation: 0, sameNameItems: 3, offersLinks, sidebarRevision: studio.snapshot().sidebar.revision }));
}
