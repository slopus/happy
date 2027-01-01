import { createIO } from './io.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const stats = { ticks: 0, streamFrames: 0, httpResponses: 0, updateCount: 0, updateMs: 0, maxUpdateMs: 0 };
let wasm, slot = 0n, timer, deadline = Infinity, report;
const draftCalls = new Map();

function receive(kind, id, status, text) {
  if (kind === 9 && draftCalls.has(id)) {
    const call = draftCalls.get(id);
    call.responseMs = Math.round(performance.now() - call.start);
    call.status = status;
  }
  const data = encoder.encode(text);
  const p = data.length ? wasm.blood_alloc(data.length, 16) >>> 0 : 0;
  if (data.length && !p) throw Error('Input allocation failed');
  if (p) new Uint8Array(wasm.memory.buffer, p, data.length).set(data);
  try {
    const start = performance.now();
    wasm.hb_test_step(kind, id, status, start, 0, p, data.length);
    if (kind === 100) return;
    const elapsed = performance.now() - start;
    stats.updateCount++;
    stats.updateMs += elapsed;
    stats.maxUpdateMs = Math.max(stats.maxUpdateMs, elapsed);
    if (kind === 0) stats.ticks++;
    if (kind === 9) stats.httpResponses++;
    if (kind === 13 && status === 1) stats.streamFrames++;
  } finally {
    if (p) wasm.blood_free(p, data.length);
  }
}

// The hosted adapter checks the logical origin for conditional profile edits.
// Every physical URL below is still relative to the test server on loopback.
const logical = document.documentElement.dataset.logical;
if (location.hostname !== '127.0.0.1' || !['studio', 'orbit', 'harbor'].includes(logical)) throw Error('Invalid QA scope');
const env = {
  ...createIO({ memory: () => wasm.memory, receive }, `https://${logical}.happybases.com`),
  hb_slot(value) { if (value) slot = value; return slot; },
  hb_invalidate() {},
  hb_drag() {}, hb_damage() {}, hb_frame_next() {},
  hb_wake(delay) {
    const next = performance.now() + delay;
    if (next >= deadline) return;
    deadline = next;
    clearTimeout(timer);
    timer = setTimeout(() => {
      deadline = Infinity;
      receive(0, 0, 0, '');
    }, delay);
  },
  hb_test_report(p, n) {
    report = JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, p >>> 0, n)));
  },
};
// Distinguish one request from the store from a lower-level transport retry.
// Keep only timings and status, never the payload, credentials or address.
const request = env.hb_request;
env.hb_request = (mode, mp, mn, up, un, ...args) => {
  const text = (p, n) => decoder.decode(new Uint8Array(wasm.memory.buffer, p >>> 0, n));
  const draft = text(mp, mn) === 'POST' && text(up, un).endsWith('/v0/tasks');
  const id = request(mode, mp, mn, up, un, ...args);
  if (draft && id && draftCalls.size < 16) draftCalls.set(id, { start: performance.now() });
  return id;
};
const result = await WebAssembly.instantiateStreaming(fetch('/store.wasm'), { env });
wasm = result.instance.exports;
wasm.__wasm_call_ctors?.();
window.command = input => {
  if (input.op === 'draftTrace') return Array.from(draftCalls.values(), ({ status, responseMs }) => ({ status, responseMs }));
  if (input === 'metrics') {
    return { ...stats, wasmBytes: wasm.memory.buffer.byteLength, heapBytes: performance.memory?.usedJSHeapSize };
  }
  report = undefined;
  receive(100, 0, 0, JSON.stringify(input));
  if (report == null) throw Error('Invalid workspace command');
  return report;
};
// Start the actual controller before the test driver can request a connection.
// Only the controller may bind local and online workspace permissions.
if (!window.command({ op: 'hosted' })) throw Error('Failed to start hosted controller');
