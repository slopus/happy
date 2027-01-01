import assert from 'node:assert/strict';

// This oracle is deliberately independent of the fixture and its manifest.
// Decode canonical identifiers from the observed rows. Match numeric namespaces
// and cover the whole ordinal range exactly once, even if layout order changes.
export const sizes = [
  ...Array(10).fill(500), ...Array(15).fill(1000),
  ...Array(15).fill(2000), ...Array(10).fill(5000),
];

function ordinal(id, kind, number) {
  assert.equal(typeof id, 'string');
  assert.equal(id.length, 24, 'canonical session identifier length');
  assert.equal(id[0], kind);
  assert.match(id.slice(1), /^\d+$/);
  assert.equal(Number(id.slice(1, 3)), number, 'wrong server namespace');
  return Number(id.slice(3));
}

export function checkRows(number, rows) {
  const count = sizes[number - 1];
  assert(count && rows.length === count, `server ${number} expected ${count} sessions, got ${rows.length}`);
  const seen = new Uint8Array(count + 1);
  let final;
  for (const row of rows) {
    const n = ordinal(row.taskId, 't', number);
    assert.equal(ordinal(row.agentId, 'a', number), n, 'task and agent ordinals disagree');
    assert(n >= 1 && n <= count, 'session outside the server range');
    assert.equal(seen[n], 0, `duplicate session ${n}`);
    seen[n] = 1;
    const match = / · S(\d{2})T(\d{5})$/.exec(row.title);
    assert(match && Number(match[1]) === number && Number(match[2]) === n, 'title and server identity disagree');
    if (n === count) final = row;
  }
  for (let n = 1; n <= count; n++) assert.equal(seen[n], 1, `missing session ${n}`);
  return final;
}
