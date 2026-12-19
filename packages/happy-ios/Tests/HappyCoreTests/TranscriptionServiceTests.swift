import Foundation
import XCTest
@testable import HappyCore

/// Settings › Agents › Dictation: which backend a recording uses, and the
/// upload to an OpenAI-compatible transcription service.
final class DictationSettingsTests: XCTestCase {
    private func settings(_ keychain: FakeKeychain = FakeKeychain()) -> DictationSettings {
        DictationSettings(storage: InMemoryKeyValueStore(), keys: TranscriptionKeyStore(backend: keychain))
    }

    func testThePhoneIsTheDefault() {
        let settings = settings()
        XCTAssertEqual(settings.backend, .device)
        XCTAssertNil(settings.active)
        XCTAssertEqual(settings.model, "whisper-1")
    }

    func testTheServiceIsUsedOnlyWhenChosen() {
        let settings = settings()
        settings.serviceURL = "https://stt.example.com"
        XCTAssertNotNil(settings.configuredService)
        XCTAssertNil(settings.active, "set up but not chosen: the phone")
        settings.backend = .service
        XCTAssertEqual(settings.active?.endpoint.absoluteString, "https://stt.example.com/v1/audio/transcriptions")
        settings.backend = .device
        XCTAssertNil(settings.active)
    }

    func testChosenWithoutAValidAddressNothingIsUploaded() {
        let settings = settings()
        settings.backend = .service
        XCTAssertNil(settings.active)
        settings.serviceURL = "http://stt.example.com"
        XCTAssertNil(settings.active, "plain http to a public host is refused")
        settings.serviceURL = "ftp://stt.example.com"
        XCTAssertNil(settings.active)
    }

    func testTheKeyLivesInTheKeychainThisDeviceOnly() throws {
        let keychain = FakeKeychain()
        let settings = settings(keychain)
        settings.serviceURL = "https://stt.example.com"
        settings.backend = .service
        XCTAssertNil(settings.active?.apiKey)
        try settings.setKey("  secret  ")
        XCTAssertTrue(settings.hasKey)
        XCTAssertEqual(settings.active?.apiKey, "secret")
        XCTAssertEqual(keychain.services, [TranscriptionKeyStore.service])
        XCTAssertTrue(keychain.calls.contains {
            if case .add(TranscriptionKeyStore.service, _, .afterFirstUnlockThisDeviceOnly) = $0 { return true }
            return false
        })
        XCTAssertEqual(try TranscriptionKeyStore(backend: keychain).entry(), .init(origin: "https://stt.example.com:443", key: "secret"),
                       "the key and the server it is for, in one item")
        try settings.setKey("")
        XCTAssertFalse(settings.hasKey)
        XCTAssertNil(settings.active?.apiKey)
    }

    func testTheKeyStaysWithTheServerItWasEnteredFor() throws {
        let settings = settings()
        XCTAssertThrowsError(try settings.setKey("before-any-address"), "a key needs an address to belong to")
        settings.serviceURL = "https://stt.example.com"
        XCTAssertFalse(settings.hasKey)
        try settings.setKey("first")
        XCTAssertTrue(settings.hasKey)
        settings.serviceURL = "https://stt.example.com/v1/"
        XCTAssertTrue(settings.hasKey, "same scheme, host and port")
        settings.serviceURL = "https://STT.example.com:443"
        XCTAssertTrue(settings.hasKey)
        settings.serviceURL = "https://other.example.com"
        XCTAssertFalse(settings.hasKey, "another server never gets this key")
        try settings.setKey("second")
        settings.serviceURL = "https://other.example.com:8443"
        XCTAssertFalse(settings.hasKey, "another port is another server")
        try settings.setKey("third")
        settings.serviceURL = ""
        XCTAssertFalse(settings.hasKey)
    }

    func testAKeyTheKeychainKeptStaysWithItsServer() throws {
        let settings = DictationSettings(storage: InMemoryKeyValueStore(), keys: TranscriptionKeyStore(backend: KeepingKeychain()))
        settings.serviceURL = "https://stt.example.com"
        try settings.setKey("first")
        XCTAssertEqual(settings.configuredService?.apiKey, "first")
        settings.serviceURL = "https://other.example.com"
        XCTAssertNil(settings.configuredService?.apiKey, "a delete that failed never hands the key on")
        XCTAssertFalse(settings.hasKey)
        settings.serviceURL = "https://stt.example.com/v1"
        XCTAssertEqual(settings.configuredService?.apiKey, "first", "back where it was entered")
    }

    func testAServicesWordsComeAsADraftUnlessAskedToSend() {
        let settings = settings()
        XCTAssertFalse(settings.sendsRightAway, "words heard only after the stop are looked over first")
        settings.sendsRightAway = true
        XCTAssertTrue(settings.sendsRightAway)
        settings.sendsRightAway = false
        XCTAssertFalse(settings.sendsRightAway)
    }

    func testWhatGoesOutAtOnce() {
        // The phone's words follow the gesture, whatever the setting.
        XCTAssertTrue(DictationSettings.sends(gestureSends: true, viaService: false, serviceSends: false))
        XCTAssertFalse(DictationSettings.sends(gestureSends: false, viaService: false, serviceSends: true), "stop leaves a draft")
        // A service's: only when asked to send right away.
        XCTAssertFalse(DictationSettings.sends(gestureSends: true, viaService: true, serviceSends: false))
        XCTAssertTrue(DictationSettings.sends(gestureSends: true, viaService: true, serviceSends: true))
        XCTAssertFalse(DictationSettings.sends(gestureSends: false, viaService: true, serviceSends: true), "stop leaves a draft")
    }

    func testAnEmptyModelFallsBackToTheDefault() {
        let settings = settings()
        settings.model = "large-v3"
        XCTAssertEqual(settings.model, "large-v3")
        settings.model = "   "
        XCTAssertEqual(settings.model, "whisper-1")
    }
}

final class TranscriptionServiceURLTests: XCTestCase {
    func testAcceptsHTTPSAndLocalHTTP() {
        XCTAssertNotNil(TranscriptionService.baseURL("https://stt.example.com"))
        XCTAssertNotNil(TranscriptionService.baseURL(" https://stt.example.com/ "))
        XCTAssertNotNil(TranscriptionService.baseURL("http://localhost:8000"))
        XCTAssertNotNil(TranscriptionService.baseURL("http://studio.local:8787"))
        XCTAssertNotNil(TranscriptionService.baseURL("http://192.168.178.20:8787"))
        XCTAssertNotNil(TranscriptionService.baseURL("http://100.93.1.2:8787"))
    }

    func testRefusesWhatShouldNotCarryAudio() {
        XCTAssertNil(TranscriptionService.baseURL(""))
        XCTAssertNil(TranscriptionService.baseURL("stt.example.com"))
        XCTAssertNil(TranscriptionService.baseURL("http://stt.example.com"))
        XCTAssertNil(TranscriptionService.baseURL("http://8.8.8.8"))
        XCTAssertNil(TranscriptionService.baseURL("https://user:pw@stt.example.com"))
        XCTAssertNil(TranscriptionService.baseURL("https://stt.example.com/?token=x"))
        // A name that only starts like a private address is a public host.
        XCTAssertNil(TranscriptionService.baseURL("http://10.1.2.3.example.com"))
        XCTAssertNil(TranscriptionService.baseURL("http://192.168.1.example.com"))
        XCTAssertNil(TranscriptionService.baseURL("http://10.1.2.300"))
        XCTAssertNil(TranscriptionService.baseURL("http://10.1..3"))
    }

    func testTheEndpointIsOpenAIsPath() {
        func endpoint(_ base: String) -> String? {
            TranscriptionService.baseURL(base).map { TranscriptionService(baseURL: $0, model: "m", apiKey: nil).endpoint.absoluteString }
        }
        XCTAssertEqual(endpoint("https://api.example.com"), "https://api.example.com/v1/audio/transcriptions")
        XCTAssertEqual(endpoint("https://api.example.com/"), "https://api.example.com/v1/audio/transcriptions")
        XCTAssertEqual(endpoint("https://api.example.com/v1"), "https://api.example.com/v1/audio/transcriptions")
        XCTAssertEqual(endpoint("https://example.com/stt/"), "https://example.com/stt/v1/audio/transcriptions")
    }
}

final class TranscriptionClientTests: XCTestCase {
    private let service = TranscriptionService(baseURL: URL(string: "https://stt.example.com")!, model: "whisper-1", apiKey: "secret")
    private let route = "POST /v1/audio/transcriptions"

    func testModelsUseTheConfiguredOriginAndNeverSendAudio() async throws {
        let settings = DictationSettings(storage: InMemoryKeyValueStore(), keys: TranscriptionKeyStore(backend: KeepingKeychain()))
        settings.serviceURL = "https://stt.example.com/stt/v1/"
        try settings.setKey("first")
        let http = FakeHTTP()
        let client = TranscriptionClient(transport: http)
        let get = "GET /stt/v1/models"
        http.onRaw(get, #"{"object":"list","data":[{"id":"parakeet"},{"id":"cohere","created":0},{"id":"cohere"}]}"#)
        let models = try await client.models(XCTUnwrap(settings.configuredService))
        XCTAssertEqual(models.choices, ["cohere", "parakeet"])
        let request = try XCTUnwrap(http.requests(get).first)
        XCTAssertEqual(request.url.absoluteString, "https://stt.example.com/stt/v1/models")
        XCTAssertEqual(request.headers["Authorization"], "Bearer first")
        XCTAssertNil(request.body)
        settings.serviceURL = "https://stt.example.com:8443/stt/"
        _ = try await client.models(XCTUnwrap(settings.configuredService))
        let changed = try XCTUnwrap(http.requests(get).last)
        XCTAssertEqual(changed.url.port, 8443)
        XCTAssertNil(changed.headers["Authorization"])
    }

    func testOnlyOpenAIHasFilteredChoicesAndChecksAgainstEveryID() async throws {
        let http = FakeHTTP()
        http.onRaw("GET /v1/models", #"{"data":[{"id":"chat"},{"id":"whisper-1"},{"id":"gpt-4o-transcribe"}]}"#)
        let client = TranscriptionClient(transport: http)
        var openAI = service
        openAI.baseURL = URL(string: "https://api.openai.com/v1")!
        let models = try await client.models(openAI)
        XCTAssertEqual(models.choices, ["gpt-4o-transcribe", "whisper-1"])
        XCTAssertTrue(models.ids.contains("chat"))
        let custom = try await client.models(service)
        XCTAssertTrue(custom.choices.contains("chat"))
    }

    func testEmptyModelsAreDistinctFromFailures() async throws {
        let get = "GET /v1/models"
        let http = FakeHTTP()
        http.onRaw(get, #"{"data":[]}"#)
        let empty = try await TranscriptionClient(transport: http).models(service)
        XCTAssertTrue(empty.ids.isEmpty)
        let cases: [(Int, String, TranscriptionFailure)] = [
            (302, "", .rejected(302)), (401, "", .unauthorized), (404, "", .rejected(404)),
            (200, "{}", .malformed), (200, #"{"data":[{"id":" "}]}"#, .malformed),
            (200, #"{"data":[{"id":"a\r\nb"}]}"#, .malformed),
        ]
        for (status, body, expected) in cases {
            let http = FakeHTTP()
            http.onRaw(get, body, status: status)
            do {
                _ = try await TranscriptionClient(transport: http).models(service)
                XCTFail("Expected a list failure")
            } catch { XCTAssertEqual(error, expected) }
        }
        do {
            _ = try await TranscriptionClient(transport: StalledHTTP(), timeout: .milliseconds(50)).models(service)
            XCTFail("Expected a timeout")
        } catch { XCTAssertEqual(error, .timedOut) }
    }

    func testSendsTheRecordingAsMultipartWithTheKey() async throws {
        let http = FakeHTTP()
        http.onRaw(route, #"{"text":" Bitte den Merge Request rebasen. "}"#)
        let text = try await TranscriptionClient(transport: http).transcribe(Data("AUDIO".utf8), fileName: "dictation.m4a", mimeType: "audio/mp4", language: "de", service: service)
        XCTAssertEqual(text, "Bitte den Merge Request rebasen.")
        let request = try XCTUnwrap(http.requests(route).first)
        XCTAssertEqual(request.headers["Authorization"], "Bearer secret")
        let contentType = try XCTUnwrap(request.headers["Content-Type"])
        XCTAssertTrue(contentType.hasPrefix("multipart/form-data; boundary="))
        let body = String(decoding: try XCTUnwrap(request.body), as: UTF8.self)
        XCTAssertTrue(body.contains("name=\"model\"\r\n\r\nwhisper-1\r\n"))
        XCTAssertTrue(body.contains("name=\"language\"\r\n\r\nde\r\n"))
        XCTAssertTrue(body.contains("name=\"response_format\"\r\n\r\njson\r\n"))
        XCTAssertTrue(body.contains("name=\"file\"; filename=\"dictation.m4a\"\r\nContent-Type: audio/mp4\r\n\r\nAUDIO\r\n"))
    }

    func testNoKeyNoAuthorizationAndNoLanguageLetsTheServiceDetect() async throws {
        let http = FakeHTTP()
        http.onRaw(route, #"{"text":"ok"}"#)
        var open = service
        open.apiKey = nil
        _ = try await TranscriptionClient(transport: http).transcribe(Data(), fileName: "a.m4a", mimeType: "audio/mp4", language: nil, service: open)
        let request = try XCTUnwrap(http.requests(route).first)
        XCTAssertNil(request.headers["Authorization"])
        XCTAssertFalse(String(decoding: request.body ?? Data(), as: UTF8.self).contains("name=\"language\""))
    }

    func testStatusesBecomeFailuresThePersonCanActOn() async {
        let cases: [(Int, String, TranscriptionFailure)] = [
            (401, "{}", .unauthorized),
            (403, "{}", .unauthorized),
            (413, "{}", .tooLarge),
            (504, "{}", .timedOut),
            (500, "{}", .serverError(500)),
            (400, "{}", .rejected(400)),
            (200, "not json", .malformed),
            (200, #"{"error":"x"}"#, .malformed),
        ]
        for (status, body, expected) in cases {
            let http = FakeHTTP()
            http.onRaw(route, body, status: status)
            do {
                _ = try await TranscriptionClient(transport: http).transcribe(Data(), fileName: "a.m4a", mimeType: "audio/mp4", language: nil, service: service)
                XCTFail("\(status) should fail")
            } catch {
                XCTAssertEqual(error as? TranscriptionFailure, expected, "\(status) \(body)")
            }
        }
    }

    func testNothingHeardIsAnEmptyTranscriptNotAFailure() async throws {
        let http = FakeHTTP()
        http.onRaw(route, #"{"text":"   "}"#)
        let text = try await TranscriptionClient(transport: http).transcribe(Data(), fileName: "a.m4a", mimeType: "audio/mp4", language: nil, service: service)
        XCTAssertEqual(text, "")
    }

    func testNetworkErrorsAreUnreachableOrTimedOut() async {
        let cases: [(URLError.Code, TranscriptionFailure)] = [
            (.notConnectedToInternet, .unreachable),
            (.cannotFindHost, .unreachable),
            (.cannotConnectToHost, .unreachable),
            (.timedOut, .timedOut),
            (.cancelled, .cancelled),
        ]
        for (code, expected) in cases {
            let http = FakeHTTP()
            http.on(route) { _ in throw URLError(code) }
            do {
                _ = try await TranscriptionClient(transport: http).transcribe(Data(), fileName: "a.m4a", mimeType: "audio/mp4", language: nil, service: service)
                XCTFail("\(code) should fail")
            } catch {
                XCTAssertEqual(error as? TranscriptionFailure, expected)
            }
        }
    }

    func testASlowServiceTimesOut() async {
        let client = TranscriptionClient(transport: StalledHTTP(), timeout: .milliseconds(50))
        do {
            _ = try await client.transcribe(Data(), fileName: "a.m4a", mimeType: "audio/mp4", language: nil, service: service)
            XCTFail("should time out")
        } catch {
            XCTAssertEqual(error as? TranscriptionFailure, .timedOut)
        }
    }

    func testCancellingStopsTheUpload() async {
        let client = TranscriptionClient(transport: StalledHTTP(), timeout: .seconds(30))
        let service = service
        let task = Task { () -> TranscriptionFailure? in
            do {
                _ = try await client.transcribe(Data(), fileName: "a.m4a", mimeType: "audio/mp4", language: nil, service: service)
                return nil
            } catch {
                return error as? TranscriptionFailure
            }
        }
        try? await Task.sleep(for: .milliseconds(20))
        task.cancel()
        let failure = await task.value
        XCTAssertEqual(failure, .cancelled)
    }

    func testTheProbeIsSilenceAsAWAV() async throws {
        XCTAssertEqual(String(decoding: TranscriptionClient.probeAudio.prefix(4), as: UTF8.self), "RIFF")
        XCTAssertEqual(TranscriptionClient.probeAudio.count, 44 + 16_000)
        let http = FakeHTTP()
        http.onRaw(route, #"{"text":""}"#)
        try await TranscriptionClient(transport: http).check(service)
        let body = String(decoding: try XCTUnwrap(http.requests(route).first?.body), as: UTF8.self)
        XCTAssertTrue(body.contains("filename=\"probe.wav\"\r\nContent-Type: audio/wav"))
    }
}

final class DictationDeliveryTests: XCTestCase {
    func testOnlyTheLatestRecordingDelivers() {
        var delivery = DictationDelivery()
        let first = delivery.begin()
        XCTAssertTrue(delivery.accepts(first))
        let second = delivery.begin()
        XCTAssertFalse(delivery.accepts(first), "an earlier recording's late answer goes nowhere")
        XCTAssertTrue(delivery.accepts(second))
    }

    func testCancelOrLeavingTheChatRevokes() {
        var delivery = DictationDelivery()
        let ticket = delivery.begin()
        delivery.revoke()
        XCTAssertFalse(delivery.accepts(ticket))
    }
}

/// A transport that never answers until cancelled.
private struct StalledHTTP: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        try await Task.sleep(for: .seconds(3600))
        throw URLError(.timedOut)
    }
}

/// A Keychain whose deletes don't take: the key stays.
private final class KeepingKeychain: KeychainBackend, @unchecked Sendable {
    private let inner = FakeKeychain()
    func copyData(_ query: KeychainItemQuery) throws -> Data? { try inner.copyData(query) }
    func add(_ query: KeychainItemQuery, data: Data, accessibility: KeychainAccessibility) throws -> KeychainAddResult {
        try inner.add(query, data: data, accessibility: accessibility)
    }
    func update(_ query: KeychainItemQuery, data: Data) throws { try inner.update(query, data: data) }
    func update(_ query: KeychainItemQuery, data: Data, accessibility: KeychainAccessibility) throws {
        try inner.update(query, data: data, accessibility: accessibility)
    }
    func delete(_ query: KeychainItemQuery) {}
}
