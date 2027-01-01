import assert from 'node:assert/strict';
import {createIO} from '../../../platform/web/io.mjs';

const prefix = 'engineering.happy.desktop.blood.';
const storage = new Map([['unrelated', 'untouched'], [prefix + 'layout', 'café']]);
let reads = 0, writes = 0, removes = 0, fail = false;
Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
    get length() { return storage.size; },
    key(index) { return [...storage.keys()][index]; },
    getItem(key) {
        assert.ok(key.startsWith(prefix));
        reads++;
        return storage.get(key) ?? null;
    },
    setItem(key, value) {
        if (fail) throw Error('Synthetic quota error');
        writes++;
        storage.set(key, value);
    },
    removeItem(key) { removes++; storage.delete(key); },
}});

const memory = new WebAssembly.Memory({initial: 20});
const bytes = new Uint8Array(memory.buffer);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
function put(p, value) {
    const data = encoder.encode(value);
    bytes.set(data, p);
    return [p, data.length];
}
function make() { return createIO({memory: () => memory, receive: assert.fail}); }
const key = put(0, 'layout');
let io = make();
function get() {
    const size = io.hb_load(0, ...key, 512, 256);
    return decoder.decode(bytes.subarray(512, 512 + size));
}
function set(value) { return io.hb_store(0, ...key, ...put(128, value)); }

assert.equal(get(), 'café');
assert.equal(reads, 3);
assert.equal(io.hb_store(1, ...key, ...put(128, 'rejected')), 0);
assert.equal(io.hb_load(1, ...key, 512, 256), 0);
assert.equal(io.hb_remove(1, ...key), 0);
const start = performance.now();
for (let i = 0; i < 10000; i++) {
    const layout = `tab-${i}`;
    assert.equal(set(layout), 1);
    assert.equal(get(), layout);
}
const ms = performance.now() - start;
assert.deepEqual([reads, writes, removes], [3, 0, 0]);
assert.equal(io.hb_flush_preferences(), 1);
assert.equal(io.hb_flush_preferences(), 1);
assert.equal(writes, 1);
io = make();
assert.equal(get(), 'tab-9999');
assert.equal(set('temporary'), 1);
assert.equal(set('tab-9999'), 1);
assert.equal(io.hb_flush_preferences(), 1);
assert.equal(writes, 1);
assert.equal(set('next'), 1);
fail = true;
assert.equal(io.hb_flush_preferences(), 0);
assert.equal(get(), 'next');
fail = false;
assert.equal(io.hb_flush_preferences(), 1);
assert.equal(storage.get(prefix + 'layout'), 'next');
assert.equal(io.hb_remove(0, ...key), 1);
assert.equal(get(), '');
assert.equal(removes, 0);
assert.equal(io.hb_flush_preferences(), 1);
assert.equal(removes, 1);
assert.equal(storage.get('unrelated'), 'untouched');
assert.equal(storage.size, 1);
for (let i = 0; i < 256; i++) assert.equal(io.hb_store(0, ...put(0, `k${i}`), ...put(128, 'x')), 1);
assert.equal(io.hb_store(0, ...put(0, 'extra'), ...put(128, 'x')), 0);
assert.equal(io.hb_flush_preferences(), 1);
const marker = put(0, 'cloud.logout');
assert.equal(io.hb_store(0, ...marker, ...put(128, 'pending')), 1);
assert.equal(storage.get(prefix + 'cloud.logout'), 'pending');
assert.equal(io.hb_load(0, ...marker, 512, 256), 7);
io = make(); // No flush or pagehide before constructing the new application.
assert.equal(io.hb_load(0, ...marker, 512, 256), 7);
assert.equal(decoder.decode(bytes.subarray(512, 519)), 'pending');
fail = true;
assert.equal(io.hb_store(0, ...marker, ...put(128, 'new')), 0);
assert.equal(io.hb_load(0, ...marker, 512, 256), 7);
fail = false;
assert.equal(io.hb_remove(0, ...marker), 1);
assert.equal(storage.has(prefix + 'cloud.logout'), false);
assert.equal(io.hb_load(0, ...marker, 512, 256), 0);
console.log('Web logout marker survives a fresh adapter with a full preference cache and no pagehide');
storage.clear();
io = make();
bytes.fill(65, 1024, 1024 + 1048576);
for (let i = 0; i < 4; i++) assert.equal(io.hb_store(0, ...put(0, `big${i}`), 1024, 1048576), 1);
assert.equal(io.hb_store(0, ...put(0, 'extra'), 1024, 1), 0);
assert.equal(io.hb_flush_preferences(), 1);
Object.defineProperty(globalThis, 'localStorage', {get() { throw Error('Denied'); }});
io = make();
assert.equal(set('denied'), 0);
assert.equal(get(), '');
console.log(`Web memory cache handled 10000 updates and reads in ${ms.toFixed(1)} ms with one coalesced write`);
