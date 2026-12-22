// swift-tools-version:5.9
// Renders the New Tab screen's Lottie scenes into animated WebP
// (`scripts/render-scenes.sh`). macOS only: Lottie's main-thread engine draws
// each frame into a bitmap, and libwebp's `img2webp` encodes them.
import PackageDescription

let package = Package(
    name: "RenderScenes",
    platforms: [.macOS(.v13)],
    dependencies: [
        // The app's own Lottie (`Package.swift`), so the frames are the ones it drew.
        .package(url: "https://github.com/airbnb/lottie-spm.git", exact: "4.5.2"),
    ],
    targets: [
        .executableTarget(name: "RenderScenes", dependencies: [.product(name: "Lottie", package: "lottie-spm")]),
    ]
)
