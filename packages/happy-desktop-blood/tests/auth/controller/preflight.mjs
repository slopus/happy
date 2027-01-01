import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {controllerPorts} from './ports.mjs';

// Resolve the same QA adapter imports that the browser will get. The location
// supplies the adapter's isolated origin check. No network request is made.
const scratch = join(process.env.TMPDIR, 'imports');
mkdirSync(scratch);
copyFileSync('tests/platform/io/qa.mjs', join(scratch, 'io.mjs'));
copyFileSync('platform/web/io.mjs', join(scratch, 'io-base.mjs'));
for (const name of ['local.mjs', 'avatar.mjs', 'local-worker.mjs', 'avatar-worker.mjs']) {
    copyFileSync(join('platform/web', name), join(scratch, name));
}
globalThis.location = new URL('http://127.0.0.1:1/');
const {createIO} = await import(pathToFileURL(join(scratch, 'io.mjs')));
const unused = () => assert.fail('Unexpected controller activity during import verification');
const env = controllerPorts(createIO, {memory: unused, receive: unused});
const mod = new WebAssembly.Module(readFileSync(join(process.env.TMPDIR, 'out/happy.wasm')));
const required = WebAssembly.Module.imports(mod);
for (const entry of required) {
    assert.equal(entry.module, 'env');
    assert.equal(typeof env[entry.name], 'function', `Missing test host import ${entry.name}`);
}
const linked = new WebAssembly.Instance(mod, {env});
for (const name of ['hb_test_action', 'hb_test_event', 'hb_test_owner']) {
    assert.equal(typeof linked.exports[name], 'function', `Missing controller export ${name}`);
}
console.log(`PASS linked ${required.length} controller imports without starting a listener`);
