import Foundation

/// A Markdown destination in the task's shared folder. Only the conversation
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
        let invalid = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\"))
        var parts: [String] = []
        for raw in destination.dropFirst(root.count).components(separatedBy: "/") {
            guard let part = raw.removingPercentEncoding, !part.isEmpty, part != ".", part != "..",
                  part.rangeOfCharacter(from: invalid) == nil else { return nil }
            parts.append(part)
        }
        guard let name = parts.last else { return nil }
        self.agentId = agentId
        self.path = root + parts.joined(separator: "/")
        self.name = name
    }
}

extension AgentClient {
    /// Stream the attachment straight to the preview, without a compute lookup
    /// or the size limit of a base64 file response.
    public func download(_ file: ContextFile, to destination: URL) async throws {
        guard workspaceless else { throw AgentClientError.invalidResponse }
        let route = "/v0/agents/\(Self.escape(file.agentId))/file?path=\(Self.escape(file.path))&download=true"
        try await download(route, to: destination)
    }
}
