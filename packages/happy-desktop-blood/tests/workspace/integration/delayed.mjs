// Deterministically deliver responses *after* cancellation in one optimized Wasm
// instance. Real hosted server changes have separate origins and fresh Wasm heaps.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWorkspace, cursor, envelope, scopes } from '../fixture/workspace.mjs';

export async function delayed() {
  let wasm, report, slot = 0n, now = 10000;
  const sent = [];
  const wakes = [];
  const cancelled = new Set();
  const decoder = new TextDecoder();
  const bytes = (p, n) => decoder.decode(new Uint8Array(wasm.memory.buffer, p, n));
  function unexpectedAuth() { throw Error('Unexpected authentication in the cancellation-only probe'); }
  const env = {
    hb_slot(value) { if (value) slot = value; return slot; },
    hb_test_report(p, n) { report = JSON.parse(bytes(p, n)); },
    hb_wake(delay) { wakes.push(delay); }, hb_invalidate() {}, hb_load: () => 0, hb_store: () => 1, hb_remove: () => 1,
    // The cancellation probe runs without a store. Platform runs use actual storage.
    hb_local: () => 0, hb_profile_patch() { throw Error('Unexpected profile write during cancellation test'); },
    hb_bind_signal: unexpectedAuth, hb_origin: unexpectedAuth, hb_digest: unexpectedAuth,
    hb_authorize: unexpectedAuth, hb_secret: unexpectedAuth, hb_navigate: unexpectedAuth,
    hb_avatar_release: unexpectedAuth, hb_avatar_prepare_scoped: unexpectedAuth,
    hb_damage() {}, hb_frame_next() {}, hb_drag() {},
    hb_random: () => 0, hb_wall_ms: () => now,
    hb_request(mode, mp, mn, p, n) {
      const { pathname } = new URL(bytes(p, n));
      return sent.push(`${bytes(mp, mn)} ${pathname}`);
    },
    hb_cancel(id) { cancelled.add(id); },
  };
  const binary = readFileSync(join(process.env.WORKSPACE_TEST_BUILD, 'store.wasm'));
  wasm = (await WebAssembly.instantiate(binary, { env })).instance.exports;
  wasm.__wasm_call_ctors?.();
  function step(kind, id = 0, status = 0, input = '') {
    const data = new TextEncoder().encode(typeof input === 'string' ? input : JSON.stringify(input));
    const p = data.length ? wasm.blood_alloc(data.length, 16) >>> 0 : 0;
    if (p) new Uint8Array(wasm.memory.buffer, p, data.length).set(data);
    try {
      report = undefined;
      wasm.hb_test_step(kind, id, status, now, 0, p, data.length);
      return report;
    } finally { if (p) wasm.blood_free(p, data.length); }
  }
  const command = (op, fields = {}) => step(100, 0, 0, { op, ...fields });
  function connect(label, epoch) {
    const { accountId, userId, serverId, name, email } = scopes[label];
    const state = command('connect', { account: accountId, server: serverId, user: userId,
      epoch, label, name, email, base: 'http://127.0.0.1:0' });
    assert.equal(state.rowCount, 0);
    assert.equal(sent.at(-1), 'GET /v0/bootstrap/desktop');
    return sent.length;
  }
  const fixture = createWorkspace();
  const studio = fixture.server('Studio');
  const orbit = fixture.server('Orbit');
  const old = connect('Studio', 1);
  const current = connect('Orbit', 2);
  assert.ok(cancelled.has(old));
  step(9, current, 200, orbit.snapshot());
  const ready = command('state');
  assert.equal(ready.server, 'Orbit');
  assert.equal(ready.rowCount, 1);
  const stream = sent.length;
  assert.equal(sent.at(-1), 'GET /v0/events/stream');
  step(9, old, 200, studio.snapshot());
  step(9, old, 401, {});
  assert.deepEqual(command('state'), ready);
  assert.equal(command('access'), 'allowed');
  assert.equal(command('projection').rows[0].title, 'Orbit launch checklist');

  const next = connect('Harbor', 3);
  assert.ok(cancelled.has(stream));
  step(9, next, 200, fixture.server('Harbor').snapshot());
  const harbor = command('state');
  const change = envelope(11, 'feed.highlights.updated', { highlightsUnread: 47 });
  step(13, stream, 1, `id: ${change.cursor}\nevent: ${change.type}\ndata: ${JSON.stringify(change)}`);
  assert.deepEqual(command('state'), harbor);
  assert.equal(harbor.account, 'Mina Park');
  assert.equal(command('projection').rows[0].title, 'Gather launch notes');

  const pending = connect('Studio', 4);
  const idle = command('reset');
  assert.equal(idle.phase, 'Idle');
  assert.ok(cancelled.has(pending));
  step(9, pending, 200, studio.snapshot());
  assert.deepEqual(command('state'), idle);
  const refused = connect('Studio', 5);
  step(9, refused, 403, { code: 'server_waitlisted' });
  assert.equal(command('access'), 'unavailable');
  assert.equal(command('access'), 'allowed');
  const expired = connect('Studio', 6);
  step(9, expired, 401, {});
  assert.equal(command('access'), 'unauthorized');
  assert.equal(command('access'), 'allowed');

  // Bound an endless sequence of empty, cursor-advancing pages without real sleeps.
  const again = connect('Studio', 7);
  step(9, again, 200, studio.snapshot());
  step(13, sent.length, 0);
  // A timer which fires just before the deadline must not consume the retry.
  assert.equal(wakes.at(-1), 500);
  wakes.length = 0;
  now += 499;
  step(0);
  assert.equal(sent.at(-1), 'GET /v0/events/stream');
  assert.equal(wakes.at(-1), 1);
  now += 1;
  step(0);
  const count = sent.length;
  for (let i = 1; i <= 128; i++) {
    assert.equal(sent.length, count + i - 1);
    assert.equal(sent.at(-1), 'GET /v0/events');
    step(9, sent.length, 200, { events: [], cursor: cursor(i + 10), latestCursor: cursor(1000) });
  }
  assert.equal(sent.length, count + 127);
  now += 1000;
  step(0);
  assert.equal(sent.at(-1), 'GET /v0/bootstrap/desktop');
  command('reset');
  fixture.close();
}
