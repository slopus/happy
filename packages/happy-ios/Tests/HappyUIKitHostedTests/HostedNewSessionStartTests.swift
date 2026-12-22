#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// A paired computer whose person last started a session, on desktop, on
/// Codex's GPT Sol at Extra High: their settings say so under desktop's
/// keys (`ModelPreferences`). It keeps what is written to them.
private actor StartComputer: AgentTransport {
    private(set) var settings: [String: JSONValue] = [
        ModelPreferences.Key.defaultModel: .object(["modelId": .string("openai/sol")]),
        ModelPreferences.Key.effort: .string("xhigh"),
        ModelPreferences.Key.provider: .string("codex"),
        ModelPreferences.Key.memory: .array([
            .object(["providerId": .string("codex"), "modelId": .string("openai/sol"), "effort": .string("xhigh"), "serviceTier": .string("priority")]),
            .object(["providerId": .string("claude"), "modelId": .string("anthropic/opus-5"), "effort": .string("max"), "serviceTier": .null]),
        ]),
    ]
    private(set) var settingWrites: [String] = []
    private(set) var sends: [JSONValue] = []
    private var version = 0
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        try answer(method: method, path: path, body: body)
    }

    func send(method: String, path: String, credential: String, body: Data, upload: Bool, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        sent(body.count)
        return try answer(method: method, path: path, body: body)
    }

    func stream(path: String, credential: String, headers: [String: String]) -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c\",\"resumed\":true}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func reset() {}
    func close() { streams.forEach { $0.finish() }; streams.removeAll() }

    private func setting(_ key: String) -> JSONValue {
        version += 1
        return .object(["key": .string(key), "value": settings[key] ?? .null, "updatedAt": .number(Double(version)), "version": .string(String(format: "%08d", version))])
    }

    private func answer(method: String, path: String, body: Data?) throws -> HTTP1Response {
        let json = body.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }
        let route = path.split(separator: "?").first.map(String.init) ?? path
        if route == "/v0/config" { return .init(status: 200, body: Data(Self.config.utf8)) }
        if route == "/v0/usage" { return try response(.object(["providers": .array([])])) }
        if route == "/v0/bootstrap/desktop" {
            return try response(.object([
                "cursor": .string("c"), "profile": .object(["userId": .null]), "projects": .array([]), "workspaces": .array([]),
                "userSettings": .array(settings.keys.sorted().map(setting)),
            ]))
        }
        if method == "PUT", route.hasPrefix("/v0/user-settings/") {
            let key = String(route.dropFirst("/v0/user-settings/".count)).removingPercentEncoding ?? ""
            settingWrites.append(key)
            settings[key] = json?["value"] ?? .null
            return try response(.object(["setting": setting(key)]))
        }
        if method == "POST", route == "/v0/tasks" {
            return try response(.object([
                "task": .object(["id": json?["id"] ?? .null, "name": .string("New Task"),
                                 "agent": .object(["id": json?["agentId"] ?? .null, "workspaceId": json?["workspaceId"] ?? .null])]),
                "membership": .object(["taskId": json?["id"] ?? .null]),
            ]))
        }
        if method == "POST", route.hasSuffix("/send") {
            if let json { sends.append(json) }
            return try response(.object([:]))
        }
        if route.hasSuffix("/messages") { return try response(.object(["runs": .array([]), "hasMore": .bool(false)])) }
        if route.hasSuffix("/bootstrap") {
            return try response(.object(["agent": .object(["id": .string("a"), "workspaceId": .string("w"), "status": .string("idle")]), "pending": .array([])]))
        }
        return try response(.object([:]))
    }

    private func response(_ value: JSONValue) throws -> HTTP1Response {
        .init(status: 200, body: try JSONEncoder().encode(value))
    }

    /// Claude is the computer's default; Codex serves GPT Sol, at three speeds.
    static let config = """
    {"config": {
        "defaults": {"providerId": "claude", "modelId": "anthropic/opus-5", "effort": "high", "permissionMode": "auto"},
        "models": {
            "anthropic/opus-5": {"name": "Opus 5", "efforts": ["low", "medium", "high", "max"], "defaultEffort": "high", "serviceTiers": [], "contextWindow": 1000000},
            "anthropic/sonnet-5": {"name": "Sonnet 5", "efforts": ["low", "medium", "high"], "defaultEffort": "high", "serviceTiers": [], "contextWindow": 200000},
            "openai/sol": {"name": "GPT Sol", "efforts": ["low", "medium", "high", "xhigh"], "defaultEffort": "medium", "serviceTiers": ["priority", "ultrafast"], "contextWindow": 400000,
                "serviceTierOptions": [{"id": null, "label": "Regular"}, {"id": "priority", "label": "Fast"}, {"id": "ultrafast", "label": "Ultrafast"}]}
        },
        "providers": {
            "claude": {"name": "Current CLI", "type": "claude", "enabled": true, "models": [{"id": "anthropic/opus-5", "enabled": true}, {"id": "anthropic/sonnet-5", "enabled": true}]},
            "codex": {"type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true}]}
        }
    }}
    """
}

/// New work opens on what the person's last session started on, on any of
/// their devices, and starting one records what it started on; Settings'
/// New Sessions says what that is and whether it follows the last session.
///
/// With `HAPPY_PREVIEW_DIR` set, each screen is also kept there as a PNG,
/// and as an attachment of the test either way.
@MainActor
final class HostedNewSessionStartTests: XCTestCase {
    private var window: UIWindow?
    private var computer: StartComputer!
    private var session: Session!
    private var context: AppContext!
    private var computerID = ""

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func pair() async throws {
        let computer = StartComputer()
        self.computer = computer
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "start-test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, agentTransport: { _ in computer })
        await account.agentConnections.setForeground(false)
        let paired = try await account.agentConnections.add(JSONDecoder().decode(AgentConnectionCredentials.self,
            from: Data(#"{"address":"start-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"test"}"#.utf8)), name: "Studio Mac")
        addTeardownBlock { @MainActor in
            Session.forget(paired.id)
            try await account.agentConnections.remove(paired.id)
        }
        computerID = paired.id
        context = AppContext(account: account, variant: .preview, version: "test")
        session = try XCTUnwrap(Session.session(for: paired.id, context: context))
        await session.engine.start()
        session.models.load()
        try await wait { self.session.models.catalog != nil && !self.session.home.settings.isEmpty }
    }

    private func host(_ root: UIViewController) async throws -> UINavigationController {
        let navigation = UINavigationController(rootViewController: root)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        self.window = window
        window.layoutIfNeeded()
        return navigation
    }

    private func newWork() async throws -> (ChatViewController, AgentInputCardView) {
        let task = await session.store.newTask()
        let chat = NewWork.chat(session, task: task)
        chat.focusesOnOpen = false
        _ = try await host(chat)
        let card = try XCTUnwrap(Self.views(chat.view).compactMap { $0 as? AgentInputCardView }.first)
        try await wait { card.configuration.model != nil && card.configuration.effort != nil }
        return (chat, card)
    }

    /// `start` as the New Tab page's remembered Start, for this test.
    private func remember(_ start: NewTab.Start) {
        let old = UserDefaults.standard.string(forKey: "newTab.start")
        NewTab.saveStart(start)
        addTeardownBlock { UserDefaults.standard.set(old, forKey: "newTab.start") }
    }

    /// Words dictated on home, a draft's or sent at once, are a task's,
    /// though the New Tab page last started a channel's or a DM's message;
    /// that stays remembered for the page opened empty.
    func testHomesWordsOpenOnAThreadWhateverStartIsRemembered() async throws {
        try await pair()
        for start in [NewTab.Start.channel, .dm] {
            remember(start)
            for (draft, saying) in [("Tidy the notes", nil), (nil, "Tidy the notes")] as [(String?, String?)] {
                let chat = NewWork.chat(session, task: await session.store.newTask(), prefill: draft.map { ChatPrefill(prefix: $0, isSaid: true) }, saying: saying)
                chat.loadViewIfNeeded()
                XCTAssertEqual(chat.newTab?.start, .thread)
            }
            XCTAssertEqual(NewTab.savedStart(), start)
            let empty = NewWork.chat(session, task: await session.store.newTask())
            empty.loadViewIfNeeded()
            XCTAssertEqual(empty.newTab?.start, start)
        }
    }

    /// Let go of on home, the words reach the new task's agent.
    func testHomesSaidWordsGoToTheTaskWhenAChannelIsRemembered() async throws {
        try await pair()
        remember(.channel)
        let chat = NewWork.chat(session, task: await session.store.newTask(), saying: "Tidy the notes")
        // As the page is once the server's messaging is known.
        chat.loadViewIfNeeded()
        let tab = try XCTUnwrap(chat.newTab)
        tab.view.start = tab.start
        _ = try await host(chat)
        try await wait { await self.computer.sends.count == 1 }
    }

    /// What `record` does with a service's words, let go of with Send
    /// Right Away, all in one turn of the main queue.
    private func dictate(_ words: String, into record: RecordButton, meanwhile: () -> Void = {}) {
        record.onRecording?(true)
        record.onRecording?(false)
        record.onTranscribing?(true)
        meanwhile()
        record.onTranscribing?(false)
        record.onResult?(.send(words))
    }

    /// Another channel picked while a transcription is under way: the words
    /// said for the first one wait as a draft, and never go to the second.
    func testWordsStayADraftWhenTheirChannelChangedWhileTranscribing() async throws {
        try await pair()
        remember(.thread)
        let (chat, card) = try await newWork()
        let tab = try XCTUnwrap(chat.newTab)
        let record = try XCTUnwrap(card.recordButton)
        tab.view.onStart?(.channel)
        tab.view.onPick?(.target(.channel(id: "first", name: "first")))
        dictate("For the first", into: record) { tab.view.onPick?(.target(.channel(id: "second", name: "second"))) }
        XCTAssertEqual(card.text, "For the first")
        XCTAssertFalse(tab.sending, "the words went to the channel picked meanwhile")
    }

    /// Private turned to Shared while the service works: what was said in
    /// private waits as a draft. Turned private, it has no new readers and goes.
    func testPrivateWordsStayADraftWhenSharedWhileTranscribing() async throws {
        try await pair()
        remember(.thread)
        let (chat, card) = try await newWork()
        let panel = try XCTUnwrap(Self.views(chat.view).compactMap { $0 as? NewWorkPanel }.first)
        let record = try XCTUnwrap(card.recordButton)
        panel.setPrivate(true, playing: false)
        dictate("For me alone", into: record) { panel.setPrivate(false, playing: false) }
        try await assertKept("For me alone", in: card)
        dictate("For all", into: record) { panel.setPrivate(true, playing: false) }
        try await wait { await self.computer.sends.count == 1 }
    }

    /// Nothing went, and the words wait in the composer, emptied here again.
    private func assertKept(_ words: String, in card: AgentInputCardView, line: UInt = #line) async throws {
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(card.text, words, line: line)
        let sends = await computer.sends
        XCTAssertTrue(sends.isEmpty, "the words went", line: line)
        card.setText("", selection: NSRange(location: 0, length: 0))
    }

    /// A private draft shared on another device: its page here still says
    /// Private, home's row doesn't. A Surface kept for the task says nothing
    /// about it. Private still, the words go.
    func testPrivateWordsStayADraftWhenTheDraftIsSharedElsewhere() async throws {
        try await pair()
        remember(.thread)
        let task = NewTask(client: session.client, draft: true)
        await task.adopt(agentId: task.agentId, isPrivate: true)
        let chat = NewWork.chat(session, task: task)
        chat.focusesOnOpen = false
        _ = try await host(chat)
        let card = try XCTUnwrap(Self.views(chat.view).compactMap { $0 as? AgentInputCardView }.first)
        let panel = try XCTUnwrap(Self.views(chat.view).compactMap { $0 as? NewWorkPanel }.first)
        let record = try XCTUnwrap(card.recordButton)
        let session = try XCTUnwrap(self.session)
        func home(isPrivate: Bool?) {
            var surface = Row(id: "surface:s", nodeId: "surface:s", kind: .space, label: "Kept", agentId: task.agentId, targetKind: "surface")
            surface.isPrivate = false
            var row = Row(id: "task:t", nodeId: "task:t", kind: .space, label: "Draft", agentId: task.agentId, targetKind: "task")
            row.targetId = task.identity.taskId
            row.isDraft = true
            row.isPrivate = isPrivate == true
            var home = session.home
            home.allRows = isPrivate == nil ? [surface] : [surface, row]
            session.receive(home: home)
        }
        home(isPrivate: true)
        dictate("For me alone", into: record) { home(isPrivate: false) }
        XCTAssertTrue(panel.isPrivate)
        try await assertKept("For me alone", in: card)
        // Shared before the press, unseen here.
        home(isPrivate: false)
        dictate("For me alone", into: record)
        try await assertKept("For me alone", in: card)
        // Not listed on home: nothing says it is private still.
        home(isPrivate: nil)
        dictate("For me alone", into: record)
        try await assertKept("For me alone", in: card)
        home(isPrivate: true)
        dictate("For me alone", into: record)
        try await wait { await self.computer.sends.count == 1 }
    }

    /// The composer opens on GPT Sol at Extra High, on Codex, at its speed,
    /// not on the computer's Opus; the first message goes with them and
    /// writes what it started on back, only what changed.
    func testNewWorkOpensOnTheLastStartedSessionAndRecordsItsOwn() async throws {
        try await pair()
        let (_, card) = try await newWork()
        XCTAssertEqual(card.configuration.model?.accessibilityLabel, "Model: GPT Sol")
        XCTAssertEqual(card.configuration.effort?.accessibilityLabel, "Effort and speed: Extra High · Fast")
        try await keep("new-session-composer")

        card.setText("Tidy the release notes", selection: NSRange(location: 22, length: 0))
        card.delegate?.agentInputCardDidPressSend(card)
        try await wait {
            let sends = await self.computer.sends
            let writes = await self.computer.settingWrites
            return !sends.isEmpty && !writes.isEmpty
        }
        let sends = await computer.sends
        let sent = try XCTUnwrap(sends.first)
        XCTAssertEqual(sent["mode"]?["providerId"], .string("codex"))
        XCTAssertEqual(sent["mode"]?["modelId"], .string("openai/sol"))
        XCTAssertEqual(sent["mode"]?["effort"], .string("xhigh"))
        XCTAssertEqual(sent["mode"]?["serviceTier"], .string("priority"))
        // The same model, account and effort again: only the memory moves,
        // GPT Sol now its most recent entry.
        try await Task.sleep(for: .milliseconds(300))
        let writes = await computer.settingWrites
        XCTAssertEqual(writes, [ModelPreferences.Key.memory])
        let held = await computer.settings
        let memory = held[ModelPreferences.Key.memory]?.arrayValue
        XCTAssertEqual(memory?.last?["modelId"], .string("openai/sol"))
    }

    /// GPT Sol's effort chip opens its efforts and, under them, the speeds
    /// the computer names; Ultrafast picked goes with the first message as
    /// it is and is remembered for the model. Opus has no speeds to offer.
    func testTheEffortChipOffersTheModelsSpeeds() async throws {
        try await pair()
        let (chat, card) = try await newWork()
        chat.agentInputCard(card, didPress: .effort)
        try await wait { self.line("picker-row:speed\tultrafast") != nil }
        XCTAssertNotNil(line("picker-heading:Speed"))
        XCTAssertEqual(line("picker-row:speed\tpriority")?.accessibilityTraits.contains(.selected), true)
        try await keep("speed-picker-gpt-sol")

        line("picker-row:speed\tultrafast")?.sendActions(for: .touchUpInside)
        try await wait { card.configuration.effort?.accessibilityLabel == "Effort and speed: Extra High · Ultrafast" }
        try await Task.sleep(for: .milliseconds(400))
        try await keep("speed-chip-ultrafast")

        card.setText("Tidy the release notes", selection: NSRange(location: 22, length: 0))
        card.delegate?.agentInputCardDidPressSend(card)
        try await wait {
            let held = await self.computer.settings
            let sends = await self.computer.sends
            return !sends.isEmpty && held[ModelPreferences.Key.memory]?.arrayValue?.last?["serviceTier"] == .string("ultrafast")
        }
        let sends = await computer.sends
        XCTAssertEqual(sends.first?["mode"]?["serviceTier"], .string("ultrafast"))

        chat.agentInputCard(card, didSelect: "model\tclaude\nanthropic/opus-5", in: .model)
        try await wait { card.configuration.model?.accessibilityLabel == "Model: Opus 5" }
        XCTAssertEqual(card.configuration.effort?.accessibilityLabel, "Effort: High")
        chat.agentInputCard(card, didPress: .effort)
        try await wait { self.line("picker-row:effort\tmax") != nil }
        XCTAssertNil(line("picker-heading:Speed"))
        XCTAssertNil(line("picker-row:speed\t"))
        try await keep("speed-picker-opus")
    }

    /// The chips' last word is as far from the round button as the model's
    /// is from the effort's across the separator, with a speed or without,
    /// beside the microphone, send and stop alike.
    func testTheChipsSitEvenlyBesideTheButton() async throws {
        try await pair()
        let (chat, card) = try await newWork()
        func type(_ text: String) {
            card.setText(text, selection: NSRange(location: (text as NSString).length, length: 0))
        }
        func check(_ name: String, _ action: AgentInputPrimaryAction, _ chips: String) async throws {
            try await wait { card.configuration.primaryAction == action && card.configuration.effort?.accessibilityLabel.hasSuffix(chips) == true }
            try await Task.sleep(for: .milliseconds(400))
            card.layoutIfNeeded()
            let gaps = try self.gaps(card)
            XCTAssertEqual(gaps.button, 10, accuracy: 0.5, name)
            XCTAssertEqual(gaps.button, gaps.separator, accuracy: 2, name)
            print("chip gaps \(name): button \(gaps.button), across the separator \(gaps.separator)")
            try await keep("chips-\(name)")
        }
        try await check("speed-mic", .record, "Extra High · Fast")
        type("Tidy the release notes")
        try await check("speed-send", .send, "Extra High · Fast")
        chat.agentInputCard(card, didSelect: "speed\tultrafast", in: .effort)
        try await check("ultrafast-send", .send, "Extra High · Ultrafast")
        card.delegate?.agentInputCardDidPressSend(card)
        try await check("ultrafast-stop", .stop, "Extra High · Ultrafast")
        chat.agentInputCard(card, didSelect: "model\tclaude\nanthropic/opus-5", in: .model)
        try await check("no-speed-stop", .stop, "Effort: High")

        window?.isHidden = true
        let (next, nextCard) = try await newWork()
        next.agentInputCard(nextCard, didSelect: "model\tclaude\nanthropic/opus-5", in: .model)
        try await wait { nextCard.configuration.effort?.accessibilityLabel == "Effort: High" }
        func checkNext(_ name: String, _ action: AgentInputPrimaryAction) async throws {
            try await wait { nextCard.configuration.primaryAction == action }
            try await Task.sleep(for: .milliseconds(400))
            nextCard.layoutIfNeeded()
            let gaps = try self.gaps(nextCard)
            XCTAssertEqual(gaps.button, 10, accuracy: 0.5, name)
            XCTAssertEqual(gaps.button, gaps.separator, accuracy: 2, name)
            print("chip gaps \(name): button \(gaps.button), across the separator \(gaps.separator)")
            try await keep("chips-\(name)")
        }
        try await checkNext("no-speed-mic", .record)
        nextCard.setText("Tidy", selection: NSRange(location: 4, length: 0))
        try await checkNext("no-speed-send", .send)
    }

    /// From the model's label to the effort's, and from the effort's to
    /// the round button, in the window.
    private func gaps(_ card: AgentInputCardView) throws -> (separator: CGFloat, button: CGFloat) {
        func label(_ chip: AgentInputChip) throws -> CGRect {
            let button = try XCTUnwrap(Self.views(card).compactMap { $0 as? ComposerChipButton }.first { $0.chip == chip })
            let label = try XCTUnwrap(button.subviews.compactMap { $0 as? UILabel }.first)
            return label.convert(label.bounds, to: nil)
        }
        let model = try label(.model), effort = try label(.effort)
        let button = card.primaryControl.convert(card.primaryControl.bounds, to: nil)
        return (effort.minX - model.maxX, button.minX - effort.maxX)
    }

    private func line(_ id: String) -> PickerLineView? {
        window.flatMap { Self.views($0).compactMap { $0 as? PickerLineView }.first { $0.accessibilityIdentifier == id } }
    }

    /// A computer's Settings has Agents after Voice, as a Happy account's
    /// does; its page is desktop's New sessions group, row for row, its
    /// descriptions following the mode.
    func testAgentsSaysWhatNewSessionsStartOn() async throws {
        try await pair()
        let settings = SettingsViewController(context: context, computer: computerID)
        let navigation = try await host(settings)
        try await wait { settings.shownRow("agents") != nil }
        XCTAssertTrue(settings.shownRowIDs.contains(["appearance", "profile", "agent-voice", "data-storage"]), "\(settings.shownRowIDs)")
        XCTAssertEqual(settings.shownRow("agents")?.title, "Agents")
        XCTAssertNil(settings.shownRow("new-sessions"))
        try await keep("settings-agents-row")

        settings.tapRow("agents")
        try await wait { navigation.topViewController is SettingsPageViewController && navigation.transitionCoordinator == nil }
        let page = try XCTUnwrap(navigation.topViewController as? SettingsPageViewController)
        try await wait { page.shownRow("agents-model")?.value == "GPT Sol" }
        XCTAssertEqual(page.title, "Agents")
        XCTAssertEqual(page.shownRowIDs, [["agents-start"], ["agents-model", "agents-effort"], ["agents-access"], ["dictation-opens-task"], ["multilingual-dictation"], ["dictation"], ["chat-pages"], ["subtle-send"]])
        XCTAssertEqual(page.shownRow("agents-start")?.title, "New Sessions Start On")
        XCTAssertEqual(page.shownRow("agents-start")?.value, "Last Session")
        XCTAssertEqual(page.shownRow("agents-effort")?.value, "Extra High")
        XCTAssertEqual(page.shownRow("agents-access")?.title, "Default Access Mode")
        XCTAssertEqual(page.shownRow("agents-access")?.value, "Auto")
        for id in ["agents-start", "agents-model", "agents-effort", "agents-access"] {
            XCTAssertNotNil(page.shownRow(id)?.pullDown, "\(id) has no menu")
        }
        XCTAssertEqual(page.shownFooters, [
            "The model and effort of the last session you started.",
            "Follows the last session you started, on the account you last picked.",
            "What a new session may do without asking. Saved to your account, so they follow you across devices.",
            "Hold the microphone on home and let go to start a task with what you said. When this is off, you stay on home and the task starts in the background. With a transcription service and Send Right Away off (Dictation), letting go opens a new task with the words as a draft instead, whatever this says.",
            "Detect which of your two languages you’re speaking. When this is off, dictation uses your most likely language.",
            "Swipe from a chat to its activity, changes and browser, with small tabs under the message field. Applies to chats you open next.",
            "With chat pages, the send and microphone button is a shade off the message field, or white.",
        ])
        XCTAssertEqual(page.shownRow("dictation-opens-task")?.isOn, true)
        XCTAssertEqual(page.shownRow("multilingual-dictation")?.isOn, true)
        try await keep("settings-agents")

        // Default Model, and full access: written to the computer, and the page follows.
        try await session.engine.updateModelPreferences { $0.start = .defaultModel; $0.permissionMode = "full_access" }
        try await wait { page.shownRow("agents-start")?.value == "Default Model" && page.shownRow("agents-access")?.value == "Full access" }
        try await wait {
            let held = await self.computer.settings
            return held[ModelPreferences.Key.start] == .string("default") && held[ModelPreferences.Key.access] == .string("full_access")
        }
        XCTAssertEqual(page.shownFooters.prefix(2), [
            "The model and effort chosen below.",
            "Runs on the account you last picked in a chat.",
        ])
        try await keep("settings-agents-default-model")
    }

    /// The screens as they are, with nothing asserted: run on a build
    /// without New Sessions too, for before-and-after pictures.
    func testScreens() async throws {
        try await pair()
        _ = try await newWork()
        try await keep("composer")
        window?.isHidden = true
        let settings = SettingsViewController(context: context, computer: computerID)
        _ = try await host(settings)
        try await Task.sleep(for: .seconds(1))
        try await keep("settings")
    }

    // MARK: Helpers

    private static func views(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(views) }

    private func wait(_ timeout: Duration = .seconds(8), _ condition: @escaping () async -> Bool) async throws {
        let deadline = ContinuousClock.now + timeout
        while !(await condition()) {
            guard ContinuousClock.now < deadline else { return XCTFail("timed out") }
            try await Task.sleep(for: .milliseconds(50))
        }
    }

    private func keep(_ name: String) async throws {
        guard let window else { return }
        try await Task.sleep(for: .milliseconds(400))
        window.layoutIfNeeded()
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}
#endif
