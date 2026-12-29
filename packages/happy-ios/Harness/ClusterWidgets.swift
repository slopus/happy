#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCrypto
import HappyWire
import UIKit

/// Four widgets a team would keep, on `ClusterServer` (`-widgetscripts`),
/// one of each kind: `release`, a card the server drew that its code
/// changes; `focus`, code alone; `deploys`, a card the server drew, its
/// chart hidden in the sidebar; `flight`, a web page that fills its card.
/// Listed on the Widgets page (`-open widgets`), pinned in the sidebar (with
/// `-sidebar`) and presented in Chief of Staff's conversation
/// (`-open chat`). They are the same on Android and the web. Their files are
/// `Harness/Widgets`: `.ui.json` as an agent writes one, `.render.json` and
/// `.sidebar.json` as the server's compiler (`hc-genui`) makes of it, and
/// `flight.html` as the server stores a page.
///
/// Their preamble and their pages' base styles are the widget core's own copy
/// of the server's, read from this Mac's disk, so only a simulator has them:
/// without them the widgets name none, as an older server's. They and the
/// widgets' files go through the app's own downloads and caches; each request
/// is a line of `Documents/widget-requests.log`, and with `-keepserver` the
/// next launch makes none. `-widgetpreamble changed` serves another
/// preamble, `fail` answers 503, `corrupt` sends bytes that aren't the hash's.
///
/// `-widgetlife`: whether the page lives on out of sight (`ClusterWidgetLife`).
///
/// `-widgetmeasure`: every two seconds a line of the process's threads,
/// those of scripts among them, and its memory, to
/// `Documents/widget-measure.log`.
enum ClusterWidgets {
    static let served = ProcessInfo.processInfo.arguments.contains("-widgetscripts")
    static let items = ["widget:release", "widget:flight", "widget:deploys", "widget:focus"] + ClusterWidgetLife.pads.map { "widget:\($0)" }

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
        if path.hasPrefix("/v0/widgets/page-styles/") {
            let known = path.hasSuffix("/" + (styles?.hash ?? "none"))
            note("\(known ? 200 : 404) \(path)")
            return known ? (200, styles?.text ?? "") : (404, #"{"code":"not_found"}"#)
        }
        if path.hasPrefix("/v0/widgets/flight/media/0") {
            note("200 \(path)")
            return (200, page)
        }
        let id = String(path.dropFirst("/v0/widgets/".count))
        guard let widget = widgets.first(where: { $0["id"] as? String == id }) else { return (404, #"{"code":"not_found"}"#) }
        if method == "DELETE" { gone.insert(id); return (200, "{}") }
        return (200, ClusterPipelines.encode(widget))
    }

    /// Read from the checkout: no bundle carries them, and the app takes a server's from the server.
    private static func ofTheServer(_ name: String) -> String? {
        let packages = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try? String(contentsOf: packages.appendingPathComponent("happy-widget-core/crates/hc-genui/widget/\(name)"), encoding: .utf8)
    }
    private static func hash(_ text: String) -> String { Hashing.sha256(Data(text.utf8)).map { String(format: "%02x", $0) }.joined() }
    private static let styles: (hash: String, text: String)? = ofTheServer("page.css").map { (hash($0), $0) }
    private static let page = ClusterWidgetLife.served ? ClusterWidgetLife.page : file("flight.html")
    private static let mode: String? = {
        let arguments = ProcessInfo.processInfo.arguments
        return arguments.firstIndex(of: "-widgetpreamble").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
    }()
    private static let preamble: (hash: String, text: String)? = {
        guard var text = ofTheServer("preamble.py") else { return nil }
        if mode == "changed" { text += "\n# the next one\n" }
        return (hash(text), text)
    }()

    private static func note(_ line: String) {
        let log = URL.documentsDirectory.appending(path: "widget-requests.log")
        let held = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        try? Data((held + line + "\n").utf8).write(to: log)
    }

    private static func file(_ name: String) -> String {
        Bundle.main.url(forResource: name, withExtension: nil).flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
    }
    private static func json(_ name: String) -> Any { (try? JSONSerialization.jsonObject(with: Data(file(name).utf8))) ?? [:] }

    @MainActor static let all: [[String: Any]] = {
        func widget(_ id: String, _ name: String, _ description: String, _ at: Double, _ more: [String: Any]) -> [String: Any] {
            ["id": id, "name": name, "description": description, "images": [], "version": "01a29035-0001", "ownerAgentId": "cos-agent", "createdAt": at, "updatedAt": at]
                .merging(preamble.map { ["preamble": $0.hash] } ?? [:]) { $1 }.merging(styles.map { ["pageStyle": $0.hash] } ?? [:]) { $1 }.merging(more) { $1 }
        }
        return [
            widget("release", "Release", "What is left before the next version ships.", 4, ["render": json("release.render.json"), "script": ["code": file("release.py"), "ui": json("release.ui.json")]]),
            widget("focus", "Focus", "Twenty-five minutes on one thing.", 3, ["script": ["code": file("focus.py")]]),
            widget("deploys", "Deploys", "Production deploys this week.", 2, ["render": json("deploys.render.json"), "renders": ["sidebar": json("deploys.sidebar.json")]]),
            widget("flight", "Flight", "The next flight, and whether it is on time.", 1, [
                "render": json("flight.render.json"), "pages": [["file": "media/0", "digest": hash(page), "mimeType": "text/html", "size": page.utf8.count, "name": "flight.html"]],
            ]),
        ] + ClusterWidgetLife.pads.map { widget($0, "Deploys", "One more.", 0, ["render": json("deploys.render.json")]) }
    }()

    /// Chief of Staff's conversation, presenting two of them.
    static var runs: [[String: Any]] {
        let at = (Date().timeIntervalSince1970 * 1000).rounded() - 600_000
        func present(_ id: String, _ name: String) -> [String: Any] {
            ["type": "tool_call", "id": "call-\(id)", "name": "widget_present", "arguments": ["id": id], "status": "completed", "createdAt": at + 1000, "completedAt": at + 1200,
             "presentation": ["type": "gen_ui", "document": json("deploys.render.json"), "widget": ["id": id, "name": name]]]
        }
        return [["id": "w", "status": "completed", "startedAt": at, "endedAt": at + 9000, "reason": "completed", "messages": [
            ["id": "w1", "role": "user", "createdAt": at, "status": "accepted", "delivery": "queue", "mode": NSNull(), "runId": "w", "metadata": [:] as [String: Any],
             "content": [["type": "text", "text": "Is my flight on time, and what is left on the release?"]]],
            ["id": "w2", "role": "agent", "createdAt": at + 8000, "metadata": [:] as [String: Any],
             "content": [["type": "text", "text": "It leaves 45 minutes late, at 08:55. Three steps are left on the release."], present("flight", "Flight"), present("release", "Release")]],
        ]]] + (ClusterWidgetLife.served ? ClusterWidgetLife.filler(at: at + 10_000) : [])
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
