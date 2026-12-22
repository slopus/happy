import Foundation
import HappyWire

/// What the Memory page draws from the graph, worked out off the main
/// thread: its classes with how many records each has, one class's table,
/// and the graph's clusters and links.
public enum MemoryViews {
    // MARK: Classes

    /// A class the reader can pick: its records counted.
    public struct Kind: Equatable, Sendable, Identifiable {
        public var id: String
        public var name: String
        public var count: Int
        public var builtIn: Bool
    }

    /// Every class with at least one record, the team's first, each by
    /// how many records it has, then by name.
    public static func kinds(_ graph: MemoryGraph) -> [Kind] {
        var counts: [String: Int] = [:]
        for entity in graph.entities where !entity.isClass && entity.baseType != "predicate" {
            for id in Set(entity.classes) { counts[id, default: 0] += 1 }
        }
        let names = Dictionary(graph.entities.filter(\.isClass).map { ($0.id, $0.shownName) }, uniquingKeysWith: { first, _ in first })
        let builtIn = Set(graph.classes.filter(\.builtIn).map(\.id))
        var known = Dictionary(graph.classes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        // A class an entity names that the graph's classes don't describe keeps the name the entity gives it.
        for entity in graph.entities {
            for (id, name) in zip(entity.classes, entity.types) where known[id] == nil { known[id] = MemoryClass(id: id, name: name) }
        }
        return counts.compactMap { id, count -> Kind? in
            guard let cls = known[id] else { return nil }
            return Kind(id: id, name: names[id] ?? cls.name, count: count, builtIn: builtIn.contains(id))
        }.sorted {
            if $0.builtIn != $1.builtIn { return !$0.builtIn }
            if $0.count != $1.count { return $0.count > $1.count }
            let order = $0.name.localizedStandardCompare($1.name)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
    }

    /// The palette slot each class of `graph` is drawn in: the classes by
    /// ID, each the next slot, so no two of the first `count` share one,
    /// and a class keeps its slot until classes are added before it.
    public static func hues(_ graph: MemoryGraph, count: Int) -> [String: Int] {
        guard count > 0 else { return [:] }
        let ids = Set(graph.classes.map(\.id) + graph.entities.filter(\.isClass).map(\.id)).sorted()
        return Dictionary(uniqueKeysWithValues: ids.enumerated().map { ($1, $0 % count) })
    }

    /// The palette slot of a class the graph's slots don't name: the same
    /// for a class every time and on every phone (FNV-1a of its ID).
    public static func hue(_ classId: String?, count: Int) -> Int {
        guard let classId, count > 0 else { return 0 }
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in classId.utf8 { hash = (hash ^ UInt64(byte)) &* 0x100000001b3 }
        return Int(hash % UInt64(count))
    }

    // MARK: Table

    /// A link in a cell: the entity it names, by name, in its class's colour.
    public struct Link: Equatable, Sendable {
        public var id: String
        public var name: String
        public var classId: String?
    }

    public enum Cell: Equatable, Sendable {
        case empty
        case text(String)
        case links([Link])
    }

    public struct Column: Equatable, Sendable, Identifiable {
        public var id: String
        public var title: String
    }

    public struct Record: Equatable, Sendable, Identifiable {
        public var id: String
        public var name: String
        /// One per column after the name.
        public var cells: [Cell]
        public var disabled: Bool
    }

    public struct Table: Equatable, Sendable {
        /// The name's, then the class's fields in the order it declares them.
        public var columns: [Column]
        public var records: [Record]
        /// The graph's classes' palette slots (`hues`), for the links.
        public var hues: [String: Int] = [:]
    }

    /// The records of `classId`, by name, one column per field the class
    /// declares; a field with many values shows them all, a link as the
    /// linked entity's name.
    public static func table(_ graph: MemoryGraph, classId: String, hues count: Int = 7,
                             format: (JSONValue, MemoryValueType) -> String = MemoryValues.text) -> Table {
        let cls = graph.classes.first { $0.id == classId }
        let predicates = Dictionary(graph.predicates.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let fields = (cls?.fields ?? []).filter { $0.predicateId != Memory.namePredicate }
        let columns = [Column(id: "name", title: L.native_memory_name)] + fields.map {
            Column(id: $0.predicateId, title: MemoryPredicate.title(name: $0.name, label: predicates[$0.predicateId]?.label))
        }
        let entities = Dictionary(graph.entities.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var said: [String: [String: [MemoryAssertion]]] = [:]
        let wanted = Set(fields.map(\.predicateId))
        for assertion in graph.assertions where assertion.live && wanted.contains(assertion.predicateId) {
            said[assertion.subjectId, default: [:]][assertion.predicateId, default: []].append(assertion)
        }
        let records = graph.entities.filter { $0.classes.contains(classId) && !$0.isClass }.map { entity in
            Record(id: entity.id, name: entity.shownName, cells: fields.map { field in
                let values = said[entity.id]?[field.predicateId] ?? []
                if field.valueType == .entity || values.contains(where: { $0.objectId != nil }) {
                    let links = values.compactMap { assertion -> Link? in
                        guard let id = assertion.objectId else { return nil }
                        let target = entities[id]
                        return Link(id: id, name: target?.shownName ?? id, classId: target?.isClass == true ? id : target?.classes.first)
                    }
                    return links.isEmpty ? .empty : .links(links)
                }
                let texts = values.compactMap { $0.value.map { format($0, field.valueType) } }.filter { !$0.isEmpty }
                return texts.isEmpty ? .empty : .text(texts.joined(separator: ", "))
            }, disabled: entity.disabled)
        }.sorted {
            let order = $0.name.localizedStandardCompare($1.name)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
        return Table(columns: columns, records: records, hues: hues(graph, count: count))
    }

    // MARK: Graph

    /// The graph as clusters: each class's records around it, largest
    /// first, and what is in no class the graph shows in one of its own,
    /// without a hub. A record of several classes stands with its first.
    public struct Cluster: Equatable, Sendable, Identifiable {
        /// The class's ID; nil for the records of no class shown.
        public var id: String?
        public var name: String
        public var members: [String]
    }

    public struct Edge: Equatable, Hashable, Sendable {
        public var from: String
        public var to: String
    }

    public struct Shape: Equatable, Sendable {
        public var clusters: [Cluster]
        /// The links among the entities, each pair once, a record's link to
        /// its class left out: its cluster says it.
        public var edges: [Edge]
        public var names: [String: String]
    }

    public static func shape(_ graph: MemoryGraph) -> Shape {
        let shown = graph.entities.filter { $0.baseType != "predicate" }
        let classes = Set(shown.filter(\.isClass).map(\.id))
        var members: [String: [MemoryEntity]] = [:]
        var loose: [MemoryEntity] = []
        for entity in shown where !entity.isClass {
            if let home = entity.classes.first(where: classes.contains) { members[home, default: []].append(entity) } else { loose.append(entity) }
        }
        func byName(_ a: MemoryEntity, _ b: MemoryEntity) -> Bool {
            let order = a.shownName.localizedStandardCompare(b.shownName)
            return order == .orderedSame ? a.id < b.id : order == .orderedAscending
        }
        var clusters = shown.filter(\.isClass).map { cls in
            Cluster(id: cls.id, name: cls.shownName, members: (members[cls.id] ?? []).sorted(by: byName).map(\.id))
        }
        clusters.sort {
            if $0.members.count != $1.members.count { return $0.members.count > $1.members.count }
            return $0.name.localizedStandardCompare($1.name) == .orderedAscending
        }
        if !loose.isEmpty { clusters.append(Cluster(id: nil, name: "", members: loose.sorted(by: byName).map(\.id))) }
        let ids = Set(shown.map(\.id))
        var seen = Set<Edge>()
        var edges: [Edge] = []
        for assertion in graph.assertions where assertion.live && assertion.predicateId != Memory.classPredicate {
            guard let object = assertion.objectId, object != assertion.subjectId, ids.contains(object), ids.contains(assertion.subjectId) else { continue }
            let edge = assertion.subjectId < object ? Edge(from: assertion.subjectId, to: object) : Edge(from: object, to: assertion.subjectId)
            if seen.insert(edge).inserted { edges.append(edge) }
        }
        return Shape(clusters: clusters, edges: edges, names: Dictionary(shown.map { ($0.id, $0.shownName) }, uniquingKeysWith: { first, _ in first }))
    }
}

/// A value as a table or a history shows it.
public enum MemoryValues {
    public static func text(_ value: JSONValue, _ type: MemoryValueType) -> String {
        switch value {
        case .string(let text): return text
        case .bool(let flag): return flag ? L.native_memory_yes : L.native_memory_no
        case .number(let number):
            if type == .timestamp { return date(number) }
            let formatter = NumberFormatter()
            formatter.locale = AppLocalization.locale
            formatter.numberStyle = .decimal
            formatter.maximumFractionDigits = 4
            return formatter.string(from: NSNumber(value: number)) ?? String(number)
        case .null: return ""
        default:
            guard let data = try? JSONEncoder().encode(value) else { return "" }
            return String(decoding: data, as: UTF8.self)
        }
    }

    /// Milliseconds since 1970, as a date and a time.
    public static func date(_ milliseconds: Double) -> String {
        let formatter = DateFormatter()
        formatter.locale = AppLocalization.locale
        formatter.dateStyle = .medium
        formatter.timeStyle = .short
        return formatter.string(from: Date(timeIntervalSince1970: milliseconds / 1000))
    }
}
