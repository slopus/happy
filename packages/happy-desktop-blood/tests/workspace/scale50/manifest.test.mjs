import assert from 'node:assert/strict';
import test from 'node:test';
import { account, servers, task, manifest } from './manifest.mjs';
import { sizes, checkRows } from './expect.mjs';

test('all 100,000 synthetic sessions have distinct paired IDs and searchable titles', () => {
  const samples = manifest().servers;
  assert.equal(servers.length, 50);
  for (const field of ['name', 'serverId', 'userId', 'instanceId', 'key']) {
    assert.equal(new Set(servers.map(s => s[field])).size, 50, `duplicate ${field}`);
  }
  const ids = new Set();
  let total = 0;
  for (const [index, server] of servers.entries()) {
    const number = index + 1;
    assert.equal(server.number, number);
    assert.equal(server.key, 'scale' + String(number).padStart(2, '0'));
    assert.equal(server.slug, server.key);
    assert.equal(server.accountId, account.accountId);
    assert.match(server.serverId, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-8[a-f\d]{3}-[a-f\d]{12}$/);
    assert.equal(server.rows, sizes[index]);
    const rows = Array.from({ length: sizes[index] }, (_, i) => task(server, i + 1));
    for (const { taskId, agentId } of rows) { ids.add(taskId); ids.add(agentId); }
    const last = checkRows(number, rows);
    assert.deepEqual(last, samples[index].last);
    assert.deepEqual(rows[0], samples[index].first);
    assert.deepEqual(rows[rows.length / 2 - 1], samples[index].middle);
    total += rows.length;
  }
  assert.equal(total, 100000);
  assert.equal(ids.size, 200000);
  assert.equal(samples.at(-1).last.title, 'Prepare a design review · S50T05000');
});

test('missing, mismatched, duplicated and foreign rows fail independent count checks', () => {
  const server = servers[0];
  const rows = Array.from({ length: 500 }, (_, i) => task(server, i + 1));
  assert.throws(() => task(server, 0), RangeError);
  assert.throws(() => task(server, 501), RangeError);
  assert.throws(() => checkRows(1, rows.slice(1)), /expected 500/);
  assert.throws(() => checkRows(1, rows.with(499, rows[0])), /duplicate/);
  assert.throws(() => checkRows(1, rows.with(499, task(servers[1], 500))), /wrong server/);
  assert.throws(() => checkRows(1, rows.with(3, { ...rows[3], agentId: rows[2].agentId })), /ordinals/);
  assert.throws(() => checkRows(1, rows.with(4, { ...rows[4], title: rows[3].title })), /title/);
});
