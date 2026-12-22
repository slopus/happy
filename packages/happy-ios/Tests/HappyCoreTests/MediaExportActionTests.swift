import XCTest
@testable import HappyCore

/// What a held or opened picture, recording or file offers (Android's `MediaExportTest`).
final class MediaExportActionTests: XCTestCase {
    func testAPictureOffersEveryPictureAction() {
        XCTAssertEqual(MediaExportAction.offered(mimeType: "image/png"), [.share, .saveToPhotos, .saveToFiles, .copyImage])
        XCTAssertEqual(MediaExportAction.offered(mimeType: "IMAGE/JPEG; charset=binary"), [.share, .saveToPhotos, .saveToFiles, .copyImage])
    }

    func testARecordingSavesToPhotosButIsNotCopied() {
        XCTAssertEqual(MediaExportAction.offered(mimeType: "video/mp4"), [.share, .saveToPhotos, .saveToFiles])
        XCTAssertEqual(MediaExportAction.offered(mimeType: nil, video: true), [.share, .saveToPhotos, .saveToFiles])
    }

    func testATextFileCopiesItsText() {
        XCTAssertEqual(MediaExportAction.offered(mimeType: "text/markdown"), [.share, .saveToFiles, .copyText])
        XCTAssertEqual(MediaExportAction.offered(mimeType: "application/json"), [.share, .saveToFiles, .copyText])
        XCTAssertEqual(MediaExportAction.offered(mimeType: "application/octet-stream", name: "src/main.ts"), [.share, .saveToFiles, .copyText])
        XCTAssertEqual(MediaExportAction.offered(mimeType: nil, name: "Dockerfile"), [.share, .saveToFiles, .copyText])
        XCTAssertEqual(MediaExportAction.offered(mimeType: "image/svg+xml"), [.share, .saveToFiles, .copyText])
    }

    func testAnyOtherFileSharesAndSavesToFiles() {
        XCTAssertEqual(MediaExportAction.offered(mimeType: "application/pdf"), [.share, .saveToFiles])
        XCTAssertEqual(MediaExportAction.offered(mimeType: "application/zip", name: "out.zip"), [.share, .saveToFiles])
        XCTAssertEqual(MediaExportAction.offered(mimeType: nil), [.share, .saveToFiles])
        XCTAssertEqual(MediaExportAction.offered(mimeType: nil, name: ".env.bak"), [.share, .saveToFiles])
    }
}
