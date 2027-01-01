import assert from 'node:assert/strict';
import {createIO} from '../../../platform/web/io.mjs';

function store() {
    const values = new Map();
    return {
        get length() { return values.size; },
        key(i) { return [...values.keys()][i]; },
        getItem(key) { return values.get(key) ?? null; },
        setItem(key, data) { values.set(key, data); },
        removeItem(key) { values.delete(key); },
    };
}

const prefix = 'engineering.happy.desktop.blood.';
const local = store(), session = store(), events = [], listeners = new Map();
Object.defineProperties(globalThis, {
    localStorage: {value: local},
    sessionStorage: {value: session},
    addEventListener: {value: (kind, fn) => {
        assert.ok(!listeners.has(kind));
        listeners.set(kind, fn);
    }},
});
const memory = new WebAssembly.Memory({initial: 1});
const io = createIO({memory: () => memory, receive(...args) { events.push(args); }});
const bytes = new Uint8Array(memory.buffer);
const input = (offset, value) => {
    const data = new TextEncoder().encode(value);
    bytes.set(data, offset);
    return [offset, data.length];
};
function put(mode, key, value) { return io.hb_store(mode, ...input(0, key), ...input(512, value)); }
function get(mode, key) {
    const size = io.hb_load(mode, ...input(0, key), 2048, 1024);
    return new TextDecoder().decode(bytes.subarray(2048, 2048 + size));
}
assert.ok(put(2, 'cloud.login', 'marker'));
assert.equal(session.getItem(prefix + 'cloud.login'), 'marker');
assert.equal(local.getItem(prefix + 'cloud.login'), null);
assert.equal(get(2, 'cloud.login'), 'marker');
assert.equal(get(0, 'cloud.login'), '');
assert.equal(put(2, 'cloud.login', 'á'.repeat(513)), 0);
assert.equal(get(2, 'cloud.login'), 'marker');
assert.equal(io.hb_remove(2, ...input(0, 'cloud.login')), 1);
assert.equal(session.getItem(prefix + 'cloud.login'), null);
assert.ok(put(0, 'layout', 'pending'));
assert.ok(put(0, 'signal.session', 'opaque'));
assert.equal(local.getItem(prefix + 'signal.session'), 'opaque');
assert.equal(local.getItem(prefix + 'layout'), null);
assert.equal(io.hb_flush_preferences(), 1);
assert.equal(local.getItem(prefix + 'layout'), 'pending');
assert.deepEqual(events, []);
const storage = listeners.get('storage');
const signal = {key: prefix + 'signal.session', storageArea: local, newValue: 'peer-only', url: 'private-page'};
storage({...signal, storageArea: session});
storage({...signal, key: 'elsewhere'});
local.setItem(prefix + 'cloud.logout', 'pending');
assert.equal(get(0, 'cloud.logout'), 'pending', 'Peer logout must be visible before its event');
storage({...signal, key: prefix + 'cloud.logout', newValue:'stale'});
assert.equal(get(0, 'cloud.logout'), 'pending');
assert.deepEqual(events, []);
storage({...signal, key: prefix + 'layout', newValue: 'revised'});
assert.equal(get(0, 'layout'), 'revised');
assert.deepEqual(events, []);
local.setItem(prefix + 'signal.session', 'peer-only');
assert.equal(get(0, 'signal.session'), 'peer-only', 'Peer session must be visible before its event');
storage({...signal, newValue:'older'});
assert.equal(get(0, 'signal.session'), 'peer-only');
assert.deepEqual(events, [[16, 0, 0, 'signal.session']]);
const show = listeners.get('pageshow');
show({persisted: false});
assert.equal(events.length, 1);
local.setItem(prefix + 'layout', 'after-restore');
session.setItem(prefix + 'cloud.login', 'fresh');
show({persisted: true});
assert.equal(get(0, 'layout'), 'after-restore');
assert.equal(get(2, 'cloud.login'), 'fresh');
assert.deepEqual(events[1], [17, 0, 0, '']);
assert.equal(events.length, 2);
console.log('Browser tab marker, key-only invalidation, and restored-page refresh passed');

assert.ok(put(0, '雪/a/one', 'one') && put(0, '雪/a/two', 'two') && put(0, '雪/ab/three', 'three'));
assert.ok(io.hb_flush_preferences());
assert.equal(io.hb_remove(3, 0, 0), 0);
assert.equal(get(0, '雪/a/one'), 'one');
assert.equal(io.hb_remove(3, ...input(0, '雪/a/')), 1);
assert.equal(get(0, '雪/a/two'), '');
assert.equal(get(0, '雪/ab/three'), 'three');
assert.ok(io.hb_flush_preferences());
assert.equal(local.getItem(prefix + '雪/a/one'), null);
assert.equal(local.getItem(prefix + '雪/ab/three'), 'three');
assert.equal(session.getItem(prefix + 'cloud.login'), 'fresh');

local.removeItem(prefix + 'cloud.logout');
assert.equal(get(0, 'cloud.logout'), '');
local.removeItem(prefix + 'signal.session');
assert.equal(get(0, 'signal.session'), '');
assert.equal(events.length, 2);
console.log('Current peer session and logout values are visible before events and survive stale events');
const renewalKey = prefix + 'signal.renewal';
assert.equal(put(0, 'signal.renewal', 'a'.repeat(32)), 1);
assert.equal(local.getItem(renewalKey), 'a'.repeat(32));
local.setItem(renewalKey, 'b'.repeat(32));
assert.equal(get(0, 'signal.renewal'), 'b'.repeat(32));
storage({key:renewalKey, storageArea:local, newValue:'delayed'});
assert.equal(get(0, 'signal.renewal'), 'b'.repeat(32));
assert.equal(io.hb_flush_preferences(), 1);
assert.equal(local.getItem(renewalKey), 'b'.repeat(32));
assert.equal(io.hb_remove(0, ...input(0, 'signal.renewal')), 1);
assert.equal(local.getItem(renewalKey), null);
assert.equal(events.length, 2);
console.log('Renewal changes are immediate, survive delayed events and never send Storage');
local.getItem = () => { throw Error('Denied'); };
assert.equal(get(0, 'signal.renewal'), 'invalid');
assert.equal(get(0, 'signal.session'), 'invalid');
assert.equal(get(0, 'cloud.logout'), 'invalid');
assert.equal(get(0, 'layout'), 'after-restore');
