@testable import HappyCore
import XCTest

final class ChatPrefillTests: XCTestCase {
    /// The two asks Settings opens the Chief of Staff with, to the
    /// character: the trailing space is part of each, so what the person
    /// types reads on from the ask.
    func testTheAsksAreExactlyWhatSettingsPromised() {
        XCTAssertEqual(ChatPrefill.agentName.prefix, "Change your name to ")
        XCTAssertEqual(ChatPrefill.agentAvatar.prefix, "Change your avatar to ")
    }

    /// A bot's asks, as desktop and Android type them: the bot linked by its
    /// conversation, its name on one line without brackets.
    func testABotsAsksLinkTheBot() {
        XCTAssertEqual(ChatPrefill.botPicture(agentId: "a1", name: "Scout").prefix, "Change the picture of the bot [Scout](happy://agents/a1) to ")
        XCTAssertEqual(ChatPrefill.botRename(agentId: "a1", name: " [Night]\nOwl\u{2028} ").prefix, "Rename the bot [Night Owl](happy://agents/a1) to ")
    }

    /// Nothing typed yet: the ask alone, the caret at its end.
    func testAnEmptyDraftOpensOnTheAsk() {
        let shown = ChatPrefill.agentName.applied(to: "")
        XCTAssertEqual(shown.text, "Change your name to ")
        XCTAssertEqual(shown.caret, 20)
        XCTAssertEqual(shown.caret, (shown.text as NSString).length, "the caret is after the ask")
    }

    /// A draft the person left is kept, two lines under the ask, and the
    /// caret is still on the ask's line.
    func testADraftIsKeptTwoLinesUnder() {
        let shown = ChatPrefill.agentAvatar.applied(to: "ask about the invoice")
        XCTAssertEqual(shown.text, "Change your avatar to \n\nask about the invoice")
        XCTAssertEqual(shown.caret, 22)
        XCTAssertTrue(shown.text.hasSuffix("ask about the invoice"), "the draft is not dropped")
    }

    /// Coming back to a conversation that already opens with the ask does
    /// not stack it up: the text is left exactly as it was, caret on the ask.
    func testTheSameAskIsNotAddedTwice() {
        let ask = ChatPrefill.agentName
        let once = ask.applied(to: "").text
        let twice = ask.applied(to: once)
        XCTAssertEqual(twice.text, once)
        XCTAssertEqual(twice.caret, 20)
        let withDraft = ask.applied(to: "Change your name to Steve's laptop")
        XCTAssertEqual(withDraft.text, "Change your name to Steve's laptop")
        XCTAssertEqual(withDraft.caret, 20, "the caret is on the ask, before what was typed")
    }

    /// The other ask is a different ask: it goes in above a draft that
    /// opens with the first one.
    func testADifferentAskGoesAboveTheDraft() {
        let draft = ChatPrefill.agentName.applied(to: "").text
        let shown = ChatPrefill.agentAvatar.applied(to: draft)
        XCTAssertEqual(shown.text, "Change your avatar to \n\n" + draft)
    }

    /// The caret is counted as the text view counts, in UTF-16: an ask
    /// with characters outside the basic plane still lands after it.
    func testTheCaretIsCountedInUTF16() {
        let ask = ChatPrefill(prefix: "Pick an emoji 🎈 ")
        let shown = ask.applied(to: "hello")
        XCTAssertEqual(shown.caret, (ask.prefix as NSString).length)
        XCTAssertEqual((shown.text as NSString).substring(to: shown.caret), ask.prefix)
    }

    /// The Chief of Staff's conversation is the active bot with Happy's
    /// own system key; another bot, or one stopped, is not it.
    func testTheChiefOfStaffsConversationIsFound() {
        func bot(_ id: String, key: String?, status: String?, agent: String?) -> AgentWire.Bot {
            AgentWire.Bot(id: id, name: id, systemKey: key, status: status, avatar: nil, version: nil,
                          agent: agent.map { AgentWire.Agent(id: $0, workspaceId: "w", status: "idle") })
        }
        XCTAssertNil(Places().chiefOfStaffAgentId, "no bots read yet")
        XCTAssertEqual(Places(bots: [
            bot("other", key: nil, status: "active", agent: "other-agent"),
            bot("happy", key: "chief_of_staff", status: "active", agent: "bot-agent"),
        ]).chiefOfStaffAgentId, "bot-agent")
        XCTAssertEqual(Places(bots: [bot("happy", key: "chief_of_staff", status: nil, agent: "bot-agent")]).chiefOfStaffAgentId,
                       "bot-agent", "a status the account has not been told is taken as active")
        XCTAssertNil(Places(bots: [bot("happy", key: "chief_of_staff", status: "stopped", agent: "bot-agent")]).chiefOfStaffAgentId)
        XCTAssertNil(Places(bots: [bot("happy", key: "chief_of_staff", status: "active", agent: nil)]).chiefOfStaffAgentId,
                     "a bot with no conversation has nothing to type into")
        XCTAssertNil(Places(bots: [bot("other", key: "scheduler", status: "active", agent: "other-agent")]).chiefOfStaffAgentId)
    }

    /// Send to…'s link goes after the draft, never in place of it: a
    /// space after one line, a line under several, nothing after a space
    /// or a line already; the caret at the end, and once only.
    func testASharedLinkIsAddedAtTheEndOfTheDraft() {
        let link = ChatPrefill.sharedLink(title: "Fix [login]\ncrash", link: "https://acme.happybases.com/agents/a1")
        XCTAssertEqual(link.prefix, "[Fix login crash](https://acme.happybases.com/agents/a1)")
        XCTAssertEqual(link.applied(to: "").text, link.prefix)
        XCTAssertEqual(link.applied(to: "Look at").text, "Look at " + link.prefix)
        XCTAssertEqual(link.applied(to: "Look at ").text, "Look at " + link.prefix)
        XCTAssertEqual(link.applied(to: "One\nTwo").text, "One\nTwo\n" + link.prefix)
        XCTAssertEqual(link.applied(to: "One\n").text, "One\n" + link.prefix)
        let shown = link.applied(to: "Pick 🎈")
        XCTAssertEqual(shown.caret, (shown.text as NSString).length)
        XCTAssertEqual(link.applied(to: shown.text).text, shown.text, "the same link twice is not added twice")
        XCTAssertEqual(ChatPrefill.sharedLink(title: " ", link: "happy://settings/members").prefix, "happy://settings/members")
    }

    /// A channel's kept draft takes the link the same way, its reply and
    /// mentions kept.
    func testAChannelsDraftTakesTheLinkAtItsEnd() async {
        let drafts = Drafts(offline: nil)
        await drafts.keepChannel("c1", text: "See", mentions: ["@Ann": "u1"], at: 10)
        await drafts.append(.sharedLink(title: "Plan", link: "https://x.happybases.com/spaces/s1"), toChannel: "c1", at: 5)
        let draft = await drafts.channel("c1")
        XCTAssertEqual(draft?.text, "See [Plan](https://x.happybases.com/spaces/s1)")
        XCTAssertEqual(draft?.mentions, ["@Ann": "u1"])
        XCTAssertEqual(draft?.updatedAt, 11)
        await drafts.append(.sharedLink(title: "Plan", link: "https://x.happybases.com/spaces/s1"), toChannel: "c2", at: 20)
        let fresh = await drafts.channel("c2")
        XCTAssertEqual(fresh?.text, "[Plan](https://x.happybases.com/spaces/s1)")
    }
}
