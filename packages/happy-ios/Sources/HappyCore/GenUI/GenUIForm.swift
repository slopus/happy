import Foundation
import HappyWire

// Gen UI forms (the cluster's `docs/genui/FORMS.md`): a card of `input`
// elements sent once by a `submit` action. The card is the tool call's own
// (`gen_ui`), and the form's state, open or answered, is the call's, from
// the server: never this phone's.

/// One field of a form: the `input` primitive, its authoring props as the
/// compiler resolved them. Its answer is keyed by `name`.
public struct GenUIInput: Equatable, Sendable {
    public enum Kind: String, Equatable, Sendable, GenUIEnum {
        case text, multiline, email, url, number, date, toggle, select

        /// Answered by typing (`date` through its picker).
        public var typed: Bool { self != .toggle && self != .select }
    }

    public enum Layout: String, Equatable, Sendable, GenUIEnum { case list, chips, dropdown, cards }

    public struct Option: Equatable, Sendable {
        public var value: String
        public var label: String
        public var description: String?
        public var icon: String?
        public var image: GenUIImage?

        public init(value: String, label: String, description: String? = nil, icon: String? = nil, image: GenUIImage? = nil) {
            self.value = value
            self.label = label
            self.description = description
            self.icon = icon
            self.image = image
        }
    }

    /// The free-form answer a select offers past its options.
    public struct Other: Equatable, Sendable {
        public var label: String
        public var placeholder: String?

        public init(label: String = "Other", placeholder: String? = nil) {
            self.label = label
            self.placeholder = placeholder
        }
    }

    public static let maxLength = 20_000

    public var name: String
    public var label: String
    public var help: String?
    public var required: Bool
    public var kind: Kind
    public var placeholder: String?
    /// A typed field's starting text, `number`'s as a decimal string.
    public var defaultText: String?
    public var defaultOn: Bool
    /// A select's options picked at first.
    public var defaultSelected: [String]
    public var minLength: Int?
    public var maxLength: Int?
    /// `number`'s bounds, or how many a multiple select takes.
    public var min: Double?
    public var max: Double?
    /// A toggle's second line.
    public var description: String?
    public var options: [Option]
    public var multiple: Bool
    public var layout: Layout
    public var other: Other?
    public var submitOnPick: Bool

    public init(name: String, label: String, kind: Kind, help: String? = nil, required: Bool = false, placeholder: String? = nil, defaultText: String? = nil,
                defaultOn: Bool = false, defaultSelected: [String] = [], minLength: Int? = nil, maxLength: Int? = nil, min: Double? = nil, max: Double? = nil,
                description: String? = nil, options: [Option] = [], multiple: Bool = false, layout: Layout? = nil, other: Other? = nil, submitOnPick: Bool = false) {
        self.name = name
        self.label = label
        self.kind = kind
        self.help = help
        self.required = required
        self.placeholder = placeholder
        self.defaultText = defaultText
        self.defaultOn = defaultOn
        self.defaultSelected = defaultSelected
        self.minLength = minLength
        self.maxLength = maxLength
        self.min = min
        self.max = max
        self.description = description
        self.options = options
        self.multiple = multiple
        self.layout = layout ?? (options.count > 8 ? .dropdown : .list)
        self.other = other
        self.submitOnPick = submitOnPick
    }

    public static func isName(_ name: String) -> Bool {
        name.wholeMatch(of: /[a-z][a-z0-9_]{0,63}/) != nil
    }

    /// Never fails past a missing `name`, `label` or `kind`, an unknown
    /// kind (a newer client's field, which this one can't answer) or a
    /// select with no options: those drop the element.
    init?(_ props: JSONValue) {
        guard let name = props["name"]?.stringValue, Self.isName(name), let label = props["label"]?.stringValue,
              let kind = Kind(props["kind"]) else { return nil }
        let options = (props["options"]?.arrayValue ?? []).prefix(50).compactMap { json -> Option? in
            guard let value = json["value"]?.stringValue, let label = json["label"]?.stringValue else { return nil }
            return Option(value: value, label: label, description: json["description"]?.stringValue, icon: json["icon"]?.stringValue,
                          image: json["image"].flatMap { GenUIImage($0) })
        }
        guard kind != .select || !options.isEmpty else { return nil }
        var other: Other?
        if let json = props["other"], json.objectValue != nil {
            let label = json["label"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } ?? "Other"
            other = Other(label: label, placeholder: json["placeholder"]?.stringValue)
        }
        let defaults = props["default"]
        let multiple = kind == .select && (props["multiple"]?.boolValue ?? false)
        var layout = Layout(props["layout"])
        // A dropdown picks one.
        if multiple, layout == .dropdown { layout = .list }
        let int: (String) -> Int? = { props[$0]?.numberValue.flatMap { $0.isFinite ? Int(exactly: $0.rounded()) : nil } }
        self.init(
            name: name, label: label, kind: kind, help: props["help"]?.stringValue, required: props["required"]?.boolValue ?? false,
            placeholder: props["placeholder"]?.stringValue, defaultText: defaults?.stringValue ?? defaults?.numberValue.map(Self.decimal),
            defaultOn: defaults?.boolValue ?? false,
            defaultSelected: defaults?.stringValue.map { [$0] } ?? defaults?.arrayValue?.compactMap(\.stringValue) ?? [],
            minLength: int("minLength"), maxLength: int("maxLength"),
            min: props["min"]?.numberValue.flatMap { $0.isFinite ? $0 : nil }, max: props["max"]?.numberValue.flatMap { $0.isFinite ? $0 : nil },
            description: props["description"]?.stringValue, options: options, multiple: multiple, layout: layout,
            other: kind == .select ? other : nil,
            // Picking submits only a single choice with nothing to type.
            submitOnPick: kind == .select && !multiple && other == nil && (props["submitOnPick"]?.boolValue ?? false)
        )
    }

    static func decimal(_ value: Double) -> String {
        value.rounded() == value && abs(value) < 1e15 ? String(Int64(value)) : String(value)
    }

    /// What it holds before anyone answers.
    public var initial: GenUIFormValue {
        switch kind {
        case .toggle: return .toggle(defaultOn)
        case .select:
            let known = Set(options.map(\.value))
            let picked = defaultSelected.filter(known.contains)
            return .select(selected: multiple ? picked : Array(picked.prefix(1)), other: nil)
        default: return .text(defaultText ?? "")
        }
    }

    /// The option's label, or the value itself for one it doesn't list.
    public func label(of value: String) -> String {
        options.first { $0.value == value }?.label ?? value
    }
}

/// One field's answer as it is edited and shown.
public enum GenUIFormValue: Equatable, Sendable {
    /// A typed field, `number` and `date` included, as typed.
    case text(String)
    case toggle(Bool)
    /// The options picked, and the free-form answer: nil when "Other"
    /// isn't picked, its text (empty at first) when it is.
    case select(selected: [String], other: String?)

    public var text: String? { if case .text(let text) = self { text } else { nil } }
    public var isOn: Bool { if case .toggle(true) = self { true } else { false } }
    public var selected: [String] { if case .select(let selected, _) = self { selected } else { [] } }
    public var other: String? { if case .select(_, let other) = self { other } else { nil } }

    /// The answer as the server takes it (FORMS.md "What the agent gets
    /// back"): text as typed, an empty field `null`; a toggle a boolean; a
    /// select `{selected, other}`, always.
    public func json(for input: GenUIInput) -> JSONValue {
        switch (input.kind, self) {
        case (.toggle, _): return .bool(isOn)
        case (.select, _):
            let other = self.other.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
            return .object(["selected": .array(selected.map(JSONValue.string)), "other": other.map(JSONValue.string) ?? .null])
        default:
            let text = self.text ?? ""
            return text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? .null : .string(text)
        }
    }

    /// A submitted answer read back for `input`; nil for one it can't hold.
    public init?(_ json: JSONValue, for input: GenUIInput) {
        switch input.kind {
        case .toggle:
            guard let on = json.boolValue else { return nil }
            self = .toggle(on)
        case .select:
            // A bare value or a list of them, as a submit action's fixed `values` may give.
            if let value = json.stringValue { self = .select(selected: [value], other: nil); return }
            if let list = json.arrayValue { self = .select(selected: list.compactMap(\.stringValue), other: nil); return }
            guard json.objectValue != nil else { return nil }
            self = .select(selected: json["selected"]?.arrayValue?.compactMap(\.stringValue) ?? [], other: json["other"]?.stringValue)
        default:
            switch json {
            case .null: self = .text("")
            case .string(let text): self = .text(text)
            case .number(let number): self = .text(GenUIInput.decimal(number))
            default: return nil
            }
        }
    }
}

/// Why a field can't be sent as it is: marked under it, in place.
public enum GenUIFormIssue: Equatable, Sendable {
    case required
    /// A required toggle that is off.
    case mustAccept
    case tooShort(Int)
    case tooLong(Int)
    case email
    case url
    case number
    case tooSmall(Double)
    case tooLarge(Double)
    case date
    /// "Other" picked with nothing typed.
    case otherEmpty
    case tooFew(Int)
    case tooMany(Int)
    /// The server's words for it (a `422`).
    case server(String)
}

/// The client's checks (FORMS.md "The submit action"): required, lengths,
/// kinds, `min`/`max`. The server checks again; this only saves a trip.
public enum GenUIFormCheck {
    public static func issue(_ input: GenUIInput, _ value: GenUIFormValue) -> GenUIFormIssue? {
        switch input.kind {
        case .toggle:
            return input.required && !value.isOn ? .mustAccept : nil
        case .select:
            let other = value.other
            if let other, other.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .otherEmpty }
            let count = value.selected.count + (other == nil ? 0 : 1)
            if count == 0 { return input.required || (input.multiple && (input.min ?? 0) >= 1) ? .required : nil }
            if input.multiple, let min = input.min, count < Int(min) { return .tooFew(Int(min)) }
            if input.multiple, let max = input.max, count > Int(max) { return .tooMany(Int(max)) }
            return nil
        default:
            let text = value.text ?? ""
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { return input.required ? .required : nil }
            switch input.kind {
            case .number:
                guard let number = number(trimmed) else { return .number }
                if let min = input.min, number < min { return .tooSmall(min) }
                if let max = input.max, number > max { return .tooLarge(max) }
                return nil
            case .date:
                return date(trimmed) == nil ? .date : nil
            default:
                let count = text.count
                if let min = input.minLength, count < min { return .tooShort(min) }
                if count > Swift.min(input.maxLength ?? GenUIInput.maxLength, GenUIInput.maxLength) { return .tooLong(Swift.min(input.maxLength ?? GenUIInput.maxLength, GenUIInput.maxLength)) }
                if input.kind == .email, !email(trimmed) { return .email }
                if input.kind == .url, !url(trimmed) { return .url }
                return nil
            }
        }
    }

    /// Every field that can't be sent, by name.
    public static func issues(_ inputs: [GenUIInput], _ values: [String: GenUIFormValue]) -> [String: GenUIFormIssue] {
        var issues: [String: GenUIFormIssue] = [:]
        for input in inputs {
            if let issue = issue(input, values[input.name] ?? input.initial) { issues[input.name] = issue }
        }
        return issues
    }

    /// A decimal as typed: digits, one point, an optional leading minus.
    public static func number(_ text: String) -> Double? {
        guard text.wholeMatch(of: /-?([0-9]+(\.[0-9]*)?|\.[0-9]+)/) != nil, let value = Double(text), value.isFinite else { return nil }
        return value
    }

    public static func email(_ text: String) -> Bool {
        text.wholeMatch(of: /[^\s@]+@[^\s@]+\.[^\s@]+/) != nil
    }

    public static func url(_ text: String) -> Bool {
        guard let url = URLComponents(string: text), let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = url.host, !host.isEmpty, !text.contains(where: \.isWhitespace) else { return false }
        return true
    }

    /// A real calendar day as `YYYY-MM-DD`.
    public static func date(_ text: String) -> DateComponents? {
        guard let match = text.wholeMatch(of: /([0-9]{4})-([0-9]{2})-([0-9]{2})/),
              let year = Int(match.1), let month = Int(match.2), let day = Int(match.3) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let components = DateComponents(year: year, month: month, day: day)
        guard let date = calendar.date(from: components),
              calendar.dateComponents([.year, .month, .day], from: date) == components else { return nil }
        return components
    }
}

/// A form's state as the server keeps it with its tool call (`form` beside
/// the call's `presentation`), kept current by `message.updated`.
public struct GenUIFormState: Equatable, Sendable, Codable {
    public enum Mode: String, Equatable, Sendable, Codable {
        /// The call waits for the answer.
        case wait
        /// The answer comes later, as a message.
        case background
    }

    public enum State: String, Equatable, Sendable, Codable {
        case open, submitted, expired, cancelled
    }

    public struct Submission: Equatable, Sendable, Codable {
        /// The render key of the element that sent it: a `submit` button
        /// or press, or a `submitOnPick` select itself.
        public var element: String?
        public var values: [String: JSONValue]
        public var userId: String?
        public var at: Double

        public init(element: String?, values: [String: JSONValue], userId: String? = nil, at: Double) {
            self.element = element
            self.values = values
            self.userId = userId
            self.at = at
        }

        private enum CodingKeys: String, CodingKey { case element, values, userId, at }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            element = try? c.decodeIfPresent(String.self, forKey: .element)
            values = (try? c.decodeIfPresent([String: JSONValue].self, forKey: .values)) ?? [:]
            userId = try? c.decodeIfPresent(String.self, forKey: .userId)
            at = (try? c.decodeIfPresent(Double.self, forKey: .at)) ?? 0
        }
    }

    public var mode: Mode
    public var state: State
    public var expiresAt: Double?
    public var submission: Submission?

    public init(mode: Mode = .background, state: State, expiresAt: Double? = nil, submission: Submission? = nil) {
        self.mode = mode
        self.state = state
        self.expiresAt = expiresAt
        self.submission = submission
    }

    private enum CodingKeys: String, CodingKey { case mode, state, expiresAt, submission }

    /// A mode or state this client doesn't know reads as `background`, and
    /// as closed (`cancelled`): never as open, which would offer a submit
    /// the server may refuse.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        mode = (try? c.decodeIfPresent(String.self, forKey: .mode)).flatMap { $0.flatMap(Mode.init(rawValue:)) } ?? .background
        state = State(rawValue: try c.decode(String.self, forKey: .state)) ?? .cancelled
        expiresAt = try? c.decodeIfPresent(Double.self, forKey: .expiresAt)
        submission = try? c.decodeIfPresent(Submission.self, forKey: .submission)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(mode, forKey: .mode)
        try c.encode(state, forKey: .state)
        try c.encode(expiresAt, forKey: .expiresAt)
        try c.encode(submission, forKey: .submission)
    }

    public var isOpen: Bool { state == .open }

    /// Of two states of one form, the one further along: a form only goes
    /// from open to closed, so a closed one is never undone by an open one
    /// read late.
    public static func latest(_ a: GenUIFormState?, _ b: GenUIFormState?) -> GenUIFormState? {
        guard let a else { return b }
        guard let b else { return a }
        if a.isOpen != b.isOpen { return a.isOpen ? b : a }
        return (b.submission?.at ?? 0) > (a.submission?.at ?? 0) ? b : a
    }
}

/// The message the person's answer to a non-blocking form is delivered
/// as (`metadata.genUiForm`): the agent reads its text, the transcript
/// shows a compact row.
public struct GenUIFormAnswer: Equatable, Sendable, Codable {
    public var agentId: String
    public var callId: String
    public var status: String
    public var element: String?
    public var values: [String: JSONValue]
    public var submittedBy: String?
    public var at: Double

    public init(agentId: String, callId: String, status: String = "submitted", element: String? = nil, values: [String: JSONValue] = [:],
                submittedBy: String? = nil, at: Double = 0) {
        self.agentId = agentId
        self.callId = callId
        self.status = status
        self.element = element
        self.values = values
        self.submittedBy = submittedBy
        self.at = at
    }

    private enum CodingKeys: String, CodingKey { case toolCall, status, element, values, submittedBy, at }
    private enum ToolCallKeys: String, CodingKey { case agentId, callId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let call = try c.nestedContainer(keyedBy: ToolCallKeys.self, forKey: .toolCall)
        agentId = try call.decode(String.self, forKey: .agentId)
        callId = try call.decode(String.self, forKey: .callId)
        status = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? "submitted"
        element = try? c.decodeIfPresent(String.self, forKey: .element)
        values = (try? c.decodeIfPresent([String: JSONValue].self, forKey: .values)) ?? [:]
        submittedBy = try? c.decodeIfPresent(String.self, forKey: .submittedBy)
        at = (try? c.decodeIfPresent(Double.self, forKey: .at)) ?? 0
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        var call = c.nestedContainer(keyedBy: ToolCallKeys.self, forKey: .toolCall)
        try call.encode(agentId, forKey: .agentId)
        try call.encode(callId, forKey: .callId)
        try c.encode(status, forKey: .status)
        try c.encodeIfPresent(element, forKey: .element)
        try c.encode(values, forKey: .values)
        try c.encodeIfPresent(submittedBy, forKey: .submittedBy)
        try c.encode(at, forKey: .at)
    }
}

extension GenUIRenderDocument {
    /// The document's form fields, in document order: every `input` from
    /// the root, as drawn (FORMS.md: a document holds one form).
    public var inputs: [(key: String, input: GenUIInput)] {
        guard let tree = tree() else { return [] }
        var found: [(String, GenUIInput)] = []
        func walk(_ node: GenUINode) {
            switch node.kind {
            case .input(let input): found.append((node.key, input))
            case .box(_, let children), .grid(_, let children), .scroll(_, _, let children), .press(_, let children): children.forEach(walk)
            case .switcher(let compact, let regular):
                // Both branches hold the same fields; the compact one is read.
                if let branch = compact ?? regular { walk(branch) }
            default: break
            }
        }
        walk(tree)
        var names = Set<String>()
        // A name given twice answers once, as first drawn.
        return found.filter { names.insert($0.1.name).inserted }
    }

    /// Whether the document is a form: an `input` or a `submit` in it.
    public var isForm: Bool {
        elements.values.contains { $0["type"]?.stringValue == "input" || $0["props"]?["action"]?["type"]?.stringValue == "submit" }
    }
}

/// One answer on its way: its retry key, the same on every try of it.
public struct GenUIFormSubmission: Equatable, Sendable {
    public var agentId: String
    public var callId: String
    public var id: String
    /// The render key of what sent it.
    public var element: String
    /// Every input's answer, by name; never a submit's fixed `values`.
    public var values: [String: JSONValue]

    public init(agentId: String, callId: String, id: String = ClientID.make(), element: String, values: [String: JSONValue]) {
        self.agentId = agentId
        self.callId = callId
        self.id = id
        self.element = element
        self.values = values
    }

    public var path: String { "/v0/agents/\(AgentClient.escape(agentId))/tool-calls/\(AgentClient.escape(callId))/form" }

    public var body: JSONValue {
        .object(["id": .string(id), "element": .string(element), "values": .object(values)])
    }
}

/// What the server answered an answer.
public enum GenUIFormReply: Equatable, Sendable {
    /// `200`: taken; the form as it is now.
    case taken(GenUIFormState)
    /// `409`: already answered, expired or cancelled; the form as it is.
    case closed(GenUIFormState)
    /// `422`: these fields, by name, with the server's words.
    case invalid([String: String])
    /// Refused another way (`403`, `404`, another 4xx).
    case refused(code: String, message: String?)
    /// Never reached it, or it failed (5xx): tried again under the same ID.
    case failed

    static func of(status: Int, body: Data) -> GenUIFormReply {
        let json = try? JSONValue.decode(body)
        let form = json?["form"].flatMap { try? JSONDecoder().decode(GenUIFormState.self, from: JSONEncoder().encode($0)) }
        switch status {
        case 200..<300: return form.map(GenUIFormReply.taken) ?? .failed
        case 409:
            if let form { return .closed(form) }
            return .refused(code: json?["code"]?.stringValue ?? "conflict", message: json?["error"]?.stringValue)
        case 422:
            var fields: [String: String] = [:]
            for field in json?["fields"]?.arrayValue ?? [] {
                guard let name = field["name"]?.stringValue else { continue }
                fields[name] = field["message"]?.stringValue ?? ""
            }
            if fields.isEmpty { return .refused(code: json?["code"]?.stringValue ?? "invalid", message: json?["error"]?.stringValue) }
            return .invalid(fields)
        case 500...: return .failed
        default:
            let nested = json?["error"]?.objectValue
            return .refused(code: json?["code"]?.stringValue ?? nested?["code"]?.stringValue ?? "http_\(status)",
                            message: json?["error"]?.stringValue ?? nested?["message"]?.stringValue)
        }
    }
}

extension AgentClient {
    /// `POST /v0/agents/:agentId/tool-calls/:callId/form`. The server reads
    /// the form from the recorded card and checks every value; its `409`
    /// and `422` carry what this client shows, so they are read, not thrown.
    public func submitForm(_ submission: GenUIFormSubmission) async -> GenUIFormReply {
        do {
            let body = try JSONEncoder().encode(submission.body)
            let response = try await transport.request(method: "POST", path: submission.path, credential: token, body: body, headers: [:], category: .query)
            if response.status == 401 { return .refused(code: "revoked", message: nil) }
            return GenUIFormReply.of(status: response.status, body: response.body)
        } catch {
            return .failed
        }
    }
}

/// Each form's answer on one client: one ID for every try of it, one
/// request at a time. A failed try is tried again after each of `delays`;
/// past them, the next call tries again under the same ID. Only a `422`,
/// which stored nothing, lets the next answer take a new ID.
public actor GenUIFormSubmissions {
    private struct Key: Hashable { var agentId: String; var callId: String }

    private let delays: [Duration]
    private var ids: [Key: String] = [:]
    private var running: [Key: Task<GenUIFormReply, Never>] = [:]

    public init(delays: [Duration] = [.seconds(1), .seconds(3), .seconds(10)]) {
        self.delays = delays
    }

    /// Sends the answer; a call while one runs waits for that one.
    public func submit(agentId: String, callId: String, element: String, values: [String: JSONValue], via client: AgentClient) async -> GenUIFormReply {
        let key = Key(agentId: agentId, callId: callId)
        if let running = running[key] { return await running.value }
        let id = ids[key] ?? ClientID.make()
        ids[key] = id
        let submission = GenUIFormSubmission(agentId: agentId, callId: callId, id: id, element: element, values: values)
        let delays = delays
        let task = Task { () -> GenUIFormReply in
            var reply = GenUIFormReply.failed
            for attempt in 0...delays.count {
                reply = await client.submitForm(submission)
                guard reply == .failed, attempt < delays.count, !Task.isCancelled else { return reply }
                try? await Task.sleep(for: delays[attempt])
            }
            return reply
        }
        running[key] = task
        let reply = await task.value
        running[key] = nil
        if case .invalid = reply { ids[key] = nil }
        return reply
    }
}
