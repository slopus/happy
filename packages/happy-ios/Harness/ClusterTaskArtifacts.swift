#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import CryptoKit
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
/// Its answers have the fields and headers a real happy-cluster gave
/// (`Tests/HappyCoreTests/Fixtures/TaskArtifacts`). Not here, as the app asks
/// for neither: the list of versions, and a `304`.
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
        case "markdown": [File(path: "index.md", mime: "text/markdown; charset=utf-8", data: Data(markdown(version).utf8))]
        case "gen_ui": [File(path: "render.json", mime: "application/json", data: genUI(version))]
        case "image": [File(path: "poster.png", mime: "image/png", data: poster(version))]
        case "document": [File(path: "one-pager.pdf", mime: "application/pdf", data: pdf(version))]
        default: [File(path: "index.html", mime: "text/html; charset=utf-8", data: Data(html(version).utf8)), File(path: "page.css", mime: "text/css", data: Data(css.utf8))]
        }
    }

    /// Another task's agent wrote it, one this task's readers may not see: only its ID is said.
    private static let author = JSONValue.object(["kind": .string("agent"), "agentId": .string("elsewhere"), "botId": .null])

    private static let madeAt = 1_798_637_814_658.0
    /// A version's own name, which no number is read from.
    static func stamp(_ id: String, _ version: Int) -> String { "01a2c73f-dfbe-745d-afb8-" + String(sha(Data("\(id)/\(version)".utf8)).prefix(12)) }
    private static func sha(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }

    /// The files as a version lists them, its entry first. A `gen_ui` one's is
    /// its source: the document drawn is served by its path, and not listed.
    private static func listed(_ type: String, _ files: [File]) -> [JSONValue] {
        if type == "gen_ui" {
            let source = Data("{}".utf8)
            return [.object(["path": .string("index.genui.json"), "mimeType": .string("application/json"), "size": .number(Double(source.count)), "sha256": .string(sha(source))])]
        }
        return files.map { file in
            var one: [String: JSONValue] = ["path": .string(file.path), "mimeType": .string(file.mime.components(separatedBy: ";")[0]), "size": .number(Double(file.data.count)), "sha256": .string(sha(file.data))]
            if file.mime.hasPrefix("image/"), let size = UIImage(data: file.data)?.size {
                let still = preview(size)
                one["width"] = .number(size.width)
                one["height"] = .number(size.height)
                one["thumbhash"] = ClusterEntityIcons.thumbhash(file.data).map(JSONValue.string)
                one["preview"] = .object(["width": .number(still.width), "height": .number(still.height)])
            }
            return .object(one)
        }
    }

    private static func preview(_ size: CGSize) -> CGSize {
        let scale = min(1, 600 / max(size.width, size.height))
        return CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
    }

    /// What is said of a new version to those who may read the task.
    static func changes(_ id: String, name: String, type: String, version: Int) -> JSONValue {
        let listed = listed(type, files(id, type, version: version))
        return .object(["latestVersion": .number(Double(version)), "latestMajor": .number(1), "latestMinor": .number(Double(version - 1)), "title": .string(name), "entry": listed[0],
                        "fileCount": .number(Double(listed.count)), "size": listed.reduce(.number(0)) { .number(($0.numberValue ?? 0) + ($1["size"]?.numberValue ?? 0)) },
                        "background": .null, "display": .null, "live": .null, "updatedBy": author, "updatedSource": .null, "updatedAt": .number(madeAt + Double(version) * 1000),
                        "image": .null, "avatar": .null, "cover": .null, "summary": .null])
    }

    static func answer(_ method: String, _ parts: [String], name: String, type: String, version: Int, writes: Bool) -> HTTP1Response? {
        let id = parts[2], rest = Array(parts[3...])
        func ok(_ value: JSONValue, _ status: Int = 200) -> HTTP1Response {
            HTTP1Response(status: status, headers: ["content-type": "application/json; charset=utf-8", "cache-control": "no-store"], body: (try? JSONEncoder().encode(value)) ?? Data())
        }
        func file(_ data: Data, _ mime: String, _ path: String) -> HTTP1Response {
            HTTP1Response(status: 200, headers: ["content-type": mime, "cache-control": "private, no-store", "etag": "\"\(sha(data))\"", "x-content-type-options": "nosniff",
                                                 "content-disposition": "inline; filename=\"\((path as NSString).lastPathComponent)\"",
                                                 "content-security-policy": "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock"], body: data)
        }
        guard method == "GET" else {
            guard !writes else { return nil }
            return ok(.object(["code": .string("forbidden"), "error": .string("The server's policies let you read this agent but not change it. An owner can allow it in Settings.")]), 403)
        }
        if rest.isEmpty {
            var artifact = changes(id, name: name, type: type, version: version).objectValue ?? [:]
            artifact.merge(["id": .string(id), "type": .string(type), "status": .string("active"), "canEdit": .bool(writes), "source": .null, "createdBy": author, "createdAt": .number(madeAt),
                            "deletedBy": .null, "deletedSource": .null, "deletedAt": .null, "version": .string(stamp(id, version))]) { $1 }
            return ok(.object(["artifact": .object(artifact)]))
        }
        if rest.first == "api" {
            switch rest.dropFirst(2).joined(separator: "/") {
            case "client.js": return HTTP1Response(status: 200, headers: ["content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff"], body: Data())
            case "style.css": return HTTP1Response(status: 200, headers: ["content-type": "text/css; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff"], body: Data())
            case "kv": return ok(.object(["entries": .array([]), "nextPageCursor": .null, "cursor": .null]))
            default: return nil
            }
        }
        guard rest.first == "versions", rest.count >= 2, let number = rest[1] == "latest" ? version : Int(rest[1]), (1...version).contains(number) else { return nil }
        let files = files(id, type, version: number)
        if rest.count == 2 {
            let listed = listed(type, files)
            return ok(.object(["version": .object(["artifactId": .string(id), "number": .number(Double(number)), "major": .number(1), "minor": .number(Double(number - 1)), "title": .string(name),
                                                   "entry": listed[0], "files": .array(listed), "background": .null, "display": .null, "live": .null, "source": .null, "createdBy": author,
                                                   "createdAt": .number(madeAt + Double(number) * 1000), "cover": .null, "summary": .null])]))
        }
        let path = rest.dropFirst(3).joined(separator: "/")
        if rest[2] == "previews", let picture = files.first(where: { $0.path == path && $0.mime.hasPrefix("image/") }).flatMap({ UIImage(data: $0.data) }) {
            // The server's is WebP, which nothing here writes.
            let size = preview(picture.size), format = UIGraphicsImageRendererFormat()
            format.scale = 1
            return file(UIGraphicsImageRenderer(size: size, format: format).pngData { _ in picture.draw(in: CGRect(origin: .zero, size: size)) }, "image/png", path)
        }
        guard rest[2] == "files", let found = files.first(where: { type == "gen_ui" ? path == GenUIRenderDocument.path : $0.path == path }) else { return nil }
        return file(found.data, found.mime, path)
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

    /// `-darkpage`: a page that is dark whatever the app is.
    private static let css = ProcessInfo.processInfo.arguments.contains("-darkpage") ? lightDark.replacingOccurrences(of: "color-scheme:light dark", with: "color-scheme:dark") : lightDark

    private static let lightDark = """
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
        let fields = (answer?.headers ?? ["content-type": "text/plain"]).map { "\($0): \($1)\r\n" }.sorted().joined()
        pending.append(Data("HTTP/1.1 \(status) \(status == 200 ? "OK" : "No")\r\n\(fields)Content-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8) + body)
        ended = true
        if let reader { self.reader = nil; let bytes = pending; pending = Data(); reader.resume(returning: bytes) }
    }

    func close() async { ended = true; reader?.resume(returning: Data()); reader = nil }
}
#endif
