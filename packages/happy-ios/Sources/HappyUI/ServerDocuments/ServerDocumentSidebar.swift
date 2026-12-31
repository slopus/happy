#if canImport(UIKit)
import HappyLayout
import UIKit

/// The right sidebar beside a screen's content (`SidePanelLayout`): a
/// navigation stack of its own, under the screen's bar. The screen gives
/// its content what is left (`ServerDocumentPage.contentFrame`), and the
/// person drags the line between them (`PanelDivider`).
@MainActor
final class ServerDocumentSidebar: NSObject, UINavigationControllerDelegate {
    let content: UINavigationController
    private weak var host: UIViewController?
    private let panel = UIView()
    private let hairline = UIView()
    private let divider: PanelDivider
    private let edges = TopEdges()
    private let fold = FoldWatch()
    private(set) var isOpen = false
    /// Out of sight while the window has no room for it and the content is
    /// in front, as it was, to come back when there is.
    private(set) var isTucked = false
    private var isRemoved = false
    /// The width both sides are laid out for while the line is dragged, and where the line is.
    private var held: CGFloat?
    private var dragged: CGFloat?
    private var draggedFrom: CGFloat = 0

    init(_ content: UINavigationController, in host: UIViewController) {
        self.content = content
        self.host = host
        divider = PanelDivider(on: host.view, label: Strings.Tablet.conversationWidth, identifier: "conversation-divider")
        super.init()
        // A phone's width, whatever the window's.
        content.traitOverrides.horizontalSizeClass = .compact
        content.delegate = self
        panel.backgroundColor = UIColor(Palette.groupedBackground)
        panel.clipsToBounds = true
        panel.accessibilityIdentifier = "server-document-sidebar-panel"
        hairline.backgroundColor = UIColor(Palette.divider)
        host.addChild(content)
        panel.addSubview(content.view)
        // Placed by hand: resized with the panel, a change of size would pass unseen (`place`).
        content.view.autoresizingMask = []
        panel.addSubview(hairline)
        host.view.addSubview(panel)
        content.didMove(toParent: host)
        follow()
        fold.changed = { [weak self] in self?.relayout(animated: true) }
        fold.watch(panel)
        place()
        panel.layoutIfNeeded()
        edges.hide(in: [content.topViewController?.viewIfLoaded])
    }

    /// What `screen`, a stack or what is on it, has for the content and its sidebar.
    static func room(of screen: UIViewController) -> SidePanelLayout.Room {
        let view: UIView = screen.view, safe = view.safeAreaInsets
        var room = SidePanelLayout.Room(size: view.bounds.size, left: safe.left, right: safe.right,
                                        rightToLeft: view.effectiveUserInterfaceLayoutDirection == .rightToLeft)
        #if compiler(>=6.4.1)
        if #available(iOS 27.1, *), let hinge = view.reservedRegions(kind: .division, options: .includeInactive).first(where: { $0.frame.height > $0.frame.width }), hinge.frame.minX < hinge.frame.maxX {
            room.hinge = hinge.frame.minX ... hinge.frame.maxX
            room.bent = hinge.isActive
        }
        #endif
        return room
    }

    static func fits(_ screen: UIViewController) -> Bool {
        var room = room(of: screen)
        // Beside home, with what home would leave them.
        if let window = ShellViewController.over(screen)?.pairRoom { room.size.width = max(room.size.width, window) }
        return SidePanelLayout.fits(room, isRegularWidth: screen.traitCollection.horizontalSizeClass == .regular)
    }

    private func layout(_ room: SidePanelLayout.Room, wanted: CGFloat?) -> SidePanelLayout {
        SidePanelLayout(room, open: isOpen, wanted: wanted, displayScale: host?.traitCollection.displayScale ?? 2)
    }

    /// Whether `view`, the host's, is of the sidebar and not of the content.
    func owns(_ view: UIView) -> Bool { view === panel || divider.owns(view) }

    /// The content's, as last let go.
    var contentFrame: CGRect {
        guard let host else { return .zero }
        return layout(Self.room(of: host), wanted: held ?? PanelWidth.conversation.wanted).content
    }

    func place() {
        guard let host else { return }
        let room = Self.room(of: host)
        let rests = layout(room, wanted: held ?? PanelWidth.conversation.wanted)
        let layout = dragged.map { self.layout(room, wanted: $0) } ?? rests
        panel.frame = layout.panel
        // While the line moves the conversation stays where it is, uncovered or covered by it.
        let stands = CGRect(x: room.rightToLeft ? 0 : layout.panel.width - rests.panel.width, y: 0, width: rests.panel.width, height: layout.panel.height)
        if content.view.frame.size == stands.size { content.view.frame = stands } else {
            // Turned, the panel may keep its width and only lose height: the
            // list would hold its rows where they stood, under the composer.
            keepingNewest {
                self.content.view.frame = stands
                self.content.view.layoutIfNeeded()
            }
        }
        hairline.frame = layout.hairline
        if !divider.isDragging { host.view.bringSubviewToFront(panel) }
        let line = room.rightToLeft ? layout.panel.maxX : layout.panel.minX
        let widths = SidePanelLayout.widths(room)
        let moves = isOpen && widths.lowerBound < widths.upperBound
        divider.place(moves ? PanelDividerLayout(line: line, height: host.view.bounds.height, hinge: room.hinge) : nil,
                      line: line, share: layout.width / max(1, layout.width + layout.content.width))
    }

    private func relayout(animated: Bool = false) {
        let changes = {
            self.keepingNewest {
                self.host?.view.setNeedsLayout()
                self.host?.view.layoutIfNeeded()
                self.content.view.layoutIfNeeded()
            }
        }
        if animated { PanelMotion.animate(in: host?.view, changes) } else { changes() }
    }

    private func keepingNewest(_ change: () -> Void) {
        if let chat = content.topViewController as? ChatViewController { chat.keepingNewest(change) } else { change() }
    }

    // MARK: The line between

    private func follow() {
        divider.began = { [weak self] in
            guard let self, let host else { return }
            draggedFrom = SidePanelLayout.width(PanelWidth.conversation.wanted, in: Self.room(of: host))
            held = draggedFrom
        }
        divider.moved = { [weak self] by in
            guard let self, let host else { return }
            let room = Self.room(of: host)
            dragged = SidePanelLayout.width(draggedFrom + (room.rightToLeft ? by : -by), in: room)
            place()
        }
        divider.settled = { [weak self] in
            guard let self, let dragged, dragged != held else { return }
            held = dragged
            relayout(animated: true)
        }
        divider.ended = { [weak self] in
            guard let self else { return }
            if let dragged { PanelWidth.conversation.wanted = dragged }
            (held, dragged) = (nil, nil)
            relayout(animated: true)
        }
        divider.reset = { [weak self] in self?.set(nil) }
        divider.stepped = { [weak self] by in
            guard let self, let host else { return }
            set(SidePanelLayout.width(PanelWidth.conversation.wanted, in: Self.room(of: host)) + by)
        }
    }

    private func set(_ width: CGFloat?) {
        guard let host else { return }
        PanelWidth.conversation.wanted = width.map { SidePanelLayout.width($0, in: Self.room(of: host)) }
        move(animated: true) {}
    }

    // MARK: Opening

    func open(animated: Bool) {
        isOpen = true
        if let host { ShellViewController.over(host)?.pairChanged() }
        move(animated: animated) {}
        UIAccessibility.post(notification: .screenChanged, argument: content.view)
    }

    func tuck() {
        guard !isTucked, content.parent != nil else { return }
        (isOpen, isTucked) = (false, true)
        panel.isHidden = true
        divider.place(nil)
        content.willMove(toParent: nil)
        content.view.removeFromSuperview()
        content.removeFromParent()
        relayout()
    }

    func untuck(animated: Bool) {
        guard isTucked, let host else { return }
        isTucked = false
        panel.isHidden = false
        host.addChild(content)
        panel.insertSubview(content.view, at: 0)
        content.didMove(toParent: host)
        place()
        open(animated: animated)
    }

    func close(animated: Bool) {
        isOpen = false
        panel.endEditing(true)
        move(animated: animated) { self.remove() }
    }

    func remove() {
        guard !isRemoved else { return }
        isRemoved = true
        isOpen = false
        divider.remove()
        edges.hide(in: [])
        content.delegate = nil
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
            self.relayout()
        }
        guard animated else {
            changes()
            return done()
        }
        PanelMotion.animate(in: host?.view, changes, done: done)
    }

    func navigationController(_ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool) {
        edges.hide(in: navigationController.viewControllers.map(\.viewIfLoaded))
    }
}
#endif
