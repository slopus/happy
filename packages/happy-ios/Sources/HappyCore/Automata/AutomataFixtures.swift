#if DEBUG
import Foundation
import HappyWire

/// Debug fixtures for automata: two automata, a canvas holding every widget
/// kind and every arrow shape, line and colour, a log, and an in-memory
/// server (`AutomataFixtures.Server`) that answers forms as happy-cluster
/// does. Screens and screenshots draw from these where there is no server.
public enum AutomataFixtures {
    public static let now: Double = 1_797_552_000_000

    public static let captain = AutomataWire.Automaton(
        id: "auto-release", name: "Release Captain", username: "release-captain", agentId: "agent-release", createdByUser: "u-steve",
        status: AutomataWire.Status(state: "ongoing", title: "Shipping 2026.12.6", summary: "iOS is on TestFlight; waiting on the Android build.",
                                    status: .init(label: "Building", icon: "hammer-outline"), updatedAt: now - 120_000, agentId: "agent-release"),
        model: AutomataWire.Model(providerId: "anthropic", modelId: "opus-5-5", effort: "high", serviceTier: nil),
        replyPending: AutomataWire.ReplyPending(since: now - 14_000), version: "v7", createdAt: now - 86_400_000, updatedAt: now - 120_000)

    public static let scout = AutomataWire.Automaton(
        id: "auto-scout", name: "Market Scout", username: "market-scout", agentId: "agent-scout", createdByUser: "u-steve",
        status: AutomataWire.Status(state: "blocked", title: "Needs a Crunchbase key", summary: "Paused until someone adds the key.",
                                    updatedAt: now - 3_600_000, agentId: "agent-scout"),
        version: "v2", createdAt: now - 172_800_000, updatedAt: now - 3_600_000)

    public static let automata = [captain, scout]

    /// The lines its card shows, oldest first.
    public static let log: [AutomatonLogLine] = [
        AutomatonLogLine(id: "l1", text: "Picked up the 2026.12.6 release", at: now - 900_000),
        AutomatonLogLine(id: "l2", text: "Delegated the iOS build to a subtask on happy-mac-1", at: now - 600_000),
        AutomatonLogLine(id: "l3", text: "TestFlight build 195 is ready to test", at: now - 300_000),
        AutomatonLogLine(id: "l4", text: "Waiting on the Android bundle", at: now - 120_000),
    ]

    static func json(_ text: String) -> JSONValue { (try? JSONValue.decode(Data(text.utf8))) ?? .null }

    /// A Gen UI form asking which track to ship to: open, so it needs input.
    public static let formRender = json(#"""
    {"genuiRender":1,"compiler":"1.0.0","fallback":"Which track should Android go to?","root":"card","elements":{
      "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["card.header","track","notes","card.actions"]},
      "card.header":{"type":"box","props":{"role":"header","direction":"row","gap":"inline","align":"start","justify":"between"},"children":["card.icon","card.heading"]},
      "card.icon":{"type":"icon","props":{"name":"rocket","role":"leading"}},
      "card.heading":{"type":"box","props":{"gap":"tight","grow":true},"children":["card.title"]},
      "card.title":{"type":"text","props":{"spans":[{"text":"Android is built. Where should it go?"}],"role":"title"}},
      "track":{"type":"input","props":{"name":"track","kind":"select","label":"Track","required":true,"multiple":false,"layout":"list",
        "options":[{"value":"internal","label":"Internal"},{"value":"beta","label":"Closed beta"},{"value":"production","label":"Production at 10%"}]}},
      "notes":{"type":"input","props":{"name":"notes","kind":"multiline","label":"Release notes","required":false,"placeholder":"Optional","maxLength":2000}},
      "card.actions":{"type":"box","props":{"role":"actions","direction":"row","gap":"inline","wrap":true},"children":["go"]},
      "go":{"type":"button","props":{"label":"Ship it","action":{"type":"submit"},"variant":"primary"}}}}
    """#)

    /// A small status card: a pill and a progress bar.
    public static let cardRender = json(#"""
    {"genuiRender":1,"compiler":"1.0.0","fallback":"Crash-free users 99.7%, rollout 40%.","root":"card","elements":{
      "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["card.header","value","bar"]},
      "card.header":{"type":"box","props":{"role":"header","direction":"row","gap":"inline","align":"start","justify":"between"},"children":["card.icon","card.heading","card.badge"]},
      "card.icon":{"type":"icon","props":{"name":"chart","role":"leading"}},
      "card.heading":{"type":"box","props":{"gap":"tight","grow":true},"children":["card.title"]},
      "card.title":{"type":"text","props":{"spans":[{"text":"Crash-free users"}],"role":"title"}},
      "card.badge":{"type":"pill","props":{"text":"Healthy","tone":"success"}},
      "value":{"type":"text","props":{"spans":[{"text":"99.7%"}],"role":"metric"}},
      "bar":{"type":"bar","props":{"value":0.4,"tone":"accent"}}}}
    """#)

    public static let markdown = """
    ## Release plan
    1. ~~iOS to TestFlight~~
    2. **Android to the internal track**
    3. Production at 10%, then 50%

    Watch crash-free users stay over 99.5%.
    """

    public static let html = """
    <!doctype html><html><body style="margin:0;font:15px -apple-system,sans-serif;background:#0b1020;color:#e6e9f2;display:grid;place-items:center;height:100vh">
    <div style="text-align:center"><div style="font-size:42px;font-weight:700">195</div><div style="opacity:.7">TestFlight build</div></div></body></html>
    """

    public static let canvas = AutomataWire.Canvas(
        widgets: [
            AutomataWire.Widget(id: "plan", x: 14, y: 0, w: 12, h: 9, title: "Plan", content: .markdown(text: markdown), version: "w1"),
            AutomataWire.Widget(id: "ship", x: 14, y: 11, w: 12, h: 12, title: "Which track?",
                                content: .genui(render: formRender, images: .array([]), form: GenUIFormState(mode: .background, state: .open)),
                                needsInput: true, version: "w2"),
            AutomataWire.Widget(id: "health", x: 28, y: 0, w: 10, h: 6, title: "Build health", content: .genui(render: cardRender, images: .array([]), form: nil), version: "w3"),
            AutomataWire.Widget(id: "build", x: -14, y: 0, w: 12, h: 8, title: "TestFlight", content: .html(digest: "h1", size: html.utf8.count), version: "w4"),
            AutomataWire.Widget(id: "notes", x: -14, y: 10, w: 12, h: 6, title: "Changelog",
                                content: .file(digest: "f1", name: "CHANGELOG.pdf", mediaType: "application/pdf", size: 48_213), version: "w5"),
            AutomataWire.Widget(id: "act", x: 0, y: 18, w: 12, h: 8, title: nil, content: .activity(activityId: "act-android"), auto: true, version: "w6"),
        ],
        arrows: [
            AutomataWire.Arrow(id: "a-plan", from: .init(widget: "base", side: "right", index: 4), to: .init(widget: "plan", side: "left", index: 4),
                               shape: "straight", line: "solid", width: 2, color: "accent", heads: "end", label: "plans"),
            AutomataWire.Arrow(id: "a-ship", from: .init(widget: "base", side: "right", index: 12), to: .init(widget: "ship", side: "left", index: 5),
                               shape: "elbow", line: "dashed", width: 2, color: "chart-2", heads: "end", label: "asks"),
            AutomataWire.Arrow(id: "a-health", from: .init(widget: "plan", side: "right", index: 3), to: .init(widget: "health", side: "left", index: 3),
                               shape: "curved", line: "dotted", width: 3, color: "chart-4", heads: "both"),
            AutomataWire.Arrow(id: "a-build", from: .init(widget: "build", side: "right", index: 4), to: .init(widget: "base", side: "left", index: 4),
                               shape: "straight", line: "solid", width: 1, color: "muted", heads: "end"),
            AutomataWire.Arrow(id: "a-notes", from: .init(widget: "notes", side: "right", index: 3), to: .init(widget: "base", side: "left", index: 12),
                               shape: "curved", line: "solid", width: 2, color: "text", heads: "none"),
            AutomataWire.Arrow(id: "a-act", from: .init(widget: "base", side: "bottom", index: 6), to: .init(widget: "act", side: "top", index: 6),
                               shape: "elbow", line: "solid", width: 2, color: "chart-1", heads: "start", label: "delegates"),
        ],
        version: "c1")

    /// An in-memory server holding the fixtures: forms are taken once, as
    /// happy-cluster takes them, and the canvas and widgets read back.
    public final class Server: AutomataRoutes, @unchecked Sendable {
        private let lock = NSLock()
        private var list: [AutomataWire.Automaton]
        private var canvases: [String: AutomataWire.Canvas]

        public init(automata: [AutomataWire.Automaton] = AutomataFixtures.automata, canvas: AutomataWire.Canvas = AutomataFixtures.canvas) {
            list = automata
            canvases = [AutomataFixtures.captain.id: canvas]
        }

        public func automata() async throws -> [AutomataWire.Automaton] { lock.withLock { list } }

        public func automaton(_ id: String) async throws -> AutomataWire.Automaton {
            guard let one = lock.withLock({ list.first { $0.id == id } }) else { throw AgentClientError.status(404, code: "not_found", message: nil) }
            return one
        }

        public func canvas(_ automatonId: String) async throws -> AutomataWire.Canvas { lock.withLock { canvases[automatonId] ?? AutomataWire.Canvas() } }

        public func canvasWidget(_ automatonId: String, _ widgetId: String) async throws -> AutomataWire.Widget {
            guard let widget = lock.withLock({ canvases[automatonId]?.widgets.first { $0.id == widgetId } }) else {
                throw AgentClientError.status(404, code: "not_found", message: nil)
            }
            return widget
        }

        public func submitCanvasForm(_ automatonId: String, widgetId: String, submission: AutomataWire.FormSubmission) async -> AutomataWire.FormReply {
            lock.withLock {
                guard var canvas = canvases[automatonId], let index = canvas.widgets.firstIndex(where: { $0.id == widgetId }),
                      case .genui(let render, let images, let form?) = canvas.widgets[index].content else { return .refused(code: "not_found", message: nil) }
                guard form.state == .open else { return .answered(canvas.widgets[index]) }
                guard canvas.widgets[index].version == submission.version else { return .replaced(canvas.widgets[index]) }
                var answered = form
                answered.state = .submitted
                answered.submission = GenUIFormState.Submission(element: submission.element, values: submission.values, userId: "u-steve", at: AutomataFixtures.now)
                canvas.widgets[index].content = .genui(render: render, images: images, form: answered)
                canvas.widgets[index].needsInput = false
                canvas.widgets[index].version += "+"
                canvases[automatonId] = canvas
                return .taken(canvas.widgets[index])
            }
        }
    }
}
#endif
