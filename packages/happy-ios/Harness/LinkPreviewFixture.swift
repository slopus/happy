#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCore
@testable import HappyUI
import UIKit

/// #links (`-cluster -messaging -links`): people's messages with web
/// links, theirs and the reader's, each kind of card the server answers
/// (`GET /v0/link-previews`), plain bubbles between them, a long page's
/// words, a link the server has nothing for and a last message whose card
/// lands at the newest row. Every answer and picture is made here; nothing
/// is fetched. `-slowlinks` answers each link two to four seconds late;
/// `-slowlast` only the newest message's, three seconds late.
enum LinkPreviewFixture {
    /// `-linkfill`: thirty plain messages after the links, so they are
    /// read only as the reader scrolls back to them.
    static let fill = ProcessInfo.processInfo.arguments.contains("-linkfill")
    /// `-linkmedia`: two more, each a file with a link in its words.
    static let media = ProcessInfo.processInfo.arguments.contains("-linkmedia")
    /// `-linklong`: one more, long enough to fold, its link first.
    static let long = ProcessInfo.processInfo.arguments.contains("-linklong")
    static let lastSeq = fill ? 43 : media ? 15 : long ? 14 : 13
    /// `-linkunread`: read up to the sixth message, the rest new.
    static var read: MessagingWire.ReadState {
        ProcessInfo.processInfo.arguments.contains("-linkunread")
            ? .init(readSeq: 6, lastSeq: lastSeq, unread: lastSeq - 6) : .init(readSeq: lastSeq, lastSeq: lastSeq)
    }
    static let channel = MessagingWire.Channel(id: "links", kind: .channel, name: "links", topic: "Web link previews",
                                               visibility: .public, createdBy: "steve", lastSeq: lastSeq, memberCount: 3, version: "preview")

    static func messages(_ channelId: String, photo: MessagingWire.File, document: MessagingWire.File) -> [MessagingWire.Message] {
        let start: Double = 1_796_413_500_000
        func message(_ seq: Int, _ author: String, _ text: String) -> MessagingWire.Message {
            .init(id: "link\(seq)", channelId: channelId, seq: seq, authorUserId: author, text: text, createdAt: start + Double(seq) * 60_000, version: "preview")
        }
        return [
            message(1, "olga", "Morning! A plain message before the links."),
            message(2, "olga", "This is the bug we hit: https://github.com/slopus/happy/issues/1234"),
            message(3, "steve", "Also see [the docs](https://docs.example.com/link-previews) for how cards are drawn"),
            message(4, "kirill", "https://images.example.com/sunset.png"),
            message(5, "steve", "https://images.example.com/tall.png"),
            message(6, "olga", "Long page: https://news.example.com/a-very-long-article"),
            message(7, "steve", "ok"),
            message(8, "steve", "Watch the walkthrough https://video.example.com/watch?v=abc"),
            message(9, "kirill", "short www.example.org"),
            message(10, "steve", "Here is a longer note with the link at its very end, so the words wrap over several lines before the card: https://docs.example.com/link-previews"),
            message(11, "kirill", "This one has nothing to show https://nothing.example.com/missing"),
            message(12, "olga", "Thanks, looks good to me."),
            message(13, "steve", "Last one https://github.com/slopus/happy/pull/99"),
        ] + (media ? [
            .init(id: "link14", channelId: channelId, seq: 14, authorUserId: "olga", text: "The photo and its page https://github.com/slopus/happy/issues/1234",
                  attachments: [photo], createdAt: start + 14 * 60_000, version: "preview"),
            .init(id: "link15", channelId: channelId, seq: 15, authorUserId: "steve", text: "The checklist, and the docs https://docs.example.com/link-previews",
                  attachments: [document], createdAt: start + 15 * 60_000, version: "preview"),
        ] : []) + (long ? [
            message(14, "olga", "Read https://github.com/slopus/happy/issues/1234 first.\n\n" + (1...90).map { "Line \($0) of a long message that folds before its card." }.joined(separator: "\n")),
        ] : []) + (fill ? (14...43).map { message($0, $0 % 3 == 0 ? "steve" : $0 % 3 == 1 ? "olga" : "kirill", "Plain message \($0) after the links.") } : [])
    }

    private static func digest(_ byte: String) -> String { "sha256:" + String(repeating: byte, count: 32) }

    /// Each picture's size, by digest.
    private static let pictures: [String: (Int, Int)] = [
        digest("a1"): (1200, 630), digest("b2"): (256, 256), digest("c3"): (800, 600),
        digest("d4"): (600, 2000), digest("e5"): (1280, 720),
    ]

    private static func image(_ byte: String) -> String {
        let key = digest(byte)
        let (width, height) = pictures[key]!
        let hash = ThumbHashEncoder.base64(picture(width: 100, height: max(1, 100 * height / width))) ?? ""
        return #"{"digest":"\#(key)","width":\#(width),"height":\#(height),"thumbhash":"\#(hash)"}"#
    }

    private static let answers: [String: String] = [
        "https://github.com/slopus/happy/issues/1234": #"{"kind":"page","siteName":"GitHub","title":"iOS: messages with links show no preview · Issue #1234 · slopus/happy","description":"Desktop draws a card under a message with a web link; the iPhone app shows only the address.","image":\#(image("a1"))}"#,
        "https://docs.example.com/link-previews": #"{"kind":"page","title":"Link previews","description":"How Happy reads a page's title, words and picture for the card under a message.","image":\#(image("b2"))}"#,
        "https://images.example.com/sunset.png": #"{"kind":"image","image":\#(image("c3"))}"#,
        "https://images.example.com/tall.png": #"{"kind":"image","image":\#(image("d4"))}"#,
        "https://news.example.com/a-very-long-article": #"{"kind":"page","siteName":"The Extremely Long Example Newspaper Site Name That Never Ends","title":"Supercalifragilisticexpialidocious_identifier_without_any_spaces_that_must_truncate and then a title long enough to need far more than two lines on any phone","description":"A description long enough to run past its three lines on every phone: it keeps going with more words about link previews, measuring, truncation, wrapping and how the time sits under the card, and then it goes on a little more."}"#,
        "https://video.example.com/watch?v=abc": #"{"kind":"video","siteName":"Video","title":"Walkthrough of the new chat","image":\#(image("e5"))}"#,
        "http://www.example.org": #"{"kind":"page","title":"Example Domain"}"#,
        "https://github.com/slopus/happy/pull/99": #"{"kind":"page","siteName":"GitHub","title":"iOS: link previews in bubbles · Pull Request #99","description":"The newest row's card lands while the reader is at the bottom.","image":\#(image("a1"))}"#,
    ]

    /// The server's answer for `path`, nil for anything else.
    static func answer(_ path: String) async -> HTTP1Response? {
        let ask = "/v0/link-previews?url="
        if path.hasPrefix(ask) {
            let url = String(path.dropFirst(ask.count)).removingPercentEncoding ?? ""
            // `-slowlast`: only the newest message's card is late, three seconds.
            if ProcessInfo.processInfo.arguments.contains("-slowlast"), url.hasSuffix("/pull/99") {
                try? await Task.sleep(for: .seconds(3))
            }
            if ProcessInfo.processInfo.arguments.contains("-slowlinks") {
                try? await Task.sleep(for: .milliseconds(2000 + url.utf8.reduce(0) { $0 + Int($1) } % 2000))
            }
            guard let answer = answers[url] else {
                return HTTP1Response(status: 404, headers: ["content-type": "application/json"], body: Data(#"{"code":"not_found","error":"Nothing."}"#.utf8))
            }
            return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(answer.utf8))
        }
        let images = "/v0/link-previews/images/"
        if path.hasPrefix(images) {
            let key = String(path.dropFirst(images.count)).removingPercentEncoding ?? ""
            guard let (width, height) = pictures[key] else { return nil }
            let bytes = UIImage(cgImage: picture(width: width, height: height)).pngData() ?? Data()
            return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: bytes)
        }
        return nil
    }

    /// What VoiceOver finds in each row drawn under `root`, and what a tap
    /// at each card's middle does there (`ChatPlanView.link(at:)`, then
    /// `action(at:)`, as a finger's tap and VoiceOver's activation go).
    @MainActor static func readout(in root: UIView) -> [String] {
        var lines: [String] = []
        func walk(_ view: UIView) {
            guard let canvas = view as? ChatPlanView, let plan = canvas.plan else { return view.subviews.forEach(walk) }
            if canvas.isAccessibilityElement { lines.append("A11Y \(plan.id) row label=\(canvas.accessibilityLabel ?? "")") }
            for element in canvas.accessibilityElements ?? [] {
                if let element = element as? UIAccessibilityElement {
                    let frame = element.accessibilityFrameInContainerSpace
                    var line = "A11Y \(plan.id) \(element.accessibilityIdentifier ?? "-") button=\(element.accessibilityTraits.contains(.button)) label=\(element.accessibilityLabel ?? "")"
                    if element.accessibilityIdentifier == "card" {
                        let middle = CGPoint(x: frame.midX, y: frame.midY)
                        line += " tap=" + (canvas.link(at: middle).map { "link(\($0))" } ?? String(describing: canvas.action(at: middle)))
                    }
                    lines.append(line)
                } else if let view = element as? UIView {
                    lines.append("A11Y \(plan.id) view label=\(view.accessibilityLabel ?? "")")
                }
            }
        }
        walk(root)
        return lines
    }

    /// A gradient as a link's picture.
    private static func picture(width: Int, height: Int) -> CGImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { context in
            let colors = [UIColor.systemTeal.cgColor, UIColor.systemIndigo.cgColor] as CFArray
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: width, y: height), options: [])
        }.cgImage!
    }
}
#endif
