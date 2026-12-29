#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCrypto
import HappyWire
import UIKit

/// Widgets in their three shapes on `ClusterServer` (`-widgetscripts`):
/// `snapshot`, a card the server drew; `both`, a card it drew and code that
/// changes it, a line of it hidden in the sidebar; `code`, code alone, which counts taps and ticks. Listed on
/// the Widgets page (`-open widgets`), pinned in the sidebar (with
/// `-sidebar`) and presented in Chief of Staff's conversation
/// (`-open chat`). `-widgettick <seconds>`: how often `code` ticks.
///
/// Their preamble is the widget core's own copy of the server's, read from this
/// Mac's disk (`preambleFile`), so only a simulator has it: without it the
/// widgets name none, as an older server's. It goes through the app's own
/// download and cache; each request is a line of
/// `Documents/widget-preambles.log`, and with `-keepserver` the next launch
/// makes none. `-widgetpreamble changed` serves another
/// one, `fail` answers 503, `corrupt` sends bytes that aren't the hash's.
///
/// `-widgetmeasure`: every two seconds a line of the process's threads,
/// those of scripts among them, and its memory, to
/// `Documents/widget-measure.log`.
enum ClusterWidgets {
    static let served = ProcessInfo.processInfo.arguments.contains("-widgetscripts")
    static let items = ["widget:both", "widget:code"]

    static func capable(_ bootstrap: String) -> String {
        guard served else { return bootstrap }
        guard bootstrap.contains(#""capabilities":{"#) else {
            return String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"widgets":true}}}"#
        }
        return bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"widgets":true,"#)
    }

    /// `/v0/widgets` and one of them, deletes among them.
    @MainActor private static var gone: Set<String> = []
    @MainActor static func answer(_ method: String, _ path: String) -> (status: Int, json: String)? {
        guard served, path == "/v0/widgets" || path.hasPrefix("/v0/widgets/") else { return nil }
        let widgets = all.filter { !gone.contains($0["id"] as? String ?? "") }
        if path == "/v0/widgets" { return (200, ClusterPipelines.encode(["widgets": widgets])) }
        if path.hasPrefix("/v0/widgets/preambles/") {
            let mode = Self.mode
            let known = path.hasSuffix("/" + (preamble?.hash ?? "none"))
            let status = !known ? 404 : mode == "fail" ? 503 : 200
            note("\(status) \(path)")
            guard status == 200, let preamble else { return (status, #"{"code":"unavailable"}"#) }
            return (200, preamble.text + (mode == "corrupt" ? "\n# not what was named\n" : ""))
        }
        let id = String(path.dropFirst("/v0/widgets/".count))
        guard let widget = widgets.first(where: { $0["id"] as? String == id }) else { return (404, #"{"code":"not_found"}"#) }
        if method == "DELETE" { gone.insert(id); return (200, "{}") }
        return (200, ClusterPipelines.encode(widget))
    }

    /// Read from the checkout: no bundle carries it, and the app takes a server's from the server.
    private static let preambleFile = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("happy-widget-core/crates/hc-genui/widget/preamble.py")
    private static let mode: String? = {
        let arguments = ProcessInfo.processInfo.arguments
        return arguments.firstIndex(of: "-widgetpreamble").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
    }()
    private static let preamble: (hash: String, text: String)? = {
        guard var text = try? String(contentsOf: preambleFile, encoding: .utf8) else { return nil }
        if mode == "changed" { text += "\n# the next one\n" }
        return (Hashing.sha256(Data(text.utf8)).map { String(format: "%02x", $0) }.joined(), text)
    }()

    private static func note(_ line: String) {
        let log = URL.documentsDirectory.appending(path: "widget-preambles.log")
        let held = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        try? Data((held + line + "\n").utf8).write(to: log)
    }

    private static func json(_ text: String) -> Any { (try? JSONSerialization.jsonObject(with: Data(text.utf8))) ?? [:] }

    static var all: [[String: Any]] {
        func widget(_ id: String, _ name: String, _ description: String, _ at: Double, _ more: [String: Any]) -> [String: Any] {
            ["id": id, "name": name, "description": description, "images": [], "version": "01a29035-0001", "ownerAgentId": "cos-agent", "createdAt": at, "updatedAt": at]
                .merging(preamble.map { ["preamble": $0.hash] } ?? [:]) { $1 }.merging(more) { $1 }
        }
        return [
            widget("snapshot", "Snapshot", "Drawn by the server.", 3, ["render": json(snapshot)]),
            widget("both", "Snapshot and code", "The server’s card, changed by code here.", 2, ["render": json(both), "renders": ["sidebar": json(bothSidebar)], "script": ["code": bothCode, "ui": json(bothTree)]]),
            widget("code", "Code only", "Drawn by its code alone.", 1, ["script": ["code": counterCode]]),
        ]
    }

    /// Chief of Staff's conversation, presenting the two that run code.
    static var runs: [[String: Any]] {
        let at = (Date().timeIntervalSince1970 * 1000).rounded() - 600_000
        func present(_ id: String, _ name: String) -> [String: Any] {
            ["type": "tool_call", "id": "call-\(id)", "name": "widget_present", "arguments": ["id": id], "status": "completed", "createdAt": at + 1000, "completedAt": at + 1200,
             "presentation": ["type": "gen_ui", "document": json(snapshot), "widget": ["id": id, "name": name]]]
        }
        return [["id": "w", "status": "completed", "startedAt": at, "endedAt": at + 9000, "reason": "completed", "messages": [
            ["id": "w1", "role": "user", "createdAt": at, "status": "accepted", "delivery": "queue", "mode": NSNull(), "runId": "w", "metadata": [:] as [String: Any],
             "content": [["type": "text", "text": "Show me the checklist and the counter."]]],
            ["id": "w2", "role": "agent", "createdAt": at + 8000, "metadata": [:] as [String: Any],
             "content": [present("both", "Snapshot and code"), present("code", "Code only"), ["type": "text", "text": "Both run on your phone."]]],
        ]]]
    }

    private static let snapshot = #"{"genuiRender":1,"compiler":"1.1.0","root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["card.header","count","bar"]},"card.header":{"type":"box","props":{"role":"header","direction":"row","gap":"inline","align":"start","justify":"between"},"children":["card.title"]},"card.title":{"type":"text","props":{"spans":[{"text":"Deploys"}],"role":"title"}},"count":{"type":"box","props":{"gap":"related"},"children":["count.label","count.line"]},"count.label":{"type":"text","props":{"spans":[{"text":"Today"}],"role":"label"}},"count.line":{"type":"box","props":{"direction":"row","gap":"inline","align":"baseline","wrap":true},"children":["count.value"]},"count.value":{"type":"text","props":{"spans":[{"text":"4"}],"role":"value","fixed":true}},"bar":{"type":"box","props":{"gap":"labeled"},"children":["bar.line","bar.bar"]},"bar.line":{"type":"box","props":{"direction":"row","gap":"inline","align":"baseline","justify":"between"},"children":["bar.label"]},"bar.label":{"type":"text","props":{"spans":[{"text":"Released"}],"role":"label"}},"bar.bar":{"type":"bar","props":{"value":0.8}}}}"#
    private static let both = #"{"genuiRender":1,"compiler":"1.1.0","root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["card.header","left","note","next"]},"card.header":{"type":"box","props":{"role":"header","direction":"row","gap":"inline","align":"start","justify":"between"},"children":["card.title"]},"card.title":{"type":"text","props":{"spans":[{"text":"Release checklist"}],"role":"title"}},"left":{"type":"box","props":{"gap":"related"},"children":["left.label","left.line"]},"left.label":{"type":"text","props":{"spans":[{"text":"Steps left"}],"role":"label"}},"left.line":{"type":"box","props":{"direction":"row","gap":"inline","align":"baseline","wrap":true},"children":["left.value"]},"left.value":{"type":"text","props":{"spans":[{"text":"3"}],"role":"value","fixed":true}},"next":{"type":"button","props":{"label":"Finish a step","action":{"type":"copy","text":"x"},"variant":"secondary"}},"note":{"type":"text","props":{"spans":[{"text":"Not in the sidebar"}],"role":"caption"}}}}"#
    /// As the sidebar has it: without the note.
    private static let bothSidebar = #"{"genuiRender":1,"compiler":"1.1.0","root":"card","elements":{"card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["card.header","left","next"]},"card.header":{"type":"box","props":{"role":"header","direction":"row","gap":"inline","align":"start","justify":"between"},"children":["card.title"]},"card.title":{"type":"text","props":{"spans":[{"text":"Release checklist"}],"role":"title"}},"left":{"type":"box","props":{"gap":"related"},"children":["left.label","left.line"]},"left.label":{"type":"text","props":{"spans":[{"text":"Steps left"}],"role":"label"}},"left.line":{"type":"box","props":{"direction":"row","gap":"inline","align":"baseline","wrap":true},"children":["left.value"]},"left.value":{"type":"text","props":{"spans":[{"text":"3"}],"role":"value","fixed":true}},"next":{"type":"button","props":{"label":"Finish a step","action":{"type":"copy","text":"x"},"variant":"secondary"}}}}"#
    private static let bothTree = #"{"type":"card","id":"card","title":"Release checklist","children":[{"type":"stat","id":"left","label":"Steps left","value":"3"},{"type":"text","id":"note","text":"Not in the sidebar","variant":"caption","in":{"sidebar":{"hidden":true}}},{"type":"button","id":"next","label":"Finish a step","action":{"type":"copy","text":"x"}}]}"#
    /// Four steps, not three: the code knows better. Each tap finishes one, and the last takes the button away.
    private static let bothCode = """
    steps = ["Changelog", "Screenshots", "Note to support", "Tag the build"]
    left = ui.get("left", Stat)
    button = ui.get("next", Button)

    def show() -> None:
        left.value = str(len(steps))

    def finish() -> None:
        root = ui.root
        done = steps.pop(0)
        if isinstance(root, Card):
            root.children.insert(1, Text(text="Done: " + done))
            if not steps:
                root.children.pop()
        show()

    button.action = None
    button.on_tap = finish
    show()
    """
    private static var counterCode: String {
        let arguments = ProcessInfo.processInfo.arguments
        let every = arguments.firstIndex(of: "-widgettick").flatMap { arguments.indices.contains($0 + 1) ? Double(arguments[$0 + 1]) : nil } ?? 1
        return """
        taps = 0
        ticks = 0
        tapped = Stat(label="Taps", value="0")
        ticked = Stat(label="Seconds on screen", value="0")

        def add() -> None:
            global taps
            taps += 1
            tapped.value = str(taps)

        def tick() -> None:
            global ticks
            ticks += 1
            ticked.value = str(ticks)

        def main() -> Component:
            ui.every(\(every), tick)
            return Card(title="Counter", children=[tapped, ticked, Button(label="Add one", on_tap=add)])
        """
    }

    // MARK: Measuring

    @MainActor static func measureIfAsked() {
        guard ProcessInfo.processInfo.arguments.contains("-widgetmeasure") else { return }
        let log = URL.documentsDirectory.appending(path: "widget-measure.log")
        try? Data().write(to: log)
        let began = Date()
        Task {
            while !Task.isCancelled {
                let threads = ProcessLoad.threads(), scripts = ProcessLoad.threads(named: "happy-widget")
                let line = String(format: "%.1f threads=%d scripts=%d footprint=%.1fMB\n", Date().timeIntervalSince(began), threads, scripts, ProcessLoad.footprint())
                if let file = try? FileHandle(forWritingTo: log) {
                    _ = try? file.seekToEnd()
                    try? file.write(contentsOf: Data(line.utf8))
                    try? file.close()
                }
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }
}
#endif
