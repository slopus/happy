import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// Web link previews in people's messages, as desktop's
/// `linkPreviewsStore.ts` and `messageLinkPreviewUrl.ts` read them.
final class LinkPreviewsTests: XCTestCase {
    private let digest = "sha256:" + String(repeating: "ab", count: 32)

    private func json(_ text: String) throws -> JSONValue {
        try JSONValue.decode(Data(text.utf8))
    }

    // MARK: The server's answer

    func testAPageIsReadWithItsWordsCollapsedAndItsPicture() throws {
        let value = try json("""
        {"kind":"page","siteName":" GitHub ","title":"A  repo\\n title","description":"","image":{"digest":"\(digest)","width":1200,"height":630,"thumbhash":"abc"}}
        """)
        let preview = try XCTUnwrap(LinkPreview.read("https://github.com/x", value))
        XCTAssertEqual(preview.kind, .page)
        XCTAssertEqual(preview.siteName, "GitHub")
        XCTAssertEqual(preview.title, "A repo title")
        XCTAssertNil(preview.description)
        XCTAssertEqual(preview.image, LinkPreview.Image(digest: digest, width: 1200, height: 630, thumbhash: "abc"))
        XCTAssertEqual(preview.image?.path, "/v0/link-previews/images/sha256%3A" + String(repeating: "ab", count: 32))
    }

    /// The server's read of a Happy link: its title, kind and detail, its
    /// picture from the server's own route; no access says only that.
    func testAHappyLinkIsReadAsTheServerSawIt() throws {
        let url = "https://acme.happybases.com/agents/a1"
        let task = try XCTUnwrap(LinkPreview.read(url, try json(#"""
            {"url":"https://acme.happybases.com/agents/a1","kind":"happy","happy":{"type":"agent","access":true,"title":"Fix login crash",
             "subtitle":"Task · Working","agentRole":"task","status":"working","snippet":null,
             "image":{"url":"/v0/agents/a1/avatar","digest":null,"width":null,"height":null,"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"}}}
            """#)))
        XCTAssertEqual(task.kind, .happy)
        XCTAssertEqual(task.title, "Fix login crash")
        XCTAssertEqual(task.description, "Task · Working")
        XCTAssertEqual(task.happy?.agentRole, "task")
        XCTAssertEqual(task.image?.path, "/v0/agents/a1/avatar")
        XCTAssertEqual(task.image?.thumbhash, "1QcSHQRnh493V4dIh4eXh1h4kJUI")
        XCTAssertEqual(task.image?.width, 1, "a size it doesn't say draws square")
        let elsewhere = try json(#"{"kind":"happy","happy":{"type":"user","access":true,"title":"Ann","image":{"url":"https://evil.com/x.png"}}}"#)
        XCTAssertNil(LinkPreview.read(url, elsewhere)?.image, "a picture only from the server's own routes")
        let hidden = try XCTUnwrap(LinkPreview.read(url, try json(#"{"kind":"happy","happy":{"type":"agent","access":false,"title":null}}"#)))
        XCTAssertEqual(hidden.title, L.native_happyCards_noAccess)
        XCTAssertNil(hidden.image)
    }

    func testWhatACardCantShowIsNothing() throws {
        // A kind this build doesn't know.
        XCTAssertNil(LinkPreview.read("https://a.com", try json(#"{"kind":"audio","title":"x"}"#)))
        // A picture link without its picture.
        XCTAssertNil(LinkPreview.read("https://a.com/p.png", try json(#"{"kind":"image","title":"x"}"#)))
        // A page with nothing to say.
        XCTAssertNil(LinkPreview.read("https://a.com", try json(#"{"kind":"page","siteName":"A"}"#)))
        // A picture whose digest isn't one is no picture.
        let bad = try json(#"{"kind":"page","image":{"digest":"sha256:XYZ","width":1,"height":1,"thumbhash":""}}"#)
        XCTAssertNil(LinkPreview.read("https://a.com", bad))
        let picture = try json(#"{"kind":"image","image":{"digest":"\#(digest)","width":10,"height":20,"thumbhash":"t"}}"#)
        XCTAssertEqual(LinkPreview.read("https://a.com/p.png", picture)?.kind, .image)
    }

    func testTheSiteIsItsNameElseTheHostWithoutWWW() {
        XCTAssertEqual(LinkPreview(url: "https://www.example.com/a", kind: .page, title: "t").site, "example.com")
        XCTAssertEqual(LinkPreview(url: "https://www.example.com/a", kind: .page, siteName: "Example", title: "t").site, "Example")
    }

    // MARK: Which link

    func testTheFirstWebLinkIsPreviewedWrittenBareOrAsALink() {
        XCTAssertEqual(LinkPreview.url(in: "look at https://example.com/a?b=1. And https://two.com"), "https://example.com/a?b=1")
        XCTAssertEqual(LinkPreview.url(in: "see [the docs](https://docs.example.com/x \"t\") and https://b.com"), "https://docs.example.com/x")
        XCTAssertEqual(LinkPreview.url(in: "(see https://en.wikipedia.org/wiki/Foo_(bar)), ok"), "https://en.wikipedia.org/wiki/Foo_(bar)")
        XCTAssertEqual(LinkPreview.url(in: "go to www.example.com!"), "http://www.example.com")
        XCTAssertNil(LinkPreview.url(in: "no links here"))
        XCTAssertNil(LinkPreview.url(in: "mail me at bob@www.example.com"))
    }

    func testLinksInCodeAndHappysOwnAreSkipped() {
        XCTAssertEqual(LinkPreview.url(in: "`https://code.com` then https://real.com"), "https://real.com")
        XCTAssertNil(LinkPreview.url(in: "```\nhttps://fenced.com\n```"))
        XCTAssertEqual(LinkPreview.url(in: "[x](happy://artifacts/abc) https://real.com"), "https://real.com")
        XCTAssertNil(LinkPreview.url(in: "https://link.happy.page/#1/m1n2b3v4c5x6z7l8k9j0h1g2/agents/x"))
    }

    // MARK: The cache

    func testALinkIsAskedOnceAndAFailedOneOnceMoreAfterFiveMinutes() {
        var cache = LinkPreviewCache()
        let start = Date(timeIntervalSince1970: 1_000)
        XCTAssertFalse(cache.ask("ftp://x.com", now: start))
        XCTAssertTrue(cache.ask("https://a.com", now: start))
        XCTAssertFalse(cache.ask("https://a.com", now: start))
        XCTAssertEqual(cache.states["https://a.com"], .loading)
        XCTAssertFalse(cache.settle("https://a.com", nil, failed: true, now: start))
        XCTAssertEqual(cache.states["https://a.com"], LinkPreviewCache.State.none)
        XCTAssertFalse(cache.ask("https://a.com", now: start.addingTimeInterval(299)))
        XCTAssertTrue(cache.ask("https://a.com", now: start.addingTimeInterval(300)))
        cache.settle("https://a.com", nil, failed: true, now: start.addingTimeInterval(301))
        // Its one retry is spent.
        XCTAssertFalse(cache.ask("https://a.com", now: start.addingTimeInterval(3_000)))
        // Nothing to show is never asked again.
        XCTAssertTrue(cache.ask("https://b.com", now: start))
        cache.settle("https://b.com", nil, now: start)
        XCTAssertFalse(cache.ask("https://b.com", now: start.addingTimeInterval(3_000)))
        XCTAssertTrue(cache.ready.isEmpty)
    }

    func testAReadyPreviewIsACardAndTheOldestSettledAreForgotten() {
        var cache = LinkPreviewCache()
        let preview = LinkPreview(url: "https://a.com", kind: .page, title: "A")
        XCTAssertTrue(cache.ask("https://a.com"))
        XCTAssertTrue(cache.settle("https://a.com", preview))
        XCTAssertEqual(cache.ready, ["https://a.com": preview])
        // A settle for a link not being read changes nothing.
        XCTAssertFalse(cache.settle("https://zzz.com", preview))
        XCTAssertTrue(cache.ask("https://loading.com"))
        for index in 0..<LinkPreviewCache.limit { _ = cache.ask("https://\(index).com"); cache.settle("https://\(index).com", nil) }
        XCTAssertEqual(cache.states.count, LinkPreviewCache.limit)
        XCTAssertNil(cache.states["https://a.com"])
        XCTAssertTrue(cache.ready.isEmpty)
        // One still being read is kept.
        XCTAssertEqual(cache.states["https://loading.com"], .loading)
    }

    func testReferencesShowTheCardOfAMessagesFirstLink() {
        var references = References()
        let preview = LinkPreview(url: "https://a.com", kind: .page, title: "A")
        references.linkPreviews = ["https://a.com": preview]
        XCTAssertEqual(references.linkPreview(in: "hi https://a.com and https://b.com"), preview)
        XCTAssertNil(references.linkPreview(in: "hi https://b.com and https://a.com"))
    }
}
