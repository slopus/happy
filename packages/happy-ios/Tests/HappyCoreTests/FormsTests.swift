import Foundation
@testable import HappyCore
import HappyWire
import XCTest

final class FormsTests: XCTestCase {
    private let now: Double = 1_797_000_000_000

    private func form(_ id: String, in set: FormFixtures.Set = .pending) -> FormRequest {
        FormFixtures.forms(set, agentId: "a1", now: now).first { $0.id == id }!
    }

    func testFixturesReadAsTheWire() {
        let forms = FormFixtures.forms(.pending, agentId: "a1", now: now)
        XCTAssertEqual(forms.map(\.id), ["frm_join", "frm_handbook", "frm_question", "frm_secret"])
        let join = forms[0]
        XCTAssertEqual(join.origin, .system)
        XCTAssertTrue(join.trusted)
        XCTAssertEqual(join.kind, .joinComputer)
        XCTAssertEqual(join.severity, .critical)
        XCTAssertEqual(join.urgency, .urgent)
        XCTAssertEqual(join.expiresAt, now + 120_000)
        XCTAssertEqual(join.onTimeout, FormRequest.Timeout(action: .deny))
        XCTAssertEqual(join.route, .serverAction)
        XCTAssertEqual(join.serverAction?.params["computerName"], .string("core"))
        XCTAssertNil(join.document, "a join is drawn from its actions")
        XCTAssertEqual(forms[1].document?.tree != nil, true)
        XCTAssertEqual(join.actions.map(\.id), ["approve", "deny"])
        XCTAssertEqual(forms[2].document?.inputs.map(\.input.name), ["suite"])
    }

    func testAnAgentCanNeverAskAsSecurity() {
        let impostor = form("frm_impostor", in: .trust)
        XCTAssertEqual(impostor.origin, .agent)
        XCTAssertFalse(impostor.security, "an agent's security flag is dropped")
        XCTAssertFalse(impostor.trusted)
        let look = FormLook(impostor)
        XCTAssertEqual(look.tone, .general)
        XCTAssertNil(look.severity, "only Happy's own forms are critical")
        XCTAssertNil(look.glyph, "the shield is Happy's alone")
        XCTAssertEqual(FormLook.label(impostor), "Question · Agent waiting", "nor critical")
        let join = FormLook(form("frm_join"))
        XCTAssertEqual(join.tone, .security)
        XCTAssertEqual(join.severity, .critical)
        XCTAssertEqual(join.glyph, "shield-checkmark-outline")
        XCTAssertEqual(FormLook.label(form("frm_join")), "Security · Computer access · Critical")
        XCTAssertNil(FormLook(form("frm_handbook")).glyph, "Happy's own forms but security prompts have no mark")
        XCTAssertEqual(FormLook(form("frm_handbook")).tone, .development)
        XCTAssertEqual(FormLook(form("frm_question")).tone, .development)
    }

    func testADocumentSplitsAtItsButtons() throws {
        let document = try XCTUnwrap(form("frm_handbook_big", in: .large).document)
        let (body, actions) = FormDocument.split(document)
        let bodyTree = try XCTUnwrap(body?.tree())
        guard case .box(_, let pages) = bodyTree.kind else { return XCTFail("a box") }
        XCTAssertEqual(pages.count, 4, "the four diffs scroll")
        let actionsTree = try XCTUnwrap(actions?.tree())
        guard case .box(_, let buttons) = actionsTree.kind else { return XCTFail("a box") }
        XCTAssertEqual(buttons.map(\.key), ["reject"], "the buttons stay pinned, without Apply")
        XCTAssertEqual(actions?.inputs.count, 0)
        XCTAssertEqual(form("frm_question_big", in: .large).document?.inputs.count, 3)

        let join = form("frm_secret")
        let split = FormDocument.split(try XCTUnwrap(join.document))
        XCTAssertNil(split.body, "only buttons: nothing scrolls")
        XCTAssertNotNil(split.actions?.tree())
    }

    func testAnOldHandbookReviewStaysReadableWithNothingToApply() throws {
        let review = form("frm_handbook")
        XCTAssertEqual(review.kind, .handbookApply)
        XCTAssertEqual(review.title, "Apply 2 handbook pages?")
        XCTAssertEqual(review.actions.map(\.id), ["reject"])
        XCTAssertEqual(review.actions.map(\.label), ["Dismiss"], "it undoes nothing, so it only closes the form")
        XCTAssertEqual(review.document?.elements["reject"]?["props"]?["label"]?.stringValue, "Dismiss")
        let (body, actions) = FormDocument.split(try XCTUnwrap(review.document))
        XCTAssertNotNil(body?.tree(), "its changes still show")
        XCTAssertNotNil(actions?.tree())
        XCTAssertNil(review.document?.elements["apply"])
        var blocking = review
        blocking.blocking = true
        XCTAssertNil(FormBlocked.line(blocking), "nothing waits on it")
        // One that had nothing but Apply shows its words, and one applied before says so.
        let bare = try XCTUnwrap(FormRequest(json: try JSONValue.decode(Data(#"""
        {"id": "f", "agentId": "a1", "title": "Apply 1 handbook page?", "createdAt": 1, "origin": "system", "kind": "handbook_apply", "status": "answered",
         "outcome": "applied", "actions": [{"id": "apply", "label": "Apply", "style": "primary"}],
         "document": {"genuiRender": 1, "root": "apply", "elements": {"apply": {"type": "button", "props": {"label": "Apply", "action": {"type": "submit"}}}}},
         "response": {"action": "apply", "by": "person", "answeredBy": {"userId": "u", "name": "Ann"}, "answeredAt": 5}}
        """#.utf8))))
        XCTAssertEqual(bare.actions, [])
        XCTAssertNil(bare.document?.tree())
        XCTAssertEqual(FormRecord(bare)?.outcome, .approved)
        XCTAssertEqual(FormRecord(bare)?.line.hasPrefix("Applied by Ann"), true)
    }

    func testTrayOrder() {
        let forms = FormFixtures.forms(.pending, agentId: "a1", now: now).reversed()
        // Security first (critical before normal), then blocking, then the oldest.
        XCTAssertEqual(FormOrder.tray(Array(forms)).map(\.id), ["frm_join", "frm_secret", "frm_question", "frm_handbook"])
        let summary = FormSummary(agentId: "a1", forms: Array(forms))
        XCTAssertEqual(summary, FormSummary(agentId: "a1", count: 4, severity: .critical, urgent: true, blocking: true, security: true,
                                            topLabel: "Security · Computer access", earliestExpiresAt: now + 120_000,
                                            formIds: ["frm_join", "frm_secret", "frm_question", "frm_handbook"]))
        XCTAssertNil(FormSummary(agentId: "a1", forms: FormFixtures.forms(.resolved, agentId: "a1", now: now).filter { !$0.isPending }))
    }

    func testSoonestToExpireGoesFirstAmongEquals() {
        var a = form("frm_question"), b = form("frm_question")
        a.id = "a"; b.id = "b"
        a.expiresAt = nil
        b.createdAt = a.createdAt + 1
        XCTAssertEqual(FormOrder.tray([a, b]).map(\.id), ["b", "a"], "one that never expires goes last")
        var c = form("frm_handbook")
        c.blocking = true
        var d = form("frm_handbook")
        d.id = "urgent"
        d.urgency = .urgent
        XCTAssertEqual(FormOrder.tray([d, c]).map(\.id), ["frm_handbook", "urgent"], "blocking before urgent")
    }

    func testBlockedLines() {
        XCTAssertEqual(FormBlocked.line(form("frm_join")), "Action blocked: join private computer “core”")
        XCTAssertEqual(FormBlocked.line(form("frm_question")), "The agent is waiting for your answer")
        XCTAssertNil(FormBlocked.line(form("frm_handbook")))
    }

    func testCountdown() {
        XCTAssertEqual(FormClock.remaining(form("frm_join"), now: now + 18_000), 102)
        XCTAssertEqual(FormClock.text(seconds: 102), "1:42")
        XCTAssertEqual(FormClock.soon, 10)
        XCTAssertEqual(FormClock.text(seconds: 0.2), "0:01")
        XCTAssertEqual(FormClock.text(seconds: 0), "Expiring…")
        XCTAssertEqual(FormClock.text(seconds: 7_500), "2h\u{00a0}05m")
        XCTAssertNil(FormClock.remaining(form("frm_handbook"), now: now))
        XCTAssertEqual(FormClock.onTimeout(form("frm_join")), "Denied when time runs out")
    }

    func testRecordsSayWhoWhenAndWhere() throws {
        let history = FormFixtures.forms(.resolved, agentId: "a1", now: now).filter { !$0.isPending }
        let utc = TimeZone(identifier: "UTC")!
        let locale = Locale(identifier: "en_US_POSIX")
        let lines = history.compactMap { FormRecord($0, timeZone: utc, locale: locale) }.map { $0.line.replacingOccurrences(of: "\u{202f}", with: " ") }
        XCTAssertEqual(lines, [
            "Approved by Steve · 1:50 PM · iPhone",
            "Expired — denied automatically",
            "Answered by Steve · 2:11 PM · Desktop",
        ])
        let outcomes = history.compactMap { FormRecord($0, timeZone: utc, locale: locale)?.outcome }
        XCTAssertEqual(outcomes, [.approved, .expired, .answered])
        XCTAssertEqual(history.map(\.outcome), ["approved", "expired", "answered"])
        XCTAssertNil(FormRecord(form("frm_join")))
        var canceled = form("frm_question")
        canceled.status = .canceled
        canceled.resolution = "The person replied in the chat."
        XCTAssertEqual(FormRecord(canceled)?.line, "Canceled — The person replied in the chat.")
    }

    func testEventsAndAnswersOnTheWire() throws {
        let payload = try JSONValue.decode(Data(#"""
        {"form": {"id": "f", "agentId": "a1", "title": "T", "createdAt": 1, "status": "answered", "origin": "agent", "kind": "brand_new",
                  "category": "mystery", "severity": "loud",
                  "response": {"action": "send", "by": "person", "answeredBy": {"userId": "u", "name": "Ann"}, "answeredAt": 5,
                               "device": {"deviceId": "d", "platform": "android", "appVersion": "1"}}},
         "summary": null}
        """#.utf8))
        let event = try XCTUnwrap(FormEvent(type: "form.resolved", payload: payload))
        XCTAssertNil(event.summary)
        XCTAssertEqual(event.form.kind, .other("brand_new"))
        XCTAssertEqual(event.form.category, .general)
        XCTAssertEqual(event.form.severity, .normal)
        XCTAssertEqual(event.form.response?.answeredBy?.name, "Ann")
        XCTAssertEqual(event.form.response?.device?.platform, .android)
        XCTAssertNil(FormEvent(type: "form.other", payload: payload))

        let device = FormRequest.Device(deviceId: "d1", platform: .ios, appVersion: "2026.12.6", name: "Steve’s iPhone")
        let answer = FormAnswer(answerId: "ans1", action: "save", values: ["name": .string("KEY")], secret: "s3cret", device: device)
        XCTAssertEqual(answer.body, .object(["answerId": .string("ans1"), "action": .string("save"), "values": .object(["name": .string("KEY")]), "secret": .string("s3cret")]))
        XCTAssertEqual(answer.headers, ["X-Happy-Device-Id": "d1", "X-Happy-Platform": "ios", "X-Happy-App-Version": "2026.12.6", "X-Happy-Device-Name": "Steve’s iPhone"])
        XCTAssertTrue(form("frm_secret").denies("deny"))
        XCTAssertFalse(form("frm_secret").denies("save"))
    }

    @MainActor
    func testInboxResolvesAnAnswerAndUpdatesTheSummary() async throws {
        let wall = Date().timeIntervalSince1970 * 1000
        let transport = FixtureFormTransport(forms: FormFixtures.forms(.pending, agentId: "a1", now: wall), expires: false)
        let inbox = FormInbox()
        var changes = 0
        inbox.watch(self) { changes += 1 }
        inbox.connect(transport)
        inbox.load(agentId: "a1")
        for _ in 0..<100 where inbox.pending(agentId: "a1").count < 4 { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(inbox.pending(agentId: "a1").map(\.id), ["frm_join", "frm_secret", "frm_question", "frm_handbook"])
        XCTAssertEqual(inbox.summary(agentId: "a1")?.count, 4)
        let join = inbox.pending(agentId: "a1")[0]
        let device = FormRequest.Device(deviceId: "d1", platform: .ios, appVersion: "1")
        let reply = await inbox.answer(join, FormAnswer(action: "approve", values: [:], device: device))
        guard case .taken(let answered) = reply else { return XCTFail("\(reply)") }
        XCTAssertEqual(answered.status, .answered)
        XCTAssertEqual(answered.outcome, "approved")
        XCTAssertEqual(answered.response?.answeredBy?.name, "Steve")
        XCTAssertEqual(answered.response?.device, device)
        for _ in 0..<100 where inbox.summary(agentId: "a1")?.count != 3 { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(inbox.pending(agentId: "a1").map(\.id), ["frm_secret", "frm_question", "frm_handbook"])
        XCTAssertEqual(inbox.summary(agentId: "a1")?.topLabel, "Security · Secret needed")
        // A second answer to a resolved form is closed, as the server's 409.
        let again = await inbox.answer(join, FormAnswer(action: "deny", values: [:], device: device))
        guard case .closed = again else { return XCTFail("\(again)") }
        XCTAssertGreaterThan(changes, 2)
    }

    // MARK: The server (v1.2)

    func testHealthSaysGenUIForms() throws {
        let caps = try JSONDecoder().decode(AgentWire.Health.Capabilities.self, from: Data(#"{"forms":true,"genuiForms":true}"#.utf8))
        XCTAssertEqual(caps.genuiForms, true)
        XCTAssertNil(try JSONDecoder().decode(AgentWire.Health.Capabilities.self, from: Data(#"{"forms":true}"#.utf8)).genuiForms)
    }

    func testAToolCallCarriesItsFormRef() throws {
        let block = Data(#"""
        {"type": "tool_call", "id": "call_join", "name": "join_computer", "status": "completed",
         "result": {"status": "approval_pending", "formId": "frm1"},
         "presentation": {"type": "gen_ui", "document": {"genuiRender": 1, "root": "r", "elements": {"r": {"type": "text", "props": {"text": "Join?"}}}}},
         "formRef": {"formId": "frm1", "kind": "join_computer", "title": "Let “Deploy bot” use laptop?", "status": "answered", "outcome": "approved"}}
        """#.utf8)
        guard case .toolCall(_, _, _, let presentation, _, _, _, _) = try JSONDecoder().decode(AgentWire.Block.self, from: block) else { return XCTFail() }
        let ref = try XCTUnwrap(presentation?.formRef)
        XCTAssertEqual(ref, FormRef(formId: "frm1", kind: "join_computer", title: "Let “Deploy bot” use laptop?", status: "answered", outcome: "approved"))
        // A stored copy keeps it.
        let stored = try JSONDecoder().decode(AgentWire.Presentation.self, from: JSONEncoder().encode(presentation))
        XCTAssertEqual(stored.formRef, ref)
        let record = try XCTUnwrap(FormRecord(ref, at: 5))
        XCTAssertEqual(record.line, "Approved")
        XCTAssertEqual(record.outcome, .approved)
        XCTAssertEqual(record.title, "Let “Deploy bot” use laptop?")
        XCTAssertNil(FormRecord(FormRef(formId: "f", status: "pending"), at: 0), "a pending form is the tray's")
        XCTAssertEqual(FormRecord(FormRef(formId: "f", status: "expired", outcome: "expired"), at: 0)?.line, "Expired")
        XCTAssertEqual(FormRecord(FormRef(formId: "f", status: "canceled", outcome: "canceled"), at: 0)?.outcome, .canceled)
    }

    @MainActor
    func testTheServersRoutesFeedTheInbox() async throws {
        let wall = Date().timeIntervalSince1970 * 1000
        let join = FormFixtures.join("a1", wall)
        let server = FormServer(join: join)
        let transport = ClientFormTransport(client: AgentClient(transport: server, token: "test-account", signsIn: true))
        let inbox = FormInbox()
        inbox.load(agentId: "a1")
        XCTAssertFalse(inbox.isOn)
        inbox.connect(transport)
        XCTAssertTrue(inbox.isOn)
        for _ in 0..<200 where inbox.pending(agentId: "a1").isEmpty || inbox.summary(agentId: "a1") == nil { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(inbox.pending(agentId: "a1").map(\.id), ["frm_join"])
        XCTAssertEqual(inbox.summary(agentId: "a1")?.topLabel, "Security · Computer access")

        let device = FormRequest.Device(deviceId: "d1", platform: .ios, appVersion: "2026.12.7", name: "Steve’s iPhone")
        let form = try XCTUnwrap(inbox.pending(agentId: "a1").first)
        let reply = await inbox.answer(form, FormAnswer(answerId: "ans-1", action: "approve", values: [:], device: device))
        guard case .taken(let taken) = reply else { return XCTFail("\(reply)") }
        XCTAssertEqual(taken.status, .answered)
        XCTAssertTrue(inbox.pending(agentId: "a1").isEmpty)
        let sent = await server.answers
        XCTAssertEqual(sent.first?.path, "/v0/forms/frm_join/answer")
        XCTAssertEqual(sent.first?.body["answerId"]?.stringValue, "ans-1")
        XCTAssertEqual(sent.first?.headers["X-Happy-Device-Id"], "d1")
        XCTAssertEqual(sent.first?.headers["X-Happy-Platform"], "ios")
        XCTAssertEqual(sent.first?.headers["X-Happy-App-Version"], "2026.12.7")
        XCTAssertEqual(sent.first?.headers["X-Happy-Device-Name"], "Steve’s iPhone")

        // An event off the stream: a form raised in another conversation.
        var other = join.objectValue ?? [:]
        other["id"] = .string("frm_other")
        other["agentId"] = .string("a2")
        transport.heard(type: "form.created", payload: .object(["agentId": .string("a2"), "form": .object(other),
                                                                  "summary": .object(["agentId": .string("a2"), "count": .number(1), "topLabel": .string("Security · Computer access")])]))
        for _ in 0..<200 where inbox.pending(agentId: "a2").isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(inbox.pending(agentId: "a2").map(\.id), ["frm_other"])
        XCTAssertEqual(inbox.summary(agentId: "a2")?.count, 1)
        // Canceled (its run aborted): it leaves the tray.
        other["status"] = .string("canceled")
        transport.heard(type: "form.resolved", payload: .object(["agentId": .string("a2"), "form": .object(other), "summary": .null]))
        for _ in 0..<200 where !inbox.pending(agentId: "a2").isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(inbox.pending(agentId: "a2").isEmpty)
        XCTAssertNil(inbox.summary(agentId: "a2"))
        inbox.connect(nil)
        XCTAssertFalse(inbox.isOn)
    }
}

/// The forms routes over one join form, recording each answer.
private actor FormServer: AgentTransport {
    var join: JSONValue
    var answers: [(path: String, body: JSONValue, headers: [String: String])] = []

    init(join: JSONValue) { self.join = join }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        let reply: JSONValue
        switch (method, path) {
        case ("GET", "/v0/forms/pending"):
            reply = .object(["summaries": .array([.object(["agentId": .string("a1"), "count": .number(1), "severity": .string("critical"), "urgent": .bool(true),
                                                            "blocking": .bool(true), "security": .bool(true), "topLabel": .string("Security · Computer access")])])])
        case ("GET", "/v0/agents/a1/forms?status=all"):
            reply = .object(["forms": .array([join])])
        case ("POST", "/v0/forms/frm_join/answer"):
            answers.append((path, try JSONValue.decode(body ?? Data()), headers))
            var form = join.objectValue ?? [:]
            form["status"] = .string("answered")
            form["outcome"] = .string("approved")
            join = .object(form)
            reply = .object(["form": join, "outcome": .string("approved")])
        default:
            return HTTP1Response(status: 404, body: Data())
        }
        return HTTP1Response(status: 200, body: try JSONEncoder().encode(reply))
    }

    func close() {}
}
