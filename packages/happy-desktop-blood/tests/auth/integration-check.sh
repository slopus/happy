#!/bin/bash
# Run the real shared controller against an in-memory platform. No server,
# credentials, browser or Keychain is needed for these tests.
set -euo pipefail
umask 077
source "$(dirname "$0")/../../scripts/env"
BLOOD_DB=$(mktemp -d "$CACHE/db/cloud.XXXXXXXX")
export BLOOD_DB
trap 'rm -rf "$BLOOD_DB" "$TMPDIR"' EXIT
mkdir -p "$TMPDIR/pkg/src"
cp -R src/{auth,io,ui,session,platform.blood,shell/motion.blood,shell/placeholders.blood,shell/locale.blood,shell/locale_catalog.blood} tests/auth/integration.blood "$TMPDIR/pkg/src/"
sed '/symbols: /a\
        common: Link { ld_flags: ["--allow-undefined"] }\
' package.blood > "$TMPDIR/pkg/package.blood"
cd "$TMPDIR/pkg"
blood build happy --target wasm32-unknown-unknown --emit cdylib --release --opt 2 -o auth.wasm
node "$ROOT/tests/auth/integration-controller.mjs" "$PWD/auth.wasm"
