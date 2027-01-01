import assert from 'node:assert/strict';
import test from 'node:test';
import { createModel, cursor, envelope } from './model.mjs';

test('only the intended scope contains each synthetic result and unread row', () => {
  const studio = createModel('Studio');
  const snapshot = studio.snapshot(cursor(10));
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

test('a second workspace, seeded settings and inserted activity keep existing task identities', async () => {
  const { createWorkspace } = await import('./workspace.mjs');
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
