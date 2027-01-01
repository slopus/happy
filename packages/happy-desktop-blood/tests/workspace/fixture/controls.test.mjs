import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createWorkspace, envelope, scopes } from './workspace.mjs';

// In-process probes can inspect frames a real client would have buffered or discarded.
function capture(t, options) {
  const fixture = createWorkspace(options);
  t.after(() => fixture.close());
  async function request(path, scope = scopes.Studio) {
    const res = Object.assign(new EventEmitter(), {
      chunks: [],
      writeHead(status, headers) { Object.assign(this, { status, headers }); return this; },
      write(data) { this.chunks.push(data); },
      end(data) { this.write(data); this.emit('close'); },
      json() { return JSON.parse(this.chunks[0]); },
    });
    await fixture.workspace({ method: 'GET', url: `/v0/${path}` }, res, scope);
    return res;
  }
  return { fixture, studio: fixture.server('Studio'), request };
}

test('blocking every new HTTP request leaves the existing stream silent and connected', async t => {
  const { fixture, studio, request } = capture(t);
  const stream = await request('events/stream');
  const gate = fixture.holdAll();
  const waiting = request('me/devices?value=should-never-be-recorded');
  const orbit = request('health', scopes.Orbit);
  assert.equal(studio.metrics().endpoints['GET /v0/me/devices'].requests, 1);
  assert.equal(studio.timings().at(-1).sentMs, null);
  assert.equal(fixture.server('Orbit').timings().at(-1).sentMs, null);
  studio.heartbeat();
  studio.publish([envelope(11, 'feed.highlights.updated', { highlightsUnread: 2 })]);
  assert.equal(stream.chunks.length, 1);
  assert.equal(studio.metrics().activeStreams, 1);
  assert.equal(studio.metrics().frames, 0);
  gate.release();
  gate.release();
  assert.equal((await waiting).status, 200);
  assert.equal((await orbit).status, 200);
  assert.equal(stream.chunks.length, 2);
  assert.equal(studio.metrics().frames, 1);
  const [sse, devices] = studio.timings();
  assert.equal(sse.doneMs, null);
  assert.equal(sse.responseBytes, Buffer.byteLength(stream.chunks.join('')));
  assert.ok(devices.startedMs <= devices.readyMs && devices.readyMs <= devices.sentMs && devices.sentMs <= devices.doneMs);
  assert.equal(JSON.stringify([studio.timings(), studio.metrics()]).includes('should-never-be-recorded'), false);
  fixture.close();
  assert.ok(studio.timings()[0].doneMs >= sse.sentMs);
});

test('a scoped delay is applied once per request and timers close cleanly', async t => {
  const { fixture, studio, request } = capture(t);
  studio.delay('bootstrap', 20);
  const first = request('bootstrap/desktop?view=sidebar');
  assert.equal((await request('health', scopes.Orbit)).status, 200);
  assert.equal(studio.timings()[0].sentMs, null);
  assert.equal((await first).status, 200);
  const [timing] = studio.timings();
  assert.ok(timing.readyMs - timing.startedMs >= 19);
  studio.delay('bootstrap', 60000);
  const pending = request('bootstrap/desktop?view=sidebar');
  fixture.close();
  assert.equal((await pending).chunks.length, 0);
});

test('denied memberships never reach a workspace', async t => {
  const { studio, request } = capture(t);
  for (const field of ['accountId', 'serverId', 'userId']) {
    const mixed = { ...scopes.Studio, [field]: scopes.Harbor[field] };
    assert.equal((await request('health', mixed)).status, 401);
  }
  assert.deepEqual(studio.timings(), []);
});
