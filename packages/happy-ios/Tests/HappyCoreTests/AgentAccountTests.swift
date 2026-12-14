import XCTest
import HappyStore
import HappyWire
@testable import HappyCore

/// The harness logins a computer lists (`happy account`, machine metadata
/// `agentAccounts`): offered beside the model when there is a choice, sent
/// with the start, and carried by a fork, a resume and "new session like
/// this one".
final class AgentAccountTests: XCTestCase {
    private static let accounts: JSONValue = .object([
        "claude": .array([
            .object(["id": .string("default"), "label": .string("Personal")]),
            .object(["id": .string("work"), "label": .string("Work")]),
        ]),
        "codex": .array([
            .object(["id": .string("default"), "label": .string("Default")]),
        ]),
    ])

    private func machine(_ id: String = "m1", accounts: JSONValue? = AgentAccountTests.accounts) -> MachineRecord {
        var values: [String: JSONValue] = ["displayName": .string("MacBook"), "homeDir": .string("/Users/steve")]
        if let accounts { values["agentAccounts"] = accounts }
        return MachineRecord(
            id: id, seq: 0, createdAt: 1, updatedAt: 1, active: true, activeAt: 1,
            metadataVersion: 1, metadataCipher: "c", metadata: .object(values),
            daemonStateVersion: 0, daemonStateCipher: nil, daemonState: nil, dataKeyCipher: "k", decryptable: true
        )
    }

    private func record(_ metadata: [String: JSONValue]) -> SessionRecord {
        SessionRecord(
            id: "s1", seq: 0, createdAt: 1, updatedAt: 1, active: true, activeAt: 1,
            projectId: nil, metadataVersion: 1, metadataCipher: "c", metadata: .object(metadata),
            agentStateVersion: 0, agentStateCipher: nil, agentState: nil,
            dataKeyCipher: "k", decryptable: true
        )
    }

    private func choices(_ draft: NewSessionDraft, machines: [MachineRecord]? = nil) -> NewSessionChoices {
        NewSessionChoices(.init(draft: draft, machines: machines ?? [machine()], sessions: []))
    }

    private func draft(agent: NewSessionDraft.Agent = .claude, account: String? = nil) -> NewSessionDraft {
        NewSessionDraft(selectedMachineId: "m1", selectedPath: "/Users/steve/happy", agentType: agent, pickedAgentType: agent, agentAccount: account)
    }

    private static let titles = ComposerChipSet.Titles(
        permission: "Permission", codexPermission: "Codex permission", geminiPermission: "Gemini permission",
        model: "Model", effort: "Effort", account: "Account"
    )

    private func launch(_ draft: NewSessionDraft) throws -> NewSessionLaunch {
        try NewSessionLaunch.resolve(
            draft: draft, pickedAgent: draft.pickedAgentType, machines: [machine()], sessions: [],
            agentDefaultOverrides: [:], prompt: "hi", attachments: []
        ).get()
    }

    // MARK: The picker

    func testTheComputersLoginsAreOfferedWithItsOwnFirst() {
        let picked = choices(draft())
        XCTAssertEqual(picked.accountOptions.map(\.key), ["default", "work"])
        XCTAssertEqual(picked.accountOptions.map(\.name), ["Personal", "Work"])
        XCTAssertEqual(picked.currentAccount?.key, "default", "nothing picked is the computer's own")
        XCTAssertEqual(choices(draft(account: "work")).currentAccount?.name, "Work")
        XCTAssertEqual(choices(draft(account: "gone")).currentAccount?.key, "default", "a login the computer dropped")
    }

    func testOneLoginOrNoneOffersNoPicker() {
        XCTAssertTrue(choices(draft(agent: .codex)).accountOptions.isEmpty, "codex lists only its own")
        XCTAssertTrue(choices(draft(), machines: [machine(accounts: nil)]).accountOptions.isEmpty, "an older Happy CLI")
        XCTAssertNil(choices(draft(), machines: [machine(accounts: nil)]).currentAccount)
    }

    func testTheChipSitsBesideTheModelAndOpensTheLogins() {
        let chips = ComposerChipSet(choices: choices(draft(account: "work")), titles: Self.titles)
        XCTAssertEqual(chips.account?.label, "Work")
        XCTAssertEqual(chips.account?.accessibilityLabel, "Account")
        XCTAssertEqual(chips.account?.sections?.first?.options.map(\.key), ["default", "work"])
        XCTAssertEqual(chips.account?.selectedKey, "work")
        XCTAssertEqual(chips.settings.first { $0.kind == .account }?.options.map(\.label), ["Personal", "Work"])
        XCTAssertNil(ComposerChipSet(choices: choices(draft(agent: .codex)), titles: Self.titles).account)
    }

    func testTheNewSessionScreenListsTheLoginsInItsSettings() {
        let draft = draft(account: "work")
        let snapshot = LegacyHomeSnapshot(machines: MachinesSnapshot(synced: true, machines: [machine()]), sessions: [])
        let choices = NewSessionChoices(.init(draft: draft, createsBot: false, snapshot: snapshot))
        let model = NewSessionScreenModel(choices: choices, draft: draft, snapshot: snapshot, gitWorktrees: [], isStarting: false, now: 1)
        let setting = model.settings.first { $0.kind == .account }
        XCTAssertEqual(setting?.value, "Work")
        XCTAssertEqual(setting?.items.map(\.key), ["default", "work"])
    }

    private func chips(_ session: SessionRecord, accounts: [NewSessionChoices.Option] = []) -> ComposerChipSet {
        ComposerChipSet(modes: ComposerModes(metadata: session.metadata, picks: ComposerPicks(), agentDefaultOverrides: [:]), record: session, titles: Self.titles, accounts: accounts)
    }

    private var logins: [NewSessionChoices.Option] {
        NewSessionChoices.accountOptions(machine(), agent: .claude)
    }

    func testASessionOnALoginTheComputerNoLongerListsShowsItLocked() {
        let session = record(["flavor": .string("claude"), "agentAccountId": .string("work"), "agentAccountLabel": .string("Work")])
        XCTAssertEqual(chips(session).account?.label, "Work")
        XCTAssertNil(chips(session).account?.sections)
        XCTAssertNil(chips(record(["flavor": .string("claude")])).account)
    }

    func testAWaitingSessionCanMoveToAnotherLogin() {
        let session = record(["flavor": .string("claude"), "machineId": .string("m1"), "startedBy": .string("daemon")])
        let chip = chips(session, accounts: logins).account
        XCTAssertEqual(chip?.label, "Personal")
        XCTAssertEqual(chip?.selectedKey, "default")
        XCTAssertEqual(chip?.sections?.first?.options.map(\.key), ["default", "work"])
        XCTAssertEqual(chips(session, accounts: logins).settings.first { $0.kind == .account }?.options.count, 2)
    }

    func testAWorkingOrTerminalSessionShowsItsLoginLocked() {
        var thinking = record(["flavor": .string("claude"), "agentAccountId": .string("work")])
        thinking.thinking = true
        XCTAssertEqual(chips(thinking, accounts: logins).account?.label, "Work")
        XCTAssertNil(chips(thinking, accounts: logins).account?.sections)
        let terminal = record(["flavor": .string("claude"), "startedBy": .string("terminal")])
        XCTAssertNil(chips(terminal, accounts: logins).account?.sections)
        var stopped = record(["flavor": .string("claude")])
        stopped.active = false
        XCTAssertNotNil(chips(stopped, accounts: logins).account?.sections, "a stopped session resumes under the pick")
    }

    func testTheChatKnowsItsComputersLoginsForItsHarness() {
        let claude = record(["flavor": .string("claude"), "machineId": .string("m1")])
        XCTAssertEqual(ChatSessionState.agentAccounts(claude, machines: [machine()]).map(\.key), ["default", "work"])
        let codex = record(["flavor": .string("codex"), "machineId": .string("m1")])
        XCTAssertTrue(ChatSessionState.agentAccounts(codex, machines: [machine()]).isEmpty)
        let elsewhere = record(["flavor": .string("claude"), "machineId": .string("m9")])
        XCTAssertTrue(ChatSessionState.agentAccounts(elsewhere, machines: [machine()]).isEmpty)
    }


    // MARK: The start

    func testTheStartAsksForThePickedLogin() throws {
        let work = try launch(draft(account: "work"))
        XCTAssertEqual(work.agentAccount, "work")
        XCTAssertNil(try launch(draft(account: "default")).agentAccount, "the computer's own goes unsaid")
        XCTAssertNil(try launch(draft(account: "gone")).agentAccount, "one the computer no longer lists")
        XCTAssertNotEqual(work.signature, try launch(draft()).signature, "another login is another request")
        XCTAssertEqual(try launch(draft()).signature.key, try launch(draft(account: "default")).signature.key)
    }

    func testTheSpawnCarriesTheLoginToHappyCLI() throws {
        var options = SpawnSessionOptions(machineId: "m1", directory: "/Users/steve/happy", agent: "claude")
        XCTAssertNil(try MachineActions.spawnPayload(options)["agentAccount"])
        options.agentAccount = "work"
        XCTAssertEqual(try MachineActions.spawnPayload(options)["agentAccount"], .string("work"))
    }

    func testTheDraftKeepsTheLogin() {
        let saved = NewSessionDraft(json: draft(account: "work").json, now: 0)
        XCTAssertEqual(saved?.agentAccount, "work")
        XCTAssertNil(NewSessionDraft(json: "{\"agentType\":\"claude\"}", now: 0)?.agentAccount)
    }

    // MARK: Fork, resume, like this one

    func testAForkReadsAndRunsUnderTheSourcesLogin() {
        let session = record([
            "machineId": .string("m1"), "path": .string("/Users/steve/happy"), "flavor": .string("claude"),
            "claudeSessionId": .string("c1"), "agentAccountId": .string("work"),
        ])
        guard case .claude(_, let options) = SessionDetails.forkSource(session) else { return XCTFail("no fork source") }
        XCTAssertEqual(options.agentAccount, "work")
        XCTAssertEqual(MachineActions.claudePayload(options)["agentAccount"], .string("work"))
        let codex = CodexForkThreadOptions(machineId: "m1", directory: "/x", codexThreadId: "t1")
        XCTAssertNil(MachineActions.codexPayload(codex)["agentAccount"])
    }

    func testResumeRunsUnderTheSameLogin() {
        let metadata: JSONValue = .object([
            "flavor": .string("claude"), "claudeSessionId": .string("c1"), "agentAccountId": .string("work"),
        ])
        XCTAssertEqual(SessionDetails.resumeCommand(metadata), "happy claude --resume c1 --account work")
        XCTAssertEqual(SessionDetails.resumeCommand(.object(["flavor": .string("claude"), "claudeSessionId": .string("c1")])), "happy claude --resume c1")
    }

    func testANewSessionLikeThisOneKeepsItsLogin() {
        let session = record(["machineId": .string("m1"), "path": .string("/Users/steve/happy"), "flavor": .string("claude"), "agentAccountId": .string("work")])
        XCTAssertEqual(NewSessionDraft.like(session, picks: ComposerPicks()).draft.agentAccount, "work")
    }
}
