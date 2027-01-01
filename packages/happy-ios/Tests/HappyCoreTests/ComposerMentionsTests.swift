import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// The composer's chips (`ComposerMentions.swift`): which links are one,
/// that what they stand for comes back exactly, and that each is one piece.
final class ComposerMentionsTests: XCTestCase {
    private static let instance = "abcdefghijklmnopqrstuvwx"
    private static let space = "launchdashboardspace0001"
    private let home = Mentions.Home(instanceId: instance, server: "acme")
    private var web: String { "https://acme.\(HappyCloud.web)" }

    private func shown(_ composed: (text: String, links: [String: String])) -> [String] {
        Mentions.chips(in: composed.text as NSString, links: composed.links).map {
            $0.key.trimmingCharacters(in: CharacterSet(charactersIn: "\u{202F}\u{2060}"))
        }
    }

    private func assertRoundTrips(_ markdown: String, _ chips: [String], file: StaticString = #filePath, line: UInt = #line) {
        let composed = Mentions.compose(markdown, home: home)
        XCTAssertEqual(shown(composed), chips, file: file, line: line)
        XCTAssertEqual(Mentions.markdown(composed.text, links: composed.links), markdown, file: file, line: line)
    }

    func testEveryKindShareOffersIsAChipInEachOfItsForms() throws {
        let paths = ["agents/a1", "surfaces/v1", "vaults/v1", "channels/c1", "users/u1", "artifacts/r1", "artifacts/r1?version=2", "quests/q1", "folders/f1", "projects/p1",
                     "spaces/\(Self.space)", "surfaces/v1/files/docs/My%20plan.md", "agents/a1/files/Foo.swift", "agents/a1/messages/m1", "channels/c1/messages/m1",
                     "settings/members"]
        for path in paths {
            let mark = path == "channels/c1" ? "#" : "@"
            assertRoundTrips("see [Plan](happy://\(path)) now", [mark + "Plan"])
            assertRoundTrips("see [Plan](\(web)/\(path)) now", [mark + "Plan"])
            if let share = HappyShareLink.format("happy://\(Self.instance)/\(path)") {
                assertRoundTrips("see [Plan](\(share)) now", [mark + "Plan"])
            }
        }
        let task = try XCTUnwrap(HappyShareLink.format("happy://\(Self.instance)/agents/a1", as: .bot))
        assertRoundTrips("[Scout](\(task))", ["@Scout"])
        // A channel is shared by its older link, its title "#name".
        assertRoundTrips("[#general](\(web)/surfaces/general)", ["#general"])
        assertRoundTrips("[Preview](happy://spaces/\(Self.space)?preview=true)", ["@Preview"])
    }

    func testWhatShareWritesIsAChip() {
        let shared = ChatPrefill.sharedLink(title: "Fix login crash", link: "\(web)/agents/a1").applied(to: "Can you check this").text
        assertRoundTrips(shared, ["@Fix login crash"])
    }

    func testOtherLinksStayAsWritten() throws {
        let other = "zyxwvutsrqponmlkjihgfedc"
        let elsewhere = try XCTUnwrap(HappyShareLink.format("happy://\(other)/agents/a1"))
        for text in ["[Docs](https://example.com/agents/a1)", "[Plan](https://other.\(HappyCloud.web)/agents/a1)", "[Plan](\(elsewhere))", "[Plan](happy://\(other)/agents/a1)",
                     "`[Plan](happy://agents/a1)`", "```\n[Plan](\(web)/agents/a1)\n```", "![Plan](happy://artifacts/r1)", "\\[Plan](happy://agents/a1)",
                     "[](happy://agents/a1)", "[Plan](happy://nothing/a1)", "[Plan](\(web)/not/a/thing)", "\(web)/agents/a1", "@Plan and #plan"] {
            assertRoundTrips(text, [])
            XCTAssertEqual(Mentions.compose(text, home: home).text, text)
        }
        // Signed in to no named server, a web link names somewhere else.
        XCTAssertEqual(shown(Mentions.compose("[Plan](\(web)/agents/a1)", home: .init())), [])
    }

    func testTwoThingsOfOneTitleKeepTheirOwnLinks() {
        let text = "[Plan](happy://agents/a1) or [Plan](happy://agents/a2), then [Plan](happy://agents/a1) and [Plan b](happy://agents/a3)"
        assertRoundTrips(text, ["@Plan", "@Plan", "@Plan", "@Plan b"])
        // Shared one after the other, as Share appends them; the first, taken out, leaves the second its own.
        let first = Mentions.compose("[Plan](happy://agents/a1)", home: home)
        let both = Mentions.compose(Mentions.markdown(first.text, links: first.links) + " [Plan](happy://agents/a2)", links: first.links, home: home)
        let chips = Mentions.chips(in: both.text as NSString, links: both.links)
        XCTAssertEqual(chips.count, 2)
        let left = (both.text as NSString).replacingCharacters(in: chips[0].range, with: "")
        XCTAssertEqual(Mentions.markdown(left, links: both.links), " [Plan](happy://agents/a2)")
        // And back, as undo puts it.
        XCTAssertEqual(Mentions.markdown(both.text, links: both.links), "[Plan](happy://agents/a1) [Plan](happy://agents/a2)")
    }

    func testAChipTouchingWordsStaysALink() {
        assertRoundTrips("pre[Plan](happy://agents/a1)post [Ada](happy://users/u1)[Bo](happy://users/u2)", ["@Plan", "@Ada", "@Bo"])
        let composed = Mentions.compose("[Plan](happy://agents/a1)", home: home)
        XCTAssertEqual(Mentions.markdown(composed.text + "please", links: composed.links), "[Plan](happy://agents/a1)please")
        // Words typed that read like one are words.
        XCTAssertEqual(Mentions.markdown(composed.text + " @Plan", links: composed.links), "[Plan](happy://agents/a1) @Plan")
    }

    func testAPickIsAChipAndAMemberGoesAsTheirName() {
        let ada = TeamUser(id: "u-ada", name: "Ada Lovelace")
        let row = Mentions.suggestions("@ad", in: [ada], me: nil)[0]
        let place = Mentions.pick(row, in: "ask @ad", selection: NSRange(location: 7, length: 0), links: [:])
        XCTAssertEqual(Mentions.markdown(place.text, links: place.links), "ask [Ada Lovelace](happy://users/u-ada) ")
        XCTAssertEqual(place.cursor, (place.text as NSString).length)
        let member = Mentions.pick(row, asWords: true, in: "ask @ad", selection: NSRange(location: 7, length: 0), links: [:])
        XCTAssertEqual(shown((member.text, member.links)), ["@Ada Lovelace"])
        XCTAssertEqual(Mentions.markdown(member.text, links: member.links), "ask @Ada Lovelace ")
        // The palette doesn't open on a chip.
        XCTAssertNil(Mentions.word(units: place.text as NSString, selection: NSRange(location: place.cursor - 1, length: 0)))
        // A kept draft names its members by their words.
        let kept = Mentions.compose("ask @Ada Lovelace, not @Ada", home: home, named: ["@Ada Lovelace"])
        XCTAssertEqual(shown(kept), ["@Ada Lovelace"])
        XCTAssertEqual(Mentions.markdown(kept.text, links: kept.links), "ask @Ada Lovelace, not @Ada")
    }

    func testAPastedLinkIsAChipButNotInCode() throws {
        let link = "[Plan](\(web)/agents/a1)"
        let pasted = try XCTUnwrap(Mentions.compose(pasting: "see \(link)!", into: "a  b", at: NSRange(location: 2, length: 0), links: [:], home: home))
        XCTAssertEqual(shown(pasted), ["@Plan"])
        XCTAssertEqual(Mentions.markdown(pasted.text, links: pasted.links), "see \(link)!")
        XCTAssertNil(Mentions.compose(pasting: "words", into: "", at: NSRange(location: 0, length: 0), links: [:], home: home))
        XCTAssertNil(Mentions.compose(pasting: link, into: "``", at: NSRange(location: 1, length: 0), links: [:], home: home))
    }

    func testAChipIsOnePiece() {
        let chip = NSRange(location: 4, length: 6)
        func edit(_ location: Int, _ length: Int, deleting: Bool = true) -> Mentions.Edit { Mentions.edit(NSRange(location: location, length: length), deleting: deleting, chips: [chip]) }
        XCTAssertEqual(edit(9, 1), .deletes(chip), "Backspace takes it whole")
        XCTAssertEqual(edit(2, 4), .deletes(NSRange(location: 2, length: 8)))
        XCTAssertEqual(edit(4, 6), .allowed)
        XCTAssertEqual(edit(3, 1), .allowed)
        XCTAssertEqual(edit(5, 3, deleting: false), .refused, "a keyboard's correction")
        XCTAssertEqual(edit(6, 0, deleting: false), .refused)
        XCTAssertEqual(edit(10, 0, deleting: false), .allowed)

        func caret(_ to: Int, from: Int) -> Int {
            Mentions.selection(NSRange(location: to, length: 0), previous: NSRange(location: from, length: 0), chips: [chip]).location
        }
        XCTAssertEqual(caret(5, from: 4), 10)
        XCTAssertEqual(caret(9, from: 10), 4)
        XCTAssertEqual(caret(5, from: 0), 4)
        XCTAssertEqual(caret(8, from: 0), 10)
        XCTAssertEqual(caret(4, from: 5), 4)
        XCTAssertEqual(Mentions.selection(NSRange(location: 2, length: 4), previous: NSRange(location: 2, length: 2), chips: [chip]), NSRange(location: 2, length: 8))
        XCTAssertEqual(Mentions.selection(NSRange(location: 2, length: 7), previous: NSRange(location: 2, length: 8), chips: [chip]), NSRange(location: 2, length: 2))
    }

    /// A task that is an artifact goes by its task's link, and Notifications
    /// is the phone's own page, whose link names no server.
    func testATaskArtifactAndTheNotificationSettingsAreChips() {
        let home = Mentions.Home(instanceId: "i1", server: "acme")
        for (link, words) in [("[Q4 deck](https://acme.happybases.com/agents/deck1)", "@Q4 deck"), ("[Notifications](happy://settings/notifications)", "@Notifications")] {
            let shown = Mentions.compose("See \(link).", home: home)
            XCTAssertEqual(shown.text, "See \u{202F}\(words)\u{202F}\u{2060}.", link)
            XCTAssertEqual(Mentions.markdown(shown.text, links: shown.links), "See \(link).")
        }
        let odd = "[Notifications](happy://settings/notifications?setting=sound)"
        XCTAssertEqual(Mentions.compose(odd, home: home).text, odd, "no page of the phone's")
    }
}
