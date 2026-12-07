import XCTest
@testable import HappyLayout

final class CloudWaitlistLayoutTests: XCTestCase {
    /// An iPhone 17 Pro's column.
    private let width: CGFloat = 354
    private let signature = CGSize(width: 170, height: 20)

    private func layout(room: CGFloat, keepsOffer: Bool = true) -> CloudWaitlistLayout {
        CloudWaitlistLayout(width: width, room: room, signature: signature, field: 58, status: 18, offer: 18,
                            email: CloudWaitlistLayout.emailWidth(label: 60), keepsOffer: keepsOffer)
    }

    /// The sign-off on one 24 row, the field 20 under it, the status line
    /// 8 under the field; the line 28 under the status line's room and the
    /// group 10 under the line: Email me at its least 168, X and Discord 8
    /// apart after it, the three centred together.
    func testThePartsStackTopDown() {
        let parts = layout(room: 400)
        XCTAssertEqual(parts.picture, CGRect(x: 0, y: 0, width: 24, height: 24))
        XCTAssertEqual(parts.signature, CGRect(x: 32, y: 2, width: 170, height: 20))
        XCTAssertEqual(parts.field, CGRect(x: 0, y: 44, width: 354, height: 58))
        XCTAssertEqual(parts.status, CGRect(x: 0, y: 110, width: 354, height: 18))
        XCTAssertEqual(parts.offer, CGRect(x: 0, y: 156, width: 354, height: 18))
        XCTAssertEqual(parts.email, CGRect(x: 41, y: 184, width: 168, height: 44))
        XCTAssertEqual(parts.x, CGRect(x: 217, y: 184, width: 44, height: 44))
        XCTAssertEqual(parts.discord, CGRect(x: 269, y: 184, width: 44, height: 44))
        // What it keeps: the group 8 under the status line's room.
        XCTAssertEqual(parts.height, 128 + 8 + 18 + 10 + 44)
    }

    /// On a short phone the group rises to 24 over the primary (the room's
    /// bottom), the line 10 over it, and the field doesn't move.
    func testOnAShortPhoneTheGroupRisesToTheRoomsBottom() {
        let parts = layout(room: 215)
        XCTAssertEqual(parts.field, CGRect(x: 0, y: 44, width: 354, height: 58))
        XCTAssertEqual(parts.email, CGRect(x: 41, y: 171, width: 168, height: 44))
        XCTAssertEqual(parts.discord.maxY, 215)
        XCTAssertEqual(parts.offer, CGRect(x: 0, y: 143, width: 354, height: 18))
    }

    /// Never closer than 8 to the status line's room, however short the
    /// room: past that the step scrolls (its content keeps `height`).
    func testTheGroupNeverRunsIntoTheStatusLine() {
        let parts = layout(room: 0)
        XCTAssertEqual(parts.offer, CGRect(x: 0, y: 136, width: 354, height: 18))
        XCTAssertEqual(parts.email.minY, 164)
        XCTAssertEqual(parts.height, parts.email.maxY)
    }

    /// Reserve with the keyboard up keeps no room for the group, so the
    /// primary sits close under the status line; the frames are the same.
    func testWithoutTheOfferItsRoomIsntKept() {
        let kept = layout(room: 400), bare = layout(room: 400, keepsOffer: false)
        XCTAssertEqual(bare.height, 128)
        XCTAssertEqual(bare.field, kept.field)
        XCTAssertEqual(bare.email, kept.email)
    }

    /// Email me grows with longer words, its glyph and words 24 in from
    /// each side, but leaves room for X and Discord.
    func testEmailMesWidth() {
        XCTAssertEqual(CloudWaitlistLayout.emailWidth(label: 60), 168)
        XCTAssertEqual(CloudWaitlistLayout.emailWidth(label: 130.2), 207)
        let long = CloudWaitlistLayout(width: width, room: 400, signature: signature, field: 58, status: 18, offer: 18,
                                       email: CloudWaitlistLayout.emailWidth(label: 300))
        XCTAssertEqual(long.email, CGRect(x: 0, y: 184, width: 250, height: 44))
        XCTAssertEqual(long.discord, CGRect(x: 310, y: 184, width: 44, height: 44))
    }

    /// A long sign-off is cut at the column's end.
    func testALongSignatureKeepsInTheColumn() {
        let parts = CloudWaitlistLayout(width: 200, signature: CGSize(width: 300, height: 20), field: 58, status: 18, offer: 36, email: 168)
        XCTAssertEqual(parts.signature, CGRect(x: 32, y: 2, width: 168, height: 20))
    }

    /// A glass button's glyph and words centred together; a round one's
    /// glyph alone in the middle.
    func testAGlassButtonsGlyphAndWords() {
        let email = CloudWaitlistLayout.button(CGRect(x: 0, y: 0, width: 168, height: 44), label: CGSize(width: 60, height: 20))
        XCTAssertEqual(email.glyph, CGRect(x: 40, y: 12, width: 20, height: 20))
        XCTAssertEqual(email.label, CGRect(x: 68, y: 12, width: 60, height: 20))
        let round = CloudWaitlistLayout.button(CGRect(x: 0, y: 0, width: 44, height: 44), label: .zero)
        XCTAssertEqual(round.glyph, CGRect(x: 12, y: 12, width: 20, height: 20))
    }

    /// "Secured" then the 22 check in its 26 room, 4 after the words.
    func testTheSecuredEnd() {
        let secured = CloudWaitlistLayout.secured(label: CGSize(width: 60, height: 20))
        XCTAssertEqual(secured.size, CGSize(width: 90, height: 26))
        XCTAssertEqual(secured.label, CGRect(x: 0, y: 3, width: 60, height: 20))
        XCTAssertEqual(secured.check, CGRect(x: 66, y: 2, width: 22, height: 22))
    }

    /// A letter: the art right under the bar without a screen before, the
    /// title 12 under it, the note 12 under that, the step's own part 8
    /// under the note (the sign-off's place) and down to 24 over the
    /// primary at the bottom.
    func testALettersPartStartsRightUnderTheNote() {
        let layout = CloudStageLayout(
            size: CGSize(width: 393, height: 852), safeArea: LayoutInsets(top: 103, left: 0, bottom: 34, right: 0),
            art: 96, title: .fixed(width: 345, height: 34), body: .fixed(width: 345, height: 120), content: .fixed(width: 345, height: 208),
            titleLine: 34, bodyLine: 24, header: .letter, keepsArt: true, actions: [.init(height: 50)]
        )
        XCTAssertEqual(layout.art, CGRect(x: 148.5, y: 111, width: 96, height: 96))
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 219, width: 345, height: 34))
        XCTAssertEqual(layout.body, CGRect(x: 24, y: 265, width: 345, height: 120))
        XCTAssertEqual(layout.content, CGRect(x: 24, y: 393, width: 345, height: 752 - 24 - 393))
        XCTAssertEqual(layout.actions, [CGRect(x: 24, y: 752, width: 345, height: 50)])
    }
}
