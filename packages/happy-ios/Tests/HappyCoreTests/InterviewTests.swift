import XCTest
import HappyWire
@testable import HappyCore

final class InterviewTests: XCTestCase {
    private func read(_ status: String, role: String = "agent") throws -> OnboardingChatRead {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "21-connections.render", withExtension: "json", subdirectory: "Fixtures/GenUI"))
        let document = try String(contentsOf: url, encoding: .utf8)
        let body = #"""
        {"status":"\#(status)","items":[{"role":"\#(role)","id":"turn","text":"[open](happy://settings)","created_at":"2026-01-01T00:00:00Z"}],
         "input":{"kind":"none"},"server":{"id":"server","name":"acme","role":"owner","url":""},"cursor":"next",
         "setup_ui":\#(document)}
        """#
        return try JSONDecoder().decode(OnboardingChatRead.self, from: Data(body.utf8))
    }

    func testOnlyFinalAgentTurnCanSuggestSetup() throws {
        var state = OnboardingChatState()
        state.apply(try read("waiting"))
        XCTAssertNil(state.setupUI)
        state.apply(try read("completable"))
        XCTAssertEqual(state.setupUI?.connections, ["connection": .github])
        XCTAssertEqual(state.items.count, 1)
        state.apply(try read("completed"))
        XCTAssertTrue(state.completable)
        XCTAssertNil(state.setupUI)
        var user = OnboardingChatState()
        user.apply(try read("completable", role: "user"))
        XCTAssertNil(user.setupUI)
    }

    func testOnlyTypedConnectionPairsSurvive() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "21-connections.render", withExtension: "json", subdirectory: "Fixtures/GenUI"))
        let document = try String(contentsOf: url, encoding: .utf8)
        func stack(_ text: String) throws -> ConnectionStack? { try ConnectionStack(JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))) }
        let cards = try XCTUnwrap(stack(document))
        XCTAssertEqual(cards.document.elements.count, 2)
        XCTAssertNil(try stack(document.replacingOccurrences(of: "connect_github", with: "connect_inference")))
        XCTAssertNil(try stack(document.replacingOccurrences(of: "happy://settings/providers/add", with: "https://example.com")))
        XCTAssertNil(try stack(document.replacingOccurrences(of: #""id": "github""#, with: #""id": "github", "extra": true"#)))
        XCTAssertNil(try stack(document.replacingOccurrences(of: #""type": "open""#, with: #""type": "open", "extra": true"#)))
        XCTAssertEqual(try stack(document.replacingOccurrences(of: "Connect GitHub", with: "Untrusted text")), cards)
        XCTAssertNil(try stack(document.replacingOccurrences(of: "press", with: "submit")))
    }

    private func fixture(_ name: String) throws -> String {
        let path = try XCTUnwrap(Bundle.module.url(forResource: "interview-" + name, withExtension: "json", subdirectory: "Fixtures/GenUI"))
        let json = try String(contentsOf: path, encoding: .utf8)
        return #"{"server":{"id":"tap","name":"new","role":"owner","url":""},"# + json.dropFirst()
    }

    private func page(_ body: String) throws -> OnboardingChatRead {
        try JSONDecoder().decode(OnboardingChatRead.self, from: Data(body.utf8))
    }

    private func replyPage(_ name: String, anchor: String) throws -> OnboardingChatRead {
        let body = try fixture(name)
        return try page(#"{"text_reply_to":"\#(anchor)","# + body.dropFirst())
    }

    func testOnlyCurrentAgentTurnAcceptsTextAndLegacyQuestionsKeepTheirInput() throws {
        var state = OnboardingChatState()
        state.apply(try page(fixture("q1")))
        XCTAssertNil(state.composerReplyTo)
        state.apply(try replyPage("q1", anchor: "0"))
        XCTAssertEqual(state.composerReplyTo, "0")
        XCTAssertNotNil(state.questionUI)
        state.apply(try replyPage("q2", anchor: "0"))
        XCTAssertNil(state.composerReplyTo)
        state.apply(try replyPage("q2", anchor: "2"))
        XCTAssertEqual(state.composerReplyTo, "2")
        state.apply(try page(fixture("ready")))
        XCTAssertNil(state.composerReplyTo)
        state.apply(try replyPage("ready", anchor: "2"))
        XCTAssertNil(state.composerReplyTo)
        var update = try replyPage("ready", anchor: "4")
        update.items = []
        state.apply(update)
        XCTAssertEqual(state.composerReplyTo, "4")
        XCTAssertTrue(state.completable)
        XCTAssertNotNil(state.setupUI)
        update.status = .completed
        state.apply(update)
        XCTAssertNil(state.composerReplyTo)
        update.status = .waiting
        update.input = .text(placeholder: nil)
        update.awaiting = "4"
        update.textReplyTo = nil
        state.apply(update)
        XCTAssertEqual(state.composerReplyTo, "4")
    }

    /// Keep the first accepted action in flight until the test pauses this session.
    private struct HoldingAPI: OnboardingChatAPI {
        let read: OnboardingChatRead
        func createOnboardingChat() async throws -> CloudServer { read.server }
        func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
            if cursor != nil { try await Task.sleep(for: .seconds(30)) }
            return read
        }
        func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
            try await Task.sleep(for: .seconds(30))
            return read
        }
        func completeOnboardingChat(_ server: String) async throws -> CloudServer {
            try await Task.sleep(for: .seconds(30))
            return read.server
        }
    }

    @MainActor func testStaleAndDuplicateSendsCannotRaceContinue() async throws {
        let api = HoldingAPI(read: try replyPage("ready", anchor: "4"))
        for sendFirst in [true, false] {
            let (states, changes) = AsyncStream<OnboardingChatState>.makeStream()
            var updates = states.makeAsyncIterator()
            let chat = OnboardingChat(server: "tap", api: api, store: .memory()) { changes.yield($0) }
            await chat.resume()
            let current = await updates.next()
            XCTAssertEqual(current?.composerReplyTo, "4")
            await chat.send(.text("stale"), replyingTo: "2")
            await chat.complete(offer: "2")
            if sendFirst { await chat.send(.text("first"), replyingTo: "4") }
            await chat.complete(offer: "4")
            await chat.send(.text("second"), replyingTo: "4")
            await chat.complete(offer: "4")
            await chat.pause()
            changes.finish()
            let pending = await updates.next()
            XCTAssertEqual(pending?.completing, !sendFirst)
            XCTAssertEqual(pending?.sending?.reply.text, sendFirst ? "first" : nil)
            XCTAssertNil(pending?.composerReplyTo)
            let duplicate = await updates.next()
            XCTAssertNil(duplicate)
        }
    }

    func testQuestionUsesIDForRepeatedTextAndReusedKeys() throws {
        let raw = try fixture("q1")
        let first = try page(raw.replacingOccurrences(of: "Code from my phone", with: "Build an app"))
        let list = try XCTUnwrap(first.questionUI)
        XCTAssertEqual(list.awaiting, "0")
        XCTAssertEqual(list.option("choices.0", action: .message("Build an app"))?.id, "build")
        XCTAssertEqual(list.option("choices.1", action: .message("Build an app"))?.id, "mobile")
        XCTAssertNil(list.option("choices.0", action: .open("happy://settings")))
        XCTAssertNil(list.option("choices.0", action: .message("Hand off busywork")))
        var state = OnboardingChatState()
        state.apply(first)
        state.apply(try page(fixture("q2")))
        XCTAssertEqual(state.questionUI?.awaiting, "2")
        XCTAssertEqual(state.questionUI?.option("choices.0", action: .message("Just an idea"))?.id, "idea")
        state.apply(try page(fixture("ready")))
        XCTAssertNil(state.questionUI)
        XCTAssertEqual(state.setupUI?.connections, ["connection": .chatgpt])
        XCTAssertEqual(state.setupUI?.connections["connection"]?.action, .open("happy://settings/providers/add/openai"))
    }

    func testBadQuestionsLeaveOnlyTheLegacyOptions() throws {
        let raw = try fixture("q1")
        for (bad, replacement) in [("question_ui", "ignored"), (#""message""#, #""open""#),
                                   (#""message""#, #""message", "extra":true"#), (#""icon""#, #""image""#),
                                   (#""label": "Build an app""#, #""label": "Mismatch""#),
                                   (#""choices.3","#, #""choices.0","#), (#""role": "item""#, #""role": "connect_github""#)] {
            var state = OnboardingChatState()
            state.apply(try page(raw.replacingOccurrences(of: bad, with: replacement)))
            XCTAssertNil(state.questionUI, bad)
            guard case .options = state.shownInput else { return XCTFail("Missing option fallback") }
        }
        XCTAssertNil(try page(raw.replacingOccurrences(of: "waiting", with: "working")).questionUI)
        XCTAssertNil(try page(raw.replacingOccurrences(of: "awaiting", with: "ignored")).questionUI)
        let ready = try fixture("ready")
        XCTAssertNil(try page(ready.replacingOccurrences(of: "connect_chatgpt", with: "connect_inference")).setupUI)
        XCTAssertNil(try page(ready.replacingOccurrences(of: "/openai", with: "/openai?other=true")).setupUI)
    }

    func testChatGPTRequestWaitsForProfileAndKeepsTheNextGate() {
        let profile = OnboardingGate(id: "profile", requirement: .required, kind: .profile)
        let ai = OnboardingGate(id: "inference", requirement: .required, kind: .inference(.init()))
        let github = OnboardingGate(id: "plugins", kind: .plugins(.init()))
        var flow = OnboardingFlow(onboarding: Onboarding(finished: false, gates: [profile, github, ai]))
        flow.step(.opened(joined: true, setup: .chatgpt))
        flow.step(.shown(.home))
        XCTAssertFalse(flow.connectChatGPT)
        flow.step(.leave("profile"))
        XCTAssertTrue(flow.connectChatGPT)
        XCTAssertEqual(flow.pinned, "inference")
        flow.step(.leave("inference"))
        XCTAssertFalse(flow.connectChatGPT)
        XCTAssertEqual(flow.pinned, "plugins")
    }

    func testInterviewAvatarIsAssignedByServerAndFallsBackToFounder() throws {
        let first = try fixture("q1")
        XCTAssertEqual(try page(first).interviewer, .founder)
        for value in ["happy", "founder", "other"] {
            let expected: InterviewAvatar = value == "happy" ? .happy : .founder
            var state = OnboardingChatState()
            state.apply(try page(#"{"avatar":"\#(value)","# + first.dropFirst()))
            XCTAssertEqual(state.avatar, expected)
            let raw = #"{"gates":[],"interview":{"completed":true,"avatar":"\#(value)"}}"#
            XCTAssertEqual(try JSONDecoder().decode(Onboarding.self, from: Data(raw.utf8)).interviewAvatar, expected)
        }
    }

    func testOnlyCreatorFlagShowsHistory() throws {
        func available(_ value: String) throws -> Bool {
            let body = #"{"finished":true,"gates":[],"interview":\#(value)}"#
            return try JSONDecoder().decode(Onboarding.self, from: Data(body.utf8)).hasInterview
        }
        XCTAssertTrue(try available(#"{"completed":true}"#))
        XCTAssertFalse(try available(#"{"completed":false}"#))
        XCTAssertFalse(try available("null"))
        XCTAssertFalse(try available("{}"))
    }

    func testSuggestionWaitsForProfileThenLeavesTheOtherGatesRequired() {
        let profile = OnboardingGate(id: "profile", requirement: .required, kind: .profile)
        let ai = OnboardingGate(id: "inference", requirement: .required, kind: .inference(.init()))
        let github = OnboardingGate(id: "plugins", kind: .plugins(.init()))
        func open(_ gates: [OnboardingGate]) -> OnboardingFlow {
            var flow = OnboardingFlow(onboarding: Onboarding(finished: false, gates: gates))
            flow.step(.opened(joined: true, setup: .github))
            flow.step(.shown(.home))
            return flow
        }
        var flow = open([profile, ai, github])
        XCTAssertEqual(flow.pinned, "profile")
        flow.step(.leave("profile"))
        XCTAssertEqual(flow.pinned, "plugins")
        flow.step(.leave("plugins"))
        XCTAssertEqual(flow.pinned, "inference")
        XCTAssertEqual(flow.plan?.blocked, true)
        var done = github
        done.status = .done
        XCTAssertEqual(open([ai, done]).pinned, "inference")
        XCTAssertEqual(open([ai]).pinned, "inference")
    }
}
