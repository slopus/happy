import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { cursor, envelope } from '../fixture/model.mjs';

// Keep the first five canonical rows searchable during typing and scrolling.
const rowCount = 1000;
const firstDynamic = 5;
const tickMs = 10;

export function assertProjection(actual, expected) {
  assert.equal(actual.cursor, expected.cursor, 'last accepted event cursor');
  assert.equal(actual.feedUnread, expected.feedUnread, 'feed highlights count');
  assert.equal(actual.rows.length, expected.rows.length, 'visible task count');
  const seen = new Set();
  for (const [i, row] of actual.rows.entries()) {
    assert(!seen.has(row.id), `duplicate task at index ${i}`);
    seen.add(row.id);
    assert.deepEqual(row, expected.rows[i], `task at index ${i}`);
  }
  return createHash('sha256').update(JSON.stringify(expected)).digest('hex');
}

// The loopback fixture is the wire source. Keep a separate ordered projection
// driven by the intended changes, so a dropped or corrupt fixture update fails
// the same comparison as a client applying a stale hint.
export function createReplay(studio, clock = { now: () => performance.now(), delay }) {
  const tasks = studio.orderedTasks();
  assert.equal(tasks.length, rowCount, 'use createWorkspace({rows:1000})');
  assert.equal(new Set(tasks.map(t => t.taskId)).size, rowCount);
  let sequence = studio.sequence();
  let feedUnread = studio.snapshot().feedHighlightsUnread;
  let cycle = 0;
  let running = false;
  let progress = { phase: 'idle', cycle };

  function expected() {
    return {
      cursor: cursor(sequence), feedUnread,
      rows: tasks.map(t => ({
        id: t.taskId, title: t.name, running: t.status === 'running', unread: t.unread,
      })),
    };
  }

  function update(t, agent, changes) {
    const field = agent ? 'agentVersion' : 'version';
    const previousVersion = t[field];
    const version = cursor(++sequence);
    t[field] = version;
    const event = envelope(sequence, agent ? 'agent.updated' : 'task.updated', {
      ...(agent ? { agentId: t.agentId } : { taskId: t.taskId }),
      previousVersion, version, changes,
    });
    event.payload.changes.updatedAt = event.occurredAt;
    return event;
  }

  // Mirror the two notifications for a rename. Some pairs span ticks, so
  // the client must track the versions of the task and its agent separately.
  function change(i, offscreen) {
    const pair = Math.floor(i / 2);
    // Rename the same visible task every 50 events. A stale notification
    // would visibly revert its title if the client ignored cursor order.
    const slot = offscreen ? 900 + pair % 100 : pair % 25 === 0 ? firstDynamic
      : firstDynamic + 1 + (pair * 37 + cycle * 17) % (rowCount - firstDynamic - 1);
    const t = tasks[slot];
    if (offscreen || pair % 5 < 3) {
      if (i % 2 === 0) {
        t.name = `Review ${slot + 1} · change ${sequence + 1}`;
        return update(t, false, { name: t.name });
      }
      return update(t, true, { title: t.name, titleStatus: 'ready' });
    }
    if (i % 2 === 0 && pair % 5 === 3) {
      t.status = t.status === 'running' ? 'idle' : 'running';
      return update(t, true, { status: t.status });
    }
    if (i % 100 === 98) {
      feedUnread = (feedUnread + 1) % 17;
      return envelope(++sequence, 'feed.highlights.updated', { highlightsUnread: feedUnread });
    }
    return envelope(++sequence, 'files.updated', {
      workspaceId: t.taskId, agentId: t.agentId, paths: [`/context/report-${i}.txt`],
    });
  }

  async function run(offscreen) {
    assert(!running, 'replay phases cannot overlap');
    assert.equal(studio.sequence(), sequence, 'unexpected external mutation between phases');
    running = true;
    if (!offscreen) cycle++;
    const started = clock.now();
    progress = {
      phase: offscreen ? 'offscreen' : 'cycle', cycle, durable: 0,
      duplicates: 0, outOfOrder: 0, disconnects: 0, gaps: 0, missing: 0,
      maxLatenessMs: 0, elapsedMs: 0, cursor: cursor(sequence),
    };
    let older;
    try {
      const ticks = offscreen ? 1000 : 2800;
      for (let tick = 0; tick < ticks; tick++) {
        const target = started + (tick + 1) * tickMs;
        const remaining = target - clock.now();
        if (remaining > 0) await clock.delay(remaining);
        progress.maxLatenessMs = Math.max(progress.maxLatenessMs, clock.now() - target);
        const count = tick < 2000 ? 1 : 10;
        const offset = progress.durable;
        const batch = Array.from({ length: count }, (_, j) => change(offset + j, offscreen));
        // A normal close tests bounded replay. For the second one, omit a
        // whole batch and force a new snapshot before any later hint arrives.
        if (!offscreen && tick === 2399) {
          await studio.gap(batch);
          progress.missing += count;
          progress.gaps++;
          progress.disconnects++;
        } else if (!offscreen && offset % 50 === 0) {
          // Publish first, then repeat *that cursor* before the rest of the
          // batch so equality and regression are exercised independently.
          const latest = batch[0];
          await studio.publish([latest]);
          await studio.replay([latest]);
          progress.duplicates++;
          if (older && offset % 100 === 50) {
            await studio.replay([older]);
            progress.outOfOrder++;
          }
          older = latest;
          if (count > 1) await studio.publish(batch.slice(1));
        } else {
          await studio.publish(batch);
          if (!offscreen && tick === 1199) {
            await studio.disconnect();
            progress.disconnects++;
          }
        }
        progress.durable += count;
        progress.cursor = cursor(sequence);
        progress.elapsedMs = clock.now() - started;
      }
      assert.equal(studio.sequence(), sequence, 'wrong fixture high-water mark');
      return { ...progress };
    } finally {
      running = false;
    }
  }
  return {
    offscreen: () => run(true), cycle: () => run(false),
    progress: () => ({ ...progress, running }), expected,
  };
}
