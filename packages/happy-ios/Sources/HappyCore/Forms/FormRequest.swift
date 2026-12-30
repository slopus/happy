import Foundation
import HappyWire

// GenUI Forms (happy-cluster `docs/genui-forms.md`, contract v1): every
// "ask a human" the server has, one shape. An agent's question, a sandbox
// escalation, a private computer's join, an old handbook review, a
// secret: each is a form on one agent's conversation, pending in the tray
// above its composer until someone answers it, it times out, or it is
// withdrawn. The phone never makes one; it shows them and answers them.

/// One form as the server keeps it (`GenUIForm`, contract 4.1).
public struct FormRequest: Equatable, Sendable, Identifiable {
    /// Who raised it. `system` is happy-cluster's own code; only it may
    /// ask as Happy (`security`), so a model can never dress a question
    /// up as a security prompt.
    public enum Origin: String, Equatable, Sendable { case agent, system }

    /// An open set: a kind this phone doesn't know draws generically.
    public enum Kind: Equatable, Sendable {
        case question, form, permission, joinComputer, handbookApply, secret, pluginSetup, purchase
        case other(String)

        init(_ raw: String?) {
            switch raw {
            case "question": self = .question
            case "form": self = .form
            case "permission": self = .permission
            case "join_computer": self = .joinComputer
            case "handbook_apply": self = .handbookApply
            case "secret": self = .secret
            case "plugin_setup": self = .pluginSetup
            case "purchase": self = .purchase
            default: self = .other(raw ?? "")
            }
        }
    }

    /// An open set too: anything else is `general`.
    public enum Category: String, Equatable, Sendable { case security, development, general }
    public enum Severity: String, Equatable, Sendable, Comparable {
        case critical, normal, low

        var rank: Int { switch self { case .critical: 0; case .normal: 1; case .low: 2 } }
        public static func < (a: Self, b: Self) -> Bool { a.rank < b.rank }
    }
    public enum Urgency: String, Equatable, Sendable { case urgent, normal }
    public enum Status: String, Equatable, Sendable { case pending, answered, expired, canceled, superseded }
    /// Where the answer goes; the phone only shows it.
    public enum Route: String, Equatable, Sendable { case toolResult = "tool_result", agentMessage = "agent_message", serverAction = "server_action" }

    /// One of the document's submit elements, for a one-line row and for
    /// a card whose document can't be read.
    public struct Action: Equatable, Sendable {
        public enum Style: String, Equatable, Sendable { case primary, destructive, secondary }
        public var id: String
        public var label: String
        public var style: Style

        public init(id: String, label: String, style: Style = .secondary) {
            self.id = id
            self.label = label
            self.style = style
        }
    }

    public struct Timeout: Equatable, Sendable {
        public enum Action: String, Equatable, Sendable { case deny, cancel, `default` }
        public var action: Action
        public var values: [String: JSONValue]?

        public init(action: Action, values: [String: JSONValue]? = nil) {
            self.action = action
            self.values = values
        }
    }

    /// The device an answer came from, as the answering app said.
    public struct Device: Equatable, Sendable {
        public enum Platform: String, Equatable, Sendable { case ios, android, desktop, web, unknown }
        public var deviceId: String
        public var platform: Platform
        public var appVersion: String
        public var name: String?

        public init(deviceId: String, platform: Platform, appVersion: String, name: String? = nil) {
            self.deviceId = deviceId
            self.platform = platform
            self.appVersion = appVersion
            self.name = name
        }
    }

    /// How it was answered: by a person, by its timeout, or by the server.
    public struct Response: Equatable, Sendable {
        public enum By: String, Equatable, Sendable { case person, timeout, system }
        public var action: String
        /// Never a secret.
        public var values: [String: JSONValue]
        public var by: By
        public var answeredBy: (userId: String, name: String)?
        /// Milliseconds.
        public var answeredAt: Double
        public var device: Device?

        public init(action: String, values: [String: JSONValue] = [:], by: By, answeredBy: (userId: String, name: String)? = nil, answeredAt: Double, device: Device? = nil) {
            self.action = action
            self.values = values
            self.by = by
            self.answeredBy = answeredBy
            self.answeredAt = answeredAt
            self.device = device
        }

        public static func == (a: Self, b: Self) -> Bool {
            a.action == b.action && a.values == b.values && a.by == b.by && a.answeredBy?.userId == b.answeredBy?.userId
                && a.answeredBy?.name == b.answeredBy?.name && a.answeredAt == b.answeredAt && a.device == b.device
        }
    }

    public var id: String
    public var agentId: String
    public var toolCallId: String?
    public var origin: Origin
    /// Asked as Happy's own security prompt. Only ever true with `system`:
    /// `trusted` checks both.
    public var security: Bool
    public var kind: Kind
    public var category: Category
    public var severity: Severity
    public var urgency: Urgency
    /// An action (a tool call, a run) waits on the answer.
    public var blocking: Bool
    /// The server's words for it ("Security · Approval needed"): shown as written.
    public var topLabel: String
    public var title: String
    public var bodyMarkdown: String?
    /// Its fields and buttons, a compiled Gen UI render document (FORMS.md).
    public var document: GenUIRenderDocument?
    public var actions: [Action]
    /// Milliseconds.
    public var createdAt: Double
    public var expiresAt: Double?
    public var onTimeout: Timeout?
    /// Whether the member reading it may answer it.
    public var canAnswer: Bool
    public var status: Status
    /// How it ended, in the server's word (v1.1): `approved`, `denied`,
    /// `applied`, `dismissed`, `answered`, `expired`, `canceled`,
    /// `superseded`; nil while pending.
    public var outcome: String?
    public var response: Response?
    /// Why it was withdrawn (canceled, superseded).
    public var resolution: String?
    public var route: Route
    /// What the server does with an approval (`join_computer` and its
    /// computer, …): read only for the words of the blocked action.
    public var serverAction: (type: String, params: [String: JSONValue])?
    public var version: String?

    public init(id: String, agentId: String, toolCallId: String? = nil, origin: Origin, security: Bool = false, kind: Kind, category: Category = .general,
                severity: Severity = .normal, urgency: Urgency = .normal, blocking: Bool = false, topLabel: String, title: String, bodyMarkdown: String? = nil,
                document: GenUIRenderDocument? = nil, actions: [Action] = [], createdAt: Double, expiresAt: Double? = nil, onTimeout: Timeout? = nil,
                canAnswer: Bool = true, status: Status = .pending, outcome: String? = nil, response: Response? = nil, resolution: String? = nil, route: Route = .toolResult,
                serverAction: (type: String, params: [String: JSONValue])? = nil, version: String? = nil) {
        self.id = id
        self.agentId = agentId
        self.toolCallId = toolCallId
        self.origin = origin
        self.security = security
        self.kind = kind
        self.category = category
        self.severity = severity
        self.urgency = urgency
        self.blocking = blocking
        self.topLabel = topLabel
        self.title = title
        self.bodyMarkdown = bodyMarkdown
        self.document = document
        self.actions = actions
        self.createdAt = createdAt
        self.expiresAt = expiresAt
        self.onTimeout = onTimeout
        self.canAnswer = canAnswer
        self.status = status
        self.outcome = outcome
        self.response = response
        self.resolution = resolution
        self.route = route
        self.serverAction = serverAction
        self.version = version
    }

    public static func == (a: Self, b: Self) -> Bool {
        a.id == b.id && a.agentId == b.agentId && a.toolCallId == b.toolCallId && a.origin == b.origin && a.security == b.security && a.kind == b.kind
            && a.category == b.category && a.severity == b.severity && a.urgency == b.urgency && a.blocking == b.blocking && a.topLabel == b.topLabel
            && a.title == b.title && a.bodyMarkdown == b.bodyMarkdown && a.document == b.document && a.actions == b.actions && a.createdAt == b.createdAt
            && a.expiresAt == b.expiresAt && a.onTimeout == b.onTimeout && a.canAnswer == b.canAnswer && a.status == b.status && a.outcome == b.outcome && a.response == b.response
            && a.resolution == b.resolution && a.route == b.route && a.serverAction?.type == b.serverAction?.type
            && a.serverAction?.params == b.serverAction?.params && a.version == b.version
    }

    /// Happy's own security prompt: raised by the server's code and marked
    /// so. Nothing an agent sends reaches this, whatever its words say.
    public var trusted: Bool { origin == .system && security }

    public var isPending: Bool { status == .pending }

    /// Reads the wire's form; nil without the fields every form has. An
    /// unknown kind, category, severity or style reads as the generic one.
    public init?(json: JSONValue) {
        guard let id = json["id"]?.stringValue, let agentId = json["agentId"]?.stringValue, let title = json["title"]?.stringValue,
              let createdAt = json["createdAt"]?.numberValue else { return nil }
        let origin = Origin(rawValue: json["origin"]?.stringValue ?? "") ?? .agent
        var response: Response?
        if let answer = json["response"], answer.objectValue != nil {
            let who = answer["answeredBy"].flatMap { who -> (String, String)? in
                guard let userId = who["userId"]?.stringValue else { return nil }
                return (userId, who["name"]?.stringValue ?? "")
            }
            let device = answer["device"].flatMap { device -> Device? in
                guard let deviceId = device["deviceId"]?.stringValue else { return nil }
                return Device(deviceId: deviceId, platform: Device.Platform(rawValue: device["platform"]?.stringValue ?? "") ?? .unknown,
                              appVersion: device["appVersion"]?.stringValue ?? "", name: device["name"]?.stringValue)
            }
            response = Response(action: answer["action"]?.stringValue ?? "", values: answer["values"]?.objectValue ?? [:],
                                by: Response.By(rawValue: answer["by"]?.stringValue ?? "") ?? .person, answeredBy: who,
                                answeredAt: answer["answeredAt"]?.numberValue ?? 0, device: device)
        }
        let timeout = json["onTimeout"].flatMap { timeout -> Timeout? in
            guard let action = timeout["action"]?.stringValue.flatMap(Timeout.Action.init(rawValue:)) else { return nil }
            return Timeout(action: action, values: timeout["values"]?.objectValue)
        }
        var document = json["document"].flatMap(GenUIRenderDocument.parse)
        var actions = (json["actions"]?.arrayValue ?? []).compactMap { action -> Action? in
            guard let id = action["id"]?.stringValue, let label = action["label"]?.stringValue else { return nil }
            return Action(id: id, label: label, style: Action.Style(rawValue: action["style"]?.stringValue ?? "") ?? .secondary)
        }
        // An old handbook review: its pages are in effect already, so nothing in it applies
        // them, and its "Reject", which undoes nothing, only closes it.
        if Kind(json["kind"]?.stringValue) == .handbookApply {
            document = document?.removing("apply").relabeling("reject", L.native_todos_dismiss)
            actions = actions.filter { $0.id != "apply" }.map { $0.id == "reject" ? Action(id: $0.id, label: L.native_todos_dismiss, style: $0.style) : $0 }
        }
        self.init(
            id: id, agentId: agentId, toolCallId: json["toolCallId"]?.stringValue, origin: origin,
            // The server sends it only with `system`; a stray one is dropped.
            security: origin == .system && json["security"]?.boolValue == true,
            kind: Kind(json["kind"]?.stringValue),
            category: Category(rawValue: json["category"]?.stringValue ?? "") ?? .general,
            severity: Severity(rawValue: json["severity"]?.stringValue ?? "") ?? .normal,
            urgency: Urgency(rawValue: json["urgency"]?.stringValue ?? "") ?? .normal,
            blocking: json["blocking"]?.boolValue ?? false,
            topLabel: json["topLabel"]?.stringValue ?? "", title: title, bodyMarkdown: json["bodyMarkdown"]?.stringValue,
            document: document,
            actions: actions,
            createdAt: createdAt, expiresAt: json["expiresAt"]?.numberValue, onTimeout: timeout,
            canAnswer: json["canAnswer"]?.boolValue ?? true,
            // A status this phone doesn't know is closed, never pending.
            status: Status(rawValue: json["status"]?.stringValue ?? "") ?? .canceled,
            outcome: json["outcome"]?.stringValue, response: response, resolution: json["resolution"]?["reason"]?.stringValue,
            route: Route(rawValue: json["route"]?.stringValue ?? "") ?? .toolResult,
            serverAction: json["serverAction"].flatMap { action in
                action["type"]?.stringValue.map { ($0, action["params"]?.objectValue ?? [:]) }
            },
            version: json["version"]?.stringValue
        )
    }
}

/// What the chat list shows for a conversation with forms waiting
/// (`PendingSummary`, contract 4.2): the first form's label, how many,
/// and how loud.
public struct FormSummary: Equatable, Sendable {
    public var agentId: String
    public var count: Int
    public var severity: FormRequest.Severity
    public var urgent: Bool
    public var blocking: Bool
    /// Happy's own security prompt is among them.
    public var security: Bool
    public var topLabel: String
    public var earliestExpiresAt: Double?
    public var formIds: [String]

    public init(agentId: String, count: Int, severity: FormRequest.Severity, urgent: Bool, blocking: Bool, security: Bool, topLabel: String,
                earliestExpiresAt: Double? = nil, formIds: [String] = []) {
        self.agentId = agentId
        self.count = count
        self.severity = severity
        self.urgent = urgent
        self.blocking = blocking
        self.security = security
        self.topLabel = topLabel
        self.earliestExpiresAt = earliestExpiresAt
        self.formIds = formIds
    }

    public init?(json: JSONValue) {
        guard let agentId = json["agentId"]?.stringValue, let count = json["count"]?.numberValue, count > 0 else { return nil }
        self.init(agentId: agentId, count: Int(count), severity: FormRequest.Severity(rawValue: json["severity"]?.stringValue ?? "") ?? .normal,
                  urgent: json["urgent"]?.boolValue ?? false, blocking: json["blocking"]?.boolValue ?? false,
                  security: json["security"]?.boolValue ?? false, topLabel: json["topLabel"]?.stringValue ?? "",
                  earliestExpiresAt: json["earliestExpiresAt"]?.numberValue,
                  formIds: json["formIds"]?.arrayValue?.compactMap(\.stringValue) ?? [])
    }

    /// The summary the server would send for `forms`, the pending ones in
    /// tray order; nil when none is pending.
    public init?(agentId: String, forms: [FormRequest]) {
        let pending = FormOrder.tray(forms)
        guard let first = pending.first else { return nil }
        self.init(agentId: agentId, count: pending.count, severity: pending.map(\.severity).min() ?? .normal,
                  urgent: pending.contains { $0.urgency == .urgent }, blocking: pending.contains(where: \.blocking),
                  security: pending.contains(where: \.trusted), topLabel: first.topLabel,
                  earliestExpiresAt: pending.compactMap(\.expiresAt).min(), formIds: pending.map(\.id))
    }
}

/// The answer as the phone sends it (`POST /v0/forms/{id}/answer`).
public struct FormAnswer: Equatable, Sendable {
    /// The same on every try of one answer, so a retry is taken once.
    public var answerId: String
    /// The submit element's id, or a `submitOnPick` select's input key.
    public var action: String
    public var values: [String: JSONValue]
    /// A `secret` form's value: sent once, never stored or shown.
    public var secret: String?
    public var device: FormRequest.Device

    public init(answerId: String = UUID().uuidString, action: String, values: [String: JSONValue], secret: String? = nil, device: FormRequest.Device) {
        self.answerId = answerId
        self.action = action
        self.values = values
        self.secret = secret
        self.device = device
    }

    public var body: JSONValue {
        var body: [String: JSONValue] = ["answerId": .string(answerId), "action": .string(action), "values": .object(values)]
        if let secret { body["secret"] = .string(secret) }
        return .object(body)
    }

    public var headers: [String: String] {
        var headers = ["X-Happy-Device-Id": device.deviceId, "X-Happy-Platform": device.platform.rawValue, "X-Happy-App-Version": device.appVersion]
        if let name = device.name { headers["X-Happy-Device-Name"] = name }
        return headers
    }
}

/// What a tool call says of the GenUI Forms request it raised (v1.2
/// `formRef`): enough for its one-line record while the form itself is
/// the tray's. Its status and outcome are as of the message's read; a
/// `form.*` event since then says more (`FormInbox`).
public struct FormRef: Equatable, Sendable, Codable {
    public var formId: String
    public var kind: String?
    public var title: String?
    /// `pending`, `answered`, `expired`, `canceled` or `superseded`.
    public var status: String?
    /// The server's word for how it went: `approved`, `denied`, ….
    public var outcome: String?

    public init(formId: String, kind: String? = nil, title: String? = nil, status: String? = nil, outcome: String? = nil) {
        self.formId = formId
        self.kind = kind
        self.title = title
        self.status = status
        self.outcome = outcome
    }

    public var isPending: Bool { status == nil || status == FormRequest.Status.pending.rawValue }
}
