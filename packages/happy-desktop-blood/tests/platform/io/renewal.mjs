import assert from 'node:assert/strict';
import {createIO} from '../../../platform/web/io.mjs';

const prefix = 'engineering.happy.desktop.blood.';
const session = prefix + 'signal.session', renewal = prefix + 'signal.renewal', logout = prefix + 'cloud.logout';
const values = new Map([[session, 'a'.repeat(32)]]), calls = [], events = [];
const tick = () => new Promise(resolve => setImmediate(resolve));
const refresh = '/auth/refresh', signout = '/auth/logout';
let pending = Promise.resolve(), active = false, release, held = false, counter = 0, lockName;
const locks = {request(name, {mode, signal}, run) {
    assert.equal(mode, 'exclusive');
    lockName ??= name;
    assert.equal(name, lockName);
    const next = pending.then(async () => {
        if (signal.aborted) throw Error('canceled');
        assert.equal(active, false);
        active = true;
        try { return await run(); } finally { active = false; }
    });
    pending = next.catch(() => {});
    return next;
}};
Object.defineProperties(globalThis, {
    localStorage:{value:{length:0, getItem:k => values.get(k) ?? null, setItem:(k,v) => values.set(k,v), removeItem:k => values.delete(k)}},
    sessionStorage:{value:{length:0, getItem:() => null}},
    navigator:{value:{locks}},
});
globalThis.location = new URL('https://studio.happybases.com/');
globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'same-origin');
    calls.push(url.pathname);
    if (held) await new Promise(resolve => { release = resolve; });
    return new Response(url.pathname);
};
function tab(label) {
    const memory = new WebAssembly.Memory({initial:1}), bytes = new Uint8Array(memory.buffer);
    function input(at, text) {
        const data = new TextEncoder().encode(text);
        bytes.set(data, at);
        return [at, data.length];
    }
    const io = createIO({memory:() => memory, receive(kind, id, status, text) {
        events.push([label, kind, status, active]);
        if (status === 200 && text === refresh) {
            const marker = (++counter).toString(16).padStart(32, '0');
            assert.equal(io.hb_store(0, ...input(0, 'signal.renewal'), ...input(256, marker)), 1);
        }
    }});
    return {
        post:path => io.hb_request(0, ...input(0,'POST'), ...input(64,path), 0, 0, 0, 0),
        cancel:id => io.hb_cancel(id),
    };
}
const a = tab('a'), b = tab('b');
async function startHeld() {
    calls.length = events.length = 0;
    held = true;
    assert.ok(a.post(refresh));
    await tick();
    assert.deepEqual(calls, [refresh]);
}
async function finishHeld() {
    await tick();
    assert.deepEqual(calls, [refresh]);
    held = false;
    release();
    await tick();
    await pending;
}
await startHeld();
assert.ok(b.post(refresh));
await finishHeld();
assert.deepEqual(calls, [refresh]);
assert.deepEqual(events, [['a',9,200,true], ['b',9,0,true]]);
await startHeld();
values.set(logout,'pending');
values.delete(session);
assert.ok(b.post(signout));
await finishHeld();
assert.deepEqual(calls, [refresh, signout]);
assert.deepEqual(events, [['a',9,200,true], ['b',9,200,true]]);
values.delete(logout);
values.set(session,'b'.repeat(32));
await startHeld();
const cancelled = b.post(refresh);
await tick();
b.cancel(cancelled);
await finishHeld();
assert.deepEqual(calls, [refresh]);
assert.deepEqual(events, [['a',9,200,true]]);
await startHeld();
assert.ok(b.post(signout));
values.set(session,'c'.repeat(32));
await finishHeld();
assert.deepEqual(calls, [refresh]);
assert.deepEqual(events, [['a',9,200,true], ['b',9,0,true]]);
values.set(logout,'pending');
events.length = calls.length = 0;
assert.ok(b.post(refresh));
await tick();
assert.deepEqual(calls, []);
assert.deepEqual(events, [['b',9,0,true]]);
values.delete(logout);
globalThis.navigator.locks = undefined;
await startHeld();
assert.ok(b.post(refresh));
await finishHeld();
assert.deepEqual(calls, [refresh]);
assert.deepEqual(events, [['a',9,200,false], ['b',9,0,false]]);
console.log('Cookie mutation lock covered renewal publication, stale refresh, logout, identity changes and queued cancellation');
