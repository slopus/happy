import Foundation
import HappyWire

/// Where a workspaceless server's agent keeps its files: its own folder on
/// the computer its compute names (`GET /v0/agents/:id/file` and the rest
/// take that computer as `computerId`).
public struct AgentFilesAt: Equatable, Sendable {
    public let agentId: String
    public let computerId: String
}

extension AgentClient {
    /// `agent`'s (a `GET /v0/agents/:id` answer's `agent`) files: on the
    /// computer its own compute names, else its root agent's. Nil while no
    /// computer is attached, when there is no folder to read.
    func filesAt(_ agent: JSONValue) async throws -> AgentFilesAt? {
        guard let id = agent["id"]?.stringValue else { throw AgentClientError.invalidResponse }
        if let computer = Self.computer(agent["compute"]) { return AgentFilesAt(agentId: id, computerId: computer) }
        guard let root = agent["rootAgentId"]?.stringValue, root != id else { return nil }
        let rootAgent = try await decode(JSONValue.self, "GET", "/v0/agents/\(Self.escape(root))")["agent"]
        return Self.computer(rootAgent?["compute"]).map { AgentFilesAt(agentId: id, computerId: $0) }
    }

    /// `GET /v0/agents/:id/file`: the file's bytes as base64.
    func agentFile(_ at: AgentFilesAt, path: String) async throws -> String {
        struct Response: Decodable { let content: String }
        return try await decode(Response.self, "GET", "/v0/agents/\(Self.escape(at.agentId))/file?computerId=\(Self.escape(at.computerId))&path=\(Self.escape(path))").content
    }

    /// The computer a `compute` binding (`{type: "computer", computerId}`) names.
    private static func computer(_ compute: JSONValue?) -> String? {
        guard compute?["type"]?.stringValue == "computer" else { return nil }
        return compute?["computerId"]?.stringValue
    }
}
