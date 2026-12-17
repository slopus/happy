#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A pin group's icon, chosen: one of the glyphs the app ships
/// (`PinGlyphs.choices`) in a grid (`PinIconGridLayout`), or a photo from
/// the library (the bar's Choose photo…). A folder's (§1.11) may be an
/// emoji too: the picker's own first (`FolderEmoji.choices`), or any the
/// person types in the field over them. Pushed in its own navigation
/// controller, with the standard bar; Cancel chooses nothing.
final class PinIconPickerViewController: UIViewController {
    enum Choice {
        case glyph(String)
        case emoji(String)
        case photo(UIImage)
    }

    private let current: String?
    private let currentEmoji: String?
    private let emoji: Bool
    private let field = EmojiField()
    private let emojiTitle = UILabel()
    private let iconsTitle = UILabel()
    private var emojiTiles: [UIButton] = []
    private let chosen: (Choice?) -> Void
    private let scroll = UIScrollView()
    private var tiles: [UIButton] = []
    private var picker: ProfilePhotoPicker?
    private var done = false

    /// `current`: the glyph the group wears now, marked in the grid;
    /// `emoji`: emoji are offered too, `currentEmoji` the one it wears.
    init(title: String, current: String?, emoji: Bool = false, currentEmoji: String? = nil, chosen: @escaping (Choice?) -> Void) {
        self.current = current
        self.emoji = emoji
        self.currentEmoji = currentEmoji
        self.chosen = chosen
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The picker in a sheet of its own, over `controller`.
    static func present(title: String, current: String?, emoji: Bool = false, currentEmoji: String? = nil, from controller: UIViewController, chosen: @escaping (Choice?) -> Void) {
        let picker = PinIconPickerViewController(title: title, current: current, emoji: emoji, currentEmoji: currentEmoji, chosen: chosen)
        let navigation = UINavigationController(rootViewController: picker)
        navigation.presentationController?.delegate = picker
        controller.present(navigation, animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.groupedGround)
        navigationItem.leftBarButtonItem = UIBarButtonItem(title: Strings.Pins.cancel, primaryAction: UIAction { [weak self] _ in self?.finish(nil) })
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: Strings.Pins.choosePhoto, primaryAction: UIAction { [weak self] _ in self?.choosePhoto() })
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .onDrag
        view.addSubview(scroll)
        if emoji { addEmoji() }
        for name in PinGlyphs.choices {
            let tile = UIButton(type: .system)
            tile.setImage(PinGlyphs.image(name, size: PinIconGridLayout.Metrics.glyph), for: .normal)
            tile.tintColor = UIColor(name == current ? Palette.rowTextActive : Palette.rowText)
            tile.backgroundColor = UIColor(name == current ? Palette.groupedCellHighlight : Palette.groupedCard)
            tile.layer.cornerRadius = PinIconGridLayout.Metrics.radius
            tile.layer.cornerCurve = .continuous
            tile.accessibilityLabel = name.replacingOccurrences(of: "-outline", with: "").replacingOccurrences(of: "-", with: " ")
            tile.accessibilityIdentifier = "pin-icon:\(name)"
            if name == current { tile.accessibilityTraits.insert(.selected) }
            tile.addAction(UIAction { [weak self] _ in self?.finish(.glyph(name)) }, for: .primaryActionTriggered)
            scroll.addSubview(tile)
            tiles.append(tile)
        }
    }

    /// The field for any emoji, the picker's own under it, and a title
    /// over each grid.
    private func addEmoji() {
        field.placeholder = Strings.Folders.anyEmoji
        field.text = currentEmoji
        field.borderStyle = .none
        field.backgroundColor = UIColor(Palette.groupedCard)
        field.layer.cornerRadius = PinIconGridLayout.Metrics.radius
        field.layer.cornerCurve = .continuous
        field.textAlignment = .center
        field.font = .systemFont(ofSize: 22)
        field.accessibilityIdentifier = "emoji-field"
        field.addAction(UIAction { [weak self] _ in self?.typed() }, for: .editingChanged)
        scroll.addSubview(field)
        for (label, text) in [(emojiTitle, Strings.Folders.emoji), (iconsTitle, Strings.Folders.icons)] {
            label.text = text.uppercased()
            label.font = .preferredFont(forTextStyle: .footnote)
            label.textColor = UIColor(Palette.settingsSecondary)
            scroll.addSubview(label)
        }
        for value in FolderEmoji.choices {
            let tile = UIButton(type: .custom)
            tile.setImage(.emoji(value, size: PinIconGridLayout.Metrics.glyph * 1.4), for: .normal)
            tile.backgroundColor = UIColor(value == currentEmoji ? Palette.groupedCellHighlight : Palette.groupedCard)
            tile.layer.cornerRadius = PinIconGridLayout.Metrics.radius
            tile.layer.cornerCurve = .continuous
            tile.accessibilityLabel = value
            tile.accessibilityIdentifier = "pin-emoji:\(value)"
            if value == currentEmoji { tile.accessibilityTraits.insert(.selected) }
            tile.addAction(UIAction { [weak self] _ in self?.finish(.emoji(value)) }, for: .primaryActionTriggered)
            scroll.addSubview(tile)
            emojiTiles.append(tile)
        }
    }

    /// The last thing typed, once it is one emoji, is the icon.
    private func typed() {
        guard let last = field.text?.last.map(String.init), FolderEmoji.valid(last), last != currentEmoji else { return }
        finish(.emoji(last))
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = view.bounds.width
        var top: CGFloat = 0
        if emoji {
            typealias M = PinIconGridLayout.Metrics
            let columns = PinIconGridLayout.layout(count: 1, width: width)
            let left = columns.tiles.first?.minX ?? M.side
            field.frame = CGRect(x: left, y: M.top, width: width - 2 * left, height: 44)
            emojiTitle.frame = CGRect(x: left + 4, y: field.frame.maxY + M.top, width: width - 2 * left, height: 18)
            let emojiGrid = PinIconGridLayout.layout(count: emojiTiles.count, width: width, top: emojiTitle.frame.maxY - M.top + 8)
            for (tile, frame) in zip(emojiTiles, emojiGrid.tiles) { tile.frame = frame }
            iconsTitle.frame = CGRect(x: left + 4, y: emojiGrid.contentHeight - M.bottom + M.top, width: width - 2 * left, height: 18)
            top = iconsTitle.frame.maxY - M.top + 8
        }
        let grid = PinIconGridLayout.layout(count: tiles.count, width: width, top: top)
        for (tile, frame) in zip(tiles, grid.tiles) { tile.frame = frame }
        scroll.contentSize = CGSize(width: width, height: grid.contentHeight)
    }

    private func choosePhoto() {
        let picker = ProfilePhotoPicker { [weak self] image in self?.finish(.photo(image)) }
        self.picker = picker
        picker.present(from: self)
    }

    private func finish(_ choice: Choice?) {
        guard !done else { return }
        done = true
        let chosen = chosen
        dismiss(animated: true) { chosen(choice) }
    }
}

/// A field that opens on the emoji keyboard where the person has one.
private final class EmojiField: UITextField {
    override var textInputMode: UITextInputMode? {
        UITextInputMode.activeInputModes.first { $0.primaryLanguage == "emoji" } ?? super.textInputMode
    }
}

extension PinIconPickerViewController: UIAdaptivePresentationControllerDelegate {
    /// Swiped away: nothing chosen.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard !done else { return }
        done = true
        chosen(nil)
    }
}
#endif
