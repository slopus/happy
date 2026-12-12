import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

final class AssistantMarkTests: XCTestCase {
    /// Desktop's three marks parse whole, inside their 24 box (control
    /// points of OpenAI's arcs stand a little outside it), and fill it edge
    /// to edge on its long side, so on one tile they look one size.
    func testTheMarksFillTheirBox() throws {
        for mark in AssistantMark.allCases {
            let path = mark.path
            XCTAssertGreaterThan(path.elements.count, 10, "\(mark)")
            let bounds = path.controlBounds
            XCTAssertTrue(AssistantMark.viewBox.insetBy(dx: -0.75, dy: -0.75).contains(bounds), "\(mark): \(bounds)")
            XCTAssertGreaterThan(max(bounds.width, bounds.height), 23.4, "\(mark): \(bounds)")
        }
    }

    /// Grok's mark is xAI's two strokes, its arcs as curves; Claude's
    /// orange; OpenAI's and xAI's in ink.
    func testGroksArcsAndTheColours() throws {
        let grok = AssistantMark.grok.path.elements
        XCTAssertEqual(grok.filter { if case .move = $0 { true } else { false } }.count, 2)
        XCTAssertEqual(try VectorPath(svg: AssistantMark.grokPath), AssistantMark.grok.path)
        XCTAssertEqual(AssistantMark.claude.color, Palette.assistantClaude)
        XCTAssertEqual(Palette.assistantClaude.light, RGBA(hex: "#D97757"))
        XCTAssertEqual(AssistantMark.openai.color, Palette.assistantInk)
        XCTAssertEqual(AssistantMark.grok.color, Palette.assistantInk)
        XCTAssertEqual(Palette.assistantInk.dark, RGBA.black, "the tile is white in the dark too")
    }
}
