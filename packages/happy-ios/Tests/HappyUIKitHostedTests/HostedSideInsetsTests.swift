#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

private struct NoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

private struct Packed: Encodable { var pack: StickerPack }

/// A server that answers one pack's read and every conversation's pins alone.
private struct PackServer: AgentTransport {
    let pack: StickerPack

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if method == "GET", path.hasSuffix("/pins") {
            let pins = (0..<3).map { #"{"messageId":"m\#($0)","pinnedBy":{"kind":"user","id":"olga"},"pinnedAt":1,"preview":{"authorKind":"user","authorId":"olga","text":"Ship it on Friday","createdAt":1}}"# }
            return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(#"{"pins":[\#(pins.joined(separator: ","))],"pinsRevision":1}"#.utf8))
        }
        guard path == "/v0/stickers/packs/\(pack.id)" else { throw URLError(.cannotConnectToHost) }
        return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: try JSONEncoder().encode(Packed(pack: pack)))
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// Pages, their messages and their bars beside the system's controls at a
/// side, as iPhone Duo's clock and Back button stand.
@MainActor
final class HostedSideInsetsTests: XCTestCase {
    private let pack = StickerPack(id: "p", kind: .catalog, title: "Happy", authorName: "Happy", stickers: (0..<12).map {
        Sticker(id: "s\($0)", packId: "p", emoji: ["🎉"], description: "Confetti", image: .init(digest: "d\($0)", width: 512, height: 512))
    })

    /// The app of the last `session()`.
    private var context: AppContext?

    private func session() async throws -> Session {
        let server = PackServer(pack: pack)
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: NoNetwork(), connector: NoSockets()
        )
        await controller.agentConnections.setForeground(false)
        let computer = try await controller.agentConnections.add(
            JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"steves-mac","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"token"}"#.utf8)),
            name: "Mac"
        )
        addTeardownBlock { @MainActor in
            Session.forget(computer.id)
            try? await controller.agentConnections.remove(computer.id)
            withExtendedLifetime(controller) {}
        }
        let context = AppContext(account: controller, variant: .preview, version: "test")
        self.context = context
        return try XCTUnwrap(Session.session(for: computer.id, context: context))
    }

    private func host(_ page: UIViewController) async throws -> UIWindow {
        LegacyFonts.registerBundledFonts()
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: UINavigationController(rootViewController: page))
        addTeardownBlock { @MainActor in
            window.isHidden = true
            previous?.makeKey()
        }
        window.layoutIfNeeded()
        return window
    }

    /// Lays `page` out with controls at no side, either and both: every
    /// sticker and `label` stay between them, the grid can't be moved
    /// sideways, and all is back once they go.
    private func check(_ page: UIViewController, grid: StickerGridView, label: UIView, in window: UIWindow) {
        func lay(left: CGFloat = 0, right: CGFloat = 0) -> [CGRect] {
            page.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: left, bottom: 0, right: right)
            window.layoutIfNeeded()
            let safe = page.view.safeAreaInsets
            let band = safe.left - 0.01...page.view.bounds.width - safe.right + 0.01
            let cells = grid.collection.visibleCells.map { $0.convert($0.bounds, to: page.view) }.sorted { ($0.minY, $0.minX) < ($1.minY, $1.minX) }
            XCTAssertFalse(cells.isEmpty)
            for frame in cells + [label.convert(label.bounds, to: page.view)] {
                XCTAssertTrue(band.contains(frame.minX) && band.contains(frame.maxX), "\(frame) is outside \(band)")
            }
            XCTAssertEqual(grid.frame.height, page.view.bounds.height, "the grid still scrolls under the bars")
            XCTAssertEqual(grid.collection.adjustedContentInset.left, 0)
            XCTAssertEqual(grid.collection.adjustedContentInset.right, 0)
            XCTAssertEqual(grid.collection.contentSize.width, grid.collection.bounds.width)
            return cells
        }
        let none = lay()
        XCTAssertEqual(grid.frame.width, page.view.bounds.inset(by: page.view.safeAreaInsets).width)
        let right = lay(right: 86)
        XCTAssertLessThan(right.map(\.maxX).max() ?? 0, none.map(\.maxX).max() ?? 0)
        let left = lay(left: 86)
        XCTAssertEqual(left.first?.width, right.first?.width)
        _ = lay(left: 62, right: 86)
        XCTAssertEqual(lay(), none, "back where it was")
    }

    func testStickerSearchKeepsClearOfControlsAtTheSides() async throws {
        let session = try await session()
        let page = StickerSearchViewController(shelf: StickerShelf(available: true, packs: [pack]), images: session.images) { _ in }
        let window = try await host(page)
        check(page, grid: page.grid, label: page.none, in: window)
    }

    func testAPacksPageKeepsClearOfControlsAtTheSides() async throws {
        let page = StickerPackViewController(session: try await session(), packId: pack.id)
        let window = try await host(page)
        let end = ContinuousClock.now + .seconds(5)
        while page.grid.shown.isEmpty, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(page.grid.shown.first?.items.count, 12)
        XCTAssertFalse(page.author.isHidden)
        check(page, grid: page.grid, label: page.author, in: window)
    }

    // MARK: The pinned bar

    private func bar(in view: UIView) -> PinnedBarView? {
        (view as? PinnedBarView) ?? view.subviews.lazy.compactMap { self.bar(in: $0) }.first
    }

    /// The pinned bar of a conversation, a channel's and an agent's alike.
    private func checkBar(_ session: Session, _ make: (Session) -> UIViewController) async throws {
        var first = await session.engine.snapshots().makeAsyncIterator()
        _ = await first.next()
        try await Task.sleep(for: .milliseconds(100))
        var home = HomeSnapshot()
        home.loaded = true
        home.capabilities = ["messagePins"]
        session.receive(home: home)
        let page = make(session)
        let window = try await host(page)
        let end = ContinuousClock.now + .seconds(5)
        while bar(in: page.view).map({ $0.isHidden || $0.alpha < 1 }) ?? true, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
        let bar = try XCTUnwrap(bar(in: page.view))
        XCTAssertFalse(bar.isHidden)
        func lay(left: CGFloat = 0, right: CGFloat = 0) -> CGRect {
            page.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: left, bottom: 0, right: right)
            window.layoutIfNeeded()
            // Its size and centre: it may still be springing in.
            let frame = CGRect(x: bar.center.x - bar.bounds.width / 2, y: bar.center.y - bar.bounds.height / 2, width: bar.bounds.width, height: bar.bounds.height)
            let safe = page.view.safeAreaInsets
            // 12 in from the controls, and no wider than the messages, in the middle, on a screen wider than those.
            let room = page.view.bounds.width - safe.left - safe.right
            let side = max(12, (room - ContentWidth.maxWidth) / 2)
            XCTAssertEqual(frame.minX, safe.left + side, accuracy: 0.51)
            XCTAssertEqual(frame.maxX, page.view.bounds.width - safe.right - side, accuracy: 0.51)
            return frame
        }
        let none = lay()
        _ = lay(right: 86)
        _ = lay(left: 86)
        _ = lay(left: 62, right: 86)
        XCTAssertEqual(lay(), none, "back where it was")
    }

    func testAChannelsPinnedBarKeepsClearOfControlsAtTheSides() async throws {
        try await checkBar(session()) { ChannelViewController(session: $0, channelId: "general") }
    }

    func testAnAgentsPinnedBarKeepsClearOfControlsAtTheSides() async throws {
        try await checkBar(session()) { ChatViewController(session: $0, agentId: "a", title: "Chief of Staff", spaceId: nil, intro: nil) }
    }

    // MARK: Pages

    /// The views of `type` that show in `view`, with something in them.
    private func shown<V: UIView>(_ type: V.Type, in view: UIView) -> [V] {
        guard !view.isHidden, view.alpha > 0 else { return [] }
        return (view as? V).map { [$0] } ?? view.subviews.flatMap { shown(type, in: $0) }
    }

    /// Lays `page` out with controls at no side, either and both: what
    /// `probes` finds is there and stays between them, once it is planned,
    /// and all is back once they go.
    private func checkPage(_ page: UIViewController, probes: @escaping () -> [UIView], file: StaticString = #filePath, line: UInt = #line) async throws {
        let window = try await host(page)
        func lay(left: CGFloat = 0, right: CGFloat = 0) async throws -> [CGRect] {
            page.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: left, bottom: 0, right: right)
            let end = ContinuousClock.now + .seconds(10)
            var frames: [CGRect] = []
            var last: [CGRect] = []
            // Settled: found, inside, and the same twice over.
            while ContinuousClock.now < end {
                window.layoutIfNeeded()
                let safe = page.view.safeAreaInsets
                frames = probes().filter { $0.bounds.width > 0 }.map { $0.convert($0.bounds, to: page.view) }.sorted { ($0.minY, $0.minX) < ($1.minY, $1.minX) }
                let inside = frames.allSatisfy { $0.minX >= safe.left - 0.51 && $0.maxX <= page.view.bounds.width - safe.right + 0.51 }
                if !frames.isEmpty, inside, frames == last { return frames }
                last = frames
                try await Task.sleep(for: .milliseconds(50))
            }
            XCTFail("\(frames) with \(page.view.safeAreaInsets) in \(page.view.bounds.width)", file: file, line: line)
            return frames
        }
        let none = try await lay()
        _ = try await lay(right: 86)
        _ = try await lay(left: 86)
        _ = try await lay(left: 62, right: 86)
        let back = try await lay()
        XCTAssertEqual(back, none, "back where it was", file: file, line: line)
    }

    func testTheConnectionPageKeepsClearOfControlsAtTheSides() async throws {
        let session = try await session()
        let page = ConnectionViewController(context: try XCTUnwrap(context), source: .agent(id: session.accountID))
        try await checkPage(page) { self.shown(ConnectionCardView.self, in: page.view) }
    }

    func testTheWidgetsPageKeepsClearOfControlsAtTheSides() async throws {
        let page = WidgetsViewController(session: try await session())
        try await checkPage(page) { self.shown(UILabel.self, in: page.view) }
    }

    func testAWorkspaceFileKeepsClearOfControlsAtTheSides() async throws {
        let text = (0..<5).map { "let step\($0) = \"Run the store screenshots on every phone size, then submit both builds\"" }.joined(separator: "\n")
        let page = WorkspaceFileViewController(session: try await session(), file: HappyLink.File(target: .workspace("w"), path: "Sources/App/LaunchPlan.swift"), content: .init(content: text, isBinary: false))
        try await checkPage(page) {
            let lines = self.shown(FileLinesView.self, in: page.view).first
            guard let lines, let plan = lines.plan else { return [] }
            XCTAssertEqual(lines.frame.width, page.view.bounds.width, "scrolled from anywhere")
            let rows = lines.subviews.filter { !$0.isHidden && $0.bounds.width == plan.layout.row(0).width }
            return rows + self.shown(StyledLabel.self, in: page.view)
        }
    }

    func testAWorkspaceFilesMessageKeepsClearOfControlsAtTheSides() async throws {
        let page = WorkspaceFileViewController(session: try await session(), file: HappyLink.File(target: .workspace("w"), path: "firmware.bin"), content: .init(content: "", isBinary: true))
        try await checkPage(page) { self.shown(StyledLabel.self, in: page.view) }
    }

    func testAVaultFilesMessageKeepsClearOfControlsAtTheSides() async throws {
        let entry = VaultEntry(id: "gone", surfaceId: "docs", parentId: nil, name: "archive.txt", kind: .file, latestVersion: 1, size: 12, sha256: "gone", mediaType: "text/plain", version: "v1")
        let page = VaultPreviewViewController(session: try await session(), surfaceId: "docs", vaultName: "Docs", entry: entry)
        try await checkPage(page) { self.shown(UILabel.self, in: page.view).filter { $0.text != nil } }
    }

    func testAnArtifactsMessageAndOpenKeepClearOfControlsAtTheSides() async throws {
        let page = ArtifactViewController(session: try await session(), artifact: Artifact(id: "gone", version: 1, type: "html", title: "Tetris", followsLatest: true))
        page.loadViewIfNeeded()
        page.showOpenButton()
        try await checkPage(page) {
            let open = self.shown(UIButton.self, in: page.view).filter { $0.accessibilityIdentifier == "artifact-app-open" }
            let safe = page.view.safeAreaInsets
            for button in open { XCTAssertEqual(button.center.x, (safe.left + page.view.bounds.width - safe.right) / 2, accuracy: 0.51) }
            let messages = self.shown(UILabel.self, in: page.view).filter { label in label.text != nil && !open.contains { label.isDescendant(of: $0) } }
            return messages.isEmpty ? [] : open + messages
        }
    }

    func testAPolicyDocumentKeepsClearOfControlsAtTheSides() async throws {
        let page = PolicyDocumentViewController(document: .instructions, session: try await session())
        let window = try await host(page)
        func margins(left: CGFloat = 0, right: CGFloat = 0) -> UIEdgeInsets {
            page.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: left, bottom: 0, right: right)
            window.layoutIfNeeded()
            XCTAssertEqual(page.textView.frame.width, page.view.bounds.width, "scrolled from anywhere")
            let safe = page.view.safeAreaInsets
            XCTAssertEqual(page.textView.textContainerInset.left, safe.left + 16)
            XCTAssertEqual(page.textView.textContainerInset.right, safe.right + 16)
            return page.textView.textContainerInset
        }
        let none = margins()
        XCTAssertEqual(margins(right: 86).right, none.right + 86)
        XCTAssertEqual(margins(left: 86).left, none.left + 86)
        XCTAssertEqual(margins(), none, "back where it was")
    }

    func testMemorysTableStopsAtTheSidesAndItsGraphRunsUnderThem() async throws {
        let page = MemoryViewController(session: try await session())
        let window = try await host(page)
        for (left, right) in [(0, 0), (0, 86), (86, 0), (0, 0)] as [(CGFloat, CGFloat)] {
            page.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: left, bottom: 0, right: right)
            window.layoutIfNeeded()
            let safe = page.view.safeAreaInsets
            XCTAssertEqual(page.tableView.frame.minX, safe.left)
            XCTAssertEqual(page.tableView.frame.maxX, page.view.bounds.width - safe.right)
            XCTAssertEqual(page.graphView.frame, page.view.bounds)
        }
    }

    func testChangedFilesKeepClearOfControlsAtTheSides() async throws {
        let session = try await session()
        let page = UIViewController()
        let list = DiffFilesListView(render: RenderServices(session))
        page.view.addSubview(list)
        list.frame = page.view.bounds
        list.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        list.update(items: [], notices: ["The base branch moved, so these changes are against where it stood when the work started."], defaultCollapsed: false)
        try await checkPage(page) {
            XCTAssertEqual(list.collectionView.frame.width, page.view.bounds.width, "scrolled from anywhere")
            return list.collectionView.visibleCells
        }
    }

    func testThePhotoColoursKeepClearOfControlsAtTheSides() async throws {
        let page = PhotoColorSheet(color: RGBA(red: 0.2, green: 0.5, blue: 0.9, alpha: 1))
        // The swatches are a row of their own width.
        try await checkPage(page) { page.view.subviews.filter { !$0.isHidden && !($0 is PhotoSwatch) } }
    }
}
#endif
