// swift-tools-version: 6.2

import Foundation
import PackageDescription

// One package serves three consumers:
//   - xtool (Linux/Windows): builds the `HappyApp` library product as the app.
//   - XcodeGen (`project.yml`): the Xcode app target compiles Sources/HappyApp
//     itself and links the `HappyKit` product.
//   - `swift build` / `swift test`: everything that does not need UIKit builds
//     and is tested on Linux and macOS. UIKit code is wrapped in
//     `#if canImport(UIKit)` and only compiles for iOS.
//
// Layout is split from drawing: `HappyLayout` imports only Foundation and
// turns sizes into frames, so every frame is tested on Linux. `HappyUI`
// measures real views and applies those frames; the tests that need UIKit to
// measure live in `HappyUIKitTests` and only run under Xcode.

let cryptoBackend: Target.Dependency = .product(
    name: "Crypto",
    package: "swift-crypto",
    // Apple platforms use CryptoKit from the SDK; swift-crypto is its
    // API-compatible implementation for Linux.
    condition: .when(platforms: [.linux])
)

// Happy Calls' media transport (packages/happy-calls-core): linked once
// `build-ios.sh` there has built its xcframework, which isn't committed.
// Without it a Debug build leaves calls' media out with a warning (`canImport`), and any other
// build fails (HappyCallsApp.swift).
let callsCore = FileManager.default.fileExists(atPath: Context.packageDirectory + "/../happy-calls-core/dist/HappyCallsCoreFFI.xcframework")

// Widget scripts' interpreter (packages/happy-widget-core): linked once its
// clients/widget-core/build-ios.sh has built the package it is, bindings and
// all. Without it a Debug build runs no script and a Preview or Release build
// fails (WidgetCore.swift).
let widgetCorePath = "../happy-widget-core/clients/widget-core/dist/ios"
let widgetCore = FileManager.default.fileExists(atPath: Context.packageDirectory + "/" + widgetCorePath + "/HappyWidgetCoreFFI.xcframework")

let package = Package(
    name: "HappyIOS",
    defaultLocalization: "en",
    platforms: [
        .iOS(.v26),
        .macOS(.v14),
    ],
    products: [
        // The app itself. xtool expects this to be the product it packages.
        .library(name: "HappyApp", targets: ["HappyApp"]),
        // Everything the app is built from, for the XcodeGen app target.
        .library(name: "HappyKit", targets: ["HappyCrypto", "HappyWire", "HappyStore", "HappyCore", "HappyAnalytics", "HappyLayout", "HappyIcons", "HappyDrawing", "HappyPicker", "HappyUI"]),
        // What the share extension links (Share/FullApp.yml): its screens and nothing of HappyUI.
        .library(name: "HappyShareKit", targets: ["HappyWire", "HappyCore", "HappyLayout", "HappyIcons", "HappyDrawing", "HappyPicker", "HappyShare"]),
        .library(name: "HappyGuestKit", targets: ["HappyGuest", "HappyGuestUI"]),
        // Native platform shells share services/models, never UI frameworks.
        .library(name: "HappyClientKit", targets: ["HappyCrypto", "HappyWire", "HappyStore", "HappyCore", "HappyLayout", "HappyIcons"]),
    ],
    dependencies: [
        .package(url: "https://github.com/groue/GRDB.swift.git", from: "7.0.0"),
        .package(url: "https://github.com/apple/swift-crypto.git", "3.0.0"..<"5.0.0"),
        // Official WebRTC voice transport; microphone, speaker and echo
        // cancellation use the same ElevenLabs conversation JWT as happy-app.
        .package(url: "https://github.com/elevenlabs/elevenlabs-swift-sdk.git", exact: "3.4.0"),
        // Native Home and chat's optional renderer. Pin the pre-1.0 API used by
        // NodeRow and the custom keyframe scroller.
        .package(url: "https://github.com/slopus/ultraview.git", revision: "8956a95f11c47863bc5c52257a59a5a086326d5e"),
        .package(url: "https://github.com/slopus/tailcat-swift.git", revision: "98ab07701e7d420b9ee3e0bc452100b830dfb0ae"),
        // The state pictures (`StateSceneView`), desktop's Lottie scenes.
        // lottie-spm is Lottie's prebuilt xcframework, so it adds no source
        // build; scenes play on its Core Animation engine, off the main
        // thread's render loop.
        .package(url: "https://github.com/airbnb/lottie-spm.git", exact: "4.5.2"),
        // Happy Cloud's Continue with Google: Google's own sign-in, whose ID
        // token, bound to a nonce, the accounts service takes natively.
        .package(url: "https://github.com/google/GoogleSignIn-iOS.git", exact: "10.1.0"),
        // Chat LaTeX: native TeX typesetting and bundled OpenType math fonts,
        // without a web view, remotely loaded resources or a JS bridge.
        .package(url: "https://github.com/erweixin/RaTeX.git", exact: "0.1.16"),
    ] + (callsCore ? [.package(path: "../happy-calls-core")] : [])
        + (widgetCore ? [.package(path: widgetCorePath)] : []),
    targets: [
        .target(name: "HappyTestSupport", path: "Tests/HappyTestSupport"),
        .target(name: "HappyGuest", dependencies: [cryptoBackend]),
        .target(name: "HappyGuestUI", dependencies: ["HappyGuest", "HappyLayout"]),
        .testTarget(name: "HappyGuestTests", dependencies: ["HappyGuest"]),
        .target(
            name: "HappyCrypto",
            dependencies: [cryptoBackend]
        ),
        .target(
            name: "HappyWire"
        ),
        .target(
            name: "HappyStore",
            dependencies: [
                "HappyWire",
                .product(name: "GRDB", package: "GRDB.swift"),
            ]
        ),
        // zlib and Brotli for Linux; Apple's SDK has zlib and Compression.
        .systemLibrary(name: "CDecoders", providers: [.apt(["zlib1g-dev", "libbrotli-dev"])]),
        .target(
            name: "HappyCore",
            dependencies: [
                "HappyCrypto", "HappyWire", "HappyStore",
                // Themes: `CustomTheme` and its roles (Foundation only).
                "HappyLayout",
                .product(name: "GRDB", package: "GRDB.swift"),
                .product(name: "Tailcat", package: "tailcat-swift"),
                .target(name: "CDecoders", condition: .when(platforms: [.linux])),
            ]
        ),
        .target(
            // Product analytics (docs/analytics-catalog.json), on its own:
            // HappyCore never imports it. Deleting this target and the
            // facade's call sites in HappyUI and HappyApp removes it all.
            name: "HappyAnalytics",
            dependencies: ["HappyCore", "HappyCrypto", "HappyWire", "HappyStore"]
        ),
        .target(
            // Foundation only, no UIKit: sizes in, frames out.
            name: "HappyLayout"
        ),
        .target(
            // happy-app's icon fonts as vector outlines: generated code, no
            // fonts at runtime. Foundation only, like HappyLayout.
            name: "HappyIcons",
            dependencies: ["HappyLayout"],
            exclude: ["LICENSES.md"]
        ),
        .target(
            // What the app's screens and the share extension both draw with:
            // fonts, colours, icons and marks. Extension-safe: no
            // `UIApplication.shared`, and none of HappyUI's dependencies.
            name: "HappyDrawing",
            dependencies: ["HappyCore", "HappyLayout", "HappyIcons"],
            resources: [.process("Resources")]
        ),
        .target(
            // The chat picker (`ChatPickerViewController`), extension-safe
            // as HappyDrawing is.
            name: "HappyPicker",
            dependencies: ["HappyCore", "HappyWire", "HappyLayout", "HappyDrawing"]
        ),
        .target(
            // The share extension's screens (`ShareViewController`),
            // extension-safe as HappyDrawing is.
            name: "HappyShare",
            dependencies: ["HappyCore", "HappyWire", "HappyLayout", "HappyIcons", "HappyDrawing", "HappyPicker"]
        ),
        .target(
            name: "HappyUI",
            dependencies: [
                "HappyDrawing", "HappyPicker", "HappyCore", "HappyAnalytics", "HappyCrypto", "HappyWire", "HappyStore", "HappyLayout", "HappyIcons",
                .product(name: "ElevenLabs", package: "elevenlabs-swift-sdk", condition: .when(platforms: [.iOS])),
                .product(name: "UltraView", package: "ultraview", condition: .when(platforms: [.iOS])),
                .product(name: "Lottie", package: "lottie-spm", condition: .when(platforms: [.iOS])),
                .product(name: "GoogleSignIn", package: "GoogleSignIn-iOS", condition: .when(platforms: [.iOS])),
                .product(name: "RaTeX", package: "RaTeX", condition: .when(platforms: [.iOS])),
            ] + (callsCore ? [.product(name: "HappyCallsCore", package: "happy-calls-core", condition: .when(platforms: [.iOS]))] : [])
                + (widgetCore ? [.product(name: "HappyWidgetCore", package: "ios", condition: .when(platforms: [.iOS]))] : []),
            // Links to HappyDrawing's, for what reads them by this path
            // (happy-android's avatars, scripts/mobile-captures).
            exclude: ["Resources/Fonts", "Resources/AvatarPlaceholders"],
            // Fonts and images live with the code that draws them, so
            // `Bundle.module` resolves the same way under xtool and Xcode.
            resources: [.process("Resources")]
        ),
        .target(
            name: "HappyApp",
            dependencies: ["HappyCore", "HappyAnalytics", "HappyStore", "HappyUI", "HappyGuestUI", "HappyGuest"]
        ),
        .testTarget(
            name: "HappyCryptoTests",
            dependencies: ["HappyCrypto"],
            resources: [.copy("Fixtures")]
        ),
        .testTarget(
            name: "HappyWireTests",
            dependencies: ["HappyWire"]
        ),
        .testTarget(
            name: "HappyStoreTests",
            dependencies: ["HappyTestSupport", "HappyStore"]
        ),
        .testTarget(
            name: "HappyCoreTests",
            dependencies: ["HappyTestSupport", "HappyCore", "HappyCrypto"],
            resources: [.copy("Fixtures")]
        ),
        .testTarget(
            name: "HappyAnalyticsTests",
            dependencies: ["HappyTestSupport", "HappyAnalytics", "HappyCore", "HappyStore"]
        ),
        .testTarget(
            name: "HappyLayoutTests",
            dependencies: ["HappyLayout"],
            resources: [.copy("Fixtures")]
        ),
        .testTarget(
            name: "HappyIconsTests",
            dependencies: ["HappyIcons", "HappyLayout"]
        ),
        .testTarget(
            // Needs UIKit to measure real views. Compiles to nothing on Linux;
            // runs in the iOS simulator through the XcodeGen project.
            name: "HappyUIKitTests",
            dependencies: ["HappyTestSupport", "HappyUI", "HappyShare", "HappyLayout", "HappyIcons", "HappyCore"],
            // Read from the XcodeGen bundle, which copies them.
            exclude: ["Fixtures"]
        ),
    ]
)
