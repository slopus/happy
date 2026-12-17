// swift-tools-version: 6.2

import PackageDescription

// The calls core for Apple platforms: the static library `build-ios.sh` builds into
// dist/HappyCallsCoreFFI.xcframework (not committed), and its generated Swift bindings.
let package = Package(
    name: "HappyCallsCore",
    platforms: [.iOS(.v26), .macOS(.v14)],
    products: [.library(name: "HappyCallsCore", targets: ["HappyCallsCore"])],
    targets: [
        .binaryTarget(name: "HappyCallsCoreFFI", path: "dist/HappyCallsCoreFFI.xcframework"),
        .target(
            name: "HappyCallsCore",
            dependencies: ["HappyCallsCoreFFI"],
            path: "swift/Sources/HappyCallsCore",
            swiftSettings: [.swiftLanguageMode(.v5)],
            linkerSettings: [
                // rustls-platform-verifier checks the relay's certificate with Security.
                .linkedFramework("Security"),
                .linkedFramework("SystemConfiguration"),
                .linkedFramework("CoreFoundation"),
            ]
        ),
    ]
)
