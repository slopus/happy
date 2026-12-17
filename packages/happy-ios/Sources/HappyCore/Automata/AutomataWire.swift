import Foundation
import HappyWire

/// Automata on a Happy Cloud server (happy-cluster API.md, "Automata"): an
/// identity like a bot whose chat is its root agent's own conversation,
/// shown with people's messages, its `automaton_reply` calls and its
/// `gen_ui` cards alone (`AutomatonTranscript`), and beside it a canvas of
/// widgets its agent lays out around its own card (`AutomataWire.Canvas`).
public enum AutomataWire {
    /// Where an automaton stands, as its agent last wrote it: an activity's
    /// states, outcomes and pill words. `completed` comes with an outcome.
    public struct Status: Equatable, Sendable, Codable {
        public struct Pill: Equatable, Sendable, Codable {
            public var label: String?
            public var icon: String?
            public init(label: String? = nil, icon: String? = nil) { self.label = label; self.icon = icon }
        }

        /// `ongoing`, `paused`, `blocked` or `completed`.
        public var state: String
        /// `success`, `failure` or `canceled`; nil unless `completed`.
        public var outcome: String?
        public var title: String
        public var summary: String
        public var status: Pill?
        public var updatedAt: Double
        public var agentId: String?

        public init(state: String, outcome: String? = nil, title: String, summary: String, status: Pill? = nil, updatedAt: Double, agentId: String? = nil) {
            self.state = state; self.outcome = outcome; self.title = title; self.summary = summary
            self.status = status; self.updatedAt = updatedAt; self.agentId = agentId
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            state = try c.decode(String.self, forKey: .state)
            outcome = try c.decodeIfPresent(String.self, forKey: .outcome)
            title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
            summary = (try? c.decodeIfPresent(String.self, forKey: .summary)) ?? ""
            status = try? c.decodeIfPresent(Pill.self, forKey: .status)
            updatedAt = (try? c.decodeIfPresent(Double.self, forKey: .updatedAt)) ?? 0
            agentId = try? c.decodeIfPresent(String.self, forKey: .agentId)
        }
    }

    /// The model every run of its agent uses: a setting of the automaton,
    /// changed on desktop only for now.
    public struct Model: Equatable, Sendable, Codable {
        public var providerId: String
        public var modelId: String
        public var effort: String?
        public var serviceTier: String?
    }

    public struct Avatar: Equatable, Sendable, Codable {
        public var thumbhash: String?
        public var digest: String?
    }

    /// Since when a person's message waits for its reply; cleared by its
    /// next `automaton_reply`, an empty one included.
    public struct ReplyPending: Equatable, Sendable, Codable {
        public var since: Double
        public init(since: Double) { self.since = since }
    }

    public struct Automaton: Equatable, Sendable, Codable, Identifiable {
        public var id: String
        public var name: String
        public var username: String
        public var avatar: Avatar?
        /// Its root agent, whose conversation is its chat.
        public var agentId: String
        public var createdByUser: String?
        public var status: Status
        public var model: Model?
        public var instructions: String?
        /// Absent on a server that doesn't say yet: nothing waits.
        public var replyPending: ReplyPending?
        public var version: String
        public var createdAt: Double
        public var updatedAt: Double
        public var archivedAt: Double?

        public init(id: String, name: String, username: String, avatar: Avatar? = nil, agentId: String, createdByUser: String? = nil, status: Status,
                    model: Model? = nil, instructions: String? = nil, replyPending: ReplyPending? = nil, version: String, createdAt: Double, updatedAt: Double, archivedAt: Double? = nil) {
            self.id = id; self.name = name; self.username = username; self.avatar = avatar; self.agentId = agentId
            self.createdByUser = createdByUser; self.status = status; self.model = model; self.instructions = instructions
            self.replyPending = replyPending; self.version = version; self.createdAt = createdAt; self.updatedAt = updatedAt; self.archivedAt = archivedAt
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            name = try c.decode(String.self, forKey: .name)
            username = (try? c.decodeIfPresent(String.self, forKey: .username)) ?? ""
            avatar = try? c.decodeIfPresent(Avatar.self, forKey: .avatar)
            agentId = try c.decode(String.self, forKey: .agentId)
            createdByUser = try? c.decodeIfPresent(String.self, forKey: .createdByUser)
            status = try c.decode(Status.self, forKey: .status)
            model = try? c.decodeIfPresent(Model.self, forKey: .model)
            instructions = try? c.decodeIfPresent(String.self, forKey: .instructions)
            replyPending = try? c.decodeIfPresent(ReplyPending.self, forKey: .replyPending)
            version = (try? c.decodeIfPresent(String.self, forKey: .version)) ?? ""
            createdAt = (try? c.decodeIfPresent(Double.self, forKey: .createdAt)) ?? 0
            updatedAt = (try? c.decodeIfPresent(Double.self, forKey: .updatedAt)) ?? 0
            archivedAt = try? c.decodeIfPresent(Double.self, forKey: .archivedAt)
        }

        public var isArchived: Bool { archivedAt != nil }

        /// Its picture's route; its digest (else thumbhash) tells versions apart.
        public var avatarPath: String { "/v0/automata/\(AgentClient.escape(id))/avatar" }
    }

    // MARK: Canvas

    /// What a widget shows.
    public enum Content: Equatable, Sendable {
        /// A Gen UI card drawn as an activity's, its pictures `media/<n>` at
        /// the widget's own media route. `render` is nil until read whole
        /// (an `automaton.canvas` event carries only the form).
        case genui(render: JSONValue?, images: JSONValue?, form: GenUIFormState?)
        /// One of the automaton's tree's activities, live.
        case activity(activityId: String)
        /// A page read from the widget's `…/html` route, run sandboxed.
        case html(digest: String, size: Int)
        /// Markdown; nil until read whole.
        case markdown(text: String?)
        /// A file for the app's viewer, read from `…/file`.
        case file(digest: String, name: String, mediaType: String, size: Int)
        /// A kind this app doesn't know: an empty card with its title.
        case unknown(kind: String)

        public var kind: String {
            switch self {
            case .genui: "genui"
            case .activity: "activity"
            case .html: "html"
            case .markdown: "markdown"
            case .file: "file"
            case .unknown(let kind): kind
            }
        }

        /// Whether the widget's whole content still has to be read
        /// (`GET …/canvas/widgets/{id}`).
        public var partial: Bool {
            switch self {
            case .genui(let render, _, _): render == nil
            case .markdown(let text): text == nil
            default: false
            }
        }

        static func decode(_ json: JSONValue?) -> Content {
            guard let json, let kind = json["kind"]?.stringValue else { return .unknown(kind: "") }
            switch kind {
            case "genui":
                let form = json["form"].flatMap { value -> GenUIFormState? in
                    guard value.objectValue != nil else { return nil }
                    return try? JSONDecoder().decode(GenUIFormState.self, from: JSONEncoder().encode(value))
                }
                let render = json["render"].flatMap { $0.objectValue != nil ? $0 : nil }
                return .genui(render: render, images: json["images"], form: form)
            case "activity":
                return .activity(activityId: json["activityId"]?.stringValue ?? "")
            case "html":
                return .html(digest: json["digest"]?.stringValue ?? "", size: Int(json["size"]?.numberValue ?? 0))
            case "markdown":
                return .markdown(text: json["text"]?.stringValue)
            case "file":
                return .file(digest: json["digest"]?.stringValue ?? "", name: json["name"]?.stringValue ?? "",
                             mediaType: json["mediaType"]?.stringValue ?? "application/octet-stream", size: Int(json["size"]?.numberValue ?? 0))
            default:
                return .unknown(kind: kind)
            }
        }
    }

    /// A widget on the grid, in grid units from the top-left of the
    /// automaton's own card (`base`).
    public struct Widget: Equatable, Sendable, Identifiable {
        public var id: String
        public var x: Int
        public var y: Int
        public var w: Int
        public var h: Int
        public var title: String?
        public var content: Content
        /// It holds a form nobody submitted.
        public var needsInput: Bool
        /// Placed by the server, such as an open activity's card.
        public var auto: Bool
        public var version: String
        public var updatedAt: Double

        public init(id: String, x: Int, y: Int, w: Int, h: Int, title: String? = nil, content: Content, needsInput: Bool = false, auto: Bool = false, version: String = "", updatedAt: Double = 0) {
            self.id = id; self.x = x; self.y = y; self.w = w; self.h = h; self.title = title; self.content = content
            self.needsInput = needsInput; self.auto = auto; self.version = version; self.updatedAt = updatedAt
        }

        static func decode(_ json: JSONValue) -> Widget? {
            guard let id = json["id"]?.stringValue, let x = json["x"]?.numberValue, let y = json["y"]?.numberValue,
                  let w = json["w"]?.numberValue, let h = json["h"]?.numberValue else { return nil }
            return Widget(id: id, x: Int(x), y: Int(y), w: Int(w), h: Int(h), title: json["title"]?.stringValue,
                          content: Content.decode(json["content"]), needsInput: json["needsInput"]?.boolValue == true,
                          auto: json["auto"]?.boolValue == true, version: json["version"]?.stringValue ?? "",
                          updatedAt: json["updatedAt"]?.numberValue ?? 0)
        }

        /// This widget as an event told it, over what was read whole: its
        /// render or text kept while its version holds.
        func merged(over held: Widget?) -> Widget {
            guard let held, content.partial else { return self }
            var widget = self
            switch (content, held.content) {
            case (.genui(_, _, let form), .genui(let render, let images, _)) where held.version == version:
                widget.content = .genui(render: render, images: images, form: form)
            case (.markdown, .markdown(let text)) where held.version == version:
                widget.content = .markdown(text: text)
            default: break
            }
            return widget
        }
    }

    /// A grid point on a widget's border (`base` names the automaton's card).
    public struct Point: Equatable, Sendable {
        public var widget: String
        /// `top`, `right`, `bottom` or `left`.
        public var side: String
        public var index: Int

        public init(widget: String, side: String, index: Int) { self.widget = widget; self.side = side; self.index = index }

        static func decode(_ json: JSONValue?) -> Point? {
            guard let json, let widget = json["widget"]?.stringValue, let side = json["side"]?.stringValue,
                  let index = json["index"]?.numberValue else { return nil }
            return Point(widget: widget, side: side, index: Int(index))
        }
    }

    public struct Arrow: Equatable, Sendable, Identifiable {
        public var id: String
        public var from: Point
        public var to: Point
        /// `straight`, `elbow` or `curved`.
        public var shape: String
        /// `solid`, `dashed` or `dotted`.
        public var line: String
        /// 1, 2 or 3.
        public var width: Int
        /// `text`, `muted`, `accent` or `chart-1` … `chart-6`.
        public var color: String
        /// `end`, `start`, `both` or `none`.
        public var heads: String
        public var label: String?

        public init(id: String, from: Point, to: Point, shape: String = "straight", line: String = "solid", width: Int = 2, color: String = "muted", heads: String = "end", label: String? = nil) {
            self.id = id; self.from = from; self.to = to; self.shape = shape; self.line = line
            self.width = width; self.color = color; self.heads = heads; self.label = label
        }

        static func decode(_ json: JSONValue) -> Arrow? {
            guard let id = json["id"]?.stringValue, let from = Point.decode(json["from"]), let to = Point.decode(json["to"]) else { return nil }
            return Arrow(id: id, from: from, to: to, shape: json["shape"]?.stringValue ?? "straight", line: json["line"]?.stringValue ?? "solid",
                         width: Int(json["width"]?.numberValue ?? 2), color: json["color"]?.stringValue ?? "muted",
                         heads: json["heads"]?.stringValue ?? "end", label: json["label"]?.stringValue)
        }
    }

    /// `GET /v0/automata/{id}/canvas`: widgets and arrows in the order they
    /// were made; `version` nil until its first change.
    public struct Canvas: Equatable, Sendable {
        public var widgets: [Widget]
        public var arrows: [Arrow]
        public var version: String?

        public init(widgets: [Widget] = [], arrows: [Arrow] = [], version: String? = nil) {
            self.widgets = widgets; self.arrows = arrows; self.version = version
        }

        static func decode(_ json: JSONValue) -> Canvas {
            Canvas(widgets: (json["widgets"]?.arrayValue ?? []).compactMap(Widget.decode),
                   arrows: (json["arrows"]?.arrayValue ?? []).compactMap(Arrow.decode),
                   version: json["version"]?.stringValue)
        }
    }

    /// `automaton.canvas`: one change, its upserts and removals.
    public struct CanvasChange: Equatable, Sendable {
        public var automatonId: String
        public var previousVersion: String?
        public var version: String?
        public var widgets: [Widget]
        public var arrows: [Arrow]
        public var removedWidgets: [String]
        public var removedArrows: [String]

        public static func decode(_ payload: JSONValue?) -> CanvasChange? {
            guard let payload, let automatonId = payload["automatonId"]?.stringValue else { return nil }
            return CanvasChange(automatonId: automatonId, previousVersion: payload["previousVersion"]?.stringValue, version: payload["version"]?.stringValue,
                                widgets: (payload["upserted"]?["widgets"]?.arrayValue ?? []).compactMap(Widget.decode),
                                arrows: (payload["upserted"]?["arrows"]?.arrayValue ?? []).compactMap(Arrow.decode),
                                removedWidgets: (payload["removed"]?["widgets"]?.arrayValue ?? []).compactMap(\.stringValue),
                                removedArrows: (payload["removed"]?["arrows"]?.arrayValue ?? []).compactMap(\.stringValue))
        }

        /// `canvas` with this change laid over it: upserts replace in place
        /// or go last, removals go, and a removed widget takes its arrows.
        public func applied(to canvas: Canvas) -> Canvas {
            var next = canvas
            let gone = Set(removedWidgets)
            next.widgets.removeAll { gone.contains($0.id) }
            next.arrows.removeAll { removedArrows.contains($0.id) || gone.contains($0.from.widget) || gone.contains($0.to.widget) }
            for widget in widgets {
                if let index = next.widgets.firstIndex(where: { $0.id == widget.id }) {
                    next.widgets[index] = widget.merged(over: next.widgets[index])
                } else {
                    next.widgets.append(widget)
                }
            }
            for arrow in arrows {
                if let index = next.arrows.firstIndex(where: { $0.id == arrow.id }) { next.arrows[index] = arrow } else { next.arrows.append(arrow) }
            }
            next.version = version ?? next.version
            return next
        }
    }

    /// The id arrows name the automaton's own card by.
    public static let baseId = "base"
    /// The automaton's card: the canvas's origin, 12 by 16 units.
    public static let base = (x: 0, y: 0, w: 12, h: 16)
    /// One grid unit, in points at 100%.
    public static let unit = 24
}
