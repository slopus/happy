import Foundation
import HappyWire

/// What iOS currently allows. Separate from the server's notification
/// preferences and from whether this install has a push token.
public struct CloudPushStatus: Sendable, Equatable {
    public enum TimeSensitive: String, Sendable { case enabled, disabled, unsupported, unknown }

    public var authorization: PushPermission.SystemStatus
    public var timeSensitive: TimeSensitive

    public init(authorization: PushPermission.SystemStatus, timeSensitive: TimeSensitive) {
        self.authorization = authorization
        self.timeSensitive = timeSensitive
    }

    func payload(registrationId: String?) -> JSONValue {
        var body: [String: JSONValue] = ["platform": .string("ios"), "authorization": .string(authorization.rawValue),
                                         "timeSensitive": .string(timeSensitive.rawValue)]
        if let registrationId, let id = UUID(uuidString: registrationId) {
            body["registrationId"] = .string(id.uuidString.lowercased())
        }
        return .object(body)
    }
}

extension AgentClient {
    /// Older servers do not know this route. A failure never affects push
    /// registration, and the next activation reads the settings afresh.
    func reportPushStatus(_ status: CloudPushStatus, registrationId: String?) async throws {
        _ = try await send("PUT", "/v0/cloud/push/status", json: status.payload(registrationId: registrationId))
    }
}
