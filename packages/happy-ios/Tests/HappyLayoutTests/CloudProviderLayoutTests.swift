import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

final class CloudProviderLayoutTests: XCTestCase {
    /// The "G" parses into its four colours and fills the 48 square.
    func testTheMarkIsGooglesFourColours() {
        let layers = GoogleMark.graphic.layers
        XCTAssertEqual(layers.map(\.color), [Palette.googleRed, Palette.googleBlue, Palette.googleYellow, Palette.googleGreen])
        for layer in layers { XCTAssertFalse(layer.path.elements.isEmpty) }
        let bounds = layers.map(\.path.controlBounds).reduce(CGRect.null) { $0.union($1) }
        XCTAssertTrue(GoogleMark.viewBox.contains(bounds))
        XCTAssertEqual([bounds.minX, bounds.minY, bounds.maxY], [0, 0, 48])
        XCTAssertEqual(bounds.maxX, 46.98, accuracy: 0.001)
        XCTAssertEqual(Palette.googleBlue.light, RGBA(hex: "#4285F4"))
        XCTAssertEqual(CloudSignInProvider.google.mark, CloudProviderMark(graphic: GoogleMark.graphic), "Google's, unaltered")
    }

    /// GitHub's and the envelope parse, in the words' colour, in their 24
    /// square; only the envelope is outlined. Apple's has none drawn here:
    /// its logo is Apple's own.
    func testTheOtherMarksAreTheWordsColour() throws {
        XCTAssertNil(CloudSignInProvider.apple.mark)
        for provider in [CloudSignInProvider.github, .email] {
            let mark = try XCTUnwrap(provider.mark)
            XCTAssertEqual(mark.graphic.viewBox, CGRect(x: 0, y: 0, width: 24, height: 24))
            XCTAssertFalse(mark.graphic.layers.isEmpty)
            for layer in mark.graphic.layers {
                XCTAssertEqual(layer.color, Palette.startText)
                XCTAssertFalse(layer.path.elements.isEmpty, "\(provider)")
                XCTAssertTrue(mark.graphic.viewBox.contains(layer.path.controlBounds), "\(provider)")
            }
            XCTAssertEqual(mark.stroke, provider == .email ? 2 : nil)
        }
        XCTAssertEqual(try VectorPath(svg: CloudProviderMark.githubPath), CloudSignInProvider.github.mark?.graphic.layers.first?.path)
        XCTAssertEqual(CloudSignInProvider.email.mark?.graphic.layers.map(\.path.controlBounds), [CGRect(x: 2.5, y: 4.5, width: 19, height: 15),
                                                                                               CGRect(x: 3.5, y: 7, width: 17, height: 6.5)])
    }

    /// GitHub's shrinks to 0.96 about the square's centre, as the page has it.
    func testTheMarksAreEvenedOut() {
        let square = CGRect(x: 38, y: 15, width: 20, height: 20)
        let github = CloudProviderMark.github.rect(in: square)
        XCTAssertEqual(github.width, 19.2, accuracy: 0.0001)
        XCTAssertEqual(github.midY, 25, accuracy: 0.0001)
        XCTAssertEqual(CloudProviderMark.google.rect(in: square), square)
        XCTAssertEqual(CloudProviderMark.email.rect(in: square), square)
    }

    func testTheirColoursParse() {
        let magenta = RGBA(red: 1, green: 0, blue: 1, alpha: 0.999)
        for token in Palette.cloud {
            XCTAssertNotEqual(token.light, magenta)
            XCTAssertNotEqual(token.dark, magenta)
        }
        XCTAssertEqual(Palette.cloudPill.light.alpha, 0.8, accuracy: 0.001)
        XCTAssertEqual(Palette.cloudPill.dark.alpha, 0.82, accuracy: 0.002)
    }

    /// A button of the welcome's 280: the mark 38 in (half of it less
    /// 102), the words 12 after it, as on the page.
    func testTheMarkStartsLeftOfTheMiddle() {
        let layout = CloudProviderButtonLayout(size: CGSize(width: 280, height: 50), label: CGSize(width: 180, height: 22))
        XCTAssertEqual(layout.mark, CGRect(x: 38, y: 15, width: 20, height: 20))
        XCTAssertEqual(layout.label, CGRect(x: 70, y: 14, width: 180, height: 22))
    }

    /// Words of any length start at the same place in buttons of one
    /// width: the marks are one column.
    func testMarksOfOneWidthLineUp() {
        let size = CGSize(width: 300, height: 50)
        let layouts = [150, 160, 178.4, 140].map { CloudProviderButtonLayout(size: size, label: CGSize(width: $0, height: 22)) }
        XCTAssertEqual(layouts.map(\.mark), Array(repeating: CGRect(x: 48, y: 15, width: 20, height: 20), count: 4))
        XCTAssertEqual(Set(layouts.map(\.label.minX)), [80])
    }

    /// The narrowest holds the mark and the words at either rule: 16 in, or
    /// half the width less 102.
    func testItsNarrowestHoldsTheMarkAndTheWords() {
        XCTAssertEqual(CloudProviderButtonLayout.width(label: CGSize(width: 140, height: 22)), 16 + 20 + 12 + 140 + 16)
        let wide = CloudProviderButtonLayout.width(label: CGSize(width: 179.4, height: 22))
        XCTAssertEqual(wide, 2 * (20 + 12 + 180 + 16 - 102))
        let layout = CloudProviderButtonLayout(size: CGSize(width: wide, height: 50), label: CGSize(width: 179.4, height: 22))
        XCTAssertEqual(layout.label.width, 180)
        XCTAssertEqual(layout.label.maxX + 16, wide)
    }

    /// Apple's keeps 8% of the width clear after its words: the narrowest
    /// grows to make room, and the mark still follows the column's rule.
    func testApplesKeepsItsEndMargin() {
        let label = CGSize(width: 190, height: 28)
        let width = CloudProviderButtonLayout.width(label: label, endMargin: 0.08)
        XCTAssertEqual(width, ceil((20 + 12 + 190 - 102) / 0.42))
        let layout = CloudProviderButtonLayout(size: CGSize(width: width, height: 50), label: label, endMargin: 0.08)
        XCTAssertEqual(layout.mark.minX, (width / 2 - 102).rounded())
        XCTAssertEqual(layout.label.width, 190)
        XCTAssertGreaterThanOrEqual(width - layout.label.maxX, width * 0.08)
        XCTAssertEqual(CloudProviderButtonLayout.width(label: label), 2 * (20 + 12 + 190 + 16 - 102), "the others' rule alone is narrower")
    }

    /// Apple's logo file is as tall as the button, in its own proportions
    /// (31 by 44), centred on the mark's square: the logo stands in the
    /// marks' column and its padding ends before the words.
    func testApplesLogoFileIsAsTallAsTheButtonOnTheMarksColumn() {
        for width: CGFloat in [280, 200] {
            let layout = CloudProviderButtonLayout(size: CGSize(width: width, height: 50), label: CGSize(width: 150, height: 22), endMargin: 0.08)
            XCTAssertEqual(layout.logo.height, 50)
            XCTAssertEqual(layout.logo.minY, 0)
            XCTAssertEqual(layout.logo.width, 31 * 50 / 44, accuracy: 0.0001)
            XCTAssertEqual(layout.logo.midX, layout.mark.midX, accuracy: 0.0001)
            XCTAssertGreaterThanOrEqual(layout.logo.minX, 0, "uncropped at \(width)")
            XCTAssertLessThanOrEqual(layout.logo.maxX, layout.label.minX, "clear of the words at \(width)")
        }
        XCTAssertEqual(CloudProviderButtonLayout(size: CGSize(width: 280, height: 50), label: CGSize(width: 150, height: 22)).logo.minX,
                       48 - 31 * 50 / 44 / 2, accuracy: 0.0001)
    }

    /// Too narrow: the padding holds and the words are cut.
    func testANarrowButtonKeepsItsPadding() {
        let layout = CloudProviderButtonLayout(size: CGSize(width: 200, height: 50), label: CGSize(width: 180, height: 22))
        XCTAssertEqual(layout.mark.minX, 16)
        XCTAssertEqual(layout.label, CGRect(x: 48, y: 14, width: 136, height: 22))
    }
}
