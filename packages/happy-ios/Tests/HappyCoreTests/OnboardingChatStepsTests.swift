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
        // No step named: nothing to draw, so the person answers in words.
        XCTAssertEqual(try input(#"{"kind":"step"}"#), .text(placeholder: nil))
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

    /// The inference gate's finds, as `GET /v0/onboarding` lists them; one this build can't read is left out.
    func testTheAIStepReadsWhatWasFoundOnTheComputers() throws {
        let gate = try JSONDecoder().decode(OnboardingGate.self, from: Data(#"""
        {"id":"inference","scope":"member","requirement":"required","status":"open","blocking":true,"canComplete":true,
         "data":{"connected":[],"found":[
          {"computerId":"n1","computer":"Ann's Mac","itemId":"i1","provider":"claude-code","service":"Claude","plan":"max","kind":"oauth"},
          {"computerId":"n1","computer":null,"itemId":"i2","provider":"openai","service":"OpenAI","plan":null,"kind":"api_key"},
          {"computerId":"n1","itemId":"i3","provider":"x","service":"X","kind":"cookie"}]}}
        """#.utf8))
        guard case .inference(let inference) = gate.kind else { return XCTFail("\(gate.kind)") }
        XCTAssertEqual(inference.found, [
            .init(computerId: "n1", computer: "Ann's Mac", itemId: "i1", provider: "claude-code", service: "Claude", plan: "max", kind: .oauth),
            .init(computerId: "n1", computer: nil, itemId: "i2", provider: "openai", service: "OpenAI", kind: .apiKey),
        ])
        let live = Onboarding(finished: false, gates: [gate]).setupLive()
        XCTAssertEqual(live["inference"]?.found.map(\.found.itemId), ["i1", "i2"])
    }

    /// A card's finds only grow: a row the server stops listing (imported) stays, as its import went.
    func testFoundRowsStayInTheirPlaceAsTheyAreImported() {
        let claude = OnboardingGate.Found(computerId: "n1", computer: "Mac", itemId: "c", provider: "claude-code", service: "Claude", plan: "max", kind: .oauth)
        let key = OnboardingGate.Found(computerId: "n1", computer: "Mac", itemId: "k", provider: "openai", service: "OpenAI", kind: .apiKey)
        let gpt = OnboardingGate.Found(computerId: "n1", computer: "Mac", itemId: "g", provider: "codex", service: "ChatGPT", plan: "plus", kind: .oauth)
        var rows = FoundSignIn.merge(kept: [], now: [claude, key], imports: [:])
        XCTAssertEqual(rows.map(\.state), [.available, .available])
        rows = FoundSignIn.merge(kept: rows, now: [key, gpt], imports: [claude.id: .imported])
        XCTAssertEqual(rows.map(\.id), [claude.id, key.id, gpt.id])
        XCTAssertEqual(rows.map(\.state), [.imported, .available, .available])
    }

    /// The provider the person named leads the AI card: its find is the primary's, not a row.
    func testTheNamedProviderLeadsTheAICard() {
        let claude = FoundSignIn(.init(computerId: "n1", computer: "Mac", itemId: "c", provider: "claude-code", service: "Claude", plan: "max", kind: .oauth))
        let key = FoundSignIn(.init(computerId: "n1", computer: "Mac", itemId: "k", provider: "openai", service: "OpenAI", kind: .apiKey))
        var card = SetupStepCard(item: "a", step: "inference", focus: "claude")
        card.found = [key, claude]
        XCTAssertEqual(card.focusService, "Claude")
        XCTAssertEqual(card.lead, claude)
        XCTAssertEqual(card.listed, [key])
        card.focus = "chatgpt"
        XCTAssertNil(card.lead)
        XCTAssertEqual(card.listed, [key, claude])
        // Unknown: no focus.
        card.focus = "gemini"
        XCTAssertNil(card.focusService)
        XCTAssertEqual(SetupStepCard(item: "a", step: "inference", focus: "claude").kind, .inference)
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
        XCTAssertFalse(options.steady, "the chat as it was")
        XCTAssertFalse(options.textShown)
        XCTAssertNil(options.textReplyTo)
        let text = try state(#""status":"waiting","items":[\#(agent("0"))],"input":{"kind":"text","placeholder":null},"awaiting":"0""#)
        XCTAssertTrue(text.textShown)
        XCTAssertEqual(text.textReplyTo, "0")
        let working = try state(#""status":"working","items":[\#(agent("0"))],"input":{"kind":"none"},"awaiting":null"#)
        XCTAssertFalse(working.textShown)
        XCTAssertNil(working.avatar)
    }

    /// The bar shows only while the agent's input offers words: a text
    /// input, or options or a card the server opens to them (`text_open`).
    func testTheBarShowsOnlyWhileTheInputOffersWords() throws {
        // Options alone, on a server with the steps: no bar.
        let options = try state(#""status":"waiting","items":[\#(agent("0"))],"input":{"kind":"options","options":[{"id":"a","label":"A"}]},"awaiting":"0","text_open":false"#)
        XCTAssertTrue(options.steady)
        XCTAssertFalse(options.textShown)
        XCTAssertNil(options.textReplyTo)
        // Options that take words too: tap one or type, to the same message.
        let either = try state(#""status":"waiting","items":[\#(agent("0"))],"input":{"kind":"options","options":[{"id":"a","label":"A"}],"text":{"placeholder":"Or say it"}},"awaiting":"0","text_open":true"#)
        XCTAssertEqual(either.shownInput, .options([.init(id: "a", label: "A")], placeholder: "Or say it"))
        XCTAssertTrue(either.textShown)
        XCTAssertEqual(either.textReplyTo, "0")
        XCTAssertEqual(either.textPlaceholder, "Or say it")
        // A card that takes a question.
        let card = try state(#""status":"waiting","items":[\#(agent("0")),\#(user("1", replyTo: "0", "Hi")),\#(agent("2", #","offers_step":"computer""#))],"input":{"kind":"step","step":"computer"},"awaiting":"2","text_open":true"#)
        XCTAssertTrue(card.textShown)
        XCTAssertEqual(card.textReplyTo, "2")
        XCTAssertNil(card.textPlaceholder)
        XCTAssertEqual(card.awaitedStep?.id, "computer")
        // A text input, whatever `text_open` says.
        let text = try state(#""status":"waiting","items":[\#(agent("0"))],"input":{"kind":"text","placeholder":"https://x.com/…"},"awaiting":"0","text_open":false"#)
        XCTAssertTrue(text.textShown)
        XCTAssertEqual(text.textPlaceholder, "https://x.com/…")
        // Not while the agent works, nor with Complete offered, nor once it is over.
        for status in ["working", "completable", "completed"] {
            let state = try state(#""status":"\#(status)","items":[\#(agent("0"))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
            XCTAssertFalse(state.textShown, status)
            XCTAssertNil(state.textReplyTo, status)
        }
    }

    /// Once the person has answered, the bar is gone until the agent offers it again.
    func testTheBarGoesOnceAnAnswerIsOnItsWay() throws {
        var state = try state(#""status":"waiting","items":[\#(agent("0"))],"input":{"kind":"options","options":[{"id":"a","label":"A"}],"text":{}},"awaiting":"0","text_open":true"#)
        XCTAssertTrue(state.textShown)
        state.sending = .init(replyTo: "0", reply: .text("A question"))
        XCTAssertFalse(state.textShown)
        XCTAssertNil(state.textReplyTo)
        XCTAssertEqual(state.shownInput, OnboardingChatInput.none)
    }

    /// Words beside options or a card: only words of the person's to that message, the same or new, say these landed.
    func testOpenTextSettlesWordsByTheWordsThemselves() throws {
        let state = try state(#""status":"waiting","items":[\#(agent("0")),\#(user("1", replyTo: "0", "First"))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        let second = OnboardingChatPendingStore.Pending(replyTo: "0", reply: .text("Second"))
        let nothing = try read(#""status":"working","items":[],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertFalse(state.settles(second, by: nothing))
        let landed = try read(#""status":"working","items":[\#(user("2", replyTo: "0", "Second"))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertTrue(state.settles(second, by: landed))
        // Their words as the server kept them (trimmed, say): new with this read, to the same message.
        let kept = try read(#""status":"working","items":[\#(user("2", replyTo: "0", "second"))],"input":{"kind":"none"},"awaiting":null,"text_open":false"#)
        XCTAssertTrue(state.settles(second, by: kept))
        // A step's own item to the same message is not the person's words.
        let step = try read(#""status":"working","items":[\#(user("2", replyTo: "0", "Second", #","step":{"id":"computer","outcome":"done"}"#))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        XCTAssertFalse(state.settles(second, by: step))
        // An option is settled as ever: by any answer to its message.
        XCTAssertTrue(state.settles(.init(replyTo: "0", reply: .option(.init(id: "a", label: "A"))), by: nothing))
    }

    // MARK: Cards

    /// The AI step offered again after it was skipped: the earlier card keeps its skip, and the new one is
    /// live though the skip is still what the phone last heard of the gate (the server opens it as it serves the card).
    func testAStepOfferedAgainAfterASkipIsLive() throws {
        let again = try state(#""status":"waiting","items":[\#(agent("0", #","offers_step":"inference""#)),\#(user("1", replyTo: "0", "Skipped", #","step":{"id":"inference","outcome":"skipped"}"#)),\#(agent("2", #","offers_step":"inference""#))],"input":{"kind":"step","step":"inference"},"awaiting":"2","text_open":true"#)
        let cards = again.setupCards(live: ["inference": SetupStepLive(phase: .skipped, required: true)])
        XCTAssertEqual(cards["0"]?.phase, .skipped)
        XCTAssertEqual(cards["2"]?.phase, .pending)
        XCTAssertTrue(cards["2"]?.open == true)
        // Offered once, a skip heard is the card's own.
        let once = try state(#""status":"waiting","items":[\#(agent("0", #","offers_step":"inference""#))],"input":{"kind":"step","step":"inference"},"awaiting":"0","text_open":true"#)
        XCTAssertEqual(once.setupCards(live: ["inference": SetupStepLive(phase: .skipped)])["0"]?.phase, .skipped)
    }

    func testACardStaysWithTheMessageThatOfferedItAndFollowsItsStep() throws {
        let offered = try state(#""status":"waiting","items":[\#(agent("0", #","offers_step":"computer""#))],"input":{"kind":"step","step":"computer"},"awaiting":"0","text_open":true"#)
        var cards = offered.setupCards()
        XCTAssertEqual(Set(cards.keys), ["0"])
        XCTAssertEqual(cards["0"]?.kind, .computer)
        XCTAssertEqual(cards["0"]?.phase, .pending)
        // What the server sees between reads shows on it.
        cards = offered.setupCards(live: ["computer": SetupStepLive(phase: .waiting, required: false)])
        XCTAssertEqual(cards["0"]?.phase, .waiting)
        XCTAssertTrue(cards["0"]?.open == true)
        // The chat's own item settles it, with what the step came to.
        let done = try state(#""status":"working","items":[\#(agent("0", #","offers_step":"computer""#)),\#(user("1", replyTo: "0", "Paired Sam's MacBook Pro", #","step":{"id":"computer","outcome":"done"}"#))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        cards = done.setupCards(live: ["computer": SetupStepLive(phase: .pending)])
        XCTAssertEqual(cards["0"]?.phase, .done("Paired Sam's MacBook Pro"))
        XCTAssertFalse(cards["0"]?.open == true)
    }

    /// The person asked something in between and the step was offered
    /// again: the newest card is the live one, and the earlier says it
    /// goes on below, whatever the step does after.
    func testAStepOfferedAgainLeavesTheEarlierCardContinuedBelow() throws {
        let twice = #"\#(agent("0", #","offers_step":"computer""#)),\#(user("1", replyTo: "0", "Does it need to stay on?")),\#(agent("2", #","offers_step":"computer""#))"#
        let offered = try state(#""status":"waiting","items":[\#(twice)],"input":{"kind":"step","step":"computer"},"awaiting":"2","text_open":true"#)
        var cards = offered.setupCards()
        XCTAssertEqual(Set(cards.keys), ["0", "2"])
        XCTAssertEqual(cards["0"]?.phase, .continued)
        XCTAssertFalse(cards["0"]?.open == true, "nothing to press on the earlier card")
        XCTAssertEqual(cards["2"]?.phase, .pending)
        XCTAssertTrue(cards["2"]?.open == true)
        // What the server sees between reads shows on the live card alone.
        for phase in [SetupStepCard.Phase.working, .waiting, .done(""), .skipped] {
            cards = offered.setupCards(live: ["computer": SetupStepLive(phase: phase, required: true)])
            XCTAssertEqual(cards["0"]?.phase, .continued)
            XCTAssertEqual(cards["2"]?.phase, phase == .skipped ? .pending : phase, "a reoffered step reopens its earlier skip")
        }
        // And so does what the step came to.
        let done = try state(#""status":"working","items":[\#(twice),\#(user("3", replyTo: "2", "Paired Sam's MacBook Pro", #","step":{"id":"computer","outcome":"done"}"#))],"input":{"kind":"none"},"awaiting":null,"text_open":true"#)
        cards = done.setupCards(live: ["computer": SetupStepLive(phase: .done(""))])
        XCTAssertEqual(cards["0"]?.phase, .continued)
        XCTAssertEqual(cards["2"]?.phase, .done("Paired Sam's MacBook Pro"))
        // A step that came to something and is offered once more: the first card keeps what it came to.
        let again = try state(#""status":"waiting","items":[\#(agent("0", #","offers_step":"teammates""#)),\#(user("1", replyTo: "0", "Skipped", #","step":{"id":"teammates","outcome":"skipped"}"#)),\#(agent("2", #","offers_step":"teammates""#))],"input":{"kind":"step","step":"teammates"},"awaiting":"2","text_open":true"#)
        cards = again.setupCards(live: ["teammates": SetupStepLive(phase: .pending)])
        XCTAssertEqual(cards["0"]?.phase, .skipped)
        XCTAssertEqual(cards["2"]?.phase, .pending)
        // Only the newest card can act, even across different steps.
        let mixed = try state(#""status":"waiting","items":[\#(agent("0", #","offers_step":"computer""#)),\#(agent("1", #","offers_step":"inference""#)),\#(agent("2", #","offers_step":"computer""#))],"input":{"kind":"step","step":"computer"},"awaiting":"2","text_open":true"#)
        cards = mixed.setupCards()
        XCTAssertEqual(cards["0"]?.phase, .continued)
        XCTAssertEqual(cards["1"]?.phase, .continued)
        XCTAssertEqual(cards["2"]?.phase, .pending)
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
        XCTAssertEqual(SetupStepCard(item: "9", step: "payment").kind, .payment)
        XCTAssertEqual(SetupStepCard(item: "9", step: "someNewGate").kind, .other("someNewGate"))
    }

    /// The agent's words for a card, plain and in Markdown, as happy-cluster sends them.
    func testACardsOwnWordsAreReadWithTheirMarkdown() throws {
        let state = try state(#""status":"waiting","items":[\#(agent("0", #","offers_step":"computer","offers_copy":{"title":"Get Happy","body":"Your agents run there.","body_markdown":"Your *agents* run [there](https://example.com/a).","screen_body":"1. Open it\n2. Sign in","screen_body_markdown":"1. Open it\n2. Sign in","waiting_title":"Going on there","waiting_body":"Finish on it, then come back.","waiting_body_markdown":"Finish on it, **then** come back.","some_new_key":{"a":1}}"#))],"input":{"kind":"step","step":"computer"},"awaiting":"0""#)
        let card = try XCTUnwrap(state.setupCards(live: ["computer": { var live = SetupStepLive(phase: .waiting); live.subject = "Sam's Mac"; return live }()])["0"])
        XCTAssertEqual(card.custom, StepCopy(
            title: "Get Happy", body: "Your agents run there.", screenBody: "1. Open it\n2. Sign in",
            waitingTitle: "Going on there", waitingBody: "Finish on it, then come back.",
            bodyMarkdown: "Your *agents* run [there](https://example.com/a).", screenBodyMarkdown: "1. Open it\n2. Sign in", waitingBodyMarkdown: "Finish on it, **then** come back."))
        XCTAssertEqual(card.subject, "Sam's Mac")
        // Blank, or not words: left out.
        let bare = try JSONDecoder().decode(StepCopy.self, from: Data(#"{"title":"T","body_markdown":" ","waiting_title":4}"#.utf8))
        XCTAssertEqual(bare, StepCopy(title: "T"))
    }

    /// The computer's instructions now live on the handoff screen.
    func testComputerInstructionsStayOnTheHandoffScreen() {
        XCTAssertFalse(SetupStepCard(item: "0", step: "computer").instructsInMessage)
        XCTAssertFalse(SetupStepCard(item: "0", step: "computer", phase: .continued).instructsInMessage)
        for (step, focus) in [("inference", nil), ("plugins", "github"), ("plugins", "gitlab"), ("plugins", nil), ("teammates", nil), ("payment", nil)] as [(String, String?)] {
            XCTAssertFalse(SetupStepCard(item: "0", step: step, focus: focus).instructsInMessage, step)
        }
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

    /// A gate the server settled while a read waits: that read is dropped and one new read starts at once,
    /// from the same cursor, waiting as long as any. Nothing else reads again.
    func testAGateChangeHasTheChatReadAgainAtOnce() async throws {
        let offer = try read(#""status":"waiting","items":[\#(agent("0", #","offers_step":"computer""#))],"input":{"kind":"step","step":"computer"},"awaiting":"0","text_open":false"#)
        let api = Recorder(reads: [offer])
        let seen = Seen()
        let chat = OnboardingChat(server: "s1", api: api, store: .memory()) { state in seen.set(state) }
        await chat.resume()
        // The first read answered at once; the second waits.
        try await seen.wait { _ in api.read.count == 2 }
        XCTAssertEqual(api.read.map(\.wait), [0, 25])
        let cursor = api.read[1].after
        XCTAssertNotNil(cursor)

        var gates = SettledGates()
        // What the server first says is where the watch starts; the phone's own part (working, waiting) changes no gate.
        XCTAssertFalse(gates.take(["computer": SetupStepLive(phase: .pending)]))
        XCTAssertFalse(gates.take(["computer": SetupStepLive(phase: .working)]))
        XCTAssertFalse(gates.take(["computer": SetupStepLive(phase: .waiting)]))
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(api.read.count, 2, "no read without a gate's change")

        // The computer paired: one read, now.
        XCTAssertTrue(gates.take(["computer": SetupStepLive(phase: .done(""))]))
        await chat.readAgain()
        try await seen.wait { _ in api.read.count == 3 }
        XCTAssertEqual(api.read[2].after, cursor)
        XCTAssertEqual(api.read[2].wait, 25)
        // The same said again is no change, and the read that waits goes on waiting.
        XCTAssertFalse(gates.take(["computer": SetupStepLive(phase: .done(""))]))
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(api.read.count, 3, "one read for one change")
        // Skipped elsewhere, and a skip taken back, are changes too.
        XCTAssertTrue(gates.take(["computer": SetupStepLive(phase: .done("")), "plugins": SetupStepLive(phase: .skipped)]))
        XCTAssertTrue(gates.take(["computer": SetupStepLive(phase: .done("")), "plugins": SetupStepLive(phase: .pending)]))
        // A watch that starts with the awaited step settled already: the read begun before it may have missed that.
        var late = SettledGates()
        XCTAssertTrue(late.take(["plugins:github": SetupStepLive(phase: .done(""))], awaited: ["plugins", "plugins:github"]))
        var other = SettledGates()
        XCTAssertFalse(other.take(["inference": SetupStepLive(phase: .done(""))], awaited: ["computer"]))
        await chat.pause()
    }

    /// An answer on its way has the server work the steps out itself: a gate's change starts no read beside it, and none off screen.
    func testAGateChangeStartsNoReadBesideASendOrOffScreen() async throws {
        let api = Recorder(reads: [try read(#""status":"waiting","items":[\#(agent("0", #","offers_step":"computer""#))],"input":{"kind":"step","step":"computer"},"awaiting":"0","text_open":true"#)])
        let seen = Seen()
        let chat = OnboardingChat(server: "s1", api: api, store: .memory()) { state in seen.set(state) }
        await chat.resume()
        try await seen.wait { _ in api.read.count == 2 }
        await chat.send(.text("Does it need to stay on?"))
        try await seen.wait { _ in api.sent.count == 1 }
        await chat.readAgain()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(api.read.count, 2)
        XCTAssertEqual(api.sent.count, 1)
        await chat.pause()
        await chat.readAgain()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(api.read.count, 2)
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
    /// Every read asked for: its cursor and how long it waits.
    private var asked: [(after: String?, wait: Int)] = []
    var read: [(after: String?, wait: Int)] { lock.withLock { asked } }
    init(reads: [OnboardingChatRead]) { self.reads = reads }

    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        lock.withLock { asked.append((cursor, wait)) }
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
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data { throw CloudAccountError.invalidResponse }
}
