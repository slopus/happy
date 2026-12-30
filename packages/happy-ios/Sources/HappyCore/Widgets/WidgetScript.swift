import Foundation
import HappyWire

/// A widget's code, run on this phone by the widget core
/// (`HappyUI/Widgets/WidgetScripts.swift`): it changes the tree the server
/// sent (`ui`), drawn at once from its `render`, or makes the whole card
/// itself where the server sent none. Optional on the wire:
/// `script: {code, ui?, files?}`.
public struct WidgetScript: Equatable, Hashable, Sendable {
    public var code: String
    /// The authoring tree the script starts with, as JSON; nil where its `main()` makes it.
    public var ui: String?
    /// The widget's files its cards may show, each by the name it was attached under, as JSON.
    public var files: String?

    public init(code: String, ui: String? = nil, files: String? = nil) {
        self.code = code; self.ui = ui; self.files = files
    }

    /// Code only: its `main()` returns the whole card.
    public var isWhole: Bool { ui == nil }

    /// `rendered`: the server sent a card too, which only code alone may do
    /// without: with a tree and no card it is no script, and the widget is
    /// read as it was before there were any.
    static func read(_ value: JSONValue?, rendered: Bool) -> WidgetScript? {
        guard let value, let code = value["code"]?.stringValue, !code.isEmpty else { return nil }
        let ui = value["ui"].flatMap { $0.objectValue == nil ? nil : text($0) }
        guard rendered || ui == nil else { return nil }
        return WidgetScript(code: code, ui: ui, files: value["files"].flatMap { $0.objectValue == nil ? nil : text($0) })
    }

    private static func text(_ json: JSONValue) -> String? {
        (try? JSONEncoder().encode(json)).map { String(decoding: $0, as: UTF8.self) }
    }

    /// The one `tool` action a widget runs, for its own running script:
    /// `{type: "tool", name: "widget.tap", input: {handler}}`. The handler
    /// it names; nil for any other action.
    public static func tap(_ action: GenUIAction) -> Int64? {
        guard case .tool("widget.tap", let input) = action, let handler = input["handler"]?.numberValue else { return nil }
        return Int64(exactly: handler)
    }

    /// A card the script drew, held to what a widget's own is: only the
    /// widget's pictures and pages, no form. Nil when nothing of it can be drawn.
    public static func card(_ render: String, pictures: Set<String>, pages: Set<String> = []) -> GenUIRenderDocument? {
        guard let json = try? JSONDecoder().decode(JSONValue.self, from: Data(render.utf8)) else { return nil }
        let document = GenUIMessage.document(json, pictures: pictures, pages: pages)
        return document.isForm || document.tree() == nil ? nil : document
    }
}
