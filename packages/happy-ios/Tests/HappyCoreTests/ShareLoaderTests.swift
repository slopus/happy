#if canImport(UIKit)
import Foundation
import HappyTestSupport
import HappyWire
import ImageIO
import UIKit
import UniformTypeIdentifiers
import XCTest
@testable import HappyCore

/// What other apps' item providers hand over, read as the extension reads it.
final class ShareLoaderTests: XCTestCase {
    private let folder = TestScratch.directory.appendingPathComponent(UUID().uuidString)
    private var staging: ComposerAttachmentStaging!

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        staging = ComposerAttachmentStaging(filesDirectory: folder.appendingPathComponent("staging"))
    }

    override func tearDown() { staging = nil; try? FileManager.default.removeItem(at: folder) }

    private func picture(_ width: Int, _ height: Int) -> UIImage {
        let format = UIGraphicsImageRendererFormat(); format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { UIColor.red.setFill(); $0.fill(CGRect(x: 0, y: 0, width: width, height: height)) }
    }

    /// As Photos and Files share one: its type, and its name.
    private func file(_ name: String, _ data: Data, _ type: UTType) throws -> NSItemProvider {
        let url = folder.appendingPathComponent(UUID().uuidString)
        try data.write(to: url)
        let provider = NSItemProvider()
        provider.suggestedName = name
        provider.registerFileRepresentation(forTypeIdentifier: type.identifier, fileOptions: [], visibility: .all) { done in done(url, false, nil); return nil }
        return provider
    }

    private func load(_ providers: [NSItemProvider], title: String? = nil, words: String? = nil, own: [URL] = []) async -> ShareDraft {
        await ShareLoader(staging: staging, own: own).load([ShareParcel(providers: providers, title: title, words: words)])
    }

    func testScreenshotDimensionsSurvivePreparation() async throws {
        for (width, height) in [(1320, 2868), (2752, 2064)] {
            let draft = await load([try file("Screenshot.png", picture(width, height).pngData()!, .png)])
            let sent = try XCTUnwrap(draft.attachments.first)
            XCTAssertEqual([sent.width, sent.height], [width, height])
        }
    }

    func testCameraSizesAcrossDecoderBoundaries() {
        for type in [UTType.heic, .jpeg] {
            func edge(_ width: Double, _ height: Double, batch: Bool = false) -> Int? {
                ShareLoader.imageEdge(width: width, height: height, type: type.identifier, batch: batch)
            }
            XCTAssertEqual(edge(2940, 2205), edge(2946, 2208))
            XCTAssertEqual(edge(2946, 2208), type == .heic ? 2304 : 3072)
            XCTAssertEqual(edge(4616, 3462), 2308)
            XCTAssertEqual(edge(4620, 3465), 2310)
            XCTAssertEqual(edge(5712, 4284), type == .heic ? 2560 : 2856)
            XCTAssertEqual(edge(4284, 5712, batch: true), 2048)
        }
    }

    func testCameraDecoderSteps() {
        XCTAssertEqual(ShareLoader.imageEdge(width: 4096, height: 3072, type: UTType.jpeg.identifier), 2048)
        XCTAssertEqual(ShareLoader.imageEdge(width: 4096, height: 3072, type: UTType.heic.identifier), 2560)
        for type in [UTType.jpeg, .heic] {
            XCTAssertEqual(ShareLoader.imageEdge(width: 6000, height: 8000, type: type.identifier), 2000)
        }
    }

    func testAPhotoGoesAsTheComposersJPEG() async throws {
        let draft = await load([try file("IMG_1", picture(3000, 1500).pngData()!, .png)])
        let sent = try XCTUnwrap(draft.attachments.first)
        XCTAssertEqual([sent.name, sent.mimeType], ["IMG_1.jpg", "image/jpeg"])
        XCTAssertEqual([sent.width, sent.height], [3000, 1500])
        XCTAssertEqual(try Data(contentsOf: sent.fileURL).count, sent.size)
        // The original is not left behind.
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: staging.directory.path).count, 1)
    }

    func testLargePNGIsRefusedWithoutSendingItsOriginal() async throws {
        let draft = await load([try file("large.png", picture(4000, 2000).pngData()!, .png)])
        XCTAssertTrue(draft.attachments.isEmpty)
        XCTAssertEqual(draft.problems, [.init(name: "large.png", reason: .pictureTooLarge)])
        XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath: staging.directory.path).isEmpty)
    }

    /// A screenshot as its editor shares it, never a file.
    func testAPictureInMemoryGoesToo() async throws {
        let provider = NSItemProvider(item: picture(300, 200), typeIdentifier: UTType.image.identifier)
        let draft = await load([provider])
        XCTAssertEqual(draft.problems, [])
        XCTAssertEqual(draft.attachments.map(\.mimeType), ["image/jpeg"])
        XCTAssertEqual(draft.attachments.first?.width, 300)
    }

    func testFilesGoAsTheyAreUnderTheirNames() async throws {
        let contact = Data("BEGIN:VCARD\nEND:VCARD".utf8)
        let draft = await load([try file("Report.pdf", Data("%PDF".utf8), .pdf), try file("Olga", contact, .vCard), try file("wave", Data(repeating: 1, count: 9), .gif)])
        XCTAssertEqual(draft.attachments.map(\.name), ["Report.pdf", "Olga.vcf", "wave.gif"])
        XCTAssertEqual(draft.attachments.map(\.mimeType), ["application/pdf", "text/vcard", "image/gif"])
        XCTAssertEqual(try Data(contentsOf: draft.attachments[1].fileURL), contact)
    }

    /// Safari's page: its address, and its title beside it.
    func testAPageIsItsTitleAndLink() async throws {
        let draft = await load([NSItemProvider(object: URL(string: "https://example.com/a")! as NSURL)], words: "A page")
        XCTAssertEqual(draft.text, "A page\nhttps://example.com/a")
        XCTAssertTrue(draft.attachments.isEmpty)
        XCTAssertEqual(draft.problems, [])
    }

    func testASelectionIsWordsSaidOnce() async throws {
        let draft = await load([NSItemProvider(object: "Some words" as NSString)], words: "Some words")
        XCTAssertEqual(draft.text, "Some words")
    }

    func testPlainTextSelectionWithoutASecondRepresentation() async {
        let provider = NSItemProvider()
        provider.registerDataRepresentation(forTypeIdentifier: UTType.plainText.identifier, visibility: .all) { done in
            done(nil, CocoaError(.fileReadUnknown))
            return nil
        }
        let draft = await load([provider], words: "Review")
        XCTAssertEqual(draft.text, "Review")
        XCTAssertEqual(draft.problems, [])
        XCTAssertTrue(draft.attachments.isEmpty)
    }

    func testAPlaceIsItsLinkAlone() async throws {
        let place = NSItemProvider()
        place.registerDataRepresentation(forTypeIdentifier: "com.apple.mapkit.map-item", visibility: .all) { $0(Data(), nil); return nil }
        let draft = await load([NSItemProvider(object: URL(string: "https://maps.apple.com/?q=x")! as NSURL), try file("Cafe", Data("BEGIN:VCARD".utf8), .vCard), place], words: "Cafe")
        XCTAssertEqual(draft.text, "https://maps.apple.com/?q=x")
        XCTAssertTrue(draft.attachments.isEmpty)
        XCTAssertEqual(draft.problems, [])
    }

    func testOverTheMostSaysHowManyWereLeftOut() async throws {
        let draft = await load(try (0..<13).map { try file("\($0).pdf", Data("x".utf8), .pdf) })
        XCTAssertEqual(draft.attachments.map(\.name), (0..<10).map { "\($0).pdf" })
        XCTAssertEqual(draft.leftOut, 3)
    }

    func testWhatCannotGoIsNamedAndTheRestStays() async throws {
        // Sparse: 501 MiB without a byte of it written.
        let big = folder.appendingPathComponent("big")
        FileManager.default.createFile(atPath: big.path, contents: nil)
        let handle = try FileHandle(forWritingTo: big)
        try handle.truncate(atOffset: UInt64(AttachmentRules.maxFileBytes + 1))
        try handle.close()
        let film = NSItemProvider()
        film.suggestedName = "Film.mov"
        film.registerFileRepresentation(forTypeIdentifier: UTType.quickTimeMovie.identifier, fileOptions: .openInPlace, visibility: .all) { $0(big, true, nil); return nil }
        let draft = await load([film, try file("broken.png", Data("no picture".utf8), .png), try file("fine.pdf", Data("%PDF".utf8), .pdf)])
        XCTAssertEqual(draft.problems, [.init(name: "Film.mov", reason: .fileTooLarge), .init(name: "broken.png", reason: .cannotPreparePhoto)])
        XCTAssertEqual(draft.attachments.map(\.name), ["fine.pdf"])
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: staging.directory.path).count, 1)
    }

    /// An address another app hands over never reaches our own files.
    func testAFileOfOursIsNeverTaken() async throws {
        let ours = folder.appendingPathComponent("ours")
        try FileManager.default.createDirectory(at: ours, withIntermediateDirectories: true)
        let secret = ours.appendingPathComponent("chats.json")
        try Data("{}".utf8).write(to: secret)
        let link = folder.appendingPathComponent("link.json")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: secret)
        for url in [secret, link] {
            let provider = NSItemProvider(item: url as NSURL, typeIdentifier: UTType.fileURL.identifier)
            let draft = await load([provider], own: [ours])
            XCTAssertEqual(draft.attachments, [])
            XCTAssertEqual(draft.problems.map(\.reason), [.unreadable])
        }
        let open = folder.appendingPathComponent("open.json")
        try Data("{}".utf8).write(to: open)
        let draft = await load([NSItemProvider(item: open as NSURL, typeIdentifier: UTType.fileURL.identifier)], own: [ours])
        XCTAssertEqual(draft.attachments.map(\.name), ["open.json"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: open.path), "the other app's file was moved")
    }

    func testAFileAddressIsNoLink() async throws {
        let provider = NSItemProvider(item: URL(string: "javascript:alert(1)")! as NSURL, typeIdentifier: UTType.url.identifier)
        let draft = await load([provider])
        XCTAssertTrue(draft.isEmpty)
        XCTAssertEqual(draft.problems.map(\.reason), [.unreadable])
    }

    func testTextTooLongForAMessageGoesAsAFile() async throws {
        let long = String(repeating: "a", count: ShareLoader.maxText + 1)
        let draft = await load([NSItemProvider(object: long as NSString)])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(draft.attachments.map(\.name), ["text.txt"])
        XCTAssertEqual(draft.attachments.first?.size, long.utf8.count)
    }

    func testNothingUsable() async throws {
        let odd = NSItemProvider()
        odd.registerDataRepresentation(forTypeIdentifier: "com.example.unknown-thing", visibility: .all) { $0(Data(), nil); return nil }
        let draft = await load([odd])
        XCTAssertTrue(draft.isEmpty)
        XCTAssertEqual(draft.problems.count, 1)
    }
}

final class ShareSnapshotPictureTests: XCTestCase {
    func testPicturesAreTheAppsToWriteAndGoWithTheirServer() throws {
        let container = TestScratch.directory.appendingPathComponent(UUID().uuidString)
        let file = ShareSnapshotFile(container: container)
        try file.write(ShareSnapshot(servers: [.init(id: "a", name: "Acme", origin: "https://acme.happy-clusters.com", userId: nil, picker: ChatPicker())]))
        file.pictures(of: "a").keepPicture(Data([1]), path: "/p", thumbhash: "h")
        XCTAssertNil(file.pictures(of: "a").picture("/p", thumbhash: "h"), "the extension wrote one")
        let pictures = file.pictures(of: "a", writes: true)
        pictures.keepPicture(Data([1]), path: "/p", thumbhash: "h")
        pictures.keepPicture(Data([2]), path: "/q", thumbhash: nil)
        pictures.keep([("/p", "h")])
        XCTAssertEqual(file.pictures(of: "a").picture("/p", thumbhash: "h"), Data([1]))
        XCTAssertNil(pictures.picture("/q", thumbhash: nil))
        file.keepPictures(of: ["b"])
        XCTAssertNil(pictures.picture("/p", thumbhash: "h"))
        file.wipe()
        XCTAssertNil(file.read())
    }

    func testTheGroupIsTheAppsFromEitherSide() {
        XCTAssertEqual(ShareGroup(app: "com.ex3ndr.happy").id, "group.com.ex3ndr.happy.share")
        XCTAssertEqual(ShareGroup(extension: "com.ex3ndr.happy.Share")?.id, "group.com.ex3ndr.happy.share")
        XCTAssertNil(ShareGroup(extension: "com.ex3ndr.happy"))
    }
}
#endif
