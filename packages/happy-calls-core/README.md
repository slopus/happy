# happy-calls-core

Happy Calls' media transport for the native apps (happy-ios and happy-android), in Rust over
UniFFI. One `CallRelay` per call holds the MoQ connection to the relay that the server's
session names. It publishes this participant's hang broadcast and follows the broadcast of
each listed peer.

It is **transport only**. Each app does the rest natively, on the platform's own hardware:
capture and playback, the AAC encoder and the AAC and Opus decoders, and happy-calls-frame-v1
(sealing and opening every frame). So this core only ever handles the clear catalog,
timestamps and sealed payloads.

## Why a core of our own

moq-dev/moq ships UniFFI bindings (`moq-ffi`), but every broadcast they publish gets moq-mux's
own hang catalog producer. That producer owns `catalog.json` and its `audio` section, and
hang's `AudioConfig` has no `encryption`. Desktop and the recorder take only renditions that
declare `"encryption": "happy-calls-frame-v1"`, so the bindings can't publish a call. This
core uses the same crates directly, pinned exactly as happy-cluster's recorder pins them:
`moq-net`, `hang`, `moq-json` and `moq-tokio` `=0.22.3`. Those versions speak moq-transport
draft 18 to Cloudflare's relay.

## The wire

The broadcast matches happy-desktop's `callMedia.ts` and the fixtures in `fixtures/`, which
are copied from `hc-calls-recorder/tests/fixtures`:

- **Path.** The broadcast is published at the session's `publish` path, announced once its
  catalog exists. Peers are followed at the `broadcast` paths of the call's participants,
  and only those paths.
- **`catalog.json`.** A JSON snapshot track (deflated, millisecond timescale, deltas on),
  restated in a new group every second, because a draft-18 relay starts a late subscriber at
  the next group. `audio_catalog_json` writes the rendition exactly as desktop does.
- **`audio`.** Uses hang's legacy container: a QUIC varint timestamp in µs, then the sealed
  frame. A new group starts every 100 ms.
- **Relay.** The relay URL is dialed verbatim and the token goes in SETUP when there is one.
  Only the session's protocols are offered. A renewed session is a new dial on the same
  origins, so the broadcast and readers carry on. A 401/403 reports `Refused` and stops
  dialing until `update`.

## Building

```sh
./build-ios.sh       # dist/HappyCallsCoreFFI.xcframework + swift/Sources/HappyCallsCore
./build-android.sh   # dist/android/jniLibs/<abi>/libhappy_calls_core.so + kotlin/
```

`dist/` is not committed. The generated Swift and Kotlin bindings are committed, so the apps
compile against a known interface. Regenerate them whenever the exported API changes.
happy-ios picks up the core through `Package.swift` here once the xcframework exists.
Without it, a Debug iOS build leaves calls' media out with a warning, and a Preview, Release
or archive build fails (`HAPPY_WITHOUT_CALLS_CORE` lets a build that ships nowhere through).
On a Mac whose home directory is
behind `/var`, set `CARGO_HOME` to its `/private/var` path, or uniffi-bindgen's templates
fail to resolve.

## Tests

```sh
cargo test                        # container and catalog against the desktop's fixtures
HAPPY_MOQ_RELAY=… cargo test      # and two participants through moq-relay 0.22.2 on loopback
```

`cargo install moq-relay --version =0.22.2 --locked` provides the relay, as the recorder's
tests use it. The relay tests are skipped without it.

### Mobile relay handshake smoke tests

These opt-in tests dial the public draft-18 relay with no credentials or media.
An unauthorized response confirms TLS completed. They do not test two-way audio.

- iOS uses Apple's Security framework. With a dedicated booted simulator, build
  `cargo build --locked --release --example relay_handshake --target aarch64-apple-ios-sim`
  here, then run `xcrun simctl spawn <simulator> "$PWD/target/aarch64-apple-ios-sim/release/examples/relay_handshake"`.
- Android loads the Rustls verifier companion through JNI. Its source and MIT license
  live in `happy-android/app/src/main/kotlin/org/rustls/platformverifier/`.
  For relay certificates without OCSP, the companion supplies the issuer's signed
  revocation list to Android PKIX. Keep the JNI contract in sync with Cargo.lock.
  Run `RelayHandshakeTest` on a dedicated device with instrumentation argument
  `relaySmoke=true`. The debug build needs the native calls core.
