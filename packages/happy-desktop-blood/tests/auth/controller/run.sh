#!/bin/bash
# Stage only this test entry. Nothing in the application exports the probes.
set -euo pipefail
source "$(dirname "$0")/../../../scripts/env"
source scripts/compile
umask 077
here="$ROOT/tests/auth/controller"
case ${1:-all} in
    compile|offline|native|web|all) ;;
    *) echo 'Usage: run.sh [compile|offline|native|web|all]' >&2; exit 2 ;;
esac
mkdir -p "$TMPDIR/source" "$TMPDIR/profile"
cp -R src/{auth,io,session,ui,platform.blood} "$TMPDIR/source/"
cp src/shell/motion.blood "$TMPDIR/source/"
for file in placeholders locale locale_catalog; do
    if [[ -f src/shell/$file.blood ]]; then cp "src/shell/$file.blood" "$TMPDIR/source/"; fi
done
cp "$here/driver.blood" "$TMPDIR/source/"
if [[ ${1:-all} == offline || ${1:-all} == native ]]; then
    # A Mac-only pass has no browser, Wasm linker or browser dependencies.
    mkdir -p "$TMPDIR/pkg" "$TMPDIR/out"
    cp -R "$TMPDIR/source" "$TMPDIR/pkg/src"
    cp package.blood "$TMPDIR/pkg/"
    (
        cd "$TMPDIR/pkg"
        export BLOOD_DB=$(mktemp -d "$CACHE/db/auth.XXXXXXXX")
        trap 'rm -rf "$BLOOD_DB"' EXIT
        blood build happy --emit staticlib --emit-header "$TMPDIR/out/happy.h" --release --opt 2 -o "$TMPDIR/out/happy.a"
    )
else
    compile_both "$TMPDIR/source" "$TMPDIR/out"
fi
if [[ ${1:-all} == compile || ${1:-all} == web || ${1:-all} == all ]]; then node "$here/preflight.mjs"; fi
flags=(-std=gnu11 -Wall -Werror -O2 -fobjc-arc -mmacosx-version-min=15.0 -DHB_QA=1 -Iplatform -I"$TMPDIR/out")
libs=(-framework AppKit -framework Security -framework AuthenticationServices -framework ImageIO -lsqlite3)
if [[ ${1:-all} == offline || ${1:-all} == all ]]; then
    clang "${flags[@]}" -Dhb_request=unused_request -Dhb_authorize=unused_authorize \
        -Dhb_avatar_prepare=unused_avatar_prepare -Dhb_avatar_prepare_scoped=unused_avatar_prepare_scoped \
        -c platform/mac/IO.m -o "$TMPDIR/isolated.o"
    clang "${flags[@]}" "${libs[@]}" "$here/offline.m" "$TMPDIR/isolated.o" "$TMPDIR/out/happy.a" -o "$TMPDIR/offline"
    mkdir -p "$TMPDIR/offline-profile"
    for stage in 0 1 2 3; do HAPPY_BLOOD_PROFILE="$TMPDIR/offline-profile" "$TMPDIR/offline" "$stage"; done
    mkdir -p "$TMPDIR/first-choice" "$TMPDIR/last-choice"
    for stage in 4 5; do HAPPY_BLOOD_PROFILE="$TMPDIR/first-choice" "$TMPDIR/offline" "$stage"; done
    for stage in 6 7; do HAPPY_BLOOD_PROFILE="$TMPDIR/last-choice" "$TMPDIR/offline" "$stage"; done
    mkdir -p "$TMPDIR/chooser-restart"
    for stage in 8 9 10; do HAPPY_BLOOD_PROFILE="$TMPDIR/chooser-restart" "$TMPDIR/offline" "$stage"; done
fi
if [[ ${1:-all} != offline && ${1:-all} != web ]]; then
    clang "${flags[@]}" "${libs[@]}" platform/mac/IO.m "$here/native.m" "$TMPDIR/out/happy.a" -o "$TMPDIR/probe"
fi
if [[ ${1:-all} == native || ${1:-all} == all ]]; then node "$here/native.mjs"; fi
if [[ ${1:-all} == web || ${1:-all} == all ]]; then node "$here/web.mjs"; fi
