import assert from 'node:assert/strict';
import {createAvatars, downloadAvatar} from '../../../platform/web/avatar.mjs';
import {prepareAvatar} from '../../../platform/web/avatar-worker.mjs';

const path = '/v0/node/avatar?size=64&theme=light';
globalThis.location = new URL('https://studio.happybases.com');
const workers = [];
let paints = 0, closes = 0;
globalThis.Worker = class {
    constructor(url, options) { assert.ok(url.href.endsWith('avatar-worker.mjs')); assert.equal(options.type, 'module'); workers.push(this); }
    postMessage(route) { assert.equal(route, path); }
    terminate() { this.terminated = true; }
};
const io = createAvatars({capture:() => true, current:() => true, context: () => null, invalidate: () => { paints++; }}, input => input);
function prepare(url, tokenLength = 0) { return io.hb_avatar_prepare(url, url.length, 0, tokenLength); }
assert.equal(prepare(path, 1), 0);
for (const bad of ['https://example.invalid' + path, path + '#', path + '&extra=1', '/other']) assert.equal(prepare(bad), 0);
for (const family of ['tasks', 'bots', 'sidebar/folders', 'messaging/channels']) {
    const valid = prepare(path.replace('node', `${family}/a12`));
    assert.ok(valid);
    io.hb_avatar_release(valid);
    for (const bad of ['x', '../t1', '%2F', 'x:y', 'a?z', 'a/b', '99', 'A1', 'b'.repeat(97)]) {
        assert.equal(prepare(path.replace('node', `${family}/${bad}`)), 0);
    }
}
function member(url) {
    return io.hb_avatar_prepare_scoped(url, url.length, 0, 0, 'account', 7, 'scope', 5, 'rev', 3, 0);
}
for (const id of ['u1', 'ext_a1']) {
    const photo = `/v0/users/${id}/photo`;
    assert.equal(prepare(photo), 0);
    const scoped = member(photo);
    assert.ok(scoped);
    io.hb_avatar_release(scoped);
    assert.equal(member(photo + '?size=64'), 0);
}
for (const id of ['u', 'ext_', 'ext_A', 'u1/avatar', 'a-b', 'a%2Fb', 'ext_' + 'a'.repeat(65)]) {
    assert.equal(member(`/v0/users/${id}/photo`), 0);
}
const id = prepare(path);
assert.ok(id && io.hb_avatar_state(id) === 1 && !io.hb_avatar(id, 0, 0, 32, 4));
await Promise.resolve();
io.hb_avatar_release(id);
assert.ok(workers[0].terminated);
workers[0].onmessage({data:{close: () => closes++}});
assert.deepEqual([paints, closes], [0, 1]);
const next = prepare(location.origin + path);
await Promise.resolve();
workers[1].onmessage({data:{close: () => closes++}});
assert.equal(paints, 1);
assert.equal(io.hb_avatar_state(next), 2);
io.hb_avatar_release(next);
assert.equal(io.hb_avatar_state(next), 0);
const failed = prepare(path);
assert.equal(io.hb_avatar_state(failed), 1);
await Promise.resolve();
const failure = workers.at(-1).onmessage;
await failure({data:null});
await failure({data:null});
assert.equal(io.hb_avatar_state(failed), 0);
assert.equal(io.hb_avatar(failed, 0, 0, 32, 0), 0);
assert.equal(paints, 2);
io.hb_avatar_release(failed);
assert.equal(closes, 2);
const png = new Uint8Array(24);
const header = new DataView(png.buffer);
[0x89504e47, 0x0d0a1a0a, 13, 0x49484452, 320, 160].forEach((n, i) => header.setUint32(i * 4, n));
let body = png, decodes = 0;
globalThis.fetch = async (target, opts) => {
    assert.equal(target, path);
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.credentials, 'same-origin');
    assert.equal(opts.mode, 'same-origin');
    assert.equal(opts.headers.Authorization, undefined);
    return new Response(body, {headers: {'Content-Type':'image/png'}});
};
globalThis.createImageBitmap = async () => { decodes++; return {width:320, height:160, close() {}}; };
globalThis.OffscreenCanvas = class {
    constructor(w, h) { assert.deepEqual([w, h], [108, 108]); }
    getContext() { return {drawImage(img, ...args) { assert.deepEqual(args, [80, 0, 160, 160, 0, 0, 108, 108]); }}; }
    transferToImageBitmap() { return 'cropped'; }
};
assert.equal(await prepareAvatar(path, () => downloadAvatar(path)), 'cropped');
await assert.rejects(downloadAvatar('bad'));
header.setUint32(16, 4097);
await assert.rejects(prepareAvatar(path, () => downloadAvatar(path)));
body = new Uint8Array(1024 * 1024 + 1);
await assert.rejects(prepareAvatar(path, () => downloadAvatar(path)));
assert.equal(decodes, 1);
console.log('Web avatar scope, worker cancellation, bounded preflight and center crop passed');

const handles = Array.from({length: 192}, () => prepare(path));
assert.equal(handles.filter(Boolean).length, 192);
assert.equal(prepare(path), 0);
for (const handle of handles) io.hb_avatar_release(handle);

const scoped = {path, name:['account', 'server', path, 'v'], onlyLocal:false};
const MiB = 1024 * 1024;
function response(chunks, mime = 'image/png', length) {
    const headers = new Headers({'content-type':mime});
    if (length !== undefined) headers.set('content-length', String(length));
    return new Response(new ReadableStream({start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
    }}), {headers});
}
const part = new Uint8Array(MiB);
globalThis.fetch = async () => response(Array(8).fill(part));
assert.equal((await downloadAvatar(path, undefined, scoped.name)).bytes.length, 8 * MiB);
await assert.rejects(downloadAvatar(path));
for (const other of ['/v0/users/u1/photo', '/v0/tasks/t1/avatar?size=64&theme=light']) {
    await assert.rejects(downloadAvatar(other, undefined, ['account', 'server', other, 'v']));
}
globalThis.fetch = async () => response([...Array(8).fill(part), new Uint8Array(1)], 'image/png', 1);
await assert.rejects(downloadAvatar(path, undefined, scoped.name));
globalThis.fetch = async () => response([png], 'image/png', 8 * MiB + 1);
await assert.rejects(downloadAvatar(path, undefined, scoped.name));
const gif = Uint8Array.from([71,73,70,56,57,97,1,0,1,0,128,0,0,255,0,0,0,255,0,44,0,0,0,0,1,0,1,0,0,2,2,68,1,0,59]);
globalThis.fetch = async () => response([gif], 'image/gif');
await assert.rejects(downloadAvatar(path));
const fetchGIF = () => downloadAvatar(path, undefined, scoped.name);
assert.equal(await prepareAvatar(scoped, fetchGIF), 'cropped');
assert.equal(decodes, 2);
gif[24] = 2;
await assert.rejects(prepareAvatar(scoped, fetchGIF));
gif[24] = 1;
gif[7] = 32;
await assert.rejects(prepareAvatar(scoped, fetchGIF));
globalThis.fetch = async () => response([gif], 'image/jpeg');
await assert.rejects(prepareAvatar(scoped, fetchGIF));
assert.equal(decodes, 2);
console.log('Web server-only body limits, declared and streamed overflow, GIF bounds and MIME mismatch passed');
