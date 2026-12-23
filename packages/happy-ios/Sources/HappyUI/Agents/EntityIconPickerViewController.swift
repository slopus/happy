#if canImport(UIKit)
import HappyCore
import HappyDrawing
import HappyLayout
import UIKit

/// Change Icon…'s sheet for a task, a Space or a channel, as desktop's
/// picker has it: the title beside the icon as it stands, Upload image
/// under it, then the server's colours and icons
/// (`GET /v0/entity-icons`). The server renders every icon; a tile is its
/// picture in the colour chosen, read again when the colour changes. Done sets what changed and closes once the
/// server took it; the rows follow its answer and events, never this sheet.
@MainActor
final class EntityIconPickerViewController: UIViewController, UITextFieldDelegate {
    struct Subject {
        var target: EntityIconTarget
        /// Its name as the person reads it, and as the field edits it.
        var name: String
        /// Whether the field renames it: a Space's where the server renames
        /// Spaces (`capabilities.entityPictures`).
        var renamable: Bool
        /// What it wears now, drawn until another is picked.
        var mark: Row.Mark?
        /// The catalog icon it wears, if it does: picked at the start.
        var icon: EntityIcon?
        /// Whether it has an icon of its own to remove.
        var removable: Bool
        /// The colour of the custom icon it wears, if it does: chosen at
        /// the start, and a colour chosen re-tints it.
        var customColor: String? = nil
        /// Whether the server has icons for it: its grid and colours. A
        /// bot's take them where the server has icons for bots
        /// (`capabilities.entityPictures`).
        var icons = false
        /// A Space's version, which its rename names (`If-Match`).
        var version: String? = nil
    }

    /// What Done asks for: a new name, and a catalog icon or the custom
    /// icon it wears in a new colour.
    struct Change {
        var name: String?
        var icon: EntityIcon?
        var retint: String?
    }

    private let subject: Subject
    private let images: Images?
    private let catalog: () async -> EntityIconCatalog?
    private let commit: (Change) async -> Bool
    private let upload: () -> Void
    private let remove: () async -> Bool

    private var icons: [String] = []
    private var colors: [String] = []
    private var picked: String?
    private var color = ""
    private var busy = false

    private let scroll = UIScrollView()
    private let preview = UIImageView()
    private let previewPicture = MarkPicture()
    private let field = UITextField()
    private let colorLabel = UILabel()
    private let gridLabel = UILabel()
    private var swatches: [UIButton] = []
    private var tiles: [IconTile] = []
    private let uploadButton = UIButton(type: .system)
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
            color = icon.color
        } else if let custom = subject.customColor {
            color = custom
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
        preview.backgroundColor = UIColor(Palette.inputBackground)
        scroll.addSubview(preview)

        field.text = subject.name
        field.placeholder = Strings.EntityIcons.name
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.borderStyle = .none
        field.backgroundColor = UIColor(Palette.inputBackground)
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

        for (label, text) in [(colorLabel, Strings.EntityIcons.color), (gridLabel, Strings.EntityIcons.icons)] {
            label.text = text.uppercased()
            label.font = .preferredFont(forTextStyle: .footnote)
            label.adjustsFontForContentSizeCategory = true
            label.textColor = UIColor(Palette.groupedSectionTitle)
            scroll.addSubview(label)
        }

        var upload = UIButton.Configuration.plain()
        upload.title = Strings.EntityIcons.upload
        upload.image = UIImage(systemName: "photo")
        upload.imagePadding = 8
        upload.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(textStyle: .body)
        upload.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = .preferredFont(forTextStyle: .body)
            return attributes
        }
        uploadButton.configuration = upload
        uploadButton.tintColor = UIColor(Palette.text)
        uploadButton.backgroundColor = UIColor(Palette.inputBackground)
        uploadButton.layer.cornerRadius = 10
        uploadButton.layer.cornerCurve = .continuous
        uploadButton.accessibilityIdentifier = "entity-icon-upload"
        uploadButton.addAction(UIAction { [weak self] _ in self?.uploadTapped() }, for: .primaryActionTriggered)
        scroll.addSubview(uploadButton)

        removeButton.setTitle(Strings.EntityIcons.remove, for: .normal)
        removeButton.setTitleColor(UIColor(Palette.textDestructive), for: .normal)
        removeButton.titleLabel?.font = .preferredFont(forTextStyle: .body)
        removeButton.titleLabel?.adjustsFontForContentSizeCategory = true
        removeButton.backgroundColor = UIColor(Palette.inputBackground)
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
        let layout = EntityIconPickerLayout(width: view.bounds.width, safe: safe, colors: colors.count, tiles: icons.count,
                                            removable: subject.removable, label: label)
        preview.frame = layout.preview
        field.frame = layout.field
        uploadButton.frame = layout.upload
        colorLabel.isHidden = layout.colorLabel == nil
        colorLabel.frame = layout.colorLabel ?? .zero
        for (button, frame) in zip(swatches, layout.colors) { button.frame = frame; button.layer.cornerRadius = frame.height / 2 }
        gridLabel.isHidden = layout.gridLabel == nil
        gridLabel.frame = layout.gridLabel ?? .zero
        for (tile, frame) in zip(tiles, layout.tiles) {
            tile.frame = frame
            tile.picture.frame = CGRect(origin: .zero, size: frame.size)
        }
        removeButton.frame = layout.remove ?? .zero
        scroll.contentSize = CGSize(width: view.bounds.width, height: layout.contentHeight)
    }

    // MARK: The server's icons

    private func take(_ catalog: EntityIconCatalog) {
        icons = catalog.icons
        colors = catalog.colors
        guard !colors.isEmpty else { icons = []; return }
        if !colors.contains(color) { color = colors[0] }
        swatches = colors.map(swatch)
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

    private func swatch(_ color: String) -> UIButton {
        let button = UIButton(type: .custom)
        let rgba = RGBA(hex: color) ?? .clear
        button.backgroundColor = UIColor(ColorToken(light: rgba, dark: rgba))
        button.accessibilityLabel = Strings.EntityIcons.color + " " + color
        button.accessibilityIdentifier = "entity-icon-color-" + color.dropFirst()
        button.addAction(UIAction { [weak self] _ in self?.choose(color) }, for: .primaryActionTriggered)
        scroll.addSubview(button)
        return button
    }

    private func choose(_ color: String) {
        self.color = color
        showColors()
    }

    private func pick(_ name: String) {
        picked = name
        showColors()
    }

    /// The row's ring, every tile in the colour, and the preview.
    private func showColors() {
        for (button, each) in zip(swatches, colors) { ring(button, on: each == color) }
        for (tile, name) in zip(tiles, icons) {
            let icon = EntityIcon(name: name, color: color)
            tile.show(icon.path, images: images, points: EntityIconPickerMetrics.tile, scale: traitCollection.displayScale)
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
        let scale = traitCollection.displayScale, points = EntityIconPickerMetrics.preview
        let pixels = Int(points * max(1, scale))
        preview.backgroundColor = UIColor(Palette.inputBackground)
        if let picked, !color.isEmpty {
            preview.backgroundColor = UIColor(MarkTint.icon(color))
            previewPicture.loadIcon(EntityIcon(name: picked, color: color).path, points: points, scale: scale, images: images, into: preview)
        } else if case .icon(let path, let worn)? = subject.mark {
            // A custom icon: the server's, in the colour it wears until Done.
            preview.backgroundColor = UIColor(MarkTint.icon(color.isEmpty ? worn : color))
            previewPicture.loadIcon(path, points: points, scale: scale, images: images, into: preview)
        } else if case .image(let path, let thumbhash)? = subject.mark {
            preview.contentMode = .scaleAspectFill
            previewPicture.load(path, thumbhash: thumbhash, pixels: pixels, images: images, into: preview)
        }
    }

    // MARK: Done, Upload, Remove

    private var change: Change {
        var change = Change()
        let typed = (field.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if subject.renamable, !typed.isEmpty, typed != subject.name { change.name = typed }
        if let picked, !color.isEmpty {
            let icon = EntityIcon(name: picked, color: color)
            if icon != subject.icon { change.icon = icon }
        } else if let custom = subject.customColor, !color.isEmpty, color != custom {
            change.retint = color
        }
        return change
    }

    private func done() {
        let change = change
        guard change.name != nil || change.icon != nil || change.retint != nil else { return dismiss(animated: true) }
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

    #if DEBUG || HAPPY_FIXTURES
    /// The harness's taps: a tile and a colour; `bottom` scrolls to the end.
    func drive(pick name: String?, color: String?, bottom: Bool = false) {
        if let color, colors.contains(color) { choose(color) }
        if let name, icons.contains(name) { pick(name) }
        guard bottom else { return }
        view.layoutIfNeeded()
        scroll.setContentOffset(CGPoint(x: 0, y: max(0, scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom)), animated: false)
    }
    #endif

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

    func show(_ path: String, images: Images?, points: CGFloat, scale: CGFloat) {
        loader.loadIcon(path, points: points, scale: scale, images: images, into: picture)
    }
}
/// An icon on its own tinted tile, where a picture would be drawn
/// edge to edge (a Space's card).
final class EntityIconTileView: UIView {
    private let picture = UIImageView()
    private let loader = MarkPicture()

    init(path: String, color: String, frame: CGRect, radius: CGFloat, displayScale: CGFloat, images: Images?) {
        super.init(frame: frame)
        backgroundColor = UIColor(MarkTint.icon(color))
        layer.cornerRadius = radius
        layer.cornerCurve = .continuous
        picture.contentMode = .scaleAspectFit
        addSubview(picture)
        let side = EntityIconMark.icon(in: CGRect(origin: .zero, size: frame.size)).width
        loader.loadIcon(path, points: side, scale: displayScale, images: images, into: picture)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        picture.frame = EntityIconMark.icon(in: bounds)
    }
}
#endif
