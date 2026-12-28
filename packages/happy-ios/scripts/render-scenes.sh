#!/bin/bash
# Renders the New Tab screen's Lottie scenes (Sources/HappyUI/Resources/Animations)
# into animated WebP with alpha (Sources/HappyUI/Resources/AnimatedScenes), as
# `AnimatedSceneView` plays them. macOS with libwebp (`brew install webp`).
#
#   scripts/render-scenes.sh            all of them
#   scripts/render-scenes.sh robot-90   one, by its output name
#
# Each is drawn at 3x the points it shows at (a New Tab card's 30 → 90 px, new
# work's art 128 → 384 px), every frame at the scenes' own 60 fps, on
# their own clock, so each lasts exactly as long, and plays once (loop count
# 1). Lossy at quality 75, alpha lossless; -m 4 (libwebp's effort, 0-6) is
# seconds where -m 6 took minutes, for a few per cent more bytes.
# Then record the outputs' hashes in AnimatedScenes/AnimatedScenes-PROVENANCE.md
# (`--provenance` prints its table).
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
sources=Sources/HappyUI/Resources/Animations
out=Sources/HappyUI/Resources/AnimatedScenes
img2webp=$(command -v img2webp || echo /opt/homebrew/bin/img2webp)
[ -x "$img2webp" ] || { echo "img2webp not found: brew install webp" >&2; exit 1; }

# name, source scene, pixels, fps
scenes=(
    "robot-90 robot 90 60"
    "mirror-ball-90 mirror-ball 90 60"
    "open-hands-90 open-hands 90 60"
    "magic-wand-90 magic-wand 90 60"
    "sparkles-90 sparkles 90 60"
    "owl-90 owl 90 60"
    "tickets-90 tickets 90 60"
    "cloud-variation-90 cloud-variation 90 60"
    "llama-90 llama 90 60"
    "wand-90 wand 90 60"
    "alien-monster-90 alien-monster 90 60"
    "closed-lock-90 closed-lock 90 60"
    "hatching-chick-90 hatching-chick 90 60"
    "confetti-ball-90 confetti-ball 90 60"
    "magic-wand-384 magic-wand 384 60"
    "robot-384 robot 384 60"
    "monkey-hear-no-evil-384 monkey-hear-no-evil 384 60"
)

if [ "${1:-}" = "--provenance" ]; then
    echo "| File | SHA-256 | Frames | Source | Source SHA-256 |"
    echo "| ---- | ------- | ------ | ------ | -------------- |"
    for entry in "${scenes[@]}"; do
        read -r name scene pixels fps <<<"$entry"
        frames=$(/opt/homebrew/bin/webpinfo -summary "$out/$name.webp" 2>/dev/null | awk '/Number of frames/ {print $4}' || true)
        echo "| \`$name.webp\` | \`$(shasum -a 256 "$out/$name.webp" | cut -d' ' -f1)\` | ${frames:-?} at $fps fps, ${pixels} px | \`$scene.json\` | \`$(shasum -a 256 "$sources/$scene.json" | cut -d' ' -f1)\` |"
    done
    exit 0
fi

scratch=$(mktemp -d "$root/.context/render-scenes.XXXXXX" 2>/dev/null || { mkdir -p "$root/.context"; mktemp -d "$root/.context/render-scenes.XXXXXX"; })
trap 'rm -rf "$scratch"' EXIT
swift build -c release --package-path scripts/render-scenes --scratch-path "$scratch/build" >&2
renderer="$scratch/build/release/RenderScenes"
mkdir -p "$out"

for entry in "${scenes[@]}"; do
    read -r name scene pixels fps <<<"$entry"
    [ -n "${1:-}" ] && [ "$1" != "$name" ] && continue
    frames="$scratch/$name"
    "$renderer" "$sources/$scene.json" "$frames" "$pixels" "$fps"
    args=()
    index=0
    while read -r duration; do
        args+=(-d "$duration" "$(printf '%s/frame-%04d.png' "$frames" "$index")")
        index=$((index + 1))
    done <"$frames/durations.txt"
    "$img2webp" -loop 1 -lossy -q 75 -m 4 "${args[@]}" -o "$out/$name.webp" >/dev/null
    echo "$name.webp: $(stat -f %z "$out/$name.webp") bytes"
done
