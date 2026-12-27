#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// "with AI" on what a person's agent wrote as them: in every bubble, on
/// a forward of one, and in what VoiceOver reads.
@MainActor
final class WithAIPlanTests: XCTestCase {
    private let mark = "with AI"

    private func message(_ id: String, seq: Int, author: String, text: String = "hi", files: [MessagingWire.File] = [], edited: Bool = false, ai: Bool = true,
                         embeds: [MessagingWire.Message.Embed] = [], from: MessagingWire.Message.ForwardedFrom? = nil, replyTo: String? = nil) -> MessagingWire.Message {
        let at = 1_796_413_500_000 + Double(seq) * 1000
        return .init(id: id, channelId: "c", seq: seq, authorUserId: author, text: text, attachments: files, createdAt: at, editedAt: edited ? at + 1 : nil, replyToId: replyTo, embeds: embeds, forwardedFrom: from,
                     viaAgent: ai ? .init(agentId: "a") : nil)
    }

    private func file(_ kind: MessagingWire.File.Kind, sticker: Bool = false) -> MessagingWire.File {
        var file = MessagingWire.File(digest: "sha256:p", name: "Hero.png", mime: kind == .photo ? "image/png" : "application/pdf", size: 10, kind: kind,
                                      photo: kind == .photo ? .init(width: 160, height: 100, thumbhash: nil, preview: nil) : nil)
        if sticker { file.sticker = StickerMark(description: "Wave", emoji: ["👋"], stickerId: "s", packId: nil) }
        return file
    }

    private func plans(_ messages: [MessagingWire.Message], names: [String: String] = ["steve": "Steve", "olga": "Olga"], authors: Bool = true) -> [String: ChatRowPlan] {
        var state = ChannelFeed.State()
        state.messages = messages
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.people = ChatPeople(me: "steve", names: names, marks: [:], showsAuthors: authors, messaging: true)
        let items = ChannelChat.items(state, me: "steve", firstUnread: nil)
        return Dictionary(uniqueKeysWithValues: items.map { ($0.id, ChatPlanner.plan($0, key: key, copied: nil, syntax: CodeSyntaxService())) })
    }

    private func words(_ plan: ChatRowPlan?) -> [String] { drawn(plan).map(\.layout.string.string) }

    private func drawn(_ plan: ChatRowPlan?) -> [(layout: ChatTextLayout, frame: CGRect)] {
        plan?.items.compactMap { if case .text(let layout, let frame) = $0 { (layout, frame) } else { nil } } ?? []
    }

    /// Once, inside the row, whole.
    private func assertMarked(_ plan: ChatRowPlan?, _ what: String, line: UInt = #line) {
        let marked = drawn(plan).filter { $0.layout.string.string.contains(mark) }
        XCTAssertEqual(marked.count, 1, "\(what): \(words(plan))", line: line)
        for (layout, frame) in marked {
            XCTAssertGreaterThanOrEqual(frame.minX, 0, what, line: line)
            XCTAssertLessThanOrEqual(frame.maxX, 393, what, line: line)
            XCTAssertGreaterThanOrEqual(frame.width + 0.5, layout.size.width, what, line: line)
        }
        XCTAssertEqual(plan?.accessibilityLabel?.contains(mark), true, what, line: line)
    }

    func testEveryKindOfBubbleOnBothSidesAndInARun() {
        for author in ["steve", "olga"] {
            for authors in [true, false] {
                let plans = plans([
                    message("first", seq: 1, author: author), message("next", seq: 2, author: author), message("edited", seq: 3, author: author, edited: true),
                    message("photo", seq: 4, author: author, text: "", files: [file(.photo)]), message("file", seq: 5, author: author, text: "", files: [file(.document)]),
                    message("both", seq: 6, author: author, text: "Look", files: [file(.photo), file(.document)]),
                    message("sticker", seq: 7, author: author, text: "", files: [file(.photo, sticker: true)]),
                    message("card", seq: 8, author: author, text: "", embeds: [.space(id: "s", title: "Desk")]),
                    message("long", seq: 9, author: author, text: String(repeating: "word ", count: 80)),
                ], authors: authors)
                for id in ["first", "next", "edited", "photo", "file", "both", "sticker", "card", "long"] { assertMarked(plans[id], "\(author) \(id) \(authors)") }
                XCTAssertTrue(words(plans["edited"]).contains { $0.hasPrefix("with AI · (edited) ") }, "\(words(plans["edited"]))")
            }
        }
    }

    func testAPersonsOwnWordsAreNotMarked() {
        let plans = plans([message("own", seq: 1, author: "steve", ai: false), message("photo", seq: 2, author: "olga", text: "", files: [file(.photo)], ai: false)])
        for plan in plans.values {
            XCTAssertFalse(words(plan).contains { $0.contains(mark) })
            XCTAssertEqual(plan.accessibilityLabel?.contains(mark), false)
        }
    }

    /// The forward names its author with the mark, and however long their
    /// name is, the mark is not what is cut.
    func testAForwardOfOneIsMarked() throws {
        let from = MessagingWire.Message.ForwardedFrom(authorUserId: "olga", createdAt: 1, viaAgent: .init(agentId: "a"))
        let short = plans([message("f", seq: 1, author: "steve", ai: false, from: from)])["f"]
        XCTAssertTrue(words(short).contains("Forwarded from Olga (with AI)"), "\(words(short))")
        assertMarked(short, "forward")
        let long = plans([message("f", seq: 1, author: "steve", ai: false, from: from)], names: ["olga": "Olga Konstantinopolskaya de la Fuente y Montenegro"])["f"]
        assertMarked(long, "a long name")
        let line = try XCTUnwrap(drawn(long).first { $0.layout.string.string.contains(mark) })
        XCTAssertGreaterThan(line.frame.height, (drawn(short).first { $0.layout.string.string.contains(mark) }?.frame.height ?? 0) * 1.5, "it wraps")
        let plain = plans([message("f", seq: 1, author: "steve", ai: false, from: .init(authorUserId: "olga", createdAt: 1))])["f"]
        XCTAssertFalse(words(plain).contains { $0.contains(mark) })
    }

    /// A quote names its author with the mark, the reader's own too, drawn
    /// and read out; a quote of a person's own words does not.
    func testAQuoteOfOneIsMarked() {
        let plans = plans([
            message("hers", seq: 1, author: "olga"), message("mine", seq: 2, author: "steve"), message("typed", seq: 3, author: "olga", ai: false),
            message("a", seq: 4, author: "steve", ai: false, replyTo: "hers"), message("b", seq: 5, author: "olga", ai: false, replyTo: "mine"),
            message("c", seq: 6, author: "steve", ai: false, replyTo: "typed"),
        ])
        XCTAssertTrue(words(plans["a"]).contains("Olga (with AI)"), "\(words(plans["a"]))")
        assertMarked(plans["a"], "her quote")
        XCTAssertTrue(words(plans["b"]).contains("You (with AI)"), "\(words(plans["b"]))")
        assertMarked(plans["b"], "the reader's quote")
        XCTAssertFalse(words(plans["c"]).contains { $0.contains(mark) })
    }

    /// A name too long for its line is cut in its middle, never the mark.
    func testALongNamesQuoteKeepsTheMark() throws {
        let plan = plans([message("hers", seq: 1, author: "olga"), message("a", seq: 2, author: "steve", ai: false, replyTo: "hers")],
                         names: ["olga": "Olga Konstantinopolskaya de la Fuente y Montenegro"])["a"]
        let line = try XCTUnwrap(drawn(plan).first { $0.layout.string.string.contains(mark) })
        XCTAssertLessThanOrEqual(line.frame.maxX, 393)
        XCTAssertEqual((line.layout.string.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as? NSParagraphStyle)?.lineBreakMode, .byTruncatingMiddle)
    }

    func testTheComposersBarNamesIt() {
        let bar = ComposerReplyBar()
        let name = { (id: String) in id == "olga" ? "Olga" : nil }
        bar.show(answering: message("m", seq: 1, author: "olga"), references: References(), name: name)
        XCTAssertEqual(bar.content?.title, "Replying to Olga (with AI)")
        bar.show(answering: message("m", seq: 1, author: "olga", ai: false), references: References(), name: name)
        XCTAssertEqual(bar.content?.title, "Replying to Olga")
        bar.show(forwarding: MessageForward(message("m", seq: 1, author: "olga"), isPublic: false), references: References(), name: name)
        XCTAssertEqual(bar.content?.title, "Forwarding from Olga (with AI)")
        // Who wrote it first is named, so theirs is the mark that counts.
        let typed = message("m", seq: 1, author: "steve", from: .init(authorUserId: "olga", createdAt: 1))
        bar.show(forwarding: MessageForward(typed, isPublic: false), references: References(), name: name)
        XCTAssertEqual(bar.content?.title, "Forwarding from Olga")
    }
}

/// The words a title and a profile say of someone, in the reader's locale
/// and clock.
@MainActor
final class PresenceWordsTests: XCTestCase {
    private let zone = TimeZone(identifier: "America/Los_Angeles")!

    private func words(_ presence: Presence?, locale: String = "en_US") -> String? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        // Dec 23, 2026, 4:00 PM.
        let now = calendar.date(from: DateComponents(year: 2026, month: 12, day: 23, hour: 16))!
        return Strings.PresenceLine.words(presence, now: now, calendar: calendar, locale: Locale(identifier: locale))?.replacingOccurrences(of: "\u{202F}", with: " ")
    }

    private func seen(_ day: Int, _ hour: Int, _ minute: Int, locale: String = "en_US") -> String? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let at = calendar.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))!
        return words(Presence(online: false, lastSeenAt: at.timeIntervalSince1970 * 1000), locale: locale)
    }

    func testTheWords() {
        XCTAssertEqual(words(Presence(online: true, lastSeenAt: 1)), "online")
        XCTAssertNil(words(nil))
        XCTAssertNil(words(Presence(online: false)))
        XCTAssertEqual(seen(23, 16, 0), "last seen just now")
        XCTAssertEqual(seen(23, 15, 59), "last seen 1 minute ago")
        XCTAssertEqual(seen(23, 15, 55), "last seen 5 minutes ago")
        XCTAssertEqual(seen(23, 10, 42), "last seen at 10:42 AM")
        XCTAssertEqual(seen(22, 15, 42), "last seen yesterday at 3:42 PM")
        XCTAssertEqual(seen(12, 15, 42), "last seen Dec 12")
    }

    func testTheReadersClock() {
        XCTAssertEqual(seen(22, 15, 42, locale: "en_GB"), "last seen yesterday at 15:42")
        XCTAssertEqual(seen(12, 15, 42, locale: "en_GB"), "last seen 12 Dec")
    }

    func testAStatusOnOneLine() {
        XCTAssertEqual(Strings.OwnStatus.line(UserStatus(emoji: "🌴", text: "Away")), "🌴 Away")
        XCTAssertEqual(Strings.OwnStatus.line(UserStatus(text: "Away")), "Away")
        XCTAssertNil(Strings.OwnStatus.line(UserStatus()))
        XCTAssertNil(Strings.OwnStatus.line(nil))
    }
}
#endif
