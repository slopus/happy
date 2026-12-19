# happy-ios

The native iOS client for Happy: Swift, UIKit and GRDB.
Read [AGENTS.md](AGENTS.md) before changing anything.
It has the rules, the target layout and how to build on Linux (with `swift`
and `xtool`) and on macOS (with XcodeGen and Xcode).

The app requires iOS 26 and Swift 6.2. Home's list and both chats draw on
UltraView's UltraList; see [Home list](docs/HOME-RENDERERS.md) and
[Chat list](docs/CHAT-RENDERERS.md) for the implementation and checks.

```sh
swift test --build-system native   # Linux or macOS: crypto, wire, store, sync, layout
xtool dev build                    # Linux: the dev app bundle, needs `xtool sdk`
xcodegen && open Happy.xcodeproj   # macOS
```

On a Mac kept for builds, `scripts/fast-build.sh` keeps packages, DerivedData,
the compilation cache and the calls core warm between builds; see
[Fast builds](docs/FAST-BUILDS.md).

## Production continuation

The native iOS app continues the existing `com.ex3ndr.happy` App Store Connect
listing, following the React Native app's 1.8.0 (154) and the first native
2.0.0 builds (155–157). The next production build is **2026.11.1 (158)**, for
TestFlight. Development and preview keep their separate bundle identities and
share the same version. The version is set once in `project.yml` (see
[Versioning](AGENTS.md#versioning)); production's build number is set in
`App/Info-Production.plist` and the Happy target's Release settings. The
client header reads the bundled version. Keep the existing signing team and
default Keychain access group so the RN credentials and Expo installation ID
survive an in-place upgrade.

Follow [the release skill](../../.agents/skills/release/SKILL.md) from a clean
local `main` matching freshly fetched `origin/main`. Production signs manually
with the distribution certificate and profile and uploads with the App Store
Connect API key: the Xcode account on the release Mac has no access to this
app. App Review submission and public release each need separate user
authorization. An upload gets no tag: report its upload ID and binary
SHA-256. When a build is released publicly on the App Store, tag its exact
source commit `native-ios-<version>-build<build>`; that moves the version
on (see [Versioning](AGENTS.md#versioning)). Never move an existing tag. No
GitHub Release is needed for a native build.

## Native Mac app

`HappyMac` is a genuine **AppKit / macOS SDK** target, not Catalyst,
"Designed for iPad", SwiftUI, or the Tauri client. UIKit and AppKit share
account composition, SQLite, crypto, sync and presentation models through
`HappyClientKit`, while keeping their views separate. Requires macOS 14+
and Xcode 26+ (Swift 6.2). This is a functional relay-client port, not yet
full mobile feature parity.
See [Mac build and behavior](docs/MAC.md) for building, testing and limitations.

```sh
xcodegen
xcodebuild -project Happy.xcodeproj -scheme 'Happy Mac' \
  -destination 'platform=macOS' \
  -derivedDataPath .build-mac build
open .build-mac/Build/Products/Debug/HappyMac.app
```

The chat fixtures (`Sources/HappyUI/Chat/Fixtures`) are built in Debug and
where `HAPPY_FIXTURES` is set, never in the shipped app. The hosted tests use
them, so to run those in Preview:

```sh
xcodebuild test -scheme HappyUIKitHosted -configuration Preview ENABLE_TESTABILITY=YES \
  "SWIFT_ACTIVE_COMPILATION_CONDITIONS=\$(inherited) HAPPY_FIXTURES" ...
```
