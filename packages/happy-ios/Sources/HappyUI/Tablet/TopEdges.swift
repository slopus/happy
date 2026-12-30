#if canImport(UIKit)
import UIKit

/// The scroll views whose soft top edge a panel turned off. iOS 26 shades a
/// scroll view's top softly under its bar, but only across the scroll view:
/// one that is a panel among others ends the shade in a hard line at the
/// panel's edge. Such screens go without it; the chats keep their own
/// header fade (`HeaderScrimView`).
@MainActor
final class TopEdges {
    private let unshaded = NSHashTable<UIScrollView>.weakObjects()

    /// The shade is off for the outermost scroll views in `views` alone, and
    /// back for those it was off for before.
    func hide(in views: [UIView?]) {
        guard #available(iOS 26.0, *) else { return }
        let shown = views.flatMap { Self.topScrollViews(in: $0) }
        for scroll in unshaded.allObjects where !shown.contains(where: { $0 === scroll }) {
            scroll.topEdgeEffect.isHidden = false
            unshaded.remove(scroll)
        }
        for scroll in shown where !scroll.topEdgeEffect.isHidden {
            scroll.topEdgeEffect.isHidden = true
            unshaded.add(scroll)
        }
    }

    /// A scroll view's own are its content, under no bar.
    private static func topScrollViews(in view: UIView?) -> [UIScrollView] {
        guard let view else { return [] }
        if let scroll = view as? UIScrollView { return [scroll] }
        return view.subviews.flatMap { topScrollViews(in: $0) }
    }
}
#endif
