# Local Happy iOS export

Release builds normally go through `scripts/mobile-release/mobile_release.py ios`
(root `AGENTS.md`, "Building mobile releases"), which runs this export with the
right PATH, bumps production's build number and verifies the result. Use
`export.py` directly only to debug the export.

From clean `main` on a headless Happy Mac, attach **iOS signing** and
**Mobile build config (shared)**. Run one export at a time on the workload
account. The wrapper requires an empty user keychain list.

The shared config must supply `ELEVENLABS_AGENT_ID` (voice),
`REVENUECAT_IOS_KEY` (Apple public app key) and `POSTHOG_KEY` (project key).
The production export overlay uses `Production.xcconfig` in place of
`Config/Call.xcconfig`, so a developer's `Call.local.xcconfig` cannot
select another app's settings. Ordinary Xcode projects are unchanged.

```sh
PATH=/opt/homebrew/bin:$PATH /usr/bin/python3 -B packages/happy-ios/scripts/export/export.py
```

Xcode archives and exports `Happy` Release in one temporary user session
with the checked-in build number. Nothing uploads.

Release links Happy Calls' media core and the widget core and fails without
either, so the preflight first runs `packages/happy-calls-core/build-ios.sh`
and `packages/happy-widget-core/clients/widget-core/build-ios.sh` (release) on
every export.
The Mac needs Xcode and rustup's stable toolchain with the `aarch64-apple-ios`
and `aarch64-apple-ios-sim` targets:

```sh
brew install rustup && rustup default stable
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
```

The wrapper also looks for `cargo` in `~/.cargo/bin` and Homebrew's
`/opt/homebrew/opt/rustup/bin`, and sets `CARGO_HOME` to its `/private/var`
path. It stops before archiving when Rust or a target is missing, or when the
regenerated Swift bindings differ from the committed ones: commit those to
`main` first. The cores' `target/` and `dist/` stay in the checkout, ignored,
so later exports rebuild incrementally.

A preview (`Happy (preview)`, `com.slopus.happy.preview`) takes its build
number and its App Store provisioning profile:

```sh
PATH=/opt/homebrew/bin:$PATH /usr/bin/python3 -B packages/happy-ios/scripts/export/export.py \
  --preview --build <N> --profile <preview.mobileprovision>
```

`<N>` is one above the preview's highest build of the version in App Store
Connect (`list_builds`); it is passed to Xcode as `CURRENT_PROJECT_VERSION`
for this archive only, never committed, and verification refuses an IPA
with another. The profile is an `IOS_APP_STORE` profile for the preview's
bundle ID that includes the distribution certificate in **iOS signing**
(the App Store Connect plugin's `list_profiles`, `download_profile` or
`create_profile`); that secret's own profile is production's. The same
shared inputs, overlay and checks apply, with the preview's variant and
Google client.

The signing job runs in a launchd Background session (`ios_session.py`). The
launcher hands it the inputs as one length-prefixed message and the job
acknowledges them, then reports each stage (`profile`, `keychain`, `archive`,
`export`, `cleanup`). Each wait has its own deadline: seconds for connecting
and the handoff, minutes for setup, an hour only for the archive. A stuck
session fails with the side and the stage it waited in, plus launchd's state;
the job's own output is in `session.log` beside the build logs. A handoff that
fails before the job took its inputs is retried once, only when the user
keychain list is still empty.

The temporary keychain never locks itself: macOS's default five-minute lock
would otherwise end an archive with `errSecInternalComponent`. Keep `Happy.xcarchive`,
`export/Happy.ipa` and `verified.json` together in `.context/happy-ios-*`.

Verification compares all three inputs with the built Info.plist in both the
archive and the IPA. It also checks the production variant, Google client and
callback, signatures, entitlements, versions and matching dSYM and IPA symbols.
Standalone `verify_export.py` needs the same shared config for production.
The report omits the input values. Only the two LiveKit vendor frameworks may lack symbols.
If verification fails, stop and inspect the private build logs. If interrupted,
check `security list-keychains -d user` before retrying. Preserve unrelated entries.

Run offline tests with `PATH=/opt/homebrew/bin:$PATH python3 -B -m unittest discover -s packages/happy-ios/scripts/export`.
With Xcode and XcodeGen installed, the tests inspect a dummy project's Release
settings without building or signing it.
