#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// Carrying in the new sidebar, frame by frame, as the display shows it
/// (`SidebarArranger`): near the pins no row moves until the finger lets
/// go; nothing the finger isn't holding ever jumps; the picture follows the
/// finger and changes form without a cut; and once it lands nothing moves,
/// whatever home answers and whenever.
@MainActor
final class HostedSidebarArrangeTests: XCTestCase {
    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    // MARK: A home

    /// The list with a layout under it that answers a change as home does:
    /// at once with the change laid over it, and again once the server has it.
    @MainActor private final class Home {
        let window: UIWindow
        let list: SidebarList
        var layout: SidebarArrangement
        var changes: [SidebarArrangementRows.Change] = []
        let rows: [Row]
        /// Home hears of the change this much later.
        var answers: [Double] = [0.03, 0.5]
        var refuses = false

        init(window: UIWindow, list: SidebarList, layout: SidebarArrangement, rows: [Row]) {
            self.window = window
            self.list = list
            self.layout = layout
            self.rows = rows
        }

        var drawn: [Row] { SidebarArrangementRows.make(rows, space: layout.spaces[0], folders: layout.folders) }
        var space: SidebarArrangement.Space { layout.spaces[0] }

        func take(_ change: SidebarArrangementRows.Change) {
            changes.append(change)
            guard !refuses else { return }
            let id = layout.spaces[0].id
            let ops: [SidebarArrangement.Op] = switch change {
            case .item(let item, let place, let after):
                place.flatMap(SidebarArrangement.folderId).map { [.folderItemMove(spaceId: id, folderId: $0, item: item, after: after)] }
                    ?? [.itemMove(spaceId: id, item: item, widgetId: place, after: after)]
            case .apart(let item, let kind, let after, let widgetId):
                [.widgetCreate(spaceId: id, widgetId: widgetId, kind: kind, afterWidgetId: after), .itemMove(spaceId: id, item: item, widgetId: widgetId, after: .first)]
            case .widget(let widgetId, let after): [.widgetMove(spaceId: id, widgetId: widgetId, afterWidgetId: after)]
            }
            let held = Set(layout.spaces[0].widgets.filter { !$0.items.isEmpty }.map(\.id))
            for op in ops { layout = layout.applying(op) }
            for widget in layout.spaces[0].widgets where widget.items.isEmpty && held.contains(widget.id) {
                layout = layout.applying(.widgetRemove(spaceId: id, widgetId: widget.id))
            }
            let drawn = drawn
            for wait in answers {
                Task { @MainActor in
                    try? await Task.sleep(for: .seconds(wait))
                    self.list.apply(drawn)
                }
            }
        }
    }

    private static func task(_ id: String, _ label: String) -> Row {
        var row = Row(id: "task:\(id)", nodeId: "task:\(id)", kind: .space, label: label, mark: .placeholder(seed: id), agentId: "a-\(id)", targetKind: "task")
        row.targetId = id
        return row
    }

    private static func home(widgets: [SidebarArrangement.Widget], recents: [String], folders: [SidebarArrangement.Folder] = [], in test: XCTestCase) async throws -> Home {
        let names = ["a": "Fix login crash", "b": "Weekly notes", "c": "Research", "d": "Release", "e": "Billing", "f": "Design review", "g": "Quarterly report", "h": "Landing page copy",
                     "i": "Onboarding emails", "j": "A much longer title that runs well past the end of a short row", "k": "Metrics", "l": "Support inbox"]
        var rows: [Row] = []
        for id in names.keys.sorted() {
            rows.append(task(id, names[id]!))
            if id == "i" { rows.append(Row(id: "session:i1", nodeId: "session:i1", kind: .session, depth: 1, label: "Draft the first email", agentId: "a-i1")) }
        }
        let layout = SidebarArrangement(spaces: [.init(id: "home", name: "Home", widgets: widgets, recents: recents)], revision: 1, folders: folders)
        let scene = try await hostedActiveScene()
        let root = UIViewController()
        root.view.backgroundColor = UIColor(Palette.groupedGround)
        let window = hostedKeyWindow(in: scene, root: root)
        test.addTeardownBlock { @MainActor in window.isHidden = true }
        // As wide as a phone's home or an iPad's sidebar, never the whole of
        // an iPad's window: a tile grows out of the row's width.
        var bounds = root.view.bounds
        bounds.size.width = min(bounds.width, 402)
        let list = SidebarList(frame: bounds)
        root.view.addSubview(list)
        list.setInsets(UIEdgeInsets(top: 60, left: 0, bottom: 34, right: 0), indicator: .zero, keepsTop: true)
        list.layoutIfNeeded()
        let home = Home(window: window, list: list, layout: layout, rows: rows)
        list.onArrange = { [weak home] in home?.take($0) }
        list.apply(home.drawn)
        await list.settle()
        try await Task.sleep(for: .seconds(0.3))
        return home
    }

    private static func usual(in test: XCTestCase) async throws -> Home {
        try await home(widgets: [
            .init(id: "pins", kind: .list, items: ["task:a", "task:b"]),
            .init(id: "icons", kind: .icons, items: ["task:c", "task:d", "task:e"]),
            .init(id: "large", kind: .avatars, items: ["task:f"]),
        ], recents: ["task:g", "task:h", "task:i", "task:j", "task:k", "task:l"], in: test)
    }

    // MARK: A finger

    private struct Frame {
        var time: CFTimeInterval
        /// When it was read. An animation is read where it is at that
        /// moment: a tick that comes late reads it further along.
        var read: CFTimeInterval
        var finger: CGPoint
        var picture: CGRect?
        /// Each row and tile the list draws, where it is on the display.
        var rows: [String: CGRect]
        var released: Bool
        /// The row the empty place of what is carried hides, and how much of it.
        var covered: (id: String, by: CGFloat)?
        /// How far a large tile's name is from under its picture, at most.
        var astray: CGFloat = 0
    }

    /// Where `box`, in `view`, is on the display now.
    private static func place(_ view: UIView, _ box: CGRect, in window: UIWindow) -> CGRect {
        guard let shown = view.layer.presentation() else { return .null }
        return shown.convert(box, to: window.layer.presentation() ?? window.layer)
    }

    private static func rows(_ home: Home) -> [String: CGRect] {
        var rows: [String: CGRect] = [:]
        for view in home.list.mountedViews where !view.isCarried && view.window != nil {
            // Its card, which glides in the slot the list glides.
            let card = view.subviews[0]
            rows[view.row.id] = place(card, card.bounds, in: home.window)
        }
        for view in home.list.tilesViews where view.window != nil {
            for (tile, row) in zip(view.tileViews, view.rows) where row.arranged?.item != view.carried || view.carried == nil {
                rows["tile:\(row.id)"] = place(tile, tile.bounds, in: home.window)
            }
        }
        return rows
    }

    /// How much of a row's height the carried one's empty place is drawn over.
    private static func covered(_ home: Home) -> (id: String, by: CGFloat)? {
        let views = home.list.mountedViews.filter { $0.window != nil }
        var most: (id: String, by: CGFloat)?
        for empty in views where empty.isCarried && empty.drawsPlace {
            let box = place(empty.subviews[0], empty.subviews[0].bounds, in: home.window)
            guard !box.isNull, let above = empty.superview?.subviews.firstIndex(of: empty) else { continue }
            for view in views where !view.isCarried && view.superview === empty.superview {
                let under = empty.layer.zPosition > view.layer.zPosition || empty.layer.zPosition == view.layer.zPosition && above > view.superview!.subviews.firstIndex(of: view)!
                guard under else { continue }
                let shared = box.intersection(place(view.subviews[0], view.subviews[0].bounds, in: home.window))
                if !shared.isNull, shared.height > most?.by ?? 0 { most = (view.row.id, shared.height) }
            }
        }
        return most
    }

    /// Plays a finger down `legs` (a point, and how long it takes to reach
    /// it), lets go at the end and watches a while; every display frame.
    @MainActor private final class Finger: NSObject {
        let home: Home
        let legs: [(to: CGPoint, takes: Double)]
        let handle: Bool
        let watches: Double
        private(set) var frames: [Frame] = []
        private var link: CADisplayLink?
        private var began: CFTimeInterval = 0
        private var released: CFTimeInterval?
        private var done: CheckedContinuation<Void, Never>?
        private var point: CGPoint

        init(_ home: Home, from start: CGPoint, legs: [(to: CGPoint, takes: Double)], handle: Bool, watches: Double) {
            self.home = home
            self.legs = legs
            self.handle = handle
            self.watches = watches
            point = start
            super.init()
            self.start = start
        }
        private var start = CGPoint.zero

        func play() async {
            await withCheckedContinuation { done in
                self.done = done
                let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
                link.add(to: .main, forMode: .common)
                self.link = link
            }
        }

        @objc private func tick(_ link: CADisplayLink) {
            if began == 0 { began = link.timestamp }
            let uncommitted = home.list.list.loadedItemViews.contains { hostedUncommitted($0.layer) }
            let early = HostedSidebarArrangeTests.rows(home), stamp = link.timestamp - began
            let observer = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, false, 2_000_001) { [home] _, _ in
                MainActor.assumeIsolated {
                    let late = HostedSidebarArrangeTests.rows(home)
                    for (id, box) in late { if let was = early[id], abs(was.minY - box.minY) > 8 { print("DBGR \(String(format: "%.3f", stamp)) \(id) before=\(was.minY) after=\(box.minY) uncommitted=\(uncommitted)") } }
                }
            }
            CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
            if !uncommitted {
                let picture = home.list.arranger.picture.map { HostedSidebarArrangeTests.place($0, $0.bounds, in: home.window) }
                frames.append(Frame(time: link.timestamp, read: CACurrentMediaTime(), finger: point, picture: picture, rows: HostedSidebarArrangeTests.rows(home), released: released != nil, covered: HostedSidebarArrangeTests.covered(home),
                                    astray: home.list.tilesViews.flatMap(\.tileViews).map(\.nameAstray).max() ?? 0))
            }
            if let released {
                if link.timestamp - released > watches {
                    link.invalidate()
                    done?.resume()
                    done = nil
                }
                return
            }
            var left = link.timestamp - began, from = start
            for leg in legs {
                if left < leg.takes {
                    let part = left / leg.takes
                    point = CGPoint(x: from.x + (leg.to.x - from.x) * part, y: from.y + (leg.to.y - from.y) * part)
                    send(.changed)
                    return
                }
                left -= leg.takes
                from = leg.to
            }
            point = from
            send(.changed)
            send(.ended)
            released = link.timestamp
        }

        private func send(_ state: UIGestureRecognizer.State) {
            if handle { home.list.arranger.followHandle(state, at: point) } else { home.list.arranger.follow(state, at: point) }
        }
    }

    private func middle(_ id: String, _ home: Home, dx: CGFloat = 0.5, dy: CGFloat = 0.5) throws -> CGPoint {
        let box: CGRect
        if let view = home.list.view(for: id) {
            box = view.convert(view.box, to: home.list)
        } else {
            box = try XCTUnwrap(home.list.tilesViews.lazy.compactMap { view in view.index(of: id).flatMap { view.tile(at: $0, in: home.list)?.frame } }.first, id)
        }
        return CGPoint(x: box.minX + box.width * dx, y: box.minY + box.height * dy)
    }

    private func carry(_ id: String, _ home: Home, legs: [(CGPoint, Double)], watches: Double = 1.4) async throws -> [Frame] {
        let start = try middle(id, home, dx: 0.35)
        if let view = home.list.view(for: id) {
            home.list.openHold(view, at: start)
        } else {
            let view = try XCTUnwrap(home.list.tilesViews.first { $0.index(of: id) != nil })
            home.list.openTileHold(view, index: view.index(of: id)!, at: start)
        }
        let finger = Finger(home, from: start, legs: legs.map { (to: $0.0, takes: $0.1) }, handle: false, watches: watches)
        await finger.play()
        return finger.frames
    }

    // MARK: Reading the frames

    /// Nothing the finger isn't holding jumps, from frame to frame; the
    /// picture never does, past what the finger moved.
    private func assertContinuous(_ frames: [Frame], _ name: String, file: StaticString = #filePath, line: UInt = #line) {
        var row: (far: CGFloat, id: String, at: Double) = (0, "", 0), picture: (far: CGFloat, at: Double) = (0, 0), gone: Set<String> = []
        guard let first = frames.first else { return XCTFail("no frames", file: file, line: line) }
        for (was, now) in zip(frames, frames.dropFirst()) {
            let steps = max(1, CGFloat(max(now.time - was.time, now.read - was.read) * 60))
            for (id, box) in now.rows {
                guard let before = was.rows[id], !before.isNull, !box.isNull else { continue }
                let far = max(abs(box.minY - before.minY), abs(box.minX - before.minX)) / steps
                if far > row.far { row = (far, id, now.time - first.time) }
            }
            for id in was.rows.keys where now.rows[id] == nil && !now.released { gone.insert(id) }
            if let before = was.picture, let box = now.picture, !before.isNull, !box.isNull {
                let far = max(abs(box.midX - before.midX) - abs(now.finger.x - was.finger.x), abs(box.midY - before.midY) - abs(now.finger.y - was.finger.y),
                              abs(box.width - before.width) * 0.6, abs(box.height - before.height)) / steps
                if far > picture.far { picture = (far, now.time - first.time) }
            }
        }
        // Only the frame a picture appears in, before it is ever drawn, has no place.
        let unplaced = frames.indices.filter { frames[$0].picture?.isNull == true }
        XCTAssertLessThan(unplaced.count, 3, "\(name): the picture had no place at \(unplaced)", file: file, line: line)
        print("ARRANGE \(name): frames \(frames.count), unplaced \(unplaced), a row's most \(row), the picture's most \(picture), gone \(gone)")
        if row.far > 13 {
            let series = frames.filter { abs($0.time - first.time - row.at) < 0.15 }.map { frame in
                String(format: "%.3f:%.1f", frame.time - first.time, frame.rows[row.id].map { Double(id(row.id) ? $0.minX : $0.minY) } ?? -1)
            }
            print("ARRANGE \(name) SERIES \(row.id) \(series.joined(separator: " "))")
        }
        let hidden = frames.filter { $0.covered?.by ?? 0 > 1.5 }
        XCTAssertTrue(hidden.isEmpty, "\(name): \(hidden.count) frames with a row hidden by the empty place: \(hidden.prefix(4).map { ($0.time - first.time, $0.covered!) })", file: file, line: line)
        let astray = frames.filter { $0.astray > 1 }
        XCTAssertTrue(astray.isEmpty, "\(name): \(astray.count) frames with a name off its picture, by \(astray.map(\.astray).max() ?? 0)", file: file, line: line)
        // The list's curve over one row's height, and a picture's whole change of form, stay under these.
        XCTAssertLessThan(row.far, 13, "\(name): \(row.id) jumped at \(row.at)", file: file, line: line)
        if picture.far > 28 {
            let series = frames.filter { abs($0.time - first.time - picture.at) < 0.1 }.map { frame in
                String(format: "%.3f:%.0f,%.0f %.0fx%.0f f%.0f,%.0f%@", frame.time - first.time, frame.picture?.midX ?? -1, frame.picture?.midY ?? -1, frame.picture?.width ?? -1, frame.picture?.height ?? -1, frame.finger.x, frame.finger.y, frame.released ? " up" : "")
            }
            print("ARRANGE \(name) PICTURE \(series.joined(separator: " | "))")
        }
        XCTAssertLessThan(picture.far, 45, "\(name): the picture jumped at \(picture.at)", file: file, line: line)
    }

    private func id(_ id: String) -> Bool { id.hasPrefix("tile:") }

    /// Every row stands where it stood, in the frames the finger is down.
    private func assertStill(_ frames: [Frame], _ name: String, file: StaticString = #filePath, line: UInt = #line) {
        guard let first = frames.first else { return XCTFail("no frames", file: file, line: line) }
        for frame in frames where !frame.released {
            for (id, box) in frame.rows {
                guard let before = first.rows[id] else { continue }
                XCTAssertEqual(box.minY, before.minY, accuracy: 0.5, "\(name): \(id) moved at \(frame.time - first.time)", file: file, line: line)
                if abs(box.minY - before.minY) > 0.5 { return }
            }
        }
    }

    /// Nothing moves once it has landed.
    private func assertRests(_ frames: [Frame], _ name: String, file: StaticString = #filePath, line: UInt = #line) {
        guard let landed = frames.lastIndex(where: { $0.picture != nil }), landed + 1 < frames.count, let last = frames.last else { return XCTFail("\(name): it never landed", file: file, line: line) }
        let released = frames.first { $0.released }!.time
        print("ARRANGE \(name): landed \(frames[landed].time - released) after it was let go")
        XCTAssertLessThan(frames[landed].time - released, 0.75, name, file: file, line: line)
        for frame in frames[(landed + 1)...] {
            XCTAssertEqual(Set(frame.rows.keys), Set(last.rows.keys), "\(name): a row came or went after it landed", file: file, line: line)
            for (id, box) in frame.rows {
                guard let end = last.rows[id] else { continue }
                XCTAssertEqual(box.minY, end.minY, accuracy: 0.5, "\(name): \(id) moved after it landed", file: file, line: line)
                XCTAssertEqual(box.minX, end.minX, accuracy: 0.5, "\(name): \(id) moved after it landed", file: file, line: line)
                if abs(box.minY - end.minY) > 0.5 { return }
            }
        }
    }

    /// The picture came down exactly where its row or tile then stands.
    private func assertLandsOn(_ id: String, _ frames: [Frame], _ name: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let picture = try XCTUnwrap(frames.last { $0.picture != nil }?.picture, file: file, line: line)
        let place = try XCTUnwrap(frames.last?.rows[id] ?? frames.last?.rows["tile:\(id)"], "\(name): \(id) isn't drawn", file: file, line: line)
        XCTAssertEqual(picture.midX, place.midX, accuracy: 1, name, file: file, line: line)
        XCTAssertEqual(picture.midY, place.midY, accuracy: 1, name, file: file, line: line)
        XCTAssertEqual(picture.width, place.width, accuracy: 1.5, name, file: file, line: line)
        XCTAssertEqual(picture.height, place.height, accuracy: 1.5, name, file: file, line: line)
    }

    // MARK: Tests

    func testARecentIsPinnedAtTheLineAndNothingMovesUntilItIs() async throws {
        let home = try await Self.usual(in: self)
        let above = try middle("task:b", home, dx: 0.35, dy: 0.05)
        let frames = try await carry("task:h", home, legs: [(above, 0.7), (above, 0.4)])
        XCTAssertEqual(home.space.widgets[0].items, ["task:a", "task:h", "task:b"])
        assertContinuous(frames, "pin")
        assertRests(frames, "pin")
        try assertLandsOn("task:h", frames, "pin")
        // The recents part while it passes them; the pins never do.
        let pins = ["task:a", "task:b", "tile:task:c", "tile:task:d", "tile:task:e", "tile:task:f"]
        assertStill(frames.map { frame in
            var frame = frame
            frame.rows = frame.rows.filter { pins.contains($0.key) }
            return frame
        }, "pin")
    }

    func testMovingRightPicksASmallIconALargeAvatarAndASectionOfItsOwn() async throws {
        for (form, kind) in [(0, "icons"), (1, "large"), (2, "apart")] {
            let home = try await Self.usual(in: self)
            let line = try middle("task:b", home, dx: 0.35, dy: 0.02)
            // The forms stand against the cards' far side, in this order.
            typealias M = SidebarLandingLayout.Metrics
            let right = home.list.bounds.width - GroupedSidebarMetrics.side - M.formInset
            let xs = [right - M.iconWidth * 1.5 - M.avatarWidth - 2 * M.formGap, right - M.iconWidth - M.formGap - M.avatarWidth / 2, right - M.iconWidth / 2]
            let on = CGPoint(x: xs[form], y: line.y)
            let frames = try await carry("task:h", home, legs: [(line, 0.6), (line, 0.3), (on, 0.4), (on, 0.4)])
            let items = home.space.widgets.map(\.items)
            switch kind {
            case "icons": XCTAssertEqual(items, [["task:a", "task:b"], ["task:c", "task:d", "task:e", "task:h"], ["task:f"]])
            case "large": XCTAssertEqual(items, [["task:a", "task:b"], ["task:c", "task:d", "task:e"], ["task:f", "task:h"]])
            default:
                XCTAssertEqual(items.count, 4)
                XCTAssertTrue(items.contains(["task:h"]) && items.contains(["task:a", "task:b"]), "\(items)")
            }
            assertContinuous(frames, "form \(kind)")
            assertRests(frames, "form \(kind)")
            try assertLandsOn("task:h", frames, "form \(kind)")
        }
    }

    func testTilesMoveBetweenGridsAndDownIntoTheList() async throws {
        // A large avatar among the small icons.
        var home = try await Self.usual(in: self)
        var to = try middle("task:c", home, dx: 0.9)
        var frames = try await carry("task:f", home, legs: [(to, 0.6), (to, 0.3)])
        XCTAssertEqual(home.space.widgets.map(\.items), [["task:a", "task:b"], ["task:c", "task:f", "task:d", "task:e"]])
        assertContinuous(frames, "large to small")
        assertRests(frames, "large to small")
        try assertLandsOn("task:f", frames, "large to small")
        // A small icon among the large.
        home = try await Self.usual(in: self)
        to = try middle("task:f", home, dx: 0.9)
        frames = try await carry("task:d", home, legs: [(to, 0.6), (to, 0.3)])
        XCTAssertEqual(home.space.widgets.map(\.items), [["task:a", "task:b"], ["task:c", "task:e"], ["task:f", "task:d"]])
        assertContinuous(frames, "small to large")
        assertRests(frames, "small to large")
        try assertLandsOn("task:d", frames, "small to large")
        // Out into the recents: unpinned.
        home = try await Self.usual(in: self)
        to = try middle("task:i", home, dx: 0.35, dy: 0.02)
        frames = try await carry("task:d", home, legs: [(to, 0.7), (to, 0.3)])
        XCTAssertEqual(home.space.widgets.map(\.items), [["task:a", "task:b"], ["task:c", "task:e"], ["task:f"]])
        XCTAssertEqual(Array(home.space.recents.prefix(4)), ["task:g", "task:h", "task:d", "task:i"])
        assertContinuous(frames, "unpin")
        assertRests(frames, "unpin")
        assertStill(frames, "unpin")
        try assertLandsOn("task:d", frames, "unpin")
    }

    func testARecentMovesAmongTheRecentsAndARowWithSubtasksGoesWhole() async throws {
        let home = try await Self.usual(in: self)
        let down = try middle("task:k", home, dx: 0.35, dy: 0.9)
        let back = try middle("task:h", home, dx: 0.35, dy: 0.2)
        let frames = try await carry("task:i", home, legs: [(down, 0.7), (down, 0.3), (back, 0.7), (back, 0.4)])
        XCTAssertEqual(Array(home.space.recents.prefix(4)), ["task:g", "task:i", "task:h", "task:j"])
        assertContinuous(frames, "recents")
        assertRests(frames, "recents")
    }

    func testAWholeSectionMovesByItsHandle() async throws {
        let home = try await Self.usual(in: self)
        let view = try XCTUnwrap(home.list.tilesViews.first { $0.index(of: "task:c") != nil })
        let handle = try XCTUnwrap(view.item.entry.handle, "no handle over the icons")
        let start = view.convert(CGPoint(x: handle.midX, y: handle.midY), to: home.list)
        let top = try middle("task:a", home, dy: 0)
        home.list.arranger.followHandle(.began, at: start)
        XCTAssertNotNil(home.list.arranger.picture, "the handle didn't lift it")
        let finger = Finger(home, from: start, legs: [(to: CGPoint(x: start.x, y: top.y - 10), takes: 0.6), (to: CGPoint(x: start.x, y: top.y - 10), takes: 0.3)], handle: true, watches: 1.4)
        await finger.play()
        XCTAssertEqual(home.space.widgets.map(\.id), ["icons", "pins", "large"])
        assertStill(finger.frames, "section")
        assertContinuous(finger.frames, "section")
        assertRests(finger.frames, "section")
    }

    /// The middle of a folder's row takes it in, without a row moving; its
    /// edges land beside it.
    func testOnlyTheMiddleOfAFolderTakesItIn() async throws {
        for (at, joins) in [(CGFloat(0.5), true), (0.12, false)] {
            let home = try await Self.home(widgets: [.init(id: "pins", kind: .list, items: ["task:a", "folder:x", "task:b"])], recents: ["task:g", "task:h", "task:i"],
                                           folders: [.init(id: "x", name: "Launch", items: ["task:c"])], in: self)
            let to = try middle("folder:x", home, dx: 0.35, dy: at)
            let frames = try await carry("task:h", home, legs: [(to, 0.6), (to, 0.3)])
            XCTAssertEqual(home.layout.folders[0].items.contains("task:h"), joins, "at \(at): \(home.changes)")
            if !joins { XCTAssertEqual(home.space.widgets[0].items, ["task:a", "task:h", "folder:x", "task:b"]) }
            assertContinuous(frames, "folder \(at)")
            assertRests(frames, "folder \(at)")
        }
    }

    /// Home answering late, twice, or with a refusal: a landed row stays
    /// until home's word is final.
    func testALateAnswerMovesNothing() async throws {
        let home = try await Self.usual(in: self)
        home.answers = [0.7, 1.0]
        let above = try middle("task:a", home, dx: 0.35, dy: 0.05)
        let before = home.drawn
        Task { @MainActor in
            // What home says meanwhile, without the change yet.
            try? await Task.sleep(for: .seconds(0.9))
            home.list.apply(before)
        }
        let frames = try await carry("task:h", home, legs: [(above, 0.5), (above, 0.2)], watches: 1.8)
        XCTAssertEqual(home.space.widgets[0].items, ["task:h", "task:a", "task:b"])
        assertRests(frames, "late")
        try assertLandsOn("task:h", frames, "late")
    }

    /// Up along the pins and down again, on and off the forms: what it says
    /// changes only as the finger crosses something, never back and forth.
    func testWhatItAimsAtNeverFlickers() async throws {
        let home = try await Self.usual(in: self)
        let start = try middle("task:h", home, dx: 0.35)
        home.list.openHold(try XCTUnwrap(home.list.view(for: "task:h")), at: start)
        var seen: [SidebarLandingLayout.Landing] = []
        let top = try middle("task:a", home, dy: 0).y
        for y in stride(from: start.y, through: top, by: -1) {
            home.list.arranger.follow(.changed, at: CGPoint(x: start.x, y: y))
            if let landing = home.list.arranger.aimed?.landing, landing != seen.last { seen.append(landing) }
            if Int(y) % 6 == 0 { try await Task.sleep(for: .milliseconds(8)) }
        }
        print("ARRANGE aimed at \(seen)")
        for (index, landing) in seen.enumerated() { XCTAssertFalse(seen[(index + 1)...].contains(landing), "it came back to \(landing)") }
        home.list.arranger.follow(.cancelled, at: CGPoint(x: start.x, y: top))
        try await Task.sleep(for: .seconds(1))
        XCTAssertNil(home.list.arranger.picture)
        XCTAssertEqual(home.changes, [])
    }
}
#endif
