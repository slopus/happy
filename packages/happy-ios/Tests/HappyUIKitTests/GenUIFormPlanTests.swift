#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import UltraView
import XCTest

/// Gen UI forms (the cluster's FORMS.md) planned and drawn: the goldens'
/// heights, every field inside its column, and a height the form's state
/// never changes: a field's note line, an "Other" box and the line under
/// a call's card are kept whether or not anything is in them.
@MainActor
final class GenUIFormPlanTests: XCTestCase {
    static let examples = ["18-form", "19-form-pick", "20-form-approve"]
    private static let traits = GenUITraits(text: nil, displayScale: 3)

    private var folder: URL { Bundle(for: Self.self).resourceURL!.appendingPathComponent("GenUI") }

    private func document(_ name: String) throws -> GenUIRenderDocument {
        let data = try Data(contentsOf: folder.appendingPathComponent("\(name).render.json"))
        return try XCTUnwrap(GenUIRenderDocument.parse(data), name)
    }

    /// Each golden's height at a phone's column (358) and at a wide one
    /// (700), framed as a call's card with its line under it.
    private static let heights: [String: (phone: CGFloat, wide: CGFloat)] = [
        "18-form": (996, 996),
        "19-form-pick": (305, 348),
        "20-form-approve": (420, 418),
    ]

    func testEveryFormIsPlannedOffMainAtItsHeight() async throws {
        var report: [String] = []
        for name in Self.examples {
            let document = try document(name)
            let planned: [CGFloat] = await withCheckedContinuation { done in
                DispatchQueue.global(qos: .userInitiated).async {
                    dispatchPrecondition(condition: .notOnQueue(.main))
                    let planner = GenUIPlanner(document: document, traits: Self.traits, framed: true)
                    done.resume(returning: [planner.height(width: 358), planner.height(width: 700)])
                }
            }
            report.append("\"\(name)\": (\(planned[0]), \(planned[1]))")
            XCTAssertEqual(planned, Self.heights[name].map { [$0.phone, $0.wide] }, name)
        }
        print("GENUI_FORM_HEIGHTS " + report.joined(separator: ", "))
    }

    func testEveryFieldSitsInsideItsColumn() throws {
        for name in Self.examples {
            for width: CGFloat in [358, 700] {
                let plan = GenUIPlanner(document: try document(name), traits: Self.traits, framed: true).plan(width: width)
                for (element, frame) in plan.root.flattened().dropFirst() where frame.height > 0 {
                    XCTAssertGreaterThanOrEqual(frame.minX, -0.5, "\(name)@\(width) \(element.key) starts inside")
                    XCTAssertLessThanOrEqual(frame.maxX, width + 0.5, "\(name)@\(width) \(element.key) ends inside")
                    XCTAssertLessThanOrEqual(frame.maxY, plan.size.height + 0.5, "\(name)@\(width) \(element.key) ends above the foot")
                }
            }
        }
    }

    /// The line under a call's card is the only thing framing adds, and
    /// it is last.
    func testACallsFormKeepsALineUnderItsCard() throws {
        for name in Self.examples {
            let document = try document(name)
            let plan = GenUIPlanner(document: document, traits: Self.traits, framed: true).plan(width: 358)
            let placed = plan.root.flattened()
            let status = try XCTUnwrap(placed.first { $0.placed.key == "#form.status" }, name)
            XCTAssertEqual(status.frame.maxY, plan.size.height, accuracy: 0.5, name)
            XCTAssertGreaterThan(status.frame.height, 0, name)
            let card = try XCTUnwrap(placed.first { $0.placed.key == "#form" }?.placed.children.first, name)
            XCTAssertEqual(card.frame.maxY + GenUIFormMetrics.statusGap + status.frame.height, plan.size.height, accuracy: 0.5, name)
        }
    }

    /// Every field that can be wrong has its note line placed while
    /// nothing is; a select's "Other" box is placed before it is picked.
    func testEveryCheckedFieldReservesItsNoteAndOtherItsBox() throws {
        let plan = GenUIPlanner(document: try document("18-form"), traits: Self.traits, framed: true).plan(width: 358)
        let placed = plan.root.flattened().map(\.placed)
        let notes = Set(placed.compactMap { if case .fieldNote(let note) = $0.mark { note.name } else { nil } })
        XCTAssertTrue(notes.isSuperset(of: ["city", "start", "people", "notes"]), "\(notes)")
        for (element, frame) in plan.root.flattened() {
            guard case .fieldNote(let note) = element.mark else { continue }
            XCTAssertGreaterThan(frame.height, 0, "\(note.name)'s note has its line")
        }
        let other = placed.first { if case .field(let field) = $0.mark { field.kind == .other } else { false } }
        XCTAssertEqual(try XCTUnwrap(other).frame.height, GenUIFormMetrics.fieldHeight)
    }

    /// Every view in `view`'s tree, where the window has it; a control's
    /// own insides (a field's text, once there is some) are UIKit's.
    private func frames(_ view: UIView) -> [String] {
        let own = view.convert(view.bounds, to: nil).debugDescription
        if view is UIControl || view is UITextView { return [own] }
        return [own] + view.subviews.flatMap(frames)
    }

    private func state(_ json: String) throws -> GenUIFormState {
        try JSONDecoder().decode(GenUIFormState.self, from: Data(json.utf8))
    }

    /// Open, typed into, picked, answered, expired and cancelled: the
    /// form draws each in the same boxes, and its controls stay over them.
    func testNoStateMovesAnything() throws {
        let document = try document("18-form")
        let planner = GenUIPlanner(document: document, traits: Self.traits, framed: true)
        let plan = planner.plan(width: 358)
        var runs = GenUIRuns.reporting
        runs.submits = true
        let form = GenUIForm(identity: "test-\(UUID())")
        let call = (agentId: "a", callId: "c")
        form.update(document: document, state: try state(#"{"mode":"wait","state":"open"}"#), served: true, call: call)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: plan.size.height + 100))
        let block = GenUIBlockView(frame: CGRect(x: 16, y: 0, width: 358, height: plan.size.height))
        window.addSubview(block)
        block.form = form
        block.show(planner, width: 358, identity: form.identity, files: nil, runs: runs)
        let mounted = expectation(for: NSPredicate { _, _ in block.built?.root.view != nil }, evaluatedWith: nil)
        wait(for: [mounted], timeout: 5)
        block.layoutIfNeeded()
        let before = frames(block)
        XCTAssertTrue(block.subviews.contains { $0 is GenUIFormControls }, "the fields' controls are over the card")
        func unmoved(_ step: String) {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
            block.layoutIfNeeded()
            let now = frames(block)
            XCTAssertEqual(now.count, before.count, "\(step): views came or went")
            let moved = zip(before, now).enumerated().filter { $0.element.0 != $0.element.1 }.map { "#\($0.offset) \($0.element.0) → \($0.element.1)" }
            XCTAssertTrue(moved.isEmpty, "\(step): \(moved.prefix(6).joined(separator: "; "))")
            XCTAssertEqual(block.frame.height, plan.size.height, step)
        }
        unmoved("open")
        form.set("notes", .text("Step-free rooms, please."))
        XCTAssertTrue(form.pick("city", nil), "Other is picked")
        form.setOther("city", "Porto")
        unmoved("typed and picked")
        let sent = #"{"mode":"wait","state":"submitted","submission":{"element":"button","at":1,"values":{"city":{"selected":[],"other":"Porto"},"plus_one":true}}}"#
        form.update(document: document, state: try state(sent), served: true, call: call)
        XCTAssertFalse(form.editable)
        XCTAssertEqual(form.value("city").other, "Porto", "the answer sent is shown")
        unmoved("submitted")
        form.update(document: document, state: try state(#"{"mode":"wait","state":"expired"}"#), served: true, call: call)
        unmoved("expired")
        form.update(document: document, state: try state(#"{"mode":"wait","state":"cancelled"}"#), served: true, call: call)
        unmoved("cancelled")
    }
}
#endif
