#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The profile's own picture, large and centred at the top of Settings: a
/// circle, the placeholder its account picks without one
/// (`ProfilePictures`). On a computer's page it is `editable`: a small
/// pencil badge on its rim made of the system's Liquid Glass
/// (`UIGlassEffect`), and a press opens its native menu from it, "Change
/// avatar" and "Edit name". Each asks the agent in Happy's conversation;
/// nothing here changes the agent itself (`ChiefOfStaffAsk`), but a Happy
/// Cloud server's name, which "Edit name" renames (`ServerRename`). A Happy
/// account's picture is only the picture: no badge, no menu.
final class AgentEditButton: UIButton {
    private let avatar = UIImageView()
    private let badge = UIVisualEffectView(effect: UIGlassEffect(style: .regular))
    private let pencil = UIImageView(image: Glyphs.image("pencil", size: AgentEditButtonLayout.Metrics.pencil))
    private let layoutFrames = AgentEditButtonLayout()

    /// The agent's picture or placeholder; nil, until it is decoded, an
    /// empty circle.
    var picture: UIImage? {
        didSet { if picture !== oldValue { showPicture(fade: oldValue != nil) } }
    }

    /// The placeholder's seed when `picture` is the placeholder: it moves
    /// with Animated Avatars on (`ProfilePictures.liveSeed`).
    var liveSeed: String? {
        didSet { if liveSeed != oldValue { live.animate(seed: liveSeed) } }
    }
    private let live = AvatarPlaceholderSlot()

    /// What each menu item asks for.
    var ask: (@MainActor (ChatPrefill) -> Void)?

    /// Whether the menu has "Edit name": not for a cloud member who may not
    /// rename the server.
    var nameable = true {
        didSet { if nameable != oldValue { showEditable() } }
    }

    /// The pencil and the menu, a computer's; without them, a picture.
    var editable = true {
        didSet { if editable != oldValue { showEditable() } }
    }

    /// What the badge shows, for the raster test.
    var badgeView: UIView { badge }

    override init(frame: CGRect) {
        super.init(frame: CGRect(origin: frame.origin, size: AgentEditButtonLayout().size))
        avatar.clipsToBounds = true
        avatar.isUserInteractionEnabled = false
        addSubview(avatar)
        live.liveHost = avatar
        badge.isUserInteractionEnabled = false
        pencil.tintColor = UIColor(Palette.settingsText)
        pencil.contentMode = .center
        badge.contentView.addSubview(pencil)
        addSubview(badge)
        showPicture()
        showEditable()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var intrinsicContentSize: CGSize { layoutFrames.size }
    override func sizeThatFits(_ size: CGSize) -> CGSize { layoutFrames.size }

    override func layoutSubviews() {
        super.layoutSubviews()
        avatar.frame = layoutFrames.avatar
        avatar.layer.cornerRadius = layoutFrames.avatar.height / 2
        badge.frame = layoutFrames.badge
        badge.cornerConfiguration = .corners(radius: .fixed(Double(layoutFrames.badge.height / 2)))
        pencil.frame = layoutFrames.pencil
    }

    private func showPicture(fade: Bool = false) {
        if let picture {
            ImageFade.show(picture, in: avatar, fade: fade)
            avatar.backgroundColor = nil
        } else {
            avatar.image = nil
            avatar.backgroundColor = UIColor(Palette.settingsAddFill)
        }
        avatar.contentMode = .scaleAspectFill
    }

    /// The server's own Edit, where it takes every avatar kind
    /// (`entityAvatarsEverywhere`): one item for its name and picture, in
    /// place of the asks; greyed where the person may not change it.
    var edit: (enabled: Bool, run: @MainActor () -> Void)? {
        didSet { showEditable() }
    }

    private func showEditable() {
        badge.isHidden = !editable
        showsMenuAsPrimaryAction = editable
        if let edit, editable {
            menu = UIMenu(children: [UIAction(title: Strings.EntityIcons.edit, image: Glyphs.image("create-outline", size: 20), identifier: .init("entity-edit"),
                                              attributes: edit.enabled ? [] : .disabled) { _ in edit.run() }])
        } else {
            menu = editable ? Self.menu(nameable: nameable) { [weak self] in self?.ask?($0) } : nil
        }
        isUserInteractionEnabled = editable
        accessibilityIdentifier = editable ? "settings-agent-menu" : "settings-avatar"
        accessibilityLabel = editable ? Strings.AgentMenu.button : nil
    }

    static func menu(nameable: Bool = true, _ ask: @escaping @MainActor (ChatPrefill) -> Void) -> UIMenu {
        let avatar = UIAction(title: Strings.AgentMenu.changeAvatar, image: Glyphs.image("image-outline", size: 20), identifier: .init("agent-change-avatar")) { _ in ask(.agentAvatar) }
        let name = UIAction(title: Strings.AgentMenu.editName, image: Glyphs.image("pencil", size: 20), identifier: .init("agent-edit-name")) { _ in ask(.agentName) }
        return UIMenu(children: nameable ? [avatar, name] : [avatar])
    }
}
#endif
