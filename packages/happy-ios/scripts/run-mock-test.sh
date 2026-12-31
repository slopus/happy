#!/bin/bash
# Start a private mock, then run a command or the matching simulator suite.
set -euo pipefail
src=$(cd "$(dirname "$0")/.." && pwd)
cd "$src"
case "${1:-}" in
    edge-sso-mock) scheme=HappyDirectUI; suite=HappyDirectUITests/ServerSignInUITests ;;
    cloud-email-mock) scheme=HappyChatUI; suite=HappyChatUITests/CloudEmailSignInUITests ;;
    composer-panel-mock) scheme=HappyChatUI; suite=HappyChatUITests/ComposerPanelKeyboardUITests ;;
    provider-keys-mock) scheme=HappyChatUI; suite=HappyChatUITests/ProviderKeysUITests ;;
    *) echo 'Expected edge-sso-mock, cloud-email-mock, composer-panel-mock or provider-keys-mock' >&2; exit 2 ;;
esac
mock=$1; shift
mkdir -p .context
run=$(mktemp -d "$src/.context/$mock.XXXXXXXX")
export TMPDIR="$run" TEMP="$run" TMP="$run" HAPPY_TEST_SCRATCH="$run" TEST_RUNNER_HAPPY_TEST_SCRATCH="$run"
pid=
sim=
cleanup() {
    local status=$?
    if [[ -n $pid ]]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    fi
    if [[ -n $sim ]]; then
        xcrun simctl shutdown "$sim" || true
        xcrun simctl delete "$sim" || status=1
    fi
    rm -rf -- "$run" || status=1
    exit "$status"
}
trap cleanup EXIT
if [[ $mock == edge-sso-mock ]]; then
    export HAPPY_EDGE_CERTS="$run"
    scripts/edge-sso-mock/certs.sh
elif [[ $mock == composer-panel-mock ]]; then
    TEST_RUNNER_AGENT_TOKEN=$(openssl rand -hex 32)
    export TEST_RUNNER_AGENT_TOKEN TEST_RUNNER_COMPOSER_PANEL_QA=1 TEST_RUNNER_COMPOSER_PANEL_ROW='Draft controls'
elif [[ $mock == provider-keys-mock ]]; then
    TEST_RUNNER_AGENT_TOKEN=$(openssl rand -hex 32)
    TEST_RUNNER_PROVIDER_KEY=fake$(openssl rand -hex 12)
    export TEST_RUNNER_AGENT_TOKEN TEST_RUNNER_PROVIDER_KEY
fi
node "scripts/$mock/server.mjs" >"$run/server.log" &
pid=$!
# The first line is emitted only after all listeners are ready.
for ((i=0;i<200;i++)); do
    kill -0 "$pid" || exit 1
    if [[ -s $run/server.log ]]; then break; fi
    sleep 0.05
done
if [[ ! -s $run/server.log ]]; then echo 'The local mock did not publish its ports' >&2; exit 1; fi
port() { node -p "JSON.parse(require('node:fs').readFileSync(0,'utf8').split('\\n')[0]).$1" <"$run/server.log"; }
if [[ $mock == edge-sso-mock ]]; then
    HAPPY_EDGE_MOCK_PORT=$(port plainPort)
    HAPPY_EDGE_MOCK_TLS_PORT=$(port port)
    export HAPPY_EDGE_MOCK_PORT HAPPY_EDGE_MOCK_TLS_PORT TEST_RUNNER_HAPPY_EDGE_MOCK_TLS_PORT="$HAPPY_EDGE_MOCK_TLS_PORT"
elif [[ $mock == composer-panel-mock || $mock == provider-keys-mock ]]; then
    TEST_RUNNER_AGENT_PORT=$(port port)
    export TEST_RUNNER_AGENT_PORT
else
    origin="http://127.0.0.1:$(port port)"
    export TEST_RUNNER_HAPPY_CLOUD_EMAIL_MOCK="$origin"
fi
if (( $# )); then
    "$@"
    exit
fi
# Only this simulator receives the test CA. Never erase or select an existing device by name.
sim=$(xcrun simctl create "Happy $mock ${run##*.}" 'iPhone 17 Pro' "${SIM_RUNTIME:-com.apple.CoreSimulator.SimRuntime.iOS-27-0}")
xcrun simctl bootstatus "$sim" -b
if [[ $mock == edge-sso-mock ]]; then xcrun simctl keychain "$sim" add-root-cert "$run/ca.crt"; fi
out=${OUT:-"$run/results"}
mkdir -p "$out"
xcodegen generate
mkdir -p Happy.xcodeproj/project.xcworkspace/xcshareddata/swiftpm
cp Package.resolved Happy.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/
status=0
xcodebuild test -project Happy.xcodeproj -scheme "$scheme" -configuration Debug \
    -destination "platform=iOS Simulator,id=$sim" -parallel-testing-enabled NO -jobs 4 \
    -disableAutomaticPackageResolution -onlyUsePackageVersionsFromResolvedFile \
    -derivedDataPath "${DERIVED_DATA:-$run/dd}" CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual \
    DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= CODE_SIGNING_ALLOWED=YES \
    -only-testing:"$suite" -resultBundlePath "$out/result.xcresult" >"$out/test.log" 2>&1 || status=$?
grep -E 'error:|Test Case.*(passed|failed|skipped)|TEST (SUCCEEDED|FAILED)' "$out/test.log" | tail -20 || true
if [[ $mock == provider-keys-mock ]]; then
    # The app's own log, never the test runner's, which says what it types.
    xcrun simctl spawn "$sim" log show --last 1h --info --debug --predicate 'process == "HappyChatHarness"' >"$run/app.log"
    echo "$(wc -l <"$run/app.log") lines in the app's log"
    if [[ ! -s $run/app.log ]] || grep -qF "$TEST_RUNNER_PROVIDER_KEY" "$run/app.log"; then echo "The app's log is empty or has the key in it" >&2; status=1; fi
fi
if [[ -n ${OUT:-} ]]; then
    xcrun xcresulttool export attachments --path "$out/result.xcresult" --output-path "$out/shots" || echo 'attachment export failed' >&2
    echo "Results in $out"
fi
exit "$status"
