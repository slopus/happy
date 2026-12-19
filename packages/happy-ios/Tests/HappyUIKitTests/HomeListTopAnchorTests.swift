#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import UltraView
import XCTest

@MainActor
private final class RowCapture: HomeUltraListView {
    var latest: [HomeUltraRow]?
    override func apply(rows: [HomeUltraRow]? = nil, top: CGFloat, bottom: CGFloat, archiveToggle: Bool = false) {
        if let rows { latest = rows }
    }
    override func deactivate() {}
}

/// Archiving the first live session moves its row down to the
/// archive; a list resting on its top keeps its first row under the header
/// instead of following the moved row.
@MainActor
final class HomeListTopAnchorTests: XCTestCase {
    override func setUp() { super.setUp(); LegacyFonts.registerBundledFonts() }

    private func wait(_ what: String, _ condition: () -> Bool) async {
        for _ in 0..<400 where !condition() {
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertTrue(condition(), what)
    }

    /// `count` sessions, with the archive toggle before session `toggleAt`.
    private func makeRows(_ count: Int, toggleAt: Int? = nil) async throws -> [HomeUltraRow] {
        let environment = await HomeTextEnvironment.make(.init(scale: .standard, displayScale: 3))
        let capture = RowCapture()
        let adapter = HomeUltraListAdapter(view: capture, pictures: nil)
        let sessions = (0..<count).map { HomeRowMeasurerTests.session("s\($0)", workspace: nil) }
        var ids: [HomeListRow.ID] = sessions.map { .session($0.id) }
        var items: [HomeListRow] = sessions.map { .flat(.session($0)) }
        if let toggleAt { ids.insert(.archiveToggle, at: toggleAt); items.insert(.flat(.archiveToggle(hidden: false)), at: toggleAt) }
        adapter.update(.init(model: HomeListModel(ids: ids, rows: items, avatarStyle: .gradient, avatarMonochrome: false, grouped: false, offline: nil), width: 402, environment: environment, dark: false, selected: nil))
        await wait("rows prepared") { capture.latest?.count == ids.count }
        adapter.deactivate()
        return try XCTUnwrap(capture.latest)
    }

    /// Scrolled so the sixth row is the first below the header, that row
    /// leaves (to the archive at the end, or gone): the row above keeps its
    /// place and the one below takes the leaving row's.
    private func checkScrolledLeave(moves: Bool) async throws {
        let rows = try await makeRows(24)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let view = HomeUltraListView()
        view.frame = window.bounds
        window.addSubview(view); window.isHidden = false
        view.layoutIfNeeded()
        let top: CGFloat = 120
        view.apply(rows: rows, top: top, bottom: 100)
        await wait("first row on screen") { view.list.settledFrame(at: 0) != nil }
        view.list.scrollTo(ListScrollTarget(index: 5, pointOffset: 0), transition: .immediate)
        await wait("scrolled to the sixth row") { view.list.settledFrame(at: 5).map { abs($0.minY - top) < 0.5 } == true }
        let above = try XCTUnwrap(view.list.settledFrame(at: 4))
        let leaving = try XCTUnwrap(view.list.settledFrame(at: 5))

        var next = rows; let gone = next.remove(at: 5)
        if moves { next.append(gone) }
        view.apply(rows: next, top: top, bottom: 100)
        await wait("pass applied") { view.list.items.count == next.count && view.list.items[5].identity == rows[6].identity }
        await wait("settled") { view.list.settledFrame(at: 5) != nil }
        XCTAssertEqual(try XCTUnwrap(view.list.settledFrame(at: 4)).minY, above.minY, accuracy: 0.5, "the row above holds")
        XCTAssertEqual(try XCTUnwrap(view.list.settledFrame(at: 5)).minY, leaving.minY, accuracy: 0.5, "the row below closes the gap")
        window.isHidden = true
    }

    private func showList(_ rows: [HomeUltraRow], top: CGFloat) async -> (UIWindow, HomeUltraListView) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let view = HomeUltraListView()
        view.frame = window.bounds
        window.addSubview(view); window.isHidden = false
        view.layoutIfNeeded()
        view.apply(rows: rows, top: top, bottom: 100)
        await wait("first row on screen") { view.list.settledFrame(at: 0) != nil }
        return (window, view)
    }

    /// Two live sessions archived in one update keep each other as
    /// neighbors, but cross the toggle: still moved.
    func testScrolledTwoRowArchiveKeepsTheRowsAround() async throws {
        let rows = try await makeRows(24, toggleAt: 12)
        let top: CGFloat = 120
        let (window, view) = await showList(rows, top: top)
        view.list.scrollTo(ListScrollTarget(index: 5, pointOffset: 0), transition: .immediate)
        await wait("scrolled to the sixth row") { view.list.settledFrame(at: 5).map { abs($0.minY - top) < 0.5 } == true }
        let above = try XCTUnwrap(view.list.settledFrame(at: 4))
        let leaving = try XCTUnwrap(view.list.settledFrame(at: 5))
        // s5 and s6 go from the live rows to just below the toggle.
        var next = rows; let pair = Array(next[5...6]); next.removeSubrange(5...6)
        let toggle = try XCTUnwrap(next.firstIndex { $0.identity == HomeListRow.ID.archiveToggle.ultraIdentity })
        next.insert(contentsOf: pair, at: toggle + 1)
        view.apply(rows: next, top: top, bottom: 100)
        await wait("pass applied") { view.list.items.count == next.count && view.list.items[5].identity == rows[7].identity }
        await wait("settled") { view.list.settledFrame(at: 5) != nil }
        XCTAssertEqual(try XCTUnwrap(view.list.settledFrame(at: 4)).minY, above.minY, accuracy: 0.5, "the row above holds")
        XCTAssertEqual(try XCTUnwrap(view.list.settledFrame(at: 5)).minY, leaving.minY, accuracy: 0.5, "the row below closes the gap")
        window.isHidden = true
    }

    /// A fraction off its top, UltraView doesn't pin the list to its top,
    /// so the first row's move is held like any scrolled one.
    func testAFractionOffTheTopStillKeepsTheListInPlace() async throws {
        let rows = try await makeRows(12)
        let top: CGFloat = 120
        let (window, view) = await showList(rows, top: top)
        view.list.scrollTo(ListScrollTarget(index: 0, pointOffset: -0.25), transition: .immediate)
        await wait("a fraction off the top") { view.list.settledFrame(at: 0).map { abs($0.minY - (top - 0.25)) < 0.01 } == true }
        view.apply(rows: Array(rows.dropFirst()) + [rows[0]], top: top, bottom: 100)
        await wait("moved pass applied") { view.list.items.first?.identity == rows[1].identity }
        await wait("settled") { view.list.settledFrame(at: 0) != nil }
        XCTAssertEqual(try XCTUnwrap(view.list.settledFrame(at: 0)).minY, top, accuracy: 0.5, "the next row takes the first one's place")
        window.isHidden = true
    }

    func testScrolledArchiveMoveKeepsTheRowsAround() async throws { try await checkScrolledLeave(moves: true) }
    func testScrolledArchiveRemovalKeepsTheRowsAround() async throws { try await checkScrolledLeave(moves: false) }

    func testMovingTheFirstRowAwayKeepsTheListOnItsTop() async throws {
        let rows = try await makeRows(12)

        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let view = HomeUltraListView()
        view.frame = window.bounds
        window.addSubview(view); window.isHidden = false
        view.layoutIfNeeded()
        let top: CGFloat = 120
        view.apply(rows: rows, top: top, bottom: 100)
        await wait("first row on screen") { view.list.settledFrame(at: 0) != nil }
        XCTAssertEqual(view.list.settledFrame(at: 0)!.minY, top, accuracy: 0.5)

        // The first session leaves for the archive at the end.
        view.apply(rows: Array(rows.dropFirst()) + [rows[0]], top: top, bottom: 100)
        await wait("moved pass applied") { view.list.items.first?.identity == rows[1].identity }
        let first = try XCTUnwrap(view.list.settledFrame(at: 0))
        XCTAssertEqual(first.minY, top, accuracy: 0.5, "the list must stay on its top, not follow the moved row")
        window.isHidden = true
    }
}
#endif
