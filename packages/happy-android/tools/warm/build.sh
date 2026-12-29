#!/usr/bin/env bash
# Builds the Android app from a warm checkout of main on a Linux build box: the
# release flow's builds and tests in one Gradle invocation, with the daemon,
# dependencies, configuration cache and build cache kept between runs.
#
#   tools/warm/build.sh                 # fetch main, then build and test it
#   tools/warm/build.sh :app:assembleDebug   # other tasks, same checkout
#   HAPPY_WARM_NO_FETCH=1 tools/warm/build.sh   # build what the checkout has
#
# Everything lives under HAPPY_WARM (default ~/.cache/happy-android):
#   main/          a clone used only for this: reset to origin/main each run
#   gradle-home/   GRADLE_USER_HOME: dependencies, the wrapper, the local
#                  build cache (caches/build-cache-1) and gradle.properties
#                  for this machine (written on first run, edit freely)
# Any other checkout gets the same build cache by building with
# GRADLE_USER_HOME=$HAPPY_WARM/gradle-home.
#
# The release flow (release skill) still applies: this only builds main
# exactly as origin/main has it, and checks that it does. Without signing
# secrets the release bundle is unsigned; without a voice agent it is built
# with HAPPY_RELEASE_WITHOUT_CALL_AGENT=1 and must not ship. Without the widget
# core (HAPPY_WIDGET_CORE_DIR), HAPPY_RELEASE_WITHOUT_WIDGET_CORE=1.
#
# Run it on a schedule to keep everything warm, e.g. every 30 minutes from
# cron (the remote must be reachable without an agent, e.g. a deploy key):
#   */30 * * * * HAPPY_WARM=$HOME/.cache/happy-android flock -n $HOME/.cache/happy-android/.lock \
#       $HOME/.cache/happy-android/main/packages/happy-android/tools/warm/build.sh >> $HOME/.cache/happy-android/cron.log 2>&1
set -euo pipefail
warm="${HAPPY_WARM:-$HOME/.cache/happy-android}"
checkout="$warm/main"
remote="${HAPPY_WARM_REMOTE:-https://github.com/slopus/happy.git}"
tasks=("$@")
[ ${#tasks[@]} -gt 0 ] || tasks=(assembleDebug assembleRelease :app:bundleRelease testDebugUnitTest :crypto:test)

mkdir -p "$warm"
# The reset below can rewrite this file while bash still reads it: run from a copy.
if [ "${HAPPY_WARM_COPY:-0}" != 1 ]; then
    cp "$0" "$warm/.build.sh"
    HAPPY_WARM_COPY=1 exec bash "$warm/.build.sh" "$@"
fi
if [ ! -d "$checkout/.git" ]; then
    git clone --quiet --branch main "$remote" "$checkout"
fi
cd "$checkout"
if [ "${HAPPY_WARM_NO_FETCH:-0}" != 1 ]; then
    git fetch --quiet origin main
    git checkout --quiet main
    git reset --quiet --hard origin/main
fi
# The release skill's Step 0, so a build from here is one from main.
[ "$(git rev-parse --abbrev-ref HEAD)" = main ] || { echo "not on main" >&2; exit 1; }
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "main is not origin/main" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "the checkout has changes" >&2; exit 1; }

export GRADLE_USER_HOME="$warm/gradle-home"
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
props="$GRADLE_USER_HOME/gradle.properties"
if [ ! -f "$props" ]; then
    mkdir -p "$GRADLE_USER_HOME"
    cores=$(nproc)
    # A test JVM per two cores, at most one per 3 GB of memory (1 GB heap and Robolectric's own).
    mem_gb=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1048576 ))
    forks=$(( cores / 2 < mem_gb / 3 ? cores / 2 : mem_gb / 3 ))
    [ "$forks" -ge 1 ] || forks=1
    # These override the repository's gradle.properties on this machine only.
    cat > "$props" <<EOF
# Written by tools/warm/build.sh for $(hostname) ($cores cores). Overrides the repository's.
org.gradle.jvmargs=-Xmx8g -XX:+UseParallelGC -Dfile.encoding=UTF-8
kotlin.daemon.jvmargs=-Xmx6g -XX:+UseParallelGC
happy.testForks=$forks
EOF
fi

android="$checkout/packages/happy-android"
mkdir -p "$warm/tmp"
scratch=$(mktemp -d "$warm/tmp/run.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch" TEMP="$scratch" TMP="$scratch"
if [ -z "${HAPPY_CALL_AGENT_V3_ID:-}" ]; then export HAPPY_RELEASE_WITHOUT_CALL_AGENT=1; fi
if [ -z "${HAPPY_WIDGET_CORE_DIR:-}" ]; then export HAPPY_RELEASE_WITHOUT_WIDGET_CORE=1; fi

cd "$android"
echo "Building $(git rev-parse --short HEAD) ($(git log -1 --format=%s)): ${tasks[*]}"
start=$(date +%s)
status=0
./gradlew --continue "${tasks[@]}" || status=$?
echo "Gradle finished in $(( $(date +%s) - start ))s with status $status"
for out in app/build/outputs/apk/debug/app-debug.apk app/build/outputs/bundle/release/app-release.aab; do
    [ -f "$out" ] && echo "$(sha256sum "$out" | cut -c1-16)  $android/$out"
done
exit $status
