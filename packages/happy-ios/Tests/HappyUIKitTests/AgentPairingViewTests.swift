#if canImport(UIKit)
import CoreText
import HappyLayout
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

@MainActor
final class AgentPairingViewTests: XCTestCase {
    func testMeasuredPairingContentAtPhoneAndTabletWidths() {
        LegacyFonts.registerBundledFonts()
        for width: CGFloat in [320, 375, 402, 820] {
            let screen = AgentPairingView(frame: CGRect(x: 0, y: 0, width: width, height: 800))
            screen.show(.pairing(emoji: ["🌀", "👗", "⏳", "👟"]), name: "A computer with a long name that wraps")
            screen.layoutIfNeeded()
            let layout = screen.layout()
            for (actual, expected) in [(screen.titleLabel.frame, layout.title), (screen.heading.frame, layout.name), (screen.question.frame, layout.question), (screen.emoji.frame, layout.emoji),
                                       (screen.decline.frame, layout.decline), (screen.accept.frame, layout.accept)] {
                XCTAssertEqual(actual.minX, expected.minX, accuracy: 0.5)
                XCTAssertEqual(actual.minY, expected.minY, accuracy: 0.5)
                XCTAssertEqual(actual.width, expected.width, accuracy: 0.5)
                XCTAssertEqual(actual.height, expected.height, accuracy: 0.5)
            }
            XCTAssertLessThan(screen.question.frame.maxY, screen.emoji.frame.minY)
            XCTAssertEqual(layout.status.count, 1)
            // What it waits on is a step's status line: under the emoji, over the answers.
            XCTAssertGreaterThan(layout.status[0].mark.minY, layout.emoji.maxY)
            XCTAssertGreaterThanOrEqual(min(layout.accept.minY, layout.decline.minY), layout.status[0].label.maxY + 24 - 0.001)
        }
    }

    func testAnswersLookAlikeAndTheChosenOneIsOnlyOutlinedWhilePairing() {
        let screen = AgentPairingView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let emoji = ["🦊", "🌵", "🚲", "🍋"]
        screen.show(.connecting, name: "Mac")
        XCTAssertTrue(screen.accept.isHidden)
        screen.show(.asking(emoji: emoji), name: "Mac")
        XCTAssertEqual(screen.accept.accessibilityLabel, "Emoji match")
        XCTAssertTrue(screen.accept.isEnabled && screen.decline.isEnabled)
        XCTAssertEqual(screen.accept.glass, screen.decline.glass)
        XCTAssertEqual(screen.accept.size, screen.decline.size)
        XCTAssertFalse(screen.accept.isOutlined)
        screen.show(.pairing(emoji: emoji), name: "Mac")
        XCTAssertTrue(screen.accept.isOutlined)
        XCTAssertFalse(screen.accept.isEnabled || screen.decline.isEnabled)
        XCTAssertEqual(screen.accept.alpha, 0.55, accuracy: 0.001)
        XCTAssertEqual(screen.decline.alpha, 0.55, accuracy: 0.001)
        XCTAssertEqual(screen.accept.title, "Emoji match")
        // One line, with a spinner, until home takes the screen's place: no success state.
        let layout = screen.layout()
        XCTAssertEqual(layout.status.count, 1)
        let lines = screen.scrollView.subviews.compactMap { $0 as? StyledLabel }.filter { !$0.isHidden }.map(\.string)
        XCTAssertTrue(lines.contains("Waiting for your computer…"), "\(lines)")
        XCTAssertFalse(lines.contains { $0.hasPrefix("Paired") })
        XCTAssertEqual(screen.scrollView.subviews.compactMap { $0 as? UIActivityIndicatorView }.filter(\.isAnimating).count, 1)
        XCTAssertTrue(screen.scrollView.subviews.compactMap { $0 as? IconView }.allSatisfy(\.isHidden), "a checkmark says it is done")
        screen.show(.ended(PairingError.expired.localizedDescription), name: "Mac")
        XCTAssertTrue(screen.accept.isHidden)
        XCTAssertEqual(screen.decline.title, "Back")
        XCTAssertEqual(screen.emoji.string, "")
    }

    func testVerificationUsesEmojiFaceAndReadableSize() throws {
        let label = PairingEmojiLabel()
        label.string = "🐟  🚤  🐻  🍒"
        XCTAssertEqual(label.text, label.string)
        XCTAssertEqual(label.font.fontName, "AppleColorEmoji")
        XCTAssertEqual(label.font.pointSize, 36)
        try XCTSkipUnless(Self.drawsColorEmoji(label.string, in: label.font),
                          "iOS \(UIDevice.current.systemVersion) here has no Apple Color Emoji glyphs, so the emoji cannot be laid out")
        XCTAssertGreaterThan(label.sizeThatFits(CGSize(width: 320, height: 100)).height, 30)
        label.string = "🐟 🚤 🐻 🍒"
        // One line of the emoji face, whatever its line height.
        XCTAssertEqual(label.sizeThatFits(CGSize(width: 345, height: 100)).height, label.font.lineHeight, accuracy: 1)
    }

    /// Whether `font` has its own glyph for every emoji in `text`. A simulator runtime installed
    /// without its emoji font asset (seen with iOS 26.3) maps them all to one placeholder glyph,
    /// 101 points wide at 36 points, so four of them never fit on one line.
    private static func drawsColorEmoji(_ text: String, in font: UIFont) -> Bool {
        let emoji = text.split(separator: " ").map(String.init)
        var glyphs = Set<CGGlyph>()
        for character in emoji {
            var units = Array(character.utf16)
            var found = [CGGlyph](repeating: 0, count: units.count)
            guard CTFontGetGlyphsForCharacters(font as CTFont, &units, &found, units.count) else { return false }
            glyphs.insert(found[0])
        }
        return glyphs.count == emoji.count
    }
}
#endif