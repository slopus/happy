import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for Happy Messaging: a transcript's rows and its "New
/// messages" divider, an unread badge on home's rows, and the channel
/// screen's composer over the keyboard.
final class MessagingLayoutTests: XCTestCase {
    /// Text that is one 20-point line per 100 points it needs, as wide as given.
    private func text(_ length: CGFloat, line: CGFloat = 20) -> Measurable {
        Measurable { width in
            let lines = max(1, (length / max(1, width)).rounded(.up))
            return CGSize(width: min(length, width), height: lines * line)
        }
    }

    func testAGroupsFirstMessageHasTheFaceTheNameAndTheTime() {
        let layout = MessageRowLayout(width: 390, header: (text(60, line: 18), CGSize(width: 40, height: 14)), text: text(100), own: false)
        XCTAssertEqual(layout.avatar, CGRect(x: 16, y: 12, width: 36, height: 36))
        XCTAssertEqual(layout.name, CGRect(x: 62, y: 12, width: 60, height: 18))
        XCTAssertEqual(layout.time, CGRect(x: 128, y: 14, width: 40, height: 14))
        XCTAssertEqual(layout.text, CGRect(x: 62, y: 32, width: 312, height: 20))
        XCTAssertNil(layout.status)
        XCTAssertNil(layout.own)
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 54))
    }

    func testAMessageContinuingAGroupKeepsTheTextsColumn() {
        let layout = MessageRowLayout(width: 390, header: nil, text: text(700), own: false)
        XCTAssertNil(layout.avatar)
        XCTAssertNil(layout.name)
        XCTAssertEqual(layout.text, CGRect(x: 62, y: 2, width: 312, height: 60))
        XCTAssertEqual(layout.size.height, 64)
    }

    func testAShortFirstMessageIsAsTallAsItsFace() {
        let layout = MessageRowLayout(width: 390, header: (text(60, line: 10), CGSize(width: 40, height: 10)), text: text(10, line: 10), own: false)
        XCTAssertEqual(layout.text.maxY, 34)
        XCTAssertEqual(layout.size.height, 50)
    }

    func testOwnMessagesSitOnATintAroundTheirContent() {
        let first = MessageRowLayout(width: 390, header: (text(60, line: 18), CGSize(width: 40, height: 14)), text: text(100), own: true)
        XCTAssertEqual(first.own, CGRect(x: 54, y: 8, width: 328, height: 46))
        let continued = MessageRowLayout(width: 390, header: nil, text: text(100), status: text(50, line: 14), own: true)
        XCTAssertEqual(continued.status, CGRect(x: 62, y: 24, width: 312, height: 14))
        XCTAssertEqual(continued.own, CGRect(x: 54, y: 2, width: 328, height: 38))
        XCTAssertEqual(continued.size.height, 40)
    }

    func testTheTranscriptHoldsToTheReadableColumnOnAnIPad() {
        let layout = MessageRowLayout(width: 1000, maxWidth: 700, header: nil, text: text(100), own: false)
        XCTAssertEqual(layout.text, CGRect(x: 212, y: 2, width: 622, height: 20))
    }

    func testTheNameGivesWayToTheTime() {
        // A name is one line, cut at what it is given.
        let name = Measurable { width in CGSize(width: min(500, width), height: 18) }
        let layout = MessageRowLayout(width: 200, header: (name, CGSize(width: 40, height: 14)), text: text(10), own: false)
        // 200 - 16 - 62 = 122 for both; the time keeps its 40 and the gap.
        XCTAssertEqual(layout.name?.width, 76)
        XCTAssertEqual(layout.time, CGRect(x: 144, y: 14, width: 40, height: 14))
    }

    func testTheNewMessagesDividerCentresItsWordsOnARule() {
        let layout = NewMessagesDividerLayout(width: 390, label: CGSize(width: 90, height: 14), hairline: 0.5)
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 32))
        XCTAssertEqual(layout.label, CGRect(x: 150, y: 9, width: 90, height: 14))
        XCTAssertEqual(layout.leftRule, CGRect(x: 16, y: 16, width: 126, height: 0.5))
        XCTAssertEqual(layout.rightRule, CGRect(x: 248, y: 16, width: 126, height: 0.5))
    }

    func testABadgeIsACapsuleAtTheLanesEnd() {
        XCTAssertEqual(MessagingBadgeLayout.width(text: CGSize(width: 7, height: 14)), 20)
        XCTAssertEqual(MessagingBadgeLayout.width(text: CGSize(width: 24, height: 14)), 36)
        let badge = MessagingBadgeLayout(text: CGSize(width: 24, height: 14), lane: CGRect(x: 300, y: 0, width: 36, height: 44))
        XCTAssertEqual(badge.capsule, CGRect(x: 300, y: 12, width: 36, height: 20))
        XCTAssertEqual(badge.text, CGRect(x: 306, y: 15, width: 24, height: 14))
    }

    func testTheComposerRidesTheKeyboardAndTheTranscriptClearsIt() {
        let resting = ChatScreenLayout(size: CGSize(width: 390, height: 844), safeArea: LayoutInsets(top: 103, bottom: 34), keyboardTop: .greatestFiniteMagnitude) { _ in 56 }
        XCTAssertEqual(resting.card, CGRect(x: 8, y: 746, width: 374, height: 56))
        XCTAssertEqual(resting.list, CGRect(x: 0, y: 0, width: 390, height: 844))
        XCTAssertEqual(resting.listTop, 103)
        XCTAssertEqual(resting.listBottom, 106)
        let typing = ChatScreenLayout(size: CGSize(width: 390, height: 844), safeArea: LayoutInsets(top: 103, bottom: 34), keyboardTop: 508) { _ in 56 }
        XCTAssertEqual(typing.card, CGRect(x: 8, y: 444, width: 374, height: 56))
        XCTAssertEqual(typing.listBottom, 408)
    }

    func testOnAWideWindowTheComposerHoldsToTheColumn() {
        let layout = ChatScreenLayout(size: CGSize(width: 1000, height: 800), safeArea: LayoutInsets(top: 50, left: 0, bottom: 20, right: 0), keyboardTop: .greatestFiniteMagnitude, maxContentWidth: 700) { _ in 50 }
        XCTAssertEqual(layout.card, CGRect(x: 158, y: 722, width: 684, height: 50))
    }

    func testPhotosShareARowAndDocumentsAndVideosTakeTheirOwnRows() {
        let grid = MessageAttachmentLayout(width: 306, items: [.photo(aspect: 2), .photo(aspect: 1), .document, .video(aspect: 2)])
        XCTAssertEqual(grid.frames, [
            CGRect(x: 0, y: 0, width: 150, height: 75),
            CGRect(x: 156, y: 0, width: 150, height: 75),
            CGRect(x: 0, y: 81, width: 306, height: 62),
            CGRect(x: 0, y: 149, width: 306, height: 153),
        ])
        XCTAssertEqual(grid.height, 302)
    }

    func testAnAttachmentOnlyMessageHasNoBlankCaption() {
        let row = MessageRowLayout(width: 306, header: nil, text: Measurable { _ in .zero }, attachments: [.document], own: false)
        XCTAssertEqual(row.attachments.first?.minY, row.text.minY)
        XCTAssertEqual(row.attachments.first?.minX, row.text.minX)
        XCTAssertEqual(row.attachments.first?.height, 62)
    }

    func testUploadFillAndVideoDurationBadgeStayInsideTheirTiles() {
        let upload = MessageUploadTileLayout(frame: CGRect(x: 42, y: 13, width: 200, height: 46), progress: 0.75)
        XCTAssertEqual(upload.label, CGRect(x: 52, y: 18, width: 180, height: 21))
        XCTAssertEqual(upload.track, CGRect(x: 52, y: 47, width: 180, height: 4))
        XCTAssertEqual(upload.fill, CGRect(x: 52, y: 47, width: 135, height: 4))
        let video = MessageMediaTileLayout(size: CGSize(width: 200, height: 100), badge: CGSize(width: 28, height: 14))
        XCTAssertEqual(video.play, CGRect(x: 0, y: 0, width: 200, height: 100))
        XCTAssertEqual(video.duration, CGRect(x: 154, y: 74, width: 40, height: 20))
    }

    func testTheFullScreenViewerCentresItsLoadingAndErrorMessages() {
        let viewer = MessagePhotoViewerLayout(viewport: CGSize(width: 390, height: 750), spinner: CGSize(width: 40, height: 40), label: CGSize(width: 200, height: 22))
        XCTAssertEqual(viewer.image, CGRect(x: 0, y: 0, width: 390, height: 750))
        XCTAssertEqual(viewer.spinner, CGRect(x: 175, y: 355, width: 40, height: 40))
        XCTAssertEqual(viewer.failure, CGRect(x: 95, y: 364, width: 200, height: 22))
    }
}
