import Foundation
import HappyTestSupport
import XCTest
@testable import HappyCore
#if canImport(UniformTypeIdentifiers)
import UniformTypeIdentifiers
#endif

final class ShareDraftTests: XCTestCase {
    #if canImport(UniformTypeIdentifiers)
    func testEachTypeBecomesWhatItIs() {
        let cases: [([String], Bool, ShareItem?)] = [
            (["public.heic", "public.jpeg"], true, .photo(.heic)),
            (["public.png"], false, .photo(.png)),
            (["public.image"], false, .photo(.image)),
            (["com.compuserve.gif"], true, .gif),
            (["public.svg-image"], true, .file(.svg)),
            (["com.apple.quicktime-movie"], true, .video(.quickTimeMovie)),
            (["public.mpeg-4"], true, .video(.mpeg4Movie)),
            (["public.mpeg-4-audio"], true, .file(.mpeg4Audio)),
            // Hosts without the M4A declaration still receive a named file.
            (["com.apple.m4a-audio"], true, .file(UTType("com.apple.m4a-audio") ?? .data)),
            (["public.vcard"], false, .file(.vCard)),
            (["com.adobe.pdf", "public.file-url"], true, .file(.pdf)),
            (["public.zip-archive"], true, .file(.zip)),
            (["public.url"], false, .link),
            (["public.url", "public.plain-text"], false, .link),
            (["public.plain-text"], false, .text),
            (["public.utf8-plain-text"], false, .text),
            // A text file is a file, whatever it holds.
            (["public.plain-text"], true, .file(.plainText)),
            (["public.plain-text", "public.file-url"], false, .file(.plainText)),
            (["public.file-url"], false, .file(.data)),
            (["public.data"], false, .file(.data)),
            ([], false, nil),
            (["not a type"], false, nil),
        ]
        for (types, named, item) in cases { XCTAssertEqual(ShareItem(types: types, isNamedFile: named), item, types.joined(separator: ", ")) }
    }

    func testAPlaceGoesAsItsLink() {
        XCTAssertEqual(ShareItem.place([.text, .file(.vCard), .link], isPlace: true), [2])
        XCTAssertEqual(ShareItem.place([.photo(.png), .file(.vCard), .link], isPlace: true), [0, 2])
        XCTAssertEqual(ShareItem.place([.text, .file(.vCard), .link], isPlace: false), [0, 1, 2])
        XCTAssertEqual(ShareItem.place([.file(.vCard), nil], isPlace: true), [0], "with no link, nothing is given up for one")
    }
    #endif

    func testLimits() {
        XCTAssertTrue(ShareDraft.reads(of: 3) == (3, 0))
        XCTAssertTrue(ShareDraft.reads(of: 10) == (10, 0))
        XCTAssertTrue(ShareDraft.reads(of: 14) == (10, 4))
        let mib = 1024 * 1024
        XCTAssertNil(ShareDraft.refusal(size: 50 * mib, photo: true))
        XCTAssertEqual(ShareDraft.refusal(size: 50 * mib + 1, photo: true), .photoTooLarge)
        XCTAssertNil(ShareDraft.refusal(size: 500 * mib, photo: false))
        XCTAssertEqual(ShareDraft.refusal(size: 500 * mib + 1, photo: false), .fileTooLarge)
    }

    func testTheRestIsKeptWhenOneIsRefused() {
        var draft = ShareDraft()
        XCTAssertTrue(draft.isEmpty)
        draft.refuse("film.mov", .fileTooLarge)
        XCTAssertTrue(draft.isEmpty)
        draft.add(.init(fileURL: URL(fileURLWithPath: "/a"), name: "a.pdf", mimeType: "application/pdf", size: 1))
        XCTAssertFalse(draft.isEmpty)
        XCTAssertEqual(draft.problems, [.init(name: "film.mov", reason: .fileTooLarge)])
        XCTAssertEqual(draft.remove(at: 0)?.name, "a.pdf")
        XCTAssertNil(draft.remove(at: 0))
    }

    func testTheWords() {
        let page = URL(string: "https://example.com/a")!
        XCTAssertEqual(ShareDraft.text(words: [], links: [("Example", page)]), "Example\nhttps://example.com/a")
        XCTAssertEqual(ShareDraft.text(words: [], links: [(nil, page)]), "https://example.com/a")
        XCTAssertEqual(ShareDraft.text(words: ["Example"], links: [("Example", page)]), "Example\nhttps://example.com/a")
        XCTAssertEqual(ShareDraft.text(words: [" Picked words "], links: [("Two\nlines", page)]), "Picked words\n\nTwo lines\nhttps://example.com/a")
        XCTAssertEqual(ShareDraft.text(words: ["", " "], links: []), "")
    }

    func testOnlyAnAddressIsALink() {
        for (link, sendable) in [("https://a.example", true), ("mailto:a@example.com", true), ("tel:5", true), ("file:///etc/hosts", false), ("javascript:alert(1)", false), ("data:text/plain,a", false)] {
            XCTAssertEqual(ShareDraft.isSendable(URL(string: link)!), sendable, link)
        }
    }

    func testNames() {
        let file = URL(fileURLWithPath: "/tmp/x/IMG_1.pdf")
        XCTAssertEqual(ShareDraft.name("Plan.pdf", file: file, preferredExtension: "pdf"), "Plan.pdf")
        XCTAssertEqual(ShareDraft.name("Plan", file: file, preferredExtension: nil), "Plan.pdf")
        XCTAssertEqual(ShareDraft.name(nil, file: file, preferredExtension: nil), "IMG_1.pdf")
        XCTAssertEqual(ShareDraft.name("../../etc/passwd", file: URL(fileURLWithPath: "/x"), preferredExtension: nil), "passwd")
        XCTAssertEqual(ShareDraft.name("Ada", file: URL(fileURLWithPath: "/x"), preferredExtension: "vcf"), "Ada.vcf")
    }
}

final class ShareSnapshotTests: XCTestCase {
    private func server(_ id: String) -> ShareSnapshot.Server {
        let chat = ChatPicker.Chat(destination: .channel("c"), kind: .channel, title: "general", mark: .placeholder(seed: "c"), line: "Olga: Hi", time: 5)
        return .init(id: id, name: id, origin: "https://\(id).example", userId: "u", picker: ChatPicker(pinned: [chat]))
    }

    func testItIsReadAsWrittenAndGoesWithTheLastServer() throws {
        let file = ShareSnapshotFile(container: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        XCTAssertNil(file.read())
        var snapshot = ShareSnapshot(servers: [server("a"), server("b")], current: "b")
        try file.write(snapshot)
        XCTAssertEqual(file.read(), snapshot)
        XCTAssertEqual(snapshot.shown?.id, "b")
        snapshot.keep(["a"])
        XCTAssertNil(snapshot.current)
        XCTAssertEqual(snapshot.shown?.id, "a")
        try file.write(snapshot)
        XCTAssertEqual(file.read()?.servers.map(\.id), ["a"])
        snapshot.keep([])
        try file.write(snapshot)
        XCTAssertNil(file.read())
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.folder.path))
    }

    func testSignedOutServerHasOnlyItsNameAndReason() throws {
        var snapshot = ShareSnapshot(servers: [server("a"), server("b")])
        snapshot.put(.signedOut(id: "a", name: "Team"))
        let decoded = try JSONDecoder().decode(ShareSnapshot.self, from: JSONEncoder().encode(snapshot))
        let first = try XCTUnwrap(decoded.servers.first)
        XCTAssertEqual(first.name, "Team")
        XCTAssertTrue(first.needsSignIn == true)
        XCTAssertFalse(first.takesShares)
        XCTAssertTrue(first.origin.isEmpty && first.picker.isEmpty)
        XCTAssertNil(first.userId)
        XCTAssertEqual(decoded.servers.last, server("b"))
    }

    func testAServerKeepsItsPlace() {
        var snapshot = ShareSnapshot(servers: [server("a"), server("b")])
        var next = server("a")
        next.name = "Acme"
        snapshot.put(next)
        snapshot.put(server("c"))
        XCTAssertEqual(snapshot.servers.map(\.name), ["Acme", "b", "c"])
    }

    func testAFileThatIsNoSnapshotIsNone() throws {
        let file = ShareSnapshotFile(container: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        try FileManager.default.createDirectory(at: file.folder, withIntermediateDirectories: true)
        try Data("nonsense".utf8).write(to: file.folder.appendingPathComponent("chats.json"))
        XCTAssertNil(file.read())
    }
}
