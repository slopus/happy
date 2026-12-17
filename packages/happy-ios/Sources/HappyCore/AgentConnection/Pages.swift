import Foundation
import HappyWire

/// The server's tree of pages at the top of the sidebar (sidebar-folders-
/// mentions-presence 2): artifacts arranged as a Notion-style tree, one
/// tree shared by every member. It holds no content: each node is joined
/// with its artifact for its title and type.
public struct PagesTree: Codable, Equatable, Sendable {
    public struct Node: Codable, Equatable, Sendable {
        public var artifactId: String
        /// Another node's artifact; nil at the top level.
        public var parentId: String?

        public init(artifactId: String, parentId: String?) {
            self.artifactId = artifactId
            self.parentId = parentId
        }
    }

    public var revision: Int
    /// Flat, in tree order: parents first.
    public var nodes: [Node]

    public init(revision: Int, nodes: [Node]) {
        self.revision = revision
        self.nodes = nodes
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        revision = try container.decode(Int.self, forKey: .revision)
        nodes = (try container.decode([Lossy<Node>].self, forKey: .nodes)).compactMap(\.value)
    }

    /// What `GET /v0/pages` and the changes answer.
    public struct Answer: Decodable, Sendable {
        public var pages: PagesTree
    }
}

/// A page's artifact as its row draws it.
public struct PageArtifact: Equatable, Sendable {
    public var title: String
    public var type: String?
    public var deleted: Bool

    public init(title: String, type: String?, deleted: Bool = false) {
        self.title = title
        self.type = type
        self.deleted = deleted
    }

    /// `GET /v0/artifacts/:id`'s artifact.
    public init?(_ json: JSONValue) {
        guard json["id"]?.stringValue != nil else { return nil }
        title = json["title"]?.stringValue ?? ""
        type = json["type"]?.stringValue
        deleted = json["deletedAt"].map { $0 != .null } ?? false || json["status"]?.stringValue == "deleted"
    }
}

public enum Pages {
    /// The tree's rows under a "Pages" heading, depth first, each at its
    /// depth: a node whose artifact is deleted (or not read yet) is left
    /// out, and its children show under its nearest listed ancestor.
    /// The heading's "+" makes a new page (`newPage`); with no pages it
    /// stands alone, for the first one, which home leaves out for one who
    /// may not write. Nothing at all without a tree.
    public static func rows(_ tree: PagesTree?, artifacts: [String: PageArtifact]) -> [Row] {
        guard let tree else { return [] }
        let known = Set(tree.nodes.map(\.artifactId))
        var children: [String?: [String]] = [:]
        for node in tree.nodes {
            // A parent this tree doesn't hold: the top level.
            let parent = node.parentId.flatMap { known.contains($0) ? $0 : nil }
            children[parent, default: []].append(node.artifactId)
        }
        var rows: [Row] = []
        var seen = Set<String>()
        func walk(_ parent: String?, depth: Int) {
            for id in children[parent] ?? [] where seen.insert(id).inserted {
                if let artifact = artifacts[id], !artifact.deleted {
                    var row = Row(id: "page:\(id)", nodeId: "page:\(id)", kind: .space, depth: depth, label: artifact.title.isEmpty ? "Untitled" : artifact.title,
                                  mark: .glyph(Search.artifactGlyph(artifact.type)), targetKind: "page")
                    row.targetId = id
                    row.artifactId = id
                    rows.append(row)
                    walk(id, depth: depth + 1)
                } else {
                    walk(id, depth: depth)
                }
            }
        }
        walk(nil, depth: 0)
        var heading = Row(id: headingId, nodeId: headingId, kind: .section, label: "Pages")
        heading.add = .page
        return [heading] + rows
    }

    public static let headingId = "direct:pages"

    /// What a new page is called until it is named, as Android's is.
    public static let untitled = "Untitled"

    /// Where a new page goes under `parentId`: after the last of its pages.
    public static func last(under parentId: String?, in tree: PagesTree?) -> String? {
        tree?.nodes.last { $0.parentId == parentId }?.artifactId
    }

    /// The artifacts `tree` names that aren't read yet.
    public static func missing(_ tree: PagesTree?, artifacts: [String: PageArtifact]) -> [String] {
        (tree?.nodes ?? []).map(\.artifactId).filter { artifacts[$0] == nil }
    }
}

extension AgentClient {
    /// Takes `artifactId` out of the pages tree; its artifact stays, and
    /// its children move up to its place.
    /// `artifactId` made a page under `parentId` (nil: the top level),
    /// after `afterId` (nil: first).
    public func putPage(_ artifactId: String, parentId: String?, afterId: String?) async throws {
        _ = try await send("POST", "/v0/pages", json: .object([
            "artifactId": .string(artifactId), "parentId": parentId.map(JSONValue.string) ?? .null,
            "afterId": afterId.map(JSONValue.string) ?? .null, "mutationId": .string(ClientID.make()),
        ]))
    }

    public func removePage(_ artifactId: String) async throws {
        _ = try await send("DELETE", "/v0/pages/\(Self.escape(artifactId))")
    }
}
