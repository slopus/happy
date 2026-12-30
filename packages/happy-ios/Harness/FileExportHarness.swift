#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

private struct FileExportHTTP: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct FileExportSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A picture drawn here: a dusk over hills, so the viewer and tiles show
/// something of their own.
@MainActor
private enum FileExportPicture {
    static let size = CGSize(width: 1200, height: 800)

    static func png() -> Data {
        UIGraphicsImageRenderer(size: size, format: { let format = UIGraphicsImageRendererFormat(); format.scale = 1; return format }()).pngData { context in
            let cg = context.cgContext
            let sky = [UIColor(red: 0.16, green: 0.18, blue: 0.45, alpha: 1).cgColor, UIColor(red: 0.98, green: 0.55, blue: 0.40, alpha: 1).cgColor] as CFArray
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: sky, locations: [0, 1])!
            cg.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: size.height * 0.7), options: [.drawsAfterEndLocation])
            UIColor(red: 1, green: 0.85, blue: 0.55, alpha: 1).setFill()
            cg.fillEllipse(in: CGRect(x: 760, y: 360, width: 180, height: 180))
            for (index, color) in [UIColor(red: 0.28, green: 0.20, blue: 0.42, alpha: 1), UIColor(red: 0.14, green: 0.12, blue: 0.28, alpha: 1)].enumerated() {
                let path = UIBezierPath()
                let base = 520 + CGFloat(index) * 110
                path.move(to: CGPoint(x: 0, y: size.height))
                path.addLine(to: CGPoint(x: 0, y: base))
                path.addCurve(to: CGPoint(x: size.width, y: base - 40), controlPoint1: CGPoint(x: 400, y: base - 160), controlPoint2: CGPoint(x: 800, y: base + 120))
                path.addLine(to: CGPoint(x: size.width, y: size.height))
                color.setFill()
                path.fill()
            }
        }
    }
}

/// A Happy Agent computer whose conversation `harness` has an agent's
/// picture and a PDF, with a Markdown artifact `brief` and a vault
/// `team-docs` holding `plan.txt` and `release-notes.md`.
private actor FileExportComputer: AgentTransport {
    let picture: Data
    let thumbhash: String

    init(picture: Data, thumbhash: String) { self.picture = picture; self.thumbhash = thumbhash }

    static let brief = """
    # Launch brief

    The **native apps** ship on Monday. Everyone on the team can now share, save and copy any file:

    - pictures and recordings to Photos
    - any file to Files
    - text straight to the clipboard

    > Ask in #launch if something looks off.
    """

    static let plan = """
    Launch plan
    ===========

    1. Freeze the release branch on Friday.
    2. Run the store screenshots on every phone size.
    3. Submit both builds for review on Saturday.
    4. Watch crash reports for 48 hours after release.
    """

    static let pdf = Data("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n".utf8)

    private var runs: String {
        let items = #"[{"kind":"image","name":"sunset.png","mimeType":"image/png","size":\#(picture.count),"width":1200,"height":800,"thumbhash":"\#(thumbhash)"},{"kind":"file","name":"quarterly-report.pdf","mimeType":"application/pdf","size":\#(Self.pdf.count)}]"#
        return #"""
        {"hasMore":false,"runs":[{"id":"r1","status":"completed","startedAt":1000,"endedAt":2000,"reason":"completed","messages":[
          {"id":"u1","role":"user","createdAt":1,"metadata":{},"status":"accepted","delivery":"queue","runId":"r1","mode":{"providerId":"claude","modelId":"opus","effort":"medium","serviceTier":null,"permissionMode":"auto"},"content":[{"type":"text","text":"Send me the launch picture and the report."}]},
          {"id":"m1","role":"agent","createdAt":2,"metadata":{},"content":[{"type":"text","text":"Here they are."},
            {"type":"tool_call","id":"t-media","name":"show_media","status":"completed","presentation":{"type":"media","items":\#(items)}}]}
        ]}]}
        """#
    }

    private static func json(_ object: Any) throws -> HTTP1Response {
        HTTP1Response(status: 200, body: try JSONSerialization.data(withJSONObject: object))
    }

    /// The whole of `bytes`, or the part a `Range` header asks for.
    private static func ranged(_ bytes: Data, _ headers: [String: String]) -> HTTP1Response {
        guard let range = headers.first(where: { $0.key.lowercased() == "range" })?.value, range.hasPrefix("bytes=") else {
            return HTTP1Response(status: 200, headers: ["content-length": "\(bytes.count)"], body: bytes)
        }
        let bounds = range.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        let start = Int(bounds.first ?? "") ?? 0
        let end = min(bounds.count > 1 ? Int(bounds[1]) ?? bytes.count - 1 : bytes.count - 1, bytes.count - 1)
        let part = bytes.subdata(in: start..<(end + 1))
        return HTTP1Response(status: 206, headers: ["content-range": "bytes \(start)-\(end)/\(bytes.count)"], body: part)
    }

    static var briefFile: [String: Any] { ["path": "brief.md", "mimeType": "text/markdown", "size": brief.utf8.count] }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let route = path.split(separator: "?").first.map(String.init) ?? path
        switch route {
        case "/v0/agents/harness/messages": return HTTP1Response(status: 200, body: Data(runs.utf8))
        case "/v0/agents/harness/bootstrap": return try Self.json(["agent": ["id": "harness", "workspaceId": "w", "status": "idle"], "pending": [], "slashCommands": []])
        case "/v0/agents/harness/tool-calls/t-media/media/0": return Self.ranged(picture, headers)
        case "/v0/agents/harness/tool-calls/t-media/media/1": return Self.ranged(Self.pdf, headers)
        case "/v0/artifacts/brief": return try Self.json(["artifact": ["id": "brief", "type": "markdown", "title": "Launch brief", "status": "active", "latestVersion": 1]])
        case "/v0/artifacts/brief/versions/latest", "/v0/artifacts/brief/versions/1":
            return try Self.json(["version": ["artifactId": "brief", "number": 1, "title": "Launch brief", "entry": Self.briefFile, "files": [Self.briefFile]]])
        case "/v0/artifacts/brief/versions/1/files/brief.md": return Self.ranged(Data(Self.brief.utf8), headers)
        case "/v0/surfaces/vault/team-docs/files/plan/versions/1/content", "/v0/surfaces/vault/team-docs/files/plan/versions/latest/content":
            return Self.ranged(Data(Self.plan.utf8), headers)
        default:
            if let answer = SideInsetsScreens.answer(route) { return answer }
            throw URLError(.cannotConnectToHost)
        }
    }

    nonisolated func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        throw URLError(.cannotConnectToHost)
    }

    func browserConnection() async throws -> any BrowserStream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// The picture viewer's source: the one drawn picture, shared as a file.
@MainActor
private final class FileExportPictures: ChatMediaSource, ChatMediaSharing {
    let picture: Data
    init(picture: Data) { self.picture = picture }
    func cachedImage(_ key: String, pixels: Int) -> UIImage? { UIImage(data: picture) }
    func image(_ key: String, pixels: Int) async -> UIImage? { UIImage(data: picture) }
    func exportOffered(_ key: String) -> [MediaExportAction]? { MediaExportAction.offered(mimeType: "image/png", name: "sunset.png") }
    func shareable(_ key: String) async -> URL? {
        let url = MediaExport.folder().appendingPathComponent("sunset.png")
        try? FileManager.default.createDirectory(at: MediaExport.folder(), withIntermediateDirectories: true)
        try? picture.write(to: url)
        return url
    }
}

/// Every file screen's Share, Save and Copy (`-screen fileExport -show
/// <screen>`), offline: `picture` (the viewer), `workspaceText` and
/// `workspaceBinary` (a computer's files), `vault` (a vault's text file),
/// `artifact` (a Markdown artifact), `chat` (a conversation with a picture
/// tile and a file card, each held for the same actions).
@MainActor
final class FileExportHarness {
    private var account: AccountController?
    private var pictures: FileExportPictures?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let show = arguments.firstIndex(of: "-show").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } ?? "workspaceText"
        let picture = FileExportPicture.png()
        let thumbhash = UIImage(data: picture)?.cgImage.flatMap(ThumbHashEncoder.base64) ?? ""
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/file-export",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in FileExportComputer(picture: picture, thumbhash: thumbhash) },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: FileExportHTTP(), connector: FileExportSockets()
        )
        self.account = account
        do {
            await account.agentConnections.setForeground(false)
            let connection = try await account.agentConnections.add(.init(address: "file-export", port: 1, deviceID: UUID().uuidString, deviceToken: "fixture"), name: "Studio Mac")
            let context = AppContext(account: account, variant: .development, version: "file-export")
            guard let session = Session.session(for: connection.id, context: context) else { return }
            let root = UIViewController()
            root.view.backgroundColor = .systemBackground
            root.title = "Files"
            let navigation = UINavigationController(rootViewController: root)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            window.rootViewController = navigation
            window.layoutIfNeeded()
            if await SideInsetsScreens.open(show, session: session, context: context, connection: connection.id, navigation: navigation, picture: picture) { return }
            switch show {
            case "picture":
                let pictures = FileExportPictures(picture: picture)
                self.pictures = pictures
                let size = FileExportPicture.size
                navigation.present(PictureViewController(source: pictures, pictures: [Picture(key: "sunset", thumbhash: nil, label: "sunset.png", size: size)], index: 0), animated: false)
            case "workspaceBinary":
                let file = HappyLink.File(target: .workspace("w"), path: "build/firmware.bin")
                navigation.pushViewController(WorkspaceFileViewController(session: session, file: file, content: FileViewer.Content(content: "", isBinary: true, bytes: Data((0..<4096).map { UInt8($0 % 251) }))), animated: false)
            case "vault":
                let entry = VaultEntry(id: "plan", surfaceId: "team-docs", parentId: nil, name: "plan.txt", kind: .file, latestVersion: 1, size: FileExportComputer.plan.utf8.count, sha256: "plan", mediaType: "text/plain", version: "v1")
                navigation.pushViewController(VaultPreviewViewController(session: session, surfaceId: "team-docs", vaultName: "Team docs", entry: entry), animated: false)
            case "artifact":
                navigation.pushViewController(ArtifactViewController(session: session, artifact: Artifact(id: "brief", version: 1, type: "markdown", title: "Launch brief", followsLatest: true)), animated: false)
            case "chat":
                navigation.pushViewController(ChatViewController(session: session, agentId: "harness", title: "Launch assets", spaceId: nil, intro: nil), animated: false)
            default:
                let file = HappyLink.File(target: .workspace("w"), path: "Sources/App/LaunchPlan.swift")
                let text = """
                import Foundation

                /// What ships on launch day, in order.
                struct LaunchPlan {
                    var steps = [
                        "Freeze the release branch",
                        "Run the store screenshots",
                        "Submit both builds for review",
                    ]

                    func next(after step: String) -> String? {
                        guard let index = steps.firstIndex(of: step), index + 1 < steps.count else { return nil }
                        return steps[index + 1]
                    }
                }
                """
                navigation.pushViewController(WorkspaceFileViewController(session: session, file: file, content: FileViewer.Content(content: text, isBinary: false)), animated: false)
            }
        } catch {
            print("FILE_EXPORT error: \(error)")
        }
    }
}
#endif
