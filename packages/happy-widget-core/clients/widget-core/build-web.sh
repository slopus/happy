#!/usr/bin/env bash
# Builds the widget core for the web into dist/web: happy_widget_core.js, its .d.ts and the
# .wasm, for a module Web Worker. Needs the wasm32-unknown-unknown target and wasm-bindgen-cli
# at the version Cargo.lock names.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
target_dir="${CARGO_TARGET_DIR:-$PWD/target}"
RUSTFLAGS='--cfg getrandom_backend="wasm_js"' cargo build --locked --release --lib --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir dist/web "$target_dir/wasm32-unknown-unknown/release/happy_widget_core.wasm"
ls -l dist/web
