import XCTest
@testable import HappyCore

/// The onboarding chat's setup steps, open text, theme input and avatar
/// (happy-cluster docs/onboarding-chat.md), and what an older server's
/// answers still do.
final class OnboardingChatStepsTests: XCTestCase {
    private let server = #"{"id":"s1","name":"sam","url":"","role":"owner","onboarding_chat_open":true}"#

    private func read(_ fields: String) throws -> OnboardingChatRead {
        try JSONDecoder().decode(OnboardingChatRead.self, from: Data(#"{"server":\#(server),"cursor":"1.1",\#(fields)}"#.utf8))
    }

    private func state(_ reads: String...) throws -> OnboardingChatState {
        var state = OnboardingChatState()
        for fields in reads { state.apply(try read(fields)) }
        return state
    }

    private func agent(_ id: String, _ more: String = "") -> String {
        #"{"id":"\#(id)","role":"agent","text":"Words","option_id":null,"reply_to":null,"created_at":"2026-12-18T10:00:00Z"\#(more)}"#
    }

    private func user(_ id: String, replyTo: String, _ text: String, _ more: String = "") -> String {
        #"{"id":"\#(id)","role":"user","text":"\#(text)","option_id":null,"reply_to":"\#(replyTo)","created_at":"2026-12-18T10:00:01Z"\#(more)}"#
    }

    // MARK: Reading

    func testAnItemSaysTheStepItOffersAndWhatAStepCameTo() throws {
        let read = try read(#""status":"waiting","items":[\#(agent("0", #","offers_step":"plugins","offers_focus":"github""#)),\#(user("1", replyTo: "0", "Connected GitHub as sam", #","step":{"id":"plugins","outcome":"done"}"#))],"input":{"kind":"none"},"awaiting":null,"avatar":"happy","text_open":true"#)
        XCTAssertEqual(read.items[0].offersStep, "plugins")
        XCTAssertEqual(read.items[0].offersFocus, "github")
        XCTAssertNil(read.items[0].step)
        XCTAssertEqual(read.items[1].step, OnboardingStepResult(id: "plugins", outcome: .done))
        XCTAssertEqual(read.avatar, .happy)
        XCTAssertEqual(read.textOpen, true)
    }

    func testAnOutcomeThisBuildDoesntKnowLeavesTheItemAnOrdinaryOne() throws {
        let read = try read(#""status":"working","items":[\#(user("1", replyTo: "0", "Postponed", #","step":{"id":"computer","outcome":"postponed"}"#))],"input":{"kind":"none"},"awaiting":null"#)
        XCTAssertNil(read.items[0].step)
        XCTAssertEqual(read.items[0].text, "Postponed")
    }

    func testInputsAreReadAsTheServerSaysThem() throws {
        func input(_ json: String) throws -> OnboardingChatInput { try JSONDecoder().decode(OnboardingChatInput.self, from: Data(json.utf8)) }
        XCTAssertEqual(try input(#"{"kind":"step","step":"computer"}"#), .step(id: "computer", focus: nil))
        XCTAssertEqual(try input(#"{"kind":"step","step":"plugins","focus":"gitlab"}"#), .step(id: "plugins", focus: "gitlab"))
        XCTAssertEqual(try input(#"{"kind":"step"}"#), OnboardingChatInput.none)
        XCTAssertEqual(try input(#"{"kind":"none"}"#), OnboardingChatInput.none)
        // The looks as listed; the standard three where none are.
        XCTAssertEqual(try input(#"{"kind":"theme","themes":[{"id":"light","label":"Light"},{"id":"dark","label":"Dark"}]}"#),
                       .theme([.init(id: "light", label: "Light"), .init(id: "dark", label: "Dark")]))
        XCTAssertEqual(try input(#"{"kind":"theme"}"#), .theme(OnboardingChatInput.Look.standard))
        // A look the app has no setting for is not offered.
        XCTAssertEqual(try input(#"{"kind":"theme","themes":[{"id":"system","label":"System"},{"id":"neon","label":"Neon"}]}"#), .theme([.init(id: "system", label: "System")]))
        // A kind this build doesn't know: the person answers in words.
        XCTAssertEqual(try input(#"{"kind":"slider","min":1}"#), .text(placeholder: nil))
    }

    func testALooksChoiceIsTheSyncedSettingsOwn() {
        XCTAssertEqual(OnboardingChatInput.Look.standard.map(\.choice), [.system, .light, .dark])
        XCTAssertEqual(OnboardingChatInput.Look.standard.map(\.choice.rawValue), ["system", "light", "dark"])
        XCTAssertNil(OnboardingChatInput.Look.choice("midnight"))
        XCTAssertEqual(OnboardingChatInput.Look(id: "dark", label: "Dark").option, .init(id: "dark", label: "Picked the Dark theme"))
    }

    func testAnAnswerMayBeBoundToNoAgentItem() throws {
        let read = try read(#""status":"working","items":[],"input":{"kind":"none"},"awaiting":null,"answer":{"reply_to":null,"outcome":"accepted"}"#)
        XCTAssertEqual(read.answer?.outcome, .accepted)
        XCTAssertEqual(read.answer?.replyTo, "")
    }

    // MARK: The text bar

    /// An older server says nothing of open text: the bar shows only for a text input, as before.
    func testWithoutOpenTextTheBarIsOnlyForATextInput() throws {
        let options = try state(#""status":"waiting","items":[\#(agent("0"))],"input":{"kind":"options","options":[{"id":"a","label":"A"}]},"awaiting":"0""#)
        XCTAssertFalse(options.textOpen)
        XCTAssertFalse(options.textShown)
        XCTAssertNil(options.textReplyTo)
        let text = try state(#""status":"waiting","items":[\#(agent("0"))],"input":{"kind":"text","placeholder":null},"awaiting":"0""#)
        XCTAssertTrue(text.textShown)
        XCTAssertEqual(text.textReplyTo, "0")
        let working = try state(#""status":"working","items":[\#(agent("0"))],"input":{"kind":"none"},"awaiting":null"#)
        XCTAssertFalse(working.textShown)
        XCTAssertNil(working.avatar)
    }

    func testOpenTextAnswersTheLatestAgentItemWhateverItOffers() throws {
        let card = try state(#""status":"waiting","items":[\#(agent("0")),\#(user("1", replyTo: "0", "Hi")),\#(agent("2", #","offers_step":"computer""#))],"input":{"kind":"step","step":"computer"},"awaiting":"2","text_open":true"#)
        XCTAssertTrue(card.textShown)
        XCTAssertEqual(card.textReplyTo, "2")
        XCTAssertEqual(card.awaitedStep?.id, "computer")
        // While the agent works, and while Complete is offered.
        let working = try state(#""status":"working","items":[\#(agent("0")),\#(user("1", replyTo: "0", "Hi"))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertEqual(working.textReplyTo, "0")
        let completable = try state(#""status":"completable","items":[\#(agent("0"))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertEqual(completable.textReplyTo, "0")
        XCTAssertTrue(completable.completable)
        // Not once it is over, and not before the agent's first words.
        let completed = try state(#""status":"completed","items":[\#(agent("0"))],"input":{"kind":"none"},"awaiting":null,"text_open":false"#)
        XCTAssertFalse(completed.textShown)
        let empty = try state(#""status":"working","items":[],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertFalse(empty.textShown)
    }

    /// The bar stays while words are on their way; nothing more goes out until they landed.
    func testOpenTextKeepsTheBarWhileAnAnswerIsOnItsWay() throws {
        var state = try state(#""status":"waiting","items":[\#(agent("0"))],"input":{"kind":"options","options":[{"id":"a","label":"A"}]},"awaiting":"0","text_open":true"#)
        state.sending = .init(replyTo: "0", reply: .text("A question"))
        XCTAssertTrue(state.textShown)
        XCTAssertNil(state.textReplyTo)
        XCTAssertEqual(state.shownInput, OnboardingChatInput.none)
    }

    /// With open text one agent item takes several messages: only the same words to it say these landed.
    func testOpenTextSettlesWordsByTheWordsThemselves() throws {
        let state = try state(#""status":"waiting","items":[\#(agent("0")),\#(user("1", replyTo: "0", "First"))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        let second = OnboardingChatPendingStore.Pending(replyTo: "0", reply: .text("Second"))
        let nothing = try read(#""status":"working","items":[],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertFalse(state.settles(second, by: nothing))
        let landed = try read(#""status":"working","items":[\#(user("2", replyTo: "0", "Second"))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertTrue(state.settles(second, by: landed))
        // A step's own item to the same message is not the person's words.
        let step = try read(#""status":"working","items":[\#(user("2", replyTo: "0", "Second", #","step":{"id":"computer","outcome":"done"}"#))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertFalse(state.settles(second, by: step))
        // An option is settled as ever: by any answer to its message.
        XCTAssertTrue(state.settles(.init(replyTo: "0", reply: .option(.init(id: "a", label: "A"))), by: nothing))
    }

    // MARK: Cards

    func testACardStaysWithTheMessageThatOfferedItAndFollowsItsStep() throws {
        let offered = try state(#""status":"waiting","items":[\#(agent("0", #","offers_step":"computer""#)),\#(user("1", replyTo: "0", "Does it need to stay on?")),\#(agent("2", #","offers_step":"computer""#))],"input":{"kind":"step","step":"computer"},"awaiting":"2","text_open":true"#)
        var cards = offered.setupCards()
        XCTAssertEqual(Set(cards.keys), ["0", "2"])
        XCTAssertEqual(cards["0"]?.phase, .pending)
        XCTAssertEqual(cards["2"]?.kind, .computer)
        XCTAssertTrue(cards["2"]?.open == true)
        // What the server sees between reads shows on both.
        cards = offered.setupCards(live: ["computer": SetupStepLive(phase: .waiting, required: false)])
        XCTAssertEqual(cards["0"]?.phase, .waiting)
        XCTAssertEqual(cards["2"]?.phase, .waiting)
        XCTAssertTrue(cards["2"]?.open == true)
        // The chat's own item settles both, with what the step came to.
        let done = try state(#""status":"working","items":[\#(agent("0", #","offers_step":"computer""#)),\#(user("1", replyTo: "0", "Does it need to stay on?")),\#(agent("2", #","offers_step":"computer""#)),\#(user("3", replyTo: "2", "Paired Sam's MacBook Pro", #","step":{"id":"computer","outcome":"done"}"#))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        cards = done.setupCards(live: ["computer": SetupStepLive(phase: .pending)])
        XCTAssertEqual(cards["0"]?.phase, .done("Paired Sam's MacBook Pro"))
        XCTAssertEqual(cards["2"]?.phase, .done("Paired Sam's MacBook Pro"))
        XCTAssertFalse(cards["2"]?.open == true)
    }

    func testASkippedStepAndAFocusedPlugin() throws {
        let state = try state(#""status":"waiting","items":[\#(agent("0", #","offers_step":"teammates""#)),\#(user("1", replyTo: "0", "Skipped", #","step":{"id":"teammates","outcome":"skipped"}"#)),\#(agent("2", #","offers_step":"plugins","offers_focus":"gitlab""#))],"input":{"kind":"step","step":"plugins","focus":"gitlab"},"awaiting":"2","text_open":true"#)
        let cards = state.setupCards(live: ["plugins": SetupStepLive(phase: .pending, required: true), "plugins:gitlab": SetupStepLive(phase: .working, required: true)], acts: false)
        XCTAssertEqual(cards["0"]?.phase, .skipped)
        XCTAssertEqual(cards["0"]?.kind, .teammates)
        XCTAssertEqual(cards["2"]?.kind, .gitlab)
        // A card narrowed to a plugin follows that plugin.
        XCTAssertEqual(cards["2"]?.phase, .working)
        XCTAssertEqual(cards["2"]?.required, true)
        XCTAssertEqual(cards["2"]?.acts, false)
        XCTAssertEqual(SetupStepCard(item: "9", step: "payment").kind, .other("payment"))
    }

    func testGatesSayHowEachStepStandsNow() throws {
        let json = #"{"finished":false,"completed":false,"blocking":["inference"],"gates":[{"id":"computer","scope":"member","requirement":"optional","status":"open","canComplete":true,"data":{}},{"id":"inference","scope":"server","requirement":"required","status":"open","canComplete":true,"data":{}},{"id":"teammates","scope":"server","requirement":"optional","status":"skipped","canComplete":true,"data":{}},{"id":"mobileApp","scope":"member","requirement":"optional","status":"done","canComplete":true,"data":{}}]}"#
        let onboarding = try JSONDecoder().decode(Onboarding.self, from: Data(json.utf8))
        let live = onboarding.setupLive(started: ["inference"], waiting: ["computer"])
        XCTAssertEqual(live["computer"], SetupStepLive(phase: .waiting, required: false))
        XCTAssertEqual(live["inference"], SetupStepLive(phase: .working, required: true))
        XCTAssertEqual(live["teammates"]?.phase, .skipped)
        XCTAssertEqual(live["mobileApp"]?.phase, .done(""))
        XCTAssertEqual(onboarding.setupLive()["computer"]?.phase, .pending)
        XCTAssertNil(onboarding.interviewAvatar)
    }

    func testOnboardingSaysWhoseFaceTheChatHad() throws {
        func onboarding(_ interview: String) throws -> Onboarding {
            try JSONDecoder().decode(Onboarding.self, from: Data(#"{"finished":true,"completed":true,"blocking":[],"gates":[]\#(interview)}"#.utf8))
        }
        XCTAssertEqual(try onboarding(#","interview":{"completed":true,"avatar":"happy"}"#).interviewAvatar, .happy)
        XCTAssertEqual(try onboarding(#","interview":{"completed":true}"#).interviewAvatar, .founder)
        XCTAssertNil(try onboarding(#","interview":{"completed":false,"avatar":"happy"}"#).interviewAvatar)
        XCTAssertNil(try onboarding("").interviewAvatar)
    }

    // MARK: Sending

    /// Words go to the latest agent item while a card is open; the step itself sends nothing.
    func testWordsAreSentToTheCardsMessage() async throws {
        let api = Recorder(reads: [try read(#""status":"waiting","items":[\#(agent("0", #","offers_step":"computer""#))],"input":{"kind":"step","step":"computer"},"awaiting":"0","text_open":true"#)])
        let seen = Seen()
        let chat = OnboardingChat(server: "s1", api: api, store: .memory()) { state in seen.set(state) }
        await chat.resume()
        try await seen.wait { $0.status == .waiting }
        await chat.send(.text("Does it need to stay on?"))
        try await seen.wait { _ in api.sent.count == 1 }
        XCTAssertEqual(api.sent.first?.replyTo, "0")
        XCTAssertEqual(api.sent.first?.reply, .text("Does it need to stay on?"))
        // An option is not an answer to a card.
        await chat.send(.option(.init(id: "a", label: "A")))
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(api.sent.count, 1)
        await chat.pause()
    }
}

/// The states a chat said, for a test to wait on.
private final class Seen: @unchecked Sendable {
    private let lock = NSLock()
    private var latest = OnboardingChatState()
    func set(_ state: OnboardingChatState) { lock.withLock { latest = state } }
    func wait(_ done: @escaping (OnboardingChatState) -> Bool) async throws {
        for _ in 0..<400 {
            if done(lock.withLock { latest }) { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never happened")
    }
}

/// Answers the reads it was given, then waits; keeps what was sent.
private final class Recorder: OnboardingChatAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var reads: [OnboardingChatRead]
    private var kept: [(replyTo: String, reply: OnboardingChatReply)] = []
    var sent: [(replyTo: String, reply: OnboardingChatReply)] { lock.withLock { kept } }
    init(reads: [OnboardingChatRead]) { self.reads = reads }

    func createOnboardingChat() async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        if let next = lock.withLock({ reads.isEmpty ? nil : reads.removeFirst() }) { return next }
        try await Task.sleep(for: .seconds(30))
        throw CancellationError()
    }
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        lock.withLock { kept.append((replyTo, reply)) }
        try await Task.sleep(for: .seconds(30))
        throw CancellationError()
    }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
}
