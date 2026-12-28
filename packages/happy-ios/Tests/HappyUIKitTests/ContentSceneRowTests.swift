#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// A document's or todo list's row with no picture of its own wears its
/// kind's animated emoji (`Row.contentScene`), not the glyph tile: played
/// once as it comes on screen, then held. A task with its own icon, and
/// any other row, keeps its mark.
@MainActor
final class ContentSceneRowTests: XCTestCase {
    private var window: UIWindow!

    override func setUp() {
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 300))
        window.isHidden = false
    }

    override func tearDown() {
        window.isHidden = true
        window = nil
    }

    private static func task(_ id: String, _ label: String, _ kind: ServerDocument.Kind?, mark: Row.Mark? = nil) -> Row {
        var row = Row(id: "space:\(id)", nodeId: id, kind: .space, label: label, mark: mark ?? .glyph(kind?.glyph ?? "tasks"), agentId: id, targetKind: "task")
        row.about = kind.map { ServerDocument.Ref($0, id) }
        return row
    }

    private static var rows: [Row] {
        [
            Row(id: "section:work", nodeId: "work", kind: .section, label: "Work", collapsed: false),
            task("doc", "Launch plan", .document),
            task("list", "Groceries", .todoList),
            task("plain", "Fix the login bug", nil, mark: .placeholder(seed: "plain")),
            task("icon", "Styled document", .document, mark: .icon(path: "/v0/tasks/icon/avatar", face: EntityFace())),
        ]
    }

    private func view(_ sidebar: SidebarView, _ id: String) throws -> RowView {
        try XCTUnwrap(sidebar.subviews.compactMap { $0 as? RowView }.first { $0.row?.id == id })
    }

    func testDocumentsAndListsWearTheirKindsEmoji() async throws {
        let sidebar = SidebarView(frame: window.bounds)
        sidebar.style = .grouped
        window.addSubview(sidebar)
        sidebar.apply(Self.rows)
        sidebar.layoutIfNeeded()

        let doc = try view(sidebar, "space:doc"), list = try view(sidebar, "space:list")
        XCTAssertEqual(doc.markScene?.scene, .memo)
        XCTAssertEqual(list.markScene?.scene, .checkmark)
        XCTAssertNil(doc.markImage, "the glyph tile is gone")
        XCTAssertNil(try view(sidebar, "space:plain").markScene)
        XCTAssertNil(try view(sidebar, "space:icon").markScene, "its own icon wins")
        XCTAssertEqual(doc.markScene?.frame.size, CGSize(width: Metrics.mark, height: Metrics.mark))

        // It plays once as it appears, then holds.
        let scene = try XCTUnwrap(doc.markScene)
        if !UIAccessibility.isReduceMotionEnabled { XCTAssertTrue(scene.isAnimating) }
        for _ in 0..<500 where scene.isAnimating { try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertFalse(scene.isAnimating, "it never loops")
        let art = try XCTUnwrap(scene.subviews.first)
        XCTAssertNotNil(art.layer.contents, "it holds its last frame")

        // A row that only changed its title keeps the same emoji, unplayed.
        var renamed = Self.rows
        renamed[1].label = "Launch plan v2"
        sidebar.apply(renamed)
        sidebar.layoutIfNeeded()
        XCTAssertTrue(try view(sidebar, "space:doc").markScene === scene)
        XCTAssertFalse(scene.isAnimating)

        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { return }
        let folder = URL(fileURLWithPath: dir)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for dark in [false, true] {
            window.overrideUserInterfaceStyle = dark ? .dark : .light
            window.backgroundColor = UIColor(Palette.groupedBackground)
            sidebar.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 300_000_000)
            // The frame ImageIO's player handed over can't be read back
            // here (it renders empty off screen): the held frame it shows,
            // decoded from the same file, stands in for the capture.
            for row in [doc, list] {
                guard let mark = row.markScene, let art = mark.subviews.first else { continue }
                art.layer.contents = AnimatedSceneView.read(mark.scene, size: NewTabLayout.Metrics.icon)?.last
            }
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { context in window.layer.render(in: context.cgContext) }
            try image.pngData()?.write(to: folder.appendingPathComponent("ios-sidebar-document-todo-\(dark ? "dark" : "light").png"))
        }
    }
}
#endif
