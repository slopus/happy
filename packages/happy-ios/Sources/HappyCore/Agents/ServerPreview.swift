import Foundation
import HappyWire

/// The reusable part of `open_preview`. A launch URL belongs to one tap only.
public struct ServerPreview: Equatable, Sendable {
    static let toolName = "open_preview"
    let id: UUID
    let origin: String
    public let port: Int

    init?(_ result: JSONValue?) {
        guard result?["type"]?.stringValue == "preview",
              let rawID = result?["previewId"]?.stringValue, let id = UUID(uuidString: rawID),
              let agent = result?["agentId"]?.stringValue, !agent.isEmpty,
              let value = result?["port"]?.numberValue, let port = Int(exactly: value), (1...65535).contains(port),
              let origin = result?["url"]?.stringValue,
              // Match the original bytes before a URL parser can repair or normalize them.
              origin.wholeMatch(of: /https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.happy\.glass\//) != nil else { return nil }
        self.id = id
        self.origin = origin
        self.port = port
    }

    /// Whitelist only the durable fields, including when decoding an old checkpoint.
    static func keptResult(_ result: JSONValue?) -> JSONValue? {
        guard ServerPreview(result) != nil, let object = result?.objectValue else { return nil }
        return .object(object.filter { ["type", "previewId", "agentId", "port", "url"].contains($0.key) })
    }

    public enum Failure: Error, Sendable {
        case offline, upgrade, noCompute, unavailable
    }
}

extension ChatItem.Tool {
    public var serverPreview: ServerPreview? {
        guard name == ServerPreview.toolName, status == "completed" else { return nil }
        return ServerPreview(result)
    }
}

extension AgentClient {
    /// Use this conversation's authentication only for the two API requests.
    /// Nothing from an error body or a historical launch goes to the browser.
    public func launchPreview(_ preview: ServerPreview) async throws -> URL {
        struct Status: Decodable { let previewId: UUID; let status: String }
        struct Launch: Decodable { let id: UUID; let url: String; let launchToken: String }
        let path = "/v0/previews/\(preview.id.uuidString.lowercased())"
        try Task.checkCancellation()
        let status = try await decode(Status.self, "GET", path + "/status")
        guard status.previewId == preview.id else { throw ServerPreview.Failure.unavailable }
        switch status.status {
        case "ready": break
        case "node_offline": throw ServerPreview.Failure.offline
        case "node_upgrade_required": throw ServerPreview.Failure.upgrade
        case "no_compute": throw ServerPreview.Failure.noCompute
        default: throw ServerPreview.Failure.unavailable
        }
        try Task.checkCancellation()
        let launch = try await decode(Launch.self, "POST", path + "/launch")
        try Task.checkCancellation()
        guard launch.id == preview.id, launch.url.utf8.elementsEqual(preview.origin.utf8),
              launch.launchToken.wholeMatch(of: /[a-zA-Z0-9_-]{43}/) != nil,
              let url = URL(string: preview.origin + "_happy/launch#" + launch.launchToken) else {
            throw ServerPreview.Failure.unavailable
        }
        return url
    }
}
