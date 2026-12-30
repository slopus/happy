#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

@MainActor
final class HostedGenUIViewerTests: XCTestCase {
    private final class Host: UIViewController, ChatMediaProviding, ChatMediaSource {
        var chatMedia: ChatMediaSource? { self }
        var keys: Set<String> = []
        func cachedImage(_ key: String, pixels: Int) -> UIImage? { nil }
        func image(_ key: String, pixels: Int) async -> UIImage? {
            keys.insert(key)
            return nil
        }
    }

    func testDisplayOnlyCardUsesTheChannelsDigestsAndSkipsMissingNeighbours() async throws {
        let host = Host()
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: host)
        defer { window.isHidden = true }
        let document = try XCTUnwrap(GenUIRenderDocument.parse(Data(#"""
        {"genuiRender":1,"root":"picture","elements":{
          "picture":{"type":"image","props":{"file":"media/2","width":640,"height":480,"alt":"Lake","thumbhash":"","viewer":{"group":"trip","index":2}}}},
         "viewers":{"trip":[{"file":"media/0"},{"file":"media/1"},{"file":"media/2"}],
                    "draft":[{"file":"media/3"}],"malformed":[{}, {"file":"media/2"}]}}
        """#.utf8)))
        XCTAssertNil(document.viewers["malformed"])
        var pictures: [String: GenUIPicture] = [:]
        for index in [1, 2, 3] {
            let file = "media/\(index)"
            var picture = GenUIPicture(file: file, index: index, mimeType: "image/jpeg")
            picture.digest = index == 3 ? "preview-3" : "digest-\(index)"
            pictures[file] = picture
        }
        var embed = GenUIMessageEmbed(agentId: nil, toolCallId: "call", document: document, width: 300, environment: nil, pictures: pictures)
        embed.displayOnly = true
        let block = GenUIBlockView(frame: CGRect(x: 0, y: 0, width: embed.width, height: embed.height))
        host.view.addSubview(block)
        block.apply(embed)
        let deadline = ContinuousClock.now + .seconds(5)
        while block.built == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let tap = try XCTUnwrap(block.built?.images.first?.node.onPress)
        for index in [-1, 0, 3] {
            block.interaction.onViewer?("picture", "trip", index)
            XCTAssertNil(host.presentedViewController)
        }
        block.interaction.onViewer?("picture", "unknown", 0)
        XCTAssertNil(host.presentedViewController)
        block.interaction.onViewer?("picture", "draft", 0)
        XCTAssertNil(host.presentedViewController)
        tap()
        let viewer = try XCTUnwrap(host.presentedViewController as? PictureViewController)
        XCTAssertEqual(viewer.index, 1)
        viewer.view.layoutIfNeeded()
        while host.keys.count < 2, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(host.keys, ["attachment/digest-1", "attachment/digest-2"])
    }

    func testCanvasActivityResolvesOnlyMediaPathsAndUsesItsOwnReader() async throws {
        let assets = Bundle(for: Self.self).resourceURL!.appendingPathComponent("GenUI/assets")
        let data = try Data(contentsOf: assets.appendingPathComponent("forest.jpg"))
        let files = AutomatonCanvasFiles { index in
            XCTAssertEqual(index, 7)
            return data
        }
        for path in ["media/-1", "media/../7", "media/7/other", "https://example.org/7"] {
            XCTAssertNil(files.viewerPicture(path))
        }
        let picture = try XCTUnwrap(files.viewerPicture("media/7"))
        let image = await files.viewerSource?.image(picture.key, pixels: 256)
        XCTAssertNotNil(image)
    }

    func testCarouselActionsKeepTheirImagesWithoutASecondTapTarget() throws {
        let file = Bundle(for: Self.self).resourceURL!.appendingPathComponent("GenUI/06-gallery-carousel.render.json")
        let document = try XCTUnwrap(GenUIRenderDocument.parse(Data(contentsOf: file)))
        let plan = GenUIPlanner(document: document, traits: GenUITraits(text: nil, displayScale: 3)).plan(width: 360)
        let built = GenUINodeBuilder.build(plan, interaction: GenUIInteraction(), dark: false, runs: .reporting)
        XCTAssertEqual(built.images.count, 4)
        XCTAssertTrue(built.images.allSatisfy { $0.node.onPress == nil })
    }
}
#endif
