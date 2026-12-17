import XCTest
@testable import HappyLayout

final class ConnectToggleLayoutTests: XCTestCase {
    private let labels: [Measurable] = [.fixed(width: 90, height: 20), .fixed(width: 101.4, height: 20)]

    func testTwoEqualHalvesFourInFromTheTrack() {
        let layout = ConnectToggleLayout(width: 280, labels: labels)
        XCTAssertEqual(layout.height, 48)
        XCTAssertEqual(layout.segments, [CGRect(x: 4, y: 4, width: 136, height: 40), CGRect(x: 140, y: 4, width: 136, height: 40)])
        // Each label centred in its half, in the half's own space.
        XCTAssertEqual(layout.labels, [CGRect(x: 23, y: 10, width: 90, height: 20), CGRect(x: 17, y: 10, width: 102, height: 20)])
    }

    func testLongLabelsWrapInStackedChoicesWithRoomForTheTag() {
        let long = Measurable { CGSize(width: 300, height: $0 < 300 ? 80 : 40) }
        let layout = ConnectToggleLayout(width: 200, labels: [long, .fixed(width: 40, height: 40)], tags: [.zero, CGSize(width: 70, height: 20)])
        XCTAssertEqual(layout.height, 216)
        XCTAssertEqual(layout.segments, [CGRect(x: 4, y: 4, width: 192, height: 104), CGRect(x: 4, y: 108, width: 192, height: 104)])
        XCTAssertEqual(layout.labels, [CGRect(x: 8, y: 12, width: 176, height: 80), CGRect(x: 76, y: 32, width: 40, height: 40)])
        XCTAssertEqual(layout.tags[1], CGRect(x: 114, y: 98, width: 70, height: 20))
        XCTAssertEqual(layout.segment(at: CGPoint(x: 175, y: 107)), 0)
        XCTAssertEqual(layout.segment(at: CGPoint(x: 25, y: 108)), 1)
    }

    /// Happy Cloud's Beta sits astride the track's top edge, its end 12 in
    /// from its half's; the label keeps its place.
    func testATagSitsAstrideTheTopEdgeOverItsHalf() {
        let layout = ConnectToggleLayout(width: 280, labels: labels, tags: [.zero, CGSize(width: 43.2, height: 20)])
        XCTAssertEqual(layout.tags, [.zero, CGRect(x: 220, y: -10, width: 44, height: 20)])
        XCTAssertEqual(layout.labels, ConnectToggleLayout(width: 280, labels: labels).labels)
        XCTAssertEqual(ConnectToggleLayout(width: 280, labels: labels).tags, [.zero, .zero])
    }

    func testATouchPicksTheHalfItFallsIn() {
        let layout = ConnectToggleLayout(width: 280, labels: labels)
        XCTAssertEqual(layout.segment(at: .zero), 0)
        XCTAssertEqual(layout.segment(at: CGPoint(x: 139, y: 40)), 0)
        XCTAssertEqual(layout.segment(at: CGPoint(x: 140, y: 0)), 1)
        XCTAssertEqual(layout.segment(at: CGPoint(x: 400, y: 20)), 1)
    }
}
