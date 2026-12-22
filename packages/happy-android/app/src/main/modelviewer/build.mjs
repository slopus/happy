/**
 * Bundles desktop's model viewer for the app: `src/` holds happy-desktop-ui's
 * `src/modelViewer` files exactly as desktop has them, and `page.ts` the
 * app's side of the page. Two of desktop's Vite-isms are answered here
 * rather than by editing those files: the CAD worker is `cad-worker.js`
 * beside the page's script, and OpenCascade's WebAssembly is fetched from
 * there too. DRACO's decoder goes where three names it, `../libs/draco/`
 * from the script. Everything ships in the APK: nothing is fetched from a CDN.
 */
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "../assets/modelviewer");
const modules = join(here, "node_modules");

const desktopIsms = {
    name: "desktop-isms",
    setup(build) {
        build.onResolve({ filter: /occt-import-js\.wasm\?url$/ }, () => ({ path: "occt-wasm", namespace: "wasm-url" }));
        build.onLoad({ filter: /.*/, namespace: "wasm-url" }, () => ({ contents: 'export default "occt-import-js.wasm";', loader: "js" }));
        build.onLoad({ filter: /modelScene\.ts$/ }, (args) => ({
            contents: readFileSync(args.path, "utf8").replace('new URL("./cadWorker.ts", import.meta.url)', 'new URL("./cad-worker.js", import.meta.url)'),
            loader: "ts",
        }));
        // OpenCascade's Emscripten glue names Node's modules on a path a page never takes.
        build.onResolve({ filter: /^(fs|path|crypto)$/ }, (args) => ({ path: args.path, namespace: "node-none" }));
        build.onLoad({ filter: /.*/, namespace: "node-none" }, () => ({ contents: "export default {};", loader: "js" }));
    },
};

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "js"), { recursive: true });
const shared = { bundle: true, format: "esm", minify: true, target: "chrome111", legalComments: "eof", plugins: [desktopIsms], logLevel: "info" };
await build({ ...shared, entryPoints: [join(here, "src/page.ts")], outfile: join(out, "js/viewer.js") });
await build({ ...shared, entryPoints: [join(here, "src/cadWorker.ts")], outfile: join(out, "js/cad-worker.js") });
cpSync(join(here, "index.html"), join(out, "index.html"));
cpSync(join(modules, "occt-import-js/dist/occt-import-js.wasm"), join(out, "js/occt-import-js.wasm"));
mkdirSync(join(out, "libs/draco"), { recursive: true });
for (const file of ["draco_wasm_wrapper.js", "draco_decoder.wasm"]) cpSync(join(modules, "three/examples/jsm/libs/draco", file), join(out, "libs/draco", file));
mkdirSync(join(out, "licenses"), { recursive: true });
cpSync(join(modules, "three/LICENSE"), join(out, "licenses/three.txt"));
cpSync(join(modules, "occt-import-js/dist/license.occt-import-js.txt"), join(out, "licenses/occt-import-js.txt"));
cpSync(join(modules, "occt-import-js/dist/license.occt.txt"), join(out, "licenses/occt.txt"));
