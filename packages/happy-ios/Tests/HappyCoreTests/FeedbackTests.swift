import Foundation
import HappyTestSupport
import HappyWire
import XCTest
@testable import HappyCore

/// What feedback sends in every mode, what each answer says to the person,
/// and that no written word is lost. Nothing here reaches a network.
@MainActor
final class FeedbackTests: XCTestCase {
    private let server = "https://acme.happy-clusters.com"
    private let instance = "tz4a98xxat96iws9zmbrgj3a"
    private let chat = "happy://agents/xc7znsysb805b6u1ykr0naqq"

    // MARK: The body, mode by mode

    private func body(_ context: FeedbackContext, text: String = "It works", appVersion: String? = "2027.1.1", os: String? = "iOS 26.1") throws -> JSONValue {
        let id = try XCTUnwrap(UUID(uuidString: "6F9619FF-8B86-4D01-B42D-00CF4FC964FF"))
        let report = FeedbackReport(id: id, text: text, appVersion: appVersion, os: os, context: context)
        return try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(report))
    }

    private func expected(agentVersion: JSONValue, sentFrom: JSONValue) -> JSONValue {
        .object([
            "id": .string("6f9619ff-8b86-4d01-b42d-00cf4fc964ff"), "text": .string("It works"), "client": .string("ios"),
            "appVersion": .string("2027.1.1"), "os": .string("iOS 26.1"), "agentVersion": agentVersion, "sentFrom": sentFrom,
        ])
    }

    func testAHappyCloudServerIsNamedWithTheOpenPage() throws {
        let place = FeedbackPlace(kind: .chat, link: chat, server: server, instanceId: instance)
        XCTAssertEqual(
            try body(FeedbackContext(agentVersion: "0.4.87", place: place)),
            expected(agentVersion: .string("0.4.87"), sentFrom: .object(["serverName": .string("acme"), "serverId": .string(instance), "link": .string(chat)]))
        )
    }

    func testAPairedOrSelfHostedHappyAgentSendsItsPageAndNeverItsServer() throws {
        for server in ["https://happy.acme.dev", "https://acme.happy-clusters.com.evil.dev", nil] {
            let place = FeedbackPlace(kind: .page, link: "happy://artifacts/a1", server: server, instanceId: instance)
            XCTAssertEqual(
                try body(FeedbackContext(agentVersion: "0.4.87", place: place)),
                expected(agentVersion: .string("0.4.87"), sentFrom: .object(["serverName": .null, "serverId": .null, "link": .string("happy://artifacts/a1")]))
            )
        }
    }

    func testHappyCLIAndSignedOutSendOnlyTheApp() throws {
        XCTAssertEqual(try body(.none), expected(agentVersion: .null, sentFrom: .null))
    }

    func testNothingOpenSendsNoPlace() throws {
        XCTAssertEqual(try body(FeedbackContext(agentVersion: "0.4.87", place: nil)), expected(agentVersion: .string("0.4.87"), sentFrom: .null))
    }

    // MARK: Fields the intake would refuse

    func testAServerIdTheIntakeRefusesIsLeftOut() throws {
        for bad in ["6f9619ff-8b86-4d01-b42d-00cf4fc964ff", "tz4a98xxat96iws9zmbrgj3", "TZ4a98xxat96iws9zmbrgj3a", "9z4a98xxat96iws9zmbrgj3a", ""] {
            let place = try XCTUnwrap(FeedbackPlace(kind: .chat, link: chat, server: server, instanceId: bad))
            XCTAssertNil(place.serverId, bad)
            XCTAssertEqual(place.serverName, "acme")
        }
        XCTAssertNil(FeedbackPlace(kind: .chat, link: chat, server: server, instanceId: nil)?.serverId)
    }

    func testALinkTheIntakeRefusesIsNoPlace() {
        let long = "happy://agents/" + String(repeating: "a", count: 486)
        for bad in [nil, "", "happy://", "https://link.happy.page/", "https://acme.happybases.com/x", "file:///etc/hosts", "happy://a b", "happy://agents/é", long] {
            XCTAssertNil(FeedbackPlace(kind: .chat, link: bad, server: server, instanceId: instance), bad ?? "nil")
        }
        XCTAssertNotNil(FeedbackPlace(kind: .chat, link: String(long.dropLast()), server: server, instanceId: instance), "500 characters")
        XCTAssertNotNil(FeedbackPlace(kind: .page, link: "https://link.happy.page/agents/a1", server: server, instanceId: instance))
    }

    func testVersionsAreCutToOneHundredCodePoints() throws {
        let long = String(repeating: "👩‍💻", count: 50)
        let sent = try body(FeedbackContext(agentVersion: long, place: nil), appVersion: "\0" + long, os: "  ")
        XCTAssertEqual(sent["agentVersion"]?.stringValue?.unicodeScalars.count, 100)
        XCTAssertEqual(sent["appVersion"]?.stringValue?.unicodeScalars.count, 100)
        XCTAssertEqual(sent["os"], .null)
    }

    // MARK: The request

    private func post(status: Int, headers: [String: String] = [:]) async -> (failure: FeedbackFailure?, requests: [HTTPRequest]) {
        let http = AnswerHTTP(status: status, headers: headers)
        let report = FeedbackReport(id: UUID(), text: "Hi 👋 \u{2028}", appVersion: nil, os: nil, context: .none)
        let failure = await Feedback.post(report, over: http)
        return (failure, http.requests)
    }

    func testItGoesOnceToHappyCloudWithNothingThatSaysWhoSentIt() async throws {
        let (failure, requests) = await post(status: 204)
        XCTAssertNil(failure)
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(requests.count, 1)
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.url.absoluteString, HappyCloud.api + "/v0/feedback")
        XCTAssertEqual(request.headers, ["Content-Type": "application/json"])
        let sent = try String(decoding: XCTUnwrap(request.body), as: UTF8.self)
        XCTAssertTrue(sent.contains("👋"), "plain UTF-8: escaped, a long report would pass the intake's size")
    }

    func testWhatEachAnswerMeans() async {
        for status in [400, 500, 503] {
            let (failure, requests) = await post(status: status)
            XCTAssertEqual(failure, .refused)
            XCTAssertEqual(requests.count, 1, "never again by itself")
        }
        let large = await post(status: 413).failure
        XCTAssertEqual(large, .tooLong)
        for (wait, minutes) in [("0", 1), ("60", 1), ("61", 2), ("3600", 60), ("soon", 1), ("-5", 1)] {
            let busy = await post(status: 429, headers: ["retry-after": wait]).failure
            XCTAssertEqual(busy, .busy(minutes: minutes), wait)
        }
        let unsaid = await post(status: 429).failure
        XCTAssertEqual(unsaid, .busy(minutes: 1))
    }

    func testNoAnswerIsUnreachable() async {
        let report = FeedbackReport(id: UUID(), text: "Hi", appVersion: nil, os: nil, context: .none)
        let offline = await Feedback.post(report, over: AnswerHTTP(status: nil))
        XCTAssertEqual(offline, .unreachable)
        let silent = await Feedback.post(report, over: AnswerHTTP(status: 204, delay: .seconds(60)), waiting: .milliseconds(20))
        XCTAssertEqual(silent, .unreachable)
    }

    // MARK: The store

    private func make() -> (FeedbackStore, Intake) {
        let intake = Intake()
        return (FeedbackStore(appVersion: "2027.1.1", os: "iOS 26.1") { await intake.take($0) }, intake)
    }

    private func settled(_ store: FeedbackStore) async {
        while store.state.phase == .sending { await Task.yield() }
    }

    func testARetryIsTheSameReportWholeAndAnEditIsAnother() async throws {
        let (store, intake) = make()
        intake.answers = [.unreachable, .refused, .busy(minutes: 3), nil]
        let first = FeedbackContext(agentVersion: "0.4.87", place: FeedbackPlace(kind: .chat, link: chat, server: server, instanceId: instance))
        store.write("  Sidebar jumps\n")
        store.submit(first)
        XCTAssertEqual(store.state.phase, .sending)
        XCTAssertFalse(store.state.sendable)
        store.write("Typed meanwhile")
        XCTAssertEqual(store.state.text, "  Sidebar jumps\n", "what is being sent stays")
        await settled(store)
        XCTAssertEqual(store.state.failure, .unreachable)
        XCTAssertEqual(store.state.text, "  Sidebar jumps\n", "a failed send keeps the words")
        XCTAssertEqual(store.state.context, first)
        // From elsewhere, after more white space: the same report whole.
        store.write("Sidebar jumps ")
        XCTAssertEqual(store.state.failure, .unreachable)
        store.submit(.none)
        await settled(store)
        XCTAssertEqual(intake.reports[1], intake.reports[0])
        XCTAssertEqual(store.state.failure, .refused)
        // Edited, it is another report, from where the person is now.
        store.write("Sidebar jumps sideways")
        XCTAssertNil(store.state.failure)
        XCTAssertNil(store.state.context)
        store.submit(.none)
        await settled(store)
        XCTAssertNotEqual(intake.reports[2].id, intake.reports[0].id)
        XCTAssertEqual(intake.reports[2].context, .none)
        XCTAssertEqual(store.state.failure, .busy(minutes: 3))
        store.submit(first)
        await settled(store)
        XCTAssertEqual(intake.reports[3], intake.reports[2])
        XCTAssertEqual(store.state, FeedbackStore.State(phase: .sent))
        store.write("Too early")
        XCTAssertEqual(store.state.text, "")
        store.restart()
        store.write("Sidebar jumps")
        store.submit(.none)
        await settled(store)
        XCTAssertNotEqual(intake.reports[4].id, intake.reports[0].id, "the same words after a thank-you are new feedback")
    }

    func testOnlyWordsWithinTheLimitAreSent() async {
        let (store, intake) = make()
        for blank in ["", " \n\t\u{3000}", "\0"] {
            store.write(blank)
            XCTAssertFalse(store.state.sendable)
        }
        // Code points, not letters as read: a family is seven.
        store.write(" " + String(repeating: "a", count: 9_993) + "👨‍👩‍👧‍👦 ")
        XCTAssertTrue(store.state.sendable)
        store.write(store.state.text + "b")
        XCTAssertTrue(store.state.tooLong)
        XCTAssertFalse(store.state.sendable)
        store.submit(.none)
        XCTAssertEqual(store.state.phase, .writing)
        XCTAssertTrue(intake.reports.isEmpty)
    }

    func testWhatTheIntakeFindsTooLongWaitsForAnEdit() async {
        let (store, intake) = make()
        intake.answers = [.tooLong]
        store.write("Long")
        store.submit(.none)
        await settled(store)
        XCTAssertTrue(store.state.tooLong)
        XCTAssertFalse(store.state.sendable)
        store.write("Lon")
        XCTAssertFalse(store.state.tooLong)
        XCTAssertTrue(store.state.sendable)
    }

    func testADraftOutlivesTheSheetThatWroteIt() {
        let (store, _) = make()
        var seen: [String] = []
        let first = store.watch { seen.append($0.text) }
        store.write("Half a thought")
        store.stop(first)
        store.write("Half a thought more")
        XCTAssertEqual(seen, ["", "Half a thought"])
        var reopened: FeedbackStore.State?
        _ = store.watch { reopened = $0 }
        XCTAssertEqual(reopened?.text, "Half a thought more")
    }

    func testADraftAndItsReportOutliveTheApp() async throws {
        let directory = TestScratch.directory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = try XCTUnwrap(FeedbackDraft.file(in: directory)), intake = Intake()
        func launch(_ version: String) -> FeedbackStore { FeedbackStore(appVersion: version, os: "iOS 26.1", draft: file) { await intake.take($0) } }
        let first = FeedbackContext(agentVersion: "0.4.87", place: FeedbackPlace(kind: .chat, link: chat, server: server, instanceId: instance))

        let store = launch("2027.1.1")
        XCTAssertEqual(store.state, FeedbackStore.State())
        store.write("Half a")
        store.write("Half a thought")
        while file.read()?.text != "Half a thought" { try await Task.sleep(for: .milliseconds(20)) }
        #if canImport(Darwin)
        // The mark itself: macOS answers `isExcludedFromBackup` with false for a file that has it.
        XCTAssertGreaterThan(getxattr(file.url.path, "com.apple.metadata:com_apple_backup_excludeItem", nil, 0, 0, 0), 0, "out of backups")
        #endif

        // Sent without an answer, then updated: the same words are the same report whole.
        let again = launch("2027.1.1")
        XCTAssertEqual(again.state.text, "Half a thought")
        XCTAssertNil(again.state.context)
        intake.answers = [.unreachable, nil]
        again.submit(first)
        await settled(again)
        let updated = launch("2027.1.2")
        XCTAssertEqual(updated.state.text, "Half a thought")
        XCTAssertNil(updated.state.failure)
        XCTAssertEqual(updated.state.context, first)
        updated.submit(.none)
        await settled(updated)
        XCTAssertEqual(intake.reports.count, 2)
        XCTAssertEqual(intake.reports[1], intake.reports[0])
        XCTAssertNil(file.read(), "sent, nothing of it is kept")
    }

    // MARK: The agent's version

    func testHealthSaysWhichHappyAgentTheServerRuns() throws {
        func health(_ json: String) throws -> ServerHealth { try JSONDecoder().decode(ServerHealth.self, from: Data(json.utf8)) }
        let served = try health(#"{"ready":true,"version":{"protocol":33,"daemon":"0.4.87"},"capabilities":{"spaces":true}}"#)
        XCTAssertEqual(served, ServerHealth(capabilities: ["spaces": true], agentVersion: "0.4.87"))
        XCTAssertEqual(try JSONDecoder().decode(ServerHealth.self, from: JSONEncoder().encode(served)), served)
        for odd in [#"{}"#, #"{"version":"1"}"#, #"{"version":{"daemon":7}}"#] { XCTAssertNil(try health(odd).agentVersion) }
    }
}

/// One answer to every request; no status is no connection.
private final class AnswerHTTP: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var sent: [HTTPRequest] = []
    private let status: Int?
    private let headers: [String: String]
    private let delay: Duration?
    var requests: [HTTPRequest] { lock.withLock { sent } }

    init(status: Int?, headers: [String: String] = [:], delay: Duration? = nil) {
        self.status = status
        self.headers = headers
        self.delay = delay
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        lock.withLock { sent.append(request) }
        if let delay { try await Task.sleep(for: delay) }
        guard let status else { throw URLError(.notConnectedToInternet) }
        return HTTPResponse(status: status, body: Data(), headers: headers)
    }
}

/// What the intake took, answered in turn; stored once the answers run out.
@MainActor
private final class Intake {
    var answers: [FeedbackFailure?] = []
    private(set) var reports: [FeedbackReport] = []

    func take(_ report: FeedbackReport) -> FeedbackFailure? {
        reports.append(report)
        return answers.isEmpty ? nil : answers.removeFirst()
    }
}
