#!/usr/bin/env bash
# Builds the widget core for iOS into dist/ios: HappyWidgetCoreFFI.xcframework (device and
# Apple-silicon simulator static libraries, with the UniFFI C header and module map), its
# generated Swift bindings and a Package.swift, which together are the package happy-ios links.
#
#   ./build-ios.sh                                # release
#   ./build-ios.sh --debug
#   ./build-ios.sh --into ../../../happy          # also place it in a happy checkout (ignored there)
#
# Needs rustup's aarch64-apple-ios and aarch64-apple-ios-sim targets and Xcode.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
profile=release
flag=--release
into=
while [[ $# -gt 0 ]]; do
    case "$1" in
        --debug) profile=debug; flag= ;;
        --into) into="$(cd "${2:?--into needs a happy checkout}" && pwd -P)"; shift ;;
        *) echo "usage: build-ios.sh [--debug] [--into <happy checkout>]" >&2; exit 2 ;;
    esac
    shift
done
if [[ -n "$into" && ! -d "$into/packages/happy-ios" ]]; then
    echo "$into is not a happy checkout" >&2
    exit 2
fi
cd "$here"
target_dir="${CARGO_TARGET_DIR:-$here/target}"
export CARGO_TARGET_DIR="$target_dir"
# The deployment target the app has, so the static library links without warnings.
export IPHONEOS_DEPLOYMENT_TARGET=26.0
# uniffi-bindgen's templates fail to resolve through /var's symlink to /private/var.
CARGO_HOME="$(cd "${CARGO_HOME:-$HOME/.cargo}" && pwd -P)"
export CARGO_HOME

out="$here/dist/ios"
scratch="$here/dist/.build-ios"
rm -rf "$scratch"
mkdir -p "$scratch/headers/happy_widget_coreFFI"
trap 'rm -rf "$scratch"' EXIT

for target in aarch64-apple-ios aarch64-apple-ios-sim; do
    cargo build --locked $flag --lib --target "$target"
done

# Bindings come from the host build's metadata: the same crate, the same interface.
cargo build --locked $flag --lib
cargo run --locked $flag --features bindgen --bin uniffi-bindgen -- \
    generate --library "$target_dir/$profile/libhappy_widget_core.dylib" --language swift --out-dir "$scratch/swift"

cp "$scratch/swift/happy_widget_coreFFI.h" "$scratch/headers/happy_widget_coreFFI/"
# The C module the Swift bindings import, in a folder of its own: Xcode copies every
# xcframework's headers into one include folder, where a bare module.modulemap collides.
cat > "$scratch/headers/happy_widget_coreFFI/module.modulemap" <<'MAP'
module happy_widget_coreFFI {
    header "happy_widget_coreFFI.h"
    export *
}
MAP

rm -rf "$out"
mkdir -p "$out/Sources/HappyWidgetCore"
xcodebuild -create-xcframework \
    -library "$target_dir/aarch64-apple-ios/$profile/libhappy_widget_core.a" -headers "$scratch/headers" \
    -library "$target_dir/aarch64-apple-ios-sim/$profile/libhappy_widget_core.a" -headers "$scratch/headers" \
    -output "$out/HappyWidgetCoreFFI.xcframework" >/dev/null
cp "$scratch/swift/happy_widget_core.swift" "$out/Sources/HappyWidgetCore/"
cat > "$out/Package.swift" <<'SWIFT'
// swift-tools-version: 6.2

import PackageDescription

// Written by build-ios.sh: the widget core's static library and its generated Swift bindings.
let package = Package(
    name: "HappyWidgetCore",
    platforms: [.iOS(.v26), .macOS(.v14)],
    products: [.library(name: "HappyWidgetCore", targets: ["HappyWidgetCore"])],
    targets: [
        .binaryTarget(name: "HappyWidgetCoreFFI", path: "HappyWidgetCoreFFI.xcframework"),
        .target(name: "HappyWidgetCore", dependencies: ["HappyWidgetCoreFFI"], swiftSettings: [.swiftLanguageMode(.v5)]),
    ]
)
SWIFT
echo "Built dist/ios ($profile)"

if [[ -n "$into" ]]; then
    # happy is public and this source is not: never leave a build where git would add it. Its
    # Package.swift links whatever is there.
    placed=packages/happy-widget-core
    if ! git -C "$into" check-ignore -q "$placed/Package.swift"; then
        echo "$into does not ignore $placed; not placing the build there" >&2
        exit 1
    fi
    rm -rf "${into:?}/$placed"
    mkdir -p "$into/$placed"
    cp -c -R "$out/." "$into/$placed/"
    echo "Placed in $into/$placed"
fi
