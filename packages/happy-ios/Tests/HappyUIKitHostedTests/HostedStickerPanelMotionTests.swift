#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyLayout
import HappyStore
import HappyWire
@testable import HappyUI
import UIKit
import UltraView
import XCTest

private struct PanelOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct PanelNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// One agent, `a`, with a conversation longer than the screen, on a server with stickers.
private actor PanelComputer: AgentTransport {
    private static func message(_ id: String, _ role: String, _ text: String) -> JSONValue {
        MessageSchema.withUserFields(.object(["id": .string(id), "role": .string(role), "createdAt": .number(1), "metadata": .object([:]),
                                              "content": .array([.object(["type": .string("text"), "text": .string(text)])])]))
    }
    private static let runs: [JSONValue] = (0..<30).map { index in
        .object(["id": .string("r\(index)"), "status": .string("completed"), "startedAt": .number(1_000), "endedAt": .number(2_000), "reason": .string("completed"),
                 "messages": .array([message("u\(index)", "user", "Question \(index)?"), message("m\(index)", "agent", "Answer \(index). It reads the file again once it has changed.")])])
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        let json: Data
        if path == "/v0/stickers" {
            json = Data(#"{"available":true,"packs":[{"id":"p","kind":"catalog","title":"Happy","added":true,"stickers":[{"id":"s","packId":"p","emoji":["🎉"],"description":"Confetti","image":{"digest":"d","width":512,"height":512}}]}],"recent":[],"serverRecent":[]}"#.utf8)
        } else if path.contains("/agents/a/messages?") {
            json = try JSONEncoder().encode(JSONValue.object(["hasMore": .bool(false), "runs": .array(Self.runs)]))
        } else if path.hasSuffix("/agents/a/bootstrap") {
            json = Data(#"{"agent":{"id":"a","workspaceId":"w","status":"idle"},"pending":[]}"#.utf8)
        } else {
            json = Data("{}".utf8)
        }
        return .init(status: 200, body: json)
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() {}
    func close() {}
}

/// The smiley and back: the composer and the conversation as drawn on every
/// display frame while the panel and the system's keyboard take each
/// other's place. It needs the software keyboard.
@MainActor
final class HostedStickerPanelMotionTests: XCTestCase {
    override func setUp() async throws {
        KeyboardHeightWatch.shared.forget()
    }

    private func until(seconds: Double = 5, _ condition: () -> Bool) async throws -> Bool {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        return condition()
    }

    private func find<View: UIView>(_ type: View.Type, in view: UIView) -> View? {
        if let found = view as? View { return found }
        for subview in view.subviews { if let found = find(type, in: subview) { return found } }
        return nil
    }

    private func screen() async throws -> (ChatViewController, UIWindow, KeyboardMotionSampler) {
        LegacyFonts.registerBundledFonts()
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in PanelComputer() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: PanelOffline(), connector: PanelNoSocket()
        )
        await controller.agentConnections.setForeground(false)
        let pairing = try await controller.agentConnections.add(
            JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"panel-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"token"}"#.utf8)),
            name: "Mac"
        )
        let session = try XCTUnwrap(Session.session(for: pairing.id, context: AppContext(account: controller, variant: .preview, version: "test")))
        let chat = ChatViewController(session: session, agentId: "a", title: "Cache", spaceId: nil, intro: nil)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: UINavigationController(rootViewController: chat))
        addTeardownBlock { @MainActor in
            window.endEditing(true)
            window.isHidden = true
            previous?.makeKey()
            Session.forget(pairing.id)
            try? await controller.agentConnections.remove(pairing.id)
            withExtendedLifetime(controller) {}
        }
        // As the app does as it launches (`AppCoordinator`): it hears every
        // keyboard from here, and knows none from an earlier run.
        KeyboardHeightWatch.shared.start(in: window)
        KeyboardHeightWatch.shared.forget()
        window.layoutIfNeeded()
        let list = try XCTUnwrap(find(AgentChatUltraList.self, in: chat.view)).list
        let loaded = try await until { chat.plans.count > 20 && list.newestLoadedView != nil }
        XCTAssertTrue(loaded, "the conversation never landed")
        await session.engine.stickers.start()
        var home = session.home
        home.loaded = true
        home.capabilities.insert(StickerLibrary.capability)
        session.receive(home: home)
        let served = try await until { chat.card.configuration.showsEmoji }
        XCTAssertTrue(served, "no smiley")
        try await Task.sleep(for: .milliseconds(400))
        let sampler = KeyboardMotionSampler(
            window: window, composer: { chat.card },
            newestIdentity: { list.items.last { $0.identity.hasPrefix("chat:row:") }?.identity },
            row: { identity in list.items.firstIndex { $0.identity == identity }.flatMap(list.loadedItemView(at:)) }
        )
        return (chat, window, sampler)
    }

    /// What one switch did: how far the composer's foot and the newest row
    /// strayed outside the way from where they were to where they came to
    /// rest, how far they went, and the most either moved in one frame.
    private struct Move {
        var label: String
        var from: CGFloat, to: CGFloat
        var composerStray: CGFloat = 0, newestStray: CGFloat = 0, step: CGFloat = 0
        var notes: [String]
        var travel: CGFloat { abs(to - from) }
        var line: String { "PANEL \(label): rest \(from) -> \(to) travel=\(travel) composerStray=\(composerStray) newestStray=\(newestStray) step=\(step) | \(notes.joined(separator: " ; "))" }
    }

    private func move(_ label: String, _ sampler: KeyboardMotionSampler, settle: Double = 0.9, _ act: () -> Void) async throws -> Move {
        sampler.start()
        act()
        try await Task.sleep(for: .milliseconds(Int(settle * 1000)))
        sampler.stop()
        return try read(label, sampler)
    }

    private func heights(_ chat: ChatViewController) -> String {
        let panel = chat.stickers.panel
        return "PANEL heights kept=\(KeyboardHeightWatch.shared.heights.kept) panel frame=\(panel?.frame.height ?? 0) asked=\(chat.stickers.input?.size.height ?? 0) offered=\(StickerPanelLayout.estimate(size: chat.view.window?.bounds.size ?? .zero, safeBottom: chat.view.window?.safeAreaInsets.bottom ?? 0))"
    }

    /// A move that differs in height is one ease, never a step.
    private func assertEases(_ move: Move, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertLessThanOrEqual(move.composerStray, 0.5, "one way only\n\(move.line)", file: file, line: line)
        XCTAssertLessThanOrEqual(move.newestStray, 0.5, "one way only\n\(move.line)", file: file, line: line)
        if move.travel > 4 { XCTAssertLessThan(move.step, move.travel * 0.5, "it eases\n\(move.line)", file: file, line: line) }
    }

    private func read(_ label: String, _ sampler: KeyboardMotionSampler) throws -> Move {
        let frames = sampler.frames
        let (first, last) = (try XCTUnwrap(frames.first), try XCTUnwrap(frames.last))
        var move = Move(label: label, from: first.composer.maxY, to: last.composer.maxY, notes: sampler.notes)
        func stray(_ value: CGFloat, _ a: CGFloat, _ b: CGFloat) -> CGFloat { max(0, min(a, b) - value, value - max(a, b)) }
        for (index, frame) in frames.enumerated() {
            move.composerStray = max(move.composerStray, stray(frame.composer.maxY, first.composer.maxY, last.composer.maxY))
            if let a = first.newest?.maxY, let b = last.newest?.maxY, let now = frame.newest?.maxY { move.newestStray = max(move.newestStray, stray(now, a, b)) }
            if index > 0 { move.step = max(move.step, abs(frame.composer.maxY - frames[index - 1].composer.maxY)) }
        }
        print(move.line)
        if move.composerStray > 0.5 || move.travel > 0.5 {
            print("PANEL-FRAMES \(label): " + frames.map { "\(Int((($0.time - first.time) * 1000).rounded())):\(($0.composer.maxY * 10).rounded() / 10)/\(($0.keyboardTop * 10).rounded() / 10)" }.joined(separator: " "))
        }
        return move
    }

    /// Ten switches with the keyboard up first, then five pressed faster
    /// than the keyboard moves.
    func testSwitchingMovesNothing() async throws {
        let (chat, window, sampler) = try await screen()
        print("PANEL window \(window.bounds.size) safe \(window.safeAreaInsets)")
        let up = try await move("keyboard up", sampler, settle: 1.5) { chat.card.focus() }
        XCTAssertGreaterThan(up.travel, 100, "no software keyboard came up: turn off Connect Hardware Keyboard")
        var moves: [Move] = []
        for index in 0..<10 {
            moves.append(try await move("switch \(index + 1) to \(chat.stickers.isOpen ? "keyboard" : "panel")", sampler) { chat.stickers.toggle() })
        }
        sampler.start()
        for _ in 0..<6 {
            chat.stickers.toggle()
            try await Task.sleep(for: .milliseconds(130))
        }
        try await Task.sleep(for: .milliseconds(900))
        sampler.stop()
        moves.append(try read("quick", sampler))
        // The first switch may come from a keyboard of another height.
        for move in moves {
            XCTAssertLessThanOrEqual(move.composerStray, 0.5, move.line)
            XCTAssertLessThanOrEqual(move.newestStray, 0.5, move.line)
            XCTAssertLessThanOrEqual(move.travel, 0.5, move.line)
        }
    }

    /// The panel before any keyboard has come up in this chat, then the
    /// keyboard: one move at the most, and none after it.
    func testThePanelFirst() async throws {
        let (chat, _, sampler) = try await screen()
        _ = try await move("panel first", sampler, settle: 1.5) { chat.stickers.toggle() }
        XCTAssertTrue(chat.stickers.isOpen)
        let first = try await move("then keyboard", sampler) { chat.stickers.toggle() }
        assertEases(first)
        // Opened with no keyboard seen yet, the panel has the height the app
        // knows this screen's keyboard by (`StickerPanelLayout.estimate`).
        XCTAssertLessThanOrEqual(first.travel, 0.5, "the panel's first height isn't the keyboard's\n\(first.line)")
        print(heights(chat))
        for index in 0..<4 {
            let next = try await move("after \(index + 1)", sampler) { chat.stickers.toggle() }
            XCTAssertLessThanOrEqual(max(next.travel, next.composerStray, next.newestStray), 0.5, next.line)
            print(heights(chat))
        }
    }

    /// The height kept is another keyboard's, 40 shorter and then 40
    /// taller: the panel eases there, the keyboard eases back, and from
    /// then on they match.
    func testAnotherHeightEasesOnceThenMatches() async throws {
        let (chat, window, sampler) = try await screen()
        _ = try await move("keyboard up", sampler, settle: 1.5) { chat.card.focus() }
        let own = try XCTUnwrap(KeyboardHeightWatch.shared.height(in: window), "the keyboard's height was kept as it came up")
        // The shortest keyboards have none 40 shorter that would be kept.
        for other in [own - 40, own + 40] where other >= KeyboardHeights.least {
            KeyboardHeightWatch.shared.learn(other, in: window)
            let there = try await move("panel \(other) over \(own)", sampler) { chat.stickers.toggle() }
            XCTAssertEqual(there.travel, 40, accuracy: 0.5, "\(there.line)\n\(heights(chat))")
            assertEases(there)
            let back = try await move("back to \(own)", sampler) { chat.stickers.toggle() }
            XCTAssertEqual(back.travel, 40, accuracy: 0.5, back.line)
            assertEases(back)
            XCTAssertEqual(KeyboardHeightWatch.shared.height(in: window), own)
            for _ in 0..<2 {
                let next = try await move("matched", sampler) { chat.stickers.toggle() }
                XCTAssertLessThanOrEqual(max(next.travel, next.composerStray, next.newestStray), 0.5, next.line)
            }
        }
    }
}
#endif
