import Foundation
import XCTest
@testable import HappyLayout

final class AgentPairingLayoutTests: XCTestCase {
    private func input(width: CGFloat = 402, height: CGFloat = 874, answer: CGFloat = 100, status: [CGFloat] = [], marked: Bool = true) -> AgentPairingLayout.Input {
        AgentPairingLayout.Input(
            size: CGSize(width: width, height: height), safeArea: LayoutInsets(top: 116, bottom: 34),
            title: .fixed(width: 150, height: 20), question: .fixed(width: 300, height: 48), questionRoom: .fixed(width: 300, height: 48),
            emoji: .fixed(width: 160, height: 44), emojiRoom: .fixed(width: 40, height: 44),
            decline: .fixed(width: answer - 5, height: 22), accept: .fixed(width: answer, height: 22),
            status: status.map { .fixed(width: $0, height: 20) }, statusRoom: .fixed(width: 50, height: 20), statusMarked: marked)
    }

    func testQuestionOverEmojiThenEqualAnswersWithEmojiMatchOnTheRight() {
        let layout = AgentPairingLayout(input())
        // Over the emoji: 20 + 12 + 48 + 16 = 96; the emoji's 44 centred on 874 / 2.
        XCTAssertEqual(layout.title, CGRect(x: 24, y: 319, width: 354, height: 20))
        XCTAssertEqual(layout.question, CGRect(x: 24, y: 351, width: 354, height: 48))
        XCTAssertEqual(layout.emoji, CGRect(x: 24, y: 415, width: 354, height: 44))
        XCTAssertEqual(layout.emoji.midY, 874 / 2)
        XCTAssertTrue(layout.sideBySide)
        XCTAssertEqual(layout.decline, CGRect(x: 24, y: 491, width: 171, height: 50))
        XCTAssertEqual(layout.accept, CGRect(x: 207, y: 491, width: 171, height: 50))
        XCTAssertEqual(layout.decline.size, layout.accept.size)
        XCTAssertEqual(layout.single, CGRect(x: 24, y: 491, width: 354, height: 50))
        XCTAssertEqual(layout.contentSize, CGSize(width: 402, height: 874))
    }

    func testEmojiOnTwoLinesKeepTheirMiddle() {
        var wrapped = input()
        wrapped.emoji = .fixed(width: 300, height: 88)
        let layout = AgentPairingLayout(wrapped)
        XCTAssertEqual(layout.emoji.midY, 874 / 2)
        XCTAssertEqual(layout.question.maxY + 16, layout.emoji.minY)
        XCTAssertEqual(layout.accept.minY, layout.emoji.maxY + 32)
    }

    func testStatusSitsUnderTheAnswersWithItsMarkAndCentredAsABlock() {
        let layout = AgentPairingLayout(input(status: [160]))
        // The line is 20 + 8 + 160 = 188 wide, centred in 354.
        XCTAssertEqual(layout.status.map(\.mark), [CGRect(x: 107, y: 565, width: 20, height: 20)])
        XCTAssertEqual(layout.status.map(\.label), [CGRect(x: 135, y: 565, width: 160, height: 20)])
        XCTAssertEqual(layout.status[0].mark.minY - layout.accept.maxY, 24)
    }

    func testHintWithoutAMarkIsCentredAlone() {
        let layout = AgentPairingLayout(input(status: [200], marked: false))
        XCTAssertEqual(layout.status.map(\.label), [CGRect(x: 101, y: 565, width: 200, height: 20)])
    }

    func testConnectingStatusTakesTheQuestionsPlace() {
        var connecting = input(status: [180])
        connecting.asks = false
        let layout = AgentPairingLayout(connecting)
        XCTAssertEqual(layout.status.map(\.mark), [CGRect(x: 97, y: layout.question.minY, width: 20, height: 20)])
        XCTAssertEqual(layout.title, AgentPairingLayout(input()).title)
    }

    func testStatesKeepEveryPlace() {
        let connecting = AgentPairingLayout(input(status: [180]))
        let asking = AgentPairingLayout(input(status: [200], marked: false))
        let pairing = AgentPairingLayout(input(status: [60]))
        let ended = AgentPairingLayout(input())
        for layout in [asking, pairing, ended] {
            XCTAssertEqual(layout.title, connecting.title)
            XCTAssertEqual(layout.emoji, connecting.emoji)
            XCTAssertEqual(layout.accept, connecting.accept)
            XCTAssertEqual(layout.decline, connecting.decline)
            XCTAssertEqual(layout.question, connecting.question)
        }
    }

    func testAnswersStackAsEqualPillsWhenTheyDoNotFitSideBySide() {
        let layout = AgentPairingLayout(input(answer: 140))
        XCTAssertFalse(layout.sideBySide)
        XCTAssertEqual(layout.accept, CGRect(x: 24, y: layout.emoji.maxY + 32, width: 354, height: 50))
        XCTAssertEqual(layout.decline, CGRect(x: 24, y: layout.accept.maxY + 12, width: 354, height: 50))
    }

    func testEmojiGoUnderTheQuestionAndScrollWhenTheMiddleIsTooHigh() {
        let layout = AgentPairingLayout(input(height: 400))
        XCTAssertEqual(layout.title.minY, 116 + 24)
        XCTAssertEqual(layout.emoji.minY, 140 + 96)
        // 96 + 44 + 32 + 50 + 24 + 20 = 266 of block.
        XCTAssertEqual(layout.contentSize.height, 140 + 266 + 24 + 34)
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
