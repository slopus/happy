import Foundation
import HappyWire

/// The team's memory (happy-cluster's `/v0/memory`, docs/memory.md): a graph
/// of entities, each a record of a class, with typed fields and links that
/// agents record and the server reflects. People read it here; they never
/// write it. A server without the Memory feature answers `403` or `404`.
public enum Memory {
    /// The sidebar's item for the Memory page.
    public static let navItem = "nav:memory"
    /// The feature plugin that serves it (`Feature::Memory`).
    public static let feature = "memory"
    /// Announced for every transaction that wrote memory, naming IDs only.
    public static let event = "memory.changed"
    /// A link to an entity's class.
    public static let classPredicate = "core:class"
    public static let namePredicate = "core:name"

    /// Whether `error` says the reader has no memory to read: a server
    /// without the feature, or policies that don't let them.
    public static func unavailable(_ error: any Error) -> Bool {
        if case AgentClientError.status(let status, _, _) = error { return [403, 404, 501].contains(status) }
        return false
    }

    /// The entities a `memory.changed` names (`entityIds`), from the event or its payload.
    public static func changed(_ event: JSONValue) -> [String] {
        let payload = event["payload"] ?? event
        return (payload["entityIds"]?.arrayValue ?? []).compactMap(\.stringValue)
    }
}

/// One entity as a reader sees it: what it reflects, its classes and its name.
public struct MemoryEntity: Equatable, Sendable, Identifiable {
    public var id: String
    /// `session`, `user`, `computer`, `repository`, `predicate` or `class`; nil for one agents made.
    public var baseType: String?
    /// The IDs of its classes, and their names in the same order.
    public var classes: [String]
    public var types: [String]
    public var name: String?
    public var updatedAt: Double
    public var disabled: Bool

    public init(id: String, baseType: String? = nil, classes: [String] = [], types: [String] = [], name: String? = nil, updatedAt: Double = 0, disabled: Bool = false) {
        self.id = id; self.baseType = baseType; self.classes = classes; self.types = types; self.name = name; self.updatedAt = updatedAt; self.disabled = disabled
    }

    /// What it is called: its name, else its ID.
    public var shownName: String { name.flatMap { $0.isEmpty ? nil : $0 } ?? id }
    public var isClass: Bool { baseType == "class" }

    public static func read(_ value: JSONValue) -> MemoryEntity? {
        guard let id = value["id"]?.stringValue, !id.isEmpty else { return nil }
        return MemoryEntity(id: id, baseType: value["baseType"]?.stringValue, classes: (value["classes"]?.arrayValue ?? []).compactMap(\.stringValue),
                            types: (value["types"]?.arrayValue ?? []).compactMap(\.stringValue), name: value["name"]?.stringValue,
                            updatedAt: value["updatedAt"]?.numberValue ?? 0, disabled: value["disabled"]?.boolValue == true)
    }
}

/// What a predicate's values are.
public enum MemoryValueType: String, Equatable, Sendable {
    case text, number, boolean, timestamp, json, entity
}

/// A field a class declares: the predicate its records use for it.
public struct MemoryField: Equatable, Sendable {
    public var predicateId: String
    /// The predicate's name, such as `crm/email`.
    public var name: String
    public var valueType: MemoryValueType
    public var many: Bool
    public var required: Bool

    public init(predicateId: String, name: String, valueType: MemoryValueType = .text, many: Bool = false, required: Bool = false) {
        self.predicateId = predicateId; self.name = name; self.valueType = valueType; self.many = many; self.required = required
    }

    public static func read(_ value: JSONValue) -> MemoryField? {
        guard let id = value["predicateId"]?.stringValue, let name = value["name"]?.stringValue else { return nil }
        return MemoryField(predicateId: id, name: name, valueType: value["valueType"]?.stringValue.flatMap(MemoryValueType.init) ?? .text,
                           many: value["cardinality"]?.stringValue == "many", required: value["required"]?.boolValue == true)
    }
}

/// A class: what its records are and the fields they hold.
public struct MemoryClass: Equatable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var description: String
    public var fields: [MemoryField]
    /// One of the system's: the reflected objects' and the definitions'.
    public var builtIn: Bool

    public init(id: String, name: String, description: String = "", fields: [MemoryField] = [], builtIn: Bool = false) {
        self.id = id; self.name = name; self.description = description; self.fields = fields; self.builtIn = builtIn
    }

    public static func read(_ value: JSONValue) -> MemoryClass? {
        guard let id = value["id"]?.stringValue, !id.isEmpty, let name = value["name"]?.stringValue else { return nil }
        return MemoryClass(id: id, name: name, description: value["description"]?.stringValue ?? "",
                           fields: (value["fields"]?.arrayValue ?? []).compactMap(MemoryField.read), builtIn: value["builtIn"]?.boolValue == true)
    }
}

/// A predicate's definition, as far as the reader needs it: its name, type and label.
public struct MemoryPredicate: Equatable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var valueType: MemoryValueType
    /// What its hint calls it, where it has one.
    public var label: String?

    public init(id: String, name: String, valueType: MemoryValueType = .text, label: String? = nil) {
        self.id = id; self.name = name; self.valueType = valueType; self.label = label
    }

    public static func read(_ value: JSONValue) -> MemoryPredicate? {
        guard let id = value["id"]?.stringValue, let name = value["name"]?.stringValue else { return nil }
        return MemoryPredicate(id: id, name: name, valueType: value["valueType"]?.stringValue.flatMap(MemoryValueType.init) ?? .text,
                               label: value["ui"]?["label"]?.stringValue)
    }

    /// A field's name as people read it: its hint's label, else its name
    /// without its namespace, words parted and the first one capitalised
    /// (`crm/billing_contact` → "Billing contact").
    public static func title(name: String, label: String?) -> String {
        if let label, !label.isEmpty { return label }
        let bare = name.split(separator: "/").last.map(String.init) ?? name
        let words = bare.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ")
        guard let first = words.first else { return name }
        return first.uppercased() + words.dropFirst()
    }

    public var title: String { Self.title(name: name, label: label) }
}

/// One statement about an entity: a value, or a link to another entity.
public struct MemoryAssertion: Equatable, Sendable, Identifiable {
    public var id: String
    public var subjectId: String
    public var predicateId: String
    public var value: JSONValue?
    public var objectId: String?
    /// `system`, `agent` or `user`, and its ID.
    public var sourceKind: String
    public var sourceId: String?
    public var evidence: String?
    public var assertedAt: Double
    public var retractedAt: Double?

    public init(id: String, subjectId: String, predicateId: String, value: JSONValue? = nil, objectId: String? = nil, sourceKind: String = "system",
                sourceId: String? = nil, evidence: String? = nil, assertedAt: Double = 0, retractedAt: Double? = nil) {
        self.id = id; self.subjectId = subjectId; self.predicateId = predicateId; self.value = value; self.objectId = objectId
        self.sourceKind = sourceKind; self.sourceId = sourceId; self.evidence = evidence; self.assertedAt = assertedAt; self.retractedAt = retractedAt
    }

    public var live: Bool { retractedAt == nil }

    public static func read(_ value: JSONValue) -> MemoryAssertion? {
        guard let id = value["id"]?.stringValue, let subject = value["subjectId"]?.stringValue, let predicate = value["predicateId"]?.stringValue else { return nil }
        let literal = value["value"].flatMap { $0 == .null ? nil : $0 }
        return MemoryAssertion(id: id, subjectId: subject, predicateId: predicate, value: literal, objectId: value["objectId"]?.stringValue,
                               sourceKind: value["source"]?["kind"]?.stringValue ?? "system", sourceId: value["source"]?["id"]?.stringValue,
                               evidence: value["evidence"]?.stringValue, assertedAt: value["assertedAt"]?.numberValue ?? 0,
                               retractedAt: value["retractedAt"]?.numberValue)
    }
}

/// `GET /v0/memory/graph`: every entity the reader sees (up to the
/// server's bound), the classes with their fields, and the live
/// assertions among them.
public struct MemoryGraph: Equatable, Sendable {
    public var entities: [MemoryEntity]
    public var classes: [MemoryClass]
    public var predicates: [MemoryPredicate]
    public var assertions: [MemoryAssertion]
    /// Entities or assertions were left out to keep within the server's bounds.
    public var truncated: Bool

    public init(entities: [MemoryEntity] = [], classes: [MemoryClass] = [], predicates: [MemoryPredicate] = [], assertions: [MemoryAssertion] = [], truncated: Bool = false) {
        self.entities = entities; self.classes = classes; self.predicates = predicates; self.assertions = assertions; self.truncated = truncated
    }

    public static func read(_ value: JSONValue) -> MemoryGraph? {
        guard let entities = value["entities"]?.arrayValue else { return nil }
        return MemoryGraph(entities: entities.compactMap(MemoryEntity.read), classes: (value["classes"]?.arrayValue ?? []).compactMap(MemoryClass.read),
                           predicates: (value["predicates"]?.arrayValue ?? []).compactMap(MemoryPredicate.read),
                           assertions: (value["assertions"]?.arrayValue ?? []).compactMap(MemoryAssertion.read), truncated: value["truncated"]?.boolValue == true)
    }
}

/// `GET /v0/memory/entities/:id`: one entity with everything said about it
/// (retracted statements too), what names it, and its card: its fields as
/// a Gen UI render document the server laid out.
public struct MemoryEntityPage: Equatable, Sendable {
    public var entity: MemoryEntity
    /// Live first, then newest first.
    public var assertions: [MemoryAssertion]
    public var incoming: [MemoryAssertion]
    public var related: [MemoryEntity]
    public var predicates: [MemoryPredicate]
    public var card: GenUIRenderDocument?

    public init(entity: MemoryEntity, assertions: [MemoryAssertion] = [], incoming: [MemoryAssertion] = [], related: [MemoryEntity] = [],
                predicates: [MemoryPredicate] = [], card: GenUIRenderDocument? = nil) {
        self.entity = entity; self.assertions = assertions; self.incoming = incoming; self.related = related; self.predicates = predicates; self.card = card
    }

    public static func read(_ value: JSONValue) -> MemoryEntityPage? {
        guard let entity = value["entity"].flatMap(MemoryEntity.read) else { return nil }
        // The card is the server's, from untrusted fields: no pictures, and never a form.
        var card = value["ui"].flatMap { $0 == .null ? nil : GenUIMessage.document($0, pictures: []) }
        if card?.isForm == true { card = nil }
        return MemoryEntityPage(entity: entity, assertions: (value["assertions"]?.arrayValue ?? []).compactMap(MemoryAssertion.read),
                                incoming: (value["incoming"]?.arrayValue ?? []).compactMap(MemoryAssertion.read),
                                related: (value["related"]?.arrayValue ?? []).compactMap(MemoryEntity.read),
                                predicates: (value["predicates"]?.arrayValue ?? []).compactMap(MemoryPredicate.read), card: card)
    }
}

extension AgentClient {
    public func memoryGraph() async throws -> JSONValue {
        try await decode(JSONValue.self, "GET", "/v0/memory/graph")
    }

    public func memoryEntity(_ id: String) async throws -> MemoryEntityPage {
        guard let page = MemoryEntityPage.read(try await decode(JSONValue.self, "GET", "/v0/memory/entities/\(Self.escape(id))")) else {
            throw AgentClientError.invalidResponse
        }
        return page
    }
}
