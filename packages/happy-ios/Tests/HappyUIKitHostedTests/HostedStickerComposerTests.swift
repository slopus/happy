#if canImport(UIKit)
import Foundation
@testable import HappyCore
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

/// A server that answers the picker's read alone.
private final class StickerServer: AgentTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var shelf = StickerShelf()
    func set(_ next: StickerShelf) { lock.withLock { shelf = next } }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        guard path == "/v0/stickers" else { throw URLError(.cannotConnectToHost) }
        return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: try JSONEncoder().encode(lock.withLock { shelf }))
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// The ways to send a sticker come and go with the server's word
/// (`StickerShelf.available`), on a composer with the caret in it.
@MainActor
final class HostedStickerComposerTests: XCTestCase {
    private func until(_ what: String, _ condition: () -> Bool) async throws {
        let end = ContinuousClock.now + .seconds(5)
        while !condition(), ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), what)
    }

    private func session(_ server: StickerServer) async throws -> Session {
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
        let session = try XCTUnwrap(Session.session(for: computer.id, context: AppContext(account: controller, variant: .preview, version: "test")))
        // After the engine's own first snapshot, which would replace it.
        var first = await session.engine.snapshots().makeAsyncIterator()
        _ = await first.next()
        try await Task.sleep(for: .milliseconds(100))
        var home = HomeSnapshot()
        home.loaded = true
        home.capabilities = [StickerLibrary.capability]
        session.receive(home: home)
        return session
    }

    func testTheWaysToSendFollowTheServersWordAndTheDraftStays() async throws {
        LegacyFonts.registerBundledFonts()
        let one = Sticker(id: "s", packId: "p", emoji: ["🎉"], description: "Confetti", image: .init(digest: "d", width: 512, height: 256))
        let on = StickerShelf(available: true, packs: [StickerPack(id: "p", kind: .catalog, title: "Happy", stickers: [one])])
        let server = StickerServer()
        let session = try await session(server)
        let library = session.engine.stickers

        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let host = UIViewController()
        let window = hostedKeyWindow(in: scene, root: host)
        var configuration = AgentInputCardConfiguration(placeholder: "Message")
        configuration.showsAdd = true
        let card = AgentInputCardView(configuration: configuration, metrics: .glass)
        let width = host.view.bounds.width - 16
        card.frame = CGRect(x: 8, y: 200, width: width, height: card.height(fitting: width))
        host.view.addSubview(card)
        let composer = StickerComposer(session: session, card: card, host: host)
        addTeardownBlock { @MainActor in
            card.textView.resignFirstResponder()
            // The chat's part (`ChatViewController`), which this host has
            // not: the panel goes with the caret. Left open, the app takes
            // every later keyboard for the panel and keeps no height.
            composer.focusChanged()
            window.isHidden = true
            previous?.makeKey()
        }
        composer.start()

        // The capability alone brings nothing.
        await library.start()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertFalse(composer.served)
        XCTAssertFalse(card.configuration.showsEmoji)
        composer.open()
        XCTAssertFalse(composer.isOpen)
        XCTAssertNotNil(host.stickerPackItem("p", session: session), "View pack goes by the capability alone")
        let height = card.height(fitting: width)

        let changed: JSONValue = .object(["type": .string("stickers.updated")])
        server.set(on)
        await library.receive(changed)
        try await until("the smiley came") { card.configuration.showsEmoji }
        XCTAssertEqual(card.height(fitting: width), height)

        // Off with the panel up and a draft that offers stickers.
        card.setText("🎉", selection: NSRange(location: 2, length: 0))
        composer.textChanged()
        XCTAssertFalse(composer.offer.isHidden)
        composer.open()
        XCTAssertTrue(composer.isOpen)
        server.set(StickerShelf())
        await library.receive(changed)
        try await until("the smiley went") { !card.configuration.showsEmoji }
        XCTAssertFalse(composer.isOpen)
        XCTAssertFalse(card.configuration.emojiPanelUp)
        XCTAssertNil(card.textView.inputView)
        XCTAssertEqual(composer.panel?.stickers.shown.map(\.title), ["Happy"], "it closes as it was, never emptied on its way out")
        XCTAssertTrue(card.textView.isFirstResponder, "the keyboard is back, as when the person closes it")
        XCTAssertEqual(card.text, "🎉")
        composer.textChanged()
        XCTAssertTrue(composer.offer.isHidden)
        XCTAssertEqual(card.height(fitting: width), height)

        // On again: the button and the offer, not the panel by itself.
        var renamed = on
        renamed.packs[0].title = "Otters"
        server.set(renamed)
        await library.receive(changed)
        try await until("the smiley is back") { card.configuration.showsEmoji }
        XCTAssertFalse(composer.isOpen)
        XCTAssertFalse(composer.offer.isHidden)
        XCTAssertEqual(card.text, "🎉")
        composer.open()
        XCTAssertEqual(composer.panel?.stickers.shown.map(\.title), ["Otters"])
    }
}
#endif
