import assert from 'node:assert/strict';
import { runStore } from '../integration/run.mjs';
import { measureStore } from './measure.mjs';

// Run targets in sequence, with a new isolated fixture for each target and a
// single client process per target for all four phases. Emit one JSON record per
// phase so evidence from an earlier phase survives a subsequent failed check.
const targets = process.argv.slice(2);
if (!targets.length) targets.push('mac', 'web');
assert(targets.every(target => target === 'mac' || target === 'web'), 'expected mac or web');
assert.equal(new Set(targets).size, targets.length, 'duplicate target');
let reference;
for (const target of targets) {
  const results = await runStore({ target, rows: 1000 }, host => measureStore(host, {
    report: result => console.log(JSON.stringify({ target, ...result })),
  }));
  const checkpoints = results.map(({ digest, workload }) => ({ digest, cursor: workload.cursor }));
  if (reference) assert.deepEqual(checkpoints, reference, 'projections and cursors must agree across hosts');
  reference = checkpoints;
}
