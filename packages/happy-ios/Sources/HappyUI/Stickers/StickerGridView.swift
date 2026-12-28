#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// One thing the panel offers.
enum StickerGridItem: Equatable {
    case emoji(String)
    case sticker(Sticker)
}

struct StickerGridSection: Equatable {
    var title: String
    var items: [StickerGridItem]
}

/// The panel's grid of emoji or stickers, the search page's, and a pack's
/// page: titled sections under one scroll (`StickerGridLayout`), a search
/// field over them and a line at their end where asked. The stickers are
/// still and plain here; only a pack's page draws their line and shadow,
/// as a conversation does.
final class StickerGridView: UIView, UICollectionViewDataSource, UICollectionViewDelegate {
    let style: StickerGridLayout.Style
    let collection: UICollectionView
    var images: Images?
    var onPick: ((StickerGridItem) -> Void)?
    /// A sticker held (nil: let go), which another under the finger replaces.
    var onHold: ((Sticker?) -> Void)?
    /// The section at the top, as it scrolls.
    var onSection: ((Int) -> Void)?
    var onSearch: (() -> Void)?
    var onFooter: (() -> Void)?

    /// A page's grid scrolls under its bars; the panel has none.
    var underBars = false {
        didSet { collection.contentInsetAdjustmentBehavior = underBars ? .always : .never }
    }

    private let placement = Placement()
    private var sections: [StickerGridSection] = []
    private var searches = false
    private var top: CGFloat = 0
    private let search = UIButton(configuration: .gray())
    private let footer = UIButton(configuration: .plain())
    private let hold = UILongPressGestureRecognizer()
    private var held: String?
    private var laidOutWidth: CGFloat = 0
    private var section = 0

    /// The sections shown, for tests.
    var shown: [StickerGridSection] { sections }
    var footerText: String? { footer.isHidden ? nil : footer.configuration?.title }
    var layout: StickerGridLayout { placement.grid }

    init(style: StickerGridLayout.Style) {
        self.style = style
        collection = UICollectionView(frame: .zero, collectionViewLayout: placement)
        super.init(frame: .zero)
        collection.backgroundColor = .clear
        collection.alwaysBounceVertical = true
        collection.contentInsetAdjustmentBehavior = .never
        collection.dataSource = self
        collection.delegate = self
        collection.register(EmojiCell.self, forCellWithReuseIdentifier: "emoji")
        collection.register(StickerCell.self, forCellWithReuseIdentifier: "sticker")
        collection.register(PackCell.self, forCellWithReuseIdentifier: "pack")
        collection.register(Heading.self, forSupplementaryViewOfKind: UICollectionView.elementKindSectionHeader, withReuseIdentifier: "heading")
        addSubview(collection)

        search.configuration?.title = Strings.Stickers.search
        search.configuration?.image = .icon(.ionicons("search"), size: 16)
        search.configuration?.imagePadding = 8
        search.configuration?.baseForegroundColor = UIColor(Palette.textSecondary)
        search.configuration?.baseBackgroundColor = UIColor(Palette.stickerPanelFill)
        search.configuration?.cornerStyle = .capsule
        search.configuration?.titleTextAttributesTransformer = Self.font(.regular, size: 15)
        search.contentHorizontalAlignment = .leading
        search.accessibilityIdentifier = "sticker-search"
        search.accessibilityTraits = .searchField
        search.addAction(UIAction { [weak self] _ in self?.onSearch?() }, for: .primaryActionTriggered)
        footer.configuration?.titleTextAttributesTransformer = Self.font(.regular, size: 14)
        footer.configuration?.titleAlignment = .center
        footer.configuration?.titleLineBreakMode = .byWordWrapping
        footer.configuration?.baseForegroundColor = UIColor(Palette.textSecondary)
        footer.accessibilityIdentifier = "sticker-assistant"
        footer.addAction(UIAction { [weak self] _ in self?.onFooter?() }, for: .primaryActionTriggered)
        search.isHidden = true
        footer.isHidden = true
        collection.addSubview(search)
        collection.addSubview(footer)

        hold.minimumPressDuration = 0.35
        hold.addTarget(self, action: #selector(holding(_:)))
        collection.addGestureRecognizer(hold)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private static func font(_ weight: Fonts.Weight, size: CGFloat) -> UIConfigurationTextAttributesTransformer {
        UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = Fonts.ui(weight, size: size)
            return attributes
        }
    }

    /// `top`: room over everything, for what the owner puts there.
    func show(_ sections: [StickerGridSection], searches: Bool = false, footer line: String? = nil, top: CGFloat = 0) {
        let changed = sections != self.sections
        self.sections = sections
        self.searches = searches
        self.top = top
        search.isHidden = !searches
        footer.isHidden = line == nil
        if footer.configuration?.title != line { footer.configuration?.title = line }
        place()
        if changed {
            collection.reloadData()
            section = 0
        }
    }

    func scroll(to section: Int, animated: Bool) {
        guard placement.grid.sections.indices.contains(section) else { return }
        collection.setContentOffset(CGPoint(x: 0, y: placement.grid.offset(of: section, viewport: collection.bounds.height)), animated: animated && !UIAccessibility.isReduceMotionEnabled)
    }

    func scrollToTop() { collection.contentOffset = CGPoint(x: 0, y: -collection.adjustedContentInset.top) }

    private func place() {
        guard bounds.width > 0 else { return }
        placement.grid = StickerGridLayout(width: bounds.width, counts: sections.map(\.items.count), style: style, top: top, searches: searches, footer: footer.isHidden ? nil : StickerMetrics.footer)
        if let frame = placement.grid.search { search.frame = frame }
        if let frame = placement.grid.footer { footer.frame = frame }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        collection.frame = bounds
        guard laidOutWidth != bounds.width else { return }
        laidOutWidth = bounds.width
        place()
    }

    // MARK: Cells

    func numberOfSections(in collectionView: UICollectionView) -> Int { sections.count }
    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { sections[section].items.count }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        switch sections[indexPath.section].items[indexPath.item] {
        case .emoji(let emoji):
            let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "emoji", for: indexPath)
            (cell as? EmojiCell)?.label.text = emoji
            cell.accessibilityLabel = emoji
            return cell
        case .sticker(let sticker) where style == .pack:
            let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "pack", for: indexPath)
            (cell as? PackCell)?.show(sticker, images: images)
            return cell
        case .sticker(let sticker):
            let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "sticker", for: indexPath)
            (cell as? StickerCell)?.show(sticker, images: images)
            return cell
        }
    }

    func collectionView(_ collectionView: UICollectionView, viewForSupplementaryElementOfKind kind: String, at indexPath: IndexPath) -> UICollectionReusableView {
        let view = collectionView.dequeueReusableSupplementaryView(ofKind: kind, withReuseIdentifier: "heading", for: indexPath)
        (view as? Heading)?.label.text = sections[indexPath.section].title
        return view
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        collectionView.deselectItem(at: indexPath, animated: false)
        guard sections.indices.contains(indexPath.section), sections[indexPath.section].items.indices.contains(indexPath.item) else { return }
        if style == .pack { (collectionView.cellForItem(at: indexPath) as? PackCell)?.sticker.play() }
        onPick?(sections[indexPath.section].items[indexPath.item])
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard !sections.isEmpty else { return }
        let grid = placement.grid
        // At the end the last section stands even where it can't reach the top.
        let atEnd = scrollView.contentOffset.y >= grid.contentHeight - scrollView.bounds.height - 1 && scrollView.contentOffset.y > 0
        let next = atEnd ? grid.sections.count - 1 : grid.section(at: scrollView.contentOffset.y)
        guard next != section else { return }
        section = next
        onSection?(next)
    }

    @objc private func holding(_ gesture: UILongPressGestureRecognizer) {
        switch gesture.state {
        case .began, .changed:
            guard let path = collection.indexPathForItem(at: gesture.location(in: collection)), case .sticker(let sticker) = sections[path.section].items[path.item],
                  sticker.id != held else { return }
            held = sticker.id
            Haptics.play(.hold)
            onHold?(sticker)
        default:
            guard held != nil else { return }
            held = nil
            onHold?(nil)
        }
    }

    // MARK: Layout

    /// Where `StickerGridLayout` puts the cells.
    private final class Placement: UICollectionViewLayout {
        var grid = StickerGridLayout(width: 0, counts: [], style: .stickers) {
            didSet { if grid != oldValue { invalidateLayout() } }
        }

        override var collectionViewContentSize: CGSize { CGSize(width: collectionView?.bounds.width ?? 0, height: grid.contentHeight) }

        override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
            var found: [UICollectionViewLayoutAttributes] = []
            for (index, section) in grid.sections.enumerated() {
                if section.header.height > 0, section.header.intersects(rect), let heading = layoutAttributesForSupplementaryView(ofKind: UICollectionView.elementKindSectionHeader, at: IndexPath(item: 0, section: index)) {
                    found.append(heading)
                }
                for item in grid.cells(in: rect, section: index) {
                    if let cell = layoutAttributesForItem(at: IndexPath(item: item, section: index)) { found.append(cell) }
                }
            }
            return found
        }

        override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
            guard grid.sections.indices.contains(indexPath.section), indexPath.item < grid.sections[indexPath.section].count else { return nil }
            let attributes = UICollectionViewLayoutAttributes(forCellWith: indexPath)
            attributes.frame = grid.cell(indexPath.item, in: indexPath.section)
            return attributes
        }

        override func layoutAttributesForSupplementaryView(ofKind elementKind: String, at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
            guard grid.sections.indices.contains(indexPath.section), grid.sections[indexPath.section].header.height > 0 else { return nil }
            let attributes = UICollectionViewLayoutAttributes(forSupplementaryViewOfKind: elementKind, with: indexPath)
            attributes.frame = grid.sections[indexPath.section].header
            return attributes
        }
    }

    private final class Heading: UICollectionReusableView {
        let label = UILabel()

        override init(frame: CGRect) {
            super.init(frame: frame)
            label.font = Fonts.ui(.semiBold, size: StickerMetrics.headerSize)
            label.textColor = UIColor(Palette.textSecondary)
            label.accessibilityTraits = .header
            addSubview(label)
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            label.frame = bounds
        }
    }

    private final class EmojiCell: UICollectionViewCell {
        let label = UILabel()

        override init(frame: CGRect) {
            super.init(frame: frame)
            label.font = .systemFont(ofSize: StickerMetrics.emojiSize)
            label.textAlignment = .center
            contentView.addSubview(label)
            isAccessibilityElement = true
            accessibilityTraits = .button
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override var isHighlighted: Bool { didSet { contentView.alpha = isHighlighted ? 0.5 : 1 } }

        override func layoutSubviews() {
            super.layoutSubviews()
            label.frame = contentView.bounds
        }
    }

    /// A sticker in the picker: still, with no line or shadow.
    private final class StickerCell: UICollectionViewCell {
        private let still = StickerStillView()

        override init(frame: CGRect) {
            super.init(frame: frame)
            contentView.addSubview(still)
            isAccessibilityElement = true
            accessibilityTraits = .button
            accessibilityIdentifier = "sticker-cell"
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override var isHighlighted: Bool { didSet { contentView.alpha = isHighlighted ? 0.5 : 1 } }

        func show(_ sticker: Sticker, images: Images?) {
            accessibilityLabel = Strings.Stickers.label(sticker.description)
            still.show(sticker, images: images)
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            still.frame = contentView.bounds.insetBy(dx: StickerMetrics.cellPadding, dy: StickerMetrics.cellPadding)
        }
    }

    /// A sticker on its pack's page, drawn as a conversation draws it; a
    /// tap plays one that moves.
    private final class PackCell: UICollectionViewCell {
        let sticker = StickerView()
        private var pixels = CGSize.zero

        override init(frame: CGRect) {
            super.init(frame: frame)
            sticker.plays = .asked
            contentView.addSubview(sticker)
            isAccessibilityElement = true
            accessibilityTraits = .image
            accessibilityIdentifier = "pack-sticker"
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        func show(_ one: Sticker, images: Images?) {
            accessibilityLabel = Strings.Stickers.label(one.description)
            pixels = CGSize(width: one.image.width, height: one.image.height)
            sticker.read = { [weak images] in
                guard let images else { return nil }
                return await one.bytes(from: images)
            }
            sticker.apply(ChatSticker(id: "pack#\(one.id)", media: "", art: StickerArt(one)))
            setNeedsLayout()
        }

        override func prepareForReuse() {
            super.prepareForReuse()
            sticker.apply(nil)
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            sticker.frame = StickerLayout.drawing(StickerLayout.fit(width: pixels.width, height: pixels.height, in: contentView.bounds))
        }
    }
}

/// A sticker's still picture, as large as fits: its ThumbHash until it is read.
final class StickerStillView: UIView {
    private let picture = UIImageView()
    private var sticker: Sticker?
    private weak var images: Images?
    private var task: Task<Void, Never>?
    private var drawnPixels = 0

    var image: UIImage? { picture.image }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        addSubview(picture)
        NotificationCenter.default.addObserver(self, selector: #selector(retry), name: Images.retry, object: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { task?.cancel() }

    func show(_ sticker: Sticker?, images: Images?) {
        guard sticker != self.sticker || images !== self.images else { return }
        self.sticker = sticker
        self.images = images
        task?.cancel()
        task = nil
        drawnPixels = 0
        picture.image = ThumbHashImages.stickers.picture(sticker?.image.thumbhash)
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let sticker else { return }
        picture.frame = StickerLayout.fit(width: sticker.image.width, height: sticker.image.height, in: bounds)
        load()
    }

    private func load() {
        guard let sticker, let images, task == nil else { return }
        let pixels = Int((max(picture.frame.width, picture.frame.height) * max(1, traitCollection.displayScale)).rounded(.up))
        guard pixels > drawnPixels else { return }
        let path = AgentClient.stickerImagePath(sticker.image.digest)
        if let cached = images.cachedPicture(path, thumbhash: sticker.image.thumbhash, pixels: pixels) {
            drawnPixels = pixels
            picture.image = cached
            return
        }
        task = Task { [weak self] in
            let image = await images.picture(path, thumbhash: sticker.image.thumbhash, pixels: pixels, place: { [weak self] in Images.place(of: self?.picture) })
            guard !Task.isCancelled, let self else { return }
            task = nil
            guard let image else { return }
            drawnPixels = pixels
            picture.image = image
        }
    }

    @objc private func retry() { load() }
}
#endif
