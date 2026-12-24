import Foundation
import HappyWire

/// A form's document in two: its words and fields, which scroll in a tall
/// card, and the buttons at its foot (the root's trailing `actions` box or
/// buttons), which stay pinned under them. Both keep every element, so
/// either may be bound to the one form that answers it.
public enum FormDocument {
    public static let bodyKey = "__form_body"
    public static let actionsKey = "__form_actions"

    /// `document` split at its trailing buttons; nil halves are empty. A
    /// document with no buttons at its foot is all body.
    public static func split(_ document: GenUIRenderDocument) -> (body: GenUIRenderDocument?, actions: GenUIRenderDocument?) {
        guard let rootKey = document.root, let root = document.elements[rootKey], root["type"]?.stringValue == "box",
              let children = root["children"]?.arrayValue?.compactMap(\.stringValue) else { return (document, nil) }
        var cut = children.endIndex
        while cut > children.startIndex, isActions(document.elements[children[cut - 1]]) { cut -= 1 }
        let trailing = Array(children[cut...])
        guard !trailing.isEmpty else { return (document, nil) }
        let leading = Array(children[..<cut])

        var body: GenUIRenderDocument?
        if !leading.isEmpty {
            var copy = document
            var element = root.objectValue ?? [:]
            element["children"] = .array(leading.map(JSONValue.string))
            copy.elements[bodyKey] = .object(element)
            copy.root = bodyKey
            body = copy
        }
        var actions = document
        if trailing.count == 1 {
            actions.root = trailing[0]
        } else {
            actions.elements[actionsKey] = .object([
                "type": .string("box"),
                "props": .object(["role": .string("actions"), "direction": .string("row"), "gap": .string("inline"), "justify": .string("end")]),
                "children": .array(trailing.map(JSONValue.string)),
            ])
            actions.root = actionsKey
        }
        return (body, actions)
    }

    /// A button, or a box of the actions' role.
    static func isActions(_ element: JSONValue?) -> Bool {
        switch element?["type"]?.stringValue {
        case "button": return true
        case "box": return element?["props"]?["role"]?.stringValue == "actions"
        default: return false
        }
    }
}
