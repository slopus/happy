import assert from 'node:assert/strict';
import test from 'node:test';
import { createModel, cursor, envelope, scopes } from './model.mjs';

import { createWorkspace } from './workspace.mjs';

test('only the intended scope contains each synthetic result and unread row', () => {
  const studio = createModel('Studio');
  const snapshot = studio.snapshot(cursor(10));
  assert.equal(snapshot.health.capabilities.sidebarLayout, true);
  assert.equal(snapshot.health.capabilities.search, true);
  assert.equal(snapshot.health.capabilities.searchV2, true);
  assert.equal(snapshot.tasks.length, 5);
  assert.equal(snapshot.sidebar.entries[0].widgetId, 'pin');
  assert.deepEqual(studio.orderedTasks().map(task => task.unread), [0, 0, 1, 0, 0]);
  assert.equal(snapshot.tasks[1].agent.status, 'running');
  assert.deepEqual(studio.search({ q: 'design' }).results.map(hit => hit.title), ['Design review', 'Update design tokens']);
  assert.equal(studio.search({ q: 'retire' }).results[0].archived, true);
  assert.deepEqual(studio.search({ q: 'xyzzy' }).results, []);
  for (const [server, title] of [['Orbit', 'Orbit launch checklist'], ['Harbor', 'Gather launch notes']]) {
    const model = createModel(server);
    assert.deepEqual(model.orderedTasks().map(row => row.name), [title]);
    assert.deepEqual(model.search({ q: 'design' }).results, []);
    assert.notEqual(model.snapshot(cursor(10)).profile.userId, snapshot.profile.userId);
  }
});

test('ordered replay rows map to distinct layout entries and snapshot changes are independent', () => {
  const model = createModel('Studio', { rows: 1000 });
  const before = model.snapshot(cursor(10));
  const rows = model.orderedTasks();
  assert.equal(new Set(rows.map(row => row.taskId)).size, 1000);
  assert.deepEqual(rows.map(row => `task:${row.taskId}`), before.sidebar.entries.map(entry => entry.item));
  const row = rows.at(-1);
  model.apply(envelope(11, 'task.updated', { taskId: row.taskId, version: cursor(11), changes: { name: 'Changed' } }));
  model.apply(envelope(12, 'agent.updated', { agentId: row.agentId, version: cursor(12), changes: { status: 'running' } }));
  model.apply(envelope(13, 'feed.highlights.updated', { highlightsUnread: 7 }));
  const after = model.snapshot(cursor(13));
  assert.equal(after.tasks.at(-1).name, 'Changed');
  assert.equal(after.tasks.at(-1).agent.status, 'running');
  assert.equal(after.feedHighlightsUnread, 7);
  assert.equal(before.tasks.at(-1).name, row.name);
  assert.equal(before.tasks.at(-1).agent.status, 'idle');
  assert.match(before.cursor, /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.ok(before.cursor < after.cursor);
});

test('a second workspace, seeded settings and inserted activity keep existing task identities', () => {
  const fixture = createWorkspace({ multiSpace: true, rows: 80, settings: { 'ui.theme': 'dark' } });
  const studio = fixture.server('Studio');
  const before = studio.orderedTasks();
  const work = studio.orderedTasks('work');
  assert.equal(studio.snapshot().userSettings[0].value, 'dark');
  assert.equal(work.length, 3);
  assert.equal(studio.snapshot().sidebar.entries.filter(e => e.spaceId === 'work').length, work.length);
  assert.equal(fixture.server('Orbit').snapshot().userSettings.length, 0);
  assert.equal(fixture.server('Harbor').orderedTasks('work').length, 0);
  const inserted = studio.insertActivity('New feedback');
  const after = studio.orderedTasks();
  assert.equal(after[1].taskId, inserted);
  assert.deepEqual(after.filter(row => row.taskId !== inserted), before);
  assert.deepEqual(studio.orderedTasks('work'), work);
  assert.equal(studio.snapshot().sidebar.entries[1].item, `task:${inserted}`);
  assert.equal(studio.snapshot().sidebar.revision, 2);
  assert.equal(studio.snapshot().cursor, cursor(11));
  fixture.close();
});


test('a second account on the same host receives only its own snapshot and settings', () => {
  const fixture = createWorkspace({ sharedStudio: true, settings: { 'ui.theme': 'dark' } });
  const mine = fixture.server('MinaStudio');
  const snapshot = mine.snapshot();
  assert.equal(scopes.MinaStudio.serverId, scopes.Studio.serverId);
  assert.equal(snapshot.config.node.name, 'Studio');
  assert.equal(snapshot.profile.userId, scopes.MinaStudio.userId);
  assert.equal(snapshot.profile.name, 'Mina Park');
  assert.deepEqual(snapshot.userSettings, []);
  assert.deepEqual(snapshot.tasks.map(task => task.name), ['Gather launch notes']);
  assert.notEqual(snapshot.tasks[0].id, fixture.server('Harbor').snapshot().tasks[0].id);
  mine.insertActivity('Another note');
  assert.equal(fixture.server('Studio').orderedTasks().length, 5);
  assert.equal(fixture.server('Studio').sequence(), 10);
  fixture.close();
});
