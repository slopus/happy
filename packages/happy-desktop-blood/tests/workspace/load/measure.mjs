import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { assertProjection, createReplay } from './replay.mjs';

const snapshotPath = 'GET /v0/bootstrap/desktop';
const eventsPath = 'GET /v0/events';
const streamPath = 'GET /v0/events/stream';
const endpoints = [snapshotPath, eventsPath, streamPath];

// Compare application payload bytes, excluding headers and transport framing.
export function networkDelta(before, after) {
  const result = {};
  for (const key of Object.keys(before.endpoints)) {
    assert(Object.hasOwn(after.endpoints, key), `missing endpoint ${key}`);
  }
  for (const [key, values] of Object.entries(after.endpoints)) {
    const delta = {};
    for (const field of ['requests', 'requestBytes', 'responseBytes', 'errors']) {
      const n = values[field] - (before.endpoints[key]?.[field] ?? 0);
      assert(Number.isSafeInteger(n) && n >= 0, `nonmonotonic ${field} for ${key}`);
      delta[field] = n;
    }
    if (Object.values(delta).some(value => value !== 0)) result[key] = delta;
  }
  return result;
}

// Store-only checks deliberately run without any additional navigation or input.
// UI tests use the same replay but can legitimately trigger scoped searches.
export function checkBudget(report) {
  const { network, workload, rowsReindexed, publications, streamsOpen } = report;
  const count = path => network[path]?.requests ?? 0;
  assert.equal(streamsOpen, 1, 'expected exactly one settled stream');
  for (const key of Object.keys(network)) assert(endpoints.includes(key), `unexpected ${key}`);
  assert.equal(count(snapshotPath), workload.gaps, 'one new snapshot per lost range');
  assert.equal(count(streamPath), workload.disconnects, 'one stream replacement per forced disconnect');
  assert.equal(network[eventsPath]?.errors ?? 0, workload.gaps, 'one expired cursor per gap');
  assert.equal(network[snapshotPath]?.errors ?? 0, 0, 'no failed snapshots');
  assert.equal(network[streamPath]?.errors ?? 0, 0, 'no failed stream opens');
  assert(count(eventsPath) <= 8 * workload.disconnects, 'unbounded catch-up pages');
  assert(rowsReindexed >= 0 && rowsReindexed <= workload.gaps, 'content-only changes rebuilt the navigation index');
  assert(publications > 0 && publications < workload.durable, 'changes were not coalesced or published');
}

function clientDelta(before, after) {
  const result = {};
  for (const key of ['streamFrames', 'httpResponses', 'ticks', 'updateCount', 'updateMs']) {
    assert(Number.isFinite(after[key]) && Number.isFinite(before[key]), `missing ${key}`);
    result[key] = after[key] - before[key];
    assert(result[key] >= 0, `nonmonotonic ${key}`);
  }
  return result;
}

function memory(values) {
  const result = {};
  for (const key of ['wasmBytes', 'heapBytes', 'rssBytes']) {
    if (Number.isFinite(values[key])) result[key] = values[key];
  }
  return result;
}

export async function measureStore({ studio, client }, { clock, report = () => {} } = {}) {
  const replay = createReplay(studio, clock);
  const initial = studio.metrics();
  const start = await client.projection();
  const seed = assertProjection(start, replay.expected());
  assert.equal((await client.state()).restored, true, 'initial layout and settings are restored');
  assert.equal(initial.endpoints[snapshotPath]?.requests, 1, 'one initial sidebar read');
  assert.equal(initial.streams, 1, 'one initial SSE subscription');
  assert.equal(initial.activeStreams, 1);
  assert.deepEqual(Object.keys(initial.endpoints).sort(), [snapshotPath, streamPath].sort(), 'startup fanout');
  const initialMetrics = await client.metrics();
  report({ phase: 'start', seed, network: initial.endpoints, memory: memory(initialMetrics) });
  const results = [];
  let previous = start;
  for (const phase of ['offscreen', 'cycle', 'cycle', 'cycle']) {
    const before = studio.metrics();
    const metricsBefore = await client.metrics();
    const workload = await replay[phase]();
    const delivered = performance.now();
    try {
      await client.until(state => state.restored && state.phase === 'Ready' && state.cursor === workload.cursor,
        `${phase} settled on exact end cursor`, 15000);
    } catch (error) {
      // Only report public test counters, never the contents of state or responses.
      const { phase: clientPhase, cursor, revision, rowCount } = await client.state();
      const current = studio.metrics();
      report({ workload, failed: true, clientPhase, cursor, revision, rowCount,
        network: networkDelta(before, current), streamsOpen: current.activeStreams,
        updates: clientDelta(metricsBefore, await client.metrics()) });
      throw error;
    }
    const observedSettleMs = performance.now() - delivered;
    // Cursor acceptance precedes the coalesced publication by up to one batch.
    // Let the last tick drain before sampling and before starting a new phase.
    await delay(50);
    const metricsAfter = await client.metrics();
    const after = studio.metrics();
    const actual = await client.projection();
    const result = {
      workload, observedSettleMs, digest: assertProjection(actual, replay.expected()),
      network: networkDelta(before, after), streamsOpen: after.activeStreams,
      framesSent: after.frames - before.frames, eventsFetched: after.fetched - before.fetched,
      updates: clientDelta(metricsBefore, metricsAfter), memory: memory(metricsAfter),
      cumulativeMaxUpdateMs: metricsAfter.maxUpdateMs,
      rowsReindexed: actual.rowsRevision - previous.rowsRevision,
      publications: actual.revision - previous.revision,
    };
    // Preserve the measured evidence even if a budget regresses.
    report(result);
    checkBudget(result);
    results.push(result);
    previous = actual;
  }
  return results;
}
