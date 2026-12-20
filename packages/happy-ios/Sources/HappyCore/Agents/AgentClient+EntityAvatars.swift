import Foundation
import HappyWire

/// What wears an icon of its own a person may change (happy-cluster API.md
/// "Pictures of tasks, Spaces and channels", `capabilities.entityAvatars`).
public enum EntityIconTarget: Equatable, Sendable {
    case task(String)
    case space(String)
    /// A channel; a DM has none.
    case channel(String)

    /// Where its picture is read, set and taken away.
    public var path: String {
        switch self {
        case .task(let id): "/v0/tasks/\(AgentClient.escape(id))/avatar"
        case .space(let id): "/v0/spaces/\(AgentClient.escape(id))/avatar"
        case .channel(let id): "/v0/messaging/channels/\(AgentClient.escape(id))/avatar"
        }
    }
}

extension AgentClient {
    /// Puts `jpeg` on `target` as its own icon, or takes its icon away with
    /// nil (`PUT`/`DELETE …/avatar`), as the reader may. The answer is the
    /// thing as it now stands: `{task, membership}`, `{space}` or
    /// `{channel}`; its event follows (`task.updated`, `spaces.changed`,
    /// `messaging.channel.updated`).
    @discardableResult
    public func setEntityIcon(_ target: EntityIconTarget, jpeg: Data?) async throws -> JSONValue {
        let response = if let jpeg {
            try await send("PUT", target.path, raw: jpeg, headers: ["Content-Type": "image/jpeg"], category: .file)
        } else {
            try await send("DELETE", target.path)
        }
        guard let answer = try? JSONValue.decode(response.body) else { throw AgentClientError.invalidResponse }
        return answer
    }
}
