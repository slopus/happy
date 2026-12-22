#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Change Icon…'s sheet for a task, a Space or a channel, as desktop's
/// picker has it: the title beside the icon as it stands, the server's
/// icons with an Upload tile after them, and a shape colour and a fill
/// colour from its palette (`GET /v0/entity-icons`). The server renders
/// every icon; a tile is its picture in the colours chosen, read again
/// when a colour changes. Done sets what changed and closes once the
/// server took it; the rows follow its answer and events, never this sheet.
@MainActor
final class EntityIconPickerViewController: UIViewController, UITextFieldDelegate {
    struct Subject {
        var target: EntityIconTarget
        /// Its name as the person reads it, and as the field edits it.
        var name: String
        /// Whether the field renames it; a Space's has no rename here.
        var renamable: Bool
        /// What it wears now, drawn until another is picked.
        var mark: Row.Mark?
        /// The built-in icon it wears, if it does: picked at the start.
        var icon: EntityIcon?
        /// Whether it has an icon of its own to remove.
        var removable: Bool
    }

    /// What Done asks for: a new name, a new icon, or both.
    struct Change {
        var name: String?
        var icon: EntityIcon?
    }

    private let subject: Subject
    private let images: Images?
    private let catalog: () async -> EntityIconCatalog?
    private let commit: (Change) async -> Bool
    private let upload: () -> Void
    private let remove: () async -> Bool

    private var icons: [String] = []
    private var palette: [EntityIconCatalog.Pair] = []
    private var picked: String?
    private var primary = ""
    private var secondary = ""
    /// The person chose the fill: a new shape colour no longer moves it.
    private var fillChosen = false
    private var busy = false

    private let scroll = UIScrollView()
    private let preview = UIImageView()
    private let previewPicture = MarkPicture()
    private let field = UITextField()
    private let shapeLabel = UILabel()
    private let fillLabel = UILabel()
    private let gridLabel = UILabel()
    private var shapes: [UIButton] = []
    private var fills: [UIButton] = []
    private var tiles: [IconTile] = []
    private let uploadTile = UIButton(type: .system)
    private let removeButton = UIButton(type: .system)

    init(_ subject: Subject, images: Images?, catalog: @escaping () async -> EntityIconCatalog?,
         commit: @escaping (Change) async -> Bool, upload: @escaping () -> Void, remove: @escaping () async -> Bool) {
        self.subject = subject
        self.images = images
        self.catalog = catalog
        self.commit = commit
        self.upload = upload
        self.remove = remove
        super.init(nibName: nil, bundle: nil)
        if let icon = subject.icon {
            picked = icon.name
            primary = icon.primary
            secondary = icon.secondary
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "entity-icon-picker"
        title = Strings.EntityIcons.title
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        let done = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.done() })
        done.accessibilityIdentifier = "entity-icon-done"
        navigationItem.rightBarButtonItem = done

        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        view.addSubview(scroll)

        preview.contentMode = .scaleAspectFill
        preview.clipsToBounds = true
        preview.layer.cornerRadius = EntityIconPickerMetrics.previewRadius
        preview.layer.cornerCurve = .continuous
        preview.backgroundColor = UIColor(Palette.surface)
        scroll.addSubview(preview)

        field.text = subject.name
        field.placeholder = Strings.EntityIcons.name
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.borderStyle = .none
        field.backgroundColor = UIColor(Palette.surface)
        field.layer.cornerRadius = 10
        field.layer.cornerCurve = .continuous
        field.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 1))
        field.leftViewMode = .always
        field.clearButtonMode = .whileEditing
        field.returnKeyType = .done
        field.delegate = self
        field.isEnabled = subject.renamable
        field.textColor = UIColor(subject.renamable ? Palette.text : Palette.textSecondary)
        field.accessibilityIdentifier = "entity-icon-name"
        scroll.addSubview(field)

        for (label, text) in [(shapeLabel, Strings.EntityIcons.shape), (fillLabel, Strings.EntityIcons.fill), (gridLabel, Strings.EntityIcons.icons)] {
            label.text = text.uppercased()
            label.font = .preferredFont(forTextStyle: .footnote)
            label.adjustsFontForContentSizeCategory = true
            label.textColor = UIColor(Palette.groupedSectionTitle)
            scroll.addSubview(label)
        }

        var upload = UIButton.Configuration.plain()
        upload.image = UIImage(systemName: "photo.badge.plus")
        upload.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 20, weight: .regular)
        uploadTile.configuration = upload
        uploadTile.tintColor = UIColor(Palette.text)
        uploadTile.backgroundColor = UIColor(Palette.surface)
        uploadTile.layer.cornerRadius = EntityIconPickerMetrics.tileRadius
        uploadTile.layer.cornerCurve = .continuous
        uploadTile.accessibilityLabel = Strings.EntityIcons.upload
        uploadTile.accessibilityIdentifier = "entity-icon-upload"
        uploadTile.addAction(UIAction { [weak self] _ in self?.uploadTapped() }, for: .primaryActionTriggered)
        scroll.addSubview(uploadTile)

        removeButton.setTitle(Strings.EntityIcons.remove, for: .normal)
        removeButton.setTitleColor(UIColor(Palette.textDestructive), for: .normal)
        removeButton.titleLabel?.font = .preferredFont(forTextStyle: .body)
        removeButton.titleLabel?.adjustsFontForContentSizeCategory = true
        removeButton.backgroundColor = UIColor(Palette.surface)
        removeButton.layer.cornerRadius = 10
        removeButton.layer.cornerCurve = .continuous
        removeButton.isHidden = !subject.removable
        removeButton.accessibilityIdentifier = "entity-icon-remove"
        removeButton.addAction(UIAction { [weak self] _ in self?.removeTapped() }, for: .primaryActionTriggered)
        scroll.addSubview(removeButton)

        showPreview()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.showColors() }
        Task { [weak self] in
            guard let catalog = await self?.catalog(), let self else { return }
            take(catalog)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let label = ceil(gridLabel.sizeThatFits(CGSize(width: view.bounds.width, height: .greatestFiniteMagnitude)).height)
        let safe = LayoutInsets(top: 0, left: view.safeAreaInsets.left, bottom: view.safeAreaInsets.bottom, right: view.safeAreaInsets.right)
        let layout = EntityIconPickerLayout(width: view.bounds.width, safe: safe, colors: palette.count, tiles: icons.count + 1,
                                            removable: subject.removable, label: label)
        preview.frame = layout.preview
        field.frame = layout.field
        shapeLabel.isHidden = layout.shapeLabel == nil
        fillLabel.isHidden = layout.fillLabel == nil
        shapeLabel.frame = layout.shapeLabel ?? .zero
        fillLabel.frame = layout.fillLabel ?? .zero
        for (button, frame) in zip(shapes, layout.shapes) { button.frame = frame; button.layer.cornerRadius = frame.height / 2 }
        for (button, frame) in zip(fills, layout.fills) { button.frame = frame; button.layer.cornerRadius = frame.height / 2 }
        gridLabel.frame = layout.gridLabel
        for (tile, frame) in zip(tiles, layout.tiles) {
            tile.frame = frame
            tile.picture.frame = EntityIconPickerLayout.icon(in: CGRect(origin: .zero, size: frame.size))
        }
        uploadTile.frame = layout.tiles.last ?? .zero
        removeButton.frame = layout.remove ?? .zero
        scroll.contentSize = CGSize(width: view.bounds.width, height: layout.contentHeight)
    }

    // MARK: The server's icons

    private func take(_ catalog: EntityIconCatalog) {
        icons = catalog.icons
        palette = catalog.palette
        guard !palette.isEmpty else { icons = []; return }
        if !palette.contains(where: { $0.primary == primary }) {
            primary = palette[0].primary
            secondary = palette[0].secondary
        }
        // A fill that isn't its shape's pair was chosen by someone.
        fillChosen = catalog.secondary(for: primary) != secondary
        if !palette.contains(where: { $0.secondary == secondary }) { secondary = catalog.secondary(for: primary) ?? palette[0].secondary }
        shapes = palette.map { swatch($0.primary, shape: true) }
        fills = palette.map { swatch($0.secondary, shape: false) }
        tiles = icons.map { name in
            let tile = IconTile()
            tile.accessibilityLabel = name
            tile.accessibilityIdentifier = "entity-icon-" + name
            tile.addAction(UIAction { [weak self] _ in self?.pick(name) }, for: .primaryActionTriggered)
            scroll.addSubview(tile)
            return tile
        }
        showColors()
        view.setNeedsLayout()
    }

    private func swatch(_ color: String, shape: Bool) -> UIButton {
        let button = UIButton(type: .custom)
        button.backgroundColor = UIColor(ColorToken(color))
        button.accessibilityLabel = (shape ? Strings.EntityIcons.shape : Strings.EntityIcons.fill) + " " + color
        button.accessibilityIdentifier = (shape ? "entity-icon-shape-" : "entity-icon-fill-") + color.dropFirst()
        button.addAction(UIAction { [weak self] _ in shape ? self?.chooseShape(color) : self?.chooseFill(color) }, for: .primaryActionTriggered)
        scroll.addSubview(button)
        return button
    }

    private func chooseShape(_ color: String) {
        primary = color
        if !fillChosen, let pair = palette.first(where: { $0.primary == color }) { secondary = pair.secondary }
        showColors()
    }

    private func chooseFill(_ color: String) {
        secondary = color
        fillChosen = true
        showColors()
    }

    private func pick(_ name: String) {
        picked = name
        showColors()
    }

    /// The rows' rings, every tile in the colours, and the preview.
    private func showColors() {
        for (button, pair) in zip(shapes, palette) { ring(button, on: pair.primary == primary) }
        for (button, pair) in zip(fills, palette) { ring(button, on: pair.secondary == secondary) }
        for (tile, name) in zip(tiles, icons) {
            let icon = EntityIcon(name: name, primary: primary, secondary: secondary)
            tile.show(icon.path, images: images, pixels: Int(EntityIconPickerMetrics.tileIcon * traitCollection.displayScale))
            tile.layer.borderColor = UIColor(Palette.text).resolvedColor(with: traitCollection).cgColor
            tile.isSelected = name == picked
        }
        showPreview()
    }

    private func ring(_ button: UIButton, on: Bool) {
        button.layer.borderColor = UIColor(Palette.text).resolvedColor(with: traitCollection).cgColor
        button.layer.borderWidth = on ? 3 : 0
        button.isSelected = on
        button.accessibilityTraits = on ? [.button, .selected] : .button
    }

    private func showPreview() {
        let pixels = Int(EntityIconPickerMetrics.preview * max(1, traitCollection.displayScale))
        if let picked, !primary.isEmpty {
            previewPicture.load(EntityIcon(name: picked, primary: primary, secondary: secondary).path, thumbhash: nil, pixels: pixels, images: images, into: preview)
        } else if case .image(let path, let thumbhash)? = subject.mark {
            previewPicture.load(path, thumbhash: thumbhash, pixels: pixels, images: images, into: preview)
        }
    }

    // MARK: Done, Upload, Remove

    private var change: Change {
        var change = Change()
        let typed = (field.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if subject.renamable, !typed.isEmpty, typed != subject.name { change.name = typed }
        if let picked, !primary.isEmpty {
            let icon = EntityIcon(name: picked, primary: primary, secondary: secondary)
            if icon != subject.icon { change.icon = icon }
        }
        return change
    }

    private func done() {
        let change = change
        guard change.name != nil || change.icon != nil else { return dismiss(animated: true) }
        run { [commit] in await commit(change) }
    }

    private func removeTapped() {
        run { [remove] in await remove() }
    }

    private func uploadTapped() {
        guard !busy else { return }
        let upload = upload
        dismiss(animated: true) { upload() }
    }

    /// Holds the sheet while the server answers; it closes once it took it,
    /// and stays for another try when it didn't (its alert said why).
    private func run(_ work: @escaping () async -> Bool) {
        guard !busy else { return }
        busy = true
        view.isUserInteractionEnabled = false
        navigationItem.rightBarButtonItem?.isEnabled = false
        Task { [weak self] in
            let ok = await work()
            guard let self else { return }
            busy = false
            view.isUserInteractionEnabled = true
            navigationItem.rightBarButtonItem?.isEnabled = true
            if ok { dismiss(animated: true) }
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }
}

/// One of the server's icons in the grid, as it renders it.
private final class IconTile: UIControl {
    let picture = UIImageView()
    private let loader = MarkPicture()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(Palette.surface)
        layer.cornerRadius = EntityIconPickerMetrics.tileRadius
        layer.cornerCurve = .continuous
        picture.contentMode = .scaleAspectFit
        picture.isUserInteractionEnabled = false
        addSubview(picture)
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var isSelected: Bool {
        didSet {
            layer.borderWidth = isSelected ? 2 : 0
            accessibilityTraits = isSelected ? [.button, .selected] : .button
        }
    }

    func show(_ path: String, images: Images?, pixels: Int) {
        loader.load(path, thumbhash: nil, pixels: pixels, images: images, into: picture)
    }
}
#endif
