import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createWorkspace, envelope, scopes } from './workspace.mjs';

// In-process probes can inspect frames a real client would have buffered or discarded.
function capture(t, options) {
  const fixture = createWorkspace(options);
  t.after(() => fixture.close());
  async function request(path, scope = scopes.Studio, body, method = body ? 'POST' : 'GET', headers = {}) {
    const res = Object.assign(new EventEmitter(), {
      chunks: [],
      writeHead(status, headers) { Object.assign(this, { status, headers }); return this; },
      write(data, done) { this.chunks.push(data); done?.(); },
      destroy() { this.destroyed = true; this.emit('close'); },
      end(data) { this.write(data); this.emit('close'); },
      json() { return JSON.parse(this.chunks[0]); },
    });
    const req = Object.assign(body ? [Buffer.from(JSON.stringify(body))] : [], { method, headers, url: `/v0/${path}` });
    await fixture.workspace(req, res, scope);
    return res;
  }
  return { fixture, studio: fixture.server('Studio'), request };
}

test('blocking every new HTTP request leaves the existing stream silent and connected', async t => {
  const { fixture, studio, request } = capture(t);
  const stream = await request('events/stream');
  const gate = fixture.holdAll();
  const waiting = request('me/devices?value=should-never-be-recorded');
  const orbit = request('health', scopes.Orbit);
  assert.equal(studio.metrics().endpoints['GET /v0/me/devices'].requests, 1);
  assert.equal(studio.timings().at(-1).sentMs, null);
  assert.equal(fixture.server('Orbit').timings().at(-1).sentMs, null);
  studio.heartbeat();
  studio.publish([envelope(11, 'feed.highlights.updated', { highlightsUnread: 2 })]);
  assert.equal(stream.chunks.length, 1);
  assert.equal(studio.metrics().activeStreams, 1);
  assert.equal(studio.metrics().frames, 0);
  gate.release();
  gate.release();
  assert.equal((await waiting).status, 200);
  assert.equal((await orbit).status, 200);
  assert.equal(stream.chunks.length, 2);
  assert.equal(studio.metrics().frames, 1);
  const [sse, devices] = studio.timings();
  assert.equal(sse.doneMs, null);
  assert.equal(sse.responseBytes, Buffer.byteLength(stream.chunks.join('')));
  assert.ok(devices.startedMs <= devices.readyMs && devices.readyMs <= devices.sentMs && devices.sentMs <= devices.doneMs);
  assert.equal(JSON.stringify([studio.timings(), studio.metrics()]).includes('should-never-be-recorded'), false);
  fixture.close();
  assert.ok(studio.timings()[0].doneMs >= sse.sentMs);
});

test('sidebar saves survive a snapshot, reject overfull grids and skip unchanged moves', async t => {
  const { studio, request } = capture(t, { populated: true });
  const write = (path, body, method) => request(`sidebar/${path}`, scopes.Studio, { mutationId: 'one', ...body }, method);
  const stream = await request('events/stream');
  const initial = studio.snapshot().sidebar;
  const item = initial.entries.at(-1).item;
  const move = { spaceId: 'home', item, widgetId: 'small', afterItem: null };
  assert.equal((await write('entries/move', { ...move, widgetId: 'large' })).status, 400);
  assert.deepEqual(studio.snapshot().sidebar, initial);
  const saved = (await write('entries/move', move)).json();
  assert.equal(saved.entries.find(e => e.widgetId === 'small').item, item);
  assert.equal(saved.cursor, undefined);
  assert.equal(saved.revision, 2);
  assert.match(stream.chunks.at(-1), /"mutationId":"one"/);
  assert.deepEqual((await write('entries/move', move)).json(), saved);
  assert.equal(stream.chunks.length, 2);
  const reordered = (await write('widgets/small', { afterWidgetId: null }, 'PATCH')).json();
  assert.equal(reordered.spaces[0].widgets[0].id, 'small');
  const created = (await write('spaces/home/widgets', { kind: 'icons' })).json();
  assert.equal(created.spaces[0].widgets.at(-1).id, created.widgetId);
  const hidden = (await write('entries/remove', { spaceId: 'home', item })).json();
  assert.deepEqual(hidden.hidden, [{ item, spaceId: 'home' }]);
  assert.equal(hidden.entries.some(e => e.item === item), false);
  assert.equal(hidden.revision, 5);
  assert.deepEqual((await request('sidebar')).json(), studio.snapshot().sidebar);
  const { cursor, ...restored } = studio.snapshot().sidebar;
  assert.deepEqual(restored, hidden);
  assert.equal((await request('sidebar', scopes.Orbit)).json().revision, 1);
  const newId = studio.insertActivity();
  assert.equal(studio.snapshot().sidebar.entries.find(e => e.widgetId === null).item, `task:${newId}`);
});

test('a scoped delay is applied once per request and timers close cleanly', async t => {
  const { fixture, studio, request } = capture(t);
  studio.delay('bootstrap', 20);
  const first = request('bootstrap/desktop?view=sidebar');
  assert.equal((await request('health', scopes.Orbit)).status, 200);
  assert.equal(studio.timings()[0].sentMs, null);
  assert.equal((await first).status, 200);
  const [timing] = studio.timings();
  assert.ok(timing.readyMs - timing.startedMs >= 19);
  studio.delay('bootstrap', 60000);
  const pending = request('bootstrap/desktop?view=sidebar');
  fixture.close();
  assert.equal((await pending).chunks.length, 0);
});

test('denied memberships never reach a workspace', async t => {
  const { studio, request } = capture(t);
  for (const field of ['accountId', 'serverId', 'userId']) {
    const mixed = { ...scopes.Studio, [field]: scopes.Harbor[field] };
    assert.equal((await request('health', mixed)).status, 401);
  }
  assert.deepEqual(studio.timings(), []);
});

test('offline conflicts, unrelated settings, replacement and a lost acknowledgment stay scoped', async t => {
  const { studio, request } = capture(t);
  const id = studio.orderedTasks().at(-1).taskId;
  const open = await request('events/stream');
  studio.offline();
  assert.equal(studio.metrics().activeStreams, 0);
  assert.equal((await request('health')).destroyed, true);
  assert.equal((await request('health', scopes.Orbit)).status, 200);
  const { removedId, insertedId, before, after } = studio.offlineChanges({ value: false });
  assert.equal(removedId, id);
  assert.notEqual(insertedId, removedId);
  assert.equal(studio.orderedTasks().length, 5);
  assert.equal(studio.orderedTasks()[1].taskId, insertedId);
  assert.deepEqual(studio.snapshot().userSettings.map(s => [s.key, s.value]), [['sidebar.hideSubtasks', false], ['receipts.send', false]]);
  studio.offline(false);
  const journal = (await request(`events?after=${before}`)).json();
  assert.equal(journal.cursor, after);
  assert.equal(journal.events.length, 4);
  assert.equal(open.chunks.filter(Boolean).length, 1);
  const entry = { item: `task:${insertedId}`, spaceId: 'home', widgetId: 'pin', mutationId: 'offline-retry-marker' };
  const move = () => request('sidebar/entries/move', scopes.Studio, entry);
  studio.loseNextAck('layout');
  assert.equal((await move()).destroyed, true);
  assert.equal(studio.snapshot().sidebar.entries.find(e => e.item === entry.item).widgetId, 'pin');
  assert.equal((await move()).status, 200);
  const { operations, endpoints } = studio.metrics();
  assert.deepEqual(operations.layout, { requests: 2, commits: 1, lostAcks: 1, offline: 0 });
  assert.equal(endpoints['POST /v0/sidebar/entries/move'].distinctMutations, 1);
  assert.equal(JSON.stringify([studio.timings(), studio.metrics()]).includes(entry.mutationId), false);
});

test('only explicit mark as read clears this member’s mention and emits one event', async t => {
  const { request, studio } = capture(t);
  const item = studio.orderedTasks()[2];
  const stream = await request('events/stream');
  const path = `tasks/${item.taskId}/read`;
  const read = scope => request(path, scope, { mutationId: 'readonce' });
  assert.equal((await read(scopes.Harbor)).status, 404);
  assert.equal(studio.orderedTasks()[2].unread, 1);
  const { task, membership } = (await read(scopes.Studio)).json();
  assert.equal(task.id, item.taskId);
  assert.equal(membership.unread, null);
  assert.equal(studio.orderedTasks()[2].unread, 0);
  assert.match(stream.chunks.at(-1), /"mutationId":"readonce"/);
  assert.equal((await read(scopes.Studio)).status, 200);
  assert.equal(stream.chunks.length, 2);
});

test('server pictures follow configuration changes and stay scoped to a tenant', async t => {
  const { studio, request } = capture(t, { avatars: true });
  const path = 'node/avatar?size=64&theme=light';
  const original = await request(path);
  assert.equal(original.headers['Content-Type'], 'image/png');
  assert.notDeepEqual(original.chunks, (await request(path, scopes.Orbit)).chunks);
  const initial = studio.snapshot().config.node.avatar;
  assert.equal(initial.kind, 'image');
  assert.deepEqual((await request('config')).json().config.node.avatar, initial);
  const stream = await request('events/stream');
  studio.avatar('replacement');
  assert.match(stream.chunks.at(-1), /event: config.updated/);
  assert.notEqual((await request('config')).json().config.node.avatar.thumbhash, initial.thumbhash);
  assert.notDeepEqual((await request(path)).chunks, original.chunks);
  studio.avatar('error');
  assert.equal((await request(path)).status, 503);
  studio.avatar('missing');
  assert.equal((await request(path)).status, 404);
  assert.equal((await request('config')).json().config.node.avatar, null);
  studio.avatar('original');
  assert.deepEqual((await request('node/avatar?size=64&theme=dark')).chunks, original.chunks);
});

test('the populated layout keeps both pin sizes, grouped entries and a nested child', t => {
  const { studio } = capture(t, { populated: true });
  const { sidebar, tasks } = studio.snapshot();
  assert.equal(tasks.length, 25);
  assert.deepEqual(sidebar.spaces[0].widgets.map(w => [w.kind, sidebar.entries.filter(e => e.widgetId === w.id).length]),
    [['avatars', 3], ['list', 2], ['icons', 10], ['icons', 0], ['list', 2]]);
  assert.equal(sidebar.folders[0].items.length, 2);
  assert.equal(sidebar.splits[0].items.length, 2);
  assert.equal(tasks[17].agent.subtasks[0].parentAgentId, tasks[17].agent.id);
  assert.equal(tasks[17].name, 'Record the walkthrough');
  assert.equal(tasks[17].agent.subtasks[0].managedByAnotherAgent, true);
  assert.equal(tasks[17].agent.subtasks[0].subtask, true);
  for (const task of tasks) {
    assert.equal(task.visibility, 'server');
    for (const agent of [task.agent, ...task.agent.subtasks]) {
      assert.equal(agent.lastCursor, sidebar.cursor);
      assert.equal(agent.creatorUserId, task.ownerUserId);
      assert.equal(agent.processes.running, 0);
      assert.equal(agent.subagents.total, 0);
      assert.equal(agent.titleStatus, 'ready');
    }
  }
  const grouped = [...sidebar.entries.map(e => e.item), ...sidebar.folders[0].items, ...sidebar.splits[0].items];
  assert.deepEqual(grouped.filter(item => item.startsWith('task:')).sort(), tasks.map(t => `task:${t.id}`).sort());
});

test('a stale conditional profile edit echoes the current version without replacing it', async t => {
  const { studio, request } = capture(t);
  const { profile } = (await request('profile')).json();
  const update = (version, body) => request('profile', scopes.Studio, body, 'PATCH', { 'if-match': `"${version}"` });
  const stream = await request('events/stream');
  const changed = (await update(profile.version, { name: 'Avery C.', email: 'git@example.test', mutationId: 'edit' })).json();
  assert.notEqual(changed.profile.version, profile.version);
  assert.equal(changed.profile.email, 'git@example.test');
  assert.equal(changed.profile.name, 'Avery C.');
  assert.deepEqual(studio.snapshot().profile, changed.profile);
  assert.equal(studio.snapshot().teammates[0].name, changed.profile.name);
  assert.equal((await request('profile', scopes.Orbit)).json().profile.name, 'Avery Chen');
  assert.match(stream.chunks.at(-1), /"mutationId":"edit"/);
  const stale = await update(profile.version, { name: 'Stale' });
  assert.equal(stale.status, 409);
  assert.equal(stale.json().currentVersion, changed.profile.version);
  assert.deepEqual(stale.json().profile, changed.profile);
  assert.equal((await update('bad', { name: 'Invalid' })).status, 400);
  assert.equal(stream.chunks.length, 2);
  assert.equal((await update(changed.profile.version, { email: null })).json().profile.email, null);
});


test('folder and split changes preserve children, reject invalid moves and replay a lost creation', async t => {
  const { studio, request } = capture(t, { populated: true });
  const write = (path, body, method = 'POST') => request(`sidebar/${path}`, scopes.Studio, body, method);
  const spaceId = 'home';
  const initial = studio.snapshot().sidebar;
  const folder = initial.folders[0];
  const pair = initial.splits[0];
  const [item, onto] = initial.entries.slice(-2).map(e => e.item);
  const split = { spaceId, item, onto, side: 'leading', mutationId: 'pair' };
  studio.loseNextAck('layout');
  assert.equal((await write('splits', split)).destroyed, true);
  const retry = (await write('splits', split)).json();
  assert.deepEqual(retry.splits.find(s => s.id === retry.splitId).items, [item, onto]);
  assert.equal(retry.revision, 2);
  assert.equal(studio.metrics().operations.layout.commits, 1);
  assert.equal(studio.metrics().endpoints['POST /v0/sidebar/splits'].distinctMutations, 1);
  const invalid = await write('entries/move', { spaceId, item: `split:${pair.id}`, widgetId: 'empty' });
  assert.equal(invalid.status, 400);
  const path = `splits/${retry.splitId}`;
  assert.equal((await write(path, { ratio: 0.81 }, 'PATCH')).status, 400);
  const swapped = (await write(path, { items: [onto, item], ratio: 0.2 }, 'PATCH')).json();
  assert.equal(swapped.revision, 3);
  assert.deepEqual(swapped.splits.at(-1).items, [onto, item]);
  const loose = (await write(path, {}, 'DELETE')).json();
  assert.deepEqual(loose.entries.slice(-2).map(e => e.item), [onto, item]);
  const nested = (await write(`folders/${folder.id}/items/move`, { spaceId, item, afterItem: null })).json();
  assert.deepEqual(nested.folders[0].items, [item, ...folder.items]);
  assert.equal(nested.entries.some(e => e.item === item), false);
  const child = (await write('entries/move', { spaceId, item, widgetId: 'empty', afterItem: null })).json();
  assert.deepEqual(child.folders[0].items, folder.items);
  assert.equal(child.entries.find(e => e.widgetId === 'empty').item, item);
  const dissolved = (await write('entries/remove', { spaceId, item: pair.items[0] })).json();
  assert.equal(dissolved.splits.length, 0);
  assert.ok(dissolved.entries.some(e => e.item === pair.items[1]));
  assert.ok(dissolved.hidden.some(e => e.item === pair.items[0]));
  const ungrouped = (await write(`folders/${folder.id}`, {}, 'DELETE')).json();
  const joined = { spaceId, items: folder.items, name: 'Review', mutationId: 'local-folder' };
  const saved = (await write('folders', joined)).json();
  assert.equal(saved.revision, ungrouped.revision + 1);
  assert.deepEqual((await write('folders', joined)).json(), saved);
  assert.equal(saved.folders[0].id, saved.folderId);
  assert.equal(saved.folders[0].createdBy, scopes.Studio.userId);
  const deleted = (await write('widgets/empty', {}, 'DELETE')).json();
  assert.equal(deleted.entries.find(e => !e.widgetId).item, item);
  assert.equal((await write('entries/move', { item, spaceId, widgetId: 'empty' })).status, 404);
  assert.equal(studio.snapshot().sidebar.revision, deleted.revision);
});


test('a delayed drop and an explicit rejection keep the first successful layout', async t => {
  const { studio, request } = capture(t, { populated: true });
  const item = studio.snapshot().sidebar.entries.at(-1).item;
  const move = widgetId => request('sidebar/entries/move', scopes.Studio, { item, widgetId, spaceId: 'home' });
  studio.delay('layout', 15);
  const held = studio.holdNext('layout');
  const pending = move('empty');
  await held.entered;
  const saved = studio.snapshot().sidebar;
  assert.equal(saved.revision, 2);
  const [timing] = studio.timings();
  assert.equal(timing.sentMs, null);
  assert.ok(timing.readyMs - timing.startedMs >= 14);
  studio.delay('layout', 0);
  studio.failNext('layout', 400, 'invalid_request');
  assert.equal((await move('small')).status, 400);
  held.release();
  assert.equal((await pending).status, 200);
  assert.deepEqual(studio.snapshot().sidebar, saved);
});


test('distinct owners keep a protected image, an emoji and two levels of reorderable plain children', async t => {
  const { studio, request } = capture(t, { multiOwner: true, sharedStudio: true });
  const { tasks, teammates } = studio.snapshot();
  assert.equal(tasks.length, 8);
  for (const [i, item] of tasks.entries()) {
    assert.equal(item.ownerUserId, teammates[i % 2].id);
    assert.equal(item.agent.creatorUserId, item.ownerUserId);
    if (![4, 5].includes(i)) assert.equal(item.avatar, null);
  }
  assert.equal(tasks[4].avatar.kind, 'emoji');
  assert.equal(tasks[5].avatar.kind, 'image');
  const path = `tasks/${tasks[5].id}/avatar?size=64&theme=light`;
  const photo = await request(path);
  assert.equal(photo.status, 200);
  assert.equal((await request(path, scopes.MinaStudio)).status, 404);
  assert.equal((await request(path, scopes.Orbit)).status, 404);
  const stream = await request('events/stream');
  studio.taskAvatar('replacement');
  assert.notDeepEqual((await request(path)).chunks[0], photo.chunks[0]);
  assert.notEqual(studio.snapshot().tasks[5].avatar.thumbhash, tasks[5].avatar.thumbhash);
  assert.match(stream.chunks.at(-1), /task.updated/);
  studio.taskAvatar('missing');
  assert.equal((await request(path)).status, 404);
  studio.taskAvatar('original');
  assert.deepEqual((await request(path)).chunks[0], photo.chunks[0]);
  const root = tasks[1].agent;
  const [branch, second, third] = root.subtasks;
  assert.equal(branch.subtasks.length, 2);
  for (const child of branch.subtasks) {
    assert.equal(child.rootAgentId, root.id);
    assert.equal(child.parentAgentId, branch.id);
    assert.equal(child.lastCursor, root.lastCursor);
    assert.equal(child.avatar, undefined);
  }
  const move = (agent, afterId) => request(`agents/${agent.id}/subtask-reorder`, scopes.Studio,
    { afterId, mutationId: `move-${agent.id}` });
  assert.equal((await move(branch, branch.id)).status, 409);
  assert.equal((await move(branch, branch.subtasks[1].id)).status, 409);
  const saved = (await move(branch, third.id)).json();
  assert.equal(saved.agent.id, branch.id);
  const children = () => studio.snapshot().tasks[1].agent.subtasks;
  assert.deepEqual(children().map(s => s.id), [second.id, third.id, branch.id]);
  assert.ok(stream.chunks.at(-1).includes(`move-${branch.id}`));
  assert.ok(stream.chunks.at(-1).includes('subtaskOrderKey'));
  const synced = studio.sequence();
  assert.equal((await move(branch, third.id)).status, 200);
  assert.equal(studio.sequence(), synced);
  const grandchild = branch.subtasks[1];
  assert.equal((await move(grandchild, null)).status, 200);
  assert.equal(children()[2].subtasks[0].id, grandchild.id);
  assert.equal(studio.metrics().operations.subtask.commits, 2);
});


test('section limits, split weights and stale anchors reject edits without side effects', async t => {
  const { studio, request } = capture(t, { rows: 120, populated: true });
  const spaceId = 'home';
  const tasks = studio.snapshot().tasks;
  const move = (item, widgetId, afterItem) => request('sidebar/entries/move', scopes.Studio,
    { spaceId, item, widgetId, afterItem });
  const current = () => studio.snapshot().sidebar;
  const add = body => request('sidebar/spaces/home/widgets', scopes.Studio, { kind: 'icons', ...body });
  const section = (await add({ afterWidgetId: null })).json();
  assert.equal(section.spaces[0].widgets[0].id, section.widgetId);
  for (let i = 6; i < 16; i++) assert.equal((await add({})).status, 200);
  assert.equal((await add({})).json().code, 'too_many_widgets');
  const list = 'pin';
  const split = current().splits[0];
  assert.equal((await move(`split:${split.id}`, list, null)).status, 200);
  for (const task of tasks.slice(21, 113)) assert.equal((await move(`task:${task.id}`, list)).status, 200);
  const full = current();
  const extra = `task:${tasks[113].id}`;
  assert.equal(full.entries.filter(e => e.widgetId === list).length, 95);
  assert.equal((await move(extra, list)).json().code, 'too_many_pinned');
  assert.equal((await move(extra, 'large')).json().code, 'too_many_avatars');
  assert.equal((await move(extra, 'small', `task:${tasks[0].id}`)).status, 409);
  assert.equal((await move(extra, 'deleted')).status, 404);
  assert.deepEqual(current(), full);
  assert.equal((await move(split.items[0], 'empty')).status, 200);
  assert.equal((await move(extra, list)).status, 200);
  assert.equal(current().entries.filter(e => e.widgetId === list).length, 96);
});

test('hiding an item twice is idempotent and moving it back clears its hidden mark', async t => {
  const { studio, request } = capture(t, { populated: true });
  const item = studio.snapshot().sidebar.entries[6].item;
  const body = { spaceId: 'home', item, mutationId: 'hide-once' };
  for (let i = 0; i < 2; i++) assert.equal((await request('sidebar/entries/remove', scopes.Studio, body)).status, 200);
  assert.equal(studio.metrics().operations.layout.commits, 1);
  const restored = await request('sidebar/entries/move', scopes.Studio, { ...body, widgetId: 'small', mutationId: 'show' });
  assert.equal(restored.status, 200);
  assert.equal(restored.json().hidden.length, 0);
  assert.equal(restored.json().entries.filter(e => e.item === item).length, 1);
});


test('the same live activity controls work for roots, nested rows and both pin sizes', async t => {
  for (const options of [{ multiOwner: true }, { populated: true }]) {
    const { studio, request } = capture(t, options);
    const stream = await request('events/stream');
    const rows = () => studio.snapshot().tasks.flatMap(t => [t.agent, ...t.agent.subtasks]);
    const ids = rows().map(a => a.id);
    const stages = [['root', 'Fix notification badges'], ['child', 'Check keyboard shortcuts']];
    if (options.populated) stages.push(['large', 'Design review'], ['small', 'Review onboarding']);
    for (const [key, name] of stages) {
      const current = () => rows().find(a => a.title === name);
      studio.activity(key, 'idle');
      const on = studio.activity(key, 'thinking');
      assert.equal(on[0].payload.agentId, current().id);
      assert.equal(on.length, key === 'child' ? 2 : 1);
      assert.ok(stream.chunks.at(-1).includes('"status":"thinking"'));
      assert.equal(current().status, 'thinking');
      assert.equal(current().version, on[0].cursor);
      assert.deepEqual(studio.activity(key, 'thinking'), []);
      studio.activity(key, 'running_tools');
      assert.equal(current().status, 'running_tools');
      studio.activity(key, 'working');
      assert.equal(current().status, 'working');
      assert.ok(studio.snapshot().tasks.every(t => t.status === 'active'));
      assert.ok(stream.chunks.at(-1).includes('"status":"working"'));
      studio.activity(key, 'running_tools', { waiting: true });
      assert.equal(current().wait.dueAt - current().wait.startedAt, 60000);
      studio.activity(key, 'running_tools', { waiting: false, question: true });
      assert.equal(current().wait, null);
      assert.ok(current().pendingQuestionId);
      const off = studio.activity(key, 'idle');
      assert.equal(current().pendingQuestionId, null);
      assert.equal(current().version, off[0].cursor);
      const state = studio.snapshot();
      studio.replay(on);
      assert.equal(current().status, 'idle');
      assert.deepEqual(studio.snapshot(), state);
    }
    assert.deepEqual(rows().map(a => a.id), ids);
    assert.throws(() => studio.activity('root', 'paused'));
  }
});


test('the old task picture is frozen before the revision changes on the same route', async t => {
  const { studio, request } = capture(t, { multiOwner: true, avatars: true });
  const path = `tasks/${studio.snapshot().tasks[5].id}/avatar?size=64&theme=light`;
  const original = (await request(path)).chunks[0];
  const gate = studio.holdNext('taskAvatar');
  const pending = request(path);
  let latest;
  try {
    await gate.entered;
    const node = (await request('node/avatar')).chunks[0];
    studio.taskAvatar('replacement');
    latest = (await request(path)).chunks[0];
    assert.notDeepEqual(latest, original);
    assert.deepEqual((await request('node/avatar')).chunks[0], node);
  } finally { gate.release(); }
  assert.deepEqual((await pending).chunks[0], original);
  assert.deepEqual((await request(path)).chunks[0], latest);
  const [, held, replacement] = studio.timings().filter(t => t.op === 'taskAvatar');
  assert.ok(held.readyMs <= replacement.startedMs && replacement.doneMs <= held.sentMs);
});

test('two of 5,000 task photos stay current across duplicate, stale and expired cursors', async t => {
  const { studio, request } = capture(t, { rows: 5000, taskPictures: { Studio: [6, 5000] } });
  const rows = studio.snapshot().tasks;
  assert.equal(rows.length, 5000);
  assert.equal(rows.filter(t => t.avatar).length, 2);
  const [visible, tail] = [rows[5], rows.at(-1)];
  const path = task => `tasks/${task.id}/avatar?size=64&theme=dark`;
  const start = (await request(path(visible))).chunks[0];
  assert.deepEqual((await request(path(tail))).chunks[0], start);
  assert.equal((await request(path(tail), scopes.Orbit)).status, 404);
  const stream = await request('events/stream');
  const early = studio.taskAvatar('replacement', 6);
  assert.equal(early[0].payload.taskId, visible.id);
  studio.replay(early);
  assert.equal(studio.metrics().cursor, early[0].cursor);
  assert.equal(studio.metrics().frames, 2);
  assert.notDeepEqual((await request(path(visible))).chunks[0], start);
  assert.deepEqual((await request(path(tail))).chunks[0], start);
  const later = studio.taskAvatar('original', 6);
  studio.replay(early);
  const drift = studio.staleTaskAvatar(early);
  assert.equal(drift[0].payload.version, early[0].payload.version);
  assert.ok(drift[0].cursor > later[0].cursor);
  const page = (await request(`events?after=${later[0].cursor}`)).json();
  assert.deepEqual(page.events, drift);
  assert.equal(page.cursor, drift[0].cursor);
  const current = studio.snapshot().tasks[5];
  assert.equal(current.version, later[0].payload.version);
  assert.deepEqual(current.avatar, visible.avatar);
  assert.deepEqual((await request(path(visible))).chunks[0], start);
  let closed = false;
  stream.once('close', () => { closed = true; });
  const lost = studio.taskAvatar('replacement', 5000, { gap: true });
  assert.equal(lost[0].payload.taskId, tail.id);
  assert.equal(closed, true);
  assert.equal(studio.metrics().activeStreams, 0);
  assert.equal((await request(`events?after=${page.cursor}`)).status, 409);
  assert.notDeepEqual((await request(path(tail))).chunks[0], start);
  assert.equal(studio.snapshot().tasks.at(-1).version, lost[0].cursor);
  assert.throws(() => studio.staleTaskAvatar(early));
  assert.throws(() => studio.taskAvatar('missing', 23));
});

test('legacy navigation disappears independently of a same-name task, channel and saved URL', async t => {
  const { studio, request } = capture(t, { pipelines: true });
  const old = studio.snapshot();
  const task = old.tasks.find(task => task.name === 'Pipelines');
  const channel = old.messagingChannels.find(joined => joined.channel.name === 'Pipelines').channel;
  const link = old.sidebar.links.find(link => link.title === 'Pipelines');
  assert.equal(link.link.type, 'web');
  const keep = [`task:${task.id}`, `channel:${channel.id}`, `link:${link.id}`];
  const seo = old.tasks.find(task => task.name === 'SEO');
  assert.deepEqual(old.sidebar.entries.slice(-5).map(e => e.item), [...keep, `task:${seo.id}`, 'nav:pipelines']);
  const stream = await request('events/stream');
  const removal = studio.pipelineNav(false);
  assert.equal(removal[0].type, 'sidebar.updated');
  assert.equal(studio.metrics().frames, 1);
  const { entries, hidden, revision } = (await request('sidebar')).json();
  assert.equal(revision, old.sidebar.revision + 1);
  assert.deepEqual(entries, old.sidebar.entries.slice(0, -1));
  assert.deepEqual(hidden, [{ spaceId: 'home', item: 'nav:pipelines' }]);
  assert.deepEqual(studio.pipelineNav(false), []);
  assert.deepEqual((await request(`events?after=${old.cursor}`)).json().events, removal);
  const hits = (await request('search', scopes.Studio, { q: 'pipelines' })).json();
  assert.deepEqual(hits.results.map(hit => hit.key), keep.slice(0, 2));
  // Cloud's search_v2 contract omits the obsolete inFolder field. Neither
  // task names nor channel names use a content-match discriminator.
  const [active, joined] = hits.results;
  assert.deepEqual(active, { type: 'task', rank: 1, key: keep[0], taskId: task.id, agentId: task.agent.id,
    title: task.name, avatar: null, joined: true, left: false, archived: false, draft: false });
  assert.deepEqual(joined, { type: 'channel', rank: 2, key: keep[1], channelId: channel.id,
    kind: 'channel', name: channel.name, avatar: null, joined: true, archived: false });
  const [archived] = (await request('search', scopes.Studio, { q: 'retire' })).json().results;
  assert.equal(archived.archived, true);
  assert.equal(archived.avatar, null);
  assert.equal(Object.hasOwn(archived, 'inFolder'), false);
  studio.pipelineNav(true);
  studio.replay(removal);
  assert.equal(stream.chunks.length, 4);
  assert.equal(studio.snapshot().sidebar.entries.at(-1).item, 'nav:pipelines');
  assert.deepEqual(studio.snapshot().sidebar.hidden, []);
  assert.ok(old.sidebar.entries.some(entry => entry.item === 'nav:pipelines'));
});

test('membership proof can change once without changing any saved identity', async t => {
  const { studio, request } = capture(t);
  const owner = studio.snapshot().profile;
  studio.mismatchNext('profile');
  assert.deepEqual((await request('bootstrap/desktop?view=sidebar')).json().profile, owner);
  assert.notEqual((await request('profile')).json().profile.userId, owner.userId);
  assert.deepEqual((await request('profile')).json().profile, owner);
  assert.deepEqual(studio.snapshot().profile, owner);
});

test('the links feature changes only Studio config while the saved Pipelines link stays inert', async t => {
  const options = { pipelines: true, now: Date.UTC(2027, 0, 1, 3, 38) };
  const baseline = capture(t, options);
  const { request, studio } = capture(t, { ...options, linksEnabled: true });
  const expected = baseline.studio.snapshot();
  assert.equal(expected.config.featureFlags, undefined);
  expected.config.featureFlags = ['links'];
  assert.deepEqual((await request('bootstrap/desktop?view=sidebar')).json(), expected);
  assert.deepEqual((await request('config')).json().config.featureFlags, ['links']);
  assert.equal((await request('config', scopes.Orbit)).json().config.featureFlags, undefined);
  studio.pipelineNav(false);
  const after = studio.snapshot();
  assert.deepEqual(after.config, expected.config);
  assert.deepEqual(after.sidebar.links, expected.sidebar.links);
  assert.equal(after.sidebar.links[0].link.url, 'https://pipelines.example.invalid/');
  assert.ok(!after.sidebar.entries.some(entry => entry.item === 'nav:pipelines'));
});

test('a published private document keeps its owner and single recipient isolated to Studio', async t => {
  const options = { now: Date.UTC(2027, 0, 1, 3, 38), tall: true, avatars: true };
  const baseline = capture(t, options);
  const { request } = capture(t, { ...options, sharedDocument: true });
  const path = 'bootstrap/desktop?view=sidebar';
  const actual = (await request(path)).json();
  const expected = baseline.studio.snapshot();
  assert.deepEqual((await request('health')).json(), actual.health);
  assert.deepEqual((await request('config')).json().config, actual.config);
  assert.deepEqual((await request(path, scopes.Orbit)).json(), baseline.fixture.server('Orbit').snapshot());
  const [owner, recipient] = actual.teammates;
  const shared = actual.tasks[8];
  assert.equal(owner.id, actual.profile.userId);
  assert.equal(shared.ownerUserId, owner.id);
  assert.ok(shared.private && !shared.draft && !shared.archivedAt);
  assert.ok(recipient.canLogIn && recipient.id !== owner.id);
  assert.deepEqual(shared.sharedWith, [recipient.id]);
  assert.deepEqual(actual.tasks[10].sharedWith, []);
  Object.assign(expected.health.capabilities, { privateTasks: true, privateDocumentShares: true, sharePeople: true });
  expected.config.featureFlags.push('documents');
  expected.config.taskContentKinds.unshift({ kind: 'document', format: 1 }, { kind: 'todo_list', format: 1 });
  expected.tasks[8].about = expected.tasks[8].agent.about = { kind: 'document', id: shared.agent.id, format: 1 };
  assert.deepEqual(actual, expected);
});

test('the tall quest separates agent activity, task reads and batch repository totals', async t => {
  const { studio, request } = capture(t, { tall: true, avatars: true });
  const { tasks, taskMemberships, userSettings } = studio.snapshot();
  assert.equal(tasks.length, 18);
  assert.ok(tasks.every(task => task.visibility === 'server'));
  assert.ok(tasks[8].private && tasks[10].private);
  assert.deepEqual(tasks[8].sharedWith, [tasks[1].ownerUserId]);
  assert.deepEqual(tasks[10].sharedWith, []);
  const quest = tasks[1].agent;
  assert.deepEqual(tasks[1].about, { kind: 'quest', id: quest.id, format: 1 });
  assert.equal(quest.subtasks[0].subtasks[0].status, 'working');
  assert.ok(quest.subtasks[1].wait && !quest.subtasks[1].pendingQuestionId);
  assert.ok(!quest.subtasks[2].wait && quest.subtasks[2].pendingQuestionId);
  assert.ok(!taskMemberships[1].unread && taskMemberships[2].unread);
  assert.equal(userSettings.find(setting => setting.key === 'ui.theme').value, 'dark');
  const get = async () => (await request('tasks/repositories')).json().tasks;
  const totals = (await get()).map(row => row.repositories[0].checkouts[0].changes);
  assert.deepEqual(totals.map(c => [c.insertions, c.deletions]), [[110000, 0], [249, 88]]);
  const gate = studio.holdNext('repositories');
  const old = get();
  await gate.entered;
  const first = studio.lines(6, 250, 91);
  gate.release();
  assert.equal((await old)[1].repositories[0].checkouts[0].changes.insertions, 249);
  assert.equal(first[0].payload.checkout.changes.insertions, 250);
  assert.equal((await get())[1].repositories[0].checkouts[0].changes.deletions, 91);
  assert.equal(studio.lines(6, null)[0].type, 'checkout.deleted');
  studio.replay(first);
  assert.equal((await get()).length, 1);
  assert.deepEqual((await request('tasks/repositories', scopes.Orbit)).json(), { tasks: [] });
});

test('the tall profile can mark one grandchild without changing sibling or mention counts', async t => {
  const { studio } = capture(t, { tall: true });
  const original = studio.snapshot();
  assert.deepEqual(original.config.taskContentKinds, [{ kind: 'quest', format: 1 }]);
  assert.ok(original.config.featureFlags.includes('quests'));
  assert.ok(original.health.capabilities.questMissions && original.health.capabilities.taskRepositories);
  const target = source => source.tasks[1].agent.subtasks[0].subtasks[1];
  assert.equal(target(original).title, 'Review focus order');
  assert.equal(target(original).unread, null);
  const event = studio.deepUnread();
  const changed = studio.snapshot();
  assert.equal(event[0].payload.agentId, target(original).id);
  assert.equal(target(changed).unread.reason, 'turn_finished');
  assert.equal(target(changed).version, event[0].payload.version);
  assert.equal(changed.tasks[1].agent.unread, null);
  assert.deepEqual(changed.conversationMentions, original.conversationMentions);
  assert.deepEqual(studio.deepUnread(), []);
  studio.deepUnread(false);
  studio.replay(event);
  assert.equal(target(studio.snapshot()).unread, null);
});

test('a linked rail keeps separate account, server, instance, member and avatar data', async t => {
  const make = (key, number, extra) => ({ key, ...scopes[key === 'orbit' ? 'Orbit' : 'Studio'],
    instanceId: `i${String(number).repeat(23)}`, name: key, slug: key, nodeAvatar: null, ...extra });
  const studio = make('studio', 1), orbit = make('orbit', 2);
  const cloud = make('scale05', 5, { displayName: 'Cloud Nine', serverId: '55555555-5555-4555-8555-555555555555',
    userId: 'u05000000000000000000001', nodeAvatar: { kind: 'emoji', emoji: '☁️' } });
  const { fixture, request } = capture(t, { tall: true, rail: { servers: [studio, orbit, cloud] } });
  assert.equal(fixture.server('studio').snapshot().tasks.length, 18);
  const loaded = (await request('bootstrap/desktop?view=sidebar', cloud)).json();
  assert.equal(loaded.profile.userId, cloud.userId);
  assert.equal(loaded.health.instanceId, cloud.instanceId);
  assert.deepEqual(loaded.config.node.avatar, cloud.nodeAvatar);
  assert.equal(loaded.tasks.length, 1);
  assert.equal((await request('node/avatar', cloud)).status, 404);
  assert.equal((await request('bootstrap/desktop?view=sidebar', { ...cloud, userId: studio.userId })).status, 401);
  assert.equal((await request('bootstrap/desktop?view=sidebar', { ...cloud, accountId: scopes.Harbor.accountId })).status, 401);
  assert.equal(fixture.server('Orbit').snapshot().tasks[0].name, 'Orbit launch checklist');
});

test('the selected quest resolves a matching list summary and node, limited to Studio', async t => {
  const { studio, request } = capture(t, { tall: true });
  const snapshot = studio.snapshot();
  const { quests } = (await request('quests')).json();
  const [quest] = quests;
  assert.equal(quest.taskId, snapshot.tasks[1].id);
  assert.equal(quest.id, snapshot.tasks[1].agent.id);
  assert.equal(quest.summary.progress.total, 0);
  const path = `quest-nodes/${quest.id}`;
  const { node } = (await request(path)).json();
  assert.equal(node.title, quest.name);
  assert.equal(node.documentId, `${quest.id}.doc`);
  assert.equal(node.taskVersion, quest.taskVersion);
  assert.ok(node.view.statuses.quest.some(s => s.id === node.status && s.enabled));
  assert.equal((await request(path, scopes.Orbit)).status, 404);
  assert.deepEqual(studio.snapshot(), snapshot);
});

test('member, agent, channel and mention marks are independent and replayable', async t => {
  const { studio, request } = capture(t, { readMatrix: true });
  const current = () => studio.snapshot();
  const quest = () => current().tasks[1];
  const membership = () => current().taskMemberships[1];
  const channel = () => current().messagingChannels[0];
  const child = () => quest().agent.subtasks[0];
  const deep = () => child().subtasks[1];
  assert.equal(child().status, 'idle');
  assert.deepEqual(current().conversationMentions, []);
  assert.equal(membership().unread, null);
  assert.equal(studio.readState('quest', 'new_messages')[0].type, 'task.membership.updated');
  assert.equal(membership().unread.reason, 'new_messages');
  assert.equal(child().unread, null);
  assert.equal(studio.readState('child', 'turn_finished')[0].payload.agentId, child().id);
  const old = studio.readState('deep', 'turn_finished');
  assert.equal(deep().unread.reason, 'turn_finished');
  assert.deepEqual(studio.readState('deep', 'turn_finished'), []);
  studio.readState('deep', 'read');
  studio.replay(old);
  assert.equal(deep().unread, null);
  assert.equal(child().unread.reason, 'turn_finished');
  studio.readState('quest', 'read');
  const marked = studio.readState('deep', 'mention');
  assert.deepEqual(marked.map(event => event.type), ['task.membership.updated', 'conversation.read.updated']);
  assert.equal(membership().unread.agentId, deep().id);
  assert.equal(current().conversationMentions[0].mentions, 1);
  const response = await request(`tasks/${quest().id}/read`, scopes.Studio, { mutationId: 'mark-read' });
  assert.equal(response.status, 200);
  assert.equal(response.json().membership.unread, null);
  assert.equal(child().unread.reason, 'turn_finished');
  assert.deepEqual(current().conversationMentions, []);
  studio.readState('child', 'read');
  assert.equal(child().unread, null);
  assert.equal(studio.readState('channel', 'manual')[0].type, 'messaging.read.updated');
  assert.equal(studio.readState('channel', 'mute')[0].type, 'messaging.member.updated');
  assert.equal(channel().read.markedUnread, true);
  assert.equal(channel().membership.notify, 'none');
  assert.equal(channel().read.unread, 0);
  studio.readState('channel', 'unmute');
  studio.readState('channel', 'read');
  assert.equal(channel().membership.notify, 'all');
  assert.equal(channel().read.markedUnread, false);
  assert.throws(() => studio.readState('quest', 'manual'));
  assert.throws(() => studio.readState('child', 'mute'));
});

test('a visible mixed checkout is changed and deleted before an old batch is released', async t => {
  const { studio, request } = capture(t, { tall: true, visibleLines: true });
  const snapshot = studio.snapshot();
  const id = snapshot.tasks[2].id;
  assert.equal(snapshot.tasks[2].name, 'Update design tokens');
  assert.equal(snapshot.sidebar.entries.find(e => e.item === `task:${id}`).widgetId, null);
  const gate = studio.holdNext('repositories');
  const old = request('tasks/repositories');
  await gate.entered;
  const update = studio.lines(3, 310, 97);
  const deletion = studio.lines(3, null);
  assert.equal(update[0].payload.checkout.id, deletion[0].payload.checkoutId);
  gate.release();
  const mixed = (await old).json().tasks[1];
  assert.equal(mixed.taskId, id);
  const { insertions, deletions } = mixed.repositories[0].checkouts[0].changes;
  assert.deepEqual([insertions, deletions], [249, 88]);
  studio.replay(update);
  const remaining = studio.repositories().tasks;
  assert.deepEqual(remaining.map(row => row.taskId), [snapshot.tasks[1].id]);
  assert.equal(remaining[0].repositories[0].checkouts[0].changes.insertions, 110000);
  assert.deepEqual(studio.snapshot().sidebar.entries, snapshot.sidebar.entries);
});


test('Pipelines opens as a joined channel with empty history and no agent', async t => {
  const { request, studio } = capture(t, { pipelines: true });
  const initial = studio.snapshot();
  const id = initial.messagingChannels[0].channel.id;
  const path = `messaging/channels/${id}`;
  const detail = (await request(path)).json();
  assert.equal(detail.channel.name, 'Pipelines');
  assert.deepEqual(detail.channel.agentsWorking, []);
  assert.equal(detail.membership.hidden, false);
  assert.deepEqual((await request(path + '/members')).json().members.map(x => x.userId), initial.teammates.map(x => x.id));
  assert.deepEqual((await request(path + '/agent')).json(), { agentId: null });
  const page = (await request(path + '/messages?limit=50')).json();
  assert.deepEqual(page.messages, []);
  assert.equal(page.cursor, initial.cursor);
  assert.equal((await request(path, scopes.Orbit)).status, 404);
  assert.deepEqual(studio.snapshot(), initial);
});

test('the leading split ratio follows resize, swap and unpair', async t => {
  const { studio, request } = capture(t, { populated: true, splitRatio: 0.375 });
  const [pair] = studio.snapshot().sidebar.splits;
  assert.equal(pair.ratio, 0.375);
  const path = `sidebar/splits/${pair.id}`;
  const patch = body => request(path, scopes.Studio, body, 'PATCH');
  assert.equal((await patch({ ratio: 0.81, mutationId: 'invalid' })).status, 400);
  const items = [...pair.items].reverse();
  const swapped = (await patch({ items, ratio: 0.625, mutationId: 'swap' })).json();
  assert.deepEqual(swapped.splits, [{ ...pair, items, ratio: 0.625 }]);
  assert.equal((await patch({ ratio: 0.4, mutationId: 'resize' })).json().splits[0].ratio, 0.4);
  const separated = (await request(path, scopes.Studio, { mutationId: 'unpair' }, 'DELETE')).json();
  assert.deepEqual(separated.splits, []);
  assert.deepEqual(separated.entries.filter(e => items.includes(e.item)).map(e => e.item), items);
});

test('teams list is scope-bound, optional and recoverable', async t => {
  const { request, studio } = capture(t);
  assert.ok(!studio.metrics().operations.teams);
  const gate = studio.holdNext('teams');
  const pending = request('teams');
  await gate.entered;
  gate.release();
  const { teams } = (await pending).json();
  assert.deepEqual(teams.map(x => x.kind), ['owners', 'members', 'shared_bots', 'external_users', 'custom', 'custom']);
  assert.deepEqual(teams[0].people, [scopes.Studio.accountId]);
  assert.ok(teams.slice(1, 4).every(x => x.people === null));
  assert.deepEqual(teams[4].teams, [teams[5].id]);
  assert.ok(teams.every(x => x.image === null));
  for (const status of [503, 403, 404]) {
    studio.failNext('teams', status);
    assert.equal((await request('teams')).status, status);
  }
  assert.deepEqual((await request('teams')).json().teams, teams);
  assert.deepEqual((await request('teams', scopes.Harbor)).json().teams[0].people, [scopes.Harbor.accountId]);
});

test('repository summaries preserve policy order, null defaults and account isolation', async t => {
  const { studio, request } = capture(t, { sharedStudio: true });
  const held = studio.holdNext('repositoryList');
  const read = request('repositories');
  await held.entered;
  assert.equal(studio.metrics().operations.repositoryList.requests, 1);
  assert.equal(studio.metrics().operations.repositories, undefined);
  held.release();
  const { repositories } = (await read).json();
  assert.deepEqual(repositories.map(r => [r.name, r.defaultBranch]), [['Workspace', 'main'], ['Design tools', null]]);
  assert.equal(new Set(repositories.map(r => r.id)).size, 2);
  assert.ok(repositories.every(r => r.host === 'git.example.invalid' && r.path.startsWith('studio/')));
  assert.deepEqual((await request('repositories', scopes.MinaStudio)).json().repositories, []);
  studio.failNext('repositoryList', 403);
  assert.equal((await request('repositories')).status, 403);
  assert.deepEqual((await request('repositories')).json().repositories, repositories);
});

test('Skills keep pick order and scope across a held second page and a failed retry', async t => {
  const { studio, request } = capture(t, { sharedStudio: true });
  const first = (await request('skills?limit=100')).json();
  assert.equal(first.skills.length, 100);
  assert.equal(first.nextPageCursor, '100');
  assert.equal(first.cursor, studio.metrics().cursor);
  assert.equal(first.skills[0].id, 'team.studio-review-103');
  assert.equal(first.skills[2].status, 'invalid');
  assert.ok(first.skills.every(s => s.pack.title === 'Studio reviews' && !('content' in s)));
  const path = `skills?limit=100&pageCursor=${first.nextPageCursor}`;
  const held = studio.holdNext('skills');
  const page = request(path);
  await held.entered;
  studio.failNext('skills', 503);
  assert.equal((await request(path)).status, 503);
  held.release();
  const last = (await page).json();
  assert.deepEqual(last, (await request(path)).json());
  assert.equal(last.nextPageCursor, null);
  assert.equal(last.skills.length, 3);
  assert.equal(new Set([...first.skills, ...last.skills].map(s => s.id)).size, 103);
  assert.equal((await request('skills?order=path')).json().skills[0].path, 'team/studio-review-001');
  assert.equal((await request('skills')).json().skills.length, 50);
  assert.deepEqual((await request('skills', scopes.MinaStudio)).json().skills, []);
  for (const invalid of ['limit=101', 'limit=0', 'pageCursor=-1', 'order=unknown']) {
    assert.equal((await request('skills?' + invalid)).status, 400);
  }
});

test('missing skill pack is an explicit malformed-summary control', async t => {
  const { request } = capture(t, { missingSkillPack: true });
  const { skills } = (await request('skills?limit=4')).json();
  assert.deepEqual(skills.filter(skill => !skill.pack).map(s => s.id), ['team.studio-review-003']);
});

test('New Tab reuses an empty owned draft and leaves a newer composer intact', async t => {
  const { studio, request } = capture(t, { drafts: 'both', sharedStudio: true });
  const [empty, written] = studio.snapshot().tasks.filter(t => t.draft);
  for (const task of [empty, written]) {
    assert.equal(task.name, 'New Task');
    assert.equal(task.agent.createdAt, task.createdAt);
    assert.equal(task.agent.lastActivityAt, task.createdAt);
    assert.equal(task.ownerUserId, scopes.Studio.userId);
  }
  const composer = agent => `agents/${agent.id}/draft`;
  assert.equal((await request(composer(empty.agent))).json().draft.value, null);
  assert.ok((await request(composer(written.agent))).json().draft.value.text.length);
  assert.equal((await request(composer(written.agent), scopes.MinaStudio)).status, 404);
  assert.equal((await request(`tasks/${empty.id}`, scopes.MinaStudio)).status, 404);
  const cursor = studio.metrics().cursor;
  const held = studio.holdNext('draft');
  const open = request('tasks', scopes.Studio, { draft: true });
  await held.entered;
  held.release();
  const reply = await open;
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.json().task, empty);
  assert.equal(reply.json().membership.userId, scopes.Studio.userId);
  assert.equal(studio.metrics().cursor, cursor);
  assert.equal(studio.metrics().operations.draft.commits, 0);
  assert.deepEqual((await request(`agents/${empty.agent.id}/messages`)).json(), { runs: [], cursor, hasMore: false });
  assert.equal((await request(`agents/${empty.agent.id}/messages`, scopes.MinaStudio)).status, 404);
});

test('Desktop claims the requested draft IDs even with an empty draft, then replays without a second write', async t => {
  const { studio, request } = capture(t, { drafts: 'empty', sharedStudio: true });
  const original = studio.snapshot();
  const id = 'd12345678912345678912345', agentId = 'a12345678912345678912345';
  const body = { id, agentId, mutationId: id, draft: true };
  const open = (change = {}) => request('tasks', scopes.Studio, { ...body, ...change });
  const created = await open();
  assert.equal(created.status, 201);
  const { task, membership } = created.json();
  assert.equal(task.id, id);
  assert.equal(task.agent.id, agentId);
  assert.equal(membership.taskId, id);
  assert.equal(membership.userId, scopes.Studio.userId);
  assert.equal(studio.snapshot().tasks.length, original.tasks.length + 1);
  const cursor = studio.metrics().cursor;
  const replay = await open();
  assert.equal(replay.status, 201);
  assert.deepEqual(replay.json().task, studio.snapshot().tasks.find(task => task.id === id));
  assert.deepEqual(replay.json().membership, membership);
  assert.equal((await request(`tasks/${id}`, scopes.MinaStudio)).status, 404);
  assert.equal((await open({ id: 'invalid!' })).status, 400);
  assert.equal((await open({ agentId: id })).status, 409);
  assert.equal((await open({ id: 'other' })).status, 409);
  assert.equal((await open({ id: 'alike', agentId: 'alike' })).status, 409);
  assert.equal(studio.metrics().cursor, cursor);
  assert.equal(studio.metrics().operations.draft.commits, 1);
  const reuse = await request('tasks', scopes.Studio, { draft: true });
  assert.equal(reuse.status, 200);
  assert.equal(reuse.json().task.id, id);
});

test('creating an owned draft announces one creation and replay never duplicates it', async t => {
  const { studio, request } = capture(t, { drafts: 'nonempty' });
  const original = studio.snapshot();
  const create = () => request('tasks', scopes.Studio, { draft: true, mutationId: 'newtab' });
  const stream = await request('events/stream');
  const first = await create();
  assert.equal(first.status, 201);
  const { task, membership } = first.json();
  assert.ok(task.draft && task.name === 'New Task' && membership.taskId === task.id);
  assert.equal(task.agent.lastActivityAt, task.createdAt);
  assert.ok(!original.tasks.some(t => t.id === task.id));
  assert.equal(studio.snapshot().tasks.length, original.tasks.length + 1);
  assert.equal(studio.metrics().frames, 3);
  const again = await create();
  assert.equal(again.status, 200);
  assert.equal(again.json().task.id, task.id);
  assert.equal(again.json().task.agent.id, task.agent.id);
  assert.deepEqual(again.json().membership, membership);
  assert.deepEqual(stream.chunks[1].split('\n').filter(line => line.startsWith('event: ')),
    ['event: task.created', 'event: task.joined', 'event: agent.created']);
  assert.equal(studio.metrics().frames, 3);
  assert.equal(studio.metrics().operations.draft.commits, 1);
  assert.equal(studio.metrics().operations.message, undefined);
  assert.equal(studio.metrics().operations.execution, undefined);
  assert.equal((await request('tasks', scopes.Studio, { draft: false })).status, 400);
  assert.equal(studio.metrics().operations.draft.ordinaryTasks, 1);
  assert.equal((await request(`agents/${task.agent.id}/send`, scopes.Studio, { text: 'no' })).status, 403);
  assert.equal(studio.metrics().operations.message.requests, 1);
});

test('an interrupted draft body leaves one owned draft for explicit recovery', async t => {
  const { studio, request } = capture(t, { drafts: 'none' });
  studio.loseNextAck('draft', { afterHeaders: true });
  const open = () => request('tasks', scopes.Studio, { draft: true, mutationId: 'interrupted' });
  const lost = await open();
  assert.equal(lost.status, 201);
  assert.ok(lost.destroyed);
  assert.ok(lost.headers['Content-Length'] > Buffer.byteLength(lost.chunks.join('')));
  assert.throws(() => lost.json(), SyntaxError);
  const saved = studio.snapshot().tasks.filter(t => t.draft);
  assert.equal(saved.length, 1);
  const retry = await open();
  assert.equal(retry.status, 200);
  assert.equal(retry.json().task.id, saved[0].id);
  assert.equal(studio.metrics().operations.draft.commits, 1);
  assert.equal(studio.metrics().endpoints['POST /v0/tasks'].distinctMutations, 1);
});

test('an unanswered create commits once and a later explicit reopen returns the same IDs', async t => {
  const { studio, request } = capture(t, { drafts: 'none' });
  studio.loseNextAck('draft');
  const open = () => request('tasks', scopes.Studio, { draft: true });
  assert.equal((await open()).destroyed, true);
  const only = studio.snapshot().tasks.filter(task => task.draft);
  assert.equal(only.length, 1);
  const retried = await open();
  assert.equal(retried.status, 200);
  assert.deepEqual(retried.json().task, only[0]);
  assert.equal(studio.metrics().operations.draft.commits, 1);
});
