#!/usr/bin/env bash
# Builds the calls core for iOS: dist/HappyCallsCoreFFI.xcframework (device and Apple-silicon
# simulator static libraries, with the UniFFI C header and module map) and regenerates the Swift
# bindings in swift/Sources/HappyCallsCore. happy-ios links it through this folder's
# Package.swift once the xcframework exists; without it a Debug build leaves calls' media out
# with a warning, and a Preview, Release or archive build fails.
#
#   ./build-ios.sh            # release
#   ./build-ios.sh --debug
#
# Needs rustup's aarch64-apple-ios and aarch64-apple-ios-sim targets and Xcode.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here"
profile=release
flag=--release
if [[ "${1:-}" == "--debug" ]]; then
    profile=debug
    flag=
fi
target_dir="${CARGO_TARGET_DIR:-$here/target}"
export CARGO_TARGET_DIR="$target_dir"
# The deployment target the app has, so the static library links without warnings.
export IPHONEOS_DEPLOYMENT_TARGET=26.0

scratch="$here/dist/.build"
rm -rf "$scratch"
mkdir -p "$scratch/headers/happy_calls_coreFFI"
trap 'rm -rf "$scratch"' EXIT

for target in aarch64-apple-ios aarch64-apple-ios-sim; do
    cargo build $flag --lib --target "$target"
done

# Bindings come from the host build's metadata: the same crate, the same interface.
cargo build $flag --lib
host_lib="$target_dir/$profile/libhappy_calls_core.dylib"
# UniFFI otherwise runs swift-format without --in-place and discards its output.
cargo run $flag --features bindgen --bin uniffi-bindgen -- \
    generate --no-format --library "$host_lib" --language swift --out-dir "$scratch/swift"

cp "$scratch/swift/happy_calls_coreFFI.h" "$scratch/headers/happy_calls_coreFFI/"
# The C module the Swift bindings import, in a folder of its own: Xcode copies every
# xcframework's headers into one include folder, where a bare module.modulemap collides.
cat > "$scratch/headers/happy_calls_coreFFI/module.modulemap" <<'EOF'
module happy_calls_coreFFI {
    header "happy_calls_coreFFI.h"
    export *
}
EOF

rm -rf dist/HappyCallsCoreFFI.xcframework
xcodebuild -create-xcframework \
    -library "$target_dir/aarch64-apple-ios/$profile/libhappy_calls_core.a" -headers "$scratch/headers" \
    -library "$target_dir/aarch64-apple-ios-sim/$profile/libhappy_calls_core.a" -headers "$scratch/headers" \
    -output dist/HappyCallsCoreFFI.xcframework >/dev/null

mkdir -p swift/Sources/HappyCallsCore
cp "$scratch/swift/happy_calls_core.swift" swift/Sources/HappyCallsCore/happy_calls_core.swift
echo "Built dist/HappyCallsCoreFFI.xcframework ($profile)"
