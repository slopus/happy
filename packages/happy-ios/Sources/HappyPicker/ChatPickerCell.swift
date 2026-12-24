#if canImport(UIKit)
import HappyCore
import HappyDrawing
import HappyLayout
import UIKit

/// One chat in the picker, wearing the sidebar's mark (`ChatPickerLayout`).
final class ChatPickerCell: UITableViewCell {
    static let identifier = "chat"

    private let tile = UIView()
    private let picture = UIImageView()
    private let seedling = MarkView()
    private let title = UILabel()
    private let time = UILabel()
    private let line = UILabel()
    private let markPicture = MarkPicture()
    private var placeholder: Task<Void, Never>?
    private var chat: ChatPicker.Chat?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = UIColor(Palette.groupedCard)
        let selected = UIView()
        selected.backgroundColor = UIColor(Palette.groupedCellHighlight)
        selectedBackgroundView = selected
        tile.layer.cornerRadius = GroupedSidebarMetrics.tileRadius
        tile.layer.cornerCurve = .continuous
        picture.clipsToBounds = true
        picture.layer.cornerCurve = .continuous
        title.textColor = UIColor(Palette.rowTextActive)
        line.textColor = UIColor(Palette.settingsSecondary)
        time.textColor = UIColor(Palette.settingsSecondary)
        time.textAlignment = .right
        for view in [tile, seedling, picture, title, time, line] { contentView.addSubview(view) }
        isAccessibilityElement = true
        accessibilityTraits = .button
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.applyFonts() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { placeholder?.cancel() }

    private static func font(_ weight: Fonts.Weight, _ size: CGFloat, _ traits: UITraitCollection) -> UIFont {
        Fonts.ui(weight, size: size * TextEnvironment(traits).scale.multiplier)
    }

    private func applyFonts() {
        typealias M = ChatPickerLayout.Metrics
        let name = Self.font(.medium, M.titleSize, traitCollection)
        title.font = chat?.isPlaceholder == true ? Fonts.italic(name) : name
        line.font = Self.font(.regular, M.lineSize, traitCollection)
        time.font = Self.font(.regular, M.timeSize, traitCollection)
        setNeedsLayout()
    }

    /// Every row's height at this text size.
    static func height(_ traits: UITraitCollection) -> CGFloat {
        typealias M = ChatPickerLayout.Metrics
        return ChatPickerLayout(width: 0, titleHeight: font(.medium, M.titleSize, traits).lineHeight.rounded(.up),
                                lineHeight: font(.regular, M.lineSize, traits).lineHeight.rounded(.up), hasLine: true).height
    }

    func show(_ chat: ChatPicker.Chat, time words: String?, images: Images?) {
        let marked = self.chat?.mark == chat.mark && self.chat?.kind == chat.kind
        self.chat = chat
        title.text = chat.title
        title.textColor = UIColor(chat.isPlaceholder ? Palette.settingsSecondary : Palette.rowTextActive)
        line.text = chat.line
        line.isHidden = chat.line == nil
        time.text = words
        time.isHidden = words == nil
        accessibilityLabel = [chat.title, chat.line, words].compactMap { $0 }.joined(separator: ", ")
        accessibilityIdentifier = switch chat.destination {
        case .channel(let id): "chat-channel-\(id)"
        case .agent(let id): "chat-agent-\(id)"
        case .person(let id): "chat-person-\(id)"
        }
        if !marked { applyMark(chat, images: images) }
        applyFonts()
    }

    private func applyMark(_ chat: ChatPicker.Chat, images: Images?) {
        markPicture.cancel()
        placeholder?.cancel()
        placeholder = nil
        seedling.isHidden = true
        picture.isHidden = false
        picture.image = nil
        picture.contentMode = .scaleAspectFill
        picture.layer.cornerRadius = GroupedSidebarMetrics.tileRadius
        let tint = MarkTint.of(chat.row)
        tile.isHidden = tint == nil
        switch chat.mark {
        case .none:
            picture.isHidden = true
        case .happy:
            picture.image = ClayIconImages.chiefOfStaff
        case .seedling(let seed):
            picture.isHidden = true
            seedling.isHidden = false
            seedling.seed = seed
        case .clay(let slug):
            picture.contentMode = .scaleAspectFit
            picture.layer.cornerRadius = 0
            picture.image = ClayIconImages.image(slug)
        case .glyph(let name):
            tile.backgroundColor = tint.map { UIColor($0.fill) }
            picture.tintColor = tint.map { UIColor($0.ink) }
            picture.contentMode = .center
            picture.layer.cornerRadius = 0
            picture.image = Glyphs.image(name, size: GroupedSidebarMetrics.tileGlyph)
        case .icon(let path, let face):
            // On its tinted tile, two thirds of it (`layoutSubviews`).
            tile.backgroundColor = tint.map { UIColor($0.fill) }
            picture.contentMode = .scaleAspectFit
            picture.layer.cornerRadius = 0
            markPicture.loadIcon(path, face: face, points: Metrics.mark, scale: traitCollection.displayScale, images: images, into: picture)
        case .image(let path, let thumbhash):
            markPicture.load(path, thumbhash: thumbhash, pixels: Int(Metrics.mark * 3), images: images, into: picture)
        case .placeholder(let seed):
            if let image = AvatarPlaceholderImages.cached(seed: seed, side: Metrics.mark) { picture.image = image; return }
            placeholder = Task { [weak self] in
                let image = await AvatarPlaceholderImages.image(seed: seed, side: Metrics.mark)
                if !Task.isCancelled { self?.picture.image = image }
            }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = ChatPickerLayout(width: contentView.bounds.width, titleHeight: title.font.lineHeight.rounded(.up), lineHeight: line.font.lineHeight.rounded(.up),
                                      time: time.isHidden ? nil : time.sizeThatFits(.zero), hasLine: !line.isHidden)
        for view in [tile, picture, seedling] { view.frame = layout.mark }
        if chat?.mark.isIcon == true { picture.frame = EntityIconMark.icon(in: layout.mark) }
        title.frame = layout.title
        if let frame = layout.time { time.frame = frame }
        if let frame = layout.line { line.frame = frame }
        separatorInset.left = layout.title.minX
    }
}
#endif
