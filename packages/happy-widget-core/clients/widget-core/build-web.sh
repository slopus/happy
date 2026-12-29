#!/usr/bin/env bash
# Builds the widget core for the web into dist/web: happy_widget_core.js, its .d.ts and the
# .wasm, for a module Web Worker. Needs the wasm32-unknown-unknown target and wasm-bindgen-cli
# at the version Cargo.lock names.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
target_dir="${CARGO_TARGET_DIR:-$PWD/target}"
# The .wasm is published: leave this computer's folders out of its panic messages.
root="$(cd ../.. && pwd -P)"
flags=(--cfg 'getrandom_backend="wasm_js"' "--remap-path-prefix=$root=/src"
    "--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo" "--remap-path-prefix=$(rustc --print sysroot)=/rust")
CARGO_ENCODED_RUSTFLAGS="$(IFS=$'\x1f'; echo "${flags[*]}")" cargo build --locked --release --lib --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir dist/web "$target_dir/wasm32-unknown-unknown/release/happy_widget_core.wasm"
ls -l dist/web
