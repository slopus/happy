import XCTest
@testable import HappyCore

/// What a held picture, recording or file offers (Android's `MediaExportTest`).
final class MediaExportActionTests: XCTestCase {
    func testAPictureOffersEveryAction() {
        XCTAssertEqual(MediaExportAction.offered(mimeType: "image/png"), [.share, .saveToPhotos, .saveToFiles, .copyImage])
        XCTAssertEqual(MediaExportAction.offered(mimeType: "IMAGE/JPEG; charset=binary"), [.share, .saveToPhotos, .saveToFiles, .copyImage])
    }

    func testARecordingSavesToPhotosButIsNotCopiedAsAPicture() {
        XCTAssertEqual(MediaExportAction.offered(mimeType: "video/mp4"), [.share, .saveToPhotos, .saveToFiles])
        XCTAssertEqual(MediaExportAction.offered(mimeType: nil, video: true), [.share, .saveToPhotos, .saveToFiles])
    }

    func testAFileOrAPicturePhotosCannotHoldSharesAndSavesToFiles() {
        XCTAssertEqual(MediaExportAction.offered(mimeType: "application/pdf"), [.share, .saveToFiles])
        XCTAssertEqual(MediaExportAction.offered(mimeType: "image/svg+xml"), [.share, .saveToFiles])
        XCTAssertEqual(MediaExportAction.offered(mimeType: nil), [.share, .saveToFiles])
    }
}
