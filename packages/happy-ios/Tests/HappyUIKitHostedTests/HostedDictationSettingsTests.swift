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
        XCTAssertEqual(page.shownRow("dictation-key")?.value, "None")
        XCTAssertEqual(page.shownRow("dictation-test")?.dimmed, true, "nothing to test without an address")
    }

    func testAChosenServiceShowsItsHostAndThatAKeyIsSet() throws {
        let settings = settings()
        settings.serviceURL = "https://transcribe.example.com"
        settings.backend = .service
        try settings.setKey("secret")
        let page = DictationSettingsViewController(settings: settings)
        page.loadViewIfNeeded()
        XCTAssertEqual(page.shownRow("dictation-backend")?.value, "Transcription service")
        XCTAssertEqual(page.shownRow("dictation-url")?.value, "transcribe.example.com")
        XCTAssertEqual(page.shownRow("dictation-key")?.value, "Set")
        XCTAssertEqual(page.shownRow("dictation-test")?.dimmed, false)
        XCTAssertFalse(page.shownRowIDs.joined().compactMap { page.shownRow($0)?.value }.contains("secret"))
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
