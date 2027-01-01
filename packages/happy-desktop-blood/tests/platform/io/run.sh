#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
mkdir -p ../../.context
TMPDIR=$(mktemp -d "$(cd ../../.context && pwd -P)/blood-io.XXXXXX")
export TMPDIR TEMP=$TMPDIR TMP=$TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
export HAPPY_BLOOD_PROFILE="$TMPDIR/profile"
unset HAPPY_BLOOD_QA_ORIGIN
if [[ $(uname) == Darwin ]]; then
    for qa in 0 1; do
        clang -std=gnu11 -O2 -Wall -Werror -fobjc-arc -mmacosx-version-min=13.0 -DHB_QA="$qa" \
            -framework AppKit -framework Security -framework AuthenticationServices \
            platform/mac/IO.m tests/platform/io/native.m -o "$TMPDIR/mac-$qa"
    done
    "$TMPDIR/mac-0"
fi
node tests/platform/io/loopback.mjs
