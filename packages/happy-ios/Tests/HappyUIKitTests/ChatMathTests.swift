#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

@MainActor
final class ChatMathTests: XCTestCase {
    func testClusterReplyTypesetsAndCopiesInlineAndDisplayMath() async throws {
        let inline = #"$\frac{x_1}{2}$"#
        let display = #"""
        \[
        \begin{pmatrix}1 & 2 \\ 3 & 4\end{pmatrix}
        \]
        """#
        let source = "Before \(inline) after.\n\(display)\nDone."
        let plan = await Task.detached { Self.plan(source, width: 320) }.value
        let selection = try XCTUnwrap(plan.selection)
        XCTAssertEqual(selection.whole, source)
        XCTAssertEqual(selection.texts.map { $0.layout.string.chatPlainText }, ["Before \(inline) after.", display, "Done."])
        let inlineLayout = try XCTUnwrap(selection.texts.first?.layout)
        let inlineOffset = try XCTUnwrap(inlineLayout.string.chatSelectionReplacements.keys.first)
        XCTAssertEqual(selection.run.copy(inlineOffset..<(inlineOffset + 1)), inline)
        let displayLayout = selection.texts[1].layout
        let inlineImage = try XCTUnwrap(attachment(inlineLayout, at: inlineOffset)?.image)
        let displayImage = try XCTUnwrap(attachment(displayLayout, at: 0)?.image)
        XCTAssertGreaterThan(displayImage.size.height, inlineImage.size.height)
        XCTAssertGreaterThan(displayLayout.leading, 0, "Standalone display math is centered")
        XCTAssertGreaterThanOrEqual(displayLayout.size.height, displayImage.size.height, "Equation must fit in its measured line")
        XCTAssertTrue(containsInk(displayImage), "The typesetter produced visible pixels")
        let rendered = UIGraphicsImageRenderer(size: selection.texts[1].frame.size).image { _ in displayLayout.draw(at: .zero) }
        XCTAssertTrue(containsInk(rendered), "TextKit actually draws the equation attachment")
    }

    func testInvalidTeXStaysReadableAndWideDisplayFitsColumn() async throws {
        let invalid = #"$\notARealTeXCommand{x*2}$"#
        let wide = "$$" + Array(repeating: "a + b", count: 24).joined(separator: " + ") + "$$"
        let plan = await Task.detached { Self.plan("Unknown \(invalid).\n\(wide)", width: 180) }.value
        let texts = try XCTUnwrap(plan.selection?.texts)
        XCTAssertEqual(texts[0].layout.string.string, "Unknown \(invalid).")
        let equation = texts[1].layout
        let image = try XCTUnwrap(attachment(equation, at: 0)?.image)
        let rect = try XCTUnwrap(equation.selectionRects(for: NSRange(location: 0, length: 1)).first)
        XCTAssertGreaterThan(image.size.width, texts[1].frame.width)
        XCTAssertLessThanOrEqual(rect.width, texts[1].frame.width + 1)
    }

    func testLegacyAgentReplyAlsoUsesNativeAttachments() async throws {
        let source = #"A root \(\sqrt{x}\) and the literal code `$x$`."#
        let plan = await Task.detached {
            let message = AgentTextMessage(id: "math", createdAt: 0, text: source)
            return ChatRowRenderer.plan(ChatRowInput(item: .message(.agentText(message)), style: ChatRowStyle(render: .isolated())), width: 320)
        }.value
        let selection = try XCTUnwrap(plan.selection)
        XCTAssertEqual(selection.whole, source)
        let layout = try XCTUnwrap(selection.texts.first?.layout)
        XCTAssertEqual(Array(layout.string.chatSelectionReplacements.values), [#"\(\sqrt{x}\)"#])
        XCTAssertTrue(layout.string.string.contains("$x$"))
    }

    nonisolated private static func plan(_ source: String, width: CGFloat) -> ChatRowPlan {
        let item = ChatItem(id: "math", role: .agent, pieces: [.text(source)], delivery: .sent)
        let key = ChatPlanner.Key(width: width, maxContentWidth: 10_000, environment: nil, language: "en")
        return ChatPlanner.plan(item, key: key, copied: nil, syntax: CodeSyntaxService())
    }

    private func attachment(_ layout: ChatTextLayout, at index: Int) -> NSTextAttachment? {
        layout.string.attribute(.attachment, at: index, effectiveRange: nil) as? NSTextAttachment
    }

    private func containsInk(_ image: UIImage) -> Bool {
        guard let cg = image.cgImage,
              let context = CGContext(data: nil, width: cg.width, height: cg.height, bitsPerComponent: 8,
                                      bytesPerRow: cg.width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let data = context.data else { return false }
        context.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
        let rgba = data.assumingMemoryBound(to: UInt8.self)
        return (0..<(cg.width * cg.height)).contains { rgba[$0 * 4 + 3] != 0 }
    }
}
#endif
