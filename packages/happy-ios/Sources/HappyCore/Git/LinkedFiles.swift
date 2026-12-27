import Foundation
import HappyWire

/// A file link (`happy://agents/<id>/files/Foo.tsx#L42`) read for the
/// read-only viewer, through the routes API.md's "Resolution" names: an
/// agent's workspace from `GET /v0/agents/:id`, then
/// `GET /v0/workspaces/:id/file`; on a workspaceless server the agent's
/// own `GET /v0/agents/:id/file` on the computer its compute names.
/// Nothing is asked until the link is opened.
public enum LinkedFiles {
    public enum Outcome: Equatable, Sendable {
        case file(FileViewer.Content)
        /// A picture or a recording (`FileViewer.mediaKind`), its bytes whole.
        case media(FileViewer.MediaKind, Data)
        /// The server said no (403): the reader's role doesn't reach it.
        case forbidden
        /// A workspaceless server's conversation with no computer attached:
        /// no folder to read, and nothing was asked.
        case noCompute
        /// Not there to open: an unknown or archived agent, a missing
        /// file, or a server without workspace files yet (404, 501).
        case unavailable
        /// The read itself failed, as a network error does.
        case failed(String?)
    }

    /// What an error from either read means for the link.
    public static func outcome(_ error: any Error) -> Outcome {
        guard case AgentClientError.status(let status, _, let message) = error else { return .failed(nil) }
        if status == 403 { return .forbidden }
        // A conflict (a checkout still starting), a timeout or a limit may pass.
        if status == 501 || ((400..<500).contains(status) && ![408, 409, 429].contains(status)) { return .unavailable }
        return .failed(message)
    }

    /// The file's base64 as the viewer shows it: a picture's or a
    /// recording's bytes, else its text (`FileViewer.decode`).
    public static func read(_ base64: String, path: String) -> Outcome {
        if let kind = FileViewer.mediaKind(path), let bytes = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) {
            return .media(kind, bytes)
        }
        var content = FileViewer.decode(base64: base64)
        // A binary file keeps its bytes, so it can still be shared and saved.
        if content.isBinary { content.bytes = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) }
        return .file(content)
    }
}

extension AgentClient {
    /// The file `link` names, read once.
    public func linkedFile(_ link: HappyLink.File) async -> LinkedFiles.Outcome {
        do {
            if workspaceless {
                guard case .agent(let id) = link.target else { return .unavailable }
                let agent = try await decode(JSONValue.self, "GET", "/v0/agents/\(Self.escape(id))")["agent"]
                guard let agent, agent["archivedAt"] == nil || agent["archivedAt"] == .null else { return .unavailable }
                guard let at = try await filesAt(agent) else { return .noCompute }
                return LinkedFiles.read(try await agentFile(at, path: link.path), path: link.path)
            }
            let workspaceId: String
            switch link.target {
            case .workspace(let id): workspaceId = id
            case .agent(let id):
                let agent = try await agent(id)
                guard agent.archivedAt == nil, let id = agent.workspaceId else { return .unavailable }
                workspaceId = id
            // A vault's file opens in the vault, not from a workspace.
            case .surface, .vault: return .unavailable
            }
            let base64 = try await workspaceFile(workspaceId, path: link.path)
            return LinkedFiles.read(base64, path: link.path)
        } catch {
            return LinkedFiles.outcome(error)
        }
    }
}
