#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// A teammate's row in the `@` palette: their picture's thumbhash, or their
/// placeholder, in the round mark, their name and role, all read aloud.
@MainActor
final class MentionRowTests: XCTestCase {
    func testAPersonWithAPictureShowsItsThumbhashNameAndRole() {
        let row = self.row(TeamUser(id: "u-ada", name: "Ada Lovelace", photo: .init(thumbhash: "1QcSHQRnh493V4dIh4eXh1h4kJUI"), role: "designer"))

        XCTAssertEqual(row.accessibilityLabel, "Ada Lovelace, designer")
        XCTAssertEqual(pictures(in: row).first?.frame, CGRect(x: 16, y: 8, width: 32, height: 32))
        XCTAssertEqual(labels(in: row), ["Ada Lovelace", "designer"])
    }

    func testAPersonWithoutAPictureWearsTheirPlaceholder() async throws {
        let row = self.row(TeamUser(id: "u-kirill", name: "Kirill"))

        XCTAssertEqual(row.accessibilityLabel, "Kirill")
        XCTAssertEqual(labels(in: row), ["Kirill"])
        for _ in 0..<50 where pictures(in: row).isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(pictures(in: row).first?.frame, CGRect(x: 16, y: 8, width: 32, height: 32))
    }

    func testTheWritersAgentWearsTheServersNameAndPicture() {
        let row = self.row(Mentions.happy(ChannelAgent(name: "Jarvis", mark: .image(path: "/v0/bots/b/avatar", thumbhash: "1QcSHQRnh493V4dIh4eXh1h4kJUI"))))

        XCTAssertEqual(row.accessibilityLabel, "Jarvis, Your agent")
        XCTAssertEqual(labels(in: row), ["Jarvis", "Your agent"])
        let face = row.subviews.compactMap { $0 as? FeedFaceView }
        XCTAssertEqual(face.map(\.frame), [CGRect(x: 16, y: 8, width: 32, height: 32)])
        XCTAssertTrue(pictures(in: row).isEmpty, "never the built-in picture under it")
    }

    func testThePaletteOffersTheTeamAndPicksTheLink() {
        let palette = MentionPalette(images: Images(client: AgentClient(transport: MentionOffline(), token: "test")))
        var picked: [String] = []
        palette.onPick = { picked.append($0.text) }
        palette.update(teammates: [TeamUser(id: "u-ada", name: "Ada"), TeamUser(id: "u-bo", name: "Bo")], me: "u-bo")
        XCTAssertFalse(palette.pickOnKey())

        palette.update(units: "hi @a" as NSString, selection: NSRange(location: 5, length: 0))
        XCTAssertTrue(palette.isShown)
        XCTAssertTrue(palette.pickOnKey())
        XCTAssertEqual(picked, ["[Ada](happy://users/u-ada)"])

        palette.update(units: "hi @z" as NSString, selection: NSRange(location: 5, length: 0))
        XCTAssertFalse(palette.isShown)
    }

    func testTheChannelRowSaysItNotifiesEveryone() {
        let row = self.row(Mentions.channel)

        XCTAssertEqual(row.accessibilityLabel, "@channel, Notify everyone in this channel")
        XCTAssertEqual(labels(in: row), ["@channel", "Notify everyone in this channel"])
    }

    func testThePaletteOffersTheChannelOnlyWhereAsked() {
        let palette = MentionPalette(images: Images(client: AgentClient(transport: MentionOffline(), token: "test")))
        var picked: [String] = []
        palette.onPick = { picked.append($0.text) }
        palette.update(teammates: [TeamUser(id: "u-chad", name: "Chad")], me: nil)
        palette.update(units: "hi @cha" as NSString, selection: NSRange(location: 7, length: 0))
        XCTAssertTrue(palette.pickOnKey())
        XCTAssertEqual(picked, ["[Chad](happy://users/u-chad)"], "no @channel unless offered")

        palette.offersChannel = true
        XCTAssertTrue(palette.pickOnKey())
        XCTAssertEqual(picked.last, "@channel")
    }

    func testAChannelMentionIsLitAsTheReadersUnlessTheyWroteIt() {
        let people = ChatPeople(me: "u-steve", messaging: true)
        let plain = NSAttributedString(string: "lunch @channel")
        let token = NSRange(location: 6, length: 8)
        func background(_ item: ChatItem) -> UIColor? {
            ChatPlanner.mentioning(plain, item: item, people: people, in: nil).attribute(.backgroundColor, at: token.location, effectiveRange: nil) as? UIColor
        }
        var theirs = ChatItem(id: "m", role: .user, pieces: [.text(plain.string)], delivery: .sent, time: 0, author: "u-ann")
        XCTAssertNil(background(theirs), "without the flag it is only words")
        theirs.mentionsChannel = true
        XCTAssertNotNil(background(theirs))
        var mine = theirs
        mine.author = "u-steve"
        XCTAssertNil(background(mine))
        XCTAssertNotNil(ChatPlanner.mentioning(plain, item: mine, people: people, in: nil).attribute(.font, at: token.location, effectiveRange: nil))
    }

    func testAComputersAndARepositorysRowsSayWhereTheyAre() {
        var references = References()
        references.writesComputeLinks = true
        references.computers = ["c-1": .init(name: "core", os: "linux", status: .online)]
        references.repositories = ["r1": .init(id: "r1", name: "happy", host: "github.com", path: "slopus/happy"), "r2": .init(id: "r2", name: "web")]
        let rows = Mentions.suggestions("@", in: [], me: nil, places: Mentions.Places(rows: [], references: references)).map { row($0) }

        XCTAssertEqual(rows.map { labels(in: $0) }, [["core", "Linux · Online"], ["happy", "github.com/slopus/happy"], ["web", "Repository"]])
        XCTAssertEqual(rows[0].accessibilityLabel, "core, Linux · Online")
        XCTAssertEqual(ComposerSuggestionRowView.glyph(.computer), .ionicons("desktop-outline"))
        XCTAssertEqual(ComposerSuggestionRowView.glyph(.repository), .ionicons("git-branch-outline"))
    }

    private func row(_ user: TeamUser) -> ComposerSuggestionRowView {
        row(Mentions.suggestions("@", in: [user], me: nil)[0])
    }

    private func row(_ suggestion: ComposerSuggestion) -> ComposerSuggestionRowView {
        let list = ComposerSuggestionListView()
        list.set([suggestion], selected: 0)
        list.frame = CGRect(x: 0, y: 0, width: 361, height: 49)
        list.layoutIfNeeded()
        let row = list.hitTest(CGPoint(x: 100, y: 24), with: nil) as? ComposerSuggestionRowView
        XCTAssertNotNil(row)
        row?.layoutIfNeeded()
        return row ?? ComposerSuggestionRowView()
    }

    private func pictures(in row: UIView) -> [UIImageView] {
        row.subviews.compactMap { $0 as? UIImageView }.filter { !$0.isHidden && $0.image != nil }
    }

    private func labels(in row: UIView) -> [String] {
        row.subviews.compactMap { $0 as? UILabel }.filter { !$0.isHidden }.compactMap(\.text).filter { !$0.isEmpty }
    }
}

private struct MentionOffline: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        throw URLError(.notConnectedToInternet)
    }
    func close() async {}
}
#endif
