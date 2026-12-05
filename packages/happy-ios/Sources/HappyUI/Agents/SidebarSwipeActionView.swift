#if canImport(UIKit)
import HappyLayout
import UIKit

/// The action a home row's swipe uncovers inside its card: its glyph over
/// its title, in white, red when it ends something (a bot's archive) and
/// grey when it only moves the row (the list archive, and back). Where it
/// and its label stand is `SidebarSwipeLayout`'s.
@MainActor
final class SidebarSwipeActionView: UIView {
    private let icon = UIImageView()
    let title = UILabel()
    static let iconSize = CGSize(width: 22, height: 22)
    private var shown: SidebarList.SwipeAction?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        icon.tintColor = .white
        icon.contentMode = .center
        title.font = Fonts.ui(.semiBold, size: 13)
        title.textColor = .white
        addSubview(icon)
        addSubview(title)
        // The row's own custom action says it to VoiceOver.
        accessibilityElementsHidden = true
        show(nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Shows `action`, or the archive it always showed when there is none.
    func show(_ action: SidebarList.SwipeAction?) {
        guard action != shown || icon.image == nil else { return }
        shown = action
        backgroundColor = UIColor(action?.destructive == false ? Palette.statusDisconnected : Palette.statusError)
        icon.image = UIImage.icon(.ionicons(action?.icon ?? "archive-outline"), size: 20).withRenderingMode(.alwaysTemplate)
        title.text = action?.title ?? Strings.archive
    }

    /// The title's size.
    var titleSize: CGSize {
        let size = title.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude))
        return CGSize(width: ceil(size.width), height: ceil(size.height))
    }

    func apply(_ frames: SidebarSwipeLayout.Frames) {
        frame = frames.action
        icon.frame = frames.icon
        title.frame = frames.title
    }
}
#endif
