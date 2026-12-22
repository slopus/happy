import Foundation
import HappyWire

/// An automaton's canvas on a Happy Cloud server (happy-cluster API.md,
/// "Automata"): widgets its agent lays out on a grid around the automaton's
/// own card, and the arrows between them. The automaton itself is `Automaton`,
/// its chat `AutomatonTranscript`.
public enum AutomataWire {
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

        /// Holds a form somebody submitted, which a person may dismiss.
        public var isAnswered: Bool {
            if case .genui(_, _, let form?) = content { return form.state == .submitted }
            return false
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
                         width: json["width"]?.numberValue.map(Int.init).flatMap { (1...3).contains($0) ? $0 : nil } ?? 1, color: json["color"]?.stringValue ?? "muted",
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

        /// What is drawn: without the activities that ended (`ended`), whose
        /// widgets the server takes away or the agent left, and without an
        /// arrow that has lost either end.
        public func shown(ended: Set<String> = []) -> Canvas {
            var canvas = self
            canvas.widgets.removeAll { widget in
                if case .activity(let id) = widget.content { return ended.contains(id) }
                return false
            }
            let there = Set(canvas.widgets.map(\.id)).union([baseId])
            canvas.arrows.removeAll { !there.contains($0.from.widget) || !there.contains($0.to.widget) }
            return canvas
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
        /// Something it carries can't be read: the canvas is read again whole.
        public var unreadable = false

        public static func decode(_ payload: JSONValue?) -> CanvasChange? {
            guard let payload, let automatonId = payload["automatonId"]?.stringValue else { return nil }
            let widgets = payload["upserted"]?["widgets"]?.arrayValue ?? [], arrows = payload["upserted"]?["arrows"]?.arrayValue ?? []
            var change = CanvasChange(automatonId: automatonId, previousVersion: payload["previousVersion"]?.stringValue, version: payload["version"]?.stringValue,
                                      widgets: widgets.compactMap(Widget.decode), arrows: arrows.compactMap(Arrow.decode),
                                      removedWidgets: (payload["removed"]?["widgets"]?.arrayValue ?? []).compactMap(\.stringValue),
                                      removedArrows: (payload["removed"]?["arrows"]?.arrayValue ?? []).compactMap(\.stringValue))
            change.unreadable = change.widgets.count != widgets.count || change.arrows.count != arrows.count
            return change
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
