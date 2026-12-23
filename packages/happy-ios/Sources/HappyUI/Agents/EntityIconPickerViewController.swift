#if canImport(UIKit)
import HappyCore
import HappyDrawing
import HappyLayout
import UIKit

/// Edit's sheet for a task, a Space, a channel or a bot, as desktop's
/// picker has it: the title beside its face as it stands, Upload image under
/// it, then the server's faces (`GET /v0/entity-icons`) in tabs: Icons in a
/// colour, its colour art, and emoji to search. The server renders every
/// face; a tile is its picture, read again when the colour or the
/// appearance changes (dark mode has its own tones). Done sets what changed
/// and closes once the server took it; the rows follow its answer and
/// events, never this sheet.
@MainActor
final class EntityIconPickerViewController: UIViewController, UITextFieldDelegate, UICollectionViewDataSource, UICollectionViewDelegate {
    struct Subject {
        var target: EntityIconTarget
        /// Its name as the person reads it, and as the field edits it.
        var name: String
        /// Whether the field renames it: a Space's where the server renames
        /// Spaces (`capabilities.entityPictures`).
        var renamable: Bool
        /// What it wears now, drawn until another is picked, as its row
        /// draws it: a glyph on the tile its row tints (`markTint`).
        var mark: Row.Mark?
        var markTint: (ink: ColorToken, fill: ColorToken)? = nil
        /// The catalog icon, art or emoji it wears, if it does: picked at the start.
        var pick: EntityPick?
        /// Whether it has a face of its own to remove.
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
        /// Whether the server has colour art and emoji for it
        /// (`capabilities.entityArt`, `.entityEmoji`), where it has icons.
        var art = false
        var emoji = false
        /// Whether the person may change its picture: without it the sheet
        /// is its name alone. Edit is greyed, never hidden, where they may
        /// change neither (`renamable` too).
        var editable = true
        /// Remove puts its built-in picture back (the Chief of Staff's).
        var restores = false
        /// How its name is saved, where its kind renames it another way
        /// than the picker knows (an artifact's, the server's).
        var rename: ((String) async throws -> Void)? = nil
    }

    /// What Done asks for: a new name, and a face to set or the custom
    /// icon it wears in a new colour.
    struct Change {
        var name: String?
        var pick: EntityPick?
        var retint: String?
    }

    /// The tabs in their order: Icons (the colour art), Minimal (the
    /// icons in a colour, with the colour row), and Emoji.
    enum Tab: Equatable { case art, icons, emoji }

    /// A run of tiles under its label: the icons, the art, or an emoji category.
    private struct GridSection {
        var title: String?
        var picks: [EntityPick]
    }

    private let subject: Subject
    private let images: Images?
    private let catalog: () async -> EntityIconCatalog?
    private let commit: (Change) async -> Bool
    private let upload: () -> Void
    private let remove: () async -> Bool

    private var served = EntityIconCatalog(icons: [], colors: [])
    private var tabs: [Tab] = []
    private var shownTab: Tab = .icons
    /// The tile picked: an icon by name (drawn in `color`), art or an emoji.
    private var picked: EntityPick?
    private var color = ""
    private var query = ""
    private var sections: [GridSection] = []
    private var busy = false

    private let grid = PickerGridLayout()
    private lazy var list = UICollectionView(frame: .zero, collectionViewLayout: grid)
    private let preview = UIImageView()
    private let previewPicture = MarkPicture()
    /// What it wears, until something is picked.
    private let worn = DetailMarkView()
    private let field = UITextField()
    private let colorLabel = UILabel()
    /// Measures a section label's height.
    private let measure = UILabel()
    private var swatches: [UIButton] = []
    private let segments = UISegmentedControl()
    private let search = UISearchTextField()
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
        picked = subject.pick
        if case .icon(let icon)? = subject.pick {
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

        list.backgroundColor = .clear
        list.alwaysBounceVertical = true
        list.keyboardDismissMode = .interactive
        list.dataSource = self
        list.delegate = self
        list.register(PickerTileCell.self, forCellWithReuseIdentifier: PickerTileCell.reuse)
        list.register(PickerSectionLabel.self, forSupplementaryViewOfKind: PickerGridLayout.label, withReuseIdentifier: PickerSectionLabel.reuse)
        list.accessibilityIdentifier = "entity-icon-grid"
        view.addSubview(list)

        preview.contentMode = .scaleAspectFill
        preview.clipsToBounds = true
        preview.layer.cornerRadius = EntityIconPickerMetrics.previewRadius
        preview.layer.cornerCurve = .continuous
        preview.backgroundColor = UIColor(Palette.inputBackground)
        list.addSubview(preview)
        worn.isUserInteractionEnabled = false
        worn.images = images
        worn.glyphTint = subject.markTint
        list.addSubview(worn)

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
        list.addSubview(field)

        for label in [colorLabel, measure] {
            label.font = .preferredFont(forTextStyle: .footnote)
            label.adjustsFontForContentSizeCategory = true
            label.textColor = UIColor(Palette.groupedSectionTitle)
        }
        colorLabel.text = Strings.EntityIcons.color.uppercased()
        measure.text = Strings.EntityIcons.icons.uppercased()
        list.addSubview(colorLabel)

        segments.isHidden = true
        segments.accessibilityIdentifier = "entity-icon-tabs"
        segments.addAction(UIAction { [weak self] _ in self?.tabChosen() }, for: .valueChanged)
        list.addSubview(segments)

        search.placeholder = Strings.EntityIcons.searchEmoji
        search.isHidden = true
        search.returnKeyType = .search
        search.delegate = self
        search.accessibilityIdentifier = "entity-icon-search"
        search.addAction(UIAction { [weak self] _ in self?.searched() }, for: .editingChanged)
        list.addSubview(search)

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
        list.addSubview(uploadButton)

        removeButton.setTitle(subject.restores ? Strings.EntityIcons.restore : Strings.EntityIcons.remove, for: .normal)
        removeButton.setTitleColor(UIColor(Palette.textDestructive), for: .normal)
        removeButton.titleLabel?.font = .preferredFont(forTextStyle: .body)
        removeButton.titleLabel?.adjustsFontForContentSizeCategory = true
        removeButton.backgroundColor = UIColor(Palette.inputBackground)
        removeButton.layer.cornerRadius = 10
        removeButton.layer.cornerCurve = .continuous
        removeButton.isHidden = !subject.removable || !subject.editable
        uploadButton.isHidden = !subject.editable
        removeButton.accessibilityIdentifier = "entity-icon-remove"
        removeButton.addAction(UIAction { [weak self] _ in self?.removeTapped() }, for: .primaryActionTriggered)
        list.addSubview(removeButton)

        showPreview()
        // Dark mode draws the tiles, the preview and the rings in its own tones.
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.showColors() }
        Task { [weak self] in
            guard let catalog = await self?.catalog(), let self else { return }
            take(catalog)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        list.frame = view.bounds
        let label = ceil(measure.sizeThatFits(CGSize(width: view.bounds.width, height: .greatestFiniteMagnitude)).height)
        let safe = LayoutInsets(top: 0, left: view.safeAreaInsets.left, bottom: view.safeAreaInsets.bottom, right: view.safeAreaInsets.right)
        let layout = EntityIconPickerLayout(width: view.bounds.width, safe: safe, segments: tabs.count > 1, colors: shownTab == .icons ? swatches.count : 0,
                                            search: shownTab == .emoji, grids: sections.map { .init(count: $0.picks.count, labeled: $0.title != nil) },
                                            tile: shownTab == .emoji ? EntityIconPickerMetrics.emojiTile : EntityIconPickerMetrics.tile,
                                            removable: subject.removable && subject.editable, label: label)
        preview.frame = layout.preview
        worn.frame = layout.preview
        field.frame = layout.field
        uploadButton.frame = layout.upload
        segments.isHidden = layout.segments == nil
        segments.frame = layout.segments ?? .zero
        colorLabel.isHidden = layout.colorLabel == nil
        colorLabel.frame = layout.colorLabel ?? .zero
        for button in swatches { button.isHidden = shownTab != .icons }
        for (button, frame) in zip(swatches, layout.colors) { button.frame = frame; button.layer.cornerRadius = frame.height / 2 }
        search.isHidden = layout.search == nil
        search.frame = layout.search ?? .zero
        removeButton.frame = layout.remove ?? .zero
        if grid.frames != layout {
            grid.frames = layout
            grid.invalidateLayout()
        }
    }

    // MARK: The server's faces

    private func take(_ catalog: EntityIconCatalog) {
        served = catalog
        tabs = []
        if subject.art, !catalog.art.isEmpty { tabs.append(.art) }
        if subject.icons, !catalog.icons.isEmpty, !catalog.colors.isEmpty { tabs.append(.icons) }
        if subject.emoji, !catalog.emoji.isEmpty { tabs.append(.emoji) }
        if tabs.contains(.icons) {
            if !catalog.colors.contains(color) { color = catalog.colors[0] }
            swatches = catalog.colors.map(swatch)
        }
        segments.removeAllSegments()
        for (index, each) in tabs.enumerated() { segments.insertSegment(withTitle: Self.title(each), at: index, animated: false) }
        // It opens on what it wears: a custom icon on Minimal, its colours;
        // nothing of its own on Icons.
        shownTab = switch picked {
        case .icon?: .icons
        case .emoji?: .emoji
        case .art?: .art
        case nil: subject.customColor != nil ? .icons : .art
        }
        if !tabs.contains(shownTab) { shownTab = tabs.first ?? .art }
        segments.selectedSegmentIndex = tabs.firstIndex(of: shownTab) ?? UISegmentedControl.noSegment
        fill()
        showColors()
    }

    private static func title(_ tab: Tab) -> String {
        switch tab {
        case .art: Strings.EntityIcons.icons
        case .icons: Strings.EntityIcons.tabMinimal
        case .emoji: Strings.EntityIcons.tabEmoji
        }
    }

    /// The tab's sections: the icons, the art, or the emoji found, by category.
    private func fill() {
        guard tabs.contains(shownTab) else { sections = []; return reload() }
        switch shownTab {
        case .icons:
            // Under the colour row, unlabelled: the tab names them.
            sections = [GridSection(title: nil, picks: served.icons.map { .icon(EntityIcon(name: $0, color: color)) })]
        case .art:
            // Labelled runs where the server names sections; else one run.
            let runs = served.artBySection
            sections = runs.map { run in
                GridSection(title: runs.count > 1 || run.section != nil ? run.section ?? "" : nil, picks: run.names.map { .art($0) })
            }
        case .emoji:
            let found = served.emoji.filter { $0.matches(query) }
            var order = EntityEmoji.categories
            for each in found where !order.contains(each.category) { order.append(each.category) }
            let grouped = Dictionary(grouping: found, by: \.category)
            sections = order.compactMap { category in
                grouped[category].map { GridSection(title: Strings.EntityIcons.category(category), picks: $0.map { .emoji($0.emoji) }) }
            }
        }
        reload()
    }

    private func reload() {
        list.reloadData()
        view.setNeedsLayout()
    }

    private func tabChosen() {
        guard tabs.indices.contains(segments.selectedSegmentIndex) else { return }
        shownTab = tabs[segments.selectedSegmentIndex]
        if shownTab != .emoji { search.resignFirstResponder() }
        fill()
        list.setContentOffset(CGPoint(x: 0, y: -list.adjustedContentInset.top), animated: false)
    }

    private func searched() {
        query = search.text ?? ""
        fill()
    }

    private func swatch(_ color: String) -> UIButton {
        let button = UIButton(type: .custom)
        let light = RGBA(hex: color) ?? .clear, dark = served.darkColor(color).flatMap { RGBA(hex: $0) } ?? light
        button.backgroundColor = UIColor(ColorToken(light: light, dark: dark))
        button.accessibilityLabel = Strings.EntityIcons.color + " " + color
        button.accessibilityIdentifier = "entity-icon-color-" + color.dropFirst()
        button.addAction(UIAction { [weak self] _ in self?.choose(color) }, for: .primaryActionTriggered)
        list.addSubview(button)
        return button
    }

    private func choose(_ color: String) {
        self.color = color
        if case .icon(let icon)? = picked { picked = .icon(EntityIcon(name: icon.name, color: color)) }
        if shownTab == .icons { fill() }
        showColors()
    }

    private func pick(_ pick: EntityPick) {
        picked = pick
        for case let cell as PickerTileCell in list.visibleCells { cell.chosen = cell.pick.map { Self.same($0, pick) } ?? false }
        showPreview()
    }

    /// The row's ring, the tiles in the colour and the appearance, and the preview.
    private func showColors() {
        for (button, each) in zip(swatches, served.colors) { ring(button, on: each == color) }
        for case let cell as PickerTileCell in list.visibleCells { cell.ring = UIColor(Palette.text).resolvedColor(with: traitCollection).cgColor }
        list.reloadItems(at: list.indexPathsForVisibleItems)
        showPreview()
    }

    private func ring(_ button: UIButton, on: Bool) {
        button.layer.borderColor = UIColor(Palette.text).resolvedColor(with: traitCollection).cgColor
        button.layer.borderWidth = on ? 3 : 0
        button.isSelected = on
        button.accessibilityTraits = on ? [.button, .selected] : .button
    }

    /// Whether a tile of `pick` has a dark tone (`theme=dark`).
    private func themed(_ pick: EntityPick) -> Bool {
        if case .icon = pick { !served.darkColors.isEmpty } else { false }
    }

    private func showPreview() {
        let scale = traitCollection.displayScale, points = EntityIconPickerMetrics.preview
        preview.backgroundColor = UIColor(Palette.inputBackground)
        worn.isHidden = true
        preview.isHidden = false
        switch picked {
        case .icon(let icon)?:
            let shown = EntityIcon(name: icon.name, color: color.isEmpty ? icon.color : color)
            preview.backgroundColor = UIColor(MarkTint.icon(shown.color, dark: served.darkColor(shown.color)))
            previewPicture.loadIcon(shown.path, points: points, scale: scale, themed: themed(.icon(shown)), images: images, into: preview)
        case .emoji(let emoji)?:
            preview.backgroundColor = UIColor(Palette.tileNeutralFill)
            previewPicture.showEmoji(emoji, points: points, scale: scale, into: preview)
        case let pick?:
            preview.backgroundColor = UIColor(Palette.tileNeutralFill)
            previewPicture.loadIcon(pick.path, points: points, scale: scale, images: images, into: preview)
        case nil:
            if case .icon(let path, let face)? = subject.mark, face.color != nil, !color.isEmpty, color != face.color {
                // A custom icon in the colour chosen for it, until Done.
                preview.backgroundColor = UIColor(MarkTint.icon(color, dark: served.darkColor(color) ?? face.darkColor))
                previewPicture.loadIcon(path, face: face, points: points, scale: scale, images: images, into: preview)
            } else if let mark = subject.mark {
                // What it wears as its row draws it: its placeholder, a
                // photo, a glyph on its tile, its icon.
                previewPicture.cancel()
                preview.image = nil
                preview.isHidden = true
                worn.isHidden = false
                worn.mark = mark
            }
        }
    }

    // MARK: The grid

    func numberOfSections(in collectionView: UICollectionView) -> Int { sections.count }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { sections[section].picks.count }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: PickerTileCell.reuse, for: indexPath) as! PickerTileCell
        let pick = sections[indexPath.section].picks[indexPath.item]
        let side = shownTab == .emoji ? EntityIconPickerMetrics.emojiTile : EntityIconPickerMetrics.tile
        cell.ring = UIColor(Palette.text).resolvedColor(with: traitCollection).cgColor
        cell.show(pick, themed: themed(pick), images: images, points: side, scale: traitCollection.displayScale)
        cell.chosen = Self.same(pick, picked)
        return cell
    }

    func collectionView(_ collectionView: UICollectionView, viewForSupplementaryElementOfKind kind: String, at indexPath: IndexPath) -> UICollectionReusableView {
        let label = collectionView.dequeueReusableSupplementaryView(ofKind: kind, withReuseIdentifier: PickerSectionLabel.reuse, for: indexPath) as! PickerSectionLabel
        label.text.text = sections[indexPath.section].title?.uppercased()
        return label
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        // The ring is the picker's own (`chosen`), not the list's selection.
        collectionView.deselectItem(at: indexPath, animated: false)
        pick(sections[indexPath.section].picks[indexPath.item])
    }

    /// An icon tile is the one picked whatever its colour.
    private static func same(_ tile: EntityPick, _ picked: EntityPick?) -> Bool {
        switch (tile, picked) {
        case (.icon(let a), .icon(let b)?): a.name == b.name
        default: tile == picked
        }
    }

    // MARK: Done, Upload, Remove

    private var change: Change {
        var change = Change()
        let typed = (field.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if subject.renamable, !typed.isEmpty, typed != subject.name { change.name = typed }
        if let picked {
            // The light colour is what is set; the server keeps its dark tone.
            let chosen: EntityPick = if case .icon(let icon) = picked { .icon(EntityIcon(name: icon.name, color: color.isEmpty ? icon.color : color)) } else { picked }
            if chosen != subject.pick { change.pick = chosen }
        } else if let custom = subject.customColor, !color.isEmpty, color != custom {
            change.retint = color
        }
        return change
    }

    private func done() {
        let change = change
        guard change.name != nil || change.pick != nil || change.retint != nil else { return dismiss(animated: true) }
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
    /// The harness's taps: a tab, a tile and a colour, a search; `bottom`
    /// scrolls to the end.
    func drive(tab: Tab? = nil, pick name: String?, color: String?, search text: String? = nil, bottom: Bool = false) {
        if let tab, let index = tabs.firstIndex(of: tab) {
            segments.selectedSegmentIndex = index
            tabChosen()
        }
        if let color, served.colors.contains(color) { choose(color) }
        if let name {
            switch tab ?? shownTab {
            case .icons: if served.icons.contains(name) { pick(.icon(EntityIcon(name: name, color: color ?? self.color))) }
            case .art: if served.art.contains(name) { pick(.art(name)) }
            case .emoji: pick(.emoji(name))
            }
        }
        if let text {
            search.text = text
            searched()
        }
        view.layoutIfNeeded()
        guard bottom else { return }
        list.setContentOffset(CGPoint(x: 0, y: max(0, list.contentSize.height - list.bounds.height + list.adjustedContentInset.bottom)), animated: false)
    }
    #endif

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }
}

/// The picker's grid as `EntityIconPickerLayout` places it: its tiles and
/// section labels, under the controls the sheet places itself.
private final class PickerGridLayout: UICollectionViewLayout {
    static let label = "entity-icon-section"
    var frames: EntityIconPickerLayout?

    override var collectionViewContentSize: CGSize {
        CGSize(width: collectionView?.bounds.width ?? 0, height: frames?.contentHeight ?? 0)
    }

    override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
        guard let frames else { return [] }
        var shown: [UICollectionViewLayoutAttributes] = []
        for (section, each) in frames.sections.enumerated() {
            if let label = each.label, label.intersects(rect) {
                let attributes = UICollectionViewLayoutAttributes(forSupplementaryViewOfKind: Self.label, with: IndexPath(item: 0, section: section))
                attributes.frame = label
                shown.append(attributes)
            }
            for (item, frame) in each.tiles.enumerated() where frame.intersects(rect) {
                let attributes = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: item, section: section))
                attributes.frame = frame
                shown.append(attributes)
            }
        }
        return shown
    }

    override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
        guard let frames, frames.sections.indices.contains(indexPath.section),
              frames.sections[indexPath.section].tiles.indices.contains(indexPath.item) else { return nil }
        let attributes = UICollectionViewLayoutAttributes(forCellWith: indexPath)
        attributes.frame = frames.sections[indexPath.section].tiles[indexPath.item]
        return attributes
    }

    override func layoutAttributesForSupplementaryView(ofKind elementKind: String, at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
        guard let frames, frames.sections.indices.contains(indexPath.section), let label = frames.sections[indexPath.section].label else { return nil }
        let attributes = UICollectionViewLayoutAttributes(forSupplementaryViewOfKind: elementKind, with: indexPath)
        attributes.frame = label
        return attributes
    }

    override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
        newBounds.width != collectionView?.bounds.width
    }
}

/// A section's label: Icons, or an emoji category.
private final class PickerSectionLabel: UICollectionReusableView {
    static let reuse = "label"
    let text = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        text.font = .preferredFont(forTextStyle: .footnote)
        text.adjustsFontForContentSizeCategory = true
        text.textColor = UIColor(Palette.groupedSectionTitle)
        addSubview(text)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        text.frame = bounds
    }
}

/// One of the server's faces in the grid, as it renders it.
private final class PickerTileCell: UICollectionViewCell {
    static let reuse = "tile"
    private let picture = UIImageView()
    private let loader = MarkPicture()
    private(set) var pick: EntityPick?
    var ring: CGColor? {
        didSet { contentView.layer.borderColor = ring }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.layer.cornerRadius = EntityIconPickerMetrics.tileRadius
        contentView.layer.cornerCurve = .continuous
        picture.contentMode = .scaleAspectFit
        contentView.addSubview(picture)
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The face picked: ringed.
    var chosen = false {
        didSet {
            contentView.layer.borderWidth = chosen ? 2 : 0
            accessibilityTraits = chosen ? [.button, .selected] : .button
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        picture.frame = contentView.bounds
    }

    func show(_ pick: EntityPick, themed: Bool, images: Images?, points: CGFloat, scale: CGFloat) {
        // A reused cell drops the face it drew before it reads another.
        if self.pick != pick { picture.image = nil }
        self.pick = pick
        switch pick {
        case .icon(let icon):
            accessibilityLabel = icon.name
            accessibilityIdentifier = "entity-icon-" + icon.name
        case .art(let name):
            accessibilityLabel = name
            accessibilityIdentifier = "entity-art-" + name
        case .emoji(let emoji):
            accessibilityLabel = emoji
            accessibilityIdentifier = "entity-emoji-" + EntityEmoji.codepoints(emoji)
        }
        // An emoji is the system's own, drawn here.
        if case .emoji(let emoji) = pick { return loader.showEmoji(emoji, points: points, scale: scale, into: picture) }
        loader.loadIcon(pick.path, points: points, scale: scale, themed: themed, images: images, into: picture)
    }
}

/// A face on its own tile, where a picture would be drawn edge to edge (a
/// Space's card): an icon's tinted, art's and an emoji's neutral.
final class EntityIconTileView: UIView {
    private let picture = UIImageView()
    private let loader = MarkPicture()

    /// `tiled` false leaves the tile to what is drawn under it.
    init(path: String, face: EntityFace, frame: CGRect, radius: CGFloat, displayScale: CGFloat, images: Images?, tiled: Bool = true) {
        super.init(frame: frame)
        if tiled { backgroundColor = UIColor(MarkTint.tile(face)) }
        layer.cornerRadius = radius
        layer.cornerCurve = .continuous
        picture.contentMode = .scaleAspectFit
        addSubview(picture)
        let side = EntityIconMark.icon(in: CGRect(origin: .zero, size: frame.size)).width
        loader.loadIcon(path, face: face, points: side, scale: displayScale, images: images, into: picture)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        picture.frame = EntityIconMark.icon(in: bounds)
    }
}
#endif
