#!/usr/bin/env bash
# Builds the calls core for Android: dist/android/jniLibs/<abi>/libhappy_calls_core.so for
# every ABI the app ships (its abiFilters: arm64-v8a and armeabi-v7a for phones, a phone with a
# 32-bit userspace installing armeabi-v7a's alone; x86_64 for emulators and Chromebooks), and
# regenerates the Kotlin bindings in kotlin/ (package uniffi.happy_calls_core). The app loads
# the library as "happy_calls_core"; JNA must be on its classpath, as UniFFI's Kotlin needs.
#
#   ./build-android.sh            # release
#   ./build-android.sh --debug
#   ABIS="arm64-v8a" ./build-android.sh
#   BINDINGS=0 ./build-android.sh  # the libraries alone (the app's Gradle build runs it so)
#
# Needs cargo-ndk (cargo install cargo-ndk), ANDROID_NDK_HOME (or the NDK in the SDK) and
# rustup's aarch64-linux-android, armv7-linux-androideabi and x86_64-linux-android targets.
# API 26, as the app's floor. The app's Gradle build passes the NDK it strips with
# (libs.versions.toml's android-ndk) as ANDROID_NDK_HOME: AGP strips the libraries' symbol
# tables from what it packages and puts them in the bundle's native debug symbols, so Play
# symbolicates the core's crashes.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$here"
profile=release
flag=--release
if [[ "${1:-}" == "--debug" ]]; then
    profile=debug
    flag=
fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$here/target}"
abis=(${ABIS:-arm64-v8a armeabi-v7a x86_64})
targets=()
for abi in "${abis[@]}"; do targets+=(-t "$abi"); done

rm -rf dist/android/jniLibs
cargo ndk "${targets[@]}" --platform 26 -o dist/android/jniLibs build $flag --lib

if [[ "${BINDINGS:-1}" == "0" ]]; then
    echo "Built dist/android/jniLibs (${abis[*]}, $profile)"
    exit 0
fi

# Bindings come from the host build's metadata: the same crate, the same interface. uniffi.toml
# renames what Kotlin can't take as it is.
cargo build $flag --lib
case "$(uname -s)" in Darwin) ext=dylib ;; *) ext=so ;; esac
rm -rf kotlin
cargo run $flag --features bindgen --bin uniffi-bindgen -- \
    generate --library "$CARGO_TARGET_DIR/$profile/libhappy_calls_core.$ext" --language kotlin --out-dir kotlin
echo "Built dist/android/jniLibs (${abis[*]}, $profile) and kotlin/"
