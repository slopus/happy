// node tests/web/smoke.mjs, after build-web.sh.
import assert from "node:assert";
import { readFileSync } from "node:fs";
const at = new URL("../../dist/web/", import.meta.url);
const { default: init, WebWidget } = await import(new URL("happy_widget_core.js", at));
let t = performance.now();
await init({ module_or_path: readFileSync(new URL("happy_widget_core_bg.wasm", at)) });
console.log("load ms", (performance.now() - t).toFixed(1));
const preamble = readFileSync(new URL("../../../../crates/hc-genui/widget/preamble.py", import.meta.url), "utf8");
const code = `count = 0
value = Stat(label="Taps", value="0")
def add() -> None:
    global count
    count += 1
    value.value = str(count)
def main() -> Component:
    return Card(children=[value, Button(label="Add", on_tap=add)])
`;
t = performance.now();
const w = new WebWidget(preamble, code, undefined, undefined, 0);
console.log("start ms", (performance.now() - t).toFixed(1));
const handler = Number(/"handler":(\d+)/.exec(w.render())[1]);
const times = [];
for (let i = 1; i <= 500; i++) {
    t = performance.now(); w.tap(handler, i); const r = w.render(); times.push(performance.now() - t);
    assert(r.includes(`"${i}"`));
}
times.sort((a, b) => a - b);
console.log("tap ms median", times[250].toFixed(3), "p99", times[495].toFixed(3));
assert.throws(() => new WebWidget(preamble, "while True: pass", undefined, undefined, 0), /time limit/);
assert.throws(() => new WebWidget(preamble, "def f(n):\n    return f(n+1)\nf(0)", undefined, undefined, 0), /RecursionError/);
console.log("ok");
