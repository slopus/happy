#!/bin/bash
# Builds the model and its proofs, and fails on any sorry, admit, axiom of our own, a theorem
# resting on an axiom beyond propext, Classical.choice and Quot.sound, or vectors that are
# not what the model writes.
set -euo pipefail
cd "$(dirname "$0")"
if grep -rnE '\b(sorry|admit)\b|^\s*axiom\s' CloudFlow CloudFlow.lean Vectors.lean; then
  echo "unfinished proof or new axiom"; exit 1
fi
lake build
out=$(lake env lean Axioms.lean)
if echo "$out" | grep -q sorryAx; then echo "$out"; exit 1; fi
bad=$(echo "$out" | grep -oE "depends on axioms: \[[^]]*\]" | tr -d '[]' | sed 's/depends on axioms: //' | tr ',' '\n' | tr -d ' ' | grep -vE '^(propext|Classical\.choice|Quot\.sound)$' || true)
[ -z "$bad" ] || { echo "unexpected axioms: $bad"; exit 1; }
before=$(sha256sum vectors/cloud_flow.json)
lake exe vectors
[ "$before" = "$(sha256sum vectors/cloud_flow.json)" ] || { echo "vectors were stale: commit the new ones"; exit 1; }
echo "proofs ok"
