import {createIO} from './io.mjs';

let wasm;
window.seen = [];
window.signals = 0;
window.resumed = false;
window.addEventListener('pagehide', () => { window.seen = []; });
window.addEventListener('pageshow', event => { window.resumed = event.persisted; });
let slot = 0n;
let now = 1;
const encoder = new TextEncoder();
function receive(kind, id, status, text = '') {
    const bytes = encoder.encode(text);
    const p = bytes.length ? wasm.blood_alloc(bytes.length, 16) >>> 0 : 0;
    try {
        if (bytes.length) new Uint8Array(wasm.memory.buffer, p, bytes.length).set(bytes);
        wasm.hb_test_event(kind, id, status, now, 0, p, bytes.length);
        if (kind === 16) window.signals++;
        if (window.seen.length < 100) window.seen.push(wasm.hb_test_owner());
    } finally {
        if (bytes.length) wasm.blood_free(p, bytes.length);
    }
}

const env = {
    ...createIO({memory: () => wasm.memory, receive}),
    hb_slot(value) { if (value !== 0n) slot = value; return slot; },
    hb_drag() {}, hb_wake() {}, hb_invalidate() {}, hb_frame_next() {},
};
const {instance} = await WebAssembly.instantiateStreaming(fetch('/happy.wasm'), {env});
wasm = instance.exports;
wasm.__wasm_call_ctors?.();
window.qa = op => wasm.hb_test_action(op);
window.owner = () => wasm.hb_test_owner();
window.advance = delay => { now += delay; receive(0, 0, 0); };
window.addEventListener('keydown', event => receive(5, 0, 0, event.key));
receive(11, 0, 0);
