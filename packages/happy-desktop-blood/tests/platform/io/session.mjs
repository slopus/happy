import assert from 'node:assert/strict';
import {createIO} from '../../../platform/web/io.mjs';

const key = 'engineering.happy.desktop.blood.signal.session';
const logout = 'engineering.happy.desktop.blood.cloud.logout';
const a = 'a'.repeat(32), b = 'b'.repeat(32);
const values = new Map([[key, a]]), notices = [], listeners = {}, workers = [];
const memory = new WebAssembly.Memory({initial:2});
const data = new Uint8Array(memory.buffer), utf8 = new TextEncoder();
const waitTurn = () => new Promise(resolve => setImmediate(resolve));
let cursor = 0, reads = 0, fetches = 0, paints = 0, closed = 0, respond;
globalThis.location = new URL('https://studio.happybases.com/');
Object.defineProperty(globalThis, 'localStorage', {value:{
    length:0, getItem(name) { reads++; return values.get(name) ?? null; },
}});
Object.defineProperty(globalThis, 'sessionStorage', {value:{length:0, getItem:() => null}});
globalThis.addEventListener = (type, fn) => { listeners[type] = fn; };
globalThis.Worker = class {
    constructor() { this.messages = []; workers.push(this); }
    postMessage(value) { this.messages.push(value); }
    terminate() { this.terminated = true; }
};
globalThis.fetch = async (url, options) => { fetches++; return respond(url, options); };
const io = createIO({memory:() => memory, context:() => null, invalidate:() => paints++, receive:(...args) => notices.push(args)});
function input(value) {
    const bytes = utf8.encode(value), offset = cursor;
    data.set(bytes, offset);
    cursor += bytes.length;
    return [offset, bytes.length];
}
const bind = value => io.hb_bind_signal(...input(value));
function get(path = '/v0/bootstrap', mode = 0) {
    return io.hb_request(mode, ...input('GET'), ...input(path), 0, 0, 0, 0);
}
function picture(local) {
    return io.hb_avatar_prepare_scoped(...input('/v0/node/avatar?size=64&theme=light'), 0, 0,
        ...input('fixture'), ...input('workspace'), ...input('r1'), local);
}
const event = [16, 0, 0, 'signal.session'];
const peer = () => listeners.storage({storageArea:localStorage, key, newValue:values.get(key)});
function checkRevalidation() {
    assert.deepEqual(notices.splice(0), [event]);
    peer();
    assert.equal(notices.length, 0, 'a delayed peer event should not duplicate revalidation');
}
assert.equal(get(), 0);
assert.equal(picture(1), 0);
respond = () => new Response('ok');
assert.ok(get('/auth/session') && get('/v1/servers'));
await waitTurn();
assert.deepEqual(notices.splice(0).map(row => row[2]), [200, 200]);
assert.ok(bind('local:' + a));
assert.equal(get(), 0);
assert.equal(picture(0), 0);
assert.equal(io.hb_avatar_prepare(...input('/v0/node/avatar?size=64&theme=light'), 0, 0), 0);
const cached = picture(1);
assert.ok(cached);
await waitTurn();
const localWorker = workers.at(-1);
assert.equal(localWorker.messages[0].onlyLocal, true);
await localWorker.onmessage({data:{step:'download'}});
assert.equal(fetches, 2);
io.hb_avatar_release(cached);
assert.ok(bind(a));
const baselineReads = reads;
const handle = picture(0);
listeners.storage({storageArea:localStorage, key:'engineering.happy.desktop.blood.signal.renewal', newValue:b});
assert.equal(io.hb_avatar_state(handle), 1);
assert.equal(notices.length, 0);
for (let i = 0; i < 10000; i++) assert.equal(io.hb_avatar(handle, 0, 0, 20, 10), 0);
assert.equal(reads, baselineReads, 'no draw-time marker reads');
assert.ok(get() && get());
values.set(key, b);
await waitTurn();
assert.equal(fetches, 2, 'a peer change between enqueue and dispatch blocks both requests');
checkRevalidation();
assert.ok(bind(b));
const held = Promise.withResolvers();
respond = () => held.promise;
assert.ok(get());
await waitTurn();
values.set(key, a);
held.resolve(new Response('obsolete'));
await waitTurn();
checkRevalidation();
assert.ok(bind(a));
let controller;
respond = () => new Response(new ReadableStream({start(c) { controller = c; }}));
assert.ok(get());
await waitTurn();
values.set(logout, 'pending');
controller.enqueue(utf8.encode('obsolete'));
controller.close();
await waitTurn();
checkRevalidation();
values.delete(logout);
assert.ok(bind(a));
respond = () => new Response(new ReadableStream({start(c) { controller = c; }}), {headers:{'Content-Type':'text/event-stream'}});
const stream = get('/v0/events', 10);
await waitTurn();
assert.deepEqual(notices.splice(0), [[13, stream, 200, '']]);
const beforeFrames = reads;
controller.enqueue(utf8.encode('data: fixture\n\n'.repeat(32)));
await waitTurn();
assert.equal(notices.splice(0).length, 32);
assert.ok(reads - beforeFrames <= 4, 'stream checks are per batch');
values.set(key, b);
controller.enqueue(utf8.encode('data: obsolete\n\n'));
controller.close();
await waitTurn();
checkRevalidation();
assert.ok(bind(b));
assert.ok(picture(0));
await waitTurn();
const late = workers.at(-1);
values.set(key, a);
const prior = fetches;
await late.onmessage({data:{step:'download'}});
await waitTurn();
assert.equal(fetches, prior);
assert.ok(late.terminated);
checkRevalidation();
assert.ok(bind(a));
respond = () => new Response(new Uint8Array([1, 2]), {headers:{'Content-Type':'image/png'}});
assert.ok(picture(0));
await waitTurn();
const decoding = workers.at(-1);
await decoding.onmessage({data:{step:'download'}});
assert.equal(decoding.messages.length, 2);
values.set(key, b);
await decoding.onmessage({data:{step:'store'}});
await waitTurn();
assert.equal(decoding.messages.length, 2, 'no cache approval for an obsolete decode');
assert.ok(decoding.terminated);
checkRevalidation();
assert.ok(bind(b));
assert.ok(picture(1));
await waitTurn();
const finishing = workers.at(-1);
values.set(key, a);
await finishing.onmessage({data:{close() { closed++; }}});
await waitTurn();
assert.equal(closed, 1);
assert.equal(paints, 1); // One retained local-only failure, no stale image completion.
checkRevalidation();
assert.ok(bind(a));
assert.ok(get());
assert.ok(bind(''));
await waitTurn();
assert.equal(get(), 0);
assert.equal(values.get(key), a);
assert.equal(notices.length, 0);
console.log('Session binding passed dispatch, response, stream, picture, delayed event and offline-only checks');
