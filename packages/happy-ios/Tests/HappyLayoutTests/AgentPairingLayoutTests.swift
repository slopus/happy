import Foundation
import XCTest
@testable import HappyLayout

final class AgentPairingLayoutTests: XCTestCase {
    private let art = CGRect(x: 153, y: 162, width: 96, height: 96)

    private func input(width: CGFloat = 402, height: CGFloat = 874, answer: CGFloat = 100, question: CGFloat = 48, status: [CGFloat] = [],
                       marked: Bool = true, asks: Bool = true) -> AgentPairingLayout.Input {
        AgentPairingLayout.Input(
            size: CGSize(width: width, height: height), safeArea: LayoutInsets(top: 116, bottom: 34),
            name: .fixed(width: 150, height: 20), question: .fixed(width: 300, height: question), questionRoom: .fixed(width: 300, height: question),
            emoji: .fixed(width: 160, height: 44), emojiRoom: .fixed(width: 40, height: 44),
            decline: .fixed(width: answer - 5, height: 22), accept: .fixed(width: answer, height: 22),
            status: status.map { .fixed(width: $0, height: 20) }, statusRoom: .fixed(width: 50, height: 20), statusMarked: marked, asks: asks,
            hero: .init(art: art, titleTop: 282, title: .fixed(width: 260, height: 34)))
    }

    /// The TV and title where the screen before had them, the words, emoji
    /// and status at every step's gaps, and the equal answers on its bottom
    /// line, Emoji match on the right.
    func testAStatusStepOverTwoEqualAnswers() {
        let layout = AgentPairingLayout(input(status: [160]))
        XCTAssertEqual(layout.art, art)
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 282, width: 354, height: 34))
        XCTAssertEqual(layout.name, CGRect(x: 24, y: 328, width: 354, height: 20))
        XCTAssertEqual(layout.question, CGRect(x: 24, y: 352, width: 354, height: 48))
        XCTAssertEqual(layout.emoji, CGRect(x: 24, y: 432, width: 354, height: 44))
        // The line is 20 + 8 + 160 = 188 wide, centred in 354.
        XCTAssertEqual(layout.status.map(\.mark), [CGRect(x: 107, y: 484, width: 20, height: 20)])
        XCTAssertEqual(layout.status.map(\.label), [CGRect(x: 135, y: 484, width: 160, height: 20)])
        XCTAssertTrue(layout.sideBySide)
        XCTAssertEqual(layout.decline, CGRect(x: 24, y: 874 - 34 - 16 - 50, width: 171, height: 50))
        XCTAssertEqual(layout.accept, CGRect(x: 207, y: 874 - 34 - 16 - 50, width: 171, height: 50))
        XCTAssertEqual(layout.single, CGRect(x: 61, y: 874 - 34 - 16 - 50, width: 280, height: 50))
        XCTAssertEqual(layout.contentSize, CGSize(width: 402, height: 874))
    }

    /// Taller than the window it scrolls, the answers 24 under the status.
    func testLargeTextScrolls() {
        let layout = AgentPairingLayout(input(question: 500, status: [160]))
        XCTAssertEqual(layout.title.minY, 282)
        XCTAssertEqual(layout.accept.minY, layout.status[0].mark.maxY + 24)
        XCTAssertEqual(layout.contentSize.height, layout.accept.maxY + 50)
        XCTAssertGreaterThan(layout.contentSize.height, 874)
    }

    func testEmojiOnTwoLinesTakeTheirRoom() {
        var wrapped = input(status: [160])
        wrapped.emoji = .fixed(width: 300, height: 88)
        let layout = AgentPairingLayout(wrapped)
        XCTAssertEqual(layout.emoji.minY, layout.question.maxY + 32)
        XCTAssertEqual(layout.status[0].mark.minY, layout.emoji.maxY + 8)
        XCTAssertEqual(layout.accept, AgentPairingLayout(input()).accept)
    }

    func testHintWithoutAMarkIsCentredAlone() {
        let layout = AgentPairingLayout(input(status: [200], marked: false))
        XCTAssertEqual(layout.status.map(\.label), [CGRect(x: 101, y: 484, width: 200, height: 20)])
    }

    func testConnectingStatusTakesTheQuestionsPlace() {
        let layout = AgentPairingLayout(input(status: [180], asks: false))
        XCTAssertEqual(layout.status.map(\.mark), [CGRect(x: 97, y: layout.question.minY, width: 20, height: 20)])
        XCTAssertEqual(layout.name, AgentPairingLayout(input()).name)
    }

    func testStatesKeepEveryPlace() {
        let connecting = AgentPairingLayout(input(status: [180], asks: false))
        let asking = AgentPairingLayout(input(status: [200], marked: false))
        let pairing = AgentPairingLayout(input(status: [60]))
        let ended = AgentPairingLayout(input())
        for layout in [asking, pairing, ended] {
            XCTAssertEqual([layout.art, layout.title, layout.name, layout.question, layout.emoji, layout.accept, layout.decline, layout.single],
                           [connecting.art, connecting.title, connecting.name, connecting.question, connecting.emoji, connecting.accept, connecting.decline, connecting.single])
        }
    }

    func testAnswersStackAsEqualPillsWhenTheyDoNotFitSideBySide() {
        let layout = AgentPairingLayout(input(answer: 140))
        XCTAssertFalse(layout.sideBySide)
        XCTAssertEqual(layout.accept, CGRect(x: 61, y: 712, width: 280, height: 50))
        XCTAssertEqual(layout.decline, CGRect(x: 61, y: 774, width: 280, height: 50))
        XCTAssertEqual(layout.single, layout.decline)
    }

    func testSingleLogoAndMultipleAccountAvatar() {
        var input = HomeHeaderLayout.Input(width: 390, safeTop: 59, hairline: 0.5, title: Measurable { _ in CGSize(width: 90, height: 20) }, status: nil)
        XCTAssertEqual(HomeHeaderLayout(input).logo.size, CGSize(width: 19, height: 19))
        input.showsAccountAvatar = true
        let avatar = HomeHeaderLayout(input)
        XCTAssertEqual(avatar.logo, CGRect(x: 22, y: 69, width: 32, height: 32))
        XCTAssertEqual(avatar.logo.midX, avatar.logoControl.midX)
    }
}
