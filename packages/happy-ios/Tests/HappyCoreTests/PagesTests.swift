import XCTest
import HappyWire
@testable import HappyCore

final class PagesTests: XCTestCase {
    private let tree = PagesTree(revision: 4, nodes: [
        .init(artifactId: "a", parentId: nil),
        .init(artifactId: "b", parentId: "a"),
        .init(artifactId: "c", parentId: "b"),
        .init(artifactId: "d", parentId: nil),
        .init(artifactId: "e", parentId: "a"),
    ])

    func testTheTreeIsRowsDepthFirstUnderAHeading() {
        let artifacts = ["a": PageArtifact(title: "Handbook", type: "rich_document"), "b": PageArtifact(title: "Onboarding", type: "rich_document"),
                         "c": PageArtifact(title: "Board", type: "todo"), "d": PageArtifact(title: "", type: "html"), "e": PageArtifact(title: "Dates", type: "calendar")]
        let rows = Pages.rows(tree, artifacts: artifacts)
        XCTAssertEqual(rows.map(\.label), ["Pages", "Handbook", "Onboarding", "Board", "Dates", "Untitled"])
        XCTAssertEqual(rows.dropFirst().map(\.depth), [0, 1, 2, 1, 0])
        XCTAssertEqual(rows[3].mark, .glyph("tasks"))
        XCTAssertEqual(rows[1].artifactId, "a")
        XCTAssertEqual(rows[1].targetKind, "page")
    }

    func testADeletedPagesChildrenMoveUpToItsNearestListedAncestor() {
        let artifacts = ["a": PageArtifact(title: "Handbook", type: nil), "b": PageArtifact(title: "Gone", type: nil, deleted: true),
                         "c": PageArtifact(title: "Board", type: "todo"), "d": PageArtifact(title: "Notes", type: nil)]
        let rows = Pages.rows(tree, artifacts: artifacts)
        // "e" isn't read yet: left out until it is.
        XCTAssertEqual(rows.map(\.label), ["Pages", "Handbook", "Board", "Notes"])
        XCTAssertEqual(rows.dropFirst().map(\.depth), [0, 1, 0])
        XCTAssertEqual(Pages.missing(tree, artifacts: artifacts), ["e"])
    }

    func testAnEmptyTreeIsItsHeadingAloneForTheFirstPage() {
        let empty = Pages.rows(PagesTree(revision: 1, nodes: []), artifacts: [:])
        XCTAssertEqual(empty.map(\.id), [Pages.headingId])
        XCTAssertEqual(empty.first?.add, .page)
        XCTAssertEqual(Pages.rows(nil, artifacts: [:]), [])
        XCTAssertEqual(Pages.last(under: nil, in: tree), tree.nodes.last { $0.parentId == nil }?.artifactId)
        XCTAssertNil(Pages.last(under: nil, in: PagesTree(revision: 1, nodes: [])))
    }

    func testTheBootstrapsTreeIsRead() throws {
        let json = #"{"revision": 7, "nodes": [{"artifactId": "a", "parentId": null, "addedBy": "u", "addedAt": 1}, {"bad": true}]}"#
        let tree = try JSONDecoder().decode(PagesTree.self, from: Data(json.utf8))
        XCTAssertEqual(tree, PagesTree(revision: 7, nodes: [.init(artifactId: "a", parentId: nil)]))
    }
}
