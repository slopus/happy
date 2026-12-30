import Foundation

/// A file in the task's shared folder. Only the conversation
/// supplies the agent ID, including when the conversation is a subtask.
public struct ContextFile: Equatable, Sendable {
    public let agentId: String
    public let path: String
    public let name: String

    init?(_ destination: String, agentId: String) {
        let root = "/context/"
        guard !agentId.isEmpty, destination.hasPrefix(root),
              !destination.contains("?"), !destination.contains("#") else { return nil }

        // Decode each component once. An escaped separator must never turn
        // into a directory boundary, including in the local preview name.
        var parts: [String] = []
        for raw in destination.dropFirst(root.count).components(separatedBy: "/") {
            guard let part = raw.removingPercentEncoding, Self.validName(part) else { return nil }
            parts.append(part)
        }
        guard let name = parts.last else { return nil }
        self.init(agentId: agentId, path: root + parts.joined(separator: "/"), name: name)
    }

    fileprivate init(agentId: String, path: String, name: String) {
        self.agentId = agentId
        self.path = path
        self.name = name
    }

    fileprivate static func validName(_ name: String) -> Bool {
        let invalid = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\"))
        return !name.isEmpty && name != "." && name != ".." && name.rangeOfCharacter(from: invalid) == nil
    }
}

/// A folder is either the root offered in task details, or a direct child
/// returned by the server. Tree entries are already decoded filenames.
public struct ContextFolder: Equatable, Sendable {
    public let agentId: String
    public let path: String
    public let name: String?

    public enum Entry: Equatable, Sendable {
        case directory(ContextFolder)
        case file(ContextFile, size: Int64?)
    }

    public struct Page: Sendable {
        public let entries: [Entry]
        public let nextCursor: String?
    }
}

extension AgentClient {
    public func contextFolder(agentId: String, role: HappyShareLink.Role?) -> ContextFolder? {
        guard workspaceless, !agentId.isEmpty, role == .task || role == .subtask else { return nil }
        return ContextFolder(agentId: agentId, path: "/context", name: nil)
    }

    public func contents(of folder: ContextFolder, cursor: String?) async throws -> ContextFolder.Page {
        guard workspaceless else { throw AgentClientError.invalidResponse }
        struct Response: Decodable {
            struct Entry: Decodable {
                let name: String
                let path: String
                let type: String
                let size: Int64?
            }
            let path: String
            let entries: [Entry]
            let nextCursor: String?
        }
        let after = cursor.map { "&cursor=\(Self.escape($0))" } ?? ""
        let route = "/v0/agents/\(Self.escape(folder.agentId))/file-tree?path=\(Self.escape(folder.path))\(after)&limit=100"
        let page = try await decode(Response.self, "GET", route)
        guard page.path == folder.path else { throw AgentClientError.invalidResponse }
        let entries = page.entries.compactMap { entry -> ContextFolder.Entry? in
            guard ContextFile.validName(entry.name), entry.path == folder.path + "/" + entry.name else { return nil }
            switch entry.type {
            case "directory": return .directory(ContextFolder(agentId: folder.agentId, path: entry.path, name: entry.name))
            case "file": return .file(ContextFile(agentId: folder.agentId, path: entry.path, name: entry.name), size: entry.size)
            default: return nil
            }
        }
        let next = page.nextCursor.flatMap { $0.isEmpty || $0 == cursor ? nil : $0 }
        return ContextFolder.Page(entries: entries, nextCursor: next)
    }

    /// Stream the attachment straight to the preview, without a compute lookup
    /// or the size limit of a base64 file response.
    public func download(_ file: ContextFile, to destination: URL) async throws {
        guard workspaceless else { throw AgentClientError.invalidResponse }
        let route = "/v0/agents/\(Self.escape(file.agentId))/file?path=\(Self.escape(file.path))&download=true"
        try await download(route, to: destination)
    }
}
