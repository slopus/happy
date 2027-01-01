import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { runStore } from '../integration/run.mjs';
import { networkDelta } from './measure.mjs';

// Clock only the workspace handoff. The QA login and signed grants are obtained
// before the timer starts. The packaged-app check measures the full click path.
for (const rows of [5, 1000]) {
  for (const delayMs of [0, 150]) {
    await runStore({ target: 'mac', rows, settings: { 'ui.theme': 'dark' } }, async ({ client, studio, fixture }) => {
      const orbit = fixture.server('Orbit');
      orbit.seedTasks(rows);
      const activate = { Studio: await client.prepare('Studio'), Orbit: await client.prepare('Orbit') };
      const expected = {};
      for (const [label, server] of Object.entries({ Studio: studio, Orbit: orbit })) {
        server.delay('bootstrap', delayMs);
        server.delay('events', delayMs);
        expected[label] = server.orderedTasks().map(task => task.taskId);
      }
      const visits = [];
      for (const label of ['Orbit', 'Studio', 'Orbit', 'Studio', 'Orbit', 'Studio']) {
        const target = fixture.server(label);
        const before = target.metrics();
        const mark = target.timings().length;
        const startMetrics = await client.metrics();
        const start = performance.now();
        const initial = await activate[label]();
        const handoffMs = performance.now() - start;
        assert.equal(initial.server, label);
        if (!initial.restored) assert.equal(initial.rowCount, 0, 'previous server rows exposed during handoff');
        // Observe the service-side stream subscription instead of repeatedly
        // dispatching an input to the client. The store opens it after restore.
        const deadline = start + 10000;
        while (target.metrics().activeStreams !== 1 && performance.now() < deadline) await delay(2);
        assert.equal(target.metrics().activeStreams, 1, 'expected one stream after switch');
        const state = await client.state();
        assert.equal(state.restored, true);
        assert.equal(state.server, label);
        assert.equal(state.rowCount, rows);
        if (label === 'Studio') assert.equal(state.theme.toLowerCase(), 'dark');
        const metrics = await client.metrics();
        const network = networkDelta(before, target.metrics());
        const requests = target.timings().slice(mark);
        const stream = requests.find(request => request.op === 'stream');
        const bootstrap = requests.find(request => request.op === 'bootstrap');
        assert(stream && stream.startedMs >= start, 'missing first stream request');
        assert.deepEqual((await client.projection()).rows.map(row => row.id), expected[label]);
        const other = label === 'Studio' ? orbit : studio;
        for (let i = 0; other.metrics().activeStreams && i < 100; i++) await delay(2);
        assert.equal(other.metrics().activeStreams, 0, 'inactive server still connected');
        visits.push({ label, visit: visits.filter(v => v.label === label).length + 1,
          handoffMs, firstRestoredStreamMs: stream.startedMs - start,
          requestStartMs: bootstrap ? bootstrap.startedMs - start : null,
          responseWaitMs: bootstrap ? bootstrap.sentMs - bootstrap.startedMs : null,
          responseToStreamMs: bootstrap ? stream.startedMs - bootstrap.sentMs : null,
          updateMs: metrics.updateMs - startMetrics.updateMs, rssBytes: metrics.rssBytes, network });
      }
      // Return to A while the old B response is held. Neither the late reply
      // nor the old grant may restore a view belonging to B.
      const gate = orbit.holdNext('bootstrap');
      const pending = await activate.Orbit();
      assert.equal(pending.rowCount, 0);
      assert.equal(pending.restored, false);
      const timeout = AbortSignal.timeout(5000);
      try {
        await Promise.race([gate.entered, new Promise((_, reject) => {
          timeout.addEventListener('abort', () => reject(Error('Held response did not arrive')), { once: true });
        })]);
        const start = performance.now();
        const latest = await activate.Studio();
        assert.equal(latest.server, 'Studio');
        const ready = await client.until(s => s.restored && s.server === 'Studio', 'fast return to Studio');
        const returnMs = performance.now() - start;
        assert.equal(ready.rowCount, rows);
        gate.release();
        await delay(35);
        assert.equal((await client.state()).server, 'Studio');
        assert.deepEqual((await client.projection()).rows.map(row => row.id), expected.Studio);
        assert.equal(orbit.metrics().activeStreams, 0);
        assert.equal(studio.metrics().activeStreams, 1);
        console.log(JSON.stringify({ target: 'mac', rows, delayMs, visits, returnMs }));
      } finally { gate.release(); }
    });
  }
}
