#!/usr/bin/env bash
# Regenerates kotlin/, the widget core's UniFFI bindings (package uniffi.happy_widget_core), from
# the copy in packages/happy-widget-core. Run it when a new copy changed the core's interface:
# checkWidgetCoreBindings fails the app's build until then. They are committed so that compiling
# the app and its unit tests needs no Rust. Needs what the core's build-android.sh needs.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$here/../../happy-widget-core/clients/widget-core"
ABIS="${ABIS:-arm64-v8a}" ./build-android.sh
rm -rf "$here/kotlin"
cp -R dist/android/kotlin "$here/kotlin"
# What the bindings were made from, as checkWidgetCoreBindings reads it.
cat src/native.rs uniffi.toml Cargo.toml | shasum -a 256 | cut -c1-64 > "$here/kotlin.sha256"
