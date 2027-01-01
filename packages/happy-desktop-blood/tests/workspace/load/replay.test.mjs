import assert from 'node:assert/strict';
import test from 'node:test';
import { createModel, cursor } from '../fixture/model.mjs';
import { assertProjection, createReplay } from './replay.mjs';

// Cross-check the oracle against the server's own snapshot and version chains,
// advancing a virtual clock instead of making a unit test take 94 seconds.
test('three deterministic cycles retain ordered tasks, versions and the cursor across gaps', async () => {
  const model = createModel('Studio', { rows: 1000 });
  const versions = new Map();
  let now = 0, sequence = 10, closes = 0, gaps = 0, hints = 0, older = 0;
  let lastRename;
  const server = {
    sequence: () => sequence,
    orderedTasks: model.orderedTasks,
    snapshot: () => model.snapshot(cursor(sequence)),
    disconnect() { closes++; },
    publish(batch) {
      for (const event of batch) {
        assert.equal(event.cursor, cursor(++sequence));
        const { taskId, agentId, version, previousVersion } = event.payload;
        if (version) {
          const id = taskId ?? agentId;
          assert.equal(previousVersion, versions.get(id) ?? cursor(1));
          versions.set(id, version);
        }
        if (event.type === 'task.updated') lastRename = event;
        model.apply(event);
      }
    },
    replay([event]) {
      assert.equal(event.type, 'task.updated');
      assert.equal(event.payload.taskId, modelId);
      if (event.cursor < lastRename.cursor) older++;
      else hints++;
    },
    gap(events) { gaps++; server.publish(events); server.disconnect(); },
  };
  const modelId = server.orderedTasks()[5].taskId;
  const replay = createReplay(server, { now: () => now, delay: ms => { now += ms; } });
  const before = replay.expected();
  const offscreen = await replay.offscreen();
  assert.equal(offscreen.elapsedMs, 10000);
  assert.equal(offscreen.durable, 1000);
  assert.deepEqual(replay.expected().rows.slice(0, 900), before.rows.slice(0, 900));
  assert.notDeepEqual(replay.expected().rows.slice(900), before.rows.slice(900));
  for (let cycle = 1; cycle <= 3; cycle++) {
    const active = replay.cycle();
    await assert.rejects(replay.cycle(), /cannot overlap/);
    const report = await active;
    assert.equal(report.cycle, cycle);
    assert.equal(report.durable, 10000);
    assert.equal(report.elapsedMs, 28000);
    assert.equal(report.duplicates, 200);
    assert.equal(report.outOfOrder, 100);
    assert.equal(report.missing, 10);
    assert.equal(replay.progress().running, false);
    const { cursor: position, feedHighlightsUnread: feedUnread, tasks, conversationMentions } = server.snapshot();
    const rows = tasks.map(({ id, name, agent }) => ({
      id, title: name, running: agent.status === 'running',
      unread: conversationMentions.find(read => read.agentId === agent.id)?.mentions ?? 0,
    }));
    const expected = replay.expected();
    assertProjection({ cursor: position, rows, feedUnread }, expected);
    assert.deepEqual(rows.slice(0, 5), before.rows.slice(0, 5));
    assert.throws(() => assertProjection({ ...expected, cursor: before.cursor }, expected), /cursor/);
    rows[5].title = 'Stale';
    assert.throws(() => assertProjection({ cursor: position, rows, feedUnread }, expected), /task at index 5/);
    rows[5] = rows[0];
    assert.throws(() => assertProjection({ cursor: position, rows, feedUnread }, expected), /duplicate task/);
  }
  assert.deepEqual({ sequence, closes, gaps, hints, older },
    { sequence: 31010, closes: 6, gaps: 3, hints: 600, older: 300 });
});
