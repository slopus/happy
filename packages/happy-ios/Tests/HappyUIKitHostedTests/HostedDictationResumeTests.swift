#if canImport(UIKit)
import AVFAudio
import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// A paired computer with one empty conversation, `resume-test`, whose
/// agent is `status` throughout. With `holdsRead` its bootstrap answers
/// only once let go (`release`).
private actor ResumeComputer: AgentTransport {
    private let status: String
    private var holdsRead: Bool
    private(set) var asked = false
    private(set) var bootstrapped = false
    private(set) var aborts = 0
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []

    init(status: String, holdsRead: Bool) {
        self.status = status
        self.holdsRead = holdsRead
    }

    func release() { holdsRead = false }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if path == "/v0/config" {
            // One model, so a send has a mode to go with.
            return .init(status: 200, body: Data("""
                {"config": {"defaults": {"providerId": "claude", "modelId": "anthropic/sonnet-5", "effort": "low", "permissionMode": "auto"},
                "models": {"anthropic/sonnet-5": {"name": "Sonnet 5", "efforts": ["low"], "defaultEffort": "low", "serviceTiers": []}},
                "providers": {"claude": {"type": "claude", "enabled": true, "models": [{"id": "anthropic/sonnet-5", "enabled": true}]}}}}
                """.utf8))
        }
        let agent = JSONValue.object(["id": .string("resume-test"), "workspaceId": .string("w"), "status": .string(status)])
        let value: JSONValue
        if path == "/v0/bootstrap/desktop" {
            value = .object(["cursor": .string("c"), "projects": .array([]), "workspaces": .array([])])
        } else if path.hasSuffix("/bootstrap") {
            asked = true
            while holdsRead { try await Task.sleep(for: .milliseconds(20)) }
            bootstrapped = true
            value = .object(["agent": agent, "pending": .array([])])
        } else if path.contains("/messages?") {
            value = .object(["runs": .array([]), "hasMore": .bool(false)])
        } else if method == "GET", path.hasPrefix("/v0/agents/") {
            value = .object(["agent": agent])
        } else {
            if method == "POST", path.hasSuffix("/abort") { aborts += 1 }
            value = .object([:])
        }
        return .init(status: 200, body: try JSONEncoder().encode(value))
    }

    func stream(path: String, credential: String, headers: [String: String]) -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c\",\"resumed\":true}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func reset() {}
    func close() { streams.forEach { $0.finish() }; streams.removeAll() }
}

/// A transcription service that answers when the test says so.
private actor HeldTranscription: HTTPTransport {
    private(set) var requests = 0
    private(set) var cancelled = 0
    private var answer: HTTPResponse?

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests += 1
        while true {
            if let response = answer {
                answer = nil
                return response
            }
            do { try await Task.sleep(for: .milliseconds(10)) } catch {
                cancelled += 1
                throw error
            }
        }
    }

    func say(_ words: String) throws { answer = HTTPResponse(status: 200, body: try JSONEncoder().encode(["text": words])) }
    func fail() { answer = HTTPResponse(status: 500, body: Data()) }
}

/// Several dictations into one unsent draft, in a real chat: stopped, the
/// words wait; edited, the next recording goes in at the caret, and nothing
/// is sent until the person sends it. The phone's words are driven through
/// the closures the chat gave the microphone, in the order `RecordButton`
/// calls them; a service's recordings go the whole way, from the press to
/// the upload, with a tone for the microphone and `HeldTranscription` for
/// the service.
@MainActor
final class HostedDictationResumeTests: XCTestCase {
    private var chat: ChatViewController!
    private var card: AgentInputCardView!
    private var record: RecordButton!
    private var computer: ResumeComputer!
    private var session: Session!
    /// The chat's own answer to whether it may record. The button's is
    /// false throughout: the host has no microphone text, and asking the
    /// system for one ends it.
    private var chatAllows: () -> Bool = { false }

    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    /// `home` is the status home's row has for the agent, nil for no row;
    /// a Surface kept for it, which has none, is listed before.
    /// with `holdsRead` the conversation's read is on its way when this
    /// returns, and lands once the computer lets it (`release`).
    private func open(status: String = "idle", home: String? = nil, muted: Bool = false, holdsRead: Bool = false) async throws {
        let computer = ResumeComputer(status: status, holdsRead: holdsRead)
        self.computer = computer
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "resume-test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, agentTransport: { _ in computer })
        await account.agentConnections.setForeground(false)
        let paired = try await account.agentConnections.add(JSONDecoder().decode(AgentConnectionCredentials.self,
            from: Data(#"{"address":"resume-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"test"}"#.utf8)), name: "Resume test")
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: paired.id, context: context))
        self.session = session
        // The engine's own first snapshot, which has no rows, comes before.
        var first = await session.engine.snapshots().makeAsyncIterator()
        _ = await first.next()
        try await Task.sleep(for: .milliseconds(100))
        var snapshot = HomeSnapshot()
        // A computer without automations: every chat is an agent's.
        snapshot.automataSettled = true
        if let home {
            let desktop = #"""
                {"cursor":"c","profile":{"userId":null},"userSettings":[],"projects":[],"workspaces":[],
                 "surfaces":[{"id":"kept","name":"Resume","type":"bot","members":[{"userId":null,"orderKey":"a"}],"target":{"type":"bot","state":"available","botId":"bot"}}],
                 "bots":[{"id":"bot","name":"Resume","status":"active","agent":{"id":"resume-test","workspaceId":"w","status":"\#(home)"}}]}
                """#
            snapshot.loaded = true
            snapshot.allRows = SidebarRows.make(try JSONDecoder().decode(DesktopSnapshot.self, from: Data(desktop.utf8)),
                                                settings: ["happy-desktop.bot.bot": .object(["muted": .bool(muted)])])
            snapshot.rows = snapshot.allRows
        }
        session.receive(home: snapshot)
        let chat = ChatViewController(session: session, agentId: "resume-test", title: "Resume", spaceId: nil, intro: nil)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: UINavigationController(rootViewController: chat))
        addTeardownBlock { @MainActor in
            window.endEditing(true)
            window.isHidden = true
            hostWindow?.makeKey()
            Session.forget(paired.id)
            try await account.agentConnections.remove(paired.id)
        }
        window.layoutIfNeeded()
        self.chat = chat
        card = chat.card
        record = try XCTUnwrap(chat.card.recordButton)
        chatAllows = record.canRecord
        record.canRecord = { false }
        let deadline = ContinuousClock.now + .seconds(10)
        if holdsRead {
            while await !computer.asked, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
            let asked = await computer.asked
            XCTAssertTrue(asked, "the conversation was never asked for")
            return
        }
        while await !computer.bootstrapped, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let read = await computer.bootstrapped
        XCTAssertTrue(read, "the conversation was never read")
        // The read lands in the chat before anything is typed over it.
        try await Task.sleep(for: .milliseconds(400))
    }

    private func wait(_ message: String, _ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(10)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), message)
    }

    private func write(_ text: String, caret: Int? = nil) {
        card.setText(text, selection: NSRange(location: caret ?? (text as NSString).length, length: 0))
    }

    private func type(_ text: String) { card.textView.insertText(text) }

    private func moveCaret(to location: Int) { card.textView.selectedRange = NSRange(location: location, length: 0) }

    /// A recording on the phone, from the press to its words.
    private func dictate(_ readings: [(String, String)], then result: RecordButton.Result) {
        record.onTranscript?("", "")
        record.onRecording?(true)
        for reading in readings { record.onTranscript?(reading.0, reading.1) }
        record.onRecording?(false)
        record.onResult?(result)
    }

    private static let transcription = TranscriptionService(baseURL: URL(string: "https://stt.example.com")!, model: "m", apiKey: nil)

    private static func tone() throws -> AVAudioPCMBuffer {
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1))
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8_000))
        buffer.frameLength = buffer.frameCapacity
        let samples = try XCTUnwrap(buffer.floatChannelData)[0]
        for frame in 0..<8_000 { samples[frame] = sin(Float(frame) * 0.1) }
        return buffer
    }

    /// A recording for a service through the button itself, from the press
    /// to the upload, whose answer the test then gives.
    private func recordForService(sendsRightAway: Bool = false) async throws -> HeldTranscription {
        let service = HeldTranscription()
        record.dictation.transport = service
        record.dictation.audioSource = { sink in sink(try Self.tone()) }
        record.service = { Self.transcription }
        record.serviceSends = { sendsRightAway }
        record.canRecord = chatAllows
        defer { record.canRecord = { false } }
        XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
        try await wait("the press never recorded") { self.record.isRecording }
        XCTAssertTrue(record.recordsForService, "the phone recorded, not the service")
        // Longer than a tap, which would lock.
        try await Task.sleep(for: .milliseconds(250))
        record.endTracking(nil, with: nil)
        let deadline = ContinuousClock.now + .seconds(10)
        while await service.requests == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let requests = await service.requests
        XCTAssertEqual(requests, 1, "nothing was uploaded")
        XCTAssertEqual(card.configuration.placeholder, Strings.DictationService.transcribing)
        return service
    }

    private func answered() async throws {
        try await wait("the wait never ended") { !self.record.isRecording }
        XCTAssertNotEqual(card.configuration.placeholder, Strings.DictationService.transcribing)
        XCTAssertNil(record.dictation.pendingAudio, "the recording was kept")
    }

    private func alpha(at index: Int) -> CGFloat {
        let color = card.textView.textStorage.attribute(.foregroundColor, at: index, effectiveRange: nil) as? UIColor
        var alpha: CGFloat = 0
        color?.getRed(nil, green: nil, blue: nil, alpha: &alpha)
        return alpha
    }

    /// A finger held on Send or Stop through the real hold timer, then
    /// lifted: whether the chat would have recorded. Nil, with the test
    /// failed, where a press isn't held first: it would record at once.
    private func hold(file: StaticString = #filePath, line: UInt = #line) async -> Bool? {
        XCTAssertTrue(record.holdsFirst, "the press isn't held first", file: file, line: line)
        guard record.holdsFirst else { return nil }
        let asked = expectation(description: "dictation asked for")
        var answer: Bool?
        record.canRecord = { [chatAllows] in
            answer = chatAllows()
            asked.fulfill()
            return false
        }
        defer { record.canRecord = { false } }
        XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime), file: file, line: line)
        await fulfillment(of: [asked], timeout: 3)
        record.endTracking(nil, with: nil)
        return answer
    }

    private func tap(file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(record.holdsFirst, "the press isn't held first", file: file, line: line)
        guard record.holdsFirst else { return }
        XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime), file: file, line: line)
        record.endTracking(nil, with: nil)
    }

    private func attachPhoto() {
        card.configuration.attachments = [
            AgentInputAttachmentPreview(id: "photo", fileURL: TestScratch.directory.appendingPathComponent("photo.jpg"), mimeType: "image/jpeg")
        ]
    }

    /// What a finger on the round button touches.
    private func touched() -> UIView? {
        chat.view.layoutIfNeeded()
        card.layoutIfNeeded()
        return card.hitTest(record.convert(CGPoint(x: record.bounds.midX, y: record.bounds.midY), to: card), with: nil)
    }

    /// An accepted send clears the composer and adds a row: neither came.
    private func assertNothingSent(_ text: String, rows: Int, file: StaticString = #filePath, line: UInt = #line) async throws {
        try await Task.sleep(for: .milliseconds(700))
        XCTAssertEqual(card.text, text, file: file, line: line)
        XCTAssertEqual(chat.plans.count, rows, "a message went", file: file, line: line)
    }

    private static let forward = MessageForward(MessagingWire.Message(id: "m1", channelId: "plans", seq: 1, authorUserId: "olga", text: "We ship on Monday.", createdAt: 5, version: "v"), isPublic: true)

    // MARK: Starting

    func testADraftOfAnIdleAgentIsHeldToDictateAndTappedToSend() async throws {
        try await open()
        write("Buy milk")
        XCTAssertTrue(touched() === record, "a hold over Send doesn't reach the microphone")
        let rows = chat.plans.count
        let allowed = await hold()
        XCTAssertEqual(allowed, true)
        try await assertNothingSent("Buy milk", rows: rows)

        tap()
        try await wait("a tap on Send didn't send") { self.card.text.isEmpty && self.chat.plans.count > rows }
    }

    func testAnIdleAgentsPhotoAloneIsHeldToDictate() async throws {
        try await open()
        attachPhoto()
        card.configuration.primaryAction = .send
        card.configuration.resumesDictation = true
        let allowed = await hold()
        XCTAssertEqual(allowed, true)
    }

    func testARunningAgentRefusesAHoldOverStopAndATapStops() async throws {
        try await open(status: "working")
        try await wait("the agent never worked") { self.card.configuration.primaryAction == .stop }
        XCTAssertTrue(touched() === record, "a hold over Stop would stop as it lifts")
        let allowed = await hold()
        XCTAssertEqual(allowed, false)
        try await Task.sleep(for: .milliseconds(300))
        var aborts = await computer.aborts
        XCTAssertEqual(aborts, 0, "a hold stopped the agent")

        tap()
        let deadline = ContinuousClock.now + .seconds(10)
        while await computer.aborts == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        aborts = await computer.aborts
        XCTAssertEqual(aborts, 1, "a tap on Stop didn't stop")
    }

    func testARunningAgentRefusesAHoldOverSendAndATapSends() async throws {
        try await open(status: "working")
        try await wait("the agent never worked") { self.card.configuration.primaryAction == .stop }
        write("Buy milk")
        XCTAssertEqual(card.configuration.primaryAction, .send)
        XCTAssertTrue(touched() === record, "a hold over Send would send as it lifts")
        var allowed = await hold()
        XCTAssertEqual(allowed, false)
        let rows = chat.plans.count
        try await assertNothingSent("Buy milk", rows: rows)

        attachPhoto()
        allowed = await hold()
        XCTAssertEqual(allowed, false, "a photo let a hold record")
        try await assertNothingSent("Buy milk", rows: rows)
        card.configuration.attachments = []

        tap()
        try await wait("a tap on Send didn't send") { self.card.text.isEmpty }
        let aborts = await computer.aborts
        XCTAssertEqual(aborts, 0)
    }

    /// The conversation is slow to be read: home already says its agent
    /// works, so nothing records, over an empty composer or a draft.
    func testARunningAgentRefusesAHoldOverAForwardsSend() async throws {
        try await open(status: "working")
        try await wait("the agent never worked") { self.card.configuration.primaryAction == .stop }
        chat.attach(Self.forward, animated: false)
        XCTAssertEqual(card.configuration.primaryAction, .send)
        XCTAssertTrue(touched() === record, "a hold over Send would send as it lifts")
        let allowed = await hold()
        XCTAssertEqual(allowed, false)
        try await assertNothingSent("", rows: chat.plans.count)
    }

    func testAnAgentHomeKnowsToWorkRefusesAPressBeforeItsConversationIsRead() async throws {
        try await open(status: "working", home: "working", holdsRead: true)
        XCTAssertFalse(record.holdsFirst, "the conversation was read already")
        record.canRecord = chatAllows
        record.dictation.audioSource = { _ in XCTFail("the press recorded") }
        record.service = { Self.transcription }
        XCTAssertFalse(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
        XCTAssertFalse(record.isRecording)
        record.canRecord = { false }

        write("Buy milk")
        let allowed = await hold()
        XCTAssertEqual(allowed, false)

        // Read, the conversation says so itself.
        write("")
        await computer.release()
        try await wait("the agent never worked") { self.card.configuration.primaryAction == .stop }
        XCTAssertFalse(chatAllows())
    }

    func testAnAgentHomeKnowsToBeIdleRecordsBeforeItsConversationIsRead() async throws {
        for muted in [false, true] {
            try await open(home: "idle", muted: muted, holdsRead: true)
            XCTAssertTrue(chatAllows(), "muted: \(muted)")
            write("Buy milk")
            let allowed = await hold()
            XCTAssertEqual(allowed, true, "muted: \(muted)")
            await computer.release()
        }
    }

    /// Its row shows no status, but home knows it.
    func testAMutedBotAtWorkRefusesAPressBeforeItsConversationIsRead() async throws {
        try await open(status: "working", home: "working", muted: true, holdsRead: true)
        XCTAssertFalse(chatAllows())
        let rows = chat.plans.count
        write("Buy\nmilk", caret: 3)
        let allowed = await hold()
        XCTAssertEqual(allowed, false)
        XCTAssertEqual(card.selectedRange, NSRange(location: 3, length: 0))
        try await assertNothingSent("Buy\nmilk", rows: rows)
        await computer.release()
        write("")
        try await wait("the agent never worked") { self.card.configuration.primaryAction == .stop }
        XCTAssertFalse(chatAllows())
    }

    /// Home has no row for it: nothing records until its conversation says
    /// it is idle, the draft untouched meanwhile.
    func testAnUnknownAgentRecordsOnlyOnceItsConversationSaysItIsIdle() async throws {
        try await open(holdsRead: true)
        XCTAssertFalse(chatAllows())
        let rows = chat.plans.count
        write("Buy\nmilk", caret: 3)
        var allowed = await hold()
        XCTAssertEqual(allowed, false)
        try await assertNothingSent("Buy\nmilk", rows: rows)

        await computer.release()
        try await wait("an idle agent's chat still refuses") { self.chatAllows() }
        XCTAssertEqual(card.text, "Buy\nmilk")
        allowed = await hold()
        XCTAssertEqual(allowed, true)
    }

    func testATapOnSendSendsWhileTheAgentIsUnknown() async throws {
        try await open(holdsRead: true)
        write("Buy milk")
        XCTAssertFalse(chatAllows())
        tap()
        try await wait("a tap on Send didn't send") { self.card.text.isEmpty }
        await computer.release()
    }

    /// New work has no agent yet, and none to wait for.
    func testNewWorkRecordsBeforeItIsMade() async throws {
        try await open()
        let session = try XCTUnwrap(self.session)
        let task = await session.store.newTask(drafts: session.drafts)
        let new = ChatViewController(session: session, agentId: task.agentId, title: "New", spaceId: nil, intro: nil, newTask: task)
        new.loadViewIfNeeded()
        XCTAssertTrue(try XCTUnwrap(new.card.recordButton).canRecord())
    }

    private func newWork(prefill: ChatPrefill? = nil) async throws -> (ChatViewController, NewTask) {
        let session = try XCTUnwrap(self.session)
        let task = await session.store.newTask(drafts: session.drafts)
        let new = NewWork.chat(session, task: task, prefill: prefill)
        chat.navigationController?.pushViewController(new, animated: false)
        new.view.layoutIfNeeded()
        return (new, task)
    }

    /// A channel's words stay on the phone, and Send there has no hold.
    func testANewTabForAChannelNeitherAsksTheServiceNorResumes() async throws {
        try await open()
        let settings = DictationSettings.shared
        let (backend, url) = (settings.backend, settings.serviceURL)
        settings.serviceURL = "https://transcribe.example.com"
        settings.backend = .service
        defer { settings.serviceURL = url; settings.backend = backend }
        let (new, _) = try await newWork()
        let record = try XCTUnwrap(new.card.recordButton), tab = try XCTUnwrap(new.newTab)
        new.card.setText("Buy milk", selection: NSRange(location: 8, length: 0))
        tab.view.start = .thread
        tab.onStart?(.thread)
        XCTAssertNotNil(record.service())
        XCTAssertTrue(record.holdsFirst)
        tab.view.start = .channel
        tab.onStart?(.channel)
        XCTAssertNil(record.service(), "a channel's words would be uploaded")
        XCTAssertFalse(record.holdsFirst)
    }

    /// A private task is a thread, though the page behind it remembers a channel.
    func testAPrivateTaskDictatesAsAThreadWhateverTheHiddenStart() async throws {
        try await open()
        let session = try XCTUnwrap(self.session)
        let task = await session.store.newTask(drafts: session.drafts)
        task.choice = NewTask.Choice(kind: .task, isPrivate: true)
        let new = NewWork.chat(session, task: task)
        chat.navigationController?.pushViewController(new, animated: false)
        new.view.layoutIfNeeded()
        let tab = try XCTUnwrap(new.newTab)
        tab.view.start = .channel
        tab.onStart?(.channel)
        new.card.setText("Buy milk", selection: NSRange(location: 8, length: 0))
        XCTAssertTrue(try XCTUnwrap(new.card.recordButton).holdsFirst)
        // Sent, it goes to the task, not to the hidden page's channel.
        new.card.delegate?.agentInputCardDidPressPrimary(new.card)
        try await wait("the private task got nothing") { new.card.text.isEmpty && !new.plans.isEmpty }
    }

    /// Said to one place, the words don't go to another picked meanwhile.
    func testWordsStayADraftWhenTheNewTabTurnsElsewhere() async throws {
        try await open()
        let (new, _) = try await newWork()
        let record = try XCTUnwrap(new.card.recordButton), tab = try XCTUnwrap(new.newTab)
        tab.view.start = .channel
        tab.onStart?(.channel)
        record.onRecording?(true)
        record.onTranscript?("", "Buy milk")
        tab.view.start = .thread
        tab.onStart?(.thread)
        record.onRecording?(false)
        record.onResult?(.send("Buy milk"))
        try await Task.sleep(for: .milliseconds(700))
        XCTAssertEqual(new.card.text, "Buy milk")
        XCTAssertTrue(new.plans.isEmpty, "the words went to an agent")
    }

    /// Home's words are kept though nothing was typed: their recording is gone.
    func testWordsSaidOnHomeAreKeptAsTheDraft() async throws {
        try await open()
        let (new, task) = try await newWork(prefill: ChatPrefill(prefix: "Buy milk", isSaid: true))
        try await wait("the words never came") { new.card.text == "Buy milk" }
        let session = try XCTUnwrap(self.session)
        let deadline = ContinuousClock.now + .seconds(10)
        while await session.drafts.draft(task.agentId)?.text != "Buy milk", ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(50)) }
        let kept = await session.drafts.draft(task.agentId)?.text
        XCTAssertEqual(kept, "Buy milk")
        // Left, and Compose again: the same work, the words in it.
        chat.navigationController?.popViewController(animated: false)
        let (again, same) = try await newWork()
        XCTAssertEqual(same.agentId, task.agentId)
        try await wait("the words were lost") { again.card.text == "Buy milk" }
    }

    /// Read, the conversation is what counts, not what home had last heard.
    func testAReadConversationOutranksHomesStatus() async throws {
        try await open(status: "idle", home: "working")
        try await wait("an idle agent's chat still refuses") { self.chatAllows() }
    }

    // MARK: Going on

    func testDictationsGoOnInOneDraftAtTheCaret() async throws {
        try await open()
        let rows = chat.plans.count
        dictate([("", "Buy"), ("", "Buy milk")], then: .draft("Buy milk"))
        XCTAssertEqual(card.text, "Buy milk")

        // A new line by hand, then on.
        moveCaret(to: 8)
        type("\n")
        dictate([("", "and"), ("and eggs", "")], then: .draft("and eggs"))
        XCTAssertEqual(card.text, "Buy milk\nand eggs", "the line break wasn't kept")

        // The caret put back into the first line: the words go there, each
        // reading replacing the last, and what follows stays.
        moveCaret(to: 3)
        record.onRecording?(true)
        record.onTranscript?("", "flash")
        XCTAssertEqual(card.text, "Buy flash milk\nand eggs")
        record.onTranscript?("fresh", "oat")
        XCTAssertEqual(card.text, "Buy fresh oat milk\nand eggs")
        record.onRecording?(false)
        record.onResult?(.draft("fresh oat"))
        XCTAssertEqual(card.text, "Buy fresh oat milk\nand eggs")
        XCTAssertEqual(card.selectedRange, NSRange(location: 13, length: 0), "the caret isn't after the words")
        try await assertNothingSent("Buy fresh oat milk\nand eggs", rows: rows)
    }

    func testLettingGoOverADraftKeepsItADraft() async throws {
        try await open()
        let rows = chat.plans.count
        write("Buy milk")
        dictate([("", "and eggs")], then: .send("and eggs"))
        try await assertNothingSent("Buy milk and eggs", rows: rows)
    }

    func testLettingGoInAnEmptyComposerStillSends() async throws {
        try await open()
        let rows = chat.plans.count
        dictate([("", "Buy milk")], then: .send("Buy milk"))
        try await wait("the words didn't go") { self.card.text.isEmpty && self.chat.plans.count > rows }
    }

    func testAttachmentsStayWithTheDraft() async throws {
        try await open()
        let rows = chat.plans.count
        write("Look at this")
        attachPhoto()
        dictate([("", "please")], then: .send("please"))
        XCTAssertEqual(card.configuration.attachments.map(\.id), ["photo"])
        try await assertNothingSent("Look at this please", rows: rows)
        XCTAssertEqual(card.configuration.attachments.map(\.id), ["photo"])
    }

    /// A forward that comes under a recording was never said to go.
    func testAForwardAttachedMeanwhileKeepsTheWordsADraft() async throws {
        try await open()
        let rows = chat.plans.count
        record.onRecording?(true)
        record.onTranscript?("", "Have a look")
        chat.attach(Self.forward, animated: false)
        record.onRecording?(false)
        record.onResult?(.send("Have a look"))
        try await assertNothingSent("Have a look", rows: rows)
    }

    /// A private task shared from elsewhere under a recording: its words
    /// were said for its owner alone.
    func testAPrivateTaskSharedMeanwhileKeepsTheWordsADraft() async throws {
        try await open(home: "idle")
        let session = try XCTUnwrap(self.session)
        func share(_ shared: Bool) {
            var home = session.home
            // The task's own row, after a Surface's kept for it.
            var task = Row(id: "task:t", nodeId: "task:t", kind: .space, label: "Resume", agentId: "resume-test", targetKind: "task")
            task.isPrivate = !shared
            home.allRows = home.allRows.filter { $0.targetKind == "surface" } + [task]
            home.rows = home.allRows
            session.receive(home: home)
        }
        let rows = chat.plans.count
        share(false)
        record.onRecording?(true)
        record.onRecording?(false)
        record.onTranscribing?(true)
        share(true)
        record.onTranscribing?(false)
        record.onResult?(.send("For me alone"))
        try await assertNothingSent("For me alone", rows: rows)
    }

    func testALoneLineBreakIsADraftToo() async throws {
        try await open()
        let rows = chat.plans.count
        write("\n")
        XCTAssertEqual(card.configuration.primaryAction, .record)
        XCTAssertTrue(record.continuesDraft(), "the locked button would say Send")
        dictate([("", "Buy milk")], then: .send("Buy milk"))
        try await assertNothingSent("\nBuy milk", rows: rows)
    }

    func testABeginTwiceKeepsTheFirstPlace() async throws {
        try await open()
        let rows = chat.plans.count
        write("Buy milk")
        record.onRecording?(true)
        record.onTranscript?("", "and")
        record.onRecording?(true)
        record.onTranscript?("", "and eggs")
        record.onRecording?(false)
        record.onResult?(.send("and eggs"))
        try await assertNothingSent("Buy milk and eggs", rows: rows)
    }

    // MARK: Edited under the phone's words

    func testAnEditBesideTheWordsStaysAndNothingGoes() async throws {
        try await open()
        let rows = chat.plans.count
        record.onRecording?(true)
        record.onTranscript?("", "Buy milk")
        type("!")
        record.onRecording?(false)
        record.onResult?(.send("Buy oat milk"))
        try await assertNothingSent("Buy oat milk!", rows: rows)
    }

    func testACommaTypedAtTheWordsStaysThroughRevisionsAndACancel() async throws {
        try await open()
        let rows = chat.plans.count
        write("Buy milk", caret: 4)
        record.onRecording?(true)
        record.onTranscript?("", "fresh")
        XCTAssertEqual(card.selectedRange, NSRange(location: 9, length: 0))
        type(",")
        XCTAssertEqual(card.text, "Buy fresh, milk")
        record.onTranscript?("", "fresh oat")
        XCTAssertEqual(card.text, "Buy fresh oat, milk")
        XCTAssertEqual(card.selectedRange, NSRange(location: 14, length: 0), "the caret left the comma")
        record.onRecording?(false)
        record.onTranscript?("", "")
        record.onDiscard?()
        try await assertNothingSent("Buy, milk", rows: rows)
    }

    func testWordsSettleUndimmedAfterTheTextBeforeThemIsDeleted() async throws {
        try await open()
        let rows = chat.plans.count
        write("Buy")
        record.onRecording?(true)
        record.onTranscript?("", "fresh")
        XCTAssertEqual(card.text, "Buy fresh")
        card.textView.selectedRange = NSRange(location: 0, length: 4)
        card.textView.deleteBackward()
        XCTAssertEqual(card.text, "fresh")
        record.onRecording?(false)
        record.onResult?(.draft("fresh"))
        XCTAssertEqual(card.text, "fresh")
        for index in 0..<5 { XCTAssertEqual(alpha(at: index), 1, accuracy: 0.01, "still dimmed at \(index)") }
        try await assertNothingSent("fresh", rows: rows)
    }

    func testAnEditIntoTheWordsIsNeverWrittenOver() async throws {
        try await open()
        let rows = chat.plans.count
        record.onRecording?(true)
        record.onTranscript?("", "Buy flash milk")
        write("Buy fresh milk", caret: 9)
        record.onTranscript?("Buy flash milk", "and")
        XCTAssertEqual(card.text, "Buy fresh milk", "an update wrote over the edit")
        XCTAssertEqual(card.selectedRange, NSRange(location: 9, length: 0))
        record.onRecording?(false)
        record.onResult?(.send("Buy flash milk and eggs"))
        try await assertNothingSent("Buy fresh milk", rows: rows)

        // The edit seen only at the result, then only at the discard.
        write("")
        record.onRecording?(true)
        record.onTranscript?("", "Buy flash milk")
        write("Buy fresh milk")
        record.onRecording?(false)
        record.onResult?(.send("Buy flash milk"))
        try await assertNothingSent("Buy fresh milk", rows: rows)

        write("")
        record.onRecording?(true)
        record.onTranscript?("", "Buy flash milk")
        write("Buy fresh milk")
        record.onRecording?(false)
        record.onTranscript?("", "")
        record.onDiscard?()
        try await assertNothingSent("Buy fresh milk", rows: rows)

        // The next recording goes on as ever.
        dictate([("", "and eggs")], then: .draft("and eggs"))
        try await assertNothingSent("Buy fresh milk and eggs", rows: rows)
    }

    /// "cargo" over the selected "car" is no "go" typed after it: a cancel
    /// takes nothing of it away.
    func testWordsReplacedByLongerOnesStayThroughACancel() async throws {
        try await open()
        let rows = chat.plans.count
        write("Send details", caret: 5)
        record.onRecording?(true)
        record.onTranscript?("", "car")
        XCTAssertEqual(card.text, "Send car details")
        card.textView.selectedRange = NSRange(location: 5, length: 3)
        type("cargo")
        XCTAssertEqual(card.text, "Send cargo details")
        record.onTranscript?("", "card")
        XCTAssertEqual(card.text, "Send cargo details")
        record.onRecording?(false)
        record.onTranscript?("", "")
        record.onDiscard?()
        try await assertNothingSent("Send cargo details", rows: rows)
    }

    func testASpaceDeletedAfterTheWordsStaysGone() async throws {
        try await open()
        let rows = chat.plans.count
        write("Check mail", caret: 6)
        record.onRecording?(true)
        record.onTranscript?("", "voice")
        XCTAssertEqual(card.text, "Check voice mail")
        moveCaret(to: 12)
        card.textView.deleteBackward()
        XCTAssertEqual(card.text, "Check voicemail")
        record.onRecording?(false)
        record.onResult?(.draft("voice"))
        try await assertNothingSent("Check voicemail", rows: rows)
    }

    /// A space typed at the words takes the generated one's place, the
    /// caret still after it: backspace takes the space, not a letter.
    func testASpaceTypedAfterTheWordsIsDeletedByBackspace() async throws {
        try await open()
        let rows = chat.plans.count
        write("Check mail", caret: 6)
        record.onRecording?(true)
        record.onTranscript?("", "voice")
        type(" ")
        XCTAssertEqual(card.text, "Check voice  mail")
        record.onTranscript?("", "voice")
        XCTAssertEqual(card.text, "Check voice mail")
        XCTAssertEqual(card.selectedRange, NSRange(location: 12, length: 0))
        card.textView.deleteBackward()
        XCTAssertEqual(card.text, "Check voicemail")
        record.onTranscript?("", "the voice")
        XCTAssertEqual(card.text, "Check the voicemail")
        record.onRecording?(false)
        record.onResult?(.draft("voice"))
        try await assertNothingSent("Check voicemail", rows: rows)
    }

    /// A caret further on stays with its letters, also where a space goes.
    func testACaretInTheTextAfterTheWordsMovesWithIt() async throws {
        try await open()
        write("Check mail", caret: 6)
        record.onRecording?(true)
        record.onTranscript?("", "voice")
        type(" ")
        moveCaret(to: 15)
        record.onTranscript?("", "the voice")
        XCTAssertEqual(card.text, "Check the voice mail")
        XCTAssertEqual(card.selectedRange, NSRange(location: 18, length: 0))
        record.onRecording?(false)
        record.onDiscard?()
    }

    // MARK: Ending otherwise

    func testACancelGivesTheDraftBackAsItWasAndTheNextGoesOn() async throws {
        try await open()
        let rows = chat.plans.count
        let draft = "  First\n\n  last "
        write(draft)
        card.textView.selectedRange = NSRange(location: 7, length: 1)
        record.onRecording?(true)
        record.onTranscript?("Never", "mind")
        record.onRecording?(false)
        record.onTranscript?("", "")
        record.onDiscard?()
        XCTAssertEqual(card.text, draft)
        XCTAssertEqual(card.selectedRange, NSRange(location: 7, length: 1), "the selection went")

        moveCaret(to: 8)
        dictate([("", "second")], then: .draft("second"))
        try await assertNothingSent("  First\nsecond\n  last ", rows: rows)
    }

    func testLateAndRepeatedCallbacksChangeNothing() async throws {
        try await open()
        let rows = chat.plans.count
        write("Buy milk")
        dictate([("", "and eggs")], then: .draft("and eggs"))
        record.onTranscript?("late", "words")
        record.onResult?(.send("and eggs"))
        record.onResult?(.draft("and eggs"))
        record.onDiscard?()
        try await assertNothingSent("Buy milk and eggs", rows: rows)
    }

    // MARK: A service's words

    /// They come after a wait in which the text can be edited: what is
    /// typed stays, and the words follow it at the caret.
    func testAServicesWordsLandAtTheCaretBesideWhatWasTyped() async throws {
        try await open()
        let rows = chat.plans.count
        write("Start end", caret: 5)
        let service = try await recordForService(sendsRightAway: true)
        XCTAssertEqual(card.text, "Start end", "a service's recording wrote into the draft")
        type(" typed")
        XCTAssertEqual(card.text, "Start typed end")
        try await service.say("words")
        try await answered()
        XCTAssertEqual(card.selectedRange, NSRange(location: 17, length: 0))
        try await assertNothingSent("Start typed words end", rows: rows)
    }

    func testAServicesWordsKeepTheirPlaceThroughSeveralEdits() async throws {
        try await open()
        let rows = chat.plans.count
        write("Buy milk", caret: 4)
        let service = try await recordForService(sendsRightAway: true)
        moveCaret(to: 0)
        type("Please ")
        moveCaret(to: (card.text as NSString).length)
        type(" today")
        XCTAssertEqual(card.text, "Please Buy milk today")
        try await service.say("fresh")
        try await answered()
        XCTAssertEqual(card.selectedRange, NSRange(location: 27, length: 0), "the caret left what was typed")
        try await assertNothingSent("Please Buy fresh milk today", rows: rows)
    }

    /// The words, none of which are in it, go at the other text's caret,
    /// and keep that place through what is typed next.
    func testAServicesWordsGoIntoATextThatReplacedTheDraft() async throws {
        try await open()
        let rows = chat.plans.count
        write("Start end", caret: 5)
        let service = try await recordForService(sendsRightAway: true)
        write("Else")
        moveCaret(to: 0)
        type("Now ")
        try await service.say("words")
        try await answered()
        try await assertNothingSent("Now Else words", rows: rows)
    }

    func testATapWhileAServiceWorksStopsItAndKeepsWhatWasTyped() async throws {
        try await open()
        let rows = chat.plans.count
        write("Start end", caret: 5)
        let service = try await recordForService()
        type(" typed")
        XCTAssertTrue(HostedFinger.available, "this system lets no test make touches")
        let window = try XCTUnwrap(record.window)
        // The fake receives the upload while the recording overlay is still
        // dismissing. Tap the spinner only once it owns the touch.
        let button = try XCTUnwrap(record)
        func center() -> CGPoint {
            button.convert(CGPoint(x: button.bounds.midX, y: button.bounds.midY), to: window)
        }
        try await wait("the spinner never became tappable") {
            window.layoutIfNeeded()
            return window.hitTest(center(), with: nil) === button
        }
        try await HostedFinger.tap(at: center(), in: window)
        try await answered()
        let deadline = ContinuousClock.now + .seconds(10)
        while await service.cancelled == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let cancelled = await service.cancelled
        XCTAssertEqual(cancelled, 1, "the upload went on")
        try await service.say("late")
        try await assertNothingSent("Start typed end", rows: rows)
    }

    func testAServicesFailureLeavesTheDraftAsItIsNow() async throws {
        try await open()
        let rows = chat.plans.count
        write("Buy milk", caret: 4)
        let service = try await recordForService(sendsRightAway: true)
        moveCaret(to: 0)
        type("Please ")
        await service.fail()
        let root = try XCTUnwrap(record.window?.rootViewController)
        try await wait("the failure was never said") {
            (root.presentedViewController as? UIAlertController).map { !$0.isBeingPresented } ?? false
        }
        XCTAssertEqual(card.text, "Please Buy milk")
        // The question goes with the chat, as Discard.
        record.hostWillDisappear()
        try await answered()
        try await assertNothingSent("Please Buy milk", rows: rows)
    }

    func testSendRightAwaySendsAServicesWordsOnlyFromAnUntouchedComposer() async throws {
        try await open()
        let rows = chat.plans.count
        var service = try await recordForService(sendsRightAway: true)
        type("Note:")
        try await service.say("Buy milk")
        try await answered()
        try await assertNothingSent("Note: Buy milk", rows: rows)

        write("")
        service = try await recordForService(sendsRightAway: true)
        try await service.say("Buy milk")
        try await wait("the words didn't go") { self.card.text.isEmpty && self.chat.plans.count > rows }
    }

    /// Typed and deleted again, there is nothing extra to send.
    func testSendRightAwaySendsAServicesWordsAfterAnUndoneEdit() async throws {
        try await open()
        let rows = chat.plans.count
        let service = try await recordForService(sendsRightAway: true)
        type("N")
        card.textView.deleteBackward()
        XCTAssertEqual(card.text, "")
        try await service.say("Buy milk")
        try await wait("the words didn't go") { self.card.text.isEmpty && self.chat.plans.count > rows }
    }
}
#endif
