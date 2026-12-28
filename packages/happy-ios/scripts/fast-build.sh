#!/bin/bash
# Warm iOS builds on a Mac kept for them: the SwiftPM packages, DerivedData,
# Xcode's compilation cache and the calls core outlive every workspace, so a
# build compiles only what changed. Nothing signs or uploads. See
# docs/FAST-BUILDS.md for the numbers and how to schedule refresh.
#
#   fast-build.sh refresh                       bring the warm main to origin/main and build it (schedule this)
#   fast-build.sh debug [checkout [setting=value...]]     Debug simulator build, arm64
#   fast-build.sh archive [checkout [setting=value...]]   Release archive, unsigned
#   fast-build.sh slot <n> [ref]                a warm checkout at a fixed path, at ref (default origin/main)
#   fast-build.sh clone <folder>                an APFS clone of the warm main, in a second
#
# A checkout is the repository's root; it defaults to the one holding this script.
# Xcode's incremental state and the Swift half of its compilation cache are tied
# to the checkout's path, so a checkout that builds again and again should be a
# slot (or main): its own DerivedData stays warm across commits. A clone in a
# new folder compiles its Swift afresh.
#
# HAPPY_IOS_WARM (default ~/happy-ios-warm) holds:
#   main/               the warm checkout of main, moved by refresh only
#   slots/<n>/          checkouts at fixed paths, made from main
#   packages/<hash>/    SwiftPM checkouts for one Package.resolved; packages/cache, shared
#   cas/                Xcode's compilation cache, for archives
#   derived/<name>      DerivedData for one checkout folder
#   calls-core/<key>    HappyCallsCoreFFI.xcframework for one happy-calls-core tree and rustc
#   cargo/              CARGO_TARGET_DIR for those builds
set -euo pipefail
warm=${HAPPY_IOS_WARM:-$HOME/happy-ios-warm}
here=$(cd "$(dirname "$0")/../../.." && pwd)
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
mkdir -p "$warm"
# Xcode names /private/var paths /var, and prefix maps must match its spelling.
real() { local p; p=$(cd "$1" && pwd -P); printf '%s' "${p#/private}"; }
warm=$(real "$warm")

usage() { sed -n '7,11p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

# Scratch on disk, never /tmp. A new TMPDIR per run is also what makes SwiftPM
# read Package.swift again: its manifest cache keys on the text, the folder and
# the environment, not on the files a manifest looks for (see xcodebuild_fresh).
scratch() {
    mkdir -p "$warm/tmp"
    run=$(mktemp -d "$warm/tmp/run.XXXXXXXX")
    trap 'rm -rf -- "$run"' EXIT
    export TMPDIR="$run" TEMP="$run" TMP="$run"
}

say() { printf '[fast-build %s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }

# DerivedData is per folder: Xcode's incremental state records absolute paths.
derived() {
    local repo=$1
    printf '%s/derived/%s-%s' "$warm" "$(basename "$repo")" "$(printf %s "$repo" | shasum | cut -c1-8)"
}

# The SwiftPM checkouts for this Package.resolved, resolved once. A new
# Package.resolved gets its own folder, cloned from the newest one, so a build
# never sees packages change under it.
packages() {
    local ios=$1 hash dir
    hash=$(shasum "$ios/Package.resolved" | cut -c1-12)
    dir=$warm/packages/$hash
    mkdir -p "$warm/packages/cache"
    if [[ ! -e $dir/resolved ]]; then
        /usr/bin/lockf -k "$warm/packages/.lock" /bin/bash -c '
            set -euo pipefail
            ios=$1 dir=$2 cache=$3
            [[ -e $dir/resolved ]] && exit 0
            seed=$(ls -td "${dir%/*}"/*/resolved 2>/dev/null | head -1 || true)
            rm -rf "$dir"
            if [[ -n $seed ]]; then cp -c -R "${seed%/resolved}" "$dir"; rm "$dir/resolved"; else mkdir -p "$dir"; fi
            cd "$ios"
            xcodebuild -resolvePackageDependencies -project Happy.xcodeproj -scheme Happy \
                -clonedSourcePackagesDirPath "$dir/src" -packageCachePath "$cache" \
                -onlyUsePackageVersionsFromResolvedFile >"$dir/resolve.log" 2>&1 || { tail -20 "$dir/resolve.log" >&2; exit 1; }
            touch "$dir/resolved"' _ "$ios" "$dir" "$warm/packages/cache" >&2
    fi
    printf '%s' "$dir"
}

# Calls' media core, which Release links: built once per happy-calls-core tree
# and Rust toolchain, kept, and cloned into place; on a hit cargo never runs.
# From cold, build-ios.sh takes about 5 minutes on a quiet Mac.
calls_core() {
    local repo=$1 required=$2 core key cached
    core=$repo/packages/happy-calls-core
    key=
    if [[ -z $(git -C "$repo" status --porcelain -- packages/happy-calls-core) ]]; then
        # The tree covers Cargo.lock, the crate and build-ios.sh (targets, profile).
        key=$(git -C "$repo" rev-parse HEAD:packages/happy-calls-core)-$(cd "$core" && rustc -V | shasum | cut -c1-8)
    fi
    cached=$warm/calls-core/$key/HappyCallsCoreFFI.xcframework
    if [[ -n $key && -d $cached ]]; then
        # Placed once per key, so Xcode sees an unchanged framework afterwards.
        if [[ $(cat "$core/dist/.fast-build-key" 2>/dev/null) != "$key" ]]; then
            rm -rf "$core/dist/HappyCallsCoreFFI.xcframework"
            mkdir -p "$core/dist"
            cp -c -R "$cached" "$core/dist/"
            printf '%s\n' "$key" >"$core/dist/.fast-build-key"
        fi
        return
    fi
    if [[ $required != yes ]]; then
        say "no built calls core for this happy-calls-core; the Debug build leaves calls' media out"
        return
    fi
    say "building calls core (Rust) for happy-calls-core ${key:-with local changes}"
    rm -f "$core/dist/.fast-build-key"
    CARGO_HOME=$(cd "${CARGO_HOME:-$HOME/.cargo}" && pwd -P) CARGO_TARGET_DIR="$warm/cargo" \
        /usr/bin/lockf -k "$warm/cargo.lock" "$core/build-ios.sh" >&2
    if [[ -n $key ]]; then
        rm -rf "$warm/calls-core/$key.part"
        mkdir -p "$warm/calls-core/$key.part"
        cp -c -R "$core/dist/HappyCallsCoreFFI.xcframework" "$warm/calls-core/$key.part/"
        rm -rf "$warm/calls-core/$key" && mv "$warm/calls-core/$key.part" "$warm/calls-core/$key"
        printf '%s\n' "$key" >"$core/dist/.fast-build-key"
    fi
}

# Archives only. Xcode reruns every whole-module compile on each archive, and
# the cache replays them. Debug's incremental build gains nothing from it, and
# Xcode 27.2's build service crashes when a Debug build replays everything into
# an empty DerivedData. Prefix mapping takes the paths out of C and module keys
# so other folders hit those; Swift compiles still key on the folder.
cache_settings() {
    local repo=$1 pkgs=$2 dd=$3 maps
    maps="$repo=/^repo $pkgs/src=/^pkgs $dd=/^dd"
    printf '%s\n' COMPILATION_CACHE_ENABLE_CACHING=YES "COMPILATION_CACHE_CAS_PATH=$warm/cas" \
        SWIFT_ENABLE_PREFIX_MAPPING=YES SWIFT_ENABLE_PROJECT_PREFIX_MAPPING=YES \
        CLANG_ENABLE_PREFIX_MAPPING=YES CLANG_ENABLE_PROJECT_PREFIX_MAPPING=YES \
        "SWIFT_OTHER_PREFIX_MAPPINGS=$maps" "CLANG_OTHER_PREFIX_MAPPINGS=$maps"
}

# xcodebuild, holding DerivedData's lock, without what an earlier build left there
# that hides whether happy-ios links the calls core. Package.swift links it only
# when its xcframework exists, and Xcode misses that change twice:
#   - It names a package's description (PIF) by a hash that leaves out what the
#     manifest found on disk. After a Debug build without the framework, an
#     archive with it got HappyIOS's old PIF and failed for want of
#     HappyCallsCore. Xcode writes the PIFs again in about a second.
#   - Debug's incremental Swift doesn't recompile a file because its
#     `canImport(HappyCallsCore)` changed, so HappyUI stops linking; and a
#     module built before still answers it once the framework is gone. HappyUI
#     and HappyCallsCore start over when the framework came or went since
#     DerivedData's last build.
xcodebuild_fresh() {
    local dd=$1 calls=without
    shift
    [[ ! -d ../happy-calls-core/dist/HappyCallsCoreFFI.xcframework ]] || calls=with
    /usr/bin/lockf -k "$dd.lock" /bin/bash -c '
        set -euo pipefail
        dd=$1 calls=$2 made=$1/Build/Intermediates.noindex
        shift 2
        rm -rf -- "$made/XCBuildData/PIFCache"
        if [[ $(cat "$dd/.calls-core" 2>/dev/null) != "$calls" ]]; then
            rm -rf -- "$made"/HappyIOS.build/*/HappyUI*.build "$made"/HappyCallsCore.build \
                "$made"/GeneratedModuleMaps-*/HappyCallsCore* "$dd"/Build/Products/*/HappyCallsCore* \
                "$dd"/Build/Products/*/include/happy_calls_coreFFI
            mkdir -p "$dd"
            printf "%s\n" "$calls" >"$dd/.calls-core"
        fi
        exec xcodebuild "$@"' _ "$dd" "$calls" "$@"
}

build() {
    local kind=$1 repo ios dd pkgs log product status=0 line
    repo=$(real "$2")
    shift 2
    ios=$repo/packages/happy-ios
    [[ -f $ios/project.yml ]] || { echo "$repo is not a Happy checkout" >&2; exit 2; }
    dd=${HAPPY_IOS_DERIVED:-$(derived "$repo")}
    mkdir -p "$warm/derived"
    calls_core "$repo" "$([[ $kind == archive ]] && echo yes || echo no)"
    (cd "$ios" && xcodegen generate --quiet)
    mkdir -p "$ios/Happy.xcodeproj/project.xcworkspace/xcshareddata/swiftpm"
    cp "$ios/Package.resolved" "$ios/Happy.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/"
    pkgs=$(packages "$ios")
    local args=(-project Happy.xcodeproj -scheme Happy -derivedDataPath "$dd"
        -clonedSourcePackagesDirPath "$pkgs/src" -packageCachePath "$warm/packages/cache"
        -skipPackageUpdates -disableAutomaticPackageResolution -onlyUsePackageVersionsFromResolvedFile
        COMPILER_INDEX_STORE_ENABLE=NO)
    if [[ $kind == archive ]]; then
        while IFS= read -r line; do args+=("$line"); done < <(cache_settings "$repo" "$pkgs" "$dd")
    fi
    args+=("$@")
    mkdir -p "$repo/.context/fast-build"
    log=$repo/.context/fast-build/$kind.log
    say "$kind: $repo (DerivedData $dd)"
    if [[ $kind == debug ]]; then
        product=$dd/Build/Products/Debug-iphonesimulator/Happy.app
        (cd "$ios" && xcodebuild_fresh "$dd" build "${args[@]}" -configuration Debug \
            -destination 'generic/platform=iOS Simulator' ARCHS=arm64) >"$log" 2>&1 || status=$?
    else
        product=$repo/.context/fast-build/Happy.xcarchive
        (cd "$ios" && export HAPPY_RELEASE_WITHOUT_CALL_AGENT=1 && xcodebuild_fresh "$dd" archive "${args[@]}" \
            -configuration Release -destination generic/platform=iOS -archivePath "$product" \
            CODE_SIGNING_ALLOWED=NO) >"$log" 2>&1 || status=$?
    fi
    if (( status )); then
        grep -E 'error:|BUILD FAILED|ARCHIVE FAILED' "$log" | tail -20 >&2 || true
        say "$kind failed; log: $log"
        exit "$status"
    fi
    say "$kind done: $product"
}

refresh() {
    local main=$warm/main
    if [[ ! -d $main/.git ]]; then
        say "cloning main into $main"
        git clone -q --depth 50 --branch main https://github.com/slopus/happy.git "$main"
    fi
    if [[ -n $(git -C "$main" status --porcelain --untracked-files=no) ]]; then
        echo "$main has local changes; refresh only moves a clean main" >&2
        exit 1
    fi
    git -C "$main" fetch -q origin main
    git -C "$main" checkout -q -B main origin/main
    say "main at $(git -C "$main" log -1 --format='%h %s')"
    build debug "$main"
    build archive "$main"
}

# A clone made once, then moved between commits: its path, and so its
# DerivedData, stay the same.
slot() {
    local n=$1 ref=${2:-origin/main} dir=$warm/slots/$1 main=$warm/main
    [[ $n =~ ^[A-Za-z0-9_-]+$ ]] || { echo "A slot is named with letters, digits, - or _" >&2; exit 2; }
    if [[ ! -d $dir/.git ]]; then
        [[ -d $main/.git ]] || { echo "No warm main yet: run fast-build.sh refresh" >&2; exit 1; }
        mkdir -p "$warm/slots"
        cp -c -R "$main" "$dir"
        rm -rf "$dir/.context/fast-build"
    fi
    if [[ -n $(git -C "$dir" status --porcelain --untracked-files=no) ]]; then
        echo "$dir has local changes: commit, stash or discard them first" >&2
        exit 1
    fi
    git -C "$dir" rev-parse -q --verify "$ref^{commit}" >/dev/null || git -C "$dir" fetch -q origin
    git -C "$dir" switch -q --detach "$ref"
    say "slot $n at $(git -C "$dir" log -1 --format='%h %s')"
    printf '%s\n' "$dir"
}

clone() {
    local dest=$1 main=$warm/main
    [[ -d $main/.git ]] || { echo "No warm main yet: run fast-build.sh refresh" >&2; exit 1; }
    [[ ! -e $dest ]] || { echo "$dest exists" >&2; exit 1; }
    cp -c -R "$main" "$dest"
    rm -rf "$dest/.context/fast-build"
    say "cloned $(git -C "$dest" log -1 --format='%h') into $dest"
}

case "${1:-}" in
    # One refresh at a time; a scheduled run that finds one going skips its turn.
    refresh) exec /usr/bin/lockf -s -t 0 "$warm/refresh.lock" "$0" locked-refresh ;;
    locked-refresh) scratch; refresh ;;
    debug|archive) scratch; build "$1" "${2:-$here}" "${@:3}" ;;
    slot) [[ -n ${2:-} ]] || usage; slot "$2" "${3:-}" ;;
    clone) [[ -n ${2:-} ]] || usage; clone "$2" ;;
    *) usage ;;
esac
