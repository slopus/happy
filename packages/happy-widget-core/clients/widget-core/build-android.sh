#!/usr/bin/env bash
# Builds the widget core for Android into dist/android:
#   jniLibs/<abi>/libhappy_widget_core.so  for every ABI the app ships (its abiFilters)
#   kotlin/                                the UniFFI bindings (package uniffi.happy_widget_core)
#
#   ./build-android.sh             # release
#   ./build-android.sh --debug
#   ABIS="arm64-v8a" ./build-android.sh
#   BINDINGS=0 ./build-android.sh  # the libraries alone
#
# happy-android takes this dist/android as HAPPY_WIDGET_CORE_DIR; it compiles its own copy of the
# bindings, so copy kotlin/ there when src/native.rs changes. JNA must be on its classpath.
#
# Needs cargo-ndk, rustup's aarch64-linux-android, armv7-linux-androideabi and
# x86_64-linux-android targets, and the NDK the app strips with, 28.2.13676358: ANDROID_NDK_HOME,
# else the one in ANDROID_HOME. API 26, as the app's floor. NDK 28 links for 16 KB pages, which
# the script checks on the 64-bit ABIs, the only ones that run with them.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
profile=release
flags=(--locked --release)
if [[ "${1:-}" == "--debug" ]]; then
    profile=debug
    flags=(--locked)
fi
ndk_version=28.2.13676358
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-${ANDROID_HOME:-/opt/android-sdk}/ndk/$ndk_version}"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
abis=(${ABIS:-arm64-v8a armeabi-v7a x86_64})
targets=()
for abi in "${abis[@]}"; do targets+=(-t "$abi"); done

rm -rf dist/android
cargo ndk "${targets[@]}" --platform 26 -o dist/android/jniLibs build "${flags[@]}" --lib

readelf=("$ANDROID_NDK_HOME"/toolchains/llvm/prebuilt/*/bin/llvm-readelf)
for abi in "${abis[@]}"; do
    [[ "$abi" == *64* ]] || continue
    aligns="$("${readelf[0]}" -lW "dist/android/jniLibs/$abi/libhappy_widget_core.so" | awk '$1 == "LOAD" { print $NF }')"
    [[ -n "$aligns" ]] || { echo "$abi: no LOAD segments read" >&2; exit 1; }
    for align in $aligns; do
        ((align >= 16384)) || { echo "$abi: a LOAD segment is aligned to $align, not 16 KB" >&2; exit 1; }
    done
done

if [[ "${BINDINGS:-1}" != "0" ]]; then
    # From the host build's metadata: the same crate, the same interface. uniffi.toml renames
    # what Kotlin can't take as it is.
    cargo build "${flags[@]}" --lib
    case "$(uname -s)" in Darwin) ext=dylib ;; *) ext=so ;; esac
    cargo run "${flags[@]}" --features bindgen --bin uniffi-bindgen -- generate \
        --library "$CARGO_TARGET_DIR/$profile/libhappy_widget_core.$ext" --language kotlin --no-format --out-dir dist/android/kotlin
fi
find dist/android -type f -exec ls -l {} +
