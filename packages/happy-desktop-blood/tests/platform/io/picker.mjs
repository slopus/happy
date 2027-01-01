import assert from 'node:assert/strict';
import {createIO, pickerDestination} from '../../../platform/web/io.mjs';
Object.defineProperty(globalThis, 'localStorage', {value:{length:0}});
const apex = 'https://happybases.com', studio = 'https://studio.happybases.com';
const marker = `1234567890123.${'b'.repeat(32)}.${'Q'.repeat(43)}`;
const hash = '#pick=' + marker;
assert.deepEqual(pickerDestination(apex, studio + '/' + hash), {slug:'studio', hash});
for (const dest of [studio + '/', studio + '/#pick=x', studio + '/bad/' + hash, studio + ':443/' + hash,
    studio + '/?' + hash, 'https://a.b.happybases.com/' + hash, studio + '/' + hash + 'a']) {
    assert.equal(pickerDestination(apex, dest), null);
}
assert.equal(pickerDestination(studio, studio + '/' + hash), null);
const name = 'cloud.pick.arrival', key = 'engineering.happy.desktop.blood.' + name;
const mem = new WebAssembly.Memory({initial:1}), data = new Uint8Array(mem.buffer);
data.set(new TextEncoder().encode(name));
function scenario(origin, incoming, persist = true, pathname = '/') {
    let saved, removed = false;
    globalThis.location = {origin, pathname, hash:incoming, search:''};
    globalThis.history = {replaceState() { assert.ok(saved); removed = true; }};
    globalThis.sessionStorage = {length:0, setItem(k, v) { assert.equal(k, key); if (!persist) throw Error(); saved = v; }, getItem() { return saved; }};
    const io = createIO({memory:() => mem});
    const length = io.hb_load(2, 0, name.length, 0, 0);
    assert.equal(io.hb_load(2, 0, name.length, 1024, length), length);
    return [saved, removed, new TextDecoder().decode(data.subarray(1024, 1024 + length))];
}
assert.deepEqual(scenario(studio, hash), [marker, true, marker]);
assert.deepEqual(scenario(studio, '#pick=broken'), ['invalid', true, 'invalid']);
assert.deepEqual(scenario(studio, hash, false), [undefined, false, 'invalid']);
assert.deepEqual(scenario(studio, hash, true, '/other'), ['invalid', true, 'invalid']);
assert.deepEqual(scenario('https://example.invalid', hash), [undefined, false, '']);
assert.deepEqual(scenario(apex, hash), [undefined, false, '']);
globalThis.location = {origin:studio, hash:'', pathname:'/', search:''};
const saved = new Map(Array.from({length:32}, (_, i) => ['engineering.happy.desktop.blood.extra.' + i, 'x']));
saved.set(key, marker);
globalThis.sessionStorage = {length:saved.size, key:i => [...saved.keys()][i], getItem:key => saved.get(key) ?? null};
const restored = createIO({memory:() => mem});
assert.equal(restored.hb_load(2, 0, name.length, 1024, 1024), marker.length);
globalThis.sessionStorage = {getItem() { throw Error(); }};
const blocked = createIO({memory:() => mem});
assert.equal(blocked.hb_load(2, 0, name.length, 1024, 1024), 'invalid'.length);
console.log('Web picker validates root, captures opaque markers and blocks unavailable storage or malformed arrivals');

let navigation = '';
globalThis.location = {origin:apex, hash:'', pathname:'/', search:'', assign(url) { navigation = url; }};
const nav = createIO({memory:() => mem});
function go(url) {
    const encoded = new TextEncoder().encode(url);
    data.set(encoded);
    return nav.hb_navigate(0, encoded.length);
}
assert.equal(go(studio + '/'), 0);
assert.equal(navigation, '');
assert.equal(go(studio + '/' + hash), 1);
assert.equal(navigation, studio + '/' + hash);
assert.equal(go('/auth/login?provider=google'), 1);
assert.equal(navigation, apex + '/auth/login?provider=google');

location.origin = studio;
assert.equal(go(apex + '/'), 1);
assert.equal(navigation, apex + '/');
for (const bad of [apex + '/?x', apex + '/#pick=x', apex + ':443/', 'https://other.happybases.com/']) {
    assert.equal(go(bad), 0);
}
location.origin = 'https://unrelated.invalid';
assert.equal(go(apex + '/'), 0);

const hints = new Map();
globalThis.sessionStorage = {
    length:0, getItem:key => hints.get(key) ?? null, setItem:(k,v) => hints.set(k,v), removeItem:k => hints.delete(k),
};
globalThis.location = new URL(apex + '/');
globalThis.self = globalThis.top = globalThis;
function switchHint(referrer) {
    globalThis.document = {referrer};
    const host = createIO({memory:() => mem});
    const name = new TextEncoder().encode('cloud.switch');
    data.set(name);
    const n = host.hb_load(2, 0, name.length, 128, 4);
    return new TextDecoder().decode(data.subarray(128, 128 + n));
}
for (const referrer of ['', 'https://unrelated.invalid/', 'https://nested.studio.happybases.com/', 'http://studio.happybases.com/', 'https://studio.happybases.com:8080/']) assert.equal(switchHint(referrer), '');
globalThis.top = {};
assert.equal(switchHint(studio + '/'), '');
globalThis.top = globalThis;
assert.equal(switchHint(studio + '/'), '1');
assert.equal(switchHint(apex + '/auth/handoff'), '1');
console.log('Top-level workspace return preserves the switch hint across login');
