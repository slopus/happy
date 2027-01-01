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

const returnKey = 'engineering.happy.desktop.blood.cloud.return';
function landing({url = studio + '/', count = 0, referrer = '', top = true, denied = false, items = new Map()} = {}) {
    globalThis.location = new URL(url);
    globalThis.document = {referrer};
    globalThis.top = top ? globalThis : {};
    Object.defineProperty(globalThis, 'performance', {configurable:true, value:{
        getEntriesByType(type) { assert.equal(type, 'navigation'); return [{redirectCount:count}]; },
    }});
    globalThis.sessionStorage = {
        get length() { return items.size; }, key:i => [...items.keys()][i],
        getItem:k => items.get(k) ?? null, removeItem:k => items.delete(k),
        setItem(k, v) { if (denied) throw Error('storage denied'); items.set(k, v); },
    };
    const host = createIO({memory:() => mem});
    const read = () => {
        const name = new TextEncoder().encode('cloud.return');
        data.set(name);
        const length = host.hb_load(2, 0, name.length, 0, 0);
        assert.equal(host.hb_load(2, 0, name.length, 128, length), length);
        return new TextDecoder().decode(data.subarray(128, 128 + length));
    };
    return {read, clear:() => host.hb_remove(2, 0, 'cloud.return'.length)};
}
assert.equal(landing().read(), '');
assert.equal(landing({count:2}).read(), 'pending');
for (const path of ['/auth/login?provider=synthetic', '/auth/handoff?ticket=synthetic']) {
    const items = new Map();
    assert.equal(landing({items, referrer:studio + path}).read(), 'pending');
    assert.deepEqual([...items], [[returnKey, 'pending']]);
}
for (const config of [{url:apex + '/', count:2}, {url:'https://unrelated.invalid/', count:2}, {top:false, count:1},
    {referrer:'https://orbit.happybases.com/auth/login'}, {referrer:studio + '/auth/login/nested'},
    {referrer:studio + '/auth/session'}, {referrer:'not a URL'}]) {
    assert.equal(landing(config).read(), '');
}
const interrupted = new Map(saved);
const loginKey = 'engineering.happy.desktop.blood.cloud.login';
interrupted.set(loginKey, 'existing');
assert.equal(landing({items:interrupted, count:1}).read(), 'pending');
assert.equal(interrupted.get(returnKey), 'pending');
const reopened = landing({items:interrupted});
assert.equal(reopened.read(), 'pending');
assert.equal(reopened.clear(), 1);
assert.equal(reopened.read(), '');
assert.equal(interrupted.get(key), marker);
assert.equal(interrupted.get(loginKey), 'existing');
const failed = landing({denied:true, count:1});
assert.equal(failed.read(), 'pending');
assert.equal(failed.read(), 'pending');
assert.equal(failed.clear(), 1);
assert.equal(failed.read(), '');
console.log('Direct login return is pending before first lookup and survives interruption or denied storage');
