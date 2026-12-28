import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Where a carried item lands in the new sidebar: among the widgets a line
/// says it and nothing moves, with the other forms it can take at the
/// line's end; the recents' rows and its own grid part for it; and a
/// folder's row takes it only by its middle.
final class SidebarLandingLayoutTests: XCTestCase {
    typealias L = SidebarLandingLayout

    /// 390 wide: a list of two rows (the second with one under it), three
    /// icons, then the recents: a row, a folded folder and a row.
    ///
    ///     a      8–56        icons  172–224     h  248–296
    ///     b     56–152       (gap 8 before,     f  296–344
    ///            (+1 row)     24 after)         i  344–392
    private let shown: [L.Shown] = [
        row("a", 8, widget: "list"), row("b", 56, 96, widget: "list"),
        .init(kind: .tiles(items: ["c", "d", "e", "g"]), place: "icons", widget: "icons", box: CGRect(x: 16, y: 160, width: 358, height: 52)),
        row("h", 236), .init(kind: .row(item: "folder:f", folder: true, head: 48), place: nil, widget: nil, box: CGRect(x: 16, y: 284, width: 358, height: 48)), row("i", 332),
    ]

    private static func row(_ item: String, _ y: CGFloat, _ height: CGFloat = 48, place: String? = nil, widget: String? = nil) -> L.Shown {
        .init(kind: .row(item: item, head: 48), place: place ?? widget, widget: widget, box: CGRect(x: 16, y: y, width: 358, height: height))
    }

    private func aim(_ item: String, _ shown: [L.Shown]? = nil, canAdd: Bool = true, row: Bool = false) -> L.Aim {
        L.Aim(rest: L.Rest(item: item, shown: shown ?? self.shown, width: 390, canAdd: canAdd, row: row))
    }

    private func across(_ y: CGFloat, to right: CGFloat = 362) -> CGRect { CGRect(x: 28, y: y - 1.5, width: right - 28, height: 3) }

    // MARK: Among the widgets

    func testALineSaysWhichRowsItLandsBetweenAndTheFormsStandAtItsEnd() {
        var aim = aim("i")
        // Three forms: small (52), large (64), small and apart (52), 4 between, 6 around.
        let forms = CGRect(x: 390 - 16 - 188, y: 56 - 32, width: 188, height: 64)
        let between = aim.at(x: 100, y: 50)
        XCTAssertEqual(between.landing, .place("list", index: 1))
        XCTAssertEqual(between.shape, .chip)
        XCTAssertEqual(between.line, across(56, to: 186 - 8), "it ends where the forms begin")
        XCTAssertFalse(between.parts, "nothing moves until it is let go")
        XCTAssertEqual(between.offered, .init(frame: forms, forms: [
            .init(shape: .icon, apart: false, frame: CGRect(x: 192, y: 30, width: 52, height: 52)),
            .init(shape: .avatar, apart: false, frame: CGRect(x: 248, y: 30, width: 64, height: 52)),
            .init(shape: .icon, apart: true, frame: CGRect(x: 316, y: 30, width: 52, height: 52)),
        ], over: nil))
        XCTAssertEqual(aim.at(x: 100, y: 10).landing, .place("list", index: 0))
        XCTAssertEqual(aim.at(x: 100, y: 140).landing, .place("list", index: 2), "after what nests under its last row")
        XCTAssertEqual(aim.at(x: 100, y: 140).line?.midY, 152)
    }

    func testItsOwnPlaceHasNoLine() {
        var aim = aim("a")
        let home = aim.at(x: 100, y: 32)
        XCTAssertEqual(home.landing, .home)
        XCTAssertNil(home.line)
        XCTAssertNotNil(home.offered)
        XCTAssertEqual(aim.at(x: 100, y: 90).landing, .home, "nearer where it stood than after the last")
        XCTAssertEqual(aim.at(x: 100, y: 95).landing, .place("list", index: 1))
    }

    func testOverIconsItLandsBetweenTwoOfThem() {
        var aim = aim("i")
        // Four tiles, 83.5 wide, 8 apart.
        let first = aim.at(x: 30, y: 186)
        XCTAssertEqual(first.landing, .place("icons", index: 0))
        XCTAssertEqual(first.shape, .icon)
        XCTAssertNil(first.offered)
        XCTAssertEqual(first.line, CGRect(x: 12 - 1.5, y: 166, width: 3, height: 40))
        let second = aim.at(x: 80, y: 186)
        XCTAssertEqual(second.landing, .place("icons", index: 1))
        XCTAssertEqual(second.line?.midX ?? 0, 103.5, accuracy: 0.4)
        XCTAssertEqual(aim.at(x: 380, y: 186).landing, .place("icons", index: 4))
        // It holds a little past its edge.
        XCTAssertEqual(aim.at(x: 80, y: 156).landing, .place("icons", index: 1))
        XCTAssertEqual(aim.at(x: 80, y: 150).landing, .place("list", index: 2))
        XCTAssertEqual(aim.at(x: 80, y: 156).landing, .place("list", index: 2), "and the rows hold past theirs")
        XCTAssertEqual(aim.at(x: 80, y: 170).landing, .place("icons", index: 1))
    }

    func testItsOwnGridPartsAndAnotherTakesIt() {
        let two = shown.prefix(3) + [
            .init(kind: .tiles(items: ["x", "y"], grid: .avatars), place: "large", widget: "large", box: CGRect(x: 16, y: 220, width: 358, height: 84)),
            .init(kind: .tiles(items: ["z"]), place: "more", widget: "more", box: CGRect(x: 16, y: 312, width: 358, height: 52)),
        ]
        var aim = aim("d", Array(two))
        XCTAssertEqual(aim.at(x: 150, y: 186).landing, .home)
        let moved = aim.at(x: 220, y: 186)
        XCTAssertEqual(moved.landing, .home, "not past the middle of the one after it")
        let after = aim.at(x: 245, y: 186)
        XCTAssertEqual(after.landing, .place("icons", index: 2))
        XCTAssertTrue(after.parts)
        XCTAssertEqual(after.shape, .whole)
        XCTAssertEqual(aim.standing?.index, 2)
        XCTAssertEqual(aim.at(x: 200, y: 186).landing, .place("icons", index: 2), "e stands where d did: its middle holds it there")
        // Out of it, its tiles stand as they did.
        let large = aim.at(x: 195, y: 260)
        XCTAssertNil(aim.standing)
        XCTAssertEqual(large.landing, .place("large", index: 1))
        XCTAssertEqual(large.shape, .avatar)
        XCTAssertFalse(large.parts)
        XCTAssertEqual(aim.at(x: 30, y: 338).landing, .place("more", index: 0), "from one icons widget to another")
        XCTAssertEqual(aim.at(x: 30, y: 338).shape, .icon)
        // Among the rows it may go large or apart; it is a small icon already.
        XCTAssertEqual(aim.at(x: 30, y: 50).offered?.forms.map(\.shape), [.avatar, .icon])
        XCTAssertEqual(aim.at(x: 30, y: 50).offered?.forms.map(\.apart), [false, true])
        XCTAssertEqual(aim.at(x: 30, y: 230).landing, .place("large", index: 0))
    }

    func testAFullAvatarsWidgetIsPassedOver() {
        var full = Array(shown.prefix(3))
        full.append(.init(kind: .tiles(items: ["x", "y", "z"], grid: .avatars), place: "large", widget: "large", box: CGRect(x: 16, y: 220, width: 358, height: 84), admits: false))
        var aim = aim("c", full)
        XCTAssertEqual(aim.at(x: 30, y: 80).offered?.forms.map(\.apart), [true], "no large form either")
        XCTAssertNotEqual(aim.at(x: 30, y: 260).landing, .place("large", index: 0))
    }

    // MARK: Forms

    func testMovingAlongTheLinePicksAForm() {
        var aim = aim("i")
        _ = aim.at(x: 100, y: 50)
        let small = aim.at(x: 200, y: 50)
        XCTAssertEqual(small.offered?.over, 0)
        XCTAssertEqual(small.shape, .icon)
        XCTAssertEqual(small.landing, .place("icons", index: 4), "last among the icons")
        XCTAssertEqual(small.line, CGRect(x: 374 + 4 - 1.5, y: 166, width: 3, height: 40), "which the line there says")
        XCTAssertEqual(aim.at(x: 250, y: 50).offered?.over, 0, "it holds a little past its edge")
        let large = aim.at(x: 270, y: 50)
        XCTAssertEqual(large.landing, .apart(.avatar, after: "icons"), "the first large one: a widget last of all")
        XCTAssertEqual(large.line, across(212 + 12, to: 178))
        let apart = aim.at(x: 340, y: 50)
        XCTAssertEqual(apart.landing, .apart(.icon, after: "list"), "from between two rows: below their list")
        XCTAssertEqual(apart.line, across(156, to: 178))
        // Up and down still says where, with a longer reach.
        XCTAssertEqual(aim.at(x: 340, y: 30).landing, .apart(.icon, after: "list"))
        XCTAssertEqual(aim.at(x: 340, y: 20).landing, .apart(.icon, after: nil), "above the first list: first")
        XCTAssertEqual(aim.at(x: 340, y: 20).line, across(4, to: 178))
        XCTAssertNil(aim.at(x: 100, y: 20).offered?.over)
    }

    func testDriftingSidewaysOnTheWayInPicksNothing() {
        var aim = aim("i")
        _ = aim.at(x: 300, y: 400)
        XCTAssertNil(aim.at(x: 300, y: 140).offered?.over, "over the forms, but it came in there")
        XCTAssertNil(aim.at(x: 320, y: 60).offered?.over)
        XCTAssertEqual(aim.at(x: 270, y: 60).offered?.over, 1, "moved along the line")
        // Out and in again.
        _ = aim.at(x: 270, y: 400)
        XCTAssertNil(aim.at(x: 270, y: 140).offered?.over)
    }

    func testWhatIsOffered() {
        func forms(_ aim: L.Aim) -> [Bool]? {
            var aim = aim
            return aim.at(x: 30, y: 50).offered?.forms.map(\.apart)
        }
        XCTAssertNil(forms(aim("i", row: true)), "a split or a folder is a whole row")
        XCTAssertEqual(forms(aim("i", canAdd: false)), [false], "no room for another widget: among the icons there are")
        XCTAssertEqual(forms(aim("i", Array(shown.prefix(2)))), [false, false], "no icons yet: nothing to stand apart from")
        // Alone in its icons, it already stands apart.
        let alone = shown.prefix(2) + [.init(kind: .tiles(items: ["c"]), place: "icons", widget: "icons", box: CGRect(x: 16, y: 160, width: 358, height: 52))]
        XCTAssertEqual(forms(aim("c", Array(alone))), [false])
    }

    func testWithNothingPinnedItCanStillBePinned() {
        let recents = [Self.row("h", 8), Self.row("i", 56)]
        var aim = aim("i", recents)
        XCTAssertEqual(aim.at(x: 60, y: 32).landing, .place(nil, index: 0))
        let pinned = aim.at(x: 60, y: 6)
        XCTAssertEqual(pinned.landing, .apart(.chip, after: nil))
        XCTAssertEqual(pinned.line?.midY, 4)
        XCTAssertEqual(pinned.offered?.forms.count, 2)
        XCTAssertEqual(aim.at(x: 60, y: 20).landing, .apart(.chip, after: nil), "it holds a little")
        XCTAssertEqual(aim.at(x: 60, y: 24).landing, .place(nil, index: 0))
    }

    func testWithIconsAloneAListStartsBelowThem() {
        let icons: [L.Shown] = [.init(kind: .tiles(items: ["c", "d"]), place: "icons", widget: "icons", box: CGRect(x: 16, y: 8, width: 358, height: 52)), Self.row("i", 84)]
        var aim = aim("i", icons)
        let listed = aim.at(x: 60, y: 70)
        XCTAssertEqual(listed.landing, .apart(.chip, after: "icons"))
        XCTAssertEqual(listed.line?.midY, 72)
        XCTAssertEqual(aim.at(x: 110, y: 34).landing, .place("icons", index: 1))
    }

    // MARK: Among the recents

    func testTheRecentsPartForOneOfThemAndHoldStill() {
        var aim = aim("h")
        // Resting: h 236–284, f 284–332, i 332–380.
        XCTAssertEqual(aim.at(x: 60, y: 260).landing, .home)
        XCTAssertNil(aim.standing)
        // The upper part of the folder: still before it. Its middle: into it, nothing moved.
        XCTAssertEqual(aim.at(x: 60, y: 297).landing, .home)
        let into = aim.at(x: 60, y: 300)
        XCTAssertEqual(into.landing, .into("folder:f"))
        XCTAssertEqual(into.target, CGRect(x: 16, y: 284, width: 358, height: 48))
        XCTAssertNil(aim.standing)
        // Past it: the folder stands where h did.
        let past = aim.at(x: 60, y: 320)
        XCTAssertEqual(past.landing, .place(nil, index: 1))
        XCTAssertTrue(past.parts)
        XCTAssertEqual(aim.standing?.index, 1)
        XCTAssertEqual(aim.at(x: 60, y: 300).landing, .place(nil, index: 1), "nothing under it now but its own place")
        XCTAssertEqual(aim.at(x: 60, y: 260).landing, .into("folder:f"), "back over the folder where it stands now")
        XCTAssertEqual(aim.at(x: 60, y: 240).landing, .home)
        XCTAssertEqual(aim.at(x: 60, y: 900).landing, .place(nil, index: 2))
        // Up among the widgets the recents stand as they did.
        XCTAssertEqual(aim.at(x: 60, y: 150).landing, .place("list", index: 2))
        XCTAssertNil(aim.standing)
    }

    func testAPinnedOneSaysWhereItGoesAmongTheRecentsWithALine() {
        var aim = aim("a")
        let first = aim.at(x: 60, y: 240)
        XCTAssertEqual(first.landing, .place(nil, index: 0))
        XCTAssertEqual(first.shape, .chip)
        XCTAssertEqual(first.line, across(236))
        XCTAssertNil(first.offered, "down here it is unpinned, a row")
        XCTAssertFalse(first.parts)
        XCTAssertEqual(aim.at(x: 60, y: 290).landing, .place(nil, index: 1))
        XCTAssertEqual(aim.at(x: 60, y: 308).landing, .into("folder:f"))
        XCTAssertEqual(aim.at(x: 60, y: 326).landing, .place(nil, index: 2))
        XCTAssertEqual(aim.at(x: 60, y: 326).line, across(332))
        XCTAssertEqual(aim.at(x: 60, y: 900).line, across(380))
    }

    func testWithNoRecentsItIsStillUnpinnedBelow() {
        var aim = aim("a", Array(shown.prefix(3)))
        XCTAssertEqual(aim.at(x: 60, y: 300).landing, .place(nil, index: 0))
        XCTAssertNotNil(aim.at(x: 60, y: 300).line)
    }

    /// An unfolded folder in a pinned list: into it by its row, among its
    /// items, and after it where its last item ends, a little lower.
    func testAnUnfoldedFoldersItemsAreAPlaceOfTheirOwn() {
        let folder: [L.Shown] = [
            Self.row("a", 8, widget: "list"), .init(kind: .row(item: "folder:p", folder: true, head: 48), place: "list", widget: "list", box: CGRect(x: 16, y: 56, width: 358, height: 48)),
            Self.row("q", 104, place: "folder:p", widget: "list"), Self.row("r", 152, widget: "list"), Self.row("h", 224),
        ]
        var aim = aim("h", folder)
        XCTAssertEqual(aim.at(x: 60, y: 80).landing, .into("folder:p"))
        XCTAssertEqual(aim.at(x: 60, y: 60).landing, .place("list", index: 1))
        XCTAssertEqual(aim.at(x: 60, y: 100).landing, .place("folder:p", index: 0))
        XCTAssertEqual(aim.at(x: 60, y: 146).landing, .place("folder:p", index: 1))
        XCTAssertEqual(aim.at(x: 60, y: 156).landing, .place("list", index: 2))
        XCTAssertEqual(aim.at(x: 60, y: 146).line, aim.at(x: 60, y: 156).line)
        // The folder carried: its items go with it, and nothing goes into it.
        var whole = self.aim("folder:p", folder, row: true)
        XCTAssertEqual(whole.at(x: 60, y: 80).landing, .home)
        XCTAssertEqual(whole.at(x: 60, y: 200).landing, .place("list", index: 2))
        XCTAssertEqual(whole.at(x: 60, y: 14).landing, .place("list", index: 0))
    }

    func testAnEmptyPlaceTakesIt() {
        let empty: [L.Shown] = [
            .init(kind: .empty(icons: true), place: "icons", widget: "icons", box: CGRect(x: 16, y: 8, width: 358, height: 48)),
            .init(kind: .empty(), place: "list", widget: "list", box: CGRect(x: 16, y: 80, width: 358, height: 48)), Self.row("i", 152),
        ]
        var aim = aim("i", empty)
        XCTAssertEqual(aim.at(x: 60, y: 30).landing, .place("icons", index: 0))
        XCTAssertEqual(aim.at(x: 60, y: 30).shape, .icon)
        XCTAssertEqual(aim.at(x: 60, y: 30).target, empty[0].box)
        XCTAssertEqual(aim.at(x: 60, y: 100).landing, .place("list", index: 0))
        XCTAssertNil(aim.at(x: 60, y: 100).line)
    }

    /// Read down the list a point at a time and back: what it lands on
    /// changes once at each place, never back and forth.
    func testAimingNeverFlickers() {
        for item in ["i", "a", "d", "h"] {
            var aim = aim(item)
            for path in [stride(from: 0, through: 420, by: 1).map { $0 }, stride(from: 420, through: 0, by: -1).map { $0 }] {
                var seen: [L.Landing] = []
                for y in path {
                    let landing = aim.at(x: 60, y: CGFloat(y)).landing
                    if landing != seen.last { seen.append(landing) }
                }
                for landing in seen { XCTAssertEqual(seen.filter { $0 == landing }.count, 1, "\(item): \(landing) came twice in \(seen)") }
            }
        }
    }

    // MARK: Calm

    func testOnItsWayItKeepsOneShapeAndTheFormsWaitForTheFingerToRest() {
        var aim = aim("h")
        XCTAssertEqual(aim.at(x: 60, y: 330, rests: false).shape, .whole, "among its own it is as it was")
        // Up past the grids and through the list, never slowing down.
        var shapes: [L.Shape] = []
        for y in stride(from: 330, through: 20, by: -4) {
            let aimed = aim.at(x: 60, y: CGFloat(y), rests: false)
            XCTAssertNil(aimed.offered, "the forms came out at \(y)")
            if aimed.shape != shapes.last { shapes.append(aimed.shape) }
        }
        XCTAssertEqual(shapes, [.whole, .chip])
        // It still says where it lands, all the way across.
        let passing = aim.at(x: 60, y: 50, rests: false)
        XCTAssertEqual(passing.landing, .place("list", index: 1))
        let across = passing.line?.width ?? 0
        // Resting there: the forms, and the line ends where they begin.
        let rested = aim.at(x: 60, y: 50)
        XCTAssertNotNil(rested.offered)
        XCTAssertLessThan(rested.line?.width ?? 0, across)
        // They stay as it moves on among the rows, and go with a grid.
        XCTAssertNotNil(aim.at(x: 60, y: 90, rests: false).offered)
        let grid = aim.at(x: 60, y: 186, rests: false)
        XCTAssertNil(grid.offered)
        XCTAssertEqual(grid.shape, .chip)
        XCTAssertEqual(aim.at(x: 60, y: 186).shape, .icon, "resting on the icons, it is one")
        XCTAssertEqual(aim.at(x: 60, y: 90, rests: false).shape, .icon, "and stays one until it rests again")
    }

    func testAFormIsPickedOnlyOnceTheyAreOut() {
        var aim = aim("h")
        _ = aim.at(x: 100, y: 50, rests: false)
        XCTAssertEqual(aim.at(x: 200, y: 50, rests: false).landing, .place("list", index: 1))
        XCTAssertEqual(aim.at(x: 200, y: 50).offered?.over, 0, "out under the finger")
        XCTAssertEqual(aim.at(x: 270, y: 50, rests: false).shape, .avatar, "on the forms it changes at once")
        XCTAssertEqual(aim.at(x: 100, y: 50, rests: false).shape, .chip, "and back")
    }

    func testAFingerRestsOnceItHasStayedAMoment() {
        var rests = L.Rests()
        XCTAssertFalse(rests.rests(at: 1))
        rests.move(to: CGPoint(x: 100, y: 100), at: 1)
        XCTAssertFalse(rests.rests(at: 1.1))
        rests.move(to: CGPoint(x: 104, y: 103), at: 1.1)
        XCTAssertTrue(rests.rests(at: 1.15), "a finger is never quite still")
        rests.move(to: CGPoint(x: 104, y: 120), at: 1.2)
        XCTAssertFalse(rests.rests(at: 1.3))
        XCTAssertTrue(rests.rests(at: 1.35))
        rests.start(at: 1.4)
        XCTAssertFalse(rests.rests(at: 1.5))
    }

    // MARK: Whole widgets

    func testAWholeWidgetLandsBetweenTheOthers() {
        let boxes = [("a", 8.0, 100.0), ("b", 116.0, 52.0), ("c", 192.0, 48.0)].map { (id: $0.0, box: CGRect(x: 16, y: $0.1, width: 358, height: $0.2)) }
        let widgets = L.Widgets(carried: "b", boxes: boxes, below: 264, width: 390)
        XCTAssertEqual(widgets.at(y: 142).after, "a")
        XCTAssertNil(widgets.at(y: 142).line, "where it stands")
        XCTAssertNil(widgets.at(y: 20).after)
        XCTAssertEqual(widgets.at(y: 20).line, across(4))
        XCTAssertEqual(widgets.at(y: 230).after, "c")
        XCTAssertEqual(widgets.at(y: 230).line, across(252))
        let first = L.Widgets(carried: "a", boxes: boxes, below: nil, width: 390)
        XCTAssertNil(first.at(y: 0).line)
        XCTAssertEqual(first.at(y: 170).after, "b")
        XCTAssertEqual(first.at(y: 170).line, across(180))
        XCTAssertEqual(first.at(y: 900).line, across(252))
    }
}
