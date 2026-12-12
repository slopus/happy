import Foundation
import HappyWire

// A plugin installation's configuration: the step its plugin asks of a
// person after signing in, before its tools are offered, such as which
// GitHub organization GitHub Custom App connects (happy-cluster
// `hc_plugins::configuration`). The plugin draws it as a Gen UI screen; a
// press of one of its `tool` buttons is the answer, which the server
// carries out and reports through `plugins.changed`.

/// What an installation's configuration shows now.
public struct PluginConfiguration: Equatable, Sendable {
    /// The answer running, or the last one: never the values entered.
    public struct Submission: Equatable, Sendable {
        public var id: String
        /// The key of the element pressed.
        public var element: String
        public var userId: String?
        public var startedAt: Double?

        public init(id: String, element: String, userId: String? = nil, startedAt: Double? = nil) {
            self.id = id; self.element = element; self.userId = userId; self.startedAt = startedAt
        }
    }

    /// The screen to draw while the installation is configuring.
    public var screen: GenUIRenderDocument?
    /// Why the last answer was refused or failed, said above the screen.
    public var error: String?
    public var submission: Submission?

    public init(screen: GenUIRenderDocument? = nil, error: String? = nil, submission: Submission? = nil) {
        self.screen = screen; self.error = error; self.submission = submission
    }

    /// Nil for `null` or anything that isn't an object.
    init?(_ json: JSONValue?) {
        guard let json, json.objectValue != nil else { return nil }
        screen = json["screen"].flatMap { $0.objectValue == nil ? nil : GenUIRenderDocument.parse($0) }
        error = json["error"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 }
        submission = json["submission"].flatMap { value in
            guard let id = value["id"]?.stringValue, let element = value["element"]?.stringValue else { return nil }
            return Submission(id: id, element: element, userId: value["userId"]?.stringValue, startedAt: value["startedAt"]?.numberValue)
        }
    }

    /// Whether `action` answers the screen: on a configuration screen
    /// only, a `tool` action is sent to the server by its element's key,
    /// never run here.
    public static func submits(_ action: GenUIAction) -> Bool {
        if case .tool = action { return true }
        return false
    }
}

/// One installation as `GET /v0/plugins/installations/{id}` answers it.
public struct PluginInstallationDetail: Equatable, Sendable {
    public var installation: PluginInstallation
    /// Nil while it asks nothing.
    public var configuration: PluginConfiguration?

    public init(installation: PluginInstallation, configuration: PluginConfiguration? = nil) {
        self.installation = installation; self.configuration = configuration
    }
}

/// One press of a configuration screen's button: its ID is made once, and
/// every retry of the press sends it again, so the server runs it once.
public struct PluginConfigurationAnswer: Equatable, Sendable {
    /// 1–64 of `[A-Za-z0-9_-]`.
    public var id: String
    public var element: String
    /// What was entered, by field; none while Gen UI has no inputs.
    public var values: [String: String]

    public init(id: String = ClientID.make(), element: String, values: [String: String] = [:]) {
        self.id = id; self.element = element; self.values = values
    }
}

extension AgentClient {
    /// One installation with its configuration.
    public func pluginInstallation(_ id: String) async throws -> PluginInstallationDetail {
        let read = try await decode(JSONValue.self, "GET", Self.installation(id))
        guard let installation = try? JSONDecoder().decode(PluginInstallation.self, from: JSONEncoder().encode(read["installation"] ?? .null)) else {
            throw AgentClientError.invalidResponse
        }
        return PluginInstallationDetail(installation: installation, configuration: PluginConfiguration(read["configuration"]))
    }

    /// Sends `answer` to the installation's configuration screen: answered
    /// `202` with the installation, now `submitting`; `plugins.changed`
    /// tells how it ended. A lost answer or a server error is tried again
    /// after each of `delays` under the same ID; a refusal is thrown at
    /// once (`404 no_element`, `409 submitting`, `409 configuration_not_needed`).
    public func submitPluginConfiguration(_ id: String, answer: PluginConfigurationAnswer,
                                          delays: [Duration] = [.seconds(1), .seconds(2), .seconds(4)]) async throws -> PluginInstallation {
        struct Response: Decodable { var installation: PluginInstallation }
        var body: [String: JSONValue] = ["submissionId": .string(answer.id), "elementKey": .string(answer.element)]
        if !answer.values.isEmpty { body["values"] = .object(answer.values.mapValues(JSONValue.string)) }
        var attempt = 0
        while true {
            do {
                return try await decode(Response.self, "POST", Self.installation(id) + "/configuration", json: .object(body)).installation
            } catch {
                let refused = switch error {
                case AgentClientError.status(let status, _, _): status < 500
                case AgentClientError.revoked, AgentClientError.invalidResponse, is CancellationError: true
                default: false
                }
                guard !refused, attempt < delays.count, !Task.isCancelled else { throw error }
                try await Task.sleep(for: delays[attempt])
                attempt += 1
            }
        }
    }

    /// Ends the configuration without an answer: the installation is
    /// `active` again when it still holds a connection, else
    /// `not_configured`. `409` while an answer runs.
    public func cancelPluginConfiguration(_ id: String) async throws -> PluginInstallation {
        struct Response: Decodable { var installation: PluginInstallation }
        return try await decode(Response.self, "DELETE", Self.installation(id) + "/configuration").installation
    }
}
