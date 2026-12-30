#if canImport(UIKit)
import HappyLayout
import UIKit

/// The right sidebar beside a screen's content (`SidePanelLayout`): a
/// navigation stack of its own, under the screen's bar. The screen gives
/// its content what is left (`ServerDocumentPage.contentFrame`).
@MainActor
final class ServerDocumentSidebar {
    let content: UINavigationController
    private weak var host: UIViewController?
    private let panel = UIView()
    private let hairline = UIView()
    private var isOpen = false

    init(_ content: UINavigationController, in host: UIViewController) {
        self.content = content
        self.host = host
        // A phone's width, whatever the window's.
        content.traitOverrides.horizontalSizeClass = .compact
        panel.backgroundColor = UIColor(Palette.groupedBackground)
        panel.clipsToBounds = true
        panel.accessibilityIdentifier = "server-document-sidebar-panel"
        hairline.backgroundColor = UIColor(Palette.divider)
        host.addChild(content)
        panel.addSubview(content.view)
        panel.addSubview(hairline)
        host.view.addSubview(panel)
        content.didMove(toParent: host)
        place()
        panel.layoutIfNeeded()
    }

    func layout(size: CGSize) -> SidePanelLayout {
        SidePanelLayout(size: size, open: isOpen, displayScale: host?.traitCollection.displayScale ?? 2)
    }

    func place() {
        guard let host else { return }
        let layout = layout(size: host.view.bounds.size)
        panel.frame = layout.panel
        content.view.frame = panel.bounds
        hairline.frame = layout.hairline
        host.view.bringSubviewToFront(panel)
    }

    func open(animated: Bool) {
        isOpen = true
        move(animated: animated) {}
        UIAccessibility.post(notification: .screenChanged, argument: content.view)
    }

    func close(animated: Bool) {
        isOpen = false
        panel.endEditing(true)
        move(animated: animated) { self.remove() }
    }

    func remove() {
        guard content.parent != nil else { return }
        // Its screens hear they are gone, and let go of what they follow.
        content.setViewControllers([], animated: false)
        content.view.layoutIfNeeded()
        content.willMove(toParent: nil)
        panel.removeFromSuperview()
        content.removeFromParent()
    }

    private func move(animated: Bool, _ done: @escaping () -> Void) {
        let changes = {
            self.place()
            self.host?.view.setNeedsLayout()
            self.host?.view.layoutIfNeeded()
        }
        guard animated, host?.view.window != nil, !UIAccessibility.isReduceMotionEnabled else {
            changes()
            return done()
        }
        UIView.animate(withDuration: 0.3, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState], animations: changes) { _ in done() }
    }
}
#endif
