import assert from 'node:assert/strict';
import {createIO} from '../../../platform/web/io.mjs';
const origin = 'https://studio.happybases.com';
globalThis.location = new URL(origin + '/');
for (const key of ['localStorage', 'sessionStorage']) Object.defineProperty(globalThis, key, {value:{length:0, getItem:name => name.endsWith('signal.session') ? 'a'.repeat(32) : null}});
const memory = new WebAssembly.Memory({initial:2});
const encoder = new TextEncoder(), data = new Uint8Array(memory.buffer);
let offset = 0, request, reply = 412;
function input(text) {
    const bytes = encoder.encode(text), p = offset;
    data.set(bytes, p);
    offset += bytes.length;
    return [p, bytes.length];
}
const revision = '00000000-0000-4000-8000-000000000001';
const body = JSON.stringify({name:'Fixture', email:null, mutationId:'test'});
const path = '/v0/profile';
const events = [];
const io = createIO({memory:() => memory, receive:(...event) => events.push(event)});
assert.ok(io.hb_bind_signal(...input('a'.repeat(32))));
function send(url = path, version = revision, token = '', payload = body) {
    offset = 0;
    return io.hb_profile_patch(...input(url), ...input(token), ...input(version), ...input(payload));
}
globalThis.fetch = async (target, options) => {
    request = {target:target.href, options};
    return new Response('fixture', {status:reply});
};
for (const url of ['https://orbit.happybases.com' + path, path + '?x', '/v0/other/../profile', path + '#x', path + '/photo']) assert.equal(send(url), 0);
for (const version of ['', '1', '*', revision + '\n', '\r\nInjected: value']) assert.equal(send(path, version), 0);
for (const payload of ['', '{}', '[]', 'not-json', 'x'.repeat(65537)]) assert.equal(send(path, revision, '', payload), 0);
assert.equal(send(path, revision, 'bearer'), 0);
assert.equal(request, undefined);
const id = send(origin + path);
assert.ok(id && !events.length);
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(events, [[9, id, 412, 'fixture']]);
assert.equal(request.target, origin + path);
assert.equal(request.options.method, 'PATCH');
assert.equal(request.options.credentials, 'same-origin');
assert.equal(request.options.redirect, 'error');
assert.equal(request.options.headers['If-Match'], revision);
assert.equal(request.options.headers.Authorization, undefined);
assert.equal(request.options.body, body);
reply = 307;
const redirect = send();
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(events.at(-1), [9, redirect, 0, '']);
const canceled = send();
io.hb_cancel(canceled);
await new Promise(resolve => setImmediate(resolve));
assert.equal(events.length, 2);
console.log('Web conditional profile request, conflict, cancellation and redirect checks passed with simulated fetch');
