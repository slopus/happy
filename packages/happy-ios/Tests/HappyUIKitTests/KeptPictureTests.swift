#if canImport(UIKit)
import HappyCore
@testable import HappyDrawing
import UIKit
import XCTest

/// A picture this phone has is shown as if it was there all along.
@MainActor
final class KeptPictureTests: XCTestCase {
    private struct Shelf: PictureKeep {
        let data: Data?
        func picture(_ path: String, thumbhash: String?) -> Data? { path == "/here" ? data : nil }
        func keepPicture(_ data: Data, path: String, thumbhash: String?) {}
    }

    func testAPictureOnDiskIsShownWithoutAFade() async throws {
        let png = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).pngData { UIColor.red.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8)) }
        let images = Images(client: nil, offline: Shelf(data: png))
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        window.isHidden = false
        defer { window.isHidden = true }
        let view = UIImageView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
        window.addSubview(view)
        let picture = MarkPicture()
        var shown = false
        picture.load("/here", thumbhash: nil, pixels: 8, images: images, into: view, shown: { shown = true })
        for _ in 0..<400 where !shown { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertNotNil(view.image)
        XCTAssertTrue(view.layer.animationKeys()?.isEmpty ?? true)
        // In memory from then on; one not here stays away.
        XCTAssertNotNil(images.cachedPicture("/here", thumbhash: nil, pixels: 8))
        let missing = await images.keptPicture("/away", thumbhash: nil, pixels: 8)
        XCTAssertNil(missing)
    }
}
#endif
