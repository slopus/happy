#!/bin/bash
# Stage only this test entry. Nothing in the application exports the probes.
set -euo pipefail
source "$(dirname "$0")/../../../scripts/env"
source scripts/compile
umask 077
here="$ROOT/tests/auth/controller"
case ${1:-all} in
    compile|native|web|all) ;;
    *) echo 'Usage: run.sh [compile|native|web|all]' >&2; exit 2 ;;
esac
mkdir -p "$TMPDIR/source" "$TMPDIR/profile"
cp -R src/{auth,io,session,ui,platform.blood} "$TMPDIR/source/"
cp "$here/driver.blood" "$TMPDIR/source/"
compile_both "$TMPDIR/source" "$TMPDIR/out"
clang -std=gnu11 -Wall -Werror -O2 -fobjc-arc -mmacosx-version-min=15.0 -DHB_QA=1 \
    -framework AppKit -framework Security -framework AuthenticationServices \
    -Iplatform -I"$TMPDIR/out" platform/mac/IO.m "$here/native.m" "$TMPDIR/out/happy.a" -o "$TMPDIR/probe"
if [[ ${1:-all} == native || ${1:-all} == all ]]; then node "$here/native.mjs"; fi
if [[ ${1:-all} == web || ${1:-all} == all ]]; then node "$here/web.mjs"; fi
