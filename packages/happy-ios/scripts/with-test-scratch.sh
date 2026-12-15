#!/bin/bash
# Run a host test command and its children with private workspace scratch.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)/.context
mkdir -p "$root"
scratch=$(mktemp -d "$root/run.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch" TEMP="$scratch" TMP="$scratch"
export HAPPY_TEST_SCRATCH="$scratch" TEST_RUNNER_HAPPY_TEST_SCRATCH="$scratch"
"$@"
