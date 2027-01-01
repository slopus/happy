import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {thumbInfo, decodeThumb, createAvatars} from '../../../platform/web/avatar.mjs';

// SHA-256 of the raw RGBA bytes in the repository's thumbhash/js-reference.txt.
const vectors = [
    ['nvgJPJpwd3eAh4d3d4eAcAj4eA==', 32, 18, 'HyKN0hDTQVnMtRHTYW1ArgRGKzkHzqHMjifRWlyrQJg'],
    ['nviFGgxXgIWIzXeAhQioeGd3h4iAiIg=', 13, 32, 'lr81x1oWWCBI0bJsQ6fkzVskXv74F0OMtpwtky6Huvc'],
    ['nggKNxpwd4eAh4d3d3d4eHeHCAiHgI8H', 32, 32, 'lIkzD9WW86nJU85-P4b1_o8dQreqa437D6tS_hKeduE'],
];
for (const [value, w, h, checksum] of vectors) {
    const info = thumbInfo(value);
    assert.deepEqual([info.width, info.height], [w, h]);
    assert.equal(createHash('sha256').update(decodeThumb(info)).digest('base64url'), checksum);
    assert.deepEqual(thumbInfo(value.replace(/=+$/, '')), info);
}
for (const bad of ['', 'AA==', '!!!!', 'A'.repeat(32), 'A'.repeat(40), vectors[0][0].slice(0,-4)]) assert.equal(thumbInfo(bad), null);
const workers = [];
let changes = 0, closed = 0;
globalThis.location = new URL('https://studio.happybases.com');
globalThis.Worker = class {
    constructor() { workers.push(this); }
    postMessage(value) { this.value = value; }
    terminate() {}
};
const io = createAvatars({context:() => null, invalidate:() => changes++, capture:() => true, current:() => true}, x => x);
const h = io.hb_avatar_prepare_scoped('/v0/users/u1/photo', 18, '', 0, 'a', 1, 's', 1, 'rev', 3, 0);
assert.equal(io.hb_avatar_thumb(h, 'bad', 3), 0);
assert.equal(io.hb_avatar_thumb(h, vectors[0][0], 28), 1);
assert.equal(io.hb_avatar_thumb(h, vectors[0][0], 28), 0);
await Promise.resolve();
const [preview, confirmed] = workers;
preview.onmessage({data:{token:preview.value.token, bitmap:{close:() => closed++}}});
assert.deepEqual([changes, closed, io.hb_avatar_state(h)], [1, 0, 1]);
await confirmed.onmessage({data:null});
assert.deepEqual([changes, closed, io.hb_avatar_state(h)], [2, 1, 0]);
assert.equal(io.hb_avatar_thumb(h, vectors[0][0], 28), 0);
console.log('All three web ThumbHash RGBA vectors and temporary preview failure checks passed');
