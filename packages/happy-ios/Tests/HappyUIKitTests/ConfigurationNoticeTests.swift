#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A run's configuration change: desktop's muted notice line, a gear and
/// what changed, named from the computer's catalog.
@MainActor
final class ConfigurationNoticeTests: XCTestCase {
    private let catalog = ModelCatalog(
        defaultProviderId: "openai", defaultModelId: "openai/gpt-6.2-sol",
        models: [
            .init(id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["medium", "high"], defaultEffort: "medium"),
            .init(id: "openai/gpt-6.2-astra", name: "GPT-6.2 Astra", efforts: ["medium", "high"], defaultEffort: "medium"),
        ],
        providers: []
    )

    private func plans() -> [ChatRowPlan] {
        let before = AgentWire.Configuration.Setup(providerId: "openai", modelId: "openai/gpt-6.2-sol", effort: "medium", serviceTier: nil, permissionMode: "auto")
        let after = AgentWire.Configuration.Setup(providerId: "openai", modelId: "openai/gpt-6.2-astra", effort: "high", serviceTier: "fast", permissionMode: "full_access")
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.catalog = catalog
        return ConfigurationChange.of(.init(before: before, after: after)).map { change in
            let item = ChatItem(id: change.id(messageId: "m"), role: .configuration(change), pieces: [], delivery: .sent)
            return ChatPlanner.plan(item, key: key, copied: false, syntax: CodeSyntaxService())
        }
    }

    func testEachChangeIsAGearAndItsLine() {
        let plans = plans()
        preview(plans, "configuration-changes")
        XCTAssertEqual(plans.map(\.accessibilityLabel), [
            "Model GPT-6.2 Sol → GPT-6.2 Astra",
            "Effort Medium → High",
            "Permissions Auto → Full access",
            "Speed Default → Fast",
        ])
        for plan in plans {
            XCTAssertEqual(plan.size.height, TurnStatusLayout.Metrics.height)
            XCTAssertTrue(plan.hits.isEmpty)
        }
    }

    /// With `HAPPY_PREVIEW_DIR` set, the lines stacked, as a PNG to look at.
    private func preview(_ plans: [ChatRowPlan], _ name: String) {
        guard let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] else { return }
        let height = plans.reduce(0) { $0 + $1.size.height }
        let container = UIView(frame: CGRect(x: 0, y: 0, width: 393, height: height))
        container.backgroundColor = UIColor(Palette.surface)
        var y: CGFloat = 0
        for plan in plans {
            let view = ChatPlanView(frame: CGRect(origin: CGPoint(x: 0, y: y), size: plan.size))
            view.apply(plan)
            view.layoutIfNeeded()
            view.layer.setNeedsDisplay()
            view.layer.displayIfNeeded()
            container.addSubview(view)
            y += plan.size.height
        }
        container.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        let image = UIGraphicsImageRenderer(bounds: container.bounds, format: format).image { context in
            container.layer.render(in: context.cgContext)
        }
        try? image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
    }
}
#endif
