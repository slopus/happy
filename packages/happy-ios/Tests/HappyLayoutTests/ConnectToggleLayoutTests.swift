import XCTest
@testable import HappyLayout

final class ConnectToggleLayoutTests: XCTestCase {
    func testTwoEqualHalvesFourInFromTheTrack() {
        let layout = ConnectToggleLayout(width: 280, labels: [CGSize(width: 90, height: 20), CGSize(width: 101.4, height: 20)])
        XCTAssertEqual(layout.segments, [CGRect(x: 4, y: 4, width: 136, height: 40), CGRect(x: 140, y: 4, width: 136, height: 40)])
        // Each label centred in its half, in the half's own space.
        XCTAssertEqual(layout.labels, [CGRect(x: 23, y: 10, width: 90, height: 20), CGRect(x: 17, y: 10, width: 102, height: 20)])
    }

    func testALongLabelIsCutToItsHalf() {
        let layout = ConnectToggleLayout(width: 200, labels: [CGSize(width: 300, height: 20), CGSize(width: 40, height: 20)])
        XCTAssertEqual(layout.labels[0].width, 96 - 24)
        XCTAssertEqual(layout.labels[0].minX, 12)
    }

    /// Happy Cloud's Beta sits astride the track's top edge, its end 12 in
    /// from its half's; the label keeps its place.
    func testATagSitsAstrideTheTopEdgeOverItsHalf() {
        let labels = [CGSize(width: 90, height: 20), CGSize(width: 101.4, height: 20)]
        let layout = ConnectToggleLayout(width: 280, labels: labels, tags: [.zero, CGSize(width: 43.2, height: 20)])
        XCTAssertEqual(layout.tags, [.zero, CGRect(x: 220, y: -10, width: 44, height: 20)])
        XCTAssertEqual(layout.labels, ConnectToggleLayout(width: 280, labels: labels).labels)
        XCTAssertEqual(ConnectToggleLayout(width: 280, labels: labels).tags, [.zero, .zero])
    }

    func testATouchPicksTheHalfItFallsIn() {
        let layout = ConnectToggleLayout(width: 280, labels: [.zero, .zero])
        XCTAssertEqual(layout.segment(at: 0), 0)
        XCTAssertEqual(layout.segment(at: 139), 0)
        XCTAssertEqual(layout.segment(at: 140), 1)
        XCTAssertEqual(layout.segment(at: 400), 1)
    }
}
