#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// A reply many screens tall in the agents' transcript has views only for
/// the part of it on screen (`ChatChunks`), and that part is the one the
/// reader sees: with the newest reply resting on the composer, its foot.
/// (When the list stood upside down, the part it reported had to be turned
/// over, and the foot on screen once mounted the reply's head.)
@MainActor
final class HostedAgentTallRowTests: XCTestCase {
    private final class Screen: AgentChatTranscriptHost {
        func show(_ plan: ChatRowPlan, in view: ChatPlanView) { view.apply(plan) }
        func placedChunks(of plan: ChatRowPlan, in view: ChatPlanView) {}
        func transcriptScrolled() {}
        func transcriptWillBeginDragging() {}
        func transcriptDidEndDragging() {}
        func transcriptTapped(_ action: ChatRowAction) {}
        func transcriptOpened(_ url: String) {}
        func transcriptHeld(_ action: ChatRowAction, in view: UIView, frame: CGRect, at point: CGPoint) {}
    }

    /// A reply `height` tall: a box every 100 points down it.
    private func tall(_ id: String, height: CGFloat) -> ChatRowPlan {
        let items: [ChatDrawItem] = stride(from: 0, to: height, by: 100).map { y in
            .box(ChatBox(frame: CGRect(x: 16, y: y + 10, width: 358, height: 80), fill: Palette.surface))
        }
        return ChatRowPlan(id: id, size: CGSize(width: 390, height: height), items: items)
    }

    private static func boxes(in view: UIView) -> [UIView] {
        view.subviews.flatMap { subview -> [UIView] in
            subview is ChatPlanView ? boxes(in: subview) : (subview.isHidden ? [] : [subview])
        }
    }

    private func until(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), "timed out", file: file, line: line)
    }

    func testTheFootOfALongReplyOnScreenIsDrawn() async throws {
        let screen = Screen()
        let transcript = AgentChatUltraList(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
        transcript.host = screen
        defer { transcript.deactivate() }
        let scene = try await hostedActiveScene()
        let original = scene.keyWindow
        let root = UIViewController()
        let window = hostedKeyWindow(in: scene, root: root)
        defer {
            window.isHidden = true
            original?.makeKey()
        }
        root.view.addSubview(transcript)
        transcript.setViewport(frame: CGRect(origin: .zero, size: transcript.bounds.size), insets: UIEdgeInsets(top: 120, left: 0, bottom: 100, right: 0))
        // The newest reply is 12,000 points: the screen rests on its foot.
        transcript.apply([tall("question", height: 300), tall("answer", height: 12_000)])
        window.layoutIfNeeded()

        let viewport = transcript.convert(CGRect(x: 0, y: 120, width: 390, height: 580), to: window)
        var shown: [CGRect] = []
        try await until {
            transcript.layoutIfNeeded()
            guard let row = Self.rows(in: transcript).first(where: { $0.row.plan.id == "answer" }) else { return false }
            shown = Self.boxes(in: row.canvas).map { $0.convert($0.bounds, to: window) }.filter { $0.intersects(viewport) }
            return !shown.isEmpty
        }
        XCTAssertFalse(shown.isEmpty, "nothing of the reply on screen has a view: the part mounted is another")
        // Its foot is what shows, low on the screen, over the composer.
        let foot = try XCTUnwrap(shown.map(\.maxY).max())
        XCTAssertGreaterThan(foot, viewport.midY)
    }

    /// Scrolled up from its foot, a tall reply its tables part shows its
    /// first words, not an empty bubble.
    func testTheTopOfALongReplyWithTablesIsDrawn() async throws {
        let paragraph = "The example is an issue tracker backend. Its definitions generate its types, its schema, its service and its client, and both versions pass the same tests."
        let long = Array(repeating: paragraph, count: 16).joined(separator: "\n\n")
        let table = "| Change | By hand |\n|---|---|\n| Add a due date | 4 |\n| Add labels | 56 |"
        let text = ["First words.", long, table, long, table, long, "Last words."].joined(separator: "\n\n")
        var key = ChatPlanner.Key(width: 390, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        let item = ChatItem(id: "answer", role: .agent, pieces: [.text(text)], delivery: .sent, time: 1_796_413_500_000)
        let plans = await ChatPlanner(syntax: CodeSyntaxService()).plans([item], key: key, copied: nil)
        let screen = Screen()
        let transcript = AgentChatUltraList(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
        transcript.host = screen
        defer { transcript.deactivate() }
        let scene = try await hostedActiveScene()
        let original = scene.keyWindow
        let root = UIViewController()
        let window = hostedKeyWindow(in: scene, root: root)
        defer {
            window.isHidden = true
            original?.makeKey()
        }
        root.view.addSubview(transcript)
        transcript.setViewport(frame: CGRect(origin: .zero, size: transcript.bounds.size), insets: UIEdgeInsets(top: 120, left: 0, bottom: 100, right: 0))
        transcript.apply(plans)
        window.layoutIfNeeded()
        let viewport = transcript.convert(CGRect(x: 0, y: 120, width: 390, height: 580), to: window)
        func shows(_ words: String) -> Bool {
            transcript.layoutIfNeeded()
            return Self.rows(in: transcript).flatMap { Self.boxes(in: $0.canvas) }.contains {
                ($0 as? ChatTextView)?.layout?.string.string.contains(words) == true && $0.convert($0.bounds, to: window).intersects(viewport)
            }
        }
        try await until { shows("Last words.") }
        while transcript.distanceFromOldest > 0.5 {
            let before = transcript.distanceFromNewest
            transcript.scroll(toDistanceFromNewest: before + min(200, transcript.distanceFromOldest))
            try await Task.sleep(for: .milliseconds(20))
            guard transcript.distanceFromNewest > before else { break }
        }
        let picture = UIGraphicsImageRenderer(bounds: transcript.bounds).image { _ in transcript.drawHierarchy(in: transcript.bounds, afterScreenUpdates: true) }
        let attachment = XCTAttachment(image: picture)
        attachment.name = "top"
        attachment.lifetime = .keepAlways
        add(attachment)
        try await until { shows("First words.") }
    }

    private static func rows(in view: UIView) -> [AgentChatRowView] {
        ((view as? AgentChatRowView).map { [$0] } ?? []) + view.subviews.flatMap { rows(in: $0) }
    }
}
#endif
