import Foundation
import XCTest
@testable import HappyLayout

/// The onboarding chat's v2 pieces: an agent's attachments under its words,
/// and options with pictures, several ticked at a time.
final class OnboardingChatAttachmentsLayoutTests: XCTestCase {
    private typealias L = OnboardingChatLayout

    func testAPictureAndALinkUnderTheWords() {
        let placed = L.attachments(visuals: [MediaFlow.Image(width: 1024, height: 1024)], links: 1, width: 300)
        XCTAssertEqual(placed.media, [CGRect(x: 0, y: 0, width: 300, height: 300)])
        XCTAssertEqual(placed.links, [CGRect(x: 0, y: 304, width: 300, height: 56)])
        XCTAssertEqual(placed.size, CGSize(width: 300, height: 360))
    }

    func testARecordingIsWideUntilItSaysOtherwise() {
        let placed = L.attachments(visuals: [MediaFlow.Image(hashedRatio: L.Attachment.videoRatio)], links: 0, width: 300)
        XCTAssertEqual(placed.media, [CGRect(x: 0, y: 0, width: 300, height: 169)])
        XCTAssertEqual(placed.size, CGSize(width: 300, height: 169))
    }

    func testALoneYouTubeVideoIsAcrossTheMessageAt16By9() {
        let placed = L.attachments(visuals: [L.Attachment.youTube], links: 0, width: 340)
        XCTAssertEqual(placed.media, [CGRect(x: 0, y: 0, width: 340, height: 191)])
        // The flow's height rounds up, as a message's photos do.
        XCTAssertEqual(placed.size, CGSize(width: 340, height: 192))
        // The same box as a recording before its first frame, so its thumbnail and player never jump.
        XCTAssertEqual(placed.media, L.attachments(visuals: [MediaFlow.Image(hashedRatio: L.Attachment.videoRatio)], links: 0, width: 340).media)
    }

    func testAYouTubeVideoThatCantPlayIsALinkRowInstead() {
        // A YouTube video and the terms: the player, then the row.
        let playing = L.attachments(visuals: [L.Attachment.youTube], links: 1, width: 340)
        XCTAssertEqual(playing.links, [CGRect(x: 0, y: 196, width: 340, height: 56)])
        XCTAssertEqual(playing.size, CGSize(width: 340, height: 252))
        // Its player errs: two rows, the block shorter.
        let fallen = L.attachments(visuals: [], links: 2, width: 340)
        XCTAssertEqual(fallen.media, [])
        XCTAssertEqual(fallen.links, [CGRect(x: 0, y: 0, width: 340, height: 56), CGRect(x: 0, y: 60, width: 340, height: 56)])
        XCTAssertEqual(fallen.size, CGSize(width: 340, height: 116))
    }

    func testAYouTubeVideoIsNeverWiderThanAMessagesMedia() {
        let placed = L.attachments(visuals: [L.Attachment.youTube], links: 0, width: 800)
        XCTAssertEqual(placed.media, [CGRect(x: 0, y: 0, width: 560, height: 315)])
    }

    func testLinksAloneAreRowsOneUnderAnother() {
        let placed = L.attachments(visuals: [], links: 2, width: 300)
        XCTAssertEqual(placed.media, [])
        XCTAssertEqual(placed.links, [CGRect(x: 0, y: 0, width: 300, height: 56), CGRect(x: 0, y: 60, width: 300, height: 56)])
        XCTAssertEqual(placed.size, CGSize(width: 300, height: 116))
        XCTAssertEqual(L.attachments(visuals: [], links: 0, width: 300).size, CGSize(width: 300, height: 0))
    }

    func testAPictureNeverGoesPastAMessagesWidthOrHeight() {
        let placed = L.attachments(visuals: [MediaFlow.Image(width: 400, height: 1600)], links: 0, width: 360)
        // A tall one is held to a message's single height, its tile never narrower than a message's least (it fits inside).
        XCTAssertEqual(placed.media, [CGRect(x: 0, y: 0, width: 160, height: 360)])
    }

    func testALinksRowHasItsChipThenItsTitleOverItsHost() {
        let row = L.linkRow(CGSize(width: 300, height: 56))
        XCTAssertEqual(row.chip, CGRect(x: 12, y: 12, width: 32, height: 32))
        XCTAssertEqual(row.title, CGRect(x: 56, y: 9, width: 200, height: 20))
        XCTAssertEqual(row.host, CGRect(x: 56, y: 29, width: 200, height: 18))
        XCTAssertEqual(row.chevron, CGRect(x: 256, y: 0, width: 44, height: 56))
    }

    func testThreePictureTilesAPillAndContinue() {
        let pill = CGSize(width: 60, height: 20)
        let placed = L.choices(tiles: 3, pills: [pill], confirm: 60, width: 300)
        XCTAssertEqual(placed.ground, CGRect(x: 0, y: 0, width: 300, height: 139))
        XCTAssertEqual(placed.cells, [CGRect(x: 16, y: 16, width: 81, height: 107), CGRect(x: 109, y: 16, width: 81, height: 107), CGRect(x: 202, y: 16, width: 81, height: 107)])
        XCTAssertEqual(placed.pictures, [CGRect(x: 16, y: 16, width: 81, height: 81), CGRect(x: 109, y: 16, width: 81, height: 81), CGRect(x: 202, y: 16, width: 81, height: 81)])
        XCTAssertEqual(placed.names[0], CGRect(x: 16, y: 103, width: 81, height: 20))
        // The pills as the plain options are, 8 under the glass.
        let pills = L.inlineOptions([pill], width: 300).frames.map { $0.offsetBy(dx: 0, dy: 147) }
        XCTAssertEqual(placed.pills, pills)
        XCTAssertEqual(placed.pills.first?.maxY, 191)
        XCTAssertEqual(placed.confirm, CGRect(x: 0, y: 203, width: 100, height: 44))
        XCTAssertEqual(placed.size, CGSize(width: 300, height: 247))
    }

    func testFourTilesGoTwoByTwoAndNoneIsWiderThanATile() {
        let placed = L.choices(tiles: 4, pills: [], confirm: nil, width: 300)
        XCTAssertEqual(placed.cells, [CGRect(x: 16, y: 16, width: 128, height: 122), CGRect(x: 156, y: 16, width: 128, height: 122),
                                      CGRect(x: 16, y: 150, width: 128, height: 122), CGRect(x: 156, y: 150, width: 128, height: 122)])
        XCTAssertEqual(placed.pictures[0], CGRect(x: 32, y: 16, width: 96, height: 96))
        XCTAssertEqual(placed.ground, CGRect(x: 0, y: 0, width: 300, height: 288))
        XCTAssertNil(placed.confirm)
        XCTAssertEqual(placed.size, CGSize(width: 300, height: 288))
    }

    func testAShortLastRowOfTilesIsCentred() {
        let placed = L.choices(tiles: 5, pills: [], confirm: nil, width: 300)
        XCTAssertEqual(placed.cells[3], CGRect(x: 63, y: 135, width: 81, height: 107))
        XCTAssertEqual(placed.cells[4], CGRect(x: 156, y: 135, width: 81, height: 107))
    }

    func testPlainOptionsTickedSeveralAtATimeHaveContinueUnderThem() {
        let labels = [CGSize(width: 70, height: 20), CGSize(width: 80, height: 20)]
        let placed = L.choices(tiles: 0, pills: labels, confirm: 60, width: 300)
        XCTAssertNil(placed.ground)
        XCTAssertEqual(placed.pills, L.inlineOptions(labels, width: 300).frames)
        XCTAssertEqual(placed.confirm, CGRect(x: 0, y: 56, width: 100, height: 44))
        XCTAssertEqual(placed.size.height, 100)
        // One pick each: the pills as they always were.
        let single = L.choices(tiles: 0, pills: labels, confirm: nil, width: 300)
        XCTAssertEqual(single.size, L.inlineOptions(labels, width: 300).size)
    }

    func testATickSitsInItsPicturesCorner() {
        XCTAssertEqual(L.tick(in: CGRect(x: 14, y: 14, width: 84, height: 84)), CGRect(x: 68, y: 20, width: 24, height: 24))
    }
}
