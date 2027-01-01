#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
umask 077
mkdir -p ../../.context
TMPDIR=$(mktemp -d "$(cd ../../.context && pwd -P)/blood-replay.XXXXXX")
export TMPDIR TEMP=$TMPDIR TMP=$TMPDIR
trap 'rm -rf "$TMPDIR"' EXIT
unset HAPPY_BLOOD_QA_ORIGIN HAPPY_BLOOD_QA_FAIL_COMMIT
export HAPPY_BLOOD_PROFILE="$TMPDIR/new-profile"
clang -std=gnu11 -O2 -Wall -Wextra -Werror -fobjc-arc -mmacosx-version-min=13.0 -DHB_QA=1 \
    -framework AppKit -framework Security -framework AuthenticationServices -framework ImageIO -lsqlite3 \
    tests/platform/io/local-replay.m -o "$TMPDIR/replay"
"$TMPDIR/replay"
