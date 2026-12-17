import Foundation
import HappyWire

/// What automata read and write on the server, so a fixture can stand in
/// for it (`AutomataLibrary`, `AutomatonCanvasFeed`).
public protocol AutomataRoutes: Sendable {
    /// `GET /v0/automata`, archived ones too, oldest first.
    func automata() async throws -> [AutomataWire.Automaton]
    func automaton(_ id: String) async throws -> AutomataWire.Automaton
    func canvas(_ automatonId: String) async throws -> AutomataWire.Canvas
    /// One widget whole: a `genui` widget's render, a `markdown` one's text.
    func canvasWidget(_ automatonId: String, _ widgetId: String) async throws -> AutomataWire.Widget
    /// Answers a `genui` widget's form for the widget version seen.
    func submitCanvasForm(_ automatonId: String, widgetId: String, submission: AutomataWire.FormSubmission) async -> AutomataWire.FormReply
}

extension AutomataWire {
    /// A person's answer to a canvas widget's form: one `id` for every try.
    public struct FormSubmission: Equatable, Sendable {
        public var id: String
        public var element: String
        public var values: [String: JSONValue]
        /// The widget's version the person saw.
        public var version: String

        public init(id: String = ClientID.make(), element: String, values: [String: JSONValue], version: String) {
            self.id = id; self.element = element; self.values = values; self.version = version
        }

        public var body: JSONValue {
            .object(["id": .string(id), "element": .string(element), "values": .object(values), "version": .string(version)])
        }
    }

    /// What the server answered a canvas form.
    public enum FormReply: Equatable, Sendable {
        /// `200`: taken; the widget as it is now, its form submitted.
        case taken(Widget)
        /// `409` with a form: answered already; the widget as it is.
        case answered(Widget)
        /// `409` without one: its agent replaced the widget; show the new one.
        case replaced(Widget)
        /// `422`: these fields, by name, with the server's words.
        case invalid([String: String])
        /// `404` or another refusal.
        case refused(code: String, message: String?)
        /// Never reached it, or 5xx: may go again under the same ID.
        case failed

        static func of(status: Int, body: Data) -> FormReply {
            let json = try? JSONValue.decode(body)
            let widget = json?["widget"].flatMap(Widget.decode)
            switch status {
            case 200..<300: return widget.map(FormReply.taken) ?? .failed
            case 409:
                guard let widget else { return .refused(code: json?["code"]?.stringValue ?? "conflict", message: json?["error"]?.stringValue) }
                return json?["form"]?.objectValue != nil ? .answered(widget) : .replaced(widget)
            case 422:
                var fields: [String: String] = [:]
                for field in json?["fields"]?.arrayValue ?? [] {
                    guard let name = field["name"]?.stringValue else { continue }
                    fields[name] = field["message"]?.stringValue ?? ""
                }
                return fields.isEmpty ? .refused(code: json?["code"]?.stringValue ?? "invalid", message: json?["error"]?.stringValue) : .invalid(fields)
            case 500...: return .failed
            default: return .refused(code: json?["code"]?.stringValue ?? "http_\(status)", message: json?["error"]?.stringValue)
            }
        }
    }

    /// The routes a canvas's bytes are read from: a `genui` widget's
    /// picture `n`, an `html` widget's page and a `file` widget's bytes.
    public enum Paths {
        static func automaton(_ id: String) -> String { "/v0/automata/\(AgentClient.escape(id))" }
        public static func avatar(_ automatonId: String) -> String { automaton(automatonId) + "/avatar" }
        public static func widget(_ automatonId: String, _ widgetId: String) -> String {
            automaton(automatonId) + "/canvas/widgets/\(AgentClient.escape(widgetId))"
        }
        public static func media(_ automatonId: String, _ widgetId: String, _ index: Int) -> String { widget(automatonId, widgetId) + "/media/\(index)" }
        public static func html(_ automatonId: String, _ widgetId: String) -> String { widget(automatonId, widgetId) + "/html" }
        public static func file(_ automatonId: String, _ widgetId: String) -> String { widget(automatonId, widgetId) + "/file" }
        /// An activity of the automaton's tree, which an `activity` widget shows.
        public static func activity(_ activityId: String) -> String { "/v0/activities/\(AgentClient.escape(activityId))" }
        public static func activityMedia(_ activityId: String, _ index: Int) -> String { activity(activityId) + "/media/\(index)" }
    }
}

extension AgentClient: AutomataRoutes {
    public func automata() async throws -> [AutomataWire.Automaton] {
        struct Page: Decodable { var automata: [Lossy<AutomataWire.Automaton>] }
        return try await decode(Page.self, "GET", "/v0/automata").automata.compactMap(\.value)
    }

    public func automaton(_ id: String) async throws -> AutomataWire.Automaton {
        struct One: Decodable { var automaton: AutomataWire.Automaton }
        return try await decode(One.self, "GET", AutomataWire.Paths.automaton(id)).automaton
    }

    public func canvas(_ automatonId: String) async throws -> AutomataWire.Canvas {
        AutomataWire.Canvas.decode(try await decode(JSONValue.self, "GET", AutomataWire.Paths.automaton(automatonId) + "/canvas"))
    }

    public func canvasWidget(_ automatonId: String, _ widgetId: String) async throws -> AutomataWire.Widget {
        let value = try await decode(JSONValue.self, "GET", AutomataWire.Paths.widget(automatonId, widgetId))
        guard let widget = value["widget"].flatMap(AutomataWire.Widget.decode) else { throw AgentClientError.invalidResponse }
        return widget
    }

    public func submitCanvasForm(_ automatonId: String, widgetId: String, submission: AutomataWire.FormSubmission) async -> AutomataWire.FormReply {
        do {
            let body = try JSONEncoder().encode(submission.body)
            let response = try await transport.request(method: "POST", path: AutomataWire.Paths.widget(automatonId, widgetId) + "/form",
                                                       credential: token, body: body, headers: [:], category: .query)
            if response.status == 401 { return .refused(code: "revoked", message: nil) }
            return AutomataWire.FormReply.of(status: response.status, body: response.body)
        } catch {
            return .failed
        }
    }

    /// An `html` widget's page as UTF-8 text, for a sandboxed web view.
    public func canvasHTML(_ automatonId: String, _ widgetId: String) async throws -> String {
        let response = try await send("GET", AutomataWire.Paths.html(automatonId, widgetId), category: .file)
        return String(decoding: response.body, as: UTF8.self)
    }

    /// A `file` widget's bytes, for the app's file viewer.
    public func canvasFile(_ automatonId: String, _ widgetId: String) async throws -> Data {
        try await send("GET", AutomataWire.Paths.file(automatonId, widgetId), category: .file).body
    }

    /// Picture `index` of a `genui` widget.
    public func canvasMedia(_ automatonId: String, _ widgetId: String, index: Int) async throws -> Data {
        try await send("GET", AutomataWire.Paths.media(automatonId, widgetId, index), category: .file).body
    }
}
