#if canImport(UIKit)
import Foundation
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// A Keychain that keeps its one item in memory.
private final class MemoryKeychain: KeychainBackend, @unchecked Sendable {
    private let lock = NSLock()
    private var items: [KeychainItemQuery: Data] = [:]
    func copyData(_ query: KeychainItemQuery) throws -> Data? { lock.withLock { items[query] } }
    func add(_ query: KeychainItemQuery, data: Data, accessibility: KeychainAccessibility) throws -> KeychainAddResult {
        lock.withLock {
            if items[query] != nil { return .duplicate }
            items[query] = data
            return .added
        }
    }
    func update(_ query: KeychainItemQuery, data: Data) throws { lock.withLock { items[query] = data } }
    func delete(_ query: KeychainItemQuery) { _ = lock.withLock { items.removeValue(forKey: query) } }
}

private struct DictationHTTP: HTTPTransport {
    var status = 200
    var list = #"{"data":[{"id":"parakeet"},{"id":"cohere"}]}"#

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        if request.method == "POST" { return HTTPResponse(status: 200, body: Data(#"{"text":""}"#.utf8)) }
        return HTTPResponse(status: status, body: Data(list.utf8))
    }
}

/// Settings › Agents › Dictation: on this iPhone by default; a service
/// shows its address, model and whether a key is set, never the key.
@MainActor
final class HostedDictationSettingsTests: XCTestCase {
    private func settings() -> DictationSettings {
        DictationSettings(storage: InMemoryKeyValueStore(), keys: TranscriptionKeyStore(backend: MemoryKeychain()))
    }

    func testThePhoneIsTheDefaultAndTheServiceIsUnset() {
        let page = DictationSettingsViewController(settings: settings())
        page.loadViewIfNeeded()
        XCTAssertEqual(page.title, "Dictation")
        XCTAssertEqual(page.shownRowIDs, [["dictation-backend"], ["dictation-url", "dictation-model", "dictation-key", "dictation-test"], ["dictation-sends"]])
        XCTAssertEqual(page.shownRow("dictation-sends")?.isOn, false, "a service's words come as a draft by default")
        XCTAssertEqual(page.shownRow("dictation-backend")?.value, "On this iPhone")
        XCTAssertNotNil(page.shownRow("dictation-backend")?.pullDown)
        XCTAssertEqual(page.shownRow("dictation-url")?.value, "Not set")
        XCTAssertEqual(page.shownRow("dictation-model")?.value, "whisper-1")
        XCTAssertNotNil(page.shownRow("dictation-model")?.action)
        XCTAssertEqual(page.shownRow("dictation-model")?.subtitle, Strings.DictationService.modelsNeedURL)
        XCTAssertEqual(page.shownRow("dictation-key")?.value, "None")
        XCTAssertEqual(page.shownRow("dictation-test")?.dimmed, true, "nothing to test without an address")
    }

    func testAChosenServiceShowsItsHostAndThatAKeyIsSet() throws {
        let settings = settings()
        settings.serviceURL = "https://transcribe.example.com"
        settings.backend = .service
        try settings.setKey("secret")
        let page = DictationSettingsViewController(settings: settings, transport: DictationHTTP())
        page.loadViewIfNeeded()
        XCTAssertEqual(page.shownRow("dictation-backend")?.value, "Transcription service")
        XCTAssertEqual(page.shownRow("dictation-url")?.value, "transcribe.example.com")
        XCTAssertEqual(page.shownRow("dictation-key")?.value, "Set")
        XCTAssertEqual(page.shownRow("dictation-test")?.dimmed, false)
        XCTAssertFalse(page.shownRowIDs.joined().compactMap { page.shownRow($0)?.value }.contains("secret"))
    }

    func testMenuMarksTheUnlistedSelectionAndKeepsOther() async throws {
        let settings = settings()
        settings.serviceURL = "https://stt.example.com"
        let page = DictationSettingsViewController(settings: settings, transport: DictationHTTP())
        page.loadViewIfNeeded()
        await page.modelLoad?.value
        let row = try XCTUnwrap(page.shownRow("dictation-model"))
        XCTAssertNil(row.action)
        XCTAssertEqual(row.subtitle, Strings.DictationService.modelUnlisted)
        let actions = try XCTUnwrap(row.pullDown?()?.children as? [UIAction])
        XCTAssertEqual(actions.map(\.title), ["whisper-1", "cohere", "parakeet", "Other…"])
        XCTAssertEqual(actions.first?.state, .on)
        XCTAssertEqual(actions.first?.subtitle, Strings.DictationService.modelUnlisted)
        let button = UIButton(primaryAction: actions[1])
        button.sendActions(for: .primaryActionTriggered)
        XCTAssertEqual(settings.model, "cohere")
        XCTAssertEqual(page.shownRow("dictation-model")?.value, "cohere")
        XCTAssertNil(page.shownRow("dictation-model")?.subtitle)
        let names = page.shownRow("dictation-model")?.pullDown?()?.children.map(\.title)
        XCTAssertEqual(names, ["cohere", "parakeet", "Other…"])
    }

    func testUnavailableListsKeepFreeTextAndExplainWhy() async {
        let settings = settings()
        settings.serviceURL = "https://stt.example.com"
        for server in [DictationHTTP(status: 404), DictationHTTP(status: 401), DictationHTTP(list: #"{"data":[]}"#)] {
            let page = DictationSettingsViewController(settings: settings, transport: server)
            page.loadViewIfNeeded()
            await page.modelLoad?.value
            let row = page.shownRow("dictation-model")
            XCTAssertNotNil(row?.action)
            XCTAssertNil(row?.pullDown)
            XCTAssertNotNil(row?.subtitle)
            if server.status == 404 { XCTAssertTrue(row?.subtitle?.contains("404") == true) }
        }
    }

    func testConnectionWaitsForModelsAndWarnsEvenIfTheProbeWorks() async throws {
        for model in ["whisper-1", "cohere"] {
            let settings = settings()
            settings.serviceURL = "https://stt.example.com"
            settings.model = model
            let page = DictationSettingsViewController(settings: settings, transport: DictationHTTP())
            page.loadViewIfNeeded()
            page.tapRow("dictation-test")
            for _ in 0..<100 where page.shownRow("dictation-test")?.value == nil {
                try await Task.sleep(for: .milliseconds(10))
            }
            let row = page.shownRow("dictation-test")
            XCTAssertEqual(row?.value, "Works")
            XCTAssertEqual(row?.subtitle, model == "cohere" ? nil : "Model not listed by the server")
            XCTAssertEqual(row?.subtitleLines, 0)
        }
    }

    func testFailuresSayWhatToDoWithoutTheKeyOrAddress() {
        let failures: [TranscriptionFailure] = [.unreachable, .timedOut, .unauthorized, .tooLarge, .serverError(502), .rejected(400), .malformed, .cancelled, .rejected(404)]
        let messages = failures.map(Strings.DictationService.failure)
        XCTAssertEqual(Set(messages).count, failures.count)
        XCTAssertTrue(messages[0].contains("can’t be reached"))
        XCTAssertTrue(messages[4].contains("502"))
        // A 404 is most often the wrong address, or a VPN that is off.
        XCTAssertTrue(messages[8].contains("server URL") && messages[8].contains("VPN"))
    }
}
#endif
