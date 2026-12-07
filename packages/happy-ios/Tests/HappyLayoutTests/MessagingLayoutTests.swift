import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for Happy Messaging: another person's message in the
/// chat's layout, the "New messages" divider, an unread badge on home's
/// rows, and the channel screen's composer over the keyboard.
final class MessagingLayoutTests: XCTestCase {
    private func fixed(_ width: CGFloat, _ height: CGFloat) -> Measurable { Measurable { _ in CGSize(width: width, height: height) } }

    /// Another person's message in a channel, the chat's bubble at the
    /// left: their face's lane (32 and 8) on every one, the face and the
    /// name over the bubble on the first of a run.
    func testAnotherPersonsFirstMessageHasTheirFaceAndNameAtTheLeft() {
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, author: .init(name: fixed(60, 18)))
        XCTAssertEqual(layout.face, CGRect(x: 16, y: 8, width: 32, height: 32))
        XCTAssertEqual(layout.name, CGRect(x: 68, y: 8, width: 60, height: 18))
        XCTAssertEqual(layout.bubble, CGRect(x: 56, y: 28, width: 64, height: 40))
        XCTAssertEqual(layout.text, CGRect(x: 68, y: 38, width: 40, height: 20))
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 76))
    }

    func testAMessageGoingOnFromTheirsKeepsTheLaneWithoutTheFace() {
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, author: .init(name: nil), top: MessageLayout.Metrics.continuedTop)
        XCTAssertNil(layout.face)
        XCTAssertNil(layout.name)
        XCTAssertEqual(layout.bubble, CGRect(x: 56, y: 0, width: 64, height: 40))
        XCTAssertEqual(layout.size.height, 48)
    }

    /// The bubble leaves Telegram's 36 at the far side, as the person's own does.
    func testTheirBubbleReachesAsFarAsTheirLaneAllows() {
        let wide = Measurable { width in CGSize(width: width, height: 40) }
        let layout = MessageLayout.user(width: 390, text: wide, showsStatus: false, author: .init(name: nil), top: 0)
        XCTAssertEqual(layout.bubble, CGRect(x: 56, y: 0, width: 298, height: 60))
        XCTAssertEqual(layout.bubble?.maxX, 390 - 36)
    }

    func testTheirPicturesAndFilesHugTheLeft() {
        let picture = MessageLayout.user(width: 390, text: nil, pictures: [MediaFlow.Image(width: 4000, height: 2000, scale: nil)], showsStatus: false,
                                         author: .init(name: fixed(60, 18)))
        XCTAssertEqual(picture.name, CGRect(x: 68, y: 8, width: 60, height: 18))
        XCTAssertEqual(picture.pictures, [CGRect(x: 56, y: 28, width: 298, height: 149)])
        let card = MessageLayout.user(width: 390, text: nil, cards: 1, showsStatus: false, author: .init(name: nil), top: 0)
        XCTAssertEqual(card.cards, [CGRect(x: 56, y: 0, width: 298, height: 64)])
        XCTAssertEqual(card.size.height, 72)
    }

    /// A short message is never shorter than the face beside it.
    func testAFaceKeepsAShortMessageOpen() {
        let layout = MessageLayout.user(width: 390, text: nil, cards: 0, showsStatus: false, author: .init(name: fixed(60, 10)))
        XCTAssertEqual(layout.face?.maxY, 40)
        XCTAssertEqual(layout.size.height, 48)
    }

    /// Their time sits in the bubble without a mark's slot.
    func testTheirTimeHasNoRoomForAMark() {
        let status = MessageStatusLayout(time: CGSize(width: 30, height: 12), marks: false)
        XCTAssertEqual(status.size, CGSize(width: 35, height: 12))
        XCTAssertEqual(status.time, CGRect(x: 5, y: 1, width: 30, height: 12))
        XCTAssertEqual(status.mark.width, 0)
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, delivery: status, trailing: fixed(40, 20),
                                        author: .init(name: nil), top: 0)
        XCTAssertEqual(layout.bubble, CGRect(x: 56, y: 0, width: 99, height: 40))
        XCTAssertEqual(layout.delivery, CGRect(x: 108, y: 19, width: 35, height: 12))
    }

    /// The person's own message is the agent chat's, untouched by this.
    func testThePersonsOwnMessageIsTheChatsBubble() {
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false)
        XCTAssertEqual(layout.bubble, CGRect(x: 310, y: 8, width: 64, height: 40))
        XCTAssertNil(layout.face)
        XCTAssertNil(layout.name)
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

    func testTheFullScreenViewerCentresItsLoadingAndErrorMessages() {
        let viewer = MessagePhotoViewerLayout(viewport: CGSize(width: 390, height: 750), spinner: CGSize(width: 40, height: 40), label: CGSize(width: 200, height: 22))
        XCTAssertEqual(viewer.image, CGRect(x: 0, y: 0, width: 390, height: 750))
        XCTAssertEqual(viewer.spinner, CGRect(x: 175, y: 355, width: 40, height: 40))
        XCTAssertEqual(viewer.failure, CGRect(x: 95, y: 364, width: 200, height: 22))
    }
}
