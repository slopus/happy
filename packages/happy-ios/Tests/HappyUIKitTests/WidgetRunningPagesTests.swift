#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import XCTest

private struct Offline: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response { HTTP1Response(status: 404) }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}
}

/// Whose widgets' pages are kept (`WidgetRunningPages`), and until when.
@MainActor
final class WidgetRunningPagesTests: XCTestCase {
    private let source = WidgetPageSource(widgetId: "clock", index: 0, digest: "d", title: "Clock")

    /// Removed with no screen of its own to say so (`Session.forget`), an
    /// account's pages end; another account's go on, and are its own.
    func testARemovedAccountsPagesEndAndNoOthers() async throws {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "pages-test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in Offline() })
        await account.agentConnections.setForeground(false)
        func connect(_ name: String) async throws -> String {
            let credentials = try JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"pages-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"test"}"#.utf8))
            return try await account.agentConnections.add(credentials, name: name).id
        }
        let one = try await connect("One"), two = try await connect("Two")
        let context = AppContext(account: account, variant: .preview, version: "test")
        let first = try XCTUnwrap(Session.session(for: one, context: context)), second = try XCTUnwrap(Session.session(for: two, context: context))
        addTeardownBlock { @MainActor in
            for id in [one, two] { Session.forget(id); try? await account.agentConnections.remove(id) }
        }
        func page(_ session: Session, starting: Bool) -> WidgetRunningPage? {
            session.widgetPages.running.page(for: source, at: nil, with: session.widgetPages, starting: starting)
        }
        let kept = try XCTUnwrap(page(second, starting: true))
        XCTAssertNotNil(page(first, starting: true))
        XCTAssertFalse(page(first, starting: false) === kept)

        try await account.agentConnections.remove(one)
        let end = ContinuousClock.now + .seconds(5)
        while !first.widgetPages.running.all.isEmpty, ContinuousClock.now < end { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(first.widgetPages.running.all.isEmpty)
        XCTAssertTrue(page(second, starting: false) === kept)

        Session.forget(two)
        XCTAssertTrue(second.widgetPages.running.all.isEmpty)
        XCTAssertNil(page(second, starting: true), "none starts once its session is over")
    }

    func testAnotherFilePlaceOrConversationIsAnotherPage() throws {
        let running = WidgetRunningPages(), offline = OfflineFile(directory: FileManager.default.temporaryDirectory.appendingPathComponent("pages-\(UUID())"))
        let client = AgentClient(transport: Offline(), token: "t", cluster: true)
        let pages = WidgetPages(client: client, files: WidgetBytes(offline: offline) { _, _, _ in nil },
                                styles: WidgetPageStyles(WidgetTexts(offline: offline, in: .pageStyles, download: { _ in nil }, reread: {})), running: running)
        func page(_ source: WidgetPageSource, at agent: String? = nil) -> WidgetRunningPage? { running.page(for: source, at: agent, with: pages, starting: true) }
        var file = source, spot = source, element = source
        file.digest = "e"; spot.spot = "sidebar"; element.element = "other"
        let all = [page(source), page(file), page(spot), page(element), page(source, at: "a"), page(source, at: "b")].compactMap { $0 }
        XCTAssertEqual(Set(all.map(ObjectIdentifier.init)).count, 6)
        XCTAssertTrue(page(source) === all[0])
        running.stop()
    }
}
#endif
