import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// An item carried over the new sidebar lands in the place under it, or
/// the nearest; among rows past each row whose middle it is below, among
/// tiles in reading order; never counting itself.
final class SidebarDropLayoutTests: XCTestCase {
    /// A list widget of two rows (the second with a subtask under it), an
    /// icons widget of five tiles on two lines, an empty widget, then three
    /// recents.
    private let shown: [SidebarDropLayout.Shown] = [
        .init(kind: .row(item: "bot:a"), place: "w1", box: CGRect(x: 16, y: 0, width: 358, height: 52)),
        .init(kind: .row(item: "task:b"), place: "w1", box: CGRect(x: 16, y: 52, width: 358, height: 104)),
        .init(kind: .tiles(items: ["bot:c", "bot:d", "bot:e", "bot:f", "bot:g"]), place: "w2", box: CGRect(x: 16, y: 180, width: 358, height: 112)),
        .init(kind: .empty, place: "w3", box: CGRect(x: 16, y: 316, width: 358, height: 52)),
        .init(kind: .row(item: "bot:h"), place: nil, box: CGRect(x: 16, y: 392, width: 358, height: 52)),
        .init(kind: .row(item: "bot:i"), place: nil, box: CGRect(x: 16, y: 444, width: 358, height: 52)),
        .init(kind: .row(item: "bot:j"), place: nil, box: CGRect(x: 16, y: 496, width: 358, height: 52)),
    ]

    private func drop(_ x: CGFloat, _ y: CGFloat, _ item: String = "bot:z") -> SidebarDropLayout.Drop? {
        SidebarDropLayout.drop(center: CGPoint(x: x, y: y), item: item, shown: shown)
    }

    func testAmongRowsItGoesPastEachRowWhoseMiddleItIsBelow() {
        XCTAssertEqual(drop(100, 10), .init(place: "w1", index: 0))
        XCTAssertEqual(drop(100, 30), .init(place: "w1", index: 1))
        XCTAssertEqual(drop(100, 100), .init(place: "w1", index: 1), "above the middle of a row with a subtask")
        XCTAssertEqual(drop(100, 110), .init(place: "w1", index: 2))
        XCTAssertEqual(drop(100, 475), .init(place: nil, index: 2))
        XCTAssertEqual(drop(100, 900), .init(place: nil, index: 3), "below everything: last in the recents")
    }

    func testItsOwnRowIsNotCounted() {
        XCTAssertEqual(drop(100, 475, "bot:h"), .init(place: nil, index: 1))
        XCTAssertEqual(drop(100, 400, "bot:i"), .init(place: nil, index: 0))
    }

    func testBetweenCardsTheNearestPlaceTakesIt() {
        XCTAssertEqual(drop(100, 165), .init(place: "w1", index: 2), "nearer the list's end")
        XCTAssertEqual(drop(20, 175), .init(place: "w2", index: 0), "nearer the tiles")
        XCTAssertEqual(drop(100, 385), .init(place: nil, index: 0), "nearer the recents")
    }

    func testAmongTilesInReadingOrder() {
        // Tiles 84.5 wide with 8 between them, from x 16; lines at 180 and 240.
        XCTAssertEqual(drop(20, 200), .init(place: "w2", index: 0))
        XCTAssertEqual(drop(160, 200), .init(place: "w2", index: 2))
        XCTAssertEqual(drop(370, 200), .init(place: "w2", index: 4), "past the first line's last tile")
        XCTAssertEqual(drop(370, 260), .init(place: "w2", index: 5), "past the second line's only tile")
        XCTAssertEqual(drop(160, 200, "bot:c"), .init(place: "w2", index: 1), "its own tile not counted")
    }

    func testAnEmptyWidgetTakesItFirst() {
        XCTAssertEqual(drop(100, 340), .init(place: "w3", index: 0))
    }

    /// Among an avatars widget's large tiles, three to a line.
    func testAmongAvatarsInTheirOwnGrid() {
        let avatars: [SidebarDropLayout.Shown] = [
            .init(kind: .tiles(items: ["bot:a", "bot:b"], grid: .avatars), place: "large", box: CGRect(x: 16, y: 0, width: 358, height: 84)),
        ]
        func drop(_ x: CGFloat) -> SidebarDropLayout.Drop? { SidebarDropLayout.drop(center: CGPoint(x: x, y: 40), item: "bot:z", shown: avatars) }
        XCTAssertEqual(drop(30), .init(place: "large", index: 0))
        XCTAssertEqual(drop(150), .init(place: "large", index: 1), "past the first third's middle")
        XCTAssertEqual(drop(300), .init(place: "large", index: 2))
    }

    /// An unfolded folder's items stand in its own place between the
    /// recents' rows, which still count as one place.
    func testAFoldersRowsPartTheRecentsWhichStayOnePlace() {
        let shown: [SidebarDropLayout.Shown] = [
            .init(kind: .row(item: "bot:h"), place: nil, box: CGRect(x: 16, y: 0, width: 358, height: 52)),
            .init(kind: .row(item: "folder:f"), place: nil, box: CGRect(x: 16, y: 52, width: 358, height: 52)),
            .init(kind: .row(item: "task:a"), place: "folder:f", box: CGRect(x: 16, y: 104, width: 358, height: 52)),
            .init(kind: .row(item: "task:b"), place: "folder:f", box: CGRect(x: 16, y: 156, width: 358, height: 52)),
            .init(kind: .row(item: "bot:i"), place: nil, box: CGRect(x: 16, y: 208, width: 358, height: 52)),
        ]
        func drop(_ y: CGFloat, _ item: String = "bot:z") -> SidebarDropLayout.Drop? {
            SidebarDropLayout.drop(center: CGPoint(x: 100, y: y), item: item, shown: shown)
        }
        XCTAssertEqual(drop(60), .init(place: nil, index: 1), "before the folder's row")
        XCTAssertEqual(drop(140), .init(place: "folder:f", index: 1), "within it")
        XCTAssertEqual(drop(250), .init(place: nil, index: 3), "after the folder: the recents' rows above it count")
        XCTAssertEqual(drop(250, "task:a"), .init(place: nil, index: 3), "out of it")
        XCTAssertEqual(drop(250, "bot:h"), .init(place: nil, index: 2), "its own row not counted")
    }

    func testNothingShownNowhereToLand() {
        XCTAssertNil(SidebarDropLayout.drop(center: .zero, item: "bot:a", shown: []))
    }

    func testThePictureGoesSidewaysInsideTheView() {
        let box = CGRect(x: 16, y: 100, width: 84, height: 52)
        XCTAssertEqual(SidebarCarryLayout.sideways(box: box, grab: 20, finger: 200, width: 390), 180)
        XCTAssertEqual(SidebarCarryLayout.sideways(box: box, grab: 20, finger: 5, width: 390), 0)
        XCTAssertEqual(SidebarCarryLayout.sideways(box: box, grab: 20, finger: 400, width: 390), 306)
    }
}
