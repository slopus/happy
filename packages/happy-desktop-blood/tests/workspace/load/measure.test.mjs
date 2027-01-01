import assert from 'node:assert/strict';
import test from 'node:test';
import { checkBudget, networkDelta } from './measure.mjs';

const stream = 'GET /v0/events/stream';
const bootstrap = 'GET /v0/bootstrap/desktop';
const events = 'GET /v0/events';
const counts = (requests, responseBytes, errors = 0) => ({ requests, requestBytes: 0, responseBytes, errors });

test('endpoint deltas include bytes on an existing open stream and catch-up errors', () => {
  const before = { endpoints: { [bootstrap]: counts(1, 300), [stream]: counts(1, 200) } };
  const after = { endpoints: { [bootstrap]: counts(1, 300), [stream]: counts(1, 500), [events]: counts(2, 700, 1) } };
  assert.deepEqual(networkDelta(before, after), { [stream]: counts(0, 300), [events]: counts(2, 700, 1) });
  assert.throws(() => networkDelta(after, before), /missing endpoint/);
  after.endpoints[bootstrap].responseBytes = 290;
  assert.throws(() => networkDelta(before, after), /nonmonotonic responseBytes/);
});

test('steady changes publish in batches without requests or structural rebuilds', () => {
  const report = {
    workload: { durable: 1000, disconnects: 0, gaps: 0 },
    network: { [stream]: counts(0, 500) }, streamsOpen: 1, rowsReindexed: 0, publications: 420,
  };
  checkBudget(report);
  for (const change of [{ streamsOpen: 2 }, { rowsReindexed: 1 }, { publications: 1000 }, { publications: 0 },
    { network: { [bootstrap]: counts(1, 100) } }, { network: { [events]: counts(1, 100) } },
    { network: { 'GET /v0/me/devices': counts(1, 100) } }]) {
    assert.throws(() => checkBudget({ ...report, ...change }));
  }
});

test('a disconnect and an expired range allow one full reload with bounded catch-up', () => {
  const network = { [stream]: counts(2, 4000), [events]: counts(2, 200, 1), [bootstrap]: counts(1, 400) };
  const report = {
    workload: { durable: 10000, disconnects: 2, gaps: 1 }, network,
    streamsOpen: 1, rowsReindexed: 0, publications: 1540,
  };
  checkBudget(report);
  for (const change of [{ [stream]: counts(3, 3000) }, { [events]: counts(17, 500, 1) },
    { [events]: counts(2, 200, 2) }, { [bootstrap]: counts(2, 800) }]) {
    assert.throws(() => checkBudget({ ...report, network: { ...network, ...change } }));
  }
});
