import HappyWire

/// A compiled list of choices is presentation only. Rows are associated with option
/// IDs by their position. Neither text nor a reused element key can address a turn.
public struct OnboardingQuestion: Equatable, Sendable {
    public let awaiting: String
    public let document: GenUIRenderDocument
    private let rows: [String: OnboardingChatInput.Option]

    public func option(_ key: String, action: GenUIAction) -> OnboardingChatInput.Option? {
        guard let option = rows[key], action == .message(option.label) else { return nil }
        return option
    }

    public func permits(_ action: GenUIAction) -> Bool { rows.values.contains { action == .message($0.label) } }

    init?(_ raw: JSONValue, awaiting: String, options: [OnboardingChatInput.Option]) {
        guard !options.isEmpty, Set(options.map(\.id)).count == options.count,
              let source = GenUIRenderDocument.parse(raw), source.version == 1,
              raw["viewers"] == nil, let root = source.root,
              source.elements.count <= GenUIRenderDocument.maxElements else { return nil }
        // Only the compiler's box → list → press → row → plain label structure.
        // Reject unvisited nodes, shared children, forms, media, links and extra actions.
        var remaining = source.elements
        func take(_ key: String, _ kind: String) -> (JSONValue, [String])? {
            guard !key.isEmpty, let element = remaining.removeValue(forKey: key),
                  element["type"]?.stringValue == kind, let props = element["props"], props.objectValue != nil,
                  element["slots"] == nil else { return nil }
            guard let children = element["children"] else { return (props, []) }
            guard case .array(let array) = children else { return nil }
            let keys = array.compactMap(\.stringValue)
            return keys.count == array.count ? (props, keys) : nil
        }
        guard let (box, list) = take(root, "box"), box == .object([:]), list.count == 1,
              let (layout, presses) = take(list[0], "box"), layout["divide"]?.stringValue == "full",
              layout["direction"] == nil, presses.count == options.count else { return nil }
        var bindings: [String: OnboardingChatInput.Option] = [:]
        for (key, option) in zip(presses, options) {
            guard !option.id.isEmpty, !option.label.isEmpty, let (press, row) = take(key, "press"),
                  press["role"]?.stringValue == "item", press["group"]?.stringValue == root,
                  press["action"] == .object(["type": .string("message"), "text": .string(option.label)]),
                  row.count == 1, let (style, parts) = take(row[0], "box"), style["direction"]?.stringValue == "row",
                  style["role"]?.stringValue == "item", (2...3).contains(parts.count) else { return nil }
            if parts.count == 3 {
                guard let (icon, children) = take(parts[0], "icon"), children.isEmpty,
                      icon["role"]?.stringValue == "leading", let name = icon["name"]?.stringValue,
                      !name.isEmpty, name.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }) else { return nil }
            }
            guard let (_, labels) = take(parts[parts.count - 2], "box"), labels.count == 1,
                  let (label, empty) = take(labels[0], "text"), empty.isEmpty,
                  label["role"]?.stringValue == "item",
                  label["spans"] == .array([.object(["text": .string(option.label)])]),
                  let (chevron, tail) = take(parts[parts.count - 1], "icon"), tail.isEmpty,
                  chevron["name"]?.stringValue == "chevron-right" else { return nil }
            bindings[key] = option
        }
        guard remaining.isEmpty else { return nil }
        self.awaiting = awaiting
        rows = bindings
        document = GenUIRenderDocument(fallback: "", root: root, elements: source.elements)
    }
}
