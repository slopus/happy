#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// A widget whose author hides nodes in the sidebar: its card there is its
/// own, beside the whole one everywhere else.
@MainActor
final class WidgetCardTests: XCTestCase {
    private func widget(version: String, hides: Bool, says: [String] = ["today", "detail", "more"]) throws -> Widget {
        func text(_ words: String) -> JSONValue { .object(["type": .string("text"), "props": .object(["spans": .array([.object(["text": .string(words)])])])]) }
        func card(_ children: [String]) -> JSONValue {
            var elements: [String: JSONValue] = ["card": .object(["type": .string("box"), "props": .object(["gap": .string("blocks"), "role": .string("card")]), "children": .array(children.map(JSONValue.string))])]
            for child in children { elements[child] = text(child) }
            return .object(["genuiRender": .number(1), "compiler": .string("1.0.0"), "root": .string("card"), "elements": .object(elements)])
        }
        var served: [String: JSONValue] = ["id": .string("places"), "name": .string("Deploys"), "version": .string(version), "render": card(says)]
        if hides { served["renders"] = .object(["sidebar": card(["today"])]) }
        return try XCTUnwrap(Widget.read(.object(served)))
    }

    func testTheSidebarMeasuresAndDrawsItsOwnCard() async throws {
        let traits = GenUITraits(text: nil, displayScale: 3)
        let widget = try widget(version: "1", hides: true)
        let whole = WidgetEmbed(widget: widget, width: 300, traits: traits, plugins: false)
        let sidebar = WidgetEmbed(widget: widget, in: .sidebar, width: 300, traits: traits, plugins: false)
        XCTAssertLessThan(sidebar.height, whole.height)
        // The row is as tall as the card drawn in it.
        var row = WidgetRows.row(widget)
        row.kind = .card
        XCTAssertEqual(SidebarView.layoutRows([row], cardWidth: 300).first?.cardHeight, sidebar.height)
        // Both cards keep their planner while the other is drawn.
        XCTAssertTrue(WidgetEmbed(widget: widget, width: 300, traits: traits, plugins: false).planner === whole.planner)
        XCTAssertTrue(WidgetEmbed(widget: widget, in: .sidebar, width: 300, traits: traits, plugins: false).planner === sidebar.planner)

        let block = GenUIBlockView()
        block.frame = CGRect(x: 0, y: 0, width: 300, height: sidebar.height)
        block.apply(sidebar)
        let deadline = Date().addingTimeInterval(5)
        while block.built == nil, Date() < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNotNil(block.built)
    }

    /// A finished translation is the same version in other words: drawn
    /// anew, and still the card it was, so nothing in it starts over.
    func testATranslatedCardIsDrawnAnewUnderItsOwnIdentity() async throws {
        let traits = GenUITraits(text: nil, displayScale: 3)
        let block = GenUIBlockView()
        block.frame = CGRect(x: 0, y: 0, width: 300, height: 200)
        var embeds: [WidgetEmbed] = []
        for says in [["Deploys"], ["Bereitstellungen", "heute"]] {
            let embed = WidgetEmbed(widget: try widget(version: "3", hides: false, says: says), width: 300, traits: traits, plugins: false)
            embeds.append(embed)
            block.apply(embed)
            let deadline = Date().addingTimeInterval(5)
            while block.built?.plan.size.height != embed.height, Date() < deadline { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(block.built?.plan.size.height, embed.height)
        }
        XCTAssertNotEqual(embeds[0], embeds[1])
        XCTAssertLessThan(embeds[0].height, embeds[1].height)
        XCTAssertEqual(embeds[0].identity, embeds[1].identity)
    }

    func testAWidgetWithOneCardMeasuresItOnce() throws {
        let traits = GenUITraits(text: nil, displayScale: 3)
        let widget = try widget(version: "2", hides: false)
        let whole = WidgetEmbed(widget: widget, width: 300, traits: traits, plugins: false)
        XCTAssertTrue(WidgetEmbed(widget: widget, in: .sidebar, width: 300, traits: traits, plugins: false).planner === whole.planner)
    }
}
#endif
