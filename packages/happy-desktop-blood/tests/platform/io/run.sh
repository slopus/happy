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
        clang -std=gnu11 -O2 -Wall -Wextra -Werror -fobjc-arc -mmacosx-version-min=13.0 -DHB_QA="$qa" \
            -framework AppKit -framework Security -framework AuthenticationServices -framework ImageIO -lsqlite3 \
            platform/mac/IO.m tests/platform/io/native.m -o "$TMPDIR/mac-$qa"
    done
    nm -u "$TMPDIR/mac-1" > "$TMPDIR/imports"
    if grep -E 'SecItem|ASWebAuthenticationSession|NSWorkspace' "$TMPDIR/imports"; then
        echo 'Unexpected credential or launch API linked in QA build' >&2
        exit 1
    fi
    echo 'Mac QA binary imports no Keychain item or external browser launch APIs'
    clang -std=gnu11 -O2 -Wall -Wextra -Werror -fobjc-arc -mmacosx-version-min=13.0 -DHB_QA=1 \
        -framework AppKit -framework Security -framework AuthenticationServices -framework ImageIO -lsqlite3 \
        tests/platform/io/avatar.m -o "$TMPDIR/avatar"
    HAPPY_BLOOD_PROFILE="$TMPDIR/pictures" "$TMPDIR/avatar"
    HAPPY_BLOOD_PROFILE="$TMPDIR/pictures" "$TMPDIR/avatar" offline
    if [[ ${1:-} == --local ]]; then
        node tests/platform/io/local-live.mjs
        exit 0
    fi
    if [[ ${1:-} == --avatars ]]; then
        node tests/platform/io/avatar-live.mjs
        exit 0
    fi
    clang -std=gnu11 -O2 -Wall -Wextra -Werror -fobjc-arc -mmacosx-version-min=13.0 -DHB_QA=1 \
        -framework AppKit -framework Security -framework AuthenticationServices -framework ImageIO -lsqlite3 \
        tests/platform/io/local.m -o "$TMPDIR/local"
    if grep -aqE 'HAPPY_BLOOD_QA_ACTION_BOUNDARY|qa-action-(arm|before|after)|10002\.100' "$TMPDIR/mac-0"; then
        echo 'Unexpected QA commit hook in production binary' >&2
        exit 1
    fi
    python3 -B tests/platform/io/commit-boundary.py "$TMPDIR/local"
    HAPPY_BLOOD_PROFILE="$TMPDIR/local-one" "$TMPDIR/local" seed
    HAPPY_BLOOD_PROFILE="$TMPDIR/local-other" "$TMPDIR/local" empty
    HAPPY_BLOOD_PROFILE="$TMPDIR/local-one" HAPPY_BLOOD_QA_FAIL_COMMIT=1 "$TMPDIR/local" fault
    HAPPY_BLOOD_PROFILE="$TMPDIR/local-one" "$TMPDIR/local" restore
    for phase in before-logout logout after-logout; do
        HAPPY_BLOOD_PROFILE="$TMPDIR/logout" "$TMPDIR/mac-1" "$phase"
    done
    clang -std=gnu11 -O2 -Wall -Wextra -Werror -fobjc-arc -mmacosx-version-min=13.0 -DHB_QA=1 \
        -framework AppKit -framework Security -framework AuthenticationServices -framework ImageIO -lsqlite3 \
        tests/platform/io/profile.m -o "$TMPDIR/profile-request"
    HAPPY_BLOOD_PROFILE="$TMPDIR/profile-check" "$TMPDIR/profile-request"
    "$TMPDIR/mac-0" seed
    HAPPY_BLOOD_PROFILE="$TMPDIR/other" "$TMPDIR/mac-1" empty
    "$TMPDIR/mac-1" restore
    "$TMPDIR/mac-1" purge
    "$TMPDIR/mac-0" purged
    "$TMPDIR/mac-0" empty
    echo 'Mac preference preload, immediate termination flush, isolation and relaunch passed'
    "$TMPDIR/mac-0"
fi
node tests/platform/io/preferences.mjs
node tests/platform/io/tabs.mjs
node tests/platform/io/picker.mjs
node tests/platform/io/profile.mjs
node tests/platform/io/session.mjs
node tests/platform/io/renewal.mjs
node tests/platform/io/avatar.mjs
node tests/platform/io/thumb.mjs
if [[ ${1:-} == --offline ]]; then exit 0; fi
node tests/platform/io/loopback.mjs
