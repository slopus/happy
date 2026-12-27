import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for Happy Messaging: another person's message in the
/// chat's layout, a channel's bubbles as desktop sets them, the day and
/// unread pills, an unread badge on home's rows, and the channel screen's
/// composer over the keyboard.
final class MessagingLayoutTests: XCTestCase {
    private func fixed(_ width: CGFloat, _ height: CGFloat) -> Measurable { Measurable { _ in CGSize(width: width, height: height) } }

    /// Another person's message in a channel, the chat's bubble at the
    /// left as Telegram draws a group's: their face's lane (28 and 8) on
    /// every one, their name inside the first bubble of a run (8 under its
    /// top, 2 over the words), and their face beside the last, feet level.
    func testAnotherPersonsMessageHasTheirNameInTheBubbleAndTheirFaceAtItsFoot() {
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, author: .init(name: fixed(60, 18), showsFace: true))
        XCTAssertEqual(layout.bubble, CGRect(x: 52, y: 8, width: 84, height: 58))
        XCTAssertEqual(layout.name, CGRect(x: 64, y: 16, width: 60, height: 18))
        XCTAssertEqual(layout.text, CGRect(x: 64, y: 36, width: 40, height: 20))
        XCTAssertEqual(layout.face, CGRect(x: 16, y: 38, width: 28, height: 28))
        XCTAssertEqual(layout.face?.maxY, layout.bubble?.maxY)
        XCTAssertNil(layout.mediaBubble)
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 74))
    }

    /// A run's first and middle messages keep the lane with no face: the
    /// run lines up on one edge.
    func testAMessageBeforeTheRunsLastKeepsTheLaneWithoutTheFace() {
        let margins = MessageLayout.runMargins(continues: true, endsRun: false)
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, author: .init(name: nil), top: margins.top, bottom: margins.bottom)
        XCTAssertNil(layout.face)
        XCTAssertNil(layout.name)
        XCTAssertEqual(layout.bubble, CGRect(x: 52, y: 1, width: 64, height: 40))
        XCTAssertEqual(layout.size.height, 42)
    }

    /// Bubbles of one run are 2 apart and two runs 8, each row keeping
    /// half; a pill's 48 row and a message's half of 8 make 16 either side
    /// of the pill.
    func testARunsBubblesSitCloseAndRunsApart() {
        let first = MessageLayout.runMargins(continues: false, endsRun: false)
        let middle = MessageLayout.runMargins(continues: true, endsRun: false)
        let last = MessageLayout.runMargins(continues: true, endsRun: true)
        let alone = MessageLayout.runMargins(continues: false, endsRun: true)
        XCTAssertEqual(first.bottom + middle.top, 2)
        XCTAssertEqual(middle.bottom + last.top, 2)
        XCTAssertEqual(last.bottom + alone.top, 8)
        XCTAssertEqual(alone.bottom + first.top, 8)
        let pill = SeparatorPillLayout(width: 390, label: CGSize(width: 90, height: 14))
        XCTAssertEqual(pill.pill.minY + alone.top, 16)
        XCTAssertEqual(pill.size.height - pill.pill.maxY + last.bottom, 16)
    }

    /// A channel's bubble as desktop sets it: 5 over and under the words
    /// and 11 beside them, 48 in from the side where faces show (the face
    /// 28, 12 in, and 8 after it), the name 6 under the top.
    func testAChannelsBubbleIsDesktops() {
        let alone = MessageLayout.runMargins(continues: false, endsRun: true)
        let layout = MessageLayout.user(width: 390, text: fixed(40, 24), showsStatus: false, author: .init(name: fixed(60, 18), showsFace: true),
                                        bubbles: .messaging(faces: true), top: alone.top, bottom: alone.bottom)
        // The name 6 under the top, the words' line 2/3 under it, and 22/3
        // under the words: their baseline 12 over the foot.
        let height: CGFloat = 6 + 18 + 2.0 / 3 + 24 + 22.0 / 3
        XCTAssertEqual(layout.bubble, CGRect(x: 48, y: 4, width: 83, height: height))
        XCTAssertEqual(layout.name, CGRect(x: 59, y: 10, width: 60, height: 18))
        XCTAssertEqual(layout.text, CGRect(x: 59, y: 4 + 6 + 18 + 2.0 / 3, width: 41, height: 24))
        XCTAssertEqual(layout.face, CGRect(x: 12, y: 4 + height - 28, width: 28, height: 28))
        XCTAssertEqual(layout.size.height, 4 + height + 4)
        // A one-line message with no name is 35 tall, a point wider than its words.
        let plain = MessageLayout.user(width: 390, text: fixed(40, 24), showsStatus: false, author: .init(name: nil), bubbles: .messaging(faces: true), top: 0, bottom: 0)
        XCTAssertEqual(plain.bubble, CGRect(x: 48, y: 0, width: 63, height: 35))
        XCTAssertEqual(plain.text?.minY ?? 0, 11.0 / 3, accuracy: 0.001)
        // The reader's own ends 12 from the other side, as the face is 12 in.
        let own = MessageLayout.user(width: 390, text: fixed(40, 24), showsStatus: false, bubbles: .messaging(faces: true), top: 0, bottom: 0)
        XCTAssertEqual(own.bubble, CGRect(x: 315, y: 0, width: 63, height: 35))
        XCTAssertEqual(own.bubble?.maxX, 390 - 12)
        // Anybody's stops 36 short of the side across from its own, at most 480 wide.
        let wide = Measurable { width in CGSize(width: width, height: 48) }
        XCTAssertEqual(MessageLayout.user(width: 390, text: wide, showsStatus: false, bubbles: .messaging(faces: true), top: 0).bubble?.width, 342)
        XCTAssertEqual(MessageLayout.user(width: 390, text: wide, showsStatus: false, bubbles: .messaging(faces: false), top: 0).bubble?.width, 342)
        XCTAssertEqual(MessageLayout.user(width: 390, text: wide, showsStatus: false, author: .init(name: nil), bubbles: .messaging(faces: true), top: 0).bubble?.width, 306)
        XCTAssertEqual(MessageLayout.user(width: 390, text: wide, showsStatus: false, author: .init(name: nil, lane: 0), bubbles: .messaging(faces: false), top: 0).bubble, CGRect(x: 12, y: 0, width: 342, height: 59))
        XCTAssertEqual(MessageLayout.user(width: 1024, text: wide, showsStatus: false, bubbles: .messaging(faces: true), top: 0).bubble?.width, 480)
    }

    /// The reader's own bubbles all end on one line, 12 from the column's
    /// end, whatever they hold: a word, a long wrapped message, a time on
    /// its own line, a photo, a file; each only as wide as what it holds.
    func testTheReadersOwnBubblesShareOneTrailingEdge() {
        let status = MessageStatusLayout(time: CGSize(width: 50, height: 13))
        let wrapped = Measurable { width in CGSize(width: min(width, 300), height: 72) }
        let bubbles = MessageLayout.Bubbles.messaging(faces: true)
        let word = MessageLayout.user(width: 390, text: fixed(20, 24), showsStatus: false, delivery: status, trailing: fixed(20, 24), bubbles: bubbles)
        let long = MessageLayout.user(width: 390, text: wrapped, showsStatus: false, delivery: status, trailing: fixed(290, 24), bubbles: bubbles)
        let photo = MessageLayout.user(width: 390, text: nil, pictures: [MediaFlow.Image(width: 1600, height: 1000, scale: nil)], showsStatus: false, delivery: status, bubbles: bubbles)
        let file = MessageLayout.user(width: 390, text: nil, cards: 1, showsStatus: false, bubbles: bubbles)
        for edge in [word.bubble?.maxX, long.bubble?.maxX, photo.pictures.last?.maxX, file.cards.last?.maxX] { XCTAssertEqual(edge, 378) }
        // The word, 12 and the time, a point over; the time's box's foot 32/3
        // over the bubble's (its baseline on the words', 12 up), a point into the padding.
        XCTAssertEqual(word.bubble?.width, 22 + 20 + 7 + status.size.width + 1)
        XCTAssertEqual(word.delivery.map { word.bubble!.maxY - $0.maxY } ?? 0, 32.0 / 3, accuracy: 0.001)
        XCTAssertEqual(word.delivery.map { word.bubble!.maxX - $0.maxX }, 10)
        // The time didn't fit after the last line, so it has its own under
        // it; the bubble hugs the widest line, a point over.
        XCTAssertEqual(long.bubble?.height ?? 0, 11.0 / 3 + 72 + 13 + 32.0 / 3, accuracy: 0.001)
        XCTAssertEqual(long.bubble?.width, 300 + 1 + 22)
        XCTAssertEqual(long.text?.width, 301)
        XCTAssertEqual(long.delivery.map { long.bubble!.maxY - $0.maxY } ?? 0, 32.0 / 3, accuracy: 0.001)
        // A last line the time just doesn't fit after keeps its words where they were.
        let near = MessageLayout.user(width: 390, text: wrapped, showsStatus: false, delivery: status, trailing: fixed(320 - 7 - status.size.width + 1, 24), bubbles: bubbles)
        XCTAssertEqual(near.text?.height, 72)
        XCTAssertEqual(near.bubble?.height ?? 0, 11.0 / 3 + 72 + 13 + 32.0 / 3, accuracy: 0.001)
        let dm = MessageLayout.user(width: 390, text: fixed(20, 24), showsStatus: false, bubbles: .messaging(faces: false))
        XCTAssertEqual(dm.bubble?.maxX, 378)
    }

    /// In a DM with one other person their side is 12 in, with no face.
    func testADirectMessagesBubblesAreTwelveIn() {
        let theirs = MessageLayout.user(width: 390, text: fixed(40, 24), showsStatus: false, author: .init(name: nil, lane: 0), bubbles: .messaging(faces: false), top: 0)
        XCTAssertEqual(theirs.bubble?.minX, 12)
        XCTAssertNil(theirs.face)
        let own = MessageLayout.user(width: 390, text: fixed(40, 24), showsStatus: false, bubbles: .messaging(faces: false), top: 0)
        XCTAssertEqual(own.bubble?.maxX, 378)
    }

    /// Their photo sent alone in a channel: the name's bar over it, the
    /// two one bubble, the face beside its foot.
    func testAChannelsPhotoIsUnderTheNamesBar() {
        let layout = MessageLayout.user(width: 390, text: nil, pictures: [MediaFlow.Image(width: 4000, height: 2000, scale: nil)], showsStatus: false,
                                        author: .init(name: fixed(60, 18), showsFace: true), bubbles: .messaging(faces: true), top: 4, bottom: 4)
        XCTAssertEqual(layout.mediaBubble, CGRect(x: 48, y: 4, width: 306, height: 183))
        XCTAssertEqual(layout.name, CGRect(x: 59, y: 10, width: 60, height: 18))
        XCTAssertEqual(layout.pictures, [CGRect(x: 48, y: 34, width: 306, height: 153)])
        XCTAssertEqual(layout.face, CGRect(x: 12, y: 159, width: 28, height: 28))
        XCTAssertEqual(layout.size.height, 191)
    }

    /// Desktop's corners: 16, but those facing a bubble of the same run on
    /// the author's side are 6.
    func testARunsCornersTightenOnTheAuthorsSide() {
        typealias C = MessageLayout.Corners
        XCTAssertEqual(C.run(own: false, opens: true, closes: true), C(16))
        XCTAssertEqual(C.run(own: true, opens: true, closes: true), C(16))
        XCTAssertEqual(C.run(own: false, opens: true, closes: false), C(topLeft: 16, topRight: 16, bottomLeft: 6, bottomRight: 16))
        XCTAssertEqual(C.run(own: false, opens: false, closes: false), C(topLeft: 6, topRight: 16, bottomLeft: 6, bottomRight: 16))
        XCTAssertEqual(C.run(own: false, opens: false, closes: true), C(topLeft: 6, topRight: 16, bottomLeft: 16, bottomRight: 16))
        XCTAssertEqual(C.run(own: true, opens: true, closes: false), C(topLeft: 16, topRight: 16, bottomLeft: 16, bottomRight: 6))
        XCTAssertEqual(C.run(own: true, opens: false, closes: true), C(topLeft: 16, topRight: 6, bottomLeft: 16, bottomRight: 16))
        XCTAssertEqual(C(16).squareTop, C(topLeft: 0, topRight: 0, bottomLeft: 16, bottomRight: 16))
        XCTAssertEqual(C(16).squareBottom, C(topLeft: 16, topRight: 16, bottomLeft: 0, bottomRight: 0))
    }

    /// The bubble leaves 16 at the far side, as the person's own does.
    func testTheirBubbleReachesAsFarAsTheirLaneAllows() {
        let wide = Measurable { width in CGSize(width: width, height: 40) }
        let layout = MessageLayout.user(width: 390, text: wide, showsStatus: false, author: .init(name: nil), top: 0)
        XCTAssertEqual(layout.bubble, CGRect(x: 52, y: 0, width: 322, height: 60))
        XCTAssertEqual(layout.bubble?.maxX, 390 - 16)
    }

    /// In a DM with one other person there is no name, no face and no
    /// lane: their bubble starts at the column's edge.
    func testADirectMessageHasNoLane() {
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, author: .init(name: nil, lane: 0, showsFace: false))
        XCTAssertEqual(layout.bubble, CGRect(x: 16, y: 8, width: 64, height: 40))
        XCTAssertNil(layout.face)
        XCTAssertNil(layout.name)
        let wide = MessageLayout.user(width: 390, text: Measurable { width in CGSize(width: width, height: 20) }, showsStatus: false, author: .init(name: nil, lane: 0))
        XCTAssertEqual(wide.bubble?.maxX, 390 - 16)
    }

    /// Pictures sent alone at a run's start: their name in a bar over the
    /// picture, the two one bubble, the picture filling it under the bar.
    func testTheirPicturesSentAloneAreUnderTheirNamesBar() {
        let picture = MessageLayout.user(width: 390, text: nil, pictures: [MediaFlow.Image(width: 4000, height: 2000, scale: nil)], showsStatus: false,
                                         author: .init(name: fixed(60, 18), showsFace: true))
        XCTAssertNil(picture.bubble)
        XCTAssertEqual(picture.mediaBubble, CGRect(x: 52, y: 8, width: 322, height: 193))
        XCTAssertEqual(picture.name, CGRect(x: 64, y: 16, width: 60, height: 18))
        XCTAssertEqual(picture.pictures, [CGRect(x: 52, y: 40, width: 322, height: 161)])
        XCTAssertEqual(picture.face, CGRect(x: 16, y: 173, width: 28, height: 28))
        XCTAssertEqual(picture.size.height, 209)
        // The name is cut to the picture it heads.
        let narrow = MessageLayout.user(width: 390, text: nil, pictures: [MediaFlow.Image(width: 400, height: 2000, scale: nil)], showsStatus: false,
                                        author: .init(name: Measurable { width in CGSize(width: min(width, 300), height: 18) }))
        XCTAssertEqual(narrow.pictures, [CGRect(x: 52, y: 40, width: 160, height: 360)])
        XCTAssertEqual(narrow.name, CGRect(x: 64, y: 16, width: 136, height: 18))
        XCTAssertEqual(narrow.mediaBubble, CGRect(x: 52, y: 8, width: 160, height: 392))
    }

    /// Going on from a run, their pictures and files are their own shape,
    /// against the left; a file sent alone at a run's start is under the bar.
    func testTheirPicturesAndFilesHugTheLeft() {
        let picture = MessageLayout.user(width: 390, text: nil, pictures: [MediaFlow.Image(width: 4000, height: 2000, scale: nil)], showsStatus: false,
                                         author: .init(name: nil), top: 3, bottom: 0)
        XCTAssertNil(picture.mediaBubble)
        XCTAssertEqual(picture.pictures, [CGRect(x: 52, y: 3, width: 322, height: 161)])
        let card = MessageLayout.user(width: 390, text: nil, cards: 1, showsStatus: false, author: .init(name: nil), top: 0)
        XCTAssertEqual(card.cards, [CGRect(x: 52, y: 0, width: 322, height: 64)])
        XCTAssertEqual(card.size.height, 72)
        let named = MessageLayout.user(width: 390, text: nil, cards: 2, showsStatus: false, author: .init(name: fixed(60, 18)))
        XCTAssertEqual(named.mediaBubble, CGRect(x: 52, y: 8, width: 322, height: 96))
        XCTAssertEqual(named.cards, [CGRect(x: 52, y: 40, width: 322, height: 64), CGRect(x: 52, y: 112, width: 322, height: 64)])
    }

    /// With words, the name is in the words' bubble and the pictures
    /// under it have no bar.
    func testWordsAndPicturesKeepTheNameInTheWordsBubble() {
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), pictures: [MediaFlow.Image(width: 4000, height: 2000, scale: nil)], showsStatus: false,
                                        author: .init(name: fixed(60, 18), showsFace: true))
        XCTAssertEqual(layout.bubble, CGRect(x: 52, y: 8, width: 84, height: 58))
        XCTAssertNil(layout.mediaBubble)
        XCTAssertEqual(layout.pictures, [CGRect(x: 52, y: 74, width: 322, height: 161)])
        XCTAssertEqual(layout.face, CGRect(x: 16, y: 207, width: 28, height: 28))
    }

    /// Their time sits in the bubble without a mark's slot, at the
    /// bubble's far edge even where their name makes the bubble wider.
    func testTheirTimeHasNoRoomForAMark() {
        let status = MessageStatusLayout(time: CGSize(width: 30, height: 12), marks: false)
        XCTAssertEqual(status.size, CGSize(width: 35, height: 12))
        XCTAssertEqual(status.time, CGRect(x: 5, y: 1, width: 30, height: 12))
        XCTAssertEqual(status.mark.width, 0)
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, delivery: status, trailing: fixed(40, 20),
                                        author: .init(name: nil), top: 0)
        XCTAssertEqual(layout.bubble, CGRect(x: 52, y: 0, width: 99, height: 40))
        XCTAssertEqual(layout.delivery, CGRect(x: 104, y: 18, width: 35, height: 12))
        let named = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false, delivery: status, trailing: fixed(40, 20),
                                       author: .init(name: fixed(100, 18)), top: 0)
        XCTAssertEqual(named.bubble, CGRect(x: 52, y: 0, width: 124, height: 58))
        XCTAssertEqual(named.delivery, CGRect(x: 129, y: 36, width: 35, height: 12))
        XCTAssertEqual(named.delivery?.maxX, 176 - 12)
    }

    /// The person's own message is the agent chat's, untouched by this.
    func testThePersonsOwnMessageIsTheChatsBubble() {
        let layout = MessageLayout.user(width: 390, text: fixed(40, 20), showsStatus: false)
        XCTAssertEqual(layout.bubble, CGRect(x: 310, y: 8, width: 64, height: 40))
        XCTAssertEqual(layout.size.height, 56)
        XCTAssertNil(layout.face)
        XCTAssertNil(layout.name)
        XCTAssertNil(layout.mediaBubble)
    }

    /// A person's name has one of seven colours, each with a light and a dark shade.
    func testAPersonsNameHasSevenColours() {
        XCTAssertEqual(Palette.personNames.count, 7)
        XCTAssertEqual(Palette.personNames.first, ColorToken("#B93A32", "#FF8A80", over: .incomingBubble))
        XCTAssertEqual(Palette.personNames.last, ColorToken("#B03C78", "#FF8FCB", over: .incomingBubble))
        XCTAssertEqual(Palette.ownBubble, ColorToken("#006ee6", role: .userMessageBackground))
        XCTAssertEqual(Palette.otherBubble, ColorToken("#ffffff", "#2c2c2e", role: .incomingMessageBackground))
        XCTAssertEqual(Palette.channelGround, ColorToken("#eef0f3", "#181818", role: .channelBackground))
        XCTAssertEqual(Palette.channelDoodle, ColorToken("#dce0e8", "#272727"))
        XCTAssertEqual(Palette.channelTile, 320)
        XCTAssertEqual(Palette.personName(hue: 0), Palette.personNames[0])
        XCTAssertEqual(Palette.personName(hue: 8), Palette.personNames[1])
        XCTAssertEqual(ChatTextStyles.personName.size, 13)
        XCTAssertEqual(ChatTextStyles.personName.lineHeight, 18)
    }

    /// A day's or Unread's pill: 24 tall in the middle of a 48 row, its
    /// words 10 from its ends; held at the top, pushed up by the next.
    func testASeparatorIsAPillInTheMiddle() {
        let layout = SeparatorPillLayout(width: 390, label: CGSize(width: 90, height: 14))
        XCTAssertEqual(layout.size, CGSize(width: 390, height: 48))
        XCTAssertEqual(layout.pill, CGRect(x: 140, y: 12, width: 110, height: 24))
        XCTAssertEqual(layout.label, CGRect(x: 150, y: 17, width: 90, height: 14))
        XCTAssertEqual(SeparatorPillLayout.stickyY(rest: 111, next: nil), 111)
        XCTAssertEqual(SeparatorPillLayout.stickyY(rest: 111, next: 200), 111)
        XCTAssertEqual(SeparatorPillLayout.stickyY(rest: 111, next: 130), 98)
        XCTAssertEqual(Palette.unreadText, ColorToken("#006ee6", "#6cb4ff", role: .textLink))
    }

    /// A service line's words centred in the column, 24 in from its sides
    /// at most, 8 over and under them.
    func testAServiceLineIsCentredWordsWithoutABubble() {
        XCTAssertEqual(ServiceLineLayout.textWidth(width: 390), 342)
        XCTAssertEqual(ServiceLineLayout.textWidth(width: 1000, maxWidth: 700), 652)
        let short = ServiceLineLayout(width: 390, label: CGSize(width: 150.4, height: 18))
        XCTAssertEqual(short.size, CGSize(width: 390, height: 34))
        XCTAssertEqual(short.label, CGRect(x: 119, y: 8, width: 151, height: 18))
        let wrapped = ServiceLineLayout(width: 390, label: CGSize(width: 342, height: 36))
        XCTAssertEqual(wrapped.size, CGSize(width: 390, height: 52))
        XCTAssertEqual(wrapped.label, CGRect(x: 24, y: 8, width: 342, height: 36))
        let wide = ServiceLineLayout(width: 1000, maxWidth: 700, label: CGSize(width: 100, height: 18))
        XCTAssertEqual(wide.label, CGRect(x: 450, y: 8, width: 100, height: 18))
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

    // MARK: Media boxes from metadata

    /// A message's picture the server never sized is a 4:3 box at the
    /// cap, so the picture that loads into it never moves it.
    func testAnUnsizedPictureIsAFixedFourByThreeAtTheCap() {
        let plan = MediaFlow.plan([MediaFlow.Image()], columns: 0, limits: MediaFlow.message)
        guard case .cells(_, let maxHeight, let tiles) = plan.rows.first else { return XCTFail("one row of cells") }
        XCTAssertEqual(tiles.first?.ratio ?? 0, 4 / 3, accuracy: 0.0001)
        XCTAssertEqual(tiles.first?.maxWidth ?? 0, maxHeight * 4 / 3, accuracy: 0.0001)
    }

    /// A send's own picture, measured on the phone, and the server's copy
    /// of it, which also carries a thumbhash, plan the same boxes.
    func testASendAndTheServersCopyPlanTheSameBoxes() {
        let sizes: [(CGFloat, CGFloat)] = [(900, 1200), (1600, 900), (1080, 1920), (1200, 1200)]
        for count in 1...3 {
            let sent = sizes.prefix(count).map { MediaFlow.Image(width: $0.0, height: $0.1) }
            let stored = sizes.prefix(count).map { MediaFlow.Image(width: $0.0, height: $0.1, hashedRatio: 0.9) }
            XCTAssertEqual(MediaFlow.plan(sent, columns: 0, limits: MediaFlow.message), MediaFlow.plan(stored, columns: 0, limits: MediaFlow.message))
        }
    }
}
