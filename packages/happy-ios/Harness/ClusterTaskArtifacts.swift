#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit

/// The artifacts tasks hold on `ClusterServer` (`-taskartifacts`, with
/// `-serverdocuments`): the `task_artifacts` flag on, and tasks that are
/// one of each type, their files under `/v0/task-artifacts/<agent>`,
/// followed by `ClusterServerDocuments` as every task with content is.
/// `-open task-artifact:<id>` opens one: `arthtml`, `artmarkdown`,
/// `artgenui`, `artimage`, `artpdf`, `artapp` (a page that runs as an app), or `artodd`, of a type made after this
/// app. `-becomes artifact <seconds>` turns "Offsite" into one.
/// `-newversion <id> <seconds>`: its agent makes the next version that long
/// after the stream opened, and nobody asks for it.
/// `/v0/artifacts/<id>` answers none of them, as the server doesn't.
enum ClusterTaskArtifacts {
    static let served = ProcessInfo.processInfo.arguments.contains("-taskartifacts")
    static let made: [(id: String, name: String, type: String, emoji: String?)] = [
        ("arthtml", "Launch countdown", "html", "🚀"), ("artmarkdown", "Launch brief", "markdown", nil), ("artgenui", "Q3 at a glance", "gen_ui", "📈"),
        ("artimage", "Poster", "image", nil), ("artpdf", "Launch one-pager", "document", nil), ("artodd", "Made later", "hologram", nil), ("artapp", "Dot Chase", "html", "🎯"),
    ]

    struct File { var path: String, mime: String, data: Data }

    /// The version's files, its entry first.
    static func files(_ id: String, _ type: String, version: Int) -> [File] {
        switch type {
        case "html" where id == "artapp": [File(path: "index.html", mime: "text/html; charset=utf-8", data: Data(html(version).replacingOccurrences(of: "<head>", with: #"<head><meta name="happy-page-mode" content="app">"#).utf8)), File(path: "page.css", mime: "text/css", data: Data(css.utf8))]
        case "markdown": [File(path: "index.md", mime: "text/markdown", data: Data(markdown(version).utf8))]
        case "gen_ui": [File(path: "render.json", mime: "application/json", data: genUI(version))]
        case "image": [File(path: "poster.png", mime: "image/png", data: poster(version))]
        case "document": [File(path: "one-pager.pdf", mime: "application/pdf", data: pdf(version))]
        default: [File(path: "index.html", mime: "text/html; charset=utf-8", data: Data(html(version).utf8)), File(path: "page.css", mime: "text/css", data: Data(css.utf8))]
        }
    }

    /// Another task's agent wrote it, one this task's readers may not see: only its ID is said.
    private static let author = JSONValue.object(["kind": .string("agent"), "agentId": .string("elsewhere"), "botId": .null])

    static func answer(_ method: String, _ parts: [String], name: String, type: String, version: Int, writes: Bool) -> HTTP1Response? {
        let id = parts[2], rest = Array(parts[3...])
        func ok(_ value: JSONValue) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: (try? JSONEncoder().encode(value)) ?? Data()) }
        guard method == "GET" else { return nil }
        if rest.isEmpty {
            return ok(.object(["artifact": .object(["id": .string(id), "type": .string(type), "title": .string(name), "status": .string("active"), "latestVersion": .number(Double(version)),
                                                    "canEdit": .bool(writes), "live": .null, "source": .null, "updatedSource": .null, "createdBy": author, "updatedBy": author])]))
        }
        if rest.first == "api" {
            return HTTP1Response(status: 200, headers: ["content-type": rest.last?.hasSuffix(".css") == true ? "text/css" : "text/javascript"], body: Data())
        }
        guard rest.first == "versions", rest.count >= 2, let number = rest[1] == "latest" ? version : Int(rest[1]), (1...version).contains(number) else { return nil }
        let files = files(id, type, version: number)
        if rest.count == 2 {
            let listed = files.map { JSONValue.object(["path": .string($0.path), "mimeType": .string($0.mime), "size": .number(Double($0.data.count))]) }
            // A Happy Cloud server leaves the render document out of the list and serves it by its path.
            let shown = type == "gen_ui" ? [JSONValue.object(["path": .string("index.json"), "mimeType": .string("application/json"), "size": .number(2)])] : listed
            return ok(.object(["version": .object(["artifactId": .string(id), "number": .number(Double(number)), "title": .string(name), "entry": shown[0], "files": .array(shown),
                                                   "source": .null, "createdBy": author])]))
        }
        let path = rest.dropFirst(3).joined(separator: "/")
        guard rest[2] == "files", let file = files.first(where: { $0.path == path || type == "gen_ui" && path == GenUIRenderDocument.path }) else { return nil }
        return HTTP1Response(status: 200, headers: ["content-type": file.mime, "cache-control": "private, no-store"], body: file.data)
    }

    // MARK: What is in them

    private static func markdown(_ version: Int) -> String {
        """
        # Launch brief

        \(version == 1 ? "We ship on **Tuesday**. This is the first draft." : "We ship on **Thursday**, two days later. The agent just changed this.")

        ## What ships

        - A task can become a page of its own
        - It keeps its name, its people and its conversation
        - Every new version appears here by itself

        | Step | Who | When |
        | --- | --- | --- |
        | Announcement | Olga | \(version == 1 ? "Monday" : "Wednesday") |
        | Demo | Steve | \(version == 1 ? "Tuesday" : "Thursday") |

        > Small and finished beats large and almost.
        """
    }

    private static let css = """
    :root{color-scheme:light dark}body{margin:0;font:17px -apple-system;background:light-dark(#fbf7f1,#15161a);color:light-dark(#1d1d1f,#f2f2f4)}
    main{max-width:560px;margin:0 auto;padding:32px 24px}h1{font-size:34px;margin:0 0 4px}.days{font-size:88px;font-weight:700;color:#e2553d}
    .card{background:light-dark(#fff,#22242b);border-radius:16px;padding:16px 20px;margin-top:16px}
    """

    private static func html(_ version: Int) -> String {
        """
        <!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Launch countdown</title>
        <link rel="stylesheet" href="page.css"></head><body><main><h1>Launch countdown</h1><div>Version \(version)</div><div class="days">\(version == 1 ? 6 : 8)</div><div>days to go</div>
        <div class="card">Announcement: \(version == 1 ? "waiting for Olga" : "ready")</div><div class="card">Demo: recorded</div><div class="card">Support: \(version == 1 ? "not told yet" : "told today")</div></main></body></html>
        """
    }

    private static func genUI(_ version: Int) -> Data {
        let url = Bundle.main.resourceURL?.appendingPathComponent("GenUI/01-stats.render.json")
        let text = url.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
        return Data((version == 1 ? text : text.replacingOccurrences(of: "Q3 at a glance", with: "Q3, final numbers")).utf8)
    }

    private static func poster(_ version: Int) -> Data {
        let size = CGSize(width: 900, height: 1200)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
            let colors = version == 1 ? [UIColor.systemOrange, .systemPink] : [UIColor.systemTeal, .systemIndigo]
            let gradient = CGGradient(colorsSpace: nil, colors: colors.map(\.cgColor) as CFArray, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
            ("Launch\n\(version == 1 ? "Tuesday" : "Thursday")" as NSString).draw(in: CGRect(x: 70, y: 420, width: 760, height: 500),
                                                                               withAttributes: [.font: UIFont.systemFont(ofSize: 140, weight: .heavy), .foregroundColor: UIColor.white])
        }
    }

    private static func pdf(_ version: Int) -> Data {
        UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).pdfData { context in
            context.beginPage()
            ("Launch one-pager" as NSString).draw(at: CGPoint(x: 60, y: 70), withAttributes: [.font: UIFont.systemFont(ofSize: 34, weight: .bold)])
            ("Draft \(version). A task can now be a page of its own, with its name, its people and its conversation." as NSString)
                .draw(in: CGRect(x: 60, y: 130, width: 490, height: 300), withAttributes: [.font: UIFont.systemFont(ofSize: 18)])
        }
    }
}

/// What a page's proxy asks of `ClusterServer`, one request a connection.
actor ClusterBrowserSocket: BrowserStream {
    private let server: any AgentTransport
    private var buffer = Data()
    private var pending = Data()
    private var reader: CheckedContinuation<Data, Error>?
    private var ended = false

    init(_ server: any AgentTransport) { self.server = server }

    func read(maximumBytes: Int) async throws -> Data {
        if !pending.isEmpty { let data = Data(pending.prefix(maximumBytes)); pending.removeFirst(data.count); return data }
        if ended { return Data() }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { reader = $0 }
        } onCancel: { Task { await self.close() } }
    }

    func write(_ data: Data) async throws {
        buffer.append(data)
        guard let (head, _) = try BrowserHTTPHead.parse(buffer) else { return }
        buffer = Data()
        let line = head.line.split(separator: " ").map(String.init)
        let answer = try? await server.request(method: line.first ?? "GET", path: line.count > 1 ? line[1] : "/", credential: "", body: nil, headers: [:])
        let status = answer?.status ?? 502, body = answer?.body ?? Data()
        pending.append(Data("HTTP/1.1 \(status) \(status == 200 ? "OK" : "No")\r\nContent-Type: \(answer?.headers["content-type"] ?? "text/plain")\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8) + body)
        ended = true
        if let reader { self.reader = nil; let bytes = pending; pending = Data(); reader.resume(returning: bytes) }
    }

    func close() async { ended = true; reader?.resume(returning: Data()); reader = nil }
}
#endif
